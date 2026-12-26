/**
 * MECA UNION — Renderizador Modular Determinista (`MecaRenderer.ts`, Fase 4).
 *
 * Responsabilidades:
 * - Consumir directamente `MecaResolvedCombatProfile` y `MecaResolvedGeometry`
 *   (producidos por `MecaStatResolver` + `MecaGeometryResolver`, sin duplicar cálculos).
 * - Preservar la identidad visual de la evolución original y la paleta de la skin equipada
 *   (`applySkinPaletteToHullSpec`).
 * - Definir la representación visual diferenciada de los 4 chasis físicos y los
 *   18 componentes repartidos en los 8 tipos de ranura (`UNDER`, `MID`, `OVER`).
 * - Restaurar con fidelidad exacta el Modo Clásico cuando `profile.renderMode === 'CLASSIC_EVOLUTION'`.
 * - Proveer un modelo de renderizado puro (SVG / Canvas / Phaser-agnostic) verificable
 *   de forma determinista tanto en la vista previa del Constructor como en pruebas automatizadas.
 *
 * Nota de alcance (Fase 4):
 * - NO altera colisiones, físicas, daño, cadencia ni combate real.
 */

import { EVOLUTION_DEFINITIONS } from '../../../shared/config/EvolutionConfig';
import {
  MECA_CHASSIS_CATALOG,
  MECA_COMPONENT_CATALOG,
  getMecaChassis,
  getMecaComponent,
} from '../../../shared/config/MecaCatalogConfig';
import type {
  MecaResolvedCombatProfile,
  MecaResolvedSlotMount,
  MecaSlotType,
} from '../../../shared/meca/MecaTypes';
import type {
  EvolutionDefinitionSpec,
  GeometricHullSpec,
  Vector2D,
  WeaponMountSpec,
} from '../../../shared/types/SimulationTypes';
import { applySkinPaletteToHullSpec } from '../systems/PlayerCosmeticStore';

export type MecaVisualLayer = 'UNDER' | 'MID' | 'OVER';

export interface MecaVisualPalette {
  readonly fillHex: string;
  readonly strokeHex: string;
  readonly innerCoreHex: string;
  readonly accentHex: string;
  readonly barrelFillHex: string;
  readonly barrelStrokeHex: string;
  readonly chassisPlateFillHex: string;
  readonly chassisTrimHex: string;
  readonly skinId: string | null;
}

export interface MecaChassisVisualStyle {
  readonly chassisId: string;
  readonly silhouetteTag: 'DELTA_INTERCEPTOR' | 'HEX_VANGUARD' | 'OCTA_ENGINEER' | 'TRAPEZOID_BASTION';
  readonly accentHex: string;
  readonly plateOpacity: number;
  readonly seamLinesNorm: readonly (readonly [Vector2D, Vector2D])[];
  readonly rivetPointsNorm: readonly Vector2D[];
}

export interface MecaVisualModuleSpec {
  readonly visualModuleId: string;
  readonly componentId: string;
  readonly slotType: MecaSlotType;
  readonly primaryHex: string;
  readonly secondaryHex: string;
  readonly glowHex: string;
  readonly silhouetteKind:
    | 'WEAPON_TWIN_PULSE'
    | 'WEAPON_HEAVY_RAIL'
    | 'WEAPON_KINETIC_SCATTER'
    | 'WEAPON_PLASMA_STREAM'
    | 'THRUSTER_VECTOR'
    | 'THRUSTER_OVERDRIVE'
    | 'ELECTRIC_TESLA_ARC'
    | 'ELECTRIC_CHAIN_CAPACITOR'
    | 'MISSILE_MICRO_HOMING'
    | 'MISSILE_TACTICAL_SALVO'
    | 'TURRET_LASER_SENTINEL'
    | 'TURRET_ORBITAL_DRONE'
    | 'DEFENSE_REACTIVE_PLATES'
    | 'DEFENSE_AUX_SHIELD'
    | 'SPECIAL_CRYO_SINK'
    | 'SPECIAL_CADENCE_AMP'
    | 'UNIVERSAL_CAPACITOR_CORE'
    | 'UNIVERSAL_STABILIZER_MATRIX';
  readonly scaleFactor: number;
  readonly shortBadge: string;
}

