import {
  AuxiliarySkillSlotKey,
  BossArchetypeId,
  Vector2D,
} from '../types/SimulationTypes';

/**
 * Contratos de protocolo compartidos entre Cliente y Servidor (Fase 0 + Fase 1).
 * 100% libre de Phaser y código exclusivo del navegador.
 */

export type GameSessionMode =
  | 'OFFLINE'
  | 'ONLINE_COOP'
  | 'ONLINE_PVP'
  | 'ONLINE_MEDIEVAL_PVP'
  | 'MEDIEVAL_TRAINING'
  | 'PVP_CPU_TRAINING';

export const ONLINE_INITIAL_ENTRY_PROTECTION_MS = 3000;

/**
 * Reglas confirmadas para el modo Multijugador PvE Cooperativo.
 */
export interface OnlineCoopRulesSpec {
  readonly friendlyFireEnabled: false;
  readonly respawnDelayMs: number;
  readonly initialEntryProtectionMs: number;
  readonly preserveProgressOnRespawn: true;
  readonly respawnInSafeZone: true;
}

export const ONLINE_COOP_RULES: OnlineCoopRulesSpec = {
  friendlyFireEnabled: false,
  respawnDelayMs: 5000,
  initialEntryProtectionMs: ONLINE_INITIAL_ENTRY_PROTECTION_MS,
  preserveProgressOnRespawn: true,
  respawnInSafeZone: true,
};

/**
 * Constantes de protocolo de Salas Online (Fase 1).
 */
export const ARENA_ROOM_NAME = 'arena_coop';
export const MAX_ROOM_PLAYERS = 8;
export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PLAYER_NAME_MAX_LENGTH = 18;

export type OnlineRoomPhase = 'WAITING' | 'IN_GAME';

export type OnlineErrorCode =
  | 'INVALID_CODE'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'MATCH_ALREADY_STARTED'
  | 'NOT_HOST'
  | 'RATE_LIMITED'
  | 'SERVER_UNAVAILABLE'
  | 'CONNECTION_LOST';

export type PlayerControlMode = 'SHIP' | 'PILOT';

export const PHASE1_MESSAGE_TYPES = {
  PLAYER_INPUT: 'player_input',
  START_MATCH: 'start_match',
  ROOM_ERROR: 'room_error',
  MATCH_STARTED: 'match_started',
  SELECT_EVOLUTION: 'select_evolution',
  EVOLUTION_RESULT: 'evolution_result',
  ACTIVATE_PARRY: 'activate_parry',
  ACTIVATE_ABILITY: 'activate_ability',
  ACTIVATE_AUX_SKILL: 'activate_aux_skill',
  STATION_REPAIR: 'station_repair',
  STATION_BUY_SKILL: 'station_buy_skill',
  EQUIP_AUX_SKILL: 'equip_aux_skill',
  SET_COMBAT_BLOCKED: 'set_combat_blocked',
  PLAYER_TOGGLE_EMBARK: 'player_toggle_embark',
  EMBARK_RESULT: 'embark_result',
  HANGAR_REALIGN_SHIP: 'hangar_realign_ship',
  WORKSHOP_SET_CALIBRATION: 'workshop_set_calibration',
  REACTOR_SET_CIRCUIT: 'reactor_set_circuit',
  REACTOR_ACTION: 'reactor_action',
  SECURITY_SET_DOOR: 'security_set_door',
  SECURITY_SET_SYSTEM: 'security_set_system',
  INFIRMARY_ACTION: 'infirmary_action',
  ARSENAL_ACTION: 'arsenal_action',
  LABORATORY_ACTION: 'laboratory_action',
  COMMUNICATIONS_ACTION: 'communications_action',
  OPERATIONS_ACTION: 'operations_action',
  PILOT_COMBAT_ACTION: 'pilot_combat_action',
  SHIP_COMBAT_ACTION: 'ship_combat_action',
  INVASION_ACTION: 'invasion_action',
  MISSION_PROGRESSION_ACTION: 'mission_progression_action',
  CAMPAIGN_ACTION: 'campaign_action',
  MECA_EQUIP_PRESET: 'meca_equip_preset',
  ACTION_FEEDBACK: 'action_feedback',
  COMBAT_EVENT: 'combat_event',
} as const;

