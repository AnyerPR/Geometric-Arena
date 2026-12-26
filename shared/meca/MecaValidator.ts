/**
 * Validador puro y determinista de configuraciones y catálogo de MECA UNION (Fase 2).
 *
 * Valida:
 * - Existencia y propiedad de chasis y componentes.
 * - Compatibilidad de tipo de ranura (incluyendo ranura UNIVERSAL).
 * - Duplicados de slotId y límites por componente (`maxPerChassis`).
 * - Presupuesto energético (`energyUsed <= chassis.energyCapacity`).
 * - Afinidad descriptiva chasis/componentes (sin bloqueo por rama de evolución).
 * - Límites de cuenta (máx. 5 diseños guardados, IDs únicos, preset equipado válido).
 * - Integridad matemática y geométrica del catálogo.
 */

import {
  MECA_CHASSIS_CATALOG,
  MECA_CHASSIS_STRUCTURAL_LIMITS,
  MECA_COMBINED_BALANCE_CAPS,
  MECA_COMPONENT_CATALOG,
  MECA_MAX_PRESETS,
  MECA_MAX_PRESET_NAME_LENGTH,
  getMecaChassis,
  getMecaComponent,
} from '../config/MecaCatalogConfig';
import {
  VANGUARD_REFERENCE_DPS,
  computeSharedWeaponBudget,
} from './MecaDamageMath';
import type {
  AccountMecaState,
  MecaAccountStateValidationResult,
  MecaAffinitySummary,
  MecaAffinityTag,
  MecaChassisSlotSpec,
  MecaComponentDefinition,
  MecaPresetRecord,
  MecaPresetValidationResult,
  MecaValidationIssue,
} from './MecaTypes';

export interface ValidateMecaPresetOptions {
  readonly ownedChassisIds?: readonly string[];
  readonly ownedComponentIds?: readonly string[];
  readonly enforceOwnership?: boolean;
}

const VALID_PRESET_ID_REGEX = /^[a-zA-Z0-9_-]{1,32}$/;

export function sanitizeMecaPresetName(rawName: string | null | undefined): string {
  if (typeof rawName !== 'string') return '';
  return rawName
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MECA_MAX_PRESET_NAME_LENGTH);
}

/**
 * Comprueba si un componente puede instalarse físicamente en una ranura de chasis.
 * Nunca depende de la rama de evolución del jugador.
 */
export function isComponentCompatibleWithSlot(
  component: MecaComponentDefinition,
  slot: MecaChassisSlotSpec
): boolean {
  if (slot.slotType === component.slotType) {
    return true;
  }
  if (slot.slotType === 'UNIVERSAL' && component.allowedInUniversalSlot) {
    return true;
  }
  return false;
}

/**
 * Valida un preset individual de MECA UNION de forma determinista y sin efectos secundarios.
 */