export interface MecaRenderedWeaponVisual {
  readonly slotId: string;
  readonly source: 'MECA_COMPONENT' | 'CLASSIC_EVOLUTION';
  readonly componentId: string | null;
  readonly visualModuleId: string | null;
  readonly mount: WeaponMountSpec;
  readonly primaryHex: string;
  readonly secondaryHex: string;
  readonly glowHex: string;
}

export interface MecaRenderedSlotModule {
  readonly slotId: string;
  readonly slotType: MecaSlotType;
  readonly componentId: string | null;
  readonly componentName: string | null;
  readonly visualModuleId: string | null;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly angleOffsetRad: number;
  readonly visualLayer: MecaVisualLayer;
  readonly spec: MecaVisualModuleSpec | null;
  readonly isWeaponMount: boolean;
}

export interface MecaVisualRenderPlan {
  readonly renderMode: 'CLASSIC_EVOLUTION' | 'MECA_MODULAR';
  readonly weaponMode: 'CLASSIC_EVOLUTION' | 'MECA_OVERRIDE';
  readonly evolutionId: string;
  readonly evolution: EvolutionDefinitionSpec;
  readonly chassisId: string | null;
  readonly chassisStyle: MecaChassisVisualStyle | null;
  readonly hullRadiusPx: number;
  readonly collisionRadiusPx: number;
  readonly viewBoxRadiusPx: number;
  readonly palette: MecaVisualPalette;
  readonly hullPolygonPx: readonly Vector2D[] | null;
  readonly innerCorePolygonPx: readonly Vector2D[] | null;
  readonly armorPlatePolygonsPx: readonly (readonly Vector2D[])[];
  readonly weaponVisuals: readonly MecaRenderedWeaponVisual[];
  readonly slotModules: readonly MecaRenderedSlotModule[];
  readonly underModules: readonly MecaRenderedSlotModule[];
  readonly midModules: readonly MecaRenderedSlotModule[];
  readonly overModules: readonly MecaRenderedSlotModule[];
  readonly layerOrder: readonly ['UNDER', 'HULL', 'MID', 'OVER'];
}

export function mecaHexNumberToCss(hex: number): string {
  const safe = Number.isFinite(hex) ? Math.max(0, Math.min(0xffffff, Math.floor(hex))) : 0;
  return `#${safe.toString(16).padStart(6, '0')}`;
}

/**
 * Estilos estructurales diferenciados para los 4 chasis físicos del catálogo.
 */
export const MECA_CHASSIS_VISUAL_STYLES: Readonly<Record<string, MecaChassisVisualStyle>> = {
  'chassis-strider-light': {
    chassisId: 'chassis-strider-light',
    silhouetteTag: 'DELTA_INTERCEPTOR',
    accentHex: '#38bdf8',
    plateOpacity: 0.78,
    seamLinesNorm: [
      [
        { x: 0.78, y: 0 },
        { x: -0.74, y: 0 },
      ],
      [
        { x: 0.24, y: 0.48 },
        { x: -0.68, y: 0.56 },
      ],
      [
        { x: 0.24, y: -0.48 },
        { x: -0.68, y: -0.56 },
      ],
    ],
    rivetPointsNorm: [
      { x: 0.52, y: 0.28 },
      { x: 0.52, y: -0.28 },
      { x: -0.64, y: 0.44 },
      { x: -0.64, y: -0.44 },
    ],
  },
  'chassis-vanguard-core': {
    chassisId: 'chassis-vanguard-core',
    silhouetteTag: 'HEX_VANGUARD',
    accentHex: '#2dd4bf',
    plateOpacity: 0.84,
    seamLinesNorm: [
      [
        { x: 0.82, y: 0.16 },
        { x: 0.28, y: 0.66 },
      ],
      [
        { x: 0.82, y: -0.16 },
        { x: 0.28, y: -0.66 },
      ],
      [
        { x: -0.46, y: 0.58 },
        { x: -0.46, y: -0.58 },
      ],
    ],
    rivetPointsNorm: [
      { x: 0.46, y: 0.54 },
      { x: 0.46, y: -0.54 },
      { x: -0.42, y: 0.54 },
      { x: -0.42, y: -0.54 },
    ],
  },
  'chassis-hex-engineer': {
    chassisId: 'chassis-hex-engineer',
    silhouetteTag: 'OCTA_ENGINEER',
    accentHex: '#a78bfa',
    plateOpacity: 0.86,
    seamLinesNorm: [
      [
        { x: 0.62, y: 0.34 },
        { x: -0.62, y: 0.34 },
      ],
      [
        { x: 0.62, y: -0.34 },
        { x: -0.62, y: -0.34 },
      ],
      [
        { x: 0.36, y: 0.68 },
        { x: 0.36, y: -0.68 },
      ],
    ],
    rivetPointsNorm: [
      { x: 0.66, y: 0.24 },
      { x: 0.66, y: -0.24 },
      { x: -0.66, y: 0.24 },
      { x: -0.66, y: -0.24 },
      { x: 0.24, y: 0.66 },
      { x: 0.24, y: -0.66 },
    ],
  },
  'chassis-bastion-heavy': {
    chassisId: 'chassis-bastion-heavy',
    silhouetteTag: 'TRAPEZOID_BASTION',
    accentHex: '#f59e0b',
    plateOpacity: 0.92,
    seamLinesNorm: [
      [
        { x: 0.82, y: 0.24 },
        { x: -0.78, y: 0.26 },
      ],
      [
        { x: 0.82, y: -0.24 },
        { x: -0.78, y: -0.26 },
      ],
      [
        { x: 0.42, y: 0.72 },
        { x: 0.42, y: -0.72 },
      ],
      [
        { x: -0.42, y: 0.74 },
        { x: -0.42, y: -0.74 },
      ],
    ],
    rivetPointsNorm: [
      { x: 0.72, y: 0.42 },
      { x: 0.72, y: -0.42 },
      { x: 0.0, y: 0.68 },
      { x: 0.0, y: -0.68 },
      { x: -0.68, y: 0.46 },
      { x: -0.68, y: -0.46 },
    ],
  },
};

