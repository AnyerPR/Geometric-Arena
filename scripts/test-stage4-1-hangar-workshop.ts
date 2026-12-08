import assert from 'node:assert/strict';
import http from 'node:http';
import { Client } from '@colyseus/sdk';
import {
  AUXILIARY_SKILL_CATALOG,
  REPAIR_STATION_OPTIONS_CONFIG,
} from '../shared/config/EconomyConfig';
import { EVOLUTION_DEFINITIONS } from '../shared/config/EvolutionConfig';
import {
  HANGAR_BAYS,
  PASSIVE_BAY_REPAIR_PERCENT_PER_SEC,
  PILOT_BASE_MAX_HP,
  SHIP_CALIBRATION_PROFILES,
  STATION_CENTER_X,
  STATION_CENTER_Y,
  STATION_QUICK_REPAIR_OPTIONS_CONFIG,
  STATION_ROOMS,
  STATION_SOUTH_MAGNETIC_SHIELD,
  STATION_TARGET_WORLD_HEIGHT,
  STATION_TARGET_WORLD_WIDTH,
  STATION_TERMINALS,
  isEntityInStationTerminalRange,
} from '../shared/config/SpaceStationConfig';
import {
  PHASE1_MESSAGE_TYPES,
  type OnlineActionFeedbackPayload,
} from '../shared/protocol/GameProtocol';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import { createHttpApp } from '../server/http/createHttpApp';
import {
  ServerPlayerProgression,
  syncActiveHealthToHud,
} from '../server/entities/ServerPlayerProgression';
import {
  computeHangarBaySpawnPosition,
} from '../server/entities/ServerPlayerSimulation';
import {
  ArenaRoomState,
  PlayerEconomySchema,
  PlayerSchema,
} from '../server/schema/ArenaRoomState';
import {
  validateEquipAuxSkillPayload,
  validateHangarRealignShipPayload,
  validateSelectEvolutionPayload,
  validateStationBuySkillPayload,
  validateStationRepairPayload,
  validateWorkshopSetCalibrationPayload,
} from '../server/validation/MessageValidator';
import {
  OnlineRoomService,
  type OnlinePlayerSnapshot,
} from '../src/network/ColyseusClient';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs: number = 6000,
  label: string = 'condition'
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await delay(25);
  }
  throw new Error(`Timeout esperando condición: ${label}`);
}

function findPlayer(
  service: OnlineRoomService,
  sessionId: string
): OnlinePlayerSnapshot | undefined {
  return service
    .getSnapshot()
    .players.find((p) => p.sessionId === sessionId);
}

function createTestStationState(): ArenaRoomState {
  const state = new ArenaRoomState();
  state.phase = 'IN_GAME';
  state.worldWidth = STATION_TARGET_WORLD_WIDTH;
  state.worldHeight = STATION_TARGET_WORLD_HEIGHT;
  state.safeZoneCenterX = STATION_CENTER_X;
  state.safeZoneCenterY = STATION_CENTER_Y;
  state.stationLayoutActive = true;
  return state;
}

function createTestPlayer(
  sessionId: string,
  bayIndex: number,
  shipMaxHp: number = 200
): PlayerSchema {
  const player = new PlayerSchema();
  const spawn = computeHangarBaySpawnPosition(bayIndex);
  player.sessionId = sessionId;
  player.name = `Pilot_${sessionId}`;
  player.assignedBayIndex = bayIndex;
  player.controlMode = 'SHIP';
  player.isShipDocked = false;
  player.x = spawn.x;
  player.y = spawn.y;
  player.hullRotation = spawn.initialAngle;
  player.aimAngle = spawn.initialAngle;
  player.shipX = spawn.x;
  player.shipY = spawn.y;
  player.shipRotation = spawn.initialAngle;
  player.shipMaxHp = shipMaxHp;
  player.shipCurrentHp = shipMaxHp;
  player.pilotMaxHp = PILOT_BASE_MAX_HP;
  player.pilotCurrentHp = PILOT_BASE_MAX_HP;
  player.maxHp = shipMaxHp;
  player.currentHp = shipMaxHp;
  player.calibrationProfileId = 'STANDARD';
  player.connected = true;
  player.economy = new PlayerEconomySchema();
  return player;
}

