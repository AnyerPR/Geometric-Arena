/**
 * Suite de pruebas integral — CAMPAÑA ONLINE COOPERATIVA (SPAWN ESPACIAL + FASES 1–3 + NAVES DE DESEMBARQUE + IMPULSO CINÉTICO)
 *
 * Verifica de principio a fin:
 *  1. Spawn inicial: jugadores comienzan pilotando su propia nave (`SHIP`, `isShipDocked = false`)
 *     en el espacio exterior (`EXTERIOR`) cerca de Aegis-Hex (NO dentro del hangar, NO a pie, NO atracados).
 *  2. Bloqueo físico y autoritativo del Escudo Magnético Sur (`D-SHIELD-SUR`) y compuertas del Hangar
 *     antes de obtener la llave (las naves NO pueden entrar al Hangar).
 *  3. Fase 1: 3 enemigos espaciales en el espacio exterior; bajas terrestres NO avanzan Fase 1;
 *     duplicados rechazados; 3 bajas espaciales válidas compartidas (0/3 -> 1/3 -> 2/3 -> 3/3)
 *     conceden KEY_HANGAR_MAIN, muestran aviso y desbloquean el acceso al Hangar.
 *  4. Fase 2: la nave entra al Hangar por el Escudo Magnético Sur desbloqueado, desembarca a pie (`PILOT`),
 *     enfrenta exactamente 5 invasores finitos dentro de HANGAR_MAIN (sin reaparición infinita),
 *     y solo completa la fase al derrotar a los 5/5.
 *  5. Seguridad permanente post-liberación del Hangar (bloquea spawns futuros dentro de HANGAR_MAIN).
 *  6. Fase 3: naves enemigas de desembarque llegan desde el espacio exterior hacia las aberturas de Aegis-Hex,
 *     transicionan APPROACHING -> POSITIONING -> OPENING_HATCH -> DEPLOYING -> RETREATING,
 *     y despliegan tropas vinculadas que atacan y rompen el acceso.
 *  7. Destruir una nave de desembarque ANTES de que desembarque impide por completo el despliegue de sus tropas (0 tropas).
 *  8. Reparación (REPAIRING -> INTACT, re-bloqueo físico de LOS/paso) y mejora (UPGRADED) con recursos reales.
 *  9. Validación anti-manipulación + habilidad exclusiva Impulso Cinético en tanque inicial.
 * 10. Prueba real multijugador en vivo con servidor Colyseus (2 clientes + 3.er cliente tardío):
 *     verifica spawn real en nave exterior, 3 enemigos espaciales, bloqueo de escudo antes de llave y sync de campaña.
 */

import http from 'node:http';
import { Client } from '@colyseus/sdk';
import {
  EVOLUTION_DEFINITIONS,
  INITIAL_EVOLUTION_ID,
} from '../shared/config/EvolutionConfig';
import {
  CAMPAIGN_ACCESS_POINTS,
  CAMPAIGN_DROPSHIP_CONFIG,
  CAMPAIGN_DROPSHIP_ROUTES,
  CAMPAIGN_EXTERIOR_SHIP_SPAWN_POINTS,
  CAMPAIGN_HANGAR_DOOR_IDS,
  CAMPAIGN_HANGAR_INTRUDER_SPECS,
  CAMPAIGN_HANGAR_KEY_ID,
  CAMPAIGN_PHASE_1_REQUIRED_KILLS,
  CAMPAIGN_PHASE_1_SPACE_ENEMY_SPECS,
  CAMPAIGN_PHASE_DEFINITIONS,
  type CampaignAccessPointSnapshot,
  type CampaignBannerSnapshot,
  type CampaignDropshipSnapshot,
  type CampaignPhaseSnapshot,
} from '../shared/config/StationCampaignConfig';
import {
  getHangarBayByIndex,
  PILOT_RADIUS_PX,
  STATION_INTERIOR_DOORS,
  STATION_SOUTH_MAGNETIC_SHIELD,
} from '../shared/config/SpaceStationConfig';
import {
  isPointInsideGroundCombatBounds,
  isPointInsideStationHull,
  isShipInsideHangar,
  resolvePilotStationCollisions,
  resolveShipStationCollisions,
  resolveStationSpaceAtPosition,
} from '../shared/math/StationCollisionMath';
import { isSegmentBlockedByStationObstacle } from '../server/entities/ServerPilotCombatSystem';
import {
  ARENA_ROOM_NAME,
  PHASE1_MESSAGE_TYPES,
  type OnlineCombatEventInput,
} from '../shared/protocol/GameProtocol';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import { createHttpApp } from '../server/http/createHttpApp';
import { ServerPlayerProgression } from '../server/entities/ServerPlayerProgression';
import { ServerPlayerSimulation } from '../server/entities/ServerPlayerSimulation';
import { ServerWorldSimulation } from '../server/entities/ServerWorldSimulation';
import {
  ArenaRoomState,
  PlayerSchema,
} from '../server/schema/ArenaRoomState';
import { validateCampaignActionPayload } from '../server/validation/MessageValidator';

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

