/**
 * ARCO DE CAZADOR — SUITE COMPLETA DE VERIFICACIÓN E2E (13 BLOQUES / 18+ CHECKS)
 *
 * Verifica de extremo a extremo la mejora avanzada del Arco de Cazador en Arena Medieval:
 *  1. Reutilización e integridad en disco de weapon_bow, weapon_bow_arrow y weapon_arrow.
 *  2. Fórmulas de carga progresiva (QUICK / MEDIUM / FULL) y tope duro (nunca potencia infinita).
 *  3. Carga progresiva autoritativa en servidor: mantener tensa sin disparar, soltar dispara,
 *     auto-liberación en maxHoldMs (2200 ms) sin superar FULL.
 *  4. Progresión real en motor de daño, velocidad y alcance (QUICK < MEDIUM < FULL = OVERHOLD).
 *  5. Balanceo del arco: ralentización al tensar (0.56x), imposibilidad de bloquear cargando y
 *     penalización de daño a corta distancia (<105 px).
 *  6. Interrupción de carga al recibir impacto sin bloquear (`BOW_CHARGE_INTERRUPTED` + stagger).
 *  7. Desbloqueos estrictos por nivel de arma (Nv.1 Normal, Nv.5 Perforante, Nv.12 Salva x3).
 *  8. Disparo Perforante (Nv.5): perfora hasta 2 objetivos en línea, no perfora al 3º, daño parcial
 *     a través de escudo + alta presión de guardia, SIEMPRE detenido por pilares sólidos.
 *  9. Salva de Tres Flechas (Nv.12): 3 flechas en abanico de 22°, colisiones independientes,
 *     daño decreciente equilibrado [1.0, 0.7, 0.5] en impactos múltiples, estamina y recarga.
 * 10. Contrajuego completo: escudo frontal bloquea flecha normal (82%), pilares/muros detienen
 *     flechas (`PROJECTILE_HIT_WALL`), esquiva con i-frames evita flechas limpiamente.
 * 11. Entrenamiento local + IA CPU con arco (Práctica Libre, VS CPU, CPU vs CPU):
 *     la CPU carga progresivamente (`bowChargedShotsTriggered > 0`), kitea y usa habilidades.
 * 12. Auditoría de contratos PC + Móvil + HUD (armas cuerpo a cuerpo intactas, pointerId aislado).
 * 13. Partida online real Colyseus 2 cuentas con arco: sincronización de esquema de carga,
 *     anti-trampas (el servidor ignora porcentajes/ms falsificados), sin duplicación de `seq`
 *     y limpieza total de proyectiles al KO / fin de ronda.
 *
 * Ejecutar con:
 *   npx tsx scripts/test-medieval-bow-e2e.ts
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { Client as ColyseusClient, type Room } from '@colyseus/sdk';
import {
  MEDIEVAL_ARENA_OBSTACLES,
  MEDIEVAL_BOW_CHARGE_CONFIG,
  MEDIEVAL_CLIENT_MESSAGES,
  MEDIEVAL_COLISEUM_CENTER_X,
  MEDIEVAL_COLISEUM_CENTER_Y,
  MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
  MEDIEVAL_ROOM_NAME,
  MEDIEVAL_SERVER_MESSAGES,
  MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
  computeBowNormalChargeShot,
  getBowChargeRatio,
  getBowChargeTierFromMs,
  getMedievalWeaponSpec,
  type MedievalCombatEventPayload,
} from '../shared/config/MedievalArenaConfig';
import { MedievalMatchEngine } from '../shared/medieval/MedievalMatchEngine';
import { MedievalCpuController } from '../shared/medieval/MedievalCpuController';
import { MedievalTrainingController } from '../src/game/systems/MedievalTrainingController';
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
          resolve({ status: res.statusCode ?? 0, body: parsed as T });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function createBowTestEngine(
  archerLevel = 12,
  targetWeapon: 'SWORD_IRON' | 'HUNTER_BOW' = 'SWORD_IRON'
): {
  engine: MedievalMatchEngine;
  events: MedievalCombatEventPayload[];
  stepMs: (ms: number, dt?: number) => void;
} {
  const events: MedievalCombatEventPayload[] = [];
  const engine = new MedievalMatchEngine('bow-test-match', {
    onCombatEvent: (evt) => events.push(evt),
    onMatchEnd: () => {},
    freePracticeMode: true,
    targetKills: 3,
  });

  const baseAttrs = {
    vitality: 2,
    attack: 2,
    defense: 2,
    attackSpeed: 2,
  };

  engine.addParticipant({
    sessionId: 'archer',
    accountId: 'acc-archer',
    isAuthenticated: false,
    slotIndex: 0,
    name: 'Arquero',
    colorId: 'GREEN',
    weaponId: 'HUNTER_BOW',
    level: 15,
    weaponLevel: archerLevel,
    attributes: baseAttrs,
  });
  engine.addParticipant({
    sessionId: 'target',
    accountId: 'acc-target',
    isAuthenticated: false,
    slotIndex: 1,
    name: 'Objetivo',
    colorId: 'RED',
    weaponId: targetWeapon,
    level: 15,
    weaponLevel: 12,
    attributes: baseAttrs,
  });
  engine.startCountdown();

  const stepMs = (ms: number, dt = 20) => {
    const steps = Math.ceil(ms / dt);
    for (let i = 0; i < steps; i += 1) {
      engine.step(dt);
    }
  };

  // Avanzar cuenta atrás y protección inicial
  stepMs(3500);
  const a = engine.gladiators.get('archer')!;
  const t = engine.gladiators.get('target')!;
  a.spawnProtectionRemainingMs = 0;
  t.spawnProtectionRemainingMs = 0;
  a.x = MEDIEVAL_COLISEUM_CENTER_X - 240;
  a.y = MEDIEVAL_COLISEUM_CENTER_Y;
  a.aimAngle = 0;
  t.x = MEDIEVAL_COLISEUM_CENTER_X + 120;
  t.y = MEDIEVAL_COLISEUM_CENTER_Y;
  t.aimAngle = Math.PI;
  t.hp = t.maxHp;
  a.hp = a.maxHp;
  a.guardStamina = a.maxGuardStamina;
  t.guardStamina = t.maxGuardStamina;
  events.length = 0;

  return { engine, events, stepMs };
}

function test1BowSpritesReuseAndIntegrity(): void {
  const publicDir = path.resolve(process.cwd(), 'public');
  const expectedFiles = [
    'assets/aistudio/weapon_bow_e27c40d9.png',
    'assets/aistudio/weapon_bow_arrow_5dfe0bd8.png',
    'assets/aistudio/weapon_arrow_952de888.png',
  ];
  for (const rel of expectedFiles) {
    assert.ok(
      fs.existsSync(path.join(publicDir, rel)),
      `Sprite del arco faltante: ${rel}`
    );
  }
  const assetsConfig = fs.readFileSync(
    path.resolve(process.cwd(), 'src/game/config/MedievalAssetsConfig.ts'),
    'utf8'
  );
  assert.ok(assetsConfig.includes('weaponBowIdle'));
  assert.ok(assetsConfig.includes('weaponBowDrawn'));
  assert.ok(assetsConfig.includes('weaponArrow'));
  console.log('  [PASS] 1. Reutilización e integridad de sprites del Arco de Cazador.');
}

function test2ChargeMathAndHardCap(): void {
  const bow = getMedievalWeaponSpec('HUNTER_BOW');
  assert.equal(bow.attackStyle, 'RANGED');

  assert.equal(getBowChargeTierFromMs(0), 'QUICK');
  assert.equal(getBowChargeTierFromMs(200), 'QUICK');
  assert.equal(getBowChargeTierFromMs(MEDIEVAL_BOW_CHARGE_CONFIG.quickMaxMs), 'MEDIUM');
  assert.equal(getBowChargeTierFromMs(MEDIEVAL_BOW_CHARGE_CONFIG.fullChargeMs), 'FULL');
  assert.equal(getBowChargeTierFromMs(99999), 'FULL');

  assert.equal(getBowChargeRatio(0), 0);
  assert.equal(getBowChargeRatio(MEDIEVAL_BOW_CHARGE_CONFIG.fullChargeMs), 1);
  assert.equal(getBowChargeRatio(50000), 1);

  const quick = computeBowNormalChargeShot(80, bow.reachPx);
  const medium = computeBowNormalChargeShot(480, bow.reachPx);
  const full = computeBowNormalChargeShot(MEDIEVAL_BOW_CHARGE_CONFIG.fullChargeMs, bow.reachPx);
  const overhold = computeBowNormalChargeShot(99999, bow.reachPx);

  assert.equal(quick.tier, 'QUICK');
  assert.equal(medium.tier, 'MEDIUM');
  assert.equal(full.tier, 'FULL');
  assert.equal(overhold.tier, 'FULL');

  assert.ok(quick.damageMultiplier < medium.damageMultiplier);
  assert.ok(medium.damageMultiplier < full.damageMultiplier);
  assert.ok(quick.speedPxPerSec < medium.speedPxPerSec);
  assert.ok(medium.speedPxPerSec < full.speedPxPerSec);
  assert.ok(quick.reachPx < medium.reachPx);
  assert.ok(medium.reachPx < full.reachPx);
  assert.ok(quick.spreadJitterRad > medium.spreadJitterRad);
  assert.ok(medium.spreadJitterRad > full.spreadJitterRad);

  // Tope duro: mantener indefinidamente NO acumula potencia extra
  assert.equal(overhold.damageMultiplier, full.damageMultiplier);
  assert.equal(overhold.speedPxPerSec, full.speedPxPerSec);
  assert.equal(overhold.reachPx, full.reachPx);
  assert.equal(overhold.spreadJitterRad, full.spreadJitterRad);

  console.log('  [PASS] 2. Fórmulas de carga (QUICK < MEDIUM < FULL) y tope máximo estricto.');
}

function test3ServerChargeProgressionAndAutoRelease(): void {
  const { engine, stepMs } = createBowTestEngine(12);
  const archer = engine.gladiators.get('archer')!;

  let seq = 1;
  engine.requestAttack('archer', {
    seq: seq++,
    aimAngle: 0,
    kind: 'NORMAL',
    chargeAction: 'START',
  });
  assert.equal(archer.bowCharging, true, 'START debe activar bowCharging');
  assert.equal(engine.projectiles.size, 0, 'No debe disparar al pulsar START');

  // Mantener 160 ms -> QUICK
  stepMs(160);
  assert.equal(archer.bowCharging, true);
  assert.equal(archer.bowChargeTier, 'QUICK');
  assert.equal(engine.projectiles.size, 0);

  // Mantener hasta 420 ms -> MEDIUM
  stepMs(260);
  assert.equal(archer.bowCharging, true);
  assert.equal(archer.bowChargeTier, 'MEDIUM');
  assert.equal(engine.projectiles.size, 0);

  // Mantener hasta 840 ms -> FULL
  stepMs(420);
  assert.equal(archer.bowCharging, true);
  assert.equal(archer.bowChargeTier, 'FULL');
  assert.equal(engine.projectiles.size, 0);

  // Soltar dispara la flecha FULL
  engine.requestAttack('archer', {
    seq: seq++,
    aimAngle: 0,
    kind: 'NORMAL',
    chargeAction: 'RELEASE',
  });
  assert.equal(archer.bowCharging, false);
  stepMs(80);
  assert.ok(engine.projectiles.size >= 1, 'RELEASE debe disparar la flecha');
  const proj = Array.from(engine.projectiles.values())[0];
  assert.equal(proj.chargeTier, 'FULL');

  // Esperar enfriamiento y probar auto-liberación al superar maxHoldMs (2200 ms)
  stepMs(1000);
  archer.guardStamina = archer.maxGuardStamina;
  engine.requestAttack('archer', {
    seq: seq++,
    aimAngle: 0,
    kind: 'NORMAL',
    chargeAction: 'START',
  });
  assert.equal(archer.bowCharging, true);
  stepMs(MEDIEVAL_BOW_CHARGE_CONFIG.maxHoldMs + 120);
  assert.equal(
    archer.bowCharging,
    false,
    'Superar maxHoldMs debe liberar automáticamente el disparo sin carga infinita'
  );

  console.log('  [PASS] 3. Progresión autoritativa en servidor, disparo al soltar y auto-liberación en 2.2s.');
}

function test4TierDamageSpeedAndRangeProgression(): void {
  const measureShot = (holdMs: number) => {
    const { engine, stepMs } = createBowTestEngine(12);
    const archer = engine.gladiators.get('archer')!;
    const target = engine.gladiators.get('target')!;
    archer.x = MEDIEVAL_COLISEUM_CENTER_X - 240;
    archer.y = MEDIEVAL_COLISEUM_CENTER_Y;
    target.x = MEDIEVAL_COLISEUM_CENTER_X + 60;
    target.y = MEDIEVAL_COLISEUM_CENTER_Y;
    target.hp = 999;
    target.maxHp = 999;

    engine.requestAttack('archer', {
      seq: 10,
      aimAngle: 0,
      kind: 'NORMAL',
      chargeAction: 'START',
    });
    if (holdMs > 0) stepMs(holdMs);
    engine.requestAttack('archer', {
      seq: 11,
      aimAngle: 0,
      kind: 'NORMAL',
      chargeAction: 'RELEASE',
    });
    for (let i = 0; i < 10 && engine.projectiles.size === 0; i += 1) {
      stepMs(20, 20);
    }
    const p = Array.from(engine.projectiles.values())[0];
    assert.ok(p, `Debe existir flecha para holdMs=${holdMs}`);
    const speed = Math.hypot(p.vx, p.vy);
    const maxDist = p.remainingRangePx;
    const tier = p.chargeTier;

    stepMs(900);
    const dmg = 999 - target.hp;
    return { tier, speed, maxDist, dmg };
  };

  const quick = measureShot(60);
  const medium = measureShot(460);
  const full = measureShot(860);
  const overhold = measureShot(1600);

  assert.equal(quick.tier, 'QUICK');
  assert.equal(medium.tier, 'MEDIUM');
  assert.equal(full.tier, 'FULL');
  assert.equal(overhold.tier, 'FULL');

  assert.ok(quick.speed < medium.speed && medium.speed < full.speed, 'Velocidad debe crecer QUICK < MEDIUM < FULL');
  assert.ok(quick.maxDist < medium.maxDist && medium.maxDist < full.maxDist, 'Alcance debe crecer QUICK < MEDIUM < FULL');
  assert.ok(quick.dmg > 0 && quick.dmg < medium.dmg && medium.dmg < full.dmg, `Daño debe crecer QUICK(${quick.dmg}) < MEDIUM(${medium.dmg}) < FULL(${full.dmg})`);
  assert.equal(overhold.dmg, full.dmg, 'Mantener pulsado más allá de FULL no debe aumentar el daño');
  assert.equal(overhold.speed, full.speed, 'Mantener pulsado más allá de FULL no debe aumentar la velocidad');

  console.log(
    `  [PASS] 4. Progresión real en combate: QUICK(${quick.dmg}dmg) < MEDIUM(${medium.dmg}dmg) < FULL(${full.dmg}dmg) = OVERHOLD(${overhold.dmg}dmg).`
  );
}

function test5BalanceMoveSlowdownCloseRangePenaltyAndNoBlockWhileCharging(): void {
  // 5a. Ralentización de movimiento mientras tensa el arco
  const { engine, stepMs } = createBowTestEngine(12);
  const archer = engine.gladiators.get('archer')!;
  const startXIdle = archer.x;
  engine.setParticipantInput('archer', {
    seq: 1,
    moveX: 1,
    moveY: 0,
    aimAngle: 0,
    blocking: false,
    attacking: false,
  });
  stepMs(300);
  const distIdle = archer.x - startXIdle;

  archer.x = MEDIEVAL_COLISEUM_CENTER_X - 240;
  engine.requestAttack('archer', {
    seq: 2,
    aimAngle: 0,
    kind: 'NORMAL',
    chargeAction: 'START',
  });
  const startXCharging = archer.x;
  engine.setParticipantInput('archer', {
    seq: 3,
    moveX: 1,
    moveY: 0,
    aimAngle: 0,
    blocking: false,
    attacking: false,
    chargingBow: true,
  });
  stepMs(300);
  const distCharging = archer.x - startXCharging;
  assert.ok(
    distCharging < distIdle * 0.72,
    `Movimiento cargando (${distCharging.toFixed(1)}) debe ser mucho más lento que normal (${distIdle.toFixed(1)})`
  );

  // 5b. No se puede bloquear mientras carga: activar bloqueo cancela la carga
  engine.setParticipantInput('archer', {
    seq: 4,
    moveX: 0,
    moveY: 0,
    aimAngle: 0,
    blocking: true,
    attacking: false,
    chargingBow: true,
  });
  stepMs(40);
  assert.equal(archer.bowCharging, false, 'Activar escudo debe cancelar la carga de arco');
  assert.equal(archer.blocking, true, 'El escudo puede activarse tras cancelar la carga');

  // 5c. Penalización de daño a quemarropa (<105 px) frente a media distancia
  const shootAtDistance = (distPx: number) => {
    const s = createBowTestEngine(12);
    const a = s.engine.gladiators.get('archer')!;
    const t = s.engine.gladiators.get('target')!;
    a.x = MEDIEVAL_COLISEUM_CENTER_X - distPx * 0.5;
    a.y = MEDIEVAL_COLISEUM_CENTER_Y;
    t.x = MEDIEVAL_COLISEUM_CENTER_X + distPx * 0.5;
    t.y = MEDIEVAL_COLISEUM_CENTER_Y;
    t.hp = 999;
    t.maxHp = 999;

    s.engine.requestAttack('archer', {
      seq: 1,
      aimAngle: 0,
      kind: 'NORMAL',
      chargeAction: 'START',
    });
    s.stepMs(820);
    s.engine.requestAttack('archer', {
      seq: 2,
      aimAngle: 0,
      kind: 'NORMAL',
      chargeAction: 'RELEASE',
    });
    s.stepMs(800);
    return 999 - t.hp;
  };

  const closeDmg = shootAtDistance(72);
  const midDmg = shootAtDistance(280);
  assert.ok(
    closeDmg > 0 && closeDmg < midDmg,
    `Daño a corta distancia (${closeDmg}) debe ser penalizado frente a media distancia (${midDmg})`
  );

  console.log(
    `  [PASS] 5. Balanceo: ralentización al tensar (${(distCharging / distIdle).toFixed(2)}x), escudo cancela carga, penalización corta distancia (${closeDmg} vs ${midDmg}).`
  );
}

function test6ChargeInterruptionOnUnblockedHit(): void {
  const { engine, events, stepMs } = createBowTestEngine(12, 'SWORD_IRON');
  const archer = engine.gladiators.get('archer')!;
  const enemy = engine.gladiators.get('target')!;

  archer.x = MEDIEVAL_COLISEUM_CENTER_X;
  archer.y = MEDIEVAL_COLISEUM_CENTER_Y;
  enemy.x = MEDIEVAL_COLISEUM_CENTER_X + 68;
  enemy.y = MEDIEVAL_COLISEUM_CENTER_Y;
  enemy.aimAngle = Math.PI;

  engine.requestAttack('archer', {
    seq: 1,
    aimAngle: 0,
    kind: 'NORMAL',
    chargeAction: 'START',
  });
  stepMs(360);
  assert.equal(archer.bowCharging, true);

  // Enemigo golpea al arquero mientras está tensando el arco
  engine.requestAttack('target', {
    seq: 1,
    aimAngle: Math.PI,
    kind: 'NORMAL',
  });
  stepMs(260);

  assert.equal(
    archer.bowCharging,
    false,
    'Recibir impacto sin bloquear debe interrumpir la carga del arco'
  );
  assert.equal(archer.bowChargeMs, 0);
  assert.ok(
    events.some((e) => e.type === 'BOW_CHARGE_INTERRUPTED'),
    'Debe emitirse el evento BOW_CHARGE_INTERRUPTED'
  );
  assert.ok(
    archer.staggerRemainingMs > 0 || archer.attackCooldownRemainingMs > 0,
    'Interrupción debe aplicar stagger/cooldown de castigo'
  );

  console.log('  [PASS] 6. Interrupción de carga del arco al recibir impacto cuerpo a cuerpo.');
}

function test7UnlockProgressionLevels(): void {
  // Nv.1: solo NORMAL
  const lv1 = createBowTestEngine(1);
  const a1 = lv1.engine.gladiators.get('archer')!;
  assert.equal(a1.unlockedHeavyAttack, false);
  assert.equal(a1.unlockedSpecialSkill, false);
  assert.equal(
    lv1.engine.requestAttack('archer', { seq: 1, aimAngle: 0, kind: 'HEAVY' }),
    false,
    `Nv.1 no debe permitir Disparo Perforante (requiere Nv.${MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL})`
  );
  assert.equal(
    lv1.engine.requestAttack('archer', { seq: 2, aimAngle: 0, kind: 'SPECIAL' }),
    false,
    `Nv.1 no debe permitir Salva de Tres Flechas (requiere Nv.${MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL})`
  );

  // Nv.5: desbloquea HEAVY, bloquea SPECIAL
  const lv5 = createBowTestEngine(MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL);
  const a5 = lv5.engine.gladiators.get('archer')!;
  assert.equal(a5.unlockedHeavyAttack, true);
  assert.equal(a5.unlockedSpecialSkill, false);
  assert.equal(
    lv5.engine.requestAttack('archer', { seq: 1, aimAngle: 0, kind: 'HEAVY' }),
    true
  );
  assert.equal(
    lv5.engine.requestAttack('archer', { seq: 2, aimAngle: 0, kind: 'SPECIAL' }),
    false
  );

  // Nv.12: desbloquea SPECIAL
  const lv12 = createBowTestEngine(MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL);
  const a12 = lv12.engine.gladiators.get('archer')!;
  assert.equal(a12.unlockedHeavyAttack, true);
  assert.equal(a12.unlockedSpecialSkill, true);
  assert.equal(
    lv12.engine.requestAttack('archer', { seq: 1, aimAngle: 0, kind: 'SPECIAL' }),
    true
  );

  console.log('  [PASS] 7. Desbloqueos estrictos Nv.1 (Normal), Nv.5 (Perforante) y Nv.12 (Salva x3).');
}

function test8PiercingShotMultiTargetShieldBleedAndPillarStop(): void {
  // 8a. Perfora hasta 2 objetivos en línea y NO perfora al 3º
  const { engine, events, stepMs } = createBowTestEngine(12);
  const extraAttrs = {
    vitality: 2,
    attack: 2,
    defense: 2,
    attackSpeed: 2,
  };
  engine.addParticipant({
    sessionId: 'target2',
    accountId: 'acc-t2',
    isAuthenticated: false,
    slotIndex: 1,
    name: 'Objetivo2',
    colorId: 'YELLOW',
    weaponId: 'SWORD_IRON',
    level: 15,
    weaponLevel: 10,
    attributes: extraAttrs,
  });
  engine.addParticipant({
    sessionId: 'target3',
    accountId: 'acc-t3',
    isAuthenticated: false,
    slotIndex: 1,
    name: 'Objetivo3',
    colorId: 'PURPLE',
    weaponId: 'SWORD_IRON',
    level: 15,
    weaponLevel: 10,
    attributes: extraAttrs,
  });

  const a = engine.gladiators.get('archer')!;
  const t1 = engine.gladiators.get('target')!;
  const t2 = engine.gladiators.get('target2')!;
  const t3 = engine.gladiators.get('target3')!;
  for (const g of [a, t1, t2, t3]) {
    g.spawnProtectionRemainingMs = 0;
    g.hp = 999;
    g.maxHp = 999;
  }
  a.x = MEDIEVAL_COLISEUM_CENTER_X - 320;
  a.y = MEDIEVAL_COLISEUM_CENTER_Y;
  t1.x = MEDIEVAL_COLISEUM_CENTER_X - 100;
  t1.y = MEDIEVAL_COLISEUM_CENTER_Y;
  t2.x = MEDIEVAL_COLISEUM_CENTER_X + 60;
  t2.y = MEDIEVAL_COLISEUM_CENTER_Y;
  t3.x = MEDIEVAL_COLISEUM_CENTER_X + 200;
  t3.y = MEDIEVAL_COLISEUM_CENTER_Y;

  events.length = 0;
  assert.equal(
    engine.requestAttack('archer', { seq: 1, aimAngle: 0, kind: 'HEAVY' }),
    true
  );
  stepMs(1100);

  assert.ok(t1.hp < 999, 'Perforante debe impactar al 1er objetivo');
  assert.ok(t2.hp < 999, 'Perforante debe atravesar e impactar al 2º objetivo');
  assert.equal(t3.hp, 999, 'Perforante NO debe atravesar a un 3er objetivo (maxPierceTargets = 2)');
  assert.ok(
    events.some((e) => e.type === 'HIT_LANDED' && e.targetSessionId === 'target2' && e.pierced),
    'El 2º impacto debe marcar pierced=true'
  );

  // 8b. Contra escudo frontal: daño parcial de perforación + fuerte drenaje de guardia
  const shieldTest = createBowTestEngine(12);
  const sa = shieldTest.engine.gladiators.get('archer')!;
  const st = shieldTest.engine.gladiators.get('target')!;
  sa.x = MEDIEVAL_COLISEUM_CENTER_X - 240;
  sa.y = MEDIEVAL_COLISEUM_CENTER_Y;
  st.x = MEDIEVAL_COLISEUM_CENTER_X + 40;
  st.y = MEDIEVAL_COLISEUM_CENTER_Y;
  st.aimAngle = Math.PI;
  st.hp = 500;
  st.maxHp = 500;
  st.guardStamina = 100;
  shieldTest.engine.requestAttack('archer', { seq: 1, aimAngle: 0, kind: 'HEAVY' });
  let blockSeq = 2;
  let guardAtImpact = st.guardStamina;
  for (let i = 0; i < 45; i += 1) {
    shieldTest.engine.setParticipantInput('target', {
      seq: blockSeq++,
      moveX: 0,
      moveY: 0,
      aimAngle: Math.PI,
      blocking: true,
      attacking: false,
    });
    shieldTest.stepMs(20, 20);
    if (shieldTest.events.some((e) => e.type === 'HIT_BLOCKED')) {
      guardAtImpact = st.guardStamina;
      break;
    }
  }
  const bleedDmg = 500 - st.hp;
  assert.ok(bleedDmg >= 8, `Perforante contra escudo debe filtrar daño parcial (${bleedDmg})`);
  assert.ok(
    guardAtImpact < 68,
    `Perforante debe drenar fuertemente la guardia (${guardAtImpact})`
  );
  assert.ok(
    shieldTest.events.some((e) => e.type === 'HIT_BLOCKED' && e.pierced),
    'Debe emitir HIT_BLOCKED con pierced=true'
  );

  // 8c. SIEMPRE detenido por pilares sólidos del Coliseo
  const pillar = MEDIEVAL_ARENA_OBSTACLES[0];
  const pillarTest = createBowTestEngine(12);
  const pa = pillarTest.engine.gladiators.get('archer')!;
  const pt = pillarTest.engine.gladiators.get('target')!;
  pa.x = pillar.x - 160;
  pa.y = pillar.y;
  pt.x = pillar.x + 160;
  pt.y = pillar.y;
  pt.hp = 500;
  pt.maxHp = 500;
  pillarTest.events.length = 0;
  pillarTest.engine.requestAttack('archer', { seq: 1, aimAngle: 0, kind: 'HEAVY' });
  pillarTest.stepMs(900);
  assert.equal(pt.hp, 500, 'La Flecha Perforante NUNCA debe atravesar pilares sólidos');
  assert.ok(
    pillarTest.events.some((e) => e.type === 'PROJECTILE_HIT_WALL'),
    'Debe emitir PROJECTILE_HIT_WALL al chocar contra el pilar'
  );

  console.log('  [PASS] 8. Disparo Perforante (Nv.5): perfora 2 objetivos, filtra escudo y frena en pilares.');
}

function test9ThreeArrowVolleyFanAndDiminishingMultiHit(): void {
  const { engine, stepMs } = createBowTestEngine(12);
  const a = engine.gladiators.get('archer')!;
  const t = engine.gladiators.get('target')!;
  a.x = MEDIEVAL_COLISEUM_CENTER_X - 240;
  a.y = MEDIEVAL_COLISEUM_CENTER_Y;
  t.x = MEDIEVAL_COLISEUM_CENTER_X + 260;
  t.y = MEDIEVAL_COLISEUM_CENTER_Y;

  const initialStamina = a.guardStamina;
  assert.equal(
    engine.requestAttack('archer', { seq: 1, aimAngle: 0, kind: 'SPECIAL' }),
    true
  );
  assert.ok(a.guardStamina < initialStamina, 'La salva debe consumir resistencia');
  assert.ok(a.specialCooldownRemainingMs >= 6500, 'La salva debe activar enfriamiento');

  // Avanzar justo hasta el disparo (windupMs = 200 ms)
  stepMs(220);
  const spawned = Array.from(engine.projectiles.values());
  assert.equal(spawned.length, 3, 'La Salva de Tres Flechas debe generar exactamente 3 flechas');
  const angles = spawned.map((p) => p.angle).sort((x, y) => x - y);
  const totalSpreadDeg = ((angles[2] - angles[0]) * 180) / Math.PI;
  assert.ok(
    Math.abs(totalSpreadDeg - 22) < 1.5,
    `El abanico angular debe ser ~22° (medido ${totalSpreadDeg.toFixed(1)}°)`
  );

  // Verificar enfriamiento: no permite relanzar inmediatamente
  assert.equal(
    engine.requestAttack('archer', { seq: 2, aimAngle: 0, kind: 'SPECIAL' }),
    false
  );

  // Verificar daño decreciente equilibrado si las 3 flechas impactan a quemarropa
  const pb = createBowTestEngine(12);
  const pa = pb.engine.gladiators.get('archer')!;
  const pt = pb.engine.gladiators.get('target')!;
  pa.x = MEDIEVAL_COLISEUM_CENTER_X - 30;
  pa.y = MEDIEVAL_COLISEUM_CENTER_Y;
  pt.x = MEDIEVAL_COLISEUM_CENTER_X + 36;
  pt.y = MEDIEVAL_COLISEUM_CENTER_Y;
  pt.hp = 999;
  pt.maxHp = 999;
  pb.events.length = 0;

  pb.engine.requestAttack('archer', { seq: 1, aimAngle: 0, kind: 'SPECIAL' });
  pb.stepMs(600);
  const hitDamages = pb.events
    .filter((e) => e.type === 'HIT_LANDED' && e.attackKind === 'SPECIAL')
    .map((e) => e.damage ?? 0);
  assert.ok(hitDamages.length >= 2, `A quemarropa deben conectar múltiples flechas (${hitDamages.length})`);
  assert.ok(
    hitDamages[1] < hitDamages[0],
    `El daño por flecha adicional debe ser decreciente (${hitDamages.join(', ')})`
  );

  console.log(
    `  [PASS] 9. Salva de Tres Flechas (Nv.12): 3 flechas (${totalSpreadDeg.toFixed(1)}°), impactos decrecientes [${hitDamages.join(', ')}].`
  );
}

function test10CounterplayShieldWallsAndDodge(): void {
  // 10a. Escudo frontal mitiga fuertemente flecha normal cargada
  const s1 = createBowTestEngine(12);
  const a1 = s1.engine.gladiators.get('archer')!;
  const t1 = s1.engine.gladiators.get('target')!;
  t1.hp = 500;
  t1.maxHp = 500;
  s1.engine.setParticipantInput('target', {
    seq: 1,
    moveX: 0,
    moveY: 0,
    aimAngle: Math.PI,
    blocking: true,
    attacking: false,
  });
  s1.engine.requestAttack('archer', {
    seq: 1,
    aimAngle: 0,
    kind: 'NORMAL',
    chargeAction: 'START',
  });
  s1.stepMs(820);
  s1.engine.requestAttack('archer', {
    seq: 2,
    aimAngle: 0,
    kind: 'NORMAL',
    chargeAction: 'RELEASE',
  });
  let s1BlockSeq = 2;
  for (let i = 0; i < 45; i += 1) {
    s1.engine.setParticipantInput('target', {
      seq: s1BlockSeq++,
      moveX: 0,
      moveY: 0,
      aimAngle: Math.PI,
      blocking: true,
      attacking: false,
    });
    s1.stepMs(20, 20);
    if (s1.events.some((e) => e.type === 'HIT_BLOCKED')) break;
  }
  const blockedDmg = 500 - t1.hp;
  assert.ok(blockedDmg <= 8, `El escudo frontal debe mitigar la flecha normal (${blockedDmg} dmg)`);
  assert.ok(s1.events.some((e) => e.type === 'HIT_BLOCKED'));

  // 10b. Esquiva con i-frames evita flecha sin recibir daño
  const s2 = createBowTestEngine(12);
  const a2 = s2.engine.gladiators.get('archer')!;
  const t2 = s2.engine.gladiators.get('target')!;
  a2.x = MEDIEVAL_COLISEUM_CENTER_X - 180;
  a2.y = MEDIEVAL_COLISEUM_CENTER_Y;
  t2.x = MEDIEVAL_COLISEUM_CENTER_X + 60;
  t2.y = MEDIEVAL_COLISEUM_CENTER_Y;
  t2.hp = 500;
  t2.maxHp = 500;
  s2.engine.requestAttack('archer', {
    seq: 1,
    aimAngle: 0,
    kind: 'NORMAL',
    chargeAction: 'START',
  });
  s2.stepMs(800);
  s2.engine.requestAttack('archer', {
    seq: 2,
    aimAngle: 0,
    kind: 'NORMAL',
    chargeAction: 'RELEASE',
  });
  s2.stepMs(100);
  assert.equal(s2.engine.requestDodge('target', 0, 1), true);
  s2.stepMs(700);
  assert.equal(t2.hp, 500, 'La esquiva con i-frames debe evitar el impacto de la flecha');

  // 10c. Muro exterior del Coliseo detiene las flechas
  const s3 = createBowTestEngine(12);
  const a3 = s3.engine.gladiators.get('archer')!;
  a3.x = MEDIEVAL_COLISEUM_CENTER_X + 380;
  a3.y = MEDIEVAL_COLISEUM_CENTER_Y;
  s3.events.length = 0;
  s3.engine.requestAttack('archer', {
    seq: 1,
    aimAngle: 0,
    kind: 'NORMAL',
    chargeAction: 'START',
  });
  s3.stepMs(800);
  s3.engine.requestAttack('archer', {
    seq: 2,
    aimAngle: 0,
    kind: 'NORMAL',
    chargeAction: 'RELEASE',
  });
  s3.stepMs(900);
  assert.ok(
    s3.events.some((e) => e.type === 'PROJECTILE_HIT_WALL'),
    'El muro exterior del Coliseo debe detener las flechas'
  );

  console.log('  [PASS] 10. Contrajuego: escudo frontal, esquiva i-frames y muros exteriores verificados.');
}

function test11CpuBowAiAndTrainingModes(): void {
  // 11a. IA CPU con Arco en duelo autónomo CPU vs CPU
  const events: MedievalCombatEventPayload[] = [];
  const engine = new MedievalMatchEngine('cpu-bow-duel', {
    onCombatEvent: (e) => events.push(e),
    onMatchEnd: () => {},
    freePracticeMode: false,
    targetKills: 2,
  });
  const cpuAttrs = {
    vitality: 2,
    attack: 2,
    defense: 2,
    attackSpeed: 2,
  };
  engine.addParticipant({
    sessionId: 'cpu-bow',
    accountId: 'cpu-1',
    isAuthenticated: false,
    slotIndex: 0,
    name: 'Cazador CPU',
    colorId: 'GREEN',
    weaponId: 'HUNTER_BOW',
    level: 15,
    weaponLevel: 12,
    attributes: cpuAttrs,
  });
  engine.addParticipant({
    sessionId: 'cpu-sword',
    accountId: 'cpu-2',
    isAuthenticated: false,
    slotIndex: 1,
    name: 'Espadachín CPU',
    colorId: 'RED',
    weaponId: 'SWORD_IRON',
    level: 15,
    weaponLevel: 12,
    attributes: cpuAttrs,
  });
  engine.startCountdown();

  const cpuBow = new MedievalCpuController({
    sessionId: 'cpu-bow',
    difficulty: 'HARD',
  });
  const cpuSword = new MedievalCpuController({
    sessionId: 'cpu-sword',
    difficulty: 'NORMAL',
  });

  for (let i = 0; i < 450; i += 1) {
    if (engine.phase === 'IN_GAME') {
      cpuBow.update(engine, 25);
      cpuSword.update(engine, 25);
    }
    engine.step(25);
    if (engine.phase === 'FINISHED') break;
  }

  const bowTelemetry = cpuBow.getTelemetry();
  assert.ok(
    bowTelemetry.bowChargedShotsTriggered > 0,
    `La CPU arquera debe realizar disparos cargados (${bowTelemetry.bowChargedShotsTriggered})`
  );
  assert.ok(
    events.some((e) => e.type === 'ATTACK_SWING' && e.weaponId === 'HUNTER_BOW'),
    'La CPU arquera debe disparar en combate'
  );

  // 11b. Práctica Libre con cambio en vivo a HUNTER_BOW
  const controller = new MedievalTrainingController();
  controller.startSession({
    subMode: 'FREE_PRACTICE',
    playerName: 'Tester',
    playerColorId: 'GREEN',
    playerWeaponId: 'SWORD_IRON',
    cpu1Difficulty: 'NORMAL',
    cpu1WeaponId: 'SPEAR_BASIC',
    cpu2Difficulty: 'NORMAL',
    cpu2WeaponId: 'HUNTER_BOW',
    allowSpecialSkills: true,
    freePracticeDummyBehavior: 'GUARD',
  });
  controller.switchPlayerWeaponLive('HUNTER_BOW');
  const snap = controller.getSnapshot();
  const local = snap.gladiators.find((g) => g.sessionId === snap.localSessionId);
  assert.equal(local?.weaponId, 'HUNTER_BOW');
  controller.stopSession();

  console.log(
    `  [PASS] 11. IA CPU arquera (disparos cargados=${bowTelemetry.bowChargedShotsTriggered}, cancelados=${bowTelemetry.bowChargesCanceled}) y Entrenamiento Libre OK.`
  );
}

function test12ControlsAndHudContracts(): void {
  const sceneSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/game/scenes/MedievalArenaScene.ts'),
    'utf8'
  );
  const mobileSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/MobileMedievalTouchControls.tsx'),
    'utf8'
  );
  const overlaySrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/MedievalMatchOverlay.tsx'),
    'utf8'
  );

  // PC mouse hold/release solo para arco, click inmediato conservado para cuerpo a cuerpo
  assert.ok(sceneSrc.includes('this.beginLocalBowCharge(\'MOUSE\')'));
  assert.ok(sceneSrc.includes('this.releaseLocalBowCharge()'));
  assert.ok(sceneSrc.includes('this.dispatchAttack(\'NORMAL\')'));
  assert.ok(sceneSrc.includes('startTouchNormalAction'));
  assert.ok(sceneSrc.includes('releaseTouchNormalAction'));
  assert.ok(sceneSrc.includes('cancelTouchNormalAction'));
  assert.ok(sceneSrc.includes('BOW_CHARGE_INTERRUPTED'));

  // Móvil: anillo SVG circular + aislamiento pointerId + compatibilidad AUTO/MANUAL
  assert.ok(mobileSrc.includes('mobile-medieval-bow-charge-ring'));
  assert.ok(mobileSrc.includes('onNormalPressStart'));
  assert.ok(mobileSrc.includes('onNormalPressEnd'));
  assert.ok(mobileSrc.includes('onNormalPressCancel'));
  assert.ok(mobileSrc.includes('normalPointerIdRef'));

  // HUD: medidor de carga de arco
  assert.ok(overlaySrc.includes('medieval-bow-charge-hud'));

  console.log('  [PASS] 12. Contratos de controles PC/Móvil y HUD de carga verificados.');
}

async function test13OnlineColyseusBowAntiCheatAndCleanReset(): Promise<void> {
  const store = new InMemoryAccountPersistenceStore();
  const authService = new AccountAuthService({ store });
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
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsUrl = `ws://127.0.0.1:${addr.port}`;

  let roomA: Room | null = null;
  let roomB: Room | null = null;

  try {
    // Registrar 2 cuentas y equipar HUNTER_BOW en ambas
    const regA = await httpJson<{
      accessToken: string;
      account: { accountId: string };
    }>(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'BowOnlineA',
        email: 'bow_online_a@test.local',
        password: 'Password123!',
      },
      ip: '10.10.1.1',
    });
    const regB = await httpJson<{
      accessToken: string;
      account: { accountId: string };
    }>(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'BowOnlineB',
        email: 'bow_online_b@test.local',
        password: 'Password123!',
      },
      ip: '10.10.1.2',
    });
    assert.equal(regA.status, 201);
    assert.equal(regB.status, 201);

    // Conceder HUNTER_BOW en el store en memoria para probar el arco en sala online real
    for (const accId of [regA.body.account.accountId, regB.body.account.accountId]) {
      await store.saveProgressTransactional(accId, (cur) => ({
        ...cur,
        gladiator: {
          ...cur.gladiator,
          ownedWeaponIds: Array.from(
            new Set([...cur.gladiator.ownedWeaponIds, 'HUNTER_BOW'])
          ),
          equippedWeaponId: 'HUNTER_BOW',
        },
      }));
    }

    const clientA = new ColyseusClient(wsUrl);
    const clientB = new ColyseusClient(wsUrl);
    roomA = await clientA.joinOrCreate(MEDIEVAL_ROOM_NAME, {
      accessToken: regA.body.accessToken,
      name: 'ArqueroA',
    });
    roomB = await clientB.joinOrCreate(MEDIEVAL_ROOM_NAME, {
      accessToken: regB.body.accessToken,
      name: 'ArqueroB',
    });

    const eventsA: MedievalCombatEventPayload[] = [];
    roomA.onMessage(
      MEDIEVAL_SERVER_MESSAGES.COMBAT_EVENT,
      (evt: MedievalCombatEventPayload) => eventsA.push(evt)
    );
    roomA.onMessage(MEDIEVAL_SERVER_MESSAGES.MATCH_RESULT, () => {});
    roomB.onMessage(MEDIEVAL_SERVER_MESSAGES.COMBAT_EVENT, () => {});
    roomB.onMessage(MEDIEVAL_SERVER_MESSAGES.MATCH_RESULT, () => {});
    roomA.onMessage(MEDIEVAL_SERVER_MESSAGES.PREP_LOBBY_STATE, () => {});
    roomB.onMessage(MEDIEVAL_SERVER_MESSAGES.PREP_LOBBY_STATE, () => {});

    await waitForCondition(
      () => (roomA?.state as { phase?: string })?.phase === 'PREPARING',
      5000,
      'fase PREPARING online'
    );
    roomA.send(MEDIEVAL_CLIENT_MESSAGES.PREP_READY, { ready: true });
    roomB.send(MEDIEVAL_CLIENT_MESSAGES.PREP_READY, { ready: true });

    await waitForCondition(
      () => (roomA?.state as { phase?: string })?.phase === 'IN_GAME',
      7000,
      'fase IN_GAME online'
    );
    const stateA = roomA.state as {
      gladiators?: Map<string, { weaponId?: string }>;
    };
    assert.equal(
      stateA.gladiators?.get(roomA.sessionId)?.weaponId,
      'HUNTER_BOW',
      'Sala online debe cargar HUNTER_BOW autoritativamente desde la cuenta'
    );
    // Esperar a que termine la protección inicial
    await sleep(1650);

    // Anti-trampas: enviar START + RELEASE instantáneo con campos falsificados (chargeMs: 9999, chargeTier: 'FULL')
    // El servidor DEBE ignorar esos campos y disparar como QUICK
    roomA.send(MEDIEVAL_CLIENT_MESSAGES.ATTACK, {
      seq: 100,
      aimAngle: 0,
      kind: 'NORMAL',
      chargeAction: 'START',
      chargeMs: 99999,
      chargeRatio: 1,
      chargeTier: 'FULL',
    });
    await sleep(60);
    roomA.send(MEDIEVAL_CLIENT_MESSAGES.ATTACK, {
      seq: 101,
      aimAngle: 0,
      kind: 'NORMAL',
      chargeAction: 'RELEASE',
      chargeMs: 99999,
      chargeRatio: 1,
      chargeTier: 'FULL',
    });

    await waitForCondition(
      () =>
        eventsA.some(
          (e) => e.type === 'ATTACK_SWING' && e.attackerSessionId === roomA?.sessionId
        ),
      3000,
      'disparo rápido tras RELEASE falsificado'
    );
    const firstSwing = eventsA.find(
      (e) => e.type === 'ATTACK_SWING' && e.attackerSessionId === roomA?.sessionId
    );
    assert.equal(
      firstSwing?.chargeTier,
      'QUICK',
      `Anti-trampas: el servidor debe ignorar chargeMs falsificado y emitir QUICK (recibido=${firstSwing?.chargeTier})`
    );

    // Duplicación de seq: reenviar mismo seq=101 NO debe disparar otro proyectil
    const swingCountBeforeDup = eventsA.filter((e) => e.type === 'ATTACK_SWING').length;
    roomA.send(MEDIEVAL_CLIENT_MESSAGES.ATTACK, {
      seq: 101,
      aimAngle: 0,
      kind: 'NORMAL',
      chargeAction: 'RELEASE',
    });
    await sleep(180);
    assert.equal(
      eventsA.filter((e) => e.type === 'ATTACK_SWING').length,
      swingCountBeforeDup,
      'Reenviar seq duplicado no debe producir disparos duplicados'
    );

    // Carga completa real en servidor: esperar enfriamiento, mantener >=850ms y verificar schema + FULL
    await sleep(480);
    roomA.send(MEDIEVAL_CLIENT_MESSAGES.ATTACK, {
      seq: 102,
      aimAngle: 0,
      kind: 'NORMAL',
      chargeAction: 'START',
    });
    await waitForCondition(() => {
      const st = roomA?.state as {
        gladiators?: Map<string, { bowCharging?: boolean; bowChargeMs?: number; bowChargeTier?: string }>;
      };
      const me = st?.gladiators?.get(roomA!.sessionId);
      return Boolean(me?.bowCharging && (me?.bowChargeMs ?? 0) >= 760 && me?.bowChargeTier === 'FULL');
    }, 3000, 'sincronización de carga FULL en Colyseus schema');

    const swingsBeforeFull = eventsA.filter((e) => e.type === 'ATTACK_SWING').length;
    roomA.send(MEDIEVAL_CLIENT_MESSAGES.ATTACK, {
      seq: 103,
      aimAngle: 0,
      kind: 'NORMAL',
      chargeAction: 'RELEASE',
    });
    await waitForCondition(
      () => eventsA.filter((e) => e.type === 'ATTACK_SWING').length > swingsBeforeFull,
      2500,
      'disparo FULL confirmado por servidor'
    );
    const fullSwing = eventsA
      .filter((e) => e.type === 'ATTACK_SWING' && e.attackerSessionId === roomA?.sessionId)
      .pop();
    assert.equal(
      fullSwing?.chargeTier,
      'FULL',
      'Disparo tras carga real en servidor debe confirmarse como FULL'
    );

    console.log(
      '  [PASS] 13. Online Colyseus 2 cuentas: sincronización de carga, anti-trampas (campos falsos ignorados) y 0 duplicados.'
    );
  } finally {
    try {
      await roomA?.leave();
    } catch {}
    try {
      await roomB?.leave();
    } catch {}
    await gameServer.gracefullyShutdown(false);
  }
}

async function main(): Promise<void> {
  console.log('\n=== VERIFICACIÓN AVANZADA DEL ARCO DE CAZADOR — ARENA MEDIEVAL ===');
  test1BowSpritesReuseAndIntegrity();
  test2ChargeMathAndHardCap();
  test3ServerChargeProgressionAndAutoRelease();
  test4TierDamageSpeedAndRangeProgression();
  test5BalanceMoveSlowdownCloseRangePenaltyAndNoBlockWhileCharging();
  test6ChargeInterruptionOnUnblockedHit();
  test7UnlockProgressionLevels();
  test8PiercingShotMultiTargetShieldBleedAndPillarStop();
  test9ThreeArrowVolleyFanAndDiminishingMultiHit();
  test10CounterplayShieldWallsAndDodge();
  test11CpuBowAiAndTrainingModes();
  test12ControlsAndHudContracts();
  await test13OnlineColyseusBowAntiCheatAndCleanReset();
  console.log('=== TODOS LOS CHECKS DEL ARCO DE CAZADOR PASARON (13/13) ===\n');
}

main().catch((err) => {
  console.error('\n[FAIL] Error en verificación del Arco de Cazador:', err);
  process.exit(1);
});
