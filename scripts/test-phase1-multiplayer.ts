import assert from 'node:assert/strict';
import http from 'node:http';
import { Client } from '@colyseus/sdk';
import {
  ARENA_ROOM_NAME,
  MAX_ROOM_PLAYERS,
  PHASE1_MESSAGE_TYPES,
  type EvolutionResultPayload,
  type OnlineCombatEventPayload,
  type RoomErrorPayload,
  type RoomResolveResponse,
} from '../shared/protocol/GameProtocol';
import { INITIAL_EVOLUTION_ID } from '../shared/config/EvolutionConfig';
import { PLAYER_BASE_CONFIG } from '../shared/config/PlayerConfig';
import { POLYGON_SPAWNER_CONFIG } from '../shared/config/PolygonConfig';
import {
  ACTIVE_ENEMY_ARCHETYPE_IDS,
  ENEMY_SPAWNER_CONFIG,
} from '../shared/config/EnemyConfig';
import { SAFE_ZONE_CONFIG } from '../shared/config/SafeZoneConfig';
import { distanceBetween } from '../shared/math/GeometryMath';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import { createHttpApp } from '../server/http/createHttpApp';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs: number = 4000,
  label: string = 'condition'
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await delay(25);
  }
  throw new Error(`Timeout esperando condición: ${label}`);
}

interface RawPlayer {
  sessionId: string;
  name: string;
  x: number;
  y: number;
  hullRotation: number;
  aimAngle: number;
  isHost: boolean;
  connected: boolean;
  lastProcessedSeq: number;
  combatBlocked: boolean;
  currentHp: number;
  maxHp: number;
  isDefeated: boolean;
  level: number;
  currentLevelXp: number;
  xpRequiredForNextLevel: number;
  currentEvolutionId: string;
  hasAvailableEvolution: boolean;
  weaponHeatTemp: number;
  weaponHeatStatus: string;
  shotsFiredCount: number;
  parryStatus: string;
  abilityStatus: string;
  economy: {
    isSlot2Unlocked: boolean;
    modules: number;
    parts: number;
  };
}

interface RawPolygon {
  id: string;
  polygonType: string;
  x: number;
  y: number;
  rotation: number;
  hp: number;
  maxHp: number;
}

interface RawEnemy {
  id: string;
  archetypeId: string;
  x: number;
  y: number;
  hullRotation: number;
  aimAngle: number;
  hp: number;
  maxHp: number;
}

interface RawProjectile {
  id: string;
  ownerSessionId: string;
  x: number;
  y: number;
}

interface RawState {
  roomCode: string;
  phase: string;
  hostSessionId: string;
  maxPlayers: number;
  players: Map<string, RawPlayer>;
  polygons: Map<string, RawPolygon>;
  enemies: Map<string, RawEnemy>;
  projectiles: Map<string, RawProjectile>;
}

