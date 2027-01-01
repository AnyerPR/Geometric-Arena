/**
 * GEOMETRIC ARENA: FRONTIER — Pruebas Automatizadas de Muros de Perímetro, Esquinas, Puertas y Físicas 2D (Offline)
 *
 * Valida con IndexedDB real (`fake-indexeddb`) + `FrontierOfflinePersistence` + `OfflineFrontierRoom` + `FrontierCollisionPhysics`:
 *  PER-T01: Muro sobre borde válido (NORTH/SOUTH/EAST/WEST) y ajuste magnético automático al borde más cercano
 *  PER-T02: Muro, compuerta y esquina fuera de plataforma rechazados (REQUIRES_PLATFORM_EDGE, cero muros flotantes)
 *  PER-T03: Conexión de dos segmentos adyacentes (vértice compartido continuo sin huecos)
 *  PER-T04: Esquinas (MODULAR_CORNER en vértice de plataforma y sellado de uniones L)
 *  PER-T05: Puerta (GATE_DOOR) sustituyendo atómicamente un muro (WALL_SEGMENT) en el mismo borde
 *  PER-T06: Perímetro cerrado completo (1×1 y bloque 2×2 sin huecos)
 *  PER-T07: Ampliación progresiva de plataformas y modificación de perímetro sin perder estructuras previas
 *  PER-T08: Colisiones físicas 2D de la nave (suelos transitables; muros/núcleo/instalaciones/asteroides sólidos; anti-tunneling y sin atrapamiento)
 *  PER-T09: Puertas cerradas bloquean el paso; puertas abiertas permiten atravesar el vano de 80 px limpiamente
 *  PER-T10: Persistencia IndexedDB y recarga completa de bordes, esquinas y estado de puertas (OPEN/CLOSED)
 *  PER-T11: Recuperación compatible de mundos anteriores (estructuras legadas sin placementMode/edgeSide/doorState)
 *  PER-T12: Prevención de estructuras duplicadas (borde compartido entre plataformas adyacentes + doble clic placementRequestId)
 */

import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import {
  FRONTIER_BUILD_CONFIG,
  FRONTIER_PHYSICS_CONFIG,
  FrontierOfflinePersistence,
  OfflineFrontierRoom,
  buildGridToWorldCenter,
  computeCanonicalEdgeGeometry,
  type FrontierWallEdgeSide,
} from '../src/frontier';

type TestCase = {
  id: string;
  name: string;
  run: () => Promise<void>;
};

function createTestPersistence(idb?: InstanceType<typeof IDBFactory>) {
  const factory = idb ?? new IDBFactory();
  const dbName = 'geometric_arena_frontier_offline_perimeters_physics_test';
  const persistence = new FrontierOfflinePersistence({
    indexedDBFactory: factory,
    dbName,
  });
  return { factory, dbName, persistence };
}

/**
 * Finds a clear rectangular block of `width x height` build cells near ship where every cell
 * can accept a `MODULAR_FLOOR` without hitting Colony Core or any deterministic asteroid.
 */
function findClearPlatformBlock(
  room: OfflineFrontierRoom,
  width: number,
  height: number
): { originGx: number; originGy: number } {
  const candidates: Array<{ gx: number; gy: number }> = [];
  for (let gy = -4; gy <= 4; gy++) {
    for (let gx = -4; gx <= 4; gx++) {
      candidates.push({ gx, gy });
    }
  }
  candidates.sort((a, b) => Math.hypot(a.gx, a.gy) - Math.hypot(b.gx, b.gy));

  for (const cand of candidates) {
    const center = buildGridToWorldCenter(cand.gx + (width - 1) / 2, cand.gy + (height - 1) / 2);
    room.syncShipPosition(center.worldX, center.worldY);

    let allOk = true;
    for (let dy = 0; dy < height && allOk; dy++) {
      for (let dx = 0; dx < width && allOk; dx++) {
        const pos = buildGridToWorldCenter(cand.gx + dx, cand.gy + dy);
        const pv = room.previewModularPlacement({
          blueprintId: 'MODULAR_FLOOR',
          worldX: pos.worldX,
          worldY: pos.worldY,
        });
        if (!pv.valid) {
          allOk = false;
        }
      }
    }
    if (allOk) {
      return { originGx: cand.gx, originGy: cand.gy };
    }
  }

  throw new Error(`Could not find clear ${width}x${height} platform block`);
}

function moveShipLinearSteps(
  room: OfflineFrontierRoom,
  startX: number,
  startY: number,
  targetX: number,
  targetY: number,
  steps: number,
  includeAsteroids: boolean = false
): {
  x: number;
  y: number;
  anyCollision: boolean;
  hitKinds: Set<string>;
  maxStepDelta: number;
} {
  let x = startX;
  let y = startY;
  let anyCollision = false;
  let maxStepDelta = 0;
  const hitKinds = new Set<string>();
  const dx = (targetX - startX) / steps;
  const dy = (targetY - startY) / steps;

  for (let i = 0; i < steps; i++) {
    const nextTargetX = x + dx;
    const nextTargetY = y + dy;
    const res = room.resolveShipPhysicsStep({
      prevX: x,
      prevY: y,
      targetX: nextTargetX,
      targetY: nextTargetY,
      vx: dx * 60,
      vy: dy * 60,
      includeAsteroids,
    });
    const moved = Math.hypot(res.x - x, res.y - y);
    if (moved > maxStepDelta) maxStepDelta = moved;
    if (res.collided) {
      anyCollision = true;
      for (const k of res.hitColliderKinds) hitKinds.add(k);
    }
    x = res.x;
    y = res.y;
  }

  return { x, y, anyCollision, hitKinds, maxStepDelta };
}

