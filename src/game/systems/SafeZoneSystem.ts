import Phaser from 'phaser';
import {
  SAFE_ZONE_CONFIG,
  SAFE_ZONE_PAVER_TEXTURES,
} from '../config/SafeZoneConfig';
import {
  SafeZoneConfigSpec,
  SafeZoneTelemetryState,
  SafeZoneTransitionEvent,
  Vector2D,
} from '../types/GameTypes';

interface BarrierRippleEffect {
  angleRad: number;
  createdAtMs: number;
  durationMs: number;
  intensity: number;
}

interface FloatingZoneNotice {
  textObj: Phaser.GameObjects.Text;
  startY: number;
  createdAtMs: number;
  durationMs: number;
}

export interface EnemySafeZoneClampResult {
  readonly clamped: boolean;
  readonly position: Vector2D;
  readonly outwardNormal: Vector2D;
}

/**
 * Sistema modular de la Zona Segura permanente.
 * - Fija alrededor del punto inicial del jugador durante toda la partida.
 * - Renderiza pavimento de baldosas (Cozy Sidewalk Pavers) recortado circularmente junto con
 *   el perímetro luminoso azul/cian translúcido que no oculta el combate.
 * - Detecta entrada y salida del jugador con aviso visual.
 * - Garantiza exclusión geométrica de enemigos e interceptación de proyectiles enemigos en el perímetro.
 */
export class SafeZoneSystem {
  private readonly scene: Phaser.Scene;
  private readonly config: SafeZoneConfigSpec;
  private readonly zoneGraphics: Phaser.GameObjects.Graphics;
  private readonly rippleGraphics: Phaser.GameObjects.Graphics;
  private readonly centerLabel: Phaser.GameObjects.Text;
  private readonly onPlayerProtectionChanged?: (isInside: boolean) => void;

  private maskShapeGraphics?: Phaser.GameObjects.Graphics;
  private circularGeometryMask?: Phaser.Display.Masks.GeometryMask;
  private paverBaseTile?: Phaser.GameObjects.TileSprite;
  private paverAoTile?: Phaser.GameObjects.TileSprite;
  private paverHeightTile?: Phaser.GameObjects.TileSprite;

  private playerInside: boolean = true;
  private lastTransition: SafeZoneTransitionEvent = null;
  private transitionBannerRemainingMs: number = 0;
  private enemyProjectilesIntercepted: number = 0;
  private playerOutboundProjectilesBlocked: number = 0;
  private enemyEntriesBlocked: number = 0;

  private ripples: BarrierRippleEffect[] = [];
  private notices: FloatingZoneNotice[] = [];
  private lastEntryBlockTimeByEnemyId: Map<string, number> = new Map();

  constructor(
    scene: Phaser.Scene,
    config: SafeZoneConfigSpec = SAFE_ZONE_CONFIG,
    onPlayerProtectionChanged?: (isInside: boolean) => void
  ) {
    this.scene = scene;
    this.config = config;
    this.onPlayerProtectionChanged = onPlayerProtectionChanged;

    // 1. Pavimento de baldosas (Cozy Sidewalk Pavers) recortado exactamente al círculo de la Zona Segura
    this.buildCircularPaverFloor();

    // 2. Capa de energía translúcida y anillos por debajo de polígonos (14), enemigos (17) y jugador (20)
    this.zoneGraphics = this.scene.add.graphics();
    this.zoneGraphics.setDepth(6);

    // 3. Ondas de impacto del perímetro al bloquear proyectiles o enemigos
    this.rippleGraphics = this.scene.add.graphics();
    this.rippleGraphics.setDepth(25);

    // 4. Marca discreta en el suelo de la zona segura
    this.centerLabel = this.scene.add.text(
      config.centerX,
      config.centerY - config.radiusPx + 24,
      'ZONA SEGURA',
      {
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#e0f2fe',
        stroke: '#020617',
        strokeThickness: 3,
      }
    );
    this.centerLabel.setOrigin(0.5, 0.5);
    this.centerLabel.setAlpha(0.75);
    this.centerLabel.setDepth(7);

    this.renderZoneVisuals(0);
  }

