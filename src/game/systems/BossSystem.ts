import Phaser from 'phaser';
import { ArenaConfigSpec } from '../config/ArenaConfig';
import {
  ALL_BOSS_ARCHETYPE_IDS,
  BOSS_ARCHETYPE_BY_ENEMY_FAMILY,
  BOSS_ARCHETYPES,
  BOSS_CRIMSON_RING_PROJECTILE,
  BOSS_SOLAR_SALVO_PROJECTILE,
  BOSS_TITAN_SHRAPNEL_PROJECTILE,
  BOSS_VOID_LANCE_PROJECTILE,
  BOSS_VORTEX_BLADE_PROJECTILE,
  KILLS_PER_FAMILY_FOR_BOSS,
} from '../config/BossConfig';
import { ACTIVE_ENEMY_ARCHETYPE_IDS } from '../config/EnemyConfig';
import { BossEntity } from '../entities/BossEntity';
import { PlayerEntity } from '../entities/PlayerEntity';
import {
  BossArchetypeConfigSpec,
  BossArchetypeId,
  BossAttackConfigSpec,
  BossBannerNotificationSnapshot,
  BossSpawnWarningSnapshot,
  BossSystemTelemetryState,
  EnemyArchetypeId,
  ProjectileConfigSpec,
  Vector2D,
} from '../types/GameTypes';
import { ProjectileSystem } from './ProjectileSystem';
import { SafeZoneSystem } from './SafeZoneSystem';

export interface BossAreaHazardHitEvent {
  readonly sourceId: string;
  readonly sourceName: string;
  readonly damage: number;
  readonly epicenter: Vector2D;
  readonly knockbackForce: number;
}

export type BossVoiceEventKind =
  | 'SPAWN'
  | 'ATTACK_TELEGRAPH'
  | 'FURY_TRIGGERED'
  | 'DASH'
  | 'COMBAT_TAUNT';

export interface BossVoiceEvent {
  readonly bossArchetypeId: BossArchetypeId;
  readonly kind: BossVoiceEventKind;
  readonly attackId?: string;
  readonly attackKind?: BossAttackConfigSpec['kind'];
}

export interface BossSystemCallbacks {
  readonly onAreaHazardHitPlayer?: (
    event: BossAreaHazardHitEvent,
    currentTimeMs: number
  ) => void;
  readonly onBossRewardGranted?: (
    bossConfig: BossArchetypeConfigSpec,
    currentTimeMs: number
  ) => void;
  readonly onBossShotAudio?: (isHeavy: boolean) => void;
  readonly onBossVoiceEvent?: (event: BossVoiceEvent, currentTimeMs: number) => void;
  readonly onStateChanged?: () => void;
}

interface PendingBombardmentZone {
  id: string;
  bossId: string;
  bossName: string;
  x: number;
  y: number;
  radiusPx: number;
  damage: number;
  primaryColor: number;
  strokeColor: number;
  createdAtMs: number;
  detonateAtMs: number;
  shrapnelSpec?: ProjectileConfigSpec;
  shrapnelCount: number;
}

interface BossDestructionExplosion {
  x: number;
  y: number;
  baseRadius: number;
  primaryColor: number;
  strokeColor: number;
  coreColor: number;
  createdAtMs: number;
  durationMs: number;
}

interface FloatingBossNotice {
  textObj: Phaser.GameObjects.Text;
  startY: number;
  createdAtMs: number;
  durationMs: number;
}

interface ActiveAttackRuntime {
  attackSpec: BossAttackConfigSpec;
  phase: 'TELEGRAPH' | 'EXECUTING';
  phaseStartedAtMs: number;
  telegraphDurationMs: number;
  executeDurationMs: number;
  lockedAimAngleRad: number;
  spiralWavesFired: number;
  lungeDamageApplied: boolean;
}

interface ActiveDashRuntime {
  phase: 'TELEGRAPH' | 'DASHING';
  startedAtMs: number;
  telegraphDurationMs: number;
  dashDurationMs: number;
  directionAngleRad: number;
  speedPxPerSec: number;
}

/**
 * Sistema modular avanzado de Jefes (Boss System).
 * - Lleva contadores independientes de bajas causadas por el jugador para cada una de las 5 familias.
 * - Cada 10 bajas de una familia activa o encola el jefe correspondiente (máximo 1 jefe activo a la vez).
 * - Orquesta aviso previo de aparición, 3 ataques diferenciados por jefe, Fase de Furia (< 30 % HP),
 *   combinación de ataques en Furia, DASH con aviso direccional, exclusión de Zona Segura y recompensas.
 */
export class BossSystem {
  private readonly scene: Phaser.Scene;
  private readonly arenaConfig: ArenaConfigSpec;
  private readonly projectileSystem: ProjectileSystem;
  private readonly safeZoneSystem: SafeZoneSystem;
  private readonly callbacks: BossSystemCallbacks;

  private readonly physicsGroup: Phaser.Physics.Arcade.Group;
  private readonly hazardGraphics: Phaser.GameObjects.Graphics;

  private readonly countedEnemyKillIds: Set<string> = new Set();
  private readonly rewardedBossIds: Set<string> = new Set();
  private readonly familyKillCounts: Record<EnemyArchetypeId, number> = {
    SENTINEL_SCOUT: 0,
    VANGUARD_STRIKER: 0,
    INTERCEPTOR_VELOZ: 0,
    COLOSO_BLINDADO: 0,
    FRANCOTIRADOR: 0,
    APEX_BOSS: 0,
  };
  private readonly defeatedBossCounts: Record<BossArchetypeId, number> = {
    MOTHERSHIP_CRIMSON: 0,
    DESTROYER_SOLAR: 0,
    PREDATOR_VORTEX: 0,
    TITAN_SIEGE: 0,
    EYE_VOID: 0,
  };

  private activeBoss: BossEntity | null = null;
  private activeAttack: ActiveAttackRuntime | null = null;
  private activeDash: ActiveDashRuntime | null = null;
  private readonly attackReadyAtMs: Map<string, number> = new Map();
  private nextAttackIndexCursor: number = 0;
  private dashReadyAtMs: number = 0;
  private strafeDirection: number = 1;
  private nextStrafeFlipAtMs: number = 0;
  private nextCombatTauntAtMs: number = 0;

  private queuedBossIds: BossArchetypeId[] = [];
  private spawnWarning: {
    archetypeId: BossArchetypeId;
    x: number;
    y: number;
    startedAtMs: number;
    durationMs: number;
  } | null = null;
  private nextQueueCheckAtMs: number = 0;

  private bombardmentZones: PendingBombardmentZone[] = [];
  private destructionExplosions: BossDestructionExplosion[] = [];
  private floatingNotices: FloatingBossNotice[] = [];
  private unlockedRewards: string[] = [];
  private bannerNotification: {
    kind: BossBannerNotificationSnapshot['kind'];
    bossName: string;
    subtitle: string;
    rewardText: string | null;
    isEnraged: boolean;
    expiresAtMs: number;
  } | null = null;

  private bossSequence: number = 0;
  private zoneSequence: number = 0;

  constructor(
    scene: Phaser.Scene,
    arenaConfig: ArenaConfigSpec,
    projectileSystem: ProjectileSystem,
    safeZoneSystem: SafeZoneSystem,
    callbacks: BossSystemCallbacks = {}
  ) {
    this.scene = scene;
    this.arenaConfig = arenaConfig;
    this.projectileSystem = projectileSystem;
    this.safeZoneSystem = safeZoneSystem;
    this.callbacks = callbacks;

    this.physicsGroup = this.scene.physics.add.group({
      runChildUpdate: false,
    });
    this.hazardGraphics = this.scene.add.graphics();
    this.hazardGraphics.setDepth(15);
  }

  public getActiveBoss(): BossEntity | null {
    return this.activeBoss && this.activeBoss.isAlive()
      ? this.activeBoss
      : null;
  }

  public hasActiveOrIncomingBoss(): boolean {
    return (
      (this.activeBoss !== null && this.activeBoss.isAlive()) ||
      this.spawnWarning !== null
    );
  }

