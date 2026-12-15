/**
 * GEOMETRIC ARENA — AEGIS-HEX
 * ETAPA 5.1: SISTEMA COMPLETO DE COMBATE TERRESTRE DE PILOTOS
 *
 * Catálogos compartidos cliente/servidor para:
 * - Movimiento táctico terrestre, aceleración/desaceleración, esquiva (Dodge), bloqueo (Block) y parada (Parry)
 * - Combate sin armas (ataque ligero, ataque pesado, patada y cadenas de combos)
 * - Armas de fuego reales (PULSE_CARBINE, ION_SCATTERGUN, PRECISION_RAIL_PISTOL) y munición real
 * - Armas cuerpo a cuerpo (ENERGY_SWORD, DUAL_ION_BLADES, PLASMA_SPEAR, IMPACT_HAMMER, ELECTROMAGNETIC_GAUNTLETS)
 * - Dos ranuras simultáneas (SLOT_1: Arma de fuego, SLOT_2: Arma cuerpo a cuerpo, con fallback a UNARMED)
 * - Supervivencia, incapacitación temporal y objetivos de entrenamiento controlados en el Arsenal
 */

export type PilotWeaponSlotId = 'SLOT_1' | 'SLOT_2' | 'UNARMED';
export type PilotActiveWeaponSlot = PilotWeaponSlotId;

export type PilotAnimStateId =
  | 'IDLE'
  | 'WALK'
  | 'RUN'
  | 'DODGE'
  | 'ATTACK'
  | 'BLOCK'
  | 'PARRY'
  | 'HIT'
  | 'INCAPACITATED';
export type PilotAnimState = PilotAnimStateId;

export type PilotMeleeWeaponId =
  | 'ENERGY_SWORD'
  | 'DUAL_ION_BLADES'
  | 'PLASMA_SPEAR'
  | 'IMPACT_HAMMER'
  | 'ELECTROMAGNETIC_GAUNTLETS';

export type PilotUnarmedAttackId =
  | 'UNARMED_LIGHT_PUNCH'
  | 'UNARMED_HEAVY_STRIKE'
  | 'UNARMED_KICK';

export type PilotAttackCategory = 'UNARMED' | 'FIREARM' | 'MELEE';
export type PilotAttackInputKind = 'LIGHT' | 'HEAVY' | 'KICK';

export interface PilotMovementCombatConfig {
  readonly baseMoveSpeedPxPerSec: number;
  readonly runSpeedMultiplier: number;
  readonly blockMoveSpeedMultiplier: number;
  readonly blockingMoveSpeedMultiplier: number;
  readonly attackMoveSpeedMultiplier: number;
  readonly attackingMoveSpeedMultiplier: number;
  readonly accelerationPxPerSec2: number;
  readonly decelerationPxPerSec2: number;
  readonly pilotRadiusPx: number;
  readonly maxStamina: number;
  readonly staminaRegenPerSec: number;
  readonly staminaRegenDelayMs: number;
  readonly dodgeSpeedPxPerSec: number;
  readonly dodgeDurationMs: number;
  readonly dodgeCooldownMs: number;
  readonly dodgeEvasionWindowMs: number;
  readonly dodgeStaminaCost: number;
  readonly dodgeCollisionSubsteps: number;
  readonly blockHalfAngleRad: number;
  readonly blockBaseDamageReductionPct: number;
  readonly blockRearDamageReductionPct: number;
  readonly blockStaminaDrainPerSec: number;
  readonly blockStaminaCostPerDamagePoint: number;
  readonly blockMinStaminaToStart: number;
  readonly blockGuardBreakRecoveryMs: number;
  readonly parryActiveWindowMs: number;
  readonly parrySuccessCooldownMs: number;
  readonly parryFailCooldownMs: number;
  readonly parryStaminaCost: number;
  readonly parryHalfAngleRad: number;
  readonly parryCounterStunMs: number;
  readonly slotSwitchTransitionMs: number;
  readonly incapacitatedRecoveryDurationMs: number;
  readonly incapacitatedReviveHpPct: number;
  readonly comboMaxChainStep: number;
  readonly comboChainWindowMs: number;
  readonly ammoRefillAmount: number;
  readonly ammoRefillCost: {
    readonly parts: number;
    readonly modules: number;
  };
}

