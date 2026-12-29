/**
 * CONTROLADOR COMPARTIDO Y AUTORITATIVO DEL LOBBY DE PREPARACIÓN 1 VS 1 (15 SEGUNDOS)
 *
 * Módulo 100% puro (sin dependencias de DOM, Phaser ni Colyseus) utilizado por:
 *  - Space PVP 1 vs 1 (`PvpArenaRoom`)
 *  - Arena Medieval 1 vs 1 (`MedievalArenaRoom`)
 *
 * Reglas de arquitectura e integridad:
 *  - Cada modo instancia su propio controlador tipado con sus propios esquemas de inventario
 *    y validador de equipamiento; jamás se mezclan configuraciones Espaciales con Medievales.
 *  - El servidor es la única autoridad del temporizador (15 000 ms), la propiedad de objetos,
 *    el estado LISTO/READY y la transición atómica hacia el combate.
 *  - Bloqueo atómico e idempotente (`finalized`): impide inicios duplicados o carreras entre
 *    expiración del temporizador y confirmaciones simultáneas de ambos jugadores.
 *  - Ningún cliente puede forzar el inicio ni mutar estadísticas o equipamiento tras el cierre.
 */

export const COMPETITIVE_PREP_LOBBY_DURATION_MS = 15_000 as const;

export type PrepLobbyMode = 'SPACE_PVP' | 'MEDIEVAL_ARENA';

export type PrepLobbyLifecycleStatus =
  | 'IDLE'
  | 'OPEN'
  | 'LOCKED'
  | 'CANCELLED_OPPONENT_LEFT';

export type PrepLobbyFinalizeReason = 'ALL_READY' | 'TIMEOUT';

export interface PrepLobbyValidationOutcome<TLoadout> {
  readonly ok: boolean;
  readonly loadout: TLoadout;
  readonly rejectedFields: readonly string[];
  readonly notice?: string;
}

export type PrepLoadoutValidator<TLoadout, TInventory, TPatch> = (
  patch: TPatch,
  inventory: TInventory,
  currentLoadout: TLoadout,
  defaultLoadout: TLoadout
) => PrepLobbyValidationOutcome<TLoadout>;

export interface PrepLobbyParticipantInit<TLoadout, TInventory> {
  readonly sessionId: string;
  readonly accountId: string;
  readonly isAuthenticated: boolean;
  readonly name: string;
  readonly slotIndex: 0 | 1;
  readonly inventory: TInventory;
  readonly defaultLoadout: TLoadout;
  readonly initialLoadout?: TLoadout;
}

export interface PrepLobbyParticipantEntry<TLoadout, TInventory> {
  readonly sessionId: string;
  readonly accountId: string;
  readonly isAuthenticated: boolean;
  readonly name: string;
  readonly slotIndex: 0 | 1;
  readonly inventory: TInventory;
  readonly defaultLoadout: TLoadout;
  loadout: TLoadout;
  ready: boolean;
  connected: boolean;
  revision: number;
}

export interface PrepLobbyMutationResult<TLoadout> {
  readonly ok: boolean;
  readonly code:
    | 'UPDATED'
    | 'READY_UPDATED'
    | 'LOBBY_NOT_OPEN'
    | 'LOBBY_LOCKED'
    | 'PLAYER_NOT_FOUND'
    | 'INVALID_SELECTION';
  readonly notice?: string;
  readonly rejectedFields?: readonly string[];
  readonly loadout?: TLoadout;
  readonly finalized?: PrepLobbyFinalizeResult<TLoadout> | null;
}

export interface PrepLobbyFinalizeResult<TLoadout> {
  readonly reason: PrepLobbyFinalizeReason;
  readonly finalizedAtMs: number;
  readonly snapshots: ReadonlyMap<string, TLoadout>;
}

export interface PrepLobbyCancelResult {
  readonly cancelled: boolean;
  readonly disconnectedSessionId: string;
  readonly remainingSessionIds: readonly string[];
}

export interface CompetitivePrepLobbyOptions<TLoadout, TInventory, TPatch> {
  readonly mode: PrepLobbyMode;
  readonly durationMs?: number;
  readonly validator: PrepLoadoutValidator<TLoadout, TInventory, TPatch>;
  readonly freezeLoadout?: (loadout: TLoadout) => TLoadout;
}

/**
 * Máquina de estados determinista y autoritativa para la fase de preparación de 15 s
 * compartida por ambos modos competitivos 1 vs 1.
 */
export class CompetitivePrepLobbyController<TLoadout, TInventory, TPatch> {
  public readonly mode: PrepLobbyMode;
  public readonly durationMs: number;

  private readonly validator: PrepLoadoutValidator<TLoadout, TInventory, TPatch>;
  private readonly freezeLoadout: (loadout: TLoadout) => TLoadout;

  private status: PrepLobbyLifecycleStatus = 'IDLE';
  private remainingMs = 0;
  private openedAtMs = 0;
  private revision = 0;
  private finalizedResult: PrepLobbyFinalizeResult<TLoadout> | null = null;
  private readonly participants = new Map<
    string,
    PrepLobbyParticipantEntry<TLoadout, TInventory>
  >();

