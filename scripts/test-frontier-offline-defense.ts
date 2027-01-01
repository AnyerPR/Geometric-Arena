/**
 * GEOMETRIC ARENA: FRONTIER — Etapa 5: Pruebas Automatizadas de Amenazas, Daño y Defensa Offline
 *
 * Valida con IndexedDB real (`fake-indexeddb`) + `FrontierOfflinePersistence` + `OfflineFrontierRoom`:
 *  DEF-T01: Integridad estructural, blindaje, daño sin HP negativo, destrucción y limpieza de estructura
 *  DEF-T02: Reparación atómica con coste no gratuito (estructura + Núcleo), rechazo sin recursos y anti-duplicado
 *  DEF-T03: Destrucción de generador/relé conectado actualiza red eléctrica (DISCONNECTED y 0 consumo)
 *  DEF-T04: Integridad de inventario al destruirse un STORAGE_DEPOT (rescate exacto sin pérdida ni duplicación)
 *  DEF-T05: Generación determinista en zona exterior, detección, aproximación y selección de objetivo válido
 *  DEF-T06: Ataque de enemigos en rango dañando muros, instalaciones y Núcleo de forma determinista
 *  DEF-T07: Enemigo recibe daño, muere limpiamente y desaparece (nunca vuelve a ser objetivo)
 *  DEF-T08: Torreta funcional (TURRET) con intervalo controlado independiente de FPS (60x16.67ms === 4x250ms, 0 disparos duplicados)
 *  DEF-T09: Consumo energético y de munición configurable de torretas y respeto estricto de NO_POWER, DISCONNECTED y DAMAGED
 *  DEF-T10: Límite máximo estricto de enemigos simultáneos (sin generación infinita)
 *  DEF-T11: Progresión de oleadas (preparación -> oleada 1 -> limpieza -> oleada 2 con escalado moderado)
 *  DEF-T12: Derrota del Núcleo de colonia (coreHp === 0) sin borrar el mundo y recuperación no destructiva
 *  DEF-T13: Persistencia IndexedDB tras recarga (HP, reparaciones, enemigos activos, oleada y PAUSED_WHILE_OFFLINE +12h)
 *  DEF-T14: Aislamiento entre dos mundos independientes + compatibilidad con mundos heredados sin threatState
 */

import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import {
  FRONTIER_BUILD_CONFIG,
  FRONTIER_COLONY_CONFIG,
  FRONTIER_DEFENSE_CONFIG,
  FrontierOfflinePersistence,
  OfflineFrontierRoom,
  buildGridToWorldCenter,
  getShipResourceAmount,
  getStructureArmor,
  type FrontierModularBlueprintId,
  type FrontierStructureRecord,
} from '../src/frontier';

type TestCase = {
  id: string;
  name: string;
  run: () => Promise<void>;
};

function createTestPersistence(idb?: InstanceType<typeof IDBFactory>) {
  const factory = idb ?? new IDBFactory();
  const dbName = 'geometric_arena_frontier_offline_stage5_test';
  const persistence = new FrontierOfflinePersistence({
    indexedDBFactory: factory,
    dbName,
  });
  return { factory, dbName, persistence };
}

function findValidBuildCell(
  room: OfflineFrontierRoom,
  blueprintId: FrontierModularBlueprintId,
  options?: {
    minRadiusCells?: number;
    maxRadiusCells?: number;
    predicate?: (gx: number, gy: number, wx: number, wy: number) => boolean;
  }
): { gridX: number; gridY: number; worldX: number; worldY: number } {
  const minR = options?.minRadiusCells ?? 2;
  const maxR = options?.maxRadiusCells ?? 5;
  const snap = room.getSnapshot();
  const shipX = snap.world.playerState.x;
  const shipY = snap.world.playerState.y;
  const baseGx = Math.round(shipX / FRONTIER_BUILD_CONFIG.GRID_CELL_PX);
  const baseGy = Math.round(shipY / FRONTIER_BUILD_CONFIG.GRID_CELL_PX);

  for (let r = minR; r <= maxR; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const gx = baseGx + dx;
        const gy = baseGy + dy;
        const pos = buildGridToWorldCenter(gx, gy);
        if (options?.predicate && !options.predicate(gx, gy, pos.worldX, pos.worldY)) {
          continue;
        }
        const prev = room.previewModularPlacement({
          blueprintId,
          worldX: pos.worldX,
          worldY: pos.worldY,
          rotationDeg: 0,
        });
        if (prev.valid) {
          return { gridX: gx, gridY: gy, worldX: pos.worldX, worldY: pos.worldY };
        }
      }
    }
  }
  throw new Error(`No valid build cell found for ${blueprintId}`);
}

function buildAtValidCell(
  room: OfflineFrontierRoom,
  blueprintId: FrontierModularBlueprintId,
  reqId: string,
  options?: {
    minRadiusCells?: number;
    maxRadiusCells?: number;
    predicate?: (gx: number, gy: number, wx: number, wy: number) => boolean;
  }
): FrontierStructureRecord {
  const cell = findValidBuildCell(room, blueprintId, options);
  const res = room.placeModularStructure({
    blueprintId,
    worldX: cell.worldX,
    worldY: cell.worldY,
    rotationDeg: 0,
    placementRequestId: reqId,
  });
  assert.equal(res.accepted, true, `Expected ${blueprintId} placement to succeed: ${res.message}`);
  assert.ok(res.structure, 'Expected constructed structure record');
  return res.structure;
}

