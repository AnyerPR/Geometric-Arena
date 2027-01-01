import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Phaser from 'phaser';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Award,
  BatteryCharging,
  Box,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Crosshair,
  Hammer,
  Link2,
  Lock,
  LogOut,
  Map as MapIcon,
  Navigation,
  Pause,
  Pickaxe,
  Play,
  Radar,
  RotateCw,
  Save,
  Shield,
  Sparkles,
  Target,
  Trash2,
  Wrench,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  ENEMY_ARCHETYPE_SPECS,
  FRONTIER_ALL_BUILD_BLUEPRINTS,
  FRONTIER_BUILD_CATEGORIES,
  FRONTIER_CRAFTED_COMPONENTS,
  FRONTIER_DEFENSE_CONFIG,
  FRONTIER_EXPLORATION_CONFIG,
  FRONTIER_MINING_CONFIG,
  FRONTIER_REQUIRED_ENEMY_ARCHETYPES,
  FRONTIER_RESOURCE_DISPLAY_LABELS,
  FRONTIER_STORABLE_RESOURCE_KEYS,
  FRONTIER_WORKSTATION_RECIPES,
  FrontierOfflinePersistenceError,
  OfflineFrontierRoom,
  computeColonyStorageSummary,
  edgeSideLabelEs,
  getDepotUsedUnits,
  getEnemyVisualSpec,
  getFrontierBuildBlueprint,
  getFrontierMissionSpec,
  getRequiredRankForBlueprint,
  getRequiredRankForRecipe,
  getShipResourceAmount,
  getStructureArmor,
  getStructurePowerProfile,
  getStructureVisualSpec,
  hasEnoughResourcesForCost,
  hasResourcesForWorkstationRecipe,
  type BuildRotationDeg,
  type FrontierColonyEnergyGridStatus,
  type FrontierModularBlueprintId,
  type FrontierNavigationWaypoint,
  type FrontierProgressionNotification,
  type FrontierResourceCost,
  type FrontierStorableResourceKey,
  type FrontierStructureCategory,
  type FrontierStructureKind,
  type FrontierStructureOperationalState,
  type FrontierTurretBlockReason,
  type MineableResourceKind,
  type OfflineFrontierRoomSnapshot,
  type PlaceModularStructureResult,
  type PoiInteractResult,
  type ScannerPulseResult,
  type StorageTransferDirection,
  type ToggleGateDoorResult,
} from '../frontier';
import { createPhaserGameConfig } from '../game/config/PhaserConfig';
import {
  FrontierScene,
  type FrontierSceneHudSnapshot,
} from '../game/scenes/FrontierScene';
import { isDomTextInputOrModalActive } from '../game/systems/InputController';
import { FrontierProgressionDrawerPanel } from './FrontierProgressionDrawerPanel';
import { FrontierSectorMapModal } from './FrontierSectorMapModal';
import {
  FrontierEnemyGlyph,
  FrontierPoiGlyph,
  FrontierResourceCostChip,
  FrontierResourceGlyph,
  FrontierStructureGlyph,
} from './FrontierVisualGlyphs';
import { SciFiButton } from './SciFiUiKit';

interface FrontierOfflineSessionViewProps {
  readonly room: OfflineFrontierRoom;
  readonly onExitedToMainMenu: () => void;
}

type ColonyDrawerSection = 'MISSIONS' | 'ENERGY' | 'STORAGE' | 'WORKSTATION' | 'DEFENSE' | 'BUILD';
type ColonyBuildSubTab = FrontierStructureCategory | 'PLACED';

const GRID_STATUS_BADGES: Readonly<
  Record<FrontierColonyEnergyGridStatus, { readonly label: string; readonly cls: string }>
> = {
  SURPLUS: {
    label: 'SUPERÁVIT',
    cls: 'border-emerald-400/60 bg-emerald-950/80 text-emerald-200',
  },
  BALANCED: {
    label: 'EQUILIBRADA',
    cls: 'border-cyan-400/60 bg-cyan-950/80 text-cyan-200',
  },
  DEFICIT: {
    label: 'DÉFICIT',
    cls: 'border-amber-400/65 bg-amber-950/80 text-amber-200',
  },
  DEPLETED: {
    label: 'SIN ENERGÍA',
    cls: 'border-rose-400/70 bg-rose-950/85 text-rose-200',
  },
  OFFLINE: {
    label: 'APAGADA',
    cls: 'border-slate-500/60 bg-slate-900/85 text-slate-300',
  },
};

const STRUCTURE_OP_STATE_BADGES: Readonly<
  Record<FrontierStructureOperationalState, { readonly label: string; readonly cls: string }>
> = {
  ACTIVE: {
    label: 'ACTIVA',
    cls: 'border-emerald-500/45 bg-emerald-950/65 text-emerald-200',
  },
  NO_POWER: {
    label: 'SIN ENERGÍA',
    cls: 'border-amber-500/55 bg-amber-950/75 text-amber-200',
  },
  DISCONNECTED: {
    label: 'DESCONECTADA',
    cls: 'border-slate-500/55 bg-slate-900/85 text-slate-300',
  },
  DAMAGED: {
    label: 'AVERIADA',
    cls: 'border-rose-500/55 bg-rose-950/75 text-rose-200',
  },
};

const RESOURCE_META: Readonly<
  Record<MineableResourceKind, { readonly label: string; readonly badgeCls: string }>
> = {
  minerals: {
    label: 'Minerales',
    badgeCls: 'border-amber-400/55 bg-amber-950/75 text-amber-200',
  },
  alloy: {
    label: 'Aleación',
    badgeCls: 'border-sky-400/55 bg-sky-950/75 text-sky-200',
  },
  crystal: {
    label: 'Cristal',
    badgeCls: 'border-fuchsia-400/55 bg-fuchsia-950/75 text-fuchsia-200',
  },
};

const COST_RESOURCE_KEYS: ReadonlyArray<keyof FrontierResourceCost> = [
  'minerals',
  'alloy',
  'crystal',
  'energy',
];

const RADAR_RADIUS_WORLD_PX = 1400;
const RADAR_SVG_SIZE = 136;
const RADAR_HALF = RADAR_SVG_SIZE / 2;

