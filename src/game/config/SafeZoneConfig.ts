export { SAFE_ZONE_CONFIG } from '../../../shared/config/SafeZoneConfig';

export interface SafeZoneTextureAssetSpec {
  readonly key: string;
  readonly url: string;
}

/**
 * Texturas PBR de baldosas (Cozy Sidewalk Pavers 2K) para el pavimento de la Zona Segura.
 * Recurso estrictamente visual del cliente (no se importa en el servidor).
 */
export const SAFE_ZONE_PAVER_TEXTURES = {
  BASECOLOR: {
    key: 'safe-zone-pavers-basecolor',
    url: 'assets/aistudio/cozy-sidewalk-pavers_2k_basecolor_083feca9.png',
  },
  AO: {
    key: 'safe-zone-pavers-ao',
    url: 'assets/aistudio/cozy-sidewalk-pavers_2k_ao_3ddd0454.png',
  },
  HEIGHT: {
    key: 'safe-zone-pavers-height',
    url: 'assets/aistudio/cozy-sidewalk-pavers_2k_height_7fdf462f.png',
  },
  NORMAL_GL: {
    key: 'safe-zone-pavers-normal-gl',
    url: 'assets/aistudio/cozy-sidewalk-pavers_2k_normal_gl_5258c915.png',
  },
  ROUGHNESS: {
    key: 'safe-zone-pavers-roughness',
    url: 'assets/aistudio/cozy-sidewalk-pavers_2k_roughness_923c6b82.png',
  },
} as const satisfies Readonly<Record<string, SafeZoneTextureAssetSpec>>;

export const ALL_SAFE_ZONE_PAVER_TEXTURES: readonly SafeZoneTextureAssetSpec[] =
  Object.values(SAFE_ZONE_PAVER_TEXTURES);
