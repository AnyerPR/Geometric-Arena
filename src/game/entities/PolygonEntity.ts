import Phaser from 'phaser';
import {
  DamageApplicationResult,
  DestructiblePolygonConfigSpec,
  IDamageableTarget,
  Vector2D,
} from '../types/GameTypes';

/**
 * Entidad geométrica destructible (Cuadrado, Triángulo o Pentágono).
 * Implementa IDamageableTarget para integrarse de forma uniforme con el sistema de colisiones y daño.
 */
export class PolygonEntity implements IDamageableTarget {
  public readonly id: string;
  public readonly config: DestructiblePolygonConfigSpec;

  private readonly scene: Phaser.Scene;
  private readonly rootContainer: Phaser.GameObjects.Container;
  private readonly shapeContainer: Phaser.GameObjects.Container;
  private readonly shapeGraphics: Phaser.GameObjects.Graphics;
  private readonly healthBarGraphics: Phaser.GameObjects.Graphics;
  private readonly hitByProjectileIds: Set<string> = new Set();

  private currentHealth: number;
  private alive: boolean = true;
  private destroyed: boolean = false;
  private xpGranted: boolean = false;
  private rotationSpeedRadPerSec: number;
  private lastHitTimestampMs: number = -Infinity;
  private readonly hitFlashDurationMs: number = 115;

  constructor(
    scene: Phaser.Scene,
    id: string,
    spawnPosition: Vector2D,
    config: DestructiblePolygonConfigSpec
  ) {
    this.scene = scene;
    this.id = id;
    this.config = config;
    this.currentHealth = config.maxHealth;

    const dirSign = Math.random() < 0.5 ? -1 : 1;
    this.rotationSpeedRadPerSec = config.rotationSpeedRadPerSec * dirSign;

    this.rootContainer = this.scene.add.container(
      spawnPosition.x,
      spawnPosition.y
    );
    this.rootContainer.setDepth(14);
    this.rootContainer.setData('polygonEntity', this);
    this.rootContainer.setData('targetId', this.id);

    this.shapeContainer = this.scene.add.container(0, 0);
    this.shapeContainer.setRotation(Math.random() * Math.PI * 2);

    this.shapeGraphics = this.scene.add.graphics();
    this.shapeContainer.add(this.shapeGraphics);

    this.healthBarGraphics = this.scene.add.graphics();

    this.rootContainer.add([this.shapeContainer, this.healthBarGraphics]);

    // Habilitar cuerpo físico circular para colisiones y deriva suave por la arena
    this.scene.physics.world.enable(this.rootContainer);
    const body = this.getPhysicsBody();
    if (body) {
      body.setCircle(config.radius, -config.radius, -config.radius);
      body.setBounce(1, 1);
      body.setCollideWorldBounds(true);
      body.setDamping(false);
      body.setDrag(18, 18);

      const driftAngle = Math.random() * Math.PI * 2;
      body.setVelocity(
        Math.cos(driftAngle) * config.driftSpeed,
        Math.sin(driftAngle) * config.driftSpeed
      );
    }

    this.renderPolygonGeometry(false);
    this.renderHealthBar();
  }

  public getPhysicsBody(): Phaser.Physics.Arcade.Body | null {
    return (this.rootContainer.body as Phaser.Physics.Arcade.Body) ?? null;
  }

  public getContainer(): Phaser.GameObjects.Container {
    return this.rootContainer;
  }

  public getPosition(): Vector2D {
    return {
      x: this.rootContainer.x,
      y: this.rootContainer.y,
    };
  }

  public setPosition(x: number, y: number): void {
    this.rootContainer.setPosition(x, y);
  }

  public getRotation(): number {
    return this.shapeContainer.rotation;
  }

  public setRotation(angleRad: number): void {
    this.shapeContainer.setRotation(angleRad);
  }

  public getRadius(): number {
    return this.config.radius;
  }

  public getCurrentHealth(): number {
    return this.currentHealth;
  }

  public isAlive(): boolean {
    return this.alive && !this.destroyed && this.currentHealth > 0;
  }

