/**
 * GEOMETRIC ARENA: FRONTIER — Phase 1 Core Types, Constants & Error Hierarchy
 * Architecture: Rev2.8 + Rev2.9 + Mandatory Lease Expiration Margin Precaution
 *
 * Strictly isolated from legacy schemas (PlayerSchema, PlayerEconomySchema, ArenaRoomState).
 */

export const MIB_BYTES = 1_048_576; // 2^20 exact binary mebibyte
export const MB_BYTES = 1_000_000;  // 10^6 exact decimal megabyte

export const FRONTIER_WORLD_CONSTANTS = {
  CHUNK_SIZE_PX: 1600,
  SECTOR_SIZE_PX: 800,
  DEFAULT_WORLD_PRESET: 'VAST' as const,
  MAX_SAFE_MIN_CHUNK_INDEX: -512,
  MAX_SAFE_MAX_CHUNK_INDEX: 512,
  MAX_SAFE_CHUNKS_PER_AXIS: 1025,
  MAX_SAFE_TOTAL_CHUNKS: 1_050_625,
  MAX_SAFE_EXTREME_CENTER_PX: 819_200,
  MAX_SAFE_HALF_EXTENT_PX: 820_000,
  MAX_SAFE_TOTAL_EXTENT_PX: 1_640_000,
  MAX_PLAYERS_PER_COOP_WORLD: 4,
  INITIAL_MAX_COOP_ROOMS_512MIB: 1,
  SOFT_CAP_CHUNKS: 80,
  HARD_CAP_CHUNKS: 104,
  MAX_P0_PER_PLAYER_QHD: 15, // 5 x 3 chunks at zoom 0.55 + 135px lookahead
  MAX_P1_COLONY_CHUNKS: 9,
  MAX_PARTS_PER_MANIFEST: 16,
  MAX_PART_DOCS: 24,
  MAX_PART_BYTES: Math.floor(2.5 * MIB_BYTES),
  MAX_TX_DOCS: 28,
  MAX_TX_PAYLOAD_BYTES: 3 * MIB_BYTES,
  MAX_SECTOR_DOC_BYTES: 192 * 1024,
  MAX_CHUNK_OVERLAY_BYTES: 192 * 1024,
  MAX_CHUNK_OVERLAY_MARKERS: 128,
  MAX_CHUNK_OVERLAY_FEATURE_OVERRIDES: 128,
  MAX_CHUNK_OVERLAY_CUSTOM_ATTRIBUTES: 64,
  LEDGER_MIN_RETENTION_DAYS: 90,
  WAL_DELETE_PRUNE_GRACE_DAYS: 14,
  WAL_RECONCILE_COOLDOWN_MS: 5 * 60 * 1000,
  ORPHAN_PARTS_MIN_AGE_DAYS: 7,
} as const;

export type WorldPreset = 'COMPACT' | 'STANDARD' | 'VAST' | 'MAX_SAFE';

export type FrontierWorldState =
  | 'RECOVERING'
  | 'REPLAYING_MULTIPART'
  | 'READY'
  | 'QUARANTINED';

export type LeaseProfileMode = 'NORMAL' | 'THROTTLE';

export interface LeaseProfileConfig {
  readonly mode: LeaseProfileMode;
  readonly leaseTtlMs: number;
  readonly heartbeatMs: number;
  readonly safetyMarginMs: number;
  readonly localSelfFenceMs: number;
  readonly txCommitSafetyMarginMs: number;
  readonly opMaxDurationMs: number;
  readonly backoffScheduleMs: readonly number[];
}

export const LEASE_PROFILES: Readonly<Record<LeaseProfileMode, LeaseProfileConfig>> = {
  NORMAL: {
    mode: 'NORMAL',
    leaseTtlMs: 90_000,
    heartbeatMs: 25_000,
    safetyMarginMs: 20_000,
    localSelfFenceMs: 70_000,
    txCommitSafetyMarginMs: 15_000,
    opMaxDurationMs: 12_000,
    backoffScheduleMs: [250, 600, 1200],
  },
  THROTTLE: {
    mode: 'THROTTLE',
    leaseTtlMs: 120_000,
    heartbeatMs: 40_000,
    safetyMarginMs: 25_000,
    localSelfFenceMs: 95_000,
    txCommitSafetyMarginMs: 18_000,
    opMaxDurationMs: 12_000,
    backoffScheduleMs: [400, 1000],
  },
};

