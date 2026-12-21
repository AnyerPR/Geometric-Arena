import Phaser from 'phaser';
import {
  IReflectableEnemyProjectile,
  ProjectileConfigSpec,
  ProjectileFaction,
  ProjectileStateSnapshot,
  Vector2D,
} from '../types/GameTypes';

/**
 * Representa un proyectil geométrico activo en el mundo (del jugador o de un tanque enemigo).
 * Implementa IReflectableEnemyProjectile para integrarse con la reflexión del Parry Perfecto (tecla E).
 */
export class ProjectileEntity implements IReflectableEnemyProjectile {
  public readonly id: string;
  public ownerId: string;
  public faction: ProjectileFaction;
  public sourceDisplayName: string;
  public readonly config: ProjectileConfigSpec;
  public readonly originatedInsideSafeZone: boolean;

  private readonly scene: Phaser.Scene;
  private readonly container: Phaser.GameObjects.Container;
  private readonly graphics: Phaser.GameObjects.Graphics;
  private spawnedAtMs: number;
  private directionAngleRad: number;
  private velocity: Vector2D;
  private maxTravelDistancePx: number;
  private spawnOrigin: Vector2D;
  private previousPosition: Vector2D;

  private elapsedMs: number = 0;
  private reflected: boolean = false;
  private destroyed: boolean = false;

  constructor(
    scene: Phaser.Scene,
    id: string,
    ownerId: string,
    spawnPosition: Vector2D,
    directionAngleRad: number,
    spawnedAtMs: number,
    config: ProjectileConfigSpec,
    faction: ProjectileFaction = 'PLAYER',
    sourceDisplayName: string = faction === 'PLAYER' ? 'Jugador' : 'Tanque Enemigo',
    originatedInsideSafeZone: boolean = false
  ) {
    this.scene = scene;
    this.id = id;
    this.ownerId = ownerId;
    this.faction = faction;
    this.sourceDisplayName = sourceDisplayName;
    this.config = config;
    this.originatedInsideSafeZone = originatedInsideSafeZone;
    this.spawnedAtMs = spawnedAtMs;
    this.directionAngleRad = directionAngleRad;
    this.spawnOrigin = { x: spawnPosition.x, y: spawnPosition.y };
    this.previousPosition = { x: spawnPosition.x, y: spawnPosition.y };
    this.maxTravelDistancePx = config.speed * (config.lifetimeMs / 1000);

    this.velocity = {
      x: Math.cos(directionAngleRad) * config.speed,
      y: Math.sin(directionAngleRad) * config.speed,
    };

    this.container = this.scene.add.container(spawnPosition.x, spawnPosition.y);
    this.container.setDepth(faction === 'ENEMY' ? 19 : 18);
    this.container.setRotation(directionAngleRad);

    // Asociar referencia de la entidad en el GameObject para colisiones
    this.container.setData('projectileEntity', this);
    this.container.setData('projectileId', this.id);
    this.container.setData('ownerId', this.ownerId);
    this.container.setData('faction', this.faction);
    this.container.setData('damage', this.config.damage);

    this.graphics = this.scene.add.graphics();
    this.container.add(this.graphics);

    // Habilitar cuerpo físico circular para detección de colisiones
    this.scene.physics.world.enable(this.container);
    const body = this.getPhysicsBody();
    if (body) {
      body.setCircle(config.radius, -config.radius, -config.radius);
      body.setAllowGravity(false);
      body.setVelocity(this.velocity.x, this.velocity.y);
    }

    this.renderGeometricProjectile(1);
  }

  public getPhysicsBody(): Phaser.Physics.Arcade.Body | null {
    return (this.container.body as Phaser.Physics.Arcade.Body) ?? null;
  }

  public getContainer(): Phaser.GameObjects.Container {
    return this.container;
  }

  public getPosition(): Vector2D {
    return {
      x: this.container.x,
      y: this.container.y,
    };
  }

  public getPreviousPosition(): Vector2D {
    return {
      x: this.previousPosition.x,
      y: this.previousPosition.y,
    };
  }

  public commitPreviousPosition(): void {
    if (this.destroyed) return;
    this.previousPosition = {
      x: this.container.x,
      y: this.container.y,
    };
  }

