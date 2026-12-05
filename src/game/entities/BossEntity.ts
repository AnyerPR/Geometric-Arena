import Phaser from 'phaser';
import {
  BossArchetypeConfigSpec,
  BossAttackKind,
  DamageApplicationResult,
  IDamageableTarget,
  Vector2D,
} from '../types/GameTypes';

interface DashTrailEcho {
  x: number;
  y: number;
  rotationRad: number;
  createdAtMs: number;
  durationMs: number;
}

/**
 * Entidad de Jefe de Guerra geométrico controlado por IA.
 * Representa verdaderas naves nodrizas y fortalezas móviles con:
 * - Geometría multicapa propia para cada uno de los 5 jefes.
 * - Múltiples torretas y cañones visibles con retroceso animado.
 * - Aura y transformación visual al entrar en Fase de Furia (< 30 % HP).
 * - Indicadores de preparación de ataques (láseres, corredores de embestida, ondas sísmicas).
 * - Estelas energéticas e indicador previo durante los DASH.
 */
export class BossEntity implements IDamageableTarget {
  public readonly id: string;
  public readonly config: BossArchetypeConfigSpec;

  private readonly scene: Phaser.Scene;
  private readonly rootContainer: Phaser.GameObjects.Container;
  private readonly worldFxGraphics: Phaser.GameObjects.Graphics;
  private readonly auraGraphics: Phaser.GameObjects.Graphics;
  private readonly hullContainer: Phaser.GameObjects.Container;
  private readonly hullGraphics: Phaser.GameObjects.Graphics;
  private readonly coreContainer: Phaser.GameObjects.Container;
  private readonly coreGraphics: Phaser.GameObjects.Graphics;
  private readonly turretContainer: Phaser.GameObjects.Container;
  private readonly turretGraphics: Phaser.GameObjects.Graphics;
  private readonly telegraphGraphics: Phaser.GameObjects.Graphics;
  private readonly hudBarGraphics: Phaser.GameObjects.Graphics;
  private readonly nameText: Phaser.GameObjects.Text;

  private readonly hitByProjectileIds: Set<string> = new Set();

  private currentHealth: number;
  private hullRotationRad: number = 0;
  private aimAngleRad: number = 0;
  private barrelRecoilPx: number = 0;

  private isEnraged: boolean = false;
  private furyActivationTimestampMs: number = -Infinity;

  private isDashing: boolean = false;
  private dashTelegraphActive: boolean = false;
  private dashTelegraphAngleRad: number = 0;
  private dashTelegraphProgress: number = 0;
  private dashEchoes: DashTrailEcho[] = [];
  private lastDashEchoSpawnMs: number = -Infinity;

  private activeTelegraphKind: BossAttackKind | null = null;
  private activeTelegraphProgress: number = 0;
  private activeTelegraphAngleRad: number = 0;
  private isChargingLunge: boolean = false;

  private lastDamageTimestampMs: number = -Infinity;
  private readonly hitFlashDurationMs: number = 140;
  private destroyed: boolean = false;

  constructor(
    scene: Phaser.Scene,
    id: string,
    config: BossArchetypeConfigSpec,
    spawnPosition: Vector2D
  ) {
    this.scene = scene;
    this.id = id;
    this.config = config;
    this.currentHealth = config.maxHealth;

    this.worldFxGraphics = this.scene.add.graphics();
    this.worldFxGraphics.setDepth(17);

    this.rootContainer = this.scene.add.container(
      spawnPosition.x,
      spawnPosition.y
    );
    this.rootContainer.setDepth(18);
    this.rootContainer.setData('bossEntity', this);
    this.rootContainer.setData('bossId', this.id);

    this.auraGraphics = this.scene.add.graphics();
    this.telegraphGraphics = this.scene.add.graphics();

    this.hullContainer = this.scene.add.container(0, 0);
    this.hullGraphics = this.scene.add.graphics();
    this.hullContainer.add(this.hullGraphics);

    this.coreContainer = this.scene.add.container(0, 0);
    this.coreGraphics = this.scene.add.graphics();
    this.coreContainer.add(this.coreGraphics);

    this.turretContainer = this.scene.add.container(0, 0);
    this.turretGraphics = this.scene.add.graphics();
    this.turretContainer.add(this.turretGraphics);

    this.hudBarGraphics = this.scene.add.graphics();

    this.nameText = this.scene.add.text(
      0,
      -this.config.radius - 32,
      this.config.displayName.toUpperCase(),
      {
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: '11px',
        fontStyle: 'bold',
        color: '#f8fafc',
        stroke: '#020617',
        strokeThickness: 4,
      }
    );
    this.nameText.setOrigin(0.5, 0.5);

    this.rootContainer.add([
      this.auraGraphics,
      this.telegraphGraphics,
      this.hullContainer,
      this.coreContainer,
      this.turretContainer,
      this.hudBarGraphics,
      this.nameText,
    ]);

    this.scene.physics.world.enable(this.rootContainer);
    const body = this.getPhysicsBody();
    if (body) {
      body.setCircle(
        config.radius,
        -config.radius,
        -config.radius
      );
      body.setAllowGravity(false);
      body.setCollideWorldBounds(true);
    }

    this.renderBossHull(false);
    this.renderBossCore(false);
    this.renderBossTurrets(false, 0);
    this.renderWorldHealthBar();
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
    if (this.destroyed) return;
    this.rootContainer.setPosition(x, y);
  }