/**
 * Registro completo y diferenciado para los 18 componentes visuales del catálogo MECA UNION.
 */
export const MECA_VISUAL_MODULE_SPECS: Readonly<Record<string, MecaVisualModuleSpec>> = {
  // WEAPON (4)
  vmod_weapon_twin_pulse: {
    visualModuleId: 'vmod_weapon_twin_pulse',
    componentId: 'comp-weapon-twin-pulse',
    slotType: 'WEAPON',
    primaryHex: '#0ea5e9',
    secondaryHex: '#7dd3fc',
    glowHex: '#e0f2fe',
    silhouetteKind: 'WEAPON_TWIN_PULSE',
    scaleFactor: 1.0,
    shortBadge: 'PULSO×2',
  },
  vmod_weapon_heavy_rail: {
    visualModuleId: 'vmod_weapon_heavy_rail',
    componentId: 'comp-weapon-heavy-rail',
    slotType: 'WEAPON',
    primaryHex: '#8b5cf6',
    secondaryHex: '#c4b5fd',
    glowHex: '#f5f3ff',
    silhouetteKind: 'WEAPON_HEAVY_RAIL',
    scaleFactor: 1.12,
    shortBadge: 'RIEL',
  },
  vmod_weapon_kinetic_scatter: {
    visualModuleId: 'vmod_weapon_kinetic_scatter',
    componentId: 'comp-weapon-kinetic-scatter',
    slotType: 'WEAPON',
    primaryHex: '#f59e0b',
    secondaryHex: '#fde68a',
    glowHex: '#fffbeb',
    silhouetteKind: 'WEAPON_KINETIC_SCATTER',
    scaleFactor: 1.06,
    shortBadge: 'DISPERSIÓN',
  },
  vmod_weapon_plasma_stream: {
    visualModuleId: 'vmod_weapon_plasma_stream',
    componentId: 'comp-weapon-plasma-stream',
    slotType: 'WEAPON',
    primaryHex: '#06b6d4',
    secondaryHex: '#67e8f9',
    glowHex: '#ecfeff',
    silhouetteKind: 'WEAPON_PLASMA_STREAM',
    scaleFactor: 1.02,
    shortBadge: 'PLASMA',
  },

  // THRUSTER (2)
  vmod_thruster_vector: {
    visualModuleId: 'vmod_thruster_vector',
    componentId: 'comp-thruster-vector',
    slotType: 'THRUSTER',
    primaryHex: '#0284c7',
    secondaryHex: '#38bdf8',
    glowHex: '#bae6fd',
    silhouetteKind: 'THRUSTER_VECTOR',
    scaleFactor: 1.0,
    shortBadge: 'VECTOR',
  },
  vmod_thruster_overdrive: {
    visualModuleId: 'vmod_thruster_overdrive',
    componentId: 'comp-thruster-overdrive',
    slotType: 'THRUSTER',
    primaryHex: '#ea580c',
    secondaryHex: '#fb923c',
    glowHex: '#fef08a',
    silhouetteKind: 'THRUSTER_OVERDRIVE',
    scaleFactor: 1.14,
    shortBadge: 'SOBREMARCHA',
  },

  // ELECTRIC (2)
  vmod_electric_tesla_arc: {
    visualModuleId: 'vmod_electric_tesla_arc',
    componentId: 'comp-electric-tesla-arc',
    slotType: 'ELECTRIC',
    primaryHex: '#0891b2',
    secondaryHex: '#22d3ee',
    glowHex: '#cffafe',
    silhouetteKind: 'ELECTRIC_TESLA_ARC',
    scaleFactor: 1.0,
    shortBadge: 'TESLA',
  },
  vmod_electric_chain_capacitor: {
    visualModuleId: 'vmod_electric_chain_capacitor',
    componentId: 'comp-electric-chain-capacitor',
    slotType: 'ELECTRIC',
    primaryHex: '#6366f1',
    secondaryHex: '#a5b4fc',
    glowHex: '#e0e7ff',
    silhouetteKind: 'ELECTRIC_CHAIN_CAPACITOR',
    scaleFactor: 1.08,
    shortBadge: 'CADENA',
  },

  // MISSILE (2)
  vmod_missile_micro_homing: {
    visualModuleId: 'vmod_missile_micro_homing',
    componentId: 'comp-missile-micro-homing',
    slotType: 'MISSILE',
    primaryHex: '#f97316',
    secondaryHex: '#fdba74',
    glowHex: '#ffedd5',
    silhouetteKind: 'MISSILE_MICRO_HOMING',
    scaleFactor: 1.0,
    shortBadge: 'MICRO×2',
  },
  vmod_missile_tactical_salvo: {
    visualModuleId: 'vmod_missile_tactical_salvo',
    componentId: 'comp-missile-tactical-salvo',
    slotType: 'MISSILE',
    primaryHex: '#dc2626',
    secondaryHex: '#fca5a5',
    glowHex: '#fee2e2',
    silhouetteKind: 'MISSILE_TACTICAL_SALVO',
    scaleFactor: 1.12,
    shortBadge: 'SALVA×4',
  },

  // TURRET (2)
  vmod_turret_laser_sentinel: {
    visualModuleId: 'vmod_turret_laser_sentinel',
    componentId: 'comp-turret-laser-sentinel',
    slotType: 'TURRET',
    primaryHex: '#10b981',
    secondaryHex: '#6ee7b7',
    glowHex: '#d1fae5',
    silhouetteKind: 'TURRET_LASER_SENTINEL',
    scaleFactor: 1.0,
    shortBadge: 'CENTINELA',
  },
  vmod_turret_orbital_drone: {
    visualModuleId: 'vmod_turret_orbital_drone',
    componentId: 'comp-turret-orbital-drone',
    slotType: 'TURRET',
    primaryHex: '#9333ea',
    secondaryHex: '#d8b4fe',
    glowHex: '#faf5ff',
    silhouetteKind: 'TURRET_ORBITAL_DRONE',
    scaleFactor: 1.1,
    shortBadge: 'ORBITAL',
  },

  // DEFENSE (2)
  vmod_defense_reactive_plates: {
    visualModuleId: 'vmod_defense_reactive_plates',
    componentId: 'comp-defense-reactive-plates',
    slotType: 'DEFENSE',
    primaryHex: '#64748b',
    secondaryHex: '#cbd5e1',
    glowHex: '#f1f5f9',
    silhouetteKind: 'DEFENSE_REACTIVE_PLATES',
    scaleFactor: 1.04,
    shortBadge: 'REACTIVO',
  },
  vmod_defense_aux_shield: {
    visualModuleId: 'vmod_defense_aux_shield',
    componentId: 'comp-defense-aux-shield',
    slotType: 'DEFENSE',
    primaryHex: '#0284c7',
    secondaryHex: '#7dd3fc',
    glowHex: '#e0f2fe',
    silhouetteKind: 'DEFENSE_AUX_SHIELD',
    scaleFactor: 1.06,
    shortBadge: 'ESCUDO',
  },

  // SPECIAL (2)
  vmod_special_cryo_sink: {
    visualModuleId: 'vmod_special_cryo_sink',
    componentId: 'comp-special-cryo-sink',
    slotType: 'SPECIAL',
    primaryHex: '#06b6d4',
    secondaryHex: '#a5f3fc',
    glowHex: '#ecfeff',
    silhouetteKind: 'SPECIAL_CRYO_SINK',
    scaleFactor: 1.0,
    shortBadge: 'CRIO',
  },
  vmod_special_cadence_amp: {
    visualModuleId: 'vmod_special_cadence_amp',
    componentId: 'comp-special-cadence-amp',
    slotType: 'SPECIAL',
    primaryHex: '#a855f7',
    secondaryHex: '#facc15',
    glowHex: '#fef9c3',
    silhouetteKind: 'SPECIAL_CADENCE_AMP',
    scaleFactor: 1.04,
    shortBadge: 'CADENCIA',
  },

  // UNIVERSAL (2)
  vmod_universal_capacitor_core: {
    visualModuleId: 'vmod_universal_capacitor_core',
    componentId: 'comp-universal-capacitor-core',
    slotType: 'UNIVERSAL',
    primaryHex: '#14b8a6',
    secondaryHex: '#5eead4',
    glowHex: '#ccfbf1',
    silhouetteKind: 'UNIVERSAL_CAPACITOR_CORE',
    scaleFactor: 1.0,
    shortBadge: 'NÚCLEO',
  },
  vmod_universal_stabilizer_matrix: {
    visualModuleId: 'vmod_universal_stabilizer_matrix',
    componentId: 'comp-universal-stabilizer-matrix',
    slotType: 'UNIVERSAL',
    primaryHex: '#d97706',
    secondaryHex: '#fcd34d',
    glowHex: '#fef3c7',
    silhouetteKind: 'UNIVERSAL_STABILIZER_MATRIX',
    scaleFactor: 1.0,
    shortBadge: 'MATRIZ',
  },
};

