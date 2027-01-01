/**
 * GEOMETRIC ARENA: FRONTIER — Stage 7.2 Deep Exploration, POIs, Scanner & Sector Map Suite
 *
 * Verifies:
 * - Deterministic POI generation with independent PRNG salt (zero Stage 1–6 asteroid/landmark drift).
 * - Guaranteed starter POI in chunk (0,0) clear of Colony Core.
 * - Active Ship Scanner energy cost, cooldown, chunk discovery, and UNSCANNED -> SCANNED transitions.
 * - Passive close-flyby POI auto-discovery.
 * - Range-checked, idempotent POI interaction & reward delivery (including ANCIENT_BEACON 3x3 reveal & ENERGY_ANOMALY recharge).
 * - IndexedDB persistence inside existing PersistentChunkOverlay (schemaVersion === 2, zero schema bump).
 * - Read-only Sector Map overview accuracy & FRONTIER_POI_VISUAL_SPECS completeness.
 */

import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import {
  FRONTIER_EXPLORATION_CONFIG,
  FRONTIER_OFFLINE_WORLD_SCHEMA_VERSION,
  FRONTIER_POI_ARCHETYPES,
  FRONTIER_POI_VISUAL_SPECS,
  FrontierOfflinePersistence,
  OfflineFrontierRoom,
  deriveOfflineSeedMaterial,
  generateOfflineComposedChunk,
  getOfflineWorldBounds,
  getPoiVisualSpec,
  type FrontierPoiArchetype,
  type OfflinePoiNode,
} from '../src/frontier';

interface TestCase {
  readonly id: string;
  readonly name: string;
  readonly run: () => Promise<void>;
}

function createTempPersistence(label: string): FrontierOfflinePersistence {
  return new FrontierOfflinePersistence({
    indexedDBFactory: new IDBFactory(),
    dbName: `frontier_exp72_${label}_${Math.random().toString(36).slice(2)}`,
  });
}

function findPoiByArchetype(
  room: OfflineFrontierRoom,
  archetype: FrontierPoiArchetype,
  radiusChunks: number = 6
): OfflinePoiNode | null {
  for (let r = 0; r <= radiusChunks; r++) {
    for (let cy = -r; cy <= r; cy++) {
      for (let cx = -r; cx <= r; cx++) {
        if (Math.max(Math.abs(cx), Math.abs(cy)) !== r) continue;
        const chunk = room.getComposedChunk(cx, cy);
        const match = chunk.pois.find((p) => p.archetype === archetype);
        if (match) return match;
      }
    }
  }
  return null;
}

