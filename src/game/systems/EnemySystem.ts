import Phaser from 'phaser';
import { ArenaConfigSpec } from '../config/ArenaConfig';
import {
  ACTIVE_ENEMY_ARCHETYPE_IDS,
  ENEMY_ARCHETYPES,
  ENEMY_SPAWNER_CONFIG,
} from '../config/EnemyConfig';
import { EnemyTankEntity } from '../entities/EnemyTankEntity';
import { PlayerEntity } from '../entities/PlayerEntity';
import {
  EnemyArchetypeConfigSpec,
  EnemyArchetypeId,
  EnemyRadarPoint,
  EnemySpawnerConfigSpec,
  Vector2D,
} from '../types/GameTypes';
import { HEAVY_SPACE_ENEMY_ARCHETYPES } from '../../../shared/config/ShipCombatConfig';
import { triggerMobileImpactFeedback } from './MobileFeedback';
import { ProjectileSystem } from './ProjectileSystem';
import { SafeZoneSystem } from './SafeZoneSystem';

interface EnemyAIControllerState {
  patrolTarget: Vector2D;
  patrolAssignedAtMs: number;
  patrolTimeoutMs: number;
  strafeDirection: 1 | -1;
  nextStrafeSwitchMs: number;
  lastStuckCheckMs: number;
  lastStuckCheckPosition: Vector2D;
  spawnZoneIndex: number;
  // Control de ráfagas (Interceptor Veloz)
  burstShotsRemaining: number;
  nextBurstShotAtMs: number;
  // Control de preparación de disparo (Francotirador)
  telegraphStartedAtMs: number | null;
}

interface EnemyDestructionBurst {
  x: number;
  y: number;
  baseRadius: number;
  primaryColor: number;
  strokeColor: number;
  coreColor: number;
  createdAtMs: number;
  durationMs: number;
}

interface FloatingEnemyLabel {
  textObj: Phaser.GameObjects.Text;
  startY: number;
  createdAtMs: number;
  durationMs: number;
}

/**
 * Sistema modular de tanques enemigos controlados por IA.
 * - Soporta las 5 clases activas (Centinela Carmesí, Asaltante Solar, Interceptor Veloz,
 *   Coloso Blindado y Francotirador) con probabilidades ponderadas y comportamientos diferenciados.
 * - Respeta de forma estricta la Zona Segura permanente: jamás genera enemigos dentro de ella,
 *   desvía sus rutas fuera del perímetro y bloquea cualquier entrada física.
 */
export class EnemySystem {
  private readonly scene: Phaser.Scene;
  private readonly arenaConfig: ArenaConfigSpec;
  private readonly projectileSystem: ProjectileSystem;
  private readonly safeZoneSystem: SafeZoneSystem;
  private readonly spawnerConfig: EnemySpawnerConfigSpec;
  private readonly activeEnemies: Map<string, EnemyTankEntity> = new Map();
  private readonly aiStates: Map<string, EnemyAIControllerState> = new Map();
  private readonly physicsGroup: Phaser.Physics.Arcade.Group;
  private readonly destructionGraphics: Phaser.GameObjects.Graphics;

  private destructionBursts: EnemyDestructionBurst[] = [];
  private floatingLabels: FloatingEnemyLabel[] = [];
  private enemySequence: number = 0;
  private lastSpawnCheckTimeMs: number = 0;
  private bossEncounterActive: boolean = false;
  private nextPreferredZoneIndex: number = 0;
  private readonly onEnemyShotAudio?: () => void;

  constructor(
    scene: Phaser.Scene,
    arenaConfig: ArenaConfigSpec,
    projectileSystem: ProjectileSystem,
    safeZoneSystem: SafeZoneSystem,
    spawnerConfig: EnemySpawnerConfigSpec = ENEMY_SPAWNER_CONFIG,
    onEnemyShotAudio?: () => void
  ) {
    this.scene = scene;
    this.arenaConfig = arenaConfig;
    this.projectileSystem = projectileSystem;
    this.safeZoneSystem = safeZoneSystem;
    this.spawnerConfig = spawnerConfig;
    this.onEnemyShotAudio = onEnemyShotAudio;

    this.physicsGroup = this.scene.physics.add.group({
      runChildUpdate: false,
    });

    this.destructionGraphics = this.scene.add.graphics();
    this.destructionGraphics.setDepth(24);
  }

  /**
   * Genera la población inicial distribuida por zonas exteriores a la Zona Segura.
   * Garantiza al menos un ejemplar de cada una de las 5 clases activas y completa el resto por probabilidad ponderada.
   */
  public populateInitialEnemies(
    playerPosition: Vector2D,
    currentTimeMs: number
  ): void {
    const totalZones =
      this.spawnerConfig.zoneGridDivisions *
      this.spawnerConfig.zoneGridDivisions;

    // 1. Asegurar representación inicial de las 5 clases activas en sectores distintos
    for (let i = 0; i < ACTIVE_ENEMY_ARCHETYPE_IDS.length; i++) {
      if (this.activeEnemies.size >= this.spawnerConfig.initialCount) break;
      const archetypeId = ACTIVE_ENEMY_ARCHETYPE_IDS[i];
      this.spawnSpecificEnemy(
        archetypeId,
        playerPosition,
        currentTimeMs,
        (i * 2) % totalZones
      );
    }

    // 2. Completar el cupo inicial respetando las probabilidades de aparición configuradas
    let safety = 0;
    while (
      this.activeEnemies.size < this.spawnerConfig.initialCount &&
      safety < 24
    ) {
      safety += 1;
      this.spawnRandomEnemy(
        playerPosition,
        currentTimeMs,
        (this.activeEnemies.size + safety) % totalZones
      );
    }
  }

  public update(
    player: PlayerEntity,
    playerIsDefeated: boolean,
    currentTimeMs: number,
    deltaMs: number
  ): void {
    const playerPos = player.getPosition();
    const playerVel = player.getVelocity();
    const playerInsideSafeZone = this.safeZoneSystem.isPlayerInside();
    const safeDeltaMs = Math.max(0, Math.min(deltaMs, 100));

    const entries = Array.from(this.activeEnemies.entries());
    for (let i = 0; i < entries.length; i++) {
      const [id, enemy] = entries[i];
      if (!enemy.isAlive() || enemy.isDestroyed()) {
        this.removeEnemyById(id, currentTimeMs, false, 0);
        continue;
      }

      const ai = this.aiStates.get(id);
      if (ai) {
        this.updateEnemyAI(
          enemy,
          ai,
          playerPos,
          playerVel,
          playerIsDefeated,
          playerInsideSafeZone,
          currentTimeMs
        );
      }

      // Barrera física estricta: ningún enemigo puede penetrar el perímetro de la Zona Segura
      this.enforceSafeZoneExclusionForEnemy(enemy, ai, currentTimeMs);

      enemy.updateVisuals(currentTimeMs, safeDeltaMs);
    }

    // Reposición controlada respetando el límite máximo configurable (moderado durante encuentros de Jefe)
    const effectiveMaxEnemies = this.bossEncounterActive
      ? Math.max(6, Math.floor(this.spawnerConfig.maxActiveEnemies * 0.6))
      : this.spawnerConfig.maxActiveEnemies;

    if (
      !this.waveModeEnabled &&
      currentTimeMs - this.lastSpawnCheckTimeMs >=
        this.spawnerConfig.respawnIntervalMs
    ) {
      this.lastSpawnCheckTimeMs = currentTimeMs;
      if (this.activeEnemies.size < effectiveMaxEnemies) {
        this.spawnRandomEnemy(playerPos, currentTimeMs);
      }
    }

    this.renderDestructionBursts(currentTimeMs);
    this.updateFloatingLabels(currentTimeMs);
  }

