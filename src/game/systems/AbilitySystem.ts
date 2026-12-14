import Phaser from 'phaser';
import {
  clamp,
  clampDeltaMs,
  computeCooldownProgressPercent,
  computeRemainingProgressPercent,
} from '../../../shared/math';
import { PlayerEntity } from '../entities/PlayerEntity';
import {
  EvolutionAbilitySpec,
  EvolutionDefinitionSpec,
  PlayerAbilityState,
  PlayerInputSnapshot,
  SpecialAbilityRejectionReason,
  SpecialAbilityStatus,
  Vector2D,
} from '../types/GameTypes';
import { HealthSystem } from './HealthSystem';
import { MovementSystem } from './MovementSystem';
import { ProjectileSystem } from './ProjectileSystem';
import { WeaponSystem } from './WeaponSystem';

export interface AbilityActivationResult {
  readonly activated: boolean;
  readonly rejectionReason: SpecialAbilityRejectionReason | null;
  readonly state: PlayerAbilityState;
}

export interface AbilityCleanupVerification {
  readonly cleaned: boolean;
  readonly speedMultiplierRestored: number;
  readonly fireRateMultiplierRestored: number;
  readonly shieldActiveAfterCleanup: boolean;
  readonly statusAfterCleanup: SpecialAbilityStatus;
}

export interface AbilitySystemCallbacks {
  readonly onAbilityActivated?: (spec: EvolutionAbilitySpec) => void;
  readonly onDevastatorFired?: () => void;
  readonly onStateChanged?: () => void;
}

interface ThrusterSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  createdAtMs: number;
  durationMs: number;
}

interface ShieldHitRipple {
  x: number;
  y: number;
  isBreak: boolean;
  createdAtMs: number;
  durationMs: number;
}

interface DevastatorLaunchFlash {
  x: number;
  y: number;
  angleRad: number;
  createdAtMs: number;
  durationMs: number;
}

/**
 * Sistema modular dedicado a las habilidades especiales activas (tecla ESPACIO)
 * para las tres ramas de evolución:
 *  - Asalto: Sobrecarga Cinética (velocidad + cadencia temporal + propulsores cian)
 *  - Artillería: Cañón Devastador (carga en la boca del cañón + proyectil explosivo gigante)
 *  - Defensa: Escudo de Energía (escudo octogonal conectado a HealthSystem)
 *
 * Los temporizadores se actualizan exclusivamente con deltaMs del bucle de simulación,
 * por lo que se congelan automáticamente al pausar por evolución y no dejan timers huérfanos.
 */
export class AbilitySystem {
  private readonly scene: Phaser.Scene;
  private readonly movementSystem: MovementSystem;
  private readonly weaponSystem: WeaponSystem;
  private readonly projectileSystem: ProjectileSystem;
  private readonly healthSystem: HealthSystem;
  private readonly callbacks: AbilitySystemCallbacks;

  private readonly underEffectsGraphics: Phaser.GameObjects.Graphics;
  private readonly overEffectsGraphics: Phaser.GameObjects.Graphics;

  private currentSpec: EvolutionAbilitySpec | null = null;
  private status: SpecialAbilityStatus = 'LOCKED';
  private activeRemainingMs: number = 0;
  private cooldownRemainingMs: number = 0;

  private activationsCount: number = 0;
  private devastatorShotsFired: number = 0;
  private lastRejectionReason: SpecialAbilityRejectionReason | null = null;

  private shieldRotationRad: number = 0;
  private lastShieldHitFlashMs: number = -Infinity;
  private lastThrusterSpawnMs: number = -Infinity;

  private kineticBurstRemainingMs: number = 0;
  private kineticBurstDirX: number = 1;
  private kineticBurstDirY: number = 0;
  private kineticKnockbackForcePxPerSec: number = 460;
  private kineticCollisionDamage: number = 12;
  private readonly kineticHitEnemyIds = new Set<string>();

  private thrusterSparks: ThrusterSpark[] = [];
  private shieldRipples: ShieldHitRipple[] = [];
  private launchFlashes: DevastatorLaunchFlash[] = [];

  constructor(
    scene: Phaser.Scene,
    movementSystem: MovementSystem,
    weaponSystem: WeaponSystem,
    projectileSystem: ProjectileSystem,
    healthSystem: HealthSystem,
    callbacks: AbilitySystemCallbacks = {}
  ) {
    this.scene = scene;
    this.movementSystem = movementSystem;
    this.weaponSystem = weaponSystem;
    this.projectileSystem = projectileSystem;
    this.healthSystem = healthSystem;
    this.callbacks = callbacks;

    // Capa inferior al chasis (propulsores cian y estela)
    this.underEffectsGraphics = this.scene.add.graphics();
    this.underEffectsGraphics.setDepth(18);

    // Capa superior al chasis (escudo octogonal, carga del Cañón Devastador, ondas de impacto)
    this.overEffectsGraphics = this.scene.add.graphics();
    this.overEffectsGraphics.setDepth(26);
  }

