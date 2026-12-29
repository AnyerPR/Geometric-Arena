import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { S3Client } from '@aws-sdk/client-s3';
import type { Firestore } from 'firebase-admin/firestore';
import {
  ContainerMemoryMonitor,
  ExternalIoInsideTxError,
  FRONTIER_WORLD_CONSTANTS,
  FatalNoProgressError,
  FirebaseAdminFrontierAdapter,
  FrontierChunkManager,
  FrontierCoopReadinessGuard,
  FrontierLedger,
  FrontierPaths,
  FrontierRoomAdmissionController,
  FrontierTransactionRunner,
  InMemoryWalStorageClient,
  LeaseAcquisitionDeniedError,
  LeaseLostError,
  LeaseManager,
  MIB_BYTES,
  MB_BYTES,
  MultipartRecoveryService,
  QuotaExhaustedFastFailError,
  RecoveryBarrierService,
  S3WalStorageClient,
  TransactionTimeoutError,
  WalIntentQueue,
  WalKeyBuilder,
  WalLedgerReconciler,
  WalPayloadValidationError,
  WalTransientError,
  WorldQuarantinedError,
  assertSafeFrontierId,
  buildS3CopySource,
  chunkKey,
  computeCanonicalManifestSha256,
  computeSha256Hex,
  encodeGzipJson,
  resolveCgroupCandidateDirs,
  worldPxToChunkCoord,
  type ActiveManifestDoc,
  type AppliedOpRecord,
  type FileSystemReader,
  type FrontierPartPayload,
  type FrontierWorldHeader,
  type MonotonicClock,
  type ProcessMemoryProvider,
  type WalIntentRecord,
} from '../server/frontier/index.ts';
import { InMemoryFirestoreEmulator } from './frontier/InMemoryFirestoreEmulator.ts';

class VirtualClock implements MonotonicClock {
  private ns: bigint;
  private wallMs: number;
  public sleepHook?: (ms: number) => void;

  constructor(initialWallMs = 1_700_000_000_000) {
    this.wallMs = initialWallMs;
    this.ns = 10_000_000_000_000n;
  }

  nowNs(): bigint {
    return this.ns;
  }

  nowWallMs(): number {
    return this.wallMs;
  }

  advanceMs(deltaMs: number): void {
    this.wallMs += deltaMs;
    this.ns += BigInt(deltaMs) * 1_000_000n;
  }

  /** Simulates NTP/system wall-clock jump WITHOUT advancing monotonic hrtime. */
  jumpWallClockOnlyMs(deltaMs: number): void {
    this.wallMs += deltaMs;
  }

  async sleepMs(ms: number): Promise<void> {
    this.advanceMs(ms);
    this.sleepHook?.(ms);
  }
}

interface TestResult {
  readonly id: string;
  readonly name: string;
  readonly category: 'UNIT' | 'EMULATED';
  readonly passed: boolean;
  readonly durationMs: number;
  readonly error?: string;
}

const results: TestResult[] = [];

async function runTest(
  id: string,
  name: string,
  category: 'UNIT' | 'EMULATED',
  fn: () => Promise<void> | void
): Promise<void> {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ id, name, category, passed: true, durationMs: Date.now() - t0 });
    console.log(`  [PASS] ${id} (${category}) — ${name}`);
  } catch (err) {
    const msg = err instanceof Error ? err.stack ?? err.message : String(err);
    results.push({ id, name, category, passed: false, durationMs: Date.now() - t0, error: msg });
    console.error(`  [FAIL] ${id} (${category}) — ${name}\n${msg}`);
  }
}

function makePartPayload(
  worldId: string,
  manifestId: string,
  partIndex: number,
  partCount: number,
  leaseEpoch: number,
  baseWorldRevision: number
): FrontierPartPayload {
  return {
    commitOpId: FrontierPaths.multipartPartOpId(manifestId, partIndex),
    manifestId,
    partIndex,
    partCount,
    worldId,
    leaseEpoch,
    baseWorldRevision: baseWorldRevision + partIndex,
    spillMode: 'INTENT_BACKED',
    sectorMutations: [
      {
        sectorKey: `sec_${partIndex}_0`,
        data: { partIndex, rev: baseWorldRevision + partIndex + 1, ore: 100 * (partIndex + 1) },
      },
    ],
    playerMutations: [],
  };
}

function createFakeCgroupFs(files: Record<string, string>): FileSystemReader {
  return {
    readText(path: string): string | null {
      return Object.prototype.hasOwnProperty.call(files, path) ? files[path] : null;
    },
  };
}

function createFakeProcMem(overrides: Partial<NodeJS.MemoryUsage> = {}): ProcessMemoryProvider {
  return {
    memoryUsage: () => ({
      rss: overrides.rss ?? 160 * MIB_BYTES,
      heapTotal: overrides.heapTotal ?? 100 * MIB_BYTES,
      heapUsed: overrides.heapUsed ?? 80 * MIB_BYTES,
      external: overrides.external ?? 12 * MIB_BYTES,
      arrayBuffers: overrides.arrayBuffers ?? 4 * MIB_BYTES,
    }),
    heapSizeLimit: () => 320 * MIB_BYTES,
  };
}

