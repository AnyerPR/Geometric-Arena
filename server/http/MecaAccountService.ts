/**
 * MECA UNION — SERVICIO AUTORITATIVO DE PERSISTENCIA, INVENTARIO Y MERCADO (FASE 3)
 *
 * Responsabilidades:
 *  - Consultar el estado MECA y saldo real de Estelas de una cuenta autenticada.
 *  - Procesar compras atómicas de Chasis y Componentes con Estelas desde el catálogo
 *    inmutable del servidor (nunca confía en precios, saldos ni cantidades del cliente).
 *  - Proteger contra doble cobro mediante idempotencia por `operationId` acotada y
 *    rechazo explícito de artículos ya poseídos.
 *  - Guardar, actualizar, eliminar y equipar hasta 5 diseños MECA por cuenta usando
 *    el validador puro de Fase 2 (`validateMecaPreset`) en cada transacción.
 */

import {
  type AccountProgressDocument,
  type AccountStorageMode,
} from '../../shared/config/AccountSchemaConfig';
import {
  MECA_CHASSIS_CATALOG,
  MECA_COMPONENT_CATALOG,
  MECA_MAX_PRESETS,
} from '../../shared/config/MecaCatalogConfig';
import {
  MAX_MECA_APPLIED_OPERATION_IDS,
  MECA_OPERATION_ID_PATTERN,
  lookupAuthoritativeMecaCatalogItem,
  normalizeAccountMecaState,
  normalizeMecaAppliedOperationIds,
  type MecaPurchaseItemKind,
} from '../../shared/meca/MecaPersistence';
import type {
  AccountMecaState,
  MecaPresetRecord,
  MecaPresetSlotEntry,
  MecaValidationIssue,
} from '../../shared/meca/MecaTypes';
import { validateMecaPreset } from '../../shared/meca/MecaValidator';
import {
  AccountAuthService,
  AuthServiceError,
} from '../auth/AccountAuthService';
import { StoreError } from '../persistence/FirebaseAdminStore';
import { SlidingWindowRateLimiter } from '../validation/MessageValidator';

export interface MecaAccountStateResult {
  readonly ok: true;
  readonly storageMode: AccountStorageMode;
  readonly estelas: number;
  readonly meca: AccountMecaState;
  readonly maxPresets: number;
  readonly catalogSummary: {
    readonly chassisCount: number;
    readonly componentCount: number;
  };
}

export interface MecaPurchaseResult {
  readonly ok: true;
  readonly storageMode: AccountStorageMode;
  readonly itemKind: MecaPurchaseItemKind;
  readonly itemId: string;
  readonly itemName: string;
  readonly priceEstelas: number;
  readonly estelasCharged: number;
  readonly alreadyApplied: boolean;
  readonly estelas: number;
  readonly meca: AccountMecaState;
  readonly progress: AccountProgressDocument;
  readonly message: string;
}

export interface MecaPresetMutationResult {
  readonly ok: true;
  readonly storageMode: AccountStorageMode;
  readonly preset?: MecaPresetRecord;
  readonly deletedPresetId?: string;
  readonly equippedPresetId?: string | null;
  readonly meca: AccountMecaState;
  readonly progress: AccountProgressDocument;
  readonly message: string;
}

const MAX_RAW_SLOTS_PER_PRESET_INPUT = 16;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function mapStoreError(err: unknown): never {
  if (err instanceof AuthServiceError) throw err;
  if (err instanceof StoreError) {
    switch (err.code) {
      case 'NOT_FOUND':
        throw new AuthServiceError(404, 'NOT_FOUND', err.message);
      case 'CONFLICT':
        throw new AuthServiceError(409, 'CONFLICT', err.message);
      case 'QUOTA_EXCEEDED':
        throw new AuthServiceError(503, 'QUOTA_EXCEEDED', err.message);
      default:
        throw new AuthServiceError(500, 'INTERNAL_ERROR', err.message);
    }
  }
  throw new AuthServiceError(
    500,
    'INTERNAL_ERROR',
    'Error interno en el servicio MECA.'
  );
}

export class MecaAccountService {
  private readonly authService: AccountAuthService;
  private readonly actionLimiter = new SlidingWindowRateLimiter(30, 60_000);