export interface Phase1PlayerInputPayload {
  readonly seq: number;
  readonly moveX: number;
  readonly moveY: number;
  readonly aimAngle: number;
  readonly isPrimaryFirePressed?: boolean;
  readonly isSecondaryFirePressed?: boolean;
  readonly isDodgeJustPressed?: boolean;
  readonly isHeavyAttackJustPressed?: boolean;
  readonly isKickJustPressed?: boolean;
  readonly isReloadJustPressed?: boolean;
}

export type PilotCombatActionKind =
  | 'ATTACK_LIGHT'
  | 'ATTACK_HEAVY'
  | 'ATTACK_KICK'
  | 'START_BLOCK'
  | 'STOP_BLOCK'
  | 'PARRY'
  | 'DODGE'
  | 'SWITCH_SLOT'
  | 'RELOAD'
  | 'TRIGGER_TRAINING_PULSE'
  | 'REVIVE_INCAPACITATED';

export interface PilotCombatActionPayload {
  readonly action: PilotCombatActionKind;
  readonly slotId?: 'SLOT_1' | 'SLOT_2' | 'UNARMED';
  readonly slot?: 'SLOT_1' | 'SLOT_2' | 'UNARMED';
  readonly aimAngle?: number;
  readonly moveX?: number;
  readonly moveY?: number;
  readonly targetId?: string;
}

export type ShipCombatActionKind =
  | 'MELEE_ATTACK'
  | 'LAUNCH_STUN_GRENADE'
  | 'DEPLOY_STUN_MINE';

export interface ShipCombatActionPayload {
  readonly action: ShipCombatActionKind;
  readonly aimAngle?: number;
  readonly targetWorldX?: number;
  readonly targetWorldY?: number;
}

export interface SelectEvolutionPayload {
  readonly evolutionId: string;
}

export interface EvolutionResultPayload {
  readonly accepted: boolean;
  readonly evolutionId: string;
  readonly evolutionName?: string;
  readonly reason?:
    | 'NOT_FOUND'
    | 'ALREADY_UNLOCKED'
    | 'LEVEL_TOO_LOW'
    | 'BRANCH_LOCKED'
    | 'INVALID_PREREQUISITE'
    | 'INVALID_TARGET'
    | 'DEFEATED';
}

export interface ActivateAuxSkillPayload {
  readonly slotKey: AuxiliarySkillSlotKey;
}

export interface StationRepairPayload {
  readonly mode: 'PARTIAL' | 'FULL';
}

export interface StationBuySkillPayload {
  readonly skillId: string;
}

export interface EquipAuxSkillPayload {
  readonly slotKey: AuxiliarySkillSlotKey;
  readonly skillId: string | null;
}

export interface SetCombatBlockedPayload {
  readonly blocked: boolean;
}

export interface PlayerToggleEmbarkPayload {
  readonly action?: 'TOGGLE' | 'DISEMBARK' | 'EMBARK';
}

export interface MecaEquipPresetPayload {
  readonly presetId: string | null;
}

export interface HangarRealignShipPayload {
  readonly confirm?: boolean;
}

export interface WorkshopSetCalibrationPayload {
  readonly profileId: string;
}

export interface ReactorSetCircuitPayload {
  readonly circuitId: 'SHIELDS' | 'COMMUNICATIONS' | 'SUPPORT' | 'DEFENSE';
  readonly level: 1 | 2 | 3 | 4;
}

export type ReactorControlActionType =
  | 'STABILIZE_FREE'
  | 'COOLANT_FLUSH'
  | 'TOGGLE_SAFE_MODE'
  | 'ACTIVATE_OVERDRIVE';

export interface ReactorActionPayload {
  readonly action: ReactorControlActionType;
}

export interface SecuritySetDoorPayload {
  readonly doorId: string;
  readonly mode: 'AUTO' | 'OPEN' | 'LOCKED' | 'RESET_ALL_DOORS';
}

export interface SecuritySetSystemPayload {
  readonly systemKind: 'CAMERA' | 'TURRET' | 'ALARM';
  readonly targetId?: string;
  readonly cameraActive?: boolean;
  readonly turretState?: 'STANDBY' | 'ARMED' | 'OFFLINE';
  readonly alarmLevel?: 'NORMAL' | 'ADVISORY' | 'RED_ALERT';
}