  /**
   * Sincroniza la habilidad equipada con la evolución actual del jugador.
   * Si había una habilidad activa antes de evolucionar, restaura primero los modificadores
   * para no arrastrar valores temporales a la nueva evolución.
   */
  public syncWithEvolution(
    evolution: EvolutionDefinitionSpec,
    player: PlayerEntity
  ): void {
    const wasActive = this.status === 'ACTIVE';
    if (wasActive) {
      this.deactivateActiveAbilityEffects(player);
    }

    const nextSpec = evolution.specialAbilities[0] ?? null;
    this.currentSpec = nextSpec;
    this.lastRejectionReason = null;

    if (!nextSpec) {
      this.status = 'LOCKED';
      this.activeRemainingMs = 0;
      this.cooldownRemainingMs = 0;
      this.clearVisuals();
      this.callbacks.onStateChanged?.();
      return;
    }

    if (wasActive) {
      // Si se evolucionó con una habilidad en ejecución, queda lista para probar la nueva mejora
      this.status = 'READY';
      this.activeRemainingMs = 0;
      this.cooldownRemainingMs = 0;
    } else if (this.status === 'COOLDOWN') {
      // Preservar enfriamiento pero ajustado al nuevo máximo si la mejora redujo cooldown
      this.cooldownRemainingMs = Math.min(
        this.cooldownRemainingMs,
        nextSpec.cooldownMs
      );
      if (this.cooldownRemainingMs <= 0) {
        this.status = 'READY';
        this.cooldownRemainingMs = 0;
      }
    } else {
      this.status = 'READY';
      this.activeRemainingMs = 0;
      this.cooldownRemainingMs = 0;
    }

    this.callbacks.onStateChanged?.();
  }

