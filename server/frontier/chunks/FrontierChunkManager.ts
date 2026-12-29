import {
  FRONTIER_WORLD_CONSTANTS,
  SystemMonotonicClock,
  type MonotonicClock,
  type WorldPreset,
} from '../types.ts';
import type { MemoryPressureState } from '../memory/ContainerMemoryMonitor.ts';

/**
 * 7 mutually exclusive chunk partition buckets (strict precedence: P0 > P1 > OUTSIDE_PINNED).
 * Every loaded chunk belongs to EXACTLY ONE bucket at any instant (zero double counting).
 */
export type ChunkPartitionBucket =
  | 'B_P0_CLEAN'
  | 'B_P0_DIRTY'
  | 'B_P1_CLEAN'
  | 'B_P1_DIRTY'
  | 'B_OUT_DIRTY'
  | 'B_P2_CLEAN'
  | 'B_P3_CLEAN';

export type ChunkBackpressureState =
  | 'NORMAL'
  | 'BACKPRESSURE_FLUSH'
  | 'EXPLORATION_GATED'
  | 'MUTATIONS_PAUSED'
  | 'EMERGENCY_HOLD';

export interface ChunkCoord {
  readonly cx: number;
  readonly cy: number;
}

export interface WorldPositionFloat64 {
  readonly x: number;
  readonly y: number;
}

export interface ChunkRecord {
  readonly key: string;
  readonly cx: number;
  readonly cy: number;
  dirty: boolean;
  lastMutatedByPlayerId: string | null;
  lastTouchedMs: number;
  isPreloadP2: boolean;
  estimatedBytes: number;
}

export interface ChunkAccountingSnapshot {
  readonly B_P0_CLEAN: number;
  readonly B_P0_DIRTY: number;
  readonly B_P1_CLEAN: number;
  readonly B_P1_DIRTY: number;
  readonly B_OUT_DIRTY: number;
  readonly B_P2_CLEAN: number;
  readonly B_P3_CLEAN: number;
  readonly p0Chunks: number;
  readonly p1OnlyChunks: number;
  readonly pinnedChunks: number;
  readonly dirtyOutsidePinned: number;
  readonly dirtyChunks: number;
  readonly nonEvictableChunks: number;
  readonly evictableChunks: number;
  readonly loadedChunks: number;
  readonly freeSlots: number;
  readonly backpressureState: ChunkBackpressureState;
}

export type MovementPreflightDecision =
  | {
      readonly allowed: true;
      readonly loadedNewChunks: string[];
      readonly evictedCleanChunks: string[];
    }
  | {
      readonly allowed: false;
      readonly reason:
        | 'WORLD_BOUNDS_EXCEEDED'
        | 'EMERGENCY_HOLD'
        | 'MEMORY_PRESSURE_GATE'
        | 'PLAYER_RATE_GATE'
        | 'PLAYER_DIRTY_QUOTA_GATE'
        | 'DIRTY_BACKLOG_HARD_CAP_GATE';
      readonly clampToCurrentLoadedBounds: true;
      readonly missingCount: number;
      readonly freeSlots: number;
    };

export interface WorldBoundsConfig {
  readonly preset: WorldPreset;
  readonly radiusChunks: number;
  readonly minChunkIndex: number;
  readonly maxChunkIndex: number;
  readonly chunksPerAxis: number;
  readonly totalChunks: number;
  readonly halfExtentPx: number;
  readonly totalExtentPx: number;
}

export const WORLD_PRESET_BOUNDS: Readonly<Record<WorldPreset, WorldBoundsConfig>> = {
  COMPACT: {
    preset: 'COMPACT',
    radiusChunks: 8,
    minChunkIndex: -8,
    maxChunkIndex: 8,
    chunksPerAxis: 17,
    totalChunks: 17 * 17,
    halfExtentPx: 8 * 1600 + 800, // 13,600 px
    totalExtentPx: 17 * 1600,     // 27,200 px
  },
  STANDARD: {
    preset: 'STANDARD',
    radiusChunks: 32,
    minChunkIndex: -32,
    maxChunkIndex: 32,
    chunksPerAxis: 65,
    totalChunks: 65 * 65,
    halfExtentPx: 32 * 1600 + 800, // 52,000 px
    totalExtentPx: 65 * 1600,      // 104,000 px
  },
  VAST: {
    preset: 'VAST',
    radiusChunks: 128,
    minChunkIndex: -128,
    maxChunkIndex: 128,
    chunksPerAxis: 257,
    totalChunks: 257 * 257,
    halfExtentPx: 128 * 1600 + 800, // 205,600 px
    totalExtentPx: 257 * 1600,      // 411,200 px
  },
  MAX_SAFE: {
    preset: 'MAX_SAFE',
    radiusChunks: 512,
    minChunkIndex: FRONTIER_WORLD_CONSTANTS.MAX_SAFE_MIN_CHUNK_INDEX, // -512
    maxChunkIndex: FRONTIER_WORLD_CONSTANTS.MAX_SAFE_MAX_CHUNK_INDEX, // +512
    chunksPerAxis: FRONTIER_WORLD_CONSTANTS.MAX_SAFE_CHUNKS_PER_AXIS, // 1025
    totalChunks: FRONTIER_WORLD_CONSTANTS.MAX_SAFE_TOTAL_CHUNKS,      // 1,050,625
    halfExtentPx: FRONTIER_WORLD_CONSTANTS.MAX_SAFE_HALF_EXTENT_PX,   // 820,000 px
    totalExtentPx: FRONTIER_WORLD_CONSTANTS.MAX_SAFE_TOTAL_EXTENT_PX, // 1,640,000 px
  },
};

