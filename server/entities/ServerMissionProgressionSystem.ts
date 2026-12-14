/**
 * ETAPA 5.4 — MOTOR AUTORITATIVO DE MISIONES, OPERACIONES MULTIFASE,
 * REPUTACIÓN DE AEGIS-HEX, CONTRATOS RENOVABLES Y RECOMPENSAS
 *
 * 100 % controlado en el servidor Colyseus:
 *  - Catálogo completo de misiones Individuales, Cooperativas y Especiales
 *  - 4 Operaciones multifase sincronizadas en sala (resisten desconexión y cambio de host)
 *  - Sistema de Reputación y 7 rangos de Aegis-Hex (estrictamente independiente del nivel de nave)
 *  - Contratos Diarios, Semanales, de Emergencia y Cooperativos basados en reloj del servidor
 *  - Integración verificada con las 9 instalaciones de Aegis-Hex
 *  - Protección estricta contra recompensas duplicadas, reclamación sin completar y reconexiones
 *  - Contratos de serialización listos para futura persistencia en Firebase/Firestore
 */

import {
  STATION_INTERIOR_DOORS,
  STATION_ROOMS,
  STATION_ROOM_BY_ID,
  type LabSampleId,
  type StationRoomId,
  type StationTerminalId,
} from '../../shared/config/SpaceStationConfig';
import type {
  AnyGroundEnemyClassId,
  InvasionIntensity,
} from '../../shared/config/StationInvasionConfig';
import {
  AEGIS_PROGRESSION_PERSISTENCE_INFO,
  AEGIS_REPUTATION_RANKS,
  AEGIS_UNLOCK_BY_ID,
  CONTRACT_TEMPLATE_BY_ID,
  STATION_MISSION_BY_ID,
  STATION_MISSION_CATALOG,
  STATION_OPERATIONS_CATALOG,
  STATION_OPERATION_BY_ID,
  compactPlayerProgressionToWire,
  computeServerContractCycleInfo,
  resolveAegisRankForReputation,
  selectActiveContractsForCycle,
  type AegisPersistenceMode,
  type AegisPlayerProgressionFirestoreDoc,
  type CompactPlayerProgressionWire,
  type ContractRuntimeSnapshot,
  type ContractTemplateSpec,
  type CoopContributionSummaryEntry,
  type MissionHistoryEntry,
  type MissionLifecycleState,
  type MissionObjectiveEventType,
  type MissionObjectiveSpec,
  type MissionRewardSpec,
  type MissionRuntimeSnapshot,
  type ObjectiveProgressSnapshot,
  type PlayerProgressionSummarySnapshot,
  type RoomOperationRuntimeSnapshot,
  type StationFacilityId,
  type StationMissionDefinition,
  type StationOperationId,
} from '../../shared/config/StationMissionProgressionConfig';
import {
  type MissionProgressionActionPayload,
  type OnlineActionFeedbackPayload,
  type OnlineCombatEventInput,
} from '../../shared/protocol/GameProtocol';
import type { ArenaRoomState, PlayerSchema } from '../schema/ArenaRoomState';

export interface ServerMissionProgressionHooks {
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

export interface GameplayEventMeta {
  readonly amount?: number;
  readonly enemyClass?: AnyGroundEnemyClassId;
  readonly intensity?: InvasionIntensity;
  readonly roomId?: StationRoomId;
  readonly targetKind?: string;
  readonly facilitiesIntact?: boolean;
}

interface MutableObjectiveProgress {
  readonly id: string;
  current: number;
  readonly target: number;
  completed: boolean;
}

interface MutableIndividualMissionState {
  readonly missionId: string;
  state: 'ACTIVE' | 'COMPLETED' | 'CLAIMED';
  objectives: MutableObjectiveProgress[];
  contributedActions: number;
  claimedAtMs: number;
}

interface MutableCoopMissionState {
  readonly missionId: string;
  active: boolean;
  completed: boolean;
  objectives: MutableObjectiveProgress[];
  contributionsByPlayerId: Map<string, number>;
  claimedAtByPlayerId: Map<string, number>;
}

interface MutableContractProgress {
  readonly contractId: string;
  readonly cycleId: string;
  state: 'AVAILABLE' | 'ACTIVE' | 'COMPLETED' | 'CLAIMED';
  current: number;
  readonly target: number;
  contributedActions: number;
}

interface MutableRoomCoopContract {
  readonly contractId: string;
  readonly cycleId: string;
  active: boolean;
  completed: boolean;
  current: number;
  readonly target: number;
  contributionsByPlayerId: Map<string, number>;
  claimedByPlayerId: Set<string>;
}

interface MutableOperationParticipant {
  readonly playerId: string;
  name: string;
  contributionPoints: number;
  rewardClaimed: boolean;
}

interface MutableRoomOperation {
  readonly operationId: StationOperationId;
  readonly instanceId: string;
  status: 'ACTIVE' | 'COMPLETED';
  currentPhaseIndex: number; // 1..4
  startedByName: string;
  startedAtMs: number;
  completedAtMs: number;
  phaseProgress: Array<{
    phaseIndex: number;
    id: string;
    name: string;
    description: string;
    current: number;
    target: number;
    completed: boolean;
  }>;
  participants: Map<string, MutableOperationParticipant>;
}

interface MutablePlayerProgression {
  readonly playerId: string;
  sessionId: string;
  name: string;
  reputation: number;
  stationXp: number;
  rankIndex: number;
  completedMissionsCount: number;
  completedOperationsCount: number;
  completedContractsCount: number;
  trackedMissionId: string;
  unlockedCosmetics: Set<string>;
  unlockedBadges: Set<string>;
  unlockedTitles: Set<string>;
  unlockedVisualDesigns: Set<string>;
  unlockedProfiles: Set<string>;
  equippedCosmeticId: string;
  equippedBadgeId: string;
  equippedTitleId: string;
  equippedVisualDesignId: string;
  visitedRooms: Set<string>;
  individualMissions: Map<string, MutableIndividualMissionState>;
  claimedMissionIds: Set<string>;
  claimedOperationInstanceIds: Set<string>;
  contractsByCycleKey: Map<string, MutableContractProgress>;
  claimedContractCycleKeys: Set<string>;
  history: MissionHistoryEntry[];
  defenseSecondAccumulatorMs: number;
}

const HANGAR_EXIT_DOOR_IDS = STATION_INTERIOR_DOORS.filter((d) =>
  d.connects.includes('HANGAR_MAIN')
).map((d) => d.id);

const INTENSITY_ORDER: Readonly<Record<InvasionIntensity, number>> = {
  LOW: 1,
  NORMAL: 2,
  HIGH: 3,
  EXTREME: 4,
};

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

function getRoomIdAtPoint(x: number, y: number): StationRoomId | null {
  for (const room of STATION_ROOMS) {
    const r = room.bounds;
    if (x >= r.minX && x <= r.maxX && y >= r.minY && y <= r.maxY) {
      return room.id;
    }
  }
  return null;
}

function isPointInsideRoom(x: number, y: number, roomId: StationRoomId): boolean {
  const room = STATION_ROOM_BY_ID[roomId];
  if (!room) return false;
  const r = room.bounds;
  return x >= r.minX && x <= r.maxX && y >= r.minY && y <= r.maxY;
}

export class ServerMissionProgressionSystem {
  private readonly hooks: ServerMissionProgressionHooks;
  private readonly profilesByPlayerId = new Map<string, MutablePlayerProgression>();
  private readonly coopMissions = new Map<string, MutableCoopMissionState>();
  private readonly roomCoopContracts = new Map<string, MutableRoomCoopContract>();
  private activeOperation: MutableRoomOperation | null = null;
  private completedOperationsCount = 0;
  private operationSeq = 0;
  private historySeq = 0;
  private serverClockOffsetMs = 0;
  private lastSyncedDailyCycleId = '';
  private lastSyncedWeeklyCycleId = '';
  private lastEmergencyActive = false;
  private syncThrottleAccumulatorMs = 0;
  private dirty = true;
  private persistenceMode: AegisPersistenceMode =
    AEGIS_PROGRESSION_PERSISTENCE_INFO.mode;

  constructor(hooks: ServerMissionProgressionHooks) {
    this.hooks = hooks;
  }

  public setPersistenceMode(mode: AegisPersistenceMode): void {
    this.persistenceMode = mode;
    this.dirty = true;
  }

  public getServerNowMs(): number {
    return Date.now() + this.serverClockOffsetMs;
  }

  /**
   * Permite avanzar el reloj autoritativo del servidor en pruebas automatizadas
   * para validar renovaciones diarias/semanales sin depender del reloj cliente.
   */
  public advanceServerClockForTesting(
    state: ArenaRoomState,
    deltaMs: number
  ): void {
    this.serverClockOffsetMs += Math.max(0, Math.floor(deltaMs));
    this.ensureContractCyclesUpToDate(state, true);
    this.syncToSchema(state);
  }

  public initializeForStation(state: ArenaRoomState): void {
    this.profilesByPlayerId.clear();
    this.coopMissions.clear();
    this.roomCoopContracts.clear();
    this.activeOperation = null;
    this.completedOperationsCount = 0;
    this.operationSeq = 0;
    this.historySeq = 0;
    this.lastSyncedDailyCycleId = '';
    this.lastSyncedWeeklyCycleId = '';
    this.lastEmergencyActive = false;

    for (const def of STATION_MISSION_CATALOG) {
      if (def.category === 'COOPERATIVE') {
        this.coopMissions.set(def.id, {
          missionId: def.id,
          active: false,
          completed: false,
          objectives: def.objectives.map((o) => ({
            id: o.id,
            current: 0,
            target: o.targetCount,
            completed: false,
          })),
          contributionsByPlayerId: new Map(),
          claimedAtByPlayerId: new Map(),
        });
      }
    }

    this.ensureContractCyclesUpToDate(state, true);
    this.syncToSchema(state);
  }

