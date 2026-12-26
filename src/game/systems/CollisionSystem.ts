import {
  circleIntersection,
  computeCircleOverlap,
} from '../../../shared/math';
import {
  resolveEntityAgainstSpaceBlocks,
  SPACE_BLOCK_PHYSICS_CONSTANTS,
  type SpaceBlockObstacle,
} from '../../../shared/math/SolidBlockPhysics';
import { EnemyTankEntity } from '../entities/EnemyTankEntity';
import { PlayerEntity } from '../entities/PlayerEntity';
import { PolygonEntity } from '../entities/PolygonEntity';
import { ProjectileEntity } from '../entities/ProjectileEntity';
import {
  BossArchetypeId,
  EnemyArchetypeId,
  PolygonType,
  Vector2D,
} from '../types/GameTypes';
import { BossAreaHazardHitEvent, BossSystem } from './BossSystem';
import { EconomySystem } from './EconomySystem';
import { EnemySystem } from './EnemySystem';
import { ExperienceSystem } from './ExperienceSystem';
import { ContactDamageEvent, HealthSystem } from './HealthSystem';
import { PolygonSystem } from './PolygonSystem';
import { ProjectileSystem } from './ProjectileSystem';
import { SafeZoneSystem } from './SafeZoneSystem';

export type OnShieldAbsorbImpactCallback = (
  position: Vector2D,
  absorbedAmount: number,
  shieldBroken: boolean,
  currentTimeMs: number
) => void;

export type OnTryParryContactAttackCallback = (
  playerPosition: Vector2D,
  currentTimeMs: number
) => boolean;

export type OnTryParryEnemyProjectileCallback = (
  projectile: ProjectileEntity,
  playerPosition: Vector2D,
  playerId: string,
  currentTimeMs: number
) => boolean;

/**
 * Sistema modular de colisiones y aplicación de daño.
 * Evalúa:
 * - Proyectiles del jugador (y proyectiles enemigos reflejados por Parry) contra polígonos y enemigos IA.
 * - Proyectiles enemigos contra polígonos (sin XP al jugador) y contra el jugador (Parry -> Escudo -> HP).
 * - Daño por contacto de polígonos y tanques enemigos con el jugador (Parry -> Escudo -> HP + cooldown por entidad).
 * - Separación física entre polígonos y tanques enemigos.
 */
export class CollisionSystem {
  private readonly projectileSystem: ProjectileSystem;
  private readonly polygonSystem: PolygonSystem;
  private readonly experienceSystem: ExperienceSystem;
  private readonly healthSystem: HealthSystem;
  private readonly onShieldAbsorbImpact?: OnShieldAbsorbImpactCallback;
  private readonly onTryParryContactAttack?: OnTryParryContactAttackCallback;
  private readonly enemySystem?: EnemySystem;
  private readonly onTryParryEnemyProjectile?: OnTryParryEnemyProjectileCallback;
  private readonly safeZoneSystem?: SafeZoneSystem;
  private readonly bossSystem?: BossSystem;
  private readonly economySystem?: EconomySystem;
  private readonly onPlayerEnemyKilled?: (
    archetypeId: EnemyArchetypeId,
    currentTimeMs: number
  ) => void;
  private onPhysicalEnemyDrop?: (
    enemyId: string,
    archetypeId: EnemyArchetypeId,
    enemyDisplayName: string,
    position: Vector2D,
    currentTimeMs: number
  ) => void;
  private onPhysicalBossDrop?: (
    bossId: string,
    bossArchetypeId: BossArchetypeId,
    bossDisplayName: string,
    position: Vector2D,
    currentTimeMs: number
  ) => void;
  private readonly consumedProjectileIds: Set<string> = new Set();

  constructor(
    projectileSystem: ProjectileSystem,
    polygonSystem: PolygonSystem,
    experienceSystem: ExperienceSystem,
    healthSystem: HealthSystem,
    onShieldAbsorbImpact?: OnShieldAbsorbImpactCallback,
    onTryParryContactAttack?: OnTryParryContactAttackCallback,
    enemySystem?: EnemySystem,
    onTryParryEnemyProjectile?: OnTryParryEnemyProjectileCallback,
    safeZoneSystem?: SafeZoneSystem,
    bossSystem?: BossSystem,
    economySystem?: EconomySystem,
    onPlayerEnemyKilled?: (
      archetypeId: EnemyArchetypeId,
      currentTimeMs: number
    ) => void
  ) {
    this.projectileSystem = projectileSystem;
    this.polygonSystem = polygonSystem;
    this.experienceSystem = experienceSystem;
    this.healthSystem = healthSystem;
    this.onShieldAbsorbImpact = onShieldAbsorbImpact;
    this.onTryParryContactAttack = onTryParryContactAttack;
    this.enemySystem = enemySystem;
    this.onTryParryEnemyProjectile = onTryParryEnemyProjectile;
    this.safeZoneSystem = safeZoneSystem;
    this.bossSystem = bossSystem;
    this.economySystem = economySystem;
    this.onPlayerEnemyKilled = onPlayerEnemyKilled;
  }

  public setPhysicalDropHandlers(handlers: {
    readonly onEnemyDrop?: (
      enemyId: string,
      archetypeId: EnemyArchetypeId,
      enemyDisplayName: string,
      position: Vector2D,
      currentTimeMs: number
    ) => void;
    readonly onBossDrop?: (
      bossId: string,
      bossArchetypeId: BossArchetypeId,
      bossDisplayName: string,
      position: Vector2D,
      currentTimeMs: number
    ) => void;
  }): void {
    this.onPhysicalEnemyDrop = handlers.onEnemyDrop;
    this.onPhysicalBossDrop = handlers.onBossDrop;
  }

  private lastPlayerPos: Vector2D | null = null;

  public update(player: PlayerEntity, currentTimeMs: number): void {
    this.resolveEnemyProjectilesAgainstSafeZone(currentTimeMs);
    this.resolveProjectileToBossCollisions(player, currentTimeMs);
    this.resolveProjectileToEnemyCollisions(player, currentTimeMs);
    this.resolveProjectileToPolygonCollisions(player, currentTimeMs);
    this.resolveEnemyProjectileToPlayerCollisions(player, currentTimeMs);
    this.resolvePlayerToBossCollisions(player, currentTimeMs);
    this.resolvePlayerToEnemyCollisions(player, currentTimeMs);
    this.resolvePlayerToPolygonCollisions(player, currentTimeMs);
    this.resolveEnemySeparationCollisions(currentTimeMs);
    this.resolvePolygonToPolygonCollisions();
    const finalPos = player.getPosition();
    this.lastPlayerPos = { x: finalPos.x, y: finalPos.y };
  }

