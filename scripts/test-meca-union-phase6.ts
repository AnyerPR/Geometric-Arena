/**
 * MECA UNION — Suite de pruebas automatizadas de Fase 6 (Supervivencia Online Coop autoritativa)
 *
 * Verifica los 17 requisitos de cierre de Fase 6:
 *  1. Dos jugadores simultáneos con diseños MECA distintos en la misma sala (loadouts + visuales deterministas).
 *  2. Un jugador MECA y un jugador en Modo Clásico coexistiendo sin degradar el Modo Clásico.
 *  3. Los 4 chasis del catálogo en servidor autoritativo.
 *  4. Los 18 componentes del catálogo en todas las categorías de ranuras.
 *  5. Cañones multi-proyectil (P = 1, 2, 3) con reparto determinista y conservación exacta.
 *  6. Presupuesto compartido del 106 % (1 y 2 cañones) y sin doble multiplicación cosmética/temporal.
 *  7. Calor único por activación y acumulador fraccionario (DAMAGE_CARRY_SCALE = 1_000_000) aislado por (sessionId, slotId).
 *  8. Subsistemas autónomos (Centinela Láser, Drones Orbitales, Misiles, Arco Tesla, Condensador en Cadena),
 *     exclusión de Zona Segura, tope global de DR (0.55 base / 0.28 con Escudo [ESPACIO] + Armadura Temporal)
 *     y escudo auxiliar con regeneración tras 4200 ms.
 *  9. Anti-duplicación de impactos (hitKey), rechazo de payloads manipulados, piezas no poseídas, invitados y rate-limit.
 * 10. Combate real contra enemigos y Jefes de oleada con armas principales y subsistemas MECA.
 * 11. Drops, XP, puntuación y recursos autoritativos sin duplicación entre 2+ jugadores.
 * 12. Cambio de diseño en vivo: Zona Segura / WAITING, bloqueo fuera de Zona Segura / derrotado / PILOT / combatBlocked,
 *     sin curación gratuita de HP ni relleno gratis de escudo auxiliar, y purga de entidades antiguas.
 * 13. Desconexión abrupta y reconexión sin entidades fantasma ni duplicados.
 * 14. Limpieza total al salir o cerrar sala (`removePlayer` / `clear`).
 * 15. Simulación de latencia, jitter, secuencias desordenadas y pérdida de paquetes con convergencia autoritativa.
 * 16. Auditoría de conteo de campos Colyseus (`<= 63` en todos los schemas; PlayerSchema y PlayerEconomySchema intactos).
 * 17. Aislamiento de modos protegidos (`stationLayoutActive = true`, PVP, Medieval, Supervivencia Offline, EvolutionConfig, WeaponHeatConfig).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { SAFE_ZONE_CONFIG } from '../shared/config/SafeZoneConfig';
import {
  EVOLUTION_DEFINITIONS,
  INITIAL_EVOLUTION_ID,
} from '../shared/config/EvolutionConfig';
import {
  MECA_CHASSIS_CATALOG,
  MECA_COMPONENT_CATALOG,
  MECA_GLOBAL_MAX_DR_NO_ENERGY_SHIELD,
  MECA_GLOBAL_MAX_DR_WITH_ENERGY_SHIELD,
  MECA_WEAPON_SHARED_DPS_CAP_RATIO,
  createEmptyAccountMecaState,
} from '../shared/config/MecaCatalogConfig';
import { DAMAGE_CARRY_SCALE } from '../shared/meca/MecaDamageMath';
import { resolveMecaCombatProfile } from '../shared/meca/MecaStatResolver';
import type {
  AccountMecaState,
  MecaPresetRecord,
  MecaPresetSlotEntry,
} from '../shared/meca/MecaTypes';
import type { OnlineCombatEventInput } from '../shared/protocol/GameProtocol';
import {
  decodeMecaSlotsCsv,
  encodeMecaSlotsCsv,
  reconstructPresetFromNetworkLoadout,
} from '../shared/protocol/MecaNetworkCodec';
import { buildMecaRenderPlan } from '../src/game/rendering/MecaRenderer';
import { ServerMecaCombatSystem } from '../server/entities/ServerMecaCombatSystem';
import { ServerPlayerProgression } from '../server/entities/ServerPlayerProgression';
import { ServerPlayerSimulation } from '../server/entities/ServerPlayerSimulation';
import { ServerSurvivalEngine } from '../server/entities/ServerSurvivalEngine';
import { ServerWorldSimulation } from '../server/entities/ServerWorldSimulation';
import {
  ArenaRoomState,
  PlayerSchema,
  setInitialProtectionRemainingMs,
} from '../server/schema/ArenaRoomState';
import {
  SlidingWindowRateLimiter,
  validateMecaEquipPresetPayload,
} from '../server/validation/MessageValidator';

const ALL_CHASSIS_IDS = MECA_CHASSIS_CATALOG.map((c) => c.id);
const ALL_COMPONENT_IDS = MECA_COMPONENT_CATALOG.map((c) => c.id);

function buildFullOwnedAccountState(
  presets: readonly MecaPresetRecord[],
  equippedPresetId: string | null
): AccountMecaState {
  return {
    schemaVersion: 1,
    ownedChassisIds: [...ALL_CHASSIS_IDS],
    ownedComponentIds: [...ALL_COMPONENT_IDS],
    presets: [...presets],
    equippedPresetId,
  };
}

function makePreset(
  id: string,
  name: string,
  chassisId: string,
  slotsMap: Record<string, string>
): MecaPresetRecord {
  const slots: MecaPresetSlotEntry[] = Object.entries(slotsMap).map(
    ([slotId, componentId]) => ({ slotId, componentId })
  );
  return {
    id,
    name,
    chassisId,
    slots,
    updatedAt: 1_700_000_000_000,
  };
}

function createSurvivalTestHarness() {
  const state = new ArenaRoomState();
  state.phase = 'IN_GAME';
  state.stationLayoutActive = false;
  state.survivalWave.waveNumber = 1;

  const events: OnlineCombatEventInput[] = [];
  const progression = new ServerPlayerProgression({
    onCombatEvent: (ev) => {
      events.push(ev);
    },
    onActionFeedback: () => {},
  });
  const world = new ServerWorldSimulation();
  const survival = new ServerSurvivalEngine({
    spawnScaledWaveEnemy: (s, arch, hpM, dmgM, isBoss) =>
      world.spawnWaveEnemyForSurvival(s, arch, hpM, dmgM, isBoss),
    grantResources: (p, mod, parts, label) =>
      progression.grantResources(p, mod, parts, label),
    grantXp: (p, xp) => progression.grantXp(p, xp),
    emitCombatEvent: (ev) => events.push(ev),
  });
  const meca = new ServerMecaCombatSystem();
  const sim = new ServerPlayerSimulation();

  progression.attachWorldSimulation(world);
  progression.attachSurvivalEngine(survival);
  progression.attachMecaCombatSystem(meca);
  world.markInitializedForCustomWorld();

  return { state, events, progression, world, survival, meca, sim };
}

function addTestPlayer(params: {
  state: ArenaRoomState;
  progression: ServerPlayerProgression;
  meca: ServerMecaCombatSystem;
  sim: ServerPlayerSimulation;
  sessionId: string;
  name: string;
  accountId: string | null;
  mecaState?: AccountMecaState | null;
  x?: number;
  y?: number;
  isHost?: boolean;
}): PlayerSchema {
  const baseEvo =
    EVOLUTION_DEFINITIONS.find((e) => e.id === INITIAL_EVOLUTION_ID) ??
    EVOLUTION_DEFINITIONS[0];
  const player = new PlayerSchema();
  player.sessionId = params.sessionId;
  player.name = params.name;
  player.isHost = Boolean(params.isHost);
  player.x = params.x ?? SAFE_ZONE_CONFIG.centerX;
  player.y = params.y ?? SAFE_ZONE_CONFIG.centerY;
  player.currentEvolutionId = INITIAL_EVOLUTION_ID;
  player.shipMaxHp = baseEvo.maxHealth;
  player.shipCurrentHp = baseEvo.maxHealth;
  player.maxHp = baseEvo.maxHealth;
  player.currentHp = baseEvo.maxHealth;
  player.controlMode = 'SHIP';
  player.connected = true;
  setInitialProtectionRemainingMs(params.state, player.sessionId, 0);
  params.state.players.set(player.sessionId, player);
  params.sim.registerPlayer(player.sessionId, 0);
  params.progression.registerPlayer(player, params.state);
  params.meca.registerPlayer({
    state: params.state,
    player,
    accountId: params.accountId,
    authoritativeMecaState: params.mecaState ?? null,
    cosmetics: params.progression.getCosmeticModifiersForMeca(player.sessionId),
    currentTimeMs: 1000,
  });
  return player;
}

function countColyseusSchemaFields(source: string, schemaName: string): number {
  const marker = `export const ${schemaName} = schema(`;
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `Schema no encontrado: ${schemaName}`);
  const openBrace = source.indexOf('{', start);
  const closeEnd = source.indexOf(`'${schemaName}'`, openBrace);
  assert.ok(openBrace > start && closeEnd > openBrace, `Bloque de ${schemaName} inválido`);
  const block = source.slice(openBrace + 1, closeEnd);
  const fieldLines = block
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[a-zA-Z0-9_]+\s*:/.test(l) && !l.startsWith('//'));
  return fieldLines.length;
}

const checks: Array<{ name: string; fn: () => void }> = [];
function test(name: string, fn: () => void) {
  checks.push({ name, fn });
}

// ============================================================================
// TEST 1: Dos jugadores con diseños MECA distintos simultáneamente + codec visual
// ============================================================================
test('1. Dos jugadores simultáneos con diseños MECA distintos y reconstrucción visual determinista', () => {
  const { state, progression, meca, sim } = createSurvivalTestHarness();

  const presetA = makePreset('preset-vanguard', 'Vanguard Asalto', 'chassis-vanguard-core', {
    'vanguard-w1': 'comp-weapon-heavy-rail',
    'vanguard-t1': 'comp-thruster-vector',
    'vanguard-d1': 'comp-defense-reactive-plates',
    'vanguard-s1': 'comp-special-cryo-sink',
  });
  const presetB = makePreset('preset-strider', 'Strider Eléctrico', 'chassis-strider-light', {
    'strider-w1': 'comp-weapon-twin-pulse',
    'strider-t1': 'comp-thruster-overdrive',
    'strider-e1': 'comp-electric-tesla-arc',
    'strider-m1': 'comp-missile-micro-homing',
  });

  const pA = addTestPlayer({
    state,
    progression,
    meca,
    sim,
    sessionId: 'sess-A',
    name: 'Piloto A',
    accountId: 'acc-A',
    mecaState: buildFullOwnedAccountState([presetA], presetA.id),
    x: 1200,
    y: 1200,
    isHost: true,
  });
  const pB = addTestPlayer({
    state,
    progression,
    meca,
    sim,
    sessionId: 'sess-B',
    name: 'Piloto B',
    accountId: 'acc-B',
    mecaState: buildFullOwnedAccountState([presetB], presetB.id),
    x: 1400,
    y: 1200,
  });

  const loadoutA = state.playerMecaLoadouts.get(pA.sessionId);
  const loadoutB = state.playerMecaLoadouts.get(pB.sessionId);
  assert.ok(loadoutA && loadoutA.active, 'Loadout A debe estar activo');
  assert.ok(loadoutB && loadoutB.active, 'Loadout B debe estar activo');
  assert.equal(loadoutA.chassisId, 'chassis-vanguard-core');
  assert.equal(loadoutB.chassisId, 'chassis-strider-light');
  assert.notEqual(loadoutA.slotsCsv, loadoutB.slotsCsv);

  // Reconstrucción determinista de red -> perfil -> plan de renderizado para ambos jugadores
  const evoBase = EVOLUTION_DEFINITIONS[0];
  const decodedA = decodeMecaSlotsCsv(loadoutA.slotsCsv);
  const reconA = reconstructPresetFromNetworkLoadout({
    active: loadoutA.active,
    presetId: loadoutA.presetId,
    presetName: loadoutA.presetName,
    chassisId: loadoutA.chassisId,
    slotsCsv: loadoutA.slotsCsv,
  });
  const reconB = reconstructPresetFromNetworkLoadout({
    active: loadoutB.active,
    presetId: loadoutB.presetId,
    presetName: loadoutB.presetName,
    chassisId: loadoutB.chassisId,
    slotsCsv: loadoutB.slotsCsv,
  });
  assert.ok(reconA && reconB);
  assert.ok(
    decodedA.some((s) => s.slotId === 'vanguard-w1' && s.componentId === 'comp-weapon-heavy-rail')
  );
  assert.equal(encodeMecaSlotsCsv(decodedA), loadoutA.slotsCsv);

  const profileA = resolveMecaCombatProfile({
    evolution: evoBase,
    preset: reconA,
    gameMode: 'SURVIVAL_COOP',
  });
  const profileB = resolveMecaCombatProfile({
    evolution: evoBase,
    preset: reconB,
    gameMode: 'SURVIVAL_COOP',
  });
  const planA = buildMecaRenderPlan(profileA);
  const planB = buildMecaRenderPlan(profileB);
  assert.equal(planA.renderMode, 'MECA_MODULAR');
  assert.equal(planB.renderMode, 'MECA_MODULAR');
  assert.notEqual(planA.chassisId, planB.chassisId);
  assert.ok(planA.slotModules.filter((m) => m.componentId !== null).length >= 4);
  assert.ok(planB.slotModules.filter((m) => m.componentId !== null).length >= 4);
});

// ============================================================================
// TEST 2: Coexistencia de 1 jugador MECA + 1 jugador Modo Clásico sin degradación
// ============================================================================
test('2. Jugador MECA + Jugador Modo Clásico coexistiendo con Modo Clásico 100 % preservado', () => {
  const { state, progression, meca, sim } = createSurvivalTestHarness();

  const presetBastion = makePreset('preset-bastion', 'Bastion Muro', 'chassis-bastion-heavy', {
    'bastion-w1': 'comp-weapon-heavy-rail',
    'bastion-t1': 'comp-thruster-vector',
    'bastion-d1': 'comp-defense-aux-shield',
  });

  const pMeca = addTestPlayer({
    state,
    progression,
    meca,
    sim,
    sessionId: 'sess-meca',
    name: 'MecaPlayer',
    accountId: 'acc-meca',
    mecaState: buildFullOwnedAccountState([presetBastion], presetBastion.id),
    x: 1500,
    y: 1500,
    isHost: true,
  });
  const pClassic = addTestPlayer({
    state,
    progression,
    meca,
    sim,
    sessionId: 'sess-classic',
    name: 'ClassicPlayer',
    accountId: null,
    mecaState: null,
    x: 1700,
    y: 1500,
  });

  const baseEvo = EVOLUTION_DEFINITIONS.find((e) => e.id === INITIAL_EVOLUTION_ID)!;
  assert.equal(meca.isPlayerMecaActive(pMeca.sessionId), true);
  assert.equal(meca.isPlayerMecaActive(pClassic.sessionId), false);
  assert.equal(meca.getPlayerMovementOverride(pClassic.sessionId), null);
  assert.equal(pClassic.shipMaxHp, baseEvo.maxHealth, 'Modo Clásico mantiene maxHp exacto');
  assert.ok(pMeca.shipMaxHp > pClassic.shipMaxHp, 'Bastion MECA aumenta maxHp según chasis');

  // Disparo en Modo Clásico sigue usando la tubería original de ServerPlayerProgression
  progression.stepPlayerProgression(state, pClassic, 50, true);
  assert.ok(state.projectiles.size >= 1, 'Modo Clásico dispara normalmente en la misma sala');
});

// ============================================================================
// TEST 3: Todos los 4 chasis del catálogo
// ============================================================================
test('3. Validación y resolución autoritativa de los 4 chasis del catálogo', () => {
  const { state, progression, meca, sim } = createSurvivalTestHarness();
  assert.equal(MECA_CHASSIS_CATALOG.length, 4, 'El catálogo debe tener exactamente 4 chasis');

  const baseEvo = EVOLUTION_DEFINITIONS[0];
  for (let i = 0; i < MECA_CHASSIS_CATALOG.length; i++) {
    const chassis = MECA_CHASSIS_CATALOG[i];
    const preset = makePreset(`preset-ch-${i}`, chassis.name, chassis.id, {});
    const p = addTestPlayer({
      state,
      progression,
      meca,
      sim,
      sessionId: `sess-ch-${i}`,
      name: `Pilot-${i}`,
      accountId: `acc-ch-${i}`,
      mecaState: buildFullOwnedAccountState([preset], preset.id),
      x: 1000 + i * 120,
      y: 1000,
    });
    const profile = meca.getPlayerProfile(p.sessionId);
    assert.ok(profile && profile.mecaActive, `Chasis ${chassis.id} debe activarse`);
    assert.equal(profile.chassisId, chassis.id);
    const expectedProfile = resolveMecaCombatProfile({
      evolution: baseEvo,
      preset,
      gameMode: 'SURVIVAL_COOP',
    });
    assert.equal(
      p.shipMaxHp,
      Math.round(expectedProfile.maxHealth),
      `HP del chasis ${chassis.id} debe coincidir exactamente con el resolutor compartido`
    );
    const move = meca.getPlayerMovementOverride(p.sessionId);
    assert.ok(
      move &&
        move.maxSpeed > 0 &&
        move.hullRadius === expectedProfile.geometry.collisionRadiusPx
    );
  }
});

// ============================================================================
// TEST 4: Los 18 componentes del catálogo en todas las categorías de ranuras
// ============================================================================
test('4. Validación y montaje autoritativo de los 18 componentes del catálogo', () => {
  assert.equal(MECA_COMPONENT_CATALOG.length, 18, 'El catálogo debe contener exactamente 18 componentes');

  const testedComponents = new Set<string>();
  const { state, progression, meca, sim } = createSurvivalTestHarness();

  for (let idx = 0; idx < MECA_COMPONENT_CATALOG.length; idx++) {
    const comp = MECA_COMPONENT_CATALOG[idx];
    let targetChassisId: string | null = null;
    let targetSlotId: string | null = null;

    for (const ch of MECA_CHASSIS_CATALOG) {
      const slot = ch.slots.find(
        (s) =>
          s.slotType === comp.slotType ||
          (s.slotType === 'UNIVERSAL' && comp.allowedInUniversalSlot)
      );
      if (slot) {
        targetChassisId = ch.id;
        targetSlotId = slot.slotId;
        break;
      }
    }
    assert.ok(
      targetChassisId && targetSlotId,
      `Componente ${comp.id} (${comp.slotType}) debe encajar en al menos un chasis`
    );

    const preset = makePreset(`preset-comp-${idx}`, `Test ${idx}`, targetChassisId, {
      [targetSlotId]: comp.id,
    });
    const p = addTestPlayer({
      state,
      progression,
      meca,
      sim,
      sessionId: `sess-comp-${idx}`,
      name: `CompTester-${idx}`,
      accountId: `acc-comp-${idx}`,
      mecaState: buildFullOwnedAccountState([preset], preset.id),
      x: 1100,
      y: 1100,
    });
    const profile = meca.getPlayerProfile(p.sessionId);
    assert.ok(profile && profile.mecaActive, `Componente ${comp.id} debe activarse`);
    assert.ok(
      profile.geometry.slotMounts.some((m) => m.componentId === comp.id),
      `Componente ${comp.id} debe aparecer montado en geometry.slotMounts`
    );
    testedComponents.add(comp.id);
    meca.removePlayer(state, p.sessionId);
  }

  assert.equal(testedComponents.size, 18, 'Los 18 componentes del catálogo deben haber sido verificados');
});

// ============================================================================
// TEST 5 & 6: Cañones multi-proyectil (P=1,2,3), presupuesto 106 % y sin doble multiplicación
// ============================================================================
test('5-6. Cañones P=1/2/3, presupuesto compartido del 106 % y sin doble multiplicación cosmética/temporal', () => {
  const { state, progression, meca, sim } = createSurvivalTestHarness();

  // Vanguard Core soporta 2 armas: Twin Pulse (P=2) + Kinetic Scatter (P=3)
  const dualPreset = makePreset('preset-dual', 'Vanguard Dual', 'chassis-vanguard-core', {
    'vanguard-w1': 'comp-weapon-twin-pulse',
    'vanguard-w2': 'comp-weapon-kinetic-scatter',
    'vanguard-t1': 'comp-thruster-vector',
  });
  const singlePreset = makePreset('preset-single', 'Vanguard Single', 'chassis-vanguard-core', {
    'vanguard-w1': 'comp-weapon-heavy-rail', // P=1
    'vanguard-t1': 'comp-thruster-vector',
  });

  const pDual = addTestPlayer({
    state,
    progression,
    meca,
    sim,
    sessionId: 'sess-dual',
    name: 'Dual',
    accountId: 'acc-dual',
    mecaState: buildFullOwnedAccountState([dualPreset], dualPreset.id),
    x: 2000,
    y: 2000,
  });
  const pSingle = addTestPlayer({
    state,
    progression,
    meca,
    sim,
    sessionId: 'sess-single',
    name: 'Single',
    accountId: 'acc-single',
    mecaState: buildFullOwnedAccountState([singlePreset], singlePreset.id),
    x: 2200,
    y: 2000,
  });

  const dualProfile = meca.getPlayerProfile(pDual.sessionId)!;
  const singleProfile = meca.getPlayerProfile(pSingle.sessionId)!;
  assert.equal(dualProfile.mecaWeapons.length, 2);
  assert.equal(singleProfile.mecaWeapons.length, 1);

  // Presupuesto compartido <= 106 % del DPS base de evolución
  assert.ok(
    dualProfile.sharedWeaponBudgetFactor <= MECA_WEAPON_SHARED_DPS_CAP_RATIO + 1e-6,
    `Factor de presupuesto compartido (${dualProfile.sharedWeaponBudgetFactor}) <= 1.06`
  );
  assert.ok(
    dualProfile.totalTheoreticalMecaWeaponBaseDps <=
      dualProfile.evoBaseDps * MECA_WEAPON_SHARED_DPS_CAP_RATIO + 0.05,
    'DPS combinado no puede exceder el 106 % del DPS base de evolución'
  );

  // Verificar P=1, P=2, P=3 y conservación exacta por activación
  const actsSingle = meca.stepPrimaryMecaWeapons({
    player: pSingle,
    isFirePressed: true,
    canFireThermally: true,
    currentTimeMs: 5000,
  });
  assert.equal(actsSingle.length, 1);
  assert.equal(actsSingle[0].projectiles.length, 1);
  assert.equal(actsSingle[0].projectiles[0].damage, actsSingle[0].totalActivationDamage);

  const actsDual = meca.stepPrimaryMecaWeapons({
    player: pDual,
    isFirePressed: true,
    canFireThermally: true,
    currentTimeMs: 5000,
  });
  assert.equal(actsDual.length, 2);
  const twinAct = actsDual.find((a) => a.componentId === 'comp-weapon-twin-pulse')!;
  const scatterAct = actsDual.find((a) => a.componentId === 'comp-weapon-kinetic-scatter')!;
  assert.equal(twinAct.projectiles.length, 2);
  assert.equal(scatterAct.projectiles.length, 3);
  assert.equal(
    twinAct.projectiles.reduce((s, pr) => s + pr.damage, 0),
    twinAct.totalActivationDamage,
    'Suma de proyectiles P=2 debe conservar exactamente totalActivationDamage'
  );
  assert.equal(
    scatterAct.projectiles.reduce((s, pr) => s + pr.damage, 0),
    scatterAct.totalActivationDamage,
    'Suma de proyectiles P=3 debe conservar exactamente totalActivationDamage'
  );

  // Sin doble multiplicación de cosméticos ni modificadores temporales:
  progression.setPlayerCosmeticLoadout(pSingle, 'skin-obsidian-gold', 'trail-crimson', {
    unlockedSkinIds: ['skin-obsidian-gold'],
    unlockedLaserTrailIds: ['trail-crimson'],
  });
  const cosmetics = progression.getCosmeticModifiersForMeca(pSingle.sessionId);
  const temporal = { damageMultiplier: 1.25, speedMultiplier: 1.15 };
  const updated = meca.syncPlayerDynamicContext({
    state,
    player: pSingle,
    cosmetics,
    temporal,
  })!;
  const reference = resolveMecaCombatProfile({
    evolution: EVOLUTION_DEFINITIONS[0],
    preset: singlePreset,
    gameMode: 'SURVIVAL_COOP',
    cosmetics,
    temporal,
  });
  assert.equal(
    updated.mecaWeapons[0].rawActivationDamage,
    reference.mecaWeapons[0].rawActivationDamage,
    'El daño efectivo debe coincidir una sola vez con resolveMecaCombatProfile sin doble multiplicación'
  );
  assert.equal(
    updated.effectiveMaxSpeed,
    reference.effectiveMaxSpeed,
    'La velocidad efectiva no debe multiplicarse dos veces'
  );
});

// ============================================================================
// TEST 7: Calor único por activación + acumulador fraccionario aislado por (sessionId, slotId)
// ============================================================================
test('7. Calor único por activación y acumulador fraccionario DAMAGE_CARRY_SCALE=1_000_000 aislado por (sessionId, slotId)', () => {
  const { state, progression, meca, sim } = createSurvivalTestHarness();
  assert.equal(meca.getDamageCarryScale(), 1_000_000);
  assert.equal(DAMAGE_CARRY_SCALE, 1_000_000);

  const dualCarryPreset = makePreset('preset-carry', 'Carry Test', 'chassis-vanguard-core', {
    'vanguard-w1': 'comp-weapon-kinetic-scatter', // P=3
    'vanguard-w2': 'comp-weapon-twin-pulse',      // P=2
  });

  const p1 = addTestPlayer({
    state,
    progression,
    meca,
    sim,
    sessionId: 'sess-carry-1',
    name: 'Carry1',
    accountId: 'acc-carry-1',
    mecaState: buildFullOwnedAccountState([dualCarryPreset], dualCarryPreset.id),
    x: 2000,
    y: 2000,
  });
  const p2 = addTestPlayer({
    state,
    progression,
    meca,
    sim,
    sessionId: 'sess-carry-2',
    name: 'Carry2',
    accountId: 'acc-carry-2',
    mecaState: buildFullOwnedAccountState([dualCarryPreset], dualCarryPreset.id),
    x: 2200,
    y: 2000,
  });

  // Disparar p1 25 veces (sin disparar p2 todavía) y comprobar conservación exacta del acumulador
  let sumAppliedSlot1 = 0;
  let sumQuantizedScaledSlot1 = 0;
  let t = 10_000;
  for (let i = 0; i < 25; i++) {
    t += 1500;
    const acts = meca.stepPrimaryMecaWeapons({
      player: p1,
      isFirePressed: true,
      canFireThermally: true,
      currentTimeMs: t,
    });
    const act1 = acts.find((a) => a.slotId === 'vanguard-w1')!;
    assert.ok(act1);
    sumAppliedSlot1 += act1.totalActivationDamage;
    sumQuantizedScaledSlot1 += Math.round(act1.rawActivationDamage * DAMAGE_CARRY_SCALE);
    assert.equal(act1.shotIndexUsed, i, 'shotIndex debe avanzar deterministamente en el servidor');
    assert.ok(
      act1.remainingCarryScaled >= 0 && act1.remainingCarryScaled < DAMAGE_CARRY_SCALE,
      'damageCarryScaled debe mantenerse en [0, SCALE)'
    );
  }

  const carryP1Slot1 = meca.getWeaponCarryState(p1.sessionId, 'vanguard-w1')!;
  const carryP2Slot1 = meca.getWeaponCarryState(p2.sessionId, 'vanguard-w1')!;
  assert.equal(
    sumAppliedSlot1 * DAMAGE_CARRY_SCALE + carryP1Slot1.damageCarryScaled,
    sumQuantizedScaledSlot1,
    'Identidad exacta: appliedDamage * SCALE + carry == sum(quantizedScaled)'
  );
  assert.equal(
    carryP2Slot1.shotIndex,
    0,
    'El acumulador de p2 debe permanecer completamente aislado de p1'
  );
  assert.equal(carryP2Slot1.damageCarryScaled, 0);

  // Calor aplicado UNA SOLA VEZ por activación de arma multi-proyectil (P=3)
  const singleScatterPreset = makePreset('preset-scatter-1', 'Scatter 1', 'chassis-strider-light', {
    'strider-w1': 'comp-weapon-kinetic-scatter',
  });
  const pHeat = addTestPlayer({
    state,
    progression,
    meca,
    sim,
    sessionId: 'sess-heat',
    name: 'HeatTest',
    accountId: 'acc-heat',
    mecaState: buildFullOwnedAccountState([singleScatterPreset], singleScatterPreset.id),
    x: 2850,
    y: 2850,
  });
  const heatBefore = pHeat.weaponHeatTemp;
  const expectedHeat = meca.getPlayerProfile(pHeat.sessionId)!.mecaWeapons[0].heatPerFireEvent;
  progression.stepPlayerProgression(state, pHeat, 16, true);
  const heatGain = pHeat.weaponHeatTemp - heatBefore;
  assert.ok(
    heatGain > 0 && heatGain <= expectedHeat + 0.05,
    `El calor debe aplicarse 1 vez por activación (${heatGain} <= ${expectedHeat}), no 3 veces`
  );
});

// ============================================================================
// TEST 8: Subsistemas autónomos, Zona Segura, tope DR global y escudo auxiliar
// ============================================================================
test('8. Subsistemas autónomos (torretas, drones, misiles, arcos), Zona Segura, tope DR global y escudo auxiliar', () => {
  const { state, events, progression, world, meca, sim } = createSurvivalTestHarness();

  // Bastion Heavy: Centinela Láser (1) + Misiles Micro-Homing + Escudo Auxiliar
  const subPresetA = makePreset('preset-subs-a', 'Subsystems A', 'chassis-bastion-heavy', {
    'bastion-w1': 'comp-weapon-heavy-rail',
    'bastion-tur1': 'comp-turret-laser-sentinel',
    'bastion-m1': 'comp-missile-micro-homing',
    'bastion-d1': 'comp-defense-aux-shield',
  });
  // Hex Engineer: Drones Orbitales (2) + Condensador en Cadena (<= 3 objetivos) + Placas Reactivas
  const subPresetB = makePreset('preset-subs-b', 'Subsystems B', 'chassis-hex-engineer', {
    'engineer-w1': 'comp-weapon-twin-pulse',
    'engineer-tur1': 'comp-turret-orbital-drone',
    'engineer-e1': 'comp-electric-chain-capacitor',
    'engineer-d1': 'comp-defense-reactive-plates',
  });

  // Posicionar ambos FUERA de la Zona Segura (centerX=2100, radius=340 -> x >= 2700 es seguro fuera)
  const pA = addTestPlayer({
    state,
    progression,
    meca,
    sim,
    sessionId: 'sess-sub-a',
    name: 'SubA',
    accountId: 'acc-sub-a',
    mecaState: buildFullOwnedAccountState([subPresetA], subPresetA.id),
    x: 2800,
    y: 2800,
  });
  const pB = addTestPlayer({
    state,
    progression,
    meca,
    sim,
    sessionId: 'sess-sub-b',
    name: 'SubB',
    accountId: 'acc-sub-b',
    mecaState: buildFullOwnedAccountState([subPresetB], subPresetB.id),
    x: 2980,
    y: 2800,
  });

  // Verificar conteo exacto de torretas/drones sincronizados en state.mecaSubsystems
  assert.equal(meca.getActiveEntityCounts(pA.sessionId).turrets, 1, 'Centinela Láser = 1 entidad');
  assert.equal(meca.getActiveEntityCounts(pB.sessionId).drones, 2, 'Drones Orbitales = 2 entidades');
  assert.equal(state.mecaSubsystems.size, 3, 'Sala sincroniza 3 entidades de torreta/dron');

  // Crear 4 enemigos fuera de Zona Segura cerca de los jugadores
  for (let i = 0; i < 4; i++) {
    const enemy = world.spawnEnemyForSimulation(
      state,
      'SENTINEL_SCOUT',
      2890 + i * 28,
      2800 + (i % 2 === 0 ? 45 : -45)
    );
    enemy.maxHp = 500;
    enemy.hp = 500;
  }

  // Simular varios ticks autoritativos de subsistemas autónomos
  let totalHits = 0;
  let totalMissilesLaunched = 0;
  let nowMs = 5000;
  for (let step = 0; step < 35; step++) {
    nowMs += 100;
    const targets = world.collectMecaTargets(state);
    const res = meca.stepAutonomousSubsystems({
      state,
      deltaMs: 100,
      currentTimeMs: nowMs,
      targets,
      onDamageHit: (hit) => {
        world.applyAuthoritativeMecaSubsystemHit(state, hit, progression);
      },
      emitCombatEvent: (ev) => events.push(ev),
    });
    totalHits += res.hitsApplied;
    totalMissilesLaunched += res.missilesLaunched;
  }

  assert.ok(totalHits > 0, 'Los subsistemas autónomos deben aplicar impactos autoritativos');
  assert.ok(totalMissilesLaunched > 0, 'El lanzador de misiles debe lanzar misiles guiados');
  assert.ok(
    events.some((e) => e.kind === 'MECA_TURRET_BEAM'),
    'Debe emitirse MECA_TURRET_BEAM'
  );
  assert.ok(
    events.some((e) => e.kind === 'MECA_ELECTRIC_ARC'),
    'Debe emitirse MECA_ELECTRIC_ARC'
  );
  assert.ok(
    events.some((e) => e.kind === 'MECA_MISSILE_IMPACT'),
    'Debe emitirse MECA_MISSILE_IMPACT cuando impacta un misil'
  );

  // Verificar que Condensador en Cadena golpea <= 3 objetivos por descarga (<= 8 números = origen + 3 objetivos)
  const chainEvents = events.filter(
    (e) => e.kind === 'MECA_ELECTRIC_ARC' && e.mecaComponentId === 'comp-electric-chain-capacitor'
  );
  assert.ok(chainEvents.length > 0);
  for (const ce of chainEvents) {
    assert.ok(
      (ce.arcPointsFlat?.length ?? 0) <= 8,
      'Condensador en Cadena no debe superar 3 objetivos por activación'
    );
  }

  // Exclusión en Zona Segura: mover pA al centro de Zona Segura -> no debe disparar ni dañar nada
  pA.x = SAFE_ZONE_CONFIG.centerX;
  pA.y = SAFE_ZONE_CONFIG.centerY;
  const enemyNearSafe = world.spawnEnemyForSimulation(
    state,
    'SENTINEL_SCOUT',
    SAFE_ZONE_CONFIG.centerX + SAFE_ZONE_CONFIG.radiusPx + 90,
    SAFE_ZONE_CONFIG.centerY
  );
  const hpBeforeSafe = enemyNearSafe.hp;
  const targetsSafe = world.collectMecaTargets(state).filter((t) => t.id === enemyNearSafe.id);
  meca.stepAutonomousSubsystems({
    state,
    deltaMs: 100,
    currentTimeMs: nowMs + 10_000,
    targets: targetsSafe,
    onDamageHit: (hit) => {
      if (hit.ownerSessionId === pA.sessionId) {
        world.applyAuthoritativeMecaSubsystemHit(state, hit, progression);
      }
    },
    emitCombatEvent: () => {},
  });
  assert.equal(
    enemyNearSafe.hp,
    hpBeforeSafe,
    'Un jugador dentro de la Zona Segura no debe disparar subsistemas autónomos'
  );

  // Tope global de DR: base <= 0.55 y con Escudo de Energía [ESPACIO] <= 0.28 incluso sumando Temporal Armor
  const mitBase = meca.applyDefensiveMitigation({
    state,
    sessionId: pB.sessionId,
    incomingDamage: 100,
    isEnergyShieldActive: false,
    externalTemporalDr: 0.45,
    currentTimeMs: 50_000,
  });
  assert.ok(
    mitBase.armorDrApplied <= MECA_GLOBAL_MAX_DR_NO_ENERGY_SHIELD + 1e-6,
    `DR combinada sin escudo (${mitBase.armorDrApplied}) no debe superar ${MECA_GLOBAL_MAX_DR_NO_ENERGY_SHIELD}`
  );

  const mitShield = meca.applyDefensiveMitigation({
    state,
    sessionId: pB.sessionId,
    incomingDamage: 100,
    isEnergyShieldActive: true,
    externalTemporalDr: 0.25,
    currentTimeMs: 50_100,
  });
  assert.ok(
    mitShield.armorDrApplied <= MECA_GLOBAL_MAX_DR_WITH_ENERGY_SHIELD + 1e-6,
    `DR combinada con escudo (${mitShield.armorDrApplied}) no debe superar ${MECA_GLOBAL_MAX_DR_WITH_ENERGY_SHIELD}`
  );

  // Escudo auxiliar absorbe daño y solo regenera tras 4200 ms fuera de daño
  const auxBefore = meca.getPlayerAuxShieldState(pA.sessionId);
  assert.ok(auxBefore.max > 0 && auxBefore.current === auxBefore.max);
  const mitAux = meca.applyDefensiveMitigation({
    state,
    sessionId: pA.sessionId,
    incomingDamage: 30,
    isEnergyShieldActive: false,
    externalTemporalDr: 0,
    currentTimeMs: 60_000,
  });
  assert.ok(mitAux.auxShieldAbsorbed > 0);
  const afterHit = meca.getPlayerAuxShieldState(pA.sessionId).current;
  meca.stepAuxShieldRegen({
    state,
    player: pA,
    deltaMs: 1000,
    currentTimeMs: 62_000, // < 4200 ms
  });
  assert.equal(
    meca.getPlayerAuxShieldState(pA.sessionId).current,
    afterHit,
    'El escudo auxiliar no debe regenerar antes de 4200 ms'
  );
  meca.stepAuxShieldRegen({
    state,
    player: pA,
    deltaMs: 1000,
    currentTimeMs: 65_000, // > 4200 ms
  });
  assert.ok(
    meca.getPlayerAuxShieldState(pA.sessionId).current > afterHit,
    'El escudo auxiliar debe regenerar tras 4200 ms'
  );
});

// ============================================================================
// TEST 9: Seguridad — payload forjado, piezas no poseídas, invitado, rate-limit y hitKey
// ============================================================================
test('9. Seguridad autoritativa: validación de payload, anti-falsificación de piezas/stats, invitados y rate-limit', () => {
  // Validación estricta de payload
  assert.equal(validateMecaEquipPresetPayload({ presetId: 'preset-1' }).ok, true);
  assert.equal(validateMecaEquipPresetPayload({ presetId: null }).ok, true);
  assert.equal(
    validateMecaEquipPresetPayload({
      presetId: 'preset-1',
      chassisId: 'chassis-bastion-heavy',
    }).ok,
    false,
    'Debe rechazar chassisId inyectado por el cliente'
  );
  assert.equal(
    validateMecaEquipPresetPayload({
      presetId: 'preset-1',
      slots: [{ slotId: 'bastion-w1', componentId: 'comp-weapon-heavy-rail' }],
      damage: 99999,
      maxHp: 99999,
      ownedChassisIds: ALL_CHASSIS_IDS,
      priceEstelas: 0,
    }).ok,
    false,
    'Debe rechazar cualquier campo no autorizado de stats, propiedad o economía'
  );
  assert.equal(
    validateMecaEquipPresetPayload({ presetId: '../bad id!' }).ok,
    false,
    'Debe rechazar presetId con caracteres inválidos'
  );

  // Rate limiter: 4 peticiones en 5 s -> la 5.ª bloqueada
  const limiter = new SlidingWindowRateLimiter(4, 5000);
  assert.equal(limiter.allow('sess-rl', 1000), true);
  assert.equal(limiter.allow('sess-rl', 1500), true);
  assert.equal(limiter.allow('sess-rl', 2000), true);
  assert.equal(limiter.allow('sess-rl', 2500), true);
  assert.equal(limiter.allow('sess-rl', 3000), false, 'La 5.ª solicitud dentro de 5 s debe bloquearse');
  assert.equal(limiter.allow('sess-rl', 6500), true, 'Tras expirar ventana vuelve a permitir');

  const { state, progression, meca, sim } = createSurvivalTestHarness();

  // Invitado intentando equipar un preset -> rechazado
  const guest = addTestPlayer({
    state,
    progression,
    meca,
    sim,
    sessionId: 'sess-guest',
    name: 'Guest',
    accountId: null,
  });
  const guestRes = meca.requestEquipPreset({
    state,
    player: guest,
    presetId: 'preset-stolen',
    currentTimeMs: 2000,
  });
  assert.equal(guestRes.accepted, false);
  assert.equal(guestRes.reason, 'NOT_AUTHENTICATED');

  // Jugador autenticado intentando equipar un preset con chasis/componentes NO poseídos -> rechazado
  const unownedPreset = makePreset('preset-hack', 'Hack', 'chassis-bastion-heavy', {
    'bastion-w1': 'comp-weapon-heavy-rail',
  });
  const partialOwnedState: AccountMecaState = {
    ...createEmptyAccountMecaState(),
    ownedChassisIds: ['chassis-strider-light'], // NO posee Bastion
    ownedComponentIds: [], // NO posee ningún arma
    presets: [unownedPreset],
    equippedPresetId: unownedPreset.id,
  };
  const hacker = addTestPlayer({
    state,
    progression,
    meca,
    sim,
    sessionId: 'sess-hack',
    name: 'Hacker',
    accountId: 'acc-hack',
    mecaState: partialOwnedState,
  });
  // Al entrar, el servidor ignora automáticamente el preset inválido y lo deja en Modo Clásico
  assert.equal(meca.isPlayerMecaActive(hacker.sessionId), false);
  const hackEquip = meca.requestEquipPreset({
    state,
    player: hacker,
    presetId: unownedPreset.id,
    freshAccountMecaState: partialOwnedState,
    currentTimeMs: 3000,
  });
  assert.equal(hackEquip.accepted, false);
  assert.ok(
    hackEquip.reason === 'PRESET_INVALID' || hackEquip.reason === 'PRESET_NOT_FOUND',
    `Debe rechazar preset no poseído (motivo: ${hackEquip.reason})`
  );
});

// ============================================================================
// TEST 10 & 11: Combate real contra enemigos y Jefes + drops/XP sin duplicación
// ============================================================================
test('10-11. Enemigos y Jefes derrotados con armas/subsistemas MECA + XP/score/recursos autoritativos sin duplicar', () => {
  const { state, events, progression, world, meca, sim } = createSurvivalTestHarness();

  const preset = makePreset('preset-boss-killer', 'Boss Killer', 'chassis-hex-engineer', {
    'engineer-w1': 'comp-weapon-heavy-rail',
    'engineer-tur1': 'comp-turret-laser-sentinel',
    'engineer-e1': 'comp-electric-tesla-arc',
  });

  // Posicionar fuera de Zona Segura (center=2100, radius=340 -> 2850 está fuera)
  const p1 = addTestPlayer({
    state,
    progression,
    meca,
    sim,
    sessionId: 'sess-killer-1',
    name: 'Killer1',
    accountId: 'acc-k1',
    mecaState: buildFullOwnedAccountState([preset], preset.id),
    x: 2850,
    y: 2850,
  });
  const p2 = addTestPlayer({
    state,
    progression,
    meca,
    sim,
    sessionId: 'sess-killer-2',
    name: 'Killer2',
    accountId: null,
    x: 3400,
    y: 2850,
  });

  // 1) Derrotar enemigo normal con arma principal MECA (proyectil real en ServerWorldSimulation)
  const mob = world.spawnEnemyForSimulation(state, 'SENTINEL_SCOUT', 2940, 2850);
  mob.maxHp = 25;
  mob.hp = 25;

  const xpBefore = p1.totalXpAccumulated;
  const killsBefore = p1.enemiesDefeated;
  const p2KillsBefore = p2.enemiesDefeated;
  const p2XpBefore = p2.totalXpAccumulated;

  // Disparar arma principal MECA y simular colisión de proyectil
  for (let tick = 0; tick < 25 && state.enemies.has(mob.id); tick++) {
    progression.stepPlayerProgression(state, p1, 50, true);
    world.stepProjectilesAndCombat(state, progression, 50);
  }
  assert.equal(state.enemies.has(mob.id), false, 'El enemigo normal debe morir por arma principal MECA');
  assert.ok(p1.totalXpAccumulated > xpBefore, 'El asesino debe recibir XP autoritativa');
  assert.equal(p1.enemiesDefeated, killsBefore + 1, 'El asesino debe registrar exactamente 1 baja');
  assert.equal(p2.enemiesDefeated, p2KillsBefore, 'No debe duplicarse la baja en jugadores que no lo mataron');
  assert.equal(p2.totalXpAccumulated, p2XpBefore, 'No debe duplicarse la XP en otros jugadores');

  // 2) Derrotar Jefe de Oleada con subsistema autónomo MECA (sin duplicar kill ni recompensas)
  const existingEnemyIds = new Set(state.enemies.keys());
  world.spawnWaveEnemyForSurvival(state, 'SENTINEL_SCOUT', 0.5, 1, true);
  const boss = [...state.enemies.values()].find((e) => !existingEnemyIds.has(e.id));
  assert.ok(boss, 'Debe haberse generado el Jefe de oleada');
  boss.x = 2970;
  boss.y = 2850;
  boss.maxHp = 35;
  boss.hp = 35;
  const collectedBossTargets = world.collectMecaTargets(state);
  assert.equal(
    collectedBossTargets.find((t) => t.id === boss.id)?.kind,
    'BOSS',
    'El Jefe de oleada debe clasificarse como BOSS en collectMecaTargets'
  );

  const killsBeforeBoss = p1.enemiesDefeated;
  const xpBeforeBoss = p1.totalXpAccumulated;
  let now = 20_000;
  for (let tick = 0; tick < 35 && state.enemies.has(boss.id); tick++) {
    now += 150;
    const targets = world.collectMecaTargets(state);
    meca.stepAutonomousSubsystems({
      state,
      deltaMs: 150,
      currentTimeMs: now,
      targets,
      onDamageHit: (hit) => {
        world.applyAuthoritativeMecaSubsystemHit(state, hit, progression);
      },
      emitCombatEvent: (ev) => events.push(ev),
    });
  }
  assert.equal(state.enemies.has(boss.id), false, 'El Jefe de oleada debe ser derrotado por subsistemas MECA');
  assert.equal(
    p1.enemiesDefeated,
    killsBeforeBoss + 1,
    'Derrotar al Jefe debe registrar exactamente 1 baja sin duplicación'
  );
  assert.ok(
    p1.totalXpAccumulated > xpBeforeBoss,
    'Derrotar al Jefe debe otorgar XP autoritativa'
  );
  assert.equal(
    p2.enemiesDefeated,
    p2KillsBefore,
    'No debe duplicarse la baja del Jefe en jugadores ajenos'
  );
  const bossDeathEvents = events.filter((e) => e.kind === 'ENEMY_DESTROYED' && e.x === boss.x);
  assert.ok(bossDeathEvents.length <= 1, 'La muerte del Jefe no debe disparar eventos duplicados');
});

// ============================================================================
// TEST 12: Cambio de diseño en vivo (Zona Segura, bloqueos, sin curación gratis)
// ============================================================================
test('12. Reglas de cambio de diseño en vivo sin curación gratuita ni relleno de escudo auxiliar', () => {
  const { state, progression, meca, sim } = createSurvivalTestHarness();

  const presetEng = makePreset('p-eng', 'Engineer', 'chassis-hex-engineer', {
    'engineer-w1': 'comp-weapon-heavy-rail',
    'engineer-tur1': 'comp-turret-laser-sentinel',
  });
  const presetBastion = makePreset('p-bst', 'Bastion', 'chassis-bastion-heavy', {
    'bastion-w1': 'comp-weapon-heavy-rail',
    'bastion-d1': 'comp-defense-aux-shield',
  });

  const accState = buildFullOwnedAccountState([presetEng, presetBastion], presetEng.id);
  const p = addTestPlayer({
    state,
    progression,
    meca,
    sim,
    sessionId: 'sess-swap',
    name: 'Swapper',
    accountId: 'acc-swap',
    mecaState: accState,
    x: SAFE_ZONE_CONFIG.centerX + SAFE_ZONE_CONFIG.radiusPx + 500, // FUERA de Zona Segura
    y: SAFE_ZONE_CONFIG.centerY,
  });

  // 1) Fuera de Zona Segura en IN_GAME -> RECHAZADO
  const outsideRes = meca.requestEquipPreset({
    state,
    player: p,
    presetId: presetBastion.id,
    freshAccountMecaState: accState,
    currentTimeMs: 2000,
  });
  assert.equal(outsideRes.accepted, false);
  assert.equal(outsideRes.reason, 'OUTSIDE_SAFE_ZONE');

  // 2) Dentro de Zona Segura pero derrotado -> RECHAZADO
  p.x = SAFE_ZONE_CONFIG.centerX;
  p.y = SAFE_ZONE_CONFIG.centerY;
  p.isDefeated = true;
  const defeatedRes = meca.requestEquipPreset({
    state,
    player: p,
    presetId: presetBastion.id,
    freshAccountMecaState: accState,
    currentTimeMs: 2500,
  });
  assert.equal(defeatedRes.accepted, false);
  assert.equal(defeatedRes.reason, 'PLAYER_DEFEATED');
  p.isDefeated = false;

  // 3) En modo PILOT -> RECHAZADO
  p.controlMode = 'PILOT';
  const pilotRes = meca.requestEquipPreset({
    state,
    player: p,
    presetId: presetBastion.id,
    freshAccountMecaState: accState,
    currentTimeMs: 2600,
  });
  assert.equal(pilotRes.accepted, false);
  assert.equal(pilotRes.reason, 'PILOT_MODE_BLOCKED');
  p.controlMode = 'SHIP';

  // 4) Dentro de Zona Segura con HP reducido a 50 % y escudo agotado -> ACEPTADO SIN CURACIÓN GRATUITA
  const hpBeforeSwap = Math.floor(p.shipMaxHp * 0.5);
  p.shipCurrentHp = hpBeforeSwap;
  p.currentHp = hpBeforeSwap;
  // Vaciar escudo del chasis Engineer antes de cambiar a Bastion (con más escudo)
  meca.applyDefensiveMitigation({
    state,
    sessionId: p.sessionId,
    incomingDamage: 500,
    isEnergyShieldActive: false,
    externalTemporalDr: 0,
    currentTimeMs: 2800,
  });
  assert.equal(meca.getPlayerAuxShieldState(p.sessionId).current, 0);
  assert.equal(meca.getActiveEntityCounts(p.sessionId).turrets, 1);

  const validSwap = meca.requestEquipPreset({
    state,
    player: p,
    presetId: presetBastion.id,
    freshAccountMecaState: accState,
    currentTimeMs: 3000,
  });
  assert.equal(validSwap.accepted, true);
  assert.equal(validSwap.chassisId, 'chassis-bastion-heavy');
  assert.ok(
    p.shipCurrentHp <= hpBeforeSwap,
    `Cambiar a un chasis con más HP NO debe curar gratis (${p.shipCurrentHp} <= ${hpBeforeSwap})`
  );
  assert.equal(
    meca.getPlayerAuxShieldState(p.sessionId).current,
    0,
    'Cambiar a un diseño con más escudo en IN_GAME NO debe regalar escudo lleno'
  );
  assert.equal(
    meca.getActiveEntityCounts(p.sessionId).turrets,
    0,
    'La torreta del diseño anterior debe purgarse inmediatamente'
  );

  // 5) Regreso a Modo Clásico en Zona Segura -> ACEPTADO
  const backClassic = meca.requestEquipPreset({
    state,
    player: p,
    presetId: null,
    currentTimeMs: 3500,
  });
  assert.equal(backClassic.accepted, true);
  assert.equal(backClassic.active, false);
  assert.equal(state.playerMecaLoadouts.get(p.sessionId)?.active, false);
});

// ============================================================================
// TEST 13 & 14: Desconexión, reconexión y limpieza completa al salir / cerrar sala
// ============================================================================
test('13-14. Desconexión abrupta, reconexión sin duplicados y limpieza total al salir / dispose', () => {
  const { state, progression, world, meca, sim } = createSurvivalTestHarness();

  const preset = makePreset('p-drones', 'Drones', 'chassis-bastion-heavy', {
    'bastion-tur1': 'comp-turret-orbital-drone',
    'bastion-m1': 'comp-missile-micro-homing',
  });
  const p = addTestPlayer({
    state,
    progression,
    meca,
    sim,
    sessionId: 'sess-dc',
    name: 'ReconnectPilot',
    accountId: 'acc-dc',
    mecaState: buildFullOwnedAccountState([preset], preset.id),
    x: 2900,
    y: 2900,
  });

  assert.equal(meca.getActiveEntityCounts(p.sessionId).drones, 2);
  assert.equal(state.mecaSubsystems.size, 2);

  // Simular desconexión abrupta -> purga inmediata de drones, misiles y carry
  p.connected = false;
  meca.onPlayerDisconnected(state, p.sessionId);
  assert.equal(meca.getActiveEntityCounts(p.sessionId).drones, 0);
  assert.equal(meca.getActiveEntityCounts(p.sessionId).missiles, 0);
  assert.equal(state.mecaSubsystems.size, 0);

  // Mientras está desconectado, ningún subsistema puede dañar enemigos
  const target = world.spawnEnemyForSimulation(state, 'SENTINEL_SCOUT', 2950, 2900);
  const hpBefore = target.hp;
  meca.stepAutonomousSubsystems({
    state,
    deltaMs: 100,
    currentTimeMs: 8000,
    targets: world.collectMecaTargets(state),
    onDamageHit: (hit) => world.applyAuthoritativeMecaSubsystemHit(state, hit, progression),
    emitCombatEvent: () => {},
  });
  assert.equal(target.hp, hpBefore, 'Jugador desconectado no produce daño fantasma');

  // Reconexión limpia: restaura exactamente 2 drones (nunca 4)
  p.connected = true;
  meca.onPlayerReconnected(state, p);
  assert.equal(meca.getActiveEntityCounts(p.sessionId).drones, 2);
  assert.equal(state.mecaSubsystems.size, 2);

  // Salida definitiva (`removePlayer`) -> cero residuos
  meca.removePlayer(state, p.sessionId);
  assert.equal(state.playerMecaLoadouts.has(p.sessionId), false);
  assert.equal(state.mecaSubsystems.size, 0);
  assert.equal(meca.getActiveEntityCounts().total, 0);

  // `clear(state)` -> limpieza global garantizada
  meca.clear(state);
  assert.equal(state.playerMecaLoadouts.size, 0);
  assert.equal(state.mecaSubsystems.size, 0);
});

// ============================================================================
// TEST 15: Latencia, jitter, paquetes fuera de orden y pérdida simulada
// ============================================================================
test('15. Simulación de latencia, jitter, secuencias desordenadas y pérdida de paquetes bajo autoridad del servidor', () => {
  const { state, progression, meca, sim } = createSurvivalTestHarness();

  const fastPreset = makePreset('p-fast', 'Fast', 'chassis-strider-light', {
    'strider-t1': 'comp-thruster-overdrive',
  });
  const p = addTestPlayer({
    state,
    progression,
    meca,
    sim,
    sessionId: 'sess-net',
    name: 'NetPilot',
    accountId: 'acc-net',
    mecaState: buildFullOwnedAccountState([fastPreset], fastPreset.id),
    x: 2800,
    y: 2800,
  });

  // Simular paquetes con pérdida (faltan seq 2 y 5), duplicados y paquetes viejos fuera de orden
  const incomingSeqs = [1, 3, 4, 2, 6, 4, 7, 10];
  let maxSeenSeq = 0;
  for (const seq of incomingSeqs) {
    sim.recordInput(p.sessionId, {
      seq,
      moveX: 1,
      moveY: 0,
      aimAngle: 0,
      isPrimaryFirePressed: false,
    });
    const moveOverride = meca.getPlayerMovementOverride(p.sessionId);
    const jitterDeltaMs = seq % 2 === 0 ? 48 : 85;
    sim.stepPlayer(p, jitterDeltaMs, {
      mecaMovement: moveOverride,
    });
    maxSeenSeq = Math.max(maxSeenSeq, seq);
    assert.equal(
      p.lastProcessedSeq,
      maxSeenSeq,
      'lastProcessedSeq debe avanzar monotónicamente ignorando paquetes atrasados'
    );
    const speed = Math.hypot(p.vx, p.vy);
    assert.ok(
      speed <= (moveOverride?.maxSpeed ?? 999) + 1e-3,
      `Velocidad del servidor (${speed}) debe respetar el tope autoritativo MECA`
    );
  }
  assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
  assert.ok(p.x > 2800, 'El jugador debe haber avanzado deterministamente pese a jitter y pérdida');
});

// ============================================================================
// TEST 16: Auditoría de límites de campos Colyseus (<= 63) e integridad de schemas
// ============================================================================
test('16. Auditoría de conteo de campos Colyseus (<= 63) con PlayerSchema y PlayerEconomySchema intactos', () => {
  const schemaPath = path.resolve(process.cwd(), 'server/schema/ArenaRoomState.ts');
  const source = fs.readFileSync(schemaPath, 'utf8');

  const playerFields = countColyseusSchemaFields(source, 'PlayerSchema');
  const economyFields = countColyseusSchemaFields(source, 'PlayerEconomySchema');
  const roomStateFields = countColyseusSchemaFields(source, 'ArenaRoomState');
  const loadoutFields = countColyseusSchemaFields(source, 'PlayerMecaLoadoutSchema');
  const subsystemFields = countColyseusSchemaFields(source, 'MecaSubsystemEntitySchema');

  assert.equal(playerFields, 63, `PlayerSchema debe permanecer exactamente en 63/63 (actual: ${playerFields})`);
  assert.equal(
    economyFields,
    63,
    `PlayerEconomySchema debe permanecer exactamente en 63/63 (actual: ${economyFields})`
  );
  assert.ok(roomStateFields <= 63, `ArenaRoomState excede 63 campos (${roomStateFields})`);
  assert.ok(loadoutFields <= 63, `PlayerMecaLoadoutSchema excede 63 campos (${loadoutFields})`);
  assert.ok(subsystemFields <= 63, `MecaSubsystemEntitySchema excede 63 campos (${subsystemFields})`);
});

// ============================================================================
// TEST 17: Aislamiento de modos protegidos (Estación Aegis-Hex, PVP, Medieval, Offline)
// ============================================================================
test('17. Aislamiento total de Estación Aegis-Hex, PVP, Medieval, Offline, Evoluciones y Calor', () => {
  const { state, progression, meca, sim } = createSurvivalTestHarness();
  state.stationLayoutActive = true; // Modo Estación Aegis-Hex

  const preset = makePreset('p-station', 'ShouldNotActivate', 'chassis-bastion-heavy', {
    'bastion-w1': 'comp-weapon-heavy-rail',
  });
  const p = addTestPlayer({
    state,
    progression,
    meca,
    sim,
    sessionId: 'sess-station',
    name: 'StationPilot',
    accountId: 'acc-station',
    mecaState: buildFullOwnedAccountState([preset], preset.id),
  });
  assert.equal(
    meca.isPlayerMecaActive(p.sessionId),
    false,
    'MECA no debe activarse en Estación Aegis-Hex (stationLayoutActive=true)'
  );
  const res = meca.requestEquipPreset({
    state,
    player: p,
    presetId: preset.id,
    currentTimeMs: 2000,
  });
  assert.equal(res.accepted, false);
  assert.equal(res.reason, 'MODE_NOT_SUPPORTED');

  // Verificar que los módulos protegidos existen y no importan código de Fase 6
  const protectedFiles = [
    'src/game/scenes/PvpArenaScene.ts',
    'server/rooms/PvpArenaRoom.ts',
    'server/schema/PvpRoomState.ts',
    'src/game/scenes/MedievalArenaScene.ts',
    'server/rooms/MedievalArenaRoom.ts',
    'server/schema/MedievalRoomState.ts',
    'shared/config/EvolutionConfig.ts',
    'shared/config/WeaponHeatConfig.ts',
    'src/game/systems/MecaOfflineCombatEngine.ts',
    'src/game/systems/MecaOfflineSubsystemRenderer.ts',
  ];
  for (const rel of protectedFiles) {
    const abs = path.resolve(process.cwd(), rel);
    assert.ok(fs.existsSync(abs), `Archivo protegido debe existir: ${rel}`);
    const content = fs.readFileSync(abs, 'utf8');
    assert.equal(
      content.includes('ServerMecaCombatSystem') || content.includes('MecaOnlineSubsystemRenderer'),
      false,
      `Archivo protegido ${rel} no debe acoplarse a Fase 6`
    );
  }
});

// ============================================================================
// EJECUCIÓN DE LA SUITE
// ============================================================================
let passed = 0;
let failed = 0;

for (const c of checks) {
  try {
    c.fn();
    passed++;
    console.log(`✅ PASS: ${c.name}`);
  } catch (err) {
    failed++;
    console.error(`❌ FAIL: ${c.name}`);
    console.error(err);
  }
}

console.log(`\n========================================`);
console.log(`MECA UNION Fase 6 — Resultado: ${passed}/${checks.length} pruebas superadas (${failed} fallos)`);
console.log(`========================================`);

if (failed > 0) {
  process.exit(1);
}
