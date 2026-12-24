/**
 * ARENA MEDIEVAL — SISTEMA MODULAR DE ANIMACIONES DE COMBATE Y LOCOMOCIÓN
 *
 * Módulo puro (sin dependencias de Phaser ni DOM) y 100% determinista.
 * Sincroniza cada pose de cuerpo, manos, arma y escudo directamente con las fases
 * autoritativas del servidor (`IDLE`, `WINDUP`, `ACTIVE`, `RECOVERY`), `attackKind`,
 * `comboStep`, `currentAttackId` y estados del gladiador (locomoción, esquiva, bloqueo,
 * impacto recibido, aturdimiento, victoria y derrota/KO).
 *
 * No altera estadísticas, daño, hitboxes ni autoridad del servidor.
 */

import {
  getMedievalWeaponSpec,
  type MedievalAttackKind,
  type MedievalAttackPhase,
  type MedievalBowChargeTier,
  type MedievalWeaponId,
} from '../../../shared/config/MedievalArenaConfig';

export type MedievalVfxAnimPresetId =
  | 'CRESCENT_SLASH'
  | 'WIDE_SWEEP'
  | 'CROSS_SLASH'
  | 'THRUST_PIERCE'
  | 'SLAM_IMPACT'
  | 'PUNCH_SWOOSH'
  | 'BOW_SHOT'
  | 'BOW_PIERCE'
  | 'BOW_VOLLEY';

export type MedievalMoveAnimationId =
  // Basic Spear
  | 'SPEAR_FRONT_THRUST'
  | 'SPEAR_DIAGONAL_THRUST'
  | 'SPEAR_HORIZONTAL_SWEEP'
  | 'SPEAR_LUNGE_HEAVY'
  | 'SPEAR_PIERCE_SPECIAL'
  // Steel Sword
  | 'SWORD_HORIZONTAL_SLASH'
  | 'SWORD_DIAGONAL_SLASH'
  | 'SWORD_UPPERCUT_SLASH'
  | 'SWORD_OVERHEAD_HEAVY'
  | 'SWORD_TRIPLE_SEQUENCE'
  // Gladiator Dagger
  | 'DAGGER_QUICK_ALT_RIGHT'
  | 'DAGGER_QUICK_ALT_LEFT'
  | 'DAGGER_DOUBLE_JAB'
  | 'DAGGER_CROSS_CUT'
  | 'DAGGER_DUAL_HAND_HEAVY'
  | 'DAGGER_FLURRY_SPECIAL'
  // Combat Axe
  | 'AXE_WIDE_HORIZONTAL'
  | 'AXE_DIAGONAL_CHOP'
  | 'AXE_SPIN_CLEAVE'
  | 'AXE_OVERHEAD_CRUSH'
  | 'AXE_DEMOLISHER_SPECIAL'
  // War Mace
  | 'MACE_LATERAL_SMASH'
  | 'MACE_VERTICAL_SMASH'
  | 'MACE_TWO_HAND_SLAM'
  | 'MACE_HEAVY_CRUSH'
  | 'MACE_SHOCKWAVE_SPECIAL'
  // Greatsword
  | 'GREATSWORD_WIDE_HORIZONTAL'
  | 'GREATSWORD_DIAGONAL_CLEAVE'
  | 'GREATSWORD_BODY_SPIN'
  | 'GREATSWORD_OVERHEAD_HEAVY'
  | 'GREATSWORD_SOVEREIGN_SPECIAL'
  // Royal Halberd
  | 'HALBERD_LONG_THRUST'
  | 'HALBERD_LATERAL_SWEEP'
  | 'HALBERD_DOWNWARD_CHOP'
  | 'HALBERD_LOW_SWEEP'
  | 'HALBERD_EXTENDED_SWEEP'
  | 'HALBERD_WHIRLWIND_SPECIAL'
  // Hunter Bow
  | 'BOW_IDLE_GUARD'
  | 'BOW_PREPARE_ARROW'
  | 'BOW_DRAW_STRING'
  | 'BOW_HOLD_FULL'
  | 'BOW_RELEASE_NORMAL'
  | 'BOW_RELEASE_CHARGED'
  | 'BOW_PIERCING_HEAVY'
  | 'BOW_TRIPLE_VOLLEY_SPECIAL'
  | 'BOW_RECOVERY';

export type GladiatorLocomotionState =
  | 'IDLE'
  | 'WALK'
  | 'RUN'
  | 'DODGE'
  | 'BLOCK'
  | 'HIT_FLINCH'
  | 'STUNNED'
  | 'VICTORY'
  | 'KNOCKED_OUT';

export interface MedievalMoveDefinition {
  readonly id: MedievalMoveAnimationId;
  readonly weaponId: MedievalWeaponId;
  readonly attackKind: MedievalAttackKind;
  readonly label: string;
  readonly twoHanded: boolean;
  readonly vfxPreset: MedievalVfxAnimPresetId;
  readonly vfxScaleMultiplier: number;
  readonly vfxOffsetPx: number;
  readonly trailColor: number;
  readonly trailWidth: number;
  readonly hasShockwave?: boolean;
}

export interface ResolvedMoveSelection {
  readonly move: MedievalMoveDefinition;
  readonly variationIndex: number; // 0 o 1 (determinista a partir de attackId/comboStep)
  readonly flipVfxY: boolean;
  readonly activePulseStep: number; // 1..N
}

export interface GladiatorLocomotionInput {
  readonly vx: number;
  readonly vy: number;
  readonly prevVx: number;
  readonly prevVy: number;
  readonly aimAngle: number;
  readonly prevAimAngle: number;
  readonly dtSec: number;
  readonly timeMs: number;
  readonly alive: boolean;
  readonly knockedOut: boolean;
  readonly celebrating: boolean;
  readonly blocking: boolean;
  readonly dodging: boolean;
  readonly guardBroken: boolean;
  readonly staggered: boolean;
  readonly hitFlinchRemainingMs: number;
  readonly hitFlinchAngle: number;
  readonly bowCharging: boolean;
  readonly walkPhase: number;
}

export interface GladiatorLocomotionOutput {
  readonly state: GladiatorLocomotionState;
  readonly nextWalkPhase: number;
  readonly speedPxPerSec: number;
  readonly isMoving: boolean;
  readonly isRunning: boolean;
  readonly bodyOffsetX: number;
  readonly bodyOffsetY: number;
  readonly bodyRotationOffset: number;
  readonly bodyScaleX: number;
  readonly bodyScaleY: number;
  readonly rootOffsetY: number;
  readonly rootAlpha: number;
  readonly emitDust: boolean;
  readonly dustIntensity: number;
}

export interface MedievalCombatPoseInput {
  readonly weaponId: MedievalWeaponId;
  readonly attackPhase: MedievalAttackPhase;
  readonly attackKind: MedievalAttackKind;
  readonly phaseRemainingMs: number;
  readonly comboStep: number;
  readonly attackId: number;
  readonly blocking: boolean;
  readonly dodging: boolean;
  readonly guardBroken: boolean;
  readonly staggered: boolean;
  readonly celebrating: boolean;
  readonly knockedOut: boolean;
  readonly bowCharging: boolean;
  readonly bowChargeRatio: number;
  readonly bowChargeTier: MedievalBowChargeTier;
  readonly timeMs: number;
  readonly locomotion: GladiatorLocomotionOutput;
}

export interface MedievalCombatPoseOutput {
  readonly moveSelection: ResolvedMoveSelection;
  // Cuerpo (relativo a `node.root`, que ya está rotado hacia `renderAimAngle`)
  readonly bodyOffsetX: number;
  readonly bodyOffsetY: number;
  readonly bodyRotationOffset: number;
  readonly bodyScaleX: number;
  readonly bodyScaleY: number;
  // Arma
  readonly weaponX: number;
  readonly weaponY: number;
  readonly weaponRotation: number;
  readonly weaponScaleX: number;
  readonly weaponScaleY: number;
  readonly weaponOriginX: number;
  readonly weaponOriginY: number;
  readonly weaponTint: number;
  readonly weaponTextureMode: 'DEFAULT' | 'BOW_IDLE' | 'BOW_DRAWN';
  // Manos
  readonly rightHandX: number;
  readonly rightHandY: number;
  readonly leftHandX: number;
  readonly leftHandY: number;
  // Escudo
  readonly shieldX: number;
  readonly shieldY: number;
  readonly shieldRotation: number;
  readonly shieldScale: number;
  readonly shieldAlpha: number;
  // Estela del arma (activa exclusivamente durante fase ACTIVE en cuerpo a cuerpo)
  readonly trailActive: boolean;
  readonly trailTipLocalX: number;
  readonly trailTipLocalY: number;
  readonly trailBaseLocalX: number;
  readonly trailBaseLocalY: number;
  readonly trailColor: number;
  readonly trailWidth: number;
}

// ============================================================================
// CATÁLOGO COMPLETO DE MOVIMIENTOS Y VARIACIONES POR ARMA (8 ARMAS)
// ============================================================================

export const MEDIEVAL_WEAPON_MOVE_CATALOG: Readonly<
  Record<MedievalMoveAnimationId, MedievalMoveDefinition>
