import {
  DestructiblePolygonConfigSpec,
  PolygonType,
} from '../types/SimulationTypes';

/**
 * Configuraciones puras de los polígonos destructibles de la arena.
 * Recompensas de XP y daño por contacto:
 * - Cuadrado: 10 XP · 5 de daño por contacto
 * - Triángulo: 25 XP · 10 de daño por contacto
 * - Pentágono: 130 XP · 20 de daño por contacto
 */
export const POLYGON_ARCHETYPES: Readonly<
  Record<PolygonType, DestructiblePolygonConfigSpec>
> = {
  SQUARE: {
    type: 'SQUARE',
    displayName: 'Cuadrado',
    sides: 4,
    radius: 19,
    maxHealth: 50,
    xpReward: 10,
    contactDamage: 5,
    contactCooldownMs: 650,
    primaryColor: 0x422006,
    strokeColor: 0xfacc15,
    coreColor: 0xfef08a,
    strokeWidth: 2.5,
    driftSpeed: 22,
    rotationSpeedRadPerSec: 0.45,
    spawnWeight: 58,
  },
  TRIANGLE: {
    type: 'TRIANGLE',
    displayName: 'Triángulo',
    sides: 3,
    radius: 22,
    maxHealth: 75,
    xpReward: 25,
    contactDamage: 10,
    contactCooldownMs: 650,
    primaryColor: 0x4c0519,
    strokeColor: 0xf43f5e,
    coreColor: 0xfda4af,
    strokeWidth: 2.5,
    driftSpeed: 34,
    rotationSpeedRadPerSec: 0.72,
    spawnWeight: 30,
  },
  PENTAGON: {
    type: 'PENTAGON',
    displayName: 'Pentágono',
    sides: 5,
    radius: 34,
    maxHealth: 200,
    xpReward: 130,
    contactDamage: 20,
    contactCooldownMs: 650,
    primaryColor: 0x1e1b4b,
    strokeColor: 0x818cf8,
    coreColor: 0xc7d2fe,
    strokeWidth: 3.5,
    driftSpeed: 14,
    rotationSpeedRadPerSec: 0.28,
    spawnWeight: 12,
  },
};

export interface PolygonSpawnerConfigSpec {
  readonly initialCount: number;
  readonly maxActivePolygons: number;
  readonly respawnIntervalMs: number;
  readonly mapPaddingPx: number;
  readonly minDistanceFromPlayerPx: number;
}

export const POLYGON_SPAWNER_CONFIG: PolygonSpawnerConfigSpec = {
  initialCount: 72,
  maxActivePolygons: 86,
  respawnIntervalMs: 850,
  mapPaddingPx: 110,
  minDistanceFromPlayerPx: 230,
};