export const PILOT_MOVEMENT_COMBAT_CONFIG: PilotMovementCombatConfig = {
  baseMoveSpeedPxPerSec: 210,
  runSpeedMultiplier: 1.0,
  blockMoveSpeedMultiplier: 0.55,
  blockingMoveSpeedMultiplier: 0.55,
  attackMoveSpeedMultiplier: 0.72,
  attackingMoveSpeedMultiplier: 0.72,
  accelerationPxPerSec2: 1850,
  decelerationPxPerSec2: 2100,
  pilotRadiusPx: 16,
  maxStamina: 100,
  staminaRegenPerSec: 26,
  staminaRegenDelayMs: 450,
  dodgeSpeedPxPerSec: 540,
  dodgeDurationMs: 220,
  dodgeCooldownMs: 1050,
  dodgeEvasionWindowMs: 170,
  dodgeStaminaCost: 22,
  dodgeCollisionSubsteps: 8,
  blockHalfAngleRad: Math.PI * 0.5, // 90 deg half-angle => 180 deg frontal hemisphere
  blockBaseDamageReductionPct: 60,
  blockRearDamageReductionPct: 0, // Back is unprotected
  blockStaminaDrainPerSec: 12,
  blockStaminaCostPerDamagePoint: 0.85,
  blockMinStaminaToStart: 10,
  blockGuardBreakRecoveryMs: 1200,
  parryActiveWindowMs: 240,
  parrySuccessCooldownMs: 600,
  parryFailCooldownMs: 1350,
  parryStaminaCost: 15,
  parryHalfAngleRad: Math.PI * 0.45,
  parryCounterStunMs: 1400,
  slotSwitchTransitionMs: 140,
  incapacitatedRecoveryDurationMs: 5000,
  incapacitatedReviveHpPct: 0.45,
  comboMaxChainStep: 4,
  comboChainWindowMs: 880,
  ammoRefillAmount: 60,
  ammoRefillCost: {
    parts: 6,
    modules: 1,
  },
};

export interface PilotComboStepSpec {
  readonly step: 1 | 2 | 3 | 4;
  readonly label: string;
  readonly damageMultiplier: number;
  readonly knockbackMultiplier: number;
  readonly rangeMultiplier: number;
  readonly hitstopMs: number;
  readonly isHeavyFinisher: boolean;
  readonly interruptStunMs: number;
}

export const PILOT_COMBO_STEP_SPECS: Readonly<
  Record<1 | 2 | 3 | 4, PilotComboStepSpec>
> = {
  1: {
    step: 1,
    label: 'Golpe 1',
    damageMultiplier: 1.0,
    knockbackMultiplier: 0.92,
    rangeMultiplier: 1.0,
    hitstopMs: 22,
    isHeavyFinisher: false,
    interruptStunMs: 0,
  },
  2: {
    step: 2,
    label: 'Golpe 2',
    damageMultiplier: 1.08,
    knockbackMultiplier: 1.0,
    rangeMultiplier: 1.04,
    hitstopMs: 28,
    isHeavyFinisher: false,
    interruptStunMs: 0,
  },
  3: {
    step: 3,
    label: 'Golpe 3',
    damageMultiplier: 1.18,
    knockbackMultiplier: 1.16,
    rangeMultiplier: 1.08,
    hitstopMs: 36,
    isHeavyFinisher: false,
    interruptStunMs: 120,
  },
  4: {
    step: 4,
    label: 'Golpe Fuerte',
    damageMultiplier: 1.75,
    knockbackMultiplier: 1.85,
    rangeMultiplier: 1.2,
    hitstopMs: 72,
    isHeavyFinisher: true,
    interruptStunMs: 420,
  },
};

