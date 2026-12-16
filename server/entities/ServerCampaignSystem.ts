/**
 * SISTEMA AUTORITATIVO DE CAMPAÑA COOPERATIVA ONLINE POR FASES — AEGIS-HEX
 *
 * Autoridad exclusiva en servidor Colyseus para:
 *  - Fase 1: Conseguir la llave del hangar (3 bajas terrestres válidas compartidas, deduplicadas).
 *  - Fase 2: Liberar el hangar (puerta desbloqueada con llave real, fuerza finita de 5 intrusos
 *            en HANGAR_MAIN, verificación estricta de 0 amenazas vivas antes de completar).
 *  - Fase 3: Puntos de acceso e infiltración (Puertas de Seguridad, Brechas del Casco y Conductos
 *            con estados INTACTO / DAÑADO / ROTO / EN REPARACIÓN / MEJORADO, daño por IA,
 *            reparación progresiva, mejoras con recursos y acoplamiento real con colisiones/LOS).
 *
 * Diseñado de forma extensible para añadir futuras fases sin reescribir el motor de campaña.
 */

import {
  STATION_INTERIOR_DOORS,
  STATION_SOUTH_MAGNETIC_SHIELD,
  STATION_TERMINALS,
  type AxisAlignedRect,
  type StationTerminalId,
} from '../../shared/config/SpaceStationConfig';
import {
  CAMPAIGN_ACCESS_MAX_LEVEL,
  CAMPAIGN_ACCESS_MIN_LEVEL,
  CAMPAIGN_ACCESS_POINT_BY_ID,
  CAMPAIGN_ACCESS_POINTS,
  CAMPAIGN_DROPSHIP_CONFIG,
  CAMPAIGN_DROPSHIP_ROUTES,
  CAMPAIGN_HANGAR_DOOR_IDS,
  CAMPAIGN_HANGAR_INTRUDER_SPECS,
  CAMPAIGN_HANGAR_KEY_ID,
  CAMPAIGN_HANGAR_KEY_NAME,
  CAMPAIGN_ID_ACT_1,
  CAMPAIGN_PHASE_1_REQUIRED_KILLS,
  CAMPAIGN_PHASE_1_SPACE_ENEMY_SPECS,
  CAMPAIGN_PHASE_BY_ID,
  CAMPAIGN_PHASE_DEFINITIONS,
  CAMPAIGN_PRIMARY_HANGAR_DOOR_ID,
  computeAccessPointStatsForLevel,
  type CampaignAccessPointSnapshot,
  type CampaignAccessPointSpec,
  type CampaignAccessPointState,
  type CampaignBannerSnapshot,
  type CampaignDropshipRouteSpec,
  type CampaignDropshipSnapshot,
  type CampaignDropshipState,
  type CampaignKeyItemSnapshot,
  type CampaignPhaseId,
  type CampaignPhaseSnapshot,
  type CampaignPhaseStatus,
} from '../../shared/config/StationCampaignConfig';
import { distanceBetween, rotateTo } from '../../shared/math/GeometryMath';
import { normalizeAngleRad } from '../../shared/math/PlayerPhysicsMath';
import { type EnemyArchetypeId } from '../../shared/types/SimulationTypes';
import {
  type CampaignActionPayload,
  type OnlineActionFeedbackPayload,
  type OnlineCombatEventInput,
} from '../../shared/protocol/GameProtocol';
import {
  NOOP_CAMPAIGN_PERSISTENCE_STORE,
  type CampaignPersistenceOptions,
  type ICampaignPersistenceStore,
  type PersistedCampaignStateRecord,
} from '../../shared/types/CampaignPersistenceTypes';

export type { CampaignPersistenceOptions };

type CampaignPersistenceFactory = (options: {
  readonly enabled: boolean;
  readonly filePath?: string;
}) => ICampaignPersistenceStore;

let registeredPersistenceFactory: CampaignPersistenceFactory | null = null;

export function registerCampaignPersistenceFactory(
  factory: CampaignPersistenceFactory
): void {
  registeredPersistenceFactory = factory;
}
import {
  type ArenaRoomState,
  type EnemySchema,
  type GroundEnemySchema,
  type PlayerSchema,
} from '../schema/ArenaRoomState';
import {
  type ActiveOpenBreachAccess,
  type ServerGroundEnemySystem,
} from './ServerGroundEnemySystem';

export interface CampaignWorldSimulationBridge {
  spawnCampaignSpaceEnemy(
    state: ArenaRoomState,
    options: {
      readonly id?: string;
      readonly archetypeId: EnemyArchetypeId;
      readonly x: number;
      readonly y: number;
      readonly initialAngle?: number;
      readonly customMaxHp?: number;
      readonly customRadius?: number;
      readonly disableDefaultAI?: boolean;
      readonly dropshipId?: string;
    }
  ): EnemySchema;
  removeCampaignSpaceEnemy(state: ArenaRoomState, enemyId: string): void;
}

export interface CampaignAccessPointTargetForAI {
  readonly id: string;
  readonly code: string;
  readonly kind: CampaignAccessPointSpec['kind'];
  readonly state: CampaignAccessPointState;
  readonly x: number;
  readonly y: number;
  readonly exteriorApproachX: number;
  readonly exteriorApproachY: number;
  readonly interiorEntryX: number;
  readonly interiorEntryY: number;
  readonly isExteriorHullAccess: boolean;
}

interface PhaseRuntimeRecord {
  readonly id: CampaignPhaseId;
  status: CampaignPhaseStatus;
  progressCurrent: number;
  progressTarget: number;
  completedAtMs: number;
}

interface AccessPointRuntimeRecord {
  readonly spec: CampaignAccessPointSpec;
  state: CampaignAccessPointState;
  level: number;
  integrity: number;
  maxIntegrity: number;
  upgradeLevel: number;
  damageResistancePct: number;
  containmentRating: number;
  repairingRemainingMs: number;
  repairingTotalMs: number;
  repairInitiatorSessionId: string;
  underAttack: boolean;
  lastAttackedAtMs: number;
  attackerIds: Set<string>;
}

export interface ServerCampaignHooks {
  onCombatEvent: (event: OnlineCombatEventInput) => void;
  onActionFeedback: (
    sessionId: string,
    payload: OnlineActionFeedbackPayload
  ) => void;
  isPlayerNearStationTerminal: (
    player: PlayerSchema,
    terminalId: StationTerminalId
  ) => boolean;
  grantCampaignRewardToPlayer: (
    state: ArenaRoomState,
    player: PlayerSchema,
    reward: {
      xp: number;
      parts: number;
      modules: number;
      reputation: number;
      label: string;
    }
  ) => void;
}

interface DropshipRuntimeRecord {
  readonly id: string;
  readonly enemyId: string;
  readonly name: string;
  readonly route: CampaignDropshipRouteSpec;
  readonly targetAccessCode: string;
  state: CampaignDropshipState;
  x: number;
  y: number;
  hullRotation: number;
  hp: number;
  maxHp: number;
  hatchOpenProgress: number;
  stateElapsedMs: number;
  deployAccumulatorMs: number;
  troopsTotal: number;
  troopsDeployed: number;
  linkedEnemyIds: string[];
  destroyedBeforeDisembark: boolean;
}

const UNDER_ATTACK_DECAY_MS = 3500;

export class ServerCampaignSystem {
  private readonly groundEnemySystem: ServerGroundEnemySystem;
  private readonly hooks: ServerCampaignHooks;
  private worldSimulation: CampaignWorldSimulationBridge | null = null;
  private persistenceStore: ICampaignPersistenceStore = NOOP_CAMPAIGN_PERSISTENCE_STORE;
  private persistenceProfileKey: string = 'default';

  private active: boolean = false;
  private currentPhaseId: CampaignPhaseId = 'PHASE_1_HANGAR_KEY';
  private phases = new Map<CampaignPhaseId, PhaseRuntimeRecord>();

  // Estados persistentes independientes de limpieza del hangar (autoridad de servidor)
  private keyMissionCompleted: boolean = false;
  private hangarCleared: boolean = false;
  private hangarRespawnDisabled: boolean = false;

  // Objeto de misión real validado en servidor: Llave de acceso al Hangar
  private hangarKey: CampaignKeyItemSnapshot = {
    id: CAMPAIGN_HANGAR_KEY_ID,
    name: CAMPAIGN_HANGAR_KEY_NAME,
    granted: false,
    grantedAtMs: 0,
    grantedBySessionId: '',
    unlockedDoorIds: [],
  };
  private hangarDoorUnlocked: boolean = false;
  private hangarLiberated: boolean = false;

  // Deduplicación estricta de bajas espaciales de Fase 1 y amenazas asignadas de Fase 2
  private readonly phase1SpaceEnemyIds = new Set<string>();
  private readonly countedPhase1KillTokens = new Set<string>();
  private readonly assignedHangarThreatIds = new Set<string>();
  private readonly defeatedHangarThreatIds = new Set<string>();

  // Fase 3: Puntos de acceso e infiltración + naves enemigas de desembarque desde el espacio exterior
  private readonly accessPoints = new Map<string, AccessPointRuntimeRecord>();
  private readonly dropships = new Map<string, DropshipRuntimeRecord>();
  private readonly dropshipsByEnemyId = new Map<string, DropshipRuntimeRecord>();
  private dropshipSeqCounter: number = 0;
  private dropshipRouteCursor: number = 0;
  private dropshipWaveTimerMs: number = CAMPAIGN_DROPSHIP_CONFIG.firstWaveDelayMs;

  private cachedOpenAccessBreaches: ActiveOpenBreachAccess[] = [];
  private cachedOpenAccessPassages: AxisAlignedRect[] = [];
  private cachedLockedAccessDoorIds: string[] = [];
  private cachedForcedOpenAccessDoorIds: string[] = [];

  private bannerSeq: number = 0;
  private lastBanner: CampaignBannerSnapshot | null = null;
  private dirtySync: boolean = false;
  private syncThrottleAccumulatorMs: number = 0;

