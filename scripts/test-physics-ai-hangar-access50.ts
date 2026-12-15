/**
 * SUITE INTEGRAL END-TO-END:
 *  A. Física de bloques sólidos (Solo + Online, pilotos, naves, enemigos, proyectiles, anti-tunelización)
 *  B. IA y combate real de enemigos del Hangar y todas las clases terrestres (proyectiles reales, LOS, impacto, salud, muerte, cooldowns)
 *  C. Persistencia de limpieza del Hangar (`keyMissionCompleted`, `hangarCleared`, `hangarRespawnDisabled` tras reinicio/recarga)
 *  D. Accesos de la nave hasta Nivel 50 (exclusividad de entrada, escalado niveles 1/49/50, rechazo 50->51)
 *  E. Sincronización real multijugador con servidor Colyseus vivo y 2 clientes conectados
 */

import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import { Client } from '@colyseus/sdk';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import { createHttpApp } from '../server/http/createHttpApp';
import { ARENA_ROOM_NAME } from '../shared/protocol/GameProtocol';
import {
  getHangarBayByIndex,
  PILOT_RADIUS_PX,
  STATION_CENTER_X,
  STATION_CENTER_Y,
  STATION_INTERIOR_SOLID_BLOCKS,
  STATION_TARGET_WORLD_HEIGHT,
  STATION_TARGET_WORLD_WIDTH,
} from '../shared/config/SpaceStationConfig';
import {
  CAMPAIGN_ACCESS_MAX_LEVEL,
  CAMPAIGN_ACCESS_MIN_LEVEL,
  CAMPAIGN_ACCESS_POINTS,
  CAMPAIGN_HANGAR_INTRUDER_SPECS,
  computeAccessPointStatsForLevel,
  getCampaignExteriorShipSpawn,
  type CampaignAccessPointSnapshot,
} from '../shared/config/StationCampaignConfig';
import {
  isPointInsideStationHull,
  resolveCircleAgainstSolidCircle,
  resolvePilotStationCollisions,
  resolveShipStationCollisions,
  resolveSweptCircleAgainstSolidCircles,
} from '../shared/math/StationCollisionMath';
import {
  PHASE1_MESSAGE_TYPES,
  type OnlineCombatEventInput,
} from '../shared/protocol/GameProtocol';
import { distanceBetween } from '../shared/math/GeometryMath';
import {
  ArenaRoomState,
  PlayerSchema,
  PolygonSchema,
  setInitialProtectionRemainingMs,
} from '../server/schema/ArenaRoomState';
import { ServerPlayerProgression } from '../server/entities/ServerPlayerProgression';
import { ServerPlayerSimulation } from '../server/entities/ServerPlayerSimulation';
import { ServerWorldSimulation } from '../server/entities/ServerWorldSimulation';
import { isSegmentBlockedByStationObstacle } from '../server/entities/ServerPilotCombatSystem';
import { validateCampaignActionPayload } from '../server/validation/MessageValidator';
import { ArenaRoom } from '../server/rooms/ArenaRoom';
import { type AnyGroundEnemyClassId } from '../shared/config/StationInvasionConfig';
import { POLYGON_ARCHETYPES } from '../shared/config/PolygonConfig';
import { ENEMY_ARCHETYPES } from '../shared/config/EnemyConfig';

let passedCount = 0;
let failedCount = 0;
const failures: string[] = [];

function assert(condition: boolean, title: string, detail?: string): void {
  if (condition) {
    passedCount += 1;
    console.log(`  [PASS] ${title}${detail ? ` (${detail})` : ''}`);
  } else {
    failedCount += 1;
    const msg = `${title}${detail ? ` — ${detail}` : ''}`;
    failures.push(msg);
    console.error(`  [FAIL] ${msg}`);
  }
}

function createHarness(persistenceOptions?: {
  enabled: boolean;
  filePath?: string;
  profileKey?: string;
}) {
  const state = new ArenaRoomState();
  state.phase = 'IN_GAME';
  state.stationLayoutActive = true;
  state.worldWidth = STATION_TARGET_WORLD_WIDTH;
  state.worldHeight = STATION_TARGET_WORLD_HEIGHT;
  state.safeZoneCenterX = STATION_CENTER_X;
  state.safeZoneCenterY = STATION_CENTER_Y;

  const events: OnlineCombatEventInput[] = [];
  const feedback: Array<{ sessionId: string; accepted: boolean; message: string }> = [];

  const worldSim = new ServerWorldSimulation();
  const playerSim = new ServerPlayerSimulation();
  const progression = new ServerPlayerProgression({
    onActionFeedback: (sessionId, payload) => {
      feedback.push({
        sessionId,
        accepted: payload.accepted,
        message: payload.message,
      });
    },
    onCombatEvent: (ev) => {
      events.push(ev);
    },
  });
  progression.attachWorldSimulation(worldSim);

  if (persistenceOptions) {
    progression.campaignSystem.configurePersistence(persistenceOptions);
  }
  // Orden crítico: cargar persistencia de campaña ANTES de inicializar generadores enemigos
  progression.campaignSystem.initializeForStation(state);
  progression.groundEnemySystem.initializeStationGroundEnemies(state);
  progression.invasionSystem.initializeForStation(state);
  worldSim.initializeWorldOnce(state);

  const makePlayer = (sessionId: string, name: string, bayIndex: number): PlayerSchema => {
    const p = new PlayerSchema();
    p.sessionId = sessionId;
    p.name = name;
    p.connected = true;
    p.isHost = bayIndex === 0;
    p.joinedAtOrder = bayIndex;
    p.assignedBayIndex = bayIndex;
    p.controlMode = 'SHIP';
    p.isShipDocked = false;
    const sp = getCampaignExteriorShipSpawn(bayIndex);
    p.x = sp.x;
    p.y = sp.y;
    p.shipX = sp.x;
    p.shipY = sp.y;
    p.hullRotation = sp.initialAngle;
    p.aimAngle = sp.initialAngle;
    p.shipRotation = sp.initialAngle;
    p.currentHp = 140;
    p.maxHp = 140;
    p.shipCurrentHp = 140;
    p.shipMaxHp = 140;
    p.pilotCurrentHp = 120;
    p.pilotMaxHp = 120;
    p.economy.parts = 500;
    p.economy.modules = 500;
    state.players.set(sessionId, p);
    progression.registerPlayer(p);
    playerSim.registerPlayer(sessionId, sp.initialAngle);
    setInitialProtectionRemainingMs(state, sessionId, 0);
    return p;
  };

  const p1 = makePlayer('sess-p1', 'PilotoAlfa', 0);
  const p2 = makePlayer('sess-p2', 'PilotoBeta', 1);

  return { state, worldSim, playerSim, progression, p1, p2, events, feedback };
}

