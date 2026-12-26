import React, { useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Cpu,
  ShieldOff,
  Sparkles,
  Swords,
  UserCheck,
  X,
} from 'lucide-react';
import {
  MEDIEVAL_CPU_DIFFICULTIES,
  MEDIEVAL_WEAPONS_CATALOG,
  type GladiatorColorId,
  type MedievalCpuDifficulty,
  type MedievalTrainingConfig,
  type MedievalTrainingSubMode,
  type MedievalWeaponId,
} from '../../shared/config/MedievalArenaConfig';
import { resolvePublicAssetUrl } from '../game/config/UiAssetsConfig';
import { SciFiButton, SciFiPanel } from './SciFiUiKit';

export interface MedievalTrainingModalProps {
  readonly isOpen: boolean;
  readonly defaultPlayerName: string;
  readonly defaultPlayerColorId: GladiatorColorId;
  readonly defaultPlayerWeaponId: MedievalWeaponId;
  readonly onClose: () => void;
  readonly onStartTraining: (config: MedievalTrainingConfig) => void;
}

const SUB_MODES: readonly {
  readonly id: MedievalTrainingSubMode;
  readonly title: string;
  readonly subtitle: string;
  readonly icon: React.ReactNode;
}[] = [
  {
    id: 'FREE_PRACTICE',
    title: 'Entrenamiento Libre',
    subtitle: `Prueba las ${MEDIEVAL_WEAPONS_CATALOG.length} armas en vivo y practica combos, bloqueos y esquivas.`,
    icon: <Swords className="w-4 h-4 text-amber-300" />,
  },
  {
    id: 'VS_CPU',
    title: 'Combate contra CPU',
    subtitle: 'Duelo 1 vs 1 contra IA táctica en Fácil, Normal o Difícil.',
    icon: <UserCheck className="w-4 h-4 text-cyan-300" />,
  },
  {
    id: 'CPU_VS_CPU',
    title: 'CPU contra CPU',
    subtitle: 'Observa un combate autónomo entre dos gladiadores controlados por IA.',
    icon: <Bot className="w-4 h-4 text-violet-300" />,
  },
];

const DIFFICULTY_ORDER: readonly MedievalCpuDifficulty[] = [
  'EASY',
  'NORMAL',
  'HARD',
];

