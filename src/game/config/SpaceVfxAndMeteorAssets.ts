import Phaser from 'phaser';
import {
  METEORITE_VARIANTS,
  METEORITE_VARIANT_BY_KEY,
  type MeteoriteVariantKey,
} from '../../../shared/config/MeteoriteConfig';
import { resolvePublicAssetUrl } from './UiAssetsConfig';

export interface FrameSequenceAssetSpec {
  readonly animKey: string;
  readonly frameRate: number;
  readonly repeat: number;
  readonly frames: readonly { readonly key: string; readonly path: string }[];
}

export const BUFF_UP_VFX_SPEC: FrameSequenceAssetSpec = {
  animKey: 'vfx-anim-buff-up',
  frameRate: 22,
  repeat: 0,
  frames: [
    { key: 'vfx-buff-up-00', path: 'assets/aistudio/buff_up_00_747af8f9.png' },
    { key: 'vfx-buff-up-01', path: 'assets/aistudio/buff_up_01_8df8a4f4.png' },
    { key: 'vfx-buff-up-02', path: 'assets/aistudio/buff_up_02_b91debbd.png' },
    { key: 'vfx-buff-up-03', path: 'assets/aistudio/buff_up_03_24192668.png' },
    { key: 'vfx-buff-up-04', path: 'assets/aistudio/buff_up_04_212d5c84.png' },
    { key: 'vfx-buff-up-05', path: 'assets/aistudio/buff_up_05_9d7db8aa.png' },
    { key: 'vfx-buff-up-06', path: 'assets/aistudio/buff_up_06_6d853bfe.png' },
    { key: 'vfx-buff-up-07', path: 'assets/aistudio/buff_up_07_07d1f82a.png' },
    { key: 'vfx-buff-up-08', path: 'assets/aistudio/buff_up_08_48b1e8b2.png' },
    { key: 'vfx-buff-up-09', path: 'assets/aistudio/buff_up_09_e7627f5c.png' },
    { key: 'vfx-buff-up-10', path: 'assets/aistudio/buff_up_10_f9ea34cb.png' },
    { key: 'vfx-buff-up-11', path: 'assets/aistudio/buff_up_11_4aa02dd3.png' },
    { key: 'vfx-buff-up-12', path: 'assets/aistudio/buff_up_12_7dba839d.png' },
    { key: 'vfx-buff-up-13', path: 'assets/aistudio/buff_up_13_698fcc9f.png' },
    { key: 'vfx-buff-up-14', path: 'assets/aistudio/buff_up_14_0223b8fa.png' },
    { key: 'vfx-buff-up-15', path: 'assets/aistudio/buff_up_15_f8d90717.png' },
    { key: 'vfx-buff-up-16', path: 'assets/aistudio/buff_up_16_14548277.png' },
    { key: 'vfx-buff-up-17', path: 'assets/aistudio/buff_up_17_12ac98cb.png' },
  ],
};

export const PARRY_HOLY_VFX_SPEC: FrameSequenceAssetSpec = {
  animKey: 'vfx-anim-parry-holy',
  frameRate: 18,
  repeat: 0,
  frames: [
    {
      key: 'vfx-parry-holy-00',
      path: 'assets/aistudio/hit_parry_holy_00_2f699e3e.png',
    },
    {
      key: 'vfx-parry-holy-01',
      path: 'assets/aistudio/hit_parry_holy_01_9247a505.png',
    },
    {
      key: 'vfx-parry-holy-02',
      path: 'assets/aistudio/hit_parry_holy_02_45a5225b.png',
    },
    {
      key: 'vfx-parry-holy-04',
      path: 'assets/aistudio/hit_parry_holy_04_1ff194f0.png',
    },
  ],
};

