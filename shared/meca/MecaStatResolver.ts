/**
 * Resolutor puro de estadísticas de combate de MECA UNION (Fase 2).
 *
 * Pipeline determinista de 5 capas sin mutación acumulativa ni duplicación de bonos:
 *   Capa 1 — Evolución real intacta (`EvolutionConfig.ts` + `WeaponHeatConfig.ts`).
 *   Capa 2 — Chasis físico MECA (exclusivamente deltas estructurales; nunca daño/cadencia/calor).
 *   Capa 3 — Componentes MECA instalados (sumados aditivamente una vez con topes duros).
 *   Capa 4 — Cosméticos permanentes validados (`ValidatedCosmeticLoadoutBonuses`, 1 sola vez).
 *   Capa 5 — Efectos temporales de partida (`[ESPACIO]`, `[1]/[2]`, orbes, 1 sola vez).
 *
 * Garantías críticas:
 * - Si `!isMecaEnabledForMode(gameMode)` o `preset === null`, devuelve Modo Clásico 100 % idéntico
 *   al sistema actual para cualquiera de las 13 evoluciones.
 * - Classic Arena PVP y Medieval Arena PVP siempre fuerzan Modo Clásico.
 */

import { EVOLUTION_DEFINITIONS } from '../config/EvolutionConfig';
import {
  MECA_COMBINED_BALANCE_CAPS,
  MECA_GLOBAL_MAX_DR_NO_ENERGY_SHIELD,
  MECA_GLOBAL_MAX_DR_WITH_ENERGY_SHIELD,
  MECA_GLOBAL_MAX_SPEED_MULTIPLIER,
  MECA_SUBSYSTEM_COMBINED_DPS_CAP_RATIO,
} from '../config/MecaCatalogConfig';
import { resolveThermalConfigForEvolution } from '../config/WeaponHeatConfig';
import type { EvolutionDefinitionSpec } from '../types/SimulationTypes';
import {
  computeEffectiveCooldownMs,
  computeEvolutionBaseDps,
  computeEvolutionPowerRatio,
  computeMecaHeatPerFireEvent,
  computeSharedWeaponBudget,
} from './MecaDamageMath';
import { resolveMecaGeometry } from './MecaGeometryResolver';
import {
  isMecaEnabledForMode,
  type MecaAppliedDeltasSummary,
  type MecaCosmeticModifiersInput,
  type MecaGameMode,
  type MecaPresetRecord,
  type MecaResolvedCombatProfile,
  type MecaResolvedSubsystemEntry,
  type MecaResolvedWeaponEntry,
  type MecaStatComparisonSnapshot,
  type MecaTemporalModifiers,
} from './MecaTypes';
import { validateMecaPreset, type ValidateMecaPresetOptions } from './MecaValidator';

export const NEUTRAL_COSMETIC_MODIFIERS: MecaCosmeticModifiersInput = {
  bonusMaxHp: 0,
  damageMultiplier: 1,
  speedMultiplier: 1,
  heatMultiplier: 1,
  fireRateMultiplier: 1,
  projectileSpeedMultiplier: 1,
  bonusShield: 0,
};

export interface ResolveMecaCombatProfileInput {
  readonly evolution: EvolutionDefinitionSpec | string;
  readonly preset: MecaPresetRecord | null;
  readonly gameMode: MecaGameMode;
  readonly cosmetics?: MecaCosmeticModifiersInput | null;
  readonly temporal?: MecaTemporalModifiers | null;
  readonly ownership?: ValidateMecaPresetOptions;
}