  /**
   * Procesa el impacto de un ataque de área de jefe (Onda Sísmica o Bombardeo de Zona) sobre el jugador.
   * Respeta la Zona Segura, el Parry Perfecto [E] y el Escudo de Energía de Defensa.
   */
  public resolveBossAreaHazardHitOnPlayer(
    player: PlayerEntity,
    hazardRadiusPx: number,
    event: BossAreaHazardHitEvent,
    currentTimeMs: number
  ): void {
    if (
      this.healthSystem.isDefeated() ||
      this.safeZoneSystem?.isPlayerInside()
    ) {
      return;
    }

    const playerPos = player.getPosition();
    const playerRadius = player.getHullRadius();
    const dx = playerPos.x - event.epicenter.x;
    const dy = playerPos.y - event.epicenter.y;
    const dist = Math.hypot(dx, dy);

    if (dist > hazardRadiusPx + playerRadius) {
      return;
    }

    // 1. El Parry Perfecto [E] permite anular la onda o el bombardeo si se sincroniza dentro de la ventana de 200ms
    if (
      this.onTryParryContactAttack &&
      this.onTryParryContactAttack(playerPos, currentTimeMs)
    ) {
      return;
    }

    const nx = dist > 0.001 ? dx / dist : 1;
    const ny = dist > 0.001 ? dy / dist : 0;
    const playerBody = player.getPhysicsBody();
    playerBody.setVelocity(
      playerBody.velocity.x + nx * event.knockbackForce,
      playerBody.velocity.y + ny * event.knockbackForce
    );

    const damageEvent = this.healthSystem.applyExternalProjectileDamage(
      event.sourceId,
      event.sourceName,
      event.damage
    );

    this.applyPlayerDamageFeedback(
      player,
      playerPos,
      playerRadius,
      -nx,
      -ny,
      damageEvent,
      currentTimeMs
    );
  }

  /**
   * Intercepta y neutraliza:
   * 1) Cualquier proyectil enemigo que alcance el perímetro de la Zona Segura desde fuera.
   * 2) Cualquier disparo del jugador originado dentro de la Zona Segura que intente salir
   *    al exterior, evitando disparar impunemente desde el refugio seguro.
   */
  private resolveEnemyProjectilesAgainstSafeZone(currentTimeMs: number): void {
    if (!this.safeZoneSystem) return;

    const projectiles = this.projectileSystem.getActiveProjectiles();
    if (projectiles.length === 0) return;

    for (let i = 0; i < projectiles.length; i++) {
      const projectile = projectiles[i];
      if (
        projectile.isDestroyed() ||
        this.consumedProjectileIds.has(projectile.id)
      ) {
        continue;
      }

      const projPos = projectile.getPosition();
      const projRadius = projectile.getRadius();

      if (projectile.isEnemyProjectile()) {
        if (
          this.safeZoneSystem.isCircleInsideOrTouching(projPos, projRadius, 0)
        ) {
          this.markProjectileConsumed(projectile.id);
          this.safeZoneSystem.recordEnemyProjectileIntercepted(
            projPos,
            currentTimeMs
          );
          this.projectileSystem.destroyProjectileOnCollision(
            projectile.id,
            currentTimeMs
          );
        }
      } else if (projectile.originatedInsideSafeZone) {
        // Si el proyectil salió desde dentro de la Zona Segura, se disipa al tocar el borde
        // sin poder cruzar nunca hacia afuera.
        if (!this.safeZoneSystem.isPointInside(projPos, -projRadius)) {
          this.markProjectileConsumed(projectile.id);
          this.safeZoneSystem.recordOutboundPlayerProjectileBlocked(
            projPos,
            currentTimeMs
          );
          this.projectileSystem.destroyProjectileOnCollision(
            projectile.id,
            currentTimeMs
          );
        }
      }
    }
  }

  /**
   * Evalúa impactos de proyectiles aliados (del jugador o reflejados por Parry) contra el Jefe activo.
   */
  private resolveProjectileToBossCollisions(
    player: PlayerEntity,
    currentTimeMs: number
  ): void {
    const boss = this.bossSystem?.getActiveBoss();
    if (!boss || !boss.isAlive()) return;

    const projectiles = this.projectileSystem.getActiveProjectiles();
    if (projectiles.length === 0) return;

    const bossPos = boss.getPosition();
    const bossRadius = boss.getRadius();

    for (let i = 0; i < projectiles.length; i++) {
      const projectile = projectiles[i];

      if (
        projectile.isDestroyed() ||
        projectile.isEnemyProjectile() ||
        this.consumedProjectileIds.has(projectile.id) ||
        boss.hasBeenHitByProjectile(projectile.id)
      ) {
        continue;
      }

      const projPos = projectile.getPosition();

      if (
        circleIntersection(
          projPos.x,
          projPos.y,
          projectile.getRadius(),
          bossPos.x,
          bossPos.y,
          bossRadius
        )
      ) {
        this.markProjectileConsumed(projectile.id);
        boss.registerProjectileHit(projectile.id);

        const impactPosition: Vector2D = { x: projPos.x, y: projPos.y };
        const explosionRadius = projectile.config.explosionRadius ?? 0;
        const splashDamage = projectile.config.splashDamage ?? 0;
        const projPrimaryColor = projectile.config.primaryColor;
        const projStrokeColor = projectile.config.strokeColor;
        const projDamage = projectile.getDamage();
        const projOwnerId = projectile.ownerId;
        const projDirection = projectile.getDirectionAngleRad();

        this.projectileSystem.destroyProjectileOnCollision(
          projectile.id,
          currentTimeMs
        );

        const damageResult = boss.applyDamage(
          projDamage,
          projOwnerId,
          projDirection,
          currentTimeMs
        );

        if (damageResult.destroyed) {
          this.handleBossDestroyed(
            boss.id,
            boss.config.id,
            boss.config.displayName,
            bossPos,
            damageResult.xpReward,
            currentTimeMs
          );
        }

        if (explosionRadius > 0) {
          this.projectileSystem.triggerGeometricExplosion(
            impactPosition,
            explosionRadius,
            projPrimaryColor,
            projStrokeColor,
            currentTimeMs
          );

          if (splashDamage > 0) {
            this.applySplashDamageToNearbyEnemies(
              impactPosition,
              explosionRadius,
              splashDamage,
              '',
              projectile.id,
              projOwnerId,
              player.getPosition(),
              currentTimeMs
            );
            this.applySplashDamageToNearbyPolygons(
              impactPosition,
              explosionRadius,
              splashDamage,
              '',
              projectile.id,
              projOwnerId,
              currentTimeMs
            );
          }
        }
      }
    }
  }

