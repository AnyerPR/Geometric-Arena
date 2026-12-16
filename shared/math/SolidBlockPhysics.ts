import {
  resolveCircleAgainstSolidCircle,
  resolveSweptCircleAgainstSolidCircles,
  type SolidCircleObstacle,
} from './StationCollisionMath';

/**
 * Motor físico unificado de bloques espaciales sólidos (Cuadrados, Triángulos y Pentágonos).
 * Extraído directamente del comportamiento probado del modo SUPERVIVENCIA (`CollisionSystem.ts`)
 * y compartido 100% sin duplicación entre:
 *  - SUPERVIVENCIA (`src/game/systems/CollisionSystem.ts`)
 *  - OFFLINE (`src/offline/OfflineStationRoom.ts` + `OnlineArenaScene.ts`)
 *  - ONLINE (`server/rooms/ArenaRoom.ts` + `OnlineArenaScene.ts`)
 *  - PVP / Arena Clásica (`ArenaRoom` / `OnlineArenaScene` con o sin estación Aegis-Hex)
 *
 * Reglas invariables:
 *  1. Resolución física SIEMPRE incondicional (ningún cooldown ni protección de daño la interrumpe).
 *  2. Barrido continuo (sub-stepping) contra tunelización para velocidades altas, Dodge e Impulso Cinético.
 *  3. Separación sólida residual + cancelación de velocidad entrante (sin incrustación ni vibración).
 *  4. Reporte completo de impactos (`impacts`) incluso cuando el barrido ya separó al móvil por epsilon,
 *     garantizando que el empuje al bloque y el daño por contacto (con cooldown) se disparen siempre.
 */

export const SPACE_BLOCK_PHYSICS_CONSTANTS = {
  /** Reparto de desplazamiento sobre el bloque al chocar jugador-bloque (idéntico a Supervivencia). */
  PLAYER_TO_BLOCK_OBSTACLE_SHARE: 0.22,
  /** Reparto de desplazamiento sobre el bloque al chocar enemigo-bloque (idéntico a Supervivencia). */
  ENEMY_TO_BLOCK_OBSTACLE_SHARE: 0.2,
  /** Reparto simétrico al separar dos bloques sólidos entre sí. */
  BLOCK_TO_BLOCK_OBSTACLE_SHARE: 0.5,
  /** Impulso físico impartido al bloque espacial al recibir impacto de casco (px/s, idéntico a Supervivencia). */
  BLOCK_CONTACT_KNOCKBACK_IMPULSE: 55,
  /** Fricción lineal suave de bloques espaciales tras recibir empuje (px/s², idéntico a PolygonEntity drag=18). */
  BLOCK_DRAG_PX_PER_SEC2: 18,
} as const;

export type SpaceBlockObstacle = SolidCircleObstacle;

export interface SpaceBlockImpactEvent {
  readonly blockId: string;
  /** Normal unitaria que apunta desde el bloque HACIA la entidad móvil. */
  readonly normalX: number;
  readonly normalY: number;
  /** Desplazamiento de posición a aplicar al bloque por la separación física. */
  readonly blockDeltaX: number;
  readonly blockDeltaY: number;
  /** Impulso de velocidad a sumar al bloque (alejado del móvil). */
  readonly blockImpulseVx: number;
  readonly blockImpulseVy: number;
}

export interface SpaceBlockResolutionResult {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly collided: boolean;
  readonly impacts: readonly SpaceBlockImpactEvent[];
}

export interface ProjectileSpaceBlockHit {
  readonly blockId: string;
  readonly hitX: number;
  readonly hitY: number;
  /** Parámetro normalizado [0..1] a lo largo del segmento [prev -> next]. */
  readonly t: number;
}

const EMPTY_IMPACTS: readonly SpaceBlockImpactEvent[] = [];