async function runPhase1IntegrationSuite(): Promise<void> {
  const baseConfig = loadServerConfig();
  const testConfig = {
    ...baseConfig,
    port: 0,
    standaloneServer: true,
    disconnectGraceMsInGame: 400,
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

  console.log(`[TEST] Servidor Colyseus de prueba activo en ${baseUrl}`);

  const clientA = new Client(wsUrl);
  const clientB = new Client(wsUrl);
  const clientC = new Client(wsUrl);

  try {
    // 1. Health check HTTP
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as { ok: boolean };
    assert.equal(healthJson.ok, true);
    console.log('✓ 1. /api/health responde correctamente');

    // 2. Crear sala privada (Anfitrión A) y recibir código único de 6 caracteres
    const roomA = await clientA.create<RawState>(ARENA_ROOM_NAME, {
      name: 'AlphaHost',
    });
    await waitForCondition(
      () => Boolean(roomA.state?.roomCode) && roomA.state.players.size === 1,
      3000,
      'estado inicial sala A'
    );

    const roomCode = roomA.state.roomCode;
    assert.equal(roomCode.length, 6, 'El código debe tener 6 caracteres');
    assert.equal(roomA.state.phase, 'WAITING');
    assert.equal(roomA.state.hostSessionId, roomA.sessionId);
    assert.equal(roomA.state.players.get(roomA.sessionId)?.isHost, true);

    // 2b. Verificar mundo compartido autoritativo del servidor (polígonos y enemigos)
    assert.equal(
      roomA.state.polygons.size,
      POLYGON_SPAWNER_CONFIG.initialCount,
      'El servidor debe inicializar exactamente el número configurado de polígonos'
    );
    assert.equal(
      roomA.state.enemies.size,
      ENEMY_SPAWNER_CONFIG.initialCount,
      'El servidor debe inicializar exactamente el número configurado de enemigos'
    );

    const presentArchetypes = new Set<string>();
    roomA.state.polygons.forEach((poly) => {
      const dist = distanceBetween(
        poly.x,
        poly.y,
        SAFE_ZONE_CONFIG.centerX,
        SAFE_ZONE_CONFIG.centerY
      );
      assert(
        dist > SAFE_ZONE_CONFIG.radiusPx,
        `Polígono ${poly.id} apareció dentro de la Zona Segura (dist=${dist})`
      );
    });
    roomA.state.enemies.forEach((enemy) => {
      presentArchetypes.add(enemy.archetypeId);
      const dist = distanceBetween(
        enemy.x,
        enemy.y,
        SAFE_ZONE_CONFIG.centerX,
        SAFE_ZONE_CONFIG.centerY
      );
      assert(
        dist > SAFE_ZONE_CONFIG.radiusPx,
        `Enemigo ${enemy.id} apareció dentro de la Zona Segura (dist=${dist})`
      );
    });
    for (const archetypeId of ACTIVE_ENEMY_ARCHETYPE_IDS) {
      assert(
        presentArchetypes.has(archetypeId),
        `Falta el arquetipo enemigo activo ${archetypeId} en el mundo inicial`
      );
    }
    console.log(
      `✓ 2. Sala privada ${roomCode} creada con mundo compartido autoritativo (${roomA.state.polygons.size} polígonos, ${roomA.state.enemies.size} enemigos fuera de Zona Segura)`
    );

    // 3. Rechazar códigos inválidos o inexistentes con error claro
    const invalidRes = await fetch(`${baseUrl}/api/rooms/resolve/123`);
    assert.equal(invalidRes.status, 400);
    const invalidJson = (await invalidRes.json()) as { code: string };
    assert.equal(invalidJson.code, 'INVALID_CODE');

    const missingRes = await fetch(`${baseUrl}/api/rooms/resolve/ZZZZZZ`);
    assert.equal(missingRes.status, 404);
    const missingJson = (await missingRes.json()) as { code: string };
    assert.equal(missingJson.code, 'ROOM_NOT_FOUND');
    console.log('✓ 3. Códigos inválidos e inexistentes rechazados con códigos claros');

    // 4. Unirse por código (Jugador B y Jugador C -> 3 jugadores simultáneos)
    const resolveRes = await fetch(`${baseUrl}/api/rooms/resolve/${roomCode}`);
    assert.equal(resolveRes.status, 200);
    const resolved = (await resolveRes.json()) as RoomResolveResponse;
    assert.equal(resolved.roomId, roomA.roomId);

    const roomB = await clientB.joinById<RawState>(resolved.roomId, {
      name: 'BravoAlly',
    });
    const roomC = await clientC.joinById<RawState>(resolved.roomId, {
      name: 'CharlieAlly',
    });

    await waitForCondition(
      () =>
        roomA.state.players.size === 3 &&
        roomB.state.players.size === 3 &&
        roomC.state.players.size === 3,
      3000,
      '3 jugadores sincronizados en sala de espera'
    );
    assert.equal(roomB.state.players.get(roomB.sessionId)?.isHost, false);
    assert.equal(roomC.state.players.get(roomC.sessionId)?.isHost, false);

    // Verificar paridad exacta del mundo compartido entre clientes A, B y C
    assert.equal(roomB.state.polygons.size, roomA.state.polygons.size);
    assert.equal(roomC.state.polygons.size, roomA.state.polygons.size);
    assert.equal(roomB.state.enemies.size, roomA.state.enemies.size);
    assert.equal(roomC.state.enemies.size, roomA.state.enemies.size);
    roomA.state.polygons.forEach((polyA, id) => {
      const polyB = roomB.state.polygons.get(id);
      const polyC = roomC.state.polygons.get(id);
      assert(polyB && polyC, `Polígono ${id} ausente en cliente remoto`);
      assert.equal(polyB.polygonType, polyA.polygonType);
      assert.equal(polyC.polygonType, polyA.polygonType);
      assert(Math.abs(polyB.x - polyA.x) < 0.01 && Math.abs(polyB.y - polyA.y) < 0.01);
      assert(Math.abs(polyC.x - polyA.x) < 0.01 && Math.abs(polyC.y - polyA.y) < 0.01);
    });
    roomA.state.enemies.forEach((enemyA, id) => {
      const enemyB = roomB.state.enemies.get(id);
      const enemyC = roomC.state.enemies.get(id);
      assert(enemyB && enemyC, `Enemigo ${id} ausente en cliente remoto`);
      assert.equal(enemyB.archetypeId, enemyA.archetypeId);
      assert.equal(enemyC.archetypeId, enemyA.archetypeId);
      assert(Math.abs(enemyB.x - enemyA.x) < 0.01 && Math.abs(enemyB.y - enemyA.y) < 0.01);
      assert(Math.abs(enemyC.x - enemyA.x) < 0.01 && Math.abs(enemyC.y - enemyA.y) < 0.01);
    });
    console.log('✓ 4. 3 jugadores conectados simultáneamente con mundo compartido 100% idéntico');

    // 5. Verificar que un NO-anfitrión NO puede iniciar la partida
    let nonHostError: RoomErrorPayload | null = null;
    roomB.onMessage(PHASE1_MESSAGE_TYPES.ROOM_ERROR, (payload: RoomErrorPayload) => {
      nonHostError = payload;
    });
    roomB.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
    await waitForCondition(() => nonHostError !== null, 2000, 'error NOT_HOST');
    assert.equal((nonHostError as unknown as RoomErrorPayload).code, 'NOT_HOST');
    assert.equal(roomA.state.phase, 'WAITING');
    console.log('✓ 5. Intento de inicio por no-anfitrión bloqueado por el servidor (NOT_HOST)');

    // 6. Desconexión del anfitrión en sala de espera -> reasignación segura del rol
    await roomA.leave(true);
    await waitForCondition(
      () =>
        roomB.state.players.size === 2 &&
        roomB.state.hostSessionId === roomB.sessionId &&
        roomB.state.players.get(roomB.sessionId)?.isHost === true &&
        !roomB.state.players.has(roomA.sessionId),
      3000,
      'reasignación de anfitrión tras salida de A'
    );
    console.log('✓ 6. Anfitrión salió en espera: rol transferido a BravoAlly sin fantasmas');

    // Re-unir a un tercer jugador para validar inicio y movimiento con 3 clientes
    const roomD = await clientA.joinById<RawState>(resolved.roomId, {
      name: 'DeltaAlly',
    });
    await waitForCondition(
      () => roomB.state.players.size === 3 && roomD.state.players.size === 3,
      3000,
      '3 jugadores listos antes de iniciar'
    );

    // 7. El nuevo anfitrión (BravoAlly) inicia la partida -> todos entran en IN_GAME
    roomB.onMessage(PHASE1_MESSAGE_TYPES.MATCH_STARTED, () => {});
    roomC.onMessage(PHASE1_MESSAGE_TYPES.MATCH_STARTED, () => {});
    roomD.onMessage(PHASE1_MESSAGE_TYPES.MATCH_STARTED, () => {});
    roomC.onMessage(PHASE1_MESSAGE_TYPES.COMBAT_EVENT, () => {});
    roomD.onMessage(PHASE1_MESSAGE_TYPES.COMBAT_EVENT, () => {});

    roomB.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
    await waitForCondition(
      () =>
        roomB.state.phase === 'IN_GAME' &&
        roomC.state.phase === 'IN_GAME' &&
        roomD.state.phase === 'IN_GAME',
      3000,
      'transición global a IN_GAME'
    );

    // Verificar que una partida ya iniciada con menos de 8 jugadores sigue admitiendo jugadores por código
    const startedResolveRes = await fetch(
      `${baseUrl}/api/rooms/resolve/${roomCode}`
    );
    assert.equal(startedResolveRes.status, 200);
    const startedResolved =
      (await startedResolveRes.json()) as RoomResolveResponse;
    assert.equal(startedResolved.roomId, resolved.roomId);
    assert.equal(startedResolved.phase, 'IN_GAME');
    assert.equal(startedResolved.playerCount, 3);
    assert.equal(startedResolved.maxPlayers, MAX_ROOM_PLAYERS);
    console.log(
      '✓ 7. Anfitrión inicia partida: todos entran en IN_GAME y la sala sigue abierta para nuevos jugadores (< 8)'
    );

    // 8. Sincronización autoritativa de movimiento, rotación y apuntado en tiempo real
    const startPosB = {
      x: roomB.state.players.get(roomB.sessionId)!.x,
      y: roomB.state.players.get(roomB.sessionId)!.y,
    };
    const startPosC = {
      x: roomC.state.players.get(roomC.sessionId)!.x,
      y: roomC.state.players.get(roomC.sessionId)!.y,
    };

    for (let seq = 1; seq <= 8; seq++) {
      roomB.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
        seq,
        moveX: 1,
        moveY: 0,
        aimAngle: 0.75,
      });
      roomC.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
        seq,
        moveX: 0,
        moveY: 1,
        aimAngle: -1.1,
      });
      await delay(35);
    }

    await waitForCondition(() => {
      const bSeenByD = roomD.state.players.get(roomB.sessionId);
      const cSeenByD = roomD.state.players.get(roomC.sessionId);
      return Boolean(
        bSeenByD &&
          cSeenByD &&
          bSeenByD.x > startPosB.x + 25 &&
          cSeenByD.y > startPosC.y + 25 &&
          Math.abs(bSeenByD.aimAngle - 0.75) < 0.25 &&
          Math.abs(cSeenByD.aimAngle - -1.1) < 0.25
      );
    }, 3000, 'sincronización de movimiento y apuntado entre 3 clientes');

    // 8b. Verificar que el mundo compartido (polígonos y enemigos) se actualiza bajo autoridad del servidor sin duplicarse ni invadir Zona Segura
    const firstEnemyId = Array.from(roomB.state.enemies.keys())[0]!;
    const firstPolyId = Array.from(roomB.state.polygons.keys())[0]!;
    const enemyBefore = {
      x: roomB.state.enemies.get(firstEnemyId)!.x,
      y: roomB.state.enemies.get(firstEnemyId)!.y,
    };
    const polyBeforeRot = roomB.state.polygons.get(firstPolyId)!.rotation;

    await waitForCondition(() => {
      const enemyNowB = roomB.state.enemies.get(firstEnemyId);
      const enemyNowD = roomD.state.enemies.get(firstEnemyId);
      const polyNowB = roomB.state.polygons.get(firstPolyId);
      if (!enemyNowB || !enemyNowD || !polyNowB) return false;
      const moved =
        Math.hypot(enemyNowB.x - enemyBefore.x, enemyNowB.y - enemyBefore.y) > 2;
      const rotated = Math.abs(polyNowB.rotation - polyBeforeRot) > 0.01;
      const consistent =
        Math.hypot(enemyNowB.x - enemyNowD.x, enemyNowB.y - enemyNowD.y) < 12;
      return moved && rotated && consistent;
    }, 3000, 'actualización autoritativa de enemigos y polígonos en IN_GAME');

    assert.equal(roomB.state.polygons.size, POLYGON_SPAWNER_CONFIG.initialCount);
    assert.equal(roomB.state.enemies.size, ENEMY_SPAWNER_CONFIG.initialCount);
    roomB.state.enemies.forEach((enemy) => {
      const dist = distanceBetween(
        enemy.x,
        enemy.y,
        SAFE_ZONE_CONFIG.centerX,
        SAFE_ZONE_CONFIG.centerY
      );
      assert(
        dist >= SAFE_ZONE_CONFIG.radiusPx,
        `Enemigo ${enemy.id} invadió Zona Segura en IN_GAME (dist=${dist})`
      );
    });
    console.log('✓ 8. Movimiento de jugadores y simulación compartida de polígonos/enemigos sincronizados entre 3 clientes');

    // 8c. Verificar estado autoritativo inicial de progresión, Parry, calor y evolución en el servidor
    const pBInit = roomB.state.players.get(roomB.sessionId)!;
    assert.equal(pBInit.currentHp, PLAYER_BASE_CONFIG.maxHealth);
    assert.equal(pBInit.maxHp, PLAYER_BASE_CONFIG.maxHealth);
    assert.equal(pBInit.level, 1);
    assert.equal(pBInit.currentEvolutionId, INITIAL_EVOLUTION_ID);
    assert.equal(pBInit.parryStatus, 'READY');
    assert.equal(pBInit.abilityStatus, 'LOCKED');
    assert.equal(pBInit.economy.isSlot2Unlocked, false);
    assert.equal(pBInit.hasAvailableEvolution, false);

    // 8d. Verificar que intentar evolucionar sin cumplir requisitos (Nv.1 -> Nv.5) es rechazado por el servidor
    let evoResult: EvolutionResultPayload | null = null;
    roomB.onMessage(
      PHASE1_MESSAGE_TYPES.EVOLUTION_RESULT,
      (payload: EvolutionResultPayload) => {
        evoResult = payload;
      }
    );
    roomB.send(PHASE1_MESSAGE_TYPES.SELECT_EVOLUTION, {
      evolutionId: 'assault-l5-striker',
    });
    await waitForCondition(
      () => evoResult !== null,
      2000,
      'respuesta EVOLUTION_RESULT de rechazo'
    );
    assert.equal((evoResult as unknown as EvolutionResultPayload).accepted, false);
    assert.equal(
      (evoResult as unknown as EvolutionResultPayload).reason,
      'LEVEL_TOO_LOW'
    );
    assert.equal(
      roomB.state.players.get(roomB.sessionId)?.currentEvolutionId,
      INITIAL_EVOLUTION_ID
    );

    // 8e. Verificar bloqueo selectivo de combate por jugador (abrir Árbol [T] NO pausa la sala para los aliados)
    roomB.send(PHASE1_MESSAGE_TYPES.SET_COMBAT_BLOCKED, { blocked: true });
    await waitForCondition(
      () => roomB.state.players.get(roomB.sessionId)?.combatBlocked === true,
      2000,
      'combatBlocked=true para jugador B'
    );
    const lockedPosB = {
      x: roomB.state.players.get(roomB.sessionId)!.x,
      y: roomB.state.players.get(roomB.sessionId)!.y,
    };
    const freeStartPosC = {
      x: roomC.state.players.get(roomC.sessionId)!.x,
      y: roomC.state.players.get(roomC.sessionId)!.y,
    };
    for (let seq = 20; seq <= 27; seq++) {
      roomB.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
        seq,
        moveX: 1,
        moveY: 0,
        aimAngle: 0,
        isPrimaryFirePressed: true,
      });
      roomC.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
        seq,
        moveX: 1,
        moveY: 0,
        aimAngle: 0,
      });
      await delay(35);
    }
    await waitForCondition(() => {
      const cNow = roomC.state.players.get(roomC.sessionId);
      return Boolean(cNow && cNow.x > freeStartPosC.x + 25);
    }, 2500, 'aliado C sigue moviéndose mientras B tiene el árbol abierto');
    const stillLockedB = roomB.state.players.get(roomB.sessionId)!;
    assert(
      Math.hypot(stillLockedB.x - lockedPosB.x, stillLockedB.y - lockedPosB.y) <
        12,
      'El jugador con el árbol abierto no debe moverse'
    );
    roomB.send(PHASE1_MESSAGE_TYPES.SET_COMBAT_BLOCKED, { blocked: false });
    await waitForCondition(
      () => roomB.state.players.get(roomB.sessionId)?.combatBlocked === false,
      2000,
      'combatBlocked=false para jugador B'
    );

    // 8f. Verificar Parry [E] autoritativo + eventos COMBAT_EVENT con eventId único
    const combatEventsB: OnlineCombatEventPayload[] = [];
    const seenEventIdsB = new Set<string>();
    roomB.onMessage(
      PHASE1_MESSAGE_TYPES.COMBAT_EVENT,
      (payload: OnlineCombatEventPayload) => {
        assert(
          typeof payload.eventId === 'string' && payload.eventId.length > 0,
          'Todo COMBAT_EVENT debe incluir un eventId único'
        );
        assert(
          !seenEventIdsB.has(payload.eventId),
          `eventId duplicado detectado en cliente B: ${payload.eventId}`
        );
        seenEventIdsB.add(payload.eventId);
        combatEventsB.push(payload);
      }
    );

    roomB.send(PHASE1_MESSAGE_TYPES.ACTIVATE_PARRY, {});
    await waitForCondition(
      () => {
        const st = roomB.state.players.get(roomB.sessionId)?.parryStatus;
        return st === 'WINDOW_ACTIVE' || st === 'COOLDOWN';
      },
      2000,
      'activación de Parry en servidor'
    );
    await waitForCondition(
      () =>
        combatEventsB.some((e) => e.kind === 'PARRY_ACTIVATED') &&
        combatEventsB.some((e) => e.kind === 'PARRY_FAILED'),
      2000,
      'eventos COMBAT_EVENT PARRY_ACTIVATED y PARRY_FAILED con eventId único'
    );

    // 8g. Sacar al jugador C fuera de la Zona Segura y disparar -> verifica proyectiles, calor y SHOT_FIRED
    for (let seq = 40; seq <= 75; seq++) {
      roomC.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
        seq,
        moveX: 1,
        moveY: 0,
        aimAngle: 0,
        isPrimaryFirePressed: true,
      });
      await delay(40);
      const pC = roomC.state.players.get(roomC.sessionId);
      if (pC && pC.shotsFiredCount > 0 && pC.weaponHeatTemp > 0) {
        break;
      }
    }
    await waitForCondition(() => {
      const pC = roomC.state.players.get(roomC.sessionId);
      return Boolean(pC && pC.shotsFiredCount > 0 && pC.weaponHeatTemp > 0);
    }, 3500, 'disparo autoritativo y calentamiento de arma fuera de Zona Segura');
    await waitForCondition(
      () =>
        combatEventsB.some(
          (e) =>
            e.kind === 'SHOT_FIRED' &&
            e.sessionId === roomC.sessionId &&
            Boolean(e.branch) &&
            Boolean(e.colorHex)
        ),
      2000,
      'evento COMBAT_EVENT SHOT_FIRED recibido con branch y colorHex'
    );
    console.log(
      `✓ 8b. Progresión autoritativa, rechazo de evolución prematura, bloqueo individual [T], Parry [E], calor/disparo y ${combatEventsB.length} COMBAT_EVENT únicos verificados`
    );

    // 9. Salida voluntaria en partida -> desaparece inmediatamente sin dejar fantasmas
    const sessionC = roomC.sessionId;
    await roomC.leave(true);
    await waitForCondition(
      () =>
        roomB.state.players.size === 2 &&
        !roomB.state.players.has(sessionC) &&
        !roomD.state.players.has(sessionC),
      3000,
      'salida voluntaria limpia en partida'
    );
    console.log('✓ 9. Salida voluntaria durante partida elimina el tanque sin dejar fantasmas');

    // 10. Desconexión abrupta (no consentida) del anfitrión en partida -> reasigna anfitrión y limpia sin fantasmas
    const sessionB = roomB.sessionId;
    await roomB.leave(false);
    await waitForCondition(
      () =>
        roomD.state.hostSessionId === roomD.sessionId &&
        roomD.state.players.get(roomD.sessionId)?.isHost === true &&
        !roomD.state.players.has(sessionB) &&
        roomD.state.players.size === 1,
      4000,
      'limpieza completa tras desconexión abrupta del anfitrión en partida'
    );
    console.log('✓ 10. Desconexión abrupta en partida transfiere anfitrión y limpia sin dejar fantasmas');

    // 11. Verificar unión a partida YA INICIADA (jugadores 2, 3, 4..8 en IN_GAME),
    // aparición en Zona Segura, preservación del mundo/progreso sin reinicios ni duplicados,
    // y rechazo del 9.º jugador con ROOM_FULL ("La sala está llena")
    const midMatchClients: Array<{
      sessionId: string;
      state: RawState;
      send: (type: string, payload: unknown) => void;
      leave: (consented?: boolean) => Promise<number>;
    }> = [];

    const hostMid = await clientA.create<RawState>(ARENA_ROOM_NAME, {
      name: 'MidMatchHost',
    });
    midMatchClients.push(hostMid);
    await waitForCondition(
      () => Boolean(hostMid.state?.roomCode) && hostMid.state.players.size === 1,
      2000,
      'creación sala para prueba mid-match'
    );
    const midCode = hostMid.state.roomCode;

    // El anfitrión inicia la partida estando solo (1/8 jugadores)
    hostMid.onMessage(PHASE1_MESSAGE_TYPES.MATCH_STARTED, () => {});
    hostMid.onMessage(PHASE1_MESSAGE_TYPES.COMBAT_EVENT, () => {});
    hostMid.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
    await waitForCondition(
      () => hostMid.state.phase === 'IN_GAME',
      2000,
      'partida mid-match iniciada por anfitrión'
    );

    // Mover al anfitrión fuera de la Zona Segura y disparar para tener progreso y posición activa en combate
    for (let seq = 1; seq <= 35; seq++) {
      hostMid.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
        seq,
        moveX: 1,
        moveY: 0,
        aimAngle: 0,
        isPrimaryFirePressed: true,
      });
      await delay(35);
      const pHost = hostMid.state.players.get(hostMid.sessionId);
      if (
        pHost &&
        distanceBetween(
          pHost.x,
          pHost.y,
          SAFE_ZONE_CONFIG.centerX,
          SAFE_ZONE_CONFIG.centerY
        ) >
          SAFE_ZONE_CONFIG.radiusPx + 30 &&
        pHost.shotsFiredCount > 0
      ) {
        break;
      }
    }

    // Detener el movimiento del anfitrión fuera de la Zona Segura y esperar a que desacelere por completo
    hostMid.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
      seq: 36,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      isPrimaryFirePressed: false,
    });
    await waitForCondition(() => {
      const pHost = hostMid.state.players.get(hostMid.sessionId);
      return Boolean(
        pHost && Math.abs((pHost as unknown as { vx?: number }).vx ?? 0) < 2
      );
    }, 1500, 'desaceleración completa del anfitrión');
    await delay(120);

    const hostBeforeJoin = hostMid.state.players.get(hostMid.sessionId)!;
    const hostPosBeforeJoin = { x: hostBeforeJoin.x, y: hostBeforeJoin.y };
    const hostShotsBeforeJoin = hostBeforeJoin.shotsFiredCount;
    assert(
      distanceBetween(
        hostPosBeforeJoin.x,
        hostPosBeforeJoin.y,
        SAFE_ZONE_CONFIG.centerX,
        SAFE_ZONE_CONFIG.centerY
      ) > SAFE_ZONE_CONFIG.radiusPx,
      'El anfitrión debe estar fuera de la Zona Segura antes de que entren nuevos jugadores'
    );
    assert(
      hostShotsBeforeJoin > 0,
      'El anfitrión debe haber registrado disparos antes de que entren nuevos jugadores'
    );

    // Unir progresivamente a los jugadores 2, 3, 4, 5, 6, 7 y 8 mientras la partida YA ESTÁ EN CURSO (IN_GAME)
    for (let i = 2; i <= MAX_ROOM_PLAYERS; i++) {
      const resolveMidRes = await fetch(
        `${baseUrl}/api/rooms/resolve/${midCode}`
      );
      assert.equal(
        resolveMidRes.status,
        200,
        `El jugador #${i} debe poder resolver el código con la partida en curso`
      );
      const resolvedMid =
        (await resolveMidRes.json()) as RoomResolveResponse;
      assert.equal(resolvedMid.phase, 'IN_GAME');
      assert.equal(resolvedMid.roomId, hostMid.roomId);

      const joinerClient = new Client(wsUrl);
      const joinedRoom = await joinerClient.joinById<RawState>(
        resolvedMid.roomId,
        { name: `MidPilot${i}` }
      );
      joinedRoom.onMessage(PHASE1_MESSAGE_TYPES.MATCH_STARTED, () => {});
      joinedRoom.onMessage(PHASE1_MESSAGE_TYPES.COMBAT_EVENT, () => {});
      midMatchClients.push(joinedRoom);

      await waitForCondition(
        () =>
          hostMid.state.players.size === i &&
          joinedRoom.state.players.size === i &&
          joinedRoom.state.phase === 'IN_GAME' &&
          joinedRoom.state.polygons.size === POLYGON_SPAWNER_CONFIG.initialCount &&
          joinedRoom.state.enemies.size === ENEMY_SPAWNER_CONFIG.initialCount,
        3000,
        `sincronización completa al entrar el jugador #${i} en partida iniciada`
      );

      // Verificar que el nuevo jugador aparece en la Zona Segura
      const newPlayerInState = hostMid.state.players.get(joinedRoom.sessionId)!;
      const spawnDistFromCenter = distanceBetween(
        newPlayerInState.x,
        newPlayerInState.y,
        SAFE_ZONE_CONFIG.centerX,
        SAFE_ZONE_CONFIG.centerY
      );
      assert(
        spawnDistFromCenter < SAFE_ZONE_CONFIG.radiusPx,
        `El jugador #${i} que entró en partida iniciada debe aparecer en la Zona Segura (dist=${spawnDistFromCenter})`
      );

      // Verificar que el anfitrión NO fue teletransportado a la Zona Segura ni perdió su progreso
      const hostAfterJoin = hostMid.state.players.get(hostMid.sessionId)!;
      assert(
        distanceBetween(
          hostAfterJoin.x,
          hostAfterJoin.y,
          SAFE_ZONE_CONFIG.centerX,
          SAFE_ZONE_CONFIG.centerY
        ) > SAFE_ZONE_CONFIG.radiusPx,
        `La entrada del jugador #${i} no debe devolver al anfitrión a la Zona Segura`
      );
      assert(
        Math.hypot(
          hostAfterJoin.x - hostPosBeforeJoin.x,
          hostAfterJoin.y - hostPosBeforeJoin.y
        ) < 60,
        `La entrada del jugador #${i} no debe reiniciar ni mover la posición del anfitrión`
      );
      assert(
        hostAfterJoin.shotsFiredCount >= hostShotsBeforeJoin,
        'El progreso del anfitrión no debe reiniciarse'
      );
      assert.equal(
        hostMid.state.hostSessionId,
        hostMid.sessionId,
        'El anfitrión debe conservar su rol cuando entran nuevos jugadores'
      );
    }

    // Verificar que el jugador recién unido (#2) puede moverse normalmente en la partida en curso
    const secondRoom = midMatchClients[1]!;
    const secondStartPos = {
      x: hostMid.state.players.get(secondRoom.sessionId)!.x,
      y: hostMid.state.players.get(secondRoom.sessionId)!.y,
    };
    for (let seq = 1; seq <= 8; seq++) {
      secondRoom.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
        seq,
        moveX: 0,
        moveY: -1,
        aimAngle: -1.57,
      });
      await delay(35);
    }
    await waitForCondition(() => {
      const p2 = hostMid.state.players.get(secondRoom.sessionId);
      return Boolean(p2 && p2.y < secondStartPos.y - 20);
    }, 2500, 'el nuevo jugador unido a mitad de partida puede moverse y el anfitrión lo ve');

    // Verificar rechazo del 9.º jugador cuando ya hay 8/8 jugadores en la partida iniciada
    const fullResolveRes = await fetch(
      `${baseUrl}/api/rooms/resolve/${midCode}`
    );
    assert.equal(fullResolveRes.status, 409);
    const fullErr = (await fullResolveRes.json()) as {
      code: string;
      message: string;
    };
    assert.equal(fullErr.code, 'ROOM_FULL');
    assert(
      fullErr.message.includes('La sala está llena'),
      `El mensaje debe indicar que la sala está llena: ${fullErr.message}`
    );

    // También verificar que un joinById directo del 9.º jugador es rechazado por el servidor
    let ninthJoinRejected = false;
    try {
      const ninthClient = new Client(wsUrl);
      await ninthClient.joinById<RawState>(hostMid.roomId, {
        name: 'NinthPilot',
      });
    } catch {
      ninthJoinRejected = true;
    }
    assert.equal(
      ninthJoinRejected,
      true,
      'El servidor Colyseus debe rechazar la conexión directa del 9.º jugador'
    );
    console.log(
      `✓ 11. Unión en partida iniciada (jugadores 2..${MAX_ROOM_PLAYERS}), aparición en Zona Segura, preservación del mundo/progreso sin reinicios y rechazo del 9.º jugador (ROOM_FULL) verificados`
    );

    // 12. Verificar CORS para GitHub Pages (Origin: https://anyerpr.github.io),
    // fallback de resolución por matchMaker.query y bloqueo de teclado en menús/inputs
    const corsRoom = await clientA.create<RawState>(ARENA_ROOM_NAME, {
      name: 'GitHubPagesHost',
    });
    await waitForCondition(
      () => Boolean(corsRoom.state?.roomCode),
      2000,
      'código sala prueba CORS y matchMaker fallback'
    );
    const corsRoomCode = corsRoom.state.roomCode;

    // Simular pérdida en RoomCodeRegistry para verificar que /api/rooms/resolve/:code
    // recupera automáticamente la sala desde Colyseus matchMaker.query()
    const { RoomCodeRegistry } = await import('../server/rooms/RoomCodeRegistry');
    RoomCodeRegistry.releaseRoom(corsRoom.roomId);
    assert.equal(RoomCodeRegistry.resolveRoomId(corsRoomCode), null);

    const corsResolveRes = await fetch(
      `${baseUrl}/api/rooms/resolve/${corsRoomCode}`,
      {
        headers: {
          Origin: 'https://anyerpr.github.io',
          Accept: 'application/json',
        },
      }
    );
    assert.equal(corsResolveRes.status, 200);
    assert.equal(
      corsResolveRes.headers.get('access-control-allow-origin'),
      'https://anyerpr.github.io'
    );
    assert(
      (corsResolveRes.headers.get('cache-control') || '').includes('no-store'),
      'Debe incluir Cache-Control: no-store'
    );
    const corsResolved = (await corsResolveRes.json()) as RoomResolveResponse;
    assert.equal(corsResolved.roomId, corsRoom.roomId);
    assert.equal(corsResolved.roomCode, corsRoomCode);

    const joinedFromDevice2 = await clientB.joinById<RawState>(
      corsResolved.roomId,
      { name: 'Device2Ally' }
    );
    await waitForCondition(
      () =>
        corsRoom.state.players.size === 2 &&
        joinedFromDevice2.state.players.size === 2,
      2500,
      'segundo dispositivo unido tras resolución CORS + matchMaker'
    );

    const {
      buildColyseusEndpointsFromUrl,
      DEFAULT_PRODUCTION_COLYSEUS_URL,
    } = await import('../shared/protocol/GameProtocol');
    const renderEndpoints = buildColyseusEndpointsFromUrl(
      DEFAULT_PRODUCTION_COLYSEUS_URL
    );
    assert.equal(
      renderEndpoints.httpBaseUrl,
      'https://geometric-arena.onrender.com'
    );
    assert.equal(
      renderEndpoints.wsEndpoint,
      'wss://geometric-arena.onrender.com'
    );

    // Verificar también que ALLOWED_ORIGINS con subruta de GitHub Pages (/Geometric-Arena/)
    // se normaliza correctamente al origen https://anyerpr.github.io
    const prevAllowedOrigins = process.env.ALLOWED_ORIGINS;
    process.env.ALLOWED_ORIGINS = 'https://anyerpr.github.io/Geometric-Arena/';
    const cfgWithRepoPath = loadServerConfig();
    assert(
      cfgWithRepoPath.allowedOrigins.includes('https://anyerpr.github.io'),
      'ALLOWED_ORIGINS debe extraer el origen base https://anyerpr.github.io'
    );
    if (prevAllowedOrigins === undefined) {
      delete process.env.ALLOWED_ORIGINS;
    } else {
      process.env.ALLOWED_ORIGINS = prevAllowedOrigins;
    }

    await Promise.all([corsRoom.leave(true), joinedFromDevice2.leave(true)]);
    console.log(
      '✓ 12. CORS GitHub Pages, normalización de ALLOWED_ORIGINS, resolución por código con fallback matchMaker y endpoints Render (HTTPS/WSS) verificados'
    );

    // Limpieza ordenada de clientes
    await Promise.all([
      roomD.leave(true),
      ...midMatchClients.map((r) => r.leave(true)),
    ]);

    console.log('\n[TEST] TODAS LAS PRUEBAS AUTOMATIZADAS MULTIJUGADOR PASARON CORRECTAMENTE.');
  } finally {
    await gameServer.gracefullyShutdown(false);
  }
}

runPhase1IntegrationSuite().catch((err) => {
  console.error('[TEST] FALLO EN PRUEBAS DE FASE 1:', err);
  process.exit(1);
});
