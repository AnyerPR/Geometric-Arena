import React, { useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Cpu,
  Globe,
  ShieldOff,
  Sparkles,
  Swords,
  Trophy,
  X,
} from 'lucide-react';
import { PVP_REWARDS } from '../../shared/config/PvpConfig';
import {
  PVP_CPU_DIFFICULTY_PROFILES,
  type PvpCpuDifficulty,
} from '../../shared/config/PvpCpuConfig';
import {
  MEDIEVAL_MATCH_REWARDS,
  MEDIEVAL_TARGET_KILLS,
} from '../../shared/config/MedievalArenaConfig';
import { SciFiButton, SciFiPanel } from './SciFiUiKit';

interface PvpModeSelectorModalProps {
  readonly isOpen: boolean;
  readonly initialTab?: 'ONLINE' | 'CPU_TRAINING' | 'MEDIEVAL';
  readonly initialDifficulty?: PvpCpuDifficulty;
  readonly onClose: () => void;
  readonly onStartOnlineCompetitive: () => void;
  readonly onStartCpuTraining: (difficulty: PvpCpuDifficulty) => void;
  readonly onStartMedievalArena?: () => void;
  readonly onStartMedievalTraining?: () => void;
}

export const PvpModeSelectorModal: React.FC<PvpModeSelectorModalProps> = ({
  isOpen,
  initialTab = 'CPU_TRAINING',
  initialDifficulty = 'BEGINNER',
  onClose,
  onStartOnlineCompetitive,
  onStartCpuTraining,
  onStartMedievalArena,
  onStartMedievalTraining,
}) => {
  const [selectedDifficulty, setSelectedDifficulty] =
    useState<PvpCpuDifficulty>(initialDifficulty);

  if (!isOpen) return null;

  const difficulties: readonly PvpCpuDifficulty[] = ['BEGINNER', 'COMPETITOR'];
  const activeProfile = PVP_CPU_DIFFICULTY_PROFILES[selectedDifficulty];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#02090d]/85 backdrop-blur-md p-1.5 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pvp-mode-selector-title"
      data-testid="pvp-mode-selector-modal"
    >
      <SciFiPanel
        variant="modal"
        className="w-full max-w-4xl max-h-[95dvh] sm:max-h-[92dvh] overflow-y-auto touch-scroll-y scifi-scroll p-3 sm:p-6 space-y-3 sm:space-y-5 border border-rose-400/45 shadow-[0_0_50px_rgba(244,63,94,0.18)]"
      >
        {/* Cabecera */}
        <div className="flex items-start justify-between gap-3 border-b border-teal-500/25 pb-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-md bg-rose-950/80 border border-rose-400/50 text-[10px] font-mono-tabular font-bold uppercase tracking-wider text-rose-200">
              <Swords className="w-3.5 h-3.5" />
              <span>ONLINE PVP · 1 VS 1</span>
            </div>
            <h2
              id="pvp-mode-selector-title"
              className="text-lg sm:text-2xl font-extrabold tracking-wide text-teal-50"
            >
              SELECCIONA MODALIDAD DE DUELO
            </h2>
            <p className="text-xs sm:text-sm text-teal-200/80">
              Elige entre duelo espacial competitivo, Arena Medieval de
              gladiadores o práctica local contra CPU sin conexión.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar selector de PvP"
            className="p-2 rounded-lg border border-teal-500/35 bg-[#051820] text-teal-200 hover:border-rose-400/60 hover:text-rose-200 transition-colors cursor-pointer"
            data-testid="pvp-mode-selector-close-btn"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Dos modalidades independientes */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* 1. PVP ONLINE COMPETITIVO */}
          <div
            className={`lg:col-span-5 rounded-xl border p-4 sm:p-5 flex flex-col justify-between gap-4 bg-[#061219]/90 ${
              initialTab === 'ONLINE'
                ? 'border-rose-400/75 shadow-[0_0_24px_rgba(244,63,94,0.16)]'
                : 'border-rose-500/35'
            }`}
            data-testid="pvp-mode-card-online"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-rose-950/90 border border-rose-400/50 text-[10px] font-mono-tabular font-bold uppercase text-rose-200">
                  <Globe className="w-3 h-3" />
                  <span>COMPETITIVO · EN LÍNEA</span>
                </span>
                <span className="text-[11px] font-mono-tabular text-rose-300/90 font-bold">
                  02:30 min
                </span>
              </div>

              <div>
                <h3 className="text-lg font-extrabold text-rose-100">
                  1. PVP ONLINE
                </h3>
                <p className="text-xs text-teal-100/80 mt-1 leading-relaxed">
                  Enfrentamiento oficial 1 contra 1 frente a otro piloto real,
                  controlado por servidor autoritativo con recompensas
                  competitivas.
                </p>
              </div>

              <div className="rounded-lg border border-rose-500/25 bg-[#040c11]/90 p-3 space-y-2 text-xs font-mono-tabular">
                <div className="text-[10px] uppercase tracking-wider text-rose-300 font-bold">
                  Recompensas competitivas
                </div>
                <div className="flex items-center justify-between text-emerald-200">
                  <span className="inline-flex items-center gap-1.5">
                    <Trophy className="w-3.5 h-3.5 text-amber-300" />
                    Victoria
                  </span>
                  <span className="font-bold">
                    +{PVP_REWARDS.WIN.victoryPoints} PV · +
                    {PVP_REWARDS.WIN.estelas} Estelas
                  </span>
                </div>
                <div className="flex items-center justify-between text-rose-200/90">
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                    Derrota
                  </span>
                  <span>+{PVP_REWARDS.LOSS.estelas} Estelas</span>
                </div>
                <div className="flex items-center justify-between text-amber-200/90">
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-cyan-300" />
                    Empate
                  </span>
                  <span>+{PVP_REWARDS.DRAW.estelas} Estelas</span>
                </div>
              </div>
            </div>

            <SciFiButton
              size="md"
              tone="rose"
              onClick={onStartOnlineCompetitive}
              className="w-full"
              data-testid="pvp-mode-select-online-btn"
            >
              <Swords className="w-4 h-4" />
              <span>BUSCAR DUELO ONLINE</span>
            </SciFiButton>
          </div>

          {/* 2. ENTRENAMIENTO CPU LOCAL */}
          <div
            className={`lg:col-span-7 rounded-xl border p-4 sm:p-5 flex flex-col justify-between gap-4 bg-[#05141c]/95 ${
              initialTab === 'CPU_TRAINING'
                ? 'border-cyan-400/75 shadow-[0_0_24px_rgba(34,211,238,0.16)]'
                : 'border-cyan-500/35'
            }`}
            data-testid="pvp-mode-card-cpu"
          >
            <div className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-cyan-950/90 border border-cyan-400/55 text-[10px] font-mono-tabular font-bold uppercase text-cyan-200">
                  <Bot className="w-3 h-3" />
                  <span>PRÁCTICA LOCAL · SIN CONEXIÓN</span>
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-mono-tabular text-amber-300 font-bold">
                  <ShieldOff className="w-3.5 h-3.5" />
                  <span>Sin Estelas ni PV</span>
                </span>
              </div>

              <div>
                <h3 className="text-lg font-extrabold text-cyan-100">
                  2. ENTRENAMIENTO CPU
                </h3>
                <p className="text-xs text-teal-100/80 mt-1 leading-relaxed">
                  Duelo 1 vs 1 en tu equipo contra inteligencia artificial con
                  las mismas reglas físicas, colisiones, vida y reaparición que
                  un jugador real.
                </p>
              </div>

              {/* Selector de dificultad antes de iniciar */}
              <div className="space-y-2">
                <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-cyan-300 font-bold">
                  Elige dificultad de la CPU
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {difficulties.map((diff) => {
                    const profile = PVP_CPU_DIFFICULTY_PROFILES[diff];
                    const isSelected = selectedDifficulty === diff;
                    const isCompetitor = diff === 'COMPETITOR';

                    return (
                      <button
                        key={diff}
                        type="button"
                        onClick={() => setSelectedDifficulty(diff)}
                        data-testid={
                          diff === 'BEGINNER'
                            ? 'pvp-cpu-difficulty-beginner'
                            : 'pvp-cpu-difficulty-competitor'
                        }
                        aria-pressed={isSelected}
                        className={`text-left rounded-xl border p-3 transition-all cursor-pointer space-y-2 ${
                          isSelected
                            ? isCompetitor
                              ? 'border-amber-400 bg-amber-950/35 shadow-[0_0_16px_rgba(251,191,36,0.2)]'
                              : 'border-emerald-400 bg-emerald-950/35 shadow-[0_0_16px_rgba(52,211,153,0.2)]'
                            : 'border-teal-500/25 bg-[#030e14]/85 hover:border-cyan-400/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1.5 text-xs font-extrabold font-mono-tabular tracking-wide ${
                              isCompetitor
                                ? 'text-amber-200'
                                : 'text-emerald-200'
                            }`}
                          >
                            <Cpu className="w-3.5 h-3.5" />
                            <span>{profile.label}</span>
                          </span>
                          {isSelected && (
                            <CheckCircle2
                              className={`w-4 h-4 shrink-0 ${
                                isCompetitor
                                  ? 'text-amber-300'
                                  : 'text-emerald-300'
                              }`}
                            />
                          )}
                        </div>

                        <ul className="space-y-1 text-[11px] text-teal-100/80 leading-snug">
                          {profile.traits.map((trait) => (
                            <li key={trait} className="flex items-start gap-1.5">
                              <span
                                className={`mt-1 w-1.5 h-1.5 rounded-full shrink-0 ${
                                  isCompetitor
                                    ? 'bg-amber-400'
                                    : 'bg-emerald-400'
                                }`}
                              />
                              <span>{trait}</span>
                            </li>
                          ))}
                        </ul>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-lg border border-amber-400/35 bg-amber-950/25 px-3 py-2 text-[11px] text-amber-100/90 flex items-center gap-2">
                <ShieldOff className="w-4 h-4 text-amber-300 shrink-0" />
                <span>
                  Solo entrenamiento: no concede Estelas, Puntos de victoria ni
                  altera tus estadísticas competitivas.
                </span>
              </div>
            </div>

            <SciFiButton
              size="md"
              tone={selectedDifficulty === 'COMPETITOR' ? 'amber' : 'mint'}
              onClick={() => onStartCpuTraining(selectedDifficulty)}
              className="w-full"
              data-testid="pvp-mode-select-cpu-btn"
            >
              <Bot className="w-4 h-4" />
              <span>INICIAR ENTRENAMIENTO · {activeProfile.label}</span>
            </SciFiButton>
          </div>

          {/* 3. ARENA MEDIEVAL (GLADIADORES 1 VS 1 ONLINE) */}
          {onStartMedievalArena && (
            <div
              className={`lg:col-span-12 rounded-xl border p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 bg-[#1a120a]/95 ${
                initialTab === 'MEDIEVAL'
                  ? 'border-amber-400/85 shadow-[0_0_28px_rgba(245,158,11,0.22)]'
                  : 'border-amber-500/45'
              }`}
              data-testid="pvp-mode-card-medieval"
            >
              <div className="space-y-2.5 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-amber-950/90 border border-amber-400/60 text-[10px] font-mono-tabular font-bold uppercase text-amber-200">
                    <Globe className="w-3 h-3" />
                    <span>COMPETITIVO · COLISEO ONLINE</span>
                  </span>
                  <span className="text-[11px] font-mono-tabular text-amber-300/90 font-bold">
                    03:00 min · {MEDIEVAL_TARGET_KILLS} bajas
                  </span>
                </div>

                <div>
                  <h3 className="text-lg font-extrabold text-amber-100">
                    3. ARENA MEDIEVAL
                  </h3>
                  <p className="text-xs text-stone-200/85 mt-1 leading-relaxed max-w-2xl">
                    Combate cuerpo a cuerpo online entre gladiadores con armas
                    medievales, defensa con escudo y progresión independiente de
                    tu Gladiador (nivel, atributos y arsenal medieval).
                  </p>
                </div>

                <div className="flex flex-wrap gap-2 text-[11px] font-mono-tabular">
                  <span className="px-2.5 py-1 rounded-md border border-amber-500/35 bg-black/40 text-amber-200">
                    Victoria: +20 a +29 Estelas (según nivel) · +{MEDIEVAL_MATCH_REWARDS.WIN.baseXp}+ XP Gladiador y Arma
                  </span>
                  <span className="px-2.5 py-1 rounded-md border border-stone-600/50 bg-black/35 text-stone-200">
                    Empate / Derrota: 0 Estelas · +XP Gladiador y Arma
                  </span>
                </div>
              </div>

              <div className="md:w-64 shrink-0 space-y-2">
                <SciFiButton
                  size="md"
                  tone="amber"
                  onClick={onStartMedievalArena}
                  className="w-full"
                  data-testid="pvp-mode-select-medieval-btn"
                >
                  <Swords className="w-4 h-4" />
                  <span>ENTRAR A ARENA MEDIEVAL</span>
                </SciFiButton>
                {onStartMedievalTraining && (
                  <SciFiButton
                    size="sm"
                    tone="mint"
                    onClick={onStartMedievalTraining}
                    className="w-full"
                    data-testid="pvp-mode-select-medieval-training-btn"
                  >
                    <Bot className="w-4 h-4" />
                    <span>ENTRENAMIENTO MEDIEVAL</span>
                  </SciFiButton>
                )}
              </div>
            </div>
          )}
        </div>
      </SciFiPanel>
    </div>
  );
};
