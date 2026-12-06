import assert from 'node:assert/strict';
import http from 'node:http';
import { Client } from '@colyseus/sdk';
import { ENEMY_ARCHETYPES } from '../shared/config/EnemyConfig';
import { SAFE_ZONE_CONFIG } from '../shared/config/SafeZoneConfig';
import { distanceBetween } from '../shared/math/GeometryMath';
import {
  ARENA_ROOM_NAME,
  PHASE1_MESSAGE_TYPES,
  type OnlineCombatEventInput,
  type OnlineCombatEventPayload,
} from '../shared/protocol/GameProtocol';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import { createHttpApp } from '../server/http/createHttpApp';
import { ServerPlayerProgression } from '../server/entities/ServerPlayerProgression';
import { ServerWorldSimulation } from '../server/entities/ServerWorldSimulation';
import {
  ArenaRoomState,
  PlayerEconomySchema,
  PlayerSchema,
} from '../server/schema/ArenaRoomState';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs: number = 8000,
  label: string = 'condition'
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await delay(25);
  }
  throw new Error(`Timeout esperando condición: ${label}`);
}

interface SimHarness {
  state: ArenaRoomState;
  world: ServerWorldSimulation;
  progression: ServerPlayerProgression;
  events: OnlineCombatEventInput[];
  addPlayer: (sessionId: string, x: number, y: number, hp?: number) => PlayerSchema;
  step: (ticks: number, deltaMs?: number) => void;
}

function createSimHarness(): SimHarness {
  const state = new ArenaRoomState();
  state.phase = 'IN_GAME';
  const world = new ServerWorldSimulation();
  world.markInitializedForCustomWorld();
  const events: OnlineCombatEventInput[] = [];

  const progression = new ServerPlayerProgression({
    onActionFeedback: () => {
      // No-op en pruebas unitarias
    },
    onCombatEvent: (ev) => {
      events.push(ev);
    },
    onPushEntitiesNear: (st, cx, cy, r, push, dmg, attacker) => {
      world.pushAndDamageEntitiesNear(st, cx, cy, r, push, dmg, attacker, progression);
    },
  });

  const addPlayer = (
    sessionId: string,
    x: number,
    y: number,
    hp: number = 120
  ): PlayerSchema => {
    const p = new PlayerSchema();
    p.economy = new PlayerEconomySchema();
    p.sessionId = sessionId;
    p.playerId = sessionId;
    p.name = `Pilot-${sessionId}`;
    p.x = x;
    p.y = y;
    p.vx = 0;
    p.vy = 0;
    p.connected = true;
    p.isDefeated = false;
    p.maxHp = hp;
    p.currentHp = hp;
    state.players.set(sessionId, p);
    progression.registerPlayer(p);
    return p;
  };

  const step = (ticks: number, deltaMs: number = 50): void => {
    for (let i = 0; i < ticks; i++) {
      state.players.forEach((p) => {
        progression.stepPlayerProgression(state, p, deltaMs, false);
      });
      world.stepEnemiesAI(state, progression, deltaMs);
      world.stepProjectilesAndCombat(state, progression, deltaMs);
    }
  };

  return { state, world, progression, events, addPlayer, step };
}

