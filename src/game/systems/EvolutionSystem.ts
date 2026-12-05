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
 * Sistema modular de evoluciones ramificadas, 100% independiente de Phaser.
 *
 * Responsabilidades:
 * - Mantener la evolución actual, la rama excluyente seleccionada y el historial.
 * - Comprobar qué evoluciones están disponibles según el nivel alcanzado y la rama activa.
 * - Validar estrictamente requisitos de nivel, prerequisito anterior y no-duplicación.
 * - Impedir el cambio de rama una vez elegida durante la partida.
 * - Notificar a la escena cuándo debe pausar el combate para presentar una elección.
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

  public isPausedForEvolution(): boolean {
    return this.pendingChoice !== null;
  }

  /**
   * Comprueba qué evoluciones cumplen el prerequisito actual, el nivel requerido,
   * la exclusividad de rama y no han sido seleccionadas anteriormente.
   */
  public getAvailableEvolutions(
    currentLevel: number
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

    // Asegurar que siempre se presente el nivel hito más bajo pendiente
    const minRequiredLevel = Math.min(
      ...candidates.map((def) => def.requiredLevel)
    );
    return candidates.filter((def) => def.requiredLevel === minRequiredLevel);
  }

  /**
   * Evalúa si el nivel alcanzado por el jugador desbloquea una elección de evolución.
   * Los niveles normales (sin evoluciones disponibles) no abren menú ni pausan el juego.
   */
  public handleLevelReached(
    currentLevel: number
  ): PendingEvolutionChoice | null {
    // Si ya existe una elección pendiente activa, respetarla hasta que el jugador decida
    if (this.pendingChoice !== null) {
      return this.pendingChoice;
    }

    const availableOptions = this.getAvailableEvolutions(currentLevel);
    if (availableOptions.length === 0) {
      return null;
    }

    const nextChoice: PendingEvolutionChoice = {
      requiredLevel: availableOptions[0].requiredLevel,
      isBranchSelection: this.selectedBranch === null,
      options: availableOptions,
    };

    this.pendingChoice = nextChoice;
    const snapshot = this.getState();

    this.callbacks.onPauseStateChanged?.(true, snapshot);
    this.callbacks.onChoiceRequired?.(nextChoice, snapshot);

    return nextChoice;
  }

  /**
   * Valida y aplica la selección de una evolución.
   * Impide seleccionar evoluciones ya desbloqueadas, sin nivel suficiente o de otra rama.
   */
  public selectEvolution(
    evolutionId: string,
    currentLevel: number,
    timestampMs: number
  ): EvolutionSelectionResult {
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

    // Limpiar la elección actual y comprobar si queda otro hito pendiente en el nivel actual
    this.pendingChoice = null;
    const stateAfterSelection = this.getState();
    this.callbacks.onEvolutionSelected?.(targetDef, stateAfterSelection);

    const chainedChoice = this.handleLevelReached(currentLevel);
    if (chainedChoice === null) {
      this.callbacks.onPauseStateChanged?.(false, this.getState());
    }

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

    return {
      selectedBranch: this.selectedBranch,
      currentEvolutionId: current.id,
      currentEvolutionName: current.name,
      unlockedEvolutionIds: Array.from(this.unlockedEvolutionIds),
      history: [...this.history],
      pendingChoice: this.pendingChoice
        ? {
            requiredLevel: this.pendingChoice.requiredLevel,
            isBranchSelection: this.pendingChoice.isBranchSelection,
            options: [...this.pendingChoice.options],
          }
        : null,
      isPausedForEvolution: this.pendingChoice !== null,
      nextEvolutionLevel: this.getNextEvolutionLevel(),
    };
  }
}
