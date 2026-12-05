import Phaser from 'phaser';
import { ArenaConfigSpec } from '../config/ArenaConfig';
import {
  POLYGON_ARCHETYPES,
  POLYGON_SPAWNER_CONFIG,
  PolygonSpawnerConfigSpec,
} from '../config/PolygonConfig';
import { PolygonEntity } from '../entities/PolygonEntity';
import {
  DestructiblePolygonConfigSpec,
  PolygonType,
  Vector2D,
} from '../types/GameTypes';

interface DestructionBurstEffect {
  x: number;
  y: number;
  sides: number;
  baseRadius: number;
  color: number;
  coreColor: number;
  createdAtMs: number;
  durationMs: number;
}

interface FloatingXpLabel {
  textObj: Phaser.GameObjects.Text;
  startY: number;
  createdAtMs: number;
  durationMs: number;
}

/**
 * Sistema encargado de poblar, mantener, actualizar y destruir los polígonos geométricos
 * (Cuadrados, Triángulos y Pentágonos) dentro de los límites de la arena.
 */
export class PolygonSystem {
  private readonly scene: Phaser.Scene;
  private readonly arenaConfig: ArenaConfigSpec;
  private readonly spawnerConfig: PolygonSpawnerConfigSpec;
  private readonly activePolygons: Map<string, PolygonEntity> = new Map();
  private readonly physicsGroup: Phaser.Physics.Arcade.Group;
  private readonly burstGraphics: Phaser.GameObjects.Graphics;

  private burstEffects: DestructionBurstEffect[] = [];
  private floatingLabels: FloatingXpLabel[] = [];
  private polygonSequence: number = 0;
  private lastSpawnCheckTimeMs: number = 0;

  constructor(
    scene: Phaser.Scene,
    arenaConfig: ArenaConfigSpec,
    spawnerConfig: PolygonSpawnerConfigSpec = POLYGON_SPAWNER_CONFIG
  ) {
    this.scene = scene;
    this.arenaConfig = arenaConfig;
    this.spawnerConfig = spawnerConfig;

    this.physicsGroup = this.scene.physics.add.group({
      runChildUpdate: false,
    });

    this.burstGraphics = this.scene.add.graphics();
    this.burstGraphics.setDepth(23);
  }

  /**
   * Genera la población inicial de polígonos respetando una zona segura alrededor del jugador.
   */
  public populateInitialPolygons(playerPosition: Vector2D): void {
    for (let i = 0; i < this.spawnerConfig.initialCount; i++) {
      this.spawnRandomPolygon(playerPosition);
    }
  }

  public update(
    currentTimeMs: number,
    deltaMs: number,
    playerPosition: Vector2D
  ): void {
    const entries = Array.from(this.activePolygons.entries());
    for (let i = 0; i < entries.length; i++) {
      const [id, polygon] = entries[i];
      if (!polygon.isAlive() || polygon.isDestroyed()) {
        this.removePolygonById(id, currentTimeMs, false, 0);
        continue;
      }
      polygon.update(currentTimeMs, deltaMs);
    }

    // Reposición gradual de polígonos cuando la cantidad baja del máximo configurado
    if (
      currentTimeMs - this.lastSpawnCheckTimeMs >=
      this.spawnerConfig.respawnIntervalMs
    ) {
      this.lastSpawnCheckTimeMs = currentTimeMs;
      if (this.activePolygons.size < this.spawnerConfig.maxActivePolygons) {
        this.spawnRandomPolygon(playerPosition);
      }
    }

    this.renderDestructionBursts(currentTimeMs);
    this.updateFloatingXpLabels(currentTimeMs);
  }

  /**
   * Elimina el polígono destruido de la escena y genera su explosión geométrica y etiqueta "+XP".
   */
  public removePolygonById(
    polygonId: string,
    currentTimeMs: number,
    spawnDestructionEffect: boolean,
    xpAwarded: number
  ): void {
    const polygon = this.activePolygons.get(polygonId);
    if (!polygon) return;

    this.activePolygons.delete(polygonId);

    if (spawnDestructionEffect) {
      const pos = polygon.getPosition();
      this.burstEffects.push({
        x: pos.x,
        y: pos.y,
        sides: polygon.config.sides,
        baseRadius: polygon.config.radius,
        color: polygon.config.strokeColor,
        coreColor: polygon.config.coreColor,
        createdAtMs: currentTimeMs,
        durationMs: 280,
      });

      if (xpAwarded > 0) {
        this.spawnFloatingXpText(pos.x, pos.y, xpAwarded, currentTimeMs);
      }
    }

    const container = polygon.getContainer();
    if (this.physicsGroup?.children && this.physicsGroup.contains(container)) {
      this.physicsGroup.remove(container, true, false);
    }

    polygon.destroy();
  }

  public getActivePolygons(): PolygonEntity[] {
    return Array.from(this.activePolygons.values());
  }

  public getActiveCount(): number {
    return this.activePolygons.size;
  }

