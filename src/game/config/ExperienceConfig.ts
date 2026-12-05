export interface ExperienceCurveConfigSpec {
  readonly startingLevel: number;
  readonly maxLevel: number;
  readonly baseXpLevel1: number;
  readonly exponentialFactor: number;
  readonly linearStepXp: number;
}

export const EXPERIENCE_CONFIG: ExperienceCurveConfigSpec = {
  startingLevel: 1,
  maxLevel: 45,
  baseXpLevel1: 50,
  exponentialFactor: 1.22,
  linearStepXp: 20,
};

/**
 * Calcula la experiencia necesaria para completar el nivel indicado y pasar al siguiente.
 * Función pura sin dependencias de Phaser, reutilizable en servidor autoritativo.
 */
export function calculateRequiredXpForLevel(
  level: number,
  config: ExperienceCurveConfigSpec = EXPERIENCE_CONFIG
): number {
  const safeLevel = Math.max(1, Math.floor(level));
  const raw =
    config.baseXpLevel1 * Math.pow(config.exponentialFactor, safeLevel - 1) +
    (safeLevel - 1) * config.linearStepXp;
  return Math.round(raw / 5) * 5;
}
