import { clamp } from '../../shared/math/GeometryMath';
import { normalizeAngleRad } from '../../shared/math/PlayerPhysicsMath';
import {
  isValidCoopResearchProjectId,
  isValidHostOperationDirectiveId,
  isValidLabSampleId,
  isValidMedicalEmergencyProtocolId,
  isValidMedicalPodId,
  isValidPilotAmmoTypeId,
  isValidPilotEquipmentItemId,
  isValidPilotLoadoutProfileSlotId,
  isValidReactorCircuitId,
  isValidReactorCircuitLevel,
  isValidResearchNodeId,
  isValidSecurityAlarmLevel,
  isValidSecurityCameraId,
  isValidSecurityTurretId,
  isValidShipCalibrationProfileId,
  isValidStationAnomalySignalId,
  isValidStationMissionId,
  isValidStationScanSectorId,
  isValidTacticalPingId,
  PILOT_AMMO_TYPES_CATALOG,
  STATION_INTERIOR_DOORS,
  type CoopResearchProjectId,
  type HostOperationDirectiveId,
  type LabSampleId,
  type MedicalEmergencyProtocolId,
  type MedicalPodId,
  type PilotAmmoTypeId,
  type PilotEquipmentCategory,
  type PilotEquipmentItemId,
  type PilotLoadoutProfileSlotId,
  type ReactorCircuitId,
  type ReactorCircuitLevel,
  type ResearchNodeId,
  type SecurityAlarmLevel,
  type SecurityCameraId,
  type SecurityDoorControlMode,
  type SecurityTurretId,
  type SecurityTurretState,
  type ShipCalibrationProfileId,
  type StationAnomalySignalId,
  type StationMissionId,
  type StationScanSectorId,
  type TacticalPingId,
} from '../../shared/config/SpaceStationConfig';
import {
  type ArsenalActionPayload,
  type CampaignActionKind,
  type CampaignActionPayload,
  type CommunicationsActionPayload,
  type InfirmaryActionPayload,
  type InvasionActionKind,
  type InvasionActionPayload,
  type LaboratoryActionPayload,
  type MecaEquipPresetPayload,
  type MissionProgressionActionKind,
  type MissionProgressionActionPayload,
  type OperationsActionPayload,
  Phase1PlayerInputPayload,
  type PilotCombatActionKind,
  type PilotCombatActionPayload,
  type ReactorControlActionType,
  type ShipCombatActionKind,
  type ShipCombatActionPayload,
  sanitizePlayerName,
} from '../../shared/protocol/GameProtocol';
import { CAMPAIGN_ACCESS_POINT_BY_ID } from '../../shared/config/StationCampaignConfig';
import {
  isValidInvasionIntensity,
} from '../../shared/config/StationInvasionConfig';
import {
  AEGIS_UNLOCK_BY_ID,
  CONTRACT_TEMPLATE_BY_ID,
  isValidStage54MissionId,
  isValidStationOperationId,
} from '../../shared/config/StationMissionProgressionConfig';

export interface ValidatedJoinOptions {
  readonly name: string;
}

export interface ValidationResult<T> {
  readonly ok: boolean;
  readonly data?: T;
  readonly reason?: string;
}

const FORBIDDEN_TAMPER_KEYS = [
  'sessionId',
  'targetSessionId',
  'playerId',
  'isHost',
  'hostSessionId',
  'bayIndex',
  'assignedBayIndex',
  'x',
  'y',
  'pilotX',
  'pilotY',
  'shipX',
  'shipY',
  'hp',
  'currentHp',
  'maxHp',
  'shipCurrentHp',
  'shipMaxHp',
  'pilotCurrentHp',
  'pilotMaxHp',
  'damage',
  'stamina',
  'pilotStamina',
  'magAmmo',
  'pilotMagAmmo',
  'ammoCount',
  'invulnerable',
  'isInvulnerable',
  'occupantSessionId',
  'medkitsCount',
  'modules',
  'parts',
  'cost',
  'reward',
  'rewardParts',
  'rewardModules',
  'progress',
  'completed',
  'analyzedLabSamplesCsv',
  'completedResearchIdsCsv',
  'claimedMissionRewardIdsCsv',
  'temperature',
  'reactorTemperatureC',
  'capacity',
  'reactorCapacityMw',
  'reserve',
  'reactorReserveMw',
  'reputation',
  'stationXp',
  'rank',
  'rankIndex',
  'rankId',
  'claimed',
  'rewardClaimed',
  'serverClockMs',
] as const;

function hasForbiddenTamperKeys(record: Record<string, unknown>): boolean {
  for (const key of FORBIDDEN_TAMPER_KEYS) {
    if (Object.prototype.hasOwnProperty.call(record, key)) {
      return true;
    }
  }
  return false;
}

/**
 * Valida y sanea las opciones recibidas al crear o unirse a una sala.
 */
export function validateJoinOptions(
  rawOptions: unknown,
  fallbackPlayerNumber: number
): ValidatedJoinOptions {
  const candidate =
    typeof rawOptions === 'object' && rawOptions !== null
      ? (rawOptions as Record<string, unknown>)
      : {};

  return {
    name: sanitizePlayerName(candidate.name, fallbackPlayerNumber),
  };
}

/**
 * Valida estrictamente los mensajes de intención de movimiento y apuntado del cliente.
 * Nunca acepta coordenadas de posición (x, y) ni valores de daño o munición enviados por el cliente.
 */
export function validatePlayerInputPayload(
  rawPayload: unknown
): ValidationResult<Phase1PlayerInputPayload> {
  if (typeof rawPayload !== 'object' || rawPayload === null) {
    return { ok: false, reason: 'Payload inválido' };
  }

  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return { ok: false, reason: 'Campos no autorizados en input de jugador' };
  }

  const rawSeq = record.seq;
  const rawMoveX = record.moveX;
  const rawMoveY = record.moveY;
  const rawAimAngle = record.aimAngle;

  if (
    typeof rawSeq !== 'number' ||
    !Number.isFinite(rawSeq) ||
    rawSeq < 0 ||
    rawSeq > 0xffffffff
  ) {
    return { ok: false, reason: 'Número de secuencia inválido' };
  }

  if (
    typeof rawMoveX !== 'number' ||
    !Number.isFinite(rawMoveX) ||
    typeof rawMoveY !== 'number' ||
    !Number.isFinite(rawMoveY)
  ) {
    return { ok: false, reason: 'Vector de movimiento inválido' };
  }

  if (typeof rawAimAngle !== 'number' || !Number.isFinite(rawAimAngle)) {
    return { ok: false, reason: 'Ángulo de apuntado inválido' };
  }

  return {
    ok: true,
    data: {
      seq: Math.floor(rawSeq),
      moveX: clamp(rawMoveX, -1, 1),
      moveY: clamp(rawMoveY, -1, 1),
      aimAngle: normalizeAngleRad(rawAimAngle),
      isPrimaryFirePressed: record.isPrimaryFirePressed === true,
      isSecondaryFirePressed: record.isSecondaryFirePressed === true,
      isDodgeJustPressed: record.isDodgeJustPressed === true,
      isHeavyAttackJustPressed: record.isHeavyAttackJustPressed === true,
      isKickJustPressed: record.isKickJustPressed === true,
      isReloadJustPressed: record.isReloadJustPressed === true,
    },
  };
}