export type InfirmaryActionKind =
  | 'ENTER_POD'
  | 'LEAVE_POD'
  | 'SET_POD_SERVICE'
  | 'BUY_MEDKIT'
  | 'USE_MEDKIT'
  | 'APPLY_CLINICAL_SUPPLY'
  | 'SET_EMERGENCY_PROTOCOL';

export interface InfirmaryActionPayload {
  readonly action: InfirmaryActionKind;
  readonly podId?: 'MED-1' | 'MED-2' | 'MED-3' | 'MED-4';
  readonly podInService?: boolean;
  readonly emergencyProtocolId?:
    | 'STANDARD_TRIAGE'
    | 'CRYO_STASIS_LINK'
    | 'RAPID_CLONE_BUFFER';
}

export type ArsenalActionKind =
  | 'UNLOCK_EQUIPMENT'
  | 'EQUIP_ITEM'
  | 'UNEQUIP_SLOT'
  | 'CONFIGURE_AMMO'
  | 'REFILL_AMMO'
  | 'SAVE_PROFILE'
  | 'LOAD_PROFILE';

export interface ArsenalActionPayload {
  readonly action: ArsenalActionKind;
  readonly itemId?: string;
  readonly category?: 'WEAPON' | 'MELEE' | 'SHIELD' | 'UTILITY';
  readonly unequipSlot?: 'SLOT_1' | 'SLOT_2';
  readonly ammoType?: 'STANDARD_CELL' | 'ION_CHARGE' | 'HIGH_DENSITY_SLUG';
  readonly ammoReserve?: number;
  readonly profileSlotId?: 'ALPHA' | 'BETA' | 'GAMMA';
}

export type LaboratoryActionKind =
  | 'SYNTHESIZE_SAMPLE'
  | 'ANALYZE_SAMPLE'
  | 'START_RESEARCH'
  | 'ADVANCE_RESEARCH'
  | 'CONTRIBUTE_COOP_PROJECT';

export interface LaboratoryActionPayload {
  readonly action: LaboratoryActionKind;
  readonly sampleId?: string;
  readonly researchId?: string;
  readonly coopProjectId?: string;
}

export type CommunicationsActionKind =
  | 'SCAN_SECTOR'
  | 'SCAN_ANOMALY'
  | 'SEND_TACTICAL_PING';

export interface CommunicationsActionPayload {
  readonly action: CommunicationsActionKind;
  readonly sectorId?: string;
  readonly anomalyId?: string;
  readonly pingId?: string;
}

export type OperationsActionKind =
  | 'START_MISSION'
  | 'ADVANCE_MISSION_OBJECTIVE'
  | 'CLAIM_MISSION_REWARD'
  | 'SET_HOST_DIRECTIVE';

export interface OperationsActionPayload {
  readonly action: OperationsActionKind;
  readonly missionId?: string;
  readonly directiveId?: string;
}

export type InvasionActionKind =
  | 'SET_INTENSITY'
  | 'TRIGGER_INVASION'
  | 'REPAIR_SYSTEM'
  | 'REPAIR_BREACH'
  | 'RESOLVE_SABOTAGE'
  | 'DISARM_DEVICE'
  | 'CONTRIBUTE_OBJECTIVE'
  | 'EMERGENCY_RECOVERY';

export interface InvasionActionPayload {
  readonly action: InvasionActionKind;
  readonly intensity?: 'LOW' | 'NORMAL' | 'HIGH' | 'EXTREME';
  readonly targetId?: string;
  readonly breachId?: string;
  readonly sabotageId?: string;
  readonly deviceId?: string;
  readonly objectiveId?: string;
  readonly useResources?: boolean;
}

export type MissionProgressionActionKind =
  | 'ACTIVATE_MISSION'
  | 'ABANDON_MISSION'
  | 'TRACK_MISSION'
  | 'CLAIM_MISSION_REWARD'
  | 'START_OPERATION'
  | 'VERIFY_OPERATION_PHASE'
  | 'CLAIM_OPERATION_REWARD'
  | 'ACTIVATE_CONTRACT'
  | 'CLAIM_CONTRACT_REWARD'
  | 'EQUIP_UNLOCK'
  | 'REFRESH_CONTRACTS';

export interface MissionProgressionActionPayload {
  readonly action: MissionProgressionActionKind;
  readonly missionId?: string;
  readonly operationId?: string;
  readonly contractId?: string;
  readonly unlockId?: string;
  readonly unlockKind?: 'COSMETIC' | 'BADGE' | 'TITLE' | 'VISUAL_DESIGN';
}