export function getPilotComboStepSpec(step: number): PilotComboStepSpec {
  if (step >= 4) return PILOT_COMBO_STEP_SPECS[4];
  if (step === 3) return PILOT_COMBO_STEP_SPECS[3];
  if (step === 2) return PILOT_COMBO_STEP_SPECS[2];
  return PILOT_COMBO_STEP_SPECS[1];
}

export interface PilotUnarmedAttackConfig {
  readonly id: PilotUnarmedAttackId;
  readonly name: string;
  readonly inputKind: PilotAttackInputKind;
  readonly damage: number;
  readonly rangePx: number;
  readonly hitArcRad: number;
  readonly startupMs: number;
  readonly activeWindowMs: number;
  readonly recoveryMs: number;
  readonly cooldownMs: number;
  readonly staminaCost: number;
  readonly knockbackPx: number;
  readonly interruptPower: number;
  readonly comboDamageMultiplierStep2: number;
  readonly comboDamageMultiplierStep3: number;
  readonly description: string;
}

export const PILOT_UNARMED_ATTACKS_CATALOG: readonly PilotUnarmedAttackConfig[] = [
  {
    id: 'UNARMED_LIGHT_PUNCH',
    name: 'Golpe Rápido (Puño)',
    inputKind: 'LIGHT',
    damage: 14,
    rangePx: 48,
    hitArcRad: Math.PI * 0.55,
    startupMs: 50,
    activeWindowMs: 110,
    recoveryMs: 140,
    cooldownMs: 240,
    staminaCost: 5,
    knockbackPx: 10,
    interruptPower: 1,
    comboDamageMultiplierStep2: 1.15,
    comboDamageMultiplierStep3: 1.35,
    description: 'Puñetazo rápido de corto alcance y baja recuperación, ideal para encadenar combos.',
  },
  {
    id: 'UNARMED_HEAVY_STRIKE',
    name: 'Impacto Cinético Pesado',
    inputKind: 'HEAVY',
    damage: 28,
    rangePx: 56,
    hitArcRad: Math.PI * 0.65,
    startupMs: 120,
    activeWindowMs: 150,
    recoveryMs: 280,
    cooldownMs: 520,
    staminaCost: 14,
    knockbackPx: 26,
    interruptPower: 3,
    comboDamageMultiplierStep2: 1.2,
    comboDamageMultiplierStep3: 1.45,
    description: 'Golpe contundente más lento con alto daño y capacidad de interrumpir ataques.',
  },
  {
    id: 'UNARMED_KICK',
    name: 'Patada Táctica EVA',
    inputKind: 'KICK',
    damage: 20,
    rangePx: 64,
    hitArcRad: Math.PI * 0.5,
    startupMs: 80,
    activeWindowMs: 130,
    recoveryMs: 220,
    cooldownMs: 420,
    staminaCost: 11,
    knockbackPx: 38,
    interruptPower: 2,
    comboDamageMultiplierStep2: 1.15,
    comboDamageMultiplierStep3: 1.35,
    description: 'Patada frontal con mayor alcance que el puño y desplazamiento/empuje sobre el objetivo.',
  },
];