const VALID_PILOT_COMBAT_ACTIONS = new Set<PilotCombatActionKind>([
  'ATTACK_LIGHT',
  'ATTACK_HEAVY',
  'ATTACK_KICK',
  'START_BLOCK',
  'STOP_BLOCK',
  'PARRY',
  'DODGE',
  'SWITCH_SLOT',
  'RELOAD',
  'TRIGGER_TRAINING_PULSE',
  'REVIVE_INCAPACITATED',
]);

const VALID_SHIP_COMBAT_ACTIONS = new Set<ShipCombatActionKind>([
  'MELEE_ATTACK',
  'LAUNCH_STUN_GRENADE',
  'DEPLOY_STUN_MINE',
]);

export function validateShipCombatActionPayload(
  rawPayload: unknown
): ValidationResult<ShipCombatActionPayload> {
  if (
    typeof rawPayload !== 'object' ||
    rawPayload === null ||
    Array.isArray(rawPayload)
  ) {
    return { ok: false, reason: 'Payload de combate de nave inválido' };
  }

  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return { ok: false, reason: 'Campos no autorizados en combate de nave' };
  }

  const rawAction = record.action;
  if (
    typeof rawAction !== 'string' ||
    !VALID_SHIP_COMBAT_ACTIONS.has(rawAction as ShipCombatActionKind)
  ) {
    return { ok: false, reason: 'Acción de combate de nave inválida' };
  }

  if (
    record.aimAngle !== undefined &&
    (typeof record.aimAngle !== 'number' || !Number.isFinite(record.aimAngle))
  ) {
    return { ok: false, reason: 'Ángulo de apuntado inválido en combate de nave' };
  }
  const aimAngle =
    typeof record.aimAngle === 'number'
      ? normalizeAngleRad(record.aimAngle)
      : undefined;

  const targetWorldX =
    typeof record.targetWorldX === 'number' && Number.isFinite(record.targetWorldX)
      ? clamp(record.targetWorldX, 0, 20000)
      : undefined;

  const targetWorldY =
    typeof record.targetWorldY === 'number' && Number.isFinite(record.targetWorldY)
      ? clamp(record.targetWorldY, 0, 20000)
      : undefined;

  return {
    ok: true,
    data: {
      action: rawAction as ShipCombatActionKind,
      aimAngle,
      targetWorldX,
      targetWorldY,
    },
  };
}

export function validatePilotCombatActionPayload(
  rawPayload: unknown
): ValidationResult<PilotCombatActionPayload> {
  if (
    typeof rawPayload !== 'object' ||
    rawPayload === null ||
    Array.isArray(rawPayload)
  ) {
    return { ok: false, reason: 'Payload de combate de piloto inválido' };
  }
  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return {
      ok: false,
      reason: 'Campos no autorizados en acción de combate de piloto',
    };
  }
  const allowedKeys = Object.keys(record).every(
    (k) =>
      k === 'action' ||
      k === 'slotId' ||
      k === 'slot' ||
      k === 'aimAngle' ||
      k === 'moveX' ||
      k === 'moveY' ||
      k === 'targetId'
  );
  if (!allowedKeys) {
    return {
      ok: false,
      reason: 'Propiedades desconocidas en acción de combate de piloto',
    };
  }
  const action = record.action;
  if (
    typeof action !== 'string' ||
    !VALID_PILOT_COMBAT_ACTIONS.has(action as PilotCombatActionKind)
  ) {
    return { ok: false, reason: 'Acción de combate de piloto desconocida' };
  }

  let slotId: 'SLOT_1' | 'SLOT_2' | 'UNARMED' | undefined;
  if (action === 'SWITCH_SLOT') {
    const rawSlot = record.slotId ?? record.slot;
    if (
      rawSlot !== 'SLOT_1' &&
      rawSlot !== 'SLOT_2' &&
      rawSlot !== 'UNARMED'
    ) {
      return { ok: false, reason: 'Ranura de arma de piloto inválida' };
    }
    slotId = rawSlot;
  }

  let aimAngle: number | undefined;
  if (record.aimAngle !== undefined) {
    if (typeof record.aimAngle !== 'number' || !Number.isFinite(record.aimAngle)) {
      return { ok: false, reason: 'Ángulo de apuntado inválido' };
    }
    aimAngle = normalizeAngleRad(record.aimAngle);
  }

  let moveX: number | undefined;
  let moveY: number | undefined;
  if (record.moveX !== undefined || record.moveY !== undefined) {
    if (
      typeof record.moveX !== 'number' ||
      !Number.isFinite(record.moveX) ||
      typeof record.moveY !== 'number' ||
      !Number.isFinite(record.moveY)
    ) {
      return { ok: false, reason: 'Vector de dirección de esquiva inválido' };
    }
    moveX = clamp(record.moveX, -1, 1);
    moveY = clamp(record.moveY, -1, 1);
  }

  let targetId: string | undefined;
  if (record.targetId !== undefined) {
    if (
      typeof record.targetId !== 'string' ||
      record.targetId.trim().length === 0 ||
      record.targetId.length > 48
    ) {
      return { ok: false, reason: 'ID de objetivo inválido' };
    }
    targetId = record.targetId.trim();
  }

  return {
    ok: true,
    data: {
      action: action as PilotCombatActionKind,
      slotId,
      aimAngle,
      moveX,
      moveY,
      targetId,
    },
  };
}

export function validateSelectEvolutionPayload(
  rawPayload: unknown
): ValidationResult<{ evolutionId: string }> {
  if (typeof rawPayload !== 'object' || rawPayload === null) {
    return { ok: false, reason: 'Payload inválido' };
  }
  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return { ok: false, reason: 'Campos no autorizados en payload' };
  }
  const evolutionId = record.evolutionId;
  if (
    typeof evolutionId !== 'string' ||
    evolutionId.trim().length === 0 ||
    evolutionId.length > 64
  ) {
    return { ok: false, reason: 'ID de evolución inválido' };
  }
  return { ok: true, data: { evolutionId: evolutionId.trim() } };
}

