import Phaser from 'phaser';
import {
  DamageApplicationResult,
  EnemyAIState,
  EnemyArchetypeConfigSpec,
  IDamageableTarget,
  Vector2D,
  WeaponMountSpec,
} from '../types/GameTypes';

/**
 * Entidad de tanque enemigo geométrico controlado por IA.
 * - Soporta las 5 clases activas (Centinela Carmesí, Asaltante Solar, Interceptor Veloz,
 *   Coloso Blindado y Francotirador) y futuras clases/jefes.
 * - Implementa IDamageableTarget, blindaje configurable (reducción de daño),
 *   indicador visual de preparación de disparo (Francotirador) y limpieza completa al morir.
 */
export class EnemyTankEntity implements IDamageableTarget {
  public readonly id: string;
  public readonly config: EnemyArchetypeConfigSpec;

  private readonly scene: Phaser.Scene;
  private readonly rootContainer: Phaser.GameObjects.Container;
  private readonly alertRingGraphics: Phaser.GameObjects.Graphics;
  private readonly telegraphGraphics: Phaser.GameObjects.Graphics;
  private readonly turretContainer: Phaser.GameObjects.Container;
  private readonly hullContainer: Phaser.GameObjects.Container;
  private readonly hullGraphics: Phaser.GameObjects.Graphics;
  private readonly healthBarGraphics: Phaser.GameObjects.Graphics;
  private readonly barrelGraphicsMap: Map<string, Phaser.GameObjects.Graphics> =
    new Map();
  private readonly barrelRecoilOffsetMap: Map<string, number> = new Map();
  private readonly hitByProjectileIds: Set<string> = new Set();

  private currentHealth: number;
  private alive: boolean = true;
  private destroyed: boolean = false;
  private xpGranted: boolean = false;

  private hullRotationRad: number = 0;
  private aimAngleRad: number = 0;
  private aiState: EnemyAIState = 'PATROL';
  private lastFireTimestampMs: number = -Infinity;
  private lastHitTimestampMs: number = -Infinity;
  private isHitFlashing: boolean = false;
  private readonly hitFlashDurationMs: number = 125;

  private telegraphActive: boolean = false;
  private telegraphProgress: number = 0;
  private telegraphRangePx: number = 520;

