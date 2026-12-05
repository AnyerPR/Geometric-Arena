import { ARENA_CONFIG } from './ArenaConfig';
import { SafeZoneConfigSpec } from '../types/GameTypes';

export interface SafeZoneTextureAssetSpec {
  readonly key: string;
  readonly url: string;
}

/**
 * Texturas PBR de baldosas (Cozy Sidewalk Pavers 2K) para el pavimento de la Zona Segura.
 */
export const SAFE_ZONE_PAVER_TEXTURES = {
  BASECOLOR: {
    key: 'safe-zone-pavers-basecolor',
    url: '/assets/aistudio/cozy-sidewalk-pavers_2k_basecolor_083feca9.png',
  },
  AO: {
    key: 'safe-zone-pavers-ao',
    url: '/assets/aistudio/cozy-sidewalk-pavers_2k_ao_3ddd0454.png',
  },
  HEIGHT: {
    key: 'safe-zone-pavers-height',
    url: '/assets/aistudio/cozy-sidewalk-pavers_2k_height_7fdf462f.png',
  },
  NORMAL_GL: {
    key: 'safe-zone-pavers-normal-gl',
    url: '/assets/aistudio/cozy-sidewalk-pavers_2k_normal_gl_5258c915.png',
  },
  ROUGHNESS: {
    key: 'safe-zone-pavers-roughness',
    url: '/assets/aistudio/cozy-sidewalk-pavers_2k_roughness_923c6b82.png',
  },
} as const satisfies Readonly<Record<string, SafeZoneTextureAssetSpec>>;

export const ALL_SAFE_ZONE_PAVER_TEXTURES: readonly SafeZoneTextureAssetSpec[] =
  Object.values(SAFE_ZONE_PAVER_TEXTURES);

/**
 * Configuración centralizada de la Zona Segura permanente.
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