function suiteA_SolidBlockPhysics(): void {
  console.log('\n=== BLOQUE A: FÍSICA DE BLOQUES SÓLIDOS (SOLO + ONLINE) ===');

  // A1. Piloto colisiona contra bloque sólido interior sin atravesarlo ni pasar por encima (incluso a 900 px/s)
  const hangarBlock = STATION_INTERIOR_SOLID_BLOCKS.find((b) => b.id === 'BLK-HAN-COVER-SW')!;
  const blockCenterY = (hangarBlock.rect.minY + hangarBlock.rect.maxY) / 2;
  const startX = hangarBlock.rect.minX - 30;
  const fastTargetX = hangarBlock.rect.maxX + 120; // Intento de tunelización a gran velocidad
  const pilotRes = resolvePilotStationCollisions(
    startX,
    blockCenterY,
    fastTargetX,
    blockCenterY,
    PILOT_RADIUS_PX,
    new Set(),
    900,
    0
  );
  assert(
    pilotRes.collided === true &&
      pilotRes.x <= hangarBlock.rect.minX - PILOT_RADIUS_PX + 0.2 &&
      pilotRes.vx <= 0.01,
    'A1. Piloto colisionando a alta velocidad contra bloque sólido interior se detiene fuera sin tunelización y anula vx entrante',
    `x=${pilotRes.x.toFixed(2)}, minX-r=${(hangarBlock.rect.minX - PILOT_RADIUS_PX).toFixed(2)}, vx=${pilotRes.vx.toFixed(2)}`
  );

  // A2. Nave dentro del Hangar también queda bloqueada por bloques sólidos del Hangar
  const shipRadius = 26;
  const shipHangarRes = resolveShipStationCollisions(
    hangarBlock.rect.minX - 50,
    blockCenterY,
    hangarBlock.rect.maxX + 100,
    blockCenterY,
    shipRadius,
    600,
    0,
    { hangarShieldLocked: false }
  );
  assert(
    shipHangarRes.collided === true &&
      shipHangarRes.x <= hangarBlock.rect.minX - shipRadius + 0.2 &&
      shipHangarRes.vx <= 0.01,
    'A2. Nave en el Hangar no puede atravesar ni pasar sobre bloques sólidos interiores',
    `x=${shipHangarRes.x.toFixed(2)}, vx=${shipHangarRes.vx.toFixed(2)}`
  );

  // A3. Nave en Online contra polígono sólido (normal + Impulso Cinético) + daño de contacto con cooldown
  const { state, worldSim, playerSim, progression, p1 } = createHarness();
  state.polygons.clear();
  const poly = new PolygonSchema();
  poly.id = 'poly-solid-test';
  poly.polygonType = 'PENTAGON';
  poly.x = 3200;
  poly.y = 4800;
  poly.hp = 200;
  poly.maxHp = 200;
  state.polygons.set(poly.id, poly);
  const polyRadius = POLYGON_ARCHETYPES.PENTAGON.radius;

  p1.controlMode = 'SHIP';
  p1.x = 3100;
  p1.y = 4800;
  p1.shipX = p1.x;
  p1.shipY = p1.y;
  p1.vx = 0;
  p1.vy = 0;
  const hpBeforeContact = p1.currentHp;

  // Activar Impulso Cinético directamente hacia el polígono (velocidad > 550 px/s)
  progression.activateSpecialAbility(state, p1, { moveX: 1, moveY: 0 });
  const burst = progression.getActiveKineticImpulse(p1.sessionId);
  const solidPolys = [{ id: poly.id, x: poly.x, y: poly.y, radius: polyRadius }];
  for (let i = 0; i < 12; i += 1) {
    playerSim.stepPlayer(p1, 50, {
      worldWidth: state.worldWidth,
      worldHeight: state.worldHeight,
      stationLayoutActive: true,
      hangarShieldLocked: true,
      solidPolygons: solidPolys,
      kineticBurst: burst
        ? { dirX: burst.dirX, dirY: burst.dirY, speedPxPerSec: burst.speedPxPerSec }
        : null,
    });
  }
  const distAfterBurst = distanceBetween(p1.x, p1.y, poly.x, poly.y);
  assert(
    p1.x < poly.x && distAfterBurst >= 24 + polyRadius - 2,
    'A3. Nave con Impulso Cinético NO atraviesa ni pasa por encima de polígono sólido (anti-tunelización)',
    `p1.x=${p1.x.toFixed(1)}, poly.x=${poly.x}, dist=${distAfterBurst.toFixed(1)}`
  );

  // Verificar contacto físico + daño por contacto + control de cooldown en Online
  p1.x = poly.x - (24 + polyRadius - 6);
  p1.y = poly.y;
  p1.vx = 200;
  p1.vy = 0;
  worldSim.stepProjectilesAndCombat(state, progression, 50);
  const hpAfterFirstHit = p1.currentHp;
  const distAfterSep = distanceBetween(p1.x, p1.y, poly.x, poly.y);

  // Segundo tick inmediato dentro del cooldown: debe mantener separación física y NO volver a quitar HP
  p1.x = poly.x - (24 + polyRadius - 4);
  p1.vx = 180;
  worldSim.stepProjectilesAndCombat(state, progression, 50);
  const hpAfterCooldownTick = p1.currentHp;
  const distAfterCooldownSep = distanceBetween(p1.x, p1.y, poly.x, poly.y);

  assert(
    hpAfterFirstHit < hpBeforeContact &&
      hpAfterCooldownTick === hpAfterFirstHit &&
      distAfterSep >= 24 + polyRadius - 1 &&
      distAfterCooldownSep >= 24 + polyRadius - 1 &&
      p1.vx <= 0.1,
    'A4. Colisión nave-polígono en Online separa físicamente (incluso durante cooldown), anula velocidad entrante y conserva daño por contacto con cooldown',
    `hp=${hpBeforeContact}->${hpAfterFirstHit}->${hpAfterCooldownTick}, dist=${distAfterSep.toFixed(1)}/${distAfterCooldownSep.toFixed(1)}, vx=${p1.vx}`
  );

  // A5. Coherencia Solo: resolver rápido (750 px/s) con resolveSweptCircleAgainstSolidCircles y resolveCircleAgainstSolidCircle
  const soloSwept = resolveSweptCircleAgainstSolidCircles(
    100,
    100,
    260,
    100,
    24,
    750,
    0,
    [{ id: 'solo-poly', x: 180, y: 100, radius: 30 }]
  );
  const soloStatic = resolveCircleAgainstSolidCircle(165, 100, 24, 300, 40, 180, 100, 30, 0.2);
  assert(
    soloSwept.collided === true &&
      soloSwept.x <= 180 - 54 + 0.2 &&
      soloSwept.vx <= 0.01 &&
      soloStatic.collided === true &&
      soloStatic.vx <= 0.01 &&
      Math.abs(soloStatic.vy - 40) < 0.01,
    'A5. Física compartida Solo/Online impide atravesar bloques a alta velocidad y conserva deslizamiento tangencial',
    `sweptX=${soloSwept.x.toFixed(1)}, sweptVx=${soloSwept.vx.toFixed(2)}, slideVy=${soloStatic.vy.toFixed(1)}`
  );

  // A6. Enemigo espacial colisiona con polígono sólido en Online
  const enemyShip = worldSim.spawnEnemyForSimulation(state, 'SENTINEL_SCOUT', poly.x - 10, poly.y);
  worldSim.stepProjectilesAndCombat(state, progression, 50);
  const distEnemyPoly = distanceBetween(enemyShip.x, enemyShip.y, poly.x, poly.y);
  const expectedMinEnemyDist = ENEMY_ARCHETYPES.SENTINEL_SCOUT.radius + polyRadius;
  assert(
    distEnemyPoly >= expectedMinEnemyDist - 0.5,
    'A6. Enemigo espacial es repelido físicamente fuera de polígonos sólidos',
    `dist=${distEnemyPoly.toFixed(1)}, minExpected=${expectedMinEnemyDist}`
  );

  // A7. Proyectil bloqueado por bloque sólido interior (LOS y trayectoria)
  const blockedAcrossBlock = isSegmentBlockedByStationObstacle(
    hangarBlock.rect.minX - 40,
    blockCenterY,
    hangarBlock.rect.maxX + 40,
    blockCenterY,
    new Set()
  );
  assert(
    blockedAcrossBlock === true,
    'A7. Segmento de visión/proyectil a través de bloque sólido interior queda bloqueado'
  );
}

