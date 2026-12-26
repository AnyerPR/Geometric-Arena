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
    weaponLevel: t.uint8().default(1),
    unlockedHeavyAttack: t.boolean().default(false),
    unlockedSpecialSkill: t.boolean().default(false),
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
    dodgeCooldownRemainingMs: t.uint16().default(0),
    dodgeInvulnRemainingMs: t.uint16().default(0),
    alive: t.boolean().default(true),
    knockedOut: t.boolean().default(false),
    celebrating: t.boolean().default(false),
    respawnRemainingMs: t.uint16().default(0),
    spawnProtectionRemainingMs: t.uint16().default(0),
    attackPhase: t.string().default('IDLE'),
    attackKind: t.string().default('NORMAL'),
    attackPhaseRemainingMs: t.uint16().default(0),
    attackCooldownRemainingMs: t.uint16().default(0),
    specialCooldownRemainingMs: t.uint16().default(0),
    specialCooldownMaxMs: t.uint16().default(7000),
    attackAngle: t.number().default(0),
    currentAttackId: t.uint32().default(0),
    hitFlashRemainingMs: t.uint16().default(0),
    bowCharging: t.boolean().default(false),
    bowChargeMs: t.uint16().default(0),
    bowChargeTier: t.string().default('QUICK'),
    comboStep: t.uint8().default(0),
    kills: t.uint16().default(0),
    deaths: t.uint16().default(0),
    hitsLanded: t.uint16().default(0),
    blocksLanded: t.uint16().default(0),
    combosCompleted: t.uint16().default(0),
    damageDealt: t.uint32().default(0),
    lastProcessedInputSeq: t.uint32().default(0),
  },
  'MedievalGladiatorSchema'
);

export type MedievalGladiatorSchema = SchemaType<typeof MedievalGladiatorSchema>;

export const MedievalProjectileSchema = schema(
  {
    id: t.uint32().default(0),
    ownerSessionId: t.string().default(''),
    weaponId: t.string().default('HUNTER_BOW'),
    attackKind: t.string().default('NORMAL'),
    chargeTier: t.string().default('QUICK'),
    isPiercing: t.boolean().default(false),
    x: t.number().default(0),
    y: t.number().default(0),
    vx: t.number().default(0),
    vy: t.number().default(0),
    angle: t.number().default(0),
  },
  'MedievalProjectileSchema'
);

export type MedievalProjectileSchema = SchemaType<typeof MedievalProjectileSchema>;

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
    prepRemainingMs: t.uint16().default(0),
    countdownRemainingMs: t.uint16().default(MEDIEVAL_PREMATCH_COUNTDOWN_MS),
    roundNumber: t.uint8().default(1),
    roundCelebrationRemainingMs: t.uint16().default(0),
    roundWinnerSessionId: t.string().default(''),
    roundWinnerName: t.string().default(''),
    outcomeType: t.string().default('NONE'),
    winnerSessionId: t.string().default(''),
    rewardsSettled: t.boolean().default(false),
    gladiators: t.map(MedievalGladiatorSchema),
    projectiles: t.map(MedievalProjectileSchema),
  },
  'MedievalRoomState'
);

export type MedievalRoomState = SchemaType<typeof MedievalRoomState>;
