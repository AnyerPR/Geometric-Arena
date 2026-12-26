/**
 * ETAPA 6 — CONFIGURACIÓN, VALIDACIÓN Y ESQUEMAS COMPARTIDOS DE CUENTAS
 * Y GUARDADO PERMANENTE (FIREBASE FIRESTORE SPARK + AUTENTICACIÓN PROPIA)
 *
 * Reglas de diseño:
 *  - Tipos puros compartidos entre servidor autoritativo y cliente React.
 *  - Nunca expone contraseñas ni hashes en DTOs públicos.
 *  - Compatible con los límites gratuitos de Firebase Spark (documentos compactos,
 *    revisiones monotónicas y deduplicación acotada de recompensas).
 */

import { INITIAL_EVOLUTION_ID } from './EvolutionConfig';
import {
  createInitialGladiatorProfile,
  normalizeGladiatorProfile,
  type AccountGladiatorProfile,
} from './MedievalArenaConfig';
import { createEmptyAccountMecaState } from './MecaCatalogConfig';
import {
  normalizeAccountMecaState,
  normalizeMecaAppliedOperationIds,
} from '../meca/MecaPersistence';
import type { AccountMecaState } from '../meca/MecaTypes';
import type {
  AegisPlayerProgressionFirestoreDoc,
  AegisRankId,
} from './StationMissionProgressionConfig';

export const ACCOUNT_SCHEMA_VERSION = 1 as const;

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 18;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
export const EMAIL_MAX_LENGTH = 254;
export const MAX_APPLIED_REWARD_IDS = 200;

export const USERNAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,17}$/;
export const EMAIL_PATTERN =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/;

const RESERVED_USERNAMES = new Set<string>([
  'admin',
  'administrator',
  'root',
  'system',
  'server',
  'aegis',
  'aegis-hex',
  'aegishex',
  'moderator',
  'mod',
  'support',
  'soporte',
  'guest',
  'invitado',
  'null',
  'undefined',
]);

export type AccountStorageMode = 'FIRESTORE_ACTIVE' | 'MEMORY_FALLBACK';
export type EmailDeliveryMode = 'SMTP_ACTIVE' | 'DEV_PREVIEW';
export type AccountSyncState =
  | 'IDLE'
  | 'SYNCING'
  | 'SAVED'
  | 'ERROR'
  | 'LOCAL_ONLY'
  | 'QUOTA_LIMIT';

export type AccountAuthErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_EMAIL'
  | 'INVALID_USERNAME'
  | 'INVALID_PASSWORD'
  | 'EMAIL_TAKEN'
  | 'USERNAME_TAKEN'
  | 'INVALID_CREDENTIALS'
  | 'ACCOUNT_LOCKED'
  | 'RATE_LIMITED'
  | 'UNAUTHORIZED'
  | 'TOKEN_EXPIRED'
  | 'TOKEN_INVALID'
  | 'TOKEN_USED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'QUOTA_EXCEEDED'
  | 'INTERNAL_ERROR';

export interface FieldValidationResult {
  readonly ok: boolean;
  readonly normalized: string;
  readonly reason?: string;
}

export function normalizeEmail(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase();
}

export function validateEmailAddress(raw: unknown): FieldValidationResult {
  const normalized = normalizeEmail(raw);
  if (!normalized) {
    return { ok: false, normalized: '', reason: 'El correo electrónico es obligatorio.' };
  }
  if (normalized.length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(normalized)) {
    return {
      ok: false,
      normalized,
      reason: 'Introduce un correo electrónico con formato válido.',
    };
  }
  return { ok: true, normalized };
}

export function normalizeUsernameForLookup(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase();
}

export function validateUsernameInput(raw: unknown): FieldValidationResult {
  if (typeof raw !== 'string') {
    return { ok: false, normalized: '', reason: 'El nombre de usuario es obligatorio.' };
  }
  const display = raw.trim();
  const canonical = display.toLowerCase();
  if (display.length < USERNAME_MIN_LENGTH || display.length > USERNAME_MAX_LENGTH) {
    return {
      ok: false,
      normalized: canonical,
      reason: `El nombre de usuario debe tener entre ${USERNAME_MIN_LENGTH} y ${USERNAME_MAX_LENGTH} caracteres.`,
    };
  }
  if (!USERNAME_PATTERN.test(display)) {
    return {
      ok: false,
      normalized: canonical,
      reason:
        'Solo se permiten letras, números, guion (-) y guion bajo (_), iniciando con letra o número.',
    };
  }
  if (RESERVED_USERNAMES.has(canonical)) {
    return {
      ok: false,
      normalized: canonical,
      reason: 'Ese nombre de usuario está reservado por el sistema.',
    };
  }
  return { ok: true, normalized: canonical };
}

