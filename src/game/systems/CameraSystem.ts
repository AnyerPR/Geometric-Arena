import Phaser from 'phaser';
import { ArenaConfigSpec } from '../config/ArenaConfig';
import { PlayerEntity } from '../entities/PlayerEntity';
import { PlayerInputSnapshot } from '../types/GameTypes';

/**
 * Sistema modular de cámara superior.
 * Sigue al jugador con interpolación suave, respeta los límites extendidos de la arena
 * y añade un desplazamiento táctico (look-ahead) hacia el cursor del ratón.
 */
export interface CameraSystemOptions {
  readonly allowOutOfBoundsZoom?: boolean;
}

export class CameraSystem {
  private readonly scene: Phaser.Scene;
  private readonly camera: Phaser.Cameras.Scene2D.Camera;
  private config: ArenaConfigSpec;
  private readonly allowOutOfBoundsZoom: boolean;
  private readonly cameraFocusTarget: Phaser.GameObjects.Zone;
  private desiredZoom: number;
  private readonly handleScaleResize: () => void;

  constructor(
    scene: Phaser.Scene,
    config: ArenaConfigSpec,
    initialX: number,
    initialY: number,
    options?: CameraSystemOptions
  ) {
    this.scene = scene;
    this.camera = scene.cameras.main;
    this.config = { ...config };
    this.allowOutOfBoundsZoom = options?.allowOutOfBoundsZoom ?? false;
    this.desiredZoom = this.config.cameraDefaultZoom;

    // Zona invisible de enfoque que combina la posición del jugador + look-ahead del ratón
    this.cameraFocusTarget = scene.add.zone(initialX, initialY, 2, 2);

    // Mantener límites estrictos dentro de la arena para no mostrar zonas fuera del mapa
    this.camera.setBounds(
      0,
      0,
      this.config.worldWidth,
      this.config.worldHeight
    );

    this.applyResponsiveZoom(this.desiredZoom);

    this.camera.startFollow(
      this.cameraFocusTarget,
      false,
      this.config.cameraLerp,
      this.config.cameraLerp
    );

    this.handleScaleResize = () => {
      if (!this.allowOutOfBoundsZoom) {
        this.camera.setBounds(
          0,
          0,
          this.config.worldWidth,
          this.config.worldHeight
        );
      }
      this.applyResponsiveZoom(this.desiredZoom);
    };

    this.scene.scale.on(Phaser.Scale.Events.RESIZE, this.handleScaleResize);
  }

  public setWorldBounds(worldWidth: number, worldHeight: number): void {
    if (
      !Number.isFinite(worldWidth) ||
      !Number.isFinite(worldHeight) ||
      worldWidth <= 0 ||
      worldHeight <= 0
    ) {
      return;
    }
    if (
      this.config.worldWidth === worldWidth &&
      this.config.worldHeight === worldHeight
    ) {
      return;
    }
    this.config = {
      ...this.config,
      worldWidth,
      worldHeight,
    };
    this.camera.setBounds(0, 0, worldWidth, worldHeight);
    this.applyResponsiveZoom(this.desiredZoom);
  }

  public update(player: PlayerEntity, input: PlayerInputSnapshot): void {
    this.updateForTargetPosition(player.getPosition(), input, 1);
  }

  public updateForTargetPosition(
    targetPos: { readonly x: number; readonly y: number },
    input: PlayerInputSnapshot,
    lookAheadScale: number = 1
  ): void {
    const effectiveFactor =
      this.config.cameraLookAheadFactor * Math.max(0, lookAheadScale);
    const offsetX = (input.aimWorldX - targetPos.x) * effectiveFactor;
    const offsetY = (input.aimWorldY - targetPos.y) * effectiveFactor;

    const distance = Math.hypot(offsetX, offsetY);
    const maxOffset =
      this.config.cameraMaxLookAheadPx * Math.max(0, lookAheadScale);

    let clampedOffsetX = offsetX;
    let clampedOffsetY = offsetY;

    if (distance > maxOffset && distance > 0) {
      const ratio = maxOffset / distance;
      clampedOffsetX *= ratio;
      clampedOffsetY *= ratio;
    }

    this.cameraFocusTarget.setPosition(
      targetPos.x + clampedOffsetX,
      targetPos.y + clampedOffsetY
    );
  }