> = {
  // --- 1. BASIC SPEAR ---
  SPEAR_FRONT_THRUST: {
    id: 'SPEAR_FRONT_THRUST',
    weaponId: 'SPEAR_BASIC',
    attackKind: 'NORMAL',
    label: 'Estocada frontal',
    twoHanded: false,
    vfxPreset: 'THRUST_PIERCE',
    vfxScaleMultiplier: 0.72,
    vfxOffsetPx: 46,
    trailColor: 0xfef3c7,
    trailWidth: 7,
  },
  SPEAR_DIAGONAL_THRUST: {
    id: 'SPEAR_DIAGONAL_THRUST',
    weaponId: 'SPEAR_BASIC',
    attackKind: 'NORMAL',
    label: 'Estocada diagonal',
    twoHanded: false,
    vfxPreset: 'THRUST_PIERCE',
    vfxScaleMultiplier: 0.8,
    vfxOffsetPx: 50,
    trailColor: 0xfde68a,
    trailWidth: 8,
  },
  SPEAR_HORIZONTAL_SWEEP: {
    id: 'SPEAR_HORIZONTAL_SWEEP',
    weaponId: 'SPEAR_BASIC',
    attackKind: 'NORMAL',
    label: 'Barrido horizontal de lanza',
    twoHanded: true,
    vfxPreset: 'CRESCENT_SLASH',
    vfxScaleMultiplier: 1.05,
    vfxOffsetPx: 44,
    trailColor: 0xfef08a,
    trailWidth: 10,
  },
  SPEAR_LUNGE_HEAVY: {
    id: 'SPEAR_LUNGE_HEAVY',
    weaponId: 'SPEAR_BASIC',
    attackKind: 'HEAVY',
    label: 'Golpe fuerte con avance',
    twoHanded: true,
    vfxPreset: 'THRUST_PIERCE',
    vfxScaleMultiplier: 1.08,
    vfxOffsetPx: 62,
    trailColor: 0xfbbf24,
    trailWidth: 13,
    hasShockwave: true,
  },
  SPEAR_PIERCE_SPECIAL: {
    id: 'SPEAR_PIERCE_SPECIAL',
    weaponId: 'SPEAR_BASIC',
    attackKind: 'SPECIAL',
    label: 'Especial de perforación',
    twoHanded: true,
    vfxPreset: 'THRUST_PIERCE',
    vfxScaleMultiplier: 1.24,
    vfxOffsetPx: 66,
    trailColor: 0x38bdf8,
    trailWidth: 15,
    hasShockwave: true,
  },

  // --- 2. STEEL SWORD ---
  SWORD_HORIZONTAL_SLASH: {
    id: 'SWORD_HORIZONTAL_SLASH',
    weaponId: 'SWORD_IRON',
    attackKind: 'NORMAL',
    label: 'Corte horizontal',
    twoHanded: false,
    vfxPreset: 'CRESCENT_SLASH',
    vfxScaleMultiplier: 0.92,
    vfxOffsetPx: 34,
    trailColor: 0xdbeafe,
    trailWidth: 9,
  },
  SWORD_DIAGONAL_SLASH: {
    id: 'SWORD_DIAGONAL_SLASH',
    weaponId: 'SWORD_IRON',
    attackKind: 'NORMAL',
    label: 'Corte diagonal',
    twoHanded: false,
    vfxPreset: 'CRESCENT_SLASH',
    vfxScaleMultiplier: 0.98,
    vfxOffsetPx: 36,
    trailColor: 0xbfdbfe,
    trailWidth: 10,
  },
  SWORD_UPPERCUT_SLASH: {
    id: 'SWORD_UPPERCUT_SLASH',
    weaponId: 'SWORD_IRON',
    attackKind: 'NORMAL',
    label: 'Corte ascendente',
    twoHanded: false,
    vfxPreset: 'WIDE_SWEEP',
    vfxScaleMultiplier: 0.88,
    vfxOffsetPx: 38,
    trailColor: 0x93c5fd,
    trailWidth: 11,
  },
  SWORD_OVERHEAD_HEAVY: {
    id: 'SWORD_OVERHEAD_HEAVY',
    weaponId: 'SWORD_IRON',
    attackKind: 'HEAVY',
    label: 'Golpe fuerte descendente',
    twoHanded: true,
    vfxPreset: 'WIDE_SWEEP',
    vfxScaleMultiplier: 1.15,
    vfxOffsetPx: 44,
    trailColor: 0x60a5fa,
    trailWidth: 15,
    hasShockwave: true,
  },
  SWORD_TRIPLE_SEQUENCE: {
    id: 'SWORD_TRIPLE_SEQUENCE',
    weaponId: 'SWORD_IRON',
    attackKind: 'SPECIAL',
    label: 'Especial de secuencia de cortes',
    twoHanded: false,
    vfxPreset: 'CROSS_SLASH',
    vfxScaleMultiplier: 1.24,
    vfxOffsetPx: 46,
    trailColor: 0x38bdf8,
    trailWidth: 14,
  },

  // --- 3. GLADIATOR DAGGER ---
  DAGGER_QUICK_ALT_RIGHT: {
    id: 'DAGGER_QUICK_ALT_RIGHT',
    weaponId: 'DAGGER_GLADIATOR',
    attackKind: 'NORMAL',
    label: 'Ataque rápido alternado (derecha)',
    twoHanded: false,
    vfxPreset: 'CRESCENT_SLASH',
    vfxScaleMultiplier: 0.66,
    vfxOffsetPx: 28,
    trailColor: 0xa7f3d0,
    trailWidth: 6,
  },
  DAGGER_QUICK_ALT_LEFT: {
    id: 'DAGGER_QUICK_ALT_LEFT',
    weaponId: 'DAGGER_GLADIATOR',
    attackKind: 'NORMAL',
    label: 'Ataque rápido alternado (izquierda)',
    twoHanded: false,
    vfxPreset: 'CRESCENT_SLASH',
    vfxScaleMultiplier: 0.68,
    vfxOffsetPx: 28,
    trailColor: 0x6ee7b7,
    trailWidth: 6,
  },
  DAGGER_DOUBLE_JAB: {
    id: 'DAGGER_DOUBLE_JAB',
    weaponId: 'DAGGER_GLADIATOR',
    attackKind: 'NORMAL',
    label: 'Doble estocada',
    twoHanded: false,
    vfxPreset: 'THRUST_PIERCE',
    vfxScaleMultiplier: 0.62,
    vfxOffsetPx: 32,
    trailColor: 0x34d399,
    trailWidth: 7,
  },
  DAGGER_CROSS_CUT: {
    id: 'DAGGER_CROSS_CUT',
    weaponId: 'DAGGER_GLADIATOR',
    attackKind: 'NORMAL',
    label: 'Corte cruzado',
    twoHanded: false,
    vfxPreset: 'CROSS_SLASH',
    vfxScaleMultiplier: 0.78,
    vfxOffsetPx: 32,
    trailColor: 0x34d399,
    trailWidth: 8,
  },
  DAGGER_DUAL_HAND_HEAVY: {
    id: 'DAGGER_DUAL_HAND_HEAVY',
    weaponId: 'DAGGER_GLADIATOR',
    attackKind: 'HEAVY',
    label: 'Golpe fuerte con ambas manos',
    twoHanded: true,
    vfxPreset: 'CROSS_SLASH',
    vfxScaleMultiplier: 1.05,
    vfxOffsetPx: 38,
    trailColor: 0x10b981,
    trailWidth: 11,
  },
  DAGGER_FLURRY_SPECIAL: {
    id: 'DAGGER_FLURRY_SPECIAL',
    weaponId: 'DAGGER_GLADIATOR',
    attackKind: 'SPECIAL',
    label: 'Especial de ráfaga',
    twoHanded: true,
    vfxPreset: 'CROSS_SLASH',
    vfxScaleMultiplier: 1.18,
    vfxOffsetPx: 40,
    trailColor: 0x34d399,
    trailWidth: 12,
  },

  // --- 4. COMBAT AXE ---
  AXE_WIDE_HORIZONTAL: {
    id: 'AXE_WIDE_HORIZONTAL',
    weaponId: 'BATTLE_AXE',
    attackKind: 'NORMAL',
    label: 'Corte horizontal amplio',
    twoHanded: true,
    vfxPreset: 'CRESCENT_SLASH',
    vfxScaleMultiplier: 1.08,
    vfxOffsetPx: 38,
    trailColor: 0xfecaca,
    trailWidth: 12,
  },
  AXE_DIAGONAL_CHOP: {
    id: 'AXE_DIAGONAL_CHOP',
    weaponId: 'BATTLE_AXE',
    attackKind: 'NORMAL',
    label: 'Corte diagonal de hacha',
    twoHanded: true,
    vfxPreset: 'WIDE_SWEEP',
    vfxScaleMultiplier: 0.98,
    vfxOffsetPx: 40,
    trailColor: 0xfca5a5,
    trailWidth: 13,
  },
  AXE_SPIN_CLEAVE: {
    id: 'AXE_SPIN_CLEAVE',
    weaponId: 'BATTLE_AXE',
    attackKind: 'NORMAL',
    label: 'Giro con el hacha',
    twoHanded: true,
    vfxPreset: 'WIDE_SWEEP',
    vfxScaleMultiplier: 1.12,
    vfxOffsetPx: 36,
    trailColor: 0xf87171,
    trailWidth: 14,
  },
  AXE_OVERHEAD_CRUSH: {
    id: 'AXE_OVERHEAD_CRUSH',
    weaponId: 'BATTLE_AXE',
    attackKind: 'HEAVY',
    label: 'Golpe pesado descendente',
    twoHanded: true,
    vfxPreset: 'SLAM_IMPACT',
    vfxScaleMultiplier: 1.02,
    vfxOffsetPx: 46,
    trailColor: 0xef4444,
    trailWidth: 16,
    hasShockwave: true,
  },
  AXE_DEMOLISHER_SPECIAL: {
    id: 'AXE_DEMOLISHER_SPECIAL',
    weaponId: 'BATTLE_AXE',
    attackKind: 'SPECIAL',
    label: 'Especial de impacto demoledor',
    twoHanded: true,
    vfxPreset: 'SLAM_IMPACT',
    vfxScaleMultiplier: 1.32,
    vfxOffsetPx: 48,
    trailColor: 0xdc2626,
    trailWidth: 18,
    hasShockwave: true,
  },

  // --- 5. WAR MACE ---
  MACE_LATERAL_SMASH: {
    id: 'MACE_LATERAL_SMASH',
    weaponId: 'WAR_MACE',
    attackKind: 'NORMAL',
    label: 'Golpe lateral',
    twoHanded: false,
    vfxPreset: 'PUNCH_SWOOSH',
    vfxScaleMultiplier: 1.48,
    vfxOffsetPx: 34,
    trailColor: 0xfde68a,
    trailWidth: 12,
  },
  MACE_VERTICAL_SMASH: {
    id: 'MACE_VERTICAL_SMASH',
    weaponId: 'WAR_MACE',
    attackKind: 'NORMAL',
    label: 'Golpe vertical',
    twoHanded: true,
    vfxPreset: 'WIDE_SWEEP',
    vfxScaleMultiplier: 0.94,
    vfxOffsetPx: 36,
    trailColor: 0xfcd34d,
    trailWidth: 13,
  },
  MACE_TWO_HAND_SLAM: {
    id: 'MACE_TWO_HAND_SLAM',
    weaponId: 'WAR_MACE',
    attackKind: 'NORMAL',
    label: 'Ataque con ambas manos',
    twoHanded: true,
    vfxPreset: 'SLAM_IMPACT',
    vfxScaleMultiplier: 0.86,
    vfxOffsetPx: 38,
    trailColor: 0xfbbf24,
    trailWidth: 15,
    hasShockwave: true,
  },
  MACE_HEAVY_CRUSH: {
    id: 'MACE_HEAVY_CRUSH',
    weaponId: 'WAR_MACE',
    attackKind: 'HEAVY',
    label: 'Golpe pesado de gran impacto',
    twoHanded: true,
    vfxPreset: 'SLAM_IMPACT',
    vfxScaleMultiplier: 1.12,
    vfxOffsetPx: 44,
    trailColor: 0xf59e0b,
    trailWidth: 17,
    hasShockwave: true,
  },
  MACE_SHOCKWAVE_SPECIAL: {
    id: 'MACE_SHOCKWAVE_SPECIAL',
    weaponId: 'WAR_MACE',
    attackKind: 'SPECIAL',
    label: 'Especial con onda de choque',
    twoHanded: true,
    vfxPreset: 'SLAM_IMPACT',
    vfxScaleMultiplier: 1.4,
    vfxOffsetPx: 14,
    trailColor: 0xfbbf24,
    trailWidth: 19,
    hasShockwave: true,
  },

  // --- 6. GREATSWORD ---
  GREATSWORD_WIDE_HORIZONTAL: {
    id: 'GREATSWORD_WIDE_HORIZONTAL',
    weaponId: 'GREATSWORD',
    attackKind: 'NORMAL',
    label: 'Corte horizontal amplio de mandoble',
    twoHanded: true,
    vfxPreset: 'WIDE_SWEEP',
    vfxScaleMultiplier: 1.1,
    vfxOffsetPx: 46,
    trailColor: 0xddd6fe,
    trailWidth: 14,
  },
  GREATSWORD_DIAGONAL_CLEAVE: {
    id: 'GREATSWORD_DIAGONAL_CLEAVE',
    weaponId: 'GREATSWORD',
    attackKind: 'NORMAL',
    label: 'Corte diagonal de mandoble',
    twoHanded: true,
    vfxPreset: 'CRESCENT_SLASH',
    vfxScaleMultiplier: 1.28,
    vfxOffsetPx: 48,
    trailColor: 0xc4b5fd,
    trailWidth: 15,
  },
  GREATSWORD_BODY_SPIN: {
    id: 'GREATSWORD_BODY_SPIN',
    weaponId: 'GREATSWORD',
    attackKind: 'NORMAL',
    label: 'Giro corporal con el mandoble',
    twoHanded: true,
    vfxPreset: 'WIDE_SWEEP',
    vfxScaleMultiplier: 1.24,
    vfxOffsetPx: 42,
    trailColor: 0xa78bfa,
    trailWidth: 16,
  },
  GREATSWORD_OVERHEAD_HEAVY: {
    id: 'GREATSWORD_OVERHEAD_HEAVY',
    weaponId: 'GREATSWORD',
    attackKind: 'HEAVY',
    label: 'Golpe pesado descendente',
    twoHanded: true,
    vfxPreset: 'WIDE_SWEEP',
    vfxScaleMultiplier: 1.38,
    vfxOffsetPx: 54,
    trailColor: 0x8b5cf6,
    trailWidth: 18,
    hasShockwave: true,
  },
  GREATSWORD_SOVEREIGN_SPECIAL: {
    id: 'GREATSWORD_SOVEREIGN_SPECIAL',
    weaponId: 'GREATSWORD',
    attackKind: 'SPECIAL',
    label: 'Especial de barrido potente',
    twoHanded: true,
    vfxPreset: 'SLAM_IMPACT',
    vfxScaleMultiplier: 1.38,
    vfxOffsetPx: 54,
    trailColor: 0xc084fc,
    trailWidth: 20,
    hasShockwave: true,
  },

  // --- 7. ROYAL HALBERD ---
  HALBERD_LONG_THRUST: {
    id: 'HALBERD_LONG_THRUST',
    weaponId: 'ROYAL_HALBERD',
    attackKind: 'NORMAL',
    label: 'Estocada larga',
    twoHanded: true,
    vfxPreset: 'THRUST_PIERCE',
    vfxScaleMultiplier: 0.98,
    vfxOffsetPx: 62,
    trailColor: 0xfde68a,
    trailWidth: 10,
  },
  HALBERD_LATERAL_SWEEP: {
    id: 'HALBERD_LATERAL_SWEEP',
    weaponId: 'ROYAL_HALBERD',
    attackKind: 'NORMAL',
    label: 'Barrido lateral',
    twoHanded: true,
    vfxPreset: 'WIDE_SWEEP',
    vfxScaleMultiplier: 1.18,
    vfxOffsetPx: 54,
    trailColor: 0xfcd34d,
    trailWidth: 13,
  },
  HALBERD_DOWNWARD_CHOP: {
    id: 'HALBERD_DOWNWARD_CHOP',
    weaponId: 'ROYAL_HALBERD',
    attackKind: 'NORMAL',
    label: 'Corte descendente',
    twoHanded: true,
    vfxPreset: 'CRESCENT_SLASH',
    vfxScaleMultiplier: 1.24,
    vfxOffsetPx: 56,
    trailColor: 0xfbbf24,
    trailWidth: 13,
  },
  HALBERD_LOW_SWEEP: {
    id: 'HALBERD_LOW_SWEEP',
    weaponId: 'ROYAL_HALBERD',
    attackKind: 'NORMAL',
    label: 'Barrido bajo',
    twoHanded: true,
    vfxPreset: 'WIDE_SWEEP',
    vfxScaleMultiplier: 1.22,
    vfxOffsetPx: 54,
    trailColor: 0xf59e0b,
    trailWidth: 14,
  },
  HALBERD_EXTENDED_SWEEP: {
    id: 'HALBERD_EXTENDED_SWEEP',
    weaponId: 'ROYAL_HALBERD',
    attackKind: 'HEAVY',
    label: 'Barrido fuerte de gran alcance',
    twoHanded: true,
    vfxPreset: 'WIDE_SWEEP',
    vfxScaleMultiplier: 1.4,
    vfxOffsetPx: 62,
    trailColor: 0xfbbf24,
    trailWidth: 16,
    hasShockwave: true,
  },
  HALBERD_WHIRLWIND_SPECIAL: {
    id: 'HALBERD_WHIRLWIND_SPECIAL',
    weaponId: 'ROYAL_HALBERD',
    attackKind: 'SPECIAL',
    label: 'Especial circular 360°',
    twoHanded: true,
    vfxPreset: 'WIDE_SWEEP',
    vfxScaleMultiplier: 1.48,
    vfxOffsetPx: 24,
    trailColor: 0xf59e0b,
    trailWidth: 18,
    hasShockwave: true,
  },

  // --- 8. HUNTER BOW ---
  BOW_IDLE_GUARD: {
    id: 'BOW_IDLE_GUARD',
    weaponId: 'HUNTER_BOW',
    attackKind: 'NORMAL',
    label: 'Guardia de arco',
    twoHanded: true,
    vfxPreset: 'BOW_SHOT',
    vfxScaleMultiplier: 0.7,
    vfxOffsetPx: 28,
    trailColor: 0xd9f99d,
    trailWidth: 4,
  },
  BOW_PREPARE_ARROW: {
    id: 'BOW_PREPARE_ARROW',
    weaponId: 'HUNTER_BOW',
    attackKind: 'NORMAL',
    label: 'Preparar flecha',
    twoHanded: true,
    vfxPreset: 'BOW_SHOT',
    vfxScaleMultiplier: 0.72,
    vfxOffsetPx: 30,
    trailColor: 0xfef3c7,
    trailWidth: 5,
  },
  BOW_DRAW_STRING: {
    id: 'BOW_DRAW_STRING',
    weaponId: 'HUNTER_BOW',
    attackKind: 'NORMAL',
    label: 'Tensar cuerda',
    twoHanded: true,
    vfxPreset: 'BOW_SHOT',
    vfxScaleMultiplier: 0.85,
    vfxOffsetPx: 32,
    trailColor: 0xfbbf24,
    trailWidth: 6,
  },
  BOW_HOLD_FULL: {
    id: 'BOW_HOLD_FULL',
    weaponId: 'HUNTER_BOW',
    attackKind: 'NORMAL',
    label: 'Mantener cuerda cargada',
    twoHanded: true,
    vfxPreset: 'BOW_PIERCE',
    vfxScaleMultiplier: 0.95,
    vfxOffsetPx: 36,
    trailColor: 0xa3e635,
    trailWidth: 7,
  },
  BOW_RELEASE_NORMAL: {
    id: 'BOW_RELEASE_NORMAL',
    weaponId: 'HUNTER_BOW',
    attackKind: 'NORMAL',
    label: 'Disparo normal',
    twoHanded: true,
    vfxPreset: 'BOW_SHOT',
    vfxScaleMultiplier: 0.82,
    vfxOffsetPx: 34,
    trailColor: 0xd9f99d,
    trailWidth: 6,
  },
  BOW_RELEASE_CHARGED: {
    id: 'BOW_RELEASE_CHARGED',
    weaponId: 'HUNTER_BOW',
    attackKind: 'NORMAL',
    label: 'Disparo cargado',
    twoHanded: true,
    vfxPreset: 'BOW_PIERCE',
    vfxScaleMultiplier: 0.96,
    vfxOffsetPx: 40,
    trailColor: 0xa3e635,
    trailWidth: 8,
  },
  BOW_PIERCING_HEAVY: {
    id: 'BOW_PIERCING_HEAVY',
    weaponId: 'HUNTER_BOW',
    attackKind: 'HEAVY',
    label: 'Disparo perforante',
    twoHanded: true,
    vfxPreset: 'BOW_PIERCE',
    vfxScaleMultiplier: 1.18,
    vfxOffsetPx: 46,
    trailColor: 0x84cc16,
    trailWidth: 10,
    hasShockwave: true,
  },
  BOW_TRIPLE_VOLLEY_SPECIAL: {
    id: 'BOW_TRIPLE_VOLLEY_SPECIAL',
    weaponId: 'HUNTER_BOW',
    attackKind: 'SPECIAL',
    label: 'Salva de triple flecha',
    twoHanded: true,
    vfxPreset: 'BOW_VOLLEY',
    vfxScaleMultiplier: 1.15,
    vfxOffsetPx: 42,
    trailColor: 0x4ade80,
    trailWidth: 9,
  },
  BOW_RECOVERY: {
    id: 'BOW_RECOVERY',
    weaponId: 'HUNTER_BOW',
    attackKind: 'NORMAL',
    label: 'Recuperación de arco',
    twoHanded: true,
    vfxPreset: 'BOW_SHOT',
    vfxScaleMultiplier: 0.7,
    vfxOffsetPx: 28,
    trailColor: 0xd9f99d,
    trailWidth: 4,
  },
};

