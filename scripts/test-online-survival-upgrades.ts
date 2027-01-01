import assert from 'node:assert/strict';
import http from 'node:http';
import { Client as ColyseusClient } from '@colyseus/sdk';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createHttpApp } from '../server/http/createHttpApp';
import {
  computeSurvivalMobileAimRay,
  createSurvivalMobileAimRayScratch,
  shouldShowSurvivalMobileAimReticle,
} from '../src/game/systems/SurvivalMobileAimReticle';
import { shouldDropContinuousCoopInputForBackpressure } from '../src/network/ColyseusClient';
import { ArenaRoomState, PlayerEconomySchema, PlayerSchema, PolygonSchema, ProjectileSchema } from '../server/schema/ArenaRoomState';
import { ServerPlayerProgression } from '../server/entities/ServerPlayerProgression';
import { ServerWorldSimulation } from '../server/entities/ServerWorldSimulation';
import { ServerSurvivalEngine } from '../server/entities/ServerSurvivalEngine';
import { INITIAL_EVOLUTION_ID } from '../shared/config/EvolutionConfig';
import { ARENA_ROOM_NAME, PHASE1_MESSAGE_TYPES } from '../shared/protocol/GameProtocol';

function makeTestPlayer(sessionId: string, x: number, y: number): PlayerSchema {
  const p = new PlayerSchema();
  p.economy = new PlayerEconomySchema();
  p.sessionId = sessionId;
  p.playerId = sessionId;
  p.name = sessionId;
  p.x = x;
  p.y = y;
  p.shipX = x;
  p.shipY = y;
  p.connected = true;
  p.controlMode = 'SHIP';
  p.shipMaxHp = 120;
  p.shipCurrentHp = 120;
  p.maxHp = 120;
  p.currentHp = 120;
  p.level = 1;
  p.currentEvolutionId = INITIAL_EVOLUTION_ID;
  p.unlockedEvolutionIdsCsv = INITIAL_EVOLUTION_ID;
  return p;
}