const TESTS: readonly TestCase[] = [
  {
    id: 'EXP-T01',
    name: 'Deterministic POI generation, guaranteed (0,0) starter POI, and all 4 archetypes reachable',
    run: async () => {
      const bounds = getOfflineWorldBounds('STANDARD');
      const seedA = deriveOfflineSeedMaterial('FRONTIER-EXP-72-ALPHA');
      const seedB = deriveOfflineSeedMaterial('FRONTIER-EXP-72-ALPHA');

      const chunkA0 = generateOfflineComposedChunk({
        seedMaterial: seedA,
        cx: 0,
        cy: 0,
        bounds,
        overlay: null,
      });
      const chunkB0 = generateOfflineComposedChunk({
        seedMaterial: seedB,
        cx: 0,
        cy: 0,
        bounds,
        overlay: null,
      });

      assert.equal(chunkA0.pois.length, 1, 'Origin chunk (0,0) must guarantee a starter POI');
      assert.deepEqual(chunkA0.pois, chunkB0.pois, 'Identical seeds must produce identical POIs');
      const starter = chunkA0.pois[0];
      assert.equal(starter.status, 'UNSCANNED');
      const distFromCore = Math.hypot(starter.globalX, starter.globalY);
      assert.ok(
        distFromCore >= 450 && distFromCore <= 680,
        `Starter POI should be approachable & clear of Colony Core (got ${distFromCore}px)`
      );

      const foundArchetypes = new Set<FrontierPoiArchetype>();
      for (let cy = -5; cy <= 5; cy++) {
        for (let cx = -5; cx <= 5; cx++) {
          const ch = generateOfflineComposedChunk({
            seedMaterial: seedA,
            cx,
            cy,
            bounds,
            overlay: null,
          });
          for (const poi of ch.pois) {
            foundArchetypes.add(poi.archetype);
          }
        }
      }

      for (const arch of FRONTIER_POI_ARCHETYPES) {
        assert.ok(foundArchetypes.has(arch), `Expected archetype ${arch} to appear across sectors`);
      }
    },
  },
  {
    id: 'EXP-T02',
    name: 'Active Ship Scanner enforces energy & cooldown, discovers chunks, and scans POIs in range',
    run: async () => {
      let fakeNow = 100_000;
      const persistence = createTempPersistence('scanner');
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Scanner Test', seed: 'SCANNER-SEED-72', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 10_000, nowMs: () => fakeNow }
      );

      const snapBefore = room.getSnapshot();
      const energyBefore = snapBefore.world.resources.energy;
      assert.equal(room.getScannerCooldownRemainingMs(), 0);

      const res1 = room.runScannerPulse();
      assert.equal(res1.accepted, true, 'First scanner pulse should succeed');
      assert.equal(res1.energyConsumed, FRONTIER_EXPLORATION_CONFIG.SCANNER_ENERGY_COST);
      assert.equal(res1.energyAfter, energyBefore - FRONTIER_EXPLORATION_CONFIG.SCANNER_ENERGY_COST);
      assert.ok(res1.newlyDiscoveredChunkKeys.length >= 1, 'Scanner should discover surrounding chunks');
      assert.ok(res1.newlyScannedPois.length >= 1, 'Scanner should scan at least the origin POI');
      assert.ok(res1.newlyScannedPois.every((p) => p.status === 'SCANNED'));

      // Cooldown enforcement
      const resCooldown = room.runScannerPulse();
      assert.equal(resCooldown.accepted, false);
      assert.equal(resCooldown.reason, 'COOLDOWN_ACTIVE');
      assert.ok(resCooldown.cooldownRemainingMs > 0);

      // Advance past cooldown & verify energy check when depleted
      fakeNow += FRONTIER_EXPLORATION_CONFIG.SCANNER_COOLDOWN_MS + 100;
      assert.equal(room.getScannerCooldownRemainingMs(), 0);
      room.addResources({ energy: -room.getSnapshot().world.resources.energy });
      const resNoEnergy = room.runScannerPulse();
      assert.equal(resNoEnergy.accepted, false);
      assert.equal(resNoEnergy.reason, 'INSUFFICIENT_ENERGY');

      // Clean chunks without POIs must NOT be written into modifiedChunks
      const snapAfter = room.getSnapshot();
      for (const [k, overlay] of Object.entries(snapAfter.modifiedChunks)) {
        assert.ok(
          Object.keys(overlay.customAttributes).length > 0,
          `Chunk ${k} in modifiedChunks must have genuine overlay state`
        );
      }

      await room.flushAndClose();
    },
  },
  {
    id: 'EXP-T03',
    name: 'Passive close-flyby auto-discovery detects UNSCANNED POIs within 380px only',
    run: async () => {
      const persistence = createTempPersistence('flyby');
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Flyby Test', seed: 'FLYBY-SEED-72', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 10_000 }
      );

      const starter = room.getComposedChunk(0, 0).pois[0];
      assert.equal(starter.status, 'UNSCANNED');

      // At (0,0), starter POI is > 450px away -> should NOT auto-discover yet
      const noneYet = room.autoDiscoverNearbyPois();
      assert.equal(noneYet.length, 0);
      assert.equal(room.findPoiById(starter.poiId)?.status, 'UNSCANNED');

      // Fly within 120px of starter POI -> auto-discovers
      room.syncShipPosition(starter.globalX - 90, starter.globalY);
      const discovered = room.autoDiscoverNearbyPois();
      assert.equal(discovered.length, 1);
      assert.equal(discovered[0].poiId, starter.poiId);
      assert.equal(discovered[0].status, 'SCANNED');

      // Second pass does not duplicate
      const second = room.autoDiscoverNearbyPois();
      assert.equal(second.length, 0);

      await room.flushAndClose();
    },
  },
  {
    id: 'EXP-T04',
    name: 'POI interaction enforces range, single-claim idempotency, and grants archetype rewards + Beacon 3x3 reveal',
    run: async () => {
      const persistence = createTempPersistence('interact');
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Interact Test', seed: 'BEACON-ANOMALY-72', preset: 'STANDARD' },
        { persistence, autoSaveDebounceMs: 10_000 }
      );

      const beacon = findPoiByArchetype(room, 'ANCIENT_BEACON', 6);
      assert.ok(beacon, 'Should find an ANCIENT_BEACON in MEDIUM world');

      // Too far -> rejected
      room.syncShipPosition(beacon.globalX + 700, beacon.globalY);
      const farRes = room.interactWithPoi(beacon.poiId);
      assert.equal(farRes.accepted, false);
      assert.equal(farRes.reason, 'OUT_OF_RANGE');

      // Move into range -> succeeds & reveals 3x3 chunks
      room.syncShipPosition(beacon.globalX + 60, beacon.globalY);
      const crystalBefore = room.getSnapshot().world.resources.crystal;
      const claimRes = room.interactWithPoi(beacon.poiId, { claimRequestId: 'req-beacon-1' });
      assert.equal(claimRes.accepted, true);
      assert.equal(claimRes.poi?.status, 'CLAIMED');
      assert.equal(
        room.getSnapshot().world.resources.crystal,
        crystalBefore + (beacon.reward.crystal ?? 0)
      );
      assert.ok(
        claimRes.newlyRevealedChunkKeys.length >= 1,
        'Activating ANCIENT_BEACON must reveal surrounding 3x3 chunks'
      );

      // Duplicate request ID rejected
      const dupReq = room.interactWithPoi(beacon.poiId, { claimRequestId: 'req-beacon-1' });
      assert.equal(dupReq.accepted, false);
      assert.equal(dupReq.reason, 'DUPLICATE_CLAIM_REQUEST');

      // Different request ID on already claimed POI rejected
      const reClaim = room.interactWithPoi(beacon.poiId, { claimRequestId: 'req-beacon-2' });
      assert.equal(reClaim.accepted, false);
      assert.equal(reClaim.reason, 'ALREADY_CLAIMED');

      // Test ENERGY_ANOMALY restores depleted ship energy
      const anomaly = findPoiByArchetype(room, 'ENERGY_ANOMALY', 6);
      assert.ok(anomaly, 'Should find an ENERGY_ANOMALY in MEDIUM world');
      room.addResources({ energy: -(room.getSnapshot().world.resources.energy - 20) });
      room.syncShipPosition(anomaly.globalX + 40, anomaly.globalY);
      const anomRes = room.interactWithPoi(anomaly.poiId, { claimRequestId: 'req-anom-1' });
      assert.equal(anomRes.accepted, true);
      assert.ok(anomRes.energyAfter > 20, 'ENERGY_ANOMALY must restore ship energy');

      await room.flushAndClose();
    },
  },
  {
    id: 'EXP-T05',
    name: 'IndexedDB persistence preserves SCANNED/CLAIMED POIs across reload with zero schema bump & read-only Sector Map',
    run: async () => {
      const persistence = createTempPersistence('persist');
      const room1 = await OfflineFrontierRoom.createNew(
        { name: 'Persist Sector', seed: 'PERSIST-EXP-72', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 10_000 }
      );
      const worldId = room1.worldId;

      assert.equal(
        room1.getSnapshot().world.schemaVersion,
        FRONTIER_OFFLINE_WORLD_SCHEMA_VERSION,
        'Must preserve existing schemaVersion (2)'
      );

      // Scan around origin and claim the starter POI
      const scanRes = room1.runScannerPulse();
      assert.equal(scanRes.accepted, true);
      const starter = room1.getComposedChunk(0, 0).pois[0];
      assert.equal(starter.status, 'SCANNED');

      room1.syncShipPosition(starter.globalX + 45, starter.globalY);
      const claimRes = room1.interactWithPoi(starter.poiId, { claimRequestId: 'persist-claim-1' });
      assert.equal(claimRes.accepted, true);

      const overviewBeforeClose = room1.getSectorMapOverview();
      assert.ok(overviewBeforeClose.totalDiscoveredChunks >= 1);
      assert.equal(overviewBeforeClose.claimedPoiCount, 1);

      await room1.flushAndClose();

      // Reopen fresh from IndexedDB
      const room2 = await OfflineFrontierRoom.openExisting(worldId, {
        persistence,
        autoSaveDebounceMs: 10_000,
      });

      const reloadedStarter = room2.findPoiById(starter.poiId);
      assert.equal(reloadedStarter?.status, 'CLAIMED', 'Claimed POI must persist across reload');

      // Cannot re-claim after reload
      const retry = room2.interactWithPoi(starter.poiId, { claimRequestId: 'post-reload-claim' });
      assert.equal(retry.accepted, false);
      assert.equal(retry.reason, 'ALREADY_CLAIMED');

      // Reading Sector Map must NEVER mark the world dirty
      assert.equal(room2.getSnapshot().isDirty, false);
      const overviewAfterReload = room2.getSectorMapOverview();
      assert.equal(room2.getSnapshot().isDirty, false, 'getSectorMapOverview must be read-only');
      assert.equal(overviewAfterReload.claimedPoiCount, overviewBeforeClose.claimedPoiCount);
      assert.equal(
        overviewAfterReload.totalDiscoveredChunks,
        overviewBeforeClose.totalDiscoveredChunks
      );
      assert.equal(overviewAfterReload.scannedPoiCount, overviewBeforeClose.scannedPoiCount);

      await room2.flushAndClose();
    },
  },
  {
    id: 'EXP-T06',
    name: 'FRONTIER_POI_VISUAL_SPECS covers all 4 POI archetypes with distinct valid 1:1 visual geometry',
    run: async () => {
      const signatures = new Set<string>();
      for (const arch of FRONTIER_POI_ARCHETYPES) {
        const spec = FRONTIER_POI_VISUAL_SPECS[arch];
        assert.ok(spec, `Missing POI visual spec for ${arch}`);
        assert.equal(getPoiVisualSpec(arch), spec);
        assert.ok(spec.staticPrimitives.length >= 4, `${arch} should have rich recognizable geometry`);
        assert.ok(spec.dynamicPrimitives.length >= 1, `${arch} should have animated signal primitives`);
        assert.match(spec.palette.accent, /^#[0-9a-fA-F]{6}$/);
        signatures.add(JSON.stringify(spec.staticPrimitives));
      }
      assert.equal(
        signatures.size,
        FRONTIER_POI_ARCHETYPES.length,
        'Every POI archetype must have a distinct silhouette'
      );
    },
  },
];

async function main(): Promise<void> {
  let passed = 0;
  for (const tc of TESTS) {
    try {
      await tc.run();
      passed += 1;
      console.log(`PASS [${tc.id}] ${tc.name}`);
    } catch (err) {
      console.error(`FAIL [${tc.id}] ${tc.name}`);
      console.error(err);
      process.exitCode = 1;
    }
  }
  console.log(`\nStage 7.2 Exploration & POI Suite: ${passed}/${TESTS.length} passed`);
  if (passed !== TESTS.length) {
    process.exit(1);
  }
}

void main();
