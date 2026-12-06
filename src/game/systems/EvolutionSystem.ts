import {
  EVOLUTION_DEFINITIONS,
  INITIAL_EVOLUTION_ID,
} from '../config/EvolutionConfig';
import {
  EvolutionDefinitionSpec,
  EvolutionHistoryEntry,
  PendingEvolutionChoice,
  PlayerEvolutionState,
  SelectableEvolutionBranch,
} from '../types/GameTypes';

export type EvolutionRejectionReason =
  | 'NOT_FOUND'
  | 'ALREADY_UNLOCKED'
  | 'LEVEL_TOO_LOW'
  | 'BRANCH_LOCKED'
  | 'INVALID_PREREQUISITE'
  | 'INVALID_TARGET';

export interface EvolutionSelectionResult {
  readonly accepted: boolean;
  readonly reason?: EvolutionRejectionReason;
  readonly selectedEvolution?: EvolutionDefinitionSpec;
  readonly state: PlayerEvolutionState;
}

export interface EvolutionSystemCallbacks {
  onChoiceRequired?: (
    choice: PendingEvolutionChoice,
    state: PlayerEvolutionState
  ) => void;
  onEvolutionSelected?: (
    evolution: EvolutionDefinitionSpec,
    state: PlayerEvolutionState
  ) => void;
  onPauseStateChanged?: (
    isPaused: boolean,
    state: PlayerEvolutionState
  ) => void;
}

/**
 * Sistema modular de evoluciones ramificadas con confirmación manual,
 * 100% independiente de Phaser.
 *
 * Responsabilidades:
 * - Mantener la evolución actual, la rama excluyente seleccionada y el historial.
 * - Desbloquear la posibilidad de evolucionar al alcanzar niveles 5, 10, 15 y 20
 *   SIN pausar automáticamente la partida ni abrir menús forzados.
 * - Validar estrictamente requisitos de nivel, prerequisito anterior, exclusividad de rama
 *   y no-duplicación al confirmar manualmente desde el Árbol de Evoluciones [T].
 * - Conservar todo el nivel y la experiencia al posponer evoluciones.
 */
export class EvolutionSystem {
  private readonly definitionsById: Map<string, EvolutionDefinitionSpec> =
    new Map();
  private readonly definitionsList: readonly EvolutionDefinitionSpec[];
  private readonly unlockedEvolutionIds: Set<string> = new Set();
  private readonly history: EvolutionHistoryEntry[] = [];
  private readonly callbacks: EvolutionSystemCallbacks;

  private currentEvolutionId: string;
  private selectedBranch: SelectableEvolutionBranch | null = null;
  private pendingChoice: PendingEvolutionChoice | null = null;
  private lastKnownLevel: number = 1;

  constructor(
    definitions: readonly EvolutionDefinitionSpec[] = EVOLUTION_DEFINITIONS,
    callbacks: EvolutionSystemCallbacks = {}
  ) {
    this.definitionsList = definitions;
    this.callbacks = callbacks;

    for (const def of definitions) {
      this.definitionsById.set(def.id, def);
    }

    const initialDef =
      this.definitionsById.get(INITIAL_EVOLUTION_ID) ?? definitions[0];

    if (!initialDef) {
      throw new Error(
        'EvolutionSystem requiere al menos una definición inicial de evolución.'
      );
    }

    this.currentEvolutionId = initialDef.id;
    this.unlockedEvolutionIds.add(initialDef.id);
    this.history.push({
      evolutionId: initialDef.id,
      evolutionName: initialDef.name,
      branch: initialDef.branch,
      requiredLevel: initialDef.requiredLevel,
      unlockedAtLevel: 1,
      selectedAtTimestampMs: 0,
    });
  }

  public getDefinitionById(
    evolutionId: string
  ): EvolutionDefinitionSpec | undefined {
    return this.definitionsById.get(evolutionId);
  }