  constructor(
    groundEnemySystem: ServerGroundEnemySystem,
    hooks: ServerCampaignHooks
  ) {
    this.groundEnemySystem = groundEnemySystem;
    this.hooks = hooks;
    this.resetInternalState();
  }

  public configurePersistence(options: CampaignPersistenceOptions): void {
    if (options.store) {
      this.persistenceStore = options.store;
    } else if (options.enabled && registeredPersistenceFactory) {
      this.persistenceStore = registeredPersistenceFactory({
        enabled: options.enabled,
        filePath: options.filePath,
      });
    } else {
      this.persistenceStore = NOOP_CAMPAIGN_PERSISTENCE_STORE;
    }
    this.persistenceProfileKey = options.profileKey?.trim() || 'default';
  }

  public attachWorldSimulation(worldSim: CampaignWorldSimulationBridge): void {
    this.worldSimulation = worldSim;
  }

  private resetInternalState(): void {
    this.active = false;
    this.currentPhaseId = 'PHASE_1_HANGAR_KEY';
    this.phases.clear();
    for (const def of CAMPAIGN_PHASE_DEFINITIONS) {
      this.phases.set(def.id, {
        id: def.id,
        status: def.order === 1 ? 'ACTIVE' : 'LOCKED',
        progressCurrent: 0,
        progressTarget: def.requiredObjectives[0]?.targetCount ?? 1,
        completedAtMs: 0,
      });
    }
    this.keyMissionCompleted = false;
    this.hangarCleared = false;
    this.hangarRespawnDisabled = false;
    this.hangarKey = {
      id: CAMPAIGN_HANGAR_KEY_ID,
      name: CAMPAIGN_HANGAR_KEY_NAME,
      granted: false,
      grantedAtMs: 0,
      grantedBySessionId: '',
      unlockedDoorIds: [],
    };
    this.hangarDoorUnlocked = false;
    this.hangarLiberated = false;
    this.phase1SpaceEnemyIds.clear();
    this.countedPhase1KillTokens.clear();
    this.assignedHangarThreatIds.clear();
    this.defeatedHangarThreatIds.clear();
    this.dropships.clear();
    this.dropshipsByEnemyId.clear();
    this.dropshipSeqCounter = 0;
    this.dropshipRouteCursor = 0;
    this.dropshipWaveTimerMs = CAMPAIGN_DROPSHIP_CONFIG.firstWaveDelayMs;
    this.accessPoints.clear();
    for (const spec of CAMPAIGN_ACCESS_POINTS) {
      const stats = computeAccessPointStatsForLevel(spec, CAMPAIGN_ACCESS_MIN_LEVEL);
      this.accessPoints.set(spec.id, {
        spec,
        state: 'INTACT',
        level: stats.level,
        integrity: stats.maxIntegrity,
        maxIntegrity: stats.maxIntegrity,
        upgradeLevel: stats.upgradeLevel,
        damageResistancePct: stats.damageResistancePct,
        containmentRating: stats.containmentRating,
        repairingRemainingMs: 0,
        repairingTotalMs: spec.repairDurationMs,
        repairInitiatorSessionId: '',
        underAttack: false,
        lastAttackedAtMs: 0,
        attackerIds: new Set<string>(),
      });
    }
    this.bannerSeq = 0;
    this.lastBanner = null;
    this.rebuildAccessCaches();
  }

  private exportPersistedRecord(): PersistedCampaignStateRecord {
    const accessPointLevels: Record<string, number> = {};
    const accessPointIntegrity: Record<string, number> = {};
    this.accessPoints.forEach((ap, id) => {
      accessPointLevels[id] = ap.level;
      accessPointIntegrity[id] = Math.round(ap.integrity);
    });
    const phase1 = this.phases.get('PHASE_1_HANGAR_KEY');
    const phase2 = this.phases.get('PHASE_2_LIBERATE_HANGAR');
    return {
      version: 1,
      campaignId: CAMPAIGN_ID_ACT_1,
      keyMissionCompleted: this.keyMissionCompleted,
      hangarCleared: this.hangarCleared,
      hangarRespawnDisabled: this.hangarRespawnDisabled,
      hangarKeyGranted: this.hangarKey.granted,
      hangarDoorUnlocked: this.hangarDoorUnlocked,
      hangarLiberated: this.hangarLiberated,
      currentPhaseId: this.currentPhaseId,
      phase1ValidKills: phase1?.progressCurrent ?? 0,
      phase2HangarKills: phase2?.progressCurrent ?? 0,
      accessPointLevels,
      accessPointIntegrity,
      updatedAtMs: Date.now(),
    };
  }

  private persistCurrentState(): void {
    if (!this.persistenceStore.isEnabled()) return;
    this.persistenceStore.save(this.exportPersistedRecord(), this.persistenceProfileKey);
  }

  private applyPersistedRecordIfPresent(): boolean {
    if (!this.persistenceStore.isEnabled()) return false;
    const loaded = this.persistenceStore.load(this.persistenceProfileKey);
    if (!loaded) return false;

    this.keyMissionCompleted = loaded.keyMissionCompleted;
    this.hangarCleared = loaded.hangarCleared;
    this.hangarRespawnDisabled =
      loaded.hangarRespawnDisabled || (loaded.keyMissionCompleted && loaded.hangarCleared);

    if (this.keyMissionCompleted || loaded.hangarKeyGranted) {
      this.hangarKey = {
        id: CAMPAIGN_HANGAR_KEY_ID,
        name: CAMPAIGN_HANGAR_KEY_NAME,
        granted: true,
        grantedAtMs: loaded.updatedAtMs,
        grantedBySessionId: 'PERSISTED',
        unlockedDoorIds: [...CAMPAIGN_HANGAR_DOOR_IDS],
      };
      this.hangarDoorUnlocked = true;
      const phase1 = this.phases.get('PHASE_1_HANGAR_KEY');
      if (phase1) {
        phase1.status = 'COMPLETED';
        phase1.progressCurrent = CAMPAIGN_PHASE_1_REQUIRED_KILLS;
        phase1.completedAtMs = loaded.updatedAtMs;
      }
    }

    if (this.hangarCleared || loaded.hangarLiberated || this.hangarRespawnDisabled) {
      this.hangarCleared = true;
      this.hangarLiberated = true;
      const phase2 = this.phases.get('PHASE_2_LIBERATE_HANGAR');
      if (phase2) {
        phase2.status = 'COMPLETED';
        phase2.progressCurrent = CAMPAIGN_HANGAR_INTRUDER_SPECS.length;
        phase2.progressTarget = CAMPAIGN_HANGAR_INTRUDER_SPECS.length;
        phase2.completedAtMs = loaded.updatedAtMs;
      }
    }

    // Restaurar niveles 1..50 e integridad de cada acceso registrado
    this.accessPoints.forEach((ap, id) => {
      const savedLevel = loaded.accessPointLevels[id];
      if (typeof savedLevel === 'number') {
        const stats = computeAccessPointStatsForLevel(ap.spec, savedLevel);
        ap.level = stats.level;
        ap.upgradeLevel = stats.upgradeLevel;
        ap.maxIntegrity = stats.maxIntegrity;
        ap.damageResistancePct = stats.damageResistancePct;
        ap.containmentRating = stats.containmentRating;
        const savedIntegrity = loaded.accessPointIntegrity[id];
        ap.integrity =
          typeof savedIntegrity === 'number'
            ? Math.max(0, Math.min(stats.maxIntegrity, savedIntegrity))
            : stats.maxIntegrity;
        if (ap.integrity <= 0) {
          ap.state = 'BROKEN';
        } else if (ap.integrity < ap.maxIntegrity) {
          ap.state = 'DAMAGED';
        } else {
          ap.state = ap.level > CAMPAIGN_ACCESS_MIN_LEVEL ? 'UPGRADED' : 'INTACT';
        }
      }
    });

    if (this.hangarRespawnDisabled) {
      this.currentPhaseId = 'PHASE_3_ACCESS_DEFENSE';
      const phase3 = this.phases.get('PHASE_3_ACCESS_DEFENSE');
      if (phase3) {
        phase3.status = 'ACTIVE';
        phase3.progressTarget = this.accessPoints.size;
        phase3.progressCurrent = this.countSecuredAccessPoints();
      }
      this.groundEnemySystem.setHangarRespawnDisabled(true);
      this.groundEnemySystem.setCampaignHangarCombatActive(false);
    } else if (this.keyMissionCompleted) {
      this.currentPhaseId = 'PHASE_2_LIBERATE_HANGAR';
      const phase2 = this.phases.get('PHASE_2_LIBERATE_HANGAR');
      if (phase2) {
        phase2.status = 'ACTIVE';
      }
    }

    this.rebuildAccessCaches();
    return true;
  }

  /**
   * Inicializa el esquema de campaña para una sala de estación (en fase WAITING).
   * Carga el estado persistente del servidor ANTES de que se activen generadores enemigos.
   */
  public initializeForStation(state: ArenaRoomState): void {
    this.resetInternalState();
    this.applyPersistedRecordIfPresent();
    this.groundEnemySystem.setHangarRespawnDisabled(this.hangarRespawnDisabled);
    this.groundEnemySystem.setCampaignHangarCombatActive(false);
    this.syncSchema(state);
  }