/**
 * Resuelve en dos pasadas (barrido anti-tunelización + separación sólida residual)
 * cualquier entidad móvil circular (jugador, nave, piloto o enemigo) contra los bloques sólidos del espacio.
 *
 * Devuelve:
 *  - Posición y velocidad resueltas (fuera de todo bloque, sin componente de velocidad entrante).
 *  - Lista completa de `impacts` con normal, desplazamiento e impulso para cada bloque tocado,
 *    incluso si la pasada 1 ya dejó al móvil fuera por epsilon (+0.05 px).
 */
export function resolveEntityAgainstSpaceBlocks(
  prevX: number,
  prevY: number,
  targetX: number,
  targetY: number,
  moverRadius: number,
  vx: number,
  vy: number,
  blocks: readonly SpaceBlockObstacle[],
  obstacleShare: number = SPACE_BLOCK_PHYSICS_CONSTANTS.PLAYER_TO_BLOCK_OBSTACLE_SHARE,
  knockbackImpulse: number = SPACE_BLOCK_PHYSICS_CONSTANTS.BLOCK_CONTACT_KNOCKBACK_IMPULSE
): SpaceBlockResolutionResult {
  if (blocks.length === 0) {
    return {
      x: targetX,
      y: targetY,
      vx,
      vy,
      collided: false,
      impacts: EMPTY_IMPACTS,
    };
  }

  let curX = targetX;
  let curY = targetY;
  let curVx = vx;
  let curVy = vy;
  let anyCollision = false;

  // Mapa por blockId para fusionar impactos de Pasada 1 (swept) y Pasada 2 (residual) sin duplicados
  const impactsByBlockId = new Map<
    string,
    {
      blockId: string;
      normalX: number;
      normalY: number;
      blockDeltaX: number;
      blockDeltaY: number;
      blockImpulseVx: number;
      blockImpulseVy: number;
    }
  >();

  // PASADA 1: Barrido continuo (sub-stepping) anti-tunelización
  const swept = resolveSweptCircleAgainstSolidCircles(
    prevX,
    prevY,
    targetX,
    targetY,
    moverRadius,
    vx,
    vy,
    blocks
  );
  if (swept.collided) {
    curX = swept.x;
    curY = swept.y;
    curVx = swept.vx;
    curVy = swept.vy;
    anyCollision = true;

    for (let i = 0; i < swept.hitObstacleIds.length; i += 1) {
      const hitId = swept.hitObstacleIds[i];
      let hitBlock: SpaceBlockObstacle | undefined;
      for (let b = 0; b < blocks.length; b += 1) {
        if (blocks[b].id === hitId) {
          hitBlock = blocks[b];
          break;
        }
      }
      if (!hitBlock) continue;

      const dx = curX - hitBlock.x;
      const dy = curY - hitBlock.y;
      const dist = Math.hypot(dx, dy);
      const nx = dist > 1e-4 ? dx / dist : 1;
      const ny = dist > 1e-4 ? dy / dist : 0;

      // Calcular empuje posicional proporcional a obstacleShare (idéntico al 0.22 de Supervivencia)
      // empujando el bloque en sentido -n (alejándolo del móvil, sin jamás reducir la separación).
      const minDist = moverRadius + hitBlock.radius;
      const projAlongNormal =
        (targetX - hitBlock.x) * nx + (targetY - hitBlock.y) * ny;
      const penetration = Math.max(0, minDist - projAlongNormal);
      const clampedPush =
        obstacleShare > 0
          ? Math.min(penetration, moverRadius) * obstacleShare
          : 0;

      impactsByBlockId.set(hitId, {
        blockId: hitId,
        normalX: nx,
        normalY: ny,
        blockDeltaX: -nx * clampedPush,
        blockDeltaY: -ny * clampedPush,
        blockImpulseVx: -nx * knockbackImpulse,
        blockImpulseVy: -ny * knockbackImpulse,
      });
    }
  }

  // PASADA 2: Separación sólida residual (hasta 2 iteraciones para bloques contiguos)
  for (let iter = 0; iter < 2; iter += 1) {
    let resolvedThisIter = false;
    for (let i = 0; i < blocks.length; i += 1) {
      const block = blocks[i];
      const existingImpact = impactsByBlockId.get(block.id);
      const effectiveBlockX = block.x + (existingImpact?.blockDeltaX ?? 0);
      const effectiveBlockY = block.y + (existingImpact?.blockDeltaY ?? 0);

      const res = resolveCircleAgainstSolidCircle(
        curX,
        curY,
        moverRadius,
        curVx,
        curVy,
        effectiveBlockX,
        effectiveBlockY,
        block.radius,
        obstacleShare
      );
      if (!res.collided) continue;

      curX = res.x;
      curY = res.y;
      curVx = res.vx;
      curVy = res.vy;
      anyCollision = true;
      resolvedThisIter = true;

      if (existingImpact) {
        existingImpact.normalX = res.normalX;
        existingImpact.normalY = res.normalY;
        existingImpact.blockDeltaX += res.obstacleDeltaX;
        existingImpact.blockDeltaY += res.obstacleDeltaY;
        existingImpact.blockImpulseVx = -res.normalX * knockbackImpulse;
        existingImpact.blockImpulseVy = -res.normalY * knockbackImpulse;
      } else {
        impactsByBlockId.set(block.id, {
          blockId: block.id,
          normalX: res.normalX,
          normalY: res.normalY,
          blockDeltaX: res.obstacleDeltaX,
          blockDeltaY: res.obstacleDeltaY,
          blockImpulseVx: -res.normalX * knockbackImpulse,
          blockImpulseVy: -res.normalY * knockbackImpulse,
        });
      }
    }
    if (!resolvedThisIter) {
      break;
    }
  }

  return {
    x: curX,
    y: curY,
    vx: curVx,
    vy: curVy,
    collided: anyCollision,
    impacts:
      impactsByBlockId.size > 0
        ? Array.from(impactsByBlockId.values())
        : EMPTY_IMPACTS,
  };
}

