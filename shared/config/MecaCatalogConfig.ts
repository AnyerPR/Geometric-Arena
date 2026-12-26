/**
 * Catálogo compartido e inmutable de MECA UNION (Fase 2).
 *
 * Incluye:
 * - 4 chasis físicos iniciales con geometría normalizada inscrita (maxNorm <= 1.0),
 *   capacidad energética y deltas exclusivamente estructurales.
 * - 18 componentes iniciales distribuidos en los 8 tipos de ranura.
 * - Topes de balance anti-pay-to-win y constantes compartidas.
 *
 * REGLA: Sin restricciones por rama de evolución (sin requiredBranch).
 */

import type {
  AccountMecaState,
  MecaChassisDefinition,
  MecaComponentDefinition,
} from '../meca/MecaTypes';

export const MECA_MAX_PRESETS = 5 as const;
export const MECA_MAX_PRESET_NAME_LENGTH = 24 as const;

export const MECA_WEAPON_SHARED_DPS_CAP_RATIO = 1.06 as const;
export const MECA_SUBSYSTEM_COMBINED_DPS_CAP_RATIO = 0.26 as const;
export const MECA_MIN_WEAPON_COOLDOWN_MS = 105 as const;
export const MECA_GLOBAL_MAX_SPEED_MULTIPLIER = 1.78 as const;
export const MECA_GLOBAL_MAX_DR_NO_ENERGY_SHIELD = 0.55 as const;
export const MECA_GLOBAL_MAX_DR_WITH_ENERGY_SHIELD = 0.28 as const;

export const MECA_MIN_HULL_RADIUS_PX = 23 as const;
export const MECA_MAX_HULL_RADIUS_PX = 38 as const;
export const MECA_HULL_GROWTH_FACTOR = 0.45 as const;
export const MECA_REFERENCE_BASE_HULL_RADIUS_PX = 26 as const;

export const MECA_CHASSIS_STRUCTURAL_LIMITS = {
  hpPct: { min: -0.08, max: 0.1 },
  hpFlat: { min: 0, max: 20 },
  shieldFlat: { min: 0, max: 15 },
  armorPct: { min: 0, max: 0.08 },
  speedPct: { min: -0.06, max: 0.06 },
  accelPct: { min: -0.08, max: 0.08 },
  turnLerpPct: { min: -0.1, max: 0.1 },
} as const;

export const MECA_COMBINED_BALANCE_CAPS = {
  hpPct: { min: -0.15, max: 0.22 },
  hpFlat: { min: -20, max: 65 },
  shieldFlat: { min: 0, max: 55 },
  armorPct: { min: 0, max: 0.18 },
  speedPct: { min: -0.14, max: 0.16 },
  accelPct: { min: -0.15, max: 0.2 },
  turnLerpPct: { min: -0.15, max: 0.18 },
  damagePct: { min: -0.12, max: 0.18 },
  fireRatePct: { min: -0.15, max: 0.18 },
  heatPct: { min: -0.22, max: 0.2 },
  coolingPct: { min: -0.15, max: 0.25 },
  minHullTurnLerp: 0.08,
  maxHullTurnLerp: 0.32,
  minHeatPerFireEvent: 2.0,
} as const;