  private buildCircularPaverFloor(): void {
    const { centerX, centerY, radiusPx } = this.config;
    const diameter = radiusPx * 2;
    const tileScale = 0.11;

    if (!this.scene.textures.exists(SAFE_ZONE_PAVER_TEXTURES.BASECOLOR.key)) {
      return;
    }

    this.maskShapeGraphics = this.scene.make.graphics({ x: 0, y: 0 });
    this.maskShapeGraphics.fillStyle(0xffffff, 1);
    this.maskShapeGraphics.fillCircle(centerX, centerY, radiusPx - 1.5);
    this.circularGeometryMask = this.maskShapeGraphics.createGeometryMask();

    // Capa Albedo / Basecolor de las baldosas
    this.paverBaseTile = this.scene.add.tileSprite(
      centerX,
      centerY,
      diameter,
      diameter,
      SAFE_ZONE_PAVER_TEXTURES.BASECOLOR.key
    );
    this.paverBaseTile.setTileScale(tileScale, tileScale);
    this.paverBaseTile.setTint(0xdbeafe);
    this.paverBaseTile.setAlpha(0.82);
    this.paverBaseTile.setDepth(5);
    this.paverBaseTile.setMask(this.circularGeometryMask);

    // Capa Ambient Occlusion (sombras suaves en juntas entre baldosas)
    if (this.scene.textures.exists(SAFE_ZONE_PAVER_TEXTURES.AO.key)) {
      this.paverAoTile = this.scene.add.tileSprite(
        centerX,
        centerY,
        diameter,
        diameter,
        SAFE_ZONE_PAVER_TEXTURES.AO.key
      );
      this.paverAoTile.setTileScale(tileScale, tileScale);
      this.paverAoTile.setBlendMode(Phaser.BlendModes.MULTIPLY);
      this.paverAoTile.setAlpha(0.68);
      this.paverAoTile.setDepth(5.1);
      this.paverAoTile.setMask(this.circularGeometryMask);
    }

    // Capa Height / Displacement (contraste de juntas de 8 mm de las baldosas)
    if (this.scene.textures.exists(SAFE_ZONE_PAVER_TEXTURES.HEIGHT.key)) {
      this.paverHeightTile = this.scene.add.tileSprite(
        centerX,
        centerY,
        diameter,
        diameter,
        SAFE_ZONE_PAVER_TEXTURES.HEIGHT.key
      );
      this.paverHeightTile.setTileScale(tileScale, tileScale);
      this.paverHeightTile.setBlendMode(Phaser.BlendModes.MULTIPLY);
      this.paverHeightTile.setAlpha(0.34);
      this.paverHeightTile.setDepth(5.2);
      this.paverHeightTile.setMask(this.circularGeometryMask);
    }
  }

  public getConfig(): SafeZoneConfigSpec {
    return this.config;
  }

  public isPlayerInside(): boolean {
    return this.playerInside;
  }

  /**
   * Comprueba si un punto está dentro del radio de la Zona Segura (+ margen opcional).
   */
  public isPointInside(position: Vector2D, marginPx: number = 0): boolean {
    const dx = position.x - this.config.centerX;
    const dy = position.y - this.config.centerY;
    const limit = Math.max(0, this.config.radiusPx + marginPx);
    return dx * dx + dy * dy <= limit * limit;
  }

  /**
   * Comprueba si un círculo (enemigo o proyectil) toca o se encuentra dentro de la Zona Segura.
   */
  public isCircleInsideOrTouching(
    position: Vector2D,
    entityRadius: number,
    extraMarginPx: number = 0
  ): boolean {
    return this.isPointInside(position, entityRadius + extraMarginPx);
  }