  constructor(
    scene: Phaser.Scene,
    id: string,
    spawnPosition: Vector2D,
    config: EnemyArchetypeConfigSpec
  ) {
    this.scene = scene;
    this.id = id;
    this.config = config;
    this.currentHealth = config.maxHealth;

    const initialAngle = Math.random() * Math.PI * 2;
    this.hullRotationRad = initialAngle;
    this.aimAngleRad = initialAngle;

    this.rootContainer = this.scene.add.container(
      spawnPosition.x,
      spawnPosition.y
    );
    this.rootContainer.setDepth(17);
    this.rootContainer.setData('enemyEntity', this);
    this.rootContainer.setData('targetId', this.id);

    this.alertRingGraphics = this.scene.add.graphics();
    this.turretContainer = this.scene.add.container(0, 0);
    this.turretContainer.setRotation(this.aimAngleRad);

    // Línea de apuntado / carga de disparo (utilizada por Francotirador)
    this.telegraphGraphics = this.scene.add.graphics();
    this.turretContainer.add(this.telegraphGraphics);

    this.hullContainer = this.scene.add.container(0, 0);
    this.hullContainer.setRotation(this.hullRotationRad);
    this.hullGraphics = this.scene.add.graphics();
    this.hullContainer.add(this.hullGraphics);

    this.healthBarGraphics = this.scene.add.graphics();

    this.rootContainer.add([
      this.alertRingGraphics,
      this.turretContainer,
      this.hullContainer,
      this.healthBarGraphics,
    ]);

    // Cuerpo físico circular Arcade confinado dentro de los límites de la arena
    this.scene.physics.world.enable(this.rootContainer);
    const body = this.getPhysicsBody();
    if (body) {
      body.setCircle(config.radius, -config.radius, -config.radius);
      body.setCollideWorldBounds(true);
      body.setBounce(0.35, 0.35);
      body.setDrag(120, 120);
      body.setMaxVelocity(config.moveSpeed * 1.45, config.moveSpeed * 1.45);
    }

    this.buildBarrels();
    this.renderHull(false);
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

  public getRadius(): number {
    return this.config.radius;
  }

  public getCurrentHealth(): number {
    return this.currentHealth;
  }

  public getMaxHealth(): number {
    return this.config.maxHealth;
  }

  public getAIState(): EnemyAIState {
    return this.aiState;
  }

  public setAIState(nextState: EnemyAIState): void {
    this.aiState = nextState;
  }

  public getAimAngle(): number {
    return this.aimAngleRad;
  }

  public setAimAngle(angleRad: number): void {
    this.aimAngleRad = angleRad;
    this.turretContainer.setRotation(angleRad);
  }

  public getHullRotation(): number {
    return this.hullRotationRad;
  }

  public setHullRotation(angleRad: number): void {
    this.hullRotationRad = angleRad;
    this.hullContainer.setRotation(angleRad);
  }

  public isAlive(): boolean {
    return this.alive && !this.destroyed && this.currentHealth > 0;
  }

  public isDestroyed(): boolean {
    return this.destroyed;
  }

  public hasBeenHitByProjectile(projectileId: string): boolean {
    return this.hitByProjectileIds.has(projectileId);
  }

  public registerProjectileHit(projectileId: string): void {
    this.hitByProjectileIds.add(projectileId);
  }

  public canFireWeapon(currentTimeMs: number): boolean {
    if (!this.isAlive()) return false;
    const primaryCooldown =
      this.config.weapon.mounts[0]?.cooldownMs ?? 1200;
    return currentTimeMs - this.lastFireTimestampMs >= primaryCooldown;
  }

  public markWeaponFired(currentTimeMs: number): void {
    this.lastFireTimestampMs = currentTimeMs;
    this.triggerBarrelRecoil();
  }

  /**
   * Aplica retroceso visual inmediato a los cañones (también útil durante disparos en ráfaga).
   */
  public triggerBarrelRecoil(): void {
    for (const mount of this.config.weapon.mounts) {
      this.barrelRecoilOffsetMap.set(mount.slotId, mount.recoilDistance);
      this.drawBarrelMount(mount, mount.recoilDistance);
    }
  }

  /**
   * Actualiza el indicador visual de preparación de disparo (ej. láser de advertencia del Francotirador).
   */
  public setTelegraphState(
    active: boolean,
    progressRatio: number = 0,
    rangePx: number = 560
  ): void {
    this.telegraphActive = active;
    this.telegraphProgress = Phaser.Math.Clamp(progressRatio, 0, 1);
    this.telegraphRangePx = Math.max(120, rangePx);
    if (!active) {
      this.telegraphGraphics.clear();
    }
  }

  /**
   * Calcula la posición real en el mundo de la boca del cañón indicado.
   */
  public getMountMuzzleWorldPosition(mount: WeaponMountSpec): {
    position: Vector2D;
    directionAngleRad: number;
  } {
    const pos = this.getPosition();
    const fireAngle = this.aimAngleRad + mount.angleOffsetRad;
    const cosAim = Math.cos(this.aimAngleRad);
    const sinAim = Math.sin(this.aimAngleRad);

    const mountBaseX = pos.x + mount.offsetX * cosAim - mount.offsetY * sinAim;
    const mountBaseY = pos.y + mount.offsetX * sinAim + mount.offsetY * cosAim;

    return {
      position: {
        x: mountBaseX + Math.cos(fireAngle) * (mount.length + 3),
        y: mountBaseY + Math.sin(fireAngle) * (mount.length + 3),
      },
      directionAngleRad: fireAngle,
    };
  }

  /**
   * Aplica daño procedente de proyectiles del jugador o proyectiles reflejados por Parry.
   * Respeta el blindaje configurable de la clase (ej. Coloso Blindado) y garantiza
   * que la recompensa XP solo pueda entregarse una única vez al morir.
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

    const armorMitigation = Phaser.Math.Clamp(
      this.config.armorDamageReduction,
      0,
      0.5
    );
    const mitigatedDamage = Math.max(
      1,
      Math.round(damageAmount * (1 - armorMitigation))
    );
    const actualDamage = Math.min(this.currentHealth, mitigatedDamage);
    this.currentHealth = Math.max(0, this.currentHealth - actualDamage);
    this.lastHitTimestampMs = currentTimeMs;
    this.isHitFlashing = true;

    // Empuje proporcional inverso al peso/blindaje del enemigo
    const body = this.getPhysicsBody();
    if (body && body.enable) {
      const knockback =
        this.config.hullShape === 'COLOSSUS_OCTAGON' ? 22 : 55;
      body.setVelocity(
        body.velocity.x + Math.cos(hitAngleRad) * knockback,
        body.velocity.y + Math.sin(hitAngleRad) * knockback
      );
    }

    this.hullContainer.setScale(
      this.config.hullShape === 'COLOSSUS_OCTAGON' ? 1.07 : 1.14
    );
    this.renderHull(true);
    this.renderHealthBar();

    if (this.currentHealth <= 0) {
      this.alive = false;
      this.setTelegraphState(false);
      const rewardToGrant = this.xpGranted ? 0 : this.config.xpReward;
      this.xpGranted = true;

      if (body) {
        body.setVelocity(0, 0);
        body.setAcceleration(0, 0);
        this.scene.physics.world.disableBody(body);
      }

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
   * Activa únicamente el destello y rebote elástico de impacto para enemigos sincronizados por red
   * (sin modificar la vida autoritativa ni la lógica de combate OFFLINE).
   */
  public triggerNetworkHitVisual(currentTimeMs: number): void {
    if (!this.isAlive()) return;
    this.lastHitTimestampMs = currentTimeMs;
    this.isHitFlashing = true;
    this.hullContainer.setScale(
      this.config.hullShape === 'COLOSSUS_OCTAGON' ? 1.07 : 1.14
    );
    this.renderHull(true);
  }

  public updateVisuals(currentTimeMs: number, deltaMs: number): void {
    if (!this.isAlive()) return;

    const recoveryFactor = Math.min(1, deltaMs * 0.022);
    for (const mount of this.config.weapon.mounts) {
      const currentRecoil = this.barrelRecoilOffsetMap.get(mount.slotId) ?? 0;
      if (currentRecoil > 0.05) {
        const nextRecoil = Phaser.Math.Linear(currentRecoil, 0, recoveryFactor);
        this.barrelRecoilOffsetMap.set(mount.slotId, nextRecoil);
        this.drawBarrelMount(mount, nextRecoil);
      } else if (currentRecoil !== 0) {
        this.barrelRecoilOffsetMap.set(mount.slotId, 0);
        this.drawBarrelMount(mount, 0);
      }
    }

    if (this.hullContainer.scaleX > 1.005) {
      const nextScale = Phaser.Math.Linear(
        this.hullContainer.scaleX,
        1,
        Math.min(1, deltaMs * 0.02)
      );
      this.hullContainer.setScale(nextScale);
    } else if (this.hullContainer.scaleX !== 1) {
      this.hullContainer.setScale(1);
    }

    if (this.isHitFlashing) {
      const stillFlashing =
        currentTimeMs - this.lastHitTimestampMs < this.hitFlashDurationMs;
      if (!stillFlashing) {
        this.isHitFlashing = false;
        this.renderHull(false);
      }
    }

    this.renderAlertRing(currentTimeMs);
    this.renderTelegraphVisual(currentTimeMs);
  }

  private buildBarrels(): void {
    // Conservar telegraphGraphics y destruir únicamente gráficos de cañones previos
    for (const gfx of this.barrelGraphicsMap.values()) {
      gfx.clear();
      gfx.destroy();
    }
    this.barrelGraphicsMap.clear();
    this.barrelRecoilOffsetMap.clear();

    for (const mount of this.config.weapon.mounts) {
      const gfx = this.scene.add.graphics();
      this.barrelGraphicsMap.set(mount.slotId, gfx);
      this.barrelRecoilOffsetMap.set(mount.slotId, 0);
      this.turretContainer.add(gfx);
      this.drawBarrelMount(mount, 0);
    }
  }

  private drawBarrelMount(mount: WeaponMountSpec, recoilOffset: number): void {
    const gfx = this.barrelGraphicsMap.get(mount.slotId);
    if (!gfx) return;

    gfx.clear();
    gfx.setRotation(mount.angleOffsetRad);

    const startX = mount.offsetX - recoilOffset;
    const startY = mount.offsetY - mount.width / 2;

    gfx.fillStyle(this.config.barrelFillColor, 1);
    gfx.lineStyle(2, this.config.barrelStrokeColor, 0.96);
    gfx.fillRect(startX, startY, mount.length, mount.width);
    gfx.strokeRect(startX, startY, mount.length, mount.width);

    // Collar de refuerzo en cañón pesado del Coloso Blindado
    if (this.config.hullShape === 'COLOSSUS_OCTAGON') {
      const collarLen = Math.min(15, mount.length * 0.36);
      gfx.fillStyle(this.config.accentColor ?? 0xb91c1c, 0.95);
      gfx.lineStyle(2, this.config.strokeColor, 1);
      gfx.fillRect(startX, startY - 3, collarLen, mount.width + 6);
      gfx.strokeRect(startX, startY - 3, collarLen, mount.width + 6);
    }

    // Riel acelerador iluminado en el cañón largo del Francotirador
    if (this.config.hullShape === 'SNIPER_PRISM') {
      gfx.lineStyle(2.2, this.config.strokeColor, 0.9);
      gfx.beginPath();
      gfx.moveTo(startX + 4, mount.offsetY);
      gfx.lineTo(startX + mount.length - 4, mount.offsetY);
      gfx.strokePath();

      // Horquilla estabilizadora cerca de la boca
      const forkX = startX + mount.length * 0.56;
      gfx.fillStyle(this.config.primaryColor, 1);
      gfx.lineStyle(1.5, this.config.strokeColor, 1);
      gfx.fillRect(forkX, startY - 2.5, 9, mount.width + 5);
      gfx.strokeRect(forkX, startY - 2.5, 9, mount.width + 5);
    } else {
      // Franja energética central hostil estándar
      gfx.lineStyle(1.6, this.config.barrelMuzzleColor, 0.72);
      gfx.beginPath();
      gfx.moveTo(startX + 4, mount.offsetY);
      gfx.lineTo(startX + mount.length - 5, mount.offsetY);
      gfx.strokePath();
    }

    // Boca incandescente del cañón enemigo
    const muzzleW = mount.width >= 16 ? 6 : 4.5;
    gfx.fillStyle(this.config.barrelMuzzleColor, 0.95);
    gfx.fillRect(
      startX + mount.length - muzzleW,
      startY + 1.8,
      muzzleW,
      Math.max(2, mount.width - 3.6)
    );
  }

  private renderTelegraphVisual(currentTimeMs: number): void {
    this.telegraphGraphics.clear();
    if (!this.telegraphActive) return;

    const mount = this.config.weapon.mounts[0];
    if (!mount) return;

    const muzzleX = mount.offsetX + mount.length + 3;
    const progress = this.telegraphProgress;
    const blink = 0.65 + 0.35 * Math.sin(currentTimeMs * 0.032);
    const beamAlpha = (0.28 + progress * 0.68) * blink;
    const beamWidth = 1.4 + progress * 2.2;

    // Haz de apuntado violeta para advertir al jugador antes del disparo del Francotirador
    this.telegraphGraphics.lineStyle(
      beamWidth + 3,
      this.config.strokeColor,
      beamAlpha * 0.28
    );
    this.telegraphGraphics.beginPath();
    this.telegraphGraphics.moveTo(muzzleX, 0);
    this.telegraphGraphics.lineTo(muzzleX + this.telegraphRangePx, 0);
    this.telegraphGraphics.strokePath();

    this.telegraphGraphics.lineStyle(
      beamWidth,
      progress > 0.72 ? 0xffffff : this.config.coreColor,
      beamAlpha
    );
    this.telegraphGraphics.beginPath();
    this.telegraphGraphics.moveTo(muzzleX, 0);
    this.telegraphGraphics.lineTo(muzzleX + this.telegraphRangePx, 0);
    this.telegraphGraphics.strokePath();

    // Anillo de carga concentrándose en la boca del cañón
    const ringRadius = Math.max(4, 15 * (1 - progress * 0.65));
    this.telegraphGraphics.fillStyle(0xffffff, 0.45 + progress * 0.5);
    this.telegraphGraphics.fillCircle(muzzleX, 0, 3 + progress * 3.5);
    this.telegraphGraphics.lineStyle(2, this.config.strokeColor, 0.92);
    this.telegraphGraphics.strokeCircle(muzzleX, 0, ringRadius);
  }

  private renderAlertRing(currentTimeMs: number): void {
    this.alertRingGraphics.clear();
    if (this.aiState === 'PATROL') return;

    const pulse = 0.5 + 0.5 * Math.sin(currentTimeMs * 0.008);
    const ringRadius = this.config.radius + 7 + pulse * 3;
    const alpha = this.aiState === 'COMBAT' ? 0.42 + pulse * 0.25 : 0.25;

    this.alertRingGraphics.lineStyle(1.8, this.config.strokeColor, alpha);
    this.alertRingGraphics.strokeCircle(0, 0, ringRadius);
  }

  private renderHull(isFlashing: boolean): void {
    this.hullGraphics.clear();

    const r = this.config.radius;
    const primary = isFlashing ? 0xfecdd3 : this.config.primaryColor;
    const stroke = isFlashing ? 0xffffff : this.config.strokeColor;
    const core = isFlashing ? 0xffffff : this.config.coreColor;
    const accent = isFlashing
      ? 0xffffff
      : (this.config.accentColor ?? this.config.strokeColor);

    // 1. Adjuntos específicos por clase para reconocimiento inmediato en combate
    if (this.config.hullShape === 'INTERCEPTOR_DELTA') {
      // Aletas barridas de alta velocidad (rojo/naranja) + doble propulsor trasero
      this.hullGraphics.fillStyle(accent, 0.95);
      this.hullGraphics.lineStyle(1.8, stroke, 1);
      const topWing = [
        new Phaser.Math.Vector2(r * 0.25, -r * 0.45),
        new Phaser.Math.Vector2(-r * 0.95, -r * 1.32),
        new Phaser.Math.Vector2(-r * 1.08, -r * 0.58),
      ];
      const botWing = [
        new Phaser.Math.Vector2(r * 0.25, r * 0.45),
        new Phaser.Math.Vector2(-r * 0.95, r * 1.32),
        new Phaser.Math.Vector2(-r * 1.08, r * 0.58),
      ];
      this.hullGraphics.fillPoints(topWing, true);
      this.hullGraphics.strokePoints(topWing, true);
      this.hullGraphics.fillPoints(botWing, true);
      this.hullGraphics.strokePoints(botWing, true);

      // Boquillas incandescentes traseras
      this.hullGraphics.fillStyle(core, 0.92);
      this.hullGraphics.fillRect(-r - 4, -7, 5, 4);
      this.hullGraphics.fillRect(-r - 4, 3, 5, 4);
    } else if (this.config.hullShape === 'COLOSSUS_OCTAGON') {
      // Blindaje exterior pesado de acero + placas acorazadas en los flancos
      const outerArmor = this.createRegularPolygonPoints(8, r + 6.5, Math.PI / 8);
      this.hullGraphics.lineStyle(3.4, stroke, 0.85);
      this.hullGraphics.strokePoints(outerArmor, true);

      this.hullGraphics.fillStyle(0x1e293b, 0.96);
      this.hullGraphics.lineStyle(2, stroke, 1);
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + Math.PI / 4;
        const px = Math.cos(a) * (r + 2);
        const py = Math.sin(a) * (r + 2);
        this.hullGraphics.fillCircle(px, py, 7.2);
        this.hullGraphics.strokeCircle(px, py, 7.2);
      }
    } else if (this.config.hullShape === 'SNIPER_PRISM') {
      // Estabilizadores violeta traseros de precisión
      this.hullGraphics.fillStyle(primary, 0.95);
      this.hullGraphics.lineStyle(1.8, stroke, 0.95);
      this.hullGraphics.fillRect(-r - 5, -r * 0.55, 8, r * 1.1);
      this.hullGraphics.strokeRect(-r - 5, -r * 0.55, 8, r * 1.1);
    } else if (this.config.armorPlates > 0) {
      // Placas blindadas laterales estándar (Asaltante Solar)
      this.hullGraphics.fillStyle(primary, 0.92);
      this.hullGraphics.lineStyle(2, stroke, 0.95);
      const plateSpan = r * 0.65;
      this.hullGraphics.fillRect(-r * 0.55, -r - 4.5, plateSpan, 5);
      this.hullGraphics.strokeRect(-r * 0.55, -r - 4.5, plateSpan, 5);
      this.hullGraphics.fillRect(-r * 0.55, r - 0.5, plateSpan, 5);
      this.hullGraphics.strokeRect(-r * 0.55, r - 0.5, plateSpan, 5);
    }

    const outerPoints = this.buildChassisVertices(r);
    const innerPoints = this.buildChassisVertices(r * 0.46);

    // 2. Halo exterior hostil
    this.hullGraphics.lineStyle(5.5, stroke, isFlashing ? 0.55 : 0.22);
    this.hullGraphics.strokePoints(outerPoints, true);

    // 3. Chasis geométrico principal
    this.hullGraphics.fillStyle(primary, 0.98);
    this.hullGraphics.lineStyle(
      this.config.hullShape === 'COLOSSUS_OCTAGON' ? 3.2 : 2.4,
      stroke,
      1
    );
    this.hullGraphics.fillPoints(outerPoints, true);
    this.hullGraphics.strokePoints(outerPoints, true);

    // 4. Núcleo geométrico interior
    this.hullGraphics.fillStyle(core, isFlashing ? 0.9 : 0.34);
    this.hullGraphics.lineStyle(1.6, accent, 0.92);
    this.hullGraphics.fillPoints(innerPoints, true);
    this.hullGraphics.strokePoints(innerPoints, true);

    // Segundo núcleo blindado en el Coloso Blindado
    if (this.config.hullShape === 'COLOSSUS_OCTAGON') {
      this.hullGraphics.lineStyle(2, accent, 0.85);
      this.hullGraphics.strokeCircle(0, 0, r * 0.68);
    }

    // 5. Indicador frontal de orientación del tanque enemigo
    this.hullGraphics.fillStyle(core, 0.95);
    this.hullGraphics.fillCircle(r * 0.52, 0, 2.6);
  }