  /**
   * Inicia oficialmente la Campaña Online Cooperativa cuando comienza la partida (START_MATCH).
   * Respeta el estado persistente cargado: si `keyMissionCompleted` y `hangarCleared` ya están
   * completados, activa permanentemente `hangarRespawnDisabled` y NUNCA vuelve a generar
   * enemigos en el Hangar.
   */
  public startCampaignForStation(state: ArenaRoomState): void {
    if (!state.stationLayoutActive) {
      return;
    }
    this.resetInternalState();
    this.applyPersistedRecordIfPresent();
    this.active = true;

    // Caso 1: Ambos hitos ya completados (o hangarRespawnDisabled persistente) -> NUNCA respawnear en Hangar
    if (this.hangarRespawnDisabled || (this.keyMissionCompleted && this.hangarCleared)) {
      this.keyMissionCompleted = true;
      this.hangarCleared = true;
      this.hangarRespawnDisabled = true;
      this.hangarDoorUnlocked = true;
      this.hangarLiberated = true;
      this.currentPhaseId = 'PHASE_3_ACCESS_DEFENSE';
      this.groundEnemySystem.setHangarRespawnDisabled(true);
      this.groundEnemySystem.setCampaignHangarCombatActive(false);
      this.dropshipWaveTimerMs = CAMPAIGN_DROPSHIP_CONFIG.firstWaveDelayMs;
      this.updatePhase3Progress();
      this.rebuildAccessCaches();
      this.syncSchema(state);
      return;
    }

    // Caso 2: Misión de la llave ya completada, pero Hangar aún pendiente de limpiar
    if (this.keyMissionCompleted && !this.hangarCleared) {
      this.currentPhaseId = 'PHASE_2_LIBERATE_HANGAR';
      const phase2 = this.phases.get('PHASE_2_LIBERATE_HANGAR')!;
      phase2.status = 'ACTIVE';
      phase2.progressCurrent = 0;
      this.spawnPhase2HangarIntrudersIfAllowed(state);
      this.rebuildAccessCaches();
      this.syncSchema(state);
      return;
    }

    // Caso 3: Inicio normal en Fase 1 (Llave del Hangar)
    this.currentPhaseId = 'PHASE_1_HANGAR_KEY';
    this.groundEnemySystem.setCampaignHangarCombatActive(false);

    // Desplegar los 3 enemigos espaciales de Fase 1 en el espacio exterior cerca de Aegis-Hex
    if (this.worldSimulation) {
      for (const spec of CAMPAIGN_PHASE_1_SPACE_ENEMY_SPECS) {
        const spawned = this.worldSimulation.spawnCampaignSpaceEnemy(state, {
          id: spec.id,
          archetypeId: spec.archetypeId,
          x: spec.x,
          y: spec.y,
          initialAngle: spec.initialAngle,
        });
        this.phase1SpaceEnemyIds.add(spawned.id);
      }
    }

    this.pushBanner({
      kind: 'PHASE_STARTED',
      kicker: 'FASE 1 · ACTIVA',
      title: 'Consigue la llave del hangar',
      subtitle:
        'Derrota a 3 enemigos en el espacio exterior con tu nave para desbloquear el Hangar Principal.',
    });

    this.rebuildAccessCaches();
    this.syncSchema(state);
  }

  private spawnPhase2HangarIntrudersIfAllowed(state: ArenaRoomState): void {
    if (this.hangarRespawnDisabled || this.hangarCleared) {
      this.groundEnemySystem.setHangarRespawnDisabled(true);
      this.groundEnemySystem.setCampaignHangarCombatActive(false);
      return;
    }
    this.assignedHangarThreatIds.clear();
    this.defeatedHangarThreatIds.clear();
    this.groundEnemySystem.setCampaignHangarCombatActive(true);

    for (const intruderSpec of CAMPAIGN_HANGAR_INTRUDER_SPECS) {
      const spawned = this.groundEnemySystem.spawnCampaignGroundEnemy(state, {
        id: intruderSpec.id,
        classId: intruderSpec.classId,
        name: intruderSpec.name,
        spawnX: intruderSpec.x,
        spawnY: intruderSpec.y,
        facingAngleRad: intruderSpec.facingAngleRad,
        patrolWaypoints: intruderSpec.patrolWaypoints,
        allowInsideHangar: true,
      });
      if (spawned) {
        this.assignedHangarThreatIds.add(spawned.id);
      }
    }
    const phase2 = this.phases.get('PHASE_2_LIBERATE_HANGAR');
    if (phase2) {
      phase2.progressTarget = this.assignedHangarThreatIds.size;
    }
  }

  public isActive(): boolean {
    return this.active;
  }

  public getCurrentPhaseId(): CampaignPhaseId {
    return this.currentPhaseId;
  }

  public isKeyMissionCompleted(): boolean {
    return this.keyMissionCompleted;
  }

  public isHangarCleared(): boolean {
    return this.hangarCleared;
  }

  public isHangarRespawnDisabled(): boolean {
    return this.hangarRespawnDisabled;
  }

  public isHangarKeyGranted(): boolean {
    return this.hangarKey.granted;
  }

  public getHangarKeyItem(): CampaignKeyItemSnapshot {
    return { ...this.hangarKey };
  }

  public isHangarDoorUnlocked(): boolean {
    return !this.active || (this.hangarDoorUnlocked && this.hangarKey.granted);
  }

  /**
   * True cuando la Campaña mantiene el Escudo Magnético Sur (`D-SHIELD-SUR`) bloqueado
   * físicamente frente a naves del jugador (Fase 1 antes de obtener `KEY_HANGAR_MAIN`).
   */
  public isHangarShieldLockedForShips(): boolean {
    return this.active && (!this.hangarDoorUnlocked || !this.hangarKey.granted);
  }

  public isHangarLiberated(): boolean {
    return this.hangarLiberated;
  }

  public getPhase1SpaceEnemyIds(): ReadonlySet<string> {
    return this.phase1SpaceEnemyIds;
  }

  /**
   * True cuando el Hangar está en Fase 1 (bloqueado) o Fase 2 (en liberación),
   * antes de abrir la Fase 3 de invasiones perimetrales y naves de desembarque.
   */
  public shouldPauseAutomaticInvasions(): boolean {
    return this.active && !this.hangarLiberated;
  }

  public getAssignedHangarThreatIds(): ReadonlySet<string> {
    return this.assignedHangarThreatIds;
  }

  /**
   * Puertas bloqueadas autoritativamente por la campaña:
   *  - Fase 1 (sin llave): TODAS las puertas del Hangar (`CAMPAIGN_HANGAR_DOOR_IDS`).
   *  - Fase 3: Puertas de Seguridad (`D-SEG-O`, `D-ENF-E`) mientras NO estén en estado `BROKEN`.
   */
  public getCampaignLockedDoorIds(): readonly string[] {
    return this.cachedLockedAccessDoorIds;
  }

  /**
   * Puertas forzadas abiertas por la campaña:
   *  - Fase 3: Puertas de Seguridad que están en estado `BROKEN` (rotas por enemigos).
   */
  public getCampaignForcedOpenDoorIds(): readonly string[] {
    return this.cachedForcedOpenAccessDoorIds;
  }

  /**
   * Comprueba si una puerta está protegida por bloqueo obligatorio de campaña (p. ej. Hangar sin llave)
   * y por tanto no puede ser manipulada ni desde la consola de Seguridad.
   */
  public isDoorLockedByCampaign(doorId: string): boolean {
    if (!this.active) return false;
    if (!this.hangarDoorUnlocked && CAMPAIGN_HANGAR_DOOR_IDS.includes(doorId)) {
      return true;
    }
    return false;
  }

  /**
   * Pasajes abiertos del casco pertenecientes a puntos de acceso en estado `BROKEN` (Fase 3).
   * Cuando un acceso se repara y sale de `BROKEN`, desaparece inmediatamente de aquí.
   */
  public getBrokenHullAccesses(): readonly ActiveOpenBreachAccess[] {
    return this.cachedOpenAccessBreaches;
  }

  public getBrokenHullPassages(): readonly AxisAlignedRect[] {
    return this.cachedOpenAccessPassages;
  }

  /**
   * Devuelve los puntos de acceso atacables por la IA enemiga durante la Fase 3.
   */
  public getAttackableAccessPointsForAI(): CampaignAccessPointTargetForAI[] {
    if (!this.active || this.currentPhaseId !== 'PHASE_3_ACCESS_DEFENSE') {
      return [];
    }
    const list: CampaignAccessPointTargetForAI[] = [];
    this.accessPoints.forEach((ap) => {
      if (ap.state !== 'BROKEN') {
        list.push({
          id: ap.spec.id,
          code: ap.spec.code,
          kind: ap.spec.kind,
          state: ap.state,
          x: ap.spec.x,
          y: ap.spec.y,
          exteriorApproachX: ap.spec.exteriorApproachX,
          exteriorApproachY: ap.spec.exteriorApproachY,
          interiorEntryX: ap.spec.interiorEntryX,
          interiorEntryY: ap.spec.interiorEntryY,
          isExteriorHullAccess: Boolean(ap.spec.hullOpeningRect),
        });
      }
    });
    return list;
  }

  /**
   * Hook invocado por ServerWorldSimulation cada vez que un enemigo espacial (o nave de
   * desembarque de Fase 3) es derrotado.
   *  - Fase 1: contabiliza 3 bajas espaciales válidas deduplicadas -> concede la llave del Hangar.
   *  - Fase 3: si la entidad es una nave de desembarque enemiga, la marca DESTROYED y cancela
   *            de inmediato cualquier despliegue restante de tropas vinculadas.
   */
  public onSpaceEnemyDefeated(
    state: ArenaRoomState,
    enemy: EnemySchema,
    attacker: PlayerSchema | undefined,
    deathToken: string
  ): void {
    if (!this.active) {
      return;
    }

    // 1. Comprobar si es una nave de desembarque enemiga de Fase 3
    const dropship = this.dropshipsByEnemyId.get(enemy.id);
    if (dropship && dropship.state !== 'DESTROYED') {
      this.handleDropshipDestroyed(state, dropship, attacker);
      return;
    }

    // 2. Fase 1: Conseguir la llave del hangar (3 bajas espaciales válidas deduplicadas con nave)
    if (this.currentPhaseId === 'PHASE_1_HANGAR_KEY' && !this.hangarKey.granted) {
      // Exigir combate espacial válido (no bajas a pie)
      if (attacker && attacker.controlMode !== 'SHIP') {
        return;
      }
      if (this.countedPhase1KillTokens.has(deathToken)) {
        return;
      }
      this.countedPhase1KillTokens.add(deathToken);
      this.phase1SpaceEnemyIds.delete(enemy.id);

      const phase1 = this.phases.get('PHASE_1_HANGAR_KEY')!;
      phase1.progressCurrent = Math.min(
        CAMPAIGN_PHASE_1_REQUIRED_KILLS,
        this.countedPhase1KillTokens.size
      );
      this.dirtySync = true;

      if (phase1.progressCurrent >= CAMPAIGN_PHASE_1_REQUIRED_KILLS) {
        this.completePhase1AndGrantKey(state, attacker?.sessionId ?? '');
      } else {
        this.syncSchema(state);
      }
    }
  }

