import Phaser from 'phaser';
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
 */
export class MovementSystem {
  private movementConfig: MovementStatsConfig;
  private readonly arenaConfig: ArenaConfigSpec;
  private speedMultiplier: number = 1;
  private auxiliarySpeedMultiplier: number = 1;
  private readonly maxCombinedSpeedMultiplier: number = 1.78;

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

  public getCombinedSpeedMultiplier(): number {
    return Math.min(
      this.maxCombinedSpeedMultiplier,
      this.speedMultiplier * this.auxiliarySpeedMultiplier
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

    // Configurar parámetros dinámicos del motor físico
    body.setMaxVelocity(effectiveMaxSpeed, effectiveMaxSpeed);
    body.setDrag(drag, drag);

    // Normalizar dirección y respetar magnitud analógica (0..1) para joysticks de móvil y mando
    const length = Math.hypot(input.moveX, input.moveY);
    if (length > 0.01) {
      const clampedMagnitude = Math.min(1, length);
      const normX = input.moveX / length;
      const normY = input.moveY / length;
      const targetMaxSpeed = effectiveMaxSpeed * clampedMagnitude;

      body.setAcceleration(
        normX * effectiveAcceleration * clampedMagnitude,
        normY * effectiveAcceleration * clampedMagnitude
      );

      // Limitar la magnitud de la velocidad máxima circularmente
      const currentSpeed = Math.hypot(body.velocity.x, body.velocity.y);
      if (currentSpeed > targetMaxSpeed && currentSpeed > 0) {
        const scale = targetMaxSpeed / currentSpeed;
        body.setVelocity(body.velocity.x * scale, body.velocity.y * scale);
      }

      // Rotar suavemente el chasis geométrico hacia la dirección de desplazamiento
      const targetHullAngle = Math.atan2(normY, normX);
      const nextHullAngle = Phaser.Math.Angle.RotateTo(
        player.getHullRotation(),
        targetHullAngle,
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

    const currentSpeed = Math.hypot(body.velocity.x, body.velocity.y);
    if (currentSpeed > effectiveMaxSpeed && currentSpeed > 0) {
      const scale = effectiveMaxSpeed / currentSpeed;
      body.setVelocity(body.velocity.x * scale, body.velocity.y * scale);
    }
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

    const minX = radius;
    const maxX = this.arenaConfig.worldWidth - radius;
    const minY = radius;
    const maxY = this.arenaConfig.worldHeight - radius;

    let clampedX = pos.x;
    let clampedY = pos.y;

    if (pos.x < minX) {
      clampedX = minX;
      if (body.velocity.x < 0) body.setVelocityX(0);
    } else if (pos.x > maxX) {
      clampedX = maxX;
      if (body.velocity.x > 0) body.setVelocityX(0);
    }

    if (pos.y < minY) {
      clampedY = minY;
      if (body.velocity.y < 0) body.setVelocityY(0);
    } else if (pos.y > maxY) {
      clampedY = maxY;
      if (body.velocity.y > 0) body.setVelocityY(0);
    }

    if (clampedX !== pos.x || clampedY !== pos.y) {
      player.setPosition(clampedX, clampedY);
    }
  }
}