  public getCurrentEvolution(): EvolutionDefinitionSpec {
    const current = this.definitionsById.get(this.currentEvolutionId);
    if (!current) {
      throw new Error(
        `Evolución actual no encontrada en el catálogo: ${this.currentEvolutionId}`
      );
    }
    return current;
  }

  public getSelectedBranch(): SelectableEvolutionBranch | null {
    return this.selectedBranch;
  }

  /**
   * Fase 3: Las evoluciones ya NO pausan automáticamente la partida.
   * El combate continúa con normalidad hasta que el jugador decide abrir el árbol con [T].
   */
  public isPausedForEvolution(): boolean {
    return false;
  }

  /**
   * Comprueba qué evoluciones cumplen el prerequisito actual, el nivel requerido,
   * la exclusividad de rama y no han sido seleccionadas anteriormente.
   */
  public getAvailableEvolutions(
    currentLevel: number = this.lastKnownLevel
  ): EvolutionDefinitionSpec[] {
    const candidates = this.definitionsList.filter((def) => {
      if (def.branch === 'BASE') return false;
      if (def.previousEvolutionId !== this.currentEvolutionId) return false;
      if (def.requiredLevel > currentLevel) return false;
      if (this.unlockedEvolutionIds.has(def.id)) return false;

      if (this.selectedBranch !== null && def.branch !== this.selectedBranch) {
        return false;
      }

      return true;
    });

    if (candidates.length === 0) return [];

    // Asegurar que siempre se presente únicamente el siguiente hito sin saltar niveles
    const minRequiredLevel = Math.min(
      ...candidates.map((def) => def.requiredLevel)
    );
    return candidates.filter((def) => def.requiredLevel === minRequiredLevel);
  }

  public hasAvailableEvolution(
    currentLevel: number = this.lastKnownLevel
  ): boolean {
    return this.getAvailableEvolutions(currentLevel).length > 0;
  }

  /**
   * Evalúa si el nivel alcanzado por el jugador desbloquea la posibilidad de evolucionar.
   * NO pausa la partida ni fuerza la apertura de menús: solamente actualiza las opciones
   * disponibles y notifica al HUD para mostrar "EVOLUCIÓN DISPONIBLE".
   */
  public handleLevelReached(
    currentLevel: number
  ): PendingEvolutionChoice | null {
    this.lastKnownLevel = Math.max(this.lastKnownLevel, currentLevel);

    const availableOptions = this.getAvailableEvolutions(this.lastKnownLevel);
    if (availableOptions.length === 0) {
      this.pendingChoice = null;
      return null;
    }

    const hadSameMilestone =
      this.pendingChoice !== null &&
      this.pendingChoice.requiredLevel === availableOptions[0].requiredLevel &&
      this.pendingChoice.options.length === availableOptions.length;

    const nextChoice: PendingEvolutionChoice = {
      requiredLevel: availableOptions[0].requiredLevel,
      isBranchSelection: this.selectedBranch === null,
      options: availableOptions,
    };

    this.pendingChoice = nextChoice;

    if (!hadSameMilestone) {
      const snapshot = this.getState();
      this.callbacks.onChoiceRequired?.(nextChoice, snapshot);
    }

    return nextChoice;
  }

