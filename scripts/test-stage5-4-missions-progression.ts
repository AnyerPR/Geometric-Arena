/**
 * ETAPA 5.4 — SUITE COMPLETA DE VERIFICACIÓN (20 BLOQUES)
 * SISTEMA DE MISIONES, OPERACIONES MULTIFASE, REPUTACIÓN, CONTRATOS Y RECOMPENSAS DE AEGIS-HEX
 *
 * Incluye pruebas unitarias/deterministas de servidor autoritativo + prueba en vivo multicliente Colyseus.
 */

import http from 'node:http';
import { Client as ColyseusClientSdk } from '@colyseus/sdk';

import {
  AEGIS_PROGRESSION_PERSISTENCE_INFO,
  AEGIS_REPUTATION_RANKS,
  DAILY_CYCLE_MS,
  STATION_MISSION_CATALOG,
  STATION_OPERATIONS_CATALOG,
  WEEKLY_CYCLE_MS,
  resolveAegisRankForReputation,
  type StationFacilityId,
} from '../shared/config/StationMissionProgressionConfig';
import {
  STATION_ROOMS,
  STATION_TERMINALS,
} from '../shared/config/SpaceStationConfig';
import {
  ARENA_ROOM_NAME,
  PHASE1_MESSAGE_TYPES,
  type OnlineActionFeedbackPayload,
  type OnlineCombatEventInput,
} from '../shared/protocol/GameProtocol';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import { createHttpApp } from '../server/http/createHttpApp';
import {
  ArenaRoomState,
  PlayerEconomySchema,
  PlayerSchema,
} from '../server/schema/ArenaRoomState';
import { ServerPlayerProgression } from '../server/entities/ServerPlayerProgression';
import { validateMissionProgressionActionPayload } from '../server/validation/MessageValidator';

interface TestResult {
  readonly id: number;
  readonly name: string;
  readonly passed: boolean;
  readonly detail: string;
}

const results: TestResult[] = [];
let nextId = 1;