export function validateActivateAuxSkillPayload(
  rawPayload: unknown
): ValidationResult<{ slotKey: 'SLOT_1' | 'SLOT_2' }> {
  if (typeof rawPayload !== 'object' || rawPayload === null) {
    return { ok: false, reason: 'Payload inválido' };
  }
  const slotKey = (rawPayload as Record<string, unknown>).slotKey;
  if (slotKey !== 'SLOT_1' && slotKey !== 'SLOT_2') {
    return { ok: false, reason: 'Ranura auxiliar inválida' };
  }
  return { ok: true, data: { slotKey } };
}

export function validateActivateAbilityPayload(
  rawPayload: unknown
): ValidationResult<{ moveX?: number; moveY?: number }> {
  if (rawPayload === undefined || rawPayload === null) {
    return { ok: true, data: {} };
  }
  if (typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    return { ok: false, reason: 'Payload de habilidad inválido' };
  }
  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return { ok: false, reason: 'Campos no autorizados en payload de habilidad' };
  }
  const keys = Object.keys(record);
  if (!keys.every((k) => k === 'moveX' || k === 'moveY')) {
    return { ok: false, reason: 'Propiedades desconocidas en solicitud de habilidad' };
  }
  let moveX: number | undefined;
  let moveY: number | undefined;
  if (record.moveX !== undefined) {
    if (typeof record.moveX !== 'number' || !Number.isFinite(record.moveX)) {
      return { ok: false, reason: 'Dirección moveX inválida' };
    }
    moveX = Math.max(-1, Math.min(1, record.moveX));
  }
  if (record.moveY !== undefined) {
    if (typeof record.moveY !== 'number' || !Number.isFinite(record.moveY)) {
      return { ok: false, reason: 'Dirección moveY inválida' };
    }
    moveY = Math.max(-1, Math.min(1, record.moveY));
  }
  return { ok: true, data: { moveX, moveY } };
}

export function validateStationRepairPayload(
  rawPayload: unknown
): ValidationResult<{ mode: 'PARTIAL' | 'FULL' }> {
  if (typeof rawPayload !== 'object' || rawPayload === null) {
    return { ok: false, reason: 'Payload inválido' };
  }
  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return { ok: false, reason: 'Campos no autorizados en payload' };
  }
  const mode = record.mode;
  if (mode !== 'PARTIAL' && mode !== 'FULL') {
    return { ok: false, reason: 'Modo de reparación inválido' };
  }
  return { ok: true, data: { mode } };
}

export function validateStationBuySkillPayload(
  rawPayload: unknown
): ValidationResult<{ skillId: string }> {
  if (typeof rawPayload !== 'object' || rawPayload === null) {
    return { ok: false, reason: 'Payload inválido' };
  }
  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return { ok: false, reason: 'Campos no autorizados en payload' };
  }
  const skillId = record.skillId;
  if (
    typeof skillId !== 'string' ||
    skillId.trim().length === 0 ||
    skillId.length > 64
  ) {
    return { ok: false, reason: 'ID de habilidad inválido' };
  }
  return { ok: true, data: { skillId: skillId.trim() } };
}

export function validateEquipAuxSkillPayload(
  rawPayload: unknown
): ValidationResult<{ slotKey: 'SLOT_1' | 'SLOT_2'; skillId: string | null }> {
  if (typeof rawPayload !== 'object' || rawPayload === null) {
    return { ok: false, reason: 'Payload inválido' };
  }
  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return { ok: false, reason: 'Campos no autorizados en payload' };
  }
  const slotKey = record.slotKey;
  const skillId = record.skillId;
  if (slotKey !== 'SLOT_1' && slotKey !== 'SLOT_2') {
    return { ok: false, reason: 'Ranura auxiliar inválida' };
  }
  if (skillId === null) {
    return { ok: true, data: { slotKey, skillId: null } };
  }
  if (
    typeof skillId !== 'string' ||
    skillId.trim().length === 0 ||
    skillId.length > 64
  ) {
    return { ok: false, reason: 'ID de habilidad inválido' };
  }
  return { ok: true, data: { slotKey, skillId: skillId.trim() } };
}

export function validateSetCombatBlockedPayload(
  rawPayload: unknown
): ValidationResult<{ blocked: boolean }> {
  if (typeof rawPayload !== 'object' || rawPayload === null) {
    return { ok: false, reason: 'Payload inválido' };
  }
  const blocked = (rawPayload as Record<string, unknown>).blocked;
  if (typeof blocked !== 'boolean') {
    return { ok: false, reason: 'Valor booleano inválido' };
  }
  return { ok: true, data: { blocked } };
}

export function validateHangarRealignShipPayload(
  rawPayload: unknown
): ValidationResult<{ confirm: boolean }> {
  if (rawPayload === undefined || rawPayload === null) {
    return { ok: true, data: { confirm: true } };
  }
  if (typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    return { ok: false, reason: 'Payload inválido' };
  }
  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return { ok: false, reason: 'Campos no autorizados en solicitud de bahía' };
  }
  const allowedKeys = Object.keys(record).every((k) => k === 'confirm');
  if (!allowedKeys) {
    return { ok: false, reason: 'Propiedades desconocidas en realineación' };
  }
  if (record.confirm !== undefined && typeof record.confirm !== 'boolean') {
    return { ok: false, reason: 'Valor confirm inválido' };
  }
  return { ok: true, data: { confirm: record.confirm !== false } };
}

export function validateWorkshopSetCalibrationPayload(
  rawPayload: unknown
): ValidationResult<{ profileId: ShipCalibrationProfileId }> {
  if (typeof rawPayload !== 'object' || rawPayload === null || Array.isArray(rawPayload)) {
    return { ok: false, reason: 'Payload inválido' };
  }
  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return { ok: false, reason: 'Campos no autorizados en calibración' };
  }
  const allowedKeys = Object.keys(record).every((k) => k === 'profileId');
  if (!allowedKeys) {
    return { ok: false, reason: 'Propiedades desconocidas en calibración' };
  }
  const profileId = record.profileId;
  if (!isValidShipCalibrationProfileId(profileId)) {
    return { ok: false, reason: 'Perfil de calibración inválido' };
  }
  return { ok: true, data: { profileId } };
}

const VALID_DOOR_ID_SET = new Set<string>(
  STATION_INTERIOR_DOORS.map((door) => door.id)
);

const VALID_REACTOR_ACTIONS = new Set<ReactorControlActionType>([
  'STABILIZE_FREE',
  'COOLANT_FLUSH',
  'TOGGLE_SAFE_MODE',
  'ACTIVATE_OVERDRIVE',
]);

