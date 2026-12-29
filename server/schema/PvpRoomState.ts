import { schema, t, type SchemaType } from '@colyseus/schema';
import {
  PVP_ARENA_HEIGHT,
  PVP_ARENA_WIDTH,
  PVP_ECONOMY_CONFIG,
  PVP_MATCH_DURATION_MS,
  PVP_MAX_PLAYERS,
  PVP_PLAYER_BASE_SHIELD,
  PVP_PLAYER_MAX_HP,
  PVP_PREMATCH_COUNTDOWN_MS,
  PVP_TARGET_KILLS,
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
    shield: t.uint16().default(PVP_PLAYER_BASE_SHIELD),
    maxShield: t.uint16().default(PVP_PLAYER_BASE_SHIELD),
    alive: t.boolean().default(true),
    inSafeZone: t.boolean().default(false),
    respawnRemainingMs: t.uint16().default(0),
    spawnShieldRemainingMs: t.uint16().default(0),
    dashCooldownRemainingMs: t.uint16().default(0),
    dashBurstRemainingMs: t.uint16().default(0),
    laserCooldownRemainingMs: t.uint16().default(0),
    laserActiveRemainingMs: t.uint16().default(0),
    parryWindowRemainingMs: t.uint16().default(0),
    laserAimAngle: t.number().default(0),
    abilityKind: t.string().default('KINETIC_IMPULSE'),
    abilityActiveRemainingMs: t.uint16().default(0),
    abilityCooldownRemainingMs: t.uint16().default(0),
    abilityShieldHp: t.uint16().default(0),
    abilityShieldMaxHp: t.uint16().default(0),
    kills: t.uint16().default(0),
    deaths: t.uint16().default(0),
    parriesCount: t.uint16().default(0),
    lastProcessedInputSeq: t.uint32().default(0),
    credits: t.uint32().default(PVP_ECONOMY_CONFIG.startingCredits),
    activeTankId: t.string().default('STANDARD'),
    pendingTankId: t.string().default('STANDARD'),
    ownedTanksCsv: t.string().default('STANDARD'),
    selectedAmmo: t.string().default('NORMAL'),
    ammoRicochet: t.uint16().default(0),
    ammoArea: t.uint16().default(0),
    ammoSticky: t.uint16().default(0),
    upgHull: t.uint8().default(0),
    upgMobility: t.uint8().default(0),
    upgDamage: t.uint8().default(0),
    upgFireRate: t.uint8().default(0),
    upgShield: t.uint8().default(0),
    upgParry: t.uint8().default(0),
    upgLaser: t.uint8().default(0),
    upgCooldown: t.uint8().default(0),
    upgShieldEff: t.uint8().default(0),
    skinId: t.string().default('SKIN_DEFAULT'),
    trailId: t.string().default('TRAIL_DEFAULT'),
    pauseReady: t.boolean().default(false),
  },
  'PvpPlayerSchema'
);

export type PvpPlayerSchema = SchemaType<typeof PvpPlayerSchema>;

export const PvpProjectileSchema = schema(
  {
    id: t.string().default(''),
    ownerSessionId: t.string().default(''),
    ammoType: t.string().default('NORMAL'),
    x: t.number().default(0),
    y: t.number().default(0),
    vx: t.number().default(0),
    vy: t.number().default(0),
    radius: t.number().default(7),
    slotIndex: t.uint8().default(0),
    deflected: t.boolean().default(false),
    isDevastator: t.boolean().default(false),
    stuck: t.boolean().default(false),
    stuckToSessionId: t.string().default(''),
    stickyTimerMs: t.uint16().default(0),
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

export const PvpMeteoriteSchema = schema(
  {
    id: t.string().default(''),
    variantKey: t.string().default('meteorBrown_med1'),
    tier: t.string().default('MED'),
    color: t.string().default('BROWN'),
    x: t.number().default(0),
    y: t.number().default(0),
    rotation: t.number().default(0),
    radius: t.number().default(23),
    hp: t.uint16().default(44),
    maxHp: t.uint16().default(44),
  },
  'PvpMeteoriteSchema'
);

export type PvpMeteoriteSchema = SchemaType<typeof PvpMeteoriteSchema>;

export const PvpRoomState = schema(
  {
    matchId: t.string().default(''),
    phase: t.string().default('MATCHMAKING'),
    maxPlayers: t.uint8().default(PVP_MAX_PLAYERS),
    targetKills: t.uint8().default(PVP_TARGET_KILLS),
    roundNumber: t.uint16().default(1),
    worldWidth: t.uint16().default(PVP_ARENA_WIDTH),
    worldHeight: t.uint16().default(PVP_ARENA_HEIGHT),
    matchDurationMs: t.uint32().default(PVP_MATCH_DURATION_MS),
    remainingTimeMs: t.uint32().default(PVP_MATCH_DURATION_MS),
    prepRemainingMs: t.uint16().default(0),
    countdownRemainingMs: t.uint16().default(PVP_PREMATCH_COUNTDOWN_MS),
    pauseRemainingMs: t.uint16().default(0),
    lastEliminatedSessionId: t.string().default(''),
    lastKillerSessionId: t.string().default(''),
    outcomeType: t.string().default('NONE'),
    winnerSessionId: t.string().default(''),
    rewardsSettled: t.boolean().default(false),
    players: t.map(PvpPlayerSchema),
    projectiles: t.map(PvpProjectileSchema),
    blocks: t.map(PvpBlockSchema),
    meteorites: t.map(PvpMeteoriteSchema),
  },
  'PvpRoomState'
);

export type PvpRoomState = SchemaType<typeof PvpRoomState>;
