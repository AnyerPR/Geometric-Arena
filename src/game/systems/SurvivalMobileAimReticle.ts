import type Phaser from 'phaser';

export type SurvivalMobileAimHitKind =
  | 'NONE'
  | 'WALL'
  | 'BLOCK'
  | 'METEORITE'
  | 'ENEMY';

export interface SurvivalMobileAimCircleTarget {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface SurvivalMobileAimRayResult {
  originX: number;
  originY: number;
  endX: number;
  endY: number;
  distancePx: number;
  hitKind: SurvivalMobileAimHitKind;
  normalX: number;
  normalY: number;
}

export interface SurvivalMobileAimVisibilityParams {
  readonly isOnlineSurvival: boolean;
  readonly mobileReticleEnabled: boolean;
  readonly phase: string;
  readonly localShipAlive: boolean;
  readonly controlMode: 'SHIP' | 'PILOT';
  readonly combatBlocked?: boolean;
}

export interface SurvivalMobileAimDrawParams {
  readonly ray: SurvivalMobileAimRayResult;
  readonly aimAngle: number;
  readonly accentColorNum: number;
  readonly isAimingActively: boolean;
  readonly isFiring: boolean;
  readonly nowMs: number;
}

export const SURVIVAL_MOBILE_AIM_ACTIVE_RANGE_PX = 560;
export const SURVIVAL_MOBILE_AIM_IDLE_RANGE_PX = 250;

/**
 * Regla estricta de visibilidad de la mira táctil en Supervivencia Online:
 *  - EXCLUSIVA para dispositivos móviles/táctiles (`mobileReticleEnabled === true`).
 *  - EXCLUSIVA para Supervivencia Online activa (`isOnlineSurvival === true`, `phase === 'IN_GAME'`).
 *  - Nunca visible en PC/escritorio, ni muerto, ni con modales bloqueando combate.
 */
export function shouldShowSurvivalMobileAimReticle(
  params: SurvivalMobileAimVisibilityParams
): boolean {
  return (
    params.isOnlineSurvival === true &&
    params.mobileReticleEnabled === true &&
    params.phase === 'IN_GAME' &&
    params.localShipAlive === true &&
    params.controlMode === 'SHIP' &&
    params.combatBlocked !== true
  );
}

export function createSurvivalMobileAimRayScratch(): SurvivalMobileAimRayResult {
  return {
    originX: 0,
    originY: 0,
    endX: 0,
    endY: 0,
    distancePx: 0,
    hitKind: 'NONE',
    normalX: 0,
    normalY: 0,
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
  if (c <= 0 || b > 0) {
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
 * Raycast táctico sin asignaciones en heap para la mira móvil de Supervivencia Online.
 * Puramente visual (guía de apuntado manual): jamás aplica auto-apuntado ni modifica la dirección.
 */
export function computeSurvivalMobileAimRay(
  shipX: number,
  shipY: number,
  hullRadiusPx: number,
  aimAngle: number,
  maxRangePx: number,
  worldWidth: number,
  worldHeight: number,
  blocks: readonly SurvivalMobileAimCircleTarget[],
  meteorites: readonly SurvivalMobileAimCircleTarget[],
  enemies: readonly SurvivalMobileAimCircleTarget[],
  out: SurvivalMobileAimRayResult
): SurvivalMobileAimRayResult {
  const dx = Math.cos(aimAngle);
  const dy = Math.sin(aimAngle);
  const muzzleOffset = Math.max(22, hullRadiusPx + 14);
  const ox = shipX + dx * muzzleOffset;
  const oy = shipY + dy * muzzleOffset;

  let bestT = Math.max(40, maxRangePx);
  let hitKind: SurvivalMobileAimHitKind = 'NONE';
  let normalX = 0;
  let normalY = 0;

  // 1. Bordes del mundo de la arena
  const wallInset = 12;
  if (dx > 1e-5) {
    const tRight = (worldWidth - wallInset - ox) / dx;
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
    const tBottom = (worldHeight - wallInset - oy) / dy;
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

  // 2. Bloques / polígonos destructibles
  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i];
    const t = intersectRayCircle(ox, oy, dx, dy, b.x, b.y, b.radius + 2, bestT);
    if (t > 0) {
      bestT = t;
      hitKind = 'BLOCK';
      const hx = ox + dx * t;
      const hy = oy + dy * t;
      const nx = hx - b.x;
      const ny = hy - b.y;
      const invLen = 1 / Math.max(1e-5, Math.hypot(nx, ny));
      normalX = nx * invLen;
      normalY = ny * invLen;
    }
  }

  // 3. Meteoritos activos
  for (let i = 0; i < meteorites.length; i += 1) {
    const m = meteorites[i];
    const t = intersectRayCircle(ox, oy, dx, dy, m.x, m.y, m.radius + 2, bestT);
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

  // 4. Enemigos hostiles activos (resaltado puramente visual cuando el jugador alinea manualmente)
  for (let i = 0; i < enemies.length; i += 1) {
    const e = enemies[i];
    const t = intersectRayCircle(ox, oy, dx, dy, e.x, e.y, e.radius + 6, bestT);
    if (t > 0) {
      bestT = t;
      hitKind = 'ENEMY';
      const hx = ox + dx * t;
      const hy = oy + dy * t;
      const nx = hx - e.x;
      const ny = hy - e.y;
      const invLen = 1 / Math.max(1e-5, Math.hypot(nx, ny));
      normalX = nx * invLen;
      normalY = ny * invLen;
    }
  }

  out.originX = ox;
  out.originY = oy;
  out.endX = ox + dx * bestT;
  out.endY = oy + dy * bestT;
  out.distancePx = bestT;
  out.hitKind = hitKind;
  out.normalX = normalX;
  out.normalY = normalY;
  return out;
}

/**
 * Dibuja la mira táctica de apuntado manual para móviles en Supervivencia Online.
 * Cero asignaciones de memoria por frame y bajo coste de draw calls para WebGL móvil.
 */
export function drawSurvivalMobileAimReticle(
  graphics: Phaser.GameObjects.Graphics,
  params: SurvivalMobileAimDrawParams
): void {
  graphics.clear();

  const { ray, aimAngle, accentColorNum, isAimingActively, isFiring, nowMs } =
    params;
  if (ray.distancePx < 8) return;

  const isOnEnemy = ray.hitKind === 'ENEMY';
  const primaryColor = isOnEnemy ? 0xfbbf24 : accentColorNum || 0x22d3ee;
  const accentColor = isOnEnemy ? 0xfb7185 : 0xf8fafc;

  const activeBoost = isAimingActively || isFiring ? 1 : 0.44;
  const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.01);

  const dx = Math.cos(aimAngle);
  const dy = Math.sin(aimAngle);

  // 1. Línea láser táctica segmentada desde la boca del cañón hasta el punto de mira
  const dashLen = isAimingActively || isFiring ? 18 : 14;
  const gapLen = isAimingActively || isFiring ? 12 : 16;
  const stride = dashLen + gapLen;
  const endDist = Math.max(0, ray.distancePx - 14);
  const lineWidth = isOnEnemy ? 2.4 : isFiring ? 2.2 : 1.7;

  for (let d = 6; d < endDist; d += stride) {
    const segEnd = Math.min(d + dashLen, endDist);
    const progress = d / Math.max(1, ray.distancePx);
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

  // 2. Retícula táctica abierta (máxima claridad sobre el objetivo)
  const reticleRadius = isOnEnemy
    ? 17 + pulse * 2.5
    : isFiring
      ? 16
      : isAimingActively
        ? 14.5
        : 11;
  const ringAlpha = Math.min(
    0.96,
    (isOnEnemy ? 0.94 : 0.78) * activeBoost + (isOnEnemy ? 0.15 : 0)
  );

  graphics.lineStyle(isOnEnemy ? 2.8 : 2.1, primaryColor, ringAlpha);
  graphics.strokeCircle(ray.endX, ray.endY, reticleRadius);

  // 4 marcas cardinales orientadas con el eje de disparo
  const perpX = -dy;
  const perpY = dx;
  const tickInner = reticleRadius - 4.5;
  const tickOuter = reticleRadius + (isOnEnemy ? 8.5 : 6);
  graphics.lineStyle(isOnEnemy ? 2.5 : 2, accentColor, ringAlpha);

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
  graphics.fillStyle(isOnEnemy ? 0xfb7185 : accentColor, ringAlpha);
  graphics.fillCircle(ray.endX, ray.endY, isOnEnemy ? 3.2 : 2.4);

  // Anillo compacto de impacto si el rayo choca con un bloque, meteorito o pared
  if (
    ray.hitKind === 'BLOCK' ||
    ray.hitKind === 'METEORITE' ||
    ray.hitKind === 'WALL'
  ) {
    graphics.lineStyle(1.8, primaryColor, 0.72 * activeBoost);
    graphics.strokeCircle(ray.endX, ray.endY, 6.5);
  }
}