const VALID_DOOR_MODES = new Set<SecurityDoorControlMode>([
  'AUTO',
  'OPEN',
  'LOCKED',
]);

const VALID_TURRET_STATES = new Set<SecurityTurretState>([
  'STANDBY',
  'ARMED',
  'OFFLINE',
]);

export function validateReactorSetCircuitPayload(
  rawPayload: unknown
): ValidationResult<{
  circuitId: ReactorCircuitId;
  level: ReactorCircuitLevel;
}> {
  if (
    typeof rawPayload !== 'object' ||
    rawPayload === null ||
    Array.isArray(rawPayload)
  ) {
    return { ok: false, reason: 'Payload de circuito inválido' };
  }
  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return {
      ok: false,
      reason: 'Campos no autorizados en configuración del reactor',
    };
  }
  const allowedKeys = Object.keys(record).every(
    (k) => k === 'circuitId' || k === 'level'
  );
  if (!allowedKeys) {
    return {
      ok: false,
      reason: 'Propiedades desconocidas en configuración del reactor',
    };
  }
  if (!isValidReactorCircuitId(record.circuitId)) {
    return { ok: false, reason: 'Circuito de reactor inválido' };
  }
  if (!isValidReactorCircuitLevel(record.level)) {
    return { ok: false, reason: 'Nivel de circuito fuera de rango (1..4)' };
  }
  return {
    ok: true,
    data: {
      circuitId: record.circuitId,
      level: record.level,
    },
  };
}

export function validateReactorActionPayload(
  rawPayload: unknown
): ValidationResult<{ action: ReactorControlActionType }> {
  if (
    typeof rawPayload !== 'object' ||
    rawPayload === null ||
    Array.isArray(rawPayload)
  ) {
    return { ok: false, reason: 'Payload de acción de reactor inválido' };
  }
  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return { ok: false, reason: 'Campos no autorizados en acción de reactor' };
  }
  const allowedKeys = Object.keys(record).every((k) => k === 'action');
  if (!allowedKeys) {
    return {
      ok: false,
      reason: 'Propiedades desconocidas en acción de reactor',
    };
  }
  if (
    typeof record.action !== 'string' ||
    !VALID_REACTOR_ACTIONS.has(record.action as ReactorControlActionType)
  ) {
    return { ok: false, reason: 'Acción de reactor no reconocida' };
  }
  return {
    ok: true,
    data: { action: record.action as ReactorControlActionType },
  };
}

export function validateSecuritySetDoorPayload(
  rawPayload: unknown
): ValidationResult<{
  doorId: string;
  mode: SecurityDoorControlMode | 'RESET_ALL_DOORS';
}> {
  if (
    typeof rawPayload !== 'object' ||
    rawPayload === null ||
    Array.isArray(rawPayload)
  ) {
    return { ok: false, reason: 'Payload de control de puerta inválido' };
  }
  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return { ok: false, reason: 'Campos no autorizados en control de puerta' };
  }
  const allowedKeys = Object.keys(record).every(
    (k) => k === 'doorId' || k === 'mode'
  );
  if (!allowedKeys) {
    return {
      ok: false,
      reason: 'Propiedades desconocidas en control de puerta',
    };
  }
  const mode = record.mode;
  if (mode === 'RESET_ALL_DOORS') {
    return {
      ok: true,
      data: {
        doorId: typeof record.doorId === 'string' ? record.doorId : 'ALL',
        mode: 'RESET_ALL_DOORS',
      },
    };
  }
  if (
    typeof mode !== 'string' ||
    !VALID_DOOR_MODES.has(mode as SecurityDoorControlMode)
  ) {
    return { ok: false, reason: 'Modo de puerta inválido' };
  }
  if (
    typeof record.doorId !== 'string' ||
    !VALID_DOOR_ID_SET.has(record.doorId)
  ) {
    return { ok: false, reason: 'Identificador de puerta desconocido' };
  }
  return {
    ok: true,
    data: {
      doorId: record.doorId,
      mode: mode as SecurityDoorControlMode,
    },
  };
}

export function validateSecuritySetSystemPayload(
  rawPayload: unknown
): ValidationResult<{
  systemKind: 'CAMERA' | 'TURRET' | 'ALARM';
  targetId?: SecurityCameraId | SecurityTurretId;
  cameraActive?: boolean;
  turretState?: SecurityTurretState;
  alarmLevel?: SecurityAlarmLevel;
}> {
  if (
    typeof rawPayload !== 'object' ||
    rawPayload === null ||
    Array.isArray(rawPayload)
  ) {
    return { ok: false, reason: 'Payload de sistema de seguridad inválido' };
  }
  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return {
      ok: false,
      reason: 'Campos no autorizados en sistema de seguridad',
    };
  }
  const allowedKeys = Object.keys(record).every(
    (k) =>
      k === 'systemKind' ||
      k === 'targetId' ||
      k === 'cameraActive' ||
      k === 'turretState' ||
      k === 'alarmLevel'
  );
  if (!allowedKeys) {
    return {
      ok: false,
      reason: 'Propiedades desconocidas en sistema de seguridad',
    };
  }

  const systemKind = record.systemKind;
  if (systemKind === 'CAMERA') {
    if (!isValidSecurityCameraId(record.targetId)) {
      return { ok: false, reason: 'Identificador de cámara inválido' };
    }
    if (typeof record.cameraActive !== 'boolean') {
      return { ok: false, reason: 'Estado de cámara inválido' };
    }
    return {
      ok: true,
      data: {
        systemKind: 'CAMERA',
        targetId: record.targetId,
        cameraActive: record.cameraActive,
      },
    };
  }

  if (systemKind === 'TURRET') {
    if (!isValidSecurityTurretId(record.targetId)) {
      return { ok: false, reason: 'Identificador de torreta inválido' };
    }
    if (
      typeof record.turretState !== 'string' ||
      !VALID_TURRET_STATES.has(record.turretState as SecurityTurretState)
    ) {
      return { ok: false, reason: 'Estado de torreta inválido' };
    }
    return {
      ok: true,
      data: {
        systemKind: 'TURRET',
        targetId: record.targetId,
        turretState: record.turretState as SecurityTurretState,
      },
    };
  }

  if (systemKind === 'ALARM') {
    if (!isValidSecurityAlarmLevel(record.alarmLevel)) {
      return { ok: false, reason: 'Nivel de alarma inválido' };
    }
    return {
      ok: true,
      data: {
        systemKind: 'ALARM',
        alarmLevel: record.alarmLevel,
      },
    };
  }

  return { ok: false, reason: 'Tipo de sistema de seguridad inválido' };
}