  constructor(options: CompetitivePrepLobbyOptions<TLoadout, TInventory, TPatch>) {
    this.mode = options.mode;
    this.durationMs =
      typeof options.durationMs === 'number' &&
      Number.isFinite(options.durationMs) &&
      options.durationMs > 0
        ? Math.round(options.durationMs)
        : COMPETITIVE_PREP_LOBBY_DURATION_MS;
    this.validator = options.validator;
    this.freezeLoadout =
      options.freezeLoadout ??
      ((loadout: TLoadout) => Object.freeze({ ...loadout }));
  }

  public getStatus(): PrepLobbyLifecycleStatus {
    return this.status;
  }

  public isOpen(): boolean {
    return this.status === 'OPEN' && this.finalizedResult === null;
  }

  public isLockedOrFinalized(): boolean {
    return this.status === 'LOCKED' || this.finalizedResult !== null;
  }

  public getRemainingMs(): number {
    return this.remainingMs;
  }

  public getOpenedAtMs(): number {
    return this.openedAtMs;
  }

  public getRevision(): number {
    return this.revision;
  }

  public getFinalizedResult(): PrepLobbyFinalizeResult<TLoadout> | null {
    return this.finalizedResult;
  }

  public getParticipant(
    sessionId: string
  ): Readonly<PrepLobbyParticipantEntry<TLoadout, TInventory>> | null {
    return this.participants.get(sessionId) ?? null;
  }

  public getParticipants(): readonly Readonly<
    PrepLobbyParticipantEntry<TLoadout, TInventory>
  >[] {
    return Array.from(this.participants.values()).sort(
      (a, b) => a.slotIndex - b.slotIndex
    );
  }

  /**
   * Abre una nueva fase de preparación compartida para exactamente 2 participantes.
   * Valida cada configuración inicial contra el inventario autoritativo del servidor.
   */
  public open(
    entries: readonly PrepLobbyParticipantInit<TLoadout, TInventory>[],
    nowMs = Date.now()
  ): void {
    if (entries.length !== 2) {
      throw new Error(
        `[PrepLobby:${this.mode}] Se requieren exactamente 2 jugadores para abrir el lobby (recibidos: ${entries.length}).`
      );
    }

    this.participants.clear();
    this.finalizedResult = null;
    this.status = 'OPEN';
    this.remainingMs = this.durationMs;
    this.openedAtMs = nowMs;
    this.revision += 1;

    for (const init of entries) {
      const candidate = init.initialLoadout ?? init.defaultLoadout;
      const validated = this.validator(
        candidate as unknown as TPatch,
        init.inventory,
        init.defaultLoadout,
        init.defaultLoadout
      );
      const safeDefault = this.freezeLoadout(
        this.validator(
          init.defaultLoadout as unknown as TPatch,
          init.inventory,
          init.defaultLoadout,
          init.defaultLoadout
        ).loadout
      );
      const safeInitial = this.freezeLoadout(validated.loadout);

      this.participants.set(init.sessionId, {
        sessionId: init.sessionId,
        accountId: init.accountId,
        isAuthenticated: init.isAuthenticated,
        name: init.name,
        slotIndex: init.slotIndex,
        inventory: init.inventory,
        defaultLoadout: safeDefault,
        loadout: safeInitial,
        ready: false,
        connected: true,
        revision: 1,
      });
    }
  }

  /**
   * Permite actualizar la configuración de un participante SOLO mientras el lobby está abierto.
   * Valida estrictamente contra su inventario autoritativo y reinicia `ready` si hubo cambio.
   */
  public updateLoadout(
    sessionId: string,
    patch: TPatch
  ): PrepLobbyMutationResult<TLoadout> {
    if (this.isLockedOrFinalized()) {
      return {
        ok: false,
        code: 'LOBBY_LOCKED',
        notice: 'La preparación ya está bloqueada; el combate está por iniciar.',
      };
    }
    if (!this.isOpen()) {
      return {
        ok: false,
        code: 'LOBBY_NOT_OPEN',
        notice: 'El lobby de preparación no está activo.',
      };
    }

    const participant = this.participants.get(sessionId);
    if (!participant) {
      return {
        ok: false,
        code: 'PLAYER_NOT_FOUND',
        notice: 'Participante no encontrado en el lobby.',
      };
    }

    const validation = this.validator(
      patch,
      participant.inventory,
      participant.loadout,
      participant.defaultLoadout
    );

    participant.loadout = this.freezeLoadout(validation.loadout);
    // Si el jugador modifica su equipamiento después de marcar LISTO, debe confirmar de nuevo
    if (participant.ready && validation.ok) {
      participant.ready = false;
    }
    participant.revision += 1;
    this.revision += 1;

    if (!validation.ok) {
      return {
        ok: false,
        code: 'INVALID_SELECTION',
        notice:
          validation.notice ??
          'Elemento no desbloqueado o inválido; se mantiene una configuración autorizada.',
        rejectedFields: validation.rejectedFields,
        loadout: participant.loadout,
      };
    }

    return {
      ok: true,
      code: 'UPDATED',
      notice: validation.notice,
      loadout: participant.loadout,
    };
  }

