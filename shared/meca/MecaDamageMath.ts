/**
 * Motor matemático puro de MECA UNION (Fase 2):
 * - Cálculo de DPS base real desde EvolutionConfig.ts (sin tabla sintética por nivel).
 * - Presupuesto compartido de armas MECA acotado estrictamente a <= 106 % de evoBaseDps.
 * - Calor aplicado UNA SOLA VEZ por activación de disparo (nunca multiplicado por proyectiles).
 * - Distribución entera determinista del daño entre proyectiles (sin mínimo artificial por proyectil).
 * - Acumulador de daño fraccionario en punto fijo entero con DAMAGE_CARRY_SCALE = 1_000_000
 *   independiente por (jugador, slotId), con validación estricta de finitud y límites seguros.
 */

import {
  EVOLUTION_DEFINITIONS,
  INITIAL_EVOLUTION_ID,
} from '../config/EvolutionConfig';
import {
  MECA_COMBINED_BALANCE_CAPS,
  MECA_MIN_WEAPON_COOLDOWN_MS,
  MECA_WEAPON_SHARED_DPS_CAP_RATIO,
} from '../config/MecaCatalogConfig';
import type { EvolutionDefinitionSpec } from '../types/SimulationTypes';
import type {
  MecaWeaponActivationResult,
  MecaWeaponRuntimeState,
} from './MecaTypes';

/**
 * Escala entera de punto fijo para acumulación de fracciones de daño (10^6 = 0.000001 pts).
 * Cota rigurosa frente al daño bruto real tras N activaciones:
 *   -(1 + (N - 2) / (2 * 10^6)) < A - sum(x[i]) <= +N / (2 * 10^6)
 */
export const DAMAGE_CARRY_SCALE = 1_000_000 as const;

/**
 * Límite máximo seguro de daño bruto por activación para garantizar que
 * `Math.round(raw * DAMAGE_CARRY_SCALE) + (DAMAGE_CARRY_SCALE - 1)` jamás supere
 * `Number.MAX_SAFE_INTEGER` (9_007_199_254_740_991).
 */
export const MAX_SAFE_RAW_ACTIVATION_DAMAGE = Math.floor(
  (Number.MAX_SAFE_INTEGER - DAMAGE_CARRY_SCALE) / DAMAGE_CARRY_SCALE
);

export const MAX_PROJECTILES_PER_ACTIVATION = 64 as const;

