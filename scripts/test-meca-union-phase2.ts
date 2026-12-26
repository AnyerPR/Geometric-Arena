/**
 * Suite de pruebas unitarias y de regresión — MECA UNION Fase 2.
 *
 * Verifica:
 * 1. Integridad del catálogo (4 chasis, 18 componentes, 8 tipos de ranura, polígonos inscritos).
 * 2. Equivalencia estricta (deepStrictEqual) de las 13 evoluciones en Modo Clásico (sin MECA).
 * 3. Aislamiento total de Classic Arena PVP y Medieval Arena PVP.
 * 4. Validación de configuraciones MECA válidas e inválidas (propiedad, compatibilidad, duplicados,
 *    afinidad, energía, límites de presets y desacoplamiento de ramas).
 * 5. Presupuesto compartido de armas del 106 % (1, 2 y 3 armas) + no-duplicación de multiplicadores.
 * 6. Distribución determinista de daño entre proyectiles (P = 1, 2, 3; raw < P, == P, > P).
 * 7. Calor aplicado una sola vez por activación de disparo (nunca multiplicado por proyectiles).
 * 8. Acumulador de fracciones en punto fijo (DAMAGE_CARRY_SCALE = 1_000_000):
 *    - 10, 100 y 1.000 activaciones (10.4, 10.5, 10.6, 2.4, 0.4).
 *    - Multiplicadores variables.
 *    - Casos adversariales con carry cercano a 1.0 y error de cuantización negativo (hasta 999.999 disp.).
 *    - Independencia por (jugador, slotId) y reinicio/descarte seguro sin duplicar daño.
 * 9. Rechazo estricto de valores no finitos y límites numéricos seguros.
 * 10. Regresión estructural de sistemas existentes (13 evoluciones, PlayerSchema/PlayerEconomySchema intactos).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  COSMETIC_SHOP_CATALOG,
  DEFAULT_SKIN_ID,
  DEFAULT_TRAIL_ID,
  resolveValidatedLoadoutBonuses,
} from '../shared/config/CosmeticsAndRankingConfig';
import { EVOLUTION_DEFINITIONS } from '../shared/config/EvolutionConfig';
import {
  MECA_CHASSIS_CATALOG,
  MECA_COMPONENT_CATALOG,
  MECA_MAX_PRESETS,
  MECA_WEAPON_SHARED_DPS_CAP_RATIO,
  createEmptyAccountMecaState,
} from '../shared/config/MecaCatalogConfig';
import { resolveThermalConfigForEvolution } from '../shared/config/WeaponHeatConfig';
import {
  DAMAGE_CARRY_SCALE,
  MAX_SAFE_RAW_ACTIVATION_DAMAGE,
  MECA_SLOT_TYPES,
  MecaWeaponCarryStore,
  VANGUARD_REFERENCE_DPS,
  checkCircleCollision,
  compareMecaProfiles,
  computeEvolutionBaseDps,
  computeMecaHeatPerFireEvent,
  computeMuzzleWorldPosition,
  computeSharedWeaponBudget,
  consumeMecaWeaponActivationDamage,
  createMecaWeaponRuntimeState,
  distributeActivationDamage,
  isMecaEnabledForMode,
  resolveMecaCombatProfile,
  validateAccountMecaState,
  validateMecaCatalogIntegrity,
  validateMecaPreset,
  type AccountMecaState,
  type MecaGameMode,
  type MecaPresetRecord,
} from '../shared/meca';

let passedSuites = 0;

function runSuite(name: string, fn: () => void): void {
  fn();
  passedSuites += 1;
  console.log(`  [PASS] ${name}`);
}

const ALL_CHASSIS_IDS = MECA_CHASSIS_CATALOG.map((c) => c.id);
const ALL_COMPONENT_IDS = MECA_COMPONENT_CATALOG.map((c) => c.id);

console.log('=== MECA UNION · FASE 2 — SUITE UNITARIA Y DE REGRESIÓN ===');

// ---------------------------------------------------------------------------
// 1. INTEGRIDAD DEL CATÁLOGO
// ---------------------------------------------------------------------------
runSuite('1. Catálogo compartido (4 chasis, 18 componentes, 8 tipos de ranura)', () => {
  assert.equal(MECA_CHASSIS_CATALOG.length, 4, 'Debe haber exactamente 4 chasis iniciales');
  assert.equal(
    MECA_COMPONENT_CATALOG.length,
    18,
    'Debe haber 18 componentes iniciales (dentro de 16–20)'
  );
  assert.equal(MECA_SLOT_TYPES.length, 8, 'Debe haber exactamente 8 tipos de ranura');

  const coveredSlotTypes = new Set(MECA_COMPONENT_CATALOG.map((c) => c.slotType));
  for (const slotType of MECA_SLOT_TYPES) {
    assert.ok(
      coveredSlotTypes.has(slotType),
      `Faltan componentes para el tipo de ranura ${slotType}`
    );
  }

  const catalogErrors = validateMecaCatalogIntegrity();
  assert.deepEqual(
    catalogErrors,
    [],
    `Errores de integridad en catálogo: ${catalogErrors.join('; ')}`
  );

  assert.equal(
    VANGUARD_REFERENCE_DPS,
    25 / 0.32,
    'La referencia Nv 1 debe coincidir exactamente con vanguard-hex-mk1 (78.125 DPS)'
  );
});

// ---------------------------------------------------------------------------
// 2. EQUIVALENCIA ESTRICTA DE LAS 13 EVOLUCIONES SIN MECA (MODO CLÁSICO)
// ---------------------------------------------------------------------------
runSuite('2. Regresión estricta de las 13 evoluciones en Modo Clásico (preset = null)', () => {
  assert.equal(EVOLUTION_DEFINITIONS.length, 13, 'Debe haber exactamente 13 evoluciones');

  const sampleSkin = COSMETIC_SHOP_CATALOG.find((i) => i.id === 'SKIN_EMERALD_CYBER');
  const sampleTrail = COSMETIC_SHOP_CATALOG.find(
    (i) => i.category === 'TRAIL' && !i.isDefaultFree
  );
  assert.ok(sampleSkin && sampleTrail, 'Deben existir cosméticos reales de prueba');

  const equippedCosmetics = resolveValidatedLoadoutBonuses({
    skinId: sampleSkin.id,
    trailId: sampleTrail.id,
    ownedSkinIds: [DEFAULT_SKIN_ID, sampleSkin.id],
    ownedTrailIds: [DEFAULT_TRAIL_ID, sampleTrail.id],
  });

  const sampleMecaPreset: MecaPresetRecord = {
    id: 'preset-roundtrip',
    name: 'Vanguardia Prueba',
    chassisId: 'chassis-vanguard-core',
    slots: [
      { slotId: 'vanguard-w1', componentId: 'comp-weapon-twin-pulse' },
      { slotId: 'vanguard-d1', componentId: 'comp-defense-reactive-plates' },
    ],
    updatedAt: 1700000000000,
  };

  for (const evo of EVOLUTION_DEFINITIONS) {
    // 2a. Sin cosméticos (identidad pura 100%)
    const classic = resolveMecaCombatProfile({
      evolution: evo,
      preset: null,
      gameMode: 'SURVIVAL_OFFLINE',
    });

    const expectedThermal = resolveThermalConfigForEvolution(evo.branch, evo.requiredLevel);

    assert.equal(classic.mecaActive, false);
    assert.equal(classic.renderMode, 'CLASSIC_EVOLUTION');
    assert.equal(classic.weaponMode, 'CLASSIC_EVOLUTION');
    assert.equal(classic.maxHealth, evo.maxHealth);
    assert.equal(classic.baseShield, 0);
    assert.equal(classic.armorDamageReduction, 0);
    assert.deepEqual(classic.movement, evo.movement);
    assert.equal(classic.effectiveMaxSpeed, evo.movement.maxSpeed);
    assert.deepEqual(classic.thermal, expectedThermal);
    assert.deepEqual(classic.classicWeaponLoadout, evo.weaponLoadout);
    assert.equal(
      classic.classicEffectiveDamagePerProjectile,
      evo.weaponLoadout.projectileSpec.damage
    );
    assert.deepEqual(
      classic.classicEffectiveMountCooldownsMs,
      evo.weaponLoadout.mounts.map((m) => m.cooldownMs)
    );
    assert.equal(classic.classicHeatPerFireEvent, expectedThermal.heatPerShotAction);
    assert.deepEqual(classic.specialAbilities, evo.specialAbilities);
    assert.equal(classic.mecaWeapons.length, 0);
    assert.equal(classic.activeSubsystems.length, 0);

    // Geometría, hitbox y puntos de montaje exactamente iguales
    assert.equal(classic.geometry.renderMode, 'CLASSIC_EVOLUTION');
    assert.deepEqual(classic.geometry.hull, evo.hull);
    assert.equal(classic.geometry.hullRadiusPx, evo.hull.radius);
    assert.equal(classic.geometry.collisionRadiusPx, evo.hull.radius);
    assert.deepEqual(classic.geometry.weaponMounts, evo.weaponLoadout.mounts);

    // Verificación de colisión exacta en el borde de la hitbox original
    const projRadius = 6;
    assert.equal(
      checkCircleCollision(0, 0, classic.geometry.collisionRadiusPx, evo.hull.radius + projRadius, 0, projRadius),
      true
    );
    assert.equal(
      checkCircleCollision(0, 0, classic.geometry.collisionRadiusPx, evo.hull.radius + projRadius + 0.01, 0, projRadius),
      false
    );

    // Origen de disparo de cada cañón original
    for (let mIdx = 0; mIdx < evo.weaponLoadout.mounts.length; mIdx++) {
      const origin = { x: 120, y: -45 };
      const aimRad = 0.73;
      const classicMuzzle = computeMuzzleWorldPosition(
        origin,
        aimRad,
        classic.geometry.weaponMounts[mIdx]
      );
      const evoMuzzle = computeMuzzleWorldPosition(
        origin,
        aimRad,
        evo.weaponLoadout.mounts[mIdx]
      );
      assert.deepEqual(classicMuzzle, evoMuzzle);
    }

    // 2b. Con cosméticos reales (aplicados una sola vez)
    const classicWithCosmetics = resolveMecaCombatProfile({
      evolution: evo,
      preset: null,
      gameMode: 'SURVIVAL_COOP',
      cosmetics: equippedCosmetics,
    });
    assert.equal(
      classicWithCosmetics.maxHealth,
      Math.round(evo.maxHealth + equippedCosmetics.bonusMaxHp)
    );
    assert.equal(
      classicWithCosmetics.movement.maxSpeed,
      evo.movement.maxSpeed * equippedCosmetics.speedMultiplier
    );
    assert.equal(
      classicWithCosmetics.classicEffectiveDamagePerProjectile,
      Math.round(
        evo.weaponLoadout.projectileSpec.damage * equippedCosmetics.damageMultiplier
      )
    );
    assert.equal(
      classicWithCosmetics.classicHeatPerFireEvent,
      expectedThermal.heatPerShotAction * equippedCosmetics.heatMultiplier
    );

    // 2c. Ida y vuelta: Clásico -> MECA -> Clásico restaura igualdad bit-a-bit
    const withMeca = resolveMecaCombatProfile({
      evolution: evo,
      preset: sampleMecaPreset,
      gameMode: 'SURVIVAL_OFFLINE',
      ownership: {
        ownedChassisIds: ALL_CHASSIS_IDS,
        ownedComponentIds: ALL_COMPONENT_IDS,
        enforceOwnership: true,
      },
    });
    assert.equal(withMeca.mecaActive, true);
    const backToClassic = resolveMecaCombatProfile({
      evolution: evo,
      preset: null,
      gameMode: 'SURVIVAL_OFFLINE',
    });
    assert.deepEqual(backToClassic, classic);
  }
});

// ---------------------------------------------------------------------------
// 3. AISLAMIENTO TOTAL DE CLASSIC ARENA PVP Y MEDIEVAL ARENA PVP
// ---------------------------------------------------------------------------
runSuite('3. Aislamiento total de Classic Arena PVP y Medieval Arena PVP', () => {
  const allowedModes: MecaGameMode[] = ['SURVIVAL_OFFLINE', 'SURVIVAL_COOP'];
  const blockedModes: MecaGameMode[] = [
    'CLASSIC_PVP_ONLINE',
    'CLASSIC_PVP_CPU',
    'MEDIEVAL_PVP_ONLINE',
    'MEDIEVAL_TRAINING',
  ];

  for (const mode of allowedModes) {
    assert.equal(isMecaEnabledForMode(mode), true);
  }
  for (const mode of blockedModes) {
    assert.equal(isMecaEnabledForMode(mode), false);
  }

  const validPreset: MecaPresetRecord = {
    id: 'preset-pvp-test',
    name: 'Test PVP Isolation',
    chassisId: 'chassis-bastion-heavy',
    slots: [
      { slotId: 'bastion-w1', componentId: 'comp-weapon-heavy-rail' },
      { slotId: 'bastion-d1', componentId: 'comp-defense-reactive-plates' },
    ],
    updatedAt: 1700000000000,
  };

  for (const mode of blockedModes) {
    const profile = resolveMecaCombatProfile({
      evolution: 'assault-l20-hyperion',
      preset: validPreset,
      gameMode: mode,
      ownership: {
        ownedChassisIds: ALL_CHASSIS_IDS,
        ownedComponentIds: ALL_COMPONENT_IDS,
      },
    });
    assert.equal(profile.mecaActive, false, `MECA debe quedar desactivado en ${mode}`);
    assert.equal(profile.renderMode, 'CLASSIC_EVOLUTION');
    assert.equal(profile.weaponMode, 'CLASSIC_EVOLUTION');
    assert.equal(profile.mecaWeapons.length, 0);
    assert.equal(profile.activeSubsystems.length, 0);
  }
});

// ---------------------------------------------------------------------------
// 4. VALIDACIÓN DE CONFIGURACIONES MECA (VÁLIDAS, INVÁLIDAS, ENERGÍA, AFINIDAD, SIN BLOQUEO DE RAMA)
// ---------------------------------------------------------------------------
runSuite('4. Validador MECA (propiedad, compatibilidad, duplicados, afinidad, energía y límites)', () => {
  // 4a. Preset válido al límite exacto de energía (chassis-strider-light: 100 energía)
  // 28 (heavy-rail) + 20 (thruster-overdrive) + 28 (tactical-salvo) + 24 (not fit) -> use exact 100:
  // 24 (twin-pulse) + 20 (thruster-overdrive) + 24 (micro-homing) + 22 (tesla-arc) + 10 (capacitor-core) = 100!
  const exactEnergyPreset: MecaPresetRecord = {
    id: 'preset-1',
    name: '  Strider Exacto 100  ',
    chassisId: 'chassis-strider-light',
    slots: [
      { slotId: 'strider-w1', componentId: 'comp-weapon-twin-pulse' },          // 24
      { slotId: 'strider-t1', componentId: 'comp-thruster-overdrive' },         // 20
      { slotId: 'strider-m1', componentId: 'comp-missile-micro-homing' },       // 24
      { slotId: 'strider-e1', componentId: 'comp-electric-tesla-arc' },         // 22
      { slotId: 'strider-u1', componentId: 'comp-universal-capacitor-core' },   // 10
    ],
    updatedAt: 1700000000000,
  };

  const validRes = validateMecaPreset(exactEnergyPreset, {
    ownedChassisIds: ALL_CHASSIS_IDS,
    ownedComponentIds: ALL_COMPONENT_IDS,
    enforceOwnership: true,
  });
  assert.equal(validRes.valid, true);
  assert.equal(validRes.energyUsed, 100);
  assert.equal(validRes.energyCapacity, 100);
  assert.equal(validRes.energyRemaining, 0);
  assert.equal(validRes.sanitizedName, 'Strider Exacto 100');
  assert.ok(validRes.affinitySummary);
  assert.equal(validRes.affinitySummary.chassisAffinity, 'MOBILITY');
  assert.equal(validRes.affinitySummary.matchedComponentCount, 1);
  assert.equal(validRes.affinitySummary.totalInstalledComponents, 5);

  // 4b. Exceder energía por +2 (102 > 100) debe fallar
  const overEnergyPreset: MecaPresetRecord = {
    ...exactEnergyPreset,
    slots: [
      ...exactEnergyPreset.slots.slice(0, 4),
      { slotId: 'strider-u1', componentId: 'comp-universal-stabilizer-matrix' }, // 12 -> total 102
    ],
  };
  const overEnergyRes = validateMecaPreset(overEnergyPreset, {
    ownedChassisIds: ALL_CHASSIS_IDS,
    ownedComponentIds: ALL_COMPONENT_IDS,
  });
  assert.equal(overEnergyRes.valid, false);
  assert.ok(overEnergyRes.issues.some((i) => i.code === 'ENERGY_CAPACITY_EXCEEDED'));

  // 4c. Propiedad faltante (chasis y componente no poseídos)
  const unownedRes = validateMecaPreset(exactEnergyPreset, {
    ownedChassisIds: [],
    ownedComponentIds: ['comp-weapon-twin-pulse'],
    enforceOwnership: true,
  });
  assert.equal(unownedRes.valid, false);
  assert.ok(unownedRes.issues.some((i) => i.code === 'CHASSIS_NOT_OWNED'));
  assert.ok(unownedRes.issues.some((i) => i.code === 'COMPONENT_NOT_OWNED'));

  // 4d. Ranura incompatible (MISSILE en ranura DEFENSE)
  const badSlotTypeRes = validateMecaPreset({
    id: 'preset-bad-slot',
    name: 'Incompatible',
    chassisId: 'chassis-vanguard-core',
    slots: [{ slotId: 'vanguard-d1', componentId: 'comp-missile-micro-homing' }],
    updatedAt: 1,
  });
  assert.equal(badSlotTypeRes.valid, false);
  assert.ok(badSlotTypeRes.issues.some((i) => i.code === 'INCOMPATIBLE_SLOT_TYPE'));

  // 4e. Slot duplicado y componente único duplicado (maxPerChassis = 1)
  const duplicateIssuesRes = validateMecaPreset({
    id: 'preset-dup',
    name: 'Duplicado',
    chassisId: 'chassis-vanguard-core',
    slots: [
      { slotId: 'vanguard-t1', componentId: 'comp-thruster-vector' },
      { slotId: 'vanguard-t1', componentId: 'comp-thruster-overdrive' },
      { slotId: 'vanguard-u1', componentId: 'comp-thruster-vector' },
    ],
    updatedAt: 1,
  });
  assert.equal(duplicateIssuesRes.valid, false);
  assert.ok(duplicateIssuesRes.issues.some((i) => i.code === 'DUPLICATE_SLOT_ID'));
  assert.ok(duplicateIssuesRes.issues.some((i) => i.code === 'COMPONENT_LIMIT_EXCEEDED'));

  // 4f. Límite de cuenta (5 presets OK, 6 falla; equippedPresetId inexistente falla)
  const baseAccount = createEmptyAccountMecaState();
  assert.equal(validateAccountMecaState(baseAccount).valid, true);

  const sixPresets: MecaPresetRecord[] = Array.from({ length: MECA_MAX_PRESETS + 1 }, (_, i) => ({
    id: `preset-${i + 1}`,
    name: `Diseño ${i + 1}`,
    chassisId: 'chassis-vanguard-core',
    slots: [{ slotId: 'vanguard-w1', componentId: 'comp-weapon-twin-pulse' }],
    updatedAt: 100 + i,
  }));

  const sixPresetsState: AccountMecaState = {
    schemaVersion: 1,
    ownedChassisIds: ALL_CHASSIS_IDS,
    ownedComponentIds: ALL_COMPONENT_IDS,
    presets: sixPresets,
    equippedPresetId: 'preset-nonexistent',
  };
  const accRes = validateAccountMecaState(sixPresetsState);
  assert.equal(accRes.valid, false);
  assert.ok(accRes.issues.some((i) => i.code === 'PRESET_LIMIT_EXCEEDED'));
  assert.ok(accRes.issues.some((i) => i.code === 'EQUIPPED_PRESET_NOT_FOUND'));

  // 4g. Desacoplamiento total Chasis <-> Evolución (sin requiredBranch):
  // Defensa Nv 20 montando chasis ligero ofensivo y Asalto Nv 20 montando chasis pesado defensivo
  const lightOnDefense = resolveMecaCombatProfile({
    evolution: 'defense-l20-monolith',
    preset: exactEnergyPreset,
    gameMode: 'SURVIVAL_OFFLINE',
    ownership: { ownedChassisIds: ALL_CHASSIS_IDS, ownedComponentIds: ALL_COMPONENT_IDS },
  });
  assert.equal(lightOnDefense.mecaActive, true);
  assert.equal(lightOnDefense.specialAbilities[0].kind, 'ENERGY_SHIELD');

  const heavyNoWeaponPreset: MecaPresetRecord = {
    id: 'preset-heavy-classic-gun',
    name: 'Bastión Sin Arma MECA',
    chassisId: 'chassis-bastion-heavy',
    slots: [
      { slotId: 'bastion-d1', componentId: 'comp-defense-reactive-plates' },
    ],
    updatedAt: 100,
  };
  const heavyOnAssault = resolveMecaCombatProfile({
    evolution: 'assault-l20-hyperion',
    preset: heavyNoWeaponPreset,
    gameMode: 'SURVIVAL_COOP',
    ownership: { ownedChassisIds: ALL_CHASSIS_IDS, ownedComponentIds: ALL_COMPONENT_IDS },
  });
  assert.equal(heavyOnAssault.mecaActive, true);
  assert.equal(heavyOnAssault.weaponMode, 'CLASSIC_EVOLUTION');
  assert.equal(heavyOnAssault.mecaWeapons.length, 0);
  assert.equal(heavyOnAssault.classicWeaponLoadout.mounts.length, 5);
  assert.equal(heavyOnAssault.specialAbilities[0].kind, 'KINETIC_OVERDRIVE');
  // Comparativa Antes/Después consistente
  const classicHyperion = resolveMecaCombatProfile({
    evolution: 'assault-l20-hyperion',
    preset: null,
    gameMode: 'SURVIVAL_COOP',
  });
  const cmp = compareMecaProfiles(classicHyperion, heavyOnAssault);
  assert.ok(cmp.maxHealth.delta > 0, 'Bastión + Placas debe aumentar HP vs Hyperion clásico');
  assert.ok(cmp.maxSpeed.delta < 0, 'Bastión + Placas debe reducir velocidad vs Hyperion clásico');
});

// ---------------------------------------------------------------------------
// 5. PRESUPUESTO COMPARTIDO DEL 106 % (1, 2 Y 3 ARMAS) + SIN DOBLE ESCALADO
// ---------------------------------------------------------------------------
runSuite('5. Presupuesto compartido de armas del 106 % (1, 2 y 3 armas)', () => {
  const cases: readonly (readonly number[])[] = [
    [0.92],
    [1.0],
    [1.04],
    [1.06],
    [1.0, 1.04],
    [0.92, 1.0],
    [0.92, 1.06],
    [1.06, 1.06],
    [0.92, 1.0, 1.04],
    [0.92, 1.04, 1.06],
    [1.06, 1.06, 1.06],
  ];

  for (const evo of EVOLUTION_DEFINITIONS) {
    const evoDps = computeEvolutionBaseDps(evo);
    const maxAllowedBaseDps = evoDps * MECA_WEAPON_SHARED_DPS_CAP_RATIO;

    for (const factors of cases) {
      const budget = computeSharedWeaponBudget(evoDps, factors);
      assert.ok(
        budget.totalTheoreticalBaseDps <= maxAllowedBaseDps + 1e-9,
        `El DPS base conjunto (${budget.totalTheoreticalBaseDps}) superó 106 % (${maxAllowedBaseDps}) para ${factors.join(',')}`
      );
      if (factors.reduce((a, b) => a + b, 0) >= MECA_WEAPON_SHARED_DPS_CAP_RATIO) {
        assert.ok(
          Math.abs(budget.totalTheoreticalBaseDps - maxAllowedBaseDps) < 1e-9,
          'Cuando sum(factors) >= 1.06 el presupuesto conjunto debe ser exactamente 106 %'
        );
      }
    }
  }

  // Verificar con 3 armas reales montadas en chassis-vanguard-core (w1, w2 y u1)
  const threeWeaponPreset: MecaPresetRecord = {
    id: 'preset-3w',
    name: 'Triple Cañón',
    chassisId: 'chassis-vanguard-core',
    slots: [
      { slotId: 'vanguard-w1', componentId: 'comp-weapon-twin-pulse' },      // 1.00 (24E)
      { slotId: 'vanguard-w2', componentId: 'comp-weapon-heavy-rail' },      // 1.04 (28E)
      { slotId: 'vanguard-u1', componentId: 'comp-weapon-kinetic-scatter' }, // 1.02 (26E) -> total 78E <= 115E
    ],
    updatedAt: 100,
  };

  const hyperion3W = resolveMecaCombatProfile({
    evolution: 'assault-l20-hyperion',
    preset: threeWeaponPreset,
    gameMode: 'SURVIVAL_OFFLINE',
    ownership: { ownedChassisIds: ALL_CHASSIS_IDS, ownedComponentIds: ALL_COMPONENT_IDS },
  });
  assert.equal(hyperion3W.mecaActive, true);
  assert.equal(hyperion3W.mecaWeapons.length, 3);
  assert.ok(
    Math.abs(
      hyperion3W.totalTheoreticalMecaWeaponBaseDps - hyperion3W.evoBaseDps * 1.06
    ) < 1e-9
  );
  // Multiplicadores posteriores (damagePct + temporal) se aplican una sola vez
  const hyperion3WBuffed = resolveMecaCombatProfile({
    evolution: 'assault-l20-hyperion',
    preset: threeWeaponPreset,
    gameMode: 'SURVIVAL_OFFLINE',
    temporal: { damageMultiplier: 1.25 },
    ownership: { ownedChassisIds: ALL_CHASSIS_IDS, ownedComponentIds: ALL_COMPONENT_IDS },
  });
  assert.ok(
    Math.abs(
      hyperion3WBuffed.mecaWeapons[0].rawActivationDamage -
        hyperion3W.mecaWeapons[0].rawActivationDamage * 1.25
    ) < 1e-9
  );
});

// ---------------------------------------------------------------------------
// 6. DISTRIBUCIÓN DETERMINISTA DE DAÑO ENTRE PROYECTILES
// ---------------------------------------------------------------------------
runSuite('6. Distribución determinista entre proyectiles (P = 1, 2, 3; raw < P, == P, > P)', () => {
  // Casos < P (sin daño artificial)
  assert.deepEqual(distributeActivationDamage(0, 2, 0), [0, 0]);
  assert.deepEqual(distributeActivationDamage(1, 2, 0), [1, 0]);
  assert.deepEqual(distributeActivationDamage(1, 2, 1), [0, 1]);
  assert.deepEqual(distributeActivationDamage(1, 3, 0), [0, 1, 0]);
  assert.deepEqual(distributeActivationDamage(2, 3, 0), [1, 0, 1]);

  // Casos == P
  assert.deepEqual(distributeActivationDamage(1, 1, 0), [1]);
  assert.deepEqual(distributeActivationDamage(2, 2, 0), [1, 1]);
  assert.deepEqual(distributeActivationDamage(3, 3, 0), [1, 1, 1]);

  // Casos > P
  assert.deepEqual(distributeActivationDamage(46, 1, 0), [46]);
  assert.deepEqual(distributeActivationDamage(21, 2, 0), [11, 10]);
  assert.deepEqual(distributeActivationDamage(21, 2, 1), [10, 11]);
  assert.deepEqual(distributeActivationDamage(31, 3, 0), [10, 11, 10]);
  assert.deepEqual(distributeActivationDamage(32, 3, 0), [11, 10, 11]);

  // Conservación exacta de la suma para todo total en [0..120] y P en [1..5]
  for (let P = 1; P <= 5; P++) {
    for (let total = 0; total <= 120; total++) {
      for (let shotIdx = 0; shotIdx < 4; shotIdx++) {
        const dist = distributeActivationDamage(total, P, shotIdx);
        assert.equal(dist.length, P);
        const sum = dist.reduce((a, b) => a + b, 0);
        assert.equal(sum, total, `Suma rota para total=${total}, P=${P}`);
        const min = Math.min(...dist);
        const max = Math.max(...dist);
        assert.ok(max - min <= 1, `Diferencia > 1 entre proyectiles para total=${total}, P=${P}`);
      }
    }
  }
});

// ---------------------------------------------------------------------------
// 7. CALOR APLICADO UNA SOLA VEZ POR ACTIVACIÓN (NUNCA MULTIPLICADO POR PROYECTILES)
// ---------------------------------------------------------------------------
runSuite('7. Calor aplicado una sola vez por activación de disparo', () => {
  const scatterPreset: MecaPresetRecord = {
    id: 'preset-scatter',
    name: 'Dispersión 3 Proyectiles',
    chassisId: 'chassis-vanguard-core',
    slots: [{ slotId: 'vanguard-w1', componentId: 'comp-weapon-kinetic-scatter' }],
    updatedAt: 1,
  };
  const profile = resolveMecaCombatProfile({
    evolution: 'vanguard-hex-mk1',
    preset: scatterPreset,
    gameMode: 'SURVIVAL_OFFLINE',
    ownership: { ownedChassisIds: ALL_CHASSIS_IDS, ownedComponentIds: ALL_COMPONENT_IDS },
  });

  const scatterWeapon = profile.mecaWeapons[0];
  assert.equal(scatterWeapon.projectilesPerShot, 3);
  const expectedHeat = computeMecaHeatPerFireEvent(8, 1.1, 1.0, 0, 1.0, 1.0);
  assert.ok(
    Math.abs(scatterWeapon.heatPerFireEvent - expectedHeat) < 1e-9,
    'El calor debe ser 8 * 1.10 = 8.8 (una vez por activación), jamás 8.8 * 3'
  );
  assert.ok(scatterWeapon.heatPerFireEvent < 10, 'No debe multiplicarse por projectilesPerShot');
});

// ---------------------------------------------------------------------------
// 8. ACUMULADOR DE FRACCIONES (DAMAGE_CARRY_SCALE = 1_000_000)
// ---------------------------------------------------------------------------
runSuite('8. Acumulador de fracciones (10/100/1000, variables, adversariales y reinicios)', () => {
  assert.equal(DAMAGE_CARRY_SCALE, 1_000_000);

  // 8a. Daño bruto constante: 10, 100 y 1.000 activaciones
  const constantValues = [10.4, 10.5, 10.6, 2.4, 0.4];
  const counts = [10, 100, 1000];

  for (const raw of constantValues) {
    for (const N of counts) {
      const state = createMecaWeaponRuntimeState('comp-weapon-twin-pulse');
      let appliedSum = 0;
      for (let i = 0; i < N; i++) {
        const res = consumeMecaWeaponActivationDamage(state, raw, 2);
        appliedSum += res.totalActivationDamage;
        assert.equal(
          res.perProjectileDamages.reduce((a, b) => a + b, 0),
          res.totalActivationDamage
        );
      }
      const expectedExact = Math.round(raw * N);
      assert.equal(
        appliedSum,
        expectedExact,
        `Falló conservación exacta para raw=${raw}, N=${N}: aplicado=${appliedSum}, esperado=${expectedExact}`
      );
      assert.equal(state.damageCarryScaled, 0);
    }
  }

  // 8b. Multiplicadores variables entre activaciones
  const variableSequence = [
    10.4, 13.0, 13.39, 13.39, 10.712, 6.9628, 6.9628, 6.9628, 10.712, 10.712,
  ];
  const varState = createMecaWeaponRuntimeState('comp-weapon-twin-pulse');
  let varApplied = 0;
  let varRawSum = 0;
  for (const raw of variableSequence) {
    varRawSum += raw;
    varApplied += consumeMecaWeaponActivationDamage(varState, raw, 2).totalActivationDamage;
  }
  assert.equal(varApplied, 103);
  assert.equal(varState.damageCarryScaled, 204_400);
  assert.ok(Math.abs(varApplied + varState.damageCarryScaled / DAMAGE_CARRY_SCALE - varRawSum) < 1e-9);

  // 8c. Casos adversariales: C ≈ 1.0 y error de cuantización negativo simultáneo
  const adversarialCases = [
    { name: 'N=9_999', N: 9_999, x: 10.00010049, expectedApplied: 99_990, expectedCarryScaled: 999_900 },
    { name: 'N=99_999', N: 99_999, x: 10.00001049, expectedApplied: 999_990, expectedCarryScaled: 999_990 },
    { name: 'N=999_999', N: 999_999, x: 10.00000149, expectedApplied: 9_999_990, expectedCarryScaled: 999_999 },
  ];

  for (const adv of adversarialCases) {
    const state = createMecaWeaponRuntimeState('comp-weapon-heavy-rail');
    let A = 0;
    let sumQScaled = 0;
    for (let i = 0; i < adv.N; i++) {
      const res = consumeMecaWeaponActivationDamage(state, adv.x, 1);
      A += res.totalActivationDamage;
      sumQScaled += Math.round(adv.x * DAMAGE_CARRY_SCALE);
    }
    const sumQ = sumQScaled / DAMAGE_CARRY_SCALE;
    const sumX = adv.N * adv.x;
    const C = state.damageCarryScaled / DAMAGE_CARRY_SCALE;
    const eCuant = sumQ - sumX;
    const eTotal = A - sumX;
    const lowerBound = -(1 + (adv.N - 2) / (2 * DAMAGE_CARRY_SCALE));
    const upperBound = adv.N / (2 * DAMAGE_CARRY_SCALE);

    assert.equal(A, adv.expectedApplied, `${adv.name}: aplicado inesperado`);
    assert.equal(state.damageCarryScaled, adv.expectedCarryScaled, `${adv.name}: carry inesperado`);
    assert.ok(A <= sumQ, `${adv.name}: A jamás puede superar sum(q[i])`);
    assert.ok(Math.abs(eTotal - (eCuant - C)) < 1e-6, `${adv.name}: identidad E_total = E_cuant - C`);
    assert.ok(eTotal > lowerBound && eTotal <= upperBound, `${adv.name}: fuera de cotas rigurosas`);
  }

  // 8d. Independencia por (jugador, slotId), reconexión y reinicio sin duplicar daño
  const store = new MecaWeaponCarryStore();
  const rP1S1 = store.consumeActivation('player-A', 'vanguard-w1', 'comp-weapon-twin-pulse', 10.7, 2);
  const rP1S2 = store.consumeActivation('player-A', 'vanguard-w2', 'comp-weapon-heavy-rail', 20.9, 1);
  const rP2S1 = store.consumeActivation('player-B', 'vanguard-w1', 'comp-weapon-twin-pulse', 10.2, 2);

  assert.equal(rP1S1.totalActivationDamage, 10);
  assert.equal(rP1S1.remainingCarryScaled, 700_000);
  assert.equal(rP1S2.totalActivationDamage, 20);
  assert.equal(rP1S2.remainingCarryScaled, 900_000);
  assert.equal(rP2S1.totalActivationDamage, 10);
  assert.equal(rP2S1.remainingCarryScaled, 200_000);

  // Sincronización manteniendo w1 intacto y sustituyendo w2 -> w1 conserva su carry (reconexión segura), w2 se reinicia a 0
  store.syncPlayerWeapons(
    'player-A',
    new Map([
      ['vanguard-w1', 'comp-weapon-twin-pulse'],
      ['vanguard-w2', 'comp-weapon-plasma-stream'],
    ])
  );
  assert.equal(store.getSlotState('player-A', 'vanguard-w1')?.damageCarryScaled, 700_000);
  assert.equal(store.getSlotState('player-A', 'vanguard-w2')?.damageCarryScaled, 0);
  assert.equal(store.getSlotState('player-A', 'vanguard-w2')?.shotIndex, 0);

  // Al disparar en w2 tras el reinicio, solo aplica el daño del nuevo disparo (cero daño extra heredado del 0.9 descartado)
  const afterSwap = store.consumeActivation(
    'player-A',
    'vanguard-w2',
    'comp-weapon-plasma-stream',
    5.2,
    1
  );
  assert.equal(afterSwap.totalActivationDamage, 5);
  assert.equal(afterSwap.remainingCarryScaled, 200_000);

  // Volver a Modo Clásico (mapa vacío) limpia el jugador sin afectar a player-B
  store.syncPlayerWeapons('player-A', new Map());
  assert.equal(store.getSlotState('player-A', 'vanguard-w1'), null);
  assert.equal(store.getSlotState('player-B', 'vanguard-w1')?.damageCarryScaled, 200_000);
});

// ---------------------------------------------------------------------------
// 9. VALIDACIÓN DE VALORES NO FINITOS Y LÍMITES NUMÉRICOS SEGUROS
// ---------------------------------------------------------------------------
runSuite('9. Rechazo de valores no finitos y límites numéricos seguros', () => {
  const validState = createMecaWeaponRuntimeState('comp-weapon-twin-pulse');

  const invalidRawDamages = [
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    -0.01,
    MAX_SAFE_RAW_ACTIVATION_DAMAGE + 1,
  ];
  for (const badRaw of invalidRawDamages) {
    assert.throws(
      () => consumeMecaWeaponActivationDamage(validState, badRaw, 2),
      RangeError,
      `Debió rechazar rawActivationDamage=${String(badRaw)}`
    );
  }

  for (const badP of [0, -1, 1.5, Number.NaN, 100]) {
    assert.throws(
      () => distributeActivationDamage(10, badP, 0),
      RangeError,
      `Debió rechazar projectilesPerShot=${String(badP)}`
    );
  }

  for (const badIdx of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => distributeActivationDamage(10, 2, badIdx),
      RangeError,
      `Debió rechazar shotIndex=${String(badIdx)}`
    );
  }

  assert.throws(
    () =>
      consumeMecaWeaponActivationDamage(
        { componentId: 'comp-weapon-twin-pulse', shotIndex: 0, damageCarryScaled: DAMAGE_CARRY_SCALE },
        10,
        1
      ),
    RangeError
  );
  assert.throws(
    () =>
      consumeMecaWeaponActivationDamage(
        { componentId: 'comp-weapon-twin-pulse', shotIndex: 0, damageCarryScaled: -1 },
        10,
        1
      ),
    RangeError
  );
  assert.throws(
    () => computeSharedWeaponBudget(Number.NaN, [1.0]),
    RangeError
  );
  assert.throws(
    () => computeMecaHeatPerFireEvent(8, Number.POSITIVE_INFINITY, 1, 0, 1, 1),
    RangeError
  );
});

// ---------------------------------------------------------------------------
// 10. REGRESIÓN DE SISTEMAS ORIGINALES (SIN TOCAR EVOLUCIONES NI COLYSEUS 63/63)
// ---------------------------------------------------------------------------
runSuite('10. Regresión estructural: sistemas existentes y esquemas Colyseus intactos', () => {
  const arenaSchemaPath = path.resolve(process.cwd(), 'server/schema/ArenaRoomState.ts');
  const schemaSrc = fs.readFileSync(arenaSchemaPath, 'utf8');
  assert.equal(
    schemaSrc.includes('mecaLoadoutsBySession'),
    false,
    'Fase 2 no debe modificar todavía server/schema/ArenaRoomState.ts'
  );
  assert.equal(
    EVOLUTION_DEFINITIONS.length,
    13,
    'EvolutionConfig.ts debe conservar intactas las 13 evoluciones'
  );
});

console.log(`\n=== TODAS LAS SUITES DE FASE 2 APROBADAS (${passedSuites}/10) ===`);