  /**
   * Mantiene físicamente a cualquier enemigo fuera del perímetro circular de la Zona Segura.
   */
  public enforceEnemyOutsideBoundary(
    enemyId: string,
    enemyPos: Vector2D,
    enemyRadius: number,
    currentTimeMs: number
  ): EnemySafeZoneClampResult {
    const dx = enemyPos.x - this.config.centerX;
    const dy = enemyPos.y - this.config.centerY;
    const dist = Math.hypot(dx, dy);
    const minAllowedDist = this.config.radiusPx + enemyRadius + 6;

    if (dist >= minAllowedDist) {
      return {
        clamped: false,
        position: enemyPos,
        outwardNormal:
          dist > 0.001 ? { x: dx / dist, y: dy / dist } : { x: 1, y: 0 },
      };
    }

    const angle =
      dist > 0.001 ? Math.atan2(dy, dx) : Math.random() * Math.PI * 2;
    const nx = Math.cos(angle);
    const ny = Math.sin(angle);

    const lastBlockMs = this.lastEntryBlockTimeByEnemyId.get(enemyId) ?? -Infinity;
    if (currentTimeMs - lastBlockMs >= 450) {
      this.lastEntryBlockTimeByEnemyId.set(enemyId, currentTimeMs);
      this.enemyEntriesBlocked += 1;
      this.triggerBarrierRipple(angle, currentTimeMs, 0.7);
    }

    return {
      clamped: true,
      position: {
        x: this.config.centerX + nx * minAllowedDist,
        y: this.config.centerY + ny * minAllowedDist,
      },
      outwardNormal: { x: nx, y: ny },
    };
  }

  /**
   * Registra la intercepción de un proyectil enemigo en el perímetro de la Zona Segura
   * y genera el destello de energía cian en el punto exacto de impacto.
   */
  public recordEnemyProjectileIntercepted(
    impactPosition: Vector2D,
    currentTimeMs: number
  ): void {
    this.enemyProjectilesIntercepted += 1;
    const angle = Math.atan2(
      impactPosition.y - this.config.centerY,
      impactPosition.x - this.config.centerX
    );
    this.triggerBarrierRipple(angle, currentTimeMs, 1);
  }

  /**
   * Registra y bloquea un disparo del jugador originado dentro de la Zona Segura
   * cuando alcanza el perímetro intentando salir al exterior.
   */
  public recordOutboundPlayerProjectileBlocked(
    impactPosition: Vector2D,
    currentTimeMs: number
  ): void {
    this.playerOutboundProjectilesBlocked += 1;
    const angle = Math.atan2(
      impactPosition.y - this.config.centerY,
      impactPosition.x - this.config.centerX
    );
    this.triggerBarrierRipple(angle, currentTimeMs, 0.85);
  }

  public update(
    playerPosition: Vector2D,
    currentTimeMs: number,
    deltaMs: number
  ): void {
    const safeDeltaMs = Math.max(0, Math.min(deltaMs, 100));
    const nowInside = this.isPointInside(playerPosition, 0);

    if (nowInside !== this.playerInside) {
      this.playerInside = nowInside;
      this.lastTransition = nowInside ? 'ENTERED' : 'EXITED';
      this.transitionBannerRemainingMs = 2100;
      this.spawnTransitionNotice(playerPosition, nowInside, currentTimeMs);
      this.onPlayerProtectionChanged?.(nowInside);
    }

    if (this.transitionBannerRemainingMs > 0) {
      this.transitionBannerRemainingMs = Math.max(
        0,
        this.transitionBannerRemainingMs - safeDeltaMs
      );
      if (this.transitionBannerRemainingMs === 0) {
        this.lastTransition = null;
      }
    }

    this.renderZoneVisuals(currentTimeMs);
    this.renderBarrierRipples(currentTimeMs);
    this.updateFloatingNotices(currentTimeMs);
  }

