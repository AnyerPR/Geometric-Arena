import { Vector2D } from '../types/SimulationTypes';

/**
 * Utilidades matemáticas y geométricas 100% independientes de Phaser.
 * Diseñadas para mantener paridad exacta con los cálculos actuales del cliente
 * y poder ejecutarse directamente en Node.js (futuro servidor Colyseus).
 */

export const TWO_PI = Math.PI * 2;

export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Normaliza deltaMs con tope seguro para evitar saltos de simulación al cambiar de pestaña.
 */
export function clampDeltaMs(deltaMs: number, maxDeltaMs: number = 100): number {
  return Math.max(0, Math.min(deltaMs, maxDeltaMs));
}

export interface NormalizedVectorResult {
  readonly x: number;
  readonly y: number;
  readonly length: number;
}

/**
 * Normaliza un vector 2D devolviendo su dirección unitaria y su longitud original.
 * Si la longitud es menor o igual a `epsilon`, devuelve vector nulo sin NaN.
 */
export function normalizeVector(
  x: number,
  y: number,
  epsilon: number = 0.0001
): NormalizedVectorResult {
  const length = Math.hypot(x, y);
  if (length <= epsilon) {
    return { x: 0, y: 0, length: 0 };
  }
  return {
    x: x / length,
    y: y / length,
    length,
  };
}

/**
 * Limita la magnitud circular de un vector 2D (por ejemplo, velocidad máxima).
 */
export function clampVectorMagnitude(
  x: number,
  y: number,
  maxMagnitude: number
): Vector2D {
  const currentMagnitude = Math.hypot(x, y);
  if (currentMagnitude > maxMagnitude && currentMagnitude > 0) {
    const scale = maxMagnitude / currentMagnitude;
    return {
      x: x * scale,
      y: y * scale,
    };
  }
  return { x, y };
}

/**
 * Rota gradualmente `currentAngle` hacia `targetAngle` con incremento `lerp` (en radianes).
 * Implementación exactamente equivalente a `Phaser.Math.Angle.RotateTo`.
 */
export function rotateTo(
  currentAngle: number,
  targetAngle: number,
  lerp: number = 0.05
): number {
  if (currentAngle === targetAngle) {
    return currentAngle;
  }

  let adjustedTarget = targetAngle;
  if (
    Math.abs(adjustedTarget - currentAngle) <= lerp ||
    Math.abs(adjustedTarget - currentAngle) >= TWO_PI - lerp
  ) {
    return adjustedTarget;
  }

  if (Math.abs(adjustedTarget - currentAngle) > Math.PI) {
    if (adjustedTarget < currentAngle) {
      adjustedTarget += TWO_PI;
    } else {
      adjustedTarget -= TWO_PI;
    }
  }

  if (adjustedTarget > currentAngle) {
    return currentAngle + lerp;
  }
  if (adjustedTarget < currentAngle) {
    return currentAngle - lerp;
  }
  return currentAngle;
}

