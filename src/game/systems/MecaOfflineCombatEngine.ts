/**
 * MECA UNION — Motor de Combate Offline Puro (`MecaOfflineCombatEngine.ts`, Fase 5).
 *
 * Exclusivo para Supervivencia Offline (`SURVIVAL_OFFLINE`).
 * Totalmente desacoplado de Phaser para permitir simulación determinista y pruebas
 * automatizadas completas de:
 * - Resolución única de perfil (`resolveMecaCombatProfile`) sin duplicación de multiplicadores.
 * - Armas MECA con presupuesto compartido (<= 106 % DPS base), calor único por activación
 *   y acumulador fraccionario determinista por `(playerKey, slotId)` con `DAMAGE_CARRY_SCALE = 1_000_000`.
 * - Torretas automáticas (`AUTO_TURRET`: Centinela Láser y Drones Orbitales con tope `maxActiveEntities`).
 * - Lanzadores de misiles teledirigidos (`HOMING_MISSILE`: ráfagas, guía, colisión única y tope `maxActiveEntities`).
 * - Sistemas eléctricos (`ELECTRIC_ARC`: Arco Tesla y Condensador en Cadena hasta 3 objetivos distintos).
 * - Cambio de diseño en vivo, regreso a Modo Clásico y reinicio/limpieza total sin residuos.
 */

import {
  MECA_GLOBAL_MAX_SPEED_MULTIPLIER,
  getMecaComponent,
} from '../../../shared/config/MecaCatalogConfig';
import {
  DAMAGE_CARRY_SCALE,
  MecaWeaponCarryStore,
} from '../../../shared/meca/MecaDamageMath';
import {
  checkCircleCollision,
  computeMuzzleWorldPosition,
} from '../../../shared/meca/MecaGeometryResolver';
import {
  NEUTRAL_COSMETIC_MODIFIERS,
  resolveMecaCombatProfile,
} from '../../../shared/meca/MecaStatResolver';
import type {
  AccountMecaState,
  MecaCosmeticModifiersInput,
  MecaPresetRecord,
  MecaResolvedCombatProfile,
  MecaResolvedSubsystemEntry,
  MecaResolvedWeaponEntry,
  MecaTemporalModifiers,
} from '../../../shared/meca/MecaTypes';
import type {
  EvolutionDefinitionSpec,
  ProjectileConfigSpec,
  Vector2D,
} from '../../../shared/types/SimulationTypes';

export type MecaSubsystemTargetKind = 'ENEMY' | 'BOSS' | 'POLYGON';

export interface MecaCombatTargetCandidate {
  readonly id: string;
  readonly kind: MecaSubsystemTargetKind;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly isInsideSafeZone?: boolean;
}

export interface MecaSpawnedPrimaryProjectile {
  readonly slotId: string;
  readonly componentId: string;
  readonly muzzlePosition: Vector2D;
  readonly directionAngleRad: number;
  readonly damage: number;
  readonly projectileSpec: ProjectileConfigSpec;
}

export interface MecaWeaponActivationCommand {
  readonly slotId: string;
  readonly componentId: string;
  readonly weaponName: string;
  readonly muzzlePosition: Vector2D;
  readonly barrelRecoilPx: number;
  readonly recoilImpulse: number;
  readonly heatPerFireEvent: number;
  readonly totalActivationDamage: number;
  readonly rawActivationDamage: number;
  readonly shotIndexUsed: number;
  readonly remainingCarryScaled: number;
  readonly projectiles: readonly MecaSpawnedPrimaryProjectile[];
}

export interface MecaTurretEntityState {
  readonly entityId: string;
  readonly slotId: string;
  readonly componentId: string;
  readonly isOrbitalDrone: boolean;
  readonly orbitIndex: number;
  readonly orbitCount: number;
  x: number;
  y: number;
  aimAngleRad: number;
  targetId: string | null;
}

export interface MecaHomingMissileEntityState {
  readonly missileId: string;
  readonly slotId: string;
  readonly componentId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angleRad: number;
  readonly speedPxPerSec: number;
  readonly turnRateRadPerSec: number;
  readonly radiusPx: number;
  readonly damage: number;
  remainingLifetimeMs: number;
  targetId: string | null;
  readonly colorHex: number;
}

export interface MecaElectricArcVfxEvent {
  readonly arcId: string;
  readonly slotId: string;
  readonly componentId: string;
  readonly segments: readonly { readonly from: Vector2D; readonly to: Vector2D }[];
  readonly colorHex: number;
  readonly createdAtMs: number;
  readonly durationMs: number;
}

export interface MecaTurretBeamVfxEvent {
  readonly beamId: string;
  readonly slotId: string;
  readonly componentId: string;
  readonly from: Vector2D;
  readonly to: Vector2D;
  readonly colorHex: number;
  readonly createdAtMs: number;
  readonly durationMs: number;
}

export interface MecaSubsystemDamageHit {
  readonly hitKey: string;
  readonly sourceKind: 'AUTO_TURRET' | 'HOMING_MISSILE' | 'ELECTRIC_ARC';
  readonly slotId: string;
  readonly componentId: string;
  readonly targetId: string;
  readonly targetKind: MecaSubsystemTargetKind;
  readonly damage: number;
  readonly impactPosition: Vector2D;
  readonly hitAngleRad: number;
  readonly colorHex: number;
}

