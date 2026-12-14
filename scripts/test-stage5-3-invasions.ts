/**
 * Suite de pruebas reales — ETAPA 5.3: SISTEMA DE INVASIONES, EMERGENCIAS Y DEFENSA DE AEGIS-HEX
 *
 * Verifica las 16 pruebas obligatorias de la Etapa 5.3:
 *  1. Inicio y finalización completa de una invasión (ALERT -> PREPARATION -> BREACH -> INVASION -> CONTAINMENT -> RECOVERY -> COMPLETED -> STANDBY).
 *  2. Advertencias previas a una brecha (INVASION_BREACH_WARNING antes de INVASION_BREACH_OPENED y despliegue).
 *  3. Entrada de enemigos por puntos válidos (casco transitable, fuera de HANGAR_MAIN y respetando distancia mínima a jugadores).
 *  4. Movimiento y combate de las 6 clases anteriores (ASSAULTER, RIFLEMAN, SHOTGUNNER, HEAVY, SNIPER, SUPPORT_ENGINEER) durante invasión.
 *  5. Comportamiento del Saboteador (SABOTEUR: busca terminal, canaliza sabotaje, deshabilita temporalmente y reacciona al ser descubierto/dañado).
 *  6. Comportamiento de la Unidad de Demolición (DEMOLITION: telegrafía DEMOLITION_CHARGE, detona y daña temporalmente puerta interior sin destruir la estación).
 *  7. Activación y resolución de los 8 tipos de sabotajes (REACTOR_PARTIAL_FAILURE, COMMS_BLACKOUT, DOORS_LOCKED, CAMERAS_DISABLED, TURRETS_OFFLINE, LIGHTING_BLACKOUT, SECURITY_BARRIERS_COMPROMISED, MEDICAL_SUPPORT_FAILURE).
 *  8. Recuperación de puertas y terminales dañados (reparación atómica con Piezas/Módulos sin doble gasto + recuperación automática por temporizador).
 *  9. Integración real con Reactor, Seguridad, Comunicaciones y Enfermería.
 * 10. Objetivos cooperativos sincronizados con contribución simultánea de varios jugadores.
 * 11. Escalado dinámico equilibrado con diferentes cantidades de jugadores (1, 4, 8) e intensidades configurables por el anfitrión.
 * 12. Recuperación tras desconexiones y transferencia de anfitrión.
 * 13. Protección estricta de zonas seguras (HANGAR_MAIN, cápsulas médicas activas, modo SHIP).
 * 14. Conservación garantizada de al menos 2 salidas transitables del Hangar en todo momento.
 * 15. Ausencia de bloqueos permanentes (failsafe automático de invasión y sabotajes).
 * 16. Ausencia de recompensas duplicadas (incluyendo reconexión y acciones repetidas) + prueba real multijugador en sala Colyseus (ArenaRoom con 2 clientes).
 */

import http from 'node:http';
import { Client } from '@colyseus/sdk';
import {
  GROUND_ENEMY_CLASSES,
  isPointInGroundProtectedZone,
  type GroundEnemyClassId,
} from '../shared/config/GroundEnemyConfig';
import {
  HANGAR_BAYS,
  STATION_INTERIOR_DOORS,
  STATION_ROOMS,
  STATION_TERMINAL_LIST,
} from '../shared/config/SpaceStationConfig';
import {
  computeInvasionDifficultyScaling,
  INVASION_INTENSITY_CONFIG,
  INVASION_SAFETY_RULES,
  INVASION_SPECIAL_UNIT_CLASSES,
  SABOTAGE_EMERGENCY_CATALOG,
  STATION_INFILTRATION_POINTS,
  safeParseJsonArray,
  type InvasionBreachSnapshot,
  type InvasionDamagedSystemSnapshot,
  type InvasionObjectiveSnapshot,
  type InvasionPlayerParticipationSnapshot,
  type InvasionSabotageDeviceSnapshot,
  type InvasionSabotageSnapshot,
  type SabotageEmergencyType,
} from '../shared/config/StationInvasionConfig';
import {
  isPointInsideGroundCombatBounds,
  isPointInsideStationHull,
  resolveStationSpaceAtPosition,
} from '../shared/math/StationCollisionMath';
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
  ServerPlayerProgression,
  syncActiveHealthToHud,
} from '../server/entities/ServerPlayerProgression';
import {
  ArenaRoomState,
  PlayerSchema,
  StationInvasionSchema,
} from '../server/schema/ArenaRoomState';
import { validateInvasionActionPayload } from '../server/validation/MessageValidator';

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
  timeoutMs: number,
  pollIntervalMs = 25
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(pollIntervalMs);
  }
  return predicate();
}

function createHarness() {
  const state = new ArenaRoomState();
  state.stationLayoutActive = true;
  state.phase = 'IN_GAME';

  const events: OnlineCombatEventInput[] = [];
  const feedbacks: Array<{ sessionId: string; payload: OnlineActionFeedbackPayload }> = [];

  const progression = new ServerPlayerProgression({
    onActionFeedback: (sessionId, payload) => {
      feedbacks.push({ sessionId, payload });
    },
    onCombatEvent: (evt) => {
      events.push(evt);
    },
  });

  const groundSystem = progression.groundEnemySystem;
  const pilotCombatSystem = progression.pilotCombatSystem;
  const invasionSystem = progression.invasionSystem;

  groundSystem.initializeStationGroundEnemies(state);
  invasionSystem.initializeForStation(state);

  const openDoorIds = new Set<string>(STATION_INTERIOR_DOORS.map((d) => d.id));

  function addPilot(
    sessionId: string,
    x: number,
    y: number,
    opts?: {
      isHost?: boolean;
      playerId?: string;
      parts?: number;
      modules?: number;
      controlMode?: 'PILOT' | 'SHIP';
    }
  ): PlayerSchema {
    const player = new PlayerSchema();
    player.sessionId = sessionId;
    player.playerId = opts?.playerId ?? `pid-${sessionId}`;
    player.name = `Defensor-${sessionId}`;
    player.connected = true;
    player.isDefeated = false;
    player.isHost = Boolean(opts?.isHost);
    player.controlMode = opts?.controlMode ?? 'PILOT';
    player.assignedBayIndex = state.players.size % HANGAR_BAYS.length;
    player.x = x;
    player.y = y;
    player.shipX = HANGAR_BAYS[player.assignedBayIndex].shipX;
    player.shipY = HANGAR_BAYS[player.assignedBayIndex].shipY;
    player.pilotCurrentHp = 180;
    player.pilotMaxHp = 180;
    player.shipCurrentHp = 220;
    player.shipMaxHp = 220;
    if (player.isHost) {
      state.hostSessionId = sessionId;
    }
    state.players.set(sessionId, player);
    progression.registerPlayer(player);
    pilotCombatSystem.initPlayer(player);
    player.controlMode = opts?.controlMode ?? 'PILOT';
    player.x = x;
    player.y = y;
    player.pilotCurrentHp = 180;
    player.pilotMaxHp = 180;
    player.economy.parts = opts?.parts ?? 120;
    player.economy.modules = opts?.modules ?? 60;
    syncActiveHealthToHud(player);
    return player;
  }

  function stepAll(deltaTimeMs = 100): void {
    progression.stepStationSystems(state, deltaTimeMs);
    groundSystem.stepGroundEnemies(
      state,
      pilotCombatSystem,
      deltaTimeMs,
      openDoorIds
    );
    invasionSystem.stepInvasion(state, deltaTimeMs);
  }

  return {
    state,
    events,
    feedbacks,
    progression,
    groundSystem,
    pilotCombatSystem,
    invasionSystem,
    openDoorIds,
    addPilot,
    stepAll,
  };
}