export interface PilotFirearmCombatSpec {
  readonly id: 'PULSE_CARBINE' | 'ION_SCATTERGUN' | 'PRECISION_RAIL_PISTOL';
  readonly name: string;
  readonly baseDamage: number;
  readonly baseDamagePerPellet: number;
  readonly cooldownMs: number;
  readonly rangePx: number;
  readonly accuracyPct: number;
  readonly baseSpreadRad: number;
  readonly pelletCount: number;
  readonly projectilesPerShot: number;
  readonly projectileSpeedPxPerSec: number;
  readonly projectileRadiusPx: number;
  readonly reloadDurationMs: number;
  readonly reloadTimeMs: number;
  readonly magazineCapacity: number;
  readonly magazineSize: number;
  readonly defaultReserveCapacity: number;
  readonly maxReserveCapacity: number;
  readonly compatibleAmmoTypes: readonly ('STANDARD_CELL' | 'ION_CHARGE' | 'HIGH_DENSITY_SLUG')[];
  readonly recoilKickPx: number;
  readonly muzzleColorHex: string;
  readonly projectileColorHex: string;
  readonly sfxProfile: 'PULSE' | 'SCATTER' | 'RAIL';
}

export const PILOT_FIREARMS_COMBAT_CATALOG: readonly PilotFirearmCombatSpec[] = [
  {
    id: 'PULSE_CARBINE',
    name: 'Carabina de Pulso MK-I',
    baseDamage: 18,
    baseDamagePerPellet: 18,
    cooldownMs: 180,
    rangePx: 520,
    accuracyPct: 88,
    baseSpreadRad: 0.045,
    pelletCount: 1,
    projectilesPerShot: 1,
    projectileSpeedPxPerSec: 980,
    projectileRadiusPx: 5,
    reloadDurationMs: 1350,
    reloadTimeMs: 1350,
    magazineCapacity: 24,
    magazineSize: 24,
    defaultReserveCapacity: 120,
    maxReserveCapacity: 180,
    compatibleAmmoTypes: ['STANDARD_CELL', 'ION_CHARGE', 'HIGH_DENSITY_SLUG'],
    recoilKickPx: 3,
    muzzleColorHex: '#38bdf8',
    projectileColorHex: '#38bdf8',
    sfxProfile: 'PULSE',
  },
  {
    id: 'ION_SCATTERGUN',
    name: 'Escopeta Iónica de Dispersión',
    baseDamage: 11, // per pellet (5 pellets = 55 total close-range damage)
    baseDamagePerPellet: 11,
    cooldownMs: 680,
    rangePx: 290,
    accuracyPct: 72,
    baseSpreadRad: 0.24,
    pelletCount: 5,
    projectilesPerShot: 5,
    projectileSpeedPxPerSec: 820,
    projectileRadiusPx: 4,
    reloadDurationMs: 1750,
    reloadTimeMs: 1750,
    magazineCapacity: 8,
    magazineSize: 8,
    defaultReserveCapacity: 64,
    maxReserveCapacity: 96,
    compatibleAmmoTypes: ['STANDARD_CELL', 'ION_CHARGE', 'HIGH_DENSITY_SLUG'],
    recoilKickPx: 8,
    muzzleColorHex: '#818cf8',
    projectileColorHex: '#818cf8',
    sfxProfile: 'SCATTER',
  },
  {
    id: 'PRECISION_RAIL_PISTOL',
    name: 'Pistola de Riel de Precisión',
    baseDamage: 42,
    baseDamagePerPellet: 42,
    cooldownMs: 520,
    rangePx: 680,
    accuracyPct: 97,
    baseSpreadRad: 0.01,
    pelletCount: 1,
    projectilesPerShot: 1,
    projectileSpeedPxPerSec: 1350,
    projectileRadiusPx: 6,
    reloadDurationMs: 1450,
    reloadTimeMs: 1450,
    magazineCapacity: 10,
    magazineSize: 10,
    defaultReserveCapacity: 70,
    maxReserveCapacity: 110,
    compatibleAmmoTypes: ['STANDARD_CELL', 'ION_CHARGE', 'HIGH_DENSITY_SLUG'],
    recoilKickPx: 5,
    muzzleColorHex: '#f43f5e',
    projectileColorHex: '#f43f5e',
    sfxProfile: 'RAIL',
  },
];

