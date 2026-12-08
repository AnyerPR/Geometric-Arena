import React, { useState } from 'react';
import {
  AUXILIARY_SKILL_CATALOG,
  BOSS_UNIQUE_SKILL_CATALOG,
  findAuxiliarySkillById,
} from '../../shared/config/EconomyConfig';
import {
  EVOLUTION_DEFINITIONS,
  INITIAL_EVOLUTION_ID,
} from '../../shared/config/EvolutionConfig';
import {
  computeReactorCoolingRatePerSecC,
  computeReactorHeatGenerationPerSecC,
  computeReactorTotalConsumptionMw,
  getHangarBayByIndex,
  getShipCalibrationProfileById,
  HANGAR_BAYS,
  PASSIVE_BAY_REPAIR_PERCENT_PER_SEC,
  REACTOR_CIRCUITS,
  SHIP_CALIBRATION_PROFILES,
  STATION_HULL_RECT,
  STATION_INTERIOR_DOORS,
  STATION_INTERIOR_TURRETS,
  STATION_QUICK_REPAIR_OPTIONS_CONFIG,
  STATION_REACTOR_CONFIG,
  STATION_ROOMS,
  STATION_SECURITY_CAMERAS,
  STATION_SECURITY_CONFIG,
  STATION_SOUTH_MAGNETIC_SHIELD,
  type ReactorCircuitId,
  type ReactorCircuitLevel,
  type SecurityAlarmLevel,
  type SecurityCameraId,
  type SecurityDoorControlMode,
  type SecurityTurretId,
  type SecurityTurretState,
  type ShipCalibrationProfileId,
  type StationTerminalId,
} from '../../shared/config/SpaceStationConfig';
import {
  canLockDoorWhilePreservingEvacuation,
  isPointInsideCameraSector,
  verifyStationEvacuationConnectivity,
} from '../../shared/math/StationCollisionMath';
import {
  type ReactorControlActionType,
  type SecuritySetSystemPayload,
} from '../../shared/protocol/GameProtocol';
import {
  createInitialStationSystemsSnapshot,
  type OnlinePlayerSnapshot,
  type OnlineStationSystemsSnapshot,
} from '../network/ColyseusClient';
import {
  type ArenaTelemetryState,
  type AuxiliarySkillSlotKey,
} from '../game/types/GameTypes';
import { SciFiButton, SciFiPanel, SkillArtIcon, UiIcon } from './SciFiUiKit';

export interface AegisStationTerminalsModalProps {
  readonly activeTerminal: StationTerminalId | null;
  readonly localSessionId: string;
  readonly players: readonly OnlinePlayerSnapshot[];
  readonly telemetry: ArenaTelemetryState;
  readonly shipCurrentHp: number;
  readonly shipMaxHp: number;
  readonly pilotCurrentHp: number;
  readonly pilotMaxHp: number;
  readonly assignedBayIndex: number;
  readonly isShipDocked: boolean;
  readonly controlMode: 'SHIP' | 'PILOT';
  readonly calibrationProfileId: ShipCalibrationProfileId;
  readonly stationSystems?: OnlineStationSystemsSnapshot;
  readonly evolutionFeedback: {
    readonly kind: 'SUCCESS' | 'ERROR';
    readonly text: string;
  } | null;
  readonly onClose: () => void;
  readonly onRepairShip: (mode: 'PARTIAL' | 'FULL') => void;
  readonly onRealignShipInBay: () => void;
  readonly onBuyAuxiliarySkill: (skillId: string) => void;
  readonly onEquipAuxiliarySkill: (
    slotKey: AuxiliarySkillSlotKey,
    skillId: string | null
  ) => void;
  readonly onSelectEvolution: (evolutionId: string) => void;
  readonly onOpenFullEvolutionTree: () => void;
  readonly onSelectCalibrationProfile: (
    profileId: ShipCalibrationProfileId
  ) => void;
  readonly onSetReactorCircuit?: (
    circuitId: ReactorCircuitId,
    level: ReactorCircuitLevel
  ) => void;
  readonly onExecuteReactorAction?: (action: ReactorControlActionType) => void;
  readonly onSetSecurityDoor?: (
    doorId: string,
    mode: SecurityDoorControlMode | 'RESET_ALL_DOORS'
  ) => void;
  readonly onSetSecuritySystem?: (payload: SecuritySetSystemPayload) => void;
}

type WorkshopTabId = 'REPAIR' | 'SKILLS' | 'EVOLUTION' | 'CALIBRATION';
type SecurityTabId = 'DOORS' | 'CAMERAS' | 'TURRETS_ALARM' | 'LOGS';

function getBranchLabel(branch: string | null | undefined): string {
  switch (branch) {
    case 'ASSAULT':
      return 'Rama Asalto';
    case 'ARTILLERY':
      return 'Rama Artillería';
    case 'DEFENSE':
      return 'Rama Defensa';
    default:
      return 'Chasis Base';
  }
}

export const AegisStationTerminalsModal: React.FC<
  AegisStationTerminalsModalProps
