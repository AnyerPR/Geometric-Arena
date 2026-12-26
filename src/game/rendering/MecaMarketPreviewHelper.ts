/**
 * Simulador puro, determinista e inmutable para la vista previa visual del Mercado MECA.
 *
 * Garantías:
 * - Nunca muta `PlayerMecaStore`, presets guardados, inventario, Estelas ni persistencia.
 * - Usa exclusivamente `validateMecaPreset`, `resolveMecaCombatProfile` y `compareMecaProfiles`.
 * - Jamás oculta incompatibilidades, sobrecargas energéticas ni fallbacks a Modo Clásico.
 * - No inventa promedios ni sumas engañosas cuando coexisten varias armas; expone desglose real.
 */

import { resolveValidatedLoadoutBonuses } from '../../../shared/config/CosmeticsAndRankingConfig';
import {
  MECA_CHASSIS_CATALOG,
  MECA_COMPONENT_CATALOG,
  getMecaChassis,
  getMecaComponent,
} from '../../../shared/config/MecaCatalogConfig';
import type { MecaPurchaseItemKind } from '../../../shared/meca/MecaPersistence';
import {
  compareMecaProfiles,
  resolveMecaCombatProfile,
} from '../../../shared/meca/MecaStatResolver';
import type {
  MecaChassisDefinition,
  MecaChassisSlotSpec,
  MecaComponentDefinition,
  MecaCosmeticModifiersInput,
  MecaGameMode,
  MecaPresetRecord,
  MecaPresetSlotEntry,
  MecaRarity,
  MecaResolvedCombatProfile,
  MecaResolvedSubsystemEntry,
  MecaResolvedWeaponEntry,
  MecaSlotType,
  MecaStatComparisonSnapshot,
  MecaValidationIssue,
} from '../../../shared/meca/MecaTypes';
import { validateMecaPreset } from '../../../shared/meca/MecaValidator';
import type { EvolutionDefinitionSpec } from '../../../shared/types/SimulationTypes';
import {
  MECA_CHASSIS_VISUAL_STYLES,
  MECA_VISUAL_MODULE_SPECS,
} from './MecaRenderer';

export interface MecaThumbnailDescriptor {
  readonly itemKind: MecaPurchaseItemKind;
  readonly itemId: string;
  readonly name: string;
  readonly rarity: MecaRarity;
  readonly hasDedicatedVisual: boolean;
  readonly visualKey: string;
  readonly accentHex: string;
}

const RARITY_ACCENT_FALLBACK_HEX: Readonly<Record<MecaRarity, string>> = {
  'ESTÁNDAR': '#64748b',
  RARO: '#0ea5e9',
  'ÉPICO': '#a855f7',
  LEGENDARIO: '#f59e0b',
};

/**
 * Función pura que describe la cobertura visual de cada uno de los 4 chasis
 * y los 18 componentes del catálogo usando exclusivamente MecaRenderer.ts.
 */
export function getMecaThumbnailDescriptor(
  itemKind: MecaPurchaseItemKind,
  itemId: string
): MecaThumbnailDescriptor | null {
  if (itemKind === 'chassis') {
    const chassis = getMecaChassis(itemId);
    if (!chassis) return null;
    const style = MECA_CHASSIS_VISUAL_STYLES[chassis.id];
    return {
      itemKind: 'chassis',
      itemId: chassis.id,
      name: chassis.name,
      rarity: chassis.rarity,
      hasDedicatedVisual: Boolean(style),
      visualKey: style?.silhouetteTag ?? chassis.id,
      accentHex: style?.accentHex ?? RARITY_ACCENT_FALLBACK_HEX[chassis.rarity],
    };
  }

  const component = getMecaComponent(itemId);
  if (!component) return null;
  const spec = MECA_VISUAL_MODULE_SPECS[component.visualModuleId];
  return {
    itemKind: 'component',
    itemId: component.id,
    name: component.name,
    rarity: component.rarity,
    hasDedicatedVisual: Boolean(spec),
    visualKey: spec?.silhouetteKind ?? component.visualModuleId,
    accentHex: spec?.primaryHex ?? RARITY_ACCENT_FALLBACK_HEX[component.rarity],
  };
}

/**
 * Verifica de forma pura la cobertura visual de los 22 ítems del catálogo
 * (4 chasis + 18 componentes) para auditoría y pruebas automatizadas.
 */
export function verifyThumbnailCatalogCoverage(): {
  readonly totalItems: number;
  readonly coveredItems: number;
  readonly missingItemIds: readonly string[];
  readonly descriptors: readonly MecaThumbnailDescriptor[];
} {
  const descriptors: MecaThumbnailDescriptor[] = [];
  const missingItemIds: string[] = [];

  for (const chassis of MECA_CHASSIS_CATALOG) {
    const desc = getMecaThumbnailDescriptor('chassis', chassis.id);
    if (!desc || !desc.hasDedicatedVisual) {
      missingItemIds.push(chassis.id);
    } else {
      descriptors.push(desc);
    }
  }

  for (const component of MECA_COMPONENT_CATALOG) {
    const desc = getMecaThumbnailDescriptor('component', component.id);
    if (!desc || !desc.hasDedicatedVisual) {
      missingItemIds.push(component.id);
    } else {
      descriptors.push(desc);
    }
  }

  return {
    totalItems: MECA_CHASSIS_CATALOG.length + MECA_COMPONENT_CATALOG.length,
    coveredItems: descriptors.length,
    missingItemIds,
    descriptors,
  };
}