  constructor(authService: AccountAuthService) {
    this.authService = authService;
  }

  public async getMecaAccountState(
    accountId: string
  ): Promise<MecaAccountStateResult> {
    const progress = await this.authService.getAccountProgress(accountId);
    const meca = normalizeAccountMecaState(progress.meca);
    return {
      ok: true,
      storageMode: this.authService.storageMode,
      estelas: progress.resources.estelas,
      meca,
      maxPresets: MECA_MAX_PRESETS,
      catalogSummary: {
        chassisCount: MECA_CHASSIS_CATALOG.length,
        componentCount: MECA_COMPONENT_CATALOG.length,
      },
    };
  }

  /**
   * Compra autoritativa y atómica de un chasis o componente MECA usando Estelas.
   *
   * Seguridad económica:
   *  - El precio se resuelve exclusivamente desde `MecaCatalogConfig` en servidor.
   *  - Cualquier precio, saldo o descuento enviado por el cliente es ignorado.
   *  - Cantidades distintas de `1` (negativas, cero, fraccionarias o múltiples) son rechazadas.
   *  - Idempotencia estricta por `operationId` + rechazo de duplicados ya poseídos.
   */
  public async purchaseMecaItem(
    accountId: string,
    rawBody: unknown
  ): Promise<MecaPurchaseResult> {
    if (!this.actionLimiter.allow(accountId)) {
      throw new AuthServiceError(
        429,
        'RATE_LIMITED',
        'Demasiadas operaciones en el Mercado MECA. Espera unos segundos.'
      );
    }

    if (!isPlainObject(rawBody)) {
      throw new AuthServiceError(
        400,
        'INVALID_INPUT',
        'Solicitud de compra MECA inválida.'
      );
    }

    if (
      rawBody.quantity !== undefined &&
      (typeof rawBody.quantity !== 'number' ||
        !Number.isInteger(rawBody.quantity) ||
        rawBody.quantity !== 1)
    ) {
      throw new AuthServiceError(
        400,
        'INVALID_INPUT',
        'La cantidad para compras de artículos MECA debe ser exactamente 1.'
      );
    }

    const catalogItem = lookupAuthoritativeMecaCatalogItem(
      rawBody.itemKind,
      rawBody.itemId
    );
    if (!catalogItem) {
      throw new AuthServiceError(
        400,
        'INVALID_INPUT',
        'Artículo MECA no encontrado o tipo de artículo inválido.'
      );
    }

    let operationId: string | null = null;
    if (rawBody.operationId !== undefined && rawBody.operationId !== null) {
      if (
        typeof rawBody.operationId !== 'string' ||
        !MECA_OPERATION_ID_PATTERN.test(rawBody.operationId.trim())
      ) {
        throw new AuthServiceError(
          400,
          'INVALID_INPUT',
          'Identificador de operación (operationId) inválido.'
        );
      }
      operationId = rawBody.operationId.trim();
    }

    const nowMs = Date.now();
    let alreadyApplied = false;

    try {
      const progress = await this.authService.store.saveProgressTransactional(
        accountId,
        (current) => {
          const meca = normalizeAccountMecaState(current.meca);
          const appliedOps = normalizeMecaAppliedOperationIds(
            current.mecaAppliedOperationIds
          );

          // 1) Idempotencia por operationId: si ya se procesó, no volver a cobrar
          if (operationId && appliedOps.includes(operationId)) {
            alreadyApplied = true;
            return current;
          }

          // 2) Rechazo explícito de duplicados ya poseídos
          const alreadyOwned =
            catalogItem.itemKind === 'chassis'
              ? meca.ownedChassisIds.includes(catalogItem.itemId)
              : meca.ownedComponentIds.includes(catalogItem.itemId);
          if (alreadyOwned) {
            throw new AuthServiceError(
              409,
              'CONFLICT',
              `${catalogItem.name} ya forma parte de tu inventario MECA.`
            );
          }

          // 3) Validación de saldo real de Estelas en servidor dentro de la transacción
          const currentEstelas = current.resources.estelas;
          if (currentEstelas < catalogItem.priceEstelas) {
            throw new AuthServiceError(
              400,
              'CONFLICT',
              `Estelas insuficientes (${currentEstelas}/${catalogItem.priceEstelas}).`
            );
          }

          // 4) Descuento atómico y otorgamiento de propiedad
          const nextOwnedChassisIds =
            catalogItem.itemKind === 'chassis'
              ? [...meca.ownedChassisIds, catalogItem.itemId]
              : meca.ownedChassisIds;
          const nextOwnedComponentIds =
            catalogItem.itemKind === 'component'
              ? [...meca.ownedComponentIds, catalogItem.itemId]
              : meca.ownedComponentIds;

          const nextAppliedOps = operationId
            ? [...appliedOps, operationId].slice(
                -MAX_MECA_APPLIED_OPERATION_IDS
              )
            : appliedOps;

          return {
            ...current,
            updatedAtMs: nowMs,
            lastSavedSource: 'MECA_MARKET',
            resources: {
              ...current.resources,
              estelas: currentEstelas - catalogItem.priceEstelas,
            },
            meca: {
              ...meca,
              ownedChassisIds: nextOwnedChassisIds,
              ownedComponentIds: nextOwnedComponentIds,
            },
            mecaAppliedOperationIds: nextAppliedOps,
          };
        }
      );

      const finalMeca = normalizeAccountMecaState(progress.meca);
      return {
        ok: true,
        storageMode: this.authService.storageMode,
        itemKind: catalogItem.itemKind,
        itemId: catalogItem.itemId,
        itemName: catalogItem.name,
        priceEstelas: catalogItem.priceEstelas,
        estelasCharged: alreadyApplied ? 0 : catalogItem.priceEstelas,
        alreadyApplied,
        estelas: progress.resources.estelas,
        meca: finalMeca,
        progress,
        message: alreadyApplied
          ? `La operación para ${catalogItem.name} ya había sido procesada sin cargos adicionales.`
          : `¡${catalogItem.name} adquirido por ${catalogItem.priceEstelas} Estelas y guardado en tu inventario MECA!`,
      };
    } catch (err) {
      mapStoreError(err);
    }
  }