function suiteB_GroundEnemyAIAndProjectiles(): void {
  console.log('\n=== BLOQUE B: IA Y COMBATE REAL DE ENEMIGOS DEL HANGAR Y TODAS LAS CLASES ===');

  const classesToAudit: Array<{
    classId: AnyGroundEnemyClassId;
    expectProjectile: boolean;
    distancePx: number;
  }> = [
    { classId: 'ASSAULTER', expectProjectile: false, distancePx: 50 },
    { classId: 'RIFLEMAN', expectProjectile: true, distancePx: 185 },
    { classId: 'SHOTGUNNER', expectProjectile: true, distancePx: 145 },
    { classId: 'HEAVY', expectProjectile: false, distancePx: 62 },
    { classId: 'SNIPER', expectProjectile: true, distancePx: 240 },
    { classId: 'SUPPORT_ENGINEER', expectProjectile: true, distancePx: 180 },
    { classId: 'SABOTEUR', expectProjectile: true, distancePx: 150 },
    { classId: 'DEMOLITION', expectProjectile: false, distancePx: 58 },
  ];

  // Zona limpia dentro de HANGAR_MAIN (sin bloques sólidos entre X=3020 y X=3380 en Y=3910)
  for (const spec of classesToAudit) {
    const { state, worldSim, progression, p1, events } = createHarness();
    // Limpiar enemigos base para aislar la clase auditada
    state.groundEnemies.clear();
    (progression.groundEnemySystem.getEnemyRuntimes() as Map<string, unknown>).clear();
    progression.groundEnemySystem.setCampaignHangarCombatActive(true);

    // Colocar piloto a pie dentro del Hangar (sin protección inicial)
    p1.controlMode = 'PILOT';
    p1.isShipDocked = true;
    p1.x = 3060;
    p1.y = 3910;
    p1.pilotCurrentHp = 120;
    p1.pilotMaxHp = 120;
    p1.currentHp = 120;
    p1.maxHp = 120;
    p1.economy.pilotIncapacitated = false;
    p1.economy.pilotIsBlocking = false;
    p1.economy.pilotDodgeRemainingMs = 0;

    const enemyX = 3060 + spec.distancePx;
    const enemyY = 3910;
    if (spec.classId === 'SABOTEUR' || spec.classId === 'DEMOLITION') {
      // Para clases de invasión (SABOTEUR/DEMOLITION), auditar en Avenida Central libre
      p1.x = 3060;
      p1.y = 3450;
      const e2 = progression.groundEnemySystem.spawnInvasionGroundEnemy(state, {
        id: `audit-ave-${spec.classId}`,
        invasionId: 'inv-audit',
        classId: spec.classId,
        name: `Audit ${spec.classId}`,
        spawnX: 3060 + spec.distancePx,
        spawnY: 3450,
        entryAngleRad: Math.PI,
        patrolWaypoints: [{ x: 3060 + spec.distancePx, y: 3450 }],
        hpMultiplier: 1,
        damageMultiplier: 1,
        deploymentRole: 'SPECIAL_FLANKER',
      });
      if (e2) {
        const rt = progression.groundEnemySystem.getEnemyRuntimes().get(e2.id);
        if (rt) {
          rt.infiltrationPhase = 'INTERIOR_ADVANCE';
        }
      }
    } else {
      progression.groundEnemySystem.spawnCampaignGroundEnemy(state, {
        id: `audit-${spec.classId}`,
        classId: spec.classId,
        name: `Audit ${spec.classId}`,
        spawnX: enemyX,
        spawnY: enemyY,
        facingAngleRad: Math.PI,
        allowInsideHangar: true,
      });
    }

    const activeEnemy = Array.from(state.groundEnemies.values())[0];
    assert(Boolean(activeEnemy), `B-spawn.${spec.classId}: unidad creada correctamente`);
    if (!activeEnemy) continue;

    let observedProjectileInState = false;
    let observedProjectileMoved = false;
    const seenProjCoords = new Map<string, { x: number; y: number }>();
    let pilotDamaged = false;
    let barrierDeployed = false;

    const initialPilotHp = p1.pilotCurrentHp;

    for (let tick = 0; tick < 95; tick += 1) {
      progression.groundEnemySystem.stepGroundEnemies(
        state,
        progression.pilotCombatSystem,
        50,
        new Set()
      );
      // Ejecutar TAMBIÉN ServerWorldSimulation.stepProjectilesAndCombat (antes borraba GROUND_ENEMY!)
      worldSim.stepProjectilesAndCombat(state, progression, 50);

      state.projectiles.forEach((proj, pid) => {
        if (proj.faction === 'GROUND_ENEMY') {
          observedProjectileInState = true;
          const prev = seenProjCoords.get(pid);
          if (prev && distanceBetween(prev.x, prev.y, proj.x, proj.y) > 2) {
            observedProjectileMoved = true;
          }
          seenProjCoords.set(pid, { x: proj.x, y: proj.y });
        }
      });

      if (p1.pilotCurrentHp < initialPilotHp) {
        pilotDamaged = true;
      }
      if (progression.groundEnemySystem.getBarriers().size > 0) {
        barrierDeployed = true;
      }
      if (
        pilotDamaged &&
        (!spec.expectProjectile || (observedProjectileInState && observedProjectileMoved)) &&
        (spec.classId !== 'SUPPORT_ENGINEER' || barrierDeployed)
      ) {
        break;
      }
    }

    if (spec.expectProjectile) {
      assert(
        observedProjectileInState && observedProjectileMoved && pilotDamaged,
        `B.${spec.classId}: crea proyectil GROUND_ENEMY real, viaja tras stepProjectilesAndCombat e impacta/daña al piloto`,
        `projCreated=${observedProjectileInState}, moved=${observedProjectileMoved}, hp=${initialPilotHp}->${p1.pilotCurrentHp}`
      );
    } else {
      assert(
        pilotDamaged,
        `B.${spec.classId}: ejecuta ataque cuerpo a cuerpo/especial real y daña al piloto`,
        `hp=${initialPilotHp}->${p1.pilotCurrentHp}`
      );
    }

    if (spec.classId === 'SUPPORT_ENGINEER') {
      const barrierRects = progression.groundEnemySystem.getActiveBarrierSolidRects();
      assert(
        barrierDeployed && barrierRects.length > 0,
        'B.SUPPORT_ENGINEER: despliega barrera energética real dentro del Hangar con colisión sólida',
        `barriers=${barrierRects.length}`
      );
    }

    // Verificar daño real, salud (y escudo táctico si está activo) y muerte del enemigo
    const hpBefore = activeEnemy.hp;
    const shieldBefore = activeEnemy.shieldHp;
    progression.groundEnemySystem.applyDamageToGroundEnemy(
      state,
      activeEnemy.id,
      25,
      p1.sessionId,
      0,
      0,
      0,
      'TEST_RIFLE',
      new Set()
    );
    const hpAfterHit = activeEnemy.hp;
    const shieldAfterHit = activeEnemy.shieldHp;
    progression.groundEnemySystem.applyDamageToGroundEnemy(
      state,
      activeEnemy.id,
      9999,
      p1.sessionId,
      0,
      0,
      0,
      'TEST_RIFLE',
      new Set()
    );
    assert(
      hpAfterHit + shieldAfterHit < hpBefore + shieldBefore &&
        activeEnemy.hp === 0 &&
        activeEnemy.animState === 'DEATH',
      `B-death.${spec.classId}: recibe daño real y muere correctamente`,
      `hp=${hpBefore}->${hpAfterHit}->${activeEnemy.hp}, shield=${shieldBefore}->${shieldAfterHit}, anim=${activeEnemy.animState}, events=${events.length}`
    );
  }

  // B-cover: Proyectil enemigo disparado hacia piloto cubierto detrás de BLK-HAN-COVER-SW NO atraviesa el bloque
  const coverHarness = createHarness();
  coverHarness.state.groundEnemies.clear();
  (coverHarness.progression.groundEnemySystem.getEnemyRuntimes() as Map<string, unknown>).clear();
  coverHarness.progression.groundEnemySystem.setCampaignHangarCombatActive(true);
  const coverBlock = STATION_INTERIOR_SOLID_BLOCKS.find((b) => b.id === 'BLK-HAN-COVER-SW')!;
  const midY = (coverBlock.rect.minY + coverBlock.rect.maxY) / 2;
  coverHarness.p1.controlMode = 'PILOT';
  coverHarness.p1.isShipDocked = true;
  coverHarness.p1.x = coverBlock.rect.minX - 55;
  coverHarness.p1.y = midY;
  coverHarness.p1.pilotCurrentHp = 120;
  coverHarness.p1.currentHp = 120;
  coverHarness.progression.groundEnemySystem.spawnCampaignGroundEnemy(coverHarness.state, {
    id: 'cover-test-rifleman',
    classId: 'RIFLEMAN',
    name: 'Tirador Bloqueado',
    spawnX: coverBlock.rect.maxX + 65,
    spawnY: midY,
    facingAngleRad: Math.PI,
    allowInsideHangar: true,
  });
  for (let i = 0; i < 40; i += 1) {
    coverHarness.progression.groundEnemySystem.stepGroundEnemies(
      coverHarness.state,
      coverHarness.progression.pilotCombatSystem,
      50,
      new Set()
    );
    coverHarness.worldSim.stepProjectilesAndCombat(
      coverHarness.state,
      coverHarness.progression,
      50
    );
  }
  assert(
    coverHarness.p1.pilotCurrentHp === 120,
    'B-cover: bloque sólido interior bloquea línea de visión y disparos enemigos contra piloto cubierto',
    `pilotHp=${coverHarness.p1.pilotCurrentHp}`
  );
}