export const ALL_MECA_VISUAL_MODULE_IDS: readonly string[] = Object.keys(
  MECA_VISUAL_MODULE_SPECS
);

export function hasDedicatedChassisVisual(chassisId: string | null | undefined): boolean {
  if (!chassisId) return false;
  return Boolean(MECA_CHASSIS_VISUAL_STYLES[chassisId]);
}

export function hasDedicatedModuleVisual(
  visualModuleId: string | null | undefined
): boolean {
  if (!visualModuleId) return false;
  return Boolean(MECA_VISUAL_MODULE_SPECS[visualModuleId]);
}

export function verifyCompleteMecaVisualCoverage(): {
  readonly allChassisCovered: boolean;
  readonly allComponentsCovered: boolean;
  readonly missingChassisIds: readonly string[];
  readonly missingVisualModuleIds: readonly string[];
} {
  const missingChassisIds = MECA_CHASSIS_CATALOG.filter(
    (c) => !hasDedicatedChassisVisual(c.id)
  ).map((c) => c.id);
  const missingVisualModuleIds = MECA_COMPONENT_CATALOG.filter(
    (comp) => !hasDedicatedModuleVisual(comp.visualModuleId)
  ).map((comp) => comp.visualModuleId);

  return {
    allChassisCovered: missingChassisIds.length === 0,
    allComponentsCovered: missingVisualModuleIds.length === 0,
    missingChassisIds,
    missingVisualModuleIds,
  };
}