  public getSpawnOrigin(): Vector2D {
    return {
      x: this.spawnOrigin.x,
      y: this.spawnOrigin.y,
    };
  }

  public getVelocity(): Vector2D {
    return {
      x: this.velocity.x,
      y: this.velocity.y,
    };
  }

  public getRadius(): number {
    return this.config.radius;
  }

  public getDamage(): number {
    return this.reflected
      ? Math.round(this.config.damage * 1.45)
      : this.config.damage;
  }

  public getDirectionAngleRad(): number {
    return this.directionAngleRad;
  }

  public isEnemyProjectile(): boolean {
    return this.faction === 'ENEMY';
  }

  public isReflected(): boolean {
    return this.reflected;
  }

  public isReflectable(): boolean {
    return this.config.isReflectable !== false;
  }

  /**
   * Refleja un proyectil enemigo tras un Parry Perfecto (tecla E):
   * cambia su bando a PLAYER, invierte/redirige su trayectoria con impulso extra,
   * reinicia su alcance y lo repinta con energía dorado-cian.
   */
  public reflectFromParry(
    newOwnerId: string,
    newDirectionAngleRad: number
  ): void {
    if (this.destroyed || this.faction === 'PLAYER') return;

    const boostedSpeed = this.config.speed * 1.25;
    this.ownerId = newOwnerId;
    this.faction = 'PLAYER';
    this.sourceDisplayName = 'Proyectil Reflejado (Parry)';
    this.reflected = true;
    this.directionAngleRad = newDirectionAngleRad;
    this.velocity = {
      x: Math.cos(newDirectionAngleRad) * boostedSpeed,
      y: Math.sin(newDirectionAngleRad) * boostedSpeed,
    };

    this.spawnOrigin = this.getPosition();
    this.previousPosition = { x: this.spawnOrigin.x, y: this.spawnOrigin.y };
    this.elapsedMs = 0;
    this.spawnedAtMs = this.scene.time.now;
    this.maxTravelDistancePx = boostedSpeed * (this.config.lifetimeMs / 1000);

    this.container.setRotation(newDirectionAngleRad);
    this.container.setAlpha(1);
    this.container.setData('ownerId', this.ownerId);
    this.container.setData('faction', this.faction);

    const body = this.getPhysicsBody();
    if (body && body.enable) {
      body.setVelocity(this.velocity.x, this.velocity.y);
    }

    this.renderGeometricProjectile(1);
  }

  /**
   * Actualiza la posición, el tiempo de vida acumulado y la apariencia del proyectil en cada frame.
   */
  public update(
    currentTimeMs: number,
    deltaMs: number,
    homingTargetPosition?: Vector2D
  ): void {
    if (this.destroyed) return;

    if (deltaMs > 0) {
      this.elapsedMs += deltaMs;
    }

    // Si es un proyectil enemigo con rastreo limitado, corregir suavemente el rumbo dentro de su alcance de rastreo
    if (
      this.faction === 'ENEMY' &&
      !this.reflected &&
      homingTargetPosition &&
      this.config.homingTurnRateRadPerSec &&
      this.config.homingTurnRateRadPerSec > 0 &&
      deltaMs > 0
    ) {
      const traveled = Phaser.Math.Distance.Between(
        this.spawnOrigin.x,
        this.spawnOrigin.y,
        this.container.x,
        this.container.y
      );
      const maxHomingDist = this.config.homingMaxDistancePx ?? 520;
      if (traveled < maxHomingDist) {
        const desiredAngle = Math.atan2(
          homingTargetPosition.y - this.container.y,
          homingTargetPosition.x - this.container.x
        );
        const angleDiff = Phaser.Math.Angle.Wrap(
          desiredAngle - this.directionAngleRad
        );
        const maxTurnStep =
          this.config.homingTurnRateRadPerSec * (Math.min(deltaMs, 60) / 1000);
        const clampedTurn = Phaser.Math.Clamp(
          angleDiff,
          -maxTurnStep,
          maxTurnStep
        );
        this.directionAngleRad = Phaser.Math.Angle.Wrap(
          this.directionAngleRad + clampedTurn
        );
        const currentSpeed = Math.hypot(this.velocity.x, this.velocity.y);
        this.velocity = {
          x: Math.cos(this.directionAngleRad) * currentSpeed,
          y: Math.sin(this.directionAngleRad) * currentSpeed,
        };
        this.container.setRotation(this.directionAngleRad);
      }
    }

    // Mantener la velocidad constante en el cuerpo físico Arcade
    const body = this.getPhysicsBody();
    if (body && body.enable) {
      body.setVelocity(this.velocity.x, this.velocity.y);
    } else {
      const dtSeconds = Math.max(0, deltaMs) / 1000;
      this.container.x += this.velocity.x * dtSeconds;
      this.container.y += this.velocity.y * dtSeconds;
    }

    // Atenuación visual suave en el último 20% del tiempo de vida
    const clockElapsed = Math.max(0, currentTimeMs - this.spawnedAtMs);
    const effectiveElapsed = Math.max(this.elapsedMs, clockElapsed);
    const lifeProgress = Phaser.Math.Clamp(
      effectiveElapsed / this.config.lifetimeMs,
      0,
      1
    );

    if (lifeProgress > 0.8) {
      const fadeAlpha = Phaser.Math.Clamp((1 - lifeProgress) / 0.2, 0.15, 1);
      this.container.setAlpha(fadeAlpha);
    }
  }