export function assertFiniteNonNegative(
  value: number,
  label: string,
  maxValue: number = MAX_SAFE_RAW_ACTIVATION_DAMAGE
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${label} debe ser un número finito (recibido: ${String(value)})`);
  }
  if (value < 0) {
    throw new RangeError(`${label} no puede ser negativo (recibido: ${value})`);
  }
  if (value > maxValue) {
    throw new RangeError(
      `${label} excede el límite numérico seguro ${maxValue} (recibido: ${value})`
    );
  }
  return value;
}

export function assertFinitePositive(
  value: number,
  label: string,
  maxValue: number = MAX_SAFE_RAW_ACTIVATION_DAMAGE
): number {
  assertFiniteNonNegative(value, label, maxValue);
  if (value <= 0) {
    throw new RangeError(`${label} debe ser estrictamente positivo (recibido: ${value})`);
  }
  return value;
}

export function assertValidProjectilesPerShot(projectilesPerShot: number): number {
  if (
    typeof projectilesPerShot !== 'number' ||
    !Number.isInteger(projectilesPerShot) ||
    projectilesPerShot < 1 ||
    projectilesPerShot > MAX_PROJECTILES_PER_ACTIVATION
  ) {
    throw new RangeError(
      `projectilesPerShot debe ser un entero en [1, ${MAX_PROJECTILES_PER_ACTIVATION}] (recibido: ${String(projectilesPerShot)})`
    );
  }
  return projectilesPerShot;
}

export function assertValidShotIndex(shotIndex: number): number {
  if (
    typeof shotIndex !== 'number' ||
    !Number.isSafeInteger(shotIndex) ||
    shotIndex < 0
  ) {
    throw new RangeError(
      `shotIndex debe ser un entero seguro >= 0 (recibido: ${String(shotIndex)})`
    );
  }
  return shotIndex;
}

export function assertValidWeaponRuntimeState(state: MecaWeaponRuntimeState): void {
  if (!state || typeof state.componentId !== 'string' || state.componentId.length === 0) {
    throw new RangeError('MecaWeaponRuntimeState.componentId debe ser un string no vacío');
  }
  assertValidShotIndex(state.shotIndex);
  if (
    typeof state.damageCarryScaled !== 'number' ||
    !Number.isSafeInteger(state.damageCarryScaled) ||
    state.damageCarryScaled < 0 ||
    state.damageCarryScaled >= DAMAGE_CARRY_SCALE
  ) {
    throw new RangeError(
      `damageCarryScaled debe ser un entero en [0, ${DAMAGE_CARRY_SCALE - 1}] (recibido: ${String(state.damageCarryScaled)})`
    );
  }
}

/**
 * Calcula el DPS real exacto del arma principal de una evolución directamente desde EvolutionConfig.ts.
 */
export function computeEvolutionBaseDps(evo: EvolutionDefinitionSpec): number {
  const baseDamage = assertFinitePositive(
    evo.weaponLoadout.projectileSpec.damage,
    'evo.weaponLoadout.projectileSpec.damage'
  );
  let totalDps = 0;
  for (const mount of evo.weaponLoadout.mounts) {
    const cooldownMs = assertFinitePositive(mount.cooldownMs, 'mount.cooldownMs');
    totalDps += baseDamage / (cooldownMs / 1000);
  }
  return totalDps;
}

const INITIAL_VANGUARD_SPEC = EVOLUTION_DEFINITIONS.find(
  (def) => def.id === INITIAL_EVOLUTION_ID
);

if (!INITIAL_VANGUARD_SPEC) {
  throw new Error(`No se encontró la evolución inicial ${INITIAL_EVOLUTION_ID} en EvolutionConfig.ts`);
}

/**
 * Referencia real de Nivel 1 (vanguard-hex-mk1: 25 daño / 0.320 s = 78.125 DPS).
 */
export const VANGUARD_REFERENCE_DPS = computeEvolutionBaseDps(INITIAL_VANGUARD_SPEC);

/**
 * Factor orgánico de progresión real de la evolución respecto a Nivel 1 (sin tabla artificial).
 */
export function computeEvolutionPowerRatio(evo: EvolutionDefinitionSpec): number {
  return computeEvolutionBaseDps(evo) / VANGUARD_REFERENCE_DPS;
}

export interface SharedWeaponBudgetResult {
  readonly totalWeaponBudgetFactor: number;
  readonly sharedBudgetFactor: number;
  readonly perWeaponBaseDps: readonly number[];
  readonly totalTheoreticalBaseDps: number;
}

/**
 * Calcula el presupuesto conjunto compartido de 1..N armas MECA instaladas.
 * Garantiza estrictamente que la suma de DPS base teórico nunca supere `1.06 * evoBaseDps`.
 *
 * NOTA DOCUMENTADA:
 * `sharedBudgetFactor` acota únicamente el DPS base teórico de las armas MECA.
 * Los multiplicadores posteriores (bonos pasivos de componentes, cosméticos y efectos temporales)
 * se aplican una sola vez después y pueden elevar intencionalmente el DPS final por encima de 106 %.
 */
export function computeSharedWeaponBudget(
  evoBaseDps: number,
  dpsBudgetFactors: readonly number[]
): SharedWeaponBudgetResult {
  assertFinitePositive(evoBaseDps, 'evoBaseDps');
  if (dpsBudgetFactors.length === 0) {
    return {
      totalWeaponBudgetFactor: 0,
      sharedBudgetFactor: 1,
      perWeaponBaseDps: [],
      totalTheoreticalBaseDps: 0,
    };
  }

  let totalWeaponBudgetFactor = 0;
  for (let i = 0; i < dpsBudgetFactors.length; i++) {
    totalWeaponBudgetFactor += assertFinitePositive(
      dpsBudgetFactors[i],
      `dpsBudgetFactors[${i}]`,
      10
    );
  }

  const sharedBudgetFactor = Math.min(
    1.0,
    MECA_WEAPON_SHARED_DPS_CAP_RATIO / totalWeaponBudgetFactor
  );

  const perWeaponBaseDps = dpsBudgetFactors.map(
    (factor) => evoBaseDps * factor * sharedBudgetFactor
  );
  const totalTheoreticalBaseDps = perWeaponBaseDps.reduce((sum, v) => sum + v, 0);

  return {
    totalWeaponBudgetFactor,
    sharedBudgetFactor,
    perWeaponBaseDps,
    totalTheoreticalBaseDps,
  };
}

/**
 * Calcula la cadencia final (ms) respetando el tope físico mínimo (105 ms).
 */
export function computeEffectiveCooldownMs(
  baseCooldownMs: number,
  mecaFireRatePct: number,
  cosmeticFireRateMult: number,
  tempFireRateMult: number
): number {
  assertFinitePositive(baseCooldownMs, 'baseCooldownMs');
  if (
    !Number.isFinite(mecaFireRatePct) ||
    !Number.isFinite(cosmeticFireRateMult) ||
    !Number.isFinite(tempFireRateMult)
  ) {
    throw new RangeError('Los multiplicadores de cadencia deben ser finitos');
  }
  const combinedRate = Math.max(
    0.1,
    (1 + mecaFireRatePct) * cosmeticFireRateMult * tempFireRateMult
  );
  return Math.max(MECA_MIN_WEAPON_COOLDOWN_MS, Math.round(baseCooldownMs / combinedRate));
}

/**
 * Calcula el calor generado por UNA activación de disparo de un arma MECA.
 * REGLA ESTRICTA: el calor se aplica UNA SOLA VEZ por activación del arma,
 * jamás multiplicado por la cantidad de proyectiles emitidos en ese disparo.
 */
export function computeMecaHeatPerFireEvent(
  baseThermalHeatPerShotAction: number,
  weaponHeatFactor: number,
  sharedBudgetFactor: number,
  mecaHeatPct: number,
  cosmeticHeatMult: number,
  tempHeatMult: number
): number {
  assertFinitePositive(baseThermalHeatPerShotAction, 'baseThermalHeatPerShotAction', 1000);
  assertFinitePositive(weaponHeatFactor, 'weaponHeatFactor', 10);
  assertFinitePositive(sharedBudgetFactor, 'sharedBudgetFactor', 1.0001);
  if (
    !Number.isFinite(mecaHeatPct) ||
    !Number.isFinite(cosmeticHeatMult) ||
    !Number.isFinite(tempHeatMult) ||
    cosmeticHeatMult < 0 ||
    tempHeatMult < 0
  ) {
    throw new RangeError('Los multiplicadores térmicos deben ser finitos y válidos');
  }
  const rawHeat =
    baseThermalHeatPerShotAction *
    weaponHeatFactor *
    sharedBudgetFactor *
    (1 + mecaHeatPct) *
    cosmeticHeatMult *
    tempHeatMult;
  return Math.max(MECA_COMBINED_BALANCE_CAPS.minHeatPerFireEvent, rawHeat);
}

/**
 * Distribuye de forma entera y 100 % determinista el daño total de una activación
 * entre los `projectilesPerShot` proyectiles.
 *
 * Garantías:
 * - `sum(result) === totalActivationDamage` para todo entero `totalActivationDamage >= 0`.
 * - Sin mínimo artificial de 1 por proyectil: si `totalActivationDamage < P`, algunos proyectiles llevan `0`.
 * - Para `P = 2`, el residuo se asigna deterministamente al índice `shotIndex % 2`.
 * - Para `P = 3`, el reparto es simétrico izquierda/derecha (`[b, b+1, b]` o `[b+1, b, b+1]`).
 */
export function distributeActivationDamage(
  totalActivationDamage: number,
  projectilesPerShot: number,
  shotIndex: number
): readonly number[] {
  if (
    typeof totalActivationDamage !== 'number' ||
    !Number.isSafeInteger(totalActivationDamage) ||
    totalActivationDamage < 0
  ) {
    throw new RangeError(
      `totalActivationDamage debe ser un entero seguro >= 0 (recibido: ${String(totalActivationDamage)})`
    );
  }
  const P = assertValidProjectilesPerShot(projectilesPerShot);
  const idx = assertValidShotIndex(shotIndex);

  if (P === 1) {
    return [totalActivationDamage];
  }

  const base = Math.floor(totalActivationDamage / P);
  const rem = totalActivationDamage % P;
  const result = new Array<number>(P).fill(base);

  if (rem === 0) {
    return result;
  }

  if (P === 2) {
    result[idx % 2] += 1;
    return result;
  }

  if (P === 3) {
    if (rem === 1) {
      result[1] += 1; // [b, b+1, b] — simétrico
    } else {
      result[0] += 1; // [b+1, b, b+1] — simétrico
      result[2] += 1;
    }
    return result;
  }

  for (let k = 0; k < rem; k++) {
    result[(idx + k) % P] += 1;
  }
  return result;
}

export function createMecaWeaponRuntimeState(componentId: string): MecaWeaponRuntimeState {
  if (!componentId || typeof componentId !== 'string') {
    throw new RangeError('componentId debe ser un string no vacío');
  }
  return {
    componentId,
    shotIndex: 0,
    damageCarryScaled: 0,
  };
}

/**
 * Consume una activación de disparo sobre el acumulador de punto fijo del slot.
 *
 * Propiedades verificadas:
 * - Valida finitud y límites seguros antes de convertir a punto fijo (`DAMAGE_CARRY_SCALE = 1_000_000`).
 * - Mantiene aritmética 100 % entera en `damageCarryScaled ∈ [0, 999_999]`.
 * - Nunca aplica más daño entero que el daño cuantizado acumulado (`A <= sum(q[i])`).
 * - Suma de proyectiles === `totalActivationDamage`.
 */
export function consumeMecaWeaponActivationDamage(
  slotState: MecaWeaponRuntimeState,
  rawActivationDamage: number,
  projectilesPerShot: number
): MecaWeaponActivationResult {
  assertValidWeaponRuntimeState(slotState);
  assertFiniteNonNegative(rawActivationDamage, 'rawActivationDamage');
  const P = assertValidProjectilesPerShot(projectilesPerShot);

  const rawScaled = Math.round(rawActivationDamage * DAMAGE_CARRY_SCALE);
  if (!Number.isSafeInteger(rawScaled) || rawScaled < 0) {
    throw new RangeError('Desbordamiento al convertir rawActivationDamage a punto fijo');
  }

  const accumulatedScaled = rawScaled + slotState.damageCarryScaled;
  if (!Number.isSafeInteger(accumulatedScaled)) {
    throw new RangeError('Desbordamiento en acumulador entero de daño fraccionario');
  }

  const totalActivationDamage = Math.floor(accumulatedScaled / DAMAGE_CARRY_SCALE);
  const remainingCarryScaled = accumulatedScaled % DAMAGE_CARRY_SCALE;
  const shotIndexUsed = slotState.shotIndex;

  const perProjectileDamages = distributeActivationDamage(
    totalActivationDamage,
    P,
    shotIndexUsed
  );

  // Actualizar estado determinista del slot (evitando desbordar MAX_SAFE_INTEGER en shotIndex)
  slotState.damageCarryScaled = remainingCarryScaled;
  slotState.shotIndex =
    shotIndexUsed >= Number.MAX_SAFE_INTEGER - 1 ? 0 : shotIndexUsed + 1;

  return {
    rawActivationDamage,
    quantizedActivationDamage: rawScaled / DAMAGE_CARRY_SCALE,
    totalActivationDamage,
    perProjectileDamages,
    shotIndexUsed,
    nextShotIndex: slotState.shotIndex,
    remainingCarryScaled,
    remainingCarryDamage: remainingCarryScaled / DAMAGE_CARRY_SCALE,
  };
}

/**
 * Almacén determinista en memoria (usado por servidor en Online Coop y motor local en Offline)
 * que mantiene `damageCarryScaled` y `shotIndex` estrictamente independientes por `(playerKey, slotId)`.
 *
 * Seguridad:
 * - Reiniciar o descartar un slot/jugador solo descarta `damageCarryScaled ∈ [0, 0.999999]`
 *   y jamás concede daño adicional.
 */
export class MecaWeaponCarryStore {
  private readonly byPlayer = new Map<string, Map<string, MecaWeaponRuntimeState>>();

  public getSlotState(
    playerKey: string,
    slotId: string
  ): Readonly<MecaWeaponRuntimeState> | null {
    const playerMap = this.byPlayer.get(playerKey);
    if (!playerMap) return null;
    const state = playerMap.get(slotId);
    return state ? { ...state } : null;
  }

  public consumeActivation(
    playerKey: string,
    slotId: string,
    componentId: string,
    rawActivationDamage: number,
    projectilesPerShot: number
  ): MecaWeaponActivationResult {
    if (!playerKey || !slotId) {
      throw new RangeError('playerKey y slotId son obligatorios');
    }
    let playerMap = this.byPlayer.get(playerKey);
    if (!playerMap) {
      playerMap = new Map<string, MecaWeaponRuntimeState>();
      this.byPlayer.set(playerKey, playerMap);
    }

    let slotState = playerMap.get(slotId);
    if (!slotState || slotState.componentId !== componentId) {
      // Arma nueva o sustituida en este slot: reinicio limpio a carry = 0, shotIndex = 0
      slotState = createMecaWeaponRuntimeState(componentId);
      playerMap.set(slotId, slotState);
    }

    return consumeMecaWeaponActivationDamage(
      slotState,
      rawActivationDamage,
      projectilesPerShot
    );
  }

  /**
   * Sincroniza los slots de armas activos de un jugador:
   * - Elimina slots retirados.
   * - Reinicia a 0 los slots cuyo `componentId` haya cambiado.
   * - Preserva intacto el acumulador de los slots sin cambios (protege reconexiones legítimas).
   */
  public syncPlayerWeapons(
    playerKey: string,
    activeWeaponComponentBySlot: ReadonlyMap<string, string>
  ): void {
    if (activeWeaponComponentBySlot.size === 0) {
      this.resetPlayer(playerKey);
      return;
    }

    let playerMap = this.byPlayer.get(playerKey);
    if (!playerMap) {
      playerMap = new Map<string, MecaWeaponRuntimeState>();
      this.byPlayer.set(playerKey, playerMap);
    }

    for (const existingSlotId of Array.from(playerMap.keys())) {
      const nextCompId = activeWeaponComponentBySlot.get(existingSlotId);
      const current = playerMap.get(existingSlotId);
      if (!nextCompId || !current || current.componentId !== nextCompId) {
        playerMap.delete(existingSlotId);
      }
    }

    for (const [slotId, componentId] of activeWeaponComponentBySlot.entries()) {
      const current = playerMap.get(slotId);
      if (!current || current.componentId !== componentId) {
        playerMap.set(slotId, createMecaWeaponRuntimeState(componentId));
      }
    }
  }

  public resetSlot(playerKey: string, slotId: string): void {
    const playerMap = this.byPlayer.get(playerKey);
    if (!playerMap) return;
    playerMap.delete(slotId);
    if (playerMap.size === 0) {
      this.byPlayer.delete(playerKey);
    }
  }

  public resetPlayer(playerKey: string): void {
    this.byPlayer.delete(playerKey);
  }

  public clearAll(): void {
    this.byPlayer.clear();
  }

  public getTrackedPlayerCount(): number {
    return this.byPlayer.size;
  }
}