function runDeterministicSimulationTests(): void {
  console.log('--- PARTE A: PRUEBAS DETERMINISTAS DE IA ENEMIGA Y COMBATE EN SERVIDOR ---');

  // TEST 1 & 2: Detección fuera de Zona Segura + Transición PATROL -> CHASE -> COMBAT
  {
    const sim = createSimHarness();
    // Jugador lejos de la Zona Segura (centro 2100,2100, radio 270) -> (900, 900)
    const player = sim.addPlayer('p1', 900, 900);
    // Centinela Carmesí: detectionRadiusPx=660, fireRangePx=540
    // Empezamos fuera del rango de detección (dist = 800px) -> debe seguir en PATROL
    const scout = sim.world.spawnEnemyForSimulation(
      sim.state,
      'SENTINEL_SCOUT',
      1700,
      900,
      Math.PI
    );

    sim.step(2);
    assert.equal(
      scout.aiState,
      'PATROL',
      'Fuera del radio de detección (800px > 660px) el enemigo debe permanecer en PATROL'
    );

    // Acercamos al jugador dentro de detección (600px) pero fuera de fireRange (540px) -> CHASE
    player.x = scout.x - 600;
    player.y = scout.y;
    sim.step(2);
    assert.equal(
      scout.aiState,
      'CHASE',
      'Dentro de detectionRadius (600px) y fuera de fireRange (540px) debe transicionar a CHASE'
    );

    // Avanzamos simulación: el enemigo persigue al jugador y debe entrar en COMBAT al cruzar 540px
    let reachedCombat = false;
    for (let i = 0; i < 40; i++) {
      sim.step(1);
      if (scout.aiState === 'COMBAT') {
        reachedCombat = true;
        break;
      }
    }
    assert.equal(
      reachedCombat,
      true,
      'Al perseguir y entrar en rango de disparo debe transicionar CHASE -> COMBAT'
    );
    console.log('✓ Test 1 y 2: Detección fuera de Zona Segura y transición PATROL -> CHASE -> COMBAT');
  }

  // TEST 3 & 5: Disparo enemigo en rango + impacto reduce HP del jugador exactamente UNA vez
  {
    const sim = createSimHarness();
    const player = sim.addPlayer('p1', 900, 900, 100);
    const scout = sim.world.spawnEnemyForSimulation(
      sim.state,
      'SENTINEL_SCOUT',
      1260, // 360px de distancia (dentro de fireRange 540px)
      900,
      Math.PI // Ya mirando hacia el jugador
    );

    const expectedDamage = ENEMY_ARCHETYPES.SENTINEL_SCOUT.weapon.projectileSpec.damage;
    let firstShotEventSeen = false;
    let firstProjId: string | null = null;
    let damageEventCount = 0;

    for (let tick = 0; tick < 35; tick++) {
      const prevDamageEvents = sim.events.filter((e) => e.kind === 'PLAYER_DAMAGED').length;
      sim.step(1);

      if (!firstShotEventSeen) {
        const shotEv = sim.events.find((e) => e.kind === 'ENEMY_SHOT_FIRED');
        if (shotEv) {
          firstShotEventSeen = true;
          assert.equal(shotEv.enemyId, scout.id);
          assert.equal(shotEv.archetypeId, 'SENTINEL_SCOUT');
          sim.state.projectiles.forEach((proj, id) => {
            if (proj.faction === 'ENEMY' && !firstProjId) {
              firstProjId = id;
              assert.equal(proj.shape, 'DIAMOND');
            }
          });
        }
      }

      const nextDamageEvents = sim.events.filter((e) => e.kind === 'PLAYER_DAMAGED').length;
      if (nextDamageEvents > prevDamageEvents) {
        damageEventCount += nextDamageEvents - prevDamageEvents;
        // El proyectil impactado debe haberse eliminado inmediatamente tras el impacto
        assert(
          firstProjId !== null && !sim.state.projectiles.has(firstProjId),
          'El proyectil enemigo debe eliminarse inmediatamente tras impactar al jugador'
        );
        // Comprobar unos ticks adicionales que el mismo proyectil no vuelve a dañar
        const hpAfterHit = player.currentHp;
        assert.equal(
          hpAfterHit,
          100 - expectedDamage,
          `El impacto debe reducir exactamente ${expectedDamage} HP (esperado ${100 - expectedDamage}, actual ${hpAfterHit})`
        );
        // Avanzar 4 ticks (200ms < cooldown 1150ms): no debe haber segundo daño
        sim.step(4);
        assert.equal(
          player.currentHp,
          hpAfterHit,
          'Un mismo proyectil jamás debe aplicar daño duplicado'
        );
        break;
      }
    }

    assert.equal(firstShotEventSeen, true, 'El enemigo debe disparar dentro del rango de ataque');
    assert.equal(damageEventCount, 1, 'Debe registrarse exactamente 1 evento de daño por impacto');
    console.log('✓ Test 3 y 5: Disparo enemigo en rango e impacto con reducción exacta de HP (sin duplicados)');
  }

  // TEST 6 & 8: Protección de Zona Segura (no ataca, no entra, proyectiles interceptados) y reanudación al salir
  {
    const sim = createSimHarness();
    const cx = SAFE_ZONE_CONFIG.centerX;
    const cy = SAFE_ZONE_CONFIG.centerY;
    const safeR = SAFE_ZONE_CONFIG.radiusPx;

    // Jugador dentro de Zona Segura
    const player = sim.addPlayer('p1', cx + 100, cy, 100);
    // Enemigo justo fuera del perímetro de Zona Segura (dentro de detectionRadius respecto al jugador)
    const enemy = sim.world.spawnEnemyForSimulation(
      sim.state,
      'SENTINEL_SCOUT',
      cx + safeR + 95,
      cy,
      Math.PI
    );

    // Simular 2 segundos con jugador dentro de Zona Segura
    for (let i = 0; i < 40; i++) {
      sim.step(1);
      const enemyDistCenter = distanceBetween(enemy.x, enemy.y, cx, cy);
      assert(
        enemyDistCenter >= safeR + ENEMY_ARCHETYPES.SENTINEL_SCOUT.radius,
        `El enemigo no debe entrar en la Zona Segura (dist=${enemyDistCenter})`
      );
    }

    const shotsWhileSafe = sim.events.filter((e) => e.kind === 'ENEMY_SHOT_FIRED').length;
    assert.equal(
      shotsWhileSafe,
      0,
      'El enemigo NO debe disparar a un jugador protegido dentro de la Zona Segura'
    );
    assert.equal(player.currentHp, 100, 'El jugador en Zona Segura no debe recibir daño');
    assert.equal(enemy.aiState, 'PATROL', 'Con el jugador en Zona Segura el enemigo no entra en combate');

    // Probar intercepción de proyectil enemigo disparado hacia la Zona Segura
    const injectedId = sim.progression.spawnEnemyProjectile(
      sim.state,
      enemy.id,
      ENEMY_ARCHETYPES.SENTINEL_SCOUT,
      cx + safeR + 40,
      cy,
      Math.PI // hacia el centro de la Zona Segura
    );
    assert(injectedId !== null, 'Debe poder crearse el proyectil de prueba hacia la Zona Segura');
    sim.step(8);
    assert.equal(
      sim.state.projectiles.has(injectedId!),
      false,
      'El proyectil enemigo debe destruirse al impactar el borde de la Zona Segura'
    );
    assert(
      sim.events.some((e) => e.kind === 'SAFE_ZONE_INTERCEPTED'),
      'Debe emitirse SAFE_ZONE_INTERCEPTED al interceptar un proyectil enemigo en Zona Segura'
    );
    assert.equal(
      player.currentHp,
      100,
      'El jugador dentro de Zona Segura debe quedar intacto tras la intercepción'
    );

    // TEST 8: El jugador sale de la Zona Segura -> la IA reanuda detección y ataque
    player.x = enemy.x - 240;
    player.y = enemy.y;
    // Asegurar que la posición elegida está fuera de la Zona Segura
    if (distanceBetween(player.x, player.y, cx, cy) <= safeR + 20) {
      player.x = enemy.x + 240;
    }

    let resumedCombat = false;
    let resumedShot = false;
    for (let i = 0; i < 40; i++) {
      sim.step(1);
      if (sim.state.enemies.get(enemy.id)?.aiState === 'COMBAT') {
        resumedCombat = true;
      }
      if (sim.events.some((e) => e.kind === 'ENEMY_SHOT_FIRED')) {
        resumedShot = true;
        break;
      }
    }

    assert.equal(resumedCombat, true, 'Al salir de Zona Segura el enemigo debe entrar en COMBAT');
    assert.equal(resumedShot, true, 'Al salir de Zona Segura el enemigo debe reanudar sus disparos');
    console.log('✓ Test 6 y 8: Zona Segura protege al jugador, intercepta proyectiles y la IA reanuda ataque al salir');
  }

  // TEST 7: Los 5 arquetipos conservan sus comportamientos diferenciados de OFFLINE
  {
    // 7a. VANGUARD_STRIKER (Asaltante Solar): doble cañón simultáneo (2 proyectiles BOLT por disparo)
    {
      const sim = createSimHarness();
      sim.addPlayer('p1', 800, 800, 200);
      sim.world.spawnEnemyForSimulation(sim.state, 'VANGUARD_STRIKER', 1180, 800, Math.PI);

      let enemyProjCount = 0;
      for (let i = 0; i < 20; i++) {
        sim.step(1);
        const enemyProjs: Array<{ shape: string }> = [];
        sim.state.projectiles.forEach((p) => {
          if (p.faction === 'ENEMY') enemyProjs.push({ shape: p.shape });
        });
        if (enemyProjs.length >= 2) {
          enemyProjCount = enemyProjs.length;
          assert(enemyProjs.every((p) => p.shape === 'BOLT'));
          break;
        }
      }
      assert.equal(
        enemyProjCount,
        2,
        'Asaltante Solar debe disparar 2 proyectiles BOLT simultáneos (cañón doble)'
      );
    }

    // 7b. INTERCEPTOR_VELOZ: ráfaga de 3 disparos rápidos cada ~145ms + flanqueo veloz
    {
      const sim = createSimHarness();
      sim.addPlayer('p1', 800, 800, 200);
      const interceptor = sim.world.spawnEnemyForSimulation(
        sim.state,
        'INTERCEPTOR_VELOZ',
        1060,
        800,
        Math.PI
      );

      const seenProjIds = new Set<string>();
      const startY = interceptor.y;
      let maxLateralDrift = 0;

      // 18 ticks = 900ms (< cooldown de 1550ms, suficiente para los 3 dardos de la ráfaga)
      for (let i = 0; i < 18; i++) {
        sim.step(1);
        sim.state.projectiles.forEach((p, id) => {
          if (p.faction === 'ENEMY') seenProjIds.add(id);
        });
        maxLateralDrift = Math.max(maxLateralDrift, Math.abs(interceptor.y - startY));
      }

      assert.equal(
        seenProjIds.size,
        3,
        `Interceptor Veloz debe disparar una ráfaga de 3 proyectiles (observados=${seenProjIds.size})`
      );
      assert(
        maxLateralDrift > 25,
        `Interceptor Veloz debe flanquear lateralmente en combate (desplazamiento lateral=${maxLateralDrift.toFixed(1)}px)`
      );
    }

    // 7c. COLOSO_BLINDADO: avance pesado + proyectil HEXAGON de 24 DMG + reducción 20% armadura
    {
      const sim = createSimHarness();
      const player = sim.addPlayer('p1', 700, 800, 200);
      const colossus = sim.world.spawnEnemyForSimulation(
        sim.state,
        'COLOSO_BLINDADO',
        1180, // 480px (> idealCombatDistance 280px, dentro de fireRange 560px)
        800,
        Math.PI
      );

      const initialDist = distanceBetween(colossus.x, colossus.y, player.x, player.y);
      let sawHexShell = false;

      for (let i = 0; i < 30; i++) {
        sim.step(1);
        sim.state.projectiles.forEach((p) => {
          if (p.faction === 'ENEMY' && p.shape === 'HEXAGON') {
            sawHexShell = true;
            assert.equal(p.radius, Math.round(ENEMY_ARCHETYPES.COLOSO_BLINDADO.weapon.projectileSpec.radius));
          }
        });
      }

      const finalDist = distanceBetween(colossus.x, colossus.y, player.x, player.y);
      assert.equal(sawHexShell, true, 'Coloso Blindado debe disparar proyectil pesado HEXAGON');
      assert(
        finalDist < initialDist - 40,
        `Coloso Blindado debe avanzar presionando al objetivo (dist ${initialDist.toFixed(0)} -> ${finalDist.toFixed(0)})`
      );

      // Comprobar 20% de reducción de daño por blindaje
      const hpBefore = colossus.hp;
      const armorDmg = 50;
      // Simulamos un proyectil aliado de 50 DMG impactando al Coloso
      sim.progression.spawnEnemyProjectile(
        sim.state,
        colossus.id,
        ENEMY_ARCHETYPES.SENTINEL_SCOUT,
        colossus.x,
        colossus.y,
        0
      );
      // En su lugar probamos reducción con pushAndDamageEntitiesNear (daño 50 -> 40 efectivo con 20% blindaje)
      sim.world.pushAndDamageEntitiesNear(
        sim.state,
        colossus.x - 40,
        colossus.y,
        120,
        60,
        armorDmg,
        player,
        sim.progression
      );
      assert.equal(
        hpBefore - colossus.hp,
        Math.round(armorDmg * (1 - ENEMY_ARCHETYPES.COLOSO_BLINDADO.armorDamageReduction)),
        'Coloso Blindado debe aplicar su 20% de reducción de daño por blindaje'
      );
    }

    // 7d. FRANCOTIRADOR: kiting (retrocede si el jugador se acerca <430px) + telegrafía láser de 650ms antes del disparo rail
    {
      const sim = createSimHarness();
      const player = sim.addPlayer('p1', 800, 800, 200);
      const sniper = sim.world.spawnEnemyForSimulation(
        sim.state,
        'FRANCOTIRADOR',
        1120, // 320px (< minCombatDistance 430px -> debe retroceder y telegrafiar)
        800,
        Math.PI
      );

      const initialDist = distanceBetween(sniper.x, sniper.y, player.x, player.y);
      let sawTelegraphActive = false;
      let maxProgressBeforeShot = 0;
      let shotBeforeTelegraphFinished = false;
      let sawRailShot = false;

      for (let i = 0; i < 30; i++) {
        sim.step(1);
        const shotEvents = sim.events.filter((e) => e.kind === 'ENEMY_SHOT_FIRED');
        if (sniper.telegraphActive) {
          sawTelegraphActive = true;
          maxProgressBeforeShot = Math.max(maxProgressBeforeShot, sniper.telegraphProgress);
          if (shotEvents.length > 0 && sniper.telegraphProgress < 0.99) {
            shotBeforeTelegraphFinished = true;
          }
        }
        if (shotEvents.length > 0) {
          sim.state.projectiles.forEach((p) => {
            if (p.faction === 'ENEMY') {
              const speed = Math.hypot(p.vx, p.vy);
              if (speed >= 700 && p.shape === 'DIAMOND') {
                sawRailShot = true;
              }
            }
          });
          break;
        }
      }

      const finalDist = distanceBetween(sniper.x, sniper.y, player.x, player.y);
      assert.equal(sawTelegraphActive, true, 'Francotirador debe activar telegrafía láser antes de disparar');
      assert.equal(shotBeforeTelegraphFinished, false, 'Francotirador no debe disparar antes de completar la telegrafía de 650ms');
      assert(maxProgressBeforeShot > 0.5, `La telegrafía del Francotirador debe progresar suavemente (max=${maxProgressBeforeShot})`);
      assert.equal(sawRailShot, true, 'Francotirador debe disparar su proyectil rail rápido (>=700 px/s, DIAMOND)');
      assert.equal(sniper.telegraphActive, false, 'Al disparar, la telegrafía láser debe apagarse');
      assert(
        finalDist > initialDist + 20,
        `Francotirador debe mantener distancia / retroceder si el jugador está cerca (dist ${initialDist.toFixed(0)} -> ${finalDist.toFixed(0)})`
      );
    }

    // 7e. Parry Perfecto [E] refleja proyectil enemigo sin dañar al jugador
    {
      const sim = createSimHarness();
      const player = sim.addPlayer('p1', 900, 900, 100);
      const scout = sim.world.spawnEnemyForSimulation(sim.state, 'SENTINEL_SCOUT', 1100, 900, Math.PI);
      const projId = sim.progression.spawnEnemyProjectile(
        sim.state,
        scout.id,
        ENEMY_ARCHETYPES.SENTINEL_SCOUT,
        945,
        900,
        Math.PI // directo hacia p1
      );
      assert(projId !== null);
      sim.progression.activateParry(player);
      sim.step(3);

      assert.equal(player.currentHp, 100, 'Parry Perfecto debe anular el daño del proyectil enemigo');
      assert(
        sim.events.some((e) => e.kind === 'PARRY_PERFECT'),
        'Parry Perfecto sobre proyectil enemigo debe emitir PARRY_PERFECT'
      );
      const reflected = sim.state.projectiles.get(projId!);
      assert(reflected !== undefined, 'El proyectil reflejado debe continuar en vuelo hacia el enemigo');
      assert.equal(reflected!.faction, 'PLAYER', 'El proyectil reflejado debe cambiar a facción PLAYER');
      assert(reflected!.vx > 0, 'El proyectil reflejado debe invertir su velocidad de vuelta hacia el enemigo');
    }

    console.log('✓ Test 7: Los 5 arquetipos (Centinela, Asaltante Solar, Interceptor Veloz, Coloso Blindado, Francotirador) + Parry Perfecto verificados');
  }
}

