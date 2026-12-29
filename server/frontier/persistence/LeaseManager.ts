import {
  FrontierPaths,
  LEASE_PROFILES,
  LeaseAcquisitionDeniedError,
  LeaseLostError,
  SystemMonotonicClock,
  TransactionTimeoutError,
  WorldQuarantinedError,
  type ActiveLeaseHandle,
  type FrontierWorldHeader,
  type FrontierWorldState,
  type IFirestoreDatabase,
  type LeaseProfileMode,
  type MonotonicClock,
  type WorldPreset,
} from '../types.ts';
import { FrontierTransactionRunner } from './FrontierTransactionRunner.ts';
import { assertSafeFrontierId } from './WalStorageClient.ts';

const NS_PER_MS = 1_000_000n;

class FrontierLeaseHandleImpl implements ActiveLeaseHandle {
  public readonly worldId: string;
  public readonly hostInstanceId: string;
  public readonly roomId: string;
  public readonly epoch: number;
  public readonly sealedEpoch: number;
  public readonly recoveryGeneration: number;
  public activeMode: LeaseProfileMode;
  public activeTtlMs: number;
  public txCommitSafetyMarginMs: number;
  public opMaxDurationMs: number;
  public localFenceDeadlineNs: bigint;
  public serverExpiresAtMs: number;
  public simulationFrozen = false;
  public lostReason: string | null = null;
  private readonly onFreeze?: (reason: string) => void;

  constructor(params: {
    worldId: string;
    hostInstanceId: string;
    roomId: string;
    epoch: number;
    sealedEpoch: number;
    recoveryGeneration: number;
    mode: LeaseProfileMode;
    localFenceDeadlineNs: bigint;
    serverExpiresAtMs: number;
    onFreeze?: (reason: string) => void;
  }) {
    const profile = LEASE_PROFILES[params.mode];
    this.worldId = params.worldId;
    this.hostInstanceId = params.hostInstanceId;
    this.roomId = params.roomId;
    this.epoch = params.epoch;
    this.sealedEpoch = params.sealedEpoch;
    this.recoveryGeneration = params.recoveryGeneration;
    this.activeMode = params.mode;
    this.activeTtlMs = profile.leaseTtlMs;
    this.txCommitSafetyMarginMs = profile.txCommitSafetyMarginMs;
    this.opMaxDurationMs = profile.opMaxDurationMs;
    this.localFenceDeadlineNs = params.localFenceDeadlineNs;
    this.serverExpiresAtMs = params.serverExpiresAtMs;
    this.onFreeze = params.onFreeze;
  }

  markLostAndFreeze(reason: string): void {
    if (!this.simulationFrozen) {
      this.simulationFrozen = true;
      this.lostReason = reason;
      this.onFreeze?.(reason);
    }
  }

  isLost(): boolean {
    return this.simulationFrozen;
  }
}

export interface AcquireLeaseOptions {
  worldId: string;
  hostInstanceId: string;
  roomId: string;
  mode?: LeaseProfileMode;
  createIfMissingPreset?: WorldPreset;
  /** Optional bounded timeout override; always capped at <= profile.opMaxDurationMs. */
  acquireTimeoutMs?: number;
  onFreeze?: (reason: string) => void;
}

/**
 * LeaseManager (Rev2.8 + Rev2.9 + Mandatory Lease Precaution).
 *
 * - Never uses Date.now() to decide lease validity.
 * - Uses `worldSnap.readTime.toMillis()` as conservative lower bound for server expiration.
 * - Computes `localFenceDeadlineNs` from `tRpcStartNs` (BEFORE sending the acquire/renew RPC),
 *   absorbing network round-trip latency into the safety margin.
 * - Dynamic NORMAL <-> THROTTLE transition ONLY extends `localFenceDeadlineNs` AFTER the
 *   renewal transaction commits on Firestore. If Firestore fails, old shorter deadline remains active.
 */
export class LeaseManager {
  private readonly db: IFirestoreDatabase;
  private readonly txRunner: FrontierTransactionRunner;
  private readonly clock: MonotonicClock;

  constructor(
    db: IFirestoreDatabase,
    txRunner: FrontierTransactionRunner,
    clock: MonotonicClock = SystemMonotonicClock
  ) {
    this.db = db;
    this.txRunner = txRunner;
    this.clock = clock;
  }