  public setZoom(zoom: number): void {
    this.desiredZoom = Phaser.Math.Clamp(
      zoom,
      this.config.cameraMinZoom,
      this.config.cameraMaxZoom
    );
    this.applyResponsiveZoom(this.desiredZoom);
  }

  public getDesiredZoom(): number {
    return this.desiredZoom;
  }

  public resetZoomToDefault(): void {
    this.setZoom(this.config.cameraDefaultZoom);
  }

  public getZoom(): number {
    return this.camera.zoom;
  }

  public getDefaultZoom(): number {
    return this.config.cameraDefaultZoom;
  }

  /**
   * Comprueba que la vista visible actual de la cámara permanece dentro de los límites de la arena.
   */
  public isWithinArenaBounds(): boolean {
    const view = this.camera.worldView;
    const tolerance = 4;
    return (
      view.left >= -tolerance &&
      view.top >= -tolerance &&
      view.right <= this.config.worldWidth + tolerance &&
      view.bottom <= this.config.worldHeight + tolerance
    );
  }

  public centerOnPlayerImmediately(player: PlayerEntity): void {
    this.centerOnPositionImmediately(player.getPosition());
  }

  public centerOnPositionImmediately(pos: { readonly x: number; readonly y: number }): void {
    this.cameraFocusTarget.setPosition(pos.x, pos.y);
    this.camera.centerOn(pos.x, pos.y);
  }

  private applyResponsiveZoom(targetZoom: number): void {
    const viewportW = Math.max(1, this.camera.width);
    const viewportH = Math.max(1, this.camera.height);
    const minDim = Math.min(viewportW, viewportH);

    // En teléfonos (pantalla estrecha o baja en horizontal) alejamos ligeramente la cámara
    // para conservar un campo de visión táctico cómodo sin que los enemigos aparezcan encima.
    const mobileScale =
      minDim < 460 ? 0.76 : minDim < 680 ? 0.86 : 1;
    const adjustedTarget = targetZoom * mobileScale;

    if (this.allowOutOfBoundsZoom) {
      const effectiveMin = Math.max(0.28, this.config.cameraMinZoom * mobileScale);
      const clampedZoom = Phaser.Math.Clamp(
        adjustedTarget,
        effectiveMin,
        this.config.cameraMaxZoom
      );
      const viewW = viewportW / clampedZoom;
      const viewH = viewportH / clampedZoom;
      const padX =
        viewW > this.config.worldWidth
          ? (viewW - this.config.worldWidth) / 2 + 48
          : 0;
      const padY =
        viewH > this.config.worldHeight
          ? (viewH - this.config.worldHeight) / 2 + 48
          : 0;
      this.camera.setBounds(
        -padX,
        -padY,
        this.config.worldWidth + padX * 2,
        this.config.worldHeight + padY * 2
      );
      this.camera.setZoom(clampedZoom);
      return;
    }

    // Garantizar que el área visible nunca exceda el tamaño del mundo en resoluciones muy grandes
    const viewportSafeMinZoom = Math.max(
      viewportW / this.config.worldWidth,
      viewportH / this.config.worldHeight
    );
    const effectiveMin = Math.max(
      this.config.cameraMinZoom * mobileScale,
      viewportSafeMinZoom
    );
    const clampedZoom = Phaser.Math.Clamp(
      adjustedTarget,
      effectiveMin,
      this.config.cameraMaxZoom
    );
    this.camera.setZoom(clampedZoom);
  }

  public destroy(): void {
    this.scene.scale.off(Phaser.Scale.Events.RESIZE, this.handleScaleResize);
    this.camera.stopFollow();
    this.cameraFocusTarget.destroy();
  }
}