async function main(): Promise<void> {
  console.log('\n=== GEOMETRIC ARENA: FRONTIER — PHASE 1 VERIFICATION SUITE ===\n');

  // --------------------------------------------------------------------------
  // T01: ContainerMemoryMonitor (cgroup v2, v1, partial, fail-closed, MiB vs MB, OOM events)
  // --------------------------------------------------------------------------
  await runTest(
    'T01',
    'ContainerMemoryMonitor: cgroup v2 memory.current primary, OOM events, v1 fallback, partial -5%, fail-closed, MiB vs MB',
    'UNIT',
    () => {
      assert.equal(MIB_BYTES, 1_048_576);
      assert.equal(MB_BYTES, 1_000_000);
      assert.ok(Math.abs((512 * MB_BYTES) / MIB_BYTES - 488.28125) < 0.001);

      const clock = new VirtualClock();
      const files: Record<string, string> = {
        '/sys/fs/cgroup/memory.max': String(512 * MIB_BYTES),
        // High memory.current (84%) with huge inactive_file (200 MiB) so workingSet looks tiny (~230 MiB)
        '/sys/fs/cgroup/memory.current': String(Math.floor(430 * MIB_BYTES)),
        '/sys/fs/cgroup/memory.stat': `anon ${200 * MIB_BYTES}\nfile ${230 * MIB_BYTES}\ninactive_file ${200 * MIB_BYTES}`,
        '/sys/fs/cgroup/memory.events': 'low 0\nhigh 0\nmax 0\noom 0\noom_kill 0',
      };
      const monV2 = new ContainerMemoryMonitor({
        fsReader: createFakeCgroupFs(files),
        procMem: createFakeProcMem({ rss: 210 * MIB_BYTES }),
        clock,
        isProduction: true,
      });

      const s1 = monV2.sample();
      assert.equal(s1.cgroupVersion, 'v2');
      assert.equal(s1.telemetryVerified, true);
      // MUST NOT be fooled by low workingSet (~230 MiB): memory.current is 430/512 = 83.98% -> CRITICAL!
      assert.ok(s1.workingSetMiB < 250);
      assert.equal(s1.pressureState, 'CRITICAL');

      // Trigger OOM event -> immediate EMERGENCY
      files['/sys/fs/cgroup/memory.events'] = 'low 0\nhigh 1\nmax 1\noom 1\noom_kill 0';
      const s2 = monV2.sample();
      assert.equal(s2.deltaEvents.oom, 1);
      assert.equal(s2.pressureState, 'EMERGENCY');

      // cgroup v1 fallback + failcnt
      const v1Files: Record<string, string> = {
        '/sys/fs/cgroup/memory/memory.limit_in_bytes': String(512 * MIB_BYTES),
        '/sys/fs/cgroup/memory/memory.usage_in_bytes': String(260 * MIB_BYTES),
        '/sys/fs/cgroup/memory/memory.stat': `total_inactive_file ${20 * MIB_BYTES}`,
        '/sys/fs/cgroup/memory/memory.failcnt': '0',
      };
      const monV1 = new ContainerMemoryMonitor({
        fsReader: createFakeCgroupFs(v1Files),
        procMem: createFakeProcMem(),
        clock,
        isProduction: true,
      });
      assert.equal(monV1.sample().pressureState, 'OK');
      v1Files['/sys/fs/cgroup/memory/memory.failcnt'] = '2';
      const v1Crit = monV1.sample();
      assert.equal(v1Crit.cgroupVersion, 'v1');
      assert.equal(v1Crit.pressureState, 'CRITICAL');

      // Level 2 partial (no memory.events -> -5% penalty: 62% >= 60% triggers WARNING)
      const partialFiles: Record<string, string> = {
        '/sys/fs/cgroup/memory.max': String(512 * MIB_BYTES),
        '/sys/fs/cgroup/memory.current': String(Math.floor(0.62 * 512 * MIB_BYTES)),
      };
      const monPartial = new ContainerMemoryMonitor({
        fsReader: createFakeCgroupFs(partialFiles),
        procMem: createFakeProcMem(),
        clock,
        isProduction: true,
      });
      const sp = monPartial.sample();
      assert.equal(sp.cgroupVersion, 'partial_v2');
      assert.equal(sp.eventsAvailable, false);
      assert.equal(sp.pressureState, 'WARNING');

      // Level 3 unavailable cgroup in production -> FAIL-CLOSED
      const monFailClosed = new ContainerMemoryMonitor({
        fsReader: createFakeCgroupFs({ '/sys/fs/cgroup/memory.max': 'max' }),
        procMem: createFakeProcMem(),
        clock,
        isProduction: true,
      });
      const sf = monFailClosed.sample();
      assert.equal(sf.telemetryVerified, false);
      assert.equal(sf.pressureState, 'WARNING');
    }
  );

  // --------------------------------------------------------------------------
  // T02: FrontierRoomAdmissionController (fail-closed, 512 MiB cap=1, zero double-count, 7-step shutdown, WAL semaphore)
  // --------------------------------------------------------------------------
  await runTest(
    'T02',
    'FrontierRoomAdmissionController: cap=1 on 512 MiB, zero double-counting, protective 7-step shutdown, WAL semaphore',
    'UNIT',
    async () => {
      const clock = new VirtualClock();
      // Fail-closed check when cgroup unreadable
      const badMon = new ContainerMemoryMonitor({
        fsReader: createFakeCgroupFs({}),
        procMem: createFakeProcMem(),
        clock,
        isProduction: true,
      });
      const badCtrl = new FrontierRoomAdmissionController(badMon);
      const failDec = badCtrl.tryAdmitRoom('room_fail', 'w_fail');
      assert.equal(failDec.admitted, false);
      if (!failDec.admitted) {
        assert.equal(failDec.statusCode, 503);
        assert.equal(failDec.reason, 'FRONTIER_MEMORY_TELEMETRY_UNAVAILABLE');
      }

      // Healthy 512 MiB container with conservative initial cap = 1
      const files: Record<string, string> = {
        '/sys/fs/cgroup/memory.max': String(512 * MIB_BYTES),
        '/sys/fs/cgroup/memory.current': String(220 * MIB_BYTES),
        '/sys/fs/cgroup/memory.stat': `inactive_file ${10 * MIB_BYTES}`,
        '/sys/fs/cgroup/memory.events': 'high 0\nmax 0\noom 0\noom_kill 0',
      };
      const mon = new ContainerMemoryMonitor({
        fsReader: createFakeCgroupFs(files),
        procMem: createFakeProcMem({ rss: 210 * MIB_BYTES }),
        clock,
        isProduction: true,
      });
      const ctrl = new FrontierRoomAdmissionController(mon); // default maxRoomsCap = 1

      const d1 = ctrl.tryAdmitRoom('room_1', 'world_1');
      assert.equal(d1.admitted, true);
      // Concurrent 2nd request rejected by initial cap=1
      const d2 = ctrl.tryAdmitRoom('room_2', 'world_2');
      assert.equal(d2.admitted, false);
      if (!d2.admitted) assert.equal(d2.reason, 'FRONTIER_MAX_ROOMS_REACHED');

      let shutdownCalled = false;
      let lastPressure = 'OK';
      if (d1.admitted) {
        ctrl.attachRoomHooks(d1.reservationId, {
          roomId: 'room_1',
          worldId: 'world_1',
          getLoadedChunkCount: () => 80,
          getDirtyChunkCount: () => 12,
          getEstimatedResidentBytes: () => 40 * MIB_BYTES,
          onMemoryPressureChange: (st) => {
            lastPressure = st;
          },
          performProtectiveShutdown: async (timeoutMs) => {
            assert.ok(timeoutMs === 3_000 || timeoutMs === 8_000);
            shutdownCalled = true;
            return { flushedDirty: true, remainingDirty: 0 };
          },
        });
      }

      // Trigger OOM event -> coordinates 7-step protective shutdown & frees reservation
      files['/sys/fs/cgroup/memory.current'] = String(460 * MIB_BYTES);
      files['/sys/fs/cgroup/memory.events'] = 'high 1\nmax 1\noom 1\noom_kill 0';
      const evalRes = await ctrl.evaluateAndCoordinate();
      assert.equal(lastPressure, 'EMERGENCY');
      assert.equal(shutdownCalled, true);
      assert.equal(evalRes.shutdownTriggeredRoomId, 'room_1');
      assert.equal(ctrl.getActiveRoomCount(), 0);

      // Verify 1-at-a-time WAL serialization semaphore
      let activeConcurrent = 0;
      let maxConcurrent = 0;
      await Promise.all(
        [1, 2, 3].map(() =>
          ctrl.withWalSerializationSlot(async () => {
            activeConcurrent += 1;
            maxConcurrent = Math.max(maxConcurrent, activeConcurrent);
            await new Promise((r) => setTimeout(r, 5));
            activeConcurrent -= 1;
          })
        )
      );
      assert.equal(maxConcurrent, 1);
    }
  );

  // --------------------------------------------------------------------------
  // T03: Multipart with lagged nextPartIndex (ledger exists -> atomic pointer repair, NO infinite loop!)
  // --------------------------------------------------------------------------
  await runTest(
    'T03',
    'MultipartRecovery: ledger exists with lagged nextPartIndex -> 5-proof atomic repair (0 loops, 0 duplicates)',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const wal = new InMemoryWalStorageClient(() => clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);
      const multipart = new MultipartRecoveryService(db, txRunner, wal, clock);

      const lease = await leaseMgr.acquireWorldLease({
        worldId: 'w_mp_repair',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });

      const parts = [0, 1, 2].map((i) => makePartPayload('w_mp_repair', 'mf_rep', i, 3, lease.epoch, 0));
      const { manifestWalKey, manifest } = await multipart.uploadMultipartManifest({
        worldId: 'w_mp_repair',
        manifestId: 'mf_rep',
        leaseEpoch: lease.epoch,
        baseWorldRevision: 0,
        spillMode: 'INTENT_BACKED',
        parts,
      });

      // Seed part 0 already applied in ledger AND worldRevision=1, BUT nextPartIndex lagged at 0!
      const p0OpId = FrontierPaths.multipartPartOpId('mf_rep', 0);
      db.seedDoc(
        FrontierPaths.appliedOp('w_mp_repair', p0OpId),
        FrontierLedger.buildRecord({
          commitOpId: p0OpId,
          manifestId: 'mf_rep',
          partIndex: 0,
          partCount: 3,
          payloadSha256: manifest.parts[0].sha256,
          worldRevisionBefore: 0,
          worldRevisionAfter: 1,
          leaseEpoch: lease.epoch,
          source: 'MULTIPART_PART',
          appliedAtReadTimeMs: db.getServerNowMs(),
          walKey: manifest.parts[0].key,
        }) as unknown as Record<string, unknown>
      );
      await db.updateDoc(FrontierPaths.worldHeader('w_mp_repair'), {
        worldRevision: 1,
        worldState: 'REPLAYING_MULTIPART',
        activeManifestId: 'mf_rep',
      });
      const laggedCtrl: ActiveManifestDoc = {
        activeManifestId: 'mf_rep',
        manifestWalKey,
        manifestSha256: manifest.manifestSha256,
        manifestState: 'IN_PROGRESS',
        partCount: 3,
        baseWorldRevision: 0,
        expectedWorldRevision: 3,
        nextPartIndex: 0, // LAGGED POINTER!
        lastAppliedPartIndex: null,
        startedAtReadTimeMs: db.getServerNowMs(),
        completedAtMs: null,
      };
      db.seedDoc(
        FrontierPaths.activeManifest('w_mp_repair'),
        laggedCtrl as unknown as Record<string, unknown>
      );

      const res = await multipart.applyMultipartManifest('w_mp_repair', manifestWalKey, lease);
      assert.equal(res.finalized, true);
      assert.equal(res.expectedWorldRevision, 3);

      const header = db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_mp_repair'))!;
      assert.equal(header.worldRevision, 3);
      assert.equal(header.worldState, 'RECOVERING'); // finalize ALWAYS leaves RECOVERING
      assert.equal(header.activeManifestId, null);
      // Part 0 was repaired without re-applying mutations; parts 1 and 2 were applied!
      assert.equal(db.getRawDoc(FrontierPaths.sector('w_mp_repair', 'sec_0_0')), undefined);
      assert.deepEqual(db.getRawDoc(FrontierPaths.sector('w_mp_repair', 'sec_1_0')), {
        partIndex: 1,
        rev: 2,
        ore: 200,
      });
      assert.deepEqual(db.getRawDoc(FrontierPaths.sector('w_mp_repair', 'sec_2_0')), {
        partIndex: 2,
        rev: 3,
        ore: 300,
      });
    }
  );

  // --------------------------------------------------------------------------
  // T04: Multipart corrupt ledger hash & out-of-order future part -> QUARANTINED (never skips!)
  // --------------------------------------------------------------------------
  await runTest(
    'T04',
    'MultipartRecovery: corrupt ledger SHA-256 or out-of-order future part -> QUARANTINED and rejects retries',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const wal = new InMemoryWalStorageClient(() => clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);
      const multipart = new MultipartRecoveryService(db, txRunner, wal, clock);

      const lease = await leaseMgr.acquireWorldLease({
        worldId: 'w_mp_corrupt',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      const parts = [0, 1, 2].map((i) => makePartPayload('w_mp_corrupt', 'mf_bad', i, 3, lease.epoch, 0));
      const { manifestWalKey, manifest } = await multipart.uploadMultipartManifest({
        worldId: 'w_mp_corrupt',
        manifestId: 'mf_bad',
        leaseEpoch: lease.epoch,
        baseWorldRevision: 0,
        spillMode: 'INTENT_BACKED',
        parts,
      });

      // Seed future part 1 WITHOUT part 0 (forbidden sequence jump!)
      const p1OpId = FrontierPaths.multipartPartOpId('mf_bad', 1);
      db.seedDoc(
        FrontierPaths.appliedOp('w_mp_corrupt', p1OpId),
        FrontierLedger.buildRecord({
          commitOpId: p1OpId,
          manifestId: 'mf_bad',
          partIndex: 1,
          partCount: 3,
          payloadSha256: manifest.parts[1].sha256,
          worldRevisionBefore: 1,
          worldRevisionAfter: 2,
          leaseEpoch: lease.epoch,
          source: 'MULTIPART_PART',
          appliedAtReadTimeMs: db.getServerNowMs(),
          walKey: manifest.parts[1].key,
        }) as unknown as Record<string, unknown>
      );

      await assert.rejects(
        () => multipart.applyMultipartManifest('w_mp_corrupt', manifestWalKey, lease),
        WorldQuarantinedError
      );

      const header = db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_mp_corrupt'))!;
      assert.equal(header.worldState, 'QUARANTINED');
      const ctrl = db.getRawDoc<ActiveManifestDoc>(FrontierPaths.activeManifest('w_mp_corrupt'))!;
      assert.equal(ctrl.manifestState, 'QUARANTINED');

      // Re-attempting MUST reject immediately
      await assert.rejects(
        () => multipart.resumeInterruptedManifestIfAny('w_mp_corrupt', lease),
        WorldQuarantinedError
      );
    }
  );

  // --------------------------------------------------------------------------
  // T05: Multipart interrupted at every stage + Rev2.9 LoadedPartBundle stale index reload!
  // --------------------------------------------------------------------------
  await runTest(
    'T05',
    'MultipartRecovery: interrupted after parts 0/1/N-1 + Rev2.9 LoadedPartBundle stale preloaded index race',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const wal = new InMemoryWalStorageClient(() => clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);
      const multipart = new MultipartRecoveryService(db, txRunner, wal, clock);

      const leaseA = await leaseMgr.acquireWorldLease({
        worldId: 'w_mp_crash',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      const parts = [0, 1, 2].map((i) => makePartPayload('w_mp_crash', 'mf_crash', i, 3, leaseA.epoch, 0));
      const { manifestWalKey, manifest } = await multipart.uploadMultipartManifest({
        worldId: 'w_mp_crash',
        manifestId: 'mf_crash',
        leaseEpoch: leaseA.epoch,
        baseWorldRevision: 0,
        spillMode: 'INTENT_BACKED',
        parts,
      });

      // Crash right after part 0 commits
      await assert.rejects(
        () =>
          multipart.applyMultipartManifest('w_mp_crash', manifestWalKey, leaseA, {
            onAfterPartCommitted: (idx) => {
              if (idx === 0) throw new Error('SIMULATED_CRASH_AFTER_PART_0');
            },
          }),
        /SIMULATED_CRASH_AFTER_PART_0/
      );

      // Lease A expires -> Instance B takes over and encounters REPLAYING_MULTIPART
      db.advanceServerClockMs(95_000);
      clock.advanceMs(95_000);
      const leaseB = await leaseMgr.acquireWorldLease({
        worldId: 'w_mp_crash',
        hostInstanceId: 'inst_B',
        roomId: 'room_B',
      });

      // Simulate Rev2.9 Check #2 race: AFTER B preloads part 1, active_manifest.nextPartIndex
      // changes to 2 (with part 1 already applied), so B MUST discard preloaded part 1 and reload part 2!
      let injectedStaleRace = false;
      await multipart.resumeInterruptedManifestIfAny('w_mp_crash', leaseB, {
        onBeforePartTx: async (idx) => {
          if (idx === 1 && !injectedStaleRace) {
            injectedStaleRace = true;
            // Apply part 1 out-of-band to force nextPartIndex from 1 -> 2 before tx runs
            const p1OpId = FrontierPaths.multipartPartOpId('mf_crash', 1);
            db.seedDoc(
              FrontierPaths.appliedOp('w_mp_crash', p1OpId),
              FrontierLedger.buildRecord({
                commitOpId: p1OpId,
                manifestId: 'mf_crash',
                partIndex: 1,
                partCount: 3,
                payloadSha256: manifest.parts[1].sha256,
                worldRevisionBefore: 1,
                worldRevisionAfter: 2,
                leaseEpoch: leaseB.epoch,
                source: 'MULTIPART_PART',
                appliedAtReadTimeMs: db.getServerNowMs(),
                walKey: manifest.parts[1].key,
              }) as unknown as Record<string, unknown>
            );
            await db.setDoc(FrontierPaths.sector('w_mp_crash', 'sec_1_0'), {
              partIndex: 1,
              rev: 2,
              ore: 200,
            });
            await db.updateDoc(FrontierPaths.activeManifest('w_mp_crash'), {
              nextPartIndex: 2,
              lastAppliedPartIndex: 1,
            });
            await db.updateDoc(FrontierPaths.worldHeader('w_mp_crash'), {
              worldRevision: 2,
            });
          }
        },
      });

      assert.equal(injectedStaleRace, true);
      const finalHeader = db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_mp_crash'))!;
      assert.equal(finalHeader.worldRevision, 3);
      assert.equal(finalHeader.worldState, 'RECOVERING');
      // Part 2 got PART 2's actual payload (ore=300), NOT stale part 1's payload (ore=200)!
      assert.deepEqual(db.getRawDoc(FrontierPaths.sector('w_mp_crash', 'sec_2_0')), {
        partIndex: 2,
        rev: 3,
        ore: 300,
      });
    }
  );

  // --------------------------------------------------------------------------
  // T06: Two concurrent recoverers racing on the same world
  // --------------------------------------------------------------------------
  await runTest(
    'T06',
    'LeaseManager: two concurrent recoverers racing after expiry -> strictly 1 acquires (E+1, G+1)',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);

      await leaseMgr.acquireWorldLease({
        worldId: 'w_race',
        hostInstanceId: 'inst_old',
        roomId: 'room_old',
        createIfMissingPreset: 'VAST',
      });
      db.advanceServerClockMs(100_000);
      clock.advanceMs(100_000);

      const [r1, r2] = await Promise.allSettled([
        leaseMgr.acquireWorldLease({ worldId: 'w_race', hostInstanceId: 'inst_B', roomId: 'room_B' }),
        leaseMgr.acquireWorldLease({ worldId: 'w_race', hostInstanceId: 'inst_C', roomId: 'room_C' }),
      ]);

      const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
      const rejected = [r1, r2].filter((r) => r.status === 'rejected');
      assert.equal(fulfilled.length, 1);
      assert.equal(rejected.length, 1);
      if (fulfilled[0].status === 'fulfilled') {
        assert.equal(fulfilled[0].value.epoch, 2);
        assert.equal(fulfilled[0].value.recoveryGeneration, 2);
        assert.equal(fulfilled[0].value.sealedEpoch, 1);
      }
      if (rejected[0].status === 'rejected') {
        const isDeniedOrAborted =
          rejected[0].reason instanceof LeaseAcquisitionDeniedError ||
          (rejected[0].reason as { code?: number })?.code === 10;
        assert.equal(isDeniedOrAborted, true);
      }
    }
  );

  // --------------------------------------------------------------------------
  // T07 & T08: WAL without Firestore record, late old-epoch PUT fencing & RECOVERING -> READY barrier
  // --------------------------------------------------------------------------
  await runTest(
    'T07+T08',
    'RecoveryBarrierService: EMERGENCY_QUOTA_SPILL ingest, unconfirmed UPLOAD_PENDING cancellation, late PUT fencing & atomic READY barrier',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const wal = new InMemoryWalStorageClient(() => clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);
      const intentQueue = new WalIntentQueue(db, txRunner);
      const multipart = new MultipartRecoveryService(db, txRunner, wal, clock);
      const barrier = new RecoveryBarrierService(db, txRunner, wal, intentQueue, multipart, clock);

      // Instance A acquires epoch 1 & opens READY
      const leaseA = await leaseMgr.acquireWorldLease({
        worldId: 'w_barrier',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      const openA = await barrier.completeRecoveryToReady('w_barrier', leaseA);
      assert.equal(openA.status, 'READY');

      // 1. Instance A registers an UPLOAD_PENDING intent (never marked WAL_READY -> unconfirmed!)
      const unconfirmedKey = WalKeyBuilder.singlePending('w_barrier', leaseA.epoch, 0, 'op_unconfirmed');
      const { compressed: uncBuf, sha256: uncSha } = encodeGzipJson({
        commitOpId: 'op_unconfirmed',
        manifestId: null,
        partIndex: null,
        partCount: null,
        worldId: 'w_barrier',
        leaseEpoch: leaseA.epoch,
        baseWorldRevision: 0,
        spillMode: 'INTENT_BACKED',
        sectorMutations: [{ sectorKey: 'should_not_apply', data: { bad: true } }],
        playerMutations: [],
      } satisfies FrontierPartPayload);
      await intentQueue.registerUploadPending(leaseA, {
        commitOpId: 'op_unconfirmed',
        source: 'WAL_SINGLE',
        payloadSha256: uncSha,
        walKey: unconfirmedKey,
        baseWorldRevision: 0,
      });
      await wal.putObject(unconfirmedKey, uncBuf, 'application/gzip', {
        commitOpId: 'op_unconfirmed',
        worldId: 'w_barrier',
        leaseEpoch: String(leaseA.epoch),
        baseWorldRevision: '0',
        payloadSha256: uncSha,
        spillMode: 'INTENT_BACKED',
      });

      // 2. Instance A also writes a valid EMERGENCY_QUOTA_SPILL to R2 without a Firestore wal_ops doc
      const emergencyKey = WalKeyBuilder.singlePending('w_barrier', leaseA.epoch, 0, 'op_emergency');
      const { compressed: emBuf, sha256: emSha } = encodeGzipJson({
        commitOpId: 'op_emergency',
        manifestId: null,
        partIndex: null,
        partCount: null,
        worldId: 'w_barrier',
        leaseEpoch: leaseA.epoch,
        baseWorldRevision: 0,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
        sectorMutations: [{ sectorKey: 'sec_saved', data: { rescued: true } }],
        playerMutations: [],
      } satisfies FrontierPartPayload);
      await wal.putObject(emergencyKey, emBuf, 'application/gzip', {
        commitOpId: 'op_emergency',
        worldId: 'w_barrier',
        leaseEpoch: String(leaseA.epoch),
        baseWorldRevision: '0',
        payloadSha256: emSha,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
      });

      // Instance A dies; lease expires -> Instance B takes over (epoch 2, sealedEpoch 1, recoveryGen 2)
      db.advanceServerClockMs(95_000);
      clock.advanceMs(95_000);
      const leaseB = await leaseMgr.acquireWorldLease({
        worldId: 'w_barrier',
        hostInstanceId: 'inst_B',
        roomId: 'room_B',
      });

      const resB = await barrier.completeRecoveryToReady('w_barrier', leaseB);
      assert.equal(resB.status, 'READY');
      assert.equal(resB.appliedSingleOps, 1);
      assert.equal(resB.cancelledStaleIntents, 1);
      assert.equal(resB.fencedLateObjects, 1);

      const header = db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_barrier'))!;
      assert.equal(header.worldState, 'READY');
      assert.equal(header.pendingWalCount, 0);
      assert.equal(header.worldRevision, 1);
      assert.equal(header.readyAtEpoch, 2);
      // Emergency spill rescued; unconfirmed UPLOAD_PENDING did NOT apply!
      assert.deepEqual(db.getRawDoc(FrontierPaths.sector('w_barrier', 'sec_saved')), { rescued: true });
      assert.equal(db.getRawDoc(FrontierPaths.sector('w_barrier', 'should_not_apply')), undefined);
      // Unconfirmed object moved to late_fenced/
      const fencedList = await wal.listPrefix('late_fenced/w_barrier/');
      assert.equal(fencedList.length, 1);
    }
  );

  // --------------------------------------------------------------------------
  // T09: WalLedgerReconciler (HeadObject 404/200/403, lost DELETE, parts >72h, orphan GC, 90d floor pruning)
  // --------------------------------------------------------------------------
  await runTest(
    'T09',
    'WalLedgerReconciler: HeadObject 404/200/403, lost DELETE response, parts >72h safe, orphan GC >=7d, 90d floor pruning',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const wal = new InMemoryWalStorageClient(() => clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);
      const intentQueue = new WalIntentQueue(db, txRunner);
      const multipart = new MultipartRecoveryService(db, txRunner, wal, clock);
      const barrier = new RecoveryBarrierService(db, txRunner, wal, intentQueue, multipart, clock);
      const reconciler = new WalLedgerReconciler(db, txRunner, wal, clock);

      const lease = await leaseMgr.acquireWorldLease({
        worldId: 'w_recon',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      await barrier.completeRecoveryToReady('w_recon', lease);

      // Seed 3 applied_ops with walDeletedConfirmed = false
      const keyMissing = WalKeyBuilder.singlePending('w_recon', 1, 0, 'op_missing');
      const keyPresent = WalKeyBuilder.singlePending('w_recon', 1, 1, 'op_present');
      const keyLostDel = WalKeyBuilder.singlePending('w_recon', 1, 2, 'op_lost_del');
      await wal.putObject(keyPresent, Buffer.from('a'), 'application/gzip');
      await wal.putObject(keyLostDel, Buffer.from('b'), 'application/gzip');

      const baseMs = clock.nowWallMs();
      for (const [idx, [opId, key]] of (
        [
          ['op_missing', keyMissing],
          ['op_present', keyPresent],
          ['op_lost_del', keyLostDel],
        ] as const
      ).entries()) {
        db.seedDoc(
          FrontierPaths.appliedOp('w_recon', opId),
          FrontierLedger.buildRecord({
            commitOpId: opId,
            manifestId: null,
            partIndex: null,
            partCount: null,
            payloadSha256: `sha_${idx}`,
            worldRevisionBefore: idx,
            worldRevisionAfter: idx + 1,
            leaseEpoch: 1,
            source: 'WAL_REPLAY',
            appliedAtReadTimeMs: baseMs,
            walKey: key,
          }) as unknown as Record<string, unknown>
        );
      }
      await db.updateDoc(FrontierPaths.worldHeader('w_recon'), { worldRevision: 3 });

      // Advance past 5 min cooldown and renew lease
      clock.advanceMs(6 * 60 * 1000);
      db.advanceServerClockMs(6 * 60 * 1000);
      await db.updateDoc(FrontierPaths.worldHeader('w_recon'), {
        leaseExpiresAtServerMs: db.getServerNowMs() + 90_000,
      });
      lease.localFenceDeadlineNs = clock.nowNs() + 70_000_000_000n;

      // Subcase A: 403 error -> MUST keep walDeletedConfirmed = false
      wal.failHeadWithStatus = 403;
      const errSum = await reconciler.reconcilePendingWalDeletions('w_recon', lease);
      assert.equal(errSum.skippedAccessErrors, 3);
      assert.equal(errSum.markedDeletedConfirmed, 0);
      wal.failHeadWithStatus = null;

      // Subcase B: Lost DELETE response -> object gets deleted in R2, error thrown -> stays false until next cycle
      wal.failDeleteAfterMutating = true;
      const s1 = await reconciler.reconcilePendingWalDeletions('w_recon', lease);
      assert.equal(s1.markedDeletedConfirmed, 1); // op_missing (404) confirmed!
      assert.equal(s1.skippedAccessErrors, 2); // op_present & op_lost_del hit lost DELETE
      assert.equal(
        db.getRawDoc<AppliedOpRecord>(FrontierPaths.appliedOp('w_recon', 'op_present'))!.walDeletedConfirmed,
        false
      );
      wal.failDeleteAfterMutating = false;

      // Next cycle: HeadObject sees 404 for both -> converges to true!
      const s2 = await reconciler.reconcilePendingWalDeletions('w_recon', lease);
      assert.equal(s2.markedDeletedConfirmed, 2);
      assert.equal(
        db.getRawDoc<AppliedOpRecord>(FrontierPaths.appliedOp('w_recon', 'op_lost_del'))!.walDeletedConfirmed,
        true
      );

      // Subcase C: Pending manifest >72h (4 days) MUST NOT lose its parts; orphan >=7d without manifest IS cleaned
      const activePartKey = WalKeyBuilder.manifestPart('w_recon', 'mf_pending_4d', 0);
      const activeManifestKey = WalKeyBuilder.manifestPending('w_recon', 1, 3, 'mf_pending_4d');
      const orphanPartKey = WalKeyBuilder.manifestPart('w_recon', 'mf_orphan_8d', 0);
      await wal.putObject(activePartKey, Buffer.from('part_active'), 'application/gzip');
      await wal.putObject(activeManifestKey, Buffer.from('{}'), 'application/json');
      await wal.putObject(orphanPartKey, Buffer.from('part_orphan'), 'application/gzip');
      wal.setObjectLastModified(activePartKey, clock.nowWallMs() - 10 * 86_400_000); // even 10d old, manifest exists!
      wal.setObjectLastModified(orphanPartKey, clock.nowWallMs() - 8 * 86_400_000);

      const orphanSum = await reconciler.cleanOrphanParts('w_recon', lease);
      assert.equal(orphanSum.deletedOrphanParts, 1);
      assert.equal(wal.hasRawKey(activePartKey), true); // PROTECTED!
      assert.equal(wal.hasRawKey(orphanPartKey), false); // CLEANED!

      // Remove pending manifest so floor advancement test can run
      await wal.deleteObject(activeManifestKey);

      // Subcase D: Advance >90 days -> idempotencyFloorRevision advances to 3, old applied_ops pruned,
      // and stale revision < floor is unconditionally rejected!
      clock.advanceMs(95 * 86_400_000);
      db.advanceServerClockMs(95 * 86_400_000);
      await db.updateDoc(FrontierPaths.worldHeader('w_recon'), {
        leaseExpiresAtServerMs: db.getServerNowMs() + 90_000,
      });
      lease.localFenceDeadlineNs = clock.nowNs() + 70_000_000_000n;

      const pruneRes = await reconciler.advanceFloorAndPruneLedger('w_recon', lease);
      assert.equal(pruneRes.newFloor, 3);
      assert.equal(pruneRes.prunedDocs, 3);
      assert.equal(FrontierLedger.isBelowIdempotencyFloor(1, pruneRes.newFloor), true);
      assert.equal(FrontierLedger.isBelowIdempotencyFloor(3, pruneRes.newFloor), false);
    }
  );

  // --------------------------------------------------------------------------
  // T10: FrontierChunkManager (7 disjoint partitions, HARD_CAP 104, P0∩P1, P0_DIRTY leaving, 4 simultaneous crossings, fairness, MAX_SAFE)
  // --------------------------------------------------------------------------
  await runTest(
    'T10',
    'FrontierChunkManager: 7 disjoint partitions, HARD_CAP 104, P0∩P1 overlap, P0_DIRTY leaving, 4 simultaneous crossings, MAX_SAFE',
    'UNIT',
    () => {
      const clock = new VirtualClock();
      const mgr = new FrontierChunkManager('MAX_SAFE', clock);
      assert.equal(mgr.bounds.minChunkIndex, -512);
      assert.equal(mgr.bounds.maxChunkIndex, 512);
      assert.equal(mgr.bounds.chunksPerAxis, 1025);
      assert.equal(mgr.bounds.totalExtentPx, 1_640_000);

      // Pin 9 colony chunks around (0, 0)
      const colonyCoords = [];
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) colonyCoords.push({ cx: dx, cy: dy });
      }
      mgr.setColonyP1Chunks(colonyCoords);

      // Spawn Player 0 overlapping 4 colony chunks -> ZERO double counting!
      assert.equal(mgr.addPlayer('p0', { x: 1600, y: 1600 }).allowed, true);
      const overlapSnap = mgr.getAccountingSnapshot();
      assert.equal(overlapSnap.p0Chunks, 15);
      assert.ok(overlapSnap.p1OnlyChunks < 9); // Overlapping chunks counted ONLY in P0!
      assert.equal(
        overlapSnap.B_P0_CLEAN +
          overlapSnap.B_P0_DIRTY +
          overlapSnap.B_P1_CLEAN +
          overlapSnap.B_P1_DIRTY +
          overlapSnap.B_OUT_DIRTY +
          overlapSnap.B_P2_CLEAN +
          overlapSnap.B_P3_CLEAN,
        overlapSnap.loadedChunks
      );

      // Mutate a P0 chunk -> transitions B_P0_CLEAN -> B_P0_DIRTY with 0 change in nonEvictableChunks
      const beforeMut = mgr.getAccountingSnapshot().nonEvictableChunks;
      assert.equal(mgr.markChunkDirty(chunkKey(1, 1), 'p0').accepted, true);
      assert.equal(mgr.classifyChunk(chunkKey(1, 1)), 'B_P0_DIRTY');
      assert.equal(mgr.getAccountingSnapshot().nonEvictableChunks, beforeMut);

      // Move 4 players completely far apart (60 P0 + 9 P1 = 69 pinned)
      mgr.removePlayer('p0');
      assert.equal(mgr.addPlayer('p0', { x: 40_000, y: 40_000 }).allowed, true);
      assert.equal(mgr.addPlayer('p1', { x: -40_000, y: 40_000 }).allowed, true);
      assert.equal(mgr.addPlayer('p2', { x: 40_000, y: -40_000 }).allowed, true);
      assert.equal(mgr.addPlayer('p3', { x: -40_000, y: -40_000 }).allowed, true);

      const sepSnap = mgr.getAccountingSnapshot();
      assert.equal(sepSnap.p0Chunks, 60);
      assert.equal(sepSnap.p1OnlyChunks, 9);
      assert.equal(sepSnap.pinnedChunks, 69);

      // Fill freeSlots up to 95 nonEvictable (freeSlots = 9), then trigger 4 simultaneous border crossings (4 * 3 = 12)
      let xWalk = 40_000;
      for (let step = 0; step < 8; step++) {
        // Mark left edge chunks dirty before moving east
        const cxCenter = Math.floor((xWalk + 800) / 1600);
        const cyCenter = Math.floor((40_000 + 800) / 1600);
        for (let dy = -1; dy <= 1; dy++) {
          mgr.markChunkDirty(chunkKey(cxCenter - 2, cyCenter + dy), `p${step % 4}`);
        }
        xWalk += 1600;
        clock.advanceMs(3_000); // refill buckets
        mgr.preflightChunkBorderCrossing('p0', { x: xWalk, y: 40_000 });
      }

      const preSimul = mgr.getAccountingSnapshot();
      assert.ok(preSimul.loadedChunks <= FRONTIER_WORLD_CONSTANTS.HARD_CAP_CHUNKS);
      assert.ok(preSimul.nonEvictableChunks <= FRONTIER_WORLD_CONSTANTS.HARD_CAP_CHUNKS);

      // Simultaneous crossing of all 4 players -> NEVER exceeds HARD_CAP = 104!
      clock.advanceMs(5_000);
      const simulRes = mgr.processMovementTick(
        new Map([
          ['p0', { x: xWalk + 1600, y: 40_000 }],
          ['p1', { x: -40_000 - 1600, y: 40_000 }],
          ['p2', { x: 40_000 + 1600, y: -40_000 }],
          ['p3', { x: -40_000 - 1600, y: -40_000 }],
        ])
      );
      assert.equal(simulRes.size, 4);
      const postSimul = mgr.getAccountingSnapshot();
      assert.ok(
        postSimul.loadedChunks <= 104 && postSimul.nonEvictableChunks <= 104,
        `HARD_CAP violated: loaded=${postSimul.loadedChunks}, nonEvictable=${postSimul.nonEvictableChunks}`
      );

      // Acknowledge dirty chunks and verify >=5s hysteresis recovery back to NORMAL
      mgr.acknowledgeChunksPersisted(mgr.getDirtyChunkKeysPrioritized());
      // Must NOT immediately jump down without 5s hysteresis
      clock.advanceMs(1_000);
      mgr.recomputeBackpressureState();
      // Step through hysteresis windows until NORMAL
      for (let i = 0; i < 4; i++) {
        clock.advanceMs(6_000);
        mgr.recomputeBackpressureState();
      }
      assert.equal(mgr.getAccountingSnapshot().backpressureState, 'NORMAL');
    }
  );

  // --------------------------------------------------------------------------
  // T11 + MANDATORY LEASE PRECAUTION: Transaction started before expiry with delayed commit past expiry!
  // --------------------------------------------------------------------------
  await runTest(
    'T11-PRECAUTION',
    'Lease Precaution: readTime != commitTime margin, delayed commit past expiry & dynamic NORMAL->THROTTLE failure',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);

      const leaseA = await leaseMgr.acquireWorldLease({
        worldId: 'w_lease_prec',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      await db.updateDoc(FrontierPaths.worldHeader('w_lease_prec'), { worldState: 'READY' });

      // SUBCASE 1: Server readTime is 8s before nominal expiry (INSIDE 15s txCommitSafetyMarginMs!)
      // Even though readTime < expiresAt, we CANNOT prove commit finishes safely -> MUST abort with 0 writes!
      const commitsBefore1 = db.getCommitCount();
      db.advanceServerClockMs(82_000); // 8s left on 90s TTL
      // Local clock kept artificially early to prove SERVER readTime + margin check catches it independently!
      await assert.rejects(
        () =>
          txRunner.runProtectedTx(
            leaseA,
            { allowedWorldStates: ['READY'], requireRecoveryGen: false },
            {
              readAndValidate: async () => ({}),
              stageWrites: (tx) => {
                tx.set(FrontierPaths.sector('w_lease_prec', 'unsafe_1'), { bad: true });
              },
            }
          ),
        LeaseLostError
      );
      assert.equal(db.getCommitCount(), commitsBefore1);
      assert.equal(db.getRawDoc(FrontierPaths.sector('w_lease_prec', 'unsafe_1')), undefined);

      // SUBCASE 2: Transaction starts within safe window, but stalls between read and stageWrites past local fence
      db.advanceServerClockMs(15_000);
      clock.advanceMs(97_000);
      const leaseA2 = await leaseMgr.acquireWorldLease({
        worldId: 'w_lease_prec',
        hostInstanceId: 'inst_A2',
        roomId: 'room_A2',
      });
      await db.updateDoc(FrontierPaths.worldHeader('w_lease_prec'), { worldState: 'READY' });
      const commitsBefore2 = db.getCommitCount();

      await assert.rejects(
        () =>
          txRunner.runProtectedTx(
            leaseA2,
            { allowedWorldStates: ['READY'], requireRecoveryGen: false },
            {
              readAndValidate: async () => {
                // Stall 71s inside read phase -> crosses 70s localFenceDeadlineNs before stageWrites!
                clock.advanceMs(71_000);
                return {};
              },
              stageWrites: (tx) => {
                tx.set(FrontierPaths.sector('w_lease_prec', 'unsafe_2'), { bad: true });
              },
            }
          ),
        LeaseLostError
      );
      assert.equal(db.getCommitCount(), commitsBefore2);
      assert.equal(db.getRawDoc(FrontierPaths.sector('w_lease_prec', 'unsafe_2')), undefined);

      // SUBCASE 3: Transaction starts before expiry, stages writes, THEN network delays commit RPC
      // past expiry while Instance B acquires E+1 -> A's delayed commit MUST fail with 0 writes!
      db.advanceServerClockMs(95_000);
      clock.advanceMs(25_000);
      const leaseA3 = await leaseMgr.acquireWorldLease({
        worldId: 'w_lease_prec',
        hostInstanceId: 'inst_A3',
        roomId: 'room_A3',
      });
      await db.updateDoc(FrontierPaths.worldHeader('w_lease_prec'), { worldState: 'READY' });

      let leaseB: Awaited<ReturnType<LeaseManager['acquireWorldLease']>> | null = null;
      db.nextTxFaultQueue.push({
        beforeCommitHook: async () => {
          // Simulate network delay past expiry + lock expiration + Instance B acquiring E+1!
          db.advanceServerClockMs(95_000);
          clock.advanceMs(95_000);
          db.forceReleaseLocksForSimulation([FrontierPaths.worldHeader('w_lease_prec')]);
          leaseB = await leaseMgr.acquireWorldLease({
            worldId: 'w_lease_prec',
            hostInstanceId: 'inst_B',
            roomId: 'room_B',
          });
        },
      });

      await assert.rejects(
        () =>
          txRunner.runProtectedTx(
            leaseA3,
            { allowedWorldStates: ['READY'], requireRecoveryGen: false },
            {
              readAndValidate: async () => ({}),
              stageWrites: (tx) => {
                tx.set(FrontierPaths.sector('w_lease_prec', 'delayed_past_expiry'), { bad: true });
              },
            }
          ),
        (err: unknown) =>
          err instanceof LeaseLostError || (err as { code?: number })?.code === 10
      );
      assert.notEqual(leaseB, null);
      // Delayed commit from A3 wrote NOTHING after B acquired E+1!
      assert.equal(db.getRawDoc(FrontierPaths.sector('w_lease_prec', 'delayed_past_expiry')), undefined);
      assert.equal(
        db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_lease_prec'))!.hostInstanceId,
        'inst_B'
      );

      // SUBCASE 4: Dynamic NORMAL -> THROTTLE renewal fails on Firestore -> local deadline MUST NOT extend!
      const oldDeadline = leaseB!.localFenceDeadlineNs;
      db.nextTxFaultQueue.push({ rejectBeforeCommitWithCode: 14 }); // UNAVAILABLE
      db.nextTxFaultQueue.push({ rejectBeforeCommitWithCode: 14 });
      db.nextTxFaultQueue.push({ rejectBeforeCommitWithCode: 14 });
      db.nextTxFaultQueue.push({ rejectBeforeCommitWithCode: 14 });
      await assert.rejects(() => leaseMgr.renewWorldLease(leaseB!, 'THROTTLE'));
      assert.equal(leaseB!.localFenceDeadlineNs, oldDeadline);
      assert.equal(leaseB!.activeMode, 'NORMAL');
    }
  );

  // --------------------------------------------------------------------------
  // T15 (MANDATORY): RESOURCE_EXHAUSTED + backoff crossing local deadline -> ZERO writes after autofencing!
  // --------------------------------------------------------------------------
  await runTest(
    'T15',
    'MANDATORY T15: RESOURCE_EXHAUSTED fast-fail + backoff crossing local deadline -> ZERO writes after autofencing',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);

      const lease = await leaseMgr.acquireWorldLease({
        worldId: 'w_t15',
        hostInstanceId: 'inst_T15',
        roomId: 'room_T15',
        createIfMissingPreset: 'VAST',
      });
      await db.updateDoc(FrontierPaths.worldHeader('w_t15'), { worldState: 'READY' });

      // Part A: RESOURCE_EXHAUSTED (code 8) while within deadline -> immediate fast-fail (0ms sleep, 0 retries)
      const tBefore = clock.nowWallMs();
      db.nextTxFaultQueue.push({ rejectBeforeCommitWithCode: 8 });
      await assert.rejects(
        () =>
          txRunner.runProtectedTx(
            lease,
            { allowedWorldStates: ['READY'], requireRecoveryGen: false },
            {
              readAndValidate: async () => ({}),
              stageWrites: (tx) => {
                tx.set(FrontierPaths.sector('w_t15', 'quota_fail'), { bad: true });
              },
            }
          ),
        QuotaExhaustedFastFailError
      );
      assert.equal(clock.nowWallMs() - tBefore, 0); // ZERO 30-90s SDK sleep!
      assert.equal(db.getRawDoc(FrontierPaths.sector('w_t15', 'quota_fail')), undefined);

      // Part B: Starts before deadline, hits ABORTED -> enters backoff -> GC/timer pause crosses localFenceDeadlineNs
      // -> tries to resume -> MUST abort with LeaseLostError and ZERO writes!
      let callbackRuns = 0;
      clock.advanceMs(60_000); // 10s left before 70s fence
      db.advanceServerClockMs(60_000);
      db.nextTxFaultQueue.push({ rejectBeforeCommitWithCode: 10 }); // ABORTED triggers backoff
      clock.sleepHook = () => {
        // Simulate long GC pause during backoff pushing past localFenceDeadlineNs!
        clock.advanceMs(15_000);
      };
      const commitsBefore = db.getCommitCount();

      await assert.rejects(
        () =>
          txRunner.runProtectedTx(
            lease,
            { allowedWorldStates: ['READY'], requireRecoveryGen: false },
            {
              readAndValidate: async () => {
                callbackRuns += 1;
                return {};
              },
              stageWrites: (tx) => {
                tx.set(FrontierPaths.sector('w_t15', 'post_fence_write'), { forbidden: true });
              },
            }
          ),
        LeaseLostError
      );
      clock.sleepHook = undefined;
      assert.equal(callbackRuns, 1); // Never re-entered callback after fence crossed!
      assert.equal(db.getCommitCount(), commitsBefore);
      assert.equal(lease.isLost(), true);
      assert.equal(db.getRawDoc(FrontierPaths.sector('w_t15', 'post_fence_write')), undefined);
    }
  );

  // --------------------------------------------------------------------------
  // T16: Ambiguous post-commit TCP drop + Rev2.9 4-state ledger reconciliation
  // --------------------------------------------------------------------------
  await runTest(
    'T16',
    'FrontierLedger + Runner: lost TCP response post-commit reconciled across all 4 states (VALID, NOT_APPLIED, INCONSISTENT->QUARANTINED, STILL_AMBIGUOUS)',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);

      const lease = await leaseMgr.acquireWorldLease({
        worldId: 'w_ambig',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      await db.updateDoc(FrontierPaths.worldHeader('w_ambig'), { worldState: 'READY' });

      // State 1: ALREADY_APPLIED_VALID (commit succeeded, TCP ACK dropped with DEADLINE_EXCEEDED=4)
      db.nextTxFaultQueue.push({ dropResponseAfterCommitWithCode: 4 });
      const opMeta = {
        commitOpId: 'op_ambig_1',
        manifestId: null,
        partIndex: null,
        partCount: null,
        payloadSha256: 'sha_exact_1',
        worldRevisionBefore: 0,
        worldRevisionAfter: 1,
        currentLeaseEpoch: lease.epoch,
      };
      const outcome = await txRunner.runProtectedTx(
        lease,
        { allowedWorldStates: ['READY'], requireRecoveryGen: false },
        {
          readAndValidate: async () => ({}),
          stageWrites: (tx, _ctx, worldSnap) => {
            tx.set(FrontierPaths.sector('w_ambig', 'sec_1'), { ok: true });
            tx.create(
              FrontierPaths.appliedOp('w_ambig', 'op_ambig_1'),
              FrontierLedger.buildRecord({
                commitOpId: 'op_ambig_1',
                manifestId: null,
                partIndex: null,
                partCount: null,
                payloadSha256: 'sha_exact_1',
                worldRevisionBefore: 0,
                worldRevisionAfter: 1,
                leaseEpoch: lease.epoch,
                source: 'LIVE',
                appliedAtReadTimeMs: worldSnap.readTime.toMillis(),
                walKey: null,
              }) as unknown as Record<string, unknown>
            );
            tx.update(FrontierPaths.worldHeader('w_ambig'), { worldRevision: 1 });
          },
        },
        opMeta
      );
      assert.equal(outcome.status, 'RECONCILED_ALREADY_APPLIED');
      assert.equal(outcome.attempts, 1); // Did NOT repeat mutation!
      const savedOp = db.getRawDoc<AppliedOpRecord>(FrontierPaths.appliedOp('w_ambig', 'op_ambig_1'))!;
      assert.equal(savedOp.leaseEpoch, lease.epoch);
      assert.equal(savedOp.applicationResult, 'APPLIED_OK');

      // State 2: NOT_APPLIED
      const rNot = await FrontierLedger.reconcileAmbiguousCommit(db, 'w_ambig', {
        ...opMeta,
        commitOpId: 'op_never_applied',
      });
      assert.equal(rNot.status, 'NOT_APPLIED');

      // State 3: STILL_AMBIGUOUS (ledger read itself fails with network error)
      db.failNextGetDocWithError = new Error('UNAVAILABLE: network timeout reading applied_ops');
      const rAmbig = await FrontierLedger.reconcileAmbiguousCommit(db, 'w_ambig', opMeta);
      assert.equal(rAmbig.status, 'STILL_AMBIGUOUS');

      // State 4: APPLIED_INCONSISTENT (different payloadSha256 -> QUARANTINED immediately!)
      db.nextTxFaultQueue.push({ rejectBeforeCommitWithCode: 14 }); // UNAVAILABLE triggers reconcile
      await assert.rejects(
        () =>
          txRunner.runProtectedTx(
            lease,
            { allowedWorldStates: ['READY'], requireRecoveryGen: false },
            {
              readAndValidate: async () => ({}),
              stageWrites: () => {},
            },
            { ...opMeta, payloadSha256: 'sha_TAMPERED' }
          ),
        WorldQuarantinedError
      );
      assert.equal(
        db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_ambig'))!.worldState,
        'QUARANTINED'
      );
    }
  );

  // --------------------------------------------------------------------------
  // T17: Zero external I/O inside Firestore tx callbacks & FrontierCoopReadinessGuard isolation
  // --------------------------------------------------------------------------
  await runTest(
    'T17',
    'Runtime guard forbids external WAL I/O inside Firestore tx + FrontierCoopReadinessGuard active probe',
    'UNIT',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const wal = new InMemoryWalStorageClient(() => clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);

      const lease = await leaseMgr.acquireWorldLease({
        worldId: 'w_no_io',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      await db.updateDoc(FrontierPaths.worldHeader('w_no_io'), { worldState: 'READY' });

      await assert.rejects(
        () =>
          txRunner.runProtectedTx(
            lease,
            { allowedWorldStates: ['READY'], requireRecoveryGen: false },
            {
              readAndValidate: async () => {
                await wal.putObject('forbidden/key', Buffer.from('x'), 'text/plain');
                return {};
              },
              stageWrites: () => {},
            }
          ),
        ExternalIoInsideTxError
      );

      // FrontierCoopReadinessGuard active probe: PUT -> GET -> SHA-256 -> DELETE
      const guard = new FrontierCoopReadinessGuard({
        instanceId: 'inst_probe',
        walStorage: wal,
        walMode: 'EXTERNAL_OBJECT_STORAGE',
        clock,
      });
      assert.equal(guard.getStatus().statusCode, 503);

      const okStatus = await guard.runHealthProbe();
      assert.equal(okStatus.ready, true);
      assert.equal(okStatus.statusCode, 200);
      assert.equal((await wal.listPrefix('_health/')).length, 0); // cleaned up!

      // Broken WAL -> blocks ONLY Frontier Coop with 503, never throws into server boot
      wal.failPut = true;
      const failStatus = await guard.runHealthProbe();
      assert.equal(failStatus.ready, false);
      assert.equal(failStatus.statusCode, 503);
      assert.equal(failStatus.errorCode, 'FRONTIER_COOP_WAL_UNAVAILABLE');
    }
  );

  // --------------------------------------------------------------------------
  // T18: Legacy Invariants Check (PlayerSchema 63/63, PlayerEconomySchema 63/63, firestore.rules Zero-Trust)
  // --------------------------------------------------------------------------
  await runTest(
    'T18',
    'Legacy Invariants: PlayerSchema (63/63), PlayerEconomySchema (63/63), ArenaRoomState & firestore.rules untouched',
    'UNIT',
    () => {
      const root = resolve(process.cwd());
      const arenaStateSrc = readFileSync(resolve(root, 'server/schema/ArenaRoomState.ts'), 'utf8');
      const rulesSrc = readFileSync(resolve(root, 'firestore.rules'), 'utf8');

      // Extract Colyseus v3 schema({ ... }, 'Name') blocks and count declared schema fields
      const countSchemaFields = (src: string, schemaName: string): number => {
        const declMarker = `export const ${schemaName} = schema(`;
        const startIdx = src.indexOf(declMarker);
        assert.ok(startIdx >= 0, `Schema ${schemaName} not found`);
        const endMarker = `'${schemaName}'`;
        const endIdx = src.indexOf(endMarker, startIdx);
        assert.ok(endIdx > startIdx, `Closing tag for ${schemaName} not found`);
        const body = src.slice(startIdx, endIdx);
        // Strip single-line comments so comments containing ":" are not counted
        const stripped = body.replace(/\/\/.*$/gm, '');
        // Match top-level field declarations inside schema({ ... }): "<identifier>:"
        const matches = stripped.match(/^\s+[a-zA-Z0-9_]+\s*:/gm) ?? [];
        return matches.length;
      };

      const playerFields = countSchemaFields(arenaStateSrc, 'PlayerSchema');
      const econFields = countSchemaFields(arenaStateSrc, 'PlayerEconomySchema');
      assert.equal(playerFields, 63, `Expected PlayerSchema=63 fields, got ${playerFields}`);
      assert.equal(econFields, 63, `Expected PlayerEconomySchema=63 fields, got ${econFields}`);
      assert.ok(
        rulesSrc.includes('allow read, write: if false;'),
        'firestore.rules must preserve Zero-Trust deny-all rule'
      );
      // Confirm Frontier is NOT wired into ArenaRoomState or ProductionStartupGuard
      assert.equal(arenaStateSrc.includes('Frontier'), false);
      const startupGuardSrc = readFileSync(
        resolve(root, 'server/config/ProductionStartupGuard.ts'),
        'utf8'
      );
      assert.equal(startupGuardSrc.includes('Frontier'), false);
    }
  );

  // ==========================================================================
  // PHASE 1.1 REGRESSION SUITE (R01–R17): C1–C5, A1–A4, M1–M8, B1–B6
  // ==========================================================================

  // --------------------------------------------------------------------------
  // R01 (C1): Stale Host A reconciles op applied by Host B (E=2) -> LeaseLostError, ZERO quarantine, ZERO writes
  // --------------------------------------------------------------------------
  await runTest(
    'R01-C1',
    'C1: Host A loses lease E=1, Host B acquires E=2 & applies op -> A reconciles -> LeaseLostError, 0 writes, world stays READY',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);

      const leaseA = await leaseMgr.acquireWorldLease({
        worldId: 'w_c1',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      await db.updateDoc(FrontierPaths.worldHeader('w_c1'), { worldState: 'READY' });

      // Simulate Host A encountering an ambiguous post-commit error while Host B actually took over (E=2)
      // and legitimately applied the same commitOpId under leaseEpoch = 2!
      db.nextTxFaultQueue.push({
        beforeCommitHook: async () => {
          db.forceReleaseLocksForSimulation([FrontierPaths.worldHeader('w_c1')]);
          db.advanceServerClockMs(95_000);
          const leaseB = await leaseMgr.acquireWorldLease({
            worldId: 'w_c1',
            hostInstanceId: 'inst_B',
            roomId: 'room_B',
          });
          await db.updateDoc(FrontierPaths.worldHeader('w_c1'), {
            worldState: 'READY',
            worldRevision: 1,
          });
          db.seedDoc(
            FrontierPaths.appliedOp('w_c1', 'op_shared'),
            FrontierLedger.buildRecord({
              commitOpId: 'op_shared',
              manifestId: null,
              partIndex: null,
              partCount: null,
              payloadSha256: 'sha_shared',
              worldRevisionBefore: 0,
              worldRevisionAfter: 1,
              leaseEpoch: leaseB.epoch, // E=2 > E=1!
              source: 'WAL_REPLAY',
              appliedAtReadTimeMs: db.getServerNowMs(),
              walKey: null,
            }) as unknown as Record<string, unknown>
          );
          const unavail = new Error('UNAVAILABLE after concurrent takeover') as Error & { code: number };
          unavail.code = 14;
          throw unavail;
        },
      });

      const commitsBeforeA = db.getCommitCount();
      await assert.rejects(
        () =>
          txRunner.runProtectedTx(
            leaseA,
            {
              allowedWorldStates: ['READY'],
              requireRecoveryGen: false,
            },
            {
              readAndValidate: async () => ({}),
              stageWrites: (tx) => {
                tx.set(FrontierPaths.sector('w_c1', 'sec_a'), { owner: 'A' });
              },
            },
            {
              commitOpId: 'op_shared',
              manifestId: null,
              partIndex: null,
              partCount: null,
              payloadSha256: 'sha_shared',
              worldRevisionBefore: 0,
              worldRevisionAfter: 1,
              currentLeaseEpoch: leaseA.epoch,
            }
          ),
        LeaseLostError
      );

      assert.equal(leaseA.isLost(), true);
      const header = db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_c1'))!;
      // World MUST remain READY under Host B — NEVER quarantined by stale Host A!
      assert.equal(header.worldState, 'READY');
      assert.equal(header.leaseEpoch, 2);
      assert.equal(header.hostInstanceId, 'inst_B');
      // Only Host B's lease acquisition committed (+1), ZERO writes from Host A
      assert.equal(db.getCommitCount(), commitsBeforeA + 1);
      assert.equal(db.getRawDoc(FrontierPaths.sector('w_c1', 'sec_a')), undefined);
    }
  );

  // --------------------------------------------------------------------------
  // R02 (C2): Single WAL replay 503 transient vs confirmed corruption atomic quarantine
  // --------------------------------------------------------------------------
  await runTest(
    'R02-C2',
    'C2: WAL replay 503/timeout throws WalTransientError (keeps RECOVERING, pendingWalCount intact); corrupt WAL atomically quarantines world & intent',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const wal = new InMemoryWalStorageClient(() => clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);
      const intentQueue = new WalIntentQueue(db, txRunner);
      const multipart = new MultipartRecoveryService(db, txRunner, wal, clock);
      const barrier = new RecoveryBarrierService(db, txRunner, wal, intentQueue, multipart, clock);

      const leaseA = await leaseMgr.acquireWorldLease({
        worldId: 'w_c2',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      await barrier.completeRecoveryToReady('w_c2', leaseA);

      const key1 = WalKeyBuilder.singlePending('w_c2', leaseA.epoch, 0, 'op_c2');
      const { compressed, sha256 } = encodeGzipJson({
        commitOpId: 'op_c2',
        manifestId: null,
        partIndex: null,
        partCount: null,
        worldId: 'w_c2',
        leaseEpoch: leaseA.epoch,
        baseWorldRevision: 0,
        spillMode: 'INTENT_BACKED',
        sectorMutations: [{ sectorKey: 's1', data: { ok: true } }],
        playerMutations: [],
      } satisfies FrontierPartPayload);
      await intentQueue.registerUploadPending(leaseA, {
        commitOpId: 'op_c2',
        source: 'WAL_SINGLE',
        payloadSha256: sha256,
        walKey: key1,
        baseWorldRevision: 0,
      });
      await wal.putObject(key1, compressed, 'application/gzip');
      await intentQueue.markWalReady(leaseA, 'op_c2');

      db.advanceServerClockMs(95_000);
      clock.advanceMs(95_000);
      const leaseB = await leaseMgr.acquireWorldLease({
        worldId: 'w_c2',
        hostInstanceId: 'inst_B',
        roomId: 'room_B',
      });

      // Subcase 1: Transient 503 on GET -> WalTransientError, world stays RECOVERING, pendingWalCount === 1, NOT quarantined!
      wal.failGetWithStatus = 503;
      await assert.rejects(() => barrier.completeRecoveryToReady('w_c2', leaseB), WalTransientError);
      wal.failGetWithStatus = null;

      let header = db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_c2'))!;
      let intent = db.getRawDoc<WalIntentRecord>(FrontierPaths.walOp('w_c2', 'op_c2'))!;
      assert.equal(header.worldState, 'RECOVERING');
      assert.equal(header.pendingWalCount, 1);
      assert.equal(intent.status, 'WAL_READY');
      assert.equal(wal.hasRawKey(key1), true);
      assert.equal((await wal.listPrefix('quarantine/w_c2/')).length, 0);

      // Subcase 2: Confirmed corruption (tampered bytes -> SHA-256 mismatch) -> atomically quarantines BOTH world AND intent!
      await wal.putObject(key1, Buffer.from('corrupted_wal_bytes'), 'application/gzip');
      await assert.rejects(() => barrier.completeRecoveryToReady('w_c2', leaseB), WorldQuarantinedError);

      header = db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_c2'))!;
      intent = db.getRawDoc<WalIntentRecord>(FrontierPaths.walOp('w_c2', 'op_c2'))!;
      assert.equal(header.worldState, 'QUARANTINED');
      assert.equal(intent.status, 'QUARANTINED');
      assert.equal((await wal.listPrefix('quarantine/w_c2/')).length, 1);
    }
  );

  // --------------------------------------------------------------------------
  // R03 (C3): Multipart finalization failure / quarantine preserves R2 manifest+parts & loop exhaustion throws FatalNoProgressError
  // --------------------------------------------------------------------------
  await runTest(
    'R03-C3',
    'C3: Multipart finalization quarantine throws WorldQuarantinedError & preserves R2 files; loop exhaustion throws FatalNoProgressError',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const wal = new InMemoryWalStorageClient(() => clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);
      const multipart = new MultipartRecoveryService(db, txRunner, wal, clock);

      const lease = await leaseMgr.acquireWorldLease({
        worldId: 'w_c3',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });

      const manifestId = 'mf_c3';
      const p0 = makePartPayload('w_c3', manifestId, 0, 2, 1, 0);
      const p1 = makePartPayload('w_c3', manifestId, 1, 2, 1, 0);
      const { manifestWalKey: manifestKey, manifest: manifestDoc } = await multipart.uploadMultipartManifest({
        worldId: 'w_c3',
        manifestId,
        leaseEpoch: 1,
        baseWorldRevision: 0,
        spillMode: 'INTENT_BACKED',
        parts: [p0, p1],
      });
      const part0Key = manifestDoc.parts[0].key;
      const part1Key = manifestDoc.parts[1].key;

      // Seed active_manifest with already-advanced nextPartIndex = 2, but tampered applied_ops record
      // for part 1 (wrong payloadSha256) so finalizeManifestToRecoveringTx quarantines!
      db.seedDoc(FrontierPaths.activeManifest('w_c3'), {
        activeManifestId: manifestId,
        manifestWalKey: manifestKey,
        manifestSha256: manifestDoc.manifestSha256,
        manifestState: 'IN_PROGRESS',
        partCount: 2,
        baseWorldRevision: 0,
        expectedWorldRevision: 2,
        nextPartIndex: 2,
        lastAppliedPartIndex: 1,
        startedAtReadTimeMs: db.getServerNowMs(),
        completedAtMs: null,
      } satisfies ActiveManifestDoc as unknown as Record<string, unknown>);
      await db.updateDoc(FrontierPaths.worldHeader('w_c3'), {
        worldState: 'REPLAYING_MULTIPART',
        activeManifestId: manifestId,
        worldRevision: 2,
      });
      db.seedDoc(
        FrontierPaths.appliedOp('w_c3', p0.commitOpId),
        FrontierLedger.buildRecord({
          commitOpId: p0.commitOpId,
          manifestId,
          partIndex: 0,
          partCount: 2,
          payloadSha256: manifestDoc.parts[0].sha256,
          worldRevisionBefore: 0,
          worldRevisionAfter: 1,
          leaseEpoch: 1,
          source: 'MULTIPART_PART',
          appliedAtReadTimeMs: db.getServerNowMs(),
          walKey: part0Key,
        }) as unknown as Record<string, unknown>
      );
      db.seedDoc(
        FrontierPaths.appliedOp('w_c3', p1.commitOpId),
        FrontierLedger.buildRecord({
          commitOpId: p1.commitOpId,
          manifestId,
          partIndex: 1,
          partCount: 2,
          payloadSha256: 'TAMPERED_SHA_BEFORE_FINALIZE',
          worldRevisionBefore: 1,
          worldRevisionAfter: 2,
          leaseEpoch: 1,
          source: 'MULTIPART_PART',
          appliedAtReadTimeMs: db.getServerNowMs(),
          walKey: part1Key,
        }) as unknown as Record<string, unknown>
      );

      // Must throw WorldQuarantinedError AND preserve manifest + parts in R2 (NOT delete them!)
      await assert.rejects(
        () => multipart.applyMultipartManifest('w_c3', manifestKey, lease),
        WorldQuarantinedError
      );
      assert.equal(wal.hasRawKey(manifestKey), true, 'Manifest MUST be preserved in R2 on quarantine');
      assert.equal(wal.hasRawKey(part0Key), true, 'Part MUST be preserved in R2 on quarantine');
      assert.equal(
        db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_c3'))!.worldState,
        'QUARANTINED'
      );

      // Subcase 2: Loop exhaustion (no progress) MUST throw FatalNoProgressError
      const lease2 = await leaseMgr.acquireWorldLease({
        worldId: 'w_c3_loop',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      const mf2 = 'mf_loop';
      const pLoop = makePartPayload('w_c3_loop', mf2, 0, 2, 1, 0);
      const pLoop1 = makePartPayload('w_c3_loop', mf2, 1, 2, 1, 0);
      const { manifestWalKey: mfLoopKey } = await multipart.uploadMultipartManifest({
        worldId: 'w_c3_loop',
        manifestId: mf2,
        leaseEpoch: 1,
        baseWorldRevision: 0,
        spillMode: 'INTENT_BACKED',
        parts: [pLoop, pLoop1],
      });

      // Keep resetting nextPartIndex to 0 via hook so loop makes zero progress across maxIterations
      await assert.rejects(
        () =>
          multipart.applyMultipartManifest('w_c3_loop', mfLoopKey, lease2, {
            onAfterPartCommitted: async (idx) => {
              if (idx === 0) {
                await db.updateDoc(FrontierPaths.activeManifest('w_c3_loop'), { nextPartIndex: 0 });
              }
            },
          }),
        FatalNoProgressError
      );
    }
  );

  // --------------------------------------------------------------------------
  // R04 (C4): Ledger pruning — concurrent WAL cancels prune, expired lease aborts, skewed wall clock blocked
  // --------------------------------------------------------------------------
  await runTest(
    'R04-C4',
    'C4: Ledger pruning cancels on concurrent WAL, aborts on expired lease, and ignores skewed local Date.now()',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const wal = new InMemoryWalStorageClient(() => clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);
      const intentQueue = new WalIntentQueue(db, txRunner);
      const multipart = new MultipartRecoveryService(db, txRunner, wal, clock);
      const barrier = new RecoveryBarrierService(db, txRunner, wal, intentQueue, multipart, clock);
      const reconciler = new WalLedgerReconciler(db, txRunner, wal, clock);

      const lease = await leaseMgr.acquireWorldLease({
        worldId: 'w_c4',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      await barrier.completeRecoveryToReady('w_c4', lease);

      const seededAtMs = db.getServerNowMs();
      for (let i = 0; i < 4; i++) {
        db.seedDoc(FrontierPaths.appliedOp('w_c4', `op_${i}`), {
          ...FrontierLedger.buildRecord({
            commitOpId: `op_${i}`,
            manifestId: null,
            partIndex: null,
            partCount: null,
            payloadSha256: `sha_${i}`,
            worldRevisionBefore: i,
            worldRevisionAfter: i + 1,
            leaseEpoch: 1,
            source: 'LIVE',
            appliedAtReadTimeMs: seededAtMs,
            walKey: null,
          }),
          walDeletedConfirmed: true,
          eligibleForPruneAfterMs: seededAtMs + 90 * 86_400_000,
        } as unknown as Record<string, unknown>);
      }
      await db.updateDoc(FrontierPaths.worldHeader('w_c4'), { worldRevision: 4 });

      // Subcase A: Local wall clock skewed +120 days forward while Firestore server readTime is still day 0 -> 0 pruned!
      clock.jumpWallClockOnlyMs(120 * 86_400_000);
      const skewedRes = await reconciler.advanceFloorAndPruneLedger('w_c4', lease);
      assert.equal(skewedRes.prunedDocs, 0);
      assert.equal(skewedRes.newFloor, 0);
      assert.ok(db.getRawDoc(FrontierPaths.appliedOp('w_c4', 'op_0')));

      // Advance real server time > 95 days and refresh lease
      clock.advanceMs(95 * 86_400_000);
      db.advanceServerClockMs(95 * 86_400_000);
      await db.updateDoc(FrontierPaths.worldHeader('w_c4'), {
        leaseExpiresAtServerMs: db.getServerNowMs() + 90_000,
      });
      lease.localFenceDeadlineNs = clock.nowNs() + 70_000_000_000n;

      // Subcase B: Concurrent WAL arrives right before floor TX (pendingWalCount -> 1) -> pruning cancelled (0 deleted)!
      db.nextTxFaultQueue.push({
        beforeCommitHook: async () => {
          // Simulate concurrent WAL intent incrementing pendingWalCount before floor TX reads/commits
        },
      });
      // Actually inject pendingWalCount = 1 right when header is checked inside floor TX via wrapper
      // First clear the unused fault and use a clean concurrent update right after initial getDoc:
      db.nextTxFaultQueue = [];
      const origListPrefix = wal.listPrefix.bind(wal);
      let injectedOnce = false;
      wal.listPrefix = async (prefix: string) => {
        const res = await origListPrefix(prefix);
        if (!injectedOnce && prefix.startsWith('pending/')) {
          injectedOnce = true;
          await db.updateDoc(FrontierPaths.worldHeader('w_c4'), { pendingWalCount: 1 });
        }
        return res;
      };
      const concurrentRes = await reconciler.advanceFloorAndPruneLedger('w_c4', lease);
      wal.listPrefix = origListPrefix;
      assert.equal(concurrentRes.prunedDocs, 0);
      assert.equal(concurrentRes.newFloor, 0);
      assert.ok(db.getRawDoc(FrontierPaths.appliedOp('w_c4', 'op_0')));

      // Clear pendingWalCount and test Subcase C: lease expires mid-prune (batchSize = 2) -> batch 1 commits, batch 2 throws LeaseLostError!
      await db.updateDoc(FrontierPaths.worldHeader('w_c4'), { pendingWalCount: 0 });
      let txSeen = 0;
      const origOnCommit = db.onCommitAttempt;
      db.onCommitAttempt = () => {
        txSeen += 1;
        // txSeen === 1 is floor TX, txSeen === 2 is first prune batch (2 docs) -> expire lease before batch 2!
        if (txSeen === 2) {
          lease.markLostAndFreeze('SIMULATED_MID_PRUNE_EXPIRY');
        }
      };
      await assert.rejects(
        () => reconciler.advanceFloorAndPruneLedger('w_c4', lease, { pruneBatchSize: 2 }),
        LeaseLostError
      );
      db.onCommitAttempt = origOnCommit;
      // First 2 deleted, remaining 2 MUST remain untouched!
      assert.equal(db.getRawDoc(FrontierPaths.appliedOp('w_c4', 'op_0')), undefined);
      assert.equal(db.getRawDoc(FrontierPaths.appliedOp('w_c4', 'op_1')), undefined);
      assert.ok(db.getRawDoc(FrontierPaths.appliedOp('w_c4', 'op_2')));
      assert.ok(db.getRawDoc(FrontierPaths.appliedOp('w_c4', 'op_3')));
    }
  );

  // --------------------------------------------------------------------------
  // R05 (C5): RecoveryBarrier Step 2 HEAD 403/500/timeout aborts with WalTransientError (does NOT open READY)
  // --------------------------------------------------------------------------
  await runTest(
    'R05-C5',
    'C5: Step 2 HEAD 403, 500, and timeout abort recovery with WalTransientError, keeping RECOVERING and minAcceptableWalEpoch intact',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const wal = new InMemoryWalStorageClient(() => clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);
      const intentQueue = new WalIntentQueue(db, txRunner);
      const multipart = new MultipartRecoveryService(db, txRunner, wal, clock);
      const barrier = new RecoveryBarrierService(db, txRunner, wal, intentQueue, multipart, clock);

      const leaseA = await leaseMgr.acquireWorldLease({
        worldId: 'w_c5',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      await barrier.completeRecoveryToReady('w_c5', leaseA);

      // Write an EMERGENCY_QUOTA_SPILL object to pending/
      const emKey = WalKeyBuilder.singlePending('w_c5', leaseA.epoch, 0, 'op_em_c5');
      const { compressed, sha256 } = encodeGzipJson({
        commitOpId: 'op_em_c5',
        manifestId: null,
        partIndex: null,
        partCount: null,
        worldId: 'w_c5',
        leaseEpoch: leaseA.epoch,
        baseWorldRevision: 0,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
        sectorMutations: [{ sectorKey: 'sec_em', data: { vital: 42 } }],
        playerMutations: [],
      } satisfies FrontierPartPayload);
      await wal.putObject(emKey, compressed, 'application/gzip', {
        commitOpId: 'op_em_c5',
        worldId: 'w_c5',
        leaseEpoch: String(leaseA.epoch),
        baseWorldRevision: '0',
        payloadSha256: sha256,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
      });

      db.advanceServerClockMs(95_000);
      clock.advanceMs(95_000);
      const leaseB = await leaseMgr.acquireWorldLease({
        worldId: 'w_c5',
        hostInstanceId: 'inst_B',
        roomId: 'room_B',
      });

      // Test 403, 500, and timeout — ALL must throw WalTransientError and keep RECOVERING!
      for (const faultCase of [
        { status: 403, timeout: false },
        { status: 500, timeout: false },
        { status: null, timeout: true },
      ]) {
        wal.failHeadWithStatus = faultCase.status;
        wal.failHeadWithTimeout = faultCase.timeout;
        await assert.rejects(() => barrier.completeRecoveryToReady('w_c5', leaseB), WalTransientError);
        const h = db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_c5'))!;
        assert.equal(h.worldState, 'RECOVERING');
        assert.equal(h.minAcceptableWalEpoch, 1); // NOT advanced to 2!
        assert.equal(wal.hasRawKey(emKey), true);
      }
      wal.failHeadWithStatus = null;
      wal.failHeadWithTimeout = false;

      // Once R2 recovers, recovery succeeds and rescues the spill!
      const okRes = await barrier.completeRecoveryToReady('w_c5', leaseB);
      assert.equal(okRes.status, 'READY');
      assert.equal(okRes.appliedSingleOps, 1);
      assert.deepEqual(db.getRawDoc(FrontierPaths.sector('w_c5', 'sec_em')), { vital: 42 });
    }
  );

  // --------------------------------------------------------------------------
  // R06 (A1): S3WalStorageClient CopySource encoding verified on real CopyObjectCommand
  // --------------------------------------------------------------------------
  await runTest(
    'R06-A1',
    'A1: S3WalStorageClient.copyObject sends properly URL-encoded CopySource preserving "/" on CopyObjectCommand',
    'UNIT',
    async () => {
      const capturedInputs: Array<Record<string, unknown>> = [];
      const mockS3 = {
        send: async (cmd: { input?: Record<string, unknown> }) => {
          capturedInputs.push(cmd.input ?? {});
          return {};
        },
      } as unknown as S3Client;

      const s3Wal = new S3WalStorageClient(
        {
          bucket: 'frontier-wal-bucket',
          region: 'auto',
          endpoint: 'https://example.r2.cloudflarestorage.com',
          accessKeyId: 'test_key',
          secretAccessKey: 'test_secret',
        },
        mockS3
      );

      await s3Wal.copyObject(
        'pending/world_1/000001_00000000_op 1+a#b.json.gz',
        'late_fenced/world_1/000001_00000000_op 1+a#b.json.gz'
      );
      await s3Wal.copyObject(
        'pending/world_1/000002_00000005_op%20bad.json.gz',
        'quarantine/world_1/000002_00000005_op%20bad.json.gz'
      );

      assert.equal(capturedInputs.length, 2);
      assert.equal(
        capturedInputs[0].CopySource,
        'frontier-wal-bucket/pending/world_1/000001_00000000_op%201%2Ba%23b.json.gz'
      );
      assert.equal(
        capturedInputs[1].CopySource,
        'frontier-wal-bucket/pending/world_1/000002_00000005_op%2520bad.json.gz'
      );
      assert.equal(
        buildS3CopySource('my-bucket', '/pending/w1/a/b c.json.gz'),
        'my-bucket/pending/w1/a/b%20c.json.gz'
      );
    }
  );

  // --------------------------------------------------------------------------
  // R07 (A2): Multipart HEAD/GET transient 403/429/503/timeout vs confirmed 404/corruption
  // --------------------------------------------------------------------------
  await runTest(
    'R07-A2',
    'A2: Multipart transient 403/429/503/timeout throws WalTransientError without quarantining; confirmed 404 quarantines',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const wal = new InMemoryWalStorageClient(() => clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);
      const multipart = new MultipartRecoveryService(db, txRunner, wal, clock);

      const lease = await leaseMgr.acquireWorldLease({
        worldId: 'w_a2',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });

      const manifestId = 'mf_a2';
      const p0 = makePartPayload('w_a2', manifestId, 0, 2, 1, 0);
      const p1 = makePartPayload('w_a2', manifestId, 1, 2, 1, 0);
      const { manifestWalKey: manifestKey, manifest: mfA2 } = await multipart.uploadMultipartManifest({
        worldId: 'w_a2',
        manifestId,
        leaseEpoch: 1,
        baseWorldRevision: 0,
        spillMode: 'INTENT_BACKED',
        parts: [p0, p1],
      });
      const part0Key = mfA2.parts[0].key;

      // Transient GET errors (403, 429, 503, timeout) MUST NOT quarantine
      for (const status of [403, 429, 503]) {
        wal.failGetWithStatus = status;
        await assert.rejects(
          () => multipart.applyMultipartManifest('w_a2', manifestKey, lease),
          WalTransientError
        );
        assert.equal(
          db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_a2'))!.worldState,
          'RECOVERING'
        );
      }
      wal.failGetWithStatus = null;
      wal.failGetWithTimeout = true;
      await assert.rejects(
        () => multipart.applyMultipartManifest('w_a2', manifestKey, lease),
        WalTransientError
      );
      wal.failGetWithTimeout = false;
      assert.equal(
        db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_a2'))!.worldState,
        'RECOVERING'
      );

      // Transient HEAD error on part verification MUST NOT quarantine
      wal.failHeadWithStatus = 503;
      await assert.rejects(
        () => multipart.applyMultipartManifest('w_a2', manifestKey, lease),
        WalTransientError
      );
      wal.failHeadWithStatus = null;
      assert.equal(
        db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_a2'))!.worldState,
        'RECOVERING'
      );

      // Confirmed 404 on missing part -> MUST quarantine!
      await wal.deleteObject(part0Key);
      await assert.rejects(
        () => multipart.applyMultipartManifest('w_a2', manifestKey, lease),
        WorldQuarantinedError
      );
      assert.equal(
        db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_a2'))!.worldState,
        'QUARANTINED'
      );
    }
  );

  // --------------------------------------------------------------------------
  // R08 (A3): FirebaseAdminFrontierAdapter timeout + zero unhandledRejection + Runner reconciliation
  // --------------------------------------------------------------------------
  await runTest(
    'R08-A3',
    'A3: FirebaseAdminFrontierAdapter enforces timeoutMs with zero unhandledRejection; Runner reconciles post-stage timeout via applied_ops',
    'EMULATED',
    async () => {
      let unhandledCount = 0;
      const onUnhandled = () => {
        unhandledCount += 1;
      };
      process.on('unhandledRejection', onUnhandled);
      try {
        // Part 1: Direct FirebaseAdminFrontierAdapter test with stub Firestore
        let lateSetCalled = false;
        let lateWriteBlocked = false;
        const fakeFirestore = {
          doc: (path: string) => ({ path }),
          runTransaction: async (fn: (tx: unknown) => Promise<unknown>) => {
            const stubTx = {
              get: async () => ({ id: 'doc', ref: { path: 'p' }, exists: false, readTime: { toMillis: () => Date.now() }, data: () => undefined }),
              getAll: async () => [],
              create: () => { lateSetCalled = true; },
              set: () => { lateSetCalled = true; },
              update: () => { lateSetCalled = true; },
              delete: () => { lateSetCalled = true; },
            };
            await fn(stubTx);
            // Simulate slow commit RPC that rejects AFTER timeout
            await new Promise((r) => setTimeout(r, 40));
            throw new Error('LATE_RPC_FAILURE_AFTER_TIMEOUT');
          },
        } as unknown as Firestore;

        const adapter = new FirebaseAdminFrontierAdapter(fakeFirestore);

        // Subcase 1a: Timeout BEFORE stageWrites -> ambiguousAfterStageWrites === false, subsequent tx.set blocked
        await assert.rejects(
          () =>
            adapter.runSingleAttemptTransaction(
              async (tx) => {
                await new Promise((r) => setTimeout(r, 35));
                try {
                  tx.set('frontier_worlds/w/sectors/s1', { x: 1 });
                } catch (e) {
                  if (e instanceof TransactionTimeoutError) {
                    lateWriteBlocked = true;
                  }
                  throw e;
                }
              },
              { timeoutMs: 15 }
            ),
          (err: unknown) =>
            err instanceof TransactionTimeoutError && err.ambiguousAfterStageWrites === false
        );
        await new Promise((r) => setTimeout(r, 60));
        assert.equal(lateWriteBlocked, true);
        assert.equal(lateSetCalled, false);
        assert.equal(unhandledCount, 0);

        // Subcase 1b: Timeout AFTER stageWrites -> ambiguousAfterStageWrites === true, zero unhandledRejection!
        await assert.rejects(
          () =>
            adapter.runSingleAttemptTransaction(
              async (tx) => {
                tx.set('frontier_worlds/w/sectors/s2', { x: 2 });
              },
              { timeoutMs: 15 }
            ),
          (err: unknown) =>
            err instanceof TransactionTimeoutError && err.ambiguousAfterStageWrites === true
        );
        await new Promise((r) => setTimeout(r, 60));
        assert.equal(unhandledCount, 0);

        // Part 2: FrontierTransactionRunner reconciles post-stageWrites timeout via applied_ops instead of blind retry!
        const clock = new VirtualClock();
        const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
        const txRunner = new FrontierTransactionRunner(db, clock);
        const leaseMgr = new LeaseManager(db, txRunner, clock);
        const lease = await leaseMgr.acquireWorldLease({
          worldId: 'w_a3',
          hostInstanceId: 'inst_A',
          roomId: 'room_A',
          createIfMissingPreset: 'VAST',
        });
        await db.updateDoc(FrontierPaths.worldHeader('w_a3'), { worldState: 'READY' });

        // Set opMaxDurationMs = 15 so FrontierTransactionRunner passes timeoutMs = 15ms;
        // delay commit by 35ms; when Runner reconciles after brief wait, applied_ops exists!
        lease.opMaxDurationMs = 15;
        db.nextTxFaultQueue.push({ delayBeforeCommitMs: 35 });
        const origGetDoc = db.getDoc.bind(db);
        let delayedReconOnce = false;
        db.getDoc = async <T = Record<string, unknown>>(docPath: string) => {
          if (!delayedReconOnce && docPath.includes('/applied_ops/')) {
            delayedReconOnce = true;
            // Wait long enough for the late in-flight commit to land before reconciliation reads applied_ops
            await new Promise((r) => setTimeout(r, 45));
          }
          return origGetDoc<T>(docPath);
        };

        const outcome = await txRunner.runProtectedTx(
          lease,
          {
            allowedWorldStates: ['READY'],
            requireRecoveryGen: false,
          },
          {
            readAndValidate: async () => ({}),
            stageWrites: (tx, _ctx, worldSnap) => {
              tx.create(
                FrontierPaths.appliedOp('w_a3', 'op_a3_timeout'),
                FrontierLedger.buildRecord({
                  commitOpId: 'op_a3_timeout',
                  manifestId: null,
                  partIndex: null,
                  partCount: null,
                  payloadSha256: 'sha_a3',
                  worldRevisionBefore: 0,
                  worldRevisionAfter: 1,
                  leaseEpoch: lease.epoch,
                  source: 'LIVE',
                  appliedAtReadTimeMs: worldSnap.readTime.toMillis(),
                  walKey: null,
                }) as unknown as Record<string, unknown>
              );
              tx.set(FrontierPaths.sector('w_a3', 'sec_a3'), { ok: true });
            },
          },
          {
            commitOpId: 'op_a3_timeout',
            manifestId: null,
            partIndex: null,
            partCount: null,
            payloadSha256: 'sha_a3',
            worldRevisionBefore: 0,
            worldRevisionAfter: 1,
            currentLeaseEpoch: lease.epoch,
          }
        );
        db.getDoc = origGetDoc;

        assert.equal(outcome.status, 'RECONCILED_ALREADY_APPLIED');
        assert.equal(unhandledCount, 0);
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
    }
  );

  // --------------------------------------------------------------------------
  // R09 (A4): Cross-world payload, gzip bomb, and MAX_TX_DOCS exceeded rejected & quarantined
  // --------------------------------------------------------------------------
  await runTest(
    'R09-A4',
    'A4: Cross-world worldId, gzip bomb > MAX_TX_PAYLOAD_BYTES, and > MAX_PART_DOCS rejected and quarantined',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const wal = new InMemoryWalStorageClient(() => clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);
      const intentQueue = new WalIntentQueue(db, txRunner);
      const multipart = new MultipartRecoveryService(db, txRunner, wal, clock);
      const barrier = new RecoveryBarrierService(db, txRunner, wal, intentQueue, multipart, clock);

      // Subcase 1: Cross-world worldId inside WAL payload
      const lease1 = await leaseMgr.acquireWorldLease({
        worldId: 'w_a4_cross',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      await barrier.completeRecoveryToReady('w_a4_cross', lease1);

      const crossKey = WalKeyBuilder.singlePending('w_a4_cross', lease1.epoch, 0, 'op_cross');
      const { compressed: crossBuf, sha256: crossSha } = encodeGzipJson({
        commitOpId: 'op_cross',
        manifestId: null,
        partIndex: null,
        partCount: null,
        worldId: 'OTHER_WORLD_HIJACK',
        leaseEpoch: lease1.epoch,
        baseWorldRevision: 0,
        spillMode: 'INTENT_BACKED',
        sectorMutations: [{ sectorKey: 'sec_x', data: { bad: true } }],
        playerMutations: [],
      } satisfies FrontierPartPayload);
      await intentQueue.registerUploadPending(lease1, {
        commitOpId: 'op_cross',
        source: 'WAL_SINGLE',
        payloadSha256: crossSha,
        walKey: crossKey,
        baseWorldRevision: 0,
      });
      await wal.putObject(crossKey, crossBuf, 'application/gzip');
      await intentQueue.markWalReady(lease1, 'op_cross');

      db.advanceServerClockMs(95_000);
      clock.advanceMs(95_000);
      const lease1B = await leaseMgr.acquireWorldLease({
        worldId: 'w_a4_cross',
        hostInstanceId: 'inst_B',
        roomId: 'room_B',
      });
      await assert.rejects(() => barrier.completeRecoveryToReady('w_a4_cross', lease1B), WorldQuarantinedError);
      assert.equal(
        db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_a4_cross'))!.worldState,
        'QUARANTINED'
      );

      // Subcase 2: Gzip bomb (small compressed payload expanding > MAX_TX_PAYLOAD_BYTES = 1.5 MiB)
      const lease2 = await leaseMgr.acquireWorldLease({
        worldId: 'w_a4_bomb',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      await barrier.completeRecoveryToReady('w_a4_bomb', lease2);
      const bombRaw = Buffer.alloc(FRONTIER_WORLD_CONSTANTS.MAX_TX_PAYLOAD_BYTES + 256_000, 'A');
      const bombGz = gzipSync(bombRaw); // Compresses to only a few KB!
      const bombSha = computeSha256Hex(bombGz);
      const bombKey = WalKeyBuilder.singlePending('w_a4_bomb', lease2.epoch, 0, 'op_bomb');
      await intentQueue.registerUploadPending(lease2, {
        commitOpId: 'op_bomb',
        source: 'WAL_SINGLE',
        payloadSha256: bombSha,
        walKey: bombKey,
        baseWorldRevision: 0,
      });
      await wal.putObject(bombKey, bombGz, 'application/gzip');
      await intentQueue.markWalReady(lease2, 'op_bomb');

      db.advanceServerClockMs(95_000);
      clock.advanceMs(95_000);
      const lease2B = await leaseMgr.acquireWorldLease({
        worldId: 'w_a4_bomb',
        hostInstanceId: 'inst_B',
        roomId: 'room_B',
      });
      await assert.rejects(() => barrier.completeRecoveryToReady('w_a4_bomb', lease2B), WorldQuarantinedError);

      // Subcase 3: Excessive doc mutations (> MAX_PART_DOCS)
      const lease3 = await leaseMgr.acquireWorldLease({
        worldId: 'w_a4_docs',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      await barrier.completeRecoveryToReady('w_a4_docs', lease3);
      const tooManySectors = Array.from({ length: FRONTIER_WORLD_CONSTANTS.MAX_TX_DOCS + 5 }, (_, i) => ({
        sectorKey: `s_${i}`,
        data: { i },
      }));
      const { compressed: bigBuf, sha256: bigSha } = encodeGzipJson({
        commitOpId: 'op_big',
        manifestId: null,
        partIndex: null,
        partCount: null,
        worldId: 'w_a4_docs',
        leaseEpoch: lease3.epoch,
        baseWorldRevision: 0,
        spillMode: 'INTENT_BACKED',
        sectorMutations: tooManySectors,
        playerMutations: [],
      } satisfies FrontierPartPayload);
      const bigKey = WalKeyBuilder.singlePending('w_a4_docs', lease3.epoch, 0, 'op_big');
      await intentQueue.registerUploadPending(lease3, {
        commitOpId: 'op_big',
        source: 'WAL_SINGLE',
        payloadSha256: bigSha,
        walKey: bigKey,
        baseWorldRevision: 0,
      });
      await wal.putObject(bigKey, bigBuf, 'application/gzip');
      await intentQueue.markWalReady(lease3, 'op_big');

      db.advanceServerClockMs(95_000);
      clock.advanceMs(95_000);
      const lease3B = await leaseMgr.acquireWorldLease({
        worldId: 'w_a4_docs',
        hostInstanceId: 'inst_B',
        roomId: 'room_B',
      });
      await assert.rejects(() => barrier.completeRecoveryToReady('w_a4_docs', lease3B), WorldQuarantinedError);
    }
  );

  // --------------------------------------------------------------------------
  // R10 (M1): Lease expiring during acquireWorldLease or renewWorldLease throws LeaseLostError
  // --------------------------------------------------------------------------
  await runTest(
    'R10-M1',
    'M1: Lease expiring during acquireWorldLease or renewWorldLease throws LeaseLostError without extending deadline',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);

      // Subcase A: GC pause > TTL during acquireWorldLease commit
      db.nextTxFaultQueue.push({
        beforeCommitHook: () => {
          clock.advanceMs(95_000);
        },
      });
      await assert.rejects(
        () =>
          leaseMgr.acquireWorldLease({
            worldId: 'w_m1_acq',
            hostInstanceId: 'inst_A',
            roomId: 'room_A',
            createIfMissingPreset: 'VAST',
          }),
        LeaseLostError
      );

      // Subcase B: GC pause > TTL during renewWorldLease commit -> lease marked lost, deadline NOT extended!
      const lease = await leaseMgr.acquireWorldLease({
        worldId: 'w_m1_ren',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      const prevDeadline = lease.localFenceDeadlineNs;
      db.nextTxFaultQueue.push({
        beforeCommitHook: () => {
          clock.advanceMs(85_000); // crosses localFenceDeadlineNs (TTL 90s - margin 20s = 70s)
        },
      });
      await assert.rejects(() => leaseMgr.renewWorldLease(lease), LeaseLostError);
      assert.equal(lease.isLost(), true);
      assert.equal(lease.localFenceDeadlineNs, prevDeadline);
    }
  );

  // --------------------------------------------------------------------------
  // R11 (M2): RecoveryBarrier rejects QUARANTINED manifestState in Step 5 & avoids 64-pass tight loop
  // --------------------------------------------------------------------------
  await runTest(
    'R11-M2',
    'M2: Step 5 rejects manifestState=QUARANTINED; non-drainable current-epoch UPLOAD_PENDING exits without 64-pass spin',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const wal = new InMemoryWalStorageClient(() => clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);
      const intentQueue = new WalIntentQueue(db, txRunner);
      const multipart = new MultipartRecoveryService(db, txRunner, wal, clock);
      const barrier = new RecoveryBarrierService(db, txRunner, wal, intentQueue, multipart, clock);

      // Subcase 1: manifestState === 'QUARANTINED' MUST block Step 5 with WorldQuarantinedError
      const lease1 = await leaseMgr.acquireWorldLease({
        worldId: 'w_m2_q',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      db.seedDoc(FrontierPaths.activeManifest('w_m2_q'), {
        activeManifestId: 'mf_bad',
        manifestWalKey: WalKeyBuilder.manifestPending('w_m2_q', 1, 0, 'mf_bad'),
        manifestSha256: 'sha',
        manifestState: 'QUARANTINED',
        partCount: 1,
        baseWorldRevision: 0,
        expectedWorldRevision: 1,
        nextPartIndex: 0,
        lastAppliedPartIndex: null,
        startedAtReadTimeMs: db.getServerNowMs(),
        completedAtMs: null,
        quarantineReason: 'INJECTED_QUARANTINE',
      } satisfies ActiveManifestDoc as unknown as Record<string, unknown>);
      await assert.rejects(() => barrier.completeRecoveryToReady('w_m2_q', lease1), WorldQuarantinedError);

      // Subcase 2: Current-epoch UPLOAD_PENDING intent (non-drainable) MUST break immediately (<= 2 passes), not spin 64 passes!
      const lease2 = await leaseMgr.acquireWorldLease({
        worldId: 'w_m2_spin',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      await intentQueue.registerUploadPending(lease2, {
        commitOpId: 'op_cur_epoch_pending',
        source: 'WAL_SINGLE',
        payloadSha256: 'sha_pend',
        walKey: WalKeyBuilder.singlePending('w_m2_spin', lease2.epoch, 0, 'op_cur_epoch_pending'),
        baseWorldRevision: 0,
        allowedWorldStates: ['RECOVERING'],
        requireRecoveryGen: true,
      });

      let queryCalls = 0;
      const origQuery = db.queryCollection.bind(db);
      db.queryCollection = async (...args) => {
        queryCalls += 1;
        return origQuery(...args);
      };
      await assert.rejects(() => barrier.completeRecoveryToReady('w_m2_spin', lease2));
      db.queryCollection = origQuery;
      // 1 pass = 2 queries (UPLOAD_PENDING + WAL_READY) -> must NOT be 64*2 = 128!
      assert.ok(queryCalls <= 6, `Expected bounded queries without 64-pass tight loop, got ${queryCalls}`);
    }
  );

  // --------------------------------------------------------------------------
  // R12 (M3 + B1): EXPLORATION_GATED blocks 4-player split B_OUT_DIRTY, missing===0 recomputes, atomic P1, +820_000 boundary
  // --------------------------------------------------------------------------
  await runTest(
    'R12-M3-B1',
    'M3+B1: 4 players splitting 25 B_OUT_DIRTY blocked in EXPLORATION_GATED; missing===0 recomputes; atomic setColonyP1Chunks; +820_000 -> chunk 512',
    'UNIT',
    () => {
      const clock = new VirtualClock();
      const mgr = new FrontierChunkManager('MAX_SAFE', clock);

      // B1: Closed upper boundary +820_000 MUST map to chunk 512 (never 513), and addPlayer rejects out-of-bounds
      assert.deepEqual(worldPxToChunkCoord(820_000, 820_000), { cx: 512, cy: 512 });
      assert.deepEqual(worldPxToChunkCoord(-820_000, -820_000), { cx: -512, cy: -512 });
      const oobSpawn = mgr.addPlayer('p_oob', { x: 820_001, y: 0 });
      assert.equal(oobSpawn.allowed, false);
      if (!oobSpawn.allowed) assert.equal(oobSpawn.reason, 'WORLD_BOUNDS_EXCEEDED');

      // M3a: 4 players each generate 6–7 B_OUT_DIRTY chunks (total 25 >= 25 -> EXPLORATION_GATED, each < quota 8!)
      assert.equal(mgr.addPlayer('p0', { x: 40_000, y: 40_000 }).allowed, true);
      assert.equal(mgr.addPlayer('p1', { x: -40_000, y: 40_000 }).allowed, true);
      assert.equal(mgr.addPlayer('p2', { x: 40_000, y: -40_000 }).allowed, true);
      assert.equal(mgr.addPlayer('p3', { x: -40_000, y: -40_000 }).allowed, true);

      const walkAndLeaveDirty = (pid: string, startX: number, y: number, steps: number, dir: 1 | -1) => {
        let x = startX;
        for (let s = 0; s < steps; s++) {
          const c = worldPxToChunkCoord(x, y, mgr.bounds);
          const edgeCx = dir === 1 ? c.cx - 2 : c.cx + 2;
          for (let dy = -1; dy <= 1; dy++) {
            mgr.markChunkDirty(chunkKey(edgeCx, c.cy + dy), pid);
          }
          x += dir * 1600;
          clock.advanceMs(4_000);
          const res = mgr.preflightChunkBorderCrossing(pid, { x, y });
          assert.equal(res.allowed, true);
        }
        return x;
      };

      // 2 steps = 6 B_OUT_DIRTY each for p0,p1,p2 (18); p3 does 2 steps + 1 extra chunk = 25 total!
      const p0x = walkAndLeaveDirty('p0', 40_000, 40_000, 2, 1);
      walkAndLeaveDirty('p1', -40_000, 40_000, 2, -1);
      walkAndLeaveDirty('p2', 40_000, -40_000, 2, 1);
      const p3x = walkAndLeaveDirty('p3', -40_000, -40_000, 2, -1);
      // Leave 1 more dirty chunk from p3 -> total B_OUT_DIRTY = 25 (p0:6, p1:6, p2:6, p3:7 -> ALL < soft quota 8!)
      const p3c = worldPxToChunkCoord(p3x, -40_000, mgr.bounds);
      mgr.markChunkDirty(chunkKey(p3c.cx + 2, p3c.cy), 'p3');
      clock.advanceMs(4_000);
      assert.equal(mgr.preflightChunkBorderCrossing('p3', { x: p3x - 1600, y: -40_000 }).allowed, true);

      const gatedSnap = mgr.getAccountingSnapshot();
      assert.equal(gatedSnap.dirtyOutsidePinned, 25);
      assert.equal(gatedSnap.backpressureState, 'EXPLORATION_GATED');

      // Now p0 (who only has 6 < 8 dirty chunks AND plenty of tokens!) tries to load new chunks -> MUST BE BLOCKED!
      clock.advanceMs(4_000);
      const blocked = mgr.preflightChunkBorderCrossing('p0', { x: p0x + 1600, y: 40_000 });
      assert.equal(blocked.allowed, false);
      if (!blocked.allowed) assert.equal(blocked.reason, 'DIRTY_BACKLOG_HARD_CAP_GATE');

      // M3b: Atomic setColonyP1Chunks — failing call MUST preserve previous P1 set intact
      const mgr2 = new FrontierChunkManager('COMPACT', clock);
      mgr2.setColonyP1Chunks([{ cx: 0, cy: 0 }, { cx: 1, cy: 0 }]);
      assert.equal(mgr2.getAccountingSnapshot().p1OnlyChunks, 2);
      assert.throws(() =>
        mgr2.setColonyP1Chunks([
          { cx: 5, cy: 5 },
          { cx: 999, cy: 999 }, // out of COMPACT bounds -> throws BEFORE mutating!
        ])
      );
      assert.equal(mgr2.getAccountingSnapshot().p1OnlyChunks, 2);
      assert.equal(mgr2.classifyChunk(chunkKey(0, 0)), 'B_P1_CLEAN');
      assert.equal(mgr2.classifyChunk(chunkKey(5, 5)), null);

      // M3c: Moving within already-loaded chunks (missing.length === 0) that drops a dirty chunk out of P0
      // MUST recompute backpressure immediately!
      const mgr3 = new FrontierChunkManager('STANDARD', clock);
      assert.equal(mgr3.addPlayer('pa', { x: 0, y: 0 }).allowed, true);
      // Preload column cx=3 so moving east to x=1600 has missing.length === 0
      mgr3.tryPreloadCleanP2([{ cx: 3, cy: -1 }, { cx: 3, cy: 0 }, { cx: 3, cy: 1 }]);
      for (let dy = -1; dy <= 1; dy++) mgr3.markChunkDirty(chunkKey(-2, dy), 'pa');
      const moveLoadedOnly = mgr3.preflightChunkBorderCrossing('pa', { x: 1600, y: 0 });
      assert.equal(moveLoadedOnly.allowed, true);
      if (moveLoadedOnly.allowed) assert.equal(moveLoadedOnly.loadedNewChunks.length, 0);
      assert.equal(mgr3.getAccountingSnapshot().dirtyOutsidePinned, 3);
    }
  );

  // --------------------------------------------------------------------------
  // R13 (M4): FrontierRoomAdmissionController orphan TTL, shutdownInFlight lock, failed shutdown lock
  // --------------------------------------------------------------------------
  await runTest(
    'R13-M4',
    'M4: Orphan reservation expires after TTL; shutdownInFlight blocks admission; failed shutdown keeps reservation locked',
    'UNIT',
    async () => {
      const clock = new VirtualClock();
      let currentBytes = 200 * MIB_BYTES;
      let oomEvents = 0;
      const fs: FileSystemReader = {
        readText(path: string): string | null {
          if (path === '/sys/fs/cgroup/memory.current') return String(currentBytes);
          if (path === '/sys/fs/cgroup/memory.max') return String(512 * MIB_BYTES);
          if (path === '/sys/fs/cgroup/memory.events') return `high 0\nmax 0\noom ${oomEvents}\noom_kill 0`;
          return null;
        },
      };
      const procMem: ProcessMemoryProvider = {
        memoryUsage: () => ({
          rss: 120 * MIB_BYTES,
          heapTotal: 60 * MIB_BYTES,
          heapUsed: 40 * MIB_BYTES,
          external: 4 * MIB_BYTES,
          arrayBuffers: 2 * MIB_BYTES,
        }),
        heapSizeLimit: () => 256 * MIB_BYTES,
      };

      const monitor = new ContainerMemoryMonitor({ fsReader: fs, procMem, clock, isProduction: true });
      const admission = new FrontierRoomAdmissionController(monitor, {
        maxRoomsCap: 2,
        clock,
        unattachedReservationTtlMs: 5_000,
      });

      // Subcase A: Orphan unattached reservation expires after 5_000 ms monotonic TTL
      const orphan = admission.tryAdmitRoom('room_orphan', 'w_orphan');
      assert.equal(orphan.admitted, true);
      assert.equal(admission.getActiveRoomCount(), 1);
      clock.advanceMs(5_001);
      assert.equal(admission.getActiveRoomCount(), 0);
      if (orphan.admitted) {
        assert.throws(() =>
          admission.attachRoomHooks(orphan.reservationId, {
            roomId: 'room_orphan',
            worldId: 'w_orphan',
            getLoadedChunkCount: () => 15,
            getDirtyChunkCount: () => 0,
            getEstimatedResidentBytes: () => 10 * MIB_BYTES,
            onMemoryPressureChange: () => {},
            performProtectiveShutdown: async () => ({ flushedDirty: true, remainingDirty: 0 }),
          })
        );
      }

      // Subcase B: shutdownInFlight blocks admission + failed shutdown (remainingDirty > 0) keeps reservation locked!
      const admitted = admission.tryAdmitRoom('room_sticky', 'w_sticky');
      assert.equal(admitted.admitted, true);
      let releaseShutdown!: () => void;
      const shutdownGate = new Promise<void>((r) => {
        releaseShutdown = r;
      });
      if (admitted.admitted) {
        admission.attachRoomHooks(admitted.reservationId, {
          roomId: 'room_sticky',
          worldId: 'w_sticky',
          getLoadedChunkCount: () => 40,
          getDirtyChunkCount: () => 5,
          getEstimatedResidentBytes: () => 30 * MIB_BYTES,
          onMemoryPressureChange: () => {},
          performProtectiveShutdown: async () => {
            await shutdownGate;
            return { flushedDirty: false, remainingDirty: 5 };
          },
        });
      }

      monitor.sample();
      oomEvents = 1; // Triggers EMERGENCY
      const evalPromise = admission.evaluateAndCoordinate();
      // While shutdown is in flight, even if memory drops, tryAdmitRoom MUST be rejected!
      const blockedDuringShutdown = admission.tryAdmitRoom('room_new', 'w_new');
      assert.equal(blockedDuringShutdown.admitted, false);
      if (!blockedDuringShutdown.admitted) {
        assert.equal(blockedDuringShutdown.reason, 'FRONTIER_MEMORY_PRESSURE');
      }

      releaseShutdown();
      const evalRes = await evalPromise;
      assert.equal(evalRes.shutdownTriggeredRoomId, 'room_sticky');
      assert.equal(evalRes.shutdownCompletedCleanly, false);
      // Reservation MUST still be held and marked failed!
      assert.equal(admission.getActiveRoomCount(), 1);
      assert.deepEqual(admission.getFailedShutdownRoomIds(), ['room_sticky']);
    }
  );

  // --------------------------------------------------------------------------
  // R14 (M5 + B4): Monotonic timers immune to wall-clock jump; cgroup v1 under_oom=1 & /proc/self/cgroup subpath
  // --------------------------------------------------------------------------
  await runTest(
    'R14-M5-B4',
    'M5+B4: Wall-clock NTP jumps do not distort hysteresis/sustain timers; cgroup v1 under_oom=1 immediate EMERGENCY; /proc/self/cgroup subpath',
    'UNIT',
    () => {
      // B4a: /proc/self/cgroup subpath resolution
      const dirs = resolveCgroupCandidateDirs(
        '0::/kubepods.slice/pod123/container456\n5:memory:/docker/abc123\n'
      );
      assert.equal(dirs.v2Dirs[0], '/sys/fs/cgroup/kubepods.slice/pod123/container456');
      assert.equal(dirs.v2Dirs[1], '/sys/fs/cgroup');
      assert.equal(dirs.v1MemoryDirs[0], '/sys/fs/cgroup/memory/docker/abc123');
      assert.equal(dirs.v1MemoryDirs[1], '/sys/fs/cgroup/memory');

      // B4b: cgroup v1 under_oom=1 ALREADY set on sample #1 (via subpath!) -> immediate EMERGENCY
      const clock = new VirtualClock();
      const v1SubpathFs: FileSystemReader = {
        readText(path: string): string | null {
          if (path === '/proc/self/cgroup') return '4:memory:/docker/c1\n';
          if (path === '/sys/fs/cgroup/memory/docker/c1/memory.usage_in_bytes') return String(300 * MIB_BYTES);
          if (path === '/sys/fs/cgroup/memory/docker/c1/memory.limit_in_bytes') return String(512 * MIB_BYTES);
          if (path === '/sys/fs/cgroup/memory/docker/c1/memory.oom_control') return 'oom_kill_disable 0\nunder_oom 1\noom_kill 0';
          if (path === '/sys/fs/cgroup/memory/docker/c1/memory.failcnt') return '0';
          return null;
        },
      };
      const procMem: ProcessMemoryProvider = {
        memoryUsage: () => ({
          rss: 100 * MIB_BYTES,
          heapTotal: 50 * MIB_BYTES,
          heapUsed: 30 * MIB_BYTES,
          external: 2 * MIB_BYTES,
          arrayBuffers: 1 * MIB_BYTES,
        }),
        heapSizeLimit: () => 256 * MIB_BYTES,
      };
      const v1Mon = new ContainerMemoryMonitor({ fsReader: v1SubpathFs, procMem, clock, isProduction: true });
      const s1 = v1Mon.sample();
      assert.equal(s1.cgroupVersion, 'v1');
      assert.equal(s1.pressureState, 'EMERGENCY');

      // M5: Wall-clock jump (+1 hour) MUST NOT prematurely fire emergencySustainMs or hysteresisMs!
      let memBytes = 460 * MIB_BYTES; // ~90% >= 87% emergThr
      const v2Fs: FileSystemReader = {
        readText(path: string): string | null {
          if (path === '/sys/fs/cgroup/memory.current') return String(memBytes);
          if (path === '/sys/fs/cgroup/memory.max') return String(512 * MIB_BYTES);
          if (path === '/sys/fs/cgroup/memory.events') return 'high 0\nmax 0\noom 0\noom_kill 0';
          return null;
        },
      };
      const mon = new ContainerMemoryMonitor({
        fsReader: v2Fs,
        procMem,
        clock,
        isProduction: true,
        emergencySustainMs: 3_000,
        hysteresisMs: 10_000,
      });
      assert.equal(mon.sample().pressureState, 'CRITICAL'); // starts emergency sustain timer
      clock.jumpWallClockOnlyMs(3_600_000); // +1 hour NTP jump (monotonic unchanged!)
      assert.equal(mon.sample().pressureState, 'CRITICAL'); // MUST NOT escalate to EMERGENCY yet!
      clock.advanceMs(3_100); // real monotonic 3.1s
      assert.equal(mon.sample().pressureState, 'EMERGENCY');

      // Backward wall-clock jump (-1 hour) MUST NOT stall hysteresis recovery
      memBytes = 200 * MIB_BYTES;
      mon.sample();
      clock.jumpWallClockOnlyMs(-3_600_000);
      clock.advanceMs(10_500);
      assert.equal(mon.sample().pressureState, 'OK');
    }
  );

  // --------------------------------------------------------------------------
  // R15 (M6): firestore.indexes.json defines exact 3 composite indexes
  // --------------------------------------------------------------------------
  await runTest(
    'R15-M6',
    'M6: firestore.indexes.json defines exact 3 composite indexes matching WalIntentQueue and WalLedgerReconciler',
    'UNIT',
    () => {
      const idxPath = resolve(process.cwd(), 'firestore.indexes.json');
      const parsed = JSON.parse(readFileSync(idxPath, 'utf8')) as {
        indexes: Array<{
          collectionGroup: string;
          queryScope: string;
          fields: Array<{ fieldPath: string; order: string }>;
        }>;
      };
      assert.ok(Array.isArray(parsed.indexes));
      assert.equal(parsed.indexes.length, 3);

      const sigs = parsed.indexes.map(
        (idx) =>
          `${idx.collectionGroup}:${idx.queryScope}:${idx.fields.map((f) => `${f.fieldPath}:${f.order}`).join(',')}`
      );
      assert.ok(sigs.includes('wal_ops:COLLECTION:status:ASCENDING,baseWorldRevision:ASCENDING,sequence:ASCENDING'));
      assert.ok(sigs.includes('applied_ops:COLLECTION:walDeletedConfirmed:ASCENDING,appliedAtReadTimeMs:ASCENDING'));
      assert.ok(sigs.includes('applied_ops:COLLECTION:walDeletedConfirmed:ASCENDING,worldRevisionAfter:ASCENDING'));
    }
  );

  // --------------------------------------------------------------------------
  // R16 (M7 + B2 + B3 + B5 + B6): Orphan GC lease fence, 1x part download, Rama A activeManifestId, safe IDs, Step 2a SHA check
  // --------------------------------------------------------------------------
  await runTest(
    'R16-M7-B2-B3-B5-B6',
    'M7+B2+B3+B5+B6: cleanOrphanParts rejects lost lease; parts downloaded 1x; Rama A activeManifestId; WalKeyBuilder path-traversal guard; Step 2a SHA check',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const wal = new InMemoryWalStorageClient(() => clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);
      const intentQueue = new WalIntentQueue(db, txRunner);
      const multipart = new MultipartRecoveryService(db, txRunner, wal, clock);
      const barrier = new RecoveryBarrierService(db, txRunner, wal, intentQueue, multipart, clock);
      const reconciler = new WalLedgerReconciler(db, txRunner, wal, clock);

      // B5: Path traversal IDs rejected
      assert.throws(() => assertSafeFrontierId('worldId', '../escape'), WalPayloadValidationError);
      assert.throws(() => WalKeyBuilder.singlePending('w/bad', 1, 0, 'op1'), WalPayloadValidationError);
      assert.throws(() => WalKeyBuilder.manifestPart('w1', 'mf..bad', 0), WalPayloadValidationError);

      // M7: cleanOrphanParts rejects lost lease
      const lostLease = await leaseMgr.acquireWorldLease({
        worldId: 'w_r16_lost',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      lostLease.markLostAndFreeze('LOST_FOR_M7_TEST');
      await assert.rejects(() => reconciler.cleanOrphanParts('w_r16_lost', lostLease), LeaseLostError);

      const lease = await leaseMgr.acquireWorldLease({
        worldId: 'w_r16',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });

      // B2 + B3: Seed prior FINALIZED active_manifest with old startedAtReadTimeMs, then replay new 2-part manifest ->
      // each part downloaded strictly ONCE (getObjectCallCountByKey === 1) & Rama A uses new serverReadMs!
      db.seedDoc(FrontierPaths.activeManifest('w_r16'), {
        activeManifestId: 'old_manifest',
        manifestWalKey: WalKeyBuilder.manifestPending('w_r16', 1, 0, 'old_manifest'),
        manifestSha256: 'old_sha',
        manifestState: 'FINALIZED',
        partCount: 1,
        baseWorldRevision: 0,
        expectedWorldRevision: 1,
        nextPartIndex: 1,
        lastAppliedPartIndex: 0,
        startedAtReadTimeMs: 12345,
        completedAtMs: 12346,
      } satisfies ActiveManifestDoc as unknown as Record<string, unknown>);

      const mfId = 'mf_new_b2_b3';
      const p0 = makePartPayload('w_r16', mfId, 0, 2, 1, 0);
      const p1 = makePartPayload('w_r16', mfId, 1, 2, 1, 0);
      const { manifestWalKey: mfKey, manifest: mfUploaded } = await multipart.uploadMultipartManifest({
        worldId: 'w_r16',
        manifestId: mfId,
        leaseEpoch: 1,
        baseWorldRevision: 0,
        spillMode: 'INTENT_BACKED',
        parts: [p0, p1],
      });
      const k0 = mfUploaded.parts[0].key;
      const k1 = mfUploaded.parts[1].key;

      const replayRes = await multipart.applyMultipartManifest('w_r16', mfKey, lease);
      assert.equal(replayRes.finalized, true);
      assert.equal(wal.getObjectCallCountByKey.get(k0), 1, 'Part 0 MUST be downloaded strictly ONCE');
      assert.equal(wal.getObjectCallCountByKey.get(k1), 1, 'Part 1 MUST be downloaded strictly ONCE');
      const finalizedAm = db.getRawDoc<ActiveManifestDoc>(FrontierPaths.activeManifest('w_r16'))!;
      assert.notEqual(finalizedAm.startedAtReadTimeMs, 12345); // B3: Did NOT inherit prior finalized manifest timestamp!

      // B6: Step 2a residual WAL with mismatched SHA-256 vs applied_ops -> quarantined (NOT silently deleted!)
      const leaseB6 = await leaseMgr.acquireWorldLease({
        worldId: 'w_b6',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      db.seedDoc(
        FrontierPaths.appliedOp('w_b6', 'op_b6'),
        FrontierLedger.buildRecord({
          commitOpId: 'op_b6',
          manifestId: null,
          partIndex: null,
          partCount: null,
          payloadSha256: 'expected_sha_abc',
          worldRevisionBefore: 0,
          worldRevisionAfter: 1,
          leaseEpoch: 1,
          source: 'WAL_REPLAY',
          appliedAtReadTimeMs: db.getServerNowMs(),
          walKey: null,
        }) as unknown as Record<string, unknown>
      );
      const residKey = WalKeyBuilder.singlePending('w_b6', 1, 0, 'op_b6');
      await wal.putObject(residKey, Buffer.from('different_bytes'), 'application/gzip', {
        commitOpId: 'op_b6',
        worldId: 'w_b6',
        leaseEpoch: '1',
        baseWorldRevision: '0',
        payloadSha256: 'MISMATCHED_SHA_XYZ',
        spillMode: 'EMERGENCY_QUOTA_SPILL',
      });
      await assert.rejects(() => barrier.completeRecoveryToReady('w_b6', leaseB6), WorldQuarantinedError);
      assert.equal(
        db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_b6'))!.worldState,
        'QUARANTINED'
      );
    }
  );

  // --------------------------------------------------------------------------
  // R17 (M8): RECONCILED_ALREADY_APPLIED local fence check & WalIntentQueue idempotent SHA mismatch
  // --------------------------------------------------------------------------
  await runTest(
    'R17-M8',
    'M8: RECONCILED_ALREADY_APPLIED freezes lease if local fence crossed; WalIntentQueue rejects idempotent SHA mismatch',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);
      const intentQueue = new WalIntentQueue(db, txRunner);

      const lease = await leaseMgr.acquireWorldLease({
        worldId: 'w_m8',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      await db.updateDoc(FrontierPaths.worldHeader('w_m8'), { worldState: 'READY' });

      // Subcase A: WalIntentQueue idempotent retry with different payloadSha256 throws WalPayloadValidationError
      const walKey = WalKeyBuilder.singlePending('w_m8', lease.epoch, 0, 'op_idem');
      await intentQueue.registerUploadPending(lease, {
        commitOpId: 'op_idem',
        source: 'WAL_SINGLE',
        payloadSha256: 'sha_original',
        walKey,
        baseWorldRevision: 0,
      });
      await assert.rejects(
        () =>
          intentQueue.registerUploadPending(lease, {
            commitOpId: 'op_idem',
            source: 'WAL_SINGLE',
            payloadSha256: 'sha_DIFFERENT',
            walKey,
            baseWorldRevision: 0,
          }),
        WalPayloadValidationError
      );

      // Subcase B: RECONCILED_ALREADY_APPLIED when local fence has already crossed -> marks lease lost & throws LeaseLostError!
      db.nextTxFaultQueue.push({
        dropResponseAfterCommitWithCode: 14,
        beforeCommitHook: () => {
          clock.advanceMs(75_000); // crosses localFenceDeadlineNs during commit/reconciliation!
        },
      });
      const reconOutcome = await txRunner.runProtectedTx(
        lease,
        {
          allowedWorldStates: ['READY'],
          requireRecoveryGen: false,
        },
        {
          readAndValidate: async () => ({}),
          stageWrites: (tx, _ctx, worldSnap) => {
            tx.create(
              FrontierPaths.appliedOp('w_m8', 'op_m8_rec'),
              FrontierLedger.buildRecord({
                commitOpId: 'op_m8_rec',
                manifestId: null,
                partIndex: null,
                partCount: null,
                payloadSha256: 'sha_m8',
                worldRevisionBefore: 0,
                worldRevisionAfter: 1,
                leaseEpoch: lease.epoch,
                source: 'LIVE',
                appliedAtReadTimeMs: worldSnap.readTime.toMillis(),
                walKey: null,
              }) as unknown as Record<string, unknown>
            );
          },
        },
        {
          commitOpId: 'op_m8_rec',
          manifestId: null,
          partIndex: null,
          partCount: null,
          payloadSha256: 'sha_m8',
          worldRevisionBefore: 0,
          worldRevisionAfter: 1,
          currentLeaseEpoch: lease.epoch,
        }
      );
      assert.equal(reconOutcome.status, 'RECONCILED_ALREADY_APPLIED');
      assert.equal(lease.isLost(), true);
      // Any subsequent operation on the now-frozen lease MUST immediately fail with LeaseLostError
      await assert.rejects(
        () =>
          txRunner.runProtectedTx(
            lease,
            { allowedWorldStates: ['READY'], requireRecoveryGen: false },
            { readAndValidate: async () => ({}), stageWrites: () => {} }
          ),
        LeaseLostError
      );
    }
  );

  // ==========================================================================
  // PHASE 1.2 SUITE (R18–R23): N1–N5 & FULL INTEGRATED WAL_MULTIPART RECOVERY
  // ==========================================================================

  // --------------------------------------------------------------------------
  // R18 (N1): MultipartRecoveryService.quarantineWorldAndManifest propagates errors
  //           and NEVER reports WorldQuarantinedError unless quarantine durably committed
  // --------------------------------------------------------------------------
  await runTest(
    'R18-N1',
    'N1: quarantineWorldAndManifest propagates LeaseLostError & transient Firestore errors without false WorldQuarantinedError',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const wal = new InMemoryWalStorageClient(() => clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);
      const multipart = new MultipartRecoveryService(db, txRunner, wal, clock);

      // Subcase A: Host A loses lease to Host B before quarantine TX -> MUST throw LeaseLostError (NOT WorldQuarantinedError)
      const leaseA = await leaseMgr.acquireWorldLease({
        worldId: 'w_n1_a',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      const corruptKey = WalKeyBuilder.manifestPending('w_n1_a', 1, 0, 'mf_corrupt_n1');
      await wal.putObject(corruptKey, Buffer.from('{not valid json', 'utf8'), 'application/json');

      // Lease A expires and Host B takes over epoch 2
      db.advanceServerClockMs(95_000);
      clock.advanceMs(95_000);
      const leaseB = await leaseMgr.acquireWorldLease({
        worldId: 'w_n1_a',
        hostInstanceId: 'inst_B',
        roomId: 'room_B',
      });
      assert.equal(leaseB.epoch, 2);

      const commitsBeforeStaleA = db.getCommitCount();
      await assert.rejects(
        () => multipart.applyMultipartManifest('w_n1_a', corruptKey, leaseA),
        LeaseLostError
      );
      assert.equal(leaseA.isLost(), true);
      assert.equal(db.getCommitCount(), commitsBeforeStaleA); // 0 writes from stale Host A
      const headerAfterStaleA = db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_n1_a'))!;
      assert.equal(headerAfterStaleA.worldState, 'RECOVERING'); // NOT quarantined!
      assert.equal(headerAfterStaleA.hostInstanceId, 'inst_B');

      // Subcase B: Active Host B encounters transient Firestore UNAVAILABLE (code 14) on quarantine TX
      // -> MUST propagate Firestore error (NOT false WorldQuarantinedError), world stays RECOVERING!
      for (let i = 0; i < 6; i++) {
        db.nextTxFaultQueue.push({ rejectBeforeCommitWithCode: 14 });
      }
      await assert.rejects(
        () => multipart.applyMultipartManifest('w_n1_a', corruptKey, leaseB),
        (err: unknown) => !(err instanceof WorldQuarantinedError) && (err as { code?: number })?.code === 14
      );
      db.nextTxFaultQueue = [];
      assert.equal(
        db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_n1_a'))!.worldState,
        'RECOVERING'
      );

      // Subcase C: Once Firestore recovers, quarantine commits durably AND THEN throws WorldQuarantinedError!
      await assert.rejects(
        () => multipart.applyMultipartManifest('w_n1_a', corruptKey, leaseB),
        WorldQuarantinedError
      );
      const headerAfterRealQ = db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_n1_a'))!;
      assert.equal(headerAfterRealQ.worldState, 'QUARANTINED');
      const amAfterRealQ = db.getRawDoc<ActiveManifestDoc>(FrontierPaths.activeManifest('w_n1_a'))!;
      assert.equal(amAfterRealQ.manifestState, 'QUARANTINED');
    }
  );

  // --------------------------------------------------------------------------
  // R19 (N2): LeaseManager.acquireWorldLease enforces bounded timeoutMs (single attempt, no false acquire)
  // --------------------------------------------------------------------------
  await runTest(
    'R19-N2',
    'N2: acquireWorldLease passes bounded timeoutMs (<= opMaxDurationMs), single attempt, never confirms on timeout',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);

      // Spy on timeoutMs passed to runSingleAttemptTransaction
      const observedTimeouts: Array<number | undefined> = [];
      let txAttempts = 0;
      const origRunTx = db.runSingleAttemptTransaction.bind(db);
      db.runSingleAttemptTransaction = async <TResult>(
        fn: Parameters<typeof origRunTx<TResult>>[0],
        options?: { timeoutMs?: number }
      ) => {
        txAttempts += 1;
        observedTimeouts.push(options?.timeoutMs);
        return origRunTx(fn, options);
      };

      // Subcase A: Requesting oversized timeoutMs (999_999) is strictly clamped to <= profile.opMaxDurationMs (12_000)
      const leaseOk = await leaseMgr.acquireWorldLease({
        worldId: 'w_n2_clamp',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
        acquireTimeoutMs: 999_999,
      });
      assert.equal(leaseOk.epoch, 1);
      assert.equal(txAttempts, 1);
      assert.equal(observedTimeouts[0], 12_000);

      // Subcase B: Stalled acquire RPC exceeds acquireTimeoutMs -> throws TransactionTimeoutError,
      // fires onFreeze('ACQUIRE_RPC_TIMEOUT'), makes strictly 1 attempt, returns NO handle!
      let freezeReason: string | null = null;
      db.nextTxFaultQueue.push({ delayBeforeCommitMs: 60 });
      await assert.rejects(
        () =>
          leaseMgr.acquireWorldLease({
            worldId: 'w_n2_timeout',
            hostInstanceId: 'inst_B',
            roomId: 'room_B',
            createIfMissingPreset: 'VAST',
            acquireTimeoutMs: 20,
            onFreeze: (r) => {
              freezeReason = r;
            },
          }),
        TransactionTimeoutError
      );
      assert.equal(txAttempts, 2); // Strictly 1 attempt for w_n2_timeout (no blind retry!)
      assert.equal(observedTimeouts[1], 20);
      assert.equal(freezeReason, 'ACQUIRE_RPC_TIMEOUT');
      // Wait for stalled background promise to settle cleanly (zero unhandledRejection)
      await new Promise((r) => setTimeout(r, 80));
      db.runSingleAttemptTransaction = origRunTx;
    }
  );

  // --------------------------------------------------------------------------
  // R20 (N3): RecoveryBarrierService Step 2a canonical manifest SHA-256 verification
  // --------------------------------------------------------------------------
  await runTest(
    'R20-N3',
    'N3: Step 2a verifies canonical SHA-256 of residual .manifest.json (zero false positives without S3 metadata; rejects tampered body)',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const wal = new InMemoryWalStorageClient(() => clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);
      const intentQueue = new WalIntentQueue(db, txRunner);
      const multipart = new MultipartRecoveryService(db, txRunner, wal, clock);
      const barrier = new RecoveryBarrierService(db, txRunner, wal, intentQueue, multipart, clock);

      // Subcase A: Valid residual .manifest.json in pending/ with EMPTY S3 metadata payloadSha256
      // whose mp_{id}_FINAL already exists in applied_ops -> MUST verify canonical SHA-256, delete cleanly, open READY!
      const leaseA = await leaseMgr.acquireWorldLease({
        worldId: 'w_n3_ok',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      const partsA = [0, 1].map((i) => makePartPayload('w_n3_ok', 'mf_n3_ok', i, 2, 1, 0));
      const { manifestWalKey: mfKeyA, manifest: mfA } = await multipart.uploadMultipartManifest({
        worldId: 'w_n3_ok',
        manifestId: 'mf_n3_ok',
        leaseEpoch: 1,
        baseWorldRevision: 0,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
        parts: partsA,
      });
      // Re-write manifest object with empty payloadSha256 metadata to simulate stripped S3 custom metadata
      await wal.putObject(mfKeyA, Buffer.from(JSON.stringify(mfA), 'utf8'), 'application/json', {
        commitOpId: 'mf_n3_ok',
        worldId: 'w_n3_ok',
        leaseEpoch: '1',
        baseWorldRevision: '0',
        payloadSha256: '',
        spillMode: 'EMERGENCY_QUOTA_SPILL',
      });
      // Seed applied_ops/mp_mf_n3_ok_FINAL with canonical manifestSha256
      const finalOpIdA = FrontierPaths.multipartFinalOpId('mf_n3_ok');
      db.seedDoc(
        FrontierPaths.appliedOp('w_n3_ok', finalOpIdA),
        FrontierLedger.buildRecord({
          commitOpId: finalOpIdA,
          manifestId: 'mf_n3_ok',
          partIndex: 2,
          partCount: 2,
          payloadSha256: mfA.manifestSha256,
          worldRevisionBefore: 2,
          worldRevisionAfter: 2,
          leaseEpoch: 1,
          source: 'MULTIPART_FINAL',
          appliedAtReadTimeMs: db.getServerNowMs(),
          walKey: mfKeyA,
        }) as unknown as Record<string, unknown>
      );
      await db.updateDoc(FrontierPaths.worldHeader('w_n3_ok'), { worldRevision: 2 });

      const resA = await barrier.completeRecoveryToReady('w_n3_ok', leaseA);
      assert.equal(resA.status, 'READY');
      assert.equal(wal.hasRawKey(mfKeyA), false); // Cleanly verified & deleted, ZERO false positive!
      assert.equal(
        db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_n3_ok'))!.worldState,
        'READY'
      );

      // Subcase B: Tampered residual .manifest.json body EVEN WITH S3 metadata forged to match ledger -> MUST quarantine!
      const leaseB = await leaseMgr.acquireWorldLease({
        worldId: 'w_n3_tamper',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      const partsB = [0, 1].map((i) => makePartPayload('w_n3_tamper', 'mf_n3_bad', i, 2, 1, 0));
      const { manifestWalKey: mfKeyB, manifest: mfB } = await multipart.uploadMultipartManifest({
        worldId: 'w_n3_tamper',
        manifestId: 'mf_n3_bad',
        leaseEpoch: 1,
        baseWorldRevision: 0,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
        parts: partsB,
      });
      const tamperedManifest = {
        ...mfB,
        parts: mfB.parts.map((p, idx) => (idx === 0 ? { ...p, sha256: 'forged_part_sha' } : p)),
      };
      // Sanity check: canonical hash of tampered body differs from ledger's mfB.manifestSha256
      const { manifestSha256: _ignored, ...tamperedRest } = tamperedManifest;
      assert.notEqual(computeCanonicalManifestSha256(tamperedRest), mfB.manifestSha256);

      // Forge S3 metadata payloadSha256 to match ledger so ONLY body cryptographic check catches it!
      await wal.putObject(
        mfKeyB,
        Buffer.from(JSON.stringify(tamperedManifest), 'utf8'),
        'application/json',
        {
          commitOpId: 'mf_n3_bad',
          worldId: 'w_n3_tamper',
          leaseEpoch: '1',
          baseWorldRevision: '0',
          payloadSha256: mfB.manifestSha256,
          spillMode: 'EMERGENCY_QUOTA_SPILL',
        }
      );
      const finalOpIdB = FrontierPaths.multipartFinalOpId('mf_n3_bad');
      db.seedDoc(
        FrontierPaths.appliedOp('w_n3_tamper', finalOpIdB),
        FrontierLedger.buildRecord({
          commitOpId: finalOpIdB,
          manifestId: 'mf_n3_bad',
          partIndex: 2,
          partCount: 2,
          payloadSha256: mfB.manifestSha256,
          worldRevisionBefore: 2,
          worldRevisionAfter: 2,
          leaseEpoch: 1,
          source: 'MULTIPART_FINAL',
          appliedAtReadTimeMs: db.getServerNowMs(),
          walKey: mfKeyB,
        }) as unknown as Record<string, unknown>
      );

      await assert.rejects(() => barrier.completeRecoveryToReady('w_n3_tamper', leaseB), WorldQuarantinedError);
      assert.equal(
        db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_n3_tamper'))!.worldState,
        'QUARANTINED'
      );
      assert.equal((await wal.listPrefix('quarantine/w_n3_tamper/')).length, 1);
    }
  );

  // --------------------------------------------------------------------------
  // R21 (N4): Historical EMERGENCY_QUOTA_SPILL in [floor, worldRevision) missing from applied_ops -> QUARANTINED
  // --------------------------------------------------------------------------
  await runTest(
    'R21-N4',
    'N4: Unapplied historical EMERGENCY_QUOTA_SPILL with floor <= objBaseRev < worldRevision quarantines safely; < floor fences to late_fenced/',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const wal = new InMemoryWalStorageClient(() => clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);
      const intentQueue = new WalIntentQueue(db, txRunner);
      const multipart = new MultipartRecoveryService(db, txRunner, wal, clock);
      const barrier = new RecoveryBarrierService(db, txRunner, wal, intentQueue, multipart, clock);

      // Subcase A: worldRevision = 3, idempotencyFloorRevision = 0, unapplied EMERGENCY_QUOTA_SPILL at baseRev = 1
      const leaseA1 = await leaseMgr.acquireWorldLease({
        worldId: 'w_n4_conflict',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      await barrier.completeRecoveryToReady('w_n4_conflict', leaseA1);
      await db.updateDoc(FrontierPaths.worldHeader('w_n4_conflict'), {
        worldRevision: 3,
        idempotencyFloorRevision: 0,
      });

      const conflictKey = WalKeyBuilder.singlePending('w_n4_conflict', leaseA1.epoch, 1, 'op_hist_conflict');
      const { compressed: cBuf, sha256: cSha } = encodeGzipJson({
        commitOpId: 'op_hist_conflict',
        manifestId: null,
        partIndex: null,
        partCount: null,
        worldId: 'w_n4_conflict',
        leaseEpoch: leaseA1.epoch,
        baseWorldRevision: 1,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
        sectorMutations: [{ sectorKey: 'sec_hist', data: { lostIfDiscarded: true } }],
        playerMutations: [],
      } satisfies FrontierPartPayload);
      await wal.putObject(conflictKey, cBuf, 'application/gzip', {
        commitOpId: 'op_hist_conflict',
        worldId: 'w_n4_conflict',
        leaseEpoch: String(leaseA1.epoch),
        baseWorldRevision: '1',
        payloadSha256: cSha,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
      });

      db.advanceServerClockMs(95_000);
      clock.advanceMs(95_000);
      const leaseB1 = await leaseMgr.acquireWorldLease({
        worldId: 'w_n4_conflict',
        hostInstanceId: 'inst_B',
        roomId: 'room_B',
      });

      await assert.rejects(
        () => barrier.completeRecoveryToReady('w_n4_conflict', leaseB1),
        WorldQuarantinedError
      );
      const hdrConflict = db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader('w_n4_conflict'))!;
      assert.equal(hdrConflict.worldState, 'QUARANTINED');
      assert.ok(hdrConflict.quarantineReason?.includes('EMERGENCY_SPILL_UNAPPLIED_HISTORICAL_REV_CONFLICT'));
      assert.equal(hdrConflict.worldRevision, 3); // Neither overwritten nor advanced inconsistently!
      assert.equal(db.getRawDoc(FrontierPaths.sector('w_n4_conflict', 'sec_hist')), undefined);
      // Preserved in quarantine/, NEVER silently discarded into late_fenced/!
      assert.equal((await wal.listPrefix('quarantine/w_n4_conflict/')).length, 1);
      assert.equal((await wal.listPrefix('late_fenced/w_n4_conflict/')).length, 0);

      // Subcase B: EMERGENCY_QUOTA_SPILL strictly below committed idempotencyFloorRevision (0 < floor 2) -> late_fenced/ & READY
      const leaseA2 = await leaseMgr.acquireWorldLease({
        worldId: 'w_n4_below_floor',
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      await barrier.completeRecoveryToReady('w_n4_below_floor', leaseA2);
      await db.updateDoc(FrontierPaths.worldHeader('w_n4_below_floor'), {
        worldRevision: 5,
        idempotencyFloorRevision: 2,
      });
      const oldKey = WalKeyBuilder.singlePending('w_n4_below_floor', leaseA2.epoch, 0, 'op_below_floor');
      const { compressed: oBuf, sha256: oSha } = encodeGzipJson({
        commitOpId: 'op_below_floor',
        manifestId: null,
        partIndex: null,
        partCount: null,
        worldId: 'w_n4_below_floor',
        leaseEpoch: leaseA2.epoch,
        baseWorldRevision: 0,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
        sectorMutations: [{ sectorKey: 'sec_old', data: { stale: true } }],
        playerMutations: [],
      } satisfies FrontierPartPayload);
      await wal.putObject(oldKey, oBuf, 'application/gzip', {
        commitOpId: 'op_below_floor',
        worldId: 'w_n4_below_floor',
        leaseEpoch: String(leaseA2.epoch),
        baseWorldRevision: '0',
        payloadSha256: oSha,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
      });

      db.advanceServerClockMs(95_000);
      clock.advanceMs(95_000);
      const leaseB2 = await leaseMgr.acquireWorldLease({
        worldId: 'w_n4_below_floor',
        hostInstanceId: 'inst_B',
        roomId: 'room_B',
      });
      const resB2 = await barrier.completeRecoveryToReady('w_n4_below_floor', leaseB2);
      assert.equal(resB2.status, 'READY');
      assert.equal(resB2.fencedLateObjects, 1);
      assert.equal((await wal.listPrefix('late_fenced/w_n4_below_floor/')).length, 1);
    }
  );

  // --------------------------------------------------------------------------
  // R22 (N5): FrontierChunkManager.tryPreloadCleanP2 rejects out-of-bounds & non-integer coords
  // --------------------------------------------------------------------------
  await runTest(
    'R22-N5',
    'N5: tryPreloadCleanP2 validates world bounds & integer coords while preserving backpressure & dirty protection',
    'UNIT',
    () => {
      const clock = new VirtualClock();
      const mgr = new FrontierChunkManager('COMPACT', clock); // [-8..+8]
      assert.equal(mgr.addPlayer('p0', { x: 0, y: 0 }).allowed, true);
      assert.equal(mgr.markChunkDirty(chunkKey(0, 0), 'p0').accepted, true);

      const added = mgr.tryPreloadCleanP2([
        { cx: 8, cy: -8 },          // valid exact corner
        { cx: 9, cy: 0 },           // out-of-bounds +X
        { cx: -9, cy: 0 },          // out-of-bounds -X
        { cx: 0, cy: 9 },           // out-of-bounds +Y
        { cx: 0, cy: -9 },          // out-of-bounds -Y
        { cx: 1.5, cy: 2 },         // non-integer
        { cx: Number.NaN, cy: 0 },  // NaN
        { cx: Number.POSITIVE_INFINITY, cy: 0 }, // Infinity
        { cx: -8, cy: 8 },          // valid exact corner
      ]);

      assert.deepEqual(added, ['8,-8', '-8,8']);
      assert.equal(mgr.classifyChunk('8,-8'), 'B_P2_CLEAN');
      assert.equal(mgr.classifyChunk('-8,8'), 'B_P2_CLEAN');
      assert.equal(mgr.classifyChunk('9,0'), null);
      assert.equal(mgr.classifyChunk('-9,0'), null);
      assert.equal(mgr.classifyChunk('0,9'), null);
      assert.equal(mgr.classifyChunk('1.5,2'), null);
      // Dirty chunk untouched and still prioritized
      assert.equal(mgr.classifyChunk(chunkKey(0, 0)), 'B_P0_DIRTY');

      // Non-NORMAL backpressure still blocks P2 preload completely
      mgr.setContainerMemoryState('WARNING');
      assert.equal(mgr.getAccountingSnapshot().backpressureState, 'BACKPRESSURE_FLUSH');
      assert.deepEqual(mgr.tryPreloadCleanP2([{ cx: 5, cy: 5 }]), []);
      assert.equal(mgr.classifyChunk('5,5'), null);
    }
  );

  // --------------------------------------------------------------------------
  // R23 (MANDATORY INTEGRATED TEST): End-to-End WAL_MULTIPART recovery via RecoveryBarrierService
  // --------------------------------------------------------------------------
  await runTest(
    'R23-INTEGRATED-WAL-MULTIPART',
    'INTEGRATED WAL_MULTIPART: Step 2c -> Step 4 -> transient fault -> interrupted crash -> finalization -> pendingWalCount=0 -> READY -> idempotent replay',
    'EMULATED',
    async () => {
      const clock = new VirtualClock();
      const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
      const wal = new InMemoryWalStorageClient(() => clock.nowWallMs());
      const txRunner = new FrontierTransactionRunner(db, clock);
      const leaseMgr = new LeaseManager(db, txRunner, clock);
      const intentQueue = new WalIntentQueue(db, txRunner);
      const multipart = new MultipartRecoveryService(db, txRunner, wal, clock);
      const barrier = new RecoveryBarrierService(db, txRunner, wal, intentQueue, multipart, clock);

      const worldId = 'w_int_mp';
      const manifestId = 'mf_int_001';

      // 1. Host A opens world to READY, then spills a 3-part EMERGENCY_QUOTA_SPILL multipart manifest
      //    directly to R2 (NO Firestore wal_ops record!) before crashing.
      const leaseA = await leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      const openA = await barrier.completeRecoveryToReady(worldId, leaseA);
      assert.equal(openA.status, 'READY');

      const parts = [0, 1, 2].map((i) => makePartPayload(worldId, manifestId, i, 3, leaseA.epoch, 0));
      const { manifestWalKey, manifest } = await multipart.uploadMultipartManifest({
        worldId,
        manifestId,
        leaseEpoch: leaseA.epoch,
        baseWorldRevision: 0,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
        parts,
      });
      const partKeys = manifest.parts.map((p) => p.key);

      // Confirm no wal_ops exists yet (must be discovered and ingested by Step 2c!)
      assert.equal(await intentQueue.getIntent(worldId, manifestId), null);

      // Host A dies; lease expires -> Host B takes over epoch 2 (RECOVERING, sealedEpoch = 1)
      db.advanceServerClockMs(95_000);
      clock.advanceMs(95_000);
      const leaseB = await leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_B',
        roomId: 'room_B',
      });
      assert.equal(leaseB.epoch, 2);
      assert.equal(leaseB.sealedEpoch, 1);

      // 2. PHASE A — Step 2c ingests WAL_MULTIPART -> Step 4 applies Part 0 -> transient R2 503 hits Part 1!
      //    Must preserve safe state (REPLAYING_MULTIPART, NOT READY, NOT QUARANTINED) AND keep ALL R2 files!
      await assert.rejects(
        () =>
          barrier.completeRecoveryToReady(worldId, leaseB, {
            multipartHooks: {
              onAfterPartCommitted: (idx) => {
                if (idx === 0) {
                  wal.failGetWithStatus = 503;
                }
              },
            },
          }),
        WalTransientError
      );
      wal.failGetWithStatus = null;

      const hdrAfterTransient = db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!;
      const intentAfterTransient = await intentQueue.getIntent(worldId, manifestId);
      assert.equal(hdrAfterTransient.worldState, 'REPLAYING_MULTIPART'); // NEVER READY & NEVER QUARANTINED
      assert.equal(hdrAfterTransient.pendingWalCount, 1);
      assert.equal(hdrAfterTransient.worldRevision, 1);
      assert.notEqual(intentAfterTransient, null);
      assert.equal(intentAfterTransient!.source, 'WAL_MULTIPART');
      assert.equal(intentAfterTransient!.status, 'WAL_READY');
      // ZERO fragments or manifest deleted before durable finalization!
      assert.equal(wal.hasRawKey(manifestWalKey), true);
      for (const pk of partKeys) {
        assert.equal(wal.hasRawKey(pk), true, `Part ${pk} MUST remain intact during transient error`);
      }

      // 3. PHASE B — Interrupted recovery right BEFORE finalizeManifestToRecoveringTx
      //    Parts 1 & 2 commit (PARTS_COMPLETED), then crash fires before finalize -> world CANNOT open READY
      //    and ALL R2 fragments + manifest MUST STILL remain intact!
      await assert.rejects(
        () =>
          barrier.completeRecoveryToReady(worldId, leaseB, {
            multipartHooks: {
              onBeforeFinalizeTx: () => {
                throw new Error('SIMULATED_CRASH_BEFORE_FINALIZE');
              },
            },
          }),
        /SIMULATED_CRASH_BEFORE_FINALIZE/
      );

      const hdrBeforeFinalize = db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!;
      const amBeforeFinalize = db.getRawDoc<ActiveManifestDoc>(FrontierPaths.activeManifest(worldId))!;
      assert.equal(hdrBeforeFinalize.worldState, 'REPLAYING_MULTIPART'); // Still NOT READY!
      assert.equal(hdrBeforeFinalize.pendingWalCount, 1);
      assert.equal(hdrBeforeFinalize.worldRevision, 3);
      assert.equal(amBeforeFinalize.manifestState, 'PARTS_COMPLETED');
      assert.equal(amBeforeFinalize.nextPartIndex, 3);
      // Manifest and ALL 3 fragments MUST still exist before durable finalization commits!
      assert.equal(wal.hasRawKey(manifestWalKey), true);
      for (const pk of partKeys) {
        assert.equal(wal.hasRawKey(pk), true, `Part ${pk} MUST remain intact before finalization`);
      }

      // 4. PHASE C — Full completion through finalizeManifestToRecoveringTx -> pendingWalCount === 0 -> READY!
      let observedReadyBarrierPreState = false;
      const readyRes = await barrier.completeRecoveryToReady(worldId, leaseB, {
        onBeforeReadyTx: () => {
          const h = db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!;
          const am = db.getRawDoc<ActiveManifestDoc>(FrontierPaths.activeManifest(worldId))!;
          const wi = db.getRawDoc<WalIntentRecord>(FrontierPaths.walOp(worldId, manifestId))!;
          assert.equal(h.worldState, 'RECOVERING');
          assert.equal(h.pendingWalCount, 0);
          assert.equal(h.activeManifestId, null);
          assert.equal(am.manifestState, 'FINALIZED');
          assert.equal(wi.status, 'APPLIED');
          observedReadyBarrierPreState = true;
        },
      });

      assert.equal(observedReadyBarrierPreState, true);
      assert.equal(readyRes.status, 'READY');
      assert.equal(readyRes.leaseEpoch, 2);

      const hdrReady = db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!;
      const wiFinal = db.getRawDoc<WalIntentRecord>(FrontierPaths.walOp(worldId, manifestId))!;
      assert.equal(hdrReady.worldState, 'READY');
      assert.equal(hdrReady.pendingWalCount, 0);
      assert.equal(hdrReady.activeManifestId, null);
      assert.equal(hdrReady.worldRevision, 3);
      assert.equal(hdrReady.readyAtEpoch, 2);
      assert.equal(wiFinal.status, 'APPLIED');

      // Confirm all 3 parts + FINAL ledger entries & sector mutations exist
      for (let i = 0; i < 3; i++) {
        assert.ok(
          db.getRawDoc<AppliedOpRecord>(
            FrontierPaths.appliedOp(worldId, FrontierPaths.multipartPartOpId(manifestId, i))
          )
        );
        assert.deepEqual(db.getRawDoc(FrontierPaths.sector(worldId, `sec_${i}_0`)), {
          partIndex: i,
          rev: i + 1,
          ore: 100 * (i + 1),
        });
      }
      assert.ok(
        db.getRawDoc<AppliedOpRecord>(
          FrontierPaths.appliedOp(worldId, FrontierPaths.multipartFinalOpId(manifestId))
        )
      );
      // Manifest and ALL 3 parts are now cleaned up AFTER durable finalization!
      assert.equal(wal.hasRawKey(manifestWalKey), false);
      for (const pk of partKeys) {
        assert.equal(wal.hasRawKey(pk), false);
      }

      // 5. PHASE D — Idempotency of repeated recovery (Host C takes over epoch 3, even with residual manifest re-appearing)
      await wal.putObject(manifestWalKey, Buffer.from(JSON.stringify(manifest), 'utf8'), 'application/json', {
        commitOpId: manifestId,
        worldId,
        leaseEpoch: String(leaseA.epoch),
        baseWorldRevision: '0',
        payloadSha256: manifest.manifestSha256,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
      });
      await leaseMgr.releaseWorldLease(leaseB);
      const leaseC = await leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_C',
        roomId: 'room_C',
      });
      assert.equal(leaseC.epoch, 3);

      const repeatRes = await barrier.completeRecoveryToReady(worldId, leaseC);
      assert.equal(repeatRes.status, 'READY');
      assert.equal(repeatRes.appliedManifests, 0);
      assert.equal(repeatRes.appliedSingleOps, 0);
      const hdrRepeat = db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!;
      assert.equal(hdrRepeat.worldState, 'READY');
      assert.equal(hdrRepeat.worldRevision, 3); // Unchanged — zero duplicate mutations!
      assert.equal(hdrRepeat.pendingWalCount, 0);
      assert.equal(wal.hasRawKey(manifestWalKey), false); // Residual manifest verified canonically & cleaned!
    }
  );

  // Summary
  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  const unitCount = results.filter((r) => r.category === 'UNIT').length;
  const emulatedCount = results.filter((r) => r.category === 'EMULATED').length;

  console.log('\n--------------------------------------------------------------');
  console.log(
    `PHASE 1.2 SUMMARY: ${passed}/${results.length} PASSED (${unitCount} UNIT, ${emulatedCount} EMULATED, ${failed} FAILED)`
  );
  console.log('NOTE: Real Firebase + 2-instance + R2/GCS + Docker 512 MiB integration tests remain PENDING real infra.');
  console.log('--------------------------------------------------------------\n');

  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