  public clear(): void {
    this.profilesByPlayerId.clear();
    this.coopMissions.clear();
    this.roomCoopContracts.clear();
    this.activeOperation = null;
    this.completedOperationsCount = 0;
    this.operationSeq = 0;
    this.historySeq = 0;
    this.serverClockOffsetMs = 0;
    this.lastSyncedDailyCycleId = '';
    this.lastSyncedWeeklyCycleId = '';
    this.lastEmergencyActive = false;
    this.syncThrottleAccumulatorMs = 0;
    this.dirty = true;
  }

  public registerPlayer(state: ArenaRoomState, player: PlayerSchema): void {
    const existing = this.profilesByPlayerId.get(player.playerId);
    if (existing) {
      existing.sessionId = player.sessionId;
      existing.name = player.name;
      this.ensurePlayerContractsForCurrentCycle(state, existing);
      this.dirty = true;
      this.syncToSchema(state);
      return;
    }

    const rank1 = AEGIS_REPUTATION_RANKS[0];
    const profile: MutablePlayerProgression = {
      playerId: player.playerId,
      sessionId: player.sessionId,
      name: player.name,
      reputation: 0,
      stationXp: 0,
      rankIndex: 1,
      completedMissionsCount: 0,
      completedOperationsCount: 0,
      completedContractsCount: 0,
      trackedMissionId: 'M54_IND_EXPLORE_SECTORS',
      unlockedCosmetics: new Set<string>(),
      unlockedBadges: new Set<string>([rank1.unlockBadgeId]),
      unlockedTitles: new Set<string>([rank1.unlockTitleId]),
      unlockedVisualDesigns: new Set<string>(),
      unlockedProfiles: new Set<string>(),
      equippedCosmeticId: '',
      equippedBadgeId: rank1.unlockBadgeId,
      equippedTitleId: rank1.unlockTitleId,
      equippedVisualDesignId: '',
      visitedRooms: new Set<string>(['HANGAR_MAIN']),
      individualMissions: new Map(),
      claimedMissionIds: new Set<string>(),
      claimedOperationInstanceIds: new Set<string>(),
      contractsByCycleKey: new Map(),
      claimedContractCycleKeys: new Set<string>(),
      history: [],
      defenseSecondAccumulatorMs: 0,
    };

    // Activar por defecto la misión inicial de exploración para dar objetivo inmediato en HUD
    const starter = STATION_MISSION_BY_ID['M54_IND_EXPLORE_SECTORS'];
    if (starter) {
      profile.individualMissions.set(starter.id, {
        missionId: starter.id,
        state: 'ACTIVE',
        objectives: starter.objectives.map((o) => ({
          id: o.id,
          current: 1, // Hangar Principal ya visitado
          target: o.targetCount,
          completed: 1 >= o.targetCount,
        })),
        contributedActions: 1,
        claimedAtMs: 0,
      });
    }

    this.profilesByPlayerId.set(player.playerId, profile);
    this.ensurePlayerContractsForCurrentCycle(state, profile);
    this.dirty = true;
    this.syncToSchema(state);
  }

  /**
   * Mantiene el progreso en memoria de sesión (por playerId) sin borrar operaciones
   * ni misiones cooperativas al desconectarse un jugador o migrar el host.
   */
  public onPlayerDisconnected(
    state: ArenaRoomState,
    player: PlayerSchema
  ): void {
    const profile = this.profilesByPlayerId.get(player.playerId);
    if (profile) {
      profile.sessionId = '';
    }
    this.dirty = true;
    this.syncToSchema(state);
  }

  public getPlayerProfileSnapshot(
    state: ArenaRoomState,
    playerId: string
  ): PlayerProgressionSummarySnapshot | null {
    const profile = this.profilesByPlayerId.get(playerId);
    if (!profile) return null;
    return this.buildPlayerSummarySnapshot(state, profile);
  }

  // ────────────────────────────────────────────────────────────────────────────
  // EXPORT / IMPORT PREPARADO PARA FUTURA PERSISTENCIA FIRESTORE
  // ────────────────────────────────────────────────────────────────────────────

  public exportPlayerPersistenceDoc(
    playerId: string
  ): AegisPlayerProgressionFirestoreDoc | null {
    const profile = this.profilesByPlayerId.get(playerId);
    if (!profile) return null;
    const rankInfo = resolveAegisRankForReputation(profile.reputation);
    return {
      schemaVersion: 1,
      playerId: profile.playerId,
      displayName: profile.name,
      updatedAtMs: this.getServerNowMs(),
      reputation: profile.reputation,
      stationXp: profile.stationXp,
      rankId: rankInfo.currentRank.id,
      claimedMissionIds: Array.from(profile.claimedMissionIds),
      claimedOperationInstanceIds: Array.from(profile.claimedOperationInstanceIds),
      claimedContractCycleKeys: Array.from(profile.claimedContractCycleKeys),
      unlockedCosmetics: Array.from(profile.unlockedCosmetics),
      unlockedBadges: Array.from(profile.unlockedBadges),
      unlockedTitles: Array.from(profile.unlockedTitles),
      unlockedVisualDesigns: Array.from(profile.unlockedVisualDesigns),
      unlockedProfiles: Array.from(profile.unlockedProfiles),
      equippedCosmeticId: profile.equippedCosmeticId,
      equippedBadgeId: profile.equippedBadgeId,
      equippedTitleId: profile.equippedTitleId,
      equippedVisualDesignId: profile.equippedVisualDesignId,
      completedMissionsCount: profile.completedMissionsCount,
      completedOperationsCount: profile.completedOperationsCount,
      completedContractsCount: profile.completedContractsCount,
      history: profile.history.slice(0, 25),
    };
  }

  public importPlayerPersistenceDoc(
    state: ArenaRoomState,
    doc: AegisPlayerProgressionFirestoreDoc
  ): boolean {
    if (!doc || doc.schemaVersion !== 1 || !doc.playerId) return false;
    const profile = this.profilesByPlayerId.get(doc.playerId);
    if (!profile) return false;
    profile.reputation = Math.max(0, Math.floor(doc.reputation));
    profile.stationXp = Math.max(0, Math.floor(doc.stationXp));
    const rankInfo = resolveAegisRankForReputation(profile.reputation);
    profile.rankIndex = rankInfo.currentRank.rankIndex;
    this.grantRankUnlocksUpTo(profile, profile.rankIndex);
    for (const id of doc.claimedMissionIds) profile.claimedMissionIds.add(id);
    for (const id of doc.claimedOperationInstanceIds) {
      profile.claimedOperationInstanceIds.add(id);
    }
    for (const k of doc.claimedContractCycleKeys) {
      profile.claimedContractCycleKeys.add(k);
    }
    for (const id of doc.unlockedCosmetics) profile.unlockedCosmetics.add(id);
    for (const id of doc.unlockedBadges) profile.unlockedBadges.add(id);
    for (const id of doc.unlockedTitles) profile.unlockedTitles.add(id);
    for (const id of doc.unlockedVisualDesigns) {
      profile.unlockedVisualDesigns.add(id);
    }
    for (const id of doc.unlockedProfiles) profile.unlockedProfiles.add(id);
    if (profile.unlockedCosmetics.has(doc.equippedCosmeticId)) {
      profile.equippedCosmeticId = doc.equippedCosmeticId;
    }
    if (profile.unlockedBadges.has(doc.equippedBadgeId)) {
      profile.equippedBadgeId = doc.equippedBadgeId;
    }
    if (profile.unlockedTitles.has(doc.equippedTitleId)) {
      profile.equippedTitleId = doc.equippedTitleId;
    }
    if (profile.unlockedVisualDesigns.has(doc.equippedVisualDesignId)) {
      profile.equippedVisualDesignId = doc.equippedVisualDesignId;
    }
    profile.completedMissionsCount = Math.max(0, Math.floor(doc.completedMissionsCount));
    profile.completedOperationsCount = Math.max(0, Math.floor(doc.completedOperationsCount));
    profile.completedContractsCount = Math.max(0, Math.floor(doc.completedContractsCount));
    profile.history = doc.history.slice(0, 25);
    this.dirty = true;
    this.syncToSchema(state);
    return true;
  }

  // ────────────────────────────────────────────────────────────────────────────
  // CICLO DE SIMULACIÓN AUTORITATIVO
  // ────────────────────────────────────────────────────────────────────────────

  public stepSimulation(state: ArenaRoomState, dtMs: number): void {
    if (!state.stationLayoutActive || state.phase !== 'IN_GAME') {
      return;
    }

    this.ensureContractCyclesUpToDate(state, false);

    const invasionActive = this.isEmergencyOrInvasionActive(state);

    state.players.forEach((player) => {
      if (player.isDefeated) return;
      const profile = this.profilesByPlayerId.get(player.playerId);
      if (!profile) return;

      // 1. Exploración real de sectores a pie
      if (player.controlMode === 'PILOT') {
        const roomId = getRoomIdAtPoint(player.x, player.y);
        if (roomId && !profile.visitedRooms.has(roomId)) {
          profile.visitedRooms.add(roomId);
          this.recordGameplayEvent(state, player, 'EXPLORE_STATION_SECTORS', {
            amount: 1,
            roomId,
          });
        }

        // 2. Defensa por permanencia en salas clave durante alerta/invasión u operación activa
        const shouldTrackDefense =
          invasionActive ||
          this.activeOperation?.status === 'ACTIVE' ||
          this.coopMissions.get('M54_COOP_DEFEND_REACTOR')?.active === true ||
          this.coopMissions.get('M54_COOP_PROTECT_OPS')?.active === true;

        if (shouldTrackDefense) {
          profile.defenseSecondAccumulatorMs += dtMs;
          if (profile.defenseSecondAccumulatorMs >= 1000) {
            const wholeSeconds = Math.floor(
              profile.defenseSecondAccumulatorMs / 1000
            );
            profile.defenseSecondAccumulatorMs -= wholeSeconds * 1000;
            if (isPointInsideRoom(player.x, player.y, 'REACTOR')) {
              this.recordGameplayEvent(state, player, 'DEFEND_REACTOR_SEC', {
                amount: wholeSeconds,
                roomId: 'REACTOR',
              });
            } else if (
              isPointInsideRoom(
                player.x,
                player.y,
                'OPERATIONS_CENTER'
              )
            ) {
              this.recordGameplayEvent(state, player, 'DEFEND_OPERATIONS_SEC', {
                amount: wholeSeconds,
                roomId: 'OPERATIONS_CENTER',
              });
            }
          }
        }
      }
    });

    // 3. Verificación automática de Fase 4 de OP_AEGIS_SHIELD (al menos 2 salidas del Hangar abiertas)
    if (
      this.activeOperation &&
      this.activeOperation.status === 'ACTIVE' &&
      this.activeOperation.operationId === 'OP_AEGIS_SHIELD' &&
      this.activeOperation.currentPhaseIndex === 4
    ) {
      if (this.areAtLeastTwoHangarExitsOpen(state)) {
        const anyPlayer = this.findAnyActivePlayer(state);
        if (anyPlayer) {
          this.recordGameplayEvent(state, anyPlayer, 'KEEP_HANGAR_EXITS_OPEN', {
            amount: 1,
          });
        }
      }
    }

    this.syncThrottleAccumulatorMs += dtMs;
    if (this.dirty || this.syncThrottleAccumulatorMs >= 1000) {
      this.syncThrottleAccumulatorMs = 0;
      this.syncToSchema(state);
    }
  }

