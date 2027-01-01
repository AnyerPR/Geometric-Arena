/**
 * GEOMETRIC ARENA: FRONTIER — Etapa 3: Pruebas Automatizadas de Construcción Modular Offline
 *
 * Valida con IndexedDB real (`fake-indexeddb`) + `FrontierOfflinePersistence` + `OfflineFrontierRoom`:
 *  BLD-T01: Construcción válida en las 4 categorías (Plataformas, Estructuras, Instalaciones, Defensa)
 *  BLD-T02: Coste correcto (deducción atómica exacta y registro `costPaid`, sin valores negativos)
 *  BLD-T03: Recursos insuficientes (rechazo INSUFFICIENT_RESOURCES sin consumir ni mutar estado)
 *  BLD-T04: Posición inválida (fuera de rango, fuera de límites, Núcleo de colonia, asteroide, Núcleo duplicado)
 *  BLD-T05: Solapamiento por capas (plataforma + módulo encima permitido; misma capa rechazada)
 *  BLD-T06: Rotación de módulos (0/90/180/270°, normalización 450->90°, no rotables forzados a 0°)
 *  BLD-T07: Prevención de duplicados por doble clic (`placementRequestId` -> DUPLICATE_REQUEST)
 *  BLD-T08: Cancelación sin consumir recursos (preview/rotación sin confirmar = 0 gasto y 0 escrituras)
 *  BLD-T09: Persistencia de estructuras (autoguardado debounced real, cero guardados por frame de vuelo)
 *  BLD-T10: Recuperación tras reconstruir servicio y sesión (estructuras, posiciones, rotaciones, estados y energía)
 *  BLD-T11: Construcción en dos mundos independientes sin contaminación cruzada
 *  BLD-T12: Protección contra revisiones antiguas (`StaleWorldRevisionError` preserva la construcción reciente)
 */

import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import {
  FRONTIER_BUILD_BLUEPRINT_BY_ID,
  FRONTIER_BUILD_CATALOG,
  FRONTIER_BUILD_CONFIG,
  FrontierOfflinePersistence,
  OfflineFrontierRoom,
  StaleWorldRevisionError,
  buildGridToWorldCenter,
  cloneOfflineWorldBundle,
  type FrontierModularBlueprintId,
} from '../src/frontier';

type TestCase = {
  id: string;
  name: string;
  run: () => Promise<void>;
};

