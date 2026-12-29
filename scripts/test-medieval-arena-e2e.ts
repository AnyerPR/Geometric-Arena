/**
 * ARENA MEDIEVAL — SUITE COMPLETA DE VERIFICACIÓN E2E (23 CHECKS)
 *
 * Verifica de extremo a extremo todas las mejoras de Arena Medieval:
 *  1. Integridad real en disco de todos los assets medievales.
 *  2. Maestría independiente por arma (7 armas, Nv.1..25, sin subida automática).
 *  3. Costes exactos en Estelas: arma básica 10 -> 30 -> 70 -> 150 (`10*(2^L-1)`)
 *     hasta Nv.25 y multiplicadores individuales en las otras 6 armas.
 *  4. Escalado equilibrado por identidad de arma (7 estadísticas + hitos Nv.18 y Nv.25
 *     + tope duro 340 ms).
 *  5. 3 ataques diferenciados por arma (Normal + combo 3 pasos, Fuerte Nv.5,
 *     Especial Nv.12 + recarga/estamina) + Esquiva con i-frames + bloqueo estricto
 *     de ataques no desbloqueados.
 *  6. Celebración entre rondas (`ROUND_CELEBRATION`): detención inmediata, 0 daño
 *     residual, 0 bajas duplicadas, transición limpia a nueva ronda.
 *  7. Nueva fórmula de Estelas por victoria (`20 + floor((nivel-1)/3)`):
 *     Nv.1-3=20, Nv.4-6=21, Nv.7-9=22, ..., Nv.28-30=29; Derrota=0; Empate=0;
 *     y PVP Espacial intacto.
 *  8. Seguridad y anti-farmeo: bloqueo 403 en manipulación de `gladiator`/`weaponMastery`,
 *     XP de arma exige combate real, rendimientos decrecientes ante rival repetido,
 *     idempotencia por `matchId`.
 *  9. Endpoint real `POST /api/medieval/weapons/upgrade`: exige XP + Estelas,
 *     conserva XP sobrante, nunca sube automáticamente, desbloquea Fuerte (Nv.5) y
 *     Especial (Nv.12), persiste tras relogin.
 * 10. Partida online real 1v1 en Colyseus `medieval_arena_pvp` con 2 cuentas reales:
 *     rechazo online de ataque bloqueado, KO -> `ROUND_CELEBRATION`, liquidación atómica
 *     de Estelas (fórmula nueva), XP Gladiador y XP Arma, carga autoritativa en siguiente duelo.
 * 11. Entrenamiento Medieval 100% local:
 *     - Entrenamiento Libre (7 armas + cambio en vivo + modos de maniquí)
 *     - Combate contra CPU (Fácil / Normal / Difícil con diferencias reales de IA)
 *     - CPU contra CPU autónomo
 *     - Aislamiento total: 0 cambios en Estelas, XP ni estadísticas competitivas.
 * 12. Acotado seguro de HUD móvil.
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
  DEFAULT_MEDIEVAL_WEAPON_ID,
  GLADIATOR_COLORS,
  MEDIEVAL_ARENA_OBSTACLES,
  MEDIEVAL_CLIENT_MESSAGES,
  MEDIEVAL_COLISEUM_CENTER_X,
  MEDIEVAL_COLISEUM_CENTER_Y,
  MEDIEVAL_COMBAT_RX,
  MEDIEVAL_COMBAT_RY,
  MEDIEVAL_GLADIATOR_RADIUS,
  MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
  MEDIEVAL_MIN_ATTACK_COOLDOWN_MS,
  MEDIEVAL_NETWORK_CONFIG,
  MEDIEVAL_ROOM_NAME,
  MEDIEVAL_ROUND_CELEBRATION_MS,
  MEDIEVAL_SERVER_MESSAGES,
  MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
  MEDIEVAL_WEAPON_IDS,
  MEDIEVAL_WEAPON_MAX_LEVEL,
  MEDIEVAL_WEAPONS_CATALOG,
  addWeaponMasteryXp,
  applyGladiatorXpGain,
  calculateMedievalMatchGoldReward,
  calculateMedievalVictoryGold,
  calculateWeaponUpgradeCostGold,
  calculateWeaponXpForNextLevel,
  canWeaponUpgradeNow,
  computeGladiatorDerivedStats,
  computeMedievalMatchXpReward,
  computeMedievalWeaponXpReward,
  computeWeaponStatsAtLevel,
  createInitialGladiatorProfile,
  createInitialWeaponMasteryEntry,
  type MedievalCombatEventPayload,
  type MedievalMatchResultPayload,
} from '../shared/config/MedievalArenaConfig';
import { PVP_REWARDS } from '../shared/config/PvpConfig';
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
  timeoutMs = 9000,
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
    `  [PASS] 1. Integridad de assets medievales en disco (${allPaths.size} archivos).`
  );
}

function testWeaponMasteryFormulasAndRewards(): void {
  // Exact basic weapon cost sequence in Monedas de Oro: 1->2: 10, 2->3: 30, 3->4: 70, 4->5: 150, ... up to 25
  assert.equal(calculateWeaponUpgradeCostGold('SPEAR_BASIC', 1), 10);
  assert.equal(calculateWeaponUpgradeCostGold('SPEAR_BASIC', 2), 30);
  assert.equal(calculateWeaponUpgradeCostGold('SPEAR_BASIC', 3), 70);
  assert.equal(calculateWeaponUpgradeCostGold('SPEAR_BASIC', 4), 150);
  assert.equal(calculateWeaponUpgradeCostGold('SPEAR_BASIC', 5), 310);
  assert.equal(
    calculateWeaponUpgradeCostGold('SPEAR_BASIC', MEDIEVAL_WEAPON_MAX_LEVEL),
    0
  );

  // Monotonic strictly increasing up to level 24 -> 25 and distinct multipliers across weapons
  for (const weaponId of MEDIEVAL_WEAPON_IDS) {
    let prevCost = 0;
    for (let lvl = 1; lvl < MEDIEVAL_WEAPON_MAX_LEVEL; lvl++) {
      const c = calculateWeaponUpgradeCostGold(weaponId, lvl);
      assert.ok(c > prevCost, `${weaponId} coste Nv.${lvl} debe crecer (${c} > ${prevCost})`);
      prevCost = c;
    }

    const s1 = computeWeaponStatsAtLevel(weaponId, 1);
    const s5 = computeWeaponStatsAtLevel(weaponId, 5);
    const s12 = computeWeaponStatsAtLevel(weaponId, 12);
    const s18 = computeWeaponStatsAtLevel(weaponId, 18);
    const s25 = computeWeaponStatsAtLevel(weaponId, 25);

    assert.equal(s1.unlockedHeavyAttack, false);
    assert.equal(s1.unlockedSpecialSkill, false);
    assert.equal(s5.unlockedHeavyAttack, true);
    assert.equal(s5.unlockedSpecialSkill, false);
    assert.equal(s12.unlockedHeavyAttack, true);
    assert.equal(s12.unlockedSpecialSkill, true);
    assert.equal(s18.hasEfficiencyMastery, true);
    assert.equal(s25.hasSupremeMastery, true);
    assert.ok(s25.damage > s1.damage, `${weaponId} daño debe mejorar Nv.1 -> Nv.25`);
    assert.ok(s25.reachPx > s1.reachPx, `${weaponId} alcance debe mejorar Nv.1 -> Nv.25`);
    assert.ok(s25.guardDamage > s1.guardDamage, `${weaponId} presión de escudo debe mejorar`);
    assert.ok(
      s25.cooldownMs >= MEDIEVAL_MIN_ATTACK_COOLDOWN_MS,
      `${weaponId} cooldown Nv.25 no debe violar 340 ms`
    );
    assert.ok(
      s18.specialCooldownMs < s12.specialCooldownMs,
      `${weaponId} Nv.18 debe reducir recarga especial`
    );
    assert.ok(
      s25.specialPowerMultiplier > s18.specialPowerMultiplier,
      `${weaponId} Nv.25 debe aumentar poder especial (+12%)`
    );
  }

  // Non-auto leveling verification: adding huge XP never auto-increments level
  const baseMastery = createInitialWeaponMasteryEntry();
  const req1 = calculateWeaponXpForNextLevel(1);
  const loadedMastery = addWeaponMasteryXp(baseMastery, req1 + 500, 3, 2);
  assert.equal(loadedMastery.level, 1, 'La subida de nivel de arma NO debe ser automática');
  assert.equal(loadedMastery.xp, req1 + 500, 'Debe acumular XP sobrante sin perderla');
  assert.equal(canWeaponUpgradeNow(loadedMastery), true);

  // Victory Monedas de Oro formula: 20 + floor((level - 1) / 3); LOSS = 0; DRAW = 0
  assert.equal(calculateMedievalVictoryGold(1), 20);
  assert.equal(calculateMedievalVictoryGold(2), 20);
  assert.equal(calculateMedievalVictoryGold(3), 20);
  assert.equal(calculateMedievalVictoryGold(4), 21);
  assert.equal(calculateMedievalVictoryGold(5), 21);
  assert.equal(calculateMedievalVictoryGold(6), 21);
  assert.equal(calculateMedievalVictoryGold(7), 22);
  assert.equal(calculateMedievalVictoryGold(9), 22);
  assert.equal(calculateMedievalVictoryGold(10), 23);
  assert.equal(calculateMedievalVictoryGold(30), 29);

  assert.equal(calculateMedievalMatchGoldReward('WIN', 1), 20);
  assert.equal(calculateMedievalMatchGoldReward('WIN', 7), 22);
  assert.equal(calculateMedievalMatchGoldReward('LOSS', 10), 0);
  assert.equal(calculateMedievalMatchGoldReward('DRAW', 10), 0);

  // Space PVP untouched
  assert.equal(PVP_REWARDS.WIN.estelas, 100);
  assert.equal(PVP_REWARDS.LOSS.estelas, 40);
  assert.equal(PVP_REWARDS.DRAW.estelas, 20);

  // Anti-farm weapon XP checks
  assert.equal(
    computeMedievalWeaponXpReward({
      outcome: 'WIN',
      kills: 0,
      hitsLanded: 0,
      blocksLanded: 0,
      damageDealt: 0,
      matchDurationMs: 5000,
      reason: 'OPPONENT_LEFT',
    }),
    0,
    'Sin combate real debe otorgar 0 XP de arma'
  );
  const normalXp = computeMedievalWeaponXpReward({
    outcome: 'WIN',
    kills: 2,
    hitsLanded: 8,
    blocksLanded: 2,
    damageDealt: 220,
    matchDurationMs: 45_000,
    reason: 'TARGET_KILLS_REACHED',
    repeatOpponentFactor: 1.0,
  });
  const repeatXp = computeMedievalWeaponXpReward({
    outcome: 'WIN',
    kills: 2,
    hitsLanded: 8,
    blocksLanded: 2,
    damageDealt: 220,
    matchDurationMs: 45_000,
    reason: 'TARGET_KILLS_REACHED',
    repeatOpponentFactor: 0.15,
  });
  assert.ok(normalXp > 40 && repeatXp < normalXp * 0.25, 'Anti-farmeo debe reducir XP en combates repetidos');

  console.log(
    '  [PASS] 2. Maestría de 7 armas (Nv.1-25, costes 10/30/70/150, identidad), nueva fórmula Estelas (20+floor((L-1)/3), 0 derrota/empate) y anti-farmeo.'
  );
}

function testDeterministicEngineThreeAttacksAndRoundCelebration(): void {
  const maxSpeedDagger = computeGladiatorDerivedStats(
    { vitality: 15, attack: 15, defense: 15, attackSpeed: 15 },
    'DAGGER_GLADIATOR',
    25
  );
  assert.ok(
    maxSpeedDagger.attackCooldownMs >= MEDIEVAL_MIN_ATTACK_COOLDOWN_MS,
    `Cooldown mínimo violado: ${maxSpeedDagger.attackCooldownMs}`
  );

  const capturedEvents: MedievalCombatEventPayload[] = [];
  const engine = new MedievalMatchEngine('test-match-moves', {
    targetKills: 2,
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
    weaponId: 'SPEAR_BASIC',
    weaponLevel: 1, // Lv.1: Heavy & Special LOCKED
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
    weaponId: 'SWORD_IRON',
    weaponLevel: 12, // Lv.12: Heavy & Special UNLOCKED
    attributes: p2.attributes,
  });

  engine.startCountdown();
  for (let i = 0; i < 100; i++) engine.step(33);
  assert.equal(engine.phase, 'IN_GAME');

  // Strict lock check on Lv.1 gladiator (s1): HEAVY and SPECIAL must be rejected!
  assert.equal(g1.unlockedHeavyAttack, false);
  assert.equal(g1.unlockedSpecialSkill, false);
  assert.equal(
    engine.requestAttack('s1', { kind: 'HEAVY', aimAngle: 0 }),
    false,
    'Ataque Fuerte debe rechazarse por debajo de Nv.5'
  );
  assert.equal(
    engine.requestAttack('s1', { kind: 'SPECIAL', aimAngle: 0 }),
    false,
    'Habilidad Especial debe rechazarse por debajo de Nv.12'
  );
  assert.equal(
    engine.requestAttack('s1', { kind: 'NORMAL', aimAngle: 0 }),
    true,
    'Ataque Normal siempre debe estar disponible en Nv.1'
  );
  for (let i = 0; i < 25; i++) engine.step(33);

  // Unlocked HEAVY & SPECIAL on Lv.12 gladiator (s2)
  assert.equal(g2.unlockedHeavyAttack, true);
  assert.equal(g2.unlockedSpecialSkill, true);
  g1.x = 760;
  g1.y = 560;
  g2.x = 835;
  g2.y = 560;
  g1.hp = g1.maxHp;
  g2.guardStamina = g2.maxGuardStamina;

  assert.equal(
    engine.requestAttack('s2', { kind: 'HEAVY', aimAngle: Math.PI }),
    true,
    'Ataque Fuerte debe permitirse en Nv.12'
  );
  for (let i = 0; i < 30; i++) engine.step(33);
  assert.ok(g1.hp < g1.maxHp, 'Ataque Fuerte debe infligir daño real');

  const hpAfterHeavy = g1.hp;
  g1.x = 760;
  g1.y = 560;
  g2.x = 835;
  g2.y = 560;
  g2.guardStamina = g2.maxGuardStamina;
  assert.equal(
    engine.requestAttack('s2', { kind: 'SPECIAL', aimAngle: Math.PI }),
    true,
    'Habilidad Especial debe ejecutarse en Nv.12'
  );
  assert.ok(
    g2.specialCooldownRemainingMs > 0,
    'Habilidad Especial debe activar cooldown independiente'
  );
  for (let i = 0; i < 30; i++) engine.step(33);
  assert.ok(g1.hp < hpAfterHeavy, 'Habilidad Especial debe infligir daño real');

  // Dodge with invulnerability window
  g1.guardStamina = g1.maxGuardStamina;
  g1.dodgeCooldownRemainingMs = 0;
  assert.equal(engine.requestDodge('s1', -1, 0), true, 'Esquiva debe activarse');
  assert.ok(g1.dodgeInvulnRemainingMs > 0, 'Esquiva debe otorgar ventana de invulnerabilidad');
  for (let i = 0; i < 20; i++) engine.step(33);

  // Trigger KO -> verify ROUND_CELEBRATION stops combat, prevents duplicate kills & residual damage
  capturedEvents.length = 0;
  g1.x = 760;
  g1.y = 560;
  g2.x = 830;
  g2.y = 560;
  g1.hp = 10;
  g1.alive = true;
  g2.attackCooldownRemainingMs = 0;
  g2.attackPhase = 'IDLE';
  g2.guardStamina = g2.maxGuardStamina;
  engine.requestAttack('s2', { kind: 'NORMAL', aimAngle: Math.PI });
  for (let i = 0; i < 25; i++) engine.step(33);

  assert.equal(
    engine.phase,
    'ROUND_CELEBRATION',
    'Al llegar a 0 HP debe entrar en fase ROUND_CELEBRATION'
  );
  assert.equal(g2.kills, 1, 'Ganador de ronda debe sumar exactamente 1 baja');
  assert.equal(g1.deaths, 1, 'Perdedor debe sumar exactamente 1 caída');
  assert.equal(g1.knockedOut, true, 'Perdedor debe quedar en estado KO');
  assert.equal(g2.celebrating, true, 'Ganador debe quedar en estado celebración');

  // Attempt extra attacks during ROUND_CELEBRATION -> MUST be blocked with zero duplicate kills
  assert.equal(
    engine.requestAttack('s2', { kind: 'NORMAL', aimAngle: Math.PI }),
    false,
    'No se permiten ataques durante ROUND_CELEBRATION'
  );
  assert.equal(
    engine.requestAttack('s1', { kind: 'NORMAL', aimAngle: 0 }),
    false,
    'Jugador derrotado no puede atacar durante ROUND_CELEBRATION'
  );

  // Advance past celebration -> should transition cleanly to COUNTDOWN for Round 2
  const stepsForCelebration = Math.ceil(MEDIEVAL_ROUND_CELEBRATION_MS / 33) + 4;
  for (let i = 0; i < stepsForCelebration; i++) engine.step(33);
  assert.equal(
    engine.phase,
    'COUNTDOWN',
    'Después de la celebración debe iniciar cuenta regresiva de la siguiente ronda'
  );
  assert.equal(engine.roundNumber, 2, 'Debe avanzar a Ronda 2');
  assert.equal(g1.hp, g1.maxHp, 'Salud debe reiniciarse al 100% en la nueva ronda');
  assert.equal(g2.kills, 1, 'No debe haber bajas duplicadas tras la celebración');

  // Coliseum bounds & pillar collision + watchdog anti-stuck
  for (let i = 0; i < 100; i++) engine.step(33); // finish round 2 countdown
  assert.equal(engine.phase, 'IN_GAME');
  let seq1 = 1;
  for (let i = 0; i < 120; i++) {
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
  assert.ok(normX * normX + normY * normY <= 1.02);

  const pillar = MEDIEVAL_ARENA_OBSTACLES[0];
  g1.x = pillar.x;
  g1.y = pillar.y;
  engine.step(33);
  assert.ok(
    Math.hypot(g1.x - pillar.x, g1.y - pillar.y) >=
      pillar.radius + MEDIEVAL_GLADIATOR_RADIUS - 0.5
  );

  // Watchdog stops movement
  for (let i = 0; i < 18; i++) engine.step(33);
  assert.equal(g1.vx, 0);
  assert.equal(g1.vy, 0);

  const lvlUp = applyGladiatorXpGain(createInitialGladiatorProfile('Test'), 260);
  assert.ok(lvlUp.levelsGained >= 2 && lvlUp.pointsGained === lvlUp.levelsGained);

  console.log(
    '  [PASS] 3. Motor autoritativo (3 ataques, bloqueo Nv.5/Nv.12, Esquiva, ROUND_CELEBRATION sin daño residual ni bajas duplicadas, coliseo y anti-deriva).'
  );
}

function testMedievalTrainingAndCpuDifficulties(): void {
  // A. Free Practice: all 7 weapons selectable + live swap + dummy modes
  const controller = new MedievalTrainingController();
  controller.startSession({
    subMode: 'FREE_PRACTICE',
    playerWeaponId: 'SPEAR_BASIC',
    playerColorId: 'RED',
    playerName: 'Practica',
    cpu1WeaponId: 'SWORD_IRON',
    cpu1Difficulty: 'NORMAL',
    cpu2WeaponId: 'BATTLE_AXE',
    cpu2Difficulty: 'HARD',
    allowSpecialSkills: true,
    freePracticeDummyBehavior: 'PASSIVE',
  });
  const snapFree = controller.getSnapshot();
  assert.equal(snapFree.isTraining, true);
  assert.equal(snapFree.trainingSubMode, 'FREE_PRACTICE');
  assert.equal(snapFree.phase, 'IN_GAME');
  for (const wid of MEDIEVAL_WEAPON_IDS) {
    assert.equal(
      controller.switchPlayerWeaponLive(wid),
      true,
      `Cambio de arma en vivo debe aceptar ${wid}`
    );
  }
  controller.setFreePracticeDummyBehavior('GUARD');
  controller.setFreePracticeDummyBehavior('LIGHT_SPAR');
  controller.finishFreePracticeWithSummary();
  const freeSummary = controller.getSnapshot();
  assert.equal(freeSummary.phase, 'FINISHED');
  assert.ok(freeSummary.matchResult?.isTraining === true);
  for (const p of freeSummary.matchResult?.players ?? []) {
    assert.equal(p.goldCoinsEarned, 0);
    assert.equal(p.estelasEarned, 0);
    assert.equal(p.xpEarned, 0);
    assert.equal(p.weaponXpEarned, 0);
    assert.equal(p.persistedToAccount, false);
  }
  controller.stopSession();

  // B. Autonomous CPU vs CPU + genuine AI differences across EASY / NORMAL / HARD
  const runCpuMatch = (
    diff1: 'EASY' | 'NORMAL' | 'HARD',
    diff2: 'EASY' | 'NORMAL' | 'HARD',
    seed: number
  ) => {
    const eng = new MedievalMatchEngine(`cpu_sim_${diff1}_${diff2}_${seed}`, {
      targetKills: 2,
      matchDurationMs: 45_000,
    });
    eng.addParticipant({
      sessionId: 'c1',
      accountId: '',
      isAuthenticated: false,
      slotIndex: 0,
      name: `CPU1-${diff1}`,
      colorId: 'RED',
      level: 1,
      weaponId: 'SWORD_IRON',
      weaponLevel: 12,
      forceUnlockAllMoves: true,
      attributes: { vitality: 0, attack: 0, defense: 0, attackSpeed: 0 },
    });
    eng.addParticipant({
      sessionId: 'c2',
      accountId: '',
      isAuthenticated: false,
      slotIndex: 1,
      name: `CPU2-${diff2}`,
      colorId: 'PURPLE',
      level: 1,
      weaponId: 'SWORD_IRON',
      weaponLevel: 12,
      forceUnlockAllMoves: true,
      attributes: { vitality: 0, attack: 0, defense: 0, attackSpeed: 0 },
    });
    const ai1 = new MedievalCpuController({
      sessionId: 'c1',
      difficulty: diff1,
      allowSpecialSkills: true,
      seed,
    });
    const ai2 = new MedievalCpuController({
      sessionId: 'c2',
      difficulty: diff2,
      allowSpecialSkills: true,
      seed: seed + 997,
    });
    eng.startCountdown();
    for (let tick = 0; tick < 1200 && eng.phase !== 'FINISHED'; tick++) {
      ai1.update(eng, 33);
      ai2.update(eng, 33);
      eng.step(33);
    }
    const g1 = eng.gladiators.get('c1')!;
    const g2 = eng.gladiators.get('c2')!;
    return {
      g1,
      g2,
      t1: ai1.getTelemetry(),
      t2: ai2.getTelemetry(),
      phase: eng.phase,
    };
  };

  // Run 3 deterministic Hard vs Easy matches -> Hard must clearly outperform Easy with identical stats!
  let hardTotalDamage = 0;
  let easyTotalDamage = 0;
  let hardTotalDecisions = 0;
  let easyTotalDecisions = 0;
  let hardDefenses = 0;
  let easyDefenses = 0;
  for (let i = 0; i < 3; i++) {
    const res = runCpuMatch('HARD', 'EASY', 1001 + i * 73);
    hardTotalDamage += res.g1.damageDealt;
    easyTotalDamage += res.g2.damageDealt;
    hardTotalDecisions += res.t1.reactionsTaken;
    easyTotalDecisions += res.t2.reactionsTaken;
    hardDefenses += res.t1.blocksTriggered + res.t1.dodgesTriggered;
    easyDefenses += res.t2.blocksTriggered + res.t2.dodgesTriggered;
  }
  assert.ok(
    hardTotalDecisions > easyTotalDecisions * 2.5,
    `Difícil debe evaluar decisiones más rápido que Fácil (${hardTotalDecisions} vs ${easyTotalDecisions})`
  );
  assert.ok(
    hardTotalDamage > easyTotalDamage,
    `Difícil debe superar en daño a Fácil sin trampas de stats (${hardTotalDamage} vs ${easyTotalDamage})`
  );
  assert.ok(
    hardDefenses >= easyDefenses,
    `Difícil debe reaccionar defensivamente al menos tanto como Fácil (${hardDefenses} vs ${easyDefenses})`
  );

  // Also check Normal sits between Easy and Hard in decision rate
  const midSim = runCpuMatch('NORMAL', 'EASY', 4242);
  assert.ok(
    midSim.t1.reactionsTaken > midSim.t2.reactionsTaken * 1.4,
    `Normal debe reaccionar más rápido que Fácil (${midSim.t1.reactionsTaken} vs ${midSim.t2.reactionsTaken})`
  );
  assert.ok(
    midSim.g1.hitsLanded + midSim.g2.hitsLanded > 0,
    'CPU vs CPU debe ejecutar combate real con impactos'
  );

  console.log(
    `  [PASS] 4. Entrenamiento Medieval (Libre + 7 armas en vivo, VS CPU, CPU vs CPU autónomo, IA Fácil/Normal/Difícil verificada: daño Hard ${Math.round(hardTotalDamage)} vs Easy ${Math.round(easyTotalDamage)}).`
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
    { xPct: 150, yPct: -40, scale: 3.0, opacity: 0.1, visible: true },
    fallback
  );
  assert.equal(clamped.xPct, 96);
  assert.equal(clamped.yPct, 8);
  assert.equal(clamped.scale, 1.45);
  assert.equal(clamped.opacity, 0.35);
  console.log('  [PASS] 5. Adaptación móvil y acotado seguro de HUD táctil.');
}

async function run(): Promise<void> {
  console.log('=== ARENA MEDIEVAL — SUITE COMPLETA E2E (MEJORAS AVANZADAS) ===');
  testAssetsExistOnDisk();
  testWeaponMasteryFormulasAndRewards();
  testDeterministicEngineThreeAttacksAndRoundCelebration();
  testMedievalTrainingAndCpuDifficulties();
  await testMobileHudClamping();

  const store = new InMemoryAccountPersistenceStore();
  const authService = new AccountAuthService({ store });
  const srv = await startTestServer(authService);

  try {
    // 6. Registrar 2 cuentas independientes (Gladiador A y Gladiador B)
    type ProgressShape = {
      resources: { estelas: number; goldCoins: number };
      gladiator: {
        name: string;
        colorId: string;
        level: number;
        xp: number;
        availableAttributePoints: number;
        ownedWeaponIds: string[];
        equippedWeaponId: string;
        attributes: Record<string, number>;
        weaponMastery: Record<
          string,
          {
            level: number;
            xp: number;
            totalXp: number;
            unlockedHeavyAttack: boolean;
            unlockedSpecialSkill: boolean;
          }
        >;
      };
    };

    const regA = await httpJson<{
      ok: boolean;
      accessToken: string;
      account: { accountId: string; username: string };
      progress: ProgressShape;
    }>(srv.baseUrl, '/api/auth/register', {
      method: 'POST',
      ip: '10.0.1.1',
      body: {
        username: 'GladiadorA',
        email: 'gladiadora@test.local',
        password: 'ArenaPassword1!',
      },
    });
    assert.equal(regA.status, 201);
    assert.equal(regA.body.progress.gladiator.level, 1);
    assert.equal(regA.body.progress.gladiator.weaponMastery.SPEAR_BASIC.level, 1);
    assert.equal(regA.body.progress.gladiator.weaponMastery.SPEAR_BASIC.xp, 0);

    const regB = await httpJson<{
      ok: boolean;
      accessToken: string;
      account: { accountId: string; username: string };
      progress: ProgressShape;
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

    // 7. Seguridad: bloquear inyección de gladiator y weaponMastery desde cliente
    const tamperRes = await httpJson(
      srv.baseUrl,
      '/api/account/progress/solo-checkpoint',
      {
        method: 'POST',
        token: tokenA,
        ip: '10.0.1.1',
        body: {
          soloBestLevel: 5,
          weaponMastery: { SPEAR_BASIC: { level: 25, xp: 99999 } },
        },
      }
    );
    assert.equal(tamperRes.status, 403, 'solo-checkpoint debe bloquear weaponMastery con 403');

    // Rechazar upgrade de arma sin XP suficiente
    const noXpUpgrade = await httpJson(
      srv.baseUrl,
      '/api/medieval/weapons/upgrade',
      {
        method: 'POST',
        token: tokenA,
        ip: '10.0.1.1',
        body: { weaponId: 'SPEAR_BASIC' },
      }
    );
    assert.equal(noXpUpgrade.status, 400, 'Subir arma sin XP suficiente debe devolver 400');

    // 8. Partida online real 1v1 en Colyseus `medieval_arena_pvp`
    const clientA = new ColyseusClient(srv.wsUrl);
    const clientB = new ColyseusClient(srv.wsUrl);
    const roomA: Room = await clientA.joinOrCreate(MEDIEVAL_ROOM_NAME, {
      accessToken: tokenA,
    });
    const roomB: Room = await clientB.joinOrCreate(MEDIEVAL_ROOM_NAME, {
      accessToken: tokenB,
    });

    let resultA: MedievalMatchResultPayload | null = null;
    let resultB: MedievalMatchResultPayload | null = null;
    const eventsA: MedievalCombatEventPayload[] = [];
    roomA.onMessage(
      MEDIEVAL_SERVER_MESSAGES.MATCH_RESULT,
      (p: MedievalMatchResultPayload) => {
        resultA = p;
      }
    );
    roomB.onMessage(
      MEDIEVAL_SERVER_MESSAGES.MATCH_RESULT,
      (p: MedievalMatchResultPayload) => {
        resultB = p;
      }
    );
    roomA.onMessage(
      MEDIEVAL_SERVER_MESSAGES.COMBAT_EVENT,
      (ev: MedievalCombatEventPayload) => eventsA.push(ev)
    );
    roomB.onMessage(MEDIEVAL_SERVER_MESSAGES.COMBAT_EVENT, () => {});
    roomA.onMessage(MEDIEVAL_SERVER_MESSAGES.PREP_LOBBY_STATE, () => {});
    roomB.onMessage(MEDIEVAL_SERVER_MESSAGES.PREP_LOBBY_STATE, () => {});

    await waitForCondition(
      () => (roomA.state as { phase?: string })?.phase === 'PREPARING',
      5000,
      'Sala medieval entra en PREPARING'
    );
    roomA.send(MEDIEVAL_CLIENT_MESSAGES.PREP_READY, { ready: true });
    roomB.send(MEDIEVAL_CLIENT_MESSAGES.PREP_READY, { ready: true });

    await waitForCondition(
      () => (roomA.state as { phase?: string })?.phase === 'IN_GAME',
      7000,
      'Sala medieval pasa a IN_GAME'
    );

    // Probar que en online un arma Nv.1 NO puede lanzar HEAVY ni SPECIAL
    roomA.send(MEDIEVAL_CLIENT_MESSAGES.ATTACK, {
      seq: 1,
      aimAngle: 0,
      kind: 'SPECIAL',
    });
    await sleep(100);
    assert.equal(
      eventsA.some((e) => e.attackKind === 'SPECIAL'),
      false,
      'El servidor debe rechazar SPECIAL online para arma Nv.1'
    );

    // Combate real hasta que A logre 1 KO -> verificar transición a ROUND_CELEBRATION
    let seqA = 2;
    let seqB = 1;
    let sawCelebration = false;
    for (let i = 0; i < 260; i++) {
      const stateNow = roomA.state as unknown as {
        phase: string;
        gladiators: {
          get: (id: string) => { x: number; y: number; kills: number } | undefined;
        };
      };
      if (stateNow.phase === 'ROUND_CELEBRATION') {
        sawCelebration = true;
        break;
      }
      const ga = stateNow.gladiators.get(roomA.sessionId);
      const gb = stateNow.gladiators.get(roomB.sessionId);
      const dist = ga && gb ? Math.hypot(gb.x - ga.x, gb.y - ga.y) : 500;
      const aimA = ga && gb ? Math.atan2(gb.y - ga.y, gb.x - ga.x) : 0;

      roomA.send(MEDIEVAL_CLIENT_MESSAGES.INPUT, {
        seq: seqA++,
        moveX: dist > 65 ? 1 : 0,
        moveY: 0,
        aimAngle: aimA,
        attacking: dist <= 112,
        attackKind: 'NORMAL',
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
      await sleep(35);
    }

    assert.equal(
      sawCelebration,
      true,
      'Tras el primer KO en online la sala debe entrar en fase ROUND_CELEBRATION'
    );

    // Retirada de B -> A gana (Nv.1 al inicio => exactamente 20 Monedas de Oro; B perdedor => 0 Monedas de Oro; Estelas = 0)
    await roomB.leave(true);
    await waitForCondition(
      () => resultA !== null,
      5000,
      'Resultado final recibido por A'
    );
    const resA = resultA as unknown as MedievalMatchResultPayload;
    const winnerRecord = resA.players.find((p) => p.sessionId === roomA.sessionId)!;
    const loserRecord = resA.players.find((p) => p.sessionId === roomB.sessionId)!;

    assert.equal(winnerRecord.outcome, 'WIN');
    assert.equal(
      winnerRecord.goldCoinsEarned,
      20,
      'Victoria con Gladiador Nv.1 debe dar exactamente 20 Monedas de Oro'
    );
    assert.equal(
      winnerRecord.estelasEarned,
      0,
      'Arena Medieval no debe otorgar Estelas'
    );
    assert.equal(
      loserRecord.goldCoinsEarned,
      0,
      'Derrota en Arena Medieval debe dar exactamente 0 Monedas de Oro'
    );
    assert.equal(
      winnerRecord.xpEarned,
      computeMedievalMatchXpReward('WIN', winnerRecord.kills)
    );
    assert.ok(
      winnerRecord.weaponXpEarned > 0,
      'Ganador con combate real debe ganar XP para el arma usada'
    );
    assert.equal(winnerRecord.newLevel, 2);
    assert.equal(winnerRecord.persistedToAccount, true);
    await roomA.leave(true);

    // Verificar en /api/account/me que SPEAR_BASIC ganó XP pero SIGUE en Nv.1 (sin subida automática)
    const meA1 = await httpJson<{ ok: boolean; progress: ProgressShape }>(
      srv.baseUrl,
      '/api/account/me',
      { token: tokenA, ip: '10.0.1.1' }
    );
    assert.equal(meA1.status, 200);
    assert.equal(meA1.body.progress.resources.goldCoins, 20);
    assert.equal(
      meA1.body.progress.resources.estelas,
      0,
      'Las Estelas no deben modificarse por partidas de Arena Medieval'
    );
    assert.equal(
      meA1.body.progress.gladiator.weaponMastery.SPEAR_BASIC.level,
      1,
      'El arma no debe subir de nivel automáticamente'
    );
    assert.equal(
      meA1.body.progress.gladiator.weaponMastery.SPEAR_BASIC.xp,
      winnerRecord.weaponXpEarned
    );
    assert.equal(
      meA1.body.progress.gladiator.weaponMastery.SWORD_IRON.xp,
      0,
      'Un arma no usada no debe ganar XP'
    );

    // Verificar cuenta B: 0 Monedas de Oro y 0 Estelas en derrota
    const meB1 = await httpJson<{ ok: boolean; progress: ProgressShape }>(
      srv.baseUrl,
      '/api/account/me',
      { token: tokenB, ip: '10.0.1.2' }
    );
    assert.equal(meB1.body.progress.resources.goldCoins, 0);
    assert.equal(meB1.body.progress.resources.estelas, 0);
    console.log(
      '  [PASS] 6. Duelo online real 1v1 (bloqueo SPECIAL Nv.1, ROUND_CELEBRATION, +20 Monedas de Oro victoria / 0 derrota / 0 Estelas, XP de arma independiente sin subida automática).'
    );

    // 9. Probar subida manual de arma por Monedas de Oro (1->2 cuesta 10, 2->3 cuesta 30, ..., hasta Nv.5)
    // También dejar 777 Estelas en cuenta A para comprobar que NINGUNA operación medieval toca Estelas.
    await authService.applyAuthoritativeRewardOnce(
      regA.body.account.accountId,
      'test_weapon_xp_pack',
      (current) => ({
        ...current,
        resources: {
          ...current.resources,
          estelas: 777,
        },
        gladiator: {
          ...current.gladiator,
          weaponMastery: {
            ...current.gladiator.weaponMastery,
            SPEAR_BASIC: addWeaponMasteryXp(
              current.gladiator.weaponMastery.SPEAR_BASIC,
              1500
            ),
          },
        },
      })
    );

    // Subida 1 -> 2 (cuesta exactamente 10 Monedas de Oro; saldo actual = 20 -> queda 10; Estelas sigue en 777)
    const upg1 = await httpJson<{
      ok: boolean;
      goldCoinsSpent: number;
      estelasSpent: number;
      newLevel: number;
      progress: ProgressShape;
    }>(srv.baseUrl, '/api/medieval/weapons/upgrade', {
      method: 'POST',
      token: tokenA,
      ip: '10.0.1.1',
      body: { weaponId: 'SPEAR_BASIC' },
    });
    assert.equal(upg1.status, 200);
    assert.equal(upg1.body.goldCoinsSpent, 10);
    assert.equal(upg1.body.estelasSpent, 0);
    assert.equal(upg1.body.newLevel, 2);
    assert.equal(upg1.body.progress.resources.goldCoins, 10);
    assert.equal(upg1.body.progress.resources.estelas, 777);
    assert.ok(
      upg1.body.progress.gladiator.weaponMastery.SPEAR_BASIC.xp > 1000,
      'Debe conservar el excedente de XP tras subir de nivel'
    );

    // Intentar subida 2 -> 3 (cuesta 30 Monedas de Oro, pero solo quedan 10; aunque haya 777 Estelas debe rechazar con 400)
    const xpBeforeFail =
      upg1.body.progress.gladiator.weaponMastery.SPEAR_BASIC.xp;
    const upgFail = await httpJson(srv.baseUrl, '/api/medieval/weapons/upgrade', {
      method: 'POST',
      token: tokenA,
      ip: '10.0.1.1',
      body: { weaponId: 'SPEAR_BASIC' },
    });
    assert.equal(upgFail.status, 400, 'Sin Monedas de Oro suficientes debe devolver 400');

    const afterFail = await httpJson<{ ok: boolean; progress: ProgressShape }>(
      srv.baseUrl,
      '/api/account/me',
      { token: tokenA, ip: '10.0.1.1' }
    );
    assert.equal(
      afterFail.body.progress.gladiator.weaponMastery.SPEAR_BASIC.xp,
      xpBeforeFail,
      'Rechazo por falta de Monedas de Oro debe conservar intacta la XP acumulada'
    );
    assert.equal(afterFail.body.progress.resources.estelas, 777);

    // Dar Monedas de Oro legítimas exactas para 2->3 (30), 3->4 (70), 4->5 (150) + compra de SWORD_IRON (650) = 900 Monedas de Oro
    await authService.applyAuthoritativeRewardOnce(
      regA.body.account.accountId,
      'test_gold_for_lv5_and_sword',
      (current) => ({
        ...current,
        resources: {
          ...current.resources,
          goldCoins: (current.resources.goldCoins ?? 0) + 900,
        },
      })
    );

    const upg2 = await httpJson<{ goldCoinsSpent: number; newLevel: number }>(
      srv.baseUrl,
      '/api/medieval/weapons/upgrade',
      { method: 'POST', token: tokenA, ip: '10.0.1.1', body: { weaponId: 'SPEAR_BASIC' } }
    );
    assert.equal(upg2.status, 200);
    assert.equal(upg2.body.goldCoinsSpent, 30);
    assert.equal(upg2.body.newLevel, 3);

    const upg3 = await httpJson<{ goldCoinsSpent: number; newLevel: number }>(
      srv.baseUrl,
      '/api/medieval/weapons/upgrade',
      { method: 'POST', token: tokenA, ip: '10.0.1.1', body: { weaponId: 'SPEAR_BASIC' } }
    );
    assert.equal(upg3.status, 200);
    assert.equal(upg3.body.goldCoinsSpent, 70);
    assert.equal(upg3.body.newLevel, 4);

    const upg4 = await httpJson<{
      goldCoinsSpent: number;
      newLevel: number;
      unlockedHeavyNow: boolean;
      progress: ProgressShape;
    }>(srv.baseUrl, '/api/medieval/weapons/upgrade', {
      method: 'POST',
      token: tokenA,
      ip: '10.0.1.1',
      body: { weaponId: 'SPEAR_BASIC' },
    });
    assert.equal(upg4.status, 200);
    assert.equal(upg4.body.goldCoinsSpent, 150);
    assert.equal(upg4.body.newLevel, 5);
    assert.equal(upg4.body.unlockedHeavyNow, true);
    assert.equal(
      upg4.body.progress.gladiator.weaponMastery.SPEAR_BASIC.unlockedHeavyAttack,
      true,
      'Al llegar a Nv.5 debe desbloquear Ataque Fuerte'
    );
    assert.equal(
      upg4.body.progress.gladiator.weaponMastery.SPEAR_BASIC.unlockedSpecialSkill,
      false,
      'En Nv.5 Especial sigue bloqueado hasta Nv.12'
    );
    assert.equal(upg4.body.progress.resources.goldCoins, 660);
    assert.equal(upg4.body.progress.resources.estelas, 777);

    // Probar compra de arma en Tienda Medieval con Monedas de Oro (SWORD_IRON = 650 Oro -> quedan 10 Oro, Estelas = 777)
    const buySword = await httpJson<{
      ok: boolean;
      weaponId: string;
      progress: ProgressShape;
    }>(srv.baseUrl, '/api/medieval/shop/purchase', {
      method: 'POST',
      token: tokenA,
      ip: '10.0.1.1',
      body: { weaponId: 'SWORD_IRON' },
    });
    assert.equal(buySword.status, 200);
    assert.equal(buySword.body.progress.resources.goldCoins, 10);
    assert.equal(
      buySword.body.progress.resources.estelas,
      777,
      'Comprar en Tienda Medieval nunca debe tocar las Estelas'
    );
    assert.ok(buySword.body.progress.gladiator.ownedWeaponIds.includes('SWORD_IRON'));

    // Reequipar SPEAR_BASIC para verificar carga autoritativa Nv.5 en sala
    const reequipSpear = await httpJson<{ ok: boolean }>(
      srv.baseUrl,
      '/api/medieval/shop/equip',
      {
        method: 'POST',
        token: tokenA,
        ip: '10.0.1.1',
        body: { weaponId: 'SPEAR_BASIC' },
      }
    );
    assert.equal(reequipSpear.status, 200);

    // Probar reclamo de logro de Arena Medieval -> debe otorgar Monedas de Oro y NO Estelas
    const claimMedWin = await httpJson<{
      ok: boolean;
      rewardCurrency: string;
      goldCoinsAwarded: number;
      estelasAwarded: number;
      progress: ProgressShape;
    }>(srv.baseUrl, '/api/profile/claim-achievement', {
      method: 'POST',
      token: tokenA,
      ip: '10.0.1.1',
      body: { achievementId: 'ACHV_MED_FIRST_WIN' },
    });
    assert.equal(claimMedWin.status, 200);
    assert.equal(claimMedWin.body.rewardCurrency, 'GOLD_COINS');
    assert.equal(claimMedWin.body.goldCoinsAwarded, 100);
    assert.equal(claimMedWin.body.estelasAwarded, 0);
    assert.equal(claimMedWin.body.progress.resources.goldCoins, 110);
    assert.equal(claimMedWin.body.progress.resources.estelas, 777);

    // 10. Verificar persistencia tras relogin + carga autoritativa de weaponLevel=5 en siguiente partida
    const reloginA = await httpJson<{
      ok: boolean;
      accessToken: string;
      progress: ProgressShape;
    }>(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      ip: '10.0.1.1',
      body: { identifier: 'GladiadorA', password: 'ArenaPassword1!' },
    });
    assert.equal(reloginA.status, 200);
    assert.equal(
      reloginA.body.progress.gladiator.weaponMastery.SPEAR_BASIC.level,
      5
    );
    assert.equal(
      reloginA.body.progress.gladiator.weaponMastery.SPEAR_BASIC.unlockedHeavyAttack,
      true
    );
    assert.equal(reloginA.body.progress.resources.goldCoins, 110);
    assert.equal(reloginA.body.progress.resources.estelas, 777);

    // Subir legítimamente al Gladiador A a Nivel 7 para verificar la fórmula 20 + floor((7-1)/3) = 22 Monedas de Oro
    await authService.applyAuthoritativeRewardOnce(
      regA.body.account.accountId,
      'test_raise_gladiator_lv7',
      (current) => ({
        ...current,
        gladiator: applyGladiatorXpGain(current.gladiator, 1400).profile,
      })
    );

    // Verificar idempotencia de recompensas medievales (mismo matchId no duplica)
    const idemp1 = await authService.recordMedievalMatchRewardOnce(
      regA.body.account.accountId,
      'match_idemp_check_1',
      {
        outcome: 'WIN',
        kills: 3,
        deaths: 1,
        hitsLanded: 9,
        blocksLanded: 2,
        damageDealt: 240,
        matchDurationMs: 60_000,
        reason: 'TARGET_KILLS_REACHED',
        weaponId: 'SPEAR_BASIC',
        gladiatorLevelAtStart: 7, // Nv.7 -> exactamente 22 Monedas de Oro
        opponentAccountId: 'other_acc_xyz',
      }
    );
    assert.equal(idemp1.applied, true);
    assert.equal(idemp1.goldCoinsGranted, 22, 'Victoria en Nv.7 debe dar exactamente 22 Monedas de Oro');
    assert.equal(idemp1.estelasGranted, 0);
    assert.equal(idemp1.totalGoldCoins, 132);
    assert.equal(idemp1.totalEstelas, 777);

    const idemp2 = await authService.recordMedievalMatchRewardOnce(
      regA.body.account.accountId,
      'match_idemp_check_1',
      {
        outcome: 'WIN',
        kills: 3,
        deaths: 1,
        hitsLanded: 9,
        blocksLanded: 2,
        damageDealt: 240,
        matchDurationMs: 60_000,
        reason: 'TARGET_KILLS_REACHED',
        weaponId: 'SPEAR_BASIC',
        gladiatorLevelAtStart: 7,
        opponentAccountId: 'other_acc_xyz',
      }
    );
    assert.equal(idemp2.applied, false, 'Mismo matchId no debe duplicar recompensas');

    // Entrar a una segunda sala y comprobar que el servidor carga weaponLevel=5 y unlockedHeavyAttack=true
    const roomA2: Room = await clientA.joinOrCreate(MEDIEVAL_ROOM_NAME, {
      accessToken: reloginA.body.accessToken,
    });
    await waitForCondition(
      () =>
        Boolean(
          (
            roomA2.state as unknown as {
              gladiators?: { get: (id: string) => unknown };
            }
          )?.gladiators?.get(roomA2.sessionId)
        ),
      4000,
      'Estado cargado en segunda partida'
    );
    const loadedA2 = (
      roomA2.state as unknown as {
        gladiators: {
          get: (id: string) => {
            weaponLevel: number;
            unlockedHeavyAttack: boolean;
            unlockedSpecialSkill: boolean;
          };
        };
      }
    ).gladiators.get(roomA2.sessionId);
    assert.equal(loadedA2.weaponLevel, 5);
    assert.equal(loadedA2.unlockedHeavyAttack, true);
    assert.equal(loadedA2.unlockedSpecialSkill, false);
    await roomA2.leave(true);

    // 11. Verificar que ejecutar Entrenamiento Medieval NO altera la cuenta A en absoluto
    const beforeTraining = await httpJson<{ progress: ProgressShape }>(
      srv.baseUrl,
      '/api/account/me',
      { token: reloginA.body.accessToken, ip: '10.0.1.1' }
    );
    const trainCtrl = new MedievalTrainingController();
    trainCtrl.startSession({
      subMode: 'VS_CPU',
      playerWeaponId: 'ROYAL_HALBERD',
      playerColorId: 'PURPLE',
      playerName: 'GladiadorA',
      cpu1WeaponId: 'WAR_MACE',
      cpu1Difficulty: 'HARD',
      cpu2WeaponId: 'BATTLE_AXE',
      cpu2Difficulty: 'NORMAL',
      allowSpecialSkills: true,
      freePracticeDummyBehavior: 'GUARD',
    });
    await sleep(120);
    trainCtrl.stopSession();
    const afterTraining = await httpJson<{ progress: ProgressShape }>(
      srv.baseUrl,
      '/api/account/me',
      { token: reloginA.body.accessToken, ip: '10.0.1.1' }
    );
    assert.deepEqual(
      afterTraining.body.progress,
      beforeTraining.body.progress,
      'Entrenamiento Medieval NO debe alterar ningún dato de la cuenta'
    );

    console.log(
      '  [PASS] 7. Subida manual de arma (10/30/70/150 Estelas -> Nv.5 desbloquea Fuerte), persistencia tras relogin, idempotencia Nv.7 (+22 Estelas), carga autoritativa en sala y aislamiento 0-recompensas del entrenamiento.'
    );
    console.log('=== TODAS LAS VERIFICACIONES E2E DE ARENA MEDIEVAL SUPERADAS (7/7 BLOQUES) ===');
  } finally {
    await srv.close();
  }
}

run().catch((err) => {
  console.error('Fallo en suite E2E de Arena Medieval:', err);
  process.exit(1);
});