export function validatePasswordStrength(raw: unknown): FieldValidationResult {
  if (typeof raw !== 'string') {
    return { ok: false, normalized: '', reason: 'La contraseña es obligatoria.' };
  }
  if (raw.length < PASSWORD_MIN_LENGTH) {
    return {
      ok: false,
      normalized: '',
      reason: `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.`,
    };
  }
  if (raw.length > PASSWORD_MAX_LENGTH) {
    return {
      ok: false,
      normalized: '',
      reason: `La contraseña no puede superar los ${PASSWORD_MAX_LENGTH} caracteres.`,
    };
  }
  const hasLetter = /[a-zA-Z]/.test(raw);
  const hasDigit = /\d/.test(raw);
  if (!hasLetter || !hasDigit) {
    return {
      ok: false,
      normalized: '',
      reason: 'La contraseña debe incluir al menos una letra y un número.',
    };
  }
  return { ok: true, normalized: '' };
}

/**
 * Perfil público/privado seguro de la cuenta (NUNCA contiene passwordHash ni tokens secretos).
 */
export interface PublicAccountProfile {
  readonly accountId: string;
  readonly username: string;
  readonly usernameLower: string;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly createdAtMs: number;
  readonly lastLoginAtMs: number;
  readonly updatedAtMs: number;
}

export interface AccountCombatStats {
  readonly soloBestLevel: number;
  readonly soloBestScore: number;
  readonly soloPolygonsDestroyed: number;
  readonly soloEnemiesDefeated: number;
  readonly soloMatchesPlayed: number;
  readonly onlinePolygonsDestroyed: number;
  readonly onlineEnemiesDefeated: number;
  readonly onlineGroundEnemiesDefeated: number;
  readonly onlineInvasionsCompleted: number;
  readonly onlineParryPerfectCount: number;
  readonly onlineMatchesJoined: number;
  readonly totalPlayTimeSec: number;
}

export interface AccountShipProgression {
  readonly level: number;
  readonly currentLevelXp: number;
  readonly totalXpAccumulated: number;
  readonly selectedBranch: string;
  readonly currentEvolutionId: string;
  readonly unlockedEvolutionIds: readonly string[];
  readonly calibrationProfileId: string;
}

export interface AccountResourcesInventory {
  readonly parts: number;
  readonly modules: number;
  readonly estelas: number;
  readonly goldCoins: number;
  readonly totalPartsEarned: number;
  readonly totalModulesEarned: number;
  readonly totalPartsSpent: number;
  readonly totalModulesSpent: number;
  readonly medkitsCount: number;
  readonly emergencyProtocolId: string;
  readonly availableLabSamples: readonly string[];
  readonly analyzedLabSamples: readonly string[];
  readonly completedResearchIds: readonly string[];
}

export interface AccountPvpStats {
  readonly victoryPoints: number;
  readonly wins: number;
  readonly losses: number;
  readonly draws: number;
  readonly kills: number;
  readonly deaths: number;
  readonly matchesPlayed: number;
  readonly totalEstelasEarned: number;
}

export interface AccountEquipmentSkills {
  readonly purchasedSkillIds: readonly string[];
  readonly collectedBossSkillIds: readonly string[];
  readonly isSlot2Unlocked: boolean;
  readonly slot1SkillId: string;
  readonly slot2SkillId: string;
  readonly unlockedPilotEquipment: readonly string[];
  readonly equippedWeaponId: string;
  readonly equippedMeleeId: string;
  readonly equippedShieldId: string;
  readonly equippedUtilityId: string;
  readonly configuredAmmoType: string;
  readonly configuredAmmoReserve: number;
  readonly activeLoadoutSlotId: string;
  readonly savedLoadoutProfilesJson: string;
}

export interface AccountStationProgression {
  readonly reputation: number;
  readonly stationXp: number;
  readonly rankId: AegisRankId;
  readonly completedMissionsCount: number;
  readonly completedOperationsCount: number;
  readonly completedContractsCount: number;
  readonly claimedMissionIds: readonly string[];
  readonly claimedOperationInstanceIds: readonly string[];
  readonly claimedContractCycleKeys: readonly string[];
  readonly unlockedCosmetics: readonly string[];
  readonly unlockedBadges: readonly string[];
  readonly unlockedTitles: readonly string[];
  readonly unlockedVisualDesigns: readonly string[];
  readonly unlockedProfiles: readonly string[];
  readonly equippedCosmeticId: string;
  readonly equippedBadgeId: string;
  readonly equippedTitleId: string;
  readonly equippedVisualDesignId: string;
  readonly stage44CompletedMissionIds: readonly string[];
  readonly aegisFirestoreDoc: AegisPlayerProgressionFirestoreDoc | null;
}

