import type { SpaceBlockObstacle } from '../math/SolidBlockPhysics';
import type { MovementStatsConfig } from '../types/SimulationTypes';

/**
 * CONFIGURACIÓN COMPARTIDA DEL MODO ONLINE PVP 1 VS 1 — GEOMETRIC ARENA
 *
 * Reglas invariables:
 *  - Exclusivamente 2 jugadores por sala (1 vs 1).
 *  - Duración exacta controlada por el servidor: 2 minutos 30 segundos (150 000 ms).
 *  - Recompensas independientes (Puntos de victoria y Estelas):
 *      - Ganador: +1 punto de victoria, +100 Estelas
 *      - Perdedor: +0 puntos de victoria, +40 Estelas
 *      - Empate: +0 puntos de victoria, +20 Estelas para cada jugador
 */

export const PVP_ROOM_NAME = 'pvp_1v1' as const;
export const PVP_MAX_PLAYERS = 2 as const;

/** Duración exacta de la partida PvP 1v1: 2 minutos y 30 segundos. */
export const PVP_MATCH_DURATION_MS = 150_000 as const;

/** Cuenta atrás breve cuando ambos jugadores están conectados antes de abrir el combate. */
export const PVP_PREMATCH_COUNTDOWN_MS = 3_000 as const;

/** Tiempo de reaparición tras ser eliminado durante el duelo. */
export const PVP_RESPAWN_DELAY_MS = 2_000 as const;

/** Escudo breve al reaparecer para evitar eliminaciones instantáneas al renacer. */
export const PVP_SPAWN_SHIELD_MS = 1_400 as const;

/** Frecuencia autoritativa de simulación del servidor PvP (30 Hz). */
export const PVP_SIMULATION_TICK_HZ = 30 as const;
export const PVP_FIXED_TICK_MS = 1000 / PVP_SIMULATION_TICK_HZ;
export const PVP_PATCH_RATE_MS = 50 as const;

export type PvpPhase = 'MATCHMAKING' | 'COUNTDOWN' | 'IN_GAME' | 'FINISHED';
export type PvpMatchOutcome = 'NONE' | 'WIN' | 'DRAW';
export type PvpPlayerOutcome = 'WIN' | 'LOSS' | 'DRAW';

export interface PvpRewardGrant {
  readonly outcome: PvpPlayerOutcome;
  readonly victoryPoints: number;
  readonly estelas: number;
}

export const PVP_REWARDS: Readonly<Record<PvpPlayerOutcome, PvpRewardGrant>> = {
  WIN: {
    outcome: 'WIN',
    victoryPoints: 1,
    estelas: 100,
  },
  LOSS: {
    outcome: 'LOSS',
    victoryPoints: 0,
    estelas: 40,
  },
  DRAW: {
    outcome: 'DRAW',
    victoryPoints: 0,
    estelas: 20,
  },
};

export interface PvpArenaBlockSpec extends SpaceBlockObstacle {
  readonly shape: 'SQUARE' | 'PENTAGON' | 'TRIANGLE';
  readonly fillHex: number;
  readonly strokeHex: number;
}

export const PVP_ARENA_WIDTH = 2200 as const;
export const PVP_ARENA_HEIGHT = 1600 as const;

export const PVP_PLAYER_MAX_HP = 120 as const;
export const PVP_PLAYER_RADIUS = 24 as const;
export const PVP_AIM_TURN_LERP = 0.34 as const;

export const PVP_MOVEMENT_STATS: MovementStatsConfig = {
  maxSpeed: 335,
  acceleration: 1420,
  drag: 820,
  hullTurnLerp: 0.22,
};

export const PVP_COMBAT_CONFIG = {
  projectileSpeed: 790,
  projectileDamage: 24,
  projectileRadius: 7,
  projectileLifetimeMs: 1750,
  fireCooldownMs: 220,
  muzzleOffsetPx: 30,
  dashCooldownMs: 3200,
  dashImpulseSpeed: 540,
  maxActiveProjectilesPerPlayer: 10,
} as const;

export interface PvpSpawnPoint {
  readonly x: number;
  readonly y: number;
  readonly angle: number;
}

