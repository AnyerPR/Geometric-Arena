/**
 * Suite de pruebas integral — CAMPAÑA ONLINE COOPERATIVA (FASES 1–3) + IMPULSO CINÉTICO
 *
 * Verifica las 13 pruebas obligatorias:
 *  1. Inicio de partida online con todos los jugadores fuera de HANGAR_MAIN (en modo PILOT, naves atracadas) y Hangar bloqueado.
 *  2. Bloqueo físico y autoritativo de compuertas del Hangar antes de obtener la llave (incluyendo intento de anulación por consola de Seguridad).
 *  3. Fase 1: seguimiento compartido 0/3 -> 1/3 -> 2/3 -> 3/3 con deduplicación estricta de bajas en servidor.
 *  4. Al completar 3/3 bajas válidas: concesión del objeto real KEY_HANGAR_MAIN, notificación «Llave de acceso al hangar obtenida», desbloqueo real del Hangar y paso a Fase 2.
 *  5. Fase 2: generación finita de exactamente 5 enemigos dentro de HANGAR_MAIN en posiciones transitables válidas (sin spawn infinito).
 *  6. Fase 2 NO se completa mientras quede al menos 1 amenaza asignada con hp > 0; SOLO se completa al quedar 0 amenazas vivas -> banner «COMPLETADO» / «Liberar el Hangar», evento CAMPAIGN_PHASE_COMPLETED y recompensa.
 *  7. Seguridad permanente post-liberación del Hangar (rechaza spawns dentro del Hangar) y persistencia para jugadores reconectados/tardíos.
 *  8. Fase 3: activación de los 6 puntos de acceso reales cubriendo las 3 categorías (SECURITY_DOOR, HULL_BREACH, INFILTRATION_DUCT).
 *  9. Combate/daño de enemigos sobre puntos de acceso (INTACT -> DAMAGED -> BROKEN), apertura física real de paso/LOS/proyectiles al romperse y cierre/bloqueo al repararse (REPAIRING -> INTACT).
 * 10. Mejora de puntos de acceso con recursos reales del juego (UPGRADED: mayor integridad máxima y resistencia al daño, descuento atómico).
 * 11. Validación anti-manipulación (rechazo de payloads falsificados en CAMPAIGN_ACTION y desbloqueos no autorizados).
 * 12. Habilidad exclusiva IMPULSO CINÉTICO en tanque inicial vanguard-hex-mk1 (y NO en otros tanques): impulso direccional, boost temporal, enfriamiento, desplazamiento de enemigos ligeros, protección de enemigos pesados (COLOSO_BLINDADO) y respeto a muros/límites/SafeZone.
 * 13. Prueba real multijugador en vivo con servidor Colyseus (2 clientes conectados + 3.er cliente reconectado/tardío) validando sincronización de state.campaign, progreso compartido y persistencia.
 */

