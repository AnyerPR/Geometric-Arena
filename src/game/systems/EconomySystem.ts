import Phaser from 'phaser';
import {
  BOSS_RESOURCE_REWARDS,
  BOSS_SKILL_PROJECTILE_SPECS,
  BOSS_UNIQUE_SKILL_DROP_CHANCE_FRESH,
  BOSS_UNIQUE_SKILL_DROP_CHANCE_REMAINING,
  ENEMY_RESOURCE_REWARDS,
  POLYGON_RESOURCE_REWARDS,
  REPAIR_STATION_OPTIONS_CONFIG,
  SAFE_ZONE_STATIONS_CONFIG,
  findAuxiliarySkillById,
  getBossUniqueSkillsByBossId,
} from '../config/EconomyConfig';
import { SAFE_ZONE_CONFIG } from '../config/SafeZoneConfig';
import { PlayerEntity } from '../entities/PlayerEntity';
import {
  AuxiliarySkillCatalogItemSpec,
  AuxiliarySkillKind,
  AuxiliarySkillRejectionReason,
  AuxiliarySkillSlotKey,
  AuxiliarySlotStatus,
  AuxiliarySlotTelemetryState,
  BossArchetypeId,
  BossSkillDropNotificationSnapshot,
  EnemyArchetypeId,
  EvolutionBranch,
  PlayerEconomyTelemetryState,
  PolygonType,
  ProjectileConfigSpec,
  RepairRejectionReason,
  ResourceCostSpec,
  ResourceGainNotificationSnapshot,
  SafeZoneStationKind,
  SafeZoneStationPlacementSpec,
  SkillPurchaseRejectionReason,
  Vector2D,
} from '../types/GameTypes';
import { HealthSystem } from './HealthSystem';
import { MovementSystem } from './MovementSystem';

export interface ResourceAwardResult {
  readonly granted: boolean;
  readonly targetId: string;
  readonly modulesAdded: number;
  readonly partsAdded: number;
  readonly totalModules: number;
  readonly totalParts: number;
}

export interface RepairOperationResult {
  readonly repaired: boolean;
  readonly mode: 'PARTIAL' | 'FULL';
  readonly rejectionReason: RepairRejectionReason | null;
  readonly hpBefore: number;
  readonly hpAfter: number;
  readonly healedAmount: number;
  readonly modulesSpent: number;
  readonly partsSpent: number;
  readonly modulesRemaining: number;
  readonly partsRemaining: number;
  readonly detail: string;
}

export interface SkillPurchaseOperationResult {
  readonly purchased: boolean;
  readonly skillId: string;
  readonly skillName: string;
  readonly rejectionReason: SkillPurchaseRejectionReason | null;
  readonly modulesSpent: number;
  readonly partsSpent: number;
  readonly modulesRemaining: number;
  readonly partsRemaining: number;
  readonly autoEquippedSlot: AuxiliarySkillSlotKey | null;
  readonly detail: string;
}

export interface SkillEquipOperationResult {
  readonly equipped: boolean;
  readonly slotKey: AuxiliarySkillSlotKey;
  readonly skillId: string | null;
  readonly equippedSlots: Readonly<Record<AuxiliarySkillSlotKey, string | null>>;
  readonly detail: string;
}

export interface AuxiliarySkillActivationResult {
  readonly activated: boolean;
  readonly slotKey: AuxiliarySkillSlotKey;
  readonly skillId: string | null;
  readonly skillKind: AuxiliarySkillKind | null;
  readonly skillName: string;
  readonly rejectionReason: AuxiliarySkillRejectionReason | null;
  readonly detail: string;
}

export interface EmpDischargeWaveOutcome {
  readonly enemiesDamaged: number;
  readonly enemiesDestroyed: number;
  readonly polygonsDamaged: number;
  readonly bossDamaged: boolean;
  readonly targetsPushed: number;
}

export interface BossSkillDropResult {
  readonly dropped: boolean;
  readonly skill: AuxiliarySkillCatalogItemSpec | null;
}

export interface EconomySystemCallbacks {
  readonly onStateChanged?: () => void;
  readonly onEmpDischargeWave?: (
    epicenter: Vector2D,
    radiusPx: number,
    damage: number,
    pushForce: number,
    currentTimeMs: number
  ) => EmpDischargeWaveOutcome;
  readonly onSpawnBossSkillProjectile?: (
    skillDisplayName: string,
    origin: Vector2D,
    angleRad: number,
    projectileSpec: ProjectileConfigSpec,
    currentTimeMs: number
  ) => void;
  readonly onAuxiliarySkillActivatedAudio?: (kind: AuxiliarySkillKind) => void;
  readonly onBossSkillDropAudio?: () => void;
}

interface ActiveResourceNotification {
  readonly id: string;
  readonly sourceLabel: string;
  readonly modulesAdded: number;
  readonly partsAdded: number;
  readonly createdAtMs: number;
  readonly durationMs: number;
}

interface FloatingWorldResourceText {
  readonly textObj: Phaser.GameObjects.Text;
  readonly startY: number;
  readonly createdAtMs: number;
  readonly durationMs: number;
}

interface StationActivationPulse {
  readonly x: number;
  readonly y: number;
  readonly color: number;
  readonly maxRadius: number;
  readonly createdAtMs: number;
  readonly durationMs: number;
}

interface EmpVisualWaveEffect {
  readonly x: number;
  readonly y: number;
  readonly maxRadius: number;
  readonly createdAtMs: number;
  readonly durationMs: number;
  readonly rayAngles: readonly number[];
}

interface RegenRisingCrossParticle {
  x: number;
  y: number;
  vy: number;
  size: number;
  createdAtMs: number;
  durationMs: number;
}

interface KineticWakeParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: number;
  createdAtMs: number;
  durationMs: number;
}

interface SlotRuntimeTracker {
  activeSkillId: string | null;
  activeSkillKind: AuxiliarySkillKind | null;
  activeStartedAtMs: number;
  activeEndsAtMs: number;
  cooldownStartedAtMs: number;
  cooldownEndsAtMs: number;
  cooldownDurationMs: number;
  activationsCount: number;
  appliedSpeedMultiplier: number;
  appliedDamageReduction: number;
  regenHealPerTick: number;
  regenTicksRemaining: number;
  nextRegenTickAtMs: number;
}

/**
 * Sistema modular de Economía, Recursos (Módulos y Piezas), Instalaciones de la Zona Segura
 * y Ejecución Real de Habilidades Auxiliares en Tecla [1] y Tecla [2] (Fase 1 + Fase 2):
 * - Gestiona Módulos y Piezas con protección anti-duplicados por targetId.
 * - Renderiza la Estación de Reparación y la Máquina de Habilidades dentro de la Zona Segura.
 * - Controla el bloqueo de la Ranura 2 para el tanque inicial (desbloqueándola al evolucionar).
 * - Ejecuta los efectos reales, duraciones, cooldowns individuales y animaciones geométricas de:
 *   1. Impulso Cinético (aumento temporal de velocidad adaptado por rama).
 *   2. Campo Regenerativo (recuperación gradual de vida en 8 pulsos adaptada por rama).
 *   3. Descarga Electromagnética (onda radial que daña y empuja enemigos/polígonos/jefe cercanos).
 *   4. Blindaje Temporal (reducción temporal del daño externo recibido adaptada por rama).
 */
export class EconomySystem {
  private readonly scene: Phaser.Scene;
  private readonly healthSystem: HealthSystem;
  private readonly movementSystem?: MovementSystem;
  private readonly onStateChanged?: () => void;
  private readonly onEmpDischargeWave?: EconomySystemCallbacks['onEmpDischargeWave'];
  private readonly onSpawnBossSkillProjectile?: EconomySystemCallbacks['onSpawnBossSkillProjectile'];
  private readonly onAuxiliarySkillActivatedAudio?: EconomySystemCallbacks['onAuxiliarySkillActivatedAudio'];
  private readonly onBossSkillDropAudio?: EconomySystemCallbacks['onBossSkillDropAudio'];

  private readonly stationGraphics: Phaser.GameObjects.Graphics;
  private readonly pulseGraphics: Phaser.GameObjects.Graphics;
  private readonly skillUnderGraphics: Phaser.GameObjects.Graphics;
  private readonly skillOverGraphics: Phaser.GameObjects.Graphics;
  private readonly repairLabelText: Phaser.GameObjects.Text;
  private readonly repairPromptText: Phaser.GameObjects.Text;
  private readonly skillLabelText: Phaser.GameObjects.Text;
  private readonly skillPromptText: Phaser.GameObjects.Text;
  private readonly inventoryLabelText: Phaser.GameObjects.Text;
  private readonly inventoryPromptText: Phaser.GameObjects.Text;
  private readonly mecaLabelText: Phaser.GameObjects.Text;
  private readonly mecaPromptText: Phaser.GameObjects.Text;

  private readonly rewardedTargetIds: Set<string> = new Set();
  private readonly purchasedSkillIds: Set<string> = new Set();
  private readonly collectedBossSkillIds: Set<string> = new Set();

  private activeBossDropNotification: {
    readonly id: string;
    readonly bossId: BossArchetypeId;
    readonly bossName: string;
    readonly skillId: string;
    readonly skillName: string;
    readonly iconSymbol: string;
    readonly accentColorHex: string;
    readonly createdAtMs: number;
    readonly durationMs: number;
  } | null = null;

  private modules: number = 0;
  private parts: number = 0;
  private totalModulesEarned: number = 0;
  private totalPartsEarned: number = 0;
  private totalModulesSpent: number = 0;
  private totalPartsSpent: number = 0;

  private repairsPerformedCount: number = 0;
  private totalHpRepaired: number = 0;

  private isSlot2Unlocked: boolean = false;
  private nearbyStation: SafeZoneStationKind | null = null;
  private activeStationModal: SafeZoneStationKind | null = null;
  private equippedSlots: Record<AuxiliarySkillSlotKey, string | null> = {
    SLOT_1: null,
    SLOT_2: null,
  };

  private readonly slotTrackers: Record<
    AuxiliarySkillSlotKey,
    SlotRuntimeTracker
  > = {
    SLOT_1: EconomySystem.createEmptySlotTracker(),
    SLOT_2: EconomySystem.createEmptySlotTracker(),
  };

  private lastStationFeedback: {
    readonly kind: 'SUCCESS' | 'ERROR';
    readonly message: string;
  } | null = null;

  private lastAuxiliaryActivationFeedback: {
    readonly slotKey: AuxiliarySkillSlotKey;
    readonly accepted: boolean;
    readonly rejectionReason: AuxiliarySkillRejectionReason | null;
    readonly message: string;
  } | null = null;

  private notificationCounter: number = 0;
  private activeNotifications: ActiveResourceNotification[] = [];
  private floatingTexts: FloatingWorldResourceText[] = [];
  private stationPulses: StationActivationPulse[] = [];
  private empVisualWaves: EmpVisualWaveEffect[] = [];
  private regenCrossParticles: RegenRisingCrossParticle[] = [];
  private kineticWakeParticles: KineticWakeParticle[] = [];
  private lastWakeSpawnAtMs: number = 0;

  constructor(
    scene: Phaser.Scene,
    healthSystem: HealthSystem,
    onStateChangedOrCallbacks?: (() => void) | EconomySystemCallbacks,
    movementSystem?: MovementSystem
  ) {
    this.scene = scene;
    this.healthSystem = healthSystem;
    this.movementSystem = movementSystem;

    if (typeof onStateChangedOrCallbacks === 'function') {
      this.onStateChanged = onStateChangedOrCallbacks;
    } else if (onStateChangedOrCallbacks) {
      this.onStateChanged = onStateChangedOrCallbacks.onStateChanged;
      this.onEmpDischargeWave = onStateChangedOrCallbacks.onEmpDischargeWave;
      this.onSpawnBossSkillProjectile =
        onStateChangedOrCallbacks.onSpawnBossSkillProjectile;
      this.onAuxiliarySkillActivatedAudio =
        onStateChangedOrCallbacks.onAuxiliarySkillActivatedAudio;
      this.onBossSkillDropAudio =
        onStateChangedOrCallbacks.onBossSkillDropAudio;
    }

    this.stationGraphics = this.scene.add.graphics();
    this.stationGraphics.setDepth(8);

    this.skillUnderGraphics = this.scene.add.graphics();
    this.skillUnderGraphics.setDepth(19);

    this.pulseGraphics = this.scene.add.graphics();
    this.pulseGraphics.setDepth(26);

    this.skillOverGraphics = this.scene.add.graphics();
    this.skillOverGraphics.setDepth(27);

    const repairSpec = SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION;
    const skillSpec = SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE;
    const invSpec = SAFE_ZONE_STATIONS_CONFIG.INVENTORY_STATION;
    const mecaSpec = SAFE_ZONE_STATIONS_CONFIG.MECA_CONSTRUCTOR;

    this.repairLabelText = this.scene.add.text(
      repairSpec.x,
      repairSpec.y - repairSpec.structureRadiusPx - 16,
      'ESTACIÓN DE REPARACIÓN',
      {
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#6ee7b7',
        stroke: '#020617',
        strokeThickness: 3,
      }
    );
    this.repairLabelText.setOrigin(0.5, 0.5);
    this.repairLabelText.setDepth(9);

    this.repairPromptText = this.scene.add.text(
      repairSpec.x,
      repairSpec.y + repairSpec.structureRadiusPx + 16,
      '[F] Reparar Chasis',
      {
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#ecfdf5',
        backgroundColor: '#064e3bcc',
        padding: { x: 6, y: 3 },
      }
    );
    this.repairPromptText.setOrigin(0.5, 0.5);
    this.repairPromptText.setDepth(30);
    this.repairPromptText.setVisible(false);

    this.skillLabelText = this.scene.add.text(
      skillSpec.x,
      skillSpec.y - skillSpec.structureRadiusPx - 16,
      'MÁQUINA DE HABILIDADES',
      {
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#d8b4fe',
        stroke: '#020617',
        strokeThickness: 3,
      }
    );
    this.skillLabelText.setOrigin(0.5, 0.5);
    this.skillLabelText.setDepth(9);

    this.skillPromptText = this.scene.add.text(
      skillSpec.x,
      skillSpec.y + skillSpec.structureRadiusPx + 16,
      '[F] Módulos [1] y [2]',
      {
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#faf5ff',
        backgroundColor: '#3b0764cc',
        padding: { x: 6, y: 3 },
      }
    );
    this.skillPromptText.setOrigin(0.5, 0.5);
    this.skillPromptText.setDepth(30);
    this.skillPromptText.setVisible(false);

    this.inventoryLabelText = this.scene.add.text(
      invSpec.x,
      invSpec.y - invSpec.structureRadiusPx - 16,
      'INVENTARIO',
      {
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#fde68a',
        stroke: '#020617',
        strokeThickness: 3,
      }
    );
    this.inventoryLabelText.setOrigin(0.5, 0.5);
    this.inventoryLabelText.setDepth(9);

    this.inventoryPromptText = this.scene.add.text(
      invSpec.x,
      invSpec.y + invSpec.structureRadiusPx + 16,
      '[F] Inventario (Jefes)',
      {
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#fefce8',
        backgroundColor: '#78350fcc',
        padding: { x: 6, y: 3 },
      }
    );
    this.inventoryPromptText.setOrigin(0.5, 0.5);
    this.inventoryPromptText.setDepth(30);
    this.inventoryPromptText.setVisible(false);

    this.mecaLabelText = this.scene.add.text(
      mecaSpec.x,
      mecaSpec.y - mecaSpec.structureRadiusPx - 16,
      'CONSTRUCTOR MECA',
      {
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#67e8f9',
        stroke: '#020617',
        strokeThickness: 3,
      }
    );
    this.mecaLabelText.setOrigin(0.5, 0.5);
    this.mecaLabelText.setDepth(9);

    this.mecaPromptText = this.scene.add.text(
      mecaSpec.x,
      mecaSpec.y + mecaSpec.structureRadiusPx + 16,
      '[F] Constructor MECA',
      {
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#ecfeff',
        backgroundColor: '#083344cc',
        padding: { x: 6, y: 3 },
      }
    );
    this.mecaPromptText.setOrigin(0.5, 0.5);
    this.mecaPromptText.setDepth(30);
    this.mecaPromptText.setVisible(false);

    this.renderStations(0);
  }