export interface AccountSurvivalRecords {
  readonly maxScore: number;
  readonly bestWave: number;
  readonly totalWavesCompleted: number;
  readonly totalEnemiesDefeated: number;
  readonly totalBossesDefeated: number;
  readonly matchesPlayed: number;
  readonly bestIndividualScore: number;
  readonly bestRecordDateMs: number;
  readonly totalDropsCollected: number;
  readonly totalOrbsCollected: number;
  readonly bestNoDamageWaves: number;
  readonly recordedMatchIds: readonly string[];
}

export interface SurvivalMatchResultPayload {
  readonly matchId: string;
  readonly mode: 'OFFLINE' | 'ONLINE';
  readonly waveReached: number;
  readonly wavesCompleted: number;
  readonly score: number;
  readonly enemiesDefeated: number;
  readonly bossesDefeated: number;
  readonly dropsCollected: number;
  readonly orbsCollected: number;
  readonly noDamageWaves: number;
  readonly matchFinished?: boolean;
}

/**
 * Documento compacto y versionado en Firestore: `/account_progress/{accountId}`.
 * Diseñado para mantenerse muy por debajo del límite de 1 MiB y minimizar escrituras
 * en el plan gratuito Spark.
 */
export interface AccountProgressDocument {
  readonly schemaVersion: typeof ACCOUNT_SCHEMA_VERSION;
  readonly accountId: string;
  readonly saveRevision: number;
  readonly updatedAtMs: number;
  readonly lastSavedSource:
    | 'INIT'
    | 'ONLINE_ROOM'
    | 'SOLO_CHECKPOINT'
    | 'GUEST_MIGRATION'
    | 'PVP_MATCH'
    | 'MEDIEVAL_MATCH'
    | 'SURVIVAL_MATCH'
    | 'MECA_MARKET'
    | 'MECA_PRESET';
  readonly ship: AccountShipProgression;
  readonly resources: AccountResourcesInventory;
  readonly equipment: AccountEquipmentSkills;
  readonly station: AccountStationProgression;
  readonly stats: AccountCombatStats;
  readonly pvp: AccountPvpStats;
  readonly survival: AccountSurvivalRecords;
  readonly gladiator: AccountGladiatorProfile;
  readonly meca: AccountMecaState;
  readonly mecaAppliedOperationIds: readonly string[];
  readonly appliedRewardIds: readonly string[];
  readonly appliedMigrationIds: readonly string[];
}

export interface GuestSessionMigrationPayload {
  readonly migrationId: string;
  readonly source: 'SOLO' | 'ONLINE_GUEST';
  readonly capturedAtMs: number;
  readonly soloBestLevel?: number;
  readonly soloBestScore?: number;
  readonly soloPolygonsDestroyed?: number;
  readonly soloEnemiesDefeated?: number;
  readonly parts?: number;
  readonly modules?: number;
  readonly unlockedEvolutionIds?: readonly string[];
  readonly currentEvolutionId?: string;
  readonly selectedBranch?: string;
  readonly reputation?: number;
  readonly stationXp?: number;
  readonly completedMissionsCount?: number;
  readonly completedOperationsCount?: number;
  readonly completedContractsCount?: number;
}

export interface SoloProgressCheckpointPayload {
  readonly level: number;
  readonly currentLevelXp: number;
  readonly totalXpAccumulated: number;
  readonly score: number;
  readonly polygonsDestroyed: number;
  readonly enemiesDefeated: number;
  readonly selectedBranch: string;
  readonly currentEvolutionId: string;
  readonly unlockedEvolutionIds: readonly string[];
  readonly partsEarnedDelta: number;
  readonly modulesEarnedDelta: number;
  readonly matchFinished?: boolean;
}

export interface AuthServiceStatusResponse {
  readonly ok: true;
  readonly storageMode: AccountStorageMode;
  readonly emailDeliveryMode: EmailDeliveryMode;
  readonly firestoreConfigured: boolean;
  readonly persistenceNote: string;
}