export const SHIELD_HIT_VFX_SPEC: FrameSequenceAssetSpec = {
  animKey: 'vfx-anim-shield-hit',
  frameRate: 28,
  repeat: 0,
  frames: [
    {
      key: 'vfx-shield-hit-00',
      path: 'assets/aistudio/shield_hit_00_1c5eae9c.png',
    },
    {
      key: 'vfx-shield-hit-01',
      path: 'assets/aistudio/shield_hit_01_b591ca88.png',
    },
    {
      key: 'vfx-shield-hit-02',
      path: 'assets/aistudio/shield_hit_02_2cdcb3c2.png',
    },
    {
      key: 'vfx-shield-hit-03',
      path: 'assets/aistudio/shield_hit_03_9672a6f5.png',
    },
    {
      key: 'vfx-shield-hit-04',
      path: 'assets/aistudio/shield_hit_04_81291d5b.png',
    },
    {
      key: 'vfx-shield-hit-05',
      path: 'assets/aistudio/shield_hit_05_a676b46f.png',
    },
    {
      key: 'vfx-shield-hit-06',
      path: 'assets/aistudio/shield_hit_06_ff35e252.png',
    },
    {
      key: 'vfx-shield-hit-07',
      path: 'assets/aistudio/shield_hit_07_39668cbc.png',
    },
    {
      key: 'vfx-shield-hit-08',
      path: 'assets/aistudio/shield_hit_08_14774ad5.png',
    },
    {
      key: 'vfx-shield-hit-09',
      path: 'assets/aistudio/shield_hit_09_62a519c0.png',
    },
    {
      key: 'vfx-shield-hit-10',
      path: 'assets/aistudio/shield_hit_10_771c5d60.png',
    },
    {
      key: 'vfx-shield-hit-11',
      path: 'assets/aistudio/shield_hit_11_c78a9fce.png',
    },
    {
      key: 'vfx-shield-hit-12',
      path: 'assets/aistudio/shield_hit_12_5a14012f.png',
    },
    {
      key: 'vfx-shield-hit-13',
      path: 'assets/aistudio/shield_hit_13_73c4fb95.png',
    },
    {
      key: 'vfx-shield-hit-14',
      path: 'assets/aistudio/shield_hit_14_f281b91e.png',
    },
    {
      key: 'vfx-shield-hit-15',
      path: 'assets/aistudio/shield_hit_15_bc5ec1e6.png',
    },
    {
      key: 'vfx-shield-hit-16',
      path: 'assets/aistudio/shield_hit_16_eca1649d.png',
    },
    {
      key: 'vfx-shield-hit-17',
      path: 'assets/aistudio/shield_hit_17_26ea909a.png',
    },
  ],
};

export const PUNCH_SWOOSH_VFX_SPEC: FrameSequenceAssetSpec = {
  animKey: 'vfx-anim-punch-swoosh',
  frameRate: 30,
  repeat: 0,
  frames: [
    {
      key: 'vfx-punch-swoosh-00',
      path: 'assets/aistudio/punch_swoosh_00_12318104.png',
    },
    {
      key: 'vfx-punch-swoosh-01',
      path: 'assets/aistudio/punch_swoosh_01_4483c538.png',
    },
    {
      key: 'vfx-punch-swoosh-02',
      path: 'assets/aistudio/punch_swoosh_02_f2e6c214.png',
    },
    {
      key: 'vfx-punch-swoosh-03',
      path: 'assets/aistudio/punch_swoosh_03_69a8bf5b.png',
    },
    {
      key: 'vfx-punch-swoosh-04',
      path: 'assets/aistudio/punch_swoosh_04_00dc5cb5.png',
    },
    {
      key: 'vfx-punch-swoosh-05',
      path: 'assets/aistudio/punch_swoosh_05_fab88d7f.png',
    },
    {
      key: 'vfx-punch-swoosh-06',
      path: 'assets/aistudio/punch_swoosh_06_ccb514b0.png',
    },
    {
      key: 'vfx-punch-swoosh-07',
      path: 'assets/aistudio/punch_swoosh_07_2a62e7e8.png',
    },
    {
      key: 'vfx-punch-swoosh-08',
      path: 'assets/aistudio/punch_swoosh_08_a275976d.png',
    },
    {
      key: 'vfx-punch-swoosh-09',
      path: 'assets/aistudio/punch_swoosh_09_02fb4e2a.png',
    },
    {
      key: 'vfx-punch-swoosh-10',
      path: 'assets/aistudio/punch_swoosh_10_e03fa7c4.png',
    },
    {
      key: 'vfx-punch-swoosh-11',
      path: 'assets/aistudio/punch_swoosh_11_a640900e.png',
    },
    {
      key: 'vfx-punch-swoosh-12',
      path: 'assets/aistudio/punch_swoosh_12_10a23b01.png',
    },
    {
      key: 'vfx-punch-swoosh-13',
      path: 'assets/aistudio/punch_swoosh_13_0f0ff5c6.png',
    },
    {
      key: 'vfx-punch-swoosh-14',
      path: 'assets/aistudio/punch_swoosh_14_c651de36.png',
    },
    {
      key: 'vfx-punch-swoosh-15',
      path: 'assets/aistudio/punch_swoosh_15_1f28f72c.png',
    },
  ],
};

export interface ShipDamageOverlayAssetSpec {
  readonly shipGroup: 1 | 2 | 3;
  readonly stage: 1 | 2 | 3;
  readonly key: string;
  readonly path: string;
}

