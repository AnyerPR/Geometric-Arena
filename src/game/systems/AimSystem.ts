import Phaser from 'phaser';
import { PlayerEntity } from '../entities/PlayerEntity';
import { PlayerInputSnapshot } from '../types/GameTypes';

/**
 * Sistema modular de apuntado con ratón.
 * Calcula el ángulo entre el jugador y el puntero en coordenadas del mundo,
 * actualiza la orientación de la torreta y dibuja una retícula geométrica táctica.
 */
export class AimSystem {
  private readonly scene: Phaser.Scene;
  private readonly reticleGraphics: Phaser.GameObjects.Graphics;
  private readonly aimLineGraphics: Phaser.GameObjects.Graphics;
  private aimTurnLerp: number;

  constructor(scene: Phaser.Scene, aimTurnLerp: number) {
    this.scene = scene;
    this.aimTurnLerp = aimTurnLerp;

    this.aimLineGraphics = this.scene.add.graphics();
    this.aimLineGraphics.setDepth(15);

    this.reticleGraphics = this.scene.add.graphics();
    this.reticleGraphics.setDepth(35);
  }

  public setAimTurnLerp(lerp: number): void {
    this.aimTurnLerp = lerp;
  }

  public update(player: PlayerEntity, input: PlayerInputSnapshot): void {
    const playerPos = player.getPosition();
    const targetAngleRad = Phaser.Math.Angle.Between(
      playerPos.x,
      playerPos.y,
      input.aimWorldX,
      input.aimWorldY
    );

    const currentAngleRad = player.getAimAngle();
    const interpolatedAngle = Phaser.Math.Angle.RotateTo(
      currentAngleRad,
      targetAngleRad,
      this.aimTurnLerp
    );

    player.setAimAngle(interpolatedAngle);

    this.renderAimGuideAndReticle(
      playerPos.x,
      playerPos.y,
      input.aimWorldX,
      input.aimWorldY,
      interpolatedAngle,
      input.isPrimaryFirePressed
    );
  }

  /**
   * Indicador discreto de orientación para el piloto a pie dentro de la estación
   * (sin línea de disparo ni retícula agresiva de combate).
   */
  public updateForPilotExploration(
    pilotPos: { readonly x: number; readonly y: number },
    input: PlayerInputSnapshot
  ): void {
    this.aimLineGraphics.clear();
    this.reticleGraphics.clear();

    const dist = Phaser.Math.Distance.Between(
      pilotPos.x,
      pilotPos.y,
      input.aimWorldX,
      input.aimWorldY
    );
    if (dist < 18) {
      return;
    }

    this.reticleGraphics.lineStyle(1.25, 0x2dd4bf, 0.52);
    this.reticleGraphics.strokeCircle(input.aimWorldX, input.aimWorldY, 7);
    this.reticleGraphics.fillStyle(0x99f6e4, 0.78);
    this.reticleGraphics.fillCircle(input.aimWorldX, input.aimWorldY, 1.8);
  }

  public clearVisuals(): void {
    this.aimLineGraphics.clear();
    this.reticleGraphics.clear();
  }

  private renderAimGuideAndReticle(
    originX: number,
    originY: number,
    targetX: number,
    targetY: number,
    aimAngleRad: number,
    isFiring: boolean
  ): void {
    this.aimLineGraphics.clear();
    this.reticleGraphics.clear();

    const dist = Phaser.Math.Distance.Between(originX, originY, targetX, targetY);
    const startOffset = 54;

    // Línea guía táctica sutil desde el cañón hacia la retícula
    if (dist > startOffset + 20) {
      const startX = originX + Math.cos(aimAngleRad) * startOffset;
      const startY = originY + Math.sin(aimAngleRad) * startOffset;
      const endX = originX + Math.cos(aimAngleRad) * Math.min(dist - 18, 260);
      const endY = originY + Math.sin(aimAngleRad) * Math.min(dist - 18, 260);

      this.aimLineGraphics.lineStyle(1, 0x38bdf8, 0.22);
      this.aimLineGraphics.beginPath();
      this.aimLineGraphics.moveTo(startX, startY);
      this.aimLineGraphics.lineTo(endX, endY);
      this.aimLineGraphics.strokePath();
    }

    // Retícula geométrica en la posición del cursor en el mundo
    const reticleRadius = isFiring ? 11 : 14;
    const reticleColor = isFiring ? 0x7dd3fc : 0x38bdf8;

    this.reticleGraphics.lineStyle(1.5, reticleColor, 0.85);
    this.reticleGraphics.strokeCircle(targetX, targetY, reticleRadius);

    // Punto central de precisión
    this.reticleGraphics.fillStyle(0xe0f2fe, 0.95);
    this.reticleGraphics.fillCircle(targetX, targetY, 2);

    // Marcas axiales alrededor del círculo
    const tickInner = reticleRadius + 3;
    const tickOuter = reticleRadius + 8;
    const axes = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];

    this.reticleGraphics.lineStyle(1.5, reticleColor, 0.9);
    for (const angle of axes) {
      const x1 = targetX + Math.cos(angle) * tickInner;
      const y1 = targetY + Math.sin(angle) * tickInner;
      const x2 = targetX + Math.cos(angle) * tickOuter;
      const y2 = targetY + Math.sin(angle) * tickOuter;
      this.reticleGraphics.moveTo(x1, y1);
      this.reticleGraphics.lineTo(x2, y2);
    }
    this.reticleGraphics.strokePath();
  }

  public destroy(): void {
    this.aimLineGraphics.destroy();
    this.reticleGraphics.destroy();
  }
}