  /**
   * Valida y aplica la confirmación manual de una evolución.
   * Impide saltar niveles, evolucionar varias veces al mismo nivel, seleccionar
   * evoluciones ya desbloqueadas, evolucionar sin nivel suficiente o cambiar de rama.
   */
  public selectEvolution(
    evolutionId: string,
    currentLevel: number,
    timestampMs: number
  ): EvolutionSelectionResult {
    this.lastKnownLevel = Math.max(this.lastKnownLevel, currentLevel);

    const targetDef = this.definitionsById.get(evolutionId);
    if (!targetDef) {
      return {
        accepted: false,
        reason: 'NOT_FOUND',
        state: this.getState(),
      };
    }

    if (targetDef.branch === 'BASE') {
      return {
        accepted: false,
        reason: 'INVALID_TARGET',
        state: this.getState(),
      };
    }

    if (this.unlockedEvolutionIds.has(targetDef.id)) {
      return {
        accepted: false,
        reason: 'ALREADY_UNLOCKED',
        state: this.getState(),
      };
    }

    if (
      this.selectedBranch !== null &&
      targetDef.branch !== this.selectedBranch
    ) {
      return {
        accepted: false,
        reason: 'BRANCH_LOCKED',
        state: this.getState(),
      };
    }

    if (targetDef.previousEvolutionId !== this.currentEvolutionId) {
      return {
        accepted: false,
        reason: 'INVALID_PREREQUISITE',
        state: this.getState(),
      };
    }

    if (currentLevel < targetDef.requiredLevel) {
      return {
        accepted: false,
        reason: 'LEVEL_TOO_LOW',
        state: this.getState(),
      };
    }

    // Bloquear rama de forma irreversible durante la partida en la primera elección
    if (this.selectedBranch === null) {
      this.selectedBranch = targetDef.branch;
    }

    this.currentEvolutionId = targetDef.id;
    this.unlockedEvolutionIds.add(targetDef.id);
    this.history.push({
      evolutionId: targetDef.id,
      evolutionName: targetDef.name,
      branch: targetDef.branch,
      requiredLevel: targetDef.requiredLevel,
      unlockedAtLevel: currentLevel,
      selectedAtTimestampMs: Math.round(timestampMs),
    });

    // Recalcular si el jugador ya posee nivel suficiente para el siguiente hito de su rama
    // (sin pausar ni saltar niveles: seguirá requiriendo confirmación manual en el árbol)
    this.pendingChoice = null;
    const nextAvailable = this.getAvailableEvolutions(this.lastKnownLevel);
    if (nextAvailable.length > 0) {
      this.pendingChoice = {
        requiredLevel: nextAvailable[0].requiredLevel,
        isBranchSelection: false,
        options: nextAvailable,
      };
    }

    const stateAfterSelection = this.getState();
    this.callbacks.onEvolutionSelected?.(targetDef, stateAfterSelection);

    return {
      accepted: true,
      selectedEvolution: targetDef,
      state: this.getState(),
    };
  }

  public getNextEvolutionLevel(): number | null {
    const futureDefs = this.definitionsList.filter((def) => {
      if (def.branch === 'BASE') return false;
      if (def.previousEvolutionId !== this.currentEvolutionId) return false;
      if (this.unlockedEvolutionIds.has(def.id)) return false;
      if (this.selectedBranch !== null && def.branch !== this.selectedBranch) {
        return false;
      }
      return true;
    });

    if (futureDefs.length === 0) return null;
    return Math.min(...futureDefs.map((def) => def.requiredLevel));
  }

  /**
   * Devuelve una instantánea serializable del estado de evoluciones, lista para HUD o Colyseus.
   */
  public getState(): PlayerEvolutionState {
    const current = this.getCurrentEvolution();
    const availableDefs = this.getAvailableEvolutions(this.lastKnownLevel);
    const availableIds = availableDefs.map((def) => def.id);

    const syncedPendingChoice: PendingEvolutionChoice | null =
      availableDefs.length > 0
        ? {
            requiredLevel: availableDefs[0].requiredLevel,
            isBranchSelection: this.selectedBranch === null,
            options: [...availableDefs],
          }
        : null;

    return {
      selectedBranch: this.selectedBranch,
      currentEvolutionId: current.id,
      currentEvolutionName: current.name,
      unlockedEvolutionIds: Array.from(this.unlockedEvolutionIds),
      history: [...this.history],
      pendingChoice: syncedPendingChoice,
      availableEvolutionIds: availableIds,
      hasAvailableEvolution: availableIds.length > 0,
      isPausedForEvolution: false,
      nextEvolutionLevel: this.getNextEvolutionLevel(),
    };
  }
}