  public getState(): SafeZoneTelemetryState {
    return {
      centerX: this.config.centerX,
      centerY: this.config.centerY,
      radiusPx: this.config.radiusPx,
      playerInside: this.playerInside,
      lastTransition: this.lastTransition,
      transitionBannerRemainingMs: Math.round(this.transitionBannerRemainingMs),
      enemyProjectilesIntercepted: this.enemyProjectilesIntercepted,
      playerOutboundProjectilesBlocked: this.playerOutboundProjectilesBlocked,
      enemyEntriesBlocked: this.enemyEntriesBlocked,
    };
  }

  private triggerBarrierRipple(
    angleRad: number,
    currentTimeMs: number,
    intensity: number
  ): void {
    this.ripples.push({
      angleRad,
      createdAtMs: currentTimeMs,
      durationMs: 360,
      intensity,
    });
  }

  private spawnTransitionNotice(
    playerPosition: Vector2D,
    entered: boolean,
    currentTimeMs: number
  ): void {
    const label = entered
      ? 'ZONA SEGURA ACTIVA'
      : 'SALIENDO DE ZONA SEGURA';
    const textObj = this.scene.add.text(
      playerPosition.x,
      playerPosition.y - 54,
      label,
      {
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: '13px',
        fontStyle: 'bold',
        color: entered ? '#67e8f9' : '#fbbf24',
        stroke: '#020617',
        strokeThickness: 4,
      }
    );
    textObj.setOrigin(0.5, 0.5);
    textObj.setDepth(35);

    this.notices.push({
      textObj,
      startY: playerPosition.y - 54,
      createdAtMs: currentTimeMs,
      durationMs: 1250,
    });
  }

  private renderZoneVisuals(currentTimeMs: number): void {
    const {
      centerX,
      centerY,
      radiusPx,
      fillColor,
      fillAlpha,
      borderColor,
      borderGlowColor,
      pulseColor,
    } = this.config;

    this.zoneGraphics.clear();

    const pulse = 0.5 + 0.5 * Math.sin(currentTimeMs * 0.0028);
    const activeFillAlpha = this.playerInside
      ? fillAlpha + pulse * 0.025
      : fillAlpha * 0.72;

    // 1. Interior translúcido azul-cian (deja ver perfectamente la cuadrícula y el tanque)
    this.zoneGraphics.fillStyle(fillColor, activeFillAlpha);
    this.zoneGraphics.fillCircle(centerX, centerY, radiusPx);

    // 2. Anillo geométrico interior sutil
    this.zoneGraphics.lineStyle(1.4, pulseColor, 0.14 + pulse * 0.08);
    this.zoneGraphics.strokeCircle(centerX, centerY, radiusPx * 0.72);

    // Hexágono táctico sutil en el suelo de la base inicial
    const hexPts: Phaser.Math.Vector2[] = [];
    const hexRot = currentTimeMs * 0.00018;
    for (let i = 0; i < 6; i++) {
      const a = hexRot + (i * Math.PI) / 3;
      hexPts.push(
        new Phaser.Math.Vector2(
          centerX + Math.cos(a) * (radiusPx * 0.42),
          centerY + Math.sin(a) * (radiusPx * 0.42)
        )
      );
    }
    this.zoneGraphics.lineStyle(1.2, borderColor, 0.16);
    this.zoneGraphics.strokePoints(hexPts, true);

    // 3. Halo luminoso exterior del perímetro
    this.zoneGraphics.lineStyle(
      10,
      borderGlowColor,
      (this.playerInside ? 0.16 : 0.1) + pulse * 0.07
    );
    this.zoneGraphics.strokeCircle(centerX, centerY, radiusPx);

    // 4. Borde circular principal nítido
    this.zoneGraphics.lineStyle(
      3,
      borderColor,
      (this.playerInside ? 0.85 : 0.62) + pulse * 0.12
    );
    this.zoneGraphics.strokeCircle(centerX, centerY, radiusPx);

    // 5. Arcos de energía giratorios sutiles alrededor del perímetro
    const arcCount = 8;
    const baseRot = currentTimeMs * 0.00055;
    const arcSpan = (Math.PI * 2) / (arcCount * 2.2);
    this.zoneGraphics.lineStyle(2.2, pulseColor, 0.55 + pulse * 0.25);
    for (let i = 0; i < arcCount; i++) {
      const startA = baseRot + (i * Math.PI * 2) / arcCount;
      this.zoneGraphics.beginPath();
      this.zoneGraphics.arc(
        centerX,
        centerY,
        radiusPx + 6,
        startA,
        startA + arcSpan,
        false
      );
      this.zoneGraphics.strokePath();
    }

    if (this.paverBaseTile) {
      this.paverBaseTile.setAlpha(this.playerInside ? 0.85 : 0.72);
    }
    this.centerLabel.setAlpha(this.playerInside ? 0.78 : 0.48);
  }