  private static createEmptySlotTracker(): SlotRuntimeTracker {
    return {
      activeSkillId: null,
      activeSkillKind: null,
      activeStartedAtMs: 0,
      activeEndsAtMs: 0,
      cooldownStartedAtMs: 0,
      cooldownEndsAtMs: 0,
      cooldownDurationMs: 0,
      activationsCount: 0,
      appliedSpeedMultiplier: 1,
      appliedDamageReduction: 0,
      regenHealPerTick: 0,
      regenTicksRemaining: 0,
      nextRegenTickAtMs: 0,
    };
  }

  /**
   * Sincroniza el desbloqueo de la Ranura 2 [Tecla 2] según el estado de evolución del jugador:
   * - El tanque inicial ('BASE') solo puede usar la Ranura 1 [Tecla 1]; la Ranura 2 permanece bloqueada.
   * - Los tanques evolucionados ('ASSAULT', 'ARTILLERY', 'DEFENSE') desbloquean la Ranura 2 [Tecla 2].
   */
  public setSlot2Unlocked(unlocked: boolean, player?: PlayerEntity): void {
    if (this.isSlot2Unlocked === unlocked) return;
    this.isSlot2Unlocked = unlocked;

    if (!unlocked && this.equippedSlots.SLOT_2 !== null) {
      this.cleanupActiveSlotEffects('SLOT_2', player);
      this.equippedSlots = {
        ...this.equippedSlots,
        SLOT_2: null,
      };
    }

    this.onStateChanged?.();
  }

  public getIsSlot2Unlocked(): boolean {
    return this.isSlot2Unlocked;
  }

  /**
   * Comprueba que ambas estaciones geométricas estén estrictamente dentro del perímetro de la Zona Segura.
   */
  public areStationsInsideSafeZone(): boolean {
    const stations: SafeZoneStationPlacementSpec[] = [
      SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION,
      SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE,
      SAFE_ZONE_STATIONS_CONFIG.INVENTORY_STATION,
      SAFE_ZONE_STATIONS_CONFIG.MECA_CONSTRUCTOR,
    ];
    for (const st of stations) {
      const dist = Math.hypot(
        st.x - SAFE_ZONE_CONFIG.centerX,
        st.y - SAFE_ZONE_CONFIG.centerY
      );
      if (dist + st.structureRadiusPx >= SAFE_ZONE_CONFIG.radiusPx) {
        return false;
      }
    }
    return true;
  }

  /**
   * Otorga Piezas (y Módulos en pentágonos) al destruir un polígono por acción del jugador.
   * Bloquea recompensas duplicadas para el mismo targetId.
   */
  public awardPolygonResources(
    targetId: string,
    polygonType: PolygonType,
    worldPosition: Vector2D,
    currentTimeMs: number
  ): ResourceAwardResult {
    const reward = POLYGON_RESOURCE_REWARDS[polygonType];
    const label =
      polygonType === 'PENTAGON'
        ? 'Pentágono'
        : polygonType === 'TRIANGLE'
          ? 'Triángulo'
          : 'Cuadrado';
    return this.grantTargetResources(
      targetId,
      label,
      reward.modules,
      reward.parts,
      worldPosition,
      currentTimeMs
    );
  }

  /**
   * Otorga Módulos y Piezas al derrotar a un tanque enemigo controlado por IA.
   * Bloquea recompensas duplicadas para el mismo targetId.
   */
  public awardEnemyResources(
    targetId: string,
    archetypeId: EnemyArchetypeId,
    displayName: string,
    worldPosition: Vector2D,
    currentTimeMs: number
  ): ResourceAwardResult {
    const reward = ENEMY_RESOURCE_REWARDS[archetypeId];
    return this.grantTargetResources(
      targetId,
      displayName,
      reward.modules,
      reward.parts,
      worldPosition,
      currentTimeMs
    );
  }

  /**
   * Otorga Módulos y/o Piezas al destruir un meteorito del espacio exterior en Supervivencia.
   * Bloquea recompensas duplicadas para el mismo targetId.
   */
  public awardMeteoriteResources(
    targetId: string,
    displayName: string,
    modulesToAdd: number,
    partsToAdd: number,
    worldPosition: Vector2D,
    currentTimeMs: number
  ): ResourceAwardResult {
    return this.grantTargetResources(
      targetId,
      displayName,
      modulesToAdd,
      partsToAdd,
      worldPosition,
      currentTimeMs
    );
  }

  /**
   * Otorga una gran cantidad de Módulos y Piezas al derrotar a un Jefe de Familia.
   * Bloquea recompensas duplicadas para el mismo targetId.
   */
  public awardBossResources(
    targetId: string,
    bossArchetypeId: BossArchetypeId,
    displayName: string,
    worldPosition: Vector2D,
    currentTimeMs: number
  ): ResourceAwardResult {
    const reward = BOSS_RESOURCE_REWARDS[bossArchetypeId];
    return this.grantTargetResources(
      targetId,
      `Jefe ${displayName}`,
      reward.modules,
      reward.parts,
      worldPosition,
      currentTimeMs
    );
  }

  /**
   * Evalúa con probabilidad baja si un Jefe derrotado suelta UNA de sus 2 habilidades únicas.
   * Nunca entrega las dos habilidades del mismo jefe juntas en una misma baja.
   * La habilidad obtenida se almacena automáticamente en la estación Inventario de la Zona Segura.
   */
  public rollBossUniqueSkillDrop(
    bossArchetypeId: BossArchetypeId,
    bossDisplayName: string,
    worldPosition: Vector2D,
    currentTimeMs: number,
    guaranteedForTesting: boolean = false
  ): BossSkillDropResult {
    const bossSkills = getBossUniqueSkillsByBossId(bossArchetypeId);
    const unowned = bossSkills.filter(
      (s) => !this.collectedBossSkillIds.has(s.id)
    );
    if (unowned.length === 0) {
      return { dropped: false, skill: null };
    }

    const dropChance =
      unowned.length >= 2
        ? BOSS_UNIQUE_SKILL_DROP_CHANCE_FRESH
        : BOSS_UNIQUE_SKILL_DROP_CHANCE_REMAINING;

    if (!guaranteedForTesting && Math.random() >= dropChance) {
      return { dropped: false, skill: null };
    }

    // Seleccionar estrictamente UNA sola de las 2 habilidades del jefe (nunca juntas)
    const picked = unowned[Math.floor(Math.random() * unowned.length)];
    this.collectedBossSkillIds.add(picked.id);

    this.notificationCounter += 1;
    this.activeBossDropNotification = {
      id: `boss-drop-${this.notificationCounter}-${Math.round(currentTimeMs)}`,
      bossId: bossArchetypeId,
      bossName: bossDisplayName,
      skillId: picked.id,
      skillName: picked.name,
      iconSymbol: picked.iconSymbol,
      accentColorHex: picked.accentColorHex,
      createdAtMs: currentTimeMs,
      durationMs: 6500,
    };

    this.spawnFloatingBannerText(
      worldPosition.x,
      worldPosition.y - 54,
      `★ BOTÍN ÚNICO: ${picked.name} (Inventario)`,
      '#fde047',
      currentTimeMs
    );

    const invSpec = SAFE_ZONE_STATIONS_CONFIG.INVENTORY_STATION;
    this.stationPulses.push({
      x: invSpec.x,
      y: invSpec.y,
      color: 0xf59e0b,
      maxRadius: invSpec.interactionRadiusPx,
      createdAtMs: currentTimeMs,
      durationMs: 680,
    });

    this.onBossSkillDropAudio?.();
    this.onStateChanged?.();

    return {
      dropped: true,
      skill: picked,
    };
  }

  /**
   * Permite inyectar recursos explícitamente en pruebas del panel de arquitectura.
   */
  public grantResourcesForTesting(
    modulesToAdd: number,
    partsToAdd: number,
    playerPosition: Vector2D,
    currentTimeMs: number
  ): void {
    const cleanModules = Math.max(0, Math.floor(modulesToAdd));
    const cleanParts = Math.max(0, Math.floor(partsToAdd));
    if (cleanModules === 0 && cleanParts === 0) return;

    this.modules += cleanModules;
    this.parts += cleanParts;
    this.totalModulesEarned += cleanModules;
    this.totalPartsEarned += cleanParts;

    this.recordResourceGainNotification(
      'Suministro de Prueba',
      cleanModules,
      cleanParts,
      playerPosition,
      currentTimeMs
    );
    this.onStateChanged?.();
  }

  private grantTargetResources(
    targetId: string,
    sourceLabel: string,
    modulesToAdd: number,
    partsToAdd: number,
    worldPosition: Vector2D,
    currentTimeMs: number
  ): ResourceAwardResult {
    if (
      !targetId ||
      this.rewardedTargetIds.has(targetId) ||
      (modulesToAdd <= 0 && partsToAdd <= 0)
    ) {
      return {
        granted: false,
        targetId,
        modulesAdded: 0,
        partsAdded: 0,
        totalModules: this.modules,
        totalParts: this.parts,
      };
    }

    this.rewardedTargetIds.add(targetId);
    if (this.rewardedTargetIds.size > 3000) {
      const oldest = this.rewardedTargetIds.values().next().value;
      if (oldest) {
        this.rewardedTargetIds.delete(oldest);
      }
    }

    const cleanModules = Math.max(0, Math.floor(modulesToAdd));
    const cleanParts = Math.max(0, Math.floor(partsToAdd));

    this.modules += cleanModules;
    this.parts += cleanParts;
    this.totalModulesEarned += cleanModules;
    this.totalPartsEarned += cleanParts;

    this.recordResourceGainNotification(
      sourceLabel,
      cleanModules,
      cleanParts,
      worldPosition,
      currentTimeMs
    );

    this.onStateChanged?.();

    return {
      granted: true,
      targetId,
      modulesAdded: cleanModules,
      partsAdded: cleanParts,
      totalModules: this.modules,
      totalParts: this.parts,
    };
  }

  private recordResourceGainNotification(
    sourceLabel: string,
    modulesAdded: number,
    partsAdded: number,
    worldPosition: Vector2D,
    currentTimeMs: number
  ): void {
    this.notificationCounter += 1;
    const notifId = `res-notif-${this.notificationCounter}-${Math.round(currentTimeMs)}`;

    this.activeNotifications.unshift({
      id: notifId,
      sourceLabel,
      modulesAdded,
      partsAdded,
      createdAtMs: currentTimeMs,
      durationMs: 3200,
    });

    if (this.activeNotifications.length > 4) {
      this.activeNotifications.length = 4;
    }

    const segments: string[] = [];
    if (modulesAdded > 0) {
      segments.push(`+${modulesAdded} Mód.`);
    }
    if (partsAdded > 0) {
      segments.push(`+${partsAdded} Pzs.`);
    }
    if (segments.length === 0) return;

    const textColor =
      modulesAdded >= 15
        ? '#fde047'
        : modulesAdded > 0
          ? '#67e8f9'
          : '#fcd34d';

    const textObj = this.scene.add.text(
      worldPosition.x,
      worldPosition.y - 26,
      segments.join(' · '),
      {
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: modulesAdded >= 15 ? '13px' : '11px',
        fontStyle: 'bold',
        color: textColor,
        stroke: '#020617',
        strokeThickness: 3,
      }
    );
    textObj.setOrigin(0.5, 0.5);
    textObj.setDepth(34);

    this.floatingTexts.push({
      textObj,
      startY: worldPosition.y - 26,
      createdAtMs: currentTimeMs,
      durationMs: 1150,
    });
  }

  /**
   * Calcula cuánta vida restauraría actualmente la reparación parcial y la reparación completa.
   */
  public getRepairOptionAmounts(): {
    readonly missingHp: number;
    readonly partialHealAmount: number;
    readonly partialCost: ResourceCostSpec;
    readonly fullHealAmount: number;
    readonly fullCost: ResourceCostSpec;
  } {
    const currentHp = this.healthSystem.getCurrentHp();
    const maxHp = this.healthSystem.getMaxHp();
    const missingHp = Math.max(0, maxHp - currentHp);
    const rawPartial = Math.max(
      1,
      Math.round(maxHp * REPAIR_STATION_OPTIONS_CONFIG.partialHealPercentOfMaxHp)
    );
    const partialHealAmount = Math.min(missingHp, rawPartial);

    return {
      missingHp,
      partialHealAmount,
      partialCost: REPAIR_STATION_OPTIONS_CONFIG.partialRepairCost,
      fullHealAmount: missingHp,
      fullCost: REPAIR_STATION_OPTIONS_CONFIG.fullRepairCost,
    };
  }

  public canAffordCost(cost: ResourceCostSpec): boolean {
    return this.modules >= cost.modules && this.parts >= cost.parts;
  }

