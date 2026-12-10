/**
 * PRUEBAS AUTOMATIZADAS — ETAPA 4.4 DE GEOMETRIC ARENA (AEGIS-HEX):
 * LABORATORIO, COMUNICACIONES Y CENTRO DE OPERACIONES
 *
 * Verifica exhaustivamente los 15 puntos obligatorios:
 *  1. Interacción con la terminal del Laboratorio (LABORATORY_CONSOLE).
 *  2. Registro y análisis de muestras con recompensa única.
 *  3. Rechazo de análisis duplicado o sin requisitos.
 *  4. Inicio y finalización de investigaciones válidas (5 categorías).
 *  5. Rechazo de investigaciones sin recursos o sin requisitos previos.
 *  6. Interacción con la terminal de Comunicaciones (COMMUNICATIONS_CONSOLE).
 *  7. Escaneo con coste y tiempo de reutilización validados por el servidor.
 *  8. Filtrado correcto de amenazas según alcance legítimo de detección (CONFIRMED / UNKNOWN_SIGNAL / UNDETECTED).
 *  9. Publicación y deduplicación de alertas de estación.
 * 10. Envío de mensajes tácticos rápidos con límite de uso (cooldown).
 * 11. Interacción con la terminal del Centro de Operaciones (OPERATIONS_CONSOLE).
 * 12. Visualización del estado de las 9 instalaciones.
 * 13. Activación, progreso y finalización de misiones cooperativas e individuales.
 * 14. Protección contra reclamo duplicado de recompensas de misión.
 * 15. Respeto de permisos del anfitrión cuando corresponda y no regresión de Etapas 1, 2, 3, 4.1, 4.2 y 4.3.
 */

import {
  classifyThreatOnStationRadar,
  computeStationRadarDetectionRangePx,
  DEFAULT_AVAILABLE_LAB_SAMPLE_IDS,
  findAnomalySignalById,
  findCoopProjectById,
  findLabSampleById,
  findResearchNodeById,
  findStationMissionById,
  HANGAR_BAYS,
  PASSIVE_BAY_REPAIR_PERCENT_PER_SEC,
  STATION_ANOMALY_SIGNALS_CATALOG,
  STATION_COMMUNICATIONS_CONFIG,
  STATION_COOP_PROJECTS_CATALOG,
  STATION_HOST_DIRECTIVES_CATALOG,
  STATION_INTERIOR_DOORS,
  STATION_LAB_SAMPLES_CATALOG,
  STATION_MEDICAL_PODS,
  STATION_MISSIONS_CATALOG,
  STATION_RESEARCH_CATEGORIES,
  STATION_RESEARCH_NODES_CATALOG,
  STATION_ROOMS,
  STATION_SCAN_SECTORS_CATALOG,
  STATION_SECURITY_CAMERAS,
  STATION_TACTICAL_PINGS_CATALOG,
  STATION_TERMINAL_LIST,
  STATION_TERMINALS,
} from '../shared/config/SpaceStationConfig';
import { verifyStationEvacuationConnectivity } from '../shared/math/StationCollisionMath';
import {
  ArenaRoomState,
  EnemySchema,
  PlayerSchema,
} from '../server/schema/ArenaRoomState';
import { ServerPlayerProgression } from '../server/entities/ServerPlayerProgression';
import {
  validateCommunicationsActionPayload,
  validateLaboratoryActionPayload,
  validateOperationsActionPayload,
} from '../server/validation/MessageValidator';

function assert(condition: unknown, message: string): void {
  if (!condition) {
    throw new Error(`[STAGE 4.4 TEST FAILED] ${message}`);
  }
}

console.log('==================================================================');
console.log(' INICIANDO SUITE DE PRUEBAS — ETAPA 4.4 (AEGIS-HEX)');
console.log(' LABORATORIO · COMUNICACIONES · CENTRO DE OPERACIONES');
console.log('==================================================================');

// ----------------------------------------------------------------------------
// BLOQUE 1: CATÁLOGOS COMPARTIDOS Y TERMINALES DE LAS 9 INSTALACIONES
// ----------------------------------------------------------------------------
console.log('\n[1/7] Verificando catálogos compartidos y las 9 terminales de Aegis-Hex...');