export function validateInfirmaryActionPayload(
  rawPayload: unknown
): ValidationResult<InfirmaryActionPayload> {
  if (
    typeof rawPayload !== 'object' ||
    rawPayload === null ||
    Array.isArray(rawPayload)
  ) {
    return { ok: false, reason: 'Payload de Enfermería inválido' };
  }
  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return {
      ok: false,
      reason: 'Campos no autorizados en solicitud de Enfermería',
    };
  }
  const allowedKeys = Object.keys(record).every(
    (k) =>
      k === 'action' ||
      k === 'podId' ||
      k === 'podInService' ||
      k === 'emergencyProtocolId'
  );
  if (!allowedKeys) {
    return {
      ok: false,
      reason: 'Propiedades desconocidas en solicitud de Enfermería',
    };
  }

  const action = record.action;
  if (action === 'ENTER_POD') {
    if (!isValidMedicalPodId(record.podId)) {
      return { ok: false, reason: 'Identificador de cápsula médica inválido' };
    }
    return {
      ok: true,
      data: {
        action: 'ENTER_POD',
        podId: record.podId as MedicalPodId,
      },
    };
  }

  if (
    action === 'LEAVE_POD' ||
    action === 'BUY_MEDKIT' ||
    action === 'USE_MEDKIT' ||
    action === 'APPLY_CLINICAL_SUPPLY'
  ) {
    return {
      ok: true,
      data: { action },
    };
  }

  if (action === 'SET_POD_SERVICE') {
    if (!isValidMedicalPodId(record.podId)) {
      return { ok: false, reason: 'Identificador de cápsula médica inválido' };
    }
    if (typeof record.podInService !== 'boolean') {
      return { ok: false, reason: 'Estado de servicio de cápsula inválido' };
    }
    return {
      ok: true,
      data: {
        action: 'SET_POD_SERVICE',
        podId: record.podId as MedicalPodId,
        podInService: record.podInService,
      },
    };
  }

  if (action === 'SET_EMERGENCY_PROTOCOL') {
    if (!isValidMedicalEmergencyProtocolId(record.emergencyProtocolId)) {
      return {
        ok: false,
        reason: 'Protocolo médico de emergencia desconocido',
      };
    }
    return {
      ok: true,
      data: {
        action: 'SET_EMERGENCY_PROTOCOL',
        emergencyProtocolId:
          record.emergencyProtocolId as MedicalEmergencyProtocolId,
      },
    };
  }

  return { ok: false, reason: 'Acción de Enfermería desconocida' };
}

export function validateArsenalActionPayload(
  rawPayload: unknown
): ValidationResult<ArsenalActionPayload> {
  if (
    typeof rawPayload !== 'object' ||
    rawPayload === null ||
    Array.isArray(rawPayload)
  ) {
    return { ok: false, reason: 'Payload de Arsenal inválido' };
  }
  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return {
      ok: false,
      reason: 'Campos no autorizados en solicitud de Arsenal',
    };
  }
  const allowedKeys = Object.keys(record).every(
    (k) =>
      k === 'action' ||
      k === 'itemId' ||
      k === 'category' ||
      k === 'unequipSlot' ||
      k === 'ammoType' ||
      k === 'ammoReserve' ||
      k === 'profileSlotId'
  );
  if (!allowedKeys) {
    return {
      ok: false,
      reason: 'Propiedades desconocidas en solicitud de Arsenal',
    };
  }

  const action = record.action;
  if (action === 'UNLOCK_EQUIPMENT' || action === 'EQUIP_ITEM') {
    if (!isValidPilotEquipmentItemId(record.itemId)) {
      return {
        ok: false,
        reason: 'Identificador de equipamiento personal desconocido',
      };
    }
    if (
      record.category !== undefined &&
      record.category !== 'WEAPON' &&
      record.category !== 'MELEE' &&
      record.category !== 'SHIELD' &&
      record.category !== 'UTILITY'
    ) {
      return { ok: false, reason: 'Categoría de equipamiento inválida' };
    }
    return {
      ok: true,
      data: {
        action,
        itemId: record.itemId as PilotEquipmentItemId,
        category: record.category as PilotEquipmentCategory | undefined,
      },
    };
  }

  if (action === 'UNEQUIP_SLOT') {
    const resolvedCategory =
      record.unequipSlot === 'SLOT_1'
        ? 'WEAPON'
        : record.unequipSlot === 'SLOT_2'
          ? 'MELEE'
          : record.category;
    if (resolvedCategory !== 'WEAPON' && resolvedCategory !== 'MELEE') {
      return { ok: false, reason: 'Ranura de equipamiento inválida para desequipar' };
    }
    return {
      ok: true,
      data: {
        action: 'UNEQUIP_SLOT',
        category: resolvedCategory,
        unequipSlot:
          resolvedCategory === 'WEAPON' ? 'SLOT_1' : 'SLOT_2',
      },
    };
  }

  if (action === 'REFILL_AMMO') {
    return {
      ok: true,
      data: {
        action: 'REFILL_AMMO',
      },
    };
  }

  if (action === 'CONFIGURE_AMMO') {
    if (!isValidPilotAmmoTypeId(record.ammoType)) {
      return { ok: false, reason: 'Tipo de munición configurado inválido' };
    }
    const spec = PILOT_AMMO_TYPES_CATALOG.find((a) => a.id === record.ammoType);
    const maxRes = spec?.maxReserveCount ?? 180;
    const rawReserve =
      typeof record.ammoReserve === 'number' && Number.isFinite(record.ammoReserve)
        ? Math.round(clamp(record.ammoReserve, 15, maxRes))
        : (spec?.defaultReserveCount ?? 120);
    return {
      ok: true,
      data: {
        action: 'CONFIGURE_AMMO',
        ammoType: record.ammoType as PilotAmmoTypeId,
        ammoReserve: rawReserve,
      },
    };
  }

  if (action === 'SAVE_PROFILE' || action === 'LOAD_PROFILE') {
    if (!isValidPilotLoadoutProfileSlotId(record.profileSlotId)) {
      return { ok: false, reason: 'Ranura de perfil de Arsenal inválida' };
    }
    return {
      ok: true,
      data: {
        action,
        profileSlotId: record.profileSlotId as PilotLoadoutProfileSlotId,
      },
    };
  }

  return { ok: false, reason: 'Acción de Arsenal desconocida' };
}