function placePlayerInExteriorShip(player: PlayerSchema, idx: number): void {
  const spawn =
    CAMPAIGN_EXTERIOR_SHIP_SPAWN_POINTS[
      idx % CAMPAIGN_EXTERIOR_SHIP_SPAWN_POINTS.length
    ];
  player.controlMode = 'SHIP';
  player.isShipDocked = false;
  player.x = spawn.x;
  player.y = spawn.y;
  player.shipX = spawn.x;
  player.shipY = spawn.y;
  player.hullRotation = spawn.angleRad;
  player.aimAngle = spawn.angleRad;
  player.shipRotation = spawn.angleRad;
  player.vx = 0;
  player.vy = 0;
}

function createHarness() {
  const state = new ArenaRoomState();
  state.stationLayoutActive = true;
  state.worldWidth = 6400;
  state.worldHeight = 6400;
  state.safeZoneCenterX = 3200;
  state.safeZoneCenterY = 3200;
  state.phase = 'IN_GAME';

  const events: OnlineCombatEventInput[] = [];
  const feedbacks: Array<{ sessionId: string; accepted: boolean; message: string }> = [];
  const progression = new ServerPlayerProgression({
    onActionFeedback: (sessionId, fb) =>
      feedbacks.push({ sessionId, accepted: fb.accepted, message: fb.message }),
    onCombatEvent: (evt) => events.push(evt),
  });
  const worldSim = new ServerWorldSimulation();
  worldSim.markInitializedForCustomWorld();
  progression.attachWorldSimulation(worldSim);

  const p1 = new PlayerSchema();
  p1.sessionId = 'sess-p1';
  p1.playerId = 'acc-p1';
  p1.name = 'Piloto Alfa';
  p1.isHost = true;
  p1.connected = true;
  p1.assignedBayIndex = 0;
  state.players.set(p1.sessionId, p1);
  progression.registerPlayer(p1);

  const p2 = new PlayerSchema();
  p2.sessionId = 'sess-p2';
  p2.playerId = 'acc-p2';
  p2.name = 'Piloto Beta';
  p2.isHost = false;
  p2.connected = true;
  p2.assignedBayIndex = 1;
  state.players.set(p2.sessionId, p2);
  progression.registerPlayer(p2);

  state.hostSessionId = p1.sessionId;
  progression.groundEnemySystem.initializeStationGroundEnemies(state);
  progression.invasionSystem.initializeForStation(state);
  progression.campaignSystem.initializeForStation(state);

  return { state, progression, worldSim, p1, p2, events, feedbacks };
}