export function distanceSquared(
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

export function distanceBetween(
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  return Math.hypot(ax - bx, ay - by);
}

/**
 * Comprueba si dos círculos intersectan (incluyendo tangencia: distancia <= rA + rB).
 */
export function circleIntersection(
  ax: number,
  ay: number,
  radiusA: number,
  bx: number,
  by: number,
  radiusB: number
): boolean {
  const combinedRadius = radiusA + radiusB;
  return distanceSquared(ax, ay, bx, by) <= combinedRadius * combinedRadius;
}

export interface CircleOverlapResult {
  readonly intersects: boolean;
  readonly distance: number;
  readonly overlap: number;
  readonly normalX: number;
  readonly normalY: number;
}

/**
 * Calcula intersección, distancia, penetración y normal unitaria (de B hacia A) entre dos círculos.
 * Soporta un margen opcional `contactTolerancePx` (ej. +1 px para contacto continuo sin solapamiento estricto)
 * y modo estricto (`strictLessThan = true` para separación pura `dist < minDist`).
 */
export function computeCircleOverlap(
  ax: number,
  ay: number,
  radiusA: number,
  bx: number,
  by: number,
  radiusB: number,
  contactTolerancePx: number = 0,
  strictLessThan: boolean = false
): CircleOverlapResult {
  const dx = ax - bx;
  const dy = ay - by;
  const distance = Math.hypot(dx, dy);
  const minDistance = radiusA + radiusB;
  const threshold = minDistance + contactTolerancePx;
  const intersects = strictLessThan
    ? distance > 0 && distance < threshold
    : distance > 0 && distance <= threshold;

  if (!intersects) {
    return {
      intersects: false,
      distance,
      overlap: 0,
      normalX: distance > 0.001 ? dx / distance : 1,
      normalY: distance > 0.001 ? dy / distance : 0,
    };
  }

  return {
    intersects: true,
    distance,
    overlap: Math.max(0, minDistance - distance),
    normalX: dx / distance,
    normalY: dy / distance,
  };
}

/**
 * Comprueba si un punto está dentro o sobre el borde de un círculo (distancia <= radio).
 */
export function isPointInsideCircle(
  px: number,
  py: number,
  cx: number,
  cy: number,
  radius: number
): boolean {
  const safeRadius = Math.max(0, radius);
  return distanceSquared(px, py, cx, cy) <= safeRadius * safeRadius;
}

export interface ArenaBoundsClampResult {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly clamped: boolean;
  readonly clampedXAxis: boolean;
  readonly clampedYAxis: boolean;
}

/**
 * Restringe un círculo de radio `radius` dentro de los límites `[0..worldWidth] x [0..worldHeight]`,
 * anulando únicamente el componente de velocidad saliente si toca un borde.
 */
export function clampCircleWithinRect(
  x: number,
  y: number,
  radius: number,
  worldWidth: number,
  worldHeight: number,
  vx: number = 0,
  vy: number = 0
): ArenaBoundsClampResult {
  const minX = radius;
  const maxX = worldWidth - radius;
  const minY = radius;
  const maxY = worldHeight - radius;

  let nextX = x;
  let nextY = y;
  let nextVx = vx;
  let nextVy = vy;
  let clampedXAxis = false;
  let clampedYAxis = false;

  if (x < minX) {
    nextX = minX;
    clampedXAxis = true;
    if (nextVx < 0) nextVx = 0;
  } else if (x > maxX) {
    nextX = maxX;
    clampedXAxis = true;
    if (nextVx > 0) nextVx = 0;
  }

  if (y < minY) {
    nextY = minY;
    clampedYAxis = true;
    if (nextVy < 0) nextVy = 0;
  } else if (y > maxY) {
    nextY = maxY;
    clampedYAxis = true;
    if (nextVy > 0) nextVy = 0;
  }

  return {
    x: nextX,
    y: nextY,
    vx: nextVx,
    vy: nextVy,
    clamped: clampedXAxis || clampedYAxis,
    clampedXAxis,
    clampedYAxis,
  };
}

export interface CircularBoundaryExclusionResult {
  readonly clamped: boolean;
  readonly position: Vector2D;
  readonly outwardNormal: Vector2D;
  readonly angleRad: number;
}

/**
 * Mantiene una entidad circular fuera de un perímetro circular (ej. exclusión de enemigos
 * fuera de la Zona Segura), devolviendo posición corregida y normal exterior.
 */
export function enforceOutsideCircularBoundary(
  entityPos: Vector2D,
  entityRadius: number,
  zoneCenterX: number,
  zoneCenterY: number,
  zoneRadius: number,
  extraMarginPx: number = 6,
  fallbackAngleRad: number = 0
): CircularBoundaryExclusionResult {
  const dx = entityPos.x - zoneCenterX;
  const dy = entityPos.y - zoneCenterY;
  const dist = Math.hypot(dx, dy);
  const minAllowedDist = zoneRadius + entityRadius + extraMarginPx;

  if (dist >= minAllowedDist) {
    const nx = dist > 0.001 ? dx / dist : 1;
    const ny = dist > 0.001 ? dy / dist : 0;
    return {
      clamped: false,
      position: entityPos,
      outwardNormal: { x: nx, y: ny },
      angleRad: dist > 0.001 ? Math.atan2(dy, dx) : 0,
    };
  }

  const angle = dist > 0.001 ? Math.atan2(dy, dx) : fallbackAngleRad;
  const nx = Math.cos(angle);
  const ny = Math.sin(angle);

  return {
    clamped: true,
    position: {
      x: zoneCenterX + nx * minAllowedDist,
      y: zoneCenterY + ny * minAllowedDist,
    },
    outwardNormal: { x: nx, y: ny },
    angleRad: angle,
  };
}
