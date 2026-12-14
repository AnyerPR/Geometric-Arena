/**
 * ETAPA 5.3 — SISTEMA AUTORITATIVO DE INVASIONES, EMERGENCIAS Y DEFENSA DE AEGIS-HEX
 *
 * Controlado exclusivamente en el servidor Colyseus:
 *  - Ciclo completo de 7 fases: ALERTA -> PREPARACIÓN -> BRECHA -> INVASIÓN -> CONTENCIÓN -> RECUPERACIÓN -> COMPLETADA -> STANDBY
 *  - Advertencias previas a cada brecha antes de abrir accesos e infiltrar escuadras
 *  - 8 tipos de sabotajes/emergencias temporales con integración real con Reactor, Seguridad, Comunicaciones y Enfermería
 *  - Daño temporal recuperable a puertas, terminales, cámaras, torretas, comunicaciones y reactor
 *  - Reparaciones atómicas con Piezas y Módulos (sin doble cobro) + recuperación automática garantizada
 *  - Objetivos cooperativos sincronizados con contribución en tiempo real de múltiples jugadores
 *  - Reglas de seguridad inviolables:
 *      * Nunca Game Over instantáneo
 *      * Nunca destrucción permanente de instalaciones
 *      * Siempre al menos 2 salidas transitables del Hangar Principal
 *      * Nunca bloqueos permanentes ni recompensas duplicadas (incluyendo reconexiones)
 */

import {
  BREACH_SEAL_REPAIR_COST,
  computeInvasionDifficultyScaling,
  INFRASTRUCTURE_REPAIR_COSTS,
  INVASION_INTENSITY_CONFIG,
  INVASION_OBJECTIVE_TEMPLATES,
  INVASION_PHASE_LABELS,
  INVASION_SAFETY_RULES,
  isValidInvasionIntensity,
  SABOTAGE_EMERGENCY_CATALOG,
  SABOTAGE_EMERGENCY_TYPES,
  STATION_INFILTRATION_POINT_BY_ID,
  STATION_INFILTRATION_POINTS,
  type AnyGroundEnemyClassId,
  type DamagedSystemKind,
  type InvasionBreachSnapshot,
  type InvasionDamagedSystemSnapshot,
  type InvasionDeploymentRole,
  type InvasionHistoryEntry,
  type InvasionIntensity,
  type InvasionObjectiveSnapshot,
  type InvasionObjectiveType,
  type InvasionPhase,
  type InvasionPlayerParticipationSnapshot,
  type InvasionSabotageDeviceSnapshot,
  type InvasionSabotageSnapshot,
  type SabotageEmergencyType,
  type StationInfiltrationPointSpec,
} from '../../shared/config/StationInvasionConfig';
import {
  type AxisAlignedRect,
  STATION_INTERIOR_DOORS,
  STATION_INTERIOR_TURRETS,
  STATION_MEDICAL_PODS,
  STATION_REACTOR_CONFIG,
  STATION_ROOM_BY_ID,
  STATION_SECURITY_CAMERAS,
  STATION_TERMINALS,
  type MedicalPodId,
  type SecurityCameraId,
  type SecurityTurretId,
  type StationRoomId,
  type StationTerminalId,
} from '../../shared/config/SpaceStationConfig';
import { distanceBetween } from '../../shared/math/GeometryMath';
import {
  canLockDoorWhilePreservingEvacuation,
  isPointInsideGroundCombatBounds,
  isPointInsideStationHull,
  verifyStationEvacuationConnectivity,
} from '../../shared/math/StationCollisionMath';
import {
  type InvasionActionPayload,
  type OnlineActionFeedbackPayload,
  type OnlineCombatEventInput,
} from '../../shared/protocol/GameProtocol';
import {
  type ArenaRoomState,
  type GroundEnemySchema,
  type PlayerSchema,
} from '../schema/ArenaRoomState';
import {
  isPilotInGroundProtectedZone,
  type ActiveOpenBreachAccess,
  type ServerGroundEnemySystem,
} from './ServerGroundEnemySystem';

export interface ServerInvasionHooks {
  readonly isPlayerNearStationTerminal: (
    player: PlayerSchema,
    terminalId: StationTerminalId
  ) => boolean;
  readonly grantXp: (player: PlayerSchema, xpAmount: number) => void;
  readonly grantResources: (
    player: PlayerSchema,
    modules: number,
    parts: number,
    sourceLabel?: string
  ) => void;
  readonly onActionFeedback: (
    sessionId: string,
    payload: OnlineActionFeedbackPayload
  ) => void;
  readonly onCombatEvent: (payload: OnlineCombatEventInput) => void;
  readonly onSabotageDeviceDisarmed?: (
    state: ArenaRoomState,
    player: PlayerSchema
  ) => void;
  readonly onSabotageResolvedByPlayer?: (
    state: ArenaRoomState,
    player: PlayerSchema,
    affectedRoomId: StationRoomId
  ) => void;
  readonly onDamagedSystemOrBreachRepaired?: (
    state: ArenaRoomState,
    player: PlayerSchema,
    targetKind: string
  ) => void;
  readonly onInvasionWaveCleared?: (
    state: ArenaRoomState,
    participantPlayerIds: ReadonlySet<string>
  ) => void;
  readonly onInvasionCompleted?: (
    state: ArenaRoomState,
    intensity: InvasionIntensity,
    facilitiesIntact: boolean,
    participantPlayerIds: ReadonlySet<string>
  ) => void;
  readonly shouldPauseAutomaticInvasions?: () => boolean;
}

interface MutableBreach {
  id: string;
  pointId: string;
  code: string;
  label: string;
  sectorId: StationInfiltrationPointSpec['sectorId'];
  x: number;
  y: number;
  status: 'WARNING' | 'OPEN' | 'SEALED';
  warningRemainingMs: number;
  integrityPct: number;
  spawnedCount: number;
}

interface MutableSabotage {
  id: string;
  type: SabotageEmergencyType;
  name: string;
  severity: 'WARNING' | 'CRITICAL';
  affectedRoomId: StationRoomId;
  terminalId: StationTerminalId;
  remainingMs: number;
  maxDurationMs: number;
  repairParts: number;
  repairModules: number;
  affectedTargetIds: string[];
  previousTurretStates?: Record<string, string>;
}

interface MutableDamagedSystem {
  id: string;
  kind: DamagedSystemKind;
  targetId: string;
  label: string;
  roomId: string;
  x: number;
  y: number;
  integrityPct: number;
  remainingAutoRecoverMs: number;
  repairParts: number;
  repairModules: number;
}

interface MutableObjective {
  id: string;
  type: InvasionObjectiveType;
  title: string;
  description: string;
  progress: number;
  target: number;
  completed: boolean;
  targetRoomId?: StationRoomId;
  contributors: Set<string>;
  presenceAccumulatorMs: number;
  rewardGranted: boolean;
}

interface MutableSabotageDevice {
  id: string;
  sabotageId: string;
  sabotageType: SabotageEmergencyType;
  label: string;
  roomId: string;
  x: number;
  y: number;
  disarmProgressPct: number;
  remainingMs: number;
  active: boolean;
}

interface MutableParticipation {
  sessionId: string;
  playerId: string;
  name: string;
  invadersDefeated: number;
  repairsCompleted: number;
  sabotagesResolved: number;
  objectivePoints: number;
  rewardClaimed: boolean;
}

const HANGAR_EXIT_DOOR_IDS = new Set<string>(
  STATION_INTERIOR_DOORS.filter((d) => d.connects.includes('HANGAR_MAIN')).map(
    (d) => d.id
  )
);