function suiteC_HangarClearancePersistence(): void {
  console.log('\n=== BLOQUE C: PERSISTENCIA DE LIMPIEZA DEL HANGAR ===');

  const tmpPath = path.join(
    os.tmpdir(),
    `aegis-campaign-persist-${process.pid}-${Date.now()}.json`
  );
  try {
    // 1. Sesión #1: completar 3 bajas espaciales -> keyMissionCompleted=true; luego 5 bajas del Hangar -> hangarCleared=true & hangarRespawnDisabled=true
    const h1 = createHarness({
      enabled: true,
      filePath: tmpPath,
      profileKey: 'e2e-profile',
    });
    h1.progression.campaignSystem.startCampaignForStation(h1.state);

    assert(
      h1.state.campaign.keyMissionCompleted === false &&
        h1.state.campaign.hangarCleared === false &&
        h1.state.campaign.hangarRespawnDisabled === false,
      'C1. Inicio limpio: keyMissionCompleted=false, hangarCleared=false, hangarRespawnDisabled=false'
    );

    // Completar Fase 1 (3 bajas espaciales válidas)
    const phase1Ids = Array.from(h1.progression.campaignSystem.getPhase1SpaceEnemyIds());
    for (const eid of phase1Ids) {
      h1.worldSim.damageEnemyForSimulation(h1.state, eid, 9999, h1.p1, h1.progression);
    }
    assert(
      h1.state.campaign.keyMissionCompleted === true &&
        h1.state.campaign.hangarCleared === false &&
        h1.state.campaign.hangarRespawnDisabled === false &&
        h1.progression.campaignSystem.getAssignedHangarThreatIds().size === 5,
      'C2. Tras 3 bajas válidas: keyMissionCompleted=true, hangarCleared=false, hangarRespawnDisabled=false, 5 intrusos en Hangar'
    );

    // Eliminar los 5 invasores del Hangar
    const threatIds = Array.from(h1.progression.campaignSystem.getAssignedHangarThreatIds());
    for (const tid of threatIds) {
      const e = h1.state.groundEnemies.get(tid)!;
      h1.progression.groundEnemySystem.applyDamageToGroundEnemy(
        h1.state,
        e.id,
        9999,
        h1.p1.sessionId,
        0,
        0,
        0,
        'TEST_CLEAN',
        new Set()
      );
    }
    h1.progression.campaignSystem.stepCampaign(h1.state, 200);

    assert(
      h1.state.campaign.keyMissionCompleted === true &&
        h1.state.campaign.hangarCleared === true &&
        h1.state.campaign.hangarRespawnDisabled === true &&
        fs.existsSync(tmpPath),
      'C3. Tras limpiar los 5 invasores: ambos flags verdaderos activan permanentemente hangarRespawnDisabled y persisten en disco'
    );

    // Simular cambio de zona (salir del Hangar y volver) + muerte/respawn del jugador
    h1.p1.controlMode = 'PILOT';
    h1.p1.x = 3200;
    h1.p1.y = 3500; // Avenida Central
    h1.progression.campaignSystem.stepCampaign(h1.state, 200);
    h1.p1.x = 3200;
    h1.p1.y = 3920; // Regreso al Hangar
    h1.progression.campaignSystem.stepCampaign(h1.state, 200);

    const aliveHangarAfterZoneChange = Array.from(h1.state.groundEnemies.values()).filter(
      (e) => e.hp > 0 && e.y >= 3750 && e.y <= 4276 && e.x >= 2220 && e.x <= 4180
    ).length;
    assert(
      aliveHangarAfterZoneChange === 0,
      'C4. Cambiar de zona y regresar al Hangar NO reaparece enemigos'
    );

    // 2. Sesión #2 (REINICIO COMPLETO DEL SERVIDOR cargando el mismo archivo persistente)
    const h2 = createHarness({
      enabled: true,
      filePath: tmpPath,
      profileKey: 'e2e-profile',
    });
    assert(
      h2.state.campaign.keyMissionCompleted === true &&
        h2.state.campaign.hangarCleared === true &&
        h2.state.campaign.hangarRespawnDisabled === true &&
        h2.progression.groundEnemySystem.isHangarRespawnDisabled() === true,
      'C5. Tras reinicio de servidor, estado persistente se carga ANTES de generadores y bloquea respawn del Hangar'
    );

    // Iniciar partida tras reinicio y simular 60 ticks
    h2.progression.campaignSystem.startCampaignForStation(h2.state);
    for (let i = 0; i < 60; i += 1) {
      h2.progression.groundEnemySystem.stepGroundEnemies(
        h2.state,
        h2.progression.pilotCombatSystem,
        100,
        new Set()
      );
      h2.progression.campaignSystem.stepCampaign(h2.state, 100);
    }

    // Intentar forzar spawn ilegal dentro del Hangar tras reinicio
    const forcedSpawnAfterRestart = h2.progression.groundEnemySystem.spawnCampaignGroundEnemy(
      h2.state,
      {
        id: 'illegal-after-restart',
        classId: 'RIFLEMAN',
        name: 'Intruso Post-Reinicio',
        spawnX: 3200,
        spawnY: 3920,
        allowInsideHangar: true,
      }
    );
    const aliveHangarAfterRestart = Array.from(h2.state.groundEnemies.values()).filter(
      (e) => e.hp > 0 && e.y >= 3750 && e.y <= 4276 && e.x >= 2220 && e.x <= 4180
    ).length;

    assert(
      forcedSpawnAfterRestart === null &&
        aliveHangarAfterRestart === 0 &&
        h2.state.campaign.currentPhaseId === 'PHASE_3_ACCESS_DEFENSE',
      'C6. Tras reinicio + 60 ticks de simulación, 0 enemigos generados en Hangar y spawn forzado rechazado'
    );

    // 3. Cliente NO puede reactivar respawn mediante payloads manipulados
    const tamper1 = validateCampaignActionPayload({
      action: 'ENABLE_HANGAR_RESPAWN',
    });
    const tamper2 = validateCampaignActionPayload({
      action: 'RESET_HANGAR_CLEARANCE',
      hangarRespawnDisabled: false,
    });
    assert(
      tamper1.ok === false &&
        tamper2.ok === false &&
        h2.progression.campaignSystem.isHangarRespawnDisabled() === true,
      'C7. El servidor rechaza cualquier intento del cliente de reactivar el respawn del Hangar'
    );
  } finally {
    if (fs.existsSync(tmpPath)) {
      fs.unlinkSync(tmpPath);
    }
  }
}

