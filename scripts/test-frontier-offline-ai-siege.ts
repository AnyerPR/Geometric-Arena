/**
 * GEOMETRIC ARENA: FRONTIER — Corrección Etapa 5: Pruebas Automatizadas de IA, Prioridades y Asalto a la Colonia
 *
 * Valida con IndexedDB real (`fake-indexeddb`) + `OfflineFrontierRoom` + `FrontierColonyDefense` + `FrontierCollisionPhysics`:
 *  AI-T01: Enemigo detecta al jugador en rango y lo prioriza sobre el núcleo y estructuras
 *  AI-T02: Enemigo persigue al jugador dentro de la colonia y lo ataca al alcanzarlo; si el jugador escapa lejos, vuelve al núcleo
 *  AI-T03: Enemigo sin jugador disponible (hp === 0 o fuera de rango) se dirige al Núcleo de colonia y lo ataca
 *  AI-T04: Núcleo completamente rodeado por paredes sin entradas (perímetro cerrado detectado como BREACH)
 *  AI-T05: Enemigo localiza una pared que bloquea el acceso al núcleo y la destruye (sin atacar muros aleatorios)
 *  AI-T06: Enemigo encuentra una entrada abierta en el perímetro y la utiliza para llegar al núcleo SIN atacar ninguna pared
 *  AI-T07: Enemigo atraviesa limpiamente una puerta abierta (GATE_DOOR con doorState === 'OPEN')
 *  AI-T08: Enemigo NO atraviesa una puerta cerrada (GATE_DOOR con doorState === 'CLOSED') y respeta colisión física
 *  AI-T09: Enemigo NO atraviesa paredes ni esquinas (WALL_SEGMENT / MODULAR_CORNER)
 *  AI-T10: Tras abrir brecha destruyendo una pared, el enemigo entra por la abertura y ataca al núcleo
 *  AI-T11: Enemigo no queda atrapado en ciclos de navegación ni oscilaciones (laberinto en U con entrada opuesta)
 *  AI-T12: Las torretas siguen defendiendo correctamente (atacan enemigos en brecha, consumen energía/munición, nunca fuego amigo)
 *  AI-T13: Paredes destruidas tras brecha conservan su estado (eliminadas y paso abierto) tras guardar en IndexedDB y recargar
 */

import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import {
  ENEMY_COLLISION_RADIUS_BY_ARCHETYPE,
  FRONTIER_BUILD_CONFIG,
  FRONTIER_DEFENSE_CONFIG,
  FrontierOfflinePersistence,
  OfflineFrontierRoom,
  buildGridToWorldCenter,
  collectFrontierSolidColliders,
  computeCanonicalEdgeGeometry,
  planEnemyNavigation,
  resolveCircleMovementCollisions,
  type FrontierStructureRecord,
  type FrontierWallEdgeSide,
} from '../src/frontier';

type TestCase = {
  id: string;
  name: string;
  run: () => Promise<void>;
};

function createTestPersistence(idb?: InstanceType<typeof IDBFactory>) {
  const factory = idb ?? new IDBFactory();
  const dbName = 'geometric_arena_frontier_offline_ai_siege_test';
  const persistence = new FrontierOfflinePersistence({
    indexedDBFactory: factory,
    dbName,
  });
  return { factory, dbName, persistence };
}

interface BuiltFortress {
  readonly wallIds: string[];
  readonly wallByTag: Record<string, FrontierStructureRecord>;
  readonly cornerIds: string[];
  readonly gate: FrontierStructureRecord | null;
}

/**
 * Builds a real 3x3 modular platform ring around Colony Core (0,0) with configurable outer perimeter
 * walls, corners, open gap, or gate door using the real `OfflineFrontierRoom.placeModularStructure` API.
 */
