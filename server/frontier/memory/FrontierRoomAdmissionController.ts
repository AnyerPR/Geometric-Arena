import {
  FRONTIER_WORLD_CONSTANTS,
  MIB_BYTES,
  SystemMonotonicClock,
  type MonotonicClock,
} from '../types.ts';
import {
  ContainerMemoryMonitor,
  type MemoryPressureState,
  type MemoryTelemetrySnapshot,
} from './ContainerMemoryMonitor.ts';

export interface FrontierRoomMemoryHooks {
  readonly roomId: string;
  readonly worldId: string;
  getLoadedChunkCount(): number;
  getDirtyChunkCount(): number;
  getEstimatedResidentBytes(): number;
  onMemoryPressureChange(state: MemoryPressureState): void;
  /**
   * 7-step graceful shutdown hook:
   * 1. Stop new admissions -> 2. Block new mutations -> 3. Prioritize durable persist ->
   * 4. Wait ACK (bounded by timeoutMs) -> 5. Freeze sim -> 6. Close room -> 7. Release reservation.
   */
  performProtectiveShutdown(timeoutMs: number): Promise<{ flushedDirty: boolean; remainingDirty: number }>;
}

export type RoomAdmissionDecision =
  | {
      readonly admitted: true;
      readonly reservationId: string;
      readonly snapshot: MemoryTelemetrySnapshot;
      readonly availableBudgetMiB: number;
    }
  | {
      readonly admitted: false;
      readonly statusCode: 503;
      readonly reason:
        | 'FRONTIER_MEMORY_TELEMETRY_UNAVAILABLE'
        | 'FRONTIER_MAX_ROOMS_REACHED'
        | 'FRONTIER_MEMORY_PRESSURE'
        | 'FRONTIER_INSUFFICIENT_MEMORY_BUDGET';
      readonly detail: string;
      readonly snapshot: MemoryTelemetrySnapshot;
    };

export interface AdmissionControllerOptions {
  /**
   * Conservative initial cap: 1 room on <= 512 MiB until real cgroup profiling proves
   * 2 rooms fit safely with >= 22% safety reserve and 0 cgroup pressure events.
   */
  readonly maxRoomsCap?: number;
  readonly estimatedPeakRoomMiB?: number;
  readonly minSafetyReserveMiB?: number;
  readonly safetyReserveFraction?: number;
  readonly clock?: MonotonicClock;
  /** TTL before an unattached reservation (hooks === null) is automatically expired (default 30s). */
  readonly unattachedReservationTtlMs?: number;
}

interface TrackedRoomEntry {
  readonly reservationId: string;
  readonly roomId: string;
  readonly worldId: string;
  readonly admittedAtMonoMs: number;
  readonly peakBudgetBytes: number;
  hooks: FrontierRoomMemoryHooks | null;
  shutdownFailed: boolean;
}

const DEFAULT_UNATTACHED_RESERVATION_TTL_MS = 30_000;

/**
 * FrontierRoomAdmissionController (Rev2.8 + Phase 1.1 M4 Hardening).
 *
 * - Completely isolated from legacy modes (MECA UNION, Space PVP, Medieval, Aegis-Hex, Survival).
 * - Atomic synchronous admission check (prevents concurrent room-creation races).
 * - M4: Auto-expires orphan unattached reservations after monotonic TTL, blocks admission while
 *   protective shutdown is in flight, and retains reservation lock if protective shutdown throws
 *   or fails to flush all dirty state (`!flushedDirty || remainingDirty > 0`).
 * - Zero double-counting: counts ONLY `uncommittedBytes = max(0, peakBudget - estimatedResident)`
 *   on top of `memory.current`.
 * - Coordinates 7-step protective shutdown on EMERGENCY before OOM killer (exit 137).
 * - Includes 1-at-a-time WAL serialization semaphore to prevent concurrent gzip/ArrayBuffer spikes.
 */
export class FrontierRoomAdmissionController {
  private readonly monitor: ContainerMemoryMonitor;
  private readonly clock: MonotonicClock;
  private readonly maxRoomsCap: number;
  private readonly peakRoomBytes: number;
  private readonly minSafetyReserveBytes: number;
  private readonly safetyReserveFraction: number;
  private readonly unattachedReservationTtlMs: number;

  private readonly rooms = new Map<string, TrackedRoomEntry>();
  private reservationCounter = 0;
  private walSerializationBusy = false;
  private readonly walWaiters: Array<() => void> = [];
  private shutdownInFlight = false;

