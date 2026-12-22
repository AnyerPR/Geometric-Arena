import Phaser from 'phaser';
import {
  GLADIATOR_COLORS,
  MEDIEVAL_WEAPONS_CATALOG,
  type GladiatorColorId,
} from '../../../shared/config/MedievalArenaConfig';
import {
  ensureSpaceVfxAnimations,
  preloadSpaceVfxAndMeteorAssets,
} from './SpaceVfxAndMeteorAssets';
import { resolvePublicAssetUrl } from './UiAssetsConfig';

/**
 * Catálogo verificado de assets medievales presentes en `public/assets/aistudio/`.
 * Cada ruta corresponde a un archivo real existente en el proyecto.
 */
export const MEDIEVAL_IMAGE_ASSETS = {
  // Suelo y arquitectura de piedra del Coliseo
  paversBase: 'assets/aistudio/cozy-sidewalk-pavers_2k_basecolor_083feca9.png',
  tileSingle: 'assets/aistudio/tile_88b4477d.png',
  tilesGrid: 'assets/aistudio/tiles_084bbc1f.png',
  tilesCenter: 'assets/aistudio/tiles_center_a0c36548.png',
  tilesCracked: 'assets/aistudio/tiles_cracked_ff514ce8.png',
  tilesDecorative: 'assets/aistudio/tiles_decorative_cd4c42dd.png',
  wall: 'assets/aistudio/wall_c6b570dc.png',
  wallCurve: 'assets/aistudio/wall_curve_d05b40ae.png',
  wallDamaged: 'assets/aistudio/wall_damaged_fc8b14e2.png',
  doorway: 'assets/aistudio/doorway_4a339c1e.png',
  doorOpen: 'assets/aistudio/door_open_adf05cdf.png',
  stairsDown: 'assets/aistudio/stairs_down_b578f72a.png',
  stairsDetail: 'assets/aistudio/stairs_down_detail_500d876e.png',
  innerRound: 'assets/aistudio/inner_round_6130c56e.png',

  // Ambientación del Coliseo (gradas, braseros, utilería)
  carpet: 'assets/aistudio/carpet_259b601c.png',
  campfire: 'assets/aistudio/campfire_cf645fe6.png',
  barrel: 'assets/aistudio/barrel_a39a2916.png',
  barrelsStacked: 'assets/aistudio/barrels_stacked_2f132bb1.png',
  crate: 'assets/aistudio/crate_dc07464d.png',
  chest: 'assets/aistudio/chest_1cacb049.png',
  chair: 'assets/aistudio/chair_30e326d3.png',
  dragon: 'assets/aistudio/dragon_9dbdf554.png',

  // Escudos
  shieldCurved: 'assets/aistudio/shield_curved_85c236db.png',
  shieldStraight: 'assets/aistudio/shield_straight_461f37c4.png',
} as const;

export const MEDIEVAL_AUDIO_ASSETS = {
  swingLight: 'assets/aistudio/Cuerpo_a_Cuerpo_PUNCH_A_pie__47686dc8.mp3',
  swingHeavy:
    'assets/aistudio/floraphonic-punch-5-166698_batazo_principal__3a6ff2e0.mp3',
  hitImpact: 'assets/aistudio/pwlpl-punch-impact-377293_e89338e0.mp3',
  hitHeavy:
    'assets/aistudio/floraphonic-punch-3-166696_batazo_final__81429463.mp3',
  shieldBlock: 'assets/aistudio/Esquive_Perfecto_661562fd.mp3',
  eliminated: 'assets/aistudio/Muerte_de_Invasores_4809e444.mp3',
  fanfare: 'assets/aistudio/universfield-level-up-chime-132474_5d329d70.mp3',
} as const;

export function getGladiatorBodyTextureKey(colorId: GladiatorColorId): string {
  return `med-glad-body-${colorId.toLowerCase()}`;
}

export function getGladiatorHandTextureKey(colorId: GladiatorColorId): string {
  return `med-glad-hand-${colorId.toLowerCase()}`;
}

export function getMedievalTextureKey(
  id: keyof typeof MEDIEVAL_IMAGE_ASSETS
): string {
  return `med-env-${id}`;
}

export function getMedievalAudioKey(
  id: keyof typeof MEDIEVAL_AUDIO_ASSETS
): string {
  return `med-sfx-${id}`;
}

export function preloadMedievalArenaAssets(scene: Phaser.Scene): void {
  // Reutilizar secuencias VFX existentes (swoosh, shield_hit, parry_holy, buff_up)
  preloadSpaceVfxAndMeteorAssets(scene);

  // Entorno y utilería del Coliseo
  for (const [id, relPath] of Object.entries(MEDIEVAL_IMAGE_ASSETS)) {
    const key = getMedievalTextureKey(id as keyof typeof MEDIEVAL_IMAGE_ASSETS);
    if (!scene.textures.exists(key)) {
      scene.load.image(key, resolvePublicAssetUrl(relPath));
    }
  }

  // Gladiadores (4 facciones de color + manos)
  for (const color of GLADIATOR_COLORS) {
    const bodyKey = getGladiatorBodyTextureKey(color.id);
    const handKey = getGladiatorHandTextureKey(color.id);
    if (!scene.textures.exists(bodyKey)) {
      scene.load.image(
        bodyKey,
        resolvePublicAssetUrl(color.bodyAssetPath.replace(/^\//, ''))
      );
    }
    if (!scene.textures.exists(handKey)) {
      scene.load.image(
        handKey,
        resolvePublicAssetUrl(color.handAssetPath.replace(/^\//, ''))
      );
    }
  }

  // Armas medievales del catálogo
  for (const weapon of MEDIEVAL_WEAPONS_CATALOG) {
    if (!scene.textures.exists(weapon.textureKey)) {
      scene.load.image(
        weapon.textureKey,
        resolvePublicAssetUrl(weapon.assetPath.replace(/^\//, ''))
      );
    }
  }

  // Audio cuerpo a cuerpo e impactos verificados
  for (const [id, relPath] of Object.entries(MEDIEVAL_AUDIO_ASSETS)) {
    const key = getMedievalAudioKey(id as keyof typeof MEDIEVAL_AUDIO_ASSETS);
    if (!scene.cache.audio.exists(key)) {
      scene.load.audio(key, resolvePublicAssetUrl(relPath));
    }
  }
}

export function ensureMedievalVfxAnimations(scene: Phaser.Scene): void {
  ensureSpaceVfxAnimations(scene);
}