  /**
   * Marca o desmarca el estado LISTO de un jugador.
   * Si ambos jugadores están conectados y LISTOS, bloquea y finaliza atómicamente el lobby.
   */
  public setReady(
    sessionId: string,
    ready: boolean,
    nowMs = Date.now()
  ): PrepLobbyMutationResult<TLoadout> {
    if (this.isLockedOrFinalized()) {
      return {
        ok: false,
        code: 'LOBBY_LOCKED',
        notice: 'La preparación ya está bloqueada.',
      };
    }
    if (!this.isOpen()) {
      return {
        ok: false,
        code: 'LOBBY_NOT_OPEN',
        notice: 'El lobby de preparación no está activo.',
      };
    }

    const participant = this.participants.get(sessionId);
    if (!participant) {
      return {
        ok: false,
        code: 'PLAYER_NOT_FOUND',
        notice: 'Participante no encontrado en el lobby.',
      };
    }

    participant.ready = Boolean(ready);
    participant.revision += 1;
    this.revision += 1;

    const allReady =
      this.participants.size === 2 &&
      Array.from(this.participants.values()).every(
        (p) => p.connected && p.ready
      );

    if (allReady) {
      const finalized = this.finalizeOnce('ALL_READY', nowMs);
      return {
        ok: true,
        code: 'READY_UPDATED',
        loadout: participant.loadout,
        finalized,
      };
    }

    return {
      ok: true,
      code: 'READY_UPDATED',
      loadout: participant.loadout,
      finalized: null,
    };
  }

  /**
   * Avanza el reloj autoritativo del servidor por `deltaMs`.
   * Cuando llega a 0, bloquea y genera snapshots definitivos automáticamente.
   */
  public step(
    deltaMs: number,
    nowMs = Date.now()
  ): PrepLobbyFinalizeResult<TLoadout> | null {
    if (!this.isOpen()) {
      return null;
    }
    const safeDelta =
      typeof deltaMs === 'number' && Number.isFinite(deltaMs) && deltaMs > 0
        ? deltaMs
        : 0;
    if (safeDelta <= 0) {
      return null;
    }

    this.remainingMs = Math.max(0, this.remainingMs - safeDelta);
    if (this.remainingMs <= 0) {
      return this.finalizeOnce('TIMEOUT', nowMs);
    }
    return null;
  }

  /**
   * Cancela de forma segura el lobby si un jugador abandona o se desconecta durante `PREPARING`.
   * Limpia el estado para devolver al jugador restante a matchmaking sin quedar atrapado.
   */
  public cancelForDisconnect(
    disconnectedSessionId: string,
    allowLocked = false
  ): PrepLobbyCancelResult {
    const canCancel =
      this.isOpen() || (allowLocked && this.status === 'LOCKED');
    if (!canCancel) {
      return {
        cancelled: false,
        disconnectedSessionId,
        remainingSessionIds: [],
      };
    }

    this.participants.delete(disconnectedSessionId);
    const remainingSessionIds = Array.from(this.participants.keys());
    this.participants.clear();
    this.remainingMs = 0;
    this.status = 'CANCELLED_OPPONENT_LEFT';
    this.finalizedResult = null;
    this.revision += 1;

    return {
      cancelled: true,
      disconnectedSessionId,
      remainingSessionIds,
    };
  }

  /**
   * Restablece completamente el controlador al estado IDLE (ej. al volver a MATCHMAKING).
   */
  public resetToIdle(): void {
    this.participants.clear();
    this.status = 'IDLE';
    this.remainingMs = 0;
    this.openedAtMs = 0;
    this.finalizedResult = null;
    this.revision += 1;
  }

  /**
   * Bloqueo atómico e idempotente: revalida todas las selecciones contra inventario autoritativo,
   * aplica fallback seguro si algo quedó inválido, y devuelve snapshots inmutables definitivos.
   */
  private finalizeOnce(
    reason: PrepLobbyFinalizeReason,
    nowMs: number
  ): PrepLobbyFinalizeResult<TLoadout> | null {
    if (this.finalizedResult !== null || this.status !== 'OPEN') {
      return null;
    }

    this.status = 'LOCKED';
    this.remainingMs = 0;
    this.revision += 1;

    const snapshots = new Map<string, TLoadout>();
    this.participants.forEach((participant, sid) => {
      const revalidated = this.validator(
        participant.loadout as unknown as TPatch,
        participant.inventory,
        participant.defaultLoadout,
        participant.defaultLoadout
      );
      const finalLoadout = this.freezeLoadout(
        revalidated.ok ? revalidated.loadout : participant.defaultLoadout
      );
      participant.loadout = finalLoadout;
      snapshots.set(sid, finalLoadout);
    });

    const result: PrepLobbyFinalizeResult<TLoadout> = Object.freeze({
      reason,
      finalizedAtMs: nowMs,
      snapshots,
    });
    this.finalizedResult = result;
    return result;
  }
}
