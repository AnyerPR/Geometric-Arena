/**
 * GEOMETRIC ARENA: FRONTIER — Etapa 1 Automated IndexedDB Offline Persistence Suite
 *
 * Uses a real W3C IndexedDB implementation (`fake-indexeddb` IDBFactory) — NOT an in-memory Map mock.
 * Covers all 12 mandatory offline persistence scenarios plus debounced auto-save, exit flush,
 * single-flight concurrency protection, and unavailable-IDB handling.
 */

import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { deriveSeedMaterial as deriveServerSeedMaterial } from '../server/frontier/world/DeterministicRng.ts';
import {
  FRONTIER_OFFLINE_DB_VERSION,
  FRONTIER_OFFLINE_STORES,
  FRONTIER_OFFLINE_WORLD_SCHEMA_VERSION,
  FrontierOfflinePersistence,
  FrontierOfflinePersistenceError,
  OfflineFrontierRoom,
  StaleWorldRevisionError,
  applyOfflineChunkOverlayDelta,
  cloneOfflineWorldBundle,
  deriveOfflineSeedMaterial,
  getOfflineWorldBounds,
} from '../src/frontier/index.ts';

interface TestCase {
  readonly id: string;
  readonly name: string;
  readonly run: () => Promise<void>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readAllStoreRecords(
  factory: InstanceType<typeof IDBFactory>,
  dbName: string,
  storeName: string
): Promise<unknown[]> {
  return await new Promise<unknown[]>((resolve, reject) => {
    const req = factory.open(dbName);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction([storeName], 'readonly');
      const getAllReq = tx.objectStore(storeName).getAll();
      let rows: unknown[] = [];
      getAllReq.onsuccess = () => {
        rows = Array.isArray(getAllReq.result) ? getAllReq.result : [];
      };
      tx.oncomplete = () => {
        db.close();
        resolve(rows);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}

async function rawPutInStore(
  factory: InstanceType<typeof IDBFactory>,
  dbName: string,
  storeName: string,
  record: unknown
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = factory.open(dbName);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction([storeName], 'readwrite');
      tx.objectStore(storeName).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}

const tests: TestCase[] = [
  {
    id: 'OFF-T01',
    name: 'Create and save an independent Frontier Offline world in real IndexedDB',
    run: async () => {
      const idb = new IDBFactory();
      const service = new FrontierOfflinePersistence({
        indexedDBFactory: idb,
        dbName: 'frontier_test_t01',
      });

      const created = await service.createWorld({
        name: 'Sector Alpha',
        seed: 'ALPHA-SEED-001',
        preset: 'STANDARD',
        colonyName: 'Base Alpha',
      });

      assert.equal(created.world.name, 'Sector Alpha');
      assert.equal(created.world.seed, 'ALPHA-SEED-001');
      assert.equal(created.world.preset, 'STANDARD');
      assert.equal(created.world.worldRevision, 1);
      assert.equal(created.world.schemaVersion, FRONTIER_OFFLINE_WORLD_SCHEMA_VERSION);
      assert.deepEqual(created.modifiedChunks, {});

      const updated = cloneOfflineWorldBundle(created);
      updated.world.worldRevision = 2;
      updated.world.resources.alloy = 999;

      const saveRes = await service.saveWorld(updated, { expectedPreviousRevision: 1 });
      assert.equal(saveRes.savedRevision, 2);
      assert.equal(saveRes.modifiedChunkCount, 0);

      const schema = await service.getSchemaInfo();
      assert.equal(schema.dbVersion, FRONTIER_OFFLINE_DB_VERSION);
      assert.deepEqual(schema.objectStores, ['meta', 'world_chunks', 'worlds']);

      const list = await service.listWorlds();
      assert.equal(list.worlds.length, 1);
      assert.equal(list.corruptWorlds.length, 0);
      assert.equal(list.worlds[0].worldId, created.world.worldId);
      assert.equal(list.worlds[0].worldRevision, 2);
      assert.equal(list.worlds[0].resources.alloy, 999);

      service.close();
    },
  },
  {
    id: 'OFF-T02',
    name: 'Reload world after closing and reconstructing persistence service (simulates browser restart)',
    run: async () => {
      const idb = new IDBFactory();
      const dbName = 'frontier_test_t02';

      const serviceA = new FrontierOfflinePersistence({ indexedDBFactory: idb, dbName });
      const roomA = await OfflineFrontierRoom.createNew(
        { name: 'Colonia Persistente', seed: 'REBOOT-42', preset: 'COMPACT' },
        { persistence: serviceA, autoSaveDebounceMs: 5000 }
      );
      const worldId = roomA.worldId;
      roomA.addResources({ alloy: 120, crystal: 35 });
      roomA.updateColony({ coreLevel: 3, coreHp: 1400, coreMaxHp: 1500 });
      await roomA.flushAndClose();
      serviceA.close();

      // Reconstruct fresh persistence service & fresh OfflineFrontierRoom on same IDB
      const serviceB = new FrontierOfflinePersistence({ indexedDBFactory: idb, dbName });
      const roomB = await OfflineFrontierRoom.openExisting(worldId, { persistence: serviceB });
      const snap = roomB.getSnapshot();

      assert.equal(snap.world.worldId, worldId);
      assert.equal(snap.world.name, 'Colonia Persistente');
      assert.equal(snap.world.seed, 'REBOOT-42');
      assert.equal(snap.world.colony.coreLevel, 3);
      assert.equal(snap.world.colony.coreHp, 1400);
      assert.equal(snap.world.resources.alloy, 370);
      assert.equal(snap.world.resources.crystal, 75);
      assert.equal(snap.isDirty, false);
      assert.equal(snap.lastSavedRevision, snap.world.worldRevision);

      serviceB.close();
    },
  },
  {
    id: 'OFF-T03',
    name: 'Preserve exact seed and byte-for-byte deterministic seedHashHex matching server Frontier core',
    run: async () => {
      const idb = new IDBFactory();
      const dbName = 'frontier_test_t03';
      const customSeed = 'NEBULA-9981-Ω-FRONTIER';

      // Verify offline SHA-256 seed derivation matches server/frontier/world/DeterministicRng.ts
      const offlineMat = deriveOfflineSeedMaterial(customSeed);
      const serverMat = deriveServerSeedMaterial(customSeed);
      assert.equal(offlineMat.canonicalSeed, serverMat.canonicalSeed);
      assert.equal(offlineMat.seedHashHex, serverMat.seedHashHex);
      assert.deepEqual(Array.from(offlineMat.lanes), Array.from(serverMat.lanes));

      const service1 = new FrontierOfflinePersistence({ indexedDBFactory: idb, dbName });
      const created = await service1.createWorld({ name: 'Seed World', seed: customSeed });
      service1.close();

      const service2 = new FrontierOfflinePersistence({ indexedDBFactory: idb, dbName });
      const loaded = await service2.loadWorld(created.world.worldId);
      assert.equal(loaded.world.seed, customSeed);
      assert.equal(loaded.world.seedHashHex, serverMat.seedHashHex);
      service2.close();
    },
  },
  {
    id: 'OFF-T04',
    name: 'Preserve resources and custom materials accurately across reloads',
    run: async () => {
      const idb = new IDBFactory();
      const dbName = 'frontier_test_t04';
      const service1 = new FrontierOfflinePersistence({ indexedDBFactory: idb, dbName });
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Economía Local',
          seed: 'RES-777',
          initialResources: { alloy: 10, energy: 20, crystal: 30, minerals: 40, biomass: 50 },
        },
        { persistence: service1, autoSaveDebounceMs: 5000 }
      );
      room.addResources({ alloy: 415.5, energy: -5, crystal: 88, minerals: 210, biomass: 12.25 });
      room.setCustomResource('titanium_core', 7);
      room.setCustomResource('xenon_cells', 42);
      await room.flushAndClose();
      service1.close();

      const service2 = new FrontierOfflinePersistence({ indexedDBFactory: idb, dbName });
      const loaded = await service2.loadWorld(room.worldId);
      assert.equal(loaded.world.resources.alloy, 425.5);
      assert.equal(loaded.world.resources.energy, 15);
      assert.equal(loaded.world.resources.crystal, 118);
      assert.equal(loaded.world.resources.minerals, 250);
      assert.equal(loaded.world.resources.biomass, 62.25);
      assert.deepEqual(loaded.world.resources.custom, {
        titanium_core: 7,
        xenon_cells: 42,
      });
      service2.close();
    },
  },
  {
    id: 'OFF-T05',
    name: 'Preserve built structures (types, coordinates, HP, power impact) across reloads',
    run: async () => {
      const idb = new IDBFactory();
      const dbName = 'frontier_test_t05';
      const service1 = new FrontierOfflinePersistence({ indexedDBFactory: idb, dbName });
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Fortaleza Orbital', seed: 'STRUCT-101', preset: 'VAST' },
        { persistence: service1, autoSaveDebounceMs: 5000 }
      );

      const s1 = room.buildStructure({
        structureId: 'ext_main',
        kind: 'EXTRACTOR',
        name: 'Extractor Norte',
        cx: 1,
        cy: -2,
        localX: 420.5,
        localY: 1120.25,
        maxHp: 320,
        cost: { alloy: 30, minerals: 20 },
      });
      const s2 = room.buildStructure({
        structureId: 'sol_main',
        kind: 'SOLAR_ARRAY',
        name: 'Matriz Solar I',
        cx: 0,
        cy: 0,
        localX: 800,
        localY: 800,
        maxHp: 200,
        cost: { alloy: 25, minerals: 15 },
      });
      const s3 = room.buildStructure({
        structureId: 'tur_temp',
        kind: 'TURRET',
        name: 'Torreta Temporal',
        cx: -1,
        cy: 0,
        localX: 150,
        localY: 150,
      });
      assert.equal(room.removeStructure(s3.structureId), true);

      await room.flushAndClose();
      service1.close();

      const service2 = new FrontierOfflinePersistence({ indexedDBFactory: idb, dbName });
      const loaded = await service2.loadWorld(room.worldId);
      assert.deepEqual(Object.keys(loaded.world.structures).sort(), [s1.structureId, s2.structureId]);
      assert.equal(loaded.world.structures[s1.structureId].kind, 'EXTRACTOR');
      assert.equal(loaded.world.structures[s1.structureId].chunkKey, '1,-2');
      assert.equal(loaded.world.structures[s1.structureId].localX, 420.5);
      assert.equal(loaded.world.structures[s1.structureId].hp, 320);
      assert.equal(loaded.world.structures[s2.structureId].kind, 'SOLAR_ARRAY');
      assert.equal(loaded.world.colony.powerCapacity, 125);
      assert.equal(loaded.world.colony.powerUsed, 25);
      assert.equal(loaded.world.resources.alloy, 195);
      assert.equal(loaded.world.resources.minerals, 145);
      service2.close();
    },
  },
  {
    id: 'OFF-T06',
    name: 'Preserve modified chunks ONLY (clean discovered chunks never stored in world_chunks)',
    run: async () => {
      const idb = new IDBFactory();
      const dbName = 'frontier_test_t06';
      const service1 = new FrontierOfflinePersistence({ indexedDBFactory: idb, dbName });
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Cartografía', seed: 'CHUNK-SEED', preset: 'STANDARD' },
        { persistence: service1, autoSaveDebounceMs: 5000 }
      );

      // Discover several clean chunks (must NOT create records in world_chunks)
      room.discoverChunk(1, 0);
      room.discoverChunk(2, 0);
      room.discoverChunk(-3, 4);

      // Modify 2 chunks with persistent overrides, markers, and attributes
      room.modifyChunkOverlay(1, 0, {
        featureOverrides: [
          { featureId: '1,0:f0:aabbccdd', status: 'CLEARED', alterationTag: 'mined_out' },
        ],
        upsertMarkers: [
          {
            markerId: 'mk_depot',
            kind: 'OUTPOST_FLAG',
            localX: 640,
            localY: 910,
            metadata: { tier: 2, active: true },
          },
        ],
        setAttributes: { sectorClaimed: true, hazardCleared: 1 },
      });

      room.modifyChunkOverlay(-3, 4, {
        setAttributes: { beaconLabel: 'Vigia Oeste' },
      });

      await room.flushAndClose();

      // Verify raw IndexedDB `world_chunks` table contains ONLY the 2 modified chunks
      const rawChunkRows = await readAllStoreRecords(idb, dbName, FRONTIER_OFFLINE_STORES.WORLD_CHUNKS);
      assert.equal(rawChunkRows.length, 2);
      service1.close();

      // Reopen and verify exact overlays + discovered list
      const service2 = new FrontierOfflinePersistence({ indexedDBFactory: idb, dbName });
      const loaded = await service2.loadWorld(room.worldId);
      assert.deepEqual(loaded.world.discoveredChunkKeys, ['-3,4', '0,0', '1,0', '2,0']);
      assert.equal(loaded.world.modifiedChunkCount, 2);
      assert.deepEqual(Object.keys(loaded.modifiedChunks).sort(), ['-3,4', '1,0']);

      const ov10 = loaded.modifiedChunks['1,0'];
      assert.deepEqual(ov10.removedFeatureIds, ['1,0:f0:aabbccdd']);
      assert.equal(ov10.featureOverrides['1,0:f0:aabbccdd'].status, 'CLEARED');
      assert.equal(ov10.persistentMarkers.mk_depot.localX, 640);
      assert.equal(ov10.persistentMarkers.mk_depot.metadata?.tier, 2);
      assert.equal(ov10.customAttributes.sectorClaimed, true);

      // Clearing a chunk overlay removes it from `world_chunks` on next save
      const room2 = await OfflineFrontierRoom.openExisting(room.worldId, {
        persistence: service2,
        autoSaveDebounceMs: 5000,
      });
      assert.equal(room2.clearChunkOverlay(-3, 4), true);
      await room2.flushAndClose();

      const rawAfterClear = await readAllStoreRecords(idb, dbName, FRONTIER_OFFLINE_STORES.WORLD_CHUNKS);
      assert.equal(rawAfterClear.length, 1);
      service2.close();
    },
  },
  {
    id: 'OFF-T07',
    name: 'Save 2 independent worlds without cross-contamination of seed, resources, structures, or chunks',
    run: async () => {
      const idb = new IDBFactory();
      const dbName = 'frontier_test_t07';
      const service1 = new FrontierOfflinePersistence({ indexedDBFactory: idb, dbName });

      const room1 = await OfflineFrontierRoom.createNew(
        { name: 'Mundo Uno', seed: 'WORLD-ONE-SEED', preset: 'COMPACT' },
        { persistence: service1, autoSaveDebounceMs: 5000 }
      );
      room1.addResources({ alloy: 1000 });
      room1.buildStructure({
        structureId: 'st_w1',
        kind: 'EXTRACTOR',
        name: 'Extractor W1',
        cx: 0,
        cy: 0,
        localX: 200,
        localY: 200,
      });
      room1.modifyChunkOverlay(0, 0, { setAttributes: { ownerWorld: 'W1' } });
      await room1.flushAndClose();

      const room2 = await OfflineFrontierRoom.createNew(
        { name: 'Mundo Dos', seed: 'WORLD-TWO-SEED', preset: 'VAST' },
        { persistence: service1, autoSaveDebounceMs: 5000 }
      );
      room2.addResources({ crystal: 500 });
      room2.buildStructure({
        structureId: 'st_w2',
        kind: 'TURRET',
        name: 'Torreta W2',
        cx: 5,
        cy: -5,
        localX: 900,
        localY: 900,
      });
      room2.modifyChunkOverlay(0, 0, { setAttributes: { ownerWorld: 'W2' } });
      room2.modifyChunkOverlay(5, -5, { setAttributes: { outpost: 'W2-DEEP' } });
      await room2.flushAndClose();
      service1.close();

      // Reload both from fresh service instance
      const service2 = new FrontierOfflinePersistence({ indexedDBFactory: idb, dbName });
      const w1 = await service2.loadWorld(room1.worldId);
      const w2 = await service2.loadWorld(room2.worldId);

      assert.notEqual(w1.world.worldId, w2.world.worldId);
      assert.equal(w1.world.seed, 'WORLD-ONE-SEED');
      assert.equal(w2.world.seed, 'WORLD-TWO-SEED');
      assert.equal(w1.world.resources.alloy, 1250);
      assert.equal(w2.world.resources.alloy, 250);
      assert.equal(w1.world.resources.crystal, 40);
      assert.equal(w2.world.resources.crystal, 540);
      assert.deepEqual(Object.keys(w1.world.structures), ['st_w1']);
      assert.deepEqual(Object.keys(w2.world.structures), ['st_w2']);
      assert.deepEqual(Object.keys(w1.modifiedChunks), ['0,0']);
      assert.deepEqual(Object.keys(w2.modifiedChunks).sort(), ['0,0', '5,-5']);
      assert.equal(w1.modifiedChunks['0,0'].customAttributes.ownerWorld, 'W1');
      assert.equal(w2.modifiedChunks['0,0'].customAttributes.ownerWorld, 'W2');
      service2.close();
    },
  },
  {
    id: 'OFF-T08',
    name: 'Delete world 1 (and all its chunk overlays) without affecting world 2',
    run: async () => {
      const idb = new IDBFactory();
      const dbName = 'frontier_test_t08';
      const service = new FrontierOfflinePersistence({ indexedDBFactory: idb, dbName });

      const r1 = await OfflineFrontierRoom.createNew(
        { name: 'Para Borrar', seed: 'DEL-1' },
        { persistence: service, autoSaveDebounceMs: 5000 }
      );
      r1.modifyChunkOverlay(0, 0, { setAttributes: { tag: 'delete-me-1' } });
      r1.modifyChunkOverlay(1, 1, { setAttributes: { tag: 'delete-me-2' } });
      await r1.flushAndClose();

      const r2 = await OfflineFrontierRoom.createNew(
        { name: 'Sobreviviente', seed: 'KEEP-2' },
        { persistence: service, autoSaveDebounceMs: 5000 }
      );
      r2.addResources({ minerals: 777 });
      r2.modifyChunkOverlay(0, 0, { setAttributes: { tag: 'keep-me' } });
      await r2.flushAndClose();

      const deleted = await service.deleteWorld(r1.worldId);
      assert.equal(deleted, true);

      // World 1 must not exist anymore
      await assert.rejects(
        () => service.loadWorld(r1.worldId),
        (err: unknown) =>
          err instanceof FrontierOfflinePersistenceError && err.code === 'WORLD_NOT_FOUND'
      );

      // Raw `world_chunks` must contain ONLY World 2's chunk
      const rawChunks = (await readAllStoreRecords(
        idb,
        dbName,
        FRONTIER_OFFLINE_STORES.WORLD_CHUNKS
      )) as Array<{ worldId: string; chunkKey: string }>;
      assert.equal(rawChunks.length, 1);
      assert.equal(rawChunks[0].worldId, r2.worldId);

      // World 2 completely intact
      const w2 = await service.loadWorld(r2.worldId);
      assert.equal(w2.world.name, 'Sobreviviente');
      assert.equal(w2.world.resources.minerals, 957);
      assert.equal(w2.modifiedChunks['0,0'].customAttributes.tag, 'keep-me');

      const list = await service.listWorlds();
      assert.equal(list.worlds.length, 1);
      assert.equal(list.worlds[0].worldId, r2.worldId);
      service.close();
    },
  },
  {
    id: 'OFF-T09',
    name: 'Reject and isolate corrupt world & chunk data without losing healthy worlds',
    run: async () => {
      const idb = new IDBFactory();
      const dbName = 'frontier_test_t09';
      const service = new FrontierOfflinePersistence({ indexedDBFactory: idb, dbName });

      const healthy = await service.createWorld({ name: 'Mundo Sano', seed: 'HEALTHY-1' });
      const withCorruptChunk = await service.createWorld({ name: 'Chunk Corrupto', seed: 'BADCHUNK-2' });

      // Inject a corrupt world record directly into IndexedDB `worlds` store
      await rawPutInStore(idb, dbName, FRONTIER_OFFLINE_STORES.WORLDS, {
        worldId: 'frw_corrupt_record',
        name: 'Corrupto',
        seed: 'TAMPERED',
        seedHashHex: '0000000000000000_invalid_hash',
        preset: 'INVALID_PRESET',
        worldRevision: -5,
      });

      // Inject a corrupt chunk overlay for `withCorruptChunk`
      await rawPutInStore(idb, dbName, FRONTIER_OFFLINE_STORES.WORLD_CHUNKS, {
        worldId: withCorruptChunk.world.worldId,
        chunkKey: '0,0',
        overlay: {
          chunkKey: '999,999', // Mismatch!
          cx: 999,
          cy: 999,
          overlayVersion: -1,
        },
      });

      // listWorlds MUST isolate the corrupt world without breaking healthy ones
      const listed = await service.listWorlds();
      assert.equal(listed.corruptWorlds.length, 1);
      assert.equal(listed.corruptWorlds[0].worldId, 'frw_corrupt_record');
      assert.equal(listed.worlds.length, 2);

      // Loading corrupt world fails with WORLD_CORRUPT
      await assert.rejects(
        () => service.loadWorld('frw_corrupt_record'),
        (err: unknown) =>
          err instanceof FrontierOfflinePersistenceError && err.code === 'WORLD_CORRUPT'
      );

      // Loading world with corrupt chunk fails with CHUNK_CORRUPT
      await assert.rejects(
        () => service.loadWorld(withCorruptChunk.world.worldId),
        (err: unknown) =>
          err instanceof FrontierOfflinePersistenceError && err.code === 'CHUNK_CORRUPT'
      );

      // Healthy world still loads cleanly!
      const loadedHealthy = await service.loadWorld(healthy.world.worldId);
      assert.equal(loadedHealthy.world.name, 'Mundo Sano');

      // Deleting the corrupt world works safely
      await service.deleteWorld('frw_corrupt_record');
      const listedAfterPurge = await service.listWorlds();
      assert.equal(listedAfterPurge.corruptWorlds.length, 0);
      assert.equal(listedAfterPurge.worlds.length, 2);
      service.close();
    },
  },
  {
    id: 'OFF-T10',
    name: 'Handle IndexedDB write failures cleanly, retain pending dirty state, and succeed on retry',
    run: async () => {
      const idb = new IDBFactory();
      const dbName = 'frontier_test_t10';

      let shouldFailSave = false;
      class FaultInjectablePersistence extends FrontierOfflinePersistence {
        public override async saveWorld(...args: Parameters<FrontierOfflinePersistence['saveWorld']>) {
          if (shouldFailSave) {
            throw new FrontierOfflinePersistenceError(
              'IDB_QUOTA_EXCEEDED',
              'Simulated QuotaExceededError',
              'Espacio de almacenamiento local insuficiente.',
              true
            );
          }
          return super.saveWorld(...args);
        }
      }

      const service = new FaultInjectablePersistence({ indexedDBFactory: idb, dbName });
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Prueba Fallo Escritura', seed: 'RETRY-9' },
        { persistence: service, autoSaveDebounceMs: 5000 }
      );

      // Mutate and trigger a failing write
      shouldFailSave = true;
      room.addResources({ alloy: 300 });
      room.modifyChunkOverlay(0, 1, { setAttributes: { retryMarker: 'pending' } });

      await assert.rejects(
        () => room.saveNow(),
        (err: unknown) =>
          err instanceof FrontierOfflinePersistenceError && err.code === 'IDB_QUOTA_EXCEEDED'
      );

      // CRITICAL: room MUST NOT mark saved on failure; dirty state & dirty chunks retained
      const failedSnap = room.getSnapshot();
      assert.equal(failedSnap.isDirty, true);
      assert.equal(failedSnap.saveStatus, 'ERROR');
      assert.equal(failedSnap.lastSavedRevision, 1);
      assert.equal(failedSnap.pendingDirtyChunkCount, 1);
      assert.ok(failedSnap.lastErrorMessage && failedSnap.lastErrorMessage.length > 0);

      // Verify IndexedDB still has only revision 1 (no partial write)
      const persistedBeforeRetry = await service.loadWorld(room.worldId);
      assert.equal(persistedBeforeRetry.world.worldRevision, 1);
      assert.deepEqual(persistedBeforeRetry.modifiedChunks, {});

      // Now recover storage and retry save!
      shouldFailSave = false;
      const retryResult = await room.saveNow();
      assert.ok(retryResult !== null);
      assert.equal(retryResult.savedRevision, 3);

      const recoveredSnap = room.getSnapshot();
      assert.equal(recoveredSnap.isDirty, false);
      assert.equal(recoveredSnap.saveStatus, 'SAVED');
      assert.equal(recoveredSnap.lastErrorMessage, null);
      assert.equal(recoveredSnap.pendingDirtyChunkCount, 0);

      const persistedAfterRetry = await service.loadWorld(room.worldId);
      assert.equal(persistedAfterRetry.world.worldRevision, 3);
      assert.equal(persistedAfterRetry.world.resources.alloy, 550);
      assert.equal(persistedAfterRetry.modifiedChunks['0,1'].customAttributes.retryMarker, 'pending');
      service.close();
    },
  },
  {
    id: 'OFF-T11',
    name: 'Prevent older/stale write from overwriting a newer worldRevision inside IndexedDB transaction',
    run: async () => {
      const idb = new IDBFactory();
      const dbName = 'frontier_test_t11';
      const service = new FrontierOfflinePersistence({ indexedDBFactory: idb, dbName });

      const base = await service.createWorld({ name: 'CAS Guard World', seed: 'REV-GUARD' });

      // Writer A saves revision 5
      const newer = cloneOfflineWorldBundle(base);
      newer.world.worldRevision = 5;
      newer.world.resources.alloy = 5000;
      const bounds = getOfflineWorldBounds(newer.world.preset);
      newer.modifiedChunks['0,0'] = applyOfflineChunkOverlayDelta({
        existing: null,
        cx: 0,
        cy: 0,
        bounds,
        delta: { setAttributes: { versionTag: 'v5-winner' } },
        timestampMs: Date.now(),
        worldRevision: 5,
      });
      await service.saveWorld(newer);

      // Stale Writer B tries to write revision 3 (older than stored 5)
      const staleOlder = cloneOfflineWorldBundle(base);
      staleOlder.world.worldRevision = 3;
      staleOlder.world.resources.alloy = 111;
      staleOlder.modifiedChunks['0,0'] = applyOfflineChunkOverlayDelta({
        existing: null,
        cx: 0,
        cy: 0,
        bounds,
        delta: { setAttributes: { versionTag: 'v3-stale' } },
        timestampMs: Date.now(),
        worldRevision: 3,
      });

      await assert.rejects(
        () => service.saveWorld(staleOlder),
        (err: unknown) =>
          err instanceof StaleWorldRevisionError &&
          err.code === 'STALE_WORLD_REVISION' &&
          err.storedRevision === 5 &&
          err.attemptedRevision === 3
      );

      // Stale Writer C tries to write equal revision 5
      const staleEqual = cloneOfflineWorldBundle(base);
      staleEqual.world.worldRevision = 5;
      staleEqual.world.resources.alloy = 222;
      await assert.rejects(
        () => service.saveWorld(staleEqual),
        (err: unknown) => err instanceof StaleWorldRevisionError && err.storedRevision === 5
      );

      // Stale Writer D tries revision 6 with wrong expectedPreviousRevision=4
      const staleExpected = cloneOfflineWorldBundle(base);
      staleExpected.world.worldRevision = 6;
      staleExpected.world.resources.alloy = 333;
      await assert.rejects(
        () => service.saveWorld(staleExpected, { expectedPreviousRevision: 4 }),
        (err: unknown) => err instanceof StaleWorldRevisionError && err.storedRevision === 5
      );

      // Confirm revision 5 winner and its chunk overlay were NEVER overwritten
      const finalDoc = await service.loadWorld(base.world.worldId);
      assert.equal(finalDoc.world.worldRevision, 5);
      assert.equal(finalDoc.world.resources.alloy, 5000);
      assert.equal(finalDoc.modifiedChunks['0,0'].customAttributes.versionTag, 'v5-winner');
      service.close();
    },
  },
  {
    id: 'OFF-T12',
    name: 'Real IndexedDB schema migration v1 -> v2 preserves world data, normalizes chunks, isolates corrupt v1 records',
    run: async () => {
      const idb = new IDBFactory();
      const dbName = 'frontier_test_t12_migration';

      // Step 1: Manually create a real legacy v1 IndexedDB database (only `worlds` store, embedded modifiedChunks)
      await new Promise<void>((resolve, reject) => {
        const req = idb.open(dbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          db.createObjectStore('worlds', { keyPath: 'worldId' });
        };
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['worlds'], 'readwrite');
          const store = tx.objectStore('worlds');

          // Legacy v1 healthy world (missing seedHashHex, schemaVersion=1, missing coreShield/playerState, embedded modifiedChunks)
          store.put({
            worldId: 'frw_legacy_v1_ok',
            name: 'Colonia Legado V1',
            seed: 'LEGACY-SEED-V1',
            preset: 'COMPACT',
            schemaVersion: 1,
            worldRevision: 4,
            createdAtMs: 1700000000000,
            updatedAtMs: 1700000100000,
            colony: {
              colonyName: 'Núcleo Antiguo',
              corePosition: { x: 0, y: 0 },
              coreChunkKey: '0,0',
              coreHp: 850,
              coreMaxHp: 1000,
              coreLevel: 2,
              powerCapacity: 120,
              powerUsed: 40,
              status: 'OPERATIONAL',
            },
            resources: {
              alloy: 640,
              energy: 310,
              crystal: 95,
              minerals: 500,
              biomass: 80,
            },
            structures: {
              st_v1: {
                structureId: 'st_v1',
                kind: 'EXTRACTOR',
                name: 'Extractor Legado',
                chunkKey: '1,0',
                cx: 1,
                cy: 0,
                localX: 500,
                localY: 500,
                hp: 250,
                maxHp: 250,
                level: 1,
                builtAtMs: 1700000050000,
                updatedAtMs: 1700000050000,
              },
            },
            discoveredChunkKeys: ['0,0', '1,0'],
            modifiedChunks: {
              '1,0': {
                chunkKey: '1,0',
                cx: 1,
                cy: 0,
                overlayVersion: 2,
                lastModifiedAtMs: 1700000090000,
                lastModifiedWorldRevision: 4,
                removedFeatureIds: [],
                featureOverrides: {},
                persistentMarkers: {
                  v1_beacon: {
                    markerId: 'v1_beacon',
                    kind: 'LEGACY_BEACON',
                    localX: 300,
                    localY: 700,
                    updatedAtMs: 1700000090000,
                  },
                },
                customAttributes: { migratedFromV1: true },
              },
            },
          });

          // Legacy corrupt v1 record (must not abort migration of healthy world!)
          store.put({
            worldId: 'frw_legacy_v1_corrupt',
            seed: '',
            preset: 'BROKEN',
          });

          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        };
      });

      // Step 2: Open with FrontierOfflinePersistence (v2) — triggers real `onupgradeneeded` v1 -> v2
      const service = new FrontierOfflinePersistence({ indexedDBFactory: idb, dbName });
      const schema = await service.getSchemaInfo();
      assert.equal(schema.dbVersion, 2);
      assert.deepEqual(schema.objectStores, ['meta', 'world_chunks', 'worlds']);
      assert.equal(schema.metaRecord?.upgradedFromVersion, 1);

      // Verify healthy v1 world migrated completely without data loss
      const migrated = await service.loadWorld('frw_legacy_v1_ok');
      assert.equal(migrated.world.schemaVersion, 2);
      assert.equal(migrated.world.seed, 'LEGACY-SEED-V1');
      assert.equal(
        migrated.world.seedHashHex,
        deriveServerSeedMaterial('LEGACY-SEED-V1').seedHashHex
      );
      assert.equal(migrated.world.resources.alloy, 640);
      assert.equal(migrated.world.structures.st_v1.name, 'Extractor Legado');
      assert.equal(migrated.world.colony.coreShield, 400);
      assert.equal(migrated.world.playerState.currentChunkKey, '0,0');
      assert.equal(migrated.world.modifiedChunkCount, 1);
      assert.equal(migrated.modifiedChunks['1,0'].persistentMarkers.v1_beacon.kind, 'LEGACY_BEACON');
      assert.equal(migrated.modifiedChunks['1,0'].customAttributes.migratedFromV1, true);

      // Verify normalized `world_chunks` store holds the extracted chunk
      const rawChunks = await readAllStoreRecords(idb, dbName, FRONTIER_OFFLINE_STORES.WORLD_CHUNKS);
      assert.equal(rawChunks.length, 1);

      // Verify corrupt v1 record was isolated cleanly
      const list = await service.listWorlds();
      assert.equal(list.worlds.length, 1);
      assert.equal(list.corruptWorlds.length, 1);
      assert.equal(list.corruptWorlds[0].worldId, 'frw_legacy_v1_corrupt');
      service.close();
    },
  },
  {
    id: 'OFF-T13',
    name: 'Debounced auto-save coalesces rapid mutations and serializes concurrent saves cleanly',
    run: async () => {
      const idb = new IDBFactory();
      const dbName = 'frontier_test_t13';

      let saveCallCount = 0;
      class CountingPersistence extends FrontierOfflinePersistence {
        public override async saveWorld(...args: Parameters<FrontierOfflinePersistence['saveWorld']>) {
          saveCallCount += 1;
          // Artificial micro-delay to exercise in-flight single-flight queueing
          await sleep(15);
          return super.saveWorld(...args);
        }
      }

      const service = new CountingPersistence({ indexedDBFactory: idb, dbName });
      const room = await OfflineFrontierRoom.createNew(
        { name: 'AutoSave World', seed: 'DEBOUNCE-1' },
        { persistence: service, autoSaveDebounceMs: 60 }
      );

      // Perform 10 rapid mutations within a single frame -> should coalesce into 1 debounced save!
      for (let i = 0; i < 10; i++) {
        room.addResources({ alloy: 10 });
      }
      assert.equal(saveCallCount, 0, 'Must NOT save synchronously on every mutation/frame');

      await sleep(140);
      assert.equal(saveCallCount, 1, 'Rapid mutations must coalesce into 1 debounced write');
      assert.equal(room.getSnapshot().isDirty, false);
      assert.equal(room.getSnapshot().world.resources.alloy, 350);

      // Concurrent save + mutation while save is in flight -> serialized follow-up without conflict!
      room.addResources({ crystal: 5 });
      const p1 = room.saveNow();
      room.addResources({ crystal: 15 });
      const p2 = room.saveNow();
      await Promise.all([p1, p2]);

      assert.equal(room.getSnapshot().isDirty, false);
      const reloaded = await service.loadWorld(room.worldId);
      assert.equal(reloaded.world.resources.crystal, 60);
      await room.flushAndClose();
      service.close();
    },
  },
  {
    id: 'OFF-T14',
    name: 'Graceful sanitized error when IndexedDB is unavailable',
    run: async () => {
      const unavailable = new FrontierOfflinePersistence({
        indexedDBFactory: null,
        dbName: 'frontier_test_unavailable',
      });
      assert.equal(unavailable.isAvailable(), false);
      await assert.rejects(
        () => unavailable.listWorlds(),
        (err: unknown) =>
          err instanceof FrontierOfflinePersistenceError &&
          err.code === 'IDB_UNAVAILABLE' &&
          err.userMessage.includes('IndexedDB')
      );
    },
  },
];

async function main(): Promise<void> {
  console.log('\n=== GEOMETRIC ARENA: FRONTIER — ETAPA 1 OFFLINE INDEXEDDB PERSISTENCE SUITE ===\n');
  let passed = 0;
  let failed = 0;

  for (const t of tests) {
    try {
      await t.run();
      passed += 1;
      console.log(`  [PASS] ${t.id} — ${t.name}`);
    } catch (err) {
      failed += 1;
      console.error(`  [FAIL] ${t.id} — ${t.name}`);
      console.error('        ', err);
    }
  }

  console.log(`\nOffline Persistence Suite Summary: ${passed}/${tests.length} PASSED, ${failed} FAILED\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

void main();