  /**
   * Intenta activar la habilidad especial actual (invocado por tecla ESPACIO o prueba de simulador).
   * Bloquea activaciones duplicadas, durante enfriamiento, en pausa o tras la derrota.
   */
  public tryActivate(
    player: PlayerEntity,
    currentTimeMs: number,
    isPaused: boolean,
    isDefeated: boolean,
    moveVector?: Vector2D
  ): AbilityActivationResult {
    if (isDefeated || this.healthSystem.isDefeated()) {
      this.lastRejectionReason = 'DEFEATED';
      this.callbacks.onStateChanged?.();
      return {
        activated: false,
        rejectionReason: 'DEFEATED',
        state: this.getState(),
      };
    }

    if (isPaused) {
      this.lastRejectionReason = 'PAUSED';
      this.callbacks.onStateChanged?.();
      return {
        activated: false,
        rejectionReason: 'PAUSED',
        state: this.getState(),
      };
    }

    if (!this.currentSpec || this.status === 'LOCKED') {
      this.lastRejectionReason = 'NO_ABILITY';
      this.callbacks.onStateChanged?.();
      return {
        activated: false,
        rejectionReason: 'NO_ABILITY',
        state: this.getState(),
      };
    }

    if (this.status === 'ACTIVE') {
      this.lastRejectionReason = 'ALREADY_ACTIVE';
      this.callbacks.onStateChanged?.();
      return {
        activated: false,
        rejectionReason: 'ALREADY_ACTIVE',
        state: this.getState(),
      };
    }

    if (this.status === 'COOLDOWN') {
      this.lastRejectionReason = 'ON_COOLDOWN';
      this.callbacks.onStateChanged?.();
      return {
        activated: false,
        rejectionReason: 'ON_COOLDOWN',
        state: this.getState(),
      };
    }

    // Activar habilidad real según la rama equipada
    this.status = 'ACTIVE';
    this.activeRemainingMs = this.currentSpec.durationMs;
    this.cooldownRemainingMs = 0;
    this.activationsCount += 1;
    this.lastRejectionReason = null;

    switch (this.currentSpec.kind) {
      case 'KINETIC_IMPULSE': {
        const speedMult = this.currentSpec.speedMultiplier ?? 1.38;
        const burstSpeed = this.currentSpec.impulseSpeedPxPerSec ?? 620;
        const burstMs = this.currentSpec.impulseBurstMs ?? 280;
        let dirX = moveVector?.x ?? 0;
        let dirY = moveVector?.y ?? 0;
        const moveMag = Math.hypot(dirX, dirY);
        if (moveMag > 0.05) {
          dirX /= moveMag;
          dirY /= moveMag;
        } else {
          const vel = player.getVelocity();
          const velMag = Math.hypot(vel.x, vel.y);
          if (velMag > 16) {
            dirX = vel.x / velMag;
            dirY = vel.y / velMag;
          } else {
            const hullAngle = player.getHullRotation();
            const aimAngle = player.getAimAngle();
            const validAngle = Number.isFinite(hullAngle)
              ? hullAngle
              : Number.isFinite(aimAngle)
                ? aimAngle
                : 0;
            dirX = Math.cos(validAngle);
            dirY = Math.sin(validAngle);
          }
        }
        const normMag = Math.hypot(dirX, dirY);
        if (normMag < 0.001) {
          dirX = 1;
          dirY = 0;
        } else {
          dirX /= normMag;
          dirY /= normMag;
        }
        this.kineticBurstDirX = dirX;
        this.kineticBurstDirY = dirY;
        this.kineticBurstRemainingMs = burstMs;
        this.kineticKnockbackForcePxPerSec =
          this.currentSpec.knockbackForcePxPerSec ?? 460;
        this.kineticCollisionDamage = this.currentSpec.collisionDamage ?? 12;
        this.kineticHitEnemyIds.clear();
        this.movementSystem.setSpeedMultiplier(speedMult, player);
        this.movementSystem.setKineticBurstOverride(
          dirX,
          dirY,
          burstSpeed,
          player
        );
        this.lastThrusterSpawnMs = currentTimeMs - 100;
        break;
      }
      case 'KINETIC_OVERDRIVE': {
        const speedMult = this.currentSpec.speedMultiplier ?? 1.32;
        const fireMult = this.currentSpec.fireRateMultiplier ?? 1.55;
        this.movementSystem.setSpeedMultiplier(speedMult, player);
        this.weaponSystem.setFireRateMultiplier(fireMult);
        this.lastThrusterSpawnMs = currentTimeMs - 100;
        break;
      }
      case 'DEVASTATOR_CANNON': {
        // Inicia la fase de carga en la boca del cañón; dispara al completar durationMs
        break;
      }
      case 'ENERGY_SHIELD': {
        const capacity = this.currentSpec.shieldCapacity ?? 60;
        this.healthSystem.activateEnergyShield(capacity);
        this.shieldRotationRad = 0;
        break;
      }
    }

    this.callbacks.onAbilityActivated?.(this.currentSpec);
    this.callbacks.onStateChanged?.();

    return {
      activated: true,
      rejectionReason: null,
      state: this.getState(),
    };
  }

  /**
   * Notifica al sistema de habilidades que el Escudo de Energía absorbió un impacto
   * para renderizar destello y ondas geométricas sobre el perímetro del escudo.
   */
  public notifyShieldImpact(
    hitPosition: Vector2D,
    _absorbedAmount: number,
    shieldBroken: boolean,
    currentTimeMs: number
  ): void {
    this.lastShieldHitFlashMs = currentTimeMs;
    this.shieldRipples.push({
      x: hitPosition.x,
      y: hitPosition.y,
      isBreak: shieldBroken,
      createdAtMs: currentTimeMs,
      durationMs: shieldBroken ? 360 : 240,
    });
  }

  /**
   * Actualiza temporizadores de duración/enfriamiento, resuelve la finalización de cada habilidad
   * (disparo del Cañón Devastador, restauración de Sobrecarga Cinética, fin/rotura del Escudo)
   * y dibuja los efectos visuales en cada frame.
   */
  public update(
    player: PlayerEntity,
    _input: PlayerInputSnapshot,
    currentTimeMs: number,
    deltaMs: number,
    isPaused: boolean,
    isDefeated: boolean
  ): void {
    if (isDefeated || this.healthSystem.isDefeated()) {
      this.handlePlayerDefeated(player);
      return;
    }

    if (isPaused) {
      // Congelar temporizadores y conservar estado visual limpio mientras la evolución está abierta
      return;
    }

    const safeDeltaMs = clampDeltaMs(deltaMs, 100);

    if (this.kineticBurstRemainingMs > 0) {
      this.kineticBurstRemainingMs = Math.max(
        0,
        this.kineticBurstRemainingMs - safeDeltaMs
      );
      if (this.kineticBurstRemainingMs <= 0) {
        this.kineticHitEnemyIds.clear();
        this.movementSystem.clearKineticBurstOverride(player);
      }
    }

    if (this.status === 'ACTIVE' && this.currentSpec) {
      this.activeRemainingMs = Math.max(0, this.activeRemainingMs - safeDeltaMs);

      // En Escudo de Energía, si el escudo fue destruido por impactos antes de terminar la duración
      if (
        this.currentSpec.kind === 'ENERGY_SHIELD' &&
        !this.healthSystem.isShieldActive()
      ) {
        this.finishActiveAbilityAndStartCooldown(player, currentTimeMs, false);
      } else if (this.activeRemainingMs <= 0) {
        this.finishActiveAbilityAndStartCooldown(player, currentTimeMs, true);
      }
    } else if (this.status === 'COOLDOWN') {
      this.cooldownRemainingMs = Math.max(
        0,
        this.cooldownRemainingMs - safeDeltaMs
      );
      if (this.cooldownRemainingMs <= 0) {
        this.cooldownRemainingMs = 0;
        this.status = this.currentSpec ? 'READY' : 'LOCKED';
        this.callbacks.onStateChanged?.();
      }
    }

    this.updateAndRenderVisuals(player, currentTimeMs, safeDeltaMs);
  }