export interface PilotAmmoCombatModifier {
  readonly id: 'STANDARD_CELL' | 'ION_CHARGE' | 'HIGH_DENSITY_SLUG';
  readonly name: string;
  readonly shortBonusLabel: string;
  readonly damageMultiplier: number;
  readonly projectileSpeedMultiplier: number;
  readonly spreadMultiplier: number;
  readonly knockbackBonusPx: number;
  readonly colorHex: string;
}

export const PILOT_AMMO_COMBAT_MODIFIERS: readonly PilotAmmoCombatModifier[] = [
  {
    id: 'STANDARD_CELL',
    name: 'Célula Estándar',
    shortBonusLabel: 'Daño ×1.00 · Cadencia equilibrada',
    damageMultiplier: 1.0,
    projectileSpeedMultiplier: 1.0,
    spreadMultiplier: 1.0,
    knockbackBonusPx: 0,
    colorHex: '#38bdf8',
  },
  {
    id: 'ION_CHARGE',
    name: 'Carga Iónica',
    shortBonusLabel: 'Daño ×1.15 · Vel. proyectil +8%',
    damageMultiplier: 1.15,
    projectileSpeedMultiplier: 1.08,
    spreadMultiplier: 0.95,
    knockbackBonusPx: 6,
    colorHex: '#a855f7',
  },
  {
    id: 'HIGH_DENSITY_SLUG',
    name: 'Núcleo de Alta Densidad',
    shortBonusLabel: 'Daño ×1.25 · Empuje +14 px',
    damageMultiplier: 1.25,
    projectileSpeedMultiplier: 0.94,
    spreadMultiplier: 0.85,
    knockbackBonusPx: 14,
    colorHex: '#f59e0b',
  },
];

export interface PilotMeleeWeaponCatalogItem {
  readonly id: PilotMeleeWeaponId;
  readonly name: string;
  readonly lightDamage: number;
  readonly heavyDamage: number;
  readonly rangePx: number;
  readonly reachPx: number;
  readonly impactArcRad: number;
  readonly attackSpeedRating: number;
  readonly startupMs: number;
  readonly activeWindowMs: number;
  readonly recoveryMs: number;
  readonly lightCooldownMs: number;
  readonly heavyCooldownMs: number;
  readonly lightEnergyCost: number;
  readonly lightStaminaCost: number;
  readonly heavyEnergyCost: number;
  readonly heavyStaminaCost: number;
  readonly interruptPower: number;
  readonly knockbackPx: number;
  readonly canBlock: boolean;
  readonly canParry: boolean;
  readonly blockReductionBonusPct: number;
  readonly blockDamageReductionPct: number;
  readonly parryWindowBonusMs: number;
  readonly multiHitCount: number;
  readonly specialEffectLabel: string;
  readonly unlockCostParts: number;
  readonly unlockCostModules: number;
  readonly unlockedByDefault: boolean;
  readonly bladeColorHex: string;
  readonly description: string;
}

