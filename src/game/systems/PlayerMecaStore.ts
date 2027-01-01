/**
 * ALMACÉN DE INVENTARIO Y PRESETS MECA UNION (FASE 3) — CLIENTE ONLINE / INVITADO OFFLINE
 *
 * - Con cuenta autenticada: refleja estrictamente `AccountProgressDocument.meca`
 *   procedente del servidor autoritativo (sin escribir en localStorage).
 * - Como invitado / offline: persiste el inventario MECA y hasta 5 diseños validados
 *   en `localStorage` (`geometric_arena_meca_guest_v1`) y coordina el saldo local de
 *   Estelas con `playerCosmeticStore` para mantener la economía local unificada.
 */

import type { AccountProgressDocument } from '../../../shared/config/AccountSchemaConfig';
import {
  MECA_MAX_PRESETS,
  createEmptyAccountMecaState,
} from '../../../shared/config/MecaCatalogConfig';
import {
  lookupAuthoritativeMecaCatalogItem,
  normalizeAccountMecaState,
  type MecaPurchaseItemKind,
} from '../../../shared/meca/MecaPersistence';
import type {
  AccountMecaState,
  MecaPresetRecord,
} from '../../../shared/meca/MecaTypes';
import { validateMecaPreset } from '../../../shared/meca/MecaValidator';
import { playerCosmeticStore } from './PlayerCosmeticStore';

export const LOCAL_MECA_STORAGE_KEY = 'geometric_arena_meca_guest_v1';

export interface MecaStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface LocalMecaActionResult {
  readonly ok: boolean;
  readonly message: string;
  readonly state: AccountMecaState;
}

type MecaStoreListener = (state: AccountMecaState) => void;

function getDefaultLocalStorage(): MecaStorageLike | null {
  const g = globalThis as unknown as { localStorage?: MecaStorageLike };
  try {
    return g.localStorage ?? null;
  } catch {
    return null;
  }
}

function readLocalMecaState(storage: MecaStorageLike | null): AccountMecaState {
  if (!storage) return createEmptyAccountMecaState();
  try {
    const raw = storage.getItem(LOCAL_MECA_STORAGE_KEY);
    if (!raw) return createEmptyAccountMecaState();
    return normalizeAccountMecaState(JSON.parse(raw));
  } catch {
    return createEmptyAccountMecaState();
  }
}