export const MedievalTrainingModal: React.FC<MedievalTrainingModalProps> = ({
  isOpen,
  defaultPlayerName,
  defaultPlayerColorId,
  defaultPlayerWeaponId,
  onClose,
  onStartTraining,
}) => {
  const [subMode, setSubMode] =
    useState<MedievalTrainingSubMode>('FREE_PRACTICE');
  const [playerWeaponId, setPlayerWeaponId] = useState<MedievalWeaponId>(
    defaultPlayerWeaponId
  );
  const [cpu1WeaponId, setCpu1WeaponId] =
    useState<MedievalWeaponId>('SWORD_IRON');
  const [cpu1Difficulty, setCpu1Difficulty] =
    useState<MedievalCpuDifficulty>('NORMAL');
  const [cpu2WeaponId, setCpu2WeaponId] =
    useState<MedievalWeaponId>('BATTLE_AXE');
  const [cpu2Difficulty, setCpu2Difficulty] =
    useState<MedievalCpuDifficulty>('HARD');
  const [allowSpecialSkills, setAllowSpecialSkills] = useState<boolean>(true);
  const [dummyBehavior, setDummyBehavior] = useState<
    'PASSIVE' | 'GUARD' | 'LIGHT_SPAR'
  >('GUARD');

  if (!isOpen) return null;

  const handleLaunch = () => {
    onStartTraining({
      subMode,
      playerWeaponId,
      playerColorId: defaultPlayerColorId,
      playerName: defaultPlayerName || 'Gladiador',
      cpu1WeaponId,
      cpu1Difficulty,
      cpu2WeaponId,
      cpu2Difficulty,
      allowSpecialSkills,
      freePracticeDummyBehavior: dummyBehavior,
    });
  };

  const renderWeaponPicker = (
    title: string,
    selectedId: MedievalWeaponId,
    onSelect: (id: MedievalWeaponId) => void,
    testPrefix: string
  ) => (
    <div className="space-y-1.5">
      <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-amber-300 font-bold">
        {title}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
        {MEDIEVAL_WEAPONS_CATALOG.map((w) => {
          const active = selectedId === w.id;
          return (
            <button
              key={w.id}
              type="button"
              onClick={() => onSelect(w.id)}
              data-testid={`${testPrefix}-${w.id}`}
              className={`rounded-lg border p-2 text-left flex items-center gap-2 transition-all cursor-pointer ${
                active
                  ? 'border-amber-400 bg-amber-950/55 text-amber-50 shadow-[0_0_12px_rgba(251,191,36,0.22)]'
                  : 'border-stone-700/80 bg-[#120c07]/90 text-stone-300 hover:border-amber-500/50'
              }`}
            >
              <img
                src={resolvePublicAssetUrl(w.assetPath)}
                alt={w.name}
                className="w-7 h-7 object-contain shrink-0"
              />
              <div className="min-w-0">
                <div className="text-[11px] font-extrabold truncate">
                  {w.name}
                </div>
                <div className="text-[9px] text-stone-400 truncate">
                  {w.rarity}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );

  const renderDifficultyPicker = (
    title: string,
    selected: MedievalCpuDifficulty,
    onSelect: (d: MedievalCpuDifficulty) => void,
    testPrefix: string
  ) => (
    <div className="space-y-1.5">
      <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-cyan-300 font-bold">
        {title}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {DIFFICULTY_ORDER.map((diffId) => {
          const spec = MEDIEVAL_CPU_DIFFICULTIES[diffId];
          const active = selected === diffId;
          return (
            <button
              key={diffId}
              type="button"
              onClick={() => onSelect(diffId)}
              data-testid={`${testPrefix}-${diffId}`}
              className={`rounded-xl border p-2.5 text-left transition-all cursor-pointer space-y-1 ${
                active
                  ? diffId === 'HARD'
                    ? 'border-rose-400 bg-rose-950/45 text-rose-100'
                    : diffId === 'NORMAL'
                      ? 'border-amber-400 bg-amber-950/45 text-amber-100'
                      : 'border-emerald-400 bg-emerald-950/45 text-emerald-100'
                  : 'border-stone-700/80 bg-[#0d0906]/85 text-stone-300 hover:border-amber-500/45'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5" />
                  {spec.label}
                </span>
                {active && <CheckCircle2 className="w-3.5 h-3.5" />}
              </div>
              <p className="text-[10px] text-stone-300/85 leading-snug">
                {spec.description}
              </p>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#080503]/85 backdrop-blur-md p-2 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="medieval-training-modal-title"
      data-testid="medieval-training-modal"
    >
      <SciFiPanel
        variant="modal"
        className="w-full max-w-4xl max-h-[94dvh] overflow-y-auto touch-scroll-y scifi-scroll p-3.5 sm:p-6 space-y-4 border border-amber-500/55 bg-[#150e08]/98 shadow-[0_0_50px_rgba(245,158,11,0.22)]"
      >
        {/* Cabecera */}
        <div className="flex items-start justify-between gap-3 border-b border-amber-500/25 pb-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-amber-950/90 border border-amber-400/55 text-[10px] font-mono-tabular font-bold uppercase tracking-wider text-amber-200">
              <Swords className="w-3.5 h-3.5" />
              <span>ENTRENAMIENTO MEDIEVAL · 100% LOCAL</span>
            </div>
            <h2
              id="medieval-training-modal-title"
              className="text-lg sm:text-2xl font-black tracking-wide text-amber-50"
            >
              ARENA DE PRÁCTICA DE GLADIADORES
            </h2>
            <p className="text-xs text-stone-300">
              Todas las armas y sus 3 ataques están disponibles aquí para
              entrenar distancias, combos, bloqueos y esquivas.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar Entrenamiento Medieval"
            data-testid="medieval-training-close-btn"
            className="p-2 rounded-lg border border-amber-500/35 bg-black/50 text-amber-200 hover:border-rose-400/60 hover:text-rose-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Selector de los 3 submodos */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {SUB_MODES.map((m) => {
            const active = subMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setSubMode(m.id)}
                data-testid={`medieval-training-submode-${m.id}`}
                className={`rounded-xl border p-3 text-left transition-all cursor-pointer space-y-1 ${
                  active
                    ? 'border-amber-400 bg-amber-950/50 shadow-[0_0_16px_rgba(245,158,11,0.25)]'
                    : 'border-stone-700/80 bg-[#0e0905]/90 hover:border-amber-500/50'
                }`}
              >
                <div className="flex items-center gap-2 text-xs sm:text-sm font-extrabold text-amber-100">
                  {m.icon}
                  <span>{m.title}</span>
                </div>
                <p className="text-[11px] text-stone-300/85 leading-snug">
                  {m.subtitle}
                </p>
              </button>
            );
          })}
        </div>

        {/* Configuración específica según submodo */}
        <div className="space-y-4 rounded-xl border border-amber-500/25 bg-black/35 p-3.5">
          {subMode === 'FREE_PRACTICE' && (
            <>
              {renderWeaponPicker(
                'Tu Arma Inicial (podrás cambiarla en vivo dentro de la arena)',
                playerWeaponId,
                setPlayerWeaponId,
                'training-player-weapon'
              )}

              <div className="space-y-1.5">
                <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-cyan-300 font-bold">
                  Comportamiento del Maniquí de Práctica
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(
                    [
                      [
                        'PASSIVE',
                        'Pasivo',
                        'Quieto para probar alcances, combos y habilidades especiales.',
                      ],
                      [
                        'GUARD',
                        'Escudo Activo',
                        'Se cubre para practicar ataques fuertes y rotura de guardia.',
                      ],
                      [
                        'LIGHT_SPAR',
                        'Sparring Ligero',
                        'Lanza golpes suaves para practicar bloqueos y esquivas.',
                      ],
                    ] as const
                  ).map(([id, label, desc]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setDummyBehavior(id)}
                      data-testid={`training-setup-dummy-${id}`}
                      className={`rounded-lg border p-2.5 text-left cursor-pointer ${
                        dummyBehavior === id
                          ? 'border-cyan-400 bg-cyan-950/55 text-cyan-100'
                          : 'border-stone-700 bg-stone-950/75 text-stone-300'
                      }`}
                    >
                      <div className="text-xs font-extrabold">{label}</div>
                      <div className="text-[10px] text-stone-300/85 mt-0.5">
                        {desc}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {subMode === 'VS_CPU' && (
            <>
              {renderWeaponPicker(
                'Tu Arma (7 disponibles con sus 3 ataques activos)',
                playerWeaponId,
                setPlayerWeaponId,
                'training-player-weapon'
              )}
              {renderWeaponPicker(
                'Arma del Gladiador CPU',
                cpu1WeaponId,
                setCpu1WeaponId,
                'training-cpu1-weapon'
              )}
              {renderDifficultyPicker(
                'Dificultad de la CPU',
                cpu1Difficulty,
                setCpu1Difficulty,
                'training-cpu1-diff'
              )}
            </>
          )}

          {subMode === 'CPU_VS_CPU' && (
            <>
              {renderWeaponPicker(
                'Arma de CPU 1 (Rojo)',
                cpu1WeaponId,
                setCpu1WeaponId,
                'training-cpu1-weapon'
              )}
              {renderDifficultyPicker(
                'Dificultad de CPU 1',
                cpu1Difficulty,
                setCpu1Difficulty,
                'training-cpu1-diff'
              )}
              {renderWeaponPicker(
                'Arma de CPU 2 (Púrpura)',
                cpu2WeaponId,
                setCpu2WeaponId,
                'training-cpu2-weapon'
              )}
              {renderDifficultyPicker(
                'Dificultad de CPU 2',
                cpu2Difficulty,
                setCpu2Difficulty,
                'training-cpu2-diff'
              )}
            </>
          )}

          {/* Toggle de Habilidades Especiales para CPU */}
          {subMode !== 'FREE_PRACTICE' && (
            <label className="flex items-center justify-between gap-3 rounded-lg border border-amber-500/25 bg-[#120c07]/85 px-3 py-2 cursor-pointer">
              <div className="flex items-center gap-2 text-xs text-amber-100">
                <Sparkles className="w-4 h-4 text-sky-300 shrink-0" />
                <span>
                  Permitir Habilidades Especiales (Nv.12) a la CPU en este
                  entrenamiento
                </span>
              </div>
              <input
                type="checkbox"
                checked={allowSpecialSkills}
                onChange={(e) => setAllowSpecialSkills(e.target.checked)}
                className="w-4 h-4 accent-amber-500 cursor-pointer"
              />
            </label>
          )}
        </div>

        {/* Aviso obligatorio de 0 recompensas */}
        <div className="rounded-xl border border-cyan-500/40 bg-cyan-950/25 px-3.5 py-2.5 text-[11px] text-cyan-100 flex items-center gap-2.5">
          <ShieldOff className="w-4 h-4 text-cyan-300 shrink-0" />
          <span>
            <strong>Modo exclusivo de práctica:</strong> no otorga Monedas de
            Oro, XP de gladiador, XP de arma, desbloqueos ni altera tus
            estadísticas competitivas.
          </span>
        </div>

        {/* Acciones finales */}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl border border-stone-600 bg-stone-900 hover:bg-stone-800 text-stone-200 text-xs font-bold cursor-pointer"
          >
            Cancelar
          </button>
          <SciFiButton
            size="md"
            tone="amber"
            onClick={handleLaunch}
            data-testid="medieval-training-start-btn"
          >
            <Swords className="w-4 h-4" />
            <span>INICIAR ENTRENAMIENTO MEDIEVAL</span>
          </SciFiButton>
        </div>
      </SciFiPanel>
    </div>
  );
};
