import {
  classifyThreatOnStationRadar,
  DEFAULT_AVAILABLE_LAB_SAMPLE_IDS,
  findAnomalySignalById,
  findCoopProjectById,
  findHostDirectiveById,
  findLabSampleById,
  findResearchNodeById,
  findScanSectorById,
  findStationMissionById,
  findTacticalPingById,
  isValidCoopResearchProjectId,
  isValidStationMissionId,
  STATION_COOP_PROJECTS_CATALOG,
  STATION_COMMUNICATIONS_CONFIG,
  STATION_MISSIONS_CATALOG,
  STATION_TERMINALS,
  type CommsHistoryEventEntry,
  type CoopResearchProjectId,
  type LabDiscoveryLogEntry,
  type LabSampleId,
  type OperationsHistoryEntry,
  type ResearchNodeId,
  type StationAlertEntry,
  type StationMissionId,
  type StationMissionStatus,
  type StationTerminalId,
} from '../../shared/config/SpaceStationConfig';
import {
  type CommunicationsActionPayload,
  type LaboratoryActionPayload,
  type OnlineActionFeedbackPayload,
  type OnlineCombatEventInput,
  type OperationsActionPayload,
} from '../../shared/protocol/GameProtocol';
import {
  type EnemyArchetypeId,
  type PolygonType,
} from '../../shared/types/SimulationTypes';
import {
  type ArenaRoomState,
  type PlayerSchema,
} from '../schema/ArenaRoomState';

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

function parseJsonArray<T>(raw: string): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function parseMissionProgressMap(raw: string): Record<string, number> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      const clean: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          clean[k] = Math.max(0, Math.floor(v));
        }
      }
      return clean;
    }
  } catch {
    // ignore malformed json
  }
  return {};
}

export interface Stage44HostCallbacks {
  readonly isPlayerNearStationTerminal: (
    player: PlayerSchema,
    terminalId: StationTerminalId
  ) => boolean;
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
}

/**
 * Motor autoritativo del servidor para la Etapa 4.4 de Aegis-Hex:
 *  - A. Laboratorio (`LABORATORY_CONSOLE`)
 *  - B. Comunicaciones (`COMMUNICATIONS_CONSOLE`)
 *  - C. Centro de Operaciones (`OPERATIONS_CONSOLE`)
 */
export class ServerStage44Systems {
  private readonly callbacks: Stage44HostCallbacks;
  private readonly researchPreciseProgressBySession = new Map<string, number>();
  private readonly lastTacticalPingAtBySession = new Map<string, number>();
  private eventCounter: number = 0;
  private lastObservedReactorStatus: string = 'NOMINAL';
  private lastObservedAlarmLevel: string = 'NORMAL';

  constructor(callbacks: Stage44HostCallbacks) {
    this.callbacks = callbacks;
  }

  public registerPlayer(player: PlayerSchema): void {
    const existingAvailable = splitCsv(player.economy.availableLabSamplesCsv);
    const mergedSamples = new Set<string>([
      ...DEFAULT_AVAILABLE_LAB_SAMPLE_IDS,
      ...existingAvailable,
    ]);
    player.economy.availableLabSamplesCsv = joinCsv(mergedSamples);

    if (!player.economy.individualMissionProgressJson) {
      player.economy.individualMissionProgressJson = '{}';
    }
    this.researchPreciseProgressBySession.set(
      player.sessionId,
      player.economy.activeResearchProgressPct || 0
    );
  }

  public removePlayer(sessionId: string): void {
    this.researchPreciseProgressBySession.delete(sessionId);
    this.lastTacticalPingAtBySession.delete(sessionId);
  }

  public clear(): void {
    this.researchPreciseProgressBySession.clear();
    this.lastTacticalPingAtBySession.clear();
    this.eventCounter = 0;
    this.lastObservedReactorStatus = 'NOMINAL';
    this.lastObservedAlarmLevel = 'NORMAL';
  }

  /**
   * Desbloquea automáticamente muestras en el inventario del piloto cuando destruye polígonos.
   */
  public onPolygonDestroyedByPlayer(
    player: PlayerSchema,
    polygonType: PolygonType
  ): void {
    const sampleId: LabSampleId =
      polygonType === 'PENTAGON'
        ? 'SMP-POLY-PENTAGON'
        : polygonType === 'TRIANGLE'
          ? 'SMP-POLY-TRIANGLE'
          : 'SMP-POLY-SQUARE';
    this.unlockSampleForPlayer(player, sampleId);
  }

  /**
   * Desbloquea automáticamente muestras en el inventario del piloto cuando derrota enemigos.
   */
  public onEnemyDefeatedByPlayer(
    player: PlayerSchema,
    archetypeId: EnemyArchetypeId
  ): void {
    const idStr = String(archetypeId);
    let sampleId: LabSampleId = 'SMP-ENM-SCOUT';
    if (idStr.includes('BULWARK') || idStr.includes('GUARDIAN') || idStr.includes('FORTRESS')) {
      sampleId = 'SMP-ENM-BULWARK';
    } else if (idStr.includes('STRIKER') || idStr.includes('INTERCEPTOR') || idStr.includes('ARTILLERY')) {
      sampleId = 'SMP-ENM-STRIKER';
    }
    this.unlockSampleForPlayer(player, sampleId);
  }

  public unlockSampleForPlayer(
    player: PlayerSchema,
    sampleId: LabSampleId
  ): boolean {
    const available = new Set(splitCsv(player.economy.availableLabSamplesCsv));
    const analyzed = new Set(splitCsv(player.economy.analyzedLabSamplesCsv));
    if (available.has(sampleId) || analyzed.has(sampleId)) {
      return false;
    }
    available.add(sampleId);
    player.economy.availableLabSamplesCsv = joinCsv(available);
    return true;
  }

