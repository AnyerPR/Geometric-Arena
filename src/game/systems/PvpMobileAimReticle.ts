import type Phaser from 'phaser';
import {
  PVP_AMMO_CONFIGS,
  PVP_ARENA_COVER_BLOCKS,
  PVP_ARENA_HEIGHT,
  PVP_ARENA_WIDTH,
  PVP_PLAYER_RADIUS,
  type PvpAmmoType,
} from '../../../shared/config/PvpConfig';

export type PvpMobileAimHitKind =
  | 'NONE'
  | 'WALL'
  | 'COVER'
  | 'METEORITE'
  | 'OPPONENT';

export interface PvpMobileAimCircleTarget {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface PvpMobileAimRayResult {
  originX: number;
  originY: number;
  endX: number;
  endY: number;
  distancePx: number;
  hitKind: PvpMobileAimHitKind;
  normalX: number;
  normalY: number;
  hasBounce: boolean;
  bounceEndX: number;
  bounceEndY: number;
}

export interface PvpMobileAimVisibilityParams {
  readonly runtimeMode: 'ONLINE' | 'CPU_TRAINING';
  readonly mobileReticleEnabled: boolean;
  readonly phase: string;
  readonly localShipAlive: boolean;
  readonly localShipInSafeZone?: boolean;
}

export interface PvpMobileAimDrawParams {
  readonly ray: PvpMobileAimRayResult;
  readonly aimAngle: number;
  readonly selectedAmmo: PvpAmmoType;
  readonly isAimingActively: boolean;
  readonly isFiring: boolean;
  readonly nowMs: number;
}

export const PVP_MOBILE_AIM_ACTIVE_RANGE_PX = 560;
export const PVP_MOBILE_AIM_IDLE_RANGE_PX = 250;
export const PVP_MOBILE_AIM_MUZZLE_OFFSET_PX = PVP_PLAYER_RADIUS + 14;
export const PVP_MOBILE_AIM_RICOCHET_PREVIEW_PX = 105;

/**
 * Regla estricta de visibilidad de la mira táctil de apuntado:
 *  - EXCLUSIVA para modo PVP Online 1 vs 1 de la Arena Clásica (`runtimeMode === 'ONLINE'`).
 *  - EXCLUSIVA para dispositivos móviles/táctiles (`mobileReticleEnabled === true`).
 *  - Nunca visible en PC/escritorio, ni en CPU Training, ni en pausa/menú, ni muerto/zona segura.
 */
export function shouldShowPvpMobileAimReticle(
  params: PvpMobileAimVisibilityParams
): boolean {
  return (
    params.runtimeMode === 'ONLINE' &&
    params.mobileReticleEnabled === true &&
    params.phase === 'IN_GAME' &&
    params.localShipAlive === true &&
    params.localShipInSafeZone !== true
  );
}

export function createPvpMobileAimRayScratch(): PvpMobileAimRayResult {
  return {
    originX: 0,
    originY: 0,
    endX: 0,
    endY: 0,
    distancePx: 0,
    hitKind: 'NONE',
    normalX: 0,
    normalY: 0,
    hasBounce: false,
    bounceEndX: 0,
    bounceEndY: 0,
  };
}

function intersectRayCircle(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  cx: number,
  cy: number,
  radius: number,
  maxT: number
): number {
  const fx = ox - cx;
  const fy = oy - cy;
  const b = fx * dx + fy * dy;
  const c = fx * fx + fy * fy - radius * radius;
  // Si el origen ya está dentro del círculo, ignorar para no bloquear el rayo en 0
  if (c <= 0) {
    return -1;
  }
  if (b > 0) {
    return -1;
  }
  const disc = b * b - c;
  if (disc < 0) {
    return -1;
  }
  const t = -b - Math.sqrt(disc);
  if (t > 0.5 && t < maxT) {
    return t;
  }
  return -1;
}

/**
 * Raycast táctico sin asignaciones en heap para la mira móvil del PVP Online 1 vs 1.
 * Puramente visual (guía de apuntado manual): NO modifica el ángulo ni realiza auto-apuntado.
 */
export function computePvpMobileAimRay(
  shipX: number,
  shipY: number,
  aimAngle: number,
  maxRangePx: number,
  selectedAmmo: PvpAmmoType,
  meteorites: readonly PvpMobileAimCircleTarget[],
  opponent: PvpMobileAimCircleTarget | null,
  out: PvpMobileAimRayResult
): PvpMobileAimRayResult {
  const dx = Math.cos(aimAngle);
  const dy = Math.sin(aimAngle);
  const ox = shipX + dx * PVP_MOBILE_AIM_MUZZLE_OFFSET_PX;
  const oy = shipY + dy * PVP_MOBILE_AIM_MUZZLE_OFFSET_PX;

  let bestT = Math.max(40, maxRangePx);
  let hitKind: PvpMobileAimHitKind = 'NONE';
  let normalX = 0;
  let normalY = 0;

  // 1. Bordes de la Arena Clásica PvP (0..PVP_ARENA_WIDTH, 0..PVP_ARENA_HEIGHT)
  const wallInset = 10;
  if (dx > 1e-5) {
    const tRight = (PVP_ARENA_WIDTH - wallInset - ox) / dx;
    if (tRight > 0 && tRight < bestT) {
      bestT = tRight;
      hitKind = 'WALL';
      normalX = -1;
      normalY = 0;
    }
  } else if (dx < -1e-5) {
    const tLeft = (wallInset - ox) / dx;
    if (tLeft > 0 && tLeft < bestT) {
      bestT = tLeft;
      hitKind = 'WALL';
      normalX = 1;
      normalY = 0;
    }
  }

  if (dy > 1e-5) {
    const tBottom = (PVP_ARENA_HEIGHT - wallInset - oy) / dy;
    if (tBottom > 0 && tBottom < bestT) {
      bestT = tBottom;
      hitKind = 'WALL';
      normalX = 0;
      normalY = -1;
    }
  } else if (dy < -1e-5) {
    const tTop = (wallInset - oy) / dy;
    if (tTop > 0 && tTop < bestT) {
      bestT = tTop;
      hitKind = 'WALL';
      normalX = 0;
      normalY = 1;
    }
  }

  // 2. Bloques de cobertura de la Arena Clásica PvP
  for (let i = 0; i < PVP_ARENA_COVER_BLOCKS.length; i += 1) {
    const block = PVP_ARENA_COVER_BLOCKS[i];
    const t = intersectRayCircle(
      ox,
      oy,
      dx,
      dy,
      block.x,
      block.y,
      block.radius + 3,
      bestT
    );
    if (t > 0) {
      bestT = t;
      hitKind = 'COVER';
      const hx = ox + dx * t;
      const hy = oy + dy * t;
      const nx = hx - block.x;
      const ny = hy - block.y;
      const invLen = 1 / Math.max(1e-5, Math.hypot(nx, ny));
      normalX = nx * invLen;
      normalY = ny * invLen;
    }
  }

  // 3. Meteoritos activos en la arena
  for (let i = 0; i < meteorites.length; i += 1) {
    const m = meteorites[i];
    const t = intersectRayCircle(
      ox,
      oy,
      dx,
      dy,
      m.x,
      m.y,
      m.radius + 2,
      bestT
    );
    if (t > 0) {
      bestT = t;
      hitKind = 'METEORITE';
      const hx = ox + dx * t;
      const hy = oy + dy * t;
      const nx = hx - m.x;
      const ny = hy - m.y;
      const invLen = 1 / Math.max(1e-5, Math.hypot(nx, ny));
      normalX = nx * invLen;
      normalY = ny * invLen;
    }
  }

  // 4. Comprobación puramente visual de alineación manual sobre la nave rival
  if (opponent) {
    const tOpp = intersectRayCircle(
      ox,
      oy,
      dx,
      dy,
      opponent.x,
      opponent.y,
      opponent.radius + 6,
      bestT
    );
    if (tOpp > 0) {
      bestT = tOpp;
      hitKind = 'OPPONENT';
      const hx = ox + dx * tOpp;
      const hy = oy + dy * tOpp;
      const nx = hx - opponent.x;
      const ny = hy - opponent.y;
      const invLen = 1 / Math.max(1e-5, Math.hypot(nx, ny));
      normalX = nx * invLen;
      normalY = ny * invLen;
    }
  }

  const endX = ox + dx * bestT;
  const endY = oy + dy * bestT;

  out.originX = ox;
  out.originY = oy;
  out.endX = endX;
  out.endY = endY;
  out.distancePx = bestT;
  out.hitKind = hitKind;
  out.normalX = normalX;
  out.normalY = normalY;

  // Vista previa corta del 1er rebote cuando está equipada la munición RICOCHET
  if (
    selectedAmmo === 'RICOCHET' &&
    (hitKind === 'WALL' || hitKind === 'COVER' || hitKind === 'METEORITE') &&
    (normalX !== 0 || normalY !== 0)
  ) {
    const dot = dx * normalX + dy * normalY;
    const rx = dx - 2 * dot * normalX;
    const ry = dy - 2 * dot * normalY;
    out.hasBounce = true;
    out.bounceEndX = Math.max(
      10,
      Math.min(
        PVP_ARENA_WIDTH - 10,
        endX + rx * PVP_MOBILE_AIM_RICOCHET_PREVIEW_PX
      )
    );
    out.bounceEndY = Math.max(
      10,
      Math.min(
        PVP_ARENA_HEIGHT - 10,
        endY + ry * PVP_MOBILE_AIM_RICOCHET_PREVIEW_PX
      )
    );
  } else {
    out.hasBounce = false;
    out.bounceEndX = endX;
    out.bounceEndY = endY;
  }

  return out;
}

/**
 * Dibuja la mira táctica de apuntado manual para móviles en el modo PVP Online 1 vs 1.
 * Cero asignaciones de memoria por frame y bajo coste de draw calls para WebGL móvil.
 */
export function drawPvpMobileAimReticle(
  graphics: Phaser.GameObjects.Graphics,
  params: PvpMobileAimDrawParams
): void {
  graphics.clear();

  const { ray, aimAngle, selectedAmmo, isAimingActively, isFiring, nowMs } =
    params;
  if (ray.distancePx < 8) return;

  const ammoColor = PVP_AMMO_CONFIGS[selectedAmmo]?.colorHex ?? 0x22d3ee;
  const isOnOpponent = ray.hitKind === 'OPPONENT';
  const primaryColor = isOnOpponent ? 0xfbbf24 : ammoColor;
  const accentColor = isOnOpponent ? 0xfb7185 : 0xf8fafc;

  const activeBoost = isAimingActively || isFiring ? 1 : 0.42;
  const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.01);

