import { ARENA_CONFIG } from './ArenaConfig';
import { SafeZoneConfigSpec } from '../types/SimulationTypes';

/**
 * Configuración pura de geometría y comportamiento de la Zona Segura permanente.
 * Libre de rutas de texturas PBR o dependencias de Phaser para ser compartida con el servidor.
 * Centrada de forma fija en el punto inicial de aparición del jugador (centro de la arena 4200×4200).
 */
export const SAFE_ZONE_CONFIG: SafeZoneConfigSpec = {
  centerX: ARENA_CONFIG.worldWidth / 2,
  centerY: ARENA_CONFIG.worldHeight / 2,
  radiusPx: 340,
  enemyRepelMarginPx: 72,
  enemySpawnBufferPx: 180,
  fillColor: 0x0ea5e9,
  fillAlpha: 0.075,
  borderColor: 0x38bdf8,
  borderGlowColor: 0x22d3ee,
  pulseColor: 0x7dd3fc,
};