export const SHIP_DAMAGE_OVERLAY_ASSETS: readonly ShipDamageOverlayAssetSpec[] = [
  {
    shipGroup: 1,
    stage: 1,
    key: 'ship-dmg-1-1',
    path: 'assets/aistudio/playerShip1_damage1_40f5514a.png',
  },
  {
    shipGroup: 1,
    stage: 2,
    key: 'ship-dmg-1-2',
    path: 'assets/aistudio/playerShip1_damage2_9601bbf4.png',
  },
  {
    shipGroup: 1,
    stage: 3,
    key: 'ship-dmg-1-3',
    path: 'assets/aistudio/playerShip1_damage3_0b5e9608.png',
  },
  {
    shipGroup: 2,
    stage: 1,
    key: 'ship-dmg-2-1',
    path: 'assets/aistudio/playerShip2_damage1_bafd0c63.png',
  },
  {
    shipGroup: 2,
    stage: 2,
    key: 'ship-dmg-2-2',
    path: 'assets/aistudio/playerShip2_damage2_5f55f427.png',
  },
  {
    shipGroup: 2,
    stage: 3,
    key: 'ship-dmg-2-3',
    path: 'assets/aistudio/playerShip2_damage3_9495bd2a.png',
  },
  {
    shipGroup: 3,
    stage: 1,
    key: 'ship-dmg-3-1',
    path: 'assets/aistudio/playerShip3_damage1_9087dde2.png',
  },
  {
    shipGroup: 3,
    stage: 2,
    key: 'ship-dmg-3-2',
    path: 'assets/aistudio/playerShip3_damage2_34d1a20c.png',
  },
  {
    shipGroup: 3,
    stage: 3,
    key: 'ship-dmg-3-3',
    path: 'assets/aistudio/playerShip3_damage3_6b33b2f5.png',
  },
];

const ALL_VFX_SEQUENCES: readonly FrameSequenceAssetSpec[] = [
  BUFF_UP_VFX_SPEC,
  PARRY_HOLY_VFX_SPEC,
  SHIELD_HIT_VFX_SPEC,
  PUNCH_SWOOSH_VFX_SPEC,
];

/**
 * Precarga en `Phaser.Scene.preload()` los 85 nuevos sprites (buff_up, hit_parry_holy,
 * shield_hit, punch_swoosh, 20 meteoritos y 9 capas de daño de casco) usando rutas
 * compatibles con Vite dev, producción raíz y GitHub Pages (`base: './'`).
 */
export function preloadSpaceVfxAndMeteorAssets(scene: Phaser.Scene): void {
  for (const seq of ALL_VFX_SEQUENCES) {
    for (const frame of seq.frames) {
      if (!scene.textures.exists(frame.key)) {
        scene.load.image(frame.key, resolvePublicAssetUrl(frame.path));
      }
    }
  }

  for (const meteor of METEORITE_VARIANTS) {
    if (!scene.textures.exists(meteor.textureKey)) {
      scene.load.image(meteor.textureKey, resolvePublicAssetUrl(meteor.assetPath));
    }
  }

  for (const dmg of SHIP_DAMAGE_OVERLAY_ASSETS) {
    if (!scene.textures.exists(dmg.key)) {
      scene.load.image(dmg.key, resolvePublicAssetUrl(dmg.path));
    }
  }
}

/**
 * Registra de forma idempotente todas las animaciones de VFX y aplica filtrado pixel-art NEAREST.
 */