export const PILOT_MELEE_WEAPONS_CATALOG: readonly PilotMeleeWeaponCatalogItem[] = [
  {
    id: 'ENERGY_SWORD',
    name: 'Espada de Energía Aegis',
    lightDamage: 26,
    heavyDamage: 46,
    rangePx: 74,
    reachPx: 74,
    impactArcRad: Math.PI * 0.72,
    attackSpeedRating: 80,
    startupMs: 55,
    activeWindowMs: 130,
    recoveryMs: 160,
    lightCooldownMs: 280,
    heavyCooldownMs: 520,
    lightEnergyCost: 7,
    lightStaminaCost: 7,
    heavyEnergyCost: 15,
    heavyStaminaCost: 15,
    interruptPower: 2,
    knockbackPx: 18,
    canBlock: true,
    canParry: true,
    blockReductionBonusPct: 18,
    blockDamageReductionPct: 78,
    parryWindowBonusMs: 45,
    multiHitCount: 1,
    specialEffectLabel: 'Guardia y Parada Equilibrada',
    unlockCostParts: 0,
    unlockCostModules: 0,
    unlockedByDefault: true,
    bladeColorHex: '#22d3ee',
    description: 'Arma cuerpo a cuerpo equilibrada con velocidad media, daño constante y excelente eficiencia de bloqueo y parada.',
  },
  {
    id: 'DUAL_ION_BLADES',
    name: 'Hojas Dobles Iónicas',
    lightDamage: 20,
    heavyDamage: 36,
    rangePx: 62,
    reachPx: 62,
    impactArcRad: Math.PI * 0.65,
    attackSpeedRating: 96,
    startupMs: 35,
    activeWindowMs: 100,
    recoveryMs: 110,
    lightCooldownMs: 195,
    heavyCooldownMs: 390,
    lightEnergyCost: 5,
    lightStaminaCost: 5,
    heavyEnergyCost: 11,
    heavyStaminaCost: 11,
    interruptPower: 1,
    knockbackPx: 11,
    canBlock: true,
    canParry: true,
    blockReductionBonusPct: 8,
    blockDamageReductionPct: 68,
    parryWindowBonusMs: 60,
    multiHitCount: 2,
    specialEffectLabel: 'Ráfaga Doble (Combos Rápidos)',
    unlockCostParts: 20,
    unlockCostModules: 1,
    unlockedByDefault: false,
    bladeColorHex: '#a855f7',
    description: 'Cuchillas gemelas de altísima cadencia para ataques rápidos y combos encadenados de bajo coste energético.',
  },
  {
    id: 'PLASMA_SPEAR',
    name: 'Lanza de Plasma Direccional',
    lightDamage: 30,
    heavyDamage: 54,
    rangePx: 108,
    reachPx: 108,
    impactArcRad: Math.PI * 0.36,
    attackSpeedRating: 72,
    startupMs: 70,
    activeWindowMs: 140,
    recoveryMs: 190,
    lightCooldownMs: 340,
    heavyCooldownMs: 610,
    lightEnergyCost: 9,
    lightStaminaCost: 9,
    heavyEnergyCost: 17,
    heavyStaminaCost: 17,
    interruptPower: 2,
    knockbackPx: 24,
    canBlock: true,
    canParry: true,
    blockReductionBonusPct: 12,
    blockDamageReductionPct: 72,
    parryWindowBonusMs: 25,
    multiHitCount: 1,
    specialEffectLabel: 'Estocada de Largo Alcance',
    unlockCostParts: 26,
    unlockCostModules: 1,
    unlockedByDefault: false,
    bladeColorHex: '#10b981',
    description: 'Mayor alcance longitudinal para mantener distancia táctica mediante ataques frontales precisos.',
  },
  {
    id: 'IMPACT_HAMMER',
    name: 'Martillo de Impacto Gravitacional',
    lightDamage: 40,
    heavyDamage: 72,
    rangePx: 78,
    reachPx: 78,
    impactArcRad: Math.PI * 0.85,
    attackSpeedRating: 48,
    startupMs: 130,
    activeWindowMs: 170,
    recoveryMs: 290,
    lightCooldownMs: 490,
    heavyCooldownMs: 820,
    lightEnergyCost: 14,
    lightStaminaCost: 14,
    heavyEnergyCost: 24,
    heavyStaminaCost: 24,
    interruptPower: 4,
    knockbackPx: 46,
    canBlock: true,
    canParry: false,
    blockReductionBonusPct: 24,
    blockDamageReductionPct: 84,
    parryWindowBonusMs: 0,
    multiHitCount: 1,
    specialEffectLabel: 'Onda de Choque y Empuje Masivo',
    unlockCostParts: 32,
    unlockCostModules: 2,
    unlockedByDefault: false,
    bladeColorHex: '#f59e0b',
    description: 'Ataques lentos pero devastadores con gran daño, alto poder de interrupción y fuerte empuje cinético.',
  },
  {
    id: 'ELECTROMAGNETIC_GAUNTLETS',
    name: 'Guanteletes Electromagnéticos',
    lightDamage: 24,
    heavyDamage: 44,
    rangePx: 58,
    reachPx: 58,
    impactArcRad: Math.PI * 0.68,
    attackSpeedRating: 88,
    startupMs: 45,
    activeWindowMs: 120,
    recoveryMs: 135,
    lightCooldownMs: 230,
    heavyCooldownMs: 450,
    lightEnergyCost: 6,
    lightStaminaCost: 6,
    heavyEnergyCost: 13,
    heavyStaminaCost: 13,
    interruptPower: 3,
    knockbackPx: 28,
    canBlock: true,
    canParry: true,
    blockReductionBonusPct: 16,
    blockDamageReductionPct: 76,
    parryWindowBonusMs: 50,
    multiHitCount: 1,
    specialEffectLabel: 'Descarga EMP de Corto Alcance',
    unlockCostParts: 24,
    unlockCostModules: 1,
    unlockedByDefault: false,
    bladeColorHex: '#38bdf8',
    description: 'Especializados en combate cercano con pulsos electromagnéticos de alta capacidad de aturdimiento e interrupción.',
  },
];