export interface AuthSessionResponse {
  readonly ok: true;
  readonly storageMode: AccountStorageMode;
  readonly emailDeliveryMode: EmailDeliveryMode;
  readonly account: PublicAccountProfile;
  readonly progress: AccountProgressDocument;
  readonly accessToken: string;
  readonly accessTokenExpiresAtMs: number;
  readonly refreshToken: string;
  readonly refreshTokenExpiresAtMs: number;
  readonly verificationPreviewCode?: string;
}

export function createInitialAccountProgress(
  accountId: string,
  nowMs: number = Date.now()
): AccountProgressDocument {
  return {
    schemaVersion: ACCOUNT_SCHEMA_VERSION,
    accountId,
    saveRevision: 1,
    updatedAtMs: nowMs,
    lastSavedSource: 'INIT',
    ship: {
      level: 1,
      currentLevelXp: 0,
      totalXpAccumulated: 0,
      selectedBranch: '',
      currentEvolutionId: INITIAL_EVOLUTION_ID,
      unlockedEvolutionIds: [INITIAL_EVOLUTION_ID],
      calibrationProfileId: 'STANDARD',
    },
    resources: {
      parts: 0,
      modules: 0,
      estelas: 0,
      goldCoins: 0,
      totalPartsEarned: 0,
      totalModulesEarned: 0,
      totalPartsSpent: 0,
      totalModulesSpent: 0,
      medkitsCount: 1,
      emergencyProtocolId: 'STANDARD_TRIAGE',
      availableLabSamples: ['SMP-POLY-SQUARE', 'SMP-ANOM-FLUX'],
      analyzedLabSamples: [],
      completedResearchIds: [],
    },
    equipment: {
      purchasedSkillIds: [],
      collectedBossSkillIds: [],
      isSlot2Unlocked: false,
      slot1SkillId: '',
      slot2SkillId: '',
      unlockedPilotEquipment: [
        'PULSE_CARBINE',
        'ENERGY_SWORD',
        'AEGIS_KINETIC_VEST',
        'TACTICAL_SCANNER',
      ],
      equippedWeaponId: 'PULSE_CARBINE',
      equippedMeleeId: 'ENERGY_SWORD',
      equippedShieldId: 'AEGIS_KINETIC_VEST',
      equippedUtilityId: 'TACTICAL_SCANNER',
      configuredAmmoType: 'STANDARD_CELL',
      configuredAmmoReserve: 120,
      activeLoadoutSlotId: 'ALPHA',
      savedLoadoutProfilesJson: '',
    },
    station: {
      reputation: 0,
      stationXp: 0,
      rankId: 'RECRUIT',
      completedMissionsCount: 0,
      completedOperationsCount: 0,
      completedContractsCount: 0,
      claimedMissionIds: [],
      claimedOperationInstanceIds: [],
      claimedContractCycleKeys: [],
      unlockedCosmetics: [],
      unlockedBadges: ['BADGE_RECRUIT'],
      unlockedTitles: ['TITLE_RECLUTA'],
      unlockedVisualDesigns: [],
      unlockedProfiles: ['PROFILE_PILOT_STANDARD'],
      equippedCosmeticId: '',
      equippedBadgeId: 'BADGE_RECRUIT',
      equippedTitleId: 'TITLE_RECLUTA',
      equippedVisualDesignId: '',
      stage44CompletedMissionIds: [],
      aegisFirestoreDoc: null,
    },
    stats: {
      soloBestLevel: 1,
      soloBestScore: 0,
      soloPolygonsDestroyed: 0,
      soloEnemiesDefeated: 0,
      soloMatchesPlayed: 0,
      onlinePolygonsDestroyed: 0,
      onlineEnemiesDefeated: 0,
      onlineGroundEnemiesDefeated: 0,
      onlineInvasionsCompleted: 0,
      onlineParryPerfectCount: 0,
      onlineMatchesJoined: 0,
      totalPlayTimeSec: 0,
    },
    pvp: createInitialAccountPvpStats(),
    survival: createInitialAccountSurvivalRecords(),
    gladiator: createInitialGladiatorProfile(),
    meca: createEmptyAccountMecaState(),
    mecaAppliedOperationIds: [],
    appliedRewardIds: [],
    appliedMigrationIds: [],
  };
}

export function createInitialAccountPvpStats(): AccountPvpStats {
  return {
    victoryPoints: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    kills: 0,
    deaths: 0,
    matchesPlayed: 0,
    totalEstelasEarned: 0,
  };
}

