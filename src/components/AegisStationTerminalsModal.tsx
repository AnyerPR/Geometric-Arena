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
  ARSENAL_HOLO_TARGETS,
  classifyThreatOnStationRadar,
  computeReactorCoolingRatePerSecC,
  computeReactorHeatGenerationPerSecC,
  computeReactorTotalConsumptionMw,
  computeStationRadarDetectionRangePx,
  DEFAULT_AVAILABLE_LAB_SAMPLE_IDS,
  DEFAULT_UNLOCKED_PILOT_EQUIPMENT_IDS,
  findHostDirectiveById,
  findLabSampleById,
  findPilotAmmoTypeById,
  findPilotEquipmentById,
  findResearchNodeById,
  getHangarBayByIndex,
  getPilotAmmoCombatModifier,
  getPilotFirearmSpecById,
  getPilotMeleeWeaponSpecById,
  getShipCalibrationProfileById,
  HANGAR_BAYS,
  isPointInsideInfirmaryRoom,
  MEDICAL_EMERGENCY_PROTOCOLS,
  PASSIVE_BAY_REPAIR_PERCENT_PER_SEC,
  PILOT_AMMO_TYPES_CATALOG,
  PILOT_LOADOUT_PROFILE_SLOTS,
  PILOT_MELEE_EQUIPMENT_CATALOG,
  PILOT_MOVEMENT_COMBAT_CONFIG,
  PILOT_SHIELDS_CATALOG,
  PILOT_UTILITIES_CATALOG,
  PILOT_WEAPONS_CATALOG,
  REACTOR_CIRCUITS,
  SHIP_CALIBRATION_PROFILES,
  STATION_ANOMALY_SIGNALS_CATALOG,
  STATION_CENTER_X,
  STATION_CENTER_Y,
  STATION_COMMUNICATIONS_CONFIG,
  STATION_COOP_PROJECTS_CATALOG,
  STATION_HOST_DIRECTIVES_CATALOG,
  STATION_HULL_RECT,
  STATION_INFIRMARY_CONFIG,
  STATION_INTERIOR_DOORS,
  STATION_INTERIOR_TURRETS,
  STATION_LAB_SAMPLES_CATALOG,
  STATION_MEDICAL_PODS,
  STATION_MISSIONS_CATALOG,
  STATION_QUICK_REPAIR_OPTIONS_CONFIG,
  STATION_REACTOR_CONFIG,
  STATION_RESEARCH_CATEGORIES,
  STATION_RESEARCH_NODES_CATALOG,
  STATION_ROOMS,
  STATION_SCAN_SECTORS_CATALOG,
  STATION_SECURITY_CAMERAS,
  STATION_SECURITY_CONFIG,
  STATION_SOUTH_MAGNETIC_SHIELD,
  STATION_TACTICAL_PINGS_CATALOG,
  type LabSampleCategory,
  type MedicalEmergencyProtocolId,
  type MedicalPodId,
  type PilotAmmoTypeId,
  type PilotEquipmentItemId,
  type PilotLoadoutProfileSlotId,
  type ReactorCircuitId,
  type ReactorCircuitLevel,
  type ResearchCategory,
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
  BREACH_SEAL_REPAIR_COST,
  INVASION_INTENSITY_CONFIG,
  INVASION_OBJECTIVE_TEMPLATES,
  INVASION_PHASE_LABELS,
  type InvasionIntensity,
} from '../../shared/config/StationInvasionConfig';
import {
  type ArsenalActionPayload,
  type CommunicationsActionPayload,
  type InfirmaryActionPayload,
  type InvasionActionPayload,
  type LaboratoryActionPayload,
  type MissionProgressionActionPayload,
  type OperationsActionPayload,
  type ReactorControlActionType,
  type SecuritySetSystemPayload,
} from '../../shared/protocol/GameProtocol';
import {
  createInitialInvasionSnapshot,
  createInitialMissionProgressionSnapshot,
  createInitialStationSystemsSnapshot,
  type OnlineInvasionSnapshot,
  type OnlineMissionProgressionSnapshot,
  type OnlinePlayerSnapshot,
  type OnlineStationSystemsSnapshot,
} from '../network/ColyseusClient';
import {
  type ArenaTelemetryState,
  type AuxiliarySkillSlotKey,
} from '../game/types/GameTypes';
import { AegisMissionsProgressionPanel } from './AegisMissionsProgressionPanel';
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
  readonly invasion?: OnlineInvasionSnapshot;
  readonly missionsProgression?: OnlineMissionProgressionSnapshot;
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
  readonly onExecuteInfirmaryAction?: (payload: InfirmaryActionPayload) => void;
  readonly onExecuteArsenalAction?: (payload: ArsenalActionPayload) => void;
  readonly onExecuteLaboratoryAction?: (
    payload: LaboratoryActionPayload
  ) => void;
  readonly onExecuteCommunicationsAction?: (
    payload: CommunicationsActionPayload
  ) => void;
  readonly onExecuteOperationsAction?: (
    payload: OperationsActionPayload
  ) => void;
  readonly onExecuteInvasionAction?: (payload: InvasionActionPayload) => void;
  readonly onExecuteMissionProgressionAction?: (
    payload: MissionProgressionActionPayload
  ) => void;
}

type WorkshopTabId = 'REPAIR' | 'SKILLS' | 'EVOLUTION' | 'CALIBRATION';
type SecurityTabId = 'DOORS' | 'CAMERAS' | 'TURRETS_ALARM' | 'LOGS';
type ArsenalTabId = 'LOADOUT' | 'PROFILES' | 'AMMO' | 'HOLO_SIM';
type LaboratoryTabId = 'SAMPLES' | 'RESEARCH_TREE' | 'COOP_PROJECTS' | 'HISTORY';
type CommunicationsTabId =
  | 'RADAR_SCAN'
  | 'ANOMALIES'
  | 'ALERTS_PINGS'
  | 'HISTORY';
type OperationsTabId =
  | 'TACTICAL_MAP'
  | 'FACILITIES_STATUS'
  | 'MISSIONS'
  | 'CREW_DIRECTIVES'
  | 'INVASION_DEFENSE'
  | 'MISSION_PROGRESSION';