function resolveEvolutionForProfile(
  profile: MecaResolvedCombatProfile,
  explicitEvolution?: EvolutionDefinitionSpec
): EvolutionDefinitionSpec {
  if (explicitEvolution && explicitEvolution.id === profile.evolutionId) {
    return explicitEvolution;
  }
  const found = EVOLUTION_DEFINITIONS.find((def) => def.id === profile.evolutionId);
  if (found) return found;
  return explicitEvolution ?? EVOLUTION_DEFINITIONS[0];
}

export function resolveMecaVisualPalette(
  evolution: EvolutionDefinitionSpec,
  skinId?: string | null,
  chassisId?: string | null
): MecaVisualPalette {
  const effectiveHull: GeometricHullSpec = applySkinPaletteToHullSpec(
    evolution.hull,
    skinId ?? null
  );
  const chassisStyle = chassisId ? MECA_CHASSIS_VISUAL_STYLES[chassisId] ?? null : null;
  const accentNumber = effectiveHull.barrelMuzzleColor ?? effectiveHull.strokeColor;
  const barrelFillNumber = effectiveHull.barrelFillColor ?? 0x1e293b;
  const barrelStrokeNumber = effectiveHull.barrelStrokeColor ?? effectiveHull.strokeColor;

  return {
    fillHex: mecaHexNumberToCss(effectiveHull.primaryColor),
    strokeHex: mecaHexNumberToCss(effectiveHull.strokeColor),
    innerCoreHex: mecaHexNumberToCss(effectiveHull.coreColor),
    accentHex: mecaHexNumberToCss(accentNumber),
    barrelFillHex: mecaHexNumberToCss(barrelFillNumber),
    barrelStrokeHex: mecaHexNumberToCss(barrelStrokeNumber),
    chassisPlateFillHex: mecaHexNumberToCss(barrelFillNumber),
    chassisTrimHex: chassisStyle ? chassisStyle.accentHex : mecaHexNumberToCss(accentNumber),
    skinId: skinId ?? null,
  };
}

