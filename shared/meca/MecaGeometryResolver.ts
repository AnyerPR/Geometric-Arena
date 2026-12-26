/**
 * Resolutor puro de geometría, puntos de montaje y colisiones para MECA UNION (Fase 2).
 *
 * Garantías:
 * - Con chassis === null (Modo Clásico): devuelve exactamente la geometría, puntos de montaje
 *   y radio de colisión originales de la evolución (evo.hull.radius), sin aproximaciones.
 * - Con chasis MECA activo: el radio visual del casco y el radio físico de colisión son
 *   el mismo valor determinista (`collisionRadiusPx === hullRadiusPx`).
 * - Idéntico en servidor, cliente en partida y vista previa del Constructor.
 */

import {
  MECA_HULL_GROWTH_FACTOR,
  MECA_MAX_HULL_RADIUS_PX,
  MECA_MIN_HULL_RADIUS_PX,
  MECA_REFERENCE_BASE_HULL_RADIUS_PX,
} from '../config/MecaCatalogConfig';
import type {
  EvolutionDefinitionSpec,
  Vector2D,
  WeaponMountSpec,
} from '../types/SimulationTypes';
import type {
  MecaChassisDefinition,
  MecaChassisSlotSpec,
  MecaComponentDefinition,
  MecaResolvedGeometry,
  MecaResolvedSlotMount,
  NormalizedPoint2D,
} from './MecaTypes';

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function scaleNormalizedPolygon(
  poly: readonly NormalizedPoint2D[],
  radiusPx: number
): readonly Vector2D[] {
  return poly.map((pt) => ({
    x: pt.x * radiusPx,
    y: pt.y * radiusPx,
  }));
}

/**
 * Calcula el radio maestro (visual y físico 1:1) del casco.
 * En Modo Clásico devuelve exactamente `evo.hull.radius`.
 */
export function resolveMecaHullRadiusPx(
  evo: EvolutionDefinitionSpec,
  chassis: MecaChassisDefinition | null
): number {
  if (!chassis) {
    return evo.hull.radius;
  }
  const evoGrowthDelta = evo.hull.radius - MECA_REFERENCE_BASE_HULL_RADIUS_PX;
  const rawRadius = Math.round(
    chassis.geometry.baseHullRadiusPx + evoGrowthDelta * MECA_HULL_GROWTH_FACTOR
  );
  return clampNumber(rawRadius, MECA_MIN_HULL_RADIUS_PX, MECA_MAX_HULL_RADIUS_PX);
}

/**
 * Resuelve geometría visual, hitbox y puntos de montaje.
 */