export type CampaignActionKind =
  | 'OPEN_HANGAR_DOOR'
  | 'REPAIR_ACCESS_POINT'
  | 'UPGRADE_ACCESS_POINT';

export interface CampaignActionPayload {
  readonly action: CampaignActionKind;
  readonly accessPointId?: string;
}

export type EmbarkRejectionReason =
  | 'INVALID_PAYLOAD'
  | 'NOT_IN_GAME'
  | 'PLAYER_DEFEATED'
  | 'COMBAT_BLOCKED'
  | 'INVALID_BAY'
  | 'SHIP_TOO_FAST'
  | 'SHIP_OUT_OF_BAY_RANGE'
  | 'PILOT_OUT_OF_BAY_RANGE'
  | 'ALREADY_IN_TARGET_MODE';

export interface EmbarkResultPayload {
  readonly accepted: boolean;
  readonly controlMode: PlayerControlMode;
  readonly isShipDocked: boolean;
  readonly assignedBayIndex: number;
  readonly reason?: EmbarkRejectionReason;
  readonly message?: string;
}

export interface OnlineActionFeedbackPayload {
  readonly scope: 'STATION' | 'AUX_SKILL' | 'ABILITY' | 'PARRY' | 'RESOURCE' | 'MECA';
  readonly accepted: boolean;
  readonly message: string;
  readonly modulesAdded?: number;
  readonly partsAdded?: number;
  readonly sourceLabel?: string;
}

export type OnlineCombatEventKind =
  | 'SHOT_FIRED'
  | 'ENEMY_SHOT_FIRED'
  | 'SAFE_ZONE_INTERCEPTED'
  | 'STATION_HULL_INTERCEPTED'
  | 'PROJECTILE_IMPACT'
  | 'POLYGON_DESTROYED'
  | 'ENEMY_DESTROYED'
  | 'DOUBLE_KILL'
  | 'EVOLUTION_CONFIRMED'
  | 'PARRY_ACTIVATED'
  | 'PARRY_PERFECT'
  | 'PARRY_FAILED'
  | 'ABILITY_ACTIVATED'
  | 'SHIELD_ABSORB'
  | 'AUX_SKILL_ACTIVATED'
  | 'OVERHEAT_EXPLOSION'
  | 'EMP_PULSE'
  | 'DEVASTATOR_BLAST'
  | 'STATION_USED'
  | 'PLAYER_DISEMBARKED'
  | 'PLAYER_EMBARKED'
  | 'PLAYER_DAMAGED'
  | 'PLAYER_DEFEATED'
  | 'PLAYER_RESPAWNED'
  | 'PILOT_ATTACK_UNARMED'
  | 'PILOT_SHOT_FIRED'
  | 'PILOT_MELEE_SWING'
  | 'PILOT_DODGE'
  | 'PILOT_BLOCK_HIT'
  | 'PILOT_PARRY_SUCCESS'
  | 'PILOT_PARRY_FAIL'
  | 'PILOT_INCAPACITATED'
  | 'PILOT_RECOVERED'
  | 'TRAINING_TARGET_HIT'
  | 'GROUND_ENEMY_ATTACK_TELEGRAPH'
  | 'GROUND_ENEMY_MELEE_SWING'
  | 'GROUND_ENEMY_SHOT_FIRED'
  | 'GROUND_ENEMY_BARRIER_DEPLOYED'
  | 'GROUND_ENEMY_BUFF_APPLIED'
  | 'GROUND_ENEMY_HIT'
  | 'GROUND_ENEMY_STUNNED'
  | 'GROUND_ENEMY_DEFEATED'
  | 'INVASION_PHASE_CHANGED'
  | 'INVASION_BREACH_WARNING'
  | 'INVASION_BREACH_OPENED'
  | 'INVASION_SABOTAGE_STARTED'
  | 'INVASION_SABOTAGE_RESOLVED'
  | 'INVASION_OBJECTIVE_UPDATED'
  | 'INVASION_OBJECTIVE_COMPLETED'
  | 'INVASION_FACILITY_DAMAGED'
  | 'INVASION_FACILITY_REPAIRED'
  | 'INVASION_REWARD_GRANTED'
  | 'DEMOLITION_CHARGE_BLAST'
  | 'SABOTEUR_TERMINAL_HIT'
  | 'MISSION_COMPLETED'
  | 'MISSION_REWARD_CLAIMED'
  | 'OPERATION_PHASE_COMPLETED'
  | 'OPERATION_COMPLETED'
  | 'REPUTATION_RANK_UP'
  | 'CONTRACT_COMPLETED'
  | 'CAMPAIGN_KEY_OBTAINED'
  | 'CAMPAIGN_DOOR_UNLOCKED'
  | 'CAMPAIGN_PHASE_COMPLETED'
  | 'CAMPAIGN_ACCESS_UNDER_ATTACK'
  | 'CAMPAIGN_ACCESS_BROKEN'
  | 'CAMPAIGN_ACCESS_REPAIRED'
  | 'CAMPAIGN_ACCESS_UPGRADED'
  | 'CAMPAIGN_DROPSHIP_ARRIVING'
  | 'CAMPAIGN_DROPSHIP_DEPLOYING'
  | 'CAMPAIGN_DROPSHIP_DESTROYED'
  | 'SHIP_MELEE_SLASH'
  | 'STUN_GRENADE_LAUNCHED'
  | 'STUN_GRENADE_DETONATED'
  | 'STUN_MINE_DEPLOYED'
  | 'STUN_MINE_DETONATED'
  | 'ENEMY_STUNNED'
  | 'METEORITE_DESTROYED'
  | 'MECA_TURRET_BEAM'
  | 'MECA_ELECTRIC_ARC'
  | 'MECA_MISSILE_IMPACT'
  | 'MECA_LOADOUT_UPDATED';