export interface MecaSubsystemStepOutput {
  readonly damageHits: readonly MecaSubsystemDamageHit[];
  readonly turretBeams: readonly MecaTurretBeamVfxEvent[];
  readonly electricArcs: readonly MecaElectricArcVfxEvent[];
  readonly missilesLaunched: number;
  readonly missilesExplodedPositions: readonly {
    readonly x: number;
    readonly y: number;
    readonly colorHex: number;
  }[];
}

export interface MecaOfflineCombatConfigSnapshot {
  readonly evolution: EvolutionDefinitionSpec;
  readonly preset: MecaPresetRecord | null;
  readonly cosmetics: MecaCosmeticModifiersInput;
  readonly temporal: MecaTemporalModifiers;
  readonly ownedChassisIds?: readonly string[];
  readonly ownedComponentIds?: readonly string[];
  readonly enforceOwnership?: boolean;
}

const OFFLINE_PLAYER_CARRY_KEY = 'offline-local-player';
const MISSILE_DEFAULT_SPEED_PX_PER_SEC = 470;
const MISSILE_DEFAULT_TURN_RATE_RAD_PER_SEC = 5.4;
const MISSILE_DEFAULT_RADIUS_PX = 6;
const MISSILE_DEFAULT_LIFETIME_MS = 2800;
const ORBITAL_DRONE_ANGULAR_SPEED_RAD_PER_SEC = 1.95;

