import Phaser from 'phaser';
import {
  GLADIATOR_COLORS,
  MEDIEVAL_WEAPONS_CATALOG,
  type GladiatorColorId,
} from '../../../shared/config/MedievalArenaConfig';
import {
  BUFF_UP_VFX_SPEC,
  PARRY_HOLY_VFX_SPEC,
  PUNCH_SWOOSH_VFX_SPEC,
  SHIELD_HIT_VFX_SPEC,
  ensureSpaceVfxAnimations,
  preloadSpaceVfxAndMeteorAssets,
  type FrameSequenceAssetSpec,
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

  // Arco y Flecha (estado en reposo, tensado y proyectil)
  weaponBowIdle: 'assets/aistudio/weapon_bow_e27c40d9.png',
  weaponBowDrawn: 'assets/aistudio/weapon_bow_arrow_5dfe0bd8.png',
  weaponArrow: 'assets/aistudio/weapon_arrow_952de888.png',
} as const;

export const MEDIEVAL_AUDIO_ASSETS = {
  // Base física para maza / impactos contundentes y eventos generales
  swingLight: 'assets/aistudio/Cuerpo_a_Cuerpo_PUNCH_A_pie__47686dc8.mp3',
  swingHeavy:
    'assets/aistudio/floraphonic-punch-5-166698_batazo_principal__3a6ff2e0.mp3',
  hitImpact: 'assets/aistudio/pwlpl-punch-impact-377293_e89338e0.mp3',
  hitHeavy:
    'assets/aistudio/floraphonic-punch-3-166696_batazo_final__81429463.mp3',
  eliminated: 'assets/aistudio/Muerte_de_Invasores_4809e444.mp3',
  fanfare: 'assets/aistudio/universfield-level-up-chime-132474_5d329d70.mp3',

  // 12 sonidos auténticos de Arena Medieval (armas, cortes, escudo, parries e inicio)
  swordNormal: 'assets/aistudio/ataque_normal__Espada_de_Acero__70003ad6.mp3',
  swordHeavy: 'assets/aistudio/Ataque_fuerte__Espada_de_Acero__610719fe.mp3',
  swordSpecial:
    'assets/aistudio/Habilidad_Especial__Espada_de_Acero__2e4742e1.mp3',
  bladeCut: 'assets/aistudio/corte_e026bc6d.mp3',
  daggerNormal: 'assets/aistudio/sonido_de_peque_os_cuchillos_4dd5d6b2.mp3',
  daggerHeavy: 'assets/aistudio/golpe_fuerte__Daga__9df16fed.mp3',
  daggerParry:
    'assets/aistudio/Daga_de_Gladiador___devio_o_parry__acc8500e.mp3',
  swordParry:
    'assets/aistudio/dragon-studio-sword-clashhit-393837_devio_o_parry__c5853618.mp3',
  shieldBlock: 'assets/aistudio/Shield_Sonud_c7028380.mp3',
  spearNormal: 'assets/aistudio/swing__Lanza_Basica__4dd5d6b2.mp3',
  spearHeavy: 'assets/aistudio/Golpe_fuerte__Lanza_Basica__5f104f1e.mp3',
  combatStartHorn: 'assets/aistudio/sound_inicio_de_combate_48f20230.mp3',
} as const;

// ============================================================================
// INVENTARIO VERIFICADO DE VFX DE COMBATE MEDIEVAL (49 FRAMES `rogue_skill*`)
// Todos inspeccionados: PNG RGBA individuales con transparencia alfa real.
// Ordenados estrictamente por número de frame (1..N).
// ============================================================================

/**
 * `rogue_skill1` (9 frames, 128×128 RGBA):
 * Corte creciente curvo con estela energética y gotas de chispa.
 * Uso: Slash Effects / Weapon Trails (tintable por arma y espejable en combos).
 */
