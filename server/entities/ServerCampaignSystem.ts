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
  STATION_TERMINALS,
  type AxisAlignedRect,
  type StationTerminalId,
} from '../../shared/config/SpaceStationConfig';
import {
  CAMPAIGN_ACCESS_POINT_BY_ID,
  CAMPAIGN_ACCESS_POINTS,
  CAMPAIGN_HANGAR_DOOR_IDS,
  CAMPAIGN_HANGAR_INTRUDER_SPECS,
  CAMPAIGN_HANGAR_KEY_ID,
  CAMPAIGN_HANGAR_KEY_NAME,
  CAMPAIGN_ID_ACT_1,
  CAMPAIGN_PHASE_1_PATROL_SPECS,
  CAMPAIGN_PHASE_1_REQUIRED_KILLS,
  CAMPAIGN_PHASE_BY_ID,
  CAMPAIGN_PHASE_DEFINITIONS,
  CAMPAIGN_PRIMARY_HANGAR_DOOR_ID,
  type CampaignAccessPointSnapshot,
  type CampaignAccessPointSpec,
  type CampaignAccessPointState,
  type CampaignBannerSnapshot,
  type CampaignKeyItemSnapshot,
  type CampaignPhaseId,
  type CampaignPhaseSnapshot,
  type CampaignPhaseStatus,
} from '../../shared/config/StationCampaignConfig';
import { distanceBetween } from '../../shared/math/GeometryMath';
import {
  type CampaignActionPayload,
  type OnlineActionFeedbackPayload,
  type OnlineCombatEventInput,
} from '../../shared/protocol/GameProtocol';
import {
  type ArenaRoomState,
  type GroundEnemySchema,
  type PlayerSchema,
} from '../schema/ArenaRoomState';
import {
  type ActiveOpenBreachAccess,
  type ServerGroundEnemySystem,
} from './ServerGroundEnemySystem';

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
  integrity: number;
  maxIntegrity: number;
  upgradeLevel: number;
  damageResistancePct: number;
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

const UNDER_ATTACK_DECAY_MS = 3500;
const UPGRADE_DAMAGE_RESISTANCE_BY_LEVEL: readonly number[] = [0, 20, 35, 50];

export class ServerCampaignSystem {
  private readonly groundEnemySystem: ServerGroundEnemySystem;
  private readonly hooks: ServerCampaignHooks;

  private active: boolean = false;
  private currentPhaseId: CampaignPhaseId = 'PHASE_1_HANGAR_KEY';
  private phases = new Map<CampaignPhaseId, PhaseRuntimeRecord>();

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

  // Deduplicación estricta de bajas para Fase 1 y amenazas asignadas de Fase 2
  private readonly countedPhase1KillTokens = new Set<string>();
  private readonly assignedHangarThreatIds = new Set<string>();
  private readonly defeatedHangarThreatIds = new Set<string>();

