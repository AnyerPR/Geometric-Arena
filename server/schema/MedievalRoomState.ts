import { schema, t, type SchemaType } from '@colyseus/schema';
import {
  DEFAULT_MEDIEVAL_WEAPON_ID,
  MEDIEVAL_ARENA_HEIGHT,
  MEDIEVAL_ARENA_WIDTH,
  MEDIEVAL_BASE_HP,
  MEDIEVAL_GUARD_MAX_STAMINA,
  MEDIEVAL_MATCH_DURATION_MS,
  MEDIEVAL_MAX_PLAYERS,
  MEDIEVAL_PREMATCH_COUNTDOWN_MS,
  MEDIEVAL_TARGET_KILLS,
} from '../../shared/config/MedievalArenaConfig';

export const MedievalGladiatorSchema = schema(
  {
    sessionId: t.string().default(''),
    accountId: t.string().default(''),
    isAuthenticated: t.boolean().default(false),
    slotIndex: t.uint8().default(0),
    connected: t.boolean().default(true),
    name: t.string().default('Gladiador'),
    colorId: t.string().default('RED'),
    level: t.uint8().default(1),
    weaponId: t.string().default(DEFAULT_MEDIEVAL_WEAPON_ID),
    x: t.number().default(0),
    y: t.number().default(0),
    vx: t.number().default(0),
    vy: t.number().default(0),
    aimAngle: t.number().default(0),
    hp: t.uint16().default(MEDIEVAL_BASE_HP),
    maxHp: t.uint16().default(MEDIEVAL_BASE_HP),
    guardStamina: t.uint16().default(MEDIEVAL_GUARD_MAX_STAMINA),
    maxGuardStamina: t.uint16().default(MEDIEVAL_GUARD_MAX_STAMINA),
    blocking: t.boolean().default(false),
    guardBrokenRemainingMs: t.uint16().default(0),
    staggerRemainingMs: t.uint16().default(0),
    alive: t.boolean().default(true),
    respawnRemainingMs: t.uint16().default(0),
    spawnProtectionRemainingMs: t.uint16().default(0),
    attackPhase: t.string().default('IDLE'),
    attackPhaseRemainingMs: t.uint16().default(0),
    attackCooldownRemainingMs: t.uint16().default(0),
    attackAngle: t.number().default(0),
    currentAttackId: t.uint32().default(0),
    hitFlashRemainingMs: t.uint16().default(0),
    kills: t.uint16().default(0),
    deaths: t.uint16().default(0),
    lastProcessedInputSeq: t.uint32().default(0),
  },
  'MedievalGladiatorSchema'
);

export type MedievalGladiatorSchema = SchemaType<typeof MedievalGladiatorSchema>;

export const MedievalRoomState = schema(
  {
    matchId: t.string().default(''),
    phase: t.string().default('MATCHMAKING'),
    maxPlayers: t.uint8().default(MEDIEVAL_MAX_PLAYERS),
    targetKills: t.uint8().default(MEDIEVAL_TARGET_KILLS),
    worldWidth: t.uint16().default(MEDIEVAL_ARENA_WIDTH),
    worldHeight: t.uint16().default(MEDIEVAL_ARENA_HEIGHT),
    matchDurationMs: t.uint32().default(MEDIEVAL_MATCH_DURATION_MS),
    remainingTimeMs: t.uint32().default(MEDIEVAL_MATCH_DURATION_MS),
    countdownRemainingMs: t.uint16().default(MEDIEVAL_PREMATCH_COUNTDOWN_MS),
    outcomeType: t.string().default('NONE'),
    winnerSessionId: t.string().default(''),
    rewardsSettled: t.boolean().default(false),
    gladiators: t.map(MedievalGladiatorSchema),
  },
  'MedievalRoomState'
);

export type MedievalRoomState = SchemaType<typeof MedievalRoomState>;