  private waveModeEnabled: boolean = false;

  public setWaveModeEnabled(enabled: boolean): void {
    this.waveModeEnabled = enabled;
  }

  /**
   * Genera un enemigo para una oleada de Supervivencia aplicando únicamente
   * multiplicadores controlados de vida máxima y daño (sin alterar velocidad).
   */
  public spawnWaveEnemy(
    archetypeId: EnemyArchetypeId,
    playerPosition: Vector2D,
    currentTimeMs: number,
    hpMultiplier: number = 1,
    damageMultiplier: number = 1
  ): EnemyTankEntity | null {
    const baseSpec = ENEMY_ARCHETYPES[archetypeId];
    if (!baseSpec) return null;

    const safeHpMult = Math.max(1, hpMultiplier);
    const safeDmgMult = Math.max(1, damageMultiplier);
    const scaledSpec: EnemyArchetypeConfigSpec = {
      ...baseSpec,
      maxHealth: Math.max(1, Math.round(baseSpec.maxHealth * safeHpMult)),
      contactDamage: Math.max(1, Math.round(baseSpec.contactDamage * safeDmgMult)),
      weapon: {
        ...baseSpec.weapon,
        projectileSpec: {
          ...baseSpec.weapon.projectileSpec,
          damage: Math.max(
            1,
            Math.round(baseSpec.weapon.projectileSpec.damage * safeDmgMult)
          ),
        },
      },
    };

    const zoneIndex = this.pickLeastPopulatedZoneIndex();
    const spawnPos = this.findSafeZoneSpawnPosition(
      playerPosition,
      scaledSpec.radius,
      zoneIndex
    );
    return this.createEnemyInstance(scaledSpec, spawnPos, currentTimeMs, zoneIndex);
  }

  public getActiveEnemyCount(): number {
    return this.activeEnemies.size;
  }

  public setBossEncounterActive(active: boolean): void {
    this.bossEncounterActive = active;
  }

  public removeEnemyById(
    enemyId: string,
    currentTimeMs: number,
    spawnDestructionEffect: boolean,
    xpAwarded: number
  ): void {
    const enemy = this.activeEnemies.get(enemyId);
    if (!enemy) return;

    this.activeEnemies.delete(enemyId);
    this.aiStates.delete(enemyId);

    if (spawnDestructionEffect) {
      const pos = enemy.getPosition();
      this.destructionBursts.push({
        x: pos.x,
        y: pos.y,
        baseRadius: enemy.config.radius,
        primaryColor: enemy.config.primaryColor,
        strokeColor: enemy.config.strokeColor,
        coreColor: enemy.config.coreColor,
        createdAtMs: currentTimeMs,
        durationMs: 380,
      });

      const isHeavyShip = HEAVY_SPACE_ENEMY_ARCHETYPES.has(enemy.config.id);
      triggerMobileImpactFeedback(this.scene, {
        shakeDurationMs: isHeavyShip ? 175 : 125,
        shakeIntensity: isHeavyShip ? 0.0092 : 0.0065,
        vibratePattern: isHeavyShip ? [30, 18, 26] : 24,
      });

      if (xpAwarded > 0) {
        this.spawnFloatingXpText(
          pos.x,
          pos.y - 12,
          xpAwarded,
          enemy.config.displayName,
          currentTimeMs
        );
      }
    }

    const container = enemy.getContainer();
    if (this.physicsGroup?.children && this.physicsGroup.contains(container)) {
      this.physicsGroup.remove(container, true, false);
    }

    enemy.destroy();
  }

  /**
   * Empuja radialmente a los enemigos cercanos cuando el jugador ejecuta un Parry Perfecto,
   * garantizando que ninguno sea empujado hacia el interior de la Zona Segura.
   */
  public applyRadialShockwavePush(
    epicenter: Vector2D,
    radiusPx: number,
    pushForce: number
  ): number {
    let pushedCount = 0;

    for (const enemy of this.activeEnemies.values()) {
      if (!enemy.isAlive() || enemy.isDestroyed()) continue;

      const enemyPos = enemy.getPosition();
      const dx = enemyPos.x - epicenter.x;
      const dy = enemyPos.y - epicenter.y;
      const dist = Math.hypot(dx, dy);
      const effectiveRadius = radiusPx + enemy.getRadius();

      if (dist <= effectiveRadius) {
        const nx =
          dist > 0.001 ? dx / dist : Math.cos(Math.random() * Math.PI * 2);
        const ny =
          dist > 0.001 ? dy / dist : Math.sin(Math.random() * Math.PI * 2);
        const proximityFactor = Phaser.Math.Clamp(
          1 - dist / Math.max(1, effectiveRadius),
          0.4,
          1
        );
        const massFactor =
          enemy.config.hullShape === 'COLOSSUS_OCTAGON' ? 0.55 : 0.9;
        const impulse = pushForce * massFactor * proximityFactor;

        const body = enemy.getPhysicsBody();
        if (body && body.enable) {
          body.setVelocity(
            body.velocity.x + nx * impulse,
            body.velocity.y + ny * impulse
          );
        }

        if (dist < 100) {
          const nudge = Math.min(30, 100 - dist);
          const candidateX = Phaser.Math.Clamp(
            enemyPos.x + nx * nudge,
            enemy.getRadius(),
            this.arenaConfig.worldWidth - enemy.getRadius()
          );
          const candidateY = Phaser.Math.Clamp(
            enemyPos.y + ny * nudge,
            enemy.getRadius(),
            this.arenaConfig.worldHeight - enemy.getRadius()
          );
          if (
            !this.safeZoneSystem.isCircleInsideOrTouching(
              { x: candidateX, y: candidateY },
              enemy.getRadius(),
              4
            )
          ) {
            enemy.setPosition(candidateX, candidateY);
          }
        }

        pushedCount += 1;
      }
    }

    return pushedCount;
  }

