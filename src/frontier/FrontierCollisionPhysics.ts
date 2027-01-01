/**
 * GEOMETRIC ARENA: FRONTIER — Pure 2D Ship & Colony Collision Physics Engine (Offline)
 *
 * DOM/Phaser-independent solid body solver shared by `OfflineFrontierRoom`, `FrontierScene`,
 * and headless Node verification suites:
 * - Floors & reinforced platforms are passable (`null` solid collider).
 * - Perimeter edge walls (`WALL_SEGMENT`), closed gates (`GATE_DOOR` with `doorState !== 'OPEN'`),
 *   corner bastions (`MODULAR_CORNER`), Colony Core, facilities (`GENERATOR`, `STORAGE_DEPOT`,
 *   `WORKSTATION`, legacy facilities), turrets, and asteroids produce real solid colliders.
 * - Open gates (`GATE_DOOR` with `doorState === 'OPEN'`) return `null` so the 46px-diameter ship
 *   passes cleanly through the 80px border opening.
 * - Sub-stepped iterative Minimum Translation Vector (MTV) resolution prevents thin-wall tunneling,
 *   corner wedging, and abrupt teleporting while allowing smooth tangential wall sliding.
 */

import {
  FRONTIER_OFFLINE_LIMITS,
  type FrontierOfflineWorldDocument,
  type FrontierStructureKind,
  type FrontierStructureRecord,
} from './FrontierOfflineTypes';
import { FRONTIER_BUILD_CONFIG, isPlatformKind } from './FrontierBuildCatalog';
import type { OfflineAsteroidNode } from './FrontierOfflineWorldGenerator';

export const FRONTIER_PHYSICS_CONFIG = {
  /** Ship solid collision circle radius in px (diameter 46px passes cleanly through 80px open gate). */
  SHIP_COLLISION_RADIUS_PX: 23,
  /** Solid circular radius of the Colony Core structure at (0,0) in px (fits cleanly inside cell (0,0)). */
  COLONY_CORE_SOLID_RADIUS_PX: 36,
  /** Half-width of solid facility modules (GENERATOR, STORAGE_DEPOT, WORKSTATION, legacy) in px. */
  FACILITY_HALF_W_PX: 30,
  /** Half-height of solid facility modules in px. */
  FACILITY_HALF_H_PX: 30,
  /** Solid circular radius of a basic turret base in px. */
  TURRET_SOLID_RADIUS_PX: 26,
  /** Solid circular radius of a heavy turret base in px. */
  HEAVY_TURRET_SOLID_RADIUS_PX: 28,
  /** Half-thickness of edge-placed walls and closed gates in px (14px total). */
  WALL_EDGE_HALF_THICKNESS_PX: FRONTIER_BUILD_CONFIG.WALL_EDGE_THICKNESS_PX / 2,
  /**
   * Half-length of edge-placed wall/closed-gate collider in px (44px -> 88px total).
   * Extending 4px past each 40px cell corner seals collinear and L-shaped junctions with zero gap.
   */
  WALL_EDGE_HALF_LENGTH_PX: FRONTIER_BUILD_CONFIG.GRID_CELL_PX / 2 + 4,
  /** Half-size of corner bastion square collider in px (20x20px total). */
  CORNER_BASTION_HALF_SIZE_PX: FRONTIER_BUILD_CONFIG.CORNER_BASTION_SIZE_PX / 2,
  /** Half-width of legacy cell-centered Stage 3/4 walls and closed gates in px. */
  LEGACY_WALL_HALF_W_PX: 34,
  /** Half-height of legacy cell-centered Stage 3/4 walls and closed gates in px. */
  LEGACY_WALL_HALF_H_PX: 14,
  /** Max displacement per anti-tunneling substep in px (< wall thickness 14px). */
  MAX_SUBSTEP_DIST_PX: 6,
  /** Upper bound on substeps for a single frame step to guarantee bounded CPU time. */
  MAX_SUBSTEPS_PER_FRAME: 32,
  /** Iterative MTV solver passes per substep to resolve multi-wall corners without snagging. */
  MAX_SOLVER_ITERATIONS_PER_SUBSTEP: 6,
} as const;

export type SolidColliderSourceKind =
  | 'COLONY_CORE'
  | 'ASTEROID'
  | FrontierStructureKind;

