/**
 * GEOMETRIC ARENA: FRONTIER — Etapa 2: Pruebas Automatizadas de Exploración y Minería Offline
 *
 * Valida con IndexedDB real (`fake-indexeddb`) + `FrontierOfflinePersistence` + `OfflineFrontierRoom`:
 *  PLAY-T01: Crear e iniciar una sesión jugable (worldId, seed, asteroides deterministas)
 *  PLAY-T02: Recuperar el mismo mundo por worldId manteniendo seed y estado exactos
 *  PLAY-T03: Explorar y descubrir chunks reales (1600px), límites de preset, cero guardado de chunks limpios, LRU <= 80
 *  PLAY-T04: Extraer materiales progresivamente manteniendo SHIFT (consume energía e incrementa materiales)
 *  PLAY-T05: Rechazar minería fuera de rango (0 energía gastada, 0 materiales otorgados)
 *  PLAY-T06: Rechazar minería en asteroides agotados (ASTEROID_DEPLETED, 0 energía, 0 materiales)
 *  PLAY-T07: Evitar duplicación de recompensas (pulseId duplicado, deltaMs extremo, suma total == maxYield)
 *  PLAY-T08: Persistir cambios (materiales, energía, overlays de asteroides, posición y chunks descubiertos) sin spam por frame
 *  PLAY-T09: Recuperar cambios tras reconstruir servicio y sesión (agotados siguen agotados, parciales exactos)
 *  PLAY-T10: Cerrar sesión limpiamente con flushAndClose() (confirma guardado y bloquea mutaciones posteriores)
 */

import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import {
  FRONTIER_MINING_CONFIG,
  FrontierOfflinePersistence,
  OfflineFrontierRoom,
  evaluateAsteroidMiningRange,
  type OfflineAsteroidNode,
} from '../src/frontier';

type TestCase = {
  id: string;
  name: string;
  run: () => Promise<void>;
};

