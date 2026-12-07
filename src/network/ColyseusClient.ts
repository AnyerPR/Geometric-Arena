import { Client, CloseCode, type Room } from '@colyseus/sdk';
import { INITIAL_EVOLUTION_ID } from '../../shared/config/EvolutionConfig';
import { calculateRequiredXpForLevel } from '../../shared/config/ExperienceConfig';
import { PLAYER_BASE_CONFIG } from '../../shared/config/PlayerConfig';
import { BASE_WEAPON_HEAT_CONFIG } from '../../shared/config/WeaponHeatConfig';
import {
  ARENA_ROOM_NAME,
  buildColyseusEndpointsFromUrl,
  DEFAULT_PRODUCTION_COLYSEUS_URL,
  isValidRoomCode,
  MAX_ROOM_PLAYERS,
  normalizeRoomCode,
  PHASE1_MESSAGE_TYPES,
  sanitizePlayerName,
  type EvolutionResultPayload,
  type OnlineActionFeedbackPayload,
  type OnlineCombatEventPayload,
  type OnlineRoomPhase,
  type Phase1PlayerInputPayload,
  type RoomErrorPayload,
  type RoomResolveResponse,
} from '../../shared/protocol/GameProtocol';
import {
  type AuxiliarySkillSlotKey,
  type AuxiliarySlotStatus,
  type EnemyAIState,
  type EnemyArchetypeId,
  type ParryStatus,
  type PolygonType,
  type ProjectileShapeType,
  type SelectableEvolutionBranch,
  type SpecialAbilityStatus,
  type WeaponHeatStatus,
} from '../../shared/types/SimulationTypes';

export type OnlineConnectionState =
  | 'IDLE'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'ERROR';

export interface OnlinePlayerSnapshot {
  readonly sessionId: string;
  readonly playerId: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly hullRotation: number;
  readonly aimAngle: number;
  readonly colorHex: string;
  readonly colorIndex: number;
  readonly isHost: boolean;
  readonly connected: boolean;
  readonly lastProcessedSeq: number;
  readonly joinedAtOrder: number;
  readonly combatBlocked: boolean;

  // Salud y reaparición cooperativa
  readonly currentHp: number;
  readonly maxHp: number;
  readonly isDefeated: boolean;
  readonly respawnRemainingMs: number;
  readonly lastDamageTaken: number;
  readonly lastDamageSourceName: string | null;
  readonly damageSeq: number;

  // Nivel y experiencia
  readonly level: number;
  readonly currentLevelXp: number;
  readonly xpRequiredForNextLevel: number;
  readonly totalXpAccumulated: number;
  readonly polygonsDestroyed: number;
  readonly enemiesDefeated: number;

  // Árbol de evoluciones (13 tanques)
  readonly selectedBranch: SelectableEvolutionBranch | null;
  readonly currentEvolutionId: string;
  readonly unlockedEvolutionIds: readonly string[];
  readonly hasAvailableEvolution: boolean;

  // Calor del arma y sobrecalentamiento
  readonly weaponHeatTemp: number;
  readonly weaponHeatMax: number;
  readonly weaponHeatStatus: WeaponHeatStatus;
  readonly weaponHeatOverheated: boolean;
  readonly weaponHeatOverheatCount: number;
  readonly shotsFiredCount: number;

  // Parry [E]
  readonly parryStatus: ParryStatus;
  readonly parryWindowRemainingMs: number;
  readonly parryCooldownRemainingMs: number;
  readonly parryPerfectCount: number;

  // Habilidad especial [ESPACIO]
  readonly abilityStatus: SpecialAbilityStatus;
  readonly abilityActiveRemainingMs: number;
  readonly abilityCooldownRemainingMs: number;
  readonly abilityShieldCurrent: number;
  readonly abilityShieldMax: number;
  readonly abilityActivationsCount: number;
  readonly effectiveSpeedMultiplier: number;
  readonly effectiveFireRateMultiplier: number;

  // Recursos, estaciones y habilidades auxiliares [1]/[2]
  readonly modules: number;
  readonly parts: number;
  readonly totalModulesEarned: number;
  readonly totalPartsEarned: number;
  readonly totalModulesSpent: number;
  readonly totalPartsSpent: number;
  readonly repairsPerformedCount: number;
  readonly totalHpRepaired: number;
  readonly purchasedSkillIds: readonly string[];
  readonly collectedBossSkillIds: readonly string[];
  readonly isSlot2Unlocked: boolean;
  readonly slot1SkillId: string | null;
  readonly slot1Status: AuxiliarySlotStatus;
  readonly slot1ActiveRemainingMs: number;
  readonly slot1CooldownRemainingMs: number;
  readonly slot2SkillId: string | null;
  readonly slot2Status: AuxiliarySlotStatus;
  readonly slot2ActiveRemainingMs: number;
  readonly slot2CooldownRemainingMs: number;
  readonly activeAuxSpeedMultiplier: number;
  readonly activeTemporalDamageReductionPct: number;
}

export interface OnlinePolygonSnapshot {
  readonly id: string;
  readonly polygonType: PolygonType;
  readonly x: number;
  readonly y: number;
  readonly rotation: number;
  readonly hp: number;
  readonly maxHp: number;
}

export interface OnlineEnemySnapshot {
  readonly id: string;
  readonly archetypeId: EnemyArchetypeId;
  readonly x: number;
  readonly y: number;
  readonly hullRotation: number;
  readonly aimAngle: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly aiState: EnemyAIState;
  readonly telegraphActive: boolean;
  readonly telegraphProgress: number;
  readonly telegraphRangePx: number;
}