  /**
   * Registra una eliminación de tanque enemigo causada exclusivamente por el jugador.
   * Garantiza que cada enemigo cuente una única vez y que al llegar a cada múltiplo de 10
   * se active o se ponga en cola el jefe correspondiente a esa familia.
   */
  public registerPlayerEnemyKill(
    enemyId: string,
    archetypeId: EnemyArchetypeId,
    playerPosition: Vector2D,
    currentTimeMs: number
  ): {
    readonly counted: boolean;
    readonly newFamilyCount: number;
    readonly triggeredBossId: BossArchetypeId | null;
    readonly queued: boolean;
  } {
    if (this.countedEnemyKillIds.has(enemyId)) {
      return {
        counted: false,
        newFamilyCount: this.familyKillCounts[archetypeId] ?? 0,
        triggeredBossId: null,
        queued: false,
      };
    }

    this.countedEnemyKillIds.add(enemyId);
    if (this.countedEnemyKillIds.size > 3000) {
      const oldest = this.countedEnemyKillIds.values().next().value;
      if (oldest) {
        this.countedEnemyKillIds.delete(oldest);
      }
    }

    const updatedCount = (this.familyKillCounts[archetypeId] ?? 0) + 1;
    this.familyKillCounts[archetypeId] = updatedCount;

    const bossArchetypeId = BOSS_ARCHETYPE_BY_ENEMY_FAMILY[archetypeId];
    if (
      bossArchetypeId &&
      updatedCount > 0 &&
      updatedCount % KILLS_PER_FAMILY_FOR_BOSS === 0
    ) {
      const enqueueResult = this.triggerOrQueueBossEncounter(
        bossArchetypeId,
        playerPosition,
        currentTimeMs
      );
      this.callbacks.onStateChanged?.();
      return {
        counted: true,
        newFamilyCount: updatedCount,
        triggeredBossId: bossArchetypeId,
        queued: enqueueResult.queued,
      };
    }

    this.callbacks.onStateChanged?.();
    return {
      counted: true,
      newFamilyCount: updatedCount,
      triggeredBossId: null,
      queued: false,
    };
  }

  /**
   * Activa inmediatamente el aviso de aparición de un jefe o lo añade a la cola
   * si ya hay otro jefe activo o en fase de aparición.
   */
  public triggerOrQueueBossEncounter(
    bossArchetypeId: BossArchetypeId,
    playerPosition: Vector2D,
    currentTimeMs: number
  ): { readonly startedImmediately: boolean; readonly queued: boolean } {
    if (this.hasActiveOrIncomingBoss()) {
      this.queuedBossIds.push(bossArchetypeId);
      const spec = BOSS_ARCHETYPES[bossArchetypeId];
      this.spawnFloatingNotice(
        playerPosition.x,
        playerPosition.y - 68,
        `EN COLA: ${spec.displayName.toUpperCase()}`,
        '#fbbf24',
        currentTimeMs
      );
      return { startedImmediately: false, queued: true };
    }

    this.startBossSpawnWarning(bossArchetypeId, playerPosition, currentTimeMs, 1900);
    return { startedImmediately: true, queued: false };
  }

  /**
   * Utilidad para el panel de pruebas: fuerza la aparición inmediata de un jefe concreto
   * (reemplazando cualquier jefe activo de prueba para poder inspeccionar los 5 jefes con rapidez).
   */
  public forceSpawnBossForTesting(
    bossArchetypeId: BossArchetypeId,
    playerPosition: Vector2D,
    currentTimeMs: number
  ): BossEntity {
    if (this.activeBoss) {
      this.cleanupActiveBossEntity();
    }
    this.spawnWarning = null;
    this.bombardmentZones = [];
    const spawnPos = this.selectSafeBossSpawnPosition(
      BOSS_ARCHETYPES[bossArchetypeId].radius,
      playerPosition
    );
    return this.instantiateBossEntity(
      bossArchetypeId,
      spawnPos,
      currentTimeMs
    );
  }

  /**
   * Fuerza al jefe activo a ejecutar inmediatamente uno de sus 3 ataques (0, 1 o 2) para pruebas.
   */
  public forceBossAttackForTesting(
    attackIndex: 0 | 1 | 2,
    player: PlayerEntity,
    currentTimeMs: number
  ): string | null {
    const boss = this.getActiveBoss();
    if (!boss) return null;

    const attackSpec = boss.config.attacks[attackIndex];
    if (!attackSpec) return null;

    this.activeDash = null;
    boss.setDashVisualState(false, false, 0, 0);
    boss.setChargingLungeState(false);

    this.beginBossAttack(boss, attackSpec, player.getPosition(), currentTimeMs);
    this.callbacks.onStateChanged?.();
    return attackSpec.name;
  }

  /**
   * Fuerza al jefe activo a entrar en Fase de Furia (< 30 % HP) inmediatamente para pruebas.
   */
  public forceBossFuryForTesting(currentTimeMs: number): boolean {
    const boss = this.getActiveBoss();
    if (!boss) return false;

    boss.forceHealthToFuryThresholdForTesting();
    this.checkAndActivateFuryPhase(boss, currentTimeMs);
    this.callbacks.onStateChanged?.();
    return boss.getIsEnraged();
  }

  /**
   * Fuerza al jefe activo a ejecutar un DASH táctico con indicador direccional previo.
   */
  public forceBossDashForTesting(
    player: PlayerEntity,
    currentTimeMs: number
  ): boolean {
    const boss = this.getActiveBoss();
    if (!boss) return false;

    this.startBossDash(boss, player.getPosition(), currentTimeMs, true);
    this.callbacks.onStateChanged?.();
    return true;
  }

  public update(
    player: PlayerEntity,
    isPlayerDefeated: boolean,
    currentTimeMs: number,
    deltaMs: number
  ): void {
    const safeDeltaMs = Math.max(0, Math.min(deltaMs, 100));
    const playerPos = player.getPosition();

    // 1. Procesar cola de jefes pendientes si no hay jefe activo ni alerta en curso
    if (
      !this.hasActiveOrIncomingBoss() &&
      this.queuedBossIds.length > 0 &&
      currentTimeMs >= this.nextQueueCheckAtMs
    ) {
      const nextBossId = this.queuedBossIds.shift();
      if (nextBossId) {
        this.startBossSpawnWarning(nextBossId, playerPos, currentTimeMs, 1900);
      }
    }

    // 2. Actualizar alerta previa de aparición del jefe en el suelo
    if (this.spawnWarning) {
      const elapsed = currentTimeMs - this.spawnWarning.startedAtMs;
      if (elapsed >= this.spawnWarning.durationMs) {
        const warning = this.spawnWarning;
        this.spawnWarning = null;
        this.instantiateBossEntity(
          warning.archetypeId,
          { x: warning.x, y: warning.y },
          currentTimeMs
        );
      }
    }

    // 3. Actualizar jefe activo, su IA, ataques, fase de furia, DASH y barrera de Zona Segura
    const boss = this.getActiveBoss();
    if (boss) {
      this.checkAndActivateFuryPhase(boss, currentTimeMs);
      this.updateActiveBossAI(
        boss,
        playerPos,
        isPlayerDefeated,
        currentTimeMs,
        safeDeltaMs
      );
      this.enforceSafeZoneExclusionForBoss(boss, currentTimeMs);
      boss.updateVisuals(currentTimeMs, safeDeltaMs);
    }

    // 4. Actualizar zonas de bombardeo activas en el mapa
    this.updateBombardmentZones(currentTimeMs);

    // 5. Renderizar señales en el suelo y efectos de destrucción
    this.renderWorldHazardsAndWarnings(currentTimeMs);
    this.updateFloatingNotices(currentTimeMs);
  }

  /**
   * Notifica la derrota del jefe activo, asegura entrega única de experiencia y recompensa especial,
   * incrementa los contadores y programa el siguiente encuentro en cola si existiera.
   */
  public handleBossDefeated(
    bossId: string,
    xpAwarded: number,
    currentTimeMs: number
  ): {
    readonly alreadyProcessed: boolean;
    readonly specialRewardName: string | null;
  } {
    const boss = this.activeBoss;
    if (!boss || boss.id !== bossId || this.rewardedBossIds.has(bossId)) {
      return { alreadyProcessed: true, specialRewardName: null };
    }

    this.rewardedBossIds.add(bossId);
    const bossConfig = boss.config;
    const pos = boss.getPosition();

    this.defeatedBossCounts[bossConfig.id] =
      (this.defeatedBossCounts[bossConfig.id] ?? 0) + 1;

    if (!this.unlockedRewards.includes(bossConfig.specialReward.name)) {
      this.unlockedRewards.push(bossConfig.specialReward.name);
    }

    this.destructionExplosions.push({
      x: pos.x,
      y: pos.y,
      baseRadius: bossConfig.radius,
      primaryColor: bossConfig.primaryColor,
      strokeColor: bossConfig.furyStrokeColor,
      coreColor: bossConfig.coreColor,
      createdAtMs: currentTimeMs,
      durationMs: 720,
    });

    this.spawnFloatingNotice(
      pos.x,
      pos.y - 24,
      `¡${bossConfig.displayName.toUpperCase()} DERROTADO! +${xpAwarded} XP`,
      '#fef08a',
      currentTimeMs
    );

    this.bannerNotification = {
      kind: 'BOSS_DEFEATED',
      bossName: bossConfig.displayName,
      subtitle: `Victoria · +${xpAwarded} XP`,
      rewardText: `${bossConfig.specialReward.name}: ${bossConfig.specialReward.description}`,
      isEnraged: false,
      expiresAtMs: currentTimeMs + 3600,
    };

    this.callbacks.onBossRewardGranted?.(bossConfig, currentTimeMs);

    // Limpiar entidad del jefe derrotado y preparar el siguiente de la cola tras breve pausa
    this.cleanupActiveBossEntity();
    this.bombardmentZones = [];
    this.nextQueueCheckAtMs = currentTimeMs + 1600;
    this.callbacks.onStateChanged?.();

    return {
      alreadyProcessed: false,
      specialRewardName: bossConfig.specialReward.name,
    };
  }