  public getActiveKineticImpulseBurst(): {
    readonly dirX: number;
    readonly dirY: number;
    readonly knockbackForcePxPerSec: number;
    readonly collisionDamage: number;
    readonly hitEnemyIds: Set<string>;
  } | null {
    if (this.kineticBurstRemainingMs <= 0 || this.status !== 'ACTIVE') {
      return null;
    }
    return {
      dirX: this.kineticBurstDirX,
      dirY: this.kineticBurstDirY,
      knockbackForcePxPerSec: this.kineticKnockbackForcePxPerSec,
      collisionDamage: this.kineticCollisionDamage,
      hitEnemyIds: this.kineticHitEnemyIds,
    };
  }

  /**
   * Limpia inmediatamente efectos activos cuando el jugador es derrotado (0 HP).
   */
  public handlePlayerDefeated(player: PlayerEntity): void {
    if (
      this.status === 'ACTIVE' ||
      this.movementSystem.getSpeedMultiplier() !== 1 ||
      this.weaponSystem.getFireRateMultiplier() !== 1 ||
      this.healthSystem.isShieldActive()
    ) {
      this.deactivateActiveAbilityEffects(player);
      this.activeRemainingMs = 0;
      if (this.status === 'ACTIVE') {
        this.status = this.currentSpec ? 'COOLDOWN' : 'LOCKED';
        this.cooldownRemainingMs = this.currentSpec
          ? this.currentSpec.cooldownMs
          : 0;
      }
      this.callbacks.onStateChanged?.();
    }
    this.clearVisuals();
  }

  /**
   * Limpia de forma segura todos los efectos activos, modificadores y partículas,
   * dejando multiplicadores en 1.0x y escudo desactivado (usado para limpieza y pruebas).
   */
  public resetAndCleanupActiveEffects(
    player: PlayerEntity
  ): AbilityCleanupVerification {
    this.deactivateActiveAbilityEffects(player);
    this.activeRemainingMs = 0;
    this.cooldownRemainingMs = 0;
    this.lastRejectionReason = null;
    this.status = this.currentSpec ? 'READY' : 'LOCKED';
    this.clearVisuals();
    this.callbacks.onStateChanged?.();

    return {
      cleaned: true,
      speedMultiplierRestored: this.movementSystem.getSpeedMultiplier(),
      fireRateMultiplierRestored: this.weaponSystem.getFireRateMultiplier(),
      shieldActiveAfterCleanup: this.healthSystem.isShieldActive(),
      statusAfterCleanup: this.status,
    };
  }

  public getState(): PlayerAbilityState {
    const healthState = this.healthSystem.getState();
    const durationMs = this.currentSpec?.durationMs ?? 0;
    const cooldownMs = this.currentSpec?.cooldownMs ?? 0;

    const activeProgressPercent =
      this.status === 'ACTIVE'
        ? computeRemainingProgressPercent(this.activeRemainingMs, durationMs)
        : 0;

    const cooldownProgressPercent =
      this.status === 'COOLDOWN' && cooldownMs > 0
        ? computeCooldownProgressPercent(this.cooldownRemainingMs, cooldownMs)
        : this.status === 'READY'
          ? 100
          : 0;

    return {
      equipped: this.currentSpec !== null,
      id: this.currentSpec?.id ?? null,
      kind: this.currentSpec?.kind ?? null,
      name: this.currentSpec?.name ?? 'Sin habilidad activa',
      description:
        this.currentSpec?.description ??
        'Este chasis no dispone de una habilidad activa asignada.',
      tier: this.currentSpec?.tier ?? 0,
      status: this.status,
      durationMs,
      activeRemainingMs: Math.round(this.activeRemainingMs),
      cooldownMs,
      cooldownRemainingMs: Math.round(this.cooldownRemainingMs),
      activeProgressPercent,
      cooldownProgressPercent,
      activationsCount: this.activationsCount,
      devastatorShotsFired: this.devastatorShotsFired,
      shieldCurrent: healthState.shieldCurrent,
      shieldMax: healthState.shieldMax,
      totalDamageBlockedByShield: healthState.totalDamageBlockedByShield,
      effectiveSpeedMultiplier: Number(
        this.movementSystem.getSpeedMultiplier().toFixed(2)
      ),
      effectiveFireRateMultiplier: Number(
        this.weaponSystem.getFireRateMultiplier().toFixed(2)
      ),
      lastRejectionReason: this.lastRejectionReason,
    };
  }

