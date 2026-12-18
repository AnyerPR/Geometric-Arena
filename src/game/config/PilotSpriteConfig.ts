import Phaser from 'phaser';
import { resolvePublicAssetUrl } from './UiAssetsConfig';

export type PilotSpriteSheetAction =
  | 'IDLE'
  | 'WALK'
  | 'RUN'
  | 'PUNCH'
  | 'JUMP'
  | 'HIT'
  | 'INTERACT'
  | 'ROTATE';

export interface PilotSpriteSheetSpec {
  readonly action: PilotSpriteSheetAction;
  readonly key: string;
  readonly path: string;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly cols: number;
  readonly rows: number;
  readonly frameRate: number;
  readonly repeat: number;
}

/**
 * Hojas de sprites 16×16 (celdas de 48×48 px, personaje apoyado en el borde inferior
 * de cada celda en y=32..47, x=18..29) para el piloto a pie de Geometric Arena.
 *
 * Distribución de filas en las hojas de 5 direcciones:
 * - Fila 0: Abajo (Sur, +Y)
 * - Fila 1: Abajo-Derecha (Sureste) -> flipX para Abajo-Izquierda
 * - Fila 2: Derecha (Este, +X)      -> flipX para Izquierda
 * - Fila 3: Arriba-Derecha (Noreste)-> flipX para Arriba-Izquierda
 * - Fila 4: Arriba (Norte, -Y)
 */
export const PILOT_SPRITE_SHEETS: Readonly<
  Record<PilotSpriteSheetAction, PilotSpriteSheetSpec>
> = {
  IDLE: {
    action: 'IDLE',
    key: 'pilot-sheet-idle',
    path: 'assets/aistudio/16x16_Idle-Sheet_59100af3.png',
    frameWidth: 48,
    frameHeight: 48,
    cols: 4,
    rows: 5,
    frameRate: 6,
    repeat: -1,
  },
  WALK: {
    action: 'WALK',
    key: 'pilot-sheet-walk',
    path: 'assets/aistudio/16x16_Walk-Sheet_011a1348.png',
    frameWidth: 48,
    frameHeight: 48,
    cols: 4,
    rows: 5,
    frameRate: 9,
    repeat: -1,
  },
  RUN: {
    action: 'RUN',
    key: 'pilot-sheet-run',
    path: 'assets/aistudio/16x16_Run-Sheet_d4165259.png',
    frameWidth: 48,
    frameHeight: 48,
    cols: 6,
    rows: 5,
    frameRate: 13,
    repeat: -1,
  },
  PUNCH: {
    action: 'PUNCH',
    key: 'pilot-sheet-punch',
    path: 'assets/aistudio/16x16_Punch-Sheet_9cd6622c.png',
    frameWidth: 48,
    frameHeight: 48,
    cols: 6,
    rows: 5,
    frameRate: 18,
    repeat: 0,
  },
  JUMP: {
    action: 'JUMP',
    key: 'pilot-sheet-jump',
    path: 'assets/aistudio/16x16_Jump-Sheet_7f3755b6.png',
    frameWidth: 48,
    frameHeight: 48,
    cols: 5,
    rows: 5,
    frameRate: 15,
    repeat: 0,
  },
  HIT: {
    action: 'HIT',
    key: 'pilot-sheet-hit',
    path: 'assets/aistudio/16x16_Hit-Sheet_f6ff25bb.png',
    frameWidth: 48,
    frameHeight: 48,
    cols: 7,
    rows: 5,
    frameRate: 16,
    repeat: 0,
  },
  INTERACT: {
    action: 'INTERACT',
    key: 'pilot-sheet-interact',
    path: 'assets/aistudio/16x16_Interact-Sheet_2445e90d.png',
    frameWidth: 48,
    frameHeight: 48,
    cols: 4,
    rows: 5,
    frameRate: 10,
    repeat: 0,
  },
  ROTATE: {
    action: 'ROTATE',
    key: 'pilot-sheet-rotate',
    path: 'assets/aistudio/16x16_Rotate-Sheet_df2b4a6f.png',
    frameWidth: 48,
    frameHeight: 48,
    cols: 8,
    rows: 1,
    frameRate: 22,
    repeat: -1,
  },
};

export const PILOT_SPRITE_RENDER_CONFIG = {
  /** Origen alineado con el torso/pies dentro de la celda 48×48 (bbox real y=32..47). */
  originX: 0.5,
  originY: 0.83,
  /** Escala pixel-art para que el personaje (12×16 px reales) iguale PILOT_RADIUS_PX (16 px). */
  scale: 2.5,
} as const;

