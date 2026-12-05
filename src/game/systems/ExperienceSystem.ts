import {
  calculateRequiredXpForLevel,
  EXPERIENCE_CONFIG,
  ExperienceCurveConfigSpec,
} from '../config/ExperienceConfig';
import { PlayerExperienceState } from '../types/GameTypes';

export interface ExperienceGrantEvent {
  readonly granted: boolean;
  readonly xpAdded: number;
  readonly leveledUp: boolean;
  readonly previousLevel: number;
  readonly newLevel: number;
  readonly state: PlayerExperienceState;
}

export interface LevelUpEvent {
  readonly previousLevel: number;
  readonly newLevel: number;
  readonly state: PlayerExperienceState;
}

export type LevelUpListener = (event: LevelUpEvent) => void;

/**
 * Sistema modular de experiencia y niveles.
 * 100% desacoplado de Phaser para poder ejecutarse de forma idéntica en cliente o en un servidor autoritativo.
 * Garantiza que cada entidad destruida (identificada por su targetId) solo otorgue experiencia una única vez
 * y notifica los cambios de nivel a sistemas suscritos (como EvolutionSystem) sin alterar la XP.
 */
export class ExperienceSystem {
  private readonly config: ExperienceCurveConfigSpec;
  private readonly rewardedTargetIds: Set<string> = new Set();
  private readonly levelUpListeners: Set<LevelUpListener> = new Set();

  private level: number;
  private currentLevelXp: number = 0;
  private totalXpAccumulated: number = 0;
  private polygonsDestroyed: number = 0;
  private enemiesDefeated: number = 0;
  private bossesDefeated: number = 0;

  constructor(config: ExperienceCurveConfigSpec = EXPERIENCE_CONFIG) {
    this.config = config;
    this.level = config.startingLevel;
  }

  /**
   * Permite a sistemas desacoplados (como EvolutionSystem) suscribirse a las subidas de nivel.
   * Devuelve una función para cancelar la suscripción al cerrar la escena.
   */
  public subscribeToLevelUp(listener: LevelUpListener): () => void {
    this.levelUpListeners.add(listener);
    return () => {
      this.levelUpListeners.delete(listener);
    };
  }

  /**
   * Otorga experiencia procedente de un objetivo destruido.
   * Si el targetId ya fue procesado previamente, ignora la recompensa para evitar duplicados.
   */
  public awardExperienceFromTarget(
    targetId: string,
    xpAmount: number,
    targetCategory: 'POLYGON' | 'ENEMY' | 'BOSS' = 'POLYGON'
  ): ExperienceGrantEvent {
    if (xpAmount <= 0 || this.rewardedTargetIds.has(targetId)) {
      return {
        granted: false,
        xpAdded: 0,
        leveledUp: false,
        previousLevel: this.level,
        newLevel: this.level,
        state: this.getState(),
      };
    }

    this.rewardedTargetIds.add(targetId);
    if (targetCategory === 'BOSS') {
      this.bossesDefeated += 1;
    } else if (targetCategory === 'ENEMY') {
      this.enemiesDefeated += 1;
    } else {
      this.polygonsDestroyed += 1;
    }

    // Limitar tamaño del historial de IDs procesados en sesiones largas
    if (this.rewardedTargetIds.size > 2000) {
      const oldestId = this.rewardedTargetIds.values().next().value;
      if (oldestId) {
        this.rewardedTargetIds.delete(oldestId);
      }
    }

    const previousLevel = this.level;
    this.totalXpAccumulated += xpAmount;
    this.currentLevelXp += xpAmount;

    while (this.level < this.config.maxLevel) {
      const requiredForCurrent = calculateRequiredXpForLevel(
        this.level,
        this.config
      );
      if (this.currentLevelXp >= requiredForCurrent) {
        this.currentLevelXp -= requiredForCurrent;
        this.level += 1;
      } else {
        break;
      }
    }

    // Si alcanzó el nivel máximo, fijar el progreso al tope del nivel
    if (this.level >= this.config.maxLevel) {
      const maxCap = calculateRequiredXpForLevel(
        this.config.maxLevel,
        this.config
      );
      this.currentLevelXp = Math.min(this.currentLevelXp, maxCap);
    }

    const stateSnapshot = this.getState();
    const leveledUp = this.level > previousLevel;

    if (leveledUp) {
      this.emitLevelUp({
        previousLevel,
        newLevel: this.level,
        state: stateSnapshot,
      });
    }

    return {
      granted: true,
      xpAdded: xpAmount,
      leveledUp,
      previousLevel,
      newLevel: this.level,
      state: stateSnapshot,
    };
  }

  /**
   * Utilidad explícita de pruebas para alcanzar directamente un nivel hito (ej. 5, 10, 15 o 20)
   * y disparar el mismo evento LevelUpEvent que ocurre durante una partida real,
   * sin alterar la fórmula ni las recompensas de los polígonos.
   */
  public reachLevelForTesting(targetLevel: number): LevelUpEvent | null {
    const clampedTarget = Math.min(
      this.config.maxLevel,
      Math.floor(targetLevel)
    );
    if (clampedTarget <= this.level) {
      return null;
    }

    const previousLevel = this.level;
    this.level = clampedTarget;
    this.currentLevelXp = 0;

    const event: LevelUpEvent = {
      previousLevel,
      newLevel: this.level,
      state: this.getState(),
    };
    this.emitLevelUp(event);
    return event;
  }

  public getCurrentLevel(): number {
    return this.level;
  }

  public getState(): PlayerExperienceState {
    const required = calculateRequiredXpForLevel(this.level, this.config);
    const remaining =
      this.level >= this.config.maxLevel
        ? 0
        : Math.max(0, required - this.currentLevelXp);
    const ratio =
      this.level >= this.config.maxLevel
        ? 1
        : Math.min(1, Math.max(0, this.currentLevelXp / required));

    return {
      level: this.level,
      currentLevelXp: this.currentLevelXp,
      xpRequiredForNextLevel: required,
      xpRemainingForNextLevel: remaining,
      totalXpAccumulated: this.totalXpAccumulated,
      progressRatio: ratio,
      polygonsDestroyed: this.polygonsDestroyed,
      enemiesDefeated: this.enemiesDefeated,
      bossesDefeated: this.bossesDefeated,
    };
  }

  private emitLevelUp(event: LevelUpEvent): void {
    for (const listener of this.levelUpListeners) {
      listener(event);
    }
  }
}