  /**
   * Cuenta cuántos polígonos activos se encuentran en las regiones periféricas ampliadas
   * (fuera del cuadrado central equivalente al mapa antiguo de 2800×2800).
   */
  public getOuterRegionPolygonCount(): number {
    const centerX = this.arenaConfig.worldWidth / 2;
    const centerY = this.arenaConfig.worldHeight / 2;
    const oldHalfExtent = 1400;
    let count = 0;

    for (const polygon of this.activePolygons.values()) {
      if (!polygon.isAlive() || polygon.isDestroyed()) continue;
      const pos = polygon.getPosition();
      if (
        Math.abs(pos.x - centerX) > oldHalfExtent ||
        Math.abs(pos.y - centerY) > oldHalfExtent
      ) {
        count += 1;
      }
    }

    return count;
  }

  /**
   * Empuja radialmente a los polígonos cercanos desde el epicentro de la onda de choque del Parry.
   * No inflige daño, no destruye polígonos automáticamente ni concede experiencia.
   */
  public applyRadialShockwavePush(
    epicenter: Vector2D,
    radiusPx: number,
    pushForce: number
  ): number {
    let pushedCount = 0;

    for (const polygon of this.activePolygons.values()) {
      if (!polygon.isAlive() || polygon.isDestroyed()) continue;

      const polyPos = polygon.getPosition();
      const dx = polyPos.x - epicenter.x;
      const dy = polyPos.y - epicenter.y;
      const dist = Math.hypot(dx, dy);
      const effectiveRadius = radiusPx + polygon.getRadius();

      if (dist <= effectiveRadius) {
        const nx = dist > 0.001 ? dx / dist : Math.cos(Math.random() * Math.PI * 2);
        const ny = dist > 0.001 ? dy / dist : Math.sin(Math.random() * Math.PI * 2);
        const proximityFactor = Phaser.Math.Clamp(
          1 - dist / Math.max(1, effectiveRadius),
          0.35,
          1
        );
        const impulse = pushForce * proximityFactor;

        const body = polygon.getPhysicsBody();
        if (body && body.enable) {
          body.setVelocity(
            body.velocity.x + nx * impulse,
            body.velocity.y + ny * impulse
          );
        }

        // Separación inmediata suave si el polígono estaba pegado al tanque
        if (dist < 85) {
          const nudge = Math.min(28, 85 - dist);
          polygon.getContainer().setPosition(
            Phaser.Math.Clamp(
              polyPos.x + nx * nudge,
              polygon.getRadius(),
              this.arenaConfig.worldWidth - polygon.getRadius()
            ),
            Phaser.Math.Clamp(
              polyPos.y + ny * nudge,
              polygon.getRadius(),
              this.arenaConfig.worldHeight - polygon.getRadius()
            )
          );
        }

        pushedCount += 1;
      }
    }

    return pushedCount;
  }

  public getPhysicsGroup(): Phaser.Physics.Arcade.Group {
    return this.physicsGroup;
  }

  private spawnRandomPolygon(avoidPosition: Vector2D): PolygonEntity | null {
    if (this.activePolygons.size >= this.spawnerConfig.maxActivePolygons) {
      return null;
    }

    const archetype = this.pickWeightedArchetype();
    const spawnPos = this.findSafeSpawnPosition(
      avoidPosition,
      archetype.radius
    );

    this.polygonSequence += 1;
    const polygonId = `poly-${archetype.type.toLowerCase()}-${this.polygonSequence}`;

    const polygon = new PolygonEntity(
      this.scene,
      polygonId,
      spawnPos,
      archetype
    );

    const body = polygon.getPhysicsBody();
    const initialVelX = body ? body.velocity.x : 0;
    const initialVelY = body ? body.velocity.y : 0;

    this.activePolygons.set(polygonId, polygon);
    this.physicsGroup.add(polygon.getContainer());

    // Reafirmar propiedades del cuerpo físico tras añadirlo al grupo Arcade
    if (body) {
      body.setBounce(1, 1);
      body.setCollideWorldBounds(true);
      body.setVelocity(initialVelX, initialVelY);
    }

    return polygon;
  }

  private pickWeightedArchetype(): DestructiblePolygonConfigSpec {
    const types: PolygonType[] = ['SQUARE', 'TRIANGLE', 'PENTAGON'];
    const totalWeight = types.reduce(
      (sum, t) => sum + POLYGON_ARCHETYPES[t].spawnWeight,
      0
    );

    let roll = Math.random() * totalWeight;
    for (const type of types) {
      const spec = POLYGON_ARCHETYPES[type];
      if (roll < spec.spawnWeight) {
        return spec;
      }
      roll -= spec.spawnWeight;
    }

    return POLYGON_ARCHETYPES.SQUARE;
  }

