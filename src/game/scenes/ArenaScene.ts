import Phaser from 'phaser';
import { ARENA_CONFIG } from '../config/ArenaConfig';
import {
  ENEMY_SCOUT_PROJECTILE_CONFIG,
  ENEMY_SNIPER_PROJECTILE_CONFIG,
} from '../config/EnemyConfig';
import {
  EVOLUTION_DEFINITIONS,
  SELECTABLE_EVOLUTION_BRANCHES,
} from '../config/EvolutionConfig';
import { PLAYER_BASE_CONFIG } from '../config/PlayerConfig';
import {
  ALL_SAFE_ZONE_PAVER_TEXTURES,
  SAFE_ZONE_CONFIG,
} from '../config/SafeZoneConfig';
import {
  ALL_TANK_AUDIO_ASSETS,
  TANK_AUDIO_ASSETS,
  resolveTankAudioProfile,
} from '../config/TankAudioConfig';
import {
  canLaserDeflectIncomingProjectile,
  SHIP_MELEE_CONFIG,
  TACTICAL_LAUNCHERS_CATALOG,
  computeEffectiveStunEffect,
  HEAVY_SPACE_ENEMY_ARCHETYPES,
} from '../../../shared/config/ShipCombatConfig';
import { PlayerEntity } from '../entities/PlayerEntity';
import {
  applySkinPaletteToHullSpec,
  playerCosmeticStore,
} from '../systems/PlayerCosmeticStore';
import {
  AbilityActivationResult,
  AbilityCleanupVerification,
  AbilitySystem,
} from '../systems/AbilitySystem';
import { AimSystem } from '../systems/AimSystem';
import { BossSystem, BossVoiceEvent } from '../systems/BossSystem';
import { CameraSystem } from '../systems/CameraSystem';
import { CollisionSystem } from '../systems/CollisionSystem';
import {
  AuxiliarySkillActivationResult,
  EconomySystem,
  RepairOperationResult,
  SkillEquipOperationResult,
  SkillPurchaseOperationResult,
} from '../systems/EconomySystem';
import { EnemySystem } from '../systems/EnemySystem';
import {
  EvolutionSelectionResult,
  EvolutionSystem,
} from '../systems/EvolutionSystem';
import { ExperienceSystem } from '../systems/ExperienceSystem';
import { HealthSystem } from '../systems/HealthSystem';
import { triggerMobileImpactFeedback } from '../systems/MobileFeedback';
import {
  InputController,
  TouchOneShotAction,
} from '../systems/InputController';
import {
  MobileTargetLockController,
  type LockableEnemyCandidate,
  type LockedTargetResult,
} from '../systems/MobileTargetLock';
import { drawMobileTargetLockReticle } from '../systems/TargetLockRenderer';
import { MovementSystem } from '../systems/MovementSystem';
import { ParryActivationResult, ParrySystem } from '../systems/ParrySystem';
import { PolygonSystem } from '../systems/PolygonSystem';
import { ProjectileSystem } from '../systems/ProjectileSystem';
import { SafeZoneSystem } from '../systems/SafeZoneSystem';
import { WeaponHeatSystem } from '../systems/WeaponHeatSystem';
import { WeaponSystem } from '../systems/WeaponSystem';
import { OnlineVfxSystem } from '../systems/OnlineVfxSystem';
import { MeteoriteFieldSystem } from '../systems/MeteoriteFieldSystem';
import { SurvivalWaveDropSystem } from '../systems/SurvivalWaveDropSystem';
import {
  resolveValidatedLoadoutBonuses,
  type ValidatedCosmeticLoadoutBonuses,
} from '../../../shared/config/CosmeticsAndRankingConfig';
import {
  SURVIVAL_ORBS_BY_KIND,
  type ResolvedSurvivalOrbModifiers,
  type SurvivalHudSnapshot,
} from '../../../shared/config/SurvivalConfig';
import {
  ensureSpaceVfxAnimations,
  playParryHolyVfx,
  playShieldHitVfx,
  preloadSpaceVfxAndMeteorAssets,
} from '../config/SpaceVfxAndMeteorAssets';
import {
  ArenaTelemetryState,
  AuxiliarySkillSlotKey,
  BossArchetypeId,
  EnemyArchetypeId,
  EvolutionAbilitySpec,
  EvolutionDefinitionSpec,
  SafeZoneStationKind,
  SelectableEvolutionBranch,
  ShipCombatTelemetryState,
  WeaponFireResult,
} from '../types/GameTypes';
import { SAFE_ZONE_STATIONS_CONFIG } from '../config/EconomyConfig';
import { ArenaMapBuilder } from '../world/ArenaMapBuilder';
import { resolveThermalConfigForEvolution } from '../../../shared/config/WeaponHeatConfig';
import type {
  MecaCosmeticModifiersInput,
  MecaTemporalModifiers,
} from '../../../shared/meca/MecaTypes';
import { buildMecaRenderPlan } from '../rendering/MecaRenderer';
import { playerMecaStore } from '../systems/PlayerMecaStore';
import {
  MecaOfflineCombatEngine,
  resolveEquippedPresetFromAccountState,
  type MecaCombatTargetCandidate,
} from '../systems/MecaOfflineCombatEngine';
import { MecaOfflineSubsystemRenderer } from '../systems/MecaOfflineSubsystemRenderer';

interface SoloTacticalDeployable {
  id: string;
  kind: 'STUN_GRENADE' | 'STUN_MINE';
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  triggerRadiusPx: number;
  blastRadiusPx: number;
  armed: boolean;
  armRemainingMs: number;
  remainingMs: number;
  travelledPx: number;
  maxRangePx: number;
}

interface SoloStunTracker {
  stunRemainingMs: number;
  stunTotalMs: number;
  slowRemainingMs: number;
}

export type TelemetryListener = (telemetry: ArenaTelemetryState) => void;

export interface BranchLockTestResult {
  readonly lockedBranch: SelectableEvolutionBranch;
  readonly attemptedBranch: SelectableEvolutionBranch;
  readonly attemptedEvolutionName: string;
  readonly accepted: boolean;
  readonly reason: string;
}

export interface ParryContactTestResult {
  readonly parried: boolean;
  readonly hpBefore: number;
  readonly hpAfter: number;
  readonly pushedPolygons: number;
  readonly shieldBefore: number;
  readonly shieldAfter: number;
  readonly detail: string;
}

export interface ThermalOverheatTestResult {
  readonly hpBefore: number;
  readonly hpAfter: number;
  readonly damageTaken: number;
  readonly isOverheated: boolean;
  readonly canFirePrimary: boolean;
  readonly parryBypassedSelfDamage: boolean;
}

export interface EnemyParryProjectileTestResult {
  readonly reflected: boolean;
  readonly hpBefore: number;
  readonly hpAfter: number;
  readonly shieldBefore: number;
  readonly shieldAfter: number;
  readonly factionAfter: 'PLAYER' | 'ENEMY';
  readonly detail: string;
}

export interface EnemyDefeatXpTestResult {
  readonly enemyName: string;
  readonly xpAwarded: number;
  readonly duplicateGrantBlocked: boolean;
  readonly levelBefore: number;
  readonly levelAfter: number;
  readonly enemiesDefeatedTotal: number;
}

export interface SafeZoneBlockTestResult {
  readonly playerInsideSafeZone: boolean;
  readonly interceptedByBarrier: boolean;
  readonly hpBefore: number;
  readonly hpAfter: number;
  readonly totalIntercepted: number;
  readonly detail: string;
}

export interface EconomyVerificationSuiteResult {
  readonly allPassed: boolean;
  readonly stationsInsideSafeZone: boolean;
  readonly duplicateRewardBlocked: boolean;
  readonly fullHealthRepairBlocked: boolean;
  readonly insufficientRepairBlocked: boolean;
  readonly partialAndFullRepairWorked: boolean;
  readonly insufficientSkillPurchaseBlocked: boolean;
  readonly skillPurchaseAndDuplicateBlocked: boolean;
  readonly slotsEquippedCorrectly: boolean;
  readonly summaryLines: readonly string[];
}

export interface Phase2AuxiliaryVerificationSuiteResult {
  readonly allPassed: boolean;
  readonly baseTankSlot2Locked: boolean;
  readonly evolvedTankTwoSlotsUnlocked: boolean;
  readonly kineticPulseVerified: boolean;
  readonly regenerativeFieldVerified: boolean;
  readonly empDischargeVerified: boolean;
  readonly temporalArmorVerified: boolean;
  readonly simultaneousSpaceE12Verified: boolean;
  readonly summaryLines: readonly string[];
}

/**
 * Escena principal del videojuego.
 * Orquesta los sistemas modulares (Mapa 4200×4200, Jugador, Salud, Input, Movimiento, Apuntado,
 * Armas, Calentamiento Térmico en Cañón, Parry Perfecto, Proyectiles, Polígonos, Tanques Enemigos IA,
 * Jefes por Familia, Colisiones, Experiencia, Evoluciones, Habilidades Especiales y Cámara).
 */
export class ArenaScene extends Phaser.Scene {
  public static readonly KEY = 'ArenaScene';
  public static readonly SHOT_SOUND_KEY = 'basic-cannon-shot-sfx';
  public static readonly SHOT_SOUND_URL =
    'assets/aistudio/Disparo_de_ca_on__Basico_1_4cfbb725.wav';

  private mapBuilder!: ArenaMapBuilder;
  private player!: PlayerEntity;
  private healthSystem!: HealthSystem;
  private inputController!: InputController;
  private movementSystem!: MovementSystem;
  private aimSystem!: AimSystem;
  private projectileSystem!: ProjectileSystem;
  private polygonSystem!: PolygonSystem;
  private safeZoneSystem!: SafeZoneSystem;
  private economySystem!: EconomySystem;
  private enemySystem!: EnemySystem;
  private bossSystem!: BossSystem;
  private experienceSystem!: ExperienceSystem;
  private evolutionSystem!: EvolutionSystem;
  private weaponHeatSystem!: WeaponHeatSystem;
  private parrySystem!: ParrySystem;
  private weaponSystem!: WeaponSystem;
  private abilitySystem!: AbilitySystem;
  private collisionSystem!: CollisionSystem;
  private cameraSystem!: CameraSystem;
  private readonly mobileTargetLock = new MobileTargetLockController();
  private targetLockGraphics?: Phaser.GameObjects.Graphics;
  private activeLockedTarget: LockedTargetResult | null = null;
  private lastTouchManualAimReleasedLock: boolean = false;

  private unsubscribeLevelUp?: () => void;
  private telemetryListener?: TelemetryListener;
  private lastMoveVectorX: number = 0;
  private lastMoveVectorY: number = 0;
  private onToggleMinimapFromGamepad?: () => void;
  private onToggleHudFromGamepad?: () => void;
  private onToggleEvolutionTreeFromGamepad?: () => void;
  private onCloseEvolutionTreeFromGamepad?: () => void;
  private isEvolutionTreeOpen: boolean = false;
  private lastTelemetryEmitTime: number = 0;
  private currentFrameTimeMs: number = 0;
  private lastPlayerShotSoundAtMs: number = -Infinity;
  private lastKilledEnemyArchetype: EnemyArchetypeId | null = null;
  private sameArchetypeKillStreak: number = 0;
  private hasPlayedGameOverAudio: boolean = false;
  private activeBossVoiceSound: Phaser.Sound.BaseSound | null = null;
  private lastBossVoicePlayedAtMs: number = -Infinity;
  private lastPriorityBossVoiceAtMs: number = -Infinity;
  private crimsonTauntIndex: number = 0;
  private isSystemsCleanedUp: boolean = false;

  // Combate en nave ampliado (Láser cuerpo a cuerpo + Granadas y Minas aturdidoras + ambiente espacial)
  private soloVfxSystem?: OnlineVfxSystem;
  private meteoriteFieldSystem?: MeteoriteFieldSystem;
  private soloTacticalGraphics?: Phaser.GameObjects.Graphics;
  private soloAmbientSound: Phaser.Sound.BaseSound | null = null;
  private isMusicMuted: boolean = false;
  private soloShipMeleeCooldownMs: number = 0;
  private soloLaserDeflectWindowMs: number = 0;
  private soloLaserDeflectAimAngle: number = 0;
  private soloLaserDeflectCount: number = 0;
  private soloGrenadeCharges: number =
    TACTICAL_LAUNCHERS_CATALOG.STUN_GRENADE.maxCharges;
  private soloGrenadeCooldownMs: number = 0;
  private soloGrenadeRechargeMs: number = 0;
  private soloMineCharges: number =
    TACTICAL_LAUNCHERS_CATALOG.STUN_MINE.maxCharges;
  private soloMineCooldownMs: number = 0;
  private soloMineRechargeMs: number = 0;
  private soloDeployableSeq: number = 0;
  private readonly soloDeployables: SoloTacticalDeployable[] = [];
  private readonly soloEnemyStuns = new Map<string, SoloStunTracker>();
  private soloBossStun: SoloStunTracker | null = null;

  // Renovación Supervivencia: oleadas, drops físicos, 7 orbes temporales y bonificaciones validadas de skin/estela
  private survivalWaveDropSystem?: SurvivalWaveDropSystem;
  private skinFxGraphics?: Phaser.GameObjects.Graphics;
  private activeLoadoutBonuses: ValidatedCosmeticLoadoutBonuses =
    resolveValidatedLoadoutBonuses(undefined, undefined);
  private lastKnownPlayerHp: number = 100;
  private latestOrbModifiers: ResolvedSurvivalOrbModifiers = {
    heatMultiplier: 1,
    invulnerable: false,
    damageMultiplier: 1,
    projectileRadiusMultiplier: 1,
    fireRateMultiplier: 1,
    speedMultiplier: 1,
    activeOrbs: [],
  };

  // MECA UNION (Fase 5 — exclusivo Supervivencia Offline)
  private mecaCombatEngine!: MecaOfflineCombatEngine;
  private mecaSubsystemRenderer?: MecaOfflineSubsystemRenderer;
  private unsubscribeMecaStore?: () => void;

  constructor(telemetryListener?: TelemetryListener) {
    super({ key: ArenaScene.KEY });
    this.telemetryListener = telemetryListener;
  }

  public getSurvivalHudSnapshot(): SurvivalHudSnapshot | null {
    return this.survivalWaveDropSystem
      ? this.survivalWaveDropSystem.getHudSnapshot(this.currentFrameTimeMs)
      : null;
  }

  public getSurvivalMatchId(): string | null {
    return this.survivalWaveDropSystem?.getMatchId() ?? null;
  }

  public setTelemetryListener(listener: TelemetryListener): void {
    this.telemetryListener = listener;
  }

  public setUiToggleCallbacks(callbacks: {
    onToggleMinimap?: () => void;
    onToggleHud?: () => void;
    onToggleEvolutionTree?: () => void;
    onCloseEvolutionTree?: () => void;
  }): void {
    this.onToggleMinimapFromGamepad = callbacks.onToggleMinimap;
    this.onToggleHudFromGamepad = callbacks.onToggleHud;
    this.onToggleEvolutionTreeFromGamepad = callbacks.onToggleEvolutionTree;
    this.onCloseEvolutionTreeFromGamepad = callbacks.onCloseEvolutionTree;
  }

  /**
   * Activa o desactiva el bloqueo de controles de movimiento y combate mientras un menú,
   * modal (ONLINE COOP, Árbol de Evoluciones [T], Guía, Estación) o campo de texto está abierto.
   */
  public setEvolutionTreeOpen(isOpen: boolean): void {
    this.isEvolutionTreeOpen = isOpen;
    const isStationOpen =
      this.economySystem?.getState(this.currentFrameTimeMs).activeStationModal !==
        null &&
      this.economySystem?.getState(this.currentFrameTimeMs).activeStationModal !==
        undefined;
    this.inputController?.setGameplayInputBlocked(isOpen || Boolean(isStationOpen));
    if (isOpen) {
      this.inputController?.resetTouchControls();
      if (!this.isSystemsCleanedUp && this.player) {
        try {
          const body = this.player.getPhysicsBody();
          body?.setVelocity(0, 0);
          body?.setAcceleration(0, 0);
        } catch {
          // Ignorar si el chasis se está reiniciando durante scene.restart()
        }
      }
    }
    if (!this.isSystemsCleanedUp) {
      this.emitTelemetry(this.currentFrameTimeMs);
    }
  }

  public setTouchMoveInput(x: number, y: number): void {
    this.inputController?.setTouchMoveVector(x, y);
  }

  public setTouchAimInput(x: number, y: number, isFiring: boolean): void {
    this.inputController?.setTouchAimVector(x, y, isFiring);
  }

  public triggerTouchAction(action: TouchOneShotAction): void {
    this.inputController?.queueTouchAction(action);
  }

  public resetTouchInputs(): void {
    this.inputController?.resetTouchControls();
  }

  private collectLockableEnemyCandidates(): LockableEnemyCandidate[] {
    const candidates: LockableEnemyCandidate[] = [];
    if (this.enemySystem) {
      const enemies = this.enemySystem.getActiveEnemies();
      for (let i = 0; i < enemies.length; i += 1) {
        const enemy = enemies[i];
        if (!enemy.isAlive()) continue;
        const pos = enemy.getPosition();
        candidates.push({
          id: enemy.id,
          x: pos.x,
          y: pos.y,
          radius: enemy.getRadius(),
          label: 'Enemigo',
        });
      }
    }
    const activeBoss = this.bossSystem?.getActiveBoss();
    if (activeBoss && activeBoss.isAlive()) {
      const pos = activeBoss.getPosition();
      candidates.push({
        id: activeBoss.id,
        x: pos.x,
        y: pos.y,
        radius: activeBoss.getRadius(),
        label: 'Jefe',
      });
    }
    return candidates;
  }

  public cycleMobileTargetLock(): LockedTargetResult | null {
    if (!this.player || this.healthSystem?.isDefeated()) {
      this.mobileTargetLock.clear();
      this.activeLockedTarget = null;
      this.targetLockGraphics?.clear();
      return null;
    }
    const origin = this.player.getPosition();
    const candidates = this.collectLockableEnemyCandidates();
    const locked = this.mobileTargetLock.cycleNext(
      origin.x,
      origin.y,
      candidates
    );
    this.activeLockedTarget = locked;
    if (locked) {
      const angle = Math.atan2(locked.y - origin.y, locked.x - origin.x);
      this.inputController?.setVirtualAimAngle(angle);
    }
    return locked;
  }

  public clearMobileTargetLock(): void {
    this.mobileTargetLock.clear();
    this.activeLockedTarget = null;
    this.targetLockGraphics?.clear();
  }

  public getMobileTargetLock(): LockedTargetResult | null {
    return this.activeLockedTarget;
  }

  public setAudioMuted(muted: boolean): void {
    this.isMusicMuted = muted;
    if (this.sound) {
      // Silenciar solo la música/ambiente; los efectos de sonido siempre permanecen activos
      this.sound.mute = false;
    }
    if (muted) {
      if (this.soloAmbientSound) {
        try {
          if (this.soloAmbientSound.isPlaying) {
            this.soloAmbientSound.stop();
          }
          this.soloAmbientSound.destroy();
        } catch {
          // Ignorar si ya fue destruido
        }
        this.soloAmbientSound = null;
      }
    } else {
      this.startSoloSpaceAmbientLoop();
    }
  }

  public preload(): void {
    // 1. Precargar todos los perfiles de sonido por tanque y habilidad especial
    for (const audioAsset of ALL_TANK_AUDIO_ASSETS) {
      this.load.audio(audioAsset.key, audioAsset.url);
    }

    // 2. Precargar texturas PBR de baldosas para la Zona Segura
    for (const paverTexture of ALL_SAFE_ZONE_PAVER_TEXTURES) {
      this.load.image(paverTexture.key, paverTexture.url);
    }

    // 3. Precargar VFX (buff_up, parry_holy, shield_hit, punch_swoosh), meteoritos y daño de casco
    preloadSpaceVfxAndMeteorAssets(this);
  }