function createTestPersistence(idb?: InstanceType<typeof IDBFactory>) {
  const factory = idb ?? new IDBFactory();
  const dbName = 'geometric_arena_frontier_offline_stage2_test';
  const persistence = new FrontierOfflinePersistence({
    indexedDBFactory: factory,
    dbName,
  });
  return { factory, dbName, persistence };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Helper: runs progressive Shift-mining frames (50ms steps) until one pulse executes or maxFrames reached.
 */
function holdShiftUntilNextPulse(
  room: OfflineFrontierRoom,
  target: OfflineAsteroidNode,
  maxFrames: number = 40
) {
  let lastStep = room.stepMining({ deltaMs: 0, isShiftHeld: false });
  for (let i = 0; i < maxFrames; i++) {
    lastStep = room.stepMining({
      deltaMs: 50,
      isShiftHeld: true,
      aimWorldX: target.globalX,
      aimWorldY: target.globalY,
      preferredAsteroidId: target.asteroidId,
    });
    if (lastStep.pulseResult) {
      return lastStep;
    }
  }
  return lastStep;
}

const tests: TestCase[] = [
  {
    id: 'PLAY-T01',
    name: 'Crear e iniciar una sesión jugable con worldId, seed y asteroides deterministas',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Sector Aurora', seed: 'AURORA-PLAY-01', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 60 }
      );

      const snap = room.getSnapshot();
      assert.ok(snap.world.worldId.length >= 6 && /^[a-zA-Z0-9_-]{3,80}$/.test(snap.world.worldId));
      assert.equal(snap.world.seed, 'AURORA-PLAY-01');
      assert.equal(snap.world.preset, 'COMPACT');
      assert.equal(snap.world.playerState.x, 0);
      assert.equal(snap.world.playerState.y, 0);
      assert.equal(snap.world.playerState.currentChunkKey, '0,0');

      const originChunk = room.getComposedChunk(0, 0);
      assert.equal(originChunk.chunkKey, '0,0');
      assert.ok(
        originChunk.asteroids.length >= 4,
        `Expected >= 4 mineable asteroids in origin chunk, got ${originChunk.asteroids.length}`
      );
      for (const ast of originChunk.asteroids) {
        assert.equal(ast.depleted, false);
        assert.ok(ast.maxYield >= 12);
        assert.equal(ast.remainingYield, ast.maxYield);
      }

      await room.flushAndClose();
    },
  },

  {
    id: 'PLAY-T02',
    name: 'Recuperar el mismo mundo por worldId conservando seed y generación idéntica',
    run: async () => {
      const { factory, dbName, persistence } = createTestPersistence();
      const created = await OfflineFrontierRoom.createNew(
        { name: 'Sector Borealis', seed: 'BOREALIS-777', preset: 'STANDARD' },
        { persistence, autoSaveDebounceMs: 50 }
      );
      const worldId = created.worldId;
      const originalOrigin = created.getComposedChunk(0, 0);
      await created.flushAndClose();

      const freshPersistence = new FrontierOfflinePersistence({
        indexedDBFactory: factory,
        dbName,
      });
      const reopened = await OfflineFrontierRoom.openExisting(worldId, {
        persistence: freshPersistence,
        autoSaveDebounceMs: 50,
      });

      const snap = reopened.getSnapshot();
      assert.equal(snap.world.worldId, worldId);
      assert.equal(snap.world.name, 'Sector Borealis');
      assert.equal(snap.world.seed, 'BOREALIS-777');
      assert.equal(snap.world.preset, 'STANDARD');

      const reloadedOrigin = reopened.getComposedChunk(0, 0);
      assert.deepEqual(
        reloadedOrigin.asteroids.map((a) => ({
          id: a.asteroidId,
          x: a.globalX,
          y: a.globalY,
          kind: a.resourceKind,
          maxYield: a.maxYield,
        })),
        originalOrigin.asteroids.map((a) => ({
          id: a.asteroidId,
          x: a.globalX,
          y: a.globalY,
          kind: a.resourceKind,
          maxYield: a.maxYield,
        }))
      );

      await reopened.flushAndClose();
    },
  },

  {
    id: 'PLAY-T03',
    name: 'Explorar y descubrir chunks (1600px) respetando límites, sin persistir limpios y con caché LRU <= 80',
    run: async () => {
      const { persistence } = createTestPersistence();
      let fakeNow = 10_000;
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Exploración Profunda', seed: 'EXPLORE-99', preset: 'VAST' },
        { persistence, autoSaveDebounceMs: 120, nowMs: () => fakeNow }
      );

      // Move into neighboring chunks (1,0), (2,-1) and attempt exceeding world bounds
      const r1 = room.syncShipPosition(1600, 0);
      assert.equal(r1.chunkKey, '1,0');
      assert.equal(r1.newlyDiscoveredChunk, true);

      fakeNow += 2500;
      const r2 = room.syncShipPosition(3250, -1620);
      assert.equal(r2.chunkKey, '2,-1');
      assert.equal(r2.newlyDiscoveredChunk, true);

      // Attempting to fly outside bounds must clamp strictly to [-halfExtentPx, +halfExtentPx]
      const bounds = room.getBounds();
      const clamped = room.syncShipPosition(bounds.halfExtentPx + 9999, -bounds.halfExtentPx - 5000);
      assert.equal(clamped.x, bounds.halfExtentPx);
      assert.equal(clamped.y, -bounds.halfExtentPx);

      // Visit > 100 distinct chunks to verify LRU cache cap <= 80
      for (let cy = -5; cy <= 5; cy++) {
        for (let cx = -5; cx <= 5; cx++) {
          room.getComposedChunk(cx, cy);
        }
      }
      assert.ok(
        room.getCachedChunkCount() <= FRONTIER_MINING_CONFIG.MAX_CACHED_CHUNKS,
        `LRU cache exceeded cap: ${room.getCachedChunkCount()}`
      );

      await room.saveNow();
      const snap = room.getSnapshot();
      assert.ok(snap.world.discoveredChunkKeys.includes('0,0'));
      assert.ok(snap.world.discoveredChunkKeys.includes('1,0'));
      assert.ok(snap.world.discoveredChunkKeys.includes('2,-1'));
      // Clean explored chunks MUST NOT be stored in `modifiedChunks` / `world_chunks`
      assert.equal(Object.keys(snap.modifiedChunks).length, 0);

      await room.flushAndClose();
    },
  },

  {
    id: 'PLAY-T04',
    name: 'Extraer materiales progresivamente manteniendo SHIFT consumiendo energía',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Minería Progresiva', seed: 'MINER-ALPHA', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 120 }
      );

      const origin = room.getComposedChunk(0, 0);
      const target = origin.asteroids[0];
      assert.ok(target, 'Origin chunk must have at least one asteroid');

      // Fly ship comfortably within mining range of the asteroid
      room.syncShipPosition(target.globalX - target.radiusPx - 80, target.globalY);
      const range = evaluateAsteroidMiningRange(
        room.getSnapshot().world.playerState.x,
        room.getSnapshot().world.playerState.y,
        target
      );
      assert.equal(range.inRange, true);

      const beforeSnap = room.getSnapshot();
      const beforeResource = beforeSnap.world.resources[target.resourceKind];
      const beforeEnergy = beforeSnap.world.resources.energy;

      // First short frame (100ms < 450ms pulse) must show MINING progress without instant grant
      const midStep = room.stepMining({
        deltaMs: 100,
        isShiftHeld: true,
        preferredAsteroidId: target.asteroidId,
      });
      assert.equal(midStep.status, 'MINING');
      assert.equal(midStep.isMiningActive, true);
      assert.ok(midStep.progressRatio > 0 && midStep.progressRatio < 1);
      assert.equal(midStep.pulseResult, null);
      assert.equal(room.getSnapshot().world.resources[target.resourceKind], beforeResource);

      // Continue holding Shift until extraction pulse fires
      const extractedStep = holdShiftUntilNextPulse(room, target);
      assert.equal(extractedStep.status, 'EXTRACTED');
      assert.ok(extractedStep.pulseResult?.accepted);
      const expectedYield = Math.min(FRONTIER_MINING_CONFIG.YIELD_PER_PULSE, target.maxYield);
      assert.equal(extractedStep.pulseResult.extractedAmount, expectedYield);
      assert.equal(
        extractedStep.pulseResult.energyConsumed,
        FRONTIER_MINING_CONFIG.ENERGY_COST_PER_PULSE
      );

      const afterSnap = room.getSnapshot();
      assert.equal(
        afterSnap.world.resources[target.resourceKind],
        beforeResource + expectedYield
      );
      assert.equal(
        afterSnap.world.resources.energy,
        beforeEnergy - FRONTIER_MINING_CONFIG.ENERGY_COST_PER_PULSE
      );

      const refreshed = room.findAsteroidById(target.asteroidId);
      assert.ok(refreshed);
      assert.equal(refreshed.remainingYield, target.maxYield - expectedYield);

      await room.flushAndClose();
    },
  },

  {
    id: 'PLAY-T05',
    name: 'Rechazar minería fuera de rango sin consumir energía ni otorgar materiales',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Rango Estricto', seed: 'RANGE-CHECK-05', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 120 }
      );

      const origin = room.getComposedChunk(0, 0);
      const target = origin.asteroids[0];
      // Park ship far away (> MINING_RANGE_PX + 500px)
      room.syncShipPosition(target.globalX + target.radiusPx + 650, target.globalY);

      const beforeSnap = room.getSnapshot();
      const stepRes = room.stepMining({
        deltaMs: 100,
        isShiftHeld: true,
        preferredAsteroidId: target.asteroidId,
      });
      assert.equal(stepRes.status, 'OUT_OF_RANGE');
      assert.equal(stepRes.isMiningActive, false);
      assert.equal(stepRes.pulseResult, null);

      const directPulse = room.extractMiningPulse({ asteroidId: target.asteroidId });
      assert.equal(directPulse.accepted, false);
      assert.equal(directPulse.reason, 'OUT_OF_RANGE');
      assert.equal(directPulse.extractedAmount, 0);
      assert.equal(directPulse.energyConsumed, 0);

      const afterSnap = room.getSnapshot();
      assert.equal(afterSnap.world.resources.energy, beforeSnap.world.resources.energy);
      assert.equal(
        afterSnap.world.resources[target.resourceKind],
        beforeSnap.world.resources[target.resourceKind]
      );
      assert.equal(Object.keys(afterSnap.modifiedChunks).length, 0);

      await room.flushAndClose();
    },
  },

  {
    id: 'PLAY-T06',
    name: 'Rechazar minería en asteroides agotados (ASTEROID_DEPLETED)',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Agotamiento Total', seed: 'DEPLETE-06', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 120 }
      );

      // Ensure plenty of energy to fully mine one asteroid
      room.addResources({ energy: 300 });
      const target = room.getComposedChunk(0, 0).asteroids[0];
      room.syncShipPosition(target.globalX, target.globalY + target.radiusPx + 60);

      // Extract until completely depleted
      let guard = 0;
      let current = room.findAsteroidById(target.asteroidId)!;
      while (!current.depleted && guard < 20) {
        const res = room.extractMiningPulse({ asteroidId: target.asteroidId });
        assert.equal(res.accepted, true);
        current = room.findAsteroidById(target.asteroidId)!;
        guard += 1;
      }
      assert.equal(current.depleted, true);
      assert.equal(current.remainingYield, 0);

      const beforeEnergy = room.getSnapshot().world.resources.energy;
      const beforeResource = room.getSnapshot().world.resources[target.resourceKind];

      // Attempt mining again via both direct pulse and Shift stepMining
      const retryPulse = room.extractMiningPulse({ asteroidId: target.asteroidId });
      assert.equal(retryPulse.accepted, false);
      assert.equal(retryPulse.reason, 'ASTEROID_DEPLETED');
      assert.equal(retryPulse.extractedAmount, 0);
      assert.equal(retryPulse.energyConsumed, 0);

      const retryStep = room.stepMining({
        deltaMs: 100,
        isShiftHeld: true,
        preferredAsteroidId: target.asteroidId,
      });
      assert.equal(retryStep.status, 'ASTEROID_DEPLETED');
      assert.equal(retryStep.isMiningActive, false);
      assert.equal(retryStep.pulseResult, null);

      const afterSnap = room.getSnapshot();
      assert.equal(afterSnap.world.resources.energy, beforeEnergy);
      assert.equal(afterSnap.world.resources[target.resourceKind], beforeResource);

      await room.flushAndClose();
    },
  },

  {
    id: 'PLAY-T07',
    name: 'Evitar duplicación de recompensas (pulseId repetido, lag spike deltaMs y tope exacto maxYield)',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Anti-Duplicación', seed: 'NO-DUPE-07', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 120 }
      );
      room.addResources({ energy: 300 });

      const target = room.getComposedChunk(0, 0).asteroids[0];
      room.syncShipPosition(target.globalX - target.radiusPx - 50, target.globalY);

      const initialRes = room.getSnapshot().world.resources[target.resourceKind];
      const initialEnergy = room.getSnapshot().world.resources.energy;

      // 1. Replaying identical pulseId MUST be rejected with DUPLICATE_PULSE
      const p1 = room.extractMiningPulse({ asteroidId: target.asteroidId, pulseId: 'pulse-fixed-1' });
      assert.equal(p1.accepted, true);
      const p1Dup = room.extractMiningPulse({
        asteroidId: target.asteroidId,
        pulseId: 'pulse-fixed-1',
      });
      assert.equal(p1Dup.accepted, false);
      assert.equal(p1Dup.reason, 'DUPLICATE_PULSE');
      assert.equal(p1Dup.extractedAmount, 0);
      assert.equal(p1Dup.energyConsumed, 0);

      // 2. Huge lag-spike deltaMs (5000ms) MUST be clamped to <=100ms (never fires a burst of pulses)
      const spikeStep = room.stepMining({
        deltaMs: 5000,
        isShiftHeld: true,
        preferredAsteroidId: target.asteroidId,
      });
      assert.equal(spikeStep.status, 'MINING');
      assert.equal(spikeStep.pulseResult, null);

      // 3. Fully drain remaining asteroid yield and verify total extracted == maxYield exactly
      let totalExtracted = p1.extractedAmount;
      let totalEnergySpent = p1.energyConsumed;
      for (let i = 0; i < 30; i++) {
        const step = holdShiftUntilNextPulse(room, target);
        if (step.pulseResult?.accepted) {
          totalExtracted += step.pulseResult.extractedAmount;
          totalEnergySpent += step.pulseResult.energyConsumed;
        }
        if (step.pulseResult?.depleted || step.status === 'ASTEROID_DEPLETED') {
          break;
        }
      }

      assert.equal(totalExtracted, target.maxYield);
      const endSnap = room.getSnapshot();
      assert.equal(endSnap.world.resources[target.resourceKind], initialRes + target.maxYield);
      assert.equal(endSnap.world.resources.energy, initialEnergy - totalEnergySpent);

      await room.flushAndClose();
    },
  },

  {
    id: 'PLAY-T08',
    name: 'Persistir cambios jugables con autoguardado debounced (sin guardar en cada frame de vuelo)',
    run: async () => {
      const { persistence } = createTestPersistence();
      let saveCallCount = 0;
      const originalSaveWorld = persistence.saveWorld.bind(persistence);
      persistence.saveWorld = async (...args) => {
        saveCallCount += 1;
        return originalSaveWorld(...args);
      };

      let now = 50_000;
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Autoguardado Real', seed: 'AUTOSAVE-08', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 45, nowMs: () => now }
      );

      // Simulate 30 frames of short local flight (~90px total) -> ZERO IndexedDB writes triggered
      for (let f = 1; f <= 30; f++) {
        now += 16;
        room.syncShipPosition(f * 3, 0);
      }
      await sleep(90);
      assert.equal(saveCallCount, 0, 'Short frame-by-frame movement must not trigger IndexedDB spam');

      // Fly to an asteroid and mine 1 pulse -> debounced auto-save fires once
      const target = room.getComposedChunk(0, 0).asteroids[0];
      room.syncShipPosition(target.globalX - target.radiusPx - 60, target.globalY);
      const pulse = room.extractMiningPulse({ asteroidId: target.asteroidId });
      assert.equal(pulse.accepted, true);

      await sleep(110);
      assert.equal(saveCallCount, 1, 'Expected exactly 1 debounced auto-save after mining pulse');
      assert.equal(room.getSnapshot().saveStatus, 'SAVED');
      assert.ok(target.chunkKey in room.getSnapshot().modifiedChunks);

      await room.flushAndClose();
    },
  },

  {
    id: 'PLAY-T09',
    name: 'Recuperar cambios tras reconstruir servicio y sesión (asteroides agotados y parciales intactos)',
    run: async () => {
      const { factory, dbName, persistence } = createTestPersistence();
      const room1 = await OfflineFrontierRoom.createNew(
        { name: 'Persistencia Completa', seed: 'RECOVER-09', preset: 'STANDARD' },
        { persistence, autoSaveDebounceMs: 40 }
      );
      room1.addResources({ energy: 400 });

      const origin = room1.getComposedChunk(0, 0);
      assert.ok(origin.asteroids.length >= 2);
      const astDeplete = origin.asteroids[0];
      const astPartial = origin.asteroids[1];

      // 1. Deplete first asteroid completely
      room1.syncShipPosition(astDeplete.globalX, astDeplete.globalY + astDeplete.radiusPx + 50);
      while (!room1.findAsteroidById(astDeplete.asteroidId)!.depleted) {
        const res = room1.extractMiningPulse({ asteroidId: astDeplete.asteroidId });
        assert.equal(res.accepted, true);
      }

      // 2. Mine second asteroid partially (1 pulse)
      room1.syncShipPosition(astPartial.globalX + astPartial.radiusPx + 55, astPartial.globalY);
      const partialRes = room1.extractMiningPulse({ asteroidId: astPartial.asteroidId });
      assert.equal(partialRes.accepted, true);
      assert.equal(partialRes.depleted, false);
      const expectedPartialRemaining = partialRes.remainingYield;

      // 3. Explore chunk (1,0) and stop at specific final coordinates
      room1.syncShipPosition(1742.5, -318.25);

      const expectedWorldId = room1.worldId;
      const expectedResources = { ...room1.getSnapshot().world.resources };
      const expectedDiscovered = [...room1.getSnapshot().world.discoveredChunkKeys];
      await room1.flushAndClose();

      // Reconstruct brand-new persistence service & session from scratch (simulating full restart)
      const persistence2 = new FrontierOfflinePersistence({
        indexedDBFactory: factory,
        dbName,
      });
      const room2 = await OfflineFrontierRoom.openExisting(expectedWorldId, {
        persistence: persistence2,
        autoSaveDebounceMs: 40,
      });

      const snap2 = room2.getSnapshot();
      assert.equal(snap2.world.seed, 'RECOVER-09');
      assert.equal(snap2.world.resources.minerals, expectedResources.minerals);
      assert.equal(snap2.world.resources.alloy, expectedResources.alloy);
      assert.equal(snap2.world.resources.crystal, expectedResources.crystal);
      assert.equal(snap2.world.resources.energy, expectedResources.energy);
      assert.equal(snap2.world.playerState.x, 1742.5);
      assert.equal(snap2.world.playerState.y, -318.25);
      assert.equal(snap2.world.playerState.currentChunkKey, '1,0');
      assert.deepEqual(snap2.world.discoveredChunkKeys, expectedDiscovered);

      // Verify depleted asteroid stayed depleted and partial asteroid preserved exact remainingYield
      const reloadedDepleted = room2.findAsteroidById(astDeplete.asteroidId);
      const reloadedPartial = room2.findAsteroidById(astPartial.asteroidId);
      assert.ok(reloadedDepleted);
      assert.ok(reloadedPartial);
      assert.equal(reloadedDepleted.depleted, true);
      assert.equal(reloadedDepleted.remainingYield, 0);
      assert.equal(reloadedPartial.depleted, false);
      assert.equal(reloadedPartial.remainingYield, expectedPartialRemaining);

      // Clean discovered chunk (1,0) must still NOT have an overlay record in IndexedDB
      assert.equal('1,0' in snap2.modifiedChunks, false);
      assert.equal('0,0' in snap2.modifiedChunks, true);

      await room2.flushAndClose();
    },
  },

  {
    id: 'PLAY-T10',
    name: 'Cerrar sesión con flushAndClose() confirma guardado pendiente y bloquea mutaciones posteriores',
    run: async () => {
      const { factory, dbName, persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Cierre Seguro', seed: 'CLOSE-10', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 60_000 } // Long debounce so only flushAndClose saves
      );

      const target = room.getComposedChunk(0, 0).asteroids[0];
      room.syncShipPosition(target.globalX - target.radiusPx - 40, target.globalY);
      const pulse = room.extractMiningPulse({ asteroidId: target.asteroidId });
      assert.equal(pulse.accepted, true);
      assert.equal(room.getSnapshot().isDirty, true);

      const closeRes = await room.flushAndClose();
      assert.ok(closeRes !== null, 'flushAndClose must confirm pending save');
      assert.equal(room.getSnapshot().isClosed, true);
      assert.equal(room.getSnapshot().isDirty, false);
      assert.equal(room.getSnapshot().saveStatus, 'SAVED');

      // Further extraction MUST be rejected with SESSION_CLOSED
      const afterClosePulse = room.extractMiningPulse({ asteroidId: target.asteroidId });
      assert.equal(afterClosePulse.accepted, false);
      assert.equal(afterClosePulse.reason, 'SESSION_CLOSED');

      // Further syncShipPosition MUST throw
      assert.throws(() => room.syncShipPosition(10, 10));

      // Verify IndexedDB holds the flushed revision
      const verifyPersistence = new FrontierOfflinePersistence({
        indexedDBFactory: factory,
        dbName,
      });
      const reloaded = await verifyPersistence.loadWorld(room.worldId);
      assert.equal(reloaded.world.worldRevision, closeRes.savedRevision);
      assert.ok(target.chunkKey in reloaded.modifiedChunks);
    },
  },
];

async function main() {
  console.log('\n=== GEOMETRIC ARENA: FRONTIER — STAGE 2 OFFLINE EXPLORATION & MINING SUITE ===\n');
  let passed = 0;
  let failed = 0;

  for (const t of tests) {
    try {
      await t.run();
      console.log(`  [PASS] ${t.id} — ${t.name}`);
      passed += 1;
    } catch (err) {
      console.error(`  [FAIL] ${t.id} — ${t.name}`);
      console.error(err);
      failed += 1;
    }
  }

  console.log(`\nRESULTADO ETAPA 2 (EXPLORACIÓN Y MINERÍA OFFLINE): ${passed}/${tests.length} PASS (${failed} FAIL)\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

void main();
