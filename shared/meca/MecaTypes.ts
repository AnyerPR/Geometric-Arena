/**
 * Tipos puros y contratos compartidos de MECA UNION (Fase 2).
 *
 * REGLA ESTRICTA:
 * - 100% libre de Phaser, React, DOM, Colyseus y Firebase.
 * - No reemplaza ni modifica el sistema actual de 13 evoluciones.
 * - El chasis y los componentes nunca restringen ni dependen de la rama de evolución.
 */

import type {
  EvolutionAbilitySpec,
  EvolutionBranch,
  EvolutionDefinitionSpec,
  GeometricHullSpec,
  MovementStatsConfig,
  ProjectileConfigSpec,
  Vector2D,
  WeaponHeatConfigSpec,
  WeaponMountSpec,
} from '../types/SimulationTypes';

export type MecaSlotType =
  | 'WEAPON'
  | 'THRUSTER'
  | 'ELECTRIC'
  | 'MISSILE'
  | 'TURRET'
  | 'DEFENSE'
  | 'SPECIAL'
  | 'UNIVERSAL';

export const MECA_SLOT_TYPES: readonly MecaSlotType[] = [
  'WEAPON',
  'THRUSTER',
  'ELECTRIC',
  'MISSILE',
  'TURRET',
  'DEFENSE',
  'SPECIAL',
  'UNIVERSAL',
] as const;

export type MecaRarity = 'ESTÁNDAR' | 'RARO' | 'ÉPICO' | 'LEGENDARIO';

/**
 * Etiqueta descriptiva de afinidad táctica entre chasis y componentes.
 * Es puramente informativa y de sinergia en catálogo/UI; jamás bloquea instalación ni rama de evolución.
 */
export type MecaAffinityTag =
  | 'MOBILITY'
  | 'FIREPOWER'
  | 'ARMOR'
  | 'TACTICAL'
  | 'ENERGY';

export type MecaGameMode =
  | 'SURVIVAL_OFFLINE'
  | 'SURVIVAL_COOP'
  | 'CLASSIC_PVP_ONLINE'
  | 'CLASSIC_PVP_CPU'
  | 'MEDIEVAL_PVP_ONLINE'
  | 'MEDIEVAL_TRAINING';

export function isMecaEnabledForMode(mode: MecaGameMode): boolean {
  return mode === 'SURVIVAL_OFFLINE' || mode === 'SURVIVAL_COOP';
}

export interface NormalizedPoint2D {
  readonly x: number; // Coordenada local normalizada al radio del casco ([-1.0 .. +1.0])
  readonly y: number; // Coordenada local normalizada al radio del casco ([-1.0 .. +1.0])
}

/**
 * Deltas estructurales permitidos exclusivamente en un Chasis físico.
 * El chasis NUNCA modifica daño, cadencia, calor ni enfriamiento.
 */
export interface MecaChassisStructuralDeltas {
  readonly hpPct: number;       // [-0.08 .. +0.10]
  readonly hpFlat: number;      // [0 .. +20]
  readonly shieldFlat: number;  // [0 .. +15]
  readonly armorPct: number;    // [0 .. +0.08]
  readonly speedPct: number;    // [-0.06 .. +0.06]
  readonly accelPct: number;    // [-0.08 .. +0.08]
  readonly turnLerpPct: number; // [-0.10 .. +0.10]
}

export interface MecaChassisSlotSpec {
  readonly slotId: string;
  readonly slotType: MecaSlotType;
  readonly mountOffsetNorm: NormalizedPoint2D;
  readonly mountAngleOffsetRad: number;
  readonly visualLayer: 'UNDER' | 'MID' | 'OVER';
}

export interface MecaChassisGeometrySpec {
  readonly baseHullRadiusPx: number;
  readonly hullPolygonNorm: readonly NormalizedPoint2D[];
  readonly innerCorePolygonNorm: readonly NormalizedPoint2D[];
  readonly armorPlatePolygonsNorm: readonly (readonly NormalizedPoint2D[])[];
}