export interface ControlledTrainingTargetConfig {
  readonly id: string;
  readonly label: string;
  readonly defaultX: number;
  readonly defaultY: number;
  readonly radiusPx: number;
  readonly maxHp: number;
  readonly pulseDamage: number;
  readonly pulseRangePx: number;
  readonly pulseIntervalMs: number;
  readonly respawnDelayMs: number;
  readonly maxDisplacementFromAnchorPx: number;
}

export const STATION_TRAINING_TARGETS_CATALOG: readonly ControlledTrainingTargetConfig[] = [
  {
    id: 'HOLO-DRONE-1',
    label: 'Dron de Entrenamiento Táctico α [PRUEBA]',
    defaultX: 2335,
    defaultY: 3440,
    radiusPx: 24,
    maxHp: 180,
    pulseDamage: 16,
    pulseRangePx: 115,
    pulseIntervalMs: 3200,
    respawnDelayMs: 2500,
    maxDisplacementFromAnchorPx: 65,
  },
  {
    id: 'HOLO-DRONE-2',
    label: 'Dron de Entrenamiento Blindado β [PRUEBA]',
    defaultX: 2480,
    defaultY: 3425,
    radiusPx: 26,
    maxHp: 260,
    pulseDamage: 22,
    pulseRangePx: 120,
    pulseIntervalMs: 3600,
    respawnDelayMs: 2500,
    maxDisplacementFromAnchorPx: 65,
  },
  {
    id: 'HOLO-DRONE-3',
    label: 'Dron de Entrenamiento Reactivo γ [PRUEBA]',
    defaultX: 2625,
    defaultY: 3440,
    radiusPx: 24,
    maxHp: 200,
    pulseDamage: 18,
    pulseRangePx: 115,
    pulseIntervalMs: 3000,
    respawnDelayMs: 2500,
    maxDisplacementFromAnchorPx: 65,
  },
];

export interface TrainingTargetRuntimeSnapshot {
  id: string;
  label: string;
  x: number;
  y: number;
  hp: number;
  currentHp: number;
  maxHp: number;
  status: 'ACTIVE' | 'STUNNED' | 'RECONSTRUCTING';
  lastHitAtMs: number;
  respawnRemainingMs: number;
}

export function getPilotUnarmedAttackById(id: string): PilotUnarmedAttackConfig {
  return (
    PILOT_UNARMED_ATTACKS_CATALOG.find((item) => item.id === id) ??
    PILOT_UNARMED_ATTACKS_CATALOG[0]
  );
}

