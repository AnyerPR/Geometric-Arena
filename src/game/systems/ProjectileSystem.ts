import Phaser from 'phaser';
import { ArenaConfigSpec } from '../config/ArenaConfig';
import { ProjectileEntity } from '../entities/ProjectileEntity';
import {
  ProjectileConfigSpec,
  ProjectileFaction,
  ProjectileStateSnapshot,
  Vector2D,
  WeaponFireResult,
} from '../types/GameTypes';

interface ImpactDissipationEffect {
  x: number;
  y: number;
  color: number;
  baseRadius: number;
  createdAtMs: number;
  durationMs: number;
}

interface GeometricExplosionEffect {
  x: number;
  y: number;
  maxRadius: number;
  primaryColor: number;
  strokeColor: number;
  createdAtMs: number;
  durationMs: number;
}

/**
 * Sistema modular de proyectiles.
 * Administra la creación, actualización por frame, expiración por tiempo de vida,
 * destrucción al tocar los límites del mundo, proyectiles especiales y explosiones geométricas.
 */
export class ProjectileSystem {
  private readonly scene: Phaser.Scene;
  private readonly arenaConfig: ArenaConfigSpec;
  private readonly activeProjectiles: Map<string, ProjectileEntity> = new Map();
  private readonly physicsGroup: Phaser.Physics.Arcade.Group;
  private readonly impactEffectGraphics: Phaser.GameObjects.Graphics;
  private impactEffects: ImpactDissipationEffect[] = [];
  private explosionEffects: GeometricExplosionEffect[] = [];
  private projectileSequence: number = 0;
  private safeZoneOriginChecker?: (spawnPosition: Vector2D) => boolean;

  constructor(scene: Phaser.Scene, arenaConfig: ArenaConfigSpec) {
    this.scene = scene;
    this.arenaConfig = arenaConfig;
    this.physicsGroup = this.scene.physics.add.group({
      runChildUpdate: false,
    });
    this.impactEffectGraphics = this.scene.add.graphics();
    this.impactEffectGraphics.setDepth(24);
  }

  public setSafeZoneOriginChecker(
    checker: (spawnPosition: Vector2D) => boolean
  ): void {
    this.safeZoneOriginChecker = checker;
  }

  /**
   * Instancia un nuevo proyectil a partir del resultado de disparo emitido por WeaponSystem.
   */
  public spawnFromWeaponFire(
    ownerId: string,
    fireResult: WeaponFireResult,
    currentTimeMs: number
  ): ProjectileEntity | null {
    if (!fireResult.fired) return null;

    return this.spawnProjectileInternal(
      ownerId,
      fireResult.muzzlePosition,
      fireResult.directionAngleRad,
      fireResult.projectileSpec,
      currentTimeMs,
      'proj',
      'PLAYER',
      'Jugador'
    );
  }

  /**
   * Instancia un proyectil especial (ej. Cañón Devastador) integrado completamente
   * en el grupo físico, ciclo de vida y sistema de colisiones existente.
   */
  public spawnSpecialProjectile(
    ownerId: string,
    muzzlePosition: Vector2D,
    directionAngleRad: number,
    projectileSpec: ProjectileConfigSpec,
    currentTimeMs: number
  ): ProjectileEntity {
    return this.spawnProjectileInternal(
      ownerId,
      muzzlePosition,
      directionAngleRad,
      projectileSpec,
      currentTimeMs,
      'special',
      'PLAYER',
      'Cañón Devastador'
    );
  }

  /**
   * Instancia un proyectil especial de Habilidad Única de Jefe equipado por el jugador.
   */
  public spawnBossSkillProjectile(
    ownerId: string,
    skillDisplayName: string,
    muzzlePosition: Vector2D,
    directionAngleRad: number,
    projectileSpec: ProjectileConfigSpec,
    currentTimeMs: number
  ): ProjectileEntity {
    return this.spawnProjectileInternal(
      ownerId,
      muzzlePosition,
      directionAngleRad,
      projectileSpec,
      currentTimeMs,
      'bskill',
      'PLAYER',
      skillDisplayName
    );
  }

  /**
   * Instancia un proyectil disparado por un tanque enemigo IA.
   * Reutiliza exactamente el mismo ciclo de vida, física y limpieza de ProjectileSystem,
   * etiquetado con facción ENEMY para distinguirlo en colisiones, Parry y Escudo.
   */
  public spawnEnemyProjectile(
    enemyId: string,
    enemyDisplayName: string,
    muzzlePosition: Vector2D,
    directionAngleRad: number,
    projectileSpec: ProjectileConfigSpec,
    currentTimeMs: number
  ): ProjectileEntity {
    return this.spawnProjectileInternal(
      enemyId,
      muzzlePosition,
      directionAngleRad,
      projectileSpec,
      currentTimeMs,
      'eproj',
      'ENEMY',
      enemyDisplayName
    );
  }