async function runTests(): Promise<void> {
  console.log('=== 1. Mira móvil exclusiva de Supervivencia Online ===');
  assert.equal(
    shouldShowSurvivalMobileAimReticle({
      isOnlineSurvival: true,
      mobileReticleEnabled: true,
      phase: 'IN_GAME',
      localShipAlive: true,
      controlMode: 'SHIP',
      combatBlocked: false,
    }),
    true,
    'La mira debe mostrarse en móvil durante Supervivencia Online activa'
  );
  assert.equal(
    shouldShowSurvivalMobileAimReticle({
      isOnlineSurvival: true,
      mobileReticleEnabled: false,
      phase: 'IN_GAME',
      localShipAlive: true,
      controlMode: 'SHIP',
    }),
    false,
    'La mira JAMÁS debe mostrarse en PC/escritorio'
  );
  assert.equal(
    shouldShowSurvivalMobileAimReticle({
      isOnlineSurvival: false,
      mobileReticleEnabled: true,
      phase: 'IN_GAME',
      localShipAlive: true,
      controlMode: 'SHIP',
    }),
    false,
    'La mira de Supervivencia Online no debe activarse en modo Estación/Offline'
  );
  assert.equal(
    shouldShowSurvivalMobileAimReticle({
      isOnlineSurvival: true,
      mobileReticleEnabled: true,
      phase: 'IN_GAME',
      localShipAlive: false,
      controlMode: 'SHIP',
    }),
    false,
    'La mira debe ocultarse al morir'
  );

  const scratch = createSurvivalMobileAimRayScratch();
  const rayEnemy = computeSurvivalMobileAimRay(
    1000,
    1000,
    24,
    0,
    560,
    3600,
    3600,
    [],
    [],
    [{ x: 1260, y: 1000, radius: 22 }],
    scratch
  );
  assert.equal(rayEnemy.hitKind, 'ENEMY', 'Raycast debe detectar enemigo en línea manual');
  assert.ok(rayEnemy.distancePx > 150 && rayEnemy.distancePx < 250);

  const rayBlock = computeSurvivalMobileAimRay(
    1000,
    1000,
    24,
    0,
    560,
    3600,
    3600,
    [{ x: 1150, y: 1000, radius: 30 }],
    [],
    [{ x: 1320, y: 1000, radius: 22 }],
    scratch
  );
  assert.equal(rayBlock.hitKind, 'BLOCK', 'Bloque delante de un enemigo debe detener la mira');

  console.log('=== 2. Backpressure WebSocket móvil (nunca bloquea parada) ===');
  assert.equal(
    shouldDropContinuousCoopInputForBackpressure(
      {
        seq: 1,
        moveX: 1,
        moveY: 0,
        aimAngle: 0,
        isPrimaryFirePressed: true,
        isSecondaryFirePressed: false,
      },
      8192
    ),
    true,
    'Input continuo debe descartarse si WebSocket buffer supera 4KB'
  );
  assert.equal(
    shouldDropContinuousCoopInputForBackpressure(
      {
        seq: 2,
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        isPrimaryFirePressed: false,
        isSecondaryFirePressed: false,
      },
      16384
    ),
    false,
    'Paquete explícito de parada NUNCA debe descartarse por backpressure'
  );

  console.log('=== 3. Nivel 1 obligatorio + Reinicio total (Oleada 1 · Nivel 1) al morir todos ===');
  const state = new ArenaRoomState();
  state.stationLayoutActive = false;
  state.phase = 'IN_GAME';
  state.worldWidth = 3600;
  state.worldHeight = 3600;
  state.safeZoneCenterX = 1800;
  state.safeZoneCenterY = 1800;
  state.safeZoneRadius = 320;

  const worldSim = new ServerWorldSimulation();
  worldSim.initializeWorldOnce(state);

  const progression = new ServerPlayerProgression({
    onActionFeedback: () => undefined,
    onCombatEvent: () => undefined,
  });

  let wipeCallbackCount = 0;
  const survival = new ServerSurvivalEngine({
    spawnScaledWaveEnemy: (st, arch, hpM, dmgM, isBoss) =>
      worldSim.spawnWaveEnemyForSurvival(st, arch, hpM, dmgM, isBoss),
    grantResources: (pl, m, p, lbl) => progression.grantResources(pl, m, p, lbl),
    grantXp: (pl, xp) => progression.grantXp(pl, xp),
    emitCombatEvent: () => undefined,
    onFullTeamWipeReset: (st) => {
      wipeCallbackCount += 1;
      worldSim.clearSurvivalCombatEntities(st, progression);
      st.players.forEach((pl) => {
        progression.resetPlayerToSurvivalLevelOne(st, pl, {
          grantSpawnProtection: true,
        });
      });
    },
  });
  progression.attachSurvivalEngine(survival);
  survival.setTeamWipeDelayMs(200);
  survival.ensureInitialized(state);

  const p1 = makeTestPlayer('s1', 2500, 1800);
  const p2 = makeTestPlayer('s2', 2600, 1800);
  state.players.set('s1', p1);
  state.players.set('s2', p2);
  progression.registerPlayer(p1, state);
  progression.registerPlayer(p2, state);
  survival.registerPlayer(state, 's1', 'SKIN_DEFAULT', 'TRAIL_DEFAULT');
  survival.registerPlayer(state, 's2', 'SKIN_DEFAULT', 'TRAIL_DEFAULT');

  // Subir a ambos jugadores de nivel y avanzar a oleada 3 simulada
  progression.grantXp(p1, 1200);
  progression.grantXp(p2, 1200);
  assert.ok(p1.level >= 3 && p2.level >= 3, 'Ambos jugadores deben haber subido de nivel antes del wipe');

  // Avanzar fase PREPARE -> COMBAT y spawnear enemigos
  for (let i = 0; i < 60; i += 1) {
    survival.step(state, 100);
  }
  assert.ok(state.enemies.size > 0, 'Deben existir enemigos activos en combate');

  // Muere SOLO jugador 1 mientras jugador 2 sigue vivo -> NO debe disparar wipe
  p1.isDefeated = true;
  p1.shipCurrentHp = 0;
  p1.respawnRemainingMs = 5000;
  for (let i = 0; i < 8; i += 1) {
    survival.step(state, 50);
  }
  assert.equal(wipeCallbackCount, 0, 'Si solo muere 1 de 2 jugadores, NO debe reiniciarse la sala');
  assert.equal(survival.isTeamWipeResetPending(), false);

  // Ahora muere TAMBIÉN jugador 2 (TODOS los jugadores en sala están muertos)
  p2.isDefeated = true;
  p2.shipCurrentHp = 0;
  p2.respawnRemainingMs = 5000;

  // Primer tick detecta team wipe pendiente y congela respawn individual
  survival.step(state, 50);
  assert.equal(survival.isTeamWipeResetPending(), true, 'Debe activar espera de reinicio global');
  progression.stepPlayerProgression(state, p1, 50, false);
  assert.equal(p1.isDefeated, true, 'El respawn individual debe congelarse durante el wipe');

  // Completar espera de wipe -> reinicio total a Oleada 1 + Nivel 1
  for (let i = 0; i < 6; i += 1) {
    survival.step(state, 50);
  }
  assert.equal(wipeCallbackCount, 1, 'Debe ejecutarse exactamente 1 reinicio total de sala');
  assert.equal(state.survivalWave.waveNumber, 1, 'La oleada debe volver a 1');
  assert.equal(state.enemies.size, 0, 'Todos los enemigos antiguos deben limpiarse al reiniciar');
  assert.equal(state.projectiles.size, 0, 'Todos los proyectiles deben limpiarse al reiniciar');
  assert.equal(p1.level, 1, 'Jugador 1 debe reiniciar estrictamente en Nivel 1');
  assert.equal(p2.level, 1, 'Jugador 2 debe reiniciar estrictamente en Nivel 1');
  assert.equal(p1.currentLevelXp, 0, 'XP de jugador 1 debe volver a 0');
  assert.equal(p2.currentLevelXp, 0, 'XP de jugador 2 debe volver a 0');
  assert.equal(p1.currentEvolutionId, INITIAL_EVOLUTION_ID);
  assert.equal(p2.currentEvolutionId, INITIAL_EVOLUTION_ID);
  assert.equal(p1.isDefeated, false, 'Jugador 1 debe revivir limpio al reiniciar');
  assert.equal(p2.isDefeated, false, 'Jugador 2 debe revivir limpio al reiniciar');
  assert.equal(p1.shipCurrentHp, p1.shipMaxHp, 'HP de jugador 1 al máximo');

  console.log('=== 4. IA Enemiga más inteligente (evasión, obstáculos, LOS, lead y objetivo) ===');
  const aiState = new ArenaRoomState();
  aiState.stationLayoutActive = false;
  aiState.phase = 'IN_GAME';
  aiState.worldWidth = 3600;
  aiState.worldHeight = 3600;
  aiState.safeZoneCenterX = 1800;
  aiState.safeZoneCenterY = 1800;
  aiState.safeZoneRadius = 320;
  const aiWorld = new ServerWorldSimulation();
  aiWorld.initializeWorldOnce(aiState);
  aiState.polygons.clear();
  aiState.meteorites.clear();
  aiState.enemies.clear();

  const aiProg = new ServerPlayerProgression({
    onActionFeedback: () => undefined,
    onCombatEvent: () => undefined,
  });
  const targetP = makeTestPlayer('target', 2700, 1800);
  targetP.vx = 0;
  targetP.vy = 260; // Moviéndose hacia abajo para probar apuntado predictivo
  aiState.players.set('target', targetP);
  aiProg.registerPlayer(targetP, aiState);

  const enemy = aiWorld.spawnCampaignSpaceEnemy(aiState, {
    id: 'ai-scout-1',
    archetypeId: 'INTERCEPTOR_VELOZ',
    x: 2420,
    y: 1800,
  });
  // Proyectil jugador directo hacia el enemigo -> debe provocar maniobra evasiva lateral (vy != 0)
  const incomingProj = new ProjectileSchema();
  incomingProj.id = 'p-incoming';
  incomingProj.faction = 'PLAYER';
  incomingProj.x = 2560;
  incomingProj.y = 1800;
  incomingProj.vx = -650;
  incomingProj.vy = 0;
  incomingProj.radius = 6;
  aiState.projectiles.set('p-incoming', incomingProj);

  const startY = enemy.y;
  for (let i = 0; i < 8; i += 1) {
    aiWorld.stepEnemiesAI(aiState, aiProg, 50);
  }
  assert.notEqual(enemy.aiState, 'PATROL', 'Enemigo debe detectar y entrar en persecución/combate');
  assert.ok(
    Math.abs(enemy.y - startY) > 4,
    `Enemigo ágil debe realizar evasión/flanqueo lateral (deltaY=${Math.abs(enemy.y - startY).toFixed(1)})`
  );
  assert.ok(
    enemy.aimAngle > 0.04,
    `Apuntado predictivo debe adelantar al objetivo que baja (aimAngle=${enemy.aimAngle.toFixed(3)})`
  );

  // Bloque sólido en medio de línea de tiro -> enemigo NO debe disparar contra la pared
  const blocker = new PolygonSchema();
  blocker.id = 'block-los';
  blocker.x = 2560;
  blocker.y = 1800;
  blocker.polygonType = 'PENTAGON';
  blocker.hp = 999;
  blocker.maxHp = 999;
  aiState.polygons.set('block-los', blocker);
  aiState.projectiles.clear();
  const enemySniper = aiWorld.spawnCampaignSpaceEnemy(aiState, {
    id: 'ai-sniper-los',
    archetypeId: 'FRANCOTIRADOR',
    x: 2420,
    y: 1800,
  });
  for (let i = 0; i < 6; i += 1) {
    aiWorld.stepEnemiesAI(aiState, aiProg, 50);
  }
  assert.equal(
    enemySniper.telegraphActive,
    false,
    'Francotirador no debe telegrafiar/disparar atravesando un bloque sólido'
  );

  console.log('=== 5. Prueba real Colyseus ArenaRoom: Nivel 1 + Reconexión con allowReconnection ===');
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
  assert.ok(addr && typeof addr === 'object');
  const wsUrl = `ws://127.0.0.1:${addr.port}`;

  try {
    const client = new ColyseusClient(wsUrl);
    const room = await client.create(ARENA_ROOM_NAME, {
      name: 'PilotoTest',
      stationMode: false,
      reconnectionGraceSeconds: 5,
      survivalTeamWipeDelayMs: 100,
    });

    await new Promise((r) => setTimeout(r, 120));
    const joinedState = room.state as unknown as ArenaRoomState;
    const joinedPlayer = joinedState.players.get(room.sessionId);
    assert.ok(joinedPlayer, 'Jugador debe existir en ArenaRoom');
    assert.equal(joinedPlayer.level, 1, 'Jugador en Supervivencia Online debe iniciar en Nivel 1');
    assert.equal(joinedPlayer.currentLevelXp, 0, 'XP inicial debe ser 0');
    assert.equal(joinedPlayer.currentEvolutionId, INITIAL_EVOLUTION_ID);

    room.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
    await new Promise((r) => setTimeout(r, 160));
    assert.equal(joinedState.phase, 'IN_GAME', 'La sala debe entrar en IN_GAME');
    assert.equal(joinedState.survivalWave.waveNumber, 1, 'Debe arrancar en Oleada 1');

    // Simular caída abrupta de red móvil y reconexión mediante reconnectionToken
    const reconnToken = room.reconnectionToken;
    assert.ok(reconnToken, 'Colyseus debe entregar reconnectionToken válido');
    // Cerrar socket abruptamente (no consentido)
    const rawWs = (
      room as unknown as {
        connection?: { transport?: { ws?: { close: (code?: number) => void } } };
      }
    ).connection?.transport?.ws;
    rawWs?.close(4001);
    await new Promise((r) => setTimeout(r, 180));

    const reconnected = await client.reconnect(reconnToken);
    await new Promise((r) => setTimeout(r, 150));
    const reconnState = reconnected.state as unknown as ArenaRoomState;
    const reconnPlayer = reconnState.players.get(reconnected.sessionId);
    assert.ok(reconnPlayer, 'Jugador debe conservar su asiento tras reconexión móvil');
    assert.equal(reconnPlayer.connected, true, 'Estado connected debe restaurarse a true');
    assert.equal(reconnPlayer.level, 1, 'Nivel debe mantenerse consistente tras reconexión');

    await reconnected.leave(true);
  } finally {
    await gameServer.gracefullyShutdown(false);
    httpServer.close();
  }

  console.log('✅ TODAS LAS PRUEBAS DE SUPERVIVENCIA ONLINE PASARON EXITOSAMENTE');
}

runTests().catch((err) => {
  console.error('❌ ERROR EN PRUEBAS:', err);
  process.exit(1);
});