export const FrontierOfflineSessionView: React.FC<FrontierOfflineSessionViewProps> = ({
  room,
  onExitedToMainMenu,
}) => {
  const [snapshot, setSnapshot] = useState<OfflineFrontierRoomSnapshot>(() => room.getSnapshot());
  const [hud, setHud] = useState<FrontierSceneHudSnapshot | null>(null);
  const [colonyDrawerOpen, setColonyDrawerOpen] = useState<boolean>(false);
  const [drawerSection, setDrawerSection] = useState<ColonyDrawerSection>('ENERGY');
  const [drawerTab, setDrawerTab] = useState<ColonyBuildSubTab>('PLATFORMS');
  const [storageResourceKey, setStorageResourceKey] =
    useState<FrontierStorableResourceKey>('minerals');
  const [selectedBlueprintId, setSelectedBlueprintId] =
    useState<FrontierModularBlueprintId | null>(null);
  const [buildRotationDeg, setBuildRotationDeg] = useState<BuildRotationDeg>(0);
  const [actionFeedback, setActionFeedback] = useState<{
    readonly text: string;
    readonly tone: 'ok' | 'warn';
  } | null>(null);
  const [isExiting, setIsExiting] = useState<boolean>(false);
  const [exitSaveFailed, setExitSaveFailed] = useState<boolean>(false);

  const canvasContainerRef = useRef<HTMLDivElement | null>(null);
  const phaserGameRef = useRef<Phaser.Game | null>(null);
  const sceneRef = useRef<FrontierScene | null>(null);
  const craftReqSeqRef = useRef<number>(0);
  const lastCraftClickAtMsRef = useRef<number>(0);
  const transferReqSeqRef = useRef<number>(0);
  const repairReqSeqRef = useRef<number>(0);
  const claimReqSeqRef = useRef<number>(0);
  const promoteReqSeqRef = useRef<number>(0);
  const [selectedStructureId, setSelectedStructureId] = useState<string | null>(null);
  const [trackerCollapsed, setTrackerCollapsed] = useState<boolean>(false);
  const [sectorMapOpen, setSectorMapOpen] = useState<boolean>(false);
  const [activeWaypoint, setActiveWaypoint] = useState<FrontierNavigationWaypoint | null>(null);
  const [progressionToasts, setProgressionToasts] = useState<
    readonly FrontierProgressionNotification[]
  >([]);

  const isBuildModeActive = selectedBlueprintId !== null;
  const selectedBlueprint = useMemo(
    () => (selectedBlueprintId ? getFrontierBuildBlueprint(selectedBlueprintId) : null),
    [selectedBlueprintId]
  );

  // Subscribe to OfflineFrontierRoom persisted/dirty state & drain discrete progression notifications
  useEffect(() => {
    return room.subscribe((nextSnap) => {
      setSnapshot(nextSnap);
      const freshNotifs = room.drainProgressionNotifications();
      if (freshNotifs.length > 0) {
        setProgressionToasts((prev) => [...prev, ...freshNotifs].slice(-3));
      }
    });
  }, [room]);

  useEffect(() => {
    if (progressionToasts.length === 0) return;
    const timer = window.setTimeout(() => {
      setProgressionToasts((prev) => prev.slice(1));
    }, 4500);
    return () => {
      window.clearTimeout(timer);
    };
  }, [progressionToasts]);

  const handleSceneBuildResult = useCallback((result: PlaceModularStructureResult) => {
    setActionFeedback({
      text: result.message,
      tone: result.accepted ? 'ok' : 'warn',
    });
  }, []);

  const handleSceneBuildCancelled = useCallback(() => {
    setSelectedBlueprintId(null);
    setActionFeedback({
      text: 'Construcción cancelada sin consumir materiales.',
      tone: 'ok',
    });
  }, []);

  const handleSceneRotationChanged = useCallback((rot: BuildRotationDeg) => {
    setBuildRotationDeg(rot);
  }, []);

  const handleSceneGateToggled = useCallback((result: ToggleGateDoorResult) => {
    setActionFeedback({
      text: result.message,
      tone: result.accepted ? 'ok' : 'warn',
    });
  }, []);

  const handleSceneScannerResult = useCallback((result: ScannerPulseResult) => {
    setActionFeedback({
      text: result.message,
      tone: result.accepted ? 'ok' : 'warn',
    });
  }, []);

  const handleScenePoiInteracted = useCallback((result: PoiInteractResult) => {
    setActionFeedback({
      text: result.message,
      tone: result.accepted ? 'ok' : 'warn',
    });
  }, []);

  const handleSceneWaypointChanged = useCallback(
    (wp: FrontierNavigationWaypoint | null) => {
      setActiveWaypoint(wp);
    },
    []
  );

  // Mount Phaser FrontierScene bound to this OfflineFrontierRoom
  useEffect(() => {
    const container = canvasContainerRef.current;
    if (!container) return;

    const scene = new FrontierScene({
      room,
      onHudUpdate: (nextHud) => {
        setHud(nextHud);
      },
      onBuildActionResult: handleSceneBuildResult,
      onBuildModeCancelled: handleSceneBuildCancelled,
      onBuildRotationChanged: handleSceneRotationChanged,
      onGateToggled: handleSceneGateToggled,
      onStructureSelected: (id) => {
        setSelectedStructureId(id);
      },
      onScannerPulseResult: handleSceneScannerResult,
      onPoiInteracted: handleScenePoiInteracted,
      onWaypointChanged: handleSceneWaypointChanged,
    });
    sceneRef.current = scene;

    const config = createPhaserGameConfig(container, [scene]);
    const game = new Phaser.Game(config);
    phaserGameRef.current = game;

    return () => {
      try {
        scene.syncFinalPositionNow();
      } catch {
        // Ignore if room already closed
      }
      sceneRef.current = null;
      phaserGameRef.current = null;
      try {
        game.destroy(true);
      } catch {
        // Best-effort Phaser cleanup on unmount
      }
    };
  }, [
    room,
    handleSceneBuildResult,
    handleSceneBuildCancelled,
    handleSceneRotationChanged,
    handleSceneGateToggled,
    handleSceneScannerResult,
    handleScenePoiInteracted,
    handleSceneWaypointChanged,
  ]);

  // Synchronize React construction selection & rotation into Phaser FrontierScene
  useEffect(() => {
    sceneRef.current?.setBuildMode({
      active: selectedBlueprintId !== null,
      blueprintId: selectedBlueprintId,
      rotationDeg: buildRotationDeg,
    });
  }, [selectedBlueprintId, buildRotationDeg]);

  // Block Phaser flight input while Sector Map modal is open
  useEffect(() => {
    if (isExiting) return;
    sceneRef.current?.setInputBlocked(sectorMapOpen);
  }, [sectorMapOpen, isExiting]);

  // Keyboard shortcuts [B] (Colony/Build), [M] (Missions) and [TAB] (Sector Map)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (event.key === 'Tab') {
        const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
        if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return;
        event.preventDefault();
        setSectorMapOpen((prev) => !prev);
        return;
      }
      if (sectorMapOpen || isDomTextInputOrModalActive(false)) return;
      if (event.key === 'b' || event.key === 'B') {
        setColonyDrawerOpen((prev) => !prev);
      } else if (event.key === 'm' || event.key === 'M') {
        setColonyDrawerOpen((prevOpen) => {
          if (prevOpen && drawerSection === 'MISSIONS') {
            return false;
          }
          setDrawerSection('MISSIONS');
          return true;
        });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [drawerSection, sectorMapOpen]);

  // Best-effort flush on tab hide / close
  useEffect(() => {
    const handlePageHide = () => {
      sceneRef.current?.syncFinalPositionNow();
      if (room.getSnapshot().isDirty) {
        void room.saveNow().catch(() => {
          // Best-effort flush on pagehide
        });
      }
    };
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [room]);

  const structuresList = useMemo(
    () => Object.values(snapshot.world.structures).sort((a, b) => b.builtAtMs - a.builtAtMs),
    [snapshot.world.structures]
  );

  const storageDepots = useMemo(
    () => structuresList.filter((st) => st.kind === 'STORAGE_DEPOT'),
    [structuresList]
  );

  const workstations = useMemo(
    () => structuresList.filter((st) => st.kind === 'WORKSTATION'),
    [structuresList]
  );

  const primaryWorkstation = useMemo(
    () =>
      workstations.find((s) => s.operationalState === 'ACTIVE') ??
      workstations.find((s) => s.operationalState === 'NO_POWER') ??
      workstations.find((s) => s.operationalState === 'DISCONNECTED') ??
      workstations[0] ??
      null,
    [workstations]
  );

  const powerNetworkStructures = useMemo(
    () => structuresList.filter((st) => getStructurePowerProfile(st.kind).role !== 'PASSIVE'),
    [structuresList]
  );

  const energyGrid = useMemo(
    () => snapshot.world.colony.energyGrid ?? room.getColonyEnergyState(),
    [snapshot.world.colony.energyGrid, room]
  );

  const storageSummary = useMemo(
    () => computeColonyStorageSummary(snapshot.world.structures),
    [snapshot.world.structures]
  );

  const threatState = useMemo(
    () => snapshot.world.colony.threatState ?? room.getThreatState(),
    [snapshot.world.colony.threatState, room]
  );

  const progressionOverview = useMemo(
    () => room.getProgressionOverview(),
    [
      snapshot.world.progression,
      snapshot.world.colony.coreLevel,
      snapshot.world.structures,
      snapshot.world.discoveredChunkKeys,
      room,
    ]
  );

  const sectorMapOverview = useMemo(() => {
    if (!sectorMapOpen) return null;
    return room.getSectorMapOverview();
  }, [
    sectorMapOpen,
    snapshot.world.discoveredChunkKeys,
    snapshot.modifiedChunks,
    snapshot.world.worldRevision,
    hud?.shipX,
    hud?.shipY,
    room,
  ]);

  const turretsList = useMemo(
    () => structuresList.filter((st) => st.kind === 'TURRET' || st.kind === 'HEAVY_TURRET'),
    [structuresList]
  );

  const damagedStructuresList = useMemo(
    () =>
      structuresList
        .filter((st) => st.hp < st.maxHp)
        .sort((a, b) => a.hp / Math.max(1, a.maxHp) - b.hp / Math.max(1, b.maxHp)),
    [structuresList]
  );

  const activeSelectedId = hud?.selectedStructureId ?? selectedStructureId;
  const selectedStructurePreview = useMemo(() => {
    if (!activeSelectedId) return null;
    return room.previewStructureRepair(activeSelectedId);
  }, [activeSelectedId, snapshot.world.structures, snapshot.world.colony.coreHp, snapshot.world.resources, room]);

  const coreRepairPreview = useMemo(
    () => room.previewStructureRepair('colony_core'),
    [snapshot.world.colony.coreHp, snapshot.world.colony.coreMaxHp, snapshot.world.resources, room]
  );

  const coreHpPct = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        (snapshot.world.colony.coreHp / Math.max(1, snapshot.world.colony.coreMaxHp)) * 100
      )
    )
  );

  const secondsToNextWave =
    hud?.threatSummary.secondsToNextWave ??
    (threatState.phase === 'PREP'
      ? Math.max(0, Math.ceil((threatState.nextWaveAtSimMs - energyGrid.simulationClockMs) / 1000))
      : 0);

  const colonyReservePct = Math.max(
    0,
    Math.min(
      100,
      Math.round((energyGrid.energyReserve / Math.max(1, energyGrid.energyReserveCapacity)) * 100)
    )
  );

  const categoryBlueprints = useMemo(
    () =>
      drawerTab === 'PLACED'
        ? []
        : FRONTIER_ALL_BUILD_BLUEPRINTS.filter((bp) => bp.category === drawerTab),
    [drawerTab]
  );

  const maxEnergyCap = useMemo(
    () =>
      Math.max(
        FRONTIER_MINING_CONFIG.COLONY_MAX_RECHARGE_ENERGY,
        snapshot.world.colony.powerCapacity * 2
      ),
    [snapshot.world.colony.powerCapacity]
  );

  const energyPct = Math.max(
    0,
    Math.min(100, Math.round((snapshot.world.resources.energy / Math.max(1, maxEnergyCap)) * 100))
  );

  const runAction = (fn: () => void, successMsg?: string) => {
    setActionFeedback(null);
    setExitSaveFailed(false);
    try {
      fn();
      if (successMsg) setActionFeedback({ text: successMsg, tone: 'ok' });
    } catch (err) {
      if (err instanceof FrontierOfflinePersistenceError) {
        setActionFeedback({ text: err.userMessage, tone: 'warn' });
      } else {
        setActionFeedback({ text: 'No se pudo aplicar la acción en el mundo.', tone: 'warn' });
      }
    }
  };

  const handleSelectBlueprint = (blueprintId: FrontierModularBlueprintId) => {
    const bp = getFrontierBuildBlueprint(blueprintId);
    if (!bp) return;
    if (bp.isUniqueCore) {
      setActionFeedback({
        text: 'El Núcleo de colonia es único y ya está operativo en (0,0).',
        tone: 'warn',
      });
      return;
    }
    if (!room.isBlueprintUnlocked(blueprintId)) {
      const reqRank = getRequiredRankForBlueprint(blueprintId);
      setActionFeedback({
        text: `Plano bloqueado: requiere Rango de Colonia ${reqRank}. Consulta la pestaña Misiones.`,
        tone: 'warn',
      });
      return;
    }
    if (selectedBlueprintId === blueprintId) {
      // Clicking active blueprint again cancels cleanly without spending resources
      setSelectedBlueprintId(null);
      setActionFeedback({
        text: 'Modo construcción cancelado sin consumir materiales.',
        tone: 'ok',
      });
      return;
    }
    setSelectedBlueprintId(blueprintId);
    setBuildRotationDeg(0);
    setActionFeedback({
      text: `Modo construcción: ${bp.name}. Haz clic o toca el lienzo para colocar.`,
      tone: 'ok',
    });
  };

  const handleRotateBuild = () => {
    const nextRot = sceneRef.current?.rotateBuildPreview(90);
    if (nextRot !== undefined) {
      setBuildRotationDeg(nextRot);
    }
  };

  const handleConfirmBuild = () => {
    sceneRef.current?.confirmCurrentBuildPlacement();
  };

  const handleCancelBuild = () => {
    sceneRef.current?.cancelBuildMode();
    setSelectedBlueprintId(null);
    setActionFeedback({
      text: 'Construcción cancelada sin consumir materiales.',
      tone: 'ok',
    });
  };

  const handleToggleGateDoor = (structureId: string) => {
    const res = sceneRef.current
      ? sceneRef.current.toggleNearbyGate(structureId)
      : room.toggleGateDoor(structureId);
    if (res) {
      setActionFeedback({
        text: res.message,
        tone: res.accepted ? 'ok' : 'warn',
      });
    }
  };

  const handleRunScannerPulse = () => {
    const res = sceneRef.current
      ? sceneRef.current.triggerScannerPulse()
      : room.runScannerPulse();
    if (res && !sceneRef.current) {
      setActionFeedback({
        text: res.message,
        tone: res.accepted ? 'ok' : 'warn',
      });
    }
  };

  const handleInteractNearbyPoi = (poiId?: string) => {
    const targetId = poiId ?? hud?.nearbyPoi?.poiId;
    if (!targetId) return;
    if (sceneRef.current) {
      sceneRef.current.interactWithNearbyPoi(targetId);
    } else {
      const res = room.interactWithPoi(targetId);
      setActionFeedback({
        text: res.message,
        tone: res.accepted ? 'ok' : 'warn',
      });
    }
  };

  const handleSetNavigationWaypoint = (wp: FrontierNavigationWaypoint | null) => {
    if (sceneRef.current) {
      sceneRef.current.setNavigationWaypoint(wp);
    } else {
      setActiveWaypoint(wp);
    }
    if (wp) {
      setActionFeedback({
        text: `Rumbo fijado: ${wp.label} (${wp.chunkKey}).`,
        tone: 'ok',
      });
    }
  };

  const handleColonyRecharge = () => {
    setActionFeedback(null);
    const res = room.rechargeEnergyAtColony();
    if (res.accepted) {
      setActionFeedback({
        text: `Energía recargada (+${res.restoredAmount}) en el Núcleo de Colonia.`,
        tone: 'ok',
      });
    } else if (res.reason === 'ALREADY_FULL') {
      setActionFeedback({ text: 'La reserva de energía ya está al máximo.', tone: 'ok' });
    } else {
      setActionFeedback({
        text: 'Acércate al Núcleo de Colonia (0,0) para recargar energía.',
        tone: 'warn',
      });
    }
  };

  const handleStorageTransfer = (
    depotId: string,
    resourceKey: FrontierStorableResourceKey,
    amount: number,
    direction: StorageTransferDirection
  ) => {
    transferReqSeqRef.current += 1;
    const res = room.transferStorageResource({
      depotId,
      resourceKey,
      amount,
      direction,
      transferRequestId: `tr_${snapshot.world.worldId}_${transferReqSeqRef.current}`,
    });
    setActionFeedback({
      text: res.message,
      tone: res.accepted ? 'ok' : 'warn',
    });
  };

  const handleWorkstationCraft = (recipeId: string) => {
    const now = Date.now();
    if (now - lastCraftClickAtMsRef.current < 220) {
      return;
    }
    lastCraftClickAtMsRef.current = now;
    craftReqSeqRef.current += 1;
    const res = room.craftAtWorkstation({
      recipeId,
      craftRequestId: `craft_${snapshot.world.worldId}_${recipeId}_${craftReqSeqRef.current}`,
    });
    setActionFeedback({
      text: res.message,
      tone: res.accepted ? 'ok' : 'warn',
    });
  };

  const handleToggleSimulationPause = () => {
    const next = !snapshot.simulationPaused;
    room.setSimulationPaused(next);
    setActionFeedback({
      text: next
        ? 'Simulación de colonia pausada.'
        : 'Simulación de colonia reanudada.',
      tone: 'ok',
    });
  };

  const handleRepairTarget = (targetId: string) => {
    repairReqSeqRef.current += 1;
    const res = room.repairStructure({
      targetId,
      repairRequestId: `rep_${snapshot.world.worldId}_${targetId}_${repairReqSeqRef.current}`,
    });
    setActionFeedback({
      text: res.message,
      tone: res.accepted ? 'ok' : 'warn',
    });
  };

  const handleTriggerWaveNow = () => {
    const res = room.triggerNextWaveNow();
    setActionFeedback({
      text: res.message,
      tone: res.accepted ? 'ok' : 'warn',
    });
  };

  const handleToggleThreatsEnabled = () => {
    const next = !threatState.config.enabled;
    room.configureThreatSettings({ enabled: next });
    setActionFeedback({
      text: next
        ? 'Oleadas de amenazas espaciales activadas.'
        : 'Oleadas automáticas pausadas (defensa pasiva).',
      tone: 'ok',
    });
  };

  const handleRecoverColonyCore = () => {
    repairReqSeqRef.current += 1;
    const res = room.recoverColonyCore({
      repairRequestId: `rec_${snapshot.world.worldId}_${repairReqSeqRef.current}`,
    });
    setActionFeedback({
      text: res.message,
      tone: res.accepted ? 'ok' : 'warn',
    });
  };

  const handleAcceptMission = (missionId: string) => {
    const res = room.acceptMission(missionId);
    setActionFeedback({
      text: res.message,
      tone: res.accepted ? 'ok' : 'warn',
    });
  };

  const handleClaimMissionReward = (missionId: string) => {
    claimReqSeqRef.current += 1;
    const res = room.claimMissionReward(missionId, {
      claimRequestId: `claim_${snapshot.world.worldId}_${missionId}_${claimReqSeqRef.current}`,
    });
    setActionFeedback({
      text: res.message,
      tone: res.accepted ? 'ok' : 'warn',
    });
  };

  const handleToggleTrackMission = (missionId: string, tracked: boolean) => {
    const res = room.setMissionTracked(missionId, tracked);
    if (!res.accepted) {
      setActionFeedback({ text: res.message, tone: 'warn' });
    }
  };

  const handlePromoteColonyRank = () => {
    promoteReqSeqRef.current += 1;
    const res = room.promoteColonyRank({
      promoteRequestId: `promote_${snapshot.world.worldId}_${promoteReqSeqRef.current}`,
    });
    setActionFeedback({
      text: res.message,
      tone: res.accepted ? 'ok' : 'warn',
    });
  };

  const turretBlockReasonLabelEs = (reason?: FrontierTurretBlockReason | null): string => {
    switch (reason) {
      case 'NO_POWER':
        return 'Sin energía en red';
      case 'DISCONNECTED':
        return 'Fuera de red';
      case 'DAMAGED':
        return 'Averiada (0 HP)';
      case 'NO_AMMO':
        return 'Sin munición (Aleación)';
      case 'NO_ENERGY':
        return 'Reserva baja';
      case 'NO_TARGET':
        return 'En guardia';
      default:
        return 'Operativa';
    }
  };

  const handleManualSave = async () => {
    setActionFeedback(null);
    setExitSaveFailed(false);
    sceneRef.current?.syncFinalPositionNow();
    try {
      await room.saveNow();
      setActionFeedback({ text: 'Progreso confirmado en IndexedDB.', tone: 'ok' });
    } catch (err) {
      if (err instanceof FrontierOfflinePersistenceError) {
        setActionFeedback({ text: err.userMessage, tone: 'warn' });
      } else {
        setActionFeedback({ text: 'Error al guardar en IndexedDB.', tone: 'warn' });
      }
    }
  };

  const handleSaveAndExit = async () => {
    setIsExiting(true);
    setExitSaveFailed(false);
    setSelectedBlueprintId(null);
    sceneRef.current?.setInputBlocked(true);
    sceneRef.current?.syncFinalPositionNow();

    try {
      await room.flushAndClose();
      onExitedToMainMenu();
    } catch {
      sceneRef.current?.setInputBlocked(false);
      setIsExiting(false);
      setExitSaveFailed(true);
    }
  };

  const handleAbandonWithoutSave = () => {
    room.forceCloseWithoutSave();
    onExitedToMainMenu();
  };

  const saveBadge = (() => {
    switch (snapshot.saveStatus) {
      case 'SAVING':
        return {
          text: 'Guardando...',
          cls: 'border-cyan-400/55 bg-cyan-950/80 text-cyan-200',
        };
      case 'DIRTY':
        return {
          text: 'Cambios pendientes',
          cls: 'border-amber-400/55 bg-amber-950/75 text-amber-200',
        };
      case 'ERROR':
        return {
          text: 'Error al guardar',
          cls: 'border-rose-400/65 bg-rose-950/85 text-rose-200',
        };
      default:
        return {
          text: `Guardado · rev ${snapshot.lastSavedRevision}`,
          cls: 'border-emerald-400/55 bg-emerald-950/75 text-emerald-200',
        };
    }
  })();

  const targetAst = hud?.targetAsteroid ?? null;
  const targetYieldPct =
    targetAst && targetAst.maxYield > 0
      ? Math.max(0, Math.min(100, Math.round((targetAst.remainingYield / targetAst.maxYield) * 100)))
      : 0;
  const miningProgressPct = Math.round((hud?.miningProgressRatio ?? 0) * 100);
  const buildPreview = hud?.buildPreview ?? null;

  return (
    <main
      aria-label="Sesión jugable de Frontier Offline"
      data-testid="frontier-offline-session"
      className="fixed inset-0 h-[100dvh] w-full z-40 overflow-hidden bg-[#030912] text-slate-100 select-none"
    >
      {/* Lienzo Phaser de Frontier Offline */}
      <div
        ref={canvasContainerRef}
        data-testid="frontier-phaser-canvas-host"
        className="absolute inset-0 h-full w-full"
      />

      {/* Capa HUD interactiva (pointer-events-none para no bloquear ratón/táctil en Phaser) */}
      <div className="pointer-events-none absolute inset-0 z-10 flex h-full min-h-0 flex-col justify-between gap-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] sm:gap-2.5 sm:p-4">
        {/* ==================== BARRA SUPERIOR ==================== */}
        <header
          data-ui-scroll="true"
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          className="pointer-events-auto shrink-0 flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 rounded-2xl border border-teal-500/35 bg-[#04131d]/88 px-2.5 sm:px-3.5 py-1.5 sm:py-2 backdrop-blur-md shadow-[0_10px_30px_rgba(0,0,0,0.45)]"
        >
          <div className="min-w-0 flex flex-wrap items-center gap-1.5 sm:gap-2">
            <h1 className="text-sm sm:text-base font-black tracking-wide text-white truncate max-w-[170px] sm:max-w-[240px]">
              {snapshot.world.name}
            </h1>
            <span className="rounded border border-cyan-400/45 bg-cyan-950/70 px-2 py-0.5 font-mono-tabular text-[10px] font-bold text-cyan-200">
              OFFLINE · {snapshot.world.preset}
            </span>
            <span
              data-testid="frontier-save-status-badge"
              className={`rounded border px-2 py-0.5 font-mono-tabular text-[10px] font-bold ${saveBadge.cls}`}
            >
              {saveBadge.text}
            </span>
            <button
              type="button"
              onClick={() => {
                setColonyDrawerOpen(true);
                setDrawerSection('DEFENSE');
              }}
              data-testid="frontier-hud-wave-badge"
              className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono-tabular text-[10px] font-bold cursor-pointer ${
                threatState.defeatTriggered
                  ? 'border-rose-400 bg-rose-950/90 text-rose-100'
                  : threatState.phase === 'ACTIVE' || threatState.enemies.length > 0
                    ? 'border-rose-400/80 bg-rose-950/80 text-rose-200'
                    : 'border-emerald-400/45 bg-emerald-950/65 text-emerald-200'
              }`}
            >
              <Shield className="h-3 w-3" />
              <span>
                {threatState.defeatTriggered
                  ? 'COLONIA CAÍDA'
                  : threatState.phase === 'ACTIVE'
                    ? `Oleada ${threatState.waveNumber} · ${threatState.enemies.length} hostiles`
                    : threatState.config.enabled
                      ? `Oleada ${threatState.waveNumber + 1} en ${secondsToNextWave}s`
                      : 'Amenazas en pausa'}
              </span>
            </button>
            <span
              data-testid="frontier-hud-core-hp"
              className={`rounded border px-2 py-0.5 font-mono-tabular text-[10px] font-bold ${
                coreHpPct <= 35
                  ? 'border-rose-400/75 bg-rose-950/85 text-rose-200'
                  : coreHpPct < 100
                    ? 'border-amber-400/65 bg-amber-950/80 text-amber-200'
                    : 'border-teal-400/45 bg-teal-950/65 text-teal-200'
              }`}
            >
              Núcleo: {Math.round(snapshot.world.colony.coreHp)}/{snapshot.world.colony.coreMaxHp}
            </span>
            <span
              data-testid="frontier-hud-ship-hp"
              className={`rounded border px-2 py-0.5 font-mono-tabular text-[10px] font-bold ${
                snapshot.world.playerState.hp <= snapshot.world.playerState.maxHp * 0.35
                  ? 'border-rose-400/75 bg-rose-950/85 text-rose-200'
                  : snapshot.world.playerState.hp < snapshot.world.playerState.maxHp
                    ? 'border-amber-400/65 bg-amber-950/80 text-amber-200'
                    : 'border-sky-400/45 bg-sky-950/65 text-sky-200'
              }`}
            >
              Nave: {Math.round(snapshot.world.playerState.hp)}/{snapshot.world.playerState.maxHp}
            </span>
            <div className="hidden xl:flex items-center gap-2.5 pl-1 font-mono-tabular text-[11px] text-teal-200/80">
              <span>Seed: {snapshot.world.seed}</span>
              <span className="text-teal-500/60">|</span>
              <span>
                Pos: ({hud?.shipX ?? Math.round(snapshot.world.playerState.x)},{' '}
                {hud?.shipY ?? Math.round(snapshot.world.playerState.y)})
              </span>
              <span className="text-teal-500/60">|</span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: hud?.biomeAccentHex ?? '#14b8a6' }}
                />
                Chunk ({hud?.currentChunkKey ?? snapshot.world.playerState.currentChunkKey}) ·{' '}
                {hud?.biomeDisplayName ?? 'Sector Inicial'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => sceneRef.current?.adjustZoom(-0.1)}
              title="Alejar cámara"
              aria-label="Alejar cámara"
              className="rounded-lg border border-teal-500/35 bg-[#051b26] p-1.5 text-teal-200 hover:border-cyan-400 hover:text-white cursor-pointer"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => sceneRef.current?.adjustZoom(0.1)}
              title="Acercar cámara"
              aria-label="Acercar cámara"
              className="rounded-lg border border-teal-500/35 bg-[#051b26] p-1.5 text-teal-200 hover:border-cyan-400 hover:text-white cursor-pointer"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => {
                setColonyDrawerOpen((prevOpen) =>
                  prevOpen && drawerSection === 'MISSIONS' ? false : true
                );
                setDrawerSection('MISSIONS');
              }}
              data-testid="frontier-toggle-missions-btn"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                colonyDrawerOpen && drawerSection === 'MISSIONS'
                  ? 'border-cyan-400/80 bg-cyan-950/85 text-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.28)]'
                  : progressionOverview.claimableMissionCount > 0 ||
                      progressionOverview.rankStatus.canPromote
                    ? 'border-amber-400/75 bg-amber-950/75 text-amber-100 hover:border-amber-300'
                    : 'border-teal-500/40 bg-[#051b26] text-teal-100 hover:border-cyan-400/60'
              }`}
            >
              <Award className="h-3.5 w-3.5 text-cyan-300" />
              <span>R{progressionOverview.state.colonyRank}</span>
              <span className="hidden md:inline">Misiones</span>
              {(progressionOverview.claimableMissionCount > 0 ||
                progressionOverview.rankStatus.canPromote) && (
                <span className="rounded bg-amber-400 px-1 font-mono-tabular text-[9px] font-black text-slate-950">
                  {progressionOverview.claimableMissionCount > 0
                    ? progressionOverview.claimableMissionCount
                    : 'UP'}
                </span>
              )}
              <span className="hidden sm:inline font-mono-tabular text-[10px] text-cyan-300/85">
                [M]
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSectorMapOpen((prev) => !prev)}
              data-testid="frontier-toggle-map-btn"
              title="Abrir Mapa de Sector [TAB]"
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                sectorMapOpen
                  ? 'border-cyan-400/85 bg-cyan-950/90 text-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.3)]'
                  : 'border-teal-500/40 bg-[#051b26] text-teal-100 hover:border-cyan-400/60'
              }`}
            >
              <MapIcon className="h-3.5 w-3.5 text-cyan-300" />
              <span className="hidden sm:inline">Mapa</span>
              <span className="hidden md:inline font-mono-tabular text-[10px] text-cyan-300/85">
                [TAB]
              </span>
            </button>

            <button
              type="button"
              onClick={() => setColonyDrawerOpen((prev) => !prev)}
              data-testid="frontier-toggle-colony-btn"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                colonyDrawerOpen || isBuildModeActive
                  ? 'border-emerald-400/80 bg-emerald-950/85 text-emerald-100 shadow-[0_0_12px_rgba(16,185,129,0.28)]'
                  : 'border-teal-500/40 bg-[#051b26] text-teal-100 hover:border-emerald-400/60'
              }`}
            >
              <Hammer className="h-3.5 w-3.5 text-emerald-300" />
              <span>Colonia</span>
              <span className="hidden sm:inline font-mono-tabular text-[10px] text-emerald-300/85">
                [B]
              </span>
            </button>

            <button
              type="button"
              disabled={snapshot.isSaving || !snapshot.isDirty}
              onClick={() => void handleManualSave()}
              data-testid="frontier-save-now-btn"
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/45 bg-cyan-950/75 px-2.5 py-1.5 text-xs font-bold text-cyan-100 hover:bg-cyan-900/80 cursor-pointer disabled:opacity-45"
            >
              <Save className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Guardar</span>
            </button>

            <SciFiButton
              size="sm"
              tone="mint"
              disabled={isExiting}
              onClick={() => void handleSaveAndExit()}
              data-testid="frontier-save-exit-btn"
            >
              <LogOut className="h-3.5 w-3.5 mr-1 inline-block" />
              <span className="hidden sm:inline">
                {isExiting ? 'Guardando...' : 'Guardar y salir'}
              </span>
              <span className="sm:hidden">{isExiting ? '...' : 'Salir'}</span>
            </SciFiButton>
          </div>
        </header>

        {/* ==================== ZONA MEDIA (RECURSOS IZQUIERDA + PANEL COLONIA/CONSTRUCCIÓN DERECHA) ==================== */}
        <div className="relative flex flex-1 min-h-0 items-start justify-between gap-2 sm:gap-3 overflow-hidden">
          {/* Panel Izquierdo: Materiales, Energía y Objetivos (scrollable en pantallas con altura reducida) */}
          <aside
            data-ui-scroll="true"
            data-testid="frontier-left-hud"
            onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            className="pointer-events-auto flex flex-col gap-2 w-[min(14.5rem,calc(100vw-1rem))] sm:w-64 max-h-full min-h-0 overflow-y-auto overscroll-y-contain pr-1 pb-1 frontier-hud-scroll touch-scroll-y"
          >
            <div className="shrink-0 rounded-2xl border border-teal-500/35 bg-[#04131d]/86 p-2.5 sm:p-3 backdrop-blur-md shadow-[0_8px_24px_rgba(0,0,0,0.4)] space-y-2">
              <div className="flex items-center justify-between text-[11px] font-extrabold uppercase tracking-wider text-teal-200/90">
                <span>Materiales</span>
                <span className="font-mono-tabular text-[10px] text-teal-300/75">
                  Módulos: {structuresList.length}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5 font-mono-tabular">
                <div className="rounded-lg border border-amber-500/30 bg-[#051018]/90 px-2 py-1.5">
                  <div className="flex items-center gap-1 text-[9px] uppercase text-amber-300/85">
                    <FrontierResourceGlyph resourceKey="minerals" size={13} />
                    <span className="truncate">Minerales</span>
                  </div>
                  <div
                    data-testid="frontier-hud-minerals"
                    className="text-sm font-black text-amber-200"
                  >
                    {snapshot.world.resources.minerals}
                  </div>
                </div>
                <div className="rounded-lg border border-sky-500/30 bg-[#051018]/90 px-2 py-1.5">
                  <div className="flex items-center gap-1 text-[9px] uppercase text-sky-300/85">
                    <FrontierResourceGlyph resourceKey="alloy" size={13} />
                    <span className="truncate">Aleación</span>
                  </div>
                  <div
                    data-testid="frontier-hud-alloy"
                    className="text-sm font-black text-sky-200"
                  >
                    {snapshot.world.resources.alloy}
                  </div>
                </div>
                <div className="rounded-lg border border-fuchsia-500/30 bg-[#051018]/90 px-2 py-1.5">
                  <div className="flex items-center gap-1 text-[9px] uppercase text-fuchsia-300/85">
                    <FrontierResourceGlyph resourceKey="crystal" size={13} />
                    <span className="truncate">Cristal</span>
                  </div>
                  <div
                    data-testid="frontier-hud-crystal"
                    className="text-sm font-black text-fuchsia-200"
                  >
                    {snapshot.world.resources.crystal}
                  </div>
                </div>
                <div className="rounded-lg border border-emerald-500/25 bg-[#051018]/90 px-2 py-1.5">
                  <div className="flex items-center gap-1 text-[9px] uppercase text-emerald-300/85">
                    <FrontierResourceGlyph resourceKey="energy" size={13} />
                    <span className="truncate">Colonia E/s</span>
                  </div>
                  <div
                    data-testid="frontier-hud-colony-net"
                    className={`text-sm font-black ${
                      energyGrid.energyNetPerSec < 0
                        ? 'text-rose-300'
                        : energyGrid.energyNetPerSec > 0
                          ? 'text-emerald-200'
                          : 'text-cyan-200'
                    }`}
                  >
                    {energyGrid.energyNetPerSec >= 0 ? '+' : ''}
                    {energyGrid.energyNetPerSec.toFixed(1)}
                  </div>
                </div>
              </div>

              {/* Reserva energética de la colonia (compacta) */}
              <div className="flex items-center justify-between rounded-lg border border-teal-500/25 bg-[#030f17] px-2 py-1 font-mono-tabular text-[10px]">
                <span className="text-teal-200/85">Reserva Colonia</span>
                <span className="font-bold text-amber-200">
                  {Math.round(energyGrid.energyReserve)}/{Math.round(energyGrid.energyReserveCapacity)} E
                </span>
              </div>

              {/* Barra de Energía de la Nave */}
              <div className="space-y-1.5 pt-1 border-t border-teal-500/20">
                <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                  <span className="inline-flex items-center gap-1 font-bold text-cyan-200">
                    <FrontierResourceGlyph resourceKey="energy" size={14} />
                    Energía
                  </span>
                  <span
                    data-testid="frontier-hud-energy"
                    className={`font-black ${
                      snapshot.world.resources.energy < FRONTIER_MINING_CONFIG.ENERGY_COST_PER_PULSE
                        ? 'text-rose-300'
                        : 'text-cyan-100'
                    }`}
                  >
                    {snapshot.world.resources.energy} / {maxEnergyCap}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-900 border border-cyan-500/25">
                  <div
                    className={`h-full transition-all duration-150 ${
                      energyPct < 15
                        ? 'bg-rose-500'
                        : energyPct < 40
                          ? 'bg-amber-400'
                          : 'bg-cyan-400'
                    }`}
                    style={{ width: `${energyPct}%` }}
                  />
                </div>

                {hud?.isNearColonyCore ? (
                  <button
                    type="button"
                    onClick={handleColonyRecharge}
                    data-testid="frontier-colony-recharge-btn"
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-400/60 bg-emerald-950/75 px-2.5 py-1.5 text-[11px] font-bold text-emerald-100 hover:bg-emerald-900/80 cursor-pointer"
                  >
                    <BatteryCharging className="h-3.5 w-3.5" />
                    <span>Recargar (+{FRONTIER_MINING_CONFIG.COLONY_RECHARGE_AMOUNT})</span>
                  </button>
                ) : (
                  <div className="font-mono-tabular text-[10px] text-teal-300/75">
                    Núcleo (0,0): a {hud?.distanceToColonyPx ?? 0} px
                  </div>
                )}
              </div>
            </div>

            {/* Rastreador compacto colapsable de Objetivos Activos (máx. 3 misiones) */}
            <div
              data-testid="frontier-active-objective-tracker"
              className="shrink-0 flex flex-col rounded-2xl border border-cyan-500/35 bg-[#04131d]/86 backdrop-blur-md shadow-[0_8px_24px_rgba(0,0,0,0.4)] overflow-hidden"
            >
              <div className="shrink-0 flex items-center justify-between gap-1.5 px-2.5 py-1.5 border-b border-teal-500/20">
                <button
                  type="button"
                  onClick={() => {
                    setColonyDrawerOpen(true);
                    setDrawerSection('MISSIONS');
                  }}
                  className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-cyan-200 hover:text-white cursor-pointer min-w-0"
                >
                  <Target className="h-3 w-3 shrink-0 text-cyan-300" />
                  <span className="truncate">
                    Objetivos · Rango {progressionOverview.state.colonyRank}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setTrackerCollapsed((prev) => !prev)}
                  aria-label={trackerCollapsed ? 'Expandir objetivos' : 'Contraer objetivos'}
                  className="rounded p-0.5 text-teal-300 hover:text-white cursor-pointer"
                >
                  {trackerCollapsed ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronUp className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>

              {!trackerCollapsed && (
                <div
                  data-ui-scroll="true"
                  data-testid="frontier-active-objective-list"
                  className="p-2 space-y-1.5 max-h-[34dvh] sm:max-h-[40dvh] overflow-y-auto overscroll-y-contain frontier-hud-scroll touch-scroll-y"
                >
                  {progressionOverview.claimableMissionCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setColonyDrawerOpen(true);
                        setDrawerSection('MISSIONS');
                      }}
                      className="w-full rounded-lg border border-amber-400/70 bg-amber-950/80 px-2 py-1 text-left text-[10px] font-black text-amber-100 hover:bg-amber-900/80 cursor-pointer"
                    >
                      {progressionOverview.claimableMissionCount} recompensa(s) lista(s) para reclamar
                    </button>
                  )}
                  {progressionOverview.rankStatus.canPromote && (
                    <button
                      type="button"
                      onClick={() => {
                        setColonyDrawerOpen(true);
                        setDrawerSection('MISSIONS');
                      }}
                      className="w-full rounded-lg border border-emerald-400/75 bg-emerald-950/80 px-2 py-1 text-left text-[10px] font-black text-emerald-100 hover:bg-emerald-900/80 cursor-pointer"
                    >
                      Ascenso a Rango {progressionOverview.state.colonyRank + 1} disponible
                    </button>
                  )}
                  {progressionOverview.state.trackedMissionIds.length === 0 ? (
                    <div className="text-[10px] text-teal-300/75 px-0.5">
                      Sin misiones fijadas. Abre Misiones [M].
                    </div>
                  ) : (
                    progressionOverview.state.trackedMissionIds.slice(0, 3).map((mid) => {
                      const spec = getFrontierMissionSpec(mid);
                      const rec = progressionOverview.state.missions[mid];
                      if (!spec || !rec) return null;
                      let totalTarget = 0;
                      let totalCurrent = 0;
                      for (const obj of spec.objectives) {
                        const t = Math.max(1, obj.target);
                        totalTarget += t;
                        totalCurrent += Math.max(0, Math.min(t, rec.objectiveProgress[obj.id] ?? 0));
                      }
                      const pct =
                        totalTarget > 0
                          ? Math.max(0, Math.min(100, Math.round((totalCurrent / totalTarget) * 100)))
                          : 0;
                      const isClaimable = rec.status === 'COMPLETED';
                      return (
                        <button
                          key={mid}
                          type="button"
                          onClick={() => {
                            setColonyDrawerOpen(true);
                            setDrawerSection('MISSIONS');
                          }}
                          className="w-full text-left rounded-lg border border-teal-500/20 bg-[#030f18]/90 px-2 py-1.5 space-y-1 hover:border-cyan-400/50 cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-1 text-[10px]">
                            <span className="font-bold text-slate-100 truncate">{spec.title}</span>
                            <span
                              className={`shrink-0 font-mono-tabular font-black ${
                                isClaimable ? 'text-amber-300' : 'text-cyan-200'
                              }`}
                            >
                              {isClaimable ? 'LISTA' : `${totalCurrent}/${totalTarget}`}
                            </span>
                          </div>
                          <div className="h-1 w-full overflow-hidden rounded-full bg-slate-900">
                            <div
                              className={`h-full ${isClaimable ? 'bg-amber-400' : 'bg-cyan-400'}`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {/* Notificaciones discretas de progresión (misión completada / recompensa / rango) */}
            {progressionToasts.length > 0 && (
              <div className="shrink-0 space-y-1.5" data-testid="frontier-progression-toasts">
                {progressionToasts.map((notif) => (
                  <div
                    key={notif.id}
                    className={`rounded-xl border px-2.5 py-2 text-[10px] backdrop-blur-md shadow-lg ${
                      notif.kind === 'RANK_PROMOTED'
                        ? 'border-emerald-400/75 bg-emerald-950/92 text-emerald-100'
                        : notif.kind === 'MISSION_COMPLETED'
                          ? 'border-amber-400/70 bg-amber-950/90 text-amber-100'
                          : 'border-cyan-400/65 bg-cyan-950/90 text-cyan-100'
                    }`}
                  >
                    <div className="font-black uppercase tracking-wider">{notif.title}</div>
                    <div className="text-[10px] opacity-90 leading-snug">{notif.subtitle}</div>
                  </div>
                ))}
              </div>
            )}

            {/* Alertas de error o confirmación */}
            {(snapshot.lastErrorMessage || exitSaveFailed) && (
              <div
                role="alert"
                className="shrink-0 rounded-xl border border-rose-500/60 bg-rose-950/90 p-3 text-xs text-rose-100 space-y-2 backdrop-blur-md"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-300 mt-0.5" />
                  <span>
                    {snapshot.lastErrorMessage ??
                      'No se pudo confirmar el guardado antes de salir.'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleManualSave()}
                    className="rounded-md border border-amber-400/60 bg-amber-950/80 px-2.5 py-1 text-[11px] font-bold text-amber-100 hover:bg-amber-900 cursor-pointer"
                  >
                    Reintentar
                  </button>
                  {exitSaveFailed && (
                    <button
                      type="button"
                      onClick={handleAbandonWithoutSave}
                      className="rounded-md border border-rose-400/60 bg-rose-900/80 px-2.5 py-1 text-[11px] font-bold text-rose-100 hover:bg-rose-800 cursor-pointer"
                    >
                      Salir sin guardar
                    </button>
                  )}
                </div>
              </div>
            )}

            {actionFeedback && (
              <div
                className={`shrink-0 flex items-start gap-2 rounded-xl border px-3 py-2 text-[11px] backdrop-blur-md ${
                  actionFeedback.tone === 'warn'
                    ? 'border-amber-400/50 bg-amber-950/85 text-amber-100'
                    : 'border-emerald-400/40 bg-[#041b24]/90 text-emerald-100'
                }`}
              >
                {actionFeedback.tone === 'warn' ? (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300 mt-0.5" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-300 mt-0.5" />
                )}
                <span>{actionFeedback.text}</span>
              </div>
            )}

            {/* Inspector de estructura seleccionada (clic sobre módulo o Núcleo) */}
            {activeSelectedId && selectedStructurePreview && (() => {
              const selectedKind: FrontierStructureKind =
                activeSelectedId === 'colony_core'
                  ? 'COLONY_CORE'
                  : snapshot.world.structures[activeSelectedId]?.kind ?? 'COLONY_CORE';
              const selectedVisual = getStructureVisualSpec(selectedKind);
              return (
                <div
                  data-testid="frontier-selected-structure-card"
                  className="shrink-0 rounded-xl border border-cyan-400/55 bg-[#041724]/94 p-2.5 backdrop-blur-md shadow-xl space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <FrontierStructureGlyph kind={selectedKind} size={38} />
                      <div className="min-w-0">
                        <div className="text-xs font-black text-cyan-100 truncate">
                          {selectedStructurePreview.targetName}
                        </div>
                        <div className="text-[10px] text-teal-300/80 truncate">
                          {selectedVisual.roleLabel}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedStructureId(null);
                        sceneRef.current?.selectStructure(null);
                      }}
                      aria-label="Cerrar inspector"
                      className="rounded p-0.5 text-cyan-300 hover:text-white cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between font-mono-tabular text-[10px]">
                      <span className="text-teal-200/85">Integridad</span>
                      <span className="font-bold text-white">
                        {Math.round(selectedStructurePreview.currentHp)} / {selectedStructurePreview.maxHp} HP
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900 border border-slate-700">
                      <div
                        className={`h-full ${
                          selectedStructurePreview.currentHp / Math.max(1, selectedStructurePreview.maxHp) > 0.6
                            ? 'bg-emerald-400'
                            : selectedStructurePreview.currentHp / Math.max(1, selectedStructurePreview.maxHp) > 0.3
                              ? 'bg-amber-400'
                              : 'bg-rose-500'
                        }`}
                        style={{
                          width: `${Math.round(
                            (selectedStructurePreview.currentHp /
                              Math.max(1, selectedStructurePreview.maxHp)) *
                              100
                          )}%`,
                        }}
                      />
                    </div>
                  </div>

                  {selectedStructurePreview.missingHp > 0 ? (
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap gap-1">
                        {COST_RESOURCE_KEYS.map((key) => {
                          const req = selectedStructurePreview.cost[key] ?? 0;
                          if (req <= 0) return null;
                          const have = snapshot.world.resources[key];
                          return (
                            <FrontierResourceCostChip
                              key={key}
                              resourceKey={key}
                              amount={req}
                              sufficient={have >= req}
                            />
                          );
                        })}
                      </div>
                      <button
                        type="button"
                        disabled={!selectedStructurePreview.affordable}
                        onClick={() => handleRepairTarget(activeSelectedId)}
                        data-testid="frontier-inspector-repair-btn"
                        className="w-full inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-400/70 bg-emerald-600/80 px-2.5 py-1.5 text-[11px] font-black text-white hover:bg-emerald-500 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <Wrench className="h-3 w-3" />
                        <span>Reparar ahora</span>
                      </button>
                    </div>
                  ) : (
                    <div className="text-[10px] font-semibold text-emerald-300/90">
                      Integridad estructural al 100%.
                    </div>
                  )}
                </div>
              );
            })()}
          </aside>

          {/* Panel Desplegable Derecho: Administración de Colonia (Energía, Almacenes, Taller, Construcción) */}
          {colonyDrawerOpen && (
            <aside
              data-ui-scroll="true"
              data-testid="frontier-colony-build-drawer"
              onPointerDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onTouchMove={(e) => e.stopPropagation()}
              onWheel={(e) => e.stopPropagation()}
              className="pointer-events-auto max-sm:absolute max-sm:inset-y-0 max-sm:right-0 max-sm:z-30 w-full max-w-[392px] sm:w-[392px] max-h-full min-h-0 flex flex-col overflow-hidden rounded-2xl border border-teal-500/45 bg-[#04141e]/96 backdrop-blur-md shadow-2xl"
            >
              {/* Encabezado Colonia */}
              <div className="shrink-0 border-b border-teal-500/25 px-3 sm:px-3.5 py-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-emerald-300 min-w-0">
                    <Shield className="h-4 w-4 shrink-0" />
                    <span className="truncate">{snapshot.world.colony.colonyName}</span>
                    <span
                      className={`shrink-0 rounded border px-1.5 py-0.5 font-mono-tabular text-[9px] font-black ${
                        GRID_STATUS_BADGES[energyGrid.gridStatus].cls
                      }`}
                    >
                      {GRID_STATUS_BADGES[energyGrid.gridStatus].label}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setColonyDrawerOpen(false)}
                    aria-label="Cerrar panel de colonia"
                    className="rounded p-1 text-teal-300 hover:bg-teal-950/70 hover:text-white cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* Navegación principal de Administración de Colonia (6 pestañas claras) */}
                <div className="grid grid-cols-6 gap-1">
                  <button
                    type="button"
                    onClick={() => setDrawerSection('MISSIONS')}
                    data-testid="frontier-colony-tab-missions"
                    className={`relative inline-flex items-center justify-center gap-0.5 rounded-lg border px-1 py-1.5 text-[9px] font-extrabold transition-colors cursor-pointer ${
                      drawerSection === 'MISSIONS'
                        ? 'border-cyan-400 bg-cyan-950/85 text-cyan-100'
                        : 'border-teal-500/25 bg-[#031018] text-teal-200/80 hover:border-cyan-400/50'
                    }`}
                  >
                    <Target className="h-3 w-3 shrink-0" />
                    <span className="truncate">Misión</span>
                    {(progressionOverview.claimableMissionCount > 0 ||
                      progressionOverview.rankStatus.canPromote) && (
                      <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-amber-400" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawerSection('ENERGY')}
                    data-testid="frontier-colony-tab-energy"
                    className={`inline-flex items-center justify-center gap-0.5 rounded-lg border px-1 py-1.5 text-[9px] font-extrabold transition-colors cursor-pointer ${
                      drawerSection === 'ENERGY'
                        ? 'border-amber-400 bg-amber-950/80 text-amber-100'
                        : 'border-teal-500/25 bg-[#031018] text-teal-200/80 hover:border-amber-400/50'
                    }`}
                  >
                    <Zap className="h-3 w-3 shrink-0" />
                    <span className="truncate">Energía</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawerSection('STORAGE')}
                    data-testid="frontier-colony-tab-storage"
                    className={`inline-flex items-center justify-center gap-0.5 rounded-lg border px-1 py-1.5 text-[9px] font-extrabold transition-colors cursor-pointer ${
                      drawerSection === 'STORAGE'
                        ? 'border-violet-400 bg-violet-950/80 text-violet-100'
                        : 'border-teal-500/25 bg-[#031018] text-teal-200/80 hover:border-violet-400/50'
                    }`}
                  >
                    <Box className="h-3 w-3 shrink-0" />
                    <span className="truncate">Almac.</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawerSection('WORKSTATION')}
                    data-testid="frontier-colony-tab-workstation"
                    className={`inline-flex items-center justify-center gap-0.5 rounded-lg border px-1 py-1.5 text-[9px] font-extrabold transition-colors cursor-pointer ${
                      drawerSection === 'WORKSTATION'
                        ? 'border-teal-300 bg-teal-950/85 text-teal-100'
                        : 'border-teal-500/25 bg-[#031018] text-teal-200/80 hover:border-teal-400/50'
                    }`}
                  >
                    <Wrench className="h-3 w-3 shrink-0" />
                    <span className="truncate">Taller</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawerSection('DEFENSE')}
                    data-testid="frontier-colony-tab-defense"
                    className={`inline-flex items-center justify-center gap-0.5 rounded-lg border px-1 py-1.5 text-[9px] font-extrabold transition-colors cursor-pointer ${
                      drawerSection === 'DEFENSE'
                        ? 'border-rose-400 bg-rose-950/80 text-rose-100'
                        : 'border-teal-500/25 bg-[#031018] text-teal-200/80 hover:border-rose-400/50'
                    }`}
                  >
                    <Shield className="h-3 w-3 shrink-0" />
                    <span className="truncate">Defensa</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawerSection('BUILD')}
                    data-testid="frontier-colony-tab-build"
                    className={`inline-flex items-center justify-center gap-0.5 rounded-lg border px-1 py-1.5 text-[9px] font-extrabold transition-colors cursor-pointer ${
                      drawerSection === 'BUILD'
                        ? 'border-emerald-400 bg-emerald-950/80 text-emerald-100'
                        : 'border-teal-500/25 bg-[#031018] text-teal-200/80 hover:border-emerald-400/50'
                    }`}
                  >
                    <Hammer className="h-3 w-3 shrink-0" />
                    <span className="truncate">Obras</span>
                  </button>
                </div>

                {/* Sub-pestañas solo cuando estamos en Construcción (Obras) */}
                {drawerSection === 'BUILD' && (
                  <div className="grid grid-cols-5 gap-1 pt-0.5">
                    {FRONTIER_BUILD_CATEGORIES.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setDrawerTab(cat.id)}
                        className={`rounded-lg border px-1 py-1 text-[10px] font-bold truncate transition-colors cursor-pointer ${
                          drawerTab === cat.id
                            ? 'border-cyan-400 bg-cyan-950/85 text-white'
                            : 'border-teal-500/25 bg-[#031018] text-teal-200/80 hover:border-teal-400/50'
                        }`}
                      >
                        {cat.label.slice(0, 6)}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setDrawerTab('PLACED')}
                      className={`rounded-lg border px-1 py-1 text-[10px] font-bold truncate transition-colors cursor-pointer ${
                        drawerTab === 'PLACED'
                          ? 'border-emerald-400 bg-emerald-950/85 text-white'
                          : 'border-teal-500/25 bg-[#031018] text-teal-200/80 hover:border-emerald-400/50'
                      }`}
                    >
                      Base ({structuresList.length})
                    </button>
                  </div>
                )}
              </div>

              {/* Cuerpo scrollable del panel seleccionado */}
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain p-3 space-y-2.5 frontier-hud-scroll touch-scroll-y">
                {/* ==================== SECCIÓN 0: MISIONES Y PROGRESIÓN ==================== */}
                {drawerSection === 'MISSIONS' && (
                  <FrontierProgressionDrawerPanel
                    progression={progressionOverview.state}
                    rankStatus={progressionOverview.rankStatus}
                    claimableMissionCount={progressionOverview.claimableMissionCount}
                    onAcceptMission={handleAcceptMission}
                    onClaimMissionReward={handleClaimMissionReward}
                    onToggleTrackMission={handleToggleTrackMission}
                    onPromoteColonyRank={handlePromoteColonyRank}
                  />
                )}

                {/* ==================== SECCIÓN 1: ENERGÍA Y RED ==================== */}
                {drawerSection === 'ENERGY' && (
                  <>
                    {/* Balance energético principal */}
                    <div className="rounded-xl border border-teal-500/30 bg-[#030f17] p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-amber-200">
                          Balance Energético
                        </span>
                        <button
                          type="button"
                          onClick={handleToggleSimulationPause}
                          data-testid="frontier-sim-pause-btn"
                          className="inline-flex items-center gap-1 rounded-md border border-teal-500/40 bg-[#051a26] px-2 py-0.5 text-[10px] font-bold text-teal-100 hover:border-cyan-400 cursor-pointer"
                        >
                          {snapshot.simulationPaused ? (
                            <>
                              <Play className="h-3 w-3 text-emerald-300" />
                              <span>Reanudar</span>
                            </>
                          ) : (
                            <>
                              <Pause className="h-3 w-3 text-amber-300" />
                              <span>Pausar</span>
                            </>
                          )}
                        </button>
                      </div>

                      <div className="grid grid-cols-3 gap-1.5 text-center font-mono-tabular">
                        <div className="rounded-lg border border-emerald-500/30 bg-[#041819] px-1.5 py-1.5">
                          <div className="text-[9px] uppercase text-emerald-300/80">Producida</div>
                          <div
                            data-testid="frontier-energy-produced"
                            className="text-xs sm:text-sm font-black text-emerald-200"
                          >
                            +{energyGrid.energyProducedPerSec.toFixed(1)}/s
                          </div>
                        </div>
                        <div className="rounded-lg border border-rose-500/30 bg-[#1a0a12] px-1.5 py-1.5">
                          <div className="text-[9px] uppercase text-rose-300/80">Consumida</div>
                          <div
                            data-testid="frontier-energy-consumed"
                            className="text-xs sm:text-sm font-black text-rose-200"
                          >
                            -{energyGrid.energyConsumedPerSec.toFixed(1)}/s
                          </div>
                        </div>
                        <div className="rounded-lg border border-cyan-500/30 bg-[#041522] px-1.5 py-1.5">
                          <div className="text-[9px] uppercase text-cyan-300/80">Balance</div>
                          <div
                            data-testid="frontier-energy-balance"
                            className={`text-xs sm:text-sm font-black ${
                              energyGrid.energyNetPerSec < 0
                                ? 'text-rose-300'
                                : energyGrid.energyNetPerSec > 0
                                  ? 'text-emerald-200'
                                  : 'text-cyan-200'
                            }`}
                          >
                            {energyGrid.energyNetPerSec >= 0 ? '+' : ''}
                            {energyGrid.energyNetPerSec.toFixed(1)}/s
                          </div>
                        </div>
                      </div>

                      {/* Reserva y Capacidad */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between font-mono-tabular text-[11px]">
                          <span className="text-teal-200/85">Reserva / Capacidad</span>
                          <span
                            data-testid="frontier-energy-reserve"
                            className="font-black text-amber-200"
                          >
                            {energyGrid.energyReserve.toFixed(1)} / {energyGrid.energyReserveCapacity} E
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-900 border border-amber-500/30">
                          <div
                            className={`h-full transition-all duration-150 ${
                              energyGrid.gridStatus === 'DEPLETED'
                                ? 'bg-rose-500'
                                : energyGrid.gridStatus === 'DEFICIT'
                                  ? 'bg-amber-400'
                                  : 'bg-emerald-400'
                            }`}
                            style={{ width: `${colonyReservePct}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between font-mono-tabular text-[9px] text-teal-300/70">
                          <span>Simulación: {Math.floor(energyGrid.simulationClockMs / 1000)}s</span>
                          <span>Pausada al cerrar sesión</span>
                        </div>
                      </div>
                    </div>

                    {/* Resumen de Infraestructura de Colonia */}
                    <div className="grid grid-cols-2 gap-1.5 font-mono-tabular text-[11px]">
                      <div className="rounded-xl border border-amber-500/30 bg-[#031018] p-2">
                        <div className="text-[9px] uppercase text-amber-300/80">Generadores</div>
                        <div className="text-sm font-black text-amber-100">
                          {energyGrid.activeGeneratorCount} activos / {energyGrid.generatorCount}
                        </div>
                      </div>
                      <div className="rounded-xl border border-cyan-500/30 bg-[#031018] p-2">
                        <div className="text-[9px] uppercase text-cyan-300/80">Instalaciones</div>
                        <div className="text-sm font-black text-cyan-100">
                          {energyGrid.connectedFacilityCount} red · {energyGrid.disconnectedFacilityCount} desc.
                        </div>
                      </div>
                      <div className="rounded-xl border border-violet-500/30 bg-[#031018] p-2">
                        <div className="text-[9px] uppercase text-violet-300/80">Almacenamiento</div>
                        <div className="text-sm font-black text-violet-100">
                          {storageSummary.totalUsed}/{storageSummary.totalCapacity} u
                        </div>
                      </div>
                      <div className="rounded-xl border border-teal-500/30 bg-[#031018] p-2">
                        <div className="text-[9px] uppercase text-teal-300/80">Estación Trabajo</div>
                        <div className="text-xs font-black text-teal-100 truncate">
                          {primaryWorkstation
                            ? STRUCTURE_OP_STATE_BADGES[
                                primaryWorkstation.operationalState ?? 'ACTIVE'
                              ].label
                            : 'NO CONSTRUIDA'}
                        </div>
                      </div>
                    </div>

                    {/* Detalle de instalaciones en la red */}
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-teal-200/80">
                        Nodos de Red Eléctrica ({powerNetworkStructures.length})
                      </div>
                      {powerNetworkStructures.length === 0 ? (
                        <div className="rounded-xl border border-teal-500/20 bg-[#030f17] p-3 text-center text-[11px] text-teal-200/70">
                          Solo el Núcleo de colonia está activo (+2.0 / -1.5 E/s). Construye
                          generadores, almacenes o estaciones de trabajo en la pestaña Obras.
                        </div>
                      ) : (
                        powerNetworkStructures.map((st) => {
                          const profile = getStructurePowerProfile(st.kind);
                          const opState = st.operationalState ?? 'ACTIVE';
                          const badge = STRUCTURE_OP_STATE_BADGES[opState];
                          const isConnected = st.linkedCoreId === 'colony_core';
                          return (
                            <div
                              key={st.structureId}
                              className="flex items-center justify-between gap-2 rounded-xl border border-teal-500/25 bg-[#031018] px-2.5 py-2"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <FrontierStructureGlyph kind={st.kind} size={34} />
                                <div className="min-w-0">
                                  <div className="text-xs font-bold text-white truncate">
                                    {st.name}
                                  </div>
                                  <div className="font-mono-tabular text-[10px] text-teal-300/75">
                                    ({st.gridX ?? '?'},{st.gridY ?? '?'}) ·{' '}
                                    {profile.role === 'PRODUCER'
                                      ? `+${isConnected && opState === 'ACTIVE' ? profile.producesPerSec : 0} E/s`
                                      : `-${isConnected && opState !== 'DAMAGED' ? profile.consumesPerSec : 0} E/s`}
                                  </div>
                                </div>
                              </div>
                              <span
                                className={`shrink-0 rounded border px-1.5 py-0.5 font-mono-tabular text-[9px] font-bold ${badge.cls}`}
                              >
                                {badge.label}
                              </span>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </>
                )}

                {/* ==================== SECCIÓN 2: ALMACENES ==================== */}
                {drawerSection === 'STORAGE' && (
                  <>
                    <div className="rounded-xl border border-violet-500/35 bg-[#0b0e1e] p-2.5 space-y-2">
                      <div className="flex items-center justify-between text-xs font-extrabold text-violet-200">
                        <span>Capacidad Total de Almacenes</span>
                        <span className="font-mono-tabular">
                          {storageSummary.totalUsed} / {storageSummary.totalCapacity} u
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-900 border border-violet-500/30">
                        <div
                          className="h-full bg-violet-400 transition-all duration-150"
                          style={{
                            width: `${
                              storageSummary.totalCapacity > 0
                                ? Math.min(
                                    100,
                                    Math.round(
                                      (storageSummary.totalUsed / storageSummary.totalCapacity) * 100
                                    )
                                  )
                                : 0
                            }%`,
                          }}
                        />
                      </div>

                      {/* Selector de recurso a transferir */}
                      <div className="space-y-1 pt-1">
                        <div className="text-[10px] font-bold uppercase text-violet-300/80">
                          Material a transferir (en nave:{' '}
                          {getShipResourceAmount(snapshot.world.resources, storageResourceKey)})
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {FRONTIER_STORABLE_RESOURCE_KEYS.map((rk) => {
                            const inShip = getShipResourceAmount(snapshot.world.resources, rk);
                            const inDepots = storageSummary.totalsByResource[rk] ?? 0;
                            const isSelected = storageResourceKey === rk;
                            return (
                              <button
                                key={rk}
                                type="button"
                                onClick={() => setStorageResourceKey(rk)}
                                className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-1 font-mono-tabular text-[10px] font-bold cursor-pointer transition-colors ${
                                  isSelected
                                    ? 'border-violet-300 bg-violet-900/80 text-white'
                                    : 'border-slate-700 bg-[#050d16] text-slate-300 hover:border-violet-400/50'
                                }`}
                              >
                                <FrontierResourceGlyph resourceKey={rk} size={14} />
                                <span>{FRONTIER_RESOURCE_DISPLAY_LABELS[rk]}</span>
                                <span className="opacity-80">({inShip}/{inDepots})</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {storageDepots.length === 0 ? (
                      <div className="rounded-xl border border-teal-500/20 bg-[#030f17] p-4 text-center text-xs text-teal-200/75 space-y-2.5 flex flex-col items-center">
                        <FrontierStructureGlyph kind="STORAGE_DEPOT" size={48} />
                        <p>No hay módulos de Almacenamiento construidos en la colonia.</p>
                        <button
                          type="button"
                          onClick={() => {
                            setDrawerSection('BUILD');
                            setDrawerTab('FACILITIES');
                          }}
                          className="rounded-lg border border-violet-400/60 bg-violet-950/75 px-3 py-1.5 text-[11px] font-bold text-violet-100 hover:bg-violet-900 cursor-pointer"
                        >
                          Construir Almacenamiento
                        </button>
                      </div>
                    ) : (
                      storageDepots.map((depot, idx) => {
                        const stg = depot.storage ?? { capacity: 200, items: {} };
                        const used = getDepotUsedUnits(stg);
                        const free = Math.max(0, stg.capacity - used);
                        const usedPct =
                          stg.capacity > 0 ? Math.min(100, Math.round((used / stg.capacity) * 100)) : 0;
                        const storedAmt = stg.items[storageResourceKey] ?? 0;
                        const shipAmt = getShipResourceAmount(
                          snapshot.world.resources,
                          storageResourceKey
                        );
                        const opState = depot.operationalState ?? 'ACTIVE';
                        const badge = STRUCTURE_OP_STATE_BADGES[opState];

                        return (
                          <div
                            key={depot.structureId}
                            className="rounded-xl border border-violet-500/30 bg-[#051120] p-2.5 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <FrontierStructureGlyph kind="STORAGE_DEPOT" size={38} />
                                <div className="min-w-0">
                                  <div className="text-xs font-extrabold text-white truncate">
                                    {depot.name} #{idx + 1}
                                  </div>
                                  <div className="font-mono-tabular text-[10px] text-violet-200/80">
                                    Uso: {used}/{stg.capacity} u · Libre: {free} u
                                  </div>
                                </div>
                              </div>
                              <span
                                className={`shrink-0 rounded border px-1.5 py-0.5 font-mono-tabular text-[9px] font-bold ${badge.cls}`}
                              >
                                {badge.label}
                              </span>
                            </div>

                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900 border border-violet-500/25">
                              <div
                                className="h-full bg-violet-400 transition-all duration-150"
                                style={{ width: `${usedPct}%` }}
                              />
                            </div>

                            {free <= 0 && (
                              <div className="rounded border border-amber-500/45 bg-amber-950/60 px-2 py-1 text-[10px] font-bold text-amber-200">
                                Almacén lleno: retira materiales o construye otro módulo.
                              </div>
                            )}

                            {/* Contenidos guardados en este almacén */}
                            <div className="flex flex-wrap gap-1">
                              {Object.entries(stg.items).length === 0 ? (
                                <span className="font-mono-tabular text-[10px] text-slate-400">
                                  Almacén vacío
                                </span>
                              ) : (
                                Object.entries(stg.items).map(([ik, iv]) => (
                                  <FrontierResourceCostChip
                                    key={ik}
                                    resourceKey={ik}
                                    amount={iv}
                                  />
                                ))
                              )}
                            </div>

                            {/* Botones de transferencia atómica */}
                            <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={shipAmt <= 0 || free <= 0}
                                  onClick={() =>
                                    handleStorageTransfer(
                                      depot.structureId,
                                      storageResourceKey,
                                      Math.min(10, shipAmt, free),
                                      'SHIP_TO_DEPOT'
                                    )
                                  }
                                  className="flex-1 rounded-lg border border-emerald-400/50 bg-emerald-950/75 px-1.5 py-1 text-[10px] font-bold text-emerald-100 hover:bg-emerald-900 cursor-pointer disabled:opacity-35"
                                >
                                  +10 Guardar
                                </button>
                                <button
                                  type="button"
                                  disabled={shipAmt <= 0 || free <= 0}
                                  onClick={() =>
                                    handleStorageTransfer(
                                      depot.structureId,
                                      storageResourceKey,
                                      Math.min(shipAmt, free),
                                      'SHIP_TO_DEPOT'
                                    )
                                  }
                                  className="rounded-lg border border-emerald-400/50 bg-emerald-950/75 px-1.5 py-1 text-[10px] font-bold text-emerald-100 hover:bg-emerald-900 cursor-pointer disabled:opacity-35"
                                >
                                  Máx
                                </button>
                              </div>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={storedAmt <= 0}
                                  onClick={() =>
                                    handleStorageTransfer(
                                      depot.structureId,
                                      storageResourceKey,
                                      Math.min(10, storedAmt),
                                      'DEPOT_TO_SHIP'
                                    )
                                  }
                                  className="flex-1 rounded-lg border border-cyan-400/50 bg-cyan-950/75 px-1.5 py-1 text-[10px] font-bold text-cyan-100 hover:bg-cyan-900 cursor-pointer disabled:opacity-35"
                                >
                                  -10 Retirar
                                </button>
                                <button
                                  type="button"
                                  disabled={storedAmt <= 0}
                                  onClick={() =>
                                    handleStorageTransfer(
                                      depot.structureId,
                                      storageResourceKey,
                                      storedAmt,
                                      'DEPOT_TO_SHIP'
                                    )
                                  }
                                  className="rounded-lg border border-cyan-400/50 bg-cyan-950/75 px-1.5 py-1 text-[10px] font-bold text-cyan-100 hover:bg-cyan-900 cursor-pointer disabled:opacity-35"
                                >
                                  Todo
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </>
                )}

                {/* ==================== SECCIÓN 3: ESTACIÓN DE TRABAJO ==================== */}
                {drawerSection === 'WORKSTATION' && (
                  <>
                    {/* Estado de la estación de trabajo */}
                    <div className="rounded-xl border border-teal-500/35 bg-[#03131d] p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <FrontierStructureGlyph kind="WORKSTATION" size={38} />
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-teal-100 truncate">
                              Estación de trabajo ({workstations.length})
                            </div>
                            <div className="font-mono-tabular text-[10px] text-teal-300/80">
                              Reserva: {energyGrid.energyReserve.toFixed(1)} E · Fab:{' '}
                              {workstations.reduce(
                                (acc, ws) => acc + (ws.workstation?.totalCrafted ?? 0),
                                0
                              )}
                            </div>
                          </div>
                        </div>
                        <span
                          data-testid="frontier-workstation-status"
                          className={`shrink-0 rounded border px-1.5 py-0.5 font-mono-tabular text-[9px] font-black ${
                            primaryWorkstation
                              ? STRUCTURE_OP_STATE_BADGES[
                                  primaryWorkstation.operationalState ?? 'ACTIVE'
                                ].cls
                              : 'border-slate-600 bg-slate-900 text-slate-300'
                          }`}
                        >
                          {primaryWorkstation
                            ? STRUCTURE_OP_STATE_BADGES[
                                primaryWorkstation.operationalState ?? 'ACTIVE'
                              ].label
                            : 'NO CONSTRUIDA'}
                        </span>
                      </div>

                      {/* Inventario actual de componentes fabricados */}
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {FRONTIER_CRAFTED_COMPONENTS.map((comp) => (
                          <FrontierResourceCostChip
                            key={comp.id}
                            resourceKey={comp.id}
                            amount={getShipResourceAmount(snapshot.world.resources, comp.id)}
                          />
                        ))}
                      </div>
                    </div>

                    {!primaryWorkstation && (
                      <div className="rounded-xl border border-amber-500/35 bg-amber-950/35 p-3 text-center text-[11px] text-amber-100 space-y-2 flex flex-col items-center">
                        <FrontierStructureGlyph kind="WORKSTATION" size={44} />
                        <p>
                          Construye una Estación de trabajo conectada a la red eléctrica para
                          activar la fabricación.
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setDrawerSection('BUILD');
                            setDrawerTab('FACILITIES');
                          }}
                          className="rounded-lg border border-teal-400/60 bg-teal-950/80 px-3 py-1.5 text-[11px] font-bold text-teal-100 hover:bg-teal-900 cursor-pointer"
                        >
                          Ir a Instalaciones
                        </button>
                      </div>
                    )}

                    {/* Catálogo de recetas */}
                    {FRONTIER_WORKSTATION_RECIPES.map((recipe) => {
                      const recipeUnlocked = room.isRecipeUnlocked(recipe.id);
                      const requiredRank = getRequiredRankForRecipe(recipe.id);
                      const hasMaterials = hasResourcesForWorkstationRecipe(
                        snapshot.world.resources,
                        recipe
                      );
                      const hasEnergy = energyGrid.energyReserve >= recipe.energyCost;
                      const stationReady =
                        primaryWorkstation !== null &&
                        (primaryWorkstation.operationalState ?? 'ACTIVE') === 'ACTIVE';
                      const canCraft = recipeUnlocked && stationReady && hasMaterials && hasEnergy;

                      return (
                        <div
                          key={recipe.id}
                          data-testid={`frontier-recipe-${recipe.id}`}
                          className={`rounded-xl border p-2.5 space-y-2 ${
                            recipeUnlocked
                              ? 'border-teal-500/30 bg-[#04141f]'
                              : 'border-slate-700/75 bg-[#040d15] opacity-75'
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <FrontierResourceGlyph
                              resourceKey={recipe.outputKey}
                              size={42}
                              showFrame
                              className={recipeUnlocked ? '' : 'opacity-65 grayscale-[0.4]'}
                            />
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center justify-between gap-1.5">
                                <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                  <span className="text-xs font-black text-white truncate">
                                    {recipe.name}
                                  </span>
                                  {!recipeUnlocked && (
                                    <span className="inline-flex items-center gap-0.5 rounded border border-amber-500/50 bg-amber-950/75 px-1.5 py-0.5 font-mono-tabular text-[9px] font-bold text-amber-200">
                                      <Lock className="h-2.5 w-2.5" />
                                      Rango {requiredRank}
                                    </span>
                                  )}
                                </div>
                                <span className="shrink-0 rounded border border-emerald-500/40 bg-emerald-950/65 px-1.5 py-0.5 font-mono-tabular text-[10px] font-black text-emerald-200">
                                  ×{recipe.outputAmount}
                                </span>
                              </div>
                              <div className="text-[10px] leading-snug text-teal-200/75">
                                {recipe.description}
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                            <div className="flex flex-wrap items-center gap-1">
                              {Object.entries(recipe.inputs).map(([rk, needed]) => {
                                if (!needed) return null;
                                const have = getShipResourceAmount(
                                  snapshot.world.resources,
                                  rk as FrontierStorableResourceKey
                                );
                                return (
                                  <FrontierResourceCostChip
                                    key={rk}
                                    resourceKey={rk}
                                    amount={needed}
                                    sufficient={have >= needed}
                                  />
                                );
                              })}
                              <FrontierResourceCostChip
                                resourceKey="energy"
                                amount={recipe.energyCost}
                                sufficient={hasEnergy}
                              />
                            </div>

                            <button
                              type="button"
                              disabled={!canCraft}
                              onClick={() => handleWorkstationCraft(recipe.id)}
                              data-testid={`frontier-craft-btn-${recipe.id}`}
                              className="rounded-lg border border-teal-400/70 bg-teal-600/80 px-2.5 py-1 text-[11px] font-black text-white hover:bg-teal-500 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                            >
                              {recipeUnlocked ? 'Fabricar' : `Rango ${requiredRank}`}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </>
                )}

                {/* ==================== SECCIÓN 4: CONSTRUCCIÓN MODULAR (OBRAS) ==================== */}
                {drawerSection === 'BUILD' &&
                  (drawerTab === 'PLACED' ? (
                    structuresList.length === 0 ? (
                      <div className="rounded-xl border border-teal-500/20 bg-[#030f17] p-4 text-center text-xs text-teal-200/70">
                        Todavía no has colocado módulos. Elige una categoría arriba y coloca tu
                        primera plataforma o instalación en la cuadrícula.
                      </div>
                    ) : (
                      structuresList.map((st) => {
                        const opState = st.operationalState ?? 'ACTIVE';
                        const opBadge = STRUCTURE_OP_STATE_BADGES[opState];
                        const hpPct = Math.round((st.hp / Math.max(1, st.maxHp)) * 100);
                        return (
                          <div
                            key={st.structureId}
                            className="rounded-xl border border-teal-500/25 bg-[#031018] p-2.5 space-y-2"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <FrontierStructureGlyph kind={st.kind} size={40} />
                                <div className="min-w-0">
                                  <div className="text-xs font-extrabold text-white truncate">
                                    {st.name}
                                  </div>
                                  <div className="mt-0.5 font-mono-tabular text-[10px] text-teal-300/80">
                                    {st.placementMode === 'EDGE' && st.edgeSide
                                      ? `Borde ${edgeSideLabelEs(st.edgeSide)} · (${st.gridX ?? '?'},${st.gridY ?? '?'})`
                                      : st.placementMode === 'CORNER'
                                        ? `Vértice (${st.gridX ?? '?'},${st.gridY ?? '?'})`
                                        : `Celda (${st.gridX ?? '?'},${st.gridY ?? '?'})`}
                                    {' · '}Chunk ({st.chunkKey})
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                {st.kind === 'GATE_DOOR' && (
                                  <button
                                    type="button"
                                    onClick={() => handleToggleGateDoor(st.structureId)}
                                    data-testid={`frontier-gate-toggle-${st.structureId}`}
                                    className={`rounded-lg border px-2 py-1 font-mono-tabular text-[10px] font-bold cursor-pointer ${
                                      st.doorState === 'OPEN'
                                        ? 'border-emerald-400/60 bg-emerald-950/75 text-emerald-200 hover:bg-emerald-900'
                                        : 'border-cyan-400/60 bg-cyan-950/75 text-cyan-200 hover:bg-cyan-900'
                                    }`}
                                  >
                                    {st.doorState === 'OPEN' ? 'Cerrar' : 'Abrir'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    runAction(
                                      () => room.removeStructure(st.structureId),
                                      `${st.name} desmantelada.`
                                    )
                                  }
                                  aria-label={`Desmantelar ${st.name}`}
                                  className="shrink-0 rounded-lg border border-rose-500/35 bg-rose-950/50 p-1.5 text-rose-200 hover:bg-rose-900 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>

                            <div className="h-1 w-full overflow-hidden rounded-full bg-slate-900">
                              <div
                                className={`h-full ${
                                  hpPct > 60
                                    ? 'bg-emerald-400'
                                    : hpPct > 30
                                      ? 'bg-amber-400'
                                      : 'bg-rose-500'
                                }`}
                                style={{ width: `${hpPct}%` }}
                              />
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 font-mono-tabular text-[10px]">
                              <span className="rounded border border-slate-700 bg-slate-900/90 px-1.5 py-0.5 text-slate-200">
                                HP {st.hp}/{st.maxHp}
                              </span>
                              <span className={`rounded border px-1.5 py-0.5 font-bold ${opBadge.cls}`}>
                                {opBadge.label}
                              </span>
                              {st.kind === 'GATE_DOOR' && (
                                <span
                                  className={`rounded border px-1.5 py-0.5 font-bold ${
                                    st.doorState === 'OPEN'
                                      ? 'border-emerald-400/55 bg-emerald-950/75 text-emerald-200'
                                      : 'border-cyan-400/55 bg-cyan-950/75 text-cyan-200'
                                  }`}
                                >
                                  {st.doorState === 'OPEN' ? 'ABIERTA' : 'CERRADA'}
                                </span>
                              )}
                              {st.linkedCoreId && (
                                <span className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-950/60 px-1.5 py-0.5 text-emerald-200">
                                  <Link2 className="h-2.5 w-2.5" />
                                  Red Núcleo
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )
                  ) : (
                    categoryBlueprints.map((bp) => {
                      const bpUnlocked = room.isBlueprintUnlocked(bp.id);
                      const bpReqRank = getRequiredRankForBlueprint(bp.id);
                      const affordable = hasEnoughResourcesForCost(
                        snapshot.world.resources,
                        bp.cost
                      );
                      const isSelected = selectedBlueprintId === bp.id;
                      const profile = getStructurePowerProfile(bp.kind);
                      const visualSpec = getStructureVisualSpec(bp.kind);
                      const armor = getStructureArmor(bp.kind);
                      return (
                        <button
                          key={bp.id}
                          type="button"
                          onClick={() => handleSelectBlueprint(bp.id)}
                          data-testid={`frontier-blueprint-${bp.id}`}
                          className={`w-full rounded-xl border p-2.5 text-left transition-all cursor-pointer space-y-2 ${
                            !bpUnlocked
                              ? 'border-slate-700/75 bg-[#040d15] opacity-75 hover:border-amber-500/50'
                              : bp.isUniqueCore
                                ? 'border-emerald-500/45 bg-emerald-950/25'
                                : isSelected
                                  ? 'border-emerald-400 bg-emerald-950/55 shadow-[0_0_16px_rgba(16,185,129,0.28)]'
                                  : affordable
                                    ? 'border-teal-500/30 bg-[#04141f] hover:border-cyan-400/70'
                                    : 'border-slate-700/80 bg-[#040f17] opacity-85 hover:border-amber-500/50'
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <FrontierStructureGlyph
                              kind={bp.kind}
                              size={50}
                              locked={!bpUnlocked}
                            />
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center justify-between gap-1.5">
                                <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                  <span className="text-xs font-black text-white truncate">
                                    {bp.name}
                                  </span>
                                  {!bpUnlocked && (
                                    <span className="shrink-0 inline-flex items-center gap-0.5 rounded border border-amber-500/50 bg-amber-950/75 px-1.5 py-0.5 font-mono-tabular text-[9px] font-bold text-amber-200">
                                      <Lock className="h-2.5 w-2.5" />
                                      Rango {bpReqRank}
                                    </span>
                                  )}
                                </div>
                                <span className="shrink-0 font-mono-tabular text-[9px] font-bold text-teal-300/85">
                                  {bp.placementMode === 'EDGE'
                                    ? 'Borde'
                                    : bp.placementMode === 'CORNER'
                                      ? 'Vértice'
                                      : `${bp.footprintCells.width}×${bp.footprintCells.height}`}
                                  {bp.rotatable ? ' · Rot' : ''}
                                </span>
                              </div>

                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px]">
                                <span className="font-bold text-cyan-200/90">
                                  {visualSpec.roleLabel}
                                </span>
                                <span className="font-mono-tabular text-slate-300/85">
                                  HP {bp.maxHp}
                                  {armor > 0 ? ` · Blind. ${armor}` : ''}
                                  {visualSpec.functionalRadiusPx
                                    ? ` · ${visualSpec.functionalRadiusPx}px`
                                    : ''}
                                </span>
                              </div>

                              <p className="text-[10px] leading-snug text-teal-200/70 line-clamp-2">
                                {bp.shortDescription}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                            {bp.isUniqueCore ? (
                              <span className="rounded border border-emerald-400/55 bg-emerald-950/80 px-2 py-0.5 font-mono-tabular text-[10px] font-bold text-emerald-200">
                                Núcleo único activo en (0,0)
                              </span>
                            ) : (
                              <div className="flex flex-wrap items-center gap-1">
                                {COST_RESOURCE_KEYS.map((key) => {
                                  const needed = bp.cost[key] ?? 0;
                                  if (needed <= 0) return null;
                                  const have = snapshot.world.resources[key] ?? 0;
                                  return (
                                    <FrontierResourceCostChip
                                      key={key}
                                      resourceKey={key}
                                      amount={needed}
                                      sufficient={have >= needed}
                                    />
                                  );
                                })}
                              </div>
                            )}

                            {profile.producesPerSec > 0 && (
                              <span className="font-mono-tabular text-[10px] font-bold text-amber-300">
                                +{profile.producesPerSec} E/s · +{profile.reserveCapacityBonus} Cap
                              </span>
                            )}
                            {profile.consumesPerSec > 0 && (
                              <span className="font-mono-tabular text-[10px] font-bold text-cyan-300">
                                -{profile.consumesPerSec} E/s
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })
                  ))}

                {/* ==================== SECCIÓN 5: DEFENSA, AMENAZAS Y REPARACIÓN ==================== */}
                {drawerSection === 'DEFENSE' && (
                  <>
                    {/* Integridad del Núcleo de Colonia */}
                    <div className="rounded-xl border border-emerald-500/35 bg-[#03141b] p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <FrontierStructureGlyph kind="COLONY_CORE" size={44} />
                          <div className="min-w-0">
                            <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-200 truncate">
                              Núcleo de Colonia
                            </div>
                            <div className="font-mono-tabular text-[11px] font-black text-white">
                              {Math.round(snapshot.world.colony.coreHp)} / {snapshot.world.colony.coreMaxHp} HP
                            </div>
                          </div>
                        </div>
                        <span className="shrink-0 font-mono-tabular text-[10px] font-bold text-emerald-300/90">
                          Blind. {getStructureArmor('COLONY_CORE')}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-900 border border-emerald-500/30">
                        <div
                          className={`h-full transition-all duration-150 ${
                            coreHpPct <= 35
                              ? 'bg-rose-500'
                              : coreHpPct < 100
                                ? 'bg-amber-400'
                                : 'bg-emerald-400'
                          }`}
                          style={{ width: `${coreHpPct}%` }}
                        />
                      </div>

                      {threatState.defeatTriggered ? (
                        <div className="rounded-lg border border-rose-500/60 bg-rose-950/75 p-2 space-y-2">
                          <div className="text-[11px] font-bold text-rose-100">
                            Colonia caída. Tu mundo y estructuras sobrevivientes permanecen guardados.
                          </div>
                          <button
                            type="button"
                            onClick={handleRecoverColonyCore}
                            data-testid="frontier-recover-core-btn"
                            className="w-full rounded-lg border border-amber-400/75 bg-amber-600/85 px-2.5 py-1.5 text-xs font-black text-white hover:bg-amber-500 cursor-pointer"
                          >
                            Restaurar Núcleo al 50% (Mundo intacto)
                          </button>
                        </div>
                      ) : coreRepairPreview.missingHp > 0 ? (
                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <div className="flex flex-wrap gap-1">
                            {COST_RESOURCE_KEYS.map((key) => {
                              const req = coreRepairPreview.cost[key] ?? 0;
                              if (req <= 0) return null;
                              const have = snapshot.world.resources[key];
                              return (
                                <FrontierResourceCostChip
                                  key={key}
                                  resourceKey={key}
                                  amount={req}
                                  sufficient={have >= req}
                                />
                              );
                            })}
                          </div>
                          <button
                            type="button"
                            disabled={!coreRepairPreview.affordable}
                            onClick={() => handleRepairTarget('colony_core')}
                            data-testid="frontier-repair-core-btn"
                            className="shrink-0 rounded-lg border border-emerald-400/70 bg-emerald-600/80 px-2.5 py-1 text-[10px] font-black text-white hover:bg-emerald-500 cursor-pointer disabled:opacity-45"
                          >
                            Reparar Núcleo
                          </button>
                        </div>
                      ) : (
                        <div className="text-[10px] text-emerald-300/85">
                          Integridad al 100% · Red central operativa
                        </div>
                      )}
                    </div>

                    {/* Estado de Oleadas y Amenazas */}
                    <div className="rounded-xl border border-rose-500/35 bg-[#160812] p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-rose-200">
                          Oleadas Espaciales
                        </span>
                        <span className="font-mono-tabular text-[10px] font-bold text-rose-200/90">
                          {threatState.phase === 'ACTIVE'
                            ? `OLEADA ${threatState.waveNumber} ACTIVA`
                            : threatState.phase === 'DEFEATED'
                              ? 'DERROTADA'
                              : `PREP · ${secondsToNextWave}s`}
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-1.5 text-center font-mono-tabular">
                        <div className="rounded-lg border border-rose-500/30 bg-[#200a16] px-1.5 py-1.5">
                          <div className="text-[9px] uppercase text-rose-300/80">Hostiles</div>
                          <div className="text-xs font-black text-rose-100">
                            {threatState.enemies.length}/{threatState.config.maxSimultaneousEnemies}
                          </div>
                        </div>
                        <div className="rounded-lg border border-amber-500/30 bg-[#1a1109] px-1.5 py-1.5">
                          <div className="text-[9px] uppercase text-amber-300/80">Por llegar</div>
                          <div className="text-xs font-black text-amber-100">
                            {threatState.remainingToSpawnInWave}
                          </div>
                        </div>
                        <div className="rounded-lg border border-emerald-500/30 bg-[#071a16] px-1.5 py-1.5">
                          <div className="text-[9px] uppercase text-emerald-300/80">Derrotados</div>
                          <div className="text-xs font-black text-emerald-100">
                            {threatState.totalEnemiesDefeated}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={threatState.phase === 'ACTIVE' || threatState.defeatTriggered}
                          onClick={handleTriggerWaveNow}
                          data-testid="frontier-trigger-wave-btn"
                          className="flex-1 rounded-lg border border-rose-400/70 bg-rose-700/80 px-2 py-1.5 text-[10px] font-black text-white hover:bg-rose-600 cursor-pointer disabled:opacity-45"
                        >
                          Iniciar oleada ahora
                        </button>
                        <button
                          type="button"
                          onClick={handleToggleThreatsEnabled}
                          data-testid="frontier-toggle-threats-btn"
                          className="rounded-lg border border-slate-500/60 bg-slate-900/85 px-2 py-1.5 text-[10px] font-bold text-slate-200 hover:border-cyan-400 cursor-pointer"
                        >
                          {threatState.config.enabled ? 'Pausar oleadas' : 'Activar oleadas'}
                        </button>
                      </div>
                    </div>

                    {/* Perfil Visual de Amenazas Hostiles (3 Arquetipos 1:1 con Phaser) */}
                    <div
                      data-testid="frontier-defense-enemy-catalog"
                      className="space-y-1.5"
                    >
                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-rose-200/90">
                        Perfiles Hostiles ({FRONTIER_REQUIRED_ENEMY_ARCHETYPES.length})
                      </div>
                      <div className="space-y-1.5">
                        {FRONTIER_REQUIRED_ENEMY_ARCHETYPES.map((arch) => {
                          const combatSpec = ENEMY_ARCHETYPE_SPECS[arch];
                          const visualSpec = getEnemyVisualSpec(arch);
                          const activeCount = threatState.enemies.filter(
                            (e) => e.archetype === arch
                          ).length;
                          return (
                            <div
                              key={arch}
                              data-testid={`frontier-enemy-profile-${arch}`}
                              className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/25 bg-[#120710] px-2.5 py-2"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <FrontierEnemyGlyph archetype={arch} size={38} />
                                <div className="min-w-0">
                                  <div className="text-xs font-extrabold text-white truncate">
                                    {combatSpec.name}
                                  </div>
                                  <div className="text-[10px] text-rose-200/80 truncate">
                                    {visualSpec.roleLabel}
                                  </div>
                                  <div className="font-mono-tabular text-[9px] text-slate-300/85">
                                    HP {combatSpec.baseHp} · Daño {combatSpec.baseAttackDamage} · Vel{' '}
                                    {combatSpec.speedPxPerSec}
                                  </div>
                                </div>
                              </div>
                              {activeCount > 0 && (
                                <span className="shrink-0 rounded border border-rose-400/70 bg-rose-950/90 px-1.5 py-0.5 font-mono-tabular text-[10px] font-black text-rose-100">
                                  ×{activeCount}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Estado de Torretas Defensivas */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider text-cyan-200/85">
                        <span>Torretas Defensivas ({turretsList.length})</span>
                        <span className="font-mono-tabular text-[9px] text-teal-300/80">
                          {threatState.config.turretEnergyPerShot}E +{' '}
                          {threatState.config.turretAmmoResourceKey
                            ? `${threatState.config.turretAmmoCostPerShot} Ale`
                            : '0 mun.'}
                          /tiro · {FRONTIER_DEFENSE_CONFIG.TURRET_RANGE_PX}px
                        </span>
                      </div>
                      {turretsList.length === 0 ? (
                        <div className="rounded-xl border border-teal-500/20 bg-[#030f17] p-2.5 text-center text-[11px] text-teal-200/75 flex flex-col items-center gap-1.5">
                          <FrontierStructureGlyph kind="TURRET" size={40} />
                          <span>
                            No hay torretas construidas. Coloca una Torreta Defensiva desde la pestaña Obras.
                          </span>
                        </div>
                      ) : (
                        turretsList.map((t) => {
                          const opState = t.operationalState ?? 'ACTIVE';
                          const badge = STRUCTURE_OP_STATE_BADGES[opState];
                          const hpPct = Math.round((t.hp / Math.max(1, t.maxHp)) * 100);
                          return (
                            <div
                              key={t.structureId}
                              className="rounded-xl border border-teal-500/25 bg-[#031018] px-2.5 py-2 space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <FrontierStructureGlyph kind={t.kind} size={36} />
                                  <div className="min-w-0">
                                    <div className="text-xs font-bold text-white truncate">
                                      {t.name} ({Math.round(t.hp)}/{t.maxHp} HP)
                                    </div>
                                    <div className="font-mono-tabular text-[10px] text-teal-300/80">
                                      {turretBlockReasonLabelEs(t.turret?.lastShotBlockReason)} ·{' '}
                                      {t.turret?.totalShotsFired ?? 0} tiros · {t.turret?.totalKills ?? 0} bajas
                                    </div>
                                  </div>
                                </div>
                                <span
                                  className={`shrink-0 rounded border px-1.5 py-0.5 font-mono-tabular text-[9px] font-bold ${badge.cls}`}
                                >
                                  {badge.label}
                                </span>
                              </div>
                              <div className="h-1 w-full overflow-hidden rounded-full bg-slate-900">
                                <div
                                  className={`h-full ${
                                    hpPct > 60 ? 'bg-emerald-400' : hpPct > 30 ? 'bg-amber-400' : 'bg-rose-500'
                                  }`}
                                  style={{ width: `${hpPct}%` }}
                                />
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* Cola de Reparación de Estructuras Dañadas */}
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-200/90">
                        Estructuras Dañadas ({damagedStructuresList.length})
                      </div>
                      {damagedStructuresList.length === 0 ? (
                        <div className="rounded-xl border border-emerald-500/20 bg-[#031215] p-2.5 text-center text-[11px] text-emerald-200/80">
                          Todas las estructuras construidas tienen integridad al 100%.
                        </div>
                      ) : (
                        damagedStructuresList.map((st) => {
                          const preview = room.previewStructureRepair(st.structureId);
                          const hpPct = Math.round((st.hp / Math.max(1, st.maxHp)) * 100);
                          return (
                            <div
                              key={st.structureId}
                              className="rounded-xl border border-amber-500/35 bg-[#120e07] p-2.5 space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <FrontierStructureGlyph kind={st.kind} size={34} />
                                  <span className="text-xs font-bold text-white truncate">{st.name}</span>
                                </div>
                                <span className="shrink-0 font-mono-tabular text-[10px] font-bold text-amber-200">
                                  {Math.round(st.hp)}/{st.maxHp} HP ({hpPct}%)
                                </span>
                              </div>
                              <div className="h-1 w-full overflow-hidden rounded-full bg-slate-900">
                                <div
                                  className={`h-full ${hpPct > 30 ? 'bg-amber-400' : 'bg-rose-500'}`}
                                  style={{ width: `${hpPct}%` }}
                                />
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex flex-wrap gap-1">
                                  {COST_RESOURCE_KEYS.map((key) => {
                                    const req = preview.cost[key] ?? 0;
                                    if (req <= 0) return null;
                                    const have = snapshot.world.resources[key];
                                    return (
                                      <FrontierResourceCostChip
                                        key={key}
                                        resourceKey={key}
                                        amount={req}
                                        sufficient={have >= req}
                                      />
                                    );
                                  })}
                                </div>
                                <button
                                  type="button"
                                  disabled={!preview.affordable}
                                  onClick={() => handleRepairTarget(st.structureId)}
                                  className="shrink-0 rounded-lg border border-emerald-400/70 bg-emerald-600/80 px-2.5 py-1 text-[10px] font-black text-white hover:bg-emerald-500 cursor-pointer disabled:opacity-45"
                                >
                                  Reparar
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </>
                )}
              </div>
            </aside>
          )}
        </div>

        {/* Banner no destructivo cuando el Núcleo de Colonia cae a 0 HP */}
        {threatState.defeatTriggered && (
          <div
            role="alert"
            data-testid="frontier-colony-defeated-banner"
            className="pointer-events-auto mx-auto mb-2 w-full max-w-xl rounded-2xl border border-rose-500/80 bg-[#220612]/95 px-4 py-3 backdrop-blur-md shadow-[0_14px_40px_rgba(0,0,0,0.7)] flex flex-wrap items-center justify-between gap-3"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2 text-sm font-black text-rose-200">
                <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
                <span>COLONIA CAÍDA — NÚCLEO DESACTIVADO</span>
              </div>
              <p className="text-[11px] text-rose-100/85">
                Tu mundo, inventario y módulos intactos siguen guardados en IndexedDB.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleRecoverColonyCore}
                className="rounded-xl border border-amber-400/80 bg-amber-600/90 px-3 py-1.5 text-xs font-black text-white hover:bg-amber-500 cursor-pointer"
              >
                Recuperar Núcleo
              </button>
              <button
                type="button"
                onClick={() => void handleSaveAndExit()}
                className="rounded-xl border border-slate-500/70 bg-slate-900/90 px-3 py-1.5 text-xs font-bold text-slate-200 hover:border-cyan-400 cursor-pointer"
              >
                Guardar y salir
              </button>
            </div>
          </div>
        )}

        {/* ==================== ZONA INFERIOR (BARRA CONSTRUCCIÓN O MINERÍA + RADAR) ==================== */}
        <footer
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          className="shrink-0 flex flex-nowrap items-end justify-between gap-2 sm:gap-3"
        >
          {/* Izquierda: Leyenda compacta de controles */}
          <div className="pointer-events-auto hidden lg:block rounded-xl border border-teal-500/30 bg-[#04131d]/82 px-3 py-2 text-[11px] text-teal-200/85 backdrop-blur-md space-y-0.5">
            <div className="flex items-center gap-1.5 font-bold text-cyan-200">
              <Compass className="h-3.5 w-3.5" />
              <span>{isBuildModeActive ? 'Modo Construcción Activo' : 'Controles de Exploración'}</span>
            </div>
            {isBuildModeActive ? (
              <>
                <div className="font-mono-tabular text-[10px] text-emerald-200/90">
                  Clic / Toque en lienzo: Colocar · [R]: Rotar · [ESC] / Clic Der.: Cancelar
                </div>
                <div className="font-mono-tabular text-[10px] text-teal-200/75">
                  WASD / Flechas: Mover nave · Rueda: Zoom · [B]: Catálogo
                </div>
              </>
            ) : (
              <>
                <div className="font-mono-tabular text-[10px] text-teal-200/75">
                  WASD: Volar · [Q]: Escáner · [TAB]: Mapa · [F]: Explorar POI · [B]: Construir
                </div>
                <div className="font-mono-tabular text-[10px] text-amber-200/90">
                  Mantener SHIFT: Minar ({FRONTIER_MINING_CONFIG.MINING_RANGE_PX} px) · [E]: Compuerta
                </div>
              </>
            )}
          </div>

          {/* Centro: Barra de Construcción Activa (si hay módulo seleccionado) O Panel de Minería + Compuerta cercana */}
          {isBuildModeActive && selectedBlueprint ? (
            <section
              aria-label="Controles de construcción modular"
              data-testid="frontier-build-mode-bar"
              className="pointer-events-auto mx-auto w-full max-w-xl rounded-2xl border border-emerald-400/55 bg-[#041520]/94 p-3 backdrop-blur-md shadow-[0_12px_34px_rgba(0,0,0,0.6)] space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <FrontierStructureGlyph kind={selectedBlueprint.kind} size={40} />
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs sm:text-sm font-black text-white truncate">
                        {selectedBlueprint.name}
                      </span>
                      <span className="rounded border border-cyan-400/45 bg-cyan-950/75 px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold text-cyan-200">
                        {buildPreview?.placementMode === 'EDGE' && buildPreview.edgeSide
                          ? `Borde ${edgeSideLabelEs(buildPreview.edgeSide)} · (${buildPreview.gridX}, ${buildPreview.gridY})`
                          : buildPreview?.placementMode === 'CORNER'
                            ? `Vértice (${buildPreview.gridX}, ${buildPreview.gridY})`
                            : `(${buildPreview?.gridX ?? 0}, ${buildPreview?.gridY ?? 0})${
                                selectedBlueprint.rotatable ? ` · ${buildRotationDeg}°` : ''
                              }`}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span className="font-semibold text-teal-200/85">
                        {getStructureVisualSpec(selectedBlueprint.kind).roleLabel}
                      </span>
                      {getStructureVisualSpec(selectedBlueprint.kind).functionalRadiusLabel && (
                        <span className="font-mono-tabular text-cyan-300/85">
                          · {getStructureVisualSpec(selectedBlueprint.kind).functionalRadiusLabel}
                        </span>
                      )}
                      {buildPreview?.replacesStructureId && (
                        <span className="rounded border border-cyan-300/65 bg-cyan-950/85 px-1.5 py-0.5 font-mono-tabular text-[9px] font-bold text-cyan-100">
                          Sustituye muro
                        </span>
                      )}
                      {buildPreview?.linkedToCore && (
                        <span className="inline-flex items-center gap-1 rounded border border-emerald-400/50 bg-emerald-950/75 px-1.5 py-0.5 font-mono-tabular text-[9px] font-bold text-emerald-200">
                          <Link2 className="h-2.5 w-2.5" />
                          Núcleo
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <span
                  data-testid="frontier-build-validity-badge"
                  className={`rounded border px-2 py-0.5 font-mono-tabular text-[10px] font-bold ${
                    buildPreview?.valid
                      ? buildPreview.replacesStructureId
                        ? 'border-cyan-400/65 bg-cyan-950/85 text-cyan-200'
                        : 'border-emerald-400/60 bg-emerald-950/80 text-emerald-200'
                      : 'border-rose-400/60 bg-rose-950/80 text-rose-200'
                  }`}
                >
                  {buildPreview?.valid
                    ? buildPreview.replacesStructureId
                      ? 'SUSTITUIR'
                      : 'VÁLIDA'
                    : 'INVÁLIDA'}
                </span>
              </div>

              <div
                className={`text-[11px] font-medium ${
                  buildPreview?.valid ? 'text-emerald-200/90' : 'text-rose-200/95'
                }`}
              >
                {buildPreview?.message ??
                  'Mueve el cursor o usa las flechas táctiles para elegir una casilla o borde de plataforma.'}
              </div>

              {/* Botonera táctil y de escritorio: mover casilla + rotar + confirmar + cancelar */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                {/* Cruceta táctil para ajustar casilla en pantalla táctil */}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => sceneRef.current?.nudgeBuildCursor(-1, 0)}
                    aria-label="Mover vista previa a la izquierda"
                    className="rounded-lg border border-teal-500/40 bg-[#061e2b] p-2 text-teal-100 hover:border-cyan-400 cursor-pointer"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => sceneRef.current?.nudgeBuildCursor(0, -1)}
                    aria-label="Mover vista previa arriba"
                    className="rounded-lg border border-teal-500/40 bg-[#061e2b] p-2 text-teal-100 hover:border-cyan-400 cursor-pointer"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => sceneRef.current?.nudgeBuildCursor(0, 1)}
                    aria-label="Mover vista previa abajo"
                    className="rounded-lg border border-teal-500/40 bg-[#061e2b] p-2 text-teal-100 hover:border-cyan-400 cursor-pointer"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => sceneRef.current?.nudgeBuildCursor(1, 0)}
                    aria-label="Mover vista previa a la derecha"
                    className="rounded-lg border border-teal-500/40 bg-[#061e2b] p-2 text-teal-100 hover:border-cyan-400 cursor-pointer"
                  >
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  {selectedBlueprint.rotatable && (
                    <button
                      type="button"
                      onClick={handleRotateBuild}
                      data-testid="frontier-build-rotate-btn"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/55 bg-cyan-950/75 px-3 py-2 text-xs font-bold text-cyan-100 hover:bg-cyan-900/80 cursor-pointer"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                      <span>Rotar [R]</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={!buildPreview?.valid}
                    onClick={handleConfirmBuild}
                    data-testid="frontier-build-confirm-btn"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/75 bg-emerald-600/85 px-3.5 py-2 text-xs font-black text-white hover:bg-emerald-500 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>{buildPreview?.replacesStructureId ? 'Sustituir' : 'Confirmar'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCancelBuild}
                    data-testid="frontier-build-cancel-btn"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-500/65 bg-slate-900/85 px-3 py-2 text-xs font-bold text-slate-200 hover:border-rose-400/70 hover:text-rose-100 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Cancelar</span>
                  </button>
                </div>
              </div>
            </section>
          ) : (
            <div className="pointer-events-auto mx-auto flex-1 min-w-0 w-full max-w-md space-y-1.5 sm:space-y-2">
              {/* Indicador compacto de Rumbo Activo (Waypoint) */}
              {(hud?.activeWaypoint ?? activeWaypoint) && (() => {
                const wp = hud?.activeWaypoint ?? activeWaypoint!;
                const distPx =
                  hud?.waypointDistancePx ??
                  Math.round(
                    Math.hypot(
                      wp.worldX - (hud?.shipX ?? snapshot.world.playerState.x),
                      wp.worldY - (hud?.shipY ?? snapshot.world.playerState.y)
                    )
                  );
                return (
                  <div
                    data-testid="frontier-active-waypoint-pill"
                    className="flex items-center justify-between gap-2 rounded-xl border border-cyan-400/50 bg-[#041825]/92 px-2.5 py-1.5 backdrop-blur-md shadow-[0_6px_18px_rgba(0,0,0,0.45)]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {wp.poiArchetype ? (
                        <FrontierPoiGlyph archetype={wp.poiArchetype} size={22} showFrame={false} />
                      ) : (
                        <Navigation
                          className="h-3.5 w-3.5 shrink-0"
                          style={{ color: wp.accentColorHex }}
                        />
                      )}
                      <span className="truncate text-[11px] font-extrabold text-cyan-100">
                        Rumbo: {wp.label}
                      </span>
                      <span className="shrink-0 font-mono-tabular text-[10px] font-bold text-cyan-300">
                        {distPx} px
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSetNavigationWaypoint(null)}
                      aria-label="Quitar rumbo activo"
                      data-testid="frontier-clear-waypoint-btn"
                      className="shrink-0 rounded-md border border-slate-600/60 bg-slate-900/80 p-1 text-slate-300 hover:border-rose-400/70 hover:text-white cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })()}

              {/* Tarjeta contextual de Punto de Interés cercano ([F]) */}
              {hud?.nearbyPoi && (
                <div
                  data-testid="frontier-nearby-poi-card"
                  className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 rounded-xl border bg-[#041826]/95 px-2.5 py-2 backdrop-blur-md shadow-[0_10px_28px_rgba(0,0,0,0.55)]"
                  style={{ borderColor: `${hud.nearbyPoi.accentColorHex}88` }}
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <FrontierPoiGlyph archetype={hud.nearbyPoi.archetype} size={38} />
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-black text-white">
                          {hud.nearbyPoi.displayName}
                        </span>
                        <span className="shrink-0 font-mono-tabular text-[10px] text-cyan-300">
                          {hud.nearbyPoi.surfaceDistancePx} px
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        {hud.nearbyPoi.reward.minerals ? (
                          <FrontierResourceCostChip
                            resourceKey="minerals"
                            amount={hud.nearbyPoi.reward.minerals}
                            prefix="+"
                            showLabel={false}
                          />
                        ) : null}
                        {hud.nearbyPoi.reward.alloy ? (
                          <FrontierResourceCostChip
                            resourceKey="alloy"
                            amount={hud.nearbyPoi.reward.alloy}
                            prefix="+"
                            showLabel={false}
                          />
                        ) : null}
                        {hud.nearbyPoi.reward.crystal ? (
                          <FrontierResourceCostChip
                            resourceKey="crystal"
                            amount={hud.nearbyPoi.reward.crystal}
                            prefix="+"
                            showLabel={false}
                          />
                        ) : null}
                        {hud.nearbyPoi.reward.energy ? (
                          <FrontierResourceCostChip
                            resourceKey="energy"
                            amount={hud.nearbyPoi.reward.energy}
                            prefix="+"
                            showLabel={false}
                          />
                        ) : null}
                        {hud.nearbyPoi.revealsSurroundingChunks && (
                          <span className="inline-flex items-center gap-0.5 rounded border border-sky-400/55 bg-sky-950/75 px-1.5 py-0.5 font-mono-tabular text-[9px] font-bold text-sky-200">
                            <Sparkles className="h-2.5 w-2.5" />
                            3×3
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleInteractNearbyPoi(hud.nearbyPoi!.poiId)}
                    data-testid="frontier-nearby-poi-interact-btn"
                    className="shrink-0 rounded-xl border border-cyan-300/75 bg-cyan-600/90 px-2.5 py-1.5 font-mono-tabular text-[11px] font-black text-white hover:bg-cyan-500 cursor-pointer"
                  >
                    [F] {hud.nearbyPoi.actionLabel}
                  </button>
                </div>
              )}

              {hud?.nearbyGate && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-cyan-400/55 bg-[#041926]/92 px-3 py-2 backdrop-blur-md shadow-[0_8px_24px_rgba(0,0,0,0.5)]">
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-cyan-100 truncate">
                      {hud.nearbyGate.name}
                      {hud.nearbyGate.edgeSide ? ` · ${edgeSideLabelEs(hud.nearbyGate.edgeSide)}` : ''}
                    </div>
                    <div className="font-mono-tabular text-[10px] text-cyan-300/80">
                      Estado: {hud.nearbyGate.doorState === 'OPEN' ? 'ABIERTA (paso libre)' : 'CERRADA (bloqueada)'} · {hud.nearbyGate.distancePx} px
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleGateDoor(hud.nearbyGate!.structureId)}
                    data-testid="frontier-nearby-gate-toggle-btn"
                    className={`shrink-0 rounded-lg border px-2.5 py-1.5 font-mono-tabular text-[11px] font-black cursor-pointer ${
                      hud.nearbyGate.doorState === 'OPEN'
                        ? 'border-emerald-400/70 bg-emerald-600/80 text-white hover:bg-emerald-500'
                        : 'border-cyan-400/70 bg-cyan-600/80 text-white hover:bg-cyan-500'
                    }`}
                  >
                    [E] {hud.nearbyGate.doorState === 'OPEN' ? 'Cerrar' : 'Abrir'}
                  </button>
                </div>
              )}

              <section
                aria-label="Estado de minería"
                data-testid="frontier-mining-hud"
                className="w-full rounded-2xl border border-teal-500/40 bg-[#04131d]/90 p-2.5 sm:p-3 backdrop-blur-md shadow-[0_12px_32px_rgba(0,0,0,0.55)] space-y-1.5 sm:space-y-2"
              >
              {targetAst ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Crosshair
                        className="h-4 w-4 shrink-0"
                        style={{ color: targetAst.accentColorHex }}
                      />
                      <span className="truncate text-xs sm:text-sm font-black text-white">
                        {targetAst.displayName}
                      </span>
                      <span
                        className={`shrink-0 inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold ${
                          RESOURCE_META[targetAst.resourceKind].badgeCls
                        }`}
                      >
                        <FrontierResourceGlyph resourceKey={targetAst.resourceKind} size={13} />
                        {RESOURCE_META[targetAst.resourceKind].label}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono-tabular text-[11px] font-bold text-teal-200">
                      {targetAst.surfaceDistancePx} px
                    </span>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between font-mono-tabular text-[10px]">
                      <span className="text-teal-200/80">Depósito restante</span>
                      <span className="font-bold text-white">
                        {targetAst.depleted
                          ? 'AGOTADO (0)'
                          : `${targetAst.remainingYield} / ${targetAst.maxYield}`}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-900 border border-slate-700">
                      <div
                        className="h-full transition-all duration-150"
                        style={{
                          width: `${targetYieldPct}%`,
                          backgroundColor: targetAst.depleted ? '#64748b' : targetAst.accentColorHex,
                        }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-0.5">
                    <div className="flex-1 space-y-1">
                      <div className="flex items-center justify-between font-mono-tabular text-[10px]">
                        <span
                          className={
                            hud?.isMiningActive
                              ? 'font-bold text-cyan-300'
                              : hud?.miningStatus === 'INSUFFICIENT_ENERGY'
                                ? 'font-bold text-rose-300'
                                : 'text-teal-200/80'
                          }
                        >
                          {hud?.isMiningActive
                            ? `EXTRAYENDO (+${FRONTIER_MINING_CONFIG.YIELD_PER_PULSE} / -${FRONTIER_MINING_CONFIG.ENERGY_COST_PER_PULSE} E)`
                            : hud?.miningFeedbackMessage ?? 'Listo — mantén SHIFT para minar'}
                        </span>
                        {hud?.isMiningActive && (
                          <span className="font-bold text-cyan-200">{miningProgressPct}%</span>
                        )}
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
                        <div
                          className="h-full bg-cyan-400 transition-all duration-75"
                          style={{ width: `${hud?.isMiningActive ? miningProgressPct : 0}%` }}
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={
                        (hud?.scannerCooldownRemainingMs ?? 0) > 0 ||
                        snapshot.world.resources.energy < FRONTIER_EXPLORATION_CONFIG.SCANNER_ENERGY_COST
                      }
                      onClick={handleRunScannerPulse}
                      data-testid="frontier-scanner-pulse-btn"
                      title={`Pulso de Escáner [Q] (-${FRONTIER_EXPLORATION_CONFIG.SCANNER_ENERGY_COST} E)`}
                      className="shrink-0 inline-flex items-center gap-1 rounded-xl border border-cyan-400/55 bg-cyan-950/75 px-2.5 py-2 font-mono-tabular text-[11px] font-bold text-cyan-100 hover:bg-cyan-900/80 cursor-pointer disabled:opacity-45"
                    >
                      <Radar className="h-3.5 w-3.5 text-cyan-300" />
                      <span>
                        {(hud?.scannerCooldownRemainingMs ?? 0) > 0
                          ? `${((hud?.scannerCooldownRemainingMs ?? 0) / 1000).toFixed(1)}s`
                          : '[Q]'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={targetAst.depleted}
                      onPointerDown={() => sceneRef.current?.setHudMiningHeld(true)}
                      onPointerUp={() => sceneRef.current?.setHudMiningHeld(false)}
                      onPointerLeave={() => sceneRef.current?.setHudMiningHeld(false)}
                      onPointerCancel={() => sceneRef.current?.setHudMiningHeld(false)}
                      data-testid="frontier-hold-mine-btn"
                      className={`shrink-0 inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-black transition-all cursor-pointer disabled:opacity-45 ${
                        hud?.isMiningActive
                          ? 'border-cyan-300 bg-cyan-500/30 text-white shadow-[0_0_16px_rgba(56,189,248,0.45)]'
                          : 'border-amber-400/60 bg-amber-950/75 text-amber-100 hover:bg-amber-900/80'
                      }`}
                    >
                      <Pickaxe className="h-3.5 w-3.5" />
                      <span>[SHIFT] Minar</span>
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 text-xs font-extrabold text-amber-200">
                      <Pickaxe className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                      <span>
                        {hud?.miningStatus === 'NO_TARGET_IN_RANGE' ||
                        hud?.miningStatus === 'OUT_OF_RANGE'
                          ? 'Fuera de rango de minería'
                          : hud?.miningStatus === 'ASTEROID_DEPLETED'
                            ? 'Asteroide agotado'
                            : 'Escáner y Minería'}
                      </span>
                    </div>
                    <p
                      data-testid="frontier-mining-feedback"
                      className="text-[11px] leading-snug text-teal-100/85"
                    >
                      {hud?.miningFeedbackMessage ??
                        'Sin asteroide válido en rango — acércate a un asteroide y mantén SHIFT.'}
                    </p>
                    {hud?.nearestOutOfRangeDistPx !== null &&
                      hud?.nearestOutOfRangeDistPx !== undefined && (
                        <div className="font-mono-tabular text-[10px] text-cyan-300/85">
                          Asteroide activo más cercano: a {hud.nearestOutOfRangeDistPx} px (rango:{' '}
                          {FRONTIER_MINING_CONFIG.MINING_RANGE_PX} px)
                        </div>
                      )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={
                        (hud?.scannerCooldownRemainingMs ?? 0) > 0 ||
                        snapshot.world.resources.energy < FRONTIER_EXPLORATION_CONFIG.SCANNER_ENERGY_COST
                      }
                      onClick={handleRunScannerPulse}
                      data-testid="frontier-scanner-pulse-btn"
                      title={`Pulso de Escáner [Q] (-${FRONTIER_EXPLORATION_CONFIG.SCANNER_ENERGY_COST} E)`}
                      className="inline-flex items-center gap-1 rounded-xl border border-cyan-400/60 bg-cyan-950/80 px-2.5 py-2 font-mono-tabular text-[11px] font-bold text-cyan-100 hover:bg-cyan-900/80 cursor-pointer disabled:opacity-45"
                    >
                      <Radar className="h-3.5 w-3.5 text-cyan-300" />
                      <span>
                        {(hud?.scannerCooldownRemainingMs ?? 0) > 0
                          ? `${((hud?.scannerCooldownRemainingMs ?? 0) / 1000).toFixed(1)}s`
                          : '[Q] Escáner'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onPointerDown={() => sceneRef.current?.setHudMiningHeld(true)}
                      onPointerUp={() => sceneRef.current?.setHudMiningHeld(false)}
                      onPointerLeave={() => sceneRef.current?.setHudMiningHeld(false)}
                      onPointerCancel={() => sceneRef.current?.setHudMiningHeld(false)}
                      className="rounded-xl border border-slate-600/70 bg-slate-900/80 px-2.5 py-2 font-mono-tabular text-[11px] font-bold text-slate-300 hover:border-amber-400/50 cursor-pointer"
                    >
                      [SHIFT]
                    </button>
                  </div>
                </div>
              )}
            </section>
            </div>
          )}

          {/* Derecha: Radar local compacto */}
          <aside className="pointer-events-auto hidden sm:flex [@media(max-height:480px)]:hidden shrink-0 flex-col items-center rounded-2xl border border-teal-500/35 bg-[#04131d]/88 p-2.5 backdrop-blur-md shadow-[0_10px_28px_rgba(0,0,0,0.45)]">
            <div className="mb-1 flex w-full items-center justify-between font-mono-tabular text-[9px] font-bold uppercase tracking-wider text-teal-300/80">
              <span>Radar Local</span>
              <span>{hud?.speedPxPerSec ?? 0} u/s</span>
            </div>
            <svg
              width={RADAR_SVG_SIZE}
              height={RADAR_SVG_SIZE}
              viewBox={`0 0 ${RADAR_SVG_SIZE} ${RADAR_SVG_SIZE}`}
              className="rounded-xl border border-teal-500/25 bg-[#020a10]"
            >
              <circle
                cx={RADAR_HALF}
                cy={RADAR_HALF}
                r={RADAR_HALF - 4}
                fill="none"
                stroke="#0f2f3f"
                strokeWidth="1"
              />
              <circle
                cx={RADAR_HALF}
                cy={RADAR_HALF}
                r={RADAR_HALF * 0.55}
                fill="none"
                stroke="#0f2f3f"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
              <circle
                cx={RADAR_HALF}
                cy={RADAR_HALF}
                r={(FRONTIER_MINING_CONFIG.MINING_RANGE_PX / RADAR_RADIUS_WORLD_PX) * (RADAR_HALF - 6)}
                fill="none"
                stroke="#14b8a6"
                strokeOpacity="0.45"
                strokeWidth="1"
              />

              {(hud?.radarBlips ?? []).map((blip) => {
                const shipX = hud?.shipX ?? 0;
                const shipY = hud?.shipY ?? 0;
                const dx = blip.x - shipX;
                const dy = blip.y - shipY;
                const dist = Math.hypot(dx, dy);
                const maxR = RADAR_HALF - 7;

                if (
                  dist > RADAR_RADIUS_WORLD_PX &&
                  blip.kind !== 'COLONY' &&
                  blip.kind !== 'WAYPOINT'
                ) {
                  return null;
                }

                const clampedDist = Math.min(dist, RADAR_RADIUS_WORLD_PX);
                const scale =
                  dist > 0.001 ? ((clampedDist / RADAR_RADIUS_WORLD_PX) * maxR) / dist : 0;
                const rx = RADAR_HALF + dx * scale;
                const ry = RADAR_HALF + dy * scale;

                if (blip.kind === 'COLONY') {
                  return (
                    <polygon
                      key={blip.id}
                      points={`${rx},${ry - 4.5} ${rx + 4.5},${ry} ${rx},${ry + 4.5} ${rx - 4.5},${ry}`}
                      fill="#34d399"
                      stroke="#ecfdf5"
                      strokeWidth="0.9"
                    />
                  );
                }

                if (blip.kind === 'WAYPOINT') {
                  return (
                    <g key={blip.id}>
                      <circle
                        cx={rx}
                        cy={ry}
                        r="5.5"
                        fill="none"
                        stroke={blip.accentColorHex}
                        strokeWidth="1.5"
                        strokeDasharray="2.5 1.5"
                      />
                      <circle cx={rx} cy={ry} r="2" fill={blip.accentColorHex} />
                    </g>
                  );
                }

                if (blip.kind === 'POI') {
                  return (
                    <polygon
                      key={blip.id}
                      points={`${rx},${ry - 4} ${rx + 4},${ry} ${rx},${ry + 4} ${rx - 4},${ry}`}
                      fill={blip.accentColorHex}
                      fillOpacity={blip.claimed ? 0.35 : 0.92}
                      stroke={blip.claimed ? '#64748b' : '#f8fafc'}
                      strokeWidth="0.9"
                    />
                  );
                }

                if (blip.kind === 'ENEMY') {
                  return (
                    <polygon
                      key={blip.id}
                      points={`${rx},${ry - 3.6} ${rx + 3.6},${ry + 3.2} ${rx - 3.6},${ry + 3.2}`}
                      fill="#fb7185"
                      stroke="#ffe4e6"
                      strokeWidth="0.7"
                    />
                  );
                }

                if (blip.kind === 'STRUCTURE') {
                  return (
                    <rect
                      key={blip.id}
                      x={rx - 2.2}
                      y={ry - 2.2}
                      width="4.4"
                      height="4.4"
                      fill={blip.accentColorHex}
                      fillOpacity="0.92"
                    />
                  );
                }

                return (
                  <g key={blip.id}>
                    {blip.isTarget && (
                      <circle
                        cx={rx}
                        cy={ry}
                        r="5.5"
                        fill="none"
                        stroke="#38bdf8"
                        strokeWidth="1.2"
                      />
                    )}
                    <circle
                      cx={rx}
                      cy={ry}
                      r={blip.kind === 'DEPLETED' ? 1.8 : 2.8}
                      fill={blip.accentColorHex}
                      fillOpacity={blip.kind === 'DEPLETED' ? 0.5 : 0.95}
                    />
                  </g>
                );
              })}

              <circle
                cx={RADAR_HALF}
                cy={RADAR_HALF}
                r="3.2"
                fill="#38bdf8"
                stroke="#ffffff"
                strokeWidth="1"
              />
            </svg>
          </aside>
        </footer>
      </div>

      {/* Modal interactivo del Mapa de Sector (Etapa 7.2) */}
      {sectorMapOpen && sectorMapOverview && (
        <FrontierSectorMapModal
          overview={sectorMapOverview}
          activeWaypoint={hud?.activeWaypoint ?? activeWaypoint}
          onSetWaypoint={handleSetNavigationWaypoint}
          onClose={() => setSectorMapOpen(false)}
        />
      )}
    </main>
  );
};