  /**
   * Impulso Cinético (tanque base): desplaza de forma controlada a enemigos ligeros en contacto,
   * respetando límites de arena y Zona Segura, sin lanzar lejos a enemigos pesados (`COLOSO_BLINDADO`).
   */
  public applyKineticImpulseCollisionSweep(
    playerPos: Vector2D,
    playerRadius: number,
    dirX: number,
    dirY: number,
    knockbackForcePxPerSec: number,
    collisionDamage: number,
    alreadyHitIds: Set<string>,
    currentTimeMs: number
  ): number {
    let impactedCount = 0;

    for (const enemy of this.activeEnemies.values()) {
      if (!enemy.isAlive() || enemy.isDestroyed()) continue;
      if (alreadyHitIds.has(enemy.id)) continue;

      const enemyPos = enemy.getPosition();
      const dist = Math.hypot(enemyPos.x - playerPos.x, enemyPos.y - playerPos.y);
      if (dist > playerRadius + enemy.getRadius() + 18) continue;

      alreadyHitIds.add(enemy.id);
      impactedCount += 1;

      const isHeavyEnemy =
        enemy.config.id === 'COLOSO_BLINDADO' ||
        enemy.config.hullShape === 'COLOSSUS_OCTAGON';

      if (!isHeavyEnemy) {
        const body = enemy.getPhysicsBody();
        if (body && body.enable) {
          body.setVelocity(
            dirX * Math.min(340, knockbackForcePxPerSec * 0.72),
            dirY * Math.min(340, knockbackForcePxPerSec * 0.72)
          );
        }

        const nudge = 48;
        const candidateX = Phaser.Math.Clamp(
          enemyPos.x + dirX * nudge,
          enemy.getRadius() + 8,
          this.arenaConfig.worldWidth - enemy.getRadius() - 8
        );
        const candidateY = Phaser.Math.Clamp(
          enemyPos.y + dirY * nudge,
          enemy.getRadius() + 8,
          this.arenaConfig.worldHeight - enemy.getRadius() - 8
        );
        if (
          !this.safeZoneSystem.isCircleInsideOrTouching(
            { x: candidateX, y: candidateY },
            enemy.getRadius(),
            4
          )
        ) {
          enemy.setPosition(candidateX, candidateY);
        }
      }

      if (collisionDamage > 0) {
        const dmg = isHeavyEnemy
          ? Math.max(4, Math.round(collisionDamage * 0.5))
          : collisionDamage;
        const hitAngle = Math.atan2(dirY, dirX);
        const dmgRes = enemy.applyDamage(dmg, 'player-local', hitAngle, currentTimeMs);
        if (dmgRes.destroyed) {
          this.removeEnemyById(enemy.id, currentTimeMs, true, dmgRes.xpReward);
        }
      }
    }

    return impactedCount;
  }

  /**
   * Utilidad controlada para el panel de pruebas: invoca una variante concreta cerca del jugador,
   * respetando siempre la exclusión estricta de la Zona Segura (si el jugador está dentro, aparece justo afuera).
   */
  public spawnEnemyNearPlayerForTesting(
    archetypeId: EnemyArchetypeId,
    playerPosition: Vector2D,
    currentTimeMs: number,
    distancePx: number = 420
  ): EnemyTankEntity {
    const archetype = ENEMY_ARCHETYPES[archetypeId];
    const safeCfg = this.safeZoneSystem.getConfig();
    const pad = archetype.radius + 90;

    let spawnPos: Vector2D | null = null;
    for (let attempt = 0; attempt < 16; attempt++) {
      const angle = (attempt * Math.PI * 2) / 16 + Math.random() * 0.35;
      const candidate: Vector2D = {
        x: Phaser.Math.Clamp(
          playerPosition.x + Math.cos(angle) * distancePx,
          pad,
          this.arenaConfig.worldWidth - pad
        ),
        y: Phaser.Math.Clamp(
          playerPosition.y + Math.sin(angle) * distancePx,
          pad,
          this.arenaConfig.worldHeight - pad
        ),
      };

      if (
        !this.safeZoneSystem.isCircleInsideOrTouching(
          candidate,
          archetype.radius,
          55
        ) &&
        !this.isOverlappingExistingEnemy(candidate, archetype.radius + 45)
      ) {
        spawnPos = candidate;
        break;
      }
    }

    // Si el jugador estaba en el centro de la Zona Segura, colocar al enemigo justo fuera del perímetro
    if (!spawnPos) {
      const angle = Math.random() * Math.PI * 2;
      const outsideDist = safeCfg.radiusPx + archetype.radius + 110;
      spawnPos = {
        x: Phaser.Math.Clamp(
          safeCfg.centerX + Math.cos(angle) * outsideDist,
          pad,
          this.arenaConfig.worldWidth - pad
        ),
        y: Phaser.Math.Clamp(
          safeCfg.centerY + Math.sin(angle) * outsideDist,
          pad,
          this.arenaConfig.worldHeight - pad
        ),
      };
    }

    return this.createEnemyInstance(archetype, spawnPos, currentTimeMs, 0);
  }

  public getNearestAliveEnemy(
    referencePosition: Vector2D
  ): EnemyTankEntity | null {
    let nearest: EnemyTankEntity | null = null;
    let bestDistSq = Infinity;

    for (const enemy of this.activeEnemies.values()) {
      if (!enemy.isAlive() || enemy.isDestroyed()) continue;
      const pos = enemy.getPosition();
      const dx = pos.x - referencePosition.x;
      const dy = pos.y - referencePosition.y;
      const dSq = dx * dx + dy * dy;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        nearest = enemy;
      }
    }