  /**
   * Hook invocado por ServerGroundEnemySystem cada vez que un enemigo terrestre es derrotado.
   *  - Fase 1: las bajas terrestres NO cuentan para la llave del Hangar (deben ser 3 enemigos espaciales).
   *  - Fase 2: solo cuentan los 5 invasores asignados dentro de HANGAR_MAIN.
   */
  public onGroundEnemyDefeated(
    state: ArenaRoomState,
    enemy: GroundEnemySchema,
    _attacker: PlayerSchema | undefined,
    _deathToken: string
  ): void {
    if (!this.active) {
      return;
    }

    // FASE 2: Liberar el hangar (solo los 5 invasores asignados al hangar cuentan)
    if (this.currentPhaseId === 'PHASE_2_LIBERATE_HANGAR' && !this.hangarLiberated) {
      if (!this.assignedHangarThreatIds.has(enemy.id)) {
        return;
      }
      if (this.defeatedHangarThreatIds.has(enemy.id)) {
        return;
      }
      this.defeatedHangarThreatIds.add(enemy.id);

      const phase2 = this.phases.get('PHASE_2_LIBERATE_HANGAR')!;
      phase2.progressCurrent = Math.min(
        this.assignedHangarThreatIds.size,
        this.defeatedHangarThreatIds.size
      );
      this.dirtySync = true;

      this.verifyAndCompletePhase2IfCleared(state);
      this.syncSchema(state);
    }
  }

  private completePhase1AndGrantKey(
    state: ArenaRoomState,
    finalKillerSessionId: string
  ): void {
    const nowMs = Date.now();
    const phase1 = this.phases.get('PHASE_1_HANGAR_KEY')!;
    phase1.status = 'COMPLETED';
    phase1.progressCurrent = CAMPAIGN_PHASE_1_REQUIRED_KILLS;
    phase1.completedAtMs = nowMs;

    // Conceder el objeto de misión real validado en servidor
    this.hangarKey = {
      id: CAMPAIGN_HANGAR_KEY_ID,
      name: CAMPAIGN_HANGAR_KEY_NAME,
      granted: true,
      grantedAtMs: nowMs,
      grantedBySessionId: finalKillerSessionId,
      unlockedDoorIds: [
        STATION_SOUTH_MAGNETIC_SHIELD.id,
        ...CAMPAIGN_HANGAR_DOOR_IDS,
      ],
    };
    this.hangarDoorUnlocked = true;

    this.keyMissionCompleted = true;

    // Si el Hangar ya fue limpiado anteriormente (persistido), habilitar hangarRespawnDisabled permanentemente
    if (this.hangarCleared || this.hangarRespawnDisabled) {
      this.hangarRespawnDisabled = true;
      this.hangarLiberated = true;
      this.currentPhaseId = 'PHASE_3_ACCESS_DEFENSE';
      this.groundEnemySystem.setHangarRespawnDisabled(true);
      this.groundEnemySystem.setCampaignHangarCombatActive(false);
    } else {
      // Activar Fase 2 y desplegar exactamente 5 invasores dentro del Hangar
      this.currentPhaseId = 'PHASE_2_LIBERATE_HANGAR';
      const phase2 = this.phases.get('PHASE_2_LIBERATE_HANGAR')!;
      phase2.status = 'ACTIVE';
      phase2.progressCurrent = 0;
      this.spawnPhase2HangarIntrudersIfAllowed(state);
    }
    this.persistCurrentState();

    // Otorgar recompensa de Fase 1 a todos los jugadores conectados
    const p1Def = CAMPAIGN_PHASE_BY_ID.PHASE_1_HANGAR_KEY;
    state.players.forEach((p) => {
      if (p.connected) {
        this.hooks.grantCampaignRewardToPlayer(state, p, p1Def.rewards);
        this.hooks.onActionFeedback(p.sessionId, {
          scope: 'STATION',
          accepted: true,
          message:
            'Llave de acceso al hangar obtenida. Escudo Sur desbloqueado: entra al Hangar con tu nave y desembarca.',
          partsAdded: p1Def.rewards.parts,
          modulesAdded: p1Def.rewards.modules,
          sourceLabel: p1Def.name,
        });
      }
    });

    const shieldX = STATION_SOUTH_MAGNETIC_SHIELD.centerX;
    const shieldY = STATION_SOUTH_MAGNETIC_SHIELD.centerY;

    this.hooks.onCombatEvent({
      kind: 'CAMPAIGN_KEY_OBTAINED',
      sessionId: finalKillerSessionId,
      x: shieldX,
      y: shieldY,
      colorHex: '#fbbf24',
      label: 'Llave de acceso al hangar obtenida',
    });
    this.hooks.onCombatEvent({
      kind: 'CAMPAIGN_DOOR_UNLOCKED',
      sessionId: finalKillerSessionId,
      x: shieldX,
      y: shieldY,
      colorHex: '#34d399',
      label: 'Acceso al Hangar desbloqueado',
    });

    this.pushBanner({
      kind: 'KEY_OBTAINED',
      kicker: 'OBJETO DE MISIÓN OBTENIDO',
      title: 'Llave de acceso al hangar obtenida',
      subtitle:
        'Escudo Magnético Sur desbloqueado. Entra al Hangar con tu nave, desembarca en tu bahía [F] y elimina a los 5 invasores.',
      rewardText: p1Def.rewards.label,
    });

    this.rebuildAccessCaches();
    this.syncSchema(state);
  }

  /**
   * Verifica estrictamente en servidor que TODAS las amenazas asignadas al Hangar
   * han sido eliminadas y que no queda ninguna viva en `state.groundEnemies`.
   */
  private verifyAndCompletePhase2IfCleared(state: ArenaRoomState): boolean {
    if (
      this.currentPhaseId !== 'PHASE_2_LIBERATE_HANGAR' ||
      this.hangarLiberated ||
      this.assignedHangarThreatIds.size === 0
    ) {
      return false;
    }

    if (this.defeatedHangarThreatIds.size < this.assignedHangarThreatIds.size) {
      return false;
    }

    // Doble comprobación autoritativa: ninguna entidad asignada puede seguir viva o sincronizada con HP > 0
    for (const threatId of this.assignedHangarThreatIds) {
      const entity = state.groundEnemies.get(threatId);
      if (entity && entity.hp > 0) {
        return false;
      }
    }

    const nowMs = Date.now();
    const phase2 = this.phases.get('PHASE_2_LIBERATE_HANGAR')!;
    phase2.status = 'COMPLETED';
    phase2.progressCurrent = this.assignedHangarThreatIds.size;
    phase2.completedAtMs = nowMs;

    this.hangarCleared = true;
    this.hangarLiberated = true;
    // Regla obligatoria: cuando keyMissionCompleted y hangarCleared son verdaderos -> deshabilitar respawn permanentemente
    if (this.keyMissionCompleted && this.hangarCleared) {
      this.hangarRespawnDisabled = true;
      this.groundEnemySystem.setHangarRespawnDisabled(true);
    }
    // Asegurar permanentemente el Hangar: impide spawns espontáneos y nuevas oleadas dentro
    this.groundEnemySystem.setCampaignHangarCombatActive(false);

    // Activar Fase 3: Naves de desembarque desde el espacio exterior y defensa de accesos
    this.currentPhaseId = 'PHASE_3_ACCESS_DEFENSE';
    const phase3 = this.phases.get('PHASE_3_ACCESS_DEFENSE')!;
    phase3.status = 'ACTIVE';
    phase3.progressTarget = this.accessPoints.size;
    phase3.progressCurrent = this.countSecuredAccessPoints();
    this.dropshipWaveTimerMs = CAMPAIGN_DROPSHIP_CONFIG.firstWaveDelayMs;
    this.persistCurrentState();

    // Recompensar a todos los jugadores conectados por liberar el Hangar
    const p2Def = CAMPAIGN_PHASE_BY_ID.PHASE_2_LIBERATE_HANGAR;
    state.players.forEach((p) => {
      if (p.connected) {
        this.hooks.grantCampaignRewardToPlayer(state, p, p2Def.rewards);
        this.hooks.onActionFeedback(p.sessionId, {
          scope: 'STATION',
          accepted: true,
          message: `COMPLETADO — Liberar el Hangar (${p2Def.rewards.label}).`,
          partsAdded: p2Def.rewards.parts,
          modulesAdded: p2Def.rewards.modules,
          sourceLabel: 'Liberar el Hangar',
        });
      }
    });

    this.hooks.onCombatEvent({
      kind: 'CAMPAIGN_PHASE_COMPLETED',
      sessionId: '',
      x: 3200,
      y: 3940,
      colorHex: '#34d399',
      label: 'Liberar el Hangar',
    });

    this.pushBanner({
      kind: 'PHASE_COMPLETED',
      kicker: 'COMPLETADO',
      title: 'Liberar el Hangar',
      subtitle:
        'Hangar asegurado. ¡Alerta: naves de desembarque enemigas se aproximan desde el espacio exterior hacia las aberturas de Aegis-Hex!',
      rewardText: p2Def.rewards.label,
    });

    this.rebuildAccessCaches();
    this.dirtySync = true;
    return true;
  }

  // ============================================================================
  // FASE 3 — NAVES ENEMIGAS DE TRANSPORTE / DESEMBARQUE DESDE EL ESPACIO EXTERIOR
  // ============================================================================