  /**
   * Simulación continua por tick (20 Hz):
   *  - Reduce tiempos de reutilización y duración de barrido activo en Comunicaciones.
   *  - Avanza progresivamente las investigaciones individuales en curso en el Laboratorio.
   *  - Sincroniza alertas de cambios del Reactor y alarmas de Seguridad sin duplicar eventos.
   */
  public stepStage44Systems(state: ArenaRoomState, deltaTimeMs: number): void {
    if (!state.stationLayoutActive || deltaTimeMs <= 0) {
      return;
    }

    const sys = state.stationSystems;

    // 1. Temporizadores de Comunicaciones
    if (sys.commsScanBoostRemainingMs > 0) {
      sys.commsScanBoostRemainingMs = Math.max(
        0,
        Math.round(sys.commsScanBoostRemainingMs - deltaTimeMs)
      );
    }
    if (sys.commsSectorScanCooldownMs > 0) {
      sys.commsSectorScanCooldownMs = Math.max(
        0,
        Math.round(sys.commsSectorScanCooldownMs - deltaTimeMs)
      );
    }
    if (sys.commsAnomalyScanCooldownMs > 0) {
      sys.commsAnomalyScanCooldownMs = Math.max(
        0,
        Math.round(sys.commsAnomalyScanCooldownMs - deltaTimeMs)
      );
    }

    // 2. Alertas automáticas deduplicadas por cambios de estado en Reactor o Seguridad
    if (sys.reactorStatus !== this.lastObservedReactorStatus) {
      const prevStatus = this.lastObservedReactorStatus;
      this.lastObservedReactorStatus = sys.reactorStatus;
      if (sys.reactorStatus === 'CRITICAL' || sys.reactorStatus === 'SAFE_MODE') {
        this.pushStationAlert(state, {
          dedupeKey: `reactor-status:${sys.reactorStatus}:${Math.round(sys.reactorTemperatureC)}`,
          severity: 'CRITICAL',
          category: 'REACTOR',
          title: `Alerta de Reactor: ${sys.reactorStatus}`,
          detail: `Núcleo térmico a ${sys.reactorTemperatureC}°C (estado anterior: ${prevStatus}).`,
        });
      } else if (sys.reactorStatus === 'OVERDRIVE' || sys.reactorStatus === 'ELEVATED') {
        this.pushStationAlert(state, {
          dedupeKey: `reactor-status:${sys.reactorStatus}`,
          severity: 'WARNING',
          category: 'REACTOR',
          title: `Aviso de Reactor: ${sys.reactorStatus}`,
          detail: `Capacidad ${sys.reactorCapacityMw} MW · Temperatura ${sys.reactorTemperatureC}°C.`,
        });
      }
    }

    if (sys.securityAlarmLevel !== this.lastObservedAlarmLevel) {
      this.lastObservedAlarmLevel = sys.securityAlarmLevel;
      this.pushStationAlert(state, {
        dedupeKey: `security-alarm:${sys.securityAlarmLevel}`,
        severity:
          sys.securityAlarmLevel === 'RED_ALERT'
            ? 'CRITICAL'
            : sys.securityAlarmLevel === 'ADVISORY'
              ? 'WARNING'
              : 'INFO',
        category: 'SECURITY',
        title: `Nivel de Alarma de Seguridad: ${sys.securityAlarmLevel}`,
        detail: `Estado de alerta general actualizado en el Sistema de Seguridad.`,
      });
    }

    // 3. Avance continuo de investigaciones individuales activas por jugador
    const dtSec = deltaTimeMs / 1000;
    state.players.forEach((player) => {
      const activeResId = player.economy.activeResearchId as ResearchNodeId | '';
      if (!activeResId) return;

      const nodeSpec = findResearchNodeById(activeResId);
      if (!nodeSpec) {
        player.economy.activeResearchId = '';
        player.economy.activeResearchProgressPct = 0;
        return;
      }

      const prevPrecise =
        this.researchPreciseProgressBySession.get(player.sessionId) ??
        player.economy.activeResearchProgressPct;
      const ratePctPerSec = 100 / Math.max(1, nodeSpec.durationSec);
      const nextPrecise = Math.min(100, prevPrecise + ratePctPerSec * dtSec);
      this.researchPreciseProgressBySession.set(player.sessionId, nextPrecise);
      player.economy.activeResearchProgressPct = Math.min(
        100,
        Math.round(nextPrecise)
      );

      if (player.economy.activeResearchProgressPct >= 100) {
        this.completeIndividualResearchForPlayer(state, player, nodeSpec.id);
      }
    });
  }

  // ==========================================================================
  // A. LABORATORIO — ACCIONES AUTORITATIVAS
  // ==========================================================================