  private buildChassisVertices(radius: number): Phaser.Math.Vector2[] {
    switch (this.config.hullShape) {
      case 'TRIANGLE_CHASSIS':
        return [
          new Phaser.Math.Vector2(radius * 1.24, 0),
          new Phaser.Math.Vector2(-radius * 0.72, radius * 1.02),
          new Phaser.Math.Vector2(-radius * 1.04, radius * 0.48),
          new Phaser.Math.Vector2(-radius * 0.68, 0),
          new Phaser.Math.Vector2(-radius * 1.04, -radius * 0.48),
          new Phaser.Math.Vector2(-radius * 0.72, -radius * 1.02),
        ];
      case 'INTERCEPTOR_DELTA':
        // Triángulo estilizado y afilado hacia el frente (+X)
        return [
          new Phaser.Math.Vector2(radius * 1.42, 0),
          new Phaser.Math.Vector2(-radius * 0.82, radius * 0.96),
          new Phaser.Math.Vector2(-radius * 0.54, 0),
          new Phaser.Math.Vector2(-radius * 0.82, -radius * 0.96),
        ];
      case 'COLOSSUS_OCTAGON':
        return this.createRegularPolygonPoints(8, radius, Math.PI / 8);
      case 'SNIPER_PRISM':
        // Prisma alargado angular de precisión
        return [
          new Phaser.Math.Vector2(radius * 1.28, 0),
          new Phaser.Math.Vector2(radius * 0.15, radius * 0.82),
          new Phaser.Math.Vector2(-radius * 1.05, radius * 0.58),
          new Phaser.Math.Vector2(-radius * 1.05, -radius * 0.58),
          new Phaser.Math.Vector2(radius * 0.15, -radius * 0.82),
        ];
      case 'STAR_CORE': {
        const pts: Phaser.Math.Vector2[] = [];
        for (let i = 0; i < 10; i++) {
          const angle = (i * Math.PI) / 5;
          const dist = i % 2 === 0 ? radius * 1.12 : radius * 0.74;
          pts.push(
            new Phaser.Math.Vector2(
              Math.cos(angle) * dist,
              Math.sin(angle) * dist
            )
          );
        }
        return pts;
      }
      case 'PENTAGON_CHASSIS':
      default:
        return this.createRegularPolygonPoints(5, radius, 0);
    }
  }

