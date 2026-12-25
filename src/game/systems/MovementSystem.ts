import {
  clampCircleWithinRect,
  clampVectorMagnitude,
  computeMovementIntent,
  rotateTo,
} from '../../../shared/math';
import { ArenaConfigSpec } from '../config/ArenaConfig';
import { PlayerEntity } from '../entities/PlayerEntity';
import {
  MovementStatsConfig,
  PlayerInputSnapshot,
  Vector2D,
} from '../types/GameTypes';

/**
 * Sistema modular de movimiento y colisión con límites del mapa.
 * Aplica aceleración vectorial normalizada, fricción y restricción espacial dentro de la arena.
 * Nota Fase 0: la matemática de intención, rotación de chasis y límites está desacoplada en shared/math/.
 */
export class MovementSystem {
  private movementConfig: MovementStatsConfig;
  private readonly arenaConfig: ArenaConfigSpec;
  private speedMultiplier: number = 1;
  private auxiliarySpeedMultiplier: number = 1;
  private externalSpeedMultiplier: number = 1;
  private readonly maxCombinedSpeedMultiplier: number = 1.78;
  private kineticBurstOverride: {
    dirX: number;
    dirY: number;
    speedPxPerSec: number;
  } | null = null;

  constructor(
    movementConfig: MovementStatsConfig,
    arenaConfig: ArenaConfigSpec
  ) {
    this.movementConfig = movementConfig;
    this.arenaConfig = arenaConfig;
  }

  public updateMovementConfig(
    newConfig: MovementStatsConfig,
    player?: PlayerEntity
  ): void {
    this.movementConfig = { ...newConfig };
    this.syncPhysicsLimits(player);
  }

  /**
   * Aplica un multiplicador temporal de velocidad/aceleración de la habilidad de evolución [ESPACIO]
   * sin sobrescribir la configuración base ni interferir con el multiplicador auxiliar de las ranuras [1]/[2].
   */
  public setSpeedMultiplier(multiplier: number, player?: PlayerEntity): void {
    this.speedMultiplier = Math.max(0.1, multiplier);
    this.syncPhysicsLimits(player);
  }

  public getSpeedMultiplier(): number {
    return this.speedMultiplier;
  }

  /**
   * Aplica el multiplicador temporal de la habilidad auxiliar Impulso Cinético [1/2],
   * combinado con tope de seguridad (1.78x) si se activa simultáneamente con Sobrecarga Cinética [ESPACIO].
   */
  public setAuxiliarySpeedMultiplier(
    multiplier: number,
    player?: PlayerEntity
  ): void {
    this.auxiliarySpeedMultiplier = Math.max(0.1, multiplier);
    this.syncPhysicsLimits(player);
  }

  public getAuxiliarySpeedMultiplier(): number {
    return this.auxiliarySpeedMultiplier;
  }

  /**
   * Multiplicador externo para orbes temporales (Orbe de Peso) y pasiva de skin equipada.
   */
  public setExternalSpeedMultiplier(
    multiplier: number,
    player?: PlayerEntity
  ): void {
    this.externalSpeedMultiplier = Math.max(0.45, Math.min(1.35, multiplier));
    this.syncPhysicsLimits(player);
  }

  public getCombinedSpeedMultiplier(): number {
    return Math.max(
      0.45,
      Math.min(
        this.maxCombinedSpeedMultiplier,
        this.speedMultiplier *
          this.auxiliarySpeedMultiplier *
          this.externalSpeedMultiplier
      )
    );
  }

  public getEffectiveMaxSpeed(): number {
    return Math.round(
      this.movementConfig.maxSpeed * this.getCombinedSpeedMultiplier()
    );
  }

  public getMovementConfig(): MovementStatsConfig {
    return { ...this.movementConfig };
  }

