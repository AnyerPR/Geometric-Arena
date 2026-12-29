/**
 * GEOMETRIC ARENA: FRONTIER — Phase 1 Infrastructure Public Surface
 *
 * Isolated module barrel. Future Phase 2+ integration connects ONLY through these
 * exports without touching PlayerSchema, PlayerEconomySchema, ArenaRoomState,
 * ProductionStartupGuard.ts, firestore.rules, account_progress, or legacy game modes.
 */

export * from './types.ts';
export { FirebaseAdminFrontierAdapter } from './persistence/FirebaseAdminFrontierAdapter.ts';
export {
  FrontierLedger,
  type AmbiguousCommitReconciliationResult,
  type BuildAppliedOpInput,
  type ExpectedAppliedOpMeta,
} from './persistence/FrontierLedger.ts';
export {
  FrontierTransactionRunner,
  assertNotInsideFirestoreTx,
  type ProtectedTxHandlers,
  type ProtectedTxOutcome,
  type TransactionGuardSpec,
} from './persistence/FrontierTransactionRunner.ts';
export { LeaseManager, type AcquireLeaseOptions } from './persistence/LeaseManager.ts';
export {
  InMemoryWalStorageClient,
  S3WalStorageClient,
  WalKeyBuilder,
  assertSafeFrontierId,
  buildS3CopySource,
  computeSha256Hex,
  decodeGzipJson,
  encodeGzipJson,
  extractHttpStatusCode,
  isValidMultipartPartKey,
  isWalNotFoundError,
  validateFrontierPartPayload,
  type IWalStorageClient,
  type S3WalStorageConfig,
  type WalGetResult,
  type WalHeadResult,
  type WalListedObject,
  type WalObjectMetadata,
} from './persistence/WalStorageClient.ts';
export { WalIntentQueue, type RegisterIntentInput } from './persistence/WalIntentQueue.ts';
export {
  MultipartRecoveryService,
  computeCanonicalManifestSha256,
  type LoadedPartBundle,
  type MultipartRecoveryHooks,
} from './persistence/MultipartRecoveryService.ts';
export {
  RecoveryBarrierService,
  type RecoveryBarrierResult,
} from './persistence/RecoveryBarrierService.ts';
export {
  WalLedgerReconciler,
  type FloorPruneSummary,
  type OrphanCleanupSummary,
  type ReconcileSummary,
} from './persistence/WalLedgerReconciler.ts';
export {
  ContainerMemoryMonitor,
  NodeFileSystemReader,
  NodeProcessMemoryProvider,
  resolveCgroupCandidateDirs,
  type CgroupEventsSnapshot,
  type CgroupVersion,
  type ContainerMemoryMonitorOptions,
  type FileSystemReader,
  type MemoryPressureState,
  type MemoryTelemetrySnapshot,
  type ProcessMemoryProvider,
} from './memory/ContainerMemoryMonitor.ts';
export {
  FrontierRoomAdmissionController,
  type AdmissionControllerOptions,
  type FrontierRoomMemoryHooks,
  type RoomAdmissionDecision,
} from './memory/FrontierRoomAdmissionController.ts';
export {
  FrontierCoopReadinessGuard,
  type FrontierReadinessStatus,
  type WalMode,
} from './memory/FrontierCoopReadinessGuard.ts';
export {
  FrontierChunkManager,
  WORLD_PRESET_BOUNDS,
  chunkKey,
  worldPxToChunkCoord,
  worldPxToSectorKey,
  type ChunkAccountingSnapshot,
  type ChunkBackpressureState,
  type ChunkCoord,
  type ChunkPartitionBucket,
  type ChunkRecord,
  type MovementPreflightDecision,
  type WorldBoundsConfig,
  type WorldPositionFloat64,
} from './chunks/FrontierChunkManager.ts';
export {
  createMulberry32,
  deriveSeedMaterial,
  fbm2D,
  fmix32,
  hashCoordsU32,
  normalizeWorldSeed,
  u32ToUnitFloat,
  valueNoise2D,
  type DeterministicPrng,
  type NormalizedSeedMaterial,
  type WorldSeedInput,
} from './world/DeterministicRng.ts';
export {
  BUILT_IN_BIOMES,
  BiomeRegistry,
  createDefaultBiomeRegistry,
  type BiomeDefinition,
  type BiomeEnvironmentalProfile,
  type BiomeFeatureArchetype,
  type BiomeId,
  type BiomeSampleResult,
  type BiomeSelectionRule,
  type BuiltInBiomeId,
  type ChunkEnvironmentNoiseSample,
} from './world/BiomeRegistry.ts';
export {
  DEFAULT_FRONTIER_WORLD_PRESET,
  FRONTIER_GENERATOR_VERSION,
  FRONTIER_WORLD_META_SCHEMA_VERSION,
  OutOfWorldBoundsError,
  ProceduralWorldGenerator,
  SUPPORTED_FRONTIER_GENERATOR_VERSIONS,
  applyChunkOverlayDelta,
  assertOverlayWithinLimits,
  clonePersistentOverlay,
  composeChunkWithOverlay,
  estimateComposedChunkBytes,
  getWorldBoundsForPreset,
  isChunkCoordWithinBounds,
  isGlobalPositionWithinBounds,
  isSupportedGeneratorVersion,
  isValidLocalOffsetForChunkAxis,
  parsePersistedChunkOverlay,
  resolveGlobalToLocal,
  resolveLocalToGlobal,
  type ChunkOverlayDelta,
  type ChunkSubSectorSample,
  type ComposedWorldChunk,
  type PersistentChunkOverlay,
  type PersistentTerrainMarker,
  type ProceduralChunkTerrain,
  type ProceduralTerrainFeature,
  type ResolvedWorldCoordinate,
  type TerrainFeatureOverride,
  type TerrainFeatureOverrideStatus,
  type WorldMetaDocument,
} from './world/ProceduralWorldGenerator.ts';
export {
  FrontierWorldEngine,
  type CreateFrontierWorldOptions,
  type FlushDirtyChunksOptions,
  type FlushDirtyChunksResult,
  type FrontierWorldEngineDeps,
  type ModifyChunkTerrainResult,
  type WorldEngineRuntimeStats,
} from './world/FrontierWorldEngine.ts';