export const PVP_PRIMARY_SPAWN_POINTS: readonly [PvpSpawnPoint, PvpSpawnPoint] = [
  { x: 260, y: PVP_ARENA_HEIGHT / 2, angle: 0 },
  { x: PVP_ARENA_WIDTH - 260, y: PVP_ARENA_HEIGHT / 2, angle: Math.PI },
];

export const PVP_RESPAWN_CANDIDATES: readonly PvpSpawnPoint[] = [
  { x: 260, y: PVP_ARENA_HEIGHT / 2, angle: 0 },
  { x: PVP_ARENA_WIDTH - 260, y: PVP_ARENA_HEIGHT / 2, angle: Math.PI },
  { x: 340, y: 280, angle: Math.PI / 4 },
  { x: PVP_ARENA_WIDTH - 340, y: PVP_ARENA_HEIGHT - 280, angle: -Math.PI * 0.75 },
  { x: 340, y: PVP_ARENA_HEIGHT - 280, angle: -Math.PI / 4 },
  { x: PVP_ARENA_WIDTH - 340, y: 280, angle: Math.PI * 0.75 },
];

/**
 * Coberturas geométricas sólidas y simétricas para duelos 1 vs 1.
 * Utilizan exactamente el mismo motor físico sólido (`SolidBlockPhysics.ts`).
 */
export const PVP_ARENA_COVER_BLOCKS: readonly PvpArenaBlockSpec[] = [
  // Núcleo central simétrico (dos pilares desplazados verticalmente)
  {
    id: 'pvp_blk_center_n',
    shape: 'PENTAGON',
    x: PVP_ARENA_WIDTH / 2,
    y: PVP_ARENA_HEIGHT / 2 - 220,
    radius: 56,
    fillHex: 0x38bdf8,
    strokeHex: 0x7dd3fc,
  },
  {
    id: 'pvp_blk_center_s',
    shape: 'PENTAGON',
    x: PVP_ARENA_WIDTH / 2,
    y: PVP_ARENA_HEIGHT / 2 + 220,
    radius: 56,
    fillHex: 0x38bdf8,
    strokeHex: 0x7dd3fc,
  },
  // Escudos laterales oeste
  {
    id: 'pvp_blk_west_nw',
    shape: 'SQUARE',
    x: 680,
    y: 450,
    radius: 48,
    fillHex: 0x1e3a5f,
    strokeHex: 0x38bdf8,
  },
  {
    id: 'pvp_blk_west_sw',
    shape: 'SQUARE',
    x: 680,
    y: PVP_ARENA_HEIGHT - 450,
    radius: 48,
    fillHex: 0x1e3a5f,
    strokeHex: 0x38bdf8,
  },
  // Escudos laterales este (espejo exacto)
  {
    id: 'pvp_blk_east_ne',
    shape: 'SQUARE',
    x: PVP_ARENA_WIDTH - 680,
    y: 450,
    radius: 48,
    fillHex: 0x3f1d38,
    strokeHex: 0xf43f5e,
  },
  {
    id: 'pvp_blk_east_se',
    shape: 'SQUARE',
    x: PVP_ARENA_WIDTH - 680,
    y: PVP_ARENA_HEIGHT - 450,
    radius: 48,
    fillHex: 0x3f1d38,
    strokeHex: 0xf43f5e,
  },
  // Triángulos tácticos de flanco
  {
    id: 'pvp_blk_flank_n',
    shape: 'TRIANGLE',
    x: PVP_ARENA_WIDTH / 2,
    y: 230,
    radius: 40,
    fillHex: 0x312e81,
    strokeHex: 0x818cf8,
  },
  {
    id: 'pvp_blk_flank_s',
    shape: 'TRIANGLE',
    x: PVP_ARENA_WIDTH / 2,
    y: PVP_ARENA_HEIGHT - 230,
    radius: 40,
    fillHex: 0x312e81,
    strokeHex: 0x818cf8,
  },
];

export const PVP_CLIENT_MESSAGES = {
  INPUT: 'pvp_input',
  DASH: 'pvp_dash',
} as const;