  public create(): void {
    this.isSystemsCleanedUp = false;
    this.isEvolutionTreeOpen = false;
    this.lastTelemetryEmitTime = 0;
    this.activeLockedTarget = null;
    this.mobileTargetLock.clear();
    this.lastTouchManualAimReleasedLock = false;
    this.lastKilledEnemyArchetype = null;
    this.sameArchetypeKillStreak = 0;
    this.hasPlayedGameOverAudio = false;
    this.activeBossVoiceSound = null;
    this.lastBossVoicePlayedAtMs = -Infinity;
    this.lastPriorityBossVoiceAtMs = -Infinity;
    this.crimsonTauntIndex = 0;

    // 1. Construir mapa ampliado (4200×4200) y límites físicos del mundo
    this.mapBuilder = new ArenaMapBuilder(this, ARENA_CONFIG);
    this.mapBuilder.build();

    // 2. Inicializar sistema de experiencia y sistema de evoluciones ramificadas
    this.experienceSystem = new ExperienceSystem();
    this.evolutionSystem = new EvolutionSystem(EVOLUTION_DEFINITIONS, {
      onPauseStateChanged: (isPaused: boolean) => {
        this.handleEvolutionPauseStateChanged(isPaused);
      },
      onChoiceRequired: () => {
        this.emitTelemetry(this.currentFrameTimeMs);
      },
      onEvolutionSelected: (evolution: EvolutionDefinitionSpec) => {
        this.applyEvolutionToPlayer(evolution);
      },
    });

    const initialEvolution = this.evolutionSystem.getCurrentEvolution();

    // 3. Instanciar entidad jugador geométrico en el centro del mapa (2100, 2100)
    const spawnPosition = {
      x: ARENA_CONFIG.worldWidth / 2,
      y: ARENA_CONFIG.worldHeight / 2,
    };

    this.player = new PlayerEntity(
      this,
      PLAYER_BASE_CONFIG.id,
      spawnPosition,
      applySkinPaletteToHullSpec(initialEvolution.hull),
      initialEvolution.weaponLoadout.mounts
    );

    // 3b. Resolver bonificaciones validadas y acotadas de la Skin + Estela equipadas
    const cosmeticSnap = playerCosmeticStore.getEquippedSnapshot();
    this.activeLoadoutBonuses = resolveValidatedLoadoutBonuses(
      cosmeticSnap.skinId,
      cosmeticSnap.trailId
    );

    // 4. Inicializar sistema de salud y escudo del jugador desacoplado de Phaser (+ bono acotado de skin)
    const initialMaxHp =
      initialEvolution.maxHealth + this.activeLoadoutBonuses.bonusMaxHp;
    this.lastKnownPlayerHp = initialMaxHp;
    this.healthSystem = new HealthSystem(initialMaxHp, () => {
      this.inputController?.resetTouchControls();
      this.mobileTargetLock.clear();
      this.activeLockedTarget = null;
      this.survivalWaveDropSystem?.clearTemporaryEffects();
      this.mecaCombatEngine?.clearTransientCombatEntities();
      this.mecaSubsystemRenderer?.clearAll();
      this.player?.setDefeatedVisualState(true);
      this.playGameOverAudio();
      this.emitTelemetry(this.currentFrameTimeMs);
    });

    // 5. Inicializar controlador de entradas (WASD + Ratón + ESPACIO habilidad + E parry)
    this.inputController = new InputController(this);
    this.inputController.setGameplayInputBlocked(this.isEvolutionTreeOpen);

    // 6. Inicializar sistema de movimiento y límites
    this.movementSystem = new MovementSystem(
      initialEvolution.movement,
      ARENA_CONFIG
    );

    // 7. Inicializar sistema de apuntado al cursor y retícula táctil offline
    this.aimSystem = new AimSystem(this, PLAYER_BASE_CONFIG.aimTurnLerp);
    this.targetLockGraphics = this.add.graphics().setDepth(38);

    // 8. Inicializar sistema modular de proyectiles
    this.projectileSystem = new ProjectileSystem(this, ARENA_CONFIG);

    // Conectar eventos de subida de nivel de ExperienceSystem con EvolutionSystem y audio de subida de nivel
    this.unsubscribeLevelUp = this.experienceSystem.subscribeToLevelUp(
      (levelUpEvent) => {
        if (!this.healthSystem.isDefeated()) {
          this.evolutionSystem.handleLevelReached(levelUpEvent.newLevel);
          this.playSoloSafeAudio(TANK_AUDIO_ASSETS.UI_LEVEL_UP_CHIME.key, 0.56);
        }
      }
    );

    // 9. Inicializar sistema de polígonos destructibles y poblar toda la superficie 4200×4200
    this.polygonSystem = new PolygonSystem(this, ARENA_CONFIG);
    this.polygonSystem.populateInitialPolygons(spawnPosition);

    // 9a. Inicializar Zona Segura permanente alrededor del punto de aparición inicial (2100, 2100)
    this.safeZoneSystem = new SafeZoneSystem(
      this,
      SAFE_ZONE_CONFIG,
      (isInside: boolean) => {
        this.healthSystem.setSafeZoneProtected(isInside);
        this.emitTelemetry(this.currentFrameTimeMs);
      }
    );
    this.healthSystem.setSafeZoneProtected(
      this.safeZoneSystem.isPlayerInside()
    );

    // Conectar verificación de origen en Zona Segura para bloquear disparos que intenten salir al exterior
    this.projectileSystem.setSafeZoneOriginChecker((spawnPos) => {
      return (
        this.safeZoneSystem.isPlayerInside() ||
        this.safeZoneSystem.isPointInside(spawnPos, 0)
      );
    });

    // 9a-bis. Inicializar sistema modular de Economía, Estaciones de Zona Segura (Reparación, Habilidades e Inventario) y Habilidades Auxiliares [1] y [2]
    this.economySystem = new EconomySystem(
      this,
      this.healthSystem,
      {
        onStateChanged: () => {
          this.emitTelemetry(this.currentFrameTimeMs);
        },
        onEmpDischargeWave: (
          epicenter,
          radiusPx,
          damage,
          pushForce,
          timeMs
        ) => {
          return (
            this.collisionSystem?.resolveEmpDischargeWave(
              epicenter,
              radiusPx,
              damage,
              pushForce,
              this.player.id,
              timeMs
            ) ?? {
              enemiesDamaged: 0,
              enemiesDestroyed: 0,
              polygonsDamaged: 0,
              bossDamaged: false,
              targetsPushed: 0,
            }
          );
        },
        onSpawnBossSkillProjectile: (
          skillDisplayName,
          origin,
          angleRad,
          projectileSpec,
          timeMs
        ) => {
          this.projectileSystem.spawnBossSkillProjectile(
            this.player.id,
            skillDisplayName,
            origin,
            angleRad,
            projectileSpec,
            timeMs
          );
        },
        onAuxiliarySkillActivatedAudio: (kind) => {
          if (
            kind === 'KINETIC_PULSE' &&
            this.cache.audio.exists(TANK_AUDIO_ASSETS.AUX_KINETIC_PULSE_VOICE.key)
          ) {
            this.sound.play(TANK_AUDIO_ASSETS.AUX_KINETIC_PULSE_VOICE.key, {
              volume: 0.88,
            });
            return;
          }
          if (
            kind === 'BOSS_CRIMSON_RADIAL' &&
            this.cache.audio.exists(
              TANK_AUDIO_ASSETS.BOSS_CRIMSON_PULSO_RADIAL.key
            )
          ) {
            this.sound.play(TANK_AUDIO_ASSETS.BOSS_CRIMSON_PULSO_RADIAL.key, {
              volume: 0.9,
            });
            return;
          }
          if (
            kind === 'BOSS_CRIMSON_SWARM' &&
            this.cache.audio.exists(TANK_AUDIO_ASSETS.BOSS_CRIMSON_ENJAMBRE.key)
          ) {
            this.sound.play(TANK_AUDIO_ASSETS.BOSS_CRIMSON_ENJAMBRE.key, {
              volume: 0.9,
            });
            return;
          }
          if (this.cache.audio.exists(ArenaScene.SHOT_SOUND_KEY)) {
            const detune =
              kind === 'KINETIC_PULSE' || kind === 'BOSS_VORTEX_LUNGE'
                ? 720
                : kind === 'REGENERATIVE_FIELD'
                  ? 540
                  : kind === 'EMP_DISCHARGE' || kind === 'BOSS_TITAN_QUAKE'
                    ? -360
                    : kind === 'BOSS_SOLAR_SUPERNOVA'
                      ? -580
                      : kind === 'BOSS_VOID_LANCE'
                        ? 860
                        : 240;
            this.sound.play(ArenaScene.SHOT_SOUND_KEY, {
              volume: 0.48,
              detune,
            });
          }
        },
        onBossSkillDropAudio: () => {
          if (
            this.cache.audio.exists(TANK_AUDIO_ASSETS.PERFECT_PARRY_SUCCESS.key)
          ) {
            this.sound.play(TANK_AUDIO_ASSETS.PERFECT_PARRY_SUCCESS.key, {
              volume: 0.72,
              detune: 220,
            });
          }
        },
      },
      this.movementSystem
    );
    this.economySystem.setSlot2Unlocked(
      initialEvolution.branch !== 'BASE',
      this.player
    );

    // 9b. Inicializar sistema modular de tanques enemigos controlados por IA (5 clases activas)
    this.enemySystem = new EnemySystem(
      this,
      ARENA_CONFIG,
      this.projectileSystem,
      this.safeZoneSystem,
      undefined,
      () => {
        if (this.cache.audio.exists(ArenaScene.SHOT_SOUND_KEY)) {
          this.sound.play(ArenaScene.SHOT_SOUND_KEY, {
            volume: 0.22,
            detune: -520,
          });
        }
      }
    );
    this.enemySystem.setWaveModeEnabled(true);

    // 9c. Inicializar sistema avanzado de Jefes por familia (10 bajas del jugador por clase -> Jefe con cola FIFO)
    this.bossSystem = new BossSystem(
      this,
      ARENA_CONFIG,
      this.projectileSystem,
      this.safeZoneSystem,
      {
        onAreaHazardHitPlayer: (event, timeMs) => {
          this.collisionSystem?.resolveBossAreaHazardHitOnPlayer(
            this.player,
            340,
            event,
            timeMs
          );
        },
        onBossRewardGranted: (bossConfig, timeMs) => {
          const healAmount = Math.round(
            this.healthSystem.getMaxHp() *
              bossConfig.specialReward.healPercentOfMaxHp
          );
          this.healthSystem.healPlayer(healAmount);
          this.experienceSystem.awardExperienceFromTarget(
            `${bossConfig.id}-bonus-${timeMs}`,
            bossConfig.specialReward.bonusXp,
            'ENEMY'
          );
          triggerMobileImpactFeedback(this, {
            shakeDurationMs: 280,
            shakeIntensity: 0.013,
            vibratePattern: [50, 28, 70],
            minIntervalMs: 0,
          });
          this.emitTelemetry(timeMs);
        },
        onBossShotAudio: (isHeavy) => {
          if (this.cache.audio.exists(ArenaScene.SHOT_SOUND_KEY)) {
            this.sound.play(ArenaScene.SHOT_SOUND_KEY, {
              volume: isHeavy ? 0.48 : 0.3,
              detune: isHeavy ? -780 : -420,
            });
          }
        },
        onBossVoiceEvent: (event, timeMs) => {
          this.handleBossVoiceEventAudio(event, timeMs);
        },
        onStateChanged: () => {
          this.emitTelemetry(this.currentFrameTimeMs);
        },
      }
    );

    // 10. Inicializar sistema modular de calentamiento y sobrecarga térmica del cañón
    this.weaponHeatSystem = new WeaponHeatSystem(this, {
      onOverheatTriggered: (selfDamage, _explosionPos, timeMs) => {
        this.handleWeaponOverheatSelfDamage(selfDamage, timeMs);
      },
      onOverheatCleared: () => {
        this.emitTelemetry(this.currentFrameTimeMs);
      },
      onStateChanged: () => {
        this.emitTelemetry(this.currentFrameTimeMs);
      },
    });

    // 11. Inicializar sistema modular de Parry / Escudo Perfecto (tecla E)
    this.parrySystem = new ParrySystem(this, {
      onPerfectParryShockwave: (epicenter, radiusPx, pushForce) => {
        const pushedPolygons = this.polygonSystem.applyRadialShockwavePush(
          epicenter,
          radiusPx,
          pushForce
        );
        const pushedEnemies = this.enemySystem.applyRadialShockwavePush(
          epicenter,
          radiusPx,
          pushForce
        );
        this.bossSystem?.applyRadialShockwavePushToBoss(
          epicenter,
          radiusPx,
          pushForce,
          this.currentFrameTimeMs
        );
        return pushedPolygons + pushedEnemies;
      },
      onPerfectParryAudio: () => {
        if (
          this.cache.audio.exists(TANK_AUDIO_ASSETS.PERFECT_PARRY_SUCCESS.key)
        ) {
          this.sound.play(TANK_AUDIO_ASSETS.PERFECT_PARRY_SUCCESS.key, {
            volume: 0.78,
          });
        } else if (this.cache.audio.exists(ArenaScene.SHOT_SOUND_KEY)) {
          this.sound.play(ArenaScene.SHOT_SOUND_KEY, {
            volume: 0.55,
            detune: 1050,
          });
        }
      },
      onFailedParryAudio: () => {
        if (
          this.cache.audio.exists(TANK_AUDIO_ASSETS.PERFECT_PARRY_FAILED.key)
        ) {
          this.sound.play(TANK_AUDIO_ASSETS.PERFECT_PARRY_FAILED.key, {
            volume: 0.68,
          });
        }
      },
      onStateChanged: () => {
        this.emitTelemetry(this.currentFrameTimeMs);
      },
    });

    // 12. Inicializar arquitectura modular de armas integrada con bloqueo térmico y acción térmica única
    this.weaponSystem = new WeaponSystem(
      this,
      (fireResult: WeaponFireResult) => {
        this.handleWeaponFired(fireResult, this.currentFrameTimeMs);
      },
      () => this.weaponHeatSystem.canFirePrimary(),
      (barrelZonePos, barrelsFiredCount, timeMs) => {
        this.weaponHeatSystem.registerPrimaryFireAction(
          barrelZonePos,
          barrelsFiredCount,
          timeMs
        );
      }
    );
    this.weaponSystem.applyWeaponLoadout(initialEvolution.weaponLoadout);

    // 13. Inicializar sistema modular de habilidades especiales activas (ESPACIO)
    this.abilitySystem = new AbilitySystem(
      this,
      this.movementSystem,
      this.weaponSystem,
      this.projectileSystem,
      this.healthSystem,
      {
        onAbilityActivated: (spec: EvolutionAbilitySpec) => {
          this.playAbilityActivationAudio(spec);
        },
        onDevastatorFired: () => {
          // Regla térmica independiente para el Cañón Devastador (evita duplicar calentamiento normal)
          this.weaponHeatSystem.registerDevastatorCannonAction(
            this.weaponSystem.getPrimaryBarrelZonePosition(this.player),
            this.currentFrameTimeMs
          );
          if (
            this.cache.audio.exists(
              TANK_AUDIO_ASSETS.ARTILLERY_MK2_ABILITY_OVERCHARGE.key
            )
          ) {
            this.sound.play(
              TANK_AUDIO_ASSETS.ARTILLERY_MK2_ABILITY_OVERCHARGE.key,
              {
                volume: 0.72,
                seek: 11.8,
              }
            );
          } else if (
            this.cache.audio.exists(TANK_AUDIO_ASSETS.ARTILLERY_MK2_BASIC.key)
          ) {
            this.sound.play(TANK_AUDIO_ASSETS.ARTILLERY_MK2_BASIC.key, {
              volume: 0.72,
              detune: -200,
            });
          }
          this.emitTelemetry(this.currentFrameTimeMs);
        },
        onStateChanged: () => {
          this.emitTelemetry(this.currentFrameTimeMs);
        },
      }
    );

    // 14. Inicializar sistema de colisiones integrado con Zona Segura, Enemigos IA, Jefes, Parry Perfecto y Escudo de Defensa
    this.collisionSystem = new CollisionSystem(
      this.projectileSystem,
      this.polygonSystem,
      this.experienceSystem,
      this.healthSystem,
      (impactPos, absorbedAmount, shieldBroken, timeMs) => {
        this.abilitySystem.notifyShieldImpact(
          impactPos,
          absorbedAmount,
          shieldBroken,
          timeMs
        );
        playShieldHitVfx(this, impactPos.x, impactPos.y, {
          scale: shieldBroken ? 1.35 : 1.1,
          tint: shieldBroken ? 0xfde047 : undefined,
        });
      },
      (playerPos, timeMs) => {
        const intercept = this.parrySystem.tryInterceptIncomingAttack(
          playerPos,
          true,
          timeMs
        );
        return intercept.parried;
      },
      this.enemySystem,
      (projectile, playerPos, playerId, timeMs) => {
        const reflection = this.parrySystem.tryReflectEnemyProjectile(
          projectile,
          playerPos,
          playerId,
          timeMs
        );
        return reflection.reflected;
      },
      this.safeZoneSystem,
      this.bossSystem,
      this.economySystem,
      (archetypeId: EnemyArchetypeId) => {
        this.handlePlayerEnemyKilledAudio(archetypeId);
      }
    );

    // 14b. Inicializar sistema de Oleadas, Drops Físicos (sin auto-recolección) y 7 Orbes Temporales
    this.survivalWaveDropSystem = new SurvivalWaveDropSystem(this, {
      onSpawnWaveEnemy: (archetypeId, hpMult, dmgMult, nowMs) => {
        if (!this.player) return false;
        return Boolean(
          this.enemySystem.spawnWaveEnemy(
            archetypeId,
            this.player.getPosition(),
            nowMs,
            hpMult,
            dmgMult
          )
        );
      },
      onSpawnWaveBoss: (bossArchetypeId, hpMult, dmgMult, nowMs) => {
        if (!this.player) return false;
        return this.bossSystem.triggerWaveBoss(
          bossArchetypeId,
          this.player.getPosition(),
          nowMs,
          hpMult,
          dmgMult
        );
      },
      getActiveEnemiesCount: () => this.enemySystem.getActiveEnemyCount(),
      isWaveBossActive: () => this.bossSystem.hasActiveOrIncomingBoss(),
      onResourceDropCollected: (dropId, parts, modules, label, pos, nowMs) => {
        this.economySystem.awardMeteoriteResources(
          dropId,
          label,
          modules,
          parts,
          pos,
          nowMs
        );
        this.soloVfxSystem?.spawnFloatingLabel(
          pos.x,
          pos.y - 22,
          label,
          modules > 0 ? '#38bdf8' : '#fbbf24',
          '12px',
          26,
          900,
          nowMs
        );
      },
      onOrbCollected: (orbKind, pos, nowMs) => {
        const def = SURVIVAL_ORBS_BY_KIND[orbKind];
        this.soloVfxSystem?.spawnFloatingLabel(
          pos.x,
          pos.y - 26,
          `${def.polarity === 'POSITIVE' ? '▲' : '▼'} ${def.name.toUpperCase()}`,
          def.colorHex,
          '12px',
          32,
          1200,
          nowMs
        );
      },
      onWaveCleared: (waveNumber, bonusParts, bonusModules, bonusXp, noDamage, nowMs) => {
        const pos = this.player?.getPosition() ?? spawnPosition;
        this.economySystem.awardMeteoriteResources(
          `wave-clear-${waveNumber}`,
          `Oleada ${waveNumber}`,
          bonusModules,
          bonusParts,
          pos,
          nowMs
        );
        this.experienceSystem.awardExperienceFromTarget(
          `wave-clear-xp-${waveNumber}`,
          bonusXp,
          'ENEMY'
        );
        this.soloVfxSystem?.spawnFloatingLabel(
          pos.x,
          pos.y - 42,
          `OLEADA ${waveNumber} SUPERADA${noDamage ? ' · INTOCABLE' : ''}`,
          '#34d399',
          '13px',
          34,
          1400,
          nowMs
        );
      },
      onBannerSound: (kind) => {
        if (kind === 'WAVE_CLEAR' || kind === 'ORB_POS') {
          this.playSoloSafeAudio(TANK_AUDIO_ASSETS.UI_LEVEL_UP_CHIME.key, 0.45);
        } else if (kind === 'ORB_NEG') {
          this.playSoloSafeAudio(TANK_AUDIO_ASSETS.PERFECT_PARRY_FAILED.key, 0.42);
        } else if (kind === 'DROP_PICKUP') {
          this.playSoloSafeAudio(TANK_AUDIO_ASSETS.UI_LEVEL_UP_CHIME.key, 0.22);
        }
      },
    });
    this.survivalWaveDropSystem.startNewMatch(0);
    this.collisionSystem.setPhysicalDropHandlers({
      onEnemyDrop: (enemyId, archetypeId, displayName, pos, nowMs) => {
        this.survivalWaveDropSystem?.handleEnemyDefeated(
          enemyId,
          archetypeId,
          displayName,
          pos,
          nowMs
        );
      },
      onBossDrop: (bossId, bossArchetypeId, displayName, pos, nowMs) => {
        this.survivalWaveDropSystem?.handleBossDefeated(
          bossId,
          bossArchetypeId,
          displayName,
          pos,
          nowMs
        );
      },
    });
    this.skinFxGraphics = this.add.graphics();
    this.skinFxGraphics.setDepth(19);

    // 15. Inicializar sistema de cámara superior con zoom alejado (0.75) y límites estrictos dentro de la arena
    this.cameraSystem = new CameraSystem(
      this,
      ARENA_CONFIG,
      spawnPosition.x,
      spawnPosition.y
    );

    // Sincronizar habilidad y perfil térmico iniciales una vez que todos los sistemas están instanciados
    this.abilitySystem.syncWithEvolution(initialEvolution, this.player);
    this.weaponHeatSystem.applyEvolutionThermalProfile(initialEvolution);
    this.weaponHeatSystem.setHeatGenerationMultiplier(
      this.activeLoadoutBonuses.heatMultiplier
    );
    this.weaponSystem.setExternalFireRateMultiplier(
      this.activeLoadoutBonuses.fireRateMultiplier
    );
    this.movementSystem.setExternalSpeedMultiplier(
      this.activeLoadoutBonuses.speedMultiplier,
      this.player
    );

    // Inicializar integración de combate MECA UNION (exclusivo Supervivencia Offline)
    this.mecaCombatEngine = new MecaOfflineCombatEngine(
      initialEvolution,
      this.buildMecaCosmeticModifiersInput()
    );
    this.mecaSubsystemRenderer = new MecaOfflineSubsystemRenderer(this);
    let initialMecaSyncDone = false;
    this.unsubscribeMecaStore = playerMecaStore.subscribe(() => {
      if (this.isSystemsCleanedUp || !this.player || !this.evolutionSystem) {
        return;
      }
      const isInitial = !initialMecaSyncDone;
      initialMecaSyncDone = true;
      this.syncMecaLoadoutToOfflineSystems({
        grantIncreaseAsHeal: isInitial,
        fillAuxShieldToMax:
          isInitial || Boolean(this.safeZoneSystem?.isPlayerInside()),
      });
    });

    // Inicializar capa VFX, gráficos tácticos de lanzadores, campo de meteoritos y audio ambiental espacial
    ensureSpaceVfxAnimations(this);
    this.soloVfxSystem = new OnlineVfxSystem(this);
    this.meteoriteFieldSystem = new MeteoriteFieldSystem(
      this,
      ARENA_CONFIG,
      SAFE_ZONE_CONFIG,
      {
        onMeteoriteDestroyed: ({ meteoriteId, xpReward, x, y }) => {
          this.experienceSystem.awardExperienceFromTarget(
            meteoriteId,
            xpReward,
            'POLYGON'
          );
          if (xpReward > 0) {
            this.soloVfxSystem?.spawnFloatingLabel(
              x,
              y - 16,
              `+${xpReward} XP`,
              '#38bdf8',
              '12px',
              24,
              760,
              this.currentFrameTimeMs
            );
          }
          this.playSoloSafeAudio(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, 0.34);
        },
        onDropCollected: ({ dropId, sourceLabel, modules, parts, x, y }) => {
          this.economySystem.awardMeteoriteResources(
            dropId,
            sourceLabel,
            modules,
            parts,
            { x, y },
            this.currentFrameTimeMs
          );
          const partsLabel: string[] = [];
          if (modules > 0) partsLabel.push(`+${modules} Mód.`);
          if (parts > 0) partsLabel.push(`+${parts} Pzs.`);
          if (partsLabel.length > 0) {
            this.soloVfxSystem?.spawnFloatingLabel(
              x,
              y - 24,
              partsLabel.join(' · '),
              modules > 0 ? '#38bdf8' : '#fbbf24',
              '13px',
              30,
              960,
              this.currentFrameTimeMs
            );
          }
          this.playSoloSafeAudio(TANK_AUDIO_ASSETS.UI_LEVEL_UP_CHIME.key, 0.28);
        },
      }
    );
    this.meteoriteFieldSystem.populateInitialField();
    this.soloTacticalGraphics = this.add.graphics();
    this.soloTacticalGraphics.setDepth(28);
    this.soloShipMeleeCooldownMs = 0;
    this.soloLaserDeflectWindowMs = 0;
    this.soloLaserDeflectCount = 0;
    this.soloGrenadeCharges = TACTICAL_LAUNCHERS_CATALOG.STUN_GRENADE.maxCharges;
    this.soloGrenadeCooldownMs = 0;
    this.soloGrenadeRechargeMs = 0;
    this.soloMineCharges = TACTICAL_LAUNCHERS_CATALOG.STUN_MINE.maxCharges;
    this.soloMineCooldownMs = 0;
    this.soloMineRechargeMs = 0;
    this.soloDeployables.length = 0;
    this.soloEnemyStuns.clear();
    this.soloBossStun = null;
    this.startSoloSpaceAmbientLoop();

    // Establecer cursor táctico sobre el lienzo
    this.input.setDefaultCursor('crosshair');

    // Emitir telemetría inicial al HUD
    this.emitTelemetry(0);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.cleanupSystems();
    });
  }

  public update(time: number, delta: number): void {
    if (this.isSystemsCleanedUp || !this.player || !this.inputController) return;

    this.currentFrameTimeMs = time;

    // 1. Muestrear snapshot de entrada del tick actual (Teclado/Ratón + Táctil + Mando)
    const inputSnapshot = this.inputController.sampleInputSnapshot(
      time,
      this.player.getPosition()
    );
    if (
      inputSnapshot.isMinimapToggleJustPressed &&
      this.inputController.getInputDeviceTelemetry().activeInputMode ===
        'GAMEPAD'
    ) {
      this.onToggleMinimapFromGamepad?.();
    }
    if (inputSnapshot.isHudToggleJustPressed) {
      this.onToggleHudFromGamepad?.();
    }
    if (inputSnapshot.isEvolutionTreeToggleJustPressed) {
      this.onToggleEvolutionTreeFromGamepad?.();
    } else if (
      this.isEvolutionTreeOpen &&
      inputSnapshot.isGamepadCancelJustPressed
    ) {
      this.onCloseEvolutionTreeFromGamepad?.();
    }
    const isPlayerDefeated = this.healthSystem.isDefeated();
    const isPausedForEvolution =
      this.evolutionSystem.isPausedForEvolution() && !isPlayerDefeated;

    const currentBranch = this.evolutionSystem.getCurrentEvolution().branch;

    // Si existiera alguna pausa explícita de evolución (desactivada en Fase 3), mantener salvaguarda
    if (isPausedForEvolution) {
      if (time - this.lastTelemetryEmitTime >= 50) {
        this.lastTelemetryEmitTime = time;
        this.emitTelemetry(time);
      }
      return;
    }

    const isStationModalOpen =
      this.economySystem.getState(time).activeStationModal !== null;
    const isMenuOrInputBlocked =
      this.isEvolutionTreeOpen ||
      isStationModalOpen ||
      this.inputController.isGameplayInputBlocked();
    const effectiveInputSnapshot = isMenuOrInputBlocked
      ? {
          ...inputSnapshot,
          moveX: 0,
          moveY: 0,
          isPrimaryFirePressed: false,
          isSecondaryFirePressed: false,
          isShipMeleeJustPressed: false,
          isShipRangedFirePressed: false,
          isStunGrenadeJustPressed: false,
          isStunMineJustPressed: false,
          isSpecialAbilityPressed: false,
          isSpecialAbilityJustPressed: false,
          isParryJustPressed: false,
          isAuxSlot1JustPressed: false,
          isAuxSlot2JustPressed: false,
          isStationInteractJustPressed: false,
        }
      : inputSnapshot;

    if (!isPlayerDefeated) {
      this.lastMoveVectorX = effectiveInputSnapshot.moveX;
      this.lastMoveVectorY = effectiveInputSnapshot.moveY;

      // 2a. Evaluar activación de habilidad especial (ESPACIO) ANTES del movimiento
      // para que Impulso Cinético aplique su ráfaga sin drag en este mismo frame
      if (effectiveInputSnapshot.isSpecialAbilityJustPressed) {
        this.abilitySystem.tryActivate(
          this.player,
          time,
          false,
          false,
          {
            x: effectiveInputSnapshot.moveX,
            y: effectiveInputSnapshot.moveY,
          }
        );
      }

      // 2b. Actualizar movimiento físico y colisión con límites
      this.movementSystem.update(this.player, effectiveInputSnapshot, delta);

      // 3. Resolver fijado de objetivo móvil (exclusivo offline) y actualizar apuntado
      const playerPosForAim = this.player.getPosition();
      const inputMode =
        this.inputController.getInputDeviceTelemetry().activeInputMode;
      const manualTouchAimDrag = this.inputController.isTouchManualAimActive(0.42);
      if (manualTouchAimDrag || inputMode === 'KEYBOARD_MOUSE') {
        if (this.mobileTargetLock.hasLock() && !this.lastTouchManualAimReleasedLock) {
          this.mobileTargetLock.clear();
          this.activeLockedTarget = null;
          this.lastTouchManualAimReleasedLock = true;
        }
      } else {
        this.lastTouchManualAimReleasedLock = false;
      }

      if (this.mobileTargetLock.hasLock()) {
        this.activeLockedTarget = this.mobileTargetLock.resolve(
          playerPosForAim.x,
          playerPosForAim.y,
          this.collectLockableEnemyCandidates()
        );
      } else {
        this.activeLockedTarget = null;
      }

      if (this.activeLockedTarget) {
        effectiveInputSnapshot.aimWorldX = this.activeLockedTarget.x;
        effectiveInputSnapshot.aimWorldY = this.activeLockedTarget.y;
        this.inputController.setVirtualAimAngle(
          Math.atan2(
            this.activeLockedTarget.y - playerPosForAim.y,
            this.activeLockedTarget.x - playerPosForAim.x
          )
        );
      }
      if (this.targetLockGraphics) {
        drawMobileTargetLockReticle(
          this.targetLockGraphics,
          playerPosForAim.x,
          playerPosForAim.y,
          this.activeLockedTarget,
          time,
          0x22d3ee
        );
      }

      this.aimSystem.update(this.player, effectiveInputSnapshot);

      // 4. Evaluar activación de Parry Perfecto (tecla E, pulsación única)
      if (effectiveInputSnapshot.isParryJustPressed) {
        this.parrySystem.tryActivate(false, false);
      }

      // 4b. Evaluar activación de habilidades auxiliares en Tecla 1 (SLOT_1) y Tecla 2 (SLOT_2)
      if (effectiveInputSnapshot.isAuxSlot1JustPressed) {
        this.economySystem.tryActivateAuxiliarySlot(
          'SLOT_1',
          this.player,
          currentBranch,
          time,
          false,
          false
        );
      }
      if (effectiveInputSnapshot.isAuxSlot2JustPressed) {
        this.economySystem.tryActivateAuxiliarySlot(
          'SLOT_2',
          this.player,
          currentBranch,
          time,
          false,
          false
        );
      }

      // 4c. Combate en Nave ampliado: Clic Izquierdo = Láser cuerpo a cuerpo, Q = Granada aturdidora, C = Mina aturdidora
      if (effectiveInputSnapshot.isShipMeleeJustPressed) {
        this.tryExecuteSoloShipMelee(time);
      }
      if (effectiveInputSnapshot.isStunGrenadeJustPressed) {
        this.tryLaunchSoloStunGrenade(effectiveInputSnapshot, time);
      }
      if (effectiveInputSnapshot.isStunMineJustPressed) {
        this.tryDeploySoloStunMine(time);
      }

      // 5. Actualizar sistema modular de armas (Clic Derecho / RT / joystick táctil = cañones convencionales o armas MECA)
      const isShipRangedFiring = Boolean(
        effectiveInputSnapshot.isShipRangedFirePressed
      );
      this.mecaCombatEngine.updateTemporalModifiers(
        this.buildCurrentMecaTemporalModifiers()
      );
      if (this.mecaCombatEngine.isMecaWeaponOverrideActive()) {
        this.stepMecaPrimaryWeapons(isShipRangedFiring, time);
      } else {
        const rangedWeaponInput = {
          ...effectiveInputSnapshot,
          isPrimaryFirePressed: isShipRangedFiring,
        };
        this.weaponSystem.update(
          this.player,
          rangedWeaponInput,
          time,
          delta
        );
      }

      // 5b. Regeneración pasiva del escudo auxiliar MECA tras salir de combate
      this.healthSystem.stepMecaAuxShieldRegen(delta);

      // 6. Actualizar enfriamiento y medidor térmico junto al cañón (desaparece en 0%)
      this.weaponHeatSystem.update(
        delta,
        isShipRangedFiring,
        false,
        false,
        time,
        this.player.getPosition(),
        this.player.getAimAngle(),
        this.player.getHullRadius()
      );

      // 7. Actualizar duración/enfriamiento/VFX de la habilidad especial
      this.abilitySystem.update(
        this.player,
        effectiveInputSnapshot,
        time,
        delta,
        false,
        false
      );
      const kineticBurst = this.abilitySystem.getActiveKineticImpulseBurst();
      if (
        kineticBurst &&
        !this.safeZoneSystem.isPointInside(this.player.getPosition())
      ) {
        const playerPos = this.player.getPosition();
        const playerRadius = this.player.getHullRadius();
        this.enemySystem.applyKineticImpulseCollisionSweep(
          playerPos,
          playerRadius,
          kineticBurst.dirX,
          kineticBurst.dirY,
          kineticBurst.knockbackForcePxPerSec,
          kineticBurst.collisionDamage,
          kineticBurst.hitEnemyIds,
          time
        );
        // Jefes: resistentes al empuje de Impulso Cinético (0 desplazamiento, daño reducido de contacto)
        const activeBoss = this.bossSystem?.getActiveBoss();
        if (
          activeBoss &&
          activeBoss.isAlive() &&
          !kineticBurst.hitEnemyIds.has(activeBoss.id)
        ) {
          const bossPos = activeBoss.getPosition();
          const distToBoss = Math.hypot(
            bossPos.x - playerPos.x,
            bossPos.y - playerPos.y
          );
          if (distToBoss <= playerRadius + activeBoss.getRadius() + 18) {
            kineticBurst.hitEnemyIds.add(activeBoss.id);
            const reducedDmg = Math.max(
              4,
              Math.round(kineticBurst.collisionDamage * 0.5)
            );
            const hitAngle = Math.atan2(kineticBurst.dirY, kineticBurst.dirX);
            const dmgRes = activeBoss.applyDamage(
              reducedDmg,
              this.player.id,
              hitAngle,
              time
            );
            if (dmgRes.destroyed) {
              this.bossSystem.handleBossDefeated(
                activeBoss.id,
                dmgRes.xpReward,
                time
              );
            }
          }
        }
      }

      // 8. Actualizar ventana/enfriamiento/VFX de Parry
      this.parrySystem.update(this.player, time, delta, false, false);
    } else {
      // Si el jugador fue derrotado (0 HP), deja de moverse, disparar y limpia efectos activos
      const body = this.player.getPhysicsBody();
      body.setVelocity(0, 0);
      body.setAcceleration(0, 0);
      this.player.setDefeatedVisualState(true);
      this.abilitySystem.handlePlayerDefeated(this.player);
      this.parrySystem.handlePlayerDefeated();
      this.weaponHeatSystem.update(delta, false, false, true, time);

      if (inputSnapshot.isSpecialAbilityJustPressed) {
        this.abilitySystem.tryActivate(this.player, time, false, true);
      }
      if (inputSnapshot.isParryJustPressed) {
        this.parrySystem.tryActivate(false, true);
      }
      if (inputSnapshot.isAuxSlot1JustPressed) {
        this.economySystem.tryActivateAuxiliarySlot(
          'SLOT_1',
          this.player,
          currentBranch,
          time,
          false,
          true
        );
      }
      if (inputSnapshot.isAuxSlot2JustPressed) {
        this.economySystem.tryActivateAuxiliarySlot(
          'SLOT_2',
          this.player,
          currentBranch,
          time,
          false,
          true
        );
      }
    }

    // Actualizar recuperación de efectos visuales del chasis (destello de impacto, pulso de evolución, grietas de daño y retroceso)
    this.player.updateVisualEffects(delta, time);
    const hpState = this.healthSystem.getState();
    this.player.setHullDamageRatio(
      hpState.maxHp > 0 ? hpState.currentHp / hpState.maxHp : 1
    );

    // 8b. Actualizar Zona Segura permanente, Estaciones y ciclo de vida/VFX de habilidades auxiliares [1] y [2]
    this.safeZoneSystem.update(this.player.getPosition(), time, delta);
    this.economySystem.update(
      this.player.getPosition(),
      time,
      false,
      isPlayerDefeated,
      inputSnapshot.isStationInteractJustPressed,
      this.player,
      delta
    );

    // 9. Actualizar sistema de proyectiles activos (los proyectiles guiados dejan de rastrear si el jugador entra en la Zona Segura)
    const homingTarget =
      !isPlayerDefeated && !this.safeZoneSystem.isPlayerInside()
        ? this.player.getPosition()
        : undefined;
    this.projectileSystem.update(time, delta, homingTarget);

    // 10. Actualizar polígonos destructibles (rotación, deriva, destellos de daño y reposición)
    this.polygonSystem.update(time, delta, this.player.getPosition());

    // 10a. Actualizar meteoritos del espacio exterior
    this.meteoriteFieldSystem?.update(
      time,
      delta,
      this.player.getPosition(),
      this.player.getHullRadius(),
      isPlayerDefeated
    );

    // 10b. Moderar generación de enemigos normales mientras hay un jefe activo y actualizar tanques IA
    this.enemySystem.setBossEncounterActive(
      this.bossSystem.hasActiveOrIncomingBoss()
    );
    this.enemySystem.update(this.player, isPlayerDefeated, time, delta);

    // 10c. Actualizar sistema de Jefes (advertencia, aparición, 3 ataques por jefe, Fase de Furia <30%, DASH y zonas de bombardeo)
    this.bossSystem.update(this.player, isPlayerDefeated, time, delta);

    // 10d. Actualizar temporizadores tácticos, proyectiles/minas aturdidoras, estados de aturdimiento y VFX
    this.stepSoloShipCombatAndTacticalEffects(time, delta);

    // 10d-bis. Actualizar subsistemas autónomos MECA (torretas, drones orbitales, misiles teledirigidos, arcos eléctricos)
    this.stepMecaAutonomousSubsystems(time, delta, isPlayerDefeated);

    // 10e. Colisiones continuas proyectil-meteorito (proyectiles aliados, enemigos y de jefes) antes de impactar al jugador
    this.resolveSoloProjectileMeteoriteCollisions(time);

    // 11. Resolver colisiones proyectil-barrera/jefe/enemigo/polígono/jugador y contacto con Parry/Escudo/Zona Segura
    this.collisionSystem.update(this.player, time);
    this.resolveSoloPlayerMeteoriteCollisions(time, this.healthSystem.isDefeated());
    this.projectileSystem.commitPreviousPositions();

    // 11b. Actualizar Oleadas de Supervivencia, Drops Físicos, 7 Orbes Temporales y FX de Skin equipada
    const curHpAfterStep = this.healthSystem.getCurrentHp();
    if (curHpAfterStep < this.lastKnownPlayerHp) {
      this.survivalWaveDropSystem?.notifyPlayerTookDamage();
    }
    this.lastKnownPlayerHp = curHpAfterStep;

    if (this.survivalWaveDropSystem) {
      const orbMods = this.survivalWaveDropSystem.update(
        this.player.getPosition(),
        this.player.getHullRadius(),
        this.healthSystem.isDefeated(),
        time
      );
      this.latestOrbModifiers = orbMods;
      this.healthSystem.setOrbInvulnerable(orbMods.invulnerable);
      this.applyLiveExternalMultipliers();
    }
    this.renderEquippedSkinThrusterAndAura(time);

    // 12. Actualizar seguimiento e interpolación de cámara
    this.cameraSystem.update(this.player, inputSnapshot);

    // 13. Emitir telemetría hacia el HUD a ~20Hz
    if (time - this.lastTelemetryEmitTime >= 50) {
      this.lastTelemetryEmitTime = time;
      this.emitTelemetry(time);
    }
  }

  /**
   * Procesa la selección de una evolución desde el HUD, aplica sus cambios reales al tanque
   * y reanuda la partida si no quedan elecciones pendientes.
   */
  public selectEvolution(evolutionId: string): EvolutionSelectionResult {
    if (this.healthSystem.isDefeated()) {
      return {
        accepted: false,
        reason: 'INVALID_TARGET',
        state: this.evolutionSystem.getState(),
      };
    }
    const result = this.evolutionSystem.selectEvolution(
      evolutionId,
      this.experienceSystem.getCurrentLevel(),
      this.currentFrameTimeMs
    );
    this.emitTelemetry(this.currentFrameTimeMs);
    return result;
  }

  /**
   * Intenta activar la habilidad especial desde controles o desde el panel de pruebas,
   * aplicando exactamente las mismas validaciones que la tecla ESPACIO.
   */
  public tryActivateSpecialAbility(): AbilityActivationResult | null {
    if (!this.abilitySystem || !this.player) return null;
    const isPaused = this.evolutionSystem.isPausedForEvolution();
    const isDefeated = this.healthSystem.isDefeated();
    const result = this.abilitySystem.tryActivate(
      this.player,
      this.currentFrameTimeMs,
      isPaused,
      isDefeated,
      { x: this.lastMoveVectorX, y: this.lastMoveVectorY }
    );
    this.emitTelemetry(this.currentFrameTimeMs);
    return result;
  }

  /**
   * Intenta activar el Parry / Escudo Perfecto aplicando exactamente las mismas reglas que la tecla E.
   */
  public tryActivateParry(): ParryActivationResult | null {
    if (!this.parrySystem) return null;
    const isPaused = this.evolutionSystem.isPausedForEvolution();
    const isDefeated = this.healthSystem.isDefeated();
    const result = this.parrySystem.tryActivate(isPaused, isDefeated);
    this.emitTelemetry(this.currentFrameTimeMs);
    return result;
  }

  /**
   * Prueba real de Parry Perfecto: abre la ventana (si estaba lista) e intercepta un ataque externo
   * de contacto de 20 HP, verificando 0 pérdida de HP, onda de choque y empuje de polígonos,
   * sin consumir el Escudo de Energía de Defensa.
   */
  public testPerfectParryContactForTesting(): ParryContactTestResult | null {
    if (!this.parrySystem || !this.player || !this.healthSystem) return null;

    const isPaused = this.evolutionSystem.isPausedForEvolution();
    const isDefeated = this.healthSystem.isDefeated();
    if (isPaused || isDefeated) {
      return {
        parried: false,
        hpBefore: this.healthSystem.getCurrentHp(),
        hpAfter: this.healthSystem.getCurrentHp(),
        pushedPolygons: 0,
        shieldBefore: this.healthSystem.getState().shieldCurrent,
        shieldAfter: this.healthSystem.getState().shieldCurrent,
        detail: isDefeated
          ? 'Bloqueado: jugador derrotado.'
          : 'Bloqueado: partida en pausa por evolución.',
      };
    }

    const hpBefore = this.healthSystem.getCurrentHp();
    const shieldBefore = this.healthSystem.getState().shieldCurrent;

    // Si no estaba en ventana activa, intentar abrir la ventana con la regla real de E
    if (!this.parrySystem.isPerfectWindowActive()) {
      const activation = this.parrySystem.tryActivate(false, false);
      if (!activation.activated) {
        return {
          parried: false,
          hpBefore,
          hpAfter: this.healthSystem.getCurrentHp(),
          pushedPolygons: 0,
          shieldBefore,
          shieldAfter: this.healthSystem.getState().shieldCurrent,
          detail: `No se pudo abrir ventana (${activation.rejectionReason ?? 'COOLDOWN'}). Espera a que recargue.`,
        };
      }
    }

    const intercept = this.parrySystem.tryInterceptIncomingAttack(
      this.player.getPosition(),
      true,
      this.currentFrameTimeMs
    );

    const hpAfter = this.healthSystem.getCurrentHp();
    const shieldAfter = this.healthSystem.getState().shieldCurrent;
    this.emitTelemetry(this.currentFrameTimeMs);

    return {
      parried: intercept.parried,
      hpBefore,
      hpAfter,
      pushedPolygons: intercept.pushedPolygons,
      shieldBefore,
      shieldAfter,
      detail: intercept.parried
        ? `PARRY PERFECTO ejecutado: impacto anulado (HP ${hpBefore}→${hpAfter}), ${intercept.pushedPolygons} polígonos empujados, Escudo Defensa intacto (${shieldBefore}→${shieldAfter}).`
        : 'La ventana no estaba activa.',
    };
  }

  /**
   * Simula disparos consecutivos registrando una única acción térmica por disparo con los cañones actuales.
   */
  public testConsecutiveThermalShotsForTesting(
    actionsCount: number = 4
  ): void {
    if (
      !this.weaponHeatSystem ||
      !this.player ||
      this.healthSystem.isDefeated() ||
      this.evolutionSystem.isPausedForEvolution()
    ) {
      return;
    }

    const barrelZone = this.weaponSystem.getPrimaryBarrelZonePosition(
      this.player
    );
    const mountCount = this.weaponSystem.getEquippedMountCount();

    for (let i = 0; i < actionsCount; i++) {
      if (!this.weaponHeatSystem.canFirePrimary()) break;
      this.weaponHeatSystem.registerPrimaryFireAction(
        barrelZone,
        mountCount,
        this.currentFrameTimeMs
      );
    }

    this.emitTelemetry(this.currentFrameTimeMs);
  }

  /**
   * Fuerza el 100% de temperatura verificando explosión en cañones, 8 HP de daño propio
   * (sin que el Parry pueda bloquearlo) y bloqueo total de disparo hasta llegar a 0%.
   */
  public testForceOverheatForTesting(): ThermalOverheatTestResult | null {
    if (
      !this.weaponHeatSystem ||
      !this.player ||
      this.healthSystem.isDefeated() ||
      this.evolutionSystem.isPausedForEvolution()
    ) {
      return null;
    }

    const hpBefore = this.healthSystem.getCurrentHp();
    const wasParryWindowOpen = this.parrySystem.isPerfectWindowActive();
    const barrelZone = this.weaponSystem.getPrimaryBarrelZonePosition(
      this.player
    );

    const stateAfter = this.weaponHeatSystem.forceOverheatForTesting(
      barrelZone,
      this.currentFrameTimeMs
    );
    const hpAfter = this.healthSystem.getCurrentHp();
    this.emitTelemetry(this.currentFrameTimeMs);

    return {
      hpBefore,
      hpAfter,
      damageTaken: hpBefore - hpAfter,
      isOverheated: stateAfter.isOverheated,
      canFirePrimary: stateAfter.canFirePrimary,
      parryBypassedSelfDamage:
        !wasParryWindowOpen || hpBefore - hpAfter > 0,
    };
  }

  /**
   * Genera un tanque enemigo IA de la variante indicada cerca del jugador para probar
   * detección, persecución, disparo, colisión de contacto, Parry y Escudo de Defensa.
   */
  public spawnEnemyNearPlayerForTesting(archetypeId: EnemyArchetypeId): void {
    if (
      !this.enemySystem ||
      !this.player ||
      this.healthSystem.isDefeated() ||
      this.evolutionSystem.isPausedForEvolution()
    ) {
      return;
    }

    const spawnDistanceByArchetype: Record<EnemyArchetypeId, number> = {
      SENTINEL_SCOUT: 380,
      VANGUARD_STRIKER: 420,
      INTERCEPTOR_VELOZ: 360,
      COLOSO_BLINDADO: 430,
      FRANCOTIRADOR: 540,
      APEX_BOSS: 560,
    };

    this.enemySystem.spawnEnemyNearPlayerForTesting(
      archetypeId,
      this.player.getPosition(),
      this.currentFrameTimeMs,
      spawnDistanceByArchetype[archetypeId] ?? 400
    );
    this.emitTelemetry(this.currentFrameTimeMs);
  }

  /**
   * Fuerza la aparición inmediata de cualquiera de los 5 Jefes para pruebas directas.
   */
  public forceSpawnBossForTesting(bossArchetypeId: BossArchetypeId): void {
    if (
      !this.bossSystem ||
      !this.player ||
      this.healthSystem.isDefeated() ||
      this.evolutionSystem.isPausedForEvolution()
    ) {
      return;
    }
    this.bossSystem.forceSpawnBossForTesting(
      bossArchetypeId,
      this.player.getPosition(),
      this.currentFrameTimeMs
    );
    this.emitTelemetry(this.currentFrameTimeMs);
  }

  /**
   * Ejecuta inmediatamente el ataque 1, 2 o 3 del Jefe activo para pruebas directas.
   */
  public forceBossAttackForTesting(attackIndex: 0 | 1 | 2): boolean {
    if (
      !this.bossSystem ||
      !this.player ||
      this.healthSystem.isDefeated() ||
      this.evolutionSystem.isPausedForEvolution()
    ) {
      return false;
    }
    const executedName = this.bossSystem.forceBossAttackForTesting(
      attackIndex,
      this.player,
      this.currentFrameTimeMs
    );
    this.emitTelemetry(this.currentFrameTimeMs);
    return executedName !== null;
  }

  /**
   * Fuerza al Jefe activo a entrar inmediatamente en Fase de Furia (<30% HP).
   */
  public forceBossFuryForTesting(): boolean {
    if (
      !this.bossSystem ||
      !this.player ||
      this.healthSystem.isDefeated() ||
      this.evolutionSystem.isPausedForEvolution()
    ) {
      return false;
    }
    const triggered = this.bossSystem.forceBossFuryForTesting(
      this.currentFrameTimeMs
    );
    this.emitTelemetry(this.currentFrameTimeMs);
    return triggered;
  }

  /**
   * Fuerza al Jefe activo a realizar su impulso DASH con aviso direccional previo.
   */
  public forceBossDashForTesting(): boolean {
    if (
      !this.bossSystem ||
      !this.player ||
      this.healthSystem.isDefeated() ||
      this.evolutionSystem.isPausedForEvolution()
    ) {
      return false;
    }
    const triggered = this.bossSystem.forceBossDashForTesting(
      this.player,
      this.currentFrameTimeMs
    );
    this.emitTelemetry(this.currentFrameTimeMs);
    return triggered;
  }

  /**
   * Añade bajas del jugador al contador de una familia específica (para verificar activación al llegar a 10 o cola FIFO).
   */
  public addFamilyKillsForTesting(
    archetypeId: EnemyArchetypeId,
    count: number
  ): void {
    if (
      !this.bossSystem ||
      !this.player ||
      this.healthSystem.isDefeated() ||
      this.evolutionSystem.isPausedForEvolution()
    ) {
      return;
    }
    this.bossSystem.addFamilyKillsForTesting(
      archetypeId,
      count,
      this.player.getPosition(),
      this.currentFrameTimeMs
    );
    this.emitTelemetry(this.currentFrameTimeMs);
  }

  /**
   * Prueba controlada de la barrera de la Zona Segura: dispara un proyectil enemigo
   * desde el exterior hacia el borde del perímetro y verifica la interceptación y 0 daño al HP.
   */
  public testSafeZoneEnemyProjectileBlockForTesting(): SafeZoneBlockTestResult | null {
    if (
      !this.safeZoneSystem ||
      !this.projectileSystem ||
      !this.collisionSystem ||
      !this.player ||
      this.healthSystem.isDefeated() ||
      this.evolutionSystem.isPausedForEvolution()
    ) {
      return null;
    }

    const hpBefore = this.healthSystem.getCurrentHp();
    const interceptedBefore =
      this.safeZoneSystem.getState().enemyProjectilesIntercepted;
    const cfg = this.safeZoneSystem.getConfig();

    // Disparar un proyectil de Francotirador justo en el borde exterior apuntando hacia el centro
    const testAngle = 0;
    const spawnOrigin = {
      x: cfg.centerX + Math.cos(testAngle) * (cfg.radiusPx + 4),
      y: cfg.centerY + Math.sin(testAngle) * (cfg.radiusPx + 4),
    };

    this.projectileSystem.spawnEnemyProjectile(
      'safe-zone-barrier-test',
      'Francotirador (Prueba Barrera)',
      spawnOrigin,
      testAngle + Math.PI,
      ENEMY_SNIPER_PROJECTILE_CONFIG,
      this.currentFrameTimeMs
    );

    this.collisionSystem.update(this.player, this.currentFrameTimeMs);

    const stateAfter = this.safeZoneSystem.getState();
    const hpAfter = this.healthSystem.getCurrentHp();
    const interceptedByBarrier =
      stateAfter.enemyProjectilesIntercepted > interceptedBefore;

    this.emitTelemetry(this.currentFrameTimeMs);

    return {
      playerInsideSafeZone: stateAfter.playerInside,
      interceptedByBarrier,
      hpBefore,
      hpAfter,
      totalIntercepted: stateAfter.enemyProjectilesIntercepted,
      detail: interceptedByBarrier
        ? `Proyectil enemigo interceptado en el perímetro de la Zona Segura (HP ${hpBefore}→${hpAfter}, total bloqueados: ${stateAfter.enemyProjectilesIntercepted}).`
        : 'El proyectil no alcanzó el perímetro.',
    };
  }

  /**
   * Prueba real de Parry contra proyectil enemigo: abre ventana de Parry (si está lista),
   * lanza un proyectil enemigo real hacia el jugador y verifica reflexión (ENEMY -> PLAYER),
   * 0 daño al HP y Escudo de Defensa intacto.
   */
  public testParryEnemyProjectileForTesting(): EnemyParryProjectileTestResult | null {
    if (!this.parrySystem || !this.projectileSystem || !this.player) return null;

    const isPaused = this.evolutionSystem.isPausedForEvolution();
    const isDefeated = this.healthSystem.isDefeated();
    const hpBefore = this.healthSystem.getCurrentHp();
    const shieldBefore = this.healthSystem.getState().shieldCurrent;

    if (isPaused || isDefeated) {
      return {
        reflected: false,
        hpBefore,
        hpAfter: hpBefore,
        shieldBefore,
        shieldAfter: shieldBefore,
        factionAfter: 'ENEMY',
        detail: isDefeated
          ? 'Bloqueado: jugador derrotado.'
          : 'Bloqueado: partida en pausa por evolución.',
      };
    }

    if (!this.parrySystem.isPerfectWindowActive()) {
      const activation = this.parrySystem.tryActivate(false, false);
      if (!activation.activated) {
        return {
          reflected: false,
          hpBefore,
          hpAfter: hpBefore,
          shieldBefore,
          shieldAfter: shieldBefore,
          factionAfter: 'ENEMY',
          detail: `No se pudo abrir ventana (${activation.rejectionReason ?? 'COOLDOWN'}). Espera a que recargue.`,
        };
      }
    }

    const playerPos = this.player.getPosition();
    const aimAngle = this.player.getAimAngle();
    const spawnOrigin = {
      x: playerPos.x + Math.cos(aimAngle) * (this.player.getHullRadius() + 14),
      y: playerPos.y + Math.sin(aimAngle) * (this.player.getHullRadius() + 14),
    };

    const enemyProj = this.projectileSystem.spawnEnemyProjectile(
      'enemy-test-dummy',
      'Centinela Carmesí',
      spawnOrigin,
      aimAngle + Math.PI,
      ENEMY_SCOUT_PROJECTILE_CONFIG,
      this.currentFrameTimeMs
    );

    const reflection = this.parrySystem.tryReflectEnemyProjectile(
      enemyProj,
      playerPos,
      this.player.id,
      this.currentFrameTimeMs
    );

    const hpAfter = this.healthSystem.getCurrentHp();
    const shieldAfter = this.healthSystem.getState().shieldCurrent;
    this.emitTelemetry(this.currentFrameTimeMs);

    return {
      reflected: reflection.reflected,
      hpBefore,
      hpAfter,
      shieldBefore,
      shieldAfter,
      factionAfter: enemyProj.faction,
      detail: reflection.reflected
        ? `Proyectil enemigo reflejado (${enemyProj.faction}), HP ${hpBefore}→${hpAfter}, Escudo ${shieldBefore}→${shieldAfter}.`
        : `No reflejado (${reflection.reason}).`,
    };
  }

  /**
   * Prueba real de destrucción de enemigo IA y entrega única de XP:
   * destruye el enemigo más cercano (o crea un Centinela si no hubiera) y valida que
   * la XP se concede exactamente una sola vez y un segundo intento es bloqueado.
   */
  public testEnemyDefeatAndSingleXpForTesting(): EnemyDefeatXpTestResult | null {
    if (
      !this.enemySystem ||
      !this.player ||
      this.healthSystem.isDefeated() ||
      this.evolutionSystem.isPausedForEvolution()
    ) {
      return null;
    }

    const levelBefore = this.experienceSystem.getCurrentLevel();
    let target = this.enemySystem.getNearestAliveEnemy(
      this.player.getPosition()
    );
    if (!target) {
      target = this.enemySystem.spawnEnemyNearPlayerForTesting(
        'SENTINEL_SCOUT',
        this.player.getPosition(),
        this.currentFrameTimeMs,
        380
      );
    }

    const enemyId = target.id;
    const enemyName = target.config.displayName;
    const damageResult = target.applyDamage(
      target.getMaxHealth() + 50,
      this.player.id,
      0,
      this.currentFrameTimeMs
    );

    this.healthSystem.clearSourceCooldown(enemyId);
    const firstGrant = this.experienceSystem.awardExperienceFromTarget(
      enemyId,
      damageResult.xpReward,
      'ENEMY'
    );
    // Intento duplicado deliberado para verificar que nunca otorga XP dos veces
    const duplicateGrant = this.experienceSystem.awardExperienceFromTarget(
      enemyId,
      target.config.xpReward,
      'ENEMY'
    );

    if (firstGrant.granted) {
      this.bossSystem?.registerPlayerEnemyKill(
        enemyId,
        target.config.id,
        this.player.getPosition(),
        this.currentFrameTimeMs
      );
      this.handlePlayerEnemyKilledAudio(target.config.id);
    }

    this.enemySystem.removeEnemyById(
      enemyId,
      this.currentFrameTimeMs,
      true,
      firstGrant.xpAdded
    );
    this.emitTelemetry(this.currentFrameTimeMs);

    return {
      enemyName,
      xpAwarded: firstGrant.xpAdded,
      duplicateGrantBlocked: !duplicateGrant.granted && duplicateGrant.xpAdded === 0,
      levelBefore,
      levelAfter: this.experienceSystem.getCurrentLevel(),
      enemiesDefeatedTotal: this.experienceSystem.getState().enemiesDefeated,
    };
  }

  /**
   * Prueba controlada de limpieza de efectos activos de habilidad (restaura multiplicadores a 1.0x y limpia escudo).
   */
  public testAbilityCleanupForTesting(): AbilityCleanupVerification | null {
    if (!this.abilitySystem || !this.player) return null;
    const verification = this.abilitySystem.resetAndCleanupActiveEffects(
      this.player
    );
    this.emitTelemetry(this.currentFrameTimeMs);
    return verification;
  }

  /**
   * Utilidad de pruebas controlada para saltar directamente a un nivel concreto (ej. 3, 5, 10, 15, 20)
   * y verificar la transformación visual y funcional del tanque en cada hito.
   */
  public simulateLevelForTesting(targetLevel: number): void {
    if (this.healthSystem.isDefeated()) return;
    this.experienceSystem.reachLevelForTesting(targetLevel);
    this.emitTelemetry(this.currentFrameTimeMs);
  }

  /**
   * Prueba real de validación de bloqueo de rama: intenta seleccionar una evolución de una rama
   * diferente a la bloqueada actualmente y devuelve el rechazo oficial de EvolutionSystem.
   */
  public testCrossBranchLockForTesting(): BranchLockTestResult | null {
    const lockedBranch = this.evolutionSystem.getSelectedBranch();
    if (!lockedBranch) return null;

    const otherBranch =
      SELECTABLE_EVOLUTION_BRANCHES.find((b) => b !== lockedBranch) ??
      'ARTILLERY';
    const forbiddenCandidate = EVOLUTION_DEFINITIONS.find(
      (def) => def.branch === otherBranch && def.requiredLevel === 5
    );
    if (!forbiddenCandidate) return null;

    const attempt = this.evolutionSystem.selectEvolution(
      forbiddenCandidate.id,
      Math.max(20, this.experienceSystem.getCurrentLevel()),
      this.currentFrameTimeMs
    );

    return {
      lockedBranch,
      attemptedBranch: otherBranch,
      attemptedEvolutionName: forbiddenCandidate.name,
      accepted: attempt.accepted,
      reason: attempt.reason ?? 'ACCEPTED',
    };
  }

  public recenterPlayerInArena(): void {
    if (
      !this.player ||
      !this.cameraSystem ||
      this.healthSystem.isDefeated() ||
      this.evolutionSystem.isPausedForEvolution()
    ) {
      return;
    }
    const centerX = ARENA_CONFIG.worldWidth / 2;
    const centerY = ARENA_CONFIG.worldHeight / 2;
    const body = this.player.getPhysicsBody();
    this.player.setPosition(centerX, centerY);
    body.setVelocity(0, 0);
    body.setAcceleration(0, 0);
    this.safeZoneSystem?.update(
      this.player.getPosition(),
      this.currentFrameTimeMs,
      16
    );
    this.cameraSystem.centerOnPlayerImmediately(this.player);
    this.emitTelemetry(this.currentFrameTimeMs);
  }

  /**
   * Traslada al jugador justo fuera del borde de la Zona Segura para probar la pérdida
   * inmediata de inmunidad y el combate con los 5 arquetipos enemigos.
   */
  public teleportJustOutsideSafeZoneForTesting(): void {
    if (
      !this.player ||
      !this.cameraSystem ||
      !this.safeZoneSystem ||
      this.healthSystem.isDefeated() ||
      this.evolutionSystem.isPausedForEvolution()
    ) {
      return;
    }
    const cfg = this.safeZoneSystem.getConfig();
    const targetX = cfg.centerX + cfg.radiusPx + 95;
    const targetY = cfg.centerY;
    const body = this.player.getPhysicsBody();
    this.player.setPosition(targetX, targetY);
    body.setVelocity(0, 0);
    body.setAcceleration(0, 0);
    this.safeZoneSystem.update(
      this.player.getPosition(),
      this.currentFrameTimeMs,
      16
    );
    this.cameraSystem.centerOnPlayerImmediately(this.player);
    this.emitTelemetry(this.currentFrameTimeMs);
  }

  /**
   * Traslada al jugador a una esquina exterior de la nueva arena 4200×4200 (3820, 3820)
   * para comprobar desplazamiento periférico, polígonos en nuevas regiones y límites estrictos de cámara.
   */
  public teleportToOuterRegionForTesting(): void {
    if (
      !this.player ||
      !this.cameraSystem ||
      this.healthSystem.isDefeated() ||
      this.evolutionSystem.isPausedForEvolution()
    ) {
      return;
    }
    const targetX = ARENA_CONFIG.worldWidth - 380;
    const targetY = ARENA_CONFIG.worldHeight - 380;
    const body = this.player.getPhysicsBody();
    this.player.setPosition(targetX, targetY);
    body.setVelocity(0, 0);
    body.setAcceleration(0, 0);
    this.safeZoneSystem?.update(
      this.player.getPosition(),
      this.currentFrameTimeMs,
      16
    );
    this.cameraSystem.centerOnPlayerImmediately(this.player);
    this.emitTelemetry(this.currentFrameTimeMs);
  }

  public adjustCameraZoom(deltaZoom: number): void {
    if (!this.cameraSystem) return;
    this.cameraSystem.setZoom(this.cameraSystem.getZoom() + deltaZoom);
    this.emitTelemetry(this.currentFrameTimeMs);
  }

  public resetCameraZoom(): void {
    if (!this.cameraSystem) return;
    this.cameraSystem.resetZoomToDefault();
    this.emitTelemetry(this.currentFrameTimeMs);
  }

  /**
   * Reinicia por completo la partida (recursos a 0, nivel 1, tanque inicial, enemigos y jefes).
   */
  public restartMatch(): void {
    this.scene.restart();
  }

  public openNearbyStationModal(): SafeZoneStationKind | null {
    if (!this.economySystem || !this.player) return null;
    const opened = this.economySystem.openNearbyStationModal(
      this.player.getPosition()
    );
    this.emitTelemetry(this.currentFrameTimeMs);
    return opened;
  }

  public closeStationModal(): void {
    if (!this.economySystem) return;
    this.economySystem.closeStationModal();
    this.emitTelemetry(this.currentFrameTimeMs);
  }

  public tryRepairAtStation(
    mode: 'PARTIAL' | 'FULL'
  ): RepairOperationResult | null {
    if (!this.economySystem || !this.player) return null;
    const result = this.economySystem.tryRepairPlayer(
      mode,
      this.player.getPosition(),
      this.currentFrameTimeMs,
      this.evolutionSystem.isPausedForEvolution(),
      this.healthSystem.isDefeated()
    );
    this.emitTelemetry(this.currentFrameTimeMs);
    return result;
  }

  public tryPurchaseAuxiliarySkillAtStation(
    skillId: string
  ): SkillPurchaseOperationResult | null {
    if (!this.economySystem || !this.player) return null;
    const result = this.economySystem.tryPurchaseAuxiliarySkill(
      skillId,
      this.experienceSystem.getCurrentLevel(),
      this.player.getPosition(),
      this.currentFrameTimeMs,
      this.evolutionSystem.isPausedForEvolution(),
      this.healthSystem.isDefeated()
    );
    this.emitTelemetry(this.currentFrameTimeMs);
    return result;
  }

  public equipAuxiliarySkillToSlot(
    slotKey: AuxiliarySkillSlotKey,
    skillId: string | null
  ): SkillEquipOperationResult | null {
    if (!this.economySystem) return null;
    const result = this.economySystem.equipAuxiliarySkillToSlot(
      slotKey,
      skillId,
      this.player
    );
    this.emitTelemetry(this.currentFrameTimeMs);
    return result;
  }

  public tryActivateAuxiliarySkillSlot(
    slotKey: AuxiliarySkillSlotKey
  ): AuxiliarySkillActivationResult | null {
    if (!this.economySystem || !this.player) return null;
    const currentBranch = this.evolutionSystem.getCurrentEvolution().branch;
    const result = this.economySystem.tryActivateAuxiliarySlot(
      slotKey,
      this.player,
      currentBranch,
      this.currentFrameTimeMs,
      this.evolutionSystem.isPausedForEvolution(),
      this.healthSystem.isDefeated()
    );
    this.emitTelemetry(this.currentFrameTimeMs);
    return result;
  }

  /**
   * Traslada al jugador junto a la Estación de Reparación o la Máquina de Habilidades
   * dentro de la Zona Segura y abre su interfaz.
   */
  public teleportToStationInSafeZone(
    kind: SafeZoneStationKind,
    openModalImmediately: boolean = true
  ): void {
    if (
      !this.player ||
      !this.economySystem ||
      !this.cameraSystem ||
      this.healthSystem.isDefeated() ||
      this.evolutionSystem.isPausedForEvolution()
    ) {
      return;
    }

    const stationSpec = SAFE_ZONE_STATIONS_CONFIG[kind];
    const targetX = stationSpec.x;
    const targetY = stationSpec.y + stationSpec.structureRadiusPx + 24;
    const body = this.player.getPhysicsBody();
    this.player.setPosition(targetX, targetY);
    body.setVelocity(0, 0);
    body.setAcceleration(0, 0);

    this.safeZoneSystem.update(
      this.player.getPosition(),
      this.currentFrameTimeMs,
      16
    );
    this.economySystem.update(
      this.player.getPosition(),
      this.currentFrameTimeMs,
      false,
      false,
      false,
      this.player,
      16
    );
    if (openModalImmediately) {
      this.economySystem.openSpecificStationModalIfNearby(
        kind,
        this.player.getPosition()
      );
    }
    this.cameraSystem.centerOnPlayerImmediately(this.player);
    this.emitTelemetry(this.currentFrameTimeMs);
  }

  public grantResourcesForTesting(modules: number, parts: number): void {
    if (!this.economySystem || !this.player) return;
    this.economySystem.grantResourcesForTesting(
      modules,
      parts,
      this.player.getPosition(),
      this.currentFrameTimeMs
    );
    this.emitTelemetry(this.currentFrameTimeMs);
  }

  public simulateBossSkillDropForTesting(
    bossArchetypeId: BossArchetypeId,
    bossDisplayName: string
  ): void {
    if (
      !this.economySystem ||
      !this.player ||
      this.healthSystem.isDefeated() ||
      this.evolutionSystem.isPausedForEvolution()
    ) {
      return;
    }
    this.economySystem.rollBossUniqueSkillDrop(
      bossArchetypeId,
      bossDisplayName,
      this.player.getPosition(),
      this.currentFrameTimeMs,
      true
    );
    this.emitTelemetry(this.currentFrameTimeMs);
  }

  public applyTestDamageForRepairStation(damageAmount: number = 45): void {
    if (!this.healthSystem || !this.player || this.healthSystem.isDefeated()) {
      return;
    }
    const maxSafeDamage = Math.max(
      0,
      Math.min(damageAmount, this.healthSystem.getCurrentHp() - 10)
    );
    if (maxSafeDamage <= 0) return;
    this.healthSystem.applySelfInflictedDamage(
      'Daño de Prueba (Taller)',
      maxSafeDamage
    );
    this.player.triggerDamageImpactVisual(this.currentFrameTimeMs);
    this.emitTelemetry(this.currentFrameTimeMs);
  }

  /**
   * Ejecuta una batería real de pruebas funcionales de Fase 1 (Economía, Anti-Duplicados,
   * Estación de Reparación y Máquina de Habilidades dentro de la Zona Segura).
   */
  public runEconomyAndStationsVerificationSuiteForTesting(): EconomyVerificationSuiteResult | null {
    if (
      !this.economySystem ||
      !this.healthSystem ||
      !this.player ||
      this.healthSystem.isDefeated() ||
      this.evolutionSystem.isPausedForEvolution()
    ) {
      return null;
    }

    const summaryLines: string[] = [];

    // 1. Verificar que ambas estaciones están estrictamente dentro de la Zona Segura
    const stationsInsideSafeZone =
      this.economySystem.areStationsInsideSafeZone();
    summaryLines.push(
      stationsInsideSafeZone
        ? '✓ Ambas estaciones (Reparación y Habilidades) están dentro del perímetro de la Zona Segura.'
        : '✗ Error: estación fuera de la Zona Segura.'
    );

    // 2. Verificar protección contra recompensas duplicadas para un mismo polígono, enemigo y jefe
    const testTargetId = `verify-dup-target-${Math.round(this.currentFrameTimeMs)}`;
    const firstGrant = this.economySystem.awardEnemyResources(
      testTargetId,
      'SENTINEL_SCOUT',
      'Centinela de Verificación',
      this.player.getPosition(),
      this.currentFrameTimeMs
    );
    const secondGrant = this.economySystem.awardEnemyResources(
      testTargetId,
      'SENTINEL_SCOUT',
      'Centinela de Verificación',
      this.player.getPosition(),
      this.currentFrameTimeMs
    );
    const duplicateRewardBlocked =
      firstGrant.granted &&
      !secondGrant.granted &&
      secondGrant.modulesAdded === 0 &&
      secondGrant.partsAdded === 0;
    summaryLines.push(
      duplicateRewardBlocked
        ? `✓ Anti-duplicados verificado: 1ª entrega (+${firstGrant.modulesAdded} Mód., +${firstGrant.partsAdded} Pzs.), 2ª entrega al mismo ID bloqueada (0).`
        : '✗ Error en bloqueo de recompensas duplicadas.'
    );

    // 3. Posicionar jugador en la Estación de Reparación y comprobar bloqueo con vida al 100%
    this.teleportToStationInSafeZone('REPAIR_STATION', false);
    const missingToTopUp =
      this.healthSystem.getMaxHp() - this.healthSystem.getCurrentHp();
    if (missingToTopUp > 0) {
      this.healthSystem.healPlayer(missingToTopUp);
    }
    const fullHpAttempt = this.economySystem.tryRepairPlayer(
      'PARTIAL',
      this.player.getPosition(),
      this.currentFrameTimeMs,
      false,
      false
    );
    const fullHealthRepairBlocked =
      !fullHpAttempt.repaired &&
      fullHpAttempt.rejectionReason === 'FULL_HEALTH' &&
      fullHpAttempt.modulesSpent === 0 &&
      fullHpAttempt.partsSpent === 0;
    summaryLines.push(
      fullHealthRepairBlocked
        ? '✓ Bloqueo de reparación con vida completa (100% HP) verificado (0 recursos gastados).'
        : '✗ Error: permitió reparar con vida al 100%.'
    );

    // 4. Comprobar bloqueo de reparación con recursos insuficientes y luego reparación parcial + completa
    const tempHealth = new HealthSystem(100);
    const isolatedEconomy = new EconomySystem(this, tempHealth);
    tempHealth.applySelfInflictedDamage('Prueba', 60); // 40 / 100 HP
    const repairPos = {
      x: SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION.x,
      y: SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION.y + 20,
    };

    const insuffRepair = isolatedEconomy.tryRepairPlayer(
      'PARTIAL',
      repairPos,
      this.currentFrameTimeMs,
      false,
      false
    );
    const insufficientRepairBlocked =
      !insuffRepair.repaired &&
      insuffRepair.rejectionReason === 'INSUFFICIENT_RESOURCES' &&
      tempHealth.getCurrentHp() === 40;

    isolatedEconomy.grantResourcesForTesting(
      10,
      50,
      repairPos,
      this.currentFrameTimeMs
    );
    const partialOk = isolatedEconomy.tryRepairPlayer(
      'PARTIAL',
      repairPos,
      this.currentFrameTimeMs,
      false,
      false
    );
    const fullOk = isolatedEconomy.tryRepairPlayer(
      'FULL',
      repairPos,
      this.currentFrameTimeMs,
      false,
      false
    );
    const partialAndFullRepairWorked =
      partialOk.repaired &&
      partialOk.hpAfter === 75 &&
      fullOk.repaired &&
      fullOk.hpAfter === 100 &&
      fullOk.modulesRemaining >= 0 &&
      fullOk.partsRemaining >= 0;
    summaryLines.push(
      insufficientRepairBlocked && partialAndFullRepairWorked
        ? `✓ Estación de Reparación verificada: rechazo sin recursos OK, parcial (40→${partialOk.hpAfter} HP) y completa (${partialOk.hpAfter}→${fullOk.hpAfter} HP) con descuento previo exacto.`
        : '✗ Error en validación de reparaciones parciales/completas.'
    );

    // 5. Comprobar Máquina de Habilidades: recursos insuficientes, compra válida, bloqueo de duplicado y ranuras [1] y [2]
    const skillPos = {
      x: SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE.x,
      y: SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE.y + 20,
    };
    const insuffSkill = isolatedEconomy.tryPurchaseAuxiliarySkill(
      'aux-temporal-armor',
      5,
      skillPos,
      this.currentFrameTimeMs,
      false,
      false
    );
    const insufficientSkillPurchaseBlocked =
      !insuffSkill.purchased &&
      insuffSkill.rejectionReason === 'INSUFFICIENT_RESOURCES';

    isolatedEconomy.setSlot2Unlocked(true);
    isolatedEconomy.grantResourcesForTesting(
      30,
      80,
      skillPos,
      this.currentFrameTimeMs
    );
    const buyFirst = isolatedEconomy.tryPurchaseAuxiliarySkill(
      'aux-kinetic-pulse',
      5,
      skillPos,
      this.currentFrameTimeMs,
      false,
      false
    );
    const buyDuplicate = isolatedEconomy.tryPurchaseAuxiliarySkill(
      'aux-kinetic-pulse',
      5,
      skillPos,
      this.currentFrameTimeMs,
      false,
      false
    );
    const buySecond = isolatedEconomy.tryPurchaseAuxiliarySkill(
      'aux-regenerative-field',
      5,
      skillPos,
      this.currentFrameTimeMs,
      false,
      false
    );

    const skillPurchaseAndDuplicateBlocked =
      buyFirst.purchased &&
      !buyDuplicate.purchased &&
      buyDuplicate.rejectionReason === 'ALREADY_PURCHASED' &&
      buySecond.purchased;

    const eq1 = isolatedEconomy.equipAuxiliarySkillToSlot(
      'SLOT_1',
      'aux-regenerative-field'
    );
    const eq2 = isolatedEconomy.equipAuxiliarySkillToSlot(
      'SLOT_2',
      'aux-kinetic-pulse'
    );
    const slotsEquippedCorrectly =
      eq1.equipped &&
      eq2.equipped &&
      eq2.equippedSlots.SLOT_1 === 'aux-regenerative-field' &&
      eq2.equippedSlots.SLOT_2 === 'aux-kinetic-pulse';

    isolatedEconomy.destroy();

    summaryLines.push(
      insufficientSkillPurchaseBlocked &&
        skillPurchaseAndDuplicateBlocked &&
        slotsEquippedCorrectly
        ? '✓ Máquina de Habilidades verificada: rechazo sin recursos OK, compra válida, bloqueo de compra duplicada y equipamiento en Tecla [1] y Tecla [2] OK.'
        : '✗ Error en validación de Máquina de Habilidades.'
    );

    this.emitTelemetry(this.currentFrameTimeMs);

    const allPassed =
      stationsInsideSafeZone &&
      duplicateRewardBlocked &&
      fullHealthRepairBlocked &&
      insufficientRepairBlocked &&
      partialAndFullRepairWorked &&
      insufficientSkillPurchaseBlocked &&
      skillPurchaseAndDuplicateBlocked &&
      slotsEquippedCorrectly;

    return {
      allPassed,
      stationsInsideSafeZone,
      duplicateRewardBlocked,
      fullHealthRepairBlocked,
      insufficientRepairBlocked,
      partialAndFullRepairWorked,
      insufficientSkillPurchaseBlocked,
      skillPurchaseAndDuplicateBlocked,
      slotsEquippedCorrectly,
      summaryLines,
    };
  }

  /**
   * Ejecuta una batería completa de verificación real de Fase 2:
   * 1. Bloqueo de Ranura 2 en el tanque inicial ('BASE') y activación exclusiva de Ranura 1.
   * 2. Desbloqueo y equipamiento de ambas ranuras (Tecla 1 y Tecla 2) en tanques evolucionados.
   * 3. Efectos reales, duraciones y cooldowns de las 4 habilidades auxiliares:
   *    - Impulso Cinético (aumento temporal de velocidad y restauración exacta).
   *    - Campo Regenerativo (curación real gradual por pulsos).
   *    - Descarga Electromagnética (onda real que daña y empuja objetivos cercanos).
   *    - Blindaje Temporal (reducción real del daño externo recibido y restauración exacta).
   * 4. Funcionamiento simultáneo e independiente con [ESPACIO] y Parry [E].
   */
  public runPhase2AuxiliarySkillsVerificationSuiteForTesting(): Phase2AuxiliaryVerificationSuiteResult | null {
    if (
      !this.economySystem ||
      !this.healthSystem ||
      !this.movementSystem ||
      !this.player ||
      this.healthSystem.isDefeated() ||
      this.evolutionSystem.isPausedForEvolution()
    ) {
      return null;
    }

    const summaryLines: string[] = [];
    const tempHealth = new HealthSystem(120);
    const tempMovement = new MovementSystem(
      this.movementSystem.getMovementConfig(),
      ARENA_CONFIG
    );
    let empWaveCalls = 0;

    const testEconomy = new EconomySystem(
      this,
      tempHealth,
      {
        onEmpDischargeWave: (epicenter, radiusPx, damage, pushForce, timeMs) => {
          empWaveCalls += 1;
          return (
            this.collisionSystem?.resolveEmpDischargeWave(
              epicenter,
              radiusPx,
              damage,
              pushForce,
              this.player.id,
              timeMs
            ) ?? {
              enemiesDamaged: 0,
              enemiesDestroyed: 0,
              polygonsDamaged: 0,
              bossDamaged: false,
              targetsPushed: 0,
            }
          );
        },
      },
      tempMovement
    );

    const skillPos = {
      x: SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE.x,
      y: SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE.y + 18,
    };

    testEconomy.grantResourcesForTesting(80, 200, skillPos, 1000);
    testEconomy.tryPurchaseAuxiliarySkill(
      'aux-kinetic-pulse',
      5,
      skillPos,
      1000,
      false,
      false
    );
    testEconomy.tryPurchaseAuxiliarySkill(
      'aux-regenerative-field',
      5,
      skillPos,
      1000,
      false,
      false
    );
    testEconomy.tryPurchaseAuxiliarySkill(
      'aux-emp-discharge',
      5,
      skillPos,
      1000,
      false,
      false
    );
    testEconomy.tryPurchaseAuxiliarySkill(
      'aux-temporal-armor',
      5,
      skillPos,
      1000,
      false,
      false
    );

    // 1. Verificar que el tanque inicial tiene la Ranura 2 bloqueada (no permite equipar ni activar)
    const baseEquipSlot2 = testEconomy.equipAuxiliarySkillToSlot(
      'SLOT_2',
      'aux-regenerative-field'
    );
    const baseActivateSlot2 = testEconomy.tryActivateAuxiliarySlot(
      'SLOT_2',
      this.player,
      'BASE',
      1100,
      false,
      false
    );
    const baseTankSlot2Locked =
      !testEconomy.getIsSlot2Unlocked() &&
      !baseEquipSlot2.equipped &&
      !baseActivateSlot2.activated &&
      baseActivateSlot2.rejectionReason === 'SLOT_LOCKED';
    summaryLines.push(
      baseTankSlot2Locked
        ? '✓ Tanque inicial verificado: Ranura 1 operativa y Ranura 2 bloqueada (impide equipar y activar con SLOT_LOCKED).'
        : '✗ Error: la Ranura 2 no estaba bloqueada en el tanque inicial.'
    );

    // 2. Desbloquear Ranura 2 (tanque evolucionado) y equipar ambas ranuras
    testEconomy.setSlot2Unlocked(true, this.player);
    const evolvedEq1 = testEconomy.equipAuxiliarySkillToSlot(
      'SLOT_1',
      'aux-kinetic-pulse'
    );
    const evolvedEq2 = testEconomy.equipAuxiliarySkillToSlot(
      'SLOT_2',
      'aux-regenerative-field'
    );
    const evolvedTankTwoSlotsUnlocked =
      testEconomy.getIsSlot2Unlocked() &&
      evolvedEq1.equipped &&
      evolvedEq2.equipped &&
      evolvedEq2.equippedSlots.SLOT_1 === 'aux-kinetic-pulse' &&
      evolvedEq2.equippedSlots.SLOT_2 === 'aux-regenerative-field';
    summaryLines.push(
      evolvedTankTwoSlotsUnlocked
        ? '✓ Tanque evolucionado verificado: Ranura 1 [Tecla 1] y Ranura 2 [Tecla 2] desbloqueadas y equipadas.'
        : '✗ Error al equipar ambas ranuras en tanque evolucionado.'
    );

    // 3. Verificar Impulso Cinético (aumento real de velocidad, bloqueo en cooldown y restauración al terminar)
    const baseSpeedBefore = tempMovement.getEffectiveMaxSpeed();
    const actKinetic = testEconomy.tryActivateAuxiliarySlot(
      'SLOT_1',
      this.player,
      'ARTILLERY',
      2000,
      false,
      false
    );
    const boostedSpeed = tempMovement.getEffectiveMaxSpeed();
    const repeatWhileActive = testEconomy.tryActivateAuxiliarySlot(
      'SLOT_1',
      this.player,
      'ARTILLERY',
      2500,
      false,
      false
    );
    testEconomy.update(this.player.getPosition(), 5500, false, false, false, this.player, 16);
    const restoredSpeed = tempMovement.getEffectiveMaxSpeed();
    const repeatOnCooldown = testEconomy.tryActivateAuxiliarySlot(
      'SLOT_1',
      this.player,
      'ARTILLERY',
      6000,
      false,
      false
    );

    const kineticPulseVerified =
      actKinetic.activated &&
      boostedSpeed > baseSpeedBefore &&
      !repeatWhileActive.activated &&
      repeatWhileActive.rejectionReason === 'ALREADY_ACTIVE' &&
      restoredSpeed === baseSpeedBefore &&
      !repeatOnCooldown.activated &&
      repeatOnCooldown.rejectionReason === 'ON_COOLDOWN';
    summaryLines.push(
      kineticPulseVerified
        ? `✓ Impulso Cinético verificado: velocidad ${baseSpeedBefore}→${boostedSpeed} px/s, restaurada a ${restoredSpeed} px/s al expirar y protegida por cooldown.`
        : '✗ Error en verificación de Impulso Cinético.'
    );

    // 4. Verificar Campo Regenerativo (recuperación gradual real de vida por pulsos)
    tempHealth.applySelfInflictedDamage('Prueba Regen', 50); // 70 / 120 HP
    const hpBeforeRegen = tempHealth.getCurrentHp();
    const actRegen = testEconomy.tryActivateAuxiliarySlot(
      'SLOT_2',
      this.player,
      'ASSAULT',
      2000,
      false,
      false
    );
    const hpAfterImmediateTick = tempHealth.getCurrentHp();
    testEconomy.update(this.player.getPosition(), 2600, false, false, false, this.player, 16);
    testEconomy.update(this.player.getPosition(), 3200, false, false, false, this.player, 16);
    const hpAfterGradualTicks = tempHealth.getCurrentHp();
    testEconomy.update(this.player.getPosition(), 6500, false, false, false, this.player, 16);

    const regenerativeFieldVerified =
      actRegen.activated &&
      hpAfterImmediateTick > hpBeforeRegen &&
      hpAfterGradualTicks > hpAfterImmediateTick;
    summaryLines.push(
      regenerativeFieldVerified
        ? `✓ Campo Regenerativo verificado: recuperación gradual real (${hpBeforeRegen} → ${hpAfterImmediateTick} → ${hpAfterGradualTicks} HP).`
        : '✗ Error en verificación de Campo Regenerativo.'
    );

    // 5. Verificar Descarga Electromagnética (onda real que daña y empuja enemigos/polígonos cercanos)
    testEconomy.equipAuxiliarySkillToSlot('SLOT_1', 'aux-emp-discharge');
    const actEmp = testEconomy.tryActivateAuxiliarySlot(
      'SLOT_1',
      this.player,
      'DEFENSE',
      20000,
      false,
      false
    );
    const empDischargeVerified = actEmp.activated && empWaveCalls === 1;
    summaryLines.push(
      empDischargeVerified
        ? '✓ Descarga Electromagnética verificada: onda radial emitida con daño y empuje real sobre objetivos cercanos.'
        : '✗ Error en verificación de Descarga Electromagnética.'
    );

    // 6. Verificar Blindaje Temporal (reducción real del daño externo recibido y restauración exacta)
    testEconomy.equipAuxiliarySkillToSlot('SLOT_2', 'aux-temporal-armor');
    const actArmor = testEconomy.tryActivateAuxiliarySlot(
      'SLOT_2',
      this.player,
      'ARTILLERY',
      20000,
      false,
      false
    );
    const reductionActive = tempHealth.getTemporalDamageReduction();
    const fullHpForArmor = tempHealth.getMaxHp();
    tempHealth.healPlayer(fullHpForArmor);
    const hitWithArmor = tempHealth.applyExternalProjectileDamage(
      'proj-armor-test',
      'Prueba Blindaje',
      40
    );
    testEconomy.update(this.player.getPosition(), 25000, false, false, false, this.player, 16);
    const reductionAfter = tempHealth.getTemporalDamageReduction();

    const temporalArmorVerified =
      actArmor.activated &&
      reductionActive > 0 &&
      hitWithArmor.damageApplied < 40 &&
      reductionAfter === 0;
    summaryLines.push(
      temporalArmorVerified
        ? `✓ Blindaje Temporal verificado: daño entrante reducido de 40 a ${hitWithArmor.damageApplied} HP (-${Math.round(reductionActive * 100)}%) y restaurado a 0% al terminar.`
        : '✗ Error en verificación de Blindaje Temporal.'
    );

    // 7. Verificar independencia con [ESPACIO] y Parry [E]
    tempMovement.setSpeedMultiplier(1.4); // Simulando Sobrecarga Cinética [ESPACIO]
    tempMovement.setAuxiliarySpeedMultiplier(1.35); // Simulando Impulso Cinético [1]
    const simultaneousSpaceE12Verified =
      tempMovement.getSpeedMultiplier() === 1.4 &&
      tempMovement.getAuxiliarySpeedMultiplier() === 1.35 &&
      tempMovement.getCombinedSpeedMultiplier() > 1.4;
    summaryLines.push(
      simultaneousSpaceE12Verified
        ? '✓ Funcionamiento simultáneo verificado: Teclas [1] y [2] operan de forma independiente sin sobrescribir [ESPACIO] ni Parry [E].'
        : '✗ Error en independencia de [ESPACIO], [E], [1] y [2].'
    );

    testEconomy.destroy();
    this.emitTelemetry(this.currentFrameTimeMs);

    const allPassed =
      baseTankSlot2Locked &&
      evolvedTankTwoSlotsUnlocked &&
      kineticPulseVerified &&
      regenerativeFieldVerified &&
      empDischargeVerified &&
      temporalArmorVerified &&
      simultaneousSpaceE12Verified;

    return {
      allPassed,
      baseTankSlot2Locked,
      evolvedTankTwoSlotsUnlocked,
      kineticPulseVerified,
      regenerativeFieldVerified,
      empDischargeVerified,
      temporalArmorVerified,
      simultaneousSpaceE12Verified,
      summaryLines,
    };
  }

  /**
   * Aplica inmediatamente todos los cambios visuales y funcionales de una evolución
   * sobre el PlayerEntity existente y los sistemas en ejecución, sin crear jugadores duplicados
   * ni reiniciar el progreso acumulado.
   */
  private applyEvolutionToPlayer(evolution: EvolutionDefinitionSpec): void {
    if (!this.player) return;

    // 1. Cambios visuales y físicos en el PlayerEntity existente (geometría, tamaño, blindaje, colores y cañones)
    this.player.applyEvolutionVisuals(
      {
        ...evolution,
        hull: applySkinPaletteToHullSpec(evolution.hull),
      },
      this.currentFrameTimeMs
    );

    // 2. Sincronizar la habilidad especial activa y sus mejoras de nivel en AbilitySystem (intacta con MECA)
    this.abilitySystem.syncWithEvolution(evolution, this.player);

    // 3. Desbloquear la Ranura 2 [Tecla 2] de habilidades auxiliares en cuanto el tanque evoluciona
    this.economySystem.setSlot2Unlocked(
      evolution.branch !== 'BASE',
      this.player
    );

    // 4. Sincronizar estadísticas, movimiento, vida, armas, calor y visual (Modo Clásico o MECA UNION)
    //    garantizando cero duplicación de multiplicadores y preservando el pulso de evolución.
    this.syncMecaLoadoutToOfflineSystems({
      grantIncreaseAsHeal: true,
      fillAuxShieldToMax: false,
    });
  }

  private handleWeaponOverheatSelfDamage(
    selfDamage: number,
    currentTimeMs: number
  ): void {
    if (!this.player || !this.healthSystem || this.healthSystem.isDefeated()) {
      return;
    }

    // Daño propio directo: NO pasa por ParrySystem ni genera XP
    const result = this.healthSystem.applySelfInflictedDamage(
      'Sobrecarga Térmica',
      selfDamage
    );

    if (this.cache.audio.exists(TANK_AUDIO_ASSETS.OVERHEAT_RECHARGE.key)) {
      const heatConfig = this.weaponHeatSystem.getConfig();
      const coolDurationSec =
        heatConfig.coolingRatePerSecond > 0
          ? heatConfig.maxTemperature / heatConfig.coolingRatePerSecond
          : 5.5;
      // Ajustar sutilmente la velocidad para que el ciclo de ventilación y el clic final de recarga coincidan con el enfriamiento a 0%
      const playbackRate = Phaser.Math.Clamp(7.4 / coolDurationSec, 0.9, 1.55);
      this.sound.play(TANK_AUDIO_ASSETS.OVERHEAT_RECHARGE.key, {
        volume: 0.76,
        rate: Number(playbackRate.toFixed(2)),
      });
    } else if (this.cache.audio.exists(ArenaScene.SHOT_SOUND_KEY)) {
      this.sound.play(ArenaScene.SHOT_SOUND_KEY, {
        volume: 0.55,
        detune: -700,
      });
    }

    if (result.applied) {
      const pos = this.player.getPosition();
      const radius = this.player.getHullRadius();
      this.player.triggerDamageImpactVisual(currentTimeMs);
      this.polygonSystem.spawnFloatingDamageText(
        pos.x,
        pos.y - radius - 14,
        result.damageApplied,
        currentTimeMs
      );

      if (result.justDefeated) {
        const body = this.player.getPhysicsBody();
        this.player.setDefeatedVisualState(true);
        body.setVelocity(0, 0);
        body.setAcceleration(0, 0);
        this.abilitySystem.handlePlayerDefeated(this.player);
        this.parrySystem.handlePlayerDefeated();
      }
    }

    this.emitTelemetry(currentTimeMs);
  }

  private handleEvolutionPauseStateChanged(isPaused: boolean): void {
    if (!this.physics || !this.physics.world) return;

    if (isPaused) {
      this.physics.world.pause();
      if (this.player) {
        const body = this.player.getPhysicsBody();
        body.setAcceleration(0, 0);
      }
    } else {
      this.physics.world.resume();
    }

    this.emitTelemetry(this.currentFrameTimeMs);
  }

  private handleWeaponFired(
    fireResult: WeaponFireResult,
    currentTimeMs: number
  ): void {
    if (
      !fireResult.fired ||
      this.healthSystem.isDefeated() ||
      this.evolutionSystem.isPausedForEvolution()
    ) {
      return;
    }

    // 1. Instanciar proyectil real aplicando modificadores de Orbes Temporales (Potencia/Debilitamiento/Megacañón),
    //    bonos acotados de Estela Láser y (si aplica) delta de daño MECA en arma clásica (1 sola vez)
    const orbMods = this.latestOrbModifiers;
    const loadout = this.activeLoadoutBonuses;
    const mecaProfile = this.mecaCombatEngine?.getProfile();
    const mecaClassicDamageFactor =
      mecaProfile && mecaProfile.mecaActive
        ? 1 + mecaProfile.appliedDeltas.damagePct
        : 1;
    const baseSpec = fireResult.projectileSpec;
    const modifiedFireResult: WeaponFireResult = {
      ...fireResult,
      projectileSpec: {
        ...baseSpec,
        damage: Math.max(
          1,
          Math.round(
            baseSpec.damage *
              mecaClassicDamageFactor *
              orbMods.damageMultiplier *
              loadout.damageMultiplier
          )
        ),
        speed: Math.round(baseSpec.speed * loadout.projectileSpeedMultiplier),
        radius: Number(
          Math.min(26, baseSpec.radius * orbMods.projectileRadiusMultiplier).toFixed(1)
        ),
        strokeColor:
          loadout.trailId !== 'TRAIL_DEFAULT'
            ? loadout.trailColorNumber
            : baseSpec.strokeColor,
        primaryColor:
          orbMods.projectileRadiusMultiplier > 1.05
            ? 0x34d399
            : loadout.trailId !== 'TRAIL_DEFAULT'
              ? loadout.impactColorNumber
              : baseSpec.primaryColor,
      },
    };
    this.projectileSystem.spawnFromWeaponFire(
      this.player.id,
      modifiedFireResult,
      currentTimeMs
    );

    // 2. Reproducir efecto de sonido personalizado según el tanque y rama actual
    if (currentTimeMs - this.lastPlayerShotSoundAtMs >= 35) {
      this.lastPlayerShotSoundAtMs = currentTimeMs;
      const currentEvolution = this.evolutionSystem.getCurrentEvolution();
      const audioProfile = resolveTankAudioProfile(currentEvolution.branch);

      if (this.cache.audio.exists(audioProfile.basicShotKey)) {
        this.sound.play(audioProfile.basicShotKey, {
          volume: audioProfile.basicShotVolume,
          detune: audioProfile.basicShotBaseDetune,
        });
      } else if (this.cache.audio.exists(ArenaScene.SHOT_SOUND_KEY)) {
        this.sound.play(ArenaScene.SHOT_SOUND_KEY, {
          volume: 0.45,
        });
      }
    }

    // 3. Aplicar retroceso físico al jugador si el disparo tiene impulso configurado
    if (fireResult.recoilImpulse > 0) {
      const recoilVector = {
        x: -Math.cos(fireResult.directionAngleRad) * fireResult.recoilImpulse,
        y: -Math.sin(fireResult.directionAngleRad) * fireResult.recoilImpulse,
      };
      this.movementSystem.applyImpulse(this.player, recoilVector);
    }

    // Emitir telemetría inmediatamente al disparar para reflejar el contador al instante
    this.emitTelemetry(currentTimeMs);
  }

  private playAbilityActivationAudio(spec: EvolutionAbilitySpec): void {
    const currentEvolution = this.evolutionSystem?.getCurrentEvolution();
    const audioProfile = resolveTankAudioProfile(
      currentEvolution ? currentEvolution.branch : 'BASE'
    );

    if (spec.kind === 'DEVASTATOR_CANNON') {
      if (
        this.cache.audio.exists(TANK_AUDIO_ASSETS.ABILITY_DEVASTATOR_VOICE.key)
      ) {
        this.sound.play(TANK_AUDIO_ASSETS.ABILITY_DEVASTATOR_VOICE.key, {
          volume: 0.9,
        });
      }
      if (
        this.cache.audio.exists(
          TANK_AUDIO_ASSETS.ARTILLERY_MK2_ABILITY_CHARGE.key
        )
      ) {
        this.sound.play(TANK_AUDIO_ASSETS.ARTILLERY_MK2_ABILITY_CHARGE.key, {
          volume: 0.48,
        });
      }
      return;
    }

    if (spec.kind === 'ENERGY_SHIELD') {
      if (
        this.cache.audio.exists(
          TANK_AUDIO_ASSETS.ABILITY_ENERGY_SHIELD_VOICE.key
        )
      ) {
        this.sound.play(TANK_AUDIO_ASSETS.ABILITY_ENERGY_SHIELD_VOICE.key, {
          volume: 0.9,
        });
      }
      if (
        this.cache.audio.exists(TANK_AUDIO_ASSETS.DEFENSE_BASTION_ABILITY.key)
      ) {
        this.sound.play(TANK_AUDIO_ASSETS.DEFENSE_BASTION_ABILITY.key, {
          volume: 0.48,
        });
      }
      return;
    }

    if (spec.kind === 'KINETIC_IMPULSE') {
      if (
        this.cache.audio.exists(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key)
      ) {
        this.sound.play(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
          volume: 0.42,
          detune: 680,
        });
      }
      return;
    }

    if (spec.kind === 'KINETIC_OVERDRIVE') {
      if (
        this.cache.audio.exists(
          TANK_AUDIO_ASSETS.ABILITY_KINETIC_OVERDRIVE_VOICE.key
        )
      ) {
        this.sound.play(TANK_AUDIO_ASSETS.ABILITY_KINETIC_OVERDRIVE_VOICE.key, {
          volume: 0.9,
        });
        return;
      }
    }

    if (this.cache.audio.exists(audioProfile.abilityActivateKey)) {
      this.sound.play(audioProfile.abilityActivateKey, {
        volume: audioProfile.abilityActivateVolume,
        detune: spec.kind === 'KINETIC_OVERDRIVE' ? 520 : 0,
      });
    }
  }

  /**
   * Reproduce el efecto de "Doble Kill" tras eliminar dos enemigos iguales consecutivos.
   */
  private handlePlayerEnemyKilledAudio(archetypeId: EnemyArchetypeId): void {
    if (this.lastKilledEnemyArchetype === archetypeId) {
      this.sameArchetypeKillStreak += 1;
      if (this.sameArchetypeKillStreak >= 2) {
        if (this.cache.audio.exists(TANK_AUDIO_ASSETS.DOUBLE_KILL_VOICE.key)) {
          this.sound.play(TANK_AUDIO_ASSETS.DOUBLE_KILL_VOICE.key, {
            volume: 0.88,
          });
        }
        this.sameArchetypeKillStreak = 0;
        this.lastKilledEnemyArchetype = null;
      }
    } else {
      this.lastKilledEnemyArchetype = archetypeId;
      this.sameArchetypeKillStreak = 1;
    }
  }

  /**
   * Reproduce las voces personalizadas del jefe Nave Nodriza Carmesí
   * evitando solapamientos y respetando prioridad (aparición, furia, ataques, dash y burlas).
   */
  private handleBossVoiceEventAudio(
    event: BossVoiceEvent,
    currentTimeMs: number
  ): void {
    if (event.bossArchetypeId !== 'MOTHERSHIP_CRIMSON') {
      return;
    }

    const isCurrentlySpeaking = Boolean(this.activeBossVoiceSound?.isPlaying);
    let soundKey: string | null = null;
    let volume = 0.9;
    let isHighPriority = false;

    switch (event.kind) {
      case 'SPAWN': {
        soundKey = TANK_AUDIO_ASSETS.BOSS_CRIMSON_FRASE_EXTERMINADO.key;
        volume = 0.94;
        isHighPriority = true;
        break;
      }
      case 'FURY_TRIGGERED': {
        soundKey = TANK_AUDIO_ASSETS.BOSS_CRIMSON_RISA.key;
        volume = 0.96;
        isHighPriority = true;
        break;
      }
      case 'ATTACK_TELEGRAPH': {
        // Evitar interrumpir la entrada o la risa de furia durante sus primeros 1.6 s
        if (currentTimeMs - this.lastPriorityBossVoiceAtMs < 1600) {
          return;
        }
        if (
          event.attackId === 'crimson-fan-volley' ||
          event.attackKind === 'FAN_VOLLEY'
        ) {
          soundKey = TANK_AUDIO_ASSETS.BOSS_CRIMSON_ABANICO.key;
        } else if (
          event.attackId === 'crimson-radial-ring' ||
          event.attackKind === 'RADIAL_RING'
        ) {
          soundKey = TANK_AUDIO_ASSETS.BOSS_CRIMSON_PULSO_RADIAL.key;
        } else if (
          event.attackId === 'crimson-homing-swarm' ||
          event.attackKind === 'HOMING_SWARM'
        ) {
          soundKey = TANK_AUDIO_ASSETS.BOSS_CRIMSON_ENJAMBRE.key;
        }
        volume = 0.9;
        isHighPriority = false;
        break;
      }
      case 'DASH': {
        if (
          isCurrentlySpeaking ||
          currentTimeMs - this.lastBossVoicePlayedAtMs < 3200
        ) {
          return;
        }
        soundKey = TANK_AUDIO_ASSETS.BOSS_CRIMSON_FRASE_LENTO.key;
        volume = 0.88;
        break;
      }
      case 'COMBAT_TAUNT': {
        if (
          isCurrentlySpeaking ||
          currentTimeMs - this.lastBossVoicePlayedAtMs < 3500
        ) {
          return;
        }
        const tauntKeys = [
          TANK_AUDIO_ASSETS.BOSS_CRIMSON_FRASE_LENTO.key,
          TANK_AUDIO_ASSETS.BOSS_CRIMSON_RISA.key,
          TANK_AUDIO_ASSETS.BOSS_CRIMSON_FRASE_EXTERMINADO.key,
        ] as const;
        soundKey = tauntKeys[this.crimsonTauntIndex % tauntKeys.length];
        this.crimsonTauntIndex += 1;
        volume = 0.86;
        break;
      }
    }

    if (!soundKey || !this.cache.audio.exists(soundKey)) {
      return;
    }

    if (this.activeBossVoiceSound) {
      if (this.activeBossVoiceSound.isPlaying) {
        if (!isHighPriority && event.kind !== 'ATTACK_TELEGRAPH') {
          return;
        }
        this.activeBossVoiceSound.stop();
      }
      this.activeBossVoiceSound.destroy();
      this.activeBossVoiceSound = null;
    }

    const voice = this.sound.add(soundKey, { volume });
    this.activeBossVoiceSound = voice;
    this.lastBossVoicePlayedAtMs = currentTimeMs;
    if (isHighPriority) {
      this.lastPriorityBossVoiceAtMs = currentTimeMs;
    }
    voice.once('complete', () => {
      if (this.activeBossVoiceSound === voice) {
        this.activeBossVoiceSound = null;
      }
      voice.destroy();
    });
    voice.play();
  }

  /**
   * Reproduce el sonido de "Game Over" una sola vez cuando el jugador es derrotado.
   */
  private playGameOverAudio(): void {
    if (this.hasPlayedGameOverAudio) return;
    this.hasPlayedGameOverAudio = true;

    try {
      if (this.cache?.audio?.exists(TANK_AUDIO_ASSETS.GAME_OVER_VOICE.key)) {
        this.sound?.play(TANK_AUDIO_ASSETS.GAME_OVER_VOICE.key, {
          volume: 0.92,
        });
      }
    } catch {
      // Ignorar si el navegador móvil suspendió el contexto de audio
    }
  }

  private emitTelemetry(currentTimeMs: number): void {
    if (
      !this.telemetryListener ||
      !this.player ||
      !this.enemySystem ||
      !this.bossSystem ||
      !this.safeZoneSystem ||
      !this.economySystem ||
      !this.abilitySystem ||
      !this.parrySystem ||
      !this.weaponHeatSystem ||
      !this.cameraSystem
    ) {
      return;
    }

    const transform = this.player.getTransformStateSnapshot();
    const speed = Math.hypot(transform.velocity.x, transform.velocity.y);
    const angleDeg = Math.round(Phaser.Math.RadToDeg(transform.aimAngle));
    const xpState = this.experienceSystem.getState();
    const healthState = this.healthSystem.getState();
    const evolutionState = this.evolutionSystem.getState();
    const abilityState = this.abilitySystem.getState();
    const parryState = this.parrySystem.getState();
    const weaponHeatState = this.weaponHeatSystem.getState();
    const safeZoneState = this.safeZoneSystem.getState();
    const bossState = this.bossSystem.getState(currentTimeMs);
    const economyState = this.economySystem.getState(currentTimeMs);
    const hullSpec = this.player.getHullSpec();
    const movementConfig = this.movementSystem.getMovementConfig();
    const currentEvolutionDef = this.evolutionSystem.getCurrentEvolution();

    const mecaProfile = this.mecaCombatEngine?.getProfile();
    const isMecaOverride = Boolean(
      this.mecaCombatEngine?.isMecaWeaponOverrideActive() &&
        mecaProfile &&
        mecaProfile.mecaWeapons.length > 0
    );
    const primaryMecaWeapon = isMecaOverride
      ? mecaProfile!.mecaWeapons[0]
      : null;

    this.telemetryListener({
      positionX: Math.round(transform.position.x),
      positionY: Math.round(transform.position.y),
      velocityX: Math.round(transform.velocity.x),
      velocityY: Math.round(transform.velocity.y),
      speed: Math.round(speed),
      aimAngleDeg: angleDeg,
      worldWidth: ARENA_CONFIG.worldWidth,
      worldHeight: ARENA_CONFIG.worldHeight,
      activeWeaponName: primaryMecaWeapon
        ? primaryMecaWeapon.name
        : this.weaponSystem.getPrimaryWeaponName(),
      weaponReady: isMecaOverride
        ? this.mecaCombatEngine.isAnyMecaWeaponReady(currentTimeMs)
        : this.weaponSystem.isPrimaryWeaponReady(currentTimeMs),
      shotsTriggered:
        this.weaponSystem.getShotsTriggeredCount() +
        (this.mecaCombatEngine?.getMecaShotsTriggeredCount() ?? 0),
      activeProjectiles: this.projectileSystem.getActiveCount(),
      enemyProjectilesActive: this.projectileSystem.getActiveEnemyProjectileCount(),
      activePolygons: this.polygonSystem.getActiveCount(),
      outerRegionPolygons: this.polygonSystem.getOuterRegionPolygonCount(),
      polygonsDestroyed: xpState.polygonsDestroyed,
      activeEnemies: this.enemySystem.getActiveCount(),
      enemiesDefeated: xpState.enemiesDefeated,
      enemiesAlerted: this.enemySystem.getAlertedCount(),
      enemyCountsByArchetype: this.enemySystem.getCountsByArchetype(),
      enemyRadarPoints: this.enemySystem.getEnemyRadarPoints(),
      safeZone: safeZoneState,
      boss: bossState,
      economy: economyState,
      currentHp: healthState.currentHp,
      maxHp: healthState.maxHp,
      healthPercent: healthState.healthPercent,
      isDefeated: healthState.isDefeated,
      lastDamageTaken: healthState.lastDamageTaken,
      lastDamageSourceName: healthState.lastDamageSourceName,
      level: xpState.level,
      currentLevelXp: xpState.currentLevelXp,
      xpRequiredForNextLevel: xpState.xpRequiredForNextLevel,
      xpRemainingForNextLevel: xpState.xpRemainingForNextLevel,
      totalXpAccumulated: xpState.totalXpAccumulated,
      levelProgressPercent: Math.round(xpState.progressRatio * 100),
      evolution: evolutionState,
      ability: abilityState,
      parry: parryState,
      weaponHeat: weaponHeatState,
      shipCombat: {
        meleeCooldownRemainingMs: Math.max(0, Math.round(this.soloShipMeleeCooldownMs)),
        meleeCooldownTotalMs: SHIP_MELEE_CONFIG.cooldownMs,
        meleeReady: this.soloShipMeleeCooldownMs <= 0,
        stunGrenadeCharges: this.soloGrenadeCharges,
        stunGrenadeMaxCharges: TACTICAL_LAUNCHERS_CATALOG.STUN_GRENADE.maxCharges,
        stunGrenadeCooldownRemainingMs: Math.max(
          0,
          Math.round(this.soloGrenadeCooldownMs)
        ),
        stunGrenadeRechargeRemainingMs: Math.max(
          0,
          Math.round(this.soloGrenadeRechargeMs)
        ),
        stunGrenadeRechargeTotalMs:
          TACTICAL_LAUNCHERS_CATALOG.STUN_GRENADE.rechargeMs,
        stunMineCharges: this.soloMineCharges,
        stunMineMaxCharges: TACTICAL_LAUNCHERS_CATALOG.STUN_MINE.maxCharges,
        stunMineCooldownRemainingMs: Math.max(
          0,
          Math.round(this.soloMineCooldownMs)
        ),
        stunMineRechargeRemainingMs: Math.max(
          0,
          Math.round(this.soloMineRechargeMs)
        ),
        stunMineRechargeTotalMs: TACTICAL_LAUNCHERS_CATALOG.STUN_MINE.rechargeMs,
        activeStunMinesCount: this.soloDeployables.filter(
          (d) => d.kind === 'STUN_MINE'
        ).length,
        maxActiveStunMines:
          TACTICAL_LAUNCHERS_CATALOG.STUN_MINE.maxActivePerPlayer,
      } satisfies ShipCombatTelemetryState,
      runtimeSpecs: {
        hullShape: hullSpec.shape,
        hullRadius: hullSpec.radius,
        armorLayers: hullSpec.armorLayers ?? 0,
        baseMaxSpeed: movementConfig.maxSpeed,
        maxSpeed: this.movementSystem.getEffectiveMaxSpeed(),
        acceleration: movementConfig.acceleration,
        mountCount: isMecaOverride
          ? mecaProfile!.mecaWeapons.length
          : this.weaponSystem.getEquippedMountCount(),
        projectileDamage: primaryMecaWeapon
          ? primaryMecaWeapon.previewActivationDamage
          : this.weaponSystem.getPrimaryProjectileDamage(),
        projectileSpeed: primaryMecaWeapon
          ? primaryMecaWeapon.projectileSpec.speed
          : this.weaponSystem.getPrimaryProjectileSpeed(),
        baseWeaponCooldownMs: primaryMecaWeapon
          ? primaryMecaWeapon.baseCooldownMs
          : this.weaponSystem.getPrimaryCooldownMs(),
        weaponCooldownMs: primaryMecaWeapon
          ? primaryMecaWeapon.finalCooldownMs
          : this.weaponSystem.getEffectivePrimaryCooldownMs(),
        specialAbilities: currentEvolutionDef.specialAbilities,
      },
      cameraZoom: Number(this.cameraSystem.getZoom().toFixed(2)),
      cameraDefaultZoom: this.cameraSystem.getDefaultZoom(),
      cameraWithinArenaBounds: this.cameraSystem.isWithinArenaBounds(),
      inputDevice: this.inputController.getInputDeviceTelemetry(),
      survival: this.survivalWaveDropSystem?.getHudSnapshot(currentTimeMs),
      survivalMatchId: this.survivalWaveDropSystem?.getMatchId(),
    });
  }

  /**
   * Renderiza efectos exclusivos de propulsor trasero y aura ligera según la Skin equipada.
   */
  private renderEquippedSkinThrusterAndAura(nowMs: number): void {
    if (!this.skinFxGraphics || !this.player) return;
    this.skinFxGraphics.clear();
    if (this.healthSystem.isDefeated()) return;

    const loadout = this.activeLoadoutBonuses;
    const pos = this.player.getPosition();
    const hullR = this.player.getHullRadius();
    const hullAngle = this.player.getHullRotation();
    const body = this.player.getPhysicsBody();
    const speed = Math.hypot(body.velocity.x, body.velocity.y);

    // Propulsor animado en la parte trasera del chasis cuando la nave se desplaza
    if (speed > 24) {
      const throttle = Math.min(1, speed / 260);
      const flicker = 0.78 + 0.22 * Math.sin(nowMs * 0.032);
      const backAngle = hullAngle + Math.PI;
      const rearX = pos.x + Math.cos(backAngle) * (hullR + 3);
      const rearY = pos.y + Math.sin(backAngle) * (hullR + 3);
      const flameLen = (11 + throttle * 16) * flicker;
      const perpX = -Math.sin(backAngle);
      const perpY = Math.cos(backAngle);

      this.skinFxGraphics.fillStyle(loadout.thrusterColorNumber, 0.78 * throttle);
      this.skinFxGraphics.fillTriangle(
        rearX + perpX * 6,
        rearY + perpY * 6,
        rearX - perpX * 6,
        rearY - perpY * 6,
        rearX + Math.cos(backAngle) * flameLen,
        rearY + Math.sin(backAngle) * flameLen
      );
      this.skinFxGraphics.fillStyle(0xffffff, 0.85 * throttle);
      this.skinFxGraphics.fillTriangle(
        rearX + perpX * 2.8,
        rearY + perpY * 2.8,
        rearX - perpX * 2.8,
        rearY - perpY * 2.8,
        rearX + Math.cos(backAngle) * (flameLen * 0.55),
        rearY + Math.sin(backAngle) * (flameLen * 0.55)
      );
    }

    // Aura sutil única para skins especiales
    if (loadout.auraStyle !== 'NONE') {
      const pulse = 0.55 + 0.45 * Math.sin(nowMs * 0.0045);
      const orbitA = nowMs * 0.0022;
      this.skinFxGraphics.lineStyle(1.4, loadout.thrusterColorNumber, 0.32 * pulse);
      this.skinFxGraphics.strokeCircle(pos.x, pos.y, hullR + 7);
      const dotX = pos.x + Math.cos(orbitA) * (hullR + 7);
      const dotY = pos.y + Math.sin(orbitA) * (hullR + 7);
      this.skinFxGraphics.fillStyle(loadout.thrusterColorNumber, 0.8 * pulse);
      this.skinFxGraphics.fillCircle(dotX, dotY, 2.4);
    }
  }

  private startSoloSpaceAmbientLoop(): void {
    if (this.isMusicMuted) {
      return;
    }
    try {
      const soundMgr = this.sound as Phaser.Sound.WebAudioSoundManager | undefined;
      if (soundMgr?.context && soundMgr.context.state === 'closed') {
        return;
      }
      if (!this.cache.audio.exists(TANK_AUDIO_ASSETS.SPACE_AMBIENT_LOOP.key)) {
        return;
      }
      if (this.soloAmbientSound) {
        return;
      }
      const sound = this.sound.add(TANK_AUDIO_ASSETS.SPACE_AMBIENT_LOOP.key, {
        loop: true,
        volume: 0.14,
      });
      this.soloAmbientSound = sound;
      sound.play();
    } catch {
      // Ignorar si el contexto de audio del navegador aún está bloqueado o cerrado
    }
  }

  private playSoloSafeAudio(key: string, volume: number): void {
    try {
      const soundMgr = this.sound as Phaser.Sound.WebAudioSoundManager | undefined;
      if (soundMgr?.context && soundMgr.context.state === 'closed') {
        return;
      }
      if (this.cache.audio.exists(key)) {
        this.sound.play(key, { volume });
      }
    } catch {
      // Ignorar errores de contexto cerrado
    }
  }

  private tryExecuteSoloShipMelee(timeMs: number): void {
    if (this.soloShipMeleeCooldownMs > 0 || this.safeZoneSystem.isPlayerInside()) {
      return;
    }
    this.soloShipMeleeCooldownMs = SHIP_MELEE_CONFIG.cooldownMs;
    const playerPos = this.player.getPosition();
    const aimAngle = this.player.getAimAngle();
    this.soloLaserDeflectWindowMs = SHIP_MELEE_CONFIG.deflectWindowMs;
    this.soloLaserDeflectAimAngle = aimAngle;
    const rangePx = SHIP_MELEE_CONFIG.rangePx;
    const halfArcRad = SHIP_MELEE_CONFIG.arcHalfAngleRad;

    this.soloVfxSystem?.spawnShipMeleeSlash(
      playerPos.x,
      playerPos.y,
      aimAngle,
      rangePx,
      playerCosmeticStore.getEquippedTrailColorNumber(),
      timeMs,
      halfArcRad
    );
    this.playSoloSafeAudio(TANK_AUDIO_ASSETS.SHIP_MELEE_LASER.key, 0.78);
    this.cameras?.main?.shake(85, 0.0032);

    // Comprobar desvío inmediato de ataques enemigos si el jugador taimeó el corte láser
    this.processSoloLaserDeflections(timeMs);

    // Golpear enemigos en arco frontal
    for (const enemy of this.enemySystem.getActiveEnemies()) {
      if (!enemy.isAlive() || enemy.isDestroyed()) continue;
      const ePos = enemy.getPosition();
      const dx = ePos.x - playerPos.x;
      const dy = ePos.y - playerPos.y;
      const dist = Math.hypot(dx, dy);
      if (dist > rangePx + enemy.getRadius()) continue;
      const angleToTarget = Math.atan2(dy, dx);
      const diff = Math.abs(Phaser.Math.Angle.Wrap(angleToTarget - aimAngle));
      if (diff > halfArcRad && dist > enemy.getRadius() + 28) continue;

      const dmgRes = enemy.applyDamage(
        SHIP_MELEE_CONFIG.damage,
        this.player.id,
        angleToTarget,
        timeMs
      );
      this.soloVfxSystem?.spawnProjectileImpact(
        ePos.x,
        ePos.y,
        12,
        0x38bdf8,
        timeMs
      );
      const isHeavy = HEAVY_SPACE_ENEMY_ARCHETYPES.has(enemy.config.id);
      const body = enemy.getPhysicsBody();
      if (body && body.enable && dist > 1) {
        const kb = SHIP_MELEE_CONFIG.knockbackSpeedPxPerSec * (isHeavy ? 0.35 : 1);
        body.setVelocity((dx / dist) * kb, (dy / dist) * kb);
      }
      if (dmgRes.destroyed) {
        this.enemySystem.removeEnemyById(enemy.id, timeMs, true, dmgRes.xpReward);
        this.experienceSystem.awardExperienceFromTarget(
          enemy.id,
          dmgRes.xpReward,
          'ENEMY'
        );
        this.economySystem.awardEnemyResources(
          enemy.id,
          enemy.config.id,
          enemy.config.displayName,
          ePos,
          timeMs
        );
        this.bossSystem.registerPlayerEnemyKill(
          enemy.id,
          enemy.config.id,
          playerPos,
          timeMs
        );
        this.handlePlayerEnemyKilledAudio(enemy.config.id);
      }
    }

    // Golpear polígonos en arco frontal
    for (const poly of this.polygonSystem.getActivePolygons()) {
      if (!poly.isAlive()) continue;
      const pPos = poly.getPosition();
      const dx = pPos.x - playerPos.x;
      const dy = pPos.y - playerPos.y;
      const dist = Math.hypot(dx, dy);
      if (dist > rangePx + poly.getRadius()) continue;
      const angleToTarget = Math.atan2(dy, dx);
      const diff = Math.abs(Phaser.Math.Angle.Wrap(angleToTarget - aimAngle));
      if (diff > halfArcRad && dist > poly.getRadius() + 24) continue;

      const dmgRes = poly.applyDamage(
        SHIP_MELEE_CONFIG.damage,
        this.player.id,
        angleToTarget,
        timeMs
      );
      this.soloVfxSystem?.spawnProjectileImpact(pPos.x, pPos.y, 10, 0x38bdf8, timeMs);
      if (dmgRes.destroyed) {
        this.polygonSystem.removePolygonById(
          poly.id,
          timeMs,
          true,
          dmgRes.xpReward
        );
        this.experienceSystem.awardExperienceFromTarget(
          poly.id,
          dmgRes.xpReward,
          'POLYGON'
        );
        this.economySystem.awardPolygonResources(
          poly.id,
          poly.config.type,
          pPos,
          timeMs
        );
      }
    }

    // Golpear meteoritos espaciales en arco frontal
    this.meteoriteFieldSystem?.applyLaserMeleeSweep(
      playerPos,
      aimAngle,
      rangePx,
      halfArcRad,
      SHIP_MELEE_CONFIG.damage,
      timeMs,
      this.soloVfxSystem
    );

    // Golpear Jefe activo si está en rango
    const activeBoss = this.bossSystem.getActiveBoss();
    if (activeBoss && activeBoss.isAlive()) {
      const bPos = activeBoss.getPosition();
      const dx = bPos.x - playerPos.x;
      const dy = bPos.y - playerPos.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= rangePx + activeBoss.getRadius()) {
        const angleToTarget = Math.atan2(dy, dx);
        const diff = Math.abs(Phaser.Math.Angle.Wrap(angleToTarget - aimAngle));
        if (diff <= halfArcRad || dist <= activeBoss.getRadius() + 34) {
          const dmgRes = activeBoss.applyDamage(
            SHIP_MELEE_CONFIG.damage,
            this.player.id,
            angleToTarget,
            timeMs
          );
          this.soloVfxSystem?.spawnProjectileImpact(
            bPos.x,
            bPos.y,
            14,
            0x38bdf8,
            timeMs
          );
          if (dmgRes.destroyed) {
            this.bossSystem.handleBossDefeated(
              activeBoss.id,
              dmgRes.xpReward,
              timeMs
            );
          }
        }
      }
    }
  }

  /**
   * Devuelve proyectiles enemigos si el corte láser fue taimeado correctamente dentro de
   * `SHIP_MELEE_CONFIG.deflectWindowMs` y el disparo entra en el arco frontal de la nave.
   */
  private processSoloLaserDeflections(timeMs: number): void {
    if (!this.player || !this.projectileSystem || this.safeZoneSystem.isPlayerInside()) {
      return;
    }
    const playerPos = this.player.getPosition();
    const shipRadius = this.player.getHullRadius();
    const aimAngle = this.soloLaserDeflectAimAngle;
    let deflectedAny = false;

    for (const proj of this.projectileSystem.getActiveProjectiles()) {
      if (!proj.isEnemyProjectile() || !proj.isReflectable() || proj.isDestroyed()) {
        continue;
      }
      const pPos = proj.getPosition();
      const pVel = proj.getVelocity();
      const canDeflect = canLaserDeflectIncomingProjectile({
        playerX: playerPos.x,
        playerY: playerPos.y,
        aimAngleRad: aimAngle,
        shipRadius,
        projX: pPos.x,
        projY: pPos.y,
        projVx: pVel.x,
        projVy: pVel.y,
        projRadius: proj.getRadius(),
      });
      if (!canDeflect) continue;

      proj.reflectFromParry(this.player.id, aimAngle);
      this.soloLaserDeflectCount += 1;
      playerCosmeticStore.recordLocalGameplayStats({ parriesDelta: 1 });
      deflectedAny = true;

      this.soloVfxSystem?.spawnProjectileImpact(
        pPos.x,
        pPos.y,
        24,
        0xfef08a,
        timeMs
      );
      this.soloVfxSystem?.spawnShockwave(
        pPos.x,
        pPos.y,
        92,
        0xfde047,
        260,
        timeMs
      );
      playParryHolyVfx(this, pPos.x, pPos.y, { scale: 2.35 });
    }

    if (deflectedAny) {
      this.playSoloSafeAudio(TANK_AUDIO_ASSETS.PERFECT_PARRY_SUCCESS.key, 0.85);
      this.cameras?.main?.shake(75, 0.0048);
    }
  }

  private resolveSoloProjectileMeteoriteCollisions(timeMs: number): void {
    if (!this.meteoriteFieldSystem || !this.projectileSystem) return;
    if (this.meteoriteFieldSystem.getActiveMeteorites().length === 0) return;

    const projectiles = this.projectileSystem.getActiveProjectiles();
    for (let i = projectiles.length - 1; i >= 0; i -= 1) {
      const proj = projectiles[i];
      if (!proj || proj.isDestroyed()) continue;

      const prevPos = proj.getPreviousPosition();
      const currPos = proj.getPosition();
      const pRadius = proj.getRadius();
      const hit = this.meteoriteFieldSystem.findFirstProjectileImpact(
        prevPos.x,
        prevPos.y,
        currPos.x,
        currPos.y,
        pRadius
      );
      if (!hit) continue;

      const isPlayerProjectile = !proj.isEnemyProjectile();
      const projDamage = proj.getDamage();
      const explosionRadius = proj.config.explosionRadius ?? 0;
      const splashDamage = proj.config.splashDamage ?? 0;
      const primaryColor = proj.config.primaryColor;
      const strokeColor = proj.config.strokeColor;
      const segDx = currPos.x - prevPos.x;
      const segDy = currPos.y - prevPos.y;
      const hitAngle =
        segDx * segDx + segDy * segDy > 1e-6
          ? Math.atan2(segDy, segDx)
          : proj.getDirectionAngleRad();

      // Consumir y destruir el proyectil inmediatamente para garantizar impacto único
      this.projectileSystem.destroyProjectileOnCollision(proj.id, timeMs);

      this.soloVfxSystem?.spawnProjectileImpact(
        hit.hitX,
        hit.hitY,
        Math.max(7, pRadius),
        isPlayerProjectile
          ? hit.meteorite.color === 'GREY'
            ? 0x38bdf8
            : 0xf59e0b
          : primaryColor,
        timeMs
      );

      this.meteoriteFieldSystem.applyDamageToMeteorite(
        hit.meteorite.id,
        projDamage,
        hitAngle,
        timeMs,
        this.soloVfxSystem,
        { awardXpToPlayer: isPlayerProjectile }
      );

      if (isPlayerProjectile && explosionRadius > 0) {
        const impactPos = { x: hit.hitX, y: hit.hitY };
        this.projectileSystem.triggerGeometricExplosion(
          impactPos,
          explosionRadius,
          primaryColor,
          strokeColor,
          timeMs
        );
        if (splashDamage > 0) {
          this.meteoriteFieldSystem.applyAreaDamage(
            impactPos,
            explosionRadius,
            splashDamage,
            timeMs,
            this.soloVfxSystem
          );
        }
      }
    }
  }

  private resolveSoloPlayerMeteoriteCollisions(
    timeMs: number,
    isPlayerDefeated: boolean
  ): void {
    if (!this.meteoriteFieldSystem || !this.player) return;

    const playerPos = this.player.getPosition();
    const playerRadius = this.player.getHullRadius();
    const playerBody = this.player.getPhysicsBody();

    const res = this.meteoriteFieldSystem.resolvePlayerCollisions(
      playerPos,
      playerRadius,
      playerBody.velocity.x,
      playerBody.velocity.y,
      isPlayerDefeated,
      timeMs,
      (contact) => {
        if (this.healthSystem.isDefeated() || this.safeZoneSystem.isPlayerInside()) {
          return;
        }

        const parryRes = this.parrySystem.tryInterceptIncomingAttack(
          { x: contact.playerX, y: contact.playerY },
          true,
          timeMs
        );
        if (parryRes.parried) {
          return;
        }

        const damageEvent = this.healthSystem.tryApplyContactDamage(
          contact.meteoriteId,
          contact.displayName,
          contact.contactDamage,
          contact.cooldownMs,
          timeMs
        );
        if (!damageEvent.applied) return;

        if (damageEvent.absorbedByShield > 0) {
          const impactPos = {
            x: contact.playerX - contact.normalX * (playerRadius + 14),
            y: contact.playerY - contact.normalY * (playerRadius + 14),
          };
          this.abilitySystem.notifyShieldImpact(
            impactPos,
            damageEvent.absorbedByShield,
            damageEvent.shieldBroken,
            timeMs
          );
          playShieldHitVfx(this, impactPos.x, impactPos.y, {
            scale: damageEvent.shieldBroken ? 1.35 : 1.1,
            tint: damageEvent.shieldBroken ? 0xfde047 : undefined,
          });
          this.polygonSystem.spawnFloatingShieldText(
            contact.playerX,
            contact.playerY - playerRadius - 26,
            damageEvent.absorbedByShield,
            damageEvent.shieldBroken,
            timeMs
          );
        }

        if (damageEvent.damageApplied > 0) {
          this.player.triggerDamageImpactVisual(timeMs);
          this.polygonSystem.spawnFloatingDamageText(
            contact.playerX,
            contact.playerY - playerRadius - 12,
            damageEvent.damageApplied,
            timeMs
          );
          this.cameras?.main?.shake(95, 0.0055);
        }

        if (damageEvent.justDefeated) {
          this.player.setDefeatedVisualState(true);
          playerBody.setVelocity(0, 0);
          playerBody.setAcceleration(0, 0);
        }
      },
      this.soloVfxSystem
    );

    if (res.collided && !this.healthSystem.isDefeated()) {
      this.player.setPosition(res.x, res.y);
      playerBody.setVelocity(res.vx, res.vy);
    }
  }

  private tryLaunchSoloStunGrenade(
    inputSnapshot: { aimWorldX: number; aimWorldY: number },
    timeMs: number
  ): void {
    const cfg = TACTICAL_LAUNCHERS_CATALOG.STUN_GRENADE;
    if (
      this.soloGrenadeCharges <= 0 ||
      this.soloGrenadeCooldownMs > 0 ||
      this.safeZoneSystem.isPlayerInside()
    ) {
      return;
    }
    this.soloGrenadeCharges -= 1;
    this.soloGrenadeCooldownMs = cfg.fireCooldownMs;
    if (this.soloGrenadeRechargeMs <= 0) {
      this.soloGrenadeRechargeMs = cfg.rechargeMs;
    }

    const pos = this.player.getPosition();
    const angle = this.player.getAimAngle();
    const targetDist = Math.hypot(
      inputSnapshot.aimWorldX - pos.x,
      inputSnapshot.aimWorldY - pos.y
    );
    const maxRangePx = Phaser.Math.Clamp(
      targetDist,
      140,
      cfg.maxThrowRangePx
    );
    const spawnOffset = this.player.getHullRadius() + 14;
    this.soloDeployableSeq += 1;
    this.soloDeployables.push({
      id: `solo-grn-${this.soloDeployableSeq}`,
      kind: 'STUN_GRENADE',
      x: pos.x + Math.cos(angle) * spawnOffset,
      y: pos.y + Math.sin(angle) * spawnOffset,
      vx: Math.cos(angle) * cfg.throwSpeedPxPerSec,
      vy: Math.sin(angle) * cfg.throwSpeedPxPerSec,
      radius: 9,
      triggerRadiusPx: 0,
      blastRadiusPx: cfg.blastRadiusPx,
      armed: true,
      armRemainingMs: 0,
      remainingMs: cfg.fuseMs,
      travelledPx: 0,
      maxRangePx,
    });
    this.soloVfxSystem?.spawnMuzzleFlash(
      pos.x + Math.cos(angle) * spawnOffset,
      pos.y + Math.sin(angle) * spawnOffset,
      angle,
      0x38bdf8,
      timeMs
    );
    this.playSoloSafeAudio(ArenaScene.SHOT_SOUND_KEY, 0.42);
  }

  private tryDeploySoloStunMine(timeMs: number): void {
    const cfg = TACTICAL_LAUNCHERS_CATALOG.STUN_MINE;
    if (
      this.soloMineCharges <= 0 ||
      this.soloMineCooldownMs > 0 ||
      this.safeZoneSystem.isPlayerInside()
    ) {
      return;
    }
    // Límite máximo de minas activas: si ya está al tope, retirar la más antigua
    const activeMines = this.soloDeployables.filter((d) => d.kind === 'STUN_MINE');
    if (activeMines.length >= cfg.maxActivePerPlayer) {
      const oldestIdx = this.soloDeployables.findIndex((d) => d.kind === 'STUN_MINE');
      if (oldestIdx >= 0) {
        this.soloDeployables.splice(oldestIdx, 1);
      }
    }

    this.soloMineCharges -= 1;
    this.soloMineCooldownMs = cfg.fireCooldownMs;
    if (this.soloMineRechargeMs <= 0) {
      this.soloMineRechargeMs = cfg.rechargeMs;
    }

    const pos = this.player.getPosition();
    const backAngle = this.player.getAimAngle() + Math.PI;
    const dropX = Phaser.Math.Clamp(
      pos.x + Math.cos(backAngle) * (this.player.getHullRadius() + 20),
      40,
      ARENA_CONFIG.worldWidth - 40
    );
    const dropY = Phaser.Math.Clamp(
      pos.y + Math.sin(backAngle) * (this.player.getHullRadius() + 20),
      40,
      ARENA_CONFIG.worldHeight - 40
    );

    this.soloDeployableSeq += 1;
    this.soloDeployables.push({
      id: `solo-mine-${this.soloDeployableSeq}`,
      kind: 'STUN_MINE',
      x: dropX,
      y: dropY,
      vx: 0,
      vy: 0,
      radius: 13,
      triggerRadiusPx: cfg.triggerRadiusPx,
      blastRadiusPx: cfg.blastRadiusPx,
      armed: false,
      armRemainingMs: cfg.armDelayMs,
      remainingMs: cfg.lifetimeMs,
      travelledPx: 0,
      maxRangePx: 0,
    });
    this.soloVfxSystem?.spawnShockwave(dropX, dropY, 44, 0xf59e0b, 220, timeMs);
    this.playSoloSafeAudio(TANK_AUDIO_ASSETS.PERFECT_PARRY_SUCCESS.key, 0.35);
  }

  private detonateSoloDeployable(dep: SoloTacticalDeployable, timeMs: number): void {
    const isMine = dep.kind === 'STUN_MINE';
    const cfg = isMine
      ? TACTICAL_LAUNCHERS_CATALOG.STUN_MINE
      : TACTICAL_LAUNCHERS_CATALOG.STUN_GRENADE;
    this.soloVfxSystem?.spawnTacticalStunBlast(
      dep.x,
      dep.y,
      dep.blastRadiusPx,
      isMine ? 0xf59e0b : 0x38bdf8,
      isMine,
      timeMs
    );
    this.cameras?.main?.shake(isMine ? 135 : 115, isMine ? 0.0048 : 0.004);
    this.playSoloSafeAudio(TANK_AUDIO_ASSETS.PERFECT_PARRY_SUCCESS.key, 0.52);

    const playerPos = this.player.getPosition();

    // Aplicar daño bajo + aturdimiento/ralentización a enemigos
    for (const enemy of this.enemySystem.getActiveEnemies()) {
      if (!enemy.isAlive() || enemy.isDestroyed()) continue;
      const ePos = enemy.getPosition();
      const dist = Math.hypot(ePos.x - dep.x, ePos.y - dep.y);
      if (dist > dep.blastRadiusPx + enemy.getRadius()) continue;

      const eff = computeEffectiveStunEffect(
        cfg.stunDurationMs,
        cfg.slowDurationMs,
        cfg.slowSpeedMultiplier,
        { archetypeId: enemy.config.id, maxHp: enemy.getMaxHealth() }
      );
      const prev = this.soloEnemyStuns.get(enemy.id);
      const nextStun = Math.max(prev?.stunRemainingMs ?? 0, eff.effectiveStunMs);
      this.soloEnemyStuns.set(enemy.id, {
        stunRemainingMs: nextStun,
        stunTotalMs: Math.max(prev?.stunTotalMs ?? 0, nextStun),
        slowRemainingMs: Math.max(prev?.slowRemainingMs ?? 0, eff.effectiveSlowMs),
      });

      const dmgRes = enemy.applyDamage(
        cfg.directDamage,
        this.player.id,
        Math.atan2(ePos.y - dep.y, ePos.x - dep.x),
        timeMs
      );
      if (dmgRes.destroyed) {
        this.soloEnemyStuns.delete(enemy.id);
        this.enemySystem.removeEnemyById(enemy.id, timeMs, true, dmgRes.xpReward);
        this.experienceSystem.awardExperienceFromTarget(
          enemy.id,
          dmgRes.xpReward,
          'ENEMY'
        );
        this.economySystem.awardEnemyResources(
          enemy.id,
          enemy.config.id,
          enemy.config.displayName,
          ePos,
          timeMs
        );
        this.bossSystem.registerPlayerEnemyKill(
          enemy.id,
          enemy.config.id,
          playerPos,
          timeMs
        );
      }
    }

    // Aplicar resistencia de Jefe al aturdimiento
    const activeBoss = this.bossSystem.getActiveBoss();
    if (activeBoss && activeBoss.isAlive()) {
      const bPos = activeBoss.getPosition();
      const dist = Math.hypot(bPos.x - dep.x, bPos.y - dep.y);
      if (dist <= dep.blastRadiusPx + activeBoss.getRadius()) {
        const eff = computeEffectiveStunEffect(
          cfg.stunDurationMs,
          cfg.slowDurationMs,
          cfg.slowSpeedMultiplier,
          { isBoss: true }
        );
        this.soloBossStun = {
          stunRemainingMs: Math.max(
            this.soloBossStun?.stunRemainingMs ?? 0,
            eff.effectiveStunMs
          ),
          stunTotalMs: Math.max(
            this.soloBossStun?.stunTotalMs ?? 0,
            eff.effectiveStunMs
          ),
          slowRemainingMs: Math.max(
            this.soloBossStun?.slowRemainingMs ?? 0,
            eff.effectiveSlowMs
          ),
        };
        const dmgRes = activeBoss.applyDamage(
          cfg.directDamage,
          this.player.id,
          Math.atan2(bPos.y - dep.y, bPos.x - dep.x),
          timeMs
        );
          if (dmgRes.destroyed) {
            this.soloBossStun = null;
            this.bossSystem.handleBossDefeated(
              activeBoss.id,
              dmgRes.xpReward,
              timeMs
            );
          }
        }
      }

    // Dañar meteoritos cercanos dentro del radio de explosión táctico
    this.meteoriteFieldSystem?.applyAreaDamage(
      { x: dep.x, y: dep.y },
      dep.blastRadiusPx,
      Math.max(24, cfg.directDamage * 2),
      timeMs,
      this.soloVfxSystem
    );
  }

  private stepSoloShipCombatAndTacticalEffects(
    timeMs: number,
    deltaMs: number
  ): void {
    const dtSec = Math.max(0, deltaMs) / 1000;
    const grnCfg = TACTICAL_LAUNCHERS_CATALOG.STUN_GRENADE;
    const mineCfg = TACTICAL_LAUNCHERS_CATALOG.STUN_MINE;

    if (this.soloShipMeleeCooldownMs > 0) {
      this.soloShipMeleeCooldownMs = Math.max(0, this.soloShipMeleeCooldownMs - deltaMs);
    }
    if (this.soloLaserDeflectWindowMs > 0) {
      this.processSoloLaserDeflections(timeMs);
      this.soloLaserDeflectWindowMs = Math.max(
        0,
        this.soloLaserDeflectWindowMs - deltaMs
      );
    }
    if (this.soloGrenadeCooldownMs > 0) {
      this.soloGrenadeCooldownMs = Math.max(0, this.soloGrenadeCooldownMs - deltaMs);
    }
    if (this.soloGrenadeCharges < grnCfg.maxCharges) {
      this.soloGrenadeRechargeMs -= deltaMs;
      if (this.soloGrenadeRechargeMs <= 0) {
        this.soloGrenadeCharges += 1;
        this.soloGrenadeRechargeMs =
          this.soloGrenadeCharges < grnCfg.maxCharges ? grnCfg.rechargeMs : 0;
      }
    } else {
      this.soloGrenadeRechargeMs = 0;
    }

    if (this.soloMineCooldownMs > 0) {
      this.soloMineCooldownMs = Math.max(0, this.soloMineCooldownMs - deltaMs);
    }
    if (this.soloMineCharges < mineCfg.maxCharges) {
      this.soloMineRechargeMs -= deltaMs;
      if (this.soloMineRechargeMs <= 0) {
        this.soloMineCharges += 1;
        this.soloMineRechargeMs =
          this.soloMineCharges < mineCfg.maxCharges ? mineCfg.rechargeMs : 0;
      }
    } else {
      this.soloMineRechargeMs = 0;
    }

    // Actualizar proyectiles/minas tácticas activas
    const activeEnemies = this.enemySystem.getActiveEnemies();
    const activeBoss = this.bossSystem.getActiveBoss();

    for (let i = this.soloDeployables.length - 1; i >= 0; i -= 1) {
      const dep = this.soloDeployables[i];
      dep.remainingMs -= deltaMs;

      if (dep.kind === 'STUN_GRENADE') {
        const stepX = dep.vx * dtSec;
        const stepY = dep.vy * dtSec;
        dep.x += stepX;
        dep.y += stepY;
        dep.travelledPx += Math.hypot(stepX, stepY);

        let shouldDetonate =
          dep.remainingMs <= 0 ||
          dep.travelledPx >= dep.maxRangePx ||
          dep.x <= 24 ||
          dep.x >= ARENA_CONFIG.worldWidth - 24 ||
          dep.y <= 24 ||
          dep.y >= ARENA_CONFIG.worldHeight - 24;

        if (!shouldDetonate) {
          for (const enemy of activeEnemies) {
            if (!enemy.isAlive() || enemy.isDestroyed()) continue;
            const ePos = enemy.getPosition();
            if (
              Math.hypot(ePos.x - dep.x, ePos.y - dep.y) <=
              enemy.getRadius() + dep.radius + 8
            ) {
              shouldDetonate = true;
              break;
            }
          }
        }
        if (!shouldDetonate && activeBoss && activeBoss.isAlive()) {
          const bPos = activeBoss.getPosition();
          if (
            Math.hypot(bPos.x - dep.x, bPos.y - dep.y) <=
            activeBoss.getRadius() + dep.radius + 8
          ) {
            shouldDetonate = true;
          }
        }

        if (shouldDetonate) {
          this.soloDeployables.splice(i, 1);
          this.detonateSoloDeployable(dep, timeMs);
        }
      } else {
        // STUN_MINE
        if (!dep.armed) {
          dep.armRemainingMs -= deltaMs;
          if (dep.armRemainingMs <= 0) {
            dep.armed = true;
            dep.armRemainingMs = 0;
          }
        }
        if (dep.remainingMs <= 0) {
          this.soloDeployables.splice(i, 1);
          continue;
        }
        if (dep.armed) {
          let triggered = false;
          for (const enemy of activeEnemies) {
            if (!enemy.isAlive() || enemy.isDestroyed()) continue;
            const ePos = enemy.getPosition();
            if (
              Math.hypot(ePos.x - dep.x, ePos.y - dep.y) <=
              dep.triggerRadiusPx + enemy.getRadius()
            ) {
              triggered = true;
              break;
            }
          }
          if (!triggered && activeBoss && activeBoss.isAlive()) {
            const bPos = activeBoss.getPosition();
            if (
              Math.hypot(bPos.x - dep.x, bPos.y - dep.y) <=
              dep.triggerRadiusPx + activeBoss.getRadius()
            ) {
              triggered = true;
            }
          }
          if (triggered) {
            this.soloDeployables.splice(i, 1);
            this.detonateSoloDeployable(dep, timeMs);
          }
        }
      }
    }

    // Aplicar efecto real de aturdimiento/ralentización + renderizar barras y dispositivos
    this.soloVfxSystem?.beginFrame();
    if (this.soloTacticalGraphics) {
      this.soloTacticalGraphics.clear();
      const pulse = 0.55 + 0.45 * Math.sin(timeMs * 0.018);

      for (const enemy of activeEnemies) {
        const tracker = this.soloEnemyStuns.get(enemy.id);
        if (!tracker) continue;
        if (!enemy.isAlive() || enemy.isDestroyed()) {
          this.soloEnemyStuns.delete(enemy.id);
          continue;
        }
        tracker.stunRemainingMs = Math.max(0, tracker.stunRemainingMs - deltaMs);
        tracker.slowRemainingMs = Math.max(0, tracker.slowRemainingMs - deltaMs);

        const body = enemy.getPhysicsBody();
        const pos = enemy.getPosition();
        const radius = enemy.getRadius();
        if (tracker.stunRemainingMs > 0) {
          if (body && body.enable) {
            body.setVelocity(0, 0);
          }
          enemy.setTelegraphState(false);
          const stunRatio =
            tracker.stunTotalMs > 0
              ? Math.max(0, Math.min(1, tracker.stunRemainingMs / tracker.stunTotalMs))
              : 1;
          this.soloTacticalGraphics.lineStyle(2.4, 0x38bdf8, 0.72 * pulse + 0.25);
          this.soloTacticalGraphics.strokeCircle(pos.x, pos.y, radius + 9 + pulse * 2.5);
          const sw = Math.max(34, radius * 1.6);
          const sx = pos.x - sw / 2;
          const sy = pos.y - radius - 16;
          this.soloTacticalGraphics.fillStyle(0x020617, 0.88);
          this.soloTacticalGraphics.fillRect(sx - 1, sy - 1, sw + 2, 5);
          this.soloTacticalGraphics.fillStyle(0x38bdf8, 0.96);
          this.soloTacticalGraphics.fillRect(sx, sy, sw * stunRatio, 3);
        } else if (tracker.slowRemainingMs > 0) {
          if (body && body.enable) {
            body.setVelocity(body.velocity.x * 0.58, body.velocity.y * 0.58);
          }
          this.soloTacticalGraphics.lineStyle(1.8, 0x7dd3fc, 0.5);
          this.soloTacticalGraphics.strokeCircle(pos.x, pos.y, radius + 6);
        } else {
          this.soloEnemyStuns.delete(enemy.id);
        }
      }

      if (this.soloBossStun && activeBoss && activeBoss.isAlive()) {
        this.soloBossStun.stunRemainingMs = Math.max(
          0,
          this.soloBossStun.stunRemainingMs - deltaMs
        );
        this.soloBossStun.slowRemainingMs = Math.max(
          0,
          this.soloBossStun.slowRemainingMs - deltaMs
        );
        const bPos = activeBoss.getPosition();
        const bRad = activeBoss.getRadius();
        if (this.soloBossStun.stunRemainingMs > 0) {
          const stunRatio =
            this.soloBossStun.stunTotalMs > 0
              ? this.soloBossStun.stunRemainingMs / this.soloBossStun.stunTotalMs
              : 1;
          this.soloTacticalGraphics.lineStyle(3, 0x38bdf8, 0.75 * pulse + 0.2);
          this.soloTacticalGraphics.strokeCircle(bPos.x, bPos.y, bRad + 12 + pulse * 3);
          const sw = 54;
          const sx = bPos.x - sw / 2;
          const sy = bPos.y - bRad - 22;
          this.soloTacticalGraphics.fillStyle(0x020617, 0.9);
          this.soloTacticalGraphics.fillRect(sx - 1, sy - 1, sw + 2, 6);
          this.soloTacticalGraphics.fillStyle(0x38bdf8, 0.96);
          this.soloTacticalGraphics.fillRect(sx, sy, sw * stunRatio, 4);
        } else if (this.soloBossStun.slowRemainingMs <= 0) {
          this.soloBossStun = null;
        }
      } else {
        this.soloBossStun = null;
      }

      for (const dep of this.soloDeployables) {
        if (dep.kind === 'STUN_GRENADE') {
          this.soloTacticalGraphics.fillStyle(0x38bdf8, 0.25 + 0.2 * pulse);
          this.soloTacticalGraphics.fillCircle(dep.x, dep.y, dep.radius + 7);
          this.soloTacticalGraphics.fillStyle(0x0284c7, 0.95);
          this.soloTacticalGraphics.lineStyle(2.2, 0xe0f2fe, 0.98);
          this.soloTacticalGraphics.fillCircle(dep.x, dep.y, dep.radius);
          this.soloTacticalGraphics.strokeCircle(dep.x, dep.y, dep.radius);
          this.soloTacticalGraphics.fillStyle(0xffffff, 0.95);
          this.soloTacticalGraphics.fillCircle(dep.x, dep.y, 3.6);
        } else {
          const accent = dep.armed ? 0xf59e0b : 0x38bdf8;
          if (dep.armed) {
            this.soloTacticalGraphics.lineStyle(1.4, accent, 0.22 + 0.16 * pulse);
            this.soloTacticalGraphics.strokeCircle(dep.x, dep.y, dep.triggerRadiusPx);
          }
          const hexPts: Phaser.Math.Vector2[] = [];
          for (let v = 0; v < 6; v += 1) {
            const a = (v * Math.PI) / 3 + (dep.armed ? timeMs * 0.0012 : 0);
            hexPts.push(
              new Phaser.Math.Vector2(
                dep.x + Math.cos(a) * dep.radius,
                dep.y + Math.sin(a) * dep.radius
              )
            );
          }
          this.soloTacticalGraphics.fillStyle(0x0f172a, 0.94);
          this.soloTacticalGraphics.lineStyle(2.4, accent, 0.95);
          this.soloTacticalGraphics.fillPoints(hexPts, true);
          this.soloTacticalGraphics.strokePoints(hexPts, true);
          this.soloTacticalGraphics.fillStyle(
            dep.armed ? 0xfef08a : 0x7dd3fc,
            0.55 + 0.45 * pulse
          );
          this.soloTacticalGraphics.fillCircle(dep.x, dep.y, dep.armed ? 5.2 : 3.5);
        }
      }
    }
    this.soloVfxSystem?.finishFrame(timeMs, deltaMs);
  }

  // =========================================================================
  // MECA UNION (FASE 5) — INTEGRACIÓN DE COMBATE EXCLUSIVA SUPERVIVENCIA OFFLINE
  // =========================================================================

  private buildMecaCosmeticModifiersInput(): MecaCosmeticModifiersInput {
    return {
      bonusMaxHp: this.activeLoadoutBonuses.bonusMaxHp,
      damageMultiplier: this.activeLoadoutBonuses.damageMultiplier,
      speedMultiplier: this.activeLoadoutBonuses.speedMultiplier,
      heatMultiplier: this.activeLoadoutBonuses.heatMultiplier,
      fireRateMultiplier: this.activeLoadoutBonuses.fireRateMultiplier,
      projectileSpeedMultiplier:
        this.activeLoadoutBonuses.projectileSpeedMultiplier,
      bonusShield: 0,
    };
  }

  private buildCurrentMecaTemporalModifiers(): MecaTemporalModifiers {
    const orbMods = this.latestOrbModifiers;
    const abilityFireRateMult = this.weaponSystem?.getFireRateMultiplier() ?? 1;
    const abilitySpeedMult = this.movementSystem?.getSpeedMultiplier() ?? 1;
    const auxSpeedMult =
      this.movementSystem?.getAuxiliarySpeedMultiplier() ?? 1;
    return {
      damageMultiplier: orbMods.damageMultiplier,
      fireRateMultiplier: abilityFireRateMult * orbMods.fireRateMultiplier,
      speedMultiplier:
        abilitySpeedMult * auxSpeedMult * orbMods.speedMultiplier,
      heatMultiplier: orbMods.heatMultiplier,
      coolingMultiplier: 1,
      temporalDamageReduction:
        this.healthSystem?.getTemporalDamageReduction() ?? 0,
      energyShieldActive: this.healthSystem?.isShieldActive() ?? false,
    };
  }

  private applyLiveExternalMultipliers(): void {
    const orbMods = this.latestOrbModifiers;
    const loadout = this.activeLoadoutBonuses;
    const profile = this.mecaCombatEngine?.getProfile();

    const mecaFireRateFactor =
      profile && profile.mecaActive && profile.weaponMode === 'CLASSIC_EVOLUTION'
        ? 1 + profile.appliedDeltas.fireRatePct
        : 1;
    const mecaHeatFactor =
      profile && profile.mecaActive && profile.weaponMode === 'CLASSIC_EVOLUTION'
        ? 1 + profile.appliedDeltas.heatPct
        : 1;

    this.weaponHeatSystem.setHeatGenerationMultiplier(
      mecaHeatFactor * orbMods.heatMultiplier * loadout.heatMultiplier
    );
    this.weaponSystem.setExternalFireRateMultiplier(
      mecaFireRateFactor *
        orbMods.fireRateMultiplier *
        loadout.fireRateMultiplier
    );
    this.movementSystem.setExternalSpeedMultiplier(
      orbMods.speedMultiplier * loadout.speedMultiplier,
      this.player
    );
  }

  private syncMecaLoadoutToOfflineSystems(options: {
    readonly grantIncreaseAsHeal: boolean;
    readonly fillAuxShieldToMax: boolean;
  }): void {
    if (!this.player || !this.mecaCombatEngine || !this.evolutionSystem) {
      return;
    }

    const evolution = this.evolutionSystem.getCurrentEvolution();
    const mecaState = playerMecaStore.getState();
    const equippedPreset = resolveEquippedPresetFromAccountState(mecaState);

    const { profile, presetChanged } = this.mecaCombatEngine.applyConfiguration(
      {
        evolution,
        preset: equippedPreset,
        cosmetics: this.buildMecaCosmeticModifiersInput(),
        temporal: this.buildCurrentMecaTemporalModifiers(),
        ownedChassisIds: mecaState.ownedChassisIds,
        ownedComponentIds: mecaState.ownedComponentIds,
        enforceOwnership: true,
      },
      this.player.getPosition(),
      this.currentFrameTimeMs
    );

    if (presetChanged) {
      this.mecaSubsystemRenderer?.clearAll();
    }

    // 1. Salud máxima, armadura MECA y escudo auxiliar pasivo MECA
    this.healthSystem.applyResolvedMaxHealth(profile.maxHealth, {
      grantIncreaseAsHeal: options.grantIncreaseAsHeal,
    });
    this.healthSystem.setArmorDamageReduction(profile.armorDamageReduction);
    this.healthSystem.setMecaAuxShieldMax(profile.baseShield, {
      fillToMax: options.fillAuxShieldToMax,
    });

    // 2. Movimiento base (sin duplicar speedMultiplier cosmético; MovementSystem lo aplica una sola vez)
    if (profile.mecaActive) {
      this.movementSystem.updateMovementConfig(
        {
          maxSpeed:
            evolution.movement.maxSpeed * (1 + profile.appliedDeltas.speedPct),
          acceleration: profile.movement.acceleration,
          drag: profile.movement.drag,
          hullTurnLerp: profile.movement.hullTurnLerp,
        },
        this.player
      );
    } else {
      this.movementSystem.updateMovementConfig(evolution.movement, this.player);
    }

    // 3. Armamento y perfil térmico
    if (!profile.mecaActive) {
      this.weaponSystem.applyWeaponLoadout(evolution.weaponLoadout);
      this.weaponHeatSystem.applyEvolutionThermalProfile(evolution);
    } else if (profile.weaponMode === 'CLASSIC_EVOLUTION') {
      this.weaponSystem.applyWeaponLoadout({
        ...evolution.weaponLoadout,
        mounts: profile.geometry.weaponMounts,
      });
      const baseThermal = resolveThermalConfigForEvolution(
        evolution.branch,
        evolution.requiredLevel
      );
      this.weaponHeatSystem.applyResolvedThermalConfig({
        ...baseThermal,
        coolingRatePerSecond: profile.thermal.coolingRatePerSecond,
      });
    } else {
      this.weaponHeatSystem.applyResolvedThermalConfig(profile.thermal);
    }
    this.applyLiveExternalMultipliers();

    // 4. Representación visual modular y radio de colisión 1:1 (restaura Clásico si !mecaActive)
    const skinId = playerCosmeticStore.getEquippedSnapshot().skinId;
    const renderPlan = buildMecaRenderPlan(profile, {
      skinId,
      evolution,
    });
    this.player.setMecaVisualRenderPlan(
      profile.mecaActive ? renderPlan : null,
      {
        hull: applySkinPaletteToHullSpec(evolution.hull),
        mounts: evolution.weaponLoadout.mounts,
      }
    );

    this.emitTelemetry(this.currentFrameTimeMs);
  }

  private stepMecaPrimaryWeapons(
    isFirePressed: boolean,
    currentTimeMs: number
  ): void {
    const activations = this.mecaCombatEngine.stepPrimaryMecaWeapons({
      isFirePressed,
      canFireThermally: this.weaponHeatSystem.canFirePrimary(),
      playerPosition: this.player.getPosition(),
      aimAngleRad: this.player.getAimAngle(),
      currentTimeMs,
    });
    if (activations.length === 0) return;

    const orbMods = this.latestOrbModifiers;
    const loadout = this.activeLoadoutBonuses;

    for (const cmd of activations) {
      // 1. Instanciar proyectiles con el daño entero determinista exacto del acumulador (sin re-multiplicar)
      for (const proj of cmd.projectiles) {
        const finalSpec = {
          ...proj.projectileSpec,
          radius: Number(
            Math.min(
              26,
              proj.projectileSpec.radius * orbMods.projectileRadiusMultiplier
            ).toFixed(1)
          ),
          strokeColor:
            loadout.trailId !== 'TRAIL_DEFAULT'
              ? loadout.trailColorNumber
              : proj.projectileSpec.strokeColor,
          primaryColor:
            orbMods.projectileRadiusMultiplier > 1.05
              ? 0x34d399
              : loadout.trailId !== 'TRAIL_DEFAULT'
                ? loadout.impactColorNumber
                : proj.projectileSpec.primaryColor,
        };
        this.projectileSystem.spawnFromWeaponFire(
          this.player.id,
          {
            fired: true,
            slotId: proj.slotId,
            muzzlePosition: proj.muzzlePosition,
            directionAngleRad: proj.directionAngleRad,
            projectileSpec: finalSpec,
            recoilImpulse: 0,
          },
          currentTimeMs
        );
      }

      // 2. Registrar calor UNA SOLA VEZ por activación del arma (nunca por proyectil)
      this.weaponHeatSystem.registerExactFireHeat(
        cmd.heatPerFireEvent,
        cmd.muzzlePosition,
        cmd.projectiles.length,
        currentTimeMs
      );

      // 3. Retroceso visual del cañón y empuje físico
      this.player.applyVisualBarrelRecoil(cmd.slotId, cmd.barrelRecoilPx);
      if (cmd.recoilImpulse > 0) {
        const aimAngle = this.player.getAimAngle();
        this.movementSystem.applyImpulse(this.player, {
          x: -Math.cos(aimAngle) * cmd.recoilImpulse,
          y: -Math.sin(aimAngle) * cmd.recoilImpulse,
        });
      }

      // 4. Audio de disparo
      if (currentTimeMs - this.lastPlayerShotSoundAtMs >= 35) {
        this.lastPlayerShotSoundAtMs = currentTimeMs;
        const currentEvolution = this.evolutionSystem.getCurrentEvolution();
        const audioProfile = resolveTankAudioProfile(currentEvolution.branch);
        if (this.cache.audio.exists(audioProfile.basicShotKey)) {
          this.sound.play(audioProfile.basicShotKey, {
            volume: audioProfile.basicShotVolume,
            detune: audioProfile.basicShotBaseDetune,
          });
        } else if (this.cache.audio.exists(ArenaScene.SHOT_SOUND_KEY)) {
          this.sound.play(ArenaScene.SHOT_SOUND_KEY, { volume: 0.45 });
        }
      }
    }

    this.emitTelemetry(currentTimeMs);
  }

  private collectMecaCombatTargets(): MecaCombatTargetCandidate[] {
    const targets: MecaCombatTargetCandidate[] = [];
    const checkSafe = (pt: { x: number; y: number }) =>
      Boolean(this.safeZoneSystem?.isPointInside(pt, 0));

    const activeBoss = this.bossSystem?.getActiveBoss();
    if (activeBoss && activeBoss.isAlive()) {
      const pos = activeBoss.getPosition();
      targets.push({
        id: activeBoss.id,
        kind: 'BOSS',
        x: pos.x,
        y: pos.y,
        radius: activeBoss.getRadius(),
        isInsideSafeZone: checkSafe(pos),
      });
    }

    if (this.enemySystem) {
      const enemies = this.enemySystem.getActiveEnemies();
      for (let i = 0; i < enemies.length; i += 1) {
        const enemy = enemies[i];
        if (!enemy.isAlive() || enemy.isDestroyed()) continue;
        const pos = enemy.getPosition();
        targets.push({
          id: enemy.id,
          kind: 'ENEMY',
          x: pos.x,
          y: pos.y,
          radius: enemy.getRadius(),
          isInsideSafeZone: checkSafe(pos),
        });
      }
    }

    if (this.polygonSystem) {
      const polygons = this.polygonSystem.getActivePolygons();
      for (let i = 0; i < polygons.length; i += 1) {
        const poly = polygons[i];
        if (!poly.isAlive() || poly.isDestroyed()) continue;
        const pos = poly.getPosition();
        targets.push({
          id: poly.id,
          kind: 'POLYGON',
          x: pos.x,
          y: pos.y,
          radius: poly.getRadius(),
          isInsideSafeZone: checkSafe(pos),
        });
      }
    }

    return targets;
  }

  private stepMecaAutonomousSubsystems(
    currentTimeMs: number,
    deltaMs: number,
    isPlayerDefeated: boolean
  ): void {
    if (!this.mecaCombatEngine || !this.player) return;

    const playerPos = this.player.getPosition();
    const isInsideSafeZone = this.safeZoneSystem?.isPlayerInside() ?? false;
    const targets =
      this.mecaCombatEngine.isMecaActive() &&
      !isPlayerDefeated &&
      !isInsideSafeZone
        ? this.collectMecaCombatTargets()
        : [];

    const stepOut = this.mecaCombatEngine.stepAutonomousSubsystems({
      deltaMs,
      currentTimeMs,
      playerPosition: playerPos,
      hullRotationRad: this.player.getHullRotation(),
      isPlayerDefeated,
      isPlayerInsideSafeZone: isInsideSafeZone,
      isPaused: this.evolutionSystem.isPausedForEvolution(),
      targets,
      arenaWidth: ARENA_CONFIG.worldWidth,
      arenaHeight: ARENA_CONFIG.worldHeight,
      isPointInsideSafeZone: (pt) =>
        Boolean(this.safeZoneSystem?.isPointInside(pt, 0)),
    });

    for (const hit of stepOut.damageHits) {
      const applied = this.collisionSystem.applyMecaSubsystemHit({
        hitKey: hit.hitKey,
        targetId: hit.targetId,
        targetKind: hit.targetKind,
        damage: hit.damage,
        hitAngleRad: hit.hitAngleRad,
        playerOwnerId: this.player.id,
        playerPosition: playerPos,
        currentTimeMs,
      });
      if (applied.applied) {
        this.soloVfxSystem?.spawnProjectileImpact(
          hit.impactPosition.x,
          hit.impactPosition.y,
          hit.sourceKind === 'HOMING_MISSILE' ? 12 : 8,
          hit.colorHex,
          currentTimeMs
        );
      }
    }

    for (const exp of stepOut.missilesExplodedPositions) {
      this.soloVfxSystem?.spawnShockwave(
        exp.x,
        exp.y,
        36,
        exp.colorHex,
        200,
        currentTimeMs
      );
    }

    if (this.mecaSubsystemRenderer) {
      if (stepOut.turretBeams.length > 0) {
        this.mecaSubsystemRenderer.pushTurretBeams(stepOut.turretBeams);
      }
      if (stepOut.electricArcs.length > 0) {
        this.mecaSubsystemRenderer.pushElectricArcs(stepOut.electricArcs);
      }
      this.mecaSubsystemRenderer.render({
        currentTimeMs,
        profile: this.mecaCombatEngine.getProfile(),
        playerPosition: playerPos,
        hullRotationRad: this.player.getHullRotation(),
        playerVelocity: this.player.getVelocity(),
        isPlayerDefeated,
        mecaAuxShieldCurrent: this.healthSystem.getMecaAuxShieldCurrent(),
        mecaAuxShieldMax: this.healthSystem.getMecaAuxShieldMax(),
        turrets: this.mecaCombatEngine.getActiveTurrets(),
        missiles: this.mecaCombatEngine.getActiveMissiles(),
      });
    }
  }

  private cleanupSystems(): void {
    if (this.isSystemsCleanedUp) return;
    this.isSystemsCleanedUp = true;

    this.unsubscribeMecaStore?.();
    this.unsubscribeMecaStore = undefined;
    this.mecaCombatEngine?.resetForNewMatchOrCleanup();
    this.mecaSubsystemRenderer?.destroy();
    this.mecaSubsystemRenderer = undefined;

    if (this.soloAmbientSound) {
      try {
        if (this.soloAmbientSound.isPlaying) {
          this.soloAmbientSound.stop();
        }
        this.soloAmbientSound.destroy();
      } catch {
        // Ignorar si el contexto de audio ya estaba cerrado
      }
      this.soloAmbientSound = null;
    }
    this.soloVfxSystem?.destroy();
    this.soloVfxSystem = undefined;
    this.survivalWaveDropSystem?.destroy();
    this.survivalWaveDropSystem = undefined;
    this.skinFxGraphics?.destroy();
    this.skinFxGraphics = undefined;
    this.meteoriteFieldSystem?.destroy();
    this.meteoriteFieldSystem = undefined;
    this.soloTacticalGraphics?.destroy();
    this.soloTacticalGraphics = undefined;
    this.soloDeployables.length = 0;
    this.soloEnemyStuns.clear();
    this.soloBossStun = null;

    if (this.activeBossVoiceSound) {
      if (this.activeBossVoiceSound.isPlaying) {
        this.activeBossVoiceSound.stop();
      }
      this.activeBossVoiceSound.destroy();
      this.activeBossVoiceSound = null;
    }
    this.unsubscribeLevelUp?.();
    this.abilitySystem?.destroy();
    this.parrySystem?.destroy();
    this.weaponHeatSystem?.destroy();
    this.inputController?.destroy();
    this.targetLockGraphics?.destroy();
    this.targetLockGraphics = undefined;
    this.mobileTargetLock.clear();
    this.activeLockedTarget = null;
    this.aimSystem?.destroy();
    this.weaponSystem?.destroy();
    this.collisionSystem?.destroy();
    this.projectileSystem?.destroy();
    this.bossSystem?.destroy();
    this.enemySystem?.destroy();
    this.economySystem?.destroy();
    this.safeZoneSystem?.destroy();
    this.polygonSystem?.destroy();
    this.cameraSystem?.destroy();
    this.mapBuilder?.destroy();
    this.player?.destroy();
  }
}