  /**
   * Comprueba si un proyectil específico ya impactó este polígono.
   */
  public hasBeenHitByProjectile(projectileId: string): boolean {
    return this.hitByProjectileIds.has(projectileId);
  }

  /**
   * Registra el impacto de un proyectil específico para garantizar que nunca aplique daño dos veces.
   */
  public registerProjectileHit(projectileId: string): void {
    this.hitByProjectileIds.add(projectileId);
  }

  /**
   * Aplica daño al polígono, activa el destello visual de impacto y devuelve
   * la recompensa de experiencia únicamente cuando su vida llega a 0 por primera vez.
   */
  public applyDamage(
    damageAmount: number,
    _sourceOwnerId: string,
    hitAngleRad: number,
    currentTimeMs: number
  ): DamageApplicationResult {
    const position = this.getPosition();

    if (!this.isAlive() || damageAmount <= 0) {
      return {
        applied: false,
        targetId: this.id,
        damageDealt: 0,
        remainingHealth: this.currentHealth,
        maxHealth: this.config.maxHealth,
        destroyed: !this.alive,
        xpReward: 0,
        targetPosition: position,
      };
    }

    const actualDamage = Math.min(this.currentHealth, damageAmount);
    this.currentHealth = Math.max(0, this.currentHealth - actualDamage);
    this.lastHitTimestampMs = currentTimeMs;

    // Impulso físico de impacto y pulso visual elástico
    const body = this.getPhysicsBody();
    if (body && body.enable) {
      const knockbackSpeed = 48;
      body.setVelocity(
        body.velocity.x + Math.cos(hitAngleRad) * knockbackSpeed,
        body.velocity.y + Math.sin(hitAngleRad) * knockbackSpeed
      );
    }

    this.shapeContainer.setScale(1.14);
    this.renderPolygonGeometry(true);
    this.renderHealthBar();

    if (this.currentHealth <= 0) {
      this.alive = false;
      const rewardToGrant = this.xpGranted ? 0 : this.config.xpReward;
      this.xpGranted = true;

      return {
        applied: true,
        targetId: this.id,
        damageDealt: actualDamage,
        remainingHealth: 0,
        maxHealth: this.config.maxHealth,
        destroyed: true,
        xpReward: rewardToGrant,
        targetPosition: position,
      };
    }

    return {
      applied: true,
      targetId: this.id,
      damageDealt: actualDamage,
      remainingHealth: this.currentHealth,
      maxHealth: this.config.maxHealth,
      destroyed: false,
      xpReward: 0,
      targetPosition: position,
    };
  }

  /**
   * Activa únicamente el destello y pulso elástico de impacto para entidades sincronizadas en red
   * (sin modificar la vida autoritativa ni el estado de combate OFFLINE).
   */
  public triggerNetworkHitVisual(currentTimeMs: number): void {
    if (!this.isAlive()) return;
    this.lastHitTimestampMs = currentTimeMs;
    this.shapeContainer.setScale(1.14);
    this.renderPolygonGeometry(true);
  }

  /**
   * Actualiza la rotación geométrica, la deriva suave y la recuperación del destello de daño.
   */
  public update(currentTimeMs: number, deltaMs: number): void {
    if (!this.isAlive()) return;

    const dtSeconds = Math.max(0, deltaMs) / 1000;
    this.shapeContainer.rotation += this.rotationSpeedRadPerSec * dtSeconds;

    // Recuperar escala elástica tras recibir un impacto
    if (this.shapeContainer.scaleX > 1.005) {
      const nextScale = Phaser.Math.Linear(
        this.shapeContainer.scaleX,
        1,
        Math.min(1, deltaMs * 0.018)
      );
      this.shapeContainer.setScale(nextScale);
    } else if (this.shapeContainer.scaleX !== 1) {
      this.shapeContainer.setScale(1);
    }

    // Actualizar estado del destello de impacto
    const isFlashing =
      currentTimeMs - this.lastHitTimestampMs < this.hitFlashDurationMs;
    this.renderPolygonGeometry(isFlashing);

    // Mantener una velocidad mínima de deriva para que los polígonos floten por la arena
    const body = this.getPhysicsBody();
    if (body && body.enable) {
      const speed = Math.hypot(body.velocity.x, body.velocity.y);
      if (speed < this.config.driftSpeed * 0.65) {
        const angle =
          speed > 0.1
            ? Math.atan2(body.velocity.y, body.velocity.x)
            : Math.random() * Math.PI * 2;
        body.setVelocity(
          Math.cos(angle) * this.config.driftSpeed,
          Math.sin(angle) * this.config.driftSpeed
        );
      }
    }
  }

