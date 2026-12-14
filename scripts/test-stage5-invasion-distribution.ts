/**
 * Suite de verificación — AJUSTE DE INVASIONES TERRESTRES DE AEGIS-HEX
 *
 * Verifica los 8 requisitos de distribución espacial, progresión exterior -> brecha -> interior,
 * rutas sin atascos, roles de las 8 clases, seguridad de spawn y rendimiento sostenido:
 *  1. Inicio de invasiones (ALERT -> PREPARATION -> BREACH con vanguardia exterior -> INVASION).
 *  2. Aparición de enemigos en el exterior (base 4 exterior vs 2 interior; 100% de invasores nacen fuera).
 *  3. Entrada física por accesos/brechas abiertas válidas (y bloqueo estricto cuando están WARNING/SEALED).
 *  4. Avance hacia el interior por corredores hacia instalaciones/combate sin atascos en puertas ni muros.
 *  5. Equilibrio dinámico exterior/interior y refuerzo desde el exterior al eliminar invasores interiores.
 *  6. Comportamiento de las 8 clases (6 base + SABOTEUR + DEMOLITION) entrando desde el exterior.
 *  7. Cero apariciones dentro de habitaciones sin acceso, zonas protegidas o detrás/encima de jugadores.
 *  8. Rendimiento sostenido y ausencia de fugas con múltiples enemigos exteriores e interiores activos.
 */

import { performance } from 'node:perf_hooks';
import {
  GROUND_ENEMY_CLASSES,
  isPointInGroundProtectedZone,
  STATION_GROUND_ENEMY_SPAWN_SLOTS,
} from '../shared/config/GroundEnemyConfig';
import {
  STATION_INTERIOR_DOORS,
  STATION_ROOMS,
  STATION_TERMINALS,
} from '../shared/config/SpaceStationConfig';
import {
  INVASION_SAFETY_RULES,
  INVASION_SPECIAL_UNIT_CLASSES,
  STATION_INFILTRATION_POINT_BY_ID,
  STATION_INFILTRATION_POINTS,
  safeParseJsonArray,
  type AnyGroundEnemyClassId,
  type InvasionBreachSnapshot,
} from '../shared/config/StationInvasionConfig';
import { distanceBetween } from '../shared/math/GeometryMath';
import {
  getAutoOpenedDoorIdsForPilots,
  isPointInsideGroundCombatBounds,
  isPointInsideStationHull,
  resolveStationSpaceAtPosition,
} from '../shared/math/StationCollisionMath';
import { type OnlineCombatEventInput } from '../shared/protocol/GameProtocol';
import { ArenaRoomState, PlayerSchema } from '../server/schema/ArenaRoomState';
import { ServerPlayerProgression } from '../server/entities/ServerPlayerProgression';

let passed = 0;
let failed = 0;

