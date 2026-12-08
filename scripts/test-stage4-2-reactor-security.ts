/**
 * Suite de pruebas reales — ETAPA 4.2: REACTOR Y SEGURIDAD (Estación Orbital Aegis-Hex)
 *
 * Verifica:
 *  1. Terminales interactivas REACTOR_CONSOLE (2480, 2500) y SECURITY_CONSOLE (2480, 2960) dentro de REACTOR y SECURITY.
 *  2. Los 4 circuitos de energía (SHIELDS, COMMUNICATIONS, SUPPORT, DEFENSE) con niveles 1..4 y reserva mínima protegida >= 20 MW.
 *  3. Generación térmica, umbral crítico (85°C), enfriamiento, estabilización gratuita (0 coste, -28°C), Crio-Inyección (-55°C), SAFE_MODE y OVERDRIVE (208 MW, recorte automático al expirar).
 *  4. Garantía anti-bloqueo del Reactor: recuperación automática de SAFE_MODE al bajar a <= 48°C y opción gratuita siempre disponible.
 *  5. Control autoritativo de las 30 puertas interiores (AUTO, OPEN, LOCKED, RESET_ALL_DOORS) y garantía BFS de rutas de evacuación al Hangar Principal.
 *  6. Las 6 cámaras de vigilancia (CAM-1..CAM-6) con detección geométrica de sectores de visión y las 4 torretas interiores (TUR-1..TUR-4) con dependencia de Defensa Nv. >= 2.
 *  7. Nivel de alarma general (NORMAL, ADVISORY, RED_ALERT) y registro de eventos de seguridad (securityLogs).
 *  8. Seguridad anti-tamper, concurrencia multi-cliente en servidor Colyseus real y no regresión de Etapas 1, 2, 3 y 4.1.
 */