  /**
   * Evalúa impactos de proyectiles aliados (del jugador o reflejados por Parry) contra tanques enemigos IA.
   */
  private resolveProjectileToEnemyCollisions(
    player: PlayerEntity,
    currentTimeMs: number
  ): void {
    if (!this.enemySystem) return;

    const projectiles = this.projectileSystem.getActiveProjectiles();
    const enemies = this.enemySystem.getActiveEnemies();

    if (projectiles.length === 0 || enemies.length === 0) return;
    const playerPos = player.getPosition();

    for (let i = 0; i < projectiles.length; i++) {
      const projectile = projectiles[i];

      if (
        projectile.isDestroyed() ||
        projectile.isEnemyProjectile() ||
        this.consumedProjectileIds.has(projectile.id)
      ) {
        continue;
      }

      const projPos = projectile.getPosition();
      const projRadius = projectile.getRadius();

      for (let j = 0; j < enemies.length; j++) {
        const enemy = enemies[j];

        if (
          !enemy.isAlive() ||
          enemy.isDestroyed() ||
          enemy.hasBeenHitByProjectile(projectile.id)
        ) {
          continue;
        }

        const enemyPos = enemy.getPosition();

        if (
          circleIntersection(
            projPos.x,
            projPos.y,
            projRadius,
            enemyPos.x,
            enemyPos.y,
            enemy.getRadius()
          )
        ) {
          this.markProjectileConsumed(projectile.id);
          enemy.registerProjectileHit(projectile.id);

          const impactPosition: Vector2D = { x: projPos.x, y: projPos.y };
          const explosionRadius = projectile.config.explosionRadius ?? 0;
          const splashDamage = projectile.config.splashDamage ?? 0;
          const projPrimaryColor = projectile.config.primaryColor;
          const projStrokeColor = projectile.config.strokeColor;
          const projDamage = projectile.getDamage();
          const projOwnerId = projectile.ownerId;
          const projDirection = projectile.getDirectionAngleRad();

          this.projectileSystem.destroyProjectileOnCollision(
            projectile.id,
            currentTimeMs
          );

          const damageResult = enemy.applyDamage(
            projDamage,
            projOwnerId,
            projDirection,
            currentTimeMs
          );

          if (damageResult.destroyed) {
            this.handleEnemyDestroyed(
              enemy.id,
              enemy.config.id,
              enemy.config.displayName,
              enemyPos,
              damageResult.xpReward,
              playerPos,
              currentTimeMs
            );
          }

          if (explosionRadius > 0) {
            this.projectileSystem.triggerGeometricExplosion(
              impactPosition,
              explosionRadius,
              projPrimaryColor,
              projStrokeColor,
              currentTimeMs
            );

            if (splashDamage > 0) {
              this.applySplashDamageToNearbyEnemies(
                impactPosition,
                explosionRadius,
                splashDamage,
                enemy.id,
                projectile.id,
                projOwnerId,
                playerPos,
                currentTimeMs
              );
              this.applySplashDamageToNearbyPolygons(
                impactPosition,
                explosionRadius,
                splashDamage,
                '',
                projectile.id,
                projOwnerId,
                currentTimeMs
              );
            }
          }

          break;
        }
      }
    }
  }

  /**
   * Detecta colisiones circulares exactas entre cada proyectil activo y los polígonos vivos.
   * Si un proyectil enemigo destruye un polígono, el polígono se destruye sin otorgar XP al jugador.
   */
  private resolveProjectileToPolygonCollisions(
    player: PlayerEntity,
    currentTimeMs: number
  ): void {
    const projectiles: ProjectileEntity[] =
      this.projectileSystem.getActiveProjectiles();
    const polygons: PolygonEntity[] = this.polygonSystem.getActivePolygons();

    if (projectiles.length === 0 || polygons.length === 0) return;
    const playerPos = player.getPosition();

    for (let i = 0; i < projectiles.length; i++) {
      const projectile = projectiles[i];

      if (
        projectile.isDestroyed() ||
        this.consumedProjectileIds.has(projectile.id)
      ) {
        continue;
      }

      const projPos = projectile.getPosition();
      const projRadius = projectile.getRadius();

      for (let j = 0; j < polygons.length; j++) {
        const polygon = polygons[j];

        if (
          !polygon.isAlive() ||
          polygon.isDestroyed() ||
          polygon.hasBeenHitByProjectile(projectile.id)
        ) {
          continue;
        }

        const polyPos = polygon.getPosition();

        if (
          circleIntersection(
            projPos.x,
            projPos.y,
            projRadius,
            polyPos.x,
            polyPos.y,
            polygon.getRadius()
          )
        ) {
          this.markProjectileConsumed(projectile.id);
          polygon.registerProjectileHit(projectile.id);

          const impactPosition: Vector2D = { x: projPos.x, y: projPos.y };
          const explosionRadius = projectile.config.explosionRadius ?? 0;
          const splashDamage = projectile.config.splashDamage ?? 0;
          const projPrimaryColor = projectile.config.primaryColor;
          const projStrokeColor = projectile.config.strokeColor;
          const projDamage = projectile.getDamage();
          const projOwnerId = projectile.ownerId;
          const projDirection = projectile.getDirectionAngleRad();
          const isPlayerProjectile = !projectile.isEnemyProjectile();

          this.projectileSystem.destroyProjectileOnCollision(
            projectile.id,
            currentTimeMs
          );

          const damageResult = polygon.applyDamage(
            projDamage,
            projOwnerId,
            projDirection,
            currentTimeMs
          );

          if (damageResult.destroyed) {
            this.handlePolygonDestroyed(
              polygon.id,
              polygon.config.type,
              polyPos,
              isPlayerProjectile ? damageResult.xpReward : 0,
              currentTimeMs
            );
          }

          if (explosionRadius > 0 && isPlayerProjectile) {
            this.projectileSystem.triggerGeometricExplosion(
              impactPosition,
              explosionRadius,
              projPrimaryColor,
              projStrokeColor,
              currentTimeMs
            );

            if (splashDamage > 0) {
              this.applySplashDamageToNearbyPolygons(
                impactPosition,
                explosionRadius,
                splashDamage,
                polygon.id,
                projectile.id,
                projOwnerId,
                currentTimeMs
              );
              this.applySplashDamageToNearbyEnemies(
                impactPosition,
                explosionRadius,
                splashDamage,
                '',
                projectile.id,
                projOwnerId,
                playerPos,
                currentTimeMs
              );
            }
          }

          break;
        }
      }
    }
  }

