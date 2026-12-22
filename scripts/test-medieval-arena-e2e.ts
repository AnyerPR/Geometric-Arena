/**
 * ARENA MEDIEVAL — SUITE DE PRUEBAS E2E Y SEGURIDAD
 *
 * Verifica:
 *  1. Integridad real en disco de todos los assets medievales referenciados.
 *  2. Motor determinista MedievalMatchEngine: límites elípticos del coliseo,
 *     pilares, alcance exacto, anti-doble-golpe, bloqueo direccional + rotura de guardia,
 *     tope mínimo de velocidad de ataque (340 ms) y protección anti-deriva de entradas.
 *  3. Cuentas independientes: estado inicial (Nv.1, Lanza Básica gratuita, 0 pts),
 *     rechazo de manipulación desde cliente en solo-checkpoint (403).
 *  4. Partida online real 1 vs 1 en sala Colyseus `medieval_arena_pvp`:
 *     movimiento, combate real validado por servidor, finalización, otorgamiento
 *     atómico de Estelas + XP de Gladiador + subida de nivel + 1 punto por nivel.
 *  5. Endpoints HTTP `/api/medieval/*`: personalización, asignación de atributos
 *     (límites y rechazo sin puntos), compra y equipamiento de armas medievales
 *     (rechazo sin Estelas, rechazo sin poseer arma, sin duplicados).
 *  6. Persistencia tras relogin, aislamiento estricto entre cuentas y carga
 *     autoritativa del arma y atributos en la siguiente partida.
 *  7. Seguridad de HUD móvil (`clampHudElementLayout`).
 *
 * Ejecutar con:
 *   npx tsx scripts/test-medieval-arena-e2e.ts
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { Client as ColyseusClient, type Room } from '@colyseus/sdk';
import {
  applyGladiatorXpGain,
  computeGladiatorDerivedStats,
  computeMedievalMatchXpReward,
  createInitialGladiatorProfile,
  DEFAULT_MEDIEVAL_WEAPON_ID,
  GLADIATOR_COLORS,
  MEDIEVAL_ARENA_OBSTACLES,
  MEDIEVAL_CLIENT_MESSAGES,
  MEDIEVAL_COLISEUM_CENTER_X,
  MEDIEVAL_COLISEUM_CENTER_Y,
  MEDIEVAL_COMBAT_RX,
  MEDIEVAL_COMBAT_RY,
  MEDIEVAL_GLADIATOR_RADIUS,
  MEDIEVAL_MATCH_REWARDS,
  MEDIEVAL_MIN_ATTACK_COOLDOWN_MS,
  MEDIEVAL_NETWORK_CONFIG,
  MEDIEVAL_ROOM_NAME,
  MEDIEVAL_SERVER_MESSAGES,
  MEDIEVAL_WEAPONS_CATALOG,
  type MedievalCombatEventPayload,
  type MedievalMatchResultPayload,
} from '../shared/config/MedievalArenaConfig';
import { MedievalMatchEngine } from '../shared/medieval/MedievalMatchEngine';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createHttpApp } from '../server/http/createHttpApp';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import {
  AccountAuthService,
  setSharedAccountAuthService,
} from '../server/auth/AccountAuthService';
import { InMemoryAccountPersistenceStore } from '../server/persistence/FirebaseAdminStore';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 8000,
  label = 'condición'
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await sleep(20);
  }
  throw new Error(`Timeout esperando condición: ${label}`);
}

interface HttpJsonResult<T = Record<string, unknown>> {
  readonly status: number;
  readonly body: T;
}

async function httpJson<T = Record<string, unknown>>(
  baseUrl: string,
  route: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH';
    body?: unknown;
    token?: string;
    ip?: string;
  } = {}
): Promise<HttpJsonResult<T>> {
  const url = new URL(route, baseUrl);
  const payload =
    options.body !== undefined ? JSON.stringify(options.body) : undefined;

  return new Promise((resolve, reject) => {
    const req = http.request(
      url,
      {
        method: options.method ?? 'GET',
        headers: {
          Accept: 'application/json',
          ...(payload
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload).toString(),
              }
            : {}),
          ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
          ...(options.ip ? { 'X-Forwarded-For': options.ip } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: unknown = {};
          try {
            parsed = text ? JSON.parse(text) : {};
          } catch {
            parsed = { raw: text };
          }
          resolve({
            status: res.statusCode ?? 0,
            body: parsed as T,
          });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function startTestServer(authService: AccountAuthService): Promise<{
  baseUrl: string;
  wsUrl: string;
  close: () => Promise<void>;
}> {
  setSharedAccountAuthService(authService);
  const config = {
    ...loadServerConfig(),
    port: 0,
    standaloneServer: true,
    disconnectGraceMsInGame: 250,
  };
  const app = createHttpApp(config);
  const server = http.createServer(app);
  const { gameServer } = createColyseusServer({
    httpServer: server,
    gracefullyShutdown: false,
    greet: false,
  });

  await gameServer.listen(0, '127.0.0.1');
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    wsUrl: `ws://127.0.0.1:${addr.port}`,
    close: async () => {
      await gameServer.gracefullyShutdown(false);
    },
  };
}

function testAssetsExistOnDisk(): void {
  const publicDir = path.resolve(process.cwd(), 'public');
  const allPaths = new Set<string>();

  for (const color of GLADIATOR_COLORS) {
    allPaths.add(color.bodyAssetPath);
    allPaths.add(color.handAssetPath);
  }
  for (const weapon of MEDIEVAL_WEAPONS_CATALOG) {
    allPaths.add(weapon.assetPath);
    allPaths.add(weapon.shieldAssetPath);
  }
  const assetsConfigSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/game/config/MedievalAssetsConfig.ts'),
    'utf8'
  );
  const regex = /assets\/aistudio\/[A-Za-z0-9_.\-]+\.(?:png|mp3|ogg|wav)/g;
  for (const match of assetsConfigSource.matchAll(regex)) {
    allPaths.add(match[0]);
  }

  for (const p of allPaths) {
    const clean = p.replace(/^\/+/, '');
    const full = path.join(publicDir, clean);
    assert.ok(
      fs.existsSync(full),
      `Asset medieval faltante en disco: ${p} (${full})`
    );
  }
  console.log(
    `  [PASS] 1. Integridad de assets medievales en disco (${allPaths.size} archivos verificados).`
  );
}

function testDeterministicEngine(): void {
  // 2a. Hard floor de velocidad de ataque incluso con arma más rápida + 15/15 pts
  const maxSpeedDagger = computeGladiatorDerivedStats(
    { vitality: 15, attack: 15, defense: 15, attackSpeed: 15 },
    'DAGGER_GLADIATOR'
  );
  assert.ok(
    maxSpeedDagger.attackCooldownMs >= MEDIEVAL_MIN_ATTACK_COOLDOWN_MS,
    `Cooldown mínimo violado: ${maxSpeedDagger.attackCooldownMs}`
  );
  assert.equal(maxSpeedDagger.maxHp, 230, 'Vida máxima con 15/15 debe ser 230 HP');
  assert.ok(
    maxSpeedDagger.defenseReduction <= 0.24001,
    'Defensa pasiva no debe superar 24%'
  );

  // 2b. Motor de combate: límites del coliseo, colisión con pilares, alcance exacto,
  // anti-doble-golpe, bloqueo con escudo y rotura de guardia, anti-deriva de inputs.
  const capturedEvents: MedievalCombatEventPayload[] = [];
  const engine = new MedievalMatchEngine('test-match-1', {
    inputTimeoutMs: MEDIEVAL_NETWORK_CONFIG.inputWatchdogTimeoutMs,
    onCombatEvent: (ev) => capturedEvents.push(ev),
  });

  const p1 = createInitialGladiatorProfile('Maximus');
  const p2 = createInitialGladiatorProfile('Spartacus');
  const g1 = engine.addParticipant({
    sessionId: 's1',
    accountId: 'acc1',
    isAuthenticated: true,
    slotIndex: 0,
    name: p1.name,
    colorId: p1.colorId,
    level: p1.level,
    weaponId: p1.equippedWeaponId,
    attributes: p1.attributes,
  });
  const g2 = engine.addParticipant({
    sessionId: 's2',
    accountId: 'acc2',
    isAuthenticated: true,
    slotIndex: 1,
    name: p2.name,
    colorId: p2.colorId,
    level: p2.level,
    weaponId: p2.equippedWeaponId,
    attributes: p2.attributes,
  });
  engine.startCountdown();
  assert.equal(engine.phase, 'COUNTDOWN');

  // Avanzar countdown (3s)
  for (let i = 0; i < 100; i++) {
    engine.step(33);
  }
  assert.equal(engine.phase, 'IN_GAME');
  assert.equal(g1.spawnProtectionRemainingMs, 0);

  // Probar límites elípticos del coliseo: empujar s1 hacia el extremo derecho
  let seq1 = 1;
  for (let i = 0; i < 150; i++) {
    engine.setParticipantInput('s1', {
      seq: seq1++,
      moveX: 1,
      moveY: 0,
      aimAngle: 0,
      attacking: false,
      blocking: false,
    });
    engine.step(33);
  }
  const normX =
    (g1.x - MEDIEVAL_COLISEUM_CENTER_X) /
    (MEDIEVAL_COMBAT_RX - MEDIEVAL_GLADIATOR_RADIUS);
  const normY =
    (g1.y - MEDIEVAL_COLISEUM_CENTER_Y) /
    (MEDIEVAL_COMBAT_RY - MEDIEVAL_GLADIATOR_RADIUS);
  assert.ok(
    normX * normX + normY * normY <= 1.02,
    `Gladiador salió del límite elíptico: (${g1.x}, ${g1.y})`
  );

  // Probar colisión física con pilar de piedra
  const pillar = MEDIEVAL_ARENA_OBSTACLES[0];
  g1.x = pillar.x;
  g1.y = pillar.y;
  engine.setParticipantInput('s1', {
    seq: seq1++,
    moveX: 0,
    moveY: 0,
    aimAngle: 0,
    attacking: false,
    blocking: false,
  });
  engine.step(33);
  const distToPillar = Math.hypot(g1.x - pillar.x, g1.y - pillar.y);
  assert.ok(
    distToPillar >= pillar.radius + MEDIEVAL_GLADIATOR_RADIUS - 0.5,
    `Gladiador atravesó pilar de piedra: dist=${distToPillar}`
  );

  // Probar ataque fuera de alcance (0 daño)
  g1.x = 600;
  g1.y = 560;
  g2.x = 1000;
  g2.y = 560;
  const hpBeforeFar = g2.hp;
  engine.setParticipantInput('s1', {
    seq: seq1++,
    moveX: 0,
    moveY: 0,
    aimAngle: 0,
    attacking: true,
    blocking: false,
  });
  for (let i = 0; i < 20; i++) {
    engine.setParticipantInput('s1', {
      seq: seq1++,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      attacking: false,
      blocking: false,
    });
    engine.step(33);
  }
  assert.equal(g2.hp, hpBeforeFar, 'Ataque fuera de alcance no debe infligir daño');

  // Probar ataque en alcance exacto: debe impactar EXACTAMENTE 1 vez por attackId (sin doble golpe)
  capturedEvents.length = 0;
  g1.x = 760;
  g1.y = 560;
  g2.x = 835;
  g2.y = 560;
  g2.hp = g2.maxHp;
  g1.attackCooldownRemainingMs = 0;
  const hpBeforeNear = g2.hp;
  engine.setParticipantInput('s1', {
    seq: seq1++,
    moveX: 0,
    moveY: 0,
    aimAngle: 0,
    attacking: true,
    blocking: false,
  });
  for (let i = 0; i < 20; i++) {
    engine.setParticipantInput('s1', {
      seq: seq1++,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      attacking: false,
      blocking: false,
    });
    engine.step(33);
  }
  const hitEvents = capturedEvents.filter((e) => e.type === 'HIT_LANDED').length;
  assert.equal(
    hitEvents,
    1,
    `Un ataque debe golpear exactamente 1 vez, golpeó ${hitEvents}`
  );
  const unblockedDamage = hpBeforeNear - g2.hp;
  assert.ok(unblockedDamage > 0, 'El golpe en alcance debe infligir daño');

  // Probar bloqueo direccional con escudo (reducción ~55% + consumo de guardia)
  capturedEvents.length = 0;
  g1.x = 760;
  g1.y = 560;
  g2.x = 835;
  g2.y = 560;
  g2.hp = g2.maxHp;
  g2.guardStamina = 100;
  g1.attackCooldownRemainingMs = 0;
  let seq2 = 1;
  // s2 mira hacia s1 (Math.PI) y bloquea
  engine.setParticipantInput('s2', {
    seq: seq2++,
    moveX: 0,
    moveY: 0,
    aimAngle: Math.PI,
    attacking: false,
    blocking: true,
  });
  engine.step(33);
  engine.setParticipantInput('s1', {
    seq: seq1++,
    moveX: 0,
    moveY: 0,
    aimAngle: 0,
    attacking: true,
    blocking: false,
  });
  for (let i = 0; i < 20; i++) {
    engine.setParticipantInput('s2', {
      seq: seq2++,
      moveX: 0,
      moveY: 0,
      aimAngle: Math.PI,
      attacking: false,
      blocking: true,
    });
    engine.setParticipantInput('s1', {
      seq: seq1++,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      attacking: false,
      blocking: false,
    });
    engine.step(33);
  }
  const blockedDamage = g2.maxHp - g2.hp;
  const blockedEvents = capturedEvents.filter((e) => e.type === 'HIT_BLOCKED').length;
  assert.equal(blockedEvents, 1, 'Debe registrarse evento HIT_BLOCKED');
  assert.ok(
    blockedDamage < unblockedDamage,
    `El bloqueo debe reducir daño (${blockedDamage} < ${unblockedDamage})`
  );
  assert.ok(g2.guardStamina < 100, 'Bloquear debe consumir estamina de guardia');

  // Probar anti-stuck: secuencia antigua ignorada + watchdog detiene movimiento residual
  const acceptedStale = engine.setParticipantInput('s1', {
    seq: seq1 - 5,
    moveX: 1,
    moveY: 0,
    aimAngle: 0,
    attacking: false,
    blocking: false,
  });
  assert.equal(acceptedStale, false, 'Paquete con seq antiguo debe rechazarse');

  engine.setParticipantInput('s1', {
    seq: seq1++,
    moveX: 1,
    moveY: 0,
    aimAngle: 0,
    attacking: false,
    blocking: false,
  });
  engine.step(33);
  assert.ok(Math.abs(g1.vx) > 50, 'Gladiador debe moverse con input válido');

  // Avanzar más allá del timeout del watchdog sin nuevas entradas -> debe detenerse
  for (let i = 0; i < 18; i++) {
    engine.step(33);
  }
  assert.equal(g1.vx, 0, 'Watchdog debe detener velocidad residual X');
  assert.equal(g1.vy, 0, 'Watchdog debe detener velocidad residual Y');

  // Probar progresión XP -> +1 punto exacto por subida de nivel
  const lvlUp = applyGladiatorXpGain(createInitialGladiatorProfile('Test'), 260);
  assert.ok(lvlUp.levelsGained >= 2, '260 XP debe subir al menos 2 niveles desde Nv.1');
  assert.equal(
    lvlUp.pointsGained,
    lvlUp.levelsGained,
    'Cada nivel debe otorgar exactamente +1 punto de atributo'
  );
  assert.equal(lvlUp.profile.availableAttributePoints, lvlUp.levelsGained);

  console.log(
    '  [PASS] 2. Motor determinista MedievalMatchEngine (coliseo, pilares, hitboxes, bloqueo, cap 340ms, anti-deriva).'
  );
}

async function testMobileHudClamping(): Promise<void> {
  const hudStorePath = '../src/game/systems/HudLayoutStore.ts';
  const hudMod = (await import(hudStorePath)) as {
    clampHudElementLayout: (
      raw: unknown,
      fallback: {
        xPct: number;
        yPct: number;
        scale: number;
        opacity: number;
        visible: boolean;
      }
    ) => {
      xPct: number;
      yPct: number;
      scale: number;
      opacity: number;
      visible: boolean;
    };
  };
  const fallback = {
    xPct: 50,
    yPct: 50,
    scale: 1,
    opacity: 0.9,
    visible: true,
  };
  const clamped = hudMod.clampHudElementLayout(
    {
      xPct: 150,
      yPct: -40,
      scale: 3.0,
      opacity: 0.1,
      visible: true,
    },
    fallback
  );
  assert.ok(clamped.xPct === 96, `HUD xPct debe acotarse a 96 (actual: ${clamped.xPct})`);
  assert.ok(clamped.yPct === 8, `HUD yPct debe acotarse a 8 (actual: ${clamped.yPct})`);
  assert.ok(clamped.scale === 1.45, `HUD scale debe acotarse a 1.45 (actual: ${clamped.scale})`);
  assert.ok(clamped.opacity === 0.35, `HUD opacity debe acotarse a 0.35 (actual: ${clamped.opacity})`);
  console.log('  [PASS] 3. Adaptación móvil y acotado seguro de HUD táctil.');
}

async function run(): Promise<void> {
  console.log('=== ARENA MEDIEVAL — SUITE DE VERIFICACIÓN E2E ===');
  testAssetsExistOnDisk();
  testDeterministicEngine();
  await testMobileHudClamping();

  const store = new InMemoryAccountPersistenceStore();
  const authService = new AccountAuthService({ store });
  const srv = await startTestServer(authService);

  try {
    // 4. Registrar dos cuentas independientes (Gladiador A y Gladiador B)
    const regA = await httpJson<{
      ok: boolean;
      accessToken: string;
      account: { accountId: string; username: string };
      progress: {
        resources: { estelas: number };
        gladiator: {
          name: string;
          colorId: string;
          level: number;
          xp: number;
          availableAttributePoints: number;
          ownedWeaponIds: string[];
          equippedWeaponId: string;
          attributes: Record<string, number>;
        };
      };
    }>(srv.baseUrl, '/api/auth/register', {
      method: 'POST',
      ip: '10.0.1.1',
      body: {
        username: 'GladiadorA',
        email: 'gladiadora@test.local',
        password: 'ArenaPassword1!',
      },
    });
    assert.equal(regA.status, 201, `Registro A falló: ${JSON.stringify(regA.body)}`);
    assert.equal(regA.body.progress.gladiator.level, 1);
    assert.equal(regA.body.progress.gladiator.availableAttributePoints, 0);
    assert.equal(
      regA.body.progress.gladiator.equippedWeaponId,
      DEFAULT_MEDIEVAL_WEAPON_ID
    );
    assert.deepEqual(regA.body.progress.gladiator.ownedWeaponIds, [
      DEFAULT_MEDIEVAL_WEAPON_ID,
    ]);

    const regB = await httpJson<{
      ok: boolean;
      accessToken: string;
      account: { accountId: string; username: string };
      progress: typeof regA.body.progress;
    }>(srv.baseUrl, '/api/auth/register', {
      method: 'POST',
      ip: '10.0.1.2',
      body: {
        username: 'GladiadorB',
        email: 'gladiadorb@test.local',
        password: 'ArenaPassword2!',
      },
    });
    assert.equal(regB.status, 201);

    const tokenA = regA.body.accessToken;
    const tokenB = regB.body.accessToken;
    assert.ok(tokenA && tokenB, 'Ambos accessToken deben estar presentes');

    // 5. Seguridad: bloquear intento del cliente de inyectar gladiator/medieval vía solo-checkpoint
    const tamperRes = await httpJson(
      srv.baseUrl,
      '/api/account/progress/solo-checkpoint',
      {
        method: 'POST',
        token: tokenA,
        ip: '10.0.1.1',
        body: {
          soloBestLevel: 5,
          gladiator: { level: 30, availableAttributePoints: 99 },
        },
      }
    );
    assert.equal(
      tamperRes.status,
      403,
      `solo-checkpoint debió rechazar gladiator con 403, obtuvo ${tamperRes.status}`
    );

    // Rechazar compra sin Estelas suficientes y equipamiento de arma no poseída
    const poorBuy = await httpJson(srv.baseUrl, '/api/medieval/shop/purchase', {
      method: 'POST',
      token: tokenA,
      ip: '10.0.1.1',
      body: { weaponId: 'SWORD_IRON' },
    });
    assert.equal(poorBuy.status, 400, 'Compra sin Estelas debe retornar 400');

    const unownedEquip = await httpJson(srv.baseUrl, '/api/medieval/shop/equip', {
      method: 'POST',
      token: tokenA,
      ip: '10.0.1.1',
      body: { weaponId: 'GREATSWORD' },
    });
    assert.equal(unownedEquip.status, 403, 'Equipar arma no comprada debe retornar 403');

    const noPointsAlloc = await httpJson(
      srv.baseUrl,
      '/api/medieval/gladiator/allocate',
      {
        method: 'POST',
        token: tokenA,
        ip: '10.0.1.1',
        body: { attribute: 'attack' },
      }
    );
    assert.equal(noPointsAlloc.status, 400, 'Asignar atributo con 0 puntos debe retornar 400');
    console.log(
      '  [PASS] 4. Seguridad servidor (rechazo 403 en manipulación, 400 sin Estelas, 403 arma no poseída, 400 sin puntos).'
    );

    // 6. Partida online real 1 vs 1 en Colyseus `medieval_arena_pvp`
    const clientA = new ColyseusClient(srv.wsUrl);
    const clientB = new ColyseusClient(srv.wsUrl);

    const roomA: Room = await clientA.joinOrCreate(MEDIEVAL_ROOM_NAME, {
      accessToken: tokenA,
    });
    const roomB: Room = await clientB.joinOrCreate(MEDIEVAL_ROOM_NAME, {
      accessToken: tokenB,
    });

    let resultA: MedievalMatchResultPayload | null = null;
    roomA.onMessage(
      MEDIEVAL_SERVER_MESSAGES.MATCH_RESULT,
      (p: MedievalMatchResultPayload) => {
        resultA = p;
      }
    );
    roomB.onMessage(MEDIEVAL_SERVER_MESSAGES.MATCH_RESULT, () => {});
    roomA.onMessage(MEDIEVAL_SERVER_MESSAGES.COMBAT_EVENT, () => {});
    roomB.onMessage(MEDIEVAL_SERVER_MESSAGES.COMBAT_EVENT, () => {});

    // Esperar a que la sala pase de COUNTDOWN a IN_GAME
    await waitForCondition(
      () => (roomA.state as { phase?: string })?.phase === 'IN_GAME',
      7000,
      'Sala medieval pasa a IN_GAME'
    );

    // Mover a ambos gladiadores hacia el centro y ejecutar ataques reales hasta que A consiga 1 baja
    let seqA = 1;
    let seqB = 1;
    for (let i = 0; i < 120; i++) {
      const stateNow = roomA.state as unknown as {
        gladiators: {
          get: (id: string) => { x: number; y: number; kills: number } | undefined;
        };
      };
      const ga = stateNow.gladiators.get(roomA.sessionId);
      const gb = stateNow.gladiators.get(roomB.sessionId);
      const dist = ga && gb ? Math.hypot(gb.x - ga.x, gb.y - ga.y) : 500;
      const aimA = ga && gb ? Math.atan2(gb.y - ga.y, gb.x - ga.x) : 0;

      roomA.send(MEDIEVAL_CLIENT_MESSAGES.INPUT, {
        seq: seqA++,
        moveX: dist > 65 ? 1 : 0,
        moveY: 0,
        aimAngle: aimA,
        attacking: dist <= 110,
        blocking: false,
      });
      roomB.send(MEDIEVAL_CLIENT_MESSAGES.INPUT, {
        seq: seqB++,
        moveX: dist > 65 ? -1 : 0,
        moveY: 0,
        aimAngle: Math.PI,
        attacking: false,
        blocking: false,
      });

      if (ga && ga.kills >= 1) {
        break;
      }
      await sleep(35);
    }

    const stateA = roomA.state as unknown as {
      gladiators: {
        get: (id: string) => {
          x: number;
          y: number;
          weaponId: string;
          level: number;
          maxHp: number;
          kills: number;
        } | undefined;
      };
    };
    const gladStateA = stateA.gladiators.get(roomA.sessionId);
    const gladStateB = stateA.gladiators.get(roomB.sessionId);
    assert.ok(gladStateA && gladStateB, 'Ambos gladiadores deben existir en el estado Colyseus');
    assert.equal(gladStateA.weaponId, 'SPEAR_BASIC');
    assert.ok(gladStateA.x > 460, `Gladiador A debió avanzar hacia el centro (x=${gladStateA.x})`);
    assert.ok(gladStateA.kills >= 1, `Gladiador A debió lograr al menos 1 eliminación real (kills=${gladStateA.kills})`);

    // Finalizar combate por retirada voluntaria de B -> A gana con >= 1 baja (95 + 14 = 109 XP -> Nv.2)
    await roomB.leave(true);
    await waitForCondition(
      () => resultA !== null,
      5000,
      'Resultado final de Arena Medieval recibido'
    );
    assert.ok(resultA !== null);
    const winnerRecord = (resultA as MedievalMatchResultPayload).players.find(
      (p) => p.sessionId === roomA.sessionId
    );
    assert.ok(winnerRecord, 'Registro de ganador presente');
    assert.equal(winnerRecord.outcome, 'WIN');
    assert.equal(winnerRecord.estelasEarned, MEDIEVAL_MATCH_REWARDS.WIN.estelas);
    assert.equal(
      winnerRecord.xpEarned,
      computeMedievalMatchXpReward('WIN', winnerRecord.kills)
    );
    assert.equal(
      winnerRecord.levelsGained,
      1,
      `XP de victoria (${winnerRecord.xpEarned}) debe subir exactamente 1 nivel (req 100 XP)`
    );
    assert.equal(winnerRecord.newLevel, 2);
    assert.equal(winnerRecord.persistedToAccount, true);
    await roomA.leave(true);
    console.log(
      '  [PASS] 5. Combate real 1v1 en Colyseus `medieval_arena_pvp` (baja real + liquidación atómica Estelas/XP/Nv.2).'
    );

    // 7. Verificar perfil persistido en servidor, asignación de punto de atributo y personalización
    const meA = await httpJson<{
      ok: boolean;
      progress: typeof regA.body.progress;
    }>(srv.baseUrl, '/api/account/me', {
      token: tokenA,
      ip: '10.0.1.1',
    });
    assert.equal(meA.status, 200);
    assert.equal(meA.body.progress.gladiator.level, 2);
    assert.equal(meA.body.progress.gladiator.availableAttributePoints, 1);
    assert.equal(
      meA.body.progress.resources.estelas,
      MEDIEVAL_MATCH_REWARDS.WIN.estelas
    );

    // Asignar el punto de atributo ganado a 'vitality'
    const allocRes = await httpJson<{
      ok: boolean;
      progress: typeof regA.body.progress;
    }>(srv.baseUrl, '/api/medieval/gladiator/allocate', {
      method: 'POST',
      token: tokenA,
      ip: '10.0.1.1',
      body: { attribute: 'vitality' },
    });
    assert.equal(allocRes.status, 200);
    assert.equal(allocRes.body.progress.gladiator.attributes.vitality, 1);
    assert.equal(allocRes.body.progress.gladiator.availableAttributePoints, 0);

    // Intentar gastar un segundo punto -> debe rechazarse (400)
    const allocAgain = await httpJson(
      srv.baseUrl,
      '/api/medieval/gladiator/allocate',
      {
        method: 'POST',
        token: tokenA,
        ip: '10.0.1.1',
        body: { attribute: 'attack' },
      }
    );
    assert.equal(allocAgain.status, 400);

    // Personalizar nombre y color del Gladiador A
    const customRes = await httpJson<{
      ok: boolean;
      progress: typeof regA.body.progress;
    }>(srv.baseUrl, '/api/medieval/gladiator/customize', {
      method: 'PATCH',
      token: tokenA,
      ip: '10.0.1.1',
      body: { name: 'Aurelio Rex', colorId: 'PURPLE' },
    });
    assert.equal(customRes.status, 200);
    assert.equal(customRes.body.progress.gladiator.name, 'Aurelio Rex');
    assert.equal(customRes.body.progress.gladiator.colorId, 'PURPLE');

    // Otorgar Estelas legítimas vía recompensa autoritativa para comprar SWORD_IRON (650 Estelas)
    await authService.applyAuthoritativeRewardOnce(
      regA.body.account.accountId,
      'test_medieval_purse_1',
      (current) => ({
        ...current,
        lastSavedSource: 'MEDIEVAL_MATCH',
        resources: {
          ...current.resources,
          estelas: current.resources.estelas + 700,
        },
      })
    );

    const buyRes = await httpJson<{
      ok: boolean;
      progress: typeof regA.body.progress;
    }>(srv.baseUrl, '/api/medieval/shop/purchase', {
      method: 'POST',
      token: tokenA,
      ip: '10.0.1.1',
      body: { weaponId: 'SWORD_IRON' },
    });
    assert.equal(buyRes.status, 200);
    assert.ok(buyRes.body.progress.gladiator.ownedWeaponIds.includes('SWORD_IRON'));
    assert.equal(
      buyRes.body.progress.resources.estelas,
      MEDIEVAL_MATCH_REWARDS.WIN.estelas + 700 - 650,
      'Debe descontar exactamente 650 Estelas'
    );

    // Compra duplicada no debe descontar Estelas otra vez
    const dupBuyRes = await httpJson<{
      ok: boolean;
      progress: typeof regA.body.progress;
    }>(srv.baseUrl, '/api/medieval/shop/purchase', {
      method: 'POST',
      token: tokenA,
      ip: '10.0.1.1',
      body: { weaponId: 'SWORD_IRON' },
    });
    assert.equal(dupBuyRes.status, 200);
    assert.equal(
      dupBuyRes.body.progress.resources.estelas,
      buyRes.body.progress.resources.estelas,
      'Compra duplicada no debe descontar saldo'
    );

    // Equipar SWORD_IRON
    const equipRes = await httpJson<{
      ok: boolean;
      progress: typeof regA.body.progress;
    }>(srv.baseUrl, '/api/medieval/shop/equip', {
      method: 'POST',
      token: tokenA,
      ip: '10.0.1.1',
      body: { weaponId: 'SWORD_IRON' },
    });
    assert.equal(equipRes.status, 200);
    assert.equal(equipRes.body.progress.gladiator.equippedWeaponId, 'SWORD_IRON');
    console.log(
      '  [PASS] 6. Atributos, personalización, compra y equipamiento medieval validados en servidor.'
    );

    // 8. Persistencia tras relogin + aislamiento estricto entre cuentas + carga en siguiente partida
    const reloginA = await httpJson<{
      ok: boolean;
      accessToken: string;
      progress: typeof regA.body.progress;
    }>(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      ip: '10.0.1.1',
      body: { identifier: 'GladiadorA', password: 'ArenaPassword1!' },
    });
    assert.equal(reloginA.status, 200);
    assert.equal(reloginA.body.progress.gladiator.name, 'Aurelio Rex');
    assert.equal(reloginA.body.progress.gladiator.colorId, 'PURPLE');
    assert.equal(reloginA.body.progress.gladiator.level, 2);
    assert.equal(reloginA.body.progress.gladiator.attributes.vitality, 1);
    assert.equal(reloginA.body.progress.gladiator.equippedWeaponId, 'SWORD_IRON');

    // Verificar aislamiento de Cuenta B (sigue con su propio gladiador independiente)
    const meB = await httpJson<{
      ok: boolean;
      progress: typeof regB.body.progress;
    }>(srv.baseUrl, '/api/account/me', {
      token: tokenB,
      ip: '10.0.1.2',
    });
    assert.equal(meB.status, 200);
    assert.equal(meB.body.progress.gladiator.equippedWeaponId, 'SPEAR_BASIC');
    assert.equal(meB.body.progress.gladiator.attributes.vitality, 0);
    assert.notEqual(meB.body.progress.gladiator.name, 'Aurelio Rex');

    // Entrar a una nueva partida con Cuenta A y comprobar que la sala carga SWORD_IRON + 146 HP (140 + 6 por +1 vitality)
    const roomA2: Room = await clientA.joinOrCreate(MEDIEVAL_ROOM_NAME, {
      accessToken: reloginA.body.accessToken,
    });
    await waitForCondition(
      () => {
        const s = roomA2.state as unknown as {
          gladiators?: { get: (id: string) => unknown };
        };
        return Boolean(s?.gladiators?.get(roomA2.sessionId));
      },
      4000,
      'Estado de gladiador A en segunda partida'
    );
    const loadedA2 = (
      roomA2.state as unknown as {
        gladiators: {
          get: (id: string) => {
            name: string;
            colorId: string;
            weaponId: string;
            level: number;
            maxHp: number;
          };
        };
      }
    ).gladiators.get(roomA2.sessionId);
    assert.equal(loadedA2.name, 'Aurelio Rex');
    assert.equal(loadedA2.colorId, 'PURPLE');
    assert.equal(loadedA2.weaponId, 'SWORD_IRON');
    assert.equal(loadedA2.level, 2);
    assert.equal(
      loadedA2.maxHp,
      146,
      'Debe aplicar +6 HP de +1 Vitalidad desde servidor'
    );
    await roomA2.leave(true);
    console.log(
      '  [PASS] 7. Persistencia tras relogin, aislamiento entre cuentas y carga autoritativa en partida.'
    );

    console.log('=== TODAS LAS PRUEBAS E2E DE ARENA MEDIEVAL SUPERADAS (7/7) ===');
  } finally {
    await srv.close();
  }
}

run().catch((err) => {
  console.error('Fallo en suite E2E de Arena Medieval:', err);
  process.exit(1);
});