export function formatMecaSlotLabel(slot: MecaChassisSlotSpec): string {
  const typeLabel = slotTypeLabelEs(slot.slotType);
  const cleanId = slot.slotId
    .replace(/^slot[-_]?/i, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  return cleanId ? `${typeLabel} (${cleanId})` : typeLabel;
}

export interface MecaMarketPlayerStateInput {
  readonly ownedChassisIds: readonly string[];
  readonly ownedComponentIds: readonly string[];
  readonly presets: readonly MecaPresetRecord[];
  readonly equippedPresetId: string | null;
}

export interface MecaMarketSelectionInput {
  readonly kind: MecaPurchaseItemKind;
  readonly id: string;
}

export interface MecaMarketPreviewInput {
  readonly selection: MecaMarketSelectionInput;
  readonly playerState: MecaMarketPlayerStateInput;
  readonly evolution: EvolutionDefinitionSpec;
  readonly skinId?: string | null;
  readonly trailId?: string | null;
  readonly gameMode?: MecaGameMode;
}

export type MecaMarketSimulationStatus =
  | 'VALID_DIRECT'
  | 'VALID_ALREADY_INSTALLED'
  | 'VALID_SHOWCASE_FROM_CLASSIC'
  | 'INVALID_ENERGY_OVERLOAD'
  | 'INVALID_INCOMPATIBLE_CHASSIS'
  | 'INVALID_COMPONENT_LIMIT'
  | 'INVALID_UNKNOWN_ITEM';

export type MecaMetricTone = 'IMPROVEMENT' | 'PENALTY' | 'NEUTRAL' | 'WARNING';

export interface MecaComparisonScalarRow {
  readonly key: string;
  readonly label: string;
  readonly unit: string;
  readonly before: number;
  readonly after: number;
  readonly delta: number;
  readonly higherIsBetter: boolean;
  readonly tone: MecaMetricTone;
  readonly formattedBefore: string;
  readonly formattedAfter: string;
  readonly formattedDelta: string;
}

export interface MecaWeaponMetricsItem {
  readonly source: 'CLASSIC_MOUNT' | 'MECA_WEAPON';
  readonly slotId: string;
  readonly label: string;
  readonly activationDamage: number;
  readonly projectilesPerActivation: number;
  readonly cooldownMs: number;
  readonly shotsPerSecond: number;
  readonly heatPerActivation: number;
  readonly baseDps: number;
}

export interface MecaWeaponComparisonBlock {
  /**
   * `DIRECT` solo cuando ambos perfiles tienen exactamente 1 perfil de disparo homogéneo
   * (1 arma MECA o montajes clásicos con cadencia idéntica y 1 perfil de activación).
   * `BREAKDOWN` cuando existen múltiples armas o cadencias heterogéneas: nunca promedia.
   */
  readonly mode: 'DIRECT' | 'BREAKDOWN';
  readonly reason: string | null;
  readonly beforeWeapons: readonly MecaWeaponMetricsItem[];
  readonly afterWeapons: readonly MecaWeaponMetricsItem[];
  readonly directRows: readonly MecaComparisonScalarRow[];
}

export type MecaSubsystemChangeKind = 'ADDED' | 'REMOVED' | 'KEPT' | 'UPDATED';

export interface MecaSubsystemComparisonEntry {
  readonly slotId: string;
  readonly componentId: string;
  readonly name: string;
  readonly kind: MecaResolvedSubsystemEntry['kind'];
  readonly change: MecaSubsystemChangeKind;
  readonly before: MecaResolvedSubsystemEntry | null;
  readonly after: MecaResolvedSubsystemEntry | null;
}

export interface MecaMarketPreviewSimulation {
  readonly selection: MecaMarketSelectionInput;
  readonly status: MecaMarketSimulationStatus;
  /** Verdadero únicamente si el ítem puede instalarse válidamente sobre el contexto actual o chasis de muestra. */
  readonly isValidProjection: boolean;
  /** Verdadero únicamente si es compatible y cabe en energía sobre el diseño actualmente equipado (si existe). */
  readonly isCompatibleWithEquippedBuild: boolean;
  /** Verdadero cuando se usa un chasis de muestra para mostrar un componente desde Modo Clásico o chasis incompatible. */
  readonly usesShowcaseChassis: boolean;
  readonly showcaseChassis: MecaChassisDefinition | null;
  readonly showcaseDisclosure: string | null;

  /** Verdadero cuando el usuario ya tiene equipado este chasis o componente en su diseño activo. */
  readonly isAlreadyInstalledInEquipped: boolean;
  readonly owned: boolean;

  /** Contexto de ranura y reemplazo temporal */
  readonly equippedPreset: MecaPresetRecord | null;
  readonly activeChassis: MecaChassisDefinition | null;
  readonly targetSlot: MecaChassisSlotSpec | null;
  readonly targetSlotLabel: string | null;
  readonly replacedComponent: MecaComponentDefinition | null;
  readonly droppedComponentsOnChassisSwap: readonly MecaComponentDefinition[];

  /** Consumo y capacidad energética del intento sobre el chasis evaluado */
  readonly projectedEnergyUsed: number;
  readonly projectedEnergyCapacity: number;
  readonly energyOverflowAmount: number;

  /** Mensajes y validaciones explícitas (nunca se ocultan) */
  readonly validationIssues: readonly MecaValidationIssue[];
  readonly statusHeadline: string;
  readonly statusDetail: string;

  /** Perfiles oficiales resueltos con `resolveMecaCombatProfile` */
  readonly baselineProfile: MecaResolvedCombatProfile;
  /**
   * Perfil proyectado válido (null si la configuración provisional es inválida, p. ej. sobrecarga energética
   * o incompatibilidad de chasis: jamás se disfraza un fallback clásico como simulación MECA válida).
   */
  readonly projectedProfile: MecaResolvedCombatProfile | null;
  /**
   * Perfil para renderizar el tanque en el panel central.
   * Si `projectedProfile` existe, coincide con él.
   * Si la configuración es inválida (sobrecarga/incompatibilidad), se entrega una vista aislada de muestra
   * marcada explícitamente con `visualPreviewIsIsolatedSample = true`.
   */
  readonly visualPreviewProfile: MecaResolvedCombatProfile;
  readonly visualPreviewIsIsolatedSample: boolean;
  readonly visualPreviewSampleLabel: string | null;

  /**
   * Cuando se compara desde Modo Clásico usando un chasis de muestra para un componente,
   * exponemos también el perfil del chasis de muestra sin el componente para transparencia total.
   */
  readonly showcaseChassisOnlyProfile: MecaResolvedCombatProfile | null;
  readonly comparisonIncludesShowcaseChassis: boolean;

  /** Comparativa oficial de `compareMecaProfiles` (null si no hay proyección válida) */
  readonly officialComparison: MecaStatComparisonSnapshot | null;
  readonly scalarRows: readonly MecaComparisonScalarRow[];
  readonly weaponComparison: MecaWeaponComparisonBlock | null;
  readonly subsystemComparison: readonly MecaSubsystemComparisonEntry[];
}

const EPSILON = 0.005;

function toCosmeticModifiersInput(
  skinId?: string | null,
  trailId?: string | null
): MecaCosmeticModifiersInput {
  const loadout = resolveValidatedLoadoutBonuses({
    skinId: skinId ?? null,
    trailId: trailId ?? null,
  });
  return {
    bonusMaxHp: loadout.bonusMaxHp,
    damageMultiplier: loadout.damageMultiplier,
    speedMultiplier: loadout.speedMultiplier,
    heatMultiplier: loadout.heatMultiplier,
    fireRateMultiplier: loadout.fireRateMultiplier,
    projectileSpeedMultiplier: loadout.projectileSpeedMultiplier,
    bonusShield: loadout.bonusShield,
  };
}

function formatNumber(value: number, decimals: number): string {
  if (!Number.isFinite(value)) return '0';
  if (decimals === 0) return String(Math.round(value));
  const fixed = value.toFixed(decimals);
  return fixed.replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
}

function buildScalarRow(params: {
  readonly key: string;
  readonly label: string;
  readonly unit: string;
  readonly before: number;
  readonly after: number;
  readonly decimals: number;
  readonly higherIsBetter: boolean;
  readonly forceWarning?: boolean;
}): MecaComparisonScalarRow {
  const delta = params.after - params.before;
  let tone: MecaMetricTone = 'NEUTRAL';
  if (params.forceWarning) {
    tone = 'WARNING';
  } else if (Math.abs(delta) >= EPSILON) {
    const improved = params.higherIsBetter ? delta > 0 : delta < 0;
    tone = improved ? 'IMPROVEMENT' : 'PENALTY';
  }

  const sign = Math.abs(delta) < EPSILON ? '' : delta > 0 ? '+' : '';
  const unitSuffix = params.unit ? ` ${params.unit}` : '';

  return {
    key: params.key,
    label: params.label,
    unit: params.unit,
    before: params.before,
    after: params.after,
    delta,
    higherIsBetter: params.higherIsBetter,
    tone,
    formattedBefore: `${formatNumber(params.before, params.decimals)}${unitSuffix}`,
    formattedAfter: `${formatNumber(params.after, params.decimals)}${unitSuffix}`,
    formattedDelta:
      Math.abs(delta) < EPSILON
        ? 'Sin cambios'
        : `${sign}${formatNumber(delta, params.decimals)}${unitSuffix}`,
  };
}

/**
 * Extrae las métricas reales de armamento directamente desde un `MecaResolvedCombatProfile`
 * sin promediar ni inventar fórmulas cuando hay múltiples armas o montajes distintos.
 */
export function extractWeaponMetricsFromProfile(
  profile: MecaResolvedCombatProfile
): readonly MecaWeaponMetricsItem[] {
  if (profile.weaponMode === 'MECA_OVERRIDE' && profile.mecaWeapons.length > 0) {
    return profile.mecaWeapons.map((w: MecaResolvedWeaponEntry) => {
      const shotsPerSecond = w.finalCooldownMs > 0 ? 1000 / w.finalCooldownMs : 0;
      return {
        source: 'MECA_WEAPON',
        slotId: w.slotId,
        label: w.name,
        activationDamage: w.rawActivationDamage,
        projectilesPerActivation: w.projectilesPerShot,
        cooldownMs: w.finalCooldownMs,
        shotsPerSecond,
        heatPerActivation: w.heatPerFireEvent,
        baseDps: w.weaponBaseDps,
      };
    });
  }

  const cooldowns = profile.classicEffectiveMountCooldownsMs;
  const mountsCount = Math.max(1, cooldowns.length);
  const dmgPerProj = profile.classicEffectiveDamagePerProjectile;
  const heatPerFire = profile.classicHeatPerFireEvent;

  const firstCd = cooldowns[0] ?? 260;
  const allSameCooldown = cooldowns.every((cd) => Math.abs(cd - firstCd) < 0.01);

  if (allSameCooldown) {
    const shotsPerSecond = firstCd > 0 ? 1000 / firstCd : 0;
    const activationDamage = dmgPerProj * mountsCount;
    return [
      {
        source: 'CLASSIC_MOUNT',
        slotId: 'classic-all',
        label:
          mountsCount === 1
            ? 'Cañón clásico (evolución)'
            : `Armamento clásico (${mountsCount} cañones simultáneos)`,
        activationDamage,
        projectilesPerActivation: mountsCount,
        cooldownMs: firstCd,
        shotsPerSecond,
        heatPerActivation: heatPerFire,
        baseDps: profile.evoBaseDps,
      },
    ];
  }

  return cooldowns.map((cd, idx) => {
    const shotsPerSecond = cd > 0 ? 1000 / cd : 0;
    return {
      source: 'CLASSIC_MOUNT',
      slotId: `classic-mount-${idx + 1}`,
      label: `Cañón clásico #${idx + 1}`,
      activationDamage: dmgPerProj,
      projectilesPerActivation: 1,
      cooldownMs: cd,
      shotsPerSecond,
      heatPerActivation: heatPerFire,
      baseDps: dmgPerProj * shotsPerSecond,
    };
  });
}

function buildWeaponComparison(
  before: MecaResolvedCombatProfile,
  after: MecaResolvedCombatProfile
): MecaWeaponComparisonBlock {
  const beforeWeapons = extractWeaponMetricsFromProfile(before);
  const afterWeapons = extractWeaponMetricsFromProfile(after);

  if (beforeWeapons.length === 1 && afterWeapons.length === 1) {
    const bw = beforeWeapons[0];
    const aw = afterWeapons[0];
    return {
      mode: 'DIRECT',
      reason: null,
      beforeWeapons,
      afterWeapons,
      directRows: [
        buildScalarRow({
          key: 'activationDamage',
          label: 'Daño por activación',
          unit: '',
          before: bw.activationDamage,
          after: aw.activationDamage,
          decimals: 1,
          higherIsBetter: true,
        }),
        buildScalarRow({
          key: 'cadence',
          label: 'Cadencia efectiva',
          unit: 'disp/s',
          before: bw.shotsPerSecond,
          after: aw.shotsPerSecond,
          decimals: 2,
          higherIsBetter: true,
        }),
        buildScalarRow({
          key: 'heatPerActivation',
          label: 'Calor por activación',
          unit: '',
          before: bw.heatPerActivation,
          after: aw.heatPerActivation,
          decimals: 2,
          higherIsBetter: false,
        }),
      ],
    };
  }

  return {
    mode: 'BREAKDOWN',
    reason:
      'Desglose individual por arma: múltiples armas o cadencias distintas no se promedian para evitar cifras engañosas.',
    beforeWeapons,
    afterWeapons,
    directRows: [],
  };
}

function buildSubsystemComparison(
  before: MecaResolvedCombatProfile,
  after: MecaResolvedCombatProfile
): readonly MecaSubsystemComparisonEntry[] {
  const beforeByKey = new Map<string, MecaResolvedSubsystemEntry>();
  const afterByKey = new Map<string, MecaResolvedSubsystemEntry>();

  for (const sub of before.activeSubsystems) {
    beforeByKey.set(`${sub.slotId}::${sub.componentId}`, sub);
  }
  for (const sub of after.activeSubsystems) {
    afterByKey.set(`${sub.slotId}::${sub.componentId}`, sub);
  }

  const allKeys = new Set<string>([...beforeByKey.keys(), ...afterByKey.keys()]);
  const rows: MecaSubsystemComparisonEntry[] = [];

  for (const key of allKeys) {
    const b = beforeByKey.get(key) ?? null;
    const a = afterByKey.get(key) ?? null;
    if (!b && a) {
      rows.push({
        slotId: a.slotId,
        componentId: a.componentId,
        name: a.name,
        kind: a.kind,
        change: 'ADDED',
        before: null,
        after: a,
      });
    } else if (b && !a) {
      rows.push({
        slotId: b.slotId,
        componentId: b.componentId,
        name: b.name,
        kind: b.kind,
        change: 'REMOVED',
        before: b,
        after: null,
      });
    } else if (b && a) {
      const changed =
        Math.abs(b.baseDamagePerHit - a.baseDamagePerHit) >= EPSILON ||
        Math.abs(b.cooldownMs - a.cooldownMs) >= 1 ||
        Math.abs(b.rangePx - a.rangePx) >= 1;
      rows.push({
        slotId: a.slotId,
        componentId: a.componentId,
        name: a.name,
        kind: a.kind,
        change: changed ? 'UPDATED' : 'KEPT',
        before: b,
        after: a,
      });
    }
  }

  return rows;
}

function buildScalarComparisonRows(
  official: MecaStatComparisonSnapshot
): readonly MecaComparisonScalarRow[] {
  return [
    buildScalarRow({
      key: 'theoreticalBaseDps',
      label: 'DPS teórico base',
      unit: 'DPS',
      before: official.theoreticalBaseDps.before,
      after: official.theoreticalBaseDps.after,
      decimals: 1,
      higherIsBetter: true,
    }),
    buildScalarRow({
      key: 'coolingPerSecond',
      label: 'Enfriamiento',
      unit: '/s',
      before: official.coolingPerSecond.before,
      after: official.coolingPerSecond.after,
      decimals: 2,
      higherIsBetter: true,
    }),
    buildScalarRow({
      key: 'maxHealth',
      label: 'Vida máxima (HP)',
      unit: 'HP',
      before: official.maxHealth.before,
      after: official.maxHealth.after,
      decimals: 0,
      higherIsBetter: true,
    }),
    buildScalarRow({
      key: 'armorPct',
      label: 'Blindaje',
      unit: '%',
      before: official.armorPct.before * 100,
      after: official.armorPct.after * 100,
      decimals: 1,
      higherIsBetter: true,
    }),
    buildScalarRow({
      key: 'baseShield',
      label: 'Escudo',
      unit: '',
      before: official.baseShield.before,
      after: official.baseShield.after,
      decimals: 0,
      higherIsBetter: true,
    }),
    buildScalarRow({
      key: 'maxSpeed',
      label: 'Velocidad',
      unit: 'px/s',
      before: official.maxSpeed.before,
      after: official.maxSpeed.after,
      decimals: 0,
      higherIsBetter: true,
    }),
    buildScalarRow({
      key: 'acceleration',
      label: 'Aceleración',
      unit: 'px/s²',
      before: official.acceleration.before,
      after: official.acceleration.after,
      decimals: 0,
      higherIsBetter: true,
    }),
    buildScalarRow({
      key: 'energyUsed',
      label: 'Energía utilizada',
      unit: 'EN',
      before: official.energyUsed.before,
      after: official.energyUsed.after,
      decimals: 0,
      higherIsBetter: false,
    }),
    buildScalarRow({
      key: 'energyCapacity',
      label: 'Capacidad energética',
      unit: 'EN',
      before: official.energyCapacity.before,
      after: official.energyCapacity.after,
      decimals: 0,
      higherIsBetter: true,
    }),
  ];
}

function slotAcceptsComponent(
  slot: MecaChassisSlotSpec,
  component: MecaComponentDefinition
): boolean {
  return (
    slot.slotType === component.slotType ||
    (slot.slotType === 'UNIVERSAL' && component.allowedInUniversalSlot)
  );
}

function pickTargetSlotForComponent(
  chassis: MecaChassisDefinition,
  currentSlots: readonly MecaPresetSlotEntry[],
  component: MecaComponentDefinition
): {
  readonly slot: MecaChassisSlotSpec | null;
  readonly replacedComponent: MecaComponentDefinition | null;
  readonly alreadyInstalledInSlot: boolean;
} {
  const bySlotId = new Map<string, string>();
  for (const entry of currentSlots) {
    bySlotId.set(entry.slotId, entry.componentId);
  }

  const existingOccurrences = currentSlots.filter((s) => s.componentId === component.id);
  if (existingOccurrences.length >= component.maxPerChassis) {
    const existingSlot =
      chassis.slots.find((s) => s.slotId === existingOccurrences[0].slotId) ?? null;
    if (existingSlot) {
      return {
        slot: existingSlot,
        replacedComponent: component,
        alreadyInstalledInSlot: true,
      };
    }
  }

  const exactSlots = chassis.slots.filter((s) => s.slotType === component.slotType);
  const universalSlots = component.allowedInUniversalSlot
    ? chassis.slots.filter((s) => s.slotType === 'UNIVERSAL')
    : [];

  const emptyExact = exactSlots.find((s) => !bySlotId.has(s.slotId));
  if (emptyExact) {
    return { slot: emptyExact, replacedComponent: null, alreadyInstalledInSlot: false };
  }

  const emptyUniversal = universalSlots.find((s) => !bySlotId.has(s.slotId));
  if (emptyUniversal) {
    return { slot: emptyUniversal, replacedComponent: null, alreadyInstalledInSlot: false };
  }

  const occupiedExactOther = exactSlots.find(
    (s) => bySlotId.get(s.slotId) !== component.id
  );
  if (occupiedExactOther) {
    const prevId = bySlotId.get(occupiedExactOther.slotId);
    return {
      slot: occupiedExactOther,
      replacedComponent: prevId ? getMecaComponent(prevId) ?? null : null,
      alreadyInstalledInSlot: false,
    };
  }

  const occupiedUniversalOther = universalSlots.find(
    (s) => bySlotId.get(s.slotId) !== component.id
  );
  if (occupiedUniversalOther) {
    const prevId = bySlotId.get(occupiedUniversalOther.slotId);
    return {
      slot: occupiedUniversalOther,
      replacedComponent: prevId ? getMecaComponent(prevId) ?? null : null,
      alreadyInstalledInSlot: false,
    };
  }

  if (existingOccurrences.length > 0) {
    const existingSlot =
      chassis.slots.find((s) => s.slotId === existingOccurrences[0].slotId) ?? null;
    if (existingSlot) {
      return {
        slot: existingSlot,
        replacedComponent: component,
        alreadyInstalledInSlot: true,
      };
    }
  }

  return { slot: null, replacedComponent: null, alreadyInstalledInSlot: false };
}

function pickCompatibleShowcaseChassis(
  component: MecaComponentDefinition,
  ownedChassisIds: readonly string[],
  excludeChassisId?: string | null
): MecaChassisDefinition | null {
  const candidates = MECA_CHASSIS_CATALOG.filter(
    (c) =>
      c.id !== excludeChassisId &&
      c.energyCapacity >= component.energyCost &&
      c.slots.some((slot) => slotAcceptsComponent(slot, component))
  );
  if (candidates.length === 0) return null;

  const ownedCandidate = candidates.find((c) => ownedChassisIds.includes(c.id));
  return ownedCandidate ?? candidates[0];
}

function buildIsolatedSampleProfile(params: {
  readonly chassis: MecaChassisDefinition;
  readonly component: MecaComponentDefinition | null;
  readonly evolution: EvolutionDefinitionSpec;
  readonly gameMode: MecaGameMode;
  readonly cosmetics: MecaCosmeticModifiersInput;
}): MecaResolvedCombatProfile {
  const slots: MecaPresetSlotEntry[] = [];
  if (params.component) {
    const slot =
      params.chassis.slots.find((s) => s.slotType === params.component!.slotType) ??
      (params.component.allowedInUniversalSlot
        ? params.chassis.slots.find((s) => s.slotType === 'UNIVERSAL')
        : undefined);
    if (slot) {
      slots.push({ slotId: slot.slotId, componentId: params.component.id });
    }
  }

  return resolveMecaCombatProfile({
    evolution: params.evolution,
    preset: {
      id: 'meca_mkt_sample',
      name: params.chassis.name.slice(0, 24),
      chassisId: params.chassis.id,
      slots,
      updatedAt: 0,
    },
    gameMode: params.gameMode,
    cosmetics: params.cosmetics,
    ownership: { enforceOwnership: false },
  });
}

function slotTypeLabelEs(slotType: MecaSlotType): string {
  switch (slotType) {
    case 'WEAPON':
      return 'Cañón';
    case 'THRUSTER':
      return 'Propulsor';
    case 'ELECTRIC':
      return 'Eléctrico';
    case 'MISSILE':
      return 'Lanzamisiles';
    case 'TURRET':
      return 'Torreta';
    case 'DEFENSE':
      return 'Defensa';
    case 'SPECIAL':
      return 'Especial';
    case 'UNIVERSAL':
      return 'Universal';
  }
}

/**
 * Simula de forma 100 % pura e inmutable la vista previa del Mercado MECA.
 */
export function simulateMecaMarketPreview(
  input: MecaMarketPreviewInput
): MecaMarketPreviewSimulation {
  const gameMode: MecaGameMode = input.gameMode ?? 'SURVIVAL_OFFLINE';
  const cosmetics = toCosmeticModifiersInput(input.skinId, input.trailId);

  const equippedPreset = input.playerState.equippedPresetId
    ? input.playerState.presets.find(
        (p) => p.id === input.playerState.equippedPresetId
      ) ?? null
    : null;

  const equippedChassis = equippedPreset
    ? getMecaChassis(equippedPreset.chassisId) ?? null
    : null;

  // Perfil real actual del jugador (con enforceOwnership: true, idéntico a partida)
  const baselineProfile = resolveMecaCombatProfile({
    evolution: input.evolution,
    preset: equippedPreset,
    gameMode,
    cosmetics,
    ownership: {
      ownedChassisIds: input.playerState.ownedChassisIds,
      ownedComponentIds: input.playerState.ownedComponentIds,
      enforceOwnership: true,
    },
  });

  // =========================================================================
  // RAMA 1: SELECCIÓN DE CHASIS
  // =========================================================================
  if (input.selection.kind === 'chassis') {
    const selectedChassis = getMecaChassis(input.selection.id);
    if (!selectedChassis) {
      return {
        selection: input.selection,
        status: 'INVALID_UNKNOWN_ITEM',
        isValidProjection: false,
        isCompatibleWithEquippedBuild: false,
        usesShowcaseChassis: false,
        showcaseChassis: null,
        showcaseDisclosure: null,
        isAlreadyInstalledInEquipped: false,
        owned: false,
        equippedPreset,
        activeChassis: equippedChassis,
        targetSlot: null,
        targetSlotLabel: null,
        replacedComponent: null,
        droppedComponentsOnChassisSwap: [],
        projectedEnergyUsed: baselineProfile.energyUsed,
        projectedEnergyCapacity: baselineProfile.energyCapacity,
        energyOverflowAmount: 0,
        validationIssues: [
          {
            code: 'UNKNOWN_CHASSIS',
            message: `Chasis desconocido: ${input.selection.id}`,
          },
        ],
        statusHeadline: 'Elemento no encontrado',
        statusDetail: 'El chasis seleccionado no figura en el catálogo oficial.',
        baselineProfile,
        projectedProfile: null,
        visualPreviewProfile: baselineProfile,
        visualPreviewIsIsolatedSample: false,
        visualPreviewSampleLabel: null,
        showcaseChassisOnlyProfile: null,
        comparisonIncludesShowcaseChassis: false,
        officialComparison: null,
        scalarRows: [],
        weaponComparison: null,
        subsystemComparison: [],
      };
    }

    const owned = input.playerState.ownedChassisIds.includes(selectedChassis.id);
    const isAlreadyInstalled =
      equippedPreset !== null && equippedPreset.chassisId === selectedChassis.id;

    const migratedSlots: MecaPresetSlotEntry[] = [];
    const droppedComponents: MecaComponentDefinition[] = [];

    if (isAlreadyInstalled && equippedPreset) {
      for (const s of equippedPreset.slots) {
        migratedSlots.push({ ...s });
      }
    } else if (equippedPreset) {
      let runningEnergy = 0;
      const countByComp = new Map<string, number>();
      const usedSlotIds = new Set<string>();

      for (const entry of equippedPreset.slots) {
        const comp = getMecaComponent(entry.componentId);
        if (!comp) continue;

        const targetSlot =
          selectedChassis.slots.find(
            (s) => !usedSlotIds.has(s.slotId) && s.slotType === comp.slotType
          ) ??
          (comp.allowedInUniversalSlot
            ? selectedChassis.slots.find(
                (s) => !usedSlotIds.has(s.slotId) && s.slotType === 'UNIVERSAL'
              )
            : undefined);

        const currentCount = countByComp.get(comp.id) ?? 0;
        const fitsLimit = currentCount + 1 <= comp.maxPerChassis;
        const fitsEnergy =
          runningEnergy + comp.energyCost <= selectedChassis.energyCapacity;

        if (targetSlot && fitsLimit && fitsEnergy) {
          usedSlotIds.add(targetSlot.slotId);
          countByComp.set(comp.id, currentCount + 1);
          runningEnergy += comp.energyCost;
          migratedSlots.push({ slotId: targetSlot.slotId, componentId: comp.id });
        } else {
          droppedComponents.push(comp);
        }
      }
    }

    const tempPreset: MecaPresetRecord = {
      id: 'meca_mkt_chassis',
      name: selectedChassis.name.slice(0, 24),
      chassisId: selectedChassis.id,
      slots: migratedSlots,
      updatedAt: 0,
    };

    const validation = validateMecaPreset(tempPreset, { enforceOwnership: false });
    const projectedProfile = resolveMecaCombatProfile({
      evolution: input.evolution,
      preset: tempPreset,
      gameMode,
      cosmetics,
      ownership: { enforceOwnership: false },
    });

    const isGenuineMecaResult =
      validation.valid &&
      projectedProfile.mecaActive &&
      projectedProfile.renderMode === 'MECA_MODULAR' &&
      projectedProfile.validationIssues.length === 0;

    if (!isGenuineMecaResult) {
      const sampleProfile = buildIsolatedSampleProfile({
        chassis: selectedChassis,
        component: null,
        evolution: input.evolution,
        gameMode,
        cosmetics,
      });
      return {
        selection: input.selection,
        status: 'INVALID_ENERGY_OVERLOAD',
        isValidProjection: false,
        isCompatibleWithEquippedBuild: false,
        usesShowcaseChassis: false,
        showcaseChassis: null,
        showcaseDisclosure: null,
        isAlreadyInstalledInEquipped: isAlreadyInstalled,
        owned,
        equippedPreset,
        activeChassis: selectedChassis,
        targetSlot: null,
        targetSlotLabel: null,
        replacedComponent: null,
        droppedComponentsOnChassisSwap: droppedComponents,
        projectedEnergyUsed: validation.energyUsed,
        projectedEnergyCapacity: selectedChassis.energyCapacity,
        energyOverflowAmount: Math.max(
          0,
          validation.energyUsed - selectedChassis.energyCapacity
        ),
        validationIssues: validation.issues,
        statusHeadline: 'Configuración provisional inválida',
        statusDetail:
          validation.issues[0]?.message ??
          'El resolutor rechazó la configuración provisional del chasis.',
        baselineProfile,
        projectedProfile: null,
        visualPreviewProfile: sampleProfile,
        visualPreviewIsIsolatedSample: true,
        visualPreviewSampleLabel: `Vista aislada del chasis ${selectedChassis.name} (sin módulos)`,
        showcaseChassisOnlyProfile: null,
        comparisonIncludesShowcaseChassis: false,
        officialComparison: null,
        scalarRows: [],
        weaponComparison: null,
        subsystemComparison: [],
      };
    }

    const officialComparison = compareMecaProfiles(baselineProfile, projectedProfile);
    const scalarRows = buildScalarComparisonRows(officialComparison);
    const weaponComparison = buildWeaponComparison(baselineProfile, projectedProfile);
    const subsystemComparison = buildSubsystemComparison(
      baselineProfile,
      projectedProfile
    );

    const status: MecaMarketSimulationStatus = isAlreadyInstalled
      ? 'VALID_ALREADY_INSTALLED'
      : 'VALID_DIRECT';

    const statusHeadline = isAlreadyInstalled
      ? 'Chasis actualmente equipado'
      : equippedPreset
      ? `Cambio provisional a ${selectedChassis.name}`
      : `Simulación desde Modo Clásico con ${selectedChassis.name}`;

    const statusDetail = isAlreadyInstalled
      ? 'Tu diseño equipado ya utiliza este chasis.'
      : droppedComponents.length > 0
      ? `Al cambiar a este chasis, ${droppedComponents.length} módulo(s) actual(es) quedarían fuera por tipo de ranura o límite energético: ${droppedComponents
          .map((c) => c.name)
          .join(', ')}.`
      : equippedPreset
      ? `Todos tus módulos actuales (${migratedSlots.length}) caben en este chasis.`
      : 'Comparación directa entre tu evolución en Modo Clásico y este chasis base.';

    return {
      selection: input.selection,
      status,
      isValidProjection: true,
      isCompatibleWithEquippedBuild: true,
      usesShowcaseChassis: false,
      showcaseChassis: null,
      showcaseDisclosure: null,
      isAlreadyInstalledInEquipped: isAlreadyInstalled,
      owned,
      equippedPreset,
      activeChassis: selectedChassis,
      targetSlot: null,
      targetSlotLabel: null,
      replacedComponent: null,
      droppedComponentsOnChassisSwap: droppedComponents,
      projectedEnergyUsed: projectedProfile.energyUsed,
      projectedEnergyCapacity: projectedProfile.energyCapacity,
      energyOverflowAmount: 0,
      validationIssues: [],
      statusHeadline,
      statusDetail,
      baselineProfile,
      projectedProfile,
      visualPreviewProfile: projectedProfile,
      visualPreviewIsIsolatedSample: false,
      visualPreviewSampleLabel: null,
      showcaseChassisOnlyProfile: null,
      comparisonIncludesShowcaseChassis: false,
      officialComparison,
      scalarRows,
      weaponComparison,
      subsystemComparison,
    };
  }

  // =========================================================================
  // RAMA 2: SELECCIÓN DE COMPONENTE
  // =========================================================================
  const selectedComponent = getMecaComponent(input.selection.id);
  if (!selectedComponent) {
    return {
      selection: input.selection,
      status: 'INVALID_UNKNOWN_ITEM',
      isValidProjection: false,
      isCompatibleWithEquippedBuild: false,
      usesShowcaseChassis: false,
      showcaseChassis: null,
      showcaseDisclosure: null,
      isAlreadyInstalledInEquipped: false,
      owned: false,
      equippedPreset,
      activeChassis: equippedChassis,
      targetSlot: null,
      targetSlotLabel: null,
      replacedComponent: null,
      droppedComponentsOnChassisSwap: [],
      projectedEnergyUsed: baselineProfile.energyUsed,
      projectedEnergyCapacity: baselineProfile.energyCapacity,
      energyOverflowAmount: 0,
      validationIssues: [
        {
          code: 'UNKNOWN_COMPONENT',
          message: `Componente desconocido: ${input.selection.id}`,
        },
      ],
      statusHeadline: 'Componente no encontrado',
      statusDetail: 'El componente seleccionado no figura en el catálogo oficial.',
      baselineProfile,
      projectedProfile: null,
      visualPreviewProfile: baselineProfile,
      visualPreviewIsIsolatedSample: false,
      visualPreviewSampleLabel: null,
      showcaseChassisOnlyProfile: null,
      comparisonIncludesShowcaseChassis: false,
      officialComparison: null,
      scalarRows: [],
      weaponComparison: null,
      subsystemComparison: [],
    };
  }

  const owned = input.playerState.ownedComponentIds.includes(selectedComponent.id);
  const isAlreadyInstalledInEquipped = Boolean(
    equippedPreset?.slots.some((s) => s.componentId === selectedComponent.id)
  );

  // -------------------------------------------------------------------------
  // CASO 2A: Jugador en Modo Clásico (sin diseño MECA equipado)
  // -------------------------------------------------------------------------
  if (!equippedPreset || !equippedChassis) {
    const showcaseChassis = pickCompatibleShowcaseChassis(
      selectedComponent,
      input.playerState.ownedChassisIds
    );
    if (!showcaseChassis) {
      return {
        selection: input.selection,
        status: 'INVALID_INCOMPATIBLE_CHASSIS',
        isValidProjection: false,
        isCompatibleWithEquippedBuild: false,
        usesShowcaseChassis: false,
        showcaseChassis: null,
        showcaseDisclosure: null,
        isAlreadyInstalledInEquipped: false,
        owned,
        equippedPreset: null,
        activeChassis: null,
        targetSlot: null,
        targetSlotLabel: null,
        replacedComponent: null,
        droppedComponentsOnChassisSwap: [],
        projectedEnergyUsed: selectedComponent.energyCost,
        projectedEnergyCapacity: 0,
        energyOverflowAmount: selectedComponent.energyCost,
        validationIssues: [
          {
            code: 'INCOMPATIBLE_SLOT_TYPE',
            message: 'Ningún chasis del catálogo puede montar este componente.',
          },
        ],
        statusHeadline: 'Sin chasis compatible disponible',
        statusDetail: 'No se encontró un chasis capaz de alojar este componente.',
        baselineProfile,
        projectedProfile: null,
        visualPreviewProfile: baselineProfile,
        visualPreviewIsIsolatedSample: false,
        visualPreviewSampleLabel: null,
        showcaseChassisOnlyProfile: null,
        comparisonIncludesShowcaseChassis: false,
        officialComparison: null,
        scalarRows: [],
        weaponComparison: null,
        subsystemComparison: [],
      };
    }

    const pick = pickTargetSlotForComponent(showcaseChassis, [], selectedComponent);
    const targetSlot = pick.slot;
    const targetSlotLabel = targetSlot ? formatMecaSlotLabel(targetSlot) : null;

    const showcaseSlots: MecaPresetSlotEntry[] = targetSlot
      ? [{ slotId: targetSlot.slotId, componentId: selectedComponent.id }]
      : [];

    const tempPreset: MecaPresetRecord = {
      id: 'meca_mkt_showcase',
      name: showcaseChassis.name.slice(0, 24),
      chassisId: showcaseChassis.id,
      slots: showcaseSlots,
      updatedAt: 0,
    };

    const validation = validateMecaPreset(tempPreset, { enforceOwnership: false });
    const projectedProfile = resolveMecaCombatProfile({
      evolution: input.evolution,
      preset: tempPreset,
      gameMode,
      cosmetics,
      ownership: { enforceOwnership: false },
    });

    const showcaseChassisOnlyProfile = buildIsolatedSampleProfile({
      chassis: showcaseChassis,
      component: null,
      evolution: input.evolution,
      gameMode,
      cosmetics,
    });

    const isGenuineMecaResult =
      validation.valid &&
      projectedProfile.mecaActive &&
      projectedProfile.renderMode === 'MECA_MODULAR' &&
      projectedProfile.validationIssues.length === 0;

    const officialComparison = isGenuineMecaResult
      ? compareMecaProfiles(baselineProfile, projectedProfile)
      : null;

    const ownsShowcase = input.playerState.ownedChassisIds.includes(showcaseChassis.id);
    const showcaseDisclosure = ownsShowcase
      ? `Estás en Modo Clásico. Vista previa montada sobre tu chasis compatible "${showcaseChassis.name}" (muestra temporal). Los cambios comparados desde Modo Clásico incluyen tanto el chasis como el componente.`
      : `Estás en Modo Clásico y sin chasis equipado. Vista previa de muestra sobre "${showcaseChassis.name}" (chasis no adquirido). Los cambios comparados desde Modo Clásico incluyen tanto el chasis de muestra como el componente.`;

    return {
      selection: input.selection,
      status: isGenuineMecaResult
        ? 'VALID_SHOWCASE_FROM_CLASSIC'
        : 'INVALID_ENERGY_OVERLOAD',
      isValidProjection: isGenuineMecaResult,
      isCompatibleWithEquippedBuild: false,
      usesShowcaseChassis: true,
      showcaseChassis,
      showcaseDisclosure,
      isAlreadyInstalledInEquipped: false,
      owned,
      equippedPreset: null,
      activeChassis: showcaseChassis,
      targetSlot,
      targetSlotLabel,
      replacedComponent: null,
      droppedComponentsOnChassisSwap: [],
      projectedEnergyUsed: validation.energyUsed,
      projectedEnergyCapacity: showcaseChassis.energyCapacity,
      energyOverflowAmount: Math.max(
        0,
        validation.energyUsed - showcaseChassis.energyCapacity
      ),
      validationIssues: validation.issues,
      statusHeadline: `Vista de muestra sobre ${showcaseChassis.name}`,
      statusDetail: showcaseDisclosure,
      baselineProfile,
      projectedProfile: isGenuineMecaResult ? projectedProfile : null,
      visualPreviewProfile: isGenuineMecaResult
        ? projectedProfile
        : showcaseChassisOnlyProfile,
      visualPreviewIsIsolatedSample: true,
      visualPreviewSampleLabel: `Chasis de muestra: ${showcaseChassis.name}${
        ownsShowcase ? ' (en inventario)' : ' (no adquirido)'
      }`,
      showcaseChassisOnlyProfile,
      comparisonIncludesShowcaseChassis: true,
      officialComparison,
      scalarRows: officialComparison ? buildScalarComparisonRows(officialComparison) : [],
      weaponComparison: isGenuineMecaResult
        ? buildWeaponComparison(baselineProfile, projectedProfile)
        : null,
      subsystemComparison: isGenuineMecaResult
        ? buildSubsystemComparison(baselineProfile, projectedProfile)
        : [],
    };
  }

  // -------------------------------------------------------------------------
  // CASO 2B: Jugador con diseño MECA equipado
  // -------------------------------------------------------------------------
  const pick = pickTargetSlotForComponent(
    equippedChassis,
    equippedPreset.slots,
    selectedComponent
  );

  // Subcaso 2B.1: Chasis equipado INCOMPATIBLE (ninguna ranura acepta este componente)
  if (!pick.slot) {
    const showcaseChassis = pickCompatibleShowcaseChassis(
      selectedComponent,
      input.playerState.ownedChassisIds,
      equippedChassis.id
    );
    const isolatedVisual = showcaseChassis
      ? buildIsolatedSampleProfile({
          chassis: showcaseChassis,
          component: selectedComponent,
          evolution: input.evolution,
          gameMode,
          cosmetics,
        })
      : baselineProfile;

    const issue: MecaValidationIssue = {
      code: 'INCOMPATIBLE_SLOT_TYPE',
      message: `${equippedChassis.name} no dispone de ranura compatible para ${slotTypeLabelEs(
        selectedComponent.slotType
      )}${selectedComponent.allowedInUniversalSlot ? ' ni ranura Universal' : ''}.`,
    };

    const sampleLabel = showcaseChassis
      ? `Incompatible con ${equippedChassis.name} — Vista visual de muestra sobre ${showcaseChassis.name}`
      : `Incompatible con ${equippedChassis.name}`;

    return {
      selection: input.selection,
      status: 'INVALID_INCOMPATIBLE_CHASSIS',
      isValidProjection: false,
      isCompatibleWithEquippedBuild: false,
      usesShowcaseChassis: Boolean(showcaseChassis),
      showcaseChassis,
      showcaseDisclosure: showcaseChassis
        ? `Tu chasis equipado (${equippedChassis.name}) no admite este componente. Se muestra una vista visual aislada sobre "${showcaseChassis.name}" únicamente como referencia gráfica; no representa una instalación válida sobre tu tanque actual.`
        : `Tu chasis equipado (${equippedChassis.name}) no admite este componente.`,
      isAlreadyInstalledInEquipped: false,
      owned,
      equippedPreset,
      activeChassis: equippedChassis,
      targetSlot: null,
      targetSlotLabel: null,
      replacedComponent: null,
      droppedComponentsOnChassisSwap: [],
      projectedEnergyUsed: baselineProfile.energyUsed,
      projectedEnergyCapacity: equippedChassis.energyCapacity,
      energyOverflowAmount: 0,
      validationIssues: [issue],
      statusHeadline: `Incompatible con ${equippedChassis.name}`,
      statusDetail: issue.message,
      baselineProfile,
      projectedProfile: null,
      visualPreviewProfile: isolatedVisual,
      visualPreviewIsIsolatedSample: Boolean(showcaseChassis),
      visualPreviewSampleLabel: sampleLabel,
      showcaseChassisOnlyProfile: null,
      comparisonIncludesShowcaseChassis: false,
      officialComparison: null,
      scalarRows: [],
      weaponComparison: null,
      subsystemComparison: [],
    };
  }

  // Subcaso 2B.2: Ranura compatible encontrada -> construir borrador temporal inmutable
  const slotDisplay = formatMecaSlotLabel(pick.slot);
  const nextSlots: MecaPresetSlotEntry[] = [
    ...equippedPreset.slots
      .filter((s) => s.slotId !== pick.slot!.slotId)
      .map((s) => ({ ...s })),
    { slotId: pick.slot.slotId, componentId: selectedComponent.id },
  ];

  const tempPreset: MecaPresetRecord = {
    id: 'meca_mkt_comp',
    name: equippedPreset.name.slice(0, 24) || 'Vista MECA',
    chassisId: equippedChassis.id,
    slots: nextSlots,
    updatedAt: 0,
  };

  const validation = validateMecaPreset(tempPreset, { enforceOwnership: false });
  const energyOverflow = Math.max(
    0,
    validation.energyUsed - equippedChassis.energyCapacity
  );

  // Si la validación falla (sobrecarga energética o límite por chasis),
  // NO ocultamos el error ni usamos el fallback clásico como perfil proyectado.
  if (!validation.valid) {
    const hasEnergyIssue = validation.issues.some(
      (i) => i.code === 'ENERGY_CAPACITY_EXCEEDED'
    );
    const hasLimitIssue = validation.issues.some(
      (i) => i.code === 'COMPONENT_LIMIT_EXCEEDED'
    );

    const isolatedSample = buildIsolatedSampleProfile({
      chassis: equippedChassis,
      component: selectedComponent,
      evolution: input.evolution,
      gameMode,
      cosmetics,
    });

    const status: MecaMarketSimulationStatus = hasEnergyIssue
      ? 'INVALID_ENERGY_OVERLOAD'
      : hasLimitIssue
      ? 'INVALID_COMPONENT_LIMIT'
      : 'INVALID_INCOMPATIBLE_CHASSIS';

    const statusHeadline = hasEnergyIssue
      ? `Configuración inválida: sobrecarga energética (${validation.energyUsed}/${equippedChassis.energyCapacity} EN)`
      : hasLimitIssue
      ? `Límite de copias superado (máx. ${selectedComponent.maxPerChassis})`
      : 'Configuración provisional inválida';

    const statusDetail = hasEnergyIssue
      ? `Instalar ${selectedComponent.name} (${selectedComponent.energyCost} EN) en ${slotDisplay}${
          pick.replacedComponent
            ? ` reemplazando a ${pick.replacedComponent.name} (${pick.replacedComponent.energyCost} EN)`
            : ''
        } supera la capacidad energética de ${equippedChassis.name} en +${energyOverflow} EN. Debes liberar energía en el Constructor para poder equiparlo.`
      : validation.issues[0]?.message ??
        'La combinación no cumple las reglas de validación MECA.';

    return {
      selection: input.selection,
      status,
      isValidProjection: false,
      isCompatibleWithEquippedBuild: false,
      usesShowcaseChassis: false,
      showcaseChassis: null,
      showcaseDisclosure:
        'Vista visual aislada del componente sobre tu chasis (sin el resto de módulos) únicamente como referencia gráfica. La configuración real excede los límites válidos.',
      isAlreadyInstalledInEquipped,
      owned,
      equippedPreset,
      activeChassis: equippedChassis,
      targetSlot: pick.slot,
      targetSlotLabel: slotDisplay,
      replacedComponent: pick.replacedComponent,
      droppedComponentsOnChassisSwap: [],
      projectedEnergyUsed: validation.energyUsed,
      projectedEnergyCapacity: equippedChassis.energyCapacity,
      energyOverflowAmount: energyOverflow,
      validationIssues: validation.issues,
      statusHeadline,
      statusDetail,
      baselineProfile,
      projectedProfile: null,
      visualPreviewProfile: isolatedSample,
      visualPreviewIsIsolatedSample: true,
      visualPreviewSampleLabel: `Vista visual aislada de muestra (tu diseño actual excede la energía: ${validation.energyUsed}/${equippedChassis.energyCapacity} EN)`,
      showcaseChassisOnlyProfile: null,
      comparisonIncludesShowcaseChassis: false,
      officialComparison: null,
      scalarRows: [],
      weaponComparison: null,
      subsystemComparison: [],
    };
  }

  // Validación aprobada -> resolver perfil oficial
  const projectedProfile = resolveMecaCombatProfile({
    evolution: input.evolution,
    preset: tempPreset,
    gameMode,
    cosmetics,
    ownership: { enforceOwnership: false },
  });

  // Protección explícita contra cualquier fallback inesperado a Modo Clásico
  if (
    !projectedProfile.mecaActive ||
    projectedProfile.renderMode !== 'MECA_MODULAR' ||
    projectedProfile.validationIssues.length > 0
  ) {
    const isolatedSample = buildIsolatedSampleProfile({
      chassis: equippedChassis,
      component: selectedComponent,
      evolution: input.evolution,
      gameMode,
      cosmetics,
    });
    return {
      selection: input.selection,
      status: 'INVALID_INCOMPATIBLE_CHASSIS',
      isValidProjection: false,
      isCompatibleWithEquippedBuild: false,
      usesShowcaseChassis: false,
      showcaseChassis: null,
      showcaseDisclosure:
        'El resolutor devolvió un fallback clásico por validación fallida; no se muestra como resultado MECA válido.',
      isAlreadyInstalledInEquipped,
      owned,
      equippedPreset,
      activeChassis: equippedChassis,
      targetSlot: pick.slot,
      targetSlotLabel: slotDisplay,
      replacedComponent: pick.replacedComponent,
      droppedComponentsOnChassisSwap: [],
      projectedEnergyUsed: validation.energyUsed,
      projectedEnergyCapacity: equippedChassis.energyCapacity,
      energyOverflowAmount: energyOverflow,
      validationIssues: projectedProfile.validationIssues,
      statusHeadline: 'Error de validación en simulación MECA',
      statusDetail:
        projectedProfile.validationIssues[0]?.message ??
        'El perfil proyectado cayó a Modo Clásico y fue rechazado.',
      baselineProfile,
      projectedProfile: null,
      visualPreviewProfile: isolatedSample,
      visualPreviewIsIsolatedSample: true,
      visualPreviewSampleLabel: 'Vista visual aislada de muestra (simulación rechazada)',
      showcaseChassisOnlyProfile: null,
      comparisonIncludesShowcaseChassis: false,
      officialComparison: null,
      scalarRows: [],
      weaponComparison: null,
      subsystemComparison: [],
    };
  }

  const officialComparison = compareMecaProfiles(baselineProfile, projectedProfile);
  const scalarRows = buildScalarComparisonRows(officialComparison);
  const weaponComparison = buildWeaponComparison(baselineProfile, projectedProfile);
  const subsystemComparison = buildSubsystemComparison(
    baselineProfile,
    projectedProfile
  );

  const isSameAsEquipped = pick.alreadyInstalledInSlot;
  const status: MecaMarketSimulationStatus = isSameAsEquipped
    ? 'VALID_ALREADY_INSTALLED'
    : 'VALID_DIRECT';

  const statusHeadline = isSameAsEquipped
    ? `Ya instalado en ${slotDisplay}`
    : pick.replacedComponent
    ? `Reemplazaría a ${pick.replacedComponent.name} en ${slotDisplay}`
    : `Compatible en ranura libre: ${slotDisplay}`;

  const statusDetail = isSameAsEquipped
    ? `Tu diseño equipado (${equippedPreset.name}) ya lleva este componente en ${slotDisplay}.`
    : pick.replacedComponent
    ? `En tu diseño "${equippedPreset.name}", se instalaría en ${slotDisplay} sustituyendo a ${pick.replacedComponent.name}. Energía proyectada: ${projectedProfile.energyUsed}/${projectedProfile.energyCapacity} EN.`
    : `Compatible directamente con "${equippedPreset.name}" en la ranura libre ${slotDisplay}. Energía proyectada: ${projectedProfile.energyUsed}/${projectedProfile.energyCapacity} EN.`;

  return {
    selection: input.selection,
    status,
    isValidProjection: true,
    isCompatibleWithEquippedBuild: true,
    usesShowcaseChassis: false,
    showcaseChassis: null,
    showcaseDisclosure: null,
    isAlreadyInstalledInEquipped,
    owned,
    equippedPreset,
    activeChassis: equippedChassis,
    targetSlot: pick.slot,
    targetSlotLabel: slotDisplay,
    replacedComponent: isSameAsEquipped ? null : pick.replacedComponent,
    droppedComponentsOnChassisSwap: [],
    projectedEnergyUsed: projectedProfile.energyUsed,
    projectedEnergyCapacity: projectedProfile.energyCapacity,
    energyOverflowAmount: 0,
    validationIssues: [],
    statusHeadline,
    statusDetail,
    baselineProfile,
    projectedProfile,
    visualPreviewProfile: projectedProfile,
    visualPreviewIsIsolatedSample: false,
    visualPreviewSampleLabel: null,
    showcaseChassisOnlyProfile: null,
    comparisonIncludesShowcaseChassis: false,
    officialComparison,
    scalarRows,
    weaponComparison,
    subsystemComparison,
  };
}

/**
 * Helper auxiliar para comparar únicamente `Chasis de muestra -> Chasis de muestra + Componente`
 * cuando el jugador está en Modo Clásico y desea aislar el efecto marginal del componente.
 */
export function buildMarginalShowcaseComparison(
  sim: MecaMarketPreviewSimulation
): {
  readonly officialComparison: MecaStatComparisonSnapshot;
  readonly scalarRows: readonly MecaComparisonScalarRow[];
  readonly weaponComparison: MecaWeaponComparisonBlock;
  readonly subsystemComparison: readonly MecaSubsystemComparisonEntry[];
} | null {
  if (!sim.showcaseChassisOnlyProfile || !sim.projectedProfile) {
    return null;
  }
  const officialComparison = compareMecaProfiles(
    sim.showcaseChassisOnlyProfile,
    sim.projectedProfile
  );
  return {
    officialComparison,
    scalarRows: buildScalarComparisonRows(officialComparison),
    weaponComparison: buildWeaponComparison(
      sim.showcaseChassisOnlyProfile,
      sim.projectedProfile
    ),
    subsystemComparison: buildSubsystemComparison(
      sim.showcaseChassisOnlyProfile,
      sim.projectedProfile
    ),
  };
}