  // ────────────────────────────────────────────────────────────────────────────
  // ACCIONES SOLICITADAS POR CLIENTE (VALIDADAS EN SERVIDOR)
  // ────────────────────────────────────────────────────────────────────────────

  public executeAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: MissionProgressionActionPayload
  ): boolean {
    if (!state.stationLayoutActive || state.phase !== 'IN_GAME') {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'La terminal de Misiones y Progresión solo opera en partida activa.',
      });
      return false;
    }

    const profile = this.profilesByPlayerId.get(player.playerId);
    if (!profile) {
      this.registerPlayer(state, player);
    }
    const resolvedProfile = this.profilesByPlayerId.get(player.playerId)!;

    // Las acciones de gestión completa se operan en Centro de Operaciones;
    // TRACK_MISSION y EQUIP_UNLOCK también se permiten en consulta rápida desde la estación.
    const requiresOpsTerminal =
      payload.action !== 'TRACK_MISSION' &&
      payload.action !== 'EQUIP_UNLOCK' &&
      payload.action !== 'REFRESH_CONTRACTS';

    if (
      requiresOpsTerminal &&
      !this.hooks.isPlayerNearStationTerminal(player, 'OPERATIONS_CONSOLE')
    ) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Acércate a la terminal del Centro de Operaciones para gestionar misiones, operaciones o reclamar recompensas.',
      });
      return false;
    }

    switch (payload.action) {
      case 'ACTIVATE_MISSION':
        return this.handleActivateMission(
          state,
          player,
          resolvedProfile,
          payload.missionId ?? ''
        );
      case 'ABANDON_MISSION':
        return this.handleAbandonMission(
          state,
          player,
          resolvedProfile,
          payload.missionId ?? ''
        );
      case 'TRACK_MISSION':
        return this.handleTrackMission(
          state,
          player,
          resolvedProfile,
          payload.missionId ?? ''
        );
      case 'CLAIM_MISSION_REWARD':
        return this.handleClaimMissionReward(
          state,
          player,
          resolvedProfile,
          payload.missionId ?? ''
        );
      case 'START_OPERATION':
        return this.handleStartOperation(
          state,
          player,
          resolvedProfile,
          payload.operationId as StationOperationId
        );
      case 'VERIFY_OPERATION_PHASE':
        return this.handleVerifyOperationPhase(state, player);
      case 'CLAIM_OPERATION_REWARD':
        return this.handleClaimOperationReward(state, player, resolvedProfile);
      case 'ACTIVATE_CONTRACT':
        return this.handleActivateContract(
          state,
          player,
          resolvedProfile,
          payload.contractId ?? ''
        );
      case 'CLAIM_CONTRACT_REWARD':
        return this.handleClaimContractReward(
          state,
          player,
          resolvedProfile,
          payload.contractId ?? ''
        );
      case 'EQUIP_UNLOCK':
        return this.handleEquipUnlock(
          state,
          player,
          resolvedProfile,
          payload.unlockKind!,
          payload.unlockId ?? ''
        );
      case 'REFRESH_CONTRACTS':
        this.ensureContractCyclesUpToDate(state, true);
        this.syncToSchema(state);
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: true,
          message: 'Contratos sincronizados con el reloj autoritativo del servidor.',
        });
        return true;
      default:
        return false;
    }
  }

  private handleActivateMission(
    state: ArenaRoomState,
    player: PlayerSchema,
    profile: MutablePlayerProgression,
    missionId: string
  ): boolean {
    const def = STATION_MISSION_BY_ID[missionId];
    if (!def) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Misión no encontrada en el catálogo.',
      });
      return false;
    }

    if (profile.rankIndex < def.activationConditions.minRankIndex) {
      const reqRank =
        AEGIS_REPUTATION_RANKS[def.activationConditions.minRankIndex - 1];
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `Misión bloqueada: requiere rango ${reqRank?.name ?? def.activationConditions.minRankIndex} en Aegis-Hex.`,
      });
      return false;
    }

    if (def.activationConditions.requiredMissionIds) {
      for (const reqId of def.activationConditions.requiredMissionIds) {
        if (!profile.claimedMissionIds.has(reqId)) {
          this.hooks.onActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message: 'Debes completar primero la misión prerrequisito.',
          });
          return false;
        }
      }
    }

    if (def.category === 'COOPERATIVE') {
      const coop = this.coopMissions.get(def.id);
      if (!coop) return false;
      if (coop.claimedAtByPlayerId.has(player.playerId)) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: 'Ya reclamaste esta misión cooperativa en la sesión actual.',
        });
        return false;
      }
      if (!coop.active && !coop.completed) {
        coop.active = true;
      }
      profile.trackedMissionId = def.id;
      this.dirty = true;
      this.syncToSchema(state);
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Misión cooperativa activada para la escuadra: ${def.name}.`,
      });
      return true;
    }

    // Individual o Especial
    if (profile.claimedMissionIds.has(def.id)) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Esta misión ya fue completada y reclamada.',
      });
      return false;
    }

    const existing = profile.individualMissions.get(def.id);
    if (existing && (existing.state === 'ACTIVE' || existing.state === 'COMPLETED')) {
      profile.trackedMissionId = def.id;
      this.dirty = true;
      this.syncToSchema(state);
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Misión ya activa y fijada en el seguimiento: ${def.name}.`,
      });
      return true;
    }

    const objectives: MutableObjectiveProgress[] = def.objectives.map((o) => {
      let initial = 0;
      if (o.eventType === 'EXPLORE_STATION_SECTORS') {
        initial = Math.min(o.targetCount, profile.visitedRooms.size);
      }
      return {
        id: o.id,
        current: initial,
        target: o.targetCount,
        completed: initial >= o.targetCount,
      };
    });

    const alreadyCompleted = objectives.every((o) => o.completed);
    profile.individualMissions.set(def.id, {
      missionId: def.id,
      state: alreadyCompleted ? 'COMPLETED' : 'ACTIVE',
      objectives,
      contributedActions: alreadyCompleted ? 1 : 0,
      claimedAtMs: 0,
    });
    profile.trackedMissionId = def.id;

    this.dirty = true;
    this.syncToSchema(state);
    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `Misión activada: ${def.name}.`,
    });
    return true;
  }

  private handleAbandonMission(
    state: ArenaRoomState,
    player: PlayerSchema,
    profile: MutablePlayerProgression,
    missionId: string
  ): boolean {
    const def = STATION_MISSION_BY_ID[missionId];
    if (!def || def.category === 'COOPERATIVE') {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Solo se pueden abandonar misiones individuales o especiales activas.',
      });
      return false;
    }
    const rt = profile.individualMissions.get(missionId);
    if (!rt || rt.state !== 'ACTIVE') {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'La misión no está activa.',
      });
      return false;
    }
    profile.individualMissions.delete(missionId);
    if (profile.trackedMissionId === missionId) {
      profile.trackedMissionId = '';
    }
    this.dirty = true;
    this.syncToSchema(state);
    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `Misión abandonada: ${def.name}.`,
    });
    return true;
  }

  private handleTrackMission(
    state: ArenaRoomState,
    player: PlayerSchema,
    profile: MutablePlayerProgression,
    missionId: string
  ): boolean {
    profile.trackedMissionId = missionId;
    this.dirty = true;
    this.syncToSchema(state);
    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: missionId
        ? `Objetivo fijado en HUD: ${STATION_MISSION_BY_ID[missionId]?.name ?? missionId}.`
        : 'Seguimiento de misión en HUD ocultado.',
    });
    return true;
  }

  private handleClaimMissionReward(
    state: ArenaRoomState,
    player: PlayerSchema,
    profile: MutablePlayerProgression,
    missionId: string
  ): boolean {
    const def = STATION_MISSION_BY_ID[missionId];
    if (!def) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Misión desconocida.',
      });
      return false;
    }

    // Protección anti-duplicado persistida por playerId
    if (profile.claimedMissionIds.has(def.id)) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Recompensa ya reclamada anteriormente para esta misión.',
      });
      return false;
    }

    if (def.category === 'COOPERATIVE') {
      const coop = this.coopMissions.get(def.id);
      if (!coop || !coop.completed) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: 'La misión cooperativa aún no ha completado sus objetivos verificados.',
        });
        return false;
      }
      const contrib = coop.contributionsByPlayerId.get(player.playerId) ?? 0;
      const minRequired = def.minCoopParticipationActions ?? 1;
      if (contrib < minRequired) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message:
            'Recompensa rechazada: requiere participación real verificada en la misión cooperativa.',
        });
        return false;
      }

      // Marcar reclamada atómicamente antes de acreditar recompensas
      const nowMs = this.getServerNowMs();
      profile.claimedMissionIds.add(def.id);
      coop.claimedAtByPlayerId.set(player.playerId, nowMs);
      profile.completedMissionsCount += 1;

      this.grantVerifiedRewards(state, player, profile, def.rewards, 'MISSION', def.id, def.name);
      this.dirty = true;
      this.syncToSchema(state);
      return true;
    }

    // Individual o Especial
    const rt = profile.individualMissions.get(def.id);
    if (!rt || rt.state !== 'COMPLETED' || !rt.objectives.every((o) => o.completed)) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'No puedes reclamar la recompensa hasta completar todos los objetivos.',
      });
      return false;
    }

    // Marcar reclamada atómicamente antes de acreditar
    const nowMs = this.getServerNowMs();
    rt.state = 'CLAIMED';
    rt.claimedAtMs = nowMs;
    profile.claimedMissionIds.add(def.id);
    profile.completedMissionsCount += 1;

    this.grantVerifiedRewards(state, player, profile, def.rewards, 'MISSION', def.id, def.name);
    this.dirty = true;
    this.syncToSchema(state);
    return true;
  }

  private handleStartOperation(
    state: ArenaRoomState,
    player: PlayerSchema,
    profile: MutablePlayerProgression,
    operationId: StationOperationId
  ): boolean {
    const def = STATION_OPERATION_BY_ID[operationId];
    if (!def) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Operación desconocida.',
      });
      return false;
    }

    if (profile.rankIndex < def.minRankIndex) {
      const reqRank = AEGIS_REPUTATION_RANKS[def.minRankIndex - 1];
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `Operación bloqueada: requiere rango ${reqRank?.name ?? def.minRankIndex}.`,
      });
      return false;
    }

    if (this.activeOperation && this.activeOperation.status === 'ACTIVE') {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `Ya hay una operación activa en la sala (${STATION_OPERATION_BY_ID[this.activeOperation.operationId].name}).`,
      });
      return false;
    }

    this.operationSeq += 1;
    const nowMs = this.getServerNowMs();
    const op: MutableRoomOperation = {
      operationId: def.id,
      instanceId: `${def.id}-${this.operationSeq}`,
      status: 'ACTIVE',
      currentPhaseIndex: 1,
      startedByName: player.name,
      startedAtMs: nowMs,
      completedAtMs: 0,
      phaseProgress: def.phases.map((p) => ({
        phaseIndex: p.phaseIndex,
        id: p.id,
        name: p.name,
        description: p.description,
        current: 0,
        target: p.objective.targetCount,
        completed: false,
      })),
      participants: new Map(),
    };
    this.activeOperation = op;

    this.dirty = true;
    this.syncToSchema(state);
    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `${def.name} iniciada (Fase 1/${def.phases.length}: ${def.phases[0].name}).`,
    });
    return true;
  }

  private handleVerifyOperationPhase(
    state: ArenaRoomState,
    player: PlayerSchema
  ): boolean {
    if (!this.activeOperation || this.activeOperation.status !== 'ACTIVE') {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'No hay ninguna operación activa en curso.',
      });
      return false;
    }
    const def = STATION_OPERATION_BY_ID[this.activeOperation.operationId];
    const phaseSpec = def.phases[this.activeOperation.currentPhaseIndex - 1];
    if (!phaseSpec) return false;

    if (phaseSpec.objective.eventType === 'KEEP_HANGAR_EXITS_OPEN') {
      if (!this.areAtLeastTwoHangarExitsOpen(state)) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message:
            'Verificación fallida: deben mantenerse abiertas al menos 2 salidas del Hangar Principal.',
        });
        return false;
      }
      this.recordGameplayEvent(state, player, 'KEEP_HANGAR_EXITS_OPEN', {
        amount: 1,
      });
      return true;
    }

    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: false,
      message:
        'Esta fase requiere completar su objetivo operativo real dentro de la estación.',
    });
    return false;
  }

  private handleClaimOperationReward(
    state: ArenaRoomState,
    player: PlayerSchema,
    profile: MutablePlayerProgression
  ): boolean {
    const op = this.activeOperation;
    if (!op || op.status !== 'COMPLETED') {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'La operación aún no ha completado todas sus fases.',
      });
      return false;
    }

    if (profile.claimedOperationInstanceIds.has(op.instanceId)) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Ya reclamaste la recompensa final de esta operación.',
      });
      return false;
    }

    const participant = op.participants.get(player.playerId);
    if (!participant || participant.contributionPoints <= 0) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Recompensa rechazada: requiere contribución real en las fases de la operación.',
      });
      return false;
    }

    const def = STATION_OPERATION_BY_ID[op.operationId];
    participant.rewardClaimed = true;
    profile.claimedOperationInstanceIds.add(op.instanceId);
    profile.completedOperationsCount += 1;

    this.grantVerifiedRewards(
      state,
      player,
      profile,
      def.finalRewards,
      'OPERATION',
      op.instanceId,
      def.name
    );
    this.dirty = true;
    this.syncToSchema(state);
    return true;
  }

  private handleActivateContract(
    state: ArenaRoomState,
    player: PlayerSchema,
    profile: MutablePlayerProgression,
    contractId: string
  ): boolean {
    this.ensureContractCyclesUpToDate(state, false);
    const tpl = CONTRACT_TEMPLATE_BY_ID[contractId];
    if (!tpl) return false;

    const cycleInfo = computeServerContractCycleInfo(this.getServerNowMs());
    const activeTemplates = selectActiveContractsForCycle(
      cycleInfo,
      this.isEmergencyOrInvasionActive(state)
    );
    if (!activeTemplates.some((c) => c.id === contractId)) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Este contrato no está disponible en el ciclo actual del servidor.',
      });
      return false;
    }

    const cycleId = this.resolveContractCycleId(tpl, cycleInfo);
    const cycleKey = `${cycleId}:${tpl.id}`;

    if (tpl.kind === 'COOPERATIVE') {
      let roomCtr = this.roomCoopContracts.get(cycleKey);
      if (!roomCtr) {
        roomCtr = {
          contractId: tpl.id,
          cycleId,
          active: true,
          completed: false,
          current: 0,
          target: tpl.objective.targetCount,
          contributionsByPlayerId: new Map(),
          claimedByPlayerId: new Set(),
        };
        this.roomCoopContracts.set(cycleKey, roomCtr);
      } else {
        roomCtr.active = true;
      }
      this.dirty = true;
      this.syncToSchema(state);
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Contrato cooperativo activado: ${tpl.name}.`,
      });
      return true;
    }

    if (profile.claimedContractCycleKeys.has(cycleKey)) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Ya completaste y reclamaste este contrato en el ciclo actual.',
      });
      return false;
    }

    const existing = profile.contractsByCycleKey.get(cycleKey);
    if (existing && (existing.state === 'ACTIVE' || existing.state === 'COMPLETED')) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Contrato ya activo: ${tpl.name}.`,
      });
      return true;
    }

    profile.contractsByCycleKey.set(cycleKey, {
      contractId: tpl.id,
      cycleId,
      state: 'ACTIVE',
      current: 0,
      target: tpl.objective.targetCount,
      contributedActions: 0,
    });
    this.dirty = true;
    this.syncToSchema(state);
    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `Contrato activado: ${tpl.name}.`,
    });
    return true;
  }

  private handleClaimContractReward(
    state: ArenaRoomState,
    player: PlayerSchema,
    profile: MutablePlayerProgression,
    contractId: string
  ): boolean {
    this.ensureContractCyclesUpToDate(state, false);
    const tpl = CONTRACT_TEMPLATE_BY_ID[contractId];
    if (!tpl) return false;
    const cycleInfo = computeServerContractCycleInfo(this.getServerNowMs());
    const cycleId = this.resolveContractCycleId(tpl, cycleInfo);
    const cycleKey = `${cycleId}:${tpl.id}`;

    if (profile.claimedContractCycleKeys.has(cycleKey)) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Recompensa de contrato ya reclamada en este ciclo.',
      });
      return false;
    }

    if (tpl.kind === 'COOPERATIVE') {
      const roomCtr = this.roomCoopContracts.get(cycleKey);
      if (!roomCtr || !roomCtr.completed) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: 'El contrato cooperativo aún no está completado.',
        });
        return false;
      }
      const contrib = roomCtr.contributionsByPlayerId.get(player.playerId) ?? 0;
      if (contrib < 1) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message:
            'Recompensa rechazada: requiere participación real en el contrato cooperativo.',
        });
        return false;
      }
      roomCtr.claimedByPlayerId.add(player.playerId);
      profile.claimedContractCycleKeys.add(cycleKey);
      profile.completedContractsCount += 1;
      this.grantVerifiedRewards(
        state,
        player,
        profile,
        tpl.rewards,
        'CONTRACT',
        cycleKey,
        tpl.name
      );
      this.dirty = true;
      this.syncToSchema(state);
      return true;
    }

    const rt = profile.contractsByCycleKey.get(cycleKey);
    if (!rt || rt.state !== 'COMPLETED' || rt.current < rt.target) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Completa el objetivo del contrato antes de reclamar la recompensa.',
      });
      return false;
    }

    rt.state = 'CLAIMED';
    profile.claimedContractCycleKeys.add(cycleKey);
    profile.completedContractsCount += 1;
    this.grantVerifiedRewards(
      state,
      player,
      profile,
      tpl.rewards,
      'CONTRACT',
      cycleKey,
      tpl.name
    );
    this.dirty = true;
    this.syncToSchema(state);
    return true;
  }

  private handleEquipUnlock(
    state: ArenaRoomState,
    player: PlayerSchema,
    profile: MutablePlayerProgression,
    unlockKind: 'COSMETIC' | 'BADGE' | 'TITLE' | 'VISUAL_DESIGN',
    unlockId: string
  ): boolean {
    if (unlockId !== '') {
      const spec = AEGIS_UNLOCK_BY_ID[unlockId];
      if (!spec || spec.kind !== unlockKind) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: 'Elemento de personalización incompatible.',
        });
        return false;
      }
      const hasUnlock =
        (unlockKind === 'COSMETIC' && profile.unlockedCosmetics.has(unlockId)) ||
        (unlockKind === 'BADGE' && profile.unlockedBadges.has(unlockId)) ||
        (unlockKind === 'TITLE' && profile.unlockedTitles.has(unlockId)) ||
        (unlockKind === 'VISUAL_DESIGN' &&
          profile.unlockedVisualDesigns.has(unlockId));
      if (!hasUnlock) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: 'Aún no has desbloqueado este elemento de progresión.',
        });
        return false;
      }
    }

    if (unlockKind === 'COSMETIC') profile.equippedCosmeticId = unlockId;
    if (unlockKind === 'BADGE') profile.equippedBadgeId = unlockId;
    if (unlockKind === 'TITLE') profile.equippedTitleId = unlockId;
    if (unlockKind === 'VISUAL_DESIGN') profile.equippedVisualDesignId = unlockId;

    this.dirty = true;
    this.syncToSchema(state);
    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: unlockId
        ? `Equipado: ${AEGIS_UNLOCK_BY_ID[unlockId]?.name ?? unlockId}.`
        : 'Personalización restablecida.',
    });
    return true;
  }

  // ────────────────────────────────────────────────────────────────────────────
  // GANCHO CENTRAL DE PROGRESO VERIFICADO (9 INSTALACIONES + COMBATE + INVASIONES)
  // ────────────────────────────────────────────────────────────────────────────

  public recordGameplayEvent(
    state: ArenaRoomState,
    player: PlayerSchema,
    eventType: MissionObjectiveEventType,
    meta: GameplayEventMeta = {}
  ): void {
    const profile = this.profilesByPlayerId.get(player.playerId);
    if (!profile) return;
    const amount = Math.max(1, Math.floor(meta.amount ?? 1));
    let anyChanged = false;

    // 1. Misiones individuales / especiales activas del jugador
    profile.individualMissions.forEach((rt) => {
      if (rt.state !== 'ACTIVE') return;
      const def = STATION_MISSION_BY_ID[rt.missionId];
      if (!def) return;
      let missionChanged = false;
      for (let i = 0; i < def.objectives.length; i += 1) {
        const spec = def.objectives[i];
        const obj = rt.objectives[i];
        if (!obj || obj.completed) continue;
        if (!this.doesEventMatchObjective(spec, eventType, meta)) continue;
        obj.current = Math.min(obj.target, obj.current + amount);
        if (obj.current >= obj.target) {
          obj.completed = true;
        }
        rt.contributedActions += 1;
        missionChanged = true;
      }
      if (missionChanged) {
        anyChanged = true;
        if (rt.objectives.every((o) => o.completed)) {
          rt.state = 'COMPLETED';
          this.hooks.onCombatEvent({
            kind: 'MISSION_COMPLETED',
            sessionId: player.sessionId,
            x: player.x,
            y: player.y,
            label: `Misión completada: ${def.name}`,
          });
        }
      }
    });

    // 2. Misiones cooperativas activas de la sala
    this.coopMissions.forEach((coop) => {
      if (!coop.active || coop.completed) return;
      const def = STATION_MISSION_BY_ID[coop.missionId];
      if (!def) return;
      let missionChanged = false;
      for (let i = 0; i < def.objectives.length; i += 1) {
        const spec = def.objectives[i];
        const obj = coop.objectives[i];
        if (!obj || obj.completed) continue;
        if (!this.doesEventMatchObjective(spec, eventType, meta)) continue;
        obj.current = Math.min(obj.target, obj.current + amount);
        if (obj.current >= obj.target) {
          obj.completed = true;
        }
        const prev = coop.contributionsByPlayerId.get(player.playerId) ?? 0;
        coop.contributionsByPlayerId.set(player.playerId, prev + 1);
        missionChanged = true;
      }
      if (missionChanged) {
        anyChanged = true;
        if (coop.objectives.every((o) => o.completed)) {
          coop.completed = true;
          this.hooks.onCombatEvent({
            kind: 'MISSION_COMPLETED',
            sessionId: player.sessionId,
            x: player.x,
            y: player.y,
            label: `Misión cooperativa completada: ${def.name}`,
          });
        }
      }
    });

    // 3. Contratos activos (individuales y cooperativos del ciclo actual)
    const cycleInfo = computeServerContractCycleInfo(this.getServerNowMs());
    const activeTemplates = selectActiveContractsForCycle(
      cycleInfo,
      this.isEmergencyOrInvasionActive(state)
    );
    for (const tpl of activeTemplates) {
      const cycleId = this.resolveContractCycleId(tpl, cycleInfo);
      const cycleKey = `${cycleId}:${tpl.id}`;
      if (!this.doesEventMatchObjective(tpl.objective, eventType, meta)) {
        continue;
      }

      if (tpl.kind === 'COOPERATIVE') {
        const roomCtr = this.roomCoopContracts.get(cycleKey);
        if (roomCtr && roomCtr.active && !roomCtr.completed) {
          roomCtr.current = Math.min(roomCtr.target, roomCtr.current + amount);
          const prev = roomCtr.contributionsByPlayerId.get(player.playerId) ?? 0;
          roomCtr.contributionsByPlayerId.set(player.playerId, prev + 1);
          anyChanged = true;
          if (roomCtr.current >= roomCtr.target) {
            roomCtr.completed = true;
            this.hooks.onCombatEvent({
              kind: 'CONTRACT_COMPLETED',
              sessionId: player.sessionId,
              x: player.x,
              y: player.y,
              label: `Contrato cooperativo completado: ${tpl.name}`,
            });
          }
        }
      } else {
        const indCtr = profile.contractsByCycleKey.get(cycleKey);
        if (indCtr && indCtr.state === 'ACTIVE') {
          indCtr.current = Math.min(indCtr.target, indCtr.current + amount);
          indCtr.contributedActions += 1;
          anyChanged = true;
          if (indCtr.current >= indCtr.target) {
            indCtr.state = 'COMPLETED';
            this.hooks.onCombatEvent({
              kind: 'CONTRACT_COMPLETED',
              sessionId: player.sessionId,
              x: player.x,
              y: player.y,
              label: `Contrato completado: ${tpl.name}`,
            });
          }
        }
      }
    }

    // 4. Operación multifase activa de la sala
    if (this.activeOperation && this.activeOperation.status === 'ACTIVE') {
      const op = this.activeOperation;
      const opDef = STATION_OPERATION_BY_ID[op.operationId];
      const phaseIdx = op.currentPhaseIndex - 1;
      const phaseSpec = opDef.phases[phaseIdx];
      const phaseState = op.phaseProgress[phaseIdx];
      if (
        phaseSpec &&
        phaseState &&
        !phaseState.completed &&
        this.doesEventMatchObjective(phaseSpec.objective, eventType, meta)
      ) {
        phaseState.current = Math.min(
          phaseState.target,
          phaseState.current + amount
        );
        const existingPart = op.participants.get(player.playerId);
        if (existingPart) {
          existingPart.name = player.name;
          existingPart.contributionPoints += amount;
        } else {
          op.participants.set(player.playerId, {
            playerId: player.playerId,
            name: player.name,
            contributionPoints: amount,
            rewardClaimed: false,
          });
        }
        anyChanged = true;

        if (phaseState.current >= phaseState.target) {
          phaseState.completed = true;
          // Bonus de reputación de fase a participantes reales
          op.participants.forEach((pEntry) => {
            if (pEntry.contributionPoints <= 0) return;
            const pProf = this.profilesByPlayerId.get(pEntry.playerId);
            if (pProf) {
              const pSchema = this.findPlayerSchemaByPlayerId(state, pEntry.playerId);
              this.addReputationAndStationXp(
                state,
                pSchema,
                pProf,
                phaseSpec.phaseBonusReputation,
                phaseSpec.phaseBonusReputation
              );
            }
          });

          this.hooks.onCombatEvent({
            kind: 'OPERATION_PHASE_COMPLETED',
            sessionId: player.sessionId,
            x: player.x,
            y: player.y,
            label: `${opDef.name} — ${phaseSpec.name} completada`,
          });

          if (op.currentPhaseIndex < opDef.phases.length) {
            op.currentPhaseIndex += 1;
          } else {
            op.status = 'COMPLETED';
            op.completedAtMs = this.getServerNowMs();
            this.completedOperationsCount += 1;
            this.hooks.onCombatEvent({
              kind: 'OPERATION_COMPLETED',
              sessionId: player.sessionId,
              x: player.x,
              y: player.y,
              label: `Operación completada: ${opDef.name}`,
            });
            // Notificar a todos los participantes reales para misiones cooperativas de operación
            op.participants.forEach((pEntry) => {
              if (pEntry.contributionPoints <= 0) return;
              const pSchema = this.findPlayerSchemaByPlayerId(
                state,
                pEntry.playerId
              );
              if (pSchema) {
                this.recordGameplayEvent(
                  state,
                  pSchema,
                  'COMPLETE_COOP_OPERATION',
                  { amount: 1 }
                );
              }
            });
          }
        }
      }
    }

    if (anyChanged) {
      this.dirty = true;
      this.syncToSchema(state);
    }
  }

  // ────────────────────────────────────────────────────────────────────────────
  // GANCHOS SEMÁNTICOS PARA TODAS LAS INSTALACIONES Y SISTEMAS (SECCIÓN 8)
  // ────────────────────────────────────────────────────────────────────────────

  public onGroundEnemyKilled(
    state: ArenaRoomState,
    killer: PlayerSchema,
    enemyClass: AnyGroundEnemyClassId
  ): void {
    this.recordGameplayEvent(state, killer, 'ELIMINATE_INVADERS', {
      amount: 1,
      enemyClass,
    });
    this.recordGameplayEvent(state, killer, 'ELIMINATE_ENEMY_CLASS', {
      amount: 1,
      enemyClass,
    });
    if (enemyClass === 'SABOTEUR' || enemyClass === 'DEMOLITION') {
      this.recordGameplayEvent(state, killer, 'ELIMINATE_SPECIAL_UNITS', {
        amount: 1,
        enemyClass,
      });
    }
    this.recordGameplayEvent(state, killer, 'DEFEND_ARSENAL', { amount: 1 });
  }

  public onHoloTrainingHit(state: ArenaRoomState, player: PlayerSchema): void {
    this.recordGameplayEvent(state, player, 'TRAIN_HOLO_DRONES', { amount: 1 });
  }

  public onSabotageDeviceDisarmed(
    state: ArenaRoomState,
    player: PlayerSchema
  ): void {
    this.recordGameplayEvent(state, player, 'DISARM_SABOTAGE_DEVICE', {
      amount: 1,
    });
    this.recordGameplayEvent(state, player, 'RECOVER_COMPROMISED_TERMINAL', {
      amount: 1,
    });
  }

  public onSabotageResolved(
    state: ArenaRoomState,
    player: PlayerSchema,
    affectedRoomId?: StationRoomId
  ): void {
    this.recordGameplayEvent(state, player, 'RECOVER_COMPROMISED_TERMINAL', {
      amount: 1,
      roomId: affectedRoomId,
    });
    this.recordGameplayEvent(state, player, 'DISARM_SABOTAGE_DEVICE', {
      amount: 1,
      roomId: affectedRoomId,
    });
    if (affectedRoomId === 'COMMUNICATIONS') {
      this.recordGameplayEvent(state, player, 'RECOVER_COMMUNICATIONS', {
        amount: 1,
        roomId: affectedRoomId,
      });
    }
    if (affectedRoomId === 'REACTOR') {
      this.recordGameplayEvent(state, player, 'STABILIZE_REACTOR', {
        amount: 1,
        roomId: affectedRoomId,
      });
    }
  }

  public onDamagedSystemOrBreachRepaired(
    state: ArenaRoomState,
    player: PlayerSchema,
    targetKind: string
  ): void {
    this.recordGameplayEvent(state, player, 'REPAIR_DAMAGED_SYSTEM', {
      amount: 1,
      targetKind,
    });
    if (targetKind === 'TERMINAL' || targetKind === 'COMMUNICATIONS') {
      this.recordGameplayEvent(state, player, 'RECOVER_COMPROMISED_TERMINAL', {
        amount: 1,
        targetKind,
      });
    }
    if (targetKind === 'COMMUNICATIONS') {
      this.recordGameplayEvent(state, player, 'RECOVER_COMMUNICATIONS', {
        amount: 1,
        targetKind,
      });
    }
  }

  public onInvasionWaveCleared(
    state: ArenaRoomState,
    participantPlayerIds: ReadonlySet<string>
  ): void {
    participantPlayerIds.forEach((pid) => {
      const p = this.findPlayerSchemaByPlayerId(state, pid);
      if (p) {
        this.recordGameplayEvent(state, p, 'CLEAR_INVASION_WAVE', { amount: 1 });
      }
    });
  }

  public onInvasionCompleted(
    state: ArenaRoomState,
    intensity: InvasionIntensity,
    facilitiesIntact: boolean,
    participantPlayerIds: ReadonlySet<string>
  ): void {
    participantPlayerIds.forEach((pid) => {
      const p = this.findPlayerSchemaByPlayerId(state, pid);
      if (!p) return;
      this.recordGameplayEvent(state, p, 'KEEP_STATION_OPERATIONAL', {
        amount: 1,
        intensity,
      });
      if (intensity === 'HIGH' || intensity === 'EXTREME') {
        this.recordGameplayEvent(state, p, 'SURVIVE_HIGH_INTENSITY_INVASION', {
          amount: 1,
          intensity,
        });
      }
      if (facilitiesIntact) {
        this.recordGameplayEvent(state, p, 'COMPLETE_WITHOUT_FACILITY_LOSS', {
          amount: 1,
          facilitiesIntact: true,
        });
      }
    });
  }

  public onFacilityAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    facilityId: StationFacilityId,
    actionDetail: string
  ): void {
    switch (facilityId) {
      case 'HANGAR':
        this.recordGameplayEvent(state, player, 'USE_HANGAR_SERVICE', {
          amount: 1,
        });
        if (actionDetail === 'QUICK_REPAIR') {
          this.recordGameplayEvent(state, player, 'REPAIR_DAMAGED_SYSTEM', {
            amount: 1,
          });
        }
        break;
      case 'WORKSHOP':
        this.recordGameplayEvent(state, player, 'USE_WORKSHOP_SERVICE', {
          amount: 1,
        });
        this.recordGameplayEvent(state, player, 'REPAIR_DAMAGED_SYSTEM', {
          amount: 1,
        });
        break;
      case 'REACTOR':
        this.recordGameplayEvent(state, player, 'INSPECT_REACTOR', {
          amount: 1,
        });
        if (
          actionDetail === 'STABILIZE_FREE' ||
          actionDetail === 'COOLANT_FLUSH' ||
          actionDetail === 'TOGGLE_SAFE_MODE'
        ) {
          this.recordGameplayEvent(state, player, 'STABILIZE_REACTOR', {
            amount: 1,
          });
          this.recordGameplayEvent(state, player, 'DEFEND_REACTOR_SEC', {
            amount: 5,
            roomId: 'REACTOR',
          });
        }
        break;
      case 'SECURITY':
        this.recordGameplayEvent(state, player, 'USE_SECURITY_SYSTEM', {
          amount: 1,
        });
        break;
      case 'INFIRMARY':
        this.recordGameplayEvent(state, player, 'USE_INFIRMARY_CARE', {
          amount: 1,
        });
        break;
      case 'ARSENAL':
        this.recordGameplayEvent(state, player, 'DEFEND_ARSENAL', {
          amount: 1,
          roomId: 'ARSENAL',
        });
        break;
      case 'LABORATORY':
        if (actionDetail === 'SYNTHESIZE_SAMPLE' || actionDetail === 'ANALYZE_SAMPLE') {
          this.recordGameplayEvent(state, player, 'RECOVER_RESEARCH_SAMPLE', {
            amount: 1,
          });
        }
        if (
          actionDetail === 'ANALYZE_SAMPLE' ||
          actionDetail === 'ADVANCE_RESEARCH'
        ) {
          this.recordGameplayEvent(state, player, 'COMPLETE_LAB_ANALYSIS', {
            amount: 1,
          });
        }
        if (actionDetail === 'CONTRIBUTE_COOP_PROJECT') {
          this.recordGameplayEvent(state, player, 'CONTRIBUTE_COOP_SCIENCE', {
            amount: 1,
          });
          this.recordGameplayEvent(state, player, 'COMPLETE_LAB_ANALYSIS', {
            amount: 1,
          });
        }
        break;
      case 'COMMUNICATIONS':
        if (actionDetail === 'SCAN_ANOMALY') {
          this.recordGameplayEvent(state, player, 'INVESTIGATE_ANOMALY', {
            amount: 1,
          });
          this.recordGameplayEvent(state, player, 'RECOVER_COMMUNICATIONS', {
            amount: 1,
          });
        } else if (actionDetail === 'SCAN_SECTOR') {
          this.recordGameplayEvent(state, player, 'RECOVER_COMMUNICATIONS', {
            amount: 1,
          });
        }
        break;
      case 'OPERATIONS':
        this.recordGameplayEvent(state, player, 'DEFEND_OPERATIONS_SEC', {
          amount: 5,
          roomId: 'OPERATIONS_CENTER',
        });
        break;
    }
  }

  // ────────────────────────────────────────────────────────────────────────────
  // RECOMPENSAS, REPUTACIÓN Y DESBLOQUEOS
  // ────────────────────────────────────────────────────────────────────────────

  private grantVerifiedRewards(
    state: ArenaRoomState,
    player: PlayerSchema,
    profile: MutablePlayerProgression,
    rewards: MissionRewardSpec,
    kind: 'MISSION' | 'OPERATION' | 'CONTRACT',
    refId: string,
    labelName: string
  ): void {
    // 1. Economía existente (Piezas y Módulos) sin duplicar sistemas
    if (rewards.parts > 0 || rewards.modules > 0) {
      this.hooks.grantResources(
        player,
        rewards.modules,
        rewards.parts,
        `Recompensa: ${labelName}`
      );
    }

    // 2. Muestra científica en inventario existente de Laboratorio
    if (rewards.sampleId) {
      this.grantLabSampleToPlayer(player, rewards.sampleId);
    }

    // 3. Cosméticos, insignias, títulos, diseños visuales y perfiles
    if (rewards.cosmeticId) profile.unlockedCosmetics.add(rewards.cosmeticId);
    if (rewards.badgeId) profile.unlockedBadges.add(rewards.badgeId);
    if (rewards.titleId) profile.unlockedTitles.add(rewards.titleId);
    if (rewards.visualDesignId) {
      profile.unlockedVisualDesigns.add(rewards.visualDesignId);
    }
    if (rewards.profileUnlockId) {
      profile.unlockedProfiles.add(rewards.profileUnlockId);
    }

    // 4. Reputación y XP de estación (independiente de evolución de nave)
    this.addReputationAndStationXp(
      state,
      player,
      profile,
      rewards.reputation,
      rewards.stationXp
    );

    // 5. Historial
    this.historySeq += 1;
    profile.history.unshift({
      id: `HIST-${this.historySeq}`,
      kind,
      refId,
      name: labelName,
      completedAtMs: this.getServerNowMs(),
      reputationEarned: rewards.reputation,
      partsEarned: rewards.parts,
      modulesEarned: rewards.modules,
    });
    if (profile.history.length > 25) {
      profile.history.length = 25;
    }

    this.hooks.onCombatEvent({
      kind: 'MISSION_REWARD_CLAIMED',
      sessionId: player.sessionId,
      x: player.x,
      y: player.y,
      amount: rewards.reputation,
      label: `${labelName} (+${rewards.parts}P / +${rewards.modules}M / +${rewards.reputation} Rep)`,
    });

    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'RESOURCE',
      accepted: true,
      partsAdded: rewards.parts,
      modulesAdded: rewards.modules,
      sourceLabel: labelName,
      message: `Recompensa reclamada (${labelName}): +${rewards.parts} Piezas, +${rewards.modules} Módulos, +${rewards.reputation} Reputación Aegis.`,
    });
  }

  private addReputationAndStationXp(
    state: ArenaRoomState,
    player: PlayerSchema | null,
    profile: MutablePlayerProgression,
    reputationDelta: number,
    stationXpDelta: number
  ): void {
    const prevRank = profile.rankIndex;
    profile.reputation = Math.max(
      0,
      profile.reputation + Math.max(0, Math.floor(reputationDelta))
    );
    profile.stationXp = Math.max(
      0,
      profile.stationXp + Math.max(0, Math.floor(stationXpDelta))
    );

    const rankInfo = resolveAegisRankForReputation(profile.reputation);
    profile.rankIndex = rankInfo.currentRank.rankIndex;

    if (profile.rankIndex > prevRank) {
      this.grantRankUnlocksUpTo(profile, profile.rankIndex);
      if (player) {
        this.hooks.onCombatEvent({
          kind: 'REPUTATION_RANK_UP',
          sessionId: player.sessionId,
          x: player.x,
          y: player.y,
          amount: profile.rankIndex,
          label: `Rango Aegis-Hex ascendido: ${rankInfo.currentRank.name}`,
        });
      }
    }
    void state;
  }

  public grantCampaignReputation(
    state: ArenaRoomState,
    player: PlayerSchema,
    reputationDelta: number
  ): void {
    const cleanDelta = Math.max(0, Math.round(reputationDelta));
    if (cleanDelta <= 0) {
      return;
    }
    let profile = this.profilesByPlayerId.get(player.playerId);
    if (!profile) {
      this.registerPlayer(state, player);
      profile = this.profilesByPlayerId.get(player.playerId);
    }
    if (!profile) {
      return;
    }
    this.addReputationAndStationXp(state, player, profile, cleanDelta, cleanDelta);
    this.dirty = true;
    this.syncToSchema(state);
  }

  private grantRankUnlocksUpTo(
    profile: MutablePlayerProgression,
    targetRankIndex: number
  ): void {
    for (const rank of AEGIS_REPUTATION_RANKS) {
      if (rank.rankIndex <= targetRankIndex) {
        profile.unlockedBadges.add(rank.unlockBadgeId);
        profile.unlockedTitles.add(rank.unlockTitleId);
        if (rank.unlockCosmeticId) {
          profile.unlockedCosmetics.add(rank.unlockCosmeticId);
        }
        if (rank.unlockVisualDesignId) {
          profile.unlockedVisualDesigns.add(rank.unlockVisualDesignId);
        }
        if (rank.unlockProfileId) {
          profile.unlockedProfiles.add(rank.unlockProfileId);
        }
      }
    }
  }

  private grantLabSampleToPlayer(
    player: PlayerSchema,
    sampleId: LabSampleId
  ): void {
    const existing = splitCsv(player.economy.availableLabSamplesCsv);
    if (!existing.includes(sampleId)) {
      existing.push(sampleId);
      player.economy.availableLabSamplesCsv = joinCsv(existing);
    }
  }

  // ────────────────────────────────────────────────────────────────────────────
  // CICLOS DE CONTRATOS Y SINCRONIZACIÓN COLYSEUS
  // ────────────────────────────────────────────────────────────────────────────

  private isEmergencyOrInvasionActive(state: ArenaRoomState): boolean {
    const phase = state.invasion?.phase ?? 'STANDBY';
    return (
      phase === 'ALERT' ||
      phase === 'PREPARATION' ||
      phase === 'BREACH' ||
      phase === 'INVASION' ||
      phase === 'CONTAINMENT' ||
      phase === 'RECOVERY'
    );
  }

  private areAtLeastTwoHangarExitsOpen(state: ArenaRoomState): boolean {
    const locked = new Set(splitCsv(state.stationSystems.lockedDoorsCsv));
    let openCount = 0;
    for (const doorId of HANGAR_EXIT_DOOR_IDS) {
      if (!locked.has(doorId)) {
        openCount += 1;
      }
    }
    return openCount >= 2;
  }

  private resolveContractCycleId(
    tpl: ContractTemplateSpec,
    cycleInfo: ReturnType<typeof computeServerContractCycleInfo>
  ): string {
    if (tpl.kind === 'DAILY') return cycleInfo.dailyCycleId;
    if (tpl.kind === 'WEEKLY') return cycleInfo.weeklyCycleId;
    if (tpl.kind === 'EMERGENCY') return `EMERG-${cycleInfo.dailyCycleId}`;
    return `COOP-${cycleInfo.dailyCycleId}`;
  }

  private ensureContractCyclesUpToDate(
    state: ArenaRoomState,
    force: boolean
  ): void {
    const cycleInfo = computeServerContractCycleInfo(this.getServerNowMs());
    const emergencyActive = this.isEmergencyOrInvasionActive(state);
    if (
      !force &&
      cycleInfo.dailyCycleId === this.lastSyncedDailyCycleId &&
      cycleInfo.weeklyCycleId === this.lastSyncedWeeklyCycleId &&
      emergencyActive === this.lastEmergencyActive
    ) {
      return;
    }

    this.lastSyncedDailyCycleId = cycleInfo.dailyCycleId;
    this.lastSyncedWeeklyCycleId = cycleInfo.weeklyCycleId;
    this.lastEmergencyActive = emergencyActive;

    const activeTemplates = selectActiveContractsForCycle(
      cycleInfo,
      emergencyActive
    );
    for (const tpl of activeTemplates) {
      if (tpl.kind === 'COOPERATIVE') {
        const cycleId = this.resolveContractCycleId(tpl, cycleInfo);
        const key = `${cycleId}:${tpl.id}`;
        if (!this.roomCoopContracts.has(key)) {
          this.roomCoopContracts.set(key, {
            contractId: tpl.id,
            cycleId,
            active: true, // Contratos cooperativos activos desde el inicio del ciclo
            completed: false,
            current: 0,
            target: tpl.objective.targetCount,
            contributionsByPlayerId: new Map(),
            claimedByPlayerId: new Set(),
          });
        }
      }
    }

    this.profilesByPlayerId.forEach((profile) => {
      this.ensurePlayerContractsForCurrentCycle(state, profile);
    });

    this.dirty = true;
  }

  private ensurePlayerContractsForCurrentCycle(
    state: ArenaRoomState,
    profile: MutablePlayerProgression
  ): void {
    const cycleInfo = computeServerContractCycleInfo(this.getServerNowMs());
    const activeTemplates = selectActiveContractsForCycle(
      cycleInfo,
      this.isEmergencyOrInvasionActive(state)
    );
    for (const tpl of activeTemplates) {
      if (tpl.kind === 'COOPERATIVE') continue;
      const cycleId = this.resolveContractCycleId(tpl, cycleInfo);
      const key = `${cycleId}:${tpl.id}`;
      if (!profile.contractsByCycleKey.has(key)) {
        profile.contractsByCycleKey.set(key, {
          contractId: tpl.id,
          cycleId,
          state: profile.claimedContractCycleKeys.has(key)
            ? 'CLAIMED'
            : 'AVAILABLE',
          current: 0,
          target: tpl.objective.targetCount,
          contributedActions: 0,
        });
      }
    }
  }

  private doesEventMatchObjective(
    spec: MissionObjectiveSpec,
    eventType: MissionObjectiveEventType,
    meta: GameplayEventMeta
  ): boolean {
    if (spec.eventType !== eventType) return false;
    if (spec.enemyClasses && spec.enemyClasses.length > 0) {
      if (!meta.enemyClass || !spec.enemyClasses.includes(meta.enemyClass)) {
        return false;
      }
    }
    if (spec.minIntensity) {
      const actual = meta.intensity ? INTENSITY_ORDER[meta.intensity] : 0;
      if (actual < INTENSITY_ORDER[spec.minIntensity]) {
        return false;
      }
    }
    if (spec.roomId && meta.roomId && spec.roomId !== meta.roomId) {
      return false;
    }
    return true;
  }

  private findPlayerSchemaByPlayerId(
    state: ArenaRoomState,
    playerId: string
  ): PlayerSchema | null {
    let found: PlayerSchema | null = null;
    state.players.forEach((p) => {
      if (p.playerId === playerId) {
        found = p;
      }
    });
    return found;
  }

  private findAnyActivePlayer(state: ArenaRoomState): PlayerSchema | null {
    let found: PlayerSchema | null = null;
    state.players.forEach((p) => {
      if (!found && !p.isDefeated) {
        found = p;
      }
    });
    return found;
  }

  private buildPlayerSummarySnapshot(
    state: ArenaRoomState,
    profile: MutablePlayerProgression
  ): PlayerProgressionSummarySnapshot {
    const rankInfo = resolveAegisRankForReputation(profile.reputation);
    const cycleInfo = computeServerContractCycleInfo(this.getServerNowMs());
    const activeTemplates = selectActiveContractsForCycle(
      cycleInfo,
      this.isEmergencyOrInvasionActive(state)
    );

    const missions: MissionRuntimeSnapshot[] = STATION_MISSION_CATALOG.map(
      (def) => {
        const isLocked = profile.rankIndex < def.activationConditions.minRankIndex;
        if (def.category === 'COOPERATIVE') {
          const coop = this.coopMissions.get(def.id);
          const claimedAt = coop?.claimedAtByPlayerId.get(profile.playerId) ?? 0;
          const isClaimed =
            profile.claimedMissionIds.has(def.id) || claimedAt > 0;
          let mState: MissionLifecycleState = 'AVAILABLE';
          if (isClaimed) mState = 'CLAIMED';
          else if (isLocked) mState = 'LOCKED';
          else if (coop?.completed) mState = 'COMPLETED';
          else if (coop?.active) mState = 'ACTIVE';

          const objectives: ObjectiveProgressSnapshot[] = def.objectives.map(
            (spec, idx) => {
              const obj = coop?.objectives[idx];
              return {
                id: spec.id,
                description: spec.description,
                current: obj?.current ?? 0,
                target: spec.targetCount,
                completed: obj?.completed ?? false,
              };
            }
          );
          const totalPct = objectives.reduce(
            (acc, o) => acc + Math.min(1, o.current / Math.max(1, o.target)),
            0
          );
          return {
            missionId: def.id,
            state: mState,
            objectives,
            progressPct: Math.round(
              (totalPct / Math.max(1, objectives.length)) * 100
            ),
            tracked: profile.trackedMissionId === def.id,
            contributedActions:
              coop?.contributionsByPlayerId.get(profile.playerId) ?? 0,
            contributorsCount: coop?.contributionsByPlayerId.size ?? 0,
            claimedAtMs: claimedAt,
          };
        }

        const rt = profile.individualMissions.get(def.id);
        let mState: MissionLifecycleState = 'AVAILABLE';
        if (profile.claimedMissionIds.has(def.id) || rt?.state === 'CLAIMED') {
          mState = 'CLAIMED';
        } else if (isLocked) {
          mState = 'LOCKED';
        } else if (rt?.state === 'COMPLETED') {
          mState = 'COMPLETED';
        } else if (rt?.state === 'ACTIVE') {
          mState = 'ACTIVE';
        }

        const objectives: ObjectiveProgressSnapshot[] = def.objectives.map(
          (spec, idx) => {
            const obj = rt?.objectives[idx];
            return {
              id: spec.id,
              description: spec.description,
              current:
                mState === 'CLAIMED'
                  ? spec.targetCount
                  : (obj?.current ?? 0),
              target: spec.targetCount,
              completed:
                mState === 'CLAIMED' ? true : (obj?.completed ?? false),
            };
          }
        );
        const totalPct = objectives.reduce(
          (acc, o) => acc + Math.min(1, o.current / Math.max(1, o.target)),
          0
        );
        return {
          missionId: def.id,
          state: mState,
          objectives,
          progressPct: Math.round(
            (totalPct / Math.max(1, objectives.length)) * 100
          ),
          tracked: profile.trackedMissionId === def.id,
          contributedActions: rt?.contributedActions ?? 0,
          contributorsCount: rt && rt.contributedActions > 0 ? 1 : 0,
          claimedAtMs: rt?.claimedAtMs ?? 0,
        };
      }
    );

    const contracts: ContractRuntimeSnapshot[] = activeTemplates.map((tpl) => {
      const cycleId = this.resolveContractCycleId(tpl, cycleInfo);
      const cycleKey = `${cycleId}:${tpl.id}`;
      const resetsInMs =
        tpl.kind === 'WEEKLY'
          ? cycleInfo.weeklyResetsInMs
          : cycleInfo.dailyResetsInMs;

      if (tpl.kind === 'COOPERATIVE') {
        const roomCtr = this.roomCoopContracts.get(cycleKey);
        const claimed = profile.claimedContractCycleKeys.has(cycleKey);
        let cState: ContractRuntimeSnapshot['state'] = 'AVAILABLE';
        if (claimed) cState = 'CLAIMED';
        else if (roomCtr?.completed) cState = 'COMPLETED';
        else if (roomCtr?.active) cState = 'ACTIVE';
        return {
          contractId: tpl.id,
          cycleId,
          kind: tpl.kind,
          name: tpl.name,
          description: tpl.description,
          facilityId: tpl.facilityId,
          state: cState,
          current: roomCtr?.current ?? 0,
          target: tpl.objective.targetCount,
          rewards: tpl.rewards,
          resetsInMs,
          contributedActions:
            roomCtr?.contributionsByPlayerId.get(profile.playerId) ?? 0,
        };
      }

      const indCtr = profile.contractsByCycleKey.get(cycleKey);
      const claimed = profile.claimedContractCycleKeys.has(cycleKey);
      return {
        contractId: tpl.id,
        cycleId,
        kind: tpl.kind,
        name: tpl.name,
        description: tpl.description,
        facilityId: tpl.facilityId,
        state: claimed ? 'CLAIMED' : (indCtr?.state ?? 'AVAILABLE'),
        current: claimed
          ? tpl.objective.targetCount
          : (indCtr?.current ?? 0),
        target: tpl.objective.targetCount,
        rewards: tpl.rewards,
        resetsInMs,
        contributedActions: indCtr?.contributedActions ?? 0,
      };
    });

    return {
      playerId: profile.playerId,
      sessionId: profile.sessionId,
      name: profile.name,
      reputation: profile.reputation,
      stationXp: profile.stationXp,
      rankIndex: rankInfo.currentRank.rankIndex,
      rankId: rankInfo.currentRank.id,
      rankName: rankInfo.currentRank.name,
      nextRankName: rankInfo.nextRank?.name ?? null,
      rankProgressPct: rankInfo.progressPct,
      reputationToNext: rankInfo.reputationToNext,
      completedMissionsCount: profile.completedMissionsCount,
      completedOperationsCount: profile.completedOperationsCount,
      completedContractsCount: profile.completedContractsCount,
      trackedMissionId: profile.trackedMissionId,
      unlockedCosmetics: Array.from(profile.unlockedCosmetics),
      unlockedBadges: Array.from(profile.unlockedBadges),
      unlockedTitles: Array.from(profile.unlockedTitles),
      unlockedVisualDesigns: Array.from(profile.unlockedVisualDesigns),
      unlockedProfiles: Array.from(profile.unlockedProfiles),
      equippedCosmeticId: profile.equippedCosmeticId,
      equippedBadgeId: profile.equippedBadgeId,
      equippedTitleId: profile.equippedTitleId,
      equippedVisualDesignId: profile.equippedVisualDesignId,
      visitedRooms: Array.from(profile.visitedRooms),
      missions,
      contracts,
      history: profile.history.slice(0, 15),
    };
  }

  public syncToSchema(state: ArenaRoomState): void {
    const mp = state.missionsProgression;
    if (!mp) return;
    const cycleInfo = computeServerContractCycleInfo(this.getServerNowMs());
    mp.serverClockMs = cycleInfo.serverNowMs;
    mp.dailyCycleId = cycleInfo.dailyCycleId;
    mp.dailyResetsInMs = cycleInfo.dailyResetsInMs;
    mp.weeklyCycleId = cycleInfo.weeklyCycleId;
    mp.weeklyResetsInMs = cycleInfo.weeklyResetsInMs;
    mp.persistenceMode = this.persistenceMode;
    mp.completedOperationsCount = this.completedOperationsCount;

    if (this.activeOperation) {
      const def = STATION_OPERATION_BY_ID[this.activeOperation.operationId];
      const participantsObj: Record<
        string,
        {
          playerId: string;
          name: string;
          contributionPoints: number;
          rewardClaimed: boolean;
        }
      > = {};
      this.activeOperation.participants.forEach((v, k) => {
        participantsObj[k] = {
          playerId: v.playerId,
          name: v.name,
          contributionPoints: v.contributionPoints,
          rewardClaimed: v.rewardClaimed,
        };
      });
      const opSnapshot: RoomOperationRuntimeSnapshot = {
        operationId: this.activeOperation.operationId,
        instanceId: this.activeOperation.instanceId,
        name: def.name,
        status: this.activeOperation.status,
        currentPhaseIndex: this.activeOperation.currentPhaseIndex,
        totalPhases: def.phases.length,
        startedByName: this.activeOperation.startedByName,
        startedAtMs: this.activeOperation.startedAtMs,
        completedAtMs: this.activeOperation.completedAtMs,
        phases: this.activeOperation.phaseProgress.map((p) => ({ ...p })),
        participantContributions: participantsObj,
      };
      mp.activeOperationId = this.activeOperation.operationId;
      mp.activeOperationJson = JSON.stringify(opSnapshot);
    } else {
      mp.activeOperationId = '';
      mp.activeOperationJson = 'null';
    }

    // Resumen cooperativo de contribución de todos los jugadores activos/registrados
    const coopSummary: CoopContributionSummaryEntry[] = [];
    const playersMap: Record<string, CompactPlayerProgressionWire> = {};

    this.profilesByPlayerId.forEach((profile) => {
      const summary = this.buildPlayerSummarySnapshot(state, profile);
      playersMap[profile.playerId] = compactPlayerProgressionToWire(summary);

      let missionActions = 0;
      this.coopMissions.forEach((cm) => {
        missionActions += cm.contributionsByPlayerId.get(profile.playerId) ?? 0;
      });
      const opPoints =
        this.activeOperation?.participants.get(profile.playerId)
          ?.contributionPoints ?? 0;

      coopSummary.push({
        playerId: profile.playerId,
        name: profile.name,
        missionActions,
        operationPoints: opPoints,
        rankName: summary.rankName,
      });
    });

    const activeTemplates = selectActiveContractsForCycle(
      cycleInfo,
      this.isEmergencyOrInvasionActive(state)
    );
    const roomContractsMeta = activeTemplates.map((tpl) => ({
      contractId: tpl.id,
      kind: tpl.kind,
      cycleId: this.resolveContractCycleId(tpl, cycleInfo),
      name: tpl.name,
    }));

    mp.coopContributionsJson = JSON.stringify(coopSummary);
    mp.roomContractsJson = JSON.stringify(roomContractsMeta);
    mp.playersProgressionJson = JSON.stringify(playersMap);
    this.dirty = false;
  }

  public getCatalogMetadata(): {
    readonly missionCount: number;
    readonly operationCount: number;
    readonly rankCount: number;
  } {
    return {
      missionCount: STATION_MISSION_CATALOG.length,
      operationCount: STATION_OPERATIONS_CATALOG.length,
      rankCount: AEGIS_REPUTATION_RANKS.length,
    };
  }
}