export type WalIntentStatus =
  | 'UPLOAD_PENDING'
  | 'WAL_READY'
  | 'APPLIED'
  | 'CANCELLED'
  | 'QUARANTINED';

export type WalIntentSource =
  | 'WAL_SINGLE'
  | 'WAL_MULTIPART'
  | 'OFFLINE_PROMOTION'
  | 'EMERGENCY_INGEST';

export type WalSpillMode = 'INTENT_BACKED' | 'EMERGENCY_QUOTA_SPILL';

export type AppliedOpSource =
  | 'LIVE'
  | 'WAL_REPLAY'
  | 'MULTIPART_PART'
  | 'MULTIPART_FINAL';

export type ManifestState =
  | 'IN_PROGRESS'
  | 'PARTS_COMPLETED'
  | 'FINALIZED'
  | 'QUARANTINED';

export interface FrontierWorldHeader {
  worldId: string;
  preset: WorldPreset;
  worldState: FrontierWorldState;
  leaseEpoch: number;
  sealedEpoch: number;
  readyAtEpoch: number;
  minAcceptableWalEpoch: number;
  recoveryGeneration: number;
  hostInstanceId: string;
  roomId: string;
  leaseExpiresAtServerMs: number;
  leaseReleased: boolean;
  activeLeaseTtlMs: number;
  leaseMode: LeaseProfileMode;
  worldRevision: number;
  idempotencyFloorRevision: number;
  pendingWalCount: number;
  lastWalSequence: number;
  activeManifestId: string | null;
  lastCommitOpId: string | null;
  quarantineReason?: string | null;
}

export interface ActiveManifestDoc {
  activeManifestId: string;
  manifestWalKey: string;
  manifestSha256: string;
  manifestState: ManifestState;
  partCount: number;
  baseWorldRevision: number;
  expectedWorldRevision: number;
  nextPartIndex: number;
  lastAppliedPartIndex: number | null;
  startedAtReadTimeMs: number;
  completedAtMs: number | null;
  quarantineReason?: string | null;
}

export interface AppliedOpRecord {
  commitOpId: string;
  manifestId: string | null;
  partIndex: number | null;
  partCount: number | null;
  payloadSha256: string;
  worldRevisionBefore: number;
  worldRevisionAfter: number;
  leaseEpoch: number;
  applicationResult: 'APPLIED_OK';
  source: AppliedOpSource;
  appliedAtReadTimeMs: number;
  walKey: string | null;
  walDeletedConfirmed: boolean;
  eligibleForPruneAfterMs: number | null;
}

export interface WalIntentRecord {
  commitOpId: string;
  worldId: string;
  leaseEpoch: number;
  recoveryGeneration: number;
  source: WalIntentSource;
  sequence: number;
  payloadSha256: string;
  walKey: string;
  baseWorldRevision: number;
  status: WalIntentStatus;
  createdAtMs: number;
  updatedAtMs: number;
  reason?: string | null;
}

export interface PromotionTombstoneRecord {
  promotionId: string;
  worldId: string;
  sourceOfflineWorldId: string;
  appliedAtReadTimeMs: number;
  leaseEpoch: number;
  payloadSha256: string;
}

export interface ExternalManifestPartEntry {
  partIndex: number;
  key: string;
  sha256: string;
  bytes: number;
}

export interface ExternalManifestFile {
  manifestId: string;
  worldId: string;
  leaseEpoch: number;
  baseWorldRevision: number;
  partCount: number;
  parts: ExternalManifestPartEntry[];
  manifestSha256: string;
  spillMode: WalSpillMode;
}

export interface SectorMutation {
  sectorKey: string;
  data: Record<string, unknown>;
}

export interface PlayerMutation {
  uid: string;
  data: Record<string, unknown>;
}

export interface ChunkMutation {
  chunkKey: string;
  data: Record<string, unknown>;
}

export interface FrontierPartPayload {
  commitOpId: string;
  manifestId: string | null;
  partIndex: number | null;
  partCount: number | null;
  worldId: string;
  leaseEpoch: number;
  baseWorldRevision: number;
  spillMode: WalSpillMode;
  sectorMutations: SectorMutation[];
  playerMutations: PlayerMutation[];
  chunkMutations?: ChunkMutation[];
}

