import {
  CAMPAIGN_ACCESS_MAX_LEVEL,
  CAMPAIGN_ACCESS_MIN_LEVEL,
  CAMPAIGN_ID_ACT_1,
  type CampaignPhaseId,
} from '../config/StationCampaignConfig';

/**
 * Estado persistente autoritativo de campaña (compartido entre servidor Node y modo OFFLINE local).
 * Independiente de Firebase, autenticación y cuentas online.
 */
export interface PersistedCampaignStateRecord {
  readonly version: 1;
  readonly campaignId: string;
  readonly keyMissionCompleted: boolean;
  readonly hangarCleared: boolean;
  readonly hangarRespawnDisabled: boolean;
  readonly hangarKeyGranted: boolean;
  readonly hangarDoorUnlocked: boolean;
  readonly hangarLiberated: boolean;
  readonly currentPhaseId: CampaignPhaseId;
  readonly phase1ValidKills: number;
  readonly phase2HangarKills: number;
  readonly accessPointLevels: Record<string, number>;
  readonly accessPointIntegrity: Record<string, number>;
  readonly updatedAtMs: number;
}

export interface ICampaignPersistenceStore {
  isEnabled(): boolean;
  load(profileKey?: string): PersistedCampaignStateRecord | null;
  save(record: PersistedCampaignStateRecord, profileKey?: string): boolean;
  deleteProfile?(profileKey: string): boolean;
}

export interface CampaignPersistenceOptions {
  readonly enabled: boolean;
  readonly filePath?: string;
  readonly profileKey?: string;
  readonly store?: ICampaignPersistenceStore;
}

export const NOOP_CAMPAIGN_PERSISTENCE_STORE: ICampaignPersistenceStore = {
  isEnabled: () => false,
  load: () => null,
  save: () => false,
};

function sanitizePhaseId(raw: unknown): CampaignPhaseId {
  if (
    raw === 'PHASE_1_HANGAR_KEY' ||
    raw === 'PHASE_2_LIBERATE_HANGAR' ||
    raw === 'PHASE_3_ACCESS_DEFENSE'
  ) {
    return raw;
  }
  return 'PHASE_1_HANGAR_KEY';
}

function sanitizeLevelMap(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'number' && Number.isFinite(v)) {
      out[k] = Math.max(
        CAMPAIGN_ACCESS_MIN_LEVEL,
        Math.min(CAMPAIGN_ACCESS_MAX_LEVEL, Math.floor(v))
      );
    }
  }
  return out;
}

function sanitizeIntegrityMap(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      out[k] = Math.round(v);
    }
  }
  return out;
}

export function sanitizePersistedCampaignRecord(
  raw: unknown
): PersistedCampaignStateRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const keyMissionCompleted = Boolean(rec.keyMissionCompleted);
  const hangarCleared = Boolean(rec.hangarCleared);
  // Regla obligatoria: cuando ambos estados son verdaderos, hangarRespawnDisabled es permanente
  const hangarRespawnDisabled =
    Boolean(rec.hangarRespawnDisabled) || (keyMissionCompleted && hangarCleared);
  const hangarKeyGranted = Boolean(rec.hangarKeyGranted) || keyMissionCompleted;
  const hangarDoorUnlocked = Boolean(rec.hangarDoorUnlocked) || hangarKeyGranted;
  const hangarLiberated = Boolean(rec.hangarLiberated) || hangarCleared;

  let currentPhaseId = sanitizePhaseId(rec.currentPhaseId);
  if (hangarRespawnDisabled || (keyMissionCompleted && hangarCleared)) {
    currentPhaseId = 'PHASE_3_ACCESS_DEFENSE';
  } else if (keyMissionCompleted && currentPhaseId === 'PHASE_1_HANGAR_KEY') {
    currentPhaseId = 'PHASE_2_LIBERATE_HANGAR';
  }

  return {
    version: 1,
    campaignId:
      typeof rec.campaignId === 'string' && rec.campaignId.trim().length > 0
        ? rec.campaignId
        : CAMPAIGN_ID_ACT_1,
    keyMissionCompleted,
    hangarCleared,
    hangarRespawnDisabled,
    hangarKeyGranted,
    hangarDoorUnlocked,
    hangarLiberated,
    currentPhaseId,
    phase1ValidKills:
      typeof rec.phase1ValidKills === 'number' && Number.isFinite(rec.phase1ValidKills)
        ? Math.max(0, Math.floor(rec.phase1ValidKills))
        : keyMissionCompleted
          ? 3
          : 0,
    phase2HangarKills:
      typeof rec.phase2HangarKills === 'number' && Number.isFinite(rec.phase2HangarKills)
        ? Math.max(0, Math.floor(rec.phase2HangarKills))
        : hangarCleared
          ? 5
          : 0,
    accessPointLevels: sanitizeLevelMap(rec.accessPointLevels),
    accessPointIntegrity: sanitizeIntegrityMap(rec.accessPointIntegrity),
    updatedAtMs:
      typeof rec.updatedAtMs === 'number' && Number.isFinite(rec.updatedAtMs)
        ? rec.updatedAtMs
        : Date.now(),
  };
}