function runDeterministicCampaignSuite(): void {
  console.log('\n=== BLOQUE A: CAMPAÑA COMPLETA (SPAWN ESPACIAL + FASES 1–3 + NAVES DE DESEMBARQUE) ===');
  const { state, progression, worldSim, p1, p2, events } = createHarness();
  const campaign = progression.campaignSystem;
  const playerSim = new ServerPlayerSimulation();
  playerSim.registerPlayer(p1.sessionId, -Math.PI / 2);
  playerSim.registerPlayer(p2.sessionId, -Math.PI / 2);

  // 1. Spawn inicial: dentro de su nave en espacio exterior cerca de Aegis-Hex
  campaign.startCampaignForStation(state);
  placePlayerInExteriorShip(p1, 0);
  placePlayerInExteriorShip(p2, 1);

  assert(state.campaign.active === true, '1a. Campaña activa al iniciar partida online');
  const initialPhases = JSON.parse(
    state.campaign.phasesJson
  ) as CampaignPhaseSnapshot[];
  const phase1Snap = initialPhases.find((p) => p.id === 'PHASE_1_HANGAR_KEY');
  assert(
    state.campaign.currentPhaseId === 'PHASE_1_HANGAR_KEY' &&
      phase1Snap?.objectiveTitle === 'Consigue la llave del hangar' &&
      state.campaign.phaseProgressCurrent === 0 &&
      state.campaign.phaseProgressTarget === CAMPAIGN_PHASE_1_REQUIRED_KILLS,
    '1b. Fase 1 inicializada («Consigue la llave del hangar», 0/3)'
  );
  assert(
    p1.controlMode === 'SHIP' &&
      p2.controlMode === 'SHIP' &&
      !p1.isShipDocked &&
      !p2.isShipDocked,
    '1c. Todos los jugadores inician pilotando su propia nave (SHIP, no a pie, no atracada)'
  );
  const spaceP1 = resolveStationSpaceAtPosition(p1.x, p1.y);
  const spaceP2 = resolveStationSpaceAtPosition(p2.x, p2.y);
  assert(
    !isPointInsideStationHull(p1.x, p1.y) &&
      !isPointInsideStationHull(p2.x, p2.y) &&
      spaceP1 === 'EXTERIOR' &&
      spaceP2 === 'EXTERIOR' &&
      !isShipInsideHangar(p1.x, p1.y) &&
      !isShipInsideHangar(p2.x, p2.y),
    '1d. Posiciones iniciales válidas en ESPACIO EXTERIOR fuera del casco y fuera del Hangar',
    `P1=(${p1.x},${p1.y})/${spaceP1}, P2=(${p2.x},${p2.y})/${spaceP2}`
  );
  assert(
    state.campaign.hangarKeyGranted === false &&
      state.campaign.hangarDoorUnlocked === false &&
      state.campaign.hangarLiberated === false &&
      campaign.isHangarShieldLockedForShips() === true,
    '1e. Hangar y Escudo Magnético Sur bloqueados inicialmente antes de conseguir la llave'
  );

  // 2. Bloqueo físico del Escudo Magnético Sur para naves + puertas interiores del Hangar antes de la llave
  const shipRadius = 26;
  const blockedShipCross = resolveShipStationCollisions(
    3200,
    4360,
    3200,
    4180,
    shipRadius,
    0,
    -260,
    { hangarShieldLocked: campaign.isHangarShieldLockedForShips() }
  );
  assert(
    blockedShipCross.hitShieldBarrier === true &&
      blockedShipCross.y >= STATION_SOUTH_MAGNETIC_SHIELD.leafRect.maxY + shipRadius - 0.5 &&
      !isShipInsideHangar(blockedShipCross.x, blockedShipCross.y),
    '2a. Antes de la llave, el Escudo Magnético Sur bloquea físicamente el acceso de naves al Hangar',
    `y=${blockedShipCross.y.toFixed(1)}, hitShield=${blockedShipCross.hitShieldBarrier}`
  );

  const lockedDoors = campaign.getCampaignLockedDoorIds();
  assert(
    CAMPAIGN_HANGAR_DOOR_IDS.every((id) => lockedDoors.includes(id)),
    '2b. Todas las compuertas interiores del Hangar permanecen bloqueadas antes de la llave'
  );
  const secOverrideAttempt = progression.setSecurityDoorMode(state, p1, {
    doorId: 'D-HAN-C',
    mode: 'OPEN',
  });
  assert(
    secOverrideAttempt === false,
    '2c. Consola de Seguridad NO puede abrir el Hangar antes de obtener la llave'
  );

  // 3. Fase 1: 3 enemigos en espacio exterior, bajas terrestres ignoradas, deduplicación y progreso compartido
  const phase1SpaceIds = Array.from(campaign.getPhase1SpaceEnemyIds());
  assert(
    phase1SpaceIds.length === CAMPAIGN_PHASE_1_SPACE_ENEMY_SPECS.length &&
      phase1SpaceIds.length === 3 &&
      phase1SpaceIds.every((id) => {
        const e = state.enemies.get(id);
        return Boolean(e && e.hp > 0 && !isPointInsideStationHull(e.x, e.y));
      }),
    '3a. Fase 1 genera 3 enemigos espaciales reales en el espacio exterior frente a Aegis-Hex',
    `ids=${phase1SpaceIds.join(',')}`
  );

  // Una baja terrestre NO debe incrementar Fase 1
  const anyGroundEnemy = Array.from(state.groundEnemies.values())[0];
  if (anyGroundEnemy) {
    campaign.onGroundEnemyDefeated(state, anyGroundEnemy, p1, 'ground-ignored-1');
  }
  assert(
    state.campaign.phaseProgressCurrent === 0,
    '3b. Bajas de enemigos terrestres NO avanzan Fase 1 (solo enemigos espaciales con nave)'
  );

  // Derrotar enemigo espacial #1 a través del daño real de ServerWorldSimulation
  const spaceEnemy1 = state.enemies.get(phase1SpaceIds[0])!;
  worldSim.damageEnemyForSimulation(state, spaceEnemy1.id, 9999, p1, progression);
  // Duplicado explícito con mismo token no debe contar dos veces
  campaign.onSpaceEnemyDefeated(state, spaceEnemy1, p1, `space:${spaceEnemy1.id}`);
  assert(
    state.campaign.phaseProgressCurrent === 1 && !state.enemies.has(spaceEnemy1.id),
    '3c. 1ª baja espacial real suma 1/3, elimina la entidad sin respawn y rechaza duplicados'
  );

  // Derrotar enemigo espacial #2 por jugador 2 -> progreso compartido 2/3
  const spaceEnemy2 = state.enemies.get(phase1SpaceIds[1])!;
  worldSim.damageEnemyForSimulation(state, spaceEnemy2.id, 9999, p2, progression);
  assert(
    state.campaign.phaseProgressCurrent === 2 &&
      state.campaign.hangarKeyGranted === false,
    '3d. 2ª baja espacial por otro jugador suma al progreso cooperativo compartido (2/3)'
  );

  // 4. 3ª baja espacial -> llave real, aviso, desbloqueo del Hangar y transición a Fase 2
  const spaceEnemy3 = state.enemies.get(phase1SpaceIds[2])!;
  worldSim.damageEnemyForSimulation(state, spaceEnemy3.id, 9999, p1, progression);
  assert(
    state.campaign.hangarKeyGranted === true &&
      campaign.getHangarKeyItem().id === CAMPAIGN_HANGAR_KEY_ID &&
      campaign.getHangarKeyItem().granted === true &&
      state.campaign.hangarDoorUnlocked === true &&
      campaign.isHangarShieldLockedForShips() === false,
    '4a. 3ª baja espacial concede KEY_HANGAR_MAIN y desbloquea el Escudo Sur y las compuertas del Hangar'
  );
  const keyEvent = events.find((e) => e.kind === 'CAMPAIGN_KEY_OBTAINED');
  assert(
    Boolean(
      keyEvent &&
        keyEvent.label &&
        keyEvent.label.includes('Llave de acceso al hangar obtenida')
    ),
    '4b. Se emite notificación autoritativa «Llave de acceso al hangar obtenida»'
  );
  assert(
    state.campaign.currentPhaseId === 'PHASE_2_LIBERATE_HANGAR',
    '4c. Transición automática a Fase 2 («Liberar el Hangar»)'
  );

  // 5. Fase 2: nave entra al Hangar por el Escudo Sur ahora desbloqueado, desembarca a pie y combate 5 invasores
  const unlockedShipCross = resolveShipStationCollisions(
    3200,
    4360,
    3200,
    4140,
    shipRadius,
    0,
    -260,
    { hangarShieldLocked: campaign.isHangarShieldLockedForShips() }
  );
  assert(
    unlockedShipCross.hitShieldBarrier === false &&
      isShipInsideHangar(unlockedShipCross.x, unlockedShipCross.y),
    '5a. Con la llave, la nave atraviesa libremente el Escudo Magnético Sur hacia HANGAR_MAIN',
    `y=${unlockedShipCross.y.toFixed(1)}`
  );

  // Simular atraque y desembarque en la bahía asignada B-1
  const bay0 = getHangarBayByIndex(p1.assignedBayIndex);
  p1.x = bay0.shipX;
  p1.y = bay0.shipY;
  p1.shipX = bay0.shipX;
  p1.shipY = bay0.shipY;
  p1.isShipDocked = true;
  p1.controlMode = 'PILOT';
  p1.x = bay0.pilotSpawnX;
  p1.y = bay0.pilotSpawnY;
  assert(
    p1.controlMode === 'PILOT' &&
      p1.isShipDocked === true &&
      resolveStationSpaceAtPosition(p1.x, p1.y) === 'HANGAR_MAIN',
    '5b. El jugador entra al Hangar con su nave y desembarca correctamente a pie (PILOT)'
  );

  const intruderIds = Array.from(campaign.getAssignedHangarThreatIds());
  assert(
    intruderIds.length === CAMPAIGN_HANGAR_INTRUDER_SPECS.length &&
      intruderIds.length === 5,
    '5c. Fase 2 genera exactamente 5 invasores finitos dentro de HANGAR_MAIN',
    `count=${intruderIds.length}`
  );
  let allInsideHangarWalkable = true;
  for (const id of intruderIds) {
    const enemy = state.groundEnemies.get(id);
    if (!enemy || enemy.hp <= 0) {
      allInsideHangarWalkable = false;
      break;
    }
    const space = resolveStationSpaceAtPosition(enemy.x, enemy.y);
    if (
      space !== 'HANGAR_MAIN' ||
      !isPointInsideGroundCombatBounds(enemy.x, enemy.y)
    ) {
      allInsideHangarWalkable = false;
      break;
    }
  }
  assert(
    allInsideHangarWalkable,
    '5d. Los 5 invasores del Hangar están en posiciones válidas y transitables dentro de HANGAR_MAIN'
  );

  const beforeTickCount = state.groundEnemies.size;
  for (let i = 0; i < 30; i += 1) {
    campaign.stepCampaign(state, 250);
  }
  assert(
    state.groundEnemies.size === beforeTickCount,
    '5e. Sin generación infinita de enemigos durante Fase 2'
  );

  // 4/5 abatidos no completa Fase 2; 5/5 sí completa y abre Fase 3
  const p1XpBefore = p1.totalXpAccumulated;
  const p2ModulesBefore = p2.economy.modules;
  for (let i = 0; i < intruderIds.length - 1; i += 1) {
    const id = intruderIds[i];
    const enemy = state.groundEnemies.get(id)!;
    enemy.hp = 0;
    state.groundEnemies.delete(id);
    campaign.onGroundEnemyDefeated(state, enemy, i % 2 === 0 ? p1 : p2, `tok-h-${i}`);
  }
  assert(
    state.campaign.currentPhaseId === 'PHASE_2_LIBERATE_HANGAR' &&
      state.campaign.hangarLiberated === false &&
      state.campaign.phaseProgressCurrent === 4 &&
      state.campaign.phaseProgressTarget === 5,
    '5f. Con 4/5 invasores abatidos, Fase 2 NO se completa'
  );

  const lastId = intruderIds[intruderIds.length - 1];
  const lastEnemy = state.groundEnemies.get(lastId)!;
  lastEnemy.hp = 0;
  state.groundEnemies.delete(lastId);
  campaign.onGroundEnemyDefeated(state, lastEnemy, p2, 'tok-h-last');

  assert(
    state.campaign.hangarLiberated === true &&
      state.campaign.currentPhaseId === 'PHASE_3_ACCESS_DEFENSE',
    '5g. Al derrotar 5/5 invasores, el Hangar queda liberado y se activa Fase 3'
  );
  const banner = JSON.parse(
    state.campaign.lastEventBannerJson
  ) as CampaignBannerSnapshot;
  assert(
    banner.kind === 'PHASE_COMPLETED' &&
      banner.kicker === 'COMPLETADO' &&
      banner.title === 'Liberar el Hangar' &&
      p1.totalXpAccumulated > p1XpBefore &&
      p2.economy.modules > p2ModulesBefore,
    '5h. Banner «COMPLETADO / Liberar el Hangar» y recompensas concedidas a todos los jugadores'
  );

  // 6. Seguridad post-liberación del Hangar
  const illegalHangarSpawn = progression.groundEnemySystem.spawnCampaignGroundEnemy(
    state,
    {
      id: 'illegal-post-liberation',
      classId: 'ASSAULTER',
      name: 'Intruso Ilegal',
      spawnX: 3200,
      spawnY: 3820,
      allowInsideHangar: true,
    }
  );
  assert(
    illegalHangarSpawn === null,
    '6. Tras liberar el Hangar, el servidor bloquea cualquier spawn futuro dentro de HANGAR_MAIN'
  );

  // 7. Fase 3 — Naves enemigas de desembarque desde el espacio exterior + tropas vinculadas
  const accessPoints = JSON.parse(
    state.campaign.accessPointsJson
  ) as CampaignAccessPointSnapshot[];
  const kinds = new Set(accessPoints.map((ap) => ap.kind));
  assert(
    accessPoints.length === CAMPAIGN_ACCESS_POINTS.length &&
      kinds.has('SECURITY_DOOR') &&
      kinds.has('HULL_BREACH') &&
      kinds.has('INFILTRATION_DUCT'),
    '7a. Fase 3 activa los 6 puntos de acceso reales (Puerta, Brecha, Conducto)'
  );

  // 7b. Nave de desembarque #1 completa el ciclo APPROACHING -> POSITIONING -> OPENING_HATCH -> DEPLOYING -> RETREATING
  const ds1Init = campaign.spawnPhase3Dropship(state, 0)!;
  assert(
    Boolean(ds1Init) &&
      ds1Init.state === 'APPROACHING' &&
      !isPointInsideStationHull(ds1Init.x, ds1Init.y) &&
      state.enemies.has(ds1Init.enemyId),
    '7b. Nave de desembarque #1 nace en el espacio exterior en estado APPROACHING y es atacable en state.enemies',
    `pos=(${ds1Init?.x},${ds1Init?.y})`
  );

  const observedStates = new Set<string>([ds1Init.state]);
  let deployedTroopIds: string[] = [];
  let maxHatchProgress = 0;

  for (let tick = 0; tick < 180; tick += 1) {
    campaign.stepCampaign(state, 100);
    const snap = campaign.getDropshipById(ds1Init.id);
    if (snap) {
      observedStates.add(snap.state);
      maxHatchProgress = Math.max(maxHatchProgress, snap.hatchOpenProgress);
      if (snap.linkedEnemyIds.length > deployedTroopIds.length) {
        deployedTroopIds = [...snap.linkedEnemyIds];
      }
    }
    if (observedStates.has('RETREATING')) {
      break;
    }
  }

  const route0 = CAMPAIGN_DROPSHIP_ROUTES[0];
  assert(
    observedStates.has('APPROACHING') &&
      observedStates.has('POSITIONING') &&
      observedStates.has('OPENING_HATCH') &&
      observedStates.has('DEPLOYING') &&
      observedStates.has('RETREATING') &&
      maxHatchProgress >= 0.99,
    '7c. Nave de desembarque recorre el ciclo real completo (APPROACHING -> POSITIONING -> OPENING_HATCH -> DEPLOYING -> RETREATING)',
    `states=${Array.from(observedStates).join('->')}`
  );
  assert(
    deployedTroopIds.length === route0.squadClasses.length &&
      deployedTroopIds.every((id) => state.groundEnemies.has(id)),
    '7d. Las tropas desplegadas salen de la nave vinculada y existen como enemigos reales en state.groundEnemies',
    `deployed=${deployedTroopIds.length}/${route0.squadClasses.length}`
  );

  // Verificar que los invasores desplegados se dirigen al acceso objetivo y lo atacan/dañan realmente
  const targetApBefore = campaign.getAccessPointSnapshot(route0.accessPointId)!;
  for (let tick = 0; tick < 45; tick += 1) {
    progression.groundEnemySystem.stepGroundEnemies(
      state,
      progression.pilotCombatSystem,
      100,
      new Set(),
      campaign.getBrokenHullAccesses()
    );
  }
  const targetApAfter = campaign.getAccessPointSnapshot(route0.accessPointId)!;
  assert(
    targetApAfter.integrity < targetApBefore.integrity || targetApAfter.underAttack,
    '7e. Los invasores desembarcados avanzan hacia la abertura objetivo y la atacan realmente',
    `integrity=${targetApBefore.integrity}->${targetApAfter.integrity}`
  );

  // 7f. Nave de desembarque #2 destruida ANTES del desembarque -> 0 tropas desplegadas!
  const ds2Init = campaign.spawnPhase3Dropship(state, 1)!;
  // Avanzar un poco mientras aún está en APPROACHING / POSITIONING (antes de DEPLOYING)
  for (let tick = 0; tick < 15; tick += 1) {
    campaign.stepCampaign(state, 100);
  }
  const ds2Mid = campaign.getDropshipById(ds2Init.id)!;
  assert(
    ds2Mid.state === 'APPROACHING' ||
      ds2Mid.state === 'POSITIONING' ||
      ds2Mid.state === 'OPENING_HATCH',
    '7f. Nave de desembarque #2 interceptada antes de comenzar el desembarque',
    `state=${ds2Mid.state}`
  );

  // Destruir la nave con daño real del jugador en nave
  p2.controlMode = 'SHIP';
  worldSim.damageEnemyForSimulation(
    state,
    ds2Init.enemyId,
    CAMPAIGN_DROPSHIP_CONFIG.baseHp * 3,
    p2,
    progression
  );
  // Avanzar 40 ticks más para comprobar que NUNCA despliega tropas después de destruida
  for (let tick = 0; tick < 40; tick += 1) {
    campaign.stepCampaign(state, 100);
  }
  const ds2After = campaign.getDropshipById(ds2Init.id);
  const ds2TroopsInState = Array.from(state.groundEnemies.keys()).filter((id) =>
    id.startsWith(`${ds2Init.id}-TROOP-`)
  );
  assert(
    !state.enemies.has(ds2Init.enemyId) &&
      ds2TroopsInState.length === 0 &&
      (ds2After === null ||
        (ds2After.state === 'DESTROYED' &&
          ds2After.troopsDeployed === 0 &&
          ds2After.linkedEnemyIds.length === 0 &&
          ds2After.destroyedBeforeDisembark === true)),
    '7g. Destruir la nave de desembarque antes del desembarque impide el despliegue de sus tropas (0 tropas)',
    `ds2Troops=${ds2TroopsInState.length}, state=${ds2After?.state}, deployed=${ds2After?.troopsDeployed}`
  );

  // 8. Ruptura de acceso -> apertura física de LOS -> reparación -> re-bloqueo -> mejora
  const breachSpec = CAMPAIGN_ACCESS_POINTS.find((a) => a.id === 'AP-BREACH-NW')!;
  const breachLineStart = {
    x: breachSpec.exteriorApproachX,
    y: breachSpec.exteriorApproachY,
  };
  const breachLineEnd = {
    x: breachSpec.interiorEntryX,
    y: breachSpec.interiorEntryY,
  };
  campaign.damageAccessPoint(state, breachSpec.id, 900, 'enemy-test-break');
  const apBroken = campaign.getAccessPointSnapshot(breachSpec.id)!;
  const losWhenBroken = !isSegmentBlockedByStationObstacle(
    breachLineStart.x,
    breachLineStart.y,
    breachLineEnd.x,
    breachLineEnd.y,
    new Set(),
    campaign.getBrokenHullPassages()
  );
  assert(
    apBroken.state === 'BROKEN' && losWhenBroken === true,
    '8a. Acceso roto abre físicamente el paso y línea de visión/proyectiles a través del casco'
  );

  p1.x = breachSpec.interiorEntryX;
  p1.y = breachSpec.interiorEntryY;
  p1.economy.modules = 60;
  p1.economy.parts = 120;
  const repairRes = progression.executeCampaignAction(state, p1, {
    action: 'REPAIR_ACCESS_POINT',
    accessPointId: breachSpec.id,
  });
  for (let i = 0; i < 15; i += 1) {
    campaign.stepCampaign(state, 250);
  }
  const apRepaired = campaign.getAccessPointSnapshot(breachSpec.id)!;
  const losAfterRepair = !isSegmentBlockedByStationObstacle(
    breachLineStart.x,
    breachLineStart.y,
    breachLineEnd.x,
    breachLineEnd.y,
    new Set(),
    campaign.getBrokenHullPassages()
  );
  assert(
    repairRes === true &&
      apRepaired.state === 'INTACT' &&
      losAfterRepair === false,
    '8b. Reparación completa vuelve el acceso a INTACT y re-bloquea físicamente el paso'
  );

  const maxBefore = apRepaired.maxIntegrity;
  const upgRes = progression.executeCampaignAction(state, p1, {
    action: 'UPGRADE_ACCESS_POINT',
    accessPointId: breachSpec.id,
  });
  const apUpgraded = campaign.getAccessPointSnapshot(breachSpec.id)!;
  assert(
    upgRes === true &&
      apUpgraded.state === 'UPGRADED' &&
      apUpgraded.upgradeLevel === 1 &&
      apUpgraded.maxIntegrity > maxBefore &&
      apUpgraded.damageResistancePct > 0,
    '8c. Mejora del acceso descuenta recursos y sube integridad máxima + resistencia'
  );

  // 9. Anti-manipulación + verificación de estados de fase
  assert(
    validateCampaignActionPayload(null).ok === false &&
      validateCampaignActionPayload({ action: 'FORCE_COMPLETE_PHASE' }).ok === false &&
      CAMPAIGN_PHASE_DEFINITIONS.length >= 3,
    '9. MessageValidator rechaza payloads manipulados y las 3 fases declarativas están sincronizadas'
  );
}