export const ROGUE_CRESCENT_SLASH_VFX_SPEC: FrameSequenceAssetSpec = {
  animKey: 'med-vfx-crescent-slash',
  frameRate: 28,
  repeat: 0,
  frames: [
    {
      key: 'med-vfx-rogue-s1-f1',
      path: 'assets/aistudio/rogue_skill1_frame1_0348fe45.png',
    },
    {
      key: 'med-vfx-rogue-s1-f2',
      path: 'assets/aistudio/rogue_skill1_frame2_8a7118d0.png',
    },
    {
      key: 'med-vfx-rogue-s1-f3',
      path: 'assets/aistudio/rogue_skill1_frame3_4d6bb67d.png',
    },
    {
      key: 'med-vfx-rogue-s1-f4',
      path: 'assets/aistudio/rogue_skill1_frame4_95716a57.png',
    },
    {
      key: 'med-vfx-rogue-s1-f5',
      path: 'assets/aistudio/rogue_skill1_frame5_05a6a0da.png',
    },
    {
      key: 'med-vfx-rogue-s1-f6',
      path: 'assets/aistudio/rogue_skill1_frame6_74051782.png',
    },
    {
      key: 'med-vfx-rogue-s1-f7',
      path: 'assets/aistudio/rogue_skill1_frame7_0e763bb7.png',
    },
    {
      key: 'med-vfx-rogue-s1-f8',
      path: 'assets/aistudio/rogue_skill1_frame8_102ab4ed.png',
    },
    {
      key: 'med-vfx-rogue-s1-f9',
      path: 'assets/aistudio/rogue_skill1_frame9_1a584754.png',
    },
  ],
};

/**
 * `rogue_skill2` (6 frames, 192×128 RGBA):
 * Barrido amplio multi-cinta con destello estelar carmesí en el pico (frame 3).
 * Uso: Heavy Slash / Wide Sweep Effects (Mandoble, Hacha, Alabarda, remate de combos).
 */
export const ROGUE_WIDE_SWEEP_VFX_SPEC: FrameSequenceAssetSpec = {
  animKey: 'med-vfx-wide-sweep',
  frameRate: 22,
  repeat: 0,
  frames: [
    {
      key: 'med-vfx-rogue-s2-f1',
      path: 'assets/aistudio/rogue_skill2_frame1_3a5812c3.png',
    },
    {
      key: 'med-vfx-rogue-s2-f2',
      path: 'assets/aistudio/rogue_skill2_frame2_f0f6cc64.png',
    },
    {
      key: 'med-vfx-rogue-s2-f3',
      path: 'assets/aistudio/rogue_skill2_frame3_27eda429.png',
    },
    {
      key: 'med-vfx-rogue-s2-f4',
      path: 'assets/aistudio/rogue_skill2_frame4_93f4e1ab.png',
    },
    {
      key: 'med-vfx-rogue-s2-f5',
      path: 'assets/aistudio/rogue_skill2_frame5_3bbb7f81.png',
    },
    {
      key: 'med-vfx-rogue-s2-f6',
      path: 'assets/aistudio/rogue_skill2_frame6_76dd8d68.png',
    },
  ],
};

/**
 * `rogue_skill3` (9 frames, 128×128 RGBA):
 * Doble corte cruzado en X veloz seguido de contracorte vertical.
 * Uso: Daga (corte cruzado / golpe doble / ráfaga), Espada (secuencia especial) e impacto de cortes múltiples.
 */
export const ROGUE_CROSS_SLASH_VFX_SPEC: FrameSequenceAssetSpec = {
  animKey: 'med-vfx-cross-slash',
  frameRate: 30,
  repeat: 0,
  frames: [
    {
      key: 'med-vfx-rogue-s3-f1',
      path: 'assets/aistudio/rogue_skill3_frame1_25b642a9.png',
    },
    {
      key: 'med-vfx-rogue-s3-f2',
      path: 'assets/aistudio/rogue_skill3_frame2_1501647c.png',
    },
    {
      key: 'med-vfx-rogue-s3-f3',
      path: 'assets/aistudio/rogue_skill3_frame3_4fc44b37.png',
    },
    {
      key: 'med-vfx-rogue-s3-f4',
      path: 'assets/aistudio/rogue_skill3_frame4_0609af44.png',
    },
    {
      key: 'med-vfx-rogue-s3-f5',
      path: 'assets/aistudio/rogue_skill3_frame5_5d9dfa77.png',
    },
    {
      key: 'med-vfx-rogue-s3-f6',
      path: 'assets/aistudio/rogue_skill3_frame6_d05dca6f.png',
    },
    {
      key: 'med-vfx-rogue-s3-f7',
      path: 'assets/aistudio/rogue_skill3_frame7_61e25cce.png',
    },
    {
      key: 'med-vfx-rogue-s3-f8',
      path: 'assets/aistudio/rogue_skill3_frame8_68f5ae46.png',
    },
    {
      key: 'med-vfx-rogue-s3-f9',
      path: 'assets/aistudio/rogue_skill3_frame9_14c79308.png',
    },
  ],
};

/**
 * `rogue_skill4` (8 frames, 192×128 RGBA):
 * Cono direccional de estocada perforante con anillo de onda expansiva y estallido frontal.
 * Uso: Thrust Effects (Lanza, Alabarda, Daga), Disparo Perforante de Arco y estocadas especiales.
 */