  /**
   * Genera una nave enemiga de asalto/transporte en el espacio exterior dirigida a una abertura
   * real de Aegis-Hex. Sus tropas quedan vinculadas exclusivamente a esta nave.
   */
  public spawnPhase3Dropship(
    state: ArenaRoomState,
    routeIndex?: number
  ): CampaignDropshipSnapshot | null {
    if (
      !this.active ||
      this.currentPhaseId !== 'PHASE_3_ACCESS_DEFENSE' ||
      !this.worldSimulation
    ) {
      return null;
    }
    if (CAMPAIGN_DROPSHIP_ROUTES.length === 0) {
      return null;
    }

    const idx =
      routeIndex !== undefined
        ? ((Math.floor(routeIndex) % CAMPAIGN_DROPSHIP_ROUTES.length) +
            CAMPAIGN_DROPSHIP_ROUTES.length) %
          CAMPAIGN_DROPSHIP_ROUTES.length
        : this.dropshipRouteCursor % CAMPAIGN_DROPSHIP_ROUTES.length;
    if (routeIndex === undefined) {
      this.dropshipRouteCursor += 1;
    }

    const route = CAMPAIGN_DROPSHIP_ROUTES[idx];
    const apSpec = CAMPAIGN_ACCESS_POINT_BY_ID[route.accessPointId];
    if (!apSpec) {
      return null;
    }

    this.dropshipSeqCounter += 1;
    const dropshipId = `DROPSHIP-${this.dropshipSeqCounter}`;
    const enemyId = `CAMP-DROPSHIP-${this.dropshipSeqCounter}`;
    const approachAngle = normalizeAngleRad(
      Math.atan2(route.dockY - route.spawnY, route.dockX - route.spawnX)
    );
    const maxHp = CAMPAIGN_DROPSHIP_CONFIG.baseHp;

    this.worldSimulation.spawnCampaignSpaceEnemy(state, {
      id: enemyId,
      archetypeId: 'COLOSO_BLINDADO',
      x: route.spawnX,
      y: route.spawnY,
      initialAngle: approachAngle,
      customMaxHp: maxHp,
      customRadius: CAMPAIGN_DROPSHIP_CONFIG.hullRadiusPx,
      disableDefaultAI: true,
      dropshipId,
    });

    const record: DropshipRuntimeRecord = {
      id: dropshipId,
      enemyId,
      name: `Transporte de Asalto ${apSpec.code}`,
      route,
      targetAccessCode: apSpec.code,
      state: 'APPROACHING',
      x: route.spawnX,
      y: route.spawnY,
      hullRotation: approachAngle,
      hp: maxHp,
      maxHp,
      hatchOpenProgress: 0,
      stateElapsedMs: 0,
      deployAccumulatorMs: 0,
      troopsTotal: route.squadClasses.length,
      troopsDeployed: 0,
      linkedEnemyIds: [],
      destroyedBeforeDisembark: false,
    };

    this.dropships.set(dropshipId, record);
    this.dropshipsByEnemyId.set(enemyId, record);

    this.hooks.onCombatEvent({
      kind: 'CAMPAIGN_DROPSHIP_ARRIVING',
      sessionId: '',
      enemyId,
      x: route.spawnX,
      y: route.spawnY,
      colorHex: '#f97316',
      label: `TRANSPORTE HOSTIL → ${apSpec.code}`,
    });

    this.pushBanner({
      kind: 'ACCESS_ALERT',
      kicker: 'NAVE DE ASALTO DETECTADA',
      title: `${record.name} aproximándose`,
      subtitle: `Dirigiéndose a ${apSpec.name}. Destrúyela antes de que abra su compuerta para impedir el desembarque.`,
    });

    this.dirtySync = true;
    this.syncSchema(state);
    return this.buildDropshipSnapshot(record);
  }

  public getDropshipsSnapshots(): CampaignDropshipSnapshot[] {
    const list: CampaignDropshipSnapshot[] = [];
    this.dropships.forEach((d) => {
      list.push(this.buildDropshipSnapshot(d));
    });
    return list;
  }

  public getDropshipById(dropshipId: string): CampaignDropshipSnapshot | null {
    const rec = this.dropships.get(dropshipId);
    return rec ? this.buildDropshipSnapshot(rec) : null;
  }

  private handleDropshipDestroyed(
    state: ArenaRoomState,
    dropship: DropshipRuntimeRecord,
    attacker: PlayerSchema | undefined
  ): void {
    const preventedFullDisembark = dropship.troopsDeployed === 0;
    dropship.state = 'DESTROYED';
    dropship.hp = 0;
    dropship.stateElapsedMs = 0;
    dropship.destroyedBeforeDisembark = preventedFullDisembark;
    this.dropshipsByEnemyId.delete(dropship.enemyId);

    this.hooks.onCombatEvent({
      kind: 'CAMPAIGN_DROPSHIP_DESTROYED',
      sessionId: attacker?.sessionId ?? '',
      enemyId: dropship.enemyId,
      x: dropship.x,
      y: dropship.y,
      radiusPx: CAMPAIGN_DROPSHIP_CONFIG.hullRadiusPx + 18,
      colorHex: '#34d399',
      label: preventedFullDisembark
        ? `DESEMBARQUE INTERCEPTADO (${dropship.targetAccessCode})`
        : `TRANSPORTE DESTRUIDO (${dropship.targetAccessCode})`,
    });

    state.players.forEach((p) => {
      if (p.connected) {
        this.hooks.onActionFeedback(p.sessionId, {
          scope: 'STATION',
          accepted: true,
          message: preventedFullDisembark
            ? `${dropship.name} destruido antes del desembarque: 0 invasores desplegados.`
            : `${dropship.name} destruido: despliegue restante cancelado (${dropship.troopsDeployed}/${dropship.troopsTotal}).`,
        });
      }
    });

    this.dirtySync = true;
    this.syncSchema(state);
  }

  private stepPhase3Dropships(
    state: ArenaRoomState,
    deltaTimeMs: number
  ): void {
    const dtSec = Math.max(0, Math.min(deltaTimeMs, 150)) / 1000;

    // 1. Temporizador de oleadas de naves de desembarque activas
    let activeLiveCount = 0;
    this.dropships.forEach((d) => {
      if (d.state !== 'DESTROYED' && d.state !== 'RETREATING') {
        activeLiveCount += 1;
      }
    });

    if (
      activeLiveCount < CAMPAIGN_DROPSHIP_CONFIG.maxConcurrentDropships &&
      this.worldSimulation
    ) {
      this.dropshipWaveTimerMs -= deltaTimeMs;
      if (this.dropshipWaveTimerMs <= 0) {
        this.spawnPhase3Dropship(state);
        this.dropshipWaveTimerMs = CAMPAIGN_DROPSHIP_CONFIG.waveIntervalMs;
      }
    }

    // 2. Actualizar ciclo autoritativo de cada nave de desembarque
    const toRemoveIds: string[] = [];
    this.dropships.forEach((dropship, dropshipId) => {
      dropship.stateElapsedMs += deltaTimeMs;

      if (dropship.state === 'DESTROYED') {
        if (dropship.stateElapsedMs >= CAMPAIGN_DROPSHIP_CONFIG.destroyedRetentionMs) {
          toRemoveIds.push(dropshipId);
        }
        return;
      }

      const enemyEntity = state.enemies.get(dropship.enemyId);
      if (!enemyEntity || enemyEntity.hp <= 0) {
        this.handleDropshipDestroyed(state, dropship, undefined);
        return;
      }

      // Sincronizar HP real desde la entidad atacable en state.enemies
      if (dropship.hp !== enemyEntity.hp) {
        dropship.hp = enemyEntity.hp;
        this.dirtySync = true;
      }

      const route = dropship.route;

      if (dropship.state === 'APPROACHING') {
        const dx = route.dockX - dropship.x;
        const dy = route.dockY - dropship.y;
        const dist = Math.hypot(dx, dy);
        const stepDist = CAMPAIGN_DROPSHIP_CONFIG.approachSpeedPxPerSec * dtSec;
        const targetAngle = normalizeAngleRad(Math.atan2(dy, dx));
        dropship.hullRotation = normalizeAngleRad(
          rotateTo(dropship.hullRotation, targetAngle, Math.max(0.08, dtSec * 4.5))
        );

        if (dist <= Math.max(10, stepDist)) {
          dropship.x = route.dockX;
          dropship.y = route.dockY;
          dropship.state = 'POSITIONING';
          dropship.stateElapsedMs = 0;
        } else {
          dropship.x += (dx / dist) * stepDist;
          dropship.y += (dy / dist) * stepDist;
        }
        this.dirtySync = true;
      } else if (dropship.state === 'POSITIONING') {
        dropship.x = route.dockX;
        dropship.y = route.dockY;
        dropship.hullRotation = normalizeAngleRad(
          rotateTo(
            dropship.hullRotation,
            route.dockAngleRad,
            Math.max(0.1, dtSec * 5.2)
          )
        );
        if (dropship.stateElapsedMs >= CAMPAIGN_DROPSHIP_CONFIG.positioningDurationMs) {
          dropship.state = 'OPENING_HATCH';
          dropship.stateElapsedMs = 0;
          dropship.hatchOpenProgress = 0;
        }
        this.dirtySync = true;
      } else if (dropship.state === 'OPENING_HATCH') {
        dropship.x = route.dockX;
        dropship.y = route.dockY;
        dropship.hullRotation = route.dockAngleRad;
        dropship.hatchOpenProgress = Math.min(
          1,
          dropship.stateElapsedMs /
            Math.max(1, CAMPAIGN_DROPSHIP_CONFIG.hatchOpenDurationMs)
        );
        if (dropship.stateElapsedMs >= CAMPAIGN_DROPSHIP_CONFIG.hatchOpenDurationMs) {
          dropship.hatchOpenProgress = 1;
          dropship.state = 'DEPLOYING';
          dropship.stateElapsedMs = 0;
          // Desplegar el primer invasor al abrirse por completo la compuerta
          dropship.deployAccumulatorMs = CAMPAIGN_DROPSHIP_CONFIG.deployIntervalMs;
          this.hooks.onCombatEvent({
            kind: 'CAMPAIGN_DROPSHIP_DEPLOYING',
            sessionId: '',
            enemyId: dropship.enemyId,
            x: dropship.x,
            y: dropship.y,
            colorHex: '#f43f5e',
            label: `DESEMBARQUE EN ${dropship.targetAccessCode}`,
          });
        }
        this.dirtySync = true;
      } else if (dropship.state === 'DEPLOYING') {
        dropship.x = route.dockX;
        dropship.y = route.dockY;
        dropship.hullRotation = route.dockAngleRad;
        dropship.hatchOpenProgress = 1;
        dropship.deployAccumulatorMs += deltaTimeMs;

        while (
          dropship.troopsDeployed < dropship.troopsTotal &&
          dropship.deployAccumulatorMs >= CAMPAIGN_DROPSHIP_CONFIG.deployIntervalMs
        ) {
          dropship.deployAccumulatorMs -= CAMPAIGN_DROPSHIP_CONFIG.deployIntervalMs;
          this.deploySingleLinkedTroopFromDropship(state, dropship);
        }

        if (dropship.troopsDeployed >= dropship.troopsTotal) {
          dropship.state = 'RETREATING';
          dropship.stateElapsedMs = 0;
        }
        this.dirtySync = true;
      } else if (dropship.state === 'RETREATING') {
        if (dropship.hatchOpenProgress > 0) {
          dropship.hatchOpenProgress = Math.max(
            0,
            1 -
              dropship.stateElapsedMs /
                Math.max(1, CAMPAIGN_DROPSHIP_CONFIG.hatchCloseDurationMs)
          );
        } else {
          const dx = route.retreatX - dropship.x;
          const dy = route.retreatY - dropship.y;
          const dist = Math.hypot(dx, dy);
          const stepDist = CAMPAIGN_DROPSHIP_CONFIG.retreatSpeedPxPerSec * dtSec;
          const retreatAngle = normalizeAngleRad(Math.atan2(dy, dx));
          dropship.hullRotation = normalizeAngleRad(
            rotateTo(
              dropship.hullRotation,
              retreatAngle,
              Math.max(0.1, dtSec * 4.8)
            )
          );
          if (dist <= Math.max(18, stepDist)) {
            this.worldSimulation?.removeCampaignSpaceEnemy(state, dropship.enemyId);
            this.dropshipsByEnemyId.delete(dropship.enemyId);
            toRemoveIds.push(dropshipId);
            return;
          }
          dropship.x += (dx / dist) * stepDist;
          dropship.y += (dy / dist) * stepDist;
        }
        this.dirtySync = true;
      }

      // Reflejar posición/orientación autoritativa en la entidad de state.enemies
      enemyEntity.x = Math.round(dropship.x * 10) / 10;
      enemyEntity.y = Math.round(dropship.y * 10) / 10;
      enemyEntity.hullRotation = Math.round(dropship.hullRotation * 1000) / 1000;
      enemyEntity.aimAngle = enemyEntity.hullRotation;
    });

    for (const rmId of toRemoveIds) {
      this.dropships.delete(rmId);
      this.dirtySync = true;
    }
  }