function normalizeAngleDelta(targetRad: number, currentRad: number): number {
  let diff = targetRad - currentRad;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

/**
 * Resuelve el preset equipado actual a partir del `AccountMecaState` (invitado o cuenta).
 */
export function resolveEquippedPresetFromAccountState(
  state: AccountMecaState | null | undefined
): MecaPresetRecord | null {
  if (!state || !state.equippedPresetId) return null;
  return state.presets.find((p) => p.id === state.equippedPresetId) ?? null;
}

export class MecaOfflineCombatEngine {
  private readonly carryStore = new MecaWeaponCarryStore();
  private readonly weaponLastFireAtMs = new Map<string, number>();
  private readonly subsystemNextReadyAtMs = new Map<string, number>();
  private readonly turretDroneFireCursor = new Map<string, number>();

  private activeProfile: MecaResolvedCombatProfile;
  private activeConfig: MecaOfflineCombatConfigSnapshot;
  private activePresetSignature: string = 'CLASSIC';

  private turrets: MecaTurretEntityState[] = [];
  private missiles: MecaHomingMissileEntityState[] = [];
  private orbitPhaseRad: number = 0;

  private entitySequence: number = 0;
  private totalMecaShotsTriggered: number = 0;

  constructor(
    initialEvolution: EvolutionDefinitionSpec,
    initialCosmetics: MecaCosmeticModifiersInput = NEUTRAL_COSMETIC_MODIFIERS
  ) {
    this.activeConfig = {
      evolution: initialEvolution,
      preset: null,
      cosmetics: initialCosmetics,
      temporal: {},
    };
    this.activeProfile = resolveMecaCombatProfile({
      evolution: initialEvolution,
      preset: null,
      gameMode: 'SURVIVAL_OFFLINE',
      cosmetics: initialCosmetics,
      temporal: {},
    });
  }

  public getProfile(): MecaResolvedCombatProfile {
    return this.activeProfile;
  }

  public isMecaActive(): boolean {
    return this.activeProfile.mecaActive;
  }

  public isMecaWeaponOverrideActive(): boolean {
    return (
      this.activeProfile.mecaActive &&
      this.activeProfile.weaponMode === 'MECA_OVERRIDE' &&
      this.activeProfile.mecaWeapons.length > 0
    );
  }

  public getDamageCarryScale(): number {
    return DAMAGE_CARRY_SCALE;
  }

  public getWeaponCarryState(slotId: string) {
    return this.carryStore.getSlotState(OFFLINE_PLAYER_CARRY_KEY, slotId);
  }

  public getMecaShotsTriggeredCount(): number {
    return this.totalMecaShotsTriggered;
  }

  public getActiveTurrets(): readonly MecaTurretEntityState[] {
    return this.turrets;
  }

  public getActiveMissiles(): readonly MecaHomingMissileEntityState[] {
    return this.missiles;
  }

  /**
   * Calcula la velocidad efectiva final respetando el tope global 1.78x respecto a la evolución base.
   */
  public getEffectiveMaxSpeedCapPxPerSec(): number {
    return (
      this.activeConfig.evolution.movement.maxSpeed *
      MECA_GLOBAL_MAX_SPEED_MULTIPLIER
    );
  }

  /**
   * Re-resuelve la configuración completa de combate MECA.
   * Si cambia el preset (o sus ranuras) o se vuelve a Modo Clásico:
   * - Limpia entidades autónomas (misiles y torretas previas).
   * - Sincroniza/reinicia los acumuladores de daño fraccionario sin conceder daño gratuito.
   * - Reconstruye torretas/drones según el nuevo perfil.
   */
  public applyConfiguration(
    config: MecaOfflineCombatConfigSnapshot,
    playerPosition: Vector2D = { x: 0, y: 0 },
    currentTimeMs: number = 0
  ): {
    readonly profile: MecaResolvedCombatProfile;
    readonly presetChanged: boolean;
  } {
    const nextProfile = resolveMecaCombatProfile({
      evolution: config.evolution,
      preset: config.preset,
      gameMode: 'SURVIVAL_OFFLINE',
      cosmetics: config.cosmetics,
      temporal: config.temporal,
      ownership:
        config.enforceOwnership !== undefined
          ? {
              enforceOwnership: config.enforceOwnership,
              ownedChassisIds: config.ownedChassisIds,
              ownedComponentIds: config.ownedComponentIds,
            }
          : undefined,
    });

    const nextSignature = this.buildPresetSignature(nextProfile, config.preset);
    const presetChanged = nextSignature !== this.activePresetSignature;

    this.activeConfig = { ...config };
    this.activeProfile = nextProfile;

    if (presetChanged) {
      this.activePresetSignature = nextSignature;
      this.clearTransientCombatEntities();
      this.weaponLastFireAtMs.clear();
      this.subsystemNextReadyAtMs.clear();
      this.turretDroneFireCursor.clear();

      if (nextProfile.mecaActive && nextProfile.weaponMode === 'MECA_OVERRIDE') {
        const activeWeaponBySlot = new Map<string, string>();
        for (const weapon of nextProfile.mecaWeapons) {
          activeWeaponBySlot.set(weapon.slotId, weapon.componentId);
        }
        this.carryStore.syncPlayerWeapons(
          OFFLINE_PLAYER_CARRY_KEY,
          activeWeaponBySlot
        );
      } else {
        this.carryStore.resetPlayer(OFFLINE_PLAYER_CARRY_KEY);
      }

      this.rebuildTurretEntities(playerPosition, currentTimeMs);
    }

    return {
      profile: nextProfile,
      presetChanged,
    };
  }

  /**
   * Actualiza únicamente los modificadores temporales (habilidad [ESPACIO], auxiliares [1/2], orbes)
   * preservando acumuladores de daño fraccionario, cooldowns y entidades autónomas activas.
   */
  public updateTemporalModifiers(
    temporal: MecaTemporalModifiers
  ): MecaResolvedCombatProfile {
    this.activeConfig = {
      ...this.activeConfig,
      temporal,
    };
    this.activeProfile = resolveMecaCombatProfile({
      evolution: this.activeConfig.evolution,
      preset: this.activeConfig.preset,
      gameMode: 'SURVIVAL_OFFLINE',
      cosmetics: this.activeConfig.cosmetics,
      temporal,
      ownership:
        this.activeConfig.enforceOwnership !== undefined
          ? {
              enforceOwnership: this.activeConfig.enforceOwnership,
              ownedChassisIds: this.activeConfig.ownedChassisIds,
              ownedComponentIds: this.activeConfig.ownedComponentIds,
            }
          : undefined,
    });
    return this.activeProfile;
  }

  /**
   * Indica si al menos un arma principal MECA está lista para disparar.
   */
  public isAnyMecaWeaponReady(currentTimeMs: number): boolean {
    if (!this.isMecaWeaponOverrideActive()) return false;
    for (const weapon of this.activeProfile.mecaWeapons) {
      const lastFired = this.weaponLastFireAtMs.get(weapon.slotId) ?? -Infinity;
      if (currentTimeMs - lastFired >= weapon.finalCooldownMs) {
        return true;
      }
    }
    return false;
  }

  /**
   * Evalúa el disparo de armas principales MECA (`weaponMode === 'MECA_OVERRIDE'`).
   * - Respeta cadencia final por slot (`finalCooldownMs`).
   * - Consume el acumulador determinista de fracciones `DAMAGE_CARRY_SCALE = 1_000_000`
   *   por `(playerKey, slotId)` y reparte el daño entero entre `projectilesPerShot` proyectiles.
   * - Emite `heatPerFireEvent` UNA SOLA VEZ por activación del arma.
   */
  public stepPrimaryMecaWeapons(params: {
    readonly isFirePressed: boolean;
    readonly canFireThermally: boolean;
    readonly playerPosition: Vector2D;
    readonly aimAngleRad: number;
    readonly currentTimeMs: number;
  }): readonly MecaWeaponActivationCommand[] {
    if (
      !this.isMecaWeaponOverrideActive() ||
      !params.isFirePressed ||
      !params.canFireThermally
    ) {
      return [];
    }

    const activations: MecaWeaponActivationCommand[] = [];
    for (const weapon of this.activeProfile.mecaWeapons) {
      const lastFired = this.weaponLastFireAtMs.get(weapon.slotId) ?? -Infinity;
      if (params.currentTimeMs - lastFired < weapon.finalCooldownMs) {
        continue;
      }

      this.weaponLastFireAtMs.set(weapon.slotId, params.currentTimeMs);
      this.totalMecaShotsTriggered += 1;

      const activation = this.carryStore.consumeActivation(
        OFFLINE_PLAYER_CARRY_KEY,
        weapon.slotId,
        weapon.componentId,
        weapon.rawActivationDamage,
        weapon.projectilesPerShot
      );

      const muzzlePos = computeMuzzleWorldPosition(
        params.playerPosition,
        params.aimAngleRad,
        weapon.mount
      );

      const projectiles = this.buildActivationProjectiles(
        weapon,
        muzzlePos,
        params.aimAngleRad + weapon.mount.angleOffsetRad,
        activation.perProjectileDamages
      );

      const comp = getMecaComponent(weapon.componentId);
      const recoilImpulse = comp?.weaponSpec
        ? Math.min(28, Math.round(comp.weaponSpec.recoilDistancePx * 1.4))
        : 8;

      activations.push({
        slotId: weapon.slotId,
        componentId: weapon.componentId,
        weaponName: weapon.name,
        muzzlePosition: muzzlePos,
        barrelRecoilPx: weapon.mount.recoilDistance,
        recoilImpulse,
        heatPerFireEvent: weapon.heatPerFireEvent,
        totalActivationDamage: activation.totalActivationDamage,
        rawActivationDamage: weapon.rawActivationDamage,
        shotIndexUsed: activation.shotIndexUsed,
        remainingCarryScaled: activation.remainingCarryScaled,
        projectiles,
      });
    }

    return activations;
  }

  /**
   * Simula un tick de subsistemas autónomos MECA:
   * - Torretas automáticas (`AUTO_TURRET`): rotación, seguimiento, órbita de drones y disparo.
   * - Misiles teledirigidos (`HOMING_MISSILE`): lanzamiento periódico, guía y colisión única.
   * - Sistemas eléctricos (`ELECTRIC_ARC`): descarga Tesla (1 objetivo) o en cadena (hasta 3).
   *
   * Respeta estrictamente:
   * - Zona Segura (no dispara desde Zona Segura ni contra objetivos en Zona Segura).
   * - Estado derrotado / pausado / Modo Clásico (cero activaciones).
   * - Topes `maxActiveEntities` definidos en el catálogo.
   */
  public stepAutonomousSubsystems(params: {
    readonly deltaMs: number;
    readonly currentTimeMs: number;
    readonly playerPosition: Vector2D;
    readonly hullRotationRad: number;
    readonly isPlayerDefeated: boolean;
    readonly isPlayerInsideSafeZone: boolean;
    readonly isPaused: boolean;
    readonly targets: readonly MecaCombatTargetCandidate[];
    readonly arenaWidth: number;
    readonly arenaHeight: number;
    readonly isPointInsideSafeZone?: (pt: Vector2D) => boolean;
  }): MecaSubsystemStepOutput {
    const damageHits: MecaSubsystemDamageHit[] = [];
    const turretBeams: MecaTurretBeamVfxEvent[] = [];
    const electricArcs: MecaElectricArcVfxEvent[] = [];
    const missilesExplodedPositions: {
      readonly x: number;
      readonly y: number;
      readonly colorHex: number;
    }[] = [];
    let missilesLaunched = 0;

    if (!this.activeProfile.mecaActive) {
      if (this.turrets.length > 0 || this.missiles.length > 0) {
        this.clearTransientCombatEntities();
      }
      return {
        damageHits,
        turretBeams,
        electricArcs,
        missilesLaunched,
        missilesExplodedPositions,
      };
    }

    const safeDeltaMs = Math.max(0, Math.min(100, params.deltaMs));
    const dtSec = safeDeltaMs / 1000;
    this.orbitPhaseRad =
      (this.orbitPhaseRad + ORBITAL_DRONE_ANGULAR_SPEED_RAD_PER_SEC * dtSec) %
      (Math.PI * 2);

    const validTargets = params.targets.filter((t) => !t.isInsideSafeZone);
    const canEngage =
      !params.isPlayerDefeated &&
      !params.isPaused &&
      !params.isPlayerInsideSafeZone;

    // 1. Actualizar posición y orientación de torretas/drones activos (incluso en Zona Segura, sin disparar)
    this.updateTurretEntityTransforms(
      params.playerPosition,
      params.hullRotationRad,
      canEngage ? validTargets : []
    );

    // 2. Actualizar misiles teledirigidos ya en vuelo (colisión única, expiración, límites y Zona Segura)
    this.stepActiveHomingMissiles(
      safeDeltaMs,
      params.currentTimeMs,
      validTargets,
      params.arenaWidth,
      params.arenaHeight,
      params.isPointInsideSafeZone,
      damageHits,
      missilesExplodedPositions
    );

    // 3. Evaluar activaciones de subsistemas si el jugador puede combatir
    if (canEngage && validTargets.length > 0) {
      for (const subsystem of this.activeProfile.activeSubsystems) {
        if (subsystem.baseDamagePerHit <= 0 || subsystem.cooldownMs <= 0) {
          continue;
        }
        const nextReadyAt =
          this.subsystemNextReadyAtMs.get(subsystem.slotId) ?? 0;
        if (params.currentTimeMs < nextReadyAt) {
          continue;
        }

        if (subsystem.kind === 'AUTO_TURRET') {
          const fired = this.tryFireAutoTurretSubsystem(
            subsystem,
            validTargets,
            params.currentTimeMs,
            damageHits,
            turretBeams
          );
          if (fired) {
            this.subsystemNextReadyAtMs.set(
              subsystem.slotId,
              params.currentTimeMs + subsystem.cooldownMs
            );
          }
        } else if (subsystem.kind === 'HOMING_MISSILE') {
          const launched = this.tryLaunchHomingMissileSubsystem(
            subsystem,
            params.playerPosition,
            params.hullRotationRad,
            validTargets,
            params.currentTimeMs
          );
          if (launched > 0) {
            missilesLaunched += launched;
            this.subsystemNextReadyAtMs.set(
              subsystem.slotId,
              params.currentTimeMs + subsystem.cooldownMs
            );
          }
        } else if (subsystem.kind === 'ELECTRIC_ARC') {
          const discharged = this.tryTriggerElectricArcSubsystem(
            subsystem,
            params.playerPosition,
            validTargets,
            params.currentTimeMs,
            damageHits,
            electricArcs
          );
          if (discharged) {
            this.subsystemNextReadyAtMs.set(
              subsystem.slotId,
              params.currentTimeMs + subsystem.cooldownMs
            );
          }
        }
      }
    }

    return {
      damageHits,
      turretBeams,
      electricArcs,
      missilesLaunched,
      missilesExplodedPositions,
    };
  }

  /**
   * Limpia por completo las entidades activas, acumuladores y cooldowns (cambio de partida, derrota o cierre).
   * Reiniciar el acumulador solo descarta la fracción pendiente < 1 y nunca concede daño gratuito.
   */
  public resetForNewMatchOrCleanup(): void {
    this.clearTransientCombatEntities();
    this.carryStore.clearAll();
    this.weaponLastFireAtMs.clear();
    this.subsystemNextReadyAtMs.clear();
    this.turretDroneFireCursor.clear();
    this.totalMecaShotsTriggered = 0;
    this.orbitPhaseRad = 0;
  }

  public clearTransientCombatEntities(): void {
    this.turrets = [];
    this.missiles = [];
  }

  private buildPresetSignature(
    profile: MecaResolvedCombatProfile,
    preset: MecaPresetRecord | null
  ): string {
    if (!profile.mecaActive || !preset) return 'CLASSIC';
    const slotsSig = preset.slots
      .map((s) => `${s.slotId}=${s.componentId}`)
      .sort()
      .join('|');
    return `${preset.id}::${preset.chassisId}::${slotsSig}`;
  }

  private buildActivationProjectiles(
    weapon: MecaResolvedWeaponEntry,
    muzzlePos: Vector2D,
    centerAngleRad: number,
    perProjectileDamages: readonly number[]
  ): readonly MecaSpawnedPrimaryProjectile[] {
    const count = perProjectileDamages.length;
    const result: MecaSpawnedPrimaryProjectile[] = [];
    for (let i = 0; i < count; i += 1) {
      let angleOffset = 0;
      if (count > 1 && weapon.spreadAngleRad > 0) {
        const normalized = i / (count - 1) - 0.5; // [-0.5, +0.5] simétrico
        angleOffset = normalized * weapon.spreadAngleRad;
      }
      const damage = perProjectileDamages[i];
      result.push({
        slotId: weapon.slotId,
        componentId: weapon.componentId,
        muzzlePosition: { x: muzzlePos.x, y: muzzlePos.y },
        directionAngleRad: centerAngleRad + angleOffset,
        damage,
        projectileSpec: {
          ...weapon.projectileSpec,
          damage,
        },
      });
    }
    return result;
  }

  private rebuildTurretEntities(
    playerPosition: Vector2D,
    _currentTimeMs: number
  ): void {
    this.turrets = [];
    if (!this.activeProfile.mecaActive) return;

    const turretSubsystems = this.activeProfile.activeSubsystems.filter(
      (s) => s.kind === 'AUTO_TURRET'
    );
    for (const sub of turretSubsystems) {
      const entityCount = Math.max(1, sub.maxActiveEntities);
      const isOrbitalDrone =
        sub.componentId === 'comp-turret-orbital-drone' || entityCount > 1;
      for (let i = 0; i < entityCount; i += 1) {
        this.entitySequence += 1;
        this.turrets.push({
          entityId: `meca-turret-${sub.slotId}-${i}-${this.entitySequence}`,
          slotId: sub.slotId,
          componentId: sub.componentId,
          isOrbitalDrone,
          orbitIndex: i,
          orbitCount: entityCount,
          x: playerPosition.x,
          y: playerPosition.y,
          aimAngleRad: 0,
          targetId: null,
        });
      }
    }
  }

  private updateTurretEntityTransforms(
    playerPosition: Vector2D,
    hullRotationRad: number,
    validTargets: readonly MecaCombatTargetCandidate[]
  ): void {
    const hullR = this.activeProfile.geometry.hullRadiusPx;
    const cosH = Math.cos(hullRotationRad);
    const sinH = Math.sin(hullRotationRad);

    for (const turret of this.turrets) {
      const sub = this.activeProfile.activeSubsystems.find(
        (s) => s.slotId === turret.slotId && s.kind === 'AUTO_TURRET'
      );
      if (!sub) continue;

      if (turret.isOrbitalDrone) {
        const orbitRadius = hullR + 26;
        const angle =
          this.orbitPhaseRad +
          (turret.orbitIndex * Math.PI * 2) / Math.max(1, turret.orbitCount);
        turret.x = playerPosition.x + Math.cos(angle) * orbitRadius;
        turret.y = playerPosition.y + Math.sin(angle) * orbitRadius;
      } else {
        const slotMount = this.activeProfile.geometry.slotMounts.find(
          (m) => m.slotId === turret.slotId
        );
        const localX = slotMount ? slotMount.offsetX : 0;
        const localY = slotMount ? slotMount.offsetY : 0;
        turret.x = playerPosition.x + localX * cosH - localY * sinH;
        turret.y = playerPosition.y + localX * sinH + localY * cosH;
      }

      const nearest = this.selectPriorityTargetInRange(
        { x: turret.x, y: turret.y },
        sub.rangePx,
        validTargets
      );
      if (nearest) {
        turret.targetId = nearest.id;
        turret.aimAngleRad = Math.atan2(
          nearest.y - turret.y,
          nearest.x - turret.x
        );
      } else {
        turret.targetId = null;
        turret.aimAngleRad = hullRotationRad;
      }
    }
  }

  private tryFireAutoTurretSubsystem(
    subsystem: MecaResolvedSubsystemEntry,
    validTargets: readonly MecaCombatTargetCandidate[],
    currentTimeMs: number,
    outHits: MecaSubsystemDamageHit[],
    outBeams: MecaTurretBeamVfxEvent[]
  ): boolean {
    const slotTurrets = this.turrets.filter(
      (t) => t.slotId === subsystem.slotId
    );
    if (slotTurrets.length === 0) return false;

    // Respetar hitsPerActivation (=1) y alternar entre drones orbitales para no exceder el presupuesto de DPS
    const cursor = this.turretDroneFireCursor.get(subsystem.slotId) ?? 0;
    const totalEntities = slotTurrets.length;

    for (let attempt = 0; attempt < totalEntities; attempt += 1) {
      const idx = (cursor + attempt) % totalEntities;
      const shooter = slotTurrets[idx];
      const target = this.selectPriorityTargetInRange(
        { x: shooter.x, y: shooter.y },
        subsystem.rangePx,
        validTargets
      );
      if (!target) continue;

      shooter.targetId = target.id;
      shooter.aimAngleRad = Math.atan2(
        target.y - shooter.y,
        target.x - shooter.x
      );
      this.turretDroneFireCursor.set(
        subsystem.slotId,
        (idx + 1) % totalEntities
      );

      this.entitySequence += 1;
      const colorHex = shooter.isOrbitalDrone ? 0xd8b4fe : 0x34d399;
      const hitKey = `meca-turret-hit-${subsystem.slotId}-${this.entitySequence}`;
      outHits.push({
        hitKey,
        sourceKind: 'AUTO_TURRET',
        slotId: subsystem.slotId,
        componentId: subsystem.componentId,
        targetId: target.id,
        targetKind: target.kind,
        damage: subsystem.baseDamagePerHit,
        impactPosition: { x: target.x, y: target.y },
        hitAngleRad: shooter.aimAngleRad,
        colorHex,
      });
      outBeams.push({
        beamId: `meca-beam-${this.entitySequence}`,
        slotId: subsystem.slotId,
        componentId: subsystem.componentId,
        from: { x: shooter.x, y: shooter.y },
        to: { x: target.x, y: target.y },
        colorHex,
        createdAtMs: currentTimeMs,
        durationMs: 145,
      });
      return true;
    }

    return false;
  }

  private tryLaunchHomingMissileSubsystem(
    subsystem: MecaResolvedSubsystemEntry,
    playerPosition: Vector2D,
    hullRotationRad: number,
    validTargets: readonly MecaCombatTargetCandidate[],
    _currentTimeMs: number
  ): number {
    const activeForSlot = this.missiles.filter(
      (m) => m.slotId === subsystem.slotId
    ).length;
    const availableCapacity = Math.max(
      0,
      subsystem.maxActiveEntities - activeForSlot
    );
    if (availableCapacity <= 0) return 0;

    const primaryTarget = this.selectPriorityTargetInRange(
      playerPosition,
      subsystem.rangePx,
      validTargets
    );
    if (!primaryTarget) return 0;

    const launchCount = Math.min(subsystem.hitsPerActivation, availableCapacity);
    const slotMount = this.activeProfile.geometry.slotMounts.find(
      (m) => m.slotId === subsystem.slotId
    );
    const cosH = Math.cos(hullRotationRad);
    const sinH = Math.sin(hullRotationRad);
    const baseOriginX = slotMount
      ? playerPosition.x + slotMount.offsetX * cosH - slotMount.offsetY * sinH
      : playerPosition.x;
    const baseOriginY = slotMount
      ? playerPosition.y + slotMount.offsetX * sinH + slotMount.offsetY * cosH
      : playerPosition.y;

    const baseAngle = Math.atan2(
      primaryTarget.y - baseOriginY,
      primaryTarget.x - baseOriginX
    );
    const colorHex =
      subsystem.componentId === 'comp-missile-tactical-salvo'
        ? 0xf87171
        : 0xfb923c;

    // Recoger objetivos en alcance para repartir la salva si hay varios
    const inRangeTargets = this.getTargetsInRangeSorted(
      playerPosition,
      subsystem.rangePx,
      validTargets
    );

    for (let i = 0; i < launchCount; i += 1) {
      this.entitySequence += 1;
      const fanSpread = launchCount > 1 ? (i / (launchCount - 1) - 0.5) * 0.72 : 0;
      const launchAngle = baseAngle + fanSpread;
      const assignedTarget =
        inRangeTargets[i % Math.max(1, inRangeTargets.length)] ?? primaryTarget;

      this.missiles.push({
        missileId: `meca-missile-${subsystem.slotId}-${this.entitySequence}`,
        slotId: subsystem.slotId,
        componentId: subsystem.componentId,
        x: baseOriginX + Math.cos(launchAngle) * 8,
        y: baseOriginY + Math.sin(launchAngle) * 8,
        vx: Math.cos(launchAngle) * MISSILE_DEFAULT_SPEED_PX_PER_SEC,
        vy: Math.sin(launchAngle) * MISSILE_DEFAULT_SPEED_PX_PER_SEC,
        angleRad: launchAngle,
        speedPxPerSec: MISSILE_DEFAULT_SPEED_PX_PER_SEC,
        turnRateRadPerSec: MISSILE_DEFAULT_TURN_RATE_RAD_PER_SEC,
        radiusPx: MISSILE_DEFAULT_RADIUS_PX,
        damage: subsystem.baseDamagePerHit,
        remainingLifetimeMs: MISSILE_DEFAULT_LIFETIME_MS,
        targetId: assignedTarget.id,
        colorHex,
      });
    }

    return launchCount;
  }

  private stepActiveHomingMissiles(
    deltaMs: number,
    _currentTimeMs: number,
    validTargets: readonly MecaCombatTargetCandidate[],
    arenaWidth: number,
    arenaHeight: number,
    isPointInsideSafeZone: ((pt: Vector2D) => boolean) | undefined,
    outHits: MecaSubsystemDamageHit[],
    outExplosions: { readonly x: number; readonly y: number; readonly colorHex: number }[]
  ): void {
    if (this.missiles.length === 0) return;

    const dtSec = deltaMs / 1000;
    const targetById = new Map<string, MecaCombatTargetCandidate>();
    for (const t of validTargets) {
      targetById.set(t.id, t);
    }

    const survivors: MecaHomingMissileEntityState[] = [];

    for (let i = 0; i < this.missiles.length; i += 1) {
      const m = this.missiles[i];
      m.remainingLifetimeMs -= deltaMs;
      if (m.remainingLifetimeMs <= 0) {
        continue;
      }

      // Adquirir objetivo actual o re-adquirir el más cercano en alcance de seguimiento
      let target = m.targetId ? targetById.get(m.targetId) ?? null : null;
      if (!target && validTargets.length > 0) {
        target = this.selectPriorityTargetInRange(
          { x: m.x, y: m.y },
          580,
          validTargets
        );
        m.targetId = target ? target.id : null;
      }

      if (target) {
        const desiredAngle = Math.atan2(target.y - m.y, target.x - m.x);
        const angleDiff = normalizeAngleDelta(desiredAngle, m.angleRad);
        const maxTurn = m.turnRateRadPerSec * dtSec;
        const turnStep = Math.max(-maxTurn, Math.min(maxTurn, angleDiff));
        m.angleRad += turnStep;
      }

      m.vx = Math.cos(m.angleRad) * m.speedPxPerSec;
      m.vy = Math.sin(m.angleRad) * m.speedPxPerSec;
      m.x += m.vx * dtSec;
      m.y += m.vy * dtSec;

      // Fuera de arena o dentro de Zona Segura => destruir sin atravesar barrera
      if (
        m.x < 0 ||
        m.y < 0 ||
        m.x > arenaWidth ||
        m.y > arenaHeight ||
        isPointInsideSafeZone?.({ x: m.x, y: m.y })
      ) {
        continue;
      }

      // Comprobar impacto circular único (se consume inmediatamente al impactar)
      let impactedTarget: MecaCombatTargetCandidate | null = null;
      for (let tIdx = 0; tIdx < validTargets.length; tIdx += 1) {
        const candidate = validTargets[tIdx];
        if (
          checkCircleCollision(
            m.x,
            m.y,
            m.radiusPx,
            candidate.x,
            candidate.y,
            candidate.radius
          )
        ) {
          impactedTarget = candidate;
          break;
        }
      }

      if (impactedTarget) {
        outHits.push({
          hitKey: `meca-missile-hit-${m.missileId}`,
          sourceKind: 'HOMING_MISSILE',
          slotId: m.slotId,
          componentId: m.componentId,
          targetId: impactedTarget.id,
          targetKind: impactedTarget.kind,
          damage: m.damage,
          impactPosition: { x: m.x, y: m.y },
          hitAngleRad: m.angleRad,
          colorHex: m.colorHex,
        });
        outExplosions.push({
          x: m.x,
          y: m.y,
          colorHex: m.colorHex,
        });
        // Consumido: NO añadir a survivors
        continue;
      }

      survivors.push(m);
    }

    this.missiles = survivors;
  }

  private tryTriggerElectricArcSubsystem(
    subsystem: MecaResolvedSubsystemEntry,
    playerPosition: Vector2D,
    validTargets: readonly MecaCombatTargetCandidate[],
    currentTimeMs: number,
    outHits: MecaSubsystemDamageHit[],
    outArcs: MecaElectricArcVfxEvent[]
  ): boolean {
    const maxTargets = Math.max(1, subsystem.hitsPerActivation);
    const firstTarget = this.selectPriorityTargetInRange(
      playerPosition,
      subsystem.rangePx,
      validTargets
    );
    if (!firstTarget) return false;

    const chosen: MecaCombatTargetCandidate[] = [firstTarget];
    const visitedIds = new Set<string>([firstTarget.id]);
    const chainHopRangePx = Math.max(150, Math.round(subsystem.rangePx * 0.72));

    // Cadena eléctrica determinista a objetivos distintos adicionales (ej. Condensador en Cadena: hasta 3)
    while (chosen.length < maxTargets) {
      const anchor = chosen[chosen.length - 1];
      let nextCandidate: MecaCombatTargetCandidate | null = null;
      let bestDistSq = chainHopRangePx * chainHopRangePx;

      for (const candidate of validTargets) {
        if (visitedIds.has(candidate.id)) continue;
        const dx = candidate.x - anchor.x;
        const dy = candidate.y - anchor.y;
        const distSq = dx * dx + dy * dy;
        if (distSq <= bestDistSq) {
          bestDistSq = distSq;
          nextCandidate = candidate;
        }
      }

      if (!nextCandidate) break;
      visitedIds.add(nextCandidate.id);
      chosen.push(nextCandidate);
    }

    this.entitySequence += 1;
    const arcBatchId = this.entitySequence;
    const colorHex =
      subsystem.componentId === 'comp-electric-chain-capacitor'
        ? 0xa5b4fc
        : 0x22d3ee;

    const segments: { readonly from: Vector2D; readonly to: Vector2D }[] = [];
    let prevPoint: Vector2D = { x: playerPosition.x, y: playerPosition.y };

    for (let i = 0; i < chosen.length; i += 1) {
      const target = chosen[i];
      segments.push({
        from: prevPoint,
        to: { x: target.x, y: target.y },
      });
      outHits.push({
        hitKey: `meca-arc-${subsystem.slotId}-${arcBatchId}-${i}`,
        sourceKind: 'ELECTRIC_ARC',
        slotId: subsystem.slotId,
        componentId: subsystem.componentId,
        targetId: target.id,
        targetKind: target.kind,
        damage: subsystem.baseDamagePerHit,
        impactPosition: { x: target.x, y: target.y },
        hitAngleRad: Math.atan2(
          target.y - prevPoint.y,
          target.x - prevPoint.x
        ),
        colorHex,
      });
      prevPoint = { x: target.x, y: target.y };
    }

    outArcs.push({
      arcId: `meca-arc-vfx-${arcBatchId}`,
      slotId: subsystem.slotId,
      componentId: subsystem.componentId,
      segments,
      colorHex,
      createdAtMs: currentTimeMs,
      durationMs: 210,
    });

    return true;
  }

  private getTargetsInRangeSorted(
    origin: Vector2D,
    rangePx: number,
    validTargets: readonly MecaCombatTargetCandidate[]
  ): MecaCombatTargetCandidate[] {
    const hits: { target: MecaCombatTargetCandidate; priority: number; distSq: number }[] = [];
    for (const target of validTargets) {
      const dx = target.x - origin.x;
      const dy = target.y - origin.y;
      const maxReach = rangePx + target.radius;
      const distSq = dx * dx + dy * dy;
      if (distSq <= maxReach * maxReach) {
        // Priorizar enemigos y jefes hostiles sobre polígonos pasivos
        const priority =
          target.kind === 'BOSS' ? 0 : target.kind === 'ENEMY' ? 1 : 2;
        hits.push({ target, priority, distSq });
      }
    }
    hits.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      if (a.distSq !== b.distSq) return a.distSq - b.distSq;
      return a.target.id.localeCompare(b.target.id);
    });
    return hits.map((h) => h.target);
  }

  private selectPriorityTargetInRange(
    origin: Vector2D,
    rangePx: number,
    validTargets: readonly MecaCombatTargetCandidate[]
  ): MecaCombatTargetCandidate | null {
    const sorted = this.getTargetsInRangeSorted(origin, rangePx, validTargets);
    return sorted.length > 0 ? sorted[0] : null;
  }
}
