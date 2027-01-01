/**
 * GEOMETRIC ARENA: FRONTIER — Etapa 4: Pruebas Automatizadas de Energía y Administración de Colonia Offline
 *
 * Valida con IndexedDB real (`fake-indexeddb`) + `FrontierOfflinePersistence` + `OfflineFrontierRoom`:
 *  COL-T01: Producción energética determinista, independiente de FPS, con tope de capacidad y pausa
 *  COL-T02: Consumo del núcleo e instalaciones activas y balance neto exacto
 *  COL-T03: Déficit energético, estado SIN ENERGÍA (NO_POWER) y recuperación al instalar generador
 *  COL-T04: Red eléctrica por proximidad y relé por generador (desconectado = 0 consumo, avería y cero duplicados)
 *  COL-T05: Capacidad real de almacenes (STORAGE_DEPOT) y rechazo por espacio insuficiente
 *  COL-T06: Transferencias atómicas Nave <-> Almacén, conservación sin negativos y rescate al desmantelar
 *  COL-T07: Fabricación válida en WORKSTATION (aleación y componentes personalizados)
 *  COL-T08: Fabricación rechazada por recursos insuficientes (cero mutación)
 *  COL-T09: Fabricación rechazada por energía insuficiente en reserva de colonia (cero mutación)
 *  COL-T10: Prevención de duplicados en fabricación (craftRequestId) y transferencias (transferRequestId)
 *  COL-T11: Persistencia IndexedDB, recuperación tras recarga y política explícita PAUSED_WHILE_OFFLINE (+10h sin duplicación)
 *  COL-T12: Aislamiento entre dos mundos independientes y protección StaleWorldRevisionError
 */

import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import {
  FRONTIER_BUILD_CONFIG,
  FRONTIER_COLONY_CONFIG,
  FRONTIER_WORKSTATION_RECIPES,
  FrontierOfflinePersistence,
  OfflineFrontierRoom,
  StaleWorldRevisionError,
  buildGridToWorldCenter,
  cloneOfflineWorldBundle,
  getShipResourceAmount,
  type FrontierModularBlueprintId,
} from '../src/frontier';

type TestCase = {
  id: string;
  name: string;
  run: () => Promise<void>;
};

function createTestPersistence(idb?: InstanceType<typeof IDBFactory>) {
  const factory = idb ?? new IDBFactory();
  const dbName = 'geometric_arena_frontier_offline_stage4_test';
  const persistence = new FrontierOfflinePersistence({
    indexedDBFactory: factory,
    dbName,
  });
  return { factory, dbName, persistence };
}

/**
 * Deterministic helper: finds `count` valid grid cells near the ship's current position
 * for a given modular blueprint, optionally filtering by custom predicate.
 */