  async acquireWorldLease(options: AcquireLeaseOptions): Promise<ActiveLeaseHandle> {
    assertSafeFrontierId('worldId', options.worldId);
    const mode: LeaseProfileMode = options.mode ?? 'NORMAL';
    const profile = LEASE_PROFILES[mode];
    const effectiveTimeoutMs =
      options.acquireTimeoutMs !== undefined && options.acquireTimeoutMs > 0
        ? Math.min(options.acquireTimeoutMs, profile.opMaxDurationMs)
        : profile.opMaxDurationMs;
    const tRpcStartNs = this.clock.nowNs();

    let acquired: {
      epoch: number;
      sealedEpoch: number;
      recoveryGeneration: number;
      serverExpiresAtMs: number;
    };
    try {
      acquired = await this.db.runSingleAttemptTransaction(
        async (tx) => {
          const worldPath = FrontierPaths.worldHeader(options.worldId);
          const snap = await tx.get<FrontierWorldHeader>(worldPath);
          const serverReadMs = snap.readTime.toMillis();

      if (!snap.exists) {
        if (!options.createIfMissingPreset) {
          throw new LeaseAcquisitionDeniedError(`World ${options.worldId} does not exist`);
        }
        const initialExpiresAtMs = serverReadMs + profile.leaseTtlMs;
        const header: FrontierWorldHeader = {
          worldId: options.worldId,
          preset: options.createIfMissingPreset,
          worldState: 'RECOVERING',
          leaseEpoch: 1,
          sealedEpoch: 0,
          readyAtEpoch: 0,
          minAcceptableWalEpoch: 1,
          recoveryGeneration: 1,
          hostInstanceId: options.hostInstanceId,
          roomId: options.roomId,
          leaseExpiresAtServerMs: initialExpiresAtMs,
          leaseReleased: false,
          activeLeaseTtlMs: profile.leaseTtlMs,
          leaseMode: mode,
          worldRevision: 0,
          idempotencyFloorRevision: 0,
          pendingWalCount: 0,
          lastWalSequence: 0,
          activeManifestId: null,
          lastCommitOpId: null,
          quarantineReason: null,
        };
        tx.create(worldPath, header as unknown as Record<string, unknown>);
        return {
          epoch: 1,
          sealedEpoch: 0,
          recoveryGeneration: 1,
          serverExpiresAtMs: initialExpiresAtMs,
        };
      }

      const current = snap.data();
      if (!current) {
        throw new LeaseAcquisitionDeniedError(`World ${options.worldId} header unreadable`);
      }
      if (current.worldState === 'QUARANTINED') {
        throw new WorldQuarantinedError(options.worldId, current.quarantineReason ?? 'WORLD_QUARANTINED');
      }

      // Lease is still held unless explicitly released OR server readTime has passed expiration.
      const leaseStillActive =
        !current.leaseReleased && serverReadMs < current.leaseExpiresAtServerMs;
      if (leaseStillActive) {
        throw new LeaseAcquisitionDeniedError(
          `World ${options.worldId} lease epoch ${current.leaseEpoch} held by ${current.hostInstanceId} until ${current.leaseExpiresAtServerMs} (serverRead=${serverReadMs})`
        );
      }

      const nextEpoch = current.leaseEpoch + 1;
      const sealedEpoch = current.leaseEpoch;
      const nextRecoveryGen = current.recoveryGeneration + 1;
      const nextState: FrontierWorldState =
        current.worldState === 'REPLAYING_MULTIPART' ? 'REPLAYING_MULTIPART' : 'RECOVERING';
      const nextExpiresAtMs = serverReadMs + profile.leaseTtlMs;

      tx.update(worldPath, {
        worldState: nextState,
        leaseEpoch: nextEpoch,
        sealedEpoch,
        recoveryGeneration: nextRecoveryGen,
        hostInstanceId: options.hostInstanceId,
        roomId: options.roomId,
        leaseExpiresAtServerMs: nextExpiresAtMs,
        leaseReleased: false,
        activeLeaseTtlMs: profile.leaseTtlMs,
        leaseMode: mode,
      });

          return {
            epoch: nextEpoch,
            sealedEpoch,
            recoveryGeneration: nextRecoveryGen,
            serverExpiresAtMs: nextExpiresAtMs,
          };
        },
        { timeoutMs: effectiveTimeoutMs }
      );
    } catch (err) {
      // N2: A timeout during acquireWorldLease is NEVER treated as a confirmed acquisition.
      if (err instanceof TransactionTimeoutError) {
        options.onFreeze?.('ACQUIRE_RPC_TIMEOUT');
      }
      throw err;
    }

    const localFenceDeadlineNs = tRpcStartNs + BigInt(profile.localSelfFenceMs) * NS_PER_MS;

    // M1: Never return an already-expired lease handle if acquire RPC stalled past localSelfFenceMs
    if (this.clock.nowNs() >= localFenceDeadlineNs) {
      options.onFreeze?.('ACQUIRE_RPC_EXCEEDED_LOCAL_FENCE');
      throw new LeaseLostError('ACQUIRE_RPC_EXCEEDED_LOCAL_FENCE');
    }

    return new FrontierLeaseHandleImpl({
      worldId: options.worldId,
      hostInstanceId: options.hostInstanceId,
      roomId: options.roomId,
      epoch: acquired.epoch,
      sealedEpoch: acquired.sealedEpoch,
      recoveryGeneration: acquired.recoveryGeneration,
      mode,
      localFenceDeadlineNs,
      serverExpiresAtMs: acquired.serverExpiresAtMs,
      onFreeze: options.onFreeze,
    });
  }