  const dx = Math.cos(aimAngle);
  const dy = Math.sin(aimAngle);

  // 1. Línea láser táctica segmentada desde la boca del cañón hasta el punto de mira
  const dashLen = isAimingActively || isFiring ? 18 : 14;
  const gapLen = isAimingActively || isFiring ? 12 : 16;
  const stride = dashLen + gapLen;
  const endDist = Math.max(0, ray.distancePx - 14);
  const lineWidth = isOnOpponent ? 2.4 : isFiring ? 2.2 : 1.7;

  for (let d = 6; d < endDist; d += stride) {
    const segEnd = Math.min(d + dashLen, endDist);
    const progress = d / Math.max(1, ray.distancePx);
    // Desvanecimiento suave para no tapar proyectiles ni al rival
    const fade = 0.25 + (1 - Math.abs(progress - 0.55) * 1.15) * 0.55;
    const alpha = Math.max(0.12, Math.min(0.88, fade * activeBoost));
    graphics.lineStyle(lineWidth, primaryColor, alpha);
    graphics.lineBetween(
      ray.originX + dx * d,
      ray.originY + dy * d,
      ray.originX + dx * segEnd,
      ray.originY + dy * segEnd
    );
  }

  // 2. Vista previa de rebote para munición RICOCHET
  if (ray.hasBounce && (isAimingActively || isFiring)) {
    const bx = ray.bounceEndX - ray.endX;
    const by = ray.bounceEndY - ray.endY;
    const bLen = Math.hypot(bx, by);
    if (bLen > 12) {
      const bdx = bx / bLen;
      const bdy = by / bLen;
      graphics.lineStyle(1.8, 0x34d399, 0.65);
      for (let d = 8; d < bLen - 4; d += 18) {
        const segEnd = Math.min(d + 10, bLen);
        graphics.lineBetween(
          ray.endX + bdx * d,
          ray.endY + bdy * d,
          ray.endX + bdx * segEnd,
          ray.endY + bdy * segEnd
        );
      }
      graphics.fillStyle(0x34d399, 0.8);
      graphics.fillCircle(ray.bounceEndX, ray.bounceEndY, 3);
    }
  }