  public applyRadialShockwavePushToBoss(
    epicenter: Vector2D,
    radiusPx: number,
    pushForce: number,
    currentTimeMs: number
  ): number {
    const boss = this.getActiveBoss();
    if (!boss) return 0;

    const bossPos = boss.getPosition();
    const dx = bossPos.x - epicenter.x;
    const dy = bossPos.y - epicenter.y;
    const dist = Math.hypot(dx, dy);
    const effectiveRadius = radiusPx + boss.getRadius();

    if (dist <= effectiveRadius) {
      const nx = dist > 0.001 ? dx / dist : 1;
      const ny = dist > 0.001 ? dy / dist : 0;
      const falloff = Phaser.Math.Clamp(
        1 - dist / Math.max(1, effectiveRadius),
        0.3,
        1
      );
      const body = boss.getPhysicsBody();
      if (body && body.enable) {
        body.setVelocity(
          body.velocity.x + nx * pushForce * 0.55 * falloff,
          body.velocity.y + ny * pushForce * 0.55 * falloff
        );
      }
      this.enforceSafeZoneExclusionForBoss(boss, currentTimeMs);
      return 1;
    }

    return 0;
  }

  public getState(currentTimeMs: number): BossSystemTelemetryState {
    const familyKillsTowardsNextBoss: Record<EnemyArchetypeId, number> = {
      SENTINEL_SCOUT:
        this.familyKillCounts.SENTINEL_SCOUT % KILLS_PER_FAMILY_FOR_BOSS,
      VANGUARD_STRIKER:
        this.familyKillCounts.VANGUARD_STRIKER % KILLS_PER_FAMILY_FOR_BOSS,
      INTERCEPTOR_VELOZ:
        this.familyKillCounts.INTERCEPTOR_VELOZ % KILLS_PER_FAMILY_FOR_BOSS,
      COLOSO_BLINDADO:
        this.familyKillCounts.COLOSO_BLINDADO % KILLS_PER_FAMILY_FOR_BOSS,
      FRANCOTIRADOR:
        this.familyKillCounts.FRANCOTIRADOR % KILLS_PER_FAMILY_FOR_BOSS,
      APEX_BOSS: 0,
    };

    const boss = this.getActiveBoss();
    const activeBossSnapshot = boss
      ? {
          id: boss.id,
          archetypeId: boss.config.id,
          displayName: boss.config.displayName,
          titleLabel: boss.config.titleLabel,
          familyArchetypeId: boss.config.familyArchetypeId,
          currentHp: boss.getCurrentHealth(),
          maxHp: boss.getMaxHealth(),
          healthPercent: Math.round(boss.getHealthRatio() * 100),
          isEnraged: boss.getIsEnraged(),
          isDashing: boss.getIsDashing(),
          isChargingLunge: boss.getIsChargingLunge(),
          activeAttackName: this.activeAttack
            ? this.activeAttack.attackSpec.name
            : null,
          activeAttackKind: this.activeAttack
            ? this.activeAttack.attackSpec.kind
            : null,
          isTelegraphing: this.activeAttack?.phase === 'TELEGRAPH',
          positionX: Math.round(boss.getPosition().x),
          positionY: Math.round(boss.getPosition().y),
          radarColorHex: boss.config.radarColorHex,
        }
      : null;

    let spawnWarningSnapshot: BossSpawnWarningSnapshot | null = null;
    if (this.spawnWarning) {
      const spec = BOSS_ARCHETYPES[this.spawnWarning.archetypeId];
      const rem = Math.max(
        0,
        this.spawnWarning.durationMs -
          (currentTimeMs - this.spawnWarning.startedAtMs)
      );
      spawnWarningSnapshot = {
        archetypeId: this.spawnWarning.archetypeId,
        displayName: spec.displayName,
        titleLabel: spec.titleLabel,
        x: Math.round(this.spawnWarning.x),
        y: Math.round(this.spawnWarning.y),
        remainingMs: Math.round(rem),
        radarColorHex: spec.radarColorHex,
      };
    }

    let bannerSnapshot: BossBannerNotificationSnapshot | null = null;
    if (
      this.bannerNotification &&
      currentTimeMs < this.bannerNotification.expiresAtMs
    ) {
      bannerSnapshot = {
        kind: this.bannerNotification.kind,
        bossName: this.bannerNotification.bossName,
        subtitle: this.bannerNotification.subtitle,
        rewardText: this.bannerNotification.rewardText,
        isEnraged: this.bannerNotification.isEnraged,
        remainingMs: Math.round(
          this.bannerNotification.expiresAtMs - currentTimeMs
        ),
      };
    }

    let bossesDefeatedTotal = 0;
    for (const id of ALL_BOSS_ARCHETYPE_IDS) {
      bossesDefeatedTotal += this.defeatedBossCounts[id] ?? 0;
    }

    return {
      familyKillCounts: { ...this.familyKillCounts },
      familyKillsTowardsNextBoss,
      killsRequiredPerBoss: KILLS_PER_FAMILY_FOR_BOSS,
      activeBoss: activeBossSnapshot,
      spawnWarning: spawnWarningSnapshot,
      queuedBossIds: [...this.queuedBossIds],
      queuedBossNames: this.queuedBossIds.map(
        (id) => BOSS_ARCHETYPES[id].displayName
      ),
      bossesDefeatedTotal,
      defeatedBossCountsByArchetype: { ...this.defeatedBossCounts },
      unlockedRewards: [...this.unlockedRewards],
      bannerNotification: bannerSnapshot,
    };
  }

  private waveBossScaleByArchetype: Map<
    BossArchetypeId,
    { hpMultiplier: number; damageMultiplier: number }
  > = new Map();

  /**
   * Activa la aparición de un Jefe de oleada de Supervivencia con escalado controlado
   * de vida y daño (velocidad intacta).
   */
  public triggerWaveBoss(
    bossArchetypeId: BossArchetypeId,
    playerPosition: Vector2D,
    currentTimeMs: number,
    hpMultiplier: number = 1,
    damageMultiplier: number = 1
  ): boolean {
    if (this.activeBoss || this.spawnWarning) return false;
    this.waveBossScaleByArchetype.set(bossArchetypeId, {
      hpMultiplier: Math.max(1, hpMultiplier),
      damageMultiplier: Math.max(1, damageMultiplier),
    });
    this.startBossSpawnWarning(bossArchetypeId, playerPosition, currentTimeMs, 2000);
    return true;
  }

  /**
   * Utilidad para el panel de pruebas: suma bajas simuladas a una familia concreta
   * utilizando exactamente la misma lógica de activación cada 10 bajas.
   */
  public addFamilyKillsForTesting(
    archetypeId: EnemyArchetypeId,
    count: number,
    playerPosition: Vector2D,
    currentTimeMs: number
  ): void {
    if (!ACTIVE_ENEMY_ARCHETYPE_IDS.includes(archetypeId)) return;
    const safeCount = Math.max(1, Math.min(20, Math.floor(count)));
    for (let i = 0; i < safeCount; i++) {
      const syntheticEnemyId = `test-family-kill-${archetypeId}-${currentTimeMs}-${Math.random()}`;
      this.registerPlayerEnemyKill(
        syntheticEnemyId,
        archetypeId,
        playerPosition,
        currentTimeMs
      );
    }
  }

  private startBossSpawnWarning(
    bossArchetypeId: BossArchetypeId,
    playerPosition: Vector2D,
    currentTimeMs: number,
    durationMs: number
  ): void {
    const spec = BOSS_ARCHETYPES[bossArchetypeId];
    const spawnPos = this.selectSafeBossSpawnPosition(
      spec.radius,
      playerPosition
    );

    this.spawnWarning = {
      archetypeId: bossArchetypeId,
      x: spawnPos.x,
      y: spawnPos.y,
      startedAtMs: currentTimeMs,
      durationMs,
    };

    this.bannerNotification = {
      kind: 'SPAWN_WARNING',
      bossName: spec.displayName,
      subtitle: `10 ${spec.familyDisplayName} eliminados · ${spec.titleLabel}`,
      rewardText: null,
      isEnraged: false,
      expiresAtMs: currentTimeMs + durationMs + 400,
    };

    this.spawnFloatingNotice(
      spawnPos.x,
      spawnPos.y - 36,
      `¡APARICIÓN INMINENTE: ${spec.displayName.toUpperCase()}!`,
      spec.radarColorHex,
      currentTimeMs
    );
    this.callbacks.onStateChanged?.();
  }

