/**
 * Normalización y utilidades puras de persistencia de MECA UNION (Fase 3).
 *
 * Garantías:
 *  - Compatibilidad retroactiva total con cuentas existentes sin campo `meca`.
 *  - Sin valores `undefined` (100% compatible con Firestore Spark).
 *  - Deduplicación estricta de inventarios contra el catálogo inmutable.
 *  - Validación completa de presets (tope de 5, propiedad, energía y ranuras).
 *  - Claves de idempotencia acotadas para evitar sobrecobros en reintentos.
 */

import {
  MECA_CHASSIS_BY_ID,
  MECA_COMPONENTS_BY_ID,
  MECA_MAX_PRESETS,
  createEmptyAccountMecaState,
} from '../config/MecaCatalogConfig';
import type {
  AccountMecaState,
  MecaPresetRecord,
  MecaPresetSlotEntry,
} from './MecaTypes';
import { validateMecaPreset } from './MecaValidator';

export const MAX_MECA_APPLIED_OPERATION_IDS = 64 as const;
export const MECA_OPERATION_ID_PATTERN = /^[a-zA-Z0-9:_-]{6,64}$/;

export type MecaPurchaseItemKind = 'chassis' | 'component';

export interface MecaCatalogItemLookup {
  readonly itemKind: MecaPurchaseItemKind;
  readonly itemId: string;
  readonly name: string;
  readonly priceEstelas: number;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeOwnedIdList(
  rawList: unknown,
  catalogLookup: Readonly<Record<string, unknown>>
): string[] {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of rawList) {
    if (typeof entry !== 'string') continue;
    const trimmed = entry.trim();
    if (!trimmed || FORBIDDEN_KEYS.has(trimmed)) continue;
    if (!Object.prototype.hasOwnProperty.call(catalogLookup, trimmed)) continue;
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function normalizeRawPresetCandidate(raw: unknown): MecaPresetRecord | null {
  if (!isPlainRecord(raw)) return null;
  if (
    typeof raw.id !== 'string' ||
    typeof raw.name !== 'string' ||
    typeof raw.chassisId !== 'string'
  ) {
    return null;
  }

  const slots: MecaPresetSlotEntry[] = [];
  if (Array.isArray(raw.slots)) {
    for (const s of raw.slots) {
      if (!isPlainRecord(s)) continue;
      if (typeof s.slotId !== 'string' || typeof s.componentId !== 'string') {
        continue;
      }
      slots.push({
        slotId: s.slotId.trim(),
        componentId: s.componentId.trim(),
      });
    }
  }

  const updatedAt =
    typeof raw.updatedAt === 'number' &&
    Number.isFinite(raw.updatedAt) &&
    raw.updatedAt >= 0
      ? Math.floor(raw.updatedAt)
      : 0;

  return {
    id: raw.id.trim(),
    name: raw.name,
    chassisId: raw.chassisId.trim(),
    slots,
    updatedAt,
  };
}

/**
 * Normaliza un estado MECA proveniente de Firestore, memoria o localStorage.
 * Si el campo falta (cuentas previas a Fase 3) o está corrupto, devuelve
 * un `AccountMecaState` válido y compacto sin alterar otros datos de la cuenta.
 */
export function normalizeAccountMecaState(raw: unknown): AccountMecaState {
  if (!isPlainRecord(raw)) {
    return createEmptyAccountMecaState();
  }

  const ownedChassisIds = sanitizeOwnedIdList(
    raw.ownedChassisIds,
    MECA_CHASSIS_BY_ID
  );
  const ownedComponentIds = sanitizeOwnedIdList(
    raw.ownedComponentIds,
    MECA_COMPONENTS_BY_ID
  );

  const presets: MecaPresetRecord[] = [];
  const seenPresetIds = new Set<string>();

  if (Array.isArray(raw.presets)) {
    for (const rawPreset of raw.presets) {
      if (presets.length >= MECA_MAX_PRESETS) break;
      const candidate = normalizeRawPresetCandidate(rawPreset);
      if (!candidate || seenPresetIds.has(candidate.id)) continue;

      const validation = validateMecaPreset(candidate, {
        ownedChassisIds,
        ownedComponentIds,
        enforceOwnership: true,
      });
      if (!validation.valid) continue;

      seenPresetIds.add(candidate.id);
      presets.push({
        id: candidate.id,
        name: validation.sanitizedName,
        chassisId: candidate.chassisId,
        slots: validation.installedEntries.map((entry) => ({
          slotId: entry.slot.slotId,
          componentId: entry.component.id,
        })),
        updatedAt: candidate.updatedAt,
      });
    }
  }

  const rawEquipped =
    typeof raw.equippedPresetId === 'string'
      ? raw.equippedPresetId.trim()
      : null;
  const equippedPresetId =
    rawEquipped && seenPresetIds.has(rawEquipped) ? rawEquipped : null;

  return {
    schemaVersion: 1,
    ownedChassisIds,
    ownedComponentIds,
    presets,
    equippedPresetId,
  };
}

/**
 * Normaliza la lista acotada de `operationId` aplicados para compras MECA.
 */
export function normalizeMecaAppliedOperationIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!MECA_OPERATION_ID_PATTERN.test(trimmed)) continue;
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out.slice(-MAX_MECA_APPLIED_OPERATION_IDS);
}

/**
 * Resuelve de forma autoritativa un artículo del catálogo MECA (chasis o componente).
 * Devuelve `null` si el tipo o identificador no existe o tiene un precio inválido.
 */
export function lookupAuthoritativeMecaCatalogItem(
  itemKind: unknown,
  itemId: unknown
): MecaCatalogItemLookup | null {
  if (typeof itemKind !== 'string' || typeof itemId !== 'string') {
    return null;
  }
  const cleanId = itemId.trim();
  if (!cleanId || FORBIDDEN_KEYS.has(cleanId)) {
    return null;
  }

  if (itemKind === 'chassis') {
    if (!Object.prototype.hasOwnProperty.call(MECA_CHASSIS_BY_ID, cleanId)) {
      return null;
    }
    const chassis = MECA_CHASSIS_BY_ID[cleanId];
    if (
      !chassis ||
      !Number.isInteger(chassis.priceEstelas) ||
      chassis.priceEstelas <= 0
    ) {
      return null;
    }
    return {
      itemKind: 'chassis',
      itemId: chassis.id,
      name: chassis.name,
      priceEstelas: chassis.priceEstelas,
    };
  }

  if (itemKind === 'component') {
    if (!Object.prototype.hasOwnProperty.call(MECA_COMPONENTS_BY_ID, cleanId)) {
      return null;
    }
    const component = MECA_COMPONENTS_BY_ID[cleanId];
    if (
      !component ||
      !Number.isInteger(component.priceEstelas) ||
      component.priceEstelas <= 0
    ) {
      return null;
    }
    return {
      itemKind: 'component',
      itemId: component.id,
      name: component.name,
      priceEstelas: component.priceEstelas,
    };
  }

  return null;
}

/**
 * Verifica que un objeto serializable no contenga valores `undefined`
 * (requisito de compatibilidad con escrituras estrictas en Firestore).
 */
export function containsUndefinedDeep(value: unknown): boolean {
  if (value === undefined) return true;
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (containsUndefinedDeep(entry)) return true;
    }
    return false;
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (containsUndefinedDeep((value as Record<string, unknown>)[key])) {
      return true;
    }
  }
  return false;
}