  /**
   * Comprueba si el proyectil ha superado su tiempo de vida en milisegundos
   * o su distancia máxima equivalente (speed * lifetimeMs / 1000).
   */
  public isExpired(currentTimeMs: number): boolean {
    if (this.destroyed) return true;

    const clockElapsedMs = currentTimeMs - this.spawnedAtMs;
    if (
      this.elapsedMs >= this.config.lifetimeMs ||
      clockElapsedMs >= this.config.lifetimeMs
    ) {
      return true;
    }

    const traveledDistance = Phaser.Math.Distance.Between(
      this.spawnOrigin.x,
      this.spawnOrigin.y,
      this.container.x,
      this.container.y
    );

    return traveledDistance >= this.maxTravelDistancePx;
  }

  /**
   * Comprueba si el proyectil ha alcanzado o superado los límites del mundo.
   */
  public isOutOfBounds(worldWidth: number, worldHeight: number): boolean {
    if (this.destroyed) return true;

    const r = this.config.radius;
    const x = this.container.x;
    const y = this.container.y;
    return (
      x - r <= 0 || x + r >= worldWidth || y - r <= 0 || y + r >= worldHeight
    );
  }

  public getStateSnapshot(currentTimeMs: number): ProjectileStateSnapshot {
    const clockElapsed = Math.max(0, currentTimeMs - this.spawnedAtMs);
    const effectiveElapsed = Math.max(this.elapsedMs, clockElapsed);
    const remaining = Math.max(0, this.config.lifetimeMs - effectiveElapsed);

    return {
      id: this.id,
      ownerId: this.ownerId,
      faction: this.faction,
      reflected: this.reflected,
      position: this.getPosition(),
      velocity: this.getVelocity(),
      rotationRad: this.directionAngleRad,
      radius: this.config.radius,
      damage: this.getDamage(),
      remainingLifetimeMs: remaining,
    };
  }