// ============================================================================
// PARTE A — PRUEBAS DETERMINISTAS DE HANGAR Y TALLER (SERVIDOR Y VALIDACIÓN)
// ============================================================================

function runDeterministicStage41Tests(): void {
  console.log('\n--- PARTE A: PRUEBAS DETERMINISTAS DE HANGAR Y TALLER (ETAPA 4.1) ---');

  // A1. Geometría y configuración de terminales, costes y perfiles
  const hangarTerminal = STATION_TERMINALS.HANGAR_CONSOLE;
  const workshopTerminal = STATION_TERMINALS.WORKSHOP_CONSOLE;
  const hangarRoom = STATION_ROOMS.find((r) => r.id === 'HANGAR_MAIN')!.bounds;
  const workshopRoom = STATION_ROOMS.find((r) => r.id === 'WORKSHOP')!.bounds;

  assert(
    hangarTerminal.x >= hangarRoom.minX &&
      hangarTerminal.x <= hangarRoom.maxX &&
      hangarTerminal.y >= hangarRoom.minY &&
      hangarTerminal.y <= hangarRoom.maxY,
    'HANGAR_CONSOLE debe estar ubicada dentro de HANGAR_MAIN'
  );
  assert(
    workshopTerminal.x >= workshopRoom.minX &&
      workshopTerminal.x <= workshopRoom.maxX &&
      workshopTerminal.y >= workshopRoom.minY &&
      workshopTerminal.y <= workshopRoom.maxY,
    'WORKSHOP_CONSOLE debe estar ubicada dentro de WORKSHOP'
  );

  assert.equal(
    PASSIVE_BAY_REPAIR_PERCENT_PER_SEC,
    1.5,
    'La reparación pasiva en bahía debe mantenerse en +1.5% HP/s'
  );
  assert.deepEqual(
    STATION_QUICK_REPAIR_OPTIONS_CONFIG.PARTIAL.cost,
    REPAIR_STATION_OPTIONS_CONFIG.partialRepairCost
  );
  assert.deepEqual(
    STATION_QUICK_REPAIR_OPTIONS_CONFIG.FULL.cost,
    REPAIR_STATION_OPTIONS_CONFIG.fullRepairCost
  );
  assert.equal(SHIP_CALIBRATION_PROFILES.length, 4);
  for (const profile of SHIP_CALIBRATION_PROFILES) {
    assert(profile.id.length > 0 && profile.code.length > 0);
    assert(profile.name.length > 0 && profile.telemetryTag.length > 0);
  }
  assert.equal(STATION_SOUTH_MAGNETIC_SHIELD.allowsPilots, false);
  assert.equal(STATION_SOUTH_MAGNETIC_SHIELD.allowsShips, true);
  assert.equal(STATION_SOUTH_MAGNETIC_SHIELD.allowsExteriorHostiles, false);
  console.log('  ✓ [A1] Terminales HANGAR_CONSOLE (3200, 3824) y WORKSHOP_CONSOLE (3920, 3555), costes y perfiles verificados');

  // A2. Validadores anti-manipulación (rechazo de campos forjados)
  assert.deepEqual(validateHangarRealignShipPayload(undefined), {
    ok: true,
    data: { confirm: true },
  });
  assert.deepEqual(validateHangarRealignShipPayload({}), {
    ok: true,
    data: { confirm: true },
  });
  assert.equal(validateHangarRealignShipPayload({ bayIndex: 2 }).ok, false);
  assert.equal(validateHangarRealignShipPayload({ targetSessionId: 'p2' }).ok, false);

  assert.deepEqual(
    validateWorkshopSetCalibrationPayload({ profileId: 'VECTOR_TRIM' }),
    { ok: true, data: { profileId: 'VECTOR_TRIM' } }
  );
  assert.equal(
    validateWorkshopSetCalibrationPayload({ profileId: 'GOD_MODE' }).ok,
    false
  );
  assert.equal(
    validateWorkshopSetCalibrationPayload({
      profileId: 'VECTOR_TRIM',
      targetSessionId: 'p2',
    }).ok,
    false
  );

  assert.equal(
    validateStationRepairPayload({ mode: 'FULL', cost: 0 }).ok,
    false
  );
  assert.equal(
    validateStationRepairPayload({ mode: 'PARTIAL', shipCurrentHp: 999 }).ok,
    false
  );
  assert.equal(
    validateStationBuySkillPayload({ skillId: 'PULSE_OVERDRIVE', modules: 999 }).ok,
    false
  );
  assert.equal(
    validateEquipAuxSkillPayload({
      slotKey: 'SLOT_1',
      skillId: 'PULSE_OVERDRIVE',
      sessionId: 'other',
    }).ok,
    false
  );
  assert.equal(
    validateSelectEvolutionPayload({
      evolutionId: 'VANGUARD_1',
      targetSessionId: 'other',
    }).ok,
    false
  );
  console.log('  ✓ [A2] Validadores anti-manipulación rechazan payloads forjados (bayIndex, targetSessionId, cost, hp, modules)');

  // A3. Reparación rápida mediante recursos (Hangar y Taller) + preservación de reparación pasiva +1.5%/s
  const actionLogs: Array<{ sessionId: string; payload: OnlineActionFeedbackPayload }> = [];
  const progression = new ServerPlayerProgression({
    onActionFeedback: (sessionId, payload) => {
      actionLogs.push({ sessionId, payload });
    },
    onCombatEvent: () => {},
  });

  const state = createTestStationState();
  const bayOwners = new Map<number, string>();
  const p1 = createTestPlayer('p1', 0, 200);
  const p2 = createTestPlayer('p2', 1, 200);
  state.players.set(p1.sessionId, p1);
  state.players.set(p2.sessionId, p2);
  bayOwners.set(0, p1.sessionId);
  bayOwners.set(1, p2.sessionId);
  progression.registerPlayer(p1);
  progression.registerPlayer(p2);

  // Dañar la nave de P1 a 80/200 HP y desembarcar al piloto en B-1 (2430, 3855)
  p1.shipCurrentHp = 80;
  p1.currentHp = 80;
  p1.controlMode = 'PILOT';
  p1.isShipDocked = true;
  p1.x = HANGAR_BAYS[0].pilotSpawnX;
  p1.y = HANGAR_BAYS[0].pilotSpawnY;
  syncActiveHealthToHud(p1);
  assert.equal(p1.pilotCurrentHp, 100);
  assert.equal(p1.shipCurrentHp, 80);

  // En B-1 (2430, 3855) el piloto está lejos de HANGAR_CONSOLE (3200, 3824) y WORKSHOP_CONSOLE (3920, 3555)
  p1.economy.modules = 30;
  p1.economy.parts = 100;
  progression.repairAtStation(p1, 'PARTIAL', state);
  assert.equal(actionLogs[actionLogs.length - 1]?.payload.accepted, false);
  assert.equal(p1.shipCurrentHp, 80);
  assert.equal(p1.economy.modules, 30);
  assert.equal(p1.economy.parts, 100);

  // Acercar el piloto a HANGAR_CONSOLE (3200, 3824)
  p1.x = hangarTerminal.x;
  p1.y = hangarTerminal.y + 40;
  assert.equal(progression.isPlayerNearStationTerminal(p1, 'HANGAR_CONSOLE'), true);
  assert.equal(
    isEntityInStationTerminalRange(p1.x, p1.y, 'HANGAR_CONSOLE', 'PILOT'),
    true
  );

  // Reparación Parcial (+35% de 200 = +70 HP -> 150/200 HP), coste: 12 piezas + 2 módulos
  progression.repairAtStation(p1, 'PARTIAL', state);
  assert.equal(actionLogs[actionLogs.length - 1]?.payload.accepted, true);
  assert.equal(p1.shipCurrentHp, 150, 'shipCurrentHp debe subir de 80 a 150');
  assert.equal(p1.pilotCurrentHp, 100, 'pilotCurrentHp debe permanecer intacto en 100');
  assert.equal(p1.currentHp, 100, 'HUD activo del piloto sigue mostrando salud del piloto');
  assert.equal(p1.economy.modules, 28, 'Deben descontarse exactamente 2 módulos');
  assert.equal(p1.economy.parts, 88, 'Deben descontarse exactamente 12 piezas');
  assert.equal(p1.economy.repairsPerformedCount, 1);
  assert.equal(p1.economy.totalHpRepaired, 70);

  // Mover el piloto a WORKSHOP_CONSOLE (3920, 3555) y ejecutar Reparación Completa (150 -> 200 HP)
  p1.x = workshopTerminal.x;
  p1.y = workshopTerminal.y;
  assert.equal(progression.isPlayerNearStationTerminal(p1, 'WORKSHOP_CONSOLE'), true);

  progression.repairAtStation(p1, 'FULL', state);
  assert.equal(actionLogs[actionLogs.length - 1]?.payload.accepted, true);
  assert.equal(p1.shipCurrentHp, 200, 'shipCurrentHp debe restaurarse al 100% (200 HP)');
  assert.equal(p1.economy.modules, 23, 'Deben descontarse exactamente 5 módulos');
  assert.equal(p1.economy.parts, 62, 'Deben descontarse exactamente 26 piezas');
  assert.equal(p1.economy.repairsPerformedCount, 2);
  assert.equal(p1.economy.totalHpRepaired, 120);

  // Intentar reparar con nave al 100% debe rechazarse sin gastar recursos
  progression.repairAtStation(p1, 'PARTIAL', state);
  assert.equal(actionLogs[actionLogs.length - 1]?.payload.accepted, false);
  assert.equal(p1.economy.modules, 23);
  assert.equal(p1.economy.parts, 62);

  // Verificar que la reparación pasiva en bahía (+1.5%/s) sigue intacta
  p1.shipCurrentHp = 100;
  progression.stepPassiveBayRepair(p1, 10000); // 10s * 1.5%/s = +15% de 200 = +30 HP
  assert.equal(p1.shipCurrentHp, 130, 'La reparación pasiva debe seguir sumando +1.5% maxHp/s');
  console.log('  ✓ [A3] Reparación parcial/completa en Hangar y Taller + reparación pasiva (+1.5%/s) verificadas');

  // A4. Realineación segura de la nave en su propia bahía
  p1.shipX = HANGAR_BAYS[0].shipX + 55;
  p1.shipY = HANGAR_BAYS[0].shipY - 35;
  p1.shipRotation = 0.42;

  // Mientras el piloto está en WORKSHOP, no puede realinear la nave del Hangar
  const realignFromWorkshop = progression.realignShipInBay(
    state,
    p1,
    bayOwners
  );
  assert.equal(realignFromWorkshop, false);

  // De vuelta en HANGAR_CONSOLE, la realineación centra la nave en B-1 sin tocar B-2
  p1.x = hangarTerminal.x;
  p1.y = hangarTerminal.y;
  const p2ShipXBefore = p2.shipX;
  const p2ShipYBefore = p2.shipY;
  const realignOk = progression.realignShipInBay(
    state,
    p1,
    bayOwners
  );
  assert.equal(realignOk, true);
  assert.equal(p1.shipX, HANGAR_BAYS[0].shipX);
  assert.equal(p1.shipY, HANGAR_BAYS[0].shipY);
  assert.equal(p2.shipX, p2ShipXBefore, 'La nave de P2 en B-2 no debe alterarse');
  assert.equal(p2.shipY, p2ShipYBefore);
  console.log('  ✓ [A4] Realineación segura en bahía propia (HANGAR_REALIGN_SHIP) verificada');

  // A5. Taller: compra de las 4 habilidades auxiliares, bloqueo fuera de rango, ranuras 1 y 2
  p1.x = hangarTerminal.x;
  p1.y = hangarTerminal.y;
  const firstSkill = AUXILIARY_SKILL_CATALOG[0];
  progression.buyAuxiliarySkill(p1, firstSkill.id, state);
  assert.equal(
    actionLogs[actionLogs.length - 1]?.payload.accepted,
    false,
    'No se debe permitir comprar habilidades desde el Hangar lejos del Taller'
  );

  // Mover el piloto a WORKSHOP_CONSOLE y subir nivel a 20 para poder adquirir las 4 habilidades auxiliares
  p1.x = workshopTerminal.x;
  p1.y = workshopTerminal.y;
  p1.level = 20;
  p1.economy.modules = 120;
  p1.economy.parts = 260;

  for (const skillSpec of AUXILIARY_SKILL_CATALOG) {
    const modBefore = p1.economy.modules;
    const partsBefore = p1.economy.parts;
    progression.buyAuxiliarySkill(p1, skillSpec.id, state);
    assert.equal(
      actionLogs[actionLogs.length - 1]?.payload.accepted,
      true,
      `Debe poder comprar ${skillSpec.id}`
    );
    assert.equal(p1.economy.modules, modBefore - skillSpec.cost.modules);
    assert.equal(p1.economy.parts, partsBefore - skillSpec.cost.parts);
    assert(p1.economy.purchasedSkillIdsCsv.split(',').includes(skillSpec.id));

    // Compra duplicada debe rechazarse sin descontar recursos
    progression.buyAuxiliarySkill(p1, skillSpec.id, state);
    assert.equal(actionLogs[actionLogs.length - 1]?.payload.accepted, false);
    assert.equal(p1.economy.modules, modBefore - skillSpec.cost.modules);
    assert.equal(p1.economy.parts, partsBefore - skillSpec.cost.parts);
  }

  // Equipar en Ranura 1 funciona antes de evolucionar; Ranura 2 requiere evolución Nv.5+
  const skillA = AUXILIARY_SKILL_CATALOG[1].id;
  const skillB = AUXILIARY_SKILL_CATALOG[2].id;
  progression.equipAuxiliarySkill(p1, 'SLOT_1', skillA, state);
  assert.equal(actionLogs[actionLogs.length - 1]?.payload.accepted, true);
  assert.equal(p1.economy.slot1SkillId, skillA);

  progression.equipAuxiliarySkill(p1, 'SLOT_2', skillB, state);
  assert.equal(actionLogs[actionLogs.length - 1]?.payload.accepted, false);
  console.log('  ✓ [A5] Compra de las 4 habilidades auxiliares, protección contra compra duplicada y reglas de ranuras 1/2 verificadas');

  // A6. Taller: árbol de evoluciones y perfiles de calibración sin ventajas de combate no implementadas
  const tier1Evo = EVOLUTION_DEFINITIONS.find(
    (def) => def.previousEvolutionId === p1.currentEvolutionId
  )!;
  const evoRes = progression.selectEvolution(p1, tier1Evo.id);
  assert.equal(evoRes.accepted, true);
  assert.equal(p1.currentEvolutionId, tier1Evo.id);
  assert.equal(p1.selectedBranch, tier1Evo.branch);
  assert.equal(p1.economy.isSlot2Unlocked, true);
  assert.equal(p1.pilotCurrentHp, 100, 'Evolucionar la nave a pie no altera la salud del piloto');

  // Ahora la Ranura 2 está desbloqueada y permite equipar habilidades auxiliares y de jefes
  progression.equipAuxiliarySkill(p1, 'SLOT_2', skillB, state);
  assert.equal(actionLogs[actionLogs.length - 1]?.payload.accepted, true);
  assert.equal(p1.economy.slot2SkillId, skillB);

  // Perfiles de calibración en el Taller
  const calibOk = progression.setCalibrationProfile(
    state,
    p1,
    'VECTOR_TRIM'
  );
  assert.equal(calibOk, true);
  assert.equal(p1.calibrationProfileId, 'VECTOR_TRIM');
  assert.equal(p2.calibrationProfileId, 'STANDARD', 'El perfil de P2 no debe cambiar');
  console.log('  ✓ [A6] Evolución de nave desde el Taller, desbloqueo de Ranura 2 y perfiles de calibración verificados');
}

