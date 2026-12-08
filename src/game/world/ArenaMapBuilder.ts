import Phaser from 'phaser';
import { ArenaConfigSpec } from '../config/ArenaConfig';

/**
 * Construye el escenario geométrico, la cuadrícula de coordenadas y los límites visuales del mapa.
 * También establece los límites físicos del mundo en Phaser.
 */
export class ArenaMapBuilder {
  private readonly scene: Phaser.Scene;
  private config: ArenaConfigSpec;
  private floorGraphics!: Phaser.GameObjects.Graphics;
  private borderGraphics!: Phaser.GameObjects.Graphics;

  constructor(scene: Phaser.Scene, config: ArenaConfigSpec) {
    this.scene = scene;
    this.config = { ...config };
  }

  public build(): void {
    const { worldWidth, worldHeight } = this.config;

    // Configurar límites físicos del mundo
    this.scene.physics.world.setBounds(0, 0, worldWidth, worldHeight, true, true, true, true);

    this.floorGraphics = this.scene.add.graphics();
    this.floorGraphics.setDepth(0);

    this.borderGraphics = this.scene.add.graphics();
    this.borderGraphics.setDepth(5);

    this.drawGeometricGrid();
    this.drawArenaBoundaries();
  }

  public resizeWorld(worldWidth: number, worldHeight: number): void {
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
    this.scene.physics.world.setBounds(0, 0, worldWidth, worldHeight, true, true, true, true);
    if (this.floorGraphics && this.borderGraphics) {
      this.drawGeometricGrid();
      this.drawArenaBoundaries();
    }
  }

  private drawGeometricGrid(): void {
    const {
      worldWidth,
      worldHeight,
      gridMinorSize,
      gridMajorSize,
      gridMinorColor,
      gridMajorColor,
      gridMinorAlpha,
      gridMajorAlpha,
    } = this.config;

    this.floorGraphics.clear();

    // Fondo base del mapa
    this.floorGraphics.fillStyle(this.config.backgroundColor, 1);
    this.floorGraphics.fillRect(0, 0, worldWidth, worldHeight);

    // Sub-cuadrícula menor
    this.floorGraphics.lineStyle(1, gridMinorColor, gridMinorAlpha);
    for (let x = 0; x <= worldWidth; x += gridMinorSize) {
      this.floorGraphics.moveTo(x, 0);
      this.floorGraphics.lineTo(x, worldHeight);
    }
    for (let y = 0; y <= worldHeight; y += gridMinorSize) {
      this.floorGraphics.moveTo(0, y);
      this.floorGraphics.lineTo(worldWidth, y);
    }
    this.floorGraphics.strokePath();

    // Cuadrícula de sectores mayores
    this.floorGraphics.lineStyle(1.5, gridMajorColor, gridMajorAlpha);
    for (let x = 0; x <= worldWidth; x += gridMajorSize) {
      this.floorGraphics.moveTo(x, 0);
      this.floorGraphics.lineTo(x, worldHeight);
    }
    for (let y = 0; y <= worldHeight; y += gridMajorSize) {
      this.floorGraphics.moveTo(0, y);
      this.floorGraphics.lineTo(worldWidth, y);
    }
    this.floorGraphics.strokePath();

    // Nodos geométricos en intersecciones mayores y centro de la arena
    this.floorGraphics.fillStyle(0x38bdf8, 0.22);
    for (let x = gridMajorSize; x < worldWidth; x += gridMajorSize) {
      for (let y = gridMajorSize; y < worldHeight; y += gridMajorSize) {
        this.floorGraphics.fillCircle(x, y, 2.5);
      }
    }

    // Marcador geométrico central de la arena
    const centerX = worldWidth / 2;
    const centerY = worldHeight / 2;
    this.floorGraphics.lineStyle(1.5, 0x38bdf8, 0.28);
    this.floorGraphics.strokeCircle(centerX, centerY, 90);
    this.floorGraphics.strokeCircle(centerX, centerY, 180);
  }

  private drawArenaBoundaries(): void {
    const {
      worldWidth,
      worldHeight,
      borderStrokeColor,
      borderGlowColor,
      borderStrokeWidth,
      borderWarningZoneWidth,
    } = this.config;

    this.borderGraphics.clear();

    // Zona exterior fuera de los límites
    this.borderGraphics.fillStyle(0x020617, 0.85);
    const pad = this.config.padding;
    this.borderGraphics.fillRect(-pad, -pad, worldWidth + pad * 2, pad);
    this.borderGraphics.fillRect(-pad, worldHeight, worldWidth + pad * 2, pad);
    this.borderGraphics.fillRect(-pad, 0, pad, worldHeight);
    this.borderGraphics.fillRect(worldWidth, 0, pad, worldHeight);

    // Línea perimetral de advertencia interna
    this.borderGraphics.lineStyle(1, 0x0ea5e9, 0.2);
    this.borderGraphics.strokeRect(
      borderWarningZoneWidth,
      borderWarningZoneWidth,
      worldWidth - borderWarningZoneWidth * 2,
      worldHeight - borderWarningZoneWidth * 2
    );

    // Halo exterior del límite
    this.borderGraphics.lineStyle(borderStrokeWidth * 3, borderGlowColor, 0.22);
    this.borderGraphics.strokeRect(0, 0, worldWidth, worldHeight);

    // Borde geométrico principal
    this.borderGraphics.lineStyle(borderStrokeWidth, borderStrokeColor, 0.95);
    this.borderGraphics.strokeRect(0, 0, worldWidth, worldHeight);

    // Esquinas reforzadas futuristas
    const cornerSize = 42;
    this.borderGraphics.lineStyle(borderStrokeWidth + 2, 0x7dd3fc, 1);

    // Esquina superior izquierda
    this.borderGraphics.strokeRect(0, 0, cornerSize, cornerSize);
    // Esquina superior derecha
    this.borderGraphics.strokeRect(worldWidth - cornerSize, 0, cornerSize, cornerSize);
    // Esquina inferior izquierda
    this.borderGraphics.strokeRect(0, worldHeight - cornerSize, cornerSize, cornerSize);
    // Esquina inferior derecha
    this.borderGraphics.strokeRect(
      worldWidth - cornerSize,
      worldHeight - cornerSize,
      cornerSize,
      cornerSize
    );
  }

  public destroy(): void {
    this.floorGraphics?.destroy();
    this.borderGraphics?.destroy();
  }
}
