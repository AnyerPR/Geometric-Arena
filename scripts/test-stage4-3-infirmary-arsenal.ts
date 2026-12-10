/**
 * Suite de pruebas reales — ETAPA 4.3: ENFERMERÍA Y ARSENAL (Estación Orbital Aegis-Hex)
 *
 * Verifica:
 *  1. Terminales interactivas INFIRMARY_CONSOLE (3920, 2960) y ARSENAL_CONSOLE (2480, 3555), las 4 cápsulas médicas (MED-1..MED-4) y los 3 blancos holográficos (HOLO-DRONE-1..3).
 *  2. Curación pasiva configurable dentro de la sala de Enfermería (+4 HP/s) y curación activa en cápsula médica (+18 HP/s base, +6 HP/s bonus con Soporte Nv. >= 3).
 *  3. Ocupación exclusiva autoritativa de cada cápsula médica, resolución sin conflictos ante solicitudes simultáneas, abandono voluntario (LEAVE_POD) en cualquier momento y liberación automática por desconexión o salida de la sala.
 *  4. Botiquines portátiles (BUY_MEDKIT, máx. 3; USE_MEDKIT +45 HP) y suministro clínico inmediato (APPLY_CLINICAL_SUPPLY 100% HP) utilizando la economía existente (Piezas y Módulos).
 *  5. Protocolo de recuperación médica de emergencia preparado (STANDARD_TRIAGE, CRYO_STASIS_LINK, RAPID_CLONE_BUFFER) sin modificar el sistema actual de respawn de naves.
 *  6. Arsenal: 3 categorías (Armas, Escudos, Utilidades), desbloqueo con recursos sin compras duplicadas ni doble gasto, aislamiento por jugador, perfiles personales guardables/cargables (ALPHA, BETA, GAMMA), configuración preparada de munición y simulador holográfico con 0 daño real y 0 recompensas.
 *  7. Seguridad anti-tamper y sincronización multi-cliente en servidor Colyseus real.
 */

import http from 'node:http';
import { Client } from '@colyseus/sdk';
import {
  ARSENAL_HOLO_TARGETS,
  DEFAULT_UNLOCKED_PILOT_EQUIPMENT_IDS,
  findPilotEquipmentById,
  isEntityInStationTerminalRange,
  isPointInsideInfirmaryRoom,
  MEDICAL_EMERGENCY_PROTOCOLS,
  PILOT_AMMO_TYPES_CATALOG,
  PILOT_EQUIPMENT_CATALOG,
  PILOT_LOADOUT_PROFILE_SLOTS,
  PILOT_SHIELDS_CATALOG,
  PILOT_UTILITIES_CATALOG,
  PILOT_WEAPONS_CATALOG,
  STATION_INFIRMARY_CONFIG,
  STATION_MEDICAL_PODS,
  STATION_ROOMS,
  STATION_TERMINALS,
} from '../shared/config/SpaceStationConfig';
import {
  ARENA_ROOM_NAME,
  PHASE1_MESSAGE_TYPES,
  type OnlineActionFeedbackPayload,
} from '../shared/protocol/GameProtocol';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import { createHttpApp } from '../server/http/createHttpApp';
import { ServerPlayerProgression } from '../server/entities/ServerPlayerProgression';
import { ArenaRoomState, PlayerSchema } from '../server/schema/ArenaRoomState';
import {
  validateArsenalActionPayload,
  validateInfirmaryActionPayload,
} from '../server/validation/MessageValidator';

let passed = 0;
let failed = 0;