  public update(
    player: PlayerEntity,
    input: PlayerInputSnapshot,
    _deltaMs: number
  ): void {
    const body = player.getPhysicsBody();
    const { maxSpeed, acceleration, drag, hullTurnLerp } = this.movementConfig;
    const combinedMult = this.getCombinedSpeedMultiplier();
    const effectiveMaxSpeed = maxSpeed * combinedMult;
    const effectiveAcceleration = acceleration * combinedMult;

    if (this.kineticBurstOverride) {
      const { dirX, dirY, speedPxPerSec } = this.kineticBurstOverride;
      const burstCap = Math.max(effectiveMaxSpeed, speedPxPerSec);
      body.setMaxVelocity(burstCap, burstCap);
      body.setDrag(0, 0);
      body.setAcceleration(0, 0);
      body.setVelocity(dirX * speedPxPerSec, dirY * speedPxPerSec);

      const targetAngle = Math.atan2(dirY, dirX);
      const nextHullAngle = rotateTo(
        player.getHullRotation(),
        targetAngle,
        Math.min(1, hullTurnLerp * 2.2)
      );
      player.setHullRotation(nextHullAngle);
      this.clampEntityWithinArenaBounds(player);
      return;
    }

    // Configurar parámetros dinámicos del motor físico
    body.setMaxVelocity(effectiveMaxSpeed, effectiveMaxSpeed);
    body.setDrag(drag, drag);

    // Normalizar dirección y respetar magnitud analógica (0..1) para joysticks de móvil y mando
    const intent = computeMovementIntent(
      input.moveX,
      input.moveY,
      effectiveMaxSpeed,
      effectiveAcceleration,
      0.01
    );

    if (intent.active && intent.targetHullAngle !== null) {
      body.setAcceleration(intent.accelX, intent.accelY);

      // Limitar la magnitud de la velocidad máxima circularmente
      const cappedVel = clampVectorMagnitude(
        body.velocity.x,
        body.velocity.y,
        intent.targetMaxSpeed
      );
      if (cappedVel.x !== body.velocity.x || cappedVel.y !== body.velocity.y) {
        body.setVelocity(cappedVel.x, cappedVel.y);
      }

      // Rotar suavemente el chasis geométrico hacia la dirección de desplazamiento
      const nextHullAngle = rotateTo(
        player.getHullRotation(),
        intent.targetHullAngle,
        hullTurnLerp
      );
      player.setHullRotation(nextHullAngle);
    } else {
      body.setAcceleration(0, 0);
    }

    this.clampEntityWithinArenaBounds(player);
  }

  private syncPhysicsLimits(player?: PlayerEntity): void {
    if (!player) return;

    const effectiveMaxSpeed =
      this.movementConfig.maxSpeed * this.getCombinedSpeedMultiplier();
    const body = player.getPhysicsBody();
    body.setMaxVelocity(effectiveMaxSpeed, effectiveMaxSpeed);
    body.setDrag(this.movementConfig.drag, this.movementConfig.drag);

    const cappedVel = clampVectorMagnitude(
      body.velocity.x,
      body.velocity.y,
      effectiveMaxSpeed
    );
    if (cappedVel.x !== body.velocity.x || cappedVel.y !== body.velocity.y) {
      body.setVelocity(cappedVel.x, cappedVel.y);
    }
  }

  /**
   * Activa una ráfaga direccional controlada para Impulso Cinético sin truncar
   * su velocidad punta durante la ventana de impulso y manteniendo límites del mapa.
   */
  public setKineticBurstOverride(
    dirX: number,
    dirY: number,
    speedPxPerSec: number,
    player?: PlayerEntity
  ): void {
    const mag = Math.hypot(dirX, dirY);
    const nx = mag > 0.001 ? dirX / mag : 1;
    const ny = mag > 0.001 ? dirY / mag : 0;
    this.kineticBurstOverride = {
      dirX: nx,
      dirY: ny,
      speedPxPerSec: Math.max(100, speedPxPerSec),
    };
    if (player) {
      const body = player.getPhysicsBody();
      const burstCap = Math.max(this.getEffectiveMaxSpeed(), speedPxPerSec);
      body.setMaxVelocity(burstCap, burstCap);
      body.setDrag(0, 0);
      body.setAcceleration(0, 0);
      body.setVelocity(nx * speedPxPerSec, ny * speedPxPerSec);
    }
  }

  public clearKineticBurstOverride(player?: PlayerEntity): void {
    if (!this.kineticBurstOverride) return;
    this.kineticBurstOverride = null;
    this.syncPhysicsLimits(player);
  }

  /**
   * Aplica un impulso instantáneo (por ejemplo, retroceso de disparo o habilidad de empuje).
   */
  public applyImpulse(player: PlayerEntity, impulse: Vector2D): void {
    const body = player.getPhysicsBody();
    body.setVelocity(
      body.velocity.x + impulse.x,
      body.velocity.y + impulse.y
    );
  }

  /**
   * Garantiza de forma determinista que el centro y el radio del jugador no excedan los límites del mapa.
   */
  private clampEntityWithinArenaBounds(player: PlayerEntity): void {
    const radius = player.getHullRadius();
    const pos = player.getPosition();
    const body = player.getPhysicsBody();

    const clamped = clampCircleWithinRect(
      pos.x,
      pos.y,
      radius,
      this.arenaConfig.worldWidth,
      this.arenaConfig.worldHeight,
      body.velocity.x,
      body.velocity.y
    );

    if (clamped.vx !== body.velocity.x) {
      body.setVelocityX(clamped.vx);
    }
    if (clamped.vy !== body.velocity.y) {
      body.setVelocityY(clamped.vy);
    }
    if (clamped.clamped) {
      player.setPosition(clamped.x, clamped.y);
    }
  }
}
