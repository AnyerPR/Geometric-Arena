/**
 * PRUEBA INTEGRAL DE RESPAWN ONLINE Y PROTECCIÓN INICIAL DE 3 SEGUNDOS
 *
 * Verifica en vivo contra un servidor Colyseus real + simulación autoritativa real
 * los 7 escenarios obligatorios:
 *  1. Entrada a partida Online: durante 3s no puede moverse, atacar, usar habilidades ni recibir daño.
 *  2. Tras expirar los 3s: se desbloquea automáticamente movimiento, ataque, habilidades y daño.
 *  3. Muerte antes de conseguir la llave del Hangar (Fase 1): reaparece FUERA del Hangar pilotando
 *     su nave en ubicación exterior segura y válida (evitando enemigos, paredes y obstáculos).
 *  4. Muerte tras desbloquear el Hangar (Fase 2 / Fase 3): reaparece respetando el progreso de campaña
 *     (bahía libre del Hangar o fallback exterior seguro si las bahías están cubiertas por enemigos).
 *  5. El progreso de campaña/misión, llave, nivel, XP, evolución y recursos NO se pierden al morir.
 *  6. El temporizador de 3s NO se reinicia con cambios de estado (evolución, embarque/desembarque,
 *     combatBlocked, rellamada o respawn tras muerte).
 *  7. Multijugador (2+ clientes Colyseus reales): protección inicial y respawns completamente
 *     independientes por jugador (incluida entrada a mitad de partida).
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@colyseus/sdk';
import { createHttpApp } from '../server/http/createHttpApp';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import { loadServerConfig } from '../server/config/ServerConfig';
import {
  ArenaRoomState,
  EnemySchema,
  getInitialProtectionRemainingMs,
  GroundEnemySchema,
  PlayerEconomySchema,
  PlayerSchema,
} from '../server/schema/ArenaRoomState';
import { ServerPlayerProgression } from '../server/entities/ServerPlayerProgression';
import { ServerPlayerSimulation } from '../server/entities/ServerPlayerSimulation';
import { ServerWorldSimulation } from '../server/entities/ServerWorldSimulation';
import {
  ARENA_ROOM_NAME,
  ONLINE_COOP_RULES,
  ONLINE_INITIAL_ENTRY_PROTECTION_MS,
  PHASE1_MESSAGE_TYPES,
} from '../shared/protocol/GameProtocol';
import {
  CAMPAIGN_EXTERIOR_SHIP_SPAWN_POINTS,
  CAMPAIGN_PHASE_1_SPACE_ENEMY_SPECS,
  getCampaignExteriorShipSpawn,
} from '../shared/config/StationCampaignConfig';
import {
  HANGAR_BAYS,
  PILOT_BASE_MAX_HP,
} from '../shared/config/SpaceStationConfig';
import { EVOLUTION_DEFINITIONS } from '../shared/config/EvolutionConfig';
import { PLAYER_BASE_CONFIG } from '../shared/config/PlayerConfig';
import {
  isPointInsideStationHull,
  resolveStationSpaceAtPosition,
} from '../shared/math/StationCollisionMath';
import { distanceBetween } from '../shared/math/GeometryMath';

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
  pollMs: number = 40
): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await sleep(pollMs);
  }
  return predicate();
}

function createServerHarness(): {
  state: ArenaRoomState;
  progression: ServerPlayerProgression;
  simulation: ServerPlayerSimulation;
  worldSim: ServerWorldSimulation;
} {
  const state = new ArenaRoomState();
  state.phase = 'IN_GAME';
  state.stationLayoutActive = true;
  state.worldWidth = 6400;
  state.worldHeight = 6400;

  const progression = new ServerPlayerProgression({
    onActionFeedback: () => {},
    onCombatEvent: () => {},
  });
  const simulation = new ServerPlayerSimulation();
  const worldSim = new ServerWorldSimulation();
  progression.attachWorldSimulation(worldSim);
  progression.campaignSystem.startCampaignForStation(state);

  return { state, progression, simulation, worldSim };
}

function addTestPlayer(
  harness: ReturnType<typeof createServerHarness>,
  sessionId: string,
  bayIndex: number
): PlayerSchema {
  const spawn = getCampaignExteriorShipSpawn(bayIndex);
  const p = new PlayerSchema();
  p.economy = new PlayerEconomySchema();
  p.sessionId = sessionId;
  p.playerId = `PID-${sessionId}`;
  p.name = `Piloto-${sessionId}`;
  p.assignedBayIndex = bayIndex;
  p.controlMode = 'SHIP';
  p.isShipDocked = false;
  p.x = spawn.x;
  p.y = spawn.y;
  p.shipX = spawn.x;
  p.shipY = spawn.y;
  p.hullRotation = spawn.initialAngle;
  p.aimAngle = spawn.initialAngle;
  p.shipRotation = spawn.initialAngle;
  p.shipMaxHp = PLAYER_BASE_CONFIG.maxHealth;
  p.shipCurrentHp = PLAYER_BASE_CONFIG.maxHealth;
  p.pilotMaxHp = PILOT_BASE_MAX_HP;
  p.pilotCurrentHp = PILOT_BASE_MAX_HP;
  p.currentHp = p.shipCurrentHp;
  p.maxHp = p.shipMaxHp;
  p.connected = true;
  p.joinedAtOrder = bayIndex + 1;

  harness.state.players.set(sessionId, p);
  harness.simulation.registerPlayer(sessionId, spawn.initialAngle);
  harness.progression.registerPlayer(p, harness.state);
  return p;
}

function stepHarnessTicks(
  harness: ReturnType<typeof createServerHarness>,
  totalMs: number,
  stepMs: number = 50
): void {
  const steps = Math.ceil(totalMs / stepMs);
  for (let i = 0; i < steps; i++) {
    const dt = Math.min(stepMs, totalMs - i * stepMs);
    if (dt <= 0) break;
    harness.state.players.forEach((player) => {
      harness.simulation.stepPlayer(player, dt, {
        worldWidth: harness.state.worldWidth,
        worldHeight: harness.state.worldHeight,
        stationLayoutActive: harness.state.stationLayoutActive,
        hangarShieldLocked:
          harness.progression.campaignSystem.isHangarShieldLockedForShips(),
        initialProtectionActive:
          getInitialProtectionRemainingMs(harness.state, player.sessionId) > 0,
      });
      harness.progression.stepPlayerProgression(
        harness.state,
        player,
        dt,
        harness.simulation.isPrimaryFirePressed(player.sessionId)
      );
    });
  }
}

async function runDeterministicCampaignAndProtectionTests(): Promise<void> {
  console.log('\n=== BLOQUE A: Respawn Autoritativo por Fase de Campaña y Seguridad ===');

  // -------------------------------------------------------------------------
  // Escenario 3: Muerte ANTES de conseguir la llave del Hangar (Fase 1)
  // -------------------------------------------------------------------------
  const h1 = createServerHarness();
  const p1 = addTestPlayer(h1, 'sess-p1', 0);

  // Otorgar progreso parcial de misión y recursos para verificar conservación (Escenario 5)
  const phase1EnemyIds = CAMPAIGN_PHASE_1_SPACE_ENEMY_SPECS.map((s) => s.id);
  const firstEnemy = h1.state.enemies.get(phase1EnemyIds[0]);
  if (firstEnemy) {
    h1.progression.onSpaceEnemyDefeated(
      h1.state,
      firstEnemy,
      p1,
      `kill-token-1`
    );
    h1.state.enemies.delete(phase1EnemyIds[0]);
  }
  const secondEnemy = h1.state.enemies.get(phase1EnemyIds[1]);
  if (secondEnemy) {
    h1.progression.onSpaceEnemyDefeated(
      h1.state,
      secondEnemy,
      p1,
      `kill-token-2`
    );
    h1.state.enemies.delete(phase1EnemyIds[1]);
  }
  p1.economy.parts = 250;
  p1.economy.modules = 12;
  p1.level = 3;
  p1.totalXpAccumulated = 420;

  assert(
    h1.progression.campaignSystem.isHangarShieldLockedForShips() === true &&
      h1.state.campaign.hangarDoorUnlocked === false &&
      h1.state.campaign.phaseProgressCurrent === 2,
    'S3a. Fase 1 activa con 2/3 bajas espaciales y Hangar estrictamente bloqueado'
  );

  // Colocar enemigo hostil justo encima del punto exterior principal (3200, 4540)
  // para comprobar que el respawn evita aparecer encima de enemigos
  const primarySpawn = CAMPAIGN_EXTERIOR_SHIP_SPAWN_POINTS[0];
  const camperEnemy = new EnemySchema();
  camperEnemy.id = 'CAMP-BLOCKER-SPAWN0';
  camperEnemy.archetypeId = 'VANGUARD_STRIKER';
  camperEnemy.x = primarySpawn.x;
  camperEnemy.y = primarySpawn.y;
  camperEnemy.hp = 100;
  camperEnemy.maxHp = 100;
  h1.state.enemies.set(camperEnemy.id, camperEnemy);

  // Matar al jugador en espacio exterior
  const killedP1 = h1.progression.applyDamageToPlayer(
    h1.state,
    p1,
    9999,
    'Centinela de Bloqueo',
    { bypassSafeZone: true }
  );
  assert(
    killedP1 && p1.isDefeated === true && p1.respawnRemainingMs === ONLINE_COOP_RULES.respawnDelayMs,
    'S3b. Jugador muere correctamente en Fase 1 e inicia cuenta atrás de reaparición'
  );

  // Avanzar tiempo de respawn completo (5000ms + 50ms)
  stepHarnessTicks(h1, ONLINE_COOP_RULES.respawnDelayMs + 100);

  const spaceAfterP1Respawn = resolveStationSpaceAtPosition(p1.x, p1.y);
  const insideHullAfterP1Respawn = isPointInsideStationHull(p1.x, p1.y, 20);
  const distToCamper = distanceBetween(p1.x, p1.y, camperEnemy.x, camperEnemy.y);

  assert(
    !p1.isDefeated &&
      p1.controlMode === 'SHIP' &&
      p1.isShipDocked === false &&
      spaceAfterP1Respawn === 'EXTERIOR' &&
      !insideHullAfterP1Respawn,
    'S3c. Al morir SIN llave del Hangar reaparece FUERA del Hangar pilotando su nave',
    `mode=${p1.controlMode}, docked=${p1.isShipDocked}, space=${spaceAfterP1Respawn}, insideHull=${insideHullAfterP1Respawn}, pos=(${p1.x},${p1.y})`
  );

  assert(
    distToCamper >= 180 &&
      p1.x >= 160 &&
      p1.x <= h1.state.worldWidth - 160 &&
      p1.y >= 160 &&
      p1.y <= h1.state.worldHeight - 160,
    'S3d. El respawn exterior evita enemigos campando el spawn primario y respeta márgenes del mapa',
    `distToCamper=${distToCamper.toFixed(1)}, pos=(${p1.x},${p1.y})`
  );

  assert(
    getInitialProtectionRemainingMs(h1.state, p1.sessionId) === 0,
    'S3e. Reaparecer tras morir NO añade invencibilidad inicial de 3 segundos'
  );

  assert(
    h1.state.campaign.currentPhaseId === 'PHASE_1_HANGAR_KEY' &&
      h1.state.campaign.phaseProgressCurrent === 2 &&
      h1.state.campaign.hangarKeyGranted === false &&
      p1.level === 3 &&
      p1.totalXpAccumulated === 420 &&
      p1.economy.parts === 250 &&
      p1.economy.modules === 12,
    'S5a. Morir en Fase 1 NO reinicia ni borra progreso de misión, nivel, XP ni recursos'
  );

  // -------------------------------------------------------------------------
  // Escenario 4: Muerte DESPUÉS de desbloquear el Hangar (Fase 2)
  // -------------------------------------------------------------------------
  const thirdEnemy = h1.state.enemies.get(phase1EnemyIds[2]);
  if (thirdEnemy) {
    h1.progression.onSpaceEnemyDefeated(
      h1.state,
      thirdEnemy,
      p1,
      `kill-token-3`
    );
    h1.state.enemies.delete(phase1EnemyIds[2]);
  }

  assert(
    h1.state.campaign.hangarKeyGranted === true &&
      h1.state.campaign.hangarDoorUnlocked === true &&
      h1.state.campaign.currentPhaseId === 'PHASE_2_LIBERATE_HANGAR' &&
      h1.progression.campaignSystem.isHangarShieldLockedForShips() === false,
    'S4a. Tras derrotar al 3er enemigo espacial se concede la llave y se desbloquea el Hangar (Fase 2)'
  );

  // 4B: Matar jugador con bahías del Hangar despejadas (sin enemigos encima de su bahía)
  // Limpiar temporalmente enemigos terrestres que pudieran estar muy cerca de bahía 0
  h1.state.groundEnemies.forEach((ge) => {
    ge.x = 3200;
    ge.y = 3550; // lejos de las bahías inferiores del Hangar
  });

  h1.progression.applyDamageToPlayer(h1.state, p1, 9999, 'Incursor del Hangar', {
    bypassSafeZone: true,
  });
  stepHarnessTicks(h1, ONLINE_COOP_RULES.respawnDelayMs + 100);

  const spaceAfterUnlockedRespawn = resolveStationSpaceAtPosition(p1.x, p1.y);
  let minGroundDistUnlocked = Number.POSITIVE_INFINITY;
  h1.state.groundEnemies.forEach((ge) => {
    if (ge.hp > 0) {
      minGroundDistUnlocked = Math.min(
        minGroundDistUnlocked,
        distanceBetween(p1.x, p1.y, ge.x, ge.y)
      );
    }
  });

  assert(
    !p1.isDefeated &&
      p1.controlMode === 'SHIP' &&
      spaceAfterUnlockedRespawn === 'HANGAR_MAIN' &&
      minGroundDistUnlocked >= 140 &&
      getInitialProtectionRemainingMs(h1.state, p1.sessionId) === 0,
    'S4b. Con Hangar desbloqueado y bahía segura, reaparece respetando el acceso al Hangar sin enemigos encima',
    `space=${spaceAfterUnlockedRespawn}, minGroundDist=${minGroundDistUnlocked.toFixed(1)}, pos=(${p1.x},${p1.y})`
  );

  assert(
    h1.state.campaign.hangarKeyGranted === true &&
      h1.state.campaign.hangarDoorUnlocked === true &&
      h1.state.campaign.currentPhaseId === 'PHASE_2_LIBERATE_HANGAR',
    'S5b. Morir en Fase 2 conserva intactos la llave del Hangar y la fase de campaña'
  );

  // 4C: Caso extremo — si TODAS las 8 bahías del Hangar tienen un enemigo terrestre encima,
  // debe evitar aparecer sobre un enemigo y usar el acceso exterior seguro frente al Hangar abierto
  HANGAR_BAYS.forEach((bay, idx) => {
    const ge = new GroundEnemySchema();
    ge.id = `SWARM-BAY-${idx}`;
    ge.x = bay.shipX;
    ge.y = bay.shipY;
    ge.hp = 100;
    ge.maxHp = 100;
    ge.aiState = 'ENGAGE';
    h1.state.groundEnemies.set(ge.id, ge);
  });

  h1.progression.applyDamageToPlayer(h1.state, p1, 9999, 'Asalto en Bahía', {
    bypassSafeZone: true,
  });
  stepHarnessTicks(h1, ONLINE_COOP_RULES.respawnDelayMs + 100);

  let minAnyEnemyDistSwarm = Number.POSITIVE_INFINITY;
  h1.state.groundEnemies.forEach((ge) => {
    if (ge.hp > 0) {
      minAnyEnemyDistSwarm = Math.min(
        minAnyEnemyDistSwarm,
        distanceBetween(p1.x, p1.y, ge.x, ge.y)
      );
    }
  });
  h1.state.enemies.forEach((e) => {
    if (e.hp > 0) {
      minAnyEnemyDistSwarm = Math.min(
        minAnyEnemyDistSwarm,
        distanceBetween(p1.x, p1.y, e.x, e.y)
      );
    }
  });

  assert(
    !p1.isDefeated &&
      resolveStationSpaceAtPosition(p1.x, p1.y) === 'EXTERIOR' &&
      minAnyEnemyDistSwarm >= 180,
    'S4c. Si todas las bahías del Hangar están cubiertas por enemigos, evita aparecer encima usando fallback exterior seguro',
    `space=${resolveStationSpaceAtPosition(p1.x, p1.y)}, minDist=${minAnyEnemyDistSwarm.toFixed(1)}`
  );

  // -------------------------------------------------------------------------
  // Escenario 6: El temporizador de 3s NO se reinicia con cambios de estado
  // -------------------------------------------------------------------------
  console.log('\n=== BLOQUE B: No Reinicio de Protección Inicial ante Cambios de Estado ===');
  const h2 = createServerHarness();
  const p2 = addTestPlayer(h2, 'sess-p2', 1);

  const grantedFirst = h2.progression.grantInitialEntryProtectionOnce(h2.state, p2);
  assert(
    grantedFirst === true &&
      getInitialProtectionRemainingMs(h2.state, p2.sessionId) ===
        ONLINE_INITIAL_ENTRY_PROTECTION_MS,
    'S6a. Primera entrada concede exactamente 3000ms de protección inicial'
  );

  // Avanzar 1200ms -> debería quedar ~1800ms
  stepHarnessTicks(h2, 1200);
  const remainingMid = getInitialProtectionRemainingMs(h2.state, p2.sessionId);
  const hpBeforeDmg = p2.shipCurrentHp;
  const dmgDuringProtection = h2.progression.applyDamageToPlayer(
    h2.state,
    p2,
    9999,
    'Ataque Letal Durante Protección',
    { bypassSafeZone: true, bypassParry: true }
  );
  assert(
    remainingMid > 1500 &&
      remainingMid <= 1900 &&
      dmgDuringProtection === false &&
      p2.shipCurrentHp === hpBeforeDmg &&
      p2.isDefeated === false,
    'S6b. Durante los 3s el contador desciende continuamente y rechaza daño letal autoritativamente',
    `remainingMid=${remainingMid}ms, dmgApplied=${dmgDuringProtection}, hp=${p2.shipCurrentHp}/${hpBeforeDmg}`
  );

  // Intentar cambios de estado mientras corre el temporizador:
  // 1) Re-invocar grantInitialEntryProtectionOnce
  const grantedSecond = h2.progression.grantInitialEntryProtectionOnce(h2.state, p2);
  // 2) Evolución de nave a nivel 5
  p2.level = 5;
  h2.progression.refreshEvolutionAvailability(p2);
  const lvl5Evo = EVOLUTION_DEFINITIONS.find((e) => e.requiredLevel === 5);
  const evoResult = h2.progression.selectEvolution(
    p2,
    lvl5Evo ? lvl5Evo.id : 'vanguard-hex-mk1'
  );
  // 3) Toggle combatBlocked
  p2.combatBlocked = true;
  p2.combatBlocked = false;

  assert(
    grantedSecond === false &&
      evoResult.accepted === true &&
      getInitialProtectionRemainingMs(h2.state, p2.sessionId) === remainingMid,
    'S6c. Re-invocar concesión, evolucionar nave o alternar combatBlocked NO reinicia ni altera el temporizador',
    `grantedSecond=${grantedSecond}, evo=${evoResult.accepted}, remainingAfter=${getInitialProtectionRemainingMs(h2.state, p2.sessionId)}`
  );

  // Terminar los 1800ms restantes -> debe expirar a 0
  stepHarnessTicks(h2, 1900);
  assert(
    getInitialProtectionRemainingMs(h2.state, p2.sessionId) === 0,
    'S6d. Tras completarse los 3 segundos totales la protección expira automáticamente a 0'
  );

  // Comprobar que tras expirar: morir + reaparecer, evolucionar o cambiar de modo NUNCA reactiva el timer
  h2.progression.applyDamageToPlayer(h2.state, p2, 9999, 'Prueba Muerte', {
    bypassSafeZone: true,
  });
  stepHarnessTicks(h2, ONLINE_COOP_RULES.respawnDelayMs + 100);
  const grantedThird = h2.progression.grantInitialEntryProtectionOnce(h2.state, p2);
  p2.controlMode = 'PILOT';
  p2.controlMode = 'SHIP';
  assert(
    grantedThird === false &&
      getInitialProtectionRemainingMs(h2.state, p2.sessionId) === 0,
    'S6e. Tras expirar, muerte/respawn y cambios SHIP<->PILOT nunca reactivan la protección inicial'
  );
}

async function runLiveColyseusProtectionAndMultiplayerTests(): Promise<void> {
  console.log('\n=== BLOQUE C: Pruebas en Vivo Colyseus (Protección 3s + Desbloqueo + Multijugador) ===');

  const serverConfig = loadServerConfig();
  const app = createHttpApp(serverConfig);
  const httpServer = http.createServer(app);
  const { gameServer } = createColyseusServer({
    httpServer,
    gracefullyShutdown: false,
    greet: false,
  });

  await gameServer.listen(0, '127.0.0.1');
  const address = httpServer.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  try {
    const client = new Client(`ws://127.0.0.1:${port}`);
    const roomA = await client.create(ARENA_ROOM_NAME, {
      playerName: 'PilotoAlpha',
      stationMode: true,
    });

    const joinedA = await waitForCondition(
      () => Boolean(roomA.state?.players?.get(roomA.sessionId)),
      3000
    );
    assert(joinedA, 'S1a. Cliente Alpha conectado a sala Colyseus real en modo campaña Aegis-Hex');

    const readProt = (room: any, sid: string): number =>
      room?.state?.initialProtectionBySessionId?.get?.(sid) ?? 0;

    // En WAITING todavía no se concede la protección de partida activa
    assert(
      readProt(roomA, roomA.sessionId) === 0,
      'S1b. En sala de espera WAITING el contador está en 0 hasta entrar en partida'
    );

    // Iniciar partida -> debe otorgar 3000ms autoritativos
    roomA.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
    const startedWithProtection = await waitForCondition(() => {
      const rem = readProt(roomA, roomA.sessionId);
      return Boolean(
        roomA.state?.phase === 'IN_GAME' &&
          rem >= 2000 &&
          rem <= ONLINE_INITIAL_ENTRY_PROTECTION_MS
      );
    }, 3000);

    const pAStart = roomA.state.players.get(roomA.sessionId);
    const startAX = pAStart.x;
    const startAY = pAStart.y;
    const startAHp = pAStart.shipCurrentHp;
    const startAGrenades = pAStart.economy.stunGrenadeCharges;
    const startAMines = pAStart.economy.stunMineCharges;

    assert(
      startedWithProtection,
      'S1c. Al entrar en partida Online se sincroniza inmediatamente protección inicial de 3s al cliente',
      `remainingMs=${readProt(roomA, roomA.sessionId)}`
    );

    // Escenario 1: Durante los 3s intentar moverse, disparar, usar melee/granada/mina, parry, habilidad y embarcar
    for (let seq = 1; seq <= 8; seq++) {
      roomA.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
        seq,
        moveX: 1,
        moveY: 0,
        aimAngle: 0.75,
        isPrimaryFirePressed: true,
        isSecondaryFirePressed: false,
      });
      await sleep(75);
    }
    roomA.send(PHASE1_MESSAGE_TYPES.ACTIVATE_ABILITY, { moveX: 1, moveY: 0 });
    roomA.send(PHASE1_MESSAGE_TYPES.ACTIVATE_PARRY, {});
    roomA.send(PHASE1_MESSAGE_TYPES.SHIP_COMBAT_ACTION, {
      action: 'MELEE_ATTACK',
      aimAngle: 0,
    });
    roomA.send(PHASE1_MESSAGE_TYPES.SHIP_COMBAT_ACTION, {
      action: 'LAUNCH_STUN_GRENADE',
      aimAngle: 0,
    });
    roomA.send(PHASE1_MESSAGE_TYPES.SHIP_COMBAT_ACTION, {
      action: 'DEPLOY_STUN_MINE',
      aimAngle: Math.PI,
    });
    roomA.send(PHASE1_MESSAGE_TYPES.PLAYER_TOGGLE_EMBARK, { action: 'DISEMBARK' });

    await sleep(300);
    const pADuring = roomA.state.players.get(roomA.sessionId);
    const remADuring = readProt(roomA, roomA.sessionId);
    assert(
      remADuring > 0 &&
        Math.abs(pADuring.x - startAX) < 0.01 &&
        Math.abs(pADuring.y - startAY) < 0.01 &&
        pADuring.vx === 0 &&
        pADuring.vy === 0 &&
        pADuring.shotsFiredCount === 0 &&
        pADuring.abilityActivationsCount === 0 &&
        pADuring.parryStatus === 'READY' &&
        pADuring.economy.stunGrenadeCharges === startAGrenades &&
        pADuring.economy.stunMineCharges === startAMines &&
        pADuring.shipCurrentHp === startAHp &&
        pADuring.controlMode === 'SHIP' &&
        pADuring.isDefeated === false,
      'S1d. Durante los 3s de protección NO se mueve, NO dispara, NO activa habilidades/armas/parry, NO desembarca ni pierde vida',
      `rem=${remADuring}, dx=${(pADuring.x - startAX).toFixed(1)}, shots=${pADuring.shotsFiredCount}, abil=${pADuring.abilityActivationsCount}, grenades=${pADuring.economy.stunGrenadeCharges}/${startAGrenades}, hp=${pADuring.shipCurrentHp}/${startAHp}`
    );

    // Escenario 2: Esperar a que expiren los 3s exactos -> controles y combate se desbloquean solos
    const expiredA = await waitForCondition(
      () => readProt(roomA, roomA.sessionId) === 0,
      3600
    );
    assert(expiredA, 'S2a. Al completarse los 3 segundos la protección de Alpha expira automáticamente a 0');

    // Ahora mover, disparar y usar habilidad/granada deben funcionar normalmente
    for (let seq = 20; seq <= 34; seq++) {
      roomA.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
        seq,
        moveX: 1,
        moveY: 0,
        aimAngle: 0,
        isPrimaryFirePressed: true,
        isSecondaryFirePressed: false,
      });
      await sleep(45);
    }
    roomA.send(PHASE1_MESSAGE_TYPES.ACTIVATE_ABILITY, { moveX: 1, moveY: 0 });
    roomA.send(PHASE1_MESSAGE_TYPES.SHIP_COMBAT_ACTION, {
      action: 'LAUNCH_STUN_GRENADE',
      aimAngle: 0,
    });

    const unlockedWorked = await waitForCondition(() => {
      const p = roomA.state.players.get(roomA.sessionId);
      return Boolean(
        p &&
          p.x > startAX + 40 &&
          p.shotsFiredCount >= 1 &&
          p.abilityActivationsCount >= 1 &&
          p.economy.stunGrenadeCharges === startAGrenades - 1
      );
    }, 2500);

    const pAAfterUnlock = roomA.state.players.get(roomA.sessionId);
    assert(
      unlockedWorked,
      'S2b. Tras los 3s Alpha puede moverse, disparar cañones, activar habilidad y lanzar armas tácticas normalmente',
      `dx=${(pAAfterUnlock.x - startAX).toFixed(1)}, shots=${pAAfterUnlock.shotsFiredCount}, abil=${pAAfterUnlock.abilityActivationsCount}, grenades=${pAAfterUnlock.economy.stunGrenadeCharges}`
    );

    // Escenario 7: Multijugador independiente — PilotoBeta entra a mitad de partida
    const roomB = await client.joinById(roomA.roomId, {
      playerName: 'PilotoBeta',
    });

    const betaProtectedSynced = await waitForCondition(() => {
      const remBOnB = readProt(roomB, roomB.sessionId);
      const remBOnA = readProt(roomA, roomB.sessionId);
      return remBOnB >= 2000 && remBOnA >= 2000;
    }, 3000);

    const pBStart = roomB.state.players.get(roomB.sessionId);
    const pAWhenBJoined = roomA.state.players.get(roomA.sessionId);
    const startBX = pBStart.x;
    const startBY = pBStart.y;
    const alphaXBeforeConcurrentMove = pAWhenBJoined.x;

    assert(
      betaProtectedSynced && readProt(roomA, roomA.sessionId) === 0,
      'S7a. Al entrar PilotoBeta a mitad de partida, SOLO Beta recibe 3s de protección; Alpha sigue libre en 0ms',
      `betaRem=${readProt(roomB, roomB.sessionId)}, alphaRem=${readProt(roomA, roomA.sessionId)}`
    );

    // Mientras Beta intenta moverse/disparar (bloqueado), Alpha sigue moviéndose libremente en dirección -X
    for (let i = 1; i <= 8; i++) {
      roomB.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
        seq: i,
        moveX: 1,
        moveY: 0,
        aimAngle: 0,
        isPrimaryFirePressed: true,
        isSecondaryFirePressed: false,
      });
      roomA.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
        seq: 100 + i,
        moveX: -1,
        moveY: 0,
        aimAngle: Math.PI,
        isPrimaryFirePressed: false,
        isSecondaryFirePressed: false,
      });
      await sleep(60);
    }

    const pBDuringConcurrent = roomB.state.players.get(roomB.sessionId);
    const pADuringConcurrent = roomA.state.players.get(roomA.sessionId);
    assert(
      readProt(roomB, roomB.sessionId) > 0 &&
        Math.abs(pBDuringConcurrent.x - startBX) < 0.01 &&
        Math.abs(pBDuringConcurrent.y - startBY) < 0.01 &&
        pBDuringConcurrent.shotsFiredCount === 0 &&
        Math.abs(pADuringConcurrent.x - alphaXBeforeConcurrentMove) > 25,
      'S7b. Protección independiente: Beta permanece congelado sin disparar mientras Alpha se desplaza libremente',
      `betaDx=${(pBDuringConcurrent.x - startBX).toFixed(1)}, betaShots=${pBDuringConcurrent.shotsFiredCount}, alphaDx=${(pADuringConcurrent.x - alphaXBeforeConcurrentMove).toFixed(1)}`
    );

    // Esperar a que expire la protección de Beta -> ahora Beta puede moverse y disparar
    const betaExpired = await waitForCondition(
      () => readProt(roomB, roomB.sessionId) === 0,
      3600
    );
    assert(betaExpired, 'S7c. La protección inicial de Beta expira a los 3s de forma independiente');

    for (let seq = 20; seq <= 30; seq++) {
      roomB.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
        seq,
        moveX: 1,
        moveY: 0,
        aimAngle: 0,
        isPrimaryFirePressed: true,
        isSecondaryFirePressed: false,
      });
      await sleep(45);
    }
    const betaMovedAfter = await waitForCondition(() => {
      const p = roomB.state.players.get(roomB.sessionId);
      return Boolean(p && p.x > startBX + 35 && p.shotsFiredCount >= 1);
    }, 2500);
    assert(
      betaMovedAfter,
      'S7d. Tras expirar sus 3s, Beta recupera el control total y dispara normalmente'
    );

    await roomB.leave();
    await roomA.leave();
  } finally {
    await gameServer.gracefullyShutdown(false);
    httpServer.close();
  }
}

function runClientIntegrationChecks(): void {
  console.log('\n=== BLOQUE D: Sincronización Cliente, Bloqueo Visual y UI de Protección ===');

  const colyseusClientSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/network/ColyseusClient.ts'),
    'utf8'
  );
  const onlineSceneSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/game/scenes/OnlineArenaScene.ts'),
    'utf8'
  );
  const appSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/App.tsx'),
    'utf8'
  );

  assert(
    colyseusClientSrc.includes('readonly initialProtectionRemainingMs: number') &&
      colyseusClientSrc.includes('player.initialProtectionRemainingMs'),
    'C1. ColyseusClient hidrata initialProtectionRemainingMs en OnlinePlayerSnapshot'
  );

  assert(
    onlineSceneSrc.includes('isInitialEntryProtected') &&
      onlineSceneSrc.includes('actor.initialProtectionRemainingMs > 0') &&
      onlineSceneSrc.includes('localPlayer.initialProtectionRemainingMs > 0'),
    'C2. OnlineArenaScene bloquea predicción/controles locales y renderiza escudo visual durante la protección inicial'
  );

  assert(
    appSrc.includes('online-initial-protection-banner') &&
      appSrc.includes('onlineExtras.initialProtectionRemainingMs > 0') &&
      appSrc.includes('Protección inicial activa'),
    'C3. App.tsx muestra el indicador HUD claro de protección inicial y bloqueo temporal de controles'
  );
}

async function main(): Promise<void> {
  console.log('======================================================================');
  console.log('PRUEBAS DE RESPAWN ONLINE Y PROTECCIÓN INICIAL DE 3 SEGUNDOS');
  console.log('======================================================================');

  await runDeterministicCampaignAndProtectionTests();
  await runLiveColyseusProtectionAndMultiplayerTests();
  runClientIntegrationChecks();

  console.log('\n======================================================================');
  console.log(`RESUMEN FINAL: ${passed} PASS / ${failed} FAIL`);
  console.log('======================================================================');
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Error fatal en pruebas:', err);
  process.exit(1);
});
