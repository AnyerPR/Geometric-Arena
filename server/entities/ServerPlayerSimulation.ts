import { ARENA_CONFIG } from '../../shared/config/ArenaConfig';
import { PLAYER_BASE_CONFIG } from '../../shared/config/PlayerConfig';
import { SAFE_ZONE_CONFIG } from '../../shared/config/SafeZoneConfig';
import {
  stepTankMovement,
  TankMotionInput,
  TankPhysicsWorldParams,
} from '../../shared/math/PlayerPhysicsMath';
import { Phase1PlayerInputPayload } from '../../shared/protocol/GameProtocol';
import { PlayerSchema } from '../schema/ArenaRoomState';
import { getEvolutionDefinition } from './ServerPlayerProgression';

export interface ServerPlayerInputState {
  moveX: number;
  moveY: number;
  aimAngle: number;
  isPrimaryFirePressed: boolean;
  lastSeq: number;
  lastUpdatedAtMs: number;
}

/**
 * Calcula una posición inicial distribuida en anillo dentro de la Zona Segura
 * para que ningún jugador aparezca superpuesto sobre otro al iniciar la partida.
 */
export function computeSafeZoneSpawnPosition(
  slotIndex: number,
  totalSlots: number,
  ringRadiusPx: number
): { x: number; y: number; initialAngle: number } {
  const safeTotal = Math.max(1, totalSlots);
  if (safeTotal === 1) {
    return {
      x: SAFE_ZONE_CONFIG.centerX,
      y: SAFE_ZONE_CONFIG.centerY,
      initialAngle: 0,
    };
  }

  const angle = (slotIndex * Math.PI * 2) / safeTotal - Math.PI / 2;
  return {
    x: Math.round(SAFE_ZONE_CONFIG.centerX + Math.cos(angle) * ringRadiusPx),
    y: Math.round(SAFE_ZONE_CONFIG.centerY + Math.sin(angle) * ringRadiusPx),
    initialAngle: angle,
  };
}

/**
 * Gestor autoritativo de entradas y simulación física 2D de los jugadores de una sala.
 * 100% libre de Phaser: reutiliza shared/math/PlayerPhysicsMath y las estadísticas
 * reales de la evolución y multiplicadores activos de cada jugador.
 */
export class ServerPlayerSimulation {
  private readonly inputsBySessionId = new Map<string, ServerPlayerInputState>();

  public registerPlayer(sessionId: string, initialAimAngle: number = 0): void {
    this.inputsBySessionId.set(sessionId, {
      moveX: 0,
      moveY: 0,
      aimAngle: initialAimAngle,
      isPrimaryFirePressed: false,
      lastSeq: 0,
      lastUpdatedAtMs: Date.now(),
    });
  }

  public removePlayer(sessionId: string): void {
    this.inputsBySessionId.delete(sessionId);
  }

  public clearInput(sessionId: string): void {
    const existing = this.inputsBySessionId.get(sessionId);
    if (!existing) return;
    existing.moveX = 0;
    existing.moveY = 0;
    existing.isPrimaryFirePressed = false;
  }

  public isPrimaryFirePressed(sessionId: string): boolean {
    const existing = this.inputsBySessionId.get(sessionId);
    return Boolean(existing?.isPrimaryFirePressed);
  }

  public recordInput(
    sessionId: string,
    payload: Phase1PlayerInputPayload,
    nowMs: number = Date.now()
  ): void {
    const existing = this.inputsBySessionId.get(sessionId);
    if (!existing) return;

    // Ignorar paquetes desordenados más antiguos que el último procesado
    if (payload.seq < existing.lastSeq) {
      return;
    }

    existing.moveX = payload.moveX;
    existing.moveY = payload.moveY;
    existing.aimAngle = payload.aimAngle;
    existing.isPrimaryFirePressed = payload.isPrimaryFirePressed === true;
    existing.lastSeq = payload.seq;
    existing.lastUpdatedAtMs = nowMs;
  }

  public stepPlayer(player: PlayerSchema, deltaMs: number): void {
    const input = this.inputsBySessionId.get(player.sessionId);

    const canAct = player.connected && !player.isDefeated && !player.combatBlocked;
    if (!canAct) {
      player.vx = 0;
      player.vy = 0;
      if (input) {
        player.lastProcessedSeq = input.lastSeq;
      }
      return;
    }

    const motionInput: TankMotionInput = input
      ? {
          moveX: input.moveX,
          moveY: input.moveY,
          aimAngle: input.aimAngle,
        }
      : {
          moveX: 0,
          moveY: 0,
          aimAngle: player.aimAngle,
        };

    const evo = getEvolutionDefinition(player.currentEvolutionId);
    const speedMultiplier = Math.max(
      0.5,
      (player.effectiveSpeedMultiplier || 1) *
        (player.economy?.activeAuxSpeedMultiplier || 1)
    );
    const physicsParams: TankPhysicsWorldParams = {
      movement: {
        maxSpeed: Math.round(evo.movement.maxSpeed * speedMultiplier),
        acceleration: Math.round(evo.movement.acceleration * speedMultiplier),
        drag: evo.movement.drag,
        hullTurnLerp: evo.movement.hullTurnLerp,
      },
      aimTurnLerp: PLAYER_BASE_CONFIG.aimTurnLerp,
      hullRadius: evo.hull.radius,
      worldWidth: ARENA_CONFIG.worldWidth,
      worldHeight: ARENA_CONFIG.worldHeight,
    };

    const next = stepTankMovement(
      {
        x: player.x,
        y: player.y,
        vx: player.vx,
        vy: player.vy,
        hullRotation: player.hullRotation,
        aimAngle: player.aimAngle,
      },
      motionInput,
      deltaMs,
      physicsParams
    );

    // Cuantizar ligeramente para ahorrar ancho de banda de parches binarios sin perder suavidad
    player.x = Math.round(next.x * 100) / 100;
    player.y = Math.round(next.y * 100) / 100;
    player.vx = Math.round(next.vx * 100) / 100;
    player.vy = Math.round(next.vy * 100) / 100;
    player.hullRotation = Math.round(next.hullRotation * 10000) / 10000;
    player.aimAngle = Math.round(next.aimAngle * 10000) / 10000;

    if (input) {
      player.lastProcessedSeq = input.lastSeq;
    }
  }

  public clear(): void {
    this.inputsBySessionId.clear();
  }
}