  private deploySingleLinkedTroopFromDropship(
    state: ArenaRoomState,
    dropship: DropshipRuntimeRecord
  ): void {
    // Seguridad estricta: jamás desplegar tropas desde una nave destruida
    if (dropship.state !== 'DEPLOYING' || dropship.hp <= 0) {
      return;
    }
    const troopIdx = dropship.troopsDeployed;
    const classId = dropship.route.squadClasses[troopIdx] ?? 'ASSAULTER';
    const apSpec = CAMPAIGN_ACCESS_POINT_BY_ID[dropship.route.accessPointId];
    if (!apSpec) {
      return;
    }

    // Separación lateral ligera en la rampa de salida para evitar apilamiento
    const perpAngle = dropship.route.dockAngleRad + Math.PI / 2;
    const lateralOffset = (troopIdx - (dropship.troopsTotal - 1) * 0.5) * 26;
    const spawnX = Math.round(
      dropship.route.deployX + Math.cos(perpAngle) * lateralOffset
    );
    const spawnY = Math.round(
      dropship.route.deployY + Math.sin(perpAngle) * lateralOffset
    );
    const troopId = `${dropship.id}-TROOP-${troopIdx + 1}`;

    const spawned = this.groundEnemySystem.spawnCampaignGroundEnemy(state, {
      id: troopId,
      classId,
      name: `Invasor de ${dropship.targetAccessCode} #${troopIdx + 1}`,
      spawnX,
      spawnY,
      facingAngleRad: dropship.route.dockAngleRad,
      patrolWaypoints: [
        { x: apSpec.exteriorApproachX, y: apSpec.exteriorApproachY },
        ...apSpec.patrolRoute,
      ],
      allowInsideHangar: false,
      deploymentZone: 'EXTERIOR',
      sourceDropshipId: dropship.id,
      assignedAccessPointId: apSpec.id,
      assignedPointId: apSpec.breachPointId ?? apSpec.id,
    });

    dropship.troopsDeployed += 1;
    if (spawned) {
      dropship.linkedEnemyIds.push(spawned.id);
    }
  }

  private buildDropshipSnapshot(
    d: DropshipRuntimeRecord
  ): CampaignDropshipSnapshot {
    return {
      id: d.id,
      enemyId: d.enemyId,
      name: d.name,
      targetAccessPointId: d.route.accessPointId,
      targetAccessCode: d.targetAccessCode,
      state: d.state,
      x: Math.round(d.x * 10) / 10,
      y: Math.round(d.y * 10) / 10,
      hullRotation: Math.round(d.hullRotation * 1000) / 1000,
      hp: Math.max(0, Math.round(d.hp)),
      maxHp: Math.max(1, Math.round(d.maxHp)),
      hatchOpenProgress: Math.round(d.hatchOpenProgress * 100) / 100,
      troopsTotal: d.troopsTotal,
      troopsDeployed: d.troopsDeployed,
      linkedEnemyIds: [...d.linkedEnemyIds],
      destroyedBeforeDisembark: d.destroyedBeforeDisembark,
      dockX: d.route.dockX,
      dockY: d.route.dockY,
    };
  }

  /**
   * Aplica daño autoritativo de un enemigo terrestre IA sobre un punto de acceso de Fase 3.
   */
  public damageAccessPoint(
    state: ArenaRoomState,
    accessPointId: string,
    rawDamage: number,
    attackerId: string
  ): { applied: boolean; brokenNow: boolean; stateAfter: CampaignAccessPointState } {
    if (!this.active || this.currentPhaseId !== 'PHASE_3_ACCESS_DEFENSE') {
      return { applied: false, brokenNow: false, stateAfter: 'INTACT' };
    }

    const ap = this.accessPoints.get(accessPointId);
    if (!ap || ap.state === 'BROKEN') {
      return {
        applied: false,
        brokenNow: false,
        stateAfter: ap?.state ?? 'INTACT',
      };
    }

    const safeDamage = Math.max(1, Math.round(rawDamage));
    const containmentScale = 1 / Math.max(1, ap.containmentRating * 0.55 + 0.45);
    const mitigated = Math.max(
      1,
      Math.round(safeDamage * (1 - ap.damageResistancePct / 100) * containmentScale)
    );
    const wasUnderAttack = ap.underAttack;

    ap.integrity = Math.max(0, ap.integrity - mitigated);
    ap.underAttack = true;
    ap.lastAttackedAtMs = Date.now();
    if (attackerId) {
      ap.attackerIds.add(attackerId);
    }

    let brokenNow = false;
    if (ap.integrity <= 0) {
      ap.integrity = 0;
      ap.state = 'BROKEN';
      ap.repairingRemainingMs = 0;
      ap.repairInitiatorSessionId = '';
      brokenNow = true;

      this.hooks.onCombatEvent({
        kind: 'CAMPAIGN_ACCESS_BROKEN',
        sessionId: '',
        enemyId: attackerId,
        x: ap.spec.x,
        y: ap.spec.y,
        colorHex: '#f43f5e',
        label: `ACCESO ROTO: ${ap.spec.code}`,
      });

      this.pushBanner({
        kind: 'ACCESS_ALERT',
        kicker: 'BRECHA DE ACCESO',
        title: `${ap.spec.name} comprometido`,
        subtitle: 'Los enemigos pueden infiltrarse por este acceso hasta que sea reparado.',
      });

      this.rebuildAccessCaches();
    } else {
      if (ap.state !== 'REPAIRING') {
        ap.state = 'DAMAGED';
      }
      if (!wasUnderAttack) {
        this.hooks.onCombatEvent({
          kind: 'CAMPAIGN_ACCESS_UNDER_ATTACK',
          sessionId: '',
          enemyId: attackerId,
          x: ap.spec.x,
          y: ap.spec.y,
          colorHex: '#f59e0b',
          label: `BAJO ATAQUE: ${ap.spec.code}`,
        });
      }
    }

    this.updatePhase3Progress();
    this.dirtySync = true;
    this.syncSchema(state);
    return { applied: true, brokenNow, stateAfter: ap.state };
  }