const tests: TestCase[] = [
  {
    id: 'PER-T01',
    name: 'Muro sobre borde válido (NORTH/SOUTH/EAST/WEST) y ajuste magnético automático al borde más cercano',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Perímetro Norte-Sur', seed: 'PER-T01', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 60 }
      );
      room.addResources({ minerals: 500, alloy: 500, crystal: 100 });

      const { originGx, originGy } = findClearPlatformBlock(room, 1, 1);
      const cellCenter = buildGridToWorldCenter(originGx, originGy);
      const half = FRONTIER_BUILD_CONFIG.GRID_CELL_PX / 2;

      const plat = room.placeModularStructure({
        blueprintId: 'MODULAR_FLOOR',
        worldX: cellCenter.worldX,
        worldY: cellCenter.worldY,
      });
      assert.equal(plat.accepted, true);

      // Hover slightly outside/near each of the 4 cardinal sides -> magnetic auto-snap MUST lock onto exact border!
      const probes: Array<{ side: FrontierWallEdgeSide; ox: number; oy: number; expX: number; expY: number; rot: number }> = [
        { side: 'NORTH', ox: 4, oy: -half - 10, expX: cellCenter.worldX, expY: cellCenter.worldY - half, rot: 0 },
        { side: 'EAST', ox: half + 12, oy: -3, expX: cellCenter.worldX + half, expY: cellCenter.worldY, rot: 90 },
        { side: 'SOUTH', ox: -5, oy: half + 9, expX: cellCenter.worldX, expY: cellCenter.worldY + half, rot: 180 },
        { side: 'WEST', ox: -half - 11, oy: 6, expX: cellCenter.worldX - half, expY: cellCenter.worldY, rot: 270 },
      ];

      for (const p of probes) {
        const res = room.placeModularStructure({
          blueprintId: 'WALL_SEGMENT',
          worldX: cellCenter.worldX + p.ox,
          worldY: cellCenter.worldY + p.oy,
        });
        assert.equal(res.accepted, true, `Failed snapping to ${p.side}: ${res.message}`);
        assert.ok(res.structure);
        assert.equal(res.structure.placementMode, 'EDGE');
        assert.equal(res.structure.edgeSide, p.side);
        assert.equal(res.structure.worldX, p.expX);
        assert.equal(res.structure.worldY, p.expY);
        assert.equal(res.structure.rotationDeg, p.rot);
      }

      // Facility inside the walled cell MUST still be allowed (walls occupy borders, not full cells!)
      const genInside = room.placeModularStructure({
        blueprintId: 'GENERATOR',
        worldX: cellCenter.worldX,
        worldY: cellCenter.worldY,
      });
      assert.equal(genInside.accepted, true, 'Walls on borders must not block interior cell placement');

      await room.flushAndClose();
    },
  },

  {
    id: 'PER-T02',
    name: 'Muro, compuerta y esquina fuera de plataforma rechazados (REQUIRES_PLATFORM_EDGE, cero muros flotantes)',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Sin Muros Flotantes', seed: 'PER-T02', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 60 }
      );
      room.addResources({ minerals: 400, alloy: 400, crystal: 100 });
      const resBefore = { ...room.getSnapshot().world.resources };

      const { originGx, originGy } = findClearPlatformBlock(room, 1, 1);
      const emptyPos = buildGridToWorldCenter(originGx, originGy);

      // Without any constructed platform, WALL_SEGMENT, GATE_DOOR, and MODULAR_CORNER MUST be rejected
      for (const bpId of ['WALL_SEGMENT', 'GATE_DOOR', 'MODULAR_CORNER'] as const) {
        const attempt = room.placeModularStructure({
          blueprintId: bpId,
          worldX: emptyPos.worldX,
          worldY: emptyPos.worldY,
          rotationDeg: 0,
        });
        assert.equal(attempt.accepted, false, `${bpId} must not float in empty space`);
        assert.equal(attempt.reason, 'REQUIRES_PLATFORM_EDGE');
        assert.equal(attempt.structure, null);
      }

      // Even after building a platform far away (3 cells away), floating walls remain rejected
      const farPlatform = buildGridToWorldCenter(originGx + 3, originGy);
      room.syncShipPosition(farPlatform.worldX, farPlatform.worldY);
      const pf = room.placeModularStructure({
        blueprintId: 'MODULAR_FLOOR',
        worldX: farPlatform.worldX,
        worldY: farPlatform.worldY,
      });
      if (pf.accepted) {
        room.syncShipPosition(emptyPos.worldX, emptyPos.worldY);
        const floatingAttempt = room.placeModularStructure({
          blueprintId: 'WALL_SEGMENT',
          worldX: emptyPos.worldX,
          worldY: emptyPos.worldY,
          edgeSide: 'NORTH',
        });
        assert.equal(floatingAttempt.accepted, false);
        assert.equal(floatingAttempt.reason, 'REQUIRES_PLATFORM_EDGE');
      }

      // Resources unchanged by rejected floating attempts
      const currentRes = room.getSnapshot().world.resources;
      if (!pf.accepted) {
        assert.deepEqual(currentRes, resBefore);
      }

      await room.flushAndClose();
    },
  },

  {
    id: 'PER-T03',
    name: 'Conexión de dos segmentos adyacentes (vértice compartido continuo sin huecos)',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Conexión de Segmentos', seed: 'PER-T03', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 60 }
      );
      room.addResources({ minerals: 500, alloy: 500, crystal: 100 });

      const { originGx, originGy } = findClearPlatformBlock(room, 2, 1);
      const pA = buildGridToWorldCenter(originGx, originGy);
      const pB = buildGridToWorldCenter(originGx + 1, originGy);

      assert.equal(room.placeModularStructure({ blueprintId: 'MODULAR_FLOOR', worldX: pA.worldX, worldY: pA.worldY }).accepted, true);
      assert.equal(room.placeModularStructure({ blueprintId: 'MODULAR_FLOOR', worldX: pB.worldX, worldY: pB.worldY }).accepted, true);

      // Two collinear NORTH walls on adjacent cells (originGx, originGy) and (originGx+1, originGy)
      const seg1 = room.placeModularStructure({
        blueprintId: 'WALL_SEGMENT',
        worldX: pA.worldX,
        worldY: pA.worldY,
        edgeSide: 'NORTH',
      });
      const seg2 = room.placeModularStructure({
        blueprintId: 'WALL_SEGMENT',
        worldX: pB.worldX,
        worldY: pB.worldY,
        edgeSide: 'NORTH',
      });
      assert.equal(seg1.accepted && seg2.accepted, true);

      const geom1 = computeCanonicalEdgeGeometry(originGx, originGy, 'NORTH');
      const geom2 = computeCanonicalEdgeGeometry(originGx + 1, originGy, 'NORTH');
      // Right endpoint of seg1 MUST equal left endpoint of seg2 exactly (0px gap!)
      assert.equal(geom1.endpoints[1].vertexKey, geom2.endpoints[0].vertexKey);
      assert.equal(geom1.endpoints[1].x, geom2.endpoints[0].x);
      assert.equal(geom1.endpoints[1].y, geom2.endpoints[0].y);

      // Also verify physical colliders touch/seal across the joint (ship aiming straight at the joint cannot slip through!)
      const jointX = geom1.endpoints[1].x;
      const jointY = geom1.endpoints[1].y;
      const probe = moveShipLinearSteps(room, jointX, jointY - 60, jointX, jointY + 60, 40, false);
      assert.equal(probe.anyCollision, true, 'Ship must collide cleanly at the shared vertex between 2 wall segments');
      assert.ok(probe.y < jointY, `Ship must not pass through wall joint (y=${probe.y}, jointY=${jointY})`);

      await room.flushAndClose();
    },
  },

  {
    id: 'PER-T04',
    name: 'Esquinas: MODULAR_CORNER en vértice válido, unión perpendicular sin huecos y rechazo de duplicado',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Esquinas Selladas', seed: 'PER-T04', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 60 }
      );
      room.addResources({ minerals: 500, alloy: 500, crystal: 100 });

      const { originGx, originGy } = findClearPlatformBlock(room, 1, 1);
      const cell = buildGridToWorldCenter(originGx, originGy);
      const half = FRONTIER_BUILD_CONFIG.GRID_CELL_PX / 2;

      assert.equal(room.placeModularStructure({ blueprintId: 'MODULAR_FLOOR', worldX: cell.worldX, worldY: cell.worldY }).accepted, true);

      // Place perpendicular NORTH + EAST walls meeting at NE vertex (cell.worldX + 40, cell.worldY - 40)
      const north = room.placeModularStructure({
        blueprintId: 'WALL_SEGMENT',
        worldX: cell.worldX,
        worldY: cell.worldY,
        edgeSide: 'NORTH',
      });
      const east = room.placeModularStructure({
        blueprintId: 'WALL_SEGMENT',
        worldX: cell.worldX,
        worldY: cell.worldY,
        edgeSide: 'EAST',
      });
      assert.equal(north.accepted && east.accepted, true);

      // Place MODULAR_CORNER at exact NE vertex
      const neCorner = room.placeModularStructure({
        blueprintId: 'MODULAR_CORNER',
        worldX: cell.worldX + half - 2,
        worldY: cell.worldY - half + 2,
      });
      assert.equal(neCorner.accepted, true, `Corner placement failed: ${neCorner.message}`);
      assert.ok(neCorner.structure);
      assert.equal(neCorner.structure.placementMode, 'CORNER');
      assert.equal(neCorner.structure.worldX, cell.worldX + half);
      assert.equal(neCorner.structure.worldY, cell.worldY - half);

      // Duplicate corner on same NE vertex MUST be rejected
      const dupCorner = room.placeModularStructure({
        blueprintId: 'MODULAR_CORNER',
        worldX: cell.worldX + half,
        worldY: cell.worldY - half,
      });
      assert.equal(dupCorner.accepted, false);
      assert.equal(dupCorner.reason, 'OVERLAPS_STRUCTURE');

      // Ship flying diagonally straight into the NE corner MUST be blocked cleanly with zero gap
      const diag = moveShipLinearSteps(
        room,
        cell.worldX + half + 55,
        cell.worldY - half - 55,
        cell.worldX,
        cell.worldY,
        50,
        false
      );
      assert.equal(diag.anyCollision, true);
      assert.ok(
        diag.x > cell.worldX + half || diag.y < cell.worldY - half,
        `Ship must not slip diagonally through corner junction (${diag.x}, ${diag.y})`
      );

      await room.flushAndClose();
    },
  },

  {
    id: 'PER-T05',
    name: 'Puerta (GATE_DOOR) sustituyendo atómicamente un muro (WALL_SEGMENT) en el mismo borde',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Sustitución Muro-Puerta', seed: 'PER-T05', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 60 }
      );
      room.addResources({ minerals: 500, alloy: 500, crystal: 100 });

      const { originGx, originGy } = findClearPlatformBlock(room, 1, 1);
      const cell = buildGridToWorldCenter(originGx, originGy);

      assert.equal(room.placeModularStructure({ blueprintId: 'MODULAR_FLOOR', worldX: cell.worldX, worldY: cell.worldY }).accepted, true);
      const wall = room.placeModularStructure({
        blueprintId: 'WALL_SEGMENT',
        worldX: cell.worldX,
        worldY: cell.worldY,
        edgeSide: 'SOUTH',
      });
      assert.equal(wall.accepted, true);
      assert.ok(wall.structure);
      const wallId = wall.structure.structureId;
      const wallEdgeKey = wall.structure.edgeKey;

      // Previewing GATE_DOOR on the same SOUTH edge MUST report valid + replacesStructureId = wallId
      const gatePreview = room.previewModularPlacement({
        blueprintId: 'GATE_DOOR',
        worldX: cell.worldX,
        worldY: cell.worldY,
        edgeSide: 'SOUTH',
      });
      assert.equal(gatePreview.valid, true);
      assert.equal(gatePreview.replacesStructureId, wallId);

      // Placing GATE_DOOR atomically removes the old WALL_SEGMENT and installs the GATE_DOOR on the same edgeKey
      const gateRes = room.placeModularStructure({
        blueprintId: 'GATE_DOOR',
        worldX: cell.worldX,
        worldY: cell.worldY,
        edgeSide: 'SOUTH',
      });
      assert.equal(gateRes.accepted, true);
      assert.equal(gateRes.replacedStructureId, wallId);
      assert.ok(gateRes.structure);
      assert.equal(gateRes.structure.kind, 'GATE_DOOR');
      assert.equal(gateRes.structure.edgeKey, wallEdgeKey);
      assert.equal(gateRes.structure.doorState, 'CLOSED');

      const snap = room.getSnapshot();
      assert.equal(snap.world.structures[wallId], undefined, 'Replaced wall must be removed cleanly');
      assert.equal(Object.keys(snap.world.structures).length, 2, 'Platform + Gate = exactly 2 structures');

      // Trying to place a WALL_SEGMENT over the GATE_DOOR is rejected (no accidental overwrite)
      const wallOverGate = room.placeModularStructure({
        blueprintId: 'WALL_SEGMENT',
        worldX: cell.worldX,
        worldY: cell.worldY,
        edgeSide: 'SOUTH',
      });
      assert.equal(wallOverGate.accepted, false);
      assert.equal(wallOverGate.reason, 'OVERLAPS_STRUCTURE');

      await room.flushAndClose();
    },
  },

  {
    id: 'PER-T06',
    name: 'Perímetro cerrado completo (bloque 2×2 con 8 segmentos exteriores sellando el interior)',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Fortaleza 2x2', seed: 'PER-T06', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 60 }
      );
      room.addResources({ minerals: 1000, alloy: 1000, crystal: 200 });

      const { originGx, originGy } = findClearPlatformBlock(room, 2, 2);

      // Build 2x2 platform base (4 platforms)
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const p = buildGridToWorldCenter(originGx + dx, originGy + dy);
          const r = room.placeModularStructure({
            blueprintId: 'REINFORCED_PLATFORM',
            worldX: p.worldX,
            worldY: p.worldY,
          });
          assert.equal(r.accepted, true);
        }
      }

      // Close all 8 outer borders of the 2x2 block
      const outerEdges: Array<{ dx: number; dy: number; side: FrontierWallEdgeSide }> = [
        { dx: 0, dy: 0, side: 'NORTH' },
        { dx: 1, dy: 0, side: 'NORTH' },
        { dx: 1, dy: 0, side: 'EAST' },
        { dx: 1, dy: 1, side: 'EAST' },
        { dx: 1, dy: 1, side: 'SOUTH' },
        { dx: 0, dy: 1, side: 'SOUTH' },
        { dx: 0, dy: 1, side: 'WEST' },
        { dx: 0, dy: 0, side: 'WEST' },
      ];

      for (const e of outerEdges) {
        const p = buildGridToWorldCenter(originGx + e.dx, originGy + e.dy);
        const w = room.placeModularStructure({
          blueprintId: 'WALL_SEGMENT',
          worldX: p.worldX,
          worldY: p.worldY,
          edgeSide: e.side,
        });
        assert.equal(w.accepted, true, `Failed outer edge (${e.dx},${e.dy}) ${e.side}: ${w.message}`);
      }

      assert.equal(Object.keys(room.getSnapshot().world.structures).length, 12);

      // Center of the 2x2 enclosed interior
      const centerX = (originGx + 0.5) * FRONTIER_BUILD_CONFIG.GRID_CELL_PX;
      const centerY = (originGy + 0.5) * FRONTIER_BUILD_CONFIG.GRID_CELL_PX;

      // Attempting to break out in all 4 cardinal directions from inside MUST be fully contained!
      const dirs = [
        { tx: centerX, ty: centerY - 220 },
        { tx: centerX + 220, ty: centerY },
        { tx: centerX, ty: centerY + 220 },
        { tx: centerX - 220, ty: centerY },
      ];
      for (const d of dirs) {
        const run = moveShipLinearSteps(room, centerX, centerY, d.tx, d.ty, 50, false);
        assert.equal(run.anyCollision, true);
        assert.ok(
          Math.abs(run.x - centerX) < FRONTIER_BUILD_CONFIG.GRID_CELL_PX &&
            Math.abs(run.y - centerY) < FRONTIER_BUILD_CONFIG.GRID_CELL_PX,
          `Ship escaped closed 2x2 perimeter! pos=(${run.x}, ${run.y}), center=(${centerX}, ${centerY})`
        );
      }

      await room.flushAndClose();
    },
  },

  {
    id: 'PER-T07',
    name: 'Ampliación progresiva de plataformas y modificación de perímetro sin perder estructuras existentes',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Expansión Modular', seed: 'PER-T07', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 60 }
      );
      room.addResources({ minerals: 1000, alloy: 1000, crystal: 250 });

      const { originGx, originGy } = findClearPlatformBlock(room, 2, 1);
      const cell1 = buildGridToWorldCenter(originGx, originGy);
      const cell2 = buildGridToWorldCenter(originGx + 1, originGy);

      // Step 1: Build initial 1x1 platform + GENERATOR inside + 4 perimeter walls
      const p1 = room.placeModularStructure({ blueprintId: 'MODULAR_FLOOR', worldX: cell1.worldX, worldY: cell1.worldY });
      const gen = room.placeModularStructure({ blueprintId: 'GENERATOR', worldX: cell1.worldX, worldY: cell1.worldY });
      const wN = room.placeModularStructure({ blueprintId: 'WALL_SEGMENT', worldX: cell1.worldX, worldY: cell1.worldY, edgeSide: 'NORTH' });
      const wE = room.placeModularStructure({ blueprintId: 'WALL_SEGMENT', worldX: cell1.worldX, worldY: cell1.worldY, edgeSide: 'EAST' });
      const wS = room.placeModularStructure({ blueprintId: 'WALL_SEGMENT', worldX: cell1.worldX, worldY: cell1.worldY, edgeSide: 'SOUTH' });
      const wW = room.placeModularStructure({ blueprintId: 'WALL_SEGMENT', worldX: cell1.worldX, worldY: cell1.worldY, edgeSide: 'WEST' });
      assert.ok(p1.accepted && gen.accepted && wN.accepted && wE.accepted && wS.accepted && wW.accepted);

      // Step 2: Expand colony by adding platform on adjacent cell2
      const p2 = room.placeModularStructure({ blueprintId: 'MODULAR_FLOOR', worldX: cell2.worldX, worldY: cell2.worldY });
      assert.equal(p2.accepted, true);

      // Step 3: Remove internal wall wE to open room between cell1 and cell2, and place new outer walls on cell2
      assert.equal(room.removeStructure(wE.structure!.structureId), true);
      const w2N = room.placeModularStructure({ blueprintId: 'WALL_SEGMENT', worldX: cell2.worldX, worldY: cell2.worldY, edgeSide: 'NORTH' });
      const w2E = room.placeModularStructure({ blueprintId: 'WALL_SEGMENT', worldX: cell2.worldX, worldY: cell2.worldY, edgeSide: 'EAST' });
      const w2S = room.placeModularStructure({ blueprintId: 'WALL_SEGMENT', worldX: cell2.worldX, worldY: cell2.worldY, edgeSide: 'SOUTH' });
      assert.ok(w2N.accepted && w2E.accepted && w2S.accepted);

      // Step 4: Replace south wall of cell2 with a GATE_DOOR
      const g2S = room.placeModularStructure({ blueprintId: 'GATE_DOOR', worldX: cell2.worldX, worldY: cell2.worldY, edgeSide: 'SOUTH' });
      assert.equal(g2S.accepted, true);
      assert.equal(g2S.replacedStructureId, w2S.structure!.structureId);

      // Verify original platform p1, GENERATOR, and untouched perimeter walls (wN, wS, wW) are 100% intact
      const snap = room.getSnapshot();
      assert.ok(snap.world.structures[p1.structure!.structureId]);
      assert.ok(snap.world.structures[gen.structure!.structureId]);
      assert.ok(snap.world.structures[wN.structure!.structureId]);
      assert.ok(snap.world.structures[wS.structure!.structureId]);
      assert.ok(snap.world.structures[wW.structure!.structureId]);
      assert.ok(snap.world.structures[p2.structure!.structureId]);
      assert.ok(snap.world.structures[g2S.structure!.structureId]);

      await room.flushAndClose();
    },
  },

  {
    id: 'PER-T08',
    name: 'Colisiones físicas 2D: suelos transitables; muros, núcleo, generador, almacén, taller y asteroides sólidos sin tunneling',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Físicas Reales 2D', seed: 'PER-T08', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 60 }
      );
      room.addResources({ minerals: 1000, alloy: 1000, crystal: 250 });

      // 1. Safe spawn offsets ship cleanly outside solid Colony Core at (0,0)
      const safeSpawn = room.findSafeSpawnPosition(0, 0);
      assert.equal(safeSpawn.adjusted, true);
      assert.ok(
        Math.hypot(safeSpawn.x, safeSpawn.y) >=
          FRONTIER_PHYSICS_CONFIG.COLONY_CORE_SOLID_RADIUS_PX +
            FRONTIER_PHYSICS_CONFIG.SHIP_COLLISION_RADIUS_PX -
            1
      );

      // 2. Flying straight into Colony Core at (0,0) MUST collide and stop outside solid core radius
      const coreHit = moveShipLinearSteps(room, 0, 140, 0, 0, 35, false);
      assert.equal(coreHit.anyCollision, true);
      assert.ok(coreHit.hitKinds.has('COLONY_CORE'));
      assert.ok(
        Math.hypot(coreHit.x, coreHit.y) >=
          FRONTIER_PHYSICS_CONFIG.COLONY_CORE_SOLID_RADIUS_PX +
            FRONTIER_PHYSICS_CONFIG.SHIP_COLLISION_RADIUS_PX -
            1.5
      );

      // 3. Find clear 3x2 area: build platforms (passable) + solid facilities & edge wall
      const { originGx, originGy } = findClearPlatformBlock(room, 3, 2);
      const floorCell = buildGridToWorldCenter(originGx, originGy);
      const genCell = buildGridToWorldCenter(originGx + 1, originGy);
      const depotCell = buildGridToWorldCenter(originGx + 2, originGy);
      const wsCell = buildGridToWorldCenter(originGx + 1, originGy + 1);

      assert.equal(room.placeModularStructure({ blueprintId: 'MODULAR_FLOOR', worldX: floorCell.worldX, worldY: floorCell.worldY }).accepted, true);
      assert.equal(room.placeModularStructure({ blueprintId: 'GENERATOR', worldX: genCell.worldX, worldY: genCell.worldY }).accepted, true);
      assert.equal(room.placeModularStructure({ blueprintId: 'STORAGE_DEPOT', worldX: depotCell.worldX, worldY: depotCell.worldY }).accepted, true);
      assert.equal(room.placeModularStructure({ blueprintId: 'WORKSTATION', worldX: wsCell.worldX, worldY: wsCell.worldY }).accepted, true);

      // 3a. MODULAR_FLOOR MUST be completely passable (zero collision!)
      const floorPass = moveShipLinearSteps(
        room,
        floorCell.worldX,
        floorCell.worldY - 60,
        floorCell.worldX,
        floorCell.worldY + 60,
        24,
        false
      );
      assert.equal(floorPass.anyCollision, false, 'Platform floor must be passable');
      assert.ok(Math.abs(floorPass.y - (floorCell.worldY + 60)) < 1);

      // 3b. GENERATOR, STORAGE_DEPOT, WORKSTATION MUST block ship
      for (const [label, target, expectedKind] of [
        ['GENERATOR', genCell, 'GENERATOR'],
        ['STORAGE_DEPOT', depotCell, 'STORAGE_DEPOT'],
        ['WORKSTATION', wsCell, 'WORKSTATION'],
      ] as const) {
        const hit = moveShipLinearSteps(
          room,
          target.worldX,
          target.worldY - 70,
          target.worldX,
          target.worldY,
          25,
          false
        );
        assert.equal(hit.anyCollision, true, `${label} must be solid`);
        assert.ok(hit.hitKinds.has(expectedKind), `Expected hit kind ${expectedKind}`);
        assert.ok(
          hit.y <= target.worldY - FRONTIER_PHYSICS_CONFIG.FACILITY_HALF_H_PX - FRONTIER_PHYSICS_CONFIG.SHIP_COLLISION_RADIUS_PX + 1.5,
          `Ship penetrated ${label}`
        );
      }

      // 4. High-speed anti-tunneling test against a thin 14px edge wall (single 90px displacement jump!)
      const wallRes = room.placeModularStructure({
        blueprintId: 'WALL_SEGMENT',
        worldX: floorCell.worldX,
        worldY: floorCell.worldY,
        edgeSide: 'NORTH',
      });
      assert.equal(wallRes.accepted, true);
      const wallY = wallRes.structure!.worldY!;
      const fastStep = room.resolveShipPhysicsStep({
        prevX: floorCell.worldX,
        prevY: wallY - 45,
        targetX: floorCell.worldX,
        targetY: wallY + 45, // 90px single-frame jump across 14px wall!
        vx: 0,
        vy: 1500,
        includeAsteroids: false,
      });
      assert.equal(fastStep.collided, true);
      assert.ok(fastStep.hitColliderKinds.includes('WALL_SEGMENT'));
      assert.ok(fastStep.y < wallY, `High-speed ship tunneled through edge wall! y=${fastStep.y}, wallY=${wallY}`);
      assert.equal(fastStep.vy, 0, 'Inward normal velocity must cancel on wall impact');

      // 5. Asteroid solid circular collision
      const chunk0 = room.getComposedChunk(0, 0);
      const ast = chunk0.asteroids[0];
      assert.ok(ast, 'Expected deterministic asteroid in chunk (0,0)');
      const astHit = moveShipLinearSteps(
        room,
        ast.globalX - ast.radiusPx - 60,
        ast.globalY,
        ast.globalX,
        ast.globalY,
        35,
        true
      );
      assert.equal(astHit.anyCollision, true, 'Asteroid must have solid collision');
      assert.ok(astHit.hitKinds.has('ASTEROID'));
      assert.ok(astHit.maxStepDelta < 40, 'No sudden teleportation on collision');

      await room.flushAndClose();
    },
  },

  {
    id: 'PER-T09',
    name: 'Puertas cerradas bloquean el paso; puertas abiertas permiten atravesar el vano de 80 px limpiamente',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Control de Compuertas', seed: 'PER-T09', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 60 }
      );
      room.addResources({ minerals: 500, alloy: 500, crystal: 150 });

      const { originGx, originGy } = findClearPlatformBlock(room, 1, 1);
      const cell = buildGridToWorldCenter(originGx, originGy);

      assert.equal(room.placeModularStructure({ blueprintId: 'MODULAR_FLOOR', worldX: cell.worldX, worldY: cell.worldY }).accepted, true);
      const gate = room.placeModularStructure({
        blueprintId: 'GATE_DOOR',
        worldX: cell.worldX,
        worldY: cell.worldY,
        edgeSide: 'NORTH',
      });
      assert.equal(gate.accepted, true);
      assert.equal(gate.structure?.doorState, 'CLOSED');
      const gateId = gate.structure!.structureId;
      const gateY = gate.structure!.worldY!;

      // 1. CLOSED gate MUST block the ship completely
      const blockedRun = moveShipLinearSteps(room, cell.worldX, gateY - 60, cell.worldX, gateY + 60, 40, false);
      assert.equal(blockedRun.anyCollision, true);
      assert.ok(blockedRun.hitKinds.has('GATE_DOOR'));
      assert.ok(blockedRun.y < gateY, `Ship passed through CLOSED gate! y=${blockedRun.y}, gateY=${gateY}`);

      // 2. Open gate via toggleGateDoor -> ship MUST pass straight through with zero collision!
      const openRes = room.toggleGateDoor(gateId, 'OPEN');
      assert.equal(openRes.accepted, true);
      assert.equal(openRes.doorState, 'OPEN');

      const openRun = moveShipLinearSteps(room, cell.worldX, gateY - 60, cell.worldX, gateY + 60, 40, false);
      assert.equal(openRun.anyCollision, false, 'Ship must pass freely through OPEN gate');
      assert.ok(Math.abs(openRun.y - (gateY + 60)) < 1, `Expected ship to reach y=${gateY + 60}, got ${openRun.y}`);

      // 3. Close gate again -> blocks again!
      const closeRes = room.toggleGateDoor(gateId);
      assert.equal(closeRes.accepted, true);
      assert.equal(closeRes.doorState, 'CLOSED');
      const blockedAgain = moveShipLinearSteps(room, cell.worldX, gateY - 60, cell.worldX, gateY + 60, 40, false);
      assert.equal(blockedAgain.anyCollision, true);
      assert.ok(blockedAgain.y < gateY);

      await room.flushAndClose();
    },
  },

  {
    id: 'PER-T10',
    name: 'Persistencia IndexedDB y recarga completa de bordes, esquinas y estado de puertas (OPEN/CLOSED)',
    run: async () => {
      const { factory, dbName, persistence } = createTestPersistence();
      const room1 = await OfflineFrontierRoom.createNew(
        { name: 'Perímetro Persistente', seed: 'PER-T10', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 40 }
      );
      room1.addResources({ minerals: 600, alloy: 600, crystal: 150 });

      const { originGx, originGy } = findClearPlatformBlock(room1, 1, 1);
      const cell = buildGridToWorldCenter(originGx, originGy);
      const half = FRONTIER_BUILD_CONFIG.GRID_CELL_PX / 2;

      assert.equal(room1.placeModularStructure({ blueprintId: 'MODULAR_FLOOR', worldX: cell.worldX, worldY: cell.worldY }).accepted, true);
      const wN = room1.placeModularStructure({ blueprintId: 'WALL_SEGMENT', worldX: cell.worldX, worldY: cell.worldY, edgeSide: 'NORTH' });
      const gE = room1.placeModularStructure({ blueprintId: 'GATE_DOOR', worldX: cell.worldX, worldY: cell.worldY, edgeSide: 'EAST' });
      const gS = room1.placeModularStructure({ blueprintId: 'GATE_DOOR', worldX: cell.worldX, worldY: cell.worldY, edgeSide: 'SOUTH' });
      const cNW = room1.placeModularStructure({ blueprintId: 'MODULAR_CORNER', worldX: cell.worldX - half, worldY: cell.worldY - half });
      assert.ok(wN.accepted && gE.accepted && gS.accepted && cNW.accepted);

      // Leave gE OPEN and gS CLOSED before saving & closing
      assert.equal(room1.toggleGateDoor(gE.structure!.structureId, 'OPEN').accepted, true);

      const worldId = room1.worldId;
      await room1.flushAndClose();

      // Reconstruct fresh persistence service and reopen
      const persistence2 = new FrontierOfflinePersistence({ indexedDBFactory: factory, dbName });
      const room2 = await OfflineFrontierRoom.openExisting(worldId, { persistence: persistence2 });
      const snap2 = room2.getSnapshot();

      const reloadedWall = snap2.world.structures[wN.structure!.structureId];
      assert.ok(reloadedWall);
      assert.equal(reloadedWall.placementMode, 'EDGE');
      assert.equal(reloadedWall.edgeSide, 'NORTH');
      assert.equal(reloadedWall.edgeKey, wN.structure!.edgeKey);
      assert.equal(reloadedWall.worldX, wN.structure!.worldX);
      assert.equal(reloadedWall.worldY, wN.structure!.worldY);

      const reloadedOpenGate = snap2.world.structures[gE.structure!.structureId];
      assert.ok(reloadedOpenGate);
      assert.equal(reloadedOpenGate.placementMode, 'EDGE');
      assert.equal(reloadedOpenGate.edgeSide, 'EAST');
      assert.equal(reloadedOpenGate.doorState, 'OPEN');

      const reloadedClosedGate = snap2.world.structures[gS.structure!.structureId];
      assert.ok(reloadedClosedGate);
      assert.equal(reloadedClosedGate.doorState, 'CLOSED');

      const reloadedCorner = snap2.world.structures[cNW.structure!.structureId];
      assert.ok(reloadedCorner);
      assert.equal(reloadedCorner.placementMode, 'CORNER');
      assert.equal(reloadedCorner.edgeKey, cNW.structure!.edgeKey);

      // Physics after reload MUST honor persisted OPEN vs CLOSED door states
      const passOpen = moveShipLinearSteps(
        room2,
        reloadedOpenGate.worldX! - 45,
        reloadedOpenGate.worldY!,
        reloadedOpenGate.worldX! + 45,
        reloadedOpenGate.worldY!,
        30,
        false
      );
      assert.equal(passOpen.anyCollision, false, 'Reloaded OPEN gate must remain passable');

      const hitClosed = moveShipLinearSteps(
        room2,
        reloadedClosedGate.worldX!,
        reloadedClosedGate.worldY! - 45,
        reloadedClosedGate.worldX!,
        reloadedClosedGate.worldY! + 45,
        30,
        false
      );
      assert.equal(hitClosed.anyCollision, true, 'Reloaded CLOSED gate must remain solid');

      await room2.flushAndClose();
    },
  },

  {
    id: 'PER-T11',
    name: 'Recuperación compatible de mundos anteriores (estructuras legadas sin placementMode/edgeSide/doorState)',
    run: async () => {
      const { factory, dbName, persistence } = createTestPersistence();
      const room1 = await OfflineFrontierRoom.createNew(
        { name: 'Mundo Legado Etapa 3', seed: 'PER-T11', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 40 }
      );
      room1.addResources({ minerals: 500, alloy: 500, crystal: 150 });
      const worldId = room1.worldId;
      await room1.flushAndClose();

      // Simulate an older Stage 3/4 persisted world saved BEFORE placementMode/edgeSide/edgeKey/doorState existed
      const bundle = await persistence.loadWorld(worldId);
      const legacyWallX = 240;
      const legacyWallY = 0;
      bundle.world.structures['legacy_wall_1'] = {
        structureId: 'legacy_wall_1',
        kind: 'WALL_SEGMENT',
        name: 'Pared Legada',
        category: 'STRUCTURES',
        layer: 'STRUCTURE',
        chunkKey: '0,0',
        cx: 0,
        cy: 0,
        localX: 800 + legacyWallX,
        localY: 800 + legacyWallY,
        gridX: 3,
        gridY: 0,
        worldX: legacyWallX,
        worldY: legacyWallY,
        rotationDeg: 90,
        hp: 260,
        maxHp: 260,
        level: 1,
        builtAtMs: 1000,
        updatedAtMs: 1000,
      };
      bundle.world.structures['legacy_gate_1'] = {
        structureId: 'legacy_gate_1',
        kind: 'GATE_DOOR',
        name: 'Compuerta Legada',
        category: 'STRUCTURES',
        layer: 'STRUCTURE',
        chunkKey: '0,0',
        cx: 0,
        cy: 0,
        localX: 800,
        localY: 800 + 240,
        gridX: 0,
        gridY: 3,
        worldX: 0,
        worldY: 240,
        rotationDeg: 0,
        hp: 220,
        maxHp: 220,
        level: 1,
        builtAtMs: 1000,
        updatedAtMs: 1000,
      };
      const prevRev = bundle.world.worldRevision;
      bundle.world.worldRevision = prevRev + 1;
      await persistence.saveWorld(bundle, {
        expectedPreviousRevision: prevRev,
      });

      // Reopen with brand-new persistence & room -> MUST load cleanly with zero wipe/error!
      const persistence2 = new FrontierOfflinePersistence({ indexedDBFactory: factory, dbName });
      const room2 = await OfflineFrontierRoom.openExisting(worldId, { persistence: persistence2 });
      const snap2 = room2.getSnapshot();

      assert.ok(snap2.world.structures['legacy_wall_1'], 'Legacy wall must be preserved');
      assert.ok(snap2.world.structures['legacy_gate_1'], 'Legacy gate must be preserved');

      // Legacy wall MUST still have real solid 2D collision
      const legacyHit = moveShipLinearSteps(room2, legacyWallX - 60, legacyWallY, legacyWallX + 60, legacyWallY, 35, false);
      assert.equal(legacyHit.anyCollision, true);
      assert.ok(legacyHit.hitKinds.has('WALL_SEGMENT'));

      // Legacy gate defaults to solid CLOSED, and can even be opened via toggleGateDoor!
      const legacyGateOpen = room2.toggleGateDoor('legacy_gate_1', 'OPEN');
      assert.equal(legacyGateOpen.accepted, true);
      assert.equal(legacyGateOpen.doorState, 'OPEN');

      // Player can seamlessly continue building new platform + edge walls in this legacy world
      const { originGx, originGy } = findClearPlatformBlock(room2, 1, 1);
      const newCell = buildGridToWorldCenter(originGx, originGy);
      assert.equal(
        room2.placeModularStructure({ blueprintId: 'MODULAR_FLOOR', worldX: newCell.worldX, worldY: newCell.worldY }).accepted,
        true
      );
      const newEdgeWall = room2.placeModularStructure({
        blueprintId: 'WALL_SEGMENT',
        worldX: newCell.worldX,
        worldY: newCell.worldY,
        edgeSide: 'NORTH',
      });
      assert.equal(newEdgeWall.accepted, true);
      assert.equal(newEdgeWall.structure?.placementMode, 'EDGE');

      await room2.flushAndClose();
    },
  },

  {
    id: 'PER-T12',
    name: 'Prevención de duplicados: borde compartido entre 2 plataformas (EAST==WEST) y doble clic placementRequestId',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Anti-Duplicados Borde', seed: 'PER-T12', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 60 }
      );
      room.addResources({ minerals: 600, alloy: 600, crystal: 150 });

      const { originGx, originGy } = findClearPlatformBlock(room, 2, 1);
      const leftCell = buildGridToWorldCenter(originGx, originGy);
      const rightCell = buildGridToWorldCenter(originGx + 1, originGy);

      assert.equal(room.placeModularStructure({ blueprintId: 'MODULAR_FLOOR', worldX: leftCell.worldX, worldY: leftCell.worldY }).accepted, true);
      assert.equal(room.placeModularStructure({ blueprintId: 'MODULAR_FLOOR', worldX: rightCell.worldX, worldY: rightCell.worldY }).accepted, true);

      const resBeforeWall = { ...room.getSnapshot().world.resources };

      // 1. Place WALL_SEGMENT on EAST border of leftCell with placementRequestId
      const wEast = room.placeModularStructure({
        blueprintId: 'WALL_SEGMENT',
        worldX: leftCell.worldX,
        worldY: leftCell.worldY,
        edgeSide: 'EAST',
        placementRequestId: 'edge-req-unique-77',
      });
      assert.equal(wEast.accepted, true);

      // 2. Attempting to place a WALL_SEGMENT on WEST border of rightCell is the EXACT same canonical shared border!
      const sharedDup = room.placeModularStructure({
        blueprintId: 'WALL_SEGMENT',
        worldX: rightCell.worldX,
        worldY: rightCell.worldY,
        edgeSide: 'WEST',
      });
      assert.equal(sharedDup.accepted, false, 'Shared EAST/WEST border must reject duplicate wall');
      assert.equal(sharedDup.reason, 'OVERLAPS_STRUCTURE');

      // 3. Replaying same placementRequestId on a totally different valid edge MUST be rejected as DUPLICATE_REQUEST
      const doubleClick = room.placeModularStructure({
        blueprintId: 'WALL_SEGMENT',
        worldX: rightCell.worldX,
        worldY: rightCell.worldY,
        edgeSide: 'NORTH',
        placementRequestId: 'edge-req-unique-77',
      });
      assert.equal(doubleClick.accepted, false);
      assert.equal(doubleClick.reason, 'DUPLICATE_REQUEST');

      // Only 1 wall cost was deducted across all 3 attempts
      const snap = room.getSnapshot();
      assert.equal(Object.keys(snap.world.structures).length, 3); // 2 platforms + 1 wall
      assert.equal(snap.world.resources.minerals, resBeforeWall.minerals - 12);
      assert.equal(snap.world.resources.alloy, resBeforeWall.alloy - 8);

      await room.flushAndClose();
    },
  },
];

async function main() {
  console.log('\n=== GEOMETRIC ARENA: FRONTIER — PERIMETER WALLS, GATES & 2D PHYSICS SUITE ===\n');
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
    `\nRESULTADO PERÍMETROS Y FÍSICAS OFFLINE: ${passed}/${tests.length} PASS (${failed} FAIL)\n`
  );
  if (failed > 0) {
    process.exit(1);
  }
}

void main();