export interface OnlineProjectileSnapshot {
  readonly id: string;
  readonly ownerSessionId: string;
  readonly faction: 'PLAYER' | 'ENEMY';
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly radius: number;
  readonly colorHex: string;
  readonly shape: ProjectileShapeType;
  readonly trailLength: number;
  readonly isDevastator: boolean;
}

export interface OnlineSessionSnapshot {
  readonly connectionState: OnlineConnectionState;
  readonly roomCode: string;
  readonly roomId: string;
  readonly phase: OnlineRoomPhase;
  readonly localSessionId: string;
  readonly hostSessionId: string;
  readonly isLocalHost: boolean;
  readonly maxPlayers: number;
  readonly players: readonly OnlinePlayerSnapshot[];
  readonly polygons: readonly OnlinePolygonSnapshot[];
  readonly enemies: readonly OnlineEnemySnapshot[];
  readonly projectiles: readonly OnlineProjectileSnapshot[];
  readonly errorMessage: string | null;
  readonly noticeMessage: string | null;
  readonly serverEndpointLabel: string;
}

interface RawColyseusPlayerEconomyState {
  modules?: number;
  parts?: number;
  totalModulesEarned?: number;
  totalPartsEarned?: number;
  totalModulesSpent?: number;
  totalPartsSpent?: number;
  repairsPerformedCount?: number;
  totalHpRepaired?: number;
  purchasedSkillIdsCsv?: string;
  collectedBossSkillIdsCsv?: string;
  isSlot2Unlocked?: boolean;
  slot1SkillId?: string;
  slot1Status?: string;
  slot1ActiveRemainingMs?: number;
  slot1CooldownRemainingMs?: number;
  slot2SkillId?: string;
  slot2Status?: string;
  slot2ActiveRemainingMs?: number;
  slot2CooldownRemainingMs?: number;
  activeAuxSpeedMultiplier?: number;
  activeTemporalDamageReductionPct?: number;
}

interface RawColyseusPlayerState {
  sessionId?: string;
  playerId?: string;
  name?: string;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  hullRotation?: number;
  aimAngle?: number;
  colorHex?: string;
  colorIndex?: number;
  isHost?: boolean;
  connected?: boolean;
  lastProcessedSeq?: number;
  joinedAtOrder?: number;
  combatBlocked?: boolean;

  currentHp?: number;
  maxHp?: number;
  isDefeated?: boolean;
  respawnRemainingMs?: number;
  lastDamageTaken?: number;
  lastDamageSourceName?: string;
  damageSeq?: number;

  level?: number;
  currentLevelXp?: number;
  xpRequiredForNextLevel?: number;
  totalXpAccumulated?: number;
  polygonsDestroyed?: number;
  enemiesDefeated?: number;

  selectedBranch?: string;
  currentEvolutionId?: string;
  unlockedEvolutionIdsCsv?: string;
  hasAvailableEvolution?: boolean;

  weaponHeatTemp?: number;
  weaponHeatMax?: number;
  weaponHeatStatus?: string;
  weaponHeatOverheated?: boolean;
  weaponHeatOverheatCount?: number;
  shotsFiredCount?: number;

  parryStatus?: string;
  parryWindowRemainingMs?: number;
  parryCooldownRemainingMs?: number;
  parryPerfectCount?: number;

  abilityStatus?: string;
  abilityActiveRemainingMs?: number;
  abilityCooldownRemainingMs?: number;
  abilityShieldCurrent?: number;
  abilityShieldMax?: number;
  abilityActivationsCount?: number;
  effectiveSpeedMultiplier?: number;
  effectiveFireRateMultiplier?: number;

  economy?: RawColyseusPlayerEconomyState;
}

interface RawColyseusPolygonState {
  id?: string;
  polygonType?: string;
  x?: number;
  y?: number;
  rotation?: number;
  hp?: number;
  maxHp?: number;
}

interface RawColyseusEnemyState {
  id?: string;
  archetypeId?: string;
  x?: number;
  y?: number;
  hullRotation?: number;
  aimAngle?: number;
  hp?: number;
  maxHp?: number;
  aiState?: string;
  telegraphActive?: boolean;
  telegraphProgress?: number;
  telegraphRangePx?: number;
}

interface RawColyseusProjectileState {
  id?: string;
  ownerSessionId?: string;
  faction?: string;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  radius?: number;
  colorHex?: string;
  shape?: string;
  trailLength?: number;
  isDevastator?: boolean;
}

interface RawColyseusArenaState {
  roomCode?: string;
  phase?: string;
  hostSessionId?: string;
  maxPlayers?: number;
  players?: {
    forEach: (cb: (value: RawColyseusPlayerState, key: string) => void) => void;
    size?: number;
  };
  polygons?: {
    forEach: (cb: (value: RawColyseusPolygonState, key: string) => void) => void;
    size?: number;
  };
  enemies?: {
    forEach: (cb: (value: RawColyseusEnemyState, key: string) => void) => void;
    size?: number;
  };
  projectiles?: {
    forEach: (
      cb: (value: RawColyseusProjectileState, key: string) => void
    ) => void;
    size?: number;
  };
}

export interface ResolvedColyseusEndpoints {
  readonly httpBaseUrl: string;
  readonly wsEndpoint: string;
  readonly label: string;
}

const INITIAL_LEVEL_XP_REQ = calculateRequiredXpForLevel(1);