assert(
  STATION_ROOMS.length === 9,
  `Deben existir exactamente 9 instalaciones en Aegis-Hex (encontradas: ${STATION_ROOMS.length})`
);
assert(
  STATION_TERMINAL_LIST.length === 9,
  `Deben existir exactamente 9 terminales interactivas para las 9 instalaciones (encontradas: ${STATION_TERMINAL_LIST.length})`
);
assert(
  STATION_TERMINALS.LABORATORY_CONSOLE.x === 3920 &&
    STATION_TERMINALS.LABORATORY_CONSOLE.y === 2500,
  'LABORATORY_CONSOLE debe ubicarse en (3920, 2500)'
);
assert(
  STATION_TERMINALS.COMMUNICATIONS_CONSOLE.x === 3200 &&
    STATION_TERMINALS.COMMUNICATIONS_CONSOLE.y === 2300,
  'COMMUNICATIONS_CONSOLE debe ubicarse en (3200, 2300)'
);
assert(
  STATION_TERMINALS.OPERATIONS_CONSOLE.x === 3200 &&
    STATION_TERMINALS.OPERATIONS_CONSOLE.y === 2840,
  'OPERATIONS_CONSOLE debe ubicarse en (3200, 2840)'
);
assert(
  STATION_LAB_SAMPLES_CATALOG.length === 10,
  'El catálogo de muestras del Laboratorio debe tener 10 muestras'
);
assert(
  STATION_RESEARCH_CATEGORIES.length === 5,
  'El Árbol de Investigación debe tener las 5 categorías requeridas'
);
assert(
  STATION_RESEARCH_NODES_CATALOG.length === 10,
  'El Árbol de Investigación debe tener 10 nodos (2 por categoría)'
);
assert(
  STATION_COOP_PROJECTS_CATALOG.length === 3,
  'El Laboratorio debe tener 3 proyectos cooperativos de sala'
);
assert(
  STATION_SCAN_SECTORS_CATALOG.length === 5,
  'Comunicaciones debe definir 5 sectores orbitales de escaneo'
);
assert(
  STATION_ANOMALY_SIGNALS_CATALOG.length === 3,
  'Comunicaciones debe definir 3 señales de anomalías enlazadas al Laboratorio'
);
assert(
  STATION_TACTICAL_PINGS_CATALOG.length === 7,
  'Comunicaciones debe definir 7 mensajes tácticos rápidos predefinidos'
);
assert(
  STATION_MISSIONS_CATALOG.length === 6,
  'El Centro de Operaciones debe definir 6 misiones (3 individuales + 3 cooperativas)'
);
assert(
  STATION_HOST_DIRECTIVES_CATALOG.length === 4,
  'El Centro de Operaciones debe definir 4 directivas estratégicas del anfitrión'
);

console.log('  ✓ 9 instalaciones, 9 terminales y todos los catálogos de la Etapa 4.4 verificados.');

// ----------------------------------------------------------------------------
// BLOQUE 2: VALIDADORES DE PROTOCOLO Y CLASIFICACIÓN HONESTA DEL RADAR
// ----------------------------------------------------------------------------
console.log('\n[2/7] Verificando validadores de protocolo y clasificación honesta de amenazas en radar...');

assert(
  validateLaboratoryActionPayload({
    action: 'ANALYZE_SAMPLE',
    sampleId: 'SMP-POLY-SQUARE',
  }).ok === true,
  'Debe aceptar payload válido ANALYZE_SAMPLE'
);
assert(
  validateLaboratoryActionPayload({
    action: 'ANALYZE_SAMPLE',
    sampleId: 'INVALID_SAMPLE_ID',
  }).ok === false,
  'Debe rechazar sampleId inexistente'
);
assert(
  validateCommunicationsActionPayload({
    action: 'SCAN_SECTOR',
    sectorId: 'SECTOR_NORTH',
  }).ok === true,
  'Debe aceptar payload válido SCAN_SECTOR'
);
assert(
  validateCommunicationsActionPayload({
    action: 'SEND_TACTICAL_PING',
    pingId: 'INVALID_PING',
  }).ok === false,
  'Debe rechazar pingId inválido'
);
assert(
  validateOperationsActionPayload({
    action: 'START_MISSION',
    missionId: 'MIS-IND-RECON-SCAN',
  }).ok === true,
  'Debe aceptar payload válido START_MISSION'
);
assert(
  validateOperationsActionPayload({
    action: 'SET_HOST_DIRECTIVE',
    directiveId: 'INVALID_DIRECTIVE',
  }).ok === false,
  'Debe rechazar directiveId inválido'
);