  private instantiateBossEntity(
    bossArchetypeId: BossArchetypeId,
    spawnPosition: Vector2D,
    currentTimeMs: number
  ): BossEntity {
    const baseSpec = BOSS_ARCHETYPES[bossArchetypeId];
    const waveScale = this.waveBossScaleByArchetype.get(bossArchetypeId);
    this.waveBossScaleByArchetype.delete(bossArchetypeId);
    const hpMult = waveScale?.hpMultiplier ?? 1;
    const dmgMult = waveScale?.damageMultiplier ?? 1;
    const spec =
      hpMult === 1 && dmgMult === 1
        ? baseSpec
        : {
            ...baseSpec,
            maxHealth: Math.max(1, Math.round(baseSpec.maxHealth * hpMult)),
            contactDamage: Math.max(
              1,
              Math.round(baseSpec.contactDamage * dmgMult)
            ),
            attacks: baseSpec.attacks.map((atk) => ({
              ...atk,
              damage: Math.max(1, Math.round(atk.damage * dmgMult)),
            })) as unknown as typeof baseSpec.attacks,
          };
    this.bossSequence += 1;
    const bossId = `boss-${bossArchetypeId.toLowerCase()}-${this.bossSequence}`;

    const boss = new BossEntity(this.scene, bossId, spec, spawnPosition);
    this.activeBoss = boss;
    this.physicsGroup.add(boss.getContainer());

    this.activeAttack = null;
    this.activeDash = null;
    this.attackReadyAtMs.clear();
    this.nextAttackIndexCursor = 0;

    // Escalonar inicialmente los 3 ataques para que el combate comience fluido
    spec.attacks.forEach((atk, idx) => {
      this.attackReadyAtMs.set(atk.id, currentTimeMs + 900 + idx * 750);
    });
    this.dashReadyAtMs = currentTimeMs + 2200;
    this.strafeDirection = Math.random() < 0.5 ? 1 : -1;
    this.nextStrafeFlipAtMs = currentTimeMs + 2400;
    this.nextCombatTauntAtMs = currentTimeMs + 9500 + Math.random() * 3500;

    this.bannerNotification = {
      kind: 'BOSS_APPEARED',
      bossName: spec.displayName,
      subtitle: spec.titleLabel,
      rewardText: null,
      isEnraged: false,
      expiresAtMs: currentTimeMs + 2700,
    };

    this.callbacks.onBossVoiceEvent?.(
      {
        bossArchetypeId,
        kind: 'SPAWN',
      },
      currentTimeMs
    );
    this.callbacks.onStateChanged?.();
    return boss;
  }

  private checkAndActivateFuryPhase(
    boss: BossEntity,
    currentTimeMs: number
  ): void {
    if (boss.getIsEnraged() || !boss.isAlive()) return;

    if (boss.getHealthRatio() <= boss.config.furyThresholdRatio) {
      boss.setEnragedState(true, currentTimeMs);

      // Reducir enfriamientos pendientes al entrar en Furia y habilitar DASH inmediato
      for (const [atkId, readyAt] of this.attackReadyAtMs.entries()) {
        const remaining = Math.max(0, readyAt - currentTimeMs);
        this.attackReadyAtMs.set(atkId, currentTimeMs + remaining * 0.45);
      }
      this.dashReadyAtMs = currentTimeMs + 450;

      const pos = boss.getPosition();
      this.spawnFloatingNotice(
        pos.x,
        pos.y - boss.getRadius() - 48,
        `¡FASE DE FURIA ACTIVADA! (<30% HP)`,
        '#fef08a',
        currentTimeMs
      );

      this.bannerNotification = {
        kind: 'FURY_TRIGGERED',
        bossName: boss.config.displayName,
        subtitle: '¡Fase de Furia (<30% HP) · Velocidad, Combos y DASH Desbloqueados!',
        rewardText: null,
        isEnraged: true,
        expiresAtMs: currentTimeMs + 2900,
      };

      this.callbacks.onBossVoiceEvent?.(
        {
          bossArchetypeId: boss.config.id,
          kind: 'FURY_TRIGGERED',
        },
        currentTimeMs
      );
      this.callbacks.onStateChanged?.();
    }
  }

  private updateActiveBossAI(
    boss: BossEntity,
    playerPos: Vector2D,
    isPlayerDefeated: boolean,
    currentTimeMs: number,
    deltaMs: number
  ): void {
    const body = boss.getPhysicsBody();
    if (!body || !body.enable) return;

    if (isPlayerDefeated) {
      body.setVelocity(0, 0);
      boss.setAttackTelegraphState(null, 0, boss.getAimAngle());
      boss.setDashVisualState(false, false, 0, 0);
      boss.setChargingLungeState(false);
      return;
    }

    const bossPos = boss.getPosition();
    const dx = playerPos.x - bossPos.x;
    const dy = playerPos.y - bossPos.y;
    const distToPlayer = Math.hypot(dx, dy);
    const angleToPlayer = Math.atan2(dy, dx);
    const playerProtectedInSafeZone = this.safeZoneSystem.isPlayerInside();

    // 1. Si el jugador está dentro de la Zona Segura, el jefe patrulla el perímetro exterior sin atacar hacia dentro
    if (playerProtectedInSafeZone) {
      this.activeAttack = null;
      this.activeDash = null;
      boss.setAttackTelegraphState(null, 0, boss.getAimAngle());
      boss.setDashVisualState(false, false, 0, 0);
      boss.setChargingLungeState(false);

      const safeCfg = this.safeZoneSystem.getConfig();
      const orbitAngle =
        Math.atan2(bossPos.y - safeCfg.centerY, bossPos.x - safeCfg.centerX) +
        0.55 * this.strafeDirection;
      const orbitDist = safeCfg.radiusPx + boss.getRadius() + 185;
      const targetX = safeCfg.centerX + Math.cos(orbitAngle) * orbitDist;
      const targetY = safeCfg.centerY + Math.sin(orbitAngle) * orbitDist;
      const moveAngle = Math.atan2(targetY - bossPos.y, targetX - bossPos.x);

      const patrolSpeed = boss.config.moveSpeed * 0.78;
      body.setVelocity(
        Math.cos(moveAngle) * patrolSpeed,
        Math.sin(moveAngle) * patrolSpeed
      );
      this.smoothRotateBoss(boss, moveAngle, angleToPlayer);
      return;
    }

    // 2. Si el jefe está ejecutando un DASH táctico (o su señal visual previa)
    if (this.activeDash) {
      this.updateActiveBossDash(boss, body, currentTimeMs);
      return;
    }

    // 3. Evaluar activación de DASH cuando el jefe está en Fase de Furia (< 30 % HP) o es Depredador Vórtice
    const canUseTacticalDash =
      boss.getIsEnraged() || boss.config.id === 'PREDATOR_VORTEX';
    if (
      canUseTacticalDash &&
      !this.activeAttack &&
      currentTimeMs >= this.dashReadyAtMs &&
      distToPlayer > 180 &&
      distToPlayer < 950
    ) {
      this.startBossDash(boss, playerPos, currentTimeMs, false);
      return;
    }

    // 4. Si hay un ataque de jefe en preparación (TELEGRAPH) o ejecución (EXECUTING)
    if (this.activeAttack) {
      this.updateActiveBossAttack(
        boss,
        body,
        playerPos,
        angleToPlayer,
        currentTimeMs
      );
      return;
    }

    // 5. Movimiento táctico base del jefe (mantener distancia ideal + desplazamiento lateral)
    if (currentTimeMs >= this.nextStrafeFlipAtMs) {
      this.strafeDirection *= -1;
      this.nextStrafeFlipAtMs = currentTimeMs + 2100 + Math.random() * 1400;
    }

    const baseSpeed =
      boss.config.moveSpeed *
      (boss.getIsEnraged() ? boss.config.furyMoveSpeedMultiplier : 1);

    let desiredMoveAngle = angleToPlayer;
    let speedFactor = 1;

    if (distToPlayer < boss.config.minCombatDistancePx) {
      // Alejarse o flanquear si está demasiado cerca
      desiredMoveAngle =
        angleToPlayer + Math.PI + this.strafeDirection * (Math.PI * 0.28);
      speedFactor = 0.88;
    } else if (distToPlayer <= boss.config.idealCombatDistancePx + 75) {
      // Orbitar lateralmente a distancia óptima de combate
      desiredMoveAngle =
        angleToPlayer + this.strafeDirection * (Math.PI * 0.44);
      speedFactor = 0.82;
    }

    desiredMoveAngle = this.steerAngleAwayFromSafeZone(
      bossPos,
      boss.getRadius(),
      desiredMoveAngle
    );

    const vx = Math.cos(desiredMoveAngle) * baseSpeed * speedFactor;
    const vy = Math.sin(desiredMoveAngle) * baseSpeed * speedFactor;
    body.setVelocity(vx, vy);
    this.smoothRotateBoss(boss, desiredMoveAngle, angleToPlayer);

    // 6. Seleccionar y lanzar uno de los 3 ataques configurables del jefe si está en rango y listo
    if (distToPlayer <= 860) {
      const nextAttack = this.selectNextReadyAttack(boss, currentTimeMs);
      if (nextAttack) {
        this.beginBossAttack(boss, nextAttack, playerPos, currentTimeMs);
      } else if (currentTimeMs >= this.nextCombatTauntAtMs) {
        this.nextCombatTauntAtMs = currentTimeMs + 10000 + Math.random() * 4500;
        this.callbacks.onBossVoiceEvent?.(
          {
            bossArchetypeId: boss.config.id,
            kind: 'COMBAT_TAUNT',
          },
          currentTimeMs
        );
      }
    }
  }