export interface MecaChassisDefinition {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly rarity: MecaRarity;
  readonly affinity: MecaAffinityTag;
  readonly priceEstelas: number;
  readonly energyCapacity: number;
  readonly structuralDeltas: MecaChassisStructuralDeltas;
  readonly geometry: MecaChassisGeometrySpec;
  readonly slots: readonly MecaChassisSlotSpec[];
}

export interface MecaComponentStatDeltas {
  readonly hpPct?: number;
  readonly hpFlat?: number;
  readonly shieldFlat?: number;
  readonly armorPct?: number;
  readonly speedPct?: number;
  readonly accelPct?: number;
  readonly turnLerpPct?: number;
  readonly damagePct?: number;
  readonly fireRatePct?: number;
  readonly heatPct?: number;
  readonly coolingPct?: number;
}

export interface MecaWeaponOverrideSpec {
  readonly dpsBudgetFactor: number;    // [0.92 .. 1.06]
  readonly baseCooldownMs: number;     // >= 140 ms
  readonly projectilesPerShot: number; // >= 1 (1..3)
  readonly spreadAngleRad: number;
  readonly heatFactor: number;         // [0.85 .. 1.35]
  readonly barrelLengthNorm: number;
  readonly barrelWidthNorm: number;
  readonly recoilDistancePx: number;
  readonly projectileSpec: Omit<ProjectileConfigSpec, 'damage'>;
}

export type MecaSubsystemKind =
  | 'ELECTRIC_ARC'
  | 'HOMING_MISSILE'
  | 'AUTO_TURRET'
  | 'THRUSTER_VFX'
  | 'REACTIVE_ARMOR'
  | 'COOLING_CORE';

export interface MecaSubsystemBehaviorSpec {
  readonly kind: MecaSubsystemKind;
  readonly cooldownMs: number;
  readonly rangePx: number;
  readonly dpsShareOfEvo: number;     // 0 para utilidad/defensa; [0.10 .. 0.16] para ofensivos
  readonly hitsPerActivation: number; // >= 1
  readonly maxActiveEntities: number; // Tope duro por jugador
}

export interface MecaComponentDefinition {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly rarity: MecaRarity;
  readonly affinity: MecaAffinityTag;
  readonly slotType: MecaSlotType;
  readonly allowedInUniversalSlot: boolean;
  readonly maxPerChassis: number;
  readonly priceEstelas: number;
  readonly energyCost: number;
  readonly statDeltas: MecaComponentStatDeltas;
  readonly weaponSpec?: MecaWeaponOverrideSpec;
  readonly subsystemBehavior?: MecaSubsystemBehaviorSpec;
  readonly visualModuleId: string;
}

export interface MecaPresetSlotEntry {
  readonly slotId: string;
  readonly componentId: string;
}

export interface MecaPresetRecord {
  readonly id: string;
  readonly name: string;
  readonly chassisId: string;
  readonly slots: readonly MecaPresetSlotEntry[];
  readonly updatedAt: number;
}

export interface AccountMecaState {
  readonly schemaVersion: 1;
  readonly ownedChassisIds: readonly string[];
  readonly ownedComponentIds: readonly string[];
  readonly presets: readonly MecaPresetRecord[];
  readonly equippedPresetId: string | null;
}

export type MecaValidationErrorCode =
  | 'INVALID_PRESET_ID'
  | 'INVALID_PRESET_NAME'
  | 'UNKNOWN_CHASSIS'
  | 'CHASSIS_NOT_OWNED'
  | 'UNKNOWN_SLOT_ID'
  | 'DUPLICATE_SLOT_ID'
  | 'UNKNOWN_COMPONENT'
  | 'COMPONENT_NOT_OWNED'
  | 'INCOMPATIBLE_SLOT_TYPE'
  | 'COMPONENT_LIMIT_EXCEEDED'
  | 'ENERGY_CAPACITY_EXCEEDED'
  | 'INVALID_NUMERIC_VALUE'
  | 'PRESET_LIMIT_EXCEEDED'
  | 'DUPLICATE_PRESET_ID'
  | 'EQUIPPED_PRESET_NOT_FOUND';

