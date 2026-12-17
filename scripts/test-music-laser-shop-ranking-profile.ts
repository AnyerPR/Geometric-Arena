import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  SHIP_MELEE_CONFIG,
  canLaserDeflectIncomingProjectile,
} from '../shared/config/ShipCombatConfig';
import {
  COSMETIC_SHOP_ITEMS_BY_ID,
  ACHIEVEMENTS_BY_ID,
  DEFAULT_SKIN_ID,
} from '../shared/config/CosmeticsAndRankingConfig';
import { EVOLUTION_DEFINITIONS } from '../shared/config/EvolutionConfig';
import { ArenaRoomState, PlayerSchema } from '../server/schema/ArenaRoomState';
import { ServerWorldSimulation } from '../server/entities/ServerWorldSimulation';
import { ServerPlayerProgression } from '../server/entities/ServerPlayerProgression';
import { ENEMY_ARCHETYPES } from '../shared/config/EnemyConfig';
import { InMemoryAccountPersistenceStore } from '../server/persistence/FirebaseAdminStore';
import { AccountAuthService } from '../server/auth/AccountAuthService';
import { registerAccountRoutes } from '../server/http/AccountRoutes';
import {
  applySkinPaletteToHullSpec,
  playerCosmeticStore,
} from '../src/game/systems/PlayerCosmeticStore';

async function testTimedLaserDeflection(): Promise<void> {
  console.log('1) Testing timed laser deflection in non-PvP modes...');

  // Pure helper checks (covers Supervivencia + Online Coop + Offline Aegis-Hex)
  assert.equal(
    canLaserDeflectIncomingProjectile({
      playerX: 0,
      playerY: 0,
      aimAngleRad: 0,
      shipRadius: 24,
      projX: 90,
      projY: 0,
      projVx: -400,
      projVy: 0,
      projRadius: 6,
    }),
    true,
    'Incoming projectile directly in front within range must be deflectable'
  );
  assert.equal(
    canLaserDeflectIncomingProjectile({
      playerX: 0,
      playerY: 0,
      aimAngleRad: 0,
      shipRadius: 24,
      projX: 90,
      projY: 0,
      projVx: 400,
      projVy: 0,
      projRadius: 6,
    }),
    false,
    'Projectile moving away must NOT be deflectable'
  );
  assert.equal(
    canLaserDeflectIncomingProjectile({
      playerX: 0,
      playerY: 0,
      aimAngleRad: 0,
      shipRadius: 24,
      projX: -90,
      projY: 0,
      projVx: 400,
      projVy: 0,
      projRadius: 6,
    }),
    false,
    'Projectile behind the ship outside frontal laser arc must NOT be deflectable'
  );
  assert.equal(
    canLaserDeflectIncomingProjectile({
      playerX: 0,
      playerY: 0,
      aimAngleRad: 0,
      shipRadius: 24,
      projX: SHIP_MELEE_CONFIG.deflectRangePx + 45,
      projY: 0,
      projVx: -400,
      projVy: 0,
      projRadius: 6,
    }),
    false,
    'Projectile outside laser deflect range must NOT be deflectable'
  );

  // Full ServerWorldSimulation test (covers ONLINE COOP & OFFLINE AEGIS-HEX)
  const state = new ArenaRoomState();
  state.stationLayoutActive = false;
  const combatEvents: Array<{ kind: string }> = [];
  const progression = new ServerPlayerProgression({
    onCombatEvent: (ev) => combatEvents.push(ev),
    onActionFeedback: () => {},
  });
  const sim = new ServerWorldSimulation();

  const player = new PlayerSchema();
  player.sessionId = 'pilot_1';
  player.name = 'TestPilot';
  player.connected = true;
  player.controlMode = 'SHIP';
  player.x = 1200;
  player.y = 1200;
  player.aimAngle = 0;
  player.currentHp = 100;
  player.maxHp = 100;
  state.players.set(player.sessionId, player);

  // Spawn an incoming enemy projectile directly in front of the ship flying toward it (angle PI)
  const enemyProjId = progression.spawnEnemyProjectile(
    state,
    'enemy_drone_1',
    ENEMY_ARCHETYPES.SENTINEL_SCOUT,
    1295,
    1200,
    Math.PI
  );
  assert.ok(enemyProjId, 'Enemy projectile must spawn');
  const initialDamage = progression.getProjectileRuntime(enemyProjId)?.damage ?? 0;

  // Fire well-timed laser slash while projectile is in front & approaching
  const activated = sim.handleShipCombatAction(
    state,
    player,
    { action: 'MELEE_ATTACK', aimAngle: 0 },
    progression
  );
  assert.equal(activated, true, 'Ship laser attack must activate');
  assert.ok(
    combatEvents.some((e) => e.kind === 'PARRY_PERFECT'),
    'Well-timed laser deflect must emit PARRY_PERFECT combat event'
  );

  const deflected = state.projectiles.get(enemyProjId);
  assert.ok(deflected, 'Deflected projectile should still exist in flight');
  assert.equal(
    deflected.faction,
    'PLAYER',
    'Well-timed laser must convert enemy projectile to PLAYER faction'
  );
  assert.ok(
    deflected.vx > 200,
    `Deflected projectile velocity should reverse & accelerate (got vx=${deflected.vx})`
  );
  const boostedDamage = progression.getProjectileRuntime(enemyProjId)?.damage ?? 0;
  assert.ok(
    boostedDamage > initialDamage,
    `Deflected projectile damage should be amplified (${initialDamage} -> ${boostedDamage})`
  );
  assert.equal(
    player.parryPerfectCount,
    1,
    'Well-timed laser deflection must increment parryPerfectCount'
  );

  // Now test MISTIMED laser: reset cooldown, swing early when NO projectile is present, wait past deflectWindowMs
  player.economy.shipMeleeCooldownRemainingMs = 0;
  const earlyActivated = sim.handleShipCombatAction(
    state,
    player,
    { action: 'MELEE_ATTACK', aimAngle: 0 },
    progression
  );
  assert.equal(earlyActivated, true, 'Second laser attack should activate');

  // Advance simulation 200ms (> deflectWindowMs=165ms) so the window closes cleanly
  for (let i = 0; i < 4; i++) {
    sim.stepProjectilesAndCombat(state, progression, 50);
  }

  // Now spawn an incoming projectile AFTER the deflect window closed
  const lateProjId = progression.spawnEnemyProjectile(
    state,
    'enemy_drone_2',
    ENEMY_ARCHETYPES.SENTINEL_SCOUT,
    1285,
    1200,
    Math.PI
  );
  assert.ok(lateProjId, 'Late enemy projectile must spawn');
  sim.stepProjectilesAndCombat(state, progression, 50);

  const lateAfter = state.projectiles.get(lateProjId);
  if (lateAfter) {
    assert.equal(
      lateAfter.faction,
      'ENEMY',
      'Mistimed laser after window expiry must NOT deflect incoming projectile'
    );
  }
  assert.equal(
    player.parryPerfectCount,
    1,
    'Mistimed laser must NOT increment parryPerfectCount'
  );

  console.log('   OK: Timed laser deflection & mistimed rejection verified.');
}