export interface ActiveLeaseHandle {
  readonly worldId: string;
  readonly hostInstanceId: string;
  readonly roomId: string;
  readonly epoch: number;
  readonly sealedEpoch: number;
  readonly recoveryGeneration: number;
  activeMode: LeaseProfileMode;
  activeTtlMs: number;
  txCommitSafetyMarginMs: number;
  opMaxDurationMs: number;
  localFenceDeadlineNs: bigint;
  serverExpiresAtMs: number;
  simulationFrozen: boolean;
  lostReason: string | null;
  markLostAndFreeze(reason: string): void;
  isLost(): boolean;
}

export interface MonotonicClock {
  nowNs(): bigint;
  nowWallMs(): number;
  sleepMs(ms: number): Promise<void>;
}

export const SystemMonotonicClock: MonotonicClock = {
  nowNs: () => process.hrtime.bigint(),
  nowWallMs: () => Date.now(),
  sleepMs: (ms: number) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
};

// ============================================================================
// Non-retryable & Domain Error Hierarchy
// ============================================================================

/**
 * CRITICAL (Rev2.7/Rev2.8/Rev2.9):
 * `code` MUST be a non-numeric string so @google-cloud/firestore's
 * `isRetryableTransactionError(error)` NEVER treats it as retryable.
 */
export class LeaseLostError extends Error {
  public readonly code = 'FRONTIER_LEASE_LOST' as const;
  public readonly detail: string;

  constructor(detail: string) {
    super(`Frontier lease lost: ${detail}`);
    this.name = 'LeaseLostError';
    this.detail = detail;
  }
}

export class LeaseAcquisitionDeniedError extends Error {
  public readonly code = 'FRONTIER_LEASE_ACQUISITION_DENIED' as const;

  constructor(message: string) {
    super(message);
    this.name = 'LeaseAcquisitionDeniedError';
  }
}

export class WorldQuarantinedError extends Error {
  public readonly code = 'FRONTIER_WORLD_QUARANTINED' as const;
  public readonly worldId: string;
  public readonly reason: string;

  constructor(worldId: string, reason: string) {
    super(`Frontier world ${worldId} quarantined: ${reason}`);
    this.name = 'WorldQuarantinedError';
    this.worldId = worldId;
    this.reason = reason;
  }
}

export class QuotaExhaustedFastFailError extends Error {
  public readonly code = 'FRONTIER_QUOTA_EXHAUSTED_FAST_FAIL' as const;
  public readonly causeError: unknown;

  constructor(causeError: unknown) {
    super('Firestore RESOURCE_EXHAUSTED fast-fail triggered (diverting to external WAL)');
    this.name = 'QuotaExhaustedFastFailError';
    this.causeError = causeError;
  }
}

export class FatalNoProgressError extends Error {
  public readonly code = 'FRONTIER_FATAL_NO_PROGRESS' as const;

  constructor(worldId: string, stuckIndex: number) {
    super(`Multipart recovery made no progress on world ${worldId} at index ${stuckIndex}`);
    this.name = 'FatalNoProgressError';
  }
}

export class ExternalIoInsideTxError extends Error {
  public readonly code = 'FRONTIER_EXTERNAL_IO_INSIDE_TX' as const;

  constructor(operation: string) {
    super(`Forbidden external I/O (${operation}) attempted inside Firestore transaction callback`);
    this.name = 'ExternalIoInsideTxError';
  }
}

export class TransactionTimeoutError extends Error {
  public readonly code = 'FRONTIER_TX_TIMEOUT' as const;
  public readonly timeoutMs: number;
  public readonly ambiguousAfterStageWrites: boolean;

  constructor(timeoutMs: number, ambiguousAfterStageWrites: boolean) {
    super(
      `Firestore transaction exceeded timeout (${timeoutMs}ms, ambiguousAfterStageWrites=${ambiguousAfterStageWrites})`
    );
    this.name = 'TransactionTimeoutError';
    this.timeoutMs = timeoutMs;
    this.ambiguousAfterStageWrites = ambiguousAfterStageWrites;
  }
}

export class WalTransientError extends Error {
  public readonly code = 'FRONTIER_WAL_TRANSIENT_ERROR' as const;
  public readonly statusCode?: number;
  public readonly causeError?: unknown;

  constructor(message: string, statusCode?: number, causeError?: unknown) {
    super(message);
    this.name = 'WalTransientError';
    this.statusCode = statusCode;
    this.causeError = causeError;
  }
}

export class WalPayloadValidationError extends Error {
  public readonly code = 'FRONTIER_WAL_PAYLOAD_INVALID' as const;

  constructor(message: string) {
    super(message);
    this.name = 'WalPayloadValidationError';
  }
}

