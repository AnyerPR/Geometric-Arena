import {
  EVOLUTION_DEFINITIONS,
  INITIAL_EVOLUTION_ID,
} from '../../../shared/config/EvolutionConfig';
import {
  PVP_PLAYER_RADIUS,
  type PvpTankId,
} from '../../../shared/config/PvpConfig';
import type {
  EvolutionBranch,
  EvolutionDefinitionSpec,
  GeometricHullSpec,
  WeaponMountSpec,
} from '../types/GameTypes';

/**
 * Mapeo oficial de cada tanque PvP hacia su arquetipo visual real de Geometric Arena
 * (`EvolutionConfig.ts`), reutilizado tanto por `PlayerEntity` (Phaser) como por
 * `TankPreviewSvg` (tienda táctica y HUD).
 */
const PVP_TANK_SOURCE_EVOLUTION_ID: Readonly<Record<PvpTankId, string>> = {
  STANDARD: INITIAL_EVOLUTION_ID,
  VANGUARD: 'artillery-l10-siege',
  STRIKER: 'assault-l5-striker',
  AEGIS: 'defense-l10-aegis',
};

const PVP_TANK_AUDIO_BRANCH: Readonly<Record<PvpTankId, EvolutionBranch>> = {
  STANDARD: 'BASE',
  VANGUARD: 'ARTILLERY',
  STRIKER: 'ASSAULT',
  AEGIS: 'DEFENSE',
};

interface TeamPaletteOverride {
  readonly primaryColor: number;
  readonly strokeColor: number;
  readonly coreColor: number;
  readonly barrelFillColor: number;
  readonly barrelStrokeColor: number;
  readonly barrelMuzzleColor: number;
}

const LOCAL_PALETTE_BY_TANK: Readonly<Record<PvpTankId, TeamPaletteOverride>> = {
  STANDARD: {
    primaryColor: 0x0f172a,
    strokeColor: 0x38bdf8,
    coreColor: 0x22d3ee,
    barrelFillColor: 0x1e293b,
    barrelStrokeColor: 0x38bdf8,
    barrelMuzzleColor: 0x7dd3fc,
  },
  VANGUARD: {
    primaryColor: 0x172554,
    strokeColor: 0x60a5fa,
    coreColor: 0x38bdf8,
    barrelFillColor: 0x1e3a8a,
    barrelStrokeColor: 0x93c5fd,
    barrelMuzzleColor: 0xe0f2fe,
  },
  STRIKER: {
    primaryColor: 0x082f49,
    strokeColor: 0x22d3ee,
    coreColor: 0x34d399,
    barrelFillColor: 0x0f2942,
    barrelStrokeColor: 0x22d3ee,
    barrelMuzzleColor: 0xa5f3fc,
  },
  AEGIS: {
    primaryColor: 0x022c22,
    strokeColor: 0x34d399,
    coreColor: 0xfbbf24,
    barrelFillColor: 0x065f46,
    barrelStrokeColor: 0x6ee7b7,
    barrelMuzzleColor: 0xfef08a,
  },
};

const RIVAL_PALETTE_BY_TANK: Readonly<Record<PvpTankId, TeamPaletteOverride>> = {
  STANDARD: {
    primaryColor: 0x2b0a14,
    strokeColor: 0xfb7185,
    coreColor: 0xf43f5e,
    barrelFillColor: 0x3b0d1b,
    barrelStrokeColor: 0xfda4af,
    barrelMuzzleColor: 0xfecdd3,
  },
  VANGUARD: {
    primaryColor: 0x3b0a18,
    strokeColor: 0xf43f5e,
    coreColor: 0xfb923c,
    barrelFillColor: 0x4c0519,
    barrelStrokeColor: 0xfda4af,
    barrelMuzzleColor: 0xfed7aa,
  },
  STRIKER: {
    primaryColor: 0x2e0b16,
    strokeColor: 0xfb7185,
    coreColor: 0xfbbf24,
    barrelFillColor: 0x450a1e,
    barrelStrokeColor: 0xfda4af,
    barrelMuzzleColor: 0xfef08a,
  },
  AEGIS: {
    primaryColor: 0x360c14,
    strokeColor: 0xf59e0b,
    coreColor: 0xf43f5e,
    barrelFillColor: 0x4a121b,
    barrelStrokeColor: 0xfcd34d,
    barrelMuzzleColor: 0xfef08a,
  },
};