export function validateLaboratoryActionPayload(
  rawPayload: unknown
): ValidationResult<LaboratoryActionPayload> {
  if (
    typeof rawPayload !== 'object' ||
    rawPayload === null ||
    Array.isArray(rawPayload)
  ) {
    return { ok: false, reason: 'Payload de Laboratorio inválido' };
  }
  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return {
      ok: false,
      reason: 'Campos no autorizados en solicitud de Laboratorio',
    };
  }
  const allowedKeys = Object.keys(record).every(
    (k) =>
      k === 'action' ||
      k === 'sampleId' ||
      k === 'researchId' ||
      k === 'coopProjectId'
  );
  if (!allowedKeys) {
    return {
      ok: false,
      reason: 'Propiedades desconocidas en solicitud de Laboratorio',
    };
  }

  const action = record.action;
  if (action === 'SYNTHESIZE_SAMPLE' || action === 'ANALYZE_SAMPLE') {
    if (!isValidLabSampleId(record.sampleId)) {
      return {
        ok: false,
        reason: 'Identificador de muestra científica inválido',
      };
    }
    return {
      ok: true,
      data: {
        action,
        sampleId: record.sampleId as LabSampleId,
      },
    };
  }

  if (action === 'START_RESEARCH' || action === 'ADVANCE_RESEARCH') {
    if (!isValidResearchNodeId(record.researchId)) {
      return {
        ok: false,
        reason: 'Identificador de investigación científica inválido',
      };
    }
    return {
      ok: true,
      data: {
        action,
        researchId: record.researchId as ResearchNodeId,
      },
    };
  }

  if (action === 'CONTRIBUTE_COOP_PROJECT') {
    if (!isValidCoopResearchProjectId(record.coopProjectId)) {
      return {
        ok: false,
        reason: 'Identificador de proyecto cooperativo inválido',
      };
    }
    return {
      ok: true,
      data: {
        action: 'CONTRIBUTE_COOP_PROJECT',
        coopProjectId: record.coopProjectId as CoopResearchProjectId,
      },
    };
  }

  return { ok: false, reason: 'Acción de Laboratorio desconocida' };
}

export function validateCommunicationsActionPayload(
  rawPayload: unknown
): ValidationResult<CommunicationsActionPayload> {
  if (
    typeof rawPayload !== 'object' ||
    rawPayload === null ||
    Array.isArray(rawPayload)
  ) {
    return { ok: false, reason: 'Payload de Comunicaciones inválido' };
  }
  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return {
      ok: false,
      reason: 'Campos no autorizados en solicitud de Comunicaciones',
    };
  }
  const allowedKeys = Object.keys(record).every(
    (k) =>
      k === 'action' ||
      k === 'sectorId' ||
      k === 'anomalyId' ||
      k === 'pingId'
  );
  if (!allowedKeys) {
    return {
      ok: false,
      reason: 'Propiedades desconocidas en solicitud de Comunicaciones',
    };
  }

  const action = record.action;
  if (action === 'SCAN_SECTOR') {
    if (!isValidStationScanSectorId(record.sectorId)) {
      return { ok: false, reason: 'Sector de escaneo desconocido' };
    }
    return {
      ok: true,
      data: {
        action: 'SCAN_SECTOR',
        sectorId: record.sectorId as StationScanSectorId,
      },
    };
  }

  if (action === 'SCAN_ANOMALY') {
    if (!isValidStationAnomalySignalId(record.anomalyId)) {
      return {
        ok: false,
        reason: 'Identificador de señal o anomalía desconocido',
      };
    }
    return {
      ok: true,
      data: {
        action: 'SCAN_ANOMALY',
        anomalyId: record.anomalyId as StationAnomalySignalId,
      },
    };
  }

  if (action === 'SEND_TACTICAL_PING') {
    if (!isValidTacticalPingId(record.pingId)) {
      return { ok: false, reason: 'Mensaje táctico predefinido desconocido' };
    }
    return {
      ok: true,
      data: {
        action: 'SEND_TACTICAL_PING',
        pingId: record.pingId as TacticalPingId,
      },
    };
  }

  return { ok: false, reason: 'Acción de Comunicaciones desconocida' };
}

export function validateOperationsActionPayload(
  rawPayload: unknown
): ValidationResult<OperationsActionPayload> {
  if (
    typeof rawPayload !== 'object' ||
    rawPayload === null ||
    Array.isArray(rawPayload)
  ) {
    return { ok: false, reason: 'Payload de Centro de Operaciones inválido' };
  }
  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return {
      ok: false,
      reason: 'Campos no autorizados en solicitud de Centro de Operaciones',
    };
  }
  const allowedKeys = Object.keys(record).every(
    (k) => k === 'action' || k === 'missionId' || k === 'directiveId'
  );
  if (!allowedKeys) {
    return {
      ok: false,
      reason: 'Propiedades desconocidas en solicitud de Centro de Operaciones',
    };
  }

  const action = record.action;
  if (
    action === 'START_MISSION' ||
    action === 'ADVANCE_MISSION_OBJECTIVE' ||
    action === 'CLAIM_MISSION_REWARD'
  ) {
    if (!isValidStationMissionId(record.missionId)) {
      return {
        ok: false,
        reason: 'Identificador de misión operativa desconocido',
      };
    }
    return {
      ok: true,
      data: {
        action,
        missionId: record.missionId as StationMissionId,
      },
    };
  }

  if (action === 'SET_HOST_DIRECTIVE') {
    if (!isValidHostOperationDirectiveId(record.directiveId)) {
      return {
        ok: false,
        reason: 'Directiva operativa del anfitrión desconocida',
      };
    }
    return {
      ok: true,
      data: {
        action: 'SET_HOST_DIRECTIVE',
        directiveId: record.directiveId as HostOperationDirectiveId,
      },
    };
  }

  return { ok: false, reason: 'Acción de Centro de Operaciones desconocida' };
}

const VALID_INVASION_ACTIONS = new Set<InvasionActionKind>([
  'SET_INTENSITY',
  'TRIGGER_INVASION',
  'REPAIR_SYSTEM',
  'REPAIR_BREACH',
  'RESOLVE_SABOTAGE',
  'DISARM_DEVICE',
  'CONTRIBUTE_OBJECTIVE',
  'EMERGENCY_RECOVERY',
]);

