import assert from 'node:assert/strict';
import http from 'node:http';
import { Client } from '@colyseus/sdk';
import { ENEMY_ARCHETYPES } from '../shared/config/EnemyConfig';
import { EVOLUTION_DEFINITIONS } from '../shared/config/EvolutionConfig';
import { POLYGON_ARCHETYPES } from '../shared/config/PolygonConfig';
import {
  HANGAR_BAYS,
  PASSIVE_BAY_REPAIR_PERCENT_PER_SEC,
  PILOT_BASE_MAX_HP,
  STATION_CENTER_X,
  STATION_CENTER_Y,
  STATION_HULL_RECT,
  STATION_TARGET_WORLD_HEIGHT,
  STATION_TARGET_WORLD_WIDTH,
} from '../shared/config/SpaceStationConfig';
import {
  isCircleExcludedFromStationHull,
  isPointInsideStationHull,
} from '../shared/math/StationCollisionMath';
import {
  ARENA_ROOM_NAME,
  PHASE1_MESSAGE_TYPES,
  type EmbarkResultPayload,
  type OnlineCombatEventInput,
  type RoomErrorPayload,
} from '../shared/protocol/GameProtocol';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import { createHttpApp } from '../server/http/createHttpApp';
import {
  isPlayerProtectedFromExteriorThreat,
  ServerPlayerProgression,
  syncActiveHealthToHud,
} from '../server/entities/ServerPlayerProgression';
import {
  computeHangarBaySpawnPosition,
} from '../server/entities/ServerPlayerSimulation';
import { ServerWorldSimulation } from '../server/entities/ServerWorldSimulation';
import { validateToggleEmbarkPayload } from '../server/rooms/ArenaRoom';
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
  timeoutMs: number = 5000,
  label: string = 'condition'
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await delay(25);
  }
  throw new Error(`Timeout esperando condición: ${label}`);
}

function createTestStationState(): ArenaRoomState {
  const state = new ArenaRoomState();
  state.phase = 'IN_GAME';
  state.worldWidth = STATION_TARGET_WORLD_WIDTH;
  state.worldHeight = STATION_TARGET_WORLD_HEIGHT;
  state.safeZoneCenterX = STATION_CENTER_X;
  state.safeZoneCenterY = STATION_CENTER_Y;
  state.stationLayoutActive = true;
  return state;
}

function createTestPlayer(
  sessionId: string,
  bayIndex: number,
  shipMaxHp: number = 200
): PlayerSchema {
  const player = new PlayerSchema();
  const spawn = computeHangarBaySpawnPosition(bayIndex);
  player.sessionId = sessionId;
  player.name = `Pilot_${sessionId}`;
  player.assignedBayIndex = bayIndex;
  player.controlMode = 'SHIP';
  player.isShipDocked = false;
  player.x = spawn.x;
  player.y = spawn.y;
  player.hullRotation = spawn.initialAngle;
  player.aimAngle = spawn.initialAngle;
  player.shipX = spawn.x;
  player.shipY = spawn.y;
  player.shipRotation = spawn.initialAngle;
  player.shipMaxHp = shipMaxHp;
  player.shipCurrentHp = shipMaxHp;
  player.pilotMaxHp = PILOT_BASE_MAX_HP;
  player.pilotCurrentHp = PILOT_BASE_MAX_HP;
  player.maxHp = shipMaxHp;
  player.currentHp = shipMaxHp;
  player.connected = true;
  player.economy = new PlayerEconomySchema();
  return player;
}

// ============================================================================
// PARTE A — PRUEBAS UNITARIAS DETERMINISTAS DE SIMULACIÓN DEL SERVIDOR
// ============================================================================