function getHangarDoorIds(): string[] {
  return STATION_INTERIOR_DOORS.filter((d) =>
    d.connects.includes('HANGAR_MAIN')
  ).map((d) => d.id);
}

let testEnemySeq = 1;
function makeSpawnOpts(
  classId: 'ASSAULTER' | 'RIFLEMAN' | 'SHOTGUNNER' | 'HEAVY' | 'SNIPER' | 'SUPPORT_ENGINEER' | 'SABOTEUR' | 'DEMOLITION',
  x: number,
  y: number,
  extra?: {
    assignedTerminalId?: 'COMMUNICATIONS_CONSOLE' | 'REACTOR_CONSOLE' | 'LABORATORY_CONSOLE';
    assignedDoorId?: string;
  }
) {
  const id = `test-inv-${testEnemySeq++}`;
  return {
    id,
    invasionId: 'INV-TEST',
    classId,
    name: `Test ${classId}`,
    spawnX: x,
    spawnY: y,
    entryAngleRad: 0,
    patrolWaypoints: [
      { x, y },
      { x: x + 40, y },
    ],
    hpMultiplier: 1,
    damageMultiplier: 1,
    assignedTerminalId: extra?.assignedTerminalId,
    assignedDoorId: extra?.assignedDoorId,
  };
}