  constructor(monitor: ContainerMemoryMonitor, options: AdmissionControllerOptions = {}) {
    this.monitor = monitor;
    this.clock = options.clock ?? SystemMonotonicClock;
    this.maxRoomsCap = options.maxRoomsCap ?? FRONTIER_WORLD_CONSTANTS.INITIAL_MAX_COOP_ROOMS_512MIB;
    this.peakRoomBytes = Math.floor((options.estimatedPeakRoomMiB ?? 64) * MIB_BYTES);
    this.minSafetyReserveBytes = Math.floor((options.minSafetyReserveMiB ?? 96) * MIB_BYTES);
    this.safetyReserveFraction = options.safetyReserveFraction ?? 0.22;
    this.unattachedReservationTtlMs =
      options.unattachedReservationTtlMs ?? DEFAULT_UNATTACHED_RESERVATION_TTL_MS;
  }

  private nowMonoMs(): number {
    return Number(this.clock.nowNs() / 1_000_000n);
  }

  private pruneExpiredUnattachedReservations(): void {
    const nowMonoMs = this.nowMonoMs();
    for (const [resId, entry] of this.rooms.entries()) {
      if (
        entry.hooks === null &&
        !entry.shutdownFailed &&
        nowMonoMs - entry.admittedAtMonoMs >= this.unattachedReservationTtlMs
      ) {
        this.rooms.delete(resId);
      }
    }
  }

  getActiveRoomCount(): number {
    this.pruneExpiredUnattachedReservations();
    return this.rooms.size;
  }

  getFailedShutdownRoomIds(): string[] {
    const failed: string[] = [];
    for (const entry of this.rooms.values()) {
      if (entry.shutdownFailed) failed.push(entry.roomId);
    }
    return failed;
  }

  /**
   * Atomic synchronous admission gate (no await between check and reservation lock).
   */
  tryAdmitRoom(roomId: string, worldId: string): RoomAdmissionDecision {
    this.pruneExpiredUnattachedReservations();
    const snapshot = this.monitor.sample();

    if (!snapshot.telemetryVerified || snapshot.cgroupLimitBytes === null) {
      return {
        admitted: false,
        statusCode: 503,
        reason: 'FRONTIER_MEMORY_TELEMETRY_UNAVAILABLE',
        detail: `Fail-closed: cgroup limit unverifiable (version=${snapshot.cgroupVersion})`,
        snapshot,
      };
    }

    if (this.shutdownInFlight) {
      return {
        admitted: false,
        statusCode: 503,
        reason: 'FRONTIER_MEMORY_PRESSURE',
        detail: 'Protective shutdown currently in flight; new Frontier admissions are blocked',
        snapshot,
      };
    }

    if (this.rooms.size >= this.maxRoomsCap) {
      return {
        admitted: false,
        statusCode: 503,
        reason: 'FRONTIER_MAX_ROOMS_REACHED',
        detail: `Active Frontier rooms (${this.rooms.size}) reached cap (${this.maxRoomsCap})`,
        snapshot,
      };
    }

    if (snapshot.pressureState !== 'OK') {
      return {
        admitted: false,
        statusCode: 503,
        reason: 'FRONTIER_MEMORY_PRESSURE',
        detail: `Container pressure state is ${snapshot.pressureState} (${snapshot.totalAccountedMiB.toFixed(1)} MiB / ${(snapshot.limitMiB ?? 0).toFixed(1)} MiB)`,
        snapshot,
      };
    }

    const safetyReserveBytes = Math.max(
      this.minSafetyReserveBytes,
      Math.floor(snapshot.cgroupLimitBytes * this.safetyReserveFraction)
    );
    const activeUncommittedBytes = this.computeActiveUncommittedBytes();
    const availableBudgetBytes =
      snapshot.cgroupLimitBytes -
      snapshot.totalAccountedBytes -
      safetyReserveBytes -
      activeUncommittedBytes;

    if (this.peakRoomBytes > availableBudgetBytes) {
      return {
        admitted: false,
        statusCode: 503,
        reason: 'FRONTIER_INSUFFICIENT_MEMORY_BUDGET',
        detail: `Need ${(this.peakRoomBytes / MIB_BYTES).toFixed(1)} MiB peak, available ${(availableBudgetBytes / MIB_BYTES).toFixed(1)} MiB`,
        snapshot,
      };
    }

    this.reservationCounter += 1;
    const reservationId = `res_${this.reservationCounter}_${roomId}`;
    this.rooms.set(reservationId, {
      reservationId,
      roomId,
      worldId,
      admittedAtMonoMs: this.nowMonoMs(),
      peakBudgetBytes: this.peakRoomBytes,
      hooks: null,
      shutdownFailed: false,
    });

    return {
      admitted: true,
      reservationId,
      snapshot,
      availableBudgetMiB: availableBudgetBytes / MIB_BYTES,
    };
  }

