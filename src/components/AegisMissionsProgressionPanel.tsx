import React, { useMemo, useState } from 'react';
import {
  AEGIS_PROGRESSION_PERSISTENCE_INFO,
  AEGIS_REPUTATION_RANKS,
  AEGIS_UNLOCK_BY_ID,
  FACILITY_LABELS_ES,
  MISSION_CATEGORY_LABELS_ES,
  MISSION_DIFFICULTY_LABELS_ES,
  STATION_MISSION_BY_ID,
  STATION_MISSION_CATALOG,
  STATION_OPERATIONS_CATALOG,
  type MissionCategory,
  type MissionRewardSpec,
  type PlayerProgressionSummarySnapshot,
} from '../../shared/config/StationMissionProgressionConfig';
import type { MissionProgressionActionPayload } from '../../shared/protocol/GameProtocol';
import type { OnlineMissionProgressionSnapshot } from '../network/ColyseusClient';
import { SciFiButton } from './SciFiUiKit';

export interface AegisMissionsProgressionPanelProps {
  readonly missionsProgression: OnlineMissionProgressionSnapshot;
  readonly localPlayerId: string;
  readonly localPlayerName: string;
  readonly onExecuteAction?: (payload: MissionProgressionActionPayload) => void;
}

type SubSectionId =
  | 'MISSIONS'
  | 'OPERATIONS'
  | 'CONTRACTS'
  | 'REPUTATION'
  | 'SQUAD_HISTORY';

function formatCountdownMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  return `${String(hours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m`;
}

function formatRewardLine(r: MissionRewardSpec): string {
  const tokens: string[] = [];
  if (r.parts > 0) tokens.push(`+${r.parts} Piezas`);
  if (r.modules > 0) tokens.push(`+${r.modules} Módulos`);
  if (r.stationXp > 0) tokens.push(`+${r.stationXp} XP Estación`);
  if (r.reputation > 0) tokens.push(`+${r.reputation} Reputación`);
  if (r.sampleId) tokens.push(`Muestra: ${r.sampleId}`);
  if (r.cosmeticId) {
    tokens.push(
      `Cosmético: ${AEGIS_UNLOCK_BY_ID[r.cosmeticId]?.name ?? r.cosmeticId}`
    );
  }
  if (r.badgeId) {
    tokens.push(`Insignia: ${AEGIS_UNLOCK_BY_ID[r.badgeId]?.name ?? r.badgeId}`);
  }
  if (r.titleId) {
    tokens.push(`Título: ${AEGIS_UNLOCK_BY_ID[r.titleId]?.name ?? r.titleId}`);
  }
  if (r.visualDesignId) {
    tokens.push(
      `Diseño: ${AEGIS_UNLOCK_BY_ID[r.visualDesignId]?.name ?? r.visualDesignId}`
    );
  }
  if (r.profileUnlockId) {
    tokens.push(
      `Perfil: ${AEGIS_UNLOCK_BY_ID[r.profileUnlockId]?.name ?? r.profileUnlockId}`
    );
  }
  return tokens.join(' · ');
}

function getMissionStateLabel(state: string): string {
  switch (state) {
    case 'LOCKED':
      return 'Bloqueada';
    case 'AVAILABLE':
      return 'Disponible';
    case 'ACTIVE':
      return 'Activa';
    case 'COMPLETED':
      return 'Lista para reclamar';
    case 'CLAIMED':
      return 'Reclamada';
    default:
      return state;
  }
}

export const AegisMissionsProgressionPanel: React.FC<
  AegisMissionsProgressionPanelProps