  private selectNextReadyAttack(
    boss: BossEntity,
    currentTimeMs: number
  ): BossAttackConfigSpec | null {
    const attacks = boss.config.attacks;
    for (let offset = 0; offset < attacks.length; offset++) {
      const idx = (this.nextAttackIndexCursor + offset) % attacks.length;
      const candidate = attacks[idx];
      const readyAt = this.attackReadyAtMs.get(candidate.id) ?? 0;
      if (currentTimeMs >= readyAt) {
        this.nextAttackIndexCursor = (idx + 1) % attacks.length;
        return candidate;
      }
    }
    return null;
  }

  private beginBossAttack(
    boss: BossEntity,
    attackSpec: BossAttackConfigSpec,
    playerPos: Vector2D,
    currentTimeMs: number
  ): void {
    const bossPos = boss.getPosition();
    const aimAngle = Math.atan2(
      playerPos.y - bossPos.y,
      playerPos.x - bossPos.x
    );
    const telegraphScale = boss.getIsEnraged() ? 0.82 : 1;
    const effectiveTelegraphMs = Math.max(
      220,
      Math.round(attackSpec.telegraphDurationMs * telegraphScale)
    );

    this.activeAttack = {
      attackSpec,
      phase: 'TELEGRAPH',
      phaseStartedAtMs: currentTimeMs,
      telegraphDurationMs: effectiveTelegraphMs,
      executeDurationMs: attackSpec.executeDurationMs,
      lockedAimAngleRad: aimAngle,
      spiralWavesFired: 0,
      lungeDamageApplied: false,
    };

    boss.setAimAngle(aimAngle);
    boss.setAttackTelegraphState(attackSpec.kind, 0.05, aimAngle);

    this.callbacks.onBossVoiceEvent?.(
      {
        bossArchetypeId: boss.config.id,
        kind: 'ATTACK_TELEGRAPH',
        attackId: attackSpec.id,
        attackKind: attackSpec.kind,
      },
      currentTimeMs
    );

    // Si es un ataque de Bombardeo de Zona, colocar inmediatamente los círculos de aviso en el mapa
    if (attackSpec.kind === 'ZONE_BOMBARDMENT') {
      this.spawnBombardmentZonesForAttack(
        boss,
        attackSpec,
        playerPos,
        currentTimeMs,
        effectiveTelegraphMs
      );
    }
  }

  private updateActiveBossAttack(
    boss: BossEntity,
    body: Phaser.Physics.Arcade.Body,
    playerPos: Vector2D,
    angleToPlayer: number,
    currentTimeMs: number
  ): void {
    const runtime = this.activeAttack;
    if (!runtime) return;

    const elapsed = currentTimeMs - runtime.phaseStartedAtMs;

    if (runtime.phase === 'TELEGRAPH') {
      const progress = Phaser.Math.Clamp(
        elapsed / Math.max(1, runtime.telegraphDurationMs),
        0,
        1
      );

      // Seguir apuntando al jugador durante la primera mitad del telégrafo, luego fijar ángulo para permitir esquiva justa
      if (progress < 0.62) {
        runtime.lockedAimAngleRad = angleToPlayer;
      }
      boss.setAimAngle(runtime.lockedAimAngleRad);
      boss.setAttackTelegraphState(
        runtime.attackSpec.kind,
        progress,
        runtime.lockedAimAngleRad
      );

      // Reducir velocidad mientras carga el ataque
      body.setVelocity(body.velocity.x * 0.9, body.velocity.y * 0.9);

      if (elapsed >= runtime.telegraphDurationMs) {
        runtime.phase = 'EXECUTING';
        runtime.phaseStartedAtMs = currentTimeMs;
        boss.setAttackTelegraphState(null, 0, runtime.lockedAimAngleRad);
        this.executeBossAttackTriggered(
          boss,
          runtime,
          playerPos,
          currentTimeMs
        );
      }
      return;
    }

    // Fase EXECUTING (ej. Embestida o Ráfaga en Espiral multi-oleada)
    const execProgress = Phaser.Math.Clamp(
      elapsed / Math.max(1, runtime.executeDurationMs),
      0,
      1
    );

    if (runtime.attackSpec.kind === 'CHARGE_LUNGE') {
      const chargeSpeed =
        (runtime.attackSpec.chargeSpeedPxPerSec ?? 680) *
        (boss.getIsEnraged() ? 1.15 : 1);
      const safeAngle = this.steerAngleAwayFromSafeZone(
        boss.getPosition(),
        boss.getRadius(),
        runtime.lockedAimAngleRad
      );
      body.setVelocity(
        Math.cos(safeAngle) * chargeSpeed,
        Math.sin(safeAngle) * chargeSpeed
      );
      boss.setHullRotation(safeAngle);
      boss.setAimAngle(safeAngle);
    } else if (runtime.attackSpec.kind === 'SPIRAL_BURST') {
      const totalWaves = 4;
      const targetWave = Math.min(
        totalWaves,
        Math.floor(execProgress * totalWaves) + 1
      );
      while (runtime.spiralWavesFired < targetWave) {
        this.fireSpiralBurstWave(
          boss,
          runtime.attackSpec,
          runtime.lockedAimAngleRad,
          runtime.spiralWavesFired,
          totalWaves,
          currentTimeMs
        );
        runtime.spiralWavesFired += 1;
      }
    }

    if (elapsed >= runtime.executeDurationMs) {
      if (runtime.attackSpec.kind === 'CHARGE_LUNGE') {
        boss.setChargingLungeState(false);
        body.setVelocity(body.velocity.x * 0.35, body.velocity.y * 0.35);
        // Al finalizar la embestida, libera su anillo corto de cuchillas
        if (runtime.attackSpec.projectileSpec) {
          this.fireRadialRingProjectiles(
            boss,
            runtime.attackSpec.projectileSpec,
            runtime.attackSpec.projectileCount,
            currentTimeMs
          );
        }
      }

      const cooldownScale = boss.getIsEnraged()
        ? boss.config.furyCooldownMultiplier
        : 1;
      this.attackReadyAtMs.set(
        runtime.attackSpec.id,
        currentTimeMs + Math.round(runtime.attackSpec.cooldownMs * cooldownScale)
      );
      this.activeAttack = null;
    }
  }

  private executeBossAttackTriggered(
    boss: BossEntity,
    runtime: ActiveAttackRuntime,
    playerPos: Vector2D,
    currentTimeMs: number
  ): void {
    const spec = runtime.attackSpec;
    const aimAngle = runtime.lockedAimAngleRad;
    const isFury = boss.getIsEnraged();

    boss.triggerBarrelRecoil(10);

    switch (spec.kind) {
      case 'FAN_VOLLEY': {
        if (spec.projectileSpec) {
          this.fireFanProjectiles(
            boss,
            this.scaleProjectileForFury(boss, spec.projectileSpec),
            aimAngle,
            isFury ? spec.projectileCount + 2 : spec.projectileCount,
            spec.spreadAngleRad,
            currentTimeMs
          );
        }
        this.callbacks.onBossShotAudio?.(false);
        break;
      }

      case 'RADIAL_RING': {
        if (spec.projectileSpec) {
          this.fireRadialRingProjectiles(
            boss,
            this.scaleProjectileForFury(boss, spec.projectileSpec),
            isFury ? spec.projectileCount + 4 : spec.projectileCount,
            currentTimeMs
          );
        }
        if (spec.secondaryProjectileSpec) {
          this.fireFanProjectiles(
            boss,
            this.scaleProjectileForFury(boss, spec.secondaryProjectileSpec),
            aimAngle,
            isFury ? 3 : 2,
            0.55,
            currentTimeMs
          );
        }
        this.callbacks.onBossShotAudio?.(false);
        break;
      }

      case 'HOMING_SWARM': {
        if (spec.projectileSpec) {
          this.fireFanProjectiles(
            boss,
            this.scaleProjectileForFury(boss, spec.projectileSpec),
            aimAngle,
            isFury ? spec.projectileCount + 1 : spec.projectileCount,
            spec.spreadAngleRad,
            currentTimeMs
          );
        }
        this.callbacks.onBossShotAudio?.(false);
        break;
      }

      case 'CONCENTRATED_SALVO': {
        if (spec.projectileSpec) {
          this.fireFromAllBossMounts(
            boss,
            this.scaleProjectileForFury(boss, spec.projectileSpec),
            aimAngle,
            currentTimeMs
          );
        }
        this.callbacks.onBossShotAudio?.(true);
        break;
      }

      case 'HEAVY_EXPLOSIVE_CORE': {
        if (spec.projectileSpec) {
          this.fireFanProjectiles(
            boss,
            this.scaleProjectileForFury(boss, spec.projectileSpec),
            aimAngle,
            spec.projectileCount,
            spec.spreadAngleRad,
            currentTimeMs
          );
        }
        if (spec.secondaryProjectileSpec) {
          this.fireFanProjectiles(
            boss,
            this.scaleProjectileForFury(boss, spec.secondaryProjectileSpec),
            aimAngle,
            4,
            0.9,
            currentTimeMs
          );
        }
        this.callbacks.onBossShotAudio?.(true);
        break;
      }

      case 'ZONE_BOMBARDMENT': {
        if (spec.projectileSpec && spec.projectileCount > 0) {
          this.fireRadialRingProjectiles(
            boss,
            this.scaleProjectileForFury(boss, spec.projectileSpec),
            spec.projectileCount,
            currentTimeMs
          );
        }
        this.callbacks.onBossShotAudio?.(true);
        break;
      }

      case 'SPIRAL_BURST': {
        this.fireSpiralBurstWave(
          boss,
          spec,
          aimAngle,
          0,
          4,
          currentTimeMs
        );
        runtime.spiralWavesFired = 1;
        this.callbacks.onBossShotAudio?.(false);
        break;
      }

      case 'CHARGE_LUNGE': {
        boss.setChargingLungeState(true);
        this.callbacks.onBossShotAudio?.(true);
        break;
      }

      case 'SEISMIC_SHOCKWAVE': {
        this.detonateSeismicShockwave(boss, spec, playerPos, currentTimeMs);
        if (spec.projectileSpec && spec.projectileCount > 0) {
          this.fireRadialRingProjectiles(
            boss,
            this.scaleProjectileForFury(boss, spec.projectileSpec),
            isFury ? spec.projectileCount + 4 : spec.projectileCount,
            currentTimeMs
          );
        }
        this.callbacks.onBossShotAudio?.(true);
        break;
      }

      case 'PRECISION_SNIPER_BEAM': {
        if (spec.projectileSpec) {
          this.fireFanProjectiles(
            boss,
            this.scaleProjectileForFury(boss, spec.projectileSpec),
            aimAngle,
            1,
            0,
            currentTimeMs
          );
        }
        this.callbacks.onBossShotAudio?.(true);
        break;
      }

      case 'CONVERGING_LANCES': {
        if (spec.projectileSpec) {
          this.fireFanProjectiles(
            boss,
            this.scaleProjectileForFury(boss, spec.projectileSpec),
            aimAngle,
            isFury ? spec.projectileCount + 2 : spec.projectileCount,
            spec.spreadAngleRad,
            currentTimeMs
          );
        }
        this.callbacks.onBossShotAudio?.(true);
        break;
      }
    }

    // REGLA DE FASE DE FURIA (< 30 % HP): combina un ataque secundario compatible
    if (isFury) {
      this.executeFuryComboSubAttack(boss, spec, aimAngle, currentTimeMs);
    }
  }