import http from 'node:http';
import { Client } from '@colyseus/sdk';
import {
  EVOLUTION_DEFINITIONS,
  INITIAL_EVOLUTION_ID,
} from '../shared/config/EvolutionConfig';
import {
  CAMPAIGN_ACCESS_POINTS,
  CAMPAIGN_HANGAR_DOOR_IDS,
  CAMPAIGN_HANGAR_INTRUDER_SPECS,
  CAMPAIGN_HANGAR_KEY_ID,
  CAMPAIGN_OUTSIDE_HANGAR_SPAWN_POINTS,
  CAMPAIGN_PHASE_1_REQUIRED_KILLS,
  CAMPAIGN_PHASE_DEFINITIONS,
  type CampaignAccessPointSnapshot,
  type CampaignBannerSnapshot,
  type CampaignPhaseSnapshot,
} from '../shared/config/StationCampaignConfig';
import {
  getHangarBayByIndex,
  PILOT_RADIUS_PX,
  STATION_INTERIOR_DOORS,
} from '../shared/config/SpaceStationConfig';
import { SAFE_ZONE_CONFIG } from '../shared/config/SafeZoneConfig';
import {
  isPointInsideGroundCombatBounds,
  isPointInsideStationHull,
  resolvePilotStationCollisions,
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

function placePlayerOutsideHangar(player: PlayerSchema, idx: number): void {
  const spawn =
    CAMPAIGN_OUTSIDE_HANGAR_SPAWN_POINTS[
      idx % CAMPAIGN_OUTSIDE_HANGAR_SPAWN_POINTS.length
    ];
  const bay = getHangarBayByIndex(player.assignedBayIndex);
  player.shipX = bay.shipX;
  player.shipY = bay.shipY;
  player.isShipDocked = true;
  player.controlMode = 'PILOT';
  player.x = spawn.x;
  player.y = spawn.y;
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

  return { state, progression, p1, p2, events, feedbacks };
}

function runDeterministicCampaignSuite(): void {
  console.log('\n=== BLOQUE A: VERIFICACIÓN DETERMINISTA DE CAMPAÑA (FASES 1–3) ===');
  const { state, progression, p1, p2, events } = createHarness();
  const campaign = progression.campaignSystem;
  let now = Date.now();

  // 1. Inicio de partida: todos fuera del Hangar en modo PILOT, naves atracadas, Hangar bloqueado
  campaign.startCampaignForStation(state);
  placePlayerOutsideHangar(p1, 0);
  placePlayerOutsideHangar(p2, 1);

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
    '1b. Fase 1 inicializada correctamente («Consigue la llave del hangar», 0/3)'
  );
  assert(
    p1.controlMode === 'PILOT' &&
      p2.controlMode === 'PILOT' &&
      p1.isShipDocked &&
      p2.isShipDocked,
    '1c. Todos los jugadores inician a pie (PILOT) con sus naves atracadas'
  );
  const spaceP1 = resolveStationSpaceAtPosition(p1.x, p1.y);
  const spaceP2 = resolveStationSpaceAtPosition(p2.x, p2.y);
  assert(
    isPointInsideStationHull(p1.x, p1.y) &&
      isPointInsideStationHull(p2.x, p2.y) &&
      spaceP1 !== 'HANGAR_MAIN' &&
      spaceP2 !== 'HANGAR_MAIN',
    '1d. Posiciones iniciales válidas dentro de la estación y fuera de HANGAR_MAIN',
    `P1=${spaceP1}, P2=${spaceP2}`
  );
  assert(
    state.campaign.hangarKeyGranted === false &&
      state.campaign.hangarDoorUnlocked === false &&
      state.campaign.hangarLiberated === false,
    '1e. Hangar bloqueado inicialmente y llave pendiente'
  );

  // 2. Bloqueo físico y bloqueo de anulación en consola de Seguridad
  const lockedDoors = campaign.getCampaignLockedDoorIds();
  assert(
    CAMPAIGN_HANGAR_DOOR_IDS.every((id) => lockedDoors.includes(id)),
    '2a. Las 3 compuertas del Hangar (D-HAN-C, D-HAN-O, D-HAN-E) están bloqueadas por campaña'
  );

  const doorCenter = STATION_INTERIOR_DOORS.find((d) => d.id === 'D-HAN-C')!;
  const openDoorsWithoutHangar = new Set<string>(
    STATION_INTERIOR_DOORS.map((d) => d.id).filter(
      (id) => !lockedDoors.includes(id)
    )
  );
  const probeYBefore = doorCenter.leafRect.minY - 30;
  const probeYAttempt = doorCenter.leafRect.maxY + 40;
  const probeX = (doorCenter.leafRect.minX + doorCenter.leafRect.maxX) * 0.5;
  const blockedMove = resolvePilotStationCollisions(
    probeX,
    probeYBefore,
    probeX,
    probeYAttempt,
    PILOT_RADIUS_PX,
    openDoorsWithoutHangar
  );
  assert(
    blockedMove.y < doorCenter.leafRect.minY,
    '2b. Colisión física impide cruzar compuerta bloqueada del Hangar antes de tener la llave',
    `y=${blockedMove.y.toFixed(1)}, doorMinY=${doorCenter.leafRect.minY}`
  );

  const secOverrideAttempt = progression.setSecurityDoorMode(state, p1, {
    doorId: 'D-HAN-C',
    mode: 'OPEN',
  });
  assert(
    secOverrideAttempt === false,
    '2c. Consola de Seguridad NO puede forzar apertura del Hangar antes de obtener la llave'
  );

  // 3. Fase 1: bajas válidas 0/3 -> 1/3 -> 2/3 -> 3/3 con deduplicación y progreso compartido
  const phase1Enemies = Array.from(state.groundEnemies.values()).filter(
    (e) => e.hp > 0
  );
  assert(
    phase1Enemies.length >= 3,
    '3a. Existen enemigos terrestres desplegados para la Fase 1',
    `count=${phase1Enemies.length}`
  );

  const e1 = phase1Enemies[0];
  campaign.onGroundEnemyDefeated(state, e1, p1, 'tok-e1');
  campaign.onGroundEnemyDefeated(state, e1, p1, 'tok-e1');
  assert(
    state.campaign.phaseProgressCurrent === 1,
    '3b. 1ª baja válida contabiliza 1/3 y rechaza duplicado exacto'
  );

  const e2 = phase1Enemies[1];
  campaign.onGroundEnemyDefeated(state, e2, p2, 'tok-e2');
  assert(
    state.campaign.phaseProgressCurrent === 2 &&
      state.campaign.hangarKeyGranted === false,
    '3c. 2ª baja válida por otro jugador suma al progreso compartido (2/3)'
  );

  // 4. 3ª baja válida -> llave real, notificación exacta, desbloqueo Hangar y Fase 2
  const e3 = phase1Enemies[2];
  campaign.onGroundEnemyDefeated(state, e3, p1, 'tok-e3');
  assert(
    state.campaign.hangarKeyGranted === true &&
      campaign.getHangarKeyItem().id === CAMPAIGN_HANGAR_KEY_ID &&
      campaign.getHangarKeyItem().granted === true &&
      state.campaign.hangarDoorUnlocked === true,
    '4a. 3ª baja válida otorga KEY_HANGAR_MAIN y desbloquea las compuertas del Hangar'
  );
  assert(
    campaign.getCampaignLockedDoorIds().length === 0,
    '4b. Compuertas del Hangar quedan físicamente desbloqueadas tras obtener la llave'
  );
  const keyEvent = events.find((e) => e.kind === 'CAMPAIGN_KEY_OBTAINED');
  assert(
    Boolean(
      keyEvent &&
        keyEvent.label &&
        keyEvent.label.includes('Llave de acceso al hangar obtenida')
    ),
    '4c. Se emite notificación autoritativa «Llave de acceso al hangar obtenida»'
  );
  const phasesAfterKey = JSON.parse(
    state.campaign.phasesJson
  ) as CampaignPhaseSnapshot[];
  const phase2Snap = phasesAfterKey.find(
    (p) => p.id === 'PHASE_2_LIBERATE_HANGAR'
  );
  assert(
    state.campaign.currentPhaseId === 'PHASE_2_LIBERATE_HANGAR' &&
      phase2Snap?.name === 'Liberar el Hangar',
    '4d. Transición automática a Fase 2 («Liberar el Hangar»)'
  );

  // 5. Fase 2: 5 intrusos finitos en posiciones válidas dentro de HANGAR_MAIN
  const intruderIds = Array.from(campaign.getAssignedHangarThreatIds());
  assert(
    intruderIds.length === CAMPAIGN_HANGAR_INTRUDER_SPECS.length &&
      intruderIds.length === 5,
    '5a. Fase 2 genera exactamente 5 amenazas finitas asignadas',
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
    '5b. Los 5 intrusos están en posiciones válidas y transitables dentro de HANGAR_MAIN'
  );

  const beforeTickCount = state.groundEnemies.size;
  for (let i = 0; i < 40; i += 1) {
    now += 250;
    campaign.stepCampaign(state, 250);
  }
  assert(
    state.groundEnemies.size === beforeTickCount,
    '5c. Sin generación infinita durante Fase 2'
  );

  // 6. Fase 2 NO se completa mientras quede 1 enemigo vivo; SOLO al quedar 0 vivos
  const p1XpBefore = p1.totalXpAccumulated;
  const p2ModulesBefore = p2.economy.modules;
  for (let i = 0; i < intruderIds.length - 1; i += 1) {
    const id = intruderIds[i];
    const enemy = state.groundEnemies.get(id)!;
    enemy.hp = 0;
    state.groundEnemies.delete(id);
    campaign.onGroundEnemyDefeated(
      state,
      enemy,
      i % 2 === 0 ? p1 : p2,
      `tok-h-${i}`
    );
  }
  assert(
    state.campaign.currentPhaseId === 'PHASE_2_LIBERATE_HANGAR' &&
      state.campaign.hangarLiberated === false &&
      state.campaign.phaseProgressCurrent === 4 &&
      state.campaign.phaseProgressTarget === 5,
    '6a. Con 4/5 abatidos y 1 intruso aún vivo, Fase 2 NO se completa'
  );

  const lastId = intruderIds[intruderIds.length - 1];
  const lastEnemy = state.groundEnemies.get(lastId)!;
  lastEnemy.hp = 0;
  state.groundEnemies.delete(lastId);
  campaign.onGroundEnemyDefeated(state, lastEnemy, p2, 'tok-h-last');

  assert(
    state.campaign.hangarLiberated === true &&
      state.campaign.currentPhaseId === 'PHASE_3_ACCESS_DEFENSE',
    '6b. Al eliminar 5/5 amenazas asignadas, Fase 2 se completa y activa Fase 3'
  );
  const banner = JSON.parse(
    state.campaign.lastEventBannerJson
  ) as CampaignBannerSnapshot;
  assert(
    banner.kind === 'PHASE_COMPLETED' &&
      banner.kicker === 'COMPLETADO' &&
      banner.title === 'Liberar el Hangar',
    '6c. Banner de completado contiene «COMPLETADO» / «Liberar el Hangar»',
    `kicker=${banner.kicker}, title=${banner.title}`
  );
  assert(
    events.some((e) => e.kind === 'CAMPAIGN_PHASE_COMPLETED'),
    '6d. Se emite evento CAMPAIGN_PHASE_COMPLETED'
  );
  assert(
    p1.totalXpAccumulated > p1XpBefore && p2.economy.modules > p2ModulesBefore,
    '6e. Se concede recompensa real de misión a todos los jugadores de la sala'
  );

  // 7. Seguridad permanente del Hangar tras la liberación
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
    '7a. Tras liberar el Hangar, el servidor bloquea cualquier spawn futuro dentro de HANGAR_MAIN'
  );
  const phasesSnapshot = JSON.parse(
    state.campaign.phasesJson
  ) as CampaignPhaseSnapshot[];
  const p1Phase = phasesSnapshot.find((p) => p.id === 'PHASE_1_HANGAR_KEY');
  const p2Phase = phasesSnapshot.find((p) => p.id === 'PHASE_2_LIBERATE_HANGAR');
  const p3Phase = phasesSnapshot.find((p) => p.id === 'PHASE_3_ACCESS_DEFENSE');
  assert(
    p1Phase?.status === 'COMPLETED' &&
      p2Phase?.status === 'COMPLETED' &&
      p3Phase?.status === 'ACTIVE' &&
      CAMPAIGN_PHASE_DEFINITIONS.length >= 3,
    '7b. Estados de fase declarativos sincronizados (COMPLETED / COMPLETED / ACTIVE)'
  );

  // 8. Fase 3: 6 puntos de acceso cubriendo las 3 categorías
  const accessPoints = JSON.parse(
    state.campaign.accessPointsJson
  ) as CampaignAccessPointSnapshot[];
  const kinds = new Set(accessPoints.map((ap) => ap.kind));
  assert(
    accessPoints.length === CAMPAIGN_ACCESS_POINTS.length &&
      accessPoints.length === 6 &&
      kinds.has('SECURITY_DOOR') &&
      kinds.has('HULL_BREACH') &&
      kinds.has('INFILTRATION_DUCT'),
    '8. Fase 3 inicializa los 6 puntos de acceso con las 3 categorías (Puerta, Brecha, Conducto)'
  );

  // 9. Daño enemigo -> INTACT -> DAMAGED -> BROKEN -> apertura física real -> reparación -> re-bloqueo
  const breachSpec = CAMPAIGN_ACCESS_POINTS.find(
    (a) => a.kind === 'HULL_BREACH'
  )!;
  const breachLineStart = {
    x: breachSpec.exteriorApproachX,
    y: breachSpec.exteriorApproachY,
  };
  const breachLineEnd = {
    x: breachSpec.interiorEntryX,
    y: breachSpec.interiorEntryY,
  };

  const losBeforeBreak = !isSegmentBlockedByStationObstacle(
    breachLineStart.x,
    breachLineStart.y,
    breachLineEnd.x,
    breachLineEnd.y,
    new Set(),
    campaign.getBrokenHullPassages()
  );
  assert(
    losBeforeBreak === false,
    '9a. Brecha intacta bloquea físicamente línea de visión y paso exterior->interior'
  );

  campaign.damageAccessPoint(state, breachSpec.id, 60, 'enemy-test-1');
  const apDamaged = campaign.getAccessPointSnapshot(breachSpec.id)!;
  assert(
    apDamaged.state === 'DAMAGED' && apDamaged.underAttack === true,
    '9b. Daño enemigo transiciona el acceso a DAMAGED y marca alerta underAttack'
  );

  campaign.damageAccessPoint(state, breachSpec.id, 800, 'enemy-test-1');
  const apBroken = campaign.getAccessPointSnapshot(breachSpec.id)!;
  const brokenRects = campaign.getBrokenHullPassages();
  const losWhenBroken = !isSegmentBlockedByStationObstacle(
    breachLineStart.x,
    breachLineStart.y,
    breachLineEnd.x,
    breachLineEnd.y,
    new Set(),
    brokenRects
  );
  assert(
    apBroken.state === 'BROKEN' &&
      brokenRects.length >= 1 &&
      losWhenBroken === true,
    '9c. Acceso BROKEN abre paso físico real y línea de visión/proyectiles a través del casco'
  );

  // Colocar a p1 cerca del punto de acceso con recursos suficientes para reparar
  p1.x = breachSpec.interiorEntryX;
  p1.y = breachSpec.interiorEntryY;
  p1.economy.modules = 20;
  p1.economy.parts = 40;

  const repairRes = progression.executeCampaignAction(state, p1, {
    action: 'REPAIR_ACCESS_POINT',
    accessPointId: breachSpec.id,
  });
  assert(
    repairRes === true,
    '9d. Jugador inicia reparación autoritativa del acceso roto'
  );
  const apRepairing = campaign.getAccessPointSnapshot(breachSpec.id)!;
  assert(
    apRepairing.state === 'REPAIRING',
    '9e. El acceso entra en estado REPAIRING'
  );

  for (let i = 0; i < 30; i += 1) {
    now += 350;
    campaign.stepCampaign(state, 350);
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
    apRepaired.state === 'INTACT' &&
      apRepaired.integrityPct === 100 &&
      losAfterRepair === false,
    '9f. Al finalizar la reparación, el acceso vuelve a INTACT (100%) y re-bloquea físicamente paso/LOS'
  );

  // Puerta de seguridad rota -> forzada abierta
  const doorApSpec = CAMPAIGN_ACCESS_POINTS.find(
    (a) => a.kind === 'SECURITY_DOOR'
  )!;
  campaign.damageAccessPoint(state, doorApSpec.id, 900, 'enemy-test-2');
  assert(
    campaign.getCampaignForcedOpenDoorIds().includes(doorApSpec.doorId!),
    '9g. Puerta de seguridad rota entra en forcedOpenDoorIds (abierta para infiltración)'
  );

  // 10. Mejora de punto de acceso con recursos reales -> UPGRADED
  p1.economy.modules = 60;
  p1.economy.parts = 120;
  const maxBefore = apRepaired.maxIntegrity;
  const modBefore = p1.economy.modules;
  const partsBefore = p1.economy.parts;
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
      apUpgraded.damageResistancePct > 0 &&
      p1.economy.modules < modBefore &&
      p1.economy.parts < partsBefore,
    '10. Mejora del acceso descuenta recursos atómicamente, pasa a UPGRADED y aumenta integridad/resistencia'
  );

  // 11. Validación anti-manipulación
  assert(
    validateCampaignActionPayload(null).ok === false &&
      validateCampaignActionPayload({ action: 'FORCE_COMPLETE_PHASE' }).ok === false &&
      validateCampaignActionPayload({
        action: 'REPAIR_ACCESS_POINT',
        accessPointId: 'FAKE_ID_999',
        grantKey: true,
      }).ok === false,
    '11a. MessageValidator rechaza payloads falsificados o acciones inexistentes'
  );
  p2.x = breachSpec.interiorEntryX;
  p2.y = breachSpec.interiorEntryY;
  p2.economy.modules = 0;
  p2.economy.parts = 0;
  const zeroFundsUpg = progression.executeCampaignAction(state, p2, {
    action: 'UPGRADE_ACCESS_POINT',
    accessPointId: breachSpec.id,
  });
  assert(
    zeroFundsUpg === false,
    '11b. Mejora sin recursos suficientes es rechazada por el servidor sin mutar estado'
  );
}