function assert(condition: boolean, label: string, detail?: string): void {
  if (condition) {
    passed += 1;
    console.log(`  [PASS] ${label}${detail ? ` (${detail})` : ''}`);
  } else {
    failed += 1;
    console.error(`  [FAIL] ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function createHarness() {
  const state = new ArenaRoomState();
  state.phase = 'IN_GAME';
  state.stationLayoutActive = true;
  state.worldWidth = 6400;
  state.worldHeight = 6400;

  const events: OnlineCombatEventInput[] = [];
  const progression = new ServerPlayerProgression({
    onActionFeedback: () => {},
    onCombatEvent: (evt) => {
      events.push(evt);
    },
  });
  progression.groundEnemySystem.initializeStationGroundEnemies(state);
  progression.invasionSystem.initializeForStation(state);

  function addPilot(
    sessionId: string,
    x: number,
    y: number,
    opts?: { isHost?: boolean; parts?: number; modules?: number }
  ): PlayerSchema {
    const p = new PlayerSchema();
    p.sessionId = sessionId;
    p.playerId = `pid-${sessionId}`;
    p.name = `Pilot-${sessionId}`;
    p.connected = true;
    p.isHost = Boolean(opts?.isHost);
    if (p.isHost) state.hostSessionId = sessionId;
    p.isDefeated = false;
    p.controlMode = 'PILOT';
    p.x = x;
    p.y = y;
    p.shipX = 2360;
    p.shipY = 4010;
    p.pilotCurrentHp = 220;
    p.pilotMaxHp = 220;
    p.level = 6;
    state.players.set(sessionId, p);
    progression.registerPlayer(p);
    progression.pilotCombatSystem.initPlayer(p);
    p.controlMode = 'PILOT';
    p.x = x;
    p.y = y;
    p.economy.parts = opts?.parts ?? 200;
    p.economy.modules = opts?.modules ?? 100;
    p.currentHp = p.pilotCurrentHp;
    p.maxHp = p.pilotMaxHp;
    return p;
  }

  function stepAll(deltaMs: number = 50): void {
    const pilotPositions: Array<{ x: number; y: number }> = [];
    state.players.forEach((p) => {
      if (p.connected && !p.isDefeated && p.controlMode === 'PILOT') {
        pilotPositions.push({ x: p.x, y: p.y });
      }
    });
    const enemyPositions =
      progression.groundEnemySystem.getActiveGroundEnemyPositions(state);
    const lockedDoors = state.stationSystems.lockedDoorsCsv
      ? state.stationSystems.lockedDoorsCsv
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
    const openDoorIds = getAutoOpenedDoorIdsForPilots(
      [...pilotPositions, ...enemyPositions],
      undefined,
      [],
      lockedDoors
    );
    const openBreachAccesses =
      progression.invasionSystem.getOpenBreachAccesses();
    const openBreachPassages =
      progression.invasionSystem.getOpenBreachPassages();

    progression.stepStationSystems(state, deltaMs);
    progression.pilotCombatSystem.stepPilotProjectilesAndTrainingTargets(
      state,
      deltaMs,
      openDoorIds,
      openBreachPassages
    );
    progression.groundEnemySystem.stepGroundEnemies(
      state,
      progression.pilotCombatSystem,
      deltaMs,
      openDoorIds,
      openBreachAccesses
    );
    progression.invasionSystem.stepInvasion(state, deltaMs);
  }

  return {
    state,
    events,
    progression,
    groundSystem: progression.groundEnemySystem,
    invasionSystem: progression.invasionSystem,
    addPilot,
    stepAll,
  };
}

async function runTests(): Promise<void> {
  console.log('=======================================================================');
  console.log('  VERIFICACIÓN — DISTRIBUCIÓN EXTERIOR/INTERIOR DE INVASIONES AEGIS-HEX');
  console.log('=======================================================================\n');

  // -------------------------------------------------------------------------
  // 1 & 2. Despliegue base y aparición exterior al iniciar invasiones
  // -------------------------------------------------------------------------
  console.log('[1 & 2] Inicio de invasiones y aparición exterior:');
  {
    const h = createHarness();
    const host = h.addPilot('host', 3200, 3220, { isHost: true });
    // Comprobar distribución base antes de invasión
    const baseDist = h.groundSystem.getGroundEnemyDistributionCounts(h.state);
    assert(
      baseDist.totalAlive === STATION_GROUND_ENEMY_SPAWN_SLOTS.length &&
        baseDist.exteriorAlive > baseDist.interiorAlive,
      'Distribución base prioriza perímetro exterior sobre interior',
      `exterior=${baseDist.exteriorAlive}, interior=${baseDist.interiorAlive}`
    );

    // Validar geometría exterior/brecha de los 8 puntos de infiltración
    let allPointsHaveValidExterior = true;
    for (const pt of STATION_INFILTRATION_POINTS) {
      const extOutside = !isPointInsideStationHull(pt.exteriorStagingX, pt.exteriorStagingY);
      const extInBounds = isPointInsideGroundCombatBounds(pt.exteriorStagingX, pt.exteriorStagingY);
      const innerInside = isPointInsideStationHull(pt.spawnX, pt.spawnY);
      const innerNotProtected = !isPointInGroundProtectedZone(pt.spawnX, pt.spawnY);
      if (!extOutside || !extInBounds || !innerInside || !innerNotProtected) {
        allPointsHaveValidExterior = false;
      }
    }
    assert(
      allPointsHaveValidExterior,
      'Los 8 puntos de infiltración tienen staging exterior fuera del casco + umbral interior válido'
    );

    // Iniciar invasión HIGH y avanzar hasta BREACH (antes de abrir brechas)
    assert(
      h.invasionSystem.startInvasion(h.state, 'HIGH'),
      'Invasión HIGH iniciada correctamente'
    );

    let sawStagingOutsideDuringBreach = false;
    let enteredBreachOutside = 0;
    let enteredBreachInside = 0;
    for (let i = 0; i < 240; i += 1) {
      h.stepAll(100);
      if (h.invasionSystem.getPhase() === 'BREACH') {
        const d = h.groundSystem.getGroundEnemyDistributionCounts(h.state);
        if (d.invasionTotalAlive > 0) {
          enteredBreachOutside = d.invasionExteriorAlive;
          enteredBreachInside = d.invasionInteriorAlive;
          sawStagingOutsideDuringBreach =
            d.invasionExteriorAlive === d.invasionTotalAlive &&
            d.invasionInteriorAlive === 0;
        }
      }
      if (h.invasionSystem.getPhase() === 'INVASION') {
        break;
      }
    }

    assert(
      sawStagingOutsideDuringBreach,
      'Durante BREACH (WARNING) la vanguardia invasora aparece 100% FUERA de la estación esperando apertura',
      `invExt=${enteredBreachOutside}, invInt=${enteredBreachInside}`
    );

    // En el instante en que inicia INVASION (oleada 1 recién desplegada), todos los nuevos invasores deben estar fuera
    const invStartDist = h.groundSystem.getGroundEnemyDistributionCounts(h.state);
    assert(
      invStartDist.invasionTotalAlive >= 4 &&
        invStartDist.invasionExteriorAlive >= invStartDist.invasionInteriorAlive &&
        invStartDist.exteriorAlive > invStartDist.interiorAlive,
      'Al iniciar INVASION la mayoría de enemigos está en el exterior asediando Aegis-Hex',
      `totalExt=${invStartDist.exteriorAlive}, totalInt=${invStartDist.interiorAlive}, invExt=${invStartDist.invasionExteriorAlive}, invInt=${invStartDist.invasionInteriorAlive}`
    );
    void host;
  }

  // -------------------------------------------------------------------------
  // 3, 4 & 5. Entrada física por brechas abiertas, avance interior y balance dinámico
  // -------------------------------------------------------------------------
  console.log('\n[3, 4 & 5] Entrada por brechas abiertas, avance interior y equilibrio dinámico:');
  {
    const h = createHarness();
    // Colocar al piloto en el Hangar protegido para observar el flujo espacial sin morir
    h.addPilot('observer', 3200, 3950, { isHost: true });
    h.invasionSystem.startInvasion(h.state, 'EXTREME');

    // Avanzar hasta INVASION (brechas abiertas)
    for (let i = 0; i < 260; i += 1) {
      h.stepAll(100);
      if (h.invasionSystem.getPhase() === 'INVASION') break;
    }

    // Registrar posiciones iniciales de todos los invasores al abrirse la oleada 1
    const startedOutsideIds = new Set<string>();
    h.state.groundEnemies.forEach((ge) => {
      if (ge.isInvasionUnit && !isPointInsideStationHull(ge.x, ge.y)) {
        startedOutsideIds.add(ge.id);
      }
    });
    assert(
      startedOutsideIds.size >= 4,
      'Todos los invasores de Oleada 1 comienzan en el exterior de Aegis-Hex',
      `startedOutside=${startedOutsideIds.size}`
    );

    // Simular 14 segundos de infiltración (280 ticks de 50 ms)
    let everHadBothExteriorAndInteriorInvaders = false;
    let maxInteriorInvaders = 0;
    let exteriorInvadersAtPeakInterior = 0;
    const crossedIds = new Set<string>();
    const deepInteriorIds = new Set<string>();

    for (let i = 0; i < 280; i += 1) {
      h.stepAll(50);
      h.state.groundEnemies.forEach((ge) => {
        if (!ge.isInvasionUnit || ge.hp <= 0) return;
        if (startedOutsideIds.has(ge.id) && isPointInsideStationHull(ge.x, ge.y)) {
          crossedIds.add(ge.id);
          // Avanzó más de 160 px dentro del casco hacia corredores/objetivos
          if (ge.x >= 2180 && ge.x <= 4220 && ge.y >= 2240) {
            deepInteriorIds.add(ge.id);
          }
        }
      });
      const dist = h.groundSystem.getGroundEnemyDistributionCounts(h.state);
      if (dist.invasionInteriorAlive >= 2 && dist.invasionExteriorAlive >= 2) {
        everHadBothExteriorAndInteriorInvaders = true;
      }
      if (dist.invasionInteriorAlive > maxInteriorInvaders) {
        maxInteriorInvaders = dist.invasionInteriorAlive;
        exteriorInvadersAtPeakInterior = dist.invasionExteriorAlive;
      }
    }

    assert(
      crossedIds.size >= 2,
      'Los invasores exteriores cruzan físicamente las brechas abiertas hacia el interior',
      `cruzaron=${crossedIds.size}`
    );
    assert(
      deepInteriorIds.size >= 2,
      'Los invasores infiltrados avanzan hacia pasillos interiores y zonas de objetivos sin quedarse atascados en la entrada',
      `profundidadInterior=${deepInteriorIds.size}`
    );
    assert(
      everHadBothExteriorAndInteriorInvaders && exteriorInvadersAtPeakInterior >= 1,
      'Equilibrio dinámico: una parte de los invasores permanece fuera presionando mientras otros combaten dentro',
      `picoInterior=${maxInteriorInvaders}, exteriorEnPico=${exteriorInvadersAtPeakInterior}`
    );

    // Probar refuerzo dinámico: eliminar invasores que ya entraron -> reservas exteriores deben cruzar
    const interiorBeforeKill: string[] = [];
    const exteriorHoldBeforeKill = new Set<string>();
    h.state.groundEnemies.forEach((ge) => {
      if (!ge.isInvasionUnit || ge.hp <= 0) return;
      if (isPointInsideStationHull(ge.x, ge.y)) {
        interiorBeforeKill.push(ge.id);
      } else {
        exteriorHoldBeforeKill.add(ge.id);
      }
    });

    const openDoors = new Set(STATION_INTERIOR_DOORS.map((d) => d.id));
    for (const id of interiorBeforeKill) {
      h.groundSystem.applyDamageToGroundEnemy(
        h.state,
        id,
        9999,
        'observer',
        0,
        0,
        1,
        'test',
        openDoors
      );
    }

    let reinforcedFromExterior = 0;
    for (let i = 0; i < 200; i += 1) {
      h.stepAll(50);
    }
    exteriorHoldBeforeKill.forEach((id) => {
      const ge = h.state.groundEnemies.get(id);
      if (ge && ge.hp > 0 && isPointInsideStationHull(ge.x, ge.y)) {
        reinforcedFromExterior += 1;
      }
    });
    assert(
      reinforcedFromExterior >= 1,
      'Cuando caen invasores interiores, reservas exteriores avanzan por la brecha abierta para reforzar',
      `refuerzosQueEntraron=${reinforcedFromExterior}`
    );
  }

  // -------------------------------------------------------------------------
  // 3b. Sellado de brechas impide entrada desde el exterior (sin atravesar muros)
  // -------------------------------------------------------------------------
  console.log('\n[3b] Brechas selladas bloquean el acceso exterior sin atravesar muros:');
  {
    const h = createHarness();
    const opsTerminal = STATION_TERMINALS.OPERATIONS_CONSOLE;
    // Esperar en Hangar protegido durante ALERT->BREACH y desplazarse a Operaciones al abrir brechas
    const host = h.addPilot('sealer', 3200, 3950, {
      isHost: true,
      parts: 200,
      modules: 100,
    });
    h.invasionSystem.startInvasion(h.state, 'LOW');
    for (let i = 0; i < 260; i += 1) {
      h.stepAll(100);
      if (h.invasionSystem.getPhase() === 'INVASION') break;
    }

    host.x = opsTerminal.x;
    host.y = opsTerminal.y;

    // Sellar todas las brechas inmediatamente desde la consola de Operaciones
    const breaches = safeParseJsonArray<InvasionBreachSnapshot>(h.state.invasion.breachesJson);
    for (const b of breaches) {
      if (b.status === 'OPEN') {
        const sealedOk = h.progression.executeInvasionAction(h.state, host, {
          action: 'REPAIR_BREACH',
          breachId: b.id,
          useResources: true,
        });
        assert(sealedOk, `Sellado autoritativo de brecha ${b.code} aceptado desde Operaciones`);
      }
    }
    assert(
      h.invasionSystem.getOpenBreachAccesses().length === 0,
      'Todas las brechas selladas eliminan los pasajes abiertos del casco'
    );

    const exteriorIds = new Set<string>();
    h.state.groundEnemies.forEach((ge) => {
      if (ge.isInvasionUnit && ge.hp > 0 && !isPointInsideStationHull(ge.x, ge.y)) {
        exteriorIds.add(ge.id);
      }
    });

    for (let i = 0; i < 120; i += 1) {
      h.stepAll(50);
    }

    let clippedInside = 0;
    exteriorIds.forEach((id) => {
      const ge = h.state.groundEnemies.get(id);
      if (ge && isPointInsideStationHull(ge.x, ge.y)) {
        clippedInside += 1;
      }
    });
    assert(
      exteriorIds.size >= 1 && clippedInside === 0,
      'Ningún enemigo exterior atraviesa el casco ni se teletransporta cuando las brechas están selladas',
      `exteriores=${exteriorIds.size}, atravesaron=${clippedInside}`
    );
  }

  // -------------------------------------------------------------------------
  // 6. Comportamiento de las 8 clases entrando desde el exterior
  // -------------------------------------------------------------------------
  console.log('\n[6] Verificación de las 8 clases (6 base + SABOTEUR + DEMOLITION):');
  {
    const allEightClasses: AnyGroundEnemyClassId[] = [
      ...(Object.keys(GROUND_ENEMY_CLASSES) as AnyGroundEnemyClassId[]),
      ...(Object.keys(INVASION_SPECIAL_UNIT_CLASSES) as AnyGroundEnemyClassId[]),
    ];
    assert(
      allEightClasses.length === 8,
      'Catálogo mantiene exactamente las 8 clases terrestres activas'
    );

    const h = createHarness();
    h.addPilot('tester8', 3200, 3950, { isHost: true });
    h.invasionSystem.startInvasion(h.state, 'NORMAL');
    for (let i = 0; i < 260; i += 1) {
      h.stepAll(100);
      if (h.invasionSystem.getPhase() === 'INVASION') break;
    }

    const openBreaches = h.invasionSystem.getOpenBreachAccesses();
    const primaryBreach = openBreaches[0];
    const pt = STATION_INFILTRATION_POINT_BY_ID[primaryBreach.pointId];

    // Limpiar invasores previos de la oleada y desplegar 1 unidad de cada una de las 8 clases en el exterior
    h.groundSystem.removeAllInvasionEnemies(h.state);

    const spawnedByClass = new Map<AnyGroundEnemyClassId, string>();
    allEightClasses.forEach((cls, idx) => {
      const id = `TEST8-${cls}`;
      const isHold = cls === 'SNIPER' || cls === 'SUPPORT_ENGINEER';
      const holdPt =
        cls === 'SNIPER'
          ? pt.exteriorHoldPoints[0]
          : cls === 'SUPPORT_ENGINEER'
            ? pt.exteriorHoldPoints[1] ?? pt.exteriorHoldPoints[0]
            : pt.exteriorHoldPoints[idx % pt.exteriorHoldPoints.length];
      const ge = h.groundSystem.spawnInvasionGroundEnemy(h.state, {
        id,
        invasionId: h.invasionSystem.getInvasionId(),
        classId: cls,
        name: `Test ${cls}`,
        spawnX: pt.exteriorStagingX,
        spawnY: pt.exteriorStagingY,
        entryAngleRad: pt.entryAngleRad,
        patrolWaypoints: pt.patrolRoute,
        hpMultiplier: 1,
        damageMultiplier: 1,
        assignedTerminalId: cls === 'SABOTEUR' ? pt.targetTerminalId : undefined,
        assignedDoorId: cls === 'DEMOLITION' ? pt.linkedDoorId : undefined,
        deploymentRole:
          cls === 'SABOTEUR' || cls === 'DEMOLITION'
            ? 'SPECIAL_FLANKER'
            : isHold
              ? 'EXTERIOR_HOLD'
              : 'BREACH_INFILTRATOR',
        assignedBreachId: primaryBreach.breachId,
        assignedPointId: primaryBreach.pointId,
        exteriorHoldX: holdPt.x,
        exteriorHoldY: holdPt.y,
        infiltrationDelayMs: idx * 120,
      });
      if (ge) {
        spawnedByClass.set(cls, id);
      }
    });

    assert(
      spawnedByClass.size === 8,
      'Las 8 clases se despliegan correctamente en zona exterior válida'
    );

    const startPositions = new Map<string, { x: number; y: number }>();
    spawnedByClass.forEach((id) => {
      const ge = h.state.groundEnemies.get(id)!;
      startPositions.set(id, { x: ge.x, y: ge.y });
    });

    for (let i = 0; i < 260; i += 1) {
      h.stepAll(50);
    }

    const saboteur = h.state.groundEnemies.get('TEST8-SABOTEUR')!;
    const demolition = h.state.groundEnemies.get('TEST8-DEMOLITION')!;
    let movedClasses = 0;
    let enteredClasses = 0;
    spawnedByClass.forEach((id) => {
      const ge = h.state.groundEnemies.get(id)!;
      const st = startPositions.get(id)!;
      if (distanceBetween(st.x, st.y, ge.x, ge.y) >= 30) {
        movedClasses += 1;
      }
      if (isPointInsideStationHull(ge.x, ge.y)) {
        enteredClasses += 1;
      }
    });

    assert(
      movedClasses === 8 &&
        isPointInsideStationHull(saboteur.x, saboteur.y) &&
        isPointInsideStationHull(demolition.x, demolition.y) &&
        enteredClasses >= 4 &&
        enteredClasses < 8,
      'Todas las 8 clases se mueven limpiamente; SABOTEUR y DEMOLITION flanquean hacia el interior mientras apoyo/sniper sostienen exterior',
      `movidas=${movedClasses}/8, dentro=${enteredClasses}/8, sabIn=${isPointInsideStationHull(saboteur.x, saboteur.y)}, demIn=${isPointInsideStationHull(demolition.x, demolition.y)}`
    );
  }

  // -------------------------------------------------------------------------
  // 7. Cero apariciones dentro de habitaciones sin acceso, Hangar o detrás del jugador
  // -------------------------------------------------------------------------
  console.log('\n[7] Cero apariciones en habitaciones cerradas, zonas protegidas o detrás del jugador:');
  {
    const h = createHarness();
    // Colocar pilotos en el pasillo junto a una brecha y sobre un slot base interior
    const p1 = h.addPilot('p-near-breach', STATION_INFILTRATION_POINTS[0].spawnX, STATION_INFILTRATION_POINTS[0].spawnY, { isHost: true });
    const p2 = h.addPilot('p-near-base', 3040, 3220);

    // Derrotar GE-ASSAULT-1 (slot en 3040, 3220) y verificar que NO reaparece encima del jugador p2
    const openDoors = new Set(STATION_INTERIOR_DOORS.map((d) => d.id));
    h.groundSystem.applyDamageToGroundEnemy(h.state, 'GE-ASSAULT-1', 9999, p2.sessionId, 0, 0, 1, 'test', openDoors);
    const assaultRt = h.groundSystem.getEnemyRuntimes().get('GE-ASSAULT-1')!;
    assaultRt.respawnRemainingMs = 50;
    h.stepAll(100);
    const assaultAfterCloseTick = h.state.groundEnemies.get('GE-ASSAULT-1')!;
    assert(
      assaultAfterCloseTick.hp === 0 && assaultRt.respawnRemainingMs > 500,
      'Reaparición base se pospone si un jugador está cerca (evita aparecer detrás/encima del jugador)'
    );

    // Iniciar invasión y verificar que ningún invasor aparece dentro de una sala cerrada ni cerca de p1/p2
    const closedRoomIds = new Set<string>(STATION_ROOMS.map((r) => r.id));
    h.invasionSystem.startInvasion(h.state, 'EXTREME');
    let badSpawn = false;
    let checkedInvaders = 0;

    for (let i = 0; i < 260; i += 1) {
      h.stepAll(100);
      if (h.invasionSystem.getPhase() === 'INVASION') break;
    }

    h.state.groundEnemies.forEach((ge) => {
      if (!ge.isInvasionUnit) return;
      checkedInvaders += 1;
      const space = resolveStationSpaceAtPosition(ge.x, ge.y);
      const inClosedRoom = closedRoomIds.has(space);
      const inProtected = isPointInGroundProtectedZone(ge.x, ge.y);
      const tooCloseP1 =
        distanceBetween(ge.x, ge.y, p1.x, p1.y) <
        INVASION_SAFETY_RULES.minSpawnDistanceFromPlayerPx - 20;
      const tooCloseP2 =
        distanceBetween(ge.x, ge.y, p2.x, p2.y) <
        INVASION_SAFETY_RULES.minSpawnDistanceFromPlayerPx - 20;
      if (inClosedRoom || inProtected || tooCloseP1 || tooCloseP2) {
        badSpawn = true;
      }
    });

    assert(
      checkedInvaders >= 4 && !badSpawn,
      'Cero apariciones en habitaciones cerradas, HANGAR_MAIN o a menos de la distancia segura de los pilotos',
      `verificados=${checkedInvaders}, invalidos=${badSpawn}`
    );
  }

  // -------------------------------------------------------------------------
  // 8. Rendimiento sostenido y estabilidad de memoria con múltiples enemigos activos
  // -------------------------------------------------------------------------
  console.log('\n[8] Rendimiento sostenido con múltiples enemigos exteriores e interiores:');
  {
    const h = createHarness();
    h.addPilot('perf-1', 3180, 3220, { isHost: true });
    h.addPilot('perf-2', 2815, 2900);
    h.invasionSystem.startInvasion(h.state, 'EXTREME');

    for (let i = 0; i < 240; i += 1) {
      h.stepAll(100);
      if (h.invasionSystem.getPhase() === 'INVASION') break;
    }

    const memBeforeMb = process.memoryUsage().heapUsed / (1024 * 1024);
    const t0 = performance.now();
    const ticks = 400; // 20 segundos reales a 20 Hz
    let maxTickMs = 0;
    let peakActiveEnemies = 0;

    for (let i = 0; i < ticks; i += 1) {
      const ts = performance.now();
      h.stepAll(50);
      const dt = performance.now() - ts;
      if (dt > maxTickMs) maxTickMs = dt;
      const d = h.groundSystem.getGroundEnemyDistributionCounts(h.state);
      if (d.totalAlive > peakActiveEnemies) peakActiveEnemies = d.totalAlive;
    }

    const elapsedMs = performance.now() - t0;
    const avgTickMs = elapsedMs / ticks;
    const memAfterMb = process.memoryUsage().heapUsed / (1024 * 1024);
    const memDeltaMb = memAfterMb - memBeforeMb;

    assert(
      avgTickMs < 8 && peakActiveEnemies >= 10 && memDeltaMb < 25,
      'Simulación sostenida (400 ticks / 20s) mantiene tick fluido y memoria estable sin fugas',
      `avgTick=${avgTickMs.toFixed(2)}ms, maxTick=${maxTickMs.toFixed(2)}ms, peakEnemies=${peakActiveEnemies}, heapDelta=${memDeltaMb.toFixed(2)}MB`
    );
  }

  console.log('\n=======================================================================');
  console.log(`  RESULTADO FINAL: ${passed} PASADAS / ${failed} FALLIDAS`);
  console.log('=======================================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Error ejecutando suite de distribución de invasiones:', err);
  process.exit(1);
});