  public getRadius(): number {
    return this.config.radius;
  }

  public isAlive(): boolean {
    return !this.destroyed && this.currentHealth > 0;
  }

  public isDestroyed(): boolean {
    return this.destroyed;
  }

  public getCurrentHealth(): number {
    return this.currentHealth;
  }

  public getMaxHealth(): number {
    return this.config.maxHealth;
  }

  public getHealthRatio(): number {
    return this.config.maxHealth > 0
      ? Phaser.Math.Clamp(this.currentHealth / this.config.maxHealth, 0, 1)
      : 0;
  }

  public getIsEnraged(): boolean {
    return this.isEnraged;
  }

  public setEnragedState(enraged: boolean, currentTimeMs: number): void {
    if (this.isEnraged === enraged) return;
    this.isEnraged = enraged;
    if (enraged) {
      this.furyActivationTimestampMs = currentTimeMs;
      this.hullContainer.setScale(1.22);
      this.nameText.setText(`⚡ ${this.config.displayName.toUpperCase()} · FURIA ⚡`);
      this.nameText.setColor('#fef08a');
    } else {
      this.nameText.setText(this.config.displayName.toUpperCase());
      this.nameText.setColor('#f8fafc');
    }
    this.renderBossHull(false);
    this.renderBossCore(false);
    this.renderBossTurrets(false, this.barrelRecoilPx);
    this.renderWorldHealthBar();
  }

  public setHullRotation(angleRad: number): void {
    this.hullRotationRad = angleRad;
    this.hullContainer.setRotation(angleRad);
  }

  public getHullRotation(): number {
    return this.hullRotationRad;
  }

  public setAimAngle(angleRad: number): void {
    this.aimAngleRad = angleRad;
    this.turretContainer.setRotation(angleRad);
  }

  public getAimAngle(): number {
    return this.aimAngleRad;
  }

  public triggerBarrelRecoil(recoilPx: number = 8): void {
    this.barrelRecoilPx = Math.max(this.barrelRecoilPx, recoilPx);
    this.renderBossTurrets(false, this.barrelRecoilPx);
  }

  public setAttackTelegraphState(
    kind: BossAttackKind | null,
    progress: number,
    angleRad: number
  ): void {
    this.activeTelegraphKind = kind;
    this.activeTelegraphProgress = Phaser.Math.Clamp(progress, 0, 1);
    this.activeTelegraphAngleRad = angleRad;
  }

  public setChargingLungeState(charging: boolean): void {
    this.isChargingLunge = charging;
  }

  public getIsChargingLunge(): boolean {
    return this.isChargingLunge;
  }

  public setDashVisualState(
    dashing: boolean,
    telegraphActive: boolean,
    telegraphAngleRad: number,
    telegraphProgress: number
  ): void {
    this.isDashing = dashing;
    this.dashTelegraphActive = telegraphActive;
    this.dashTelegraphAngleRad = telegraphAngleRad;
    this.dashTelegraphProgress = Phaser.Math.Clamp(telegraphProgress, 0, 1);
  }

  public getIsDashing(): boolean {
    return this.isDashing;
  }

  public hasBeenHitByProjectile(projectileId: string): boolean {
    return this.hitByProjectileIds.has(projectileId);
  }

  public registerProjectileHit(projectileId: string): void {
    this.hitByProjectileIds.add(projectileId);
    if (this.hitByProjectileIds.size > 600) {
      const oldest = this.hitByProjectileIds.values().next().value;
      if (oldest) {
        this.hitByProjectileIds.delete(oldest);
      }
    }
  }