function suiteD_ShipAccessesUpToLevel50(): void {
  console.log('\n=== BLOQUE D: ACCESOS DE LA NAVE HASTA NIVEL 50 Y EXCLUSIVIDAD DE ENTRADA ===');

  const tmpPath = path.join(
    os.tmpdir(),
    `aegis-access50-persist-${process.pid}-${Date.now()}.json`
  );

  try {
    const h = createHarness({
      enabled: true,
      filePath: tmpPath,
      profileKey: 'access50',
    });
    const { state, progression, worldSim, p1 } = h;
    progression.campaignSystem.startCampaignForStation(state);

    // Avanzar legítimamente a Fase 3 (3 bajas espaciales + 5 bajas Hangar)
    for (const eid of Array.from(progression.campaignSystem.getPhase1SpaceEnemyIds())) {
      worldSim.damageEnemyForSimulation(state, eid, 9999, p1, progression);
    }
    for (const tid of Array.from(progression.campaignSystem.getAssignedHangarThreatIds())) {
      const e = state.groundEnemies.get(tid)!;
      progression.groundEnemySystem.applyDamageToGroundEnemy(
        state,
        e.id,
        9999,
        p1.sessionId,
        0,
        0,
        0,
        'TEST',
        new Set()
      );
    }
    progression.campaignSystem.stepCampaign(state, 200);

    const breachSpec = CAMPAIGN_ACCESS_POINTS.find((a) => a.id === 'AP-BREACH-NW')!;
    const initialSnap = progression.campaignSystem.getAccessPointSnapshot(breachSpec.id)!;

    assert(
      initialSnap.level === CAMPAIGN_ACCESS_MIN_LEVEL &&
        initialSnap.maxLevel === CAMPAIGN_ACCESS_MAX_LEVEL &&
        initialSnap.hp === initialSnap.maxHp &&
        initialSnap.isLocked === true &&
        initialSnap.allowsEnemyEntry === false &&
        Boolean(initialSnap.entryGeometry),
      'D1. Acceso registrado inicia en Nv.1/50, sellado (isLocked=true, allowsEnemyEntry=false) con geometría real',
      `lvl=${initialSnap.level}/${initialSnap.maxLevel}, hp=${initialSnap.hp}/${initialSnap.maxHp}`
    );

    // D2. Enemigo intentando entrar por zona NO autorizada del casco exterior (X=2000, Y=2600) -> bloqueado físicamente
    const unauthorizedCross = resolvePilotStationCollisions(
      1950,
      2600,
      2120,
      2600,
      16,
      new Set(),
      240,
      0,
      progression.campaignSystem.getBrokenHullPassages()
    );
    assert(
      unauthorizedCross.collided === true &&
        !isPointInsideStationHull(unauthorizedCross.x, unauthorizedCross.y),
      'D2. Enemigo intentando entrar por casco sólido sin acceso autorizado queda físicamente bloqueado fuera',
      `x=${unauthorizedCross.x.toFixed(1)}`
    );

    // D3. Enemigo intentando entrar por acceso autorizado SELLADO (AP-BREACH-NW intacto) -> bloqueado físicamente
    const lockedAccessCross = resolvePilotStationCollisions(
      breachSpec.exteriorApproachX,
      breachSpec.exteriorApproachY,
      breachSpec.interiorEntryX,
      breachSpec.interiorEntryY,
      16,
      new Set(),
      240,
      0,
      progression.campaignSystem.getBrokenHullPassages()
    );
    assert(
      lockedAccessCross.collided === true &&
        !isPointInsideStationHull(lockedAccessCross.x, lockedAccessCross.y),
      'D3. Enemigo intentando cruzar un acceso autorizado SELLADO queda físicamente bloqueado fuera',
      `x=${lockedAccessCross.x.toFixed(1)}`
    );

    // D4. Romper acceso autorizado -> allowsEnemyEntry=true -> enemigo cruza limpiamente al interior
    progression.campaignSystem.damageAccessPoint(state, breachSpec.id, 9999, 'enemy-breach');
    const brokenSnap = progression.campaignSystem.getAccessPointSnapshot(breachSpec.id)!;
    const openAccessCross = resolvePilotStationCollisions(
      breachSpec.exteriorApproachX,
      breachSpec.exteriorApproachY,
      breachSpec.interiorEntryX,
      breachSpec.interiorEntryY,
      16,
      new Set(),
      240,
      0,
      progression.campaignSystem.getBrokenHullPassages()
    );
    assert(
      brokenSnap.state === 'BROKEN' &&
        brokenSnap.allowsEnemyEntry === true &&
        brokenSnap.isLocked === false &&
        isPointInsideStationHull(openAccessCross.x, openAccessCross.y),
      'D4. Al romperse el acceso autorizado, allowsEnemyEntry=true y enemigos cruzan físicamente hacia el interior',
      `x=${openAccessCross.x.toFixed(1)}, inside=${isPointInsideStationHull(openAccessCross.x, openAccessCross.y)}`
    );

    // D5. Reparar acceso -> vuelve a sellarse y bloquear entrada
    p1.controlMode = 'PILOT';
    p1.x = breachSpec.interiorEntryX;
    p1.y = breachSpec.interiorEntryY;
    p1.economy.parts = 500000;
    p1.economy.modules = 500000;

    const repairOk = progression.executeCampaignAction(state, p1, {
      action: 'REPAIR_ACCESS_POINT',
      accessPointId: breachSpec.id,
    });
    for (let i = 0; i < 15; i += 1) {
      progression.campaignSystem.stepCampaign(state, 250);
    }
    const repairedSnap = progression.campaignSystem.getAccessPointSnapshot(breachSpec.id)!;
    assert(
      repairOk === true &&
        repairedSnap.isLocked === true &&
        repairedSnap.allowsEnemyEntry === false &&
        repairedSnap.hp === repairedSnap.maxHp,
      'D5. Reparación completa sella nuevamente el acceso y restaura HP al máximo'
    );

    // D6. Probar rechazo por recursos insuficientes
    const savedParts = p1.economy.parts;
    const savedModules = p1.economy.modules;
    p1.economy.parts = 0;
    p1.economy.modules = 0;
    const noFundsUpgrade = progression.executeCampaignAction(state, p1, {
      action: 'UPGRADE_ACCESS_POINT',
      accessPointId: breachSpec.id,
    });
    assert(
      noFundsUpgrade === false &&
        progression.campaignSystem.getAccessPointSnapshot(breachSpec.id)!.level === 1,
      'D6. Mejora rechazada por servidor cuando el jugador carece de recursos'
    );
    p1.economy.parts = savedParts;
    p1.economy.modules = savedModules;

    // D7. Escalar mejora de Nivel 1 -> Nivel 49 -> Nivel 50 y validar stats y costes
    const statsLv1 = computeAccessPointStatsForLevel(breachSpec, 1);
    const statsLv49 = computeAccessPointStatsForLevel(breachSpec, 49);
    const statsLv50 = computeAccessPointStatsForLevel(breachSpec, 50);

    let snapAt49: CampaignAccessPointSnapshot | null = null;
    for (let target = 2; target <= 50; target += 1) {
      const ok = progression.executeCampaignAction(state, p1, {
        action: 'UPGRADE_ACCESS_POINT',
        accessPointId: breachSpec.id,
      });
      if (!ok) {
        assert(false, `D7. Fallo inesperado al mejorar hacia nivel ${target}`);
        break;
      }
      const cur = progression.campaignSystem.getAccessPointSnapshot(breachSpec.id)!;
      if (target === 49) {
        snapAt49 = cur;
      }
    }
    const snapAt50 = progression.campaignSystem.getAccessPointSnapshot(breachSpec.id)!;
    assert(
      snapAt49 !== null &&
        snapAt49.level === 49 &&
        snapAt49.maxHp === statsLv49.maxIntegrity &&
        snapAt50.level === 50 &&
        snapAt50.maxLevel === 50 &&
        snapAt50.maxHp === statsLv50.maxIntegrity &&
        snapAt50.maxHp > snapAt49.maxHp &&
        snapAt49.maxHp > statsLv1.maxIntegrity &&
        snapAt50.damageResistancePct > snapAt49.damageResistancePct &&
        snapAt50.containmentRating > snapAt49.containmentRating,
      'D7. Mejoras progresan exactamente por niveles 1 -> 49 -> 50 escalando HP, resistencia y contención',
      `HP: ${statsLv1.maxIntegrity} -> ${snapAt49?.maxHp} -> ${snapAt50.maxHp}, Res50=${snapAt50.damageResistancePct}%, Cont50=${snapAt50.containmentRating}x`
    );

    // D8. RECHAZO ESTRICTO DE NIVEL 50 -> 51 (ni sube de nivel ni descuenta recursos)
    const partsAt50 = p1.economy.parts;
    const modulesAt50 = p1.economy.modules;
    const overCapUpgrade = progression.executeCampaignAction(state, p1, {
      action: 'UPGRADE_ACCESS_POINT',
      accessPointId: breachSpec.id,
    });
    const snapAfterOverCap = progression.campaignSystem.getAccessPointSnapshot(breachSpec.id)!;
    assert(
      overCapUpgrade === false &&
        snapAfterOverCap.level === 50 &&
        p1.economy.parts === partsAt50 &&
        p1.economy.modules === modulesAt50,
      'D8. Intento de mejora de nivel 50 a 51 estrictamente rechazado sin descontar recursos'
    );

    // D9. Nivel 50 mitiga daño real drásticamente comparado con Nivel 1
    const apLv1Id = 'AP-BREACH-NE';
    const hpLv1Before = progression.campaignSystem.getAccessPointSnapshot(apLv1Id)!.hp;
    const hpLv50Before = snapAfterOverCap.hp;
    progression.campaignSystem.damageAccessPoint(state, apLv1Id, 100, 'siege-test');
    progression.campaignSystem.damageAccessPoint(state, breachSpec.id, 100, 'siege-test');
    const dmgTakenLv1 =
      hpLv1Before - progression.campaignSystem.getAccessPointSnapshot(apLv1Id)!.hp;
    const dmgTakenLv50 =
      hpLv50Before - progression.campaignSystem.getAccessPointSnapshot(breachSpec.id)!.hp;
    assert(
      dmgTakenLv50 < dmgTakenLv1 * 0.2,
      'D9. Acceso Nivel 50 reduce drásticamente el daño de asedio frente a Nivel 1',
      `dmgLv1=${dmgTakenLv1}, dmgLv50=${dmgTakenLv50}`
    );

    // D10. Persistencia del Nivel 50 tras reinicio
    const hReload = createHarness({
      enabled: true,
      filePath: tmpPath,
      profileKey: 'access50',
    });
    hReload.progression.campaignSystem.startCampaignForStation(hReload.state);
    const reloadedSnap = hReload.progression.campaignSystem.getAccessPointSnapshot(breachSpec.id)!;
    assert(
      reloadedSnap.level === 50 && reloadedSnap.maxLevel === 50,
      'D10. Nivel 50 del acceso persiste correctamente tras reinicio del servidor',
      `reloadedLevel=${reloadedSnap.level}`
    );
  } finally {
    if (fs.existsSync(tmpPath)) {
      fs.unlinkSync(tmpPath);
    }
  }
}