  private finishActiveAbilityAndStartCooldown(
    player: PlayerEntity,
    currentTimeMs: number,
    completedNormally: boolean
  ): void {
    const spec = this.currentSpec;
    if (!spec) {
      this.status = 'LOCKED';
      this.activeRemainingMs = 0;
      this.cooldownRemainingMs = 0;
      return;
    }

    if (spec.kind === 'DEVASTATOR_CANNON' && completedNormally) {
      this.fireDevastatorProjectile(player, spec, currentTimeMs);
    }

    this.deactivateActiveAbilityEffects(player);

    this.activeRemainingMs = 0;
    this.status = 'COOLDOWN';
    this.cooldownRemainingMs = spec.cooldownMs;
    this.callbacks.onStateChanged?.();
  }

  private deactivateActiveAbilityEffects(player: PlayerEntity): void {
    // Restaurar exactamente los valores previos en MovementSystem y WeaponSystem
    this.movementSystem.clearKineticBurstOverride(player);
    this.movementSystem.setSpeedMultiplier(1, player);
    this.weaponSystem.setFireRateMultiplier(1);
    // Desactivar escudo en HealthSystem
    this.healthSystem.deactivateEnergyShield();
    this.kineticBurstRemainingMs = 0;
    this.kineticHitEnemyIds.clear();
  }

  private fireDevastatorProjectile(
    player: PlayerEntity,
    spec: EvolutionAbilitySpec,
    currentTimeMs: number
  ): void {
    const projectileSpec = spec.projectileSpec;
    if (!projectileSpec) return;

    const playerPos = player.getPosition();
    const aimAngle = player.getAimAngle();
    const muzzleReach =
      Math.max(this.weaponSystem.getPrimaryMountReachPx(), player.getHullRadius() + 20) +
      6;

    const muzzlePosition: Vector2D = {
      x: playerPos.x + Math.cos(aimAngle) * muzzleReach,
      y: playerPos.y + Math.sin(aimAngle) * muzzleReach,
    };

    // Instanciar proyectil gigante en el ProjectileSystem existente (usa CollisionSystem real)
    this.projectileSystem.spawnSpecialProjectile(
      player.id,
      muzzlePosition,
      aimAngle,
      projectileSpec,
      currentTimeMs
    );

    this.devastatorShotsFired += 1;

    // Retroceso físico pronunciado del disparo devastador
    const recoilStrength = 135 + spec.tier * 20;
    this.movementSystem.applyImpulse(player, {
      x: -Math.cos(aimAngle) * recoilStrength,
      y: -Math.sin(aimAngle) * recoilStrength,
    });

    // Destello geométrico en la boca al disparar
    this.launchFlashes.push({
      x: muzzlePosition.x,
      y: muzzlePosition.y,
      angleRad: aimAngle,
      createdAtMs: currentTimeMs,
      durationMs: 220,
    });

    this.callbacks.onDevastatorFired?.();
  }

  private updateAndRenderVisuals(
    player: PlayerEntity,
    currentTimeMs: number,
    deltaMs: number
  ): void {
    this.underEffectsGraphics.clear();
    this.overEffectsGraphics.clear();

    const playerPos = player.getPosition();
    const hullRadius = player.getHullRadius();
    const aimAngle = player.getAimAngle();

    // 1. Efectos activos según la habilidad en ejecución
    if (this.status === 'ACTIVE' && this.currentSpec) {
      switch (this.currentSpec.kind) {
        case 'KINETIC_IMPULSE':
        case 'KINETIC_OVERDRIVE':
          this.renderKineticOverdrive(
            player,
            playerPos,
            hullRadius,
            currentTimeMs
          );
          break;
        case 'DEVASTATOR_CANNON':
          this.renderDevastatorCharge(
            playerPos,
            hullRadius,
            aimAngle,
            this.currentSpec,
            currentTimeMs
          );
          break;
        case 'ENERGY_SHIELD':
          this.shieldRotationRad += (deltaMs / 1000) * 1.1;
          this.renderEnergyShield(playerPos, hullRadius, currentTimeMs);
          break;
      }
    }

    // 2. Actualizar y dibujar partículas de propulsores cian (Asalto)
    this.updateAndRenderThrusterSparks(currentTimeMs, deltaMs);

    // 3. Dibujar ondas de impacto del escudo octogonal (Defensa)
    this.renderShieldRipples(currentTimeMs);

    // 4. Dibujar destellos de lanzamiento del Cañón Devastador (Artillería)
    this.renderDevastatorLaunchFlashes(currentTimeMs);
  }

