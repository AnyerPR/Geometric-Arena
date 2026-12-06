import { ParryConfigSpec } from '../types/SimulationTypes';

/**
 * Configuración pura y configurable del sistema de Parry / Escudo Perfecto (tecla E).
 * Libre de dependencias de Phaser.
 */
export const PARRY_DEFAULT_CONFIG: ParryConfigSpec = {
  perfectWindowMs: 200,
  cooldownMs: 1200,
  perfectBannerDurationMs: 650,
  shockwaveRadiusPx: 230,
  shockwavePushForce: 340,
  shockwaveVisualDurationMs: 420,
};