  public applyDamage(
    damageAmount: number,
    _sourceOwnerId: string,
    hitAngleRad: number,
    currentTimeMs: number
  ): DamageApplicationResult {
    if (!this.isAlive() || damageAmount <= 0) {
      return {
        applied: false,
        targetId: this.id,
        damageDealt: 0,
        remainingHealth: this.currentHealth,
        maxHealth: this.config.maxHealth,
        destroyed: !this.isAlive(),
        xpReward: 0,
        targetPosition: this.getPosition(),
      };
    }

    const armorReduction = Phaser.Math.Clamp(
      this.config.armorDamageReduction ?? 0,
      0,
      0.55
    );
    const effectiveDamage = Math.max(
      1,
      Math.round(damageAmount * (1 - armorReduction))
    );

    const prevHp = this.currentHealth;
    this.currentHealth = Math.max(0, this.currentHealth - effectiveDamage);
    const actualDamage = prevHp - this.currentHealth;
    this.lastDamageTimestampMs = currentTimeMs;

    this.hullContainer.setScale(1.07);
    this.renderBossHull(true);
    this.renderBossCore(true);
    this.renderBossTurrets(true, this.barrelRecoilPx);
    this.renderWorldHealthBar();

    const body = this.getPhysicsBody();
    if (body && body.enable && !this.isDashing && !this.isChargingLunge) {
      const knockback = 18 * (1 - armorReduction * 0.65);
      body.setVelocity(
        body.velocity.x + Math.cos(hitAngleRad) * knockback,
        body.velocity.y + Math.sin(hitAngleRad) * knockback
      );
    }

    const justDestroyed = prevHp > 0 && this.currentHealth === 0;

    return {
      applied: actualDamage > 0,
      targetId: this.id,
      damageDealt: actualDamage,
      remainingHealth: this.currentHealth,
      maxHealth: this.config.maxHealth,
      destroyed: justDestroyed,
      xpReward: justDestroyed ? this.config.xpReward : 0,
      targetPosition: this.getPosition(),
    };
  }

  /**
   * Permite forzar la vida del jefe justo al umbral de Furia (< 30 % HP) para pruebas controladas.
   */
  public forceHealthToFuryThresholdForTesting(): void {
    const targetHp = Math.max(
      1,
      Math.floor(this.config.maxHealth * (this.config.furyThresholdRatio - 0.03))
    );
    if (this.currentHealth > targetHp) {
      this.currentHealth = targetHp;
    }
    this.renderWorldHealthBar();
  }

  public updateVisuals(currentTimeMs: number, deltaMs: number): void {
    if (this.destroyed) return;

    // Rotación continua del reactor/núcleo interno del jefe
    const coreSpinSpeed = this.isEnraged ? 0.0034 : 0.0016;
    this.coreContainer.setRotation(
      this.coreContainer.rotation + coreSpinSpeed * deltaMs
    );

    if (this.barrelRecoilPx > 0.05) {
      this.barrelRecoilPx = Phaser.Math.Linear(
        this.barrelRecoilPx,
        0,
        Math.min(1, deltaMs * 0.022)
      );
    } else {
      this.barrelRecoilPx = 0;
    }

    const isFlashing =
      currentTimeMs - this.lastDamageTimestampMs < this.hitFlashDurationMs;
    this.renderBossHull(isFlashing);
    this.renderBossCore(isFlashing);
    this.renderBossTurrets(isFlashing, this.barrelRecoilPx);

    if (this.hullContainer.scaleX > 1.004) {
      const nextScale = Phaser.Math.Linear(
        this.hullContainer.scaleX,
        1,
        Math.min(1, deltaMs * 0.018)
      );
      this.hullContainer.setScale(nextScale);
    } else if (this.hullContainer.scaleX !== 1) {
      this.hullContainer.setScale(1);
    }

    // Registrar estelas durante DASH o Embestida
    if (
      (this.isDashing || this.isChargingLunge) &&
      currentTimeMs - this.lastDashEchoSpawnMs >= 45
    ) {
      this.lastDashEchoSpawnMs = currentTimeMs;
      const pos = this.getPosition();
      this.dashEchoes.push({
        x: pos.x,
        y: pos.y,
        rotationRad: this.hullRotationRad,
        createdAtMs: currentTimeMs,
        durationMs: 280,
      });
    }

    this.renderFuryAndMovementAura(currentTimeMs);
    this.renderTelegraphVisuals(currentTimeMs);
    this.renderDashEchoes(currentTimeMs);
    this.renderWorldHealthBar();
  }