/**
 * Prueba continua segmento-círculo (cero tunelización) para proyectiles contra bloques sólidos del espacio.
 * Devuelve el PRIMER bloque impactado a lo largo del segmento [prev -> next] (menor `t`).
 */
export function checkProjectileAgainstSpaceBlocks(
  prevX: number,
  prevY: number,
  nextX: number,
  nextY: number,
  projectileRadius: number,
  blocks: readonly SpaceBlockObstacle[],
  ignoreBlockId?: (blockId: string) => boolean
): ProjectileSpaceBlockHit | null {
  if (blocks.length === 0) return null;

  const segDx = nextX - prevX;
  const segDy = nextY - prevY;
  const segLenSq = segDx * segDx + segDy * segDy;

  let bestHit: ProjectileSpaceBlockHit | null = null;

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (ignoreBlockId && ignoreBlockId(block.id)) {
      continue;
    }

    const hitRadius = projectileRadius + block.radius;
    const hitRadiusSq = hitRadius * hitRadius;

    let t = 0;
    if (segLenSq > 1e-8) {
      t =
        ((block.x - prevX) * segDx + (block.y - prevY) * segDy) / segLenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
    }

    const closestX = prevX + segDx * t;
    const closestY = prevY + segDy * t;
    const dx = block.x - closestX;
    const dy = block.y - closestY;
    const perpDistSq = dx * dx + dy * dy;

    if (perpDistSq <= hitRadiusSq) {
      let tEntry = t;
      if (segLenSq > 1e-8) {
        const segLen = Math.sqrt(segLenSq);
        const halfChord = Math.sqrt(Math.max(0, hitRadiusSq - perpDistSq));
        tEntry = Math.max(0, t - halfChord / segLen);
      }
      if (!bestHit || tEntry < bestHit.t) {
        bestHit = {
          blockId: block.id,
          hitX: prevX + segDx * tEntry,
          hitY: prevY + segDy * tEntry,
          t: tEntry,
        };
      }
    }
  }

  return bestHit;
}