  private renderPolygonGeometry(isHitFlashing: boolean): void {
    const {
      sides,
      radius,
      primaryColor,
      strokeColor,
      coreColor,
      strokeWidth,
    } = this.config;

    this.shapeGraphics.clear();

    const outerPoints = this.createPolygonVertices(sides, radius);
    const innerPoints = this.createPolygonVertices(sides, radius * 0.45);

    const activeFillColor = isHitFlashing ? 0xbae6fd : primaryColor;
    const activeStrokeColor = isHitFlashing ? 0xffffff : strokeColor;
    const activeCoreColor = isHitFlashing ? 0xffffff : coreColor;

    // Halo exterior geométrico
    this.shapeGraphics.lineStyle(
      strokeWidth + 3,
      activeStrokeColor,
      isHitFlashing ? 0.55 : 0.2
    );
    this.shapeGraphics.strokePoints(outerPoints, true);

    // Cuerpo del polígono
    this.shapeGraphics.fillStyle(activeFillColor, isHitFlashing ? 0.95 : 0.92);
    this.shapeGraphics.lineStyle(strokeWidth, activeStrokeColor, 1);
    this.shapeGraphics.fillPoints(outerPoints, true);
    this.shapeGraphics.strokePoints(outerPoints, true);

    // Núcleo geométrico concéntrico
    this.shapeGraphics.fillStyle(activeCoreColor, isHitFlashing ? 0.85 : 0.28);
    this.shapeGraphics.lineStyle(1.5, activeCoreColor, 0.9);
    this.shapeGraphics.fillPoints(innerPoints, true);
    this.shapeGraphics.strokePoints(innerPoints, true);
  }

  private renderHealthBar(): void {
    this.healthBarGraphics.clear();

    if (this.currentHealth >= this.config.maxHealth || this.currentHealth <= 0) {
      return;
    }

    const barWidth = Math.max(32, this.config.radius * 1.65);
    const barHeight = 5;
    const offsetY = this.config.radius + 12;
    const startX = -barWidth / 2;

    const healthRatio = Phaser.Math.Clamp(
      this.currentHealth / this.config.maxHealth,
      0,
      1
    );

    // Fondo de la barra de vida
    this.healthBarGraphics.fillStyle(0x020617, 0.85);
    this.healthBarGraphics.lineStyle(1, 0x334155, 0.9);
    this.healthBarGraphics.fillRect(startX, offsetY, barWidth, barHeight);
    this.healthBarGraphics.strokeRect(startX, offsetY, barWidth, barHeight);

    // Relleno proporcional de vida con el color del polígono
    this.healthBarGraphics.fillStyle(this.config.strokeColor, 0.95);
    this.healthBarGraphics.fillRect(
      startX + 1,
      offsetY + 1,
      Math.max(2, (barWidth - 2) * healthRatio),
      barHeight - 2
    );
  }

  private createPolygonVertices(
    sides: number,
    radius: number
  ): Phaser.Math.Vector2[] {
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

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.alive = false;

    const body = this.getPhysicsBody();
    if (body) {
      this.scene.physics.world.disableBody(body);
    }

    this.shapeGraphics.clear();
    this.shapeGraphics.destroy();
    this.healthBarGraphics.clear();
    this.healthBarGraphics.destroy();

    this.shapeContainer.removeAll(true);
    this.shapeContainer.destroy();

    this.rootContainer.removeAll(true);
    this.rootContainer.setActive(false);
    this.rootContainer.setVisible(false);
    this.rootContainer.destroy();
  }
}