function runDeterministicServerTests(): void {
  console.log('\n--- PARTE A: PRUEBAS DETERMINISTAS DE SIMULACIÓN DEL SERVIDOR ---');

  // A1. Validación anti-manipulación de PLAYER_TOGGLE_EMBARK
  assert.deepEqual(validateToggleEmbarkPayload(undefined), {
    ok: true,
    action: 'TOGGLE',
  });
  assert.deepEqual(validateToggleEmbarkPayload({}), {
    ok: true,
    action: 'TOGGLE',
  });
  assert.deepEqual(validateToggleEmbarkPayload({ action: 'DISEMBARK' }), {
    ok: true,
    action: 'DISEMBARK',
  });
  assert.deepEqual(validateToggleEmbarkPayload({ action: 'EMBARK' }), {
    ok: true,
    action: 'EMBARK',
  });
  const forgedPayloads: unknown[] = [
    'TOGGLE',
    42,
    ['DISEMBARK'],
    { action: 'TELEPORT' },
    { action: 'DISEMBARK', assignedBayIndex: 3 },
    { bayIndex: 0 },
    { x: 2430, y: 3980 },
    { controlMode: 'PILOT' },
    { isShipDocked: true },
    { shipCurrentHp: 9999 },
    { pilotCurrentHp: 9999 },
  ];
  for (const payload of forgedPayloads) {
    assert.equal(
      validateToggleEmbarkPayload(payload).ok,
      false,
      `Payload manipulado debería rechazarse: ${JSON.stringify(payload)}`
    );
  }
  console.log('✓ A1. validateToggleEmbarkPayload rechaza todos los payloads manipulados');

  // A2. Salud independiente Nave/Piloto, HUD compatible y bloqueo de armas en modo PILOTO
  {
    const combatEvents: OnlineCombatEventInput[] = [];
    const progression = new ServerPlayerProgression({
      onActionFeedback: () => {},
      onCombatEvent: (ev) => combatEvents.push(ev),
    });
    const state = createTestStationState();
    const player = createTestPlayer('p-health', 0, 200);
    // Colocar la nave fuera del casco para recibir daño exterior
    player.x = 5200;
    player.y = 3200;
    player.shipX = 5200;
    player.shipY = 3200;
    state.players.set(player.sessionId, player);
    progression.registerPlayer(player);

    const damagedShip = progression.applyDamageToPlayer(
      state,
      player,
      45,
      'Centinela Exterior',
      { damageOrigin: 'EXTERIOR' }
    );
    assert.equal(damagedShip, true);
    assert.equal(player.shipCurrentHp, 155);
    assert.equal(player.currentHp, 155);
    assert.equal(player.pilotCurrentHp, PILOT_BASE_MAX_HP);
    assert.equal(player.pilotMaxHp, PILOT_BASE_MAX_HP);

    // Simular desembarque en bahía 0 -> modo PILOTO
    const bay0 = HANGAR_BAYS[0];
    player.controlMode = 'PILOT';
    player.isShipDocked = true;
    player.shipX = bay0.shipX;
    player.shipY = bay0.shipY;
    player.x = 2480; // Reactor
    player.y = 2500;
    syncActiveHealthToHud(player);
    assert.equal(player.currentHp, PILOT_BASE_MAX_HP);
    assert.equal(player.maxHp, PILOT_BASE_MAX_HP);

    // Una amenaza EXTERIOR no puede dañar al piloto dentro de la estación
    const blockedExterior = progression.applyDamageToPlayer(
      state,
      player,
      30,
      'Disparo Exterior',
      { damageOrigin: 'EXTERIOR' }
    );
    assert.equal(blockedExterior, false);
    assert.equal(player.pilotCurrentHp, PILOT_BASE_MAX_HP);

    // Una futura INVASIÓN INTERIOR sí daña al piloto sin tocar la nave
    const interiorHit = progression.applyDamageToPlayer(
      state,
      player,
      25,
      'Infiltrador de Casco',
      { damageOrigin: 'INTERIOR_INVASION' }
    );
    assert.equal(interiorHit, true);
    assert.equal(player.pilotCurrentHp, PILOT_BASE_MAX_HP - 25);
    assert.equal(player.currentHp, PILOT_BASE_MAX_HP - 25);
    assert.equal(player.shipCurrentHp, 155, 'El daño al piloto nunca debe afectar a shipCurrentHp');

    // En modo PILOTO las armas de nave, Parry y habilidad especial no se ejecutan
    const shotsBefore = player.shotsFiredCount;
    progression.stepPlayerProgression(state, player, 100, true);
    assert.equal(player.shotsFiredCount, shotsBefore);
    progression.activateParry(player);
    assert.equal(player.parryStatus, 'READY');
    progression.activateSpecialAbility(state, player);
    assert.notEqual(player.abilityStatus, 'ACTIVE');

    // Volver a modo NAVE y verificar compatibilidad HUD y evolución independiente del piloto
    player.controlMode = 'SHIP';
    player.isShipDocked = false;
    syncActiveHealthToHud(player);
    assert.equal(player.currentHp, 155);
    assert.equal(player.maxHp, 200);

    // Subir nivel y elegir una evolución de Tier 1: escala shipMaxHp sin tocar pilotMaxHp/pilotCurrentHp
    player.level = 10;
    progression.refreshEvolutionAvailability(player);
    const tier1 = EVOLUTION_DEFINITIONS.find(
      (def) => def.previousEvolutionId === player.currentEvolutionId
    );
    assert(tier1, 'Debe existir una evolución Tier 1 válida');
    const evoResult = progression.selectEvolution(player, tier1.id);
    assert.equal(evoResult.accepted, true);
    assert.equal(player.shipMaxHp, tier1.maxHealth);
    assert.equal(player.maxHp, tier1.maxHealth);
    assert.equal(player.pilotMaxHp, PILOT_BASE_MAX_HP);
    assert.equal(
      player.pilotCurrentHp,
      PILOT_BASE_MAX_HP - 25,
      'Evolucionar la nave no debe alterar la vida del piloto'
    );
  }
  console.log(
    '✓ A2. Salud independiente Nave/Piloto, HUD compatible, evolución y separación exterior/interior'
  );

  // A3. Separación explícita entre STATION_HULL_RECT y SAFE_ZONE_CONFIG
  {
    const stateStation = createTestStationState();
    const bay0Player = createTestPlayer('p-bay0', 0);
    // Hangar Bahía 0 (2430, 3980) está dentro de STATION_HULL_RECT pero a > 1000 px del centro (3200, 3200)
    assert.equal(isPointInsideStationHull(bay0Player.x, bay0Player.y), true);
    assert.equal(isPlayerProtectedFromExteriorThreat(stateStation, bay0Player), true);

    // Nave fuera del casco y fuera de SAFE_ZONE_CONFIG -> vulnerable a amenazas exteriores
    bay0Player.x = 5200;
    bay0Player.y = 5200;
    assert.equal(isPlayerProtectedFromExteriorThreat(stateStation, bay0Player), false);

    // En sala clásica (stationLayoutActive=false), sigue rigiendo SAFE_ZONE_CONFIG circular
    const stateLegacy = new ArenaRoomState();
    assert.equal(stateLegacy.stationLayoutActive, false);
    const legacyPlayer = createTestPlayer('p-legacy', 0);
    legacyPlayer.x = stateLegacy.safeZoneCenterX + 100;
    legacyPlayer.y = stateLegacy.safeZoneCenterY;
    assert.equal(isPlayerProtectedFromExteriorThreat(stateLegacy, legacyPlayer), true);
    legacyPlayer.x = stateLegacy.safeZoneCenterX + stateLegacy.safeZoneRadius + 150;
    assert.equal(isPlayerProtectedFromExteriorThreat(stateLegacy, legacyPlayer), false);
  }
  console.log('✓ A3. Separación STATION_HULL_RECT vs SAFE_ZONE_CONFIG verificada');

  // A4. Exclusión estricta del perímetro rectangular STATION_HULL_RECT (spawns, IA, empuje y proyectiles)
  {
    const combatEvents: OnlineCombatEventInput[] = [];
    const progression = new ServerPlayerProgression({
      onActionFeedback: () => {},
      onCombatEvent: (ev) => combatEvents.push(ev),
    });
    const world = new ServerWorldSimulation();
    const state = createTestStationState();
    const pilotInside = createTestPlayer('p-inside', 2);
    pilotInside.controlMode = 'PILOT';
    pilotInside.isShipDocked = true;
    pilotInside.x = 3200;
    pilotInside.y = 3200;
    syncActiveHealthToHud(pilotInside);
    state.players.set(pilotInside.sessionId, pilotInside);
    progression.registerPlayer(pilotInside);

    world.initializeWorldOnce(state);
    assert(state.polygons.size > 0, 'Debe haber polígonos iniciales');
    assert(state.enemies.size > 0, 'Debe haber enemigos iniciales');

    const assertAllExteriorEntitiesOutsideHull = (phaseLabel: string): void => {
      state.polygons.forEach((poly) => {
        const spec = POLYGON_ARCHETYPES[poly.polygonType as keyof typeof POLYGON_ARCHETYPES];
        const radius = spec?.radius ?? 24;
        assert.equal(
          isCircleExcludedFromStationHull(poly.x, poly.y, radius, 0),
          false,
          `[${phaseLabel}] Polígono ${poly.id} invadió STATION_HULL_RECT en (${poly.x}, ${poly.y})`
        );
      });
      state.enemies.forEach((enemy) => {
        const spec = ENEMY_ARCHETYPES[enemy.archetypeId as keyof typeof ENEMY_ARCHETYPES];
        const radius = spec?.radius ?? 26;
        assert.equal(
          isCircleExcludedFromStationHull(enemy.x, enemy.y, radius, 0),
          false,
          `[${phaseLabel}] Enemigo ${enemy.id} invadió STATION_HULL_RECT en (${enemy.x}, ${enemy.y})`
        );
      });
    };

    assertAllExteriorEntitiesOutsideHull('spawn inicial');

    // Simular 80 ticks (4 segundos) de deriva de polígonos e IA de enemigos
    for (let i = 0; i < 80; i++) {
      world.stepWorld(state, 50);
      assertAllExteriorEntitiesOutsideHull(`tick ${i + 1}`);
    }

    // Probar empuje violento (Parry/EMP) intentando meter un enemigo dentro del casco oeste
    const firstEnemy = Array.from(state.enemies.values())[0];
    assert(firstEnemy, 'Debe existir al menos un enemigo');
    const enemyRadius =
      ENEMY_ARCHETYPES[firstEnemy.archetypeId as keyof typeof ENEMY_ARCHETYPES]?.radius ?? 26;
    firstEnemy.x = STATION_HULL_RECT.minX - enemyRadius - 40;
    firstEnemy.y = STATION_CENTER_Y;
    world.pushAndDamageEntitiesNear(
      state,
      firstEnemy.x - 100,
      firstEnemy.y,
      260,
      500,
      0,
      pilotInside,
      progression
    );
    assert.equal(
      isCircleExcludedFromStationHull(firstEnemy.x, firstEnemy.y, enemyRadius, 0),
      false,
      'Un empuje hacia el casco nunca puede introducir enemigos dentro de STATION_HULL_RECT'
    );

    // Probar proyectil enemigo exterior disparado hacia las 4 caras del casco -> interceptado
    const hullTestOrigins = [
      { x: STATION_HULL_RECT.minX - 45, y: 3200, angle: 0 }, // Cara Oeste -> Este
      { x: STATION_HULL_RECT.maxX + 45, y: 3200, angle: Math.PI }, // Cara Este -> Oeste
      { x: 3200, y: STATION_HULL_RECT.minY - 45, angle: Math.PI / 2 }, // Cara Norte -> Sur
      { x: 3200, y: STATION_HULL_RECT.maxY + 45, angle: -Math.PI / 2 }, // Cara Sur -> Norte
    ];

    const interceptedBefore = combatEvents.filter(
      (e) => e.kind === 'STATION_HULL_INTERCEPTED'
    ).length;

    for (const origin of hullTestOrigins) {
      progression.spawnEnemyProjectile(
        state,
        'enemy-hull-test',
        ENEMY_ARCHETYPES.SENTINEL_SCOUT,
        origin.x,
        origin.y,
        origin.angle
      );
    }

    for (let i = 0; i < 6; i++) {
      world.stepWorld(state, 50);
      world.stepProjectilesAndCombat(state, progression, 50);
    }

    const interceptedAfter = combatEvents.filter(
      (e) => e.kind === 'STATION_HULL_INTERCEPTED'
    ).length;
    assert.equal(
      interceptedAfter - interceptedBefore,
      4,
      'Los 4 proyectiles exteriores hacia las 4 caras del casco deben ser interceptados'
    );
    assert.equal(
      pilotInside.pilotCurrentHp,
      PILOT_BASE_MAX_HP,
      'El piloto dentro de la estación no debe sufrir daño por proyectiles exteriores'
    );
  }
  console.log(
    '✓ A4. Exclusión rectangular STATION_HULL_RECT (spawns, IA, empuje y 4 caras de proyectiles)'
  );

  // A5. Reparación pasiva de nave acoplada (+1.5 %/s) con múltiples tamaños de delta
  {
    const deltaCases = [
      { label: '16ms (60Hz)', deltaMs: 16, steps: 625 }, // 10 000 ms
      { label: '50ms (20Hz)', deltaMs: 50, steps: 200 }, // 10 000 ms
      { label: '100ms (10Hz)', deltaMs: 100, steps: 100 }, // 10 000 ms
      { label: '1000ms (1Hz)', deltaMs: 1000, steps: 10 }, // 10 000 ms
      { label: '10000ms (salto)', deltaMs: 10000, steps: 1 }, // 10 000 ms
    ];

    const expectedGain10s = Math.round(
      200 * (PASSIVE_BAY_REPAIR_PERCENT_PER_SEC / 100) * 10
    ); // 30 HP exactos

    for (const testCase of deltaCases) {
      const progression = new ServerPlayerProgression({
        onActionFeedback: () => {},
        onCombatEvent: () => {},
      });
      const player = createTestPlayer(`p-repair-${testCase.deltaMs}`, 1, 200);
      player.shipCurrentHp = 100;
      player.currentHp = 100;
      player.controlMode = 'PILOT';
      player.isShipDocked = true;
      // Piloto caminando lejos en el Reactor (2480, 2500) mientras la nave repara en Bahía 1
      player.x = 2480;
      player.y = 2500;
      syncActiveHealthToHud(player);
      progression.registerPlayer(player);

      for (let i = 0; i < testCase.steps; i++) {
        progression.stepPassiveBayRepair(player, testCase.deltaMs);
      }

      assert.equal(
        player.shipCurrentHp,
        100 + expectedGain10s,
        `Reparación pasiva con delta ${testCase.label} debe recuperar exactamente +${expectedGain10s} HP`
      );
      // Mientras está en modo PILOTO, currentHp sigue mostrando la vida del piloto
      assert.equal(player.currentHp, PILOT_BASE_MAX_HP);
    }

    // Verificar tope en shipMaxHp y que NO repara si isShipDocked === false
    const progression = new ServerPlayerProgression({
      onActionFeedback: () => {},
      onCombatEvent: () => {},
    });
    const dockedNearMax = createTestPlayer('p-cap', 0, 200);
    dockedNearMax.shipCurrentHp = 195;
    dockedNearMax.currentHp = 195;
    dockedNearMax.isShipDocked = true;
    progression.registerPlayer(dockedNearMax);
    progression.stepPassiveBayRepair(dockedNearMax, 10000);
    assert.equal(dockedNearMax.shipCurrentHp, 200, 'Debe respetar tope shipMaxHp');

    const undocked = createTestPlayer('p-undocked', 0, 200);
    undocked.shipCurrentHp = 100;
    undocked.currentHp = 100;
    undocked.isShipDocked = false;
    progression.registerPlayer(undocked);
    progression.stepPassiveBayRepair(undocked, 10000);
    assert.equal(undocked.shipCurrentHp, 100, 'Sin estar acoplada NO debe reparar pasivamente');
  }
  console.log(
    '✓ A5. Reparación pasiva (+1.5%/s) exacta con deltas de 16ms, 50ms, 100ms, 1000ms y 10000ms'
  );
}