  // 3. Indicador sutil de radio explosivo si está equipada munición AREA
  if (selectedAmmo === 'AREA' && (isAimingActively || isFiring)) {
    const areaHintRadius = 46;
    graphics.lineStyle(1.4, 0xfb923c, 0.34 + pulse * 0.14);
    graphics.strokeCircle(ray.endX, ray.endY, areaHintRadius);
  }

  // 4. Retícula táctica principal (centro abierto para visibilidad total)
  const reticleRadius = isOnOpponent
    ? 17 + pulse * 2.5
    : isFiring
      ? 16
      : isAimingActively
        ? 14.5
        : 11;
  const ringAlpha = Math.min(0.96, (isOnOpponent ? 0.94 : 0.78) * activeBoost + (isOnOpponent ? 0.15 : 0));

  // Halo sutil exterior
  graphics.lineStyle(isOnOpponent ? 2.8 : 2.1, primaryColor, ringAlpha);
  graphics.strokeCircle(ray.endX, ray.endY, reticleRadius);

  // 4 marcas cardinales orientadas con el eje de disparo
  const perpX = -dy;
  const perpY = dx;
  const tickInner = reticleRadius - 4.5;
  const tickOuter = reticleRadius + (isOnOpponent ? 8.5 : 6);
  graphics.lineStyle(isOnOpponent ? 2.5 : 2, accentColor, ringAlpha);