  private spawnProjectileInternal(
    ownerId: string,
    muzzlePosition: Vector2D,
    directionAngleRad: number,
    projectileSpec: ProjectileConfigSpec,
    currentTimeMs: number,
    idPrefix: string,
    faction: ProjectileFaction,
    sourceDisplayName: string
  ): ProjectileEntity {
    this.projectileSequence += 1;
    const projectileId = `${idPrefix}-${ownerId}-${this.projectileSequence}`;
    const originatedInsideSafeZone =
      faction === 'PLAYER'
        ? (this.safeZoneOriginChecker?.(muzzlePosition) ?? false)
        : false;

    const projectile = new ProjectileEntity(
      this.scene,
      projectileId,
      ownerId,
      muzzlePosition,
      directionAngleRad,
      currentTimeMs,
      projectileSpec,
      faction,
      sourceDisplayName,
      originatedInsideSafeZone
    );

    this.activeProjectiles.set(projectileId, projectile);
    this.physicsGroup.add(projectile.getContainer());

    // Reafirmar la velocidad en el cuerpo tras añadirlo al grupo físico Arcade
    const body = projectile.getPhysicsBody();
    const velocity = projectile.getVelocity();
    if (body) {
      body.setVelocity(velocity.x, velocity.y);
    }

    return projectile;
  }

  /**
   * Genera un efecto visual de explosión geométrica expansiva (anillos octogonales, hexágono interno y fragmentos).
   */
  public triggerGeometricExplosion(
    position: Vector2D,
    explosionRadius: number,
    primaryColor: number,
    strokeColor: number,
    currentTimeMs: number
  ): void {
    const clampedX = Phaser.Math.Clamp(
      position.x,
      0,
      this.arenaConfig.worldWidth
    );
    const clampedY = Phaser.Math.Clamp(
      position.y,
      0,
      this.arenaConfig.worldHeight
    );

    this.explosionEffects.push({
      x: clampedX,
      y: clampedY,
      maxRadius: Math.max(40, explosionRadius),
      primaryColor,
      strokeColor,
      createdAtMs: currentTimeMs,
      durationMs: 420,
    });
  }

  /**
   * Actualiza todos los proyectiles activos en cada frame y elimina de forma segura
   * los que hayan alcanzado su tiempo de vida o salido de los límites del mundo.
   */
  public update(
    currentTimeMs: number,
    deltaMs: number,
    homingTargetPosition?: Vector2D
  ): void {
    const { worldWidth, worldHeight } = this.arenaConfig;

    // Tomar una copia de las entradas activas para poder eliminar varios proyectiles
    // durante el mismo frame sin invalidar el iterador del Map.
    const currentEntries = Array.from(this.activeProjectiles.entries());

    for (let i = 0; i < currentEntries.length; i++) {
      const [id, projectile] = currentEntries[i];

      if (!this.activeProjectiles.has(id) || projectile.isDestroyed()) {
        this.activeProjectiles.delete(id);
        continue;
      }

      projectile.update(currentTimeMs, deltaMs, homingTargetPosition);

      const outOfBounds = projectile.isOutOfBounds(worldWidth, worldHeight);
      const expired = projectile.isExpired(currentTimeMs);

      if (outOfBounds || expired) {
        if (
          projectile.config.explosionRadius &&
          projectile.config.explosionRadius > 0
        ) {
          this.triggerGeometricExplosion(
            projectile.getPosition(),
            projectile.config.explosionRadius * 0.78,
            projectile.config.primaryColor,
            projectile.config.strokeColor,
            currentTimeMs
          );
        }
        this.removeProjectileById(id, currentTimeMs, true);
      }
    }

    this.renderImpactEffects(currentTimeMs);
  }

  /**
   * Permite destruir un proyectil externamente desde CollisionSystem tras un impacto.
   */
  public destroyProjectileOnCollision(
    projectileId: string,
    currentTimeMs: number
  ): void {
    this.removeProjectileById(projectileId, currentTimeMs, true);
  }

  /**
   * Sincroniza la posición previa de todos los proyectiles supervivientes al finalizar
   * la resolución de colisiones del frame (garantiza barridos continuos sin tunelización).
   */
  public commitPreviousPositions(): void {
    for (const projectile of this.activeProjectiles.values()) {
      if (!projectile.isDestroyed()) {
        projectile.commitPreviousPosition();
      }
    }
  }

  /**
   * Devuelve el grupo físico de Phaser para registrar overlaps/colliders con futuros enemigos u obstáculos.
   */
  public getPhysicsGroup(): Phaser.Physics.Arcade.Group {
    return this.physicsGroup;
  }

  /**
   * Devuelve la colección de proyectiles activos para consultas espaciales o colisiones personalizadas.
   */
  public getActiveProjectiles(): ProjectileEntity[] {
    return Array.from(this.activeProjectiles.values());
  }

  /**
   * Devuelve snapshots serializables libres de dependencias de Phaser.
   */
  public getProjectileSnapshots(
    currentTimeMs: number
  ): ProjectileStateSnapshot[] {
    const snapshots: ProjectileStateSnapshot[] = [];
    for (const projectile of this.activeProjectiles.values()) {
      snapshots.push(projectile.getStateSnapshot(currentTimeMs));
    }
    return snapshots;
  }

  public getActiveCount(): number {
    return this.activeProjectiles.size;
  }