function buildCorePerimeterFortress(
  room: OfflineFrontierRoom,
  options?: {
    readonly openGapTag?: string;
    readonly gateTag?: string;
    readonly openGate?: boolean;
    readonly includeCorners?: boolean;
    readonly wallHpOverride?: number;
  }
): BuiltFortress {
  const cell = FRONTIER_BUILD_CONFIG.GRID_CELL_PX;
  const half = cell / 2;

  // 1. Place 8 platforms around (0,0)
  for (let gy = -1; gy <= 1; gy++) {
    for (let gx = -1; gx <= 1; gx++) {
      if (gx === 0 && gy === 0) continue;
      const pos = buildGridToWorldCenter(gx, gy);
      room.syncShipPosition(pos.worldX, pos.worldY);
      const res = room.placeModularStructure({
        blueprintId: 'MODULAR_FLOOR',
        worldX: pos.worldX,
        worldY: pos.worldY,
      });
      assert.equal(res.accepted, true, `Platform (${gx},${gy}) failed: ${res.message}`);
    }
  }

  // 2. Define the 12 outer edges of the 3x3 ring
  const outerEdges: Array<{ tag: string; gx: number; gy: number; side: FrontierWallEdgeSide }> = [
    { tag: 'N_W', gx: -1, gy: -1, side: 'NORTH' },
    { tag: 'N_C', gx: 0, gy: -1, side: 'NORTH' },
    { tag: 'N_E', gx: 1, gy: -1, side: 'NORTH' },
    { tag: 'S_W', gx: -1, gy: 1, side: 'SOUTH' },
    { tag: 'S_C', gx: 0, gy: 1, side: 'SOUTH' },
    { tag: 'S_E', gx: 1, gy: 1, side: 'SOUTH' },
    { tag: 'W_N', gx: -1, gy: -1, side: 'WEST' },
    { tag: 'W_C', gx: -1, gy: 0, side: 'WEST' },
    { tag: 'W_S', gx: -1, gy: 1, side: 'WEST' },
    { tag: 'E_N', gx: 1, gy: -1, side: 'EAST' },
    { tag: 'E_C', gx: 1, gy: 0, side: 'EAST' },
    { tag: 'E_S', gx: 1, gy: 1, side: 'EAST' },
  ];

  const wallIds: string[] = [];
  const wallByTag: Record<string, FrontierStructureRecord> = {};
  let gate: FrontierStructureRecord | null = null;

  for (const spec of outerEdges) {
    if (options?.openGapTag === spec.tag) continue;
    const geom = computeCanonicalEdgeGeometry(spec.gx, spec.gy, spec.side);
    room.syncShipPosition(geom.worldX, geom.worldY);
    const isGate = options?.gateTag === spec.tag;
    const res = room.placeModularStructure({
      blueprintId: isGate ? 'GATE_DOOR' : 'WALL_SEGMENT',
      worldX: geom.worldX,
      worldY: geom.worldY,
    });
    assert.equal(res.accepted, true, `Edge ${spec.tag} failed: ${res.message}`);
    assert.ok(res.structure);
    if (isGate) {
      gate = res.structure;
      if (options?.openGate) {
        const tog = room.toggleGateDoor(gate.structureId);
        assert.equal(tog.accepted, true);
        assert.equal(tog.doorState, 'OPEN');
        gate = room.getSnapshot().world.structures[gate.structureId];
      }
    } else {
      wallIds.push(res.structure.structureId);
      wallByTag[spec.tag] = res.structure;
      if (options?.wallHpOverride !== undefined) {
        room.setStructureHp(res.structure.structureId, options.wallHpOverride);
      }
    }
  }

  const cornerIds: string[] = [];
  if (options?.includeCorners) {
    const cornerCoords = [
      { x: -cell - half, y: -cell - half },
      { x: cell + half, y: -cell - half },
      { x: -cell - half, y: cell + half },
      { x: cell + half, y: cell + half },
    ];
    for (const c of cornerCoords) {
      room.syncShipPosition(c.x, c.y);
      const res = room.placeModularStructure({
        blueprintId: 'MODULAR_CORNER',
        worldX: c.x,
        worldY: c.y,
      });
      assert.equal(res.accepted, true, `Corner (${c.x},${c.y}) failed: ${res.message}`);
      cornerIds.push(res.structure!.structureId);
    }
  }

  return { wallIds, wallByTag, cornerIds, gate };
}

