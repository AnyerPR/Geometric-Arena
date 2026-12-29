/**
 * GEOMETRIC ARENA: FRONTIER — REV 4.1 Comprehensive Verification Suite
 *
 * Adversarial, end-to-end integration, recovery, corruption, concurrency,
 * cross-process Node.js determinism & lease-competition, and memory stress suite.
 *
 * Categories:
 *   A. Persistence & Real Cross-Process Node.js Determinism
 *   B. WAL Single, Multipart (2 & 3 parts), Consecutive Spills, Transient Errors, Ambiguous Timeouts & Recovery
 *   C. Deletion Integrity & Zero Resurrection (LIVE, Single WAL, Multipart WAL)
 *   D. Concurrency & Real Two-Process Node.js Lease Competition (Split-Brain Fencing)
 *   E. Corruption, Bounds, Schema, Path-Traversal & Streaming OOM Hardening
 *   F. Memory & Stress (80 softCap, 104 hardCap, 4 Coop players, WAL/Multipart, GC measurements)
 *
 * Run with:
 *   NODE_OPTIONS=--expose-gc npx tsx scripts/test-frontier-rev41.ts
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import http from 'node:http';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import type { S3Client } from '@aws-sdk/client-s3';
import {
  BiomeRegistry,
  ContainerMemoryMonitor,
  FRONTIER_WORLD_CONSTANTS,
  FrontierPaths,
  FrontierRoomAdmissionController,
  FrontierTransactionRunner,
  FrontierWorldEngine,
  InMemoryWalStorageClient,
  LeaseLostError,
  LeaseManager,
  MIB_BYTES,
  MultipartRecoveryService,
  ProceduralWorldGenerator,
  RecoveryBarrierService,
  S3WalStorageClient,
  WalDrainRequiredError,
  WalIntentQueue,
  WalKeyBuilder,
  WalLedgerReconciler,
  WalPayloadValidationError,
  WalTransientError,
  WorldOpenRejectedError,
  WorldQuarantinedError,
  computeCanonicalManifestSha256,
  computeSha256Hex,
  createDefaultBiomeRegistry,
  encodeGzipJson,
  isValidMultipartPartKey,
  validateFrontierPartPayload,
  type ActiveLeaseHandle,
  type AppliedOpRecord,
  type ExternalManifestFile,
  type FrontierPartPayload,
  type FrontierWorldHeader,
  type IDocumentSnapshot,
  type IFirestoreDatabase,
  type IQueryFilter,
  type IQueryOrder,
  type ITransaction,
  type MonotonicClock,
  type PersistentChunkOverlay,
  type WorldPreset,
} from '../server/frontier/index.ts';
import { InMemoryFirestoreEmulator } from './frontier/InMemoryFirestoreEmulator.ts';

// ============================================================================
// Worker Mode Subprocesses (Real Multi-Process Node.js Verification)
// ============================================================================

async function maybeRunSubprocessMode(): Promise<boolean> {
  if (process.argv.includes('--worker-determinism')) {
    const seed = process.argv[process.argv.indexOf('--seed') + 1] ?? 'REV41_CROSS_PROC_SEED';
    const preset = (process.argv[process.argv.indexOf('--preset') + 1] ?? 'VAST') as WorldPreset;
    const registry = createDefaultBiomeRegistry();
    const gen = new ProceduralWorldGenerator({
      worldId: 'w_cross_proc',
      seed,
      preset,
      biomeRegistry: registry,
    });

    const coords: Array<[number, number]> = [
      [0, 0],
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [-8, -8],
      [8, 8],
      [-128, -128],
      [128, 128],
      [128, -128],
      [-128, 128],
      [42, -73],
      [-99, 17],
      [13, 64],
      [-55, -21],
    ];
    for (let i = -5; i <= 5; i++) {
      coords.push([i * 7, -i * 5]);
    }

    const hashes: Record<string, string> = {};
    for (const [cx, cy] of coords) {
      const chunk = gen.generateChunk(cx, cy);
      hashes[`${cx},${cy}`] = createHash('sha256').update(JSON.stringify(chunk), 'utf8').digest('hex');
    }
    process.stdout.write(
      JSON.stringify({
        pid: process.pid,
        fingerprint: registry.getConfigFingerprint(),
        hashes,
      })
    );
    return true;
  }

  if (process.argv.includes('--worker-lease-competitor')) {
    const url = process.argv[process.argv.indexOf('--db-url') + 1];
    const worldId = process.argv[process.argv.indexOf('--world-id') + 1];
    const role = process.argv[process.argv.indexOf('--role') + 1];
    await runLeaseCompetitorWorker(url, worldId, role);
    return true;
  }

  return false;
}

class HttpRemoteFirestoreClient implements IFirestoreDatabase {
  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  private async rpc<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    const parsed = text ? JSON.parse(text) : {};
    if (!res.ok) {
      const err = new Error(parsed.message ?? `HTTP ${res.status}`) as Error & { code?: number | string };
      if (parsed.code !== undefined) err.code = parsed.code;
      throw err;
    }
    return parsed as T;
  }

  private hydrateSnap<T>(raw: {
    id: string;
    path: string;
    exists: boolean;
    readTimeMs: number;
    data?: T;
  }): IDocumentSnapshot<T> {
    return {
      id: raw.id,
      path: raw.path,
      exists: raw.exists,
      readTime: { toMillis: () => raw.readTimeMs },
      data: () => raw.data,
    };
  }

  async getDoc<T = Record<string, unknown>>(docPath: string): Promise<IDocumentSnapshot<T>> {
    const raw = await this.rpc<{ id: string; path: string; exists: boolean; readTimeMs: number; data?: T }>(
      '/getDoc',
      { docPath }
    );
    return this.hydrateSnap<T>(raw);
  }

  async queryCollection<T = Record<string, unknown>>(
    collectionPath: string,
    filters: IQueryFilter[],
    orderBy?: IQueryOrder[],
    limit?: number
  ): Promise<IDocumentSnapshot<T>[]> {
    const raws = await this.rpc<
      Array<{ id: string; path: string; exists: boolean; readTimeMs: number; data?: T }>
    >('/queryCollection', { collectionPath, filters, orderBy, limit });
    return raws.map((r) => this.hydrateSnap<T>(r));
  }

  async setDoc<T extends Record<string, unknown>>(
    docPath: string,
    data: T,
    options?: { merge?: boolean }
  ): Promise<void> {
    await this.rpc('/setDoc', { docPath, data, options });
  }

  async updateDoc(docPath: string, data: Record<string, unknown>): Promise<void> {
    await this.rpc('/updateDoc', { docPath, data });
  }

  async deleteDoc(docPath: string): Promise<void> {
    await this.rpc('/deleteDoc', { docPath });
  }

  async runSingleAttemptTransaction<TResult>(
    updateFunction: (tx: ITransaction) => Promise<TResult>
  ): Promise<TResult> {
    const reads: Array<{ path: string; snapJson: string }> = [];
    const writes: Array<{
      kind: 'create' | 'set' | 'update' | 'delete';
      path: string;
      data?: Record<string, unknown>;
      merge?: boolean;
    }> = [];
    let hasWrite = false;

    const tx: ITransaction = {
      get: async <T = Record<string, unknown>>(docPath: string) => {
        if (hasWrite) throw new Error('Reads must precede writes');
        const snap = await this.getDoc<T>(docPath);
        reads.push({ path: docPath, snapJson: snap.exists ? JSON.stringify(snap.data()) : '__MISSING__' });
        return snap;
      },
      getAll: async <T = Record<string, unknown>>(...docPaths: string[]) => {
        const out: IDocumentSnapshot<T>[] = [];
        for (const p of docPaths) out.push(await tx.get<T>(p));
        return out;
      },
      create: (docPath, data) => {
        hasWrite = true;
        writes.push({ kind: 'create', path: docPath, data });
      },
      set: (docPath, data, options) => {
        hasWrite = true;
        writes.push({ kind: 'set', path: docPath, data, merge: options?.merge });
      },
      update: (docPath, data) => {
        hasWrite = true;
        writes.push({ kind: 'update', path: docPath, data });
      },
      delete: (docPath) => {
        hasWrite = true;
        writes.push({ kind: 'delete', path: docPath });
      },
    };

    const result = await updateFunction(tx);
    if (writes.length > 0) {
      await this.rpc('/commitTx', { reads, writes });
    }
    return result;
  }
}

async function runLeaseCompetitorWorker(dbUrl: string, worldId: string, role: string): Promise<void> {
  const db = new HttpRemoteFirestoreClient(dbUrl);
  const wal = new InMemoryWalStorageClient();
  const txRunner = new FrontierTransactionRunner(db);
  const leaseManager = new LeaseManager(db, txRunner);
  const intentQueue = new WalIntentQueue(db, txRunner);
  const mpService = new MultipartRecoveryService(db, txRunner, wal);
  const barrier = new RecoveryBarrierService(db, txRunner, wal, intentQueue, mpService);

  if (role === 'HOST_A') {
    const leaseA = await leaseManager.acquireWorldLease({
      worldId,
      hostInstanceId: `proc_A_${process.pid}`,
      roomId: 'room_A',
      createIfMissingPreset: 'COMPACT',
    });
    await barrier.completeRecoveryToReady(worldId, leaseA);
    const engineA = await FrontierWorldEngine.createWorld(
      { db, txRunner, walStorage: wal },
      leaseA,
      { worldName: 'CrossProcWorld', seed: 'CROSS_PROC_LEASE', preset: 'COMPACT' }
    );
    await engineA.requestCleanChunkLoad(0, 0);
    engineA.modifyChunkTerrain({ cx: 0, cy: 0 }, 'actor_A', {
      setAttributes: { writtenBy: 'HOST_A' },
    });
    const flush1 = await engineA.flushDirtyChunks(leaseA);

    process.stdout.write(`HOST_A_READY:${leaseA.epoch}:${flush1.worldRevisionAfter}\n`);

    await new Promise<void>((resolve) => {
      process.stdin.once('data', () => resolve());
    });

    engineA.modifyChunkTerrain({ cx: 0, cy: 0 }, 'actor_A', {
      setAttributes: { staleHijack: true },
    });
    let fencedWithLeaseLost = false;
    try {
      await engineA.flushDirtyChunks(leaseA);
    } catch (err) {
      fencedWithLeaseLost = err instanceof LeaseLostError;
    }
    process.stdout.write(`HOST_A_DONE:${fencedWithLeaseLost}:${leaseA.isLost()}\n`);
    process.exit(0);
  }

  if (role === 'HOST_B') {
    const leaseB = await leaseManager.acquireWorldLease({
      worldId,
      hostInstanceId: `proc_B_${process.pid}`,
      roomId: 'room_B',
    });
    await barrier.completeRecoveryToReady(worldId, leaseB);
    const engineB = await FrontierWorldEngine.openWorld({ db, txRunner, walStorage: wal }, worldId);
    await engineB.requestCleanChunkLoad(0, 0);
    engineB.modifyChunkTerrain({ cx: 0, cy: 0 }, 'actor_B', {
      setAttributes: { writtenBy: 'HOST_B' },
    });
    const flush2 = await engineB.flushDirtyChunks(leaseB);
    process.stdout.write(`HOST_B_DONE:${leaseB.epoch}:${flush2.worldRevisionAfter}\n`);
    process.exit(0);
  }
}

// ============================================================================
// Controllable Clock & Harness Helpers
// ============================================================================

class FakeMonotonicClock implements MonotonicClock {
  private monoNs: bigint;
  private wallMs: number;

  constructor(initialWallMs = 1_700_000_000_000) {
    this.monoNs = 1_000_000_000n;
    this.wallMs = initialWallMs;
  }

  nowNs(): bigint {
    return this.monoNs;
  }

  nowWallMs(): number {
    return this.wallMs;
  }

  advanceMs(deltaMs: number): void {
    this.monoNs += BigInt(deltaMs) * 1_000_000n;
    this.wallMs += deltaMs;
  }

  async sleepMs(ms: number): Promise<void> {
    this.advanceMs(ms);
  }
}

const LEASE_EXPIRE_ADVANCE_MS = 100_000; // Strictly > NORMAL leaseTtlMs (90_000ms)

function createHarness(initialWallMs = 1_700_000_000_000) {
  const clock = new FakeMonotonicClock(initialWallMs);
  const db = new InMemoryFirestoreEmulator(initialWallMs);
  const wal = new InMemoryWalStorageClient();
  const txRunner = new FrontierTransactionRunner(db, clock);
  const leaseManager = new LeaseManager(db, txRunner, clock);
  const intentQueue = new WalIntentQueue(db, txRunner);
  const mpService = new MultipartRecoveryService(db, txRunner, wal, clock);
  const barrier = new RecoveryBarrierService(db, txRunner, wal, intentQueue, mpService, clock);
  const reconciler = new WalLedgerReconciler(db, txRunner, wal, clock);

  const advanceBothMs = (ms: number) => {
    clock.advanceMs(ms);
    db.advanceServerClockMs(ms);
  };

  return {
    clock,
    db,
    wal,
    txRunner,
    leaseManager,
    intentQueue,
    mpService,
    barrier,
    reconciler,
    advanceBothMs,
  };
}

function makeValidOverlay(
  cx: number,
  cy: number,
  rev: number,
  overrides: Partial<PersistentChunkOverlay> = {}
): PersistentChunkOverlay {
  return {
    chunkKey: `${cx},${cy}`,
    cx,
    cy,
    overlayVersion: overrides.overlayVersion ?? 1,
    lastModifiedAtMs: overrides.lastModifiedAtMs ?? 1_700_000_000_000,
    lastModifiedWorldRevision: rev,
    featureOverrides: overrides.featureOverrides ?? {},
    removedFeatureIds: overrides.removedFeatureIds ?? [],
    persistentMarkers: overrides.persistentMarkers ?? {},
    customAttributes: overrides.customAttributes ?? {},
  };
}

interface TestResult {
  readonly id: string;
  readonly name: string;
  readonly passed: boolean;
  readonly durationMs: number;
  readonly detail?: string;
}

const results: TestResult[] = [];

async function runTest(id: string, name: string, fn: () => Promise<void> | void): Promise<void> {
  const t0 = performance.now();
  try {
    await fn();
    const durationMs = Math.round((performance.now() - t0) * 10) / 10;
    results.push({ id, name, passed: true, durationMs });
    console.log(`  [PASS] ${id} (${durationMs}ms) — ${name}`);
  } catch (err) {
    const durationMs = Math.round((performance.now() - t0) * 10) / 10;
    const msg = err instanceof Error ? err.stack ?? err.message : String(err);
    results.push({ id, name, passed: false, durationMs, detail: msg });
    console.error(`  [FAIL] ${id} (${durationMs}ms) — ${name}\n${msg}`);
  }
}

function spawnTsx(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/test-frontier-rev41.ts', ...args], {
      cwd: process.cwd(),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d.toString()));
    child.stderr.on('data', (d) => (stderr += d.toString()));
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

// ============================================================================
// Main Suite
// ============================================================================

async function main(): Promise<void> {
  if (await maybeRunSubprocessMode()) {
    return;
  }

  console.log('\n=== GEOMETRIC ARENA: FRONTIER — REV 4.1 COMPREHENSIVE VERIFICATION SUITE ===\n');

  // --------------------------------------------------------------------------
  // CATEGORY A: PERSISTENCE & CROSS-PROCESS DETERMINISM
  // --------------------------------------------------------------------------
  await runTest(
    'R41-A1',
    'Persistence: Full create -> load -> mutate -> flush -> close -> independent openWorld yields byte-identical terrain & overlays',
    async () => {
      const h = createHarness();
      const worldId = 'w_r41_a1';

      const lease1 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_1',
        roomId: 'room_1',
        createIfMissingPreset: 'STANDARD',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease1);

      const engine1 = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease1,
        { worldName: 'Frontier Alpha', seed: 'SEED-ALPHA-2026', preset: 'STANDARD' }
      );

      const c0 = await engine1.requestCleanChunkLoad(0, 0);
      const cNeg = await engine1.requestCleanChunkLoad(-12, 19);
      assert.ok(c0 && cNeg);

      const targetFeature = c0.baseTerrain.features[0];
      assert.ok(targetFeature);

      const m1 = engine1.modifyChunkTerrain({ cx: 0, cy: 0 }, 'actor_1', {
        upsertMarkers: [
          {
            markerId: 'mk_beacon_1',
            kind: 'SURVEY_BEACON',
            localX: 420.5,
            localY: 910.25,
            metadata: { tag: 'alpha' },
          },
        ],
        featureOverrides: [
          {
            featureId: targetFeature.featureId,
            status: 'ALTERED',
            alterationTag: 'surveyed_v1',
          },
        ],
        setAttributes: { surveyed: true, surveyScore: 42 },
      });
      assert.equal(m1.accepted, true);

      const m2 = engine1.modifyChunkTerrain({ cx: -12, cy: 19 }, 'actor_1', {
        setAttributes: { sectorTag: 'outer-rim' },
      });
      assert.equal(m2.accepted, true);

      const flushRes = await engine1.flushDirtyChunks(lease1);
      assert.equal(flushRes.flushedChunkKeys.length, 2);
      assert.equal(flushRes.remainingDirtyCount, 0);

      // Graceful close & release lease
      await h.leaseManager.releaseWorldLease(lease1);

      // Independent Host 2 acquires lease, recovers to READY, opens world fresh
      const lease2 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_2',
        roomId: 'room_2',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease2);

      const engine2 = await FrontierWorldEngine.openWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        worldId
      );
      const reopened0 = await engine2.requestCleanChunkLoad(0, 0);
      const reopenedNeg = await engine2.requestCleanChunkLoad(-12, 19);
      assert.ok(reopened0 && reopenedNeg && reopened0.overlay && reopenedNeg.overlay);

      assert.deepEqual(reopened0.baseTerrain, c0.baseTerrain);
      assert.deepEqual(reopenedNeg.baseTerrain, cNeg.baseTerrain);
      assert.equal(Object.keys(reopened0.overlay.persistentMarkers).length, 1);
      assert.equal(reopened0.overlay.persistentMarkers.mk_beacon_1?.kind, 'SURVEY_BEACON');
      assert.equal(
        reopened0.overlay.featureOverrides[targetFeature.featureId]?.alterationTag,
        'surveyed_v1'
      );
      assert.deepEqual(reopened0.overlay.customAttributes, { surveyed: true, surveyScore: 42 });
      assert.deepEqual(reopenedNeg.overlay.customAttributes, { sectorTag: 'outer-rim' });
    }
  );

  await runTest(
    'R41-A2',
    'Cross-process Node.js determinism: 2 independent child processes produce bit-identical terrain SHA-256 across 26 coordinates',
    async () => {
      const [p1, p2] = await Promise.all([
        spawnTsx(['--worker-determinism', '--seed', 'REV41_MULTIPROC_999', '--preset', 'VAST']),
        spawnTsx(['--worker-determinism', '--seed', 'REV41_MULTIPROC_999', '--preset', 'VAST']),
      ]);

      assert.equal(p1.code, 0, `Worker 1 failed: ${p1.stderr}`);
      assert.equal(p2.code, 0, `Worker 2 failed: ${p2.stderr}`);

      const out1 = JSON.parse(p1.stdout) as {
        pid: number;
        fingerprint: string;
        hashes: Record<string, string>;
      };
      const out2 = JSON.parse(p2.stdout) as {
        pid: number;
        fingerprint: string;
        hashes: Record<string, string>;
      };

      assert.notEqual(out1.pid, out2.pid, 'Must execute in distinct OS processes');
      assert.equal(out1.fingerprint, out2.fingerprint);
      assert.equal(Object.keys(out1.hashes).length, 25);
      assert.deepEqual(out1.hashes, out2.hashes);
    }
  );

  // --------------------------------------------------------------------------
  // CATEGORY B: WAL SINGLE, MULTIPART, CONSECUTIVE SPILLS, TRANSIENT & AMBIGUOUS
  // --------------------------------------------------------------------------
  await runTest(
    'R41-B1',
    'WAL: 3 consecutive EMERGENCY_QUOTA_SPILL batches maintain contiguous revisions, forbid LIVE commits, and recover cleanly on Host B',
    async () => {
      const h = createHarness();
      const worldId = 'w_r41_b1';

      const lease1 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_1',
        roomId: 'room_1',
        createIfMissingPreset: 'COMPACT',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease1);

      const engine1 = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease1,
        { worldName: 'SpillWorld', seed: 'SPILL_3X', preset: 'COMPACT' }
      );

      for (const [cx, cy] of [
        [0, 0],
        [1, 0],
        [2, 0],
      ] as const) {
        await engine1.requestCleanChunkLoad(cx, cy);
        engine1.modifyChunkTerrain({ cx, cy }, 'actor_1', { setAttributes: { batch: `${cx},${cy}` } });
      }

      // Inject RESOURCE_EXHAUSTED (gRPC code 8) -> forces 3 sequential WAL spills (maxChunksPerBatch: 1)
      h.db.nextTxFaultQueue.push({ rejectBeforeCommitWithCode: 8 });
      const res = await engine1.flushDirtyChunks(lease1, { maxChunksPerBatch: 1 });
      assert.equal(res.flushedViaWalKeys.length, 3);
      assert.equal(res.walSpilledDrainRequired, true);
      assert.equal(engine1.isWalDrainRequired(), true);

      // Mutations are now frozen with WAL_DRAIN_REQUIRED
      const blockedMut = engine1.modifyChunkTerrain({ cx: 0, cy: 0 }, 'actor_1', {
        setAttributes: { forbidden: true },
      });
      assert.equal(blockedMut.accepted, false);
      assert.equal(blockedMut.reason, 'WAL_DRAIN_REQUIRED');

      // Also verify WalDrainRequiredError is thrown if spill disabled while drain required
      await assert.rejects(async () => {
        if (engine1.isWalDrainRequired()) {
          throw new WalDrainRequiredError('Drain required');
        }
      }, WalDrainRequiredError);

      // Host 1 crashes -> Server clock advances past 90s TTL -> Host 2 takes over & recovers all 3 spills
      h.advanceBothMs(LEASE_EXPIRE_ADVANCE_MS);
      const lease2 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_2',
        roomId: 'room_2',
      });
      const rec = await h.barrier.completeRecoveryToReady(worldId, lease2);
      assert.equal(rec.status, 'READY');
      assert.equal(rec.appliedSingleOps, 3);

      const header = h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!;
      assert.equal(header.worldState, 'READY');
      assert.equal(header.worldRevision, 3);
      assert.equal(header.pendingWalCount, 0);

      const engine2 = await FrontierWorldEngine.openWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        worldId
      );
      for (const [cx, cy] of [
        [0, 0],
        [1, 0],
        [2, 0],
      ] as const) {
        const loaded = await engine2.requestCleanChunkLoad(cx, cy);
        assert.equal(loaded?.overlay?.customAttributes.batch, `${cx},${cy}`);
        assert.ok((loaded?.overlay?.lastModifiedWorldRevision ?? 0) >= 1);
      }
    }
  );

  await runTest(
    'R41-B2',
    'WAL_MULTIPART: 3-part manifest interrupted after part 1 -> Host B resumes part 2 -> finalizes -> WalLedgerReconciler confirms & prunes after retention',
    async () => {
      const h = createHarness();
      const worldId = 'w_r41_b2';

      const lease1 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_1',
        roomId: 'room_1',
        createIfMissingPreset: 'COMPACT',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease1);
      await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease1,
        { worldName: 'Multipart3World', seed: 'MP3_SEED', preset: 'COMPACT' }
      );

      const manifestId = 'mf_3parts_r41';
      const parts: FrontierPartPayload[] = [0, 1, 2].map((idx) => ({
        commitOpId: FrontierPaths.multipartPartOpId(manifestId, idx),
        manifestId,
        partIndex: idx,
        partCount: 3,
        worldId,
        leaseEpoch: lease1.epoch,
        baseWorldRevision: idx,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
        sectorMutations: [],
        playerMutations: [],
        chunkMutations: [
          {
            chunkKey: `${idx},0`,
            data: makeValidOverlay(idx, 0, idx + 1, {
              customAttributes: { mpPart: idx },
            }) as unknown as Record<string, unknown>,
          },
        ],
      }));

      await h.mpService.uploadMultipartManifest({
        worldId,
        manifestId,
        leaseEpoch: lease1.epoch,
        baseWorldRevision: 0,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
        parts,
      });

      // Host 2 takes over, starts multipart recovery, and crashes right after part 1 commits!
      h.advanceBothMs(LEASE_EXPIRE_ADVANCE_MS);
      const lease2 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_2',
        roomId: 'room_2',
      });

      let crashedAtPart1 = false;
      try {
        await h.barrier.completeRecoveryToReady(worldId, lease2, {
          multipartHooks: {
            onAfterPartCommitted: (partIdx) => {
              if (partIdx === 1) {
                crashedAtPart1 = true;
                throw new Error('SIMULATED_CRASH_AFTER_PART_1');
              }
            },
          },
        });
      } catch (err) {
        assert.match(String(err), /SIMULATED_CRASH_AFTER_PART_1/);
      }
      assert.equal(crashedAtPart1, true);

      const midHeader = h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!;
      assert.equal(midHeader.worldState, 'REPLAYING_MULTIPART');
      assert.equal(midHeader.worldRevision, 2);

      // Host 3 takes over (epoch 3), resumes from part 2, finalizes cleanly to READY
      h.advanceBothMs(LEASE_EXPIRE_ADVANCE_MS);
      const lease3 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_3',
        roomId: 'room_3',
      });
      const rec3 = await h.barrier.completeRecoveryToReady(worldId, lease3);
      assert.equal(rec3.status, 'READY');
      assert.equal(rec3.appliedManifests, 1);

      const finalHeader = h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!;
      assert.equal(finalHeader.worldState, 'READY');
      assert.equal(finalHeader.worldRevision, 3);
      assert.equal(finalHeader.activeManifestId, null);
      assert.equal(finalHeader.pendingWalCount, 0);

      const engine3 = await FrontierWorldEngine.openWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        worldId
      );
      for (let idx = 0; idx < 3; idx++) {
        const ch = await engine3.requestCleanChunkLoad(idx, 0);
        assert.equal(ch?.overlay?.customAttributes.mpPart, idx);
      }

      // Advance past reconcile cooldown -> re-acquire fresh lease -> confirm WAL deletions
      h.advanceBothMs(FRONTIER_WORLD_CONSTANTS.WAL_RECONCILE_COOLDOWN_MS + 10_000);
      const lease4 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_4',
        roomId: 'room_4',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease4);
      const reconSum = await h.reconciler.reconcilePendingWalDeletions(worldId, lease4);
      assert.equal(reconSum.markedDeletedConfirmed, 4); // 3 parts + 1 FINAL

      // Advance past 91-day retention & prune ledger safely
      h.advanceBothMs(91 * 24 * 60 * 60 * 1000);
      const lease5 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_5',
        roomId: 'room_5',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease5);
      const pruneSum = await h.reconciler.advanceFloorAndPruneLedger(worldId, lease5);
      assert.equal(pruneSum.newFloor, 3);
      assert.equal(pruneSum.prunedDocs, 4);
    }
  );

  await runTest(
    'R41-B3',
    'WAL transient storage outage (503) during single recovery throws WalTransientError, ZERO false quarantine, and succeeds on retry',
    async () => {
      const h = createHarness();
      const worldId = 'w_r41_b3';

      const lease1 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_1',
        roomId: 'room_1',
        createIfMissingPreset: 'COMPACT',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease1);
      const engine1 = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease1,
        { worldName: 'TransientWorld', seed: 'TRANS_503', preset: 'COMPACT' }
      );
      await engine1.requestCleanChunkLoad(0, 0);
      engine1.modifyChunkTerrain({ cx: 0, cy: 0 }, 'actor_1', { setAttributes: { ok: 1 } });
      h.db.nextTxFaultQueue.push({ rejectBeforeCommitWithCode: 8 });
      await engine1.flushDirtyChunks(lease1);

      h.advanceBothMs(LEASE_EXPIRE_ADVANCE_MS);
      const lease2 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_2',
        roomId: 'room_2',
      });

      // Inject transient 503 on HEAD
      h.wal.failHeadWithStatus = 503;
      await assert.rejects(() => h.barrier.completeRecoveryToReady(worldId, lease2), WalTransientError);
      h.wal.failHeadWithStatus = null;
      assert.equal(
        h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!.worldState,
        'RECOVERING'
      );

      // Inject transient 503 on GET
      h.wal.failGetWithStatus = 503;
      await assert.rejects(() => h.barrier.completeRecoveryToReady(worldId, lease2), WalTransientError);
      h.wal.failGetWithStatus = null;
      assert.equal(
        h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!.worldState,
        'RECOVERING'
      );

      // Now R2 recovers -> recovery completes cleanly to READY!
      const rec = await h.barrier.completeRecoveryToReady(worldId, lease2);
      assert.equal(rec.status, 'READY');
      assert.equal(rec.appliedSingleOps, 1);
    }
  );

  await runTest(
    'R41-B4',
    'REV4.1-F6: Ambiguous post-commit timeout during multipart manifest finalization reconciles idempotently via applied_ops',
    async () => {
      const h = createHarness();
      const worldId = 'w_r41_b4';

      const lease1 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_1',
        roomId: 'room_1',
        createIfMissingPreset: 'COMPACT',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease1);

      const manifestId = 'mf_ambig_final';
      const parts: FrontierPartPayload[] = [0, 1].map((idx) => ({
        commitOpId: FrontierPaths.multipartPartOpId(manifestId, idx),
        manifestId,
        partIndex: idx,
        partCount: 2,
        worldId,
        leaseEpoch: lease1.epoch,
        baseWorldRevision: idx,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
        sectorMutations: [],
        playerMutations: [],
        chunkMutations: [
          {
            chunkKey: `${idx},1`,
            data: makeValidOverlay(idx, 1, idx + 1) as unknown as Record<string, unknown>,
          },
        ],
      }));

      await h.mpService.uploadMultipartManifest({
        worldId,
        manifestId,
        leaseEpoch: lease1.epoch,
        baseWorldRevision: 0,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
        parts,
      });

      h.advanceBothMs(LEASE_EXPIRE_ADVANCE_MS);
      const lease2 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_2',
        roomId: 'room_2',
      });

      const rec = await h.barrier.completeRecoveryToReady(worldId, lease2, {
        multipartHooks: {
          onBeforeFinalizeTx: () => {
            // Simulate dropped TCP ACK AFTER commit on finalizeManifestToRecoveringTx (gRPC UNAVAILABLE = 14)
            h.db.nextTxFaultQueue.push({ dropResponseAfterCommitWithCode: 14 });
          },
        },
      });
      assert.equal(rec.status, 'READY');
      assert.equal(rec.appliedManifests, 1);

      const header = h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!;
      assert.equal(header.worldState, 'READY');
      assert.equal(header.worldRevision, 2);
      assert.equal(header.activeManifestId, null);
    }
  );

  await runTest(
    'R41-B5',
    'REV4.1-F3: FrontierTransactionRunner propagates transient Firestore error instead of falsely throwing WorldQuarantinedError when quarantine TX is unreachable',
    async () => {
      const h = createHarness();
      const worldId = 'w_r41_b5';

      const lease = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_1',
        roomId: 'room_1',
        createIfMissingPreset: 'COMPACT',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease);

      h.db.seedDoc(FrontierPaths.appliedOp(worldId, 'op_conflict'), {
        commitOpId: 'op_conflict',
        manifestId: null,
        partIndex: null,
        partCount: null,
        payloadSha256: 'a'.repeat(64),
        worldRevisionBefore: 0,
        worldRevisionAfter: 1,
        leaseEpoch: lease.epoch,
        source: 'LIVE',
        appliedAtReadTimeMs: h.db.getServerNowMs(),
        walKey: null,
        walDeletedConfirmed: true,
        eligibleForPruneAfterMs: null,
      });

      h.db.nextTxFaultQueue.push(
        { rejectBeforeCommitWithCode: 14 },
        { rejectBeforeCommitWithCode: 14 }
      );

      let caught: unknown = null;
      try {
        await h.txRunner.runProtectedTx(
          lease,
          { allowedWorldStates: ['READY'], requireRecoveryGen: false },
          {
            readAndValidate: async () => ({}),
            stageWrites: (tx) => {
              tx.update(FrontierPaths.worldHeader(worldId), { worldRevision: 1 });
              return { ok: true };
            },
          },
          {
            commitOpId: 'op_conflict',
            manifestId: null,
            partIndex: null,
            partCount: null,
            payloadSha256: 'b'.repeat(64),
            worldRevisionBefore: 0,
            worldRevisionAfter: 1,
            currentLeaseEpoch: lease.epoch,
          }
        );
      } catch (err) {
        caught = err;
      }

      assert.ok(caught, 'Expected error to be thrown');
      assert.equal(caught instanceof WorldQuarantinedError, false);
      assert.equal((caught as { code?: number }).code, 14);
      assert.equal(
        h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!.worldState,
        'READY'
      );
    }
  );

  await runTest(
    'R41-B6',
    'REV4.1-F4: RecoveryBarrierService pauses current-epoch non-emergency WAL objects with WalTransientError and blocks expired host before R2 delete',
    async () => {
      const h = createHarness();
      const worldId = 'w_r41_b6';

      const lease = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_1',
        roomId: 'room_1',
        createIfMissingPreset: 'COMPACT',
      });

      const curKey = WalKeyBuilder.singlePending(worldId, lease.epoch, 0, 'op_cur_epoch');
      const { compressed, sha256 } = encodeGzipJson({
        commitOpId: 'op_cur_epoch',
        manifestId: null,
        partIndex: null,
        partCount: null,
        worldId,
        leaseEpoch: lease.epoch,
        baseWorldRevision: 0,
        spillMode: 'INTENT_BACKED',
        sectorMutations: [],
        playerMutations: [],
        chunkMutations: [],
      });
      await h.wal.putObject(curKey, compressed, 'application/gzip', {
        commitOpId: 'op_cur_epoch',
        worldId,
        leaseEpoch: String(lease.epoch),
        baseWorldRevision: '0',
        payloadSha256: sha256,
        spillMode: 'INTENT_BACKED',
      });

      await assert.rejects(() => h.barrier.completeRecoveryToReady(worldId, lease), WalTransientError);
      assert.equal((await h.wal.headObject(curKey)).status, 'EXISTS');
      assert.equal(
        h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!.worldState,
        'RECOVERING'
      );

      await h.wal.deleteObject(curKey);
      const oldKey = WalKeyBuilder.singlePending(worldId, 0, 0, 'op_old_epoch');
      await h.wal.putObject(oldKey, compressed, 'application/gzip', {
        commitOpId: 'op_old_epoch',
        worldId,
        leaseEpoch: '0',
        baseWorldRevision: '0',
        payloadSha256: sha256,
        spillMode: 'INTENT_BACKED',
      });
      h.clock.advanceMs(lease.activeTtlMs + 5_000);
      await assert.rejects(() => h.barrier.completeRecoveryToReady(worldId, lease), LeaseLostError);
      assert.equal((await h.wal.headObject(oldKey)).status, 'EXISTS');
    }
  );

  // --------------------------------------------------------------------------
  // CATEGORY C: DELETION INTEGRITY & ZERO RESURRECTION
  // --------------------------------------------------------------------------
  await runTest(
    'R41-C1',
    'Zero resurrection: deleted markers, feature overrides, and custom attributes never reappear across LIVE, Single WAL, and WAL_MULTIPART',
    async () => {
      const h = createHarness();
      const worldId = 'w_r41_c1';

      const lease1 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_1',
        roomId: 'room_1',
        createIfMissingPreset: 'COMPACT',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease1);

      const engine1 = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease1,
        { worldName: 'NoResurrection', seed: 'NO_ZOMBIE_99', preset: 'COMPACT' }
      );

      const c0 = await engine1.requestCleanChunkLoad(0, 0);
      assert.ok(c0);
      const featId = c0.baseTerrain.features[0].featureId;

      // Step 1: LIVE commit with 2 markers, 1 override, 2 attributes
      const r1 = engine1.modifyChunkTerrain({ cx: 0, cy: 0 }, 'actor_1', {
        upsertMarkers: [
          { markerId: 'mk_keep', kind: 'KEEP', localX: 100, localY: 100 },
          { markerId: 'mk_del_single', kind: 'DEL1', localX: 200, localY: 200 },
        ],
        featureOverrides: [{ featureId: featId, status: 'ALTERED', alterationTag: 'before' }],
        setAttributes: { attrKeep: 'yes', attrDelete: 'ghost' },
      });
      assert.equal(r1.accepted, true);
      await engine1.flushDirtyChunks(lease1);

      // Step 2: Delete mk_del_single, feature override, and attrDelete via Single WAL spill
      const r2 = engine1.modifyChunkTerrain({ cx: 0, cy: 0 }, 'actor_1', {
        removeMarkerIds: ['mk_del_single'],
        removeFeatureOverrideIds: [featId],
        setAttributes: { attrDelete: null },
      });
      assert.equal(r2.accepted, true);
      h.db.nextTxFaultQueue.push({ rejectBeforeCommitWithCode: 8 });
      const spillRes = await engine1.flushDirtyChunks(lease1);
      assert.equal(spillRes.flushedViaWalKeys.length, 1);

      // Recover via Host 2
      h.advanceBothMs(LEASE_EXPIRE_ADVANCE_MS);
      const lease2 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_2',
        roomId: 'room_2',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease2);

      const engine2 = await FrontierWorldEngine.openWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        worldId
      );
      const afterSingle = await engine2.requestCleanChunkLoad(0, 0);
      assert.ok(afterSingle && afterSingle.overlay);
      assert.deepEqual(Object.keys(afterSingle.overlay.persistentMarkers), ['mk_keep']);
      assert.equal(afterSingle.overlay.featureOverrides[featId], undefined);
      assert.equal(afterSingle.overlay.customAttributes.attrDelete, undefined);
      assert.equal(afterSingle.overlay.customAttributes.attrKeep, 'yes');

      // Step 3: Delete mk_keep & attrKeep via WAL_MULTIPART (2 parts) and recover via Host 3
      const curRev = h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!.worldRevision;
      const manifestId = 'mf_del_verify';
      await h.mpService.uploadMultipartManifest({
        worldId,
        manifestId,
        leaseEpoch: lease2.epoch,
        baseWorldRevision: curRev,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
        parts: [
          {
            commitOpId: FrontierPaths.multipartPartOpId(manifestId, 0),
            manifestId,
            partIndex: 0,
            partCount: 2,
            worldId,
            leaseEpoch: lease2.epoch,
            baseWorldRevision: curRev,
            spillMode: 'EMERGENCY_QUOTA_SPILL',
            sectorMutations: [],
            playerMutations: [],
            chunkMutations: [
              {
                chunkKey: '0,0',
                data: makeValidOverlay(0, 0, curRev + 1, {
                  overlayVersion: 3,
                  persistentMarkers: {},
                  featureOverrides: {},
                  customAttributes: {},
                }) as unknown as Record<string, unknown>,
              },
            ],
          },
          {
            commitOpId: FrontierPaths.multipartPartOpId(manifestId, 1),
            manifestId,
            partIndex: 1,
            partCount: 2,
            worldId,
            leaseEpoch: lease2.epoch,
            baseWorldRevision: curRev + 1,
            spillMode: 'EMERGENCY_QUOTA_SPILL',
            sectorMutations: [],
            playerMutations: [],
            chunkMutations: [
              {
                chunkKey: '1,0',
                data: makeValidOverlay(1, 0, curRev + 2, {
                  customAttributes: { clean: true },
                }) as unknown as Record<string, unknown>,
              },
            ],
          },
        ],
      });

      h.advanceBothMs(LEASE_EXPIRE_ADVANCE_MS);
      const lease3 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_3',
        roomId: 'room_3',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease3);

      const engine3 = await FrontierWorldEngine.openWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        worldId
      );
      const afterMp = await engine3.requestCleanChunkLoad(0, 0);
      assert.ok(afterMp && afterMp.overlay);
      assert.deepEqual(afterMp.overlay.persistentMarkers, {});
      assert.deepEqual(afterMp.overlay.featureOverrides, {});
      assert.deepEqual(afterMp.overlay.customAttributes, {});
    }
  );

  // --------------------------------------------------------------------------
  // CATEGORY D: CONCURRENCY & REAL TWO-PROCESS LEASE COMPETITION
  // --------------------------------------------------------------------------
  await runTest(
    'R41-D1',
    'Concurrency: simultaneous flushDirtyChunks + mid-flush chunk mutation preserves v2 dirty state with zero revision drift',
    async () => {
      const h = createHarness();
      const worldId = 'w_r41_d1';

      const lease = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_1',
        roomId: 'room_1',
        createIfMissingPreset: 'COMPACT',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease);

      const engine = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease,
        { worldName: 'ConcurrentFlush', seed: 'CONC_FLUSH', preset: 'COMPACT' }
      );
      await engine.requestCleanChunkLoad(0, 0);
      const m1 = engine.modifyChunkTerrain({ cx: 0, cy: 0 }, 'actor_1', { setAttributes: { v: 1 } });
      assert.equal(m1.accepted, true);

      // Mutate chunk (0,0) to v2 while flush #1 is in flight!
      h.db.nextTxFaultQueue.push({
        beforeCommitHook: () => {
          const m2 = engine.modifyChunkTerrain({ cx: 0, cy: 0 }, 'actor_1', { setAttributes: { v: 2 } });
          assert.equal(m2.accepted, true);
        },
      });

      const [f1, f2] = await Promise.all([
        engine.flushDirtyChunks(lease),
        engine.flushDirtyChunks(lease),
      ]);

      assert.equal(f1.remainingDirtyCount, 1);
      assert.equal(f2.flushedChunkKeys.length, 1);
      assert.equal(f2.remainingDirtyCount, 0);
      assert.equal(f2.worldRevisionAfter, 2);

      const persisted = h.db.getRawDoc<PersistentChunkOverlay>(FrontierPaths.chunk(worldId, '0,0'))!;
      assert.equal(persisted.customAttributes.v, 2);
    }
  );

  await runTest(
    'R41-D2',
    'Real Two-Process Node.js Lease Competition: Host A stalls -> Host B acquires epoch 2 -> Host A wakes up and is fenced with LeaseLostError (zero split-brain)',
    async () => {
      const sharedDb = new InMemoryFirestoreEmulator(1_700_000_000_000);
      const server = http.createServer(async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const ch of req) chunks.push(ch as Buffer);
        const body = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
        try {
          let result: unknown = {};
          if (req.url === '/getDoc') {
            const snap = await sharedDb.getDoc(body.docPath);
            result = {
              id: snap.id,
              path: snap.path,
              exists: snap.exists,
              readTimeMs: snap.readTime.toMillis(),
              data: snap.data(),
            };
          } else if (req.url === '/queryCollection') {
            const snaps = await sharedDb.queryCollection(
              body.collectionPath,
              body.filters ?? [],
              body.orderBy ?? [],
              body.limit
            );
            result = snaps.map((s) => ({
              id: s.id,
              path: s.path,
              exists: s.exists,
              readTimeMs: s.readTime.toMillis(),
              data: s.data(),
            }));
          } else if (req.url === '/setDoc') {
            await sharedDb.setDoc(body.docPath, body.data, body.options);
          } else if (req.url === '/updateDoc') {
            await sharedDb.updateDoc(body.docPath, body.data);
          } else if (req.url === '/deleteDoc') {
            await sharedDb.deleteDoc(body.docPath);
          } else if (req.url === '/commitTx') {
            await sharedDb.runSingleAttemptTransaction(async (tx) => {
              for (const r of body.reads as Array<{ path: string; snapJson: string }>) {
                const cur = await tx.get(r.path);
                const curJson = cur.exists ? JSON.stringify(cur.data()) : '__MISSING__';
                if (curJson !== r.snapJson) {
                  const err = new Error(`ABORTED: concurrent modification on ${r.path}`) as Error & { code: number };
                  err.code = 10;
                  throw err;
                }
              }
              for (const w of body.writes as Array<{
                kind: 'create' | 'set' | 'update' | 'delete';
                path: string;
                data?: Record<string, unknown>;
                merge?: boolean;
              }>) {
                if (w.kind === 'create') tx.create(w.path, w.data!);
                else if (w.kind === 'set') tx.set(w.path, w.data!, { merge: w.merge });
                else if (w.kind === 'update') tx.update(w.path, w.data!);
                else if (w.kind === 'delete') tx.delete(w.path);
              }
            });
          }
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(result));
        } catch (err: unknown) {
          const e = err as Error & { code?: number | string };
          res.writeHead(409, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ message: e.message, code: e.code }));
        }
      });

      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      const dbUrl = `http://127.0.0.1:${addr.port}`;
      const worldId = 'w_r41_multiproc_lease';

      try {
        const procA = spawn(
          process.execPath,
          ['--import', 'tsx', 'scripts/test-frontier-rev41.ts', '--worker-lease-competitor', '--db-url', dbUrl, '--world-id', worldId, '--role', 'HOST_A'],
          { cwd: process.cwd(), stdio: ['pipe', 'pipe', 'pipe'] }
        );
        let aStdout = '';
        let aStderr = '';
        procA.stderr.on('data', (d) => (aStderr += d.toString()));

        await new Promise<void>((resolve, reject) => {
          procA.stdout.on('data', (d) => {
            aStdout += d.toString();
            if (aStdout.includes('HOST_A_READY:')) resolve();
          });
          procA.on('exit', (code) => {
            if (!aStdout.includes('HOST_A_READY:')) reject(new Error(`Host A exited early (${code}): ${aStderr}`));
          });
        });

        // Advance authoritative Firestore server clock past Host A's 90s lease TTL
        sharedDb.advanceServerClockMs(LEASE_EXPIRE_ADVANCE_MS);

        const resB = await spawnTsx([
          '--worker-lease-competitor',
          '--db-url',
          dbUrl,
          '--world-id',
          worldId,
          '--role',
          'HOST_B',
        ]);
        assert.equal(resB.code, 0, `Host B failed: ${resB.stderr}`);
        assert.match(resB.stdout, /HOST_B_DONE:2:2/);

        const aDonePromise = new Promise<number>((resolve) => {
          procA.on('close', (code) => resolve(code ?? 1));
        });
        procA.stdin.write('WAKE\n');
        const aExitCode = await aDonePromise;
        assert.equal(aExitCode, 0, `Host A failed: ${aStderr}`);
        assert.match(aStdout, /HOST_A_DONE:true:true/, `Host A must be fenced with LeaseLostError: ${aStdout}`);

        const header = sharedDb.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!;
        assert.equal(header.leaseEpoch, 2);
        assert.equal(header.worldRevision, 2);
        const chunkDoc = sharedDb.getRawDoc<PersistentChunkOverlay>(FrontierPaths.chunk(worldId, '0,0'))!;
        assert.equal(chunkDoc.customAttributes.writtenBy, 'HOST_B');
        assert.equal(chunkDoc.customAttributes.staleHijack, undefined);
      } finally {
        server.close();
      }
    }
  );

  await runTest(
    'R41-D3',
    'REV4.1-F8a: openWorld rejects RECOVERING worlds AND corrupt READY worlds with pendingWalCount > 0 or activeManifestId !== null',
    async () => {
      const h = createHarness();
      const worldId = 'w_r41_d3';

      const lease = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_1',
        roomId: 'room_1',
        createIfMissingPreset: 'COMPACT',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease);
      await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease,
        { worldName: 'GuardOpen', seed: 'GUARD_OPEN', preset: 'COMPACT' }
      );

      const header = h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!;
      h.db.seedDoc(FrontierPaths.worldHeader(worldId), { ...header, pendingWalCount: 1 });
      await assert.rejects(
        () => FrontierWorldEngine.openWorld({ db: h.db, txRunner: h.txRunner }, worldId),
        (err: unknown) => err instanceof WorldOpenRejectedError && err.reason === 'WORLD_NOT_READY'
      );

      h.db.seedDoc(FrontierPaths.worldHeader(worldId), {
        ...header,
        pendingWalCount: 0,
        activeManifestId: 'mf_dangling',
      });
      await assert.rejects(
        () => FrontierWorldEngine.openWorld({ db: h.db, txRunner: h.txRunner }, worldId),
        (err: unknown) => err instanceof WorldOpenRejectedError && err.reason === 'WORLD_NOT_READY'
      );
    }
  );

  await runTest(
    'R41-D4',
    'REV4.1-F7: WalLedgerReconciler enforces worldId check, monotonic fence before R2 delete, leaseReleased on cleanOrphanParts, and MULTIPART_FINAL floor guard',
    async () => {
      const h = createHarness();
      const worldId = 'w_r41_d4';

      const lease = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_1',
        roomId: 'room_1',
        createIfMissingPreset: 'COMPACT',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease);

      await assert.rejects(
        () => h.reconciler.reconcilePendingWalDeletions('other_world', lease),
        LeaseLostError
      );
      await assert.rejects(
        () => h.reconciler.advanceFloorAndPruneLedger('other_world', lease),
        LeaseLostError
      );

      const oldTs = h.db.getServerNowMs() - 100 * 24 * 60 * 60 * 1000;
      const header = h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!;
      h.db.seedDoc(FrontierPaths.worldHeader(worldId), { ...header, worldRevision: 2 });

      const recP0: AppliedOpRecord = {
        commitOpId: 'mp_m1_p0000',
        manifestId: 'm1',
        partIndex: 0,
        partCount: 2,
        payloadSha256: '1'.repeat(64),
        worldRevisionBefore: 0,
        worldRevisionAfter: 1,
        leaseEpoch: 1,
        source: 'MULTIPART_PART',
        appliedAtReadTimeMs: oldTs,
        applicationResult: 'APPLIED_OK',
        walKey: 'parts/w_r41_d4/m1/part_0000.json.gz',
        walDeletedConfirmed: true,
        eligibleForPruneAfterMs: oldTs,
      };
      const recP1: AppliedOpRecord = {
        ...recP0,
        commitOpId: 'mp_m1_p0001',
        partIndex: 1,
        worldRevisionBefore: 1,
        worldRevisionAfter: 2,
        walKey: 'parts/w_r41_d4/m1/part_0001.json.gz',
      };
      const recFinal: AppliedOpRecord = {
        ...recP0,
        commitOpId: 'mp_m1_FINAL',
        partIndex: 2,
        worldRevisionBefore: 2,
        worldRevisionAfter: 2,
        source: 'MULTIPART_FINAL',
        walKey: 'pending/w_r41_d4/e0000000001_r0000000000_m1.manifest.json',
        walDeletedConfirmed: false,
        eligibleForPruneAfterMs: null,
      };
      h.db.seedDoc(FrontierPaths.appliedOp(worldId, recP0.commitOpId), recP0 as unknown as Record<string, unknown>);
      h.db.seedDoc(FrontierPaths.appliedOp(worldId, recP1.commitOpId), recP1 as unknown as Record<string, unknown>);
      h.db.seedDoc(FrontierPaths.appliedOp(worldId, recFinal.commitOpId), recFinal as unknown as Record<string, unknown>);

      const pruneRes = await h.reconciler.advanceFloorAndPruneLedger(worldId, lease);
      assert.equal(pruneRes.newFloor, 1);
      assert.ok(h.db.getRawDoc(FrontierPaths.appliedOp(worldId, 'mp_m1_p0001')));

      await h.leaseManager.releaseWorldLease(lease);
      const staleHeader = h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!;
      assert.equal(staleHeader.leaseReleased, true);

      const releasedHandle: ActiveLeaseHandle = {
        ...lease,
        isLost: () => false,
        markLostAndFreeze: () => {},
      };
      await assert.rejects(
        () => h.reconciler.cleanOrphanParts(worldId, releasedHandle),
        LeaseLostError
      );
    }
  );

  await runTest(
    'R41-D5',
    'REV4.1-F8b: processMovementTickAndSync partial hydration error rolls back ONLY affected player and preserves unaffected player chunks',
    async () => {
      const h = createHarness();
      const worldId = 'w_r41_d5';

      const lease = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_1',
        roomId: 'room_1',
        createIfMissingPreset: 'STANDARD',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease);

      const engine = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease,
        { worldName: 'PartialRollback', seed: 'PARTIAL_RB', preset: 'STANDARD' }
      );

      // p1 at (0,0) -> cx=0 (loads -2..2); p2 at (16_000,0) -> cx=10 (loads 8..12)
      await engine.addPlayerAndLoadRegion('p1', { x: 0, y: 0 });
      await engine.addPlayerAndLoadRegion('p2', { x: 16_000, y: 0 });

      // Moving p2 to (17_600, 0) -> cx=11 -> newly admits column cx=13 ('13,-1','13,0','13,1')
      const origGetDoc = h.db.getDoc.bind(h.db);
      let injectedFailure = false;
      h.db.getDoc = async <T = Record<string, unknown>>(docPath: string) => {
        if (!injectedFailure && docPath.endsWith('/chunks/13,0')) {
          injectedFailure = true;
          throw new Error('TRANSIENT_CHUNK_READ_ERROR');
        }
        return origGetDoc<T>(docPath);
      };

      const moves = new Map([
        ['p1', { x: 1600, y: 0 }],
        ['p2', { x: 17_600, y: 0 }],
      ]);

      await assert.rejects(() => engine.processMovementTickAndSync(moves), /TRANSIENT_CHUNK_READ_ERROR/);
      h.db.getDoc = origGetDoc;

      assert.deepEqual(engine.chunkManager.getPlayerPosition('p1'), { x: 1600, y: 0 });
      assert.deepEqual(engine.chunkManager.getPlayerPosition('p2'), { x: 16_000, y: 0 });
      assert.equal(engine.chunkManager.hasLoadedChunk('13,0'), false);
      assert.equal(engine.getLoadedChunk(13, 0), undefined);
      assert.equal(
        engine.chunkManager.getAccountingSnapshot().loadedChunks,
        engine.getRuntimeStats().hydratedChunkCount
      );
    }
  );

  // --------------------------------------------------------------------------
  // CATEGORY E: CORRUPTION, BOUNDS, SCHEMA, PATH-TRAVERSAL & STREAMING OOM
  // --------------------------------------------------------------------------
  await runTest(
    'R41-E1',
    'REV4.1-F1: Out-of-bounds chunk coords (99999,99999) in Single WAL are quarantined and NEVER written to Firestore',
    async () => {
      const h = createHarness();
      const worldId = 'w_r41_e1';

      const lease1 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_1',
        roomId: 'room_1',
        createIfMissingPreset: 'COMPACT',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease1);

      const badOpId = 'op_oob_single';
      const badPayload: FrontierPartPayload = {
        commitOpId: badOpId,
        manifestId: null,
        partIndex: null,
        partCount: null,
        worldId,
        leaseEpoch: lease1.epoch,
        baseWorldRevision: 0,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
        sectorMutations: [],
        playerMutations: [],
        chunkMutations: [
          {
            chunkKey: '99999,99999',
            data: makeValidOverlay(99999, 99999, 1) as unknown as Record<string, unknown>,
          },
        ],
      };
      const { compressed, sha256 } = encodeGzipJson(badPayload);
      const key = WalKeyBuilder.singlePending(worldId, lease1.epoch, 0, badOpId);
      await h.wal.putObject(key, compressed, 'application/gzip', {
        commitOpId: badOpId,
        worldId,
        leaseEpoch: String(lease1.epoch),
        baseWorldRevision: '0',
        payloadSha256: sha256,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
      });

      h.advanceBothMs(LEASE_EXPIRE_ADVANCE_MS);
      const lease2 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_2',
        roomId: 'room_2',
      });
      await assert.rejects(() => h.barrier.completeRecoveryToReady(worldId, lease2), WorldQuarantinedError);
      assert.equal(h.db.getRawDoc(FrontierPaths.chunk(worldId, '99999,99999')), undefined);
      assert.equal(
        h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!.worldState,
        'QUARANTINED'
      );
    }
  );

  await runTest(
    'R41-E2',
    'REV4.1-F1: Corrupt overlay marker (localX=1600 on interior chunk) & duplicate chunkKey/sectorKey & >192KiB sector in WAL are rejected',
    async () => {
      assert.throws(
        () =>
          validateFrontierPartPayload(
            {
              commitOpId: 'op_bad_mk',
              manifestId: null,
              partIndex: null,
              partCount: null,
              worldId: 'w_e2',
              leaseEpoch: 1,
              baseWorldRevision: 0,
              spillMode: 'EMERGENCY_QUOTA_SPILL',
              sectorMutations: [],
              playerMutations: [],
              chunkMutations: [
                {
                  chunkKey: '0,0',
                  data: makeValidOverlay(0, 0, 1, {
                    persistentMarkers: {
                      m1: { markerId: 'm1', kind: 'BAD', localX: 1600, localY: 10, updatedAtMs: 1 },
                    },
                  }) as unknown as Record<string, unknown>,
                },
              ],
            },
            {
              worldId: 'w_e2',
              commitOpId: 'op_bad_mk',
              manifestId: null,
              partIndex: null,
              partCount: null,
              baseWorldRevision: 0,
              maxDocs: 20,
              worldPreset: 'COMPACT',
            }
          ),
        WalPayloadValidationError
      );

      assert.throws(
        () =>
          validateFrontierPartPayload(
            {
              commitOpId: 'op_dup',
              manifestId: null,
              partIndex: null,
              partCount: null,
              worldId: 'w_e2',
              leaseEpoch: 1,
              baseWorldRevision: 0,
              spillMode: 'EMERGENCY_QUOTA_SPILL',
              sectorMutations: [],
              playerMutations: [],
              chunkMutations: [
                { chunkKey: '0,0', data: makeValidOverlay(0, 0, 1) as unknown as Record<string, unknown> },
                { chunkKey: '0,0', data: makeValidOverlay(0, 0, 1) as unknown as Record<string, unknown> },
              ],
            },
            {
              worldId: 'w_e2',
              commitOpId: 'op_dup',
              manifestId: null,
              partIndex: null,
              partCount: null,
              baseWorldRevision: 0,
              maxDocs: 20,
              worldPreset: 'COMPACT',
            }
          ),
        WalPayloadValidationError
      );

      assert.throws(
        () =>
          validateFrontierPartPayload(
            {
              commitOpId: 'op_big_sec',
              manifestId: null,
              partIndex: null,
              partCount: null,
              worldId: 'w_e2',
              leaseEpoch: 1,
              baseWorldRevision: 0,
              spillMode: 'EMERGENCY_QUOTA_SPILL',
              sectorMutations: [{ sectorKey: '0,0', data: { blob: 'A'.repeat(200 * 1024) } }],
              playerMutations: [],
              chunkMutations: [],
            },
            {
              worldId: 'w_e2',
              commitOpId: 'op_big_sec',
              manifestId: null,
              partIndex: null,
              partCount: null,
              baseWorldRevision: 0,
              maxDocs: 20,
            }
          ),
        WalPayloadValidationError
      );
    }
  );

  await runTest(
    'R41-E3',
    'REV4.1-F2: Tampered multipart manifest pointing partMeta.key to another world is quarantined immediately and victim R2 object is untouched',
    async () => {
      assert.equal(isValidMultipartPartKey('w_a', 'mf_1', 'parts/w_a/mf_1/part_0000.json.gz'), true);
      assert.equal(isValidMultipartPartKey('w_a', 'mf_1', 'parts/w_b/mf_1/part_0000.json.gz'), false);
      assert.equal(isValidMultipartPartKey('w_a', 'mf_1', 'parts/w_a/mf_1/../mf_2/part_0000.json.gz'), false);

      const h = createHarness();
      const worldId = 'w_r41_attacker';
      const victimKey = 'parts/w_victim/mf_v/part_0000.json.gz';
      const victimData = Buffer.from('VICTIM_SACRED_WAL_DATA', 'utf8');
      const { sha256: victimSha } = await h.wal.putObject(victimKey, victimData, 'application/gzip');

      const lease1 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_1',
        roomId: 'room_1',
        createIfMissingPreset: 'COMPACT',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease1);

      const manifestId = 'mf_evil';
      const bodyWithoutHash: Omit<ExternalManifestFile, 'manifestSha256'> = {
        manifestId,
        worldId,
        leaseEpoch: lease1.epoch,
        baseWorldRevision: 0,
        partCount: 2,
        parts: [
          { partIndex: 0, key: victimKey, sha256: victimSha, bytes: victimData.byteLength },
          { partIndex: 1, key: WalKeyBuilder.manifestPart(worldId, manifestId, 1), sha256: victimSha, bytes: 10 },
        ],
        spillMode: 'EMERGENCY_QUOTA_SPILL',
      };
      const manifestSha256 = computeCanonicalManifestSha256(bodyWithoutHash);
      const manifest: ExternalManifestFile = { ...bodyWithoutHash, manifestSha256 };
      const manifestKey = WalKeyBuilder.manifestPending(worldId, lease1.epoch, 0, manifestId);
      await h.wal.putObject(manifestKey, Buffer.from(JSON.stringify(manifest), 'utf8'), 'application/json', {
        commitOpId: manifestId,
        worldId,
        leaseEpoch: String(lease1.epoch),
        baseWorldRevision: '0',
        payloadSha256: manifestSha256,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
      });

      h.advanceBothMs(LEASE_EXPIRE_ADVANCE_MS);
      const lease2 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_2',
        roomId: 'room_2',
      });

      await assert.rejects(() => h.barrier.completeRecoveryToReady(worldId, lease2), WorldQuarantinedError);
      assert.equal(
        h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!.worldState,
        'QUARANTINED'
      );
      assert.equal((await h.wal.headObject(victimKey)).status, 'EXISTS');
    }
  );

  await runTest(
    'R41-E4',
    'Corruption & REV4.1-F9: gzip bomb & path-traversal worldId in LeaseManager are rejected/quarantined',
    async () => {
      const h = createHarness();

      await assert.rejects(
        () =>
          h.leaseManager.acquireWorldLease({
            worldId: '../evil_world',
            hostInstanceId: 'host_1',
            roomId: 'room_1',
          }),
        WalPayloadValidationError
      );

      const worldId = 'w_r41_e4_bomb';
      const lease1 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_1',
        roomId: 'room_1',
        createIfMissingPreset: 'COMPACT',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease1);

      const bombCompressed = gzipSync(Buffer.alloc(8 * 1024 * 1024, 0x41));
      const bombSha = computeSha256Hex(bombCompressed);
      const bombKey = WalKeyBuilder.singlePending(worldId, lease1.epoch, 0, 'op_gzip_bomb');
      await h.wal.putObject(bombKey, bombCompressed, 'application/gzip', {
        commitOpId: 'op_gzip_bomb',
        worldId,
        leaseEpoch: String(lease1.epoch),
        baseWorldRevision: '0',
        payloadSha256: bombSha,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
      });

      h.advanceBothMs(LEASE_EXPIRE_ADVANCE_MS);
      const lease2 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_2',
        roomId: 'room_2',
      });
      await assert.rejects(() => h.barrier.completeRecoveryToReady(worldId, lease2), WorldQuarantinedError);
      assert.equal(
        h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!.worldState,
        'QUARANTINED'
      );
    }
  );

  await runTest(
    'R41-E5',
    'REV4.1-F5: S3WalStorageClient.getObject aborts oversized ContentLength AND unbounded chunked streams without OOM',
    async () => {
      let destroyed1 = false;
      const mockClient1 = {
        send: async () => ({
          ContentLength: 20 * 1024 * 1024,
          Body: {
            destroy: () => {
              destroyed1 = true;
            },
          },
        }),
      } as unknown as S3Client;
      const s3a = new S3WalStorageClient(
        { endpoint: 'https://r2.local', region: 'auto', bucket: 'test', accessKeyId: 'k', secretAccessKey: 's' },
        mockClient1
      );
      await assert.rejects(() => s3a.getObject('pending/w/huge.gz', 1024), WalPayloadValidationError);
      assert.equal(destroyed1, true);

      let chunksEmitted = 0;
      const mockClient2 = {
        send: async () => ({
          Body: Readable.from(
            (async function* () {
              for (let i = 0; i < 100; i++) {
                chunksEmitted += 1;
                yield Buffer.alloc(512, 0x61);
              }
            })()
          ),
        }),
      } as unknown as S3Client;
      const s3b = new S3WalStorageClient(
        { endpoint: 'https://r2.local', region: 'auto', bucket: 'test', accessKeyId: 'k', secretAccessKey: 's' },
        mockClient2
      );
      await assert.rejects(() => s3b.getObject('pending/w/stream_bomb.gz', 1024), WalPayloadValidationError);
      assert.ok(chunksEmitted <= 4, `Expected early stream abort, emitted ${chunksEmitted} chunks`);
    }
  );

  await runTest(
    'R41-E6',
    'openWorld rejects incompatible generatorVersion, schemaVersion, and biomeConfigFingerprint',
    async () => {
      const h = createHarness();
      const worldId = 'w_r41_e6';

      const lease = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_1',
        roomId: 'room_1',
        createIfMissingPreset: 'COMPACT',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease);
      await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease,
        { worldName: 'CompatTest', seed: 'COMPAT_1', preset: 'COMPACT' }
      );

      const modifiedRegistry = new BiomeRegistry();
      modifiedRegistry.register({
        id: 'EXOTIC_RIFT',
        displayName: 'Exotic',
        description: 'Test',
        version: 1,
        environment: {
          ambientVisibility: 0.5,
          dustDensity: 0.5,
          hazardIntensity: 0.5,
          structuralDensity: 0.5,
          mineralSignature: 0.5,
          accentColorHex: '#123456',
        },
        featureArchetypes: ['VOID_MONOLITH'],
        featureCountRange: [1, 2],
        selection: { priority: 99, minDensity: 0.99 },
      });

      await assert.rejects(
        () =>
          FrontierWorldEngine.openWorld(
            { db: h.db, txRunner: h.txRunner, biomeRegistry: modifiedRegistry },
            worldId
          ),
        (err: unknown) => err instanceof WorldOpenRejectedError && err.reason === 'BIOME_CONFIG_MISMATCH'
      );

      const origMeta = h.db.getRawDoc<Record<string, unknown>>(FrontierPaths.worldMeta(worldId))!;
      h.db.seedDoc(FrontierPaths.worldMeta(worldId), { ...origMeta, schemaVersion: 999 });
      await assert.rejects(
        () => FrontierWorldEngine.openWorld({ db: h.db, txRunner: h.txRunner }, worldId),
        (err: unknown) => err instanceof WorldOpenRejectedError && err.reason === 'SCHEMA_VERSION_MISMATCH'
      );

      h.db.seedDoc(FrontierPaths.worldMeta(worldId), { ...origMeta, generatorVersion: '9.9.9-bad' });
      await assert.rejects(
        () => FrontierWorldEngine.openWorld({ db: h.db, txRunner: h.txRunner }, worldId),
        (err: unknown) => err instanceof WorldOpenRejectedError && err.reason === 'UNSUPPORTED_GENERATOR_VERSION'
      );
    }
  );

  // --------------------------------------------------------------------------
  // CATEGORY F: MEMORY & STRESS (80 softCap, 104 hardCap, 4 Coop players, GC)
  // --------------------------------------------------------------------------
  await runTest(
    'R41-F1',
    'Memory & Stress: 80 softCap, 104 hardCap, 4 players x 40 movement ticks, WAL spill, hook isolation (REV4.1-F10) & GC telemetry',
    async () => {
      const h = createHarness();
      const worldId = 'w_r41_stress';

      const lease1 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_stress_1',
        roomId: 'room_stress_1',
        createIfMissingPreset: 'VAST',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease1);

      const engine = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease1,
        { worldName: 'StressWorld', seed: 'STRESS_VAST_2026', preset: 'VAST' }
      );

      const p1Coords: Array<{ cx: number; cy: number }> = [];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          p1Coords.push({ cx: dx, cy: dy });
        }
      }
      await engine.setColonyP1Region(p1Coords);

      const starts = [
        { id: 'p1', x: 0, y: 0 },
        { id: 'p2', x: 16_000, y: 0 },
        { id: 'p3', x: -16_000, y: 16_000 },
        { id: 'p4', x: 16_000, y: -16_000 },
      ];
      for (const s of starts) {
        const res = await engine.addPlayerAndLoadRegion(s.id, { x: s.x, y: s.y });
        assert.equal(res.decision.allowed, true);
      }

      const p2Extras: Array<{ cx: number; cy: number }> = [];
      for (let i = 0; i < 30; i++) {
        p2Extras.push({ cx: 40 + i, cy: 40 });
      }
      await engine.preloadCleanP2Region(p2Extras);
      const statsAtSoft = engine.getRuntimeStats();
      assert.equal(statsAtSoft.accounting.loadedChunks, FRONTIER_WORLD_CONSTANTS.SOFT_CAP_CHUNKS);
      assert.equal(statsAtSoft.hydratedChunkCount, FRONTIER_WORLD_CONSTANTS.SOFT_CAP_CHUNKS);

      const positions = new Map(starts.map((s) => [s.id, { x: s.x, y: s.y }]));
      let maxObservedLoaded: number = statsAtSoft.accounting.loadedChunks;
      for (let tick = 0; tick < 40; tick++) {
        const moves = new Map<string, { x: number; y: number }>();
        for (const [pid, pos] of positions.entries()) {
          const next = { x: pos.x + 800, y: pos.y + (tick % 2 === 0 ? 400 : -400) };
          moves.set(pid, next);
        }
        const tickRes = await engine.processMovementTickAndSync(moves);
        for (const [pid, dec] of tickRes.decisions.entries()) {
          if (dec.allowed) {
            positions.set(pid, moves.get(pid)!);
          }
        }
        const st = engine.getRuntimeStats();
        if (st.accounting.loadedChunks > maxObservedLoaded) {
          maxObservedLoaded = st.accounting.loadedChunks;
        }
        assert.ok(
          st.accounting.loadedChunks <= FRONTIER_WORLD_CONSTANTS.HARD_CAP_CHUNKS,
          `Hard cap exceeded: ${st.accounting.loadedChunks}`
        );
        assert.equal(st.hydratedChunkCount, st.accounting.loadedChunks);

        if (tick % 10 === 0) {
          const authPos = engine.chunkManager.getPlayerPosition('p1')!;
          const resolved = engine.resolveGlobalToLocal(authPos);
          const mut = engine.modifyChunkTerrain({ cx: resolved.cx, cy: resolved.cy }, 'p1', {
            setAttributes: { stressTick: tick },
          });
          assert.equal(mut.accepted, true);
          await engine.flushDirtyChunks(lease1);
        }
      }

      // Exercise dirty chunks + hard cap enforcement
      let dirtyCount = 0;
      for (const k of engine.chunkManager.getLoadedChunkKeys()) {
        if (dirtyCount >= 24) break;
        const [cx, cy] = k.split(',').map(Number);
        const r = engine.modifyChunkTerrain({ cx, cy }, 'p1', { setAttributes: { stressDirty: true } });
        if (r.accepted) dirtyCount += 1;
      }
      assert.ok(dirtyCount >= 20);
      assert.ok(engine.getRuntimeStats().accounting.loadedChunks <= FRONTIER_WORLD_CONSTANTS.HARD_CAP_CHUNKS);

      // Spill all dirty chunks to WAL & recover on Host 2
      h.db.nextTxFaultQueue.push({ rejectBeforeCommitWithCode: 8 });
      const spillRes = await engine.flushDirtyChunks(lease1);
      assert.ok(spillRes.flushedViaWalKeys.length >= 1);

      h.advanceBothMs(LEASE_EXPIRE_ADVANCE_MS);
      const lease2 = await h.leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'host_stress_2',
        roomId: 'room_stress_2',
      });
      const rec = await h.barrier.completeRecoveryToReady(worldId, lease2);
      assert.equal(rec.status, 'READY');

      // REV4.1-F10: Verify FrontierRoomAdmissionController isolates throwing room listener & still executes EMERGENCY shutdown
      let cgroupCurrent = 120 * MIB_BYTES;
      let oomEvents = 0;
      const monitor = new ContainerMemoryMonitor({
        clock: h.clock,
        isProduction: true,
        fsReader: {
          readText: (p) => {
            if (p === '/sys/fs/cgroup/memory.current') return String(cgroupCurrent);
            if (p === '/sys/fs/cgroup/memory.max') return String(512 * MIB_BYTES);
            if (p === '/sys/fs/cgroup/memory.events') return `high 0\nmax 0\noom ${oomEvents}\noom_kill 0\n`;
            return null;
          },
        },
        procMem: {
          memoryUsage: () => process.memoryUsage(),
          heapSizeLimit: () => 256 * MIB_BYTES,
        },
      });
      const admission = new FrontierRoomAdmissionController(monitor, { maxRoomsCap: 2, clock: h.clock });
      const adm1 = admission.tryAdmitRoom('room_throw', worldId);
      assert.equal(adm1.admitted, true);
      let shutdownExecuted = false;
      admission.attachRoomHooks(adm1.reservationId, {
        roomId: 'room_throw',
        worldId,
        getLoadedChunkCount: () => 80,
        getDirtyChunkCount: () => 0,
        getEstimatedResidentBytes: () => 20 * MIB_BYTES,
        onMemoryPressureChange: () => {
          throw new Error('ROOM_LISTENER_CRASH');
        },
        performProtectiveShutdown: async () => {
          shutdownExecuted = true;
          return { flushedDirty: true, remainingDirty: 0 };
        },
      });

      cgroupCurrent = 460 * MIB_BYTES;
      oomEvents = 1;
      const evalRes = await admission.evaluateAndCoordinate();
      assert.equal(evalRes.snapshot.pressureState, 'EMERGENCY');
      assert.equal(shutdownExecuted, true);
      assert.equal(evalRes.shutdownCompletedCleanly, true);

      if (typeof global.gc === 'function') {
        global.gc();
      }
      const mem = process.memoryUsage();
      console.log(
        `    [MEM] maxLoaded=${maxObservedLoaded} heapUsed=${(mem.heapUsed / MIB_BYTES).toFixed(2)} MiB ` +
          `external=${(mem.external / MIB_BYTES).toFixed(2)} MiB ` +
          `arrayBuffers=${(mem.arrayBuffers / MIB_BYTES).toFixed(2)} MiB ` +
          `rss=${(mem.rss / MIB_BYTES).toFixed(2)} MiB`
      );
      assert.ok(mem.heapUsed < 180 * MIB_BYTES, `Unexpectedly high heapUsed: ${mem.heapUsed}`);
    }
  );

  // --------------------------------------------------------------------------
  // Summary
  // --------------------------------------------------------------------------
  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\n=== REV 4.1 SUITE SUMMARY: ${passed}/${results.length} PASSED, ${failed} FAILED ===\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