  /**
   * En Fase de Furia (< 30 % HP), el jefe combina su ataque principal con un patrón secundario compatible.
   */
  private executeFuryComboSubAttack(
    boss: BossEntity,
    primaryAttack: BossAttackConfigSpec,
    aimAngleRad: number,
    currentTimeMs: number
  ): void {
    switch (boss.config.id) {
      case 'MOTHERSHIP_CRIMSON': {
        if (primaryAttack.kind !== 'RADIAL_RING') {
          this.fireRadialRingProjectiles(
            boss,
            BOSS_CRIMSON_RING_PROJECTILE,
            8,
            currentTimeMs
          );
        }
        break;
      }
      case 'DESTROYER_SOLAR': {
        if (primaryAttack.kind !== 'CONCENTRATED_SALVO') {
          this.fireFanProjectiles(
            boss,
            BOSS_SOLAR_SALVO_PROJECTILE,
            aimAngleRad,
            3,
            0.42,
            currentTimeMs
          );
        }
        break;
      }
      case 'PREDATOR_VORTEX': {
        if (primaryAttack.kind !== 'RADIAL_RING') {
          this.fireFanProjectiles(
            boss,
            BOSS_VORTEX_BLADE_PROJECTILE,
            aimAngleRad + Math.PI,
            4,
            0.9,
            currentTimeMs
          );
        }
        break;
      }
      case 'TITAN_SIEGE': {
        if (primaryAttack.kind !== 'SEISMIC_SHOCKWAVE') {
          this.fireRadialRingProjectiles(
            boss,
            BOSS_TITAN_SHRAPNEL_PROJECTILE,
            6,
            currentTimeMs
          );
        }
        break;
      }
      case 'EYE_VOID': {
        if (primaryAttack.kind === 'PRECISION_SNIPER_BEAM') {
          this.fireFanProjectiles(
            boss,
            BOSS_VOID_LANCE_PROJECTILE,
            aimAngleRad,
            2,
            0.36,
            currentTimeMs
          );
        }
        break;
      }
    }
  }

  private startBossDash(
    boss: BossEntity,
    playerPos: Vector2D,
    currentTimeMs: number,
    forcedByTesting: boolean
  ): void {
    const bossPos = boss.getPosition();
    const dx = playerPos.x - bossPos.x;
    const dy = playerPos.y - bossPos.y;
    const dist = Math.hypot(dx, dy);
    const angleToPlayer = Math.atan2(dy, dx);

    // Si está lejos, hace un DASH ofensivo/diagonal para acortar distancia; si está cerca, hace un DASH evasivo lateral
    let dashAngle =
      dist > boss.config.idealCombatDistancePx * 0.9 || forcedByTesting
        ? angleToPlayer + this.strafeDirection * 0.32
        : angleToPlayer + this.strafeDirection * (Math.PI * 0.52);

    dashAngle = this.steerAngleAwayFromSafeZone(
      bossPos,
      boss.getRadius(),
      dashAngle
    );

    const dashCfg = boss.config.dash;
    this.activeDash = {
      phase: 'TELEGRAPH',
      startedAtMs: currentTimeMs,
      telegraphDurationMs: dashCfg.telegraphDurationMs,
      dashDurationMs: dashCfg.durationMs,
      directionAngleRad: dashAngle,
      speedPxPerSec:
        dashCfg.speedPxPerSec * (boss.getIsEnraged() ? 1.12 : 1),
    };

    boss.setDashVisualState(true, true, dashAngle, 0.1);
    this.callbacks.onBossVoiceEvent?.(
      {
        bossArchetypeId: boss.config.id,
        kind: 'DASH',
      },
      currentTimeMs
    );
  }

  private updateActiveBossDash(
    boss: BossEntity,
    body: Phaser.Physics.Arcade.Body,
    currentTimeMs: number
  ): void {
    const dash = this.activeDash;
    if (!dash) return;

    const elapsed = currentTimeMs - dash.startedAtMs;

    if (dash.phase === 'TELEGRAPH') {
      const progress = Phaser.Math.Clamp(
        elapsed / Math.max(1, dash.telegraphDurationMs),
        0,
        1
      );
      body.setVelocity(body.velocity.x * 0.85, body.velocity.y * 0.85);
      boss.setDashVisualState(true, true, dash.directionAngleRad, progress);

      if (elapsed >= dash.telegraphDurationMs) {
        dash.phase = 'DASHING';
        dash.startedAtMs = currentTimeMs;
        boss.setDashVisualState(true, false, dash.directionAngleRad, 0);
      }
      return;
    }

    // Fase DASHING: impulso rápido controlado dentro de los límites del mapa y fuera de la Zona Segura
    const safeAngle = this.steerAngleAwayFromSafeZone(
      boss.getPosition(),
      boss.getRadius(),
      dash.directionAngleRad
    );
    const dashProgress = Phaser.Math.Clamp(
      elapsed / Math.max(1, dash.dashDurationMs),
      0,
      1
    );
    const speedEnvelope = 1 - Math.pow(dashProgress, 2) * 0.35;

    body.setVelocity(
      Math.cos(safeAngle) * dash.speedPxPerSec * speedEnvelope,
      Math.sin(safeAngle) * dash.speedPxPerSec * speedEnvelope
    );
    boss.setHullRotation(safeAngle);

    if (elapsed >= dash.dashDurationMs) {
      body.setVelocity(body.velocity.x * 0.35, body.velocity.y * 0.35);
      boss.setDashVisualState(false, false, 0, 0);
      const cdMultiplier = boss.getIsEnraged() ? 0.75 : 1;
      this.dashReadyAtMs =
        currentTimeMs + Math.round(boss.config.dash.cooldownMs * cdMultiplier);
      this.activeDash = null;
    }
  }

  private scaleProjectileForFury(
    boss: BossEntity,
    spec: ProjectileConfigSpec
  ): ProjectileConfigSpec {
    if (!boss.getIsEnraged()) return spec;
    return {
      ...spec,
      speed: Math.round(spec.speed * boss.config.furyProjectileSpeedMultiplier),
    };
  }

  private fireFanProjectiles(
    boss: BossEntity,
    projectileSpec: ProjectileConfigSpec,
    centerAngleRad: number,
    count: number,
    spreadAngleRad: number,
    currentTimeMs: number
  ): void {
    const bossPos = boss.getPosition();
    const muzzleDist = boss.getRadius() + 18;

    for (let i = 0; i < count; i++) {
      const offset =
        count <= 1
          ? 0
          : -spreadAngleRad / 2 + (spreadAngleRad * i) / (count - 1);
      const angle = centerAngleRad + offset;
      const origin = {
        x: bossPos.x + Math.cos(angle) * muzzleDist,
        y: bossPos.y + Math.sin(angle) * muzzleDist,
      };

      if (
        this.safeZoneSystem.isCircleInsideOrTouching(
          origin,
          projectileSpec.radius,
          2
        )
      ) {
        continue;
      }

      this.projectileSystem.spawnEnemyProjectile(
        boss.id,
        boss.config.displayName,
        origin,
        angle,
        projectileSpec,
        currentTimeMs
      );
    }
  }

