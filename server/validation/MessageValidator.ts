import { clamp } from '../../shared/math/GeometryMath';
import { normalizeAngleRad } from '../../shared/math/PlayerPhysicsMath';
import {
  isValidReactorCircuitId,
  isValidReactorCircuitLevel,
  isValidSecurityAlarmLevel,
  isValidSecurityCameraId,
  isValidSecurityTurretId,
  isValidShipCalibrationProfileId,
  STATION_INTERIOR_DOORS,
  type ReactorCircuitId,
  type ReactorCircuitLevel,
  type SecurityAlarmLevel,
  type SecurityCameraId,
  type SecurityDoorControlMode,
  type SecurityTurretId,
  type SecurityTurretState,
  type ShipCalibrationProfileId,
} from '../../shared/config/SpaceStationConfig';
import {
  Phase1PlayerInputPayload,
  type ReactorControlActionType,
  sanitizePlayerName,
} from '../../shared/protocol/GameProtocol';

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
  'bayIndex',
  'assignedBayIndex',
  'hp',
  'currentHp',
  'maxHp',
  'shipCurrentHp',
  'shipMaxHp',
  'modules',
  'parts',
  'cost',
  'temperature',
  'reactorTemperatureC',
  'capacity',
  'reactorCapacityMw',
  'reserve',
  'reactorReserveMw',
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
 * Nunca acepta coordenadas de posición (x, y) enviadas por el cliente.
 */
export function validatePlayerInputPayload(
  rawPayload: unknown
): ValidationResult<Phase1PlayerInputPayload> {
  if (typeof rawPayload !== 'object' || rawPayload === null) {
    return { ok: false, reason: 'Payload inválido' };
  }

  const record = rawPayload as Record<string, unknown>;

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

  const rawFire = record.isPrimaryFirePressed;

  return {
    ok: true,
    data: {
      seq: Math.floor(rawSeq),
      moveX: clamp(rawMoveX, -1, 1),
      moveY: clamp(rawMoveY, -1, 1),
      aimAngle: normalizeAngleRad(rawAimAngle),
      isPrimaryFirePressed: rawFire === true,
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
