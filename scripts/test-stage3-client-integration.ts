import assert from 'node:assert/strict';
import http from 'node:http';
import {
  HANGAR_BAYS,
  PILOT_BASE_MAX_HP,
  PILOT_RADIUS_PX,
  PILOT_WALK_SPEED_PX_PER_SEC,
  STATION_CENTER_X,
  STATION_CENTER_Y,
  STATION_HULL_RECT,
  STATION_ROOMS,
  STATION_SOUTH_MAGNETIC_SHIELD,
  STATION_TARGET_WORLD_HEIGHT,
  STATION_TARGET_WORLD_WIDTH,
} from '../shared/config/SpaceStationConfig';
import {
  getAutoOpenedDoorIdsForPilots,
  isPointInsideStationHull,
  resolvePilotStationCollisions,
  resolveStationSpaceAtPosition,
} from '../shared/math/StationCollisionMath';
import {
  type EmbarkResultPayload,
} from '../shared/protocol/GameProtocol';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import { createHttpApp } from '../server/http/createHttpApp';
import {
  OnlineRoomService,
  type OnlinePlayerSnapshot,
} from '../src/network/ColyseusClient';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs: number = 6000,
  label: string = 'condition'
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await delay(25);
  }
  throw new Error(`Timeout esperando condición: ${label}`);
}

function findPlayer(
  service: OnlineRoomService,
  sessionId: string
): OnlinePlayerSnapshot | undefined {
  return service
    .getSnapshot()
    .players.find((p) => p.sessionId === sessionId);
}