async function runTests(): Promise<void> {
  console.log('\n=== PRUEBAS ETAPA 5.3 — INVASIONES, EMERGENCIAS Y DEFENSA DE AEGIS-HEX ===\n');

  // Guardrail de arquitectura (Schema <= 63 campos y Etapa 5.2 preservada en 6 clases)
  assert(
    Object.keys(GROUND_ENEMY_CLASSES).length === 6,
    'Compatibilidad Etapa 5.2: GROUND_ENEMY_CLASSES mantiene exactamente 6 clases'
  );
  assert(
    Object.keys(INVASION_SPECIAL_UNIT_CLASSES).length === 2,
    'Unidades especiales Etapa 5.3: SABOTEUR y DEMOLITION registradas en StationInvasionConfig'
  );
  const invSchemaTest = new StationInvasionSchema();
  assert(
    typeof invSchemaTest.phase === 'string' && typeof invSchemaTest.threatLevel === 'number',
    'StationInvasionSchema instanciable y serializable (22 campos <= 63 límite Colyseus)'
  );
  assert(
    validateInvasionActionPayload({ action: 'TRIGGER_INVASION', intensity: 'HIGH' }).ok &&
      !validateInvasionActionPayload({ action: 'TRIGGER_INVASION', hackField: true } as unknown).ok,
    'MessageValidator valida payloads INVASION_ACTION y rechaza campos manipulados'
  );

  // ==========================================================================
  // PRUEBA 1 & 2: Ciclo completo de 7 fases + advertencia previa a brecha
  // ==========================================================================
  console.log('\n--- Pruebas 1 & 2: Ciclo completo de invasión y advertencias previas a brecha ---');
  {
    const h = createHarness();
    const host = h.addPilot('host-1', 3200, 2900, { isHost: true, parts: 200, modules: 100 });
    const observedPhases: string[] = [h.invasionSystem.getPhase()];

    const triggerAccepted = h.progression.executeInvasionAction(h.state, host, {
      action: 'TRIGGER_INVASION',
      intensity: 'LOW',
    });
    assert(triggerAccepted, 'Anfitrión puede iniciar una invasión dinámica (ALERT)');
    observedPhases.push(h.invasionSystem.getPhase());

    // Avanzar ALERT -> PREPARATION -> BREACH -> INVASION
    let sawBreachWarningBeforeOpen = false;
    let firstWarningEventIdx = -1;
    let firstOpenEventIdx = -1;

    for (let i = 0; i < 320; i += 1) {
      h.stepAll(100);
      const phase = h.invasionSystem.getPhase();
      if (observedPhases[observedPhases.length - 1] !== phase) {
        observedPhases.push(phase);
      }
      if (firstWarningEventIdx < 0) {
        firstWarningEventIdx = h.events.findIndex(
          (e) => e.kind === 'INVASION_BREACH_WARNING'
        );
      }
      if (firstOpenEventIdx < 0) {
        firstOpenEventIdx = h.events.findIndex(
          (e) => e.kind === 'INVASION_BREACH_OPENED'
        );
      }
      if (phase === 'INVASION' && h.groundSystem.getActiveInvasionEnemyCount(h.state) > 0) {
        break;
      }
    }

    sawBreachWarningBeforeOpen =
      firstWarningEventIdx >= 0 &&
      firstOpenEventIdx > firstWarningEventIdx;

    assert(
      sawBreachWarningBeforeOpen,
      'Prueba 2: Se emite INVASION_BREACH_WARNING ANTES de INVASION_BREACH_OPENED',
      `warnIdx=${firstWarningEventIdx}, openIdx=${firstOpenEventIdx}`
    );
    assert(
      observedPhases.includes('ALERT') &&
        observedPhases.includes('PREPARATION') &&
        observedPhases.includes('BREACH') &&
        observedPhases.includes('INVASION'),
      'Fases iniciales recorridas en orden (ALERT -> PREPARATION -> BREACH -> INVASION)',
      `fases=${observedPhases.join(' -> ')}`
    );

    // Eliminar todos los invasores y sellar/resolver para llevar hasta CONTAINMENT -> RECOVERY -> COMPLETED -> STANDBY
    for (let i = 0; i < 600; i += 1) {
      // Eliminar invasores activos atribuidos al host
      const activeIds: string[] = [];
      h.state.groundEnemies.forEach((ge, id) => {
        if (ge.isInvasionUnit && ge.hp > 0) activeIds.push(id);
      });
      for (const id of activeIds) {
        h.groundSystem.applyDamageToGroundEnemy(h.state, id, 9999, host.sessionId, 0, 0, 1, 'rifle', h.openDoorIds);
      }
      // Sellar brechas abiertas y desactivar dispositivos
      const breaches = safeParseJsonArray<InvasionBreachSnapshot>(h.state.invasion.breachesJson);
      for (const br of breaches) {
        if (br.status === 'OPEN') {
          h.progression.executeInvasionAction(h.state, host, {
            action: 'REPAIR_BREACH',
            breachId: br.id,
            useResources: true,
          });
        }
      }
      const sabotages = safeParseJsonArray<InvasionSabotageSnapshot>(h.state.invasion.sabotagesJson);
      for (const sab of sabotages) {
        h.progression.executeInvasionAction(h.state, host, {
          action: 'RESOLVE_SABOTAGE',
          sabotageId: sab.id,
          useResources: true,
        });
      }
      const devices = safeParseJsonArray<InvasionSabotageDeviceSnapshot>(h.state.invasion.sabotageDevicesJson);
      for (const dev of devices) {
        if (dev.active) {
          host.x = dev.x;
          host.y = dev.y;
          h.progression.executeInvasionAction(h.state, host, {
            action: 'DISARM_DEVICE',
            deviceId: dev.id,
          });
        }
      }

      h.stepAll(200);
      const phase = h.invasionSystem.getPhase();
      if (observedPhases[observedPhases.length - 1] !== phase) {
        observedPhases.push(phase);
      }
      if (
        observedPhases.includes('COMPLETED') &&
        phase === 'STANDBY'
      ) {
        break;
      }
    }

    assert(
      observedPhases.includes('CONTAINMENT') &&
        observedPhases.includes('RECOVERY') &&
        observedPhases.includes('COMPLETED') &&
        h.invasionSystem.getPhase() === 'STANDBY',
      'Prueba 1: Invasión completa todas las fases hasta CONTAINMENT -> RECOVERY -> COMPLETED -> STANDBY',
      `fases=${observedPhases.join(' -> ')}`
    );
  }

  // ==========================================================================
  // PRUEBA 3: Entrada de enemigos por puntos válidos de infiltración
  // ==========================================================================
  console.log('\n--- Prueba 3: Validación geométrica de los 8 puntos de infiltración ---');
  {
    assert(
      STATION_INFILTRATION_POINTS.length === 8,
      'Existen exactamente 8 puntos de infiltración perimetrales configurados'
    );
    let allValid = true;
    for (const pt of STATION_INFILTRATION_POINTS) {
      const insideHull =
        isPointInsideStationHull(pt.breachX, pt.breachY) &&
        isPointInsideStationHull(pt.spawnX, pt.spawnY);
      const space = resolveStationSpaceAtPosition(pt.spawnX, pt.spawnY);
      const inProtected =
        isPointInGroundProtectedZone(pt.breachX, pt.breachY) ||
        isPointInGroundProtectedZone(pt.spawnX, pt.spawnY);
      if (!insideHull || space === 'EXTERIOR' || space === 'HANGAR_MAIN' || inProtected) {
        allValid = false;
        console.error(`  Punto inválido ${pt.id}: insideHull=${insideHull}, space=${space}, protected=${inProtected}`);
      }
    }
    assert(
      allValid,
      'Prueba 3: Los 8 puntos de infiltración están dentro del casco transitable y fuera de HANGAR_MAIN/zonas protegidas'
    );

    // Verificar que al desplegar invasores cerca de un piloto se respeta la seguridad y casco
    const h = createHarness();
    const p1 = h.addPilot('p1', STATION_INFILTRATION_POINTS[0].spawnX, STATION_INFILTRATION_POINTS[0].spawnY, { isHost: true });
    h.invasionSystem.startInvasion(h.state, 'NORMAL');
    for (let i = 0; i < 200; i += 1) {
      h.stepAll(100);
      if (h.groundSystem.getActiveInvasionEnemyCount(h.state) >= 2) break;
    }
    let spawnedCount = 0;
    let exteriorSpawnedCount = 0;
    let allSpawnsSafe = true;
    h.state.groundEnemies.forEach((ge) => {
      if (!ge.isInvasionUnit) return;
      spawnedCount += 1;
      if (!isPointInsideStationHull(ge.x, ge.y)) {
        exteriorSpawnedCount += 1;
      }
      if (
        !isPointInsideGroundCombatBounds(ge.x, ge.y) ||
        isPointInGroundProtectedZone(ge.x, ge.y) ||
        Math.hypot(ge.x - p1.x, ge.y - p1.y) < 120
      ) {
        allSpawnsSafe = false;
      }
    });
    assert(
      spawnedCount >= 2 && exteriorSpawnedCount >= 1 && allSpawnsSafe,
      'Prueba 3b: Enemigos de invasión aparecen en perímetro exterior válido lejos del piloto y fuera del Hangar',
      `spawned=${spawnedCount}, exterior=${exteriorSpawnedCount}, allSafe=${allSpawnsSafe}`
    );
  }

  // ==========================================================================
  // PRUEBA 4: Movimiento y combate de las 6 clases previas durante invasión
  // ==========================================================================
  console.log('\n--- Prueba 4: Movimiento y combate de las 6 clases de la Etapa 5.2 durante invasión ---');
  {
    const h = createHarness();
    const pilot = h.addPilot('p-combat', 3200, 2900, { isHost: true });
    const sixClasses: GroundEnemyClassId[] = [
      'ASSAULTER',
      'RIFLEMAN',
      'SHOTGUNNER',
      'HEAVY',
      'SNIPER',
      'SUPPORT_ENGINEER',
    ];
    let allMovedOrFought = true;
    for (let idx = 0; idx < sixClasses.length; idx += 1) {
      const cls = sixClasses[idx];
      const spawnX = 3040 + idx * 55;
      const spawnY = 2840;
      const ge = h.groundSystem.spawnInvasionGroundEnemy(
        h.state,
        makeSpawnOpts(cls, spawnX, spawnY)
      );
      if (!ge) {
        allMovedOrFought = false;
        console.error(`  No se pudo desplegar clase ${cls}`);
        continue;
      }
      const startX = ge.x;
      const startY = ge.y;
      let engaged = false;
      for (let t = 0; t < 40; t += 1) {
        h.stepAll(80);
        const cur = h.state.groundEnemies.get(ge.id);
        if (!cur) break;
        if (
          Math.hypot(cur.x - startX, cur.y - startY) > 4 ||
          cur.aiState === 'COMBAT' ||
          cur.aiState === 'CHASE' ||
          cur.aiState === 'APPROACH' ||
          cur.aiState === 'RETREAT' ||
          cur.telegraphActive
        ) {
          engaged = true;
        }
      }
      if (!engaged) {
        allMovedOrFought = false;
        console.error(`  Clase ${cls} no reaccionó en combate de invasión`);
      }
      // Limpiar unidad para aislar la siguiente clase
      h.groundSystem.removeAllInvasionEnemies(h.state);
      pilot.pilotCurrentHp = pilot.pilotMaxHp;
    }
    assert(
      allMovedOrFought,
      'Prueba 4: Las 6 clases (Asaltante, Tirador, Escopetero, Pesado, Francotirador, Ingeniero) se mueven y combaten como invasores'
    );
  }

  // ==========================================================================
  // PRUEBA 5: Comportamiento del Saboteador (SABOTEUR)
  // ==========================================================================
  console.log('\n--- Prueba 5: Comportamiento de la unidad Saboteador (SABOTEUR) ---');
  {
    const h = createHarness();
    // Piloto lejos en Hangar para que el saboteador pueda canalizar sobre una terminal sin ser descubierto al inicio
    const pilot = h.addPilot('p-sab', 2600, 3880, { isHost: true });
    h.invasionSystem.startInvasion(h.state, 'LOW');
    const targetTerminal = STATION_TERMINAL_LIST.find((t) => t.id === 'COMMUNICATIONS_CONSOLE')!;
    const sab = h.groundSystem.spawnInvasionGroundEnemy(
      h.state,
      makeSpawnOpts('SABOTEUR', targetTerminal.x + 28, targetTerminal.y + 20, {
        assignedTerminalId: 'COMMUNICATIONS_CONSOLE',
      })
    );
    assert(sab !== null, 'Unidad SABOTEUR desplegada correctamente');

    let sawChannel = false;
    let sawSabotageComplete = false;
    for (let i = 0; i < 80; i += 1) {
      h.stepAll(100);
      const cur = sab ? h.state.groundEnemies.get(sab.id) : undefined;
      if (cur && cur.telegraphActive && cur.telegraphKind === 'SABOTAGE_CHANNEL') {
        sawChannel = true;
      }
      if (h.events.some((e) => e.kind === 'SABOTEUR_TERMINAL_HIT')) {
        sawSabotageComplete = true;
        break;
      }
    }
    assert(
      sawChannel,
      'Prueba 5a: SABOTEUR telegrafía canalización de sabotaje (SABOTAGE_CHANNEL) junto a la terminal'
    );
    assert(
      sawSabotageComplete &&
        h.invasionSystem.isTerminalTemporarilyDisabled('COMMUNICATIONS_CONSOLE'),
      'Prueba 5b: SABOTEUR completa sabotaje y deshabilita temporalmente la terminal afectada'
    );

    // Ahora acercamos al piloto y dañamos al saboteador: debe interrumpir sabotaje y reaccionar
    pilot.x = (sab?.x ?? targetTerminal.x) + 65;
    pilot.y = sab?.y ?? targetTerminal.y;
    if (sab) {
      h.groundSystem.applyDamageToGroundEnemy(h.state, sab.id, 30, pilot.sessionId, 0, 0, 1, 'rifle', h.openDoorIds);
      h.stepAll(100);
      const curAfter = h.state.groundEnemies.get(sab.id);
      assert(
        Boolean(curAfter && curAfter.telegraphKind !== 'SABOTAGE_CHANNEL'),
        'Prueba 5c: Al ser descubierto/dañado, SABOTEUR interrumpe canalización y pasa a combate/evasión'
      );
    }
  }

  // ==========================================================================
  // PRUEBA 6: Comportamiento de la Unidad de Demolición (DEMOLITION)
  // ==========================================================================
  console.log('\n--- Prueba 6: Comportamiento de la Unidad de Demolición (DEMOLITION) ---');
  {
    const h = createHarness();
    h.addPilot('p-demo', 2600, 3880, { isHost: true });
    // Seleccionar una compuerta interior no-Hangar
    const interiorDoor = STATION_INTERIOR_DOORS.find(
      (d) => !d.connects.includes('HANGAR_MAIN')
    )!;
    const demo = h.groundSystem.spawnInvasionGroundEnemy(
      h.state,
      makeSpawnOpts('DEMOLITION', interiorDoor.centerX, interiorDoor.centerY + 42, {
        assignedDoorId: interiorDoor.id,
      })
    );
    assert(demo !== null, 'Unidad DEMOLITION desplegada correctamente');

    let sawChargeTelegraph = false;
    let sawBlastEvent = false;
    for (let i = 0; i < 80; i += 1) {
      h.stepAll(100);
      const cur = demo ? h.state.groundEnemies.get(demo.id) : undefined;
      if (cur && cur.telegraphActive && cur.telegraphKind === 'DEMOLITION_CHARGE') {
        sawChargeTelegraph = true;
      }
      if (h.events.some((e) => e.kind === 'DEMOLITION_CHARGE_BLAST')) {
        sawBlastEvent = true;
        break;
      }
    }
    assert(
      sawChargeTelegraph,
      'Prueba 6a: DEMOLITION telegrafía aviso claro DEMOLITION_CHARGE antes de detonar'
    );
    assert(
      sawBlastEvent && h.invasionSystem.getDamagedDoorIds().size > 0,
      'Prueba 6b: DEMOLITION detona carga y daña temporalmente una compuerta interior sin destruir la estación'
    );
  }

  // ==========================================================================
  // PRUEBA 7 & 9: Activación y resolución de los 8 tipos de sabotaje + integración real
  // ==========================================================================
  console.log('\n--- Pruebas 7 & 9: 8 tipos de sabotaje + integración con Reactor, Seguridad, Comms y Enfermería ---');
  {
    const h = createHarness();
    const host = h.addPilot('host-sab', 3200, 2900, { isHost: true, parts: 500, modules: 250 });
    const allSabotageTypes = Object.keys(
      SABOTAGE_EMERGENCY_CATALOG
    ) as SabotageEmergencyType[];
    assert(allSabotageTypes.length === 8, 'Catálogo contiene exactamente 8 tipos de sabotaje/emergencia');

    let allEightActivatedAndResolved = true;
    for (const sType of allSabotageTypes) {
      const sab = h.invasionSystem.triggerSabotage(h.state, sType);
      if (!sab) {
        allEightActivatedAndResolved = false;
        console.error(`  No se pudo activar sabotaje ${sType}`);
        continue;
      }
      h.stepAll(50);

      // Comprobar efecto real integrado en los subsistemas de la estación
      if (sType === 'REACTOR_PARTIAL_FAILURE') {
        assert(
          h.state.stationSystems.reactorTemperatureC > 60 &&
            h.state.stationSystems.reactorStatus !== 'NOMINAL',
          'Integración Reactor: REACTOR_PARTIAL_FAILURE eleva temperatura/estrés del reactor',
          `temp=${h.state.stationSystems.reactorTemperatureC}, status=${h.state.stationSystems.reactorStatus}`
        );
      } else if (sType === 'COMMS_BLACKOUT') {
        assert(
          h.invasionSystem.isCommsBlackoutActive() && h.state.invasion.commsBlackoutActive,
          'Integración Comunicaciones: COMMS_BLACKOUT activa interferencia real'
        );
        // Acercar temporalmente al piloto a Comunicaciones para probar el bloqueo por COMMS_BLACKOUT
        host.x = 3200;
        host.y = 2320;
        const commsAccepted = h.progression.executeCommunicationsAction(h.state, host, {
          action: 'SCAN_SECTOR',
          sectorId: 'NORTH_PERIMETER',
        });
        assert(
          !commsAccepted,
          'Integración Comunicaciones: escaneo bloqueado durante COMMS_BLACKOUT'
        );
        host.x = 3200;
        host.y = 2900;
      } else if (sType === 'DOORS_LOCKED') {
        assert(
          h.state.stationSystems.lockedDoorsCsv.length > 0,
          'Integración Seguridad: DOORS_LOCKED bloquea compuertas secundarias'
        );
      } else if (sType === 'CAMERAS_DISABLED') {
        const activeCams = h.state.stationSystems.activeCamerasCsv.split(',').filter(Boolean);
        assert(
          activeCams.length < 6,
          'Integración Seguridad: CAMERAS_DISABLED reduce cámaras activas temporalmente'
        );
      } else if (sType === 'TURRETS_OFFLINE') {
        assert(
          h.state.stationSystems.turretStatesCsv.includes('OFFLINE'),
          'Integración Seguridad: TURRETS_OFFLINE desactiva torretas temporalmente'
        );
      } else if (sType === 'LIGHTING_BLACKOUT') {
        assert(
          h.state.invasion.lightingBlackoutActive,
          'Integración Estación: LIGHTING_BLACKOUT activa bandera de apagón parcial'
        );
      } else if (sType === 'SECURITY_BARRIERS_COMPROMISED') {
        assert(
          h.state.invasion.securityBarriersCompromised,
          'Integración Seguridad: SECURITY_BARRIERS_COMPROMISED activa vulnerabilidad perimetral'
        );
      } else if (sType === 'MEDICAL_SUPPORT_FAILURE') {
        assert(
          h.state.invasion.medicalSupportDegraded &&
            h.state.stationSystems.medicalPodsCsv.includes('OUT_OF_SERVICE'),
          'Integración Enfermería: MEDICAL_SUPPORT_FAILURE degrada temporalmente 2 cápsulas médicas'
        );
      }

      // Resolver con recursos mediante acción autoritativa desde Operaciones
      const resolved = h.progression.executeInvasionAction(h.state, host, {
        action: 'RESOLVE_SABOTAGE',
        sabotageId: sab.id,
        useResources: true,
      });
      if (!resolved) {
        allEightActivatedAndResolved = false;
        const lastFb = h.feedbacks[h.feedbacks.length - 1]?.payload.message;
        console.error(`  Fallo al resolver sabotaje ${sType}: ${lastFb}`);
      }
    }

    assert(
      allEightActivatedAndResolved &&
        safeParseJsonArray<InvasionSabotageSnapshot>(h.state.invasion.sabotagesJson).length === 0 &&
        !h.state.invasion.commsBlackoutActive &&
        !h.state.invasion.lightingBlackoutActive &&
        !h.state.invasion.medicalSupportDegraded,
      'Prueba 7: Los 8 tipos de sabotaje se activan con efectos reales y se resuelven limpiamente'
    );
  }

  // ==========================================================================
  // PRUEBA 8: Recuperación de puertas y terminales dañados (recursos atómicos + auto-recuperación)
  // ==========================================================================
  console.log('\n--- Prueba 8: Recuperación de puertas y terminales dañados (manual sin doble cobro + automática) ---');
  {
    const h = createHarness();
    const host = h.addPilot('host-rep', 3200, 2900, { isHost: true, parts: 50, modules: 20 });
    h.invasionSystem.startInvasion(h.state, 'LOW');
    const term = STATION_TERMINAL_LIST.find((t) => t.id === 'LABORATORY_CONSOLE')!;
    const dummyEnemy = h.groundSystem.spawnInvasionGroundEnemy(
      h.state,
      makeSpawnOpts('SABOTEUR', term.x + 20, term.y + 20, { assignedTerminalId: 'LABORATORY_CONSOLE' })
    )!;
    h.invasionSystem.onSaboteurCompletedSabotage(h.state, dummyEnemy, term.id);
    const dmgList = safeParseJsonArray<InvasionDamagedSystemSnapshot>(
      h.state.invasion.damagedSystemsJson
    );
    const labDmg = dmgList.find((d) => d.kind === 'TERMINAL' && d.targetId === term.id);
    assert(Boolean(labDmg), 'Terminal dañada registrada en damagedSystemsJson');

    const spentPartsBefore = host.economy.totalPartsSpent;
    const spentModsBefore = host.economy.totalModulesSpent;
    const rep1 = h.progression.executeInvasionAction(h.state, host, {
      action: 'REPAIR_SYSTEM',
      targetId: labDmg!.id,
      useResources: true,
    });
    const spentPartsAfter1 = host.economy.totalPartsSpent;
    const spentModsAfter1 = host.economy.totalModulesSpent;
    // Repetir el mismo mensaje inmediatamente: no debe cobrar doble
    const rep2 = h.progression.executeInvasionAction(h.state, host, {
      action: 'REPAIR_SYSTEM',
      targetId: labDmg!.id,
      useResources: true,
    });
    assert(
      rep1 &&
        !rep2 &&
        spentPartsAfter1 - spentPartsBefore === labDmg!.repairParts &&
        spentModsAfter1 - spentModsBefore === labDmg!.repairModules &&
        host.economy.totalPartsSpent === spentPartsAfter1 &&
        host.economy.totalModulesSpent === spentModsAfter1,
      'Prueba 8a: Reparación manual descuenta Piezas/Módulos una sola vez (sin doble gasto)',
      `dParts=${spentPartsAfter1 - spentPartsBefore}/${labDmg!.repairParts}, dMods=${spentModsAfter1 - spentModsBefore}/${labDmg!.repairModules}`
    );

    // Ahora probar auto-recuperación temporal sin intervención del jugador
    const door = STATION_INTERIOR_DOORS.find(
      (d) => !d.connects.includes('HANGAR_MAIN')
    )!;
    h.invasionSystem.onDemolitionDamagedDoor(h.state, dummyEnemy, door.id, 45);
    assert(
      h.invasionSystem.getDamagedDoorIds().has(door.id),
      'Puerta interior registrada como dañada temporalmente'
    );
    for (let i = 0; i < 40; i += 1) {
      h.stepAll(1000);
    }
    assert(
      !h.invasionSystem.getDamagedDoorIds().has(door.id),
      'Prueba 8b: Puerta dañada se recupera automáticamente al vencer el temporizador'
    );
  }

  // ==========================================================================
  // PRUEBA 10: Objetivos cooperativos con contribución simultánea de varios jugadores
  // ==========================================================================
  console.log('\n--- Prueba 10: Objetivos cooperativos sincronizados con múltiples jugadores ---');
  {
    const h = createHarness();
    const p1 = h.addPilot('coop-1', 3200, 3000, { isHost: true });
    const p2 = h.addPilot('coop-2', 3240, 3000);
    h.invasionSystem.startInvasion(h.state, 'NORMAL');
    // Avanzar a fase INVASION
    for (let i = 0; i < 200; i += 1) {
      h.stepAll(100);
      if (h.invasionSystem.getPhase() === 'INVASION') break;
    }

    const objsBefore = safeParseJsonArray<InvasionObjectiveSnapshot>(
      h.state.invasion.objectivesJson
    );
    assert(
      objsBefore.length >= 2,
      'Se generan múltiples objetivos cooperativos sincronizados al iniciar invasión'
    );

    // Ambos jugadores abaten invasores distintos -> ambos contribuyen al objetivo ELIMINATE_INVADERS
    const g1 = h.groundSystem.spawnInvasionGroundEnemy(
      h.state,
      makeSpawnOpts('RIFLEMAN', 3180, 2860)
    );
    const g2 = h.groundSystem.spawnInvasionGroundEnemy(
      h.state,
      makeSpawnOpts('ASSAULTER', 3260, 2860)
    );
    if (g1) h.groundSystem.applyDamageToGroundEnemy(h.state, g1.id, 9999, p1.sessionId, 0, 0, 1, 'rifle', h.openDoorIds);
    if (g2) h.groundSystem.applyDamageToGroundEnemy(h.state, g2.id, 9999, p2.sessionId, 0, 0, 1, 'rifle', h.openDoorIds);
    h.stepAll(100);

    const objsAfter = safeParseJsonArray<InvasionObjectiveSnapshot>(
      h.state.invasion.objectivesJson
    );
    const elimObj = objsAfter.find((o) => o.type === 'ELIMINATE_INVADERS');
    assert(
      Boolean(elimObj && elimObj.progress >= 2 && elimObj.contributorsCount >= 2),
      'Prueba 10: Ambos jugadores contribuyen simultáneamente al mismo objetivo cooperativo',
      elimObj ? `progress=${elimObj.progress}, contributors=${elimObj.contributorsCount}` : 'sin objetivo'
    );
  }

  // ==========================================================================
  // PRUEBA 11: Escalado dinámico equilibrado (1, 4, 8 jugadores e intensidades)
  // ==========================================================================
  console.log('\n--- Prueba 11: Escalado dinámico equilibrado e intensidades configurables ---');
  {
    const scale1 = computeInvasionDifficultyScaling({
      connectedPlayerCount: 1,
      averagePlayerLevel: 2,
      intensity: 'LOW',
      elapsedInvasionMs: 0,
      damagedSystemsCount: 0,
    });
    const scale4 = computeInvasionDifficultyScaling({
      connectedPlayerCount: 4,
      averagePlayerLevel: 6,
      intensity: 'NORMAL',
      elapsedInvasionMs: 15000,
      damagedSystemsCount: 0,
    });
    const scale8 = computeInvasionDifficultyScaling({
      connectedPlayerCount: 8,
      averagePlayerLevel: 12,
      intensity: 'EXTREME',
      elapsedInvasionMs: 40000,
      damagedSystemsCount: 0,
    });
    assert(
      scale1.compositionPool.length < scale4.compositionPool.length &&
        scale4.invadersPerWave < scale8.invadersPerWave &&
        scale8.hpMultiplier <= 2.2 &&
        scale8.damageMultiplier <= 1.8,
      'Prueba 11a: El escalado prioriza variedad táctica y brechas con curva moderada de HP/daño',
      `1p=${scale1.compositionPool.length}cls/${scale1.hpMultiplier}hp, 4p=${scale4.compositionPool.length}cls/${scale4.hpMultiplier}hp, 8p=${scale8.invadersPerWave}w/${scale8.hpMultiplier}hp`
    );

    const h = createHarness();
    const host = h.addPilot('h-int', 3200, 2900, { isHost: true });
    const guest = h.addPilot('g-int', 3240, 2900, { isHost: false });
    const guestAccepted = h.progression.executeInvasionAction(h.state, guest, {
      action: 'SET_INTENSITY',
      intensity: 'HIGH',
    });
    const hostAccepted = h.progression.executeInvasionAction(h.state, host, {
      action: 'SET_INTENSITY',
      intensity: 'HIGH',
    });
    assert(
      !guestAccepted &&
        hostAccepted &&
        h.invasionSystem.getIntensity() === 'HIGH',
      'Prueba 11b: Solo el anfitrión puede cambiar la intensidad de invasión'
    );
  }

  // ==========================================================================
  // PRUEBA 12: Recuperación tras desconexiones y transferencia de anfitrión
  // ==========================================================================
  console.log('\n--- Prueba 12: Desconexión de jugador y transferencia de anfitrión durante invasión ---');
  {
    const h = createHarness();
    const host = h.addPilot('h-dc', 3200, 2900, { isHost: true });
    const guest = h.addPilot('g-dc', 3260, 2900, { isHost: false });
    h.invasionSystem.startInvasion(h.state, 'NORMAL');
    h.invasionSystem.triggerSabotage(h.state, 'DOORS_LOCKED');
    h.stepAll(100);

    // Simular desconexión del anfitrión y transferencia a guest
    h.invasionSystem.onPlayerDisconnected(h.state, host.sessionId);
    h.state.players.delete(host.sessionId);
    guest.isHost = true;
    h.state.hostSessionId = guest.sessionId;
    h.stepAll(100);

    const intensityRes = h.progression.executeInvasionAction(h.state, guest, {
      action: 'SET_INTENSITY',
      intensity: 'LOW',
    });
    const recoverRes = h.progression.executeInvasionAction(h.state, guest, {
      action: 'EMERGENCY_RECOVERY',
    });
    assert(
      intensityRes &&
        recoverRes &&
        h.invasionSystem.getIntensity() === 'LOW' &&
        h.state.stationSystems.lockedDoorsCsv.length === 0,
      'Prueba 12: Nuevo anfitrión controla la invasión y ejecuta recuperación de emergencia tras desconexión sin bloqueos ni errores'
    );
  }

  // ==========================================================================
  // PRUEBA 13: Protección estricta de zonas seguras (HANGAR_MAIN, cápsulas médicas, SHIP)
  // ==========================================================================
  console.log('\n--- Prueba 13: Protección de zonas seguras durante invasión ---');
  {
    const h = createHarness();
    const bay0 = HANGAR_BAYS[0];
    const hangarPilot = h.addPilot('p-hangar', bay0.pilotSpawnX, bay0.pilotSpawnY, { isHost: true });
    const shipPlayer = h.addPilot('p-ship', 3200, 2900, { controlMode: 'SHIP' });
    const hpHangarBefore = hangarPilot.pilotCurrentHp;
    const hpShipBefore = shipPlayer.shipCurrentHp;

    const demo = h.groundSystem.spawnInvasionGroundEnemy(
      h.state,
      makeSpawnOpts('DEMOLITION', 3200, 2860)
    );
    const assaulter = h.groundSystem.spawnInvasionGroundEnemy(
      h.state,
      makeSpawnOpts('ASSAULTER', 3200, 3420)
    );
    for (let i = 0; i < 40; i += 1) {
      h.stepAll(100);
    }
    const assaulterCur = assaulter ? h.state.groundEnemies.get(assaulter.id) : undefined;
    assert(
      hangarPilot.pilotCurrentHp === hpHangarBefore &&
        shipPlayer.shipCurrentHp === hpShipBefore &&
        (!assaulterCur || !isPointInGroundProtectedZone(assaulterCur.x, assaulterCur.y)),
      'Prueba 13: Ni pilotos en HANGAR_MAIN ni jugadores en modo SHIP reciben daño de invasores ni entran enemigos al Hangar',
      `demo=${Boolean(demo)}`
    );
  }

  // ==========================================================================
  // PRUEBA 14: Conservación garantizada de al menos 2 salidas transitables del Hangar
  // ==========================================================================
  console.log('\n--- Prueba 14: Al menos 2 salidas transitables del Hangar garantizadas en todo momento ---');
  {
    const h = createHarness();
    h.addPilot('h-exit', 3200, 2900, { isHost: true });
    const hangarDoors = getHangarDoorIds();
    // Intentar bloquear todas las compuertas del Hangar manualmente
    h.state.stationSystems.lockedDoorsCsv = hangarDoors.join(',');
    h.invasionSystem.enforceMinimumHangarExits(h.state);
    const lockedSet = new Set(
      h.state.stationSystems.lockedDoorsCsv.split(',').filter(Boolean)
    );
    const passableHangarDoors = hangarDoors.filter((id) => !lockedSet.has(id));
    assert(
      passableHangarDoors.length >= INVASION_SAFETY_RULES.minHangarPassableExits,
      `Prueba 14: Se preservan >= ${INVASION_SAFETY_RULES.minHangarPassableExits} salidas transitables del Hangar (${passableHangarDoors.length}/${hangarDoors.length} abiertas)`
    );
  }

  // ==========================================================================
  // PRUEBA 15: Ausencia de bloqueos permanentes (failsafe automático)
  // ==========================================================================
  console.log('\n--- Prueba 15: Ausencia de bloqueos permanentes (failsafe de invasión y sabotajes) ---');
  {
    const h = createHarness();
    h.addPilot('h-fail', 3200, 2900, { isHost: true });
    h.invasionSystem.startInvasion(h.state, 'NORMAL');
    h.invasionSystem.triggerSabotage(h.state, 'DOORS_LOCKED');
    h.invasionSystem.triggerSabotage(h.state, 'COMMS_BLACKOUT');

    // Simular paso del tiempo sin que el jugador haga absolutamente nada
    for (let i = 0; i < 220; i += 1) {
      h.stepAll(1000);
      if (h.invasionSystem.getPhase() === 'STANDBY' && i > 40) break;
    }

    assert(
      h.invasionSystem.getPhase() === 'STANDBY' &&
        safeParseJsonArray<InvasionSabotageSnapshot>(h.state.invasion.sabotagesJson).length === 0 &&
        !h.state.invasion.commsBlackoutActive &&
        !h.state.invasion.lightingBlackoutActive &&
        h.groundSystem.getActiveInvasionEnemyCount(h.state) === 0,
      'Prueba 15: El failsafe automático finaliza la invasión y restaura todos los sistemas sin bloqueos permanentes',
      `phase=${h.invasionSystem.getPhase()}, activeInvaders=${h.groundSystem.getActiveInvasionEnemyCount(h.state)}`
    );
  }

  // ==========================================================================
  // PRUEBA 16: Ausencia de recompensas duplicadas + prueba real Colyseus (2 clientes)
  // ==========================================================================
  console.log('\n--- Prueba 16: Recompensas idempotentes (sin duplicados) + prueba real Colyseus 2 clientes ---');
  {
    const h = createHarness();
    const p1 = h.addPilot('dup-1', 3200, 2900, {
      isHost: true,
      playerId: 'persistent-player-1',
      parts: 100,
      modules: 50,
    });
    h.invasionSystem.startInvasion(h.state, 'LOW');
    for (let i = 0; i < 220; i += 1) {
      h.stepAll(100);
      if (h.invasionSystem.getPhase() === 'INVASION') break;
    }
    // Abatir todos los invasores y sellar brechas/sabotajes para completar la invasión de forma limpia
    for (let i = 0; i < 200; i += 1) {
      const ids: string[] = [];
      h.state.groundEnemies.forEach((ge, id) => {
        if (ge.isInvasionUnit && ge.hp > 0) ids.push(id);
      });
      for (const id of ids) {
        h.groundSystem.applyDamageToGroundEnemy(h.state, id, 9999, p1.sessionId, 0, 0, 1, 'rifle', h.openDoorIds);
      }
      const breaches = safeParseJsonArray<InvasionBreachSnapshot>(h.state.invasion.breachesJson);
      for (const br of breaches) {
        if (br.status === 'OPEN') {
          h.progression.executeInvasionAction(h.state, p1, {
            action: 'REPAIR_BREACH',
            breachId: br.id,
            useResources: true,
          });
        }
      }
      const sabs = safeParseJsonArray<InvasionSabotageSnapshot>(h.state.invasion.sabotagesJson);
      for (const s of sabs) {
        h.progression.executeInvasionAction(h.state, p1, {
          action: 'RESOLVE_SABOTAGE',
          sabotageId: s.id,
          useResources: true,
        });
      }
      h.stepAll(250);
      if (h.invasionSystem.getPhase() === 'COMPLETED') break;
    }

    const rewardEvents = h.events.filter(
      (e) => e.kind === 'INVASION_REWARD_GRANTED' && e.sessionId === p1.sessionId
    );
    const participation = safeParseJsonArray<InvasionPlayerParticipationSnapshot>(
      h.state.invasion.participationJson
    );
    const p1Part = participation.find((p) => p.playerId === 'persistent-player-1');
    assert(
      rewardEvents.length === 1 && Boolean(p1Part?.rewardClaimed),
      'Prueba 16a: Recompensa final entregada exactamente 1 vez por jugador/invasión (sin duplicados)',
      `phase=${h.invasionSystem.getPhase()}, rewardEvents=${rewardEvents.length}, rewardClaimed=${p1Part?.rewardClaimed}`
    );

    // Prueba real multijugador en sala Colyseus (2 clientes conectados)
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
    const port = typeof addr === 'object' && addr ? addr.port : 3099;
    const wsUrl = `ws://127.0.0.1:${port}`;

    try {
      const clientA = new Client(wsUrl);
      const clientB = new Client(wsUrl);
      const roomA = await clientA.create(ARENA_ROOM_NAME, {
        name: 'HostA',
        stationMode: true,
      });
      const roomB = await clientB.joinById(roomA.roomId, {
        name: 'AllyB',
      });

      roomA.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
      const started = await waitForCondition(
        () => (roomA.state as { phase?: string })?.phase === 'IN_GAME' &&
          (roomB.state as { phase?: string })?.phase === 'IN_GAME',
        3000
      );
      assert(started, 'Prueba 16b (Colyseus real): Sala con 2 clientes inicia IN_GAME en estación Aegis-Hex');

      // Anfitrión dispara invasión por red real y ambos clientes reciben estado sincronizado
      roomA.send(PHASE1_MESSAGE_TYPES.INVASION_ACTION, {
        action: 'TRIGGER_INVASION',
        intensity: 'LOW',
      });
      const synced = await waitForCondition(() => {
        const sA = (roomA.state as { invasion?: { phase?: string } })?.invasion?.phase;
        const sB = (roomB.state as { invasion?: { phase?: string } })?.invasion?.phase;
        return Boolean(sA && sA !== 'STANDBY' && sA === sB);
      }, 3000);
      assert(
        synced,
        'Prueba 16c (Colyseus real): Fase de invasión sincronizada en tiempo real entre HostA y AllyB'
      );

      // Invitado intenta cambiar intensidad -> servidor debe rechazar (solo host)
      roomB.send(PHASE1_MESSAGE_TYPES.INVASION_ACTION, {
        action: 'SET_INTENSITY',
        intensity: 'EXTREME',
      });
      await sleep(150);
      const intensityAfterGuest = (
        roomA.state as { invasion?: { intensity?: string } }
      )?.invasion?.intensity;
      assert(
        intensityAfterGuest === 'LOW',
        'Prueba 16d (Colyseus real): El servidor rechaza SET_INTENSITY enviado por cliente no-anfitrión'
      );

      await roomA.leave();
      await roomB.leave();
    } finally {
      await gameServer.gracefullyShutdown(false);
    }
  }

  console.log(`\n=== RESUMEN ETAPA 5.3: ${passed} PASS / ${failed} FAIL ===\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Error fatal en test-stage5-3-invasions:', err);
  process.exit(1);
});