  private renderBarrierRipples(currentTimeMs: number): void {
    this.rippleGraphics.clear();

    this.ripples = this.ripples.filter(
      (r) => currentTimeMs - r.createdAtMs < r.durationMs
    );

    const { centerX, centerY, radiusPx, pulseColor, borderColor } = this.config;

    for (const ripple of this.ripples) {
      const progress = Phaser.Math.Clamp(
        (currentTimeMs - ripple.createdAtMs) / ripple.durationMs,
        0,
        1
      );
      const alpha = (1 - progress) * 0.92 * ripple.intensity;
      const halfArc = 0.12 + progress * 0.28;

      this.rippleGraphics.lineStyle(
        4.5 * (1 - progress * 0.5),
        pulseColor,
        alpha
      );
      this.rippleGraphics.beginPath();
      this.rippleGraphics.arc(
        centerX,
        centerY,
        radiusPx + progress * 8,
        ripple.angleRad - halfArc,
        ripple.angleRad + halfArc,
        false
      );
      this.rippleGraphics.strokePath();

      const impactX = centerX + Math.cos(ripple.angleRad) * radiusPx;
      const impactY = centerY + Math.sin(ripple.angleRad) * radiusPx;
      this.rippleGraphics.lineStyle(2, borderColor, alpha * 0.85);
      this.rippleGraphics.strokeCircle(
        impactX,
        impactY,
        6 + progress * 24
      );
    }
  }

  private updateFloatingNotices(currentTimeMs: number): void {
    const remaining: FloatingZoneNotice[] = [];
    for (const notice of this.notices) {
      const elapsed = currentTimeMs - notice.createdAtMs;
      if (elapsed >= notice.durationMs) {
        notice.textObj.destroy();
        continue;
      }
      const progress = Phaser.Math.Clamp(elapsed / notice.durationMs, 0, 1);
      notice.textObj.setY(notice.startY - progress * 28);
      notice.textObj.setAlpha(1 - Math.pow(progress, 1.8));
      remaining.push(notice);
    }
    this.notices = remaining;
  }

  public destroy(): void {
    this.ripples = [];
    for (const notice of this.notices) {
      notice.textObj.destroy();
    }
    this.notices = [];
    this.lastEntryBlockTimeByEnemyId.clear();
    this.paverBaseTile?.clearMask();
    this.paverBaseTile?.destroy();
    this.paverAoTile?.clearMask();
    this.paverAoTile?.destroy();
    this.paverHeightTile?.clearMask();
    this.paverHeightTile?.destroy();
    this.circularGeometryMask?.destroy();
    this.maskShapeGraphics?.destroy();
    this.zoneGraphics.clear();
    this.zoneGraphics.destroy();
    this.rippleGraphics.clear();
    this.rippleGraphics.destroy();
    this.centerLabel.destroy();
  }
}