  /**
   * Renews lease and optionally transitions between NORMAL (90s/25s) and THROTTLE (120s/40s).
   * CRITICAL: Local monotonic deadline is ONLY updated AFTER Firestore confirms the commit
   * AND only if the lease was NOT lost/frozen and the new deadline is still in the future (M1).
   */
  async renewWorldLease(
    lease: ActiveLeaseHandle,
    targetMode: LeaseProfileMode = lease.activeMode,
    allowedStates: readonly FrontierWorldState[] = ['RECOVERING', 'REPLAYING_MULTIPART', 'READY']
  ): Promise<void> {
    if (lease.isLost()) {
      throw new LeaseLostError(lease.lostReason ?? 'LEASE_ALREADY_LOST');
    }

    const targetProfile = LEASE_PROFILES[targetMode];
    const tRpcStartNs = this.clock.nowNs();

    const outcome = await this.txRunner.runProtectedTx(
      lease,
      {
        allowedWorldStates: allowedStates,
        requireRecoveryGen: false,
      },
      {
        readAndValidate: async (_tx, worldSnap) => {
          return { serverReadMs: worldSnap.readTime.toMillis() };
        },
        stageWrites: (tx, ctx) => {
          const nextExpiresAtMs = ctx.serverReadMs + targetProfile.leaseTtlMs;
          tx.update(FrontierPaths.worldHeader(lease.worldId), {
            leaseExpiresAtServerMs: nextExpiresAtMs,
            activeLeaseTtlMs: targetProfile.leaseTtlMs,
            leaseMode: targetMode,
          });
          return { nextExpiresAtMs };
        },
      }
    );

    // M1: If local fence expired during the renew commit, NEVER silently extend the lost lease
    if (lease.isLost()) {
      throw new LeaseLostError(lease.lostReason ?? 'LEASE_LOST_DURING_RENEWAL');
    }

    if (outcome.status === 'COMMITTED') {
      const nextLocalFenceDeadlineNs =
        tRpcStartNs + BigInt(targetProfile.localSelfFenceMs) * NS_PER_MS;
      if (this.clock.nowNs() >= nextLocalFenceDeadlineNs) {
        lease.markLostAndFreeze('RENEW_RPC_EXCEEDED_NEW_LOCAL_FENCE');
        throw new LeaseLostError('RENEW_RPC_EXCEEDED_NEW_LOCAL_FENCE');
      }

      // Only update local deadline AFTER Firestore commit confirmation & monotonic validity check
      lease.activeMode = targetMode;
      lease.activeTtlMs = targetProfile.leaseTtlMs;
      lease.txCommitSafetyMarginMs = targetProfile.txCommitSafetyMarginMs;
      lease.opMaxDurationMs = targetProfile.opMaxDurationMs;
      lease.serverExpiresAtMs = outcome.result.nextExpiresAtMs;
      lease.localFenceDeadlineNs = nextLocalFenceDeadlineNs;
    }
  }

  /**
   * Cleanly releases lease on graceful shutdown (SIGTERM / protective memory shutdown).
   */
  async releaseWorldLease(
    lease: ActiveLeaseHandle,
    allowedStates: readonly FrontierWorldState[] = ['RECOVERING', 'REPLAYING_MULTIPART', 'READY']
  ): Promise<void> {
    if (lease.isLost()) return;
    try {
      await this.txRunner.runProtectedTx(
        lease,
        {
          allowedWorldStates: allowedStates,
          requireRecoveryGen: false,
        },
        {
          readAndValidate: async (_tx, worldSnap) => ({
            serverReadMs: worldSnap.readTime.toMillis(),
          }),
          stageWrites: (tx, ctx) => {
            tx.update(FrontierPaths.worldHeader(lease.worldId), {
              leaseReleased: true,
              leaseExpiresAtServerMs: ctx.serverReadMs,
            });
            return true;
          },
        }
      );
    } finally {
      lease.markLostAndFreeze('LEASE_RELEASED_GRACEFULLY');
    }
  }

  isLocalSelfFenceHealthy(lease: ActiveLeaseHandle, requiredHeadroomMs = 0): boolean {
    if (lease.isLost()) return false;
    const nowNs = this.clock.nowNs();
    return nowNs + BigInt(requiredHeadroomMs) * NS_PER_MS < lease.localFenceDeadlineNs;
  }
}