async function suiteE_LiveMultiplayerSync(): Promise<void> {
  console.log('\n=== BLOQUE E: SINCRONIZACIÓN REAL MULTIJUGADOR (SERVIDOR COLYSEUS + 2 CLIENTES) ===');

  const tmpPath = path.join(
    os.tmpdir(),
    `aegis-live-mp-${process.pid}-${Date.now()}.json`
  );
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
  const endpoint = `ws://127.0.0.1:${port}`;

  const clientA = new Client(endpoint);
  const clientB = new Client(endpoint);
  let roomA: Awaited<ReturnType<Client['create']>> | undefined;
  let roomB: Awaited<ReturnType<Client['joinById']>> | undefined;

  const waitMs = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (pred: () => boolean, timeoutMs = 3500): Promise<boolean> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (pred()) return true;
      await waitMs(25);
    }
    return pred();
  };

  try {
    roomA = await clientA.create(ARENA_ROOM_NAME, {
      name: 'HostLive',
      stationMode: true,
      campaignPersistencePath: tmpPath,
      campaignProfileKey: 'live-mp',
    });
    roomB = await clientB.joinById(roomA.roomId, {
      name: 'GuestLive',
    });

    const bothJoined = await waitFor(() => {
      const sA = roomA?.state as ArenaRoomState | undefined;
      const sB = roomB?.state as ArenaRoomState | undefined;
      return Boolean(sA?.players?.size === 2 && sB?.players?.size === 2);
    });
    assert(bothJoined, 'E1. Dos clientes Colyseus reales conectados simultáneamente a la misma sala');

    // Iniciar partida desde el host
    roomA.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
    const syncedCampaign = await waitFor(() => {
      const sA = roomA?.state as ArenaRoomState | undefined;
      const sB = roomB?.state as ArenaRoomState | undefined;
      return Boolean(
        sA?.phase === 'IN_GAME' &&
          sB?.phase === 'IN_GAME' &&
          sA?.campaign?.active === true &&
          sB?.campaign?.active === true
      );
    });

    const stateA = roomA.state as ArenaRoomState;
    const stateB = roomB.state as ArenaRoomState;

    assert(
      syncedCampaign &&
        stateA.campaign.keyMissionCompleted === false &&
        stateB.campaign.keyMissionCompleted === false &&
        stateA.campaign.hangarCleared === false &&
        stateB.campaign.hangarCleared === false &&
        stateA.campaign.hangarRespawnDisabled === false &&
        stateB.campaign.hangarRespawnDisabled === false,
      'E2. Ambos clientes Colyseus sincronizan estado inicial de campaña y flags persistentes de limpieza del Hangar'
    );

    const accessPointsA = JSON.parse(
      stateA.campaign.accessPointsJson || '[]'
    ) as CampaignAccessPointSnapshot[];
    const accessPointsB = JSON.parse(
      stateB.campaign.accessPointsJson || '[]'
    ) as CampaignAccessPointSnapshot[];
    assert(
      accessPointsA.length === CAMPAIGN_ACCESS_POINTS.length &&
        accessPointsB.length === CAMPAIGN_ACCESS_POINTS.length &&
        accessPointsA.every(
          (ap) => ap.level === 1 && ap.maxLevel === 50 && ap.isLocked && !ap.allowsEnemyEntry
        ) &&
        accessPointsB.every(
          (ap) => ap.level === 1 && ap.maxLevel === 50 && ap.isLocked && !ap.allowsEnemyEntry
        ),
      'E3. Ambos clientes sincronizan los 6 accesos autorizados en Nivel 1/50, sellados y con bloqueo de entrada enemiga',
      `A=${accessPointsA.length}, B=${accessPointsB.length}`
    );

    // Disparo en vivo del Host -> proyectil real sincronizado en ambos clientes
    for (let seq = 1; seq <= 6; seq += 1) {
      roomA.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
        seq,
        moveX: 0,
        moveY: 0,
        aimAngle: -Math.PI / 2,
        isPrimaryFirePressed: true,
      });
      await waitMs(40);
    }
    const projSynced = await waitFor(() => {
      const sA = roomA?.state as ArenaRoomState | undefined;
      const sB = roomB?.state as ArenaRoomState | undefined;
      return Boolean((sA?.projectiles?.size ?? 0) > 0 && (sB?.projectiles?.size ?? 0) > 0);
    }, 2000);
    assert(
      projSynced,
      'E4. Proyectiles reales disparados en vivo se sincronizan simultáneamente entre ambos clientes'
    );

    // Enviar intento ilegal de manipular campaña desde cliente B -> servidor rechaza sin alterar flags
    roomB.send(PHASE1_MESSAGE_TYPES.CAMPAIGN_ACTION, {
      action: 'FORCE_ENABLE_RESPAWN',
    });
    await waitMs(150);
    assert(
      stateA.campaign.hangarKeyGranted === false &&
        stateB.campaign.hangarKeyGranted === false &&
        stateA.campaign.keyMissionCompleted === false &&
        stateB.campaign.keyMissionCompleted === false,
      'E5. Servidor vivo ignora/rechaza payload de campaña manipulado por cliente invitado'
    );
  } finally {
    await roomB?.leave().catch(() => {});
    await roomA?.leave().catch(() => {});
    await gameServer.gracefullyShutdown(false).catch(() => {});
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    if (fs.existsSync(tmpPath)) {
      fs.unlinkSync(tmpPath);
    }
  }
}

async function main(): Promise<void> {
  suiteA_SolidBlockPhysics();
  suiteB_GroundEnemyAIAndProjectiles();
  suiteC_HangarClearancePersistence();
  suiteD_ShipAccessesUpToLevel50();
  await suiteE_LiveMultiplayerSync();

  console.log('\n=====================================================================');
  console.log(`RESULTADO TOTAL: ${passedCount} PASS / ${failedCount} FAIL`);
  console.log('=====================================================================');
  if (failedCount > 0) {
    console.error('Fallos detectados:');
    for (const f of failures) {
      console.error(` - ${f}`);
    }
    process.exit(1);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('Error fatal en la suite E2E:', err);
  process.exit(1);
});