// Punto 8: Filtrado correcto de amenazas según alcance legítimo de detección
// En Comms Nivel 1 sin boost, el alcance confirmado es 1450 px y la banda incógnita exterior llega a 1450 + 750 = 2200 px
const rangeLvl1 = computeStationRadarDetectionRangePx(1, 0, null);
assert(
  rangeLvl1.confirmedRadiusPx === 1450 &&
    rangeLvl1.unknownOuterRadiusPx === 2200,
  `Alcance de radar en Comms Nv.1 debe ser 1450/2200 px (obtenido: ${rangeLvl1.confirmedRadiusPx}/${rangeLvl1.unknownOuterRadiusPx})`
);
assert(
  classifyThreatOnStationRadar(3200, 1800, 1, 0, null, []).status ===
    'CONFIRMED',
  'Una amenaza a 1400 px en Comms Nv.1 debe clasificarse como CONFIRMED'
);
assert(
  classifyThreatOnStationRadar(3200, 1300, 1, 0, null, []).status ===
    'UNKNOWN_SIGNAL',
  'Una amenaza a 1900 px en Comms Nv.1 debe clasificarse como UNKNOWN_SIGNAL'
);
assert(
  classifyThreatOnStationRadar(3200, 400, 1, 0, null, []).status ===
    'UNDETECTED',
  'Una amenaza a 2800 px en Comms Nv.1 debe clasificarse como UNDETECTED (oculta, sin omnisciencia)'
);
// En Comms Nivel 4 con boost activo (+750 px + 350 px en sector escaneado), la amenaza a 2800 px pasa a CONFIRMED
assert(
  classifyThreatOnStationRadar(3200, 400, 4, 8000, 'SECTOR_NORTH', []).status ===
    'CONFIRMED',
  'Al subir Comms a Nv.4 con escaneo activo del sector norte, la amenaza a 2800 px debe pasar a CONFIRMED'
);

console.log('  ✓ Validadores y clasificación de radar (CONFIRMED / UNKNOWN_SIGNAL / UNDETECTED) verificados.');

// ----------------------------------------------------------------------------
// PREPARACIÓN DE SALA AUTORITATIVA CON 2 JUGADORES (HOST Y GUEST)
// ----------------------------------------------------------------------------
const state = new ArenaRoomState();
state.stationLayoutActive = true;
state.hostSessionId = 'session-host';

const feedbackLog: {
  sessionId: string;
  accepted: boolean;
  message: string;
}[] = [];

const progression = new ServerPlayerProgression({
  onCombatEvent: () => {},
  onActionFeedback: (sessionId, payload) => {
    feedbackLog.push({
      sessionId,
      accepted: payload.accepted,
      message: payload.message,
    });
  },
});

const hostPlayer = new PlayerSchema();
hostPlayer.sessionId = 'session-host';
hostPlayer.name = 'CapitanAegis';
hostPlayer.isHost = true;
hostPlayer.connected = true;
hostPlayer.isDefeated = false;
hostPlayer.controlMode = 'PILOT';
hostPlayer.assignedBayIndex = 0;
hostPlayer.isShipDocked = true;
hostPlayer.x = STATION_TERMINALS.LABORATORY_CONSOLE.x;
hostPlayer.y = STATION_TERMINALS.LABORATORY_CONSOLE.y;
hostPlayer.economy.modules = 40;
hostPlayer.economy.parts = 180;
state.players.set(hostPlayer.sessionId, hostPlayer);
progression.registerPlayer(hostPlayer);

const guestPlayer = new PlayerSchema();
guestPlayer.sessionId = 'session-guest';
guestPlayer.name = 'PilotoVanguardia';
guestPlayer.isHost = false;
guestPlayer.connected = true;
guestPlayer.isDefeated = false;
guestPlayer.controlMode = 'PILOT';
guestPlayer.assignedBayIndex = 1;
guestPlayer.isShipDocked = true;
guestPlayer.x = STATION_TERMINALS.LABORATORY_CONSOLE.x;
guestPlayer.y = STATION_TERMINALS.LABORATORY_CONSOLE.y;
guestPlayer.economy.modules = 40;
guestPlayer.economy.parts = 180;
state.players.set(guestPlayer.sessionId, guestPlayer);
progression.registerPlayer(guestPlayer);

// Añadir una amenaza enemiga a 1500 px al norte del centro (3200, 1700)
const testEnemy = new EnemySchema();
testEnemy.id = 'enemy-scout-1';
testEnemy.archetypeId = 'SENTINEL_SCOUT';
testEnemy.x = 3200;
testEnemy.y = 1700;
state.enemies.set(testEnemy.id, testEnemy);

// ----------------------------------------------------------------------------
// BLOQUE 3: LABORATORIO (LABORATORY_CONSOLE) — PUNTOS 1, 2, 3, 4 Y 5
// ----------------------------------------------------------------------------
console.log('\n[3/7] Verificando Laboratorio (Muestras, Análisis Único, Árbol de Investigación y Proyectos Coop)...');