  graphics.lineBetween(
    ray.endX + dx * tickInner,
    ray.endY + dy * tickInner,
    ray.endX + dx * tickOuter,
    ray.endY + dy * tickOuter
  );
  graphics.lineBetween(
    ray.endX - dx * tickInner,
    ray.endY - dy * tickInner,
    ray.endX - dx * tickOuter,
    ray.endY - dy * tickOuter
  );
  graphics.lineBetween(
    ray.endX + perpX * tickInner,
    ray.endY + perpY * tickInner,
    ray.endX + perpX * tickOuter,
    ray.endY + perpY * tickOuter
  );
  graphics.lineBetween(
    ray.endX - perpX * tickInner,
    ray.endY - perpY * tickInner,
    ray.endX - perpX * tickOuter,
    ray.endY - perpY * tickOuter
  );

  // Punto central de precisión
  graphics.fillStyle(isOnOpponent ? 0xfb7185 : accentColor, ringAlpha);
  graphics.fillCircle(ray.endX, ray.endY, isOnOpponent ? 3.2 : 2.4);

  // 5. Indicador de impacto en obstáculo/pared si el disparo se detiene antes del alcance máximo
  if (
    ray.hitKind === 'COVER' ||
    ray.hitKind === 'METEORITE' ||
    ray.hitKind === 'WALL'
  ) {
    graphics.lineStyle(1.8, primaryColor, 0.72 * activeBoost);
    graphics.strokeCircle(ray.endX, ray.endY, 6.5);
  }
}