function findValidBuildCells(
  room: OfflineFrontierRoom,
  blueprintId: FrontierModularBlueprintId,
  count: number = 1,
  options?: {
    excludeKeys?: Set<string>;
    maxRadiusCells?: number;
    filter?: (cell: { gridX: number; gridY: number; worldX: number; worldY: number }) => boolean;
  }
): Array<{ gridX: number; gridY: number; worldX: number; worldY: number }> {
  const snap = room.getSnapshot();
  const baseGridX = Math.round(snap.world.playerState.x / FRONTIER_BUILD_CONFIG.GRID_CELL_PX);
  const baseGridY = Math.round(snap.world.playerState.y / FRONTIER_BUILD_CONFIG.GRID_CELL_PX);
  const excludeKeys = options?.excludeKeys ?? new Set<string>();
  const maxRadius = options?.maxRadiusCells ?? 5;
  const found: Array<{ gridX: number; gridY: number; worldX: number; worldY: number }> = [];

  for (let radius = 0; radius <= maxRadius && found.length < count; radius++) {
    for (let dy = -radius; dy <= radius && found.length < count; dy++) {
      for (let dx = -radius; dx <= radius && found.length < count; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const gx = baseGridX + dx;
        const gy = baseGridY + dy;
        const key = `${gx},${gy}`;
        if (excludeKeys.has(key)) continue;
        const pos = buildGridToWorldCenter(gx, gy);
        const candidate = { gridX: gx, gridY: gy, worldX: pos.worldX, worldY: pos.worldY };
        if (options?.filter && !options.filter(candidate)) continue;
        const preview = room.previewModularPlacement({
          blueprintId,
          worldX: pos.worldX,
          worldY: pos.worldY,
          rotationDeg: 0,
        });
        if (preview.valid) {
          found.push(candidate);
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
    id: 'COL-T01',
    name: 'Producción energética determinista, independiente de FPS, con tope de capacidad y pausa',
    run: async () => {
      const p1 = createTestPersistence();
      const p2 = createTestPersistence();

      const room60Fps = await OfflineFrontierRoom.createNew(
        { name: 'Colonia 60FPS', seed: 'COL-T01-DET', preset: 'COMPACT' },
        { persistence: p1.persistence, autoSaveDebounceMs: 5000 }
      );
      const room1Hz = await OfflineFrontierRoom.createNew(
        { name: 'Colonia 1Hz', seed: 'COL-T01-DET', preset: 'COMPACT' },
        { persistence: p2.persistence, autoSaveDebounceMs: 5000 }
      );

      room60Fps.addResources({ minerals: 200, alloy: 200, crystal: 50 });
      room1Hz.addResources({ minerals: 200, alloy: 200, crystal: 50 });

      // Place identical connected GENERATOR (+6.0 E/s, +60 cap => +8.0 prod, -1.5 cons, +6.5 net, cap 180)
      const cell = findValidBuildCells(room60Fps, 'GENERATOR', 1)[0];
      const g1 = room60Fps.placeModularStructure({
        blueprintId: 'GENERATOR',
        worldX: cell.worldX,
        worldY: cell.worldY,
      });
      const g2 = room1Hz.placeModularStructure({
        blueprintId: 'GENERATOR',
        worldX: cell.worldX,
        worldY: cell.worldY,
      });
      assert.equal(g1.accepted, true);
      assert.equal(g2.accepted, true);

      const before1 = room60Fps.getColonyEnergyState();
      assert.equal(before1.energyProducedPerSec, 8);
      assert.equal(before1.energyConsumedPerSec, 1.5);
      assert.equal(before1.energyNetPerSec, 6.5);
      assert.equal(before1.energyReserveCapacity, 180);
      assert.equal(before1.energyReserve, FRONTIER_COLONY_CONFIG.INITIAL_ENERGY_RESERVE);
      assert.equal(before1.generatorCount, 1);
      assert.equal(before1.activeGeneratorCount, 1);

      // Advance exactly 4 seconds: 240 steps of 16.6666667ms vs 4 steps of 1000ms
      for (let i = 0; i < 240; i++) {
        room60Fps.stepColonySimulation(4000 / 240);
      }
      for (let i = 0; i < 4; i++) {
        room1Hz.stepColonySimulation(1000);
      }

      const after60 = room60Fps.getColonyEnergyState();
      const after1 = room1Hz.getColonyEnergyState();

      // 80 + 6.5 * 4 = 106 E exact in both regardless of FPS
      assert.equal(after60.energyReserve, 106);
      assert.equal(after1.energyReserve, 106);
      assert.equal(after60.simulationClockMs, 4000);
      assert.equal(after1.simulationClockMs, 4000);

      // Pause stops energy generation & simulation clock completely
      room1Hz.setSimulationPaused(true);
      const pausedStep = room1Hz.stepColonySimulation(5000);
      assert.equal(pausedStep.paused, true);
      assert.equal(pausedStep.ticksExecuted, 0);
      assert.equal(room1Hz.getColonyEnergyState().energyReserve, 106);
      assert.equal(room1Hz.getColonyEnergyState().simulationClockMs, 4000);

      // Resume and run 60 seconds: reserve must cap strictly at 180 (never unlimited)
      room1Hz.setSimulationPaused(false);
      room1Hz.stepColonySimulation(60_000);
      const capped = room1Hz.getColonyEnergyState();
      assert.equal(capped.energyReserve, 180);
      assert.equal(capped.energyReserveCapacity, 180);
      assert.equal(capped.simulationClockMs, 64_000);

      await room60Fps.flushAndClose();
      await room1Hz.flushAndClose();
    },
  },

  {
    id: 'COL-T02',
    name: 'Consumo del núcleo e instalaciones activas y balance neto exacto',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Colonia Consumo', seed: 'COL-T02-CONS', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 5000 }
      );

      // Core baseline: +2.0 E/s prod, -1.5 E/s cons, net +0.5 E/s
      const base = room.getColonyEnergyState();
      assert.equal(base.energyProducedPerSec, 2);
      assert.equal(base.energyConsumedPerSec, 1.5);
      assert.equal(base.energyNetPerSec, 0.5);
      assert.equal(base.gridStatus, 'SURPLUS');

      room.addResources({ minerals: 300, alloy: 300, crystal: 100 });
      const cells = findValidBuildCells(room, 'WORKSTATION', 3);

      // Add connected STORAGE_DEPOT (-1.0 E/s) and WORKSTATION (-2.0 E/s) and MODULAR_FLOOR (passive 0 E/s)
      const depotRes = room.placeModularStructure({
        blueprintId: 'STORAGE_DEPOT',
        worldX: cells[0].worldX,
        worldY: cells[0].worldY,
      });
      const wsRes = room.placeModularStructure({
        blueprintId: 'WORKSTATION',
        worldX: cells[1].worldX,
        worldY: cells[1].worldY,
      });
      const floorRes = room.placeModularStructure({
        blueprintId: 'MODULAR_FLOOR',
        worldX: cells[2].worldX,
        worldY: cells[2].worldY,
      });

      assert.equal(depotRes.accepted, true);
      assert.equal(wsRes.accepted, true);
      assert.equal(floorRes.accepted, true);

      const grid = room.getColonyEnergyState();
      // 1.5 (core) + 1.0 (depot) + 2.0 (workstation) + 0 (floor) = 4.5 E/s
      assert.equal(grid.energyProducedPerSec, 2);
      assert.equal(grid.energyConsumedPerSec, 4.5);
      assert.equal(grid.energyNetPerSec, -2.5);
      assert.equal(grid.gridStatus, 'DEFICIT');
      assert.equal(grid.connectedFacilityCount, 2);
      assert.equal(grid.disconnectedFacilityCount, 0);

      // Reserve drains by exactly 2.5 E/s * 2s = 5 E (80 -> 75)
      room.stepColonySimulation(2000);
      assert.equal(room.getColonyEnergyState().energyReserve, 75);

      await room.flushAndClose();
    },
  },

  {
    id: 'COL-T03',
    name: 'Déficit energético, estado SIN ENERGÍA (NO_POWER) y recuperación al instalar generador',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Colonia Deficit', seed: 'COL-T03-DEF', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 5000 }
      );

      room.addResources({ minerals: 400, alloy: 400, crystal: 100 });
      const cells = findValidBuildCells(room, 'WORKSTATION', 3);

      const ws = room.placeModularStructure({
        blueprintId: 'WORKSTATION',
        worldX: cells[0].worldX,
        worldY: cells[0].worldY,
      });
      const depot = room.placeModularStructure({
        blueprintId: 'STORAGE_DEPOT',
        worldX: cells[1].worldX,
        worldY: cells[1].worldY,
      });
      assert.equal(ws.accepted, true);
      assert.equal(depot.accepted, true);

      // Lower reserve to 5 E under -2.5 E/s deficit -> depletes in 2s
      room.setColonyEnergyReserve(5);
      const stepDeplete = room.stepColonySimulation(3000);
      assert.equal(stepDeplete.gridStatusChanged, true);

      const depleted = room.getColonyEnergyState();
      assert.equal(depleted.energyReserve, 0);
      assert.equal(depleted.gridStatus, 'DEPLETED');
      assert.equal(depleted.unpoweredFacilityCount, 2);

      const snapDepleted = room.getSnapshot();
      assert.equal(snapDepleted.world.structures[ws.structure!.structureId].operationalState, 'NO_POWER');
      assert.equal(snapDepleted.world.structures[depot.structure!.structureId].operationalState, 'NO_POWER');

      // Workstation cannot craft while NO_POWER
      const blockedCraft = room.craftAtWorkstation({ recipeId: 'REFINE_ALLOY_BATCH' });
      assert.equal(blockedCraft.accepted, false);
      assert.equal(blockedCraft.reason, 'WORKSTATION_NO_POWER');

      // Install a connected GENERATOR (+6.0 E/s -> net becomes +3.5 E/s -> SURPLUS)
      const gen = room.placeModularStructure({
        blueprintId: 'GENERATOR',
        worldX: cells[2].worldX,
        worldY: cells[2].worldY,
      });
      assert.equal(gen.accepted, true);

      const recoveredNow = room.getColonyEnergyState();
      assert.equal(recoveredNow.energyNetPerSec, 3.5);
      assert.equal(recoveredNow.gridStatus, 'SURPLUS');
      assert.equal(recoveredNow.unpoweredFacilityCount, 0);

      // Advance 4s -> reserve grows from 0 to 14 E and workstation operates again
      room.stepColonySimulation(4000);
      assert.equal(room.getColonyEnergyState().energyReserve, 14);
      assert.equal(
        room.getSnapshot().world.structures[ws.structure!.structureId].operationalState,
        'ACTIVE'
      );

      const recoveredCraft = room.craftAtWorkstation({ recipeId: 'REFINE_ALLOY_BATCH' });
      assert.equal(recoveredCraft.accepted, true);
      assert.equal(recoveredCraft.energyReserveAfter, 4);

      await room.flushAndClose();
    },
  },

  {
    id: 'COL-T04',
    name: 'Red eléctrica por proximidad y relé por generador (desconectado = 0 consumo, avería y cero duplicados)',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Colonia Red', seed: 'COL-T04-GRID', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 5000 }
      );
      room.addResources({ minerals: 500, alloy: 500, crystal: 120 });

      // Move ship far outside Core direct radius (760px) to (960, 0)
      room.movePlayer(960, 0);
      const farCell = findValidBuildCells(room, 'WORKSTATION', 1, {
        filter: (c) => Math.hypot(c.worldX, c.worldY) > FRONTIER_COLONY_CONFIG.CORE_DIRECT_GRID_RADIUS_PX + 80,
      })[0];

      const farWs = room.placeModularStructure({
        blueprintId: 'WORKSTATION',
        worldX: farCell.worldX,
        worldY: farCell.worldY,
      });
      assert.equal(farWs.accepted, true);
      const farWsId = farWs.structure!.structureId;

      // Disconnected workstation must be DISCONNECTED, linkedCoreId === null, consume 0 E/s, and reject crafting
      const gridBeforeRelay = room.getColonyEnergyState();
      assert.equal(room.getSnapshot().world.structures[farWsId].operationalState, 'DISCONNECTED');
      assert.equal(room.getSnapshot().world.structures[farWsId].linkedCoreId, null);
      assert.equal(gridBeforeRelay.connectedFacilityCount, 0);
      assert.equal(gridBeforeRelay.disconnectedFacilityCount, 1);
      assert.equal(gridBeforeRelay.energyConsumedPerSec, 1.5); // Only Core! Disconnected facility draws 0
      assert.ok(gridBeforeRelay.disconnectedStructureIds.includes(farWsId));

      const craftDisconnected = room.craftAtWorkstation({
        recipeId: 'REFINE_ALLOY_BATCH',
        workstationId: farWsId,
      });
      assert.equal(craftDisconnected.accepted, false);
      assert.equal(craftDisconnected.reason, 'WORKSTATION_DISCONNECTED');

      // Fly to bridge point between Core (0,0) and farWs so generator is <= 760px from Core AND <= 420px from farWs
      const farDist = Math.hypot(farCell.worldX, farCell.worldY);
      const bridgeRatio = Math.min(0.68, (FRONTIER_COLONY_CONFIG.CORE_DIRECT_GRID_RADIUS_PX - 120) / farDist);
      const bridgeTargetX = farCell.worldX * bridgeRatio;
      const bridgeTargetY = farCell.worldY * bridgeRatio;
      room.movePlayer(bridgeTargetX, bridgeTargetY);

      const relayCell = findValidBuildCells(room, 'GENERATOR', 1, {
        maxRadiusCells: 6,
        filter: (c) =>
          Math.hypot(c.worldX, c.worldY) <= FRONTIER_COLONY_CONFIG.CORE_DIRECT_GRID_RADIUS_PX &&
          Math.hypot(c.worldX - farCell.worldX, c.worldY - farCell.worldY) <=
            FRONTIER_COLONY_CONFIG.RELAY_GRID_RADIUS_PX,
      })[0];

      const relayGen = room.placeModularStructure({
        blueprintId: 'GENERATOR',
        worldX: relayCell.worldX,
        worldY: relayCell.worldY,
      });
      assert.equal(relayGen.accepted, true);
      const relayGenId = relayGen.structure!.structureId;

      // Far workstation must now connect automatically via generator relay (zero duplicates!)
      const gridConnected = room.getColonyEnergyState();
      assert.equal(room.getSnapshot().world.structures[farWsId].operationalState, 'ACTIVE');
      assert.equal(room.getSnapshot().world.structures[farWsId].linkedCoreId, 'colony_core');
      assert.equal(gridConnected.connectedFacilityCount, 1);
      assert.equal(gridConnected.disconnectedFacilityCount, 0);
      assert.equal(gridConnected.energyProducedPerSec, 8); // 2 + 6
      assert.equal(gridConnected.energyConsumedPerSec, 3.5); // 1.5 + 2.0
      assert.equal(
        new Set(gridConnected.connectedStructureIds).size,
        gridConnected.connectedStructureIds.length
      );
      assert.ok(gridConnected.connectedStructureIds.includes(farWsId));
      assert.ok(gridConnected.connectedStructureIds.includes(relayGenId));

      // Damage relay generator (hp = 0) -> generator becomes DAMAGED, farWs disconnects & draws 0
      assert.equal(room.setStructureHp(relayGenId, 0), true);
      const gridDamaged = room.getColonyEnergyState();
      assert.equal(room.getSnapshot().world.structures[relayGenId].operationalState, 'DAMAGED');
      assert.equal(room.getSnapshot().world.structures[farWsId].operationalState, 'DISCONNECTED');
      assert.equal(gridDamaged.damagedStructureCount, 1);
      assert.equal(gridDamaged.activeGeneratorCount, 0);
      assert.equal(gridDamaged.energyProducedPerSec, 2);
      assert.equal(gridDamaged.energyConsumedPerSec, 1.5);

      // Repair generator -> network heals immediately
      assert.equal(room.setStructureHp(relayGenId, 160), true);
      assert.equal(room.getSnapshot().world.structures[farWsId].operationalState, 'ACTIVE');
      assert.equal(room.getColonyEnergyState().energyConsumedPerSec, 3.5);

      // Remove generator -> farWs disconnects immediately
      assert.equal(room.removeStructure(relayGenId), true);
      assert.equal(room.getSnapshot().world.structures[farWsId].operationalState, 'DISCONNECTED');
      assert.equal(room.getColonyEnergyState().energyConsumedPerSec, 1.5);

      await room.flushAndClose();
    },
  },

  {
    id: 'COL-T05',
    name: 'Capacidad real de almacenes (STORAGE_DEPOT) y rechazo por espacio insuficiente',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Colonia Almacen', seed: 'COL-T05-CAP', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 5000 }
      );
      room.addResources({ minerals: 400, alloy: 200 });

      const cell = findValidBuildCells(room, 'STORAGE_DEPOT', 1)[0];
      const depotRes = room.placeModularStructure({
        blueprintId: 'STORAGE_DEPOT',
        worldX: cell.worldX,
        worldY: cell.worldY,
      });
      assert.equal(depotRes.accepted, true);
      const depotId = depotRes.structure!.structureId;

      const summaryInit = room.getColonyStorageSummary();
      assert.equal(summaryInit.depotCount, 1);
      assert.equal(summaryInit.totalCapacity, FRONTIER_COLONY_CONFIG.STORAGE_DEPOT_CAPACITY);
      assert.equal(summaryInit.totalUsed, 0);

      // Deposit 150 minerals (capacity 200) -> accepted
      const dep1 = room.transferStorageResource({
        depotId,
        resourceKey: 'minerals',
        amount: 150,
        direction: 'SHIP_TO_DEPOT',
      });
      assert.equal(dep1.accepted, true);
      assert.equal(dep1.depotUsedAfter, 150);

      // Attempt to deposit 60 more (exceeds remaining 50) -> rejected cleanly with zero mutation
      const shipMinBefore = room.getSnapshot().world.resources.minerals;
      const depOver = room.transferStorageResource({
        depotId,
        resourceKey: 'minerals',
        amount: 60,
        direction: 'SHIP_TO_DEPOT',
      });
      assert.equal(depOver.accepted, false);
      assert.equal(depOver.reason, 'INSUFFICIENT_STORAGE_SPACE');
      assert.equal(depOver.movedAmount, 0);
      assert.equal(room.getSnapshot().world.resources.minerals, shipMinBefore);
      assert.equal(room.getColonyStorageSummary().totalUsed, 150);

      // Fill exact remaining 50 with alloy -> 200/200 full
      const depFill = room.transferStorageResource({
        depotId,
        resourceKey: 'alloy',
        amount: 50,
        direction: 'SHIP_TO_DEPOT',
      });
      assert.equal(depFill.accepted, true);
      assert.equal(depFill.depotUsedAfter, 200);
      assert.equal(room.getColonyStorageSummary().totalRemaining, 0);

      // Any additional deposit while full must be rejected with clear message
      const depFull = room.transferStorageResource({
        depotId,
        resourceKey: 'minerals',
        amount: 1,
        direction: 'SHIP_TO_DEPOT',
      });
      assert.equal(depFull.accepted, false);
      assert.equal(depFull.reason, 'INSUFFICIENT_STORAGE_SPACE');
      assert.ok(depFull.message.toLowerCase().includes('lleno'));

      await room.flushAndClose();
    },
  },

  {
    id: 'COL-T06',
    name: 'Transferencias atómicas Nave <-> Almacén, conservación sin negativos y rescate al desmantelar',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Colonia Logistica', seed: 'COL-T06-XFER', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 5000 }
      );
      room.addResources({ minerals: 250, alloy: 180, crystal: 40 });

      const cell = findValidBuildCells(room, 'STORAGE_DEPOT', 1)[0];
      const depotRes = room.placeModularStructure({
        blueprintId: 'STORAGE_DEPOT',
        worldX: cell.worldX,
        worldY: cell.worldY,
      });
      assert.equal(depotRes.accepted, true);
      const depotId = depotRes.structure!.structureId;

      const totalMineralsStart = room.getSnapshot().world.resources.minerals;
      const totalAlloyStart = room.getSnapshot().world.resources.alloy;

      // Ship -> Depot
      const t1 = room.transferStorageResource({
        depotId,
        resourceKey: 'minerals',
        amount: 90,
        direction: 'SHIP_TO_DEPOT',
      });
      assert.equal(t1.accepted, true);
      assert.equal(t1.shipAmountAfter + t1.depotAmountAfter, totalMineralsStart);

      const t2 = room.transferStorageResource({
        depotId,
        resourceKey: 'alloy',
        amount: 45,
        direction: 'SHIP_TO_DEPOT',
      });
      assert.equal(t2.accepted, true);
      assert.equal(t2.shipAmountAfter + t2.depotAmountAfter, totalAlloyStart);

      // Depot -> Ship partial withdrawal
      const t3 = room.transferStorageResource({
        depotId,
        resourceKey: 'minerals',
        amount: 35,
        direction: 'DEPOT_TO_SHIP',
      });
      assert.equal(t3.accepted, true);
      assert.equal(t3.depotAmountAfter, 55);
      assert.equal(t3.shipAmountAfter + t3.depotAmountAfter, totalMineralsStart);

      // Reject negative / zero / overdraw transfers
      const badNeg = room.transferStorageResource({
        depotId,
        resourceKey: 'minerals',
        amount: -10,
        direction: 'SHIP_TO_DEPOT',
      });
      assert.equal(badNeg.accepted, false);
      assert.equal(badNeg.reason, 'INVALID_AMOUNT');

      const badOverWithdraw = room.transferStorageResource({
        depotId,
        resourceKey: 'minerals',
        amount: 999,
        direction: 'DEPOT_TO_SHIP',
      });
      assert.equal(badOverWithdraw.accepted, false);
      assert.equal(badOverWithdraw.reason, 'INSUFFICIENT_RESOURCES');

      const badOverDeposit = room.transferStorageResource({
        depotId,
        resourceKey: 'crystal',
        amount: 999,
        direction: 'SHIP_TO_DEPOT',
      });
      assert.equal(badOverDeposit.accepted, false);
      assert.equal(badOverDeposit.reason, 'INSUFFICIENT_RESOURCES');

      // Dismantling depot with stored items (55 minerals + 45 alloy) must return 100% to ship
      assert.equal(room.removeStructure(depotId), true);
      const afterDismantle = room.getSnapshot().world.resources;
      assert.equal(afterDismantle.minerals, totalMineralsStart);
      assert.equal(afterDismantle.alloy, totalAlloyStart);
      assert.equal(room.getColonyStorageSummary().depotCount, 0);

      await room.flushAndClose();
    },
  },

  {
    id: 'COL-T07',
    name: 'Fabricación válida en WORKSTATION (aleación y componentes personalizados)',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Colonia Taller', seed: 'COL-T07-CRAFT', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 5000 }
      );
      room.addResources({ minerals: 300, alloy: 300, crystal: 100 });

      const cells = findValidBuildCells(room, 'WORKSTATION', 2);
      const gen = room.placeModularStructure({
        blueprintId: 'GENERATOR',
        worldX: cells[0].worldX,
        worldY: cells[0].worldY,
      });
      const ws = room.placeModularStructure({
        blueprintId: 'WORKSTATION',
        worldX: cells[1].worldX,
        worldY: cells[1].worldY,
      });
      assert.equal(gen.accepted, true);
      assert.equal(ws.accepted, true);
      const wsId = ws.structure!.structureId;

      assert.ok(FRONTIER_WORKSTATION_RECIPES.length >= 4);

      // Ensure full reserve for all 4 crafts (10 + 12 + 15 + 18 = 55 E)
      room.setColonyEnergyReserve(100);
      const resBefore = { ...room.getSnapshot().world.resources };

      const c1 = room.craftAtWorkstation({ recipeId: 'REFINE_ALLOY_BATCH', workstationId: wsId });
      assert.equal(c1.accepted, true);
      assert.equal(c1.outputKey, 'alloy');
      assert.equal(c1.outputAmount, 12);
      assert.equal(c1.energySpent, 10);
      assert.equal(c1.energyReserveAfter, 90);

      const c2 = room.craftAtWorkstation({ recipeId: 'CRAFT_STRUCTURAL_FRAME', workstationId: wsId });
      assert.equal(c2.accepted, true);
      assert.equal(c2.outputKey, 'structural_frame');
      assert.equal(c2.outputAmount, 1);
      assert.equal(c2.energyReserveAfter, 78);

      const c3 = room.craftAtWorkstation({ recipeId: 'CRAFT_REFINED_PLATE', workstationId: wsId });
      assert.equal(c3.accepted, true);
      assert.equal(c3.outputKey, 'refined_alloy_plate');
      assert.equal(c3.energyReserveAfter, 63);

      const c4 = room.craftAtWorkstation({ recipeId: 'CRAFT_POWER_CONDUIT', workstationId: wsId });
      assert.equal(c4.accepted, true);
      assert.equal(c4.outputKey, 'power_conduit_core');
      assert.equal(c4.energyReserveAfter, 45);

      const snap = room.getSnapshot();
      // Total deltas: minerals -20 -14 -8 = -42; alloy +12 -10 -18 -14 = -30; crystal -8
      assert.equal(snap.world.resources.minerals, resBefore.minerals - 42);
      assert.equal(snap.world.resources.alloy, resBefore.alloy - 30);
      assert.equal(snap.world.resources.crystal, resBefore.crystal - 8);
      assert.equal(getShipResourceAmount(snap.world.resources, 'structural_frame'), 1);
      assert.equal(getShipResourceAmount(snap.world.resources, 'refined_alloy_plate'), 1);
      assert.equal(getShipResourceAmount(snap.world.resources, 'power_conduit_core'), 1);
      assert.equal(snap.world.structures[wsId].workstation?.totalCrafted, 4);
      assert.equal(snap.world.structures[wsId].workstation?.lastCraftedRecipeId, 'CRAFT_POWER_CONDUIT');

      await room.flushAndClose();
    },
  },

  {
    id: 'COL-T08',
    name: 'Fabricación rechazada por recursos insuficientes (cero mutación)',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Colonia SinMat', seed: 'COL-T08-NOMAT', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 5000 }
      );
      room.addResources({ minerals: 100, alloy: 100 });
      const cells = findValidBuildCells(room, 'WORKSTATION', 2);
      assert.equal(
        room.placeModularStructure({ blueprintId: 'GENERATOR', worldX: cells[0].worldX, worldY: cells[0].worldY }).accepted,
        true
      );
      const ws = room.placeModularStructure({
        blueprintId: 'WORKSTATION',
        worldX: cells[1].worldX,
        worldY: cells[1].worldY,
      });
      assert.equal(ws.accepted, true);
      const wsId = ws.structure!.structureId;

      // Zero out minerals/alloy/crystal using addResources with negative deltas
      const cur = room.getSnapshot().world.resources;
      room.addResources({ minerals: -cur.minerals, alloy: -cur.alloy, crystal: -cur.crystal });
      const reserveBefore = room.getColonyEnergyState().energyReserve;

      const res = room.craftAtWorkstation({ recipeId: 'CRAFT_STRUCTURAL_FRAME', workstationId: wsId });
      assert.equal(res.accepted, false);
      assert.equal(res.reason, 'INSUFFICIENT_RESOURCES');
      assert.equal(res.energySpent, 0);
      assert.equal(room.getColonyEnergyState().energyReserve, reserveBefore);
      assert.equal(getShipResourceAmount(room.getSnapshot().world.resources, 'structural_frame'), 0);
      assert.equal(room.getSnapshot().world.structures[wsId].workstation?.totalCrafted, 0);

      await room.flushAndClose();
    },
  },

  {
    id: 'COL-T09',
    name: 'Fabricación rechazada por energía insuficiente en reserva de colonia (cero mutación)',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Colonia SinE', seed: 'COL-T09-NOE', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 5000 }
      );
      room.addResources({ minerals: 300, alloy: 300, crystal: 100 });
      const cells = findValidBuildCells(room, 'WORKSTATION', 2);
      assert.equal(
        room.placeModularStructure({ blueprintId: 'GENERATOR', worldX: cells[0].worldX, worldY: cells[0].worldY }).accepted,
        true
      );
      const ws = room.placeModularStructure({
        blueprintId: 'WORKSTATION',
        worldX: cells[1].worldX,
        worldY: cells[1].worldY,
      });
      assert.equal(ws.accepted, true);
      const wsId = ws.structure!.structureId;

      // Grid is SURPLUS (+4.5 E/s) so station is ACTIVE, but reserve is only 5 E (recipe requires 10 E)
      room.setColonyEnergyReserve(5);
      const minBefore = room.getSnapshot().world.resources.minerals;
      const alloyBefore = room.getSnapshot().world.resources.alloy;

      const res = room.craftAtWorkstation({ recipeId: 'REFINE_ALLOY_BATCH', workstationId: wsId });
      assert.equal(res.accepted, false);
      assert.equal(res.reason, 'INSUFFICIENT_ENERGY');
      assert.equal(res.energySpent, 0);
      assert.equal(room.getColonyEnergyState().energyReserve, 5);
      assert.equal(room.getSnapshot().world.resources.minerals, minBefore);
      assert.equal(room.getSnapshot().world.resources.alloy, alloyBefore);
      assert.equal(room.getSnapshot().world.structures[wsId].workstation?.totalCrafted, 0);

      await room.flushAndClose();
    },
  },

  {
    id: 'COL-T10',
    name: 'Prevención de duplicados en fabricación (craftRequestId) y transferencias (transferRequestId)',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Colonia Dedup', seed: 'COL-T10-DEDUP', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 5000 }
      );
      room.addResources({ minerals: 300, alloy: 300 });
      const cells = findValidBuildCells(room, 'WORKSTATION', 3);

      assert.equal(
        room.placeModularStructure({ blueprintId: 'GENERATOR', worldX: cells[0].worldX, worldY: cells[0].worldY }).accepted,
        true
      );
      const depot = room.placeModularStructure({
        blueprintId: 'STORAGE_DEPOT',
        worldX: cells[1].worldX,
        worldY: cells[1].worldY,
      });
      const ws = room.placeModularStructure({
        blueprintId: 'WORKSTATION',
        worldX: cells[2].worldX,
        worldY: cells[2].worldY,
      });
      assert.equal(depot.accepted, true);
      assert.equal(ws.accepted, true);

      // Duplicate craftRequestId -> executes strictly once
      const minBeforeCraft = room.getSnapshot().world.resources.minerals;
      const reserveBeforeCraft = room.getColonyEnergyState().energyReserve;

      const craft1 = room.craftAtWorkstation({
        recipeId: 'CRAFT_STRUCTURAL_FRAME',
        workstationId: ws.structure!.structureId,
        craftRequestId: 'craft-req-001',
      });
      const craft2 = room.craftAtWorkstation({
        recipeId: 'CRAFT_STRUCTURAL_FRAME',
        workstationId: ws.structure!.structureId,
        craftRequestId: 'craft-req-001',
      });
      assert.equal(craft1.accepted, true);
      assert.equal(craft2.accepted, false);
      assert.equal(craft2.reason, 'DUPLICATE_CRAFT_REQUEST');
      assert.equal(room.getSnapshot().world.resources.minerals, minBeforeCraft - 14);
      assert.equal(room.getColonyEnergyState().energyReserve, reserveBeforeCraft - 12);
      assert.equal(getShipResourceAmount(room.getSnapshot().world.resources, 'structural_frame'), 1);

      // Duplicate transferRequestId -> moves strictly once
      const minBeforeXfer = room.getSnapshot().world.resources.minerals;
      const xfer1 = room.transferStorageResource({
        depotId: depot.structure!.structureId,
        resourceKey: 'minerals',
        amount: 40,
        direction: 'SHIP_TO_DEPOT',
        transferRequestId: 'xfer-req-001',
      });
      const xfer2 = room.transferStorageResource({
        depotId: depot.structure!.structureId,
        resourceKey: 'minerals',
        amount: 40,
        direction: 'SHIP_TO_DEPOT',
        transferRequestId: 'xfer-req-001',
      });
      assert.equal(xfer1.accepted, true);
      assert.equal(xfer2.accepted, false);
      assert.equal(xfer2.reason, 'DUPLICATE_TRANSFER_REQUEST');
      assert.equal(room.getSnapshot().world.resources.minerals, minBeforeXfer - 40);
      assert.equal(room.getColonyStorageSummary().totalUsed, 40);

      await room.flushAndClose();
    },
  },

  {
    id: 'COL-T11',
    name: 'Persistencia IndexedDB, recuperación tras recarga y política explícita PAUSED_WHILE_OFFLINE (+10h sin duplicación)',
    run: async () => {
      const factory = new IDBFactory();
      const dbName = 'geometric_arena_frontier_offline_stage4_reload_test';
      let fakeNow = 1_750_000_000_000;

      const persistence1 = new FrontierOfflinePersistence({ indexedDBFactory: factory, dbName });
      const room1 = await OfflineFrontierRoom.createNew(
        { name: 'Colonia Persistente', seed: 'COL-T11-RELOAD', preset: 'COMPACT' },
        { persistence: persistence1, autoSaveDebounceMs: 80, nowMs: () => fakeNow }
      );
      const worldId = room1.worldId;

      room1.addResources({ minerals: 400, alloy: 300, crystal: 100 });
      const cells = findValidBuildCells(room1, 'WORKSTATION', 3);

      const gen = room1.placeModularStructure({
        blueprintId: 'GENERATOR',
        worldX: cells[0].worldX,
        worldY: cells[0].worldY,
      });
      const depot = room1.placeModularStructure({
        blueprintId: 'STORAGE_DEPOT',
        worldX: cells[1].worldX,
        worldY: cells[1].worldY,
      });
      const ws = room1.placeModularStructure({
        blueprintId: 'WORKSTATION',
        worldX: cells[2].worldX,
        worldY: cells[2].worldY,
      });
      assert.equal(gen.accepted, true);
      assert.equal(depot.accepted, true);
      assert.equal(ws.accepted, true);

      // Advance simulation 4 seconds: net = 8 - (1.5+1+2) = +3.5 E/s => 80 + 14 = 94 E
      fakeNow += 4_000;
      room1.stepColonySimulation(4_000);
      assert.equal(room1.getColonyEnergyState().energyReserve, 94);

      // Craft a structural frame (-12 E => 82 E) and store both minerals and crafted component in depot
      const crafted = room1.craftAtWorkstation({ recipeId: 'CRAFT_STRUCTURAL_FRAME' });
      assert.equal(crafted.accepted, true);
      assert.equal(crafted.energyReserveAfter, 82);

      assert.equal(
        room1.transferStorageResource({
          depotId: depot.structure!.structureId,
          resourceKey: 'minerals',
          amount: 75,
          direction: 'SHIP_TO_DEPOT',
        }).accepted,
        true
      );
      assert.equal(
        room1.transferStorageResource({
          depotId: depot.structure!.structureId,
          resourceKey: 'structural_frame',
          amount: 1,
          direction: 'SHIP_TO_DEPOT',
        }).accepted,
        true
      );

      const expectedEnergyBeforeClose = room1.getColonyEnergyState();
      const expectedResourcesBeforeClose = {
        ...room1.getSnapshot().world.resources,
        custom: room1.getSnapshot().world.resources.custom
          ? { ...room1.getSnapshot().world.resources.custom }
          : undefined,
      };
      await room1.flushAndClose();

      // Simulate browser closed for +10 hours (+36,000,000 ms)
      fakeNow += 10 * 60 * 60 * 1000;

      // Reopen with brand-new persistence service instance (simulated full page reload)
      const persistence2 = new FrontierOfflinePersistence({ indexedDBFactory: factory, dbName });
      const room2 = await OfflineFrontierRoom.openExisting(worldId, {
        persistence: persistence2,
        autoSaveDebounceMs: 80,
        nowMs: () => fakeNow,
      });

      const reloadedEnergy = room2.getColonyEnergyState();
      // Policy PAUSED_WHILE_OFFLINE: exact reserve & clock, ZERO phantom offline production!
      assert.equal(reloadedEnergy.offlinePolicy, 'PAUSED_WHILE_OFFLINE');
      assert.equal(reloadedEnergy.energyReserve, expectedEnergyBeforeClose.energyReserve);
      assert.equal(reloadedEnergy.energyReserveCapacity, expectedEnergyBeforeClose.energyReserveCapacity);
      assert.equal(reloadedEnergy.energyProducedPerSec, expectedEnergyBeforeClose.energyProducedPerSec);
      assert.equal(reloadedEnergy.energyConsumedPerSec, expectedEnergyBeforeClose.energyConsumedPerSec);
      assert.equal(reloadedEnergy.simulationClockMs, 4000);
      assert.equal(reloadedEnergy.gridStatus, 'SURPLUS');

      // Storage contents, ship resources, and workstation craft history recovered intact
      const reloadedStorage = room2.getColonyStorageSummary();
      assert.equal(reloadedStorage.depotCount, 1);
      assert.equal(reloadedStorage.totalUsed, 76);
      assert.equal(reloadedStorage.totalsByResource.minerals, 75);
      assert.equal(reloadedStorage.totalsByResource.structural_frame, 1);
      assert.equal(room2.getSnapshot().world.resources.minerals, expectedResourcesBeforeClose.minerals);
      assert.equal(
        room2.getSnapshot().world.structures[ws.structure!.structureId].workstation?.totalCrafted,
        1
      );

      // Reopening cleanly does not spuriously mark dirty or inflate energy
      assert.equal(room2.getSnapshot().isDirty, false);
      await room2.flushAndClose();
    },
  },

  {
    id: 'COL-T12',
    name: 'Aislamiento entre dos mundos independientes y protección StaleWorldRevisionError',
    run: async () => {
      const { persistence } = createTestPersistence();

      const worldA = await OfflineFrontierRoom.createNew(
        { name: 'Colonia Alfa', seed: 'COL-T12-A', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 5000 }
      );
      const worldB = await OfflineFrontierRoom.createNew(
        { name: 'Colonia Beta', seed: 'COL-T12-B', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 5000 }
      );

      worldA.addResources({ minerals: 300, alloy: 300 });
      const cellsA = findValidBuildCells(worldA, 'STORAGE_DEPOT', 2);
      assert.equal(
        worldA.placeModularStructure({
          blueprintId: 'GENERATOR',
          worldX: cellsA[0].worldX,
          worldY: cellsA[0].worldY,
        }).accepted,
        true
      );
      const depotA = worldA.placeModularStructure({
        blueprintId: 'STORAGE_DEPOT',
        worldX: cellsA[1].worldX,
        worldY: cellsA[1].worldY,
      });
      assert.equal(depotA.accepted, true);
      assert.equal(
        worldA.transferStorageResource({
          depotId: depotA.structure!.structureId,
          resourceKey: 'minerals',
          amount: 100,
          direction: 'SHIP_TO_DEPOT',
        }).accepted,
        true
      );
      worldA.stepColonySimulation(2000);
      await worldA.saveNow();

      // Capture a stale snapshot of World A before advancing it further
      const staleBundle = cloneOfflineWorldBundle(
        (await persistence.loadWorld(worldA.worldId))!
      );

      // Advance World A further and save newer revision
      worldA.stepColonySimulation(4000);
      await worldA.saveNow();
      const latestReserveA = worldA.getColonyEnergyState().energyReserve;

      // World B remains completely isolated (0 generators, 0 depots, initial reserve 80)
      const energyB = worldB.getColonyEnergyState();
      assert.equal(energyB.generatorCount, 0);
      assert.equal(energyB.energyReserve, FRONTIER_COLONY_CONFIG.INITIAL_ENERGY_RESERVE);
      assert.equal(worldB.getColonyStorageSummary().depotCount, 0);

      // Attempt to overwrite World A with stale revision must throw StaleWorldRevisionError
      await assert.rejects(
        async () => {
          await persistence.saveWorld(staleBundle, {
            expectedPreviousRevision: staleBundle.world.worldRevision - 1,
          });
        },
        (err: unknown) => err instanceof StaleWorldRevisionError
      );

      // Verify World A's newer persisted state survived untouched
      const verifiedA = await persistence.loadWorld(worldA.worldId);
      assert.ok(verifiedA);
      assert.equal(verifiedA.world.colony.energyGrid?.energyReserve, latestReserveA);

      await worldA.flushAndClose();
      await worldB.flushAndClose();
    },
  },
];

async function main(): Promise<void> {
  console.log('\n=== GEOMETRIC ARENA: FRONTIER — STAGE 4 COLONY ENERGY & MANAGEMENT SUITE ===\n');
  let passed = 0;
  let failed = 0;

  for (const tc of tests) {
    try {
      await tc.run();
      passed += 1;
      console.log(`  [PASS] ${tc.id} — ${tc.name}`);
    } catch (err) {
      failed += 1;
      console.error(`  [FAIL] ${tc.id} — ${tc.name}`);
      console.error(err);
    }
  }

  console.log(`\nStage 4 Colony Results: ${passed}/${tests.length} passed, ${failed} failed.\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