  attachRoomHooks(reservationId: string, hooks: FrontierRoomMemoryHooks): void {
    this.pruneExpiredUnattachedReservations();
    const entry = this.rooms.get(reservationId);
    if (!entry) {
      throw new Error(`Unknown or expired Frontier room reservation ${reservationId}`);
    }
    entry.hooks = hooks;
  }

  releaseRoom(reservationId: string): void {
    this.rooms.delete(reservationId);
  }

  /**
   * Periodic tick: samples container memory, notifies all Frontier rooms of pressure changes,
   * and initiates 7-step protective shutdown on EMERGENCY before Linux OOM killer fires.
   *
   * M4: Only releases a victim's reservation if `performProtectiveShutdown` resolves with
   * `flushedDirty === true && remainingDirty === 0` (or if hooks were never attached).
   * If shutdown fails or leaves dirty chunks unflushed, the reservation remains locked and
   * marked `shutdownFailed = true` so the memory slot is not unsafely re-admitted.
   */
  async evaluateAndCoordinate(): Promise<{
    snapshot: MemoryTelemetrySnapshot;
    shutdownTriggeredRoomId: string | null;
    shutdownCompletedCleanly: boolean;
  }> {
    this.pruneExpiredUnattachedReservations();
    const snapshot = this.monitor.sample();
    for (const entry of this.rooms.values()) {
      try {
        entry.hooks?.onMemoryPressureChange(snapshot.pressureState);
      } catch {
        // REV4.1-F10: A failing room listener must never block notifications or EMERGENCY shutdown
      }
    }

    let shutdownTriggeredRoomId: string | null = null;
    let shutdownCompletedCleanly = false;
    if (snapshot.pressureState === 'EMERGENCY' && !this.shutdownInFlight && this.rooms.size > 0) {
      const victim = this.selectShutdownVictim();
      if (victim) {
        this.shutdownInFlight = true;
        shutdownTriggeredRoomId = victim.roomId;
        const headroomMiB =
          snapshot.limitMiB !== null ? snapshot.limitMiB - snapshot.totalAccountedMiB : 0;
        const boundedFlushTimeoutMs = headroomMiB < 45 ? 3_000 : 8_000;
        try {
          if (!victim.hooks) {
            // Reservation never finished attaching -> safe to evict before room initializes
            this.rooms.delete(victim.reservationId);
            shutdownCompletedCleanly = true;
          } else {
            const res = await victim.hooks.performProtectiveShutdown(boundedFlushTimeoutMs);
            if (res.flushedDirty && res.remainingDirty === 0) {
              this.rooms.delete(victim.reservationId);
              shutdownCompletedCleanly = true;
            } else {
              victim.shutdownFailed = true;
            }
          }
        } catch {
          victim.shutdownFailed = true;
        } finally {
          this.shutdownInFlight = false;
        }
      }
    }

    return { snapshot, shutdownTriggeredRoomId, shutdownCompletedCleanly };
  }

  /**
   * Global 1-at-a-time WAL serialization semaphore to cap concurrent gzip/ArrayBuffer spikes.
   */
  async withWalSerializationSlot<T>(fn: () => Promise<T>): Promise<T> {
    if (this.walSerializationBusy) {
      await new Promise<void>((resolve) => {
        this.walWaiters.push(resolve);
      });
    }
    this.walSerializationBusy = true;
    try {
      return await fn();
    } finally {
      const next = this.walWaiters.shift();
      if (next) {
        next();
      } else {
        this.walSerializationBusy = false;
      }
    }
  }

  private computeActiveUncommittedBytes(): number {
    let total = 0;
    for (const entry of this.rooms.values()) {
      const resident = entry.hooks ? entry.hooks.getEstimatedResidentBytes() : 0;
      total += Math.max(0, entry.peakBudgetBytes - resident);
    }
    return total;
  }

  private selectShutdownVictim(): TrackedRoomEntry | null {
    let best: TrackedRoomEntry | null = null;
    let bestScore = -1;
    for (const entry of this.rooms.values()) {
      if (entry.shutdownFailed) continue;
      const bytes = entry.hooks ? entry.hooks.getEstimatedResidentBytes() : entry.peakBudgetBytes;
      if (bytes > bestScore) {
        bestScore = bytes;
        best = entry;
      }
    }
    return best;
  }
}
