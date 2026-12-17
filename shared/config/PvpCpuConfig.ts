import type { PvpParticipantScore, PvpPlayerOutcome } from './PvpConfig';

/**
 * CONFIGURACIÓN DEL MODO DE ENTRENAMIENTO CONTRA CPU (ONLINE PVP 1 VS 1 LOCAL)
 *
 * Reglas invariables:
 *  - Ejecución 100% local sin conexión al servidor ni a Colyseus/Render.
 *  - La CPU comparte exactamente la misma física, vida, colisiones, proyectiles,
 *    cadencia base, velocidad y cooldown de impulso que un jugador humano.
 *  - Los parámetros de dificultad SOLO afectan la toma de decisiones de la IA
 *    (reacción, puntería, predicción, evasión y posicionamiento), jamás otorgan
 *    ventajas físicas ni modifican estadísticas base.
 *  - Las partidas de entrenamiento NO conceden Estelas, Puntos de victoria ni
 *    estadísticas competitivas en la cuenta.
 */

export type PvpMatchMode = 'ONLINE_COMPETITIVE' | 'CPU_TRAINING';
export type PvpCpuDifficulty = 'BEGINNER' | 'COMPETITOR';

export interface PvpCpuDifficultyProfile {
  readonly id: PvpCpuDifficulty;
  readonly label: string;
  readonly shortLabel: string;
  readonly botName: string;
  readonly subtitle: string;
  readonly traits: readonly string[];
  /** Intervalo entre reevaluaciones tácticas (ms). Mayor = reacción más lenta. */
  readonly reactionIntervalMs: number;
  /** Intervalo entre actualizaciones de seguimiento de puntería (ms). */
  readonly aimUpdateIntervalMs: number;
  /** Dispersión angular máxima al disparar (radianes). */
  readonly aimSpreadRad: number;
  /** Factor de predicción de trayectoria del objetivo [0..1]. */
  readonly leadFactor: number;
  /** Distancia mínima/máxima preferida de combate (px). */
  readonly preferredMinRangePx: number;
  readonly preferredMaxRangePx: number;
  /** Intervalo aproximado de cambio de dirección lateral (ms). */
  readonly strafeSwitchIntervalMs: number;
  /** Peso del movimiento lateral / evasivo [0..1]. */
  readonly strafeWeight: number;
  /** Tolerancia angular para abrir fuego (radianes). */
  readonly fireAlignmentToleranceRad: number;
  /** Probabilidad de sostener fuego cuando hay ventana de disparo [0..1]. */
  readonly fireBurstProbability: number;
  /** Pausa voluntaria adicional entre disparos (>= 0, nunca más rápido que un jugador). */
  readonly fireHesitationExtraMs: number;
  /** Comprueba línea de visión libre de bloques antes de disparar. */
  readonly requireClearLineOfSight: boolean;
  /** Activa maniobras evasivas frente a proyectiles entrantes. */
  readonly evadeProjectiles: boolean;
  /** Horizonte de detección de proyectiles entrantes (ms). */
  readonly projectileThreatLookaheadMs: number;
  /** Intervalo mínimo entre decisiones de impulso (>= cooldown oficial). */
  readonly minDashDecisionIntervalMs: number;
  /** Probabilidad de usar el impulso para esquivar una amenaza real. */
  readonly dashEvadeProbability: number;
  /** Usa impulso táctico para flanquear o rematar cuando hay ventaja. */
  readonly dashFlankWhenAdvantage: boolean;
  /** Busca cobertura detrás de bloques cuando tiene poca vida. */
  readonly useCoverWhenLowHp: boolean;
  /** Distancia anticipada para rodear bloques sólidos sin chocar innecesariamente (px). */
  readonly obstacleAvoidanceLookaheadPx: number;
}

export const PVP_CPU_DIFFICULTY_PROFILES: Readonly<
  Record<PvpCpuDifficulty, PvpCpuDifficultyProfile>