const tests: TestCase[] = [
  {
    id: 'AI-T01',
    name: 'Enemigo detecta al jugador en rango y lo prioriza sobre el núcleo y estructuras cercanas',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Priority Player First',
          seed: 'AI-SEED-01',
          preset: 'COMPACT',
          initialResources: { minerals: 1200, alloy: 1200, crystal: 300, energy: 300 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );

      // Build a generator near (160, 0) and place player within detection range at (320, 0)
      room.syncShipPosition(160, 0);
      const genRes = room.placeModularStructure({
        blueprintId: 'GENERATOR',
        worldX: 160,
        worldY: 0,
      });
      assert.equal(genRes.accepted, true);
      const genId = genRes.structure!.structureId;
      const genHpBefore = room.getSnapshot().world.structures[genId].hp;

      room.syncShipPosition(320, 0);

      // Spawn RAIDER_CORVETTE at (220, 0): right next to generator (60px) and within detect range of player (100px)
      const sp = room.spawnThreatEnemy({
        archetype: 'RAIDER_CORVETTE',
        x: 220,
        y: 0,
      });
      assert.equal(sp.accepted, true);

      const playerHpBefore = room.getSnapshot().world.playerState.hp;
      const coreHpBefore = room.getSnapshot().world.colony.coreHp;

      const step = room.stepColonySimulation(2000);
      assert.ok(step.enemyAttacksCount >= 1, 'Enemy must attack player in range');

      const enemy = room.getThreatState().enemies[0];
      assert.equal(enemy.targetStructureId, 'player', 'Enemy must prioritize player over generator and core');
      assert.ok(
        room.getSnapshot().world.playerState.hp < playerHpBefore,
        'Player HP must decrease when attacked'
      );
      assert.equal(
        room.getSnapshot().world.structures[genId].hp,
        genHpBefore,
        'Nearby non-blocking generator must NOT be attacked'
      );
      assert.equal(
        room.getSnapshot().world.colony.coreHp,
        coreHpBefore,
        'Colony core must remain untouched while enemy targets player'
      );

      await room.flushAndClose();
    },
  },
  {
    id: 'AI-T02',
    name: 'Enemigo persigue al jugador dentro de la colonia y lo ataca; si el jugador escapa lejos vuelve al núcleo',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Pursuit Inside Colony',
          seed: 'AI-SEED-02',
          preset: 'COMPACT',
          initialResources: { minerals: 1500, alloy: 1500, crystal: 300, energy: 300 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );

      // Build perimeter with open entrance on EAST (E_C)
      const fort = buildCorePerimeterFortress(room, { openGapTag: 'E_C' });

      // Player stands inside the colony at (80, 80)
      room.syncShipPosition(80, 80);

      // Spawn SCOUT_DRONE outside East entrance at (240, 0) -> dist to player is ~179px (< 460px detect)
      const sp = room.spawnThreatEnemy({
        archetype: 'SCOUT_DRONE',
        x: 240,
        y: 0,
      });
      assert.equal(sp.accepted, true);

      const playerHpBefore = room.getSnapshot().world.playerState.hp;
      // Step 4s so scout enters through open East entrance and attacks player inside colony
      room.stepColonySimulation(4000);

      const enemyInside = room.getThreatState().enemies[0];
      assert.equal(enemyInside.targetStructureId, 'player');
      assert.ok(
        room.getSnapshot().world.playerState.hp < playerHpBefore,
        'Enemy must chase player inside colony through open entry and deal damage'
      );
      // Zero walls damaged!
      for (const wid of fort.wallIds) {
        const w = room.getSnapshot().world.structures[wid];
        assert.ok(w && w.hp === w.maxHp, `Wall ${wid} must stay at 100% HP during open-entry pursuit`);
      }

      // Now player escapes far away beyond leash radius (> 640px)
      room.syncShipPosition(1200, 0);
      room.stepColonySimulation(2500);

      const enemyFallback = room.getThreatState().enemies[0];
      assert.equal(
        enemyFallback.targetStructureId,
        'colony_core',
        'Enemy must fall back to Colony Core when player escapes beyond leash range'
      );
      assert.ok(
        room.getSnapshot().world.colony.coreHp < room.getSnapshot().world.colony.coreMaxHp,
        'Enemy must resume attacking Colony Core after player leaves'
      );

      await room.flushAndClose();
    },
  },
  {
    id: 'AI-T03',
    name: 'Enemigo sin jugador disponible (hp === 0 o fuera de rango) se dirige al Núcleo de colonia y lo ataca',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Core Fallback',
          seed: 'AI-SEED-03',
          preset: 'COMPACT',
          initialResources: { minerals: 1000, alloy: 1000, crystal: 200, energy: 200 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );

      // Player is right next to spawn but disabled (hp === 0)
      room.syncShipPosition(240, 0);
      room.setPlayerHp(0);

      const sp = room.spawnThreatEnemy({
        archetype: 'SCOUT_DRONE',
        x: 260,
        y: 0,
      });
      assert.equal(sp.accepted, true);

      const coreHpBefore = room.getSnapshot().world.colony.coreHp;
      room.stepColonySimulation(4500);

      const enemy = room.getThreatState().enemies[0];
      assert.equal(enemy.targetStructureId, 'colony_core');
      assert.equal(enemy.state, 'ATTACKING');
      assert.ok(
        room.getSnapshot().world.colony.coreHp < coreHpBefore,
        'Enemy must bypass unavailable player and attack Colony Core'
      );

      await room.flushAndClose();
    },
  },
  {
    id: 'AI-T04',
    name: 'Núcleo completamente rodeado por paredes sin entradas activa modo BREACH determinista',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Sealed Citadel',
          seed: 'AI-SEED-04',
          preset: 'COMPACT',
          initialResources: { minerals: 2000, alloy: 2000, crystal: 400, energy: 400 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );

      const fort = buildCorePerimeterFortress(room, { includeCorners: true });
      assert.equal(fort.wallIds.length, 12, 'All 12 outer edges must be walled');
      room.syncShipPosition(1200, 0); // Player far away

      const plan = planEnemyNavigation(
        room.getSnapshot().world,
        { x: 320, y: 0 },
        'colony_core'
      );
      assert.equal(plan.mode, 'BREACH', 'Completely enclosed Core must yield BREACH plan');
      assert.ok(plan.breachTargetId, 'BREACH plan must identify exact blocking wall');
      assert.equal(
        plan.breachTargetId,
        fort.wallByTag['E_C'].structureId,
        'Enemy approaching from East must choose closest blocking East-center wall (E_C)'
      );

      await room.flushAndClose();
    },
  },
  {
    id: 'AI-T05',
    name: 'Enemigo localiza la pared que bloquea el acceso al núcleo y la destruye sin atacar muros aleatorios',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Focused Wall Breach',
          seed: 'AI-SEED-05',
          preset: 'COMPACT',
          initialResources: { minerals: 2000, alloy: 2000, crystal: 400, energy: 400 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );

      const fort = buildCorePerimeterFortress(room, { wallHpOverride: 80 });
      room.syncShipPosition(1200, 0);

      // Spawn SIEGE_CRUISER to the East of sealed perimeter
      const sp = room.spawnThreatEnemy({
        archetype: 'SIEGE_CRUISER',
        x: 240,
        y: 0,
      });
      assert.equal(sp.accepted, true);

      const eastWallId = fort.wallByTag['E_C'].structureId;

      // Advance simulation until the blocking wall is destroyed (80 HP vs 32-3=29 dmg/2s -> ~6s + travel)
      let breached = false;
      for (let i = 0; i < 16; i++) {
        const res = room.stepColonySimulation(1000);
        if (res.destroyedStructureIds.includes(eastWallId)) {
          breached = true;
          break;
        }
      }
      assert.equal(breached, true, 'Enemy must destroy the blocking East wall E_C');
      assert.equal(
        room.getSnapshot().world.structures[eastWallId],
        undefined,
        'Destroyed breach wall must be removed from world structures'
      );

      // All other 11 walls must remain 100% untouched!
      for (const wid of fort.wallIds) {
        if (wid === eastWallId) continue;
        const st = room.getSnapshot().world.structures[wid];
        assert.ok(st, `Non-blocking wall ${wid} must still exist`);
        assert.equal(st.hp, 80, `Non-blocking wall ${wid} must NOT be attacked randomly`);
      }

      await room.flushAndClose();
    },
  },
  {
    id: 'AI-T06',
    name: 'Enemigo encuentra una entrada abierta en el perímetro y llega al núcleo SIN atacar ninguna pared',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Open Gap Flanking',
          seed: 'AI-SEED-06',
          preset: 'COMPACT',
          initialResources: { minerals: 2000, alloy: 2000, crystal: 400, energy: 400 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );

      // Open entrance on the WEST side (W_C); East, North, South are completely walled!
      const fort = buildCorePerimeterFortress(room, { openGapTag: 'W_C', includeCorners: true });
      room.syncShipPosition(1200, 0);

      // Spawn SCOUT_DRONE on the EAST side at (240, 0) — directly across from the solid East wall!
      const sp = room.spawnThreatEnemy({
        archetype: 'SCOUT_DRONE',
        x: 240,
        y: 0,
      });
      assert.equal(sp.accepted, true);

      const plan = planEnemyNavigation(room.getSnapshot().world, sp.enemy!, 'colony_core');
      assert.equal(plan.mode, 'DIRECT_ROUTE', 'Must detect West open gap instead of breaching East wall');
      assert.equal(plan.breachTargetId, null);

      const coreHpBefore = room.getSnapshot().world.colony.coreHp;
      // Step up to 20s so SCOUT_DRONE (92 px/s) walks around the perimeter, enters via West gap, and hits Core
      for (let i = 0; i < 20; i++) {
        room.stepColonySimulation(1000);
        if (room.getSnapshot().world.colony.coreHp < coreHpBefore) break;
      }

      assert.ok(
        room.getSnapshot().world.colony.coreHp < coreHpBefore,
        'Enemy must navigate around perimeter through West open entrance and damage Colony Core'
      );

      // Every single wall and corner must retain 100% HP!
      for (const wid of [...fort.wallIds, ...fort.cornerIds]) {
        const st = room.getSnapshot().world.structures[wid];
        assert.ok(st, `Wall/corner ${wid} must still exist`);
        assert.equal(st.hp, st.maxHp, `Wall/corner ${wid} must NOT be damaged when an open entrance exists`);
      }

      await room.flushAndClose();
    },
  },
  {
    id: 'AI-T07',
    name: 'Enemigo atraviesa limpiamente una puerta abierta (GATE_DOOR OPEN) hasta el núcleo',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Open Gate Entry',
          seed: 'AI-SEED-07',
          preset: 'COMPACT',
          initialResources: { minerals: 2000, alloy: 2000, crystal: 400, energy: 400 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );

      const fort = buildCorePerimeterFortress(room, { gateTag: 'E_C', openGate: true });
      assert.ok(fort.gate && fort.gate.doorState === 'OPEN');
      room.syncShipPosition(1200, 0);

      // Spawn SCOUT_DRONE outside the open East gate (must physically cross x=120 to enter attack range of Core)
      const sp = room.spawnThreatEnemy({
        archetype: 'SCOUT_DRONE',
        x: 240,
        y: 0,
      });
      assert.equal(sp.accepted, true);

      const coreHpBefore = room.getSnapshot().world.colony.coreHp;
      room.stepColonySimulation(6000);

      const enemy = room.getThreatState().enemies[0];
      assert.ok(enemy.x < 115, `Enemy must have passed cleanly inside the open gate at x=120 (got x=${enemy.x})`);
      assert.ok(
        room.getSnapshot().world.colony.coreHp < coreHpBefore,
        'Enemy must reach and damage Colony Core through open gate'
      );
      // Gate & all walls untouched
      const gateAfter = room.getSnapshot().world.structures[fort.gate.structureId];
      assert.ok(gateAfter && gateAfter.hp === gateAfter.maxHp, 'Open gate must NOT be attacked');
      for (const wid of fort.wallIds) {
        const w = room.getSnapshot().world.structures[wid];
        assert.ok(w && w.hp === w.maxHp, 'Walls must stay at 100% HP');
      }

      await room.flushAndClose();
    },
  },
  {
    id: 'AI-T08',
    name: 'Enemigo NO atraviesa una puerta cerrada (GATE_DOOR CLOSED) y queda bloqueado físicamente',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Closed Gate Block',
          seed: 'AI-SEED-08',
          preset: 'COMPACT',
          initialResources: { minerals: 2000, alloy: 2000, crystal: 400, energy: 400 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );

      // Closed gate on East (E_C), NO other opening
      const fort = buildCorePerimeterFortress(room, { gateTag: 'E_C', openGate: false });
      assert.ok(fort.gate && fort.gate.doorState === 'CLOSED');
      room.syncShipPosition(1200, 0);

      // Spawn enemy right outside closed gate at (180, 0)
      const sp = room.spawnThreatEnemy({
        archetype: 'SCOUT_DRONE',
        x: 180,
        y: 0,
      });
      assert.equal(sp.accepted, true);

      const coreHpBefore = room.getSnapshot().world.colony.coreHp;
      const gateHpBefore = fort.gate.hp;

      // Step 2s -> enemy CANNOT cross closed gate at x=120 and CANNOT damage Core through closed gate!
      room.stepColonySimulation(2000);
      const enemy = room.getThreatState().enemies[0];
      assert.ok(
        enemy.x > 120 + FRONTIER_BUILD_CONFIG.WALL_EDGE_THICKNESS_PX / 2,
        `Enemy must stay physically outside closed gate at x=120 (got x=${enemy.x})`
      );
      assert.equal(
        room.getSnapshot().world.colony.coreHp,
        coreHpBefore,
        'Enemy must NOT damage Core through a closed gate'
      );
      assert.equal(
        enemy.targetStructureId,
        fort.gate.structureId,
        'Enemy blocked by closed gate with no other entry must breach the closed gate'
      );
      assert.ok(
        room.getSnapshot().world.structures[fort.gate.structureId].hp < gateHpBefore,
        'Closed gate must take breach damage instead of letting enemy pass through'
      );

      await room.flushAndClose();
    },
  },
  {
    id: 'AI-T09',
    name: 'Enemigo NO atraviesa paredes ni esquinas (WALL_SEGMENT / MODULAR_CORNER) bajo física real',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Solid Walls & Corners',
          seed: 'AI-SEED-09',
          preset: 'COMPACT',
          initialResources: { minerals: 2000, alloy: 2000, crystal: 400, energy: 400 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );

      buildCorePerimeterFortress(room, { includeCorners: true });
      const world = room.getSnapshot().world;
      const radius = ENEMY_COLLISION_RADIUS_BY_ARCHETYPE.SCOUT_DRONE;
      const colliders = collectFrontierSolidColliders({
        world,
        centerX: 120,
        centerY: 0,
        queryRadiusPx: 300,
      });

      // Attempt high-speed direct push through solid East wall at x=120
      const wallPush = resolveCircleMovementCollisions({
        prevX: 160,
        prevY: 0,
        targetX: 20,
        targetY: 0,
        radius,
        colliders,
      });
      assert.equal(wallPush.collided, true);
      assert.ok(
        wallPush.x >= 120 + FRONTIER_BUILD_CONFIG.WALL_EDGE_THICKNESS_PX / 2 + radius - 0.5,
        `Enemy must never tunnel through wall at x=120 (got x=${wallPush.x})`
      );
      assert.ok(wallPush.hitColliderKinds.includes('WALL_SEGMENT'));

      // Attempt diagonal push straight into North-East corner bastion at (120, -120)
      const cornerPush = resolveCircleMovementCollisions({
        prevX: 160,
        prevY: -160,
        targetX: 80,
        targetY: -80,
        radius,
        colliders,
      });
      assert.equal(cornerPush.collided, true);
      assert.ok(
        cornerPush.x > 115 || cornerPush.y < -115,
        `Enemy must never phase through corner bastion (120,-120), got (${cornerPush.x},${cornerPush.y})`
      );

      await room.flushAndClose();
    },
  },
  {
    id: 'AI-T10',
    name: 'Tras destruir la pared y abrir brecha, el enemigo entra por la abertura y continúa atacando al núcleo',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Breach And Assault',
          seed: 'AI-SEED-10',
          preset: 'COMPACT',
          initialResources: { minerals: 2000, alloy: 2000, crystal: 400, energy: 400 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );

      const fort = buildCorePerimeterFortress(room, { wallHpOverride: 25 });
      room.syncShipPosition(1200, 0);

      // SCOUT_DRONE (attackRangePx=64 -> effective Core range 122px) starts outside at x=180,
      // breaches E_C at x=120, then MUST physically pass through the breach opening (x < 120) to hit Core
      const sp = room.spawnThreatEnemy({
        archetype: 'SCOUT_DRONE',
        x: 180,
        y: 0,
      });
      assert.equal(sp.accepted, true);

      const eastWallId = fort.wallByTag['E_C'].structureId;
      const coreHpBefore = room.getSnapshot().world.colony.coreHp;

      let wallDestroyed = false;
      let coreDamaged = false;
      for (let i = 0; i < 20; i++) {
        const res = room.stepColonySimulation(1000);
        if (res.destroyedStructureIds.includes(eastWallId)) {
          wallDestroyed = true;
        }
        if (room.getSnapshot().world.colony.coreHp < coreHpBefore) {
          coreDamaged = true;
          break;
        }
      }

      assert.equal(wallDestroyed, true, 'East wall must be destroyed first');
      assert.equal(coreDamaged, true, 'Enemy must enter through breach and damage Colony Core');
      const enemy = room.getThreatState().enemies[0];
      assert.equal(enemy.targetStructureId, 'colony_core');
      assert.ok(
        enemy.x < 120,
        `Enemy must advance inside the breached wall opening (x=${enemy.x} < 120)`
      );

      await room.flushAndClose();
    },
  },
  {
    id: 'AI-T11',
    name: 'Enemigo no queda atrapado en ciclos ni oscilaciones en perímetro en U con entrada en lado opuesto',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Anti-Cycle Labyrinth',
          seed: 'AI-SEED-11',
          preset: 'COMPACT',
          initialResources: { minerals: 2500, alloy: 2500, crystal: 500, energy: 500 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );

      // Build 3x3 fortress with only South-West (S_W) open, plus extra outer East baffle wing
      buildCorePerimeterFortress(room, { openGapTag: 'S_W', includeCorners: true });
      // Add an extra platform column at gx=2, gy=-1..1 with an East wall wing to form a deep pocket
      for (let gy = -1; gy <= 1; gy++) {
        const pos = buildGridToWorldCenter(2, gy);
        room.syncShipPosition(pos.worldX, pos.worldY);
        const pf = room.placeModularStructure({
          blueprintId: 'MODULAR_FLOOR',
          worldX: pos.worldX,
          worldY: pos.worldY,
        });
        assert.equal(pf.accepted, true);
      }
      // Put North & South walls on (2,-1) and (2,1) so enemy at (160, 0) is inside a U-pocket facing East
      const northWing = computeCanonicalEdgeGeometry(2, -1, 'NORTH');
      room.syncShipPosition(northWing.worldX, northWing.worldY);
      assert.equal(
        room.placeModularStructure({
          blueprintId: 'WALL_SEGMENT',
          worldX: northWing.worldX,
          worldY: northWing.worldY,
        }).accepted,
        true
      );
      const southWing = computeCanonicalEdgeGeometry(2, 1, 'SOUTH');
      room.syncShipPosition(southWing.worldX, southWing.worldY);
      assert.equal(
        room.placeModularStructure({
          blueprintId: 'WALL_SEGMENT',
          worldX: southWing.worldX,
          worldY: southWing.worldY,
        }).accepted,
        true
      );

      room.syncShipPosition(1200, 0);

      // Spawn SCOUT_DRONE deep inside the East U-pocket at (160, 0)
      const sp = room.spawnThreatEnemy({
        archetype: 'SCOUT_DRONE',
        x: 160,
        y: 0,
      });
      assert.equal(sp.accepted, true);

      const coreHpBefore = room.getSnapshot().world.colony.coreHp;
      let reachedCore = false;
      const visitedPositions: string[] = [];

      // Must escape U-pocket Eastward, wrap around to South-West entrance, and attack Core within 25s
      for (let step = 0; step < 25; step++) {
        room.stepColonySimulation(1000);
        const e = room.getThreatState().enemies[0];
        visitedPositions.push(`${Math.round(e.x)},${Math.round(e.y)}`);
        if (room.getSnapshot().world.colony.coreHp < coreHpBefore) {
          reachedCore = true;
          break;
        }
      }

      assert.equal(
        reachedCore,
        true,
        `Enemy must navigate out of U-pocket to S_W entrance without looping (trace=${visitedPositions.slice(-6).join(' -> ')})`
      );

      await room.flushAndClose();
    },
  },
  {
    id: 'AI-T12',
    name: 'Torretas defienden correctamente contra enemigos en brecha (consumen energía/munición, cero fuego amigo)',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Turret Defense Verification',
          seed: 'AI-SEED-12',
          preset: 'COMPACT',
          initialResources: { minerals: 2000, alloy: 2000, crystal: 400, energy: 400 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );

      const fort = buildCorePerimeterFortress(room);
      // Place generator + turret INSIDE the fortress on platforms (-1, 0) and (1, 0)
      room.syncShipPosition(-80, 0);
      const genRes = room.placeModularStructure({
        blueprintId: 'GENERATOR',
        worldX: -80,
        worldY: 0,
      });
      assert.equal(genRes.accepted, true);

      room.syncShipPosition(80, 0);
      const turretRes = room.placeModularStructure({
        blueprintId: 'TURRET',
        worldX: 80,
        worldY: 0,
      });
      assert.equal(turretRes.accepted, true);
      const turretId = turretRes.structure!.structureId;
      assert.equal(room.getSnapshot().world.structures[turretId].operationalState, 'ACTIVE');

      room.syncShipPosition(1200, 0);

      // Spawn SIEGE_CRUISER outside East wall trying to breach
      const sp = room.spawnThreatEnemy({
        archetype: 'SIEGE_CRUISER',
        x: 200,
        y: 0,
        hp: 100,
      });
      assert.equal(sp.accepted, true);

      const alloyBefore = room.getSnapshot().world.resources.alloy;
      const genHpBefore = room.getSnapshot().world.structures[genRes.structure!.structureId].hp;

      // Advance 5 seconds: turret must engage & destroy the breaching cruiser
      let totalShots = 0;
      for (let i = 0; i < 5; i++) {
        const rep = room.stepColonySimulation(1000);
        totalShots += rep.turretShotsCount;
      }

      assert.ok(totalShots >= 4, `Turret must fire repeatedly at breaching enemy (shots=${totalShots})`);
      assert.equal(room.getThreatState().enemies.length, 0, 'Turret must eliminate breaching enemy');
      assert.equal(
        room.getSnapshot().world.resources.alloy,
        alloyBefore - totalShots * FRONTIER_DEFENSE_CONFIG.DEFAULT_TURRET_AMMO_COST_PER_SHOT,
        'Turret must consume exact alloy ammo per shot'
      );
      // Verify zero friendly fire on allied generator or non-targeted walls
      assert.equal(
        room.getSnapshot().world.structures[genRes.structure!.structureId].hp,
        genHpBefore,
        'Turret must never deal friendly fire to allied structures'
      );
      assert.ok(
        room.getSnapshot().world.structures[fort.wallByTag['N_C'].structureId].hp ===
          room.getSnapshot().world.structures[fort.wallByTag['N_C'].structureId].maxHp
      );

      await room.flushAndClose();
    },
  },
  {
    id: 'AI-T13',
    name: 'Paredes destruidas tras brecha conservan su estado (eliminadas y paso abierto) tras guardar en IndexedDB y recargar',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Persistent Breach',
          seed: 'AI-SEED-13',
          preset: 'COMPACT',
          initialResources: { minerals: 2000, alloy: 2000, crystal: 400, energy: 400 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );

      const fort = buildCorePerimeterFortress(room, { wallHpOverride: 50 });
      const eastWallId = fort.wallByTag['E_C'].structureId;
      room.syncShipPosition(1200, 0);

      // Spawn SIEGE_CRUISER to breach E_C
      room.spawnThreatEnemy({
        archetype: 'SIEGE_CRUISER',
        x: 180,
        y: 0,
      });

      let destroyed = false;
      for (let i = 0; i < 10; i++) {
        const rep = room.stepColonySimulation(1000);
        if (rep.destroyedStructureIds.includes(eastWallId)) {
          destroyed = true;
          break;
        }
      }
      assert.equal(destroyed, true, 'East wall E_C must be destroyed before saving');
      assert.equal(room.getSnapshot().world.structures[eastWallId], undefined);

      const worldId = room.worldId;
      await room.flushAndClose();

      // Reload world from IndexedDB
      const reloaded = await OfflineFrontierRoom.openExisting(worldId, {
        persistence,
        autoSaveDebounceMs: 0,
      });

      assert.equal(reloaded.getSnapshot().world.schemaVersion, 2);
      assert.equal(
        reloaded.getSnapshot().world.structures[eastWallId],
        undefined,
        'Destroyed breach wall must remain deleted after IndexedDB reload'
      );

      // Verify a new enemy approaching from East immediately gets DIRECT_ROUTE through the persisted breach!
      const postReloadPlan = planEnemyNavigation(
        reloaded.getSnapshot().world,
        { x: 240, y: 0 },
        'colony_core'
      );
      assert.equal(
        postReloadPlan.mode,
        'DIRECT_ROUTE',
        'Persisted breach opening must remain physically passable as DIRECT_ROUTE after reload'
      );
      assert.equal(postReloadPlan.breachTargetId, null);

      // Also verify physical ship/enemy passage through the breach at x=120 has ZERO wall collision
      const passRes = reloaded.resolveShipPhysicsStep({
        prevX: 170,
        prevY: 0,
        targetX: 80,
        targetY: 0,
        vx: -90,
        vy: 0,
        includeAsteroids: false,
      });
      assert.equal(passRes.collided, false, 'Breach gap must remain physically open after reload');
      assert.ok(passRes.x <= 81, `Passage through persisted breach failed (x=${passRes.x})`);

      await reloaded.flushAndClose();
    },
  },
];

async function main(): Promise<void> {
  console.log(
    '=== FRONTIER OFFLINE — STAGE 5 AI, PRIORITIES & COLONY SIEGE VERIFICATION SUITE ===\n'
  );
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
      console.error(err);
    }
  }
  console.log(
    `\nStage 5 AI & Siege Suite Summary: ${passed}/${tests.length} passed, ${failed} failed.`
  );
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