  /**
   * Ejecuta una reparación parcial o completa en la Estación de Reparación.
   * - Verifica proximidad a la estación, estado de vida y recursos suficientes.
   * - Impide reparaciones si el tanque ya tiene la vida completa.
   * - Descuenta Módulos y Piezas ANTES de aplicar la reparación.
   * - Jamás permite recursos negativos ni regala vida.
   */
  public tryRepairPlayer(
    mode: 'PARTIAL' | 'FULL',
    playerPosition: Vector2D,
    currentTimeMs: number,
    isPaused: boolean,
    isDefeated: boolean
  ): RepairOperationResult {
    const hpBefore = this.healthSystem.getCurrentHp();
    const maxHp = this.healthSystem.getMaxHp();

    if (isDefeated) {
      this.lastStationFeedback = {
        kind: 'ERROR',
        message: 'No se puede reparar un chasis destruido.',
      };
      this.onStateChanged?.();
      return {
        repaired: false,
        mode,
        rejectionReason: 'DEFEATED',
        hpBefore,
        hpAfter: hpBefore,
        healedAmount: 0,
        modulesSpent: 0,
        partsSpent: 0,
        modulesRemaining: this.modules,
        partsRemaining: this.parts,
        detail: this.lastStationFeedback.message,
      };
    }

    if (isPaused) {
      this.lastStationFeedback = {
        kind: 'ERROR',
        message: 'Partida en pausa por elección de evolución.',
      };
      this.onStateChanged?.();
      return {
        repaired: false,
        mode,
        rejectionReason: 'PAUSED',
        hpBefore,
        hpAfter: hpBefore,
        healedAmount: 0,
        modulesSpent: 0,
        partsSpent: 0,
        modulesRemaining: this.modules,
        partsRemaining: this.parts,
        detail: this.lastStationFeedback.message,
      };
    }

    if (!this.isPlayerNearStation('REPAIR_STATION', playerPosition)) {
      this.lastStationFeedback = {
        kind: 'ERROR',
        message: 'Debes acercarte a la Estación de Reparación en la Zona Segura.',
      };
      this.onStateChanged?.();
      return {
        repaired: false,
        mode,
        rejectionReason: 'NOT_NEAR_STATION',
        hpBefore,
        hpAfter: hpBefore,
        healedAmount: 0,
        modulesSpent: 0,
        partsSpent: 0,
        modulesRemaining: this.modules,
        partsRemaining: this.parts,
        detail: this.lastStationFeedback.message,
      };
    }

    const { missingHp, partialHealAmount, partialCost, fullHealAmount, fullCost } =
      this.getRepairOptionAmounts();

    if (missingHp <= 0 || hpBefore >= maxHp) {
      this.lastStationFeedback = {
        kind: 'ERROR',
        message: 'El tanque ya tiene la vida completa (100% HP).',
      };
      this.onStateChanged?.();
      return {
        repaired: false,
        mode,
        rejectionReason: 'FULL_HEALTH',
        hpBefore,
        hpAfter: hpBefore,
        healedAmount: 0,
        modulesSpent: 0,
        partsSpent: 0,
        modulesRemaining: this.modules,
        partsRemaining: this.parts,
        detail: this.lastStationFeedback.message,
      };
    }

    const cost = mode === 'PARTIAL' ? partialCost : fullCost;
    const targetHeal = mode === 'PARTIAL' ? partialHealAmount : fullHealAmount;

    if (!this.canAffordCost(cost)) {
      this.lastStationFeedback = {
        kind: 'ERROR',
        message: `Recursos insuficientes: requiere ${cost.modules} Módulos y ${cost.parts} Piezas (tienes ${this.modules} Mód. y ${this.parts} Pzs.).`,
      };
      this.onStateChanged?.();
      return {
        repaired: false,
        mode,
        rejectionReason: 'INSUFFICIENT_RESOURCES',
        hpBefore,
        hpAfter: hpBefore,
        healedAmount: 0,
        modulesSpent: 0,
        partsSpent: 0,
        modulesRemaining: this.modules,
        partsRemaining: this.parts,
        detail: this.lastStationFeedback.message,
      };
    }

    // 1. Descontar recursos ANTES de aplicar la reparación (garantizando balance >= 0)
    this.modules = Math.max(0, this.modules - cost.modules);
    this.parts = Math.max(0, this.parts - cost.parts);
    this.totalModulesSpent += cost.modules;
    this.totalPartsSpent += cost.parts;

    // 2. Aplicar reparación real sobre HealthSystem
    const healOutcome = this.healthSystem.healPlayer(targetHeal);
    const hpAfter = this.healthSystem.getCurrentHp();

    this.repairsPerformedCount += 1;
    this.totalHpRepaired += healOutcome.healed;

    const stationSpec = SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION;
    this.stationPulses.push({
      x: stationSpec.x,
      y: stationSpec.y,
      color: 0x34d399,
      maxRadius: stationSpec.interactionRadiusPx,
      createdAtMs: currentTimeMs,
      durationMs: 480,
    });

    this.spawnFloatingBannerText(
      playerPosition.x,
      playerPosition.y - 42,
      `+${healOutcome.healed} HP REPARADO`,
      '#34d399',
      currentTimeMs
    );

    this.lastStationFeedback = {
      kind: 'SUCCESS',
      message:
        mode === 'PARTIAL'
          ? `Reparación parcial completada: +${healOutcome.healed} HP (${hpBefore} → ${hpAfter} HP).`
          : `Reparación completa realizada: +${healOutcome.healed} HP (${hpBefore} → ${hpAfter} HP).`,
    };
    this.onStateChanged?.();

    return {
      repaired: true,
      mode,
      rejectionReason: null,
      hpBefore,
      hpAfter,
      healedAmount: healOutcome.healed,
      modulesSpent: cost.modules,
      partsSpent: cost.parts,
      modulesRemaining: this.modules,
      partsRemaining: this.parts,
      detail: this.lastStationFeedback.message,
    };
  }

  /**
   * Compra una habilidad adicional del catálogo en la Máquina de Habilidades.
   * - Verifica proximidad a la Máquina de Habilidades, nivel requerido, recursos suficientes
   *   y evita compras duplicadas.
   * - Descuenta Módulos y Piezas antes de desbloquear la habilidad.
   * - Si hay un espacio libre y desbloqueado (Tecla 1 siempre; Tecla 2 solo en tanques evolucionados),
   *   la equipa automáticamente.
   */
  public tryPurchaseAuxiliarySkill(
    skillId: string,
    playerLevel: number,
    playerPosition: Vector2D,
    currentTimeMs: number,
    isPaused: boolean,
    isDefeated: boolean
  ): SkillPurchaseOperationResult {
    const skillSpec = this.findSkillSpec(skillId);
    const skillName = skillSpec?.name ?? skillId;

    if (isDefeated) {
      this.lastStationFeedback = {
        kind: 'ERROR',
        message: 'No puedes adquirir habilidades con el chasis destruido.',
      };
      this.onStateChanged?.();
      return {
        purchased: false,
        skillId,
        skillName,
        rejectionReason: 'DEFEATED',
        modulesSpent: 0,
        partsSpent: 0,
        modulesRemaining: this.modules,
        partsRemaining: this.parts,
        autoEquippedSlot: null,
        detail: this.lastStationFeedback.message,
      };
    }

    if (isPaused) {
      this.lastStationFeedback = {
        kind: 'ERROR',
        message: 'Partida en pausa por elección de evolución.',
      };
      this.onStateChanged?.();
      return {
        purchased: false,
        skillId,
        skillName,
        rejectionReason: 'PAUSED',
        modulesSpent: 0,
        partsSpent: 0,
        modulesRemaining: this.modules,
        partsRemaining: this.parts,
        autoEquippedSlot: null,
        detail: this.lastStationFeedback.message,
      };
    }

    if (!skillSpec) {
      this.lastStationFeedback = {
        kind: 'ERROR',
        message: 'Habilidad no encontrada en el catálogo.',
      };
      this.onStateChanged?.();
      return {
        purchased: false,
        skillId,
        skillName,
        rejectionReason: 'INVALID_SKILL',
        modulesSpent: 0,
        partsSpent: 0,
        modulesRemaining: this.modules,
        partsRemaining: this.parts,
        autoEquippedSlot: null,
        detail: this.lastStationFeedback.message,
      };
    }

    if (!this.isPlayerNearStation('SKILL_MACHINE', playerPosition)) {
      this.lastStationFeedback = {
        kind: 'ERROR',
        message:
          'Debes acercarte a la Máquina de Habilidades en la Zona Segura.',
      };
      this.onStateChanged?.();
      return {
        purchased: false,
        skillId,
        skillName,
        rejectionReason: 'NOT_NEAR_STATION',
        modulesSpent: 0,
        partsSpent: 0,
        modulesRemaining: this.modules,
        partsRemaining: this.parts,
        autoEquippedSlot: null,
        detail: this.lastStationFeedback.message,
      };
    }

    if (this.purchasedSkillIds.has(skillSpec.id)) {
      this.lastStationFeedback = {
        kind: 'ERROR',
        message: `"${skillSpec.name}" ya fue adquirida (compra duplicada bloqueada).`,
      };
      this.onStateChanged?.();
      return {
        purchased: false,
        skillId: skillSpec.id,
        skillName: skillSpec.name,
        rejectionReason: 'ALREADY_PURCHASED',
        modulesSpent: 0,
        partsSpent: 0,
        modulesRemaining: this.modules,
        partsRemaining: this.parts,
        autoEquippedSlot: null,
        detail: this.lastStationFeedback.message,
      };
    }

    if (playerLevel < skillSpec.requiredLevel) {
      this.lastStationFeedback = {
        kind: 'ERROR',
        message: `"${skillSpec.name}" requiere Nivel ${skillSpec.requiredLevel} (nivel actual: ${playerLevel}).`,
      };
      this.onStateChanged?.();
      return {
        purchased: false,
        skillId: skillSpec.id,
        skillName: skillSpec.name,
        rejectionReason: 'LEVEL_TOO_LOW',
        modulesSpent: 0,
        partsSpent: 0,
        modulesRemaining: this.modules,
        partsRemaining: this.parts,
        autoEquippedSlot: null,
        detail: this.lastStationFeedback.message,
      };
    }

    if (!this.canAffordCost(skillSpec.cost)) {
      this.lastStationFeedback = {
        kind: 'ERROR',
        message: `Recursos insuficientes para "${skillSpec.name}": cuesta ${skillSpec.cost.modules} Módulos y ${skillSpec.cost.parts} Piezas.`,
      };
      this.onStateChanged?.();
      return {
        purchased: false,
        skillId: skillSpec.id,
        skillName: skillSpec.name,
        rejectionReason: 'INSUFFICIENT_RESOURCES',
        modulesSpent: 0,
        partsSpent: 0,
        modulesRemaining: this.modules,
        partsRemaining: this.parts,
        autoEquippedSlot: null,
        detail: this.lastStationFeedback.message,
      };
    }

    // 1. Descontar Módulos y Piezas antes de registrar la adquisición
    this.modules = Math.max(0, this.modules - skillSpec.cost.modules);
    this.parts = Math.max(0, this.parts - skillSpec.cost.parts);
    this.totalModulesSpent += skillSpec.cost.modules;
    this.totalPartsSpent += skillSpec.cost.parts;

    // 2. Registrar habilidad comprada
    this.purchasedSkillIds.add(skillSpec.id);

    // 3. Si hay una ranura libre y desbloqueada, equipar automáticamente
    let autoEquippedSlot: AuxiliarySkillSlotKey | null = null;
    if (this.equippedSlots.SLOT_1 === null) {
      this.equippedSlots = {
        ...this.equippedSlots,
        SLOT_1: skillSpec.id,
      };
      autoEquippedSlot = 'SLOT_1';
    } else if (this.isSlot2Unlocked && this.equippedSlots.SLOT_2 === null) {
      this.equippedSlots = {
        ...this.equippedSlots,
        SLOT_2: skillSpec.id,
      };
      autoEquippedSlot = 'SLOT_2';
    }

    const stationSpec = SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE;
    this.stationPulses.push({
      x: stationSpec.x,
      y: stationSpec.y,
      color: 0xc084fc,
      maxRadius: stationSpec.interactionRadiusPx,
      createdAtMs: currentTimeMs,
      durationMs: 480,
    });

    const slotLabel =
      autoEquippedSlot === 'SLOT_1'
        ? ' (Equipada en Tecla [1])'
        : autoEquippedSlot === 'SLOT_2'
          ? ' (Equipada en Tecla [2])'
          : '';

    this.lastStationFeedback = {
      kind: 'SUCCESS',
      message: `Habilidad adquirida: "${skillSpec.name}"${slotLabel}.`,
    };
    this.onStateChanged?.();

    return {
      purchased: true,
      skillId: skillSpec.id,
      skillName: skillSpec.name,
      rejectionReason: null,
      modulesSpent: skillSpec.cost.modules,
      partsSpent: skillSpec.cost.parts,
      modulesRemaining: this.modules,
      partsRemaining: this.parts,
      autoEquippedSlot,
      detail: this.lastStationFeedback.message,
    };
  }

  /**
   * Asigna una habilidad ya comprada a la ranura Tecla 1 (SLOT_1) o Tecla 2 (SLOT_2),
   * o limpia la ranura si se pasa null.
   * - Impide equipar en SLOT_2 si el jugador aún usa el tanque inicial (!this.isSlot2Unlocked).
   * - Impide cambiar una ranura cuya habilidad esté en ejecución activa en ese instante.
   */
  public equipAuxiliarySkillToSlot(
    slotKey: AuxiliarySkillSlotKey,
    skillId: string | null,
    player?: PlayerEntity
  ): SkillEquipOperationResult {
    if (slotKey === 'SLOT_2' && !this.isSlot2Unlocked && skillId !== null) {
      this.lastStationFeedback = {
        kind: 'ERROR',
        message:
          'Ranura 2 [Tecla 2] bloqueada en el tanque inicial. Evoluciona tu tanque (Nivel 5) para desbloquearla.',
      };
      this.onStateChanged?.();
      return {
        equipped: false,
        slotKey,
        skillId,
        equippedSlots: { ...this.equippedSlots },
        detail: this.lastStationFeedback.message,
      };
    }

    const isOwned =
      skillId !== null &&
      (this.purchasedSkillIds.has(skillId) ||
        this.collectedBossSkillIds.has(skillId));

    if (skillId !== null && !isOwned) {
      this.lastStationFeedback = {
        kind: 'ERROR',
        message: 'Debes obtener o comprar la habilidad antes de equiparla.',
      };
      this.onStateChanged?.();
      return {
        equipped: false,
        slotKey,
        skillId,
        equippedSlots: { ...this.equippedSlots },
        detail: this.lastStationFeedback.message,
      };
    }

    // Limpiar efectos activos previos de esa ranura si se reemplaza
    this.cleanupActiveSlotEffects(slotKey, player);

    const otherSlot: AuxiliarySkillSlotKey =
      slotKey === 'SLOT_1' ? 'SLOT_2' : 'SLOT_1';
    const nextSlots: Record<AuxiliarySkillSlotKey, string | null> = {
      ...this.equippedSlots,
    };

    if (skillId !== null && nextSlots[otherSlot] === skillId) {
      this.cleanupActiveSlotEffects(otherSlot, player);
      nextSlots[otherSlot] = null;
    }
    nextSlots[slotKey] = skillId;
    this.equippedSlots = nextSlots;

    const skillSpec = skillId ? this.findSkillSpec(skillId) : null;
    const keyNumber = slotKey === 'SLOT_1' ? '1' : '2';
    this.lastStationFeedback = {
      kind: 'SUCCESS',
      message: skillSpec
        ? `"${skillSpec.name}" equipada en la Ranura ${keyNumber} [Tecla ${keyNumber}].`
        : `Ranura ${keyNumber} [Tecla ${keyNumber}] vaciada.`,
    };
    this.onStateChanged?.();

    return {
      equipped: true,
      slotKey,
      skillId,
      equippedSlots: { ...this.equippedSlots },
      detail: this.lastStationFeedback.message,
    };
  }

