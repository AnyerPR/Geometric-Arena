import {
  INITIAL_EVOLUTION_ID,
} from '../../shared/config/EvolutionConfig';
import {
  PILOT_BASE_MAX_HP,
  type PilotActiveWeaponSlot,
  type ShipCalibrationProfileId,
} from '../../shared/config/SpaceStationConfig';
import {
  sanitizePersistedCampaignRecord,
  type ICampaignPersistenceStore,
  type PersistedCampaignStateRecord,
} from '../../shared/types/CampaignPersistenceTypes';
import { type PlayerControlMode } from '../../shared/protocol/GameProtocol';

/**
 * Claves estrictamente aisladas para el modo OFFLINE de Aegis-Hex.
 * NUNCA comparte ni sobrescribe claves de cuentas ONLINE, Firebase, Firestore ni Supervivencia.
 */
export const OFFLINE_AEGIS_IDB_NAME = 'geometric_arena_offline_aegis_db';
export const OFFLINE_AEGIS_IDB_STORE = 'offline_saves';
export const OFFLINE_AEGIS_RECORD_KEY = 'aegis_local_profile_v1';
export const OFFLINE_AEGIS_LOCALSTORAGE_KEY = 'geometric_arena_offline_aegis_v1';

export interface OfflineStorageBackend {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface OfflinePlayerSaveSnapshot {
  readonly name: string;
  readonly level: number;
  readonly currentLevelXp: number;
  readonly xpRequiredForNextLevel: number;
  readonly totalXpAccumulated: number;
  readonly polygonsDestroyed: number;
  readonly enemiesDefeated: number;
  readonly selectedBranch: string;
  readonly currentEvolutionId: string;
  readonly unlockedEvolutionIdsCsv: string;
  readonly controlMode: PlayerControlMode;
  readonly isShipDocked: boolean;
  readonly x: number;
  readonly y: number;
  readonly shipX: number;
  readonly shipY: number;
  readonly shipRotation: number;
  readonly shipCurrentHp: number;
  readonly shipMaxHp: number;
  readonly pilotCurrentHp: number;
  readonly pilotMaxHp: number;
  readonly calibrationProfileId: ShipCalibrationProfileId;
  readonly parts: number;
  readonly modules: number;
  readonly totalPartsEarned: number;
  readonly totalModulesEarned: number;
  readonly purchasedSkillIdsCsv: string;
  readonly collectedBossSkillIdsCsv: string;
  readonly isSlot2Unlocked: boolean;
  readonly slot1SkillId: string;
  readonly slot2SkillId: string;
  readonly medkitsCount: number;
  readonly emergencyProtocolId: string;
  readonly unlockedPilotEquipmentCsv: string;
  readonly equippedWeaponId: string;
  readonly equippedMeleeId: string;
  readonly equippedShieldId: string;
  readonly equippedUtilityId: string;
  readonly configuredAmmoType: string;
  readonly configuredAmmoReserve: number;
  readonly activePilotWeaponSlot: PilotActiveWeaponSlot;
  readonly pilotMagAmmo: number;
  readonly availableLabSamplesCsv: string;
  readonly analyzedLabSamplesCsv: string;
  readonly completedResearchIdsCsv: string;
  readonly claimedMissionRewardIdsCsv: string;
}

export interface OfflineAegisSaveDocument {
  readonly version: 1;
  readonly savedAtMs: number;
  readonly player: OfflinePlayerSaveSnapshot | null;
  readonly campaign: PersistedCampaignStateRecord | null;
}

interface BrowserGlobalStorageLike {
  readonly localStorage?: OfflineStorageBackend;
  readonly indexedDB?: {
    open(name: string, version?: number): {
      result: MinimalIdbDatabase;
      onupgradeneeded: (() => void) | null;
      onsuccess: (() => void) | null;
      onerror: (() => void) | null;
    };
  };
}

interface MinimalIdbDatabase {
  readonly objectStoreNames: { contains(name: string): boolean };
  createObjectStore(name: string): unknown;
  transaction(
    storeName: string,
    mode: 'readonly' | 'readwrite'
  ): {
    objectStore(name: string): {
      put(value: unknown, key: string): unknown;
      get(key: string): {
        result: unknown;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
      };
      delete(key: string): unknown;
    };
    oncomplete: (() => void) | null;
    onerror: (() => void) | null;
  };
  close(): void;
}

function getBrowserGlobal(): BrowserGlobalStorageLike {
  return globalThis as unknown as BrowserGlobalStorageLike;
}

function getDefaultStorageBackend(): OfflineStorageBackend | null {
  try {
    const ls = getBrowserGlobal().localStorage;
    if (ls && typeof ls.getItem === 'function') {
      return ls;
    }
  } catch {
    // Entornos sin localStorage disponible
  }
  return null;
}

function openOfflineIndexedDb(): Promise<MinimalIdbDatabase | null> {
  return new Promise((resolve) => {
    try {
      const idb = getBrowserGlobal().indexedDB;
      if (!idb || typeof idb.open !== 'function') {
        resolve(null);
        return;
      }
      const req = idb.open(OFFLINE_AEGIS_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(OFFLINE_AEGIS_IDB_STORE)) {
          db.createObjectStore(OFFLINE_AEGIS_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeToIndexedDb(
  key: string,
  doc: OfflineAegisSaveDocument
): Promise<boolean> {
  const db = await openOfflineIndexedDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(OFFLINE_AEGIS_IDB_STORE, 'readwrite');
      tx.objectStore(OFFLINE_AEGIS_IDB_STORE).put(doc, key);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

async function readFromIndexedDb(
  key: string
): Promise<OfflineAegisSaveDocument | null> {
  const db = await openOfflineIndexedDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(OFFLINE_AEGIS_IDB_STORE, 'readonly');
      const req = tx.objectStore(OFFLINE_AEGIS_IDB_STORE).get(key);
      req.onsuccess = () => {
        db.close();
        resolve(sanitizeOfflineSaveDocument(req.result));
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function deleteFromIndexedDb(key: string): Promise<void> {
  const db = await openOfflineIndexedDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(OFFLINE_AEGIS_IDB_STORE, 'readwrite');
      tx.objectStore(OFFLINE_AEGIS_IDB_STORE).delete(key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

function finiteNumber(value: unknown, fallback: number, min = -Infinity): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(min, value);
  }
  return fallback;
}

function sanitizePlayerSnapshot(raw: unknown): OfflinePlayerSaveSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const controlMode: PlayerControlMode = r.controlMode === 'PILOT' ? 'PILOT' : 'SHIP';
  const activeSlot: PilotActiveWeaponSlot =
    r.activePilotWeaponSlot === 'SLOT_1' ||
    r.activePilotWeaponSlot === 'SLOT_2' ||
    r.activePilotWeaponSlot === 'UNARMED'
      ? r.activePilotWeaponSlot
      : 'SLOT_1';
  const calibration: ShipCalibrationProfileId =
    r.calibrationProfileId === 'VECTOR_TRIM' ||
    r.calibrationProfileId === 'THERMAL_BALANCE' ||
    r.calibrationProfileId === 'DIAGNOSTIC_SYNC' ||
    r.calibrationProfileId === 'STANDARD'
      ? (r.calibrationProfileId as ShipCalibrationProfileId)
      : ('STANDARD' as ShipCalibrationProfileId);

  return {
    name:
      typeof r.name === 'string' && r.name.trim().length > 0
        ? r.name.trim().slice(0, 20)
        : 'Piloto Local',
    level: Math.floor(finiteNumber(r.level, 1, 1)),
    currentLevelXp: finiteNumber(r.currentLevelXp, 0, 0),
    xpRequiredForNextLevel: finiteNumber(r.xpRequiredForNextLevel, 100, 10),
    totalXpAccumulated: finiteNumber(r.totalXpAccumulated, 0, 0),
    polygonsDestroyed: Math.floor(finiteNumber(r.polygonsDestroyed, 0, 0)),
    enemiesDefeated: Math.floor(finiteNumber(r.enemiesDefeated, 0, 0)),
    selectedBranch: typeof r.selectedBranch === 'string' ? r.selectedBranch : '',
    currentEvolutionId:
      typeof r.currentEvolutionId === 'string' && r.currentEvolutionId.length > 0
        ? r.currentEvolutionId
        : INITIAL_EVOLUTION_ID,
    unlockedEvolutionIdsCsv:
      typeof r.unlockedEvolutionIdsCsv === 'string' &&
      r.unlockedEvolutionIdsCsv.length > 0
        ? r.unlockedEvolutionIdsCsv
        : INITIAL_EVOLUTION_ID,
    controlMode,
    isShipDocked: Boolean(r.isShipDocked),
    x: finiteNumber(r.x, 3200),
    y: finiteNumber(r.y, 4560),
    shipX: finiteNumber(r.shipX, 3200),
    shipY: finiteNumber(r.shipY, 4560),
    shipRotation: finiteNumber(r.shipRotation, -Math.PI / 2),
    shipCurrentHp: finiteNumber(r.shipCurrentHp, 140, 1),
    shipMaxHp: finiteNumber(r.shipMaxHp, 140, 10),
    pilotCurrentHp: finiteNumber(r.pilotCurrentHp, PILOT_BASE_MAX_HP, 1),
    pilotMaxHp: finiteNumber(r.pilotMaxHp, PILOT_BASE_MAX_HP, 10),
    calibrationProfileId: calibration,
    parts: Math.floor(finiteNumber(r.parts, 0, 0)),
    modules: Math.floor(finiteNumber(r.modules, 0, 0)),
    totalPartsEarned: Math.floor(finiteNumber(r.totalPartsEarned, 0, 0)),
    totalModulesEarned: Math.floor(finiteNumber(r.totalModulesEarned, 0, 0)),
    purchasedSkillIdsCsv:
      typeof r.purchasedSkillIdsCsv === 'string' ? r.purchasedSkillIdsCsv : '',
    collectedBossSkillIdsCsv:
      typeof r.collectedBossSkillIdsCsv === 'string'
        ? r.collectedBossSkillIdsCsv
        : '',
    isSlot2Unlocked: Boolean(r.isSlot2Unlocked),
    slot1SkillId: typeof r.slot1SkillId === 'string' ? r.slot1SkillId : '',
    slot2SkillId: typeof r.slot2SkillId === 'string' ? r.slot2SkillId : '',
    medkitsCount: Math.floor(finiteNumber(r.medkitsCount, 1, 0)),
    emergencyProtocolId:
      typeof r.emergencyProtocolId === 'string' && r.emergencyProtocolId.length > 0
        ? r.emergencyProtocolId
        : 'STANDARD_TRIAGE',
    unlockedPilotEquipmentCsv:
      typeof r.unlockedPilotEquipmentCsv === 'string' &&
      r.unlockedPilotEquipmentCsv.length > 0
        ? r.unlockedPilotEquipmentCsv
        : 'PULSE_CARBINE,ENERGY_SWORD,AEGIS_KINETIC_VEST,TACTICAL_SCANNER',
    equippedWeaponId:
      typeof r.equippedWeaponId === 'string' ? r.equippedWeaponId : 'PULSE_CARBINE',
    equippedMeleeId:
      typeof r.equippedMeleeId === 'string' ? r.equippedMeleeId : 'ENERGY_SWORD',
    equippedShieldId:
      typeof r.equippedShieldId === 'string'
        ? r.equippedShieldId
        : 'AEGIS_KINETIC_VEST',
    equippedUtilityId:
      typeof r.equippedUtilityId === 'string'
        ? r.equippedUtilityId
        : 'TACTICAL_SCANNER',
    configuredAmmoType:
      typeof r.configuredAmmoType === 'string' && r.configuredAmmoType.length > 0
        ? r.configuredAmmoType
        : 'STANDARD_CELL',
    configuredAmmoReserve: Math.floor(
      finiteNumber(r.configuredAmmoReserve, 120, 0)
    ),
    activePilotWeaponSlot: activeSlot,
    pilotMagAmmo: Math.floor(finiteNumber(r.pilotMagAmmo, 24, 0)),
    availableLabSamplesCsv:
      typeof r.availableLabSamplesCsv === 'string' &&
      r.availableLabSamplesCsv.length > 0
        ? r.availableLabSamplesCsv
        : 'SMP-POLY-SQUARE,SMP-ANOM-FLUX',
    analyzedLabSamplesCsv:
      typeof r.analyzedLabSamplesCsv === 'string' ? r.analyzedLabSamplesCsv : '',
    completedResearchIdsCsv:
      typeof r.completedResearchIdsCsv === 'string'
        ? r.completedResearchIdsCsv
        : '',
    claimedMissionRewardIdsCsv:
      typeof r.claimedMissionRewardIdsCsv === 'string'
        ? r.claimedMissionRewardIdsCsv
        : '',
  };
}

export function sanitizeOfflineSaveDocument(
  raw: unknown
): OfflineAegisSaveDocument | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const player = sanitizePlayerSnapshot(rec.player);
  const campaign = sanitizePersistedCampaignRecord(rec.campaign);
  if (!player && !campaign) return null;
  return {
    version: 1,
    savedAtMs: finiteNumber(rec.savedAtMs, Date.now(), 0),
    player,
    campaign,
  };
}

/**
 * Almacén persistente local para el modo OFFLINE de Aegis-Hex.
 * Usa IndexedDB en navegador con espejo síncrono en localStorage para garantizar
 * carga instantánea y guardado seguro al cerrar la pestaña, sin tocar nunca el
 * almacenamiento ONLINE ni requerir red/Firebase/cuentas.
 */
export class OfflineProgressStore {
  private readonly storageKey: string;
  private readonly recordKey: string;
  private readonly backend: OfflineStorageBackend | null;
  private readonly useIndexedDb: boolean;
  private cachedDoc: OfflineAegisSaveDocument | null = null;

  constructor(options?: {
    readonly storageKey?: string;
    readonly recordKey?: string;
    readonly backend?: OfflineStorageBackend | null;
    readonly useIndexedDb?: boolean;
  }) {
    this.storageKey = options?.storageKey ?? OFFLINE_AEGIS_LOCALSTORAGE_KEY;
    this.recordKey = options?.recordKey ?? OFFLINE_AEGIS_RECORD_KEY;
    this.backend =
      options && 'backend' in options
        ? (options.backend ?? null)
        : getDefaultStorageBackend();
    this.useIndexedDb =
      options?.useIndexedDb !== false &&
      !(options && 'backend' in options) &&
      typeof getBrowserGlobal().indexedDB !== 'undefined';
  }

  /**
   * Hidrata primero desde IndexedDB (si existe en navegador) y hace fallback/sincronización
   * con el espejo localStorage para que `loadSync()` devuelva el registro más reciente.
   */
  public async hydrateFromLocalPersistence(): Promise<OfflineAegisSaveDocument | null> {
    const syncDoc = this.loadSync();
    if (!this.useIndexedDb) {
      return syncDoc;
    }
    const idbDoc = await readFromIndexedDb(this.recordKey);
    if (!idbDoc && syncDoc) {
      void writeToIndexedDb(this.recordKey, syncDoc);
      return syncDoc;
    }
    if (idbDoc && (!syncDoc || idbDoc.savedAtMs >= syncDoc.savedAtMs)) {
      this.cachedDoc = idbDoc;
      this.writeSyncMirror(idbDoc);
      return idbDoc;
    }
    return syncDoc;
  }

  public loadSync(): OfflineAegisSaveDocument | null {
    if (this.cachedDoc) {
      return this.cachedDoc;
    }
    if (!this.backend) {
      return null;
    }
    try {
      const raw = this.backend.getItem(this.storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const sanitized = sanitizeOfflineSaveDocument(parsed);
      this.cachedDoc = sanitized;
      return sanitized;
    } catch {
      return null;
    }
  }

  public saveDocument(
    partial: {
      readonly player?: OfflinePlayerSaveSnapshot | null;
      readonly campaign?: PersistedCampaignStateRecord | null;
    }
  ): OfflineAegisSaveDocument {
    const prev = this.loadSync();
    const mergedCampaign = this.mergeCampaignRecords(
      prev?.campaign ?? null,
      partial.campaign !== undefined ? partial.campaign : (prev?.campaign ?? null)
    );
    const nextDoc: OfflineAegisSaveDocument = {
      version: 1,
      savedAtMs: Date.now(),
      player:
        partial.player !== undefined ? partial.player : (prev?.player ?? null),
      campaign: mergedCampaign,
    };
    this.cachedDoc = nextDoc;
    this.writeSyncMirror(nextDoc);
    if (this.useIndexedDb) {
      void writeToIndexedDb(this.recordKey, nextDoc);
    }
    return nextDoc;
  }

  public async clearAll(): Promise<void> {
    this.cachedDoc = null;
    try {
      this.backend?.removeItem(this.storageKey);
    } catch {
      // ignore
    }
    if (this.useIndexedDb) {
      await deleteFromIndexedDb(this.recordKey);
    }
  }

  public hasSavedProgress(): boolean {
    return this.loadSync() !== null;
  }

  /**
   * Adaptador `ICampaignPersistenceStore` para que `ServerCampaignSystem` lea y persista
   * directamente sus flags (`keyMissionCompleted`, `hangarCleared`, `hangarRespawnDisabled`,
   * niveles de acceso 1..50) en el almacén OFFLINE aislado.
   */
  public createCampaignPersistenceAdapter(): ICampaignPersistenceStore {
    return {
      isEnabled: () => true,
      load: () => {
        return this.loadSync()?.campaign ?? null;
      },
      save: (record: PersistedCampaignStateRecord) => {
        this.saveDocument({ campaign: record });
        return true;
      },
      deleteProfile: () => {
        void this.clearAll();
        return true;
      },
    };
  }

  private writeSyncMirror(doc: OfflineAegisSaveDocument): void {
    if (!this.backend) return;
    try {
      this.backend.setItem(this.storageKey, JSON.stringify(doc));
    } catch {
      // QuotaExceededError o entorno restringido
    }
  }

  private mergeCampaignRecords(
    prev: PersistedCampaignStateRecord | null,
    next: PersistedCampaignStateRecord | null
  ): PersistedCampaignStateRecord | null {
    if (!next) return prev;
    if (!prev) return sanitizePersistedCampaignRecord(next);

    const mergedKeyDone = Boolean(
      prev.keyMissionCompleted || next.keyMissionCompleted
    );
    const mergedHangarCleared = Boolean(
      prev.hangarCleared || next.hangarCleared
    );
    const mergedRespawnDisabled = Boolean(
      prev.hangarRespawnDisabled ||
        next.hangarRespawnDisabled ||
        (mergedKeyDone && mergedHangarCleared)
    );

    const mergedLevels: Record<string, number> = { ...prev.accessPointLevels };
    for (const [k, v] of Object.entries(next.accessPointLevels)) {
      mergedLevels[k] = Math.max(mergedLevels[k] ?? 1, v);
    }

    return sanitizePersistedCampaignRecord({
      ...next,
      keyMissionCompleted: mergedKeyDone,
      hangarCleared: mergedHangarCleared,
      hangarRespawnDisabled: mergedRespawnDisabled,
      hangarKeyGranted: Boolean(
        prev.hangarKeyGranted || next.hangarKeyGranted || mergedKeyDone
      ),
      hangarDoorUnlocked: Boolean(
        prev.hangarDoorUnlocked || next.hangarDoorUnlocked || mergedKeyDone
      ),
      hangarLiberated: Boolean(
        prev.hangarLiberated || next.hangarLiberated || mergedHangarCleared
      ),
      currentPhaseId: mergedRespawnDisabled
        ? 'PHASE_3_ACCESS_DEFENSE'
        : next.currentPhaseId,
      accessPointLevels: mergedLevels,
      updatedAtMs: Date.now(),
    });
  }
}

export const defaultOfflineProgressStore = new OfflineProgressStore();