export function getPilotFirearmCombatSpecById(id: string): PilotFirearmCombatSpec | undefined {
  return PILOT_FIREARMS_COMBAT_CATALOG.find((item) => item.id === id);
}

export const getPilotFirearmSpecById = getPilotFirearmCombatSpecById;

export function getPilotAmmoCombatModifierById(id: string): PilotAmmoCombatModifier {
  return (
    PILOT_AMMO_COMBAT_MODIFIERS.find((item) => item.id === id) ??
    PILOT_AMMO_COMBAT_MODIFIERS[0]
  );
}

export const getPilotAmmoCombatModifier = getPilotAmmoCombatModifierById;

export function getPilotMeleeWeaponById(id: string): PilotMeleeWeaponCatalogItem | undefined {
  return PILOT_MELEE_WEAPONS_CATALOG.find((item) => item.id === id);
}

export const getPilotMeleeWeaponSpecById = getPilotMeleeWeaponById;

export function isValidPilotActiveWeaponSlot(
  value: unknown
): value is PilotWeaponSlotId {
  return value === 'SLOT_1' || value === 'SLOT_2' || value === 'UNARMED';
}

export function isValidPilotAnimState(
  value: unknown
): value is PilotAnimStateId {
  return (
    value === 'IDLE' ||
    value === 'WALK' ||
    value === 'RUN' ||
    value === 'DODGE' ||
    value === 'ATTACK' ||
    value === 'BLOCK' ||
    value === 'PARRY' ||
    value === 'HIT' ||
    value === 'INCAPACITATED'
  );
}

/**
 * Serializes training targets state into a compact CSV string for StationSystemsSchema:
 * Format per entry separated by ';': id|x|y|hp|maxHp|status
 */
export function serializeTrainingTargetsStateCsv(
  targets: readonly TrainingTargetRuntimeSnapshot[]
): string {
  return targets
    .map(
      (t) =>
        `${t.id}|${Math.round(t.x)}|${Math.round(t.y)}|${Math.max(0, Math.round(t.hp))}|${Math.round(t.maxHp)}|${t.status}`
    )
    .join(';');
}

export function parseTrainingTargetsStateCsv(csv: string): TrainingTargetRuntimeSnapshot[] {
  const result: TrainingTargetRuntimeSnapshot[] = [];
  if (typeof csv === 'string' && csv.trim().length > 0) {
    const entries = csv.split(';');
    for (const entry of entries) {
      const parts = entry.split('|');
      if (parts.length >= 6) {
        const id = parts[0];
        const cfg = STATION_TRAINING_TARGETS_CATALOG.find((c) => c.id === id);
        const x = Number(parts[1]);
        const y = Number(parts[2]);
        const hp = Number(parts[3]);
        const maxHp = Number(parts[4]);
        const statusRaw = parts[5];
        const status: 'ACTIVE' | 'STUNNED' | 'RECONSTRUCTING' =
          statusRaw === 'STUNNED' || statusRaw === 'RECONSTRUCTING' ? statusRaw : 'ACTIVE';
        if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(hp) && Number.isFinite(maxHp)) {
          result.push({
            id,
            label: cfg?.label ?? id,
            x,
            y,
            hp,
            currentHp: hp,
            maxHp,
            status,
            lastHitAtMs: 0,
            respawnRemainingMs: status === 'RECONSTRUCTING' ? (cfg?.respawnDelayMs ?? 2500) : 0,
          });
        }
      }
    }
  }
  if (result.length === 0) {
    return STATION_TRAINING_TARGETS_CATALOG.map((cfg) => ({
      id: cfg.id,
      label: cfg.label,
      x: cfg.defaultX,
      y: cfg.defaultY,
      hp: cfg.maxHp,
      currentHp: cfg.maxHp,
      maxHp: cfg.maxHp,
      status: 'ACTIVE',
      lastHitAtMs: 0,
      respawnRemainingMs: 0,
    }));
  }
  return result;
}