  private createRegularPolygonPoints(
    sides: number,
    radius: number,
    angleOffsetRad: number
  ): Phaser.Math.Vector2[] {
    const pts: Phaser.Math.Vector2[] = [];
    for (let i = 0; i < sides; i++) {
      const angle = (i * Math.PI * 2) / sides + angleOffsetRad;
      pts.push(
        new Phaser.Math.Vector2(
          Math.cos(angle) * radius,
          Math.sin(angle) * radius
        )
      );
    }
    return pts;
  }

  private renderHealthBar(): void {
    this.healthBarGraphics.clear();

    if (
      this.currentHealth >= this.config.maxHealth ||
      this.currentHealth <= 0
    ) {
      return;
    }

    const barWidth = Math.max(42, this.config.radius * 1.9);
    const barHeight = this.config.hullShape === 'COLOSSUS_OCTAGON' ? 7 : 6;
    const offsetY = this.config.radius + 14;
    const startX = -barWidth / 2;

    const ratio = Phaser.Math.Clamp(
      this.currentHealth / this.config.maxHealth,
      0,
      1
    );

    this.healthBarGraphics.fillStyle(0x020617, 0.92);
    this.healthBarGraphics.lineStyle(1, 0x475569, 0.95);
    this.healthBarGraphics.fillRect(startX, offsetY, barWidth, barHeight);
    this.healthBarGraphics.strokeRect(startX, offsetY, barWidth, barHeight);

    const fillColor = ratio <= 0.28 ? 0xf43f5e : this.config.strokeColor;
    this.healthBarGraphics.fillStyle(fillColor, 0.98);
    this.healthBarGraphics.fillRect(
      startX + 1,
      offsetY + 1,
      Math.max(2, (barWidth - 2) * ratio),
      barHeight - 2
    );
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.alive = false;

    const body = this.getPhysicsBody();
    if (body) {
      this.scene.physics.world.disableBody(body);
    }

    this.alertRingGraphics.clear();
    this.alertRingGraphics.destroy();
    this.telegraphGraphics.clear();
    this.telegraphGraphics.destroy();
    this.hullGraphics.clear();
    this.hullGraphics.destroy();
    this.healthBarGraphics.clear();
    this.healthBarGraphics.destroy();

    for (const gfx of this.barrelGraphicsMap.values()) {
      gfx.clear();
      gfx.destroy();
    }
    this.barrelGraphicsMap.clear();
    this.barrelRecoilOffsetMap.clear();

    this.turretContainer.removeAll(true);
    this.turretContainer.destroy();
    this.hullContainer.removeAll(true);
    this.hullContainer.destroy();

    this.rootContainer.removeAll(true);
    this.rootContainer.setActive(false);
    this.rootContainer.setVisible(false);
    this.rootContainer.destroy();
  }
}