  private findSafeSpawnPosition(
    avoidPosition: Vector2D,
    radius: number
  ): Vector2D {
    const pad = this.spawnerConfig.mapPaddingPx + radius;
    const minX = pad;
    const maxX = this.arenaConfig.worldWidth - pad;
    const minY = pad;
    const maxY = this.arenaConfig.worldHeight - pad;

    for (let attempt = 0; attempt < 12; attempt++) {
      const candidateX = Phaser.Math.Between(minX, maxX);
      const candidateY = Phaser.Math.Between(minY, maxY);
      const dist = Phaser.Math.Distance.Between(
        candidateX,
        candidateY,
        avoidPosition.x,
        avoidPosition.y
      );
      if (dist >= this.spawnerConfig.minDistanceFromPlayerPx) {
        return { x: candidateX, y: candidateY };
      }
    }

    return {
      x: Phaser.Math.Between(minX, maxX),
      y: Phaser.Math.Between(minY, maxY),
    };
  }

  public spawnFloatingDamageText(
    x: number,
    y: number,
    damageAmount: number,
    currentTimeMs: number
  ): void {
    const textObj = this.scene.add.text(x, y, `-${damageAmount} HP`, {
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: '14px',
      fontStyle: 'bold',
      color: '#fb7185',
      stroke: '#020617',
      strokeThickness: 3,
    });
    textObj.setOrigin(0.5, 0.5);
    textObj.setDepth(32);

    this.floatingLabels.push({
      textObj,
      startY: y,
      createdAtMs: currentTimeMs,
      durationMs: 750,
    });
  }

  public spawnFloatingShieldText(
    x: number,
    y: number,
    absorbedAmount: number,
    shieldBroken: boolean,
    currentTimeMs: number
  ): void {
    const labelText = shieldBroken
      ? `ESCUDO ROTO (-${absorbedAmount})`
      : `ESCUDO -${absorbedAmount}`;
    const textObj = this.scene.add.text(x, y, labelText, {
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: '13px',
      fontStyle: 'bold',
      color: shieldBroken ? '#fde047' : '#34d399',
      stroke: '#020617',
      strokeThickness: 3,
    });
    textObj.setOrigin(0.5, 0.5);
    textObj.setDepth(33);

    this.floatingLabels.push({
      textObj,
      startY: y,
      createdAtMs: currentTimeMs,
      durationMs: 800,
    });
  }

  private spawnFloatingXpText(
    x: number,
    y: number,
    xpAmount: number,
    currentTimeMs: number
  ): void {
    const textObj = this.scene.add.text(x, y - 10, `+${xpAmount} XP`, {
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: '13px',
      fontStyle: 'bold',
      color: '#38bdf8',
      stroke: '#020617',
      strokeThickness: 3,
    });
    textObj.setOrigin(0.5, 0.5);
    textObj.setDepth(30);

    this.floatingLabels.push({
      textObj,
      startY: y - 10,
      createdAtMs: currentTimeMs,
      durationMs: 750,
    });
  }

  private updateFloatingXpLabels(currentTimeMs: number): void {
    const remaining: FloatingXpLabel[] = [];

    for (const label of this.floatingLabels) {
      const elapsed = currentTimeMs - label.createdAtMs;
      if (elapsed >= label.durationMs) {
        label.textObj.destroy();
        continue;
      }

      const progress = Phaser.Math.Clamp(elapsed / label.durationMs, 0, 1);
      label.textObj.setY(label.startY - progress * 26);
      label.textObj.setAlpha(1 - Math.pow(progress, 1.6));
      remaining.push(label);
    }

    this.floatingLabels = remaining;
  }

  private renderDestructionBursts(currentTimeMs: number): void {
    this.burstGraphics.clear();

    this.burstEffects = this.burstEffects.filter(
      (b) => currentTimeMs - b.createdAtMs < b.durationMs
    );

    for (const burst of this.burstEffects) {
      const progress = Phaser.Math.Clamp(
        (currentTimeMs - burst.createdAtMs) / burst.durationMs,
        0,
        1
      );
      const alpha = (1 - progress) * 0.9;
      const expandedRadius = burst.baseRadius * (1 + progress * 1.15);

      // Onda poligonal en expansión
      this.burstGraphics.lineStyle(2.5, burst.color, alpha);
      const vertices: Phaser.Math.Vector2[] = [];
      for (let i = 0; i < burst.sides; i++) {
        const angle = (i * 2 * Math.PI) / burst.sides + progress * 0.6;
        vertices.push(
          new Phaser.Math.Vector2(
            burst.x + Math.cos(angle) * expandedRadius,
            burst.y + Math.sin(angle) * expandedRadius
          )
        );
      }
      this.burstGraphics.strokePoints(vertices, true);

      // Fragmentos radiales en cada vértice
      this.burstGraphics.fillStyle(burst.coreColor, alpha);
      for (const v of vertices) {
        this.burstGraphics.fillCircle(v.x, v.y, Math.max(1.5, 4 * (1 - progress)));
      }
    }
  }

  public destroy(): void {
    const allPolygons = Array.from(this.activePolygons.values());
    this.activePolygons.clear();

    for (const polygon of allPolygons) {
      polygon.destroy();
    }

    for (const label of this.floatingLabels) {
      label.textObj.destroy();
    }
    this.floatingLabels = [];

    if (this.physicsGroup?.children) {
      this.physicsGroup.clear(true, true);
      this.physicsGroup.destroy();
    }
    this.burstGraphics?.destroy();
  }
}