  // Fase 3: Puntos de acceso e infiltración
  private readonly accessPoints = new Map<string, AccessPointRuntimeRecord>();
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
    this.countedPhase1KillTokens.clear();
    this.assignedHangarThreatIds.clear();
    this.defeatedHangarThreatIds.clear();
    this.accessPoints.clear();
    for (const spec of CAMPAIGN_ACCESS_POINTS) {
      this.accessPoints.set(spec.id, {
        spec,
        state: 'INTACT',
        integrity: spec.baseMaxIntegrity,
        maxIntegrity: spec.baseMaxIntegrity,
        upgradeLevel: 0,
        damageResistancePct: 0,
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

  /**
   * Inicializa el esquema de campaña para una sala de estación (en fase WAITING, aún inactiva
   * hasta que el anfitrión pulse START_MATCH).
   */
  public initializeForStation(state: ArenaRoomState): void {
    this.resetInternalState();
    this.groundEnemySystem.setCampaignHangarCombatActive(false);
    this.syncSchema(state);
  }

  /**
   * Inicia oficialmente la Campaña Online Cooperativa cuando comienza la partida (START_MATCH).
   * Activa Fase 1 (Llave del Hangar), sella las compuertas del Hangar y despliega patrulla inicial.
   */
  public startCampaignForStation(state: ArenaRoomState): void {
    if (!state.stationLayoutActive) {
      return;
    }
    this.resetInternalState();
    this.active = true;
    this.currentPhaseId = 'PHASE_1_HANGAR_KEY';
    this.groundEnemySystem.setCampaignHangarCombatActive(false);

    // Desplegar patrulla de bloqueo accesible en pasillos interiores fuera del Hangar
    for (const patrolSpec of CAMPAIGN_PHASE_1_PATROL_SPECS) {
      this.groundEnemySystem.spawnCampaignGroundEnemy(state, {
        id: patrolSpec.id,
        classId: patrolSpec.classId,
        name: patrolSpec.name,
        spawnX: patrolSpec.x,
        spawnY: patrolSpec.y,
        facingAngleRad: patrolSpec.facingAngleRad,
        patrolWaypoints: patrolSpec.patrolWaypoints,
        allowInsideHangar: false,
      });
    }

    this.pushBanner({
      kind: 'PHASE_STARTED',
      kicker: 'FASE 1 · ACTIVA',
      title: 'Consigue la llave del hangar',
      subtitle: 'Derrota a 3 enemigos terrestres para desbloquear el Hangar Principal.',
    });

    this.rebuildAccessCaches();
    this.syncSchema(state);
  }

  public isActive(): boolean {
    return this.active;
  }

  public getCurrentPhaseId(): CampaignPhaseId {
    return this.currentPhaseId;
  }

  public isHangarKeyGranted(): boolean {
    return this.hangarKey.granted;
  }

  public getHangarKeyItem(): CampaignKeyItemSnapshot {
    return { ...this.hangarKey };
  }

  public isHangarDoorUnlocked(): boolean {
    return !this.active || this.hangarDoorUnlocked;
  }

  public isHangarLiberated(): boolean {
    return this.hangarLiberated;
  }

  /**
   * True cuando el Hangar está en Fase 1 (bloqueado) o Fase 2 (en liberación),
   * antes de abrir la Fase 3 de invasiones perimetrales automáticas.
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
   * Hook invocado por ServerGroundEnemySystem cada vez que un enemigo terrestre es derrotado.
   * Garantiza contabilización única, progreso cooperativo compartido y transiciones autoritativas.
   */
  public onGroundEnemyDefeated(
    state: ArenaRoomState,
    enemy: GroundEnemySchema,
    attacker: PlayerSchema | undefined,
    deathToken: string
  ): void {
    if (!this.active) {
      return;
    }

    // FASE 1: Conseguir la llave del hangar (3 bajas terrestres válidas deduplicadas)
    if (this.currentPhaseId === 'PHASE_1_HANGAR_KEY' && !this.hangarKey.granted) {
      if (this.countedPhase1KillTokens.has(deathToken)) {
        return;
      }
      this.countedPhase1KillTokens.add(deathToken);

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
      return;
    }

    // FASE 2: Liberar el hangar (solo amenazas asignadas al hangar cuentan)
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
      unlockedDoorIds: [...CAMPAIGN_HANGAR_DOOR_IDS],
    };
    this.hangarDoorUnlocked = true;

    // Activar Fase 2 y desplegar fuerza finita de intrusos dentro del Hangar
    this.currentPhaseId = 'PHASE_2_LIBERATE_HANGAR';
    const phase2 = this.phases.get('PHASE_2_LIBERATE_HANGAR')!;
    phase2.status = 'ACTIVE';
    phase2.progressCurrent = 0;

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
    phase2.progressTarget = this.assignedHangarThreatIds.size;

    // Otorgar recompensa de Fase 1 a todos los jugadores conectados
    const p1Def = CAMPAIGN_PHASE_BY_ID.PHASE_1_HANGAR_KEY;
    state.players.forEach((p) => {
      if (p.connected) {
        this.hooks.grantCampaignRewardToPlayer(state, p, p1Def.rewards);
        this.hooks.onActionFeedback(p.sessionId, {
          scope: 'STATION',
          accepted: true,
          message:
            'Llave de acceso al hangar obtenida. Compuerta del Hangar desbloqueada.',
          partsAdded: p1Def.rewards.parts,
          modulesAdded: p1Def.rewards.modules,
          sourceLabel: p1Def.name,
        });
      }
    });

    const primaryDoor = STATION_INTERIOR_DOORS.find(
      (d) => d.id === CAMPAIGN_PRIMARY_HANGAR_DOOR_ID
    );
    const doorX = primaryDoor?.centerX ?? 3200;
    const doorY = primaryDoor?.centerY ?? 3750;

    this.hooks.onCombatEvent({
      kind: 'CAMPAIGN_KEY_OBTAINED',
      sessionId: finalKillerSessionId,
      x: doorX,
      y: doorY,
      colorHex: '#fbbf24',
      label: 'Llave de acceso al hangar obtenida',
    });
    this.hooks.onCombatEvent({
      kind: 'CAMPAIGN_DOOR_UNLOCKED',
      sessionId: finalKillerSessionId,
      x: doorX,
      y: doorY,
      colorHex: '#34d399',
      label: 'Compuerta del Hangar desbloqueada',
    });

    this.pushBanner({
      kind: 'KEY_OBTAINED',
      kicker: 'OBJETO DE MISIÓN OBTENIDO',
      title: 'Llave de acceso al hangar obtenida',
      subtitle:
        'La compuerta del Hangar Principal está desbloqueada. Entra y elimina a los intrusos.',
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

    this.hangarLiberated = true;
    // Asegurar permanentemente el Hangar: impide spawns espontáneos y nuevas oleadas dentro
    this.groundEnemySystem.setCampaignHangarCombatActive(false);

    // Activar Fase 3: Puntos de Acceso e Infiltración
    this.currentPhaseId = 'PHASE_3_ACCESS_DEFENSE';
    const phase3 = this.phases.get('PHASE_3_ACCESS_DEFENSE')!;
    phase3.status = 'ACTIVE';
    phase3.progressTarget = this.accessPoints.size;
    phase3.progressCurrent = this.countSecuredAccessPoints();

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
        'El Hangar Principal ha sido asegurado. Ahora defiende y refuerza los puntos de acceso de Aegis-Hex.',
      rewardText: p2Def.rewards.label,
    });

    this.rebuildAccessCaches();
    this.dirtySync = true;
    return true;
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
    const mitigated = Math.max(
      1,
      Math.round(safeDamage * (1 - ap.damageResistancePct / 100))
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

    if (
      player.economy.parts < ap.spec.repairPartsCost ||
      player.economy.modules < ap.spec.repairModulesCost
    ) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `Recursos insuficientes para reparar ${ap.spec.code} (${ap.spec.repairPartsCost} Pzs. y ${ap.spec.repairModulesCost} Mód.).`,
      });
      return false;
    }

    player.economy.parts -= ap.spec.repairPartsCost;
    player.economy.modules -= ap.spec.repairModulesCost;
    player.economy.totalPartsSpent += ap.spec.repairPartsCost;
    player.economy.totalModulesSpent += ap.spec.repairModulesCost;

    ap.state = 'REPAIRING';
    ap.repairingTotalMs = ap.spec.repairDurationMs;
    ap.repairingRemainingMs = ap.spec.repairDurationMs;
    ap.repairInitiatorSessionId = player.sessionId;
    this.dirtySync = true;
    this.syncSchema(state);

    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `Reparando ${ap.spec.name} (${ap.spec.code})... (-${ap.spec.repairPartsCost} Pzs., -${ap.spec.repairModulesCost} Mód.).`,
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

    if (ap.upgradeLevel >= ap.spec.maxUpgradeLevel) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `${ap.spec.name} ya alcanzó el nivel máximo de refuerzo (Nv.${ap.spec.maxUpgradeLevel}).`,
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

    const costParts = ap.spec.upgradePartsCost + ap.upgradeLevel * 10;
    const costModules = ap.spec.upgradeModulesCost + ap.upgradeLevel * 6;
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

    ap.upgradeLevel += 1;
    ap.maxIntegrity =
      ap.spec.baseMaxIntegrity + ap.upgradeLevel * ap.spec.upgradeIntegrityBonus;
    ap.integrity = ap.maxIntegrity;
    ap.damageResistancePct =
      UPGRADE_DAMAGE_RESISTANCE_BY_LEVEL[
        Math.min(ap.upgradeLevel, UPGRADE_DAMAGE_RESISTANCE_BY_LEVEL.length - 1)
      ] ?? 50;
    ap.state = 'UPGRADED';
    ap.underAttack = false;
    ap.attackerIds.clear();

    this.updatePhase3Progress();
    this.rebuildAccessCaches();
    this.dirtySync = true;
    this.syncSchema(state);

    this.hooks.onCombatEvent({
      kind: 'CAMPAIGN_ACCESS_UPGRADED',
      sessionId: player.sessionId,
      x: ap.spec.x,
      y: ap.spec.y,
      colorHex: '#38bdf8',
      label: `MEJORADO Nv.${ap.upgradeLevel}: ${ap.spec.code}`,
    });
    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `${ap.spec.name} reforzado a Nv.${ap.upgradeLevel} (${ap.maxIntegrity} HP, ${ap.damageResistancePct}% resistencia).`,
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
            ap.state = ap.upgradeLevel > 0 ? 'UPGRADED' : 'INTACT';
            ap.underAttack = false;
            ap.attackerIds.clear();
            accessCachesDirty = true;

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

  private buildAccessPointSnapshot(
    ap: AccessPointRuntimeRecord
  ): CampaignAccessPointSnapshot {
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

    return {
      id: ap.spec.id,
      code: ap.spec.code,
      name: ap.spec.name,
      kind: ap.spec.kind,
      sectorLabel: ap.spec.sectorLabel,
      state: ap.state,
      integrity: Math.round(ap.integrity),
      maxIntegrity: Math.round(ap.maxIntegrity),
      integrityPct: Math.round((ap.integrity / Math.max(1, ap.maxIntegrity)) * 100),
      upgradeLevel: ap.upgradeLevel,
      maxUpgradeLevel: ap.spec.maxUpgradeLevel,
      damageResistancePct: ap.damageResistancePct,
      repairProgressPct,
      underAttack: ap.underAttack,
      lastAttackedAtMs: ap.lastAttackedAtMs,
      attackerCount: ap.attackerIds.size,
      x: ap.spec.x,
      y: ap.spec.y,
      repairPartsCost: ap.spec.repairPartsCost,
      repairModulesCost: ap.spec.repairModulesCost,
      upgradePartsCost: ap.spec.upgradePartsCost + ap.upgradeLevel * 10,
      upgradeModulesCost: ap.spec.upgradeModulesCost + ap.upgradeLevel * 6,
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
    if (this.currentPhaseId === 'PHASE_3_ACCESS_DEFENSE') {
      this.accessPoints.forEach((ap) => {
        apSnapshots.push(this.buildAccessPointSnapshot(ap));
      });
    }
    state.campaign.accessPointsJson = JSON.stringify(apSnapshots);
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