function buildRenderedSlotModule(
  mount: MecaResolvedSlotMount
): MecaRenderedSlotModule {
  const component = mount.componentId ? getMecaComponent(mount.componentId) : null;
  const spec = mount.visualModuleId
    ? MECA_VISUAL_MODULE_SPECS[mount.visualModuleId] ?? null
    : null;

  return {
    slotId: mount.slotId,
    slotType: mount.slotType,
    componentId: mount.componentId,
    componentName: component?.name ?? null,
    visualModuleId: mount.visualModuleId,
    offsetX: mount.offsetX,
    offsetY: mount.offsetY,
    angleOffsetRad: mount.angleOffsetRad,
    visualLayer: mount.visualLayer,
    spec,
    isWeaponMount: component?.slotType === 'WEAPON',
  };
}

/**
 * Construye el plan de renderizado visual determinista para un perfil resuelto de MECA UNION.
 *
 * - Si `profile.renderMode === 'CLASSIC_EVOLUTION'`, conserva el casco y armamento exactos
 *   de la evolución original (`chassisId: null`, `slotModules: []`).
 * - Si `profile.renderMode === 'MECA_MODULAR'`, utiliza exactamente los polígonos,
 *   radio maestro y puntos de montaje resueltos por `MecaGeometryResolver`.
 */