export interface MecaValidationIssue {
  readonly code: MecaValidationErrorCode;
  readonly message: string;
  readonly field?: string;
}

export interface MecaAffinitySummary {
  readonly chassisAffinity: MecaAffinityTag;
  readonly matchedComponentCount: number;
  readonly totalInstalledComponents: number;
  readonly countsByAffinity: Readonly<Record<MecaAffinityTag, number>>;
}

export interface MecaPresetValidationResult {
  readonly valid: boolean;
  readonly issues: readonly MecaValidationIssue[];
  readonly sanitizedName: string;
  readonly chassis: MecaChassisDefinition | null;
  readonly energyUsed: number;
  readonly energyCapacity: number;
  readonly energyRemaining: number;
  readonly installedEntries: readonly {
    readonly slot: MecaChassisSlotSpec;
    readonly component: MecaComponentDefinition;
  }[];
  readonly affinitySummary: MecaAffinitySummary | null;
}

export interface MecaAccountStateValidationResult {
  readonly valid: boolean;
  readonly issues: readonly MecaValidationIssue[];
  readonly presetResults: Readonly<Record<string, MecaPresetValidationResult>>;
}

export interface MecaResolvedSlotMount {
  readonly slotId: string;
  readonly slotType: MecaSlotType;
  readonly componentId: string | null;
  readonly visualModuleId: string | null;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly angleOffsetRad: number;
  readonly visualLayer: 'UNDER' | 'MID' | 'OVER';
}

export interface MecaResolvedGeometry {
  readonly renderMode: 'CLASSIC_EVOLUTION' | 'MECA_MODULAR';
  readonly chassisId: string | null;
  readonly hull: GeometricHullSpec;
  readonly hullRadiusPx: number;
  readonly collisionRadiusPx: number;
  readonly hullPolygonPx: readonly Vector2D[] | null;
  readonly innerCorePolygonPx: readonly Vector2D[] | null;
  readonly armorPlatePolygonsPx: readonly (readonly Vector2D[])[] | null;
  readonly weaponMounts: readonly WeaponMountSpec[];
  readonly slotMounts: readonly MecaResolvedSlotMount[];
}

export interface MecaResolvedWeaponEntry {
  readonly slotId: string;
  readonly componentId: string;
  readonly name: string;
  readonly mount: WeaponMountSpec;
  readonly dpsBudgetFactor: number;
  readonly sharedBudgetFactor: number;
  readonly weaponBaseDps: number;
  readonly baseCooldownMs: number;
  readonly finalCooldownMs: number;
  readonly projectilesPerShot: number;
  readonly spreadAngleRad: number;
  readonly rawActivationDamage: number;
  readonly previewActivationDamage: number;
  readonly heatPerFireEvent: number;
  readonly projectileSpec: Omit<ProjectileConfigSpec, 'damage'>;
}

export interface MecaResolvedSubsystemEntry {
  readonly slotId: string;
  readonly componentId: string;
  readonly name: string;
  readonly kind: MecaSubsystemKind;
  readonly cooldownMs: number;
  readonly rangePx: number;
  readonly dpsShareOfEvo: number;
  readonly effectiveDpsShare: number;
  readonly hitsPerActivation: number;
  readonly baseDamagePerHit: number;
  readonly maxActiveEntities: number;
}

export interface MecaTemporalModifiers {
  readonly damageMultiplier?: number;
  readonly fireRateMultiplier?: number;
  readonly speedMultiplier?: number;
  readonly heatMultiplier?: number;
  readonly coolingMultiplier?: number;
  readonly temporalDamageReduction?: number;
  readonly energyShieldActive?: boolean;
}