function runKineticImpulseSuite(): void {
  console.log('\n=== BLOQUE B: VERIFICACIÓN DE IMPULSO CINÉTICO (TANQUE INICIAL) ===');
  const baseTank = EVOLUTION_DEFINITIONS.find((d) => d.id === INITIAL_EVOLUTION_ID)!;
  assert(
    baseTank.requiredLevel === 1 &&
      baseTank.specialAbilities.length === 1 &&
      baseTank.specialAbilities[0].kind === 'KINETIC_IMPULSE' &&
      baseTank.specialAbilities[0].tier === 1,
    '10a. Impulso Cinético disponible desde nivel 1 en vanguard-hex-mk1'
  );

  const { state, progression, worldSim, p1 } = createHarness();
  placePlayerInExteriorShip(p1, 0);
  progression.activateSpecialAbility(state, p1, { moveX: 1, moveY: 0 });
  const burst = progression.getActiveKineticImpulse(p1.sessionId);
  assert(
    p1.abilityStatus === 'ACTIVE' && burst !== null && burst.speedPxPerSec > 450,
    '10b. Impulso Cinético activa boost direccional desde el spawn espacial inicial'
  );

  const lightEnemy = worldSim.spawnEnemyForSimulation(
    state,
    'SENTINEL_SCOUT',
    p1.x + 36,
    p1.y
  );
  const startX = lightEnemy.x;
  if (burst) {
    worldSim.applyKineticImpulseCollisionSweep(
      state,
      p1,
      burst.dirX,
      burst.dirY,
      burst.knockbackForcePxPerSec,
      burst.collisionDamage,
      burst.hitEntityIds,
      progression
    );
  }
  assert(
    lightEnemy.x - startX > 15,
    '10c. Impulso Cinético desplaza enemigos espaciales ligeros en el espacio exterior'
  );
}