function findBaseEvolution(evolutionId: string): EvolutionDefinitionSpec {
  const found = EVOLUTION_DEFINITIONS.find((def) => def.id === evolutionId);
  if (found) return found;
  return EVOLUTION_DEFINITIONS[0];
}

function scaleMountsForPvpRadius(
  mounts: readonly WeaponMountSpec[],
  sourceRadius: number,
  targetRadius: number
): readonly WeaponMountSpec[] {
  const ratio = targetRadius / Math.max(1, sourceRadius);
  return mounts.map((m) => ({
    ...m,
    offsetX: Math.round(m.offsetX * ratio),
    offsetY: Math.round(m.offsetY * ratio),
    length: Math.max(24, Math.round(m.length * ratio)),
    width: Math.max(8, Math.round(m.width * ratio)),
  }));
}

function buildPvpTankSpec(
  tankId: PvpTankId,
  isLocal: boolean
): EvolutionDefinitionSpec {
  const source = findBaseEvolution(PVP_TANK_SOURCE_EVOLUTION_ID[tankId]);
  const palette = isLocal
    ? LOCAL_PALETTE_BY_TANK[tankId]
    : RIVAL_PALETTE_BY_TANK[tankId];

  // Mantener silueta fiel al radio físico PvP para claridad de impactos y colisiones
  const visualRadius =
    tankId === 'VANGUARD' || tankId === 'AEGIS'
      ? PVP_PLAYER_RADIUS + 1
      : PVP_PLAYER_RADIUS;

  const hull: GeometricHullSpec = {
    ...source.hull,
    radius: visualRadius,
    primaryColor: palette.primaryColor,
    strokeColor: palette.strokeColor,
    coreColor: palette.coreColor,
    barrelFillColor: palette.barrelFillColor,
    barrelStrokeColor: palette.barrelStrokeColor,
    barrelMuzzleColor: palette.barrelMuzzleColor,
  };

  // En PVP todos los cañones disparan hacia el frente (conservar geometría frontal sin cañón trasero confuso)
  const frontMounts = source.weaponLoadout.mounts.filter(
    (m) => Math.abs(m.angleOffsetRad) < Math.PI / 2
  );
  const selectedMounts =
    frontMounts.length > 0 ? frontMounts : source.weaponLoadout.mounts;

  return {
    ...source,
    id: `pvp-${tankId.toLowerCase()}-${isLocal ? 'local' : 'rival'}`,
    hull,
    weaponLoadout: {
      ...source.weaponLoadout,
      mounts: scaleMountsForPvpRadius(
        selectedMounts,
        source.hull.radius,
        visualRadius
      ),
    },
  };
}

const CACHED_LOCAL_SPECS: Readonly<Record<PvpTankId, EvolutionDefinitionSpec>> = {
  STANDARD: buildPvpTankSpec('STANDARD', true),
  VANGUARD: buildPvpTankSpec('VANGUARD', true),
  STRIKER: buildPvpTankSpec('STRIKER', true),
  AEGIS: buildPvpTankSpec('AEGIS', true),
};

const CACHED_RIVAL_SPECS: Readonly<Record<PvpTankId, EvolutionDefinitionSpec>> = {
  STANDARD: buildPvpTankSpec('STANDARD', false),
  VANGUARD: buildPvpTankSpec('VANGUARD', false),
  STRIKER: buildPvpTankSpec('STRIKER', false),
  AEGIS: buildPvpTankSpec('AEGIS', false),
};

/**
 * Devuelve la especificación visual real de Geometric Arena para un tanque PvP.
 * Pre-calculada en caché (0 asignaciones por frame).
 */
export function getPvpTankEvolutionSpec(
  tankId: PvpTankId,
  isLocal: boolean
): EvolutionDefinitionSpec {
  const table = isLocal ? CACHED_LOCAL_SPECS : CACHED_RIVAL_SPECS;
  return table[tankId] ?? table.STANDARD;
}

/**
 * Devuelve la rama de audio oficial de Geometric Arena asociada al tanque PvP.
 */
export function getPvpTankAudioBranch(tankId: PvpTankId): EvolutionBranch {
  return PVP_TANK_AUDIO_BRANCH[tankId] ?? 'BASE';
}