  public executeLaboratoryAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: LaboratoryActionPayload
  ): boolean {
    if (!state.stationLayoutActive || player.isDefeated) {
      return false;
    }

    if (player.controlMode !== 'PILOT') {
      this.callbacks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Debes desembarcar como piloto a pie para operar la Terminal del Laboratorio.',
      });
      return false;
    }

    if (!this.callbacks.isPlayerNearStationTerminal(player, 'LABORATORY_CONSOLE')) {
      this.callbacks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Acércate a la Terminal Científica del Laboratorio para analizar muestras e investigar.',
      });
      return false;
    }

    const availableSamples = new Set<string>([
      ...DEFAULT_AVAILABLE_LAB_SAMPLE_IDS,
      ...splitCsv(player.economy.availableLabSamplesCsv),
    ]);
    const analyzedSamples = new Set<string>(
      splitCsv(player.economy.analyzedLabSamplesCsv)
    );

    if (payload.action === 'SYNTHESIZE_SAMPLE') {
      const sampleSpec = findLabSampleById(payload.sampleId);
      if (!sampleSpec) {
        return false;
      }

      if (analyzedSamples.has(sampleSpec.id)) {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `La muestra ${sampleSpec.name} ya fue analizada anteriormente.`,
        });
        return false;
      }

      if (availableSamples.has(sampleSpec.id)) {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `La muestra ${sampleSpec.name} ya está disponible en tu catálogo para ser analizada.`,
        });
        return false;
      }

      const cost = sampleSpec.fieldSynthesisCost;
      if (
        player.economy.parts < cost.parts ||
        player.economy.modules < cost.modules
      ) {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Recursos insuficientes para sintetizar ${sampleSpec.name} (requiere ${cost.parts} Piezas y ${cost.modules} Módulos).`,
        });
        return false;
      }

      player.economy.parts -= cost.parts;
      player.economy.modules -= cost.modules;
      player.economy.totalPartsSpent += cost.parts;
      player.economy.totalModulesSpent += cost.modules;

      availableSamples.add(sampleSpec.id);
      player.economy.availableLabSamplesCsv = joinCsv(availableSamples);

      this.callbacks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Muestra ${sampleSpec.name} (${sampleSpec.code}) registrada y lista para análisis.`,
      });
      return true;
    }

    if (payload.action === 'ANALYZE_SAMPLE') {
      const sampleSpec = findLabSampleById(payload.sampleId);
      if (!sampleSpec) {
        return false;
      }

      if (analyzedSamples.has(sampleSpec.id)) {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `La muestra ${sampleSpec.name} ya fue analizada. No se permiten análisis duplicados.`,
        });
        return false;
      }

      if (!availableSamples.has(sampleSpec.id)) {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `No dispones de la muestra ${sampleSpec.name}. Recupérala en el campo, mediante escaneo o sintetízala primero.`,
        });
        return false;
      }

      analyzedSamples.add(sampleSpec.id);
      player.economy.analyzedLabSamplesCsv = joinCsv(analyzedSamples);
      player.economy.availableLabSamplesCsv = joinCsv(availableSamples);

      this.callbacks.grantResources(
        player,
        sampleSpec.analysisReward.modules,
        sampleSpec.analysisReward.parts,
        `Análisis: ${sampleSpec.code}`
      );

      this.appendLabDiscoveryLog(state, {
        actorName: player.name,
        kind: 'SAMPLE_ANALYSIS',
        targetId: sampleSpec.id,
        title: sampleSpec.analysisReward.discoveryTitle,
        summary: `${sampleSpec.name}: ${sampleSpec.analysisReward.discoverySummary}`,
      });

      this.recordOperationalMilestoneForPlayer(state, player, 'SCIENCE');

      this.callbacks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Muestra ${sampleSpec.name} analizada (+${sampleSpec.analysisReward.parts} Piezas, +${sampleSpec.analysisReward.modules} Módulos). Descubrimiento registrado.`,
      });

      this.callbacks.onCombatEvent({
        kind: 'STATION_USED',
        sessionId: player.sessionId,
        x: STATION_TERMINALS.LABORATORY_CONSOLE.x,
        y: STATION_TERMINALS.LABORATORY_CONSOLE.y,
        stationKind: 'SKILL_MACHINE',
        radiusPx: 92,
        colorHex: sampleSpec.accentColorHex,
        label: `${sampleSpec.code} ANALIZADA`,
      });
      return true;
    }

    if (payload.action === 'START_RESEARCH') {
      const nodeSpec = findResearchNodeById(payload.researchId);
      if (!nodeSpec) {
        return false;
      }

      const completedSet = new Set<string>(
        splitCsv(player.economy.completedResearchIdsCsv)
      );
      if (completedSet.has(nodeSpec.id)) {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `La investigación ${nodeSpec.name} ya fue completada.`,
        });
        return false;
      }

      if (player.economy.activeResearchId === nodeSpec.id) {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `La investigación ${nodeSpec.name} ya se encuentra en curso (${player.economy.activeResearchProgressPct}%).`,
        });
        return false;
      }

      for (const reqSampleId of nodeSpec.requiredAnalyzedSampleIds) {
        if (!analyzedSamples.has(reqSampleId)) {
          const reqSample = findLabSampleById(reqSampleId);
          this.callbacks.onActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message: `Requisito pendiente: debes analizar primero la muestra ${reqSample?.name ?? reqSampleId}.`,
          });
          return false;
        }
      }

      for (const prereqId of nodeSpec.prerequisiteResearchIds) {
        if (!completedSet.has(prereqId)) {
          const prereqNode = findResearchNodeById(prereqId);
          this.callbacks.onActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message: `Requisito pendiente: debes completar primero la investigación ${prereqNode?.name ?? prereqId}.`,
          });
          return false;
        }
      }

      if (
        player.economy.parts < nodeSpec.cost.parts ||
        player.economy.modules < nodeSpec.cost.modules
      ) {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Recursos insuficientes para iniciar ${nodeSpec.name} (requiere ${nodeSpec.cost.parts} Piezas y ${nodeSpec.cost.modules} Módulos).`,
        });
        return false;
      }

      player.economy.parts -= nodeSpec.cost.parts;
      player.economy.modules -= nodeSpec.cost.modules;
      player.economy.totalPartsSpent += nodeSpec.cost.parts;
      player.economy.totalModulesSpent += nodeSpec.cost.modules;

      player.economy.activeResearchId = nodeSpec.id;
      player.economy.activeResearchProgressPct = 50;
      this.researchPreciseProgressBySession.set(player.sessionId, 50);

      this.recordOperationalMilestoneForPlayer(state, player, 'SCIENCE');

      this.callbacks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Investigación ${nodeSpec.name} iniciada (50% completado · pulsa Completar Fase o espera su síntesis automática).`,
      });
      return true;
    }

    if (payload.action === 'ADVANCE_RESEARCH') {
      const nodeSpec = findResearchNodeById(payload.researchId);
      if (!nodeSpec) {
        return false;
      }

      const completedSet = new Set<string>(
        splitCsv(player.economy.completedResearchIdsCsv)
      );
      if (completedSet.has(nodeSpec.id)) {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `La investigación ${nodeSpec.name} ya se encuentra completada.`,
        });
        return false;
      }

      if (player.economy.activeResearchId !== nodeSpec.id) {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Debes iniciar primero la investigación ${nodeSpec.name} antes de completarla.`,
        });
        return false;
      }

      this.completeIndividualResearchForPlayer(state, player, nodeSpec.id);
      this.callbacks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Investigación completada: ${nodeSpec.rewardTitle}.`,
      });
      return true;
    }

    if (payload.action === 'CONTRIBUTE_COOP_PROJECT') {
      const projSpec = findCoopProjectById(payload.coopProjectId);
      if (!projSpec) {
        return false;
      }

      const coopMap = this.parseCoopProjectsProgressMap(
        state.stationSystems.coopProjectsProgressCsv
      );
      const currentSteps = coopMap.get(projSpec.id) ?? 0;
      if (currentSteps >= projSpec.requiredSteps) {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `El proyecto cooperativo ${projSpec.name} ya está completado al 100%.`,
        });
        return false;
      }

      const cost = projSpec.stepContributionCost;
      if (
        player.economy.parts < cost.parts ||
        player.economy.modules < cost.modules
      ) {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Recursos insuficientes para contribuir a ${projSpec.name} (requiere ${cost.parts} Piezas y ${cost.modules} Módulos).`,
        });
        return false;
      }

      player.economy.parts -= cost.parts;
      player.economy.modules -= cost.modules;
      player.economy.totalPartsSpent += cost.parts;
      player.economy.totalModulesSpent += cost.modules;

      const nextSteps = Math.min(projSpec.requiredSteps, currentSteps + 1);
      coopMap.set(projSpec.id, nextSteps);
      state.stationSystems.coopProjectsProgressCsv =
        this.serializeCoopProjectsProgressMap(coopMap);

      this.appendOperationsHistory(state, {
        actorName: player.name,
        category: 'COOP_CONTRIBUTION',
        targetId: projSpec.id,
        title: `Contribución Cooperativa: ${projSpec.code}`,
        summary: `${player.name} aportó recursos a ${projSpec.name} (${nextSteps}/${projSpec.requiredSteps}).`,
      });

      this.recordOperationalMilestoneForPlayer(state, player, 'SCIENCE');

      if (nextSteps >= projSpec.requiredSteps) {
        this.appendLabDiscoveryLog(state, {
          actorName: player.name,
          kind: 'COOP_PROJECT',
          targetId: projSpec.id,
          title: projSpec.completionUnlockTitle,
          summary: projSpec.completionSummary,
        });
        this.pushStationAlert(state, {
          dedupeKey: `coop-project-complete:${projSpec.id}`,
          severity: 'INFO',
          category: 'LABORATORY',
          title: `Proyecto Cooperativo Completado: ${projSpec.code}`,
          detail: `${projSpec.completionUnlockTitle} desbloqueado para toda la sala.`,
        });
      }

      this.callbacks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message:
          nextSteps >= projSpec.requiredSteps
            ? `¡Proyecto cooperativo ${projSpec.name} completado (${nextSteps}/${projSpec.requiredSteps})!`
            : `Contribución registrada en ${projSpec.name} (${nextSteps}/${projSpec.requiredSteps}).`,
      });

      this.callbacks.onCombatEvent({
        kind: 'STATION_USED',
        sessionId: player.sessionId,
        x: STATION_TERMINALS.LABORATORY_CONSOLE.x,
        y: STATION_TERMINALS.LABORATORY_CONSOLE.y,
        stationKind: 'SKILL_MACHINE',
        radiusPx: 98,
        colorHex: projSpec.accentColorHex,
        label: `${projSpec.code} (${nextSteps}/${projSpec.requiredSteps})`,
      });
      return true;
    }

    return false;
  }

  private completeIndividualResearchForPlayer(
    state: ArenaRoomState,
    player: PlayerSchema,
    researchId: ResearchNodeId
  ): void {
    const nodeSpec = findResearchNodeById(researchId);
    if (!nodeSpec) return;

    const completedSet = new Set<string>(
      splitCsv(player.economy.completedResearchIdsCsv)
    );
    if (completedSet.has(nodeSpec.id)) {
      player.economy.activeResearchId = '';
      player.economy.activeResearchProgressPct = 0;
      this.researchPreciseProgressBySession.set(player.sessionId, 0);
      return;
    }

    completedSet.add(nodeSpec.id);
    player.economy.completedResearchIdsCsv = joinCsv(completedSet);
    player.economy.activeResearchId = '';
    player.economy.activeResearchProgressPct = 0;
    this.researchPreciseProgressBySession.set(player.sessionId, 0);

    this.appendLabDiscoveryLog(state, {
      actorName: player.name,
      kind: 'RESEARCH_COMPLETED',
      targetId: nodeSpec.id,
      title: nodeSpec.rewardTitle,
      summary: `${nodeSpec.name}: ${nodeSpec.rewardSummary}`,
    });

    this.appendOperationsHistory(state, {
      actorName: player.name,
      category: 'STATION_EVENT',
      targetId: nodeSpec.id,
      title: `Investigación Completada: ${nodeSpec.code}`,
      summary: `${player.name} completó ${nodeSpec.name} (${nodeSpec.categoryLabel}).`,
    });
  }

  // ==========================================================================
  // B. COMUNICACIONES — ACCIONES AUTORITATIVAS
  // ==========================================================================

  public executeCommunicationsAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: CommunicationsActionPayload
  ): boolean {
    if (!state.stationLayoutActive || player.isDefeated) {
      return false;
    }

    const sys = state.stationSystems;

    if (payload.action === 'SEND_TACTICAL_PING') {
      const pingSpec = findTacticalPingById(payload.pingId);
      if (!pingSpec) {
        return false;
      }

      const nowMs = Date.now();
      const lastPingMs =
        this.lastTacticalPingAtBySession.get(player.sessionId) ?? 0;
      if (
        nowMs - lastPingMs <
        STATION_COMMUNICATIONS_CONFIG.tacticalPingCooldownMs
      ) {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: 'Espera un instante antes de transmitir otro aviso táctico.',
        });
        return false;
      }
      this.lastTacticalPingAtBySession.set(player.sessionId, nowMs);

      this.appendCommsHistory(state, {
        actorName: player.name,
        kind: 'TACTICAL_PING',
        targetId: pingSpec.id,
        title: `[${pingSpec.code}] ${pingSpec.label}`,
        summary: `${player.name}: ${pingSpec.messageTemplate} (${pingSpec.targetRoomLabel}).`,
      });

      this.pushStationAlert(state, {
        dedupeKey: `ping:${player.sessionId}:${pingSpec.id}:${Math.floor(nowMs / 2000)}`,
        severity: pingSpec.category === 'ASSIST' ? 'WARNING' : 'INFO',
        category: 'TACTICAL',
        title: `${player.name} · ${pingSpec.label}`,
        detail: `${pingSpec.messageTemplate} [${pingSpec.targetRoomLabel}]`,
      });

      this.recordOperationalMilestoneForPlayer(state, player, 'RECON');

      this.callbacks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Aviso táctico transmitido a la sala: ${pingSpec.label}.`,
      });
      return true;
    }

    if (player.controlMode !== 'PILOT') {
      this.callbacks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Debes desembarcar como piloto a pie para operar los escáneres de la Sala de Comunicaciones.',
      });
      return false;
    }

    if (
      !this.callbacks.isPlayerNearStationTerminal(
        player,
        'COMMUNICATIONS_CONSOLE'
      )
    ) {
      this.callbacks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Acércate a la Terminal de Comunicaciones para ejecutar barridos de sector o sondeos de anomalías.',
      });
      return false;
    }

    if (payload.action === 'SCAN_SECTOR') {
      const sectorSpec = findScanSectorById(payload.sectorId);
      if (!sectorSpec) {
        return false;
      }

      if (sys.commsSectorScanCooldownMs > 0) {
        const remSec = Math.ceil(sys.commsSectorScanCooldownMs / 1000);
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Escáner de sector en enfriamiento (${remSec}s restantes).`,
        });
        return false;
      }

      const cost = STATION_COMMUNICATIONS_CONFIG.sectorScanCost;
      if (
        player.economy.parts < cost.parts ||
        player.economy.modules < cost.modules
      ) {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Recursos insuficientes para escanear ${sectorSpec.name} (requiere ${cost.parts} Piezas).`,
        });
        return false;
      }

      player.economy.parts -= cost.parts;
      player.economy.modules -= cost.modules;
      player.economy.totalPartsSpent += cost.parts;
      player.economy.totalModulesSpent += cost.modules;

      sys.lastScannedSectorId = sectorSpec.id;
      sys.commsScanBoostRemainingMs =
        STATION_COMMUNICATIONS_CONFIG.sectorScanActiveBoostDurationMs;
      sys.commsSectorScanCooldownMs =
        sys.commsLevel >= 3
          ? STATION_COMMUNICATIONS_CONFIG.sectorScanHighCommsCooldownMs
          : STATION_COMMUNICATIONS_CONFIG.sectorScanCooldownMs;

      // Contabilizar amenazas legítimamente detectables en el sector escaneado
      const alliedPositions: Array<{ x: number; y: number }> = [];
      state.players.forEach((ally) => {
        if (ally.connected) {
          alliedPositions.push({ x: ally.x, y: ally.y });
        }
      });

      let confirmedInSector = 0;
      let unknownInSector = 0;
      state.enemies.forEach((enemy) => {
        const classification = classifyThreatOnStationRadar(
          enemy.x,
          enemy.y,
          sys.commsLevel,
          sys.commsScanBoostRemainingMs,
          sys.lastScannedSectorId,
          alliedPositions
        );
        if (classification.sectorId === sectorSpec.id) {
          if (classification.status === 'CONFIRMED') {
            confirmedInSector += 1;
          } else if (classification.status === 'UNKNOWN_SIGNAL') {
            unknownInSector += 1;
          }
        }
      });

      const scanSummary = `Barrido en ${sectorSpec.name} (${sectorSpec.code}): ${confirmedInSector} amenazas confirmadas y ${unknownInSector} señales desconocidas dentro del alcance legítimo.`;

      this.appendCommsHistory(state, {
        actorName: player.name,
        kind: 'SECTOR_SCAN',
        targetId: sectorSpec.id,
        title: `Escaneo Completado: ${sectorSpec.code}`,
        summary: scanSummary,
      });

      if (confirmedInSector > 0) {
        this.pushStationAlert(state, {
          dedupeKey: `sector-threats:${sectorSpec.id}:${confirmedInSector}`,
          severity: 'WARNING',
          category: 'THREAT',
          title: `Amenazas Detectadas en ${sectorSpec.code}`,
          detail: `${confirmedInSector} contacto(s) hostil(es) confirmado(s) en ${sectorSpec.name}.`,
        });
      }

      this.recordOperationalMilestoneForPlayer(state, player, 'RECON');

      this.callbacks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: scanSummary,
      });

      this.callbacks.onCombatEvent({
        kind: 'STATION_USED',
        sessionId: player.sessionId,
        x: STATION_TERMINALS.COMMUNICATIONS_CONSOLE.x,
        y: STATION_TERMINALS.COMMUNICATIONS_CONSOLE.y,
        stationKind: 'INVENTORY_STATION',
        radiusPx: 110,
        colorHex: sectorSpec.accentColorHex,
        label: `BARRIDO ${sectorSpec.code}`,
      });
      return true;
    }

    if (payload.action === 'SCAN_ANOMALY') {
      const anomSpec = findAnomalySignalById(payload.anomalyId);
      if (!anomSpec) {
        return false;
      }

      if (sys.commsAnomalyScanCooldownMs > 0) {
        const remSec = Math.ceil(sys.commsAnomalyScanCooldownMs / 1000);
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Sonda de anomalías en recarga (${remSec}s restantes).`,
        });
        return false;
      }

      const cost = STATION_COMMUNICATIONS_CONFIG.anomalyScanCost;
      if (
        player.economy.parts < cost.parts ||
        player.economy.modules < cost.modules
      ) {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Recursos insuficientes para sondear ${anomSpec.name} (requiere ${cost.parts} Piezas y ${cost.modules} Módulo).`,
        });
        return false;
      }

      player.economy.parts -= cost.parts;
      player.economy.modules -= cost.modules;
      player.economy.totalPartsSpent += cost.parts;
      player.economy.totalModulesSpent += cost.modules;

      sys.commsAnomalyScanCooldownMs =
        STATION_COMMUNICATIONS_CONFIG.anomalyScanCooldownMs;

      const decodedSet = new Set<string>(splitCsv(sys.decodedAnomalyIdsCsv));
      decodedSet.add(anomSpec.id);
      sys.decodedAnomalyIdsCsv = joinCsv(decodedSet);

      const sampleUnlocked = this.unlockSampleForPlayer(
        player,
        anomSpec.unlockedSampleId
      );
      const sampleSpec = findLabSampleById(anomSpec.unlockedSampleId);

      this.appendCommsHistory(state, {
        actorName: player.name,
        kind: 'ANOMALY_SCAN',
        targetId: anomSpec.id,
        title: `Señal Decodificada: ${anomSpec.code}`,
        summary: `${anomSpec.name} (${anomSpec.frequencyLabel}). Muestra asociada: ${sampleSpec?.code ?? anomSpec.unlockedSampleId}.`,
      });

      this.pushStationAlert(state, {
        dedupeKey: `anomaly-decoded:${anomSpec.id}`,
        severity: 'INFO',
        category: 'THREAT',
        title: `Anomalía Registrada: ${anomSpec.code}`,
        detail: `${anomSpec.name} triangulada por ${player.name}.`,
      });

      this.recordOperationalMilestoneForPlayer(state, player, 'RECON');
      this.recordOperationalMilestoneForPlayer(state, player, 'SCIENCE');

      this.callbacks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: sampleUnlocked
          ? `Anomalía ${anomSpec.code} decodificada. Nueva muestra ${sampleSpec?.name ?? anomSpec.unlockedSampleId} disponible en el Laboratorio.`
          : `Anomalía ${anomSpec.code} verificada y registrada en el historial de Comunicaciones.`,
      });

      this.callbacks.onCombatEvent({
        kind: 'STATION_USED',
        sessionId: player.sessionId,
        x: STATION_TERMINALS.COMMUNICATIONS_CONSOLE.x,
        y: STATION_TERMINALS.COMMUNICATIONS_CONSOLE.y,
        stationKind: 'SKILL_MACHINE',
        radiusPx: 105,
        colorHex: anomSpec.accentColorHex,
        label: `SONDEO ${anomSpec.code}`,
      });
      return true;
    }

    return false;
  }

  // ==========================================================================
  // C. CENTRO DE OPERACIONES — ACCIONES AUTORITATIVAS Y PERMISOS DE ANFITRIÓN
  // ==========================================================================

  public executeOperationsAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: OperationsActionPayload
  ): boolean {
    if (!state.stationLayoutActive || player.isDefeated) {
      return false;
    }

    if (player.controlMode !== 'PILOT') {
      this.callbacks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Debes desembarcar como piloto a pie para operar la Terminal del Centro de Operaciones.',
      });
      return false;
    }

    if (
      !this.callbacks.isPlayerNearStationTerminal(player, 'OPERATIONS_CONSOLE')
    ) {
      this.callbacks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Acércate a la Terminal del Centro de Operaciones para coordinar misiones y directivas.',
      });
      return false;
    }

    const isAuthorizedHost =
      player.isHost && state.hostSessionId === player.sessionId;

    if (payload.action === 'SET_HOST_DIRECTIVE') {
      if (!isAuthorizedHost) {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message:
            'Permiso denegado: solo el Anfitrión de la sala puede cambiar la directiva estratégica de la estación.',
        });
        return false;
      }

      const dirSpec = findHostDirectiveById(payload.directiveId);
      if (!dirSpec) {
        return false;
      }

      state.stationSystems.activeHostDirectiveId = dirSpec.id;

      this.appendOperationsHistory(state, {
        actorName: player.name,
        category: 'DIRECTIVE',
        targetId: dirSpec.id,
        title: `Directiva de Mando: ${dirSpec.code}`,
        summary: `El anfitrión ${player.name} activó «${dirSpec.name}» (${dirSpec.recommendedFacilities}).`,
      });

      this.pushStationAlert(state, {
        dedupeKey: `host-directive:${dirSpec.id}`,
        severity: 'INFO',
        category: 'MISSION',
        title: `Directiva Activa: ${dirSpec.name}`,
        detail: dirSpec.summary,
      });

      this.callbacks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Directiva estratégica establecida en «${dirSpec.name}».`,
      });
      return true;
    }

    const missionSpec = findStationMissionById(payload.missionId);
    if (!missionSpec) {
      return false;
    }

    const activeIndSet = new Set<string>(
      splitCsv(player.economy.activeIndividualMissionIdsCsv)
    );
    const claimedSet = new Set<string>(
      splitCsv(player.economy.claimedMissionRewardIdsCsv)
    );
    const indProgressMap = parseMissionProgressMap(
      player.economy.individualMissionProgressJson
    );
    const coopMissionsMap = this.parseCoopMissionsStateMap(
      state.stationSystems.coopMissionsStateCsv
    );

    if (payload.action === 'START_MISSION') {
      if (missionSpec.requiresHostAuthorization && !isAuthorizedHost) {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Permiso denegado: la operación «${missionSpec.name}» requiere autorización exclusiva del Anfitrión de la sala.`,
        });
        return false;
      }

      if (missionSpec.scope === 'INDIVIDUAL') {
        if (claimedSet.has(missionSpec.id)) {
          this.callbacks.onActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message: `La misión individual «${missionSpec.name}» ya fue completada y su recompensa reclamada.`,
          });
          return false;
        }
        if (activeIndSet.has(missionSpec.id)) {
          this.callbacks.onActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message: `La misión «${missionSpec.name}» ya se encuentra activa en tu registro.`,
          });
          return false;
        }

        activeIndSet.add(missionSpec.id);
        player.economy.activeIndividualMissionIdsCsv = joinCsv(activeIndSet);
        if (indProgressMap[missionSpec.id] === undefined) {
          indProgressMap[missionSpec.id] = 0;
          player.economy.individualMissionProgressJson =
            JSON.stringify(indProgressMap);
        }

        this.appendOperationsHistory(state, {
          actorName: player.name,
          category: 'MISSION',
          targetId: missionSpec.id,
          title: `Misión Individual Iniciada: ${missionSpec.code}`,
          summary: `${player.name} inició «${missionSpec.name}».`,
        });

        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: true,
          message: `Misión individual «${missionSpec.name}» activada.`,
        });
        return true;
      }

      // Misión COOPERATIVE
      const currentCoop = coopMissionsMap.get(missionSpec.id) ?? {
        status: 'AVAILABLE' as StationMissionStatus,
        progress: 0,
      };
      if (currentCoop.status !== 'AVAILABLE') {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message:
            currentCoop.status === 'COMPLETED'
              ? `La operación cooperativa «${missionSpec.name}» ya fue completada.`
              : `La operación cooperativa «${missionSpec.name}» ya está activa en la sala.`,
        });
        return false;
      }

      coopMissionsMap.set(missionSpec.id, {
        status: 'ACTIVE',
        progress: currentCoop.progress,
      });
      state.stationSystems.coopMissionsStateCsv =
        this.serializeCoopMissionsStateMap(coopMissionsMap);

      this.appendOperationsHistory(state, {
        actorName: player.name,
        category: 'MISSION',
        targetId: missionSpec.id,
        title: `Operación Cooperativa Activa: ${missionSpec.code}`,
        summary: `${player.name} activó la operación «${missionSpec.name}» para la sala.`,
      });

      this.pushStationAlert(state, {
        dedupeKey: `mission-start:${missionSpec.id}`,
        severity: 'INFO',
        category: 'MISSION',
        title: `Nueva Operación Activa: ${missionSpec.code}`,
        detail: `${missionSpec.name} iniciada por ${player.name}.`,
      });

      this.callbacks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Operación cooperativa «${missionSpec.name}» iniciada para toda la tripulación.`,
      });
      return true;
    }

    if (payload.action === 'ADVANCE_MISSION_OBJECTIVE') {
      if (missionSpec.scope === 'INDIVIDUAL') {
        if (!activeIndSet.has(missionSpec.id)) {
          this.callbacks.onActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message: `Debes activar primero la misión «${missionSpec.name}» antes de registrar progreso.`,
          });
          return false;
        }
        const cur = indProgressMap[missionSpec.id] ?? 0;
        if (cur >= missionSpec.targetProgress) {
          this.callbacks.onActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message: `Los objetivos de «${missionSpec.name}» ya están al 100%. Reclama tu recompensa.`,
          });
          return false;
        }
        const next = Math.min(missionSpec.targetProgress, cur + 1);
        indProgressMap[missionSpec.id] = next;
        player.economy.individualMissionProgressJson =
          JSON.stringify(indProgressMap);

        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: true,
          message: `Objetivo verificado en «${missionSpec.name}» (${next}/${missionSpec.targetProgress}).`,
        });
        return true;
      }

      // Misión COOPERATIVE
      const currentCoop = coopMissionsMap.get(missionSpec.id) ?? {
        status: 'AVAILABLE' as StationMissionStatus,
        progress: 0,
      };
      if (currentCoop.status === 'AVAILABLE') {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `La operación «${missionSpec.name}» debe iniciarse primero en el Centro de Operaciones.`,
        });
        return false;
      }
      if (
        currentCoop.status === 'COMPLETED' ||
        currentCoop.progress >= missionSpec.targetProgress
      ) {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `La operación «${missionSpec.name}» ya alcanzó el 100% de sus objetivos.`,
        });
        return false;
      }

      const nextProg = Math.min(
        missionSpec.targetProgress,
        currentCoop.progress + 1
      );
      const nextStatus: StationMissionStatus =
        nextProg >= missionSpec.targetProgress ? 'COMPLETED' : 'ACTIVE';
      coopMissionsMap.set(missionSpec.id, {
        status: nextStatus,
        progress: nextProg,
      });
      state.stationSystems.coopMissionsStateCsv =
        this.serializeCoopMissionsStateMap(coopMissionsMap);

      if (nextStatus === 'COMPLETED') {
        this.appendOperationsHistory(state, {
          actorName: player.name,
          category: 'MISSION',
          targetId: missionSpec.id,
          title: `Operación Completada: ${missionSpec.code}`,
          summary: `La tripulación completó «${missionSpec.name}» (${nextProg}/${missionSpec.targetProgress}).`,
        });
        this.pushStationAlert(state, {
          dedupeKey: `mission-complete:${missionSpec.id}`,
          severity: 'INFO',
          category: 'MISSION',
          title: `Operación Completada: ${missionSpec.code}`,
          detail: `«${missionSpec.name}» completada. Recompensa disponible en Operaciones.`,
        });
      }

      this.callbacks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message:
          nextStatus === 'COMPLETED'
            ? `¡Operación cooperativa «${missionSpec.name}» completada (${nextProg}/${missionSpec.targetProgress})! Recompensa lista para reclamar.`
            : `Hito cooperativo registrado en «${missionSpec.name}» (${nextProg}/${missionSpec.targetProgress}).`,
      });
      return true;
    }

    if (payload.action === 'CLAIM_MISSION_REWARD') {
      if (claimedSet.has(missionSpec.id)) {
        this.callbacks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Ya has reclamado la recompensa única de «${missionSpec.name}».`,
        });
        return false;
      }

      if (missionSpec.scope === 'INDIVIDUAL') {
        const curProg = indProgressMap[missionSpec.id] ?? 0;
        if (
          !activeIndSet.has(missionSpec.id) ||
          curProg < missionSpec.targetProgress
        ) {
          this.callbacks.onActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message: `Completa todos los objetivos de «${missionSpec.name}» (${curProg}/${missionSpec.targetProgress}) antes de reclamar la recompensa.`,
          });
          return false;
        }
      } else {
        const currentCoop = coopMissionsMap.get(missionSpec.id) ?? {
          status: 'AVAILABLE' as StationMissionStatus,
          progress: 0,
        };
        if (
          currentCoop.status !== 'COMPLETED' &&
          currentCoop.progress < missionSpec.targetProgress
        ) {
          this.callbacks.onActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message: `La operación cooperativa «${missionSpec.name}» aún no ha sido completada (${currentCoop.progress}/${missionSpec.targetProgress}).`,
          });
          return false;
        }
      }

      claimedSet.add(missionSpec.id);
      player.economy.claimedMissionRewardIdsCsv = joinCsv(claimedSet);

      this.callbacks.grantResources(
        player,
        missionSpec.reward.modules,
        missionSpec.reward.parts,
        `Misión ${missionSpec.code}`
      );

      this.appendOperationsHistory(state, {
        actorName: player.name,
        category: 'MISSION',
        targetId: missionSpec.id,
        title: `Recompensa Entregada: ${missionSpec.code}`,
        summary: `${player.name} completó y reclamó «${missionSpec.name}» (+${missionSpec.reward.parts} Pzs., +${missionSpec.reward.modules} Mód.).`,
      });

      this.callbacks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Recompensa única de «${missionSpec.name}» entregada (+${missionSpec.reward.parts} Piezas, +${missionSpec.reward.modules} Módulos).`,
      });

      this.callbacks.onCombatEvent({
        kind: 'STATION_USED',
        sessionId: player.sessionId,
        x: STATION_TERMINALS.OPERATIONS_CONSOLE.x,
        y: STATION_TERMINALS.OPERATIONS_CONSOLE.y,
        stationKind: 'SKILL_MACHINE',
        radiusPx: 112,
        colorHex: missionSpec.accentColorHex,
        label: `${missionSpec.code} COMPLETADA`,
      });
      return true;
    }

    return false;
  }

  // ==========================================================================
  // REGISTROS AUTORITATIVOS, HISTORIALES DEDUPLICADOS Y PROGRESO DE MISIONES
  // ==========================================================================

  private recordOperationalMilestoneForPlayer(
    state: ArenaRoomState,
    player: PlayerSchema,
    domain: 'RECON' | 'SCIENCE' | 'GENERAL'
  ): void {
    const activeIndSet = new Set<string>(
      splitCsv(player.economy.activeIndividualMissionIdsCsv)
    );
    const indProgressMap = parseMissionProgressMap(
      player.economy.individualMissionProgressJson
    );
    let indChanged = false;

    const bumpIndividual = (missionId: StationMissionId) => {
      if (!activeIndSet.has(missionId)) return;
      const spec = findStationMissionById(missionId);
      if (!spec) return;
      const prev = indProgressMap[missionId] ?? 0;
      if (prev < spec.targetProgress) {
        indProgressMap[missionId] = prev + 1;
        indChanged = true;
      }
    };

    if (domain === 'RECON') {
      bumpIndividual('MIS-IND-RECON-SCAN');
    }
    if (domain === 'SCIENCE') {
      bumpIndividual('MIS-IND-SCIENCE-ANALYSIS');
    }
    bumpIndividual('MIS-IND-TACTICAL-READINESS');

    if (indChanged) {
      player.economy.individualMissionProgressJson =
        JSON.stringify(indProgressMap);
    }

    // Actualizar misiones cooperativas activas en la sala
    const coopMap = this.parseCoopMissionsStateMap(
      state.stationSystems.coopMissionsStateCsv
    );
    let coopChanged = false;

    const bumpCoop = (missionId: StationMissionId) => {
      const entry = coopMap.get(missionId);
      const spec = findStationMissionById(missionId);
      if (!entry || !spec || entry.status !== 'ACTIVE') return;
      const nextProg = Math.min(spec.targetProgress, entry.progress + 1);
      const nextStatus: StationMissionStatus =
        nextProg >= spec.targetProgress ? 'COMPLETED' : 'ACTIVE';
      if (nextProg !== entry.progress || nextStatus !== entry.status) {
        coopMap.set(missionId, { status: nextStatus, progress: nextProg });
        coopChanged = true;
        if (nextStatus === 'COMPLETED') {
          this.appendOperationsHistory(state, {
            actorName: player.name,
            category: 'MISSION',
            targetId: spec.id,
            title: `Operación Completada: ${spec.code}`,
            summary: `La tripulación completó «${spec.name}» (${nextProg}/${spec.targetProgress}).`,
          });
          this.pushStationAlert(state, {
            dedupeKey: `mission-complete:${spec.id}`,
            severity: 'INFO',
            category: 'MISSION',
            title: `Operación Completada: ${spec.code}`,
            detail: `«${spec.name}» completada. Recompensa disponible en el Centro de Operaciones.`,
          });
        }
      }
    };

    bumpCoop('MIS-COOP-PERIMETER-SWEEP');
    bumpCoop('MIS-COOP-HOST-AEGIS-PROTOCOL');
    if (domain === 'SCIENCE') {
      bumpCoop('MIS-COOP-HOST-UNIFIED-SYNTHESIS');
    }

    if (coopChanged) {
      state.stationSystems.coopMissionsStateCsv =
        this.serializeCoopMissionsStateMap(coopMap);
    }
  }

  private parseCoopProjectsProgressMap(
    csv: string
  ): Map<CoopResearchProjectId, number> {
    const map = new Map<CoopResearchProjectId, number>();
    for (const proj of STATION_COOP_PROJECTS_CATALOG) {
      map.set(proj.id, 0);
    }
    for (const item of splitCsv(csv)) {
      const [idRaw, stepsRaw] = item.split(':');
      const steps = Number(stepsRaw);
      if (isValidCoopResearchProjectId(idRaw) && Number.isFinite(steps)) {
        map.set(idRaw, Math.max(0, Math.floor(steps)));
      }
    }
    return map;
  }

  private serializeCoopProjectsProgressMap(
    map: ReadonlyMap<CoopResearchProjectId, number>
  ): string {
    return STATION_COOP_PROJECTS_CATALOG.map((proj) => {
      const steps = map.get(proj.id) ?? 0;
      return `${proj.id}:${steps}`;
    }).join(',');
  }

  private parseCoopMissionsStateMap(
    csv: string
  ): Map<StationMissionId, { status: StationMissionStatus; progress: number }> {
    const map = new Map<
      StationMissionId,
      { status: StationMissionStatus; progress: number }
    >();
    for (const m of STATION_MISSIONS_CATALOG) {
      if (m.scope === 'COOPERATIVE') {
        map.set(m.id, { status: 'AVAILABLE', progress: 0 });
      }
    }
    for (const entry of splitCsv(csv)) {
      const [idRaw, statusRaw, progRaw] = entry.split(':');
      const prog = Number(progRaw);
      if (
        isValidStationMissionId(idRaw) &&
        (statusRaw === 'AVAILABLE' ||
          statusRaw === 'ACTIVE' ||
          statusRaw === 'COMPLETED') &&
        Number.isFinite(prog)
      ) {
        map.set(idRaw, {
          status: statusRaw,
          progress: Math.max(0, Math.floor(prog)),
        });
      }
    }
    return map;
  }

  private serializeCoopMissionsStateMap(
    map: ReadonlyMap<
      StationMissionId,
      { status: StationMissionStatus; progress: number }
    >
  ): string {
    return STATION_MISSIONS_CATALOG.filter((m) => m.scope === 'COOPERATIVE')
      .map((m) => {
        const entry = map.get(m.id) ?? {
          status: 'AVAILABLE' as StationMissionStatus,
          progress: 0,
        };
        return `${m.id}:${entry.status}:${entry.progress}`;
      })
      .join(',');
  }

  private appendLabDiscoveryLog(
    state: ArenaRoomState,
    entry: Omit<LabDiscoveryLogEntry, 'id' | 'timestampMs'>
  ): void {
    const existing = parseJsonArray<LabDiscoveryLogEntry>(
      state.stationSystems.labDiscoveryHistoryJson
    );
    // Evitar duplicar exactamente el mismo hallazgo del mismo jugador sobre el mismo targetId
    if (
      existing.some(
        (item) =>
          item.kind === entry.kind &&
          item.targetId === entry.targetId &&
          item.actorName === entry.actorName
      )
    ) {
      return;
    }
    this.eventCounter += 1;
    const stamped: LabDiscoveryLogEntry = {
      id: `lab-${this.eventCounter}`,
      timestampMs: Date.now(),
      ...entry,
    };
    const next = [stamped, ...existing].slice(0, 16);
    state.stationSystems.labDiscoveryHistoryJson = JSON.stringify(next);
  }

  private appendCommsHistory(
    state: ArenaRoomState,
    entry: Omit<CommsHistoryEventEntry, 'id' | 'timestampMs'>
  ): void {
    const existing = parseJsonArray<CommsHistoryEventEntry>(
      state.stationSystems.commsHistoryJson
    );
    this.eventCounter += 1;
    const stamped: CommsHistoryEventEntry = {
      id: `com-${this.eventCounter}`,
      timestampMs: Date.now(),
      ...entry,
    };
    const next = [stamped, ...existing].slice(
      0,
      STATION_COMMUNICATIONS_CONFIG.maxCommsHistoryEntries
    );
    state.stationSystems.commsHistoryJson = JSON.stringify(next);
  }

  public pushStationAlert(
    state: ArenaRoomState,
    entry: Omit<StationAlertEntry, 'id' | 'timestampMs'>
  ): void {
    const existing = parseJsonArray<StationAlertEntry>(
      state.stationSystems.stationAlertsJson
    );
    // Deduplicación estricta por dedupeKey para no duplicar eventos durante la sincronización
    if (existing.some((item) => item.dedupeKey === entry.dedupeKey)) {
      return;
    }
    this.eventCounter += 1;
    const stamped: StationAlertEntry = {
      id: `alt-${this.eventCounter}`,
      timestampMs: Date.now(),
      ...entry,
    };
    const next = [stamped, ...existing].slice(
      0,
      STATION_COMMUNICATIONS_CONFIG.maxStationAlertEntries
    );
    state.stationSystems.stationAlertsJson = JSON.stringify(next);
  }

  private appendOperationsHistory(
    state: ArenaRoomState,
    entry: Omit<OperationsHistoryEntry, 'id' | 'timestampMs'>
  ): void {
    const existing = parseJsonArray<OperationsHistoryEntry>(
      state.stationSystems.operationsHistoryJson
    );
    this.eventCounter += 1;
    const stamped: OperationsHistoryEntry = {
      id: `ops-${this.eventCounter}`,
      timestampMs: Date.now(),
      ...entry,
    };
    const next = [stamped, ...existing].slice(0, 18);
    state.stationSystems.operationsHistoryJson = JSON.stringify(next);
  }
}
