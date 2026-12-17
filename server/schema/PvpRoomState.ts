import { schema, t, type SchemaType } from '@colyseus/schema';
import {
  PVP_ARENA_HEIGHT,
  PVP_ARENA_WIDTH,
  PVP_MATCH_DURATION_MS,
  PVP_MAX_PLAYERS,
  PVP_PLAYER_MAX_HP,
  PVP_PREMATCH_COUNTDOWN_MS,
} from '../../shared/config/PvpConfig';

export const PvpPlayerSchema = schema(
  {
    sessionId: t.string().default(''),
    accountId: t.string().default(''),
    isAuthenticated: t.boolean().default(false),
    name: t.string().default('Piloto'),
    slotIndex: t.uint8().default(0),
    connected: t.boolean().default(true),
    x: t.number().default(0),
    y: t.number().default(0),
    vx: t.number().default(0),
    vy: t.number().default(0),
    hullRotation: t.number().default(0),
    aimAngle: t.number().default(0),
    hp: t.uint16().default(PVP_PLAYER_MAX_HP),
    maxHp: t.uint16().default(PVP_PLAYER_MAX_HP),
    alive: t.boolean().default(true),
    respawnRemainingMs: t.uint16().default(0),
    spawnShieldRemainingMs: t.uint16().default(0),
    dashCooldownRemainingMs: t.uint16().default(0),
    kills: t.uint16().default(0),
    deaths: t.uint16().default(0),
    lastProcessedInputSeq: t.uint32().default(0),
  },
  'PvpPlayerSchema'
);

export type PvpPlayerSchema = SchemaType<typeof PvpPlayerSchema>;

export const PvpProjectileSchema = schema(
  {
    id: t.string().default(''),
    ownerSessionId: t.string().default(''),
    x: t.number().default(0),
    y: t.number().default(0),
    vx: t.number().default(0),
    vy: t.number().default(0),
    radius: t.number().default(7),
    slotIndex: t.uint8().default(0),
  },
  'PvpProjectileSchema'
);

export type PvpProjectileSchema = SchemaType<typeof PvpProjectileSchema>;

export const PvpBlockSchema = schema(
  {
    id: t.string().default(''),
    shape: t.string().default('SQUARE'),
    x: t.number().default(0),
    y: t.number().default(0),
    radius: t.number().default(48),
    fillHex: t.uint32().default(0x1e3a5f),
    strokeHex: t.uint32().default(0x38bdf8),
  },
  'PvpBlockSchema'
);

export type PvpBlockSchema = SchemaType<typeof PvpBlockSchema>;

export const PvpRoomState = schema(
  {
    matchId: t.string().default(''),
    phase: t.string().default('MATCHMAKING'),
    maxPlayers: t.uint8().default(PVP_MAX_PLAYERS),
    worldWidth: t.uint16().default(PVP_ARENA_WIDTH),
    worldHeight: t.uint16().default(PVP_ARENA_HEIGHT),
    matchDurationMs: t.uint32().default(PVP_MATCH_DURATION_MS),
    remainingTimeMs: t.uint32().default(PVP_MATCH_DURATION_MS),
    countdownRemainingMs: t.uint16().default(PVP_PREMATCH_COUNTDOWN_MS),
    outcomeType: t.string().default('NONE'),
    winnerSessionId: t.string().default(''),
    rewardsSettled: t.boolean().default(false),
    players: t.map(PvpPlayerSchema),
    projectiles: t.map(PvpProjectileSchema),
    blocks: t.map(PvpBlockSchema),
  },
  'PvpRoomState'
);

export type PvpRoomState = SchemaType<typeof PvpRoomState>;