// 1. Validar que un piloto lejos de LABORATORY_CONSOLE o en modo SHIP es rechazado
hostPlayer.x = 2480;
hostPlayer.y = 2500; // En el Reactor, lejos del Laboratorio
const farLabAttempt = progression.executeLaboratoryAction(state, hostPlayer, {
  action: 'ANALYZE_SAMPLE',
  sampleId: 'SMP-POLY-SQUARE',
});
assert(
  farLabAttempt === false,
  'El servidor debe rechazar acciones de Laboratorio cuando el piloto no está cerca de LABORATORY_CONSOLE'
);

// Colocar al piloto junto a LABORATORY_CONSOLE (3920, 2500)
hostPlayer.x = STATION_TERMINALS.LABORATORY_CONSOLE.x;
hostPlayer.y = STATION_TERMINALS.LABORATORY_CONSOLE.y;

// 2. Registro y análisis de muestra disponible por defecto con recompensa única
const squareSample = findLabSampleById('SMP-POLY-SQUARE')!;
const partsBeforeAnalyze = hostPlayer.economy.parts;
const modulesBeforeAnalyze = hostPlayer.economy.modules;

const analyzeOk = progression.executeLaboratoryAction(state, hostPlayer, {
  action: 'ANALYZE_SAMPLE',
  sampleId: 'SMP-POLY-SQUARE',
});
assert(
  analyzeOk === true,
  'El análisis de SMP-POLY-SQUARE debe tener éxito cuando el piloto está junto a LABORATORY_CONSOLE'
);
assert(
  hostPlayer.economy.analyzedLabSamplesCsv.split(',').includes('SMP-POLY-SQUARE'),
  'SMP-POLY-SQUARE debe registrarse en analyzedLabSamplesCsv del jugador'
);
assert(
  hostPlayer.economy.parts ===
    partsBeforeAnalyze + squareSample.analysisReward.parts &&
    hostPlayer.economy.modules ===
      modulesBeforeAnalyze + squareSample.analysisReward.modules,
  'El servidor debe otorgar la recompensa única exacta de análisis de SMP-POLY-SQUARE'
);

// Verificar aislamiento por jugador: guestPlayer NO tiene SMP-POLY-SQUARE analizada
assert(
  !guestPlayer.economy.analyzedLabSamplesCsv
    .split(',')
    .includes('SMP-POLY-SQUARE'),
  'El análisis de muestras individuales debe mantenerse aislado por jugador'
);

// 3. Rechazo de análisis duplicado o sin recolectar la muestra primero
const partsAfterFirstAnalyze = hostPlayer.economy.parts;
const duplicateAnalyze = progression.executeLaboratoryAction(state, hostPlayer, {
  action: 'ANALYZE_SAMPLE',
  sampleId: 'SMP-POLY-SQUARE',
});
assert(
  duplicateAnalyze === false &&
    hostPlayer.economy.parts === partsAfterFirstAnalyze,
  'El servidor debe rechazar un segundo análisis de la misma muestra para impedir duplicación de recompensas'
);

const uncollectedAnalyze = progression.executeLaboratoryAction(
  state,
  hostPlayer,
  {
    action: 'ANALYZE_SAMPLE',
    sampleId: 'SMP-POLY-TRIANGLE',
  }
);
assert(
  uncollectedAnalyze === false,
  'El servidor debe rechazar analizar una muestra que aún no está disponible/recolectada'
);

// Síntesis de muestra en Laboratorio y posterior análisis único
const synthesizeOk = progression.executeLaboratoryAction(state, hostPlayer, {
  action: 'SYNTHESIZE_SAMPLE',
  sampleId: 'SMP-POLY-TRIANGLE',
});
assert(
  synthesizeOk === true &&
    hostPlayer.economy.availableLabSamplesCsv
      .split(',')
      .includes('SMP-POLY-TRIANGLE'),
  'SYNTHESIZE_SAMPLE debe desbloquear SMP-POLY-TRIANGLE como muestra disponible'
);

// 5. Rechazo de investigación sin requisitos previos (Tier 2 requiere Tier 1 + SMP-POLY-TRIANGLE analizada)
const prematureTier2 = progression.executeLaboratoryAction(state, hostPlayer, {
  action: 'START_RESEARCH',
  researchId: 'RES-SHIP-VECTOR-CAPACITOR',
});
assert(
  prematureTier2 === false,
  'El servidor debe rechazar iniciar RES-SHIP-VECTOR-CAPACITOR sin haber completado RES-SHIP-HULL-MATRIX ni analizado SMP-POLY-TRIANGLE'
);