function assertCheck(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

async function runCase(
  name: string,
  fn: () => void | Promise<void>
): Promise<void> {
  const id = nextId++;
  try {
    await fn();
    results.push({ id, name, passed: true, detail: 'OK' });
    console.log(`  [PASS #${String(id).padStart(2, '0')}] ${name}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ id, name, passed: false, detail: msg });
    console.error(`  [FAIL #${String(id).padStart(2, '0')}] ${name} -> ${msg}`);
  }
}

function createStationHarness(): {
  state: ArenaRoomState;
  progression: ServerPlayerProgression;
  feedbacks: Array<{ sessionId: string; payload: OnlineActionFeedbackPayload }>;
  events: OnlineCombatEventInput[];
  addPlayer: (
    sessionId: string,
    playerId: string,
    name: string,
    bayIndex: number,
    isHost?: boolean
  ) => PlayerSchema;
  moveNearTerminal: (
    player: PlayerSchema,
    terminalId: keyof typeof STATION_TERMINALS
  ) => void;
} {
  const feedbacks: Array<{
    sessionId: string;
    payload: OnlineActionFeedbackPayload;
  }> = [];
  const events: OnlineCombatEventInput[] = [];

  const progression = new ServerPlayerProgression({
    onActionFeedback: (sessionId, payload) => {
      feedbacks.push({ sessionId, payload });
    },
    onCombatEvent: (payload) => {
      events.push(payload);
    },
  });

  const state = new ArenaRoomState();
  state.phase = 'IN_GAME';
  state.stationLayoutActive = true;
  state.worldWidth = 6400;
  state.worldHeight = 6400;
  progression.groundEnemySystem.initializeStationGroundEnemies(state);
  progression.invasionSystem.initializeForStation(state);
  progression.missionProgressionSystem.initializeForStation(state);

  const addPlayer = (
    sessionId: string,
    playerId: string,
    name: string,
    bayIndex: number,
    isHost = false
  ): PlayerSchema => {
    const p = new PlayerSchema();
    p.economy = new PlayerEconomySchema();
    p.sessionId = sessionId;
    p.playerId = playerId;
    p.name = name;
    p.isHost = isHost;
    p.connected = true;
    p.controlMode = 'PILOT';
    p.assignedBayIndex = bayIndex;
    p.isShipDocked = true;
    p.level = 1;
    p.shipMaxHp = 220;
    p.shipCurrentHp = 150;
    p.pilotMaxHp = 120;
    p.pilotCurrentHp = 90;
    p.economy.parts = 400;
    p.economy.modules = 40;
    const ops = STATION_TERMINALS.OPERATIONS_CONSOLE;
    p.x = ops.x;
    p.y = ops.y;
    if (isHost) state.hostSessionId = sessionId;
    state.players.set(sessionId, p);
    progression.registerPlayer(p, state);
    return p;
  };

  const moveNearTerminal = (
    player: PlayerSchema,
    terminalId: keyof typeof STATION_TERMINALS
  ): void => {
    const t = STATION_TERMINALS[terminalId];
    player.x = t.x;
    player.y = t.y;
  };

  return {
    state,
    progression,
    feedbacks,
    events,
    addPlayer,
    moveNearTerminal,
  };
}

async function main(): Promise<void> {
  console.log('\n=== ETAPA 5.4 — VERIFICACIÓN DE MISIONES, PROGRESIÓN Y RECOMPENSAS DE AEGIS-HEX ===\n');

  // 1. Catálogo de misiones completo y estructurado
  await runCase(
    'Catálogo de misiones completo (Individuales, Cooperativas, Especiales y 9 instalaciones)',
    () => {
      const ids = new Set<string>();
      const categories = new Set<string>();
      const facilities = new Set<StationFacilityId>();
      for (const m of STATION_MISSION_CATALOG) {
        assertCheck(!ids.has(m.id), `ID duplicado: ${m.id}`);
        ids.add(m.id);
        categories.add(m.category);
        facilities.add(m.facilityId);
        assertCheck(m.objectives.length >= 1, `Misión sin objetivos: ${m.id}`);
        assertCheck(
          m.rewards.parts > 0 && m.rewards.reputation > 0,
          `Recompensas inválidas en ${m.id}`
        );
      }
      assertCheck(categories.has('INDIVIDUAL'), 'Falta categoría INDIVIDUAL');
      assertCheck(categories.has('COOPERATIVE'), 'Falta categoría COOPERATIVE');
      assertCheck(categories.has('SPECIAL'), 'Falta categoría SPECIAL');
      assertCheck(
        facilities.size === 9,
        `Se esperaban las 9 instalaciones cubiertas, hay ${facilities.size}`
      );
      assertCheck(
        STATION_OPERATIONS_CATALOG.length === 4,
        'Debe haber exactamente 4 operaciones multifase'
      );
      assertCheck(
        AEGIS_REPUTATION_RANKS.length === 7,
        'Debe haber exactamente 7 rangos de reputación'
      );
    }
  );

  // 2. Activación, bloqueo por rango y abandono
  await runCase(
    'Activación de misiones, bloqueo por rango mínimo y abandono seguro',
    () => {
      const { state, progression, addPlayer } = createStationHarness();
      const p1 = addPlayer('s1', 'PILOT-A', 'Vega', 0, true);

      // Misión especial de Rango 2 debe estar bloqueada en Rango 1
      const lockedTry = progression.executeMissionProgressionAction(state, p1, {
        action: 'ACTIVATE_MISSION',
        missionId: 'M54_SPEC_HIGH_INTENSITY',
      });
      assertCheck(!lockedTry, 'Misión de rango 2 no debe activarse en rango 1');

      // Misión de Rango 1 se activa
      const okAct = progression.executeMissionProgressionAction(state, p1, {
        action: 'ACTIVATE_MISSION',
        missionId: 'M54_IND_PURGE_INVADERS',
      });
      assertCheck(okAct, 'Debe activar M54_IND_PURGE_INVADERS');

      const snap1 = progression.missionProgressionSystem.getPlayerProfileSnapshot(
        state,
        p1.playerId
      )!;
      const m1 = snap1.missions.find(
        (m) => m.missionId === 'M54_IND_PURGE_INVADERS'
      )!;
      assertCheck(m1.state === 'ACTIVE', `Estado esperado ACTIVE, fue ${m1.state}`);

      // Abandono limpia el estado a AVAILABLE
      const okAbandon = progression.executeMissionProgressionAction(state, p1, {
        action: 'ABANDON_MISSION',
        missionId: 'M54_IND_PURGE_INVADERS',
      });
      assertCheck(okAbandon, 'Debe poder abandonar misión individual activa');
      const snap2 = progression.missionProgressionSystem.getPlayerProfileSnapshot(
        state,
        p1.playerId
      )!;
      const m2 = snap2.missions.find(
        (m) => m.missionId === 'M54_IND_PURGE_INVADERS'
      )!;
      assertCheck(
        m2.state === 'AVAILABLE',
        `Tras abandonar debe volver a AVAILABLE, fue ${m2.state}`
      );
    }
  );

  // 3. Progreso verificable de objetivos individuales (combate, clases, exploración, drones holo)
  await runCase(
    'Progreso verificable de objetivos individuales (invasores, clases, exploración y drones holo)',
    () => {
      const { state, progression, addPlayer } = createStationHarness();
      const p1 = addPlayer('s1', 'PILOT-A', 'Vega', 0, true);

      progression.executeMissionProgressionAction(state, p1, {
        action: 'ACTIVATE_MISSION',
        missionId: 'M54_IND_PURGE_INVADERS',
      });
      progression.executeMissionProgressionAction(state, p1, {
        action: 'ACTIVATE_MISSION',
        missionId: 'M54_IND_CLASS_HUNTER',
      });
      progression.executeMissionProgressionAction(state, p1, {
        action: 'ACTIVATE_MISSION',
        missionId: 'M54_IND_HOLO_TRAINING',
      });

      // Eliminar 4 enemigos (2 Assaulter, 1 Sniper, 1 Rifleman)
      progression.missionProgressionSystem.onGroundEnemyKilled(state, p1, 'ASSAULTER');
      progression.missionProgressionSystem.onGroundEnemyKilled(state, p1, 'ASSAULTER');
      progression.missionProgressionSystem.onGroundEnemyKilled(state, p1, 'SNIPER');
      progression.missionProgressionSystem.onGroundEnemyKilled(state, p1, 'RIFLEMAN');

      // 3 impactos en drones holográficos
      progression.missionProgressionSystem.onHoloTrainingHit(state, p1);
      progression.missionProgressionSystem.onHoloTrainingHit(state, p1);
      progression.missionProgressionSystem.onHoloTrainingHit(state, p1);

      // Caminar por 4 salas adicionales (total 5 con HANGAR_MAIN)
      const roomsToVisit = STATION_ROOMS.filter((r) => r.id !== 'HANGAR_MAIN').slice(0, 4);
      for (const room of roomsToVisit) {
        p1.x = (room.bounds.minX + room.bounds.maxX) / 2;
        p1.y = (room.bounds.minY + room.bounds.maxY) / 2;
        progression.missionProgressionSystem.stepSimulation(state, 50);
      }

      const snap = progression.missionProgressionSystem.getPlayerProfileSnapshot(
        state,
        p1.playerId
      )!;
      for (const mid of [
        'M54_IND_PURGE_INVADERS',
        'M54_IND_CLASS_HUNTER',
        'M54_IND_HOLO_TRAINING',
        'M54_IND_EXPLORE_SECTORS',
      ]) {
        const ms = snap.missions.find((m) => m.missionId === mid)!;
        assertCheck(
          ms.state === 'COMPLETED',
          `Misión ${mid} debería estar COMPLETED, estado=${ms.state}`
        );
      }
    }
  );

  // 4. Reclamación de recompensas integrada con economía e inventario existentes
  await runCase(
    'Reclamación de recompensas integrada con Piezas, Módulos, Muestras, Cosméticos y Reputación',
    () => {
      const { state, progression, addPlayer, moveNearTerminal } =
        createStationHarness();
      const p1 = addPlayer('s1', 'PILOT-A', 'Vega', 0, true);
      const initialParts = p1.economy.parts;
      const initialModules = p1.economy.modules;
      const initialShipLevel = p1.level;

      progression.executeMissionProgressionAction(state, p1, {
        action: 'ACTIVATE_MISSION',
        missionId: 'M54_IND_LAB_ANALYSIS',
      });
      progression.missionProgressionSystem.onFacilityAction(
        state,
        p1,
        'LABORATORY',
        'ANALYZE_SAMPLE'
      );

      moveNearTerminal(p1, 'OPERATIONS_CONSOLE');
      const claimed = progression.executeMissionProgressionAction(state, p1, {
        action: 'CLAIM_MISSION_REWARD',
        missionId: 'M54_IND_LAB_ANALYSIS',
      });
      assertCheck(claimed, 'Debe reclamar M54_IND_LAB_ANALYSIS');
      assertCheck(
        p1.economy.parts === initialParts + 35,
        `Piezas esperadas ${initialParts + 35}, actual ${p1.economy.parts}`
      );
      assertCheck(
        p1.economy.modules === initialModules + 2,
        `Módulos esperados ${initialModules + 2}, actual ${p1.economy.modules}`
      );
      assertCheck(
        p1.economy.availableLabSamplesCsv.includes('SMP-ANOM-FLUX'),
        'Debe añadir muestra SMP-ANOM-FLUX al inventario del Laboratorio'
      );
      // Nivel de evolución de nave intacto (independiente de reputación Aegis)
      assertCheck(
        p1.level === initialShipLevel,
        'La reputación Aegis no debe alterar player.level de la nave'
      );
      const snap = progression.missionProgressionSystem.getPlayerProfileSnapshot(
        state,
        p1.playerId
      )!;
      assertCheck(snap.reputation === 50, `Reputación esperada 50, actual ${snap.reputation}`);
      assertCheck(snap.stationXp === 85, `Station XP esperada 85, actual ${snap.stationXp}`);
    }
  );

  // 5. Bloqueo de reclamación incompleta y protección anti-duplicado
  await runCase(
    'Bloqueo de reclamación sin completar y bloqueo estricto contra recompensas duplicadas',
    () => {
      const { state, progression, addPlayer } = createStationHarness();
      const p1 = addPlayer('s1', 'PILOT-A', 'Vega', 0, true);

      progression.executeMissionProgressionAction(state, p1, {
        action: 'ACTIVATE_MISSION',
        missionId: 'M54_IND_DISARM_SABOTAGE',
      });

      // Intentar reclamar sin completar
      const earlyClaim = progression.executeMissionProgressionAction(state, p1, {
        action: 'CLAIM_MISSION_REWARD',
        missionId: 'M54_IND_DISARM_SABOTAGE',
      });
      assertCheck(!earlyClaim, 'No debe permitir reclamar sin completar objetivos');

      // Completar y reclamar una vez
      progression.missionProgressionSystem.onSabotageDeviceDisarmed(state, p1);
      const firstClaim = progression.executeMissionProgressionAction(state, p1, {
        action: 'CLAIM_MISSION_REWARD',
        missionId: 'M54_IND_DISARM_SABOTAGE',
      });
      assertCheck(firstClaim, 'Primera reclamación válida debe aceptarse');
      const partsAfterFirst = p1.economy.parts;
      const repAfterFirst =
        progression.missionProgressionSystem.getPlayerProfileSnapshot(
          state,
          p1.playerId
        )!.reputation;

      // Intentar duplicar reclamación
      const secondClaim = progression.executeMissionProgressionAction(state, p1, {
        action: 'CLAIM_MISSION_REWARD',
        missionId: 'M54_IND_DISARM_SABOTAGE',
      });
      assertCheck(!secondClaim, 'Segunda reclamación duplicada debe rechazarse');
      assertCheck(
        p1.economy.parts === partsAfterFirst,
        'No debe duplicar Piezas en segundo intento'
      );
      assertCheck(
        progression.missionProgressionSystem.getPlayerProfileSnapshot(
          state,
          p1.playerId
        )!.reputation === repAfterFirst,
        'No debe duplicar reputación'
      );
    }
  );

  // 6. Validación anti-manipulación del cliente
  await runCase(
    'Validación estricta en servidor rechaza payloads manipulados de clientes',
    () => {
      const tamperedPayloads: unknown[] = [
        { action: 'CLAIM_MISSION_REWARD', missionId: 'M54_IND_PURGE_INVADERS', reputation: 9999 },
        { action: 'CLAIM_MISSION_REWARD', missionId: 'M54_IND_PURGE_INVADERS', parts: 5000 },
        { action: 'ACTIVATE_MISSION', missionId: 'M54_IND_PURGE_INVADERS', rankIndex: 7 },
        { action: 'REFRESH_CONTRACTS', serverClockMs: Date.now() + 999999999 },
        { action: 'GRANT_SELF_REWARD', missionId: 'M54_IND_PURGE_INVADERS' },
        { action: 'ACTIVATE_MISSION', missionId: 'NON_EXISTENT_ID' },
        { action: 'START_OPERATION', operationId: 'OP_FAKE' },
      ];
      for (const bad of tamperedPayloads) {
        const res = validateMissionProgressionActionPayload(bad);
        assertCheck(!res.ok, `Payload manipulado fue aceptado: ${JSON.stringify(bad)}`);
      }
      const good = validateMissionProgressionActionPayload({
        action: 'ACTIVATE_MISSION',
        missionId: 'M54_IND_PURGE_INVADERS',
      });
      assertCheck(good.ok, 'Payload válido debe pasar validación');
    }
  );

  // 7 & 8. Misiones cooperativas sincronizadas y participación real obligatoria
  await runCase(
    'Misiones cooperativas compartidas en sala con seguimiento de contribuciones',
    () => {
      const { state, progression, addPlayer } = createStationHarness();
      const p1 = addPlayer('s1', 'PILOT-A', 'Vega', 0, true);
      const p2 = addPlayer('s2', 'PILOT-B', 'Orion', 1, false);

      progression.executeMissionProgressionAction(state, p1, {
        action: 'ACTIVATE_MISSION',
        missionId: 'M54_COOP_MULTI_DISARM',
      });

      // Jugador 1 desactiva 1 dispositivo, Jugador 2 desactiva el 2.º
      progression.missionProgressionSystem.onSabotageDeviceDisarmed(state, p1);
      progression.missionProgressionSystem.onSabotageDeviceDisarmed(state, p2);

      const snap1 = progression.missionProgressionSystem.getPlayerProfileSnapshot(
        state,
        p1.playerId
      )!;
      const snap2 = progression.missionProgressionSystem.getPlayerProfileSnapshot(
        state,
        p2.playerId
      )!;
      const m1 = snap1.missions.find((m) => m.missionId === 'M54_COOP_MULTI_DISARM')!;
      const m2 = snap2.missions.find((m) => m.missionId === 'M54_COOP_MULTI_DISARM')!;
      assertCheck(m1.state === 'COMPLETED' && m2.state === 'COMPLETED', 'Ambos deben verla COMPLETED');
      assertCheck(m1.contributorsCount === 2, `Deben figurar 2 contribuyentes, hay ${m1.contributorsCount}`);
    }
  );

  await runCase(
    'Distribución cooperativa justa: rechaza recompensa a jugador conectado sin participación real',
    () => {
      const { state, progression, addPlayer } = createStationHarness();
      const p1 = addPlayer('s1', 'PILOT-A', 'Vega', 0, true);
      const pIdle = addPlayer('s2', 'PILOT-IDLE', 'Pasivo', 1, false);

      progression.executeMissionProgressionAction(state, p1, {
        action: 'ACTIVATE_MISSION',
        missionId: 'M54_COOP_RECOVER_COMMS',
      });

      // Solo p1 realiza los 2 escaneos
      progression.missionProgressionSystem.onFacilityAction(
        state,
        p1,
        'COMMUNICATIONS',
        'SCAN_SECTOR'
      );
      progression.missionProgressionSystem.onFacilityAction(
        state,
        p1,
        'COMMUNICATIONS',
        'SCAN_SECTOR'
      );

      // pIdle NO participó -> rechazado
      const idleClaim = progression.executeMissionProgressionAction(state, pIdle, {
        action: 'CLAIM_MISSION_REWARD',
        missionId: 'M54_COOP_RECOVER_COMMS',
      });
      assertCheck(!idleClaim, 'Jugador sin participación real NO debe poder reclamar');

      // p1 SÍ participó -> aceptado
      const activeClaim = progression.executeMissionProgressionAction(state, p1, {
        action: 'CLAIM_MISSION_REWARD',
        missionId: 'M54_COOP_RECOVER_COMMS',
      });
      assertCheck(activeClaim, 'Jugador con participación verificada SÍ debe reclamar');
    }
  );

  // 9. Operación Escudo de Aegis (4 fases)
  await runCase(
    'Operación Escudo de Aegis completa sus 4 fases y otorga recompensa final',
    () => {
      const { state, progression, addPlayer } = createStationHarness();
      const p1 = addPlayer('s1', 'PILOT-A', 'Vega', 0, true);

      const started = progression.executeMissionProgressionAction(state, p1, {
        action: 'START_OPERATION',
        operationId: 'OP_AEGIS_SHIELD',
      });
      assertCheck(started, 'Debe iniciar Operación Escudo de Aegis');

      // Fase 1: Seguridad
      progression.missionProgressionSystem.onFacilityAction(state, p1, 'SECURITY', 'CAMERA');
      // Fase 2: 3 invasores
      progression.missionProgressionSystem.onGroundEnemyKilled(state, p1, 'RIFLEMAN');
      progression.missionProgressionSystem.onGroundEnemyKilled(state, p1, 'ASSAULTER');
      progression.missionProgressionSystem.onGroundEnemyKilled(state, p1, 'SNIPER');
      // Fase 3: Reparación de puerta/sistema
      progression.missionProgressionSystem.onDamagedSystemOrBreachRepaired(state, p1, 'DOOR');
      // Fase 4: >=2 salidas de Hangar abiertas (stepSimulation o VERIFY_OPERATION_PHASE)
      progression.missionProgressionSystem.stepSimulation(state, 50);

      const opJson = JSON.parse(state.missionsProgression.activeOperationJson);
      assertCheck(
        opJson && opJson.status === 'COMPLETED',
        `OP_AEGIS_SHIELD debería estar COMPLETED, actual=${opJson?.status}`
      );
      const claimOp = progression.executeMissionProgressionAction(state, p1, {
        action: 'CLAIM_OPERATION_REWARD',
        operationId: 'OP_AEGIS_SHIELD',
      });
      assertCheck(claimOp, 'Debe reclamar recompensa final de OP_AEGIS_SHIELD');
      const dupOp = progression.executeMissionProgressionAction(state, p1, {
        action: 'CLAIM_OPERATION_REWARD',
        operationId: 'OP_AEGIS_SHIELD',
      });
      assertCheck(!dupOp, 'No debe duplicar recompensa final de operación');
    }
  );

  // 10. Operación Núcleo Estable (4 fases)
  await runCase(
    'Operación Núcleo Estable completa sus 4 fases (Reactor)',
    () => {
      const { state, progression, addPlayer } = createStationHarness();
      const p1 = addPlayer('s1', 'PILOT-A', 'Vega', 0, true);

      assertCheck(
        progression.executeMissionProgressionAction(state, p1, {
          action: 'START_OPERATION',
          operationId: 'OP_STABLE_CORE',
        }),
        'Debe iniciar OP_STABLE_CORE'
      );
      // F1: Inspección Reactor
      progression.missionProgressionSystem.onFacilityAction(state, p1, 'REACTOR', 'SET_CIRCUIT_SHIELDS');
      // F2: Estabilización térmica
      progression.missionProgressionSystem.onFacilityAction(state, p1, 'REACTOR', 'STABILIZE_FREE');
      // F3: Reparación de circuito/sistema
      progression.missionProgressionSystem.onDamagedSystemOrBreachRepaired(state, p1, 'REACTOR');
      // F4: Defensa del Reactor (10s)
      progression.missionProgressionSystem.recordGameplayEvent(state, p1, 'DEFEND_REACTOR_SEC', {
        amount: 10,
        roomId: 'REACTOR',
      });

      const opJson = JSON.parse(state.missionsProgression.activeOperationJson);
      assertCheck(opJson?.status === 'COMPLETED', 'OP_STABLE_CORE debe completar');
    }
  );

  // 11. Operación Silencio Roto (4 fases)
  await runCase(
    'Operación Silencio Roto completa sus 4 fases y desbloquea título Rompe Silencio',
    () => {
      const { state, progression, addPlayer } = createStationHarness();
      const p1 = addPlayer('s1', 'PILOT-A', 'Vega', 0, true);

      assertCheck(
        progression.executeMissionProgressionAction(state, p1, {
          action: 'START_OPERATION',
          operationId: 'OP_BROKEN_SILENCE',
        }),
        'Debe iniciar OP_BROKEN_SILENCE'
      );
      // F1: Anomalía
      progression.missionProgressionSystem.onFacilityAction(state, p1, 'COMMUNICATIONS', 'SCAN_ANOMALY');
      // F2: Recuperar comunicaciones
      progression.missionProgressionSystem.onFacilityAction(state, p1, 'COMMUNICATIONS', 'SCAN_SECTOR');
      // F3: Localizar/recuperar interferencia
      progression.missionProgressionSystem.onSabotageResolved(state, p1, 'COMMUNICATIONS');
      // F4: Desactivar sabotaje
      progression.missionProgressionSystem.onSabotageDeviceDisarmed(state, p1);

      const opJson = JSON.parse(state.missionsProgression.activeOperationJson);
      assertCheck(opJson?.status === 'COMPLETED', 'OP_BROKEN_SILENCE debe completar');
      assertCheck(
        progression.executeMissionProgressionAction(state, p1, {
          action: 'CLAIM_OPERATION_REWARD',
        }),
        'Debe reclamar OP_BROKEN_SILENCE'
      );
      const snap = progression.missionProgressionSystem.getPlayerProfileSnapshot(
        state,
        p1.playerId
      )!;
      assertCheck(
        snap.unlockedTitles.includes('TITLE_ROMPE_SILENCIO'),
        'Debe desbloquear TITLE_ROMPE_SILENCIO'
      );
    }
  );

  // 12. Operación Última Línea (Rango >=2 + Alta Intensidad)
  await runCase(
    'Operación Última Línea exige rango >=2 y completa sus 4 fases con invasión de alta intensidad',
    () => {
      const { state, progression, addPlayer } = createStationHarness();
      const p1 = addPlayer('s1', 'PILOT-A', 'Vega', 0, true);

      // Bloqueada en Rango 1
      assertCheck(
        !progression.executeMissionProgressionAction(state, p1, {
          action: 'START_OPERATION',
          operationId: 'OP_LAST_LINE',
        }),
        'OP_LAST_LINE debe requerir Rango 2'
      );

      // Subir a Rango 2 mediante misiones verificadas
      progression.missionProgressionSystem.importPlayerPersistenceDoc(state, {
        ...progression.missionProgressionSystem.exportPlayerPersistenceDoc(p1.playerId)!,
        reputation: 150,
        stationXp: 200,
      });

      assertCheck(
        progression.executeMissionProgressionAction(state, p1, {
          action: 'START_OPERATION',
          operationId: 'OP_LAST_LINE',
        }),
        'OP_LAST_LINE debe iniciarse en Rango 2'
      );
      // F1: Defensa Operaciones
      progression.missionProgressionSystem.recordGameplayEvent(state, p1, 'DEFEND_OPERATIONS_SEC', {
        amount: 10,
        roomId: 'OPERATIONS_CENTER',
      });
      // F2: Unidad especial
      progression.missionProgressionSystem.onGroundEnemyKilled(state, p1, 'SABOTEUR');
      // F3: Recuperar instalación
      progression.missionProgressionSystem.onDamagedSystemOrBreachRepaired(state, p1, 'TERMINAL');
      // F4: Completar invasión HIGH
      progression.missionProgressionSystem.onInvasionCompleted(
        state,
        'HIGH',
        true,
        new Set([p1.playerId])
      );

      const opJson = JSON.parse(state.missionsProgression.activeOperationJson);
      assertCheck(opJson?.status === 'COMPLETED', 'OP_LAST_LINE debe completar');
    }
  );

  // 13. Sistema de Reputación y 7 Rangos (independiente de evolución de nave)
  await runCase(
    'Progresión de 7 rangos de Aegis-Hex (Recluta a Guardián de Aegis) independiente del nivel de nave',
    () => {
      const expectedNames = [
        'Recluta',
        'Operador',
        'Especialista',
        'Veterano',
        'Élite',
        'Comandante',
        'Guardián de Aegis',
      ];
      for (let i = 0; i < AEGIS_REPUTATION_RANKS.length; i += 1) {
        const spec = AEGIS_REPUTATION_RANKS[i];
        assertCheck(
          spec.name === expectedNames[i],
          `Rango ${i + 1} esperado ${expectedNames[i]}, actual ${spec.name}`
        );
        const resolved = resolveAegisRankForReputation(spec.minReputation);
        assertCheck(
          resolved.currentRank.id === spec.id,
          `Resolución de reputación ${spec.minReputation} falló`
        );
      }

      const { state, progression, addPlayer } = createStationHarness();
      const p1 = addPlayer('s1', 'PILOT-A', 'Vega', 0, true);
      const baseShipLevel = p1.level;
      progression.missionProgressionSystem.importPlayerPersistenceDoc(state, {
        ...progression.missionProgressionSystem.exportPlayerPersistenceDoc(p1.playerId)!,
        reputation: 1950,
        stationXp: 3000,
      });
      const snap = progression.missionProgressionSystem.getPlayerProfileSnapshot(
        state,
        p1.playerId
      )!;
      assertCheck(snap.rankIndex === 7 && snap.rankName === 'Guardián de Aegis', 'Debe alcanzar rango 7');
      assertCheck(p1.level === baseShipLevel, 'El nivel de nave debe permanecer intacto');
      assertCheck(
        snap.unlockedCosmetics.includes('COSM_GUARDIAN_HALO_EMERALD') &&
          snap.unlockedVisualDesigns.includes('DESIGN_WEAPON_AEGIS_GOLD'),
        'Rango 7 debe desbloquear cosmético y diseño visual de Guardián'
      );
    }
  );

  // 14. Equipamiento de cosméticos, títulos, insignias y diseños visuales
  await runCase(
    'Equipamiento validado en servidor de cosméticos, insignias, títulos y diseños visuales',
    () => {
      const { state, progression, addPlayer } = createStationHarness();
      const p1 = addPlayer('s1', 'PILOT-A', 'Vega', 0, true);

      // Bloqueado no se puede equipar
      const lockedEquip = progression.executeMissionProgressionAction(state, p1, {
        action: 'EQUIP_UNLOCK',
        unlockKind: 'COSMETIC',
        unlockId: 'COSM_GUARDIAN_HALO_EMERALD',
      });
      assertCheck(!lockedEquip, 'No debe equipar cosmético bloqueado');

      // Equipar insignia inicial desbloqueada
      const okEquip = progression.executeMissionProgressionAction(state, p1, {
        action: 'EQUIP_UNLOCK',
        unlockKind: 'TITLE',
        unlockId: 'TITLE_RECLUTA',
      });
      assertCheck(okEquip, 'Debe equipar título desbloqueado');
    }
  );

  // 15. Contratos Diarios, Semanales, de Emergencia y Cooperativos
  await runCase(
    'Contratos Diarios, Semanales, de Emergencia (durante invasión) y Cooperativos',
    () => {
      const { state, progression, addPlayer } = createStationHarness();
      const p1 = addPlayer('s1', 'PILOT-A', 'Vega', 0, true);

      // Simular invasión activa para activar contratos de emergencia
      state.invasion.phase = 'INVASION';
      progression.executeMissionProgressionAction(state, p1, {
        action: 'REFRESH_CONTRACTS',
      });

      const snap = progression.missionProgressionSystem.getPlayerProfileSnapshot(
        state,
        p1.playerId
      )!;
      const kinds = new Set(snap.contracts.map((c) => c.kind));
      assertCheck(kinds.has('DAILY'), 'Faltan contratos DAILY');
      assertCheck(kinds.has('WEEKLY'), 'Faltan contratos WEEKLY');
      assertCheck(kinds.has('EMERGENCY'), 'Faltan contratos EMERGENCY durante invasión');
      assertCheck(kinds.has('COOPERATIVE'), 'Faltan contratos COOPERATIVE');

      // Aceptar, completar y reclamar contrato de emergencia
      assertCheck(
        progression.executeMissionProgressionAction(state, p1, {
          action: 'ACTIVATE_CONTRACT',
          contractId: 'CTR_EMERG_DISARM',
        }),
        'Debe aceptar contrato de emergencia'
      );
      progression.missionProgressionSystem.onSabotageDeviceDisarmed(state, p1);
      assertCheck(
        progression.executeMissionProgressionAction(state, p1, {
          action: 'CLAIM_CONTRACT_REWARD',
          contractId: 'CTR_EMERG_DISARM',
        }),
        'Debe reclamar contrato de emergencia'
      );
      assertCheck(
        !progression.executeMissionProgressionAction(state, p1, {
          action: 'CLAIM_CONTRACT_REWARD',
          contractId: 'CTR_EMERG_DISARM',
        }),
        'No debe duplicar contrato de emergencia en el mismo ciclo'
      );
    }
  );

  // 16. Renovación de contratos por reloj del servidor (nunca reloj cliente)
  await runCase(
    'Renovación automática de contratos diarios y semanales gobernada por reloj del servidor',
    () => {
      const { state, progression, addPlayer } = createStationHarness();
      addPlayer('s1', 'PILOT-A', 'Vega', 0, true);

      const day1 = state.missionsProgression.dailyCycleId;
      const week1 = state.missionsProgression.weeklyCycleId;

      progression.missionProgressionSystem.advanceServerClockForTesting(
        state,
        DAILY_CYCLE_MS + 5000
      );
      const day2 = state.missionsProgression.dailyCycleId;
      assertCheck(day2 !== day1, `Ciclo diario debió rotar (${day1} -> ${day2})`);

      progression.missionProgressionSystem.advanceServerClockForTesting(
        state,
        WEEKLY_CYCLE_MS + 5000
      );
      const week2 = state.missionsProgression.weeklyCycleId;
      assertCheck(week2 !== week1, `Ciclo semanal debió rotar (${week1} -> ${week2})`);
    }
  );

  // 17. Integración verificada de las 9 instalaciones de Aegis-Hex
  await runCase(
    'Integración funcional verificada con las 9 instalaciones de Aegis-Hex',
    () => {
      const { state, progression, addPlayer, moveNearTerminal } =
        createStationHarness();
      const p1 = addPlayer('s1', 'PILOT-A', 'Vega', 0, true);

      // Activar misiones representativas de las instalaciones
      for (const mid of [
        'M54_IND_HANGAR_LOGISTICS',
        'M54_IND_INFIRMARY_CARE',
        'M54_IND_REPAIR_FACILITIES',
        'M54_IND_LAB_ANALYSIS',
        'M54_COOP_RECOVER_COMMS',
        'M54_COOP_DEFEND_REACTOR',
        'M54_COOP_PROTECT_OPS',
        'M54_COOP_DEFEND_ARSENAL',
      ]) {
        progression.executeMissionProgressionAction(state, p1, {
          action: 'ACTIVATE_MISSION',
          missionId: mid,
        });
      }

      // 1. Hangar: reparación rápida
      moveNearTerminal(p1, 'HANGAR_CONSOLE');
      progression.repairAtStation(p1, 'PARTIAL', state);

      // 2. Taller: calibración de nave (VECTOR_TRIM)
      moveNearTerminal(p1, 'WORKSHOP_CONSOLE');
      const calOk = progression.setCalibrationProfile(state, p1, 'VECTOR_TRIM');
      assertCheck(calOk, 'Calibración VECTOR_TRIM en Taller debe aceptarse');

      // 3. Enfermería: comprar botiquín
      moveNearTerminal(p1, 'INFIRMARY_CONSOLE');
      progression.executeInfirmaryAction(state, p1, { action: 'BUY_MEDKIT' });

      // 4. Arsenal: recargar munición
      moveNearTerminal(p1, 'ARSENAL_CONSOLE');
      progression.executeArsenalAction(state, p1, { action: 'REFILL_AMMO' });

      // 5. Reactor: estabilizar
      moveNearTerminal(p1, 'REACTOR_CONSOLE');
      progression.executeReactorAction(state, p1, 'STABILIZE_FREE');

      // 6. Seguridad: cámara
      moveNearTerminal(p1, 'SECURITY_CONSOLE');
      progression.setSecuritySystemState(state, p1, {
        systemKind: 'CAMERA',
        targetId: 'CAM-1',
        cameraActive: true,
      });

      // 7. Laboratorio: sintetizar y analizar muestra real (SMP-POLY-SQUARE)
      moveNearTerminal(p1, 'LABORATORY_CONSOLE');
      progression.executeLaboratoryAction(state, p1, {
        action: 'SYNTHESIZE_SAMPLE',
        sampleId: 'SMP-POLY-SQUARE',
      });
      progression.executeLaboratoryAction(state, p1, {
        action: 'ANALYZE_SAMPLE',
        sampleId: 'SMP-POLY-SQUARE',
      });

      // 8. Comunicaciones: escanear sector
      moveNearTerminal(p1, 'COMMUNICATIONS_CONSOLE');
      progression.executeCommunicationsAction(state, p1, {
        action: 'SCAN_SECTOR',
        sectorId: 'SECTOR_NORTH',
      });

      // 9. Operaciones: directiva de anfitrión
      moveNearTerminal(p1, 'OPERATIONS_CONSOLE');
      const opDirOk = progression.executeOperationsAction(state, p1, {
        action: 'SET_HOST_DIRECTIVE',
        directiveId: 'DIR_DEFENSE_COORDINATION',
      });
      assertCheck(opDirOk, 'Directiva de Operaciones debe aceptarse');

      const snap = progression.missionProgressionSystem.getPlayerProfileSnapshot(
        state,
        p1.playerId
      )!;
      assertCheck(
        snap.missions.find((m) => m.missionId === 'M54_IND_HANGAR_LOGISTICS')!.state === 'COMPLETED',
        'Hangar debió completar M54_IND_HANGAR_LOGISTICS'
      );
      assertCheck(
        snap.missions.find((m) => m.missionId === 'M54_IND_INFIRMARY_CARE')!.state === 'COMPLETED',
        'Enfermería debió completar M54_IND_INFIRMARY_CARE'
      );
      assertCheck(
        snap.missions.find((m) => m.missionId === 'M54_IND_REPAIR_FACILITIES')!.state === 'COMPLETED',
        'Hangar+Taller debieron completar M54_IND_REPAIR_FACILITIES'
      );
      assertCheck(
        snap.missions.find((m) => m.missionId === 'M54_IND_LAB_ANALYSIS')!.state === 'COMPLETED',
        'Laboratorio debió completar M54_IND_LAB_ANALYSIS'
      );
      assertCheck(
        snap.missions.find((m) => m.missionId === 'M54_COOP_RECOVER_COMMS')!.objectives[0].current >= 1,
        'Comunicaciones debió avanzar M54_COOP_RECOVER_COMMS'
      );
      assertCheck(
        snap.missions.find((m) => m.missionId === 'M54_COOP_DEFEND_REACTOR')!.objectives[0].current >= 5,
        'Reactor debió avanzar M54_COOP_DEFEND_REACTOR'
      );
      assertCheck(
        snap.missions.find((m) => m.missionId === 'M54_COOP_PROTECT_OPS')!.objectives[0].current >= 5,
        'Operaciones debió avanzar M54_COOP_PROTECT_OPS'
      );
      assertCheck(
        snap.missions.find((m) => m.missionId === 'M54_COOP_DEFEND_ARSENAL')!.objectives[0].current >= 1,
        'Arsenal debió avanzar M54_COOP_DEFEND_ARSENAL'
      );
    }
  );

  // 18. Reconexión sin pérdida ni duplicación + esquema Firestore-ready
  await runCase(
    'Desconexión/reconexión conserva progreso y evita duplicados + contrato Firestore-ready',
    () => {
      const { state, progression, addPlayer } = createStationHarness();
      const p1 = addPlayer('sess-old', 'PILOT-PERSIST', 'Nova', 0, true);

      progression.executeMissionProgressionAction(state, p1, {
        action: 'ACTIVATE_MISSION',
        missionId: 'M54_IND_HOLO_TRAINING',
      });
      progression.missionProgressionSystem.onHoloTrainingHit(state, p1);
      progression.missionProgressionSystem.onHoloTrainingHit(state, p1);
      progression.missionProgressionSystem.onHoloTrainingHit(state, p1);
      assertCheck(
        progression.executeMissionProgressionAction(state, p1, {
          action: 'CLAIM_MISSION_REWARD',
          missionId: 'M54_IND_HOLO_TRAINING',
        }),
        'Debe reclamar antes de desconectar'
      );

      // Exportar documento listo para Firestore
      const exported =
        progression.missionProgressionSystem.exportPlayerPersistenceDoc(
          p1.playerId
        );
      assertCheck(
        exported !== null &&
          exported.schemaVersion === 1 &&
          exported.claimedMissionIds.includes('M54_IND_HOLO_TRAINING') &&
          exported.reputation === 40,
        'Documento Firestore-ready debe contener esquema v1 fiel'
      );
      assertCheck(
        state.missionsProgression.persistenceMode ===
          AEGIS_PROGRESSION_PERSISTENCE_INFO.mode &&
          state.missionsProgression.persistenceMode === 'SESSION_MEMORY_ONLY',
        'Debe declarar honestamente SESSION_MEMORY_ONLY cuando Firebase no está configurado'
      );

      // Desconectar y reconectar con nueva sessionId pero mismo playerId
      progression.removePlayer('sess-old', state);
      state.players.delete('sess-old');
      const p1Reconnected = addPlayer('sess-new', 'PILOT-PERSIST', 'Nova', 0, true);

      const snapAfter = progression.missionProgressionSystem.getPlayerProfileSnapshot(
        state,
        p1Reconnected.playerId
      )!;
      assertCheck(
        snapAfter.reputation === 40,
        `Reputación debe sobrevivir reconexión, actual=${snapAfter.reputation}`
      );

      // Intentar reclamar de nuevo tras reconectar -> BLOQUEADO
      const dupAfterReconnect = progression.executeMissionProgressionAction(
        state,
        p1Reconnected,
        {
          action: 'CLAIM_MISSION_REWARD',
          missionId: 'M54_IND_HOLO_TRAINING',
        }
      );
      assertCheck(
        !dupAfterReconnect,
        'No debe permitir duplicar recompensas tras desconectar y reconectar'
      );
    }
  );

  // 19. Compatibilidad 8 jugadores simultáneos y transferencia de host sin reinicio
  await runCase(
    'Soporte estable de 8 jugadores simultáneos y continuidad tras desconexión del anfitrión',
    () => {
      const { state, progression, addPlayer } = createStationHarness();
      const players: PlayerSchema[] = [];
      for (let i = 0; i < 8; i += 1) {
        players.push(
          addPlayer(`s-${i}`, `PILOT-${i + 1}`, `Piloto${i + 1}`, i, i === 0)
        );
      }

      // Host inicia operación y avanza fase 1
      assertCheck(
        progression.executeMissionProgressionAction(state, players[0], {
          action: 'START_OPERATION',
          operationId: 'OP_AEGIS_SHIELD',
        }),
        'Host debe iniciar operación con 8 jugadores'
      );
      progression.missionProgressionSystem.onFacilityAction(
        state,
        players[0],
        'SECURITY',
        'CAMERA'
      );

      // Host se desconecta y cambia hostSessionId a jugador 2
      progression.removePlayer(players[0].sessionId, state);
      state.players.delete(players[0].sessionId);
      players[1].isHost = true;
      state.hostSessionId = players[1].sessionId;

      // La operación sigue viva en Fase 2 y jugadores restantes la completan
      const opAfterHostLeave = JSON.parse(
        state.missionsProgression.activeOperationJson
      );
      assertCheck(
        opAfterHostLeave &&
          opAfterHostLeave.status === 'ACTIVE' &&
          opAfterHostLeave.currentPhaseIndex === 2,
        'La operación NO debe reiniciarse al irse el anfitrión'
      );

      const playersMap = JSON.parse(
        state.missionsProgression.playersProgressionJson
      );
      assertCheck(
        Object.keys(playersMap).length === 8,
        `Deben existir 8 perfiles sincronizados, hay ${Object.keys(playersMap).length}`
      );
      assertCheck(
        state.missionsProgression.playersProgressionJson.length < 16000,
        `Payload compacto de 8 jugadores debe ser ligero (<16KB), actual=${state.missionsProgression.playersProgressionJson.length}`
      );
    }
  );

  // 20. Prueba multicliente en vivo sobre servidor Colyseus real
  await runCase(
    'Prueba en vivo multicliente Colyseus (sincronización de estado, acciones y anti-tamper)',
    async () => {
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
      const addr = httpServer.address();
      const port = typeof addr === 'object' && addr ? addr.port : 3454;

      try {
        const clientA = new ColyseusClientSdk(`ws://127.0.0.1:${port}`);
        const clientB = new ColyseusClientSdk(`ws://127.0.0.1:${port}`);

        const roomA = await clientA.create(ARENA_ROOM_NAME, {
          name: 'ComandanteA',
          stationMode: true,
        });
        const roomB = await clientB.joinById(roomA.roomId, {
          name: 'OperadorB',
        });

        await new Promise((r) => setTimeout(r, 120));
        roomA.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
        await new Promise((r) => setTimeout(r, 200));

        // Verificar que ambos clientes reciben missionsProgression sincronizado
        const mpA = (roomA.state as any).missionsProgression;
        const mpB = (roomB.state as any).missionsProgression;
        assertCheck(
          Boolean(mpA && mpB && mpA.dailyCycleId && mpA.dailyCycleId === mpB.dailyCycleId),
          'Ambos clientes deben recibir el mismo ciclo diario autoritativo'
        );
        assertCheck(
          mpA.persistenceMode === 'SESSION_MEMORY_ONLY',
          'Cliente debe recibir persistenceMode honesto'
        );

        const parsedPlayersA = JSON.parse(mpA.playersProgressionJson || '{}');
        assertCheck(
          Object.keys(parsedPlayersA).length >= 2,
          'Ambos jugadores deben aparecer en playersProgressionJson'
        );

        // Enviar mensaje manipulado y confirmar que el servidor lo rechaza con feedback
        let tamperRejected = false;
        roomB.onMessage(
          PHASE1_MESSAGE_TYPES.ACTION_FEEDBACK,
          (fb: OnlineActionFeedbackPayload) => {
            if (!fb.accepted) {
              tamperRejected = true;
            }
          }
        );
        roomB.send(PHASE1_MESSAGE_TYPES.MISSION_PROGRESSION_ACTION, {
          action: 'CLAIM_MISSION_REWARD',
          missionId: 'M54_IND_PURGE_INVADERS',
          reputation: 99999,
        });
        await new Promise((r) => setTimeout(r, 150));
        assertCheck(
          tamperRejected,
          'Servidor Colyseus en vivo debe rechazar payload manipulado'
        );

        // Fijar misión en HUD desde cliente A (permitido sin estar pegado a terminal Ops)
        roomA.send(PHASE1_MESSAGE_TYPES.MISSION_PROGRESSION_ACTION, {
          action: 'TRACK_MISSION',
          missionId: 'M54_IND_HOLO_TRAINING',
        });
        await new Promise((r) => setTimeout(r, 150));

        const updatedPlayersB = JSON.parse(
          (roomB.state as any).missionsProgression.playersProgressionJson || '{}'
        );
        const hostPlayerId = (roomA.state as any).players.get(roomA.sessionId)?.playerId;
        assertCheck(
          updatedPlayersB[hostPlayerId]?.trackedMissionId === 'M54_IND_HOLO_TRAINING',
          'Cambio de objetivo rastreado debe sincronizarse a través de Colyseus'
        );

        await roomA.leave();
        await roomB.leave();
      } finally {
        await gameServer.gracefullyShutdown(false);
      }
    }
  );

  const passedCount = results.filter((r) => r.passed).length;
  console.log(
    `\n=== RESUMEN ETAPA 5.4: ${passedCount}/${results.length} PRUEBAS SUPERADAS ===\n`
  );
  if (passedCount !== results.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Error fatal en suite Etapa 5.4:', err);
  process.exit(1);
});