  private renderFuryAndMovementAura(currentTimeMs: number): void {
    this.auraGraphics.clear();
    const r = this.config.radius;
    const pulse = 0.5 + 0.5 * Math.sin(currentTimeMs * 0.008);

    // Anillo táctico de presencia de jefe
    const auraColor = this.isEnraged
      ? this.config.furyAuraColor
      : this.config.strokeColor;
    this.auraGraphics.lineStyle(
      this.isEnraged ? 3.2 : 1.8,
      auraColor,
      this.isEnraged ? 0.5 + pulse * 0.35 : 0.22
    );
    this.auraGraphics.strokeCircle(0, 0, r + 12 + pulse * 4);

    if (this.isEnraged) {
      // Aura de energía de Furia (< 30 % HP) con corona octogonal giratoria y destello inicial
      this.auraGraphics.fillStyle(
        this.config.furyAuraColor,
        0.11 + pulse * 0.08
      );
      this.auraGraphics.fillCircle(0, 0, r + 20 + pulse * 6);

      const furyRingPts: Phaser.Math.Vector2[] = [];
      const rot = -currentTimeMs * 0.0025;
      for (let i = 0; i < 8; i++) {
        const a = rot + (i * Math.PI) / 4;
        const rad = r + 18 + (i % 2 === 0 ? 6 : -2);
        furyRingPts.push(
          new Phaser.Math.Vector2(Math.cos(a) * rad, Math.sin(a) * rad)
        );
      }
      this.auraGraphics.lineStyle(2.4, 0xfef08a, 0.78);
      this.auraGraphics.strokePoints(furyRingPts, true);

      const sinceFury = currentTimeMs - this.furyActivationTimestampMs;
      if (sinceFury >= 0 && sinceFury < 650) {
        const prog = sinceFury / 650;
        this.auraGraphics.lineStyle(5 * (1 - prog), 0xfef08a, 1 - prog);
        this.auraGraphics.strokeCircle(0, 0, r + prog * 130);
      }
    }

    if (this.isChargingLunge) {
      this.auraGraphics.lineStyle(4, 0xfef08a, 0.9);
      this.auraGraphics.strokeCircle(0, 0, r + 15);
    }
  }