async function main(): Promise<void> {
  console.log('=== ETAPA 3: PRUEBAS DE INTEGRACIÓN CLIENTE AEGIS-HEX ===');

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
  assert(address && typeof address === 'object', 'HTTP server address inválido');
  const wsUrl = `ws://127.0.0.1:${address.port}`;

  const client1 = new OnlineRoomService();
  const client2 = new OnlineRoomService();
  const classicClient = new OnlineRoomService();

  try {
    // =========================================================================
    // 1. CREACIÓN DE SALA AEGIS-HEX (stationMode: true) Y PROYECCIÓN 6400×6400
    // =========================================================================
    console.log('\n[1/7] Creando sala Aegis-Hex desde OnlineRoomService...');
    const created = await client1.createPrivateRoom('Comandante', {
      stationMode: true,
      endpointOverride: wsUrl,
    });
    assert.equal(created, true, 'client1 debe crear la sala Aegis-Hex');

    await waitForCondition(
      () => {
        const s = client1.getSnapshot();
        return s.connectionState === 'CONNECTED' && s.players.length === 1 && s.stationLayoutActive;
      },
      5000,
      'client1 conectado con stationLayoutActive'
    );

    const snap1 = client1.getSnapshot();
    assert.equal(snap1.stationLayoutActive, true);
    assert.equal(snap1.worldWidth, STATION_TARGET_WORLD_WIDTH);
    assert.equal(snap1.worldHeight, STATION_TARGET_WORLD_HEIGHT);
    assert.equal(snap1.safeZoneCenterX, STATION_CENTER_X);
    assert.equal(snap1.safeZoneCenterY, STATION_CENTER_Y);
    assert.equal(snap1.roomCode.length, 6);

    const p1Init = findPlayer(client1, snap1.localSessionId);
    assert(p1Init, 'P1 debe existir en el snapshot de cliente');
    assert.equal(p1Init.assignedBayIndex, 0, 'P1 debe tener asignada Bahía B-1 (index 0)');
    assert.equal(p1Init.controlMode, 'SHIP');
    assert.equal(p1Init.isShipDocked, false);
    assert.equal(p1Init.pilotMaxHp, PILOT_BASE_MAX_HP);
    assert.equal(p1Init.pilotCurrentHp, PILOT_BASE_MAX_HP);
    assert.equal(Math.round(p1Init.x), HANGAR_BAYS[0].shipX);
    assert.equal(Math.round(p1Init.y), HANGAR_BAYS[0].shipY);
    console.log('  ✓ Sala Aegis-Hex 6400×6400 creada y Bahía B-1 sincronizada');

    // =========================================================================
    // 2. UNIÓN DE ALIADO P2 E INICIO DE PARTIDA
    // =========================================================================
    console.log('\n[2/7] Conectando segundo cliente P2 e iniciando partida...');
    const joined = await client2.joinRoomByCode(snap1.roomCode, 'Ingeniero', {
      endpointOverride: wsUrl,
    });
    assert.equal(joined, true, 'client2 debe unirse por código');

    await waitForCondition(
      () =>
        client1.getSnapshot().players.length === 2 &&
        client2.getSnapshot().players.length === 2,
      5000,
      'ambos clientes ven 2 jugadores'
    );

    const p2Id = client2.getSnapshot().localSessionId;
    const p1Id = client1.getSnapshot().localSessionId;
    const p2Init = findPlayer(client2, p2Id);
    assert(p2Init, 'P2 debe existir');
    assert.equal(p2Init.assignedBayIndex, 1, 'P2 debe tener asignada Bahía B-2 (index 1)');
    assert.equal(Math.round(p2Init.x), HANGAR_BAYS[1].shipX);
    assert.equal(Math.round(p2Init.y), HANGAR_BAYS[1].shipY);

    client1.requestStartMatch();
    await waitForCondition(
      () =>
        client1.getSnapshot().phase === 'IN_GAME' &&
        client2.getSnapshot().phase === 'IN_GAME',
      5000,
      'ambos clientes pasan a IN_GAME'
    );
    console.log('  ✓ Partida iniciada con 2 clientes en B-1 y B-2');

    // =========================================================================
    // 3. DESEMBARQUE (SHIP -> PILOT) + EMBARK_RESULT + NAVE ESTACIONADA VISIBLE
    // =========================================================================
    console.log('\n[3/7] Probando desembarque SHIP -> PILOT y evento EMBARK_RESULT...');
    const embarkEvents: EmbarkResultPayload[] = [];
    const unsubEmbark = client1.subscribeEmbarkResult((ev) => {
      embarkEvents.push(ev);
    });

    client1.requestToggleEmbark('DISEMBARK');

    await waitForCondition(
      () => {
        const p1 = findPlayer(client1, p1Id);
        const p1FromP2 = findPlayer(client2, p1Id);
        return (
          embarkEvents.length >= 1 &&
          p1?.controlMode === 'PILOT' &&
          p1FromP2?.controlMode === 'PILOT'
        );
      },
      5000,
      'desembarque sincronizado en P1 y P2'
    );

    const disembarkEv = embarkEvents[0];
    assert.equal(disembarkEv.accepted, true);
    assert.equal(disembarkEv.controlMode, 'PILOT');
    assert.equal(disembarkEv.isShipDocked, true);
    assert.equal(disembarkEv.assignedBayIndex, 0);

    const p1AsPilot = findPlayer(client1, p1Id)!;
    const p1SeenByP2 = findPlayer(client2, p1Id)!;
    assert.equal(p1AsPilot.isShipDocked, true);
    assert.equal(Math.round(p1AsPilot.shipX), HANGAR_BAYS[0].shipX);
    assert.equal(Math.round(p1AsPilot.shipY), HANGAR_BAYS[0].shipY);
    assert.equal(Math.round(p1AsPilot.x), HANGAR_BAYS[0].pilotSpawnX);
    assert.equal(Math.round(p1AsPilot.y), HANGAR_BAYS[0].pilotSpawnY);
    assert.equal(p1SeenByP2.isShipDocked, true);
    assert.equal(Math.round(p1SeenByP2.shipX), HANGAR_BAYS[0].shipX);
    assert.equal(Math.round(p1SeenByP2.shipY), HANGAR_BAYS[0].shipY);
    console.log('  ✓ Desembarque confirmado: piloto en (2430, 3855), nave estacionada en B-1 visible para ambos clientes');

    // =========================================================================
    // 4. MOVIMIENTO DE PILOTO, APERTURA DE PUERTA D-ARS-S, SIN DISPARO A PIE
    // =========================================================================
    console.log('\n[4/7] Probando movimiento a pie hacia Arsenal a través de D-ARS-S y bloqueo de disparo...');
    let seq1 = 1;
    // Primero alineamos X a 2480 (centro de D-ARS-S: X=2410..2550) y caminamos al norte hacia Y<3740
    for (let i = 0; i < 12; i++) {
      client1.sendPlayerInput({
        seq: seq1++,
        moveX: 0.4,
        moveY: -1,
        aimAngle: -Math.PI / 2,
        isPrimaryFirePressed: true, // Debe ser ignorado en modo PILOT
      });
      await delay(50);
    }
    for (let i = 0; i < 20; i++) {
      client1.sendPlayerInput({
        seq: seq1++,
        moveX: 0,
        moveY: -1,
        aimAngle: -Math.PI / 2,
        isPrimaryFirePressed: true,
      });
      await delay(50);
    }
    client1.sendPlayerInput({
      seq: seq1++,
      moveX: 0,
      moveY: 0,
      aimAngle: -Math.PI / 2,
      isPrimaryFirePressed: false,
    });

    await waitForCondition(
      () => {
        const p1 = findPlayer(client1, p1Id);
        return Boolean(p1 && resolveStationSpaceAtPosition(p1.x, p1.y) === 'ARSENAL');
      },
      5000,
      'piloto cruza D-ARS-S y entra en ARSENAL'
    );

    const p1InArsenal = findPlayer(client1, p1Id)!;
    assert.equal(resolveStationSpaceAtPosition(p1InArsenal.x, p1InArsenal.y), 'ARSENAL');
    assert.equal(p1InArsenal.shotsFiredCount, 0, 'El piloto a pie NO debe disparar armas');
    assert.equal(client1.getSnapshot().projectiles.length, 0);
    // La nave estacionada debe seguir fija en B-1 mientras el piloto está en Arsenal
    assert.equal(Math.round(p1InArsenal.shipX), HANGAR_BAYS[0].shipX);
    assert.equal(Math.round(p1InArsenal.shipY), HANGAR_BAYS[0].shipY);

    // Verificar coherencia entre predicción visual del cliente y colisión de puerta/muro
    const openDoorsAtThreshold = getAutoOpenedDoorIdsForPilots([{ x: 2480, y: 3760 }]);
    assert(openDoorsAtThreshold.has('D-ARS-S'), 'D-ARS-S debe abrirse automáticamente por proximidad');
    const predStep = resolvePilotStationCollisions(
      2480,
      3760,
      2480,
      3760 - PILOT_WALK_SPEED_PX_PER_SEC * 0.25,
      PILOT_RADIUS_PX,
      openDoorsAtThreshold,
      0,
      -PILOT_WALK_SPEED_PX_PER_SEC
    );
    assert(predStep.y < 3750, 'La predicción visual del cliente debe cruzar D-ARS-S sin bloquearse');
    console.log(`  ✓ Piloto entró en ARSENAL (${Math.round(p1InArsenal.x)}, ${Math.round(p1InArsenal.y)}), 0 disparos a pie, nave sigue en B-1`);

    // =========================================================================
    // 5. SINCRONIZACIÓN SIMULTÁNEA: P2 SALE EN NAVE POR ESCUDO SUR MIENTRAS P1 CAMINA
    // =========================================================================
    console.log('\n[5/7] Probando vuelo simultáneo de P2 por el Escudo Magnético Sur...');
    let seq2 = 1;
    // P2 está en B-2 (2770, 3980): mover al este hacia el carril central (X~3200)
    for (let i = 0; i < 36; i++) {
      client2.sendPlayerInput({
        seq: seq2++,
        moveX: 1,
        moveY: 0,
        aimAngle: 0,
        isPrimaryFirePressed: false,
      });
      await delay(50);
      const p2Now = findPlayer(client2, p2Id);
      if (p2Now && p2Now.x >= 3120) break;
    }
    // Ahora volar al sur atravesando el Escudo Magnético Sur (Y=4300)
    for (let i = 0; i < 40; i++) {
      client2.sendPlayerInput({
        seq: seq2++,
        moveX: 0,
        moveY: 1,
        aimAngle: Math.PI / 2,
        isPrimaryFirePressed: false,
      });
      await delay(50);
      const p2Now = findPlayer(client2, p2Id);
      if (p2Now && p2Now.y > STATION_HULL_RECT.maxY + 40) break;
    }
    client2.sendPlayerInput({
      seq: seq2++,
      moveX: 0,
      moveY: 0,
      aimAngle: Math.PI / 2,
      isPrimaryFirePressed: false,
    });

    await waitForCondition(
      () => {
        const p2SeenByP1 = findPlayer(client1, p2Id);
        return Boolean(p2SeenByP1 && p2SeenByP1.y > STATION_HULL_RECT.maxY + 20);
      },
      5000,
      'P1 ve a P2 saliendo al espacio exterior por el Escudo Sur'
    );

    const p2Outside = findPlayer(client1, p2Id)!;
    assert.equal(p2Outside.controlMode, 'SHIP');
    assert.equal(isPointInsideStationHull(p2Outside.x, p2Outside.y), false);
    assert.equal(resolveStationSpaceAtPosition(p2Outside.x, p2Outside.y), 'EXTERIOR');
    console.log(`  ✓ P2 salió en nave al espacio exterior (${Math.round(p2Outside.x)}, ${Math.round(p2Outside.y)}) mientras P1 seguía a pie en Aegis-Hex`);

    // =========================================================================
    // 6. RE-EMBARQUE (PILOT -> SHIP) Y VALIDACIÓN DE PROYECCIÓN DE MINIMAPA
    // =========================================================================
    console.log('\n[6/7] Regresando P1 a Bahía B-1 y probando re-embarque PILOT -> SHIP...');
    // Caminar de regreso al sur por D-ARS-S hacia B-1 (2430, 3855)
    for (let i = 0; i < 40; i++) {
      const cur = findPlayer(client1, p1Id)!;
      const dx = HANGAR_BAYS[0].pilotSpawnX - cur.x;
      const dy = HANGAR_BAYS[0].pilotSpawnY - cur.y;
      if (Math.hypot(dx, dy) <= 45) break;
      // Primero alinear con la abertura de D-ARS-S (X~2480) si aún está al norte de Y=3750
      const targetX = cur.y < 3765 ? 2480 : HANGAR_BAYS[0].pilotSpawnX;
      const targetY = cur.y < 3765 ? 3800 : HANGAR_BAYS[0].pilotSpawnY;
      const vx = targetX - cur.x;
      const vy = targetY - cur.y;
      const mag = Math.hypot(vx, vy) || 1;
      client1.sendPlayerInput({
        seq: seq1++,
        moveX: vx / mag,
        moveY: vy / mag,
        aimAngle: Math.PI / 2,
        isPrimaryFirePressed: false,
      });
      await delay(50);
    }
    client1.sendPlayerInput({
      seq: seq1++,
      moveX: 0,
      moveY: 0,
      aimAngle: Math.PI / 2,
      isPrimaryFirePressed: false,
    });

    await delay(120);
    const prevEmbarkCount = embarkEvents.length;
    client1.requestToggleEmbark('EMBARK');

    await waitForCondition(
      () => {
        const p1 = findPlayer(client1, p1Id);
        return (
          embarkEvents.length > prevEmbarkCount &&
          p1?.controlMode === 'SHIP' &&
          p1.isShipDocked === false
        );
      },
      5000,
      're-embarque PILOT -> SHIP en B-1'
    );

    const embarkEv = embarkEvents[embarkEvents.length - 1];
    assert.equal(embarkEv.accepted, true);
    assert.equal(embarkEv.controlMode, 'SHIP');
    assert.equal(embarkEv.isShipDocked, false);

    // Verificar invariantes geométricos de proyección del minimapa (6400×6400)
    const hullLeftPct = (STATION_HULL_RECT.minX / STATION_TARGET_WORLD_WIDTH) * 100;
    const hullWidthPct =
      ((STATION_HULL_RECT.maxX - STATION_HULL_RECT.minX) /
        STATION_TARGET_WORLD_WIDTH) *
      100;
    assert(hullLeftPct > 30 && hullLeftPct < 32, 'Casco centrado en X en minimapa 6400');
    assert(hullWidthPct > 37 && hullWidthPct < 38, 'Ancho del casco 2400/6400 = 37.5%');
    assert.equal(STATION_ROOMS.length, 9);
    assert.equal(STATION_SOUTH_MAGNETIC_SHIELD.widthPx, 700);
    unsubEmbark();
    console.log('  ✓ Re-embarque PILOT -> SHIP completado y proyección de minimapa verificada');

    // =========================================================================
    // 7. COMPATIBILIDAD CON MODO ONLINE CLÁSICO (stationMode: false, 4200×4200)
    // =========================================================================
    console.log('\n[7/7] Verificando compatibilidad del modo Online Clásico (4200×4200)...');
    const classicCreated = await classicClient.createPrivateRoom('Clasico', {
      stationMode: false,
      endpointOverride: wsUrl,
    });
    assert.equal(classicCreated, true);

    await waitForCondition(
      () =>
        classicClient.getSnapshot().connectionState === 'CONNECTED' &&
        classicClient.getSnapshot().players.length === 1,
      5000,
      'classicClient conectado'
    );

    const classicSnap = classicClient.getSnapshot();
    assert.equal(classicSnap.stationLayoutActive, false);
    assert.equal(classicSnap.worldWidth, 4200);
    assert.equal(classicSnap.worldHeight, 4200);
    assert.equal(classicSnap.safeZoneCenterX, 2100);
    assert.equal(classicSnap.safeZoneCenterY, 2100);

    classicClient.requestStartMatch();
    await waitForCondition(
      () => classicClient.getSnapshot().phase === 'IN_GAME',
      4000,
      'classicClient IN_GAME'
    );

    const classicEmbarkResults: EmbarkResultPayload[] = [];
    classicClient.subscribeEmbarkResult((ev) => classicEmbarkResults.push(ev));
    classicClient.requestToggleEmbark('TOGGLE');
    await waitForCondition(
      () => classicEmbarkResults.length >= 1,
      3000,
      'rechazo limpio de embarque en modo clásico'
    );
    assert.equal(classicEmbarkResults[0].accepted, false);
    console.log('  ✓ Modo Online Clásico 4200×4200 intacto y sin regresiones');

    console.log('\n✅ TODAS LAS PRUEBAS DE ETAPA 3 (7/7) SUPERADAS CON ÉXITO');
  } finally {
    await Promise.allSettled([
      client1.leaveRoom(),
      client2.leaveRoom(),
      classicClient.leaveRoom(),
    ]);
    await gameServer.gracefullyShutdown(false);
  }
}

main().catch((err) => {
  console.error('\n❌ ERROR EN PRUEBAS DE ETAPA 3:', err);
  process.exit(1);
});