export const MECA_CHASSIS_CATALOG: readonly MecaChassisDefinition[] = [
  {
    id: 'chassis-strider-light',
    name: 'Chasis Interceptor Ligero',
    description:
      'Plataforma compacta de perfil aerodinámico con alta agilidad y respuesta rápida de giro.',
    rarity: 'ESTÁNDAR',
    affinity: 'MOBILITY',
    priceEstelas: 160,
    energyCapacity: 100,
    structuralDeltas: {
      hpPct: -0.06,
      hpFlat: 0,
      shieldFlat: 0,
      armorPct: 0,
      speedPct: 0.06,
      accelPct: 0.08,
      turnLerpPct: 0.1,
    },
    geometry: {
      baseHullRadiusPx: 24,
      // Perfil delta estilizado inscrito en radio unitario (máx. norma = 1.0)
      hullPolygonNorm: [
        { x: 1.0, y: 0.0 },
        { x: 0.36, y: 0.72 },
        { x: -0.58, y: 0.81 },
        { x: -0.94, y: 0.34 },
        { x: -0.94, y: -0.34 },
        { x: -0.58, y: -0.81 },
        { x: 0.36, y: -0.72 },
      ],
      innerCorePolygonNorm: [
        { x: 0.52, y: 0.0 },
        { x: 0.0, y: 0.38 },
        { x: -0.46, y: 0.0 },
        { x: 0.0, y: -0.38 },
      ],
      armorPlatePolygonsNorm: [
        [
          { x: 0.18, y: 0.44 },
          { x: -0.48, y: 0.68 },
          { x: -0.62, y: 0.36 },
        ],
        [
          { x: 0.18, y: -0.44 },
          { x: -0.48, y: -0.68 },
          { x: -0.62, y: -0.36 },
        ],
      ],
    },
    slots: [
      {
        slotId: 'strider-w1',
        slotType: 'WEAPON',
        mountOffsetNorm: { x: 0.68, y: 0.0 },
        mountAngleOffsetRad: 0,
        visualLayer: 'MID',
      },
      {
        slotId: 'strider-t1',
        slotType: 'THRUSTER',
        mountOffsetNorm: { x: -0.86, y: 0.0 },
        mountAngleOffsetRad: Math.PI,
        visualLayer: 'UNDER',
      },
      {
        slotId: 'strider-m1',
        slotType: 'MISSILE',
        mountOffsetNorm: { x: -0.18, y: -0.66 },
        mountAngleOffsetRad: -0.12,
        visualLayer: 'OVER',
      },
      {
        slotId: 'strider-e1',
        slotType: 'ELECTRIC',
        mountOffsetNorm: { x: -0.18, y: 0.66 },
        mountAngleOffsetRad: 0.12,
        visualLayer: 'OVER',
      },
      {
        slotId: 'strider-u1',
        slotType: 'UNIVERSAL',
        mountOffsetNorm: { x: 0.08, y: 0.0 },
        mountAngleOffsetRad: 0,
        visualLayer: 'OVER',
      },
    ],
  },
  {
    id: 'chassis-vanguard-core',
    name: 'Chasis Vanguardia Equilibrado',
    description:
      'Plataforma hexagonal versátil con doble anclaje frontal de armamento y balance integral.',
    rarity: 'RARO',
    affinity: 'FIREPOWER',
    priceEstelas: 220,
    energyCapacity: 115,
    structuralDeltas: {
      hpPct: 0.02,
      hpFlat: 8,
      shieldFlat: 5,
      armorPct: 0.02,
      speedPct: 0,
      accelPct: 0.02,
      turnLerpPct: 0,
    },
    geometry: {
      baseHullRadiusPx: 27,
      hullPolygonNorm: [
        { x: 1.0, y: 0.0 },
        { x: 0.5, y: 0.866 },
        { x: -0.5, y: 0.866 },
        { x: -1.0, y: 0.0 },
        { x: -0.5, y: -0.866 },
        { x: 0.5, y: -0.866 },
      ],
      innerCorePolygonNorm: [
        { x: 0.54, y: 0.0 },
        { x: 0.27, y: 0.468 },
        { x: -0.27, y: 0.468 },
        { x: -0.54, y: 0.0 },
        { x: -0.27, y: -0.468 },
        { x: 0.27, y: -0.468 },
      ],
      armorPlatePolygonsNorm: [
        [
          { x: 0.68, y: 0.26 },
          { x: 0.34, y: 0.72 },
          { x: -0.24, y: 0.72 },
        ],
        [
          { x: 0.68, y: -0.26 },
          { x: 0.34, y: -0.72 },
          { x: -0.24, y: -0.72 },
        ],
      ],
    },
    slots: [
      {
        slotId: 'vanguard-w1',
        slotType: 'WEAPON',
        mountOffsetNorm: { x: 0.62, y: -0.34 },
        mountAngleOffsetRad: 0,
        visualLayer: 'MID',
      },
      {
        slotId: 'vanguard-w2',
        slotType: 'WEAPON',
        mountOffsetNorm: { x: 0.62, y: 0.34 },
        mountAngleOffsetRad: 0,
        visualLayer: 'MID',
      },
      {
        slotId: 'vanguard-t1',
        slotType: 'THRUSTER',
        mountOffsetNorm: { x: -0.88, y: 0.0 },
        mountAngleOffsetRad: Math.PI,
        visualLayer: 'UNDER',
      },
      {
        slotId: 'vanguard-d1',
        slotType: 'DEFENSE',
        mountOffsetNorm: { x: 0.0, y: 0.76 },
        mountAngleOffsetRad: Math.PI / 2,
        visualLayer: 'MID',
      },
      {
        slotId: 'vanguard-s1',
        slotType: 'SPECIAL',
        mountOffsetNorm: { x: 0.0, y: -0.76 },
        mountAngleOffsetRad: -Math.PI / 2,
        visualLayer: 'OVER',
      },
      {
        slotId: 'vanguard-u1',
        slotType: 'UNIVERSAL',
        mountOffsetNorm: { x: -0.08, y: 0.0 },
        mountAngleOffsetRad: 0,
        visualLayer: 'OVER',
      },
    ],
  },
  {
    id: 'chassis-hex-engineer',
    name: 'Chasis Ingeniero Hexagonal',
    description:
      'Estructura táctica octogonal con alta capacidad energética orientada a torretas y sistemas eléctricos.',
    rarity: 'ÉPICO',
    affinity: 'TACTICAL',
    priceEstelas: 280,
    energyCapacity: 125,
    structuralDeltas: {
      hpPct: 0,
      hpFlat: 6,
      shieldFlat: 10,
      armorPct: 0.03,
      speedPct: -0.02,
      accelPct: 0,
      turnLerpPct: 0.04,
    },
    geometry: {
      baseHullRadiusPx: 28,
      hullPolygonNorm: [
        { x: 0.924, y: 0.383 },
        { x: 0.383, y: 0.924 },
        { x: -0.383, y: 0.924 },
        { x: -0.924, y: 0.383 },
        { x: -0.924, y: -0.383 },
        { x: -0.383, y: -0.924 },
        { x: 0.383, y: -0.924 },
        { x: 0.924, y: -0.383 },
      ],
      innerCorePolygonNorm: [
        { x: 0.48, y: 0.2 },
        { x: 0.2, y: 0.48 },
        { x: -0.2, y: 0.48 },
        { x: -0.48, y: 0.2 },
        { x: -0.48, y: -0.2 },
        { x: -0.2, y: -0.48 },
        { x: 0.2, y: -0.48 },
        { x: 0.48, y: -0.2 },
      ],
      armorPlatePolygonsNorm: [
        [
          { x: 0.3, y: 0.78 },
          { x: -0.3, y: 0.78 },
          { x: -0.48, y: 0.56 },
          { x: 0.48, y: 0.56 },
        ],
        [
          { x: 0.3, y: -0.78 },
          { x: -0.3, y: -0.78 },
          { x: -0.48, y: -0.56 },
          { x: 0.48, y: -0.56 },
        ],
      ],
    },
    slots: [
      {
        slotId: 'engineer-w1',
        slotType: 'WEAPON',
        mountOffsetNorm: { x: 0.74, y: 0.0 },
        mountAngleOffsetRad: 0,
        visualLayer: 'MID',
      },
      {
        slotId: 'engineer-tur1',
        slotType: 'TURRET',
        mountOffsetNorm: { x: -0.12, y: 0.0 },
        mountAngleOffsetRad: 0,
        visualLayer: 'OVER',
      },
      {
        slotId: 'engineer-e1',
        slotType: 'ELECTRIC',
        mountOffsetNorm: { x: 0.18, y: -0.74 },
        mountAngleOffsetRad: -0.25,
        visualLayer: 'OVER',
      },
      {
        slotId: 'engineer-s1',
        slotType: 'SPECIAL',
        mountOffsetNorm: { x: 0.18, y: 0.74 },
        mountAngleOffsetRad: 0.25,
        visualLayer: 'OVER',
      },
      {
        slotId: 'engineer-d1',
        slotType: 'DEFENSE',
        mountOffsetNorm: { x: -0.72, y: 0.32 },
        mountAngleOffsetRad: Math.PI,
        visualLayer: 'MID',
      },
      {
        slotId: 'engineer-u1',
        slotType: 'UNIVERSAL',
        mountOffsetNorm: { x: -0.72, y: -0.32 },
        mountAngleOffsetRad: Math.PI,
        visualLayer: 'MID',
      },
    ],
  },
  {
    id: 'chassis-bastion-heavy',
    name: 'Chasis Bastión Pesado',
    description:
      'Casco trapezoidal reforzado de máxima resistencia estructural, blindaje integrado y reactor de gran capacidad.',
    rarity: 'LEGENDARIO',
    affinity: 'ARMOR',
    priceEstelas: 340,
    energyCapacity: 135,
    structuralDeltas: {
      hpPct: 0.1,
      hpFlat: 20,
      shieldFlat: 15,
      armorPct: 0.08,
      speedPct: -0.06,
      accelPct: -0.08,
      turnLerpPct: -0.1,
    },
    geometry: {
      baseHullRadiusPx: 31,
      hullPolygonNorm: [
        { x: 0.96, y: 0.28 },
        { x: 0.56, y: 0.828 },
        { x: -0.52, y: 0.854 },
        { x: -0.95, y: 0.312 },
        { x: -0.95, y: -0.312 },
        { x: -0.52, y: -0.854 },
        { x: 0.56, y: -0.828 },
        { x: 0.96, y: -0.28 },
      ],
      innerCorePolygonNorm: [
        { x: 0.55, y: 0.24 },
        { x: 0.26, y: 0.54 },
        { x: -0.34, y: 0.54 },
        { x: -0.55, y: 0.24 },
        { x: -0.55, y: -0.24 },
        { x: -0.34, y: -0.54 },
        { x: 0.26, y: -0.54 },
        { x: 0.55, y: -0.24 },
      ],
      armorPlatePolygonsNorm: [
        [
          { x: 0.78, y: 0.34 },
          { x: 0.44, y: 0.76 },
          { x: -0.44, y: 0.76 },
          { x: -0.74, y: 0.36 },
        ],
        [
          { x: 0.78, y: -0.34 },
          { x: 0.44, y: -0.76 },
          { x: -0.44, y: -0.76 },
          { x: -0.74, y: -0.36 },
        ],
      ],
    },
    slots: [
      {
        slotId: 'bastion-w1',
        slotType: 'WEAPON',
        mountOffsetNorm: { x: 0.76, y: 0.0 },
        mountAngleOffsetRad: 0,
        visualLayer: 'MID',
      },
      {
        slotId: 'bastion-d1',
        slotType: 'DEFENSE',
        mountOffsetNorm: { x: 0.34, y: 0.72 },
        mountAngleOffsetRad: Math.PI / 2,
        visualLayer: 'MID',
      },
      {
        slotId: 'bastion-tur1',
        slotType: 'TURRET',
        mountOffsetNorm: { x: -0.1, y: 0.0 },
        mountAngleOffsetRad: 0,
        visualLayer: 'OVER',
      },
      {
        slotId: 'bastion-m1',
        slotType: 'MISSILE',
        mountOffsetNorm: { x: 0.34, y: -0.72 },
        mountAngleOffsetRad: -Math.PI / 2,
        visualLayer: 'OVER',
      },
      {
        slotId: 'bastion-t1',
        slotType: 'THRUSTER',
        mountOffsetNorm: { x: -0.9, y: 0.0 },
        mountAngleOffsetRad: Math.PI,
        visualLayer: 'UNDER',
      },
      {
        slotId: 'bastion-u1',
        slotType: 'UNIVERSAL',
        mountOffsetNorm: { x: -0.54, y: 0.46 },
        mountAngleOffsetRad: 0,
        visualLayer: 'OVER',
      },
    ],
  },
];