export interface MecaCosmeticModifiersInput {
  readonly bonusMaxHp: number;
  readonly damageMultiplier: number;
  readonly speedMultiplier: number;
  readonly heatMultiplier: number;
  readonly fireRateMultiplier: number;
  readonly projectileSpeedMultiplier: number;
  readonly bonusShield: number;
}

export interface MecaAppliedDeltasSummary {
  readonly hpPct: number;
  readonly hpFlat: number;
  readonly shieldFlat: number;
  readonly armorPct: number;
  readonly speedPct: number;
  readonly accelPct: number;
  readonly turnLerpPct: number;
  readonly damagePct: number;
  readonly fireRatePct: number;
  readonly heatPct: number;
  readonly coolingPct: number;
}

export interface MecaResolvedCombatProfile {
  readonly mecaActive: boolean;
  readonly renderMode: 'CLASSIC_EVOLUTION' | 'MECA_MODULAR';
  readonly weaponMode: 'CLASSIC_EVOLUTION' | 'MECA_OVERRIDE';
  readonly evolutionId: string;
  readonly evolutionBranch: EvolutionBranch;
  readonly evolutionLevel: number;
  readonly presetId: string | null;
  readonly chassisId: string | null;
  readonly validationIssues: readonly MecaValidationIssue[];

  readonly evoBaseDps: number;
  readonly evoPowerRatio: number;
  readonly sharedWeaponBudgetFactor: number;
  readonly totalTheoreticalMecaWeaponBaseDps: number;

  readonly maxHealth: number;
  readonly baseShield: number;
  readonly armorDamageReduction: number;
  readonly effectiveCombinedDamageReduction: number;

  readonly movement: MovementStatsConfig;
  readonly effectiveMaxSpeed: number;

  readonly thermal: WeaponHeatConfigSpec;
  readonly classicWeaponLoadout: EvolutionDefinitionSpec['weaponLoadout'];
  readonly classicEffectiveDamagePerProjectile: number;
  readonly classicEffectiveMountCooldownsMs: readonly number[];
  readonly classicHeatPerFireEvent: number;

  readonly mecaWeapons: readonly MecaResolvedWeaponEntry[];
  readonly activeSubsystems: readonly MecaResolvedSubsystemEntry[];
  readonly specialAbilities: readonly EvolutionAbilitySpec[];
  readonly geometry: MecaResolvedGeometry;
  readonly appliedDeltas: MecaAppliedDeltasSummary;
  readonly energyUsed: number;
  readonly energyCapacity: number;
}

export interface MecaStatComparisonMetric {
  readonly before: number;
  readonly after: number;
  readonly delta: number;
}

export interface MecaStatComparisonSnapshot {
  readonly maxHealth: MecaStatComparisonMetric;
  readonly baseShield: MecaStatComparisonMetric;
  readonly armorPct: MecaStatComparisonMetric;
  readonly maxSpeed: MecaStatComparisonMetric;
  readonly acceleration: MecaStatComparisonMetric;
  readonly theoreticalBaseDps: MecaStatComparisonMetric;
  readonly coolingPerSecond: MecaStatComparisonMetric;
  readonly collisionRadiusPx: MecaStatComparisonMetric;
  readonly energyUsed: MecaStatComparisonMetric;
  readonly energyCapacity: MecaStatComparisonMetric;
}

export interface MecaWeaponRuntimeState {
  readonly componentId: string;
  shotIndex: number;
  damageCarryScaled: number; // Entero exacto en [0, DAMAGE_CARRY_SCALE - 1]
}

export interface MecaWeaponActivationResult {
  readonly rawActivationDamage: number;
  readonly quantizedActivationDamage: number;
  readonly totalActivationDamage: number;
  readonly perProjectileDamages: readonly number[];
  readonly shotIndexUsed: number;
  readonly nextShotIndex: number;
  readonly remainingCarryScaled: number;
  readonly remainingCarryDamage: number;
}