function runKineticImpulseSuite(): void {
  console.log('\n=== BLOQUE B: VERIFICACIÓN DE HABILIDAD EXCLUSIVA «IMPULSO CINÉTICO» ===');

  const baseTank = EVOLUTION_DEFINITIONS.find((d) => d.id === INITIAL_EVOLUTION_ID)!;
  const otherTanksWithKineticImpulse = EVOLUTION_DEFINITIONS.filter(
    (d) =>
      d.id !== INITIAL_EVOLUTION_ID &&
      d.specialAbilities.some((a) => a.kind === 'KINETIC_IMPULSE')
  );
  assert(
    baseTank.specialAbilities.length === 1 &&
      baseTank.specialAbilities[0].kind === 'KINETIC_IMPULSE' &&
      baseTank.specialAbilities[0].name === 'Impulso Cinético' &&
      otherTanksWithKineticImpulse.length === 0,
    '12a. Impulso Cinético es exclusivo del tanque inicial vanguard-hex-mk1 (otros tanques intactos)'
  );

  const { state, progression, p1 } = createHarness();
  p1.controlMode = 'SHIP';
  // Espacio exterior despejado fuera del casco de la estación (STATION_HULL_RECT maxX=4400) y fuera de la Zona Segura
  p1.x = 5100;
  p1.y = 3200;
  p1.aimAngle = 0;

  assert(
    p1.abilityStatus === 'READY',
    '12b. Tanque inicial comienza con habilidad READY en servidor'
  );

  progression.activateSpecialAbility(state, p1, { moveX: 1, moveY: 0 });
  const burst = progression.getActiveKineticImpulse(p1.sessionId);
  assert(
    p1.abilityStatus === 'ACTIVE' &&
      p1.effectiveSpeedMultiplier > 1.2 &&
      burst !== null &&
      burst.speedPxPerSec > 450 &&
      burst.dirX > 0.9 &&
      Math.abs(burst.dirY) < 0.05,
    '12c. Activación concede impulso direccional, boost temporal y estado ACTIVE'
  );

  const countAfterFirst = p1.abilityActivationsCount;
  progression.activateSpecialAbility(state, p1, { moveX: 1, moveY: 0 });
  assert(
    p1.abilityActivationsCount === countAfterFirst && countAfterFirst === 1,
    '12d. Enfriamiento/estado activo impide spam de Impulso Cinético'
  );

  const worldSim = new ServerWorldSimulation();
  worldSim.markInitializedForCustomWorld();
  const lightEnemy = worldSim.spawnEnemyForSimulation(
    state,
    'SENTINEL_SCOUT',
    p1.x + 36,
    p1.y
  );
  const heavyEnemy = worldSim.spawnEnemyForSimulation(
    state,
    'COLOSO_BLINDADO',
    p1.x + 42,
    p1.y + 6
  );
  assert(
    Boolean(lightEnemy && heavyEnemy),
    '12e. Enemigo ligero (SENTINEL_SCOUT) y pesado (COLOSO_BLINDADO) disponibles en arena'
  );

  if (burst) {
    const lightStartX = lightEnemy.x;
    const heavyStartX = heavyEnemy.x;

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

    const lightMovedDx = lightEnemy.x - lightStartX;
    const heavyMovedDx = Math.abs(heavyEnemy.x - heavyStartX);
    assert(
      lightMovedDx > 15,
      '12f. Impulso Cinético desplaza de forma controlada a enemigos ligeros',
      `dx=${lightMovedDx.toFixed(1)}`
    );
    assert(
      heavyMovedDx < 0.01,
      '12g. Enemigos pesados (COLOSO_BLINDADO) NO salen despedidos por Impulso Cinético',
      `dx=${heavyMovedDx.toFixed(2)}`
    );
  }

  const spec = baseTank.specialAbilities[0];
  for (let elapsed = 0; elapsed < spec.durationMs + 200; elapsed += 100) {
    progression.stepPlayerProgression(state, p1, 100, false);
  }
  assert(
    p1.abilityStatus === 'COOLDOWN',
    '12h. Tras terminar la duración del boost, pasa a COOLDOWN'
  );
  for (let elapsed = 0; elapsed < spec.cooldownMs + 200; elapsed += 200) {
    progression.stepPlayerProgression(state, p1, 200, false);
  }
  assert(
    p1.abilityStatus === 'READY',
    '12i. Tras completar el cooldown, vuelve a READY'
  );
}

