import {
  AxisAlignedRect,
  getHangarBayByIndex,
  HANGAR_BAYS,
  HANGAR_SHIP_MANEUVER_RECT,
  HangarBaySpec,
  PASSIVE_BAY_REPAIR_PERCENT_PER_SEC,
  PILOT_RADIUS_PX,
  SecurityCameraSpec,
  STATION_CORRIDORS,
  STATION_HULL_RECT,
  STATION_INTERIOR_DOORS,
  STATION_INTERIOR_SOLID_BLOCKS,
  STATION_PILOT_CONFIG,
  STATION_ROOMS,
  STATION_SECURITY_CONFIG,
  STATION_SHIP_SOLID_BLOCKS,
  STATION_SOUTH_MAGNETIC_SHIELD,
  STATION_WALLS,
  StationDoorSpec,
  StationRoomId,
  StationSpaceId,
} from '../config/SpaceStationConfig';
import { Vector2D } from '../types/SimulationTypes';
import { clamp, distanceBetween } from './GeometryMath';

/**
 * Funciones matemáticas puras de colisión y geometría para la Estación Orbital «Aegis-Hex».
 * 100% independiente de Phaser: consumible directamente por cliente (Phaser 4) y servidor (Colyseus).
 */

export interface CircleRectResolutionResult {
  readonly x: number;
  readonly y: number;
  readonly collided: boolean;
  readonly normalX: number;
  readonly normalY: number;
}

export interface StationCollisionResolutionResult {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly collided: boolean;
  readonly hitShieldBarrier: boolean;
  readonly hitWallCount: number;
  readonly hitSolidBlockIds?: readonly string[];
}

export interface StationHullRepelResult {
  readonly clamped: boolean;
  readonly position: Vector2D;
  readonly outwardNormal: Vector2D;
}

export interface NearestHangarBayResult {
  readonly bay: HangarBaySpec;
  readonly distancePx: number;
}