export function chunkKey(cx: number, cy: number): string {
  return `${cx},${cy}`;
}

/**
 * Converts Float64 world coordinates to chunk indices (B1 closed upper-boundary fix).
 *
 * Chunk (0,0) spans [-800, +800) so center is at (0,0) and MAX_SAFE [-512..+512] spans
 * the closed interval [-820_000, +820_000]. At the exact positive boundary `+halfExtentPx`
 * (e.g. +820_000), the coordinate belongs to `maxChunkIndex` (+512), NEVER +513.
 */
export function worldPxToChunkCoord(
  x: number,
  y: number,
  bounds?: WorldBoundsConfig
): ChunkCoord {
  const size = FRONTIER_WORLD_CONSTANTS.CHUNK_SIZE_PX;
  let cx = Math.floor((x + size / 2) / size);
  let cy = Math.floor((y + size / 2) / size);

  if (bounds) {
    if (x === bounds.halfExtentPx) cx = bounds.maxChunkIndex;
    if (y === bounds.halfExtentPx) cy = bounds.maxChunkIndex;
  } else {
    if (x === FRONTIER_WORLD_CONSTANTS.MAX_SAFE_HALF_EXTENT_PX) {
      cx = FRONTIER_WORLD_CONSTANTS.MAX_SAFE_MAX_CHUNK_INDEX;
    }
    if (y === FRONTIER_WORLD_CONSTANTS.MAX_SAFE_HALF_EXTENT_PX) {
      cy = FRONTIER_WORLD_CONSTANTS.MAX_SAFE_MAX_CHUNK_INDEX;
    }
  }
  return { cx, cy };
}

export function worldPxToSectorKey(x: number, y: number): string {
  const size = FRONTIER_WORLD_CONSTANTS.SECTOR_SIZE_PX;
  const sx = Math.floor((x + size / 2) / size);
  const sy = Math.floor((y + size / 2) / size);
  return `${sx},${sy}`;
}

interface PlayerChunkTracker {
  readonly playerId: string;
  position: WorldPositionFloat64;
  p0Keys: Set<string>;
  // Token bucket for fairness under pressure (max 6 chunks / 3 s, refills 2 tokens/s)
  tokens: number;
  lastTokenRefillMonoMs: number;
}

const DEFAULT_CHUNK_ESTIMATED_BYTES = 220 * 1024; // ~220 KiB initial estimate (calibrated in real profiling)
const PLAYER_BUCKET_CAPACITY = 6;
const PLAYER_BUCKET_REFILL_PER_SEC = 2;
const PLAYER_DIRTY_OUT_SOFT_QUOTA = 8; // 4 players * 8 = 32 < 35
const HYSTERESIS_EXIT_MS = 5_000;

/**
 * FrontierChunkManager (Rev2.7 + Rev2.8 + Phase 1.1 M3/M5/B1 Hardening).
 *
 * Guarantees:
 * - Mathematically impossible to exceed HARD_CAP (104) in ANY state or simultaneous 4-player crossing.
 * - Never shrinks or unmounts active P0 visible terrain of any connected player.
 * - Never evicts dirty chunks without durable ACK.
 * - Correctly handles P0 ∩ P1 overlap (0 double counting) and P0_DIRTY leaving P0.
 * - M3: Blocks new chunk loads (`missing.length > 0`) in EXPLORATION_GATED / MUTATIONS_PAUSED even
 *   when individual players are below per-player soft quota; recomputes backpressure when `p0Keys`
 *   changes on `missing.length === 0`; executes `setColonyP1Chunks` atomically.
 * - M5: All timers (`lastFlushAckMs`, `oldestUnackedDirtyMs`, `zeroFreeSlotsSinceMs`,
 *   `downgradeSinceMs`, `lastTouchedMs`, `lastTokenRefillMonoMs`) use monotonic clock (`clock.nowNs()`).
 * - B1: Exact closed-interval bounds validation in `addPlayer` and `worldPxToChunkCoord`.
 * - Round-robin authoritative preflight across up to 4 players.
 * - Float64 world coordinates with MAX_SAFE (-512..+512, 1025/axis, 1,640,000 px) exact bounds.
 */
export class FrontierChunkManager {
  public readonly bounds: WorldBoundsConfig;
  public readonly softCap = FRONTIER_WORLD_CONSTANTS.SOFT_CAP_CHUNKS; // 80
  public readonly hardCap = FRONTIER_WORLD_CONSTANTS.HARD_CAP_CHUNKS; // 104

  private readonly clock: MonotonicClock;
  private readonly loaded = new Map<string, ChunkRecord>();
  private readonly players = new Map<string, PlayerChunkTracker>();
  private readonly colonyP1Keys = new Set<string>();
  private readonly onCleanChunksEvicted?: (evictedKeys: readonly string[]) => void;

  private backpressureState: ChunkBackpressureState = 'NORMAL';
  private containerMemState: MemoryPressureState = 'OK';
  private downgradeSinceMonoMs: number | null = null;
  private zeroFreeSlotsSinceMonoMs: number | null = null;
  private lastFlushAckMonoMs: number;
  private oldestUnackedDirtyMonoMs: number | null = null;
  private persistenceBothFailing = false;
  private tickCounter = 0;

  constructor(
    preset: WorldPreset = 'VAST',
    clock: MonotonicClock = SystemMonotonicClock,
    options?: { onCleanChunksEvicted?: (evictedKeys: readonly string[]) => void }
  ) {
    this.bounds = WORLD_PRESET_BOUNDS[preset];
    this.clock = clock;
    this.onCleanChunksEvicted = options?.onCleanChunksEvicted;
    this.lastFlushAckMonoMs = this.nowMonoMs();
  }