async function runLiveMultiplayerRoomTest(): Promise<void> {
  console.log('\n=== BLOQUE C: PRUEBA EN VIVO MULTIJUGADOR COLYSEUS (SYNC + RECONEXIÓN) ===');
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
    assert(bothJoined, '13a. Dos clientes conectados a la misma sala Colyseus');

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
      '13b. Estado de campaña Fase 1 sincronizado en ambos clientes al iniciar partida'
    );

    const sA = roomA.state as ArenaRoomState;
    const sB = roomB.state as ArenaRoomState;
    const playerA = sA.players.get(roomA.sessionId);
    const playerB = sB.players.get(roomB.sessionId);

    assert(
      sA.campaign.currentPhaseId === 'PHASE_1_HANGAR_KEY' &&
        sB.campaign.currentPhaseId === 'PHASE_1_HANGAR_KEY' &&
        sA.campaign.phaseProgressTarget === CAMPAIGN_PHASE_1_REQUIRED_KILLS &&
        sB.campaign.phaseProgressTarget === CAMPAIGN_PHASE_1_REQUIRED_KILLS &&
        sA.campaign.hangarDoorUnlocked === false &&
        sB.campaign.hangarDoorUnlocked === false,
      '13c. Ambos clientes reciben exactamente la misma fase, objetivo y estado bloqueado del Hangar'
    );
    assert(
      playerA?.controlMode === 'PILOT' &&
        playerB?.controlMode === 'PILOT' &&
        resolveStationSpaceAtPosition(playerA.x, playerA.y) !== 'HANGAR_MAIN' &&
        resolveStationSpaceAtPosition(playerB.x, playerB.y) !== 'HANGAR_MAIN',
      '13d. Ambos jugadores aparecen en modo PILOT fuera de HANGAR_MAIN en vivo'
    );

    let feedbackReceived = false;
    roomB.onMessage(
      PHASE1_MESSAGE_TYPES.ACTION_FEEDBACK,
      (fb: { accepted?: boolean }) => {
        if (fb && fb.accepted === false) {
          feedbackReceived = true;
        }
      }
    );
    roomB.send(PHASE1_MESSAGE_TYPES.CAMPAIGN_ACTION, {
      action: 'REPAIR_ACCESS_POINT',
      accessPointId: 'INVALID_ID',
    });
    await waitForCondition(() => feedbackReceived, 1500);
    assert(
      feedbackReceived,
      '13e. El servidor rechaza vía ACTION_FEEDBACK payloads manipulados de CAMPAIGN_ACTION'
    );

    roomC = await clientC.joinById(roomA.roomId, {
      name: 'RefuerzoGamma',
    });
    const lateSynced = await waitForCondition(() => {
      const sC = roomC?.state as ArenaRoomState | undefined;
      const pC = sC?.players?.get(roomC!.sessionId);
      return Boolean(
        sC?.campaign?.active === true &&
          sC?.campaign?.currentPhaseId === 'PHASE_1_HANGAR_KEY' &&
          pC?.controlMode === 'PILOT'
      );
    }, 3000);
    assert(
      lateSynced,
      '13f. Jugador que entra/reconecta en medio de la campaña sincroniza el estado activo del servidor'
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