export function resolveMecaGeometry(
  evo: EvolutionDefinitionSpec,
  chassis: MecaChassisDefinition | null,
  installedEntries: readonly {
    readonly slot: MecaChassisSlotSpec;
    readonly component: MecaComponentDefinition;
  }[] = []
): MecaResolvedGeometry {
  if (!chassis) {
    return {
      renderMode: 'CLASSIC_EVOLUTION',
      chassisId: null,
      hull: evo.hull,
      hullRadiusPx: evo.hull.radius,
      collisionRadiusPx: evo.hull.radius,
      hullPolygonPx: null,
      innerCorePolygonPx: null,
      armorPlatePolygonsPx: null,
      weaponMounts: evo.weaponLoadout.mounts,
      slotMounts: [],
    };
  }

  const hullRadiusPx = resolveMecaHullRadiusPx(evo, chassis);
  const componentBySlotId = new Map<string, MecaComponentDefinition>();
  for (const entry of installedEntries) {
    componentBySlotId.set(entry.slot.slotId, entry.component);
  }

  const slotMounts: MecaResolvedSlotMount[] = chassis.slots.map((slot) => {
    const installed = componentBySlotId.get(slot.slotId) ?? null;
    return {
      slotId: slot.slotId,
      slotType: slot.slotType,
      componentId: installed ? installed.id : null,
      visualModuleId: installed ? installed.visualModuleId : null,
      offsetX: slot.mountOffsetNorm.x * hullRadiusPx,
      offsetY: slot.mountOffsetNorm.y * hullRadiusPx,
      angleOffsetRad: slot.mountAngleOffsetRad,
      visualLayer: slot.visualLayer,
    };
  });

  const installedWeapons = installedEntries.filter(
    (entry) => entry.component.slotType === 'WEAPON' && entry.component.weaponSpec
  );

  let weaponMounts: WeaponMountSpec[];
  if (installedWeapons.length > 0) {
    weaponMounts = installedWeapons.map(({ slot, component }) => {
      const spec = component.weaponSpec!;
      return {
        slotId: slot.slotId,
        offsetX: slot.mountOffsetNorm.x * hullRadiusPx,
        offsetY: slot.mountOffsetNorm.y * hullRadiusPx,
        angleOffsetRad: slot.mountAngleOffsetRad,
        length: Math.round(spec.barrelLengthNorm * hullRadiusPx),
        width: Math.max(8, Math.round(spec.barrelWidthNorm * hullRadiusPx)),
        recoilDistance: spec.recoilDistancePx,
        cooldownMs: spec.baseCooldownMs,
      };
    });
  } else {
    // Sin componente WEAPON instalado: conserva el armamento de la evolución
    // anclado proporcionalmente al borde del chasis físico.
    const scaleRatio = evo.hull.radius > 0 ? hullRadiusPx / evo.hull.radius : 1;
    weaponMounts = evo.weaponLoadout.mounts.map((mount) => ({
      ...mount,
      offsetX: mount.offsetX * scaleRatio,
      offsetY: mount.offsetY * scaleRatio,
    }));
  }

  return {
    renderMode: 'MECA_MODULAR',
    chassisId: chassis.id,
    hull: {
      ...evo.hull,
      radius: hullRadiusPx,
    },
    hullRadiusPx,
    collisionRadiusPx: hullRadiusPx,
    hullPolygonPx: scaleNormalizedPolygon(chassis.geometry.hullPolygonNorm, hullRadiusPx),
    innerCorePolygonPx: scaleNormalizedPolygon(
      chassis.geometry.innerCorePolygonNorm,
      hullRadiusPx
    ),
    armorPlatePolygonsPx: chassis.geometry.armorPlatePolygonsNorm.map((plate) =>
      scaleNormalizedPolygon(plate, hullRadiusPx)
    ),
    weaponMounts,
    slotMounts,
  };
}

/**
 * Calcula la posición exacta en mundo de la boca del cañón a partir del centro del vehículo,
 * ángulo de apuntado y especificación del montaje (compatible con WeaponSystem y ServerWorldSimulation).
 */
export function computeMuzzleWorldPosition(
  origin: Vector2D,
  aimAngleRad: number,
  mount: WeaponMountSpec
): Vector2D {
  const cos = Math.cos(aimAngleRad);
  const sin = Math.sin(aimAngleRad);
  const localMuzzleX = mount.offsetX + mount.length * Math.cos(mount.angleOffsetRad);
  const localMuzzleY = mount.offsetY + mount.length * Math.sin(mount.angleOffsetRad);
  return {
    x: origin.x + localMuzzleX * cos - localMuzzleY * sin,
    y: origin.y + localMuzzleX * sin + localMuzzleY * cos,
  };
}

/**
 * Prueba pura de colisión circular entre dos entidades (idéntica a ServerWorldSimulation y CollisionSystem).
 */
export function checkCircleCollision(
  ax: number,
  ay: number,
  radiusA: number,
  bx: number,
  by: number,
  radiusB: number
): boolean {
  if (
    !Number.isFinite(ax) ||
    !Number.isFinite(ay) ||
    !Number.isFinite(radiusA) ||
    !Number.isFinite(bx) ||
    !Number.isFinite(by) ||
    !Number.isFinite(radiusB) ||
    radiusA < 0 ||
    radiusB < 0
  ) {
    return false;
  }
  const dx = bx - ax;
  const dy = by - ay;
  const hitRadius = radiusA + radiusB;
  return dx * dx + dy * dy <= hitRadius * hitRadius;
}