> = {
  BEGINNER: {
    id: 'BEGINNER',
    label: 'PRINCIPIANTE',
    shortLabel: 'Principiante',
    botName: 'CPU · Principiante',
    subtitle: 'Ritmo accesible para aprender controles, coberturas y puntería.',
    traits: [
      'Reacciones más lentas',
      'Precisión moderada-baja sin predicción',
      'Desplazamientos sencillos y predecibles',
      'Uso ocasional de impulsos evasivos',
    ],
    reactionIntervalMs: 420,
    aimUpdateIntervalMs: 290,
    aimSpreadRad: 0.27,
    leadFactor: 0,
    preferredMinRangePx: 300,
    preferredMaxRangePx: 560,
    strafeSwitchIntervalMs: 2400,
    strafeWeight: 0.3,
    fireAlignmentToleranceRad: 0.36,
    fireBurstProbability: 0.56,
    fireHesitationExtraMs: 240,
    requireClearLineOfSight: false,
    evadeProjectiles: false,
    projectileThreatLookaheadMs: 240,
    minDashDecisionIntervalMs: 9500,
    dashEvadeProbability: 0.16,
    dashFlankWhenAdvantage: false,
    useCoverWhenLowHp: false,
    obstacleAvoidanceLookaheadPx: 115,
  },
  COMPETITOR: {
    id: 'COMPETITOR',
    label: 'COMPETIDOR',
    shortLabel: 'Competidor',
    botName: 'CPU · Competidor',
    subtitle: 'Duelo táctico exigente con seguimiento predictivo y evasión activa.',
    traits: [
      'Reacciones rápidas y seguimiento preciso',
      'Predicción de movimiento y línea de visión',
      'Maniobras evasivas y uso de coberturas',
      'Impulsos estratégicos defensivos y ofensivos',
    ],
    reactionIntervalMs: 90,
    aimUpdateIntervalMs: 50,
    aimSpreadRad: 0.042,
    leadFactor: 0.88,
    preferredMinRangePx: 250,
    preferredMaxRangePx: 450,
    strafeSwitchIntervalMs: 780,
    strafeWeight: 0.85,
    fireAlignmentToleranceRad: 0.17,
    fireBurstProbability: 0.94,
    fireHesitationExtraMs: 0,
    requireClearLineOfSight: true,
    evadeProjectiles: true,
    projectileThreatLookaheadMs: 820,
    minDashDecisionIntervalMs: 3400,
    dashEvadeProbability: 0.88,
    dashFlankWhenAdvantage: true,
    useCoverWhenLowHp: true,
    obstacleAvoidanceLookaheadPx: 175,
  },
};

export const PVP_TRAINING_REWARD_POLICY = {
  estelasEarned: 0,
  victoryPointsEarned: 0,
  persistedToAccount: false,
  grantsCompetitiveStats: false,
} as const;

export const PVP_LOCAL_HUMAN_SESSION_ID = 'local_human_player' as const;
export const PVP_LOCAL_CPU_SESSION_ID = 'local_cpu_opponent' as const;

/**
 * Resuelve únicamente el resultado deportivo (Victoria / Derrota / Empate)
 * de una sesión de entrenamiento contra CPU, garantizando siempre 0 recompensas
 * competitivas (0 Estelas, 0 Puntos de victoria).
 */
export function resolvePvpTrainingOutcome(
  human: PvpParticipantScore,
  cpu: PvpParticipantScore
): {
  readonly outcomeType: 'WIN' | 'DRAW';
  readonly winnerSessionId: string;
  readonly outcomeBySessionId: Readonly<Record<string, PvpPlayerOutcome>>;
  readonly estelasEarned: 0;
  readonly victoryPointsEarned: 0;
} {
  if (human.kills > cpu.kills) {
    return {
      outcomeType: 'WIN',
      winnerSessionId: human.sessionId,
      outcomeBySessionId: {
        [human.sessionId]: 'WIN',
        [cpu.sessionId]: 'LOSS',
      },
      estelasEarned: 0,
      victoryPointsEarned: 0,
    };
  }
  if (cpu.kills > human.kills) {
    return {
      outcomeType: 'WIN',
      winnerSessionId: cpu.sessionId,
      outcomeBySessionId: {
        [human.sessionId]: 'LOSS',
        [cpu.sessionId]: 'WIN',
      },
      estelasEarned: 0,
      victoryPointsEarned: 0,
    };
  }
  return {
    outcomeType: 'DRAW',
    winnerSessionId: '',
    outcomeBySessionId: {
      [human.sessionId]: 'DRAW',
      [cpu.sessionId]: 'DRAW',
    },
    estelasEarned: 0,
    victoryPointsEarned: 0,
  };
}