export interface OnlineCombatEventPayload {
  readonly eventId: string;
  readonly kind: OnlineCombatEventKind;
  readonly sessionId: string;
  readonly enemyId?: string;
  readonly x: number;
  readonly y: number;
  readonly targetX?: number;
  readonly targetY?: number;
  readonly arcPointsFlat?: readonly number[];
  readonly angleRad?: number;
  readonly radiusPx?: number;
  readonly amount?: number;
  readonly colorHex?: string;
  readonly branch?: 'BASE' | 'ASSAULT' | 'ARTILLERY' | 'DEFENSE';
  readonly evolutionId?: string;
  readonly polygonType?: 'SQUARE' | 'TRIANGLE' | 'PENTAGON';
  readonly archetypeId?: string;
  readonly abilityKind?: string;
  readonly auxSkillKind?: string;
  readonly stationKind?: 'REPAIR_STATION' | 'SKILL_MACHINE' | 'INVENTORY_STATION';
  readonly targetKind?:
    | 'POLYGON'
    | 'ENEMY'
    | 'PLAYER'
    | 'TRAINING_TARGET'
    | 'GROUND_ENEMY'
    | 'GROUND_BARRIER';
  readonly shieldBroken?: boolean;
  readonly label?: string;
  readonly weaponId?: string;
  readonly comboStep?: number;
  readonly isHeavyFinisher?: boolean;
  readonly isMeleeHit?: boolean;
  readonly stunDurationMs?: number;
  readonly meteoriteColor?: 'BROWN' | 'GREY';
  readonly mecaPresetId?: string | null;
  readonly mecaChassisId?: string | null;
  readonly mecaComponentId?: string;
}

export type OnlineCombatEventInput = Omit<OnlineCombatEventPayload, 'eventId'>;

export interface RoomErrorPayload {
  readonly code: OnlineErrorCode;
  readonly message: string;
}

export interface RoomResolveResponse {
  readonly roomId: string;
  readonly roomCode: string;
  readonly phase: OnlineRoomPhase;
  readonly playerCount: number;
  readonly maxPlayers: number;
}

export interface OnlinePlayerColorPreset {
  readonly id: string;
  readonly label: string;
  readonly hex: string;
  readonly strokeColor: number;
  readonly coreColor: number;
  readonly primaryColor: number;
}

/**
 * Paleta aliada diferenciada para hasta 8 jugadores cooperativos en la misma arena.
 */