export function createInitialAccountSurvivalRecords(): AccountSurvivalRecords {
  return {
    maxScore: 0,
    bestWave: 0,
    totalWavesCompleted: 0,
    totalEnemiesDefeated: 0,
    totalBossesDefeated: 0,
    matchesPlayed: 0,
    bestIndividualScore: 0,
    bestRecordDateMs: 0,
    totalDropsCollected: 0,
    totalOrbsCollected: 0,
    bestNoDamageWaves: 0,
    recordedMatchIds: [],
  };
}

function toSafeNonNegInt(value: unknown, fallback: number = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.floor(value));
}

/**
 * Normaliza documentos de progreso ya existentes (ej. cuentas previas en Firestore
 * sin los nuevos campos `resources.estelas` o `pvp`) preservando 100% de sus datos.
 */
export function normalizeAccountProgressDocument(
  raw: Partial<AccountProgressDocument> | null | undefined,
  accountId: string
): AccountProgressDocument {
  const base = createInitialAccountProgress(accountId, raw?.updatedAtMs ?? Date.now());
  if (!raw || typeof raw !== 'object') {
    return base;
  }

  const rawResources = (raw.resources ?? {}) as Partial<AccountResourcesInventory>;
  const rawPvp = (raw.pvp ?? {}) as Partial<AccountPvpStats>;
  const rawSurvival = (raw.survival ?? {}) as Partial<AccountSurvivalRecords>;

  return {
    ...base,
    ...raw,
    accountId: raw.accountId || accountId,
    ship: {
      ...base.ship,
      ...(raw.ship ?? {}),
    },
    resources: {
      ...base.resources,
      ...rawResources,
      estelas: toSafeNonNegInt(rawResources.estelas, 0),
      goldCoins: toSafeNonNegInt(rawResources.goldCoins, 0),
    },
    equipment: {
      ...base.equipment,
      ...(raw.equipment ?? {}),
    },
    station: {
      ...base.station,
      ...(raw.station ?? {}),
    },
    stats: {
      ...base.stats,
      ...(raw.stats ?? {}),
    },
    pvp: {
      victoryPoints: toSafeNonNegInt(rawPvp.victoryPoints, 0),
      wins: toSafeNonNegInt(rawPvp.wins, 0),
      losses: toSafeNonNegInt(rawPvp.losses, 0),
      draws: toSafeNonNegInt(rawPvp.draws, 0),
      kills: toSafeNonNegInt(rawPvp.kills, 0),
      deaths: toSafeNonNegInt(rawPvp.deaths, 0),
      matchesPlayed: toSafeNonNegInt(rawPvp.matchesPlayed, 0),
      totalEstelasEarned: toSafeNonNegInt(rawPvp.totalEstelasEarned, 0),
    },
    survival: {
      maxScore: toSafeNonNegInt(rawSurvival.maxScore, 0),
      bestWave: toSafeNonNegInt(rawSurvival.bestWave, 0),
      totalWavesCompleted: toSafeNonNegInt(rawSurvival.totalWavesCompleted, 0),
      totalEnemiesDefeated: toSafeNonNegInt(rawSurvival.totalEnemiesDefeated, 0),
      totalBossesDefeated: toSafeNonNegInt(rawSurvival.totalBossesDefeated, 0),
      matchesPlayed: toSafeNonNegInt(rawSurvival.matchesPlayed, 0),
      bestIndividualScore: toSafeNonNegInt(
        rawSurvival.bestIndividualScore ?? rawSurvival.maxScore,
        0
      ),
      bestRecordDateMs: toSafeNonNegInt(rawSurvival.bestRecordDateMs, 0),
      totalDropsCollected: toSafeNonNegInt(rawSurvival.totalDropsCollected, 0),
      totalOrbsCollected: toSafeNonNegInt(rawSurvival.totalOrbsCollected, 0),
      bestNoDamageWaves: toSafeNonNegInt(rawSurvival.bestNoDamageWaves, 0),
      recordedMatchIds: Array.isArray(rawSurvival.recordedMatchIds)
        ? rawSurvival.recordedMatchIds.filter((id): id is string => typeof id === 'string').slice(-120)
        : [],
    },
    gladiator: normalizeGladiatorProfile(raw.gladiator),
    meca: normalizeAccountMecaState(raw.meca),
    mecaAppliedOperationIds: normalizeMecaAppliedOperationIds(
      raw.mecaAppliedOperationIds
    ),
    appliedRewardIds: Array.isArray(raw.appliedRewardIds)
      ? raw.appliedRewardIds
      : [],
    appliedMigrationIds: Array.isArray(raw.appliedMigrationIds)
      ? raw.appliedMigrationIds
      : [],
  };
}