export const PVP_SERVER_MESSAGES = {
  COMBAT_EVENT: 'pvp_combat_event',
  MATCH_RESULT: 'pvp_match_result',
} as const;

export interface PvpClientInputMessage {
  readonly seq: number;
  readonly moveX: number;
  readonly moveY: number;
  readonly aimAngle: number;
  readonly firing: boolean;
}

export interface PvpCombatEventPayload {
  readonly kind: 'SHOT' | 'HIT' | 'KILL' | 'RESPAWN' | 'DASH' | 'BLOCK_HIT';
  readonly x: number;
  readonly y: number;
  readonly actorSessionId: string;
  readonly targetSessionId?: string;
  readonly damage?: number;
}

export interface PvpPlayerMatchResult {
  readonly sessionId: string;
  readonly accountId: string;
  readonly isAuthenticated: boolean;
  readonly name: string;
  readonly slotIndex: number;
  readonly kills: number;
  readonly deaths: number;
  readonly outcome: PvpPlayerOutcome;
  readonly estelasEarned: number;
  readonly victoryPointsEarned: number;
  readonly persistedToAccount: boolean;
  readonly totalEstelas: number | null;
  readonly totalVictoryPoints: number | null;
}

export interface PvpMatchResultPayload {
  readonly matchId: string;
  readonly outcomeType: 'WIN' | 'DRAW';
  readonly winnerSessionId: string;
  readonly reason: 'TIME_EXPIRED' | 'OPPONENT_LEFT';
  readonly durationMs: number;
  readonly finishedAtMs: number;
  readonly players: readonly PvpPlayerMatchResult[];
}

export interface PvpParticipantScore {
  readonly sessionId: string;
  readonly kills: number;
  readonly forfeited?: boolean;
}

/**
 * Resuelve de forma pura y determinista el resultado y las recompensas exactas
 * de ambos jugadores en una partida PvP 1 vs 1.
 */
export function resolvePvpRewardsForPair(
  playerA: PvpParticipantScore,
  playerB: PvpParticipantScore
): {
  readonly outcomeType: 'WIN' | 'DRAW';
  readonly winnerSessionId: string;
  readonly bySessionId: Readonly<Record<string, PvpRewardGrant>>;
} {
  // Si uno abandonó en pleno combate, el otro gana por abandono
  if (playerA.forfeited && !playerB.forfeited) {
    return {
      outcomeType: 'WIN',
      winnerSessionId: playerB.sessionId,
      bySessionId: {
        [playerA.sessionId]: PVP_REWARDS.LOSS,
        [playerB.sessionId]: PVP_REWARDS.WIN,
      },
    };
  }
  if (playerB.forfeited && !playerA.forfeited) {
    return {
      outcomeType: 'WIN',
      winnerSessionId: playerA.sessionId,
      bySessionId: {
        [playerA.sessionId]: PVP_REWARDS.WIN,
        [playerB.sessionId]: PVP_REWARDS.LOSS,
      },
    };
  }

  if (playerA.kills > playerB.kills) {
    return {
      outcomeType: 'WIN',
      winnerSessionId: playerA.sessionId,
      bySessionId: {
        [playerA.sessionId]: PVP_REWARDS.WIN,
        [playerB.sessionId]: PVP_REWARDS.LOSS,
      },
    };
  }

  if (playerB.kills > playerA.kills) {
    return {
      outcomeType: 'WIN',
      winnerSessionId: playerB.sessionId,
      bySessionId: {
        [playerA.sessionId]: PVP_REWARDS.LOSS,
        [playerB.sessionId]: PVP_REWARDS.WIN,
      },
    };
  }

  return {
    outcomeType: 'DRAW',
    winnerSessionId: '',
    bySessionId: {
      [playerA.sessionId]: PVP_REWARDS.DRAW,
      [playerB.sessionId]: PVP_REWARDS.DRAW,
    },
  };
}

/**
 * Formatea milisegundos restantes al formato exacto MM:SS (ej. 02:30).
 */
export function formatPvpCountdownMs(remainingMs: number): string {
  const clampedSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(clampedSec / 60);
  const seconds = clampedSec % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