export type PilotSpriteRow = 0 | 1 | 2 | 3 | 4;

export interface PilotSpriteDirection {
  readonly row: PilotSpriteRow;
  readonly flipX: boolean;
}

/**
 * Convierte un ángulo de apuntado/movimiento en radianes (sistema Phaser: 0=+X, +π/2=+Y)
 * en la fila de dirección (0..4) y espejo horizontal (`flipX`) para las 8 direcciones.
 */
export function angleRadToPilotSpriteDirection(
  angleRad: number
): PilotSpriteDirection {
  const safeAngle = Number.isFinite(angleRad) ? angleRad : Math.PI / 2;
  const rawSector = Math.round(safeAngle / (Math.PI / 4));
  const sector = ((rawSector % 8) + 8) % 8;

  switch (sector) {
    case 0: // Este (+X)
      return { row: 2, flipX: false };
    case 1: // Sureste (+X, +Y)
      return { row: 1, flipX: false };
    case 2: // Sur (+Y)
      return { row: 0, flipX: false };
    case 3: // Suroeste (-X, +Y)
      return { row: 1, flipX: true };
    case 4: // Oeste (-X)
      return { row: 2, flipX: true };
    case 5: // Noroeste (-X, -Y)
      return { row: 3, flipX: true };
    case 6: // Norte (-Y)
      return { row: 4, flipX: false };
    case 7: // Noreste (+X, -Y)
    default:
      return { row: 3, flipX: false };
  }
}

export function getPilotAnimKey(
  action: PilotSpriteSheetAction,
  row: PilotSpriteRow
): string {
  if (action === 'ROTATE') {
    return 'pilot-anim-rotate';
  }
  return `pilot-anim-${action.toLowerCase()}-r${row}`;
}

/**
 * Precarga todas las hojas de sprites del piloto en Phaser.Scene.preload().
 */
export function preloadPilotSpriteSheets(scene: Phaser.Scene): void {
  const specs = Object.values(PILOT_SPRITE_SHEETS);
  for (const spec of specs) {
    if (scene.textures.exists(spec.key)) {
      continue;
    }
    scene.load.spritesheet(spec.key, resolvePublicAssetUrl(spec.path), {
      frameWidth: spec.frameWidth,
      frameHeight: spec.frameHeight,
    });
  }
}

/**
 * Comprueba si las hojas principales del piloto ya están listas en TextureManager.
 */
export function arePilotSpriteSheetsLoaded(scene: Phaser.Scene): boolean {
  return (
    scene.textures.exists(PILOT_SPRITE_SHEETS.IDLE.key) &&
    scene.textures.exists(PILOT_SPRITE_SHEETS.WALK.key) &&
    scene.textures.exists(PILOT_SPRITE_SHEETS.RUN.key)
  );
}

/**
 * Configura filtrado pixel-art NEAREST y registra las animaciones direccionales
 * de forma idempotente en `scene.anims`.
 */
export function ensurePilotSpriteAnimations(scene: Phaser.Scene): boolean {
  if (!arePilotSpriteSheetsLoaded(scene)) {
    return false;
  }

  for (const spec of Object.values(PILOT_SPRITE_SHEETS)) {
    if (!scene.textures.exists(spec.key)) {
      continue;
    }

    // Pixel-art nítido sin desenfoque bilineal al escalar 2.5×
    const texture = scene.textures.get(spec.key);
    texture.setFilter(Phaser.Textures.FilterMode.NEAREST);

    if (spec.action === 'ROTATE') {
      const animKey = getPilotAnimKey('ROTATE', 0);
      if (!scene.anims.exists(animKey)) {
        scene.anims.create({
          key: animKey,
          frames: scene.anims.generateFrameNumbers(spec.key, {
            start: 0,
            end: spec.cols - 1,
          }),
          frameRate: spec.frameRate,
          repeat: spec.repeat,
        });
      }
      continue;
    }

    for (let row = 0; row < spec.rows; row++) {
      const typedRow = row as PilotSpriteRow;
      const animKey = getPilotAnimKey(spec.action, typedRow);
      if (scene.anims.exists(animKey)) {
        continue;
      }
      const start = row * spec.cols;
      const end = start + spec.cols - 1;
      scene.anims.create({
        key: animKey,
        frames: scene.anims.generateFrameNumbers(spec.key, {
          start,
          end,
        }),
        frameRate: spec.frameRate,
        repeat: spec.repeat,
      });
    }
  }

  return true;
}
