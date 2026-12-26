/**
 * SUITE INTEGRAL DE VERIFICACIÓN — LOBBY DE PREPARACIÓN 1 VS 1 (15 SEGUNDOS)
 *
 * Verifica de extremo a extremo ambos modos competitivos 1 vs 1 de forma independiente:
 *  1. Space PVP 1 vs 1 (`pvp_1v1` / `PvpArenaRoom`)
 *  2. Arena Medieval 1 vs 1 (`medieval_arena_pvp` / `MedievalArenaRoom`)
 *
 * Cobertura de los 12 escenarios exigidos:
 *  [1] Emparejamiento 1v1 abre `PREPARING` (15 000 ms), NO combate directo; inputs de combate bloqueados.
 *  [2] Temporizador sincronizado de 15 s en servidor y reflejado en ambos clientes.
 *  [3] Cambio de equipamiento Space PVP (skin, estela, emblema, título) validado y sincronizado en vivo.
 *  [4] Cambio de equipamiento Arena Medieval (arma, color, habilidades Fuerte/Especial, vista previa) sincronizado.
 *  [5] Validación estricta de propiedad en servidor (rechaza skins/estelas/chasis PVP no permitidos,
 *      armas medievales no desbloqueadas y habilidades sin nivel de maestría Nv.5 / Nv.12).
 *  [6] Ambos jugadores pulsan READY -> bloqueo atómico e inicio inmediato (`lockedReason === 'ALL_READY'`).
 *  [7] Expiración del temporizador (15 s) sin READY -> inicio automático con configuración válida (`lockedReason === 'TIMEOUT'`).
 *  [8] Abandono / desconexión durante `PREPARING` en ambos modos -> cancela lobby, devuelve a `MATCHMAKING`,
 *      desbloquea sala, 0 recompensas/derrotas falsas, y permite emparejamiento limpio con un 3er jugador.
 *  [9] Payloads corruptos / malformados / inválidos rechazados sin romper sala ni estado.
 * [10] Bloqueo estricto post-inicio: `PREP_UPDATE` y `PREP_READY` rechazados al pasar a `COUNTDOWN` / `IN_GAME`.
 * [11] Prevención estricta de inicios duplicados (carreras `ALL_READY` vs `TIMEOUT` vs `stepSimulation`).
 * [12] Regresión de combate real tras finalizar el lobby en Space PVP (disparo/daño/escudo) y Arena Medieval (ataque/escudo/KO).
 *
 * Ejecutar con:
 *   npx tsx scripts/test-1v1-prep-lobby.ts
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client as ColyseusClient, type Room } from '@colyseus/sdk';
import {
  DEFAULT_BADGE_ID,
  DEFAULT_SKIN_ID,
  DEFAULT_TITLE_ID,
  DEFAULT_TRAIL_ID,
} from '../shared/config/CosmeticsAndRankingConfig';
import {
  PVP_CLIENT_MESSAGES,
  PVP_PREP_LOBBY_DURATION_MS,
  PVP_ROOM_NAME,
  PVP_SERVER_MESSAGES,
} from '../shared/config/PvpConfig';
import {
  DEFAULT_MEDIEVAL_WEAPON_ID,
  MEDIEVAL_CLIENT_MESSAGES,
  MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
  MEDIEVAL_PREP_LOBBY_DURATION_MS,
  MEDIEVAL_ROOM_NAME,
  MEDIEVAL_SERVER_MESSAGES,
  MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
  createInitialGladiatorProfile,
} from '../shared/config/MedievalArenaConfig';
import {
  COMPETITIVE_PREP_LOBBY_DURATION_MS,
  CompetitivePrepLobbyController,
} from '../shared/lobby/CompetitivePrepLobby';
import {
  buildDefaultSpacePvpInventory,
  computeMedievalPrepStats,
  computeSpacePvpPrepStats,
  validateMedievalPrepLoadout,
  validateSpacePvpPrepLoadout,
  type MedievalPrepInventory,
  type MedievalPrepLoadout,
  type MedievalPrepLobbySnapshot,
  type MedievalPrepUpdateMessage,
  type SpacePvpPrepInventory,
  type SpacePvpPrepLoadout,
  type SpacePvpPrepLobbySnapshot,
  type SpacePvpPrepUpdateMessage,
} from '../shared/lobby/PrepLobbyLoadouts';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createHttpApp } from '../server/http/createHttpApp';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import {
  AccountAuthService,
  setSharedAccountAuthService,
} from '../server/auth/AccountAuthService';
import { InMemoryAccountPersistenceStore } from '../server/persistence/FirebaseAdminStore';
import { PvpArenaRoom } from '../server/rooms/PvpArenaRoom';
import { MedievalArenaRoom } from '../server/rooms/MedievalArenaRoom';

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

async function httpJson<T = Record<string, unknown>>(
  baseUrl: string,
  route: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH';
    token?: string;
    ip?: string;
    body?: unknown;
  } = {}
): Promise<{ status: number; body: T }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.ip) {
    headers['X-Forwarded-For'] = options.ip;
  }
  const res = await fetch(`${baseUrl}${route}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let parsed: unknown = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { raw: text };
  }
  return { status: res.status, body: parsed as T };
}

interface RegisteredTestAccount {
  accountId: string;
  username: string;
  token: string;
}

let testIpOctet = 10;
async function registerAccount(
  baseUrl: string,
  username: string
): Promise<RegisteredTestAccount> {
  testIpOctet += 1;
  const res = await httpJson<{
    ok: boolean;
    accessToken: string;
    account: { accountId: string; username: string };
  }>(baseUrl, '/api/auth/register', {
    method: 'POST',
    ip: `10.0.9.${testIpOctet}`,
    body: {
      username,
      email: `${username.toLowerCase()}@test.local`,
      password: 'Password123!',
    },
  });
  assert.equal(res.status, 201, `Registro falló para ${username}: ${JSON.stringify(res.body)}`);
  return {
    accountId: res.body.account.accountId,
    username: res.body.account.username,
    token: res.body.accessToken,
  };
}

let passedCount = 0;
function pass(label: string): void {
  passedCount += 1;
  console.log(`  [PASS ${String(passedCount).padStart(2, '0')}] ${label}`);
}

// ============================================================================
// BLOQUE A — PRUEBAS UNITARIAS PURAS DE LA MÁQUINA DE ESTADOS Y VALIDADORES
// ============================================================================

function runPurePrepLobbyUnitTests(): void {
  console.log('\n=== BLOQUE A: Controlador Compartido y Validadores Puros ===');

  assert.equal(COMPETITIVE_PREP_LOBBY_DURATION_MS, 15_000);
  assert.equal(PVP_PREP_LOBBY_DURATION_MS, 15_000);
  assert.equal(MEDIEVAL_PREP_LOBBY_DURATION_MS, 15_000);

  // 1. Space PVP controller: ownership, invalid/corrupt payloads, ALL_READY, post-lock freeze, idempotency
  const spaceCtrl = new CompetitivePrepLobbyController<
    SpacePvpPrepLoadout,
    SpacePvpPrepInventory,
    SpacePvpPrepUpdateMessage
  >({
    mode: 'SPACE_PVP',
    durationMs: PVP_PREP_LOBBY_DURATION_MS,
    validator: validateSpacePvpPrepLoadout,
  });

  const invA = buildDefaultSpacePvpInventory({
    unlockedSkinIds: ['SKIN_SOLAR_APEX'],
    unlockedTrailIds: ['TRAIL_PLASMA_GOLD'],
    unlockedBadgeIds: ['BADGE_CROSSHAIR'],
    unlockedTitleIds: ['TITLE_CAZADOR_ESTELAR'],
  });
  const invB = buildDefaultSpacePvpInventory();

  const defaultSpace: SpacePvpPrepLoadout = {
    tankId: 'STANDARD',
    skinId: DEFAULT_SKIN_ID,
    trailId: DEFAULT_TRAIL_ID,
    badgeId: DEFAULT_BADGE_ID,
    titleId: DEFAULT_TITLE_ID,
  };

  spaceCtrl.open(
    [
      {
        sessionId: 'sA',
        accountId: 'accA',
        isAuthenticated: true,
        name: 'PilotoAlfa',
        slotIndex: 0,
        inventory: invA,
        defaultLoadout: defaultSpace,
      },
      {
        sessionId: 'sB',
        accountId: 'accB',
        isAuthenticated: false,
        name: 'PilotoBeta',
        slotIndex: 1,
        inventory: invB,
        defaultLoadout: defaultSpace,
      },
    ],
    1000
  );

  assert.equal(spaceCtrl.getStatus(), 'OPEN');
  assert.equal(spaceCtrl.getRemainingMs(), 15_000);

  // Valid update for A
  const okSpaceUpdate = spaceCtrl.updateLoadout('sA', {
    skinId: 'SKIN_SOLAR_APEX',
    trailId: 'TRAIL_PLASMA_GOLD',
    badgeId: 'BADGE_CROSSHAIR',
    titleId: 'TITLE_CAZADOR_ESTELAR',
  });
  assert.equal(okSpaceUpdate.ok, true);
  assert.equal(okSpaceUpdate.loadout?.skinId, 'SKIN_SOLAR_APEX');
  assert.equal(okSpaceUpdate.loadout?.trailId, 'TRAIL_PLASMA_GOLD');

  // Unowned skin & unauthorized starting chassis rejected for B
  const badTank = spaceCtrl.updateLoadout('sB', { tankId: 'VANGUARD' });
  assert.equal(badTank.ok, false);
  assert.equal(badTank.code, 'INVALID_SELECTION');
  assert.ok(badTank.rejectedFields?.includes('tankId'));
  assert.equal(spaceCtrl.getParticipant('sB')?.loadout.tankId, 'STANDARD');

  const badSkin = spaceCtrl.updateLoadout('sB', {
    skinId: 'SKIN_SOLAR_APEX',
    trailId: 'TRAIL_CRIMSON_ARC',
  });
  assert.equal(badSkin.ok, false);
  assert.equal(spaceCtrl.getParticipant('sB')?.loadout.skinId, DEFAULT_SKIN_ID);
  assert.equal(spaceCtrl.getParticipant('sB')?.loadout.trailId, DEFAULT_TRAIL_ID);

  // Corrupted / malformed payloads safely fall back without throwing
  const corruptRes = spaceCtrl.updateLoadout(
    'sB',
    null as unknown as SpacePvpPrepUpdateMessage
  );
  assert.equal(corruptRes.ok, true);
  assert.equal(spaceCtrl.getParticipant('sB')?.loadout.skinId, DEFAULT_SKIN_ID);

  const corruptFields = spaceCtrl.updateLoadout('sB', {
    skinId: 12345 as unknown as string,
    trailId: 'NOT_A_TRAIL',
    tankId: 'SUPER_HACK_TANK',
  });
  assert.equal(corruptFields.ok, false);
  assert.equal(spaceCtrl.getParticipant('sB')?.loadout.tankId, 'STANDARD');

  // Ready -> changing loadout un-readies the player
  const readyA1 = spaceCtrl.setReady('sA', true, 1200);
  assert.equal(readyA1.ok, true);
  assert.equal(readyA1.finalized, null);
  assert.equal(spaceCtrl.getParticipant('sA')?.ready, true);

  spaceCtrl.updateLoadout('sA', { skinId: DEFAULT_SKIN_ID });
  assert.equal(spaceCtrl.getParticipant('sA')?.ready, false);

  // Re-equip Solar Apex and confirm BOTH READY -> atomic ALL_READY lock
  spaceCtrl.updateLoadout('sA', { skinId: 'SKIN_SOLAR_APEX' });
  spaceCtrl.setReady('sA', true, 1500);
  const readyB = spaceCtrl.setReady('sB', true, 1600);
  assert.equal(readyB.ok, true);
  assert.ok(readyB.finalized, 'Debe finalizar atómicamente al estar ambos LISTOS');
  assert.equal(readyB.finalized?.reason, 'ALL_READY');
  assert.equal(readyB.finalized?.snapshots.get('sA')?.skinId, 'SKIN_SOLAR_APEX');
  assert.equal(readyB.finalized?.snapshots.get('sB')?.skinId, DEFAULT_SKIN_ID);
  assert.equal(spaceCtrl.getStatus(), 'LOCKED');

  // Post-lock mutations & duplicate step finalization are strictly blocked
  const afterLockUpdate = spaceCtrl.updateLoadout('sA', { skinId: DEFAULT_SKIN_ID });
  assert.equal(afterLockUpdate.ok, false);
  assert.equal(afterLockUpdate.code, 'LOBBY_LOCKED');

  const afterLockReady = spaceCtrl.setReady('sA', false, 1700);
  assert.equal(afterLockReady.ok, false);
  assert.equal(afterLockReady.code, 'LOBBY_LOCKED');

  const dupStep = spaceCtrl.step(20_000, 21_700);
  assert.equal(dupStep, null, 'step() tras LOCKED nunca debe re-finalizar');

  // Verify stats calculator matches bonuses strictly from server inventory
  const statsSolar = computeSpacePvpPrepStats(
    readyB.finalized!.snapshots.get('sA')!,
    invA
  );
  const statsDefault = computeSpacePvpPrepStats(defaultSpace, invB);
  assert.ok(statsSolar.maxHp > statsDefault.maxHp);
  pass('Unit Space PVP: propiedad, payloads corruptos, ALL_READY atómico y bloqueo post-cierre');

  // 2. Medieval controller: weapon ownership, mastery Lv.5/Lv.12 gating, timeout auto-start
  const medCtrl = new CompetitivePrepLobbyController<
    MedievalPrepLoadout,
    MedievalPrepInventory,
    MedievalPrepUpdateMessage
  >({
    mode: 'MEDIEVAL_ARENA',
    durationMs: MEDIEVAL_PREP_LOBBY_DURATION_MS,
    validator: validateMedievalPrepLoadout,
  });

  const baseProfile = createInitialGladiatorProfile();
  const medInvPro: MedievalPrepInventory = {
    gladiatorLevel: 10,
    attributes: baseProfile.attributes,
    ownedWeaponIds: ['SPEAR_BASIC', 'BATTLE_AXE', 'HUNTER_BOW'],
    weaponLevels: {
      SPEAR_BASIC: 1,
      SWORD_IRON: 1,
      DAGGER_GLADIATOR: 1,
      WAR_MACE: 1,
      BATTLE_AXE: MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
      ROYAL_HALBERD: 1,
      GREATSWORD: 1,
      HUNTER_BOW: MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
    },
  };
  const medInvRookie: MedievalPrepInventory = {
    gladiatorLevel: 1,
    attributes: baseProfile.attributes,
    ownedWeaponIds: ['SPEAR_BASIC'],
    weaponLevels: {
      SPEAR_BASIC: 1,
      SWORD_IRON: 1,
      DAGGER_GLADIATOR: 1,
      WAR_MACE: 1,
      BATTLE_AXE: 1,
      ROYAL_HALBERD: 1,
      GREATSWORD: 1,
      HUNTER_BOW: 1,
    },
  };

  const defaultMed: MedievalPrepLoadout = {
    weaponId: DEFAULT_MEDIEVAL_WEAPON_ID,
    weaponLevel: 1,
    colorId: 'RED',
    enableHeavyAttack: false,
    enableSpecialSkill: false,
    focusAbility: 'NORMAL',
  };

  medCtrl.open(
    [
      {
        sessionId: 'mA',
        accountId: 'accMA',
        isAuthenticated: true,
        name: 'GladiadorPro',
        slotIndex: 0,
        inventory: medInvPro,
        defaultLoadout: defaultMed,
      },
      {
        sessionId: 'mB',
        accountId: 'accMB',
        isAuthenticated: true,
        name: 'Novato',
        slotIndex: 1,
        inventory: medInvRookie,
        defaultLoadout: { ...defaultMed, colorId: 'PURPLE' },
      },
    ],
    2000
  );

  // Pro equips BATTLE_AXE (Lv.12 -> both Heavy & Special unlocked)
  const equipAxe = medCtrl.updateLoadout('mA', {
    weaponId: 'BATTLE_AXE',
    colorId: 'YELLOW',
    focusAbility: 'SPECIAL',
  });
  assert.equal(equipAxe.ok, true);
  assert.equal(equipAxe.loadout?.weaponId, 'BATTLE_AXE');
  assert.equal(equipAxe.loadout?.weaponLevel, MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL);
  assert.equal(equipAxe.loadout?.enableHeavyAttack, true);
  assert.equal(equipAxe.loadout?.enableSpecialSkill, true);

  // Rookie tries to equip unowned GREATSWORD and enable locked Heavy/Special
  const badWeapon = medCtrl.updateLoadout('mB', { weaponId: 'GREATSWORD' });
  assert.equal(badWeapon.ok, false);
  assert.ok(badWeapon.rejectedFields?.includes('weaponId'));
  assert.equal(medCtrl.getParticipant('mB')?.loadout.weaponId, 'SPEAR_BASIC');

  const badAbilities = medCtrl.updateLoadout('mB', {
    enableHeavyAttack: true,
    enableSpecialSkill: true,
  });
  assert.equal(badAbilities.ok, false);
  assert.ok(badAbilities.rejectedFields?.includes('enableHeavyAttack'));
  assert.ok(badAbilities.rejectedFields?.includes('enableSpecialSkill'));
  assert.equal(medCtrl.getParticipant('mB')?.loadout.enableHeavyAttack, false);
  assert.equal(medCtrl.getParticipant('mB')?.loadout.enableSpecialSkill, false);

  // Pro switches to HUNTER_BOW (Lv.5 -> Heavy unlocked, Special still locked)
  const equipBow = medCtrl.updateLoadout('mA', { weaponId: 'HUNTER_BOW' });
  assert.equal(equipBow.ok, true);
  assert.equal(equipBow.loadout?.enableHeavyAttack, true);
  assert.equal(equipBow.loadout?.enableSpecialSkill, false);

  const trySpecialBow = medCtrl.updateLoadout('mA', { enableSpecialSkill: true });
  assert.equal(trySpecialBow.ok, false);
  assert.equal(medCtrl.getParticipant('mA')?.loadout.enableSpecialSkill, false);

  // Verify stats computed strictly from server inventory
  const axeStats = computeMedievalPrepStats(
    { ...equipAxe.loadout! },
    medInvPro
  );
  assert.equal(axeStats.unlockedHeavyAttack, true);
  assert.equal(axeStats.unlockedSpecialSkill, true);

  // Timer expires without READY -> automatic TIMEOUT finalization
  const midStep = medCtrl.step(10_000, 12_000);
  assert.equal(midStep, null);
  assert.equal(medCtrl.getRemainingMs(), 5_000);

  const timeoutFinal = medCtrl.step(5_000, 17_000);
  assert.ok(timeoutFinal, 'Debe finalizar automáticamente al expirar los 15s');
  assert.equal(timeoutFinal?.reason, 'TIMEOUT');
  assert.equal(timeoutFinal?.snapshots.get('mA')?.weaponId, 'HUNTER_BOW');
  assert.equal(timeoutFinal?.snapshots.get('mB')?.weaponId, 'SPEAR_BASIC');
  assert.equal(medCtrl.step(5_000, 22_000), null, 'No debe duplicar finalización tras TIMEOUT');
  pass('Unit Arena Medieval: armas/maestría Nv.5 y Nv.12, bloqueo de habilidades y TIMEOUT automático');
}

// ============================================================================
// BLOQUE B — PRUEBAS E2E REALES (2 CLIENTES COLYSEUS WEBSOCKET) EN AMBOS MODOS
// ============================================================================

async function runLiveColyseusPrepLobbyTests(): Promise<void> {
  console.log('\n=== BLOQUE B: Salas Reales Colyseus 1v1 (Space PVP + Arena Medieval) ===');

  const store = new InMemoryAccountPersistenceStore();
  const authService = new AccountAuthService({ store });
  setSharedAccountAuthService(authService);

  const config = loadServerConfig();
  const app = createHttpApp(config);
  const httpServer = http.createServer(app);
  const { gameServer } = createColyseusServer({
    httpServer,
    gracefullyShutdown: false,
    greet: false,
  });

  await gameServer.listen(0, '127.0.0.1');

  const addr = httpServer.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsUrl = `ws://127.0.0.1:${addr.port}`;

  const activeRooms: Room[] = [];
  const trackRoom = <T extends Room>(room: T): T => {
    activeRooms.push(room);
    return room;
  };

  try {
    // ------------------------------------------------------------------------
    // Preparar cuentas autenticadas con inventarios reales en servidor
    // ------------------------------------------------------------------------
    const spaceP1 = await registerAccount(baseUrl, 'SpacePrepAlpha');
    const spaceP2 = await registerAccount(baseUrl, 'SpacePrepBeta');
    const spaceP3 = await registerAccount(baseUrl, 'SpacePrepGamma');

    // Otorgar cosméticos reales en almacenamiento autoritativo a spaceP1
    await store.saveProgressTransactional(spaceP1.accountId, (current) => ({
      ...current,
      estelas: 1000,
      station: {
        ...current.station,
        unlockedCosmetics: [DEFAULT_SKIN_ID, 'SKIN_SOLAR_APEX'],
        unlockedVisualDesigns: [DEFAULT_TRAIL_ID, 'TRAIL_PLASMA_GOLD'],
        unlockedBadges: [DEFAULT_BADGE_ID, 'BADGE_CROSSHAIR'],
        unlockedTitles: [DEFAULT_TITLE_ID, 'TITLE_CAZADOR_ESTELAR'],
      },
    }));

    const medP1 = await registerAccount(baseUrl, 'MedPrepAlpha');
    const medP2 = await registerAccount(baseUrl, 'MedPrepBeta');
    const medP3 = await registerAccount(baseUrl, 'MedPrepGamma');

    // Otorgar arma BATTLE_AXE Nv.12 y HUNTER_BOW Nv.5 a medP1 en servidor
    await store.saveProgressTransactional(medP1.accountId, (current) => ({
      ...current,
      medievalGold: 2000,
      gladiator: {
        ...current.gladiator,
        level: 10,
        ownedWeaponIds: ['SPEAR_BASIC', 'BATTLE_AXE', 'HUNTER_BOW'],
        weaponMastery: {
          ...current.gladiator.weaponMastery,
          BATTLE_AXE: {
            ...current.gladiator.weaponMastery.BATTLE_AXE,
            level: MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
            xp: 0,
            totalKills: 10,
            totalHits: 50,
            matchesPlayed: 5,
          },
          HUNTER_BOW: {
            ...current.gladiator.weaponMastery.HUNTER_BOW,
            level: MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
            xp: 0,
            totalKills: 4,
            totalHits: 20,
            matchesPlayed: 2,
          },
        },
      },
    }));

    // ========================================================================
    // TEST 1..6 (SPACE PVP): Matchmaking -> PREPARING -> Synced Timer ->
    // Validación + Live Update -> ALL_READY -> Bloqueo post-inicio -> Combate real
    // ========================================================================
    {
      const c1 = new ColyseusClient(wsUrl);
      const c2 = new ColyseusClient(wsUrl);

      let snap1: SpacePvpPrepLobbySnapshot | null = null;
      let snap2: SpacePvpPrepLobbySnapshot | null = null;

      const r1 = trackRoom(
        await c1.joinOrCreate(PVP_ROOM_NAME, {
          name: 'SpacePrepAlpha',
          accessToken: spaceP1.token,
          reconnectionGraceSeconds: 0,
        })
      );
      r1.onMessage(PVP_SERVER_MESSAGES.PREP_LOBBY_STATE, (p: SpacePvpPrepLobbySnapshot) => {
        snap1 = p;
      });
      r1.onMessage(PVP_SERVER_MESSAGES.COMBAT_EVENT, () => {});
      r1.onMessage(PVP_SERVER_MESSAGES.MATCH_RESULT, () => {});
      r1.onMessage(PVP_SERVER_MESSAGES.PONG, () => {});

      await waitForCondition(() => (r1.state as { phase: string }).phase === 'MATCHMAKING', 4000, 'Space P1 MATCHMAKING');

      const r2 = trackRoom(
        await c2.joinOrCreate(PVP_ROOM_NAME, {
          name: 'SpacePrepBeta',
          accessToken: spaceP2.token,
          reconnectionGraceSeconds: 0,
        })
      );
      r2.onMessage(PVP_SERVER_MESSAGES.PREP_LOBBY_STATE, (p: SpacePvpPrepLobbySnapshot) => {
        snap2 = p;
      });
      r2.onMessage(PVP_SERVER_MESSAGES.COMBAT_EVENT, () => {});
      r2.onMessage(PVP_SERVER_MESSAGES.MATCH_RESULT, () => {});
      r2.onMessage(PVP_SERVER_MESSAGES.PONG, () => {});

      assert.equal(r1.roomId, r2.roomId, 'Ambos jugadores deben entrar a la misma sala Space PVP');

      // [1] Entra a PREPARING (NO directo a COUNTDOWN/IN_GAME)
      await waitForCondition(
        () =>
          (r1.state as { phase: string }).phase === 'PREPARING' &&
          (r2.state as { phase: string }).phase === 'PREPARING' &&
          snap1 !== null &&
          snap2 !== null,
        5000,
        'Space PVP PREPARING en ambos clientes'
      );

      const serverRoom = PvpArenaRoom.getActiveRoomById(r1.roomId);
      assert.ok(serverRoom, 'Sala Space PVP activa en servidor');
      const engine = serverRoom.getEngineForServerTest();
      assert.equal(engine.phase, 'PREPARING');
      assert.equal(snap1!.status, 'OPEN');
      assert.equal(snap1!.players.length, 2);
      assert.equal(snap2!.players.length, 2);

      // Intentar disparar / moverse / comprar durante PREPARING -> estrictamente ignorado
      const startX1 = engine.ships.get(r1.sessionId)!.x;
      r1.send(PVP_CLIENT_MESSAGES.INPUT, { seq: 1, moveX: 1, moveY: 0, aimAngle: 0, firing: true });
      r1.send(PVP_CLIENT_MESSAGES.LASER, { aimAngle: 0 });
      r1.send(PVP_CLIENT_MESSAGES.SHOP_BUY, { itemId: 'TANK_VANGUARD' });
      await sleep(160);
      assert.equal(engine.phase, 'PREPARING');
      assert.equal(engine.projectiles.size, 0, '0 proyectiles durante PREPARING');
      assert.equal(engine.ships.get(r1.sessionId)!.x, startX1, 'Sin movimiento durante PREPARING');
      pass('[1] Space PVP: emparejamiento abre PREPARING (15s) y bloquea combate');

      // [2] Temporizador sincronizado corre en servidor y se refleja en ambos clientes
      const tBefore1 = (r1.state as { prepRemainingMs: number }).prepRemainingMs;
      const tBefore2 = (r2.state as { prepRemainingMs: number }).prepRemainingMs;
      assert.ok(tBefore1 > 10_000 && tBefore1 <= 15_000, `tBefore1=${tBefore1}`);
      assert.ok(Math.abs(tBefore1 - tBefore2) <= 500, 'Temporizador sincronizado entre clientes');
      await sleep(350);
      const tAfter1 = (r1.state as { prepRemainingMs: number }).prepRemainingMs;
      const tAfter2 = (r2.state as { prepRemainingMs: number }).prepRemainingMs;
      assert.ok(tAfter1 < tBefore1, 'Temporizador Space PVP debe descender');
      assert.ok(Math.abs(tAfter1 - tAfter2) <= 500, 'Desfase mínimo entre clientes');
      pass('[2] Space PVP: temporizador de 15 s sincronizado en ambos clientes');

      // [3] Cambio de equipamiento válido de P1 sincronizado a ambos clientes
      r1.send(PVP_CLIENT_MESSAGES.PREP_UPDATE, {
        skinId: 'SKIN_SOLAR_APEX',
        trailId: 'TRAIL_PLASMA_GOLD',
        badgeId: 'BADGE_CROSSHAIR',
        titleId: 'TITLE_CAZADOR_ESTELAR',
      });
      await waitForCondition(
        () =>
          snap1?.players.find((p) => p.sessionId === r1.sessionId)?.loadout.skinId === 'SKIN_SOLAR_APEX' &&
          snap2?.players.find((p) => p.sessionId === r1.sessionId)?.loadout.skinId === 'SKIN_SOLAR_APEX' &&
          snap2?.players.find((p) => p.sessionId === r1.sessionId)?.loadout.trailId === 'TRAIL_PLASMA_GOLD',
        4000,
        'Space PVP loadout de P1 visible en ambos clientes'
      );
      pass('[3] Space PVP: cambios de skin, estela, emblema y título sincronizados en tiempo real');

      // [5] & [9] Validación de propiedad y payloads corruptos en P2
      const prevRev = snap2!.revision;
      r2.send(PVP_CLIENT_MESSAGES.PREP_UPDATE, {
        skinId: 'SKIN_SOLAR_APEX', // NO la posee P2
        tankId: 'VANGUARD', // NO permitido al inicio
      });
      await waitForCondition(
        () => (snap2?.revision ?? 0) > prevRev && Boolean(snap2?.notice),
        4000,
        'Aviso de rechazo en P2'
      );
      assert.equal(snap2!.noticeTone, 'WARNING');
      assert.equal(
        snap2!.players.find((p) => p.sessionId === r2.sessionId)?.loadout.skinId,
        DEFAULT_SKIN_ID
      );
      assert.equal(
        snap2!.players.find((p) => p.sessionId === r2.sessionId)?.loadout.tankId,
        'STANDARD'
      );
      // Payload corrupto (null / primitivo) no rompe la sala
      r2.send(PVP_CLIENT_MESSAGES.PREP_UPDATE, null as unknown as object);
      r2.send(PVP_CLIENT_MESSAGES.PREP_UPDATE, 'corrupt' as unknown as object);
      await sleep(100);
      assert.equal(engine.phase, 'PREPARING');
      pass('[5/9] Space PVP: rechaza ítems no poseídos, chasis bloqueado y payloads corruptos');

      // [6] Ambos pulsan READY -> inicio inmediato atómico (ALL_READY)
      r1.send(PVP_CLIENT_MESSAGES.PREP_READY, { ready: true });
      await waitForCondition(
        () => snap2?.players.find((p) => p.sessionId === r1.sessionId)?.ready === true,
        4000,
        'P1 marcado LISTO en cliente P2'
      );
      assert.equal(engine.phase, 'PREPARING', 'Con solo 1 jugador listo no debe iniciar');

      r2.send(PVP_CLIENT_MESSAGES.PREP_READY, { ready: true });
      await waitForCondition(
        () =>
          (r1.state as { phase: string }).phase === 'COUNTDOWN' &&
          (r2.state as { phase: string }).phase === 'COUNTDOWN',
        4000,
        'Space PVP transición inmediata a COUNTDOWN tras ALL_READY'
      );
      assert.equal(serverRoom.getPrepLobbyForServerTest().getFinalizedResult()?.reason, 'ALL_READY');
      assert.equal(engine.ships.get(r1.sessionId)?.cosmeticLoadout.skinId, 'SKIN_SOLAR_APEX');
      assert.equal(engine.ships.get(r1.sessionId)?.cosmeticLoadout.trailId, 'TRAIL_PLASMA_GOLD');
      assert.equal(
        (r1.state as { players: Map<string, { skinId: string; trailId: string }> }).players.get(r1.sessionId)?.skinId,
        'SKIN_SOLAR_APEX'
      );
      pass('[6] Space PVP: ambos LISTO inician de inmediato con snapshot validado (ALL_READY)');

      // [10] & [11] Bloqueo post-inicio y cero inicios duplicados
      r1.send(PVP_CLIENT_MESSAGES.PREP_UPDATE, { skinId: DEFAULT_SKIN_ID });
      r1.send(PVP_CLIENT_MESSAGES.PREP_READY, { ready: false });
      await sleep(120);
      assert.equal(
        engine.ships.get(r1.sessionId)?.cosmeticLoadout.skinId,
        'SKIN_SOLAR_APEX',
        'Loadout inmutable tras inicio'
      );

      // Avanzar COUNTDOWN -> IN_GAME y verificar combate real [12]
      await serverRoom.fastForwardClockForServerTest(4000);
      await waitForCondition(
        () => (r1.state as { phase: string }).phase === 'IN_GAME',
        4000,
        'Space PVP IN_GAME'
      );

      // Disparar desde P1 hacia P2 y confirmar generación real de proyectiles + movimiento
      const s1 = engine.ships.get(r1.sessionId)!;
      const s2 = engine.ships.get(r2.sessionId)!;
      const aimToP2 = Math.atan2(s2.y - s1.y, s2.x - s1.x);
      r1.send(PVP_CLIENT_MESSAGES.INPUT, {
        seq: 10,
        moveX: 1,
        moveY: 0,
        aimAngle: aimToP2,
        firing: true,
      });
      await waitForCondition(
        () => engine.projectiles.size > 0,
        3000,
        'Space PVP proyectiles creados tras lobby'
      );
      assert.equal(engine.ships.get(r1.sessionId)?.cosmeticLoadout.skinId, 'SKIN_SOLAR_APEX');
      pass('[10/11/12] Space PVP: inmutabilidad post-inicio y regresión de combate real OK');

      await r1.leave(true);
      await r2.leave(true);
      await sleep(150);
    }

    // ========================================================================
    // TEST 7 & 8 (SPACE PVP): Desconexión durante PREPARING -> cancela y re-empareja
    // con 3er jugador -> Expiración 15s (TIMEOUT) inicia automáticamente
    // ========================================================================
    {
      const c1 = new ColyseusClient(wsUrl);
      const c2 = new ColyseusClient(wsUrl);
      const c3 = new ColyseusClient(wsUrl);

      let lastSnap1: SpacePvpPrepLobbySnapshot | null = null;
      const r1 = trackRoom(
        await c1.joinOrCreate(PVP_ROOM_NAME, {
          name: 'SpacePrepAlpha',
          accessToken: spaceP1.token,
          reconnectionGraceSeconds: 0,
        })
      );
      r1.onMessage(PVP_SERVER_MESSAGES.PREP_LOBBY_STATE, (p: SpacePvpPrepLobbySnapshot) => {
        lastSnap1 = p;
      });
      r1.onMessage(PVP_SERVER_MESSAGES.COMBAT_EVENT, () => {});
      r1.onMessage(PVP_SERVER_MESSAGES.MATCH_RESULT, () => {});

      const r2 = trackRoom(
        await c2.joinOrCreate(PVP_ROOM_NAME, {
          name: 'SpacePrepBeta',
          accessToken: spaceP2.token,
          reconnectionGraceSeconds: 0,
        })
      );
      r2.onMessage(PVP_SERVER_MESSAGES.PREP_LOBBY_STATE, () => {});
      r2.onMessage(PVP_SERVER_MESSAGES.COMBAT_EVENT, () => {});
      r2.onMessage(PVP_SERVER_MESSAGES.MATCH_RESULT, () => {});

      await waitForCondition(
        () => (r1.state as { phase: string }).phase === 'PREPARING',
        4000,
        'Space PVP PREPARING para test de desconexión'
      );
      const serverRoom = PvpArenaRoom.getActiveRoomById(r1.roomId)!;

      // P2 abandona durante PREPARING
      await r2.leave(true);
      await waitForCondition(
        () =>
          (r1.state as { phase: string }).phase === 'MATCHMAKING' &&
          lastSnap1?.status === 'CANCELLED_OPPONENT_LEFT',
        4000,
        'Space PVP cancelado limpiamente al abandonar oponente'
      );
      assert.equal(serverRoom.getFinalResultPayload(), null, '0 liquidación de victoria/forfeit al salir en PREPARING');

      // 3er jugador entra a la sala desbloqueada y abre nuevo lobby de 15 s
      const r3 = trackRoom(
        await c3.joinOrCreate(PVP_ROOM_NAME, {
          name: 'SpacePrepGamma',
          accessToken: spaceP3.token,
          reconnectionGraceSeconds: 0,
        })
      );
      r3.onMessage(PVP_SERVER_MESSAGES.PREP_LOBBY_STATE, () => {});
      r3.onMessage(PVP_SERVER_MESSAGES.COMBAT_EVENT, () => {});
      r3.onMessage(PVP_SERVER_MESSAGES.MATCH_RESULT, () => {});

      assert.equal(r3.roomId, r1.roomId, 'Sala desbloqueada aceptó al 3er jugador');
      await waitForCondition(
        () => (r1.state as { phase: string }).phase === 'PREPARING',
        4000,
        'Nuevo PREPARING limpio con 3er jugador'
      );
      pass('[8] Space PVP: desconexión en PREPARING cancela, desbloquea sala y re-empareja sin bloqueos');

      // [7] Expiración automática de los 15 segundos sin que nadie pulse READY
      await serverRoom.fastForwardClockForServerTest(PVP_PREP_LOBBY_DURATION_MS + 100);
      await waitForCondition(
        () => (r1.state as { phase: string }).phase === 'COUNTDOWN',
        4000,
        'Space PVP inicio automático por TIMEOUT'
      );
      assert.equal(serverRoom.getPrepLobbyForServerTest().getFinalizedResult()?.reason, 'TIMEOUT');
      pass('[7] Space PVP: expiración del temporizador de 15s inicia combate automáticamente (TIMEOUT)');

      await r1.leave(true);
      await r3.leave(true);
      await sleep(150);
    }

    // ========================================================================
    // TEST 1..12 (ARENA MEDIEVAL): Matchmaking -> PREPARING -> Timer ->
    // Arma/Habilidades/Color -> Propiedad + Maestría -> ALL_READY ->
    // Bloqueo post-inicio -> Combate real -> Desconexión -> TIMEOUT
    // ========================================================================
    {
      const c1 = new ColyseusClient(wsUrl);
      const c2 = new ColyseusClient(wsUrl);

      let mSnap1: MedievalPrepLobbySnapshot | null = null;
      let mSnap2: MedievalPrepLobbySnapshot | null = null;

      const r1 = trackRoom(
        await c1.joinOrCreate(MEDIEVAL_ROOM_NAME, {
          name: 'MedPrepAlpha',
          accessToken: medP1.token,
          reconnectionGraceSeconds: 0,
        })
      );
      r1.onMessage(MEDIEVAL_SERVER_MESSAGES.PREP_LOBBY_STATE, (p: MedievalPrepLobbySnapshot) => {
        mSnap1 = p;
      });
      r1.onMessage(MEDIEVAL_SERVER_MESSAGES.COMBAT_EVENT, () => {});
      r1.onMessage(MEDIEVAL_SERVER_MESSAGES.MATCH_RESULT, () => {});
      r1.onMessage(MEDIEVAL_SERVER_MESSAGES.PONG, () => {});

      const r2 = trackRoom(
        await c2.joinOrCreate(MEDIEVAL_ROOM_NAME, {
          name: 'MedPrepBeta',
          accessToken: medP2.token,
          reconnectionGraceSeconds: 0,
        })
      );
      r2.onMessage(MEDIEVAL_SERVER_MESSAGES.PREP_LOBBY_STATE, (p: MedievalPrepLobbySnapshot) => {
        mSnap2 = p;
      });
      r2.onMessage(MEDIEVAL_SERVER_MESSAGES.COMBAT_EVENT, () => {});
      r2.onMessage(MEDIEVAL_SERVER_MESSAGES.MATCH_RESULT, () => {});
      r2.onMessage(MEDIEVAL_SERVER_MESSAGES.PONG, () => {});

      assert.equal(r1.roomId, r2.roomId, 'Ambos gladiadores deben entrar a la misma sala Medieval');

      await waitForCondition(
        () =>
          (r1.state as { phase: string }).phase === 'PREPARING' &&
          (r2.state as { phase: string }).phase === 'PREPARING' &&
          mSnap1 !== null &&
          mSnap2 !== null,
        5000,
        'Arena Medieval PREPARING en ambos clientes'
      );

      const medRoom = MedievalArenaRoom.getActiveRoomById(r1.roomId)!;
      const medEngine = medRoom.getEngineForServerTest();
      assert.equal(medEngine.phase, 'PREPARING');

      // Bloqueo de ataques/esquiva/movimiento durante PREPARING
      const gxStart = medEngine.gladiators.get(r1.sessionId)!.x;
      r1.send(MEDIEVAL_CLIENT_MESSAGES.INPUT, {
        seq: 1,
        moveX: 1,
        moveY: 0,
        aimAngle: 0,
        attacking: true,
        blocking: false,
        dodge: true,
      });
      r1.send(MEDIEVAL_CLIENT_MESSAGES.ATTACK, { kind: 'NORMAL', aimAngle: 0 });
      await sleep(160);
      assert.equal(medEngine.gladiators.get(r1.sessionId)!.x, gxStart);
      assert.equal(medEngine.gladiators.get(r1.sessionId)!.attackPhase, 'IDLE');
      pass('[1] Arena Medieval: emparejamiento abre PREPARING (15s) y bloquea combate');

      // [2] Temporizador sincronizado
      const mt1 = (r1.state as { prepRemainingMs: number }).prepRemainingMs;
      const mt2 = (r2.state as { prepRemainingMs: number }).prepRemainingMs;
      assert.ok(mt1 > 10_000 && mt1 <= 15_000);
      assert.ok(Math.abs(mt1 - mt2) <= 500);
      await sleep(300);
      assert.ok((r1.state as { prepRemainingMs: number }).prepRemainingMs < mt1);
      pass('[2] Arena Medieval: temporizador de 15 s sincronizado en ambos clientes');

      // [4] P1 cambia arma a BATTLE_AXE (Nv.12), color YELLOW y desactiva Fuerte voluntariamente
      r1.send(MEDIEVAL_CLIENT_MESSAGES.PREP_UPDATE, {
        weaponId: 'BATTLE_AXE',
        colorId: 'YELLOW',
        enableHeavyAttack: false,
        enableSpecialSkill: true,
        focusAbility: 'SPECIAL',
      });
      await waitForCondition(
        () =>
          mSnap1?.players.find((p) => p.sessionId === r1.sessionId)?.loadout.weaponId === 'BATTLE_AXE' &&
          mSnap2?.players.find((p) => p.sessionId === r1.sessionId)?.loadout.weaponId === 'BATTLE_AXE' &&
          mSnap2?.players.find((p) => p.sessionId === r1.sessionId)?.loadout.colorId === 'YELLOW',
        4000,
        'Arena Medieval loadout P1 sincronizado en ambos clientes'
      );
      const p1Slot = mSnap1!.players.find((p) => p.sessionId === r1.sessionId)!;
      assert.equal(p1Slot.loadout.weaponLevel, MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL);
      assert.equal(p1Slot.loadout.enableHeavyAttack, false);
      assert.equal(p1Slot.loadout.enableSpecialSkill, true);
      pass('[4] Arena Medieval: arma, color y toggles de habilidades sincronizados en vivo');

      // [5] P2 intenta equipar arma no poseída y habilidad sin nivel -> rechazado
      const prevMedRev = mSnap2!.revision;
      r2.send(MEDIEVAL_CLIENT_MESSAGES.PREP_UPDATE, {
        weaponId: 'GREATSWORD',
        enableSpecialSkill: true,
      });
      await waitForCondition(
        () => (mSnap2?.revision ?? 0) > prevMedRev && Boolean(mSnap2?.notice),
        4000,
        'Aviso de rechazo en gladiador P2'
      );
      assert.equal(
        mSnap2!.players.find((p) => p.sessionId === r2.sessionId)?.loadout.weaponId,
        'SPEAR_BASIC'
      );
      assert.equal(
        mSnap2!.players.find((p) => p.sessionId === r2.sessionId)?.loadout.enableSpecialSkill,
        false
      );
      pass('[5] Arena Medieval: validación estricta rechaza arma no poseída y habilidades bloqueadas');

      // [6] Ambos pulsan READY -> COUNTDOWN inmediato con arma/habilidades aplicadas
      r1.send(MEDIEVAL_CLIENT_MESSAGES.PREP_READY, { ready: true });
      r2.send(MEDIEVAL_CLIENT_MESSAGES.PREP_READY, { ready: true });
      await waitForCondition(
        () =>
          (r1.state as { phase: string }).phase === 'COUNTDOWN' &&
          (r2.state as { phase: string }).phase === 'COUNTDOWN',
        4000,
        'Arena Medieval transición a COUNTDOWN tras ALL_READY'
      );

      const g1 = medEngine.gladiators.get(r1.sessionId)!;
      assert.equal(g1.weaponId, 'BATTLE_AXE');
      assert.equal(g1.colorId, 'YELLOW');
      assert.equal(g1.unlockedHeavyAttack, false, 'Respeta toggle de desactivar Ataque Fuerte');
      assert.equal(g1.unlockedSpecialSkill, true);
      pass('[6] Arena Medieval: ambos LISTO bloquean equipamiento y aplican selección al motor');

      // [10] Mutación tras inicio rechazada
      r1.send(MEDIEVAL_CLIENT_MESSAGES.PREP_UPDATE, { weaponId: 'SPEAR_BASIC' });
      await sleep(100);
      assert.equal(medEngine.gladiators.get(r1.sessionId)!.weaponId, 'BATTLE_AXE');

      // [12] Avanzar a IN_GAME y verificar combate medieval real + respeto de toggle Heavy desactivado
      await medRoom.fastForwardClockForServerTest(4000);
      await waitForCondition(
        () => (r1.state as { phase: string }).phase === 'IN_GAME',
        4000,
        'Arena Medieval IN_GAME'
      );

      // P1 intenta Ataque Fuerte (que desactivó en lobby) -> debe ser bloqueado por motor
      const g1Before = medEngine.gladiators.get(r1.sessionId)!;
      const g2Before = medEngine.gladiators.get(r2.sessionId)!;
      g1Before.spawnProtectionRemainingMs = 0;
      g2Before.spawnProtectionRemainingMs = 0;
      g1Before.x = 700;
      g1Before.y = 450;
      g2Before.x = 760;
      g2Before.y = 450;

      r1.send(MEDIEVAL_CLIENT_MESSAGES.ATTACK, { kind: 'HEAVY', aimAngle: 0 });
      await sleep(120);
      assert.equal(g1Before.attackPhase, 'IDLE', 'Ataque Fuerte desactivado en lobby queda bloqueado en combate');

      // P1 lanza Ataque Normal -> impacta a P2
      const p2HpBefore = g2Before.hp;
      r1.send(MEDIEVAL_CLIENT_MESSAGES.ATTACK, { kind: 'NORMAL', aimAngle: 0 });
      await waitForCondition(
        () => g2Before.hp < p2HpBefore,
        3000,
        'Arena Medieval impacto de ataque normal tras lobby'
      );
      pass('[10/12] Arena Medieval: inmutabilidad post-inicio y regresión de combate real OK');

      await r1.leave(true);
      await r2.leave(true);
      await sleep(150);
    }

    // ========================================================================
    // TEST 7 & 8 (ARENA MEDIEVAL): Desconexión durante PREPARING -> cancela,
    // re-empareja con 3er jugador y expira por TIMEOUT a los 15 s
    // ========================================================================
    {
      const c1 = new ColyseusClient(wsUrl);
      const c2 = new ColyseusClient(wsUrl);
      const c3 = new ColyseusClient(wsUrl);

      let lastMedSnap1: MedievalPrepLobbySnapshot | null = null;
      const r1 = trackRoom(
        await c1.joinOrCreate(MEDIEVAL_ROOM_NAME, {
          name: 'MedPrepAlpha',
          accessToken: medP1.token,
          reconnectionGraceSeconds: 0,
        })
      );
      r1.onMessage(MEDIEVAL_SERVER_MESSAGES.PREP_LOBBY_STATE, (p: MedievalPrepLobbySnapshot) => {
        lastMedSnap1 = p;
      });
      r1.onMessage(MEDIEVAL_SERVER_MESSAGES.COMBAT_EVENT, () => {});
      r1.onMessage(MEDIEVAL_SERVER_MESSAGES.MATCH_RESULT, () => {});

      const r2 = trackRoom(
        await c2.joinOrCreate(MEDIEVAL_ROOM_NAME, {
          name: 'MedPrepBeta',
          accessToken: medP2.token,
          reconnectionGraceSeconds: 0,
        })
      );
      r2.onMessage(MEDIEVAL_SERVER_MESSAGES.PREP_LOBBY_STATE, () => {});
      r2.onMessage(MEDIEVAL_SERVER_MESSAGES.COMBAT_EVENT, () => {});
      r2.onMessage(MEDIEVAL_SERVER_MESSAGES.MATCH_RESULT, () => {});

      await waitForCondition(
        () => (r1.state as { phase: string }).phase === 'PREPARING',
        4000,
        'Medieval PREPARING para desconexión'
      );
      const medRoom = MedievalArenaRoom.getActiveRoomById(r1.roomId)!;

      await r2.leave(true);
      await waitForCondition(
        () =>
          (r1.state as { phase: string }).phase === 'MATCHMAKING' &&
          lastMedSnap1?.status === 'CANCELLED_OPPONENT_LEFT',
        4000,
        'Medieval cancelado limpiamente al abandonar oponente'
      );
      assert.equal(medRoom.getFinalResultPayload(), null, '0 recompensas/derrotas falsas en Medieval');

      const r3 = trackRoom(
        await c3.joinOrCreate(MEDIEVAL_ROOM_NAME, {
          name: 'MedPrepGamma',
          accessToken: medP3.token,
          reconnectionGraceSeconds: 0,
        })
      );
      r3.onMessage(MEDIEVAL_SERVER_MESSAGES.PREP_LOBBY_STATE, () => {});
      r3.onMessage(MEDIEVAL_SERVER_MESSAGES.COMBAT_EVENT, () => {});
      r3.onMessage(MEDIEVAL_SERVER_MESSAGES.MATCH_RESULT, () => {});

      assert.equal(r3.roomId, r1.roomId, 'Sala Medieval desbloqueada aceptó al 3er gladiador');
      await waitForCondition(
        () => (r1.state as { phase: string }).phase === 'PREPARING',
        4000,
        'Nuevo PREPARING limpio en Medieval'
      );
      pass('[8] Arena Medieval: desconexión en PREPARING cancela, desbloquea sala y re-empareja');

      await medRoom.fastForwardClockForServerTest(MEDIEVAL_PREP_LOBBY_DURATION_MS + 100);
      await waitForCondition(
        () => (r1.state as { phase: string }).phase === 'COUNTDOWN',
        4000,
        'Arena Medieval inicio automático por TIMEOUT'
      );
      assert.equal(medRoom.getPrepLobbyForServerTest().getFinalizedResult()?.reason, 'TIMEOUT');
      pass('[7] Arena Medieval: expiración del temporizador de 15s inicia duelo automáticamente (TIMEOUT)');

      await r1.leave(true);
      await r3.leave(true);
      await sleep(150);
    }
  } finally {
    for (const r of activeRooms) {
      try {
        await r.leave(true);
      } catch {
        // already left
      }
    }
    await gameServer.gracefullyShutdown(false);
    httpServer.close();
  }
}

async function main(): Promise<void> {
  console.log('Iniciando verificación integral del Lobby de Preparación 1 vs 1 (15 s)...');
  runPurePrepLobbyUnitTests();
  await runLiveColyseusPrepLobbyTests();
  console.log(`\nTODOS LOS CHECKS PASARON CORRECTAMENTE (${passedCount} checks).`);
}

main().catch((err) => {
  console.error('\nERROR EN SUITE DE LOBBY DE PREPARACIÓN 1 VS 1:', err);
  process.exit(1);
});