  /**
   * Evalúa impactos de proyectiles enemigos sobre el jugador:
   * 1. Si el Parry Perfecto (tecla E) está activo, refleja el proyectil hacia los enemigos (0 daño, escudo intacto).
   * 2. En caso contrario, consume el proyectil y aplica daño respetando Escudo de Defensa y HP del jugador.
   */
  private resolveEnemyProjectileToPlayerCollisions(
    player: PlayerEntity,
    currentTimeMs: number
  ): void {
    if (
      this.healthSystem.isDefeated() ||
      this.safeZoneSystem?.isPlayerInside()
    ) {
      return;
    }

    const projectiles = this.projectileSystem.getActiveProjectiles();
    if (projectiles.length === 0) return;

    const playerPos = player.getPosition();
    const playerRadius = player.getHullRadius();
    const playerBody = player.getPhysicsBody();

    for (let i = 0; i < projectiles.length; i++) {
      const projectile = projectiles[i];

      if (
        projectile.isDestroyed() ||
        !projectile.isEnemyProjectile() ||
        this.consumedProjectileIds.has(projectile.id)
      ) {
        continue;
      }

      const projPos = projectile.getPosition();
      const dx = projPos.x - playerPos.x;
      const dy = projPos.y - playerPos.y;

      if (
        circleIntersection(
          projPos.x,
          projPos.y,
          projectile.getRadius(),
          playerPos.x,
          playerPos.y,
          playerRadius
        )
      ) {
        // 1a. Si el proyectil es reflejable, intentar reflexión por Parry Perfecto (E)
        if (
          projectile.isReflectable() &&
          this.onTryParryEnemyProjectile &&
          this.onTryParryEnemyProjectile(
            projectile,
            playerPos,
            player.id,
            currentTimeMs
          )
        ) {
          continue;
        }

        // 1b. Si es un obús pesado no reflejable de Jefe, el Parry Perfecto (E) anula el daño y detona su onda sin devolver el proyectil
        if (
          !projectile.isReflectable() &&
          this.onTryParryContactAttack &&
          this.onTryParryContactAttack(playerPos, currentTimeMs)
        ) {
          this.markProjectileConsumed(projectile.id);
          this.projectileSystem.destroyProjectileOnCollision(
            projectile.id,
            currentTimeMs
          );
          continue;
        }

        // 2. Consumir proyectil enemigo y aplicar daño mediante HealthSystem (Escudo -> HP)
        this.markProjectileConsumed(projectile.id);
        const damageAmount = projectile.getDamage();
        const sourceName = projectile.sourceDisplayName;
        const impactAngle = projectile.getDirectionAngleRad();
        const expRadius = projectile.config.explosionRadius ?? 0;
        const projPrimary = projectile.config.primaryColor;
        const projStroke = projectile.config.strokeColor;

        this.projectileSystem.destroyProjectileOnCollision(
          projectile.id,
          currentTimeMs
        );

        if (expRadius > 0) {
          this.projectileSystem.triggerGeometricExplosion(
            projPos,
            expRadius * 0.72,
            projPrimary,
            projStroke,
            currentTimeMs
          );
        }

        const impactEvent = this.healthSystem.applyExternalProjectileDamage(
          projectile.id,
          sourceName,
          damageAmount
        );

        const dist = Math.hypot(dx, dy) || 1;
        const nx = dx / dist;
        const ny = dy / dist;

        playerBody.setVelocity(
          playerBody.velocity.x + Math.cos(impactAngle) * 28,
          playerBody.velocity.y + Math.sin(impactAngle) * 28
        );

        this.applyPlayerDamageFeedback(
          player,
          playerPos,
          playerRadius,
          nx,
          ny,
          impactEvent,
          currentTimeMs
        );
      }
    }
  }

