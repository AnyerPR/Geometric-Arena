import {
  WeaponHeatConfigSpec,
  WeaponHeatStatus,
} from '../types/SimulationTypes';
import { clamp, normalizeVector } from './GeometryMath';

/**
 * Cálculos puros de simulación extraídos de MovementSystem, WeaponHeatSystem,
 * ParrySystem y AbilitySystem. Libres de Phaser y preparados para reutilizarse
 * en el futuro servidor autoritativo.
 */

export interface MovementIntentResult {
  readonly active: boolean;
  readonly normX: number;
  readonly normY: number;
  readonly clampedMagnitude: number;
  readonly targetMaxSpeed: number;
  readonly accelX: number;
  readonly accelY: number;
  readonly targetHullAngle: number | null;
}

/**
 * Calcula la intención de movimiento normalizada (compatible con teclado, móvil y mando analógico)
 * junto con la aceleración resultante y el tope de velocidad objetivo.
 */
export function computeMovementIntent(
  moveX: number,
  moveY: number,
  effectiveMaxSpeed: number,
  effectiveAcceleration: number,
  deadzone: number = 0.01
): MovementIntentResult {
  const normalized = normalizeVector(moveX, moveY, deadzone);
  if (normalized.length <= 0) {
    return {
      active: false,
      normX: 0,
      normY: 0,
      clampedMagnitude: 0,
      targetMaxSpeed: 0,
      accelX: 0,
      accelY: 0,
      targetHullAngle: null,
    };
  }

  const clampedMagnitude = Math.min(1, normalized.length);
  return {
    active: true,
    normX: normalized.x,
    normY: normalized.y,
    clampedMagnitude,
    targetMaxSpeed: effectiveMaxSpeed * clampedMagnitude,
    accelX: normalized.x * effectiveAcceleration * clampedMagnitude,
    accelY: normalized.y * effectiveAcceleration * clampedMagnitude,
    targetHullAngle: Math.atan2(normalized.y, normalized.x),
  };
}

export function computeWeaponHeatStatus(
  clampedTemperature: number,
  isOverheated: boolean,
  config: WeaponHeatConfigSpec
): WeaponHeatStatus {
  if (isOverheated) {
    return 'OVERHEATED';
  }
  if (clampedTemperature >= config.criticalThreshold) {
    return 'CRITICAL';
  }
  if (clampedTemperature >= config.warmThreshold) {
    return 'WARM';
  }
  return 'COLD';
}

export function computeWeaponHeatPercent(
  clampedTemperature: number,
  maxTemperature: number
): number {
  return maxTemperature > 0
    ? Math.round((clampedTemperature / maxTemperature) * 100)
    : 0;
}

export interface WeaponCoolingStepResult {
  readonly nextTemperature: number;
  readonly overheatCleared: boolean;
}

/**
 * Aplica un paso de enfriamiento térmico puro en función de `safeDeltaMs`.
 */
export function stepWeaponCooling(
  currentTemperature: number,
  isOverheated: boolean,
  isPrimaryFireTriggerHeld: boolean,
  coolingRatePerSecond: number,
  safeDeltaMs: number
): WeaponCoolingStepResult {
  const shouldCool = isOverheated || !isPrimaryFireTriggerHeld;
  if (!shouldCool || currentTemperature <= 0) {
    return {
      nextTemperature: currentTemperature,
      overheatCleared: false,
    };
  }

  const dtSec = safeDeltaMs / 1000;
  const nextTemperature = Math.max(
    0,
    currentTemperature - coolingRatePerSecond * dtSec
  );
  const overheatCleared = isOverheated && nextTemperature <= 0;

  return {
    nextTemperature: overheatCleared ? 0 : nextTemperature,
    overheatCleared,
  };
}

/**
 * Calcula un porcentaje de progreso restante (0..100) para duraciones activas.
 */
export function computeRemainingProgressPercent(
  remainingMs: number,
  totalDurationMs: number
): number {
  if (totalDurationMs <= 0) return 0;
  return Math.round(clamp(remainingMs / totalDurationMs, 0, 1) * 100);
}

/**
 * Calcula un porcentaje de recarga de enfriamiento (0..100).
 */
export function computeCooldownProgressPercent(
  cooldownRemainingMs: number,
  cooldownTotalMs: number
): number {
  if (cooldownTotalMs <= 0) return 100;
  return Math.round(clamp(1 - cooldownRemainingMs / cooldownTotalMs, 0, 1) * 100);
}