export interface SolidCircleObstacle {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface CircleSolidCollisionResult {
  readonly collided: boolean;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly normalX: number;
  readonly normalY: number;
  readonly overlap: number;
  readonly obstacleDeltaX: number;
  readonly obstacleDeltaY: number;
}

export interface SweptCircleSolidCollisionResult {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly collided: boolean;
  readonly hitObstacleIds: readonly string[];
}

/**
 * Resuelve la colisión física sólida entre un móvil circular (nave, enemigo o piloto)
 * y un bloque/obstáculo circular sólido (polígono/asteroide):
 *  - Empuja completamente fuera del solapamiento (con epsilon anti-repenetración).
 *  - Elimina la componente de velocidad dirigida hacia el interior del bloque (`vn < 0`),
 *    permitiendo deslizarse por el borde sin atravesarlo ni pasar por encima.
 */
export function resolveCircleAgainstSolidCircle(
  moverX: number,
  moverY: number,
  moverRadius: number,
  moverVx: number,
  moverVy: number,
  obstacleX: number,
  obstacleY: number,
  obstacleRadius: number,
  obstacleShare: number = 0
): CircleSolidCollisionResult {
  const minDist = moverRadius + obstacleRadius;
  const dx = moverX - obstacleX;
  const dy = moverY - obstacleY;
  const distSq = dx * dx + dy * dy;

  if (distSq >= minDist * minDist) {
    return {
      collided: false,
      x: moverX,
      y: moverY,
      vx: moverVx,
      vy: moverVy,
      normalX: 0,
      normalY: 0,
      overlap: 0,
      obstacleDeltaX: 0,
      obstacleDeltaY: 0,
    };
  }

  let dist = Math.sqrt(distSq);
  let nx: number;
  let ny: number;
  if (dist > 1e-4) {
    nx = dx / dist;
    ny = dy / dist;
  } else {
    const vMag = Math.hypot(moverVx, moverVy);
    if (vMag > 1e-4) {
      nx = -moverVx / vMag;
      ny = -moverVy / vMag;
    } else {
      nx = 1;
      ny = 0;
    }
    dist = 0;
  }

  const clampedShare = clamp(obstacleShare, 0, 0.5);
  const moverShare = 1 - clampedShare;
  const overlap = minDist - dist;
  const pushTotal = overlap + 0.05;

  const resolvedX = moverX + nx * pushTotal * moverShare;
  const resolvedY = moverY + ny * pushTotal * moverShare;
  const obstacleDeltaX = -nx * pushTotal * clampedShare;
  const obstacleDeltaY = -ny * pushTotal * clampedShare;

  let resolvedVx = moverVx;
  let resolvedVy = moverVy;
  const vn = resolvedVx * nx + resolvedVy * ny;
  if (vn < 0) {
    resolvedVx -= vn * nx;
    resolvedVy -= vn * ny;
  }

  return {
    collided: true,
    x: resolvedX,
    y: resolvedY,
    vx: resolvedVx,
    vy: resolvedVy,
    normalX: nx,
    normalY: ny,
    overlap,
    obstacleDeltaX,
    obstacleDeltaY,
  };
}

/**
 * Resolución continua (sub-stepping) de un móvil circular contra bloques circulares sólidos
 * (polígonos/obstáculos espaciales) para impedir tunelización en movimientos rápidos o Impulso Cinético.
 */
export function resolveSweptCircleAgainstSolidCircles(
  prevX: number,
  prevY: number,
  targetX: number,
  targetY: number,
  moverRadius: number,
  vx: number,
  vy: number,
  obstacles: readonly SolidCircleObstacle[]
): SweptCircleSolidCollisionResult {
  if (obstacles.length === 0) {
    return {
      x: targetX,
      y: targetY,
      vx,
      vy,
      collided: false,
      hitObstacleIds: [],
    };
  }

  const totalDx = targetX - prevX;
  const totalDy = targetY - prevY;
  const totalDist = Math.hypot(totalDx, totalDy);
  const maxStepPx = Math.max(4, moverRadius * 0.45);
  const steps = Math.max(1, Math.ceil(totalDist / maxStepPx));

  const stepDx = totalDx / steps;
  const stepDy = totalDy / steps;

  let curX = prevX;
  let curY = prevY;
  let curVx = vx;
  let curVy = vy;
  let anyCollision = false;
  const hitIds = new Set<string>();

  for (let s = 0; s < steps; s += 1) {
    curX += stepDx;
    curY += stepDy;

    for (let iter = 0; iter < 3; iter += 1) {
      let resolvedThisIter = false;
      for (let i = 0; i < obstacles.length; i += 1) {
        const obs = obstacles[i];
        const res = resolveCircleAgainstSolidCircle(
          curX,
          curY,
          moverRadius,
          curVx,
          curVy,
          obs.x,
          obs.y,
          obs.radius,
          0
        );
        if (res.collided) {
          curX = res.x;
          curY = res.y;
          curVx = res.vx;
          curVy = res.vy;
          anyCollision = true;
          resolvedThisIter = true;
          hitIds.add(obs.id);
        }
      }
      if (!resolvedThisIter) {
        break;
      }
    }
  }

  return {
    x: curX,
    y: curY,
    vx: curVx,
    vy: curVy,
    collided: anyCollision,
    hitObstacleIds: Array.from(hitIds),
  };
}

// ============================================================================
// UTILIDADES AABB Y PERÍMETRO EXTERIOR (STATION_HULL_RECT)
// ============================================================================

export function isPointInsideRect(
  x: number,
  y: number,
  rect: AxisAlignedRect,
  marginPx: number = 0
): boolean {
  return (
    x >= rect.minX - marginPx &&
    x <= rect.maxX + marginPx &&
    y >= rect.minY - marginPx &&
    y <= rect.maxY + marginPx
  );
}

/**
 * Comprueba si dos rectángulos AABB se superponen con área estrictamente positiva
 * (compartir una arista/límite exacto NO se considera superposición).
 */
export function doRectsOverlapStrictly(
  a: AxisAlignedRect,
  b: AxisAlignedRect
): boolean {
  return (
    a.minX < b.maxX &&
    a.maxX > b.minX &&
    a.minY < b.maxY &&
    a.maxY > b.minY
  );
}

export function isPointInsideStationHull(
  x: number,
  y: number,
  marginPx: number = 0
): boolean {
  return isPointInsideRect(x, y, STATION_HULL_RECT, marginPx);
}

/**
 * Banda perimetral exterior inmediata alrededor del casco de Aegis-Hex (Oeste, Norte y Este)
 * donde los enemigos terrestres invasores se agrupan, presionan el casco y avanzan hacia
 * brechas abiertas antes de infiltrarse en el interior.
 * Nunca invade la zona de maniobra del Escudo Magnético Sur ni el Hangar Principal.
 */
export const STATION_EXTERIOR_ASSAULT_BAND_PX = 380;

export const STATION_GROUND_COMBAT_BOUNDS_RECT: AxisAlignedRect = {
  minX: STATION_HULL_RECT.minX - STATION_EXTERIOR_ASSAULT_BAND_PX,
  maxX: STATION_HULL_RECT.maxX + STATION_EXTERIOR_ASSAULT_BAND_PX,
  minY: STATION_HULL_RECT.minY - STATION_EXTERIOR_ASSAULT_BAND_PX,
  maxY: STATION_HULL_RECT.maxY,
};

export function isPointInsideGroundCombatBounds(
  x: number,
  y: number
): boolean {
  if (!isPointInsideRect(x, y, STATION_GROUND_COMBAT_BOUNDS_RECT, 0)) {
    return false;
  }
  // Nunca permitir actividad terrestre en el corredor del Escudo Magnético Sur exterior
  if (y > STATION_HULL_RECT.maxY - 36 && x >= 2780 && x <= 3620) {
    return false;
  }
  return true;
}

export function isPointInsideAnyBreachPassage(
  x: number,
  y: number,
  openBreachPassages?: readonly AxisAlignedRect[],
  insetPx: number = 0
): boolean {
  if (!openBreachPassages || openBreachPassages.length === 0) {
    return false;
  }
  for (let i = 0; i < openBreachPassages.length; i += 1) {
    const r = openBreachPassages[i];
    if (
      x >= r.minX + insetPx &&
      x <= r.maxX - insetPx &&
      y >= r.minY + insetPx &&
      y <= r.maxY - insetPx
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Distancia firmada desde un punto (x, y) al perímetro exacto de `STATION_HULL_RECT`
 * (incluyendo sus 4 paredes y 4 esquinas):
 *  - > 0: distancia euclidiana fuera del rectángulo.
 *  - = 0: exactamente sobre el borde.
 *  - < 0: profundidad dentro del rectángulo.
 */
export function signedDistanceToRect(
  x: number,
  y: number,
  rect: AxisAlignedRect
): number {
  const closestX = clamp(x, rect.minX, rect.maxX);
  const closestY = clamp(y, rect.minY, rect.maxY);
  const outsideDx = x - closestX;
  const outsideDy = y - closestY;
  const outsideDist = Math.hypot(outsideDx, outsideDy);

  if (outsideDist > 0) {
    return outsideDist;
  }

  const distLeft = x - rect.minX;
  const distRight = rect.maxX - x;
  const distTop = y - rect.minY;
  const distBottom = rect.maxY - y;
  const insideDepth = Math.min(distLeft, distRight, distTop, distBottom);
  return insideDepth === 0 ? 0 : -insideDepth;
}

export function signedDistanceToStationHull(x: number, y: number): number {
  return signedDistanceToRect(x, y, STATION_HULL_RECT);
}

/**
 * Determina si una entidad circular exterior (enemigo, jefe, polígono o proyectil)
 * invade la zona de exclusión rectangular exacta de `STATION_HULL_RECT` + `bufferPx`.
 */
export function isCircleExcludedFromStationHull(
  x: number,
  y: number,
  entityRadius: number,
  extraBufferPx: number = 0
): boolean {
  return signedDistanceToStationHull(x, y) < entityRadius + extraBufferPx;
}

/**
 * Resuelve la colisión de un círculo contra un rectángulo AABB sólido, devolviendo
 * la posición proyectada hacia fuera y la normal de empuje (soporta penetración profunda y esquinas).
 */
export function resolveCircleAgainstRect(
  cx: number,
  cy: number,
  radius: number,
  rect: AxisAlignedRect
): CircleRectResolutionResult {
  const closestX = clamp(cx, rect.minX, rect.maxX);
  const closestY = clamp(cy, rect.minY, rect.maxY);
  const dx = cx - closestX;
  const dy = cy - closestY;
  const distSq = dx * dx + dy * dy;

  if (distSq >= radius * radius) {
    return { x: cx, y: cy, collided: false, normalX: 0, normalY: 0 };
  }

  // Caso 1: El centro del círculo está fuera del rectángulo (colisión en cara o esquina)
  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const ny = dy / dist;
    const push = radius - dist;
    return {
      x: cx + nx * push,
      y: cy + ny * push,
      collided: true,
      normalX: nx,
      normalY: ny,
    };
  }

  // Caso 2: El centro del círculo penetró dentro del rectángulo -> expulsar por la cara más cercana
  const distLeft = cx - rect.minX;
  const distRight = rect.maxX - cx;
  const distTop = cy - rect.minY;
  const distBottom = rect.maxY - cy;
  const minEdge = Math.min(distLeft, distRight, distTop, distBottom);

  if (minEdge === distLeft) {
    return {
      x: rect.minX - radius,
      y: cy,
      collided: true,
      normalX: -1,
      normalY: 0,
    };
  }
  if (minEdge === distRight) {
    return {
      x: rect.maxX + radius,
      y: cy,
      collided: true,
      normalX: 1,
      normalY: 0,
    };
  }
  if (minEdge === distTop) {
    return {
      x: cx,
      y: rect.minY - radius,
      collided: true,
      normalX: 0,
      normalY: -1,
    };
  }
  return {
    x: cx,
    y: rect.maxY + radius,
    collided: true,
    normalX: 0,
    normalY: 1,
  };
}

/**
 * Repele físicamente cualquier entidad circular exterior (enemigo, jefe o proyectil hostil)
 * fuera del perímetro rectangular exacto `STATION_HULL_RECT` (4 caras + 4 esquinas).
 */
export function repelCircleFromStationHull(
  entityPos: Vector2D,
  entityRadius: number,
  extraMarginPx: number = 0
): StationHullRepelResult {
  const effectiveRadius = Math.max(0, entityRadius + extraMarginPx);
  const res = resolveCircleAgainstRect(
    entityPos.x,
    entityPos.y,
    effectiveRadius,
    STATION_HULL_RECT
  );

  if (!res.collided) {
    const cx = clamp(entityPos.x, STATION_HULL_RECT.minX, STATION_HULL_RECT.maxX);
    const cy = clamp(entityPos.y, STATION_HULL_RECT.minY, STATION_HULL_RECT.maxY);
    const dx = entityPos.x - cx;
    const dy = entityPos.y - cy;
    const d = Math.hypot(dx, dy);
    return {
      clamped: false,
      position: entityPos,
      outwardNormal: d > 1e-4 ? { x: dx / d, y: dy / d } : { x: 0, y: 1 },
    };
  }

  return {
    clamped: true,
    position: { x: res.x, y: res.y },
    outwardNormal: { x: res.normalX, y: res.normalY },
  };
}

/**
 * Comprueba mediante slab-test continuo si un segmento `(ax, ay) -> (bx, by)` intersecta
 * un rectángulo AABB expandido por `marginPx`. Impide tunelización de proyectiles rápidos.
 */
export function isSegmentIntersectingRect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  rect: AxisAlignedRect,
  marginPx: number = 0
): boolean {
  const minX = rect.minX - marginPx;
  const maxX = rect.maxX + marginPx;
  const minY = rect.minY - marginPx;
  const maxY = rect.maxY + marginPx;

  let tMin = 0;
  let tMax = 1;
  const dx = bx - ax;
  const dy = by - ay;

  if (Math.abs(dx) < 1e-8) {
    if (ax < minX || ax > maxX) return false;
  } else {
    const invD = 1 / dx;
    let t1 = (minX - ax) * invD;
    let t2 = (maxX - ax) * invD;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  if (Math.abs(dy) < 1e-8) {
    if (ay < minY || ay > maxY) return false;
  } else {
    const invD = 1 / dy;
    let t1 = (minY - ay) * invD;
    let t2 = (maxY - ay) * invD;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  return tMax >= tMin && tMax >= 0 && tMin <= 1;
}

/**
 * Comprueba si un segmento de línea (ej. rayo o paso de proyectil exterior) intersecta
 * el perímetro rectangular de la estación (`STATION_HULL_RECT` expandido opcionalmente).
 */
export function isSegmentIntersectingStationHull(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  marginPx: number = 0
): boolean {
  return isSegmentIntersectingRect(ax, ay, bx, by, STATION_HULL_RECT, marginPx);
}

/**
 * Comprueba mediante intersección continua (sin tunelización) si un segmento de proyectil
 * impacta contra algún bloque sólido interior (`STATION_INTERIOR_SOLID_BLOCKS`).
 */
export function isSegmentIntersectingSolidBlocks(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  marginPx: number = 0
): boolean {
  for (let i = 0; i < STATION_INTERIOR_SOLID_BLOCKS.length; i += 1) {
    const block = STATION_INTERIOR_SOLID_BLOCKS[i];
    if (!block.blocksProjectiles) continue;
    if (isSegmentIntersectingRect(ax, ay, bx, by, block.rect, marginPx)) {
      return true;
    }
  }
  return false;
}

/**
 * Empuja cualquier posición de spawn/restauración fuera de todos los bloques sólidos
 * aplicables para garantizar que ningún piloto, nave o enemigo nazca incrustado.
 */
export function findSafePositionOutsideSolidBlocks(
  x: number,
  y: number,
  radius: number,
  entityKind: 'PILOT' | 'SHIP' | 'ENEMY' = 'PILOT'
): Vector2D {
  let curX = x;
  let curY = y;
  for (let iter = 0; iter < 4; iter += 1) {
    let moved = false;
    for (let i = 0; i < STATION_INTERIOR_SOLID_BLOCKS.length; i += 1) {
      const block = STATION_INTERIOR_SOLID_BLOCKS[i];
      if (entityKind === 'PILOT' && !block.blocksPilots) continue;
      if (entityKind === 'SHIP' && !block.blocksShips) continue;
      if (entityKind === 'ENEMY' && !block.blocksEnemies) continue;
      const res = resolveCircleAgainstRect(curX, curY, radius + 2, block.rect);
      if (res.collided) {
        curX = res.x;
        curY = res.y;
        moved = true;
      }
    }
    if (!moved) break;
  }
  return { x: curX, y: curY };
}

// ============================================================================
// COLISIÓN DE PILOTOS A PIE CON DESLIZAMIENTO POR PAREDES Y ABERTURAS DE PUERTAS
// ============================================================================

/**
 * Calcula qué puertas interiores deben estar físicamente abiertas combinando:
 *  - Proximidad automática de pilotos a pie (`triggerRadiusPx`)
 *  - Puertas forzadas abiertas desde Seguridad (`forcedOpenDoorIds`)
 *  - Puertas temporalmente selladas desde Seguridad (`lockedDoorIds`, que no se abren por proximidad)
 */
export function getAutoOpenedDoorIdsForPilots(
  pilotPositions: readonly Vector2D[],
  triggerRadiusPx: number = STATION_PILOT_CONFIG.doorProximityOpenRadiusPx,
  forcedOpenDoorIdsInput?: Iterable<string>,
  lockedDoorIdsInput?: Iterable<string>
): Set<string> {
  const openIds = new Set<string>();
  const forcedOpenDoorIds =
    forcedOpenDoorIdsInput == null
      ? undefined
      : forcedOpenDoorIdsInput instanceof Set
        ? forcedOpenDoorIdsInput
        : new Set<string>(forcedOpenDoorIdsInput);
  const lockedDoorIds =
    lockedDoorIdsInput == null
      ? undefined
      : lockedDoorIdsInput instanceof Set
        ? lockedDoorIdsInput
        : new Set<string>(lockedDoorIdsInput);

  if (forcedOpenDoorIds) {
    forcedOpenDoorIds.forEach((id) => {
      if (!lockedDoorIds || !lockedDoorIds.has(id)) {
        openIds.add(id);
      }
    });
  }

  if (pilotPositions.length === 0) {
    return openIds;
  }

  const thresholdSq = triggerRadiusPx * triggerRadiusPx;
  for (const door of STATION_INTERIOR_DOORS) {
    if (lockedDoorIds && lockedDoorIds.has(door.id)) {
      continue;
    }
    for (const pos of pilotPositions) {
      const dx = pos.x - door.centerX;
      const dy = pos.y - door.centerY;
      if (dx * dx + dy * dy <= thresholdSq) {
        openIds.add(door.id);
        break;
      }
    }
  }
  return openIds;
}

/**
 * Resuelve el movimiento de un piloto a pie (radio por defecto 16 px) contra:
 *  - Todos los segmentos sólidos de pared (`STATION_WALLS`)
 *  - Las puertas interiores que estén cerradas (no incluidas en `openDoorIds`)
 *  - La barrera atmosférica del Escudo Magnético Sur (`D-SHIELD-SUR`, infranqueable a pie)
 *
 * Incluye deslizamiento suave por paredes (*wall sliding*) eliminando solo la componente
 * de velocidad que penetra la normal del muro, y sub-stepping si el desplazamiento supera
 * la mitad del radio para evitar tunelización.
 */
export function resolvePilotStationCollisions(
  prevX: number,
  prevY: number,
  targetX: number,
  targetY: number,
  pilotRadius: number = PILOT_RADIUS_PX,
  openDoorIds: ReadonlySet<string> = new Set(),
  vx: number = 0,
  vy: number = 0,
  openBreachPassages?: readonly AxisAlignedRect[],
  extraSolidRects?: readonly AxisAlignedRect[]
): StationCollisionResolutionResult {
  const totalDx = targetX - prevX;
  const totalDy = targetY - prevY;
  const totalDist = Math.hypot(totalDx, totalDy);
  const maxStepPx = Math.max(4, pilotRadius * 0.5);
  const steps = Math.max(1, Math.ceil(totalDist / maxStepPx));

  // Recolectar rectángulos de puertas actualmente cerradas + Escudo Magnético Sur
  const blockingDoorRects: AxisAlignedRect[] = [];
  for (const door of STATION_INTERIOR_DOORS) {
    if (!openDoorIds.has(door.id)) {
      blockingDoorRects.push(door.leafRect);
    }
  }

  let curX = prevX;
  let curY = prevY;
  let curVx = vx;
  let curVy = vy;
  let anyCollision = false;
  let hitShieldBarrier = false;
  let hitWallCount = 0;
  let hitSolidBlockIds: Set<string> | null = null;

  const stepDx = totalDx / steps;
  const stepDy = totalDy / steps;

  for (let s = 0; s < steps; s++) {
    curX += stepDx;
    curY += stepDy;

    // 3 iteraciones por sub-paso resuelven limpiamente esquinas cóncavas y cruces en T
    for (let iter = 0; iter < 3; iter++) {
      let resolvedThisIter = false;
      const inOpenBreachPassage =
        openBreachPassages && openBreachPassages.length > 0
          ? isPointInsideAnyBreachPassage(curX, curY, openBreachPassages, 0)
          : false;

      // 1. Segmentos físicos de pared (casco exterior, mamparos y tabiques interiores)
      for (const wall of STATION_WALLS) {
        if (inOpenBreachPassage && wall.kind === 'OUTER_HULL') {
          continue;
        }
        const res = resolveCircleAgainstRect(curX, curY, pilotRadius, wall.rect);
        if (res.collided) {
          curX = res.x;
          curY = res.y;
          anyCollision = true;
          hitWallCount += 1;
          resolvedThisIter = true;
          const vn = curVx * res.normalX + curVy * res.normalY;
          if (vn < 0) {
            curVx -= vn * res.normalX;
            curVy -= vn * res.normalY;
          }
        }
      }

      // 2. Puertas interiores cerradas
      for (const doorRect of blockingDoorRects) {
        const res = resolveCircleAgainstRect(curX, curY, pilotRadius, doorRect);
        if (res.collided) {
          curX = res.x;
          curY = res.y;
          anyCollision = true;
          hitWallCount += 1;
          resolvedThisIter = true;
          const vn = curVx * res.normalX + curVy * res.normalY;
          if (vn < 0) {
            curVx -= vn * res.normalX;
            curVy -= vn * res.normalY;
          }
        }
      }

      // 3. Escudo Magnético Sur (siempre sólido para pilotos a pie)
      const shieldRes = resolveCircleAgainstRect(
        curX,
        curY,
        pilotRadius,
        STATION_SOUTH_MAGNETIC_SHIELD.leafRect
      );
      if (shieldRes.collided) {
        curX = shieldRes.x;
        curY = shieldRes.y;
        anyCollision = true;
        hitShieldBarrier = true;
        resolvedThisIter = true;
        const vn = curVx * shieldRes.normalX + curVy * shieldRes.normalY;
        if (vn < 0) {
          curVx -= vn * shieldRes.normalX;
          curVy -= vn * shieldRes.normalY;
        }
      }

      // 4. Bloques sólidos interiores (pilares, coberturas blindadas y barricadas)
      for (const solidBlock of STATION_INTERIOR_SOLID_BLOCKS) {
        if (!solidBlock.blocksPilots) continue;
        const blockRes = resolveCircleAgainstRect(
          curX,
          curY,
          pilotRadius,
          solidBlock.rect
        );
        if (blockRes.collided) {
          curX = blockRes.x;
          curY = blockRes.y;
          anyCollision = true;
          hitWallCount += 1;
          resolvedThisIter = true;
          if (!hitSolidBlockIds) hitSolidBlockIds = new Set<string>();
          hitSolidBlockIds.add(solidBlock.id);
          const vn = curVx * blockRes.normalX + curVy * blockRes.normalY;
          if (vn < 0) {
            curVx -= vn * blockRes.normalX;
            curVy -= vn * blockRes.normalY;
          }
        }
      }

      // 5. Obstáculos sólidos dinámicos (ej. barreras energéticas desplegadas)
      if (extraSolidRects && extraSolidRects.length > 0) {
        for (const solidRect of extraSolidRects) {
          const extraRes = resolveCircleAgainstRect(
            curX,
            curY,
            pilotRadius,
            solidRect
          );
          if (extraRes.collided) {
            curX = extraRes.x;
            curY = extraRes.y;
            anyCollision = true;
            hitWallCount += 1;
            resolvedThisIter = true;
            const vn = curVx * extraRes.normalX + curVy * extraRes.normalY;
            if (vn < 0) {
              curVx -= vn * extraRes.normalX;
              curVy -= vn * extraRes.normalY;
            }
          }
        }
      }

      if (!resolvedThisIter) {
        break;
      }
    }
  }

  return {
    x: curX,
    y: curY,
    vx: curVx,
    vy: curVy,
    collided: anyCollision,
    hitShieldBarrier,
    hitWallCount,
    hitSolidBlockIds: hitSolidBlockIds ? Array.from(hitSolidBlockIds) : undefined,
  };
}

// ============================================================================
// COLISIÓN DE NAVES (PERMITIENDO PASO POR EL ESCUDO MAGNÉTICO SUR AL HANGAR)
// ============================================================================

/**
 * Resuelve la colisión de una nave del jugador (`SHIP`) contra la estación:
 *  - Permite cruzar libremente el Escudo Magnético Sur (`X: 2850..3550, Y: 4276..4300`)
 *    para entrar y salir del Hangar Principal.
 *  - Impide atravesar las paredes exteriores del casco o invadir las habitaciones peatonales
 *    al norte de los bolardos del Hangar (`Y = 3890`).
 */
export interface ShipStationCollisionOptions {
  readonly hangarShieldLocked?: boolean;
}

export function resolveShipStationCollisions(
  prevX: number,
  prevY: number,
  targetX: number,
  targetY: number,
  shipRadius: number,
  vx: number = 0,
  vy: number = 0,
  options?: ShipStationCollisionOptions
): StationCollisionResolutionResult {
  const totalDx = targetX - prevX;
  const totalDy = targetY - prevY;
  const totalDist = Math.hypot(totalDx, totalDy);
  const maxStepPx = Math.max(8, shipRadius * 0.5);
  const steps = Math.max(1, Math.ceil(totalDist / maxStepPx));

  let curX = prevX;
  let curY = prevY;
  let curVx = vx;
  let curVy = vy;
  let anyCollision = false;
  let hitShieldBarrier = false;
  let hitWallCount = 0;
  let hitSolidBlockIds: Set<string> | null = null;

  const stepDx = totalDx / steps;
  const stepDy = totalDy / steps;
  const shieldLocked = options?.hangarShieldLocked === true;

  for (let s = 0; s < steps; s++) {
    curX += stepDx;
    curY += stepDy;

    for (let iter = 0; iter < 3; iter++) {
      let resolvedThisIter = false;
      for (const block of STATION_SHIP_SOLID_BLOCKS) {
        const res = resolveCircleAgainstRect(curX, curY, shipRadius, block);
        if (res.collided) {
          curX = res.x;
          curY = res.y;
          anyCollision = true;
          hitWallCount += 1;
          resolvedThisIter = true;
          const vn = curVx * res.normalX + curVy * res.normalY;
          if (vn < 0) {
            curVx -= vn * res.normalX;
            curVy -= vn * res.normalY;
          }
        }
      }
      if (shieldLocked) {
        const shieldRes = resolveCircleAgainstRect(
          curX,
          curY,
          shipRadius,
          STATION_SOUTH_MAGNETIC_SHIELD.leafRect
        );
        if (shieldRes.collided) {
          curX = shieldRes.x;
          curY = shieldRes.y;
          anyCollision = true;
          hitShieldBarrier = true;
          hitWallCount += 1;
          resolvedThisIter = true;
          const vn = curVx * shieldRes.normalX + curVy * shieldRes.normalY;
          if (vn < 0) {
            curVx -= vn * shieldRes.normalX;
            curVy -= vn * shieldRes.normalY;
          }
        }
      }
      // Todos los bloques sólidos marcados con blocksShips impiden el paso de naves sin excepciones
      for (const solidBlock of STATION_INTERIOR_SOLID_BLOCKS) {
        if (!solidBlock.blocksShips) continue;
        const blockRes = resolveCircleAgainstRect(
          curX,
          curY,
          shipRadius,
          solidBlock.rect
        );
        if (blockRes.collided) {
          curX = blockRes.x;
          curY = blockRes.y;
          anyCollision = true;
          hitWallCount += 1;
          resolvedThisIter = true;
          if (!hitSolidBlockIds) hitSolidBlockIds = new Set<string>();
          hitSolidBlockIds.add(solidBlock.id);
          const vn = curVx * blockRes.normalX + curVy * blockRes.normalY;
          if (vn < 0) {
            curVx -= vn * blockRes.normalX;
            curVy -= vn * blockRes.normalY;
          }
        }
      }
      if (!resolvedThisIter) {
        break;
      }
    }
  }

  return {
    x: curX,
    y: curY,
    vx: curVx,
    vy: curVy,
    collided: anyCollision,
    hitShieldBarrier,
    hitWallCount,
    hitSolidBlockIds: hitSolidBlockIds ? Array.from(hitSolidBlockIds) : undefined,
  };
}

/**
 * Comprueba si una nave se encuentra dentro de la zona de maniobra del Hangar Principal.
 */
export function isShipInsideHangar(x: number, y: number): boolean {
  return isPointInsideRect(x, y, HANGAR_SHIP_MANEUVER_RECT, 24);
}

// ============================================================================
// DETECCIÓN DE SALA ACTUAL, PROXIMIDAD A BAHÍAS Y REPARACIÓN PASIVA (+1.5%/s)
// ============================================================================

/**
 * Devuelve el espacio exacto en el que se encuentra una coordenada `(x, y)`:
 * una de las 9 salas (`StationRoomId`), un corredor (`StationCorridorId`) o `'EXTERIOR'`.
 */
export function resolveStationSpaceAtPosition(
  x: number,
  y: number
): StationSpaceId {
  if (!isPointInsideStationHull(x, y)) {
    return 'EXTERIOR';
  }

  for (const room of STATION_ROOMS) {
    if (isPointInsideRect(x, y, room.bounds)) {
      return room.id;
    }
  }

  for (const corridor of STATION_CORRIDORS) {
    if (isPointInsideRect(x, y, corridor.bounds)) {
      return corridor.id;
    }
  }

  return 'EXTERIOR';
}

export function resolveStationRoomAtPosition(
  x: number,
  y: number
): StationRoomId | 'CORRIDOR' | 'EXTERIOR' {
  const space = resolveStationSpaceAtPosition(x, y);
  if (space === 'EXTERIOR') {
    return 'EXTERIOR';
  }
  for (const room of STATION_ROOMS) {
    if (room.id === space) {
      return room.id;
    }
  }
  return 'CORRIDOR';
}

/**
 * Encuentra la bahía del Hangar más cercana a `(x, y)` y su distancia en píxeles.
 */
export function findNearestHangarBay(
  x: number,
  y: number
): NearestHangarBayResult {
  let nearestBay = HANGAR_BAYS[0];
  let nearestDist = Infinity;

  for (const bay of HANGAR_BAYS) {
    const d = distanceBetween(x, y, bay.shipX, bay.shipY);
    if (d < nearestDist) {
      nearestDist = d;
      nearestBay = bay;
    }
  }

  return {
    bay: nearestBay,
    distancePx: nearestDist,
  };
}

/**
 * Comprueba si un piloto a pie está suficientemente cerca de su bahía asignada
 * para volver a abordar su nave (`<= 85 px` desde el centro de la bahía o punto de embarque).
 */
export function isPilotNearAssignedBay(
  pilotX: number,
  pilotY: number,
  assignedBayIndex: number,
  interactionRadiusPx: number = STATION_PILOT_CONFIG.bayEmbarkInteractionRadiusPx
): boolean {
  const bay = getHangarBayByIndex(assignedBayIndex);
  const distToShip = distanceBetween(pilotX, pilotY, bay.shipX, bay.shipY);
  const distToSpawn = distanceBetween(
    pilotX,
    pilotY,
    bay.pilotSpawnX,
    bay.pilotSpawnY
  );
  return (
    distToShip <= interactionRadiusPx + bay.bayRadiusPx * 0.65 ||
    distToSpawn <= interactionRadiusPx
  );
}

/**
 * Comprueba si una nave pilotada está en posición válida dentro del Hangar para
 * acoplarse y desembarcar en su bahía asignada (`<= 110 px` del centro de su bahía).
 */
export function isShipInDisembarkRangeOfBay(
  shipX: number,
  shipY: number,
  assignedBayIndex: number,
  interactionRadiusPx: number = STATION_PILOT_CONFIG.bayDisembarkInteractionRadiusPx
): boolean {
  if (!isShipInsideHangar(shipX, shipY)) {
    return false;
  }
  const bay = getHangarBayByIndex(assignedBayIndex);
  return (
    distanceBetween(shipX, shipY, bay.shipX, bay.shipY) <= interactionRadiusPx
  );
}

/**
 * Calcula la nueva salud de la nave tras un intervalo `deltaMs` de reparación pasiva
 * en bahía (+1.5% del HP máximo por segundo), sin superar `shipMaxHp`.
 */
export function computePassiveBayRepairHp(
  shipCurrentHp: number,
  shipMaxHp: number,
  deltaMs: number,
  repairPercentPerSec: number = PASSIVE_BAY_REPAIR_PERCENT_PER_SEC
): number {
  if (shipMaxHp <= 0 || shipCurrentHp >= shipMaxHp || deltaMs <= 0) {
    return Math.min(shipMaxHp, Math.max(0, shipCurrentHp));
  }
  const deltaSeconds = deltaMs / 1000;
  const repairAmount = (shipMaxHp * (repairPercentPerSec / 100)) * deltaSeconds;
  return Math.min(shipMaxHp, shipCurrentHp + repairAmount);
}

/**
 * Helper para localizar una puerta interior por su ID único.
 */
export function findInteriorDoorById(doorId: string): StationDoorSpec | undefined {
  return STATION_INTERIOR_DOORS.find((d) => d.id === doorId);
}

// ============================================================================
// ETAPA 4.2 — VERIFICACIÓN DE RUTAS DE EVACUACIÓN (BFS) Y SECTORES DE CÁMARAS
// ============================================================================

export interface EvacuationRouteCheckResult {
  readonly valid: boolean;
  readonly allowed: boolean;
  readonly allRoomsCanEvacuateToHangar: boolean;
  readonly reachableCount: number;
  readonly totalSpacesCount: number;
  readonly isolatedSpaceIds: readonly StationSpaceId[];
  readonly isolatedRoomIds: readonly StationSpaceId[];
  readonly unlockedHangarExitDoorsCount: number;
  readonly reason?: string;
}

/**
 * Intersecciones abiertas entre tramos de corredores contiguos (sin pared ni puerta intermedia).
 */
export const STATION_OPEN_CORRIDOR_JUNCTIONS: readonly (readonly [
  StationSpaceId,
  StationSpaceId,
])[] = [
  ['PERIMETER_NW', 'PERIMETER_WEST'],
  ['PERIMETER_NW', 'CENTRAL_WEST_GALLERY'],
  ['PERIMETER_NE', 'PERIMETER_EAST'],
  ['PERIMETER_NE', 'CENTRAL_EAST_GALLERY'],
  ['PERIMETER_WEST', 'CROSS_CORRIDOR_WEST'],
  ['PERIMETER_EAST', 'CROSS_CORRIDOR_EAST'],
  ['CENTRAL_ROTUNDA', 'CENTRAL_WEST_GALLERY'],
  ['CENTRAL_ROTUNDA', 'CENTRAL_EAST_GALLERY'],
  ['CENTRAL_ROTUNDA', 'CROSS_CORRIDOR_WEST'],
  ['CENTRAL_ROTUNDA', 'CROSS_CORRIDOR_EAST'],
  ['CENTRAL_ROTUNDA', 'CENTRAL_SOUTH_AVENUE'],
  ['NORTH_VESTIBULE', 'CENTRAL_WEST_GALLERY'],
  ['NORTH_VESTIBULE', 'CENTRAL_EAST_GALLERY'],
];

/**
 * Comprueba mediante búsqueda en anchura (BFS) desde `HANGAR_MAIN` que las 9 salas
 * y los 11 corredores interiores (20 espacios totales) mantienen al menos una ruta
 * abierta y accesible de evacuación hacia el Hangar Principal y sus 8 bahías,
 * y que el Hangar conserva al menos `minUnlockedHangarExitDoors` salidas interiores abiertas.
 */
export function verifyStationEvacuationConnectivity(
  lockedDoorIdsInput: Iterable<string> = []
): EvacuationRouteCheckResult {
  const lockedDoorIds =
    lockedDoorIdsInput instanceof Set
      ? lockedDoorIdsInput
      : new Set<string>(lockedDoorIdsInput);

  const allInteriorSpaces: StationSpaceId[] = [
    ...STATION_ROOMS.map((r) => r.id),
    ...STATION_CORRIDORS.map((c) => c.id),
  ];

  let unlockedHangarExitDoorsCount = 0;
  for (const door of STATION_INTERIOR_DOORS) {
    const connectsHangar =
      door.connects[0] === 'HANGAR_MAIN' || door.connects[1] === 'HANGAR_MAIN';
    if (connectsHangar && !lockedDoorIds.has(door.id)) {
      unlockedHangarExitDoorsCount += 1;
    }
  }

  if (
    unlockedHangarExitDoorsCount <
    STATION_SECURITY_CONFIG.minUnlockedHangarExitDoors
  ) {
    const isolated = allInteriorSpaces.filter((s) => s !== 'HANGAR_MAIN');
    return {
      valid: false,
      allowed: false,
      allRoomsCanEvacuateToHangar: false,
      reachableCount: 1,
      totalSpacesCount: allInteriorSpaces.length,
      isolatedSpaceIds: isolated,
      isolatedRoomIds: isolated,
      unlockedHangarExitDoorsCount,
      reason: `El Hangar Principal requiere al menos ${STATION_SECURITY_CONFIG.minUnlockedHangarExitDoors} accesos interiores libres para evacuación`,
    };
  }

  const visited = new Set<StationSpaceId>(['HANGAR_MAIN']);
  const queue: StationSpaceId[] = ['HANGAR_MAIN'];

  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const door of STATION_INTERIOR_DOORS) {
      if (lockedDoorIds.has(door.id)) {
        continue;
      }
      const [a, b] = door.connects;
      if (a === current && !visited.has(b)) {
        visited.add(b);
        queue.push(b);
      } else if (b === current && !visited.has(a)) {
        visited.add(a);
        queue.push(a);
      }
    }
    for (const [a, b] of STATION_OPEN_CORRIDOR_JUNCTIONS) {
      if (a === current && !visited.has(b)) {
        visited.add(b);
        queue.push(b);
      } else if (b === current && !visited.has(a)) {
        visited.add(a);
        queue.push(a);
      }
    }
  }

  const isolatedSpaceIds = allInteriorSpaces.filter((id) => !visited.has(id));
  const valid = isolatedSpaceIds.length === 0;

  return {
    valid,
    allowed: valid,
    allRoomsCanEvacuateToHangar: valid,
    reachableCount: visited.size,
    totalSpacesCount: allInteriorSpaces.length,
    isolatedSpaceIds,
    isolatedRoomIds: isolatedSpaceIds,
    unlockedHangarExitDoorsCount,
    reason: valid
      ? undefined
      : `Bloquear esta puerta aislaría rutas de evacuación (${isolatedSpaceIds.join(', ')}) hacia HANGAR_MAIN`,
  };
}

/**
 * Valida si una puerta `candidateDoorId` puede sellarse (`LOCKED`) sin superar
 * el límite de puertas selladas simultáneamente ni aislar ningún espacio respecto al Hangar.
 */
export function canLockDoorWhilePreservingEvacuation(
  candidateDoorId: string,
  currentLockedDoorIds: Iterable<string> = []
): EvacuationRouteCheckResult {
  const door = findInteriorDoorById(candidateDoorId);
  const totalSpacesCount = STATION_ROOMS.length + STATION_CORRIDORS.length;
  if (!door) {
    return {
      valid: false,
      allowed: false,
      allRoomsCanEvacuateToHangar: false,
      reachableCount: 0,
      totalSpacesCount,
      isolatedSpaceIds: [],
      isolatedRoomIds: [],
      unlockedHangarExitDoorsCount: 0,
      reason: 'Puerta interior no encontrada',
    };
  }

  const nextLocked = new Set<string>(currentLockedDoorIds);
  nextLocked.add(candidateDoorId);

  if (nextLocked.size > STATION_SECURITY_CONFIG.maxSimultaneousLockedDoors) {
    return {
      valid: false,
      allowed: false,
      allRoomsCanEvacuateToHangar: false,
      reachableCount: 0,
      totalSpacesCount,
      isolatedSpaceIds: [],
      isolatedRoomIds: [],
      unlockedHangarExitDoorsCount: 0,
      reason: `Límite máximo alcanzado (${STATION_SECURITY_CONFIG.maxSimultaneousLockedDoors} puertas bloqueadas simultáneamente)`,
    };
  }

  return verifyStationEvacuationConnectivity(nextLocked);
}

/**
 * Comprueba geométricamente si un punto `(px, py)` se encuentra dentro del cono/sector
 * de visión de una cámara de seguridad (`rangePx` y `fovRad` centrados en `directionRad`).
 */
export function isPointInsideCameraSector(
  px: number,
  py: number,
  camera: Pick<SecurityCameraSpec, 'x' | 'y' | 'directionRad' | 'fovRad' | 'rangePx'>
): boolean {
  const dx = px - camera.x;
  const dy = py - camera.y;
  const distSq = dx * dx + dy * dy;
  if (distSq > camera.rangePx * camera.rangePx) {
    return false;
  }
  if (distSq < 1e-4) {
    return true;
  }
  const angleToPoint = Math.atan2(dy, dx);
  let diff = angleToPoint - camera.directionRad;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return Math.abs(diff) <= camera.fovRad * 0.5;
}