  private renderKineticOverdrive(
    player: PlayerEntity,
    playerPos: Vector2D,
    hullRadius: number,
    currentTimeMs: number
  ): void {
    const vel = player.getVelocity();
    const speed = Math.hypot(vel.x, vel.y);
    const headingAngle =
      speed > 18 ? Math.atan2(vel.y, vel.x) : player.getAimAngle();
    const rearAngle = headingAngle + Math.PI;

    const pulse = 0.78 + Math.sin(currentTimeMs * 0.024) * 0.22;

    // Aura cian energética exterior alrededor del chasis
    const auraRadius = hullRadius + 10 + pulse * 4;
    this.underEffectsGraphics.fillStyle(0x06b6d4, 0.14 * pulse);
    this.underEffectsGraphics.fillCircle(playerPos.x, playerPos.y, auraRadius);

    // Anillo hexagonal rotatorio de sobrecarga cinética
    const hexPts: Phaser.Math.Vector2[] = [];
    const rot = currentTimeMs * 0.0055;
    for (let i = 0; i < 6; i++) {
      const a = rot + (i * Math.PI) / 3;
      hexPts.push(
        new Phaser.Math.Vector2(
          playerPos.x + Math.cos(a) * (hullRadius + 9),
          playerPos.y + Math.sin(a) * (hullRadius + 9)
        )
      );
    }
    this.overEffectsGraphics.lineStyle(2.2, 0x22d3ee, 0.85 * pulse);
    this.overEffectsGraphics.strokePoints(hexPts, true);

    // Dos chorros de propulsores geométricos cian en la parte trasera
    const perpX = -Math.sin(headingAngle);
    const perpY = Math.cos(headingAngle);
    const thrusterOffsets = [-hullRadius * 0.48, hullRadius * 0.48];
    const flameLength = 18 + Math.min(22, speed * 0.045) + pulse * 8;

    for (const lateral of thrusterOffsets) {
      const baseX =
        playerPos.x + Math.cos(rearAngle) * (hullRadius * 0.78) + perpX * lateral;
      const baseY =
        playerPos.y + Math.sin(rearAngle) * (hullRadius * 0.78) + perpY * lateral;
      const tipX = baseX + Math.cos(rearAngle) * flameLength;
      const tipY = baseY + Math.sin(rearAngle) * flameLength;
      const wing = 5.5;

      // Llama exterior cian
      this.underEffectsGraphics.fillStyle(0x22d3ee, 0.85);
      this.underEffectsGraphics.fillTriangle(
        baseX + perpX * wing,
        baseY + perpY * wing,
        baseX - perpX * wing,
        baseY - perpY * wing,
        tipX,
        tipY
      );

      // Núcleo blanco-cian interno
      this.underEffectsGraphics.fillStyle(0xecfeff, 0.92);
      this.underEffectsGraphics.fillTriangle(
        baseX + perpX * (wing * 0.48),
        baseY + perpY * (wing * 0.48),
        baseX - perpX * (wing * 0.48),
        baseY - perpY * (wing * 0.48),
        baseX + Math.cos(rearAngle) * (flameLength * 0.62),
        baseY + Math.sin(rearAngle) * (flameLength * 0.62)
      );
    }

    // Generar partículas de propulsor a intervalo estable
    if (currentTimeMs - this.lastThrusterSpawnMs >= 32) {
      this.lastThrusterSpawnMs = currentTimeMs;
      for (const lateral of thrusterOffsets) {
        const spawnX =
          playerPos.x +
          Math.cos(rearAngle) * (hullRadius + 4) +
          perpX * lateral;
        const spawnY =
          playerPos.y +
          Math.sin(rearAngle) * (hullRadius + 4) +
          perpY * lateral;
        const spread = (Math.random() - 0.5) * 0.45;
        const sparkSpeed = 95 + Math.random() * 85;

        this.thrusterSparks.push({
          x: spawnX,
          y: spawnY,
          vx: Math.cos(rearAngle + spread) * sparkSpeed,
          vy: Math.sin(rearAngle + spread) * sparkSpeed,
          radius: 2.5 + Math.random() * 2.5,
          createdAtMs: currentTimeMs,
          durationMs: 260,
        });
      }
    }
  }