export const ONLINE_PLAYER_COLOR_PRESETS: readonly OnlinePlayerColorPreset[] = [
  {
    id: 'CYAN',
    label: 'Cian',
    hex: '#38bdf8',
    strokeColor: 0x38bdf8,
    coreColor: 0x0ea5e9,
    primaryColor: 0x0f172a,
  },
  {
    id: 'EMERALD',
    label: 'Esmeralda',
    hex: '#34d399',
    strokeColor: 0x34d399,
    coreColor: 0x10b981,
    primaryColor: 0x0b2220,
  },
  {
    id: 'AMBER',
    label: 'Ámbar',
    hex: '#fbbf24',
    strokeColor: 0xfbbf24,
    coreColor: 0xf59e0b,
    primaryColor: 0x221a0c,
  },
  {
    id: 'VIOLET',
    label: 'Violeta',
    hex: '#a78bfa',
    strokeColor: 0xa78bfa,
    coreColor: 0x8b5cf6,
    primaryColor: 0x1a1330,
  },
  {
    id: 'ROSE',
    label: 'Coral',
    hex: '#fb7185',
    strokeColor: 0xfb7185,
    coreColor: 0xf43f5e,
    primaryColor: 0x261019,
  },
  {
    id: 'LIME',
    label: 'Lima',
    hex: '#a3e635',
    strokeColor: 0xa3e635,
    coreColor: 0x84cc16,
    primaryColor: 0x16220c,
  },
  {
    id: 'TEAL',
    label: 'Turquesa',
    hex: '#2dd4bf',
    strokeColor: 0x2dd4bf,
    coreColor: 0x14b8a6,
    primaryColor: 0x092224,
  },
  {
    id: 'ORANGE',
    label: 'Naranja',
    hex: '#fb923c',
    strokeColor: 0xfb923c,
    coreColor: 0xf97316,
    primaryColor: 0x26150b,
  },
];

const ROOM_CODE_REGEX = new RegExp(
  `^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`
);

export function normalizeRoomCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, ROOM_CODE_LENGTH);
}

export function isValidRoomCode(code: string): boolean {
  return ROOM_CODE_REGEX.test(code);
}

export function sanitizePlayerName(
  raw: unknown,
  fallbackNumber: number = 1
): string {
  if (typeof raw !== 'string') {
    return `Piloto ${fallbackNumber}`;
  }
  const cleaned = raw
    // Eliminar caracteres de control y saltos de línea
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, PLAYER_NAME_MAX_LENGTH);

  return cleaned.length > 0 ? cleaned : `Piloto ${fallbackNumber}`;
}

export const DEFAULT_PRODUCTION_COLYSEUS_URL =
  'https://geometric-arena.onrender.com';

export interface ResolvedColyseusEndpointsSpec {
  readonly httpBaseUrl: string;
  readonly wsEndpoint: string;
  readonly label: string;
}