const ZERO_APPLIED_DELTAS: MecaAppliedDeltasSummary = {
  hpPct: 0,
  hpFlat: 0,
  shieldFlat: 0,
  armorPct: 0,
  speedPct: 0,
  accelPct: 0,
  turnLerpPct: 0,
  damagePct: 0,
  fireRatePct: 0,
  heatPct: 0,
  coolingPct: 0,
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function safeFinite(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function resolveEvolutionSpec(
  evolution: EvolutionDefinitionSpec | string
): EvolutionDefinitionSpec {
  if (typeof evolution !== 'string') {
    return evolution;
  }
  const found = EVOLUTION_DEFINITIONS.find((def) => def.id === evolution);
  if (!found) {
    throw new RangeError(`Evolución desconocida: ${evolution}`);
  }
  return found;
}

function buildClassicProfile(
  evo: EvolutionDefinitionSpec,
  cosmetic: MecaCosmeticModifiersInput,
  temporal: MecaTemporalModifiers,
  validationIssues: MecaResolvedCombatProfile['validationIssues']
): MecaResolvedCombatProfile {
  const thermal = resolveThermalConfigForEvolution(evo.branch, evo.requiredLevel);
  const evoBaseDps = computeEvolutionBaseDps(evo);
  const evoPowerRatio = computeEvolutionPowerRatio(evo);

  const tempDamageMult = Math.max(0, safeFinite(temporal.damageMultiplier, 1));
  const tempFireRateMult = Math.max(0.1, safeFinite(temporal.fireRateMultiplier, 1));
  const tempSpeedMult = Math.max(0.1, safeFinite(temporal.speedMultiplier, 1));
  const tempHeatMult = Math.max(0, safeFinite(temporal.heatMultiplier, 1));
  const tempCoolingMult = Math.max(0.1, safeFinite(temporal.coolingMultiplier, 1));
  const tempDr = clamp(safeFinite(temporal.temporalDamageReduction, 0), 0, 0.9);
  const drCap = temporal.energyShieldActive
    ? MECA_GLOBAL_MAX_DR_WITH_ENERGY_SHIELD
    : MECA_GLOBAL_MAX_DR_NO_ENERGY_SHIELD;

  const maxHealth = Math.round(evo.maxHealth + cosmetic.bonusMaxHp);
  const baseShield = Math.max(0, Math.round(cosmetic.bonusShield));
  const baseMaxSpeed = evo.movement.maxSpeed * cosmetic.speedMultiplier;
  const effectiveMaxSpeed = Math.min(
    baseMaxSpeed * tempSpeedMult,
    evo.movement.maxSpeed * MECA_GLOBAL_MAX_SPEED_MULTIPLIER
  );

  const classicEffectiveDamagePerProjectile = Math.round(
    evo.weaponLoadout.projectileSpec.damage *
      cosmetic.damageMultiplier *
      tempDamageMult
  );
  const classicEffectiveMountCooldownsMs = evo.weaponLoadout.mounts.map((mount) =>
    computeEffectiveCooldownMs(
      mount.cooldownMs,
      0,
      cosmetic.fireRateMultiplier,
      tempFireRateMult
    )
  );
  const classicHeatPerFireEvent =
    thermal.heatPerShotAction * cosmetic.heatMultiplier * tempHeatMult;

  // En Modo Clásico con multiplicadores temporales neutros, devolvemos exactamente `thermal` original.
  const resolvedThermal =
    tempCoolingMult === 1 && tempHeatMult === 1 && cosmetic.heatMultiplier === 1
      ? thermal
      : {
          ...thermal,
          heatPerShotAction: classicHeatPerFireEvent,
          coolingRatePerSecond: thermal.coolingRatePerSecond * tempCoolingMult,
        };

  return {
    mecaActive: false,
    renderMode: 'CLASSIC_EVOLUTION',
    weaponMode: 'CLASSIC_EVOLUTION',
    evolutionId: evo.id,
    evolutionBranch: evo.branch,
    evolutionLevel: evo.requiredLevel,
    presetId: null,
    chassisId: null,
    validationIssues,
    evoBaseDps,
    evoPowerRatio,
    sharedWeaponBudgetFactor: 1,
    totalTheoreticalMecaWeaponBaseDps: 0,
    maxHealth,
    baseShield,
    armorDamageReduction: 0,
    effectiveCombinedDamageReduction: Math.min(drCap, tempDr),
    movement: {
      maxSpeed: baseMaxSpeed,
      acceleration: evo.movement.acceleration,
      drag: evo.movement.drag,
      hullTurnLerp: evo.movement.hullTurnLerp,
    },
    effectiveMaxSpeed,
    thermal: resolvedThermal,
    classicWeaponLoadout: evo.weaponLoadout,
    classicEffectiveDamagePerProjectile,
    classicEffectiveMountCooldownsMs,
    classicHeatPerFireEvent,
    mecaWeapons: [],
    activeSubsystems: [],
    specialAbilities: evo.specialAbilities,
    geometry: resolveMecaGeometry(evo, null),
    appliedDeltas: ZERO_APPLIED_DELTAS,
    energyUsed: 0,
    energyCapacity: 0,
  };
}

/**
 * Resuelve de forma determinista el perfil completo de combate para una evolución,
 * un preset opcional de MECA UNION, un modo de juego, cosméticos y temporales.
 */
export function resolveMecaCombatProfile(
  input: ResolveMecaCombatProfileInput
): MecaResolvedCombatProfile {
  const evo = resolveEvolutionSpec(input.evolution);
  const cosmetic = input.cosmetics ?? NEUTRAL_COSMETIC_MODIFIERS;
  const temporal = input.temporal ?? {};

  // Compuerta estricta de aislamiento de modos y Modo Clásico
  if (!isMecaEnabledForMode(input.gameMode) || !input.preset) {
    return buildClassicProfile(evo, cosmetic, temporal, []);
  }

  const validation = validateMecaPreset(input.preset, input.ownership);
  if (!validation.valid || !validation.chassis) {
    // Fallo seguro determinista: si el preset es inválido, cae limpiamente a Modo Clásico
    return buildClassicProfile(evo, cosmetic, temporal, validation.issues);
  }

  const chassis = validation.chassis;
  const installed = validation.installedEntries;
  const caps = MECA_COMBINED_BALANCE_CAPS;
  const thermalBase = resolveThermalConfigForEvolution(evo.branch, evo.requiredLevel);

  // Acumulación aditiva ÚNICA de Capa 2 (Chasis: solo estructural) + Capa 3 (Componentes)
  let rawHpPct = chassis.structuralDeltas.hpPct;
  let rawHpFlat = chassis.structuralDeltas.hpFlat;
  let rawShieldFlat = chassis.structuralDeltas.shieldFlat;
  let rawArmorPct = chassis.structuralDeltas.armorPct;
  let rawSpeedPct = chassis.structuralDeltas.speedPct;
  let rawAccelPct = chassis.structuralDeltas.accelPct;
  let rawTurnLerpPct = chassis.structuralDeltas.turnLerpPct;

  // Atributos ofensivos/térmicos: SOLO desde Componentes (nunca desde el chasis)
  let rawDamagePct = 0;
  let rawFireRatePct = 0;
  let rawHeatPct = 0;
  let rawCoolingPct = 0;

  for (const { component } of installed) {
    const d = component.statDeltas;
    rawHpPct += d.hpPct ?? 0;
    rawHpFlat += d.hpFlat ?? 0;
    rawShieldFlat += d.shieldFlat ?? 0;
    rawArmorPct += d.armorPct ?? 0;
    rawSpeedPct += d.speedPct ?? 0;
    rawAccelPct += d.accelPct ?? 0;
    rawTurnLerpPct += d.turnLerpPct ?? 0;
    rawDamagePct += d.damagePct ?? 0;
    rawFireRatePct += d.fireRatePct ?? 0;
    rawHeatPct += d.heatPct ?? 0;
    rawCoolingPct += d.coolingPct ?? 0;
  }

  const appliedDeltas: MecaAppliedDeltasSummary = {
    hpPct: clamp(rawHpPct, caps.hpPct.min, caps.hpPct.max),
    hpFlat: clamp(rawHpFlat, caps.hpFlat.min, caps.hpFlat.max),
    shieldFlat: clamp(rawShieldFlat, caps.shieldFlat.min, caps.shieldFlat.max),
    armorPct: clamp(rawArmorPct, caps.armorPct.min, caps.armorPct.max),
    speedPct: clamp(rawSpeedPct, caps.speedPct.min, caps.speedPct.max),
    accelPct: clamp(rawAccelPct, caps.accelPct.min, caps.accelPct.max),
    turnLerpPct: clamp(rawTurnLerpPct, caps.turnLerpPct.min, caps.turnLerpPct.max),
    damagePct: clamp(rawDamagePct, caps.damagePct.min, caps.damagePct.max),
    fireRatePct: clamp(rawFireRatePct, caps.fireRatePct.min, caps.fireRatePct.max),
    heatPct: clamp(rawHeatPct, caps.heatPct.min, caps.heatPct.max),
    coolingPct: clamp(rawCoolingPct, caps.coolingPct.min, caps.coolingPct.max),
  };

  const tempDamageMult = Math.max(0, safeFinite(temporal.damageMultiplier, 1));
  const tempFireRateMult = Math.max(0.1, safeFinite(temporal.fireRateMultiplier, 1));
  const tempSpeedMult = Math.max(0.1, safeFinite(temporal.speedMultiplier, 1));
  const tempHeatMult = Math.max(0, safeFinite(temporal.heatMultiplier, 1));
  const tempCoolingMult = Math.max(0.1, safeFinite(temporal.coolingMultiplier, 1));
  const tempDr = clamp(safeFinite(temporal.temporalDamageReduction, 0), 0, 0.9);
  const drCap = temporal.energyShieldActive
    ? MECA_GLOBAL_MAX_DR_WITH_ENERGY_SHIELD
    : MECA_GLOBAL_MAX_DR_NO_ENERGY_SHIELD;

  // Capa 1 -> 2 -> 3 -> 4 -> 5: Salud, Escudo, Armadura y Movimiento
  const maxHealth = Math.round(
    evo.maxHealth * (1 + appliedDeltas.hpPct) +
      appliedDeltas.hpFlat +
      cosmetic.bonusMaxHp
  );
  const baseShield = Math.max(
    0,
    Math.round(appliedDeltas.shieldFlat + cosmetic.bonusShield)
  );
  const armorDamageReduction = appliedDeltas.armorPct;
  const effectiveCombinedDamageReduction = Math.min(
    drCap,
    armorDamageReduction + tempDr
  );

  const baseMaxSpeed =
    evo.movement.maxSpeed * (1 + appliedDeltas.speedPct) * cosmetic.speedMultiplier;
  const effectiveMaxSpeed = Math.min(
    baseMaxSpeed * tempSpeedMult,
    evo.movement.maxSpeed * MECA_GLOBAL_MAX_SPEED_MULTIPLIER
  );
  const movement = {
    maxSpeed: baseMaxSpeed,
    acceleration: evo.movement.acceleration * (1 + appliedDeltas.accelPct),
    drag: evo.movement.drag,
    hullTurnLerp: clamp(
      evo.movement.hullTurnLerp * (1 + appliedDeltas.turnLerpPct),
      caps.minHullTurnLerp,
      caps.maxHullTurnLerp
    ),
  };

  // Geometría y puntos de montaje 1:1
  const geometry = resolveMecaGeometry(evo, chassis, installed);
  const evoBaseDps = computeEvolutionBaseDps(evo);
  const evoPowerRatio = computeEvolutionPowerRatio(evo);

  // Separación Arma Original (Caso A) vs Armas MECA (Caso B)
  const installedWeapons = installed.filter(
    (entry) => entry.component.slotType === 'WEAPON' && entry.component.weaponSpec
  );
  const weaponMode =
    installedWeapons.length > 0 ? 'MECA_OVERRIDE' : 'CLASSIC_EVOLUTION';

  const classicEffectiveDamagePerProjectile = Math.round(
    evo.weaponLoadout.projectileSpec.damage *
      (1 + appliedDeltas.damagePct) *
      cosmetic.damageMultiplier *
      tempDamageMult
  );
  const classicEffectiveMountCooldownsMs = evo.weaponLoadout.mounts.map((mount) =>
    computeEffectiveCooldownMs(
      mount.cooldownMs,
      appliedDeltas.fireRatePct,
      cosmetic.fireRateMultiplier,
      tempFireRateMult
    )
  );
  const classicHeatPerFireEvent = Math.max(
    caps.minHeatPerFireEvent,
    thermalBase.heatPerShotAction *
      (1 + appliedDeltas.heatPct) *
      cosmetic.heatMultiplier *
      tempHeatMult
  );

  let sharedWeaponBudgetFactor = 1;
  let totalTheoreticalMecaWeaponBaseDps = 0;
  const mecaWeapons: MecaResolvedWeaponEntry[] = [];

  if (installedWeapons.length > 0) {
    const budget = computeSharedWeaponBudget(
      evoBaseDps,
      installedWeapons.map((entry) => entry.component.weaponSpec!.dpsBudgetFactor)
    );
    sharedWeaponBudgetFactor = budget.sharedBudgetFactor;
    totalTheoreticalMecaWeaponBaseDps = budget.totalTheoreticalBaseDps;

    const mountBySlotId = new Map(geometry.weaponMounts.map((m) => [m.slotId, m]));

    for (let i = 0; i < installedWeapons.length; i++) {
      const { slot, component } = installedWeapons[i];
      const spec = component.weaponSpec!;
      const weaponBaseDps = budget.perWeaponBaseDps[i];
      const finalCooldownMs = computeEffectiveCooldownMs(
        spec.baseCooldownMs,
        appliedDeltas.fireRatePct,
        cosmetic.fireRateMultiplier,
        tempFireRateMult
      );
      const rawActivationDamage =
        weaponBaseDps *
        (spec.baseCooldownMs / 1000) *
        (1 + appliedDeltas.damagePct) *
        cosmetic.damageMultiplier *
        tempDamageMult;
      const heatPerFireEvent = computeMecaHeatPerFireEvent(
        thermalBase.heatPerShotAction,
        spec.heatFactor,
        sharedWeaponBudgetFactor,
        appliedDeltas.heatPct,
        cosmetic.heatMultiplier,
        tempHeatMult
      );

      mecaWeapons.push({
        slotId: slot.slotId,
        componentId: component.id,
        name: component.name,
        mount: mountBySlotId.get(slot.slotId)!,
        dpsBudgetFactor: spec.dpsBudgetFactor,
        sharedBudgetFactor: sharedWeaponBudgetFactor,
        weaponBaseDps,
        baseCooldownMs: spec.baseCooldownMs,
        finalCooldownMs,
        projectilesPerShot: spec.projectilesPerShot,
        spreadAngleRad: spec.spreadAngleRad,
        rawActivationDamage,
        previewActivationDamage: Math.max(0, Math.round(rawActivationDamage)),
        heatPerFireEvent,
        projectileSpec: {
          ...spec.projectileSpec,
          speed: Math.round(
            spec.projectileSpec.speed * cosmetic.projectileSpeedMultiplier
          ),
        },
      });
    }
  }

  // Subsistemas autónomos (tope combinado <= 26 % de evoBaseDps, sin doble escalado)
  const subsystemEntries = installed.filter((entry) => entry.component.subsystemBehavior);
  const totalRawSubsystemShare = subsystemEntries.reduce(
    (sum, entry) => sum + Math.max(0, entry.component.subsystemBehavior!.dpsShareOfEvo),
    0
  );
  const subsystemCapScale =
    totalRawSubsystemShare > MECA_SUBSYSTEM_COMBINED_DPS_CAP_RATIO
      ? MECA_SUBSYSTEM_COMBINED_DPS_CAP_RATIO / totalRawSubsystemShare
      : 1;

  const activeSubsystems: MecaResolvedSubsystemEntry[] = subsystemEntries.map(
    ({ slot, component }) => {
      const behavior = component.subsystemBehavior!;
      const effectiveShare = behavior.dpsShareOfEvo * subsystemCapScale;
      const baseDamagePerHit =
        effectiveShare > 0
          ? Math.max(
              1,
              Math.round(
                (evoBaseDps * effectiveShare * (behavior.cooldownMs / 1000)) /
                  Math.max(1, behavior.hitsPerActivation)
              )
            )
          : 0;

      return {
        slotId: slot.slotId,
        componentId: component.id,
        name: component.name,
        kind: behavior.kind,
        cooldownMs: behavior.cooldownMs,
        rangePx: behavior.rangePx,
        dpsShareOfEvo: behavior.dpsShareOfEvo,
        effectiveDpsShare: effectiveShare,
        hitsPerActivation: behavior.hitsPerActivation,
        baseDamagePerHit,
        maxActiveEntities: behavior.maxActiveEntities,
      };
    }
  );

  const primaryHeatDisplay =
    mecaWeapons.length > 0 ? mecaWeapons[0].heatPerFireEvent : classicHeatPerFireEvent;
  const resolvedThermal = {
    ...thermalBase,
    heatPerShotAction: primaryHeatDisplay,
    coolingRatePerSecond:
      thermalBase.coolingRatePerSecond *
      (1 + appliedDeltas.coolingPct) *
      tempCoolingMult,
  };

  return {
    mecaActive: true,
    renderMode: 'MECA_MODULAR',
    weaponMode,
    evolutionId: evo.id,
    evolutionBranch: evo.branch,
    evolutionLevel: evo.requiredLevel,
    presetId: input.preset.id,
    chassisId: chassis.id,
    validationIssues: [],
    evoBaseDps,
    evoPowerRatio,
    sharedWeaponBudgetFactor,
    totalTheoreticalMecaWeaponBaseDps,
    maxHealth,
    baseShield,
    armorDamageReduction,
    effectiveCombinedDamageReduction,
    movement,
    effectiveMaxSpeed,
    thermal: resolvedThermal,
    classicWeaponLoadout: evo.weaponLoadout,
    classicEffectiveDamagePerProjectile,
    classicEffectiveMountCooldownsMs,
    classicHeatPerFireEvent,
    mecaWeapons,
    activeSubsystems,
    specialAbilities: evo.specialAbilities,
    geometry,
    appliedDeltas,
    energyUsed: validation.energyUsed,
    energyCapacity: validation.energyCapacity,
  };
}

/**
 * Compara dos perfiles resueltos (Antes vs Después) para la tabla comparativa del Constructor.
 */
export function compareMecaProfiles(
  before: MecaResolvedCombatProfile,
  after: MecaResolvedCombatProfile
): MecaStatComparisonSnapshot {
  const beforeDps =
    before.weaponMode === 'MECA_OVERRIDE'
      ? before.totalTheoreticalMecaWeaponBaseDps
      : before.evoBaseDps;
  const afterDps =
    after.weaponMode === 'MECA_OVERRIDE'
      ? after.totalTheoreticalMecaWeaponBaseDps
      : after.evoBaseDps;

  const metric = (b: number, a: number) => ({
    before: b,
    after: a,
    delta: Number((a - b).toFixed(4)),
  });

  return {
    maxHealth: metric(before.maxHealth, after.maxHealth),
    baseShield: metric(before.baseShield, after.baseShield),
    armorPct: metric(before.armorDamageReduction, after.armorDamageReduction),
    maxSpeed: metric(before.movement.maxSpeed, after.movement.maxSpeed),
    acceleration: metric(before.movement.acceleration, after.movement.acceleration),
    theoreticalBaseDps: metric(beforeDps, afterDps),
    coolingPerSecond: metric(
      before.thermal.coolingRatePerSecond,
      after.thermal.coolingRatePerSecond
    ),
    collisionRadiusPx: metric(
      before.geometry.collisionRadiusPx,
      after.geometry.collisionRadiusPx
    ),
    energyUsed: metric(before.energyUsed, after.energyUsed),
    energyCapacity: metric(before.energyCapacity, after.energyCapacity),
  };
}