  private fireRadialRingProjectiles(
    boss: BossEntity,
    projectileSpec: ProjectileConfigSpec,
    count: number,
    currentTimeMs: number
  ): void {
    const bossPos = boss.getPosition();
    const muzzleDist = boss.getRadius() + 16;

    for (let i = 0; i < count; i++) {
      const angle = (i * Math.PI * 2) / count;
      const origin = {
        x: bossPos.x + Math.cos(angle) * muzzleDist,
        y: bossPos.y + Math.sin(angle) * muzzleDist,
      };

      if (
        this.safeZoneSystem.isCircleInsideOrTouching(
          origin,
          projectileSpec.radius,
          2
        )
      ) {
        continue;
      }

      this.projectileSystem.spawnEnemyProjectile(
        boss.id,
        boss.config.displayName,
        origin,
        angle,
        projectileSpec,
        currentTimeMs
      );
    }
  }

  private fireFromAllBossMounts(
    boss: BossEntity,
    projectileSpec: ProjectileConfigSpec,
    aimAngleRad: number,
    currentTimeMs: number
  ): void {
    const bossPos = boss.getPosition();
    const cosA = Math.cos(aimAngleRad);
    const sinA = Math.sin(aimAngleRad);

    for (const mount of boss.config.mounts) {
      const worldAngle = aimAngleRad + mount.angleOffsetRad;
      const tipLocalX =
        mount.offsetX + Math.cos(mount.angleOffsetRad) * mount.length;
      const tipLocalY =
        mount.offsetY + Math.sin(mount.angleOffsetRad) * mount.length;
      const muzzleX = bossPos.x + tipLocalX * cosA - tipLocalY * sinA;
      const muzzleY = bossPos.y + tipLocalX * sinA + tipLocalY * cosA;

      if (
        this.safeZoneSystem.isCircleInsideOrTouching(
          { x: muzzleX, y: muzzleY },
          projectileSpec.radius,
          2
        )
      ) {
        continue;
      }

      this.projectileSystem.spawnEnemyProjectile(
        boss.id,
        boss.config.displayName,
        { x: muzzleX, y: muzzleY },
        worldAngle,
        projectileSpec,
        currentTimeMs
      );
    }
  }

  private fireSpiralBurstWave(
    boss: BossEntity,
    attackSpec: BossAttackConfigSpec,
    baseAimAngleRad: number,
    waveIndex: number,
    totalWaves: number,
    currentTimeMs: number
  ): void {
    if (!attackSpec.projectileSpec) return;
    const spec = this.scaleProjectileForFury(boss, attackSpec.projectileSpec);
    const sweepOffset =
      ((waveIndex / Math.max(1, totalWaves - 1)) - 0.5) *
      attackSpec.spreadAngleRad;
    this.fireFanProjectiles(
      boss,
      spec,
      baseAimAngleRad + sweepOffset,
      2,
      0.24,
      currentTimeMs
    );
  }

  private spawnBombardmentZonesForAttack(
    boss: BossEntity,
    attackSpec: BossAttackConfigSpec,
    playerPos: Vector2D,
    currentTimeMs: number,
    telegraphDurationMs: number
  ): void {
    const zoneCount = (attackSpec.zoneCount ?? 3) + (boss.getIsEnraged() ? 1 : 0);
    const zoneRadius = attackSpec.aoeRadiusPx ?? 115;
    const padding = 160;

    for (let i = 0; i < zoneCount; i++) {
      const offsetAngle = (i * Math.PI * 2) / zoneCount + Math.random() * 0.5;
      const offsetDist = i === 0 ? 35 : 155 + Math.random() * 90;
      let zx = Phaser.Math.Clamp(
        playerPos.x + Math.cos(offsetAngle) * offsetDist,
        padding,
        this.arenaConfig.worldWidth - padding
      );
      let zy = Phaser.Math.Clamp(
        playerPos.y + Math.sin(offsetAngle) * offsetDist,
        padding,
        this.arenaConfig.worldHeight - padding
      );

      // Ninguna zona de bombardeo puede invadir la Zona Segura
      if (
        this.safeZoneSystem.isCircleInsideOrTouching(
          { x: zx, y: zy },
          zoneRadius,
          16
        )
      ) {
        const safeCfg = this.safeZoneSystem.getConfig();
        const outAngle = Math.atan2(zy - safeCfg.centerY, zx - safeCfg.centerX);
        const minOutDist = safeCfg.radiusPx + zoneRadius + 28;
        zx = safeCfg.centerX + Math.cos(outAngle) * minOutDist;
        zy = safeCfg.centerY + Math.sin(outAngle) * minOutDist;
      }

      this.zoneSequence += 1;
      this.bombardmentZones.push({
        id: `bomb-zone-${this.zoneSequence}`,
        bossId: boss.id,
        bossName: `${boss.config.displayName} (${attackSpec.name})`,
        x: zx,
        y: zy,
        radiusPx: zoneRadius,
        damage: attackSpec.damage,
        primaryColor: boss.config.primaryColor,
        strokeColor: boss.config.strokeColor,
        createdAtMs: currentTimeMs,
        detonateAtMs: currentTimeMs + telegraphDurationMs,
        shrapnelSpec: attackSpec.projectileSpec,
        shrapnelCount: boss.getIsEnraged() ? 6 : 0,
      });
    }
  }

  private updateBombardmentZones(currentTimeMs: number): void {
    if (this.bombardmentZones.length === 0) return;

    const remaining: PendingBombardmentZone[] = [];
    for (const zone of this.bombardmentZones) {
      if (currentTimeMs < zone.detonateAtMs) {
        remaining.push(zone);
        continue;
      }

      // Detonar zona de bombardeo
      this.projectileSystem.triggerGeometricExplosion(
        { x: zone.x, y: zone.y },
        zone.radiusPx,
        zone.primaryColor,
        zone.strokeColor,
        currentTimeMs
      );
      this.callbacks.onBossShotAudio?.(true);

      this.callbacks.onAreaHazardHitPlayer?.(
        {
          sourceId: zone.id,
          sourceName: zone.bossName,
          damage: zone.damage,
          epicenter: { x: zone.x, y: zone.y },
          knockbackForce: 165,
        },
        currentTimeMs
      );

      if (zone.shrapnelSpec && zone.shrapnelCount > 0) {
        for (let i = 0; i < zone.shrapnelCount; i++) {
          const a = (i * Math.PI * 2) / zone.shrapnelCount;
          this.projectileSystem.spawnEnemyProjectile(
            zone.bossId,
            zone.bossName,
            { x: zone.x, y: zone.y },
            a,
            zone.shrapnelSpec,
            currentTimeMs
          );
        }
      }
    }

    this.bombardmentZones = remaining;
  }

  private detonateSeismicShockwave(
    boss: BossEntity,
    attackSpec: BossAttackConfigSpec,
    playerPos: Vector2D,
    currentTimeMs: number
  ): void {
    const bossPos = boss.getPosition();
    const radiusPx = attackSpec.aoeRadiusPx ?? 330;

    this.projectileSystem.triggerGeometricExplosion(
      bossPos,
      radiusPx,
      boss.config.primaryColor,
      boss.config.strokeColor,
      currentTimeMs
    );

    const dist = Phaser.Math.Distance.Between(
      bossPos.x,
      bossPos.y,
      playerPos.x,
      playerPos.y
    );
    if (dist <= radiusPx + 24) {
      this.callbacks.onAreaHazardHitPlayer?.(
        {
          sourceId: `${boss.id}-seismic-${currentTimeMs}`,
          sourceName: `${boss.config.displayName} (${attackSpec.name})`,
          damage: attackSpec.damage,
          epicenter: bossPos,
          knockbackForce: 220,
        },
        currentTimeMs
      );
    }
  }

  public isPointInsideDetonatingHazard(
    point: Vector2D,
    entityRadius: number,
    epicenter: Vector2D,
    hazardRadius: number
  ): boolean {
    const dx = point.x - epicenter.x;
    const dy = point.y - epicenter.y;
    const limit = hazardRadius + entityRadius;
    return dx * dx + dy * dy <= limit * limit;
  }