const tests: TestCase[] = [
  {
    id: 'DEF-T01',
    name: 'Integridad estructural, blindaje, clamp >= 0 y destrucción limpia de estructura',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Bastion Alpha',
          seed: 'DEF-SEED-01',
          preset: 'COMPACT',
          initialResources: { minerals: 500, alloy: 500, crystal: 100, energy: 200 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );
      room.syncShipPosition(160, 0);

      // Build platform + wall segment on north edge
      const floor = buildAtValidCell(room, 'MODULAR_FLOOR', 'def01_floor');
      const wallRes = room.placeModularStructure({
        blueprintId: 'WALL_SEGMENT',
        worldX: floor.worldX!,
        worldY: floor.worldY! - FRONTIER_BUILD_CONFIG.GRID_CELL_PX / 2,
        rotationDeg: 0,
        placementRequestId: 'def01_wall',
      });
      assert.equal(wallRes.accepted, true, wallRes.message);
      const wall = wallRes.structure!;
      const wallArmor = getStructureArmor('WALL_SEGMENT');
      assert.equal(wallArmor, 3);
      assert.equal(wall.hp, wall.maxHp);

      // Apply moderate damage -> mitigated by armor (raw 23 - armor 3 = 20)
      const hit1 = room.applyStructureDamage(wall.structureId, 23);
      assert.equal(hit1.valid, true);
      assert.equal(hit1.armorApplied, 3);
      assert.equal(hit1.damageApplied, 20);
      assert.equal(hit1.hpAfter, wall.maxHp - 20);
      assert.equal(hit1.destroyed, false);

      // Apply massive overkill damage -> HP never negative, structure destroyed & cleaned up
      const hit2 = room.applyStructureDamage(wall.structureId, 99_999);
      assert.equal(hit2.valid, true);
      assert.equal(hit2.hpAfter, 0);
      assert.equal(hit2.destroyed, true);
      assert.equal(room.getSnapshot().world.structures[wall.structureId], undefined);
      assert.equal(room.getThreatState().totalStructuresLost, 1);

      // Further damage to destroyed structure is safely rejected
      const hit3 = room.applyStructureDamage(wall.structureId, 50);
      assert.equal(hit3.valid, false);

      await room.flushAndClose();
    },
  },
  {
    id: 'DEF-T02',
    name: 'Reparación atómica con coste no gratuito, rechazo sin materiales y deduplicación',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Repair Yard',
          seed: 'DEF-SEED-02',
          preset: 'COMPACT',
          initialResources: { minerals: 400, alloy: 400, crystal: 80, energy: 200 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );
      room.syncShipPosition(160, 0);

      const gen = buildAtValidCell(room, 'GENERATOR', 'def02_gen');

      // Full HP structure cannot be repaired
      const fullPreview = room.previewStructureRepair(gen.structureId);
      assert.equal(fullPreview.valid, false);
      assert.equal(fullPreview.reason, 'ALREADY_FULL_HP');

      // Damage generator by half
      const dmg = room.applyStructureDamage(gen.structureId, Math.floor(gen.maxHp / 2));
      assert.equal(dmg.destroyed, false);
      assert.ok(dmg.hpAfter < gen.maxHp);

      const preview = room.previewStructureRepair(gen.structureId);
      assert.equal(preview.valid, true);
      assert.equal(preview.affordable, true);
      const totalCost =
        (preview.cost.minerals ?? 0) +
        (preview.cost.alloy ?? 0) +
        (preview.cost.crystal ?? 0) +
        (preview.cost.energy ?? 0);
      assert.ok(totalCost > 0, 'Repair must NEVER be free');

      const minBefore = room.getSnapshot().world.resources.minerals;
      const alloyBefore = room.getSnapshot().world.resources.alloy;

      const rep1 = room.repairStructure({
        targetId: gen.structureId,
        repairRequestId: 'rep_req_1',
      });
      assert.equal(rep1.accepted, true, rep1.message);
      assert.equal(rep1.hpAfter, gen.maxHp);
      assert.equal(
        room.getSnapshot().world.resources.minerals,
        minBefore - (preview.cost.minerals ?? 0)
      );
      assert.equal(
        room.getSnapshot().world.resources.alloy,
        alloyBefore - (preview.cost.alloy ?? 0)
      );

      // Duplicate repairRequestId rejected even if damaged again
      room.applyStructureDamage(gen.structureId, 30);
      const dupRep = room.repairStructure({
        targetId: gen.structureId,
        repairRequestId: 'rep_req_1',
      });
      assert.equal(dupRep.accepted, false);
      assert.equal(dupRep.reason, 'DUPLICATE_REPAIR_REQUEST');

      // Drain ship resources -> repair must be rejected cleanly with zero negative resources
      const resNow = room.getSnapshot().world.resources;
      room.addResources({
        minerals: -resNow.minerals,
        alloy: -resNow.alloy,
        crystal: -resNow.crystal,
      });
      const poorRep = room.repairStructure({
        targetId: gen.structureId,
        repairRequestId: 'rep_req_poor',
      });
      assert.equal(poorRep.accepted, false);
      assert.equal(poorRep.reason, 'INSUFFICIENT_RESOURCES');
      assert.ok(room.getSnapshot().world.resources.minerals >= 0);
      assert.ok(room.getSnapshot().world.resources.alloy >= 0);

      // Also verify Colony Core repair works with resources
      room.addResources({ minerals: 100, alloy: 100, crystal: 20 });
      room.applyStructureDamage('colony_core', 204); // 204 - 4 armor = 200 dmg
      assert.equal(room.getSnapshot().world.colony.coreHp, 800);
      const coreRep = room.repairStructure({
        targetId: 'colony_core',
        repairRequestId: 'rep_core_1',
      });
      assert.equal(coreRep.accepted, true);
      assert.equal(room.getSnapshot().world.colony.coreHp, 1000);
      assert.equal(room.getSnapshot().world.colony.status, 'OPERATIONAL');

      await room.flushAndClose();
    },
  },
  {
    id: 'DEF-T03',
    name: 'Destrucción de generador/relé conectado actualiza red eléctrica inmediatamente',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Relay Grid Test',
          seed: 'DEF-SEED-03',
          preset: 'COMPACT',
          initialResources: { minerals: 600, alloy: 600, crystal: 150, energy: 250 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );

      // Move near edge of core radius (~640px) and place a GENERATOR relay
      room.syncShipPosition(640, 0);
      const relayGen = buildAtValidCell(room, 'GENERATOR', 'def03_relay', {
        minRadiusCells: 0,
        maxRadiusCells: 2,
        predicate: (_gx, _gy, wx, wy) => {
          const d = Math.hypot(wx, wy);
          return d >= 560 && d <= FRONTIER_COLONY_CONFIG.CORE_DIRECT_GRID_RADIUS_PX - 20;
        },
      });
      assert.equal(room.getSnapshot().world.structures[relayGen.structureId].operationalState, 'ACTIVE');

      // Move beyond direct core radius (>760px) but within relay radius (<=420px from relayGen) and build WORKSTATION
      room.syncShipPosition(relayGen.worldX! + 240, relayGen.worldY!);
      const remoteWs = buildAtValidCell(room, 'WORKSTATION', 'def03_ws', {
        minRadiusCells: 0,
        maxRadiusCells: 2,
        predicate: (_gx, _gy, wx, wy) => {
          const dCore = Math.hypot(wx, wy);
          const dRelay = Math.hypot(wx - relayGen.worldX!, wy - relayGen.worldY!);
          return (
            dCore > FRONTIER_COLONY_CONFIG.CORE_DIRECT_GRID_RADIUS_PX + 20 &&
            dRelay <= FRONTIER_COLONY_CONFIG.RELAY_GRID_RADIUS_PX - 30
          );
        },
      });

      const gridBefore = room.getColonyEnergyState();
      assert.equal(
        room.getSnapshot().world.structures[remoteWs.structureId].operationalState,
        'ACTIVE',
        'Remote workstation should be powered through relay generator'
      );
      assert.ok(gridBefore.connectedStructureIds.includes(remoteWs.structureId));

      // Destroy the relay generator -> remote workstation must immediately become DISCONNECTED
      const destroyed = room.applyStructureDamage(relayGen.structureId, 5000);
      assert.equal(destroyed.destroyed, true);
      assert.equal(room.getSnapshot().world.structures[relayGen.structureId], undefined);

      const gridAfter = room.getColonyEnergyState();
      assert.equal(
        room.getSnapshot().world.structures[remoteWs.structureId].operationalState,
        'DISCONNECTED'
      );
      assert.ok(gridAfter.disconnectedStructureIds.includes(remoteWs.structureId));
      // Disconnected facility must consume 0 energy (only core consumes 1.5/s)
      assert.equal(gridAfter.energyConsumedPerSec, FRONTIER_COLONY_CONFIG.CORE_BASE_CONSUMPTION_PER_SEC);

      await room.flushAndClose();
    },
  },
  {
    id: 'DEF-T04',
    name: 'Integridad de inventario al destruirse un STORAGE_DEPOT (conservación exacta)',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Depot Safety',
          seed: 'DEF-SEED-04',
          preset: 'COMPACT',
          initialResources: { minerals: 500, alloy: 500, crystal: 120, energy: 200 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );
      room.syncShipPosition(160, 0);

      const depot = buildAtValidCell(room, 'STORAGE_DEPOT', 'def04_depot');
      const shipMinBeforeDeposit = getShipResourceAmount(room.getSnapshot().world.resources, 'minerals');
      const shipAlloyBeforeDeposit = getShipResourceAmount(room.getSnapshot().world.resources, 'alloy');

      // Store resources in depot
      const tr1 = room.transferStorageResource({
        depotId: depot.structureId,
        resourceKey: 'minerals',
        amount: 75,
        direction: 'SHIP_TO_DEPOT',
      });
      const tr2 = room.transferStorageResource({
        depotId: depot.structureId,
        resourceKey: 'alloy',
        amount: 45,
        direction: 'SHIP_TO_DEPOT',
      });
      assert.equal(tr1.accepted, true);
      assert.equal(tr2.accepted, true);
      assert.equal(room.getColonyStorageSummary().totalUsed, 120);

      // Destroy depot in combat -> stored resources salvaged cleanly back to ship inventory
      const destroyRes = room.applyStructureDamage(depot.structureId, 5000);
      assert.equal(destroyRes.destroyed, true);
      assert.equal(destroyRes.salvagedItems.minerals, 75);
      assert.equal(destroyRes.salvagedItems.alloy, 45);

      // Exact conservation check (zero lost, zero duplicated, zero negative)
      assert.equal(
        getShipResourceAmount(room.getSnapshot().world.resources, 'minerals'),
        shipMinBeforeDeposit
      );
      assert.equal(
        getShipResourceAmount(room.getSnapshot().world.resources, 'alloy'),
        shipAlloyBeforeDeposit
      );
      assert.equal(room.getColonyStorageSummary().depotCount, 0);
      assert.equal(room.getColonyStorageSummary().totalUsed, 0);

      await room.flushAndClose();
    },
  },
  {
    id: 'DEF-T05',
    name: 'Generación en zona exterior, detección, aproximación y objetivo válido de enemigos',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Outer Perimeter',
          seed: 'DEF-SEED-05',
          preset: 'COMPACT',
          initialResources: { minerals: 400, alloy: 400, crystal: 80, energy: 200 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );
      room.syncShipPosition(160, 0);
      const gen = buildAtValidCell(room, 'GENERATOR', 'def05_gen');

      // Spawn enemy on outer ring
      const sp = room.spawnThreatEnemy({ archetype: 'SCOUT_DRONE', waveNumber: 1 });
      assert.equal(sp.accepted, true);
      assert.ok(sp.enemy);
      const initialDist = Math.hypot(sp.enemy.x, sp.enemy.y);
      assert.ok(
        initialDist >= FRONTIER_DEFENSE_CONFIG.DEFAULT_SPAWN_MIN_RADIUS_PX - 2 &&
          initialDist <= FRONTIER_DEFENSE_CONFIG.DEFAULT_SPAWN_MAX_RADIUS_PX + 2,
        `Enemy must spawn in outer zone ring, got ${initialDist}`
      );

      // Advance simulation 2 seconds -> enemy picks valid target and approaches
      room.stepColonySimulation(2000);
      const after = room.getThreatState().enemies[0];
      assert.ok(after);
      assert.ok(
        after.targetStructureId === 'colony_core' || after.targetStructureId === gen.structureId,
        `Enemy must select a valid structure or core, got ${after.targetStructureId}`
      );
      const distAfter = Math.hypot(after.x, after.y);
      assert.ok(distAfter < initialDist - 100, `Enemy should approach colony (${distAfter} < ${initialDist})`);

      await room.flushAndClose();
    },
  },
  {
    id: 'DEF-T06',
    name: 'Ataque enemigo en rango daña el Núcleo deterministamente sin atacar estructuras aisladas no bloqueantes',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Siege Test',
          seed: 'DEF-SEED-06',
          preset: 'COMPACT',
          initialResources: { minerals: 500, alloy: 500, crystal: 80, energy: 200 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );
      room.syncShipPosition(160, 0);
      const gen = buildAtValidCell(room, 'GENERATOR', 'def06_gen');
      // Move player outside detection range so enemy prioritizes Colony Core
      room.syncShipPosition(960, 0);

      // Spawn RAIDER_CORVETTE near Colony Core with unobstructed access
      const sp = room.spawnThreatEnemy({
        archetype: 'RAIDER_CORVETTE',
        x: 90,
        y: 0,
        waveNumber: 1,
      });
      assert.equal(sp.accepted, true);

      const coreHpBefore = room.getSnapshot().world.colony.coreHp;
      const genHpBefore = room.getSnapshot().world.structures[gen.structureId].hp;
      const step = room.stepColonySimulation(2000);
      assert.ok(step.enemyAttacksCount >= 1, 'Enemy in range must attack Colony Core');
      const coreHpAfter = room.getSnapshot().world.colony.coreHp;
      const genHpAfter = room.getSnapshot().world.structures[gen.structureId].hp;
      assert.ok(coreHpAfter < coreHpBefore, `Colony Core HP should decrease (${coreHpAfter} < ${coreHpBefore})`);
      assert.equal(genHpAfter, genHpBefore, 'Non-blocking isolated generator should remain untouched');

      await room.flushAndClose();
    },
  },
  {
    id: 'DEF-T07',
    name: 'Enemigo recibe daño, muere limpiamente y desaparece sin volver a ser objetivo',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Enemy Death Test',
          seed: 'DEF-SEED-07',
          preset: 'COMPACT',
        },
        { persistence, autoSaveDebounceMs: 0 }
      );

      const sp = room.spawnThreatEnemy({ archetype: 'SCOUT_DRONE', x: 300, y: 0, hp: 40 });
      assert.equal(sp.accepted, true);
      const enemyId = sp.enemy!.enemyId;

      const hit1 = room.damageEnemy(enemyId, 15);
      assert.equal(hit1.valid, true);
      assert.equal(hit1.hpAfter, 25);
      assert.equal(hit1.killed, false);

      const hit2 = room.damageEnemy(enemyId, 100);
      assert.equal(hit2.valid, true);
      assert.equal(hit2.hpAfter, 0);
      assert.equal(hit2.killed, true);

      // Cleanly removed
      assert.equal(room.getThreatState().enemies.length, 0);
      assert.equal(room.getThreatState().totalEnemiesDefeated, 1);

      // Damaging dead enemy again is rejected cleanly
      const hit3 = room.damageEnemy(enemyId, 10);
      assert.equal(hit3.valid, false);

      await room.flushAndClose();
    },
  },
  {
    id: 'DEF-T08',
    name: 'Torreta funcional (TURRET) con intervalo controlado independiente de FPS (0 disparos duplicados)',
    run: async () => {
      const { persistence: pA } = createTestPersistence();
      const { persistence: pB } = createTestPersistence();

      const setupWorld = async (persistence: FrontierOfflinePersistence) => {
        const room = await OfflineFrontierRoom.createNew(
          {
            name: 'Turret Determinism',
            seed: 'DEF-SEED-08',
            preset: 'COMPACT',
            initialResources: { minerals: 600, alloy: 600, crystal: 120, energy: 250 },
          },
          { persistence, autoSaveDebounceMs: 0 }
        );
        room.syncShipPosition(160, 0);
        // Add generator so grid has surplus
        buildAtValidCell(room, 'GENERATOR', 'def08_gen');
        const turret = buildAtValidCell(room, 'TURRET', 'def08_turret');
        // Spawn resilient enemy inside turret firing range (180px away, HP 120)
        const enemy = room.spawnThreatEnemy({
          archetype: 'SIEGE_CRUISER',
          x: turret.worldX! + 180,
          y: turret.worldY!,
          hp: 120,
        });
        assert.equal(enemy.accepted, true);
        return { room, turretId: turret.structureId, enemyId: enemy.enemy!.enemyId };
      };

      // World A: 120 frames of 16.6667ms (= 2000ms total)
      const worldA = await setupWorld(pA);
      let shotsA = 0;
      for (let f = 0; f < 120; f++) {
        const rep = worldA.room.stepColonySimulation(2000 / 120);
        shotsA += rep.turretShotsCount;
      }

      // World B: 2 coarse steps of 1000ms (= 2000ms total)
      const worldB = await setupWorld(pB);
      let shotsB = 0;
      shotsB += worldB.room.stepColonySimulation(1000).turretShotsCount;
      shotsB += worldB.room.stepColonySimulation(1000).turretShotsCount;

      // With 1000ms cooldown over 2000ms: fires at t=250ms and t=1250ms -> EXACTLY 2 shots!
      assert.equal(shotsA, 2, `Expected exactly 2 shots in 60fps mode, got ${shotsA}`);
      assert.equal(shotsB, 2, `Expected exactly 2 shots in coarse mode, got ${shotsB}`);
      assert.equal(
        worldA.room.getSnapshot().world.structures[worldA.turretId].turret?.totalShotsFired,
        worldB.room.getSnapshot().world.structures[worldB.turretId].turret?.totalShotsFired
      );
      assert.equal(
        worldA.room.getThreatState().enemies[0]?.hp,
        worldB.room.getThreatState().enemies[0]?.hp
      );
      assert.equal(
        worldA.room.getColonyEnergyState().energyReserve,
        worldB.room.getColonyEnergyState().energyReserve
      );

      // Step enough to kill the enemy, then verify turret NEVER fires at dead/non-existent enemies
      worldA.room.stepColonySimulation(6000);
      assert.equal(worldA.room.getThreatState().enemies.length, 0);
      const shotsBeforeIdle =
        worldA.room.getSnapshot().world.structures[worldA.turretId].turret?.totalShotsFired ?? 0;
      const idleStep = worldA.room.stepColonySimulation(3000);
      assert.equal(idleStep.turretShotsCount, 0);
      assert.equal(
        worldA.room.getSnapshot().world.structures[worldA.turretId].turret?.totalShotsFired,
        shotsBeforeIdle
      );

      await worldA.room.flushAndClose();
      await worldB.room.flushAndClose();
    },
  },
  {
    id: 'DEF-T09',
    name: 'Torreta consume energía y munición configurable y respeta NO_POWER, DISCONNECTED y DAMAGED',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Turret Constraints',
          seed: 'DEF-SEED-09',
          preset: 'COMPACT',
          initialResources: { minerals: 600, alloy: 500, crystal: 120, energy: 250 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );
      room.configureThreatSettings({
        turretEnergyPerShot: 5,
        turretAmmoResourceKey: 'alloy',
        turretAmmoCostPerShot: 2,
      });

      room.syncShipPosition(160, 0);
      buildAtValidCell(room, 'GENERATOR', 'def09_gen');
      const turret = buildAtValidCell(room, 'TURRET', 'def09_turret');

      // Spawn target within turret range
      const sp = room.spawnThreatEnemy({
        archetype: 'SIEGE_CRUISER',
        x: turret.worldX! + 200,
        y: turret.worldY!,
        hp: 200,
      });
      assert.equal(sp.accepted, true);

      // 1. Active turret fires -> consumes exact energy + alloy ammo
      const alloyBefore = room.getSnapshot().world.resources.alloy;
      const reserveBefore = room.getColonyEnergyState().energyReserve;
      const step1 = room.stepColonySimulation(250);
      assert.equal(step1.turretShotsCount, 1);
      assert.equal(room.getSnapshot().world.resources.alloy, alloyBefore - 2);
      assert.ok(
        room.getColonyEnergyState().energyReserve < reserveBefore,
        'Energy reserve should reflect turret shot energy draw'
      );

      // 2. Deplete energy reserve -> turret switches to NO_POWER and CANNOT fire
      room.setColonyEnergyReserve(0);
      // Remove generator so reserve stays at 0 (core 2.0 - 1.5 - turret 3.0 = deficit)
      const genId = Object.values(room.getSnapshot().world.structures).find(
        (s) => s.kind === 'GENERATOR'
      )!.structureId;
      room.removeStructure(genId);
      room.setColonyEnergyReserve(0);
      assert.equal(room.getSnapshot().world.structures[turret.structureId].operationalState, 'NO_POWER');
      const stepNoPower = room.stepColonySimulation(1500);
      assert.equal(stepNoPower.turretShotsCount, 0);
      assert.equal(
        room.getSnapshot().world.structures[turret.structureId].turret?.lastShotBlockReason,
        'NO_POWER'
      );

      // 3. Restore energy, set turret DAMAGED (0 HP via setStructureHp) -> CANNOT fire
      room.setColonyEnergyReserve(100);
      room.setStructureHp(turret.structureId, 0);
      assert.equal(room.getSnapshot().world.structures[turret.structureId].operationalState, 'DAMAGED');
      const stepDamaged = room.stepColonySimulation(1500);
      assert.equal(stepDamaged.turretShotsCount, 0);
      assert.equal(
        room.getSnapshot().world.structures[turret.structureId].turret?.lastShotBlockReason,
        'DAMAGED'
      );

      // 4. Repair turret, deplete alloy ammo -> blocked by NO_AMMO
      const rep = room.repairStructure({ targetId: turret.structureId });
      assert.equal(rep.accepted, true);
      const curAlloy = room.getSnapshot().world.resources.alloy;
      room.addResources({ alloy: -curAlloy });
      const stepNoAmmo = room.stepColonySimulation(1500);
      assert.equal(stepNoAmmo.turretShotsCount, 0);
      assert.equal(
        room.getSnapshot().world.structures[turret.structureId].turret?.lastShotBlockReason,
        'NO_AMMO'
      );

      // 5. Build a DISCONNECTED turret far outside core radius (>850px) -> CANNOT fire
      room.addResources({ minerals: 200, alloy: 200, crystal: 40 });
      room.syncShipPosition(920, 0);
      const remoteTurret = buildAtValidCell(room, 'TURRET', 'def09_remote_turret', {
        minRadiusCells: 0,
        maxRadiusCells: 2,
        predicate: (_gx, _gy, wx, wy) => Math.hypot(wx, wy) > FRONTIER_COLONY_CONFIG.CORE_DIRECT_GRID_RADIUS_PX + 80,
      });
      assert.equal(
        room.getSnapshot().world.structures[remoteTurret.structureId].operationalState,
        'DISCONNECTED'
      );
      room.spawnThreatEnemy({
        archetype: 'SCOUT_DRONE',
        x: remoteTurret.worldX! + 120,
        y: remoteTurret.worldY!,
      });
      // Advance 1 tick and confirm remote turret never fired
      room.stepColonySimulation(1250);
      assert.equal(
        room.getSnapshot().world.structures[remoteTurret.structureId].turret?.totalShotsFired,
        0
      );
      assert.equal(
        room.getSnapshot().world.structures[remoteTurret.structureId].turret?.lastShotBlockReason,
        'DISCONNECTED'
      );

      await room.flushAndClose();
    },
  },
  {
    id: 'DEF-T10',
    name: 'Límite máximo estricto de enemigos simultáneos (sin generación infinita)',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Cap Guard',
          seed: 'DEF-SEED-10',
          preset: 'COMPACT',
        },
        { persistence, autoSaveDebounceMs: 0 }
      );
      room.configureThreatSettings({
        maxSimultaneousEnemies: 3,
        baseWaveEnemyCount: 6,
        maxEnemiesPerWave: 6,
        prepDurationMs: 1000,
      });

      // Trigger wave and advance 20s -> simultaneous count must NEVER exceed 3
      room.triggerNextWaveNow();
      for (let i = 0; i < 20; i++) {
        room.stepColonySimulation(1000);
        const count = room.getThreatState().enemies.length;
        assert.ok(count <= 3, `Simultaneous enemy count (${count}) exceeded cap (3)`);
      }
      assert.equal(room.getThreatState().enemies.length, 3);

      // Manual spawn beyond cap is also strictly rejected
      const extra = room.spawnThreatEnemy({ archetype: 'SCOUT_DRONE' });
      assert.equal(extra.accepted, false);
      assert.equal(extra.reason, 'MAX_ENEMIES_REACHED');

      await room.flushAndClose();
    },
  },
  {
    id: 'DEF-T11',
    name: 'Progresión de oleadas controlada (prep -> oleada 1 -> limpieza -> oleada 2 con escalado)',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Wave Escalation',
          seed: 'DEF-SEED-11',
          preset: 'COMPACT',
        },
        { persistence, autoSaveDebounceMs: 0 }
      );
      room.configureThreatSettings({
        prepDurationMs: 2000,
        waveIntervalMs: 3000,
        baseWaveEnemyCount: 2,
        enemiesPerWaveIncrement: 1,
        maxEnemiesPerWave: 5,
        maxSimultaneousEnemies: 5,
      });

      assert.equal(room.getThreatState().phase, 'PREP');
      assert.equal(room.getThreatState().waveNumber, 0);

      // Advance 1s (still PREP)
      room.stepColonySimulation(1000);
      assert.equal(room.getThreatState().phase, 'PREP');

      // Advance 1.5s -> Wave 1 starts automatically
      const w1Start = room.stepColonySimulation(1500);
      assert.equal(w1Start.waveStarted, 1);
      assert.equal(room.getThreatState().phase, 'ACTIVE');
      assert.equal(room.getThreatState().waveNumber, 1);

      // Let all 2 wave-1 enemies finish spawning
      room.stepColonySimulation(2500);
      const w1Enemies = room.getThreatState().enemies;
      assert.equal(w1Enemies.length, 2);
      assert.equal(room.getThreatState().remainingToSpawnInWave, 0);

      // Defeat all wave-1 enemies -> returns to PREP with countdown to wave 2
      for (const e of w1Enemies) {
        room.damageEnemy(e.enemyId, 999);
      }
      assert.equal(room.getThreatState().phase, 'PREP');
      assert.equal(room.getThreatState().totalEnemiesDefeated, 2);

      // Advance 3.5s -> Wave 2 starts automatically with 3 enemies (2 + 1 increment)
      const w2Start = room.stepColonySimulation(3500);
      assert.equal(w2Start.waveStarted, 2);
      assert.equal(room.getThreatState().waveNumber, 2);
      room.stepColonySimulation(4000);
      assert.equal(room.getThreatState().enemies.length, 3);

      await room.flushAndClose();
    },
  },
  {
    id: 'DEF-T12',
    name: 'Derrota del Núcleo (coreHp === 0) sin borrar el mundo y recuperación no destructiva',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Fallen Haven',
          seed: 'DEF-SEED-12',
          preset: 'COMPACT',
          initialResources: { minerals: 500, alloy: 500, crystal: 100, energy: 200 },
        },
        { persistence, autoSaveDebounceMs: 0 }
      );
      room.syncShipPosition(160, 0);
      const gen = buildAtValidCell(room, 'GENERATOR', 'def12_gen');
      room.triggerNextWaveNow();

      // Deal lethal damage to Colony Core
      const lethal = room.applyStructureDamage('colony_core', 5000);
      assert.equal(lethal.destroyed, true);
      assert.equal(lethal.defeatTriggered, true);
      assert.equal(room.getSnapshot().world.colony.coreHp, 0);
      assert.equal(room.getSnapshot().world.colony.status, 'DEFEATED');
      assert.equal(room.getThreatState().phase, 'DEFEATED');

      // World & surviving structures are NEVER wiped!
      assert.ok(room.getSnapshot().world.structures[gen.structureId], 'Surviving structure must remain');
      const worldId = room.worldId;
      await room.flushAndClose();

      // Reload from IndexedDB -> world still exists with DEFEATED state intact
      const reloaded = await OfflineFrontierRoom.openExisting(worldId, {
        persistence,
        autoSaveDebounceMs: 0,
      });
      assert.equal(reloaded.getSnapshot().world.colony.coreHp, 0);
      assert.equal(reloaded.getSnapshot().world.colony.status, 'DEFEATED');
      assert.equal(reloaded.getThreatState().defeatTriggered, true);
      assert.ok(reloaded.getSnapshot().world.structures[gen.structureId]);

      // Non-destructive emergency recovery restores Core to 50% HP and resumes PREP
      const rec = reloaded.recoverColonyCore({ repairRequestId: 'rec_1' });
      assert.equal(rec.accepted, true, rec.message);
      assert.equal(reloaded.getSnapshot().world.colony.coreHp, 500);
      assert.equal(reloaded.getThreatState().defeatTriggered, false);
      assert.equal(reloaded.getThreatState().phase, 'PREP');
      assert.equal(reloaded.getThreatState().enemies.length, 0);

      await reloaded.flushAndClose();
    },
  },
  {
    id: 'DEF-T13',
    name: 'Persistencia IndexedDB tras recarga (daño, enemigos activos, oleada y PAUSED_WHILE_OFFLINE +12h)',
    run: async () => {
      const { persistence } = createTestPersistence();
      let fakeNow = 1_700_000_000_000;
      const room = await OfflineFrontierRoom.createNew(
        {
          name: 'Persistent Siege',
          seed: 'DEF-SEED-13',
          preset: 'COMPACT',
          initialResources: { minerals: 600, alloy: 600, crystal: 120, energy: 200 },
        },
        { persistence, autoSaveDebounceMs: 0, nowMs: () => fakeNow }
      );
      room.syncShipPosition(160, 0);
      const gen = buildAtValidCell(room, 'GENERATOR', 'def13_gen');
      const turret = buildAtValidCell(room, 'TURRET', 'def13_turret');

      // Damage generator, start wave 1, step 2s so enemies move & take turret fire
      room.applyStructureDamage(gen.structureId, 41); // 41 - 1 armor = 40 dmg
      room.triggerNextWaveNow();
      room.stepColonySimulation(2000);

      const savedGenHp = room.getSnapshot().world.structures[gen.structureId].hp;
      const savedThreat = room.getThreatState();
      const savedCoreHp = room.getSnapshot().world.colony.coreHp;
      const savedSimClock = room.getColonyEnergyState().simulationClockMs;
      assert.ok(savedThreat.enemies.length >= 1);
      assert.equal(savedThreat.waveNumber, 1);
      assert.equal(savedThreat.phase, 'ACTIVE');

      const worldId = room.worldId;
      await room.flushAndClose();

      // Advance real wall-clock by +12 hours while offline!
      fakeNow += 12 * 60 * 60 * 1000;

      const reloaded = await OfflineFrontierRoom.openExisting(worldId, {
        persistence,
        autoSaveDebounceMs: 0,
        nowMs: () => fakeNow,
      });

      // Exact state preserved; ZERO offline combat simulated (PAUSED_WHILE_OFFLINE)
      assert.equal(reloaded.getSnapshot().world.structures[gen.structureId].hp, savedGenHp);
      assert.equal(reloaded.getSnapshot().world.colony.coreHp, savedCoreHp);
      assert.equal(reloaded.getColonyEnergyState().simulationClockMs, savedSimClock);
      const reloadedThreat = reloaded.getThreatState();
      assert.equal(reloadedThreat.offlinePolicy, 'PAUSED_WHILE_OFFLINE');
      assert.equal(reloadedThreat.waveNumber, 1);
      assert.equal(reloadedThreat.phase, 'ACTIVE');
      assert.equal(reloadedThreat.enemies.length, savedThreat.enemies.length);
      assert.equal(reloadedThreat.enemies[0].enemyId, savedThreat.enemies[0].enemyId);
      assert.equal(reloadedThreat.enemies[0].x, savedThreat.enemies[0].x);
      assert.equal(reloadedThreat.enemies[0].y, savedThreat.enemies[0].y);
      assert.equal(reloadedThreat.enemies[0].hp, savedThreat.enemies[0].hp);
      assert.ok(reloaded.getSnapshot().world.structures[turret.structureId].turret);

      await reloaded.flushAndClose();
    },
  },
  {
    id: 'DEF-T14',
    name: 'Aislamiento entre dos mundos independientes y compatibilidad con mundos sin threatState',
    run: async () => {
      const { persistence } = createTestPersistence();
      const worldA = await OfflineFrontierRoom.createNew(
        { name: 'World A Siege', seed: 'DEF-ISO-A', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 0 }
      );
      const worldB = await OfflineFrontierRoom.createNew(
        { name: 'World B Peace', seed: 'DEF-ISO-B', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 0 }
      );

      // Trigger wave & damage core in World A only
      worldA.triggerNextWaveNow();
      worldA.applyStructureDamage('colony_core', 404);
      await worldA.flushAndClose();

      // World B remains completely untouched
      assert.equal(worldB.getSnapshot().world.colony.coreHp, 1000);
      assert.equal(worldB.getThreatState().waveNumber, 0);
      assert.equal(worldB.getThreatState().enemies.length, 0);
      await worldB.flushAndClose();

      // Verify backwards compatibility: a world saved without threatState loads cleanly with schemaVersion=2
      const bundleB = await persistence.loadWorld(worldB.worldId);
      delete bundleB.world.colony.threatState;
      bundleB.world.worldRevision += 1;
      await persistence.saveWorld(bundleB);

      const legacyRoom = await OfflineFrontierRoom.openExisting(worldB.worldId, {
        persistence,
        autoSaveDebounceMs: 0,
      });
      assert.equal(legacyRoom.getSnapshot().world.schemaVersion, 2);
      assert.equal(legacyRoom.getThreatState().phase, 'PREP');
      assert.equal(legacyRoom.getThreatState().offlinePolicy, 'PAUSED_WHILE_OFFLINE');
      await legacyRoom.flushAndClose();
    },
  },
];

async function main(): Promise<void> {
  console.log('=== FRONTIER OFFLINE — STAGE 5 DEFENSE, DAMAGE & THREATS VERIFICATION SUITE ===\n');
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
  console.log(`\nStage 5 Defense Suite Summary: ${passed}/${tests.length} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