export const MECA_COMPONENT_CATALOG: readonly MecaComponentDefinition[] = [
  // -------------------------------------------------------------------------
  // WEAPON (4)
  // -------------------------------------------------------------------------
  {
    id: 'comp-weapon-twin-pulse',
    name: 'Cañón de Pulso Doble',
    description:
      'Batería paralela que emite dos pulsos cinéticos por activación con excelente estabilidad térmica.',
    rarity: 'ESTÁNDAR',
    affinity: 'FIREPOWER',
    slotType: 'WEAPON',
    allowedInUniversalSlot: true,
    maxPerChassis: 2,
    priceEstelas: 110,
    energyCost: 24,
    statDeltas: {
      fireRatePct: 0.04,
    },
    weaponSpec: {
      dpsBudgetFactor: 1.0,
      baseCooldownMs: 270,
      projectilesPerShot: 2,
      spreadAngleRad: 0.04,
      heatFactor: 0.95,
      barrelLengthNorm: 1.24,
      barrelWidthNorm: 0.42,
      recoilDistancePx: 5,
      projectileSpec: {
        id: 'meca-twin-pulse-bolt',
        shape: 'BOLT',
        speed: 820,
        radius: 5.5,
        lifetimeMs: 1100,
        primaryColor: 0x0ea5e9,
        strokeColor: 0x7dd3fc,
        coreColor: 0xe0f2fe,
        strokeWidth: 2,
        trailLength: 28,
      },
    },
    visualModuleId: 'vmod_weapon_twin_pulse',
  },
  {
    id: 'comp-weapon-heavy-rail',
    name: 'Cañón Pesado de Riel',
    description:
      'Cañón electromagnético de largo alcance y proyectil de altísima velocidad e impacto concentrado.',
    rarity: 'RARO',
    affinity: 'FIREPOWER',
    slotType: 'WEAPON',
    allowedInUniversalSlot: true,
    maxPerChassis: 2,
    priceEstelas: 150,
    energyCost: 28,
    statDeltas: {
      damagePct: 0.04,
      heatPct: 0.06,
    },
    weaponSpec: {
      dpsBudgetFactor: 1.04,
      baseCooldownMs: 560,
      projectilesPerShot: 1,
      spreadAngleRad: 0,
      heatFactor: 1.25,
      barrelLengthNorm: 1.56,
      barrelWidthNorm: 0.5,
      recoilDistancePx: 9,
      projectileSpec: {
        id: 'meca-heavy-rail-slug',
        shape: 'HEXAGON',
        speed: 1020,
        radius: 8,
        lifetimeMs: 1500,
        primaryColor: 0x8b5cf6,
        strokeColor: 0xddd6fe,
        coreColor: 0xffffff,
        strokeWidth: 2.6,
        trailLength: 42,
      },
    },
    visualModuleId: 'vmod_weapon_heavy_rail',
  },
  {
    id: 'comp-weapon-kinetic-scatter',
    name: 'Cañón de Dispersión Cinética',
    description:
      'Dispara un abanico de tres proyectiles cinéticos para control de hordas a media y corta distancia.',
    rarity: 'RARO',
    affinity: 'FIREPOWER',
    slotType: 'WEAPON',
    allowedInUniversalSlot: true,
    maxPerChassis: 2,
    priceEstelas: 145,
    energyCost: 26,
    statDeltas: {
      damagePct: 0.02,
    },
    weaponSpec: {
      dpsBudgetFactor: 1.02,
      baseCooldownMs: 420,
      projectilesPerShot: 3,
      spreadAngleRad: 0.24,
      heatFactor: 1.1,
      barrelLengthNorm: 1.16,
      barrelWidthNorm: 0.62,
      recoilDistancePx: 7,
      projectileSpec: {
        id: 'meca-kinetic-scatter-pellet',
        shape: 'DIAMOND',
        speed: 740,
        radius: 5.5,
        lifetimeMs: 880,
        primaryColor: 0xf59e0b,
        strokeColor: 0xfde68a,
        coreColor: 0xfffbeb,
        strokeWidth: 2,
        trailLength: 22,
      },
    },
    visualModuleId: 'vmod_weapon_kinetic_scatter',
  },
  {
    id: 'comp-weapon-plasma-stream',
    name: 'Lanzador de Plasma Continuo',
    description:
      'Descarga sostenida de alta cadencia y bajo calor por evento para mantener presión constante.',
    rarity: 'ÉPICO',
    affinity: 'ENERGY',
    slotType: 'WEAPON',
    allowedInUniversalSlot: true,
    maxPerChassis: 2,
    priceEstelas: 185,
    energyCost: 24,
    statDeltas: {
      fireRatePct: 0.06,
      heatPct: -0.05,
    },
    weaponSpec: {
      dpsBudgetFactor: 0.96,
      baseCooldownMs: 185,
      projectilesPerShot: 1,
      spreadAngleRad: 0.03,
      heatFactor: 0.85,
      barrelLengthNorm: 1.32,
      barrelWidthNorm: 0.44,
      recoilDistancePx: 4,
      projectileSpec: {
        id: 'meca-plasma-stream-orb',
        shape: 'CIRCLE',
        speed: 880,
        radius: 6,
        lifetimeMs: 1050,
        primaryColor: 0x06b6d4,
        strokeColor: 0xa5f3fc,
        coreColor: 0xffffff,
        strokeWidth: 2.2,
        trailLength: 30,
      },
    },
    visualModuleId: 'vmod_weapon_plasma_stream',
  },

  // -------------------------------------------------------------------------
  // THRUSTER (2)
  // -------------------------------------------------------------------------
  {
    id: 'comp-thruster-vector',
    name: 'Propulsores Vectoriales',
    description:
      'Toberas orientables que mejoran la aceleración y la velocidad de giro sin sacrificar estabilidad.',
    rarity: 'ESTÁNDAR',
    affinity: 'MOBILITY',
    slotType: 'THRUSTER',
    allowedInUniversalSlot: true,
    maxPerChassis: 1,
    priceEstelas: 95,
    energyCost: 14,
    statDeltas: {
      speedPct: 0.05,
      accelPct: 0.1,
      turnLerpPct: 0.08,
    },
    subsystemBehavior: {
      kind: 'THRUSTER_VFX',
      cooldownMs: 0,
      rangePx: 0,
      dpsShareOfEvo: 0,
      hitsPerActivation: 1,
      maxActiveEntities: 0,
    },
    visualModuleId: 'vmod_thruster_vector',
  },
  {
    id: 'comp-thruster-overdrive',
    name: 'Impulsores de Sobremarcha',
    description:
      'Propulsor de alta potencia orientado a máxima velocidad punta a costa de una leve carga térmica.',
    rarity: 'ÉPICO',
    affinity: 'MOBILITY',
    slotType: 'THRUSTER',
    allowedInUniversalSlot: true,
    maxPerChassis: 1,
    priceEstelas: 175,
    energyCost: 20,
    statDeltas: {
      speedPct: 0.1,
      accelPct: 0.12,
      heatPct: 0.05,
    },
    subsystemBehavior: {
      kind: 'THRUSTER_VFX',
      cooldownMs: 0,
      rangePx: 0,
      dpsShareOfEvo: 0,
      hitsPerActivation: 1,
      maxActiveEntities: 0,
    },
    visualModuleId: 'vmod_thruster_overdrive',
  },

  // -------------------------------------------------------------------------
  // ELECTRIC (2)
  // -------------------------------------------------------------------------
  {
    id: 'comp-electric-tesla-arc',
    name: 'Arco Tesla de Proximidad',
    description:
      'Descarga automática un arco voltaico contra enemigos cercanos dentro de su perímetro defensivo.',
    rarity: 'RARO',
    affinity: 'ENERGY',
    slotType: 'ELECTRIC',
    allowedInUniversalSlot: true,
    maxPerChassis: 1,
    priceEstelas: 155,
    energyCost: 22,
    statDeltas: {
      coolingPct: 0.05,
    },
    subsystemBehavior: {
      kind: 'ELECTRIC_ARC',
      cooldownMs: 1450,
      rangePx: 230,
      dpsShareOfEvo: 0.12,
      hitsPerActivation: 1,
      maxActiveEntities: 1,
    },
    visualModuleId: 'vmod_electric_tesla_arc',
  },
  {
    id: 'comp-electric-chain-capacitor',
    name: 'Condensador de Choque en Cadena',
    description:
      'Emite una descarga encadenada hasta tres objetivos cercanos para dispersar oleadas densas.',
    rarity: 'LEGENDARIO',
    affinity: 'ENERGY',
    slotType: 'ELECTRIC',
    allowedInUniversalSlot: true,
    maxPerChassis: 1,
    priceEstelas: 235,
    energyCost: 28,
    statDeltas: {
      damagePct: 0.03,
    },
    subsystemBehavior: {
      kind: 'ELECTRIC_ARC',
      cooldownMs: 1850,
      rangePx: 265,
      dpsShareOfEvo: 0.15,
      hitsPerActivation: 3,
      maxActiveEntities: 1,
    },
    visualModuleId: 'vmod_electric_chain_capacitor',
  },

  // -------------------------------------------------------------------------
  // MISSILE (2)
  // -------------------------------------------------------------------------
  {
    id: 'comp-missile-micro-homing',
    name: 'Micro-Misiles Guiados',
    description:
      'Lanza periódicamente micro-misiles guiados hacia el objetivo hostil más cercano.',
    rarity: 'RARO',
    affinity: 'FIREPOWER',
    slotType: 'MISSILE',
    allowedInUniversalSlot: true,
    maxPerChassis: 1,
    priceEstelas: 165,
    energyCost: 24,
    statDeltas: {
      damagePct: 0.02,
    },
    subsystemBehavior: {
      kind: 'HOMING_MISSILE',
      cooldownMs: 2600,
      rangePx: 520,
      dpsShareOfEvo: 0.13,
      hitsPerActivation: 2,
      maxActiveEntities: 4,
    },
    visualModuleId: 'vmod_missile_micro_homing',
  },
  {
    id: 'comp-missile-tactical-salvo',
    name: 'Salva de Cohetes Tácticos',
    description:
      'Batería pesada que libera una salva de cuatro cohetes de impacto concentrado.',
    rarity: 'ÉPICO',
    affinity: 'FIREPOWER',
    slotType: 'MISSILE',
    allowedInUniversalSlot: true,
    maxPerChassis: 1,
    priceEstelas: 215,
    energyCost: 28,
    statDeltas: {
      damagePct: 0.04,
      speedPct: -0.02,
    },
    subsystemBehavior: {
      kind: 'HOMING_MISSILE',
      cooldownMs: 3600,
      rangePx: 580,
      dpsShareOfEvo: 0.16,
      hitsPerActivation: 4,
      maxActiveEntities: 4,
    },
    visualModuleId: 'vmod_missile_tactical_salvo',
  },

  // -------------------------------------------------------------------------
  // TURRET (2)
  // -------------------------------------------------------------------------
  {
    id: 'comp-turret-laser-sentinel',
    name: 'Torreta Centinela Láser',
    description:
      'Torreta automática montada sobre el chasis que rastrea y dispara a enemigos en rango medio.',
    rarity: 'ÉPICO',
    affinity: 'TACTICAL',
    slotType: 'TURRET',
    allowedInUniversalSlot: true,
    maxPerChassis: 1,
    priceEstelas: 205,
    energyCost: 26,
    statDeltas: {
      hpFlat: 8,
    },
    subsystemBehavior: {
      kind: 'AUTO_TURRET',
      cooldownMs: 650,
      rangePx: 390,
      dpsShareOfEvo: 0.14,
      hitsPerActivation: 1,
      maxActiveEntities: 1,
    },
    visualModuleId: 'vmod_turret_laser_sentinel',
  },
  {
    id: 'comp-turret-orbital-drone',
    name: 'Dron Defensivo Orbital',
    description:
      'Unidad autónoma escolta que orbita la nave y proporciona cobertura constante contra amenazas.',
    rarity: 'LEGENDARIO',
    affinity: 'TACTICAL',
    slotType: 'TURRET',
    allowedInUniversalSlot: true,
    maxPerChassis: 1,
    priceEstelas: 260,
    energyCost: 30,
    statDeltas: {
      shieldFlat: 10,
    },
    subsystemBehavior: {
      kind: 'AUTO_TURRET',
      cooldownMs: 560,
      rangePx: 360,
      dpsShareOfEvo: 0.15,
      hitsPerActivation: 1,
      maxActiveEntities: 2,
    },
    visualModuleId: 'vmod_turret_orbital_drone',
  },

  // -------------------------------------------------------------------------
  // DEFENSE (2)
  // -------------------------------------------------------------------------
  {
    id: 'comp-defense-reactive-plates',
    name: 'Placas Reactivas de Blindaje',
    description:
      'Refuerza el casco con aleación compuesta, incrementando vida máxima y mitigación por armadura.',
    rarity: 'ESTÁNDAR',
    affinity: 'ARMOR',
    slotType: 'DEFENSE',
    allowedInUniversalSlot: true,
    maxPerChassis: 2,
    priceEstelas: 120,
    energyCost: 16,
    statDeltas: {
      hpFlat: 25,
      hpPct: 0.05,
      armorPct: 0.06,
      speedPct: -0.02,
    },
    subsystemBehavior: {
      kind: 'REACTIVE_ARMOR',
      cooldownMs: 0,
      rangePx: 0,
      dpsShareOfEvo: 0,
      hitsPerActivation: 1,
      maxActiveEntities: 0,
    },
    visualModuleId: 'vmod_defense_reactive_plates',
  },
  {
    id: 'comp-defense-aux-shield',
    name: 'Generador de Escudo Auxiliar',
    description:
      'Proyecta una capa adicional de escudo regenerable compatible con las habilidades de evolución.',
    rarity: 'RARO',
    affinity: 'ARMOR',
    slotType: 'DEFENSE',
    allowedInUniversalSlot: true,
    maxPerChassis: 2,
    priceEstelas: 160,
    energyCost: 20,
    statDeltas: {
      shieldFlat: 24,
      armorPct: 0.03,
    },
    visualModuleId: 'vmod_defense_aux_shield',
  },

  // -------------------------------------------------------------------------
  // SPECIAL (2)
  // -------------------------------------------------------------------------
  {
    id: 'comp-special-cryo-sink',
    name: 'Disipador Criogénico',
    description:
      'Reduce el calor generado por disparo y acelera la refrigeración continua del armamento.',
    rarity: 'RARO',
    affinity: 'ENERGY',
    slotType: 'SPECIAL',
    allowedInUniversalSlot: true,
    maxPerChassis: 1,
    priceEstelas: 140,
    energyCost: 16,
    statDeltas: {
      heatPct: -0.14,
      coolingPct: 0.16,
    },
    subsystemBehavior: {
      kind: 'COOLING_CORE',
      cooldownMs: 0,
      rangePx: 0,
      dpsShareOfEvo: 0,
      hitsPerActivation: 1,
      maxActiveEntities: 0,
    },
    visualModuleId: 'vmod_special_cryo_sink',
  },
  {
    id: 'comp-special-cadence-amp',
    name: 'Amplificador de Cadencia Táctica',
    description:
      'Optimiza el ciclo de recarga y potencia del arma principal con un incremento controlado de calor.',
    rarity: 'ÉPICO',
    affinity: 'TACTICAL',
    slotType: 'SPECIAL',
    allowedInUniversalSlot: true,
    maxPerChassis: 1,
    priceEstelas: 190,
    energyCost: 22,
    statDeltas: {
      damagePct: 0.06,
      fireRatePct: 0.09,
      heatPct: 0.06,
    },
    visualModuleId: 'vmod_special_cadence_amp',
  },

  // -------------------------------------------------------------------------
  // UNIVERSAL (2)
  // -------------------------------------------------------------------------
  {
    id: 'comp-universal-capacitor-core',
    name: 'Núcleo Condensador',
    description:
      'Módulo compacto de bajo consumo que mejora refrigeración, escudo base y respuesta general.',
    rarity: 'ESTÁNDAR',
    affinity: 'ENERGY',
    slotType: 'UNIVERSAL',
    allowedInUniversalSlot: true,
    maxPerChassis: 1,
    priceEstelas: 100,
    energyCost: 10,
    statDeltas: {
      shieldFlat: 10,
      coolingPct: 0.08,
      heatPct: -0.05,
    },
    visualModuleId: 'vmod_universal_capacitor_core',
  },
  {
    id: 'comp-universal-stabilizer-matrix',
    name: 'Matriz Estabilizadora',
    description:
      'Equilibra estructura, maniobrabilidad y precisión de fuego en cualquier configuración modular.',
    rarity: 'RARO',
    affinity: 'TACTICAL',
    slotType: 'UNIVERSAL',
    allowedInUniversalSlot: true,
    maxPerChassis: 1,
    priceEstelas: 135,
    energyCost: 12,
    statDeltas: {
      hpFlat: 12,
      speedPct: 0.03,
      turnLerpPct: 0.06,
      damagePct: 0.03,
    },
    visualModuleId: 'vmod_universal_stabilizer_matrix',
  },
];

export const MECA_CHASSIS_BY_ID: Readonly<Record<string, MecaChassisDefinition>> =
  Object.fromEntries(MECA_CHASSIS_CATALOG.map((c) => [c.id, c]));

export const MECA_COMPONENTS_BY_ID: Readonly<Record<string, MecaComponentDefinition>> =
  Object.fromEntries(MECA_COMPONENT_CATALOG.map((c) => [c.id, c]));

export function getMecaChassis(
  chassisId: string | null | undefined
): MecaChassisDefinition | null {
  if (!chassisId) return null;
  return MECA_CHASSIS_BY_ID[chassisId] ?? null;
}

export function getMecaComponent(
  componentId: string | null | undefined
): MecaComponentDefinition | null {
  if (!componentId) return null;
  return MECA_COMPONENTS_BY_ID[componentId] ?? null;
}

export function createEmptyAccountMecaState(): AccountMecaState {
  return {
    schemaVersion: 1,
    ownedChassisIds: [],
    ownedComponentIds: [],
    presets: [],
    equippedPresetId: null,
  };
}