function parseCsvIds(raw: string | undefined, fallback: readonly string[] = []): string[] {
  if (!raw || raw.trim().length === 0) {
    return [...fallback];
  }
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function parseBranch(raw: string | undefined): SelectableEvolutionBranch | null {
  if (raw === 'ASSAULT' || raw === 'ARTILLERY' || raw === 'DEFENSE') {
    return raw;
  }
  return null;
}

function parseHeatStatus(raw: string | undefined): WeaponHeatStatus {
  if (raw === 'COLD' || raw === 'WARM' || raw === 'CRITICAL' || raw === 'OVERHEATED') {
    return raw;
  }
  return 'COLD';
}

function parseParryStatus(raw: string | undefined): ParryStatus {
  if (
    raw === 'READY' ||
    raw === 'WINDOW_ACTIVE' ||
    raw === 'PERFECT_TRIGGERED' ||
    raw === 'COOLDOWN'
  ) {
    return raw;
  }
  return 'READY';
}

function parseAbilityStatus(raw: string | undefined): SpecialAbilityStatus {
  if (
    raw === 'LOCKED' ||
    raw === 'READY' ||
    raw === 'ACTIVE' ||
    raw === 'COOLDOWN'
  ) {
    return raw;
  }
  return 'LOCKED';
}

function parseAuxSlotStatus(
  raw: string | undefined,
  fallback: AuxiliarySlotStatus
): AuxiliarySlotStatus {
  if (
    raw === 'LOCKED' ||
    raw === 'EMPTY' ||
    raw === 'READY' ||
    raw === 'ACTIVE' ||
    raw === 'COOLDOWN'
  ) {
    return raw;
  }
  return fallback;
}

export {
  buildColyseusEndpointsFromUrl,
  DEFAULT_PRODUCTION_COLYSEUS_URL,
};

/**
 * Resuelve la URL HTTP y WebSocket del servidor Colyseus a partir de VITE_COLYSEUS_URL.
 * Si el juego se ejecuta en un alojamiento estático como GitHub Pages (*.github.io)
 * sin VITE_COLYSEUS_URL inyectado, utiliza automáticamente el servidor de producción en Render.
 */
export function resolveColyseusEndpoints(): ResolvedColyseusEndpoints {
  const configuredRaw =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.VITE_COLYSEUS_URL === 'string'
      ? import.meta.env.VITE_COLYSEUS_URL.trim()
      : '';

  if (configuredRaw.length > 0) {
    return buildColyseusEndpointsFromUrl(configuredRaw);
  }

  if (typeof window !== 'undefined' && window.location) {
    const hostname = window.location.hostname || '';
    if (
      hostname === 'anyerpr.github.io' ||
      hostname.endsWith('.github.io')
    ) {
      return buildColyseusEndpointsFromUrl(DEFAULT_PRODUCTION_COLYSEUS_URL);
    }
    if (window.location.origin) {
      return buildColyseusEndpointsFromUrl(window.location.origin);
    }
  }

  return buildColyseusEndpointsFromUrl('http://localhost:3000');
}

function createInitialSnapshot(): OnlineSessionSnapshot {
  const endpoints = resolveColyseusEndpoints();
  return {
    connectionState: 'IDLE',
    roomCode: '',
    roomId: '',
    phase: 'WAITING',
    localSessionId: '',
    hostSessionId: '',
    isLocalHost: false,
    maxPlayers: MAX_ROOM_PLAYERS,
    players: [],
    polygons: [],
    enemies: [],
    projectiles: [],
    errorMessage: null,
    noticeMessage: null,
    serverEndpointLabel: endpoints.label,
  };
}

function extractPlayersList(
  rawState: RawColyseusArenaState | undefined
): OnlinePlayerSnapshot[] {
  const list: OnlinePlayerSnapshot[] = [];
  if (!rawState?.players || typeof rawState.players.forEach !== 'function') {
    return list;
  }

  rawState.players.forEach((player, key) => {
    const maxHp =
      typeof player.maxHp === 'number' && player.maxHp > 0
        ? player.maxHp
        : PLAYER_BASE_CONFIG.maxHealth;
    const currentHp =
      typeof player.currentHp === 'number' ? player.currentHp : maxHp;
    const level =
      typeof player.level === 'number' && player.level >= 1 ? player.level : 1;
    const xpReq =
      typeof player.xpRequiredForNextLevel === 'number' &&
      player.xpRequiredForNextLevel > 0
        ? player.xpRequiredForNextLevel
        : INITIAL_LEVEL_XP_REQ;

    list.push({
      sessionId: player.sessionId || key,
      playerId: player.playerId || key.slice(0, 6),
      name: player.name || 'Piloto',
      x: typeof player.x === 'number' ? player.x : 2100,
      y: typeof player.y === 'number' ? player.y : 2100,
      vx: typeof player.vx === 'number' ? player.vx : 0,
      vy: typeof player.vy === 'number' ? player.vy : 0,
      hullRotation:
        typeof player.hullRotation === 'number' ? player.hullRotation : 0,
      aimAngle: typeof player.aimAngle === 'number' ? player.aimAngle : 0,
      colorHex: player.colorHex || '#38bdf8',
      colorIndex: typeof player.colorIndex === 'number' ? player.colorIndex : 0,
      isHost: Boolean(player.isHost),
      connected: player.connected !== false,
      lastProcessedSeq:
        typeof player.lastProcessedSeq === 'number'
          ? player.lastProcessedSeq
          : 0,
      joinedAtOrder:
        typeof player.joinedAtOrder === 'number' ? player.joinedAtOrder : 0,
      combatBlocked: Boolean(player.combatBlocked),

      currentHp,
      maxHp,
      isDefeated: Boolean(player.isDefeated),
      respawnRemainingMs:
        typeof player.respawnRemainingMs === 'number'
          ? player.respawnRemainingMs
          : 0,
      lastDamageTaken:
        typeof player.lastDamageTaken === 'number' ? player.lastDamageTaken : 0,
      lastDamageSourceName:
        typeof player.lastDamageSourceName === 'string' &&
        player.lastDamageSourceName.length > 0
          ? player.lastDamageSourceName
          : null,
      damageSeq: typeof player.damageSeq === 'number' ? player.damageSeq : 0,

      level,
      currentLevelXp:
        typeof player.currentLevelXp === 'number' ? player.currentLevelXp : 0,
      xpRequiredForNextLevel: xpReq,
      totalXpAccumulated:
        typeof player.totalXpAccumulated === 'number'
          ? player.totalXpAccumulated
          : 0,
      polygonsDestroyed:
        typeof player.polygonsDestroyed === 'number'
          ? player.polygonsDestroyed
          : 0,
      enemiesDefeated:
        typeof player.enemiesDefeated === 'number' ? player.enemiesDefeated : 0,

      selectedBranch: parseBranch(player.selectedBranch),
      currentEvolutionId: player.currentEvolutionId || INITIAL_EVOLUTION_ID,
      unlockedEvolutionIds: parseCsvIds(player.unlockedEvolutionIdsCsv, [
        INITIAL_EVOLUTION_ID,
      ]),
      hasAvailableEvolution: Boolean(player.hasAvailableEvolution),

      weaponHeatTemp:
        typeof player.weaponHeatTemp === 'number' ? player.weaponHeatTemp : 0,
      weaponHeatMax:
        typeof player.weaponHeatMax === 'number' && player.weaponHeatMax > 0
          ? player.weaponHeatMax
          : BASE_WEAPON_HEAT_CONFIG.maxTemperature,
      weaponHeatStatus: parseHeatStatus(player.weaponHeatStatus),
      weaponHeatOverheated: Boolean(player.weaponHeatOverheated),
      weaponHeatOverheatCount:
        typeof player.weaponHeatOverheatCount === 'number'
          ? player.weaponHeatOverheatCount
          : 0,
      shotsFiredCount:
        typeof player.shotsFiredCount === 'number' ? player.shotsFiredCount : 0,

      parryStatus: parseParryStatus(player.parryStatus),
      parryWindowRemainingMs:
        typeof player.parryWindowRemainingMs === 'number'
          ? player.parryWindowRemainingMs
          : 0,
      parryCooldownRemainingMs:
        typeof player.parryCooldownRemainingMs === 'number'
          ? player.parryCooldownRemainingMs
          : 0,
      parryPerfectCount:
        typeof player.parryPerfectCount === 'number'
          ? player.parryPerfectCount
          : 0,

      abilityStatus: parseAbilityStatus(player.abilityStatus),
      abilityActiveRemainingMs:
        typeof player.abilityActiveRemainingMs === 'number'
          ? player.abilityActiveRemainingMs
          : 0,
      abilityCooldownRemainingMs:
        typeof player.abilityCooldownRemainingMs === 'number'
          ? player.abilityCooldownRemainingMs
          : 0,
      abilityShieldCurrent:
        typeof player.abilityShieldCurrent === 'number'
          ? player.abilityShieldCurrent
          : 0,
      abilityShieldMax:
        typeof player.abilityShieldMax === 'number'
          ? player.abilityShieldMax
          : 0,
      abilityActivationsCount:
        typeof player.abilityActivationsCount === 'number'
          ? player.abilityActivationsCount
          : 0,
      effectiveSpeedMultiplier:
        typeof player.effectiveSpeedMultiplier === 'number' &&
        player.effectiveSpeedMultiplier > 0
          ? player.effectiveSpeedMultiplier
          : 1,
      effectiveFireRateMultiplier:
        typeof player.effectiveFireRateMultiplier === 'number' &&
        player.effectiveFireRateMultiplier > 0
          ? player.effectiveFireRateMultiplier
          : 1,

      modules:
        typeof player.economy?.modules === 'number'
          ? player.economy.modules
          : 0,
      parts:
        typeof player.economy?.parts === 'number' ? player.economy.parts : 0,
      totalModulesEarned:
        typeof player.economy?.totalModulesEarned === 'number'
          ? player.economy.totalModulesEarned
          : 0,
      totalPartsEarned:
        typeof player.economy?.totalPartsEarned === 'number'
          ? player.economy.totalPartsEarned
          : 0,
      totalModulesSpent:
        typeof player.economy?.totalModulesSpent === 'number'
          ? player.economy.totalModulesSpent
          : 0,
      totalPartsSpent:
        typeof player.economy?.totalPartsSpent === 'number'
          ? player.economy.totalPartsSpent
          : 0,
      repairsPerformedCount:
        typeof player.economy?.repairsPerformedCount === 'number'
          ? player.economy.repairsPerformedCount
          : 0,
      totalHpRepaired:
        typeof player.economy?.totalHpRepaired === 'number'
          ? player.economy.totalHpRepaired
          : 0,
      purchasedSkillIds: parseCsvIds(player.economy?.purchasedSkillIdsCsv),
      collectedBossSkillIds: parseCsvIds(
        player.economy?.collectedBossSkillIdsCsv
      ),
      isSlot2Unlocked: Boolean(player.economy?.isSlot2Unlocked),
      slot1SkillId:
        typeof player.economy?.slot1SkillId === 'string' &&
        player.economy.slot1SkillId.length > 0
          ? player.economy.slot1SkillId
          : null,
      slot1Status: parseAuxSlotStatus(player.economy?.slot1Status, 'EMPTY'),
      slot1ActiveRemainingMs:
        typeof player.economy?.slot1ActiveRemainingMs === 'number'
          ? player.economy.slot1ActiveRemainingMs
          : 0,
      slot1CooldownRemainingMs:
        typeof player.economy?.slot1CooldownRemainingMs === 'number'
          ? player.economy.slot1CooldownRemainingMs
          : 0,
      slot2SkillId:
        typeof player.economy?.slot2SkillId === 'string' &&
        player.economy.slot2SkillId.length > 0
          ? player.economy.slot2SkillId
          : null,
      slot2Status: parseAuxSlotStatus(
        player.economy?.slot2Status,
        player.economy?.isSlot2Unlocked ? 'EMPTY' : 'LOCKED'
      ),
      slot2ActiveRemainingMs:
        typeof player.economy?.slot2ActiveRemainingMs === 'number'
          ? player.economy.slot2ActiveRemainingMs
          : 0,
      slot2CooldownRemainingMs:
        typeof player.economy?.slot2CooldownRemainingMs === 'number'
          ? player.economy.slot2CooldownRemainingMs
          : 0,
      activeAuxSpeedMultiplier:
        typeof player.economy?.activeAuxSpeedMultiplier === 'number' &&
        player.economy.activeAuxSpeedMultiplier > 0
          ? player.economy.activeAuxSpeedMultiplier
          : 1,
      activeTemporalDamageReductionPct:
        typeof player.economy?.activeTemporalDamageReductionPct === 'number'
          ? player.economy.activeTemporalDamageReductionPct
          : 0,
    });
  });

  list.sort((a, b) => a.joinedAtOrder - b.joinedAtOrder);
  return list;
}

const VALID_POLYGON_TYPES: ReadonlySet<string> = new Set([
  'SQUARE',
  'TRIANGLE',
  'PENTAGON',
]);

function extractPolygonsList(
  rawState: RawColyseusArenaState | undefined
): OnlinePolygonSnapshot[] {
  const list: OnlinePolygonSnapshot[] = [];
  if (!rawState?.polygons || typeof rawState.polygons.forEach !== 'function') {
    return list;
  }

  rawState.polygons.forEach((poly, key) => {
    const rawType = poly.polygonType || 'SQUARE';
    const polygonType: PolygonType = VALID_POLYGON_TYPES.has(rawType)
      ? (rawType as PolygonType)
      : 'SQUARE';
    list.push({
      id: poly.id || key,
      polygonType,
      x: typeof poly.x === 'number' ? poly.x : 0,
      y: typeof poly.y === 'number' ? poly.y : 0,
      rotation: typeof poly.rotation === 'number' ? poly.rotation : 0,
      hp: typeof poly.hp === 'number' ? poly.hp : 50,
      maxHp: typeof poly.maxHp === 'number' ? poly.maxHp : 50,
    });
  });

  return list;
}

const VALID_ENEMY_ARCHETYPES: ReadonlySet<string> = new Set([
  'SENTINEL_SCOUT',
  'VANGUARD_STRIKER',
  'INTERCEPTOR_VELOZ',
  'COLOSO_BLINDADO',
  'FRANCOTIRADOR',
  'APEX_BOSS',
]);

const VALID_PROJECTILE_SHAPES: ReadonlySet<string> = new Set([
  'CIRCLE',
  'DIAMOND',
  'HEXAGON',
  'BOLT',
]);

function parseEnemyAIState(raw: string | undefined): EnemyAIState {
  if (raw === 'CHASE' || raw === 'COMBAT') {
    return raw;
  }
  return 'PATROL';
}

function extractEnemiesList(
  rawState: RawColyseusArenaState | undefined
): OnlineEnemySnapshot[] {
  const list: OnlineEnemySnapshot[] = [];
  if (!rawState?.enemies || typeof rawState.enemies.forEach !== 'function') {
    return list;
  }

  rawState.enemies.forEach((enemy, key) => {
    const rawArch = enemy.archetypeId || 'SENTINEL_SCOUT';
    const archetypeId: EnemyArchetypeId = VALID_ENEMY_ARCHETYPES.has(rawArch)
      ? (rawArch as EnemyArchetypeId)
      : 'SENTINEL_SCOUT';
    list.push({
      id: enemy.id || key,
      archetypeId,
      x: typeof enemy.x === 'number' ? enemy.x : 0,
      y: typeof enemy.y === 'number' ? enemy.y : 0,
      hullRotation:
        typeof enemy.hullRotation === 'number' ? enemy.hullRotation : 0,
      aimAngle: typeof enemy.aimAngle === 'number' ? enemy.aimAngle : 0,
      hp: typeof enemy.hp === 'number' ? enemy.hp : 80,
      maxHp: typeof enemy.maxHp === 'number' ? enemy.maxHp : 80,
      aiState: parseEnemyAIState(enemy.aiState),
      telegraphActive: Boolean(enemy.telegraphActive),
      telegraphProgress:
        typeof enemy.telegraphProgress === 'number'
          ? enemy.telegraphProgress
          : 0,
      telegraphRangePx:
        typeof enemy.telegraphRangePx === 'number'
          ? enemy.telegraphRangePx
          : 560,
    });
  });

  return list;
}

function extractProjectilesList(
  rawState: RawColyseusArenaState | undefined
): OnlineProjectileSnapshot[] {
  const list: OnlineProjectileSnapshot[] = [];
  if (
    !rawState?.projectiles ||
    typeof rawState.projectiles.forEach !== 'function'
  ) {
    return list;
  }

  rawState.projectiles.forEach((proj, key) => {
    const rawShape = proj.shape || 'CIRCLE';
    const shape: ProjectileShapeType = VALID_PROJECTILE_SHAPES.has(rawShape)
      ? (rawShape as ProjectileShapeType)
      : 'CIRCLE';
    list.push({
      id: proj.id || key,
      ownerSessionId: proj.ownerSessionId || '',
      faction: proj.faction === 'ENEMY' ? 'ENEMY' : 'PLAYER',
      x: typeof proj.x === 'number' ? proj.x : 0,
      y: typeof proj.y === 'number' ? proj.y : 0,
      vx: typeof proj.vx === 'number' ? proj.vx : 0,
      vy: typeof proj.vy === 'number' ? proj.vy : 0,
      radius: typeof proj.radius === 'number' ? proj.radius : 6,
      colorHex: proj.colorHex || '#38bdf8',
      shape,
      trailLength:
        typeof proj.trailLength === 'number' ? proj.trailLength : 16,
      isDevastator: Boolean(proj.isDevastator),
    });
  });

  return list;
}

function mapConnectionErrorToSpanish(
  error: unknown,
  endpointLabel?: string
): string {
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';

  if (
    rawMessage.includes('ROOM_FULL') ||
    rawMessage.includes('is full') ||
    rawMessage.includes('locked')
  ) {
    return `La sala está llena (${MAX_ROOM_PLAYERS}/${MAX_ROOM_PLAYERS} jugadores).`;
  }
  if (rawMessage.includes('MATCH_ALREADY_STARTED')) {
    return 'La partida ya está en curso.';
  }
  if (
    rawMessage.includes('not found') ||
    rawMessage.includes('ROOM_NOT_FOUND') ||
    rawMessage.includes('not available')
  ) {
    return 'No se encontró ninguna sala activa con ese código o la sala acaba de cerrarse.';
  }
  if (
    rawMessage.includes('Failed to fetch') ||
    rawMessage.includes('NetworkError') ||
    rawMessage.includes('Load failed') ||
    rawMessage.includes('ECONNREFUSED')
  ) {
    const targetInfo = endpointLabel ? ` (${endpointLabel})` : '';
    return `No se pudo conectar con el servidor multijugador${targetInfo}. Si el servidor en Render estaba inactivo, espera unos segundos mientras despierta y vuelve a intentarlo.`;
  }
  return rawMessage.trim().length > 0
    ? rawMessage
    : 'No se pudo conectar con el servidor multijugador.';
}

type SessionListener = (snapshot: OnlineSessionSnapshot) => void;
type EvolutionResultListener = (payload: EvolutionResultPayload) => void;
type ActionFeedbackListener = (payload: OnlineActionFeedbackPayload) => void;
type CombatEventListener = (payload: OnlineCombatEventPayload) => void;

/**
 * Servicio cliente de Colyseus para el modo Multijugador Online Cooperativo.
 * Encapsula la creación/unión por código, sincronización de lobby/arena, progresión
 * autoritativa, evoluciones, habilidades, estaciones y combate.
 */
export class OnlineRoomService {
  private room: Room | null = null;
  private snapshot: OnlineSessionSnapshot = createInitialSnapshot();
  private readonly listeners = new Set<SessionListener>();
  private readonly evolutionResultListeners = new Set<EvolutionResultListener>();
  private readonly actionFeedbackListeners = new Set<ActionFeedbackListener>();
  private readonly combatEventListeners = new Set<CombatEventListener>();
  private isIntentionalLeave = false;

  public getSnapshot(): OnlineSessionSnapshot {
    return this.snapshot;
  }

  public getActiveRoom(): Room | null {
    return this.room;
  }

  public subscribe(listener: SessionListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public subscribeEvolutionResult(
    listener: EvolutionResultListener
  ): () => void {
    this.evolutionResultListeners.add(listener);
    return () => {
      this.evolutionResultListeners.delete(listener);
    };
  }

  public subscribeActionFeedback(listener: ActionFeedbackListener): () => void {
    this.actionFeedbackListeners.add(listener);
    return () => {
      this.actionFeedbackListeners.delete(listener);
    };
  }

  public subscribeCombatEvent(listener: CombatEventListener): () => void {
    this.combatEventListeners.add(listener);
    return () => {
      this.combatEventListeners.delete(listener);
    };
  }

  public clearFeedback(): void {
    if (this.snapshot.errorMessage || this.snapshot.noticeMessage) {
      this.updateSnapshot({ errorMessage: null, noticeMessage: null });
    }
  }

  public async createPrivateRoom(playerName: string): Promise<boolean> {
    await this.leaveRoomInternal(true);

    const endpoints = resolveColyseusEndpoints();
    const safeName = sanitizePlayerName(playerName, 1);

    this.updateSnapshot({
      connectionState: 'CONNECTING',
      errorMessage: null,
      noticeMessage: null,
      serverEndpointLabel: endpoints.label,
    });

    try {
      const client = new Client(endpoints.wsEndpoint);
      const room = await client.create(ARENA_ROOM_NAME, { name: safeName });
      this.attachRoom(room, endpoints.label);
      return true;
    } catch (error) {
      this.updateSnapshot({
        connectionState: 'ERROR',
        errorMessage: mapConnectionErrorToSpanish(error, endpoints.label),
      });
      return false;
    }
  }

  public async joinRoomByCode(
    rawRoomCode: string,
    playerName: string
  ): Promise<boolean> {
    const normalizedCode = normalizeRoomCode(rawRoomCode);
    if (!isValidRoomCode(normalizedCode)) {
      this.updateSnapshot({
        connectionState: 'ERROR',
        errorMessage:
          'Código inválido. Introduce los 6 caracteres alfanuméricos de la sala.',
      });
      return false;
    }

    await this.leaveRoomInternal(true);

    let activeEndpoints = resolveColyseusEndpoints();
    const safeName = sanitizePlayerName(playerName, 2);

    this.updateSnapshot({
      connectionState: 'CONNECTING',
      errorMessage: null,
      noticeMessage: null,
      serverEndpointLabel: activeEndpoints.label,
    });

    const queryResolveEndpoint = async (
      targetEndpoints: ResolvedColyseusEndpoints
    ): Promise<Response> => {
      return fetch(
        `${targetEndpoints.httpBaseUrl}/api/rooms/resolve/${encodeURIComponent(normalizedCode)}`,
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        }
      );
    };

    try {
      let resolveResponse = await queryResolveEndpoint(activeEndpoints);

      // Si el cliente se abrió desde un entorno distinto a Render (ej. AI Studio o caché sin variable)
      // y el servidor local devuelve 404, probar automáticamente en el servidor público de Render.
      const renderEndpoints = buildColyseusEndpointsFromUrl(
        DEFAULT_PRODUCTION_COLYSEUS_URL
      );
      if (
        resolveResponse.status === 404 &&
        activeEndpoints.httpBaseUrl !== renderEndpoints.httpBaseUrl
      ) {
        try {
          const fallbackResponse = await queryResolveEndpoint(renderEndpoints);
          if (fallbackResponse.ok || fallbackResponse.status === 409) {
            resolveResponse = fallbackResponse;
            activeEndpoints = renderEndpoints;
            this.updateSnapshot({
              serverEndpointLabel: activeEndpoints.label,
            });
          }
        } catch {
          // Conservar la respuesta original si el fallback tampoco está accesible
        }
      }

      if (!resolveResponse.ok) {
        let serverCode = '';
        let serverMessage = '';
        try {
          const errJson = (await resolveResponse.json()) as {
            code?: string;
            message?: string;
          };
          if (typeof errJson.code === 'string') {
            serverCode = errJson.code;
          }
          if (typeof errJson.message === 'string' && errJson.message.trim()) {
            serverMessage = errJson.message.trim();
          }
        } catch {
          // Respuesta no JSON (p. ej. 404 HTML o 502 Bad Gateway de proxy)
        }

        let finalErrorMessage: string;
        if (
          resolveResponse.status === 404 &&
          serverCode === 'ROOM_NOT_FOUND'
        ) {
          finalErrorMessage = `No existe ninguna sala activa con el código ${normalizedCode}. Verifica que los 6 caracteres sean correctos y que el anfitrión mantenga la sala abierta.`;
        } else if (resolveResponse.status === 404) {
          finalErrorMessage =
            serverMessage ||
            `No se encontró ninguna sala activa con el código ${normalizedCode} en ${activeEndpoints.label}.`;
        } else if (
          resolveResponse.status === 502 ||
          resolveResponse.status === 503 ||
          resolveResponse.status === 504
        ) {
          finalErrorMessage = `El servidor multijugador (${activeEndpoints.label}) está despertando o temporalmente ocupado. Espera unos segundos y vuelve a intentarlo.`;
        } else if (serverMessage) {
          finalErrorMessage = serverMessage;
        } else {
          finalErrorMessage = `No se pudo validar el código de sala (HTTP ${resolveResponse.status}).`;
        }

        this.updateSnapshot({
          connectionState: 'ERROR',
          errorMessage: finalErrorMessage,
        });
        return false;
      }

      const resolved = (await resolveResponse.json()) as RoomResolveResponse;
      if (!resolved.roomId) {
        this.updateSnapshot({
          connectionState: 'ERROR',
          errorMessage: 'Respuesta inválida del servidor al resolver la sala.',
        });
        return false;
      }

      const client = new Client(activeEndpoints.wsEndpoint);
      const room = await client.joinById(resolved.roomId, { name: safeName });
      this.attachRoom(
        room,
        activeEndpoints.label,
        resolved.phase,
        resolved.roomCode || normalizedCode
      );
      return true;
    } catch (error) {
      this.updateSnapshot({
        connectionState: 'ERROR',
        errorMessage: mapConnectionErrorToSpanish(error, activeEndpoints.label),
      });
      return false;
    }
  }

  public requestStartMatch(): void {
    if (!this.room) return;
    if (!this.snapshot.isLocalHost) {
      this.updateSnapshot({
        errorMessage: 'Solo el anfitrión de la sala puede iniciar la partida.',
      });
      return;
    }
    this.updateSnapshot({ errorMessage: null });
    this.room.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
  }

  public sendPlayerInput(payload: Phase1PlayerInputPayload): void {
    if (!this.room || this.snapshot.phase !== 'IN_GAME') {
      return;
    }
    try {
      this.room.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, payload);
    } catch {
      // Ignorar fallos transitorios si el socket acaba de cerrarse
    }
  }

  public selectEvolution(evolutionId: string): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.SELECT_EVOLUTION, {
      evolutionId,
    });
  }

  public activateParry(): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.ACTIVATE_PARRY, {});
  }

  public activateSpecialAbility(): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.ACTIVATE_ABILITY, {});
  }

  public activateAuxiliarySkill(slotKey: AuxiliarySkillSlotKey): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.ACTIVATE_AUX_SKILL, {
      slotKey,
    });
  }

  public requestStationRepair(mode: 'PARTIAL' | 'FULL'): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.STATION_REPAIR, { mode });
  }

  public requestBuyAuxiliarySkill(skillId: string): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.STATION_BUY_SKILL, { skillId });
  }

  public requestEquipAuxiliarySkill(
    slotKey: AuxiliarySkillSlotKey,
    skillId: string | null
  ): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.EQUIP_AUX_SKILL, {
      slotKey,
      skillId,
    });
  }

  public setCombatBlocked(blocked: boolean): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.SET_COMBAT_BLOCKED, {
      blocked,
    });
  }

  public async leaveRoom(): Promise<void> {
    await this.leaveRoomInternal(true);
    this.updateSnapshot({
      ...createInitialSnapshot(),
      connectionState: 'IDLE',
    });
  }

  private sendInGameMessage(type: string, payload: unknown): void {
    if (!this.room || this.snapshot.phase !== 'IN_GAME') {
      return;
    }
    try {
      this.room.send(type, payload);
    } catch {
      // Ignorar si la conexión acaba de cerrarse
    }
  }

  private async leaveRoomInternal(intentional: boolean): Promise<void> {
    const active = this.room;
    this.room = null;
    if (!active) return;

    this.isIntentionalLeave = intentional;
    try {
      await active.leave(true);
    } catch {
      // Ignorar si ya estaba cerrada
    } finally {
      this.isIntentionalLeave = false;
    }
  }

  private attachRoom(
    room: Room,
    endpointLabel: string,
    initialPhase?: OnlineRoomPhase,
    initialRoomCode?: string
  ): void {
    this.room = room;
    this.isIntentionalLeave = false;

    const syncFromRoomState = () => {
      if (this.room !== room) return;
      const rawState = room.state as RawColyseusArenaState | undefined;
      const players = extractPlayersList(rawState);
      const polygons = extractPolygonsList(rawState);
      const enemies = extractEnemiesList(rawState);
      const projectiles = extractProjectilesList(rawState);
      const hostSessionId = rawState?.hostSessionId || '';
      const phase: OnlineRoomPhase =
        rawState?.phase === 'IN_GAME' ||
        (!rawState?.phase && initialPhase === 'IN_GAME')
          ? 'IN_GAME'
          : 'WAITING';

      this.updateSnapshot({
        connectionState: 'CONNECTED',
        roomCode:
          rawState?.roomCode || initialRoomCode || this.snapshot.roomCode,
        roomId: room.roomId,
        phase,
        localSessionId: room.sessionId,
        hostSessionId,
        isLocalHost:
          Boolean(room.sessionId) && hostSessionId === room.sessionId,
        maxPlayers:
          typeof rawState?.maxPlayers === 'number'
            ? rawState.maxPlayers
            : MAX_ROOM_PLAYERS,
        players,
        polygons,
        enemies,
        projectiles,
        serverEndpointLabel: endpointLabel,
      });
    };

    room.onStateChange(() => {
      syncFromRoomState();
    });

    room.onMessage(
      PHASE1_MESSAGE_TYPES.ROOM_ERROR,
      (payload: RoomErrorPayload) => {
        if (this.room !== room) return;
        this.updateSnapshot({
          errorMessage:
            payload?.message || 'Acción rechazada por el servidor de sala.',
        });
      }
    );

    room.onMessage(PHASE1_MESSAGE_TYPES.MATCH_STARTED, () => {
      if (this.room !== room) return;
      this.updateSnapshot({
        phase: 'IN_GAME',
        errorMessage: null,
        noticeMessage: 'Partida cooperativa iniciada.',
      });
    });

    room.onMessage(
      PHASE1_MESSAGE_TYPES.EVOLUTION_RESULT,
      (payload: EvolutionResultPayload) => {
        if (this.room !== room || !payload) return;
        this.evolutionResultListeners.forEach((listener) => listener(payload));
      }
    );

    room.onMessage(
      PHASE1_MESSAGE_TYPES.ACTION_FEEDBACK,
      (payload: OnlineActionFeedbackPayload) => {
        if (this.room !== room || !payload) return;
        this.actionFeedbackListeners.forEach((listener) => listener(payload));
      }
    );

    room.onMessage(
      PHASE1_MESSAGE_TYPES.COMBAT_EVENT,
      (payload: OnlineCombatEventPayload) => {
        if (this.room !== room || !payload) return;
        this.combatEventListeners.forEach((listener) => listener(payload));
      }
    );

    room.onError((_code, message) => {
      if (this.room !== room) return;
      this.updateSnapshot({
        errorMessage: message || 'Error de comunicación con la sala.',
      });
    });

    room.onLeave((code) => {
      if (this.room !== room) return;
      this.room = null;

      if (this.isIntentionalLeave || code === CloseCode.CONSENTED) {
        this.updateSnapshot({
          ...createInitialSnapshot(),
          connectionState: 'IDLE',
        });
        return;
      }

      this.updateSnapshot({
        ...createInitialSnapshot(),
        connectionState: 'DISCONNECTED',
        errorMessage:
          'Se perdió la conexión con la sala multijugador. Puedes crear o unirte de nuevo.',
      });
    });

    // Publicar estado inicial inmediatamente
    syncFromRoomState();
  }

  private updateSnapshot(partial: Partial<OnlineSessionSnapshot>): void {
    this.snapshot = {
      ...this.snapshot,
      ...partial,
    };
    this.listeners.forEach((listener) => {
      listener(this.snapshot);
    });
  }
}

export const onlineRoomService = new OnlineRoomService();