// Rechazo de investigación sin recursos suficientes
const savedModules = hostPlayer.economy.modules;
hostPlayer.economy.modules = 0;
const noFundsResearch = progression.executeLaboratoryAction(state, hostPlayer, {
  action: 'START_RESEARCH',
  researchId: 'RES-SHIP-HULL-MATRIX',
});
assert(
  noFundsResearch === false,
  'El servidor debe rechazar iniciar investigación cuando el jugador no tiene recursos suficientes'
);
hostPlayer.economy.modules = savedModules;

// 4. Inicio, avance y finalización de una investigación válida
const startResOk = progression.executeLaboratoryAction(state, hostPlayer, {
  action: 'START_RESEARCH',
  researchId: 'RES-SHIP-HULL-MATRIX',
});
assert(
  startResOk === true &&
    hostPlayer.economy.activeResearchId === 'RES-SHIP-HULL-MATRIX',
  'START_RESEARCH debe activar RES-SHIP-HULL-MATRIX tras validar muestras y recursos'
);

// Avanzar mediante tick pasivo + dos impulsos en banco de Laboratorio (+50% cada uno)
progression.stepStationSystems(state, 1000);
assert(
  hostPlayer.economy.activeResearchProgressPct > 0,
  'stepStationSystems debe avanzar pasivamente la investigación activa'
);

progression.executeLaboratoryAction(state, hostPlayer, {
  action: 'ADVANCE_RESEARCH',
  researchId: 'RES-SHIP-HULL-MATRIX',
});
progression.executeLaboratoryAction(state, hostPlayer, {
  action: 'ADVANCE_RESEARCH',
  researchId: 'RES-SHIP-HULL-MATRIX',
});

assert(
  hostPlayer.economy.completedResearchIdsCsv
    .split(',')
    .includes('RES-SHIP-HULL-MATRIX') &&
    hostPlayer.economy.activeResearchId === '',
  'La investigación RES-SHIP-HULL-MATRIX debe completarse al llegar al 100% y registrarse en completedResearchIdsCsv'
);

// Proyecto cooperativo de sala compartido entre Host y Guest
const coopProj = findCoopProjectById('COOP-PROJ-SHIELD-HARMONICS')!;
for (let step = 0; step < coopProj.requiredSteps; step += 1) {
  const actor = step % 2 === 0 ? hostPlayer : guestPlayer;
  const contribOk = progression.executeLaboratoryAction(state, actor, {
    action: 'CONTRIBUTE_COOP_PROJECT',
    coopProjectId: 'COOP-PROJ-SHIELD-HARMONICS',
  });
  assert(
    contribOk === true,
    `Contribución cooperativa #${step + 1} a COOP-PROJ-SHIELD-HARMONICS debe ser aceptada`
  );
}

// Intentar contribuir una vez ya completado debe ser rechazado
const extraContrib = progression.executeLaboratoryAction(state, hostPlayer, {
  action: 'CONTRIBUTE_COOP_PROJECT',
  coopProjectId: 'COOP-PROJ-SHIELD-HARMONICS',
});
assert(
  extraContrib === false,
  'El servidor debe rechazar contribuciones adicionales a un proyecto cooperativo ya completado al 100%'
);
assert(
  state.stationSystems.labDiscoveryHistoryJson.includes(
    'COOP-PROJ-SHIELD-HARMONICS'
  ),
  'El historial de descubrimientos del Laboratorio debe registrar el proyecto cooperativo completado'
);

console.log('  ✓ Laboratorio (análisis único, síntesis, árbol de investigación, proyectos coop e historial) verificado.');

// ----------------------------------------------------------------------------
// BLOQUE 4: COMUNICACIONES (COMMUNICATIONS_CONSOLE) — PUNTOS 6, 7, 8, 9 Y 10
// ----------------------------------------------------------------------------
console.log('\n[4/7] Verificando Comunicaciones (Escaneo con cooldown, anomalías, alertas deduplicadas y pings tácticos)...');

// 6. Proximidad obligatoria a COMMUNICATIONS_CONSOLE
const farCommsAttempt = progression.executeCommunicationsAction(
  state,
  hostPlayer,
  {
    action: 'SCAN_SECTOR',
    sectorId: 'SECTOR_NORTH',
  }
);
assert(
  farCommsAttempt === false,
  'SCAN_SECTOR debe rechazarse si el piloto no está junto a COMMUNICATIONS_CONSOLE'
);

// Mover a hostPlayer a COMMUNICATIONS_CONSOLE (3200, 2300)
hostPlayer.x = STATION_TERMINALS.COMMUNICATIONS_CONSOLE.x;
hostPlayer.y = STATION_TERMINALS.COMMUNICATIONS_CONSOLE.y;