  private selectSafeBossSpawnPosition(
    bossRadius: number,
    playerPosition: Vector2D
  ): Vector2D {
    const padding = 220;
    const safeCfg = this.safeZoneSystem.getConfig();
    const minSafeZoneDist = safeCfg.radiusPx + bossRadius + 210;

    for (let attempt = 0; attempt < 28; attempt++) {
      const angle = (attempt * Math.PI * 2) / 14 + Math.random() * 0.45;
      const distFromPlayer = 560 + (attempt % 4) * 75;
      const candidateX = Phaser.Math.Clamp(
        playerPosition.x + Math.cos(angle) * distFromPlayer,
        padding,
        this.arenaConfig.worldWidth - padding
      );
      const candidateY = Phaser.Math.Clamp(
        playerPosition.y + Math.sin(angle) * distFromPlayer,
        padding,
        this.arenaConfig.worldHeight - padding
      );

      const distToSafeCenter = Phaser.Math.Distance.Between(
        candidateX,
        candidateY,
        safeCfg.centerX,
        safeCfg.centerY
      );
      const actualDistToPlayer = Phaser.Math.Distance.Between(
        candidateX,
        candidateY,
        playerPosition.x,
        playerPosition.y
      );

      if (distToSafeCenter >= minSafeZoneDist && actualDistToPlayer >= 440) {
        return { x: candidateX, y: candidateY };
      }
    }

    return {
      x: Phaser.Math.Clamp(
        safeCfg.centerX + minSafeZoneDist + 80,
        padding,
        this.arenaConfig.worldWidth - padding
      ),
      y: safeCfg.centerY,
    };
  }

  private steerAngleAwayFromSafeZone(
    bossPos: Vector2D,
    bossRadius: number,
    desiredAngleRad: number
  ): number {
    const safeCfg = this.safeZoneSystem.getConfig();
    const dx = bossPos.x - safeCfg.centerX;
    const dy = bossPos.y - safeCfg.centerY;
    const dist = Math.hypot(dx, dy);
    const guardDistance = safeCfg.radiusPx + bossRadius + 95;

    if (dist >= guardDistance) {
      return desiredAngleRad;
    }

    const outwardAngle = Math.atan2(dy, dx);
    const moveVx = Math.cos(desiredAngleRad);
    const moveVy = Math.sin(desiredAngleRad);
    const outNx = dist > 0.001 ? dx / dist : 1;
    const outNy = dist > 0.001 ? dy / dist : 0;

    if (moveVx * outNx + moveVy * outNy < 0.2) {
      const cross = moveVx * outNy - moveVy * outNx;
      const tangentSign = cross >= 0 ? 1 : -1;
      return outwardAngle + tangentSign * (Math.PI * 0.42);
    }

    return desiredAngleRad;
  }

  public enforceSafeZoneExclusionForBoss(
    boss: BossEntity,
    currentTimeMs: number
  ): void {
    const clamp = this.safeZoneSystem.enforceEnemyOutsideBoundary(
      boss.id,
      boss.getPosition(),
      boss.getRadius(),
      currentTimeMs
    );
    if (!clamp.clamped) return;

    boss.setPosition(clamp.position.x, clamp.position.y);
    const body = boss.getPhysicsBody();
    if (body && body.enable) {
      const dot =
        body.velocity.x * clamp.outwardNormal.x +
        body.velocity.y * clamp.outwardNormal.y;
      if (dot < 0) {
        body.setVelocity(
          body.velocity.x - 1.25 * dot * clamp.outwardNormal.x,
          body.velocity.y - 1.25 * dot * clamp.outwardNormal.y
        );
      }
    }
  }

  private smoothRotateBoss(
    boss: BossEntity,
    desiredHullAngle: number,
    desiredAimAngle: number
  ): void {
    const nextHull = Phaser.Math.Angle.RotateTo(
      boss.getHullRotation(),
      desiredHullAngle,
      boss.config.turnLerp
    );
    const nextAim = Phaser.Math.Angle.RotateTo(
      boss.getAimAngle(),
      desiredAimAngle,
      boss.config.turnLerp * 1.45
    );
    boss.setHullRotation(nextHull);
    boss.setAimAngle(nextAim);
  }

  private renderWorldHazardsAndWarnings(currentTimeMs: number): void {
    this.hazardGraphics.clear();

    // 1. Renderizar baliza de aviso previo de aparición de jefe
    if (this.spawnWarning) {
      const spec = BOSS_ARCHETYPES[this.spawnWarning.archetypeId];
      const progress = Phaser.Math.Clamp(
        (currentTimeMs - this.spawnWarning.startedAtMs) /
          Math.max(1, this.spawnWarning.durationMs),
        0,
        1
      );
      const r = spec.radius + 18;
      const pulse = 0.5 + 0.5 * Math.sin(currentTimeMs * 0.018);

      this.hazardGraphics.fillStyle(spec.primaryColor, 0.16 + pulse * 0.12);
      this.hazardGraphics.fillCircle(this.spawnWarning.x, this.spawnWarning.y, r);

      this.hazardGraphics.lineStyle(3.2, spec.strokeColor, 0.85);
      this.hazardGraphics.strokeCircle(
        this.spawnWarning.x,
        this.spawnWarning.y,
        r * (1.35 - progress * 0.35)
      );

      this.hazardGraphics.lineStyle(2.4, 0xfef08a, 0.9);
      this.hazardGraphics.strokeCircle(
        this.spawnWarning.x,
        this.spawnWarning.y,
        r * progress
      );
    }

    // 2. Renderizar zonas de bombardeo con cuenta atrás visual clara
    for (const zone of this.bombardmentZones) {
      const totalDuration = Math.max(1, zone.detonateAtMs - zone.createdAtMs);
      const progress = Phaser.Math.Clamp(
        (currentTimeMs - zone.createdAtMs) / totalDuration,
        0,
        1
      );

      this.hazardGraphics.fillStyle(zone.primaryColor, 0.12 + progress * 0.18);
      this.hazardGraphics.fillCircle(zone.x, zone.y, zone.radiusPx);

      this.hazardGraphics.lineStyle(2.6, zone.strokeColor, 0.85);
      this.hazardGraphics.strokeCircle(zone.x, zone.y, zone.radiusPx);

      this.hazardGraphics.lineStyle(2.2, 0xfef08a, 0.92);
      this.hazardGraphics.strokeCircle(
        zone.x,
        zone.y,
        Math.max(6, zone.radiusPx * progress)
      );
    }

    // 3. Renderizar explosión monumental al derrotar a un jefe
    this.destructionExplosions = this.destructionExplosions.filter(
      (e) => currentTimeMs - e.createdAtMs < e.durationMs
    );

    for (const exp of this.destructionExplosions) {
      const progress = Phaser.Math.Clamp(
        (currentTimeMs - exp.createdAtMs) / exp.durationMs,
        0,
        1
      );
      const ease = 1 - Math.pow(1 - progress, 3);
      const alpha = (1 - progress) * 0.95;
      const outerR = exp.baseRadius + ease * 145;

      this.hazardGraphics.fillStyle(exp.primaryColor, alpha * 0.25);
      this.hazardGraphics.fillCircle(exp.x, exp.y, outerR);

      this.hazardGraphics.lineStyle(4.5 * (1 - progress * 0.4), exp.strokeColor, alpha);
      this.hazardGraphics.strokeCircle(exp.x, exp.y, outerR);

      this.hazardGraphics.lineStyle(2.5, exp.coreColor, alpha * 0.9);
      this.hazardGraphics.strokeCircle(exp.x, exp.y, outerR * 0.65);
    }
  }

  private spawnFloatingNotice(
    x: number,
    y: number,
    message: string,
    colorHex: string,
    currentTimeMs: number
  ): void {
    const textObj = this.scene.add.text(x, y, message, {
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: '13px',
      fontStyle: 'bold',
      color: colorHex,
      stroke: '#020617',
      strokeThickness: 4,
    });
    textObj.setOrigin(0.5, 0.5);
    textObj.setDepth(36);

    this.floatingNotices.push({
      textObj,
      startY: y,
      createdAtMs: currentTimeMs,
      durationMs: 1450,
    });
  }

  private updateFloatingNotices(currentTimeMs: number): void {
    const remaining: FloatingBossNotice[] = [];
    for (const n of this.floatingNotices) {
      const elapsed = currentTimeMs - n.createdAtMs;
      if (elapsed >= n.durationMs) {
        n.textObj.destroy();
        continue;
      }
      const prog = Phaser.Math.Clamp(elapsed / n.durationMs, 0, 1);
      n.textObj.setY(n.startY - prog * 34);
      n.textObj.setAlpha(1 - Math.pow(prog, 1.7));
      remaining.push(n);
    }
    this.floatingNotices = remaining;
  }

  private cleanupActiveBossEntity(): void {
    if (!this.activeBoss) return;
    const container = this.activeBoss.getContainer();
    if (this.physicsGroup?.children && this.physicsGroup.contains(container)) {
      this.physicsGroup.remove(container, true, false);
    }
    this.activeBoss.destroy();
    this.activeBoss = null;
    this.activeAttack = null;
    this.activeDash = null;
  }

  public destroy(): void {
    this.cleanupActiveBossEntity();
    this.spawnWarning = null;
    this.queuedBossIds = [];
    this.bombardmentZones = [];
    this.destructionExplosions = [];
    for (const n of this.floatingNotices) {
      n.textObj.destroy();
    }
    this.floatingNotices = [];
    if (this.physicsGroup?.children) {
      this.physicsGroup.clear(true, true);
      this.physicsGroup.destroy();
    }
    this.hazardGraphics?.clear();
    this.hazardGraphics?.destroy();
  }
}
