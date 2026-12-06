import { clamp } from '../../shared/math/GeometryMath';
import { normalizeAngleRad } from '../../shared/math/PlayerPhysicsMath';
import {
  Phase1PlayerInputPayload,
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
  const evolutionId = (rawPayload as Record<string, unknown>).evolutionId;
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
  const mode = (rawPayload as Record<string, unknown>).mode;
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
  const skillId = (rawPayload as Record<string, unknown>).skillId;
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