  private renderTelegraphVisuals(currentTimeMs: number): void {
    this.telegraphGraphics.clear();
    const r = this.config.radius;

    // 1. Señal visual previa a un DASH ofensivo del jefe
    if (this.dashTelegraphActive && this.dashTelegraphProgress > 0) {
      const p = this.dashTelegraphProgress;
      const dashLen = 190;
      const cos = Math.cos(this.dashTelegraphAngleRad);
      const sin = Math.sin(this.dashTelegraphAngleRad);
      const perpX = -sin;
      const perpY = cos;

      this.telegraphGraphics.lineStyle(2.5, 0xfef08a, 0.45 + p * 0.5);
      this.telegraphGraphics.beginPath();
      this.telegraphGraphics.moveTo(cos * (r + 8), sin * (r + 8));
      this.telegraphGraphics.lineTo(cos * (r + dashLen), sin * (r + dashLen));
      this.telegraphGraphics.strokePath();

      // Punta de flecha de vector de DASH
      const tipX = cos * (r + dashLen);
      const tipY = sin * (r + dashLen);
      const arrowPts = [
        new Phaser.Math.Vector2(tipX, tipY),
        new Phaser.Math.Vector2(
          tipX - cos * 22 + perpX * 14,
          tipY - sin * 22 + perpY * 14
        ),
        new Phaser.Math.Vector2(
          tipX - cos * 22 - perpX * 14,
          tipY - sin * 22 - perpY * 14
        ),
      ];
      this.telegraphGraphics.fillStyle(0xfef08a, 0.75);
      this.telegraphGraphics.fillPoints(arrowPts, true);
    }

    // 2. Indicadores de preparación de ataques peligrosos
    if (!this.activeTelegraphKind || this.activeTelegraphProgress <= 0) {
      return;
    }

    const p = this.activeTelegraphProgress;
    const baseAngle = this.activeTelegraphAngleRad;

    if (
      this.activeTelegraphKind === 'PRECISION_SNIPER_BEAM' ||
      this.activeTelegraphKind === 'CONVERGING_LANCES'
    ) {
      const beamCount =
        this.activeTelegraphKind === 'CONVERGING_LANCES' ? 5 : 1;
      const spread = 0.64;

      for (let i = 0; i < beamCount; i++) {
        const offset =
          beamCount === 1 ? 0 : -spread / 2 + (spread * i) / (beamCount - 1);
        const angle = baseAngle + offset;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const startDist = r + 20;
        const beamLen = 840;

        this.telegraphGraphics.lineStyle(
          1.6 + p * 2.6,
          0xe879f9,
          0.32 + p * 0.62
        );
        this.telegraphGraphics.beginPath();
        this.telegraphGraphics.moveTo(cos * startDist, sin * startDist);
        this.telegraphGraphics.lineTo(
          cos * (startDist + beamLen),
          sin * (startDist + beamLen)
        );
        this.telegraphGraphics.strokePath();
      }
    } else if (this.activeTelegraphKind === 'CHARGE_LUNGE') {
      // Carril rectangular de embestida
      const cos = Math.cos(baseAngle);
      const sin = Math.sin(baseAngle);
      const perpX = -sin;
      const perpY = cos;
      const halfW = r * 0.85;
      const laneLen = 460;

      const lanePts = [
        new Phaser.Math.Vector2(
          cos * r + perpX * halfW,
          sin * r + perpY * halfW
        ),
        new Phaser.Math.Vector2(
          cos * (r + laneLen) + perpX * halfW,
          sin * (r + laneLen) + perpY * halfW
        ),
        new Phaser.Math.Vector2(
          cos * (r + laneLen) - perpX * halfW,
          sin * (r + laneLen) - perpY * halfW
        ),
        new Phaser.Math.Vector2(
          cos * r - perpX * halfW,
          sin * r - perpY * halfW
        ),
      ];
      this.telegraphGraphics.fillStyle(0xf97316, 0.12 + p * 0.16);
      this.telegraphGraphics.lineStyle(2.5, 0xfef08a, 0.45 + p * 0.5);
      this.telegraphGraphics.fillPoints(lanePts, true);
      this.telegraphGraphics.strokePoints(lanePts, true);
    } else if (this.activeTelegraphKind === 'SEISMIC_SHOCKWAVE') {
      // Anillo sísmico de advertencia en el suelo alrededor del Titán
      const maxAoe = 330;
      this.telegraphGraphics.fillStyle(0xef4444, 0.08 + p * 0.14);
      this.telegraphGraphics.fillCircle(0, 0, maxAoe * p);
      this.telegraphGraphics.lineStyle(3, 0xfca5a5, 0.5 + p * 0.45);
      this.telegraphGraphics.strokeCircle(0, 0, maxAoe);
      this.telegraphGraphics.lineStyle(2, 0xfef08a, 0.8);
      this.telegraphGraphics.strokeCircle(0, 0, maxAoe * p);
    } else {
      // Anillo de carga energética frontal/radial para ráfagas y obuses
      const pulseR = r + 14 + (1 - p) * 18;
      this.telegraphGraphics.lineStyle(
        2.5 + p * 2,
        this.isEnraged ? 0xfef08a : this.config.strokeColor,
        0.35 + p * 0.6
      );
      this.telegraphGraphics.strokeCircle(0, 0, pulseR);
      const flash = 0.5 + 0.5 * Math.sin(currentTimeMs * 0.025);
      this.telegraphGraphics.fillStyle(0xffffff, 0.35 + flash * 0.4);
      this.telegraphGraphics.fillCircle(
        Math.cos(baseAngle) * (r + 16),
        Math.sin(baseAngle) * (r + 16),
        6 + p * 6
      );
    }
  }

  private renderDashEchoes(currentTimeMs: number): void {
    this.worldFxGraphics.clear();
    this.dashEchoes = this.dashEchoes.filter(
      (e) => currentTimeMs - e.createdAtMs < e.durationMs
    );

    const r = this.config.radius;
    const color = this.isEnraged
      ? this.config.furyAuraColor
      : this.config.strokeColor;

    for (const echo of this.dashEchoes) {
      const prog = Phaser.Math.Clamp(
        (currentTimeMs - echo.createdAtMs) / echo.durationMs,
        0,
        1
      );
      const alpha = (1 - prog) * 0.42;
      this.worldFxGraphics.lineStyle(2.5, color, alpha);
      this.worldFxGraphics.strokeCircle(
        echo.x,
        echo.y,
        r * (1 - prog * 0.22)
      );
    }
  }