  /**
   * Intenta activar en combate la habilidad auxiliar equipada en la Ranura 1 [Tecla 1]
   * o en la Ranura 2 [Tecla 2].
   * Protege contra activaciones durante menús de estación, pausa de evolución, derrota,
   * ranura bloqueada (Ranura 2 en tanque inicial), ranura vacía, ejecución activa o cooldown.
   */
  public tryActivateAuxiliarySlot(
    slotKey: AuxiliarySkillSlotKey,
    player: PlayerEntity,
    currentBranch: EvolutionBranch,
    currentTimeMs: number,
    isPaused: boolean,
    isDefeated: boolean
  ): AuxiliarySkillActivationResult {
    const keyLabel = slotKey === 'SLOT_1' ? '1' : '2';
    const equippedId = this.equippedSlots[slotKey];
    const spec = equippedId ? this.findSkillSpec(equippedId) ?? null : null;
    const skillName = spec?.name ?? `Ranura ${keyLabel}`;

    if (isDefeated) {
      return this.rejectAuxiliaryActivation(
        slotKey,
        equippedId,
        spec?.kind ?? null,
        skillName,
        'DEFEATED',
        'No puedes activar habilidades estando derrotado.'
      );
    }

    if (isPaused) {
      return this.rejectAuxiliaryActivation(
        slotKey,
        equippedId,
        spec?.kind ?? null,
        skillName,
        'PAUSED',
        'No puedes activar habilidades durante la selección de evolución.'
      );
    }

    if (this.activeStationModal !== null) {
      return this.rejectAuxiliaryActivation(
        slotKey,
        equippedId,
        spec?.kind ?? null,
        skillName,
        'STATION_MODAL_OPEN',
        'Cierra la interfaz de la estación antes de activar habilidades.'
      );
    }

    if (slotKey === 'SLOT_2' && !this.isSlot2Unlocked) {
      return this.rejectAuxiliaryActivation(
        slotKey,
        equippedId,
        spec?.kind ?? null,
        'Ranura 2 Bloqueada',
        'SLOT_LOCKED',
        'La Ranura 2 [Tecla 2] está bloqueada para el tanque inicial (requiere evolucionar).'
      );
    }

    if (!equippedId || !spec) {
      return this.rejectAuxiliaryActivation(
        slotKey,
        null,
        null,
        `Ranura ${keyLabel} Vacía`,
        'EMPTY_SLOT',
        `No hay ninguna habilidad equipada en la Tecla [${keyLabel}].`
      );
    }

    const tracker = this.slotTrackers[slotKey];

    // Comprobar si la habilidad en esta ranura ya está activa
    if (
      tracker.activeSkillId !== null &&
      currentTimeMs < tracker.activeEndsAtMs
    ) {
      return this.rejectAuxiliaryActivation(
        slotKey,
        spec.id,
        spec.kind,
        spec.name,
        'ALREADY_ACTIVE',
        `"${spec.name}" ya está activa en la Tecla [${keyLabel}].`
      );
    }

    // Comprobar enfriamiento individual de la ranura
    if (currentTimeMs < tracker.cooldownEndsAtMs) {
      const remSec = ((tracker.cooldownEndsAtMs - currentTimeMs) / 1000).toFixed(
        1
      );
      return this.rejectAuxiliaryActivation(
        slotKey,
        spec.id,
        spec.kind,
        spec.name,
        'ON_COOLDOWN',
        `"${spec.name}" en enfriamiento (${remSec}s restantes).`
      );
    }

    // ¡Activación válida! Configurar temporizadores y aplicar efecto real según el tipo de habilidad
    tracker.activeSkillId = spec.id;
    tracker.activeSkillKind = spec.kind;
    tracker.activeStartedAtMs = currentTimeMs;
    tracker.activeEndsAtMs = currentTimeMs + spec.durationMs;
    tracker.cooldownStartedAtMs = currentTimeMs;
    tracker.cooldownDurationMs = spec.cooldownMs;
    tracker.cooldownEndsAtMs = currentTimeMs + spec.cooldownMs;
    tracker.activationsCount += 1;

    const playerPos = player.getPosition();
    let effectDetail = '';

    if (spec.kind === 'KINETIC_PULSE') {
      const speedMult =
        spec.branchScaling.speedMultiplierByBranch?.[currentBranch] ?? 1.35;
      tracker.appliedSpeedMultiplier = speedMult;
      this.recomputeAndApplyAuxiliarySpeed(player);

      // Aplicar impulso vectorial inmediato en la dirección actual de desplazamiento o rotación del chasis
      const vel = player.getVelocity();
      const speedNow = Math.hypot(vel.x, vel.y);
      const boostAngle =
        speedNow > 12
          ? Math.atan2(vel.y, vel.x)
          : player.getHullRotation();
      this.movementSystem?.applyImpulse(player, {
        x: Math.cos(boostAngle) * 125,
        y: Math.sin(boostAngle) * 125,
      });

      const pct = Math.round((speedMult - 1) * 100);
      effectDetail = `Impulso Cinético activado (+${pct}% velocidad para rama ${currentBranch} durante ${(spec.durationMs / 1000).toFixed(1)}s).`;
      this.spawnFloatingBannerText(
        playerPos.x,
        playerPos.y - player.getHullRadius() - 28,
        `⚡ IMPULSO +${pct}% VEL`,
        '#22d3ee',
        currentTimeMs
      );
    } else if (spec.kind === 'REGENERATIVE_FIELD') {
      const totalFraction =
        spec.branchScaling.totalHealFractionByBranch?.[currentBranch] ?? 0.3;
      const totalTargetHeal = Math.max(
        8,
        Math.round(this.healthSystem.getMaxHp() * totalFraction)
      );
      const totalTicks = 8;
      const healPerTick = Math.max(1, Math.round(totalTargetHeal / totalTicks));

      // Primer pulso curativo inmediato al activar + 7 pulsos cada 500 ms
      const firstTick = this.healthSystem.healPlayer(healPerTick);
      tracker.regenHealPerTick = healPerTick;
      tracker.regenTicksRemaining = totalTicks - 1;
      tracker.nextRegenTickAtMs = currentTimeMs + 500;

      this.spawnRegenCrossBurst(playerPos, player.getHullRadius(), currentTimeMs);
      if (firstTick.healed > 0) {
        this.spawnFloatingBannerText(
          playerPos.x,
          playerPos.y - player.getHullRadius() - 28,
          `✚ +${firstTick.healed} HP REGEN`,
          '#34d399',
          currentTimeMs
        );
      } else {
        this.spawnFloatingBannerText(
          playerPos.x,
          playerPos.y - player.getHullRadius() - 28,
          '✚ CAMPO REGENERATIVO',
          '#34d399',
          currentTimeMs
        );
      }
      effectDetail = `Campo Regenerativo activo (+${healPerTick} HP/pulso × 8 pulsos durante 4.0s).`;
    } else if (spec.kind === 'EMP_DISCHARGE') {
      const empDamage =
        spec.branchScaling.empDamageByBranch?.[currentBranch] ?? 28;
      const empRadius =
        spec.branchScaling.empRadiusPxByBranch?.[currentBranch] ?? 225;
      const empPush =
        spec.branchScaling.empPushForceByBranch?.[currentBranch] ?? 350;

      const waveOutcome = this.onEmpDischargeWave?.(
        playerPos,
        empRadius,
        empDamage,
        empPush,
        currentTimeMs
      ) ?? {
        enemiesDamaged: 0,
        enemiesDestroyed: 0,
        polygonsDamaged: 0,
        bossDamaged: false,
        targetsPushed: 0,
      };

      const rayAngles: number[] = [];
      for (let i = 0; i < 8; i++) {
        rayAngles.push((i * Math.PI) / 4 + (Math.random() - 0.5) * 0.18);
      }
      this.empVisualWaves.push({
        x: playerPos.x,
        y: playerPos.y,
        maxRadius: empRadius,
        createdAtMs: currentTimeMs,
        durationMs: spec.durationMs,
        rayAngles,
      });

      this.spawnFloatingBannerText(
        playerPos.x,
        playerPos.y - player.getHullRadius() - 28,
        `◈ DESCARGA EMP (${empDamage} DMG)`,
        '#c084fc',
        currentTimeMs
      );
      effectDetail = `Descarga Electromagnética (${empDamage} DMG, radio ${empRadius}px): ${waveOutcome.enemiesDamaged} enemigos dañados, ${waveOutcome.targetsPushed} objetivos empujados.`;
    } else if (spec.kind === 'TEMPORAL_ARMOR') {
      const reduction =
        spec.branchScaling.damageReductionByBranch?.[currentBranch] ?? 0.45;
      tracker.appliedDamageReduction = reduction;
      this.recomputeAndApplyTemporalDamageReduction();

      const pct = Math.round(reduction * 100);
      this.spawnFloatingBannerText(
        playerPos.x,
        playerPos.y - player.getHullRadius() - 28,
        `⬡ BLINDAJE -${pct}% DAÑO`,
        '#fbbf24',
        currentTimeMs
      );
      effectDetail = `Blindaje Temporal activo (-${pct}% daño externo recibido durante ${(spec.durationMs / 1000).toFixed(1)}s).`;
    } else if (spec.kind === 'BOSS_CRIMSON_RADIAL') {
      const count = 10;
      const aimBase = player.getAimAngle();
      const muzzleDist = player.getHullRadius() + 14;
      for (let i = 0; i < count; i++) {
        const angle = aimBase + (i * Math.PI * 2) / count;
        this.onSpawnBossSkillProjectile?.(
          spec.name,
          {
            x: playerPos.x + Math.cos(angle) * muzzleDist,
            y: playerPos.y + Math.sin(angle) * muzzleDist,
          },
          angle,
          BOSS_SKILL_PROJECTILE_SPECS.CRIMSON_RADIAL,
          currentTimeMs
        );
      }
      this.stationPulses.push({
        x: playerPos.x,
        y: playerPos.y,
        color: 0xf43f5e,
        maxRadius: 120,
        createdAtMs: currentTimeMs,
        durationMs: 420,
      });
      this.spawnFloatingBannerText(
        playerPos.x,
        playerPos.y - player.getHullRadius() - 28,
        '✦ ANILLO ORBITAL CARMESÍ',
        '#fb7185',
        currentTimeMs
      );
      effectDetail = 'Anillo Orbital Carmesí disparado (10 proyectiles en 360°).';
    } else if (spec.kind === 'BOSS_CRIMSON_SWARM') {
      const count = 5;
      const spread = 0.78;
      const aimBase = player.getAimAngle();
      const muzzleDist = player.getHullRadius() + 18;
      for (let i = 0; i < count; i++) {
        const ratio = count > 1 ? i / (count - 1) - 0.5 : 0;
        const angle = aimBase + ratio * spread;
        this.onSpawnBossSkillProjectile?.(
          spec.name,
          {
            x: playerPos.x + Math.cos(angle) * muzzleDist,
            y: playerPos.y + Math.sin(angle) * muzzleDist,
          },
          angle,
          BOSS_SKILL_PROJECTILE_SPECS.CRIMSON_SWARM,
          currentTimeMs
        );
      }
      this.spawnFloatingBannerText(
        playerPos.x,
        playerPos.y - player.getHullRadius() - 28,
        '❖ ENJAMBRE CARMESÍ',
        '#f43f5e',
        currentTimeMs
      );
      effectDetail = 'Enjambre Carmesí lanzado (5 drones veloces hacia tu mira).';
    } else if (spec.kind === 'BOSS_SOLAR_SALVO') {
      const count = 5;
      const spread = 0.88;
      const aimBase = player.getAimAngle();
      const muzzleDist = player.getHullRadius() + 20;
      for (let i = 0; i < count; i++) {
        const ratio = count > 1 ? i / (count - 1) - 0.5 : 0;
        const angle = aimBase + ratio * spread;
        this.onSpawnBossSkillProjectile?.(
          spec.name,
          {
            x: playerPos.x + Math.cos(angle) * muzzleDist,
            y: playerPos.y + Math.sin(angle) * muzzleDist,
          },
          angle,
          BOSS_SKILL_PROJECTILE_SPECS.SOLAR_SALVO,
          currentTimeMs
        );
      }
      this.stationPulses.push({
        x: playerPos.x,
        y: playerPos.y,
        color: 0xf97316,
        maxRadius: 110,
        createdAtMs: currentTimeMs,
        durationMs: 380,
      });
      this.spawnFloatingBannerText(
        playerPos.x,
        playerPos.y - player.getHullRadius() - 28,
        '☀ SALVA SOLAR INCANDESCENTE',
        '#fb923c',
        currentTimeMs
      );
      effectDetail = 'Salva Solar disparada (5 proyectiles solares explosivos).';
    } else if (spec.kind === 'BOSS_SOLAR_SUPERNOVA') {
      const aimBase = player.getAimAngle();
      const muzzleDist = player.getHullRadius() + 24;
      this.onSpawnBossSkillProjectile?.(
        spec.name,
        {
          x: playerPos.x + Math.cos(aimBase) * muzzleDist,
          y: playerPos.y + Math.sin(aimBase) * muzzleDist,
        },
        aimBase,
        BOSS_SKILL_PROJECTILE_SPECS.SOLAR_SUPERNOVA,
        currentTimeMs
      );
      this.movementSystem?.applyImpulse(player, {
        x: -Math.cos(aimBase) * 110,
        y: -Math.sin(aimBase) * 110,
      });
      this.stationPulses.push({
        x: playerPos.x,
        y: playerPos.y,
        color: 0xea580c,
        maxRadius: 130,
        createdAtMs: currentTimeMs,
        durationMs: 460,
      });
      this.spawnFloatingBannerText(
        playerPos.x,
        playerPos.y - player.getHullRadius() - 28,
        '✹ NÚCLEO SUPERNOVA SOLAR',
        '#fb923c',
        currentTimeMs
      );
      effectDetail = 'Núcleo Supernova lanzado (obús solar explosivo masivo).';
    } else if (spec.kind === 'BOSS_VORTEX_LUNGE') {
      const speedMult =
        spec.branchScaling.speedMultiplierByBranch?.[currentBranch] ?? 1.45;
      tracker.appliedSpeedMultiplier = speedMult;
      this.recomputeAndApplyAuxiliarySpeed(player);

      const aimBase = player.getAimAngle();
      this.movementSystem?.applyImpulse(player, {
        x: Math.cos(aimBase) * 320,
        y: Math.sin(aimBase) * 320,
      });

      const muzzleDist = player.getHullRadius() + 14;
      const bladeOffsets = [-0.42, -0.18, 0.18, 0.42];
      for (const offset of bladeOffsets) {
        const angle = aimBase + offset;
        this.onSpawnBossSkillProjectile?.(
          spec.name,
          {
            x: playerPos.x + Math.cos(angle) * muzzleDist,
            y: playerPos.y + Math.sin(angle) * muzzleDist,
          },
          angle,
          BOSS_SKILL_PROJECTILE_SPECS.VORTEX_BLADE,
          currentTimeMs
        );
      }
      this.spawnFloatingBannerText(
        playerPos.x,
        playerPos.y - player.getHullRadius() - 28,
        '➤ EMBESTIDA VÓRTICE',
        '#facc15',
        currentTimeMs
      );
      effectDetail = `Embestida Vórtice ejecutada (+${Math.round((speedMult - 1) * 100)}% vel. y 4 cuchillas).`;
    } else if (spec.kind === 'BOSS_VORTEX_SPIRAL') {
      const aimBase = player.getAimAngle();
      const muzzleDist = player.getHullRadius() + 14;
      for (let i = 0; i < 8; i++) {
        const angle = aimBase + (i * Math.PI * 2) / 8 + 0.12;
        this.onSpawnBossSkillProjectile?.(
          spec.name,
          {
            x: playerPos.x + Math.cos(angle) * muzzleDist,
            y: playerPos.y + Math.sin(angle) * muzzleDist,
          },
          angle,
          BOSS_SKILL_PROJECTILE_SPECS.VORTEX_BLADE,
          currentTimeMs
        );
      }
      this.stationPulses.push({
        x: playerPos.x,
        y: playerPos.y,
        color: 0xfacc15,
        maxRadius: 115,
        createdAtMs: currentTimeMs,
        durationMs: 360,
      });
      this.spawnFloatingBannerText(
        playerPos.x,
        playerPos.y - player.getHullRadius() - 28,
        '✧ TORBELLINO DE CUCHILLAS',
        '#fde047',
        currentTimeMs
      );
      effectDetail = 'Torbellino de Cuchillas desatado (8 cuchillas hipercinéticas).';
    } else if (spec.kind === 'BOSS_TITAN_QUAKE') {
      const quakeRadius = 310;
      const quakeDamage = 62;
      const quakePush = 560;
      const waveOutcome = this.onEmpDischargeWave?.(
        playerPos,
        quakeRadius,
        quakeDamage,
        quakePush,
        currentTimeMs
      ) ?? {
        enemiesDamaged: 0,
        enemiesDestroyed: 0,
        polygonsDamaged: 0,
        bossDamaged: false,
        targetsPushed: 0,
      };

      const muzzleDist = player.getHullRadius() + 14;
      for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI * 2) / 8;
        this.onSpawnBossSkillProjectile?.(
          spec.name,
          {
            x: playerPos.x + Math.cos(angle) * muzzleDist,
            y: playerPos.y + Math.sin(angle) * muzzleDist,
          },
          angle,
          BOSS_SKILL_PROJECTILE_SPECS.TITAN_SHRAPNEL,
          currentTimeMs
        );
      }