> = ({
  activeTerminal,
  localSessionId,
  players,
  telemetry,
  shipCurrentHp,
  shipMaxHp,
  pilotCurrentHp,
  pilotMaxHp,
  assignedBayIndex,
  isShipDocked,
  controlMode,
  calibrationProfileId,
  stationSystems,
  evolutionFeedback,
  onClose,
  onRepairShip,
  onRealignShipInBay,
  onBuyAuxiliarySkill,
  onEquipAuxiliarySkill,
  onSelectEvolution,
  onOpenFullEvolutionTree,
  onSelectCalibrationProfile,
  onSetReactorCircuit,
  onExecuteReactorAction,
  onSetSecurityDoor,
  onSetSecuritySystem,
}) => {
  const [workshopTab, setWorkshopTab] = useState<WorkshopTabId>('REPAIR');
  const [securityTab, setSecurityTab] = useState<SecurityTabId>('DOORS');
  const [doorFilterKind, setDoorFilterKind] = useState<string>('ALL');

  if (!activeTerminal) {
    return null;
  }

  const sys = stationSystems ?? createInitialStationSystemsSnapshot();

  const economy = telemetry.economy;
  const evolution = telemetry.evolution;
  const runtimeSpecs = telemetry.runtimeSpecs;
  const localBay = getHangarBayByIndex(assignedBayIndex);
  const currentCalibration = getShipCalibrationProfileById(calibrationProfileId);
  const currentEvoDef =
    EVOLUTION_DEFINITIONS.find((e) => e.id === evolution.currentEvolutionId) ??
    EVOLUTION_DEFINITIONS.find((e) => e.id === INITIAL_EVOLUTION_ID) ??
    EVOLUTION_DEFINITIONS[0];

  const safeShipMaxHp = Math.max(1, shipMaxHp);
  const safeShipCurrentHp = Math.min(safeShipMaxHp, Math.max(0, shipCurrentHp));
  const missingShipHp = Math.max(0, safeShipMaxHp - safeShipCurrentHp);
  const isShipFullHp = safeShipCurrentHp >= safeShipMaxHp;

  const partialOpt = STATION_QUICK_REPAIR_OPTIONS_CONFIG.PARTIAL;
  const fullOpt = STATION_QUICK_REPAIR_OPTIONS_CONFIG.FULL;

  const partialHealAmount = isShipFullHp
    ? 0
    : Math.min(
        missingShipHp,
        Math.max(1, Math.round(safeShipMaxHp * partialOpt.healPercentOfMaxHp))
      );
  const fullHealAmount = missingShipHp;

  const resultingPartialHp = Math.min(
    safeShipMaxHp,
    safeShipCurrentHp + partialHealAmount
  );
  const resultingFullHp = safeShipMaxHp;

  const canAffordPartial =
    economy.modules >= partialOpt.cost.modules &&
    economy.parts >= partialOpt.cost.parts;
  const canAffordFull =
    economy.modules >= fullOpt.cost.modules &&
    economy.parts >= fullOpt.cost.parts;

  // Mapear jugadores por bahía asignada (0..7)
  const playerByBayIndex = new Map<number, OnlinePlayerSnapshot>();
  for (const p of players) {
    if (
      typeof p.assignedBayIndex === 'number' &&
      p.assignedBayIndex >= 0 &&
      p.assignedBayIndex < HANGAR_BAYS.length
    ) {
      playerByBayIndex.set(p.assignedBayIndex, p);
    }
  }

  const slot1Skill = economy.equippedSlots.SLOT_1
    ? findAuxiliarySkillById(economy.equippedSlots.SLOT_1)
    : null;
  const slot2Skill = economy.equippedSlots.SLOT_2
    ? findAuxiliarySkillById(economy.equippedSlots.SLOT_2)
    : null;

  // ==========================================================================
  // MODAL A: TERMINAL DE CONTROL DEL HANGAR PRINCIPAL
  // ==========================================================================
  if (activeTerminal === 'HANGAR_CONSOLE') {
    return (
      <section
        aria-modal="true"
        role="dialog"
        aria-label="Terminal de Control del Hangar Aegis-Hex"
        className="pointer-events-auto fixed top-10 sm:top-14 left-1/2 -translate-x-1/2 z-30 w-full max-w-4xl px-2.5 sm:px-4"
      >
        <SciFiPanel
          variant="modal"
          className="p-4 sm:p-6 max-h-[calc(100dvh-3.5rem)] overflow-y-auto touch-scroll-y"
        >
          {/* Cabecera */}
          <div className="flex items-start justify-between gap-3 pb-3.5 mb-4 border-b border-teal-500/25">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-400/55">
                <UiIcon name="SHIELD" size={20} />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-bold text-teal-50">
                  Terminal de Control del Hangar · Aegis-Hex
                </h2>
                <p className="text-[11px] text-teal-200/70">
                  Control de las 8 Bahías B-1..B-8 · Escudo Magnético Sur ·
                  Reparación Pasiva +{PASSIVE_BAY_REPAIR_PERCENT_PER_SEC}% HP/s
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-teal-900/40 transition-colors cursor-pointer"
              title="Cerrar Terminal del Hangar [F / ESC]"
              aria-label="Cerrar Terminal del Hangar"
            >
              <UiIcon name="CLOSE" size={16} />
            </button>
          </div>

          {/* Fila superior: Mi Nave + Estado del Escudo Magnético Sur */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 mb-4">
            {/* Panel 1: Estado detallado de la nave propia y acciones de bahía */}
            <div className="lg:col-span-7 p-3.5 rounded-xl bg-[#051518]/92 border border-amber-400/45 flex flex-col justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/60 text-[11px] font-mono-tabular font-bold text-amber-200">
                      TU BAHÍA {localBay.code}
                    </span>
                    <span className="text-xs font-bold text-teal-50">
                      {currentEvoDef.name} ({getBranchLabel(evolution.selectedBranch)})
                    </span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-mono-tabular font-bold border ${
                      isShipDocked
                        ? 'bg-emerald-950/75 border-emerald-400/60 text-emerald-200'
                        : 'bg-cyan-950/75 border-cyan-400/60 text-cyan-200'
                    }`}
                  >
                    {isShipDocked ? 'NAVE ATRACADA' : 'NAVE EN VUELO'}
                  </span>
                </div>

                {/* Barras de integridad independientes: Nave y Piloto */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mb-2.5">
                  <div className="p-2.5 rounded-lg bg-[#041013] border border-teal-500/25">
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span className="text-teal-200/75">Integridad de Nave</span>
                      <span className="font-mono-tabular font-bold text-emerald-300">
                        {safeShipCurrentHp} / {safeShipMaxHp} HP
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-900 overflow-hidden">
                      <div
                        className="h-full bg-emerald-400 transition-all"
                        style={{
                          width: `${Math.round((safeShipCurrentHp / safeShipMaxHp) * 100)}%`,
                        }}
                      />
                    </div>
                    <span className="block text-[10px] text-teal-200/70 mt-1">
                      {isShipDocked
                        ? isShipFullHp
                          ? 'Reparación pasiva en espera (100% Óptima)'
                          : `Reparación pasiva activa (+${PASSIVE_BAY_REPAIR_PERCENT_PER_SEC}%/s)`
                        : 'Atraca en tu bahía para activar +1.5% HP/s'}
                    </span>
                  </div>

                  <div className="p-2.5 rounded-lg bg-[#041013] border border-teal-500/25">
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span className="text-teal-200/75">Salud del Piloto</span>
                      <span className="font-mono-tabular font-bold text-cyan-300">
                        {pilotCurrentHp} / {pilotMaxHp} HP
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-900 overflow-hidden">
                      <div
                        className="h-full bg-cyan-400 transition-all"
                        style={{
                          width: `${Math.round((pilotCurrentHp / Math.max(1, pilotMaxHp)) * 100)}%`,
                        }}
                      />
                    </div>
                    <span className="block text-[10px] text-teal-200/70 mt-1">
                      Modo actual:{' '}
                      <strong className="text-teal-100">
                        {controlMode === 'PILOT' ? 'Piloto a Pie' : 'Pilotando Nave'}
                      </strong>{' '}
                      · Calibración {currentCalibration.code}
                    </span>
                  </div>
                </div>
              </div>

              {/* Botón de Realineación Segura en la propia bahía */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-teal-500/20">
                <div className="text-[11px] text-teal-200/75">
                  Posición nominal de bahía {localBay.code}:{' '}
                  <span className="font-mono-tabular text-teal-100">
                    ({localBay.shipX}, {localBay.shipY})
                  </span>
                </div>
                <SciFiButton
                  size="sm"
                  tone="amber"
                  onClick={onRealignShipInBay}
                >
                  <UiIcon name="RESTART" size={14} />
                  <span>Realinear Nave en {localBay.code}</span>
                </SciFiButton>
              </div>
            </div>

            {/* Panel 2: Estado del Escudo Magnético Sur y Recursos */}
            <div className="lg:col-span-5 p-3.5 rounded-xl bg-[#051518]/92 border border-sky-400/45 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-xs font-bold text-sky-200">
                    Escudo Magnético Sur ({STATION_SOUTH_MAGNETIC_SHIELD.id})
                  </span>
                  <span className="px-2 py-0.5 rounded bg-sky-500/20 border border-sky-400/60 text-[10px] font-mono-tabular font-bold text-sky-200">
                    ACTIVO · {STATION_SOUTH_MAGNETIC_SHIELD.widthPx} px
                  </span>
                </div>
                <p className="text-[11px] text-teal-200/75 leading-relaxed mb-2.5">
                  Barrera de contención magnética en el casco sur (X:{' '}
                  {STATION_SOUTH_MAGNETIC_SHIELD.openingStart}..
                  {STATION_SOUTH_MAGNETIC_SHIELD.openingEnd}, Y:{' '}
                  {STATION_SOUTH_MAGNETIC_SHIELD.wallAxisCoord}).
                </p>
                <div className="space-y-1.5 text-[11px] font-mono-tabular">
                  <div className="flex items-center justify-between px-2.5 py-1 rounded bg-[#041013] border border-teal-500/20">
                    <span className="text-teal-200/70">Tránsito de Naves:</span>
                    <span className="text-emerald-300 font-bold">
                      PERMITIDO (ENTRADA / SALIDA)
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-2.5 py-1 rounded bg-[#041013] border border-teal-500/20">
                    <span className="text-teal-200/70">Pilotos a Pie (EVA):</span>
                    <span className="text-amber-300 font-bold">
                      BLOQUEADO (CONTENCIÓN)
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-2.5 py-1 rounded bg-[#041013] border border-teal-500/20">
                    <span className="text-teal-200/70">Hostiles Exteriores:</span>
                    <span className="text-rose-300 font-bold">
                      BLOQUEADO POR CASCO
                    </span>
                  </div>
                </div>
              </div>

              {/* Recursos disponibles del jugador */}
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-teal-500/20 text-xs">
                <div className="px-2.5 py-1.5 rounded-lg bg-[#041013] border border-teal-500/25 flex items-center justify-between">
                  <span className="text-[10px] text-teal-200/70">Módulos</span>
                  <span className="font-mono-tabular font-bold text-teal-200">
                    {economy.modules} Mód.
                  </span>
                </div>
                <div className="px-2.5 py-1.5 rounded-lg bg-[#041013] border border-teal-500/25 flex items-center justify-between">
                  <span className="text-[10px] text-teal-200/70">Piezas</span>
                  <span className="font-mono-tabular font-bold text-amber-300">
                    {economy.parts} Pzs.
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Reparación Rápida de Nave mediante Recursos */}
          <div className="mb-4">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-teal-200">
                Reparación Rápida Estructural (Complementa el +1.5% HP/s Pasivo)
              </h3>
              <span className="text-[11px] font-mono-tabular text-teal-200/70">
                Reparaciones realizadas: {economy.repairsPerformedCount} (+
                {economy.totalHpRepaired} HP)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Reparación Parcial */}
              <div className="p-3 rounded-xl bg-[#051518]/90 border border-teal-500/25 flex flex-col justify-between gap-2.5">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs font-bold text-teal-50">
                      {partialOpt.label}
                    </span>
                    <span className="text-xs font-mono-tabular font-bold text-emerald-300">
                      +{partialHealAmount} HP
                    </span>
                  </div>
                  <p className="text-[11px] text-teal-200/70 mb-2">
                    {partialOpt.description}
                  </p>
                  <div className="grid grid-cols-2 gap-2 p-2 rounded-lg bg-[#041013] border border-teal-500/20 text-[11px] font-mono-tabular">
                    <div>
                      <span className="block text-[10px] text-teal-200/60">
                        Coste / Restante
                      </span>
                      <span
                        className={
                          canAffordPartial ? 'text-teal-200' : 'text-rose-400'
                        }
                      >
                        {partialOpt.cost.modules} Mód · {partialOpt.cost.parts} Pzs
                      </span>
                      {canAffordPartial && (
                        <span className="block text-[10px] text-teal-300/75">
                          Quedan: {economy.modules - partialOpt.cost.modules} Mód /{' '}
                          {economy.parts - partialOpt.cost.parts} Pzs
                        </span>
                      )}
                    </div>
                    <div>
                      <span className="block text-[10px] text-teal-200/60">
                        Resultado en Casco
                      </span>
                      <span className="text-emerald-300 font-bold">
                        {safeShipCurrentHp} → {resultingPartialHp} / {safeShipMaxHp}{' '}
                        HP
                      </span>
                    </div>
                  </div>
                </div>
                <SciFiButton
                  size="sm"
                  tone="mint"
                  disabled={isShipFullHp || !canAffordPartial}
                  onClick={() => onRepairShip('PARTIAL')}
                  className="w-full"
                >
                  {isShipFullHp
                    ? 'Integridad al 100%'
                    : !canAffordPartial
                      ? 'Recursos Insuficientes'
                      : `Confirmar Reparación Parcial (+${partialHealAmount} HP)`}
                </SciFiButton>
              </div>

              {/* Reparación Completa */}
              <div className="p-3 rounded-xl bg-[#051518]/90 border border-teal-500/25 flex flex-col justify-between gap-2.5">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs font-bold text-teal-50">
                      {fullOpt.label}
                    </span>
                    <span className="text-xs font-mono-tabular font-bold text-emerald-300">
                      +{fullHealAmount} HP (100%)
                    </span>
                  </div>
                  <p className="text-[11px] text-teal-200/70 mb-2">
                    {fullOpt.description}
                  </p>
                  <div className="grid grid-cols-2 gap-2 p-2 rounded-lg bg-[#041013] border border-teal-500/20 text-[11px] font-mono-tabular">
                    <div>
                      <span className="block text-[10px] text-teal-200/60">
                        Coste / Restante
                      </span>
                      <span
                        className={
                          canAffordFull ? 'text-teal-200' : 'text-rose-400'
                        }
                      >
                        {fullOpt.cost.modules} Mód · {fullOpt.cost.parts} Pzs
                      </span>
                      {canAffordFull && (
                        <span className="block text-[10px] text-teal-300/75">
                          Quedan: {economy.modules - fullOpt.cost.modules} Mód /{' '}
                          {economy.parts - fullOpt.cost.parts} Pzs
                        </span>
                      )}
                    </div>
                    <div>
                      <span className="block text-[10px] text-teal-200/60">
                        Resultado en Casco
                      </span>
                      <span className="text-emerald-300 font-bold">
                        {safeShipCurrentHp} → {resultingFullHp} / {safeShipMaxHp}{' '}
                        HP
                      </span>
                    </div>
                  </div>
                </div>
                <SciFiButton
                  size="sm"
                  tone="mint"
                  disabled={isShipFullHp || !canAffordFull}
                  onClick={() => onRepairShip('FULL')}
                  className="w-full"
                >
                  {isShipFullHp
                    ? 'Integridad al 100%'
                    : !canAffordFull
                      ? 'Recursos Insuficientes'
                      : `Confirmar Reparación Completa (100% HP)`}
                </SciFiButton>
              </div>
            </div>
          </div>

          {/* Estado en Tiempo Real de las 8 Bahías B-1 a B-8 */}
          <div className="mb-3">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-teal-200">
                Estado de las 8 Bahías del Hangar Principal (B-1 a B-8)
              </h3>
              <span className="text-[11px] font-mono-tabular text-teal-200/70">
                Ocupación: {playerByBayIndex.size} / {HANGAR_BAYS.length} bahías
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {HANGAR_BAYS.map((bay) => {
                const owner = playerByBayIndex.get(bay.index);
                const isOwnBay =
                  owner?.sessionId === localSessionId ||
                  bay.index === assignedBayIndex;
                const bayShipCurHp = owner
                  ? owner.shipCurrentHp
                  : isOwnBay
                    ? safeShipCurrentHp
                    : 0;
                const bayShipMaxHp = owner
                  ? Math.max(1, owner.shipMaxHp)
                  : isOwnBay
                    ? safeShipMaxHp
                    : 120;
                const bayHpPct = owner
                  ? Math.round((bayShipCurHp / bayShipMaxHp) * 100)
                  : 0;
                const isBayDocked = owner ? owner.isShipDocked : false;
                const isPassivelyRepairing =
                  Boolean(owner) && isBayDocked && bayShipCurHp < bayShipMaxHp;

                return (
                  <div
                    key={bay.code}
                    className={`p-2.5 rounded-xl border text-xs flex flex-col justify-between gap-2 ${
                      isOwnBay
                        ? 'bg-[#072126]/95 border-amber-400/75 ring-1 ring-amber-400/35'
                        : owner
                          ? 'bg-[#051518]/90 border-teal-500/35'
                          : 'bg-[#030d10]/75 border-teal-950/80 opacity-75'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-1.5 mb-1">
                        <span className="font-mono-tabular font-bold text-amber-300">
                          {bay.code}{' '}
                          <span className="text-[10px] font-normal text-teal-200/60">
                            ({bay.wingSide === 'WEST' ? 'Oeste' : 'Este'})
                          </span>
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-mono-tabular font-bold ${
                            isOwnBay
                              ? 'bg-amber-500/25 text-amber-200 border border-amber-400/50'
                              : owner
                                ? 'bg-teal-500/20 text-teal-200 border border-teal-400/40'
                                : 'bg-slate-900 text-slate-400 border border-slate-800'
                          }`}
                        >
                          {isOwnBay ? 'TU BAHÍA' : owner ? 'OCUPADA' : 'LIBRE'}
                        </span>
                      </div>

                      {owner ? (
                        <>
                          <div className="flex items-center gap-1.5 mb-1.5">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: owner.colorHex }}
                            />
                            <span className="font-semibold text-teal-50 truncate">
                              {owner.name}
                            </span>
                            <span className="text-[10px] font-mono-tabular text-teal-300 ml-auto">
                              Nv.{owner.level}
                            </span>
                          </div>

                          <div className="flex items-center justify-between text-[10px] font-mono-tabular text-teal-200/80 mb-1">
                            <span>
                              {isBayDocked ? 'Nave Atracada' : 'En Vuelo'}
                            </span>
                            <span className="font-bold text-emerald-300">
                              {bayShipCurHp}/{bayShipMaxHp} HP ({bayHpPct}%)
                            </span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-slate-900 overflow-hidden mb-1">
                            <div
                              className={`h-full ${
                                isPassivelyRepairing
                                  ? 'bg-emerald-400'
                                  : bayHpPct < 45
                                    ? 'bg-amber-400'
                                    : 'bg-teal-400'
                              }`}
                              style={{ width: `${bayHpPct}%` }}
                            />
                          </div>
                        </>
                      ) : (
                        <p className="text-[11px] text-slate-400 py-2">
                          Plataforma disponible para asignación de piloto.
                        </p>
                      )}
                    </div>

                    <div className="pt-1.5 border-t border-teal-500/15 text-[10px] font-mono-tabular flex items-center justify-between">
                      <span className="text-teal-200/60">Reparación:</span>
                      <span
                        className={
                          !owner
                            ? 'text-slate-500'
                            : isPassivelyRepairing
                              ? 'text-emerald-300 font-bold'
                              : bayShipCurHp >= bayShipMaxHp
                                ? 'text-teal-300'
                                : 'text-amber-300'
                        }
                      >
                        {!owner
                          ? 'Inactiva'
                          : isPassivelyRepairing
                            ? `+${PASSIVE_BAY_REPAIR_PERCENT_PER_SEC}%/s ACTIVA`
                            : bayShipCurHp >= bayShipMaxHp
                              ? '100% Óptima'
                              : 'En Vuelo (Sin Rep.)'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Feedback autoritativo del servidor */}
          {economy.lastStationFeedback && (
            <div
              className={`mb-3 px-3 py-2 rounded-lg border text-xs font-mono-tabular ${
                economy.lastStationFeedback.kind === 'SUCCESS'
                  ? 'bg-emerald-950/60 border-emerald-400/55 text-emerald-200'
                  : 'bg-rose-950/60 border-rose-500/55 text-rose-200'
              }`}
            >
              {economy.lastStationFeedback.message}
            </div>
          )}

          <div className="flex items-center justify-between pt-2.5 border-t border-teal-500/20 text-[11px] text-teal-200/70">
            <span>
              Solo puedes modificar tu propia nave y bahía ({localBay.code}) ·
              Validación autoritativa activa
            </span>
            <SciFiButton size="sm" onClick={onClose}>
              <span>Cerrar Terminal</span>
            </SciFiButton>
          </div>
        </SciFiPanel>
      </section>
    );
  }

  // ==========================================================================
  // MODAL C: TERMINAL DE CONTROL DEL REACTOR (REACTOR_CONSOLE — ETAPA 4.2)
  // ==========================================================================
  if (activeTerminal === 'REACTOR_CONSOLE') {
    const currentLevels: Record<ReactorCircuitId, ReactorCircuitLevel> = {
      SHIELDS: sys.shieldsLevel,
      COMMUNICATIONS: sys.commsLevel,
      SUPPORT: sys.supportLevel,
      DEFENSE: sys.defenseLevel,
    };
    const isOverdrive = sys.overdriveRemainingMs > 0;
    const isSafeMode = sys.reactorStatus === 'SAFE_MODE';
    const heatGenPerSec = isSafeMode
      ? 0
      : computeReactorHeatGenerationPerSecC(currentLevels, isOverdrive);
    const coolingPerSec = computeReactorCoolingRatePerSecC(
      currentLevels.SUPPORT,
      isSafeMode
    );
    const netThermalRate =
      Math.round((heatGenPerSec - coolingPerSec) * 10) / 10;

    const tempPct = Math.max(
      0,
      Math.min(
        100,
        Math.round(
          ((sys.reactorTemperatureC - STATION_REACTOR_CONFIG.minTemperatureC) /
            (STATION_REACTOR_CONFIG.maxTemperatureC -
              STATION_REACTOR_CONFIG.minTemperatureC)) *
            100
        )
      )
    );

    const canAffordCoolantFlush =
      economy.parts >= STATION_REACTOR_CONFIG.coolantFlushCost.parts &&
      economy.modules >= STATION_REACTOR_CONFIG.coolantFlushCost.modules;

    return (
      <section
        aria-modal="true"
        role="dialog"
        aria-label="Terminal de Control del Reactor Aegis-Hex"
        className="pointer-events-auto fixed top-10 sm:top-14 left-1/2 -translate-x-1/2 z-30 w-full max-w-4xl px-2.5 sm:px-4"
      >
        <SciFiPanel
          variant="modal"
          className="p-4 sm:p-6 max-h-[calc(100dvh-3.5rem)] overflow-y-auto touch-scroll-y"
        >
          {/* Cabecera del Reactor */}
          <div className="flex items-start justify-between gap-3 pb-3.5 mb-4 border-b border-teal-500/25">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-400/55">
                <UiIcon name="BOLT" size={20} />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-bold text-teal-50">
                  Terminal de Control del Reactor · Núcleo Aegis-Hex
                </h2>
                <p className="text-[11px] text-teal-200/70">
                  4 Circuitos de Energía (Nv. 1..4) · Reserva Mínima Protegida{' '}
                  {STATION_REACTOR_CONFIG.minReserveMw} MW · Gestión Térmica y
                  SAFE_MODE
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-teal-900/40 transition-colors cursor-pointer"
              title="Cerrar Terminal del Reactor [F / ESC]"
              aria-label="Cerrar Terminal del Reactor"
            >
              <UiIcon name="CLOSE" size={16} />
            </button>
          </div>

          {/* Telemetría superior: Capacidad, Consumo, Reserva, Temperatura y Estado */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 mb-4">
            <div className="p-2.5 rounded-xl bg-[#051518]/92 border border-teal-500/30">
              <span className="block text-[10px] text-teal-200/70">
                Energía Disponible
              </span>
              <span className="text-base font-mono-tabular font-bold text-teal-100">
                {sys.reactorCapacityMw} MW
              </span>
              <span className="block text-[10px] text-teal-300/70">
                {isOverdrive ? 'OVERDRIVE (+48 MW)' : 'Capacidad Nominal'}
              </span>
            </div>

            <div className="p-2.5 rounded-xl bg-[#051518]/92 border border-teal-500/30">
              <span className="block text-[10px] text-teal-200/70">
                Consumo Activo
              </span>
              <span className="text-base font-mono-tabular font-bold text-amber-300">
                {sys.reactorConsumptionMw} MW
              </span>
              <span className="block text-[10px] text-teal-200/65">
                4 Circuitos Conectados
              </span>
            </div>

            <div className="p-2.5 rounded-xl bg-[#051518]/92 border border-emerald-400/45">
              <span className="block text-[10px] text-teal-200/70">
                Reserva Libre
              </span>
              <span className="text-base font-mono-tabular font-bold text-emerald-300">
                {sys.reactorReserveMw} MW
              </span>
              <span className="block text-[10px] text-emerald-300/80">
                Mín. garantizado: {STATION_REACTOR_CONFIG.minReserveMw} MW
              </span>
            </div>

            <div
              className={`p-2.5 rounded-xl bg-[#051518]/92 border ${
                sys.reactorTemperatureC >=
                STATION_REACTOR_CONFIG.criticalThresholdC
                  ? 'border-rose-500/75'
                  : sys.reactorTemperatureC >=
                      STATION_REACTOR_CONFIG.elevatedThresholdC
                    ? 'border-amber-400/65'
                    : 'border-sky-400/45'
              }`}
            >
              <span className="block text-[10px] text-teal-200/70">
                Temperatura Núcleo
              </span>
              <span
                className={`text-base font-mono-tabular font-bold ${
                  sys.reactorTemperatureC >=
                  STATION_REACTOR_CONFIG.criticalThresholdC
                    ? 'text-rose-300'
                    : sys.reactorTemperatureC >=
                        STATION_REACTOR_CONFIG.elevatedThresholdC
                      ? 'text-amber-300'
                      : 'text-sky-200'
                }`}
              >
                {sys.reactorTemperatureC.toFixed(1)}°C
              </span>
              <span className="block text-[10px] font-mono-tabular text-teal-200/75">
                Balance: {netThermalRate > 0 ? `+${netThermalRate}` : netThermalRate}°C/s
              </span>
            </div>

            <div className="col-span-2 sm:col-span-1 p-2.5 rounded-xl bg-[#051518]/92 border border-teal-500/35 flex flex-col justify-between">
              <span className="block text-[10px] text-teal-200/70">
                Estado General
              </span>
              <span
                className={`inline-block px-2 py-0.5 rounded text-xs font-mono-tabular font-bold border text-center ${
                  sys.reactorStatus === 'CRITICAL'
                    ? 'bg-rose-950/80 border-rose-500/70 text-rose-200'
                    : sys.reactorStatus === 'OVERDRIVE'
                      ? 'bg-amber-950/80 border-amber-400/70 text-amber-200'
                      : sys.reactorStatus === 'SAFE_MODE'
                        ? 'bg-sky-950/80 border-sky-400/70 text-sky-200'
                        : sys.reactorStatus === 'ELEVATED'
                          ? 'bg-amber-950/60 border-amber-400/50 text-amber-200'
                          : 'bg-emerald-950/70 border-emerald-400/60 text-emerald-200'
                }`}
              >
                {sys.reactorStatus}
              </span>
              <span className="block text-[10px] text-teal-200/70">
                Umbral crítico: {STATION_REACTOR_CONFIG.criticalThresholdC}°C
              </span>
            </div>
          </div>

          {/* Barra térmica detallada con marcadores de umbral */}
          <div className="p-3 rounded-xl bg-[#041013] border border-teal-500/25 mb-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tabular mb-1.5">
              <span className="text-teal-200">
                Generación Térmica: +{heatGenPerSec.toFixed(1)}°C/s ·
                Enfriamiento Activo: -{coolingPerSec.toFixed(1)}°C/s
              </span>
              <span className="text-teal-200/75">
                Recuperación SAFE_MODE ≤{' '}
                {STATION_REACTOR_CONFIG.safeModeAutoRecoverTempC}°C · Crítico{' '}
                {STATION_REACTOR_CONFIG.criticalThresholdC}°C · Corte Auto{' '}
                {STATION_REACTOR_CONFIG.maxTemperatureC}°C
              </span>
            </div>
            <div className="w-full h-3 rounded-full bg-slate-900 overflow-hidden border border-slate-800">
              <div
                className={`h-full transition-all ${
                  sys.reactorTemperatureC >=
                  STATION_REACTOR_CONFIG.criticalThresholdC
                    ? 'bg-rose-500'
                    : sys.reactorTemperatureC >=
                        STATION_REACTOR_CONFIG.elevatedThresholdC
                      ? 'bg-amber-400'
                      : 'bg-sky-400'
                }`}
                style={{ width: `${tempPct}%` }}
              />
            </div>
          </div>

          {/* Los 4 Circuitos de Energía (Escudos, Comunicaciones, Soporte, Defensa) */}
          <div className="mb-4">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-teal-200">
                Distribución de los 4 Circuitos de Energía (Niveles 1 a 4)
              </h3>
              <span className="text-[11px] font-mono-tabular text-teal-200/70">
                Máx. consumo permitido:{' '}
                {sys.reactorCapacityMw - STATION_REACTOR_CONFIG.minReserveMw} MW
                (Reserva ≥ {STATION_REACTOR_CONFIG.minReserveMw} MW)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {REACTOR_CIRCUITS.map((circuit) => {
                const activeLevel = currentLevels[circuit.id];
                const activePower =
                  STATION_REACTOR_CONFIG.powerByLevelMw[activeLevel];
                const activeHeat =
                  STATION_REACTOR_CONFIG.heatPerSecByLevelC[activeLevel];

                return (
                  <div
                    key={circuit.id}
                    className="p-3.5 rounded-xl bg-[#051518]/92 border border-teal-500/30 flex flex-col justify-between gap-2.5"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-full"
                            style={{ backgroundColor: circuit.accentColorHex }}
                          />
                          <h4 className="text-xs font-bold text-teal-50">
                            {circuit.name} ({circuit.code})
                          </h4>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-[#041013] border border-teal-500/30 text-[11px] font-mono-tabular font-bold text-amber-200">
                          Nivel {activeLevel} · {activePower} MW (+
                          {activeHeat.toFixed(1)}°C/s)
                        </span>
                      </div>
                      <p className="text-[11px] text-teal-200/75 mb-1.5">
                        {circuit.description}
                      </p>
                      <span className="block text-[10px] font-mono-tabular text-sky-200/90">
                        Efecto actual:{' '}
                        {circuit.levelEffects[activeLevel - 1] ?? ''}
                      </span>
                    </div>

                    {/* Botones de Nivel 1..4 */}
                    <div className="grid grid-cols-4 gap-1.5 pt-1.5 border-t border-teal-500/15">
                      {([1, 2, 3, 4] as const).map((lvl) => {
                        const isCurrent = activeLevel === lvl;
                        const testLevels = {
                          ...currentLevels,
                          [circuit.id]: lvl,
                        };
                        const testConsumption =
                          computeReactorTotalConsumptionMw(testLevels);
                        const testReserve =
                          sys.reactorCapacityMw - testConsumption;
                        const violatesReserve =
                          testReserve < STATION_REACTOR_CONFIG.minReserveMw;
                        const levelMw =
                          STATION_REACTOR_CONFIG.powerByLevelMw[lvl];

                        return (
                          <button
                            key={lvl}
                            type="button"
                            disabled={
                              isCurrent ||
                              isSafeMode ||
                              violatesReserve ||
                              !onSetReactorCircuit
                            }
                            onClick={() =>
                              onSetReactorCircuit?.(circuit.id, lvl)
                            }
                            className={`px-2 py-1.5 rounded-lg border text-center font-mono-tabular transition-all cursor-pointer ${
                              isCurrent
                                ? 'bg-amber-500/25 border-amber-400 text-amber-100 font-bold'
                                : isSafeMode || violatesReserve
                                  ? 'bg-slate-950/60 border-slate-800 text-slate-500 cursor-not-allowed'
                                  : 'bg-[#041013] border-teal-500/30 text-teal-100 hover:border-teal-400/70'
                            }`}
                            title={
                              isSafeMode
                                ? 'Desactiva SAFE_MODE para elevar circuitos'
                                : violatesReserve
                                  ? `Bloqueado: dejaría ${testReserve} MW de reserva (mínimo ${STATION_REACTOR_CONFIG.minReserveMw} MW)`
                                  : `Configurar Nivel ${lvl} (${levelMw} MW)`
                            }
                          >
                            <span className="block text-[11px] font-bold">
                              Nv. {lvl}
                            </span>
                            <span className="block text-[9px] opacity-80">
                              {levelMw} MW
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Maniobras del Núcleo: Estabilización Gratuita, Crio-Purga, SAFE_MODE y OVERDRIVE */}
          <div className="mb-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-teal-200 mb-2">
              Estabilización Térmica, Modo Seguro (SAFE_MODE) y Sobrecarga
              (OVERDRIVE)
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {/* 1. Estabilización de Emergencia Gratuita */}
              <div className="p-3 rounded-xl bg-[#051518]/92 border border-sky-400/50 flex flex-col justify-between gap-2">
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="text-xs font-bold text-sky-200">
                      Estabilización Gratuita
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-[9px] font-mono-tabular font-bold text-sky-200">
                      0 COSTE
                    </span>
                  </div>
                  <p className="text-[11px] text-teal-200/75">
                    Ventilación de emergencia siempre disponible para reducir{' '}
                    <strong>
                      -{STATION_REACTOR_CONFIG.freeStabilizeTempDropC}°C
                    </strong>{' '}
                    y evitar bloqueos térmicos sin gastar recursos.
                  </p>
                </div>
                <SciFiButton
                  size="sm"
                  tone="mint"
                  disabled={
                    sys.freeStabilizeCooldownMs > 0 || !onExecuteReactorAction
                  }
                  onClick={() => onExecuteReactorAction?.('STABILIZE_FREE')}
                  className="w-full"
                >
                  <span>
                    {sys.freeStabilizeCooldownMs > 0
                      ? `Recargando (${Math.ceil(sys.freeStabilizeCooldownMs / 1000)}s)`
                      : `Purgar -${STATION_REACTOR_CONFIG.freeStabilizeTempDropC}°C (Gratis)`}
                  </span>
                </SciFiButton>
              </div>

              {/* 2. Inyección Criogénica Profunda */}
              <div className="p-3 rounded-xl bg-[#051518]/92 border border-cyan-400/45 flex flex-col justify-between gap-2">
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="text-xs font-bold text-cyan-200">
                      Crio-Inyección
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-[9px] font-mono-tabular font-bold text-cyan-200">
                      {STATION_REACTOR_CONFIG.coolantFlushCost.parts} Pzs +{' '}
                      {STATION_REACTOR_CONFIG.coolantFlushCost.modules} Mód
                    </span>
                  </div>
                  <p className="text-[11px] text-teal-200/75">
                    Descarga criogénica instantánea de{' '}
                    <strong>
                      -{STATION_REACTOR_CONFIG.coolantFlushTempDropC}°C
                    </strong>{' '}
                    para enfriar el núcleo desde umbral crítico en combate.
                  </p>
                </div>
                <SciFiButton
                  size="sm"
                  tone="mint"
                  disabled={!canAffordCoolantFlush || !onExecuteReactorAction}
                  onClick={() => onExecuteReactorAction?.('COOLANT_FLUSH')}
                  className="w-full"
                >
                  <span>
                    {canAffordCoolantFlush
                      ? `Inyectar (-${STATION_REACTOR_CONFIG.coolantFlushTempDropC}°C)`
                      : 'Recursos Insuficientes'}
                  </span>
                </SciFiButton>
              </div>

              {/* 3. Modo Seguro (SAFE_MODE) */}
              <div className="p-3 rounded-xl bg-[#051518]/92 border border-teal-400/45 flex flex-col justify-between gap-2">
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="text-xs font-bold text-teal-100">
                      Modo SAFE_MODE
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-teal-500/20 text-[9px] font-mono-tabular font-bold text-teal-200">
                      {isSafeMode ? 'ACTIVO' : 'DISPONIBLE'}
                    </span>
                  </div>
                  <p className="text-[11px] text-teal-200/75">
                    Reduce circuitos a Nivel 1 (60 MW), libera puertas
                    bloqueadas y enfría a{' '}
                    <strong>
                      {STATION_REACTOR_CONFIG.safeModeCoolingPerSecC}°C/s
                    </strong>
                    . Se recupera solo al bajar a ≤{' '}
                    {STATION_REACTOR_CONFIG.safeModeAutoRecoverTempC}°C.
                  </p>
                </div>
                <SciFiButton
                  size="sm"
                  tone={isSafeMode ? 'amber' : 'mint'}
                  disabled={!onExecuteReactorAction}
                  onClick={() => onExecuteReactorAction?.('TOGGLE_SAFE_MODE')}
                  className="w-full"
                >
                  <span>
                    {isSafeMode
                      ? 'Salir de SAFE_MODE'
                      : 'Activar SAFE_MODE Manual'}
                  </span>
                </SciFiButton>
              </div>

              {/* 4. Sobrecarga Controlada (OVERDRIVE) */}
              <div className="p-3 rounded-xl bg-[#051518]/92 border border-amber-400/55 flex flex-col justify-between gap-2">
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="text-xs font-bold text-amber-200">
                      OVERDRIVE (+48 MW)
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-[9px] font-mono-tabular font-bold text-amber-200">
                      {Math.round(
                        STATION_REACTOR_CONFIG.overdriveDurationMs / 1000
                      )}
                      s
                    </span>
                  </div>
                  <p className="text-[11px] text-teal-200/75">
                    Eleva la capacidad a{' '}
                    <strong>
                      {STATION_REACTOR_CONFIG.overdriveCapacityMw} MW
                    </strong>{' '}
                    con +{STATION_REACTOR_CONFIG.overdriveExtraHeatPerSecC}°C/s.
                    Al expirar ajusta circuitos excedentes automáticamente.
                  </p>
                </div>
                <SciFiButton
                  size="sm"
                  tone="amber"
                  disabled={
                    isOverdrive ||
                    isSafeMode ||
                    sys.overdriveCooldownMs > 0 ||
                    sys.reactorTemperatureC >=
                      STATION_REACTOR_CONFIG.criticalThresholdC ||
                    !onExecuteReactorAction
                  }
                  onClick={() =>
                    onExecuteReactorAction?.('ACTIVATE_OVERDRIVE')
                  }
                  className="w-full"
                >
                  <span>
                    {isOverdrive
                      ? `OVERDRIVE (${Math.ceil(sys.overdriveRemainingMs / 1000)}s)`
                      : sys.overdriveCooldownMs > 0
                        ? `Enfriamiento (${Math.ceil(sys.overdriveCooldownMs / 1000)}s)`
                        : `Iniciar OVERDRIVE (${STATION_REACTOR_CONFIG.overdriveCapacityMw} MW)`}
                  </span>
                </SciFiButton>
              </div>
            </div>
          </div>

          {/* Feedback autoritativo del servidor */}
          {economy.lastStationFeedback && (
            <div
              className={`mb-3 px-3 py-2 rounded-lg border text-xs font-mono-tabular ${
                economy.lastStationFeedback.kind === 'SUCCESS'
                  ? 'bg-emerald-950/60 border-emerald-400/55 text-emerald-200'
                  : 'bg-rose-950/60 border-rose-500/55 text-rose-200'
              }`}
            >
              {economy.lastStationFeedback.message}
            </div>
          )}

          <div className="flex items-center justify-between pt-2.5 border-t border-teal-500/20 text-[11px] text-teal-200/70">
            <span>
              Garantía Anti-Bloqueo Activa: Reserva mínima{' '}
              {STATION_REACTOR_CONFIG.minReserveMw} MW · Estabilización gratuita
              y recuperación automática de SAFE_MODE
            </span>
            <SciFiButton size="sm" onClick={onClose}>
              <span>Cerrar Terminal</span>
            </SciFiButton>
          </div>
        </SciFiPanel>
      </section>
    );
  }

  // ==========================================================================
  // MODAL D: TERMINAL TÁCTICA DE SEGURIDAD (SECURITY_CONSOLE — ETAPA 4.2)
  // ==========================================================================
  if (activeTerminal === 'SECURITY_CONSOLE') {
    const lockedSet = new Set(sys.lockedDoorIds);
    const forcedOpenSet = new Set(sys.forcedOpenDoorIds);
    const activeCamSet = new Set(sys.activeCameraIds);
    const evacReport = verifyStationEvacuationConnectivity(lockedSet);

    const filteredDoors = STATION_INTERIOR_DOORS.filter((door) =>
      doorFilterKind === 'ALL' ? true : door.kind === doorFilterKind
    );

    const pilotActors = players.filter(
      (p) => p.connected && !p.isDefeated && p.controlMode === 'PILOT'
    );

    return (
      <section
        aria-modal="true"
        role="dialog"
        aria-label="Terminal Táctica de Seguridad Aegis-Hex"
        className="pointer-events-auto fixed top-10 sm:top-14 left-1/2 -translate-x-1/2 z-30 w-full max-w-4xl px-2.5 sm:px-4"
      >
        <SciFiPanel
          variant="modal"
          className="p-4 sm:p-6 max-h-[calc(100dvh-3.5rem)] overflow-y-auto touch-scroll-y"
        >
          {/* Cabecera de Seguridad */}
          <div className="flex items-start justify-between gap-3 pb-3.5 mb-3.5 border-b border-teal-500/25">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-rose-500/15 border border-rose-400/55">
                <UiIcon name="SHIELD" size={20} />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-bold text-teal-50">
                  Terminal Táctica de Seguridad · Aegis-Hex
                </h2>
                <p className="text-[11px] text-teal-200/70">
                  30 Compuertas con Ruta de Evacuación Garantizada · 6 Cámaras
                  de Vigilancia · 4 Torretas Interiores · Registro de Eventos
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-teal-900/40 transition-colors cursor-pointer"
              title="Cerrar Terminal de Seguridad [F / ESC]"
              aria-label="Cerrar Terminal de Seguridad"
            >
              <UiIcon name="CLOSE" size={16} />
            </button>
          </div>

          {/* Resumen rápido de estado de Seguridad */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3.5 text-xs">
            <div className="p-2.5 rounded-xl bg-[#051518]/92 border border-teal-500/30">
              <span className="block text-[10px] text-teal-200/70">
                Nivel de Alarma
              </span>
              <span
                className={`font-mono-tabular font-bold ${
                  sys.securityAlarmLevel === 'RED_ALERT'
                    ? 'text-rose-300'
                    : sys.securityAlarmLevel === 'ADVISORY'
                      ? 'text-amber-300'
                      : 'text-emerald-300'
                }`}
              >
                {sys.securityAlarmLevel}
              </span>
            </div>

            <div className="p-2.5 rounded-xl bg-[#051518]/92 border border-emerald-400/45">
              <span className="block text-[10px] text-teal-200/70">
                Evacuación al Hangar
              </span>
              <span className="font-mono-tabular font-bold text-emerald-300">
                {evacReport.allRoomsCanEvacuateToHangar
                  ? '100% RUTAS ABIERTAS'
                  : 'PROTEGIDA'}
              </span>
            </div>

            <div className="p-2.5 rounded-xl bg-[#051518]/92 border border-teal-500/30">
              <span className="block text-[10px] text-teal-200/70">
                Compuertas (30 Total)
              </span>
              <span className="font-mono-tabular font-bold text-teal-100">
                {lockedSet.size}/{STATION_SECURITY_CONFIG.maxLockedDoorsSimultaneous}{' '}
                Bloq · {forcedOpenSet.size} Abiertas
              </span>
            </div>

            <div className="p-2.5 rounded-xl bg-[#051518]/92 border border-teal-500/30">
              <span className="block text-[10px] text-teal-200/70">
                Sensores y Defensa
              </span>
              <span className="font-mono-tabular font-bold text-sky-200">
                {activeCamSet.size}/6 Cám · Defensa Nv.{sys.defenseLevel}
              </span>
            </div>
          </div>

          {/* Pestañas de Seguridad */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
            {(
              [
                {
                  id: 'DOORS',
                  label: `Compuertas (${STATION_INTERIOR_DOORS.length})`,
                },
                {
                  id: 'CAMERAS',
                  label: `Cámaras (${activeCamSet.size}/6)`,
                },
                {
                  id: 'TURRETS_ALARM',
                  label: 'Torretas y Alarma',
                },
                {
                  id: 'LOGS',
                  label: `Registros (${sys.securityLogs.length})`,
                },
              ] as const
            ).map((tab) => {
              const isSelected = securityTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSecurityTab(tab.id)}
                  className={`px-3 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-rose-500/20 border-rose-400/75 text-rose-100 shadow-sm'
                      : 'bg-[#051518]/80 border-teal-500/25 text-teal-200/80 hover:bg-teal-950/50'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* PESTAÑA 1: CONTROL DE LAS 30 PUERTAS Y GARANTÍA DE EVACUACIÓN */}
          {securityTab === 'DOORS' && (
            <div className="space-y-3 mb-4">
              <div className="p-3 rounded-xl bg-[#051518]/92 border border-emerald-400/45 flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] text-teal-100">
                  <strong className="text-emerald-300">
                    Garantía Anti-Encierro BFS Activa:
                  </strong>{' '}
                  El servidor impide bloquear cualquier compuerta que aísle una
                  sala o reduzca las salidas del Hangar por debajo de{' '}
                  {STATION_SECURITY_CONFIG.minUnlockedHangarExitDoors} (actual:{' '}
                  {evacReport.unlockedHangarExitDoorsCount}/3 libres). Todo
                  bloqueo expira automáticamente a los 45s.
                </div>
                <SciFiButton
                  size="sm"
                  tone="mint"
                  onClick={() =>
                    onSetSecurityDoor?.('ALL', 'RESET_ALL_DOORS')
                  }
                >
                  <UiIcon name="RESTART" size={14} />
                  <span>Restablecer 30 Puertas a AUTO</span>
                </SciFiButton>
              </div>

              {/* Filtro por tipo de puerta */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {(
                  [
                    { id: 'ALL', label: 'Todas (30)' },
                    { id: 'STANDARD', label: 'Estándar' },
                    { id: 'HANGAR_GATE', label: 'Accesos Hangar' },
                    { id: 'AIRLOCK_RESTRICTED', label: 'Esclusas Restringidas' },
                    { id: 'QUARANTINE', label: 'Cuarentena' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setDoorFilterKind(f.id)}
                    className={`px-2.5 py-1 rounded-lg border font-mono-tabular cursor-pointer ${
                      doorFilterKind === f.id
                        ? 'bg-teal-500/25 border-teal-400 text-teal-100 font-bold'
                        : 'bg-[#041013] border-teal-500/20 text-teal-200/75'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {/* Lista de compuertas */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-72 overflow-y-auto pr-1">
                {filteredDoors.map((door) => {
                  const isLocked = lockedSet.has(door.id);
                  const isForcedOpen = forcedOpenSet.has(door.id);
                  const currentMode: SecurityDoorControlMode = isLocked
                    ? 'LOCKED'
                    : isForcedOpen
                      ? 'OPEN'
                      : 'AUTO';
                  const lockCheck = canLockDoorWhilePreservingEvacuation(
                    door.id,
                    lockedSet
                  );

                  return (
                    <div
                      key={door.id}
                      className={`p-2.5 rounded-xl border text-xs flex flex-col justify-between gap-2 ${
                        isLocked
                          ? 'bg-rose-950/35 border-rose-500/65'
                          : isForcedOpen
                            ? 'bg-emerald-950/35 border-emerald-400/60'
                            : 'bg-[#051518]/90 border-teal-500/25'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-1 mb-0.5">
                          <span className="font-mono-tabular font-bold text-teal-100">
                            {door.id}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-mono-tabular font-bold ${
                              isLocked
                                ? 'bg-rose-500/25 text-rose-200 border border-rose-400/50'
                                : isForcedOpen
                                  ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/50'
                                  : 'bg-slate-900 text-teal-200/80 border border-teal-800'
                            }`}
                          >
                            {currentMode}
                          </span>
                        </div>
                        <span className="block text-[11px] text-teal-200/85 truncate">
                          {door.kind === 'HANGAR_GATE'
                            ? 'Compuerta de Hangar'
                            : door.kind === 'AIRLOCK_RESTRICTED'
                              ? 'Esclusa Restringida'
                              : door.kind === 'QUARANTINE'
                                ? 'Mamparo de Cuarentena'
                                : 'Puerta Interior Estándar'}
                        </span>
                        <span className="block text-[10px] font-mono-tabular text-teal-200/60">
                          {door.connects[0]} ↔ {door.connects[1]}
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-1">
                        {(['AUTO', 'OPEN', 'LOCKED'] as const).map((mode) => {
                          const active = currentMode === mode;
                          const lockDisabled =
                            mode === 'LOCKED' &&
                            !isLocked &&
                            (!lockCheck.allowed ||
                              sys.reactorStatus === 'SAFE_MODE');
                          return (
                            <button
                              key={mode}
                              type="button"
                              disabled={
                                active || lockDisabled || !onSetSecurityDoor
                              }
                              onClick={() =>
                                onSetSecurityDoor?.(door.id, mode)
                              }
                              title={
                                lockDisabled
                                  ? (lockCheck.reason ??
                                    'Ruta de evacuación protegida')
                                  : `Establecer ${door.id} en ${mode}`
                              }
                              className={`py-1 rounded text-[10px] font-mono-tabular font-bold border transition-colors cursor-pointer ${
                                active
                                  ? mode === 'LOCKED'
                                    ? 'bg-rose-500/35 border-rose-400 text-rose-100'
                                    : mode === 'OPEN'
                                      ? 'bg-emerald-500/35 border-emerald-400 text-emerald-100'
                                      : 'bg-sky-500/30 border-sky-400 text-sky-100'
                                  : lockDisabled
                                    ? 'bg-slate-950/60 border-slate-800 text-slate-600 cursor-not-allowed'
                                    : 'bg-[#041013] border-teal-500/25 text-teal-200 hover:border-teal-400'
                              }`}
                            >
                              {mode === 'AUTO'
                                ? 'AUTO'
                                : mode === 'OPEN'
                                  ? 'ABRIR'
                                  : 'BLOQ'}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* PESTAÑA 2: 6 CÁMARAS DE VIGILANCIA CON VISUALIZACIÓN GEOMÉTRICA */}
          {securityTab === 'CAMERAS' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 mb-4">
              {/* Mapa geométrico SVG con sectores de visión de las 6 cámaras */}
              <div className="lg:col-span-6 p-3 rounded-xl bg-[#041013] border border-sky-400/40 flex flex-col justify-between">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-sky-200">
                    Mapa Geométrico de Cobertura Óptica (2400×2200)
                  </span>
                  <span className="text-[10px] font-mono-tabular text-teal-200/75">
                    Pilotos EVA en estación: {pilotActors.length}
                  </span>
                </div>
                <div className="w-full aspect-[12/11] bg-[#02080c] rounded-lg border border-teal-500/25 overflow-hidden">
                  <svg
                    viewBox={`${STATION_HULL_RECT.minX} ${STATION_HULL_RECT.minY} ${
                      STATION_HULL_RECT.maxX - STATION_HULL_RECT.minX
                    } ${STATION_HULL_RECT.maxY - STATION_HULL_RECT.minY}`}
                    className="w-full h-full"
                  >
                    {/* Salas */}
                    {STATION_ROOMS.map((room) => (
                      <g key={room.id}>
                        <rect
                          x={room.bounds.minX}
                          y={room.bounds.minY}
                          width={room.width}
                          height={room.height}
                          fill="#0a1924"
                          stroke="#1e3a5f"
                          strokeWidth={10}
                        />
                        <text
                          x={room.centerX}
                          y={room.centerY}
                          fill="#94a3b8"
                          fontSize="54"
                          fontFamily="monospace"
                          textAnchor="middle"
                          dominantBaseline="middle"
                        >
                          {room.shortLabel}
                        </text>
                      </g>
                    ))}

                    {/* Conos de visión de las 6 cámaras */}
                    {STATION_SECURITY_CAMERAS.map((cam) => {
                      const isActive = activeCamSet.has(cam.id);
                      if (!isActive) {
                        return (
                          <circle
                            key={cam.id}
                            cx={cam.x}
                            cy={cam.y}
                            r={26}
                            fill="#475569"
                          />
                        );
                      }
                      const r = cam.rangePx * 0.72;
                      const a1 = cam.facingAngleRad - cam.fovAngleRad / 2;
                      const a2 = cam.facingAngleRad + cam.fovAngleRad / 2;
                      const x1 = cam.x + Math.cos(a1) * r;
                      const y1 = cam.y + Math.sin(a1) * r;
                      const x2 = cam.x + Math.cos(a2) * r;
                      const y2 = cam.y + Math.sin(a2) * r;
                      const pathD = `M ${cam.x} ${cam.y} L ${x1} ${y1} A ${r} ${r} 0 0 1 ${x2} ${y2} Z`;
                      return (
                        <g key={cam.id}>
                          <path
                            d={pathD}
                            fill="rgba(56, 189, 248, 0.22)"
                            stroke="#38bdf8"
                            strokeWidth={6}
                          />
                          <circle
                            cx={cam.x}
                            cy={cam.y}
                            r={26}
                            fill="#38bdf8"
                          />
                        </g>
                      );
                    })}

                    {/* Pilotos en estación */}
                    {pilotActors.map((pilot) => (
                      <circle
                        key={pilot.sessionId}
                        cx={pilot.x}
                        cy={pilot.y}
                        r={32}
                        fill={pilot.colorHex || '#34d399'}
                        stroke="#ffffff"
                        strokeWidth={8}
                      />
                    ))}
                  </svg>
                </div>
              </div>

              {/* Lista de las 6 Cámaras CAM-1..CAM-6 */}
              <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {STATION_SECURITY_CAMERAS.map((cam) => {
                  const isActive = activeCamSet.has(cam.id);
                  const detectedPilots = isActive
                    ? pilotActors.filter((p) =>
                        isPointInsideCameraSector(p.x, p.y, cam)
                      )
                    : [];

                  return (
                    <div
                      key={cam.id}
                      className={`p-3 rounded-xl border flex flex-col justify-between gap-2 ${
                        isActive
                          ? 'bg-[#051518]/92 border-sky-400/50'
                          : 'bg-[#030d10]/80 border-slate-800 opacity-75'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <span className="font-mono-tabular font-bold text-sky-300 text-xs">
                            {cam.code} · {cam.name}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-mono-tabular font-bold ${
                              isActive
                                ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/45'
                                : 'bg-slate-900 text-slate-400'
                            }`}
                          >
                            {isActive ? 'ACTIVA' : 'EN ESPERA'}
                          </span>
                        </div>
                        <p className="text-[11px] text-teal-200/75 mb-1">
                          {cam.coverageSummary}
                        </p>
                        <span className="block text-[10px] font-mono-tabular text-teal-200/80">
                          Detección:{' '}
                          {!isActive
                            ? 'Sensor apagado'
                            : detectedPilots.length > 0
                              ? detectedPilots.map((p) => p.name).join(', ')
                              : 'Sector despejado'}
                        </span>
                      </div>

                      <SciFiButton
                        size="sm"
                        tone={isActive ? 'amber' : 'mint'}
                        disabled={!onSetSecuritySystem}
                        onClick={() =>
                          onSetSecuritySystem?.({
                            systemKind: 'CAMERA',
                            targetId: cam.id as SecurityCameraId,
                            cameraActive: !isActive,
                          })
                        }
                        className="w-full"
                      >
                        <span>
                          {isActive
                            ? `Poner ${cam.code} en Espera`
                            : `Activar ${cam.code}`}
                        </span>
                      </SciFiButton>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* PESTAÑA 3: 4 TORRETAS INTERIORES Y NIVEL DE ALARMA */}
          {securityTab === 'TURRETS_ALARM' && (
            <div className="space-y-3.5 mb-4">
              {/* Nivel de Alarma General */}
              <div className="p-3.5 rounded-xl bg-[#051518]/92 border border-teal-500/30">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div>
                    <h4 className="text-xs font-bold text-teal-50">
                      Nivel de Alarma General de la Estación
                    </h4>
                    <p className="text-[11px] text-teal-200/70">
                      Sincroniza la señalización visual de cámaras y protocolos
                      defensivos ante amenazas o futuras incursiones.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        { id: 'NORMAL', label: 'NORMAL' },
                        { id: 'ADVISORY', label: 'PRECAUCIÓN' },
                        { id: 'RED_ALERT', label: 'ALERTA ROJA' },
                      ] as const
                    ).map((al) => {
                      const active = sys.securityAlarmLevel === al.id;
                      return (
                        <button
                          key={al.id}
                          type="button"
                          disabled={active || !onSetSecuritySystem}
                          onClick={() =>
                            onSetSecuritySystem?.({
                              systemKind: 'ALARM',
                              alarmLevel: al.id as SecurityAlarmLevel,
                            })
                          }
                          className={`px-3 py-1.5 rounded-lg border text-xs font-mono-tabular font-bold cursor-pointer ${
                            active
                              ? al.id === 'RED_ALERT'
                                ? 'bg-rose-500/30 border-rose-400 text-rose-100'
                                : al.id === 'ADVISORY'
                                  ? 'bg-amber-500/30 border-amber-400 text-amber-100'
                                  : 'bg-emerald-500/30 border-emerald-400 text-emerald-100'
                              : 'bg-[#041013] border-teal-500/25 text-teal-200 hover:border-teal-400'
                          }`}
                        >
                          {al.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* 4 Torretas Interiores TUR-1..TUR-4 */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {STATION_INTERIOR_TURRETS.map((turret) => {
                  const tState: SecurityTurretState =
                    sys.turretStatesById[turret.id] ?? turret.defaultState;
                  const needsDef2 =
                    turret.requiresReactorDefenseLevel2 && sys.defenseLevel < 2;

                  return (
                    <div
                      key={turret.id}
                      className={`p-3.5 rounded-xl border flex flex-col justify-between gap-2.5 ${
                        tState === 'ARMED'
                          ? 'bg-rose-950/35 border-rose-500/65'
                          : tState === 'STANDBY'
                            ? 'bg-[#051518]/92 border-amber-400/50'
                            : 'bg-[#030d10]/80 border-slate-800'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="text-xs font-mono-tabular font-bold text-amber-200">
                            {turret.code} · {turret.name}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-mono-tabular font-bold ${
                              tState === 'ARMED'
                                ? 'bg-rose-500/25 text-rose-200 border border-rose-400/50'
                                : tState === 'STANDBY'
                                  ? 'bg-amber-500/25 text-amber-200 border border-amber-400/50'
                                  : 'bg-slate-900 text-slate-400'
                            }`}
                          >
                            {tState}
                          </span>
                        </div>
                        <p className="text-[11px] text-teal-200/75 mb-1">
                          {turret.sectorSummary}
                        </p>
                        <span className="block text-[10px] font-mono-tabular text-teal-200/70">
                          Posición: ({turret.x}, {turret.y}) · Alcance:{' '}
                          {turret.rangePx} px ·{' '}
                          {turret.requiresReactorDefenseLevel2
                            ? `Requiere Defensa Nv. ≥ 2 (Actual: Nv.${sys.defenseLevel})`
                            : 'Alimentación Base Nv. ≥ 1'}
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-1.5">
                        {(['STANDBY', 'ARMED', 'OFFLINE'] as const).map(
                          (targetState) => {
                            const active = tState === targetState;
                            const blockedByPower =
                              targetState === 'ARMED' && needsDef2;
                            return (
                              <button
                                key={targetState}
                                type="button"
                                disabled={
                                  active ||
                                  blockedByPower ||
                                  !onSetSecuritySystem
                                }
                                onClick={() =>
                                  onSetSecuritySystem?.({
                                    systemKind: 'TURRET',
                                    targetId: turret.id as SecurityTurretId,
                                    turretState: targetState,
                                  })
                                }
                                title={
                                  blockedByPower
                                    ? 'Eleva el Circuito de Defensa del Reactor a Nivel 2 o superior'
                                    : `Configurar ${turret.code} en ${targetState}`
                                }
                                className={`py-1.5 rounded-lg text-[10px] font-mono-tabular font-bold border cursor-pointer ${
                                  active
                                    ? targetState === 'ARMED'
                                      ? 'bg-rose-500/35 border-rose-400 text-rose-100'
                                      : targetState === 'STANDBY'
                                        ? 'bg-amber-500/35 border-amber-400 text-amber-100'
                                        : 'bg-slate-700/45 border-slate-400 text-slate-100'
                                    : blockedByPower
                                      ? 'bg-slate-950/60 border-slate-800 text-slate-600 cursor-not-allowed'
                                      : 'bg-[#041013] border-teal-500/25 text-teal-200 hover:border-teal-400'
                                }`}
                              >
                                {targetState}
                              </button>
                            );
                          }
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* PESTAÑA 4: REGISTRO DE EVENTOS DE SEGURIDAD */}
          {securityTab === 'LOGS' && (
            <div className="space-y-2 mb-4 max-h-72 overflow-y-auto pr-1">
              {sys.securityLogs.length === 0 ? (
                <div className="p-4 rounded-xl bg-[#041013] border border-teal-500/20 text-xs text-teal-200/70 text-center">
                  No se han registrado eventos manuales todavía. Las maniobras
                  de puertas, cámaras, torretas y reactor aparecerán aquí.
                </div>
              ) : (
                sys.securityLogs.map((log) => (
                  <div
                    key={log.id}
                    className="p-2.5 rounded-xl bg-[#051518]/90 border border-teal-500/25 flex items-start justify-between gap-2 text-xs font-mono-tabular"
                  >
                    <div>
                      <div className="flex items-center gap-2 mb-0.5">
                        <span className="px-1.5 py-0.5 rounded bg-teal-500/20 text-[10px] font-bold text-teal-200">
                          {log.category}
                        </span>
                        <span className="font-bold text-amber-200">
                          {log.actorName}
                        </span>
                        <span className="text-[10px] text-teal-200/60">
                          [{log.targetId}]
                        </span>
                      </div>
                      <p className="text-[11px] text-teal-100">{log.summary}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Feedback autoritativo del servidor */}
          {economy.lastStationFeedback && (
            <div
              className={`mb-3 px-3 py-2 rounded-lg border text-xs font-mono-tabular ${
                economy.lastStationFeedback.kind === 'SUCCESS'
                  ? 'bg-emerald-950/60 border-emerald-400/55 text-emerald-200'
                  : 'bg-rose-950/60 border-rose-500/55 text-rose-200'
              }`}
            >
              {economy.lastStationFeedback.message}
            </div>
          )}

          <div className="flex items-center justify-between pt-2.5 border-t border-teal-500/20 text-[11px] text-teal-200/70">
            <span>
              Seguridad Aegis-Hex · Rutas de evacuación verificadas por BFS en
              el servidor autoritativo
            </span>
            <SciFiButton size="sm" onClick={onClose}>
              <span>Cerrar Terminal</span>
            </SciFiButton>
          </div>
        </SciFiPanel>
      </section>
    );
  }

  // ==========================================================================
  // MODAL B: TERMINAL DE INGENIERÍA DEL TALLER (WORKSHOP_CONSOLE)
  // ==========================================================================
  return (
    <section
      aria-modal="true"
      role="dialog"
      aria-label="Terminal de Ingeniería del Taller Aegis-Hex"
      className="pointer-events-auto fixed top-10 sm:top-14 left-1/2 -translate-x-1/2 z-30 w-full max-w-4xl px-2.5 sm:px-4"
    >
      <SciFiPanel
        variant="modal"
        className="p-4 sm:p-6 max-h-[calc(100dvh-3.5rem)] overflow-y-auto touch-scroll-y"
      >
        {/* Cabecera del Taller */}
        <div className="flex items-start justify-between gap-3 pb-3.5 mb-3.5 border-b border-teal-500/25">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-400/55">
              <UiIcon name="SHOP" size={20} />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-teal-50">
                Terminal de Ingeniería del Taller · Aegis-Hex
              </h2>
              <p className="text-[11px] text-teal-200/70">
                Mantenimiento de Chasis · Módulos Auxiliares [1]/[2] · Árbol de
                Evolución · Calibración de Nave
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-teal-900/40 transition-colors cursor-pointer"
            title="Cerrar Terminal del Taller [F / ESC]"
            aria-label="Cerrar Terminal del Taller"
          >
            <UiIcon name="CLOSE" size={16} />
          </button>
        </div>

        {/* Barra superior de recursos, chasis actual y calibración */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 rounded-xl bg-[#051518]/92 border border-teal-500/25 text-xs mb-3.5">
          <div>
            <span className="block text-[10px] text-teal-200/65">
              Nave ({localBay.code})
            </span>
            <span className="font-mono-tabular font-bold text-emerald-300">
              {safeShipCurrentHp} / {safeShipMaxHp} HP
            </span>
          </div>
          <div>
            <span className="block text-[10px] text-teal-200/65">
              Módulos Disponibles
            </span>
            <span className="inline-flex items-center gap-1 font-mono-tabular font-bold text-teal-200">
              <UiIcon name="MODULES" size={12} />
              {economy.modules} Mód.
            </span>
          </div>
          <div>
            <span className="block text-[10px] text-teal-200/65">
              Piezas Disponibles
            </span>
            <span className="inline-flex items-center gap-1 font-mono-tabular font-bold text-amber-300">
              <UiIcon
                name="PARTS"
                size={12}
                filter="hue-rotate(-130deg) saturate(1.6) brightness(1.1)"
              />
              {economy.parts} Pzs.
            </span>
          </div>
          <div>
            <span className="block text-[10px] text-teal-200/65">
              Perfil de Calibración
            </span>
            <span className="font-mono-tabular font-bold text-sky-300">
              {currentCalibration.code} · {currentCalibration.telemetryTag}
            </span>
          </div>
        </div>

        {/* Selector de Pestañas del Taller */}
        <div
          role="tablist"
          aria-label="Secciones de la Terminal del Taller"
          className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4"
        >
          {(
            [
              { id: 'REPAIR', label: '1. Reparación' },
              { id: 'SKILLS', label: '2. Auxiliares [1]/[2]' },
              {
                id: 'EVOLUTION',
                label: `3. Evolución${evolution.availableEvolutionIds.length > 0 ? ' (!)' : ''}`,
              },
              { id: 'CALIBRATION', label: '4. Calibración' },
            ] as const
          ).map((tab) => {
            const active = workshopTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setWorkshopTab(tab.id)}
                className={`px-3 py-2 rounded-xl text-xs font-mono-tabular font-bold border transition-colors cursor-pointer ${
                  active
                    ? 'bg-amber-500/20 border-amber-400 text-amber-200 shadow'
                    : 'bg-[#041013]/90 border-teal-500/25 text-teal-200/75 hover:border-teal-400/50'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* PESTAÑA 1: MANTENIMIENTO Y REPARACIÓN CON RECURSOS */}
        {workshopTab === 'REPAIR' && (
          <div className="space-y-3 mb-4">
            <div className="p-3 rounded-xl bg-[#051518]/90 border border-teal-500/25 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="font-bold text-teal-50">
                  Diagnóstico Estructural de {currentEvoDef.name}
                </span>
                <p className="text-[11px] text-teal-200/70">
                  Mientras tu nave está atracada en {localBay.code}, recibe +
                  {PASSIVE_BAY_REPAIR_PERCENT_PER_SEC}% HP/s pasivo sin coste.
                  Usa recursos aquí para reparación inmediata.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded bg-[#041013] border border-teal-500/30 font-mono-tabular font-bold text-emerald-300">
                Daño actual: {missingShipHp} HP
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Parcial */}
              <div className="p-3.5 rounded-xl bg-[#051518]/90 border border-teal-500/25 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs font-bold text-teal-50">
                      {partialOpt.label}
                    </span>
                    <span className="text-xs font-mono-tabular font-bold text-emerald-300">
                      +{partialHealAmount} HP
                    </span>
                  </div>
                  <p className="text-[11px] text-teal-200/70 mb-2.5">
                    {partialOpt.description}
                  </p>
                  <div className="p-2.5 rounded-lg bg-[#041013] border border-teal-500/20 text-[11px] font-mono-tabular space-y-1">
                    <div className="flex justify-between">
                      <span className="text-teal-200/65">Coste:</span>
                      <span
                        className={
                          canAffordPartial ? 'text-teal-200' : 'text-rose-400'
                        }
                      >
                        {partialOpt.cost.modules} Módulos ·{' '}
                        {partialOpt.cost.parts} Piezas
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-teal-200/65">Recursos tras uso:</span>
                      <span className="text-amber-200">
                        {Math.max(0, economy.modules - partialOpt.cost.modules)}{' '}
                        Mód ·{' '}
                        {Math.max(0, economy.parts - partialOpt.cost.parts)} Pzs
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-teal-200/65">Integridad final:</span>
                      <span className="text-emerald-300 font-bold">
                        {safeShipCurrentHp} → {resultingPartialHp} /{' '}
                        {safeShipMaxHp} HP
                      </span>
                    </div>
                  </div>
                </div>
                <SciFiButton
                  size="sm"
                  tone="mint"
                  disabled={isShipFullHp || !canAffordPartial}
                  onClick={() => onRepairShip('PARTIAL')}
                  className="w-full"
                >
                  {isShipFullHp
                    ? 'Nave al 100% HP'
                    : !canAffordPartial
                      ? 'Recursos Insuficientes'
                      : `Reparación Parcial (+${partialHealAmount} HP)`}
                </SciFiButton>
              </div>

              {/* Completa */}
              <div className="p-3.5 rounded-xl bg-[#051518]/90 border border-teal-500/25 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs font-bold text-teal-50">
                      {fullOpt.label}
                    </span>
                    <span className="text-xs font-mono-tabular font-bold text-emerald-300">
                      +{fullHealAmount} HP (100%)
                    </span>
                  </div>
                  <p className="text-[11px] text-teal-200/70 mb-2.5">
                    {fullOpt.description}
                  </p>
                  <div className="p-2.5 rounded-lg bg-[#041013] border border-teal-500/20 text-[11px] font-mono-tabular space-y-1">
                    <div className="flex justify-between">
                      <span className="text-teal-200/65">Coste:</span>
                      <span
                        className={
                          canAffordFull ? 'text-teal-200' : 'text-rose-400'
                        }
                      >
                        {fullOpt.cost.modules} Módulos · {fullOpt.cost.parts}{' '}
                        Piezas
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-teal-200/65">Recursos tras uso:</span>
                      <span className="text-amber-200">
                        {Math.max(0, economy.modules - fullOpt.cost.modules)} Mód
                        · {Math.max(0, economy.parts - fullOpt.cost.parts)} Pzs
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-teal-200/65">Integridad final:</span>
                      <span className="text-emerald-300 font-bold">
                        {safeShipCurrentHp} → {resultingFullHp} /{' '}
                        {safeShipMaxHp} HP
                      </span>
                    </div>
                  </div>
                </div>
                <SciFiButton
                  size="sm"
                  tone="mint"
                  disabled={isShipFullHp || !canAffordFull}
                  onClick={() => onRepairShip('FULL')}
                  className="w-full"
                >
                  {isShipFullHp
                    ? 'Nave al 100% HP'
                    : !canAffordFull
                      ? 'Recursos Insuficientes'
                      : 'Reparación Completa (100% HP)'}
                </SciFiButton>
              </div>
            </div>
          </div>
        )}

        {/* PESTAÑA 2: MÓDULOS AUXILIARES Y RANURAS [1] Y [2] */}
        {workshopTab === 'SKILLS' && (
          <div className="space-y-3 mb-4">
            {/* Ranuras de equipamiento [1] y [2] */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="p-2.5 rounded-xl bg-[#051518]/90 border border-amber-400/45 text-xs flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <SkillArtIcon
                    skillId={slot1Skill?.id ?? null}
                    size={34}
                    active={Boolean(slot1Skill)}
                  />
                  <div className="min-w-0">
                    <span className="block text-[10px] font-mono-tabular font-bold text-amber-300">
                      RANURA AUXILIAR 1 · TECLA [1]
                    </span>
                    <span className="block font-semibold text-teal-50 truncate">
                      {slot1Skill ? slot1Skill.name : 'Ranura Vacía'}
                    </span>
                  </div>
                </div>
                {slot1Skill && (
                  <button
                    type="button"
                    onClick={() => onEquipAuxiliarySkill('SLOT_1', null)}
                    className="px-2 py-1 text-[10px] rounded bg-[#041013] hover:bg-teal-950 text-teal-200 border border-teal-500/35 shrink-0 cursor-pointer"
                  >
                    Quitar
                  </button>
                )}
              </div>

              <div
                className={`p-2.5 rounded-xl bg-[#051518]/90 border text-xs flex items-center justify-between gap-2 ${
                  economy.isSlot2Unlocked
                    ? 'border-violet-400/45'
                    : 'border-teal-950 opacity-75'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <SkillArtIcon
                    skillId={slot2Skill?.id ?? null}
                    locked={!economy.isSlot2Unlocked}
                    size={34}
                    active={Boolean(economy.isSlot2Unlocked && slot2Skill)}
                  />
                  <div className="min-w-0">
                    <span
                      className={`block text-[10px] font-mono-tabular font-bold ${
                        economy.isSlot2Unlocked
                          ? 'text-violet-300'
                          : 'text-slate-500'
                      }`}
                    >
                      RANURA AUXILIAR 2 · TECLA [2]
                    </span>
                    <span className="block font-semibold text-teal-50 truncate">
                      {!economy.isSlot2Unlocked
                        ? 'Bloqueada (Evoluciona en Nv.5)'
                        : slot2Skill
                          ? slot2Skill.name
                          : 'Ranura Vacía'}
                    </span>
                  </div>
                </div>
                {economy.isSlot2Unlocked && slot2Skill && (
                  <button
                    type="button"
                    onClick={() => onEquipAuxiliarySkill('SLOT_2', null)}
                    className="px-2 py-1 text-[10px] rounded bg-[#041013] hover:bg-teal-950 text-teal-200 border border-teal-500/35 shrink-0 cursor-pointer"
                  >
                    Quitar
                  </button>
                )}
              </div>
            </div>

            {/* Catálogo de las 4 Habilidades Auxiliares */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {AUXILIARY_SKILL_CATALOG.map((skill) => {
                const isPurchased = economy.purchasedSkillIds.includes(skill.id);
                const meetsLevel = telemetry.level >= skill.requiredLevel;
                const canAfford =
                  economy.modules >= skill.cost.modules &&
                  economy.parts >= skill.cost.parts;
                const equippedInSlot1 =
                  economy.equippedSlots.SLOT_1 === skill.id;
                const equippedInSlot2 =
                  economy.equippedSlots.SLOT_2 === skill.id;

                return (
                  <article
                    key={skill.id}
                    className={`p-3 rounded-xl bg-[#051518]/90 border flex flex-col justify-between gap-2.5 ${
                      isPurchased
                        ? 'border-teal-400/60'
                        : 'border-teal-900/80'
                    }`}
                  >
                    <div>
                      <div className="flex items-start gap-2.5 mb-1.5">
                        <SkillArtIcon
                          skillId={skill.id}
                          size={42}
                          active={equippedInSlot1 || equippedInSlot2}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-teal-300 truncate">
                              {skill.categoryLabel}
                            </span>
                            <span
                              className={`text-[10px] font-mono-tabular px-1.5 py-0.5 rounded ${
                                isPurchased
                                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/45 font-bold'
                                  : 'bg-[#041013] text-teal-200/80 border border-teal-800'
                              }`}
                            >
                              {isPurchased
                                ? 'ADQUIRIDA'
                                : `Nv.${skill.requiredLevel}`}
                            </span>
                          </div>
                          <h4 className="text-xs font-bold text-teal-50">
                            {skill.name}
                          </h4>
                          <span className="text-[10px] font-mono-tabular text-teal-200/65">
                            Activa {(skill.durationMs / 1000).toFixed(1)}s · CD{' '}
                            {(skill.cooldownMs / 1000).toFixed(1)}s
                          </span>
                        </div>
                      </div>
                      <p className="text-[11px] text-teal-100/80 leading-relaxed">
                        {skill.description}
                      </p>
                    </div>

                    <div className="pt-2 border-t border-teal-500/20 flex flex-col gap-2">
                      {!isPurchased ? (
                        <>
                          <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                            <span className="text-teal-200/70">
                              Coste: {skill.cost.modules} Mód · {skill.cost.parts}{' '}
                              Pzs
                            </span>
                            {canAfford && (
                              <span className="text-amber-200/85">
                                Restante: {economy.modules - skill.cost.modules}{' '}
                                Mód / {economy.parts - skill.cost.parts} Pzs
                              </span>
                            )}
                          </div>
                          <SciFiButton
                            size="sm"
                            tone="mint"
                            disabled={!meetsLevel || !canAfford}
                            onClick={() => onBuyAuxiliarySkill(skill.id)}
                            className="w-full"
                          >
                            {!meetsLevel
                              ? `Requiere Nv.${skill.requiredLevel}`
                              : !canAfford
                                ? 'Recursos Insuficientes'
                                : `Adquirir ${skill.name}`}
                          </SciFiButton>
                        </>
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          <SciFiButton
                            size="sm"
                            tone="amber"
                            active={equippedInSlot1}
                            onClick={() =>
                              onEquipAuxiliarySkill(
                                'SLOT_1',
                                equippedInSlot1 ? null : skill.id
                              )
                            }
                          >
                            <span>
                              {equippedInSlot1 ? 'En [1] (Quitar)' : 'Equipar [1]'}
                            </span>
                          </SciFiButton>
                          <SciFiButton
                            size="sm"
                            tone="mint"
                            active={equippedInSlot2}
                            disabled={!economy.isSlot2Unlocked}
                            onClick={() =>
                              onEquipAuxiliarySkill(
                                'SLOT_2',
                                equippedInSlot2 ? null : skill.id
                              )
                            }
                          >
                            <span>
                              {!economy.isSlot2Unlocked
                                ? 'Ranura [2] Nv.5'
                                : equippedInSlot2
                                  ? 'En [2] (Quitar)'
                                  : 'Equipar [2]'}
                            </span>
                          </SciFiButton>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>

            {/* Habilidades Únicas de Jefes obtenidas */}
            {economy.collectedBossSkillIds.length > 0 && (
              <div className="p-3 rounded-xl bg-[#051518]/90 border border-amber-400/45">
                <h4 className="text-xs font-bold text-amber-200 mb-2">
                  Habilidades Únicas de Jefes en tu Bóveda
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {BOSS_UNIQUE_SKILL_CATALOG.filter((b) =>
                    economy.collectedBossSkillIds.includes(b.id)
                  ).map((bossSkill) => {
                    const inSlot1 =
                      economy.equippedSlots.SLOT_1 === bossSkill.id;
                    const inSlot2 =
                      economy.equippedSlots.SLOT_2 === bossSkill.id;
                    return (
                      <div
                        key={bossSkill.id}
                        className="p-2.5 rounded-lg bg-[#041013] border border-amber-400/35 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <SkillArtIcon
                            skillId={bossSkill.id}
                            size={32}
                            active={inSlot1 || inSlot2}
                          />
                          <div className="min-w-0">
                            <span className="block font-bold text-teal-50 truncate">
                              {bossSkill.name}
                            </span>
                            <span className="block text-[10px] text-amber-200/75 truncate">
                              {bossSkill.sourceBossName}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              onEquipAuxiliarySkill(
                                'SLOT_1',
                                inSlot1 ? null : bossSkill.id
                              )
                            }
                            className={`px-2 py-1 rounded text-[10px] font-mono-tabular font-bold border cursor-pointer ${
                              inSlot1
                                ? 'bg-amber-400 text-slate-950 border-amber-200'
                                : 'bg-[#051518] text-amber-200 border-amber-400/40'
                            }`}
                          >
                            [1]
                          </button>
                          <button
                            type="button"
                            disabled={!economy.isSlot2Unlocked}
                            onClick={() =>
                              onEquipAuxiliarySkill(
                                'SLOT_2',
                                inSlot2 ? null : bossSkill.id
                              )
                            }
                            className={`px-2 py-1 rounded text-[10px] font-mono-tabular font-bold border cursor-pointer disabled:opacity-40 ${
                              inSlot2
                                ? 'bg-violet-400 text-slate-950 border-violet-200'
                                : 'bg-[#051518] text-violet-200 border-violet-400/40'
                            }`}
                          >
                            [2]
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* PESTAÑA 3: ÁRBOL DE EVOLUCIÓN DE CHASIS */}
        {workshopTab === 'EVOLUTION' && (
          <div className="space-y-3 mb-4">
            <div className="p-3.5 rounded-xl bg-[#051518]/92 border border-teal-500/30 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="px-2 py-0.5 rounded bg-teal-500/20 border border-teal-400/50 text-[10px] font-mono-tabular font-bold text-teal-200">
                    NIVEL {telemetry.level}
                  </span>
                  <span className="text-xs font-bold text-teal-50">
                    Chasis Actual: {currentEvoDef.name} (Nv.Req.{' '}
                    {currentEvoDef.requiredLevel})
                  </span>
                </div>
                <p className="text-[11px] text-teal-200/75">
                  {evolution.selectedBranch
                    ? `Rama bloqueada en esta partida: ${getBranchLabel(evolution.selectedBranch)}. Hitos de evolución: Nv. 5, 10, 15 y 20.`
                    : 'En Nivel 5 podrás elegir tu especialización entre Asalto, Artillería o Defensa.'}
                </p>
              </div>
              <SciFiButton
                size="sm"
                tone="amber"
                onClick={onOpenFullEvolutionTree}
              >
                <UiIcon name="STAR" size={14} />
                <span>Abrir Diagrama Completo [T]</span>
              </SciFiButton>
            </div>

            {evolutionFeedback && (
              <div
                className={`px-3 py-2 rounded-lg border text-xs font-mono-tabular ${
                  evolutionFeedback.kind === 'SUCCESS'
                    ? 'bg-emerald-950/60 border-emerald-400/55 text-emerald-200'
                    : 'bg-rose-950/60 border-rose-500/55 text-rose-200'
                }`}
              >
                {evolutionFeedback.text}
              </div>
            )}

            {/* Evoluciones listas para confirmar directamente desde el Taller */}
            {evolution.availableEvolutionIds.length > 0 ? (
              <div>
                <h4 className="text-xs font-bold text-amber-300 uppercase tracking-wider mb-2">
                  Evoluciones Disponibles para Confirmar Ahora
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {evolution.availableEvolutionIds.map((evoId) => {
                    const def = EVOLUTION_DEFINITIONS.find(
                      (item) => item.id === evoId
                    );
                    if (!def) return null;
                    return (
                      <div
                        key={def.id}
                        className="p-3 rounded-xl bg-[#05181c] border border-amber-400/65 flex flex-col justify-between gap-2.5"
                      >
                        <div>
                          <div className="flex items-center justify-between text-[10px] font-mono-tabular mb-1">
                            <span className="text-amber-300 font-bold">
                              {getBranchLabel(def.branch)}
                            </span>
                            <span className="text-teal-200">
                              Nv.{def.requiredLevel}
                            </span>
                          </div>
                          <h5 className="text-xs font-bold text-teal-50 mb-1">
                            {def.name}
                          </h5>
                          <p className="text-[11px] text-teal-200/75 mb-2">
                            {def.description}
                          </p>
                          <div className="text-[10px] font-mono-tabular text-teal-200/80 space-y-0.5">
                            <div>Vida Máx: {def.maxHealth} HP</div>
                            <div>
                              Velocidad: {def.movement.maxSpeed} px/s · Cañones:{' '}
                              {def.weaponLoadout.mounts.length}
                            </div>
                          </div>
                        </div>
                        <SciFiButton
                          size="sm"
                          tone="mint"
                          onClick={() => onSelectEvolution(def.id)}
                          className="w-full"
                        >
                          <span>Evolucionar a {def.name}</span>
                        </SciFiButton>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-[#041013] border border-teal-500/20 text-xs text-teal-200/75">
                {evolution.nextEvolutionLevel
                  ? `Próximo hito de evolución en Nivel ${evolution.nextEvolutionLevel} (actualmente Nv. ${telemetry.level}).`
                  : 'Has alcanzado el Tier máximo de evolución de tu rama.'}
              </div>
            )}
          </div>
        )}

        {/* PESTAÑA 4: PERFILES DE CALIBRACIÓN Y TELEMETRÍA DE NAVE */}
        {workshopTab === 'CALIBRATION' && (
          <div className="space-y-3 mb-4">
            {/* Especificaciones técnicas reales del chasis */}
            <div className="p-3 rounded-xl bg-[#051518]/92 border border-sky-400/40">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <span className="text-xs font-bold text-sky-200">
                  Telemetría Homologada del Chasis ({currentEvoDef.name})
                </span>
                <span className="text-[10px] font-mono-tabular text-teal-200/70">
                  Los perfiles configuran la instrumentación sin alterar el
                  balance competitivo
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono-tabular">
                <div className="p-2 rounded bg-[#041013] border border-teal-500/20">
                  <span className="block text-[10px] text-teal-200/60">
                    Velocidad / Acel.
                  </span>
                  <span className="text-teal-100 font-bold">
                    {runtimeSpecs.baseMaxSpeed} px/s · {runtimeSpecs.acceleration}{' '}
                    px/s²
                  </span>
                </div>
                <div className="p-2 rounded bg-[#041013] border border-teal-500/20">
                  <span className="block text-[10px] text-teal-200/60">
                    Daño / Cadencia
                  </span>
                  <span className="text-teal-100 font-bold">
                    {runtimeSpecs.projectileDamage} DMG ·{' '}
                    {runtimeSpecs.baseWeaponCooldownMs} ms
                  </span>
                </div>
                <div className="p-2 rounded bg-[#041013] border border-teal-500/20">
                  <span className="block text-[10px] text-teal-200/60">
                    Geometría / Radio
                  </span>
                  <span className="text-teal-100 font-bold">
                    {runtimeSpecs.hullShape} · { currentEvoDef.hull.radius } px
                  </span>
                </div>
                <div className="p-2 rounded bg-[#041013] border border-teal-500/20">
                  <span className="block text-[10px] text-teal-200/60">
                    Capacidad Térmica
                  </span>
                  <span className="text-teal-100 font-bold">
                    {telemetry.weaponHeat.maxTemperature} UT (Enfr.{' '}
                    {telemetry.weaponHeat.coolingRatePerSecond}/s)
                  </span>
                </div>
              </div>
            </div>

            {/* Selector de los 4 Perfiles de Calibración */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {SHIP_CALIBRATION_PROFILES.map((profile) => {
                const isSelected = profile.id === currentCalibration.id;
                return (
                  <div
                    key={profile.id}
                    className={`p-3 rounded-xl border flex flex-col justify-between gap-2.5 ${
                      isSelected
                        ? 'bg-[#072126]/95 border-sky-400/80 ring-1 ring-sky-400/35'
                        : 'bg-[#051518]/90 border-teal-500/25'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-[10px] font-mono-tabular font-bold text-sky-300">
                          {profile.code} · {profile.telemetryTag}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-mono-tabular font-bold ${
                            isSelected
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/50'
                              : 'bg-[#041013] text-teal-200/65 border border-teal-900'
                          }`}
                        >
                          {isSelected ? 'CALIBRACIÓN ACTIVA' : 'DISPONIBLE'}
                        </span>
                      </div>
                      <h4 className="text-xs font-bold text-teal-50">
                        {profile.name}
                      </h4>
                      <span className="block text-[10px] text-amber-200/80 mb-1.5">
                        {profile.focusLabel}
                      </span>
                      <p className="text-[11px] text-teal-200/75 leading-relaxed">
                        {profile.description}
                      </p>
                    </div>
                    <SciFiButton
                      size="sm"
                      tone={isSelected ? 'mint' : 'amber'}
                      disabled={isSelected}
                      onClick={() => onSelectCalibrationProfile(profile.id)}
                      className="w-full"
                    >
                      <span>
                        {isSelected
                          ? 'Perfil Sincronizado en Servidor'
                          : `Aplicar ${profile.code} (Sin Coste)`}
                      </span>
                    </SciFiButton>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Feedback autoritativo del servidor */}
        {economy.lastStationFeedback && (
          <div
            className={`mb-3 px-3 py-2 rounded-lg border text-xs font-mono-tabular ${
              economy.lastStationFeedback.kind === 'SUCCESS'
                ? 'bg-emerald-950/60 border-emerald-400/55 text-emerald-200'
                : 'bg-rose-950/60 border-rose-500/55 text-rose-200'
            }`}
          >
            {economy.lastStationFeedback.message}
          </div>
        )}

        <div className="flex items-center justify-between pt-2.5 border-t border-teal-500/20 text-[11px] text-teal-200/70">
          <span>
            Taller Aegis-Hex · Sincronización autoritativa con tu inventario y
            nave en {localBay.code}
          </span>
          <SciFiButton size="sm" onClick={onClose}>
            <span>Cerrar Terminal</span>
          </SciFiButton>
        </div>
      </SciFiPanel>
    </section>
  );
};