// ============================================================================
// PARTE B — PRUEBAS INTEGRADAS CLIENTE-SERVIDOR COLYSEUS EN VIVO
// ============================================================================

async function runLiveMultiplayerStage41Tests(): Promise<void> {
  console.log('\n--- PARTE B: PRUEBAS INTEGRADAS CLIENTE-SERVIDOR COLYSEUS (ETAPA 4.1) ---');

  const baseConfig = loadServerConfig();
  const testConfig = {
    ...baseConfig,
    port: 0,
    standaloneServer: true,
    disconnectGraceMsInGame: 250,
  };
  const app = createHttpApp(testConfig);
  const httpServer = http.createServer(app);
  const { gameServer } = createColyseusServer({
    httpServer,
    gracefullyShutdown: false,
    greet: false,
  });

  await gameServer.listen(0, '127.0.0.1');
  const address = httpServer.address();
  assert(address && typeof address === 'object', 'HTTP server address inválido');
  const wsUrl = `ws://127.0.0.1:${address.port}`;

  const client1 = new OnlineRoomService();
  const client2 = new OnlineRoomService();
  const classicClient = new OnlineRoomService();

  const p1Feedbacks: OnlineActionFeedbackPayload[] = [];
  const unsubFeedback1 = client1.subscribeActionFeedback((fb) => {
    p1Feedbacks.push(fb);
  });

  try {
    // 1. Crear sala Aegis-Hex con 2 jugadores (B-1 y B-2)
    console.log('\n[1/5] Conectando 2 jugadores a la estación Aegis-Hex (6400×6400)...');
    const created = await client1.createPrivateRoom('PilotoUno', {
      stationMode: true,
      endpointOverride: wsUrl,
    });
    assert.equal(created, true);

    await waitForCondition(
      () => client1.getSnapshot().connectionState === 'CONNECTED' && client1.getSnapshot().players.length === 1,
      5000,
      'client1 conectado'
    );
    const roomCode = client1.getSnapshot().roomCode;
    const p1Id = client1.getSnapshot().localSessionId;

    const joined = await client2.joinRoomByCode(roomCode, 'PilotoDos', {
      endpointOverride: wsUrl,
    });
    assert.equal(joined, true);

    await waitForCondition(
      () => client1.getSnapshot().players.length === 2 && client2.getSnapshot().players.length === 2,
      5000,
      'ambos jugadores sincronizados'
    );
    const p2Id = client2.getSnapshot().localSessionId;

    // 2. Iniciar partida y desembarcar P1 en B-1
    console.log('[2/5] Iniciando partida, desembarcando P1 en B-1 y probando Terminal del Hangar...');
    client1.requestStartMatch();
    await waitForCondition(
      () => client1.getSnapshot().phase === 'IN_GAME' && client2.getSnapshot().phase === 'IN_GAME',
      5000,
      'partida IN_GAME'
    );

    client1.requestToggleEmbark('DISEMBARK');
    await waitForCondition(
      () => findPlayer(client1, p1Id)?.controlMode === 'PILOT',
      5000,
      'P1 en modo PILOT'
    );

    // Caminar con P1 desde B-1 (2430, 3855) hasta HANGAR_CONSOLE (3200, 3824)
    let seq1 = 1;
    for (let i = 0; i < 95; i++) {
      const cur = findPlayer(client1, p1Id)!;
      const dx = STATION_TERMINALS.HANGAR_CONSOLE.x - cur.x;
      const dy = STATION_TERMINALS.HANGAR_CONSOLE.y - cur.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= 45) break;
      client1.sendPlayerInput({
        seq: seq1++,
        moveX: dx / dist,
        moveY: dy / dist,
        aimAngle: 0,
        isPrimaryFirePressed: false,
      });
      await delay(45);
    }
    client1.sendPlayerInput({
      seq: seq1++,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      isPrimaryFirePressed: false,
    });
    await delay(100);

    const p1AtHangarConsole = findPlayer(client1, p1Id)!;
    assert(
      isEntityInStationTerminalRange(
        p1AtHangarConsole.x,
        p1AtHangarConsole.y,
        'HANGAR_CONSOLE',
        'PILOT'
      ),
      `P1 debe estar en rango de HANGAR_CONSOLE (pos actual: ${p1AtHangarConsole.x}, ${p1AtHangarConsole.y})`
    );

    // Probar realineación segura en bahía propia (HANGAR_REALIGN_SHIP)
    const fbCountBeforeRealign = p1Feedbacks.length;
    client1.requestHangarRealignShip();
    await waitForCondition(
      () => p1Feedbacks.length > fbCountBeforeRealign,
      5000,
      'feedback de HANGAR_REALIGN_SHIP recibido'
    );
    const realignFb = p1Feedbacks[p1Feedbacks.length - 1];
    assert.equal(realignFb.accepted, true);
    const p1AfterRealign = findPlayer(client1, p1Id)!;
    assert.equal(Math.round(p1AfterRealign.shipX), HANGAR_BAYS[0].shipX);
    assert.equal(Math.round(p1AfterRealign.shipY), HANGAR_BAYS[0].shipY);
    console.log(`  ✓ P1 caminó a HANGAR_CONSOLE (${Math.round(p1AtHangarConsole.x)}, ${Math.round(p1AtHangarConsole.y)}) y realineó su nave en B-1`);

    // 3. Caminar desde HANGAR_CONSOLE (3200, 3824) hasta WORKSHOP_CONSOLE (3920, 3555) a través de D-WRK-S (X=3920, Y=3750)
    console.log('[3/5] Caminando hacia el Taller (WORKSHOP_CONSOLE) por la puerta D-WRK-S...');
    for (let i = 0; i < 115; i++) {
      const cur = findPlayer(client1, p1Id)!;
      // Primero ir a X=3920 en el hangar (Y=3810) y luego subir al norte por D-WRK-S hasta (3920, 3555)
      const targetX = STATION_TERMINALS.WORKSHOP_CONSOLE.x;
      const targetY =
        Math.abs(cur.x - targetX) > 35
          ? 3810
          : STATION_TERMINALS.WORKSHOP_CONSOLE.y;
      const dx = targetX - cur.x;
      const dy = targetY - cur.y;
      const dist = Math.hypot(dx, dy);
      if (
        Math.hypot(
          STATION_TERMINALS.WORKSHOP_CONSOLE.x - cur.x,
          STATION_TERMINALS.WORKSHOP_CONSOLE.y - cur.y
        ) <= 45
      ) {
        break;
      }
      client1.sendPlayerInput({
        seq: seq1++,
        moveX: dx / (dist || 1),
        moveY: dy / (dist || 1),
        aimAngle: -Math.PI / 2,
        isPrimaryFirePressed: false,
      });
      await delay(45);
    }
    client1.sendPlayerInput({
      seq: seq1++,
      moveX: 0,
      moveY: 0,
      aimAngle: -Math.PI / 2,
      isPrimaryFirePressed: false,
    });
    await delay(100);

    const p1AtWorkshop = findPlayer(client1, p1Id)!;
    assert(
      isEntityInStationTerminalRange(
        p1AtWorkshop.x,
        p1AtWorkshop.y,
        'WORKSHOP_CONSOLE',
        'PILOT'
      ),
      `P1 debe estar en rango de WORKSHOP_CONSOLE (pos actual: ${p1AtWorkshop.x}, ${p1AtWorkshop.y})`
    );

    // Cambiar perfil de calibración en el Taller y verificar sincronización a ambos clientes
    const fbBeforeCalib = p1Feedbacks.length;
    client1.requestSetCalibrationProfile('THERMAL_BALANCE');
    await waitForCondition(
      () =>
        p1Feedbacks.length > fbBeforeCalib &&
        findPlayer(client1, p1Id)?.calibrationProfileId === 'THERMAL_BALANCE' &&
        findPlayer(client2, p1Id)?.calibrationProfileId === 'THERMAL_BALANCE',
      5000,
      'calibrationProfileId sincronizado en client1 y client2'
    );
    assert.equal(findPlayer(client1, p2Id)?.calibrationProfileId, 'STANDARD');
    console.log(`  ✓ P1 entró al Taller (${Math.round(p1AtWorkshop.x)}, ${Math.round(p1AtWorkshop.y)}) y configuró el perfil THERMAL_BALANCE`);

    // 4. Prueba de seguridad en vivo: enviar payloads maliciosos/manipulados por WebSocket
    console.log('[4/5] Verificando rechazo de payloads maliciosos en vivo y aislamiento entre jugadores...');
    const rawSdkClient = new Client(wsUrl);
    const attackerRoom = await rawSdkClient.joinById(client1.getSnapshot().roomId, {
      name: 'AuditorSec',
    });
    await waitForCondition(
      () => client1.getSnapshot().players.length === 3,
      5000,
      'tercer cliente conectado'
    );

    const p2BeforeAttack = findPlayer(client2, p2Id)!;
    // Intentar inyectar campos prohibidos en reparación, compra, calibración y realineación
    attackerRoom.send(PHASE1_MESSAGE_TYPES.STATION_REPAIR, {
      mode: 'FULL',
      targetSessionId: p2Id,
      cost: 0,
      shipCurrentHp: 9999,
    });
    attackerRoom.send(PHASE1_MESSAGE_TYPES.STATION_BUY_SKILL, {
      skillId: 'PULSE_OVERDRIVE',
      modules: 9999,
      parts: 9999,
    });
    attackerRoom.send(PHASE1_MESSAGE_TYPES.HANGAR_REALIGN_SHIP, {
      bayIndex: 1,
      assignedBayIndex: 1,
      targetSessionId: p2Id,
    });
    attackerRoom.send(PHASE1_MESSAGE_TYPES.WORKSHOP_SET_CALIBRATION, {
      profileId: 'DIAGNOSTIC_SYNC',
      targetSessionId: p2Id,
    });

    await delay(200);
    const p2AfterAttack = findPlayer(client2, p2Id)!;
    const attackerSnapshot = findPlayer(client1, attackerRoom.sessionId)!;
    assert.equal(p2AfterAttack.assignedBayIndex, p2BeforeAttack.assignedBayIndex);
    assert.equal(p2AfterAttack.calibrationProfileId, 'STANDARD');
    assert.equal(attackerSnapshot.purchasedSkillIds.length, 0);
    assert.equal(attackerSnapshot.calibrationProfileId, 'STANDARD');
    await attackerRoom.leave();
    console.log('  ✓ Todos los payloads manipulados fueron bloqueados por el servidor sin alterar a ningún jugador');

    // 5. Regresión de modo online clásico (stationMode: false, 4200×4200)
    console.log('[5/5] Verificando no regresión en sala online clásica (4200×4200)...');
    const classicCreated = await classicClient.createPrivateRoom('Clasico', {
      stationMode: false,
      endpointOverride: wsUrl,
    });
    assert.equal(classicCreated, true);
    await waitForCondition(
      () => classicClient.getSnapshot().connectionState === 'CONNECTED',
      5000,
      'classicClient conectado'
    );
    const classicSnap = classicClient.getSnapshot();
    assert.equal(classicSnap.stationLayoutActive, false);
    assert.equal(classicSnap.worldWidth, 4200);
    assert.equal(classicSnap.worldHeight, 4200);
    console.log('  ✓ Modo online clásico (4200×4200) permanece intacto');
  } finally {
    unsubFeedback1();
    await client1.leaveRoom();
    await client2.leaveRoom();
    await classicClient.leaveRoom();
    await gameServer.gracefullyShutdown(false);
  }
}

async function main(): Promise<void> {
  console.log('====================================================================');
  console.log(' GEOMETRIC ARENA — PRUEBAS AUTOMATIZADAS ETAPA 4.1 (HANGAR Y TALLER)');
  console.log('====================================================================');
  runDeterministicStage41Tests();
  await runLiveMultiplayerStage41Tests();
  console.log('\n✅ TODAS LAS PRUEBAS DE LA ETAPA 4.1 PASARON CON ÉXITO.');
}

main().catch((err) => {
  console.error('❌ Error en pruebas de Etapa 4.1:', err);
  process.exit(1);
});