export interface SolidCircleCollider {
  readonly id: string;
  readonly shape: 'CIRCLE';
  readonly sourceKind: SolidColliderSourceKind;
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
}

export interface SolidAabbCollider {
  readonly id: string;
  readonly shape: 'AABB';
  readonly sourceKind: SolidColliderSourceKind;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

export type FrontierSolidCollider = SolidCircleCollider | SolidAabbCollider;

function resolveStructureCenterPx(st: FrontierStructureRecord): { x: number; y: number } {
  const chunkSize = FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX;
  const x = st.worldX ?? st.cx * chunkSize - chunkSize / 2 + st.localX;
  const y = st.worldY ?? st.cy * chunkSize - chunkSize / 2 + st.localY;
  return { x, y };
}

/**
 * Returns true if the structure currently acts as a solid physical obstacle for the ship.
 * - Platforms (`MODULAR_FLOOR`, `REINFORCED_PLATFORM`) are ALWAYS passable.
 * - Open gates (`GATE_DOOR` with `doorState === 'OPEN'`) are passable.
 * - Walls, closed gates, corners, facilities, turrets, and legacy structures are solid.
 */
export function isStructurePhysicallySolid(st: FrontierStructureRecord): boolean {
  if (isPlatformKind(st.kind)) {
    return false;
  }
  if (st.kind === 'GATE_DOOR' && st.doorState === 'OPEN') {
    return false;
  }
  return true;
}

/**
 * Builds the exact 2D solid collider for a persisted structure, preserving compatibility
 * with both new border/vertex structures (`placementMode: 'EDGE' | 'CORNER'`) and legacy
 * Stage 1–4 cell-centered structures (without `placementMode`/`edgeSide`/`doorState`).
 */
export function buildStructureSolidCollider(
  st: FrontierStructureRecord
): FrontierSolidCollider | null {
  if (!isStructurePhysicallySolid(st)) {
    return null;
  }

  const { x, y } = resolveStructureCenterPx(st);

  if (st.kind === 'COLONY_CORE') {
    return {
      id: st.structureId,
      shape: 'CIRCLE',
      sourceKind: 'COLONY_CORE',
      cx: x,
      cy: y,
      radius: FRONTIER_PHYSICS_CONFIG.COLONY_CORE_SOLID_RADIUS_PX,
    };
  }

  if (st.kind === 'TURRET' || st.kind === 'HEAVY_TURRET') {
    return {
      id: st.structureId,
      shape: 'CIRCLE',
      sourceKind: st.kind,
      cx: x,
      cy: y,
      radius:
        st.kind === 'HEAVY_TURRET'
          ? FRONTIER_PHYSICS_CONFIG.HEAVY_TURRET_SOLID_RADIUS_PX
          : FRONTIER_PHYSICS_CONFIG.TURRET_SOLID_RADIUS_PX,
    };
  }

  if (st.kind === 'WALL_SEGMENT' || st.kind === 'ARMORED_WALL' || st.kind === 'GATE_DOOR') {
    const isEdge = st.placementMode === 'EDGE' || st.edgeSide !== undefined;
    const isVertical =
      st.edgeSide === 'EAST' ||
      st.edgeSide === 'WEST' ||
      (st.edgeSide === undefined && (st.rotationDeg === 90 || st.rotationDeg === 270));

    if (isEdge) {
      const halfLen = FRONTIER_PHYSICS_CONFIG.WALL_EDGE_HALF_LENGTH_PX;
      const halfThick = FRONTIER_PHYSICS_CONFIG.WALL_EDGE_HALF_THICKNESS_PX;
      const hw = isVertical ? halfThick : halfLen;
      const hh = isVertical ? halfLen : halfThick;
      return {
        id: st.structureId,
        shape: 'AABB',
        sourceKind: st.kind,
        minX: x - hw,
        maxX: x + hw,
        minY: y - hh,
        maxY: y + hh,
      };
    }

    // Legacy Stage 3/4 cell-centered wall or closed gate
    const hw = isVertical
      ? FRONTIER_PHYSICS_CONFIG.LEGACY_WALL_HALF_H_PX
      : FRONTIER_PHYSICS_CONFIG.LEGACY_WALL_HALF_W_PX;
    const hh = isVertical
      ? FRONTIER_PHYSICS_CONFIG.LEGACY_WALL_HALF_W_PX
      : FRONTIER_PHYSICS_CONFIG.LEGACY_WALL_HALF_H_PX;
    return {
      id: st.structureId,
      shape: 'AABB',
      sourceKind: st.kind,
      minX: x - hw,
      maxX: x + hw,
      minY: y - hh,
      maxY: y + hh,
    };
  }

  if (st.kind === 'MODULAR_CORNER') {
    const hs =
      st.placementMode === 'CORNER'
        ? FRONTIER_PHYSICS_CONFIG.CORNER_BASTION_HALF_SIZE_PX
        : 24;
    return {
      id: st.structureId,
      shape: 'AABB',
      sourceKind: 'MODULAR_CORNER',
      minX: x - hs,
      maxX: x + hs,
      minY: y - hs,
      maxY: y + hs,
    };
  }

  // Facilities (GENERATOR, STORAGE_DEPOT, WORKSTATION) + Legacy Stage 1 structures
  const hw = FRONTIER_PHYSICS_CONFIG.FACILITY_HALF_W_PX;
  const hh = FRONTIER_PHYSICS_CONFIG.FACILITY_HALF_H_PX;
  return {
    id: st.structureId,
    shape: 'AABB',
    sourceKind: st.kind,
    minX: x - hw,
    maxX: x + hw,
    minY: y - hh,
    maxY: y + hh,
  };
}

/**
 * Collects all solid colliders (Colony Core + solid structures + optional nearby live/solid asteroids)
 * within `queryRadiusPx` of `(centerX, centerY)` for fast broad-phase filtering.
 */
export function collectFrontierSolidColliders(input: {
  readonly world: FrontierOfflineWorldDocument;
  readonly centerX: number;
  readonly centerY: number;
  readonly queryRadiusPx: number;
  readonly asteroids?: ReadonlyArray<OfflineAsteroidNode>;
}): FrontierSolidCollider[] {
  const colliders: FrontierSolidCollider[] = [];
  const maxDist = Math.max(80, input.queryRadiusPx);

  // 1. Always include the unique Colony Core at colony.corePosition
  const core = input.world.colony.corePosition;
  if (
    Math.hypot(core.x - input.centerX, core.y - input.centerY) <=
    maxDist + FRONTIER_PHYSICS_CONFIG.COLONY_CORE_SOLID_RADIUS_PX
  ) {
    colliders.push({
      id: 'colony_core',
      shape: 'CIRCLE',
      sourceKind: 'COLONY_CORE',
      cx: core.x,
      cy: core.y,
      radius: FRONTIER_PHYSICS_CONFIG.COLONY_CORE_SOLID_RADIUS_PX,
    });
  }

  // 2. Solid constructed structures
  for (const st of Object.values(input.world.structures)) {
    const col = buildStructureSolidCollider(st);
    if (!col) continue;
    if (col.shape === 'CIRCLE') {
      if (Math.hypot(col.cx - input.centerX, col.cy - input.centerY) <= maxDist + col.radius) {
        colliders.push(col);
      }
    } else {
      const nearestX = Math.max(col.minX, Math.min(input.centerX, col.maxX));
      const nearestY = Math.max(col.minY, Math.min(input.centerY, col.maxY));
      if (Math.hypot(nearestX - input.centerX, nearestY - input.centerY) <= maxDist) {
        colliders.push(col);
      }
    }
  }

  // 3. Solid asteroids (both rich & depleted asteroids remain physical rock unless cleared/removed)
  if (input.asteroids && input.asteroids.length > 0) {
    for (const ast of input.asteroids) {
      const solidRadius = Math.max(12, ast.radiusPx * 0.94);
      if (Math.hypot(ast.globalX - input.centerX, ast.globalY - input.centerY) <= maxDist + solidRadius) {
        colliders.push({
          id: `asteroid:${ast.asteroidId}`,
          shape: 'CIRCLE',
          sourceKind: 'ASTEROID',
          cx: ast.globalX,
          cy: ast.globalY,
          radius: solidRadius,
        });
      }
    }
  }

  return colliders;
}

export interface CircleMovementCollisionInput {
  readonly prevX: number;
  readonly prevY: number;
  readonly targetX: number;
  readonly targetY: number;
  readonly radius: number;
  readonly vx?: number;
  readonly vy?: number;
  readonly colliders: ReadonlyArray<FrontierSolidCollider>;
  readonly worldHalfExtentPx?: number;
}

export interface CircleMovementCollisionResult {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly collided: boolean;
  readonly hitColliderIds: readonly string[];
  readonly hitColliderKinds: readonly SolidColliderSourceKind[];
}

interface MtvContact {
  readonly nx: number;
  readonly ny: number;
  readonly penetration: number;
}

function computeCircleVsCircleMtv(
  px: number,
  py: number,
  radius: number,
  col: SolidCircleCollider,
  fallbackDirX: number,
  fallbackDirY: number
): MtvContact | null {
  const dx = px - col.cx;
  const dy = py - col.cy;
  const minDist = radius + col.radius;
  const distSq = dx * dx + dy * dy;
  if (distSq >= minDist * minDist) {
    return null;
  }

  const dist = Math.sqrt(distSq);
  if (dist > 1e-6) {
    return {
      nx: dx / dist,
      ny: dy / dist,
      penetration: minDist - dist,
    };
  }

  const fbLen = Math.hypot(fallbackDirX, fallbackDirY);
  const nx = fbLen > 1e-6 ? -fallbackDirX / fbLen : 0;
  const ny = fbLen > 1e-6 ? -fallbackDirY / fbLen : 1;
  return { nx, ny, penetration: minDist };
}

function computeCircleVsAabbMtv(
  px: number,
  py: number,
  radius: number,
  col: SolidAabbCollider
): MtvContact | null {
  const closestX = Math.max(col.minX, Math.min(px, col.maxX));
  const closestY = Math.max(col.minY, Math.min(py, col.maxY));
  const dx = px - closestX;
  const dy = py - closestY;
  const distSq = dx * dx + dy * dy;

  if (distSq >= radius * radius) {
    return null;
  }

  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    return {
      nx: dx / dist,
      ny: dy / dist,
      penetration: radius - dist,
    };
  }