export function buildColyseusEndpointsFromUrl(
  rawUrl: string
): ResolvedColyseusEndpointsSpec {
  const normalized = rawUrl.trim().replace(/\/+$/, '');

  if (normalized.startsWith('wss://')) {
    return {
      httpBaseUrl: normalized.replace(/^wss:\/\//, 'https://'),
      wsEndpoint: normalized,
      label: normalized.replace(/^wss:\/\//, 'https://'),
    };
  }
  if (normalized.startsWith('ws://')) {
    return {
      httpBaseUrl: normalized.replace(/^ws:\/\//, 'http://'),
      wsEndpoint: normalized,
      label: normalized.replace(/^ws:\/\//, 'http://'),
    };
  }
  if (normalized.startsWith('https://')) {
    return {
      httpBaseUrl: normalized,
      wsEndpoint: normalized.replace(/^https:\/\//, 'wss://'),
      label: normalized,
    };
  }
  if (normalized.startsWith('http://')) {
    return {
      httpBaseUrl: normalized,
      wsEndpoint: normalized.replace(/^http:\/\//, 'ws://'),
      label: normalized,
    };
  }

  return {
    httpBaseUrl: `https://${normalized}`,
    wsEndpoint: `wss://${normalized}`,
    label: `https://${normalized}`,
  };
}

export function isLocalDevelopmentHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  return (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '[::1]' ||
    lower === '::1'
  );
}

export function isHostedProductionFrontendHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  return (
    lower === 'anyerpr.github.io' ||
    lower.endsWith('.github.io') ||
    lower.endsWith('.run.app')
  );
}

export interface EndpointResolutionContext {
  readonly configuredUrl?: string;
  readonly hostname?: string;
  readonly origin?: string;
}

/**
 * Resuelve de forma determinista el backend autoritativo compartido por ColyseusClient y AccountClient:
 *  1. Respeta `VITE_COLYSEUS_URL` si está definida.
 *  2. En GitHub Pages (`*.github.io`) y vista previa de Google AI Studio (`*.run.app`) usa Render.
 *  3. En `localhost` / `127.0.0.1` mantiene el servidor local independiente.
 */
export function resolveColyseusEndpointsForContext(
  context: EndpointResolutionContext
): ResolvedColyseusEndpointsSpec {
  const configuredRaw =
    typeof context.configuredUrl === 'string'
      ? context.configuredUrl.trim()
      : '';
  if (configuredRaw.length > 0) {
    return buildColyseusEndpointsFromUrl(configuredRaw);
  }

  const hostname =
    typeof context.hostname === 'string' ? context.hostname.trim() : '';
  const origin =
    typeof context.origin === 'string' ? context.origin.trim() : '';

  if (hostname && isHostedProductionFrontendHostname(hostname)) {
    return buildColyseusEndpointsFromUrl(DEFAULT_PRODUCTION_COLYSEUS_URL);
  }

  if (hostname && isLocalDevelopmentHostname(hostname)) {
    return buildColyseusEndpointsFromUrl(origin || 'http://localhost:3000');
  }

  if (origin) {
    return buildColyseusEndpointsFromUrl(origin);
  }

  return buildColyseusEndpointsFromUrl('http://localhost:3000');
}

/**
 * Paquete completo de entrada de gameplay reservado para fases posteriores (combate autoritativo).
 * Excluye explícitamente atajos locales de UI (minimapa M, HUD V, árbol T, cancelar modal).
 */
export interface ClientNetworkInputMessage {
  readonly sequenceNumber: number;
  readonly moveX: number;
  readonly moveY: number;
  readonly aimWorldX: number;
  readonly aimWorldY: number;
  readonly isPrimaryFirePressed: boolean;
  readonly isSecondaryFirePressed: boolean;
  readonly isSpecialAbilityPressed: boolean;
  readonly isSpecialAbilityJustPressed: boolean;
  readonly isParryJustPressed: boolean;
  readonly isStationInteractJustPressed: boolean;
  readonly isAuxSlot1JustPressed: boolean;
  readonly isAuxSlot2JustPressed: boolean;
  readonly timestamp: number;
}

export type ClientActionMessage =
  | {
      readonly type: 'SELECT_EVOLUTION';
      readonly evolutionId: string;
    }
  | {
      readonly type: 'STATION_REPAIR';
      readonly mode: 'PARTIAL' | 'FULL';
    }
  | {
      readonly type: 'STATION_BUY_SKILL';
      readonly skillId: string;
    }
  | {
      readonly type: 'EQUIP_AUX_SKILL';
      readonly slotKey: AuxiliarySkillSlotKey;
      readonly skillId: string | null;
    }
  | {
      readonly type: 'ACTIVATE_AUX_SKILL';
      readonly slotKey: AuxiliarySkillSlotKey;
    };

export type ServerFeedbackEvent =
  | {
      readonly type: 'SHOT_FIRED';
      readonly ownerId: string;
      readonly position: Vector2D;
      readonly angleRad: number;
    }
  | {
      readonly type: 'DAMAGE_APPLIED';
      readonly targetId: string;
      readonly position: Vector2D;
      readonly damage: number;
    }
  | {
      readonly type: 'PARRY_TRIGGERED';
      readonly playerId: string;
      readonly position: Vector2D;
      readonly pushedCount: number;
    }
  | {
      readonly type: 'OVERHEAT_EXPLOSION';
      readonly playerId: string;
      readonly position: Vector2D;
      readonly selfDamage: number;
    }
  | {
      readonly type: 'SAFE_ZONE_BLOCKED';
      readonly kind: 'ENEMY_PROJECTILE' | 'PLAYER_OUTBOUND' | 'ENEMY_ENTRY';
      readonly position: Vector2D;
    }
  | {
      readonly type: 'BOSS_VOICE_EVENT';
      readonly bossId: BossArchetypeId;
      readonly kind:
        | 'APPEARED'
        | 'ATTACK_TELEGRAPH'
        | 'FURY'
        | 'TAUNT'
        | 'DEFEATED';
      readonly attackId?: string;
    }
  | {
      readonly type: 'PLAYER_RESPAWNED';
      readonly playerId: string;
      readonly position: Vector2D;
    };