export function validateInvasionActionPayload(
  rawPayload: unknown
): ValidationResult<InvasionActionPayload> {
  if (
    typeof rawPayload !== 'object' ||
    rawPayload === null ||
    Array.isArray(rawPayload)
  ) {
    return { ok: false, reason: 'Payload de invasión inválido' };
  }
  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return {
      ok: false,
      reason: 'Campos no autorizados en acción de invasión/defensa',
    };
  }
  const allowedKeys = Object.keys(record).every(
    (k) =>
      k === 'action' ||
      k === 'intensity' ||
      k === 'targetId' ||
      k === 'breachId' ||
      k === 'sabotageId' ||
      k === 'deviceId' ||
      k === 'objectiveId' ||
      k === 'useResources'
  );
  if (!allowedKeys) {
    return {
      ok: false,
      reason: 'Propiedades desconocidas en acción de invasión/defensa',
    };
  }

  const action = record.action;
  if (
    typeof action !== 'string' ||
    !VALID_INVASION_ACTIONS.has(action as InvasionActionKind)
  ) {
    return { ok: false, reason: 'Acción de invasión/defensa desconocida' };
  }

  const cleanId = (v: unknown): string | undefined => {
    if (typeof v !== 'string') return undefined;
    const t = v.trim();
    return t.length > 0 && t.length <= 64 ? t : undefined;
  };

  if (action === 'SET_INTENSITY') {
    if (!isValidInvasionIntensity(record.intensity)) {
      return { ok: false, reason: 'Intensidad de invasión inválida' };
    }
    return {
      ok: true,
      data: { action: 'SET_INTENSITY', intensity: record.intensity },
    };
  }

  if (action === 'TRIGGER_INVASION') {
    const intensity =
      record.intensity !== undefined
        ? isValidInvasionIntensity(record.intensity)
          ? record.intensity
          : null
        : undefined;
    if (intensity === null) {
      return { ok: false, reason: 'Intensidad de invasión inválida' };
    }
    return {
      ok: true,
      data: { action: 'TRIGGER_INVASION', intensity },
    };
  }

  if (action === 'REPAIR_SYSTEM') {
    const targetId = cleanId(record.targetId);
    if (!targetId) {
      return { ok: false, reason: 'Identificador de sistema dañado requerido' };
    }
    return {
      ok: true,
      data: {
        action: 'REPAIR_SYSTEM',
        targetId,
        useResources: record.useResources !== false,
      },
    };
  }

  if (action === 'REPAIR_BREACH') {
    const breachId = cleanId(record.breachId ?? record.targetId);
    if (!breachId) {
      return { ok: false, reason: 'Identificador de brecha requerido' };
    }
    return {
      ok: true,
      data: {
        action: 'REPAIR_BREACH',
        breachId,
        useResources: record.useResources !== false,
      },
    };
  }

  if (action === 'RESOLVE_SABOTAGE') {
    const sabotageId = cleanId(record.sabotageId ?? record.targetId);
    if (!sabotageId) {
      return { ok: false, reason: 'Identificador de sabotaje requerido' };
    }
    return {
      ok: true,
      data: {
        action: 'RESOLVE_SABOTAGE',
        sabotageId,
        useResources: record.useResources !== false,
      },
    };
  }

  if (action === 'DISARM_DEVICE') {
    const deviceId = cleanId(record.deviceId ?? record.targetId);
    if (!deviceId) {
      return { ok: false, reason: 'Identificador de dispositivo requerido' };
    }
    return {
      ok: true,
      data: { action: 'DISARM_DEVICE', deviceId },
    };
  }

  if (action === 'CONTRIBUTE_OBJECTIVE') {
    const objectiveId = cleanId(record.objectiveId ?? record.targetId);
    if (!objectiveId) {
      return { ok: false, reason: 'Identificador de objetivo requerido' };
    }
    return {
      ok: true,
      data: { action: 'CONTRIBUTE_OBJECTIVE', objectiveId },
    };
  }

  return {
    ok: true,
    data: { action: 'EMERGENCY_RECOVERY' },
  };
}

const VALID_MISSION_PROGRESSION_ACTIONS = new Set<MissionProgressionActionKind>([
  'ACTIVATE_MISSION',
  'ABANDON_MISSION',
  'TRACK_MISSION',
  'CLAIM_MISSION_REWARD',
  'START_OPERATION',
  'VERIFY_OPERATION_PHASE',
  'CLAIM_OPERATION_REWARD',
  'ACTIVATE_CONTRACT',
  'CLAIM_CONTRACT_REWARD',
  'EQUIP_UNLOCK',
  'REFRESH_CONTRACTS',
]);

export function validateMissionProgressionActionPayload(
  rawPayload: unknown
): ValidationResult<MissionProgressionActionPayload> {
  if (
    typeof rawPayload !== 'object' ||
    rawPayload === null ||
    Array.isArray(rawPayload)
  ) {
    return { ok: false, reason: 'Payload de misiones y progresión inválido' };
  }
  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return {
      ok: false,
      reason: 'Campos no autorizados en solicitud de misiones y progresión',
    };
  }
  const allowedKeys = Object.keys(record).every(
    (k) =>
      k === 'action' ||
      k === 'missionId' ||
      k === 'operationId' ||
      k === 'contractId' ||
      k === 'unlockId' ||
      k === 'unlockKind'
  );
  if (!allowedKeys) {
    return {
      ok: false,
      reason: 'Propiedades desconocidas en solicitud de misiones y progresión',
    };
  }

  const action = record.action;
  if (
    typeof action !== 'string' ||
    !VALID_MISSION_PROGRESSION_ACTIONS.has(action as MissionProgressionActionKind)
  ) {
    return { ok: false, reason: 'Acción de misiones y progresión desconocida' };
  }

  if (
    action === 'ACTIVATE_MISSION' ||
    action === 'ABANDON_MISSION' ||
    action === 'TRACK_MISSION' ||
    action === 'CLAIM_MISSION_REWARD'
  ) {
    if (action === 'TRACK_MISSION' && record.missionId === '') {
      return { ok: true, data: { action: 'TRACK_MISSION', missionId: '' } };
    }
    if (!isValidStage54MissionId(record.missionId)) {
      return { ok: false, reason: 'Identificador de misión desconocido' };
    }
    return {
      ok: true,
      data: {
        action,
        missionId: record.missionId,
      },
    };
  }

  if (action === 'START_OPERATION') {
    if (!isValidStationOperationId(record.operationId)) {
      return { ok: false, reason: 'Identificador de operación desconocido' };
    }
    return {
      ok: true,
      data: {
        action: 'START_OPERATION',
        operationId: record.operationId,
      },
    };
  }

  if (
    action === 'VERIFY_OPERATION_PHASE' ||
    action === 'CLAIM_OPERATION_REWARD'
  ) {
    const operationId =
      record.operationId !== undefined
        ? isValidStationOperationId(record.operationId)
          ? record.operationId
          : null
        : undefined;
    if (operationId === null) {
      return { ok: false, reason: 'Identificador de operación inválido' };
    }
    return {
      ok: true,
      data: { action, operationId },
    };
  }

  if (action === 'ACTIVATE_CONTRACT' || action === 'CLAIM_CONTRACT_REWARD') {
    if (
      typeof record.contractId !== 'string' ||
      !Object.prototype.hasOwnProperty.call(
        CONTRACT_TEMPLATE_BY_ID,
        record.contractId
      )
    ) {
      return { ok: false, reason: 'Identificador de contrato desconocido' };
    }
    return {
      ok: true,
      data: {
        action,
        contractId: record.contractId,
      },
    };
  }

  if (action === 'EQUIP_UNLOCK') {
    const unlockKind = record.unlockKind;
    if (
      unlockKind !== 'COSMETIC' &&
      unlockKind !== 'BADGE' &&
      unlockKind !== 'TITLE' &&
      unlockKind !== 'VISUAL_DESIGN'
    ) {
      return { ok: false, reason: 'Tipo de desbloqueo inválido' };
    }
    if (record.unlockId === '') {
      return {
        ok: true,
        data: { action: 'EQUIP_UNLOCK', unlockId: '', unlockKind },
      };
    }
    if (
      typeof record.unlockId !== 'string' ||
      !Object.prototype.hasOwnProperty.call(AEGIS_UNLOCK_BY_ID, record.unlockId)
    ) {
      return { ok: false, reason: 'Identificador de desbloqueo desconocido' };
    }
    return {
      ok: true,
      data: {
        action: 'EQUIP_UNLOCK',
        unlockId: record.unlockId,
        unlockKind,
      },
    };
  }

  return {
    ok: true,
    data: { action: 'REFRESH_CONTRACTS' },
  };
}