  // Circle center is inside the AABB: push out along the shallowest face
  const leftDist = px - col.minX;
  const rightDist = col.maxX - px;
  const topDist = py - col.minY;
  const bottomDist = col.maxY - py;
  const minFace = Math.min(leftDist, rightDist, topDist, bottomDist);

  if (minFace === leftDist) {
    return { nx: -1, ny: 0, penetration: leftDist + radius };
  }
  if (minFace === rightDist) {
    return { nx: 1, ny: 0, penetration: rightDist + radius };
  }
  if (minFace === topDist) {
    return { nx: 0, ny: -1, penetration: topDist + radius };
  }
  return { nx: 0, ny: 1, penetration: bottomDist + radius };
}

/**
 * Resolves circle movement from `(prevX, prevY)` to `(targetX, targetY)` against solid colliders
 * using sub-stepped iterative MTV projection + inward normal velocity cancellation (smooth sliding).
 */
export function resolveCircleMovementCollisions(
  input: CircleMovementCollisionInput
): CircleMovementCollisionResult {
  const radius = Math.max(1, input.radius);
  const startX = Number.isFinite(input.prevX) ? input.prevX : 0;
  const startY = Number.isFinite(input.prevY) ? input.prevY : 0;
  const endX = Number.isFinite(input.targetX) ? input.targetX : startX;
  const endY = Number.isFinite(input.targetY) ? input.targetY : startY;

  let vx = Number.isFinite(input.vx ?? 0) ? (input.vx ?? 0) : 0;
  let vy = Number.isFinite(input.vy ?? 0) ? (input.vy ?? 0) : 0;

  const totalDx = endX - startX;
  const totalDy = endY - startY;
  const totalDist = Math.hypot(totalDx, totalDy);

  const substeps = Math.min(
    FRONTIER_PHYSICS_CONFIG.MAX_SUBSTEPS_PER_FRAME,
    Math.max(1, Math.ceil(totalDist / FRONTIER_PHYSICS_CONFIG.MAX_SUBSTEP_DIST_PX))
  );
  const stepDx = totalDx / substeps;
  const stepDy = totalDy / substeps;

  let x = startX;
  let y = startY;
  let collided = false;
  const hitIdSet = new Set<string>();
  const hitKindSet = new Set<SolidColliderSourceKind>();

  const clampBound =
    input.worldHalfExtentPx !== undefined
      ? Math.max(0, input.worldHalfExtentPx - radius)
      : null;

  for (let s = 0; s < substeps; s++) {
    x += stepDx;
    y += stepDy;

    if (clampBound !== null) {
      if (x < -clampBound) {
        x = -clampBound;
        if (vx < 0) vx = 0;
      } else if (x > clampBound) {
        x = clampBound;
        if (vx > 0) vx = 0;
      }
      if (y < -clampBound) {
        y = -clampBound;
        if (vy < 0) vy = 0;
      } else if (y > clampBound) {
        y = clampBound;
        if (vy > 0) vy = 0;
      }
    }

    for (let iter = 0; iter < FRONTIER_PHYSICS_CONFIG.MAX_SOLVER_ITERATIONS_PER_SUBSTEP; iter++) {
      let resolvedAny = false;

      for (const col of input.colliders) {
        const contact =
          col.shape === 'CIRCLE'
            ? computeCircleVsCircleMtv(x, y, radius, col, totalDx, totalDy)
            : computeCircleVsAabbMtv(x, y, radius, col);

        if (!contact || contact.penetration <= 1e-4) {
          continue;
        }

        // Push circle out by exact MTV (+ tiny epsilon to prevent repeat micro-jitter)
        const push = contact.penetration + 0.01;
        x += contact.nx * push;
        y += contact.ny * push;

        // Cancel only the inward velocity component so ship slides cleanly along walls
        const inwardDot = vx * contact.nx + vy * contact.ny;
        if (inwardDot < 0) {
          vx -= inwardDot * contact.nx;
          vy -= inwardDot * contact.ny;
          if (Math.abs(vx) < 0.05) vx = 0;
          if (Math.abs(vy) < 0.05) vy = 0;
        }

        collided = true;
        resolvedAny = true;
        hitIdSet.add(col.id);
        hitKindSet.add(col.sourceKind);
      }

      if (!resolvedAny) {
        break;
      }
    }
  }

  return {
    x,
    y,
    vx,
    vy,
    collided,
    hitColliderIds: Array.from(hitIdSet),
    hitColliderKinds: Array.from(hitKindSet),
  };
}