  /**
   * Evalúa el contacto físico entre tanques enemigos y el jugador.
   * Respeta Parry Perfecto (tecla E), Escudo de Energía de Defensa y cooldown individual por enemigo.
   */
  private resolvePlayerToEnemyCollisions(
    player: PlayerEntity,
    currentTimeMs: number
  ): void {
    if (!this.enemySystem) return;

    const enemies: EnemyTankEntity[] = this.enemySystem.getActiveEnemies();
    if (enemies.length === 0) return;

    const playerRadius = player.getHullRadius();
    const playerBody = player.getPhysicsBody();

    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
      if (!enemy.isAlive() || enemy.isDestroyed()) continue;

      const playerPos = player.getPosition();
      const enemyPos = enemy.getPosition();
      const contact = computeCircleOverlap(
        enemyPos.x,
        enemyPos.y,
        enemy.getRadius(),
        playerPos.x,
        playerPos.y,
        playerRadius,
        1,
        false
      );

      if (contact.intersects) {
        const overlap = contact.overlap;
        const nx = contact.normalX;
        const ny = contact.normalY;

        if (overlap > 0) {
          enemy.setPosition(
            enemyPos.x + nx * overlap * 0.65,
            enemyPos.y + ny * overlap * 0.65
          );
          if (!this.healthSystem.isDefeated()) {
            player.setPosition(
              playerPos.x - nx * overlap * 0.35,
              playerPos.y - ny * overlap * 0.35
            );
          }
        }

        const enemyBody = enemy.getPhysicsBody();
        if (enemyBody && enemyBody.enable) {
          enemyBody.setVelocity(
            enemyBody.velocity.x + nx * 85,
            enemyBody.velocity.y + ny * 85
          );
        }

        if (!this.healthSystem.isDefeated()) {
          // Si el jugador está dentro de la Zona Segura, no puede recibir daño por contacto enemigo
          if (this.safeZoneSystem?.isPlayerInside()) {
            const clamp = this.safeZoneSystem.enforceEnemyOutsideBoundary(
              enemy.id,
              enemy.getPosition(),
              enemy.getRadius(),
              currentTimeMs
            );
            if (clamp.clamped) {
              enemy.setPosition(clamp.position.x, clamp.position.y);
            }
            continue;
          }

          // 1. Comprobar primero Parry Perfecto (tecla E)
          if (
            this.onTryParryContactAttack &&
            this.onTryParryContactAttack(playerPos, currentTimeMs)
          ) {
            continue;
          }

          playerBody.setVelocity(
            playerBody.velocity.x - nx * 36,
            playerBody.velocity.y - ny * 36
          );

          // 2. Aplicar daño por contacto con cooldown individual por enemigo y soporte de Escudo de Defensa
          const contactResult = this.healthSystem.tryApplyContactDamage(
            enemy.id,
            `${enemy.config.displayName} (Contacto)`,
            enemy.config.contactDamage,
            enemy.config.contactCooldownMs,
            currentTimeMs,
            true
          );

          this.applyPlayerDamageFeedback(
            player,
            playerPos,
            playerRadius,
            nx,
            ny,
            contactResult,
            currentTimeMs
          );
        }
      }
    }
  }

  /**
   * Evalúa el contacto físico o embestida entre el Jefe activo y el jugador.
   * Respeta Zona Segura, Parry Perfecto [E], Escudo de Defensa y cooldown individual.
   */
  private resolvePlayerToBossCollisions(
    player: PlayerEntity,
    currentTimeMs: number
  ): void {
    const boss = this.bossSystem?.getActiveBoss();
    if (!boss || !boss.isAlive()) return;

    const playerRadius = player.getHullRadius();
    const playerBody = player.getPhysicsBody();
    const playerPos = player.getPosition();
    const bossPos = boss.getPosition();
    const contact = computeCircleOverlap(
      bossPos.x,
      bossPos.y,
      boss.getRadius(),
      playerPos.x,
      playerPos.y,
      playerRadius,
      1,
      false
    );

    if (contact.intersects) {
      const overlap = contact.overlap;
      const nx = contact.normalX;
      const ny = contact.normalY;

      if (overlap > 0) {
        boss.setPosition(
          bossPos.x + nx * overlap * 0.45,
          bossPos.y + ny * overlap * 0.45
        );
        if (!this.healthSystem.isDefeated()) {
          player.setPosition(
            playerPos.x - nx * overlap * 0.55,
            playerPos.y - ny * overlap * 0.55
          );
        }
      }

      this.bossSystem?.enforceSafeZoneExclusionForBoss(boss, currentTimeMs);

      if (
        this.healthSystem.isDefeated() ||
        this.safeZoneSystem?.isPlayerInside()
      ) {
        return;
      }

      if (
        this.onTryParryContactAttack &&
        this.onTryParryContactAttack(playerPos, currentTimeMs)
      ) {
        return;
      }

      playerBody.setVelocity(
        playerBody.velocity.x - nx * 85,
        playerBody.velocity.y - ny * 85
      );

      const contactDamage = boss.getIsChargingLunge()
        ? Math.round(boss.config.contactDamage * 1.2)
        : boss.config.contactDamage;

      const contactResult = this.healthSystem.tryApplyContactDamage(
        boss.id,
        `${boss.config.displayName} (${boss.getIsChargingLunge() ? 'Embestida' : 'Contacto'})`,
        contactDamage,
        boss.config.contactCooldownMs,
        currentTimeMs,
        true
      );

      this.applyPlayerDamageFeedback(
        player,
        playerPos,
        playerRadius,
        nx,
        ny,
        contactResult,
        currentTimeMs
      );
    }
  }

  private applySplashDamageToNearbyEnemies(
    epicenter: Vector2D,
    explosionRadius: number,
    splashDamage: number,
    directTargetId: string,
    projectileId: string,
    ownerId: string,
    playerPos: Vector2D,
    currentTimeMs: number
  ): void {
    if (!this.enemySystem) return;

    const candidates = this.enemySystem.getActiveEnemies();
    const splashHitKey = `${projectileId}-splash`;

    for (let i = 0; i < candidates.length; i++) {
      const target = candidates[i];
      if (
        target.id === directTargetId ||
        !target.isAlive() ||
        target.isDestroyed() ||
        target.hasBeenHitByProjectile(splashHitKey)
      ) {
        continue;
      }

      const targetPos = target.getPosition();
      const dx = targetPos.x - epicenter.x;
      const dy = targetPos.y - epicenter.y;

      if (
        circleIntersection(
          targetPos.x,
          targetPos.y,
          target.getRadius(),
          epicenter.x,
          epicenter.y,
          explosionRadius
        )
      ) {
        target.registerProjectileHit(splashHitKey);
        const knockbackAngle = Math.atan2(dy, dx);
        const splashResult = target.applyDamage(
          splashDamage,
          ownerId,
          knockbackAngle,
          currentTimeMs
        );

        if (splashResult.destroyed) {
          this.handleEnemyDestroyed(
            target.id,
            target.config.id,
            target.config.displayName,
            targetPos,
            splashResult.xpReward,
            playerPos,
            currentTimeMs
          );
        }
      }
    }
  }

  private applySplashDamageToNearbyPolygons(
    epicenter: Vector2D,
    explosionRadius: number,
    splashDamage: number,
    directTargetId: string,
    projectileId: string,
    ownerId: string,
    currentTimeMs: number
  ): void {
    const candidates = this.polygonSystem.getActivePolygons();
    const splashHitKey = `${projectileId}-splash`;

    for (let i = 0; i < candidates.length; i++) {
      const target = candidates[i];
      if (
        target.id === directTargetId ||
        !target.isAlive() ||
        target.isDestroyed() ||
        target.hasBeenHitByProjectile(splashHitKey)
      ) {
        continue;
      }

      const targetPos = target.getPosition();
      const dx = targetPos.x - epicenter.x;
      const dy = targetPos.y - epicenter.y;

      if (
        circleIntersection(
          targetPos.x,
          targetPos.y,
          target.getRadius(),
          epicenter.x,
          epicenter.y,
          explosionRadius
        )
      ) {
        target.registerProjectileHit(splashHitKey);
        const knockbackAngle = Math.atan2(dy, dx);
        const splashResult = target.applyDamage(
          splashDamage,
          ownerId,
          knockbackAngle,
          currentTimeMs
        );

        if (splashResult.destroyed) {
          this.handlePolygonDestroyed(
            target.id,
            target.config.type,
            targetPos,
            splashResult.xpReward,
            currentTimeMs
          );
        }
      }
    }
  }

  /**
   * Resuelve la onda real de la habilidad auxiliar Descarga Electromagnética (EMP) [1/2]:
   * - Daña y empuja enemigos cercanos dentro del radio (concediendo XP, Módulos, Piezas y conteo de familia si son destruidos).
   * - Daña y empuja polígonos cercanos dentro del radio (concediendo XP y Piezas si son destruidos).
   * - Daña y empuja al Jefe activo si se encuentra dentro del radio.
   */
  public resolveEmpDischargeWave(
    epicenter: Vector2D,
    radiusPx: number,
    damage: number,
    pushForce: number,
    playerOwnerId: string,
    currentTimeMs: number
  ): {
    readonly enemiesDamaged: number;
    readonly enemiesDestroyed: number;
    readonly polygonsDamaged: number;
    readonly bossDamaged: boolean;
    readonly targetsPushed: number;
  } {
    let enemiesDamaged = 0;
    let enemiesDestroyed = 0;
    let polygonsDamaged = 0;
    let bossDamaged = false;

    const empHitKey = `emp-wave-${Math.round(currentTimeMs)}-${Math.random().toString(36).slice(2, 6)}`;

    const playerInsideSafeZone = this.safeZoneSystem?.isPlayerInside() ?? false;

    // 1. Dañar enemigos dentro del radio de la onda electromagnética (no atraviesa la barrera de Zona Segura hacia afuera)
    if (this.enemySystem && !playerInsideSafeZone) {
      const enemies = this.enemySystem.getActiveEnemies();
      for (let i = 0; i < enemies.length; i++) {
        const enemy = enemies[i];
        if (!enemy.isAlive() || enemy.isDestroyed()) continue;

        const ePos = enemy.getPosition();
        const dx = ePos.x - epicenter.x;
        const dy = ePos.y - epicenter.y;
        if (
          circleIntersection(
            ePos.x,
            ePos.y,
            enemy.getRadius(),
            epicenter.x,
            epicenter.y,
            radiusPx
          )
        ) {
          enemy.registerProjectileHit(empHitKey);
          const angle = Math.atan2(dy, dx);
          const dmgRes = enemy.applyDamage(
            damage,
            playerOwnerId,
            angle,
            currentTimeMs
          );
          enemiesDamaged += 1;

          if (dmgRes.destroyed) {
            enemiesDestroyed += 1;
            this.handleEnemyDestroyed(
              enemy.id,
              enemy.config.id,
              enemy.config.displayName,
              ePos,
              dmgRes.xpReward,
              epicenter,
              currentTimeMs
            );
          }
        }
      }
    }

    // 2. Dañar polígonos cercanos dentro del radio
    const polygons = this.polygonSystem.getActivePolygons();
    for (let i = 0; i < polygons.length; i++) {
      const polygon = polygons[i];
      if (!polygon.isAlive() || polygon.isDestroyed()) continue;

      const pPos = polygon.getPosition();
      const dx = pPos.x - epicenter.x;
      const dy = pPos.y - epicenter.y;
      if (
        circleIntersection(
          pPos.x,
          pPos.y,
          polygon.getRadius(),
          epicenter.x,
          epicenter.y,
          radiusPx
        )
      ) {
        polygon.registerProjectileHit(empHitKey);
        const angle = Math.atan2(dy, dx);
        const dmgRes = polygon.applyDamage(
          damage,
          playerOwnerId,
          angle,
          currentTimeMs
        );
        polygonsDamaged += 1;

        if (dmgRes.destroyed) {
          this.handlePolygonDestroyed(
            polygon.id,
            polygon.config.type,
            pPos,
            dmgRes.xpReward,
            currentTimeMs
          );
        }
      }
    }

    // 3. Dañar al Jefe activo si se encuentra dentro del radio (bloqueado desde dentro de la Zona Segura)
    const boss = this.bossSystem?.getActiveBoss();
    if (boss && boss.isAlive() && !playerInsideSafeZone) {
      const bPos = boss.getPosition();
      const dx = bPos.x - epicenter.x;
      const dy = bPos.y - epicenter.y;
      if (
        circleIntersection(
          bPos.x,
          bPos.y,
          boss.getRadius(),
          epicenter.x,
          epicenter.y,
          radiusPx
        )
      ) {
        boss.registerProjectileHit(empHitKey);
        const angle = Math.atan2(dy, dx);
        const dmgRes = boss.applyDamage(
          damage,
          playerOwnerId,
          angle,
          currentTimeMs
        );
        bossDamaged = true;

        if (dmgRes.destroyed) {
          this.handleBossDestroyed(
            boss.id,
            boss.config.id,
            boss.config.displayName,
            bPos,
            dmgRes.xpReward,
            currentTimeMs
          );
        }
      }
    }

    // 4. Empujar radialmente enemigos sobrevivientes, polígonos y jefe (respetando exclusión de Zona Segura)
    const pushedPolygons = this.polygonSystem.applyRadialShockwavePush(
      epicenter,
      radiusPx,
      pushForce
    );
    const pushedEnemies = this.enemySystem
      ? this.enemySystem.applyRadialShockwavePush(
          epicenter,
          radiusPx,
          pushForce
        )
      : 0;
    this.bossSystem?.applyRadialShockwavePushToBoss(
      epicenter,
      radiusPx,
      pushForce,
      currentTimeMs
    );

    return {
      enemiesDamaged,
      enemiesDestroyed,
      polygonsDamaged,
      bossDamaged,
      targetsPushed: pushedEnemies + pushedPolygons + (bossDamaged ? 1 : 0),
    };
  }

  /**
   * Aplica un impacto autoritativo único de un subsistema autónomo MECA
   * (torreta automática, misil teledirigido o arco eléctrico) reutilizando el
   * flujo oficial de daño, XP, drops físicos y conteo de bajas (sin duplicados).
   */
  public applyMecaSubsystemHit(params: {
    readonly hitKey: string;
    readonly targetId: string;
    readonly targetKind: 'ENEMY' | 'BOSS' | 'POLYGON';
    readonly damage: number;
    readonly hitAngleRad: number;
    readonly playerOwnerId: string;
    readonly playerPosition: Vector2D;
    readonly currentTimeMs: number;
  }): {
    readonly applied: boolean;
    readonly destroyed: boolean;
  } {
    if (
      params.damage <= 0 ||
      this.healthSystem.isDefeated() ||
      this.safeZoneSystem?.isPlayerInside()
    ) {
      return { applied: false, destroyed: false };
    }

    if (params.targetKind === 'BOSS') {
      const boss = this.bossSystem?.getActiveBoss();
      if (
        !boss ||
        boss.id !== params.targetId ||
        !boss.isAlive() ||
        boss.hasBeenHitByProjectile(params.hitKey)
      ) {
        return { applied: false, destroyed: false };
      }
      boss.registerProjectileHit(params.hitKey);
      const bPos = boss.getPosition();
      const dmgRes = boss.applyDamage(
        params.damage,
        params.playerOwnerId,
        params.hitAngleRad,
        params.currentTimeMs
      );
      if (dmgRes.destroyed) {
        this.handleBossDestroyed(
          boss.id,
          boss.config.id,
          boss.config.displayName,
          bPos,
          dmgRes.xpReward,
          params.currentTimeMs
        );
      }
      return { applied: true, destroyed: dmgRes.destroyed };
    }

    if (params.targetKind === 'ENEMY') {
      if (!this.enemySystem) return { applied: false, destroyed: false };
      const enemy = this.enemySystem
        .getActiveEnemies()
        .find((e) => e.id === params.targetId);
      if (
        !enemy ||
        !enemy.isAlive() ||
        enemy.isDestroyed() ||
        enemy.hasBeenHitByProjectile(params.hitKey)
      ) {
        return { applied: false, destroyed: false };
      }
      enemy.registerProjectileHit(params.hitKey);
      const ePos = enemy.getPosition();
      const dmgRes = enemy.applyDamage(
        params.damage,
        params.playerOwnerId,
        params.hitAngleRad,
        params.currentTimeMs
      );
      if (dmgRes.destroyed) {
        this.handleEnemyDestroyed(
          enemy.id,
          enemy.config.id,
          enemy.config.displayName,
          ePos,
          dmgRes.xpReward,
          params.playerPosition,
          params.currentTimeMs
        );
      }
      return { applied: true, destroyed: dmgRes.destroyed };
    }

    const polygon = this.polygonSystem
      .getActivePolygons()
      .find((p) => p.id === params.targetId);
    if (
      !polygon ||
      !polygon.isAlive() ||
      polygon.isDestroyed() ||
      polygon.hasBeenHitByProjectile(params.hitKey)
    ) {
      return { applied: false, destroyed: false };
    }
    polygon.registerProjectileHit(params.hitKey);
    const pPos = polygon.getPosition();
    const dmgRes = polygon.applyDamage(
      params.damage,
      params.playerOwnerId,
      params.hitAngleRad,
      params.currentTimeMs
    );
    if (dmgRes.destroyed) {
      this.handlePolygonDestroyed(
        polygon.id,
        polygon.config.type,
        pPos,
        dmgRes.xpReward,
        params.currentTimeMs
      );
    }
    return { applied: true, destroyed: dmgRes.destroyed };
  }

  private handleBossDestroyed(
    bossId: string,
    bossArchetypeId: BossArchetypeId,
    bossDisplayName: string,
    bossPosition: Vector2D,
    xpReward: number,
    currentTimeMs: number
  ): void {
    if (!this.bossSystem) return;

    this.healthSystem.clearSourceCooldown(bossId);
    const grantEvent = this.experienceSystem.awardExperienceFromTarget(
      bossId,
      xpReward,
      'BOSS'
    );

    if (grantEvent.granted) {
      if (this.onPhysicalBossDrop) {
        this.onPhysicalBossDrop(
          bossId,
          bossArchetypeId,
          bossDisplayName,
          bossPosition,
          currentTimeMs
        );
      } else {
        this.economySystem?.awardBossResources(
          bossId,
          bossArchetypeId,
          bossDisplayName,
          bossPosition,
          currentTimeMs
        );
      }
      this.economySystem?.rollBossUniqueSkillDrop(
        bossArchetypeId,
        bossDisplayName,
        bossPosition,
        currentTimeMs
      );
    }

    this.bossSystem.handleBossDefeated(
      bossId,
      grantEvent.xpAdded,
      currentTimeMs
    );
  }

  private handleEnemyDestroyed(
    enemyId: string,
    archetypeId: EnemyArchetypeId,
    enemyDisplayName: string,
    enemyPosition: Vector2D,
    xpReward: number,
    playerPos: Vector2D,
    currentTimeMs: number
  ): void {
    if (!this.enemySystem) return;

    this.healthSystem.clearSourceCooldown(enemyId);

    const grantEvent = this.experienceSystem.awardExperienceFromTarget(
      enemyId,
      xpReward,
      'ENEMY'
    );

    if (grantEvent.granted) {
      if (this.onPhysicalEnemyDrop) {
        this.onPhysicalEnemyDrop(
          enemyId,
          archetypeId,
          enemyDisplayName,
          enemyPosition,
          currentTimeMs
        );
      } else {
        this.economySystem?.awardEnemyResources(
          enemyId,
          archetypeId,
          enemyDisplayName,
          enemyPosition,
          currentTimeMs
        );
      }
      this.bossSystem?.registerPlayerEnemyKill(
        enemyId,
        archetypeId,
        playerPos,
        currentTimeMs
      );
      this.onPlayerEnemyKilled?.(archetypeId, currentTimeMs);
    }

    this.enemySystem.removeEnemyById(
      enemyId,
      currentTimeMs,
      true,
      grantEvent.xpAdded
    );
  }

  private handlePolygonDestroyed(
    polygonId: string,
    polygonType: PolygonType,
    polygonPosition: Vector2D,
    xpReward: number,
    currentTimeMs: number
  ): void {
    this.healthSystem.clearSourceCooldown(polygonId);

    const grantEvent =
      xpReward > 0
        ? this.experienceSystem.awardExperienceFromTarget(
            polygonId,
            xpReward,
            'POLYGON'
          )
        : { granted: false, xpAdded: 0 };

    if (grantEvent.granted) {
      this.economySystem?.awardPolygonResources(
        polygonId,
        polygonType,
        polygonPosition,
        currentTimeMs
      );
    }

    this.polygonSystem.removePolygonById(
      polygonId,
      currentTimeMs,
      true,
      grantEvent.xpAdded
    );
  }

  /**
   * Detecta el contacto físico entre el chasis del jugador y los polígonos,
   * resuelve la separación física y aplica daño por contacto según el tipo de polígono
   * respetando Parry Perfecto, el Escudo de Energía activo y el cooldown individual por polígono.
   */
  private resolvePlayerToPolygonCollisions(
    player: PlayerEntity,
    currentTimeMs: number
  ): void {
    const playerRadius = player.getHullRadius();
    const playerBody = player.getPhysicsBody();
    const polygons = this.polygonSystem.getActivePolygons();
    if (polygons.length === 0) return;

    const curPos = player.getPosition();
    const prevX = this.lastPlayerPos ? this.lastPlayerPos.x : curPos.x;
    const prevY = this.lastPlayerPos ? this.lastPlayerPos.y : curPos.y;

    const solidBlocks: SpaceBlockObstacle[] = [];
    const polygonById = new Map<string, PolygonEntity>();
    for (let i = 0; i < polygons.length; i++) {
      const poly = polygons[i];
      if (!poly.isAlive() || poly.isDestroyed()) continue;
      const pPos = poly.getPosition();
      solidBlocks.push({
        id: poly.id,
        x: pPos.x,
        y: pPos.y,
        radius: poly.getRadius(),
      });
      polygonById.set(poly.id, poly);
    }
    if (solidBlocks.length === 0) return;

    // Motor físico unificado de bloques espaciales (barrido anti-tunelización + separación residual incondicional)
    const resolution = resolveEntityAgainstSpaceBlocks(
      prevX,
      prevY,
      curPos.x,
      curPos.y,
      playerRadius,
      playerBody.velocity.x,
      playerBody.velocity.y,
      solidBlocks,
      SPACE_BLOCK_PHYSICS_CONSTANTS.PLAYER_TO_BLOCK_OBSTACLE_SHARE,
      SPACE_BLOCK_PHYSICS_CONSTANTS.BLOCK_CONTACT_KNOCKBACK_IMPULSE
    );

    if (!resolution.collided) return;

    if (!this.healthSystem.isDefeated()) {
      player.setPosition(resolution.x, resolution.y);
      playerBody.setVelocity(resolution.vx, resolution.vy);
    }

    for (let i = 0; i < resolution.impacts.length; i += 1) {
      const impact = resolution.impacts[i];
      const polygon = polygonById.get(impact.blockId);
      if (!polygon || !polygon.isAlive() || polygon.isDestroyed()) continue;

      if (impact.blockDeltaX !== 0 || impact.blockDeltaY !== 0) {
        const pPos = polygon.getPosition();
        polygon.getContainer().setPosition(
          pPos.x + impact.blockDeltaX,
          pPos.y + impact.blockDeltaY
        );
      }

      const polyBody = polygon.getPhysicsBody();
      if (polyBody && polyBody.enable) {
        polyBody.setVelocity(
          polyBody.velocity.x + impact.blockImpulseVx,
          polyBody.velocity.y + impact.blockImpulseVy
        );
      }

      if (this.healthSystem.isDefeated()) continue;

      if (
        this.onTryParryContactAttack &&
        this.onTryParryContactAttack({ x: resolution.x, y: resolution.y }, currentTimeMs)
      ) {
        continue;
      }

      const contactResult = this.healthSystem.tryApplyContactDamage(
        polygon.id,
        polygon.config.displayName,
        polygon.config.contactDamage,
        polygon.config.contactCooldownMs,
        currentTimeMs
      );

      this.applyPlayerDamageFeedback(
        player,
        { x: resolution.x, y: resolution.y },
        playerRadius,
        -impact.normalX,
        -impact.normalY,
        contactResult,
        currentTimeMs
      );
    }
  }

  private applyPlayerDamageFeedback(
    player: PlayerEntity,
    playerPos: Vector2D,
    playerRadius: number,
    nx: number,
    ny: number,
    damageEvent: ContactDamageEvent,
    currentTimeMs: number
  ): void {
    if (!damageEvent.applied) return;

    if (damageEvent.absorbedByShield > 0) {
      this.onShieldAbsorbImpact?.(
        {
          x: playerPos.x + nx * (playerRadius + 14),
          y: playerPos.y + ny * (playerRadius + 14),
        },
        damageEvent.absorbedByShield,
        damageEvent.shieldBroken,
        currentTimeMs
      );
      this.polygonSystem.spawnFloatingShieldText(
        playerPos.x,
        playerPos.y - playerRadius - 26,
        damageEvent.absorbedByShield,
        damageEvent.shieldBroken,
        currentTimeMs
      );
    }

    if (damageEvent.damageApplied > 0) {
      player.triggerDamageImpactVisual(currentTimeMs);
      this.polygonSystem.spawnFloatingDamageText(
        playerPos.x,
        playerPos.y - playerRadius - 12,
        damageEvent.damageApplied,
        currentTimeMs
      );
    }

    if (damageEvent.justDefeated) {
      const playerBody = player.getPhysicsBody();
      player.setDefeatedVisualState(true);
      playerBody.setVelocity(0, 0);
      playerBody.setAcceleration(0, 0);
    }
  }

  /**
   * Evita superposición entre tanques enemigos y polígonos para que la IA nunca quede atrapada.
   */
  private resolveEnemySeparationCollisions(currentTimeMs: number): void {
    if (!this.enemySystem) return;

    const enemies = this.enemySystem.getActiveEnemies();
    const enemyCount = enemies.length;

    // Separación enemigo-enemigo
    for (let i = 0; i < enemyCount; i++) {
      const a = enemies[i];
      if (!a.isAlive()) continue;
      const posA = a.getPosition();
      const radA = a.getRadius();

      for (let j = i + 1; j < enemyCount; j++) {
        const b = enemies[j];
        if (!b.isAlive()) continue;
        const posB = b.getPosition();
        const sep = computeCircleOverlap(
          posB.x,
          posB.y,
          b.getRadius() + 4,
          posA.x,
          posA.y,
          radA,
          0,
          true
        );

        if (sep.intersects) {
          const overlap = sep.overlap * 0.5;
          const nx = sep.normalX;
          const ny = sep.normalY;
          a.setPosition(posA.x - nx * overlap, posA.y - ny * overlap);
          b.setPosition(posB.x + nx * overlap, posB.y + ny * overlap);
        }
      }
    }

    // Separación física sólida enemigo-polígono mediante el motor unificado de bloques
    const polygons = this.polygonSystem.getActivePolygons();
    if (polygons.length > 0 && enemyCount > 0) {
      const solidBlocks: SpaceBlockObstacle[] = [];
      const polygonById = new Map<string, PolygonEntity>();
      for (let j = 0; j < polygons.length; j++) {
        const poly = polygons[j];
        if (!poly.isAlive() || poly.isDestroyed()) continue;
        const pPos = poly.getPosition();
        solidBlocks.push({
          id: poly.id,
          x: pPos.x,
          y: pPos.y,
          radius: poly.getRadius(),
        });
        polygonById.set(poly.id, poly);
      }

      for (let i = 0; i < enemyCount; i++) {
        const enemy = enemies[i];
        if (!enemy.isAlive()) continue;
        const ePos = enemy.getPosition();
        const eRad = enemy.getRadius();
        const eBody = enemy.getPhysicsBody();

        const res = resolveEntityAgainstSpaceBlocks(
          ePos.x,
          ePos.y,
          ePos.x,
          ePos.y,
          eRad,
          eBody ? eBody.velocity.x : 0,
          eBody ? eBody.velocity.y : 0,
          solidBlocks,
          SPACE_BLOCK_PHYSICS_CONSTANTS.ENEMY_TO_BLOCK_OBSTACLE_SHARE,
          0
        );
        if (res.collided) {
          enemy.setPosition(res.x, res.y);
          if (eBody && eBody.enable) {
            eBody.setVelocity(res.vx, res.vy);
          }
          for (let k = 0; k < res.impacts.length; k += 1) {
            const impact = res.impacts[k];
            if (impact.blockDeltaX !== 0 || impact.blockDeltaY !== 0) {
              const poly = polygonById.get(impact.blockId);
              if (poly && poly.isAlive()) {
                const pPos = poly.getPosition();
                poly.getContainer().setPosition(
                  pPos.x + impact.blockDeltaX,
                  pPos.y + impact.blockDeltaY
                );
              }
            }
          }
        }

        // Reafirmar límite externo de la Zona Segura tras cualquier separación física
        if (this.safeZoneSystem) {
          const clamp = this.safeZoneSystem.enforceEnemyOutsideBoundary(
            enemy.id,
            enemy.getPosition(),
            eRad,
            currentTimeMs
          );
          if (clamp.clamped) {
            enemy.setPosition(clamp.position.x, clamp.position.y);
          }
        }
      }
    }
  }

  /**
   * Evita que dos polígonos queden superpuestos cuando derivan por la arena.
   */
  private resolvePolygonToPolygonCollisions(): void {
    const polygons = this.polygonSystem.getActivePolygons();
    const count = polygons.length;

    for (let i = 0; i < count; i++) {
      const a = polygons[i];
      if (!a.isAlive()) continue;
      const posA = a.getPosition();
      const radA = a.getRadius();

      for (let j = i + 1; j < count; j++) {
        const b = polygons[j];
        if (!b.isAlive()) continue;
        const posB = b.getPosition();
        const sep = computeCircleOverlap(
          posB.x,
          posB.y,
          b.getRadius(),
          posA.x,
          posA.y,
          radA,
          0,
          true
        );

        if (sep.intersects) {
          const overlap = sep.overlap * 0.5;
          const nx = sep.normalX;
          const ny = sep.normalY;

          a.getContainer().setPosition(
            posA.x - nx * overlap,
            posA.y - ny * overlap
          );
          b.getContainer().setPosition(
            posB.x + nx * overlap,
            posB.y + ny * overlap
          );
        }
      }
    }
  }

  private markProjectileConsumed(projectileId: string): void {
    this.consumedProjectileIds.add(projectileId);
    if (this.consumedProjectileIds.size > 3000) {
      const oldest = this.consumedProjectileIds.values().next().value;
      if (oldest) {
        this.consumedProjectileIds.delete(oldest);
      }
    }
  }

  public destroy(): void {
    this.consumedProjectileIds.clear();
  }
}