export const ROGUE_THRUST_PIERCE_VFX_SPEC: FrameSequenceAssetSpec = {
  animKey: 'med-vfx-thrust-pierce',
  frameRate: 26,
  repeat: 0,
  frames: [
    {
      key: 'med-vfx-rogue-s4-f1',
      path: 'assets/aistudio/rogue_skill4_frame1_de9e4793.png',
    },
    {
      key: 'med-vfx-rogue-s4-f2',
      path: 'assets/aistudio/rogue_skill4_frame2_c8aa04e2.png',
    },
    {
      key: 'med-vfx-rogue-s4-f3',
      path: 'assets/aistudio/rogue_skill4_frame3_03eb0def.png',
    },
    {
      key: 'med-vfx-rogue-s4-f4',
      path: 'assets/aistudio/rogue_skill4_frame4_b191dee5.png',
    },
    {
      key: 'med-vfx-rogue-s4-f5',
      path: 'assets/aistudio/rogue_skill4_frame5_c803de61.png',
    },
    {
      key: 'med-vfx-rogue-s4-f6',
      path: 'assets/aistudio/rogue_skill4_frame6_4700986b.png',
    },
    {
      key: 'med-vfx-rogue-s4-f7',
      path: 'assets/aistudio/rogue_skill4_frame7_dcca5186.png',
    },
    {
      key: 'med-vfx-rogue-s4-f8',
      path: 'assets/aistudio/rogue_skill4_frame8_72586e64.png',
    },
  ],
};

/**
 * `rogue_skill5` (17 frames, 192×128 RGBA):
 * Secuencia completa: carga energética (f1–f7) -> descenso fulminante (f8–f9) -> explosión de impacto (f10–f17).
 * Uso: Habilidades Especiales de impacto contundente (Maza Sísmica, Hacha Demoledora, Juicio del Coliseo).
 */
export const ROGUE_SLAM_IMPACT_VFX_SPEC: FrameSequenceAssetSpec = {
  animKey: 'med-vfx-slam-impact',
  frameRate: 28,
  repeat: 0,
  frames: [
    {
      key: 'med-vfx-rogue-s5-f1',
      path: 'assets/aistudio/rogue_skill5_frame1_46241644.png',
    },
    {
      key: 'med-vfx-rogue-s5-f2',
      path: 'assets/aistudio/rogue_skill5_frame2_6d875361.png',
    },
    {
      key: 'med-vfx-rogue-s5-f3',
      path: 'assets/aistudio/rogue_skill5_frame3_152d8c72.png',
    },
    {
      key: 'med-vfx-rogue-s5-f4',
      path: 'assets/aistudio/rogue_skill5_frame4_b851e464.png',
    },
    {
      key: 'med-vfx-rogue-s5-f5',
      path: 'assets/aistudio/rogue_skill5_frame5_fea9fcf5.png',
    },
    {
      key: 'med-vfx-rogue-s5-f6',
      path: 'assets/aistudio/rogue_skill5_frame6_4c0a0c9f.png',
    },
    {
      key: 'med-vfx-rogue-s5-f7',
      path: 'assets/aistudio/rogue_skill5_frame7_fddc26bf.png',
    },
    {
      key: 'med-vfx-rogue-s5-f8',
      path: 'assets/aistudio/rogue_skill5_frame8_35e3a8c4.png',
    },
    {
      key: 'med-vfx-rogue-s5-f9',
      path: 'assets/aistudio/rogue_skill5_frame9_2666aa0d.png',
    },
    {
      key: 'med-vfx-rogue-s5-f10',
      path: 'assets/aistudio/rogue_skill5_frame10_dcf1b0bd.png',
    },
    {
      key: 'med-vfx-rogue-s5-f11',
      path: 'assets/aistudio/rogue_skill5_frame11_3ec8955a.png',
    },
    {
      key: 'med-vfx-rogue-s5-f12',
      path: 'assets/aistudio/rogue_skill5_frame12_15e44514.png',
    },
    {
      key: 'med-vfx-rogue-s5-f13',
      path: 'assets/aistudio/rogue_skill5_frame13_f8259fb3.png',
    },
    {
      key: 'med-vfx-rogue-s5-f14',
      path: 'assets/aistudio/rogue_skill5_frame14_72422927.png',
    },
    {
      key: 'med-vfx-rogue-s5-f15',
      path: 'assets/aistudio/rogue_skill5_frame15_cbdd6d51.png',
    },
    {
      key: 'med-vfx-rogue-s5-f16',
      path: 'assets/aistudio/rogue_skill5_frame16_b3128e78.png',
    },
    {
      key: 'med-vfx-rogue-s5-f17',
      path: 'assets/aistudio/rogue_skill5_frame17_880de39f.png',
    },
  ],
};