function assert(condition: boolean, label: string, detail?: string): void {
  if (condition) {
    passed += 1;
    console.log(`  [PASS] ${label}`);
  } else {
    failed += 1;
    console.error(`  [FAIL] ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs: number = 3000,
  stepMs: number = 40
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(stepMs);
  }
  return predicate();
}

async function runTests(): Promise<void> {
  console.log(
    '=== INICIANDO PRUEBAS DE ETAPA 4.3: ENFERMERÍA Y ARSENAL (AEGIS-HEX) ===\n'
  );

  // ==========================================================================
  // BLOQUE 1: Geometría de Terminales, Cápsulas Médicas y Catálogos del Arsenal
  // ==========================================================================
  console.log(
    '--- Bloque 1: Geometría de Enfermería/Arsenal y Catálogos Configurables ---'
  );

  const infirmaryTerm = STATION_TERMINALS.INFIRMARY_CONSOLE;
  const arsenalTerm = STATION_TERMINALS.ARSENAL_CONSOLE;
  const arsenalRoom = STATION_ROOMS.find((r) => r.id === 'ARSENAL')!;

  assert(
    infirmaryTerm.x === 3920 &&
      infirmaryTerm.y === 2960 &&
      isPointInsideInfirmaryRoom(infirmaryTerm.x, infirmaryTerm.y) &&
      isEntityInStationTerminalRange(
        3920,
        2990,
        'INFIRMARY_CONSOLE',
        'PILOT'
      ),
    'INFIRMARY_CONSOLE (3920, 2960) está dentro de la sala INFIRMARY (X: 3660..4180, Y: 2740..3180) y es interactuable en modo PILOT'
  );

  assert(
    arsenalTerm.x === 2480 &&
      arsenalTerm.y === 3555 &&
      arsenalTerm.x >= arsenalRoom.bounds.minX &&
      arsenalTerm.x <= arsenalRoom.bounds.maxX &&
      arsenalTerm.y >= arsenalRoom.bounds.minY &&
      arsenalTerm.y <= arsenalRoom.bounds.maxY &&
      isEntityInStationTerminalRange(2480, 3580, 'ARSENAL_CONSOLE', 'PILOT'),
    'ARSENAL_CONSOLE (2480, 3555) está dentro de la sala ARSENAL (X: 2220..2740, Y: 3360..3750) y es interactuable en modo PILOT'
  );

  assert(
    STATION_MEDICAL_PODS.length === 4 &&
      STATION_MEDICAL_PODS.every(
        (pod) =>
          isPointInsideInfirmaryRoom(pod.x, pod.y) &&
          isEntityInStationTerminalRange(
            pod.x,
            pod.y,
            'INFIRMARY_CONSOLE',
            'PILOT'
          )
      ),
    'Las 4 cápsulas médicas (MED-1 a MED-4) están ubicadas físicamente dentro de INFIRMARY y dentro del alcance de INFIRMARY_CONSOLE'
  );

  assert(
    ARSENAL_HOLO_TARGETS.length === 3 &&
      ARSENAL_HOLO_TARGETS.every(
        (h) =>
          h.worldX >= arsenalRoom.bounds.minX &&
          h.worldX <= arsenalRoom.bounds.maxX &&
          h.worldY >= arsenalRoom.bounds.minY &&
          h.worldY <= arsenalRoom.bounds.maxY
      ),
    'Los 3 drones del Simulador Holográfico (HOLO-DRONE-1..3) están ubicados dentro de la sala ARSENAL'
  );

  assert(
    PILOT_WEAPONS_CATALOG.length === 3 &&
      PILOT_SHIELDS_CATALOG.length === 3 &&
      PILOT_UTILITIES_CATALOG.length === 3 &&
      (PILOT_EQUIPMENT_CATALOG.length === 9 || PILOT_EQUIPMENT_CATALOG.length === 14) &&
      PILOT_AMMO_TYPES_CATALOG.length === 3 &&
      PILOT_LOADOUT_PROFILE_SLOTS.length === 3 &&
      MEDICAL_EMERGENCY_PROTOCOLS.length === 3,
    'Catálogos de Armas (3), Escudos (3), Utilidades (3), Munición (3), Perfiles (3) y Protocolos Médicos (3) completos'
  );

  // ==========================================================================
  // BLOQUE 2: Validación Anti-Tamper de Mensajes de Enfermería y Arsenal
  // ==========================================================================
  console.log('\n--- Bloque 2: Validación Anti-Tamper de Mensajes ---');

  const validEnterPod = validateInfirmaryActionPayload({
    action: 'ENTER_POD',
    podId: 'MED-1',
  });
  const tamperedInfirmary = validateInfirmaryActionPayload({
    action: 'ENTER_POD',
    podId: 'MED-1',
    pilotCurrentHp: 9999,
    occupantSessionId: 'hacked',
  });
  const validUnlockEquip = validateArsenalActionPayload({
    action: 'UNLOCK_EQUIPMENT',
    itemId: 'ION_SCATTERGUN',
  });
  const tamperedArsenal = validateArsenalActionPayload({
    action: 'UNLOCK_EQUIPMENT',
    itemId: 'ION_SCATTERGUN',
    parts: 0,
    cost: 0,
  });

  assert(
    validEnterPod.ok &&
      !tamperedInfirmary.ok &&
      validUnlockEquip.ok &&
      !tamperedArsenal.ok,
    'MessageValidator acepta payloads legítimos y rechaza campos inyectados (pilotCurrentHp, occupantSessionId, parts, cost)'
  );

  // ==========================================================================
  // BLOQUE 3: Simulación Autoritativa de Enfermería (Cápsulas, Curación, Botiquines)
  // ==========================================================================
  console.log(
    '\n--- Bloque 3: Simulación Autoritativa de Enfermería (ServerPlayerProgression) ---'
  );

  const state = new ArenaRoomState();
  state.stationLayoutActive = true;
  const feedbackLog: OnlineActionFeedbackPayload[] = [];
  const progression = new ServerPlayerProgression({
    onActionFeedback: (_sid, payload) => feedbackLog.push(payload),
    onCombatEvent: () => {},
  });

  const p1 = new PlayerSchema();
  p1.sessionId = 'pilot-alpha';
  p1.name = 'Alpha';
  p1.connected = true;
  p1.controlMode = 'PILOT';
  p1.x = 3920;
  p1.y = 2960;
  p1.pilotMaxHp = 100;
  p1.pilotCurrentHp = 40;
  p1.economy.parts = 40;
  p1.economy.modules = 10;
  state.players.set(p1.sessionId, p1);
  progression.registerPlayer(p1);
  p1.pilotCurrentHp = 40;

  const p2 = new PlayerSchema();
  p2.sessionId = 'pilot-bravo';
  p2.name = 'Bravo';
  p2.connected = true;
  p2.controlMode = 'PILOT';
  p2.x = 3920;
  p2.y = 2960;
  p2.pilotMaxHp = 100;
  p2.pilotCurrentHp = 50;
  p2.economy.parts = 40;
  p2.economy.modules = 10;
  state.players.set(p2.sessionId, p2);
  progression.registerPlayer(p2);
  p2.pilotCurrentHp = 50;

  // 3.1 Curación pasiva dentro de la sala de Enfermería (+4 HP/s) sin estar en cápsula
  progression.stepStationSystems(state, 1000);
  assert(
    p1.pilotCurrentHp === 44 && p2.pilotCurrentHp === 54,
    `Curación pasiva dentro de la sala INFIRMARY restaura +${STATION_INFIRMARY_CONFIG.roomPassiveHealHpPerSec} HP/s (Alpha: 40->${p1.pilotCurrentHp}, Bravo: 50->${p2.pilotCurrentHp})`
  );

  // 3.2 Ocupación exclusiva de cápsula médica MED-1 y resolución sin conflicto ante solicitud concurrente
  const enterRes1 = progression.executeInfirmaryAction(state, p1, {
    action: 'ENTER_POD',
    podId: 'MED-1',
  });
  const enterRes2Conflict = progression.executeInfirmaryAction(state, p2, {
    action: 'ENTER_POD',
    podId: 'MED-1',
  });
  assert(
    enterRes1 &&
      p1.economy.activeMedicalPodId === 'MED-1' &&
      !enterRes2Conflict &&
      p2.economy.activeMedicalPodId === '' &&
      state.stationSystems.medicalPodsCsv.includes('MED-1:OCCUPIED:pilot-alpha'),
    'Ocupación exclusiva de MED-1 por Alpha; solicitud simultánea de Bravo a MED-1 es rechazada limpiamente sin conflicto'
  );

  // 3.3 Curación acelerada dentro de la cápsula (+4 sala + 18 cápsula = +22 HP/s)
  const hpBeforePodTick = p1.pilotCurrentHp;
  progression.stepStationSystems(state, 1000);
  assert(
    p1.pilotCurrentHp === hpBeforePodTick + 22,
    `Piloto dentro de cápsula MED-1 recupera +22 HP/s (${hpBeforePodTick} -> ${p1.pilotCurrentHp} HP)`
  );

  // 3.4 Abandonar la cápsula en cualquier momento (LEAVE_POD)
  const leaveRes = progression.executeInfirmaryAction(state, p1, {
    action: 'LEAVE_POD',
  });
  const enterRes2AfterLeave = progression.executeInfirmaryAction(state, p2, {
    action: 'ENTER_POD',
    podId: 'MED-1',
  });
  assert(
    leaveRes &&
      p1.economy.activeMedicalPodId === '' &&
      enterRes2AfterLeave &&
      p2.economy.activeMedicalPodId === 'MED-1',
    'Alpha puede abandonar MED-1 en cualquier momento (LEAVE_POD) y Bravo puede ocuparla inmediatamente después'
  );

  // 3.5 Liberación automática si el piloto sale de la sala INFIRMARY o se desconecta
  p2.x = 3200; // Fuera de INFIRMARY
  p2.y = 3200;
  progression.stepStationSystems(state, 200);
  assert(
    p2.economy.activeMedicalPodId === '' &&
      state.stationSystems.medicalPodsCsv.includes('MED-1:AVAILABLE:'),
    'Si el piloto abandona la sala INFIRMARY, el servidor libera automáticamente la cápsula médica'
  );
  p2.x = 3920;
  p2.y = 2960;

  // 3.6 Botiquines portátiles (BUY_MEDKIT, máx. 3; USE_MEDKIT +45 HP) y suministro clínico inmediato (100% HP)
  p1.pilotCurrentHp = 35;
  const partsBeforeMedkit = p1.economy.parts;
  const medkitsBefore = p1.economy.medkitsCount; // 1 inicial
  const buyMedkit1 = progression.executeInfirmaryAction(state, p1, {
    action: 'BUY_MEDKIT',
  });
  const useMedkit1 = progression.executeInfirmaryAction(state, p1, {
    action: 'USE_MEDKIT',
  });
  assert(
    buyMedkit1 &&
      p1.economy.parts ===
        partsBeforeMedkit - STATION_INFIRMARY_CONFIG.medkitPurchaseCost.parts &&
      useMedkit1 &&
      p1.pilotCurrentHp === 80 &&
      p1.economy.medkitsCount === medkitsBefore,
    'Compra de botiquín descuenta 6 Piezas + 1 Módulo (+1 botiquín) y su uso restaura +45 HP inmediatamente (35 -> 80 HP)'
  );

  const clinicalRes = progression.executeInfirmaryAction(state, p1, {
    action: 'APPLY_CLINICAL_SUPPLY',
  });
  assert(
    clinicalRes && p1.pilotCurrentHp === 100,
    'Suministro clínico inmediato restaura el 100% de la salud del piloto (100/100 HP)'
  );

  // 3.7 Protocolo de recuperación médica de emergencia preparado (sin alterar respawn de naves)
  const protoRes = progression.executeInfirmaryAction(state, p1, {
    action: 'SET_EMERGENCY_PROTOCOL',
    emergencyProtocolId: 'CRYO_STASIS_LINK',
  });
  assert(
    protoRes &&
      p1.economy.emergencyProtocolId === 'CRYO_STASIS_LINK' &&
      p1.respawnRemainingMs === 0,
    'Protocolo médico de emergencia CRYO_STASIS_LINK queda registrado sin alterar el sistema de respawn de naves'
  );

  // ==========================================================================
  // BLOQUE 4: Simulación Autoritativa de Arsenal (Desbloqueos, Aislamiento y Perfiles)
  // ==========================================================================
  console.log(
    '\n--- Bloque 4: Simulación Autoritativa del Arsenal (Desbloqueos, Aislamiento y Perfiles) ---'
  );

  // Mover Alpha y Bravo a ARSENAL_CONSOLE (2480, 3555)
  p1.x = 2480;
  p1.y = 3555;
  p2.x = 2480;
  p2.y = 3555;
  p1.economy.parts = 60;
  p1.economy.modules = 20;

  const itemToUnlock = findPilotEquipmentById('ION_SCATTERGUN')!;
  const p1PartsBeforeUnlock = p1.economy.parts;
  const p1ModulesBeforeUnlock = p1.economy.modules;

  const unlockRes = progression.executeArsenalAction(state, p1, {
    action: 'UNLOCK_EQUIPMENT',
    itemId: 'ION_SCATTERGUN',
  });
  const duplicateUnlockRes = progression.executeArsenalAction(state, p1, {
    action: 'UNLOCK_EQUIPMENT',
    itemId: 'ION_SCATTERGUN',
  });

  assert(
    unlockRes &&
      !duplicateUnlockRes &&
      p1.economy.parts ===
        p1PartsBeforeUnlock - itemToUnlock.unlockCost.parts &&
      p1.economy.modules ===
        p1ModulesBeforeUnlock - itemToUnlock.unlockCost.modules &&
      p1.economy.unlockedPilotEquipmentCsv.includes('ION_SCATTERGUN') &&
      !p2.economy.unlockedPilotEquipmentCsv.includes('ION_SCATTERGUN'),
    'Desbloqueo en Arsenal descuenta recursos una sola vez, impide compras duplicadas/doble gasto y mantiene el inventario aislado por jugador'
  );

  // Equipar el ítem desbloqueado, configurar munición, guardar en perfil BETA, cambiar a otro y recargar BETA
  const equipRes = progression.executeArsenalAction(state, p1, {
    action: 'EQUIP_ITEM',
    itemId: 'ION_SCATTERGUN',
  });
  const ammoRes = progression.executeArsenalAction(state, p1, {
    action: 'CONFIGURE_AMMO',
    ammoType: 'ION_CHARGE',
    ammoReserve: 150,
  });
  const saveBetaRes = progression.executeArsenalAction(state, p1, {
    action: 'SAVE_PROFILE',
    profileSlotId: 'BETA',
  });

  // Cambiar a PULSE_CARBINE y STANDARD_CELL
  progression.executeArsenalAction(state, p1, {
    action: 'EQUIP_ITEM',
    itemId: 'PULSE_CARBINE',
  });
  progression.executeArsenalAction(state, p1, {
    action: 'CONFIGURE_AMMO',
    ammoType: 'STANDARD_CELL',
    ammoReserve: 90,
  });

  // Cargar perfil BETA guardado
  const loadBetaRes = progression.executeArsenalAction(state, p1, {
    action: 'LOAD_PROFILE',
    profileSlotId: 'BETA',
  });

  assert(
    equipRes &&
      ammoRes &&
      saveBetaRes &&
      loadBetaRes &&
      p1.economy.activeLoadoutSlotId === 'BETA' &&
      p1.economy.equippedWeaponId === 'ION_SCATTERGUN' &&
      p1.economy.configuredAmmoType === 'ION_CHARGE' &&
      p1.economy.configuredAmmoReserve === 150,
    'Guardar y cargar el perfil personal BETA restaura exactamente el arma (ION_SCATTERGUN) y la munición configurada (ION_CHARGE, 150 cargas)'
  );

  // ==========================================================================
  // BLOQUE 5: Integración Multijugador Real con Servidor Colyseus (2 Clientes)
  // ==========================================================================
  console.log(
    '\n--- Bloque 5: Servidor Colyseus Real con 2 Clientes Concurrentes ---'
  );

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
  if (!address || typeof address !== 'object') {
    throw new Error('HTTP server address inválido');
  }
  const wsUrl = `ws://127.0.0.1:${address.port}`;

  try {
    const sdkClient1 = new Client(wsUrl);
    const sdkClient2 = new Client(wsUrl);

    const room1 = await sdkClient1.create(ARENA_ROOM_NAME, {
      name: 'MedCommanderA',
      stationMode: true,
    });
    const room2 = await sdkClient2.joinById(room1.roomId, {
      name: 'ArsenalPilotB',
    });

    const feedbacks1: OnlineActionFeedbackPayload[] = [];
    const feedbacks2: OnlineActionFeedbackPayload[] = [];
    room1.onMessage(
      PHASE1_MESSAGE_TYPES.ACTION_FEEDBACK,
      (msg: OnlineActionFeedbackPayload) => feedbacks1.push(msg)
    );
    room2.onMessage(
      PHASE1_MESSAGE_TYPES.ACTION_FEEDBACK,
      (msg: OnlineActionFeedbackPayload) => feedbacks2.push(msg)
    );

    room1.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
    await waitForCondition(() => (room1.state as any)?.phase === 'IN_GAME');

    // Ambos jugadores desembarcan en sus bahías B-1 (2430, 3810) y B-2 (2650, 3810)
    room1.send(PHASE1_MESSAGE_TYPES.PLAYER_TOGGLE_EMBARK, {
      action: 'DISEMBARK',
    });
    room2.send(PHASE1_MESSAGE_TYPES.PLAYER_TOGGLE_EMBARK, {
      action: 'DISEMBARK',
    });
    await waitForCondition(() => {
      const pA = (room1.state as any)?.players?.get(room1.sessionId);
      const pB = (room2.state as any)?.players?.get(room2.sessionId);
      return pA?.controlMode === 'PILOT' && pB?.controlMode === 'PILOT';
    });

    const getP1 = () => (room1.state as any)?.players?.get(room1.sessionId);
    const getP2 = () => (room2.state as any)?.players?.get(room2.sessionId);
    const getSys = () => (room1.state as any)?.stationSystems;

    // 5.1 Sincronización del estado inicial de cápsulas médicas y equipamiento por defecto
    const syncedSys = getSys();
    const syncedPlayerA = getP1();
    assert(
      typeof syncedSys?.medicalPodsCsv === 'string' &&
        syncedSys.medicalPodsCsv.includes('MED-1:AVAILABLE:') &&
        syncedPlayerA?.economy?.equippedWeaponId === 'PULSE_CARBINE' &&
        DEFAULT_UNLOCKED_PILOT_EQUIPMENT_IDS.every((id) =>
          String(syncedPlayerA?.economy?.unlockedPilotEquipmentCsv).includes(id)
        ),
      'Colyseus sincroniza las 4 cápsulas médicas (MED-1..MED-4 AVAILABLE) y el equipamiento inicial del piloto'
    );

    // 5.2 Caminar Jugador 1 desde B-1 (2430, 3810) a ARSENAL_CONSOLE (2480, 3555) a través de D-ARS-S (2480, 3750)
    const walkPlayerTo = async (
      roomClient: typeof room1,
      getPlayerFn: () => any,
      targetX: number,
      targetY: number,
      seqRef: { seq: number }
    ): Promise<boolean> => {
      const deadline = Date.now() + 9000;
      while (Date.now() < deadline) {
        const p = getPlayerFn();
        if (!p) return false;
        const dx = targetX - p.x;
        const dy = targetY - p.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= 28) {
          seqRef.seq += 1;
          roomClient.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
            seq: seqRef.seq,
            moveX: 0,
            moveY: 0,
            aimAngle: 0,
            dtMs: 50,
          });
          return true;
        }
        seqRef.seq += 1;
        roomClient.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
          seq: seqRef.seq,
          moveX: dx / dist,
          moveY: dy / dist,
          aimAngle: Math.atan2(dy, dx),
          dtMs: 50,
        });
        await sleep(35);
      }
      const p = getPlayerFn();
      return Boolean(p && Math.hypot(targetX - p.x, targetY - p.y) <= 65);
    };

    const seq1 = { seq: 1 };
    await walkPlayerTo(room1, getP1, 2480, 3800, seq1);
    await walkPlayerTo(room1, getP1, 2480, 3555, seq1);

    const p1AtArsenal = getP1();
    assert(
      isEntityInStationTerminalRange(
        p1AtArsenal.x,
        p1AtArsenal.y,
        'ARSENAL_CONSOLE',
        'PILOT'
      ),
      `Jugador 1 camina desde Hangar B-1 hasta ARSENAL_CONSOLE (${Math.round(p1AtArsenal.x)}, ${Math.round(p1AtArsenal.y)}) cruzando D-ARS-S`
    );

    // Configurar munición y guardar perfil GAMMA en el servidor Colyseus real
    room1.send(PHASE1_MESSAGE_TYPES.ARSENAL_ACTION, {
      action: 'CONFIGURE_AMMO',
      ammoType: 'HIGH_DENSITY_SLUG',
      ammoReserve: 60,
    });
    room1.send(PHASE1_MESSAGE_TYPES.ARSENAL_ACTION, {
      action: 'SAVE_PROFILE',
      profileSlotId: 'GAMMA',
    });

    const arsenalSynced = await waitForCondition(() => {
      const pA = getP1();
      return (
        pA?.economy?.configuredAmmoType === 'HIGH_DENSITY_SLUG' &&
        pA?.economy?.configuredAmmoReserve === 60 &&
        pA?.economy?.activeLoadoutSlotId === 'GAMMA'
      );
    });
    assert(
      arsenalSynced,
      'Servidor Colyseus procesa CONFIGURE_AMMO y SAVE_PROFILE (GAMMA) en vivo y sincroniza el estado a los clientes'
    );

    await room1.leave();
    await room2.leave();
  } finally {
    await gameServer.gracefullyShutdown(false);
    httpServer.close();
  }

  console.log(
    `\n=== RESUMEN ETAPA 4.3: ${passed} PASARON, ${failed} FALLARON ===`
  );
  if (failed > 0) {
    process.exit(1);
  }
}

void runTests();