function writeLocalMecaState(
  storage: MecaStorageLike | null,
  state: AccountMecaState
): void {
  if (!storage) return;
  try {
    storage.setItem(LOCAL_MECA_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignorar cuota de almacenamiento local
  }
}

export class PlayerMecaStore {
  private readonly storageProvider: () => MecaStorageLike | null;
  private readonly spendGuestEstelas: (amount: number) => {
    readonly ok: boolean;
    readonly remainingEstelas: number;
    readonly message?: string;
  };
  private localState: AccountMecaState;
  private accountMecaState: AccountMecaState | null = null;
  private readonly listeners = new Set<MecaStoreListener>();

  constructor(options?: {
    readonly storage?: MecaStorageLike | null;
    readonly spendGuestEstelas?: (amount: number) => {
      readonly ok: boolean;
      readonly remainingEstelas: number;
      readonly message?: string;
    };
  }) {
    this.storageProvider =
      options && 'storage' in options
        ? () => options.storage ?? null
        : () => getDefaultLocalStorage();
    this.spendGuestEstelas =
      options?.spendGuestEstelas ??
      ((amount: number) => playerCosmeticStore.spendLocalEstelas(amount));
    this.localState = readLocalMecaState(this.storageProvider());
  }

  public syncFromAccountProgress(
    progress: AccountProgressDocument | null
  ): void {
    this.accountMecaState = progress
      ? normalizeAccountMecaState(progress.meca)
      : null;
    this.notify();
  }

  public getState(): AccountMecaState {
    if (this.accountMecaState) {
      return this.accountMecaState;
    }
    return this.localState;
  }

  public getLocalGuestState(): AccountMecaState {
    return this.localState;
  }

  public reloadLocalGuestState(): AccountMecaState {
    this.localState = readLocalMecaState(this.storageProvider());
    this.notify();
    return this.localState;
  }

  public subscribe(listener: MecaStoreListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    const snap = this.getState();
    this.listeners.forEach((fn) => {
      try {
        fn(snap);
      } catch {
        // Ignorar errores de suscriptores
      }
    });
  }

  /**
   * Compra un chasis o componente en modo Invitado/Offline usando el saldo local
   * compartido de Estelas en `PlayerCosmeticStore`.
   */
  public purchaseLocalGuestItem(
    itemKind: MecaPurchaseItemKind,
    itemId: string
  ): LocalMecaActionResult {
    if (this.accountMecaState) {
      return {
        ok: false,
        message: 'Las compras de cuentas autenticadas se procesan en el servidor.',
        state: this.accountMecaState,
      };
    }

    const catalogItem = lookupAuthoritativeMecaCatalogItem(itemKind, itemId);
    if (!catalogItem) {
      return {
        ok: false,
        message: 'Artículo MECA no encontrado en el catálogo.',
        state: this.localState,
      };
    }

    const alreadyOwned =
      catalogItem.itemKind === 'chassis'
        ? this.localState.ownedChassisIds.includes(catalogItem.itemId)
        : this.localState.ownedComponentIds.includes(catalogItem.itemId);
    if (alreadyOwned) {
      return {
        ok: false,
        message: `${catalogItem.name} ya forma parte de tu inventario local MECA.`,
        state: this.localState,
      };
    }

    const spend = this.spendGuestEstelas(catalogItem.priceEstelas);
    if (!spend.ok) {
      return {
        ok: false,
        message:
          spend.message ??
          `Estelas insuficientes (${spend.remainingEstelas}/${catalogItem.priceEstelas}).`,
        state: this.localState,
      };
    }

    this.localState = {
      ...this.localState,
      ownedChassisIds:
        catalogItem.itemKind === 'chassis'
          ? [...this.localState.ownedChassisIds, catalogItem.itemId]
          : this.localState.ownedChassisIds,
      ownedComponentIds:
        catalogItem.itemKind === 'component'
          ? [...this.localState.ownedComponentIds, catalogItem.itemId]
          : this.localState.ownedComponentIds,
    };
    writeLocalMecaState(this.storageProvider(), this.localState);
    this.notify();

    return {
      ok: true,
      message: `${catalogItem.name} adquirido en modo local por ${catalogItem.priceEstelas} Estelas.`,
      state: this.localState,
    };
  }

  public saveLocalGuestPreset(
    preset: MecaPresetRecord
  ): LocalMecaActionResult {
    if (this.accountMecaState) {
      return {
        ok: false,
        message: 'Los diseños de cuentas autenticadas se guardan en el servidor.',
        state: this.accountMecaState,
      };
    }

    const validation = validateMecaPreset(preset, {
      ownedChassisIds: this.localState.ownedChassisIds,
      ownedComponentIds: this.localState.ownedComponentIds,
      enforceOwnership: true,
    });
    if (!validation.valid) {
      return {
        ok: false,
        message:
          validation.issues[0]?.message ?? 'El diseño MECA local no es válido.',
        state: this.localState,
      };
    }

    const existingIdx = this.localState.presets.findIndex(
      (p) => p.id === preset.id
    );
    if (existingIdx < 0 && this.localState.presets.length >= MECA_MAX_PRESETS) {
      return {
        ok: false,
        message: `Límite máximo de ${MECA_MAX_PRESETS} diseños MECA alcanzado.`,
        state: this.localState,
      };
    }

    const sanitized: MecaPresetRecord = {
      id: preset.id.trim(),
      name: validation.sanitizedName,
      chassisId: preset.chassisId.trim(),
      slots: validation.installedEntries.map((entry) => ({
        slotId: entry.slot.slotId,
        componentId: entry.component.id,
      })),
      updatedAt: Date.now(),
    };

    const nextPresets =
      existingIdx >= 0
        ? this.localState.presets.map((p, idx) =>
            idx === existingIdx ? sanitized : p
          )
        : [...this.localState.presets, sanitized];

    this.localState = {
      ...this.localState,
      presets: nextPresets,
    };
    writeLocalMecaState(this.storageProvider(), this.localState);
    this.notify();

    return {
      ok: true,
      message: `Diseño "${sanitized.name}" guardado en almacenamiento local.`,
      state: this.localState,
    };
  }

  public deleteLocalGuestPreset(presetId: string): LocalMecaActionResult {
    if (this.accountMecaState) {
      return {
        ok: false,
        message: 'Los diseños de cuentas autenticadas se gestionan en el servidor.',
        state: this.accountMecaState,
      };
    }
    const exists = this.localState.presets.some((p) => p.id === presetId);
    if (!exists) {
      return {
        ok: false,
        message: 'Diseño MECA local no encontrado.',
        state: this.localState,
      };
    }
    this.localState = {
      ...this.localState,
      presets: this.localState.presets.filter((p) => p.id !== presetId),
      equippedPresetId:
        this.localState.equippedPresetId === presetId
          ? null
          : this.localState.equippedPresetId,
    };
    writeLocalMecaState(this.storageProvider(), this.localState);
    this.notify();
    return {
      ok: true,
      message: 'Diseño MECA local eliminado.',
      state: this.localState,
    };
  }

  public equipLocalGuestPreset(presetId: string | null): LocalMecaActionResult {
    if (this.accountMecaState) {
      return {
        ok: false,
        message: 'El equipamiento de cuentas autenticadas se gestiona en el servidor.',
        state: this.accountMecaState,
      };
    }
    if (presetId === null) {
      this.localState = { ...this.localState, equippedPresetId: null };
      writeLocalMecaState(this.storageProvider(), this.localState);
      this.notify();
      return {
        ok: true,
        message: 'Modo Clásico activado en modo local.',
        state: this.localState,
      };
    }
    const preset = this.localState.presets.find((p) => p.id === presetId);
    if (!preset) {
      return {
        ok: false,
        message: 'Diseño MECA local no encontrado.',
        state: this.localState,
      };
    }
    this.localState = { ...this.localState, equippedPresetId: preset.id };
    writeLocalMecaState(this.storageProvider(), this.localState);
    this.notify();
    return {
      ok: true,
      message: `Diseño "${preset.name}" equipado en modo local.`,
      state: this.localState,
    };
  }
}

export const playerMecaStore = new PlayerMecaStore();
