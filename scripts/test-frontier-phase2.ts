/**
 * GEOMETRIC ARENA: FRONTIER — PHASE 2 + PHASE 2.1 (REV 4.0 HARDENING) VERIFICATION & BENCHMARK SUITE
 *
 * Covers all original Phase 2 requirements (P2-01..P2-12) PLUS full REV 4.0 regression coverage:
 *  - P2.1-C1: Multi-spill WAL chain, LIVE commit prohibition after spill, pre-PUT lease fence check,
 *             mutation freeze (WAL_DRAIN_REQUIRED), and Host B RecoveryBarrierService ordered drain.
 *  - P2.1-C2: Recursive Firestore merge emulator fidelity + deletion persistence (zero resurrection)
 *             across BOTH single-WAL emergency spill AND WAL_MULTIPART recovery.
 *  - P2.1-C3: Transient Firestore read failure in hydrateChunkByKey emits ZERO UnhandledPromiseRejection
 *             and allows clean retry.
 *  - P2.1-H1: Invalid overlay deltas (bounds, status, unknown featureId [L2], NaN, >192 KiB) NEVER
 *             wedge chunks dirty or mutate prior state.
 *  - P2.1-H2: Concurrent flushDirtyChunks mutex serialization + external worldRevision bump retry
 *             with dropped TCP ACK reconciliation (zero false APPLIED_INCONSISTENT quarantine).
 *  - P2.1-H3: Strict openWorld & createWorld guards (QUARANTINED, RECOVERING, REPLAYING_MULTIPART,
 *             unsupported generatorVersion, schemaVersion, biomeConfigFingerprint [L1], preset mismatch).
 *  - P2.1-H4: Zero phantom chunks on partial hydration failures (spawn, movement, P1, P2) + eviction
 *             during in-flight hydration returns null.
 *  - P2.1-H5: 192 KiB overlay cap, cardinality caps, and byte-aware multi-chunk flush partitioning.
 *  - P2.1-M1/M2: Interior [0, 1600) vs outer boundary 1600 local bounds + centerSectorKey clarity.
 *  - P2.1-M4: Strict WalStorageClient chunkMutations validation & parsePersistedChunkOverlay integrity.
 *  - P2-BENCH (M3): JIT-warmed 2,000-chunk p50/p95/p99/max benchmark + calibrated memory vs V8 heap.
 */

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  BUILT_IN_BIOMES,
  BiomeRegistry,
  ChunkOverlayLimitError,
  DEFAULT_FRONTIER_WORLD_PRESET,
  FRONTIER_WORLD_CONSTANTS,
  FrontierPaths,
  FrontierTransactionRunner,
  FrontierWorldEngine,
  InMemoryWalStorageClient,
  LeaseLostError,
  LeaseManager,
  MultipartRecoveryService,
  OutOfWorldBoundsError,
  ProceduralWorldGenerator,
  RecoveryBarrierService,
  WORLD_PRESET_BOUNDS,
  WalDrainRequiredError,
  WalIntentQueue,
  WorldOpenRejectedError,
  chunkKey,
  createDefaultBiomeRegistry,
  deriveSeedMaterial,
  parsePersistedChunkOverlay,
  resolveGlobalToLocal,
  resolveLocalToGlobal,
  validateFrontierPartPayload,
  worldPxToSectorKey,
  type BiomeDefinition,
  type FrontierPartPayload,
  type FrontierWorldHeader,
  type MonotonicClock,
  type PersistentChunkOverlay,
  type WorldMetaDocument,
  type WorldPreset,
} from '../server/frontier/index.ts';
import { InMemoryFirestoreEmulator } from './frontier/InMemoryFirestoreEmulator.ts';

class VirtualClock implements MonotonicClock {
  private ns: bigint;
  private wallMs: number;

  constructor(initialWallMs = 1_750_000_000_000) {
    this.wallMs = initialWallMs;
    this.ns = 20_000_000_000_000n;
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

  async sleepMs(ms: number): Promise<void> {
    this.advanceMs(ms);
  }
}

interface TestResult {
  readonly id: string;
  readonly name: string;
  readonly category: 'UNIT' | 'EMULATED' | 'BENCHMARK';
  readonly passed: boolean;
  readonly durationMs: number;
  readonly error?: string;
}

const results: TestResult[] = [];

async function runTest(
  id: string,
  name: string,
  category: 'UNIT' | 'EMULATED' | 'BENCHMARK',
  fn: () => Promise<void> | void
): Promise<void> {
  const t0 = performance.now();
  try {
    await fn();
    const dt = performance.now() - t0;
    results.push({ id, name, category, passed: true, durationMs: dt });
    console.log(`  [PASS] ${id} (${category}, ${dt.toFixed(1)} ms) — ${name}`);
  } catch (err) {
    const dt = performance.now() - t0;
    const msg = err instanceof Error ? err.stack ?? err.message : String(err);
    results.push({ id, name, category, passed: false, durationMs: dt, error: msg });
    console.error(`  [FAIL] ${id} (${category}, ${dt.toFixed(1)} ms) — ${name}\n${msg}`);
  }
}

function createPhase2Harness(initialWallMs = 1_750_000_000_000) {
  const clock = new VirtualClock(initialWallMs);
  const db = new InMemoryFirestoreEmulator(clock.nowWallMs());
  const wal = new InMemoryWalStorageClient(() => clock.nowWallMs());
  const txRunner = new FrontierTransactionRunner(db, clock);
  const leaseMgr = new LeaseManager(db, txRunner, clock);
  const intentQueue = new WalIntentQueue(db, txRunner);
  const multipart = new MultipartRecoveryService(db, txRunner, wal, clock);
  const barrier = new RecoveryBarrierService(db, txRunner, wal, intentQueue, multipart, clock);
  return { clock, db, wal, txRunner, leaseMgr, intentQueue, multipart, barrier };
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * sorted.length)));
  return sorted[idx];
}