export function validateMecaPreset(
  preset: MecaPresetRecord,
  options: ValidateMecaPresetOptions = {}
): MecaPresetValidationResult {
  const issues: MecaValidationIssue[] = [];
  const enforceOwnership = options.enforceOwnership ?? Boolean(
    options.ownedChassisIds || options.ownedComponentIds
  );
  const ownedChassisSet = new Set(options.ownedChassisIds ?? []);
  const ownedComponentSet = new Set(options.ownedComponentIds ?? []);

  if (typeof preset.id !== 'string' || !VALID_PRESET_ID_REGEX.test(preset.id)) {
    issues.push({
      code: 'INVALID_PRESET_ID',
      message: 'El identificador del diseño MECA no es válido.',
      field: 'id',
    });
  }

  const sanitizedName = sanitizeMecaPresetName(preset.name);
  if (sanitizedName.length === 0) {
    issues.push({
      code: 'INVALID_PRESET_NAME',
      message: 'El nombre del diseño MECA no puede estar vacío.',
      field: 'name',
    });
  }

  if (typeof preset.updatedAt !== 'number' || !Number.isFinite(preset.updatedAt) || preset.updatedAt < 0) {
    issues.push({
      code: 'INVALID_NUMERIC_VALUE',
      message: 'La marca temporal updatedAt del diseño debe ser un número finito no negativo.',
      field: 'updatedAt',
    });
  }

  const chassis = getMecaChassis(preset.chassisId);
  if (!chassis) {
    issues.push({
      code: 'UNKNOWN_CHASSIS',
      message: `Chasis desconocido: ${String(preset.chassisId)}`,
      field: 'chassisId',
    });
    return {
      valid: false,
      issues,
      sanitizedName,
      chassis: null,
      energyUsed: 0,
      energyCapacity: 0,
      energyRemaining: 0,
      installedEntries: [],
      affinitySummary: null,
    };
  }

  if (enforceOwnership && !ownedChassisSet.has(chassis.id)) {
    issues.push({
      code: 'CHASSIS_NOT_OWNED',
      message: `El jugador no posee el chasis ${chassis.id}.`,
      field: 'chassisId',
    });
  }

  const slotById = new Map<string, MecaChassisSlotSpec>();
  for (const slot of chassis.slots) {
    slotById.set(slot.slotId, slot);
  }

  const seenSlotIds = new Set<string>();
  const componentCounts = new Map<string, number>();
  const installedEntries: {
    readonly slot: MecaChassisSlotSpec;
    readonly component: MecaComponentDefinition;
  }[] = [];

  let energyUsed = 0;

  if (!Array.isArray(preset.slots)) {
    issues.push({
      code: 'INVALID_NUMERIC_VALUE',
      message: 'La lista de ranuras del diseño es inválida.',
      field: 'slots',
    });
  } else {
    for (let i = 0; i < preset.slots.length; i++) {
      const entry = preset.slots[i];
      const fieldPath = `slots[${i}]`;
      const slot = slotById.get(entry.slotId);

      if (!slot) {
        issues.push({
          code: 'UNKNOWN_SLOT_ID',
          message: `La ranura ${String(entry.slotId)} no pertenece al chasis ${chassis.id}.`,
          field: fieldPath,
        });
        continue;
      }

      if (seenSlotIds.has(slot.slotId)) {
        issues.push({
          code: 'DUPLICATE_SLOT_ID',
          message: `La ranura ${slot.slotId} está duplicada en el diseño.`,
          field: fieldPath,
        });
        continue;
      }
      seenSlotIds.add(slot.slotId);

      const component = getMecaComponent(entry.componentId);
      if (!component) {
        issues.push({
          code: 'UNKNOWN_COMPONENT',
          message: `Componente desconocido: ${String(entry.componentId)}`,
          field: fieldPath,
        });
        continue;
      }

      if (enforceOwnership && !ownedComponentSet.has(component.id)) {
        issues.push({
          code: 'COMPONENT_NOT_OWNED',
          message: `El jugador no posee el componente ${component.id}.`,
          field: fieldPath,
        });
      }

      if (!isComponentCompatibleWithSlot(component, slot)) {
        issues.push({
          code: 'INCOMPATIBLE_SLOT_TYPE',
          message: `El componente ${component.id} (${component.slotType}) no es compatible con la ranura ${slot.slotId} (${slot.slotType}).`,
          field: fieldPath,
        });
      }

      const nextCount = (componentCounts.get(component.id) ?? 0) + 1;
      componentCounts.set(component.id, nextCount);
      if (nextCount > component.maxPerChassis) {
        issues.push({
          code: 'COMPONENT_LIMIT_EXCEEDED',
          message: `El componente ${component.id} supera su límite por chasis (${component.maxPerChassis}).`,
          field: fieldPath,
        });
      }

      if (
        !Number.isFinite(component.energyCost) ||
        component.energyCost < 0 ||
        !Number.isSafeInteger(component.energyCost)
      ) {
        issues.push({
          code: 'INVALID_NUMERIC_VALUE',
          message: `Costo energético inválido en componente ${component.id}.`,
          field: fieldPath,
        });
      } else {
        energyUsed += component.energyCost;
      }

      installedEntries.push({ slot, component });
    }
  }

  if (energyUsed > chassis.energyCapacity) {
    issues.push({
      code: 'ENERGY_CAPACITY_EXCEEDED',
      message: `Energía requerida (${energyUsed}) excede la capacidad del chasis (${chassis.energyCapacity}).`,
      field: 'energy',
    });
  }

  const countsByAffinity: Record<MecaAffinityTag, number> = {
    MOBILITY: 0,
    FIREPOWER: 0,
    ARMOR: 0,
    TACTICAL: 0,
    ENERGY: 0,
  };
  let matchedComponentCount = 0;
  for (const { component } of installedEntries) {
    countsByAffinity[component.affinity] += 1;
    if (component.affinity === chassis.affinity) {
      matchedComponentCount += 1;
    }
  }

  const affinitySummary: MecaAffinitySummary = {
    chassisAffinity: chassis.affinity,
    matchedComponentCount,
    totalInstalledComponents: installedEntries.length,
    countsByAffinity,
  };

  return {
    valid: issues.length === 0,
    issues,
    sanitizedName,
    chassis,
    energyUsed,
    energyCapacity: chassis.energyCapacity,
    energyRemaining: chassis.energyCapacity - energyUsed,
    installedEntries,
    affinitySummary,
  };
}