/**
 * Sub-secuencia limpia reutilizando frames 1–7 de `rogue_skill5` (carga energética):
 * Uso: Preparación de ataques fuertes/especiales y tensión completa del Arco de Cazador.
 */
export const ROGUE_ENERGY_CHARGE_VFX_SPEC: FrameSequenceAssetSpec = {
  animKey: 'med-vfx-energy-charge',
  frameRate: 18,
  repeat: -1,
  frames: ROGUE_SLAM_IMPACT_VFX_SPEC.frames.slice(0, 7),
};

/**
 * Sub-secuencia limpia reutilizando frames 10–17 de `rogue_skill5` (estallido de impacto):
 * Uso: Impactos confirmados de ataques fuertes/especiales (`HIT_LANDED`).
 */
export const ROGUE_HEAVY_HIT_BURST_VFX_SPEC: FrameSequenceAssetSpec = {
  animKey: 'med-vfx-heavy-hit-burst',
  frameRate: 30,
  repeat: 0,
  frames: ROGUE_SLAM_IMPACT_VFX_SPEC.frames.slice(9, 17),
};

/** Las 5 secuencias base (49 archivos PNG únicos) provistas para Arena Medieval */
export const MEDIEVAL_ROGUE_BASE_VFX_SEQUENCES: readonly FrameSequenceAssetSpec[] = [
  ROGUE_CRESCENT_SLASH_VFX_SPEC,
  ROGUE_WIDE_SWEEP_VFX_SPEC,
  ROGUE_CROSS_SLASH_VFX_SPEC,
  ROGUE_THRUST_PIERCE_VFX_SPEC,
  ROGUE_SLAM_IMPACT_VFX_SPEC,
];

/** Todas las animaciones VFX medievales registradas en Phaser (5 base + 2 sub-secuencias) */
export const MEDIEVAL_ALL_CUSTOM_VFX_SEQUENCES: readonly FrameSequenceAssetSpec[] = [
  ...MEDIEVAL_ROGUE_BASE_VFX_SEQUENCES,
  ROGUE_ENERGY_CHARGE_VFX_SPEC,
  ROGUE_HEAVY_HIT_BURST_VFX_SPEC,
];

/** Inventario completo de secuencias VFX disponibles en Arena Medieval (nuevas + existentes verificadas) */
export const MEDIEVAL_VERIFIED_VFX_CATALOG = {
  crescentSlash: ROGUE_CRESCENT_SLASH_VFX_SPEC,
  wideSweep: ROGUE_WIDE_SWEEP_VFX_SPEC,
  crossSlash: ROGUE_CROSS_SLASH_VFX_SPEC,
  thrustPierce: ROGUE_THRUST_PIERCE_VFX_SPEC,
  slamImpact: ROGUE_SLAM_IMPACT_VFX_SPEC,
  energyCharge: ROGUE_ENERGY_CHARGE_VFX_SPEC,
  heavyHitBurst: ROGUE_HEAVY_HIT_BURST_VFX_SPEC,
  punchSwoosh: PUNCH_SWOOSH_VFX_SPEC,
  shieldHit: SHIELD_HIT_VFX_SPEC,
  parryHoly: PARRY_HOLY_VFX_SPEC,
  buffUp: BUFF_UP_VFX_SPEC,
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
  // Reutilizar secuencias VFX existentes verificadas (swoosh, shield_hit, parry_holy, buff_up)
  preloadSpaceVfxAndMeteorAssets(scene);

  // Precargar los 49 frames verificados de `rogue_skill1..5` (sin duplicar texturas)
  for (const seq of MEDIEVAL_ROGUE_BASE_VFX_SEQUENCES) {
    for (const frame of seq.frames) {
      if (!scene.textures.exists(frame.key)) {
        scene.load.image(frame.key, resolvePublicAssetUrl(frame.path));
      }
    }
  }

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

  for (const seq of MEDIEVAL_ALL_CUSTOM_VFX_SEQUENCES) {
    let allLoaded = true;
    for (const frame of seq.frames) {
      if (!scene.textures.exists(frame.key)) {
        allLoaded = false;
        break;
      }
      scene.textures
        .get(frame.key)
        .setFilter(Phaser.Textures.FilterMode.NEAREST);
    }
    if (!allLoaded) continue;
    if (!scene.anims.exists(seq.animKey)) {
      scene.anims.create({
        key: seq.animKey,
        frames: seq.frames.map((f) => ({ key: f.key })),
        frameRate: seq.frameRate,
        repeat: seq.repeat,
      });
    }
  }
}