interface SavedLoadoutProfileEntry {
  readonly weaponId: string;
  readonly meleeId?: string;
  readonly shieldId: string;
  readonly utilityId: string;
  readonly ammoType: string;
  readonly ammoReserve: number;
}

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
  invasion,
  missionsProgression,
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
  onExecuteInfirmaryAction,
  onExecuteArsenalAction,
  onExecuteLaboratoryAction,
  onExecuteCommunicationsAction,
  onExecuteOperationsAction,
  onExecuteInvasionAction,
  onExecuteMissionProgressionAction,
}) => {
  const [workshopTab, setWorkshopTab] = useState<WorkshopTabId>('REPAIR');
  const [securityTab, setSecurityTab] = useState<SecurityTabId>('DOORS');
  const [doorFilterKind, setDoorFilterKind] = useState<string>('ALL');
  const [arsenalTab, setArsenalTab] = useState<ArsenalTabId>('LOADOUT');
  const [labTab, setLabTab] = useState<LaboratoryTabId>('SAMPLES');
  const [labSampleCategoryFilter, setLabSampleCategoryFilter] = useState<
    'ALL' | LabSampleCategory
  >('ALL');
  const [labResearchCategoryFilter, setLabResearchCategoryFilter] = useState<
    'ALL' | ResearchCategory
  >('ALL');
  const [commsTab, setCommsTab] = useState<CommunicationsTabId>('RADAR_SCAN');
  const [opsTab, setOpsTab] = useState<OperationsTabId>('TACTICAL_MAP');
  const [opsMissionScopeFilter, setOpsMissionScopeFilter] = useState<
    'ALL' | 'INDIVIDUAL' | 'COOPERATIVE'
  >('ALL');
  const [holoSimState, setHoloSimState] = useState<{
    readonly droneHpById: Record<string, number>;
    readonly totalShotsFired: number;
    readonly totalVirtualDamage: number;
    readonly targetsReconstructed: number;
    readonly lastSimLog: string;
  }>(() => ({
    droneHpById: Object.fromEntries(
      ARSENAL_HOLO_TARGETS.map((d) => [d.id, d.virtualHp])
    ),
    totalShotsFired: 0,
    totalVirtualDamage: 0,
    targetsReconstructed: 0,
    lastSimLog:
      'Simulador holográfico en espera. Selecciona un dron para probar tu configuración sin daño real.',
  }));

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
  // MODAL E: TERMINAL CLÍNICA DE ENFERMERÍA (INFIRMARY_CONSOLE)
  // ==========================================================================
  if (activeTerminal === 'INFIRMARY_CONSOLE') {
    const localPlayerSnap = players.find((p) => p.sessionId === localSessionId);
    const safePilotMax = Math.max(1, pilotMaxHp);
    const safePilotCur = Math.min(safePilotMax, Math.max(0, pilotCurrentHp));
    const pilotHpPct = Math.round((safePilotCur / safePilotMax) * 100);
    const isPilotFullHp = safePilotCur >= safePilotMax;

    const medkitsCount = localPlayerSnap?.medkitsCount ?? 0;
    const activeMedicalPodId = localPlayerSnap?.activeMedicalPodId ?? null;
    const emergencyProtocolId =
      (localPlayerSnap?.emergencyProtocolId as MedicalEmergencyProtocolId) ||
      'STANDARD_TRIAGE';

    const inInfirmaryRoom = localPlayerSnap
      ? isPointInsideInfirmaryRoom(localPlayerSnap.x, localPlayerSnap.y)
      : true;
    const passiveHealRate =
      controlMode === 'PILOT' && inInfirmaryRoom
        ? STATION_INFIRMARY_CONFIG.roomPassiveHealHpPerSec
        : 0;
    const supportBonusRate =
      sys.supportLevel >= 3
        ? STATION_INFIRMARY_CONFIG.podSupportBoostHealHpPerSec
        : 0;
    const activePodRate = activeMedicalPodId
      ? STATION_INFIRMARY_CONFIG.podActiveHealHpPerSec + supportBonusRate
      : 0;
    const totalHealRatePerSec = passiveHealRate + activePodRate;

    const canAffordMedkit =
      economy.parts >= STATION_INFIRMARY_CONFIG.medkitPurchaseCost.parts &&
      economy.modules >= STATION_INFIRMARY_CONFIG.medkitPurchaseCost.modules;
    const canAffordClinicalSupply =
      economy.parts >=
        STATION_INFIRMARY_CONFIG.clinicalSupplyFullHealCost.parts &&
      economy.modules >=
        STATION_INFIRMARY_CONFIG.clinicalSupplyFullHealCost.modules;

    return (
      <section
        aria-modal="true"
        role="dialog"
        aria-label="Terminal Clínica de Enfermería Aegis-Hex"
        className="pointer-events-auto fixed top-10 sm:top-14 left-1/2 -translate-x-1/2 z-30 w-full max-w-4xl px-2.5 sm:px-4"
      >
        <SciFiPanel
          variant="modal"
          className="p-4 sm:p-6 max-h-[calc(100dvh-3.5rem)] overflow-y-auto touch-scroll-y"
        >
          {/* Cabecera */}
          <div className="flex items-start justify-between gap-3 pb-3.5 mb-3.5 border-b border-teal-500/25">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-emerald-500/15 border border-emerald-400/55">
                <UiIcon name="HEART" size={20} />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-bold text-teal-50">
                  Terminal Clínica de Enfermería · Aegis-Hex
                </h2>
                <p className="text-[11px] text-teal-200/70">
                  4 Cápsulas Médicas (MED-1..MED-4) · Curación Pasiva en Sala ·
                  Botiquines y Suministros · Protocolo de Recuperación Preparado
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-teal-900/40 transition-colors cursor-pointer"
              title="Cerrar Terminal de Enfermería [F / ESC]"
              aria-label="Cerrar Terminal de Enfermería"
            >
              <UiIcon name="CLOSE" size={16} />
            </button>
          </div>

          {/* Resumen de Salud del Piloto, Tasa de Curación y Recursos */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 p-3 rounded-xl bg-[#051518]/92 border border-emerald-500/35 text-xs mb-4">
            <div className="sm:col-span-2">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[10px] text-teal-200/75 uppercase tracking-wider font-bold">
                  Integridad Biológica del Piloto
                </span>
                <span className="font-mono-tabular font-bold text-emerald-300">
                  {safePilotCur} / {safePilotMax} HP ({pilotHpPct}%)
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-slate-950/90 border border-emerald-500/30 overflow-hidden mb-1.5">
                <div
                  className="h-full bg-gradient-to-r from-emerald-500 to-teal-300 transition-all duration-200"
                  style={{ width: `${pilotHpPct}%` }}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between text-[10px] font-mono-tabular text-teal-200/80">
                <span>
                  Tasa actual:{' '}
                  <strong className="text-emerald-300">
                    +{totalHealRatePerSec} HP/s
                  </strong>{' '}
                  (Sala +{passiveHealRate} · Cápsula +{activePodRate})
                </span>
                <span>
                  {activeMedicalPodId
                    ? `En cápsula ${activeMedicalPodId}`
                    : isPilotFullHp
                      ? 'Salud al 100%'
                      : 'Recuperación pasiva activa'}
                </span>
              </div>
            </div>

            <div className="p-2 rounded-lg bg-[#041013] border border-teal-500/20 flex flex-col justify-center">
              <span className="block text-[10px] text-teal-200/65">
                Recursos Clínicos
              </span>
              <div className="flex items-center gap-2 font-mono-tabular font-bold mt-0.5">
                <span className="text-amber-300">{economy.parts} Pzs</span>
                <span className="text-teal-700">·</span>
                <span className="text-teal-200">{economy.modules} Mód</span>
              </div>
            </div>

            <div className="p-2 rounded-lg bg-[#041013] border border-emerald-500/25 flex flex-col justify-center">
              <span className="block text-[10px] text-teal-200/65">
                Botiquines Portátiles
              </span>
              <span className="font-mono-tabular font-bold text-emerald-300 mt-0.5">
                {medkitsCount} / {STATION_INFIRMARY_CONFIG.maxPersonalMedkits}{' '}
                disponibles
              </span>
            </div>
          </div>

          {/* 1. Las 4 Cápsulas Médicas (MED-1 a MED-4) con Ocupación Exclusiva Autoritativa */}
          <div className="mb-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-teal-200">
                1. Cápsulas Médicas de Bio-Regeneración (MED-1 a MED-4)
              </h3>
              <span className="text-[11px] font-mono-tabular text-emerald-300">
                Curación en cápsula: +
                {STATION_INFIRMARY_CONFIG.podActiveHealHpPerSec} HP/s
                {sys.supportLevel >= 3
                  ? ` (+${STATION_INFIRMARY_CONFIG.podSupportBoostHealHpPerSec} HP/s bonus Soporte Nv.${sys.supportLevel})`
                  : ' (Soporte Nv.3+ añade +6 HP/s)'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {STATION_MEDICAL_PODS.map((pod) => {
                const podSnap = sys.medicalPodsById?.[pod.id];
                const podStatus = podSnap?.status ?? 'AVAILABLE';
                const occupantId = podSnap?.occupantSessionId ?? null;
                const isOccupiedByMe =
                  occupantId !== null && occupantId === localSessionId;
                const occupantPlayer = occupantId
                  ? players.find((p) => p.sessionId === occupantId)
                  : undefined;

                const statusBadge =
                  podStatus === 'OCCUPIED'
                    ? isOccupiedByMe
                      ? 'OCUPADA POR TI'
                      : `OCUPADA (${occupantPlayer?.name ?? 'Aliado'})`
                    : podStatus === 'OUT_OF_SERVICE'
                      ? 'FUERA DE SERVICIO'
                      : 'DISPONIBLE';

                const statusClass =
                  podStatus === 'OCCUPIED'
                    ? isOccupiedByMe
                      ? 'bg-cyan-500/25 border-cyan-400 text-cyan-200'
                      : 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                    : podStatus === 'OUT_OF_SERVICE'
                      ? 'bg-rose-950/75 border-rose-500/60 text-rose-200'
                      : 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200';

                return (
                  <div
                    key={pod.id}
                    className={`p-3 rounded-xl border flex flex-col justify-between gap-2.5 ${
                      isOccupiedByMe
                        ? 'bg-[#07262a]/95 border-cyan-400/80 ring-1 ring-cyan-400/35'
                        : 'bg-[#051518]/90 border-teal-500/25'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-xs font-bold text-teal-50">
                          {pod.code} · {pod.name}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-mono-tabular font-bold ${statusClass}`}
                        >
                          {statusBadge}
                        </span>
                      </div>
                      <p className="text-[11px] text-teal-200/75">
                        {pod.sectorLabel} · Coordenadas ({pod.x}, {pod.y}) ·
                        Ocupación exclusiva validada por el servidor. Puedes
                        abandonar la cápsula en cualquier momento.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-teal-500/15">
                      {isOccupiedByMe ? (
                        <SciFiButton
                          size="sm"
                          tone="amber"
                          disabled={!onExecuteInfirmaryAction}
                          onClick={() =>
                            onExecuteInfirmaryAction?.({ action: 'LEAVE_POD' })
                          }
                          className="flex-1"
                        >
                          <span>Abandonar Cápsula Ahora</span>
                        </SciFiButton>
                      ) : (
                        <SciFiButton
                          size="sm"
                          tone="mint"
                          disabled={
                            podStatus !== 'AVAILABLE' ||
                            controlMode !== 'PILOT' ||
                            !onExecuteInfirmaryAction
                          }
                          onClick={() =>
                            onExecuteInfirmaryAction?.({
                              action: 'ENTER_POD',
                              podId: pod.id as MedicalPodId,
                            })
                          }
                          className="flex-1"
                        >
                          <span>
                            {podStatus === 'OCCUPIED'
                              ? 'Cápsula Ocupada'
                              : podStatus === 'OUT_OF_SERVICE'
                                ? 'Fuera de Servicio'
                                : `Ingresar a ${pod.code}`}
                          </span>
                        </SciFiButton>
                      )}

                      <button
                        type="button"
                        disabled={
                          podStatus === 'OCCUPIED' || !onExecuteInfirmaryAction
                        }
                        onClick={() =>
                          onExecuteInfirmaryAction?.({
                            action: 'SET_POD_SERVICE',
                            podId: pod.id as MedicalPodId,
                            podInService: podStatus === 'OUT_OF_SERVICE',
                          })
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-[#041013] border border-teal-500/30 text-[10px] font-mono-tabular text-teal-200 hover:border-teal-400 disabled:opacity-40 cursor-pointer"
                        title="Alternar estado de mantenimiento de la cápsula"
                      >
                        {podStatus === 'OUT_OF_SERVICE'
                          ? 'Reactivar'
                          : 'Mantenimiento'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 2. Botiquines Portátiles y Suministros Clínicos Inmediatos */}
          <div className="mb-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-teal-200 mb-2">
              2. Botiquines Portátiles y Suministros Médicos (Economía Existente)
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {/* Adquirir Botiquín */}
              <div className="p-3 rounded-xl bg-[#051518]/92 border border-teal-500/30 flex flex-col justify-between gap-2.5">
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="text-xs font-bold text-teal-50">
                      Fabricar Botiquín
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-teal-500/20 text-[10px] font-mono-tabular font-bold text-teal-200">
                      {STATION_INFIRMARY_CONFIG.medkitPurchaseCost.parts} Pzs +{' '}
                      {STATION_INFIRMARY_CONFIG.medkitPurchaseCost.modules} Mód
                    </span>
                  </div>
                  <p className="text-[11px] text-teal-200/75">
                    Añade 1 botiquín portátil a tu inventario personal (máx.{' '}
                    {STATION_INFIRMARY_CONFIG.maxPersonalMedkits}). Cada
                    botiquín restaura +
                    {STATION_INFIRMARY_CONFIG.medkitHealAmountHp} HP al usarlo.
                  </p>
                </div>
                <SciFiButton
                  size="sm"
                  tone="mint"
                  disabled={
                    medkitsCount >=
                      STATION_INFIRMARY_CONFIG.maxPersonalMedkits ||
                    !canAffordMedkit ||
                    !onExecuteInfirmaryAction
                  }
                  onClick={() =>
                    onExecuteInfirmaryAction?.({ action: 'BUY_MEDKIT' })
                  }
                  className="w-full"
                >
                  <span>
                    {medkitsCount >= STATION_INFIRMARY_CONFIG.maxPersonalMedkits
                      ? 'Reserva Llena (3/3)'
                      : !canAffordMedkit
                        ? 'Recursos Insuficientes'
                        : 'Adquirir Botiquín (+1)'}
                  </span>
                </SciFiButton>
              </div>

              {/* Aplicar Botiquín */}
              <div className="p-3 rounded-xl bg-[#051518]/92 border border-emerald-500/35 flex flex-col justify-between gap-2.5">
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="text-xs font-bold text-emerald-200">
                      Usar Botiquín Portátil
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-[10px] font-mono-tabular font-bold text-emerald-300">
                      +{STATION_INFIRMARY_CONFIG.medkitHealAmountHp} HP
                    </span>
                  </div>
                  <p className="text-[11px] text-teal-200/75">
                    Consume 1 botiquín de tu inventario ({medkitsCount}/
                    {STATION_INFIRMARY_CONFIG.maxPersonalMedkits}) para
                    restaurar salud inmediata del piloto.
                  </p>
                </div>
                <SciFiButton
                  size="sm"
                  tone="mint"
                  disabled={
                    medkitsCount <= 0 ||
                    isPilotFullHp ||
                    !onExecuteInfirmaryAction
                  }
                  onClick={() =>
                    onExecuteInfirmaryAction?.({ action: 'USE_MEDKIT' })
                  }
                  className="w-full"
                >
                  <span>
                    {isPilotFullHp
                      ? 'Salud al 100%'
                      : medkitsCount <= 0
                        ? 'Sin Botiquines (0/3)'
                        : `Usar Botiquín (+${STATION_INFIRMARY_CONFIG.medkitHealAmountHp} HP)`}
                  </span>
                </SciFiButton>
              </div>

              {/* Suministro Clínico Inmediato */}
              <div className="p-3 rounded-xl bg-[#051518]/92 border border-cyan-500/35 flex flex-col justify-between gap-2.5">
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <span className="text-xs font-bold text-cyan-200">
                      Suministro Clínico 100%
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-[10px] font-mono-tabular font-bold text-cyan-200">
                      {STATION_INFIRMARY_CONFIG.clinicalSupplyFullHealCost.parts}{' '}
                      Pzs +{' '}
                      {
                        STATION_INFIRMARY_CONFIG.clinicalSupplyFullHealCost
                          .modules
                      }{' '}
                      Mód
                    </span>
                  </div>
                  <p className="text-[11px] text-teal-200/75">
                    Tratamiento clínico directo en Enfermería que restaura el{' '}
                    <strong>100% de la salud del piloto</strong> al instante.
                  </p>
                </div>
                <SciFiButton
                  size="sm"
                  tone="mint"
                  disabled={
                    isPilotFullHp ||
                    !canAffordClinicalSupply ||
                    !onExecuteInfirmaryAction
                  }
                  onClick={() =>
                    onExecuteInfirmaryAction?.({
                      action: 'APPLY_CLINICAL_SUPPLY',
                    })
                  }
                  className="w-full"
                >
                  <span>
                    {isPilotFullHp
                      ? 'Salud al 100%'
                      : !canAffordClinicalSupply
                        ? 'Recursos Insuficientes'
                        : 'Aplicar Tratamiento (100% HP)'}
                  </span>
                </SciFiButton>
              </div>
            </div>
          </div>

          {/* 3. Protocolo de Recuperación Médica de Emergencia (Preparado para futuras etapas) */}
          <div className="mb-3 p-3 rounded-xl bg-[#051518]/92 border border-sky-400/40">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-sky-200">
                  3. Protocolo de Recuperación Médica de Emergencia
                </h3>
                <p className="text-[11px] text-teal-200/75">
                  Configuración almacenada en el servidor para futuros eventos
                  de caída del piloto a pie. No modifica el sistema actual de
                  respawn de naves en combate espacial.
                </p>
              </div>
              <span className="px-2 py-0.5 rounded bg-sky-500/20 border border-sky-400/50 text-[10px] font-mono-tabular font-bold text-sky-200">
                INFRAESTRUCTURA PREPARADA · RESPAWN DE NAVE INTACTO
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {MEDICAL_EMERGENCY_PROTOCOLS.map((proto) => {
                const isSelected = proto.id === emergencyProtocolId;
                return (
                  <div
                    key={proto.id}
                    className={`p-2.5 rounded-lg border flex flex-col justify-between gap-2 ${
                      isSelected
                        ? 'bg-[#072128] border-sky-400 text-sky-100'
                        : 'bg-[#041013] border-teal-500/25 text-teal-200/80'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between text-[10px] font-mono-tabular mb-0.5">
                        <span className="font-bold text-sky-300">
                          {proto.code}
                        </span>
                        <span className="text-amber-200/90">
                          {proto.subtitle}
                        </span>
                      </div>
                      <h4 className="text-xs font-bold text-teal-50 mb-1">
                        {proto.name}
                      </h4>
                      <p className="text-[11px] text-teal-200/75">
                        {proto.description}
                      </p>
                    </div>
                    <SciFiButton
                      size="sm"
                      tone={isSelected ? 'mint' : 'amber'}
                      disabled={isSelected || !onExecuteInfirmaryAction}
                      onClick={() =>
                        onExecuteInfirmaryAction?.({
                          action: 'SET_EMERGENCY_PROTOCOL',
                          emergencyProtocolId: proto.id,
                        })
                      }
                      className="w-full"
                    >
                      <span>
                        {isSelected
                          ? 'Protocolo Vinculado'
                          : `Vincular ${proto.code}`}
                      </span>
                    </SciFiButton>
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
              Enfermería Aegis-Hex · Ocupación exclusiva de cápsulas sincronizada
              en tiempo real por Colyseus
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
  // MODAL F: TERMINAL TÁCTICA DEL ARSENAL (ARSENAL_CONSOLE — ETAPA 4.3 + 5.1)
  // ==========================================================================
  if (activeTerminal === 'ARSENAL_CONSOLE') {
    const localPlayerSnap = players.find((p) => p.sessionId === localSessionId);
    const unlockedIds = new Set<string>(
      localPlayerSnap?.unlockedPilotEquipmentIds?.length
        ? localPlayerSnap.unlockedPilotEquipmentIds
        : DEFAULT_UNLOCKED_PILOT_EQUIPMENT_IDS
    );

    const equippedWeaponId = localPlayerSnap?.equippedWeaponId ?? 'PULSE_CARBINE';
    const equippedMeleeId =
      localPlayerSnap?.equippedMeleeId !== undefined
        ? localPlayerSnap.equippedMeleeId
        : 'ENERGY_SWORD';
    const equippedShieldId =
      localPlayerSnap?.equippedShieldId || 'AEGIS_KINETIC_VEST';
    const equippedUtilityId =
      localPlayerSnap?.equippedUtilityId || 'TACTICAL_SCANNER';
    const configuredAmmoType =
      (localPlayerSnap?.configuredAmmoType as PilotAmmoTypeId) ||
      'STANDARD_CELL';
    const configuredAmmoReserve =
      localPlayerSnap?.configuredAmmoReserve ?? 120;
    const pilotMagAmmo = localPlayerSnap?.pilotMagAmmo ?? 24;
    const activePilotWeaponSlot =
      localPlayerSnap?.activePilotWeaponSlot ?? 'SLOT_1';
    const activeLoadoutSlotId =
      (localPlayerSnap?.activeLoadoutSlotId as PilotLoadoutProfileSlotId) ||
      'ALPHA';

    const savedProfiles: Partial<
      Record<PilotLoadoutProfileSlotId, SavedLoadoutProfileEntry>
    > = localPlayerSnap?.savedLoadoutProfiles ?? {};

    const activeWeaponSpec = equippedWeaponId
      ? findPilotEquipmentById(equippedWeaponId)
      : undefined;
    const activeFirearmCombatSpec = getPilotFirearmSpecById(equippedWeaponId);
    const activeMeleeSpec = equippedMeleeId
      ? findPilotEquipmentById(equippedMeleeId)
      : undefined;
    const activeShieldSpec =
      findPilotEquipmentById(equippedShieldId) ?? PILOT_SHIELDS_CATALOG[0];
    const activeUtilitySpec =
      findPilotEquipmentById(equippedUtilityId) ?? PILOT_UTILITIES_CATALOG[0];
    const activeAmmoSpec =
      findPilotAmmoTypeById(configuredAmmoType) ?? PILOT_AMMO_TYPES_CATALOG[0];

    const canAffordAmmoRefill =
      economy.parts >= PILOT_MOVEMENT_COMBAT_CONFIG.ammoRefillCost.parts &&
      economy.modules >= PILOT_MOVEMENT_COMBAT_CONFIG.ammoRefillCost.modules;

    const fireSimulatedPulseAtHoloTarget = (
      targetId: string,
      burstCount = 1
    ) => {
      const targetSpec = ARSENAL_HOLO_TARGETS.find((t) => t.id === targetId);
      if (!targetSpec) return;

      const basePulseDamage =
        activeWeaponSpec?.holoSimStats.theoreticalDamage || 18;
      const ammoMultiplier = activeAmmoSpec.holoVelocityFactor || 1.0;
      const singlePulseDmg = Math.max(
        1,
        Math.round(basePulseDamage * ammoMultiplier)
      );
      const totalBurstDmg = singlePulseDmg * burstCount;

      setHoloSimState((prev) => {
        const currentHp =
          prev.droneHpById[targetId] ?? targetSpec.virtualHp;
        let nextHp = currentHp - totalBurstDmg;
        let reconstructedDelta = 0;
        if (nextHp <= 0) {
          reconstructedDelta = 1;
          nextHp = targetSpec.virtualHp;
        }
        return {
          droneHpById: {
            ...prev.droneHpById,
            [targetId]: nextHp,
          },
          totalShotsFired: prev.totalShotsFired + burstCount,
          totalVirtualDamage: prev.totalVirtualDamage + totalBurstDmg,
          targetsReconstructed:
            prev.targetsReconstructed + reconstructedDelta,
          lastSimLog:
            reconstructedDelta > 0
              ? `[SIMULADOR] ${targetSpec.name} recibió ${totalBurstDmg} DMG con ${activeWeaponSpec?.name ?? 'Desarmado'} (${activeAmmoSpec.code}) y reconstruyó su escudo (${targetSpec.virtualHp} HP).`
              : `[SIMULADOR] Impacto en ${targetSpec.name}: -${totalBurstDmg} HP con ${activeWeaponSpec?.name ?? 'Desarmado'} (${activeAmmoSpec.code}).`,
        };
      });
    };

    const resetHoloTargets = () => {
      setHoloSimState({
        droneHpById: Object.fromEntries(
          ARSENAL_HOLO_TARGETS.map((d) => [d.id, d.virtualHp])
        ),
        totalShotsFired: 0,
        totalVirtualDamage: 0,
        targetsReconstructed: 0,
        lastSimLog:
          'Blancos holográficos reiniciados al 100% de escudo.',
      });
    };

    return (
      <section
        aria-modal="true"
        role="dialog"
        aria-label="Terminal Táctica del Arsenal Aegis-Hex"
        className="pointer-events-auto fixed top-10 sm:top-14 left-1/2 -translate-x-1/2 z-30 w-full max-w-5xl px-2.5 sm:px-4"
      >
        <SciFiPanel
          variant="modal"
          className="p-4 sm:p-6 max-h-[calc(100dvh-3.5rem)] overflow-y-auto touch-scroll-y"
        >
          {/* Cabecera */}
          <div className="flex items-start justify-between gap-3 pb-3.5 mb-3.5 border-b border-teal-500/25">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-orange-500/15 border border-orange-400/55">
                <UiIcon name="BOLT" size={20} />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-bold text-teal-50">
                  Terminal Táctica del Arsenal · Combate Terrestre de Pilotos
                </h2>
                <p className="text-[11px] text-teal-200/70">
                  Ranura 1: Armas de Fuego [1] · Ranura 2: Armas Cuerpo a Cuerpo [2] ·
                  Combate Desarmado [3] · Munición Real · Perfiles Alfa/Beta/Gamma
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-teal-900/40 transition-colors cursor-pointer"
              title="Cerrar Terminal del Arsenal [F / ESC]"
              aria-label="Cerrar Terminal del Arsenal"
            >
              <UiIcon name="CLOSE" size={16} />
            </button>
          </div>

          {/* Barra de Equipamiento Activo del Piloto (Ranura 1, Ranura 2, Escudo, Munición, Recursos) */}
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 p-3 rounded-xl bg-[#051518]/92 border border-teal-500/25 text-xs mb-3.5">
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Perfil / Ranura Activa
              </span>
              <span className="font-mono-tabular font-bold text-orange-300">
                {activeLoadoutSlotId} · [{activePilotWeaponSlot === 'SLOT_1' ? '1 FUEGO' : activePilotWeaponSlot === 'SLOT_2' ? '2 MELEE' : '3 PUÑOS'}]
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Ranura 1 · Arma de Fuego [1]
              </span>
              <span className="font-mono-tabular font-bold text-teal-100">
                {activeWeaponSpec ? activeWeaponSpec.name : 'Vacía (Desarmado)'}
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Ranura 2 · Cuerpo a Cuerpo [2]
              </span>
              <span className="font-mono-tabular font-bold text-cyan-200">
                {activeMeleeSpec ? activeMeleeSpec.name : 'Vacía (Desarmado)'}
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Escudo / Utilidad
              </span>
              <span className="font-mono-tabular font-bold text-sky-200">
                {activeShieldSpec.code} · {activeUtilitySpec.code}
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Cargador / Reserva
              </span>
              <span className="font-mono-tabular font-bold text-emerald-300">
                {pilotMagAmmo}/{activeFirearmCombatSpec?.magazineSize ?? 0} · {configuredAmmoReserve} ({activeAmmoSpec.code})
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Recursos Disponibles
              </span>
              <span className="font-mono-tabular font-bold text-amber-300">
                {economy.parts} Pzs · {economy.modules} Mód
              </span>
            </div>
          </div>

          {/* Pestañas del Arsenal */}
          <div
            role="tablist"
            aria-label="Secciones de la Terminal del Arsenal"
            className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4"
          >
            {(
              [
                { id: 'LOADOUT', label: '1. Armas Fuego [1] y Melee [2]' },
                { id: 'PROFILES', label: '2. Perfiles (Alfa/Beta/Gamma)' },
                { id: 'AMMO', label: '3. Munición y Recarga' },
                { id: 'HOLO_SIM', label: '4. Blancos de Entrenamiento' },
              ] as const
            ).map((tab) => {
              const active = arsenalTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setArsenalTab(tab.id)}
                  className={`px-3 py-2 rounded-xl text-xs font-mono-tabular font-bold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-orange-500/20 border-orange-400 text-orange-200 shadow'
                      : 'bg-[#041013]/90 border-teal-500/25 text-teal-200/75 hover:border-teal-400/50'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* PESTAÑA 1: EQUIPAMIENTO POR CATEGORÍAS (ARMAS DE FUEGO, ARMAS MELEE, ESCUDOS, UTILIDADES) */}
          {arsenalTab === 'LOADOUT' && (
            <div className="space-y-4 mb-4">
              {/* RANURA 1: ARMAS DE FUEGO */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-orange-200">
                    Ranura 1 [Tecla 1] · Armas de Fuego Personales (3 Modelos)
                  </h3>
                  <button
                    type="button"
                    disabled={!equippedWeaponId || !onExecuteArsenalAction}
                    onClick={() =>
                      onExecuteArsenalAction?.({
                        action: 'UNEQUIP_SLOT',
                        unequipSlot: 'SLOT_1',
                      })
                    }
                    className="px-2.5 py-1 rounded-lg bg-[#041013] border border-amber-400/40 text-[10px] font-mono-tabular font-bold text-amber-200 hover:border-amber-300 disabled:opacity-40 cursor-pointer"
                  >
                    {equippedWeaponId
                      ? 'Desequipar Ranura 1 (Usar Combate Desarmado)'
                      : 'Ranura 1 Vacía (Combate Desarmado Activo)'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {PILOT_WEAPONS_CATALOG.map((item) => {
                    const isUnlocked = unlockedIds.has(item.id);
                    const isEquipped = equippedWeaponId === item.id;
                    const canAfford =
                      economy.parts >= item.unlockCost.parts &&
                      economy.modules >= item.unlockCost.modules;
                    const firearmSpec = getPilotFirearmSpecById(item.id);

                    return (
                      <div
                        key={item.id}
                        className={`p-3 rounded-xl border flex flex-col justify-between gap-2.5 ${
                          isEquipped
                            ? 'bg-[#082226]/95 border-orange-400/80 ring-1 ring-orange-400/35'
                            : isUnlocked
                              ? 'bg-[#051518]/90 border-teal-500/35'
                              : 'bg-[#041013]/90 border-slate-700/60'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-1 mb-1">
                            <span className="text-[10px] font-mono-tabular font-bold text-orange-300">
                              {item.code} · RANURA 1
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-mono-tabular font-bold ${
                                isEquipped
                                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/50'
                                  : isUnlocked
                                    ? 'bg-sky-500/20 text-sky-200 border border-sky-400/40'
                                    : 'bg-amber-500/15 text-amber-200 border border-amber-400/40'
                              }`}
                            >
                              {isEquipped
                                ? 'EQUIPADA [1]'
                                : isUnlocked
                                  ? 'DESBLOQUEADA'
                                  : `${item.unlockCost.parts} Pzs + ${item.unlockCost.modules} Mód`}
                            </span>
                          </div>

                          <h4 className="text-xs font-bold text-teal-50 mb-0.5">
                            {item.name}
                          </h4>
                          <span className="block text-[10px] text-amber-200/80 mb-1">
                            {item.subtitle}
                          </span>
                          <p className="text-[11px] text-teal-200/75 mb-2">
                            {item.description}
                          </p>

                          {firearmSpec && (
                            <div className="p-2 rounded bg-[#041013] border border-teal-500/20 text-[10px] font-mono-tabular text-teal-200/90 space-y-0.5">
                              <div className="flex justify-between">
                                <span>Daño / Disparo:</span>
                                <span className="font-bold text-orange-200">
                                  {firearmSpec.projectilesPerShot > 1
                                    ? `${firearmSpec.baseDamagePerPellet}×${firearmSpec.projectilesPerShot} (${firearmSpec.baseDamagePerPellet * firearmSpec.projectilesPerShot} DMG)`
                                    : `${firearmSpec.baseDamagePerPellet} DMG`}
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span>Cadencia / Alcance:</span>
                                <span className="text-sky-200">
                                  {(1000 / firearmSpec.cooldownMs).toFixed(1)}/s · {firearmSpec.rangePx} px
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span>Cargador / Recarga:</span>
                                <span className="text-emerald-300">
                                  {firearmSpec.magazineSize} disparos · {(firearmSpec.reloadTimeMs / 1000).toFixed(2)}s
                                </span>
                              </div>
                            </div>
                          )}
                        </div>

                        {isUnlocked ? (
                          <SciFiButton
                            size="sm"
                            tone={isEquipped ? 'mint' : 'amber'}
                            disabled={isEquipped || !onExecuteArsenalAction}
                            onClick={() =>
                              onExecuteArsenalAction?.({
                                action: 'EQUIP_ITEM',
                                itemId: item.id as PilotEquipmentItemId,
                              })
                            }
                            className="w-full"
                          >
                            <span>
                              {isEquipped ? 'Equipada en Ranura 1' : 'Equipar en Ranura 1'}
                            </span>
                          </SciFiButton>
                        ) : (
                          <SciFiButton
                            size="sm"
                            tone="mint"
                            disabled={!canAfford || !onExecuteArsenalAction}
                            onClick={() =>
                              onExecuteArsenalAction?.({
                                action: 'UNLOCK_EQUIPMENT',
                                itemId: item.id as PilotEquipmentItemId,
                              })
                            }
                            className="w-full"
                          >
                            <span>
                              {canAfford
                                ? `Desbloquear (${item.unlockCost.parts} Pzs + ${item.unlockCost.modules} Mód)`
                                : 'Recursos Insuficientes'}
                            </span>
                          </SciFiButton>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* RANURA 2: 5 ARMAS CUERPO A CUERPO */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-200">
                    Ranura 2 [Tecla 2] · Armas Cuerpo a Cuerpo del Piloto (5 Modelos)
                  </h3>
                  <button
                    type="button"
                    disabled={!equippedMeleeId || !onExecuteArsenalAction}
                    onClick={() =>
                      onExecuteArsenalAction?.({
                        action: 'UNEQUIP_SLOT',
                        unequipSlot: 'SLOT_2',
                      })
                    }
                    className="px-2.5 py-1 rounded-lg bg-[#041013] border border-cyan-400/40 text-[10px] font-mono-tabular font-bold text-cyan-200 hover:border-cyan-300 disabled:opacity-40 cursor-pointer"
                  >
                    {equippedMeleeId
                      ? 'Desequipar Ranura 2 (Usar Combate Desarmado)'
                      : 'Ranura 2 Vacía (Combate Desarmado Activo)'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                  {PILOT_MELEE_EQUIPMENT_CATALOG.map((item) => {
                    const isUnlocked = unlockedIds.has(item.id);
                    const isEquipped = equippedMeleeId === item.id;
                    const canAfford =
                      economy.parts >= item.unlockCost.parts &&
                      economy.modules >= item.unlockCost.modules;
                    const meleeSpec = getPilotMeleeWeaponSpecById(item.id);

                    return (
                      <div
                        key={item.id}
                        className={`p-3 rounded-xl border flex flex-col justify-between gap-2.5 ${
                          isEquipped
                            ? 'bg-[#072429]/95 border-cyan-400/85 ring-1 ring-cyan-400/35'
                            : isUnlocked
                              ? 'bg-[#051518]/90 border-teal-500/35'
                              : 'bg-[#041013]/90 border-slate-700/60'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-1 mb-1">
                            <span className="text-[10px] font-mono-tabular font-bold text-cyan-300">
                              {item.code}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-mono-tabular font-bold ${
                                isEquipped
                                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/50'
                                  : isUnlocked
                                    ? 'bg-sky-500/20 text-sky-200 border border-sky-400/40'
                                    : 'bg-amber-500/15 text-amber-200 border border-amber-400/40'
                              }`}
                            >
                              {isEquipped
                                ? 'EQUIPADA [2]'
                                : isUnlocked
                                  ? 'LISTA'
                                  : `${item.unlockCost.parts}P+${item.unlockCost.modules}M`}
                            </span>
                          </div>

                          <h4 className="text-xs font-bold text-teal-50 mb-0.5">
                            {item.name}
                          </h4>
                          <span className="block text-[10px] text-amber-200/80 mb-1">
                            {item.subtitle}
                          </span>
                          <p className="text-[10px] text-teal-200/75 mb-2">
                            {item.description}
                          </p>

                          {meleeSpec && (
                            <div className="p-2 rounded bg-[#041013] border border-teal-500/20 text-[10px] font-mono-tabular text-teal-200/90 space-y-0.5">
                              <div className="flex justify-between">
                                <span>Ligero / Pesado:</span>
                                <span className="font-bold text-cyan-200">
                                  {meleeSpec.lightDamage} / {meleeSpec.heavyDamage} DMG
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span>Alcance / Cadencia:</span>
                                <span className="text-sky-200">
                                  {meleeSpec.reachPx} px · {meleeSpec.lightCooldownMs}ms
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span>Energía L/P:</span>
                                <span className="text-amber-200">
                                  -{meleeSpec.lightStaminaCost} / -{meleeSpec.heavyStaminaCost} EN
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span>Defensa / Parry:</span>
                                <span className="text-emerald-300">
                                  Bloq -{Math.round(meleeSpec.blockDamageReductionPct * 100)}% · +{meleeSpec.parryWindowBonusMs}ms
                                </span>
                              </div>
                            </div>
                          )}
                        </div>

                        {isUnlocked ? (
                          <SciFiButton
                            size="sm"
                            tone={isEquipped ? 'mint' : 'amber'}
                            disabled={isEquipped || !onExecuteArsenalAction}
                            onClick={() =>
                              onExecuteArsenalAction?.({
                                action: 'EQUIP_ITEM',
                                itemId: item.id as PilotEquipmentItemId,
                              })
                            }
                            className="w-full"
                          >
                            <span>
                              {isEquipped ? 'En Ranura 2' : 'Equipar [2]'}
                            </span>
                          </SciFiButton>
                        ) : (
                          <SciFiButton
                            size="sm"
                            tone="mint"
                            disabled={!canAfford || !onExecuteArsenalAction}
                            onClick={() =>
                              onExecuteArsenalAction?.({
                                action: 'UNLOCK_EQUIPMENT',
                                itemId: item.id as PilotEquipmentItemId,
                              })
                            }
                            className="w-full"
                          >
                            <span>
                              {canAfford
                                ? `Desbloquear (${item.unlockCost.parts}P+${item.unlockCost.modules}M)`
                                : 'Sin Recursos'}
                            </span>
                          </SciFiButton>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* CATEGORÍAS C y D: ESCUDOS Y UTILIDADES */}
              {(
                [
                  {
                    categoryTitle: 'Blindaje y Escudos Personales del Piloto',
                    items: PILOT_SHIELDS_CATALOG,
                    equippedId: equippedShieldId,
                  },
                  {
                    categoryTitle: 'Utilidades Tácticas del Piloto',
                    items: PILOT_UTILITIES_CATALOG,
                    equippedId: equippedUtilityId,
                  },
                ] as const
              ).map((group) => (
                <div key={group.categoryTitle}>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-orange-200 mb-2">
                    {group.categoryTitle}
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {group.items.map((item) => {
                      const isUnlocked = unlockedIds.has(item.id);
                      const isEquipped = group.equippedId === item.id;
                      const canAfford =
                        economy.parts >= item.unlockCost.parts &&
                        economy.modules >= item.unlockCost.modules;

                      return (
                        <div
                          key={item.id}
                          className={`p-3 rounded-xl border flex flex-col justify-between gap-2.5 ${
                            isEquipped
                              ? 'bg-[#082226]/95 border-orange-400/80 ring-1 ring-orange-400/35'
                              : isUnlocked
                                ? 'bg-[#051518]/90 border-teal-500/35'
                                : 'bg-[#041013]/90 border-slate-700/60'
                          }`}
                        >
                          <div>
                            <div className="flex items-center justify-between gap-1 mb-1">
                              <span className="text-[10px] font-mono-tabular font-bold text-orange-300">
                                {item.code}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-mono-tabular font-bold ${
                                  isEquipped
                                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/50'
                                    : isUnlocked
                                      ? 'bg-sky-500/20 text-sky-200 border border-sky-400/40'
                                      : 'bg-amber-500/15 text-amber-200 border border-amber-400/40'
                                }`}
                              >
                                {isEquipped
                                  ? 'EQUIPADO'
                                  : isUnlocked
                                    ? 'DESBLOQUEADO'
                                    : `${item.unlockCost.parts} Pzs + ${item.unlockCost.modules} Mód`}
                              </span>
                            </div>

                            <h4 className="text-xs font-bold text-teal-50 mb-0.5">
                              {item.name}
                            </h4>
                            <span className="block text-[10px] text-amber-200/80 mb-1">
                              {item.subtitle}
                            </span>
                            <p className="text-[11px] text-teal-200/75 mb-2">
                              {item.description}
                            </p>

                            <div className="p-2 rounded bg-[#041013] border border-teal-500/20 text-[10px] font-mono-tabular text-teal-200/85 space-y-0.5">
                              <div>{item.holoSimStats.utilityMetricLabel}</div>
                            </div>
                          </div>

                          {isUnlocked ? (
                            <SciFiButton
                              size="sm"
                              tone={isEquipped ? 'mint' : 'amber'}
                              disabled={isEquipped || !onExecuteArsenalAction}
                              onClick={() =>
                                onExecuteArsenalAction?.({
                                  action: 'EQUIP_ITEM',
                                  itemId: item.id as PilotEquipmentItemId,
                                })
                              }
                              className="w-full"
                            >
                              <span>
                                {isEquipped ? 'Equipado en Perfil' : 'Equipar'}
                              </span>
                            </SciFiButton>
                          ) : (
                            <SciFiButton
                              size="sm"
                              tone="mint"
                              disabled={!canAfford || !onExecuteArsenalAction}
                              onClick={() =>
                                onExecuteArsenalAction?.({
                                  action: 'UNLOCK_EQUIPMENT',
                                  itemId: item.id as PilotEquipmentItemId,
                                })
                              }
                              className="w-full"
                            >
                              <span>
                                {canAfford
                                  ? `Desbloquear (${item.unlockCost.parts} Pzs + ${item.unlockCost.modules} Mód)`
                                  : 'Recursos Insuficientes'}
                              </span>
                            </SciFiButton>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* PESTAÑA 2: PERFILES DE EQUIPAMIENTO GUARDABLES Y CARGABLES */}
          {arsenalTab === 'PROFILES' && (
            <div className="space-y-3 mb-4">
              <div className="p-3 rounded-xl bg-[#051518]/90 border border-teal-500/25 text-xs text-teal-100">
                Guarda tu combinación completa de Ranura 1 (Arma de Fuego),
                Ranura 2 (Arma Cuerpo a Cuerpo), Escudo, Utilidad y Munición en
                cualquiera de las 3 ranuras personales del piloto (Alfa, Beta o
                Gamma) y cárgala cuando quieras con validación autoritativa.
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {PILOT_LOADOUT_PROFILE_SLOTS.map((slot) => {
                  const isCurrentSlot = activeLoadoutSlotId === slot.id;
                  const savedEntry = savedProfiles[slot.id];
                  const savedWeapon = savedEntry
                    ? findPilotEquipmentById(savedEntry.weaponId)
                    : undefined;
                  const savedMelee = savedEntry?.meleeId
                    ? findPilotEquipmentById(savedEntry.meleeId)
                    : undefined;
                  const savedShield = savedEntry
                    ? findPilotEquipmentById(savedEntry.shieldId)
                    : undefined;
                  const savedUtility = savedEntry
                    ? findPilotEquipmentById(savedEntry.utilityId)
                    : undefined;
                  const savedAmmo = savedEntry
                    ? findPilotAmmoTypeById(savedEntry.ammoType)
                    : undefined;

                  return (
                    <div
                      key={slot.id}
                      className={`p-3.5 rounded-xl border flex flex-col justify-between gap-3 ${
                        isCurrentSlot
                          ? 'bg-[#082226]/95 border-orange-400/80 ring-1 ring-orange-400/35'
                          : 'bg-[#051518]/90 border-teal-500/25'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="text-xs font-bold text-teal-50">
                            {slot.name} ({slot.id})
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-mono-tabular font-bold ${
                              isCurrentSlot
                                ? 'bg-orange-500/25 text-orange-200 border border-orange-400/50'
                                : 'bg-[#041013] text-teal-200/70 border border-teal-900'
                            }`}
                          >
                            {isCurrentSlot ? 'RANURA ACTIVA' : 'DISPONIBLE'}
                          </span>
                        </div>
                        <p className="text-[11px] text-teal-200/75 mb-2.5">
                          Perfil táctico personal sincronizado en el servidor.
                        </p>

                        <div className="p-2.5 rounded-lg bg-[#041013] border border-teal-500/20 text-[10px] font-mono-tabular space-y-1">
                          <div className="flex justify-between">
                            <span className="text-teal-200/65">Ranura 1 [1]:</span>
                            <span className="text-teal-100 font-bold">
                              {savedWeapon?.name ?? activeWeaponSpec?.name ?? 'Desarmado'}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-teal-200/65">Ranura 2 [2]:</span>
                            <span className="text-cyan-200 font-bold">
                              {savedMelee?.name ?? activeMeleeSpec?.name ?? 'Desarmado'}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-teal-200/65">Escudo:</span>
                            <span className="text-sky-200 font-bold">
                              {savedShield?.name ?? activeShieldSpec.name}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-teal-200/65">Utilidad:</span>
                            <span className="text-emerald-200 font-bold">
                              {savedUtility?.name ?? activeUtilitySpec.name}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-teal-200/65">Munición:</span>
                            <span className="text-amber-200 font-bold">
                              {savedAmmo?.code ?? activeAmmoSpec.code} (
                              {savedEntry?.ammoReserve ?? configuredAmmoReserve}
                              )
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <SciFiButton
                          size="sm"
                          tone="mint"
                          disabled={!onExecuteArsenalAction}
                          onClick={() =>
                            onExecuteArsenalAction?.({
                              action: 'SAVE_PROFILE',
                              profileSlotId: slot.id,
                            })
                          }
                        >
                          <span>Guardar Aquí</span>
                        </SciFiButton>
                        <SciFiButton
                          size="sm"
                          tone="amber"
                          disabled={!onExecuteArsenalAction}
                          onClick={() =>
                            onExecuteArsenalAction?.({
                              action: 'LOAD_PROFILE',
                              profileSlotId: slot.id,
                            })
                          }
                        >
                          <span>Cargar Perfil</span>
                        </SciFiButton>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* PESTAÑA 3: CONFIGURACIÓN Y REABASTECIMIENTO DE MUNICIÓN REAL */}
          {arsenalTab === 'AMMO' && (
            <div className="space-y-3 mb-4">
              <div className="p-3 rounded-xl bg-[#051518]/92 border border-amber-400/45 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-bold text-amber-200">
                    Munición Real de Armas de Fuego · Recarga y Reserva Activa
                  </span>
                  <p className="text-[11px] text-teal-200/75">
                    El tipo de celda modifica el daño, la velocidad de proyectil,
                    la precisión y el empuje de tu arma de fuego en combate a pie.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-1 rounded bg-amber-500/20 border border-amber-400/50 text-[10px] font-mono-tabular font-bold text-amber-200">
                    CARGADOR: {pilotMagAmmo} · RESERVA: {configuredAmmoReserve}
                  </span>
                  <SciFiButton
                    size="sm"
                    tone="mint"
                    disabled={!canAffordAmmoRefill || !onExecuteArsenalAction}
                    onClick={() =>
                      onExecuteArsenalAction?.({
                        action: 'REFILL_AMMO',
                      })
                    }
                  >
                    <span>
                      Reabastecer (+{PILOT_MOVEMENT_COMBAT_CONFIG.ammoRefillAmount} / {PILOT_MOVEMENT_COMBAT_CONFIG.ammoRefillCost.parts}P+{PILOT_MOVEMENT_COMBAT_CONFIG.ammoRefillCost.modules}M)
                    </span>
                  </SciFiButton>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {PILOT_AMMO_TYPES_CATALOG.map((ammo) => {
                  const isSelected = ammo.id === configuredAmmoType;
                  const mod = getPilotAmmoCombatModifier(ammo.id);
                  return (
                    <div
                      key={ammo.id}
                      className={`p-3 rounded-xl border flex flex-col justify-between gap-2.5 ${
                        isSelected
                          ? 'bg-[#082226]/95 border-amber-400/80 ring-1 ring-amber-400/35'
                          : 'bg-[#051518]/90 border-teal-500/25'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between text-[10px] font-mono-tabular mb-1">
                          <span className="font-bold text-amber-300">
                            {ammo.code}
                          </span>
                          <span className="text-emerald-300 font-bold">
                            Daño ×{mod.damageMultiplier.toFixed(2)} · Vel. ×{mod.projectileSpeedMultiplier.toFixed(2)}
                          </span>
                        </div>
                        <h4 className="text-xs font-bold text-teal-50 mb-1">
                          {ammo.name}
                        </h4>
                        <p className="text-[11px] text-teal-200/75 mb-2">
                          {ammo.description}
                        </p>
                        <span className="inline-block px-1.5 py-0.5 rounded bg-[#041013] border border-teal-500/20 text-[9px] font-mono-tabular text-sky-200">
                          {mod.shortBonusLabel}
                        </span>
                      </div>

                      <SciFiButton
                        size="sm"
                        tone={isSelected ? 'mint' : 'amber'}
                        disabled={isSelected || !onExecuteArsenalAction}
                        onClick={() =>
                          onExecuteArsenalAction?.({
                            action: 'CONFIGURE_AMMO',
                            ammoType: ammo.id,
                            ammoReserve: configuredAmmoReserve,
                          })
                        }
                        className="w-full"
                      >
                        <span>
                          {isSelected
                            ? 'Munición Activa'
                            : `Cargar ${ammo.code}`}
                        </span>
                      </SciFiButton>
                    </div>
                  );
                })}
              </div>

              {/* Selector de capacidad de reserva */}
              <div className="p-3 rounded-xl bg-[#051518]/90 border border-teal-500/25">
                <span className="block text-xs font-bold text-teal-100 mb-2">
                  Ajustar Reserva de Munición en el Arsenal:
                </span>
                <div className="grid grid-cols-5 gap-2">
                  {[60, 90, 120, 150, 180].map((reserveVal) => {
                    const active = configuredAmmoReserve === reserveVal;
                    return (
                      <button
                        key={reserveVal}
                        type="button"
                        disabled={active || !onExecuteArsenalAction}
                        onClick={() =>
                          onExecuteArsenalAction?.({
                            action: 'CONFIGURE_AMMO',
                            ammoType: configuredAmmoType,
                            ammoReserve: reserveVal,
                          })
                        }
                        className={`py-1.5 px-2 rounded-lg border text-xs font-mono-tabular font-bold transition-colors cursor-pointer ${
                          active
                            ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                            : 'bg-[#041013] border-teal-500/25 text-teal-200 hover:border-teal-400'
                        }`}
                      >
                        {reserveVal} cargas
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* PESTAÑA 4: BLANCOS DE ENTRENAMIENTO EN TIEMPO REAL + SIMULADOR */}
          {arsenalTab === 'HOLO_SIM' && (
            <div className="space-y-3 mb-4">
              <div className="p-3 rounded-xl bg-[#051518]/95 border border-orange-400/50 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-bold text-orange-200">
                    Blancos de Entrenamiento Táctico · HOLO-DRONE-1..3 [PRUEBA]
                  </span>
                  <p className="text-[11px] text-teal-200/75">
                    Puedes atacarlos directamente a pie dentro de la sala del
                    Arsenal usando tu Arma de Fuego [1], Arma Cuerpo a Cuerpo [2]
                    o Combate Desarmado [3], o disparar pulsos de calibración desde aquí.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded bg-emerald-950/70 border border-emerald-400/55 text-[10px] font-mono-tabular font-bold text-emerald-300">
                  SINCRONIZADO EN SALA · RECONSTRUCCIÓN AUTOMÁTICA
                </span>
              </div>

              {/* Tarjetas de los 3 Drones Holográficos con estado real del servidor */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {ARSENAL_HOLO_TARGETS.map((holo) => {
                  const liveTarget = sys.trainingTargets?.find(
                    (t) => t.id === holo.id
                  );
                  const liveHp = liveTarget ? liveTarget.currentHp : holo.maxHp;
                  const liveMaxHp = liveTarget ? liveTarget.maxHp : holo.maxHp;
                  const liveStatus = liveTarget?.status ?? 'ACTIVE';
                  const hpPct = Math.round(
                    (liveHp / Math.max(1, liveMaxHp)) * 100
                  );

                  return (
                    <div
                      key={holo.id}
                      className="p-3 rounded-xl bg-[#051518]/92 border border-orange-500/35 flex flex-col justify-between gap-2.5"
                    >
                      <div>
                        <div className="flex items-center justify-between text-[10px] font-mono-tabular mb-1">
                          <span className="font-bold text-orange-300">
                            {holo.id} [PRUEBA]
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded font-bold ${
                              liveStatus === 'RECONSTRUCTING'
                                ? 'bg-slate-800 text-slate-300'
                                : liveStatus === 'STUNNED'
                                  ? 'bg-sky-500/20 text-sky-200'
                                  : 'bg-emerald-500/20 text-emerald-300'
                            }`}
                          >
                            {liveStatus}
                          </span>
                        </div>
                        <h4 className="text-xs font-bold text-teal-50 mb-0.5">
                          {holo.name}
                        </h4>
                        <span className="block text-[10px] text-amber-200/80 mb-1.5">
                          Posición en sala: ({holo.worldX}, {holo.worldY}) · {holo.distanceLabel}
                        </span>

                        <div className="flex items-center justify-between text-[10px] font-mono-tabular text-orange-200 mb-1">
                          <span>Integridad en Sala</span>
                          <span>
                            {liveHp} / {liveMaxHp} HP ({hpPct}%)
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-950 border border-orange-500/30 overflow-hidden mb-2">
                          <div
                            className="h-full bg-gradient-to-r from-orange-500 to-amber-300 transition-all duration-150"
                            style={{ width: `${hpPct}%` }}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <SciFiButton
                          size="sm"
                          tone="mint"
                          onClick={() =>
                            fireSimulatedPulseAtHoloTarget(holo.id, 1)
                          }
                        >
                          <span>1 Pulso Sim.</span>
                        </SciFiButton>
                        <SciFiButton
                          size="sm"
                          tone="amber"
                          onClick={() =>
                            fireSimulatedPulseAtHoloTarget(holo.id, 3)
                          }
                        >
                          <span>Ráfaga ×3</span>
                        </SciFiButton>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Telemetría del Simulador Holográfico */}
              <div className="p-3 rounded-xl bg-[#041013] border border-teal-500/25 flex flex-wrap items-center justify-between gap-3 text-xs font-mono-tabular">
                <div className="space-y-1 flex-1">
                  <div className="text-orange-200 font-bold">
                    {holoSimState.lastSimLog}
                  </div>
                  <div className="text-[11px] text-teal-200/75">
                    Pulsos de consola: {holoSimState.totalShotsFired} · Daño
                    simulado: {holoSimState.totalVirtualDamage} · Reconstrucciones:{' '}
                    {holoSimState.targetsReconstructed}
                  </div>
                </div>
                <SciFiButton size="sm" tone="amber" onClick={resetHoloTargets}>
                  <span>Reiniciar Contadores</span>
                </SciFiButton>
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
              Arsenal Aegis-Hex · Inventario y perfiles aislados por jugador en
              servidor Colyseus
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
  // MODAL G: TERMINAL DE INVESTIGACIÓN DEL LABORATORIO (LABORATORY_CONSOLE)
  // ==========================================================================
  if (activeTerminal === 'LABORATORY_CONSOLE') {
    const localPlayer = players.find((p) => p.sessionId === localSessionId);
    const availableSampleSet = new Set(
      localPlayer?.availableLabSampleIds ?? DEFAULT_AVAILABLE_LAB_SAMPLE_IDS
    );
    const analyzedSampleSet = new Set(localPlayer?.analyzedLabSampleIds ?? []);
    const completedResearchSet = new Set(
      localPlayer?.completedResearchIds ?? []
    );
    const activeResearchId = localPlayer?.activeResearchId ?? null;
    const activeResearchDef = findResearchNodeById(activeResearchId);
    const activeResearchProgressPct = Math.round(
      localPlayer?.activeResearchProgressPct ?? 0
    );

    const supportMultiplier =
      sys.supportLevel >= 4
        ? 1.5
        : sys.supportLevel === 3
          ? 1.25
          : sys.supportLevel === 1
            ? 0.85
            : 1.0;

    const filteredSamples = STATION_LAB_SAMPLES_CATALOG.filter(
      (sample) =>
        labSampleCategoryFilter === 'ALL' ||
        sample.category === labSampleCategoryFilter
    );

    const filteredResearchNodes = STATION_RESEARCH_NODES_CATALOG.filter(
      (node) =>
        labResearchCategoryFilter === 'ALL' ||
        node.category === labResearchCategoryFilter
    );

    return (
      <section
        aria-modal="true"
        role="dialog"
        aria-label="Terminal Científica del Laboratorio Aegis-Hex"
        className="pointer-events-auto fixed top-10 sm:top-14 left-1/2 -translate-x-1/2 z-30 w-full max-w-5xl px-2.5 sm:px-4"
      >
        <SciFiPanel
          variant="modal"
          className="p-4 sm:p-6 max-h-[calc(100dvh-3.5rem)] overflow-y-auto touch-scroll-y"
        >
          {/* Cabecera del Laboratorio */}
          <div className="flex items-start justify-between gap-3 pb-3.5 mb-3.5 border-b border-teal-500/25">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-purple-500/15 border border-purple-400/55">
                <UiIcon name="STAR" size={20} />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-bold text-teal-50">
                  Terminal de Investigación del Laboratorio · Aegis-Hex
                </h2>
                <p className="text-[11px] text-teal-200/70">
                  Análisis de Muestras · Árbol Científico de 5 Ramas · Proyectos
                  Cooperativos de Sala · Registro de Descubrimientos
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-teal-900/40 transition-colors cursor-pointer"
              title="Cerrar Terminal del Laboratorio [F / ESC]"
              aria-label="Cerrar Terminal del Laboratorio"
            >
              <UiIcon name="CLOSE" size={16} />
            </button>
          </div>

          {/* Barra superior de telemetría científica */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 p-3 rounded-xl bg-[#051518]/92 border border-purple-500/30 text-xs mb-3.5">
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Muestras Analizadas
              </span>
              <span className="font-mono-tabular font-bold text-purple-300">
                {analyzedSampleSet.size} / {STATION_LAB_SAMPLES_CATALOG.length}{' '}
                ({availableSampleSet.size} recolectadas)
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Nodos Investigados
              </span>
              <span className="font-mono-tabular font-bold text-emerald-300">
                {completedResearchSet.size} /{' '}
                {STATION_RESEARCH_NODES_CATALOG.length} completados
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Investigación en Curso
              </span>
              <span className="font-mono-tabular font-bold text-sky-300">
                {activeResearchDef
                  ? `${activeResearchDef.code} (${activeResearchProgressPct}%)`
                  : 'Ninguna activa'}
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Acelerador Reactor (Soporte)
              </span>
              <span className="font-mono-tabular font-bold text-amber-300">
                Nv.{sys.supportLevel} (×{supportMultiplier.toFixed(2)} velocidad)
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Recursos del Piloto
              </span>
              <span className="font-mono-tabular font-bold text-teal-100">
                {economy.modules} Mód. · {economy.parts} Pzs.
              </span>
            </div>
          </div>

          {/* Selector de Pestañas del Laboratorio */}
          <div
            role="tablist"
            aria-label="Secciones de la Terminal del Laboratorio"
            className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4"
          >
            {(
              [
                {
                  id: 'SAMPLES',
                  label: `1. Muestras (${analyzedSampleSet.size}/${STATION_LAB_SAMPLES_CATALOG.length})`,
                },
                {
                  id: 'RESEARCH_TREE',
                  label: `2. Árbol Científico (${completedResearchSet.size}/${STATION_RESEARCH_NODES_CATALOG.length})`,
                },
                {
                  id: 'COOP_PROJECTS',
                  label: '3. Proyectos Coop de Sala',
                },
                {
                  id: 'HISTORY',
                  label: `4. Historial (${sys.labDiscoveryHistory.length})`,
                },
              ] as const
            ).map((tab) => {
              const active = labTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setLabTab(tab.id)}
                  className={`px-3 py-2 rounded-xl text-xs font-mono-tabular font-bold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-purple-500/25 border-purple-400 text-purple-100 shadow'
                      : 'bg-[#041013]/90 border-teal-500/25 text-teal-200/75 hover:border-teal-400/50'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* PESTAÑA 1: CATÁLOGO DE MUESTRAS Y ANÁLISIS CIENTÍFICO */}
          {labTab === 'SAMPLES' && (
            <div className="space-y-3.5 mb-4">
              <div className="p-3 rounded-xl bg-[#051518]/90 border border-purple-500/25 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-bold text-purple-200">
                    Espectrómetro Cuántico de Muestras (Validación Autoritativa)
                  </span>
                  <p className="text-[11px] text-teal-200/75">
                    Analiza fragmentos de polígonos, residuos enemigos, núcleos
                    de jefes y trazas de anomalías. Cada muestra analizada
                    otorga su recompensa científica una única vez y desbloquea
                    nodos del Árbol de Investigación.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'ALL', label: 'Todas (10)' },
                      { id: 'POLYGON', label: 'Polígonos' },
                      { id: 'ENEMY', label: 'Enemigos' },
                      { id: 'BOSS_DATA', label: 'Jefes' },
                      { id: 'ANOMALY', label: 'Anomalías' },
                    ] as const
                  ).map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setLabSampleCategoryFilter(cat.id)}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-mono-tabular font-bold border cursor-pointer ${
                        labSampleCategoryFilter === cat.id
                          ? 'bg-purple-500/30 border-purple-400 text-purple-100'
                          : 'bg-[#041013] border-teal-500/25 text-teal-200/75 hover:border-teal-400'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {filteredSamples.map((sample) => {
                  const isAnalyzed = analyzedSampleSet.has(sample.id);
                  const isAvailable = availableSampleSet.has(sample.id);
                  const canAffordSynthesize =
                    economy.modules >= sample.fieldSynthesisCost.modules &&
                    economy.parts >= sample.fieldSynthesisCost.parts;

                  return (
                    <div
                      key={sample.id}
                      className={`p-3.5 rounded-xl border flex flex-col justify-between gap-2.5 ${
                        isAnalyzed
                          ? 'bg-emerald-950/30 border-emerald-400/60'
                          : isAvailable
                            ? 'bg-[#051518]/92 border-purple-400/55'
                            : 'bg-[#030d10]/85 border-slate-800'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="text-[10px] font-mono-tabular font-bold text-purple-300">
                            {sample.code} · {sample.categoryLabel}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[9px] font-mono-tabular font-bold ${
                              isAnalyzed
                                ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/45'
                                : isAvailable
                                  ? 'bg-purple-500/25 text-purple-200 border border-purple-400/45'
                                  : 'bg-slate-900 text-slate-400 border border-slate-700'
                            }`}
                          >
                            {isAnalyzed
                              ? 'ANALIZADA · ARCHIVO ACTIVO'
                              : isAvailable
                                ? 'LISTA PARA ANÁLISIS'
                                : 'NO RECOLECTADA'}
                          </span>
                        </div>
                        <h4 className="text-xs font-bold text-teal-50 mb-0.5">
                          {sample.name}
                        </h4>
                        <p className="text-[11px] text-amber-200/80 mb-1">
                          Origen: {sample.originLabel}
                        </p>
                        <p className="text-[11px] text-teal-200/75 leading-relaxed mb-2">
                          {sample.description}
                        </p>
                        <div className="p-2 rounded-lg bg-[#041013] border border-teal-500/20 text-[10px] font-mono-tabular flex flex-wrap items-center justify-between gap-2">
                          <span className="text-teal-200/80">
                            Síntesis de campo: {sample.fieldSynthesisCost.modules}{' '}
                            Mód · {sample.fieldSynthesisCost.parts} Pzs
                          </span>
                          <span className="text-emerald-300 font-bold">
                            Recompensa Única: +{sample.analysisReward.parts} Pzs
                            {sample.analysisReward.modules > 0
                              ? ` · +${sample.analysisReward.modules} Mód`
                              : ''}
                          </span>
                        </div>
                      </div>

                      {isAnalyzed ? (
                        <SciFiButton
                          size="sm"
                          tone="mint"
                          disabled
                          className="w-full"
                        >
                          <span>
                            Muestra Analizada (Recompensa Única Entregada)
                          </span>
                        </SciFiButton>
                      ) : isAvailable ? (
                        <SciFiButton
                          size="sm"
                          tone="mint"
                          disabled={!onExecuteLaboratoryAction}
                          onClick={() =>
                            onExecuteLaboratoryAction?.({
                              action: 'ANALYZE_SAMPLE',
                              sampleId: sample.id,
                            })
                          }
                          className="w-full"
                        >
                          <span>
                            Analizar {sample.code} (+
                            {sample.analysisReward.parts} Pzs · +
                            {sample.analysisReward.modules} Mód)
                          </span>
                        </SciFiButton>
                      ) : (
                        <SciFiButton
                          size="sm"
                          tone="amber"
                          disabled={
                            !canAffordSynthesize || !onExecuteLaboratoryAction
                          }
                          onClick={() =>
                            onExecuteLaboratoryAction?.({
                              action: 'SYNTHESIZE_SAMPLE',
                              sampleId: sample.id,
                            })
                          }
                          className="w-full"
                        >
                          <span>
                            {!canAffordSynthesize
                              ? `Síntesis requiere ${sample.fieldSynthesisCost.modules} Mód · ${sample.fieldSynthesisCost.parts} Pzs`
                              : `Sintetizar Muestra (${sample.fieldSynthesisCost.modules} Mód · ${sample.fieldSynthesisCost.parts} Pzs)`}
                          </span>
                        </SciFiButton>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* PESTAÑA 2: ÁRBOL DE INVESTIGACIÓN CIENTÍFICA (5 CATEGORÍAS) */}
          {labTab === 'RESEARCH_TREE' && (
            <div className="space-y-3.5 mb-4">
              {/* Panel de Investigación Activa */}
              {activeResearchDef && (
                <div className="p-3.5 rounded-xl bg-purple-950/35 border border-purple-400/65 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex-1 min-w-[220px]">
                    <div className="flex items-center justify-between text-xs font-mono-tabular mb-1">
                      <span className="font-bold text-purple-200">
                        INVESTIGACIÓN EN CURSO: {activeResearchDef.code} ·{' '}
                        {activeResearchDef.name}
                      </span>
                      <span className="font-bold text-emerald-300">
                        {activeResearchProgressPct}% (Duración base:{' '}
                        {activeResearchDef.durationSec}s · Soporte ×
                        {supportMultiplier.toFixed(2)})
                      </span>
                    </div>
                    <div className="h-2.5 rounded-full bg-slate-950 border border-purple-400/40 overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-purple-500 to-emerald-400 transition-all duration-200"
                        style={{ width: `${activeResearchProgressPct}%` }}
                      />
                    </div>
                  </div>
                  <SciFiButton
                    size="sm"
                    tone="amber"
                    disabled={!onExecuteLaboratoryAction}
                    onClick={() =>
                      onExecuteLaboratoryAction?.({
                        action: 'ADVANCE_RESEARCH',
                        researchId: activeResearchDef.id,
                      })
                    }
                  >
                    <span>Impulsar +50% en Banco de Laboratorio</span>
                  </SciFiButton>
                </div>
              )}

              {/* Filtro por las 5 Categorías Científicas */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setLabResearchCategoryFilter('ALL')}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono-tabular font-bold border cursor-pointer ${
                    labResearchCategoryFilter === 'ALL'
                      ? 'bg-purple-500/30 border-purple-400 text-purple-100'
                      : 'bg-[#041013] border-teal-500/25 text-teal-200/75 hover:border-teal-400'
                  }`}
                >
                  Todas las Ramas ({STATION_RESEARCH_NODES_CATALOG.length})
                </button>
                {STATION_RESEARCH_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setLabResearchCategoryFilter(cat.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono-tabular font-bold border cursor-pointer ${
                      labResearchCategoryFilter === cat.id
                        ? 'bg-purple-500/30 border-purple-400 text-purple-100'
                        : 'bg-[#041013] border-teal-500/25 text-teal-200/75 hover:border-teal-400'
                    }`}
                  >
                    {cat.name}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {filteredResearchNodes.map((node) => {
                  const isCompleted = completedResearchSet.has(node.id);
                  const isActive = activeResearchId === node.id;
                  const missingSamples = node.requiredAnalyzedSampleIds.filter(
                    (sid) => !analyzedSampleSet.has(sid)
                  );
                  const missingPrereqNodes =
                    node.prerequisiteResearchIds.filter(
                      (rid) => !completedResearchSet.has(rid)
                    );
                  const canAfford =
                    economy.modules >= node.cost.modules &&
                    economy.parts >= node.cost.parts;
                  const meetsRequirements =
                    missingSamples.length === 0 &&
                    missingPrereqNodes.length === 0;

                  return (
                    <div
                      key={node.id}
                      className={`p-3.5 rounded-xl border flex flex-col justify-between gap-2.5 ${
                        isCompleted
                          ? 'bg-emerald-950/30 border-emerald-400/65'
                          : isActive
                            ? 'bg-purple-950/35 border-purple-400/75 ring-1 ring-purple-400/35'
                            : meetsRequirements
                              ? 'bg-[#051518]/92 border-teal-500/35'
                              : 'bg-[#030d10]/85 border-slate-800 opacity-85'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="text-[10px] font-mono-tabular font-bold text-purple-300">
                            {node.code} · {node.categoryLabel}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[9px] font-mono-tabular font-bold ${
                              isCompleted
                                ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/45'
                                : isActive
                                  ? 'bg-purple-500/30 text-purple-100 border border-purple-400/55'
                                  : meetsRequirements
                                    ? 'bg-sky-500/20 text-sky-200 border border-sky-400/40'
                                    : 'bg-slate-900 text-slate-400 border border-slate-700'
                            }`}
                          >
                            {isCompleted
                              ? 'COMPLETADA'
                              : isActive
                                ? `EN CURSO (${activeResearchProgressPct}%)`
                                : meetsRequirements
                                  ? 'DISPONIBLE'
                                  : 'REQUISITOS PENDIENTES'}
                          </span>
                        </div>
                        <h4 className="text-xs font-bold text-teal-50 mb-0.5">
                          {node.name}
                        </h4>
                        <p className="text-[10px] text-amber-200/80 mb-1">
                          {node.subtitle}
                        </p>
                        <p className="text-[11px] text-teal-200/75 mb-2">
                          {node.description}
                        </p>

                        {/* Requisitos de Muestras y Nodos Previos */}
                        <div className="p-2 rounded-lg bg-[#041013] border border-teal-500/20 text-[10px] font-mono-tabular space-y-1 mb-2">
                          <div>
                            <span className="text-teal-200/65">
                              Muestras requeridas:{' '}
                            </span>
                            {node.requiredAnalyzedSampleIds.map((sid) => {
                              const sDef = findLabSampleById(sid);
                              const ok = analyzedSampleSet.has(sid);
                              return (
                                <span
                                  key={sid}
                                  className={`inline-block mr-1.5 ${
                                    ok ? 'text-emerald-300' : 'text-amber-300'
                                  }`}
                                >
                                  {ok ? '✓' : '○'} {sDef?.code ?? sid}
                                </span>
                              );
                            })}
                          </div>
                          {node.prerequisiteResearchIds.length > 0 && (
                            <div>
                              <span className="text-teal-200/65">
                                Investigación previa:{' '}
                              </span>
                              {node.prerequisiteResearchIds.map((rid) => {
                                const rDef = findResearchNodeById(rid);
                                const ok = completedResearchSet.has(rid);
                                return (
                                  <span
                                    key={rid}
                                    className={`inline-block mr-1.5 ${
                                      ok ? 'text-emerald-300' : 'text-rose-300'
                                    }`}
                                  >
                                    {ok ? '✓' : '○'} {rDef?.code ?? rid}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                          <div className="flex items-center justify-between pt-0.5 border-t border-teal-950">
                            <span className="text-teal-200/75">
                              Coste: {node.cost.modules} Mód · {node.cost.parts}{' '}
                              Pzs · {node.durationSec}s
                            </span>
                            <span className="text-purple-200 font-bold">
                              {node.operationalScopeLabel}
                            </span>
                          </div>
                        </div>

                        <div className="p-2 rounded-lg bg-purple-950/25 border border-purple-500/25 text-[10px] text-purple-200/90">
                          <strong className="text-purple-100">
                            {node.rewardTitle}:
                          </strong>{' '}
                          {node.rewardSummary}
                        </div>
                      </div>

                      {isCompleted ? (
                        <SciFiButton
                          size="sm"
                          tone="mint"
                          disabled
                          className="w-full"
                        >
                          <span>Investigación Completada y Archivada</span>
                        </SciFiButton>
                      ) : isActive ? (
                        <SciFiButton
                          size="sm"
                          tone="amber"
                          disabled={!onExecuteLaboratoryAction}
                          onClick={() =>
                            onExecuteLaboratoryAction?.({
                              action: 'ADVANCE_RESEARCH',
                              researchId: node.id,
                            })
                          }
                          className="w-full"
                        >
                          <span>Impulsar +50% en Banco de Laboratorio</span>
                        </SciFiButton>
                      ) : (
                        <SciFiButton
                          size="sm"
                          tone="mint"
                          disabled={
                            Boolean(activeResearchId) ||
                            !meetsRequirements ||
                            !canAfford ||
                            !onExecuteLaboratoryAction
                          }
                          onClick={() =>
                            onExecuteLaboratoryAction?.({
                              action: 'START_RESEARCH',
                              researchId: node.id,
                            })
                          }
                          className="w-full"
                        >
                          <span>
                            {activeResearchId
                              ? 'Completa primero la investigación en curso'
                              : !meetsRequirements
                                ? 'Analiza primero las muestras/nodos requeridos'
                                : !canAfford
                                  ? `Faltan recursos (${node.cost.modules} Mód · ${node.cost.parts} Pzs)`
                                  : `Iniciar ${node.code} (${node.cost.modules} Mód · ${node.cost.parts} Pzs)`}
                          </span>
                        </SciFiButton>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* PESTAÑA 3: PROYECTOS COOPERATIVOS DE SALA */}
          {labTab === 'COOP_PROJECTS' && (
            <div className="space-y-3 mb-4">
              <div className="p-3 rounded-xl bg-[#051518]/90 border border-purple-500/25 text-xs">
                <span className="font-bold text-purple-200">
                  Proyectos Científicos Cooperativos de Sala (Sincronización
                  Multijugador)
                </span>
                <p className="text-[11px] text-teal-200/75">
                  Todos los pilotos de la sala pueden aportar recursos a estos
                  proyectos compartidos. Al completarse todas las etapas, el
                  esquema cooperativo queda registrado para toda la tripulación.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3">
                {STATION_COOP_PROJECTS_CATALOG.map((project) => {
                  const currentSteps =
                    sys.coopProjectsProgressById[project.id] ?? 0;
                  const isCompleted = currentSteps >= project.requiredSteps;
                  const pct = Math.min(
                    100,
                    Math.round((currentSteps / project.requiredSteps) * 100)
                  );
                  const canAffordStep =
                    economy.modules >= project.stepContributionCost.modules &&
                    economy.parts >= project.stepContributionCost.parts;

                  return (
                    <div
                      key={project.id}
                      className={`p-3.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        isCompleted
                          ? 'bg-emerald-950/30 border-emerald-400/65'
                          : 'bg-[#051518]/92 border-purple-400/45'
                      }`}
                    >
                      <div className="flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-mono-tabular font-bold text-purple-200">
                            {project.code} · {project.name}
                          </span>
                          <span className="text-xs font-mono-tabular font-bold text-emerald-300">
                            {currentSteps} / {project.requiredSteps} etapas (
                            {pct}%)
                          </span>
                        </div>
                        <p className="text-[11px] text-teal-200/75">
                          {project.description}
                        </p>
                        <div className="h-2.5 rounded-full bg-slate-950 border border-purple-400/35 overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-purple-500 to-emerald-400 transition-all duration-200"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <div className="flex flex-wrap items-center justify-between text-[10px] font-mono-tabular text-teal-200/80 pt-0.5">
                          <span>
                            Aporte por etapa:{' '}
                            {project.stepContributionCost.modules} Mód ·{' '}
                            {project.stepContributionCost.parts} Pzs
                          </span>
                          <span className="text-amber-200 font-bold">
                            {project.completionUnlockTitle}
                          </span>
                        </div>
                      </div>

                      <div className="sm:w-60 shrink-0">
                        <SciFiButton
                          size="sm"
                          tone={isCompleted ? 'mint' : 'amber'}
                          disabled={
                            isCompleted ||
                            !canAffordStep ||
                            !onExecuteLaboratoryAction
                          }
                          onClick={() =>
                            onExecuteLaboratoryAction?.({
                              action: 'CONTRIBUTE_COOP_PROJECT',
                              coopProjectId: project.id,
                            })
                          }
                          className="w-full"
                        >
                          <span>
                            {isCompleted
                              ? 'Proyecto Cooperativo Completado'
                              : !canAffordStep
                                ? `Requiere ${project.stepContributionCost.modules} Mód · ${project.stepContributionCost.parts} Pzs`
                                : `Aportar Etapa (+1/${project.requiredSteps} · ${project.stepContributionCost.modules} Mód / ${project.stepContributionCost.parts} Pzs)`}
                          </span>
                        </SciFiButton>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* PESTAÑA 4: HISTORIAL DE DESCUBRIMIENTOS */}
          {labTab === 'HISTORY' && (
            <div className="space-y-2 mb-4 max-h-72 overflow-y-auto pr-1">
              {sys.labDiscoveryHistory.length === 0 ? (
                <div className="p-4 rounded-xl bg-[#041013] border border-teal-500/20 text-xs text-teal-200/70 text-center">
                  Aún no se han registrado análisis ni descubrimientos en esta
                  sesión. Analiza muestras o completa investigaciones para
                  publicarlos en la bitácora científica.
                </div>
              ) : (
                sys.labDiscoveryHistory.map((entry) => (
                  <div
                    key={entry.id}
                    className="p-2.5 rounded-xl bg-[#051518]/90 border border-purple-500/30 flex items-start justify-between gap-2 text-xs font-mono-tabular"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2 mb-0.5">
                        <span className="px-1.5 py-0.5 rounded bg-purple-500/25 text-[10px] font-bold text-purple-200">
                          {entry.kind}
                        </span>
                        <span className="font-bold text-amber-200">
                          {entry.actorName}
                        </span>
                        <span className="font-bold text-teal-50">
                          {entry.title}
                        </span>
                      </div>
                      <p className="text-[11px] text-teal-100/85">
                        {entry.summary}
                      </p>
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
              Laboratorio Aegis-Hex · Muestras y recompensas validadas sin
              duplicación en el servidor Colyseus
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
  // MODAL H: TERMINAL DE RADAR Y COMUNICACIONES (COMMUNICATIONS_CONSOLE)
  // ==========================================================================
  if (activeTerminal === 'COMMUNICATIONS_CONSOLE') {
    const hasScanBoost = sys.commsScanBoostRemainingMs > 0;
    const {
      confirmedRadiusPx: confirmedRangePx,
      unknownOuterRadiusPx: outerSignalRangePx,
    } = computeStationRadarDetectionRangePx(
      sys.commsLevel,
      sys.commsScanBoostRemainingMs,
      sys.lastScannedSectorId
    );
    const decodedAnomalySet = new Set(sys.decodedAnomalyIds);
    const alliedPositions = players.map((p) => ({ x: p.x, y: p.y }));

    // Clasificar amenazas reales según el alcance legítimo de sensores
    const classifiedEnemies = telemetry.enemyRadarPoints.map((enemy) => {
      const classification = classifyThreatOnStationRadar(
        enemy.x,
        enemy.y,
        sys.commsLevel,
        sys.commsScanBoostRemainingMs,
        sys.lastScannedSectorId,
        alliedPositions
      );
      return {
        ...enemy,
        distPx: classification.distanceFromStationCenterPx,
        visibility: classification.status,
        approxX: classification.sectorApproximateX,
        approxY: classification.sectorApproximateY,
      };
    });

    const confirmedThreats = classifiedEnemies.filter(
      (e) => e.visibility === 'CONFIRMED'
    );
    const unknownSignals = classifiedEnemies.filter(
      (e) => e.visibility === 'UNKNOWN_SIGNAL'
    );
    const undetectedCount = classifiedEnemies.filter(
      (e) => e.visibility === 'UNDETECTED'
    ).length;

    const sectorAnchors: Record<
      string,
      { readonly x: number; readonly y: number; readonly r: number }
    > = {
      SECTOR_NORTH: { x: 3200, y: 1250, r: 650 },
      SECTOR_EAST: { x: 5150, y: 3200, r: 650 },
      SECTOR_SOUTH: { x: 3200, y: 5150, r: 650 },
      SECTOR_WEST: { x: 1250, y: 3200, r: 650 },
      SECTOR_STATION_INTERIOR: { x: 3200, y: 3200, r: 850 },
    };

    return (
      <section
        aria-modal="true"
        role="dialog"
        aria-label="Terminal de Comunicaciones y Radar Aegis-Hex"
        className="pointer-events-auto fixed top-10 sm:top-14 left-1/2 -translate-x-1/2 z-30 w-full max-w-5xl px-2.5 sm:px-4"
      >
        <SciFiPanel
          variant="modal"
          className="p-4 sm:p-6 max-h-[calc(100dvh-3.5rem)] overflow-y-auto touch-scroll-y"
        >
          {/* Cabecera de Comunicaciones */}
          <div className="flex items-start justify-between gap-3 pb-3.5 mb-3.5 border-b border-teal-500/25">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-sky-500/15 border border-sky-400/55">
                <UiIcon name="CROSSHAIR" size={20} />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-bold text-teal-50">
                  Terminal de Radar y Comunicaciones · Aegis-Hex
                </h2>
                <p className="text-[11px] text-teal-200/70">
                  Radar de Largo Alcance · Escaneo de Sectores y Anomalías ·
                  Alertas Deduplicadas · Señales Tácticas Predefinidas
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-teal-900/40 transition-colors cursor-pointer"
              title="Cerrar Terminal de Comunicaciones [F / ESC]"
              aria-label="Cerrar Terminal de Comunicaciones"
            >
              <UiIcon name="CLOSE" size={16} />
            </button>
          </div>

          {/* Barra superior de telemetría de sensores */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 p-3 rounded-xl bg-[#051518]/92 border border-sky-500/30 text-xs mb-3.5">
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Circuito Comms (Reactor)
              </span>
              <span className="font-mono-tabular font-bold text-sky-300">
                Nivel {sys.commsLevel} / 4
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Alcance Radar Confirmado
              </span>
              <span className="font-mono-tabular font-bold text-emerald-300">
                {confirmedRangePx} px (Banda Ext: {outerSignalRangePx} px)
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Impulso de Escaneo Activo
              </span>
              <span className="font-mono-tabular font-bold text-amber-300">
                {hasScanBoost
                  ? `ACTIVO (${Math.ceil(sys.commsScanBoostRemainingMs / 1000)}s)`
                  : 'En Espera'}
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Contactos en Radar
              </span>
              <span className="font-mono-tabular font-bold text-rose-300">
                {confirmedThreats.length} Conf. · {unknownSignals.length}{' '}
                Incógnitas
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Recursos del Operador
              </span>
              <span className="font-mono-tabular font-bold text-teal-100">
                {economy.modules} Mód. · {economy.parts} Pzs.
              </span>
            </div>
          </div>

          {/* Selector de Pestañas de Comunicaciones */}
          <div
            role="tablist"
            aria-label="Secciones de la Terminal de Comunicaciones"
            className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4"
          >
            {(
              [
                {
                  id: 'RADAR_SCAN',
                  label: `1. Radar y Sectores (${confirmedThreats.length})`,
                },
                {
                  id: 'ANOMALIES',
                  label: `2. Anomalías (${decodedAnomalySet.size}/${STATION_ANOMALY_SIGNALS_CATALOG.length})`,
                },
                {
                  id: 'ALERTS_PINGS',
                  label: `3. Alertas y Señales (${sys.stationAlerts.length})`,
                },
                {
                  id: 'HISTORY',
                  label: `4. Registro Comms (${sys.commsHistory.length})`,
                },
              ] as const
            ).map((tab) => {
              const active = commsTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setCommsTab(tab.id)}
                  className={`px-3 py-2 rounded-xl text-xs font-mono-tabular font-bold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-sky-500/25 border-sky-400 text-sky-100 shadow'
                      : 'bg-[#041013]/90 border-teal-500/25 text-teal-200/75 hover:border-teal-400/50'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* PESTAÑA 1: RADAR AUTORITATIVO DE LARGO ALCANCE Y ESCANEO DE SECTORES */}
          {commsTab === 'RADAR_SCAN' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 mb-4">
              {/* Visor Geométrico de Radar (6400x6400) */}
              <div className="lg:col-span-6 p-3 rounded-xl bg-[#041013] border border-sky-500/35 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-xs font-bold text-sky-200">
                    Matriz de Sensores Orbitales (6400 × 6400 px)
                  </span>
                  <span className="text-[10px] font-mono-tabular text-teal-200/75">
                    Cobertura honesta · Sin omnisciencia
                  </span>
                </div>

                <div className="relative w-full aspect-square max-h-80 mx-auto rounded-xl bg-[#02080c] border border-sky-500/30 overflow-hidden">
                  <svg
                    viewBox="0 0 6400 6400"
                    className="w-full h-full"
                    aria-label="Radar de largo alcance de Aegis-Hex"
                  >
                    {/* Anillos de referencia orbital */}
                    <circle
                      cx={STATION_CENTER_X}
                      cy={STATION_CENTER_Y}
                      r={outerSignalRangePx}
                      fill="rgba(245, 158, 11, 0.04)"
                      stroke="#f59e0b"
                      strokeWidth={18}
                      strokeDasharray="60 45"
                    />
                    <circle
                      cx={STATION_CENTER_X}
                      cy={STATION_CENTER_Y}
                      r={confirmedRangePx}
                      fill="rgba(14, 165, 233, 0.08)"
                      stroke="#38bdf8"
                      strokeWidth={24}
                    />

                    {/* Sectores de Escaneo */}
                    {STATION_SCAN_SECTORS_CATALOG.map((sec) => {
                      const anchor = sectorAnchors[sec.id] ?? {
                        x: 3200,
                        y: 3200,
                        r: 650,
                      };
                      return (
                        <g key={sec.id}>
                          <circle
                            cx={anchor.x}
                            cy={anchor.y}
                            r={anchor.r}
                            fill="none"
                            stroke={
                              sys.lastScannedSectorId === sec.id
                                ? '#34d399'
                                : '#1e3a5f'
                            }
                            strokeWidth={16}
                          />
                          <text
                            x={anchor.x}
                            y={anchor.y}
                            fill="#7dd3fc"
                            fontSize="150"
                            fontFamily="monospace"
                            textAnchor="middle"
                          >
                            {sec.code}
                          </text>
                        </g>
                      );
                    })}

                    {/* Silueta de la estación Aegis-Hex */}
                    <rect
                      x={STATION_HULL_RECT.minX}
                      y={STATION_HULL_RECT.minY}
                      width={STATION_HULL_RECT.maxX - STATION_HULL_RECT.minX}
                      height={STATION_HULL_RECT.maxY - STATION_HULL_RECT.minY}
                      fill="#0c2536"
                      stroke="#38bdf8"
                      strokeWidth={28}
                    />

                    {/* Aliados (siempre visibles por transpondedor Aegis) */}
                    {players.map((ally) => (
                      <circle
                        key={ally.sessionId}
                        cx={ally.x}
                        cy={ally.y}
                        r={95}
                        fill={ally.colorHex || '#34d399'}
                        stroke="#ffffff"
                        strokeWidth={24}
                      />
                    ))}

                    {/* Amenazas Confirmadas dentro del alcance legítimo */}
                    {confirmedThreats.map((enemy) => (
                      <circle
                        key={enemy.id}
                        cx={enemy.x}
                        cy={enemy.y}
                        r={85}
                        fill="#ef4444"
                        stroke="#fecaca"
                        strokeWidth={20}
                      />
                    ))}

                    {/* Señales Desconocidas en banda exterior (posición aproximada cuantizada) */}
                    {unknownSignals.map((sig) => (
                      <g key={sig.id}>
                        <circle
                          cx={sig.approxX}
                          cy={sig.approxY}
                          r={110}
                          fill="rgba(245, 158, 11, 0.35)"
                          stroke="#fbbf24"
                          strokeWidth={20}
                        />
                      </g>
                    ))}
                  </svg>
                </div>

                <div className="mt-2 p-2 rounded-lg bg-[#051518] border border-teal-500/20 text-[10px] font-mono-tabular text-teal-200/80 space-y-0.5">
                  <div>
                    <span className="text-emerald-300 font-bold">
                      ● Aliados: {players.length}
                    </span>{' '}
                    ·{' '}
                    <span className="text-rose-300 font-bold">
                      ● Amenazas Confirmadas: {confirmedThreats.length}
                    </span>{' '}
                    ·{' '}
                    <span className="text-amber-300 font-bold">
                      ● Señales Incógnitas: {unknownSignals.length}
                    </span>
                  </div>
                  <div className="text-teal-200/65">
                    {undetectedCount > 0
                      ? `${undetectedCount} contacto(s) fuera del rango actual de sensores (${outerSignalRangePx} px) no se muestran en el radar. Eleva el Circuito Comms o ejecuta un escaneo de sector.`
                      : 'Todos los contactos del sector se encuentran dentro de la cobertura activa de sensores.'}
                  </div>
                </div>
              </div>

              {/* Lista de Sectores para Escaneo Activo */}
              <div className="lg:col-span-6 space-y-2.5">
                <div className="p-2.5 rounded-xl bg-[#051518]/90 border border-sky-500/25 flex items-center justify-between text-xs font-mono-tabular">
                  <span className="text-sky-200 font-bold">
                    Escáner Activo de Sectores (+
                    {STATION_COMMUNICATIONS_CONFIG.activeScanBoostRadiusBonusPx}{' '}
                    px por{' '}
                    {STATION_COMMUNICATIONS_CONFIG.sectorScanActiveBoostDurationMs /
                      1000}
                    s)
                  </span>
                  <span className="text-amber-300">
                    {sys.commsSectorScanCooldownMs > 0
                      ? `Enfriamiento: ${Math.ceil(sys.commsSectorScanCooldownMs / 1000)}s`
                      : 'LISTO'}
                  </span>
                </div>

                {STATION_SCAN_SECTORS_CATALOG.map((sector) => {
                  const canAfford =
                    economy.modules >=
                      STATION_COMMUNICATIONS_CONFIG.sectorScanCost.modules &&
                    economy.parts >=
                      STATION_COMMUNICATIONS_CONFIG.sectorScanCost.parts;
                  const onCooldown = sys.commsSectorScanCooldownMs > 0;
                  const isLastScanned = sys.lastScannedSectorId === sector.id;

                  return (
                    <div
                      key={sector.id}
                      className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                        isLastScanned
                          ? 'bg-sky-950/35 border-sky-400/65'
                          : 'bg-[#051518]/90 border-teal-500/25'
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-2 mb-0.5">
                          <span className="text-xs font-mono-tabular font-bold text-sky-300">
                            {sector.code} · {sector.name}
                          </span>
                          <span className="text-[10px] font-mono-tabular text-teal-200/70">
                            ({sector.boundsSummary})
                          </span>
                        </div>
                        <p className="text-[11px] text-teal-200/75 mb-1">
                          {sector.description}
                        </p>
                        <span className="text-[10px] font-mono-tabular text-amber-200/85">
                          Coste:{' '}
                          {STATION_COMMUNICATIONS_CONFIG.sectorScanCost.modules}{' '}
                          Mód ·{' '}
                          {STATION_COMMUNICATIONS_CONFIG.sectorScanCost.parts}{' '}
                          Pzs
                        </span>
                      </div>
                      <SciFiButton
                        size="sm"
                        tone="mint"
                        disabled={
                          onCooldown ||
                          !canAfford ||
                          !onExecuteCommunicationsAction
                        }
                        onClick={() =>
                          onExecuteCommunicationsAction?.({
                            action: 'SCAN_SECTOR',
                            sectorId: sector.id,
                          })
                        }
                        className="shrink-0"
                      >
                        <span>
                          {onCooldown
                            ? `CD ${Math.ceil(sys.commsSectorScanCooldownMs / 1000)}s`
                            : !canAfford
                              ? 'Sin Recursos'
                              : `Escanear ${sector.code}`}
                        </span>
                      </SciFiButton>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* PESTAÑA 2: SONDEO DE ANOMALÍAS Y ENLACE CON LABORATORIO */}
          {commsTab === 'ANOMALIES' && (
            <div className="space-y-3 mb-4">
              <div className="p-3 rounded-xl bg-[#051518]/90 border border-sky-500/25 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-bold text-sky-200">
                    Decodificador de Anomalías Cuánticas (Enlace Directo con
                    Laboratorio)
                  </span>
                  <p className="text-[11px] text-teal-200/75">
                    Sondea firmas anómalas del espacio profundo para transferir
                    trazas cuánticas directamente al catálogo de muestras del
                    Laboratorio.
                  </p>
                </div>
                <span className="font-mono-tabular font-bold text-amber-300">
                  {sys.commsAnomalyScanCooldownMs > 0
                    ? `Enfriamiento Sonda: ${Math.ceil(sys.commsAnomalyScanCooldownMs / 1000)}s`
                    : 'SONDA LISTA'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {STATION_ANOMALY_SIGNALS_CATALOG.map((anomaly) => {
                  const isDecoded = decodedAnomalySet.has(anomaly.id);
                  const canAfford =
                    economy.modules >=
                      STATION_COMMUNICATIONS_CONFIG.anomalyScanCost.modules &&
                    economy.parts >=
                      STATION_COMMUNICATIONS_CONFIG.anomalyScanCost.parts;
                  const onCooldown = sys.commsAnomalyScanCooldownMs > 0;
                  const unlockedSample = findLabSampleById(
                    anomaly.unlockedSampleId
                  );

                  return (
                    <div
                      key={anomaly.id}
                      className={`p-3.5 rounded-xl border flex flex-col justify-between gap-3 ${
                        isDecoded
                          ? 'bg-emerald-950/30 border-emerald-400/60'
                          : 'bg-[#051518]/92 border-sky-400/45'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="text-[10px] font-mono-tabular font-bold text-sky-300">
                            {anomaly.code} · {anomaly.frequencyLabel}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-mono-tabular font-bold ${
                              isDecoded
                                ? 'bg-emerald-500/25 text-emerald-200'
                                : 'bg-sky-500/20 text-sky-200'
                            }`}
                          >
                            {isDecoded ? 'DECODIFICADA' : 'SEÑAL ACTIVA'}
                          </span>
                        </div>
                        <h4 className="text-xs font-bold text-teal-50 mb-1">
                          {anomaly.name}
                        </h4>
                        <p className="text-[11px] text-teal-200/75 mb-2">
                          {anomaly.description}
                        </p>
                        <div className="p-2 rounded-lg bg-[#041013] border border-teal-500/20 text-[10px] font-mono-tabular space-y-1">
                          <div>Sector: {anomaly.sectorId}</div>
                          <div>
                            Coste Sondeo:{' '}
                            {
                              STATION_COMMUNICATIONS_CONFIG.anomalyScanCost
                                .modules
                            }{' '}
                            Mód ·{' '}
                            {
                              STATION_COMMUNICATIONS_CONFIG.anomalyScanCost
                                .parts
                            }{' '}
                            Pzs
                          </div>
                          <div className="text-purple-300 font-bold">
                            Muestra Lab: {unlockedSample?.code} (
                            {unlockedSample?.name})
                          </div>
                        </div>
                      </div>

                      <SciFiButton
                        size="sm"
                        tone={isDecoded ? 'mint' : 'amber'}
                        disabled={
                          onCooldown ||
                          !canAfford ||
                          !onExecuteCommunicationsAction
                        }
                        onClick={() =>
                          onExecuteCommunicationsAction?.({
                            action: 'SCAN_ANOMALY',
                            anomalyId: anomaly.id,
                          })
                        }
                        className="w-full"
                      >
                        <span>
                          {onCooldown
                            ? `Enfriamiento (${Math.ceil(sys.commsAnomalyScanCooldownMs / 1000)}s)`
                            : !canAfford
                              ? `Requiere ${STATION_COMMUNICATIONS_CONFIG.anomalyScanCost.modules} Mód · ${STATION_COMMUNICATIONS_CONFIG.anomalyScanCost.parts} Pzs`
                              : isDecoded
                                ? `Re-sincronizar Muestra ${unlockedSample?.code}`
                                : `Decodificar ${anomaly.code}`}
                        </span>
                      </SciFiButton>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* PESTAÑA 3: ALERTAS DE ESTACIÓN Y SEÑALES TÁCTICAS PREDEFINIDAS */}
          {commsTab === 'ALERTS_PINGS' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 mb-4">
              {/* Transmisor de Señales Tácticas Predefinidas (Sin chat libre) */}
              <div className="lg:col-span-6 space-y-2.5">
                <div className="p-3 rounded-xl bg-[#051518]/90 border border-sky-500/25">
                  <h4 className="text-xs font-bold text-sky-200 mb-0.5">
                    Transmisor de Señales Tácticas Predefinidas
                  </h4>
                  <p className="text-[11px] text-teal-200/75">
                    Emite avisos estructurados a toda la tripulación con tus
                    coordenadas actuales. No incluye chat de texto libre no
                    moderado.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-2">
                  {STATION_TACTICAL_PINGS_CATALOG.map((ping) => (
                    <div
                      key={ping.id}
                      className="p-2.5 rounded-xl bg-[#051518]/92 border border-teal-500/25 flex items-center justify-between gap-2"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-mono-tabular font-bold text-amber-200">
                            {ping.code} · {ping.label}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-[9px] font-mono-tabular text-sky-200">
                            {ping.category}
                          </span>
                        </div>
                        <p className="text-[11px] text-teal-200/80">
                          {ping.messageTemplate}
                        </p>
                      </div>
                      <SciFiButton
                        size="sm"
                        tone="mint"
                        disabled={!onExecuteCommunicationsAction}
                        onClick={() =>
                          onExecuteCommunicationsAction?.({
                            action: 'SEND_TACTICAL_PING',
                            pingId: ping.id,
                          })
                        }
                        className="shrink-0"
                      >
                        <span>Emitir</span>
                      </SciFiButton>
                    </div>
                  ))}
                </div>
              </div>

              {/* Panel de Alertas Activas Deduplicadas */}
              <div className="lg:col-span-6 space-y-2.5">
                <div className="p-3 rounded-xl bg-[#051518]/90 border border-amber-500/30 flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold text-amber-200">
                      Alertas Operativas de la Estación (Deduplicadas)
                    </h4>
                    <p className="text-[11px] text-teal-200/75">
                      Avisos automáticos del Reactor, Seguridad, Amenazas,
                      Laboratorio y Misiones.
                    </p>
                  </div>
                  <span className="px-2 py-1 rounded bg-amber-500/20 border border-amber-400/45 text-[10px] font-mono-tabular font-bold text-amber-200">
                    {sys.stationAlerts.length} activas
                  </span>
                </div>

                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                  {sys.stationAlerts.length === 0 ? (
                    <div className="p-4 rounded-xl bg-[#041013] border border-teal-500/20 text-xs text-teal-200/70 text-center">
                      No hay alertas activas pendientes. Todos los sistemas de
                      Aegis-Hex operan dentro de parámetros nominales.
                    </div>
                  ) : (
                    sys.stationAlerts.map((alert) => (
                      <div
                        key={alert.id}
                        className={`p-2.5 rounded-xl border text-xs font-mono-tabular ${
                          alert.severity === 'CRITICAL'
                            ? 'bg-rose-950/40 border-rose-400/65 text-rose-100'
                            : alert.severity === 'WARNING'
                              ? 'bg-amber-950/35 border-amber-400/60 text-amber-100'
                              : 'bg-[#051518]/90 border-sky-400/45 text-teal-100'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-0.5">
                          <span className="font-bold">
                            [{alert.category}] {alert.title}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-black/30 text-[9px] font-bold">
                            {alert.severity}
                          </span>
                        </div>
                        <p className="text-[11px] opacity-90">{alert.detail}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* PESTAÑA 4: HISTORIAL DE TRANSMISIONES Y COMUNICACIONES */}
          {commsTab === 'HISTORY' && (
            <div className="space-y-2 mb-4 max-h-72 overflow-y-auto pr-1">
              {sys.commsHistory.length === 0 ? (
                <div className="p-4 rounded-xl bg-[#041013] border border-teal-500/20 text-xs text-teal-200/70 text-center">
                  No se han registrado escaneos ni transmisiones tácticas en
                  esta sesión.
                </div>
              ) : (
                sys.commsHistory.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 rounded-xl bg-[#051518]/90 border border-sky-500/25 flex items-start justify-between gap-2 text-xs font-mono-tabular"
                  >
                    <div>
                      <div className="flex items-center gap-2 mb-0.5">
                        <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-[10px] font-bold text-sky-200">
                          {item.kind}
                        </span>
                        <span className="font-bold text-amber-200">
                          {item.actorName}
                        </span>
                      </div>
                      <p className="text-[11px] text-teal-100">{item.summary}</p>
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
              Comunicaciones Aegis-Hex · Radar autoritativo sujeto al Circuito
              Comms Nv.{sys.commsLevel}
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
  // MODAL I: TERMINAL DEL CENTRO DE OPERACIONES (OPERATIONS_CONSOLE)
  // ==========================================================================
  if (activeTerminal === 'OPERATIONS_CONSOLE') {
    const localPlayer = players.find((p) => p.sessionId === localSessionId);
    const isLocalHost = Boolean(localPlayer?.isHost);
    const activeDirective =
      findHostDirectiveById(sys.activeHostDirectiveId) ??
      STATION_HOST_DIRECTIVES_CATALOG[0];

    const { confirmedRadiusPx: confirmedRangePx } =
      computeStationRadarDetectionRangePx(
        sys.commsLevel,
        sys.commsScanBoostRemainingMs,
        sys.lastScannedSectorId
      );
    const lockedDoorSet = new Set(sys.lockedDoorIds);
    const forcedOpenDoorSet = new Set(sys.forcedOpenDoorIds);
    const alliedPositions = players.map((p) => ({ x: p.x, y: p.y }));

    const activeIndivMissionsSet = new Set(
      localPlayer?.activeIndividualMissionIds ?? []
    );
    const claimedMissionSet = new Set(
      localPlayer?.claimedMissionRewardIds ?? []
    );

    const confirmedThreats = telemetry.enemyRadarPoints.filter((enemy) => {
      return (
        classifyThreatOnStationRadar(
          enemy.x,
          enemy.y,
          sys.commsLevel,
          sys.commsScanBoostRemainingMs,
          sys.lastScannedSectorId,
          alliedPositions
        ).status === 'CONFIRMED'
      );
    });

    const filteredMissions = STATION_MISSIONS_CATALOG.filter(
      (m) =>
        opsMissionScopeFilter === 'ALL' || m.scope === opsMissionScopeFilter
    );

    const armedTurretsCount = Object.values(sys.turretStatesById).filter(
      (st) => st === 'ARMED'
    ).length;
    const occupiedPodsCount = Object.values(sys.medicalPodsById).filter(
      (p) => p.status === 'OCCUPIED'
    ).length;
    const dockedShipsCount = players.filter((p) => p.isShipDocked).length;
    const completedCoopProjectsCount = STATION_COOP_PROJECTS_CATALOG.filter(
      (p) => (sys.coopProjectsProgressById[p.id] ?? 0) >= p.requiredSteps
    ).length;

    return (
      <section
        aria-modal="true"
        role="dialog"
        aria-label="Terminal del Centro de Operaciones Aegis-Hex"
        className="pointer-events-auto fixed top-10 sm:top-14 left-1/2 -translate-x-1/2 z-30 w-full max-w-5xl px-2.5 sm:px-4"
      >
        <SciFiPanel
          variant="modal"
          className="p-4 sm:p-6 max-h-[calc(100dvh-3.5rem)] overflow-y-auto touch-scroll-y"
        >
          {/* Cabecera del Centro de Operaciones */}
          <div className="flex items-start justify-between gap-3 pb-3.5 mb-3.5 border-b border-teal-500/25">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-cyan-500/15 border border-cyan-400/55">
                <UiIcon name="SHIELD" size={20} />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-bold text-teal-50">
                  Centro de Operaciones y Mando Táctico · Aegis-Hex
                </h2>
                <p className="text-[11px] text-teal-200/70">
                  Mapa Táctico Integral · Estado de las 9 Instalaciones ·
                  Misiones Cooperativas e Individuales · Coordinación de
                  Tripulación
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-teal-900/40 transition-colors cursor-pointer"
              title="Cerrar Centro de Operaciones [F / ESC]"
              aria-label="Cerrar Centro de Operaciones"
            >
              <UiIcon name="CLOSE" size={16} />
            </button>
          </div>

          {/* Barra superior de Mando Operativo */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 p-3 rounded-xl bg-[#051518]/92 border border-cyan-500/35 text-xs mb-3.5">
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Directiva del Anfitrión
              </span>
              <span className="font-mono-tabular font-bold text-cyan-300">
                {activeDirective.code} · {activeDirective.name}
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Autoridad del Operador
              </span>
              <span
                className={`font-mono-tabular font-bold ${
                  isLocalHost ? 'text-amber-300' : 'text-teal-200'
                }`}
              >
                {isLocalHost ? 'ANFITRIÓN DE SALA' : 'TRIPULANTE TÁCTICO'}
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Reactor / Reserva
              </span>
              <span className="font-mono-tabular font-bold text-emerald-300">
                {sys.reactorStatus} ({sys.reactorReserveMw} MW)
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Alarma / Amenazas Radar
              </span>
              <span className="font-mono-tabular font-bold text-rose-300">
                {sys.securityAlarmLevel} · {confirmedThreats.length} conf.
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-teal-200/65">
                Tripulación Activa
              </span>
              <span className="font-mono-tabular font-bold text-sky-300">
                {players.length} Piloto(s) · {dockedShipsCount} Nave(s) en Bahía
              </span>
            </div>
          </div>

          {/* Selector de Pestañas del Centro de Operaciones */}
          <div
            role="tablist"
            aria-label="Secciones del Centro de Operaciones"
            className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 mb-4"
          >
            {(
              [
                { id: 'TACTICAL_MAP', label: '1. Mapa Táctico' },
                {
                  id: 'FACILITIES_STATUS',
                  label: '2. 9 Instalaciones',
                },
                {
                  id: 'MISSIONS',
                  label: `3. Contratos Sala (${STATION_MISSIONS_CATALOG.length})`,
                },
                {
                  id: 'CREW_DIRECTIVES',
                  label: `4. Tripulación (${players.length})`,
                },
                {
                  id: 'INVASION_DEFENSE',
                  label:
                    (invasion?.phase ?? 'STANDBY') !== 'STANDBY'
                      ? `5. Defensa (${INVASION_PHASE_LABELS[invasion!.phase]})`
                      : '5. Defensa e Invasiones',
                },
                {
                  id: 'MISSION_PROGRESSION',
                  label: '6. Misión y Progresión',
                },
              ] as const
            ).map((tab) => {
              const active = opsTab === tab.id;
              const isAlertTab =
                tab.id === 'INVASION_DEFENSE' &&
                ((invasion?.phase ?? 'STANDBY') !== 'STANDBY' ||
                  (invasion?.sabotages.length ?? 0) > 0);
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setOpsTab(tab.id)}
                  className={`px-3 py-2 rounded-xl text-xs font-mono-tabular font-bold border transition-colors cursor-pointer ${
                    active
                      ? isAlertTab
                        ? 'bg-rose-500/30 border-rose-400 text-rose-100 shadow'
                        : 'bg-cyan-500/25 border-cyan-400 text-cyan-100 shadow'
                      : isAlertTab
                        ? 'bg-rose-950/60 border-rose-400/70 text-rose-200 animate-pulse'
                        : 'bg-[#041013]/90 border-teal-500/25 text-teal-200/75 hover:border-teal-400/50'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* PESTAÑA 1: MAPA TÁCTICO INTEGRAL DE AEGIS-HEX */}
          {opsTab === 'TACTICAL_MAP' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 mb-4">
              <div className="lg:col-span-8 p-3 rounded-xl bg-[#041013] border border-cyan-500/35">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <span className="text-xs font-bold text-cyan-200">
                    Plano Táctico Autoritativo de Aegis-Hex (2400 × 2200 px)
                  </span>
                  <span className="text-[10px] font-mono-tabular text-teal-200/75">
                    9 Instalaciones · 30 Puertas · 8 Bahías · Escudo Sur ·
                    Tripulación
                  </span>
                </div>

                <div className="relative w-full aspect-[12/11] max-h-96 mx-auto rounded-xl bg-[#02080c] border border-cyan-500/25 overflow-hidden">
                  <svg
                    viewBox="1900 1850 2600 2400"
                    className="w-full h-full"
                    aria-label="Mapa táctico de la estación Aegis-Hex"
                  >
                    {/* Casco exterior */}
                    <rect
                      x={STATION_HULL_RECT.minX}
                      y={STATION_HULL_RECT.minY}
                      width={STATION_HULL_RECT.maxX - STATION_HULL_RECT.minX}
                      height={STATION_HULL_RECT.maxY - STATION_HULL_RECT.minY}
                      fill="#07131c"
                      stroke="#38bdf8"
                      strokeWidth={12}
                    />

                    {/* Las 9 Instalaciones */}
                    {STATION_ROOMS.map((room) => (
                      <g key={room.id}>
                        <rect
                          x={room.bounds.minX}
                          y={room.bounds.minY}
                          width={room.width}
                          height={room.height}
                          fill="#0b1f2e"
                          stroke="#22d3ee"
                          strokeWidth={8}
                        />
                        <text
                          x={room.centerX}
                          y={room.bounds.minY + 55}
                          fill="#e0f2fe"
                          fontSize="44"
                          fontFamily="monospace"
                          fontWeight="bold"
                          textAnchor="middle"
                        >
                          {room.shortLabel}
                        </text>
                      </g>
                    ))}

                    {/* Las 8 Bahías del Hangar B-1..B-8 */}
                    {HANGAR_BAYS.map((bay) => {
                      const owner = playerByBayIndex.get(bay.index);
                      return (
                        <g key={bay.code}>
                          <circle
                            cx={bay.shipX}
                            cy={bay.shipY}
                            r={bay.bayRadiusPx}
                            fill={
                              owner?.isShipDocked
                                ? 'rgba(16, 185, 129, 0.25)'
                                : 'rgba(15, 23, 42, 0.6)'
                            }
                            stroke={owner ? owner.colorHex : '#fbbf24'}
                            strokeWidth={8}
                          />
                          <text
                            x={bay.shipX}
                            y={bay.shipY + 14}
                            fill="#fde68a"
                            fontSize="36"
                            fontFamily="monospace"
                            textAnchor="middle"
                          >
                            {bay.code}
                          </text>
                        </g>
                      );
                    })}

                    {/* Las 30 Puertas Interiores codificadas por estado */}
                    {STATION_INTERIOR_DOORS.map((door) => {
                      const isLocked = lockedDoorSet.has(door.id);
                      const isForcedOpen = forcedOpenDoorSet.has(door.id);
                      const color = isLocked
                        ? '#ef4444'
                        : isForcedOpen
                          ? '#f59e0b'
                          : '#38bdf8';
                      return (
                        <rect
                          key={door.id}
                          x={door.leafRect.minX}
                          y={door.leafRect.minY}
                          width={door.leafRect.maxX - door.leafRect.minX}
                          height={door.leafRect.maxY - door.leafRect.minY}
                          fill={color}
                        />
                      );
                    })}

                    {/* Escudo Magnético Sur */}
                    <rect
                      x={STATION_SOUTH_MAGNETIC_SHIELD.leafRect.minX}
                      y={STATION_SOUTH_MAGNETIC_SHIELD.leafRect.minY}
                      width={
                        STATION_SOUTH_MAGNETIC_SHIELD.leafRect.maxX -
                        STATION_SOUTH_MAGNETIC_SHIELD.leafRect.minX
                      }
                      height={
                        STATION_SOUTH_MAGNETIC_SHIELD.leafRect.maxY -
                        STATION_SOUTH_MAGNETIC_SHIELD.leafRect.minY
                      }
                      fill="#0ea5e9"
                    />

                    {/* 4 Torretas Interiores */}
                    {STATION_INTERIOR_TURRETS.map((tur) => {
                      const st = sys.turretStatesById[tur.id];
                      return (
                        <circle
                          key={tur.id}
                          cx={tur.x}
                          cy={tur.y}
                          r={22}
                          fill={
                            st === 'ARMED'
                              ? '#ef4444'
                              : st === 'STANDBY'
                                ? '#f59e0b'
                                : '#475569'
                          }
                        />
                      );
                    })}

                    {/* Brechas de Invasión, Dispositivos Saboteadores y Sistemas Dañados (Etapa 5.3) */}
                    {(invasion?.breaches ?? [])
                      .filter((b) => b.status !== 'SEALED')
                      .map((br) => (
                        <g key={br.pointId}>
                          <circle
                            cx={br.x}
                            cy={br.y}
                            r={52}
                            fill={
                              br.status === 'OPEN'
                                ? 'rgba(239, 68, 68, 0.35)'
                                : 'rgba(245, 158, 11, 0.28)'
                            }
                            stroke={br.status === 'OPEN' ? '#ef4444' : '#f59e0b'}
                            strokeWidth={12}
                          />
                          <text
                            x={br.x}
                            y={br.y - 62}
                            fill={br.status === 'OPEN' ? '#fca5a5' : '#fde047'}
                            fontSize="34"
                            fontFamily="monospace"
                            fontWeight="bold"
                            textAnchor="middle"
                          >
                            {br.status === 'OPEN' ? 'BRECHA' : 'ALERTA'}
                          </text>
                        </g>
                      ))}

                    {(invasion?.sabotageDevices ?? [])
                      .filter((d) => d.active)
                      .map((dev) => (
                        <circle
                          key={dev.id}
                          cx={dev.x}
                          cy={dev.y}
                          r={30}
                          fill="#facc15"
                          stroke="#ef4444"
                          strokeWidth={10}
                        />
                      ))}

                    {(invasion?.damagedSystems ?? [])
                      .filter((d) => d.integrityPct < 100)
                      .map((dmg) => (
                        <rect
                          key={dmg.id}
                          x={dmg.x - 24}
                          y={dmg.y - 24}
                          width={48}
                          height={48}
                          fill="rgba(249, 115, 22, 0.45)"
                          stroke="#fb923c"
                          strokeWidth={8}
                        />
                      ))}

                    {/* Tripulantes aliados (Naves y Pilotos) */}
                    {players.map((p) => (
                      <g key={p.sessionId}>
                        <circle
                          cx={p.x}
                          cy={p.y}
                          r={34}
                          fill={p.colorHex || '#34d399'}
                          stroke="#ffffff"
                          strokeWidth={10}
                        />
                        <text
                          x={p.x}
                          y={p.y - 46}
                          fill="#ffffff"
                          fontSize="36"
                          fontFamily="monospace"
                          textAnchor="middle"
                        >
                          {p.name}
                        </text>
                      </g>
                    ))}
                  </svg>
                </div>
              </div>

              {/* Resumen táctico lateral del mapa */}
              <div className="lg:col-span-4 space-y-2.5">
                <div className="p-3 rounded-xl bg-[#051518]/92 border border-cyan-500/30 space-y-1.5 text-xs font-mono-tabular">
                  <h4 className="font-bold text-cyan-200">
                    Leyenda Táctica en Vivo
                  </h4>
                  <div className="flex justify-between text-[11px]">
                    <span className="text-sky-300">Puertas Automáticas:</span>
                    <span>
                      {STATION_INTERIOR_DOORS.length -
                        sys.lockedDoorIds.length -
                        sys.forcedOpenDoorIds.length}{' '}
                      / 30
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px]">
                    <span className="text-amber-300">
                      Puertas Abiertas Fijas:
                    </span>
                    <span>{sys.forcedOpenDoorIds.length}</span>
                  </div>
                  <div className="flex justify-between text-[11px]">
                    <span className="text-rose-300">Puertas Bloqueadas:</span>
                    <span>{sys.lockedDoorIds.length}</span>
                  </div>
                  <div className="flex justify-between text-[11px]">
                    <span className="text-emerald-300">
                      Bahías con Nave Atracada:
                    </span>
                    <span>{dockedShipsCount} / 8</span>
                  </div>
                  <div className="flex justify-between text-[11px]">
                    <span className="text-amber-200">
                      Torretas Armadas (TUR-1..4):
                    </span>
                    <span>{armedTurretsCount} / 4</span>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-[#051518]/92 border border-teal-500/25 space-y-1.5 text-xs">
                  <h4 className="font-bold text-teal-100">
                    Cobertura de Sensores y Amenazas
                  </h4>
                  <p className="text-[11px] text-teal-200/75">
                    Alcance confirmado de Comunicaciones:{' '}
                    <strong className="text-sky-300">
                      {confirmedRangePx} px
                    </strong>{' '}
                    (Circuito Comms Nv.{sys.commsLevel}).
                  </p>
                  <div className="p-2 rounded-lg bg-[#041013] border border-teal-500/20 text-[11px] font-mono-tabular">
                    {confirmedThreats.length === 0 ? (
                      <span className="text-emerald-300">
                        0 amenazas confirmadas dentro del perímetro de sensores.
                      </span>
                    ) : (
                      <div className="space-y-1">
                        <span className="text-rose-300 font-bold block">
                          {confirmedThreats.length} amenaza(s) confirmada(s):
                        </span>
                        {confirmedThreats.slice(0, 4).map((t) => (
                          <div
                            key={t.id}
                            className="flex justify-between text-[10px] text-teal-100"
                          >
                            <span>{t.archetypeId}</span>
                            <span>
                              ({t.x}, {t.y}) · {t.aiState}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* PESTAÑA 2: ESTADO EN TIEMPO REAL DE LAS 9 INSTALACIONES */}
          {opsTab === 'FACILITIES_STATUS' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
              {/* 1. Centro de Operaciones */}
              <div className="p-3 rounded-xl bg-[#051518]/92 border border-cyan-400/50 space-y-1 text-xs">
                <div className="flex items-center justify-between font-mono-tabular">
                  <span className="font-bold text-cyan-300">
                    1. CENTRO OPERACIONES
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-[9px] text-emerald-200 font-bold">
                    EN LÍNEA
                  </span>
                </div>
                <p className="text-[11px] text-teal-200/80">
                  Directiva: {activeDirective.name}
                </p>
                <p className="text-[10px] font-mono-tabular text-teal-200/70">
                  Eventos registrados: {sys.operationsHistory.length}
                </p>
              </div>

              {/* 2. Hangar Principal */}
              <div className="p-3 rounded-xl bg-[#051518]/92 border border-amber-400/45 space-y-1 text-xs">
                <div className="flex items-center justify-between font-mono-tabular">
                  <span className="font-bold text-amber-300">
                    2. HANGAR PRINCIPAL
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-[9px] text-emerald-200 font-bold">
                    {dockedShipsCount}/8 ATRACADAS
                  </span>
                </div>
                <p className="text-[11px] text-teal-200/80">
                  Escudo Magnético Sur: Circuito Nv.{sys.shieldsLevel}
                </p>
                <p className="text-[10px] font-mono-tabular text-teal-200/70">
                  Reparación pasiva en bahía: +
                  {PASSIVE_BAY_REPAIR_PERCENT_PER_SEC}% HP/s
                </p>
              </div>

              {/* 3. Taller de Ingeniería */}
              <div className="p-3 rounded-xl bg-[#051518]/92 border border-orange-400/45 space-y-1 text-xs">
                <div className="flex items-center justify-between font-mono-tabular">
                  <span className="font-bold text-orange-300">
                    3. TALLER INGENIERÍA
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-[9px] text-sky-200 font-bold">
                    {currentCalibration.code}
                  </span>
                </div>
                <p className="text-[11px] text-teal-200/80">
                  Chasis: {currentEvoDef.name} (Nv.{telemetry.level})
                </p>
                <p className="text-[10px] font-mono-tabular text-teal-200/70">
                  Módulos Aux comprados: {economy.purchasedSkillIds.length}/4
                </p>
              </div>

              {/* 4. Reactor Central */}
              <div className="p-3 rounded-xl bg-[#051518]/92 border border-emerald-400/45 space-y-1 text-xs">
                <div className="flex items-center justify-between font-mono-tabular">
                  <span className="font-bold text-emerald-300">
                    4. REACTOR CENTRAL
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-[9px] text-emerald-200 font-bold">
                    {sys.reactorStatus}
                  </span>
                </div>
                <p className="text-[11px] text-teal-200/80">
                  Carga: {sys.reactorConsumptionMw}/{sys.reactorCapacityMw} MW
                  (Reserva {sys.reactorReserveMw} MW)
                </p>
                <p className="text-[10px] font-mono-tabular text-teal-200/70">
                  Temp: {sys.reactorTemperatureC.toFixed(1)}°C · Circuitos E
                  {sys.shieldsLevel}/C{sys.commsLevel}/S{sys.supportLevel}/D
                  {sys.defenseLevel}
                </p>
              </div>

              {/* 5. Centro de Seguridad */}
              <div className="p-3 rounded-xl bg-[#051518]/92 border border-rose-400/45 space-y-1 text-xs">
                <div className="flex items-center justify-between font-mono-tabular">
                  <span className="font-bold text-rose-300">
                    5. CENTRO SEGURIDAD
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-[9px] text-rose-200 font-bold">
                    {sys.securityAlarmLevel}
                  </span>
                </div>
                <p className="text-[11px] text-teal-200/80">
                  Cámaras: {sys.activeCameraIds.length}/6 · Torretas armadas:{' '}
                  {armedTurretsCount}/4
                </p>
                <p className="text-[10px] font-mono-tabular text-teal-200/70">
                  Puertas: {sys.lockedDoorIds.length} bloq. ·{' '}
                  {sys.forcedOpenDoorIds.length} abiertas
                </p>
              </div>

              {/* 6. Enfermería */}
              <div className="p-3 rounded-xl bg-[#051518]/92 border border-teal-400/45 space-y-1 text-xs">
                <div className="flex items-center justify-between font-mono-tabular">
                  <span className="font-bold text-teal-300">6. ENFERMERÍA</span>
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-[9px] text-emerald-200 font-bold">
                    {4 - occupiedPodsCount}/4 LIBRES
                  </span>
                </div>
                <p className="text-[11px] text-teal-200/80">
                  Salud Piloto: {Math.round(pilotCurrentHp)}/
                  {Math.round(pilotMaxHp)} HP · Botiquines:{' '}
                  {localPlayer?.medkitsCount ?? 0}
                </p>
                <p className="text-[10px] font-mono-tabular text-teal-200/70">
                  Protocolo: {localPlayer?.emergencyProtocolId ?? 'STANDARD_TRIAGE'}
                </p>
              </div>

              {/* 7. Arsenal */}
              <div className="p-3 rounded-xl bg-[#051518]/92 border border-amber-500/45 space-y-1 text-xs">
                <div className="flex items-center justify-between font-mono-tabular">
                  <span className="font-bold text-amber-200">7. ARSENAL</span>
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-[9px] text-amber-200 font-bold">
                    SLOT {localPlayer?.activeLoadoutSlotId ?? 'ALPHA'}
                  </span>
                </div>
                <p className="text-[11px] text-teal-200/80">
                  Arma: {localPlayer?.equippedWeaponId ?? 'PULSE_CARBINE'}
                </p>
                <p className="text-[10px] font-mono-tabular text-teal-200/70">
                  Reserva munición: {localPlayer?.configuredAmmoReserve ?? 120}{' '}
                  cargas
                </p>
              </div>

              {/* 8. Laboratorio */}
              <div className="p-3 rounded-xl bg-[#051518]/92 border border-purple-400/45 space-y-1 text-xs">
                <div className="flex items-center justify-between font-mono-tabular">
                  <span className="font-bold text-purple-300">
                    8. LABORATORIO
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-[9px] text-purple-200 font-bold">
                    {localPlayer?.completedResearchIds.length ?? 0}/10 NODOS
                  </span>
                </div>
                <p className="text-[11px] text-teal-200/80">
                  Muestras analizadas:{' '}
                  {localPlayer?.analyzedLabSampleIds.length ?? 0}/
                  {STATION_LAB_SAMPLES_CATALOG.length}
                </p>
                <p className="text-[10px] font-mono-tabular text-teal-200/70">
                  Proyectos Coop completados: {completedCoopProjectsCount}/
                  {STATION_COOP_PROJECTS_CATALOG.length}
                </p>
              </div>

              {/* 9. Comunicaciones */}
              <div className="p-3 rounded-xl bg-[#051518]/92 border border-sky-400/45 space-y-1 text-xs">
                <div className="flex items-center justify-between font-mono-tabular">
                  <span className="font-bold text-sky-300">
                    9. COMUNICACIONES
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-[9px] text-sky-200 font-bold">
                    RADAR {confirmedRangePx} PX
                  </span>
                </div>
                <p className="text-[11px] text-teal-200/80">
                  Anomalías decodificadas: {sys.decodedAnomalyIds.length}/
                  {STATION_ANOMALY_SIGNALS_CATALOG.length}
                </p>
                <p className="text-[10px] font-mono-tabular text-teal-200/70">
                  Alertas activas: {sys.stationAlerts.length}
                </p>
              </div>
            </div>
          )}

          {/* PESTAÑA 3: MISIONES Y OBJETIVOS COOPERATIVOS E INDIVIDUALES */}
          {opsTab === 'MISSIONS' && (
            <div className="space-y-3.5 mb-4">
              <div className="p-3 rounded-xl bg-[#051518]/90 border border-cyan-500/25 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-bold text-cyan-200">
                    Contratos Operativos y Misiones Cooperativas (Validación en
                    Servidor)
                  </span>
                  <p className="text-[11px] text-teal-200/75">
                    Activa objetivos individuales o cooperativos de sala. Las
                    misiones estratégicas marcadas con [SOLO ANFITRIÓN]
                    requieren autorización del host. Cada recompensa solo puede
                    reclamarse una vez por jugador.
                  </p>
                </div>
                <div className="flex gap-1.5">
                  {(
                    [
                      { id: 'ALL', label: 'Todas (6)' },
                      { id: 'INDIVIDUAL', label: 'Individuales (3)' },
                      { id: 'COOPERATIVE', label: 'Cooperativas (3)' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setOpsMissionScopeFilter(f.id)}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-mono-tabular font-bold border cursor-pointer ${
                        opsMissionScopeFilter === f.id
                          ? 'bg-cyan-500/30 border-cyan-400 text-cyan-100'
                          : 'bg-[#041013] border-teal-500/25 text-teal-200/75 hover:border-teal-400'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {filteredMissions.map((mission) => {
                  const isClaimed = claimedMissionSet.has(mission.id);
                  const isCoop = mission.scope === 'COOPERATIVE';
                  const coopState = sys.coopMissionsById[mission.id] ?? {
                    status: 'AVAILABLE',
                    progress: 0,
                  };
                  const indivProgress =
                    localPlayer?.individualMissionProgressById[mission.id] ?? 0;
                  const isIndivActive = activeIndivMissionsSet.has(mission.id);

                  const progress = isCoop ? coopState.progress : indivProgress;
                  const isCompleted =
                    (isCoop && coopState.status === 'COMPLETED') ||
                    progress >= mission.targetProgress;
                  const isActive = isCoop
                    ? coopState.status === 'ACTIVE' || isCompleted
                    : isIndivActive || isCompleted;

                  const pct = Math.min(
                    100,
                    Math.round((progress / mission.targetProgress) * 100)
                  );
                  const blockedByHostPerm =
                    mission.requiresHostAuthorization && !isLocalHost;

                  return (
                    <div
                      key={mission.id}
                      className={`p-3.5 rounded-xl border flex flex-col justify-between gap-2.5 ${
                        isClaimed
                          ? 'bg-emerald-950/30 border-emerald-400/60'
                          : isCompleted
                            ? 'bg-amber-950/35 border-amber-400/75 ring-1 ring-amber-400/35'
                            : isActive
                              ? 'bg-[#051518]/92 border-cyan-400/55'
                              : 'bg-[#030d10]/85 border-teal-500/25'
                      }`}
                    >
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1">
                          <span className="text-[10px] font-mono-tabular font-bold text-cyan-300">
                            {mission.code} ·{' '}
                            {isCoop ? 'COOPERATIVA DE SALA' : 'INDIVIDUAL'}
                          </span>
                          <div className="flex items-center gap-1">
                            {mission.requiresHostAuthorization && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/25 text-amber-200 border border-amber-400/45 text-[9px] font-mono-tabular font-bold">
                                SOLO ANFITRIÓN
                              </span>
                            )}
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-mono-tabular font-bold ${
                                isClaimed
                                  ? 'bg-emerald-500/25 text-emerald-200'
                                  : isCompleted
                                    ? 'bg-amber-500/30 text-amber-100'
                                    : isActive
                                      ? 'bg-cyan-500/25 text-cyan-200'
                                      : 'bg-slate-900 text-slate-400'
                              }`}
                            >
                              {isClaimed
                                ? 'RECOMPENSA RECLAMADA'
                                : isCompleted
                                  ? 'LISTA PARA RECLAMAR'
                                  : isActive
                                    ? `ACTIVA (${progress}/${mission.targetProgress})`
                                    : 'DISPONIBLE'}
                            </span>
                          </div>
                        </div>

                        <h4 className="text-xs font-bold text-teal-50 mb-0.5">
                          {mission.name}
                        </h4>
                        <p className="text-[10px] text-cyan-200/80 mb-1">
                          {mission.subtitle}
                        </p>
                        <p className="text-[11px] text-teal-200/75 mb-1.5">
                          {mission.description}
                        </p>
                        <div className="text-[11px] text-amber-200/90 mb-2">
                          Objetivo: {mission.objectiveStepsLabel.join(' · ')}
                        </div>

                        <div className="h-2 rounded-full bg-slate-950 border border-cyan-500/30 overflow-hidden mb-2">
                          <div
                            className="h-full bg-gradient-to-r from-cyan-500 to-emerald-400 transition-all duration-200"
                            style={{ width: `${pct}%` }}
                          />
                        </div>

                        <div className="p-2 rounded-lg bg-[#041013] border border-teal-500/20 text-[10px] font-mono-tabular flex flex-wrap items-center justify-between gap-2">
                          <span className="text-teal-200/80">
                            Progreso: {progress} / {mission.targetProgress} (
                            {pct}%)
                          </span>
                          <span className="text-emerald-300 font-bold">
                            Recompensa: +{mission.reward.parts} Pzs · +
                            {mission.reward.modules} Mód
                          </span>
                        </div>
                      </div>

                      {isClaimed ? (
                        <SciFiButton
                          size="sm"
                          tone="mint"
                          disabled
                          className="w-full"
                        >
                          <span>
                            Recompensa Reclamada (Protegido contra duplicación)
                          </span>
                        </SciFiButton>
                      ) : isCompleted ? (
                        <SciFiButton
                          size="sm"
                          tone="mint"
                          disabled={!onExecuteOperationsAction}
                          onClick={() =>
                            onExecuteOperationsAction?.({
                              action: 'CLAIM_MISSION_REWARD',
                              missionId: mission.id,
                            })
                          }
                          className="w-full"
                        >
                          <span>
                            Reclamar Recompensa (+{mission.reward.parts} Pzs · +
                            {mission.reward.modules} Mód)
                          </span>
                        </SciFiButton>
                      ) : !isActive ? (
                        <SciFiButton
                          size="sm"
                          tone="amber"
                          disabled={
                            blockedByHostPerm || !onExecuteOperationsAction
                          }
                          onClick={() =>
                            onExecuteOperationsAction?.({
                              action: 'START_MISSION',
                              missionId: mission.id,
                            })
                          }
                          className="w-full"
                        >
                          <span>
                            {blockedByHostPerm
                              ? 'Requiere Autorización del Anfitrión de Sala'
                              : `Activar Misión ${mission.code}`}
                          </span>
                        </SciFiButton>
                      ) : (
                        <SciFiButton
                          size="sm"
                          tone="mint"
                          disabled={!onExecuteOperationsAction}
                          onClick={() =>
                            onExecuteOperationsAction?.({
                              action: 'ADVANCE_MISSION_OBJECTIVE',
                              missionId: mission.id,
                            })
                          }
                          className="w-full"
                        >
                          <span>Registrar Hito Operativo (+1)</span>
                        </SciFiButton>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* PESTAÑA 4: COORDINACIÓN DE TRIPULACIÓN, DIRECTIVAS DEL ANFITRIÓN E HISTORIAL */}
          {opsTab === 'CREW_DIRECTIVES' && (
            <div className="space-y-3.5 mb-4">
              {/* Directivas Estratégicas del Anfitrión */}
              <div className="p-3.5 rounded-xl bg-[#051518]/92 border border-cyan-500/35">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                  <div>
                    <h4 className="text-xs font-bold text-cyan-200">
                      Directivas Estratégicas del Centro de Operaciones
                    </h4>
                    <p className="text-[11px] text-teal-200/75">
                      {isLocalHost
                        ? 'Como anfitrión de la sala, puedes establecer la directiva prioritaria para toda la tripulación.'
                        : 'Solo el anfitrión de la sala puede modificar la directiva estratégica activa.'}
                    </p>
                  </div>
                  <span className="px-2 py-1 rounded bg-cyan-500/20 border border-cyan-400/45 text-[10px] font-mono-tabular font-bold text-cyan-200">
                    Activa: {activeDirective.code}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {STATION_HOST_DIRECTIVES_CATALOG.map((dir) => {
                    const isSelected = sys.activeHostDirectiveId === dir.id;
                    return (
                      <div
                        key={dir.id}
                        className={`p-3 rounded-xl border flex flex-col justify-between gap-2 ${
                          isSelected
                            ? 'bg-cyan-950/35 border-cyan-400/75'
                            : 'bg-[#041013] border-teal-500/25'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between text-[10px] font-mono-tabular mb-0.5">
                            <span className="font-bold text-cyan-300">
                              {dir.code} · {dir.recommendedFacilities}
                            </span>
                            {isSelected && (
                              <span className="text-emerald-300 font-bold">
                                ACTIVA
                              </span>
                            )}
                          </div>
                          <h5 className="text-xs font-bold text-teal-50">
                            {dir.name}
                          </h5>
                          <p className="text-[11px] text-teal-200/75">
                            {dir.summary}
                          </p>
                        </div>
                        <SciFiButton
                          size="sm"
                          tone={isSelected ? 'mint' : 'amber'}
                          disabled={
                            isSelected ||
                            !isLocalHost ||
                            !onExecuteOperationsAction
                          }
                          onClick={() =>
                            onExecuteOperationsAction?.({
                              action: 'SET_HOST_DIRECTIVE',
                              directiveId: dir.id,
                            })
                          }
                          className="w-full"
                        >
                          <span>
                            {isSelected
                              ? 'Directiva en Vigor'
                              : !isLocalHost
                                ? 'Reservado al Anfitrión'
                                : `Activar ${dir.code}`}
                          </span>
                        </SciFiButton>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Estado de la Tripulación Conectada (Solo lectura, aislamiento garantizado) */}
              <div className="p-3.5 rounded-xl bg-[#051518]/92 border border-teal-500/30">
                <h4 className="text-xs font-bold text-teal-100 mb-2">
                  Manifiesto de Tripulación en Sala ({players.length} Piloto(s))
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {players.map((p) => {
                    const bay = getHangarBayByIndex(p.assignedBayIndex);
                    return (
                      <div
                        key={p.sessionId}
                        className="p-2.5 rounded-xl bg-[#041013] border border-teal-500/25 flex items-center justify-between gap-2 text-xs font-mono-tabular"
                      >
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span
                              className="w-2.5 h-2.5 rounded-full inline-block"
                              style={{ backgroundColor: p.colorHex }}
                            />
                            <span className="font-bold text-teal-50">
                              {p.name}
                            </span>
                            {p.isHost && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/25 text-amber-200 text-[9px] font-bold">
                                HOST
                              </span>
                            )}
                            {p.sessionId === localSessionId && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/25 text-emerald-200 text-[9px] font-bold">
                                TÚ
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-teal-200/75 mt-0.5">
                            Modo:{' '}
                            <strong className="text-sky-300">
                              {p.controlMode === 'PILOT'
                                ? 'PILOTO A PIE'
                                : 'NAVE'}
                            </strong>{' '}
                            · Bahía: {bay.code} · Pos: ({Math.round(p.x)},{' '}
                            {Math.round(p.y)})
                          </div>
                        </div>
                        <div className="text-right text-[10px]">
                          <div className="text-emerald-300">
                            Nave: {Math.round(p.shipCurrentHp)}/
                            {Math.round(p.shipMaxHp)} HP
                          </div>
                          <div className="text-sky-300">
                            Piloto: {Math.round(p.pilotCurrentHp)}/
                            {Math.round(p.pilotMaxHp)} HP
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Historial Operativo de la Sala */}
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                <h4 className="text-xs font-bold text-teal-100">
                  Bitácora del Centro de Operaciones (
                  {sys.operationsHistory.length})
                </h4>
                {sys.operationsHistory.length === 0 ? (
                  <div className="p-3 rounded-xl bg-[#041013] border border-teal-500/20 text-xs text-teal-200/70 text-center">
                    No se han registrado operaciones tácticas todavía.
                  </div>
                ) : (
                  sys.operationsHistory.map((op) => (
                    <div
                      key={op.id}
                      className="p-2.5 rounded-xl bg-[#051518]/90 border border-cyan-500/25 flex items-start justify-between gap-2 text-xs font-mono-tabular"
                    >
                      <div>
                        <div className="flex items-center gap-2 mb-0.5">
                          <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-[10px] font-bold text-cyan-200">
                            {op.category}
                          </span>
                          <span className="font-bold text-amber-200">
                            {op.actorName}
                          </span>
                        </div>
                        <p className="text-[11px] text-teal-100">
                          {op.summary}
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* PESTAÑA 5: DEFENSA DE AEGIS-HEX, INVASIONES, SABOTAJES Y OBJETIVOS COOPERATIVOS (ETAPA 5.3) */}
          {opsTab === 'INVASION_DEFENSE' &&
            (() => {
              const inv = invasion ?? createInitialInvasionSnapshot();
              const isInvasionActive = inv.phase !== 'STANDBY';
              const activeDamaged = inv.damagedSystems.filter(
                (d) => d.integrityPct < 100
              );
              const activeDevices = inv.sabotageDevices.filter((d) => d.active);
              return (
                <div className="space-y-3.5 mb-4">
                  {/* Resumen General de Defensa + Controles de Anfitrión */}
                  <div className="p-3.5 rounded-xl bg-[#051518]/95 border border-rose-500/40 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-rose-200">
                            Sistema de Defensa Dinámica · Aegis-Hex
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-mono-tabular font-bold ${
                              isInvasionActive
                                ? 'bg-rose-500/30 border border-rose-400/70 text-rose-100'
                                : 'bg-emerald-500/20 border border-emerald-400/50 text-emerald-200'
                            }`}
                          >
                            {INVASION_PHASE_LABELS[inv.phase]}
                          </span>
                        </div>
                        <p className="text-[11px] text-teal-200/75 mt-0.5">
                          {isInvasionActive
                            ? `Sector afectado: ${inv.activeSectorLabel || 'Perímetro'} · Invasores activos: ${inv.invadersRemaining} · Abatidos: ${inv.invadersDefeated} · Fase restante: ${Math.ceil(inv.phaseRemainingMs / 1000)}s`
                            : `Estación segura en vigilancia. Próxima ventana de detección en ~${Math.ceil(inv.nextInvasionCooldownMs / 1000)}s.`}
                        </p>
                      </div>
                      <div className="text-right font-mono-tabular">
                        <span className="block text-[10px] text-teal-200/65">
                          Nivel de Amenaza
                        </span>
                        <span
                          className={`text-sm font-bold ${
                            inv.threatLevel >= 65
                              ? 'text-rose-300'
                              : inv.threatLevel >= 30
                                ? 'text-amber-300'
                                : 'text-emerald-300'
                          }`}
                        >
                          {inv.threatLevel}%
                        </span>
                      </div>
                    </div>

                    <div className="h-2 rounded-full bg-slate-950 border border-rose-500/35 overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-amber-400 via-orange-500 to-rose-500 transition-all duration-300"
                        style={{
                          width: `${Math.min(100, Math.max(0, inv.threatLevel))}%`,
                        }}
                      />
                    </div>

                    {/* Controles de Intensidad y Simulacro (Solo Anfitrión) */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-teal-500/20">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-mono-tabular text-teal-200/75 mr-1">
                          Intensidad:
                        </span>
                        {(
                          ['LOW', 'NORMAL', 'HIGH', 'EXTREME'] as InvasionIntensity[]
                        ).map((lvl) => {
                          const cfg = INVASION_INTENSITY_CONFIG[lvl];
                          const selected = inv.intensity === lvl;
                          return (
                            <button
                              key={lvl}
                              type="button"
                              disabled={!isLocalHost || !onExecuteInvasionAction}
                              onClick={() =>
                                onExecuteInvasionAction?.({
                                  action: 'SET_INTENSITY',
                                  intensity: lvl,
                                })
                              }
                              className={`px-2 py-1 rounded-lg text-[10px] font-mono-tabular font-bold border transition-colors ${
                                selected
                                  ? 'bg-rose-500/30 border-rose-400 text-rose-100'
                                  : 'bg-[#041013] border-teal-500/25 text-teal-200/75 hover:border-teal-400'
                              } ${!isLocalHost ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                            >
                              {cfg.label}
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <SciFiButton
                          size="sm"
                          tone="amber"
                          disabled={
                            !isLocalHost ||
                            isInvasionActive ||
                            !onExecuteInvasionAction
                          }
                          onClick={() =>
                            onExecuteInvasionAction?.({
                              action: 'TRIGGER_INVASION',
                              intensity: inv.intensity,
                            })
                          }
                        >
                          <span>
                            {isLocalHost
                              ? 'Iniciar Simulacro de Invasión'
                              : 'Simulacro (Solo Anfitrión)'}
                          </span>
                        </SciFiButton>
                        {isInvasionActive && (
                          <SciFiButton
                            size="sm"
                            tone="mint"
                            disabled={!isLocalHost || !onExecuteInvasionAction}
                            onClick={() =>
                              onExecuteInvasionAction?.({
                                action: 'EMERGENCY_RECOVERY',
                              })
                            }
                          >
                            <span>Protocolo Estabilización</span>
                          </SciFiButton>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Objetivos Cooperativos de Defensa */}
                  <div className="p-3.5 rounded-xl bg-[#051518]/92 border border-cyan-500/35 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-cyan-200">
                        Objetivos Cooperativos de Defensa ({inv.objectives.length})
                      </h4>
                      <span className="text-[10px] font-mono-tabular text-teal-200/70">
                        Recursos: {economy.parts} Pzs · {economy.modules} Mód
                      </span>
                    </div>
                    {inv.objectives.length === 0 ? (
                      <div className="p-2.5 rounded-lg bg-[#041013] border border-teal-500/20 text-[11px] text-teal-200/70">
                        No hay objetivos de defensa activos. Se generarán automáticamente al iniciar una invasión.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {inv.objectives.map((obj) => {
                          const tpl = INVASION_OBJECTIVE_TEMPLATES[obj.type];
                          const pct = Math.min(
                            100,
                            Math.round(
                              (obj.progress / Math.max(1, obj.target)) * 100
                            )
                          );
                          return (
                            <div
                              key={obj.id}
                              className={`p-2.5 rounded-xl border space-y-1.5 text-xs ${
                                obj.completed
                                  ? 'bg-emerald-950/35 border-emerald-400/60'
                                  : 'bg-[#041013] border-cyan-500/30'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 font-mono-tabular">
                                <span className="font-bold text-teal-50">
                                  {obj.title}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                                    obj.completed
                                      ? 'bg-emerald-500/25 text-emerald-200'
                                      : 'bg-cyan-500/20 text-cyan-200'
                                  }`}
                                >
                                  {obj.completed
                                    ? 'COMPLETADO'
                                    : `${obj.progress}/${obj.target}`}
                                </span>
                              </div>
                              <p className="text-[11px] text-teal-200/75">
                                {obj.description}
                              </p>
                              <div className="h-1.5 rounded-full bg-slate-950 overflow-hidden">
                                <div
                                  className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <div className="flex justify-between text-[10px] font-mono-tabular text-teal-200/70">
                                <span>
                                  Colaboradores: {obj.contributorsCount}
                                </span>
                                <span className="text-emerald-300">
                                  +{tpl.rewardParts} Pzs · +{tpl.rewardModules}{' '}
                                  Mód
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Brechas, Sabotajes Activos y Sistemas Dañados */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                    {/* Brechas y Dispositivos Saboteadores */}
                    <div className="p-3.5 rounded-xl bg-[#051518]/92 border border-amber-500/35 space-y-2.5">
                      <h4 className="text-xs font-bold text-amber-200">
                        Brechas Perimetrales ({inv.breaches.length}) y Dispositivos ({activeDevices.length})
                      </h4>
                      {inv.breaches.length === 0 && activeDevices.length === 0 ? (
                        <div className="p-2.5 rounded-lg bg-[#041013] border border-teal-500/20 text-[11px] text-emerald-300">
                          Perímetro íntegro. Sin brechas ni cargas activas.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {inv.breaches.map((br) => (
                            <div
                              key={br.id}
                              className="p-2.5 rounded-xl bg-[#041013] border border-amber-500/30 flex items-center justify-between gap-2 text-xs font-mono-tabular"
                            >
                              <div>
                                <span className="font-bold text-amber-100 block">
                                  {br.label} ({br.status})
                                </span>
                                <span className="text-[10px] text-teal-200/70">
                                  {br.status === 'WARNING'
                                    ? `Apertura en ${Math.ceil(br.warningRemainingMs / 1000)}s`
                                    : br.status === 'OPEN'
                                      ? `Invasores desplegados: ${br.spawnedCount}`
                                      : 'Brecha sellada'}
                                </span>
                              </div>
                              {br.status === 'OPEN' && (
                                <SciFiButton
                                  size="sm"
                                  tone="mint"
                                  disabled={
                                    !onExecuteInvasionAction ||
                                    economy.parts < BREACH_SEAL_REPAIR_COST.parts ||
                                    economy.modules <
                                      BREACH_SEAL_REPAIR_COST.modules
                                  }
                                  onClick={() =>
                                    onExecuteInvasionAction?.({
                                      action: 'REPAIR_BREACH',
                                      breachId: br.id,
                                      useResources: true,
                                    })
                                  }
                                >
                                  <span>
                                    Sellar ({BREACH_SEAL_REPAIR_COST.parts}P/
                                    {BREACH_SEAL_REPAIR_COST.modules}M)
                                  </span>
                                </SciFiButton>
                              )}
                            </div>
                          ))}

                          {activeDevices.map((dev) => (
                            <div
                              key={dev.id}
                              className="p-2.5 rounded-xl bg-rose-950/35 border border-yellow-400/55 flex items-center justify-between gap-2 text-xs font-mono-tabular"
                            >
                              <div>
                                <span className="font-bold text-yellow-200 block">
                                  ⚠ {dev.label}
                                </span>
                                <span className="text-[10px] text-teal-200/75">
                                  Acércate a pie y pulsa [F] o desactiva aquí ·{' '}
                                  {Math.ceil(dev.remainingMs / 1000)}s
                                </span>
                              </div>
                              <SciFiButton
                                size="sm"
                                tone="amber"
                                disabled={!onExecuteInvasionAction}
                                onClick={() =>
                                  onExecuteInvasionAction?.({
                                    action: 'DISARM_DEVICE',
                                    deviceId: dev.id,
                                  })
                                }
                              >
                                <span>Desactivar</span>
                              </SciFiButton>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Sabotajes Activos y Sistemas Dañados Recuperables */}
                    <div className="p-3.5 rounded-xl bg-[#051518]/92 border border-rose-500/35 space-y-2.5">
                      <h4 className="text-xs font-bold text-rose-200">
                        Emergencias ({inv.sabotages.length}) y Sistemas Dañados ({activeDamaged.length})
                      </h4>
                      {inv.sabotages.length === 0 && activeDamaged.length === 0 ? (
                        <div className="p-2.5 rounded-lg bg-[#041013] border border-teal-500/20 text-[11px] text-emerald-300">
                          Todos los subsistemas de Aegis-Hex operan nominalmente.
                        </div>
                      ) : (
                        <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                          {inv.sabotages.map((sab) => {
                            const canAfford =
                              economy.parts >= sab.repairParts &&
                              economy.modules >= sab.repairModules;
                            return (
                              <div
                                key={sab.id}
                                className="p-2.5 rounded-xl bg-rose-950/30 border border-rose-400/45 flex items-center justify-between gap-2 text-xs font-mono-tabular"
                              >
                                <div>
                                  <span className="font-bold text-rose-200 block">
                                    {sab.name}
                                  </span>
                                  <span className="text-[10px] text-teal-200/75">
                                    Auto-recuperación:{' '}
                                    {Math.ceil(sab.remainingMs / 1000)}s
                                  </span>
                                </div>
                                <SciFiButton
                                  size="sm"
                                  tone="mint"
                                  disabled={!canAfford || !onExecuteInvasionAction}
                                  onClick={() =>
                                    onExecuteInvasionAction?.({
                                      action: 'RESOLVE_SABOTAGE',
                                      sabotageId: sab.id,
                                      useResources: true,
                                    })
                                  }
                                >
                                  <span>
                                    Reparar ({sab.repairParts}P/
                                    {sab.repairModules}M)
                                  </span>
                                </SciFiButton>
                              </div>
                            );
                          })}

                          {activeDamaged.map((dmg) => {
                            const canAfford =
                              economy.parts >= dmg.repairParts &&
                              economy.modules >= dmg.repairModules;
                            return (
                              <div
                                key={dmg.id}
                                className="p-2.5 rounded-xl bg-[#041013] border border-orange-400/45 flex items-center justify-between gap-2 text-xs font-mono-tabular"
                              >
                                <div>
                                  <span className="font-bold text-orange-200 block">
                                    {dmg.label}
                                  </span>
                                  <span className="text-[10px] text-teal-200/75">
                                    Auto-reparación:{' '}
                                    {Math.ceil(dmg.remainingAutoRecoverMs / 1000)}s
                                  </span>
                                </div>
                                <SciFiButton
                                  size="sm"
                                  tone="amber"
                                  disabled={!canAfford || !onExecuteInvasionAction}
                                  onClick={() =>
                                    onExecuteInvasionAction?.({
                                      action: 'REPAIR_SYSTEM',
                                      targetId: dmg.id,
                                      useResources: true,
                                    })
                                  }
                                >
                                  <span>
                                    Reparar ({dmg.repairParts}P/
                                    {dmg.repairModules}M)
                                  </span>
                                </SciFiButton>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Participación Cooperativa */}
                  {inv.participation.length > 0 && (
                    <div className="p-3 rounded-xl bg-[#051518]/92 border border-teal-500/30">
                      <h4 className="text-xs font-bold text-teal-100 mb-2">
                        Contribución Cooperativa de la Tripulación
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono-tabular">
                        {inv.participation.map((part) => (
                          <div
                            key={part.sessionId}
                            className="p-2 rounded-lg bg-[#041013] border border-teal-500/20 flex items-center justify-between"
                          >
                            <span className="font-bold text-teal-50">
                              {part.name}
                            </span>
                            <span className="text-teal-200/80">
                              Bajas: {part.invadersDefeated} · Rep:{' '}
                              {part.repairsCompleted} · Sab:{' '}
                              {part.sabotagesResolved}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

          {opsTab === 'MISSION_PROGRESSION' && (
            <AegisMissionsProgressionPanel
              missionsProgression={
                missionsProgression ?? createInitialMissionProgressionSnapshot()
              }
              localPlayerId={localPlayer?.playerId ?? ''}
              localPlayerName={localPlayer?.name ?? ''}
              onExecuteAction={onExecuteMissionProgressionAction}
            />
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
              Centro de Operaciones Aegis-Hex · Supervisión de las 9
              instalaciones y contratos validados en servidor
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