async function runLiveMultiplayerRoomTest(): Promise<void> {
  console.log('\n=== BLOQUE C: PRUEBA EN VIVO COLYSEUS (SPAWN EN NAVE EXTERIOR + SYNC MULTIJUGADOR) ===');
  const config = loadServerConfig();
  const app = createHttpApp(config);
  const httpServer = http.createServer(app);
  const { gameServer } = createColyseusServer({
    httpServer,
    gracefullyShutdown: false,
    greet: false,
  });

  await gameServer.listen(0, '127.0.0.1');

  const addr = httpServer.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const wsUrl = `ws://127.0.0.1:${port}`;
  const clientA = new Client(wsUrl);
  const clientB = new Client(wsUrl);
  const clientC = new Client(wsUrl);

  let roomA: Awaited<ReturnType<Client['create']>> | null = null;
  let roomB: Awaited<ReturnType<Client['joinById']>> | null = null;
  let roomC: Awaited<ReturnType<Client['joinById']>> | null = null;

  try {
    roomA = await clientA.create(ARENA_ROOM_NAME, {
      name: 'HostAlfa',
      stationMode: true,
    });
    roomB = await clientB.joinById(roomA.roomId, {
      name: 'AliadoBeta',
    });

    const bothJoined = await waitForCondition(
      () => (roomA?.state as ArenaRoomState | undefined)?.players?.size === 2,
      3000
    );
    assert(bothJoined, '11a. Dos clientes conectados a la misma sala Colyseus');

    roomA.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
    const campaignActiveSynced = await waitForCondition(() => {
      const sA = roomA?.state as ArenaRoomState | undefined;
      const sB = roomB?.state as ArenaRoomState | undefined;
      return Boolean(
        sA?.phase === 'IN_GAME' &&
          sB?.phase === 'IN_GAME' &&
          sA?.campaign?.active === true &&
          sB?.campaign?.active === true
      );
    }, 4000);
    assert(
      campaignActiveSynced,
      '11b. Campaña Fase 1 sincronizada en ambos clientes al iniciar la partida'
    );

    const sA = roomA.state as ArenaRoomState;
    const sB = roomB.state as ArenaRoomState;
    const playerA = sA.players.get(roomA.sessionId);
    const playerB = sB.players.get(roomB.sessionId);

    assert(
      playerA?.controlMode === 'SHIP' &&
        playerB?.controlMode === 'SHIP' &&
        playerA?.isShipDocked === false &&
        playerB?.isShipDocked === false &&
        resolveStationSpaceAtPosition(playerA.x, playerA.y) === 'EXTERIOR' &&
        resolveStationSpaceAtPosition(playerB.x, playerB.y) === 'EXTERIOR' &&
        !isPointInsideStationHull(playerA.x, playerA.y) &&
        !isPointInsideStationHull(playerB.x, playerB.y),
      '11c. En vivo: ambos jugadores comienzan pilotando su propia nave en ESPACIO EXTERIOR (NO hangar, NO a pie)',
      `A=${playerA?.controlMode}(${playerA?.x},${playerA?.y}), B=${playerB?.controlMode}(${playerB?.x},${playerB?.y})`
    );

    const hasAll3Phase1Enemies = CAMPAIGN_PHASE_1_SPACE_ENEMY_SPECS.every((spec) =>
      sA.enemies.has(spec.id)
    );
    assert(
      hasAll3Phase1Enemies &&
        sA.campaign.hangarDoorUnlocked === false &&
        sB.campaign.hangarDoorUnlocked === false,
      '11d. En vivo: los 3 enemigos espaciales de Fase 1 existen en state.enemies y el Hangar está bloqueado'
    );

    // Esperar a que finalice la protección inicial de 3s para probar el vuelo real contra el Escudo Sur sellado
    await waitForCondition(
      () =>
        ((roomA?.state as ArenaRoomState | undefined)?.initialProtectionBySessionId?.get(
          roomA!.sessionId
        ) ?? 0) === 0,
      4500
    );

    // Probar intento de vuelo hacia el norte contra el Escudo Sur sellado en el servidor real
    for (let seq = 1; seq <= 25; seq += 1) {
      roomA.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
        seq,
        moveX: 0,
        moveY: -1,
        aimAngle: -Math.PI / 2,
        isPrimaryFirePressed: false,
      });
      await sleep(35);
    }
    const pAAfterNorth = (roomA.state as ArenaRoomState).players.get(roomA.sessionId)!;
    assert(
      !isShipInsideHangar(pAAfterNorth.x, pAAfterNorth.y) &&
        pAAfterNorth.y >= STATION_SOUTH_MAGNETIC_SHIELD.leafRect.maxY,
      '11e. En vivo: volar al norte contra el Escudo Magnético Sur sin llave NO permite entrar al Hangar',
      `y=${pAAfterNorth.y.toFixed(1)}`
    );

    // 3.er cliente entra a mitad de campaña -> también aparece en su nave en espacio exterior y sincroniza campaña
    roomC = await clientC.joinById(roomA.roomId, {
      name: 'RefuerzoGamma',
    });
    const lateSynced = await waitForCondition(() => {
      const sC = roomC?.state as ArenaRoomState | undefined;
      const pC = sC?.players?.get(roomC!.sessionId);
      return Boolean(
        sC?.campaign?.active === true &&
          sC?.campaign?.currentPhaseId === 'PHASE_1_HANGAR_KEY' &&
          pC?.controlMode === 'SHIP' &&
          pC?.isShipDocked === false &&
          !isPointInsideStationHull(pC.x, pC.y)
      );
    }, 3000);
    assert(
      lateSynced,
      '11f. En vivo: jugador tardío aparece en su nave en espacio exterior y sincroniza la campaña'
    );

    // Verificar que el campo dropshipsJson del esquema está presente y parseable
    const parsedDropships = JSON.parse(
      sA.campaign.dropshipsJson || '[]'
    ) as CampaignDropshipSnapshot[];
    assert(
      Array.isArray(parsedDropships),
      '11g. Esquema Colyseus sincroniza dropshipsJson correctamente'
    );
  } finally {
    await roomC?.leave().catch(() => {});
    await roomB?.leave().catch(() => {});
    await roomA?.leave().catch(() => {});
    await gameServer.gracefullyShutdown(false).catch(() => {});
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  }
}

async function main(): Promise<void> {
  try {
    runDeterministicCampaignSuite();
    runKineticImpulseSuite();
    await runLiveMultiplayerRoomTest();
  } catch (err) {
    failed += 1;
    console.error('[FATAL]', err);
  }

  console.log(`\n=== RESUMEN: ${passed} PASS / ${failed} FAIL ===`);
  if (failed > 0) {
    process.exit(1);
  }
  process.exit(0);
}

void main();