  private nowMonoMs(): number {
    return Number(this.clock.nowNs() / 1_000_000n);
  }

  private isPositionWithinBounds(pos: WorldPositionFloat64): boolean {
    return (
      Number.isFinite(pos.x) &&
      Number.isFinite(pos.y) &&
      Math.abs(pos.x) <= this.bounds.halfExtentPx &&
      Math.abs(pos.y) <= this.bounds.halfExtentPx
    );
  }

  private isChunkCoordWithinBounds(c: ChunkCoord): boolean {
    return (
      Number.isInteger(c.cx) &&
      Number.isInteger(c.cy) &&
      c.cx >= this.bounds.minChunkIndex &&
      c.cx <= this.bounds.maxChunkIndex &&
      c.cy >= this.bounds.minChunkIndex &&
      c.cy <= this.bounds.maxChunkIndex
    );
  }

  /**
   * Computes QHD (2560x1440, zoom 0.55, lookahead 135px) 5x3 = 15 visible P0 chunks centered on position.
   */
  computeVisibleP0Keys(pos: WorldPositionFloat64): string[] {
    const center = worldPxToChunkCoord(pos.x, pos.y, this.bounds);
    const keys: string[] = [];
    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const cx = center.cx + dx;
        const cy = center.cy + dy;
        if (
          cx >= this.bounds.minChunkIndex &&
          cx <= this.bounds.maxChunkIndex &&
          cy >= this.bounds.minChunkIndex &&
          cy <= this.bounds.maxChunkIndex
        ) {
          keys.push(chunkKey(cx, cy));
        }
      }
    }
    return keys;
  }

  /**
   * Atomically replaces the pinned colony P1 chunk set (M3).
   * Validates bounds, max count, and HARD_CAP capacity BEFORE mutating `colonyP1Keys` or `loaded`.
   */
  setColonyP1Chunks(coords: readonly ChunkCoord[]): void {
    const nextP1Coords: ChunkCoord[] = [];
    const nextP1Keys = new Set<string>();
    for (const c of coords) {
      if (!this.isChunkCoordWithinBounds(c)) {
        throw new Error(`Colony P1 chunk (${c.cx},${c.cy}) is outside world bounds`);
      }
      const k = chunkKey(c.cx, c.cy);
      if (!nextP1Keys.has(k)) {
        nextP1Keys.add(k);
        nextP1Coords.push(c);
      }
    }

    if (nextP1Keys.size > FRONTIER_WORLD_CONSTANTS.MAX_P1_COLONY_CHUNKS) {
      throw new Error(
        `Colony P1 exceeds max (${nextP1Keys.size} > ${FRONTIER_WORLD_CONSTANTS.MAX_P1_COLONY_CHUNKS})`
      );
    }

    // Atomic pre-check: compute future non-evictable count under nextP1Keys BEFORE mutating state
    const allP0 = this.getUnionP0Keys();
    const missingCoords = nextP1Coords.filter((c) => !this.loaded.has(chunkKey(c.cx, c.cy)));
    let futureNonEvictable = missingCoords.length;
    for (const [k, rec] of this.loaded.entries()) {
      if (rec.dirty || allP0.has(k) || nextP1Keys.has(k)) {
        futureNonEvictable += 1;
      }
    }
    if (futureNonEvictable > this.hardCap) {
      throw new Error(
        `Cannot pin colony P1 chunks without exceeding HARD_CAP (${futureNonEvictable} > ${this.hardCap})`
      );
    }

    // All preconditions verified -> apply atomically
    const nowMonoMs = this.nowMonoMs();
    this.colonyP1Keys.clear();
    for (const k of nextP1Keys) {
      this.colonyP1Keys.add(k);
    }

    const needEvict = Math.max(0, this.loaded.size + missingCoords.length - this.hardCap);
    this.evictCleanUpTo(needEvict);

    for (const c of missingCoords) {
      const k = chunkKey(c.cx, c.cy);
      this.loaded.set(k, {
        key: k,
        cx: c.cx,
        cy: c.cy,
        dirty: false,
        lastMutatedByPlayerId: null,
        lastTouchedMs: nowMonoMs,
        isPreloadP2: false,
        estimatedBytes: DEFAULT_CHUNK_ESTIMATED_BYTES,
      });
    }
    this.recomputeBackpressureState();
  }

  addPlayer(playerId: string, spawnPos: WorldPositionFloat64): MovementPreflightDecision {
    // B1: Validate spawnPos against world bounds in Float64 before admitting player
    if (!this.isPositionWithinBounds(spawnPos)) {
      return {
        allowed: false,
        reason: 'WORLD_BOUNDS_EXCEEDED',
        clampToCurrentLoadedBounds: true,
        missingCount: 0,
        freeSlots: this.getAccountingSnapshot().freeSlots,
      };
    }

    if (
      !this.players.has(playerId) &&
      this.players.size >= FRONTIER_WORLD_CONSTANTS.MAX_PLAYERS_PER_COOP_WORLD
    ) {
      throw new Error(
        `Max Coop players per world reached (${FRONTIER_WORLD_CONSTANTS.MAX_PLAYERS_PER_COOP_WORLD})`
      );
    }
    const nowMonoMs = this.nowMonoMs();
    const p0List = this.computeVisibleP0Keys(spawnPos);
    const missing = p0List.filter((k) => !this.loaded.has(k));
    const snap = this.getAccountingSnapshot();

    if (missing.length > snap.freeSlots) {
      return {
        allowed: false,
        reason: 'DIRTY_BACKLOG_HARD_CAP_GATE',
        clampToCurrentLoadedBounds: true,
        missingCount: missing.length,
        freeSlots: snap.freeSlots,
      };
    }

    const needEvict = Math.max(0, this.loaded.size + missing.length - this.hardCap);
    const evicted = this.evictCleanUpTo(needEvict);

    for (const k of missing) {
      const [cxStr, cyStr] = k.split(',');
      this.loaded.set(k, {
        key: k,
        cx: Number(cxStr),
        cy: Number(cyStr),
        dirty: false,
        lastMutatedByPlayerId: null,
        lastTouchedMs: nowMonoMs,
        isPreloadP2: false,
        estimatedBytes: DEFAULT_CHUNK_ESTIMATED_BYTES,
      });
    }

    this.players.set(playerId, {
      playerId,
      position: { x: spawnPos.x, y: spawnPos.y },
      p0Keys: new Set(p0List),
      tokens: PLAYER_BUCKET_CAPACITY,
      lastTokenRefillMonoMs: nowMonoMs,
    });

    this.recomputeBackpressureState();
    return { allowed: true, loadedNewChunks: missing, evictedCleanChunks: evicted };
  }

  removePlayer(playerId: string): void {
    this.players.delete(playerId);
    this.recomputeBackpressureState();
  }

  setContainerMemoryState(state: MemoryPressureState): void {
    this.containerMemState = state;
    this.recomputeBackpressureState();
  }

  setPersistenceFailureState(bothFailing: boolean): void {
    this.persistenceBothFailing = bothFailing;
    this.recomputeBackpressureState();
  }

  /**
   * Mutates a loaded chunk (only permitted when state is not MUTATIONS_PAUSED / EMERGENCY_HOLD).
   * Rejects BEFORE deducting player resources if mutations are paused.
   */
  markChunkDirty(key: string, playerId: string): { accepted: boolean; reason?: string } {
    if (this.backpressureState === 'MUTATIONS_PAUSED' || this.backpressureState === 'EMERGENCY_HOLD') {
      return { accepted: false, reason: this.backpressureState };
    }
    const rec = this.loaded.get(key);
    if (!rec) {
      return { accepted: false, reason: 'CHUNK_NOT_LOADED' };
    }
    const nowMonoMs = this.nowMonoMs();
    if (!rec.dirty) {
      rec.dirty = true;
      if (this.oldestUnackedDirtyMonoMs === null) {
        this.oldestUnackedDirtyMonoMs = nowMonoMs;
      }
    }
    rec.lastMutatedByPlayerId = playerId;
    rec.lastTouchedMs = nowMonoMs;
    this.recomputeBackpressureState();
    return { accepted: true };
  }

  /**
   * Marks flushed chunks clean ONLY after durable Firestore or WAL ACK.
   */
  acknowledgeChunksPersisted(keys: readonly string[]): void {
    const nowMonoMs = this.nowMonoMs();
    for (const k of keys) {
      const rec = this.loaded.get(k);
      if (rec) {
        rec.dirty = false;
        rec.lastMutatedByPlayerId = null;
      }
    }
    this.lastFlushAckMonoMs = nowMonoMs;
    // Recompute oldest remaining dirty timestamp (monotonic)
    let oldest: number | null = null;
    for (const rec of this.loaded.values()) {
      if (rec.dirty) {
        oldest = oldest === null ? rec.lastTouchedMs : Math.min(oldest, rec.lastTouchedMs);
      }
    }
    this.oldestUnackedDirtyMonoMs = oldest;
    // Reclaim excess clean evictable chunks (P3 -> P2 only; never P0/P1/dirty) above softCap
    // so freshly persisted B_OUT_DIRTY chunks release RAM and unblock recovery to NORMAL.
    if (this.loaded.size > this.softCap) {
      this.evictCleanUpTo(this.loaded.size - this.softCap);
    }
    this.recomputeBackpressureState();
  }

  /**
   * Loads optional clean P2 preload chunks only in NORMAL state, strictly <= SOFT_CAP (80),
   * and strictly within world chunk bounds (N5: rejects out-of-bounds or non-integer coords).
   */
  tryPreloadCleanP2(coords: readonly ChunkCoord[]): string[] {
    if (this.backpressureState !== 'NORMAL') return [];
    const nowMonoMs = this.nowMonoMs();
    const added: string[] = [];
    for (const c of coords) {
      if (this.loaded.size >= this.softCap) break;
      if (!this.isChunkCoordWithinBounds(c)) continue;
      const k = chunkKey(c.cx, c.cy);
      if (this.loaded.has(k)) continue;
      this.loaded.set(k, {
        key: k,
        cx: c.cx,
        cy: c.cy,
        dirty: false,
        lastMutatedByPlayerId: null,
        lastTouchedMs: nowMonoMs,
        isPreloadP2: true,
        estimatedBytes: DEFAULT_CHUNK_ESTIMATED_BYTES,
      });
      added.push(k);
    }
    this.recomputeBackpressureState();
    return added;
  }

  hasLoadedChunk(key: string): boolean {
    return this.loaded.has(key);
  }

  isChunkDirty(key: string): boolean {
    return this.loaded.get(key)?.dirty === true;
  }

  getLoadedChunkKeys(): string[] {
    return [...this.loaded.keys()];
  }

  /**
   * H1: Pure pre-check mirroring `markChunkDirty` acceptance rules without mutating state.
   */
  canMarkChunkDirty(
    key: string
  ): { accepted: true } | { accepted: false; reason: string } {
    if (this.backpressureState === 'MUTATIONS_PAUSED' || this.backpressureState === 'EMERGENCY_HOLD') {
      return { accepted: false, reason: this.backpressureState };
    }
    if (!this.loaded.has(key)) {
      return { accepted: false, reason: 'CHUNK_NOT_LOADED' };
    }
    return { accepted: true };
  }

  getPlayerPosition(playerId: string): WorldPositionFloat64 | null {
    const p = this.players.get(playerId);
    return p ? { x: p.position.x, y: p.position.y } : null;
  }

  getColonyP1Coords(): ChunkCoord[] {
    const coords: ChunkCoord[] = [];
    for (const key of this.colonyP1Keys) {
      const [cxStr, cyStr] = key.split(',');
      coords.push({ cx: Number(cxStr), cy: Number(cyStr) });
    }
    return coords;
  }

  /**
   * H4: Atomically rolls back clean chunk reservations when async hydration fails,
   * eliminating phantom chunks while strictly preserving dirty chunks and chunks pinned
   * by other players or surviving P1 pins.
   */
  rollbackFailedAdmission(options: {
    readonly playerIdToRemove?: string;
    readonly restorePlayerPositions?: ReadonlyMap<string, WorldPositionFloat64>;
    readonly restoreColonyP1Coords?: readonly ChunkCoord[];
    readonly newlyReservedCleanKeys: readonly string[];
  }): string[] {
    if (options.playerIdToRemove) {
      this.players.delete(options.playerIdToRemove);
    }

    if (options.restorePlayerPositions) {
      for (const [playerId, prevPos] of options.restorePlayerPositions.entries()) {
        const player = this.players.get(playerId);
        if (!player) continue;
        const prevP0 = this.computeVisibleP0Keys(prevPos).filter((k) => this.loaded.has(k));
        player.position = { x: prevPos.x, y: prevPos.y };
        player.p0Keys = new Set(prevP0);
      }
    }

    if (options.restoreColonyP1Coords !== undefined) {
      this.colonyP1Keys.clear();
      for (const c of options.restoreColonyP1Coords) {
        const k = chunkKey(c.cx, c.cy);
        if (this.loaded.has(k)) {
          this.colonyP1Keys.add(k);
        }
      }
    }

    const allP0 = this.getUnionP0Keys();
    const removed: string[] = [];
    for (const key of new Set(options.newlyReservedCleanKeys)) {
      const rec = this.loaded.get(key);
      if (!rec || rec.dirty) continue;
      if (allP0.has(key) || this.colonyP1Keys.has(key)) continue;
      this.loaded.delete(key);
      removed.push(key);
    }

    if (removed.length > 0) {
      this.onCleanChunksEvicted?.(removed);
    }
    this.recomputeBackpressureState();
    return removed;
  }

  /**
   * Explicitly unloads a single CLEAN evictable chunk (P2 or P3 only).
   * Strictly refuses to unload dirty, P0-pinned, or P1-pinned chunks.
   */
  unloadCleanChunk(
    key: string
  ): { unloaded: true } | { unloaded: false; reason: 'NOT_LOADED' | 'DIRTY_PROTECTED' | 'PINNED_P0_OR_P1' } {
    const rec = this.loaded.get(key);
    if (!rec) {
      return { unloaded: false, reason: 'NOT_LOADED' };
    }
    if (rec.dirty) {
      return { unloaded: false, reason: 'DIRTY_PROTECTED' };
    }
    const allP0 = this.getUnionP0Keys();
    if (allP0.has(key) || this.colonyP1Keys.has(key)) {
      return { unloaded: false, reason: 'PINNED_P0_OR_P1' };
    }
    this.loaded.delete(key);
    this.onCleanChunksEvicted?.([key]);
    this.recomputeBackpressureState();
    return { unloaded: true };
  }

  /**
   * Updates the estimated resident byte footprint of a loaded chunk (for accurate memory accounting).
   */
  updateChunkEstimatedBytes(key: string, bytes: number): void {
    const rec = this.loaded.get(key);
    if (rec && Number.isFinite(bytes) && bytes > 0) {
      rec.estimatedBytes = Math.floor(bytes);
    }
  }

  /**
   * Authoritative server preflight evaluated in round-robin order across simultaneous movement intents.
   */
  processMovementTick(
    moves: ReadonlyMap<string, WorldPositionFloat64>
  ): Map<string, MovementPreflightDecision> {
    const playerIds = [...this.players.keys()];
    const results = new Map<string, MovementPreflightDecision>();
    if (playerIds.length === 0) return results;

    // Rotating round-robin start index eliminates fixed player-0 bias on simultaneous crossings
    const offset = this.tickCounter % playerIds.length;
    this.tickCounter += 1;

    for (let i = 0; i < playerIds.length; i++) {
      const pid = playerIds[(offset + i) % playerIds.length];
      const nextPos = moves.get(pid);
      if (nextPos) {
        results.set(pid, this.preflightChunkBorderCrossing(pid, nextPos));
      }
    }

    this.recomputeBackpressureState();
    return results;
  }

  preflightChunkBorderCrossing(
    playerId: string,
    nextPos: WorldPositionFloat64
  ): MovementPreflightDecision {
    const player = this.players.get(playerId);
    if (!player) {
      throw new Error(`Unknown player ${playerId}`);
    }

    // Bounds check in Float64
    if (!this.isPositionWithinBounds(nextPos)) {
      return {
        allowed: false,
        reason: 'WORLD_BOUNDS_EXCEEDED',
        clampToCurrentLoadedBounds: true,
        missingCount: 0,
        freeSlots: this.getAccountingSnapshot().freeSlots,
      };
    }

    const nowMonoMs = this.nowMonoMs();
    this.refillPlayerBucket(player, nowMonoMs);

    const targetP0 = this.computeVisibleP0Keys(nextPos);
    const missing = targetP0.filter((k) => !this.loaded.has(k));

    // Moving strictly inside already-loaded chunks is ALWAYS allowed (even in EXPLORATION_GATED).
    // M3: If player's P0 set changed (e.g., dirty chunks left P0 -> B_OUT_DIRTY), recompute backpressure!
    if (missing.length === 0) {
      const nextP0Set = new Set(targetP0);
      const p0Changed =
        nextP0Set.size !== player.p0Keys.size ||
        targetP0.some((k) => !player.p0Keys.has(k));

      player.position = { x: nextPos.x, y: nextPos.y };
      player.p0Keys = nextP0Set;
      for (const k of targetP0) {
        const rec = this.loaded.get(k);
        if (rec) {
          rec.isPreloadP2 = false;
          rec.lastTouchedMs = nowMonoMs;
        }
      }
      if (p0Changed) {
        this.recomputeBackpressureState();
      }
      return { allowed: true, loadedNewChunks: [], evictedCleanChunks: [] };
    }

    const snap = this.getAccountingSnapshot();

    if (this.backpressureState === 'EMERGENCY_HOLD') {
      return {
        allowed: false,
        reason: 'EMERGENCY_HOLD',
        clampToCurrentLoadedBounds: true,
        missingCount: missing.length,
        freeSlots: snap.freeSlots,
      };
    }

    if (
      this.containerMemState === 'PRESSURE' ||
      this.containerMemState === 'CRITICAL' ||
      this.containerMemState === 'EMERGENCY'
    ) {
      this.backpressureState = 'EXPLORATION_GATED';
      return {
        allowed: false,
        reason: 'MEMORY_PRESSURE_GATE',
        clampToCurrentLoadedBounds: true,
        missingCount: missing.length,
        freeSlots: snap.freeSlots,
      };
    }

    // M3: In EXPLORATION_GATED or MUTATIONS_PAUSED, ALL new chunk loads (`missing.length > 0`)
    // MUST be blocked even when individual players are below the per-player dirty quota.
    if (
      this.backpressureState === 'EXPLORATION_GATED' ||
      this.backpressureState === 'MUTATIONS_PAUSED'
    ) {
      return {
        allowed: false,
        reason: 'DIRTY_BACKLOG_HARD_CAP_GATE',
        clampToCurrentLoadedBounds: true,
        missingCount: missing.length,
        freeSlots: snap.freeSlots,
      };
    }

    // Per-player fairness under pressure (BACKPRESSURE_FLUSH stops 1 fast player before affecting the other 3)
    if (this.backpressureState !== 'NORMAL') {
      const playerDirtyOut = this.countPlayerOwnedDirtyOut(playerId);
      if (playerDirtyOut >= PLAYER_DIRTY_OUT_SOFT_QUOTA) {
        return {
          allowed: false,
          reason: 'PLAYER_DIRTY_QUOTA_GATE',
          clampToCurrentLoadedBounds: true,
          missingCount: missing.length,
          freeSlots: snap.freeSlots,
        };
      }
      if (player.tokens < missing.length) {
        return {
          allowed: false,
          reason: 'PLAYER_RATE_GATE',
          clampToCurrentLoadedBounds: true,
          missingCount: missing.length,
          freeSlots: snap.freeSlots,
        };
      }
    }

    // Mathematical HARD_CAP invariant: missing.length <= freeSlots (= HARD_CAP - nonEvictableChunks)
    if (missing.length > snap.freeSlots) {
      this.backpressureState = 'EXPLORATION_GATED';
      return {
        allowed: false,
        reason: 'DIRTY_BACKLOG_HARD_CAP_GATE',
        clampToCurrentLoadedBounds: true,
        missingCount: missing.length,
        freeSlots: snap.freeSlots,
      };
    }

    // Evict ONLY clean P3 -> clean P2 if needed to keep loadedChunks <= HARD_CAP
    const needEvict = Math.max(0, this.loaded.size + missing.length - this.hardCap);
    const evicted = this.evictCleanUpTo(needEvict);
    if (this.loaded.size + missing.length > this.hardCap) {
      // Defensive impossibility guard
      this.backpressureState = 'EXPLORATION_GATED';
      return {
        allowed: false,
        reason: 'DIRTY_BACKLOG_HARD_CAP_GATE',
        clampToCurrentLoadedBounds: true,
        missingCount: missing.length,
        freeSlots: this.getAccountingSnapshot().freeSlots,
      };
    }

    for (const k of missing) {
      const [cxStr, cyStr] = k.split(',');
      this.loaded.set(k, {
        key: k,
        cx: Number(cxStr),
        cy: Number(cyStr),
        dirty: false,
        lastMutatedByPlayerId: null,
        lastTouchedMs: nowMonoMs,
        isPreloadP2: false,
        estimatedBytes: DEFAULT_CHUNK_ESTIMATED_BYTES,
      });
    }

    player.position = { x: nextPos.x, y: nextPos.y };
    player.p0Keys = new Set(targetP0);
    if (this.backpressureState !== 'NORMAL') {
      player.tokens = Math.max(0, player.tokens - missing.length);
    }

    this.recomputeBackpressureState();
    return { allowed: true, loadedNewChunks: missing, evictedCleanChunks: evicted };
  }

  /**
   * Classifies every loaded chunk into EXACTLY ONE of the 7 mutually exclusive partitions.
   */
  classifyChunk(key: string): ChunkPartitionBucket | null {
    const rec = this.loaded.get(key);
    if (!rec) return null;
    const allP0 = this.getUnionP0Keys();
    if (allP0.has(key)) {
      return rec.dirty ? 'B_P0_DIRTY' : 'B_P0_CLEAN';
    }
    if (this.colonyP1Keys.has(key)) {
      return rec.dirty ? 'B_P1_DIRTY' : 'B_P1_CLEAN';
    }
    if (rec.dirty) {
      return 'B_OUT_DIRTY';
    }
    return rec.isPreloadP2 ? 'B_P2_CLEAN' : 'B_P3_CLEAN';
  }

  getAccountingSnapshot(): ChunkAccountingSnapshot {
    const allP0 = this.getUnionP0Keys();
    let B_P0_CLEAN = 0;
    let B_P0_DIRTY = 0;
    let B_P1_CLEAN = 0;
    let B_P1_DIRTY = 0;
    let B_OUT_DIRTY = 0;
    let B_P2_CLEAN = 0;
    let B_P3_CLEAN = 0;

    for (const [k, rec] of this.loaded.entries()) {
      if (allP0.has(k)) {
        if (rec.dirty) B_P0_DIRTY += 1;
        else B_P0_CLEAN += 1;
      } else if (this.colonyP1Keys.has(k)) {
        if (rec.dirty) B_P1_DIRTY += 1;
        else B_P1_CLEAN += 1;
      } else if (rec.dirty) {
        B_OUT_DIRTY += 1;
      } else if (rec.isPreloadP2) {
        B_P2_CLEAN += 1;
      } else {
        B_P3_CLEAN += 1;
      }
    }

    const p0Chunks = B_P0_CLEAN + B_P0_DIRTY;
    const p1OnlyChunks = B_P1_CLEAN + B_P1_DIRTY;
    const pinnedChunks = p0Chunks + p1OnlyChunks;
    const dirtyOutsidePinned = B_OUT_DIRTY;
    const dirtyChunks = B_P0_DIRTY + B_P1_DIRTY + B_OUT_DIRTY;
    const nonEvictableChunks = pinnedChunks + dirtyOutsidePinned;
    const evictableChunks = B_P2_CLEAN + B_P3_CLEAN;
    const loadedChunks = nonEvictableChunks + evictableChunks;
    const freeSlots = this.hardCap - nonEvictableChunks;

    return {
      B_P0_CLEAN,
      B_P0_DIRTY,
      B_P1_CLEAN,
      B_P1_DIRTY,
      B_OUT_DIRTY,
      B_P2_CLEAN,
      B_P3_CLEAN,
      p0Chunks,
      p1OnlyChunks,
      pinnedChunks,
      dirtyOutsidePinned,
      dirtyChunks,
      nonEvictableChunks,
      evictableChunks,
      loadedChunks,
      freeSlots,
      backpressureState: this.backpressureState,
    };
  }

  getEstimatedResidentBytes(): number {
    let total = 8 * 1024 * 1024; // ~8 MiB base room overhead estimate
    for (const rec of this.loaded.values()) {
      total += rec.estimatedBytes;
    }
    return total;
  }

  getDirtyChunkKeysPrioritized(): string[] {
    const allP0 = this.getUnionP0Keys();
    const outDirty: string[] = [];
    const pinnedDirty: string[] = [];
    for (const [k, rec] of this.loaded.entries()) {
      if (!rec.dirty) continue;
      if (!allP0.has(k) && !this.colonyP1Keys.has(k)) {
        outDirty.push(k);
      } else {
        pinnedDirty.push(k);
      }
    }
    // Prioritize B_OUT_DIRTY first so flush frees HARD_CAP slots immediately
    return [...outDirty, ...pinnedDirty];
  }

  recomputeBackpressureState(): ChunkBackpressureState {
    const nowMonoMs = this.nowMonoMs();
    const snap = this.getAccountingSnapshot();
    const unackedAgeMs =
      this.oldestUnackedDirtyMonoMs !== null
        ? Math.max(0, nowMonoMs - this.oldestUnackedDirtyMonoMs)
        : 0;

    if (snap.freeSlots === 0) {
      if (this.zeroFreeSlotsSinceMonoMs === null) this.zeroFreeSlotsSinceMonoMs = nowMonoMs;
    } else {
      this.zeroFreeSlotsSinceMonoMs = null;
    }
    const zeroFreeSlotsSustained =
      this.zeroFreeSlotsSinceMonoMs !== null &&
      nowMonoMs - this.zeroFreeSlotsSinceMonoMs >= 15_000;

    let target: ChunkBackpressureState = 'NORMAL';
    if (
      zeroFreeSlotsSustained ||
      (snap.dirtyChunks >= 60 && this.persistenceBothFailing) ||
      unackedAgeMs >= 150_000 ||
      this.containerMemState === 'EMERGENCY'
    ) {
      target = 'EMERGENCY_HOLD';
    } else if (
      snap.freeSlots < 5 ||
      snap.dirtyOutsidePinned >= 30 ||
      snap.dirtyChunks >= 48 ||
      unackedAgeMs >= 90_000 ||
      this.containerMemState === 'CRITICAL'
    ) {
      target = 'MUTATIONS_PAUSED';
    } else if (
      snap.freeSlots < 10 ||
      snap.dirtyOutsidePinned >= 25 ||
      this.containerMemState === 'PRESSURE'
    ) {
      target = 'EXPLORATION_GATED';
    } else if (
      snap.nonEvictableChunks > 78 ||
      snap.loadedChunks > this.softCap ||
      snap.dirtyOutsidePinned > 14 ||
      snap.dirtyChunks > 24 ||
      this.containerMemState === 'WARNING'
    ) {
      target = 'BACKPRESSURE_FLUSH';
    }

    const rank: Record<ChunkBackpressureState, number> = {
      NORMAL: 0,
      BACKPRESSURE_FLUSH: 1,
      EXPLORATION_GATED: 2,
      MUTATIONS_PAUSED: 3,
      EMERGENCY_HOLD: 4,
    };

    if (rank[target] > rank[this.backpressureState]) {
      this.backpressureState = target;
      this.downgradeSinceMonoMs = null;
      if (rank[target] >= 1) {
        // Trim clean P3/P2 above softCap immediately
        const trimCount = Math.max(0, this.loaded.size - Math.max(this.softCap, snap.nonEvictableChunks));
        this.evictCleanUpTo(trimCount);
      }
      return this.backpressureState;
    }

    if (rank[target] < rank[this.backpressureState] && this.backpressureState !== 'EMERGENCY_HOLD') {
      const flushAckRecent = nowMonoMs - this.lastFlushAckMonoMs < 60_000;
      const exitOk =
        (this.backpressureState === 'MUTATIONS_PAUSED' &&
          snap.freeSlots >= 10 &&
          snap.dirtyOutsidePinned <= 22 &&
          snap.dirtyChunks <= 36 &&
          flushAckRecent &&
          this.containerMemState !== 'CRITICAL' &&
          this.containerMemState !== 'EMERGENCY') ||
        (this.backpressureState === 'EXPLORATION_GATED' &&
          snap.freeSlots >= 16 &&
          snap.dirtyOutsidePinned <= 18 &&
          (this.containerMemState === 'OK' || this.containerMemState === 'WARNING')) ||
        (this.backpressureState === 'BACKPRESSURE_FLUSH' &&
          snap.nonEvictableChunks <= 74 &&
          snap.dirtyOutsidePinned <= 12 &&
          snap.dirtyChunks <= 20 &&
          this.containerMemState === 'OK');

      if (exitOk) {
        if (this.downgradeSinceMonoMs === null) {
          this.downgradeSinceMonoMs = nowMonoMs;
        } else if (nowMonoMs - this.downgradeSinceMonoMs >= HYSTERESIS_EXIT_MS) {
          const prevState: Record<ChunkBackpressureState, ChunkBackpressureState> = {
            NORMAL: 'NORMAL',
            BACKPRESSURE_FLUSH: 'NORMAL',
            EXPLORATION_GATED: 'BACKPRESSURE_FLUSH',
            MUTATIONS_PAUSED: 'EXPLORATION_GATED',
            EMERGENCY_HOLD: 'EMERGENCY_HOLD',
          };
          this.backpressureState = prevState[this.backpressureState];
          this.downgradeSinceMonoMs = rank[target] < rank[this.backpressureState] ? nowMonoMs : null;
        }
      } else {
        this.downgradeSinceMonoMs = null;
      }
    } else {
      this.downgradeSinceMonoMs = null;
    }

    return this.backpressureState;
  }

  private getUnionP0Keys(): Set<string> {
    const union = new Set<string>();
    for (const p of this.players.values()) {
      for (const k of p.p0Keys) union.add(k);
    }
    return union;
  }

  private countPlayerOwnedDirtyOut(playerId: string): number {
    const allP0 = this.getUnionP0Keys();
    let count = 0;
    for (const [k, rec] of this.loaded.entries()) {
      if (
        rec.dirty &&
        rec.lastMutatedByPlayerId === playerId &&
        !allP0.has(k) &&
        !this.colonyP1Keys.has(k)
      ) {
        count += 1;
      }
    }
    return count;
  }

  private refillPlayerBucket(player: PlayerChunkTracker, nowMonoMs: number): void {
    const elapsedSec = Math.max(0, (nowMonoMs - player.lastTokenRefillMonoMs) / 1000);
    if (elapsedSec > 0) {
      player.tokens = Math.min(
        PLAYER_BUCKET_CAPACITY,
        player.tokens + elapsedSec * PLAYER_BUCKET_REFILL_PER_SEC
      );
      player.lastTokenRefillMonoMs = nowMonoMs;
    }
  }

  private evictCleanUpTo(count: number): string[] {
    if (count <= 0) return [];
    const allP0 = this.getUnionP0Keys();
    const p3Candidates: ChunkRecord[] = [];
    const p2Candidates: ChunkRecord[] = [];

    for (const [k, rec] of this.loaded.entries()) {
      if (rec.dirty || allP0.has(k) || this.colonyP1Keys.has(k)) continue;
      if (rec.isPreloadP2) p2Candidates.push(rec);
      else p3Candidates.push(rec);
    }

    p3Candidates.sort((a, b) => a.lastTouchedMs - b.lastTouchedMs);
    p2Candidates.sort((a, b) => a.lastTouchedMs - b.lastTouchedMs);
    const ordered = [...p3Candidates, ...p2Candidates];

    const evicted: string[] = [];
    for (let i = 0; i < Math.min(count, ordered.length); i++) {
      this.loaded.delete(ordered[i].key);
      evicted.push(ordered[i].key);
    }
    if (evicted.length > 0) {
      this.onCleanChunksEvicted?.(evicted);
    }
    return evicted;
  }
}