async function main(): Promise<void> {
  console.log('\n=== GEOMETRIC ARENA: FRONTIER — PHASE 2 & 2.1 VERIFICATION SUITE ===\n');

  // --------------------------------------------------------------------------
  // P2-01: Distinct seeds produce distinct worlds & biome distributions
  // --------------------------------------------------------------------------
  await runTest(
    'P2-01',
    'Two distinct seeds produce distinct world identities, terrain fingerprints, and biome layouts',
    'UNIT',
    () => {
      const seedA = deriveSeedMaterial('frontier-alpha-2026');
      const seedB = deriveSeedMaterial('frontier-omega-9999');
      assert.notEqual(seedA.seedHashHex, seedB.seedHashHex);

      const genA = new ProceduralWorldGenerator({
        worldId: 'world_seed_a',
        seed: 'frontier-alpha-2026',
        preset: 'VAST',
      });
      const genB = new ProceduralWorldGenerator({
        worldId: 'world_seed_a',
        seed: 'frontier-omega-9999',
        preset: 'VAST',
      });

      let diffFingerprints = 0;
      let diffBiomes = 0;
      const sampleCount = 81;
      for (let cx = -4; cx <= 4; cx++) {
        for (let cy = -4; cy <= 4; cy++) {
          const a = genA.generateChunk(cx, cy);
          const b = genB.generateChunk(cx, cy);
          if (a.terrainFingerprintSha256 !== b.terrainFingerprintSha256) diffFingerprints += 1;
          if (a.biomeId !== b.biomeId) diffBiomes += 1;
        }
      }

      assert.equal(diffFingerprints, sampleCount, 'Every sampled chunk must differ between distinct seeds');
      assert.ok(diffBiomes >= 20, `Expected substantial biome divergence, got ${diffBiomes}/${sampleCount}`);
    }
  );

  // --------------------------------------------------------------------------
  // P2-02: Same seed + coordinates produce byte-identical terrain across instances
  // --------------------------------------------------------------------------
  await runTest(
    'P2-02',
    'Same seed + coordinates produce byte-identical terrain across repeated runs and fresh generators',
    'UNIT',
    () => {
      const coords = [
        { cx: 0, cy: 0 },
        { cx: -12, cy: 7 },
        { cx: 128, cy: -128 },
        { cx: -128, cy: 128 },
        { cx: 45, cy: 91 },
      ];

      const gen1 = new ProceduralWorldGenerator({
        worldId: 'world_det_01',
        seed: 'deterministic-seed-42',
        preset: 'VAST',
      });
      const gen2 = new ProceduralWorldGenerator({
        worldId: 'world_det_01',
        seed: '  deterministic-seed-42  ',
        preset: 'VAST',
      });

      for (const { cx, cy } of coords) {
        const c1 = gen1.generateChunk(cx, cy);
        const c2 = gen2.generateChunk(cx, cy);
        const c3 = gen1.generateChunk(cx, cy);
        assert.equal(c1.terrainFingerprintSha256, c2.terrainFingerprintSha256);
        assert.equal(c1.terrainFingerprintSha256, c3.terrainFingerprintSha256);
        assert.deepEqual(c1, c2);
        assert.deepEqual(c1, c3);
        assert.equal(Object.isFrozen(c1), true, 'Procedural base terrain must be immutable/frozen');
      }
    }
  );

  // --------------------------------------------------------------------------
  // P2-03: Strict order-independence (forward vs reverse vs shuffled load order)
  // --------------------------------------------------------------------------
  await runTest(
    'P2-03',
    'Chunk terrain & biome generation is 100% independent of load order and player position',
    'EMULATED',
    async () => {
      const targetCoords = [
        { cx: -5, cy: -5 },
        { cx: -2, cy: 3 },
        { cx: 0, cy: 0 },
        { cx: 4, cy: -3 },
        { cx: 7, cy: 6 },
        { cx: -8, cy: 8 },
        { cx: 8, cy: -8 },
      ];

      const runOrder = async (
        worldId: string,
        order: readonly { cx: number; cy: number }[],
        playerSpawn: { x: number; y: number }
      ) => {
        const h = createPhase2Harness();
        const lease = await h.leaseMgr.acquireWorldLease({
          worldId,
          hostInstanceId: 'inst_order',
          roomId: 'room_order',
          createIfMissingPreset: 'COMPACT',
        });
        await h.barrier.completeRecoveryToReady(worldId, lease);

        const engine = await FrontierWorldEngine.createWorld(
          { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
          lease,
          { worldName: 'Order Test', seed: 'order-invariance-seed', preset: 'COMPACT' }
        );

        await engine.addPlayerAndLoadRegion('p_order', playerSpawn);
        const map = new Map<string, string>();
        for (const c of order) {
          const loaded = await engine.requestCleanChunkLoad(c.cx, c.cy);
          assert.ok(loaded, `Chunk (${c.cx},${c.cy}) should load`);
          map.set(
            loaded.chunkKey,
            JSON.stringify({
              biomeId: loaded.baseTerrain.biomeId,
              regionId: loaded.baseTerrain.regionId,
              fingerprint: loaded.baseTerrain.terrainFingerprintSha256,
              features: loaded.baseTerrain.features,
            })
          );
        }
        return map;
      };

      const forward = await runOrder('w_ord_same', targetCoords, { x: 0, y: 0 });
      const reversed = await runOrder('w_ord_same', [...targetCoords].reverse(), {
        x: -10_000,
        y: 10_000,
      });
      const shuffled = await runOrder(
        'w_ord_same',
        [
          targetCoords[3],
          targetCoords[6],
          targetCoords[0],
          targetCoords[4],
          targetCoords[1],
          targetCoords[5],
          targetCoords[2],
        ],
        { x: 12_000, y: -12_000 }
      );

      for (const c of targetCoords) {
        const k = chunkKey(c.cx, c.cy);
        assert.equal(forward.get(k), reversed.get(k), `Forward vs reverse mismatch at ${k}`);
        assert.equal(forward.get(k), shuffled.get(k), `Forward vs shuffled mismatch at ${k}`);
      }
    }
  );

  // --------------------------------------------------------------------------
  // P2-04: 5 built-in biomes + extensible custom biome architecture
  // --------------------------------------------------------------------------
  await runTest(
    'P2-04',
    'All 5 required biomes exist, materialize deterministically from seed+coords, and registry is extensible',
    'UNIT',
    () => {
      const registry = createDefaultBiomeRegistry();
      const requiredIds = [
        'DEEP_SPACE',
        'ASTEROID_FIELD',
        'MINERAL_REGION',
        'NEBULA',
        'HAZARD_REGION',
      ] as const;

      assert.equal(BUILT_IN_BIOMES.length, 5);
      for (const id of requiredIds) {
        assert.equal(registry.has(id), true, `Missing required biome: ${id}`);
      }

      const gen = new ProceduralWorldGenerator({
        worldId: 'w_biomes',
        seed: 'biome-diversity-check-2026',
        preset: 'STANDARD',
        biomeRegistry: registry,
      });

      const counts = new Map<string, number>();
      for (let cx = -16; cx <= 16; cx++) {
        for (let cy = -16; cy <= 16; cy++) {
          const chunk = gen.generateChunk(cx, cy);
          counts.set(chunk.biomeId, (counts.get(chunk.biomeId) ?? 0) + 1);
        }
      }

      for (const id of requiredIds) {
        const count = counts.get(id) ?? 0;
        assert.ok(count > 0, `Required biome ${id} did not materialize across 33x33 sample grid`);
      }

      const extendedRegistry = new BiomeRegistry(BUILT_IN_BIOMES, 'DEEP_SPACE');
      const customBiome: BiomeDefinition = {
        id: 'CRYO_EXPANSE',
        displayName: 'Regiones criogénicas',
        description: 'Extensión de prueba para arquitectura modular de biomas.',
        version: 1,
        environment: {
          ambientVisibility: 0.65,
          dustDensity: 0.3,
          hazardIntensity: 0.45,
          structuralDensity: 0.6,
          mineralSignature: 0.7,
          accentColorHex: '#06b6d4',
        },
        featureArchetypes: ['VOID_MONOLITH', 'CRYSTAL_VEIN_OUTCROP'],
        featureCountRange: [3, 5],
        selection: {
          priority: 100,
          minDistanceChunks: 12,
          minRichness: 0.55,
        },
      };
      extendedRegistry.register(customBiome);
      assert.notEqual(extendedRegistry.getConfigFingerprint(), registry.getConfigFingerprint());

      const extGen = new ProceduralWorldGenerator({
        worldId: 'w_biomes_ext',
        seed: 'biome-diversity-check-2026',
        preset: 'STANDARD',
        biomeRegistry: extendedRegistry,
      });
      let cryoHits = 0;
      for (let cx = -20; cx <= 20; cx++) {
        for (let cy = -20; cy <= 20; cy++) {
          if (extGen.generateChunk(cx, cy).biomeId === 'CRYO_EXPANSE') cryoHits += 1;
        }
      }
      assert.ok(cryoHits > 0, 'Custom registered biome must materialize seamlessly without modifying core generator');
    }
  );

  // --------------------------------------------------------------------------
  // P2-05: Preset geometry (COMPACT=8, STANDARD=32, VAST=128 default, MAX_SAFE=512)
  // --------------------------------------------------------------------------
  await runTest(
    'P2-05',
    'All 4 world presets match exact approved radii, chunk totals, 1600px chunks, and closed upper boundaries',
    'UNIT',
    () => {
      assert.equal(FRONTIER_WORLD_CONSTANTS.CHUNK_SIZE_PX, 1600);
      assert.equal(DEFAULT_FRONTIER_WORLD_PRESET, 'VAST');

      const expected: Record<
        WorldPreset,
        { radius: number; perAxis: number; totalChunks: number; halfPx: number; totalPx: number }
      > = {
        COMPACT: { radius: 8, perAxis: 17, totalChunks: 289, halfPx: 13_600, totalPx: 27_200 },
        STANDARD: { radius: 32, perAxis: 65, totalChunks: 4_225, halfPx: 52_000, totalPx: 104_000 },
        VAST: { radius: 128, perAxis: 257, totalChunks: 66_049, halfPx: 205_600, totalPx: 411_200 },
        MAX_SAFE: { radius: 512, perAxis: 1025, totalChunks: 1_050_625, halfPx: 820_000, totalPx: 1_640_000 },
      };

      for (const [preset, spec] of Object.entries(expected) as Array<
        [WorldPreset, (typeof expected)[WorldPreset]]
      >) {
        const b = WORLD_PRESET_BOUNDS[preset];
        assert.equal(b.radiusChunks, spec.radius);
        assert.equal(b.minChunkIndex, -spec.radius);
        assert.equal(b.maxChunkIndex, spec.radius);
        assert.equal(b.chunksPerAxis, spec.perAxis);
        assert.equal(b.totalChunks, spec.totalChunks);
        assert.equal(b.halfExtentPx, spec.halfPx);
        assert.equal(b.totalExtentPx, spec.totalPx);

        const negEdge = resolveGlobalToLocal({ x: -spec.halfPx, y: -spec.halfPx }, b);
        assert.equal(negEdge.cx, -spec.radius);
        assert.equal(negEdge.cy, -spec.radius);
        assert.equal(negEdge.localX, 0);
        assert.equal(negEdge.localY, 0);

        const posEdge = resolveGlobalToLocal({ x: spec.halfPx, y: spec.halfPx }, b);
        assert.equal(posEdge.cx, spec.radius);
        assert.equal(posEdge.cy, spec.radius);
        assert.equal(posEdge.localX, 1600);
        assert.equal(posEdge.localY, 1600);

        const roundTrip = resolveLocalToGlobal(posEdge.cx, posEdge.cy, posEdge.localX, posEdge.localY, b);
        assert.deepEqual(roundTrip, { x: spec.halfPx, y: spec.halfPx });
      }
    }
  );

  // --------------------------------------------------------------------------
  // P2-06: Strict out-of-bounds rejection across all APIs
  // --------------------------------------------------------------------------
  await runTest(
    'P2-06',
    'Out-of-bounds coordinates rejected across global/local resolution, generator, preload, spawn, and movement',
    'EMULATED',
    async () => {
      const h = createPhase2Harness();
      const worldId = 'w_bounds_check';
      const lease = await h.leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_b',
        roomId: 'room_b',
        createIfMissingPreset: 'COMPACT',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease);

      const engine = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease,
        { worldName: 'Bounds World', seed: 'bounds-seed', preset: 'COMPACT' }
      );

      assert.throws(() => engine.resolveGlobalToLocal({ x: 13_600.01, y: 0 }), OutOfWorldBoundsError);
      assert.throws(() => engine.resolveGlobalToLocal({ x: 0, y: -13_601 }), OutOfWorldBoundsError);
      assert.throws(() => engine.resolveGlobalToLocal({ x: Number.NaN, y: 0 }), OutOfWorldBoundsError);

      assert.throws(() => engine.resolveLocalToGlobal(9, 0, 100, 100), OutOfWorldBoundsError);
      assert.throws(() => engine.resolveLocalToGlobal(0, -9, 100, 100), OutOfWorldBoundsError);
      assert.throws(() => engine.resolveLocalToGlobal(0, 0, -1, 100), OutOfWorldBoundsError);
      assert.throws(() => engine.resolveLocalToGlobal(0, 0, 1601, 100), OutOfWorldBoundsError);
      assert.throws(() => engine.resolveLocalToGlobal(0, 0, 1600, 100), OutOfWorldBoundsError);

      assert.throws(() => engine.generator.generateChunk(9, 0), OutOfWorldBoundsError);
      await assert.rejects(() => engine.requestCleanChunkLoad(-9, 0), OutOfWorldBoundsError);
      await assert.rejects(() => engine.preloadCleanP2Region([{ cx: 0, cy: 9 }]), OutOfWorldBoundsError);

      const badSpawn = await engine.addPlayerAndLoadRegion('p_oob', { x: 20_000, y: 0 });
      assert.equal(badSpawn.decision.allowed, false);
      if (!badSpawn.decision.allowed) {
        assert.equal(badSpawn.decision.reason, 'WORLD_BOUNDS_EXCEEDED');
      }

      const okSpawn = await engine.addPlayerAndLoadRegion('p_ok', { x: 0, y: 0 });
      assert.equal(okSpawn.decision.allowed, true);
      const badMove = await engine.processMovementTickAndSync(
        new Map([['p_ok', { x: 0, y: -13_600.5 }]])
      );
      const dec = badMove.decisions.get('p_ok')!;
      assert.equal(dec.allowed, false);
      if (!dec.allowed) {
        assert.equal(dec.reason, 'WORLD_BOUNDS_EXCEEDED');
      }
    }
  );

  // --------------------------------------------------------------------------
  // P2-07: Persistent identity & modifications survive clean unload/reload AND server restart
  // --------------------------------------------------------------------------
  await runTest(
    'P2-07',
    'World identity & chunk modifications survive clean unload/reload AND full server restart without overwriting baseTerrain',
    'EMULATED',
    async () => {
      const h = createPhase2Harness();
      const worldId = 'w_persist_01';
      const leaseA = await h.leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      await h.barrier.completeRecoveryToReady(worldId, leaseA);

      const engineA = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        leaseA,
        { worldName: 'Frontier Horizon Alpha', seed: 'horizon-seed-777' }
      );
      assert.equal(engineA.meta.preset, 'VAST');
      assert.equal(engineA.meta.radiusChunks, 128);

      const initialChunk = await engineA.requestCleanChunkLoad(5, -4);
      assert.ok(initialChunk);
      assert.equal(initialChunk.hasPersistentModifications, false);
      const originalFingerprint = initialChunk.baseTerrain.terrainFingerprintSha256;
      const originalFeatureCount = initialChunk.baseTerrain.features.length;
      assert.ok(originalFeatureCount >= 1);
      const removedFeatureId = initialChunk.baseTerrain.features[0].featureId;

      const modRes = engineA.modifyChunkTerrain({ cx: 5, cy: -4 }, 'player_1', {
        featureOverrides: [
          { featureId: removedFeatureId, status: 'CLEARED', alterationTag: 'excavated_test' },
        ],
        upsertMarkers: [
          {
            markerId: 'beacon_alpha',
            kind: 'SURVEY_MARKER',
            localX: 420.5,
            localY: 910.25,
            metadata: { sectorTag: 'north', verified: true },
          },
        ],
        setAttributes: { surveyed: true, surveyPass: 2 },
      });
      assert.equal(modRes.accepted, true);
      assert.ok(modRes.chunk);
      assert.equal(modRes.chunk.baseTerrain.terrainFingerprintSha256, originalFingerprint);
      assert.equal(modRes.chunk.baseTerrain.features.length, originalFeatureCount);
      assert.equal(modRes.chunk.effectiveFeatures.length, originalFeatureCount - 1);
      assert.equal(engineA.chunkManager.isChunkDirty('5,-4'), true);

      const flushRes = await engineA.flushDirtyChunks(leaseA);
      assert.deepEqual(flushRes.flushedChunkKeys, ['5,-4']);
      assert.equal(flushRes.remainingDirtyCount, 0);
      assert.equal(engineA.chunkManager.isChunkDirty('5,-4'), false);

      const unloadRes = engineA.unloadCleanChunk(5, -4);
      assert.equal(unloadRes.unloaded, true);
      assert.equal(engineA.getLoadedChunk(5, -4), undefined);

      const reloadedSame = await engineA.requestCleanChunkLoad(5, -4);
      assert.ok(reloadedSame);
      assert.equal(reloadedSame.baseTerrain.terrainFingerprintSha256, originalFingerprint);
      assert.equal(reloadedSame.hasPersistentModifications, true);
      assert.equal(reloadedSame.effectiveFeatures.length, originalFeatureCount - 1);
      assert.equal(reloadedSame.overlay!.persistentMarkers['beacon_alpha'].localX, 420.5);
      assert.equal(reloadedSame.overlay!.customAttributes['surveyPass'], 2);

      await h.leaseMgr.releaseWorldLease(leaseA);
      const leaseB = await h.leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_B',
        roomId: 'room_B',
      });
      await h.barrier.completeRecoveryToReady(worldId, leaseB);

      const engineB = await FrontierWorldEngine.openWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        worldId
      );

      assert.equal(engineB.meta.worldId, worldId);
      assert.equal(engineB.meta.worldName, 'Frontier Horizon Alpha');
      assert.equal(engineB.meta.seed, 'horizon-seed-777');
      assert.equal(engineB.meta.preset, 'VAST');
      assert.equal(engineB.getRuntimeStats().hydratedChunkCount, 0);

      const afterRestart = await engineB.requestCleanChunkLoad(5, -4);
      assert.ok(afterRestart);
      assert.equal(afterRestart.baseTerrain.terrainFingerprintSha256, originalFingerprint);
      assert.equal(afterRestart.effectiveFeatures.length, originalFeatureCount - 1);
      assert.deepEqual(afterRestart.overlay!.removedFeatureIds, [removedFeatureId]);
      assert.equal(afterRestart.overlay!.persistentMarkers['beacon_alpha'].kind, 'SURVEY_MARKER');
      assert.equal(afterRestart.overlay!.customAttributes['surveyed'], true);

      const persistedMeta = h.db.getRawDoc<WorldMetaDocument>(FrontierPaths.worldMeta(worldId));
      assert.ok(persistedMeta);
      assert.equal(persistedMeta.seedHashHex, engineA.meta.seedHashHex);
    }
  );

  // --------------------------------------------------------------------------
  // P2-08: Clean chunk unloading releases RAM cleanly without corruption
  // --------------------------------------------------------------------------
  await runTest(
    'P2-08',
    'Clean P2/P3 chunks unload cleanly, sync 1:1 with FrontierChunkManager, and reload without corruption',
    'EMULATED',
    async () => {
      const h = createPhase2Harness();
      const worldId = 'w_unload_clean';
      const lease = await h.leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_u',
        roomId: 'room_u',
        createIfMissingPreset: 'STANDARD',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease);

      const engine = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease,
        { worldName: 'Unload Test', seed: 'unload-clean-seed', preset: 'STANDARD' }
      );

      await engine.addPlayerAndLoadRegion('p0', { x: 0, y: 0 });
      const p2Coords = Array.from({ length: 10 }, (_, i) => ({ cx: 10 + i, cy: 10 }));
      await engine.preloadCleanP2Region(p2Coords);

      assert.equal(engine.getRuntimeStats().hydratedChunkCount, 25);
      assert.equal(engine.getRuntimeStats().accounting.loadedChunks, 25);

      const p0Refuse = engine.unloadCleanChunk(0, 0);
      assert.equal(p0Refuse.unloaded, false);
      if (!p0Refuse.unloaded) assert.equal(p0Refuse.reason, 'PINNED_P0_OR_P1');

      for (const c of p2Coords) {
        const res = engine.unloadCleanChunk(c.cx, c.cy);
        assert.equal(res.unloaded, true);
        assert.equal(engine.getLoadedChunk(c.cx, c.cy), undefined);
        assert.equal(engine.chunkManager.hasLoadedChunk(chunkKey(c.cx, c.cy)), false);
      }

      assert.equal(engine.getRuntimeStats().hydratedChunkCount, 15);
      assert.equal(engine.getRuntimeStats().accounting.loadedChunks, 15);

      const cReload = await engine.requestCleanChunkLoad(10, 10);
      assert.ok(cReload);
      assert.equal(
        cReload.baseTerrain.terrainFingerprintSha256,
        engine.generator.generateChunk(10, 10).terrainFingerprintSha256
      );
    }
  );

  // --------------------------------------------------------------------------
  // P2-09: Dirty chunks NEVER lost under pressure, eviction, explicit unload
  // --------------------------------------------------------------------------
  await runTest(
    'P2-09',
    'Dirty chunks are strictly protected under memory pressure, eviction, explicit unload, and concurrent mid-flush edits',
    'EMULATED',
    async () => {
      const h = createPhase2Harness();
      const worldId = 'w_dirty_guard';
      const lease = await h.leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_d',
        roomId: 'room_d',
        createIfMissingPreset: 'STANDARD',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease);

      const engine = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease,
        { worldName: 'Dirty Protection', seed: 'dirty-guard-seed', preset: 'STANDARD' }
      );

      await engine.addPlayerAndLoadRegion('p0', { x: 0, y: 0 });
      const p2Coords = Array.from({ length: 50 }, (_, i) => ({
        cx: 5 + (i % 10),
        cy: 5 + Math.floor(i / 10),
      }));
      await engine.preloadCleanP2Region(p2Coords);

      const dirtyTargets = p2Coords.slice(0, 5);
      for (const c of dirtyTargets) {
        const res = engine.modifyChunkTerrain(c, 'p0', {
          setAttributes: { dirtyCheck: true, coordX: c.cx },
        });
        assert.equal(res.accepted, true);
      }

      for (const c of dirtyTargets) {
        const u = engine.unloadCleanChunk(c.cx, c.cy);
        assert.equal(u.unloaded, false);
        if (!u.unloaded) assert.equal(u.reason, 'DIRTY_PROTECTED');
      }

      engine.setContainerMemoryState('CRITICAL');
      assert.equal(engine.getRuntimeStats().accounting.backpressureState, 'MUTATIONS_PAUSED');

      const pausedMod = engine.modifyChunkTerrain({ cx: 0, cy: 0 }, 'p0', {
        setAttributes: { shouldFail: true },
      });
      assert.equal(pausedMod.accepted, false);
      assert.equal(pausedMod.reason, 'MUTATIONS_PAUSED');

      for (const c of dirtyTargets) {
        const loaded = engine.getLoadedChunk(c.cx, c.cy);
        assert.ok(loaded, `Dirty chunk (${c.cx},${c.cy}) MUST NOT be evicted under CRITICAL memory pressure`);
        assert.equal(loaded.overlay?.customAttributes['dirtyCheck'], true);
        assert.equal(engine.chunkManager.isChunkDirty(chunkKey(c.cx, c.cy)), true);
      }

      engine.setContainerMemoryState('OK');
      const flushRes = await engine.flushDirtyChunks(lease);
      assert.equal(flushRes.flushedChunkKeys.length, 5);
      assert.equal(flushRes.remainingDirtyCount, 0);
    }
  );

  // --------------------------------------------------------------------------
  // P2-10: Concurrent multi-region & 4-player simultaneous loads
  // --------------------------------------------------------------------------
  await runTest(
    'P2-10',
    'Simultaneous multi-region & 4-player concurrent requests deduplicate single-flight loads & strictly enforce HARD_CAP=104',
    'EMULATED',
    async () => {
      const h = createPhase2Harness();
      const worldId = 'w_concurrent_4p';
      const lease = await h.leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_4p',
        roomId: 'room_4p',
        createIfMissingPreset: 'MAX_SAFE',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease);

      const engine = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease,
        { worldName: 'Coop Stress World', seed: 'coop-concurrent-seed-max', preset: 'MAX_SAFE' }
      );

      let getDocCallsForTarget = 0;
      const origGetDoc = h.db.getDoc.bind(h.db);
      const targetPath = FrontierPaths.chunk(worldId, '400,-400');
      h.db.getDoc = async <T = Record<string, unknown>>(path: string) => {
        if (path === targetPath) getDocCallsForTarget += 1;
        return origGetDoc<T>(path);
      };

      const parallelLoads = await Promise.all(
        Array.from({ length: 12 }, () => engine.requestCleanChunkLoad(400, -400))
      );
      h.db.getDoc = origGetDoc;

      assert.equal(getDocCallsForTarget, 1, 'Single-flight deduplication must issue exactly 1 read for 12 concurrent requests');
      for (const loaded of parallelLoads) {
        assert.ok(loaded);
        assert.equal(loaded.chunkKey, '400,-400');
        assert.equal(
          loaded.baseTerrain.terrainFingerprintSha256,
          parallelLoads[0]!.baseTerrain.terrainFingerprintSha256
        );
      }

      const spawns = [
        { id: 'p0', x: -500_000, y: -500_000 },
        { id: 'p1', x: 500_000, y: -500_000 },
        { id: 'p2', x: -500_000, y: 500_000 },
        { id: 'p3', x: 500_000, y: 500_000 },
      ];
      const spawnResults = await Promise.all(
        spawns.map((s) => engine.addPlayerAndLoadRegion(s.id, { x: s.x, y: s.y }))
      );
      for (const r of spawnResults) {
        assert.equal(r.decision.allowed, true);
        assert.equal(r.visibleChunks.length, 15);
      }

      const statsAfterSpawn = engine.getRuntimeStats();
      assert.equal(statsAfterSpawn.accounting.p0Chunks, 60);
      assert.ok(statsAfterSpawn.accounting.loadedChunks <= FRONTIER_WORLD_CONSTANTS.HARD_CAP_CHUNKS);
      assert.equal(statsAfterSpawn.hydratedChunkCount, statsAfterSpawn.accounting.loadedChunks);

      for (let step = 1; step <= 10; step++) {
        h.clock.advanceMs(1000);
        const moves = new Map(spawns.map((s) => [s.id, { x: s.x + step * 1600, y: s.y }]));
        await engine.processMovementTickAndSync(moves);
        const st = engine.getRuntimeStats();
        assert.ok(
          st.accounting.loadedChunks <= FRONTIER_WORLD_CONSTANTS.HARD_CAP_CHUNKS,
          `HARD_CAP violated at step ${step}: ${st.accounting.loadedChunks}`
        );
        assert.equal(
          st.hydratedChunkCount,
          st.accounting.loadedChunks,
          `Engine hydrated map diverged from FrontierChunkManager at step ${step}`
        );
      }
    }
  );

  // --------------------------------------------------------------------------
  // P2-11: Unified Phase 1 persistence — Emergency WAL spill + RecoveryBarrierService replay
  // --------------------------------------------------------------------------
  await runTest(
    'P2-11',
    'Unified Phase 1 WAL pipeline: QuotaExhaustedFastFailError spills chunkMutations -> RecoveryBarrierService replays durably -> openWorld restores overlay',
    'EMULATED',
    async () => {
      const h = createPhase2Harness();
      const worldId = 'w_wal_chunk_replay';
      const leaseA = await h.leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      await h.barrier.completeRecoveryToReady(worldId, leaseA);

      const engineA = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        leaseA,
        { worldName: 'WAL Recovery World', seed: 'wal-chunk-seed-88', preset: 'VAST' }
      );

      const chunk = await engineA.requestCleanChunkLoad(-12, 19);
      assert.ok(chunk);
      const targetFeatureId = chunk.baseTerrain.features[0].featureId;
      const mod = engineA.modifyChunkTerrain({ cx: -12, cy: 19 }, 'p_wal', {
        featureOverrides: [
          { featureId: targetFeatureId, status: 'CLEARED', alterationTag: 'wal_spill_test' },
        ],
        setAttributes: { recoveredFromWal: true },
      });
      assert.equal(mod.accepted, true);

      h.db.nextTxFaultQueue.push({ rejectBeforeCommitWithCode: 8 });
      const flushRes = await engineA.flushDirtyChunks(leaseA);
      assert.equal(flushRes.flushedViaWalKeys.length, 1);
      assert.equal(flushRes.walSpilledDrainRequired, true);
      assert.deepEqual(flushRes.flushedChunkKeys, ['-12,19']);
      assert.equal(flushRes.remainingDirtyCount, 0);

      assert.equal(h.db.getRawDoc(FrontierPaths.chunk(worldId, '-12,19')), undefined);
      assert.equal(h.wal.hasRawKey(flushRes.flushedViaWalKeys[0]), true);

      h.db.advanceServerClockMs(95_000);
      h.clock.advanceMs(95_000);
      const leaseB = await h.leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_B',
        roomId: 'room_B',
      });
      const recRes = await h.barrier.completeRecoveryToReady(worldId, leaseB);
      assert.equal(recRes.status, 'READY');
      assert.equal(recRes.appliedSingleOps, 1);

      const hdr = h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!;
      assert.equal(hdr.worldState, 'READY');
      assert.equal(hdr.pendingWalCount, 0);
      assert.equal(h.wal.hasRawKey(flushRes.flushedViaWalKeys[0]), false);

      const engineB = await FrontierWorldEngine.openWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        worldId
      );
      const recovered = await engineB.requestCleanChunkLoad(-12, 19);
      assert.ok(recovered);
      assert.equal(recovered.hasPersistentModifications, true);
      assert.deepEqual(recovered.overlay!.removedFeatureIds, [targetFeatureId]);
      assert.equal(recovered.overlay!.customAttributes['recoveredFromWal'], true);
      assert.equal(recovered.effectiveFeatures.length, chunk.baseTerrain.features.length - 1);
    }
  );

  // --------------------------------------------------------------------------
  // P2-12: Static guard — zero unprotected Firestore writes & zero legacy refs
  // --------------------------------------------------------------------------
  await runTest(
    'P2-12',
    'Static audit: zero direct Firestore writes outside txRunner & zero legacy/gameplay coupling in server/frontier/world',
    'UNIT',
    () => {
      const worldDir = resolve(process.cwd(), 'server/frontier/world');
      const files = readdirSync(worldDir).filter((f) => f.endsWith('.ts'));
      assert.ok(files.length >= 4);

      const forbiddenWritePatterns = [
        /\bsetDoc\s*\(/,
        /\bupdateDoc\s*\(/,
        /\bdeleteDoc\s*\(/,
        /Math\.random\s*\(/,
      ];
      const forbiddenLegacyPatterns = [
        /ArenaRoom/,
        /PlayerSchema/,
        /PlayerEconomySchema/,
        /ProductionStartupGuard/,
        /account_progress/,
      ];

      for (const file of files) {
        const rawContent = readFileSync(join(worldDir, file), 'utf8');
        const codeOnly = rawContent
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/\/\/.*$/gm, '');
        for (const rx of forbiddenWritePatterns) {
          assert.equal(rx.test(codeOnly), false, `Forbidden pattern ${rx} found in server/frontier/world/${file}`);
        }
        for (const rx of forbiddenLegacyPatterns) {
          assert.equal(rx.test(codeOnly), false, `Forbidden legacy reference ${rx} found in server/frontier/world/${file}`);
        }
      }
    }
  );

  // ==========================================================================
  // PHASE 2.1 (REV 4.0 HARDENING) MANDATORY REGRESSION TESTS
  // ==========================================================================

  // --------------------------------------------------------------------------
  // P2.1-C1: Multi-spill WAL chain, LIVE commit lock, mutation freeze, lease fence & Host B drain
  // --------------------------------------------------------------------------
  await runTest(
    'P2.1-C1',
    'C1: Multi-batch EMERGENCY_QUOTA_SPILL forbids subsequent LIVE commits, freezes new mutations, enforces lease fence before WAL PUT, and drains cleanly on Host B',
    'EMULATED',
    async () => {
      const h = createPhase2Harness();
      const worldId = 'w_c1_multispill';
      const leaseA = await h.leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      await h.barrier.completeRecoveryToReady(worldId, leaseA);

      const engineA = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        leaseA,
        { worldName: 'C1 MultiSpill', seed: 'c1-seed-2026', preset: 'VAST' }
      );

      // Load & dirty 3 distinct chunks BEFORE any spill
      const coords = [
        { cx: 1, cy: 1 },
        { cx: 2, cy: 2 },
        { cx: 3, cy: 3 },
      ];
      for (const c of coords) {
        await engineA.requestCleanChunkLoad(c.cx, c.cy);
        const r = engineA.modifyChunkTerrain(c, 'p1', {
          setAttributes: { batchTag: `chunk_${c.cx}` },
        });
        assert.equal(r.accepted, true);
      }

      // Inject RESOURCE_EXHAUSTED on batch 1 ONLY!
      // Without C1 fix, batches 2 & 3 would execute LIVE Firestore commits and fork worldRevision!
      h.db.nextTxFaultQueue.push({ rejectBeforeCommitWithCode: 8 });

      const flushRes = await engineA.flushDirtyChunks(leaseA, { maxChunksPerBatch: 1 });
      assert.equal(flushRes.walSpilledDrainRequired, true);
      assert.equal(engineA.isWalDrainRequired(), true);
      assert.equal(flushRes.flushedViaWalKeys.length, 3, 'ALL 3 batches must go to WAL (ZERO LIVE commits after first spill)');
      assert.equal(flushRes.flushedChunkKeys.length, 3);
      assert.equal(flushRes.remainingDirtyCount, 0);
      assert.equal(flushRes.worldRevisionAfter, 3);

      // Firestore worldRevision MUST STILL BE 0 (zero LIVE writes occurred after first spill)
      const hdrBeforeRecovery = h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!;
      assert.equal(hdrBeforeRecovery.worldRevision, 0);
      for (const c of coords) {
        assert.equal(h.db.getRawDoc(FrontierPaths.chunk(worldId, chunkKey(c.cx, c.cy))), undefined);
      }

      // New mutations MUST be frozen once walSpilledDrainRequired === true
      const frozenMod = engineA.modifyChunkTerrain({ cx: 1, cy: 1 }, 'p1', {
        setAttributes: { afterSpill: true },
      });
      assert.equal(frozenMod.accepted, false);
      assert.equal(frozenMod.reason, 'WAL_DRAIN_REQUIRED');

      // Host B acquires epoch 2 and runs RecoveryBarrierService -> MUST recover ALL 3 spills cleanly (rev 0->1->2->3)!
      h.db.advanceServerClockMs(95_000);
      h.clock.advanceMs(95_000);
      const leaseB = await h.leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_B',
        roomId: 'room_B',
      });
      const recRes = await h.barrier.completeRecoveryToReady(worldId, leaseB);
      assert.equal(recRes.status, 'READY');
      assert.equal(recRes.appliedSingleOps, 3);

      const hdrAfterRecovery = h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!;
      assert.equal(hdrAfterRecovery.worldState, 'READY');
      assert.equal(hdrAfterRecovery.worldRevision, 3);
      assert.equal(hdrAfterRecovery.pendingWalCount, 0);

      // Reopen on Host B and verify all 3 chunks & contiguous lastModifiedWorldRevision
      const engineB = await FrontierWorldEngine.openWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        worldId
      );
      const seenRevs: number[] = [];
      for (const c of coords) {
        const ch = await engineB.requestCleanChunkLoad(c.cx, c.cy);
        assert.ok(ch);
        assert.equal(ch.overlay!.customAttributes['batchTag'], `chunk_${c.cx}`);
        seenRevs.push(ch.overlay!.lastModifiedWorldRevision);
      }
      assert.deepEqual(seenRevs.sort((a, b) => a - b), [1, 2, 3]);

      // Sub-test 2: Expired local lease fence MUST block WAL spill BEFORE walStorage.putObject!
      const h2 = createPhase2Harness();
      const worldId2 = 'w_c1_fence_block';
      const leaseF = await h2.leaseMgr.acquireWorldLease({
        worldId: worldId2,
        hostInstanceId: 'inst_F',
        roomId: 'room_F',
        createIfMissingPreset: 'COMPACT',
      });
      await h2.barrier.completeRecoveryToReady(worldId2, leaseF);
      const engineF = await FrontierWorldEngine.createWorld(
        { db: h2.db, txRunner: h2.txRunner, walStorage: h2.wal, clock: h2.clock },
        leaseF,
        { worldName: 'C1 Fence', seed: 'c1-fence', preset: 'COMPACT' }
      );
      await engineF.requestCleanChunkLoad(0, 0);
      await engineF.requestCleanChunkLoad(1, 0);
      engineF.modifyChunkTerrain({ cx: 0, cy: 0 }, 'p1', { setAttributes: { seq: 1 } });
      engineF.modifyChunkTerrain({ cx: 1, cy: 0 }, 'p1', { setAttributes: { seq: 2 } });

      // Expire lease fence immediately after spill #1 writes to WAL
      let putCount = 0;
      const origPut = h2.wal.putObject.bind(h2.wal);
      h2.wal.putObject = async (key, body, contentType, metadata) => {
        putCount += 1;
        const putRes = await origPut(key, body, contentType, metadata);
        if (putCount === 1) {
          // Advance monotonic clock past localFenceDeadlineNs (70s) before batch #2 tries WAL PUT
          h2.clock.advanceMs(75_000);
        }
        return putRes;
      };

      h2.db.nextTxFaultQueue.push({ rejectBeforeCommitWithCode: 8 });
      await assert.rejects(
        () => engineF.flushDirtyChunks(leaseF, { maxChunksPerBatch: 1 }),
        LeaseLostError
      );
      assert.equal(putCount, 1, 'Expired lease fence MUST abort second WAL PUT before writing');
      assert.equal(leaseF.isLost(), true);
      assert.equal(engineF.getRuntimeStats().accounting.dirtyChunks, 1, 'Unsent chunk must remain dirty');

      // Sub-test 3: allowEmergencyWalSpill: false after spill throws WalDrainRequiredError preserving dirty chunks
      await assert.rejects(
        () => engineF.flushDirtyChunks(leaseF, { allowEmergencyWalSpill: false }),
        WalDrainRequiredError
      );
      assert.equal(engineF.getRuntimeStats().accounting.dirtyChunks, 1);
    }
  );

  // --------------------------------------------------------------------------
  // P2.1-C2: Recursive emulator deep-merge fidelity + zero deletion resurrection (single WAL + WAL_MULTIPART)
  // --------------------------------------------------------------------------
  await runTest(
    'P2.1-C2',
    'C2: Emulator deep-merges nested maps on {merge:true}; chunk deletions NEVER resurrect after single-WAL or WAL_MULTIPART recovery',
    'EMULATED',
    async () => {
      // Part A: Verify InMemoryFirestoreEmulator recursive { merge: true } preserves deleted nested keys
      const probeDb = new InMemoryFirestoreEmulator();
      await probeDb.setDoc('probe/doc1', {
        persistentMarkers: { m_keep: { kind: 'A' }, m_deleted: { kind: 'B' } },
        customAttributes: { a_keep: 1, a_deleted: 2 },
      });
      await probeDb.setDoc(
        'probe/doc1',
        {
          persistentMarkers: { m_keep: { kind: 'A' } },
          customAttributes: { a_keep: 1 },
        },
        { merge: true }
      );
      const mergedDoc = probeDb.getRawDoc<Record<string, Record<string, unknown>>>('probe/doc1')!;
      assert.ok(
        'm_deleted' in mergedDoc.persistentMarkers && 'a_deleted' in mergedDoc.customAttributes,
        'InMemoryFirestoreEmulator must recursively deep-merge nested maps on { merge: true }'
      );

      // Part B: Single-WAL EMERGENCY_QUOTA_SPILL deletion test
      const h = createPhase2Harness();
      const worldId = 'w_c2_deletions';
      const leaseA = await h.leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_A',
        roomId: 'room_A',
        createIfMissingPreset: 'VAST',
      });
      await h.barrier.completeRecoveryToReady(worldId, leaseA);

      const engineA = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        leaseA,
        { worldName: 'C2 Deletions', seed: 'c2-deletions-seed', preset: 'VAST' }
      );

      const ch = await engineA.requestCleanChunkLoad(4, 4);
      assert.ok(ch && ch.baseTerrain.features.length >= 2);
      const fid1 = ch.baseTerrain.features[0].featureId;
      const fid2 = ch.baseTerrain.features[1].featureId;

      // Commit initial state LIVE with 2 markers, 2 featureOverrides (1 CLEARED), 2 customAttributes
      engineA.modifyChunkTerrain({ cx: 4, cy: 4 }, 'p1', {
        featureOverrides: [
          { featureId: fid1, status: 'CLEARED', alterationTag: 'gone_v1' },
          { featureId: fid2, status: 'ALTERED', alterationTag: 'altered_v1' },
        ],
        upsertMarkers: [
          { markerId: 'm_keep', kind: 'BEACON', localX: 100, localY: 100 },
          { markerId: 'm_del', kind: 'TEMP_PIN', localX: 200, localY: 200 },
        ],
        setAttributes: { a_keep: 'yes', a_del: 42 },
      });
      await engineA.flushDirtyChunks(leaseA);

      // Now DELETE m_del, remove fid1 override (also removing from removedFeatureIds), and delete a_del -> spill to single WAL!
      engineA.modifyChunkTerrain({ cx: 4, cy: 4 }, 'p1', {
        removeMarkerIds: ['m_del'],
        removeFeatureOverrideIds: [fid1],
        setAttributes: { a_del: null },
      });
      h.db.nextTxFaultQueue.push({ rejectBeforeCommitWithCode: 8 });
      const spillRes = await engineA.flushDirtyChunks(leaseA);
      assert.equal(spillRes.flushedViaWalKeys.length, 1);

      // Recover on Host B via RecoveryBarrierService (single WAL replay MUST use { merge: false })
      h.db.advanceServerClockMs(95_000);
      h.clock.advanceMs(95_000);
      const leaseB = await h.leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_B',
        roomId: 'room_B',
      });
      const recSingle = await h.barrier.completeRecoveryToReady(worldId, leaseB);
      assert.equal(recSingle.status, 'READY');
      assert.equal(recSingle.appliedSingleOps, 1);

      const engineB = await FrontierWorldEngine.openWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        worldId
      );
      const afterSingleWal = await engineB.requestCleanChunkLoad(4, 4);
      assert.ok(afterSingleWal);
      assert.equal('m_del' in afterSingleWal.overlay!.persistentMarkers, false, 'Deleted marker must NOT resurrect after single WAL replay');
      assert.equal('m_keep' in afterSingleWal.overlay!.persistentMarkers, true);
      assert.equal(fid1 in afterSingleWal.overlay!.featureOverrides, false, 'Deleted featureOverride must NOT resurrect after single WAL replay');
      assert.equal(fid2 in afterSingleWal.overlay!.featureOverrides, true);
      assert.deepEqual(afterSingleWal.overlay!.removedFeatureIds, [], 'Cleared removedFeatureIds must NOT resurrect');
      assert.equal('a_del' in afterSingleWal.overlay!.customAttributes, false, 'Deleted customAttribute must NOT resurrect');
      assert.equal(afterSingleWal.overlay!.customAttributes['a_keep'], 'yes');

      // Part C: WAL_MULTIPART recovery deletion test (MultipartRecoveryService MUST use { merge: false })
      const ch2 = await engineB.requestCleanChunkLoad(4, 5);
      assert.ok(ch2);
      engineB.modifyChunkTerrain({ cx: 4, cy: 5 }, 'p1', {
        upsertMarkers: [{ markerId: 'm_p2_del', kind: 'TEMP', localX: 300, localY: 300 }],
        setAttributes: { oldP2Attr: 'should_disappear' },
      });
      await engineB.flushDirtyChunks(leaseB);

      const hdrNow = h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!;
      const mpBaseRev = hdrNow.worldRevision; // 3
      const manifestId = 'mp_c2_delete_test';

      const mpOverlay0: PersistentChunkOverlay = {
        chunkKey: '4,4',
        cx: 4,
        cy: 4,
        overlayVersion: 3,
        lastModifiedAtMs: h.clock.nowWallMs(),
        lastModifiedWorldRevision: mpBaseRev + 1,
        removedFeatureIds: [],
        featureOverrides: {},
        persistentMarkers: {
          m_final: {
            markerId: 'm_final',
            kind: 'POST_MP',
            localX: 500,
            localY: 500,
            updatedAtMs: h.clock.nowWallMs(),
          },
        },
        customAttributes: { postMultipart: true },
      };

      const mpOverlay1: PersistentChunkOverlay = {
        chunkKey: '4,5',
        cx: 4,
        cy: 5,
        overlayVersion: 2,
        lastModifiedAtMs: h.clock.nowWallMs(),
        lastModifiedWorldRevision: mpBaseRev + 2,
        removedFeatureIds: [],
        featureOverrides: {},
        persistentMarkers: {},
        customAttributes: { part1Clean: true },
      };

      const part0: FrontierPartPayload = {
        commitOpId: `mp_${manifestId}_p0000`,
        manifestId,
        partIndex: 0,
        partCount: 2,
        worldId,
        leaseEpoch: leaseB.epoch,
        baseWorldRevision: mpBaseRev,
        spillMode: 'INTENT_BACKED',
        sectorMutations: [],
        playerMutations: [],
        chunkMutations: [{ chunkKey: '4,4', data: mpOverlay0 as unknown as Record<string, unknown> }],
      };

      const part1: FrontierPartPayload = {
        commitOpId: `mp_${manifestId}_p0001`,
        manifestId,
        partIndex: 1,
        partCount: 2,
        worldId,
        leaseEpoch: leaseB.epoch,
        baseWorldRevision: mpBaseRev + 1,
        spillMode: 'INTENT_BACKED',
        sectorMutations: [],
        playerMutations: [],
        chunkMutations: [{ chunkKey: '4,5', data: mpOverlay1 as unknown as Record<string, unknown> }],
      };

      const { manifestWalKey, manifest } = await h.multipart.uploadMultipartManifest({
        worldId,
        manifestId,
        leaseEpoch: leaseB.epoch,
        baseWorldRevision: mpBaseRev,
        spillMode: 'INTENT_BACKED',
        parts: [part0, part1],
      });

      await h.intentQueue.registerUploadPending(leaseB, {
        commitOpId: manifestId,
        source: 'WAL_MULTIPART',
        walKey: manifestWalKey,
        payloadSha256: manifest.manifestSha256,
        baseWorldRevision: mpBaseRev,
      });
      await h.intentQueue.markWalReady(leaseB, manifestId);

      // Host C acquires epoch 3 and runs RecoveryBarrierService -> replays 2-part WAL_MULTIPART!
      h.db.advanceServerClockMs(95_000);
      h.clock.advanceMs(95_000);
      const leaseC = await h.leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_C',
        roomId: 'room_C',
      });
      const recMp = await h.barrier.completeRecoveryToReady(worldId, leaseC);
      assert.equal(recMp.status, 'READY');
      assert.equal(recMp.appliedManifests, 1);

      const engineC = await FrontierWorldEngine.openWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        worldId
      );
      const afterMp0 = await engineC.requestCleanChunkLoad(4, 4);
      assert.ok(afterMp0);
      assert.deepEqual(Object.keys(afterMp0.overlay!.persistentMarkers), ['m_final'], 'Old marker m_keep must NOT resurrect after WAL_MULTIPART');
      assert.deepEqual(Object.keys(afterMp0.overlay!.featureOverrides), [], 'Old featureOverride fid2 must NOT resurrect after WAL_MULTIPART');
      assert.deepEqual(Object.keys(afterMp0.overlay!.customAttributes), ['postMultipart'], 'Old customAttribute a_keep must NOT resurrect after WAL_MULTIPART');

      const afterMp1 = await engineC.requestCleanChunkLoad(4, 5);
      assert.ok(afterMp1);
      assert.deepEqual(Object.keys(afterMp1.overlay!.persistentMarkers), [], 'Old marker m_p2_del must NOT resurrect in part 1');
      assert.deepEqual(Object.keys(afterMp1.overlay!.customAttributes), ['part1Clean'], 'Old attribute oldP2Attr must NOT resurrect in part 1');
    }
  );

  // --------------------------------------------------------------------------
  // P2.1-C3: hydrateChunkByKey transient failure emits ZERO UnhandledPromiseRejection & retries cleanly
  // --------------------------------------------------------------------------
  await runTest(
    'P2.1-C3',
    'C3: Transient Firestore getDoc failure in hydrateChunkByKey emits ZERO UnhandledPromiseRejection and allows clean retry',
    'EMULATED',
    async () => {
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => {
        unhandled.push(reason);
      };
      process.on('unhandledRejection', onUnhandled);

      try {
        const h = createPhase2Harness();
        const worldId = 'w_c3_no_unhandled';
        const lease = await h.leaseMgr.acquireWorldLease({
          worldId,
          hostInstanceId: 'inst_c3',
          roomId: 'room_c3',
          createIfMissingPreset: 'COMPACT',
        });
        await h.barrier.completeRecoveryToReady(worldId, lease);

        const engine = await FrontierWorldEngine.createWorld(
          { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
          lease,
          { worldName: 'C3 Unhandled', seed: 'c3-seed', preset: 'COMPACT' }
        );

        const origGetDoc = h.db.getDoc.bind(h.db);
        const failPath = FrontierPaths.chunk(worldId, '3,3');
        let failActive = true;
        h.db.getDoc = async <T = Record<string, unknown>>(path: string) => {
          if (failActive && path === failPath) {
            throw new Error('TRANSIENT_FIRESTORE_READ_ERROR');
          }
          return origGetDoc<T>(path);
        };

        // Fire two concurrent requests against the failing chunk (single-flight shared rejection)
        const settled = await Promise.allSettled([
          engine.requestCleanChunkLoad(3, 3),
          engine.requestCleanChunkLoad(3, 3),
        ]);
        assert.equal(settled[0].status, 'rejected');
        assert.equal(settled[1].status, 'rejected');
        assert.match(String(settled[0].reason), /TRANSIENT_FIRESTORE_READ_ERROR/);

        // Drain microtask & timer queues so any dangling promise rejection would fire
        await new Promise((r) => setTimeout(r, 15));

        assert.equal(unhandled.length, 0, `Expected 0 unhandledRejections, got ${unhandled.length}`);
        assert.equal(engine.getRuntimeStats().inFlightLoadCount, 0);
        assert.equal(engine.getRuntimeStats().hydratedChunkCount, 0);
        assert.equal(engine.getRuntimeStats().accounting.loadedChunks, 0);

        // Retry after transient fault clears -> MUST succeed cleanly!
        failActive = false;
        h.db.getDoc = origGetDoc;
        const retried = await engine.requestCleanChunkLoad(3, 3);
        assert.ok(retried);
        assert.equal(retried.chunkKey, '3,3');
        assert.equal(engine.getRuntimeStats().hydratedChunkCount, 1);
        assert.equal(engine.getRuntimeStats().accounting.loadedChunks, 1);
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
    }
  );

  // --------------------------------------------------------------------------
  // P2.1-H1: Invalid deltas NEVER wedge chunks dirty or corrupt prior overlay state
  // --------------------------------------------------------------------------
  await runTest(
    'P2.1-H1',
    'H1 & L2: Invalid overlay deltas (bounds, status, unknown featureId, NaN, oversized) never mark clean chunks dirty or mutate existing overlays',
    'EMULATED',
    async () => {
      const h = createPhase2Harness();
      const worldId = 'w_h1_atomic_delta';
      const lease = await h.leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_h1',
        roomId: 'room_h1',
        createIfMissingPreset: 'COMPACT',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease);

      const engine = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease,
        { worldName: 'H1 Atomic Delta', seed: 'h1-seed', preset: 'COMPACT' }
      );

      await engine.requestCleanChunkLoad(2, 2);

      // 1. Out-of-bounds marker (exact 1600 on interior chunk)
      assert.throws(
        () =>
          engine.modifyChunkTerrain({ cx: 2, cy: 2 }, 'p1', {
            upsertMarkers: [{ markerId: 'bad_m', kind: 'PIN', localX: 1600, localY: 100 }],
          }),
        OutOfWorldBoundsError
      );

      // 2. Invalid override status
      assert.throws(() =>
        engine.modifyChunkTerrain({ cx: 2, cy: 2 }, 'p1', {
          featureOverrides: [
            {
              featureId: engine.getLoadedChunk(2, 2)!.baseTerrain.features[0].featureId,
              status: 'BROKEN_STATUS' as 'CLEARED',
            },
          ],
        })
      );

      // 3. L2: Unknown featureId not belonging to baseTerrain.features
      assert.throws(() =>
        engine.modifyChunkTerrain({ cx: 2, cy: 2 }, 'p1', {
          featureOverrides: [{ featureId: 'non_existent_feature_999', status: 'CLEARED' }],
        })
      );

      // 4. Non-finite attribute (NaN)
      assert.throws(() =>
        engine.modifyChunkTerrain({ cx: 2, cy: 2 }, 'p1', {
          setAttributes: { brokenNum: Number.NaN },
        })
      );

      // 5. Oversized overlay (> 192 KiB)
      assert.throws(
        () =>
          engine.modifyChunkTerrain({ cx: 2, cy: 2 }, 'p1', {
            setAttributes: { hugeBlob: 'X'.repeat(200 * 1024) },
          }),
        ChunkOverlayLimitError
      );

      // Chunk (2,2) MUST STILL BE 100% CLEAN, NOT DIRTY, AND CLEANLY UNLOADABLE!
      assert.equal(engine.chunkManager.isChunkDirty('2,2'), false);
      assert.equal(engine.getRuntimeStats().dirtyOverlayCount, 0);
      assert.equal(engine.getRuntimeStats().accounting.dirtyChunks, 0);
      const unloadRes = engine.unloadCleanChunk(2, 2);
      assert.equal(unloadRes.unloaded, true);

      // Also verify failing a 2nd delta on an ALREADY valid dirty chunk preserves v1 intact
      await engine.requestCleanChunkLoad(2, 2);
      const v1 = engine.modifyChunkTerrain({ cx: 2, cy: 2 }, 'p1', {
        setAttributes: { safeKey: 'v1_intact' },
      });
      assert.equal(v1.accepted, true);
      assert.equal(v1.chunk!.overlay!.overlayVersion, 1);

      assert.throws(() =>
        engine.modifyChunkTerrain({ cx: 2, cy: 2 }, 'p1', {
          setAttributes: { badInf: Number.POSITIVE_INFINITY },
        })
      );
      const afterFailedV2 = engine.getLoadedChunk(2, 2)!;
      assert.equal(afterFailedV2.overlay!.overlayVersion, 1);
      assert.equal(afterFailedV2.overlay!.customAttributes['safeKey'], 'v1_intact');
      assert.equal('badInf' in afterFailedV2.overlay!.customAttributes, false);
    }
  );

  // --------------------------------------------------------------------------
  // P2.1-H2: Concurrent flushDirtyChunks mutex + authoritative revision sync + dropped ACK reconciliation
  // --------------------------------------------------------------------------
  await runTest(
    'P2.1-H2',
    'H2: Concurrent flushDirtyChunks serializes via mutex (1 commit) & external revision bump retries safely with synced expectedOpMeta',
    'EMULATED',
    async () => {
      const h = createPhase2Harness();
      const worldId = 'w_h2_flush_mutex';
      const lease = await h.leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_h2',
        roomId: 'room_h2',
        createIfMissingPreset: 'COMPACT',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease);

      const engine = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease,
        { worldName: 'H2 Mutex', seed: 'h2-seed', preset: 'COMPACT' }
      );

      await engine.requestCleanChunkLoad(0, 0);
      engine.modifyChunkTerrain({ cx: 0, cy: 0 }, 'p1', { setAttributes: { v: 1 } });

      // Part A: Launch two truly overlapping flushDirtyChunks calls simultaneously
      const origRunTx = h.db.runSingleAttemptTransaction.bind(h.db);
      h.db.runSingleAttemptTransaction = async <T>(
        fn: Parameters<typeof origRunTx<T>>[0],
        options?: { timeoutMs?: number }
      ) => {
        await new Promise((r) => setTimeout(r, 10));
        return origRunTx(fn, options);
      };

      const [r1, r2] = await Promise.all([
        engine.flushDirtyChunks(lease),
        engine.flushDirtyChunks(lease),
      ]);
      h.db.runSingleAttemptTransaction = origRunTx;

      assert.equal(r1.commitOpIds.length + r2.commitOpIds.length, 1, 'Concurrent flushes MUST execute strictly 1 logical commit');
      assert.equal(r1.flushedChunkKeys.length + r2.flushedChunkKeys.length, 1);
      assert.equal(h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!.worldRevision, 1);

      // Part B: External worldRevision advance between pre-read and tx + dropped TCP ACK reconciliation!
      engine.modifyChunkTerrain({ cx: 0, cy: 0 }, 'p1', { setAttributes: { v: 2 } });

      let bumpedOnce = false;
      const origGetDoc = h.db.getDoc.bind(h.db);
      h.db.getDoc = async <T = Record<string, unknown>>(path: string) => {
        const res = await origGetDoc<T>(path);
        if (!bumpedOnce && path === FrontierPaths.worldHeader(worldId)) {
          bumpedOnce = true;
          // Simulate another writer incrementing worldRevision from 1 -> 2 after our pre-read!
          const hdr = h.db.getRawDoc<FrontierWorldHeader>(path)!;
          await h.db.setDoc(path, { ...hdr, worldRevision: hdr.worldRevision + 1 });
          // Also inject a dropped TCP ACK on the retry commit (attempt 2, which runs as the 2nd tx)!
          // Tx 1 = no-op REVISION_MOVED (commits cleanly), Tx 2 = actual write with dropped TCP ACK!
          h.db.nextTxFaultQueue.push({});
          h.db.nextTxFaultQueue.push({ dropResponseAfterCommitWithCode: 4 });
        }
        return res;
      };

      const flushSynced = await engine.flushDirtyChunks(lease);
      h.db.getDoc = origGetDoc;

      assert.equal(flushSynced.commitOpIds.length, 1);
      assert.equal(flushSynced.worldRevisionAfter, 3);
      assert.equal(flushSynced.remainingDirtyCount, 0);
      const finalHdr = h.db.getRawDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId))!;
      assert.equal(finalHdr.worldState, 'READY', 'Dropped ACK after revision retry MUST reconcile cleanly (ZERO false quarantine)');
      assert.equal(finalHdr.worldRevision, 3);
    }
  );

  // --------------------------------------------------------------------------
  // P2.1-H3: Strict openWorld & createWorld guards (state, schema, generator, biome, preset)
  // --------------------------------------------------------------------------
  await runTest(
    'P2.1-H3',
    'H3 & L1: openWorld and createWorld reject QUARANTINED/non-READY states, bad schema/generator versions, biome config drift, and preset mismatches',
    'EMULATED',
    async () => {
      const h = createPhase2Harness();
      const worldId = 'w_h3_guards';
      const lease = await h.leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_h3',
        roomId: 'room_h3',
        createIfMissingPreset: 'STANDARD',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease);

      // createWorld MUST reject preset mismatch vs worldHeader.preset
      await assert.rejects(
        () =>
          FrontierWorldEngine.createWorld(
            { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
            lease,
            { worldName: 'Wrong Preset', seed: 'h3-seed', preset: 'COMPACT' }
          ),
        (err: unknown) => err instanceof WorldOpenRejectedError && err.reason === 'PRESET_MISMATCH'
      );

      // createWorld MUST reject unsupported generatorVersion
      await assert.rejects(
        () =>
          FrontierWorldEngine.createWorld(
            { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
            lease,
            { worldName: 'Bad Gen', seed: 'h3-seed', preset: 'STANDARD', generatorVersion: 'frontier-gen-v99.0.0' }
          ),
        (err: unknown) => err instanceof WorldOpenRejectedError && err.reason === 'UNSUPPORTED_GENERATOR_VERSION'
      );

      // Create valid world
      await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease,
        { worldName: 'Valid H3', seed: 'h3-seed', preset: 'STANDARD' }
      );

      const headerPath = FrontierPaths.worldHeader(worldId);
      const metaPath = FrontierPaths.worldMeta(worldId);
      const validHeader = { ...h.db.getRawDoc<FrontierWorldHeader>(headerPath)! };
      const validMeta = { ...h.db.getRawDoc<WorldMetaDocument>(metaPath)! };

      // 1. Reject QUARANTINED world
      await h.db.setDoc(headerPath, { ...validHeader, worldState: 'QUARANTINED', quarantineReason: 'AUDIT_TEST' });
      await assert.rejects(
        () => FrontierWorldEngine.openWorld({ db: h.db, txRunner: h.txRunner }, worldId),
        (err: unknown) => err instanceof WorldOpenRejectedError && err.reason === 'WORLD_QUARANTINED'
      );

      // 2. Reject RECOVERING & REPLAYING_MULTIPART worlds
      for (const nonReady of ['RECOVERING', 'REPLAYING_MULTIPART'] as const) {
        await h.db.setDoc(headerPath, { ...validHeader, worldState: nonReady });
        await assert.rejects(
          () => FrontierWorldEngine.openWorld({ db: h.db, txRunner: h.txRunner }, worldId),
          (err: unknown) => err instanceof WorldOpenRejectedError && err.reason === 'WORLD_NOT_READY'
        );
      }
      await h.db.setDoc(headerPath, validHeader);

      // 3. Reject wrong schemaVersion
      await h.db.setDoc(metaPath, { ...validMeta, schemaVersion: 999 });
      await assert.rejects(
        () => FrontierWorldEngine.openWorld({ db: h.db, txRunner: h.txRunner }, worldId),
        (err: unknown) => err instanceof WorldOpenRejectedError && err.reason === 'SCHEMA_VERSION_MISMATCH'
      );

      // 4. Reject unsupported generatorVersion
      await h.db.setDoc(metaPath, { ...validMeta, generatorVersion: 'frontier-gen-v0.0.1-legacy' });
      await assert.rejects(
        () => FrontierWorldEngine.openWorld({ db: h.db, txRunner: h.txRunner }, worldId),
        (err: unknown) => err instanceof WorldOpenRejectedError && err.reason === 'UNSUPPORTED_GENERATOR_VERSION'
      );

      // 5. Reject header.preset !== meta.preset
      await h.db.setDoc(metaPath, { ...validMeta, preset: 'COMPACT', radiusChunks: 8, totalChunks: 289 });
      await assert.rejects(
        () => FrontierWorldEngine.openWorld({ db: h.db, txRunner: h.txRunner }, worldId),
        (err: unknown) => err instanceof WorldOpenRejectedError && err.reason === 'PRESET_MISMATCH'
      );
      await h.db.setDoc(metaPath, validMeta);

      // 6. L1 + H3: Reject BiomeRegistry fingerprint drift even when only environment/featureArchetypes change!
      const tweakedBiomes = BUILT_IN_BIOMES.map((b) =>
        b.id === 'NEBULA'
          ? {
              ...b,
              environment: { ...b.environment, dustDensity: 0.99 },
              featureArchetypes: [...b.featureArchetypes, 'VOID_MONOLITH' as const],
            }
          : b
      );
      const driftedRegistry = new BiomeRegistry(tweakedBiomes, 'DEEP_SPACE');
      assert.notEqual(
        driftedRegistry.getConfigFingerprint(),
        createDefaultBiomeRegistry().getConfigFingerprint(),
        'L1: Fingerprint MUST change when environment or featureArchetypes change'
      );
      await assert.rejects(
        () =>
          FrontierWorldEngine.openWorld(
            { db: h.db, txRunner: h.txRunner, biomeRegistry: driftedRegistry },
            worldId
          ),
        (err: unknown) => err instanceof WorldOpenRejectedError && err.reason === 'BIOME_CONFIG_MISMATCH'
      );

      // 7. Valid READY world with matching config opens cleanly
      const opened = await FrontierWorldEngine.openWorld({ db: h.db, txRunner: h.txRunner }, worldId);
      assert.equal(opened.meta.worldId, worldId);
    }
  );

  // --------------------------------------------------------------------------
  // P2.1-H4: Zero phantom chunks on partial hydration failures + eviction during hydration
  // --------------------------------------------------------------------------
  await runTest(
    'P2.1-H4',
    'H4: Partial hydration failure leaves ZERO phantom chunks across spawn/movement/P1/P2; eviction mid-hydration returns null',
    'EMULATED',
    async () => {
      const h = createPhase2Harness();
      const worldId = 'w_h4_no_phantoms';
      const lease = await h.leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_h4',
        roomId: 'room_h4',
        createIfMissingPreset: 'STANDARD',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease);

      const engine = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease,
        { worldName: 'H4 Phantoms', seed: 'h4-seed', preset: 'STANDARD' }
      );

      const origGetDoc = h.db.getDoc.bind(h.db);
      let failKey: string | null = null;
      h.db.getDoc = async <T = Record<string, unknown>>(path: string) => {
        if (failKey && path === FrontierPaths.chunk(worldId, failKey)) {
          throw new Error(`INJECTED_HYDRATION_FAIL_${failKey}`);
        }
        return origGetDoc<T>(path);
      };

      const assertNoPhantoms = (ctx: string) => {
        const st = engine.getRuntimeStats();
        assert.equal(
          st.hydratedChunkCount,
          st.accounting.loadedChunks,
          `Phantom chunk mismatch after ${ctx}: hydrated=${st.hydratedChunkCount}, chunkMgr=${st.accounting.loadedChunks}`
        );
      };

      // 1. Fail 1 chunk during addPlayerAndLoadRegion
      failKey = '1,0';
      await assert.rejects(() => engine.addPlayerAndLoadRegion('p_fail', { x: 0, y: 0 }));
      assertNoPhantoms('addPlayerAndLoadRegion failure');
      assert.equal(engine.getRuntimeStats().accounting.loadedChunks, 0);
      assert.equal(engine.chunkManager.getPlayerPosition('p_fail'), null);

      // 2. Succeed spawn, then fail 1 new chunk during processMovementTickAndSync
      failKey = null;
      await engine.addPlayerAndLoadRegion('p1', { x: 0, y: 0 });
      assertNoPhantoms('addPlayerAndLoadRegion success');
      assert.equal(engine.getRuntimeStats().hydratedChunkCount, 15);

      failKey = '3,0'; // newly crossed P0 chunk when moving +1600 on X
      await assert.rejects(() =>
        engine.processMovementTickAndSync(new Map([['p1', { x: 1600, y: 0 }]]))
      );
      assertNoPhantoms('processMovementTickAndSync failure');
      assert.deepEqual(engine.chunkManager.getPlayerPosition('p1'), { x: 0, y: 0 });
      assert.equal(engine.getRuntimeStats().hydratedChunkCount, 15);

      // 3. Fail 1 chunk during setColonyP1Region
      failKey = '10,10';
      await assert.rejects(() =>
        engine.setColonyP1Region([
          { cx: 9, cy: 10 },
          { cx: 10, cy: 10 },
        ])
      );
      assertNoPhantoms('setColonyP1Region failure');
      assert.deepEqual(engine.chunkManager.getColonyP1Coords(), []);

      // 4. Fail 1 chunk during preloadCleanP2Region
      failKey = '15,15';
      await assert.rejects(() =>
        engine.preloadCleanP2Region([
          { cx: 14, cy: 15 },
          { cx: 15, cy: 15 },
        ])
      );
      assertNoPhantoms('preloadCleanP2Region failure');

      // 5. Eviction during in-flight hydration MUST return null and NOT resurrect into loadedChunks
      failKey = null;
      let releaseGate!: () => void;
      const gate = new Promise<void>((r) => {
        releaseGate = r;
      });
      h.db.getDoc = async <T = Record<string, unknown>>(path: string) => {
        if (path === FrontierPaths.chunk(worldId, '20,20')) {
          await gate;
        }
        return origGetDoc<T>(path);
      };

      const inFlightReq = engine.requestCleanChunkLoad(20, 20);
      // Let microtask start hydration so chunk (20,20) is reserved & awaiting Firestore
      await new Promise((r) => setTimeout(r, 5));
      assert.equal(engine.chunkManager.hasLoadedChunk('20,20'), true);

      // Evict clean P2 reservation while hydration is still in flight
      const evictRes = engine.unloadCleanChunk(20, 20);
      assert.equal(evictRes.unloaded, true);

      // Release Firestore read -> requestCleanChunkLoad MUST return null!
      releaseGate();
      const hydratedAfterEvict = await inFlightReq;
      h.db.getDoc = origGetDoc;

      assert.equal(hydratedAfterEvict, null, 'Evicted in-flight chunk load MUST return null');
      assert.equal(engine.getLoadedChunk(20, 20), undefined);
      assert.equal(engine.chunkManager.hasLoadedChunk('20,20'), false);
      assertNoPhantoms('eviction during in-flight hydration');
    }
  );

  // --------------------------------------------------------------------------
  // P2.1-H5: 192 KiB overlay cap, cardinality caps & byte-partitioned multi-chunk flush
  // --------------------------------------------------------------------------
  await runTest(
    'P2.1-H5',
    'H5: Enforces 192 KiB overlay byte cap, cardinality caps, and byte-aware batch partitioning in flushDirtyChunks',
    'EMULATED',
    async () => {
      const h = createPhase2Harness();
      const worldId = 'w_h5_size_limits';
      const lease = await h.leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_h5',
        roomId: 'room_h5',
        createIfMissingPreset: 'STANDARD',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease);

      const engine = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease,
        { worldName: 'H5 Limits', seed: 'h5-seed', preset: 'STANDARD' }
      );

      // 1. Valid overlay near 180 KiB succeeds; exceeding 192 KiB throws ChunkOverlayLimitError
      await engine.requestCleanChunkLoad(0, 0);
      const validLarge = engine.modifyChunkTerrain({ cx: 0, cy: 0 }, 'p1', {
        setAttributes: { payload180k: 'A'.repeat(175 * 1024) },
      });
      assert.equal(validLarge.accepted, true);

      assert.throws(
        () =>
          engine.modifyChunkTerrain({ cx: 0, cy: 0 }, 'p1', {
            setAttributes: { extra30k: 'B'.repeat(30 * 1024) },
          }),
        ChunkOverlayLimitError
      );
      // Prior valid 175 KiB overlay still intact
      assert.equal(
        String(engine.getLoadedChunk(0, 0)!.overlay!.customAttributes['payload180k']).length,
        175 * 1024
      );

      // 2. Cardinality limit (> 128 markers) rejected with ChunkOverlayLimitError
      await engine.requestCleanChunkLoad(0, 1);
      const tooManyMarkers = Array.from({ length: 129 }, (_, i) => ({
        markerId: `m_${i}`,
        kind: 'PIN',
        localX: (i * 10) % 1500,
        localY: 100,
      }));
      assert.throws(
        () => engine.modifyChunkTerrain({ cx: 0, cy: 1 }, 'p1', { upsertMarkers: tooManyMarkers }),
        ChunkOverlayLimitError
      );
      assert.equal(engine.chunkManager.isChunkDirty('0,1'), false);

      // 3. Multi-chunk byte-aware batch partitioning: 5 chunks x ~175 KiB = ~875 KiB
      //    With maxBatchPayloadBytes = 400 KiB, MUST split into >= 3 batches even though maxChunksPerBatch = 24!
      for (let i = 1; i <= 4; i++) {
        await engine.requestCleanChunkLoad(i, 0);
        const mod = engine.modifyChunkTerrain({ cx: i, cy: 0 }, 'p1', {
          setAttributes: { payload: 'C'.repeat(175 * 1024) },
        });
        assert.equal(mod.accepted, true);
      }

      const flushRes = await engine.flushDirtyChunks(lease, {
        maxChunksPerBatch: 24,
        maxBatchPayloadBytes: 400 * 1024,
      });
      assert.equal(flushRes.flushedChunkKeys.length, 5);
      assert.ok(
        flushRes.commitOpIds.length >= 3,
        `Expected >= 3 byte-partitioned commits for 5x175KiB under 400KiB budget, got ${flushRes.commitOpIds.length}`
      );
      assert.equal(flushRes.remainingDirtyCount, 0);
    }
  );

  // --------------------------------------------------------------------------
  // P2.1-M1 & M2: Interior [0, 1600) vs outer 1600 local bounds + centerSectorKey clarity
  // --------------------------------------------------------------------------
  await runTest(
    'P2.1-M1M2',
    'M1 & M2: Interior chunks enforce [0, 1600), outer edge allows exact 1600 with round-trip, and centerSectorKey is explicit',
    'EMULATED',
    async () => {
      const h = createPhase2Harness();
      const worldId = 'w_m1m2_bounds';
      const lease = await h.leaseMgr.acquireWorldLease({
        worldId,
        hostInstanceId: 'inst_m1',
        roomId: 'room_m1',
        createIfMissingPreset: 'COMPACT',
      });
      await h.barrier.completeRecoveryToReady(worldId, lease);

      const engine = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease,
        { worldName: 'M1M2 Bounds', seed: 'm1m2-seed', preset: 'COMPACT' }
      );

      // Interior chunk (0, 0): localX/localY === 1600 MUST throw OutOfWorldBoundsError
      assert.throws(() => engine.resolveLocalToGlobal(0, 0, 1600, 500), OutOfWorldBoundsError);
      assert.throws(() => engine.resolveLocalToGlobal(0, 0, 500, 1600), OutOfWorldBoundsError);

      // Interior chunk (0, 0): 1599.999 succeeds and round-trips back to chunk (0, 0)
      const nearEdgeGlobal = engine.resolveLocalToGlobal(0, 0, 1599.999, 0);
      const back = engine.resolveGlobalToLocal(nearEdgeGlobal);
      assert.equal(back.cx, 0);
      assert.equal(back.cy, 0);

      // Outer max chunk (8, 8): localX === 1600 and localY === 1600 MUST be accepted in BOTH resolveLocalToGlobal & upsertMarkers
      const outerGlobal = engine.resolveLocalToGlobal(8, 8, 1600, 1600);
      assert.deepEqual(outerGlobal, { x: 13_600, y: 13_600 });
      const outerBack = engine.resolveGlobalToLocal(outerGlobal);
      assert.equal(outerBack.cx, 8);
      assert.equal(outerBack.cy, 8);
      assert.equal(outerBack.localX, 1600);
      assert.equal(outerBack.localY, 1600);

      const outerChunk = await engine.requestCleanChunkLoad(8, 8);
      assert.ok(outerChunk);
      const edgeMarkerMod = engine.modifyChunkTerrain({ cx: 8, cy: 8 }, 'p1', {
        upsertMarkers: [{ markerId: 'world_corner', kind: 'EDGE_BEACON', localX: 1600, localY: 1600 }],
      });
      assert.equal(edgeMarkerMod.accepted, true);

      // M2: Verify centerSectorKey matches chunk center (cx*1600, cy*1600) and differs from corner point sectorKey
      const originChunk = await engine.requestCleanChunkLoad(0, 0);
      assert.ok(originChunk);
      assert.equal(originChunk.centerSectorKey, worldPxToSectorKey(0, 0));
      assert.equal(originChunk.baseTerrain.centerSectorKey, '0,0');
      const cornerPoint = engine.resolveGlobalToLocal({ x: 750, y: 750 });
      assert.equal(cornerPoint.cx, 0);
      assert.equal(cornerPoint.cy, 0);
      assert.notEqual(
        cornerPoint.sectorKey,
        originChunk.centerSectorKey,
        'Point-exact sectorKey near chunk corner differs from centerSectorKey because 1600px chunks span multiple 800px sectors'
      );
    }
  );

  // --------------------------------------------------------------------------
  // P2.1-M4: Strict WalStorageClient chunkMutations validation & parsePersistedChunkOverlay
  // --------------------------------------------------------------------------
  await runTest(
    'P2.1-M4',
    'M4: WalStorageClient validates chunkKey/identity/192 KiB caps & parsePersistedChunkOverlay rejects corrupt docs and deduplicates removedFeatureIds',
    'UNIT',
    () => {
      const baseWalPayload: FrontierPartPayload = {
        commitOpId: 'op_m4',
        manifestId: null,
        partIndex: null,
        partCount: null,
        worldId: 'w_m4',
        leaseEpoch: 1,
        baseWorldRevision: 0,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
        sectorMutations: [],
        playerMutations: [],
        chunkMutations: [
          {
            chunkKey: '1,-2',
            data: { chunkKey: '1,-2', cx: 1, cy: -2, overlayVersion: 1 },
          },
        ],
      };

      const walExpectation = {
        worldId: 'w_m4',
        commitOpId: 'op_m4',
        manifestId: null,
        partIndex: null,
        partCount: null,
        baseWorldRevision: 0,
        maxDocs: FRONTIER_WORLD_CONSTANTS.MAX_PART_DOCS,
        maxCompressedBytes: FRONTIER_WORLD_CONSTANTS.MAX_PART_BYTES,
      };

      // Valid payload passes
      assert.doesNotThrow(() => validateFrontierPartPayload(baseWalPayload, walExpectation));

      // Bad chunkKey format rejected
      assert.throws(() =>
        validateFrontierPartPayload(
          {
            ...baseWalPayload,
            chunkMutations: [{ chunkKey: '1.5,-2', data: { chunkKey: '1.5,-2' } }],
          },
          walExpectation
        )
      );

      // Mismatched data.chunkKey rejected
      assert.throws(() =>
        validateFrontierPartPayload(
          {
            ...baseWalPayload,
            chunkMutations: [{ chunkKey: '1,-2', data: { chunkKey: '9,9', cx: 1, cy: -2 } }],
          },
          walExpectation
        )
      );

      // Mismatched data.cx rejected
      assert.throws(() =>
        validateFrontierPartPayload(
          {
            ...baseWalPayload,
            chunkMutations: [{ chunkKey: '1,-2', data: { chunkKey: '1,-2', cx: 99, cy: -2 } }],
          },
          walExpectation
        )
      );

      // > 192 KiB WAL chunkMutation rejected
      assert.throws(() =>
        validateFrontierPartPayload(
          {
            ...baseWalPayload,
            chunkMutations: [
              {
                chunkKey: '1,-2',
                data: { chunkKey: '1,-2', cx: 1, cy: -2, huge: 'Z'.repeat(200 * 1024) },
              },
            ],
          },
          walExpectation
        )
      );

      // parsePersistedChunkOverlay tests
      const bounds = WORLD_PRESET_BOUNDS.COMPACT;

      // Rejects identity mismatch
      assert.throws(() =>
        parsePersistedChunkOverlay({ chunkKey: '9,9', cx: 0, cy: 0 }, '0,0', 0, 0, bounds)
      );
      assert.throws(() =>
        parsePersistedChunkOverlay({ chunkKey: '0,0', cx: 1, cy: 0 }, '0,0', 0, 0, bounds)
      );

      // Rejects out-of-bounds marker (exact 1600 on interior chunk)
      assert.throws(() =>
        parsePersistedChunkOverlay(
          {
            chunkKey: '0,0',
            cx: 0,
            cy: 0,
            persistentMarkers: {
              m1: { markerId: 'm1', kind: 'PIN', localX: 1600, localY: 10 },
            },
          },
          '0,0',
          0,
          0,
          bounds
        )
      );

      // Deduplicates removedFeatureIds deterministically
      const parsed = parsePersistedChunkOverlay(
        {
          chunkKey: '0,0',
          cx: 0,
          cy: 0,
          overlayVersion: 2,
          removedFeatureIds: ['f_b', 'f_a', 'f_b', 'f_a'],
        },
        '0,0',
        0,
        0,
        bounds
      );
      assert.ok(parsed);
      assert.deepEqual(parsed.removedFeatureIds, ['f_a', 'f_b']);
    }
  );

  // --------------------------------------------------------------------------
  // P2-BENCH (M3): JIT-warmed 2,000-chunk benchmark + calibrated RAM vs V8 heap
  // --------------------------------------------------------------------------
  await runTest(
    'P2-BENCH',
    'M3: JIT-warmed procedural benchmark (2,000 chunks, p50/p95/p99/max) & calibrated memory vs V8 heap footprint',
    'BENCHMARK',
    async () => {
      const gen = new ProceduralWorldGenerator({
        worldId: 'w_bench',
        seed: 'bench-seed-2026',
        preset: 'VAST',
      });

      // M3: Explicit JIT warm-up (500 chunks) BEFORE timed measurement
      for (let i = 0; i < 500; i++) {
        gen.generateChunk((i % 25) - 12, Math.floor(i / 25) - 10);
      }

      const timedCount = 2000;
      const genDurationsMs: number[] = [];
      const tGenStart = performance.now();
      for (let i = 0; i < timedCount; i++) {
        const cx = (i % 50) - 25;
        const cy = Math.floor(i / 50) - 20;
        const t0 = performance.now();
        gen.generateChunk(cx, cy);
        genDurationsMs.push(performance.now() - t0);
      }
      const totalGenMs = performance.now() - tGenStart;
      genDurationsMs.sort((a, b) => a - b);
      const genAvgMs = totalGenMs / timedCount;
      const genP50Ms = percentile(genDurationsMs, 50);
      const genP95Ms = percentile(genDurationsMs, 95);
      const genP99Ms = percentile(genDurationsMs, 99);
      const genMaxMs = genDurationsMs[genDurationsMs.length - 1];

      const h = createPhase2Harness();
      const lease = await h.leaseMgr.acquireWorldLease({
        worldId: 'w_bench_engine',
        hostInstanceId: 'inst_bench',
        roomId: 'room_bench',
        createIfMissingPreset: 'VAST',
      });
      await h.barrier.completeRecoveryToReady('w_bench_engine', lease);
      const engine = await FrontierWorldEngine.createWorld(
        { db: h.db, txRunner: h.txRunner, walStorage: h.wal, clock: h.clock },
        lease,
        { worldName: 'Bench World', seed: 'bench-seed-2026', preset: 'VAST' }
      );

      // Optional GC-controlled heap check when launched with --expose-gc
      const gcFn = (globalThis as unknown as { gc?: () => void }).gc;
      const gcControlled = typeof gcFn === 'function';
      if (gcControlled) gcFn();
      const memBefore = process.memoryUsage();

      const coords80 = Array.from({ length: 80 }, (_, i) => ({
        cx: (i % 10) - 5,
        cy: Math.floor(i / 10) - 4,
      }));
      const tLoad0 = performance.now();
      await engine.preloadCleanP2Region(coords80);
      const load80Ms = performance.now() - tLoad0;
      if (gcControlled) gcFn();
      const memAfter80 = process.memoryUsage();
      const stats80 = engine.getRuntimeStats();

      assert.equal(stats80.hydratedChunkCount, 80);

      const tUnload0 = performance.now();
      for (const c of coords80) {
        const res = engine.unloadCleanChunk(c.cx, c.cy);
        assert.equal(res.unloaded, true);
      }
      const unload80Ms = performance.now() - tUnload0;
      assert.equal(engine.getRuntimeStats().hydratedChunkCount, 0);

      const spawns = [
        { id: 'p0', x: -120_000, y: -120_000 },
        { id: 'p1', x: 120_000, y: -120_000 },
        { id: 'p2', x: -120_000, y: 120_000 },
        { id: 'p3', x: 120_000, y: 120_000 },
      ];
      const tCoop0 = performance.now();
      await Promise.all(spawns.map((s) => engine.addPlayerAndLoadRegion(s.id, { x: s.x, y: s.y })));
      for (let step = 1; step <= 20; step++) {
        h.clock.advanceMs(500);
        await engine.processMovementTickAndSync(
          new Map(spawns.map((s) => [s.id, { x: s.x + step * 1600, y: s.y }]))
        );
      }
      const coopTotalMs = performance.now() - tCoop0;
      const coopStats = engine.getRuntimeStats();

      const heapDeltaMiB = (memAfter80.heapUsed - memBefore.heapUsed) / (1024 * 1024);
      const rssAfter80MiB = memAfter80.rss / (1024 * 1024);
      const estResidentMiB = stats80.estimatedResidentBytes / (1024 * 1024);
      const avgEstChunkKiB = (stats80.estimatedResidentBytes - 8 * 1024 * 1024) / 80 / 1024;

      console.log('\n  --- MEASURED LOCAL PERFORMANCE (Node.js + Emulated Firestore, JIT-warmed) ---');
      console.log(
        `    Procedural Gen (2,000 chunks after 500 warm-up): total=${totalGenMs.toFixed(2)} ms | avg=${genAvgMs.toFixed(4)} ms/chunk | p50=${genP50Ms.toFixed(4)} ms | p95=${genP95Ms.toFixed(4)} ms | p99=${genP99Ms.toFixed(4)} ms | max=${genMaxMs.toFixed(3)} ms`
      );
      console.log(
        `    Load 80 chunks (softCap, emulated DB): total=${load80Ms.toFixed(2)} ms | avg=${(load80Ms / 80).toFixed(4)} ms/chunk`
      );
      console.log(
        `    Unload 80 clean chunks: total=${unload80Ms.toFixed(2)} ms | avg=${(unload80Ms / 80).toFixed(4)} ms/chunk`
      );
      console.log(
        `    Memory @ 80 hydrated chunks (${gcControlled ? 'GC-controlled' : 'unforced GC'}): v8HeapUsedDelta=${heapDeltaMiB.toFixed(2)} MiB | processRSS=${rssAfter80MiB.toFixed(2)} MiB | calibratedInternalEstimate=${estResidentMiB.toFixed(2)} MiB (~${avgEstChunkKiB.toFixed(1)} KiB/chunk + 8 MiB base)`
      );
      console.log(
        `    4-Player Concurrent Spawn + 20 Crossing Ticks (emulated DB): total=${coopTotalMs.toFixed(2)} ms | activeChunks=${coopStats.accounting.loadedChunks}/${FRONTIER_WORLD_CONSTANTS.HARD_CAP_CHUNKS} (p0=${coopStats.accounting.p0Chunks}, p3=${coopStats.accounting.B_P3_CLEAN})`
      );
      console.log('    NOTE: Emulated Firestore I/O; real Render 512 MiB + Firestore + R2 latency/RAM tests remain PENDING real infra.\n');
    }
  );

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log('--------------------------------------------------------------');
  console.log(`PHASE 2 + 2.1 SUMMARY: ${passed}/${results.length} PASSED (${failed} FAILED)`);
  console.log('--------------------------------------------------------------\n');

  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