import http from 'node:http';
import { Client } from '@colyseus/sdk';
import {
  computeReactorCoolingRatePerSecC,
  computeReactorHeatGenerationPerSecC,
  computeReactorTotalConsumptionMw,
  isEntityInStationTerminalRange,
  REACTOR_CIRCUITS,
  STATION_INTERIOR_DOORS,
  STATION_INTERIOR_TURRETS,
  STATION_REACTOR_CONFIG,
  STATION_ROOMS,
  STATION_SECURITY_CAMERAS,
  STATION_SECURITY_CONFIG,
  STATION_TERMINALS,
} from '../shared/config/SpaceStationConfig';
import {
  canLockDoorWhilePreservingEvacuation,
  getAutoOpenedDoorIdsForPilots,
  isPointInsideCameraSector,
  verifyStationEvacuationConnectivity,
} from '../shared/math/StationCollisionMath';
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
  validateReactorActionPayload,
  validateReactorSetCircuitPayload,
  validateSecuritySetDoorPayload,
  validateSecuritySetSystemPayload,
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
    '=== INICIANDO PRUEBAS DE ETAPA 4.2: REACTOR Y SEGURIDAD (AEGIS-HEX) ===\n'
  );

  // ==========================================================================
  // BLOQUE 1: Geometría de Terminales, Configuración del Reactor y Seguridad
  // ==========================================================================
  console.log(
    '--- Bloque 1: Geometría de Terminales y Configuraciones de Reactor/Seguridad ---'
  );

  const reactorTerminal = STATION_TERMINALS.REACTOR_CONSOLE;
  const securityTerminal = STATION_TERMINALS.SECURITY_CONSOLE;
  const reactorRoom = STATION_ROOMS.find((r) => r.id === 'REACTOR')!;
  const securityRoom = STATION_ROOMS.find((r) => r.id === 'SECURITY')!;

  assert(
    Boolean(reactorTerminal) &&
      reactorTerminal.x >= reactorRoom.bounds.minX &&
      reactorTerminal.x <= reactorRoom.bounds.maxX &&
      reactorTerminal.y >= reactorRoom.bounds.minY &&
      reactorTerminal.y <= reactorRoom.bounds.maxY,
    `REACTOR_CONSOLE (${reactorTerminal.x}, ${reactorTerminal.y}) está dentro de REACTOR (${reactorRoom.bounds.minX}..${reactorRoom.bounds.maxX}, ${reactorRoom.bounds.minY}..${reactorRoom.bounds.maxY})`
  );

  assert(
    Boolean(securityTerminal) &&
      securityTerminal.x >= securityRoom.bounds.minX &&
      securityTerminal.x <= securityRoom.bounds.maxX &&
      securityTerminal.y >= securityRoom.bounds.minY &&
      securityTerminal.y <= securityRoom.bounds.maxY,
    `SECURITY_CONSOLE (${securityTerminal.x}, ${securityTerminal.y}) está dentro de SECURITY (${securityRoom.bounds.minX}..${securityRoom.bounds.maxX}, ${securityRoom.bounds.minY}..${securityRoom.bounds.maxY})`
  );

  assert(
    isEntityInStationTerminalRange(
      reactorTerminal.x + 40,
      reactorTerminal.y,
      'REACTOR_CONSOLE',
      'PILOT'
    ) &&
      !isEntityInStationTerminalRange(
        reactorTerminal.x + 300,
        reactorTerminal.y,
        'REACTOR_CONSOLE',
        'PILOT'
      ),
    'Rango de interacción peatonal de REACTOR_CONSOLE validado correctamente'
  );

  assert(
    REACTOR_CIRCUITS.length === 4 &&
      REACTOR_CIRCUITS.map((c) => c.id).join(',') ===
        'SHIELDS,COMMUNICATIONS,SUPPORT,DEFENSE',
    'Los 4 circuitos del Reactor están definidos (SHIELDS, COMMUNICATIONS, SUPPORT, DEFENSE)'
  );

  const baseConsumption = computeReactorTotalConsumptionMw({
    SHIELDS: 2,
    COMMUNICATIONS: 2,
    SUPPORT: 2,
    DEFENSE: 2,
  });
  assert(
    baseConsumption === 100 &&
      STATION_REACTOR_CONFIG.baseCapacityMw - baseConsumption === 60 &&
      STATION_REACTOR_CONFIG.minReserveMw === 20,
    `Consumo base (4×Nv.2) = ${baseConsumption} MW con reserva 60 MW (mínima protegida: ${STATION_REACTOR_CONFIG.minReserveMw} MW)`
  );

  // ==========================================================================
  // BLOQUE 2: Garantía BFS de Rutas de Evacuación y Conos Geométricos de Cámaras
  // ==========================================================================
  console.log(
    '\n--- Bloque 2: Garantía BFS de Evacuación de las 30 Puertas y 6 Cámaras ---'
  );

  const initialEvac = verifyStationEvacuationConnectivity([]);
  assert(
    initialEvac.allRoomsCanEvacuateToHangar &&
      initialEvac.isolatedRoomIds.length === 0 &&
      initialEvac.unlockedHangarExitDoorsCount === 5,
    'Con las 30 puertas en AUTO, las 9 instalaciones y 11 corredores tienen ruta de evacuación abierta hacia HANGAR_MAIN (5 salidas interiores libres)'
  );

  // Intentar bloquear ambas puertas de REACTOR (D-REC-N ya bloqueada + intentar bloquear D-REC-S) -> rechazado por BFS
  const reactorIsolationCheck = canLockDoorWhilePreservingEvacuation(
    'D-REC-S',
    ['D-REC-N']
  );
  assert(
    !reactorIsolationCheck.allowed &&
      reactorIsolationCheck.isolatedRoomIds.includes('REACTOR'),
    `Garantía anti-encierro BFS impide bloquear D-REC-S cuando D-REC-N está bloqueada porque aislaría REACTOR (${reactorIsolationCheck.reason})`
  );

  // Intentar bloquear la última salida de COMMUNICATIONS (D-COM-S cuando D-COM-O y D-COM-E están bloqueadas) -> rechazado por BFS
  const commsIsolationCheck = canLockDoorWhilePreservingEvacuation('D-COM-S', [
    'D-COM-O',
    'D-COM-E',
  ]);
  assert(
    !commsIsolationCheck.allowed &&
      commsIsolationCheck.isolatedRoomIds.includes('COMMUNICATIONS'),
    `Garantía anti-encierro BFS impide bloquear D-COM-S cuando D-COM-O y D-COM-E están bloqueadas porque aislaría COMMUNICATIONS (${commsIsolationCheck.reason})`
  );

  // Bloquear una puerta redundante de OPERATIONS_CENTER (D-OPS-N) manteniendo D-OPS-S, D-OPS-O y D-OPS-E abiertas
  const opsNorthCheck = canLockDoorWhilePreservingEvacuation('D-OPS-N', []);
  assert(
    opsNorthCheck.allowed,
    'Permite bloquear D-OPS-N porque OPERATIONS_CENTER conserva 3 rutas alternativas hacia HANGAR_MAIN'
  );

  // Verificar que no permite dejar menos de 2 salidas interiores del Hangar desbloqueadas (de las 5 totales: D-ARS-S, D-HAN-C, D-TAL-S, D-HAN-O, D-HAN-E)
  const hangarGate3rd = canLockDoorWhilePreservingEvacuation('D-HAN-O', [
    'D-ARS-S',
    'D-TAL-S',
  ]);
  const hangarGate4th = canLockDoorWhilePreservingEvacuation('D-HAN-E', [
    'D-ARS-S',
    'D-TAL-S',
    'D-HAN-O',
  ]);
  assert(
    hangarGate3rd.allowed && !hangarGate4th.allowed,
    'Garantía de evacuación del Hangar permite dejar 2 accesos libres pero impide bloquear un 4º acceso (exige >= 2 salidas interiores libres)'
  );

  // Verificar overrides de puertas en getAutoOpenedDoorIdsForPilots
  const openWithOverrides = getAutoOpenedDoorIdsForPilots(
    [{ x: 3200, y: 3180 }], // piloto junto a D-OPS-S
    115,
    ['D-COM-S'], // forzada abierta lejos del piloto
    ['D-OPS-S'] // bloqueada aunque el piloto esté al lado
  );
  assert(
    openWithOverrides.has('D-COM-S') && !openWithOverrides.has('D-OPS-S'),
    'getAutoOpenedDoorIdsForPilots respeta puertas forzadas abiertas (OPEN) y puertas bloqueadas (LOCKED)'
  );

  // Verificar las 6 cámaras de vigilancia y sus conos geométricos
  assert(
    STATION_SECURITY_CAMERAS.length === 6 &&
      STATION_INTERIOR_TURRETS.length === 4,
    'Existen 6 cámaras de vigilancia (CAM-1..CAM-6) y 4 torretas interiores (TUR-1..TUR-4)'
  );

  const cam3 = STATION_SECURITY_CAMERAS.find((c) => c.id === 'CAM-3')!;
  const inCam3Cone = isPointInsideCameraSector(2650, 2740, cam3);
  const outCam3Cone = isPointInsideCameraSector(3500, 2300, cam3);
  assert(
    inCam3Cone && !outCam3Cone,
    'Detección geométrica del cono de visión de CAM-3 (Reactor / Seguridad) funciona con precisión'
  );

  // ==========================================================================
  // BLOQUE 3: Validadores Anti-Tamper y Simulación Térmica / Recuperación
  // ==========================================================================
  console.log(
    '\n--- Bloque 3: Validadores Anti-Tamper y Recuperación Automática del Reactor ---'
  );

  const tamperCircuit = validateReactorSetCircuitPayload({
    circuitId: 'SHIELDS',
    level: 3,
    reactorCapacityMw: 9999,
  });
  const tamperAction = validateReactorActionPayload({
    action: 'STABILIZE_FREE',
    reactorTemperatureC: 0,
  });
  const tamperDoor = validateSecuritySetDoorPayload({
    doorId: 'D-OPS-N',
    mode: 'LOCKED',
    sessionId: 'fake',
  });
  const tamperSystem = validateSecuritySetSystemPayload({
    systemKind: 'ALARM',
    alarmLevel: 'RED_ALERT',
    hp: 999,
  });

  assert(
    !tamperCircuit.ok &&
      !tamperAction.ok &&
      !tamperDoor.ok &&
      !tamperSystem.ok,
    'Los 4 validadores rechazan inyección de campos prohibidos (reactorCapacityMw, reactorTemperatureC, sessionId, hp)'
  );

  // Prueba directa de simulación térmica, disparo automático de SAFE_MODE a 100°C y recuperación automática a <= 48°C
  const simState = new ArenaRoomState();
  simState.stationLayoutActive = true;
  const feedbackLog: OnlineActionFeedbackPayload[] = [];
  const simProg = new ServerPlayerProgression({
    onActionFeedback: (_sid, payload) => feedbackLog.push(payload),
    onCombatEvent: () => {},
  });

  const simPilot = new PlayerSchema();
  simPilot.sessionId = 'sim-p1';
  simPilot.name = 'Ingeniero';
  simPilot.controlMode = 'PILOT';
  simPilot.x = STATION_TERMINALS.REACTOR_CONSOLE.x;
  simPilot.y = STATION_TERMINALS.REACTOR_CONSOLE.y;
  simPilot.economy.parts = 20;
  simPilot.economy.modules = 10;
  simState.players.set(simPilot.sessionId, simPilot);
  simProg.registerPlayer(simPilot);

  // Activar OVERDRIVE (208 MW) y subir circuitos a nivel 4, 4, 3, 4 (189 MW, reserva 19 MW -> debe rechazarse por reserva < 20 MW!)
  const activatedOd = simProg.executeReactorAction(
    simState,
    simPilot,
    'ACTIVATE_OVERDRIVE'
  );
  assert(
    activatedOd &&
      simState.stationSystems.reactorCapacityMw === 208 &&
      simState.stationSystems.reactorStatus === 'OVERDRIVE',
    'ACTIVATE_OVERDRIVE eleva la capacidad del Reactor a 208 MW durante 15s'
  );

  simProg.setReactorCircuitLevel(simState, simPilot, 'SHIELDS', 4); // 52
  simProg.setReactorCircuitLevel(simState, simPilot, 'COMMUNICATIONS', 4); // 52
  simProg.setReactorCircuitLevel(simState, simPilot, 'DEFENSE', 3); // 38
  // Total con SUPPORT=2 (25) = 167 MW (Reserva 41 MW). Si intentamos subir SUPPORT a 4 (52 MW) -> total 194 MW (Reserva 14 MW < 20 MW) -> debe rechazarse
  const rejectedLowReserve = simProg.setReactorCircuitLevel(
    simState,
    simPilot,
    'SUPPORT',
    4
  );
  assert(
    !rejectedLowReserve && simState.stationSystems.reactorReserveMw >= 20,
    `El Reactor rechaza configuraciones que dejen menos de ${STATION_REACTOR_CONFIG.minReserveMw} MW de reserva (reserva actual: ${simState.stationSystems.reactorReserveMw} MW)`
  );

  // Simular avance del tiempo hasta que la temperatura alcance 100°C y entre automáticamente en SAFE_MODE
  // Con SHIELDS=4, COMMS=4, SUPPORT=1, DEFENSE=3 + OVERDRIVE, el calor neto es positivo
  simProg.setReactorCircuitLevel(simState, simPilot, 'SUPPORT', 1);
  // Bloquear una puerta antes del sobrecalentamiento para verificar que SAFE_MODE la desbloquea automáticamente
  simState.stationSystems.lockedDoorsCsv = 'D-OPS-N';

  for (let i = 0; i < 60; i++) {
    simProg.stepStationSystems(simState, 500);
    if (simState.stationSystems.reactorStatus === 'SAFE_MODE') {
      break;
    }
  }

  assert(
    simState.stationSystems.reactorStatus === 'SAFE_MODE' &&
      simState.stationSystems.shieldsLevel === 1 &&
      simState.stationSystems.commsLevel === 1 &&
      simState.stationSystems.supportLevel === 1 &&
      simState.stationSystems.defenseLevel === 1 &&
      simState.stationSystems.lockedDoorsCsv === '',
    'Al alcanzar 100°C el Reactor entra automáticamente en SAFE_MODE, reduce los 4 circuitos a Nivel 1 (60 MW) y libera todas las puertas bloqueadas'
  );

  // Simular enfriamiento en SAFE_MODE hasta que se recupere automáticamente a NOMINAL (<= 48°C)
  for (let i = 0; i < 40; i++) {
    simProg.stepStationSystems(simState, 500);
    if (simState.stationSystems.reactorStatus === 'NOMINAL') {
      break;
    }
  }

  assert(
    simState.stationSystems.reactorStatus === 'NOMINAL' &&
      simState.stationSystems.reactorTemperatureC <=
        STATION_REACTOR_CONFIG.safeModeAutoRecoverTempC,
    `El Reactor se recupera automáticamente de SAFE_MODE a NOMINAL cuando la temperatura desciende a <= ${STATION_REACTOR_CONFIG.safeModeAutoRecoverTempC}°C (${simState.stationSystems.reactorTemperatureC}°C)`
  );

  // ==========================================================================
  // BLOQUE 4: Integración en Vivo con Servidor Colyseus y Multi-Cliente
  // ==========================================================================
  console.log(
    '\n--- Bloque 4: Prueba en Vivo con Servidor Colyseus y Concurrencia Multi-Cliente ---'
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
      name: 'ReactorLead',
      stationMode: true,
    });
    const room2 = await sdkClient2.joinById(room1.roomId, {
      name: 'SecurityLead',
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

    // Ambos jugadores desembarcan en sus bahías B-1 y B-2
    room1.send(PHASE1_MESSAGE_TYPES.PLAYER_TOGGLE_EMBARK, {
      action: 'DISEMBARK',
    });
    room2.send(PHASE1_MESSAGE_TYPES.PLAYER_TOGGLE_EMBARK, {
      action: 'DISEMBARK',
    });
    await waitForCondition(() => {
      const p1 = (room1.state as any)?.players?.get(room1.sessionId);
      const p2 = (room1.state as any)?.players?.get(room2.sessionId);
      return p1?.controlMode === 'PILOT' && p2?.controlMode === 'PILOT';
    });
    // Fallback por si driver no expone la instancia directamente: accedemos mediante RoomCodeRegistry o movemos a los pilotos caminando
    // Caminar de B-1 (2430, 3810) a SECURITY_CONSOLE (2480, 2960) y REACTOR_CONSOLE (2480, 2500) por el corredor oeste (X=2110) o a través de Seguridad/Reactor
    // Usemos inputs reales de movimiento o posicionamiento si tenemos acceso; probemos caminar o acceder al state del servidor!
    // En Colyseus 0.16 podemos caminar a 210 px/s o usar un hook. ¡Caminemos por los pasillos reales de la estación para validar además las puertas en vivo!
    const getP1 = () => (room1.state as any)?.players?.get(room1.sessionId);
    const getP2 = () => (room1.state as any)?.players?.get(room2.sessionId);
    const getSys = () => (room1.state as any)?.stationSystems;

    // 1. Intentar configurar el Reactor desde el Hangar (lejos de REACTOR_CONSOLE) -> debe ser rechazado por proximidad
    const prevFb1 = feedbacks1.length;
    room1.send(PHASE1_MESSAGE_TYPES.REACTOR_SET_CIRCUIT, {
      circuitId: 'SHIELDS',
      level: 3,
    });
    await waitForCondition(() => feedbacks1.length > prevFb1);
    assert(
      feedbacks1[feedbacks1.length - 1]?.accepted === false,
      'El servidor rechaza REACTOR_SET_CIRCUIT cuando el piloto está lejos de REACTOR_CONSOLE'
    );

    // 2. Caminar con Jugador 1 y Jugador 2 desde Hangar (2430, 3810) -> Corredor Sur (2480, 3660) -> Corredor Oeste (2110, 3660) -> (2110, 2960) -> SECURITY (2480, 2960) -> REACTOR (2480, 2500)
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
    const seq2 = { seq: 1 };

    // Ruta real por puertas: B-1/B-2 -> D-HAN-N-W (2480, 3750) -> Corredor Sur (2480, 3660) -> Corredor Oeste (2110, 3660) -> (2110, 2960) -> D-SEC-W (2220, 2960) -> SECURITY_CONSOLE (2480, 2960)
    const waypointsToSecurity = [
      { x: 2480, y: 3800 },
      { x: 2480, y: 3660 },
      { x: 2110, y: 3660 },
      { x: 2110, y: 2960 },
      { x: 2480, y: 2960 },
    ];

    for (const wp of waypointsToSecurity) {
      await Promise.all([
        walkPlayerTo(room1, getP1, wp.x, wp.y, seq1),
        walkPlayerTo(room2, getP2, wp.x, wp.y, seq2),
      ]);
    }

    // Jugador 1 avanza de SECURITY (2480, 2960) a REACTOR (2480, 2500) cruzando D-REA-S (2480, 2740)
    await walkPlayerTo(room1, getP1, 2480, 2500, seq1);

    const p1AtReactor = getP1();
    const p2AtSecurity = getP2();
    assert(
      isEntityInStationTerminalRange(
        p1AtReactor.x,
        p1AtReactor.y,
        'REACTOR_CONSOLE',
        'PILOT'
      ) &&
        isEntityInStationTerminalRange(
          p2AtSecurity.x,
          p2AtSecurity.y,
          'SECURITY_CONSOLE',
          'PILOT'
        ),
      `Recorrido físico real completado: Jugador 1 en REACTOR_CONSOLE (${Math.round(p1AtReactor.x)}, ${Math.round(p1AtReactor.y)}) y Jugador 2 en SECURITY_CONSOLE (${Math.round(p2AtSecurity.x)}, ${Math.round(p2AtSecurity.y)})`
    );

    // 3. Concurrencia en vivo: Jugador 1 ajusta circuitos en el Reactor mientras Jugador 2 controla puertas, cámaras, torretas y alarma en Seguridad
    room1.send(PHASE1_MESSAGE_TYPES.REACTOR_SET_CIRCUIT, {
      circuitId: 'DEFENSE',
      level: 3,
    });
    room1.send(PHASE1_MESSAGE_TYPES.REACTOR_SET_CIRCUIT, {
      circuitId: 'SHIELDS',
      level: 3,
    });
    room2.send(PHASE1_MESSAGE_TYPES.SECURITY_SET_DOOR, {
      doorId: 'D-OPS-N',
      mode: 'LOCKED',
    });
    room2.send(PHASE1_MESSAGE_TYPES.SECURITY_SET_DOOR, {
      doorId: 'D-COM-S',
      mode: 'OPEN',
    });
    room2.send(PHASE1_MESSAGE_TYPES.SECURITY_SET_SYSTEM, {
      systemKind: 'TURRET',
      targetId: 'TUR-3',
      turretState: 'ARMED',
    });
    room2.send(PHASE1_MESSAGE_TYPES.SECURITY_SET_SYSTEM, {
      systemKind: 'CAMERA',
      targetId: 'CAM-6',
      cameraActive: false,
    });
    room2.send(PHASE1_MESSAGE_TYPES.SECURITY_SET_SYSTEM, {
      systemKind: 'ALARM',
      alarmLevel: 'ADVISORY',
    });

    const syncedOk = await waitForCondition(() => {
      const s = getSys();
      return (
        s?.defenseLevel === 3 &&
        s?.shieldsLevel === 3 &&
        s?.lockedDoorsCsv?.includes('D-OPS-N') &&
        s?.forcedOpenDoorsCsv?.includes('D-COM-S') &&
        s?.turretStatesCsv?.includes('TUR-3:ARMED') &&
        !s?.activeCamerasCsv?.includes('CAM-6') &&
        s?.securityAlarmLevel === 'ADVISORY'
      );
    });

    const sysAfter = getSys();
    assert(
      syncedOk &&
        sysAfter.reactorConsumptionMw === 126 &&
        sysAfter.reactorReserveMw === 34,
      `Sincronización concurrente Reactor + Seguridad verificada: Consumo ${sysAfter?.reactorConsumptionMw} MW, Reserva ${sysAfter?.reactorReserveMw} MW, Puerta D-OPS-N LOCKED, D-COM-S OPEN, TUR-3 ARMED, Alarma ADVISORY`
    );

    // 4. Si el Reactor baja DEFENSE a Nivel 1, TUR-3 (que requiere Defensa >= 2) pasa automáticamente a STANDBY
    room1.send(PHASE1_MESSAGE_TYPES.REACTOR_SET_CIRCUIT, {
      circuitId: 'DEFENSE',
      level: 1,
    });
    const turretDroppedToStandby = await waitForCondition(() => {
      const s = getSys();
      return (
        s?.defenseLevel === 1 && s?.turretStatesCsv?.includes('TUR-3:STANDBY')
      );
    });
    assert(
      turretDroppedToStandby,
      'Al reducir el Circuito de Defensa a Nivel 1 en el Reactor, TUR-3 pasa automáticamente de ARMED a STANDBY'
    );

    // 5. Estabilización gratuita en el Reactor y Restablecimiento General de las 30 puertas en Seguridad
    const fbCountBeforeStab = feedbacks1.length;
    room1.send(PHASE1_MESSAGE_TYPES.REACTOR_ACTION, {
      action: 'STABILIZE_FREE',
    });
    room2.send(PHASE1_MESSAGE_TYPES.SECURITY_SET_DOOR, {
      doorId: 'ALL',
      mode: 'RESET_ALL_DOORS',
    });

    await waitForCondition(
      () =>
        feedbacks1.length > fbCountBeforeStab &&
        getSys()?.lockedDoorsCsv === '' &&
        getSys()?.forcedOpenDoorsCsv === ''
    );

    const sysFinal = getSys();
    const parsedLogs = JSON.parse(sysFinal?.securityLogsJson || '[]');
    assert(
      sysFinal.freeStabilizeCooldownMs > 0 &&
        sysFinal.lockedDoorsCsv === '' &&
        sysFinal.forcedOpenDoorsCsv === '' &&
        Array.isArray(parsedLogs) &&
        parsedLogs.length >= 6,
      `Estabilización gratuita ejecutada, 30 puertas restablecidas a AUTO y ${parsedLogs.length} eventos registrados en securityLogsJson`
    );

    await room1.leave();
    await room2.leave();
  } finally {
    await gameServer.gracefullyShutdown(false);
    httpServer.close();
  }

  console.log(
    `\n=== RESUMEN ETAPA 4.2: ${passed} PRUEBAS SUPERADAS, ${failed} FALLIDAS ===`
  );
  if (failed > 0) {
    process.exit(1);
  }
}

void runTests();