  private renderBossHull(isFlashing: boolean): void {
    this.hullGraphics.clear();

    const r = this.config.radius;
    const primary = isFlashing
      ? 0xffffff
      : this.isEnraged
        ? this.config.furyPrimaryColor
        : this.config.primaryColor;
    const stroke = isFlashing
      ? 0xfef08a
      : this.isEnraged
        ? this.config.furyStrokeColor
        : this.config.strokeColor;
    const accent = isFlashing ? 0xffffff : this.config.accentColor;

    // Halo exterior del chasis
    this.hullGraphics.lineStyle(7, stroke, isFlashing ? 0.65 : 0.24);
    this.strokeBossSilhouette(r + 3);

    // Chasis principal de máquina de guerra
    this.hullGraphics.fillStyle(primary, 0.98);
    this.hullGraphics.lineStyle(3.6, stroke, 1);
    this.fillAndStrokeBossSilhouette(r);

    // Subestructuras específicas según la personalidad de cada jefe
    if (this.config.hullShape === 'MOTHERSHIP_DELTA') {
      // Hangares laterales y puente de mando triangular de la Nave Nodriza Carmesí
      const leftBay = [
        new Phaser.Math.Vector2(r * 0.15, -r * 0.45),
        new Phaser.Math.Vector2(-r * 0.65, -r * 1.05),
        new Phaser.Math.Vector2(-r * 0.95, -r * 0.55),
      ];
      const rightBay = [
        new Phaser.Math.Vector2(r * 0.15, r * 0.45),
        new Phaser.Math.Vector2(-r * 0.65, r * 1.05),
        new Phaser.Math.Vector2(-r * 0.95, r * 0.55),
      ];
      this.hullGraphics.fillStyle(accent, 0.85);
      this.hullGraphics.lineStyle(2.4, stroke, 0.95);
      this.hullGraphics.fillPoints(leftBay, true);
      this.hullGraphics.strokePoints(leftBay, true);
      this.hullGraphics.fillPoints(rightBay, true);
      this.hullGraphics.strokePoints(rightBay, true);
    } else if (this.config.hullShape === 'SOLAR_DREADNOUGHT') {
      // 5 grandes placas solares blindadas perimetrales del Destructor Solar
      for (let i = 0; i < 5; i++) {
        const a = (i * Math.PI * 2) / 5;
        const px = Math.cos(a) * (r * 0.82);
        const py = Math.sin(a) * (r * 0.82);
        this.hullGraphics.fillStyle(accent, 0.88);
        this.hullGraphics.lineStyle(2.2, stroke, 0.95);
        this.hullGraphics.fillCircle(px, py, 12);
        this.hullGraphics.strokeCircle(px, py, 12);
      }
    } else if (this.config.hullShape === 'VORTEX_RAPTOR') {
      // Cuchillas aerodinámicas delanteras y reactores gemelos del Depredador Vórtice
      const topBlade = [
        new Phaser.Math.Vector2(r * 0.55, -r * 0.35),
        new Phaser.Math.Vector2(-r * 0.4, -r * 1.15),
        new Phaser.Math.Vector2(-r * 0.85, -r * 0.45),
      ];
      const botBlade = [
        new Phaser.Math.Vector2(r * 0.55, r * 0.35),
        new Phaser.Math.Vector2(-r * 0.4, r * 1.15),
        new Phaser.Math.Vector2(-r * 0.85, r * 0.45),
      ];
      this.hullGraphics.fillStyle(accent, 0.9);
      this.hullGraphics.lineStyle(2.4, stroke, 1);
      this.hullGraphics.fillPoints(topBlade, true);
      this.hullGraphics.strokePoints(topBlade, true);
      this.hullGraphics.fillPoints(botBlade, true);
      this.hullGraphics.strokePoints(botBlade, true);
    } else if (this.config.hullShape === 'SIEGE_CITADEL') {
      // Bastiones octogonales exteriores de acero del Titán de Asedio
      const innerOct = this.buildRegularPolygon(8, r * 0.72, Math.PI / 8);
      this.hullGraphics.lineStyle(3, accent, 0.9);
      this.hullGraphics.strokePoints(innerOct, true);
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        const bx = Math.cos(a) * (r - 2);
        const by = Math.sin(a) * (r - 2);
        this.hullGraphics.fillStyle(0x334155, 0.95);
        this.hullGraphics.lineStyle(2, stroke, 0.95);
        this.hullGraphics.fillCircle(bx, by, 9.5);
        this.hullGraphics.strokeCircle(bx, by, 9.5);
      }
    } else if (this.config.hullShape === 'VOID_OCULUS') {
      // Anillos prismáticos de enfoque cuántico del Ojo del Vacío
      const diamondInner = this.buildRegularPolygon(4, r * 0.74, Math.PI / 4);
      this.hullGraphics.lineStyle(2.4, stroke, 0.9);
      this.hullGraphics.strokePoints(diamondInner, true);
    }
  }

  private renderBossCore(isFlashing: boolean): void {
    this.coreGraphics.clear();
    const r = this.config.radius;
    const coreColor = isFlashing
      ? 0xffffff
      : this.isEnraged
        ? 0xfef08a
        : this.config.coreColor;
    const stroke = this.isEnraged
      ? this.config.furyStrokeColor
      : this.config.strokeColor;

    // Anillo de reactor giratorio interno
    const sides = this.config.hullShape === 'SIEGE_CITADEL' ? 8 : 6;
    const corePoly = this.buildRegularPolygon(sides, r * 0.42, 0);
    this.coreGraphics.fillStyle(coreColor, 0.34);
    this.coreGraphics.lineStyle(2.4, stroke, 0.95);
    this.coreGraphics.fillPoints(corePoly, true);
    this.coreGraphics.strokePoints(corePoly, true);

    if (this.config.hullShape === 'VOID_OCULUS') {
      // Pupila abisal luminosa exclusiva del Ojo del Vacío
      this.coreGraphics.fillStyle(0xf5d0fe, 0.95);
      this.coreGraphics.fillEllipse(0, 0, r * 0.48, r * 0.26);
      this.coreGraphics.fillStyle(0x3b0764, 0.95);
      this.coreGraphics.fillCircle(r * 0.05, 0, r * 0.1);
    } else {
      this.coreGraphics.fillStyle(coreColor, 0.92);
      this.coreGraphics.fillCircle(0, 0, r * 0.18);
    }
  }

  private renderBossTurrets(isFlashing: boolean, recoilPx: number): void {
    this.turretGraphics.clear();
    const fill = isFlashing ? 0xffffff : this.config.barrelFillColor;
    const stroke = isFlashing
      ? 0xfef08a
      : this.isEnraged
        ? this.config.furyStrokeColor
        : this.config.barrelStrokeColor;
    const muzzle = isFlashing
      ? 0xffffff
      : this.isEnraged
        ? 0xfef08a
        : this.config.barrelMuzzleColor;

    for (const mount of this.config.mounts) {
      const cos = Math.cos(mount.angleOffsetRad);
      const sin = Math.sin(mount.angleOffsetRad);
      const perpX = -sin;
      const perpY = cos;

      const baseX = mount.offsetX - recoilPx;
      const baseY = mount.offsetY;
      const halfW = mount.width / 2;

      const p1 = new Phaser.Math.Vector2(
        baseX + perpX * halfW,
        baseY + perpY * halfW
      );
      const p2 = new Phaser.Math.Vector2(
        baseX + cos * mount.length + perpX * halfW,
        baseY + sin * mount.length + perpY * halfW
      );
      const p3 = new Phaser.Math.Vector2(
        baseX + cos * mount.length - perpX * halfW,
        baseY + sin * mount.length - perpY * halfW
      );
      const p4 = new Phaser.Math.Vector2(
        baseX - perpX * halfW,
        baseY - perpY * halfW
      );

      this.turretGraphics.fillStyle(fill, 1);
      this.turretGraphics.lineStyle(2.2, stroke, 0.96);
      this.turretGraphics.fillPoints([p1, p2, p3, p4], true);
      this.turretGraphics.strokePoints([p1, p2, p3, p4], true);

      // Boca energética del cañón
      const muzzleX = baseX + cos * (mount.length - 4);
      const muzzleY = baseY + sin * (mount.length - 4);
      this.turretGraphics.fillStyle(muzzle, 0.96);
      this.turretGraphics.fillCircle(
        muzzleX,
        muzzleY,
        Math.max(3, mount.width * 0.34)
      );
    }

    // Cúpula central de torreta
    this.turretGraphics.fillStyle(fill, 0.95);
    this.turretGraphics.lineStyle(2.4, stroke, 0.95);
    this.turretGraphics.fillCircle(0, 0, this.config.radius * 0.24);
    this.turretGraphics.strokeCircle(0, 0, this.config.radius * 0.24);
  }

  private renderWorldHealthBar(): void {
    this.hudBarGraphics.clear();
    if (!this.isAlive()) return;

    const r = this.config.radius;
    const barWidth = Math.max(88, r * 1.45);
    const barHeight = 7;
    const x = -barWidth / 2;
    const y = -r - 22;

    const ratio = this.getHealthRatio();
    const fillColor = this.isEnraged
      ? 0xfacc15
      : ratio > 0.5
        ? 0xf43f5e
        : 0xf97316;

    this.hudBarGraphics.fillStyle(0x020617, 0.9);
    this.hudBarGraphics.lineStyle(1.4, 0x475569, 0.95);
    this.hudBarGraphics.fillRect(x, y, barWidth, barHeight);
    this.hudBarGraphics.strokeRect(x, y, barWidth, barHeight);

    this.hudBarGraphics.fillStyle(fillColor, 0.96);
    this.hudBarGraphics.fillRect(
      x + 1,
      y + 1,
      Math.max(2, (barWidth - 2) * ratio),
      barHeight - 2
    );

    // Marca del umbral de Furia (30%)
    const furyTickX = x + barWidth * this.config.furyThresholdRatio;
    this.hudBarGraphics.lineStyle(1.5, 0xfef08a, 0.85);
    this.hudBarGraphics.beginPath();
    this.hudBarGraphics.moveTo(furyTickX, y - 1);
    this.hudBarGraphics.lineTo(furyTickX, y + barHeight + 1);
    this.hudBarGraphics.strokePath();
  }

  private fillAndStrokeBossSilhouette(radius: number): void {
    const pts = this.buildBossSilhouetteVertices(radius);
    this.hullGraphics.fillPoints(pts, true);
    this.hullGraphics.strokePoints(pts, true);
  }

  private strokeBossSilhouette(radius: number): void {
    const pts = this.buildBossSilhouetteVertices(radius);
    this.hullGraphics.strokePoints(pts, true);
  }

  private buildBossSilhouetteVertices(radius: number): Phaser.Math.Vector2[] {
    if (this.config.hullShape === 'MOTHERSHIP_DELTA') {
      return [
        new Phaser.Math.Vector2(radius * 1.18, 0),
        new Phaser.Math.Vector2(radius * 0.25, radius * 0.65),
        new Phaser.Math.Vector2(-radius * 0.45, radius * 1.05),
        new Phaser.Math.Vector2(-radius * 0.95, radius * 0.72),
        new Phaser.Math.Vector2(-radius * 0.75, 0),
        new Phaser.Math.Vector2(-radius * 0.95, -radius * 0.72),
        new Phaser.Math.Vector2(-radius * 0.45, -radius * 1.05),
        new Phaser.Math.Vector2(radius * 0.25, -radius * 0.65),
      ];
    }

    if (this.config.hullShape === 'SOLAR_DREADNOUGHT') {
      return this.buildRegularPolygon(5, radius, 0);
    }

    if (this.config.hullShape === 'VORTEX_RAPTOR') {
      return [
        new Phaser.Math.Vector2(radius * 1.26, 0),
        new Phaser.Math.Vector2(radius * 0.18, radius * 0.56),
        new Phaser.Math.Vector2(-radius * 0.52, radius * 1.08),
        new Phaser.Math.Vector2(-radius * 1.05, radius * 0.35),
        new Phaser.Math.Vector2(-radius * 0.72, 0),
        new Phaser.Math.Vector2(-radius * 1.05, -radius * 0.35),
        new Phaser.Math.Vector2(-radius * 0.52, -radius * 1.08),
        new Phaser.Math.Vector2(radius * 0.18, -radius * 0.56),
      ];
    }

    if (this.config.hullShape === 'SIEGE_CITADEL') {
      return this.buildRegularPolygon(8, radius, Math.PI / 8);
    }

    // VOID_OCULUS: estrella geométrica de 8 puntas
    const starPts: Phaser.Math.Vector2[] = [];
    const points = 8;
    for (let i = 0; i < points * 2; i++) {
      const r = i % 2 === 0 ? radius * 1.08 : radius * 0.68;
      const a = (i * Math.PI) / points;
      starPts.push(new Phaser.Math.Vector2(Math.cos(a) * r, Math.sin(a) * r));
    }
    return starPts;
  }

  private buildRegularPolygon(
    sides: number,
    radius: number,
    offsetRad: number
  ): Phaser.Math.Vector2[] {
    const pts: Phaser.Math.Vector2[] = [];
    for (let i = 0; i < sides; i++) {
      const a = offsetRad + (i * Math.PI * 2) / sides;
      pts.push(
        new Phaser.Math.Vector2(Math.cos(a) * radius, Math.sin(a) * radius)
      );
    }
    return pts;
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    const body = this.getPhysicsBody();
    if (body) {
      this.scene.physics.world.disableBody(body);
    }

    this.hitByProjectileIds.clear();
    this.dashEchoes = [];
    this.worldFxGraphics.clear();
    this.worldFxGraphics.destroy();
    this.auraGraphics.clear();
    this.auraGraphics.destroy();
    this.telegraphGraphics.clear();
    this.telegraphGraphics.destroy();
    this.hullGraphics.clear();
    this.hullGraphics.destroy();
    this.coreGraphics.clear();
    this.coreGraphics.destroy();
    this.turretGraphics.clear();
    this.turretGraphics.destroy();
    this.hudBarGraphics.clear();
    this.hudBarGraphics.destroy();
    this.nameText.destroy();
    this.rootContainer.removeAll(true);
    this.rootContainer.setActive(false);
    this.rootContainer.setVisible(false);
    this.rootContainer.destroy();
  }
}