  /**
   * Crea o actualiza un diseño MECA guardado (máximo 5 por cuenta).
   * Valida estrictamente propiedad, ranuras, compatibilidad, duplicados y energía
   * mediante `validateMecaPreset`.
   */
  public async saveMecaPreset(
    accountId: string,
    rawBody: unknown
  ): Promise<MecaPresetMutationResult> {
    if (!this.actionLimiter.allow(accountId)) {
      throw new AuthServiceError(
        429,
        'RATE_LIMITED',
        'Demasiados cambios de diseños MECA. Espera unos segundos.'
      );
    }

    if (!isPlainObject(rawBody)) {
      throw new AuthServiceError(
        400,
        'INVALID_INPUT',
        'Payload de diseño MECA inválido.'
      );
    }

    const candidateRaw = isPlainObject(rawBody.preset)
      ? rawBody.preset
      : rawBody;

    if (
      typeof candidateRaw.id !== 'string' ||
      typeof candidateRaw.name !== 'string' ||
      typeof candidateRaw.chassisId !== 'string' ||
      !Array.isArray(candidateRaw.slots)
    ) {
      throw new AuthServiceError(
        400,
        'INVALID_INPUT',
        'El diseño MECA debe incluir id, name, chassisId y slots válidos.'
      );
    }

    if (candidateRaw.slots.length > MAX_RAW_SLOTS_PER_PRESET_INPUT) {
      throw new AuthServiceError(
        400,
        'INVALID_INPUT',
        'Cantidad de ranuras inválida en el diseño MECA.'
      );
    }

    const parsedSlots: MecaPresetSlotEntry[] = [];
    for (const rawSlot of candidateRaw.slots) {
      if (
        !isPlainObject(rawSlot) ||
        typeof rawSlot.slotId !== 'string' ||
        typeof rawSlot.componentId !== 'string'
      ) {
        throw new AuthServiceError(
          400,
          'INVALID_INPUT',
          'Cada ranura instalada debe contener slotId y componentId de texto.'
        );
      }
      parsedSlots.push({
        slotId: rawSlot.slotId.trim(),
        componentId: rawSlot.componentId.trim(),
      });
    }

    const nowMs = Date.now();
    const candidatePreset: MecaPresetRecord = {
      id: candidateRaw.id.trim(),
      name: candidateRaw.name,
      chassisId: candidateRaw.chassisId.trim(),
      slots: parsedSlots,
      updatedAt: nowMs,
    };

    let savedPreset: MecaPresetRecord | null = null;
    let isUpdate = false;

    try {
      const progress = await this.authService.store.saveProgressTransactional(
        accountId,
        (current) => {
          const meca = normalizeAccountMecaState(current.meca);
          const validation = validateMecaPreset(candidatePreset, {
            ownedChassisIds: meca.ownedChassisIds,
            ownedComponentIds: meca.ownedComponentIds,
            enforceOwnership: true,
          });

          if (!validation.valid) {
            const ownershipIssue = validation.issues.find(
              (issue: MecaValidationIssue) =>
                issue.code === 'CHASSIS_NOT_OWNED' ||
                issue.code === 'COMPONENT_NOT_OWNED'
            );
            if (ownershipIssue) {
              throw new AuthServiceError(
                403,
                'FORBIDDEN',
                ownershipIssue.message
              );
            }
            const firstIssue = validation.issues[0];
            throw new AuthServiceError(
              400,
              'INVALID_INPUT',
              firstIssue
                ? `${firstIssue.code}: ${firstIssue.message}`
                : 'El diseño MECA no supera la validación.'
            );
          }

          const existingIdx = meca.presets.findIndex(
            (p) => p.id === candidatePreset.id
          );
          if (existingIdx < 0 && meca.presets.length >= MECA_MAX_PRESETS) {
            throw new AuthServiceError(
              400,
              'CONFLICT',
              `PRESET_LIMIT_EXCEEDED: Límite máximo de ${MECA_MAX_PRESETS} diseños MECA alcanzado.`
            );
          }

          isUpdate = existingIdx >= 0;
          const sanitizedRecord: MecaPresetRecord = {
            id: candidatePreset.id,
            name: validation.sanitizedName,
            chassisId: candidatePreset.chassisId,
            slots: validation.installedEntries.map((entry) => ({
              slotId: entry.slot.slotId,
              componentId: entry.component.id,
            })),
            updatedAt: nowMs,
          };
          savedPreset = sanitizedRecord;

          const nextPresets = isUpdate
            ? meca.presets.map((p, i) =>
                i === existingIdx ? sanitizedRecord : p
              )
            : [...meca.presets, sanitizedRecord];

          return {
            ...current,
            updatedAtMs: nowMs,
            lastSavedSource: 'MECA_PRESET',
            meca: {
              ...meca,
              presets: nextPresets,
            },
          };
        }
      );

      const finalMeca = normalizeAccountMecaState(progress.meca);
      const resolvedPreset =
        finalMeca.presets.find((p) => p.id === candidatePreset.id) ??
        (savedPreset as MecaPresetRecord | null) ??
        undefined;
      const presetLabel = resolvedPreset?.name ?? candidatePreset.name;
      return {
        ok: true,
        storageMode: this.authService.storageMode,
        preset: resolvedPreset,
        meca: finalMeca,
        progress,
        message: isUpdate
          ? `Diseño "${presetLabel}" actualizado correctamente.`
          : `Diseño "${presetLabel}" guardado (${finalMeca.presets.length}/${MECA_MAX_PRESETS}).`,
      };
    } catch (err) {
      mapStoreError(err);
    }
  }