/**
 * Valida un objeto completo AccountMecaState (límite de 5 presets, IDs únicos,
 * preset equipado existente y propiedad de piezas).
 */
export function validateAccountMecaState(
  state: AccountMecaState,
  options: { readonly enforceOwnership?: boolean } = {}
): MecaAccountStateValidationResult {
  const issues: MecaValidationIssue[] = [];
  const presetResults: Record<string, MecaPresetValidationResult> = {};
  const enforceOwnership = options.enforceOwnership ?? true;

  if (state.presets.length > MECA_MAX_PRESETS) {
    issues.push({
      code: 'PRESET_LIMIT_EXCEEDED',
      message: `No se pueden guardar más de ${MECA_MAX_PRESETS} diseños MECA.`,
      field: 'presets',
    });
  }

  const seenPresetIds = new Set<string>();
  for (let i = 0; i < state.presets.length; i++) {
    const preset = state.presets[i];
    if (seenPresetIds.has(preset.id)) {
      issues.push({
        code: 'DUPLICATE_PRESET_ID',
        message: `Identificador de diseño duplicado: ${preset.id}`,
        field: `presets[${i}].id`,
      });
    } else {
      seenPresetIds.add(preset.id);
    }

    const res = validateMecaPreset(preset, {
      ownedChassisIds: state.ownedChassisIds,
      ownedComponentIds: state.ownedComponentIds,
      enforceOwnership,
    });
    presetResults[preset.id] = res;
    if (!res.valid) {
      for (const issue of res.issues) {
        issues.push({
          ...issue,
          field: `presets[${i}].${issue.field ?? 'preset'}`,
        });
      }
    }
  }

  if (state.equippedPresetId !== null && !seenPresetIds.has(state.equippedPresetId)) {
    issues.push({
      code: 'EQUIPPED_PRESET_NOT_FOUND',
      message: `El diseño equipado ${state.equippedPresetId} no existe en presets.`,
      field: 'equippedPresetId',
    });
  }

  return {
    valid: issues.length === 0,
    issues,
    presetResults,
  };
}

/**
 * Auditoría de integridad estructural, geométrica y matemática del catálogo MECA.
 * Verifica polígonos inscritos (maxNorm <= 1.0), cotas de chasis/componentes,
 * correspondencia `slotType === 'WEAPON' <=> weaponSpec`, y que toda arma MECA
 * tenga `rawActivationDamage >= projectilesPerShot` en el peor caso normal de Nv 1.
 */
