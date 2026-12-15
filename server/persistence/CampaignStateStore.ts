import * as fs from 'fs';
import * as path from 'path';
import {
  CAMPAIGN_ACCESS_MAX_LEVEL,
  CAMPAIGN_ACCESS_MIN_LEVEL,
  CAMPAIGN_ID_ACT_1,
  type CampaignPhaseId,
} from '../../shared/config/StationCampaignConfig';

/**
 * Estado persistente autoritativo de campaña cooperativa en servidor (independiente de
 * Firebase/Auth/cuentas). Preserva `keyMissionCompleted`, `hangarCleared`, el bloqueo
 * permanente `hangarRespawnDisabled` y los niveles 1..50 de los accesos de la estación.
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

interface CampaignStateFileEnvelope {
  readonly version: 1;
  readonly profiles: Record<string, PersistedCampaignStateRecord>;
}

const DEFAULT_PERSISTENCE_PATH = path.resolve(
  process.cwd(),
  'server',
  'data',
  'campaign-state.json'
);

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

export class CampaignStateStore {
  private readonly filePath: string;
  private readonly enabled: boolean;

  constructor(options?: { readonly filePath?: string; readonly enabled?: boolean }) {
    this.filePath = options?.filePath || DEFAULT_PERSISTENCE_PATH;
    this.enabled = options?.enabled !== false;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public getFilePath(): string {
    return this.filePath;
  }

  public load(profileKey: string = 'default'): PersistedCampaignStateRecord | null {
    if (!this.enabled) return null;
    try {
      if (!fs.existsSync(this.filePath)) {
        return null;
      }
      const rawText = fs.readFileSync(this.filePath, 'utf8');
      if (!rawText.trim()) return null;
      const parsed = JSON.parse(rawText) as Partial<CampaignStateFileEnvelope>;
      const rawProfile = parsed?.profiles?.[profileKey];
      return sanitizePersistedCampaignRecord(rawProfile);
    } catch {
      return null;
    }
  }

  public save(
    record: PersistedCampaignStateRecord,
    profileKey: string = 'default'
  ): boolean {
    if (!this.enabled) return false;
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }

      let existingProfiles: Record<string, PersistedCampaignStateRecord> = {};
      if (fs.existsSync(this.filePath)) {
        try {
          const rawText = fs.readFileSync(this.filePath, 'utf8');
          const parsed = JSON.parse(rawText) as Partial<CampaignStateFileEnvelope>;
          if (parsed?.profiles && typeof parsed.profiles === 'object') {
            existingProfiles = { ...parsed.profiles };
          }
        } catch {
          existingProfiles = {};
        }
      }

      // Nunca degradar flags ya completados/deshabilitados en disco
      const prev = sanitizePersistedCampaignRecord(existingProfiles[profileKey]);
      const mergedKeyDone = Boolean(prev?.keyMissionCompleted || record.keyMissionCompleted);
      const mergedHangarCleared = Boolean(prev?.hangarCleared || record.hangarCleared);
      const mergedRespawnDisabled = Boolean(
        prev?.hangarRespawnDisabled ||
          record.hangarRespawnDisabled ||
          (mergedKeyDone && mergedHangarCleared)
      );

      const finalRecord: PersistedCampaignStateRecord = {
        ...record,
        version: 1,
        keyMissionCompleted: mergedKeyDone,
        hangarCleared: mergedHangarCleared,
        hangarRespawnDisabled: mergedRespawnDisabled,
        hangarKeyGranted: Boolean(prev?.hangarKeyGranted || record.hangarKeyGranted || mergedKeyDone),
        hangarDoorUnlocked: Boolean(prev?.hangarDoorUnlocked || record.hangarDoorUnlocked || mergedKeyDone),
        hangarLiberated: Boolean(prev?.hangarLiberated || record.hangarLiberated || mergedHangarCleared),
        currentPhaseId: mergedRespawnDisabled
          ? 'PHASE_3_ACCESS_DEFENSE'
          : record.currentPhaseId,
        updatedAtMs: Date.now(),
      };

      existingProfiles[profileKey] = finalRecord;
      const envelope: CampaignStateFileEnvelope = {
        version: 1,
        profiles: existingProfiles,
      };

      const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(envelope, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.filePath);
      return true;
    } catch {
      return false;
    }
  }

  public deleteProfile(profileKey: string): boolean {
    if (!this.enabled) return false;
    try {
      if (!fs.existsSync(this.filePath)) return true;
      const rawText = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(rawText) as Partial<CampaignStateFileEnvelope>;
      if (!parsed?.profiles || !(profileKey in parsed.profiles)) return true;
      const nextProfiles = { ...parsed.profiles };
      delete nextProfiles[profileKey];
      const envelope: CampaignStateFileEnvelope = {
        version: 1,
        profiles: nextProfiles,
      };
      const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(envelope, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.filePath);
      return true;
    } catch {
      return false;
    }
  }
}