interface LiveEnemy {
  id: string;
  archetypeId: string;
  x: number;
  y: number;
  aiState: string;
  telegraphActive: boolean;
  hp: number;
}

interface LiveProjectile {
  id: string;
  ownerSessionId: string;
  faction: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  shape: string;
}

interface LivePlayer {
  sessionId: string;
  x: number;
  y: number;
  currentHp: number;
  maxHp: number;
}

interface LiveState {
  roomCode: string;
  phase: string;
  players: Map<string, LivePlayer>;
  enemies: Map<string, LiveEnemy>;
  projectiles: Map<string, LiveProjectile>;
}

async function runLiveMultiClientEnemySyncTest(): Promise<void> {
  console.log('--- PARTE B: PRUEBA EN VIVO CON COLYSEUS (2 CLIENTES SINCRONIZADOS) ---');

  const baseConfig = loadServerConfig();
  const testConfig = {
    ...baseConfig,
    port: 0,
    standaloneServer: true,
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
  assert(address && typeof address === 'object', 'Puerto de prueba inválido');
  const wsUrl = `ws://127.0.0.1:${address.port}`;

  const clientA = new Client(wsUrl);
  const clientB = new Client(wsUrl);

  try {
    const roomA = await clientA.create<LiveState>(ARENA_ROOM_NAME, { name: 'AlphaScout' });
    await waitForCondition(() => Boolean(roomA.state?.roomCode), 3000, 'roomA creada');

    const roomB = await clientB.joinById<LiveState>(roomA.roomId, { name: 'BravoObserver' });
    await waitForCondition(
      () => roomA.state.players.size === 2 && roomB.state.players.size === 2,
      3000,
      'ambos clientes en sala'
    );

    const eventsA: OnlineCombatEventPayload[] = [];
    const eventsB: OnlineCombatEventPayload[] = [];
    roomA.onMessage(PHASE1_MESSAGE_TYPES.MATCH_STARTED, () => {});
    roomB.onMessage(PHASE1_MESSAGE_TYPES.MATCH_STARTED, () => {});
    roomA.onMessage(PHASE1_MESSAGE_TYPES.COMBAT_EVENT, (ev: OnlineCombatEventPayload) => {
      eventsA.push(ev);
    });
    roomB.onMessage(PHASE1_MESSAGE_TYPES.COMBAT_EVENT, (ev: OnlineCombatEventPayload) => {
      eventsB.push(ev);
    });

    // Iniciar partida
    roomA.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
    await waitForCondition(
      () => roomA.state.phase === 'IN_GAME' && roomB.state.phase === 'IN_GAME',
      3000,
      'fase IN_GAME'
    );

    // Esperar 600ms con ambos jugadores dentro de Zona Segura -> cero disparos enemigos
    await delay(600);
    assert.equal(
      eventsA.filter((e) => e.kind === 'ENEMY_SHOT_FIRED').length,
      0,
      'Ningún enemigo debe disparar mientras los jugadores permanecen en la Zona Segura'
    );

    // Localizar el enemigo más cercano en la arena y mover a Alpha hacia él saliendo de la Zona Segura
    let targetEnemyId = '';
    let minEnemyDist = Number.POSITIVE_INFINITY;
    const pAInitial = roomA.state.players.get(roomA.sessionId)!;
    roomA.state.enemies.forEach((enemy, id) => {
      const d = distanceBetween(pAInitial.x, pAInitial.y, enemy.x, enemy.y);
      if (d < minEnemyDist) {
        minEnemyDist = d;
        targetEnemyId = id;
      }
    });
    assert(targetEnemyId.length > 0, 'Debe existir al menos un enemigo activo en la sala');

    let seq = 1;
    let bothClientsSawEnemyProjectile = false;
    let bothClientsSawAlertedEnemy = false;
    let clientATookDamageSyncedToBoth = false;
    const seenEnemyProjIdsA = new Set<string>();
    const seenEnemyProjIdsB = new Set<string>();

    const startLoop = Date.now();
    while (Date.now() - startLoop < 14000) {
      const pA = roomA.state.players.get(roomA.sessionId);
      const targetEnemy = roomA.state.enemies.get(targetEnemyId);
      if (pA && targetEnemy) {
        const dx = targetEnemy.x - pA.x;
        const dy = targetEnemy.y - pA.y;
        const dist = Math.hypot(dx, dy) || 1;
        // Acercarse hasta ~260px para provocar COMBAT directo sin chocar enseguida
        const moveX = dist > 260 ? dx / dist : 0;
        const moveY = dist > 260 ? dy / dist : 0;
        roomA.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
          seq: seq++,
          moveX,
          moveY,
          aimAngle: Math.atan2(dy, dx),
          isPrimaryFirePressed: false,
        });
      }

      // Observar estados sincronizados en A y B
      let alertedA = false;
      let alertedB = false;
      roomA.state.enemies.forEach((e) => {
        if (e.aiState === 'CHASE' || e.aiState === 'COMBAT') alertedA = true;
      });
      roomB.state.enemies.forEach((e) => {
        if (e.aiState === 'CHASE' || e.aiState === 'COMBAT') alertedB = true;
      });
      if (alertedA && alertedB) {
        bothClientsSawAlertedEnemy = true;
      }

      roomA.state.projectiles.forEach((p, id) => {
        if (p.faction === 'ENEMY') seenEnemyProjIdsA.add(id);
      });
      roomB.state.projectiles.forEach((p, id) => {
        if (p.faction === 'ENEMY') seenEnemyProjIdsB.add(id);
      });

      for (const id of seenEnemyProjIdsA) {
        if (seenEnemyProjIdsB.has(id)) {
          bothClientsSawEnemyProjectile = true;
          break;
        }
      }

      const hpOnA = roomA.state.players.get(roomA.sessionId)?.currentHp ?? 100;
      const maxHpOnA = roomA.state.players.get(roomA.sessionId)?.maxHp ?? 100;
      const hpOnB = roomB.state.players.get(roomA.sessionId)?.currentHp ?? 100;
      if (hpOnA < maxHpOnA && hpOnB === hpOnA) {
        clientATookDamageSyncedToBoth = true;
      }

      if (
        bothClientsSawAlertedEnemy &&
        bothClientsSawEnemyProjectile &&
        clientATookDamageSyncedToBoth
      ) {
        break;
      }

      await delay(50);
    }

    assert.equal(
      bothClientsSawAlertedEnemy,
      true,
      'Tanto Cliente A como Cliente B deben recibir la transición de estado IA del enemigo (CHASE/COMBAT)'
    );
    assert.equal(
      bothClientsSawEnemyProjectile,
      true,
      'Tanto Cliente A como Cliente B deben ver sincronizado el mismo proyectil enemigo (faction=ENEMY)'
    );
    assert(
      eventsA.some((e) => e.kind === 'ENEMY_SHOT_FIRED') &&
        eventsB.some((e) => e.kind === 'ENEMY_SHOT_FIRED'),
      'Ambos clientes deben recibir el evento autoritativo ENEMY_SHOT_FIRED'
    );
    assert.equal(
      clientATookDamageSyncedToBoth,
      true,
      'El daño aplicado por enemigos al jugador A debe sincronizarse en ambos clientes'
    );

    // El jugador B nunca salió de la Zona Segura -> debe mantener 100% HP
    const playerBState = roomB.state.players.get(roomB.sessionId)!;
    assert.equal(
      playerBState.currentHp,
      playerBState.maxHp,
      'El jugador B en Zona Segura debe mantener su salud intacta durante el combate del jugador A'
    );

    console.log(
      `✓ Test 4 (Live Colyseus 2 clientes): Enemigos detectan, persiguen, disparan y sincronizan proyectiles (A=${seenEnemyProjIdsA.size}, B=${seenEnemyProjIdsB.size}) y daño en ambos clientes`
    );

    await roomA.leave(true);
    await roomB.leave(true);
  } finally {
    await gameServer.gracefullyShutdown(false);
  }
}

async function main(): Promise<void> {
  runDeterministicSimulationTests();
  await runLiveMultiClientEnemySyncTest();
  console.log('\n✅ TODAS LAS PRUEBAS DE IA ENEMIGA Y COMBATE ONLINE PASARON CORRECTAMENTE');
}

main().catch((err) => {
  console.error('❌ FALLO EN PRUEBAS DE IA ENEMIGA ONLINE:', err);
  process.exit(1);
});