// ============================================================================
// PARTE B — PRUEBAS DE INTEGRACIÓN EN VIVO CON SERVIDOR COLYSEUS (8 BAHÍAS)
// ============================================================================

interface RawStage2Player {
  sessionId: string;
  name: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  isHost: boolean;
  connected: boolean;
  currentHp: number;
  maxHp: number;
  controlMode: string;
  assignedBayIndex: number;
  isShipDocked: boolean;
  shipCurrentHp: number;
  shipMaxHp: number;
  pilotCurrentHp: number;
  pilotMaxHp: number;
  shipX: number;
  shipY: number;
  shipRotation: number;
  lastProcessedSeq: number;
}

interface RawStage2State {
  roomCode: string;
  phase: string;
  hostSessionId: string;
  maxPlayers: number;
  worldWidth: number;
  worldHeight: number;
  stationLayoutActive: boolean;
  players: Map<string, RawStage2Player>;
  polygons: Map<string, { id: string; polygonType: string; x: number; y: number }>;
  enemies: Map<string, { id: string; archetypeId: string; x: number; y: number }>;
}

async function runLiveColyseusStationSuite(): Promise<void> {
  console.log('\n--- PARTE B: PRUEBAS EN VIVO CON SERVIDOR COLYSEUS (AEGIS-HEX) ---');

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
  const address = httpServer.address();
  assert(address && typeof address === 'object', 'Puerto de prueba inválido');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const wsUrl = `ws://127.0.0.1:${address.port}`;

  const activeRooms: Array<{ leave: (consented?: boolean) => Promise<number> }> = [];

  try {
    // B1. Conexión simultánea de 8 jugadores (Anfitrión + 7 clientes) con bahías únicas 0..7
    const hostClient = new Client(wsUrl);
    const hostRoom = await hostClient.create<RawStage2State>(ARENA_ROOM_NAME, {
      name: 'HostBay0',
      stationMode: true,
    });
    activeRooms.push(hostRoom);

    await waitForCondition(
      () => Boolean(hostRoom.state?.roomCode) && hostRoom.state.players.size === 1,
      4000,
      'estado inicial del anfitrión en modo estación'
    );

    assert.equal(hostRoom.state.stationLayoutActive, true);
    assert.equal(hostRoom.state.worldWidth, STATION_TARGET_WORLD_WIDTH);
    assert.equal(hostRoom.state.worldHeight, STATION_TARGET_WORLD_HEIGHT);
    assert.equal(hostRoom.state.maxPlayers, 8);

    const roomCode = hostRoom.state.roomCode;
    const roomId = hostRoom.roomId;

    const memberRooms: Array<typeof hostRoom> = [hostRoom];
    for (let i = 1; i < 8; i++) {
      const c = new Client(wsUrl);
      const r = await c.joinById<RawStage2State>(roomId, { name: `Pilot_${i}` });
      activeRooms.push(r);
      memberRooms.push(r);
    }

    await waitForCondition(
      () => hostRoom.state.players.size === 8,
      5000,
      '8 jugadores conectados simultáneamente'
    );

    const assignedBays = new Set<number>();
    hostRoom.state.players.forEach((p) => {
      assert(
        p.assignedBayIndex >= 0 && p.assignedBayIndex < 8,
        `assignedBayIndex fuera de rango: ${p.assignedBayIndex}`
      );
      assert.equal(
        assignedBays.has(p.assignedBayIndex),
        false,
        `Bahía duplicada detectada: ${p.assignedBayIndex}`
      );
      assignedBays.add(p.assignedBayIndex);

      const expectedBay = HANGAR_BAYS[p.assignedBayIndex];
      assert.equal(p.controlMode, 'SHIP');
      assert.equal(p.isShipDocked, false);
      assert.equal(p.x, expectedBay.shipX);
      assert.equal(p.y, expectedBay.shipY);
      assert.equal(p.shipX, expectedBay.shipX);
      assert.equal(p.shipY, expectedBay.shipY);
      assert.equal(p.currentHp, p.shipCurrentHp);
      assert.equal(p.maxHp, p.shipMaxHp);
      assert.equal(p.pilotMaxHp, PILOT_BASE_MAX_HP);
      assert.equal(p.pilotCurrentHp, PILOT_BASE_MAX_HP);
    });
    assert.equal(assignedBays.size, 8, 'Las 8 bahías 0..7 deben estar asignadas sin duplicados');

    // Verificar que los polígonos y enemigos de la sala en vivo respetan STATION_HULL_RECT
    hostRoom.state.polygons.forEach((poly) => {
      const r = POLYGON_ARCHETYPES[poly.polygonType as keyof typeof POLYGON_ARCHETYPES]?.radius ?? 24;
      assert.equal(isCircleExcludedFromStationHull(poly.x, poly.y, r, 0), false);
    });
    hostRoom.state.enemies.forEach((enemy) => {
      const r = ENEMY_ARCHETYPES[enemy.archetypeId as keyof typeof ENEMY_ARCHETYPES]?.radius ?? 26;
      assert.equal(isCircleExcludedFromStationHull(enemy.x, enemy.y, r, 0), false);
    });
    console.log(
      '✓ B1. 8 jugadores conectados con bahías únicas 0..7, spawns exactos y casco respetado'
    );

    // B2. Rechazo del 9.º jugador (ROOM_FULL) vía HTTP resolve y vía joinById directo
    const resolveFullRes = await fetch(`${baseUrl}/api/rooms/resolve/${roomCode}`);
    assert.equal(resolveFullRes.status, 409);
    const resolveFullJson = (await resolveFullRes.json()) as RoomErrorPayload;
    assert.equal(resolveFullJson.code, 'ROOM_FULL');

    let ninthRejected = false;
    try {
      const client9 = new Client(wsUrl);
      const r9 = await client9.joinById(roomId, { name: 'NinthPlayer' });
      await r9.leave(true);
    } catch {
      ninthRejected = true;
    }
    assert.equal(ninthRejected, true, 'El 9.º jugador debe ser rechazado con ROOM_FULL');
    assert.equal(hostRoom.state.players.size, 8);
    console.log('✓ B2. 9.º jugador rechazado limpiamente (ROOM_FULL) sin alterar bahías');

    // B3. Desconexión de 2 jugadores (incluyendo el anfitrión), liberación de bahías y reasignación
    const hostBayBefore = hostRoom.state.players.get(hostRoom.sessionId)!.assignedBayIndex;
    const removedMember = memberRooms[3];
    const removedMemberBay = hostRoom.state.players.get(removedMember.sessionId)!.assignedBayIndex;

    const observerRoom = memberRooms[1];
    await hostRoom.leave(true);
    await removedMember.leave(true);

    await waitForCondition(
      () => observerRoom.state.players.size === 6 && Boolean(observerRoom.state.hostSessionId),
      4000,
      'limpieza de 2 jugadores desconectados y migración de anfitrión'
    );
    assert(
      observerRoom.state.players.has(observerRoom.state.hostSessionId),
      'El nuevo anfitrión debe existir entre los jugadores activos'
    );

    const newClient1 = new Client(wsUrl);
    const newRoom1 = await newClient1.joinById<RawStage2State>(roomId, { name: 'Replacement_1' });
    activeRooms.push(newRoom1);
    const newClient2 = new Client(wsUrl);
    const newRoom2 = await newClient2.joinById<RawStage2State>(roomId, { name: 'Replacement_2' });
    activeRooms.push(newRoom2);

    await waitForCondition(
      () => observerRoom.state.players.size === 8,
      4000,
      'reingreso de 2 jugadores a las bahías liberadas'
    );

    const reassignedBays = [
      observerRoom.state.players.get(newRoom1.sessionId)!.assignedBayIndex,
      observerRoom.state.players.get(newRoom2.sessionId)!.assignedBayIndex,
    ].sort((a, b) => a - b);
    const expectedFreedBays = [hostBayBefore, removedMemberBay].sort((a, b) => a - b);
    assert.deepEqual(
      reassignedBays,
      expectedFreedBays,
      'Los nuevos jugadores deben ocupar exactamente las bahías liberadas'
    );

    const allBaysAfterRejoin = new Set<number>();
    observerRoom.state.players.forEach((p) => allBaysAfterRejoin.add(p.assignedBayIndex));
    assert.equal(allBaysAfterRejoin.size, 8, 'Cero duplicados tras reconexiones');
    console.log(
      `✓ B3. Desconexión + migración de host liberó bahías [${expectedFreedBays.join(', ')}] y las reasignó sin duplicados`
    );

    // B4. Transiciones autoritativas PLAYER_TOGGLE_EMBARK (Nave <-> Piloto), validaciones y rechazos
    const currentHostId = observerRoom.state.hostSessionId;
    const allLiveRooms = [
      ...memberRooms.filter((r) => r !== hostRoom && r !== removedMember),
      newRoom1,
      newRoom2,
    ];
    const currentHostRoom = allLiveRooms.find((r) => r.sessionId === currentHostId);
    assert(currentHostRoom, 'Debe encontrarse el cliente del anfitrión actual');

    const embarkResults: EmbarkResultPayload[] = [];
    currentHostRoom.onMessage(
      PHASE1_MESSAGE_TYPES.EMBARK_RESULT,
      (payload: EmbarkResultPayload) => {
        embarkResults.push(payload);
      }
    );

    // 4.1 Rechazo en fase WAITING
    currentHostRoom.send(PHASE1_MESSAGE_TYPES.PLAYER_TOGGLE_EMBARK, { action: 'DISEMBARK' });
    await waitForCondition(() => embarkResults.length >= 1, 2000, 'rechazo en WAITING');
    assert.equal(embarkResults[embarkResults.length - 1].accepted, false);
    assert.equal(embarkResults[embarkResults.length - 1].reason, 'NOT_IN_GAME');

    // Iniciar partida
    currentHostRoom.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
    await waitForCondition(
      () => currentHostRoom.state.phase === 'IN_GAME',
      3000,
      'transición a IN_GAME'
    );

    // 4.2 Rechazo de payloads manipulados en IN_GAME
    const tamperedBefore = embarkResults.length;
    currentHostRoom.send(PHASE1_MESSAGE_TYPES.PLAYER_TOGGLE_EMBARK, {
      action: 'DISEMBARK',
      assignedBayIndex: 7,
    });
    currentHostRoom.send(PHASE1_MESSAGE_TYPES.PLAYER_TOGGLE_EMBARK, {
      x: 2430,
      y: 3980,
    });
    await waitForCondition(
      () => embarkResults.length >= tamperedBefore + 2,
      2000,
      'rechazo de payloads manipulados'
    );
    assert.equal(embarkResults[tamperedBefore].accepted, false);
    assert.equal(embarkResults[tamperedBefore].reason, 'INVALID_PAYLOAD');
    assert.equal(embarkResults[tamperedBefore + 1].accepted, false);
    assert.equal(embarkResults[tamperedBefore + 1].reason, 'INVALID_PAYLOAD');

    // 4.3 Desembarque válido (SHIP -> PILOT) en bahía asignada
    const meBefore = currentHostRoom.state.players.get(currentHostRoom.sessionId)!;
    const myBay = HANGAR_BAYS[meBefore.assignedBayIndex];
    const disembarkCountBefore = embarkResults.length;
    currentHostRoom.send(PHASE1_MESSAGE_TYPES.PLAYER_TOGGLE_EMBARK, { action: 'TOGGLE' });
    await waitForCondition(
      () =>
        embarkResults.length > disembarkCountBefore &&
        currentHostRoom.state.players.get(currentHostRoom.sessionId)?.controlMode === 'PILOT',
      3000,
      'desembarque válido a modo PILOT'
    );
    const disembarkRes = embarkResults[embarkResults.length - 1];
    assert.equal(disembarkRes.accepted, true);
    assert.equal(disembarkRes.controlMode, 'PILOT');
    assert.equal(disembarkRes.assignedBayIndex, myBay.index);

    const mePilot = currentHostRoom.state.players.get(currentHostRoom.sessionId)!;
    assert.equal(mePilot.controlMode, 'PILOT');
    assert.equal(mePilot.isShipDocked, true);
    assert.equal(mePilot.shipX, myBay.shipX);
    assert.equal(mePilot.shipY, myBay.shipY);
    assert.equal(mePilot.x, myBay.pilotSpawnX);
    assert.equal(mePilot.y, myBay.pilotSpawnY);
    assert.equal(mePilot.currentHp, mePilot.pilotCurrentHp);
    assert.equal(mePilot.maxHp, mePilot.pilotMaxHp);

    // 4.4 Caminar con el piloto por la pasarela del Hangar hacia el centro (X=3200) alejándose >160 px
    let seq = 1;
    const targetWalkX = Math.abs(myBay.pilotSpawnX - 3200) > 220 ? 3200 : 2430;
    const walkAwayStart = Date.now();
    while (Date.now() - walkAwayStart < 3500) {
      const p = currentHostRoom.state.players.get(currentHostRoom.sessionId)!;
      const dx = targetWalkX - p.x;
      if (Math.abs(dx) <= 20) break;
      currentHostRoom.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
        seq: seq++,
        moveX: dx > 0 ? 1 : -1,
        moveY: 0,
        aimAngle: dx > 0 ? 0 : Math.PI,
        isPrimaryFirePressed: false,
      });
      await delay(40);
    }
    currentHostRoom.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
      seq: seq++,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      isPrimaryFirePressed: false,
    });
    await waitForCondition(
      () => {
        const p = currentHostRoom.state.players.get(currentHostRoom.sessionId)!;
        return Math.hypot(p.x - myBay.pilotSpawnX, p.y - myBay.pilotSpawnY) > 160;
      },
      3000,
      'piloto alejado de su bahía por la pasarela del Hangar'
    );

    const farEmbarkBefore = embarkResults.length;
    currentHostRoom.send(PHASE1_MESSAGE_TYPES.PLAYER_TOGGLE_EMBARK, { action: 'EMBARK' });
    await waitForCondition(
      () => embarkResults.length > farEmbarkBefore,
      2000,
      'rechazo de embarque lejos de bahía'
    );
    assert.equal(embarkResults[embarkResults.length - 1].accepted, false);
    assert.equal(
      embarkResults[embarkResults.length - 1].reason,
      'PILOT_OUT_OF_BAY_RANGE'
    );

    // 4.5 Regresar caminando hacia la bahía y embarcar (PILOT -> SHIP)
    const walkBackStart = Date.now();
    while (Date.now() - walkBackStart < 4000) {
      const p = currentHostRoom.state.players.get(currentHostRoom.sessionId)!;
      const dx = myBay.pilotSpawnX - p.x;
      const dy = myBay.pilotSpawnY - p.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= 30) break;
      currentHostRoom.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
        seq: seq++,
        moveX: dx / dist,
        moveY: dy / dist,
        aimAngle: Math.atan2(dy, dx),
        isPrimaryFirePressed: false,
      });
      await delay(40);
    }
    currentHostRoom.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
      seq: seq++,
      moveX: 0,
      moveY: 0,
      aimAngle: -Math.PI / 2,
      isPrimaryFirePressed: false,
    });
    await delay(100);

    const embarkBackBefore = embarkResults.length;
    currentHostRoom.send(PHASE1_MESSAGE_TYPES.PLAYER_TOGGLE_EMBARK, { action: 'TOGGLE' });
    await waitForCondition(
      () =>
        embarkResults.length > embarkBackBefore &&
        currentHostRoom.state.players.get(currentHostRoom.sessionId)?.controlMode === 'SHIP',
      3000,
      'embarque válido de vuelta a SHIP'
    );
    const meShipBack = currentHostRoom.state.players.get(currentHostRoom.sessionId)!;
    assert.equal(meShipBack.controlMode, 'SHIP');
    assert.equal(meShipBack.isShipDocked, false);
    assert.equal(meShipBack.x, myBay.shipX);
    assert.equal(meShipBack.y, myBay.shipY);
    assert.equal(meShipBack.currentHp, meShipBack.shipCurrentHp);
    assert.equal(meShipBack.maxHp, meShipBack.shipMaxHp);

    // 4.6 Acelerar nave > 120 px/s -> rechazo SHIP_TOO_FAST y salida por el Escudo Magnético Sur -> SHIP_OUT_OF_BAY_RANGE
    const exitTargetX = 3200;
    const exitTargetY = STATION_HULL_RECT.maxY + 220;
    const pStart = currentHostRoom.state.players.get(currentHostRoom.sessionId)!;
    const initialDirX = exitTargetX - pStart.x;
    const initialDirY = exitTargetY - pStart.y;
    const initialDirMag = Math.hypot(initialDirX, initialDirY) || 1;
    currentHostRoom.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
      seq: seq++,
      moveX: initialDirX / initialDirMag,
      moveY: initialDirY / initialDirMag,
      aimAngle: Math.atan2(initialDirY, initialDirX),
      isPrimaryFirePressed: false,
    });
    await waitForCondition(
      () => {
        const p = currentHostRoom.state.players.get(currentHostRoom.sessionId)!;
        return Math.hypot(p.vx, p.vy) > 135;
      },
      2500,
      'nave acelerando por encima de 120 px/s'
    );

    const fastBefore = embarkResults.length;
    currentHostRoom.send(PHASE1_MESSAGE_TYPES.PLAYER_TOGGLE_EMBARK, { action: 'DISEMBARK' });
    await waitForCondition(
      () => embarkResults.length > fastBefore,
      2000,
      'rechazo SHIP_TOO_FAST o SHIP_OUT_OF_BAY_RANGE'
    );
    const fastReason = embarkResults[embarkResults.length - 1].reason;
    assert.equal(embarkResults[embarkResults.length - 1].accepted, false);
    assert(
      fastReason === 'SHIP_TOO_FAST' || fastReason === 'SHIP_OUT_OF_BAY_RANGE',
      `Motivo inesperado al intentar desembarcar a alta velocidad: ${fastReason}`
    );

    // Continuar saliendo por el Escudo Magnético Sur hacia (3200, 4520) y detenerse
    const exitStart = Date.now();
    while (Date.now() - exitStart < 3500) {
      const p = currentHostRoom.state.players.get(currentHostRoom.sessionId)!;
      if (p.y > STATION_HULL_RECT.maxY + 120) break;
      const dx = exitTargetX - p.x;
      const dy = exitTargetY - p.y;
      const mag = Math.hypot(dx, dy) || 1;
      currentHostRoom.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
        seq: seq++,
        moveX: dx / mag,
        moveY: dy / mag,
        aimAngle: Math.atan2(dy, dx),
        isPrimaryFirePressed: false,
      });
      await delay(50);
    }
    currentHostRoom.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
      seq: seq++,
      moveX: 0,
      moveY: 0,
      aimAngle: Math.PI / 2,
      isPrimaryFirePressed: false,
    });
    await waitForCondition(
      () => {
        const p = currentHostRoom.state.players.get(currentHostRoom.sessionId)!;
        return p.y > STATION_HULL_RECT.maxY + 80 && Math.hypot(p.vx, p.vy) < 40;
      },
      4000,
      'nave detenida en espacio exterior al sur del escudo magnético'
    );

    const farShipBefore = embarkResults.length;
    currentHostRoom.send(PHASE1_MESSAGE_TYPES.PLAYER_TOGGLE_EMBARK, { action: 'DISEMBARK' });
    await waitForCondition(
      () => embarkResults.length > farShipBefore,
      2000,
      'rechazo SHIP_OUT_OF_BAY_RANGE en espacio exterior'
    );
    assert.equal(embarkResults[embarkResults.length - 1].accepted, false);
    assert.equal(
      embarkResults[embarkResults.length - 1].reason,
      'SHIP_OUT_OF_BAY_RANGE'
    );

    console.log(
      `✓ B4. Transiciones autoritativas PLAYER_TOGGLE_EMBARK completas (WAITING, tampered, SHIP->PILOT, lejos, PILOT->SHIP, ${fastReason}, espacio exterior)`
    );
  } finally {
    await Promise.allSettled(activeRooms.map((r) => r.leave(true)));
    await gameServer.gracefullyShutdown(false);
  }
}

async function main(): Promise<void> {
  runDeterministicServerTests();
  await runLiveColyseusStationSuite();
  console.log('\n✅ TODAS LAS PRUEBAS DE LA ETAPA 2 (SERVIDOR AEGIS-HEX) PASARON CON ÉXITO.');
}

main().catch((err) => {
  console.error('\n❌ FALLO EN PRUEBAS ETAPA 2:', err);
  process.exit(1);
});