  /**
   * Elimina un diseño MECA guardado. Si estaba equipado, vuelve automáticamente
   * a Modo Clásico (`equippedPresetId: null`).
   */
  public async deleteMecaPreset(
    accountId: string,
    rawPresetId: unknown
  ): Promise<MecaPresetMutationResult> {
    if (!this.actionLimiter.allow(accountId)) {
      throw new AuthServiceError(
        429,
        'RATE_LIMITED',
        'Demasiadas operaciones sobre diseños MECA. Espera unos segundos.'
      );
    }

    if (typeof rawPresetId !== 'string' || !rawPresetId.trim()) {
      throw new AuthServiceError(
        400,
        'INVALID_INPUT',
        'Identificador de diseño MECA inválido.'
      );
    }
    const presetId = rawPresetId.trim();
    const nowMs = Date.now();

    try {
      const progress = await this.authService.store.saveProgressTransactional(
        accountId,
        (current) => {
          const meca = normalizeAccountMecaState(current.meca);
          const exists = meca.presets.some((p) => p.id === presetId);
          if (!exists) {
            throw new AuthServiceError(
              404,
              'NOT_FOUND',
              'Diseño MECA no encontrado en tu cuenta.'
            );
          }

          const nextPresets = meca.presets.filter((p) => p.id !== presetId);
          const nextEquipped =
            meca.equippedPresetId === presetId ? null : meca.equippedPresetId;

          return {
            ...current,
            updatedAtMs: nowMs,
            lastSavedSource: 'MECA_PRESET',
            meca: {
              ...meca,
              presets: nextPresets,
              equippedPresetId: nextEquipped,
            },
          };
        }
      );

      return {
        ok: true,
        storageMode: this.authService.storageMode,
        deletedPresetId: presetId,
        meca: normalizeAccountMecaState(progress.meca),
        progress,
        message: 'Diseño MECA eliminado correctamente.',
      };
    } catch (err) {
      mapStoreError(err);
    }
  }