function splitCsv(csv: string): string[] {
  if (!csv) return [];
  return csv
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function joinCsv(values: Iterable<string>): string {
  return Array.from(new Set(values)).join(',');
}

function isPointInsideRoom(x: number, y: number, roomId: StationRoomId): boolean {
  const room = STATION_ROOM_BY_ID[roomId];
  if (!room) return false;
  return (
    x >= room.bounds.minX &&
    x <= room.bounds.maxX &&
    y >= room.bounds.minY &&
    y <= room.bounds.maxY
  );
}

export class ServerInvasionSystem {
  private readonly hooks: ServerInvasionHooks;
  private groundEnemySystem: ServerGroundEnemySystem | null = null;

  private invasionCounter = 0;
  private entitySeq = 1;
  private sabotageCursor = 0;

  private phase: InvasionPhase = 'STANDBY';
  private intensity: InvasionIntensity = 'NORMAL';
  private invasionId = '';
  private phaseRemainingMs = 0;
  private nextInvasionCooldownMs = 65000;
  private invasionElapsedMs = 0;
  private wavesSpawned = 0;
  private totalWavesPlanned = 2;
  private nextWaveTimerMs = 0;
  private nextSabotageTimerMs = 0;
  private stagedVanguardCount = 0;
  private dirtySync = true;

  private readonly breaches = new Map<string, MutableBreach>();
  private readonly cachedOpenBreachAccesses: ActiveOpenBreachAccess[] = [];
  private readonly cachedOpenBreachPassages: AxisAlignedRect[] = [];
  private readonly sabotages = new Map<string, MutableSabotage>();
  private readonly damagedSystems = new Map<string, MutableDamagedSystem>();
  private readonly objectives = new Map<string, MutableObjective>();
  private readonly sabotageDevices = new Map<string, MutableSabotageDevice>();
  private readonly participationByPlayerKey = new Map<string, MutableParticipation>();
  private readonly rewardedKeysByInvasion = new Map<string, Set<string>>();
  private readonly history: InvasionHistoryEntry[] = [];

  constructor(hooks: ServerInvasionHooks) {
    this.hooks = hooks;
  }

  public attachGroundEnemySystem(system: ServerGroundEnemySystem): void {
    this.groundEnemySystem = system;
    system.setOpenBreachAccessProvider(() => this.getOpenBreachAccesses());
  }

  public getOpenBreachAccesses(): readonly ActiveOpenBreachAccess[] {
    return this.cachedOpenBreachAccesses;
  }

  public getOpenBreachPassages(): readonly AxisAlignedRect[] {
    return this.cachedOpenBreachPassages;
  }

  private rebuildOpenBreachCaches(): void {
    this.cachedOpenBreachAccesses.length = 0;
    this.cachedOpenBreachPassages.length = 0;
    this.breaches.forEach((b) => {
      if (b.status !== 'OPEN') return;
      const pt = STATION_INFILTRATION_POINT_BY_ID[b.pointId];
      if (!pt) return;
      this.cachedOpenBreachAccesses.push({
        breachId: b.id,
        pointId: b.pointId,
        hullOpeningRect: pt.hullOpeningRect,
        exteriorEntryX: pt.exteriorEntryX,
        exteriorEntryY: pt.exteriorEntryY,
        interiorEntryX: pt.spawnX,
        interiorEntryY: pt.spawnY,
        exteriorStagingX: pt.exteriorStagingX,
        exteriorStagingY: pt.exteriorStagingY,
        entryAngleRad: pt.entryAngleRad,
        patrolRoute: pt.patrolRoute,
      });
      this.cachedOpenBreachPassages.push(pt.hullOpeningRect);
    });
  }

  public getPhase(): InvasionPhase {
    return this.phase;
  }

  public getIntensity(): InvasionIntensity {
    return this.intensity;
  }

  public getInvasionId(): string {
    return this.invasionId;
  }

  public isTerminalTemporarilyDisabled(terminalId: StationTerminalId): boolean {
    // Centro de Operaciones siempre mantiene capacidad de mando/reparación de emergencia
    if (terminalId === 'OPERATIONS_CONSOLE') {
      return false;
    }
    for (const dmg of this.damagedSystems.values()) {
      if (dmg.kind === 'TERMINAL' && dmg.targetId === terminalId) {
        return true;
      }
    }
    return false;
  }

  public isCommsBlackoutActive(): boolean {
    for (const sab of this.sabotages.values()) {
      if (sab.type === 'COMMS_BLACKOUT') return true;
    }
    return false;
  }

  public isMedicalPodSabotaged(podId: string): boolean {
    for (const sab of this.sabotages.values()) {
      if (
        sab.type === 'MEDICAL_SUPPORT_FAILURE' &&
        sab.affectedTargetIds.includes(podId)
      ) {
        return true;
      }
    }
    return false;
  }

  public getDamagedDoorIds(): ReadonlySet<string> {
    const out = new Set<string>();
    this.damagedSystems.forEach((d) => {
      if (d.kind === 'DOOR') out.add(d.targetId);
    });
    return out;
  }

  public clear(state?: ArenaRoomState): void {
    this.phase = 'STANDBY';
    this.invasionId = '';
    this.phaseRemainingMs = 0;
    this.invasionElapsedMs = 0;
    this.wavesSpawned = 0;
    this.nextWaveTimerMs = 0;
    this.nextSabotageTimerMs = 0;
    this.stagedVanguardCount = 0;
    this.breaches.clear();
    this.rebuildOpenBreachCaches();
    this.sabotages.clear();
    this.damagedSystems.clear();
    this.objectives.clear();
    this.sabotageDevices.clear();
    this.participationByPlayerKey.clear();
    this.dirtySync = true;
    if (state) {
      this.groundEnemySystem?.removeAllInvasionEnemies(state);
      this.syncSchema(state);
    }
  }

  public initializeForStation(state: ArenaRoomState): void {
    const cfg = INVASION_INTENSITY_CONFIG[this.intensity];
    this.nextInvasionCooldownMs = Math.round(
      (cfg.cooldownMinMs + cfg.cooldownMaxMs) / 2
    );
    this.dirtySync = true;
    this.syncSchema(state);
  }

  /**
   * Inicia una invasión autoritativa (ya sea automática por temporizador o manual por el anfitrión).
   */
  public startInvasion(
    state: ArenaRoomState,
    overrideIntensity?: InvasionIntensity
  ): boolean {
    if (!state.stationLayoutActive || state.phase !== 'IN_GAME') {
      return false;
    }
    if (this.phase !== 'STANDBY' && this.phase !== 'COMPLETED') {
      return false;
    }

    if (overrideIntensity && isValidInvasionIntensity(overrideIntensity)) {
      this.intensity = overrideIntensity;
    }

    this.invasionCounter += 1;
    this.invasionId = `INV-${this.invasionCounter}`;
    this.invasionElapsedMs = 0;
    this.wavesSpawned = 0;
    this.stagedVanguardCount = 0;
    this.breaches.clear();
    this.rebuildOpenBreachCaches();
    this.sabotages.clear();
    this.damagedSystems.clear();
    this.objectives.clear();
    this.sabotageDevices.clear();
    this.participationByPlayerKey.clear();
    this.rewardedKeysByInvasion.set(this.invasionId, new Set<string>());

    const cfg = INVASION_INTENSITY_CONFIG[this.intensity];
    const diff = this.computeCurrentDifficulty(state);
    this.totalWavesPlanned = diff.waveCount;
    this.nextWaveTimerMs = 0;
    this.nextSabotageTimerMs = Math.min(10000, diff.sabotageIntervalMs);

    // Preseleccionar puntos de brecha válidos lejos de jugadores
    const selectedPoints = this.selectSafeInfiltrationPoints(
      state,
      diff.breachCount
    );
    selectedPoints.forEach((pt, idx) => {
      const breachId = `BR-${this.invasionCounter}-${idx + 1}`;
      this.breaches.set(breachId, {
        id: breachId,
        pointId: pt.id,
        code: pt.code,
        label: pt.label,
        sectorId: pt.sectorId,
        x: pt.breachX,
        y: pt.breachY,
        status: 'WARNING',
        warningRemainingMs:
          cfg.alertDurationMs +
          cfg.preparationDurationMs +
          cfg.breachWarningDurationMs,
        integrityPct: 100,
        spawnedCount: 0,
      });
    });

    // Crear objetivos cooperativos sincronizados
    this.createInvasionObjectives(diff, selectedPoints);

    // Registrar participación inicial de jugadores conectados
    state.players.forEach((p) => {
      if (p.connected) {
        this.ensureParticipation(p);
      }
    });

    // Fase 1: ALERTA
    this.transitionPhase(state, 'ALERT', cfg.alertDurationMs);
    state.stationSystems.securityAlarmLevel = 'ADVISORY';
    this.appendStationAlert(
      state,
      'WARNING',
      'ALERTA DE INVASIÓN',
      `Actividad hostil detectada cerca de ${selectedPoints.map((p) => p.code).join(', ')}. Preparen defensas.`
    );
    this.syncSchema(state);
    return true;
  }

  /**
   * Simulación autoritativa a 20 Hz del ciclo completo de invasiones, brechas,
   * oleadas, sabotajes temporales, daños recuperables, objetivos cooperativos y failsafes.
   */
  public stepInvasion(state: ArenaRoomState, deltaTimeMs: number): void {
    if (!state.stationLayoutActive || state.phase !== 'IN_GAME') {
      return;
    }

    const connectedPlayers = this.countConnectedPlayers(state);
    if (connectedPlayers <= 0 && this.phase === 'STANDBY') {
      return;
    }

    const cfg = INVASION_INTENSITY_CONFIG[this.intensity];

    // 1. Estado STANDBY: cuenta atrás variable para siguiente invasión automática
    if (this.phase === 'STANDBY') {
      if (this.hooks.shouldPauseAutomaticInvasions?.()) {
        state.invasion.nextInvasionCooldownMs = Math.max(
          0,
          Math.round(this.nextInvasionCooldownMs)
        );
        return;
      }
      if (this.nextInvasionCooldownMs > deltaTimeMs) {
        this.nextInvasionCooldownMs -= deltaTimeMs;
      } else {
        this.startInvasion(state);
      }
      state.invasion.nextInvasionCooldownMs = Math.max(
        0,
        Math.round(this.nextInvasionCooldownMs)
      );
      return;
    }

    this.invasionElapsedMs += deltaTimeMs;
    this.phaseRemainingMs = Math.max(0, this.phaseRemainingMs - deltaTimeMs);

    // 2. Actualizar temporizadores de sabotajes activos y recuperación automática
    this.stepActiveSabotages(state, deltaTimeMs);

    // 3. Actualizar temporizadores de dispositivos de sabotaje activos
    this.stepSabotageDevices(state, deltaTimeMs);

    // 4. Actualizar auto-recuperación de sistemas dañados (nunca daño permanente)
    this.stepDamagedSystems(state, deltaTimeMs);

    // 5. Actualizar objetivos cooperativos basados en presencia defensiva en salas
    this.stepObjectiveDefensePresence(state, deltaTimeMs);

    // 6. Failsafe absoluto para evitar bloqueos permanentes de la invasión
    if (
      (this.phase === 'INVASION' || this.phase === 'CONTAINMENT') &&
      this.invasionElapsedMs >= INVASION_SAFETY_RULES.failsafeStallRecoveryMs
    ) {
      this.enterRecoveryPhase(state, true);
      this.syncSchema(state);
      return;
    }

    // 7. Transiciones por fase
    if (this.phase === 'ALERT') {
      this.updateBreachWarningTimers(deltaTimeMs);
      if (this.phaseRemainingMs <= 0) {
        this.transitionPhase(state, 'PREPARATION', cfg.preparationDurationMs);
        this.emitBreachWarnings(state);
      }
    } else if (this.phase === 'PREPARATION') {
      this.updateBreachWarningTimers(deltaTimeMs);
      if (this.phaseRemainingMs <= 0) {
        this.transitionPhase(state, 'BREACH', cfg.breachWarningDurationMs);
        state.stationSystems.securityAlarmLevel = 'RED_ALERT';
        this.emitBreachWarnings(state);
        // Desplegar vanguardia exterior fuera del casco preparándose para asaltar las brechas
        this.spawnExteriorBreachStagingSquad(state);
      }
    } else if (this.phase === 'BREACH') {
      this.updateBreachWarningTimers(deltaTimeMs);
      if (this.phaseRemainingMs <= 0) {
        this.openAllWarningBreaches(state);
        this.transitionPhase(state, 'INVASION', cfg.maxActiveDurationMs);
        this.spawnNextInvasionWave(state);
        // Activar primer sabotaje inicial acorde a intensidad
        const initialSabotage = this.pickNextSabotageType();
        this.triggerSabotage(state, initialSabotage, true);
      }
    } else if (this.phase === 'INVASION') {
      const diff = this.computeCurrentDifficulty(state);
      const aliveInvaders =
        this.groundEnemySystem?.getActiveInvasionEnemyCount(state) ?? 0;

      // Oleadas escalonadas
      if (this.wavesSpawned < this.totalWavesPlanned) {
        this.nextWaveTimerMs = Math.max(0, this.nextWaveTimerMs - deltaTimeMs);
        if (
          this.nextWaveTimerMs <= 0 &&
          aliveInvaders < diff.maxConcurrentInvaders
        ) {
          this.spawnNextInvasionWave(state);
        }
      }

      // Sabotajes dinámicos periódicos
      this.nextSabotageTimerMs = Math.max(
        0,
        this.nextSabotageTimerMs - deltaTimeMs
      );
      if (
        this.nextSabotageTimerMs <= 0 &&
        this.sabotages.size < cfg.maxSimultaneousSabotages &&
        aliveInvaders > 0
      ) {
        this.nextSabotageTimerMs = diff.sabotageIntervalMs;
        this.triggerSabotage(state, this.pickNextSabotageType(), true);
      }

      // Pasar a CONTENCIÓN cuando todas las oleadas han salido y quedan pocos invasores (o expira el tiempo)
      const allWavesOut = this.wavesSpawned >= this.totalWavesPlanned;
      if (
        (allWavesOut && aliveInvaders <= 2) ||
        this.phaseRemainingMs <= 0
      ) {
        this.transitionPhase(state, 'CONTAINMENT', 45000);
      }
    } else if (this.phase === 'CONTAINMENT') {
      const aliveInvaders =
        this.groundEnemySystem?.getActiveInvasionEnemyCount(state) ?? 0;
      const openBreaches = Array.from(this.breaches.values()).filter(
        (b) => b.status === 'OPEN'
      ).length;

      if (
        (aliveInvaders === 0 &&
          this.sabotageDevices.size === 0 &&
          openBreaches === 0) ||
        (aliveInvaders === 0 && this.phaseRemainingMs <= 25000) ||
        this.phaseRemainingMs <= 0
      ) {
        this.enterRecoveryPhase(state, false);
        const waveParticipants = new Set<string>();
        this.participationByPlayerKey.forEach((p) => {
          if (p.objectivePoints > 0 || p.invadersDefeated > 0 || p.repairsCompleted > 0 || p.sabotagesResolved > 0) {
            waveParticipants.add(p.playerId);
          }
        });
        if (waveParticipants.size > 0) {
          this.hooks.onInvasionWaveCleared?.(state, waveParticipants);
        }
      }
    } else if (this.phase === 'RECOVERY') {
      const unresolvedIssues =
        this.sabotages.size + this.damagedSystems.size + this.sabotageDevices.size;
      if (unresolvedIssues === 0 || this.phaseRemainingMs <= 0) {
        this.completeInvasion(state, 'DEFENDED');
      }
    } else if (this.phase === 'COMPLETED') {
      if (this.phaseRemainingMs <= 0) {
        this.returnToStandby(state);
      }
    }

    // Garantía continua de seguridad: siempre >= 2 salidas transitables del Hangar
    this.enforceMinimumHangarExits(state);

    if (this.dirtySync) {
      this.syncSchema(state);
      this.dirtySync = false;
    } else {
      // Actualizar campos numéricos rápidos cada tick
      state.invasion.phaseRemainingMs = Math.max(
        0,
        Math.round(this.phaseRemainingMs)
      );
      state.invasion.invadersRemaining =
        this.groundEnemySystem?.getActiveInvasionEnemyCount(state) ?? 0;
    }
  }

  /**
   * Notificación autoritativa cuando un enemigo terrestre es derrotado.
   */
  public onGroundEnemyDefeated(
    state: ArenaRoomState,
    enemy: GroundEnemySchema,
    attacker: PlayerSchema | undefined,
    isInvasionUnit: boolean
  ): void {
    if (!isInvasionUnit) return;
    if (
      this.phase !== 'INVASION' &&
      this.phase !== 'CONTAINMENT' &&
      this.phase !== 'BREACH'
    ) {
      return;
    }

    state.invasion.invadersDefeated += 1;
    if (attacker) {
      const part = this.ensureParticipation(attacker);
      part.invadersDefeated += 1;
      part.objectivePoints += 25;
      this.advanceObjectivesByType(
        state,
        'ELIMINATE_INVADERS',
        1,
        attacker.sessionId
      );
    } else {
      this.advanceObjectivesByType(state, 'ELIMINATE_INVADERS', 1, 'TURRET');
    }

    this.dirtySync = true;
    this.syncSchema(state);
  }

  /**
   * Notificación autoritativa cuando un Saboteador completa un sabotaje sobre una terminal.
   */
  public onSaboteurCompletedSabotage(
    state: ArenaRoomState,
    _enemy: GroundEnemySchema,
    terminalId: StationTerminalId
  ): void {
    if (this.phase === 'STANDBY' || this.phase === 'COMPLETED') {
      return;
    }

    const terminal = STATION_TERMINALS[terminalId];
    if (!terminal) return;

    // Registrar daño temporal en la terminal (nunca permanente)
    this.registerDamagedSystem(
      state,
      'TERMINAL',
      terminalId,
      terminal.shortLabel,
      terminal.roomId,
      terminal.x,
      terminal.y
    );

    // Disparar sabotaje asociado a la instalación
    const mappedSabotage: Record<StationTerminalId, SabotageEmergencyType> = {
      REACTOR_CONSOLE: 'REACTOR_PARTIAL_FAILURE',
      COMMUNICATIONS_CONSOLE: 'COMMS_BLACKOUT',
      SECURITY_CONSOLE: 'TURRETS_OFFLINE',
      INFIRMARY_CONSOLE: 'MEDICAL_SUPPORT_FAILURE',
      OPERATIONS_CONSOLE: 'SECURITY_BARRIERS_COMPROMISED',
      ARSENAL_CONSOLE: 'DOORS_LOCKED',
      WORKSHOP_CONSOLE: 'LIGHTING_BLACKOUT',
      LABORATORY_CONSOLE: 'CAMERAS_DISABLED',
      HANGAR_CONSOLE: 'LIGHTING_BLACKOUT',
    };
    this.triggerSabotage(state, mappedSabotage[terminalId], true);
    this.dirtySync = true;
    this.syncSchema(state);
  }

  /**
   * Notificación autoritativa cuando una Unidad de Demolición detona una carga en una compuerta.
   */
  public onDemolitionDamagedDoor(
    state: ArenaRoomState,
    _enemy: GroundEnemySchema,
    doorId: string,
    _damage: number
  ): void {
    const door = STATION_INTERIOR_DOORS.find((d) => d.id === doorId);
    if (!door) return;
    // Jamás comprometer las salidas del Hangar Principal
    if (door.connects.includes('HANGAR_MAIN')) return;

    this.registerDamagedSystem(
      state,
      'DOOR',
      door.id,
      `Compuerta ${door.id}`,
      door.connects[0],
      door.centerX,
      door.centerY
    );

    // Asegurar objetivo de reparación de accesos si existe
    this.ensureObjectivePresent('REPAIR_DAMAGED_ACCESS');
    this.dirtySync = true;
    this.syncSchema(state);
  }

  /**
   * Invocado cuando un jugador se desconecta: preserva progreso cooperativo y nunca bloquea objetivos.
   */
  public onPlayerDisconnected(state: ArenaRoomState, sessionId: string): void {
    // No eliminar participación (por si reconecta), solo sincronizar estado
    if (this.phase !== 'STANDBY') {
      this.dirtySync = true;
      this.syncSchema(state);
    }
    void sessionId;
  }

  /**
   * Permite activar un sabotaje específico de forma autoritativa (útil para eventos internos y pruebas).
   */
  public triggerSabotage(
    state: ArenaRoomState,
    type: SabotageEmergencyType,
    spawnDevice: boolean = false
  ): InvasionSabotageSnapshot | null {
    // Evitar duplicar el mismo tipo de sabotaje simultáneamente
    for (const existing of this.sabotages.values()) {
      if (existing.type === type) {
        return this.toSabotageSnapshot(existing);
      }
    }

    const spec = SABOTAGE_EMERGENCY_CATALOG[type];
    const sabId = `SAB-${this.entitySeq++}`;
    const affectedTargetIds: string[] = [];
    let previousTurretStates: Record<string, string> | undefined;

    if (type === 'REACTOR_PARTIAL_FAILURE') {
      state.stationSystems.reactorTemperatureC = Math.min(
        STATION_REACTOR_CONFIG.criticalThresholdC - 3,
        Math.max(
          STATION_REACTOR_CONFIG.elevatedThresholdC + 4,
          Math.round((state.stationSystems.reactorTemperatureC + 28) * 10) / 10
        )
      );
      if (state.stationSystems.reactorStatus === 'NOMINAL') {
        state.stationSystems.reactorStatus = 'ELEVATED';
      }
      affectedTargetIds.push('REACTOR_CORE');
      this.registerDamagedSystem(
        state,
        'REACTOR',
        'REACTOR_CORE',
        'Regulador Térmico del Reactor',
        'REACTOR',
        STATION_TERMINALS.REACTOR_CONSOLE.x,
        STATION_TERMINALS.REACTOR_CONSOLE.y
      );
    } else if (type === 'COMMS_BLACKOUT') {
      state.stationSystems.commsScanBoostRemainingMs = 0;
      affectedTargetIds.push('COMMUNICATIONS_ARRAY');
      this.registerDamagedSystem(
        state,
        'COMMS',
        'COMMUNICATIONS_ARRAY',
        'Matriz de Comunicaciones',
        'COMMUNICATIONS',
        STATION_TERMINALS.COMMUNICATIONS_CONSOLE.x,
        STATION_TERMINALS.COMMUNICATIONS_CONSOLE.y
      );
      this.ensureObjectivePresent('RESTORE_COMMUNICATIONS');
    } else if (type === 'DOORS_LOCKED') {
      const currentLocked = new Set(splitCsv(state.stationSystems.lockedDoorsCsv));
      const candidateDoors = STATION_INTERIOR_DOORS.filter(
        (d) =>
          !HANGAR_EXIT_DOOR_IDS.has(d.id) &&
          !currentLocked.has(d.id) &&
          d.id !== 'D-OPS-S'
      );
      for (const door of candidateDoors) {
        if (affectedTargetIds.length >= 2) break;
        const check = canLockDoorWhilePreservingEvacuation(door.id, currentLocked);
        if (check.allowed) {
          currentLocked.add(door.id);
          affectedTargetIds.push(door.id);
          this.registerDamagedSystem(
            state,
            'DOOR',
            door.id,
            `Compuerta Trabada ${door.id}`,
            door.connects[0],
            door.centerX,
            door.centerY
          );
        }
      }
      state.stationSystems.lockedDoorsCsv = joinCsv(currentLocked);
      this.enforceMinimumHangarExits(state);
    } else if (type === 'CAMERAS_DISABLED') {
      const activeCams = new Set(splitCsv(state.stationSystems.activeCamerasCsv));
      const toDisable: SecurityCameraId[] = ['CAM-1', 'CAM-3', 'CAM-5'];
      for (const camId of toDisable) {
        if (activeCams.delete(camId)) {
          affectedTargetIds.push(camId);
          const camSpec = STATION_SECURITY_CAMERAS.find((c) => c.id === camId);
          if (camSpec) {
            this.registerDamagedSystem(
              state,
              'CAMERA',
              camId,
              `Cámara ${camId}`,
              camSpec.spaceId,
              camSpec.x,
              camSpec.y
            );
          }
        }
      }
      state.stationSystems.activeCamerasCsv = joinCsv(activeCams);
    } else if (type === 'TURRETS_OFFLINE') {
      previousTurretStates = {};
      const entries = splitCsv(state.stationSystems.turretStatesCsv);
      const nextEntries: string[] = [];
      for (const entry of entries) {
        const [id, st] = entry.split(':').map((s) => s.trim());
        if (!id) continue;
        previousTurretStates[id] = st || 'STANDBY';
        affectedTargetIds.push(id);
        nextEntries.push(`${id}:OFFLINE`);
      }
      state.stationSystems.turretStatesCsv = nextEntries.join(',');
      const firstTurret = STATION_INTERIOR_TURRETS[0];
      if (firstTurret) {
        this.registerDamagedSystem(
          state,
          'TURRET',
          'TURRET_GRID',
          'Red de Torretas Interiores',
          'SECURITY',
          firstTurret.x,
          firstTurret.y
        );
      }
    } else if (type === 'LIGHTING_BLACKOUT') {
      affectedTargetIds.push('LIGHTING_GRID');
    } else if (type === 'SECURITY_BARRIERS_COMPROMISED') {
      state.stationSystems.securityAlarmLevel = 'RED_ALERT';
      affectedTargetIds.push('PERIMETER_BARRIERS');
    } else if (type === 'MEDICAL_SUPPORT_FAILURE') {
      // Desactivar temporalmente como máximo 2 cápsulas desocupadas (nunca todas, nunca bloquea recuperación)
      const podTokens = splitCsv(state.stationSystems.medicalPodsCsv);
      let disabled = 0;
      const updatedTokens = podTokens.map((tok) => {
        const [podId, status, occupant] = tok.split(':');
        if (
          disabled < 2 &&
          status === 'AVAILABLE' &&
          (!occupant || occupant.trim().length === 0)
        ) {
          disabled += 1;
          affectedTargetIds.push(podId);
          return `${podId}:OUT_OF_SERVICE:`;
        }
        return tok;
      });
      state.stationSystems.medicalPodsCsv = updatedTokens.join(',');
    }

    const mutableSab: MutableSabotage = {
      id: sabId,
      type,
      name: spec.name,
      severity: spec.severity,
      affectedRoomId: spec.affectedRoomId,
      terminalId: spec.resolutionTerminalId,
      remainingMs: spec.defaultDurationMs,
      maxDurationMs: spec.defaultDurationMs,
      repairParts: spec.repairCost.parts,
      repairModules: spec.repairCost.modules,
      affectedTargetIds,
      previousTurretStates,
    };

    this.sabotages.set(sabId, mutableSab);

    // Plantar un dispositivo de sabotaje desactivable si aplica
    if (
      spawnDevice &&
      this.sabotageDevices.size < INVASION_SAFETY_RULES.maxActiveSabotageDevices
    ) {
      const terminal = STATION_TERMINALS[spec.resolutionTerminalId];
      if (terminal) {
        const devId = `DEV-${this.entitySeq++}`;
        this.sabotageDevices.set(devId, {
          id: devId,
          sabotageId: sabId,
          sabotageType: type,
          label: `Dispositivo: ${spec.shortLabel}`,
          roomId: spec.affectedRoomId,
          x: terminal.x + (this.entitySeq % 2 === 0 ? 52 : -52),
          y: terminal.y + 42,
          disarmProgressPct: 0,
          remainingMs: spec.defaultDurationMs,
          active: true,
        });
        this.ensureObjectivePresent('DISARM_SABOTAGE_DEVICE');
      }
    }

    const terminal = STATION_TERMINALS[spec.resolutionTerminalId];
    this.hooks.onCombatEvent({
      kind: 'INVASION_SABOTAGE_STARTED',
      sessionId: '',
      x: terminal?.x ?? 3200,
      y: terminal?.y ?? 2840,
      colorHex: spec.severity === 'CRITICAL' ? '#f43f5e' : '#f59e0b',
      label: `EMERGENCIA: ${spec.name.toUpperCase()}`,
    });

    this.appendStationAlert(
      state,
      spec.severity === 'CRITICAL' ? 'CRITICAL' : 'WARNING',
      spec.shortLabel,
      spec.description
    );

    this.dirtySync = true;
    this.syncSchema(state);
    return this.toSabotageSnapshot(mutableSab);
  }

  /**
   * Resuelve y revierte limpiamente un sabotaje activo (por reparación, terminal o expiración).
   */
  public resolveSabotageById(
    state: ArenaRoomState,
    sabotageId: string,
    resolver?: PlayerSchema,
    viaTimer: boolean = false
  ): boolean {
    const sab = this.sabotages.get(sabotageId);
    if (!sab) return false;

    this.revertSabotageEffects(state, sab);
    this.sabotages.delete(sabotageId);

    // Limpiar dispositivos vinculados
    for (const [devId, dev] of Array.from(this.sabotageDevices.entries())) {
      if (dev.sabotageId === sabotageId) {
        this.sabotageDevices.delete(devId);
      }
    }

    // Limpiar sistemas dañados directamente asociados
    for (const [dmgId, dmg] of Array.from(this.damagedSystems.entries())) {
      if (
        sab.affectedTargetIds.includes(dmg.targetId) ||
        (sab.type === 'TURRETS_OFFLINE' && dmg.targetId === 'TURRET_GRID')
      ) {
        this.damagedSystems.delete(dmgId);
      }
    }

    if (sab.type === 'COMMS_BLACKOUT') {
      this.advanceObjectivesByType(
        state,
        'RESTORE_COMMUNICATIONS',
        1,
        resolver?.sessionId ?? 'AUTO'
      );
    }

    if (resolver && !viaTimer) {
      const part = this.ensureParticipation(resolver);
      part.sabotagesResolved += 1;
      part.objectivePoints += 35;
      this.hooks.onSabotageResolvedByPlayer?.(state, resolver, sab.affectedRoomId);
    }

    const terminal = STATION_TERMINALS[sab.terminalId];
    this.hooks.onCombatEvent({
      kind: 'INVASION_SABOTAGE_RESOLVED',
      sessionId: resolver?.sessionId ?? '',
      x: terminal?.x ?? 3200,
      y: terminal?.y ?? 2840,
      colorHex: '#34d399',
      label: `RESUELTO: ${sab.name}`,
    });

    this.dirtySync = true;
    this.syncSchema(state);
    return true;
  }

  /**
   * Manejador autoritativo único de acciones de invasión/defensa enviadas desde cliente.
   */
  public handleInvasionAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: InvasionActionPayload
  ): boolean {
    if (!state.stationLayoutActive || state.phase !== 'IN_GAME') {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'El sistema de defensa de Aegis-Hex solo opera durante la partida.',
      });
      return false;
    }

    if (player.isDefeated) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'No puedes operar sistemas defensivos mientras estás derrotado.',
      });
      return false;
    }

    // 1. Configurar intensidad (solo Anfitrión)
    if (payload.action === 'SET_INTENSITY') {
      if (!player.isHost && state.hostSessionId !== player.sessionId) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: 'Solo el anfitrión de la sala puede cambiar la intensidad de invasión.',
        });
        return false;
      }
      if (!isValidInvasionIntensity(payload.intensity)) {
        return false;
      }
      this.intensity = payload.intensity;
      const cfg = INVASION_INTENSITY_CONFIG[this.intensity];
      if (this.phase === 'STANDBY') {
        this.nextInvasionCooldownMs = Math.min(
          this.nextInvasionCooldownMs,
          cfg.cooldownMaxMs
        );
      }
      this.dirtySync = true;
      this.syncSchema(state);
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Intensidad de invasión ajustada a ${cfg.label}.`,
      });
      return true;
    }

    // 2. Activar invasión manualmente (solo Anfitrión)
    if (payload.action === 'TRIGGER_INVASION') {
      if (!player.isHost && state.hostSessionId !== player.sessionId) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: 'Solo el anfitrión puede iniciar un simulacro/evento de invasión.',
        });
        return false;
      }
      if (this.phase !== 'STANDBY' && this.phase !== 'COMPLETED') {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Ya hay una invasión en fase ${INVASION_PHASE_LABELS[this.phase]}.`,
        });
        return false;
      }
      const started = this.startInvasion(state, payload.intensity);
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: started,
        message: started
          ? 'Alerta de invasión activada en Aegis-Hex.'
          : 'No se pudo iniciar la invasión en este momento.',
      });
      return started;
    }

    // 3. Reparar sistema dañado (puerta, terminal, cámara, torreta, comunicaciones, reactor)
    if (payload.action === 'REPAIR_SYSTEM') {
      return this.handleRepairDamagedSystem(state, player, payload.targetId ?? '');
    }

    // 4. Sellar/reparar brecha abierta
    if (payload.action === 'REPAIR_BREACH') {
      return this.handleRepairBreach(state, player, payload.breachId ?? '');
    }

    // 5. Resolver sabotaje activo desde su terminal o Centro de Operaciones
    if (payload.action === 'RESOLVE_SABOTAGE') {
      return this.handleResolveSabotageAction(
        state,
        player,
        payload.sabotageId ?? '',
        payload.useResources !== false
      );
    }

    // 6. Desactivar dispositivo de sabotaje cercano
    if (payload.action === 'DISARM_DEVICE') {
      return this.handleDisarmDevice(state, player, payload.deviceId ?? '');
    }

    // 7. Contribuir a objetivo cooperativo de defensa desde Operaciones o sala objetivo
    if (payload.action === 'CONTRIBUTE_OBJECTIVE') {
      return this.handleContributeObjective(
        state,
        player,
        payload.objectiveId ?? ''
      );
    }

    // 8. Protocolo de recuperación de emergencia (sin coste, evita bloqueos permanentes)
    if (payload.action === 'EMERGENCY_RECOVERY') {
      const nearOps = this.hooks.isPlayerNearStationTerminal(
        player,
        'OPERATIONS_CONSOLE'
      );
      const nearSec = this.hooks.isPlayerNearStationTerminal(
        player,
        'SECURITY_CONSOLE'
      );
      const nearRea = this.hooks.isPlayerNearStationTerminal(
        player,
        'REACTOR_CONSOLE'
      );
      if (!nearOps && !nearSec && !nearRea && !player.isHost) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message:
            'Acércate a Operaciones, Seguridad o Reactor para activar el protocolo de emergencia.',
        });
        return false;
      }

      // Desbloquear puertas trabadas y estabilizar fallos críticos
      this.enforceMinimumHangarExits(state);
      for (const sab of Array.from(this.sabotages.values())) {
        if (sab.type === 'DOORS_LOCKED' || sab.type === 'MEDICAL_SUPPORT_FAILURE') {
          this.resolveSabotageById(state, sab.id, player, false);
        }
      }
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: 'Protocolo de emergencia ejecutado: rutas de evacuación y soporte médico asegurados.',
      });
      return true;
    }

    return false;
  }

  private handleRepairDamagedSystem(
    state: ArenaRoomState,
    player: PlayerSchema,
    targetIdOrDmgId: string
  ): boolean {
    let targetDmg: MutableDamagedSystem | undefined =
      this.damagedSystems.get(targetIdOrDmgId);
    if (!targetDmg) {
      for (const dmg of this.damagedSystems.values()) {
        if (dmg.targetId === targetIdOrDmgId) {
          targetDmg = dmg;
          break;
        }
      }
    }

    if (!targetDmg) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'El sistema seleccionado ya se encuentra operativo.',
      });
      return false;
    }

    // Permitir reparación in situ (proximidad) o remota autorizada desde Centro de Operaciones / Taller
    const dist = distanceBetween(player.x, player.y, targetDmg.x, targetDmg.y);
    const nearOps = this.hooks.isPlayerNearStationTerminal(
      player,
      'OPERATIONS_CONSOLE'
    );
    const nearWorkshop = this.hooks.isPlayerNearStationTerminal(
      player,
      'WORKSHOP_CONSOLE'
    );
    if (
      dist > INVASION_SAFETY_RULES.doorRepairRadiusPx + 60 &&
      !nearOps &&
      !nearWorkshop
    ) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `Acércate a ${targetDmg.label} o usa Operaciones/Taller para repararlo.`,
      });
      return false;
    }

    // Validación atómica de recursos (Parts y Modules), sin doble cobro
    if (
      player.economy.parts < targetDmg.repairParts ||
      player.economy.modules < targetDmg.repairModules
    ) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `Recursos insuficientes para reparar ${targetDmg.label} (${targetDmg.repairParts} Pzs. y ${targetDmg.repairModules} Mód.).`,
      });
      return false;
    }

    player.economy.parts -= targetDmg.repairParts;
    player.economy.modules -= targetDmg.repairModules;
    player.economy.totalPartsSpent += targetDmg.repairParts;
    player.economy.totalModulesSpent += targetDmg.repairModules;

    // Eliminar de sistemas dañados antes de resolver efectos vinculados (idempotencia)
    this.damagedSystems.delete(targetDmg.id);

    // Si el sistema dañado correspondía a una puerta trabada o sabotaje, restaurarlo
    if (targetDmg.kind === 'DOOR') {
      const locked = new Set(splitCsv(state.stationSystems.lockedDoorsCsv));
      if (locked.delete(targetDmg.targetId)) {
        state.stationSystems.lockedDoorsCsv = joinCsv(locked);
      }
    } else if (targetDmg.kind === 'CAMERA') {
      const activeCams = new Set(splitCsv(state.stationSystems.activeCamerasCsv));
      activeCams.add(targetDmg.targetId);
      state.stationSystems.activeCamerasCsv = joinCsv(activeCams);
    }

    for (const sab of Array.from(this.sabotages.values())) {
      if (
        sab.affectedTargetIds.includes(targetDmg.targetId) ||
        (targetDmg.kind === 'TURRET' && sab.type === 'TURRETS_OFFLINE') ||
        (targetDmg.kind === 'COMMS' && sab.type === 'COMMS_BLACKOUT') ||
        (targetDmg.kind === 'REACTOR' && sab.type === 'REACTOR_PARTIAL_FAILURE')
      ) {
        this.resolveSabotageById(state, sab.id, player, false);
      }
    }

    const part = this.ensureParticipation(player);
    part.repairsCompleted += 1;
    part.objectivePoints += 30;
    this.advanceObjectivesByType(
      state,
      'REPAIR_DAMAGED_ACCESS',
      1,
      player.sessionId
    );
    this.hooks.onDamagedSystemOrBreachRepaired?.(state, player, targetDmg.kind);

    this.hooks.onCombatEvent({
      kind: 'INVASION_FACILITY_REPAIRED',
      sessionId: player.sessionId,
      x: targetDmg.x,
      y: targetDmg.y,
      colorHex: '#34d399',
      label: `REPARADO: ${targetDmg.label}`,
    });
    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `${targetDmg.label} reparado (-${targetDmg.repairParts} Pzs., -${targetDmg.repairModules} Mód.).`,
    });

    this.dirtySync = true;
    this.syncSchema(state);
    return true;
  }

  private handleRepairBreach(
    state: ArenaRoomState,
    player: PlayerSchema,
    breachId: string
  ): boolean {
    const breach = this.breaches.get(breachId);
    if (!breach || breach.status === 'SEALED') {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Esa brecha ya está sellada.',
      });
      return false;
    }

    const dist = distanceBetween(player.x, player.y, breach.x, breach.y);
    const nearOps = this.hooks.isPlayerNearStationTerminal(
      player,
      'OPERATIONS_CONSOLE'
    );
    if (dist > INVASION_SAFETY_RULES.breachRepairRadiusPx + 50 && !nearOps) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `Acércate a la brecha ${breach.code} o coordina el sellado desde Operaciones.`,
      });
      return false;
    }

    const cost = BREACH_SEAL_REPAIR_COST;
    if (
      player.economy.parts < cost.parts ||
      player.economy.modules < cost.modules
    ) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `Recursos insuficientes para sellar ${breach.code} (${cost.parts} Pzs. y ${cost.modules} Mód.).`,
      });
      return false;
    }

    player.economy.parts -= cost.parts;
    player.economy.modules -= cost.modules;
    player.economy.totalPartsSpent += cost.parts;
    player.economy.totalModulesSpent += cost.modules;

    breach.status = 'SEALED';
    breach.integrityPct = 100;
    breach.warningRemainingMs = 0;
    this.rebuildOpenBreachCaches();

    const part = this.ensureParticipation(player);
    part.repairsCompleted += 1;
    part.objectivePoints += 35;
    this.advanceObjectivesByType(
      state,
      'REPAIR_DAMAGED_ACCESS',
      1,
      player.sessionId
    );
    this.hooks.onDamagedSystemOrBreachRepaired?.(state, player, 'BREACH');

    this.hooks.onCombatEvent({
      kind: 'INVASION_FACILITY_REPAIRED',
      sessionId: player.sessionId,
      x: breach.x,
      y: breach.y,
      colorHex: '#22d3ee',
      label: `BRECHA ${breach.code} SELLADA`,
    });
    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `Brecha ${breach.code} sellada correctamente (-${cost.parts} Pzs., -${cost.modules} Mód.).`,
    });

    this.dirtySync = true;
    this.syncSchema(state);
    return true;
  }

  private handleResolveSabotageAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    sabotageIdOrType: string,
    useResources: boolean
  ): boolean {
    let sab = this.sabotages.get(sabotageIdOrType);
    if (!sab) {
      for (const item of this.sabotages.values()) {
        if (item.type === sabotageIdOrType) {
          sab = item;
          break;
        }
      }
    }

    if (!sab) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Esa emergencia ya fue resuelta.',
      });
      return false;
    }

    const nearTargetTerminal = this.hooks.isPlayerNearStationTerminal(
      player,
      sab.terminalId
    );
    const nearOps = this.hooks.isPlayerNearStationTerminal(
      player,
      'OPERATIONS_CONSOLE'
    );

    if (!nearTargetTerminal && !nearOps) {
      const targetSpec = STATION_TERMINALS[sab.terminalId];
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `Acércate a ${targetSpec?.shortLabel ?? 'la terminal afectada'} o a Operaciones para resolver ${sab.name}.`,
      });
      return false;
    }

    if (useResources) {
      if (
        player.economy.parts < sab.repairParts ||
        player.economy.modules < sab.repairModules
      ) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Recursos insuficientes para reparación rápida (${sab.repairParts} Pzs. y ${sab.repairModules} Mód.).`,
        });
        return false;
      }
      player.economy.parts -= sab.repairParts;
      player.economy.modules -= sab.repairModules;
      player.economy.totalPartsSpent += sab.repairParts;
      player.economy.totalModulesSpent += sab.repairModules;
    } else if (!nearTargetTerminal) {
      // Sin recursos solo se puede estabilizar manualmente desde la terminal física afectada
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'La estabilización manual gratuita requiere estar junto a la terminal afectada.',
      });
      return false;
    }

    this.resolveSabotageById(state, sab.id, player, false);
    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `${sab.name} resuelto.`,
    });
    return true;
  }

  private handleDisarmDevice(
    state: ArenaRoomState,
    player: PlayerSchema,
    deviceId: string
  ): boolean {
    const dev = this.sabotageDevices.get(deviceId);
    if (!dev || !dev.active) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Ese dispositivo de sabotaje ya fue desactivado.',
      });
      return false;
    }

    const dist = distanceBetween(player.x, player.y, dev.x, dev.y);
    if (dist > INVASION_SAFETY_RULES.sabotageDeviceDisarmRadiusPx + 35) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `Acércate al dispositivo (${dev.label}) para desactivarlo.`,
      });
      return false;
    }

    dev.active = false;
    dev.disarmProgressPct = 100;
    this.sabotageDevices.delete(dev.id);

    if (this.sabotages.has(dev.sabotageId)) {
      this.resolveSabotageById(state, dev.sabotageId, player, false);
    }

    const part = this.ensureParticipation(player);
    part.sabotagesResolved += 1;
    part.objectivePoints += 40;
    this.advanceObjectivesByType(
      state,
      'DISARM_SABOTAGE_DEVICE',
      1,
      player.sessionId
    );
    this.hooks.onSabotageDeviceDisarmed?.(state, player);

    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `${dev.label} desactivado correctamente.`,
    });
    this.dirtySync = true;
    this.syncSchema(state);
    return true;
  }

  private handleContributeObjective(
    state: ArenaRoomState,
    player: PlayerSchema,
    objectiveId: string
  ): boolean {
    const obj = this.objectives.get(objectiveId);
    if (!obj || obj.completed) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Ese objetivo defensivo ya está completado.',
      });
      return false;
    }

    const nearOps = this.hooks.isPlayerNearStationTerminal(
      player,
      'OPERATIONS_CONSOLE'
    );
    const inTargetRoom =
      obj.targetRoomId !== undefined &&
      isPointInsideRoom(player.x, player.y, obj.targetRoomId);

    if (!nearOps && !inTargetRoom) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Desplázate a la sala del objetivo o coordina desde Operaciones para contribuir.',
      });
      return false;
    }

    const part = this.ensureParticipation(player);
    part.objectivePoints += 20;
    this.advanceSingleObjective(state, obj, 2, player.sessionId);

    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `Contribución registrada en "${obj.title}" (${obj.progress}/${obj.target}).`,
    });
    return true;
  }

  // ============================================================================
  // MÉTODOS INTERNOS DE FASES, OLEADAS, SABOTAJES Y SEGURIDAD
  // ============================================================================

  private transitionPhase(
    state: ArenaRoomState,
    nextPhase: InvasionPhase,
    durationMs: number
  ): void {
    this.phase = nextPhase;
    this.phaseRemainingMs = durationMs;
    this.dirtySync = true;

    this.hooks.onCombatEvent({
      kind: 'INVASION_PHASE_CHANGED',
      sessionId: '',
      x: STATION_TERMINALS.OPERATIONS_CONSOLE.x,
      y: STATION_TERMINALS.OPERATIONS_CONSOLE.y,
      colorHex:
        nextPhase === 'BREACH' || nextPhase === 'INVASION'
          ? '#f43f5e'
          : nextPhase === 'RECOVERY' || nextPhase === 'COMPLETED'
            ? '#34d399'
            : '#f59e0b',
      label: `INVASIÓN AEGIS-HEX: ${INVASION_PHASE_LABELS[nextPhase]}`,
    });
  }

  private emitBreachWarnings(state: ArenaRoomState): void {
    this.breaches.forEach((b) => {
      if (b.status !== 'WARNING') return;
      this.hooks.onCombatEvent({
        kind: 'INVASION_BREACH_WARNING',
        sessionId: '',
        x: b.x,
        y: b.y,
        radiusPx: 120,
        colorHex: '#f59e0b',
        label: `ADVERTENCIA DE BRECHA: ${b.code}`,
      });
    });
    this.dirtySync = true;
    void state;
  }

  private openAllWarningBreaches(state: ArenaRoomState): void {
    this.breaches.forEach((b) => {
      if (b.status === 'WARNING') {
        b.status = 'OPEN';
        b.warningRemainingMs = 0;
        b.integrityPct = 40;
        this.hooks.onCombatEvent({
          kind: 'INVASION_BREACH_OPENED',
          sessionId: '',
          x: b.x,
          y: b.y,
          radiusPx: 135,
          colorHex: '#f43f5e',
          label: `BRECHA ABIERTA EN ${b.code}`,
        });
      }
    });
    this.rebuildOpenBreachCaches();
    this.dirtySync = true;
    void state;
  }

  /**
   * Despliega la vanguardia de asedio estrictamente en el EXTERIOR de Aegis-Hex durante la fase BREACH
   * (mientras las brechas están en WARNING) para que el ataque se perciba desde fuera del casco.
   * Estas unidades se descuentan de la Oleada 1 para no inflar el total de enemigos simultáneos.
   */
  private spawnExteriorBreachStagingSquad(state: ArenaRoomState): void {
    if (!this.groundEnemySystem) return;
    const warningBreaches = Array.from(this.breaches.values()).filter(
      (b) => b.status === 'WARNING'
    );
    if (warningBreaches.length === 0) return;

    const diff = this.computeCurrentDifficulty(state);
    const stagingCount = Math.min(
      Math.max(1, Math.min(2, diff.invadersPerWave - 1)),
      warningBreaches.length
    );

    for (let i = 0; i < stagingCount; i += 1) {
      const breach = warningBreaches[i % warningBreaches.length];
      const pt = STATION_INFILTRATION_POINT_BY_ID[breach.pointId];
      if (!pt) continue;

      const safeSpawn = this.findSafeExteriorSpawnNearPoint(state, pt, i);
      if (!safeSpawn) continue;

      const classId: AnyGroundEnemyClassId =
        i === 0 ? 'ASSAULTER' : diff.compositionPool.includes('RIFLEMAN') ? 'RIFLEMAN' : 'SHOTGUNNER';
      const holdPt = pt.exteriorHoldPoints[i % pt.exteriorHoldPoints.length] ?? safeSpawn;
      const enemyId = `INVU-${this.invasionCounter}-STG-${this.entitySeq++}`;

      const spawned = this.groundEnemySystem.spawnInvasionGroundEnemy(state, {
        id: enemyId,
        invasionId: this.invasionId,
        classId,
        name:
          classId === 'ASSAULTER'
            ? `Vanguardia de Asalto #${this.entitySeq}`
            : `Vanguardia Exterior #${this.entitySeq}`,
        spawnX: safeSpawn.x,
        spawnY: safeSpawn.y,
        entryAngleRad: pt.entryAngleRad,
        patrolWaypoints: pt.patrolRoute,
        hpMultiplier: diff.hpMultiplier,
        damageMultiplier: diff.damageMultiplier,
        deploymentRole: i === 0 ? 'BREACH_INFILTRATOR' : 'EXTERIOR_HOLD',
        assignedBreachId: breach.id,
        assignedPointId: pt.id,
        exteriorHoldX: holdPt.x,
        exteriorHoldY: holdPt.y,
        infiltrationDelayMs: i === 0 ? 350 : 900,
      });

      if (spawned) {
        this.stagedVanguardCount += 1;
        breach.spawnedCount += 1;
        state.invasion.invadersSpawnedTotal += 1;
      }
    }

    this.dirtySync = true;
    this.syncSchema(state);
  }

  private spawnNextInvasionWave(state: ArenaRoomState): void {
    if (!this.groundEnemySystem) return;
    const openBreaches = Array.from(this.breaches.values()).filter(
      (b) => b.status === 'OPEN'
    );
    if (openBreaches.length === 0) return;

    const diff = this.computeCurrentDifficulty(state);
    const isFirstWave = this.wavesSpawned === 0;
    this.wavesSpawned += 1;
    this.nextWaveTimerMs = 15000;

    const aliveNow = this.groundEnemySystem.getActiveInvasionEnemyCount(state);
    const slotsAvailable = Math.max(0, diff.maxConcurrentInvaders - aliveNow);
    const plannedWaveBudget = isFirstWave
      ? Math.max(1, diff.invadersPerWave - this.stagedVanguardCount)
      : diff.invadersPerWave;
    const toSpawnCount = Math.min(plannedWaveBudget, slotsAvailable);

    const terminalTargets: StationTerminalId[] = [
      'REACTOR_CONSOLE',
      'COMMUNICATIONS_CONSOLE',
      'SECURITY_CONSOLE',
      'ARSENAL_CONSOLE',
      'INFIRMARY_CONSOLE',
    ];
    const doorTargets = ['D-REC-N', 'D-LAB-N', 'D-SEG-O', 'D-ENF-E', 'D-COM-O', 'D-OPS-S'];

    for (let i = 0; i < toSpawnCount; i += 1) {
      const breach = openBreaches[i % openBreaches.length];
      const pt = STATION_INFILTRATION_POINT_BY_ID[breach.pointId];
      if (!pt) continue;

      // Desplegar SIEMPRE en zona exterior justificada fuera del casco y lejos de jugadores
      const safeSpawn = this.findSafeExteriorSpawnNearPoint(
        state,
        pt,
        i + this.stagedVanguardCount
      );
      if (!safeSpawn) continue;

      const classId = this.pickInvaderClassForIndex(
        diff.compositionPool,
        i + (isFirstWave ? this.stagedVanguardCount : 0),
        this.wavesSpawned
      );
      const deploymentRole = this.pickDeploymentRoleForInvader(
        classId,
        i + this.stagedVanguardCount
      );
      const holdPt =
        pt.exteriorHoldPoints[(i + this.wavesSpawned) % pt.exteriorHoldPoints.length] ??
        safeSpawn;
      const enemyId = `INVU-${this.invasionCounter}-W${this.wavesSpawned}-${this.entitySeq++}`;
      const labelByClass: Record<AnyGroundEnemyClassId, string> = {
        ASSAULTER: 'Asaltante Invasor',
        RIFLEMAN: 'Tirador Invasor',
        SHOTGUNNER: 'Escopetero de Brecha',
        HEAVY: 'Pesado de Asedio',
        SNIPER: 'Francotirador Invasor',
        SUPPORT_ENGINEER: 'Ingeniero Invasor',
        SABOTEUR: 'Saboteador Infiltrado',
        DEMOLITION: 'Unidad de Demolición',
      };

      const spawned = this.groundEnemySystem.spawnInvasionGroundEnemy(state, {
        id: enemyId,
        invasionId: this.invasionId,
        classId,
        name: `${labelByClass[classId]} #${this.entitySeq}`,
        spawnX: safeSpawn.x,
        spawnY: safeSpawn.y,
        entryAngleRad: pt.entryAngleRad,
        patrolWaypoints: pt.patrolRoute,
        hpMultiplier: diff.hpMultiplier,
        damageMultiplier: diff.damageMultiplier,
        assignedTerminalId:
          classId === 'SABOTEUR'
            ? pt.targetTerminalId ||
              terminalTargets[(this.entitySeq + i) % terminalTargets.length]
            : undefined,
        assignedDoorId:
          classId === 'DEMOLITION'
            ? pt.linkedDoorId || doorTargets[i % doorTargets.length]
            : undefined,
        deploymentRole,
        assignedBreachId: breach.id,
        assignedPointId: pt.id,
        exteriorHoldX: holdPt.x,
        exteriorHoldY: holdPt.y,
        infiltrationDelayMs:
          deploymentRole === 'EXTERIOR_HOLD' ? 0 : 400 + (i % 4) * 350,
      });

      if (spawned) {
        breach.spawnedCount += 1;
        state.invasion.invadersSpawnedTotal += 1;
      }
    }

    this.dirtySync = true;
    this.syncSchema(state);
  }

  private pickDeploymentRoleForInvader(
    classId: AnyGroundEnemyClassId,
    slotIndex: number
  ): InvasionDeploymentRole {
    if (classId === 'SABOTEUR' || classId === 'DEMOLITION') {
      return 'SPECIAL_FLANKER';
    }
    if (classId === 'SNIPER' || classId === 'SUPPORT_ENGINEER') {
      return 'EXTERIOR_HOLD';
    }
    // Alternar asaltantes e infiltradores con reservas exteriores (~55% infiltración / ~45% cerco exterior)
    return slotIndex % 2 === 0 ? 'BREACH_INFILTRATOR' : 'EXTERIOR_HOLD';
  }

  private pickInvaderClassForIndex(
    pool: readonly AnyGroundEnemyClassId[],
    index: number,
    waveNumber: number
  ): AnyGroundEnemyClassId {
    // Asegurar presencia táctica de Saboteador y Demolición en invasiones
    if (index === 1 && pool.includes('SABOTEUR')) {
      return 'SABOTEUR';
    }
    if (index === 2 && pool.includes('DEMOLITION')) {
      return 'DEMOLITION';
    }
    if (waveNumber >= 2 && index === 0 && pool.includes('HEAVY')) {
      return 'HEAVY';
    }
    return pool[(index + waveNumber * 2) % pool.length] ?? 'RIFLEMAN';
  }

  /**
   * Encuentra una coordenada EXTERIOR válida fuera del casco de Aegis-Hex asociada
   * a la brecha, garantizando distancia segura respecto a cualquier piloto.
   */
  private findSafeExteriorSpawnNearPoint(
    state: ArenaRoomState,
    pt: StationInfiltrationPointSpec,
    slotIndex: number
  ): { x: number; y: number } | null {
    const candidates: Array<{ x: number; y: number }> = [
      { x: pt.exteriorStagingX, y: pt.exteriorStagingY },
      ...pt.exteriorHoldPoints,
    ];

    for (let attempt = 0; attempt < candidates.length; attempt += 1) {
      const base = candidates[(slotIndex + attempt) % candidates.length];
      if (
        !isPointInsideStationHull(base.x, base.y) &&
        isPointInsideGroundCombatBounds(base.x, base.y) &&
        !this.isTooCloseToAnyPilot(
          state,
          base.x,
          base.y,
          INVASION_SAFETY_RULES.minSpawnDistanceFromPlayerPx
        )
      ) {
        return { x: base.x, y: base.y };
      }
    }

    // Buscar punto exterior alternativo seguro si algún piloto estuviera pegado al casco
    for (const alt of STATION_INFILTRATION_POINTS) {
      if (
        !isPointInsideStationHull(alt.exteriorStagingX, alt.exteriorStagingY) &&
        isPointInsideGroundCombatBounds(alt.exteriorStagingX, alt.exteriorStagingY) &&
        !this.isTooCloseToAnyPilot(
          state,
          alt.exteriorStagingX,
          alt.exteriorStagingY,
          INVASION_SAFETY_RULES.minSpawnDistanceFromPlayerPx
        )
      ) {
        return { x: alt.exteriorStagingX, y: alt.exteriorStagingY };
      }
    }

    return { x: pt.exteriorStagingX, y: pt.exteriorStagingY };
  }

  private selectSafeInfiltrationPoints(
    state: ArenaRoomState,
    count: number
  ): StationInfiltrationPointSpec[] {
    const scored = STATION_INFILTRATION_POINTS.map((pt, idx) => {
      let minPilotDist = 9999;
      state.players.forEach((p) => {
        if (!p.connected || p.controlMode !== 'PILOT') return;
        const d = distanceBetween(pt.spawnX, pt.spawnY, p.x, p.y);
        if (d < minPilotDist) minPilotDist = d;
      });
      const rotationBias = ((idx + this.invasionCounter * 3) % STATION_INFILTRATION_POINTS.length) * 15;
      return {
        pt,
        safe: minPilotDist >= INVASION_SAFETY_RULES.minSpawnDistanceFromPlayerPx,
        score: minPilotDist + rotationBias,
      };
    });

    scored.sort((a, b) => {
      if (a.safe !== b.safe) return a.safe ? -1 : 1;
      return b.score - a.score;
    });

    return scored.slice(0, Math.max(1, count)).map((item) => item.pt);
  }

  private createInvasionObjectives(
    diff: ReturnType<typeof computeInvasionDifficultyScaling>,
    breachPoints: readonly StationInfiltrationPointSpec[]
  ): void {
    // 1. Siempre eliminar escuadras invasoras
    const elimTarget = Math.max(
      2,
      Math.min(12, diff.invadersPerWave * Math.max(1, diff.waveCount - 1) + 1)
    );
    this.addObjective('ELIMINATE_INVADERS', elimTarget);

    // 2. Objetivo de defensa de sala según sector atacado
    const primaryRoom = breachPoints[0]?.targetRoomId;
    if (primaryRoom === 'REACTOR') {
      this.addObjective('DEFEND_REACTOR', 10);
    } else if (primaryRoom === 'ARSENAL') {
      this.addObjective('SECURE_ARSENAL', 8);
    } else {
      this.addObjective('PROTECT_OPERATIONS', 10);
    }

    // 3. Objetivo de restauración o desactivación
    if (this.invasionCounter % 2 === 1) {
      this.addObjective('REPAIR_DAMAGED_ACCESS', 1);
    } else {
      this.addObjective('DISARM_SABOTAGE_DEVICE', 1);
    }
  }

  private addObjective(
    type: InvasionObjectiveType,
    customTarget?: number
  ): MutableObjective {
    const tmpl = INVASION_OBJECTIVE_TEMPLATES[type];
    const id = `OBJ-${this.invasionCounter}-${type}`;
    const existing = this.objectives.get(id);
    if (existing) return existing;

    const created: MutableObjective = {
      id,
      type,
      title: tmpl.title,
      description: tmpl.description,
      progress: 0,
      target: customTarget ?? tmpl.defaultTargetValue,
      completed: false,
      targetRoomId: tmpl.targetRoomId,
      contributors: new Set<string>(),
      presenceAccumulatorMs: 0,
      rewardGranted: false,
    };
    this.objectives.set(id, created);
    return created;
  }

  private ensureObjectivePresent(type: InvasionObjectiveType): void {
    for (const obj of this.objectives.values()) {
      if (obj.type === type) return;
    }
    this.addObjective(type);
  }

  private advanceObjectivesByType(
    state: ArenaRoomState,
    type: InvasionObjectiveType,
    delta: number,
    contributorId: string
  ): void {
    this.objectives.forEach((obj) => {
      if (obj.type === type && !obj.completed) {
        this.advanceSingleObjective(state, obj, delta, contributorId);
      }
    });
  }

  private advanceSingleObjective(
    state: ArenaRoomState,
    obj: MutableObjective,
    delta: number,
    contributorId: string
  ): void {
    if (obj.completed || delta <= 0) return;
    obj.contributors.add(contributorId);
    obj.progress = Math.min(obj.target, obj.progress + delta);

    this.hooks.onCombatEvent({
      kind: 'INVASION_OBJECTIVE_UPDATED',
      sessionId: contributorId,
      x: STATION_TERMINALS.OPERATIONS_CONSOLE.x,
      y: STATION_TERMINALS.OPERATIONS_CONSOLE.y,
      colorHex: '#22d3ee',
      label: `${obj.title}: ${obj.progress}/${obj.target}`,
    });

    if (obj.progress >= obj.target) {
      obj.completed = true;
      if (!obj.rewardGranted) {
        obj.rewardGranted = true;
        const tmpl = INVASION_OBJECTIVE_TEMPLATES[obj.type];
        // Recompensa cooperativa a todos los jugadores conectados (1 sola vez por objetivo)
        state.players.forEach((p) => {
          if (!p.connected) return;
          this.hooks.grantXp(p, tmpl.rewardXp);
          this.hooks.grantResources(
            p,
            tmpl.rewardModules,
            tmpl.rewardParts,
            `Objetivo: ${obj.title}`
          );
        });
      }

      this.hooks.onCombatEvent({
        kind: 'INVASION_OBJECTIVE_COMPLETED',
        sessionId: contributorId,
        x: STATION_TERMINALS.OPERATIONS_CONSOLE.x,
        y: STATION_TERMINALS.OPERATIONS_CONSOLE.y,
        colorHex: '#34d399',
        label: `OBJETIVO COMPLETADO: ${obj.title}`,
      });
    }

    this.dirtySync = true;
  }

  private stepObjectiveDefensePresence(
    state: ArenaRoomState,
    deltaTimeMs: number
  ): void {
    if (this.phase !== 'INVASION' && this.phase !== 'CONTAINMENT') return;

    this.objectives.forEach((obj) => {
      if (obj.completed || !obj.targetRoomId) return;
      if (
        obj.type !== 'DEFEND_REACTOR' &&
        obj.type !== 'PROTECT_OPERATIONS' &&
        obj.type !== 'SECURE_ARSENAL'
      ) {
        return;
      }

      const defendersInRoom: PlayerSchema[] = [];
      state.players.forEach((p) => {
        if (
          p.connected &&
          !p.isDefeated &&
          !p.economy.pilotIncapacitated &&
          p.controlMode === 'PILOT' &&
          isPointInsideRoom(p.x, p.y, obj.targetRoomId!)
        ) {
          defendersInRoom.push(p);
        }
      });

      if (defendersInRoom.length > 0) {
        // Más defensores aceleran ligeramente la aseguración cooperativa
        const coopMult = Math.min(2.2, 1 + (defendersInRoom.length - 1) * 0.45);
        obj.presenceAccumulatorMs += deltaTimeMs * coopMult;
        if (obj.presenceAccumulatorMs >= 1000) {
          const steps = Math.floor(obj.presenceAccumulatorMs / 1000);
          obj.presenceAccumulatorMs -= steps * 1000;
          defendersInRoom.forEach((p) => {
            const part = this.ensureParticipation(p);
            part.objectivePoints += steps * 5;
            obj.contributors.add(p.sessionId);
          });
          this.advanceSingleObjective(
            state,
            obj,
            steps,
            defendersInRoom[0].sessionId
          );
        }
      }
    });
  }

  private stepActiveSabotages(
    state: ArenaRoomState,
    deltaTimeMs: number
  ): void {
    for (const [id, sab] of Array.from(this.sabotages.entries())) {
      sab.remainingMs = Math.max(0, sab.remainingMs - deltaTimeMs);
      if (sab.remainingMs <= 0) {
        this.resolveSabotageById(state, id, undefined, true);
      }
    }
  }

  private stepSabotageDevices(
    state: ArenaRoomState,
    deltaTimeMs: number
  ): void {
    for (const [id, dev] of Array.from(this.sabotageDevices.entries())) {
      dev.remainingMs = Math.max(0, dev.remainingMs - deltaTimeMs);
      if (dev.remainingMs <= 0) {
        this.sabotageDevices.delete(id);
        this.dirtySync = true;
      }
    }
    void state;
  }

  private stepDamagedSystems(
    state: ArenaRoomState,
    deltaTimeMs: number
  ): void {
    for (const [id, dmg] of Array.from(this.damagedSystems.entries())) {
      dmg.remainingAutoRecoverMs = Math.max(
        0,
        dmg.remainingAutoRecoverMs - deltaTimeMs
      );
      if (dmg.remainingAutoRecoverMs <= 0) {
        this.damagedSystems.delete(id);
        if (dmg.kind === 'DOOR') {
          const locked = new Set(splitCsv(state.stationSystems.lockedDoorsCsv));
          if (locked.delete(dmg.targetId)) {
            state.stationSystems.lockedDoorsCsv = joinCsv(locked);
          }
        } else if (dmg.kind === 'CAMERA') {
          const activeCams = new Set(
            splitCsv(state.stationSystems.activeCamerasCsv)
          );
          activeCams.add(dmg.targetId);
          state.stationSystems.activeCamerasCsv = joinCsv(activeCams);
        }
        this.dirtySync = true;
      }
    }
  }

  private enterRecoveryPhase(
    state: ArenaRoomState,
    wasFailsafe: boolean
  ): void {
    const cfg = INVASION_INTENSITY_CONFIG[this.intensity];
    // Retirar cualquier unidad invasora rezagada para iniciar recuperación limpia
    this.groundEnemySystem?.removeAllInvasionEnemies(state);
    this.breaches.forEach((b) => {
      if (b.status !== 'SEALED') {
        b.status = 'SEALED';
        b.integrityPct = 100;
      }
    });
    this.rebuildOpenBreachCaches();
    this.sabotageDevices.clear();

    this.transitionPhase(state, 'RECOVERY', cfg.recoveryDurationMs);
    state.stationSystems.securityAlarmLevel = 'ADVISORY';
    this.appendStationAlert(
      state,
      'INFO',
      'FASE DE RECUPERACIÓN',
      wasFailsafe
        ? 'Protocolo automático de estabilización activado: sistemas de Aegis-Hex en restauración.'
        : 'Amenaza contenida. Restableciendo sistemas dañados de Aegis-Hex.'
    );
  }

  private completeInvasion(
    state: ArenaRoomState,
    outcome: 'DEFENDED' | 'RECOVERED' | 'ABORTED'
  ): void {
    // Restaurar todos los sabotajes y sistemas dañados restantes (nunca daño permanente)
    for (const sabId of Array.from(this.sabotages.keys())) {
      this.resolveSabotageById(state, sabId, undefined, true);
    }
    this.damagedSystems.clear();
    this.sabotageDevices.clear();
    this.groundEnemySystem?.removeAllInvasionEnemies(state);
    this.restoreAllCamerasAndMedicalPods(state);
    this.enforceMinimumHangarExits(state);

    const cfg = INVASION_INTENSITY_CONFIG[this.intensity];
    this.transitionPhase(state, 'COMPLETED', cfg.completedBannerMs);
    state.stationSystems.securityAlarmLevel = 'NORMAL';

    // Otorgar recompensas finales UNA sola vez por invasionId y por jugador (playerId/sessionId)
    const rewardedSet =
      this.rewardedKeysByInvasion.get(this.invasionId) ?? new Set<string>();
    this.rewardedKeysByInvasion.set(this.invasionId, rewardedSet);

    const completedObjCount = Array.from(this.objectives.values()).filter(
      (o) => o.completed
    ).length;

    state.players.forEach((p) => {
      if (!p.connected) return;
      const stableKey = p.playerId || p.sessionId;
      if (rewardedSet.has(stableKey) || rewardedSet.has(p.sessionId)) {
        return;
      }
      rewardedSet.add(stableKey);
      rewardedSet.add(p.sessionId);

      const part = this.ensureParticipation(p);
      part.rewardClaimed = true;

      const bonusMult = 1 + completedObjCount * 0.12;
      const xp = Math.round(cfg.rewardXp * bonusMult);
      const modules = Math.round(cfg.rewardModules * bonusMult);
      const parts = Math.round(cfg.rewardParts * bonusMult);

      this.hooks.grantXp(p, xp);
      this.hooks.grantResources(
        p,
        modules,
        parts,
        `Defensa de Aegis-Hex (${this.invasionId})`
      );
      this.hooks.onCombatEvent({
        kind: 'INVASION_REWARD_GRANTED',
        sessionId: p.sessionId,
        x: p.x,
        y: p.y,
        amount: xp,
        colorHex: '#34d399',
        label: `DEFENSA COMPLETADA (+${xp} XP · +${modules} Mód · +${parts} Pzs)`,
      });
    });

    this.history.unshift({
      id: `HIST-${this.entitySeq++}`,
      invasionId: this.invasionId,
      phase: 'COMPLETED',
      intensity: this.intensity,
      outcome,
      invadersDefeated: state.invasion.invadersDefeated,
      objectivesCompleted: completedObjCount,
      timestampMs: Date.now(),
    });
    if (this.history.length > 8) {
      this.history.length = 8;
    }

    this.appendStationAlert(
      state,
      'INFO',
      'INVASIÓN REPELIDA',
      `Aegis-Hex asegurada (${state.invasion.invadersDefeated} invasores neutralizados, ${completedObjCount} objetivos completados).`
    );

    const completedParticipants = new Set<string>();
    this.participationByPlayerKey.forEach((p) => {
      if (
        p.objectivePoints > 0 ||
        p.invadersDefeated > 0 ||
        p.repairsCompleted > 0 ||
        p.sabotagesResolved > 0
      ) {
        completedParticipants.add(p.playerId);
      }
    });
    if (completedParticipants.size > 0) {
      this.hooks.onInvasionCompleted?.(
        state,
        this.intensity,
        outcome === 'DEFENDED',
        completedParticipants
      );
    }

    this.dirtySync = true;
    this.syncSchema(state);
  }

  private returnToStandby(state: ArenaRoomState): void {
    const cfg = INVASION_INTENSITY_CONFIG[this.intensity];
    const span = Math.max(1000, cfg.cooldownMaxMs - cfg.cooldownMinMs);
    const jitter = ((this.invasionCounter * 7919) % span);
    this.phase = 'STANDBY';
    this.phaseRemainingMs = 0;
    this.nextInvasionCooldownMs = cfg.cooldownMinMs + jitter;
    this.breaches.clear();
    this.rebuildOpenBreachCaches();
    this.sabotages.clear();
    this.damagedSystems.clear();
    this.objectives.clear();
    this.sabotageDevices.clear();
    this.dirtySync = true;
    this.syncSchema(state);
  }

  private revertSabotageEffects(
    state: ArenaRoomState,
    sab: MutableSabotage
  ): void {
    if (sab.type === 'REACTOR_PARTIAL_FAILURE') {
      state.stationSystems.reactorTemperatureC = Math.max(
        STATION_REACTOR_CONFIG.ambientTemperatureC,
        Math.round((state.stationSystems.reactorTemperatureC - 26) * 10) / 10
      );
      if (state.stationSystems.reactorTemperatureC < STATION_REACTOR_CONFIG.elevatedThresholdC) {
        state.stationSystems.reactorStatus = 'NOMINAL';
      }
    } else if (sab.type === 'DOORS_LOCKED') {
      const locked = new Set(splitCsv(state.stationSystems.lockedDoorsCsv));
      sab.affectedTargetIds.forEach((doorId) => locked.delete(doorId));
      state.stationSystems.lockedDoorsCsv = joinCsv(locked);
      this.enforceMinimumHangarExits(state);
    } else if (sab.type === 'CAMERAS_DISABLED') {
      const activeCams = new Set(splitCsv(state.stationSystems.activeCamerasCsv));
      sab.affectedTargetIds.forEach((camId) => activeCams.add(camId));
      state.stationSystems.activeCamerasCsv = joinCsv(activeCams);
    } else if (sab.type === 'TURRETS_OFFLINE') {
      const prev = sab.previousTurretStates ?? {};
      const nextEntries = STATION_INTERIOR_TURRETS.map((t) => {
        const restored = prev[t.id] || 'STANDBY';
        return `${t.id}:${restored === 'OFFLINE' ? 'STANDBY' : restored}`;
      });
      state.stationSystems.turretStatesCsv = nextEntries.join(',');
    } else if (sab.type === 'MEDICAL_SUPPORT_FAILURE') {
      const podTokens = splitCsv(state.stationSystems.medicalPodsCsv);
      const restored = podTokens.map((tok) => {
        const [podId, status, occupant] = tok.split(':');
        if (
          sab.affectedTargetIds.includes(podId) &&
          status === 'OUT_OF_SERVICE'
        ) {
          return `${podId}:AVAILABLE:`;
        }
        return `${podId}:${status}:${occupant ?? ''}`;
      });
      state.stationSystems.medicalPodsCsv = restored.join(',');
    }
  }

  private restoreAllCamerasAndMedicalPods(state: ArenaRoomState): void {
    const activeCams = new Set(splitCsv(state.stationSystems.activeCamerasCsv));
    STATION_SECURITY_CAMERAS.forEach((c) => activeCams.add(c.id));
    state.stationSystems.activeCamerasCsv = joinCsv(activeCams);

    const podTokens = splitCsv(state.stationSystems.medicalPodsCsv);
    const fixedPods = podTokens.map((tok) => {
      const [podId, status, occupant] = tok.split(':');
      if (status === 'OUT_OF_SERVICE') {
        return `${podId}:AVAILABLE:`;
      }
      return `${podId}:${status}:${occupant ?? ''}`;
    });
    if (fixedPods.length === STATION_MEDICAL_PODS.length) {
      state.stationSystems.medicalPodsCsv = fixedPods.join(',');
    }
  }

  /**
   * Regla inviolable: SIEMPRE mantener al menos 2 salidas transitables del Hangar Principal
   * y plena conectividad de evacuación en Aegis-Hex.
   */
  public enforceMinimumHangarExits(state: ArenaRoomState): void {
    const locked = new Set(splitCsv(state.stationSystems.lockedDoorsCsv));
    let check = verifyStationEvacuationConnectivity(locked);

    if (
      check.unlockedHangarExitDoorsCount >=
        INVASION_SAFETY_RULES.minHangarPassableExits &&
      check.allRoomsCanEvacuateToHangar
    ) {
      return;
    }

    // Desbloquear salidas del Hangar primero hasta cumplir >= 2
    for (const hangarDoorId of HANGAR_EXIT_DOOR_IDS) {
      if (locked.delete(hangarDoorId)) {
        check = verifyStationEvacuationConnectivity(locked);
        if (
          check.unlockedHangarExitDoorsCount >=
            INVASION_SAFETY_RULES.minHangarPassableExits &&
          check.allRoomsCanEvacuateToHangar
        ) {
          break;
        }
      }
    }

    // Si aún faltara conectividad en algún sector, limpiar bloqueos adicionales
    if (!check.allRoomsCanEvacuateToHangar) {
      for (const doorId of Array.from(locked)) {
        locked.delete(doorId);
        check = verifyStationEvacuationConnectivity(locked);
        if (check.allRoomsCanEvacuateToHangar) break;
      }
    }

    state.stationSystems.lockedDoorsCsv = joinCsv(locked);
  }

  private registerDamagedSystem(
    state: ArenaRoomState,
    kind: DamagedSystemKind,
    targetId: string,
    label: string,
    roomId: string,
    x: number,
    y: number
  ): void {
    for (const existing of this.damagedSystems.values()) {
      if (existing.targetId === targetId && existing.kind === kind) {
        existing.integrityPct = Math.max(15, existing.integrityPct - 20);
        return;
      }
    }
    const costSpec = INFRASTRUCTURE_REPAIR_COSTS[kind];
    const id = `DMG-${this.entitySeq++}`;
    this.damagedSystems.set(id, {
      id,
      kind,
      targetId,
      label,
      roomId,
      x: Math.round(x),
      y: Math.round(y),
      integrityPct: 45,
      remainingAutoRecoverMs: costSpec.autoRecoverMs,
      repairParts: costSpec.parts,
      repairModules: costSpec.modules,
    });

    this.hooks.onCombatEvent({
      kind: 'INVASION_FACILITY_DAMAGED',
      sessionId: '',
      x,
      y,
      colorHex: '#fb923c',
      label: `DAÑO TEMPORAL: ${label}`,
    });
    this.dirtySync = true;
    void state;
  }

  private updateBreachWarningTimers(deltaTimeMs: number): void {
    this.breaches.forEach((b) => {
      if (b.status === 'WARNING') {
        b.warningRemainingMs = Math.max(0, b.warningRemainingMs - deltaTimeMs);
      }
    });
  }

  private pickNextSabotageType(): SabotageEmergencyType {
    for (let i = 0; i < SABOTAGE_EMERGENCY_TYPES.length; i += 1) {
      const candidate =
        SABOTAGE_EMERGENCY_TYPES[
          (this.sabotageCursor + i) % SABOTAGE_EMERGENCY_TYPES.length
        ];
      const alreadyActive = Array.from(this.sabotages.values()).some(
        (s) => s.type === candidate
      );
      if (!alreadyActive) {
        this.sabotageCursor =
          (this.sabotageCursor + i + 1) % SABOTAGE_EMERGENCY_TYPES.length;
        return candidate;
      }
    }
    const fallback =
      SABOTAGE_EMERGENCY_TYPES[
        this.sabotageCursor % SABOTAGE_EMERGENCY_TYPES.length
      ];
    this.sabotageCursor =
      (this.sabotageCursor + 1) % SABOTAGE_EMERGENCY_TYPES.length;
    return fallback;
  }

  private ensureParticipation(player: PlayerSchema): MutableParticipation {
    const key = player.playerId || player.sessionId;
    let existing = this.participationByPlayerKey.get(key);
    if (!existing) {
      existing = {
        sessionId: player.sessionId,
        playerId: key,
        name: player.name,
        invadersDefeated: 0,
        repairsCompleted: 0,
        sabotagesResolved: 0,
        objectivePoints: 0,
        rewardClaimed: false,
      };
      this.participationByPlayerKey.set(key, existing);
    } else {
      existing.sessionId = player.sessionId;
      existing.name = player.name;
    }
    return existing;
  }

  private computeCurrentDifficulty(state: ArenaRoomState) {
    let connected = 0;
    let levelSum = 0;
    state.players.forEach((p) => {
      if (p.connected) {
        connected += 1;
        levelSum += Math.max(1, p.level);
      }
    });
    const avgLevel = connected > 0 ? levelSum / connected : 1;
    return computeInvasionDifficultyScaling({
      connectedPlayerCount: Math.max(1, connected),
      averagePlayerLevel: avgLevel,
      intensity: this.intensity,
      elapsedInvasionMs: this.invasionElapsedMs,
      damagedSystemsCount: this.damagedSystems.size,
    });
  }

  private isTooCloseToAnyPilot(
    state: ArenaRoomState,
    x: number,
    y: number,
    minDistPx: number
  ): boolean {
    let tooClose = false;
    state.players.forEach((p) => {
      if (!p.connected || p.controlMode !== 'PILOT') return;
      if (isPilotInGroundProtectedZone(p)) return;
      if (distanceBetween(x, y, p.x, p.y) < minDistPx) {
        tooClose = true;
      }
    });
    return tooClose;
  }

  private countConnectedPlayers(state: ArenaRoomState): number {
    let count = 0;
    state.players.forEach((p) => {
      if (p.connected) count += 1;
    });
    return count;
  }

  private appendStationAlert(
    state: ArenaRoomState,
    severity: 'INFO' | 'WARNING' | 'CRITICAL',
    title: string,
    detail: string
  ): void {
    let existing: Array<{
      id: string;
      severity: string;
      title: string;
      detail: string;
      timestampMs: number;
    }> = [];
    try {
      const parsed = JSON.parse(state.stationSystems.stationAlertsJson || '[]');
      if (Array.isArray(parsed)) existing = parsed;
    } catch {
      existing = [];
    }
    existing.unshift({
      id: `INV-ALR-${this.entitySeq++}`,
      severity,
      title,
      detail,
      timestampMs: Date.now(),
    });
    if (existing.length > 10) existing.length = 10;
    state.stationSystems.stationAlertsJson = JSON.stringify(existing);
  }

  private toSabotageSnapshot(sab: MutableSabotage): InvasionSabotageSnapshot {
    return {
      id: sab.id,
      type: sab.type,
      name: sab.name,
      severity: sab.severity,
      affectedRoomId: sab.affectedRoomId,
      terminalId: sab.terminalId,
      remainingMs: Math.max(0, Math.round(sab.remainingMs)),
      maxDurationMs: sab.maxDurationMs,
      repairParts: sab.repairParts,
      repairModules: sab.repairModules,
      affectedTargetIds: [...sab.affectedTargetIds],
    };
  }

  public syncSchema(state: ArenaRoomState): void {
    const inv = state.invasion;
    inv.invasionId = this.invasionId;
    inv.phase = this.phase;
    inv.intensity = this.intensity;
    inv.phaseRemainingMs = Math.max(0, Math.round(this.phaseRemainingMs));
    inv.nextInvasionCooldownMs = Math.max(
      0,
      Math.round(this.nextInvasionCooldownMs)
    );

    const aliveInvaders =
      this.groundEnemySystem?.getActiveInvasionEnemyCount(state) ?? 0;
    inv.invadersRemaining = aliveInvaders;

    // Nivel de amenaza 0..100
    let threat = 0;
    if (this.phase === 'ALERT') threat = 25;
    else if (this.phase === 'PREPARATION') threat = 45;
    else if (this.phase === 'BREACH') threat = 70;
    else if (this.phase === 'INVASION') {
      threat = Math.min(
        100,
        55 + aliveInvaders * 5 + this.sabotages.size * 12 + this.damagedSystems.size * 5
      );
    } else if (this.phase === 'CONTAINMENT') {
      threat = Math.min(85, 25 + aliveInvaders * 8 + this.sabotages.size * 10);
    } else if (this.phase === 'RECOVERY') {
      threat = Math.min(40, 10 + this.damagedSystems.size * 8);
    } else {
      threat = 0;
    }
    inv.threatLevel = Math.max(0, Math.min(100, Math.round(threat)));

    const firstBreach = Array.from(this.breaches.values())[0];
    inv.activeSectorId = firstBreach?.sectorId ?? '';
    inv.activeSectorLabel =
      this.phase === 'STANDBY'
        ? 'Estación en Calma'
        : firstBreach?.label ?? 'Perímetro de Aegis-Hex';

    inv.lightingBlackoutActive = Array.from(this.sabotages.values()).some(
      (s) => s.type === 'LIGHTING_BLACKOUT'
    );
    inv.commsBlackoutActive = Array.from(this.sabotages.values()).some(
      (s) => s.type === 'COMMS_BLACKOUT'
    );
    inv.medicalSupportDegraded = Array.from(this.sabotages.values()).some(
      (s) => s.type === 'MEDICAL_SUPPORT_FAILURE'
    );
    inv.securityBarriersCompromised = Array.from(this.sabotages.values()).some(
      (s) => s.type === 'SECURITY_BARRIERS_COMPROMISED'
    );

    const breachesOut: InvasionBreachSnapshot[] = Array.from(
      this.breaches.values()
    ).map((b) => ({
      id: b.id,
      pointId: b.pointId,
      code: b.code,
      label: b.label,
      sectorId: b.sectorId,
      x: Math.round(b.x),
      y: Math.round(b.y),
      status: b.status,
      warningRemainingMs: Math.max(0, Math.round(b.warningRemainingMs)),
      integrityPct: Math.round(b.integrityPct),
      spawnedCount: b.spawnedCount,
    }));
    inv.breachesJson = JSON.stringify(breachesOut);

    const sabotagesOut: InvasionSabotageSnapshot[] = Array.from(
      this.sabotages.values()
    ).map((s) => this.toSabotageSnapshot(s));
    inv.sabotagesJson = JSON.stringify(sabotagesOut);

    const damagedOut: InvasionDamagedSystemSnapshot[] = Array.from(
      this.damagedSystems.values()
    ).map((d) => ({
      id: d.id,
      kind: d.kind,
      targetId: d.targetId,
      label: d.label,
      roomId: d.roomId,
      x: d.x,
      y: d.y,
      integrityPct: Math.round(d.integrityPct),
      remainingAutoRecoverMs: Math.max(0, Math.round(d.remainingAutoRecoverMs)),
      repairParts: d.repairParts,
      repairModules: d.repairModules,
    }));
    inv.damagedSystemsJson = JSON.stringify(damagedOut);

    const objectivesOut: InvasionObjectiveSnapshot[] = Array.from(
      this.objectives.values()
    ).map((o) => ({
      id: o.id,
      type: o.type,
      title: o.title,
      description: o.description,
      progress: o.progress,
      target: o.target,
      completed: o.completed,
      targetRoomId: o.targetRoomId,
      contributorsCount: o.contributors.size,
    }));
    inv.objectivesJson = JSON.stringify(objectivesOut);

    const devicesOut: InvasionSabotageDeviceSnapshot[] = Array.from(
      this.sabotageDevices.values()
    ).map((dev) => ({
      id: dev.id,
      sabotageType: dev.sabotageType,
      label: dev.label,
      roomId: dev.roomId,
      x: Math.round(dev.x),
      y: Math.round(dev.y),
      disarmProgressPct: Math.round(dev.disarmProgressPct),
      remainingMs: Math.max(0, Math.round(dev.remainingMs)),
      active: dev.active,
    }));
    inv.sabotageDevicesJson = JSON.stringify(devicesOut);

    const partOut: InvasionPlayerParticipationSnapshot[] = Array.from(
      this.participationByPlayerKey.values()
    ).map((p) => ({
      sessionId: p.sessionId,
      playerId: p.playerId,
      name: p.name,
      invadersDefeated: p.invadersDefeated,
      repairsCompleted: p.repairsCompleted,
      sabotagesResolved: p.sabotagesResolved,
      objectivePoints: p.objectivePoints,
      rewardClaimed: p.rewardClaimed,
    }));
    inv.participationJson = JSON.stringify(partOut);
    inv.invasionHistoryJson = JSON.stringify(this.history);
  }
}