// ============================================================================
// UTILIDADES MATEMÁTICAS Y CURVAS DE EASING
// ============================================================================

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  const c = clamp(t, 0, 1);
  return 1 - Math.pow(1 - c, 3);
}

function easeInOutQuad(t: number): number {
  const c = clamp(t, 0, 1);
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2;
}

function easeOutBack(t: number): number {
  const c = clamp(t, 0, 1);
  const c1 = 1.65;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(c - 1, 3) + c1 * Math.pow(c - 1, 2);
}

function shortestAngleDelta(fromRad: number, toRad: number): number {
  let diff = (toRad - fromRad) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function deterministicParity(attackId: number, comboStep: number): 0 | 1 {
  const hash = Math.abs(Math.floor(attackId) * 31 + Math.floor(comboStep) * 17);
  return (hash & 1) as 0 | 1;
}

// ============================================================================
// RESOLUCIÓN DETERMINISTA DE MOVIMIENTO / COMBO / VARIACIÓN
// ============================================================================

export function resolveMedievalMoveChoreography(params: {
  weaponId: MedievalWeaponId;
  attackKind: MedievalAttackKind;
  comboStep: number;
  attackId: number;
  attackPhase?: MedievalAttackPhase;
  bowCharging?: boolean;
  bowChargeRatio?: number;
  bowChargeTier?: MedievalBowChargeTier;
}): ResolvedMoveSelection {
  const step = Math.max(1, Math.floor(params.comboStep || 1));
  const safeId = Math.max(0, Math.floor(params.attackId || 0));
  const parity = deterministicParity(safeId, step);

  if (params.weaponId === 'HUNTER_BOW') {
    if (params.bowCharging) {
      const ratio = clamp(params.bowChargeRatio ?? 0, 0, 1);
      const id: MedievalMoveAnimationId =
        params.bowChargeTier === 'FULL'
          ? 'BOW_HOLD_FULL'
          : ratio < 0.28
            ? 'BOW_PREPARE_ARROW'
            : 'BOW_DRAW_STRING';
      return {
        move: MEDIEVAL_WEAPON_MOVE_CATALOG[id],
        variationIndex: 0,
        flipVfxY: false,
        activePulseStep: 1,
      };
    }
    if (params.attackPhase === 'RECOVERY') {
      return {
        move: MEDIEVAL_WEAPON_MOVE_CATALOG.BOW_RECOVERY,
        variationIndex: 0,
        flipVfxY: false,
        activePulseStep: 1,
      };
    }
    if (params.attackKind === 'SPECIAL') {
      return {
        move: MEDIEVAL_WEAPON_MOVE_CATALOG.BOW_TRIPLE_VOLLEY_SPECIAL,
        variationIndex: 0,
        flipVfxY: false,
        activePulseStep: 1,
      };
    }
    if (params.attackKind === 'HEAVY') {
      return {
        move: MEDIEVAL_WEAPON_MOVE_CATALOG.BOW_PIERCING_HEAVY,
        variationIndex: 0,
        flipVfxY: false,
        activePulseStep: 1,
      };
    }
    const charged =
      params.bowChargeTier === 'FULL' || params.bowChargeTier === 'MEDIUM';
    const id: MedievalMoveAnimationId =
      params.attackPhase === 'IDLE'
        ? 'BOW_IDLE_GUARD'
        : charged
          ? 'BOW_RELEASE_CHARGED'
          : 'BOW_RELEASE_NORMAL';
    return {
      move: MEDIEVAL_WEAPON_MOVE_CATALOG[id],
      variationIndex: charged ? 1 : 0,
      flipVfxY: false,
      activePulseStep: 1,
    };
  }

  let moveId: MedievalMoveAnimationId;
  let flipVfxY = false;

  switch (params.weaponId) {
    case 'SPEAR_BASIC': {
      if (params.attackKind === 'SPECIAL') {
        moveId = 'SPEAR_PIERCE_SPECIAL';
        flipVfxY = step % 2 === 0;
      } else if (params.attackKind === 'HEAVY') {
        moveId = 'SPEAR_LUNGE_HEAVY';
        flipVfxY = false;
      } else {
        const mod = ((step - 1) % 3) + 1;
        if (mod === 1) {
          moveId = 'SPEAR_FRONT_THRUST';
          flipVfxY = parity === 1;
        } else if (mod === 2) {
          moveId = 'SPEAR_DIAGONAL_THRUST';
          flipVfxY = parity === 0;
        } else {
          moveId = 'SPEAR_HORIZONTAL_SWEEP';
          flipVfxY = parity === 1;
        }
      }
      break;
    }

    case 'SWORD_IRON': {
      if (params.attackKind === 'SPECIAL') {
        moveId = 'SWORD_TRIPLE_SEQUENCE';
        flipVfxY = step % 2 === 0;
      } else if (params.attackKind === 'HEAVY') {
        moveId = 'SWORD_OVERHEAD_HEAVY';
        flipVfxY = false;
      } else {
        const mod = ((step - 1) % 3) + 1;
        if (mod === 1) {
          moveId = 'SWORD_HORIZONTAL_SLASH';
          flipVfxY = false;
        } else if (mod === 2) {
          moveId = 'SWORD_DIAGONAL_SLASH';
          flipVfxY = true;
        } else {
          moveId = 'SWORD_UPPERCUT_SLASH';
          flipVfxY = parity === 1;
        }
      }
      break;
    }

    case 'DAGGER_GLADIATOR': {
      if (params.attackKind === 'SPECIAL') {
        moveId = 'DAGGER_FLURRY_SPECIAL';
        flipVfxY = step % 2 === 0;
      } else if (params.attackKind === 'HEAVY') {
        moveId = 'DAGGER_DUAL_HAND_HEAVY';
        flipVfxY = step % 2 === 0;
      } else {
        const mod = ((step - 1) % 3) + 1;
        if (mod === 1) {
          moveId = 'DAGGER_QUICK_ALT_RIGHT';
          flipVfxY = false;
        } else if (mod === 2) {
          moveId = 'DAGGER_QUICK_ALT_LEFT';
          flipVfxY = true;
        } else {
          moveId = parity === 0 ? 'DAGGER_CROSS_CUT' : 'DAGGER_DOUBLE_JAB';
          flipVfxY = parity === 1;
        }
      }
      break;
    }

    case 'BATTLE_AXE': {
      if (params.attackKind === 'SPECIAL') {
        moveId = 'AXE_DEMOLISHER_SPECIAL';
        flipVfxY = false;
      } else if (params.attackKind === 'HEAVY') {
        moveId = 'AXE_OVERHEAD_CRUSH';
        flipVfxY = false;
      } else {
        const mod = ((step - 1) % 3) + 1;
        if (mod === 1) {
          moveId = 'AXE_WIDE_HORIZONTAL';
          flipVfxY = false;
        } else if (mod === 2) {
          moveId = 'AXE_DIAGONAL_CHOP';
          flipVfxY = true;
        } else {
          moveId = 'AXE_SPIN_CLEAVE';
          flipVfxY = parity === 1;
        }
      }
      break;
    }

    case 'WAR_MACE': {
      if (params.attackKind === 'SPECIAL') {
        moveId = 'MACE_SHOCKWAVE_SPECIAL';
        flipVfxY = false;
      } else if (params.attackKind === 'HEAVY') {
        moveId = 'MACE_HEAVY_CRUSH';
        flipVfxY = false;
      } else {
        const mod = ((step - 1) % 3) + 1;
        if (mod === 1) {
          moveId = 'MACE_LATERAL_SMASH';
          flipVfxY = parity === 1;
        } else if (mod === 2) {
          moveId = 'MACE_VERTICAL_SMASH';
          flipVfxY = false;
        } else {
          moveId = 'MACE_TWO_HAND_SLAM';
          flipVfxY = false;
        }
      }
      break;
    }

    case 'GREATSWORD': {
      if (params.attackKind === 'SPECIAL') {
        moveId = 'GREATSWORD_SOVEREIGN_SPECIAL';
        flipVfxY = false;
      } else if (params.attackKind === 'HEAVY') {
        moveId = 'GREATSWORD_OVERHEAD_HEAVY';
        flipVfxY = false;
      } else {
        const mod = ((step - 1) % 3) + 1;
        if (mod === 1) {
          moveId = 'GREATSWORD_WIDE_HORIZONTAL';
          flipVfxY = false;
        } else if (mod === 2) {
          moveId = 'GREATSWORD_DIAGONAL_CLEAVE';
          flipVfxY = true;
        } else {
          moveId = 'GREATSWORD_BODY_SPIN';
          flipVfxY = parity === 1;
        }
      }
      break;
    }

    case 'ROYAL_HALBERD': {
      if (params.attackKind === 'SPECIAL') {
        moveId = 'HALBERD_WHIRLWIND_SPECIAL';
        flipVfxY = step % 2 === 0;
      } else if (params.attackKind === 'HEAVY') {
        moveId = 'HALBERD_EXTENDED_SWEEP';
        flipVfxY = false;
      } else {
        const mod = ((step - 1) % 3) + 1;
        if (mod === 1) {
          moveId = 'HALBERD_LONG_THRUST';
          flipVfxY = false;
        } else if (mod === 2) {
          moveId = 'HALBERD_LATERAL_SWEEP';
          flipVfxY = true;
        } else {
          moveId =
            parity === 0 ? 'HALBERD_DOWNWARD_CHOP' : 'HALBERD_LOW_SWEEP';
          flipVfxY = parity === 1;
        }
      }
      break;
    }
  }

  return {
    move: MEDIEVAL_WEAPON_MOVE_CATALOG[moveId],
    variationIndex: parity,
    flipVfxY,
    activePulseStep: step,
  };
}

// ============================================================================
// EVALUADOR DE LOCOMOCIÓN Y ESTADOS CORPORALES DEL GLADIADOR
// ============================================================================

export function evaluateMedievalLocomotion(
  input: GladiatorLocomotionInput
): GladiatorLocomotionOutput {
  const safeDt = clamp(Number.isFinite(input.dtSec) ? input.dtSec : 0.016, 0.001, 0.1);
  const speed = Math.hypot(input.vx, input.vy);
  const isMoving = input.alive && !input.knockedOut && speed > 14;
  const isRunning = isMoving && speed > 155 && !input.blocking && !input.bowCharging;

  let state: GladiatorLocomotionState = 'IDLE';
  if (input.knockedOut || !input.alive) {
    state = 'KNOCKED_OUT';
  } else if (input.celebrating) {
    state = 'VICTORY';
  } else if (input.dodging) {
    state = 'DODGE';
  } else if (input.guardBroken || input.staggered) {
    state = 'STUNNED';
  } else if (input.hitFlinchRemainingMs > 0) {
    state = 'HIT_FLINCH';
  } else if (input.blocking) {
    state = 'BLOCK';
  } else if (isRunning) {
    state = 'RUN';
  } else if (isMoving) {
    state = 'WALK';
  }

  // Avance de zancada estrictamente proporcional a velocidad real (cero deslizamiento en reposo)
  let nextWalkPhase = input.walkPhase;
  let emitDust = false;
  let dustIntensity = 0;

  if (isMoving) {
    const strideFreq = clamp(speed / 24, 4.5, 16);
    const prevHalfStep = Math.floor(input.walkPhase / Math.PI);
    nextWalkPhase = input.walkPhase + safeDt * strideFreq;
    const nextHalfStep = Math.floor(nextWalkPhase / Math.PI);
    if (nextHalfStep !== prevHalfStep && (isRunning || speed > 125)) {
      emitDust = true;
      dustIntensity = clamp((speed - 110) / 170, 0.25, 1);
    }
  } else {
    // Decaimiento suave a 0 sin reiniciar bruscamente
    nextWalkPhase = input.walkPhase;
  }

  // Aceleración / frenado en el marco local del gladiador
  const ax = (input.vx - input.prevVx) / safeDt;
  const ay = (input.vy - input.prevVy) / safeDt;
  const cosA = Math.cos(input.aimAngle);
  const sinA = Math.sin(input.aimAngle);
  const localFwdAccel = ax * cosA + ay * sinA;
  const localLatAccel = -ax * sinA + ay * cosA;
  const localFwdVel = input.vx * cosA + input.vy * sinA;
  const localLatVel = -input.vx * sinA + input.vy * cosA;

  // Detectar frenado brusco para polvo sutil en pies
  const prevSpeed = Math.hypot(input.prevVx, input.prevVy);
  if (input.alive && !input.knockedOut && prevSpeed > 160 && speed < prevSpeed - 55) {
    emitDust = true;
    dustIntensity = Math.max(dustIntensity, 0.85);
  }

  // Velocidad angular de giro para inclinación orgánica al rotar con mouse/joystick
  const angVel = shortestAngleDelta(input.prevAimAngle, input.aimAngle) / safeDt;
  const turnLean = clamp(angVel * 0.018, -0.14, 0.14);

  let bodyOffsetX = 0;
  let bodyOffsetY = 0;
  let bodyRotationOffset = 0;
  let bodyScaleX = 1;
  let bodyScaleY = 1;
  let rootOffsetY = 0;
  let rootAlpha = 1;

  if (state === 'KNOCKED_OUT') {
    bodyScaleX = 0.92;
    bodyScaleY = 0.72;
    bodyRotationOffset = 1.1;
    rootAlpha = 0.74;
  } else if (state === 'VICTORY') {
    rootOffsetY = -Math.abs(Math.sin(input.timeMs * 0.011)) * 13;
    const bounce = Math.sin(input.timeMs * 0.022) * 0.04;
    bodyScaleX = 1.06 + bounce;
    bodyScaleY = 1.06 - bounce;
    bodyRotationOffset = Math.sin(input.timeMs * 0.011) * 0.1;
  } else if (state === 'DODGE') {
    bodyOffsetX = 5;
    bodyScaleX = 1.16;
    bodyScaleY = 0.86;
    bodyRotationOffset = clamp(localLatVel * 0.0008, -0.22, 0.22);
    rootAlpha = 0.68;
  } else if (state === 'STUNNED') {
    const wobble = Math.sin(input.timeMs * 0.024);
    bodyOffsetX = -3 + wobble * 2.5;
    bodyOffsetY = Math.cos(input.timeMs * 0.02) * 2.5;
    bodyRotationOffset = wobble * 0.22;
    bodyScaleX = 0.96;
    bodyScaleY = 1.04;
  } else if (state === 'HIT_FLINCH') {
    const flinchRatio = clamp(input.hitFlinchRemainingMs / 170, 0, 1);
    const localHitAngle = input.hitFlinchAngle - input.aimAngle;
    bodyOffsetX = Math.cos(localHitAngle) * 6.5 * flinchRatio;
    bodyOffsetY = Math.sin(localHitAngle) * 6.5 * flinchRatio;
    bodyRotationOffset = Math.sin(localHitAngle) * 0.2 * flinchRatio;
    bodyScaleX = 1 - 0.1 * flinchRatio;
    bodyScaleY = 1 + 0.1 * flinchRatio;
  } else if (state === 'BLOCK') {
    const braceBreath = Math.sin(input.timeMs * 0.006) * 0.018;
    const stride = isMoving ? Math.sin(nextWalkPhase) * 1.4 : 0;
    bodyOffsetX = -2.5;
    bodyOffsetY = stride;
    bodyRotationOffset = -0.1 + turnLean * 0.5;
    bodyScaleX = 0.94 - braceBreath;
    bodyScaleY = 1.06 + braceBreath;
  } else if (state === 'RUN' || state === 'WALK') {
    const speedFactor = clamp(speed / 248, 0.2, 1.15);
    const strideSin = Math.sin(nextWalkPhase);
    const strideCos = Math.cos(nextWalkPhase * 2);
    const accelLeanX = clamp(localFwdAccel * 0.0022, -3.5, 3.8);
    const accelLeanY = clamp(localLatAccel * 0.0018, -2.5, 2.5);
    bodyOffsetX = clamp(localFwdVel * 0.012, -3.2, 4.2) + accelLeanX;
    bodyOffsetY = strideSin * (isRunning ? 2.6 : 1.5) * speedFactor + accelLeanY * 0.5;
    bodyRotationOffset =
      strideSin * (isRunning ? 0.095 : 0.05) * speedFactor +
      clamp(localLatVel * 0.00045, -0.1, 0.1) +
      turnLean;
    bodyScaleX = 1 + strideCos * 0.03 * speedFactor + (isRunning ? 0.03 : 0);
    bodyScaleY = 1 - strideCos * 0.025 * speedFactor - (isRunning ? 0.02 : 0);
  } else {
    // IDLE de combate: respiración sutil + postura viva sin deslizamiento
    const breath = Math.sin(input.timeMs * 0.0042);
    bodyOffsetX = breath * 0.7;
    bodyOffsetY = 0;
    bodyRotationOffset = breath * 0.025 + turnLean;
    bodyScaleX = 1 + breath * 0.022;
    bodyScaleY = 1 - breath * 0.018;
  }

  return {
    state,
    nextWalkPhase,
    speedPxPerSec: speed,
    isMoving,
    isRunning,
    bodyOffsetX,
    bodyOffsetY,
    bodyRotationOffset,
    bodyScaleX,
    bodyScaleY,
    rootOffsetY,
    rootAlpha,
    emitDust,
    dustIntensity,
  };
}

// ============================================================================
// EVALUADOR DE POSE DE COMBATE POR ARMA, FASE Y COMBO
// ============================================================================

function computeWeaponTipAndBase(
  weaponX: number,
  weaponY: number,
  weaponRotation: number,
  weaponScaleY: number,
  bladeLengthPx: number
): { tipX: number; tipY: number; baseX: number; baseY: number } {
  // Sprite del arma apunta nativamente hacia -Y; a rot=PI/2 apunta a +X
  const dirAngle = weaponRotation - Math.PI / 2;
  const dx = Math.cos(dirAngle);
  const dy = Math.sin(dirAngle);
  const len = bladeLengthPx * Math.max(0.75, weaponScaleY);
  return {
    tipX: weaponX + dx * len,
    tipY: weaponY + dy * len,
    baseX: weaponX + dx * (len * 0.25),
    baseY: weaponY + dy * (len * 0.25),
  };
}

function getWeaponBladeVisualLength(weaponId: MedievalWeaponId): number {
  switch (weaponId) {
    case 'ROYAL_HALBERD':
      return 64;
    case 'GREATSWORD':
      return 58;
    case 'SPEAR_BASIC':
      return 56;
    case 'BATTLE_AXE':
      return 48;
    case 'WAR_MACE':
      return 44;
    case 'SWORD_IRON':
      return 44;
    case 'DAGGER_GLADIATOR':
      return 30;
    case 'HUNTER_BOW':
      return 28;
  }
}

export function evaluateMedievalCombatPose(
  input: MedievalCombatPoseInput
): MedievalCombatPoseOutput {
  const weapon = getMedievalWeaponSpec(input.weaponId);
  const baseRot = Math.PI / 2;
  const loc = input.locomotion;
  const moveSelection = resolveMedievalMoveChoreography({
    weaponId: input.weaponId,
    attackKind: input.attackKind,
    comboStep: input.comboStep,
    attackId: input.attackId,
    attackPhase: input.attackPhase,
    bowCharging: input.bowCharging,
    bowChargeRatio: input.bowChargeRatio,
    bowChargeTier: input.bowChargeTier,
  });

  // Valores base de cuerpo a partir de locomoción
  let bodyOffsetX = loc.bodyOffsetX;
  let bodyOffsetY = loc.bodyOffsetY;
  let bodyRotationOffset = loc.bodyRotationOffset;
  let bodyScaleX = loc.bodyScaleX;
  let bodyScaleY = loc.bodyScaleY;

  // Escudo base (se sobrescribe si bloquea o usa arma a dos manos)
  let shieldX = input.blocking ? 28 : 16;
  let shieldY = input.blocking ? 0 : -20;
  let shieldRotation = input.blocking ? baseRot : baseRot - 0.5;
  let shieldScale = input.blocking ? 0.96 : 0.76;
  let shieldAlpha = 1;

  // Manos base
  let leftHandX = input.blocking ? 22 : 14;
  let leftHandY = input.blocking ? -6 : -18;
  let rightHandX = 16;
  let rightHandY = 17;

  // Arma base
  let weaponX = 22;
  let weaponY = 18;
  let weaponRotation = baseRot + 0.18;
  let weaponScaleX = weapon.spriteScale;
  let weaponScaleY = weapon.spriteScale;
  let weaponOriginX = 0.5;
  let weaponOriginY = 0.72;
  let weaponTint = weapon.tintColor;
  let weaponTextureMode: 'DEFAULT' | 'BOW_IDLE' | 'BOW_DRAWN' = 'DEFAULT';
  let trailActive = false;

  // --- ESTADOS GLOBALES DE CELEBRACIÓN / KO ---
  if (input.celebrating) {
    const wave = Math.sin(input.timeMs * 0.015) * 0.38;
    weaponX = 21;
    weaponY = -18;
    weaponRotation = baseRot - 0.85 + wave;
    rightHandX = 16;
    rightHandY = -12;
    shieldX = 12;
    shieldY = 20;
    shieldRotation = baseRot + 0.6;
    leftHandX = 10;
    leftHandY = 15;
    if (weapon.attackStyle === 'RANGED') {
      weaponOriginY = 0.55;
      weaponTextureMode = 'BOW_IDLE';
    }
    return buildPoseOutput();
  }

  if (input.knockedOut) {
    weaponX = 14;
    weaponY = 24;
    weaponRotation = baseRot + 0.9;
    rightHandX = 11;
    rightHandY = 20;
    shieldX = 12;
    shieldY = -22;
    shieldRotation = baseRot - 1.1;
    if (weapon.attackStyle === 'RANGED') {
      weaponOriginY = 0.55;
      weaponTextureMode = 'BOW_IDLE';
    }
    return buildPoseOutput();
  }

  // --- PROGRESO NORMALIZADO `t` EN FASE DE ATAQUE ---
  const moveSpec = weapon.moves[input.attackKind] ?? weapon.moves.NORMAL;
  const totalPhaseMs =
    input.attackPhase === 'WINDUP'
      ? Math.max(1, moveSpec.windupMs)
      : input.attackPhase === 'ACTIVE'
        ? Math.max(1, moveSpec.activeMs)
        : Math.max(1, moveSpec.recoveryMs);
  const t = clamp(1 - input.phaseRemainingMs / totalPhaseMs, 0, 1);

  // ============================================================================
  // 8. HUNTER BOW — ESTADOS COMPLETOS DE ARCO
  // ============================================================================
  if (weapon.attackStyle === 'RANGED') {
    weaponOriginX = 0.5;
    weaponOriginY = 0.55;
    // El arquero guarda el escudo a la espalda/costado para tensar con ambas manos
    if (!input.blocking) {
      shieldX = -10;
      shieldY = -18;
      shieldRotation = baseRot - 1.35;
      shieldScale = 0.62;
      shieldAlpha = 0.72;
    }

    if (input.bowCharging) {
      weaponTextureMode = 'BOW_DRAWN';
      const r = clamp(input.bowChargeRatio, 0, 1);
      const isFull = input.bowChargeTier === 'FULL';
      const tremor = isFull ? Math.sin(input.timeMs * 0.048) * 0.95 : 0;
      const bowX = lerp(24, 15.5, r) + tremor * 0.35;
      const bowY = 1.5 + tremor;
      const pullHandX = lerp(14, -4, r);
      weaponX = bowX;
      weaponY = bowY;
      weaponRotation = baseRot + tremor * 0.025;
      weaponScaleX = weapon.spriteScale * (1 + 0.16 * r);
      weaponScaleY = weapon.spriteScale * (1 - 0.09 * r);
      weaponTint = isFull
        ? 0xd9f99d
        : input.bowChargeTier === 'MEDIUM'
          ? 0xfde68a
          : weapon.tintColor;
      // Mano izquierda sostiene el cuerpo del arco, mano derecha tensa la cuerda hacia atrás
      leftHandX = bowX - 1;
      leftHandY = bowY - 7;
      rightHandX = pullHandX;
      rightHandY = 5 + tremor * 0.5;
      bodyOffsetX -= 2.5 * r;
      bodyRotationOffset -= 0.14 * r;
      bodyScaleX *= 1 - 0.04 * r;
      bodyScaleY *= 1 + 0.04 * r;
      return buildPoseOutput();
    }

    if (input.attackPhase === 'IDLE') {
      weaponTextureMode = 'BOW_IDLE';
      const sway = loc.isMoving
        ? Math.sin(loc.nextWalkPhase) * 2.2
        : Math.sin(input.timeMs * 0.0042) * 0.9;
      weaponX = input.blocking ? 15 : 22;
      weaponY = (input.blocking ? 14 : 4) + sway * 0.45;
      weaponRotation = baseRot + (input.blocking ? 0.38 : 0.08 + sway * 0.02);
      rightHandX = input.blocking ? 12 : 15;
      rightHandY = (input.blocking ? 14 : 9) + sway * 0.35;
      if (!input.blocking) {
        leftHandX = 21;
        leftHandY = -5 + sway * 0.3;
      }
      return buildPoseOutput();
    }

    const scaleBoost =
      input.attackKind === 'SPECIAL'
        ? 1.16
        : input.attackKind === 'HEAVY'
          ? 1.12
          : 1.02;

    if (input.attackPhase === 'WINDUP') {
      weaponTextureMode = 'BOW_DRAWN';
      const e = easeOutCubic(t);
      const isSpecial = input.attackKind === 'SPECIAL';
      const isHeavy = input.attackKind === 'HEAVY';
      const fanTilt = isSpecial ? Math.sin(t * Math.PI) * 0.18 : 0;
      weaponX = lerp(22, isHeavy ? 14 : 16, e);
      weaponY = 2;
      weaponRotation = baseRot + fanTilt;
      weaponScaleX = weapon.spriteScale * scaleBoost * (1 + (isHeavy ? 0.18 : 0.12) * e);
      weaponScaleY = weapon.spriteScale * scaleBoost * (1 - (isHeavy ? 0.1 : 0.07) * e);
      weaponTint = isSpecial
        ? 0xbbf7d0
        : isHeavy
          ? 0xfde68a
          : weapon.tintColor;
      leftHandX = weaponX;
      leftHandY = -6;
      rightHandX = lerp(14, isHeavy ? -5 : -2, e);
      rightHandY = 5;
      bodyOffsetX -= (isHeavy ? 4.5 : 3) * e;
      bodyRotationOffset -= (isHeavy ? 0.2 : 0.12) * e;
    } else if (input.attackPhase === 'ACTIVE') {
      weaponTextureMode = 'BOW_IDLE';
      const snap = easeOutCubic(t);
      const recoilKick =
        input.attackKind === 'HEAVY'
          ? 7
          : input.attackKind === 'SPECIAL'
            ? 5.5
            : 3.5;
      weaponX = lerp(27, 21, snap);
      weaponY = 2;
      weaponRotation = baseRot - (1 - snap) * 0.14;
      weaponScaleX = weapon.spriteScale * scaleBoost * lerp(0.92, 1.04, snap);
      weaponScaleY = weapon.spriteScale * scaleBoost * lerp(1.08, 1.0, snap);
      leftHandX = weaponX - 1;
      leftHandY = -6;
      rightHandX = lerp(-3, 10, snap);
      rightHandY = lerp(5, 8, snap);
      bodyOffsetX -= recoilKick * (1 - snap);
      bodyScaleX *= 1 - 0.06 * (1 - snap);
      bodyScaleY *= 1 + 0.06 * (1 - snap);
    } else {
      weaponTextureMode = 'BOW_IDLE';
      const rec = easeInOutQuad(t);
      weaponX = lerp(21, 22, rec);
      weaponY = lerp(2, 4, rec);
      weaponRotation = baseRot + lerp(-0.08, 0.08, rec);
      weaponScaleX = weapon.spriteScale;
      weaponScaleY = weapon.spriteScale;
      leftHandX = lerp(20, 21, rec);
      leftHandY = lerp(-6, -5, rec);
      rightHandX = lerp(10, 15, rec);
      rightHandY = lerp(8, 9, rec);
    }
    return buildPoseOutput();
  }

  // ============================================================================
  // POSTURA DE REPOSO / LOCOMOCIÓN CUERPO A CUERPO (ESPECÍFICA POR ARMA)
  // ============================================================================
  if (input.attackPhase === 'IDLE') {
    const stride = loc.isMoving
      ? Math.sin(loc.nextWalkPhase) * (loc.isRunning ? 1.0 : 0.55)
      : 0;
    const breath = Math.sin(input.timeMs * 0.0042);
    const guardTuck = input.blocking ? 1 : 0;

    switch (input.weaponId) {
      case 'SPEAR_BASIC':
        weaponX = lerp(20, 15, guardTuck) + stride * 2.2;
        weaponY = lerp(16, 19, guardTuck) + breath * 0.9;
        weaponRotation = baseRot + lerp(0.06, 0.32, guardTuck) + stride * 0.05;
        rightHandX = weaponX - 6;
        rightHandY = weaponY + 1;
        break;
      case 'SWORD_IRON':
        weaponX = lerp(21, 15, guardTuck) + stride * 1.8;
        weaponY = lerp(17, 20, guardTuck) + breath * 1.1;
        weaponRotation = baseRot + lerp(0.24, 0.52, guardTuck) + stride * 0.09;
        rightHandX = weaponX - 5;
        rightHandY = weaponY;
        break;
      case 'DAGGER_GLADIATOR':
        weaponX = lerp(22, 16, guardTuck) + stride * 2.4;
        weaponY = lerp(14, 18, guardTuck) + breath * 1.2;
        weaponRotation = baseRot + lerp(0.32, 0.58, guardTuck) + stride * 0.14;
        rightHandX = weaponX - 4;
        rightHandY = weaponY;
        break;
      case 'BATTLE_AXE':
        weaponX = lerp(18, 13, guardTuck) + stride * 1.4;
        weaponY = lerp(19, 22, guardTuck) + breath * 1.2;
        weaponRotation = baseRot + lerp(0.45, 0.72, guardTuck) + stride * 0.07;
        rightHandX = weaponX - 4;
        rightHandY = weaponY - 1;
        break;
      case 'WAR_MACE':
        weaponX = lerp(19, 14, guardTuck) + stride * 1.4;
        weaponY = lerp(19, 21, guardTuck) + breath * 1.1;
        weaponRotation = baseRot + lerp(0.38, 0.65, guardTuck) + stride * 0.07;
        rightHandX = weaponX - 4;
        rightHandY = weaponY - 1;
        break;
      case 'GREATSWORD':
        weaponX = lerp(16, 12, guardTuck) + stride * 1.3;
        weaponY = lerp(21, 23, guardTuck) + breath * 1.3;
        weaponRotation = baseRot + lerp(0.62, 0.85, guardTuck) + stride * 0.06;
        rightHandX = weaponX - 3;
        rightHandY = weaponY - 2;
        if (!input.blocking) {
          leftHandX = weaponX - 8;
          leftHandY = weaponY - 9;
          shieldX = -6;
          shieldY = -20;
          shieldRotation = baseRot - 1.25;
          shieldScale = 0.64;
          shieldAlpha = 0.8;
        }
        break;
      case 'ROYAL_HALBERD':
        weaponX = lerp(19, 14, guardTuck) + stride * 1.8;
        weaponY = lerp(18, 21, guardTuck) + breath * 1.0;
        weaponRotation = baseRot + lerp(0.16, 0.42, guardTuck) + stride * 0.05;
        rightHandX = weaponX - 6;
        rightHandY = weaponY;
        if (!input.blocking) {
          leftHandX = weaponX - 11;
          leftHandY = weaponY - 7;
          shieldX = -5;
          shieldY = -20;
          shieldRotation = baseRot - 1.2;
          shieldScale = 0.64;
          shieldAlpha = 0.8;
        }
        break;
    }

    // Estremecimiento en postura de bloqueo / aturdimiento
    if (input.guardBroken || input.staggered) {
      weaponRotation += Math.sin(input.timeMs * 0.025) * 0.28 + 0.35;
      weaponX -= 4;
      shieldRotation -= 0.45;
    }

    return buildPoseOutput();
  }

  // ============================================================================
  // FASES ACTIVAS DE ATAQUE CUERPO A CUERPO: WINDUP -> ACTIVE -> RECOVERY
  // ============================================================================
  const move = moveSelection.move;
  const moveId = move.id;
  const scaleBoost =
    input.attackKind === 'SPECIAL'
      ? 1.22
      : input.attackKind === 'HEAVY'
        ? 1.13
        : 1.02;
  weaponScaleX = weapon.spriteScale * scaleBoost;
  weaponScaleY = weapon.spriteScale * scaleBoost;
  trailActive = input.attackPhase === 'ACTIVE';

  // Si es movimiento a dos manos, replegamos sutilmente el escudo al hombro izquierdo
  if (move.twoHanded && !input.blocking) {
    shieldX = -8;
    shieldY = -20;
    shieldRotation = baseRot - 1.3;
    shieldScale = 0.62;
    shieldAlpha = 0.72;
  }

  // Helpers internos para colocar arma por arco polar o por estocada lineal
  const applyArcPose = (
    startAng: number,
    endAng: number,
    baseRadius: number,
    activeBonusRadius: number,
    windupPullRadius: number,
    bodyTwistMag: number,
    lungePx: number,
    weaponSpinExtra = 0
  ) => {
    let ang = 0;
    let rad = baseRadius;
    if (input.attackPhase === 'WINDUP') {
      const e = easeInOutQuad(t);
      ang = lerp(startAng * 0.35, startAng, e);
      rad = baseRadius - windupPullRadius * e;
      bodyOffsetX -= 3.5 * e;
      bodyRotationOffset += Math.sign(startAng || 1) * bodyTwistMag * e;
      bodyScaleX *= 1 - 0.05 * e;
      bodyScaleY *= 1 + 0.05 * e;
    } else if (input.attackPhase === 'ACTIVE') {
      const e = easeOutCubic(t);
      const bell = Math.sin(t * Math.PI);
      ang = lerp(startAng, endAng, e);
      rad = baseRadius + activeBonusRadius * bell;
      bodyOffsetX += lungePx * bell;
      bodyRotationOffset += lerp(
        Math.sign(startAng || 1) * bodyTwistMag,
        Math.sign(endAng || -1) * bodyTwistMag * 0.85,
        e
      );
      bodyScaleX *= 1 + 0.09 * bell;
      bodyScaleY *= 1 - 0.07 * bell;
    } else {
      const e = easeInOutQuad(t);
      ang = lerp(endAng, 0.22, e);
      rad = lerp(baseRadius + 2, 24, e);
      bodyOffsetX += lerp(lungePx * 0.25, 0, e);
      bodyRotationOffset += lerp(Math.sign(endAng || -1) * bodyTwistMag * 0.45, 0, e);
    }

    weaponX = Math.cos(ang) * rad;
    weaponY = Math.sin(ang) * rad;
    weaponRotation = baseRot + ang + weaponSpinExtra;
    rightHandX = weaponX * 0.72;
    rightHandY = weaponY * 0.72;
    if (move.twoHanded) {
      leftHandX = weaponX * 0.52 - Math.sin(ang) * 4;
      leftHandY = weaponY * 0.52 + Math.cos(ang) * 4;
    }
  };

  const applyThrustPose = (
    thrustDist: number,
    lateralStart: number,
    lateralEnd: number,
    tiltAngle: number,
    lungePx: number,
    pulses = 1
  ) => {
    if (input.attackPhase === 'WINDUP') {
      const e = easeInOutQuad(t);
      weaponX = lerp(20, 2, e);
      weaponY = lerp(16, lateralStart, e);
      weaponRotation = baseRot + tiltAngle * 0.6 * e;
      bodyOffsetX -= 5 * e;
      bodyRotationOffset += 0.14 * e;
      bodyScaleX *= 1 - 0.07 * e;
      bodyScaleY *= 1 + 0.07 * e;
    } else if (input.attackPhase === 'ACTIVE') {
      const pulseT = (t * pulses) % 1;
      const snap = easeOutBack(Math.min(1, pulseT * 1.45));
      const retract = pulseT > 0.72 ? (pulseT - 0.72) / 0.28 : 0;
      const ext = clamp(snap - retract * 0.45, 0, 1.08);
      weaponX = lerp(8, 22 + thrustDist, ext);
      weaponY = lerp(lateralStart, lateralEnd, easeOutCubic(pulseT));
      weaponRotation = baseRot + tiltAngle * (1 - pulseT * 0.5);
      bodyOffsetX += lungePx * Math.sin(pulseT * Math.PI);
      bodyRotationOffset += -0.1 * Math.sin(pulseT * Math.PI);
      bodyScaleX *= 1 + 0.11 * Math.sin(pulseT * Math.PI);
      bodyScaleY *= 1 - 0.08 * Math.sin(pulseT * Math.PI);
    } else {
      const e = easeInOutQuad(t);
      weaponX = lerp(22 + thrustDist * 0.75, 20, e);
      weaponY = lerp(lateralEnd, 16, e);
      weaponRotation = baseRot + lerp(tiltAngle * 0.3, 0.1, e);
      bodyOffsetX += lerp(lungePx * 0.2, 0, e);
    }
    rightHandX = weaponX - 9;
    rightHandY = weaponY + 2;
    if (move.twoHanded) {
      leftHandX = weaponX - 18;
      leftHandY = weaponY - 4;
    }
  };

  const applyOverheadCrushPose = (
    reachFwd: number,
    slamScalePeak: number,
    lungePx: number
  ) => {
    if (input.attackPhase === 'WINDUP') {
      const e = easeInOutQuad(t);
      weaponX = lerp(18, -6, e);
      weaponY = lerp(16, 4, e);
      weaponRotation = baseRot + lerp(0.3, -1.65, e);
      weaponScaleX = weapon.spriteScale * scaleBoost * (1 + 0.12 * e);
      weaponScaleY = weapon.spriteScale * scaleBoost * (1 + 0.18 * e);
      bodyOffsetX -= 6 * e;
      bodyScaleX *= 1 - 0.09 * e;
      bodyScaleY *= 1 + 0.12 * e;
      rightHandX = lerp(14, 2, e);
      rightHandY = lerp(14, 6, e);
      leftHandX = lerp(12, 0, e);
      leftHandY = lerp(-10, -4, e);
    } else if (input.attackPhase === 'ACTIVE') {
      const slam = easeOutCubic(Math.min(1, t * 1.55));
      const impactBell = Math.sin(t * Math.PI);
      weaponX = lerp(-4, 26 + reachFwd, slam);
      weaponY = lerp(4, 0, slam);
      weaponRotation = baseRot + lerp(-1.45, 0.08, slam);
      weaponScaleX =
        weapon.spriteScale * scaleBoost * (1 + slamScalePeak * impactBell);
      weaponScaleY =
        weapon.spriteScale * scaleBoost * (1 + slamScalePeak * 1.15 * impactBell);
      bodyOffsetX += lungePx * impactBell;
      bodyScaleX *= 1 + 0.14 * impactBell;
      bodyScaleY *= 1 - 0.12 * impactBell;
      rightHandX = weaponX - 10;
      rightHandY = 6;
      leftHandX = weaponX - 11;
      leftHandY = -6;
    } else {
      const rec = easeInOutQuad(t);
      weaponX = lerp(26 + reachFwd * 0.8, 18, rec);
      weaponY = lerp(0, 18, rec);
      weaponRotation = baseRot + lerp(0.12, 0.42, rec);
      bodyOffsetX += lerp(lungePx * 0.25, 0, rec);
      rightHandX = weaponX - 7;
      rightHandY = lerp(6, 16, rec);
      leftHandX = lerp(weaponX - 9, 10, rec);
      leftHandY = lerp(-6, -15, rec);
    }
  };

  const applyFullSpinPose = (
    spins: number,
    armRadius: number,
    clockwise: boolean
  ) => {
    const dir = clockwise ? 1 : -1;
    let spinAngle = 0;
    let rad = armRadius;
    if (input.attackPhase === 'WINDUP') {
      const e = easeInOutQuad(t);
      spinAngle = dir * lerp(0.25, -1.25, e);
      rad = armRadius - 6 * e;
      bodyRotationOffset += dir * -0.45 * e;
      bodyScaleX *= 1 - 0.06 * e;
      bodyScaleY *= 1 + 0.06 * e;
    } else if (input.attackPhase === 'ACTIVE') {
      const e = easeOutCubic(t);
      spinAngle = dir * (-1.1 + e * Math.PI * 2 * spins);
      rad = armRadius + 8 * Math.sin(t * Math.PI);
      bodyRotationOffset += spinAngle;
      bodyScaleX *= 1 + 0.08 * Math.sin(t * Math.PI);
      bodyScaleY *= 1 - 0.05 * Math.sin(t * Math.PI);
    } else {
      const e = easeInOutQuad(t);
      const endAng = dir * (-1.1 + Math.PI * 2 * spins);
      spinAngle = lerp(endAng, 0.2, e);
      rad = lerp(armRadius, 24, e);
      bodyRotationOffset += lerp(dir * 0.35, 0, e);
    }
    weaponX = Math.cos(spinAngle) * rad;
    weaponY = Math.sin(spinAngle) * rad;
    weaponRotation = baseRot + spinAngle;
    rightHandX = weaponX * 0.72;
    rightHandY = weaponY * 0.72;
    if (move.twoHanded) {
      leftHandX = weaponX * 0.5;
      leftHandY = weaponY * 0.5;
    }
  };

  // --- DESPACHO ESPECÍFICO POR MOVIMIENTO ---
  switch (moveId) {
    // === BASIC SPEAR ===
    case 'SPEAR_FRONT_THRUST':
      applyThrustPose(36, 9, 2, 0, 7, 1);
      break;
    case 'SPEAR_DIAGONAL_THRUST': {
      const sign = moveSelection.variationIndex === 0 ? 1 : -1;
      applyThrustPose(40, 14 * sign, -10 * sign, -0.26 * sign, 8, 1);
      break;
    }
    case 'SPEAR_HORIZONTAL_SWEEP': {
      const dir = moveSelection.variationIndex === 0 ? 1 : -1;
      applyArcPose(1.18 * dir, -1.18 * dir, 27, 16, 5, 0.28, 7);
      break;
    }
    case 'SPEAR_LUNGE_HEAVY':
      applyThrustPose(52, 8, 0, 0, 13, 1);
      break;
    case 'SPEAR_PIERCE_SPECIAL':
      applyThrustPose(56, 6, -4, -0.08, 15, 2);
      break;

    // === STEEL SWORD ===
    case 'SWORD_HORIZONTAL_SLASH':
      applyArcPose(1.08, -1.08, 25, 14, 5, 0.24, 6);
      break;
    case 'SWORD_DIAGONAL_SLASH':
      applyArcPose(-1.18, 1.05, 26, 15, 5, 0.28, 7, 0.14);
      break;
    case 'SWORD_UPPERCUT_SLASH':
      applyArcPose(1.3, -1.35, 27, 18, 6, 0.34, 9, -0.18);
      break;
    case 'SWORD_OVERHEAD_HEAVY':
      applyOverheadCrushPose(18, 0.16, 11);
      break;
    case 'SWORD_TRIPLE_SEQUENCE': {
      // Secuencia de 3 cortes diferenciados durante ACTIVE (3 pulsos)
      if (input.attackPhase === 'ACTIVE') {
        const subIdx = Math.min(2, Math.floor(t * 3));
        const localT = (t * 3) % 1;
        const e = easeOutCubic(localT);
        const startA = subIdx === 0 ? 1.25 : subIdx === 1 ? -1.25 : 1.45;
        const endA = subIdx === 0 ? -1.25 : subIdx === 1 ? 1.25 : -1.45;
        const ang = lerp(startA, endA, e);
        const rad = 28 + 18 * Math.sin(localT * Math.PI);
        weaponX = Math.cos(ang) * rad;
        weaponY = Math.sin(ang) * rad;
        weaponRotation = baseRot + ang;
        rightHandX = weaponX * 0.72;
        rightHandY = weaponY * 0.72;
        bodyOffsetX += 11 * Math.sin(localT * Math.PI);
        bodyRotationOffset += ang * 0.25;
      } else {
        applyArcPose(1.25, -1.25, 26, 16, 6, 0.26, 8);
      }
      break;
    }

    // === GLADIATOR DAGGER ===
    case 'DAGGER_QUICK_ALT_RIGHT':
      applyArcPose(0.88, -0.78, 22, 13, 4, 0.18, 6);
      break;
    case 'DAGGER_QUICK_ALT_LEFT':
      applyArcPose(-0.92, 0.82, 22, 14, 4, 0.22, 7);
      break;
    case 'DAGGER_DOUBLE_JAB':
      applyThrustPose(28, 8, -8, -0.1, 8, 2);
      break;
    case 'DAGGER_CROSS_CUT':
      applyArcPose(1.12, -1.12, 23, 16, 4, 0.26, 8);
      if (input.attackPhase === 'ACTIVE') {
        // Mano izquierda ejecuta contracorte simétrico en X
        const crossAng = lerp(-1.05, 1.05, easeOutCubic(t));
        leftHandX = Math.cos(crossAng) * 23;
        leftHandY = Math.sin(crossAng) * 23;
      }
      break;
    case 'DAGGER_DUAL_HAND_HEAVY': {
      // 2 pulsos cruzados usando ambas manos
      if (input.attackPhase === 'ACTIVE') {
        const subIdx = Math.min(1, Math.floor(t * 2));
        const localT = (t * 2) % 1;
        const e = easeOutCubic(localT);
        const angR = subIdx === 0 ? lerp(1.15, -1.15, e) : lerp(-1.15, 1.15, e);
        const angL = -angR;
        const rad = 25 + 16 * Math.sin(localT * Math.PI);
        weaponX = Math.cos(angR) * rad;
        weaponY = Math.sin(angR) * rad;
        weaponRotation = baseRot + angR;
        rightHandX = weaponX * 0.78;
        rightHandY = weaponY * 0.78;
        leftHandX = Math.cos(angL) * (rad * 0.85);
        leftHandY = Math.sin(angL) * (rad * 0.85);
        bodyOffsetX += 11 * Math.sin(localT * Math.PI);
        bodyRotationOffset += angR * 0.22;
      } else {
        applyArcPose(1.15, -1.15, 23, 14, 5, 0.24, 9);
      }
      break;
    }
    case 'DAGGER_FLURRY_SPECIAL': {
      // 4 pulsos ultrarrápidos alternando estocadas y cortes cruzados
      if (input.attackPhase === 'ACTIVE') {
        const subIdx = Math.min(3, Math.floor(t * 4));
        const localT = (t * 4) % 1;
        const e = easeOutCubic(localT);
        const sign = subIdx % 2 === 0 ? 1 : -1;
        const ang = lerp(1.05 * sign, -1.05 * sign, e);
        const rad = 24 + 19 * Math.sin(localT * Math.PI);
        weaponX = Math.cos(ang) * rad;
        weaponY = Math.sin(ang) * rad;
        weaponRotation = baseRot + ang;
        rightHandX = weaponX * 0.78;
        rightHandY = weaponY * 0.78;
        leftHandX = Math.cos(-ang) * (rad * 0.82);
        leftHandY = Math.sin(-ang) * (rad * 0.82);
        bodyOffsetX += 12 * Math.sin(localT * Math.PI);
        bodyRotationOffset += sign * 0.2 * Math.sin(localT * Math.PI);
      } else {
        applyThrustPose(28, 10, -10, 0, 10, 1);
      }
      break;
    }

    // === BATTLE AXE ===
    case 'AXE_WIDE_HORIZONTAL':
      applyArcPose(1.25, -1.22, 26, 16, 7, 0.34, 7);
      break;
    case 'AXE_DIAGONAL_CHOP':
      applyArcPose(-1.32, 1.18, 27, 17, 7, 0.36, 8, 0.16);
      break;
    case 'AXE_SPIN_CLEAVE':
      applyFullSpinPose(1, 29, moveSelection.variationIndex === 0);
      break;
    case 'AXE_OVERHEAD_CRUSH':
      applyOverheadCrushPose(20, 0.2, 12);
      break;
    case 'AXE_DEMOLISHER_SPECIAL':
      applyArcPose(1.75, -1.85, 30, 22, 9, 0.52, 14);
      break;

    // === WAR MACE ===
    case 'MACE_LATERAL_SMASH': {
      const dir = moveSelection.variationIndex === 0 ? 1 : -1;
      applyArcPose(1.1 * dir, -1.1 * dir, 25, 14, 6, 0.3, 7);
      break;
    }
    case 'MACE_VERTICAL_SMASH':
      applyOverheadCrushPose(14, 0.14, 8);
      break;
    case 'MACE_TWO_HAND_SLAM':
      applyOverheadCrushPose(18, 0.18, 10);
      break;
    case 'MACE_HEAVY_CRUSH':
      applyOverheadCrushPose(22, 0.24, 13);
      break;
    case 'MACE_SHOCKWAVE_SPECIAL': {
      // Eleva la maza al cielo y la estrella en el centro liberando onda sísmica 360°
      if (input.attackPhase === 'WINDUP') {
        const e = easeInOutQuad(t);
        weaponX = lerp(18, 0, e);
        weaponY = lerp(16, 0, e);
        weaponRotation = baseRot - 1.55 * e;
        weaponScaleX = weapon.spriteScale * scaleBoost * (1 + 0.22 * e);
        weaponScaleY = weapon.spriteScale * scaleBoost * (1 + 0.26 * e);
        bodyScaleX *= 1 - 0.12 * e;
        bodyScaleY *= 1 + 0.16 * e;
        rightHandX = 6;
        rightHandY = 6;
        leftHandX = 6;
        leftHandY = -6;
      } else if (input.attackPhase === 'ACTIVE') {
        const slam = easeOutCubic(Math.min(1, t * 2));
        const quake = Math.sin(t * Math.PI * 3) * (1 - t) * 3;
        weaponX = lerp(4, 34, slam) + quake;
        weaponY = quake * 0.5;
        weaponRotation = baseRot + lerp(-1.3, 0.05, slam);
        weaponScaleX = weapon.spriteScale * scaleBoost * (1 + 0.25 * (1 - t));
        weaponScaleY = weapon.spriteScale * scaleBoost * (1 + 0.25 * (1 - t));
        bodyScaleX *= 1 + 0.18 * (1 - t);
        bodyScaleY *= 1 - 0.16 * (1 - t);
        rightHandX = weaponX - 10;
        rightHandY = 6;
        leftHandX = weaponX - 10;
        leftHandY = -6;
      } else {
        const rec = easeInOutQuad(t);
        weaponX = lerp(34, 19, rec);
        weaponY = lerp(0, 18, rec);
        weaponRotation = baseRot + lerp(0.05, 0.38, rec);
        rightHandX = weaponX - 6;
        rightHandY = lerp(6, 17, rec);
        leftHandX = lerp(20, 12, rec);
        leftHandY = lerp(-6, -16, rec);
      }
      break;
    }

    // === GREATSWORD ===
    case 'GREATSWORD_WIDE_HORIZONTAL':
      applyArcPose(1.38, -1.38, 28, 18, 8, 0.38, 8);
      break;
    case 'GREATSWORD_DIAGONAL_CLEAVE':
      applyArcPose(-1.42, 1.32, 29, 19, 8, 0.4, 9, 0.12);
      break;
    case 'GREATSWORD_BODY_SPIN':
      applyFullSpinPose(1, 31, moveSelection.variationIndex === 0);
      break;
    case 'GREATSWORD_OVERHEAD_HEAVY':
      applyOverheadCrushPose(24, 0.22, 13);
      break;
    case 'GREATSWORD_SOVEREIGN_SPECIAL':
      applyArcPose(1.9, -1.95, 32, 24, 10, 0.58, 15);
      break;

    // === ROYAL HALBERD ===
    case 'HALBERD_LONG_THRUST':
      applyThrustPose(48, 10, 0, 0, 10, 1);
      break;
    case 'HALBERD_LATERAL_SWEEP':
      applyArcPose(1.3, -1.3, 30, 19, 7, 0.32, 8);
      break;
    case 'HALBERD_DOWNWARD_CHOP':
      applyOverheadCrushPose(22, 0.16, 10);
      break;
    case 'HALBERD_LOW_SWEEP':
      applyArcPose(-1.45, 1.35, 31, 20, 7, 0.36, 9, -0.14);
      break;
    case 'HALBERD_EXTENDED_SWEEP':
      applyArcPose(1.52, -1.52, 32, 22, 9, 0.42, 11);
      break;
    case 'HALBERD_WHIRLWIND_SPECIAL':
      applyFullSpinPose(2, 34, true);
      break;

    default:
      applyArcPose(1.0, -1.0, 25, 14, 5, 0.25, 6);
      break;
  }

  return buildPoseOutput();

  function buildPoseOutput(): MedievalCombatPoseOutput {
    const bladeLen = getWeaponBladeVisualLength(input.weaponId);
    const tipBase = computeWeaponTipAndBase(
      weaponX,
      weaponY,
      weaponRotation,
      weaponScaleY,
      bladeLen
    );
    return {
      moveSelection,
      bodyOffsetX,
      bodyOffsetY,
      bodyRotationOffset,
      bodyScaleX,
      bodyScaleY,
      weaponX,
      weaponY,
      weaponRotation,
      weaponScaleX,
      weaponScaleY,
      weaponOriginX,
      weaponOriginY,
      weaponTint,
      weaponTextureMode,
      rightHandX,
      rightHandY,
      leftHandX,
      leftHandY,
      shieldX,
      shieldY,
      shieldRotation,
      shieldScale,
      shieldAlpha,
      trailActive,
      trailTipLocalX: tipBase.tipX,
      trailTipLocalY: tipBase.tipY,
      trailBaseLocalX: tipBase.baseX,
      trailBaseLocalY: tipBase.baseY,
      trailColor: moveSelection.move.trailColor,
      trailWidth: moveSelection.move.trailWidth,
    };
  }
}

// ============================================================================
// PRESUPUESTO DE CALIDAD VFX (PC / MÓVIL) Y DEDUPLICADOR DETERMINISTA
// ============================================================================

export type MedievalVfxQualityTier = 'HIGH' | 'MOBILE';

export interface MedievalVfxQualityBudget {
  readonly tier: MedievalVfxQualityTier;
  readonly maxTrailSamples: number;
  readonly sparkCountScale: number;
  readonly maxActiveSparks: number;
  readonly maxActiveDust: number;
  readonly maxActiveShockwaves: number;
  readonly enableDodgeGhosts: boolean;
  readonly dodgeGhostIntervalMs: number;
  readonly enableSecondaryBurst: boolean;
}

export function getMedievalVfxQualityBudget(
  tier: MedievalVfxQualityTier
): MedievalVfxQualityBudget {
  if (tier === 'MOBILE') {
    return {
      tier: 'MOBILE',
      maxTrailSamples: 6,
      sparkCountScale: 0.55,
      maxActiveSparks: 36,
      maxActiveDust: 18,
      maxActiveShockwaves: 8,
      enableDodgeGhosts: true,
      dodgeGhostIntervalMs: 68,
      enableSecondaryBurst: false,
    };
  }
  return {
    tier: 'HIGH',
    maxTrailSamples: 11,
    sparkCountScale: 1.0,
    maxActiveSparks: 90,
    maxActiveDust: 44,
    maxActiveShockwaves: 16,
    enableDodgeGhosts: true,
    dodgeGhostIntervalMs: 42,
    enableSecondaryBurst: true,
  };
}

/**
 * Deduplicador puro y testeable para garantizar que ningún ataque o impacto dispare
 * VFX duplicados aunque se re-reciba un paquete o coincidan fases.
 */
export class MedievalVfxDeduplicator {
  private readonly seenKeys = new Map<string, number>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(maxEntries = 180, ttlMs = 4000) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
  }

  public shouldTrigger(key: string, nowMs: number): boolean {
    const prev = this.seenKeys.get(key);
    if (prev !== undefined && nowMs - prev < this.ttlMs) {
      return false;
    }
    this.seenKeys.set(key, nowMs);
    if (this.seenKeys.size > this.maxEntries) {
      for (const [k, ts] of this.seenKeys.entries()) {
        if (nowMs - ts >= this.ttlMs || this.seenKeys.size > this.maxEntries) {
          this.seenKeys.delete(k);
        }
        if (this.seenKeys.size <= Math.floor(this.maxEntries * 0.75)) break;
      }
    }
    return true;
  }

  public clear(): void {
    this.seenKeys.clear();
  }
}