  private renderDevastatorCharge(
    playerPos: Vector2D,
    hullRadius: number,
    aimAngle: number,
    spec: EvolutionAbilitySpec,
    currentTimeMs: number
  ): void {
    const duration = Math.max(1, spec.durationMs);
    const chargeProgress = clamp(
      1 - this.activeRemainingMs / duration,
      0,
      1
    );

    const muzzleReach =
      Math.max(this.weaponSystem.getPrimaryMountReachPx(), hullRadius + 20) + 6;
    const muzzleX = playerPos.x + Math.cos(aimAngle) * muzzleReach;
    const muzzleY = playerPos.y + Math.sin(aimAngle) * muzzleReach;

    const targetShellRadius = spec.projectileSpec?.radius ?? 18;
    const orbRadius = 5 + chargeProgress * (targetShellRadius * 0.95);

    // Línea láser de puntería durante la carga
    const beamLength = 150 + chargeProgress * 190;
    this.overEffectsGraphics.lineStyle(
      1.5 + chargeProgress * 1.5,
      0xc084fc,
      0.25 + chargeProgress * 0.45
    );
    this.overEffectsGraphics.beginPath();
    this.overEffectsGraphics.moveTo(muzzleX, muzzleY);
    this.overEffectsGraphics.lineTo(
      muzzleX + Math.cos(aimAngle) * beamLength,
      muzzleY + Math.sin(aimAngle) * beamLength
    );
    this.overEffectsGraphics.strokePath();

    // Anillo exterior convergente que se comprime hacia el proyectil
    const outerConvergeRadius = Math.max(
      orbRadius + 4,
      (1 - chargeProgress) * 44 + orbRadius
    );
    const rot = currentTimeMs * 0.01;
    const hexPts: Phaser.Math.Vector2[] = [];
    for (let i = 0; i < 6; i++) {
      const a = rot + (i * Math.PI) / 3;
      hexPts.push(
        new Phaser.Math.Vector2(
          muzzleX + Math.cos(a) * outerConvergeRadius,
          muzzleY + Math.sin(a) * outerConvergeRadius
        )
      );
    }
    this.overEffectsGraphics.lineStyle(2.5, 0xd8b4fe, 0.75 + chargeProgress * 0.25);
    this.overEffectsGraphics.strokePoints(hexPts, true);

    // Halo y núcleo de energía cargándose en la boca del cañón
    this.overEffectsGraphics.fillStyle(0x9333ea, 0.32 + chargeProgress * 0.4);
    this.overEffectsGraphics.fillCircle(muzzleX, muzzleY, orbRadius * 1.35);

    this.overEffectsGraphics.fillStyle(0xc084fc, 0.9);
    this.overEffectsGraphics.fillCircle(muzzleX, muzzleY, orbRadius);

    this.overEffectsGraphics.fillStyle(0xffffff, 0.95);
    this.overEffectsGraphics.fillCircle(muzzleX, muzzleY, orbRadius * 0.48);
  }

  private renderEnergyShield(
    playerPos: Vector2D,
    hullRadius: number,
    currentTimeMs: number
  ): void {
    const healthState = this.healthSystem.getState();
    const integrityRatio =
      healthState.shieldMax > 0
        ? clamp(healthState.shieldCurrent / healthState.shieldMax, 0, 1)
        : 1;

    const hitElapsed = currentTimeMs - this.lastShieldHitFlashMs;
    const hitFlashRatio =
      hitElapsed >= 0 && hitElapsed < 170 ? 1 - hitElapsed / 170 : 0;

    const shieldRadius = hullRadius + 20;
    const innerRadius = shieldRadius - 5;

    const outerOctagon: Phaser.Math.Vector2[] = [];
    const innerOctagon: Phaser.Math.Vector2[] = [];

    for (let i = 0; i < 8; i++) {
      const angle = this.shieldRotationRad + (i * Math.PI) / 4;
      outerOctagon.push(
        new Phaser.Math.Vector2(
          playerPos.x + Math.cos(angle) * shieldRadius,
          playerPos.y + Math.sin(angle) * shieldRadius
        )
      );
      innerOctagon.push(
        new Phaser.Math.Vector2(
          playerPos.x + Math.cos(angle) * innerRadius,
          playerPos.y + Math.sin(angle) * innerRadius
        )
      );
    }

    // Campo octogonal translúcido esmeralda (brilla blanco-menta al absorber impacto)
    const fillColor = hitFlashRatio > 0.2 ? 0xa7f3d0 : 0x10b981;
    const strokeColor = hitFlashRatio > 0.2 ? 0xffffff : 0x34d399;
    const fillAlpha = 0.14 + integrityRatio * 0.1 + hitFlashRatio * 0.25;

    this.overEffectsGraphics.fillStyle(fillColor, fillAlpha);
    this.overEffectsGraphics.fillPoints(outerOctagon, true);

    // Borde exterior octogonal principal
    this.overEffectsGraphics.lineStyle(
      3.5 + hitFlashRatio * 2,
      strokeColor,
      0.85 + hitFlashRatio * 0.15
    );
    this.overEffectsGraphics.strokePoints(outerOctagon, true);

    // Marco interior octogonal
    this.overEffectsGraphics.lineStyle(1.4, 0x6ee7b7, 0.55);
    this.overEffectsGraphics.strokePoints(innerOctagon, true);

    // Nodos geométricos en los 8 vértices del escudo
    this.overEffectsGraphics.fillStyle(strokeColor, 0.95);
    for (const v of outerOctagon) {
      this.overEffectsGraphics.fillCircle(v.x, v.y, 2.8 + hitFlashRatio * 1.5);
    }
  }