  public getActiveEnemyProjectileCount(): number {
    let count = 0;
    for (const projectile of this.activeProjectiles.values()) {
      if (!projectile.isDestroyed() && projectile.isEnemyProjectile()) {
        count += 1;
      }
    }
    return count;
  }

  private removeProjectileById(
    projectileId: string,
    currentTimeMs: number,
    spawnImpactRing: boolean
  ): void {
    const projectile = this.activeProjectiles.get(projectileId);
    if (!projectile) return;

    this.activeProjectiles.delete(projectileId);

    if (spawnImpactRing) {
      const pos: Vector2D = projectile.getPosition();
      const clampedX = Phaser.Math.Clamp(pos.x, 0, this.arenaConfig.worldWidth);
      const clampedY = Phaser.Math.Clamp(
        pos.y,
        0,
        this.arenaConfig.worldHeight
      );
      this.impactEffects.push({
        x: clampedX,
        y: clampedY,
        color: projectile.config.strokeColor,
        baseRadius: projectile.getRadius(),
        createdAtMs: currentTimeMs,
        durationMs: 160,
      });
    }

    const container = projectile.getContainer();
    if (this.physicsGroup?.children && this.physicsGroup.contains(container)) {
      this.physicsGroup.remove(container, true, false);
    }

    projectile.destroy();
  }

  private renderImpactEffects(currentTimeMs: number): void {
    this.impactEffectGraphics.clear();

    this.impactEffects = this.impactEffects.filter(
      (fx) => currentTimeMs - fx.createdAtMs < fx.durationMs
    );

    for (const fx of this.impactEffects) {
      const progress = Phaser.Math.Clamp(
        (currentTimeMs - fx.createdAtMs) / fx.durationMs,
        0,
        1
      );
      const alpha = (1 - progress) * 0.85;
      const currentRadius = fx.baseRadius + progress * 14;

      this.impactEffectGraphics.lineStyle(2, fx.color, alpha);
      this.impactEffectGraphics.strokeCircle(fx.x, fx.y, currentRadius);
    }

    this.explosionEffects = this.explosionEffects.filter(
      (exp) => currentTimeMs - exp.createdAtMs < exp.durationMs
    );

    for (const exp of this.explosionEffects) {
      const progress = Phaser.Math.Clamp(
        (currentTimeMs - exp.createdAtMs) / exp.durationMs,
        0,
        1
      );
      const easeOut = 1 - Math.pow(1 - progress, 3);
      const alpha = (1 - progress) * 0.95;
      const outerRadius = exp.maxRadius * easeOut;
      const innerRadius = exp.maxRadius * 0.62 * easeOut;

      // Relleno de onda expansiva semitransparente
      this.impactEffectGraphics.fillStyle(exp.primaryColor, alpha * 0.24);
      this.impactEffectGraphics.fillCircle(exp.x, exp.y, outerRadius);

      // Núcleo destellante inicial
      if (progress < 0.45) {
        const coreAlpha = (1 - progress / 0.45) * 0.85;
        this.impactEffectGraphics.fillStyle(0xffffff, coreAlpha);
        this.impactEffectGraphics.fillCircle(
          exp.x,
          exp.y,
          Math.max(8, exp.maxRadius * 0.3 * (1 - progress))
        );
      }

      // Onda exterior octogonal
      const octagonVertices: Phaser.Math.Vector2[] = [];
      for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI) / 4 + progress * 0.35;
        octagonVertices.push(
          new Phaser.Math.Vector2(
            exp.x + Math.cos(angle) * outerRadius,
            exp.y + Math.sin(angle) * outerRadius
          )
        );
      }
      this.impactEffectGraphics.lineStyle(3.5, exp.strokeColor, alpha);
      this.impactEffectGraphics.strokePoints(octagonVertices, true);

      // Onda interior hexagonal contrarrotante
      const hexVertices: Phaser.Math.Vector2[] = [];
      for (let i = 0; i < 6; i++) {
        const angle = (i * Math.PI) / 3 - progress * 0.6;
        hexVertices.push(
          new Phaser.Math.Vector2(
            exp.x + Math.cos(angle) * innerRadius,
            exp.y + Math.sin(angle) * innerRadius
          )
        );
      }
      this.impactEffectGraphics.lineStyle(2, 0xffffff, alpha * 0.85);
      this.impactEffectGraphics.strokePoints(hexVertices, true);

      // Fragmentos geométricos radiales en los 8 vértices
      this.impactEffectGraphics.fillStyle(exp.strokeColor, alpha);
      for (const v of octagonVertices) {
        this.impactEffectGraphics.fillCircle(
          v.x,
          v.y,
          Math.max(2, 5.5 * (1 - progress))
        );
      }
    }
  }

  public destroy(): void {
    const allProjectiles = Array.from(this.activeProjectiles.values());
    this.activeProjectiles.clear();

    for (const projectile of allProjectiles) {
      projectile.destroy();
    }

    this.impactEffects = [];
    this.explosionEffects = [];
    if (this.physicsGroup?.children) {
      this.physicsGroup.clear(true, true);
      this.physicsGroup.destroy();
    }
    this.impactEffectGraphics?.destroy();
  }
}