// 7. Escaneo de sector con coste y tiempo de reutilización validados por el servidor
const partsBeforeScan = hostPlayer.economy.parts;
const scanSectorOk = progression.executeCommunicationsAction(
  state,
  hostPlayer,
  {
    action: 'SCAN_SECTOR',
    sectorId: 'SECTOR_NORTH',
  }
);
assert(
  scanSectorOk === true &&
    state.stationSystems.lastScannedSectorId === 'SECTOR_NORTH' &&
    state.stationSystems.commsScanBoostRemainingMs > 0 &&
    state.stationSystems.commsSectorScanCooldownMs > 0 &&
    hostPlayer.economy.parts ===
      partsBeforeScan - STATION_COMMUNICATIONS_CONFIG.sectorScanCost.parts,
  'SCAN_SECTOR debe descontar recursos, activar el boost de radar y establecer cooldown en servidor'
);

// Intentar escanear inmediatamente durante el cooldown debe ser rechazado
const cooldownScanAttempt = progression.executeCommunicationsAction(
  state,
  hostPlayer,
  {
    action: 'SCAN_SECTOR',
    sectorId: 'SECTOR_SOUTH',
  }
);
assert(
  cooldownScanAttempt === false,
  'El servidor debe rechazar un nuevo SCAN_SECTOR mientras commsSectorScanCooldownMs > 0'
);

// Escaneo de anomalía y desbloqueo de muestra en el Laboratorio para toda la tripulación
const anomalySpec = findAnomalySignalById('ANOM-DEEP-ECHO')!;
const scanAnomalyOk = progression.executeCommunicationsAction(
  state,
  hostPlayer,
  {
    action: 'SCAN_ANOMALY',
    anomalyId: 'ANOM-DEEP-ECHO',
  }
);
assert(
  scanAnomalyOk === true &&
    state.stationSystems.decodedAnomalyIdsCsv
      .split(',')
      .includes('ANOM-DEEP-ECHO') &&
    hostPlayer.economy.availableLabSamplesCsv
      .split(',')
      .includes(anomalySpec.unlockedSampleId),
  'SCAN_ANOMALY debe decodificar la anomalía en la sala y transferir su muestra al catálogo del operador'
);

// 9. Publicación y deduplicación de alertas de estación
state.stationSystems.securityAlarmLevel = 'RED_ALERT';
progression.stepStationSystems(state, 500);
progression.stepStationSystems(state, 500);
progression.stepStationSystems(state, 500);

const parsedAlerts = JSON.parse(state.stationSystems.stationAlertsJson) as {
  id: string;
  dedupeKey: string;
}[];
const redAlertMatches = parsedAlerts.filter(
  (a) => a.dedupeKey === 'security-alarm:RED_ALERT'
);
assert(
  redAlertMatches.length === 1,
  `Las alertas de estación deben deduplicarse por clave (esperada 1 alerta security-alarm:RED_ALERT, encontradas: ${redAlertMatches.length})`
);
state.stationSystems.securityAlarmLevel = 'NORMAL';

// 10. Envío de mensajes tácticos rápidos con límite de uso (cooldown)
const firstPingOk = progression.executeCommunicationsAction(state, hostPlayer, {
  action: 'SEND_TACTICAL_PING',
  pingId: 'PING_RALLY_OPERATIONS',
});
assert(
  firstPingOk === true &&
    state.stationSystems.commsHistoryJson.includes('PING_RALLY_OPERATIONS'),
  'El primer mensaje táctico rápido debe enviarse y registrarse en commsHistoryJson'
);

const spamPingAttempt = progression.executeCommunicationsAction(
  state,
  hostPlayer,
  {
    action: 'SEND_TACTICAL_PING',
    pingId: 'PING_RALLY_HANGAR',
  }
);
assert(
  spamPingAttempt === false,
  'El servidor debe rechazar mensajes tácticos consecutivos dentro de la ventana de cooldown anti-spam'
);

console.log('  ✓ Comunicaciones (escaneo con coste/cooldown, anomalías, alertas deduplicadas y pings con anti-spam) verificado.');

// ----------------------------------------------------------------------------
// BLOQUE 5: CENTRO DE OPERACIONES (OPERATIONS_CONSOLE) — PUNTOS 11, 12, 13, 14 Y 15
// ----------------------------------------------------------------------------
console.log('\n[5/7] Verificando Centro de Operaciones (Misiones, anti-duplicación de recompensas y permisos de anfitrión)...');

// 11. Mover a hostPlayer y guestPlayer a OPERATIONS_CONSOLE (3200, 2840)
hostPlayer.x = STATION_TERMINALS.OPERATIONS_CONSOLE.x;
hostPlayer.y = STATION_TERMINALS.OPERATIONS_CONSOLE.y;
guestPlayer.x = STATION_TERMINALS.OPERATIONS_CONSOLE.x;
guestPlayer.y = STATION_TERMINALS.OPERATIONS_CONSOLE.y;