> = ({ missionsProgression, localPlayerId, localPlayerName, onExecuteAction }) => {
  const [subSection, setSubSection] = useState<SubSectionId>('MISSIONS');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | MissionCategory>(
    'ALL'
  );

  const localProfile: PlayerProgressionSummarySnapshot | null = useMemo(() => {
    if (localPlayerId && missionsProgression.playersByPlayerId[localPlayerId]) {
      return missionsProgression.playersByPlayerId[localPlayerId];
    }
    const all = Object.values(missionsProgression.playersByPlayerId);
    return (
      all.find((p) => p.name === localPlayerName) ??
      all[0] ??
      null
    );
  }, [missionsProgression.playersByPlayerId, localPlayerId, localPlayerName]);

  const pendingMissionClaims = useMemo(
    () =>
      (localProfile?.missions ?? []).filter((m) => m.state === 'COMPLETED')
        .length,
    [localProfile]
  );

  const pendingContractClaims = useMemo(
    () =>
      (localProfile?.contracts ?? []).filter((c) => c.state === 'COMPLETED')
        .length,
    [localProfile]
  );

  const activeOp = missionsProgression.activeOperation;
  const localOpParticipant =
    activeOp && localProfile
      ? activeOp.participantContributions[localProfile.playerId]
      : undefined;
  const canClaimActiveOp = Boolean(
    activeOp &&
      activeOp.status === 'COMPLETED' &&
      localOpParticipant &&
      localOpParticipant.contributionPoints > 0 &&
      !localOpParticipant.rewardClaimed
  );

  const totalPendingClaims =
    pendingMissionClaims + pendingContractClaims + (canClaimActiveOp ? 1 : 0);

  const filteredMissions = useMemo(() => {
    const runtimeById = new Map(
      (localProfile?.missions ?? []).map((m) => [m.missionId, m])
    );
    return STATION_MISSION_CATALOG.filter(
      (def) => categoryFilter === 'ALL' || def.category === categoryFilter
    ).map((def) => ({
      def,
      rt: runtimeById.get(def.id) ?? null,
    }));
  }, [categoryFilter, localProfile]);

  const send = (payload: MissionProgressionActionPayload) => {
    onExecuteAction?.(payload);
  };

  return (
    <div className="space-y-4 mb-4">
      {/* Cabecera de Reputación Aegis-Hex y Resumen de Progresión */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-xl bg-[#041418]/95 border border-cyan-500/35 text-xs">
        <div>
          <span className="block text-[10px] uppercase tracking-wider text-teal-200/65">
            Rango Aegis-Hex
          </span>
          <span className="font-mono-tabular font-bold text-sm text-cyan-200">
            {localProfile
              ? `${localProfile.rankIndex}. ${localProfile.rankName}`
              : '1. Recluta'}
          </span>
          <span className="block text-[10px] text-teal-200/65 tabular-nums">
            {localProfile?.nextRankName
              ? `Siguiente: ${localProfile.nextRankName} (-${localProfile.reputationToNext} rep)`
              : 'Rango máximo alcanzado'}
          </span>
        </div>

        <div>
          <span className="block text-[10px] uppercase tracking-wider text-teal-200/65">
            Reputación · XP Estación
          </span>
          <span className="font-mono-tabular font-bold text-sm text-emerald-300 tabular-nums">
            {localProfile?.reputation ?? 0} Rep · {localProfile?.stationXp ?? 0} XP
          </span>
          <div className="mt-1 h-1.5 w-full rounded-full bg-slate-900 overflow-hidden">
            <div
              className="h-full bg-cyan-400 transition-all"
              style={{ width: `${localProfile?.rankProgressPct ?? 0}%` }}
            />
          </div>
        </div>

        <div>
          <span className="block text-[10px] uppercase tracking-wider text-teal-200/65">
            Operación de Sala
          </span>
          <span className="font-mono-tabular font-bold text-sm text-amber-200">
            {activeOp
              ? `${activeOp.name.replace('Operación ', '')}`
              : 'Sin operación activa'}
          </span>
          <span className="block text-[10px] text-teal-200/70 tabular-nums">
            {activeOp
              ? activeOp.status === 'COMPLETED'
                ? 'Completada · Lista para reclamar'
                : `Fase ${activeOp.currentPhaseIndex}/${activeOp.totalPhases}`
              : `${missionsProgression.completedOperationsCount} completada(s)`}
          </span>
        </div>

        <div>
          <span className="block text-[10px] uppercase tracking-wider text-teal-200/65">
            Recompensas Pendientes
          </span>
          <span
            className={`font-mono-tabular font-bold text-sm tabular-nums ${
              totalPendingClaims > 0 ? 'text-emerald-300' : 'text-slate-300'
            }`}
          >
            {totalPendingClaims} por reclamar
          </span>
          <span className="block text-[10px] text-teal-200/65 tabular-nums">
            Misiones: {localProfile?.completedMissionsCount ?? 0} · Contratos:{' '}
            {localProfile?.completedContractsCount ?? 0}
          </span>
        </div>
      </div>

      {/* Sub-navegación de Misión y Progresión */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-teal-500/20 pb-2.5">
        <div className="flex flex-wrap gap-1.5" role="tablist">
          {(
            [
              {
                id: 'MISSIONS',
                label: `Misiones (${STATION_MISSION_CATALOG.length})${
                  pendingMissionClaims > 0 ? ` · ${pendingMissionClaims} listo` : ''
                }`,
              },
              {
                id: 'OPERATIONS',
                label: `Operaciones (${STATION_OPERATIONS_CATALOG.length})${
                  canClaimActiveOp ? ' · 1 listo' : ''
                }`,
              },
              {
                id: 'CONTRACTS',
                label: `Contratos (${localProfile?.contracts.length ?? 0})${
                  pendingContractClaims > 0
                    ? ` · ${pendingContractClaims} listo`
                    : ''
                }`,
              },
              { id: 'REPUTATION', label: 'Reputación y Rangos' },
              {
                id: 'SQUAD_HISTORY',
                label: `Escuadra e Historial (${missionsProgression.coopContributions.length})`,
              },
            ] as const
          ).map((item) => {
            const isActive = subSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setSubSection(item.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap border ${
                  isActive
                    ? 'bg-cyan-500/20 border-cyan-400/75 text-cyan-100'
                    : 'bg-slate-950/60 border-slate-700/70 text-slate-300 hover:border-cyan-500/45 hover:text-cyan-100'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <span className="text-[11px] font-mono-tabular text-teal-200/70 tabular-nums">
          Diario {formatCountdownMs(missionsProgression.dailyResetsInMs)} ·
          Semanal {formatCountdownMs(missionsProgression.weeklyResetsInMs)}
        </span>
      </div>

      {/* 1. CATÁLOGO DE MISIONES */}
      {subSection === 'MISSIONS' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'ALL', label: 'Todas' },
                  { id: 'INDIVIDUAL', label: 'Individuales' },
                  { id: 'COOPERATIVE', label: 'Cooperativas' },
                  { id: 'SPECIAL', label: 'Especiales' },
                ] as const
              ).map((flt) => (
                <button
                  key={flt.id}
                  type="button"
                  onClick={() => setCategoryFilter(flt.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer border transition-colors ${
                    categoryFilter === flt.id
                      ? 'bg-teal-500/25 border-teal-400/70 text-teal-100'
                      : 'bg-slate-950/50 border-slate-700/60 text-slate-300 hover:text-teal-100'
                  }`}
                >
                  {flt.label}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-teal-200/70">
              Progreso verificado exclusivamente por el servidor · Integrado con las 9 instalaciones
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[420px] overflow-y-auto pr-1">
            {filteredMissions.map(({ def, rt }) => {
              const state = rt?.state ?? 'AVAILABLE';
              const isTracked = Boolean(rt?.tracked);
              const isCoop = def.category === 'COOPERATIVE';
              const canClaimCoop =
                !isCoop ||
                (rt?.contributedActions ?? 0) >=
                  (def.minCoopParticipationActions ?? 1);

              return (
                <div
                  key={def.id}
                  className={`p-3 rounded-xl border bg-[#041015]/90 flex flex-col justify-between gap-2.5 ${
                    state === 'COMPLETED'
                      ? 'border-emerald-400/70'
                      : state === 'ACTIVE'
                        ? 'border-cyan-400/60'
                        : state === 'CLAIMED'
                          ? 'border-slate-700/60 opacity-75'
                          : state === 'LOCKED'
                            ? 'border-slate-800/80 opacity-65'
                            : 'border-teal-500/25'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-mono-tabular text-teal-300/80">
                          {def.code} · {MISSION_CATEGORY_LABELS_ES[def.category]}{' '}
                          · {MISSION_DIFFICULTY_LABELS_ES[def.difficulty]} ·{' '}
                          {FACILITY_LABELS_ES[def.facilityId]}
                        </div>
                        <h4 className="text-sm font-bold text-teal-50">
                          {def.name}
                        </h4>
                      </div>
                      <span
                        className={`text-[10px] font-mono-tabular font-bold uppercase whitespace-nowrap ${
                          state === 'COMPLETED'
                            ? 'text-emerald-300'
                            : state === 'ACTIVE'
                              ? 'text-cyan-300'
                              : state === 'CLAIMED'
                                ? 'text-slate-400'
                                : state === 'LOCKED'
                                  ? 'text-amber-300/80'
                                  : 'text-teal-200/80'
                        }`}
                      >
                        {getMissionStateLabel(state)}
                      </span>
                    </div>

                    <p className="text-[11px] text-slate-300/85 leading-snug">
                      {def.description}
                    </p>

                    {/* Objetivos y progreso */}
                    <div className="space-y-1 pt-1">
                      {(rt?.objectives ??
                        def.objectives.map((o) => ({
                          id: o.id,
                          description: o.description,
                          current: 0,
                          target: o.targetCount,
                          completed: false,
                        }))
                      ).map((obj) => {
                        const pct = Math.min(
                          100,
                          Math.round(
                            (obj.current / Math.max(1, obj.target)) * 100
                          )
                        );
                        return (
                          <div key={obj.id} className="space-y-0.5">
                            <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                              <span className="text-teal-100/90">
                                {obj.description}
                              </span>
                              <span className="text-cyan-200 font-semibold tabular-nums">
                                {obj.current}/{obj.target}
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-slate-900 overflow-hidden">
                              <div
                                className={`h-full transition-all ${
                                  obj.completed
                                    ? 'bg-emerald-400'
                                    : 'bg-cyan-400'
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {isCoop && (
                      <div className="text-[10px] font-mono-tabular text-sky-300/85">
                        Cooperativa · Tu contribución:{' '}
                        {rt?.contributedActions ?? 0} acción(es) · Participantes
                        en sala: {rt?.contributorsCount ?? 0}
                      </div>
                    )}

                    {/* Detalle transparente de recompensas antes de reclamar */}
                    <div className="pt-1 border-t border-teal-500/15 text-[10px] font-mono-tabular text-amber-200/90">
                      Recompensa: {formatRewardLine(def.rewards)}
                    </div>
                  </div>

                  {/* Controles de misión */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {state === 'LOCKED' ? (
                      <span className="text-[11px] text-amber-300/85">
                        Requiere rango {def.activationConditions.minRankIndex} (
                        {AEGIS_REPUTATION_RANKS[
                          def.activationConditions.minRankIndex - 1
                        ]?.name ?? def.activationConditions.minRankIndex}
                        )
                      </span>
                    ) : state === 'AVAILABLE' ? (
                      <SciFiButton
                        size="sm"
                        tone="mint"
                        onClick={() =>
                          send({
                            action: 'ACTIVATE_MISSION',
                            missionId: def.id,
                          })
                        }
                      >
                        <span>Activar Misión</span>
                      </SciFiButton>
                    ) : state === 'ACTIVE' ? (
                      <div className="flex flex-wrap gap-1.5">
                        <SciFiButton
                          size="sm"
                          tone={isTracked ? 'mint' : 'violet'}
                          onClick={() =>
                            send({
                              action: 'TRACK_MISSION',
                              missionId: isTracked ? '' : def.id,
                            })
                          }
                        >
                          <span>
                            {isTracked ? 'Fijada en HUD' : 'Fijar en HUD'}
                          </span>
                        </SciFiButton>
                        {!isCoop && (
                          <SciFiButton
                            size="sm"
                            tone="violet"
                            onClick={() =>
                              send({
                                action: 'ABANDON_MISSION',
                                missionId: def.id,
                              })
                            }
                          >
                            <span>Abandonar</span>
                          </SciFiButton>
                        )}
                      </div>
                    ) : state === 'COMPLETED' ? (
                      <SciFiButton
                        size="sm"
                        tone="amber"
                        disabled={!canClaimCoop}
                        onClick={() =>
                          send({
                            action: 'CLAIM_MISSION_REWARD',
                            missionId: def.id,
                          })
                        }
                      >
                        <span>
                          {canClaimCoop
                            ? 'Reclamar Recompensa'
                            : 'Sin contribución verificada'}
                        </span>
                      </SciFiButton>
                    ) : (
                      <span className="text-[11px] font-mono-tabular text-emerald-300/85">
                        Completada y acreditada
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 2. OPERACIONES MULTIFASE */}
      {subSection === 'OPERATIONS' && (
        <div className="space-y-3.5">
          {activeOp && (
            <div className="p-3.5 rounded-xl bg-[#051820]/95 border border-amber-400/60 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] font-mono-tabular uppercase text-amber-300">
                    Operación de Sala en Curso · Iniciada por{' '}
                    {activeOp.startedByName}
                  </div>
                  <h4 className="text-sm font-bold text-amber-100">
                    {activeOp.name}
                  </h4>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {activeOp.status === 'ACTIVE' &&
                    activeOp.operationId === 'OP_AEGIS_SHIELD' &&
                    activeOp.currentPhaseIndex === 4 && (
                      <SciFiButton
                        size="sm"
                        tone="mint"
                        onClick={() =>
                          send({
                            action: 'VERIFY_OPERATION_PHASE',
                            operationId: activeOp.operationId,
                          })
                        }
                      >
                        <span>Verificar Salidas de Hangar</span>
                      </SciFiButton>
                    )}
                  {canClaimActiveOp && (
                    <SciFiButton
                      size="sm"
                      tone="amber"
                      onClick={() =>
                        send({
                          action: 'CLAIM_OPERATION_REWARD',
                          operationId: activeOp.operationId,
                        })
                      }
                    >
                      <span>Reclamar Recompensa Final</span>
                    </SciFiButton>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {activeOp.phases.map((phase) => {
                  const isCurrent =
                    activeOp.status === 'ACTIVE' &&
                    phase.phaseIndex === activeOp.currentPhaseIndex;
                  return (
                    <div
                      key={phase.id}
                      className={`p-2.5 rounded-lg border text-xs space-y-1 ${
                        phase.completed
                          ? 'bg-emerald-950/40 border-emerald-400/55'
                          : isCurrent
                            ? 'bg-cyan-950/50 border-cyan-400/70'
                            : 'bg-slate-950/60 border-slate-800/80 opacity-70'
                      }`}
                    >
                      <div className="flex items-center justify-between font-mono-tabular text-[10px]">
                        <span className="font-bold text-teal-100">
                          Fase {phase.phaseIndex}
                        </span>
                        <span className="tabular-nums text-cyan-200">
                          {phase.current}/{phase.target}
                        </span>
                      </div>
                      <div className="font-semibold text-teal-50 text-[11px]">
                        {phase.name.replace(/^Fase \d+:\s*/, '')}
                      </div>
                      <p className="text-[10px] text-slate-300/80 leading-snug">
                        {phase.description}
                      </p>
                    </div>
                  );
                })}
              </div>

              {Object.keys(activeOp.participantContributions).length > 0 && (
                <div className="text-[11px] font-mono-tabular text-teal-200/85 border-t border-amber-400/20 pt-2">
                  Contribución cooperativa:{' '}
                  {Object.values(activeOp.participantContributions)
                    .map(
                      (p) =>
                        `${p.name} (${p.contributionPoints} pts${
                          p.rewardClaimed ? ' · reclamado' : ''
                        })`
                    )
                    .join(' · ')}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {STATION_OPERATIONS_CATALOG.map((opDef) => {
              const isRankLocked =
                (localProfile?.rankIndex ?? 1) < opDef.minRankIndex;
              const isRunningThis =
                activeOp?.status === 'ACTIVE' &&
                activeOp.operationId === opDef.id;
              const anotherRunning =
                activeOp?.status === 'ACTIVE' &&
                activeOp.operationId !== opDef.id;

              return (
                <div
                  key={opDef.id}
                  className="p-3.5 rounded-xl bg-[#041015]/90 border border-teal-500/30 flex flex-col justify-between gap-2.5"
                >
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-mono-tabular text-cyan-300/85">
                      {opDef.code} · {MISSION_DIFFICULTY_LABELS_ES[opDef.difficulty]}{' '}
                      · {opDef.phases.length} Fases · Rango mín.{' '}
                      {opDef.minRankIndex}
                    </div>
                    <h4 className="text-sm font-bold text-teal-50">
                      {opDef.name}
                    </h4>
                    <p className="text-[11px] text-slate-300/85">
                      {opDef.description}
                    </p>
                    <ol className="text-[11px] text-teal-100/85 space-y-0.5 pl-4 list-decimal">
                      {opDef.phases.map((p) => (
                        <li key={p.id}>{p.objective.description}</li>
                      ))}
                    </ol>
                    <div className="pt-1 border-t border-teal-500/15 text-[10px] font-mono-tabular text-amber-200/90">
                      Recompensa final: {formatRewardLine(opDef.finalRewards)}
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    {isRankLocked ? (
                      <span className="text-[11px] text-amber-300/85">
                        Requiere rango {opDef.minRankIndex}
                      </span>
                    ) : isRunningThis ? (
                      <span className="text-[11px] font-mono-tabular text-cyan-300">
                        Operación activa en sala
                      </span>
                    ) : (
                      <SciFiButton
                        size="sm"
                        tone="mint"
                        disabled={anotherRunning}
                        onClick={() =>
                          send({
                            action: 'START_OPERATION',
                            operationId: opDef.id,
                          })
                        }
                      >
                        <span>
                          {anotherRunning
                            ? 'Otra operación activa'
                            : 'Iniciar Operación'}
                        </span>
                      </SciFiButton>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. CONTRATOS RENOVABLES */}
      {subSection === 'CONTRACTS' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-teal-200/80">
            <span>
              Ciclo Diario ({missionsProgression.dailyCycleId}) · Ciclo Semanal (
              {missionsProgression.weeklyCycleId}) · Validado por reloj del
              servidor
            </span>
            <SciFiButton
              size="sm"
              tone="violet"
              onClick={() => send({ action: 'REFRESH_CONTRACTS' })}
            >
              <span>Sincronizar Ciclos</span>
            </SciFiButton>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[400px] overflow-y-auto pr-1">
            {(localProfile?.contracts ?? []).map((ctr) => {
              const pct = Math.min(
                100,
                Math.round((ctr.current / Math.max(1, ctr.target)) * 100)
              );
              const kindLabel =
                ctr.kind === 'DAILY'
                  ? 'Diario'
                  : ctr.kind === 'WEEKLY'
                    ? 'Semanal'
                    : ctr.kind === 'EMERGENCY'
                      ? 'Emergencia'
                      : 'Cooperativo';
              return (
                <div
                  key={`${ctr.cycleId}-${ctr.contractId}`}
                  className={`p-3 rounded-xl border bg-[#041015]/90 flex flex-col justify-between gap-2 ${
                    ctr.state === 'COMPLETED'
                      ? 'border-emerald-400/70'
                      : ctr.kind === 'EMERGENCY'
                        ? 'border-rose-400/60'
                        : 'border-teal-500/25'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[10px] font-mono-tabular">
                      <span className="text-cyan-300 font-bold uppercase">
                        {kindLabel} · {FACILITY_LABELS_ES[ctr.facilityId]}
                      </span>
                      <span className="text-teal-200/70 tabular-nums">
                        Renueva en {formatCountdownMs(ctr.resetsInMs)}
                      </span>
                    </div>
                    <h4 className="text-sm font-bold text-teal-50">
                      {ctr.name}
                    </h4>
                    <p className="text-[11px] text-slate-300/85">
                      {ctr.description}
                    </p>
                    <div className="space-y-0.5">
                      <div className="flex justify-between text-[11px] font-mono-tabular">
                        <span className="text-teal-100/85">Progreso</span>
                        <span className="text-cyan-200 font-bold tabular-nums">
                          {ctr.current}/{ctr.target}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-900 overflow-hidden">
                        <div
                          className={`h-full ${
                            ctr.state === 'COMPLETED' || ctr.state === 'CLAIMED'
                              ? 'bg-emerald-400'
                              : 'bg-cyan-400'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                    <div className="text-[10px] font-mono-tabular text-amber-200/90 pt-1 border-t border-teal-500/15">
                      Recompensa: {formatRewardLine(ctr.rewards)}
                    </div>
                  </div>

                  <div className="pt-1 flex items-center justify-between">
                    {ctr.state === 'AVAILABLE' ? (
                      <SciFiButton
                        size="sm"
                        tone="mint"
                        onClick={() =>
                          send({
                            action: 'ACTIVATE_CONTRACT',
                            contractId: ctr.contractId,
                          })
                        }
                      >
                        <span>Aceptar Contrato</span>
                      </SciFiButton>
                    ) : ctr.state === 'ACTIVE' ? (
                      <span className="text-[11px] font-mono-tabular text-cyan-300">
                        Contrato en progreso
                      </span>
                    ) : ctr.state === 'COMPLETED' ? (
                      <SciFiButton
                        size="sm"
                        tone="amber"
                        onClick={() =>
                          send({
                            action: 'CLAIM_CONTRACT_REWARD',
                            contractId: ctr.contractId,
                          })
                        }
                      >
                        <span>Reclamar Recompensa</span>
                      </SciFiButton>
                    ) : (
                      <span className="text-[11px] font-mono-tabular text-emerald-300/85">
                        Reclamado en este ciclo
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 4. REPUTACIÓN, 7 RANGOS Y PERSONALIZACIÓN */}
      {subSection === 'REPUTATION' && (
        <div className="space-y-4">
          <div className="text-[11px] text-teal-200/80">
            La reputación de Aegis-Hex es una progresión propia de la estación,
            totalmente independiente del nivel de evolución de tu nave y del
            equipamiento táctico del Arsenal.
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {AEGIS_REPUTATION_RANKS.map((rank) => {
              const reached = (localProfile?.rankIndex ?? 1) >= rank.rankIndex;
              const isCurrent =
                (localProfile?.rankIndex ?? 1) === rank.rankIndex;
              return (
                <div
                  key={rank.id}
                  className={`p-2.5 rounded-xl border text-xs space-y-1 ${
                    isCurrent
                      ? 'bg-cyan-950/55 border-cyan-400/75'
                      : reached
                        ? 'bg-emerald-950/30 border-emerald-500/40'
                        : 'bg-slate-950/60 border-slate-800/80 opacity-70'
                  }`}
                >
                  <div className="flex items-center justify-between font-mono-tabular">
                    <span className="font-bold text-teal-50">
                      {rank.rankIndex}. {rank.name}
                    </span>
                    <span className="text-[10px] text-cyan-200 tabular-nums">
                      {rank.minReputation} rep
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-300/80 leading-snug">
                    {rank.perkSummary}
                  </p>
                </div>
              );
            })}
          </div>

          {/* Desbloqueos equipables */}
          {localProfile && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {(
                [
                  {
                    kind: 'TITLE' as const,
                    label: 'Títulos Desbloqueados',
                    ids: localProfile.unlockedTitles,
                    equipped: localProfile.equippedTitleId,
                  },
                  {
                    kind: 'BADGE' as const,
                    label: 'Insignias de Servicio',
                    ids: localProfile.unlockedBadges,
                    equipped: localProfile.equippedBadgeId,
                  },
                  {
                    kind: 'COSMETIC' as const,
                    label: 'Cosméticos Geométricos',
                    ids: localProfile.unlockedCosmetics,
                    equipped: localProfile.equippedCosmeticId,
                  },
                  {
                    kind: 'VISUAL_DESIGN' as const,
                    label: 'Diseños Visuales de Armadura / Arma',
                    ids: localProfile.unlockedVisualDesigns,
                    equipped: localProfile.equippedVisualDesignId,
                  },
                ] as const
              ).map((group) => (
                <div
                  key={group.kind}
                  className="p-3 rounded-xl bg-[#041015]/90 border border-teal-500/25 space-y-2"
                >
                  <div className="text-xs font-bold text-teal-100">
                    {group.label} ({group.ids.length})
                  </div>
                  {group.ids.length === 0 ? (
                    <div className="text-[11px] text-slate-400">
                      Completa misiones, operaciones o sube de rango para
                      desbloquear.
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {group.ids.map((id) => {
                        const spec = AEGIS_UNLOCK_BY_ID[id];
                        const equipped = group.equipped === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() =>
                              send({
                                action: 'EQUIP_UNLOCK',
                                unlockKind: group.kind,
                                unlockId: equipped ? '' : id,
                              })
                            }
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer border transition-colors ${
                              equipped
                                ? 'bg-emerald-500/25 border-emerald-400/75 text-emerald-100'
                                : 'bg-slate-900/70 border-slate-700 text-slate-200 hover:border-cyan-400/60'
                            }`}
                          >
                            {spec?.name ?? id}
                            {equipped ? ' · Equipado' : ''}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 5. ESCUADRA COOPERATIVA E HISTORIAL */}
      {subSection === 'SQUAD_HISTORY' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="p-3 rounded-xl bg-[#041015]/90 border border-teal-500/25 space-y-2">
            <h4 className="text-xs font-bold text-teal-100">
              Contribución Cooperativa de Pilotos
            </h4>
            {missionsProgression.coopContributions.length === 0 ? (
              <p className="text-[11px] text-slate-400">
                Sin contribuciones registradas todavía.
              </p>
            ) : (
              <div className="space-y-1.5">
                {missionsProgression.coopContributions.map((entry) => (
                  <div
                    key={entry.playerId}
                    className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800 text-[11px] font-mono-tabular"
                  >
                    <span className="font-semibold text-teal-50">
                      {entry.name} · {entry.rankName}
                    </span>
                    <span className="text-cyan-200 tabular-nums">
                      Misiones: {entry.missionActions} · Op:{' '}
                      {entry.operationPoints} pts
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="p-3 rounded-xl bg-[#041015]/90 border border-teal-500/25 space-y-2">
            <h4 className="text-xs font-bold text-teal-100">
              Historial Reciente de Recompensas
            </h4>
            {(localProfile?.history.length ?? 0) === 0 ? (
              <p className="text-[11px] text-slate-400">
                Aún no has completado misiones, contratos u operaciones en esta
                sesión.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                {localProfile!.history.map((h) => (
                  <div
                    key={h.id}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800 text-[11px] font-mono-tabular"
                  >
                    <div className="font-semibold text-emerald-200">
                      {h.name}
                    </div>
                    <div className="text-[10px] text-teal-200/75 tabular-nums">
                      +{h.partsEarned} Piezas · +{h.modulesEarned} Módulos · +
                      {h.reputationEarned} Rep
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="md:col-span-2 px-3 py-2 rounded-lg bg-slate-950/75 border border-slate-700/70 text-[11px] text-slate-300">
            <span className="font-semibold text-cyan-200">
              Estado de persistencia:{' '}
            </span>
            {AEGIS_PROGRESSION_PERSISTENCE_INFO.note}
          </div>
        </div>
      )}
    </div>
  );
};