/**
 * Ensures an initial spawn or reload coordinate never overlaps the solid Colony Core,
 * constructed walls/facilities, or asteroids. If the requested position is already free,
 * returns it unchanged (`adjusted: false`).
 */
export function findSafeInitialSpawnPosition(input: {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly colliders: ReadonlyArray<FrontierSolidCollider>;
  readonly worldHalfExtentPx?: number;
}): { readonly x: number; readonly y: number; readonly adjusted: boolean } {
  const isClear = (cx: number, cy: number): boolean => {
    if (
      input.worldHalfExtentPx !== undefined &&
      (Math.abs(cx) > input.worldHalfExtentPx - input.radius ||
        Math.abs(cy) > input.worldHalfExtentPx - input.radius)
    ) {
      return false;
    }
    for (const col of input.colliders) {
      const hit =
        col.shape === 'CIRCLE'
          ? computeCircleVsCircleMtv(cx, cy, input.radius + 2, col, 0, 1)
          : computeCircleVsAabbMtv(cx, cy, input.radius + 2, col);
      if (hit && hit.penetration > 0.05) {
        return false;
      }
    }
    return true;
  };

  if (isClear(input.x, input.y)) {
    return { x: input.x, y: input.y, adjusted: false };
  }

  // Prefer south of Colony Core first (clean visual entry below core at (0, 86)) then expanding rings
  const ringRadii = [86, 118, 152, 196, 240, 300];
  const angles = [
    Math.PI / 2,
    0,
    Math.PI,
    -Math.PI / 2,
    Math.PI / 4,
    (3 * Math.PI) / 4,
    -Math.PI / 4,
    (-3 * Math.PI) / 4,
  ];
  for (const dist of ringRadii) {
    for (const ang of angles) {
      const candX = Math.round((input.x + Math.cos(ang) * dist) * 100) / 100;
      const candY = Math.round((input.y + Math.sin(ang) * dist) * 100) / 100;
      if (isClear(candX, candY)) {
        return { x: candX, y: candY, adjusted: true };
      }
    }
  }

  // Final fallback: direct MTV push-out
  const pushed = resolveCircleMovementCollisions({
    prevX: input.x,
    prevY: input.y,
    targetX: input.x,
    targetY: input.y + 86,
    radius: input.radius,
    colliders: input.colliders,
    worldHalfExtentPx: input.worldHalfExtentPx,
  });
  return { x: pushed.x, y: pushed.y, adjusted: true };
}