function createTestPersistence(idb?: InstanceType<typeof IDBFactory>) {
  const factory = idb ?? new IDBFactory();
  const dbName = 'geometric_arena_frontier_offline_stage3_test';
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
 * Deterministic helper: finds `count` distinct valid grid cells within ship build range
 * for a given blueprint (so tests never flake regardless of seed asteroid placement).
 */
function findValidBuildCells(
  room: OfflineFrontierRoom,
  blueprintId: FrontierModularBlueprintId,
  count: number = 1,
  excludeKeys: Set<string> = new Set()
): Array<{ gridX: number; gridY: number; worldX: number; worldY: number }> {
  const snap = room.getSnapshot();
  const baseGridX = Math.round(snap.world.playerState.x / FRONTIER_BUILD_CONFIG.GRID_CELL_PX);
  const baseGridY = Math.round(snap.world.playerState.y / FRONTIER_BUILD_CONFIG.GRID_CELL_PX);
  const found: Array<{ gridX: number; gridY: number; worldX: number; worldY: number }> = [];

  for (let radius = 1; radius <= 5 && found.length < count; radius++) {
    for (let dy = -radius; dy <= radius && found.length < count; dy++) {
      for (let dx = -radius; dx <= radius && found.length < count; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const gx = baseGridX + dx;
        const gy = baseGridY + dy;
        const key = `${gx},${gy}`;
        if (excludeKeys.has(key)) continue;
        const pos = buildGridToWorldCenter(gx, gy);
        const preview = room.previewModularPlacement({
          blueprintId,
          worldX: pos.worldX,
          worldY: pos.worldY,
          rotationDeg: 0,
        });
        if (preview.valid) {
          found.push({ gridX: gx, gridY: gy, worldX: pos.worldX, worldY: pos.worldY });
          excludeKeys.add(key);
        }
      }
    }
  }

  assert.ok(
    found.length >= count,
    `Expected at least ${count} valid build cells for ${blueprintId}, found ${found.length}`
  );
  return found;
}

const tests: TestCase[] = [
  {
    id: 'BLD-T01',
    name: 'Construcción válida en las 4 categorías (Plataformas, Estructuras, Instalaciones y Defensa)',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Colonia Alfa', seed: 'BUILD-T01', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 80 }
      );

      // Verify catalog exposes all 10 blueprints across the 4 categories
      assert.equal(FRONTIER_BUILD_CATALOG.length, 10);

      // Grant sufficient mined resources to build one module of every buildable blueprint
      room.addResources({ minerals: 500, alloy: 500, crystal: 150 });
      const initialPowerCap = room.getSnapshot().world.colony.powerCapacity;
      const initialPowerUsed = room.getSnapshot().world.colony.powerUsed;

      const buildableIds: FrontierModularBlueprintId[] = [
        'MODULAR_FLOOR',
        'REINFORCED_PLATFORM',
        'WALL_SEGMENT',
        'GATE_DOOR',
        'MODULAR_CORNER',
        'GENERATOR',
        'STORAGE_DEPOT',
        'WORKSTATION',
        'TURRET',
      ];

      const cells = findValidBuildCells(room, 'TURRET', buildableIds.length);
      let expectedPowerCapDelta = 0;
      let expectedPowerUsedDelta = 0;

      // Anchor edge/corner structures (WALL_SEGMENT, GATE_DOOR, MODULAR_CORNER) onto constructed platform cells
      for (let i = 0; i < buildableIds.length; i++) {
        const bpId = buildableIds[i];
        const bp = FRONTIER_BUILD_BLUEPRINT_BY_ID[bpId];
        const isBorderAnchor = bp.placementMode === 'EDGE' || bp.placementMode === 'CORNER';
        const anchorCell =
          bpId === 'WALL_SEGMENT'
            ? cells[0]
            : bpId === 'GATE_DOOR'
              ? cells[1]
              : bpId === 'MODULAR_CORNER'
                ? cells[0]
                : cells[i];

        const res = room.placeModularStructure({
          blueprintId: bpId,
          worldX: anchorCell.worldX,
          worldY: anchorCell.worldY,
          rotationDeg: bp.rotatable ? 90 : 0,
          preferManualRotation: isBorderAnchor,
          placementRequestId: `req-t01-${bpId}`,
        });

        assert.equal(res.accepted, true, `Failed placing ${bpId}: ${res.message}`);
        assert.ok(res.structure !== null);
        assert.ok(res.structure.structureId.startsWith(`mod_${bpId.toLowerCase()}_`));
        assert.equal(res.structure.kind, bp.kind);
        assert.equal(res.structure.name, bp.name);
        assert.equal(res.structure.category, bp.category);
        assert.equal(res.structure.layer, bp.layer);
        assert.equal(res.structure.gridX, anchorCell.gridX);
        assert.equal(res.structure.gridY, anchorCell.gridY);
        assert.equal(res.structure.worldX, res.preview.worldX);
        assert.equal(res.structure.worldY, res.preview.worldY);
        assert.deepEqual(res.structure.footprintCells, bp.footprintCells);
        assert.equal(res.structure.buildState, bp.defaultBuildState);
        assert.equal(res.structure.linkedCoreId, bp.linksToColonyCore ? 'colony_core' : null);

        expectedPowerCapDelta += bp.powerCapacityDelta;
        expectedPowerUsedDelta += bp.powerUsedDelta;
      }

      const snap = room.getSnapshot();
      assert.equal(Object.keys(snap.world.structures).length, buildableIds.length);
      assert.equal(snap.world.colony.powerCapacity, initialPowerCap + expectedPowerCapDelta);
      assert.equal(snap.world.colony.powerUsed, initialPowerUsed + expectedPowerUsedDelta);

      await room.flushAndClose();
    },
  },

  {
    id: 'BLD-T02',
    name: 'Coste correcto: deducción atómica exacta y registro de costPaid sin negativos',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Economía Exacta', seed: 'BUILD-T02', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 80 }
      );

      room.addResources({ minerals: 100, alloy: 100, crystal: 40 });
      const before = { ...room.getSnapshot().world.resources };
      const bp = FRONTIER_BUILD_BLUEPRINT_BY_ID.WORKSTATION;
      const [cell] = findValidBuildCells(room, 'WORKSTATION', 1);

      const res = room.placeModularStructure({
        blueprintId: 'WORKSTATION',
        worldX: cell.worldX,
        worldY: cell.worldY,
      });

      assert.equal(res.accepted, true);
      assert.ok(res.structure);
      assert.deepEqual(res.structure.costPaid, bp.cost);

      const after = room.getSnapshot().world.resources;
      assert.equal(after.alloy, before.alloy - (bp.cost.alloy ?? 0));
      assert.equal(after.minerals, before.minerals - (bp.cost.minerals ?? 0));
      assert.equal(after.crystal, before.crystal - (bp.cost.crystal ?? 0));
      assert.equal(after.energy, before.energy);
      assert.equal(after.biomass, before.biomass);
      assert.ok(after.alloy >= 0 && after.minerals >= 0 && after.crystal >= 0);

      await room.flushAndClose();
    },
  },

  {
    id: 'BLD-T03',
    name: 'Recursos insuficientes: rechaza sin consumir materiales ni crear estructuras',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Escasez', seed: 'BUILD-T03', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 80 }
      );

      // Drain starting resources down to insufficient levels for GENERATOR / TURRET
      const startRes = room.getSnapshot().world.resources;
      room.addResources({
        alloy: -startRes.alloy + 5,
        minerals: -startRes.minerals + 4,
        crystal: -startRes.crystal,
      });
      await room.saveNow();

      const beforeSnap = room.getSnapshot();
      assert.equal(beforeSnap.isDirty, false);
      assert.equal(beforeSnap.world.resources.alloy, 5);
      assert.equal(beforeSnap.world.resources.minerals, 4);
      assert.equal(beforeSnap.world.resources.crystal, 0);

      // Pick a clear non-core, non-asteroid cell near ship using a cheap check (scan manually)
      let clearCell: { worldX: number; worldY: number } | null = null;
      for (let gx = 2; gx <= 5 && !clearCell; gx++) {
        const pos = buildGridToWorldCenter(gx, 0);
        const pv = room.previewModularPlacement({
          blueprintId: 'GENERATOR',
          worldX: pos.worldX,
          worldY: pos.worldY,
        });
        if (pv.reason === 'INSUFFICIENT_RESOURCES') {
          clearCell = pos;
        }
      }
      assert.ok(clearCell !== null, 'Expected a clear cell failing solely on INSUFFICIENT_RESOURCES');

      const attemptGen = room.placeModularStructure({
        blueprintId: 'GENERATOR',
        worldX: clearCell.worldX,
        worldY: clearCell.worldY,
      });
      assert.equal(attemptGen.accepted, false);
      assert.equal(attemptGen.reason, 'INSUFFICIENT_RESOURCES');
      assert.equal(attemptGen.structure, null);
      assert.equal(attemptGen.preview.affordable, false);

      const attemptTurret = room.placeModularStructure({
        blueprintId: 'TURRET',
        worldX: clearCell.worldX,
        worldY: clearCell.worldY,
      });
      assert.equal(attemptTurret.accepted, false);
      assert.equal(attemptTurret.reason, 'INSUFFICIENT_RESOURCES');

      const afterSnap = room.getSnapshot();
      assert.deepEqual(afterSnap.world.resources, beforeSnap.world.resources);
      assert.equal(Object.keys(afterSnap.world.structures).length, 0);
      assert.equal(afterSnap.world.worldRevision, beforeSnap.world.worldRevision);
      assert.equal(afterSnap.isDirty, false);

      await room.flushAndClose();
    },
  },

  {
    id: 'BLD-T04',
    name: 'Posición inválida: rango, límites del mundo, Núcleo de colonia, asteroide y Núcleo duplicado',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Validación Espacial', seed: 'BUILD-T04', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 80 }
      );
      room.addResources({ minerals: 500, alloy: 500, crystal: 200 });
      await room.saveNow();

      const beforeRes = { ...room.getSnapshot().world.resources };
      const bounds = room.getBounds();

      // 1. Duplicate unique Colony Core rejected
      const dupCore = room.placeModularStructure({
        blueprintId: 'COLONY_CORE',
        worldX: 160,
        worldY: 0,
      });
      assert.equal(dupCore.accepted, false);
      assert.equal(dupCore.reason, 'UNIQUE_CORE_EXISTS');

      // 2. Overlapping Colony Core exclusion zone at (0,0)
      const onCore = room.placeModularStructure({
        blueprintId: 'MODULAR_FLOOR',
        worldX: 0,
        worldY: 0,
      });
      assert.equal(onCore.accepted, false);
      assert.equal(onCore.reason, 'OVERLAPS_COLONY_CORE');

      // 3. Out of ship build range (> 420px from ship at (0,0))
      const outOfRange = room.placeModularStructure({
        blueprintId: 'MODULAR_FLOOR',
        worldX: 800,
        worldY: 0,
      });
      assert.equal(outOfRange.accepted, false);
      assert.equal(outOfRange.reason, 'OUT_OF_BUILD_RANGE');

      // 4. Out of world bounds
      const outOfBounds = room.placeModularStructure({
        blueprintId: 'MODULAR_FLOOR',
        worldX: bounds.halfExtentPx + 400,
        worldY: 0,
      });
      assert.equal(outOfBounds.accepted, false);
      assert.equal(outOfBounds.reason, 'OUT_OF_WORLD_BOUNDS');

      // 5. Overlapping a deterministic asteroid in chunk (0,0)
      const asteroid = room.getComposedChunk(0, 0).asteroids[0];
      assert.ok(asteroid, 'Expected asteroid in origin chunk');
      room.syncShipPosition(asteroid.globalX - 120, asteroid.globalY);
      const onAsteroid = room.placeModularStructure({
        blueprintId: 'MODULAR_FLOOR',
        worldX: asteroid.globalX,
        worldY: asteroid.globalY,
      });
      assert.equal(onAsteroid.accepted, false);
      assert.equal(onAsteroid.reason, 'OVERLAPS_ASTEROID');

      // Verify zero resources spent & zero structures placed
      const afterSnap = room.getSnapshot();
      assert.deepEqual(afterSnap.world.resources, beforeRes);
      assert.equal(Object.keys(afterSnap.world.structures).length, 0);

      await room.flushAndClose();
    },
  },

  {
    id: 'BLD-T05',
    name: 'Solapamiento por capas: plataforma + módulo encima permitido; misma capa bloqueada',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Capas Modulares', seed: 'BUILD-T05', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 80 }
      );
      room.addResources({ minerals: 400, alloy: 400, crystal: 100 });

      const [cell] = findValidBuildCells(room, 'MODULAR_FLOOR', 1);

      // 1. Place platform on cell
      const floorRes = room.placeModularStructure({
        blueprintId: 'MODULAR_FLOOR',
        worldX: cell.worldX,
        worldY: cell.worldY,
      });
      assert.equal(floorRes.accepted, true);

      // 2. Reject a second platform on the same cell
      const secondPlatform = room.placeModularStructure({
        blueprintId: 'REINFORCED_PLATFORM',
        worldX: cell.worldX,
        worldY: cell.worldY,
      });
      assert.equal(secondPlatform.accepted, false);
      assert.equal(secondPlatform.reason, 'OVERLAPS_STRUCTURE');

      // 3. ALLOW placing a non-platform module (GENERATOR) on top of the platform
      const genOnFloor = room.placeModularStructure({
        blueprintId: 'GENERATOR',
        worldX: cell.worldX,
        worldY: cell.worldY,
        rotationDeg: 180,
      });
      assert.equal(genOnFloor.accepted, true);
      assert.equal(genOnFloor.structure?.gridX, cell.gridX);
      assert.equal(genOnFloor.structure?.gridY, cell.gridY);

      // 4. Reject placing a TURRET (non-platform) on top of the occupied cell
      const turretOverlap = room.placeModularStructure({
        blueprintId: 'TURRET',
        worldX: cell.worldX,
        worldY: cell.worldY,
      });
      assert.equal(turretOverlap.accepted, false);
      assert.equal(turretOverlap.reason, 'OVERLAPS_STRUCTURE');

      assert.equal(Object.keys(room.getSnapshot().world.structures).length, 2);
      await room.flushAndClose();
    },
  },

  {
    id: 'BLD-T06',
    name: 'Rotación: ángulos 0/90/180/270°, normalización 450°->90° y módulos no rotables en 0°',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Orientación Precisa', seed: 'BUILD-T06', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 80 }
      );
      room.addResources({ minerals: 500, alloy: 500, crystal: 150 });

      const cells = findValidBuildCells(room, 'MODULAR_FLOOR', 6);

      // Build supporting platforms on cells[0..2] and cells[5] so edge/corner modules anchor cleanly
      for (const idx of [0, 1, 2, 5]) {
        const pf = room.placeModularStructure({
          blueprintId: 'MODULAR_FLOOR',
          worldX: cells[idx].worldX,
          worldY: cells[idx].worldY,
        });
        assert.equal(pf.accepted, true, `Expected platform on cell ${idx}`);
      }

      const wall90 = room.placeModularStructure({
        blueprintId: 'WALL_SEGMENT',
        worldX: cells[0].worldX,
        worldY: cells[0].worldY,
        rotationDeg: 90,
        preferManualRotation: true,
      });
      assert.equal(wall90.accepted, true);
      assert.equal(wall90.structure?.rotationDeg, 90);

      const gate180 = room.placeModularStructure({
        blueprintId: 'GATE_DOOR',
        worldX: cells[1].worldX,
        worldY: cells[1].worldY,
        rotationDeg: 180,
        preferManualRotation: true,
      });
      assert.equal(gate180.accepted, true);
      assert.equal(gate180.structure?.rotationDeg, 180);

      const corner270 = room.placeModularStructure({
        blueprintId: 'MODULAR_CORNER',
        worldX: cells[2].worldX,
        worldY: cells[2].worldY,
        rotationDeg: 270,
        preferManualRotation: true,
      });
      assert.equal(corner270.accepted, true);
      assert.equal(corner270.structure?.rotationDeg, 270);

      const turret90 = room.placeModularStructure({
        blueprintId: 'TURRET',
        worldX: cells[3].worldX,
        worldY: cells[3].worldY,
        rotationDeg: 90,
      });
      assert.equal(turret90.accepted, true);
      assert.equal(turret90.structure?.rotationDeg, 90);

      // Non-rotatable floor MUST normalize rotationDeg to 0 even if 90 is passed
      const floorAttempt90 = room.placeModularStructure({
        blueprintId: 'MODULAR_FLOOR',
        worldX: cells[4].worldX,
        worldY: cells[4].worldY,
        rotationDeg: 90,
      });
      assert.equal(floorAttempt90.accepted, true);
      assert.equal(floorAttempt90.structure?.rotationDeg, 0);

      // 450° on rotatable module MUST wrap to 90°
      const wall450 = room.placeModularStructure({
        blueprintId: 'WALL_SEGMENT',
        worldX: cells[5].worldX,
        worldY: cells[5].worldY,
        rotationDeg: 450,
        preferManualRotation: true,
      });
      assert.equal(wall450.accepted, true);
      assert.equal(wall450.structure?.rotationDeg, 90);

      await room.flushAndClose();
    },
  },

  {
    id: 'BLD-T07',
    name: 'Prevención de duplicados: doble clic con mismo placementRequestId bloqueado',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Anti-Doble-Clic', seed: 'BUILD-T07', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 80 }
      );
      room.addResources({ minerals: 300, alloy: 300, crystal: 100 });

      const cells = findValidBuildCells(room, 'STORAGE_DEPOT', 2);
      const beforeRes = { ...room.getSnapshot().world.resources };
      const bp = FRONTIER_BUILD_BLUEPRINT_BY_ID.STORAGE_DEPOT;

      const first = room.placeModularStructure({
        blueprintId: 'STORAGE_DEPOT',
        worldX: cells[0].worldX,
        worldY: cells[0].worldY,
        placementRequestId: 'dblclick-req-42',
      });
      assert.equal(first.accepted, true);

      // Replay exact requestId (even on a different cell!) -> MUST reject as DUPLICATE_REQUEST
      const duplicate = room.placeModularStructure({
        blueprintId: 'STORAGE_DEPOT',
        worldX: cells[1].worldX,
        worldY: cells[1].worldY,
        placementRequestId: 'dblclick-req-42',
      });
      assert.equal(duplicate.accepted, false);
      assert.equal(duplicate.reason, 'DUPLICATE_REQUEST');
      assert.equal(duplicate.structure, null);

      const afterSnap = room.getSnapshot();
      assert.equal(Object.keys(afterSnap.world.structures).length, 1);
      assert.equal(afterSnap.world.resources.alloy, beforeRes.alloy - (bp.cost.alloy ?? 0));
      assert.equal(afterSnap.world.resources.minerals, beforeRes.minerals - (bp.cost.minerals ?? 0));

      await room.flushAndClose();
    },
  },

  {
    id: 'BLD-T08',
    name: 'Cancelación sin consumir recursos ni mutar revisión o IndexedDB',
    run: async () => {
      const { persistence } = createTestPersistence();
      let saveCalls = 0;
      const origSave = persistence.saveWorld.bind(persistence);
      persistence.saveWorld = async (...args) => {
        saveCalls += 1;
        return origSave(...args);
      };

      const room = await OfflineFrontierRoom.createNew(
        { name: 'Cancelación Limpia', seed: 'BUILD-T08', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 30 }
      );
      const initialSnap = room.getSnapshot();

      // Simulate entering build mode, moving cursor over several cells, rotating, switching blueprints, then cancelling
      const blueprints: FrontierModularBlueprintId[] = [
        'MODULAR_FLOOR',
        'WALL_SEGMENT',
        'GENERATOR',
        'TURRET',
      ];
      for (const bpId of blueprints) {
        for (const rot of [0, 90, 180, 270]) {
          room.previewModularPlacement({
            blueprintId: bpId,
            worldX: 160,
            worldY: 80,
            rotationDeg: rot,
          });
        }
      }

      await sleep(70);
      const afterSnap = room.getSnapshot();
      assert.deepEqual(afterSnap.world.resources, initialSnap.world.resources);
      assert.equal(afterSnap.world.worldRevision, initialSnap.world.worldRevision);
      assert.equal(afterSnap.isDirty, false);
      assert.equal(Object.keys(afterSnap.world.structures).length, 0);
      assert.equal(saveCalls, 0);

      await room.flushAndClose();
    },
  },

  {
    id: 'BLD-T09',
    name: 'Persistencia de estructuras: autoguardado debounced real sin spam por frame',
    run: async () => {
      const { persistence } = createTestPersistence();
      let saveCalls = 0;
      const origSave = persistence.saveWorld.bind(persistence);
      persistence.saveWorld = async (...args) => {
        saveCalls += 1;
        return origSave(...args);
      };

      let now = 80_000;
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Autoguardado Construcción', seed: 'BUILD-T09', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 45, nowMs: () => now }
      );

      // 25 frames of minor flight -> zero IndexedDB writes
      for (let f = 1; f <= 25; f++) {
        now += 16;
        room.syncShipPosition(f * 2, 0);
      }
      await sleep(80);
      assert.equal(saveCalls, 0, 'Minor ship movement must not spam IndexedDB');

      // Place two structures rapidly inside debounce window -> coalesced into a single IndexedDB save
      const cells = findValidBuildCells(room, 'MODULAR_FLOOR', 1);
      const p1 = room.placeModularStructure({
        blueprintId: 'MODULAR_FLOOR',
        worldX: cells[0].worldX,
        worldY: cells[0].worldY,
      });
      const p2 = room.placeModularStructure({
        blueprintId: 'WALL_SEGMENT',
        worldX: cells[0].worldX,
        worldY: cells[0].worldY,
        rotationDeg: 90,
        preferManualRotation: true,
      });
      assert.equal(p1.accepted, true);
      assert.equal(p2.accepted, true);

      await sleep(110);
      assert.equal(saveCalls, 1, 'Rapid placements should coalesce into 1 debounced transaction');
      assert.equal(room.getSnapshot().saveStatus, 'SAVED');
      assert.equal(room.getSnapshot().isDirty, false);
      assert.equal(Object.keys(room.getSnapshot().world.structures).length, 2);

      await room.flushAndClose();
    },
  },

  {
    id: 'BLD-T10',
    name: 'Recuperación tras reconstruir servicio y sesión (posiciones, rotaciones, estados, núcleo y materiales)',
    run: async () => {
      const { factory, dbName, persistence } = createTestPersistence();
      const room1 = await OfflineFrontierRoom.createNew(
        { name: 'Base Persistente', seed: 'BUILD-T10', preset: 'STANDARD' },
        { persistence, autoSaveDebounceMs: 40 }
      );
      room1.addResources({ minerals: 400, alloy: 400, crystal: 120 });

      const cells = findValidBuildCells(room1, 'MODULAR_FLOOR', 3);

      // Stack: MODULAR_FLOOR + border WALL_SEGMENT (WEST/270°) on cell[0], GENERATOR on cell[1], rotated TURRET on cell[2]
      const rFloor = room1.placeModularStructure({
        blueprintId: 'MODULAR_FLOOR',
        worldX: cells[0].worldX,
        worldY: cells[0].worldY,
      });
      const rWall = room1.placeModularStructure({
        blueprintId: 'WALL_SEGMENT',
        worldX: cells[0].worldX,
        worldY: cells[0].worldY,
        rotationDeg: 270,
        preferManualRotation: true,
      });
      const rGen = room1.placeModularStructure({
        blueprintId: 'GENERATOR',
        worldX: cells[1].worldX,
        worldY: cells[1].worldY,
        rotationDeg: 90,
      });
      const rTurret = room1.placeModularStructure({
        blueprintId: 'TURRET',
        worldX: cells[2].worldX,
        worldY: cells[2].worldY,
        rotationDeg: 180,
      });

      assert.equal(rFloor.accepted && rWall.accepted && rGen.accepted && rTurret.accepted, true);
      const expectedSnap = room1.getSnapshot();
      const worldId = room1.worldId;
      await room1.flushAndClose();

      // Reconstruct brand-new persistence instance and reopen session
      const persistence2 = new FrontierOfflinePersistence({
        indexedDBFactory: factory,
        dbName,
      });
      const room2 = await OfflineFrontierRoom.openExisting(worldId, {
        persistence: persistence2,
        autoSaveDebounceMs: 40,
      });

      const reloadedSnap = room2.getSnapshot();
      assert.deepEqual(reloadedSnap.world.resources, expectedSnap.world.resources);
      assert.equal(
        reloadedSnap.world.colony.powerCapacity,
        expectedSnap.world.colony.powerCapacity
      );
      assert.equal(reloadedSnap.world.colony.powerUsed, expectedSnap.world.colony.powerUsed);
      assert.equal(Object.keys(reloadedSnap.world.structures).length, 4);

      for (const [id, expectedSt] of Object.entries(expectedSnap.world.structures)) {
        const actual = reloadedSnap.world.structures[id];
        assert.ok(actual, `Missing persisted structure ${id}`);
        assert.equal(actual.kind, expectedSt.kind);
        assert.equal(actual.name, expectedSt.name);
        assert.equal(actual.category, expectedSt.category);
        assert.equal(actual.layer, expectedSt.layer);
        assert.equal(actual.gridX, expectedSt.gridX);
        assert.equal(actual.gridY, expectedSt.gridY);
        assert.equal(actual.worldX, expectedSt.worldX);
        assert.equal(actual.worldY, expectedSt.worldY);
        assert.equal(actual.rotationDeg, expectedSt.rotationDeg);
        assert.equal(actual.buildState, expectedSt.buildState);
        assert.equal(actual.linkedCoreId, expectedSt.linkedCoreId);
        assert.deepEqual(actual.costPaid, expectedSt.costPaid);
      }

      // Overlap rules MUST still recognize reloaded border walls (prevent double-building on same WEST edge)
      const overlapAfterReload = room2.placeModularStructure({
        blueprintId: 'WALL_SEGMENT',
        worldX: cells[0].worldX,
        worldY: cells[0].worldY,
        rotationDeg: 270,
        preferManualRotation: true,
      });
      assert.equal(overlapAfterReload.accepted, false);
      assert.equal(overlapAfterReload.reason, 'OVERLAPS_STRUCTURE');

      await room2.flushAndClose();
    },
  },

  {
    id: 'BLD-T11',
    name: 'Construcción en dos mundos independientes sin contaminación cruzada',
    run: async () => {
      const { factory, dbName, persistence } = createTestPersistence();

      const worldA = await OfflineFrontierRoom.createNew(
        { name: 'Colonia Norte', seed: 'WORLD-A-11', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 40 }
      );
      const worldB = await OfflineFrontierRoom.createNew(
        { name: 'Colonia Sur', seed: 'WORLD-B-11', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 40 }
      );

      worldA.addResources({ minerals: 300, alloy: 300, crystal: 80 });
      worldB.addResources({ minerals: 300, alloy: 300, crystal: 80 });

      const [cellA] = findValidBuildCells(worldA, 'GENERATOR', 1);
      const [cellB1, cellB2] = findValidBuildCells(worldB, 'TURRET', 2);

      const resA = worldA.placeModularStructure({
        blueprintId: 'GENERATOR',
        worldX: cellA.worldX,
        worldY: cellA.worldY,
        rotationDeg: 90,
      });
      const resB1 = worldB.placeModularStructure({
        blueprintId: 'REINFORCED_PLATFORM',
        worldX: cellB1.worldX,
        worldY: cellB1.worldY,
      });
      const resB2 = worldB.placeModularStructure({
        blueprintId: 'TURRET',
        worldX: cellB2.worldX,
        worldY: cellB2.worldY,
        rotationDeg: 270,
      });

      assert.equal(resA.accepted && resB1.accepted && resB2.accepted, true);
      const idA = worldA.worldId;
      const idB = worldB.worldId;
      const capA = worldA.getSnapshot().world.colony.powerCapacity;
      const usedB = worldB.getSnapshot().world.colony.powerUsed;

      await worldA.flushAndClose();
      await worldB.flushAndClose();

      // Reopen both from fresh persistence instance
      const fresh = new FrontierOfflinePersistence({ indexedDBFactory: factory, dbName });
      const reopenedA = await OfflineFrontierRoom.openExisting(idA, { persistence: fresh });
      const reopenedB = await OfflineFrontierRoom.openExisting(idB, { persistence: fresh });

      const snapA = reopenedA.getSnapshot();
      const snapB = reopenedB.getSnapshot();

      assert.equal(Object.keys(snapA.world.structures).length, 1);
      assert.equal(Object.values(snapA.world.structures)[0].kind, 'GENERATOR');
      assert.equal(snapA.world.colony.powerCapacity, capA);

      assert.equal(Object.keys(snapB.world.structures).length, 2);
      const kindsB = Object.values(snapB.world.structures)
        .map((s) => s.kind)
        .sort();
      assert.deepEqual(kindsB, ['REINFORCED_PLATFORM', 'TURRET']);
      assert.equal(snapB.world.colony.powerUsed, usedB);

      await reopenedA.flushAndClose();
      await reopenedB.flushAndClose();
    },
  },

  {
    id: 'BLD-T12',
    name: 'Protección contra revisiones antiguas: StaleWorldRevisionError preserva estructuras nuevas',
    run: async () => {
      const { factory, dbName, persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Integridad Revisiones', seed: 'BUILD-T12', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 60_000 }
      );
      room.addResources({ minerals: 300, alloy: 300, crystal: 80 });
      await room.saveNow();

      // Capture older persisted bundle at revision R
      const staleBundle = cloneOfflineWorldBundle(await persistence.loadWorld(room.worldId));
      const oldRevision = staleBundle.world.worldRevision;

      // Build a WORKSTATION on the active session and commit to IndexedDB (revision R+1)
      const [cell] = findValidBuildCells(room, 'WORKSTATION', 1);
      const placed = room.placeModularStructure({
        blueprintId: 'WORKSTATION',
        worldX: cell.worldX,
        worldY: cell.worldY,
        rotationDeg: 180,
      });
      assert.equal(placed.accepted, true);
      const newerSave = await room.saveNow();
      assert.ok(newerSave && newerSave.savedRevision > oldRevision);

      // Attempt to overwrite IndexedDB with the stale bundle (missing the new structure)
      staleBundle.world.worldRevision = oldRevision;
      await assert.rejects(
        () =>
          persistence.saveWorld(staleBundle, {
            expectedPreviousRevision: oldRevision,
          }),
        (err: unknown) => err instanceof StaleWorldRevisionError
      );

      await room.flushAndClose();

      // Reload from IndexedDB and verify the newer WORKSTATION is completely intact
      const verifyPersistence = new FrontierOfflinePersistence({
        indexedDBFactory: factory,
        dbName,
      });
      const verified = await verifyPersistence.loadWorld(room.worldId);
      assert.equal(verified.world.worldRevision, newerSave.savedRevision);
      const structures = Object.values(verified.world.structures);
      assert.equal(structures.length, 1);
      assert.equal(structures[0].kind, 'WORKSTATION');
      assert.equal(structures[0].rotationDeg, 180);
    },
  },
];

async function main() {
  console.log('\n=== GEOMETRIC ARENA: FRONTIER — STAGE 3 OFFLINE MODULAR CONSTRUCTION SUITE ===\n');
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

  console.log(
    `\nRESULTADO ETAPA 3 (CONSTRUCCIÓN MODULAR OFFLINE): ${passed}/${tests.length} PASS (${failed} FAIL)\n`
  );
  if (failed > 0) {
    process.exit(1);
  }
}

void main();