  /**
   * Gestiona acciones autoritativas de campaña enviadas por clientes (`CAMPAIGN_ACTION`).
   */
  public handleCampaignAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: CampaignActionPayload
  ): boolean {
    if (!this.active || state.phase !== 'IN_GAME') {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'La campaña cooperativa solo está activa durante la partida.',
      });
      return false;
    }

    if (player.isDefeated || player.economy.pilotIncapacitated) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'No puedes interactuar con objetivos mientras estás incapacitado.',
      });
      return false;
    }

    if (payload.action === 'OPEN_HANGAR_DOOR') {
      return this.handleOpenHangarDoorAction(state, player);
    }

    if (payload.action === 'REPAIR_ACCESS_POINT') {
      return this.handleRepairAccessPointAction(
        state,
        player,
        payload.accessPointId ?? ''
      );
    }

    if (payload.action === 'UPGRADE_ACCESS_POINT') {
      return this.handleUpgradeAccessPointAction(
        state,
        player,
        payload.accessPointId ?? ''
      );
    }

    return false;
  }

  private handleOpenHangarDoorAction(
    state: ArenaRoomState,
    player: PlayerSchema
  ): boolean {
    if (!this.hangarKey.granted) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Compuerta del Hangar bloqueada: consigue primero la llave del hangar (0/3 a 3/3 bajas).',
      });
      return false;
    }

    const primaryDoor = STATION_INTERIOR_DOORS.find(
      (d) => d.id === CAMPAIGN_PRIMARY_HANGAR_DOOR_ID
    );
    const nearPrimary =
      primaryDoor &&
      distanceBetween(player.x, player.y, primaryDoor.centerX, primaryDoor.centerY) <=
        180;
    const nearOps = this.hooks.isPlayerNearStationTerminal(
      player,
      'OPERATIONS_CONSOLE'
    );
    if (!nearPrimary && !nearOps) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Acércate a la compuerta del Hangar (D-HAN-C) para usar la llave de acceso.',
      });
      return false;
    }

    this.hangarDoorUnlocked = true;
    this.rebuildAccessCaches();
    this.syncSchema(state);
    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: 'Llave verificada: acceso al Hangar Principal autorizado.',
    });
    return true;
  }

  private handleRepairAccessPointAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    accessPointId: string
  ): boolean {
    if (this.currentPhaseId !== 'PHASE_3_ACCESS_DEFENSE') {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Los puntos de acceso se activan tras liberar el Hangar.',
      });
      return false;
    }

    const ap = this.accessPoints.get(accessPointId);
    if (!ap) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Punto de acceso no encontrado.',
      });
      return false;
    }

    if (ap.state === 'REPAIRING') {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `${ap.spec.name} ya se encuentra en reparación.`,
      });
      return false;
    }

    if (ap.integrity >= ap.maxIntegrity && ap.state !== 'BROKEN' && ap.state !== 'DAMAGED') {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `${ap.spec.name} ya tiene integridad completa.`,
      });
      return false;
    }

    if (!this.isPlayerInRangeOfAccessPoint(player, ap.spec)) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `Acércate a ${ap.spec.name} (${ap.spec.code}) o coordina desde Seguridad/Operaciones.`,
      });
      return false;
    }

    const curStats = computeAccessPointStatsForLevel(ap.spec, ap.level);
    if (
      player.economy.parts < curStats.repairPartsCost ||
      player.economy.modules < curStats.repairModulesCost
    ) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `Recursos insuficientes para reparar ${ap.spec.code} (${curStats.repairPartsCost} Pzs. y ${curStats.repairModulesCost} Mód.).`,
      });
      return false;
    }

    player.economy.parts -= curStats.repairPartsCost;
    player.economy.modules -= curStats.repairModulesCost;
    player.economy.totalPartsSpent += curStats.repairPartsCost;
    player.economy.totalModulesSpent += curStats.repairModulesCost;

    ap.state = 'REPAIRING';
    ap.repairingTotalMs = ap.spec.repairDurationMs;
    ap.repairingRemainingMs = ap.spec.repairDurationMs;
    ap.repairInitiatorSessionId = player.sessionId;
    this.dirtySync = true;
    this.syncSchema(state);

    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `Reparando ${ap.spec.name} (${ap.spec.code})... (-${curStats.repairPartsCost} Pzs., -${curStats.repairModulesCost} Mód.).`,
    });
    return true;
  }

  private handleUpgradeAccessPointAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    accessPointId: string
  ): boolean {
    if (this.currentPhaseId !== 'PHASE_3_ACCESS_DEFENSE') {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Las mejoras de accesos se desbloquean al iniciar la Fase 3.',
      });
      return false;
    }

    const ap = this.accessPoints.get(accessPointId);
    if (!ap) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Punto de acceso no encontrado.',
      });
      return false;
    }

    if (ap.state === 'BROKEN' || ap.state === 'REPAIRING') {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `Repara primero ${ap.spec.code} antes de mejorar su blindaje.`,
      });
      return false;
    }

    // Validación estricta en servidor: nivel máximo 50 (rechazar cualquier intento 50 -> 51)
    if (ap.level >= CAMPAIGN_ACCESS_MAX_LEVEL) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `${ap.spec.name} ya alcanzó el nivel máximo permitido (Nv.${CAMPAIGN_ACCESS_MAX_LEVEL}/${CAMPAIGN_ACCESS_MAX_LEVEL}).`,
      });
      return false;
    }

    if (!this.isPlayerInRangeOfAccessPoint(player, ap.spec)) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `Acércate a ${ap.spec.name} (${ap.spec.code}) o coordina desde Seguridad/Operaciones.`,
      });
      return false;
    }

    const currentStats = computeAccessPointStatsForLevel(ap.spec, ap.level);
    const costParts = currentStats.upgradePartsCost;
    const costModules = currentStats.upgradeModulesCost;
    if (
      player.economy.parts < costParts ||
      player.economy.modules < costModules
    ) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `Recursos insuficientes para mejorar ${ap.spec.code} (${costParts} Pzs. y ${costModules} Mód.).`,
      });
      return false;
    }

    player.economy.parts -= costParts;
    player.economy.modules -= costModules;
    player.economy.totalPartsSpent += costParts;
    player.economy.totalModulesSpent += costModules;

    const nextLevel = Math.min(CAMPAIGN_ACCESS_MAX_LEVEL, ap.level + 1);
    const nextStats = computeAccessPointStatsForLevel(ap.spec, nextLevel);
    ap.level = nextStats.level;
    ap.upgradeLevel = nextStats.upgradeLevel;
    ap.maxIntegrity = nextStats.maxIntegrity;
    ap.integrity = nextStats.maxIntegrity;
    ap.damageResistancePct = nextStats.damageResistancePct;
    ap.containmentRating = nextStats.containmentRating;
    ap.state = 'UPGRADED';
    ap.underAttack = false;
    ap.attackerIds.clear();

    this.updatePhase3Progress();
    this.rebuildAccessCaches();
    this.persistCurrentState();
    this.dirtySync = true;
    this.syncSchema(state);

    this.hooks.onCombatEvent({
      kind: 'CAMPAIGN_ACCESS_UPGRADED',
      sessionId: player.sessionId,
      x: ap.spec.x,
      y: ap.spec.y,
      colorHex: '#38bdf8',
      label: `MEJORADO Nv.${ap.level}/${CAMPAIGN_ACCESS_MAX_LEVEL}: ${ap.spec.code}`,
    });
    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `${ap.spec.name} reforzado a Nv.${ap.level}/${CAMPAIGN_ACCESS_MAX_LEVEL} (${ap.maxIntegrity} HP, ${ap.damageResistancePct}% resistencia, contención ${ap.containmentRating}x).`,
    });
    return true;
  }

  private isPlayerInRangeOfAccessPoint(
    player: PlayerSchema,
    spec: CampaignAccessPointSpec
  ): boolean {
    const dist = distanceBetween(player.x, player.y, spec.x, spec.y);
    if (dist <= spec.interactRadiusPx + 35) {
      return true;
    }
    const nearOps = this.hooks.isPlayerNearStationTerminal(
      player,
      'OPERATIONS_CONSOLE'
    );
    const nearSec = this.hooks.isPlayerNearStationTerminal(
      player,
      'SECURITY_CONSOLE'
    );
    const opsTerm = STATION_TERMINALS.OPERATIONS_CONSOLE;
    const secTerm = STATION_TERMINALS.SECURITY_CONSOLE;
    return (
      nearOps ||
      nearSec ||
      distanceBetween(player.x, player.y, opsTerm.x, opsTerm.y) <=
        opsTerm.interactionRadiusPx + 35 ||
      distanceBetween(player.x, player.y, secTerm.x, secTerm.y) <=
        secTerm.interactionRadiusPx + 35
    );
  }

  /**
   * Simulación autoritativa a 20 Hz: reparaciones en progreso, decaimiento de alertas
   * de ataque, verificación de integridad de Fase 2 y sincronización eficiente de esquema.
   */
  public stepCampaign(state: ArenaRoomState, deltaTimeMs: number): void {
    if (!this.active || state.phase !== 'IN_GAME') {
      return;
    }

    const nowMs = Date.now();
    let accessCachesDirty = false;

    if (this.currentPhaseId === 'PHASE_2_LIBERATE_HANGAR' && !this.hangarLiberated) {
      if (this.verifyAndCompletePhase2IfCleared(state)) {
        accessCachesDirty = true;
      }
    }

    if (this.currentPhaseId === 'PHASE_3_ACCESS_DEFENSE') {
      this.accessPoints.forEach((ap) => {
        if (ap.underAttack && nowMs - ap.lastAttackedAtMs >= UNDER_ATTACK_DECAY_MS) {
          ap.underAttack = false;
          ap.attackerIds.clear();
          this.dirtySync = true;
        }

        if (ap.state === 'REPAIRING') {
          ap.repairingRemainingMs = Math.max(0, ap.repairingRemainingMs - deltaTimeMs);
          this.dirtySync = true;
          if (ap.repairingRemainingMs <= 0) {
            ap.integrity = ap.maxIntegrity;
            ap.state = ap.level > CAMPAIGN_ACCESS_MIN_LEVEL ? 'UPGRADED' : 'INTACT';
            ap.underAttack = false;
            ap.attackerIds.clear();
            accessCachesDirty = true;
            this.persistCurrentState();

            this.hooks.onCombatEvent({
              kind: 'CAMPAIGN_ACCESS_REPAIRED',
              sessionId: ap.repairInitiatorSessionId,
              x: ap.spec.x,
              y: ap.spec.y,
              colorHex: '#34d399',
              label: `SELLADO: ${ap.spec.code}`,
            });
            if (ap.repairInitiatorSessionId) {
              this.hooks.onActionFeedback(ap.repairInitiatorSessionId, {
                scope: 'STATION',
                accepted: true,
                message: `${ap.spec.name} (${ap.spec.code}) reparado y sellado.`,
              });
            }
            ap.repairInitiatorSessionId = '';
          }
        }
      });

      this.stepPhase3Dropships(state, deltaTimeMs);
      this.updatePhase3Progress();
    }

    if (accessCachesDirty) {
      this.rebuildAccessCaches();
    }

    this.syncThrottleAccumulatorMs += deltaTimeMs;
    if (this.dirtySync && this.syncThrottleAccumulatorMs >= 150) {
      this.syncThrottleAccumulatorMs = 0;
      this.dirtySync = false;
      this.syncSchema(state);
    }
  }

  private countSecuredAccessPoints(): number {
    let secured = 0;
    this.accessPoints.forEach((ap) => {
      if (ap.state === 'INTACT' || ap.state === 'UPGRADED') {
        secured += 1;
      }
    });
    return secured;
  }

  private updatePhase3Progress(): void {
    const phase3 = this.phases.get('PHASE_3_ACCESS_DEFENSE');
    if (phase3) {
      phase3.progressTarget = this.accessPoints.size;
      phase3.progressCurrent = this.countSecuredAccessPoints();
    }
  }

  private rebuildAccessCaches(): void {
    const lockedDoors: string[] = [];
    const forcedOpenDoors: string[] = [];
    const openBreaches: ActiveOpenBreachAccess[] = [];
    const openPassages: AxisAlignedRect[] = [];

    if (this.active && !this.hangarDoorUnlocked) {
      for (const doorId of CAMPAIGN_HANGAR_DOOR_IDS) {
        lockedDoors.push(doorId);
      }
    }

    if (this.active && this.currentPhaseId === 'PHASE_3_ACCESS_DEFENSE') {
      this.accessPoints.forEach((ap) => {
        if (ap.spec.kind === 'SECURITY_DOOR' && ap.spec.doorId) {
          if (ap.state === 'BROKEN') {
            forcedOpenDoors.push(ap.spec.doorId);
          } else {
            lockedDoors.push(ap.spec.doorId);
          }
        } else if (ap.spec.hullOpeningRect && ap.state === 'BROKEN') {
          openPassages.push(ap.spec.hullOpeningRect);
          const entryAngleRad = Math.atan2(
            ap.spec.interiorEntryY - ap.spec.exteriorApproachY,
            ap.spec.interiorEntryX - ap.spec.exteriorApproachX
          );
          openBreaches.push({
            breachId: ap.spec.id,
            pointId: ap.spec.breachPointId ?? ap.spec.id,
            hullOpeningRect: ap.spec.hullOpeningRect,
            exteriorEntryX: ap.spec.exteriorApproachX,
            exteriorEntryY: ap.spec.exteriorApproachY,
            interiorEntryX: ap.spec.interiorEntryX,
            interiorEntryY: ap.spec.interiorEntryY,
            exteriorStagingX: ap.spec.exteriorApproachX,
            exteriorStagingY: ap.spec.exteriorApproachY,
            entryAngleRad,
            patrolRoute: ap.spec.patrolRoute,
          });
        }
      });
    }

    this.cachedLockedAccessDoorIds = lockedDoors;
    this.cachedForcedOpenAccessDoorIds = forcedOpenDoors;
    this.cachedOpenAccessBreaches = openBreaches;
    this.cachedOpenAccessPassages = openPassages;
  }

  private pushBanner(
    input: Omit<CampaignBannerSnapshot, 'seq' | 'createdAtMs'>
  ): void {
    this.bannerSeq += 1;
    this.lastBanner = {
      ...input,
      seq: this.bannerSeq,
      createdAtMs: Date.now(),
    };
  }

  public getAccessPointSnapshot(accessPointId: string): CampaignAccessPointSnapshot | null {
    const ap = this.accessPoints.get(accessPointId);
    if (!ap) return null;
    return this.buildAccessPointSnapshot(ap);
  }

  private resolveEntryGeometry(spec: CampaignAccessPointSpec): AxisAlignedRect {
    if (spec.hullOpeningRect) {
      return spec.hullOpeningRect;
    }
    if (spec.doorId) {
      const door = STATION_INTERIOR_DOORS.find((d) => d.id === spec.doorId);
      if (door) {
        return door.leafRect;
      }
    }
    return {
      minX: spec.x - 24,
      maxX: spec.x + 24,
      minY: spec.y - 24,
      maxY: spec.y + 24,
    };
  }

  private buildAccessPointSnapshot(
    ap: AccessPointRuntimeRecord
  ): CampaignAccessPointSnapshot {
    const stats = computeAccessPointStatsForLevel(ap.spec, ap.level);
    const repairProgressPct =
      ap.state === 'REPAIRING' && ap.repairingTotalMs > 0
        ? Math.min(
            100,
            Math.max(
              0,
              Math.round(
                ((ap.repairingTotalMs - ap.repairingRemainingMs) /
                  ap.repairingTotalMs) *
                  100
              )
            )
          )
        : 0;
    const roundedHp = Math.round(ap.integrity);
    const roundedMaxHp = Math.round(ap.maxIntegrity);
    const allowsEnemyEntry = ap.state === 'BROKEN';

    return {
      id: ap.spec.id,
      code: ap.spec.code,
      name: ap.spec.name,
      kind: ap.spec.kind,
      sectorLabel: ap.spec.sectorLabel,
      state: ap.state,
      level: ap.level,
      maxLevel: CAMPAIGN_ACCESS_MAX_LEVEL,
      hp: roundedHp,
      maxHp: roundedMaxHp,
      integrity: roundedHp,
      maxIntegrity: roundedMaxHp,
      integrityPct: Math.round((ap.integrity / Math.max(1, ap.maxIntegrity)) * 100),
      upgradeLevel: ap.upgradeLevel,
      maxUpgradeLevel: stats.maxUpgradeLevel,
      damageResistancePct: ap.damageResistancePct,
      containmentRating: ap.containmentRating,
      isLocked: !allowsEnemyEntry,
      allowsEnemyEntry,
      entryGeometry: this.resolveEntryGeometry(ap.spec),
      repairProgressPct,
      underAttack: ap.underAttack,
      lastAttackedAtMs: ap.lastAttackedAtMs,
      attackerCount: ap.attackerIds.size,
      x: ap.spec.x,
      y: ap.spec.y,
      repairPartsCost: stats.repairPartsCost,
      repairModulesCost: stats.repairModulesCost,
      upgradePartsCost: stats.upgradePartsCost,
      upgradeModulesCost: stats.upgradeModulesCost,
    };
  }

  public syncSchema(state: ArenaRoomState): void {
    if (!state.campaign) return;
    const currentRec = this.phases.get(this.currentPhaseId);
    const currentDef = CAMPAIGN_PHASE_BY_ID[this.currentPhaseId];

    state.campaign.active = this.active;
    state.campaign.campaignId = CAMPAIGN_ID_ACT_1;
    state.campaign.currentPhaseId = this.currentPhaseId;
    state.campaign.currentPhaseOrder = currentDef?.order ?? 1;
    state.campaign.keyMissionCompleted = this.keyMissionCompleted;
    state.campaign.hangarCleared = this.hangarCleared;
    state.campaign.hangarRespawnDisabled = this.hangarRespawnDisabled;
    state.campaign.hangarKeyGranted = this.hangarKey.granted;
    state.campaign.hangarDoorUnlocked = this.hangarDoorUnlocked;
    state.campaign.hangarLiberated = this.hangarLiberated;
    state.campaign.phaseProgressCurrent = currentRec?.progressCurrent ?? 0;
    state.campaign.phaseProgressTarget = currentRec?.progressTarget ?? 3;

    const phaseSnapshots: CampaignPhaseSnapshot[] = CAMPAIGN_PHASE_DEFINITIONS.map(
      (def) => {
        const rec = this.phases.get(def.id);
        return {
          id: def.id,
          order: def.order,
          name: def.name,
          shortTitle: def.shortTitle,
          description: def.description,
          status: rec?.status ?? 'LOCKED',
          objectiveTitle: def.requiredObjectives[0]?.title ?? def.name,
          progressCurrent: rec?.progressCurrent ?? 0,
          progressTarget:
            rec?.progressTarget ?? def.requiredObjectives[0]?.targetCount ?? 1,
          completedAtMs: rec?.completedAtMs ?? 0,
          rewardLabel: def.rewards.label,
        };
      }
    );
    state.campaign.phasesJson = JSON.stringify(phaseSnapshots);

    const apSnapshots: CampaignAccessPointSnapshot[] = [];
    this.accessPoints.forEach((ap) => {
      apSnapshots.push(this.buildAccessPointSnapshot(ap));
    });
    const dropshipSnapshots: CampaignDropshipSnapshot[] = [];
    if (this.currentPhaseId === 'PHASE_3_ACCESS_DEFENSE') {
      this.dropships.forEach((d) => {
        dropshipSnapshots.push(this.buildDropshipSnapshot(d));
      });
    }
    state.campaign.accessPointsJson = JSON.stringify(apSnapshots);
    state.campaign.dropshipsJson = JSON.stringify(dropshipSnapshots);
    state.campaign.lastEventBannerJson = this.lastBanner
      ? JSON.stringify(this.lastBanner)
      : '';
  }

  /**
   * Permite restaurar un acceso roto desde pruebas o inspeccionar si un acceso dado es válido.
   */
  public static isValidAccessPointId(id: string): boolean {
    return Object.prototype.hasOwnProperty.call(CAMPAIGN_ACCESS_POINT_BY_ID, id);
  }
}