export function validateMecaCatalogIntegrity(): readonly string[] {
  const errors: string[] = [];

  for (const chassis of MECA_CHASSIS_CATALOG) {
    const d = chassis.structuralDeltas;
    const limits = MECA_CHASSIS_STRUCTURAL_LIMITS;
    if (d.hpPct < limits.hpPct.min || d.hpPct > limits.hpPct.max) {
      errors.push(`${chassis.id}: hpPct fuera de rango`);
    }
    if (d.hpFlat < limits.hpFlat.min || d.hpFlat > limits.hpFlat.max) {
      errors.push(`${chassis.id}: hpFlat fuera de rango`);
    }
    if (d.shieldFlat < limits.shieldFlat.min || d.shieldFlat > limits.shieldFlat.max) {
      errors.push(`${chassis.id}: shieldFlat fuera de rango`);
    }
    if (d.armorPct < limits.armorPct.min || d.armorPct > limits.armorPct.max) {
      errors.push(`${chassis.id}: armorPct fuera de rango`);
    }
    if (d.speedPct < limits.speedPct.min || d.speedPct > limits.speedPct.max) {
      errors.push(`${chassis.id}: speedPct fuera de rango`);
    }
    if (d.accelPct < limits.accelPct.min || d.accelPct > limits.accelPct.max) {
      errors.push(`${chassis.id}: accelPct fuera de rango`);
    }
    if (d.turnLerpPct < limits.turnLerpPct.min || d.turnLerpPct > limits.turnLerpPct.max) {
      errors.push(`${chassis.id}: turnLerpPct fuera de rango`);
    }

    let maxNorm = 0;
    for (const pt of chassis.geometry.hullPolygonNorm) {
      const norm = Math.hypot(pt.x, pt.y);
      if (norm > maxNorm) maxNorm = norm;
    }
    if (maxNorm > 1.001 || maxNorm < 0.85) {
      errors.push(`${chassis.id}: polígono normalizado fuera de inscripción segura (maxNorm=${maxNorm})`);
    }

    const slotIds = new Set<string>();
    for (const slot of chassis.slots) {
      if (slotIds.has(slot.slotId)) {
        errors.push(`${chassis.id}: slotId duplicado ${slot.slotId}`);
      }
      slotIds.add(slot.slotId);
    }
  }

  for (const comp of MECA_COMPONENT_CATALOG) {
    if (comp.slotType === 'WEAPON' && !comp.weaponSpec) {
      errors.push(`${comp.id}: componente WEAPON sin weaponSpec`);
    }
    if (comp.slotType !== 'WEAPON' && comp.weaponSpec) {
      errors.push(`${comp.id}: componente no-WEAPON no debe tener weaponSpec`);
    }
    if (!Number.isSafeInteger(comp.energyCost) || comp.energyCost <= 0) {
      errors.push(`${comp.id}: energyCost inválido`);
    }
    if (!Number.isSafeInteger(comp.maxPerChassis) || comp.maxPerChassis < 1) {
      errors.push(`${comp.id}: maxPerChassis inválido`);
    }

    if (comp.weaponSpec) {
      const w = comp.weaponSpec;
      if (w.dpsBudgetFactor < 0.92 || w.dpsBudgetFactor > 1.06) {
        errors.push(`${comp.id}: dpsBudgetFactor fuera de [0.92, 1.06]`);
      }
      if (w.baseCooldownMs < 140) {
        errors.push(`${comp.id}: baseCooldownMs < 140`);
      }
      if (w.heatFactor < 0.85 || w.heatFactor > 1.35) {
        errors.push(`${comp.id}: heatFactor fuera de [0.85, 1.35]`);
      }
      // Peor caso normal de Nv 1: 3 armas con 1.06 + mecaDamagePct = -0.12
      const worstThreeBudget = computeSharedWeaponBudget(VANGUARD_REFERENCE_DPS, [
        w.dpsBudgetFactor,
        1.06,
        1.06,
      ]);
      const worstRawActivation =
        worstThreeBudget.perWeaponBaseDps[0] *
        (w.baseCooldownMs / 1000) *
        (1 + MECA_COMBINED_BALANCE_CAPS.damagePct.min);
      if (worstRawActivation < w.projectilesPerShot) {
        errors.push(
          `${comp.id}: daño bruto de activación en peor caso normal (${worstRawActivation.toFixed(2)}) < projectilesPerShot (${w.projectilesPerShot})`
        );
      }
    }
  }

  return errors;
}