const VALID_CAMPAIGN_ACTIONS = new Set<CampaignActionKind>([
  'OPEN_HANGAR_DOOR',
  'REPAIR_ACCESS_POINT',
  'UPGRADE_ACCESS_POINT',
]);

/**
 * Valida estrictamente solicitudes de campaña online (abrir puerta del hangar con llave,
 * reparar o mejorar puntos de acceso). Rechaza cualquier campo manipulado (llaves, fases, bajas).
 */
export function validateCampaignActionPayload(
  rawPayload: unknown
): ValidationResult<CampaignActionPayload> {
  if (
    typeof rawPayload !== 'object' ||
    rawPayload === null ||
    Array.isArray(rawPayload)
  ) {
    return { ok: false, reason: 'Payload de campaña inválido' };
  }

  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return {
      ok: false,
      reason: 'Campos no autorizados en solicitud de campaña',
    };
  }

  const allowedKeys = Object.keys(record).every(
    (k) => k === 'action' || k === 'accessPointId'
  );
  if (!allowedKeys) {
    return {
      ok: false,
      reason: 'Propiedades no permitidas en solicitud de campaña',
    };
  }

  const action = record.action;
  if (
    typeof action !== 'string' ||
    !VALID_CAMPAIGN_ACTIONS.has(action as CampaignActionKind)
  ) {
    return { ok: false, reason: 'Acción de campaña desconocida' };
  }

  if (action === 'OPEN_HANGAR_DOOR') {
    if (record.accessPointId !== undefined) {
      return { ok: false, reason: 'Propiedad innecesaria en OPEN_HANGAR_DOOR' };
    }
    return { ok: true, data: { action: 'OPEN_HANGAR_DOOR' } };
  }

  if (
    typeof record.accessPointId !== 'string' ||
    !Object.prototype.hasOwnProperty.call(
      CAMPAIGN_ACCESS_POINT_BY_ID,
      record.accessPointId
    )
  ) {
    return { ok: false, reason: 'Punto de acceso de campaña desconocido' };
  }

  return {
    ok: true,
    data: {
      action: action as CampaignActionKind,
      accessPointId: record.accessPointId,
    },
  };
}

const MECA_PRESET_ID_REGEX = /^[a-zA-Z0-9_-]{1,48}$/;

/**
 * MECA UNION Fase 6 — Valida estrictamente la intención del cliente de equipar
 * un preset guardado o regresar a Modo Clásico (`presetId: null`).
 * Rechaza cualquier campo adicional (estadísticas, ranuras, propiedad, precios, daño).
 */
export function validateMecaEquipPresetPayload(
  rawPayload: unknown
): ValidationResult<MecaEquipPresetPayload> {
  if (
    typeof rawPayload !== 'object' ||
    rawPayload === null ||
    Array.isArray(rawPayload)
  ) {
    return { ok: false, reason: 'Payload MECA inválido' };
  }

  const record = rawPayload as Record<string, unknown>;
  if (hasForbiddenTamperKeys(record)) {
    return { ok: false, reason: 'Campos manipulados no autorizados en solicitud MECA' };
  }

  const keys = Object.keys(record);
  if (keys.length !== 1 || keys[0] !== 'presetId') {
    return {
      ok: false,
      reason: 'Solo se permite el campo presetId en solicitudes de equipamiento MECA',
    };
  }

  const rawPresetId = record.presetId;
  if (rawPresetId === null) {
    return { ok: true, data: { presetId: null } };
  }

  if (typeof rawPresetId !== 'string') {
    return { ok: false, reason: 'Identificador de diseño MECA inválido' };
  }

  const trimmed = rawPresetId.trim();
  if (trimmed.length === 0) {
    return { ok: true, data: { presetId: null } };
  }

  if (!MECA_PRESET_ID_REGEX.test(trimmed)) {
    return { ok: false, reason: 'Formato de identificador de diseño MECA inválido' };
  }

  return { ok: true, data: { presetId: trimmed } };
}

/**
 * Limitador de frecuencia simple en ventana deslizante de 1 segundo por cliente/IP.
 */
export class SlidingWindowRateLimiter {
  private readonly maxPerWindow: number;
  private readonly windowMs: number;
  private readonly timestampsByKey = new Map<string, number[]>();

  constructor(maxPerWindow: number, windowMs: number = 1000) {
    this.maxPerWindow = maxPerWindow;
    this.windowMs = windowMs;
  }

  public allow(key: string, nowMs: number = Date.now()): boolean {
    const cutoff = nowMs - this.windowMs;
    const existing = this.timestampsByKey.get(key);
    if (!existing) {
      this.timestampsByKey.set(key, [nowMs]);
      return true;
    }

    let firstValidIdx = 0;
    while (firstValidIdx < existing.length && existing[firstValidIdx] < cutoff) {
      firstValidIdx += 1;
    }
    if (firstValidIdx > 0) {
      existing.splice(0, firstValidIdx);
    }

    if (existing.length >= this.maxPerWindow) {
      return false;
    }

    existing.push(nowMs);
    return true;
  }

  public remove(key: string): void {
    this.timestampsByKey.delete(key);
  }

  public clear(): void {
    this.timestampsByKey.clear();
  }
}