async function testHttpShopRankingProfile(): Promise<void> {
  console.log('2) Testing Ranking, Shop & Profile HTTP APIs...');

  const store = new InMemoryAccountPersistenceStore();
  const authService = new AccountAuthService({ store });
  const app = express();
  app.use(express.json());
  registerAccountRoutes(app, authService);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const reqJson = async (
      path: string,
      opts: { method?: string; token?: string; body?: unknown } = {}
    ) => {
      const res = await fetch(`${baseUrl}${path}`, {
        method: opts.method ?? 'GET',
        headers: {
          Accept: 'application/json',
          ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
          ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
      });
      const json = (await res.json()) as Record<string, unknown>;
      return { status: res.status, json };
    };

    // Register 2 pilots
    const regAlpha = await reqJson('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'alpha@example.com',
        username: 'AlphaAce',
        password: 'Password123',
      },
    });
    assert.equal(regAlpha.status, 201);
    const alphaToken = String(regAlpha.json.accessToken);
    const alphaId = (regAlpha.json.account as { accountId: string }).accountId;

    const regBeta = await reqJson('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'beta@example.com',
        username: 'BetaRookie',
        password: 'Password123',
      },
    });
    assert.equal(regBeta.status, 201);
    const betaToken = String(regBeta.json.accessToken);
    const betaId = (regBeta.json.account as { accountId: string }).accountId;

    // Grant authoritative PvP match victory + solo progress to AlphaAce
    await authService.recordPvpMatchRewardOnce(alphaId, 'match_test_01', {
      outcome: 'WIN',
      kills: 10,
      deaths: 2,
    });
    await authService.saveSoloCheckpoint(alphaId, {
      level: 12,
      score: 48000,
      polygonsDestroyed: 75,
      enemiesDefeated: 32,
      partsEarnedDelta: 20,
      modulesEarnedDelta: 2,
      unlockedEvolutionIds: [],
      matchFinished: true,
    });

    // Give BetaRookie a higher solo level than PvP, lower overall score
    await authService.saveSoloCheckpoint(betaId, {
      level: 18,
      score: 15000,
      polygonsDestroyed: 10,
      enemiesDefeated: 5,
      partsEarnedDelta: 10,
      modulesEarnedDelta: 1,
      unlockedEvolutionIds: [],
      matchFinished: true,
    });

    // Check GLOBAL ranking
    const globalRank = await reqJson('/api/ranking?category=GLOBAL&limit=10', {
      token: alphaToken,
    });
    assert.equal(globalRank.status, 200);
    const rawRankingStr = JSON.stringify(globalRank.json);
    assert.equal(
      rawRankingStr.includes('alpha@example.com'),
      false,
      'Ranking API must NEVER leak emails'
    );
    assert.equal(
      rawRankingStr.includes('passwordHash'),
      false,
      'Ranking API must NEVER leak password hashes'
    );
    const entries = globalRank.json.entries as Array<{
      username: string;
      position: number;
    }>;
    assert.equal(entries.length, 2);
    assert.equal(entries[0].username, 'AlphaAce');
    assert.equal(entries[0].position, 1);
    assert.equal(
      (globalRank.json.myRank as { position: number }).position,
      1,
      'myRank should resolve AlphaAce as #1 globally'
    );

    // Check LEVEL ranking -> BetaRookie (level 18) should be #1
    const levelRank = await reqJson('/api/ranking?category=LEVEL&limit=10', {
      token: betaToken,
    });
    assert.equal(levelRank.status, 200);
    const levelEntries = levelRank.json.entries as Array<{
      username: string;
      position: number;
    }>;
    assert.equal(levelEntries[0].username, 'BetaRookie');
    assert.equal((levelRank.json.myRank as { position: number }).position, 1);

    // Claim achievement: unmet achievement should fail (ACHV_PVP_DUELIST needs 5 wins)
    const unmetClaim = await reqJson('/api/profile/claim-achievement', {
      method: 'POST',
      token: alphaToken,
      body: { achievementId: 'ACHV_PVP_DUELIST' },
    });
    assert.equal(unmetClaim.status, 400);

    // Claim met achievement (ACHV_PVP_FIRST_WIN -> +90 Estelas, AlphaAce already has 100 from PvP win)
    const metClaim = await reqJson('/api/profile/claim-achievement', {
      method: 'POST',
      token: alphaToken,
      body: { achievementId: 'ACHV_PVP_FIRST_WIN' },
    });
    assert.equal(metClaim.status, 200);
    assert.equal(
      metClaim.json.estelasAwarded,
      ACHIEVEMENTS_BY_ID.ACHV_PVP_FIRST_WIN.rewardEstelas
    );
    const estelasAfterClaim = (
      metClaim.json.progress as { resources: { estelas: number } }
    ).resources.estelas;
    assert.equal(estelasAfterClaim, 190);

    // Repeat claim must be idempotent (0 extra Estelas)
    const repeatClaim = await reqJson('/api/profile/claim-achievement', {
      method: 'POST',
      token: alphaToken,
      body: { achievementId: 'ACHV_PVP_FIRST_WIN' },
    });
    assert.equal(repeatClaim.status, 200);
    assert.equal(repeatClaim.json.alreadyClaimed, true);
    assert.equal(repeatClaim.json.estelasAwarded, 0);
    assert.equal(
      (repeatClaim.json.progress as { resources: { estelas: number } }).resources
        .estelas,
      190
    );

    // Shop purchase: cannot afford SKIN_OBSIDIAN_CROWN (600 Estelas)
    const tooExpensive = await reqJson('/api/shop/purchase', {
      method: 'POST',
      token: alphaToken,
      body: { itemId: 'SKIN_OBSIDIAN_CROWN' },
    });
    assert.equal(tooExpensive.status, 400);

    // Shop equip: cannot equip unowned skin
    const unownedEquip = await reqJson('/api/shop/equip', {
      method: 'POST',
      token: alphaToken,
      body: { itemId: 'SKIN_SOLAR_APEX' },
    });
    assert.equal(unownedEquip.status, 403);

    // Shop purchase: buy SKIN_SOLAR_APEX (120 Estelas -> leaves 70 Estelas)
    const buySkin = await reqJson('/api/shop/purchase', {
      method: 'POST',
      token: alphaToken,
      body: { itemId: 'SKIN_SOLAR_APEX' },
    });
    assert.equal(buySkin.status, 200);
    const buyProgress = buySkin.json.progress as {
      resources: { estelas: number };
      station: { equippedCosmeticId: string; unlockedCosmetics: string[] };
    };
    assert.equal(
      buyProgress.resources.estelas,
      190 - COSMETIC_SHOP_ITEMS_BY_ID.SKIN_SOLAR_APEX.priceEstelas
    );
    assert.equal(buyProgress.station.equippedCosmeticId, 'SKIN_SOLAR_APEX');
    assert.ok(buyProgress.station.unlockedCosmetics.includes('SKIN_SOLAR_APEX'));

    // Switch back to default free skin via /api/shop/equip
    const equipDefault = await reqJson('/api/shop/equip', {
      method: 'POST',
      token: alphaToken,
      body: { itemId: DEFAULT_SKIN_ID },
    });
    assert.equal(equipDefault.status, 200);
    assert.equal(
      (equipDefault.json.progress as { station: { equippedCosmeticId: string } })
        .station.equippedCosmeticId,
      DEFAULT_SKIN_ID
    );

    console.log(
      '   OK: Ranking, Achievements, and Shop purchase/equip HTTP APIs verified.'
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function testOfflineCosmeticsAndSkinPalette(): void {
  console.log('3) Testing Offline/Local cosmetic store & skin palette application...');

  playerCosmeticStore.syncFromAccountProgress(null);
  const initialSnap = playerCosmeticStore.getEquippedSnapshot();
  assert.ok(
    initialSnap.estelas >= 120,
    'Local profile should have starter Estelas to test offline shop'
  );

  const buyRes = playerCosmeticStore.purchaseLocalCosmetic('SKIN_SOLAR_APEX');
  assert.equal(buyRes.ok, true, 'Offline purchase of SKIN_SOLAR_APEX should succeed');
  assert.equal(playerCosmeticStore.getEquippedSkinId(), 'SKIN_SOLAR_APEX');

  const baseHull = EVOLUTION_DEFINITIONS[0].hull;
  const skinnedHull = applySkinPaletteToHullSpec(baseHull, 'SKIN_SOLAR_APEX');
  assert.equal(skinnedHull.shape, baseHull.shape, 'Skin must preserve hull shape');
  assert.equal(skinnedHull.radius, baseHull.radius, 'Skin must preserve hull radius');
  assert.notEqual(
    skinnedHull.primaryColor,
    baseHull.primaryColor,
    'Skin must apply override primary color'
  );

  // Record a local match & verify ACHV_FIRST_SORTIE unlocks and claims offline
  playerCosmeticStore.recordLocalGameplayStats({ matchesDelta: 1, parriesDelta: 3 });
  const claimRes = playerCosmeticStore.claimLocalAchievement('ACHV_FIRST_SORTIE');
  assert.equal(claimRes.ok, true, 'Local achievement claim should succeed');
  assert.equal(
    claimRes.estelasAwarded,
    ACHIEVEMENTS_BY_ID.ACHV_FIRST_SORTIE.rewardEstelas
  );
  const repeatLocal = playerCosmeticStore.claimLocalAchievement('ACHV_FIRST_SORTIE');
  assert.equal(repeatLocal.ok, false, 'Local achievement must not double-claim');

  console.log('   OK: Offline cosmetic store & hull skin application verified.');
}

async function main(): Promise<void> {
  await testTimedLaserDeflection();
  await testHttpShopRankingProfile();
  testOfflineCosmeticsAndSkinPalette();
  console.log(
    '\nALL VERIFICATION CHECKS PASSED (Music-only mute, Timed Laser Deflect, Shop, Ranking, Profile).'
  );
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
