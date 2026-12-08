import Phaser from 'phaser';
import { PILOT_RADIUS_PX } from '../../../shared/config/SpaceStationConfig';
import { Vector2D } from '../../../shared/types/SimulationTypes';

export interface PilotEntityConfig {
  readonly x: number;
  readonly y: number;
  readonly colorHex?: string;
  readonly isLocalPlayer?: boolean;
}

function parseColorHex(colorHex: string | undefined, fallback: number): number {
  if (!colorHex) return fallback;
  const cleaned = colorHex.replace('#', '');
  const parsed = Number.parseInt(cleaned, 16);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Representación visual del piloto básico a pie (Etapa 3 / Paso 1).
 *
 * Radio físico sincronizado con `PILOT_RADIUS_PX` (16 px).
 * No incluye armas personales, escudos, Parry ni combate a pie (reservados para el Paso 2).
 */
export class PilotEntity {
  private readonly scene: Phaser.Scene;
  private readonly container: Phaser.GameObjects.Container;
  private readonly localRingGraphics: Phaser.GameObjects.Graphics;
  private readonly bodyGraphics: Phaser.GameObjects.Graphics;
  private readonly suitColor: number;
  private readonly isLocalPlayer: boolean;

  private aimAngle = -Math.PI / 2;
  private walkPhase = 0;
  private walkSpeedRatio = 0;
  private isDamagedFlash = false;
  private isDefeated = false;
  private flashTimer?: Phaser.Time.TimerEvent;
  private destroyed = false;

  constructor(scene: Phaser.Scene, config: PilotEntityConfig) {
    this.scene = scene;
    this.suitColor = parseColorHex(config.colorHex, 0x22d3ee);
    this.isLocalPlayer = Boolean(config.isLocalPlayer);

    this.container = scene.add.container(config.x, config.y).setDepth(11);
    this.localRingGraphics = scene.add.graphics();
    this.bodyGraphics = scene.add.graphics();

    this.container.add([this.localRingGraphics, this.bodyGraphics]);
    this.redraw();
  }

  public setPosition(x: number, y: number): void {
    if (this.destroyed) return;
    this.container.setPosition(x, y);
  }

  public getPosition(): Vector2D {
    return {
      x: this.container.x,
      y: this.container.y,
    };
  }

  public setAimAngle(angleRad: number): void {
    if (this.destroyed) return;
    if (Math.abs(this.aimAngle - angleRad) > 0.005) {
      this.aimAngle = angleRad;
      this.bodyGraphics.setRotation(angleRad);
    }
  }

  public setWalkVelocity(vx: number, vy: number, deltaMs: number): void {
    if (this.destroyed) return;
    const speed = Math.hypot(vx, vy);
    const nextRatio = Math.min(1, speed / 210);
    const dtSec = Math.max(0, Math.min(0.1, deltaMs / 1000));

    if (nextRatio > 0.06) {
      this.walkPhase = (this.walkPhase + dtSec * 12 * nextRatio) % (Math.PI * 2);
      this.walkSpeedRatio = nextRatio;
      this.redraw();
    } else if (this.walkSpeedRatio > 0.01) {
      this.walkSpeedRatio = 0;
      this.walkPhase = 0;
      this.redraw();
    }
  }

  public triggerDamageFlash(): void {
    if (this.destroyed) return;
    this.isDamagedFlash = true;
    this.redraw();

    this.flashTimer?.remove(false);
    this.flashTimer = this.scene.time.delayedCall(120, () => {
      if (this.destroyed) return;
      this.isDamagedFlash = false;
      this.redraw();
    });
  }

  public setDefeated(defeated: boolean): void {
    if (this.destroyed || this.isDefeated === defeated) return;
    this.isDefeated = defeated;
    this.container.setAlpha(defeated ? 0.35 : 1);
  }

  public setVisible(visible: boolean): void {
    if (this.destroyed) return;
    this.container.setVisible(visible);
  }

  public isVisible(): boolean {
    if (this.destroyed) return false;
    return this.container.visible;
  }

  public getContainer(): Phaser.GameObjects.Container {
    return this.container;
  }

  private redraw(): void {
    const r = PILOT_RADIUS_PX; // 16 px

    // 1. Anillo sutil de localización bajo el piloto local (sin rotar)
    this.localRingGraphics.clear();
    this.localRingGraphics.fillStyle(0x020617, 0.45);
    this.localRingGraphics.fillCircle(0, 2, r + 1);
    if (this.isLocalPlayer) {
      this.localRingGraphics.lineStyle(1.5, this.suitColor, 0.55);
      this.localRingGraphics.strokeCircle(0, 0, r + 5);
    }

    // 2. Avatar EVA visto desde arriba orientado hacia +X (luego rotado por aimAngle)
    const g = this.bodyGraphics;
    g.clear();

    const strideOffset = Math.sin(this.walkPhase) * 4.5 * this.walkSpeedRatio;
    const primaryFill = this.isDamagedFlash ? 0xf87171 : this.suitColor;

    // Botas EVA animadas
    g.fillStyle(0x1e293b, 1);
    g.lineStyle(1.2, 0x94a3b8, 0.85);
    g.fillRoundedRect(-4 + strideOffset, -10.5, 9, 5, 2);
    g.strokeRoundedRect(-4 + strideOffset, -10.5, 9, 5, 2);
    g.fillRoundedRect(-4 - strideOffset, 5.5, 9, 5, 2);
    g.strokeRoundedRect(-4 - strideOffset, 5.5, 9, 5, 2);

    // Mochila de soporte vital detrás del torso
    g.fillStyle(0x0f172a, 1);
    g.lineStyle(1.4, 0x64748b, 0.95);
    g.fillRoundedRect(-12, -7.5, 7, 15, 3);
    g.strokeRoundedRect(-12, -7.5, 7, 15, 3);

    // LED de telemetría en la mochila
    g.fillStyle(0x38bdf8, 0.95);
    g.fillRect(-10.5, -2, 2.5, 4);

    // Hombros y torso del traje espacial
    g.fillStyle(primaryFill, 0.95);
    g.lineStyle(1.8, 0x020617, 0.95);
    g.fillRoundedRect(-6, -11, 13, 22, 6);
    g.strokeRoundedRect(-6, -11, 13, 22, 6);

    // Casco presurizado
    g.fillStyle(0xe2e8f0, 1);
    g.lineStyle(1.6, 0x0f172a, 1);
    g.fillCircle(2, 0, 7.6);
    g.strokeCircle(2, 0, 7.6);

    // Visor frontal reflectante apuntando a +X
    g.fillStyle(0x0ea5e9, 0.95);
    g.fillEllipse(6.2, 0, 5.6, 8.6);
    g.lineStyle(1, 0xe0f2fe, 0.9);
    g.strokeEllipse(6.2, 0, 5.6, 8.6);

    this.bodyGraphics.setRotation(this.aimAngle);
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.flashTimer?.remove(false);
    this.localRingGraphics.destroy();
    this.bodyGraphics.destroy();
    this.container.destroy();
  }
}