  /**
   * Equipa un diseño MECA guardado y validado, o vuelve a Modo Clásico (`presetId: null`).
   */
  public async equipMecaPreset(
    accountId: string,
    rawBody: unknown
  ): Promise<MecaPresetMutationResult> {
    if (!this.actionLimiter.allow(accountId)) {
      throw new AuthServiceError(
        429,
        'RATE_LIMITED',
        'Demasiados cambios de equipamiento MECA. Espera unos segundos.'
      );
    }

    if (!isPlainObject(rawBody) || !('presetId' in rawBody)) {
      throw new AuthServiceError(
        400,
        'INVALID_INPUT',
        'Debes especificar presetId (string o null para Modo Clásico).'
      );
    }

    const rawPresetId = rawBody.presetId;
    if (rawPresetId !== null && typeof rawPresetId !== 'string') {
      throw new AuthServiceError(
        400,
        'INVALID_INPUT',
        'presetId debe ser un identificador de texto o null.'
      );
    }

    const targetPresetId =
      rawPresetId === null ? null : rawPresetId.trim() || null;
    const nowMs = Date.now();

    try {
      const progress = await this.authService.store.saveProgressTransactional(
        accountId,
        (current) => {
          const meca = normalizeAccountMecaState(current.meca);

          if (targetPresetId === null) {
            return {
              ...current,
              updatedAtMs: nowMs,
              lastSavedSource: 'MECA_PRESET',
              meca: {
                ...meca,
                equippedPresetId: null,
              },
            };
          }

          const preset = meca.presets.find((p) => p.id === targetPresetId);
          if (!preset) {
            throw new AuthServiceError(
              404,
              'NOT_FOUND',
              'Diseño MECA no encontrado para equipar.'
            );
          }

          const validation = validateMecaPreset(preset, {
            ownedChassisIds: meca.ownedChassisIds,
            ownedComponentIds: meca.ownedComponentIds,
            enforceOwnership: true,
          });
          if (!validation.valid) {
            throw new AuthServiceError(
              400,
              'INVALID_INPUT',
              validation.issues[0]?.message ??
                'El diseño MECA seleccionado no es válido.'
            );
          }

          return {
            ...current,
            updatedAtMs: nowMs,
            lastSavedSource: 'MECA_PRESET',
            meca: {
              ...meca,
              equippedPresetId: preset.id,
            },
          };
        }
      );

      const finalMeca = normalizeAccountMecaState(progress.meca);
      return {
        ok: true,
        storageMode: this.authService.storageMode,
        equippedPresetId: finalMeca.equippedPresetId,
        meca: finalMeca,
        progress,
        message:
          finalMeca.equippedPresetId === null
            ? 'Modo Clásico activado.'
            : 'Diseño MECA equipado correctamente.',
      };
    } catch (err) {
      mapStoreError(err);
    }
  }
}