// 13 & 14. Activación, progreso, finalización y protección contra reclamo duplicado en misión individual
// Como hostPlayer ya realizó escaneos antes, activemos MIS-IND-TACTICAL-READINESS o avancemos MIS-IND-RECON-SCAN
const indivMission = findStationMissionById('MIS-IND-TACTICAL-READINESS')!;
const startIndivOk = progression.executeOperationsAction(state, hostPlayer, {
  action: 'START_MISSION',
  missionId: indivMission.id,
});
assert(
  startIndivOk === true &&
    hostPlayer.economy.activeIndividualMissionIdsCsv
      .split(',')
      .includes(indivMission.id),
  'START_MISSION debe activar la misión individual para el jugador'
);

for (let i = 0; i < indivMission.targetProgress; i += 1) {
  progression.executeOperationsAction(state, hostPlayer, {
    action: 'ADVANCE_MISSION_OBJECTIVE',
    missionId: indivMission.id,
  });
}

const partsBeforeClaim = hostPlayer.economy.parts;
const modulesBeforeClaim = hostPlayer.economy.modules;
const claimIndivOk = progression.executeOperationsAction(state, hostPlayer, {
  action: 'CLAIM_MISSION_REWARD',
  missionId: indivMission.id,
});
assert(
  claimIndivOk === true &&
    hostPlayer.economy.parts === partsBeforeClaim + indivMission.reward.parts &&
    hostPlayer.economy.modules ===
      modulesBeforeClaim + indivMission.reward.modules,
  'CLAIM_MISSION_REWARD debe entregar la recompensa exacta una vez completada la misión'
);

// Punto 14: Intentar reclamar por segunda vez la misma recompensa debe ser rechazado
const duplicateClaimAttempt = progression.executeOperationsAction(
  state,
  hostPlayer,
  {
    action: 'CLAIM_MISSION_REWARD',
    missionId: indivMission.id,
  }
);
assert(
  duplicateClaimAttempt === false &&
    hostPlayer.economy.parts === partsBeforeClaim + indivMission.reward.parts,
  'El servidor debe rechazar reclamos duplicados de recompensa de misión'
);

// 15. Respeto estricto de permisos del anfitrión (guestPlayer NO puede activar misiones ni directivas exclusivas del host)
const guestHostMissionAttempt = progression.executeOperationsAction(
  state,
  guestPlayer,
  {
    action: 'START_MISSION',
    missionId: 'MIS-COOP-HOST-AEGIS-PROTOCOL',
  }
);
assert(
  guestHostMissionAttempt === false,
  'Un jugador que no es anfitrión NO puede iniciar una operación estratégica que requiere autorización del host'
);

const guestDirectiveAttempt = progression.executeOperationsAction(
  state,
  guestPlayer,
  {
    action: 'SET_HOST_DIRECTIVE',
    directiveId: 'DIR_SCIENCE_PRIORITY',
  }
);
assert(
  guestDirectiveAttempt === false &&
    state.stationSystems.activeHostDirectiveId === 'DIR_STANDARD_READINESS',
  'Un jugador que no es anfitrión NO puede cambiar la directiva estratégica de la sala'
);

// El anfitrión SÍ puede cambiar la directiva y activar la operación estratégica
const hostDirectiveOk = progression.executeOperationsAction(state, hostPlayer, {
  action: 'SET_HOST_DIRECTIVE',
  directiveId: 'DIR_SCIENCE_PRIORITY',
});
assert(
  hostDirectiveOk === true &&
    state.stationSystems.activeHostDirectiveId === 'DIR_SCIENCE_PRIORITY',
  'El anfitrión debe poder cambiar la directiva estratégica activa de la sala'
);

const hostCoopStartOk = progression.executeOperationsAction(state, hostPlayer, {
  action: 'START_MISSION',
  missionId: 'MIS-COOP-HOST-AEGIS-PROTOCOL',
});
assert(
  hostCoopStartOk === true &&
    state.stationSystems.coopMissionsStateCsv.includes(
      'MIS-COOP-HOST-AEGIS-PROTOCOL:ACTIVE:'
    ),
  'El anfitrión debe poder iniciar la operación cooperativa MIS-COOP-HOST-AEGIS-PROTOCOL'
);

// Progreso cooperativo compartido entre Host y Guest y reclamo único por cada jugador
const hostCoopMission = findStationMissionById('MIS-COOP-HOST-AEGIS-PROTOCOL')!;
for (let step = 0; step < hostCoopMission.targetProgress; step += 1) {
  const actor = step % 2 === 0 ? guestPlayer : hostPlayer;
  const advOk = progression.executeOperationsAction(state, actor, {
    action: 'ADVANCE_MISSION_OBJECTIVE',
    missionId: 'MIS-COOP-HOST-AEGIS-PROTOCOL',
  });
  assert(advOk === true, `Avance cooperativo #${step + 1} debe ser aceptado`);
}