  private renderGeometricProjectile(alphaScale: number): void {
    const {
      shape,
      radius,
      strokeWidth,
      trailLength,
    } = this.config;

    const primaryColor = this.reflected ? 0xfacc15 : this.config.primaryColor;
    const strokeColor = this.reflected ? 0xfef08a : this.config.strokeColor;
    const coreColor = this.reflected ? 0xffffff : this.config.coreColor;

    this.graphics.clear();

    // Estela energética trasera alineada con el eje -X local
    if (trailLength > 0) {
      this.graphics.fillStyle(primaryColor, 0.25 * alphaScale);
      const trailPoints: Phaser.Math.Vector2[] = [
        new Phaser.Math.Vector2(-radius * 0.4, -radius * 0.65),
        new Phaser.Math.Vector2(-trailLength, 0),
        new Phaser.Math.Vector2(-radius * 0.4, radius * 0.65),
      ];
      this.graphics.fillPoints(trailPoints, true);

      this.graphics.lineStyle(1.5, strokeColor, 0.5 * alphaScale);
      this.graphics.beginPath();
      this.graphics.moveTo(-trailLength * 0.85, 0);
      this.graphics.lineTo(-radius * 0.5, 0);
      this.graphics.strokePath();
    }

    // Halo exterior distintivo (los proyectiles enemigos llevan doble pulso hostil)
    this.graphics.lineStyle(
      strokeWidth + (this.faction === 'ENEMY' ? 3 : 2),
      primaryColor,
      (this.faction === 'ENEMY' ? 0.38 : 0.28) * alphaScale
    );
    this.drawShapeOutline(shape, radius + 1.8);

    // Cuerpo geométrico principal
    this.graphics.fillStyle(primaryColor, 0.96 * alphaScale);
    this.graphics.lineStyle(strokeWidth, strokeColor, 1 * alphaScale);
    this.drawShapeFilledAndStroked(shape, radius);

    // Núcleo energético brillante
    this.graphics.fillStyle(coreColor, 0.96 * alphaScale);
    this.graphics.fillCircle(radius * 0.15, 0, Math.max(2, radius * 0.38));
  }

  private drawShapeFilledAndStroked(
    shape: ProjectileConfigSpec['shape'],
    radius: number
  ): void {
    if (shape === 'CIRCLE') {
      this.graphics.fillCircle(0, 0, radius);
      this.graphics.strokeCircle(0, 0, radius);
      return;
    }

    const points = this.buildShapeVertices(shape, radius);
    this.graphics.fillPoints(points, true);
    this.graphics.strokePoints(points, true);
  }

  private drawShapeOutline(
    shape: ProjectileConfigSpec['shape'],
    radius: number
  ): void {
    if (shape === 'CIRCLE') {
      this.graphics.strokeCircle(0, 0, radius);
      return;
    }

    const points = this.buildShapeVertices(shape, radius);
    this.graphics.strokePoints(points, true);
  }

  private buildShapeVertices(
    shape: ProjectileConfigSpec['shape'],
    radius: number
  ): Phaser.Math.Vector2[] {
    if (shape === 'BOLT') {
      return [
        new Phaser.Math.Vector2(radius * 1.45, 0),
        new Phaser.Math.Vector2(radius * 0.2, radius * 0.85),
        new Phaser.Math.Vector2(-radius * 1.0, radius * 0.55),
        new Phaser.Math.Vector2(-radius * 0.65, 0),
        new Phaser.Math.Vector2(-radius * 1.0, -radius * 0.55),
        new Phaser.Math.Vector2(radius * 0.2, -radius * 0.85),
      ];
    }

    if (shape === 'DIAMOND') {
      return [
        new Phaser.Math.Vector2(radius * 1.3, 0),
        new Phaser.Math.Vector2(0, radius * 0.85),
        new Phaser.Math.Vector2(-radius * 1.1, 0),
        new Phaser.Math.Vector2(0, -radius * 0.85),
      ];
    }

    const sides = 6;
    const points: Phaser.Math.Vector2[] = [];
    for (let i = 0; i < sides; i++) {
      const angle = (i * 2 * Math.PI) / sides;
      points.push(
        new Phaser.Math.Vector2(
          Math.cos(angle) * radius,
          Math.sin(angle) * radius
        )
      );
    }
    return points;
  }

  public isDestroyed(): boolean {
    return this.destroyed;
  }

  /**
   * Elimina completamente el proyectil de la escena Phaser, su gráfico hijo y su cuerpo físico Arcade.
   * IMPORTANTE: No se debe pasar `true` a `container.destroy()`, ya que en Phaser 3
   * el parámetro `fromScene = true` omite la eliminación de la DisplayList de la escena.
   */
  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    const body = this.getPhysicsBody();
    if (body) {
      this.scene.physics.world.disableBody(body);
    }

    this.graphics.clear();
    this.graphics.destroy();

    this.container.removeAll(true);
    this.container.setActive(false);
    this.container.setVisible(false);
    this.container.destroy();
  }
}