  private updateAndRenderThrusterSparks(
    currentTimeMs: number,
    deltaMs: number
  ): void {
    const dtSec = deltaMs / 1000;
    const remaining: ThrusterSpark[] = [];

    for (const spark of this.thrusterSparks) {
      const elapsed = currentTimeMs - spark.createdAtMs;
      if (elapsed >= spark.durationMs) continue;

      spark.x += spark.vx * dtSec;
      spark.y += spark.vy * dtSec;
      const progress = clamp(elapsed / spark.durationMs, 0, 1);
      const alpha = (1 - progress) * 0.85;

      this.underEffectsGraphics.fillStyle(0x38bdf8, alpha);
      this.underEffectsGraphics.fillCircle(
        spark.x,
        spark.y,
        Math.max(1, spark.radius * (1 - progress * 0.6))
      );

      remaining.push(spark);
    }

    this.thrusterSparks = remaining;
  }

  private renderShieldRipples(currentTimeMs: number): void {
    this.shieldRipples = this.shieldRipples.filter(
      (r) => currentTimeMs - r.createdAtMs < r.durationMs
    );

    for (const ripple of this.shieldRipples) {
      const progress = clamp(
        (currentTimeMs - ripple.createdAtMs) / ripple.durationMs,
        0,
        1
      );
      const alpha = (1 - progress) * 0.95;
      const radius = ripple.isBreak
        ? 18 + progress * 48
        : 10 + progress * 24;
      const color = ripple.isBreak ? 0xfde047 : 0x6ee7b7;

      this.overEffectsGraphics.lineStyle(ripple.isBreak ? 3.5 : 2.5, color, alpha);
      this.overEffectsGraphics.strokeCircle(ripple.x, ripple.y, radius);
    }
  }

  private renderDevastatorLaunchFlashes(currentTimeMs: number): void {
    this.launchFlashes = this.launchFlashes.filter(
      (f) => currentTimeMs - f.createdAtMs < f.durationMs
    );

    for (const flash of this.launchFlashes) {
      const progress = clamp(
        (currentTimeMs - flash.createdAtMs) / flash.durationMs,
        0,
        1
      );
      const alpha = (1 - progress) * 0.95;
      const radius = 14 + progress * 34;

      this.overEffectsGraphics.lineStyle(3.5, 0xe879f9, alpha);
      this.overEffectsGraphics.strokeCircle(flash.x, flash.y, radius);

      const endX = flash.x + Math.cos(flash.angleRad) * (24 + progress * 42);
      const endY = flash.y + Math.sin(flash.angleRad) * (24 + progress * 42);
      this.overEffectsGraphics.lineStyle(4, 0xffffff, alpha);
      this.overEffectsGraphics.beginPath();
      this.overEffectsGraphics.moveTo(flash.x, flash.y);
      this.overEffectsGraphics.lineTo(endX, endY);
      this.overEffectsGraphics.strokePath();
    }
  }

  private clearVisuals(): void {
    this.thrusterSparks = [];
    this.shieldRipples = [];
    this.launchFlashes = [];
    this.underEffectsGraphics.clear();
    this.overEffectsGraphics.clear();
  }

  public destroy(): void {
    this.clearVisuals();
    this.healthSystem.deactivateEnergyShield();
    this.weaponSystem.setFireRateMultiplier(1);
    this.underEffectsGraphics.destroy();
    this.overEffectsGraphics.destroy();
  }
}