export function buildMecaRenderPlan(
  profile: MecaResolvedCombatProfile,
  options?: {
    readonly skinId?: string | null;
    readonly evolution?: EvolutionDefinitionSpec;
  }
): MecaVisualRenderPlan {
  const evolution = resolveEvolutionForProfile(profile, options?.evolution);
  const palette = resolveMecaVisualPalette(
    evolution,
    options?.skinId ?? null,
    profile.chassisId
  );
  const geometry = profile.geometry;

  if (profile.renderMode === 'CLASSIC_EVOLUTION' || !profile.chassisId) {
    let maxExtent = geometry.hullRadiusPx + 14;
    for (const mount of geometry.weaponMounts) {
      const tipX = mount.offsetX + Math.cos(mount.angleOffsetRad) * mount.length;
      const tipY = mount.offsetY + Math.sin(mount.angleOffsetRad) * mount.length;
      maxExtent = Math.max(maxExtent, Math.hypot(tipX, tipY) + mount.width * 0.6 + 8);
    }

    const classicWeapons: MecaRenderedWeaponVisual[] = geometry.weaponMounts.map(
      (mount) => ({
        slotId: mount.slotId,
        source: 'CLASSIC_EVOLUTION',
        componentId: null,
        visualModuleId: null,
        mount,
        primaryHex: palette.barrelFillHex,
        secondaryHex: palette.barrelStrokeHex,
        glowHex: palette.accentHex,
      })
    );

    return {
      renderMode: 'CLASSIC_EVOLUTION',
      weaponMode: 'CLASSIC_EVOLUTION',
      evolutionId: evolution.id,
      evolution,
      chassisId: null,
      chassisStyle: null,
      hullRadiusPx: geometry.hullRadiusPx,
      collisionRadiusPx: geometry.collisionRadiusPx,
      viewBoxRadiusPx: Math.ceil(Math.max(46, maxExtent)),
      palette,
      hullPolygonPx: null,
      innerCorePolygonPx: null,
      armorPlatePolygonsPx: [],
      weaponVisuals: classicWeapons,
      slotModules: [],
      underModules: [],
      midModules: [],
      overModules: [],
      layerOrder: ['UNDER', 'HULL', 'MID', 'OVER'],
    };
  }

  const chassis = getMecaChassis(profile.chassisId);
  const chassisStyle = MECA_CHASSIS_VISUAL_STYLES[profile.chassisId] ?? null;

  const slotModules = geometry.slotMounts.map(buildRenderedSlotModule);
  const underModules = slotModules.filter((m) => m.visualLayer === 'UNDER');
  const midModules = slotModules.filter((m) => m.visualLayer === 'MID');
  const overModules = slotModules.filter((m) => m.visualLayer === 'OVER');

  const weaponVisuals: MecaRenderedWeaponVisual[] =
    profile.weaponMode === 'MECA_OVERRIDE' && profile.mecaWeapons.length > 0
      ? profile.mecaWeapons.map((weapon) => {
          const comp = getMecaComponent(weapon.componentId);
          const spec = comp ? MECA_VISUAL_MODULE_SPECS[comp.visualModuleId] ?? null : null;
          return {
            slotId: weapon.slotId,
            source: 'MECA_COMPONENT' as const,
            componentId: weapon.componentId,
            visualModuleId: comp?.visualModuleId ?? null,
            mount: weapon.mount,
            primaryHex: spec?.primaryHex ?? palette.barrelFillHex,
            secondaryHex: spec?.secondaryHex ?? palette.barrelStrokeHex,
            glowHex: spec?.glowHex ?? palette.accentHex,
          };
        })
      : geometry.weaponMounts.map((mount) => ({
          slotId: mount.slotId,
          source: 'CLASSIC_EVOLUTION' as const,
          componentId: null,
          visualModuleId: null,
          mount,
          primaryHex: palette.barrelFillHex,
          secondaryHex: palette.barrelStrokeHex,
          glowHex: palette.accentHex,
        }));

  // Calcular radio de encuadre determinista para que ninguna arma, propulsor ni dron se recorte
  let maxExtent = geometry.hullRadiusPx + 18;
  for (const wv of weaponVisuals) {
    const tipX = wv.mount.offsetX + Math.cos(wv.mount.angleOffsetRad) * wv.mount.length;
    const tipY = wv.mount.offsetY + Math.sin(wv.mount.angleOffsetRad) * wv.mount.length;
    maxExtent = Math.max(maxExtent, Math.hypot(tipX, tipY) + wv.mount.width * 0.65 + 10);
  }
  for (const mod of slotModules) {
    const extraReach =
      mod.visualModuleId === 'vmod_turret_orbital_drone'
        ? 30
        : mod.slotType === 'THRUSTER'
          ? 24
          : 18;
    maxExtent = Math.max(
      maxExtent,
      Math.hypot(mod.offsetX, mod.offsetY) + extraReach
    );
  }

  return {
    renderMode: 'MECA_MODULAR',
    weaponMode: profile.weaponMode,
    evolutionId: evolution.id,
    evolution,
    chassisId: chassis?.id ?? profile.chassisId,
    chassisStyle,
    hullRadiusPx: geometry.hullRadiusPx,
    collisionRadiusPx: geometry.collisionRadiusPx,
    viewBoxRadiusPx: Math.ceil(Math.max(58, maxExtent)),
    palette,
    hullPolygonPx: geometry.hullPolygonPx,
    innerCorePolygonPx: geometry.innerCorePolygonPx,
    armorPlatePolygonsPx: geometry.armorPlatePolygonsPx ?? [],
    weaponVisuals,
    slotModules,
    underModules,
    midModules,
    overModules,
    layerOrder: ['UNDER', 'HULL', 'MID', 'OVER'],
  };
}

export function polygonPointsToSvgAttr(points: readonly Vector2D[]): string {
  return points
    .map((pt) => `${pt.x.toFixed(2)},${pt.y.toFixed(2)}`)
    .join(' ');
}

export interface MecaConstructorDraft {
  readonly id: string;
  readonly name: string;
  readonly chassisId: string | null;
  readonly slots: readonly { readonly slotId: string; readonly componentId: string }[];
  readonly isExistingPreset: boolean;
}

export interface MecaComponentSlotEligibility {
  readonly owned: boolean;
  readonly compatible: boolean;
  readonly alreadyInThisSlot: boolean;
  readonly exceedsMaxPerChassis: boolean;
  readonly exceedsEnergyCapacity: boolean;
  readonly canInstall: boolean;
  readonly reason: string | null;
}