export class ChunkOverlayLimitError extends Error {
  public readonly code = 'FRONTIER_CHUNK_OVERLAY_LIMIT' as const;

  constructor(message: string) {
    super(message);
    this.name = 'ChunkOverlayLimitError';
  }
}

export class WorldOpenRejectedError extends Error {
  public readonly code = 'FRONTIER_WORLD_OPEN_REJECTED' as const;
  public readonly reason: string;

  constructor(reason: string, message: string) {
    super(message);
    this.name = 'WorldOpenRejectedError';
    this.reason = reason;
  }
}

export class WalDrainRequiredError extends Error {
  public readonly code = 'FRONTIER_WAL_DRAIN_REQUIRED' as const;

  constructor(message: string) {
    super(message);
    this.name = 'WalDrainRequiredError';
  }
}

// ============================================================================
// Firestore Persistence Abstraction (Admin SDK in prod, Emulator in tests)
// ============================================================================

export interface IFirestoreTimestamp {
  toMillis(): number;
}

export interface IDocumentSnapshot<T = Record<string, unknown>> {
  readonly id: string;
  readonly path: string;
  readonly exists: boolean;
  readonly readTime: IFirestoreTimestamp;
  data(): T | undefined;
}

export interface ITransaction {
  get<T = Record<string, unknown>>(docPath: string): Promise<IDocumentSnapshot<T>>;
  getAll<T = Record<string, unknown>>(...docPaths: string[]): Promise<IDocumentSnapshot<T>[]>;
  create<T extends Record<string, unknown>>(docPath: string, data: T): void;
  set<T extends Record<string, unknown>>(docPath: string, data: T, options?: { merge?: boolean }): void;
  update(docPath: string, data: Record<string, unknown>): void;
  delete(docPath: string): void;
}

export interface IQueryFilter {
  field: string;
  op: '==' | '<=' | '<' | '>=' | '>';
  value: unknown;
}

export interface IQueryOrder {
  field: string;
  direction?: 'asc' | 'desc';
}

export interface IFirestoreDatabase {
  getDoc<T = Record<string, unknown>>(docPath: string): Promise<IDocumentSnapshot<T>>;
  queryCollection<T = Record<string, unknown>>(
    collectionPath: string,
    filters: IQueryFilter[],
    orderBy?: IQueryOrder[],
    limit?: number
  ): Promise<IDocumentSnapshot<T>[]>;
  setDoc<T extends Record<string, unknown>>(docPath: string, data: T, options?: { merge?: boolean }): Promise<void>;
  updateDoc(docPath: string, data: Record<string, unknown>): Promise<void>;
  deleteDoc(docPath: string): Promise<void>;
  runSingleAttemptTransaction<TResult>(
    updateFunction: (tx: ITransaction) => Promise<TResult>,
    options?: { timeoutMs?: number }
  ): Promise<TResult>;
}

// ============================================================================
// Firestore Path Helpers
// ============================================================================

export const FrontierPaths = {
  worldHeader: (worldId: string) => `frontier_worlds/${worldId}`,
  worldMeta: (worldId: string) => `frontier_worlds/${worldId}/system/world_meta`,
  activeManifest: (worldId: string) => `frontier_worlds/${worldId}/system/active_manifest`,
  appliedOpsCollection: (worldId: string) => `frontier_worlds/${worldId}/applied_ops`,
  appliedOp: (worldId: string, commitOpId: string) =>
    `frontier_worlds/${worldId}/applied_ops/${commitOpId}`,
  walOpsCollection: (worldId: string) => `frontier_worlds/${worldId}/wal_ops`,
  walOp: (worldId: string, commitOpId: string) =>
    `frontier_worlds/${worldId}/wal_ops/${commitOpId}`,
  sector: (worldId: string, sectorKey: string) =>
    `frontier_worlds/${worldId}/sectors/${sectorKey}`,
  chunk: (worldId: string, chunkKey: string) =>
    `frontier_worlds/${worldId}/chunks/${chunkKey}`,
  player: (worldId: string, uid: string) =>
    `frontier_worlds/${worldId}/players/${uid}`,
  promotionTombstone: (worldId: string, promotionId: string) =>
    `frontier_worlds/${worldId}/promotion_tombstones/${promotionId}`,
  multipartPartOpId: (manifestId: string, partIndex: number) =>
    `mp_${manifestId}_p${String(partIndex).padStart(4, '0')}`,
  multipartFinalOpId: (manifestId: string) => `mp_${manifestId}_FINAL`,
} as const;