assert(
  state.stationSystems.coopMissionsStateCsv.includes(
    `MIS-COOP-HOST-AEGIS-PROTOCOL:COMPLETED:${hostCoopMission.targetProgress}`
  ),
  'La misión cooperativa debe marcarse COMPLETED al alcanzar targetProgress'
);

const hostClaimCoop = progression.executeOperationsAction(state, hostPlayer, {
  action: 'CLAIM_MISSION_REWARD',
  missionId: 'MIS-COOP-HOST-AEGIS-PROTOCOL',
});
const guestClaimCoop = progression.executeOperationsAction(state, guestPlayer, {
  action: 'CLAIM_MISSION_REWARD',
  missionId: 'MIS-COOP-HOST-AEGIS-PROTOCOL',
});
const guestSecondClaimCoop = progression.executeOperationsAction(
  state,
  guestPlayer,
  {
    action: 'CLAIM_MISSION_REWARD',
    missionId: 'MIS-COOP-HOST-AEGIS-PROTOCOL',
  }
);
assert(
  hostClaimCoop === true &&
    guestClaimCoop === true &&
    guestSecondClaimCoop === false,
  'Ambos tripulantes pueden reclamar su recompensa de la misión cooperativa completada una sola vez cada uno'
);

console.log('  ✓ Centro de Operaciones (misiones individuales/cooperativas, permisos de host y anti-duplicación) verificado.');

// ----------------------------------------------------------------------------
// BLOQUE 6: AUDITORÍA DE LÍMITE DE CAMPOS EN SCHEMAS DE COLYSEUS (< 63 CAMPOS)
// ----------------------------------------------------------------------------
console.log('\n[6/7] Verificando límites de campos en Schemas de Colyseus...');

const countSchemaFields = (instance: object): number =>
  Object.keys(instance).filter((k) => !k.startsWith('$') && !k.startsWith('_'))
    .length;

const playerFieldCount = countSchemaFields(hostPlayer);
const economyFieldCount = countSchemaFields(hostPlayer.economy);
const stationSystemsFieldCount = countSchemaFields(state.stationSystems);
const roomStateFieldCount = countSchemaFields(state);

assert(
  playerFieldCount <= 62 &&
    economyFieldCount <= 62 &&
    stationSystemsFieldCount <= 62 &&
    roomStateFieldCount <= 62,
  `Todos los Schemas de Colyseus deben mantenerse <= 62 campos (Player=${playerFieldCount}, Economy=${economyFieldCount}, StationSystems=${stationSystemsFieldCount}, RoomState=${roomStateFieldCount})`
);

console.log(
  `  ✓ Schemas dentro del límite de Colyseus: PlayerSchema=${playerFieldCount}, PlayerEconomySchema=${economyFieldCount}, StationSystemsSchema=${stationSystemsFieldCount}, ArenaRoomState=${roomStateFieldCount}.`
);

// ----------------------------------------------------------------------------
// BLOQUE 7: NO REGRESIÓN DE ETAPAS 1, 2, 3, 4.1, 4.2 Y 4.3
// ----------------------------------------------------------------------------
console.log('\n[7/7] Verificando no regresión de Etapas 1, 2, 3, 4.1, 4.2 y 4.3...');

assert(
  HANGAR_BAYS.length === 8 && PASSIVE_BAY_REPAIR_PERCENT_PER_SEC === 1.5,
  'Las 8 bahías B-1..B-8 y la reparación pasiva de +1.5%/s deben permanecer intactas'
);
assert(
  STATION_INTERIOR_DOORS.length === 30 &&
    STATION_SECURITY_CAMERAS.length === 6 &&
    STATION_MEDICAL_PODS.length === 4,
  'Las 30 puertas interiores, 6 cámaras de seguridad y 4 cápsulas médicas deben permanecer intactas'
);
const evacReport = verifyStationEvacuationConnectivity(new Set());
assert(
  evacReport.allRoomsCanEvacuateToHangar === true,
  'Todas las 9 instalaciones deben mantener ruta de evacuación abierta hacia el Hangar'
);

console.log('  ✓ No regresión confirmada en todas las instalaciones previas.');
console.log('\n==================================================================');
console.log(' TODAS LAS PRUEBAS DE LA ETAPA 4.4 SUPERADAS CON ÉXITO (15/15)');
console.log('==================================================================');