const MECA_SLOT_LABELS_ES: Readonly<Record<MecaSlotType, string>> = {
  WEAPON: 'Arma',
  THRUSTER: 'Propulsor',
  ELECTRIC: 'Eléctrico',
  MISSILE: 'Misiles',
  TURRET: 'Torreta',
  DEFENSE: 'Defensa',
  SPECIAL: 'Especial',
  UNIVERSAL: 'Universal',
};

export function evaluateComponentEligibilityForSlot(params: {
  readonly component: import('../../../shared/meca/MecaTypes').MecaComponentDefinition;
  readonly chassis: import('../../../shared/meca/MecaTypes').MecaChassisDefinition | null;
  readonly activeSlot: import('../../../shared/meca/MecaTypes').MecaChassisSlotSpec | null;
  readonly currentAssignments: readonly import('../../../shared/meca/MecaTypes').MecaPresetSlotEntry[];
  readonly ownedComponentIds: readonly string[];
}): MecaComponentSlotEligibility {
  const { component, chassis, activeSlot, currentAssignments, ownedComponentIds } = params;
  const owned = ownedComponentIds.includes(component.id);
  if (!chassis || !activeSlot) {
    return {
      owned,
      compatible: false,
      alreadyInThisSlot: false,
      exceedsMaxPerChassis: false,
      exceedsEnergyCapacity: false,
      canInstall: false,
      reason: 'Selecciona un chasis y una ranura.',
    };
  }

  const currentInSlot =
    currentAssignments.find((s) => s.slotId === activeSlot.slotId)?.componentId ?? null;
  const alreadyInThisSlot = currentInSlot === component.id;
  const compatible =
    activeSlot.slotType === component.slotType ||
    (activeSlot.slotType === 'UNIVERSAL' && component.allowedInUniversalSlot);

  if (!owned) {
    return {
      owned: false,
      compatible,
      alreadyInThisSlot: false,
      exceedsMaxPerChassis: false,
      exceedsEnergyCapacity: false,
      canInstall: false,
      reason: `Bloqueado (${component.priceEstelas} Estelas en Mercado MECA)`,
    };
  }

  if (!compatible) {
    return {
      owned: true,
      compatible: false,
      alreadyInThisSlot: false,
      exceedsMaxPerChassis: false,
      exceedsEnergyCapacity: false,
      canInstall: false,
      reason: `Incompatible con ranura ${MECA_SLOT_LABELS_ES[activeSlot.slotType]}`,
    };
  }

  const countInOtherSlots = currentAssignments.filter(
    (s) => s.slotId !== activeSlot.slotId && s.componentId === component.id
  ).length;
  const exceedsMaxPerChassis = countInOtherSlots + 1 > component.maxPerChassis;

  let energyOtherSlots = 0;
  for (const assign of currentAssignments) {
    if (assign.slotId === activeSlot.slotId) continue;
    const comp = getMecaComponent(assign.componentId);
    if (comp) energyOtherSlots += comp.energyCost;
  }
  const projectedEnergy = energyOtherSlots + component.energyCost;
  const exceedsEnergyCapacity = projectedEnergy > chassis.energyCapacity;

  if (exceedsMaxPerChassis) {
    return {
      owned: true,
      compatible: true,
      alreadyInThisSlot,
      exceedsMaxPerChassis: true,
      exceedsEnergyCapacity,
      canInstall: false,
      reason: `Límite máximo por chasis (${component.maxPerChassis})`,
    };
  }

  if (exceedsEnergyCapacity) {
    return {
      owned: true,
      compatible: true,
      alreadyInThisSlot,
      exceedsMaxPerChassis: false,
      exceedsEnergyCapacity: true,
      canInstall: false,
      reason: `Excede energía (${projectedEnergy}/${chassis.energyCapacity})`,
    };
  }

  return {
    owned: true,
    compatible: true,
    alreadyInThisSlot,
    exceedsMaxPerChassis: false,
    exceedsEnergyCapacity: false,
    canInstall: true,
    reason: null,
  };
}

export function buildDraftPresetRecord(
  draft: MecaConstructorDraft
): import('../../../shared/meca/MecaTypes').MecaPresetRecord | null {
  if (!draft.chassisId) return null;
  return {
    id: draft.id,
    name: draft.name.trim() || 'Diseño MECA',
    chassisId: draft.chassisId,
    slots: draft.slots,
    updatedAt: Date.now(),
  };
}
