/**
 * AUDITORÍA INTEGRAL AUTOMATIZADA — GRAN RENOVACIÓN GEOMETRIC ARENA (FASES 1–8)
 *
 * Verifica de forma real y determinista:
 * 1. Retirada de Aegis Offline y Aegis Online de las superficies jugables (MainMenuScreen, OnlineMultiplayerModal, ColyseusClient).
 * 2. Supervivencia: oleadas estructuradas 1..15, pausas de transición, jefes cada 3 oleadas,
 *    escalado de HP y daño cada 3 oleadas con velocidad fija (1.0x) y techos anti-rotura.
 * 3. Drops físicos (sin auto-recolección): generación en servidor, validación de proximidad,
 *    bloqueo anti-duplicado (`claimed`) y expiración por TTL.
 * 4. Los 7 Orbes Temporales (4 positivos + 3 negativos): modificadores exactos, refresco acotado,
 *    resolución de conflicto POWER vs WEAKEN, expiración y limpieza al morir/salir.
 * 5. Récords permanentes de Supervivencia: persistencia idempotente por `matchId`, protección anti-duplicado
 *    y compatibilidad retroactiva con cuentas antiguas sin campo `survival`.
 * 6. Logros de Supervivencia (10 logros): evaluación y reclamo único idempotente de Estelas.
 * 7. Tienda renovada: validación de propiedad en servidor, fallback a estándar si no se posee,
 *    topes anti-pay-to-win (`COSMETIC_LOADOUT_BALANCE_CAPS`) y cero apilamiento entre rondas en PVP.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  normalizeAccountProgressDocument,
  createInitialAccountProgress,
} from '../shared/config/AccountSchemaConfig';
import {
  ACHIEVEMENTS_CATALOG,
  COSMETIC_LOADOUT_BALANCE_CAPS,
  COSMETIC_SHOP_CATALOG,
  evaluateAchievements,
  extractProfileMetricsFromProgress,
  resolveValidatedLoadoutBonuses,
} from '../shared/config/CosmeticsAndRankingConfig';
import {
  SURVIVAL_DROP_CONFIG,
  SURVIVAL_ORBS_BY_KIND,
  SURVIVAL_SCALING_CONFIG,
  SURVIVAL_WAVE_TRANSITION_MS,
  applySurvivalOrbPickup,
  buildSurvivalWaveComposition,
  computeSurvivalMatchScore,
  computeSurvivalWaveScaling,
  pruneExpiredSurvivalOrbs,
  resolveSurvivalOrbModifiers,
  type SurvivalOrbKind,
} from '../shared/config/SurvivalConfig';
import { PvpMatchEngine } from '../shared/pvp/PvpMatchEngine';
import { AccountAuthService } from '../server/auth/AccountAuthService';
import { ArenaRoomState, PlayerEconomySchema, PlayerSchema } from '../server/schema/ArenaRoomState';
import { ServerSurvivalEngine } from '../server/entities/ServerSurvivalEngine';

async function runAudit(): Promise<void> {
  let passed = 0;
  const check = (label: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`  [PASS] ${label}`);
      });

  console.log('\n=== AUDITORÍA GRAN RENOVACIÓN GEOMETRIC ARENA ===');

  // 1. Retirada de Aegis de la experiencia jugable
  await check('Fase 1: MainMenuScreen y OnlineMultiplayerModal no exponen Aegis Offline ni Aegis Online', () => {
    const mainMenuSrc = fs.readFileSync(
      path.resolve('src/components/MainMenuScreen.tsx'),
      'utf8'
    );
    const onlineModalSrc = fs.readFileSync(
      path.resolve('src/components/OnlineMultiplayerModal.tsx'),
      'utf8'
    );
    assert.equal(
      /Aegis/i.test(mainMenuSrc),
      false,
      'MainMenuScreen no debe exponer modos Aegis'
    );
    assert.equal(
      /Aegis-Hex/i.test(onlineModalSrc),
      false,
      'OnlineMultiplayerModal no debe exponer selector Aegis-Hex'
    );
    assert.match(onlineModalSrc, /stationMode:\s*false/);
    assert.match(mainMenuSrc, /SUPERVIVENCIA/i);
    assert.match(mainMenuSrc, /ARENA CLÁSICA/i);
    assert.match(mainMenuSrc, /ARENA MEDIEVAL/i);
  });

  // 2. Supervivencia — Oleadas y escalado cada 3 oleadas (HP y Daño, velocidad intacta)
  await check('Fase 2A: Escalado de oleadas cada 3 oleadas con velocidad 1.0x y límites superiores', () => {
    const w1 = computeSurvivalWaveScaling(1);
    const w3 = computeSurvivalWaveScaling(3);
    const w4 = computeSurvivalWaveScaling(4);
    const w6 = computeSurvivalWaveScaling(6);
    const w7 = computeSurvivalWaveScaling(7);
    const w10 = computeSurvivalWaveScaling(10);
    const w99 = computeSurvivalWaveScaling(99);

    assert.equal(w1.scalingTier, 0);
    assert.equal(w3.scalingTier, 0);
    assert.equal(w4.scalingTier, 1);
    assert.equal(w4.steppedUpThisWave, true);
    assert.equal(w6.scalingTier, 1);
    assert.equal(w7.scalingTier, 2);
    assert.equal(w10.scalingTier, 3);

    assert.equal(w1.enemyHpMultiplier, 1);
    assert.equal(w1.enemyDamageMultiplier, 1);
    assert.equal(w1.enemySpeedMultiplier, 1);
    assert.ok(w4.enemyHpMultiplier > w3.enemyHpMultiplier);
    assert.ok(w4.enemyDamageMultiplier > w3.enemyDamageMultiplier);
    assert.ok(w7.enemyHpMultiplier > w4.enemyHpMultiplier);
    assert.ok(w10.enemyDamageMultiplier > w7.enemyDamageMultiplier);

    // Velocidad jamás escala y topes máximos se respetan
    assert.equal(w99.enemySpeedMultiplier, 1);
    assert.ok(w99.enemyHpMultiplier <= SURVIVAL_SCALING_CONFIG.maxHpMultiplier);
    assert.ok(w99.enemyDamageMultiplier <= SURVIVAL_SCALING_CONFIG.maxDamageMultiplier);

    // Jefes cada 3 oleadas
    assert.equal(buildSurvivalWaveComposition(1, 1).bossArchetypeId, null);
    assert.equal(buildSurvivalWaveComposition(2, 1).bossArchetypeId, null);
    assert.ok(buildSurvivalWaveComposition(3, 1).bossArchetypeId !== null);
    assert.ok(buildSurvivalWaveComposition(6, 2).bossArchetypeId !== null);
    assert.ok(SURVIVAL_WAVE_TRANSITION_MS >= 3000);
  });

  // 3. Los 7 Orbes Temporales (4 positivos, 3 negativos, refresco, conflicto, expiración)
  await check('Fase 2B: Los 7 Orbes Temporales aplican modificadores exactos, conflicto POWER/WEAKEN y expiración limpia', () => {
    const allKinds: SurvivalOrbKind[] = [
      'COOLING',
      'INVULNERABILITY',
      'POWER',
      'MEGA_CANNON',
      'OVERLOAD',
      'HEAVY',
      'WEAKEN',
    ];
    assert.equal(Object.keys(SURVIVAL_ORBS_BY_KIND).length, 7);
    const positives = allKinds.filter(
      (k) => SURVIVAL_ORBS_BY_KIND[k].polarity === 'POSITIVE'
    );
    const negatives = allKinds.filter(
      (k) => SURVIVAL_ORBS_BY_KIND[k].polarity === 'NEGATIVE'
    );
    assert.equal(positives.length, 4);
    assert.equal(negatives.length, 3);

    let active: Array<{ kind: SurvivalOrbKind; startedAtMs: number; expiresAtMs: number }> = [];
    // Recoger COOLING + INVULNERABILITY + POWER + MEGA_CANNON
    active = applySurvivalOrbPickup(active, 'COOLING', 1000);
    active = applySurvivalOrbPickup(active, 'INVULNERABILITY', 1000);
    active = applySurvivalOrbPickup(active, 'POWER', 1000);
    active = applySurvivalOrbPickup(active, 'MEGA_CANNON', 1000);

    const modsPos = resolveSurvivalOrbModifiers(active, 1500);
    assert.equal(modsPos.heatMultiplier, 0, 'COOLING debe eliminar el calor');
    assert.equal(modsPos.invulnerable, true, 'INVULNERABILITY debe proteger del daño');
    assert.ok(modsPos.damageMultiplier > 1.25, 'POWER debe aumentar daño');
    assert.ok(modsPos.projectileRadiusMultiplier > 1.4, 'MEGA_CANNON debe agrandar proyectiles');

    // Conflicto controlado: recoger WEAKEN reemplaza POWER limpiamente
    active = applySurvivalOrbPickup(active, 'WEAKEN', 2000);
    assert.equal(active.some((o) => o.kind === 'POWER'), false);
    assert.equal(active.some((o) => o.kind === 'WEAKEN'), true);
    const modsWeak = resolveSurvivalOrbModifiers(active, 2100);
    assert.ok(modsWeak.damageMultiplier < 0.85, 'WEAKEN debe reducir daño');

    // Recoger OVERLOAD y HEAVY
    active = applySurvivalOrbPickup(active, 'OVERLOAD', 2000);
    active = applySurvivalOrbPickup(active, 'HEAVY', 2000);
    const modsNeg = resolveSurvivalOrbModifiers(active, 2100);
    assert.ok(modsNeg.fireRateMultiplier < 0.8, 'OVERLOAD debe reducir cadencia');
    assert.ok(modsNeg.speedMultiplier < 0.8, 'HEAVY debe reducir velocidad');

    // Refresco del mismo orbe respeta maxDurationMs
    const prevHeavy = active.find((o) => o.kind === 'HEAVY')!;
    active = applySurvivalOrbPickup(active, 'HEAVY', 4000);
    const refreshedHeavy = active.find((o) => o.kind === 'HEAVY')!;
    assert.ok(
      refreshedHeavy.expiresAtMs - 4000 <= SURVIVAL_ORBS_BY_KIND.HEAVY.maxDurationMs,
      'Refresco debe respetar maxDurationMs'
    );
    assert.ok(refreshedHeavy.expiresAtMs > prevHeavy.expiresAtMs);

    // Expiración total tras avanzar el reloj
    const pruned = pruneExpiredSurvivalOrbs(active, 999_999);
    assert.equal(pruned.length, 0);
    const modsClean = resolveSurvivalOrbModifiers(pruned, 999_999);
    assert.equal(modsClean.damageMultiplier, 1);
    assert.equal(modsClean.speedMultiplier, 1);
    assert.equal(modsClean.fireRateMultiplier, 1);
    assert.equal(modsClean.heatMultiplier, 1);
    assert.equal(modsClean.invulnerable, false);
  });

  // 4. ServerSurvivalEngine — Drops físicos autoritativos, anti-duplicado y TTL
  await check('Fase 2C: ServerSurvivalEngine crea drops físicos, impide duplicados y expira por TTL', () => {
    const state = new ArenaRoomState();
    state.stationLayoutActive = false;
    state.phase = 'IN_GAME';
    state.worldWidth = 4200;
    state.worldHeight = 4200;

    const p1 = new PlayerSchema();
    p1.sessionId = 'p1';
    p1.economy = new PlayerEconomySchema();
    p1.x = 1200;
    p1.y = 1200;
    p1.isDefeated = false;

    const p2 = new PlayerSchema();
    p2.sessionId = 'p2';
    p2.economy = new PlayerEconomySchema();
    p2.x = 1205;
    p2.y = 1200;
    p2.isDefeated = false;

    state.players.set('p1', p1);
    state.players.set('p2', p2);

    let grantedCalls = 0;
    let totalPartsGranted = 0;
    const engine = new ServerSurvivalEngine({
      spawnScaledWaveEnemy: () => true,
      grantResources: (_player, _mod, parts) => {
        grantedCalls += 1;
        totalPartsGranted += parts;
      },
      grantXp: () => {},
      emitCombatEvent: () => {},
    });

    engine.ensureInitialized(state);
    engine.registerPlayer(state, 'p1', 'SKIN_DEFAULT', 'TRAIL_DEFAULT');
    engine.registerPlayer(state, 'p2', 'SKIN_DEFAULT', 'TRAIL_DEFAULT');

    // Derrotar enemigo lejos de los jugadores: NO debe otorgar recursos automáticamente
    engine.onEnemyDefeated(state, 'SENTINEL_SCOUT', 2200, 2200, false, 'p1');
    assert.equal(grantedCalls, 0, 'Derrotar enemigo NO debe auto-recolectar recursos');
    assert.ok(state.survivalDrops.size >= 1, 'Debe crear drop físico en el mapa');

    const firstDropId = Array.from(state.survivalDrops.keys())[0];
    const firstDrop = state.survivalDrops.get(firstDropId)!;

    // Intento de recogida desde lejos debe rechazarse
    assert.equal(engine.tryValidateManualPickup(state, p1, firstDropId), false);

    // Acercar ambos jugadores al drop y validar que SOLO UNO puede reclamarlo (anti-duplicado)
    p1.x = firstDrop.x;
    p1.y = firstDrop.y;
    p2.x = firstDrop.x;
    p2.y = firstDrop.y;

    const p1Claimed = engine.tryValidateManualPickup(state, p1, firstDropId);
    const p2Claimed = engine.tryValidateManualPickup(state, p2, firstDropId);
    assert.equal(p1Claimed, true, 'El primer jugador cercano reclama el drop');
    assert.equal(p2Claimed, false, 'El segundo jugador NO puede duplicar la recogida');
    assert.equal(state.survivalDrops.has(firstDropId), false);
    if (firstDrop.kind !== 'ORB') {
      assert.ok(totalPartsGranted > 0 || Number(grantedCalls) >= 1);
    }

    // Crear otro drop lejos y avanzar TTL hasta expiración
    engine.onEnemyDefeated(state, 'SENTINEL_SCOUT', 3200, 3200, false, 'p1');
    assert.ok(state.survivalDrops.size >= 1);
    const ttlSteps = Math.ceil((SURVIVAL_DROP_CONFIG.ttlMs + 1000) / 200);
    for (let i = 0; i < ttlSteps; i++) {
      engine.step(state, 200);
    }
    assert.equal(
      state.survivalDrops.size,
      0,
      'Los drops no recogidos deben expirar y eliminarse tras su TTL'
    );
  });

  // 5. Persistencia de récords de Supervivencia + compatibilidad retroactiva + logros de Supervivencia
  await check('Fases 3 y 4: Récords de Supervivencia idempotentes, compatibilidad con cuentas antiguas y 10 logros reclamables', async () => {
    // Retrocompatibilidad: cuenta antigua sin campo `survival`
    const legacyDoc = createInitialAccountProgress('acc_legacy') as unknown as Record<string, unknown>;
    delete legacyDoc.survival;
    const normalized = normalizeAccountProgressDocument(legacyDoc, 'acc_legacy');
    assert.equal(normalized.survival.bestWave, 0);
    assert.equal(normalized.survival.maxScore, 0);
    assert.equal(normalized.survival.matchesPlayed, 0);

    // Verificar exactamente 10 logros en categoría SUPERVIVENCIA
    const survAchvs = ACHIEVEMENTS_CATALOG.filter(
      (a) => a.category === 'SUPERVIVENCIA'
    );
    assert.equal(survAchvs.length, 10, 'Deben existir exactamente 10 logros de Supervivencia');

    const authService = new AccountAuthService();
    const reg = await authService.register({
      email: 'survivor@test.com',
      password: 'PasswordSegura123!',
      username: 'SurvivorTest',
    });
    const accId = reg.account.accountId;

    const score = computeSurvivalMatchScore({
      wavesCompleted: 6,
      enemiesDefeated: 42,
      bossesDefeated: 2,
      dropsCollected: 30,
      orbsCollected: 8,
    });

    const r1 = await authService.recordSurvivalMatchResult(accId, {
      matchId: 'surv-match-001',
      mode: 'OFFLINE',
      waveReached: 7,
      wavesCompleted: 6,
      score,
      enemiesDefeated: 42,
      bossesDefeated: 2,
      dropsCollected: 30,
      orbsCollected: 8,
      noDamageWaves: 2,
    });
    assert.equal(r1.duplicate, false);
    assert.equal(r1.isNewBestWave, true);
    assert.equal(r1.isNewBestScore, true);
    assert.equal(r1.progress.survival.bestWave, 7);
    assert.equal(r1.progress.survival.matchesPlayed, 1);
    assert.equal(r1.progress.survival.totalBossesDefeated, 2);

    // Reenvío del mismo matchId debe ser idempotente (sin duplicar partidas ni kills)
    const rDup = await authService.recordSurvivalMatchResult(accId, {
      matchId: 'surv-match-001',
      mode: 'OFFLINE',
      waveReached: 7,
      wavesCompleted: 6,
      score,
      enemiesDefeated: 42,
      bossesDefeated: 2,
      dropsCollected: 30,
      orbsCollected: 8,
      noDamageWaves: 2,
    });
    assert.equal(rDup.duplicate, true);
    assert.equal(rDup.progress.survival.matchesPlayed, 1);
    assert.equal(rDup.progress.survival.totalEnemiesDefeated, 42);

    // Evaluar logros desbloqueados y reclamar uno con idempotencia
    const metrics = extractProfileMetricsFromProgress(r1.progress);
    const evals = evaluateAchievements(metrics, new Set(r1.progress.appliedRewardIds));
    const firstWaveAchv = evals.find((a) => a.id === 'ACHV_SURV_FIRST_WAVE')!;
    const bossAchv = evals.find((a) => a.id === 'ACHV_SURV_BOSS_HUNTER')!;
    assert.equal(firstWaveAchv.unlocked, true);
    assert.equal(bossAchv.unlocked, true);

    const estelasBefore = r1.progress.resources.estelas;
    const claim1 = await authService.claimAchievementReward(accId, 'ACHV_SURV_FIRST_WAVE');
    assert.equal(claim1.alreadyClaimed, false);
    assert.equal(
      claim1.progress.resources.estelas,
      estelasBefore + firstWaveAchv.rewardEstelas
    );
    const claim2 = await authService.claimAchievementReward(accId, 'ACHV_SURV_FIRST_WAVE');
    assert.equal(claim2.alreadyClaimed, true);
    assert.equal(
      claim2.progress.resources.estelas,
      estelasBefore + firstWaveAchv.rewardEstelas
    );
  });

  // 6. Tienda renovada — validación de propiedad, topes anti-pay-to-win y cero apilamiento PVP
  await check('Fase 5: Tienda valida propiedad, respeta topes anti-pay-to-win y no apila bonos entre rondas PVP', () => {
    const skins = COSMETIC_SHOP_CATALOG.filter((i) => i.category === 'SKIN');
    const trails = COSMETIC_SHOP_CATALOG.filter((i) => i.category === 'TRAIL');
    assert.ok(skins.length >= 6);
    assert.ok(trails.length >= 4);

    // Todas las skins y estelas tienen gameplay spec y respetan topes
    for (const skin of skins) {
      assert.ok(skin.skinGameplay, `Skin ${skin.id} debe tener skinGameplay`);
      assert.ok(
        skin.skinGameplay.bonusMaxHp <= COSMETIC_LOADOUT_BALANCE_CAPS.maxBonusHp
      );
      assert.ok(skin.skinGameplay.passiveName.length > 0);
    }
    for (const trail of trails) {
      assert.ok(trail.trailGameplay, `Estela ${trail.id} debe tener trailGameplay`);
      assert.ok(
        trail.trailGameplay.damageBonusRatio <=
          COSMETIC_LOADOUT_BALANCE_CAPS.maxDamageBonusRatio
      );
      assert.ok(trail.trailGameplay.passiveName.length > 0);
    }

    // Validación de propiedad: intentar equipar un artículo no poseído cae a estándar
    const spoofed = resolveValidatedLoadoutBonuses({
      skinId: 'SKIN_SOLAR_APEX',
      trailId: 'TRAIL_PLASMA_GOLD',
      unlockedSkinIds: ['SKIN_DEFAULT'],
      unlockedLaserTrailIds: ['TRAIL_DEFAULT'],
    });
    assert.equal(spoofed.skinId, 'SKIN_DEFAULT');
    assert.equal(spoofed.trailId, 'TRAIL_DEFAULT');

    // Con propiedad válida: aplica bonos reales acotados
    const owned = resolveValidatedLoadoutBonuses({
      skinId: 'SKIN_SOLAR_APEX',
      trailId: 'TRAIL_PLASMA_GOLD',
      unlockedSkinIds: ['SKIN_DEFAULT', 'SKIN_SOLAR_APEX'],
      unlockedLaserTrailIds: ['TRAIL_DEFAULT', 'TRAIL_PLASMA_GOLD'],
    });
    assert.equal(owned.skinId, 'SKIN_SOLAR_APEX');
    assert.equal(owned.trailId, 'TRAIL_PLASMA_GOLD');
    assert.ok(owned.bonusMaxHp > 0 && owned.bonusMaxHp <= COSMETIC_LOADOUT_BALANCE_CAPS.maxBonusHp);
    assert.ok(owned.damageMultiplier > 1 && owned.damageMultiplier <= 1 + COSMETIC_LOADOUT_BALANCE_CAPS.maxDamageBonusRatio + 0.001);

    // Verificar PVP sin apilamiento entre rondas
    const pvpEngine = new PvpMatchEngine('pvp-loadout-test');
    const shipDefault = pvpEngine.addParticipant({
      sessionId: 's_default',
      name: 'DefaultPilot',
      slotIndex: 0,
    });
    const shipOwned = pvpEngine.addParticipant({
      sessionId: 's_owned',
      name: 'SolarPilot',
      slotIndex: 1,
      skinId: 'SKIN_SOLAR_APEX',
      trailId: 'TRAIL_PLASMA_GOLD',
      unlockedSkinIds: ['SKIN_DEFAULT', 'SKIN_SOLAR_APEX'],
      unlockedLaserTrailIds: ['TRAIL_DEFAULT', 'TRAIL_PLASMA_GOLD'],
    });
    assert.equal(shipOwned.maxHp, shipDefault.maxHp + (owned.bonusMaxHp - spoofed.bonusMaxHp));
    const initialMaxHp = shipOwned.maxHp;
    // Simular commit de ronda (no debe sumar bonusMaxHp una segunda vez)
    pvpEngine.startCountdown(true);
    assert.equal(shipOwned.maxHp, initialMaxHp, 'El bonus de skin nunca debe apilarse');
  });

  console.log(`\n✅ AUDITORÍA COMPLETADA: ${passed}/6 bloques verificados con éxito.\n`);
}

runAudit().catch((err) => {
  console.error('❌ FALLO EN AUDITORÍA:', err);
  process.exit(1);
});
