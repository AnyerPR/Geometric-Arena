import * as fs from 'fs';
import * as path from 'path';
import {
  sanitizePersistedCampaignRecord,
  type ICampaignPersistenceStore,
  type PersistedCampaignStateRecord,
} from '../../shared/types/CampaignPersistenceTypes';
import { registerCampaignPersistenceFactory } from '../entities/ServerCampaignSystem';

export { sanitizePersistedCampaignRecord, type PersistedCampaignStateRecord };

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

export class CampaignStateStore implements ICampaignPersistenceStore {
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

registerCampaignPersistenceFactory((options) => new CampaignStateStore(options));