      const rayAngles: number[] = [];
      for (let i = 0; i < 8; i++) {
        rayAngles.push((i * Math.PI) / 4);
      }
      this.empVisualWaves.push({
        x: playerPos.x,
        y: playerPos.y,
        maxRadius: quakeRadius,
        createdAtMs: currentTimeMs,
        durationMs: spec.durationMs,
        rayAngles,
      });
      this.stationPulses.push({
        x: playerPos.x,
        y: playerPos.y,
        color: 0xef4444,
        maxRadius: quakeRadius,
        createdAtMs: currentTimeMs,
        durationMs: 560,
      });
      this.spawnFloatingBannerText(
        playerPos.x,
        playerPos.y - player.getHullRadius() - 28,
        '⬢ ONDA SÍSMICA DEL TITÁN',
        '#f87171',
        currentTimeMs
      );
      effectDetail = `Onda Sísmica del Titán (${quakeDamage} DMG + 8 esquirlas): ${waveOutcome.enemiesDamaged} enemigos impactados.`;
    } else if (spec.kind === 'BOSS_TITAN_FORTRESS') {
      const reduction =
        spec.branchScaling.damageReductionByBranch?.[currentBranch] ?? 0.6;
      tracker.appliedDamageReduction = reduction;
      this.recomputeAndApplyTemporalDamageReduction();

      const healAmount = Math.max(
        10,
        Math.round(this.healthSystem.getMaxHp() * 0.2)
      );
      const healRes = this.healthSystem.healPlayer(healAmount);
      this.stationPulses.push({
        x: playerPos.x,
        y: playerPos.y,
        color: 0xf87171,
        maxRadius: 110,
        createdAtMs: currentTimeMs,
        durationMs: 520,
      });

      const pct = Math.round(reduction * 100);
      this.spawnFloatingBannerText(
        playerPos.x,
        playerPos.y - player.getHullRadius() - 28,
        `⛨ CORAZA TITÁN (-${pct}% DMG${healRes.healed > 0 ? ` · +${healRes.healed} HP` : ''})`,
        '#fca5a5',
        currentTimeMs
      );
      effectDetail = `Coraza del Titán activa (-${pct}% daño durante 5.0s y +${healRes.healed} HP restaurados).`;
    } else if (spec.kind === 'BOSS_VOID_LANCE') {
      const aimBase = player.getAimAngle();
      const muzzleDist = player.getHullRadius() + 24;
      this.onSpawnBossSkillProjectile?.(
        spec.name,
        {
          x: playerPos.x + Math.cos(aimBase) * muzzleDist,
          y: playerPos.y + Math.sin(aimBase) * muzzleDist,
        },
        aimBase,
        BOSS_SKILL_PROJECTILE_SPECS.VOID_LANCE,
        currentTimeMs
      );
      this.stationPulses.push({
        x: playerPos.x,
        y: playerPos.y,
        color: 0xc084fc,
        maxRadius: 95,
        createdAtMs: currentTimeMs,
        durationMs: 360,
      });
      this.spawnFloatingBannerText(
        playerPos.x,
        playerPos.y - player.getHullRadius() - 28,
        '⟐ LANZA DEL VACÍO',
        '#d8b4fe',
        currentTimeMs
      );
      effectDetail = 'Lanza del Vacío disparada (impacto de precisión abisal).';
    } else if (spec.kind === 'BOSS_VOID_CONVERGENCE') {
      const count = 5;
      const spread = 0.44;
      const aimBase = player.getAimAngle();
      const muzzleDist = player.getHullRadius() + 20;
      for (let i = 0; i < count; i++) {
        const ratio = count > 1 ? i / (count - 1) - 0.5 : 0;
        const angle = aimBase + ratio * spread;
        this.onSpawnBossSkillProjectile?.(
          spec.name,
          {
            x: playerPos.x + Math.cos(angle) * muzzleDist,
            y: playerPos.y + Math.sin(angle) * muzzleDist,
          },
          angle,
          BOSS_SKILL_PROJECTILE_SPECS.VOID_CONVERGENCE,
          currentTimeMs
        );
      }
      this.stationPulses.push({
        x: playerPos.x,
        y: playerPos.y,
        color: 0xd946ef,
        maxRadius: 115,
        createdAtMs: currentTimeMs,
        durationMs: 400,
      });
      this.spawnFloatingBannerText(
        playerPos.x,
        playerPos.y - player.getHullRadius() - 28,
        '✴ LANZAS CONVERGENTES',
        '#e879f9',
        currentTimeMs
      );
      effectDetail = 'Lanzas Convergentes disparadas (5 lanzas cuánticas del vacío).';
    }

    this.onAuxiliarySkillActivatedAudio?.(spec.kind);

    this.lastAuxiliaryActivationFeedback = {
      slotKey,
      accepted: true,
      rejectionReason: null,
      message: effectDetail,
    };

    this.onStateChanged?.();

    return {
      activated: true,
      slotKey,
      skillId: spec.id,
      skillKind: spec.kind,
      skillName: spec.name,
      rejectionReason: null,
      detail: effectDetail,
    };
  }

  private rejectAuxiliaryActivation(
    slotKey: AuxiliarySkillSlotKey,
    skillId: string | null,
    skillKind: AuxiliarySkillKind | null,
    skillName: string,
    rejectionReason: AuxiliarySkillRejectionReason,
    detail: string
  ): AuxiliarySkillActivationResult {
    this.lastAuxiliaryActivationFeedback = {
      slotKey,
      accepted: false,
      rejectionReason,
      message: detail,
    };
    this.onStateChanged?.();
    return {
      activated: false,
      slotKey,
      skillId,
      skillKind,
      skillName,
      rejectionReason,
      detail,
    };
  }

  private cleanupActiveSlotEffects(
    slotKey: AuxiliarySkillSlotKey,
    player?: PlayerEntity
  ): void {
    const tracker = this.slotTrackers[slotKey];
    tracker.activeSkillId = null;
    tracker.activeSkillKind = null;
    tracker.activeEndsAtMs = 0;
    tracker.appliedSpeedMultiplier = 1;
    tracker.appliedDamageReduction = 0;
    tracker.regenTicksRemaining = 0;
    this.recomputeAndApplyAuxiliarySpeed(player);
    this.recomputeAndApplyTemporalDamageReduction();
  }

  private recomputeAndApplyAuxiliarySpeed(player?: PlayerEntity): void {
    const isSpeedSkill = (kind: AuxiliarySkillKind | null): boolean =>
      kind === 'KINETIC_PULSE' || kind === 'BOSS_VORTEX_LUNGE';
    const mult1 = isSpeedSkill(this.slotTrackers.SLOT_1.activeSkillKind)
      ? this.slotTrackers.SLOT_1.appliedSpeedMultiplier
      : 1;
    const mult2 = isSpeedSkill(this.slotTrackers.SLOT_2.activeSkillKind)
      ? this.slotTrackers.SLOT_2.appliedSpeedMultiplier
      : 1;
    const effectiveAuxMult = Math.max(mult1, mult2);
    this.movementSystem?.setAuxiliarySpeedMultiplier(effectiveAuxMult, player);
  }

  private recomputeAndApplyTemporalDamageReduction(): void {
    const isArmorSkill = (kind: AuxiliarySkillKind | null): boolean =>
      kind === 'TEMPORAL_ARMOR' || kind === 'BOSS_TITAN_FORTRESS';
    const red1 = isArmorSkill(this.slotTrackers.SLOT_1.activeSkillKind)
      ? this.slotTrackers.SLOT_1.appliedDamageReduction
      : 0;
    const red2 = isArmorSkill(this.slotTrackers.SLOT_2.activeSkillKind)
      ? this.slotTrackers.SLOT_2.appliedDamageReduction
      : 0;
    const effectiveReduction = Math.max(red1, red2);
    this.healthSystem.setTemporalDamageReduction(effectiveReduction);
  }

  public isPlayerNearStation(
    kind: SafeZoneStationKind,
    playerPosition: Vector2D
  ): boolean {
    const spec = SAFE_ZONE_STATIONS_CONFIG[kind];
    const dist = Math.hypot(
      playerPosition.x - spec.x,
      playerPosition.y - spec.y
    );
    return dist <= spec.interactionRadiusPx;
  }

  public openNearbyStationModal(
    playerPosition: Vector2D
  ): SafeZoneStationKind | null {
    const near = this.detectNearbyStation(playerPosition);
    if (!near) return null;
    this.activeStationModal = near;
    this.lastStationFeedback = null;
    this.onStateChanged?.();
    return this.activeStationModal;
  }

  public openSpecificStationModalIfNearby(
    kind: SafeZoneStationKind,
    playerPosition: Vector2D
  ): boolean {
    if (!this.isPlayerNearStation(kind, playerPosition)) {
      return false;
    }
    this.activeStationModal = kind;
    this.lastStationFeedback = null;
    this.onStateChanged?.();
    return true;
  }

  public closeStationModal(): void {
    if (this.activeStationModal !== null || this.lastStationFeedback !== null) {
      this.activeStationModal = null;
      this.lastStationFeedback = null;
      this.onStateChanged?.();
    }
  }

  public update(
    playerPosition: Vector2D,
    currentTimeMs: number,
    isPaused: boolean,
    isDefeated: boolean,
    isInteractJustPressed: boolean,
    player?: PlayerEntity,
    deltaMs: number = 16
  ): void {
    // 1. Limpiar notificaciones expiradas del HUD
    const prevNotifCount = this.activeNotifications.length;
    this.activeNotifications = this.activeNotifications.filter(
      (n) => currentTimeMs - n.createdAtMs < n.durationMs
    );
    let stateChanged = this.activeNotifications.length !== prevNotifCount;

    if (
      this.activeBossDropNotification &&
      currentTimeMs - this.activeBossDropNotification.createdAtMs >=
        this.activeBossDropNotification.durationMs
    ) {
      this.activeBossDropNotification = null;
      stateChanged = true;
    }

    // 2. Si el jugador es derrotado, cancelar inmediatamente efectos activos de ambas ranuras
    if (isDefeated) {
      if (
        this.slotTrackers.SLOT_1.activeSkillId !== null ||
        this.slotTrackers.SLOT_2.activeSkillId !== null
      ) {
        this.cleanupActiveSlotEffects('SLOT_1', player);
        this.cleanupActiveSlotEffects('SLOT_2', player);
        stateChanged = true;
      }
    }

    // 3. Si el jugador está derrotado o en pausa por evolución, cerrar cualquier estación abierta
    if (isDefeated || isPaused) {
      if (this.activeStationModal !== null || this.nearbyStation !== null) {
        this.activeStationModal = null;
        this.nearbyStation = null;
        stateChanged = true;
      }
      this.repairPromptText.setVisible(false);
      this.skillPromptText.setVisible(false);
      this.inventoryPromptText.setVisible(false);
      this.mecaPromptText.setVisible(false);
      this.renderStations(currentTimeMs);
      this.renderAuxiliarySkillEffects(player, currentTimeMs, deltaMs);
      this.updateFloatingTexts(currentTimeMs);
      if (stateChanged) {
        this.onStateChanged?.();
      }
      return;
    }

    // 4. Actualizar ciclo de vida y pulsos de habilidades auxiliares activas en SLOT_1 y SLOT_2
    for (const slotKey of ['SLOT_1', 'SLOT_2'] as const) {
      const tracker = this.slotTrackers[slotKey];
      if (tracker.activeSkillId !== null) {
        // Procesar pulsos periódicos de Campo Regenerativo
        if (
          tracker.activeSkillKind === 'REGENERATIVE_FIELD' &&
          tracker.regenTicksRemaining > 0 &&
          currentTimeMs >= tracker.nextRegenTickAtMs
        ) {
          tracker.regenTicksRemaining -= 1;
          tracker.nextRegenTickAtMs += 500;
          const healRes = this.healthSystem.healPlayer(tracker.regenHealPerTick);
          this.spawnRegenCrossBurst(
            playerPosition,
            player?.getHullRadius() ?? 24,
            currentTimeMs
          );
          if (healRes.healed > 0) {
            this.spawnFloatingBannerText(
              playerPosition.x + (Math.random() - 0.5) * 16,
              playerPosition.y - (player?.getHullRadius() ?? 24) - 22,
              `+${healRes.healed} HP`,
              '#6ee7b7',
              currentTimeMs
            );
          }
          stateChanged = true;
        }

        // Comprobar expiración de la duración activa
        if (currentTimeMs >= tracker.activeEndsAtMs) {
          this.cleanupActiveSlotEffects(slotKey, player);
          stateChanged = true;
        }
      }
    }

    // 5. Evaluar cercanía del jugador a las dos instalaciones dentro de la Zona Segura
    const nextNearby = this.detectNearbyStation(playerPosition);
    if (nextNearby !== this.nearbyStation) {
      this.nearbyStation = nextNearby;
      stateChanged = true;
    }

    // 6. Si había un modal abierto y el jugador se alejó de esa estación, cerrarlo automáticamente
    if (
      this.activeStationModal !== null &&
      this.nearbyStation !== this.activeStationModal
    ) {
      this.activeStationModal = null;
      this.lastStationFeedback = null;
      stateChanged = true;
    }

    // 7. Si el jugador pulsa [F] estando cerca de una estación, abrir o cerrar su interfaz limpia
    if (isInteractJustPressed && this.nearbyStation !== null) {
      if (this.activeStationModal === this.nearbyStation) {
        this.activeStationModal = null;
        this.lastStationFeedback = null;
      } else {
        this.activeStationModal = this.nearbyStation;
        this.lastStationFeedback = null;
      }
      stateChanged = true;
    }

    this.repairPromptText.setVisible(this.nearbyStation === 'REPAIR_STATION');
    this.skillPromptText.setVisible(this.nearbyStation === 'SKILL_MACHINE');
    this.inventoryPromptText.setVisible(
      this.nearbyStation === 'INVENTORY_STATION'
    );
    this.mecaPromptText.setVisible(this.nearbyStation === 'MECA_CONSTRUCTOR');

    this.renderStations(currentTimeMs);
    this.renderStationPulses(currentTimeMs);
    this.renderAuxiliarySkillEffects(player, currentTimeMs, deltaMs);
    this.updateFloatingTexts(currentTimeMs);

    if (stateChanged) {
      this.onStateChanged?.();
    }
  }

  public resetForNewMatch(player?: PlayerEntity): void {
    this.cleanupActiveSlotEffects('SLOT_1', player);
    this.cleanupActiveSlotEffects('SLOT_2', player);
    this.slotTrackers.SLOT_1 = EconomySystem.createEmptySlotTracker();
    this.slotTrackers.SLOT_2 = EconomySystem.createEmptySlotTracker();
    this.isSlot2Unlocked = false;
    this.rewardedTargetIds.clear();
    this.purchasedSkillIds.clear();
    this.collectedBossSkillIds.clear();
    this.activeBossDropNotification = null;
    this.modules = 0;
    this.parts = 0;
    this.totalModulesEarned = 0;
    this.totalPartsEarned = 0;
    this.totalModulesSpent = 0;
    this.totalPartsSpent = 0;
    this.repairsPerformedCount = 0;
    this.totalHpRepaired = 0;
    this.nearbyStation = null;
    this.activeStationModal = null;
    this.equippedSlots = {
      SLOT_1: null,
      SLOT_2: null,
    };
    this.lastStationFeedback = null;
    this.lastAuxiliaryActivationFeedback = null;
    this.activeNotifications = [];
    for (const ft of this.floatingTexts) {
      ft.textObj.destroy();
    }
    this.floatingTexts = [];
    this.stationPulses = [];
    this.empVisualWaves = [];
    this.regenCrossParticles = [];
    this.kineticWakeParticles = [];
    this.skillUnderGraphics.clear();
    this.skillOverGraphics.clear();
    this.onStateChanged?.();
  }

  private buildSlotTelemetryState(
    slotKey: AuxiliarySkillSlotKey,
    currentTimeMs: number
  ): AuxiliarySlotTelemetryState {
    const keyLabel = slotKey === 'SLOT_1' ? '1' : '2';
    const isUnlocked = slotKey === 'SLOT_1' ? true : this.isSlot2Unlocked;
    const equippedId = this.equippedSlots[slotKey];
    const spec = equippedId ? this.findSkillSpec(equippedId) ?? null : null;
    const tracker = this.slotTrackers[slotKey];

    if (!isUnlocked) {
      return {
        slotKey,
        keyLabel,
        isUnlocked: false,
        skillId: null,
        skillKind: null,
        skillName: 'Bloqueada (Evolución)',
        iconSymbol: '🔒',
        accentColorHex: '#64748b',
        status: 'LOCKED',
        durationMs: 0,
        activeRemainingMs: 0,
        activeProgressPercent: 0,
        cooldownMs: 0,
        cooldownRemainingMs: 0,
        cooldownProgressPercent: 0,
        activationsCount: tracker.activationsCount,
      };
    }

    if (!spec) {
      return {
        slotKey,
        keyLabel,
        isUnlocked: true,
        skillId: null,
        skillKind: null,
        skillName: 'Ranura Vacía',
        iconSymbol: '·',
        accentColorHex: '#64748b',
        status: 'EMPTY',
        durationMs: 0,
        activeRemainingMs: 0,
        activeProgressPercent: 0,
        cooldownMs: 0,
        cooldownRemainingMs: 0,
        cooldownProgressPercent: 0,
        activationsCount: tracker.activationsCount,
      };
    }

    const isActive =
      tracker.activeSkillId === spec.id &&
      currentTimeMs < tracker.activeEndsAtMs;
    const activeRemainingMs = isActive
      ? Math.max(0, Math.round(tracker.activeEndsAtMs - currentTimeMs))
      : 0;
    const activeProgressPercent =
      isActive && spec.durationMs > 0
        ? Math.min(
            100,
            Math.max(0, Math.round((activeRemainingMs / spec.durationMs) * 100))
          )
        : 0;

    const isOnCooldown = !isActive && currentTimeMs < tracker.cooldownEndsAtMs;
    const cooldownRemainingMs =
      currentTimeMs < tracker.cooldownEndsAtMs
        ? Math.max(0, Math.round(tracker.cooldownEndsAtMs - currentTimeMs))
        : 0;
    const cooldownProgressPercent =
      spec.cooldownMs > 0
        ? Math.min(
            100,
            Math.max(
              0,
              Math.round(
                ((spec.cooldownMs - cooldownRemainingMs) / spec.cooldownMs) *
                  100
              )
            )
          )
        : 100;

    const status: AuxiliarySlotStatus = isActive
      ? 'ACTIVE'
      : isOnCooldown
        ? 'COOLDOWN'
        : 'READY';

    return {
      slotKey,
      keyLabel,
      isUnlocked: true,
      skillId: spec.id,
      skillKind: spec.kind,
      skillName: spec.name,
      iconSymbol: spec.iconSymbol,
      accentColorHex: spec.accentColorHex,
      status,
      durationMs: spec.durationMs,
      activeRemainingMs,
      activeProgressPercent,
      cooldownMs: spec.cooldownMs,
      cooldownRemainingMs,
      cooldownProgressPercent,
      activationsCount: tracker.activationsCount,
    };
  }

  public getState(currentTimeMs: number): PlayerEconomyTelemetryState {
    const { partialHealAmount, partialCost, fullHealAmount, fullCost } =
      this.getRepairOptionAmounts();
    const repairSpec = SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION;
    const skillSpec = SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE;
    const invSpec = SAFE_ZONE_STATIONS_CONFIG.INVENTORY_STATION;
    const mecaSpec = SAFE_ZONE_STATIONS_CONFIG.MECA_CONSTRUCTOR;

    const recentNotifications: ResourceGainNotificationSnapshot[] =
      this.activeNotifications
        .map((n) => ({
          id: n.id,
          sourceLabel: n.sourceLabel,
          modulesAdded: n.modulesAdded,
          partsAdded: n.partsAdded,
          remainingMs: Math.max(
            0,
            Math.round(n.durationMs - (currentTimeMs - n.createdAtMs))
          ),
        }))
        .filter((n) => n.remainingMs > 0);

    const lastBossSkillDropNotification: BossSkillDropNotificationSnapshot | null =
      this.activeBossDropNotification
        ? (() => {
            const rem = Math.max(
              0,
              Math.round(
                this.activeBossDropNotification.durationMs -
                  (currentTimeMs - this.activeBossDropNotification.createdAtMs)
              )
            );
            return rem > 0
              ? {
                  id: this.activeBossDropNotification.id,
                  bossId: this.activeBossDropNotification.bossId,
                  bossName: this.activeBossDropNotification.bossName,
                  skillId: this.activeBossDropNotification.skillId,
                  skillName: this.activeBossDropNotification.skillName,
                  iconSymbol: this.activeBossDropNotification.iconSymbol,
                  accentColorHex:
                    this.activeBossDropNotification.accentColorHex,
                  remainingMs: rem,
                }
              : null;
          })()
        : null;

    const slot1State = this.buildSlotTelemetryState('SLOT_1', currentTimeMs);
    const slot2State = this.buildSlotTelemetryState('SLOT_2', currentTimeMs);

    return {
      modules: this.modules,
      parts: this.parts,
      totalModulesEarned: this.totalModulesEarned,
      totalPartsEarned: this.totalPartsEarned,
      totalModulesSpent: this.totalModulesSpent,
      totalPartsSpent: this.totalPartsSpent,
      recentNotifications,
      nearbyStation: this.nearbyStation,
      nearbyStationName: this.nearbyStation
        ? SAFE_ZONE_STATIONS_CONFIG[this.nearbyStation].displayName
        : null,
      activeStationModal: this.activeStationModal,
      repairStationPosition: { x: repairSpec.x, y: repairSpec.y },
      skillMachinePosition: { x: skillSpec.x, y: skillSpec.y },
      inventoryStationPosition: { x: invSpec.x, y: invSpec.y },
      mecaConstructorPosition: { x: mecaSpec.x, y: mecaSpec.y },
      stationInteractionRadiusPx: repairSpec.interactionRadiusPx,
      partialRepairHealAmount: partialHealAmount,
      partialRepairCost: partialCost,
      fullRepairHealAmount: fullHealAmount,
      fullRepairCost: fullCost,
      canAffordPartialRepair: this.canAffordCost(partialCost),
      canAffordFullRepair: this.canAffordCost(fullCost),
      repairsPerformedCount: this.repairsPerformedCount,
      totalHpRepaired: this.totalHpRepaired,
      purchasedSkillIds: Array.from(this.purchasedSkillIds),
      collectedBossSkillIds: Array.from(this.collectedBossSkillIds),
      lastBossSkillDropNotification,
      isSlot2Unlocked: this.isSlot2Unlocked,
      equippedSlots: { ...this.equippedSlots },
      slotStates: {
        SLOT_1: slot1State,
        SLOT_2: slot2State,
      },
      activeAuxiliarySpeedMultiplier:
        this.movementSystem?.getAuxiliarySpeedMultiplier() ?? 1,
      activeTemporalDamageReductionPercent: Math.round(
        this.healthSystem.getTemporalDamageReduction() * 100
      ),
      lastStationFeedback: this.lastStationFeedback,
      lastAuxiliaryActivationFeedback: this.lastAuxiliaryActivationFeedback,
    };
  }

  private spawnFloatingBannerText(
    x: number,
    y: number,
    label: string,
    colorHex: string,
    currentTimeMs: number
  ): void {
    const textObj = this.scene.add.text(x, y, label, {
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: '12px',
      fontStyle: 'bold',
      color: colorHex,
      stroke: '#020617',
      strokeThickness: 3.5,
    });
    textObj.setOrigin(0.5, 0.5);
    textObj.setDepth(35);
    this.floatingTexts.push({
      textObj,
      startY: y,
      createdAtMs: currentTimeMs,
      durationMs: 1050,
    });
  }

  private spawnRegenCrossBurst(
    center: Vector2D,
    hullRadius: number,
    currentTimeMs: number
  ): void {
    for (let i = 0; i < 4; i++) {
      const angle = (i * Math.PI) / 2 + Math.random() * 0.6;
      const dist = hullRadius * (0.45 + Math.random() * 0.75);
      this.regenCrossParticles.push({
        x: center.x + Math.cos(angle) * dist,
        y: center.y + Math.sin(angle) * dist,
        vy: -24 - Math.random() * 14,
        size: 3.5 + Math.random() * 1.5,
        createdAtMs: currentTimeMs,
        durationMs: 620,
      });
    }
  }

  private renderAuxiliarySkillEffects(
    player: PlayerEntity | undefined,
    currentTimeMs: number,
    deltaMs: number
  ): void {
    this.skillUnderGraphics.clear();
    this.skillOverGraphics.clear();

    const dtSec = deltaMs / 1000;
    const isKineticActive =
      ((this.slotTrackers.SLOT_1.activeSkillKind === 'KINETIC_PULSE' ||
        this.slotTrackers.SLOT_1.activeSkillKind === 'BOSS_VORTEX_LUNGE') &&
        currentTimeMs < this.slotTrackers.SLOT_1.activeEndsAtMs) ||
      ((this.slotTrackers.SLOT_2.activeSkillKind === 'KINETIC_PULSE' ||
        this.slotTrackers.SLOT_2.activeSkillKind === 'BOSS_VORTEX_LUNGE') &&
        currentTimeMs < this.slotTrackers.SLOT_2.activeEndsAtMs);

    const isRegenActive =
      (this.slotTrackers.SLOT_1.activeSkillKind === 'REGENERATIVE_FIELD' &&
        currentTimeMs < this.slotTrackers.SLOT_1.activeEndsAtMs) ||
      (this.slotTrackers.SLOT_2.activeSkillKind === 'REGENERATIVE_FIELD' &&
        currentTimeMs < this.slotTrackers.SLOT_2.activeEndsAtMs);

    const isArmorActive =
      ((this.slotTrackers.SLOT_1.activeSkillKind === 'TEMPORAL_ARMOR' ||
        this.slotTrackers.SLOT_1.activeSkillKind === 'BOSS_TITAN_FORTRESS') &&
        currentTimeMs < this.slotTrackers.SLOT_1.activeEndsAtMs) ||
      ((this.slotTrackers.SLOT_2.activeSkillKind === 'TEMPORAL_ARMOR' ||
        this.slotTrackers.SLOT_2.activeSkillKind === 'BOSS_TITAN_FORTRESS') &&
        currentTimeMs < this.slotTrackers.SLOT_2.activeEndsAtMs);

    if (player && !this.healthSystem.isDefeated()) {
      const pos = player.getPosition();
      const hullR = player.getHullRadius();
      const hullRot = player.getHullRotation();

      // =======================================================================
      // EFECTO 1: IMPULSO CINÉTICO (Propulsores vectoriales y anillo aerodinámico)
      // =======================================================================
      if (isKineticActive) {
        const pulse = 0.5 + 0.5 * Math.sin(currentTimeMs * 0.018);
        const ringR = hullR + 9 + pulse * 3;

        this.skillUnderGraphics.lineStyle(2.4, 0x22d3ee, 0.85);
        this.skillUnderGraphics.strokeCircle(pos.x, pos.y, ringR);

        // Dos llamas/chevrons vectoriales detrás del chasis
        const backAngle = hullRot + Math.PI;
        const perpAngle = hullRot + Math.PI / 2;
        for (const side of [-1, 1]) {
          const baseX =
            pos.x +
            Math.cos(backAngle) * (hullR + 4) +
            Math.cos(perpAngle) * (side * hullR * 0.45);
          const baseY =
            pos.y +
            Math.sin(backAngle) * (hullR + 4) +
            Math.sin(perpAngle) * (side * hullR * 0.45);
          const tipX = baseX + Math.cos(backAngle) * (16 + pulse * 8);
          const tipY = baseY + Math.sin(backAngle) * (16 + pulse * 8);

          this.skillUnderGraphics.lineStyle(3.2, 0x38bdf8, 0.92);
          this.skillUnderGraphics.beginPath();
          this.skillUnderGraphics.moveTo(baseX, baseY);
          this.skillUnderGraphics.lineTo(tipX, tipY);
          this.skillUnderGraphics.strokePath();
        }

        if (currentTimeMs - this.lastWakeSpawnAtMs >= 45) {
          this.lastWakeSpawnAtMs = currentTimeMs;
          const jitter = (Math.random() - 0.5) * 0.55;
          const wakeAngle = backAngle + jitter;
          this.kineticWakeParticles.push({
            x: pos.x + Math.cos(backAngle) * (hullR + 5),
            y: pos.y + Math.sin(backAngle) * (hullR + 5),
            vx: Math.cos(wakeAngle) * (110 + Math.random() * 55),
            vy: Math.sin(wakeAngle) * (110 + Math.random() * 55),
            radius: 3.5 + Math.random() * 2,
            color: Math.random() > 0.35 ? 0x22d3ee : 0xfef08a,
            createdAtMs: currentTimeMs,
            durationMs: 280,
          });
        }
      }

      // =======================================================================
      // EFECTO 2: CAMPO REGENERATIVO (Matriz hexagonal esmeralda + cruces)
      // =======================================================================
      if (isRegenActive) {
        const rot = currentTimeMs * 0.0022;
        const pulse = 0.5 + 0.5 * Math.sin(currentTimeMs * 0.012);
        const fieldR = hullR + 16 + pulse * 3;
        const hexPts: Phaser.Math.Vector2[] = [];
        for (let i = 0; i < 6; i++) {
          const a = rot + (i * Math.PI) / 3;
          hexPts.push(
            new Phaser.Math.Vector2(
              pos.x + Math.cos(a) * fieldR,
              pos.y + Math.sin(a) * fieldR
            )
          );
        }

        this.skillUnderGraphics.fillStyle(0x10b981, 0.13 + pulse * 0.06);
        this.skillUnderGraphics.fillPoints(hexPts, true);
        this.skillUnderGraphics.lineStyle(2.2, 0x34d399, 0.88);
        this.skillUnderGraphics.strokePoints(hexPts, true);

        // Nodos curativos en los 6 vértices
        this.skillOverGraphics.fillStyle(0x6ee7b7, 0.95);
        for (const pt of hexPts) {
          this.skillOverGraphics.fillCircle(pt.x, pt.y, 2.8);
        }
      }

      // =======================================================================
      // EFECTO 4: BLINDAJE TEMPORAL (6 placas hexagonales doradas orbitales)
      // =======================================================================
      if (isArmorActive) {
        const orbitRot = -currentTimeMs * 0.003;
        const orbitR = hullR + 15;
        const plateCenters: Phaser.Math.Vector2[] = [];

        for (let i = 0; i < 6; i++) {
          const a = orbitRot + (i * Math.PI) / 3;
          plateCenters.push(
            new Phaser.Math.Vector2(
              pos.x + Math.cos(a) * orbitR,
              pos.y + Math.sin(a) * orbitR
            )
          );
        }

        // Red de enlace entre las 6 placas
        this.skillOverGraphics.lineStyle(1.8, 0xf59e0b, 0.62);
        this.skillOverGraphics.strokePoints(plateCenters, true);

        // Dibujar cada placa hexagonal blindada
        for (let i = 0; i < plateCenters.length; i++) {
          const center = plateCenters[i];
          const platePts: Phaser.Math.Vector2[] = [];
          const plateR = 5.5;
          for (let j = 0; j < 6; j++) {
            const pa = orbitRot * 1.5 + (j * Math.PI) / 3;
            platePts.push(
              new Phaser.Math.Vector2(
                center.x + Math.cos(pa) * plateR,
                center.y + Math.sin(pa) * plateR
              )
            );
          }
          this.skillOverGraphics.fillStyle(0xfbbf24, 0.88);
          this.skillOverGraphics.fillPoints(platePts, true);
          this.skillOverGraphics.lineStyle(1.6, 0xfef08a, 0.98);
          this.skillOverGraphics.strokePoints(platePts, true);
        }
      }
    }

    // Partículas de estela de Impulso Cinético
    const nextWake: KineticWakeParticle[] = [];
    for (const p of this.kineticWakeParticles) {
      const elapsed = currentTimeMs - p.createdAtMs;
      if (elapsed >= p.durationMs) continue;
      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
      const progress = Phaser.Math.Clamp(elapsed / p.durationMs, 0, 1);
      const alpha = (1 - progress) * 0.85;
      this.skillUnderGraphics.fillStyle(p.color, alpha);
      this.skillUnderGraphics.fillCircle(
        p.x,
        p.y,
        Math.max(1, p.radius * (1 - progress * 0.6))
      );
      nextWake.push(p);
    }
    this.kineticWakeParticles = nextWake;

    // Cruces ascendentes de Campo Regenerativo
    const nextCrosses: RegenRisingCrossParticle[] = [];
    for (const c of this.regenCrossParticles) {
      const elapsed = currentTimeMs - c.createdAtMs;
      if (elapsed >= c.durationMs) continue;
      c.y += c.vy * dtSec;
      const progress = Phaser.Math.Clamp(elapsed / c.durationMs, 0, 1);
      const alpha = (1 - progress) * 0.92;
      const arm = c.size;
      const thick = Math.max(1.4, arm * 0.48);
      this.skillOverGraphics.fillStyle(0x6ee7b7, alpha);
      this.skillOverGraphics.fillRect(
        c.x - arm,
        c.y - thick / 2,
        arm * 2,
        thick
      );
      this.skillOverGraphics.fillRect(
        c.x - thick / 2,
        c.y - arm,
        thick,
        arm * 2
      );
      nextCrosses.push(c);
    }
    this.regenCrossParticles = nextCrosses;

    // =========================================================================
    // EFECTO 3: DESCARGA ELECTROMAGNÉTICA (Onda octogonal eléctrica y arcos)
    // =========================================================================
    this.empVisualWaves = this.empVisualWaves.filter(
      (w) => currentTimeMs - w.createdAtMs < w.durationMs
    );
    for (const w of this.empVisualWaves) {
      const progress = Phaser.Math.Clamp(
        (currentTimeMs - w.createdAtMs) / w.durationMs,
        0,
        1
      );
      const easeOut = 1 - Math.pow(1 - progress, 3);
      const outerR = 24 + (w.maxRadius - 24) * easeOut;
      const innerR = outerR * 0.68;
      const alpha = (1 - progress) * 0.95;

      // Relleno de pulso electromagnético
      this.skillUnderGraphics.fillStyle(0xa855f7, alpha * 0.18);
      this.skillUnderGraphics.fillCircle(w.x, w.y, outerR);

      // Onda exterior octogonal violeta/cian
      const octPts: Phaser.Math.Vector2[] = [];
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4 + progress * 0.35;
        octPts.push(
          new Phaser.Math.Vector2(
            w.x + Math.cos(a) * outerR,
            w.y + Math.sin(a) * outerR
          )
        );
      }
      this.skillOverGraphics.lineStyle(3.5, 0xc084fc, alpha);
      this.skillOverGraphics.strokePoints(octPts, true);

      // Anillo eléctrico interior cian
      this.skillOverGraphics.lineStyle(2.2, 0x38bdf8, alpha * 0.9);
      this.skillOverGraphics.strokeCircle(w.x, w.y, innerR);

      // 8 rayos eléctricos quebrados desde el centro hasta el borde exterior
      this.skillOverGraphics.lineStyle(2, 0xe0f2fe, alpha * 0.92);
      for (let i = 0; i < w.rayAngles.length; i++) {
        const baseA = w.rayAngles[i];
        const midR = outerR * 0.54;
        const midA = baseA + (i % 2 === 0 ? 0.14 : -0.14);
        const midX = w.x + Math.cos(midA) * midR;
        const midY = w.y + Math.sin(midA) * midR;
        const endX = w.x + Math.cos(baseA) * outerR;
        const endY = w.y + Math.sin(baseA) * outerR;

        this.skillOverGraphics.beginPath();
        this.skillOverGraphics.moveTo(w.x, w.y);
        this.skillOverGraphics.lineTo(midX, midY);
        this.skillOverGraphics.lineTo(endX, endY);
        this.skillOverGraphics.strokePath();
      }
    }
  }

  private detectNearbyStation(
    playerPosition: Vector2D
  ): SafeZoneStationKind | null {
    const candidates: readonly SafeZoneStationKind[] = [
      'REPAIR_STATION',
      'SKILL_MACHINE',
      'INVENTORY_STATION',
      'MECA_CONSTRUCTOR',
    ];
    let bestKind: SafeZoneStationKind | null = null;
    let bestDist = Infinity;

    for (const kind of candidates) {
      const spec = SAFE_ZONE_STATIONS_CONFIG[kind];
      const dist = Math.hypot(
        playerPosition.x - spec.x,
        playerPosition.y - spec.y
      );
      if (dist <= spec.interactionRadiusPx && dist < bestDist) {
        bestDist = dist;
        bestKind = kind;
      }
    }
    return bestKind;
  }

  private findSkillSpec(
    skillId: string
  ): AuxiliarySkillCatalogItemSpec | undefined {
    return findAuxiliarySkillById(skillId);
  }

  private renderStations(currentTimeMs: number): void {
    this.stationGraphics.clear();

    const pulse = 0.5 + 0.5 * Math.sin(currentTimeMs * 0.004);
    const rotSlow = currentTimeMs * 0.0008;

    // =========================================================================
    // 1. ESTACIÓN DE REPARACIÓN — Bahía Octogonal Esmeralda con Cruz Geométrica
    // =========================================================================
    const repairSpec = SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION;
    const isNearRepair = this.nearbyStation === 'REPAIR_STATION';

    this.stationGraphics.lineStyle(
      isNearRepair ? 2.4 : 1.2,
      repairSpec.strokeColor,
      isNearRepair ? 0.55 + pulse * 0.35 : 0.18
    );
    this.stationGraphics.strokeCircle(
      repairSpec.x,
      repairSpec.y,
      repairSpec.interactionRadiusPx
    );

    if (isNearRepair) {
      this.stationGraphics.fillStyle(
        repairSpec.glowColor,
        0.07 + pulse * 0.04
      );
      this.stationGraphics.fillCircle(
        repairSpec.x,
        repairSpec.y,
        repairSpec.interactionRadiusPx
      );
    }

    const octPts: Phaser.Math.Vector2[] = [];
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 + Math.PI / 8;
      octPts.push(
        new Phaser.Math.Vector2(
          repairSpec.x + Math.cos(a) * repairSpec.structureRadiusPx,
          repairSpec.y + Math.sin(a) * repairSpec.structureRadiusPx
        )
      );
    }
    this.stationGraphics.fillStyle(repairSpec.primaryColor, 0.92);
    this.stationGraphics.fillPoints(octPts, true);
    this.stationGraphics.lineStyle(
      2.6,
      repairSpec.strokeColor,
      isNearRepair ? 0.98 : 0.8
    );
    this.stationGraphics.strokePoints(octPts, true);

    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const px =
        repairSpec.x + Math.cos(a) * (repairSpec.structureRadiusPx - 4);
      const py =
        repairSpec.y + Math.sin(a) * (repairSpec.structureRadiusPx - 4);
      this.stationGraphics.fillStyle(repairSpec.accentColor, 0.9);
      this.stationGraphics.fillCircle(px, py, 3.8);
    }

    const innerRingR = repairSpec.structureRadiusPx * 0.64;
    this.stationGraphics.lineStyle(1.8, repairSpec.accentColor, 0.75);
    for (let i = 0; i < 4; i++) {
      const startA = rotSlow + (i * Math.PI) / 2;
      this.stationGraphics.beginPath();
      this.stationGraphics.arc(
        repairSpec.x,
        repairSpec.y,
        innerRingR,
        startA,
        startA + 0.85,
        false
      );
      this.stationGraphics.strokePath();
    }

    const crossArm = 12;
    const crossThick = 5;
    this.stationGraphics.fillStyle(0xecfdf5, 0.95);
    this.stationGraphics.fillRect(
      repairSpec.x - crossArm,
      repairSpec.y - crossThick / 2,
      crossArm * 2,
      crossThick
    );
    this.stationGraphics.fillRect(
      repairSpec.x - crossThick / 2,
      repairSpec.y - crossArm,
      crossThick,
      crossArm * 2
    );

    // =========================================================================
    // 2. MÁQUINA DE HABILIDADES — Terminal Hexagonal Violeta/Ámbar con Prisma
    // =========================================================================
    const skillSpec = SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE;
    const isNearSkill = this.nearbyStation === 'SKILL_MACHINE';

    this.stationGraphics.lineStyle(
      isNearSkill ? 2.4 : 1.2,
      skillSpec.strokeColor,
      isNearSkill ? 0.55 + pulse * 0.35 : 0.18
    );
    this.stationGraphics.strokeCircle(
      skillSpec.x,
      skillSpec.y,
      skillSpec.interactionRadiusPx
    );

    if (isNearSkill) {
      this.stationGraphics.fillStyle(skillSpec.glowColor, 0.07 + pulse * 0.04);
      this.stationGraphics.fillCircle(
        skillSpec.x,
        skillSpec.y,
        skillSpec.interactionRadiusPx
      );
    }

    const hexPts: Phaser.Math.Vector2[] = [];
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      hexPts.push(
        new Phaser.Math.Vector2(
          skillSpec.x + Math.cos(a) * skillSpec.structureRadiusPx,
          skillSpec.y + Math.sin(a) * skillSpec.structureRadiusPx
        )
      );
    }
    this.stationGraphics.fillStyle(skillSpec.primaryColor, 0.94);
    this.stationGraphics.fillPoints(hexPts, true);
    this.stationGraphics.lineStyle(
      2.6,
      skillSpec.strokeColor,
      isNearSkill ? 0.98 : 0.8
    );
    this.stationGraphics.strokePoints(hexPts, true);

    const slot1Active = this.equippedSlots.SLOT_1 !== null;
    const slot2Active =
      this.isSlot2Unlocked && this.equippedSlots.SLOT_2 !== null;
    this.stationGraphics.fillStyle(
      slot1Active ? 0xfbbf24 : 0x64748b,
      0.95
    );
    this.stationGraphics.fillCircle(
      skillSpec.x - skillSpec.structureRadiusPx * 0.62,
      skillSpec.y,
      4.5
    );
    this.stationGraphics.fillStyle(
      slot2Active ? 0xfbbf24 : this.isSlot2Unlocked ? 0x64748b : 0x334155,
      0.95
    );
    this.stationGraphics.fillCircle(
      skillSpec.x + skillSpec.structureRadiusPx * 0.62,
      skillSpec.y,
      4.5
    );

    const diamondR = 14 + pulse * 2;
    const diamondPts: Phaser.Math.Vector2[] = [];
    for (let i = 0; i < 4; i++) {
      const a = -rotSlow * 1.4 + (i * Math.PI) / 2;
      diamondPts.push(
        new Phaser.Math.Vector2(
          skillSpec.x + Math.cos(a) * diamondR,
          skillSpec.y + Math.sin(a) * diamondR
        )
      );
    }
    this.stationGraphics.fillStyle(0xfbbf24, 0.28 + pulse * 0.2);
    this.stationGraphics.fillPoints(diamondPts, true);
    this.stationGraphics.lineStyle(2.2, 0xfde047, 0.95);
    this.stationGraphics.strokePoints(diamondPts, true);

    this.stationGraphics.fillStyle(0xffffff, 0.95);
    this.stationGraphics.fillCircle(skillSpec.x, skillSpec.y, 3.5);

    // =========================================================================
    // 3. INVENTARIO — Bóveda Acorazada Dorada/Ámbar de Habilidades de Jefes
    // =========================================================================
    const invSpec = SAFE_ZONE_STATIONS_CONFIG.INVENTORY_STATION;
    const isNearInv = this.nearbyStation === 'INVENTORY_STATION';

    this.stationGraphics.lineStyle(
      isNearInv ? 2.4 : 1.2,
      invSpec.strokeColor,
      isNearInv ? 0.58 + pulse * 0.35 : 0.2
    );
    this.stationGraphics.strokeCircle(
      invSpec.x,
      invSpec.y,
      invSpec.interactionRadiusPx
    );

    if (isNearInv) {
      this.stationGraphics.fillStyle(invSpec.glowColor, 0.08 + pulse * 0.04);
      this.stationGraphics.fillCircle(
        invSpec.x,
        invSpec.y,
        invSpec.interactionRadiusPx
      );
    }

    // Chasis geométrico cuadrado biselado (bóveda)
    const vaultR = invSpec.structureRadiusPx;
    const vaultPts: Phaser.Math.Vector2[] = [
      new Phaser.Math.Vector2(invSpec.x - vaultR * 0.72, invSpec.y - vaultR),
      new Phaser.Math.Vector2(invSpec.x + vaultR * 0.72, invSpec.y - vaultR),
      new Phaser.Math.Vector2(invSpec.x + vaultR, invSpec.y - vaultR * 0.72),
      new Phaser.Math.Vector2(invSpec.x + vaultR, invSpec.y + vaultR * 0.72),
      new Phaser.Math.Vector2(invSpec.x + vaultR * 0.72, invSpec.y + vaultR),
      new Phaser.Math.Vector2(invSpec.x - vaultR * 0.72, invSpec.y + vaultR),
      new Phaser.Math.Vector2(invSpec.x - vaultR, invSpec.y + vaultR * 0.72),
      new Phaser.Math.Vector2(invSpec.x - vaultR, invSpec.y - vaultR * 0.72),
    ];
    this.stationGraphics.fillStyle(invSpec.primaryColor, 0.94);
    this.stationGraphics.fillPoints(vaultPts, true);
    this.stationGraphics.lineStyle(
      2.6,
      invSpec.strokeColor,
      isNearInv ? 0.98 : 0.82
    );
    this.stationGraphics.strokePoints(vaultPts, true);

    // Anillo giratorio interno de cerradura de bóveda
    this.stationGraphics.lineStyle(2, invSpec.accentColor, 0.78);
    for (let i = 0; i < 3; i++) {
      const startA = -rotSlow * 1.1 + (i * Math.PI * 2) / 3;
      this.stationGraphics.beginPath();
      this.stationGraphics.arc(
        invSpec.x,
        invSpec.y,
        vaultR * 0.62,
        startA,
        startA + 1.15,
        false
      );
      this.stationGraphics.strokePath();
    }

    // Emblema central de cofre / reliquia de jefe
    const coreR = 13 + pulse * 1.8;
    const starPts: Phaser.Math.Vector2[] = [];
    for (let i = 0; i < 8; i++) {
      const r = i % 2 === 0 ? coreR : coreR * 0.48;
      const a = (i * Math.PI) / 4 + rotSlow * 0.7;
      starPts.push(
        new Phaser.Math.Vector2(
          invSpec.x + Math.cos(a) * r,
          invSpec.y + Math.sin(a) * r
        )
      );
    }
    this.stationGraphics.fillStyle(
      this.collectedBossSkillIds.size > 0 ? 0xfbbf24 : 0x92400e,
      0.75 + pulse * 0.2
    );
    this.stationGraphics.fillPoints(starPts, true);
    this.stationGraphics.lineStyle(1.8, invSpec.accentColor, 0.95);
    this.stationGraphics.strokePoints(starPts, true);

    this.stationGraphics.fillStyle(0xffffff, 0.95);
    this.stationGraphics.fillCircle(invSpec.x, invSpec.y, 3.2);

    // =========================================================================
    // 4. CONSTRUCTOR MECA — Bahía de Ensamblaje Modular Cian con Brazos Giratorios
    // =========================================================================
    const mecaSpec = SAFE_ZONE_STATIONS_CONFIG.MECA_CONSTRUCTOR;
    const isNearMeca = this.nearbyStation === 'MECA_CONSTRUCTOR';

    this.stationGraphics.lineStyle(
      isNearMeca ? 2.4 : 1.2,
      mecaSpec.strokeColor,
      isNearMeca ? 0.62 + pulse * 0.34 : 0.22
    );
    this.stationGraphics.strokeCircle(
      mecaSpec.x,
      mecaSpec.y,
      mecaSpec.interactionRadiusPx
    );

    if (isNearMeca) {
      this.stationGraphics.fillStyle(mecaSpec.glowColor, 0.08 + pulse * 0.04);
      this.stationGraphics.fillCircle(
        mecaSpec.x,
        mecaSpec.y,
        mecaSpec.interactionRadiusPx
      );
    }

    // Plataforma octogonal de ensamblaje con muescas laterales
    const mecaR = mecaSpec.structureRadiusPx;
    const mecaPts: Phaser.Math.Vector2[] = [];
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI * 2) / 8 + Math.PI / 8;
      mecaPts.push(
        new Phaser.Math.Vector2(
          mecaSpec.x + Math.cos(angle) * mecaR,
          mecaSpec.y + Math.sin(angle) * mecaR
        )
      );
    }
    this.stationGraphics.fillStyle(mecaSpec.primaryColor, 0.94);
    this.stationGraphics.fillPoints(mecaPts, true);
    this.stationGraphics.lineStyle(
      2.6,
      mecaSpec.strokeColor,
      isNearMeca ? 0.98 : 0.84
    );
    this.stationGraphics.strokePoints(mecaPts, true);

    // Cuatro brazos de pórtico modular en rotación lenta
    this.stationGraphics.lineStyle(2.2, mecaSpec.accentColor, 0.85);
    for (let i = 0; i < 4; i++) {
      const a = rotSlow * 0.9 + (i * Math.PI) / 2;
      const x1 = mecaSpec.x + Math.cos(a) * (mecaR * 0.44);
      const y1 = mecaSpec.y + Math.sin(a) * (mecaR * 0.44);
      const x2 = mecaSpec.x + Math.cos(a) * (mecaR * 0.82);
      const y2 = mecaSpec.y + Math.sin(a) * (mecaR * 0.82);
      this.stationGraphics.lineBetween(x1, y1, x2, y2);
      this.stationGraphics.fillStyle(mecaSpec.strokeColor, 0.92);
      this.stationGraphics.fillCircle(x2, y2, 2.8);
    }

    // Núcleo hexagonal holográfico de diseño modular
    const hexCoreR = 12.5 + pulse * 1.6;
    const mecaHexPts: Phaser.Math.Vector2[] = [];
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 - rotSlow * 0.6;
      mecaHexPts.push(
        new Phaser.Math.Vector2(
          mecaSpec.x + Math.cos(a) * hexCoreR,
          mecaSpec.y + Math.sin(a) * hexCoreR
        )
      );
    }
    this.stationGraphics.fillStyle(0x0e7490, 0.65 + pulse * 0.2);
    this.stationGraphics.fillPoints(mecaHexPts, true);
    this.stationGraphics.lineStyle(1.8, mecaSpec.accentColor, 0.95);
    this.stationGraphics.strokePoints(mecaHexPts, true);

    this.stationGraphics.fillStyle(0xffffff, 0.95);
    this.stationGraphics.fillCircle(mecaSpec.x, mecaSpec.y, 3.2);
  }

  private renderStationPulses(currentTimeMs: number): void {
    this.pulseGraphics.clear();
    this.stationPulses = this.stationPulses.filter(
      (p) => currentTimeMs - p.createdAtMs < p.durationMs
    );

    for (const p of this.stationPulses) {
      const progress = Phaser.Math.Clamp(
        (currentTimeMs - p.createdAtMs) / p.durationMs,
        0,
        1
      );
      const radius = 16 + (p.maxRadius - 16) * (1 - Math.pow(1 - progress, 3));
      const alpha = (1 - progress) * 0.9;
      this.pulseGraphics.lineStyle(3.5 * (1 - progress * 0.5), p.color, alpha);
      this.pulseGraphics.strokeCircle(p.x, p.y, radius);
    }
  }

  private updateFloatingTexts(currentTimeMs: number): void {
    const remaining: FloatingWorldResourceText[] = [];
    for (const item of this.floatingTexts) {
      const elapsed = currentTimeMs - item.createdAtMs;
      if (elapsed >= item.durationMs) {
        item.textObj.destroy();
        continue;
      }
      const progress = Phaser.Math.Clamp(elapsed / item.durationMs, 0, 1);
      item.textObj.setY(item.startY - progress * 26);
      item.textObj.setAlpha(1 - Math.pow(progress, 1.7));
      remaining.push(item);
    }
    this.floatingTexts = remaining;
  }

  public destroy(): void {
    this.cleanupActiveSlotEffects('SLOT_1');
    this.cleanupActiveSlotEffects('SLOT_2');
    for (const ft of this.floatingTexts) {
      ft.textObj.destroy();
    }
    this.floatingTexts = [];
    this.stationPulses = [];
    this.empVisualWaves = [];
    this.regenCrossParticles = [];
    this.kineticWakeParticles = [];
    this.activeNotifications = [];
    this.rewardedTargetIds.clear();
    this.purchasedSkillIds.clear();
    this.collectedBossSkillIds.clear();
    this.activeBossDropNotification = null;
    this.stationGraphics?.clear();
    this.stationGraphics?.destroy();
    this.pulseGraphics?.clear();
    this.pulseGraphics?.destroy();
    this.skillUnderGraphics?.clear();
    this.skillUnderGraphics?.destroy();
    this.skillOverGraphics?.clear();
    this.skillOverGraphics?.destroy();
    this.repairLabelText?.destroy();
    this.repairPromptText?.destroy();
    this.skillLabelText?.destroy();
    this.skillPromptText?.destroy();
    this.inventoryLabelText?.destroy();
    this.inventoryPromptText?.destroy();
    this.mecaLabelText?.destroy();
    this.mecaPromptText?.destroy();
  }
}