    return nearest;
  }

  public getActiveEnemies(): EnemyTankEntity[] {
    return Array.from(this.activeEnemies.values());
  }

  public getActiveCount(): number {
    return this.activeEnemies.size;
  }

  public getAlertedCount(): number {
    let count = 0;
    for (const enemy of this.activeEnemies.values()) {
      if (enemy.isAlive() && enemy.getAIState() !== 'PATROL') {
        count += 1;
      }
    }
    return count;
  }

  public getCountsByArchetype(): Record<EnemyArchetypeId, number> {
    const counts: Record<EnemyArchetypeId, number> = {
      SENTINEL_SCOUT: 0,
      VANGUARD_STRIKER: 0,
      INTERCEPTOR_VELOZ: 0,
      COLOSO_BLINDADO: 0,
      FRANCOTIRADOR: 0,
      APEX_BOSS: 0,
    };

    for (const enemy of this.activeEnemies.values()) {
      if (enemy.isAlive() && !enemy.isDestroyed()) {
        counts[enemy.config.id] += 1;
      }
    }

    return counts;
  }

  public getEnemyRadarPoints(): EnemyRadarPoint[] {
    const points: EnemyRadarPoint[] = [];
    for (const enemy of this.activeEnemies.values()) {
      if (!enemy.isAlive() || enemy.isDestroyed()) continue;
      const pos = enemy.getPosition();
      points.push({
        id: enemy.id,
        x: Math.round(pos.x),
        y: Math.round(pos.y),
        archetypeId: enemy.config.id,
        aiState: enemy.getAIState(),
      });
    }
    return points;
  }

  public getPhysicsGroup(): Phaser.Physics.Arcade.Group {
    return this.physicsGroup;
  }

  private updateEnemyAI(
    enemy: EnemyTankEntity,
    ai: EnemyAIControllerState,
    playerPos: Vector2D,
    playerVel: Vector2D,
    playerIsDefeated: boolean,
    playerInsideSafeZone: boolean,
    currentTimeMs: number
  ): void {
    const body = enemy.getPhysicsBody();
    if (!body || !body.enable) return;

    const enemyPos = enemy.getPosition();
    const dxToPlayer = playerPos.x - enemyPos.x;
    const dyToPlayer = playerPos.y - enemyPos.y;
    const distToPlayer = Math.hypot(dxToPlayer, dyToPlayer);
    const { config } = enemy;
    const { weapon } = config;
    const safeCfg = this.safeZoneSystem.getConfig();

    // 1. Transiciones de estado de IA (los enemigos detectan al jugador incluso si está en Zona Segura,
    //    pero no pueden entrar ni atravesar el límite para atacarlo).
    const previousState = enemy.getAIState();
    if (playerIsDefeated) {
      if (previousState !== 'PATROL') {
        enemy.setAIState('PATROL');
        this.cancelTelegraphAndBurst(enemy, ai);
        this.assignFreshPatrolWaypoint(ai, enemyPos, currentTimeMs);
      }
    } else if (previousState === 'PATROL') {
      if (distToPlayer <= config.detectionRadiusPx) {
        enemy.setAIState(
          distToPlayer <= weapon.fireRangePx ? 'COMBAT' : 'CHASE'
        );
      }
    } else {
      if (distToPlayer > config.loseAggroRadiusPx) {
        enemy.setAIState('PATROL');
        this.cancelTelegraphAndBurst(enemy, ai);
        this.assignFreshPatrolWaypoint(ai, enemyPos, currentTimeMs);
      } else if (distToPlayer <= weapon.fireRangePx) {
        enemy.setAIState('COMBAT');
      } else {
        enemy.setAIState('CHASE');
        this.cancelTelegraphAndBurst(enemy, ai);
      }
    }

    const currentState = enemy.getAIState();

    // Si el jugador está protegido en la Zona Segura, cancelar carga de disparo y ráfagas pendientes
    if (playerInsideSafeZone) {
      this.cancelTelegraphAndBurst(enemy, ai);
    }

    // 2. Prevención anti-atasco periódica
    if (currentTimeMs - ai.lastStuckCheckMs >= 1150) {
      const movedDist = Phaser.Math.Distance.Between(
        ai.lastStuckCheckPosition.x,
        ai.lastStuckCheckPosition.y,
        enemyPos.x,
        enemyPos.y
      );
      ai.lastStuckCheckMs = currentTimeMs;
      ai.lastStuckCheckPosition = { x: enemyPos.x, y: enemyPos.y };

      if (movedDist < 24) {
        ai.strafeDirection = ai.strafeDirection === 1 ? -1 : 1;
        if (currentState === 'PATROL') {
          this.assignFreshPatrolWaypoint(ai, enemyPos, currentTimeMs);
        }
      }
    }

    let desiredVelX = 0;
    let desiredVelY = 0;
    let desiredAimAngle = enemy.getAimAngle();

    if (currentState === 'PATROL') {
      const dxTarget = ai.patrolTarget.x - enemyPos.x;
      const dyTarget = ai.patrolTarget.y - enemyPos.y;
      const distToTarget = Math.hypot(dxTarget, dyTarget);

      if (
        distToTarget < 64 ||
        currentTimeMs - ai.patrolAssignedAtMs >= ai.patrolTimeoutMs ||
        this.safeZoneSystem.isPointInside(
          ai.patrolTarget,
          enemy.getRadius() + safeCfg.enemyRepelMarginPx
        )
      ) {
        this.assignFreshPatrolWaypoint(ai, enemyPos, currentTimeMs);
      }

      const angleToWaypoint = Math.atan2(
        ai.patrolTarget.y - enemyPos.y,
        ai.patrolTarget.x - enemyPos.x
      );
      desiredVelX = Math.cos(angleToWaypoint) * config.patrolSpeed;
      desiredVelY = Math.sin(angleToWaypoint) * config.patrolSpeed;
      desiredAimAngle = angleToWaypoint;
    } else {
      // Apuntar suavemente hacia el jugador con predicción balística proporcional al arma
      const leadWeight =
        config.behaviorProfile === 'SNIPER_KITE'
          ? 0.45
          : config.behaviorProfile === 'AGGRESSIVE_FLANKER'
            ? 0.32
            : 0.35;
      const leadSeconds = Phaser.Math.Clamp(
        (distToPlayer / Math.max(200, weapon.projectileSpec.speed)) * leadWeight,
        0,
        0.42
      );
      const predictedX = playerPos.x + playerVel.x * leadSeconds;
      const predictedY = playerPos.y + playerVel.y * leadSeconds;
      desiredAimAngle = Math.atan2(
        predictedY - enemyPos.y,
        predictedX - enemyPos.x
      );

      const nx = distToPlayer > 0.001 ? dxToPlayer / distToPlayer : 1;
      const ny = distToPlayer > 0.001 ? dyToPlayer / distToPlayer : 0;

      if (playerInsideSafeZone) {
        // El enemigo detecta al jugador protegido, pero no entra en la Zona Segura:
        // se aleja o merodea por fuera del perímetro listo para volver a perseguir cuando salga.
        const dxCenter = enemyPos.x - safeCfg.centerX;
        const dyCenter = enemyPos.y - safeCfg.centerY;
        const distCenter = Math.hypot(dxCenter, dyCenter) || 1;
        const outX = dxCenter / distCenter;
        const outY = dyCenter / distCenter;
        const orbitX = -outY * ai.strafeDirection;
        const orbitY = outX * ai.strafeDirection;

        const safeOrbitRadius =
          safeCfg.radiusPx + enemy.getRadius() + safeCfg.enemyRepelMarginPx + 70;
        const radialPush = distCenter < safeOrbitRadius ? 0.85 : -0.15;
        desiredVelX = (outX * radialPush + orbitX * 0.72) * config.patrolSpeed;
        desiredVelY = (outY * radialPush + orbitY * 0.72) * config.patrolSpeed;
      } else if (currentState === 'CHASE') {
        if (config.behaviorProfile === 'AGGRESSIVE_FLANKER') {
          // Interceptor Veloz zigzaguea agresivamente al perseguir para esquivar disparos
          const weave = Math.sin(currentTimeMs * 0.0055) * 0.42;
          const strafeX = -ny * weave;
          const strafeY = nx * weave;
          const combinedX = nx + strafeX;
          const combinedY = ny + strafeY;
          const len = Math.hypot(combinedX, combinedY) || 1;
          desiredVelX = (combinedX / len) * config.moveSpeed;
          desiredVelY = (combinedY / len) * config.moveSpeed;
        } else {
          desiredVelX = nx * config.moveSpeed;
          desiredVelY = ny * config.moveSpeed;
        }
      } else {
        // Estado COMBAT diferenciado por perfil de comportamiento
        const strafeX = -ny * ai.strafeDirection;
        const strafeY = nx * ai.strafeDirection;

        if (config.behaviorProfile === 'AGGRESSIVE_FLANKER') {
          // Interceptor Veloz: rodea al jugador y cambia de dirección con frecuencia
          if (currentTimeMs >= ai.nextStrafeSwitchMs) {
            ai.strafeDirection = ai.strafeDirection === 1 ? -1 : 1;
            ai.nextStrafeSwitchMs =
              currentTimeMs + Phaser.Math.Between(900, 1650);
          }

          let radialFactor = 0.25;
          if (distToPlayer > weapon.idealCombatDistancePx + 35) {
            radialFactor = 0.9;
          } else if (distToPlayer < weapon.minCombatDistancePx) {
            radialFactor = -0.65;
          }
          const combinedX = nx * radialFactor + strafeX * 0.95;
          const combinedY = ny * radialFactor + strafeY * 0.95;
          const len = Math.hypot(combinedX, combinedY) || 1;
          desiredVelX = (combinedX / len) * config.moveSpeed;
          desiredVelY = (combinedY / len) * config.moveSpeed;
        } else if (config.behaviorProfile === 'HEAVY_ADVANCE') {
          // Coloso Blindado: avance constante y firme hacia el jugador con mínima deriva
          if (currentTimeMs >= ai.nextStrafeSwitchMs) {
            ai.strafeDirection = ai.strafeDirection === 1 ? -1 : 1;
            ai.nextStrafeSwitchMs =
              currentTimeMs + Phaser.Math.Between(2800, 4400);
          }

          const radialFactor =
            distToPlayer > weapon.minCombatDistancePx ? 0.92 : 0.15;
          const combinedX = nx * radialFactor + strafeX * 0.28;
          const combinedY = ny * radialFactor + strafeY * 0.28;
          const len = Math.hypot(combinedX, combinedY) || 1;
          desiredVelX = (combinedX / len) * config.moveSpeed;
          desiredVelY = (combinedY / len) * config.moveSpeed;
        } else if (config.behaviorProfile === 'SNIPER_KITE') {
          // Francotirador: mantiene gran distancia, retrocede rápido si el jugador se acerca
          // y estabiliza ligeramente el chasis mientras carga el disparo de precisión
          if (currentTimeMs >= ai.nextStrafeSwitchMs) {
            ai.strafeDirection = ai.strafeDirection === 1 ? -1 : 1;
            ai.nextStrafeSwitchMs =
              currentTimeMs + Phaser.Math.Between(2200, 3600);
          }

          let radialFactor = 0;
          let strafeWeight = 0.62;
          if (distToPlayer < weapon.minCombatDistancePx) {
            radialFactor = -1.15;
            strafeWeight = 0.35;
          } else if (distToPlayer < weapon.idealCombatDistancePx - 50) {
            radialFactor = -0.55;
          } else if (distToPlayer > weapon.idealCombatDistancePx + 65) {
            radialFactor = 0.65;
          }

          const speedScale = ai.telegraphStartedAtMs !== null ? 0.42 : 1;
          const combinedX = nx * radialFactor + strafeX * strafeWeight;
          const combinedY = ny * radialFactor + strafeY * strafeWeight;
          const len = Math.hypot(combinedX, combinedY) || 1;
          desiredVelX = (combinedX / len) * config.moveSpeed * speedScale;
          desiredVelY = (combinedY / len) * config.moveSpeed * speedScale;
        } else {
          // STANDARD (Centinela Carmesí y Asaltante Solar)
          if (currentTimeMs >= ai.nextStrafeSwitchMs) {
            ai.strafeDirection = ai.strafeDirection === 1 ? -1 : 1;
            ai.nextStrafeSwitchMs =
              currentTimeMs + Phaser.Math.Between(1800, 3200);
          }

          let radialFactor = 0.08;
          if (distToPlayer > weapon.idealCombatDistancePx + 45) {
            radialFactor = 0.85;
          } else if (distToPlayer < weapon.minCombatDistancePx) {
            radialFactor = -0.78;
          }

          const combinedX = nx * radialFactor + strafeX * 0.72;
          const combinedY = ny * radialFactor + strafeY * 0.72;
          const len = Math.hypot(combinedX, combinedY) || 1;
          desiredVelX = (combinedX / len) * config.moveSpeed;
          desiredVelY = (combinedY / len) * config.moveSpeed;
        }
      }
    }

    // 3. Evasión proactiva del perímetro de la Zona Segura (desvía la trayectoria antes de tocarla)
    const dxSafe = enemyPos.x - safeCfg.centerX;
    const dySafe = enemyPos.y - safeCfg.centerY;
    const distSafe = Math.hypot(dxSafe, dySafe);
    const repelOuterRadius =
      safeCfg.radiusPx + enemy.getRadius() + safeCfg.enemyRepelMarginPx;

    if (distSafe < repelOuterRadius) {
      const outX = distSafe > 0.001 ? dxSafe / distSafe : 1;
      const outY = distSafe > 0.001 ? dySafe / distSafe : 0;
      const tanX = -outY * ai.strafeDirection;
      const tanY = outX * ai.strafeDirection;
      const urgency = Phaser.Math.Clamp(
        1 - (distSafe - safeCfg.radiusPx) / Math.max(1, safeCfg.enemyRepelMarginPx + enemy.getRadius()),
        0.35,
        1.25
      );
      desiredVelX += (outX * 1.15 + tanX * 0.55) * config.moveSpeed * urgency;
      desiredVelY += (outY * 1.15 + tanY * 0.55) * config.moveSpeed * urgency;

      if (currentState === 'PATROL') {
        this.assignFreshPatrolWaypoint(ai, enemyPos, currentTimeMs);
      }
    }

    // 4. Evasión suave de bordes del mapa
    const borderMargin = 140;
    if (enemyPos.x < borderMargin) {
      desiredVelX +=
        ((borderMargin - enemyPos.x) / borderMargin) * config.moveSpeed;
    } else if (enemyPos.x > this.arenaConfig.worldWidth - borderMargin) {
      desiredVelX -=
        ((enemyPos.x - (this.arenaConfig.worldWidth - borderMargin)) /
          borderMargin) *
        config.moveSpeed;
    }

    if (enemyPos.y < borderMargin) {
      desiredVelY +=
        ((borderMargin - enemyPos.y) / borderMargin) * config.moveSpeed;
    } else if (enemyPos.y > this.arenaConfig.worldHeight - borderMargin) {
      desiredVelY -=
        ((enemyPos.y - (this.arenaConfig.worldHeight - borderMargin)) /
          borderMargin) *
        config.moveSpeed;
    }

    // Normalizar velocidad objetivo al tope de movimiento del enemigo
    const desiredSpeed = Math.hypot(desiredVelX, desiredVelY);
    const maxAllowedSpeed =
      currentState === 'PATROL' ? config.patrolSpeed : config.moveSpeed;
    if (desiredSpeed > maxAllowedSpeed && desiredSpeed > 0.01) {
      desiredVelX = (desiredVelX / desiredSpeed) * maxAllowedSpeed;
      desiredVelY = (desiredVelY / desiredSpeed) * maxAllowedSpeed;
    }

    const steerLerp =
      config.behaviorProfile === 'AGGRESSIVE_FLANKER' ? 0.14 : 0.1;
    body.setVelocity(
      Phaser.Math.Linear(body.velocity.x, desiredVelX, steerLerp),
      Phaser.Math.Linear(body.velocity.y, desiredVelY, steerLerp)
    );

    // 5. Rotación suave de torreta y orientación del chasis
    const nextAimAngle = Phaser.Math.Angle.RotateTo(
      enemy.getAimAngle(),
      desiredAimAngle,
      config.turnLerp
    );
    enemy.setAimAngle(nextAimAngle);

    const currentSpeed = Math.hypot(body.velocity.x, body.velocity.y);
    if (currentSpeed > 15) {
      const moveHeading = Math.atan2(body.velocity.y, body.velocity.x);
      const nextHullRot = Phaser.Math.Angle.RotateTo(
        enemy.getHullRotation(),
        moveHeading,
        0.08
      );
      enemy.setHullRotation(nextHullRot);
    }

    // 6. Sistema de disparo (estándar, ráfaga de Interceptor o telégrafo + disparo de Francotirador)
    if (
      !playerIsDefeated &&
      !playerInsideSafeZone &&
      currentState === 'COMBAT' &&
      distToPlayer <= weapon.fireRangePx
    ) {
      this.processEnemyWeaponCycle(
        enemy,
        ai,
        desiredAimAngle,
        distToPlayer,
        currentTimeMs
      );
    } else {
      this.cancelTelegraphAndBurst(enemy, ai);
    }
  }

  private processEnemyWeaponCycle(
    enemy: EnemyTankEntity,
    ai: EnemyAIControllerState,
    desiredAimAngle: number,
    distToPlayer: number,
    currentTimeMs: number
  ): void {
    const { weapon } = enemy.config;
    const angleDiff = Math.abs(
      Phaser.Math.Angle.Wrap(desiredAimAngle - enemy.getAimAngle())
    );

    // A. Procesar disparos pendientes de una ráfaga en curso (Interceptor Veloz)
    if (ai.burstShotsRemaining > 0) {
      if (currentTimeMs >= ai.nextBurstShotAtMs) {
        this.emitVolleyFromMounts(enemy, currentTimeMs);
        ai.burstShotsRemaining -= 1;
        ai.nextBurstShotAtMs = currentTimeMs + (weapon.burstIntervalMs ?? 145);
      }
      return;
    }

    // B. Procesar fase de preparación visual de disparo (Francotirador)
    const telegraphMs = weapon.telegraphDurationMs ?? 0;
    if (telegraphMs > 0) {
      if (ai.telegraphStartedAtMs !== null) {
        const elapsed = currentTimeMs - ai.telegraphStartedAtMs;
        const progress = Phaser.Math.Clamp(elapsed / telegraphMs, 0, 1);
        enemy.setTelegraphState(
          true,
          progress,
          Math.min(weapon.fireRangePx, distToPlayer + 90)
        );

        if (elapsed >= telegraphMs) {
          ai.telegraphStartedAtMs = null;
          enemy.setTelegraphState(false);
          enemy.markWeaponFired(currentTimeMs);
          this.emitVolleyFromMounts(enemy, currentTimeMs);
        }
        return;
      }

      if (
        enemy.canFireWeapon(currentTimeMs) &&
        angleDiff <= weapon.aimToleranceRad
      ) {
        ai.telegraphStartedAtMs = currentTimeMs;
        enemy.setTelegraphState(
          true,
          0.05,
          Math.min(weapon.fireRangePx, distToPlayer + 90)
        );
      }
      return;
    }

    // C. Disparo estándar o inicio de ráfaga
    if (
      enemy.canFireWeapon(currentTimeMs) &&
      angleDiff <= weapon.aimToleranceRad
    ) {
      enemy.markWeaponFired(currentTimeMs);
      this.emitVolleyFromMounts(enemy, currentTimeMs);

      const burstCount = weapon.burstCount ?? 1;
      if (burstCount > 1) {
        ai.burstShotsRemaining = burstCount - 1;
        ai.nextBurstShotAtMs = currentTimeMs + (weapon.burstIntervalMs ?? 145);
      }
    }
  }

  private emitVolleyFromMounts(
    enemy: EnemyTankEntity,
    currentTimeMs: number
  ): void {
    if (!enemy.isAlive() || enemy.isDestroyed()) return;

    enemy.triggerBarrelRecoil();
    for (const mount of enemy.config.weapon.mounts) {
      const muzzle = enemy.getMountMuzzleWorldPosition(mount);
      this.projectileSystem.spawnEnemyProjectile(
        enemy.id,
        enemy.config.displayName,
        muzzle.position,
        muzzle.directionAngleRad,
        enemy.config.weapon.projectileSpec,
        currentTimeMs
      );
    }

    this.onEnemyShotAudio?.();
  }

  private cancelTelegraphAndBurst(
    enemy: EnemyTankEntity,
    ai: EnemyAIControllerState
  ): void {
    if (ai.telegraphStartedAtMs !== null) {
      ai.telegraphStartedAtMs = null;
      enemy.setTelegraphState(false);
    }
    ai.burstShotsRemaining = 0;
  }

  private enforceSafeZoneExclusionForEnemy(
    enemy: EnemyTankEntity,
    ai: EnemyAIControllerState | undefined,
    currentTimeMs: number
  ): void {
    const clampResult = this.safeZoneSystem.enforceEnemyOutsideBoundary(
      enemy.id,
      enemy.getPosition(),
      enemy.getRadius(),
      currentTimeMs
    );

    if (!clampResult.clamped) return;

    enemy.setPosition(clampResult.position.x, clampResult.position.y);

    const body = enemy.getPhysicsBody();
    if (body && body.enable) {
      const nx = clampResult.outwardNormal.x;
      const ny = clampResult.outwardNormal.y;
      const inwardDot = body.velocity.x * nx + body.velocity.y * ny;
      if (inwardDot < 0) {
        body.setVelocity(
          body.velocity.x - inwardDot * nx * 1.4 + nx * 45,
          body.velocity.y - inwardDot * ny * 1.4 + ny * 45
        );
      }
    }

    if (ai) {
      ai.strafeDirection = ai.strafeDirection === 1 ? -1 : 1;
      if (enemy.getAIState() === 'PATROL') {
        this.assignFreshPatrolWaypoint(ai, clampResult.position, currentTimeMs);
      }
    }
  }

  private spawnRandomEnemy(
    playerPosition: Vector2D,
    currentTimeMs: number,
    explicitZoneIndex?: number
  ): EnemyTankEntity | null {
    if (this.activeEnemies.size >= this.spawnerConfig.maxActiveEnemies) {
      return null;
    }

    const archetype = this.pickWeightedArchetype();
    return this.spawnSpecificEnemy(
      archetype.id,
      playerPosition,
      currentTimeMs,
      explicitZoneIndex
    );
  }

  private spawnSpecificEnemy(
    archetypeId: EnemyArchetypeId,
    playerPosition: Vector2D,
    currentTimeMs: number,
    explicitZoneIndex?: number
  ): EnemyTankEntity | null {
    if (this.activeEnemies.size >= this.spawnerConfig.maxActiveEnemies) {
      return null;
    }

    const archetype = ENEMY_ARCHETYPES[archetypeId];
    const totalZones =
      this.spawnerConfig.zoneGridDivisions *
      this.spawnerConfig.zoneGridDivisions;
    const zoneIndex =
      explicitZoneIndex !== undefined
        ? explicitZoneIndex % totalZones
        : this.pickLeastPopulatedZoneIndex();

    const spawnPos = this.findSafeZoneSpawnPosition(
      playerPosition,
      archetype.radius,
      zoneIndex
    );

    return this.createEnemyInstance(archetype, spawnPos, currentTimeMs, zoneIndex);
  }

  private createEnemyInstance(
    archetype: EnemyArchetypeConfigSpec,
    spawnPos: Vector2D,
    currentTimeMs: number,
    zoneIndex: number
  ): EnemyTankEntity {
    this.enemySequence += 1;
    const enemyId = `enemy-${archetype.id.toLowerCase()}-${this.enemySequence}`;

    const enemy = new EnemyTankEntity(this.scene, enemyId, spawnPos, archetype);
    this.activeEnemies.set(enemyId, enemy);
    this.physicsGroup.add(enemy.getContainer());

    const body = enemy.getPhysicsBody();
    if (body) {
      body.setCollideWorldBounds(true);
      body.setBounce(0.35, 0.35);
      body.setDrag(120, 120);
      body.setMaxVelocity(
        archetype.moveSpeed * 1.45,
        archetype.moveSpeed * 1.45
      );
    }

    const aiState: EnemyAIControllerState = {
      patrolTarget: this.pickPatrolPointNear(spawnPos, archetype.radius),
      patrolAssignedAtMs: currentTimeMs,
      patrolTimeoutMs: Phaser.Math.Between(4200, 7200),
      strafeDirection: Math.random() < 0.5 ? 1 : -1,
      nextStrafeSwitchMs: currentTimeMs + Phaser.Math.Between(1400, 2800),
      lastStuckCheckMs: currentTimeMs,
      lastStuckCheckPosition: { x: spawnPos.x, y: spawnPos.y },
      spawnZoneIndex: zoneIndex,
      burstShotsRemaining: 0,
      nextBurstShotAtMs: 0,
      telegraphStartedAtMs: null,
    };

    this.aiStates.set(enemyId, aiState);
    return enemy;
  }

  private pickWeightedArchetype(): EnemyArchetypeConfigSpec {
    const candidates = ACTIVE_ENEMY_ARCHETYPE_IDS.map(
      (id) => ENEMY_ARCHETYPES[id]
    );
    const totalWeight = candidates.reduce((sum, spec) => sum + spec.spawnWeight, 0);

    let roll = Math.random() * totalWeight;
    for (const spec of candidates) {
      if (roll < spec.spawnWeight) {
        return spec;
      }
      roll -= spec.spawnWeight;
    }

    return ENEMY_ARCHETYPES.SENTINEL_SCOUT;
  }

  private pickLeastPopulatedZoneIndex(): number {
    const divisions = this.spawnerConfig.zoneGridDivisions;
    const totalZones = divisions * divisions;
    const counts = new Array<number>(totalZones).fill(0);

    for (const ai of this.aiStates.values()) {
      const z = ai.spawnZoneIndex;
      if (z >= 0 && z < totalZones) {
        counts[z] += 1;
      }
    }

    let bestZone = this.nextPreferredZoneIndex % totalZones;
    let bestCount = counts[bestZone];
    for (let i = 0; i < totalZones; i++) {
      const idx = (this.nextPreferredZoneIndex + i) % totalZones;
      if (counts[idx] < bestCount) {
        bestCount = counts[idx];
        bestZone = idx;
      }
    }

    this.nextPreferredZoneIndex = (bestZone + 1) % totalZones;
    return bestZone;
  }

  private isOverlappingExistingEnemy(
    candidate: Vector2D,
    minSeparationPx: number
  ): boolean {
    for (const existing of this.activeEnemies.values()) {
      const ePos = existing.getPosition();
      if (
        Phaser.Math.Distance.Between(candidate.x, candidate.y, ePos.x, ePos.y) <
        minSeparationPx
      ) {
        return true;
      }
    }
    return false;
  }

  private findSafeZoneSpawnPosition(
    playerPosition: Vector2D,
    radius: number,
    preferredZoneIndex: number
  ): Vector2D {
    const divisions = this.spawnerConfig.zoneGridDivisions;
    const pad = this.spawnerConfig.mapPaddingPx + radius;
    const usableW = this.arenaConfig.worldWidth - pad * 2;
    const usableH = this.arenaConfig.worldHeight - pad * 2;
    const cellW = usableW / divisions;
    const cellH = usableH / divisions;
    const safeCfg = this.safeZoneSystem.getConfig();

    const tryInZone = (zoneIdx: number, attempts: number): Vector2D | null => {
      const col = zoneIdx % divisions;
      const row = Math.floor(zoneIdx / divisions);
      const minX = pad + col * cellW;
      const maxX = minX + cellW;
      const minY = pad + row * cellH;
      const maxY = minY + cellH;

      for (let i = 0; i < attempts; i++) {
        const x = Phaser.Math.Between(Math.floor(minX), Math.floor(maxX));
        const y = Phaser.Math.Between(Math.floor(minY), Math.floor(maxY));
        const candidate = { x, y };

        // Regla estricta 1: JAMÁS aparecer dentro de la Zona Segura (+ margen de seguridad)
        if (
          this.safeZoneSystem.isCircleInsideOrTouching(
            candidate,
            radius,
            safeCfg.enemySpawnBufferPx
          )
        ) {
          continue;
        }

        // Regla estricta 2: distancia mínima al jugador
        const distPlayer = Phaser.Math.Distance.Between(
          x,
          y,
          playerPosition.x,
          playerPosition.y
        );
        if (distPlayer < this.spawnerConfig.minDistanceFromPlayerPx) {
          continue;
        }

        // Regla estricta 3: evitar solapamiento o misma posición que otro enemigo
        if (
          this.isOverlappingExistingEnemy(
            candidate,
            this.spawnerConfig.minDistanceBetweenEnemiesPx
          )
        ) {
          continue;
        }

        return candidate;
      }
      return null;
    };

    const preferred = tryInZone(preferredZoneIndex, 10);
    if (preferred) return preferred;

    const totalZones = divisions * divisions;
    for (let offset = 1; offset < totalZones; offset++) {
      const candidate = tryInZone((preferredZoneIndex + offset) % totalZones, 8);
      if (candidate) return candidate;
    }

    // Respaldo garantizado fuera de la Zona Segura y lejos del jugador
    const fallbackAngle = Math.random() * Math.PI * 2;
    const fallbackDist = Math.max(
      this.spawnerConfig.minDistanceFromPlayerPx + 200,
      safeCfg.radiusPx + safeCfg.enemySpawnBufferPx + radius + 160
    );
    return {
      x: Phaser.Math.Clamp(
        safeCfg.centerX + Math.cos(fallbackAngle) * fallbackDist,
        pad,
        this.arenaConfig.worldWidth - pad
      ),
      y: Phaser.Math.Clamp(
        safeCfg.centerY + Math.sin(fallbackAngle) * fallbackDist,
        pad,
        this.arenaConfig.worldHeight - pad
      ),
    };
  }

  private assignFreshPatrolWaypoint(
    ai: EnemyAIControllerState,
    currentPos: Vector2D,
    currentTimeMs: number
  ): void {
    ai.patrolTarget = this.pickPatrolPointNear(currentPos, 40);
    ai.patrolAssignedAtMs = currentTimeMs;
    ai.patrolTimeoutMs = Phaser.Math.Between(4200, 7400);
  }

  private pickPatrolPointNear(origin: Vector2D, enemyRadius: number): Vector2D {
    const pad = this.spawnerConfig.mapPaddingPx;
    const safeCfg = this.safeZoneSystem.getConfig();

    for (let attempt = 0; attempt < 12; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = Phaser.Math.Between(360, 780);
      const candidate: Vector2D = {
        x: Phaser.Math.Clamp(
          origin.x + Math.cos(angle) * dist,
          pad,
          this.arenaConfig.worldWidth - pad
        ),
        y: Phaser.Math.Clamp(
          origin.y + Math.sin(angle) * dist,
          pad,
          this.arenaConfig.worldHeight - pad
        ),
      };

      if (
        !this.safeZoneSystem.isCircleInsideOrTouching(
          candidate,
          enemyRadius,
          safeCfg.enemyRepelMarginPx + 45
        )
      ) {
        return candidate;
      }
    }

    const outAngle = Math.atan2(
      origin.y - safeCfg.centerY,
      origin.x - safeCfg.centerX
    );
    const safeDist =
      safeCfg.radiusPx + safeCfg.enemyRepelMarginPx + enemyRadius + 180;
    return {
      x: Phaser.Math.Clamp(
        safeCfg.centerX + Math.cos(outAngle) * safeDist,
        pad,
        this.arenaConfig.worldWidth - pad
      ),
      y: Phaser.Math.Clamp(
        safeCfg.centerY + Math.sin(outAngle) * safeDist,
        pad,
        this.arenaConfig.worldHeight - pad
      ),
    };
  }

  private spawnFloatingXpText(
    x: number,
    y: number,
    xpAmount: number,
    enemyName: string,
    currentTimeMs: number
  ): void {
    const textObj = this.scene.add.text(
      x,
      y,
      `+${xpAmount} XP · ${enemyName}`,
      {
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#fbbf24',
        stroke: '#020617',
        strokeThickness: 3,
      }
    );
    textObj.setOrigin(0.5, 0.5);
    textObj.setDepth(34);

    this.floatingLabels.push({
      textObj,
      startY: y,
      createdAtMs: currentTimeMs,
      durationMs: 950,
    });
  }

  private updateFloatingLabels(currentTimeMs: number): void {
    const remaining: FloatingEnemyLabel[] = [];
    for (const label of this.floatingLabels) {
      const elapsed = currentTimeMs - label.createdAtMs;
      if (elapsed >= label.durationMs) {
        label.textObj.destroy();
        continue;
      }
      const progress = Phaser.Math.Clamp(elapsed / label.durationMs, 0, 1);
      label.textObj.setY(label.startY - progress * 34);
      label.textObj.setAlpha(1 - Math.pow(progress, 1.7));
      remaining.push(label);
    }
    this.floatingLabels = remaining;
  }

  private renderDestructionBursts(currentTimeMs: number): void {
    this.destructionGraphics.clear();

    this.destructionBursts = this.destructionBursts.filter(
      (b) => currentTimeMs - b.createdAtMs < b.durationMs
    );

    for (const burst of this.destructionBursts) {
      const progress = Phaser.Math.Clamp(
        (currentTimeMs - burst.createdAtMs) / burst.durationMs,
        0,
        1
      );
      const easeOut = 1 - Math.pow(1 - progress, 3);
      const alpha = (1 - progress) * 0.95;
      const outerRadius = burst.baseRadius * (1 + easeOut * 1.9);
      const innerRadius = burst.baseRadius * (0.65 + easeOut * 1.05);

      if (progress < 0.4) {
        const coreAlpha = (1 - progress / 0.4) * 0.85;
        this.destructionGraphics.fillStyle(0xffffff, coreAlpha);
        this.destructionGraphics.fillCircle(
          burst.x,
          burst.y,
          Math.max(8, burst.baseRadius * (1 - progress * 1.2))
        );
      }

      const hexPts: Phaser.Math.Vector2[] = [];
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3 + progress * 0.65;
        hexPts.push(
          new Phaser.Math.Vector2(
            burst.x + Math.cos(a) * outerRadius,
            burst.y + Math.sin(a) * outerRadius
          )
        );
      }
      this.destructionGraphics.lineStyle(3.2, burst.strokeColor, alpha);
      this.destructionGraphics.strokePoints(hexPts, true);

      const innerPts: Phaser.Math.Vector2[] = [];
      for (let i = 0; i < 5; i++) {
        const a = (i * Math.PI * 2) / 5 - progress * 0.8;
        innerPts.push(
          new Phaser.Math.Vector2(
            burst.x + Math.cos(a) * innerRadius,
            burst.y + Math.sin(a) * innerRadius
          )
        );
      }
      this.destructionGraphics.lineStyle(2, burst.coreColor, alpha * 0.85);
      this.destructionGraphics.strokePoints(innerPts, true);

      this.destructionGraphics.fillStyle(burst.strokeColor, alpha);
      for (const v of hexPts) {
        const sz = Math.max(2, 6 * (1 - progress));
        this.destructionGraphics.fillPoints(
          [
            new Phaser.Math.Vector2(v.x, v.y - sz),
            new Phaser.Math.Vector2(v.x + sz, v.y),
            new Phaser.Math.Vector2(v.x, v.y + sz),
            new Phaser.Math.Vector2(v.x - sz, v.y),
          ],
          true
        );
      }
    }
  }

  public destroy(): void {
    const allEnemies = Array.from(this.activeEnemies.values());
    this.activeEnemies.clear();
    this.aiStates.clear();

    for (const enemy of allEnemies) {
      enemy.destroy();
    }

    for (const label of this.floatingLabels) {
      label.textObj.destroy();
    }
    this.floatingLabels = [];
    this.destructionBursts = [];

    if (this.physicsGroup?.children) {
      this.physicsGroup.clear(true, true);
      this.physicsGroup.destroy();
    }
    this.destructionGraphics?.destroy();
  }
}
