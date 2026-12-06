import {
  GeometricHullSpec,
  MovementStatsConfig,
  WeaponMountSpec,
} from '../types/SimulationTypes';

export interface PlayerBaseConfigSpec {
  readonly id: string;
  readonly archetypeName: string;
  readonly maxHealth: number;
  readonly hull: GeometricHullSpec;
  readonly movement: MovementStatsConfig;
  readonly aimTurnLerp: number;
  readonly defaultMounts: readonly WeaponMountSpec[];
}

export const PLAYER_BASE_CONFIG: PlayerBaseConfigSpec = {
  id: 'local-player-01',
  archetypeName: 'Vanguardia Hexagonal Mk.I',
  maxHealth: 100,
  hull: {
    shape: 'HEXAGON',
    radius: 26,
    primaryColor: 0x0f172a,
    strokeColor: 0x38bdf8,
    coreColor: 0x0ea5e9,
    strokeWidth: 3,
  },
  movement: {
    maxSpeed: 340,
    acceleration: 1650,
    drag: 1200,
    hullTurnLerp: 0.14,
  },
  aimTurnLerp: 0.35,
  defaultMounts: [
    {
      slotId: 'primary-center-barrel',
      offsetX: 16,
      offsetY: 0,
      angleOffsetRad: 0,
      length: 34,
      width: 14,
      recoilDistance: 7,
      cooldownMs: 320,
    },
  ],
};