export function ensureSpaceVfxAnimations(scene: Phaser.Scene): void {
  for (const seq of ALL_VFX_SEQUENCES) {
    let allLoaded = true;
    for (const frame of seq.frames) {
      if (!scene.textures.exists(frame.key)) {
        allLoaded = false;
        break;
      }
      scene.textures.get(frame.key).setFilter(Phaser.Textures.FilterMode.NEAREST);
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

export function getMeteoriteTextureKey(variantKey: string): string {
  const found = METEORITE_VARIANT_BY_KEY[variantKey as MeteoriteVariantKey];
  return found ? found.textureKey : METEORITE_VARIANTS[0].textureKey;
}

export function getShipDamageOverlayTextureKey(
  shipGroup: 1 | 2 | 3,
  hpRatio: number
): string | null {
  if (!Number.isFinite(hpRatio) || hpRatio >= 0.72 || hpRatio <= 0) {
    return null;
  }
  const stage: 1 | 2 | 3 = hpRatio < 0.28 ? 3 : hpRatio < 0.5 ? 2 : 1;
  return `ship-dmg-${shipGroup}-${stage}`;
}

/**
 * Reproduce la animación pixel-art `buff_up` (18 frames) centrada sobre un tanque al evolucionar.
 * Si se pasa `followContainer`, la animación acompaña suavemente al tanque en movimiento.
 */
export function playEvolutionBuffUpVfx(
  scene: Phaser.Scene,
  x: number,
  y: number,
  options?: {
    scale?: number;
    depth?: number;
    followContainer?: Phaser.GameObjects.Container;
  }
): Phaser.GameObjects.Sprite | null {
  ensureSpaceVfxAnimations(scene);
  if (!scene.anims.exists(BUFF_UP_VFX_SPEC.animKey)) return null;

  const firstKey = BUFF_UP_VFX_SPEC.frames[0].key;
  if (!scene.textures.exists(firstKey)) return null;

  const scale = options?.scale ?? 1.25;
  const follow = options?.followContainer;

  const sprite = scene.add.sprite(
    follow ? 0 : x,
    follow ? -12 : y - 12,
    firstKey
  );
  sprite.setOrigin(0.5, 0.58);
  sprite.setScale(scale);
  sprite.setBlendMode(Phaser.BlendModes.ADD);

  if (follow && follow.active) {
    follow.add(sprite);
  } else {
    sprite.setDepth(options?.depth ?? 34);
  }

  sprite.once(Phaser.Animations.Events.ANIMATION_COMPLETE, () => {
    if (sprite.active) {
      sprite.destroy();
    }
  });
  sprite.play(BUFF_UP_VFX_SPEC.animKey);
  return sprite;
}

/**
 * Reproduce la estrella dorada `hit_parry_holy` (4 frames) al lograr un parry / desvío láser perfecto.
 */
export function playParryHolyVfx(
  scene: Phaser.Scene,
  x: number,
  y: number,
  options?: { scale?: number; depth?: number }
): Phaser.GameObjects.Sprite | null {
  ensureSpaceVfxAnimations(scene);
  if (!scene.anims.exists(PARRY_HOLY_VFX_SPEC.animKey)) return null;

  const firstKey = PARRY_HOLY_VFX_SPEC.frames[0].key;
  if (!scene.textures.exists(firstKey)) return null;

  const sprite = scene.add.sprite(x, y, firstKey);
  sprite.setOrigin(0.5, 0.5);
  sprite.setScale(options?.scale ?? 2.2);
  sprite.setDepth(options?.depth ?? 35);
  sprite.setBlendMode(Phaser.BlendModes.ADD);

  sprite.once(Phaser.Animations.Events.ANIMATION_COMPLETE, () => {
    if (sprite.active) {
      sprite.destroy();
    }
  });
  sprite.play(PARRY_HOLY_VFX_SPEC.animKey);
  return sprite;
}

/**
 * Reproduce la onda hexagonal `shield_hit` (18 frames) cuando un escudo absorbe daño.
 */
export function playShieldHitVfx(
  scene: Phaser.Scene,
  x: number,
  y: number,
  options?: { scale?: number; depth?: number; tint?: number }
): Phaser.GameObjects.Sprite | null {
  ensureSpaceVfxAnimations(scene);
  if (!scene.anims.exists(SHIELD_HIT_VFX_SPEC.animKey)) return null;

  const firstKey = SHIELD_HIT_VFX_SPEC.frames[0].key;
  if (!scene.textures.exists(firstKey)) return null;

  const sprite = scene.add.sprite(x, y, firstKey);
  sprite.setOrigin(0.5, 0.5);
  sprite.setScale(options?.scale ?? 1.15);
  sprite.setDepth(options?.depth ?? 33);
  sprite.setBlendMode(Phaser.BlendModes.ADD);
  if (typeof options?.tint === 'number') {
    sprite.setTint(options.tint);
  }

  sprite.once(Phaser.Animations.Events.ANIMATION_COMPLETE, () => {
    if (sprite.active) {
      sprite.destroy();
    }
  });
  sprite.play(SHIELD_HIT_VFX_SPEC.animKey);
  return sprite;
}

/**
 * Reproduce el arco direccional `punch_swoosh` (16 frames) para golpes cuerpo a cuerpo del piloto.
 */
export function playPunchSwooshVfx(
  scene: Phaser.Scene,
  x: number,
  y: number,
  angleRad: number,
  options?: { scale?: number; depth?: number; offsetPx?: number }
): Phaser.GameObjects.Sprite | null {
  ensureSpaceVfxAnimations(scene);
  if (!scene.anims.exists(PUNCH_SWOOSH_VFX_SPEC.animKey)) return null;

  const firstKey = PUNCH_SWOOSH_VFX_SPEC.frames[0].key;
  if (!scene.textures.exists(firstKey)) return null;

  const offsetPx = options?.offsetPx ?? 24;
  const sprite = scene.add.sprite(
    x + Math.cos(angleRad) * offsetPx,
    y + Math.sin(angleRad) * offsetPx,
    firstKey
  );
  sprite.setOrigin(0.5, 0.5);
  sprite.setRotation(angleRad);
  sprite.setScale(options?.scale ?? 1.45);
  sprite.setDepth(options?.depth ?? 33);
  sprite.setBlendMode(Phaser.BlendModes.ADD);

  sprite.once(Phaser.Animations.Events.ANIMATION_COMPLETE, () => {
    if (sprite.active) {
      sprite.destroy();
    }
  });
  sprite.play(PUNCH_SWOOSH_VFX_SPEC.animKey);
  return sprite;
}
