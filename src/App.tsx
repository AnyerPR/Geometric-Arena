/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Phaser from 'phaser';
import {
  Crosshair,
  Compass,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  Award,
  Heart,
  ShieldAlert,
  ShieldCheck,
  GitBranch,
  Lock,
  Zap,
  Flame,
  Shield,
  Sparkles,
  Thermometer,
  Swords,
  Skull,
  Cpu,
  Wrench,
  X,
  CheckCircle2,
  Archive,
  Gamepad2,
  Menu,
  Eye,
  EyeOff,
  Smartphone,
  Wifi,
  Copy,
  Check,
  Users,
  LogOut,
  Sliders,
} from 'lucide-react';
import { AccountModal } from './components/AccountModal';
import { AegisStationTerminalsModal } from './components/AegisStationTerminalsModal';
import { EvolutionTreeModal } from './components/EvolutionTreeModal';
import { FrontierOfflineModal } from './components/FrontierOfflineModal';
import { HudLayoutEditorModal } from './components/HudLayoutEditorModal';
import { MainMenuScreen } from './components/MainMenuScreen';
import type { OfflineFrontierRoom } from './frontier';

const LazyFrontierOfflineSessionView = React.lazy(() =>
  import('./components/FrontierOfflineSessionView').then((mod) => ({
    default: mod.FrontierOfflineSessionView,
  }))
);
import { MecaConstructorModal } from './components/MecaConstructorModal';
import { MedievalMatchOverlay } from './components/MedievalMatchOverlay';
import { MedievalTrainingModal } from './components/MedievalTrainingModal';
import {
  MenuShopModal,
  type MenuShopTabId,
} from './components/MenuShopModal';
import { MobileMedievalTouchControls } from './components/MobileMedievalTouchControls';
import {
  MobilePvpTouchControls,
} from './components/MobilePvpTouchControls';
import {
  MobileTouchControls,
  type MobileLockedTargetBadge,
} from './components/MobileTouchControls';
import { OnlineMultiplayerModal } from './components/OnlineMultiplayerModal';
import { PilotCombatHud } from './components/PilotCombatHud';
import {
  ProfileModal,
  type AchievementFilter,
  type ProfileModalTab,
} from './components/ProfileModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { PvpCameraSettingsControl } from './components/PvpCameraSettingsControl';
import { PvpMatchOverlay } from './components/PvpMatchOverlay';
import { PvpModeSelectorModal } from './components/PvpModeSelectorModal';
import { RankingModal } from './components/RankingModal';
import { SurvivalHudOverlay } from './components/SurvivalHudOverlay';
import { CampaignHudOverlay } from './components/CampaignHudOverlay';
import { useDeviceProfile } from './game/systems/DeviceProfile';
import { playerCosmeticStore } from './game/systems/PlayerCosmeticStore';
import { playerMecaStore } from './game/systems/PlayerMecaStore';
import { uiAudioController } from './game/systems/UiAudioController';
import {
  type PilotWeaponSlotId,
} from '../shared/config/PilotCombatConfig';
import {
  type CampaignActionPayload,
  type InvasionActionPayload,
  type MissionProgressionActionPayload,
  type PilotCombatActionKind,
} from '../shared/protocol/GameProtocol';
import { INVASION_PHASE_LABELS } from '../shared/config/StationInvasionConfig';
import { STATION_MISSION_BY_ID } from '../shared/config/StationMissionProgressionConfig';
import {
  type ReactorCircuitId,
  type ReactorCircuitLevel,
  type SecurityDoorControlMode,
  type ShipCalibrationProfileId,
} from '../shared/config/SpaceStationConfig';
import {
  GreenBadgeIcon,
  SciFiBar,
  SciFiButton,
  SciFiPanel,
  SciFiSwitch,
  SkillArtIcon,
  TacticalPips,
  UiIcon,
} from './components/SciFiUiKit';
import {
  BOSS_CREST_ICON_URL,
  getSciFiButtonCssVars,
} from './game/config/UiAssetsConfig';
import { TouchOneShotAction } from './game/systems/InputController';
import {
  useHudLayout,
  type HudLayoutProfileKey,
} from './game/systems/HudLayoutStore';
import { useMedievalMobileAimMode } from './game/systems/MedievalControlSettings';
import { ARENA_CONFIG } from './game/config/ArenaConfig';
import {
  ALL_BOSS_ARCHETYPE_IDS,
  BOSS_ARCHETYPES,
  KILLS_PER_FAMILY_FOR_BOSS,
} from './game/config/BossConfig';
import {
  AUXILIARY_SKILL_CATALOG,
  BOSS_UNIQUE_SKILL_CATALOG,
  REPAIR_STATION_OPTIONS_CONFIG,
  SAFE_ZONE_STATIONS_CONFIG,
  findAuxiliarySkillById,
  getBossUniqueSkillsByBossId,
} from './game/config/EconomyConfig';
import {
  ACTIVE_ENEMY_ARCHETYPE_IDS,
  ENEMY_ARCHETYPES,
} from './game/config/EnemyConfig';
import {
  EVOLUTION_BRANCH_LABELS,
  EVOLUTION_DEFINITIONS,
  EVOLUTION_MILESTONE_LEVELS,
  INITIAL_EVOLUTION_ID,
} from './game/config/EvolutionConfig';
import { calculateRequiredXpForLevel } from './game/config/ExperienceConfig';
import { PARRY_DEFAULT_CONFIG } from './game/config/ParryConfig';
import { PLAYER_BASE_CONFIG } from './game/config/PlayerConfig';
import { KINETIC_PULSE_PROJECTILE_CONFIG } from './game/config/ProjectileConfig';
import { SAFE_ZONE_CONFIG } from './game/config/SafeZoneConfig';
import { BASE_WEAPON_HEAT_CONFIG } from './game/config/WeaponHeatConfig';
import { createPhaserGameConfig } from './game/config/PhaserConfig';
import {
  ArenaScene,
  BranchLockTestResult,
  EconomyVerificationSuiteResult,
  EnemyDefeatXpTestResult,
  EnemyParryProjectileTestResult,
  ParryContactTestResult,
  Phase2AuxiliaryVerificationSuiteResult,
  SafeZoneBlockTestResult,
  ThermalOverheatTestResult,
} from './game/scenes/ArenaScene';
import {
  OnlineArenaScene,
  type OnlineArenaExtraState,
} from './game/scenes/OnlineArenaScene';
import { PvpArenaScene } from './game/scenes/PvpArenaScene';
import { MedievalArenaScene } from './game/scenes/MedievalArenaScene';
import { computeStationMinimapRectPercents } from './game/world/SpaceStationRenderer';
import {
  createInitialStationSystemsSnapshot,
  onlineRoomService,
  type OnlineSessionSnapshot,
} from './network/ColyseusClient';
import {
  pvpClientService,
  type PvpSessionSnapshot,
} from './network/PvpClientService';
import {
  medievalPvpClientService,
  type MedievalSessionSnapshot,
} from './network/MedievalPvpClientService';
import { medievalTrainingController } from './game/systems/MedievalTrainingController';
import type {
  MedievalAttackKind,
  MedievalTrainingConfig,
  MedievalWeaponId,
} from '../shared/config/MedievalArenaConfig';
import {
  localPvpTrainingService,
  type PvpTrainingSessionSnapshot,
} from './network/LocalPvpTrainingService';
import type { PvpCpuDifficulty } from '../shared/config/PvpCpuConfig';
import {
  accountClient,
  type AccountClientSnapshot,
} from './network/AccountClient';
import {
  type ArsenalActionPayload,
  type CommunicationsActionPayload,
  type GameSessionMode,
  type InfirmaryActionPayload,
  type LaboratoryActionPayload,
  type OperationsActionPayload,
  type ReactorControlActionType,
  type SecuritySetSystemPayload,
} from '../shared/protocol/GameProtocol';
import {
  AbilityActivationResult,
  AbilityCleanupVerification,
} from './game/systems/AbilitySystem';
import { ParryActivationResult } from './game/systems/ParrySystem';
import {
  ArenaTelemetryState,
  AuxiliarySkillSlotKey,
  AuxiliarySlotTelemetryState,
  BossArchetypeId,
  BossSystemTelemetryState,
  EnemyArchetypeId,
  EvolutionAbilitySpec,
  EvolutionBranch,
  ParryRejectionReason,
  ParryStatus,
  PlayerAbilityState,
  PlayerEconomyTelemetryState,
  PlayerEvolutionState,
  PlayerParryState,
  PlayerWeaponHeatState,
  SafeZoneStationKind,
  SpecialAbilityKind,
  SpecialAbilityRejectionReason,
  WeaponHeatStatus,
} from './game/types/GameTypes';

const INITIAL_REQUIRED_XP = calculateRequiredXpForLevel(1);

const INITIAL_EVOLUTION_STATE: PlayerEvolutionState = {
  selectedBranch: null,
  currentEvolutionId: INITIAL_EVOLUTION_ID,
  currentEvolutionName: PLAYER_BASE_CONFIG.archetypeName,
  unlockedEvolutionIds: [INITIAL_EVOLUTION_ID],
  history: [
    {
      evolutionId: INITIAL_EVOLUTION_ID,
      evolutionName: PLAYER_BASE_CONFIG.archetypeName,
      branch: 'BASE',
      requiredLevel: 1,
      unlockedAtLevel: 1,
      selectedAtTimestampMs: 0,
    },
  ],
  pendingChoice: null,
  availableEvolutionIds: [],
  hasAvailableEvolution: false,
  isPausedForEvolution: false,
  nextEvolutionLevel: EVOLUTION_MILESTONE_LEVELS[0],
};

const INITIAL_STARTER_ABILITY =
  EVOLUTION_DEFINITIONS.find((def) => def.id === INITIAL_EVOLUTION_ID)
    ?.specialAbilities[0] ?? null;

const INITIAL_ABILITY_STATE: PlayerAbilityState = INITIAL_STARTER_ABILITY
  ? {
      equipped: true,
      id: INITIAL_STARTER_ABILITY.id,
      kind: INITIAL_STARTER_ABILITY.kind,
      name: INITIAL_STARTER_ABILITY.name,
      description: INITIAL_STARTER_ABILITY.description,
      tier: INITIAL_STARTER_ABILITY.tier,
      status: 'READY',
      durationMs: INITIAL_STARTER_ABILITY.durationMs,
      activeRemainingMs: 0,
      cooldownMs: INITIAL_STARTER_ABILITY.cooldownMs,
      cooldownRemainingMs: 0,
      activeProgressPercent: 0,
      cooldownProgressPercent: 100,
      activationsCount: 0,
      devastatorShotsFired: 0,
      shieldCurrent: 0,
      shieldMax: 0,
      totalDamageBlockedByShield: 0,
      effectiveSpeedMultiplier: 1,
      effectiveFireRateMultiplier: 1,
      lastRejectionReason: null,
    }
  : {
      equipped: false,
      id: null,
      kind: null,
      name: 'Sin habilidad activa',
      description: 'Este chasis no dispone de una habilidad activa asignada.',
      tier: 0,
      status: 'LOCKED',
      durationMs: 0,
      activeRemainingMs: 0,
      cooldownMs: 0,
      cooldownRemainingMs: 0,
      activeProgressPercent: 0,
      cooldownProgressPercent: 0,
      activationsCount: 0,
      devastatorShotsFired: 0,
      shieldCurrent: 0,
      shieldMax: 0,
      totalDamageBlockedByShield: 0,
      effectiveSpeedMultiplier: 1,
      effectiveFireRateMultiplier: 1,
      lastRejectionReason: null,
    };

const INITIAL_PARRY_STATE: PlayerParryState = {
  status: 'READY',
  perfectWindowMs: PARRY_DEFAULT_CONFIG.perfectWindowMs,
  windowRemainingMs: 0,
  cooldownMs: PARRY_DEFAULT_CONFIG.cooldownMs,
  cooldownRemainingMs: 0,
  perfectBannerRemainingMs: 0,
  cooldownProgressPercent: 100,
  perfectParryCount: 0,
  failedAttemptsCount: 0,
  reflectedProjectilesCount: 0,
  lastShockwavePushedCount: 0,
  shockwaveRadiusPx: PARRY_DEFAULT_CONFIG.shockwaveRadiusPx,
  shockwavePushForce: PARRY_DEFAULT_CONFIG.shockwavePushForce,
  lastRejectionReason: null,
};

const INITIAL_WEAPON_HEAT_STATE: PlayerWeaponHeatState = {
  temperature: 0,
  maxTemperature: BASE_WEAPON_HEAT_CONFIG.maxTemperature,
  temperaturePercent: 0,
  status: 'COLD',
  isOverheated: false,
  canFirePrimary: true,
  profileLabel: BASE_WEAPON_HEAT_CONFIG.profileLabel,
  heatPerShotAction: BASE_WEAPON_HEAT_CONFIG.heatPerShotAction,
  coolingRatePerSecond: BASE_WEAPON_HEAT_CONFIG.coolingRatePerSecond,
  overheatSelfDamage: BASE_WEAPON_HEAT_CONFIG.overheatSelfDamage,
  criticalThreshold: BASE_WEAPON_HEAT_CONFIG.criticalThreshold,
  overheatCount: 0,
  thermalActionsRecorded: 0,
  lastThermalActionBarrelCount: 0,
  devastatorThermalActions: 0,
};

const INITIAL_BOSS_STATE: BossSystemTelemetryState = {
  familyKillCounts: {
    SENTINEL_SCOUT: 0,
    VANGUARD_STRIKER: 0,
    INTERCEPTOR_VELOZ: 0,
    COLOSO_BLINDADO: 0,
    FRANCOTIRADOR: 0,
    APEX_BOSS: 0,
  },
  familyKillsTowardsNextBoss: {
    SENTINEL_SCOUT: 0,
    VANGUARD_STRIKER: 0,
    INTERCEPTOR_VELOZ: 0,
    COLOSO_BLINDADO: 0,
    FRANCOTIRADOR: 0,
    APEX_BOSS: 0,
  },
  killsRequiredPerBoss: KILLS_PER_FAMILY_FOR_BOSS,
  activeBoss: null,
  spawnWarning: null,
  queuedBossIds: [],
  queuedBossNames: [],
  bossesDefeatedTotal: 0,
  defeatedBossCountsByArchetype: {
    MOTHERSHIP_CRIMSON: 0,
    DESTROYER_SOLAR: 0,
    PREDATOR_VORTEX: 0,
    TITAN_SIEGE: 0,
    EYE_VOID: 0,
  },
  unlockedRewards: [],
  bannerNotification: null,
};

const INITIAL_ECONOMY_STATE: PlayerEconomyTelemetryState = {
  modules: 0,
  parts: 0,
  totalModulesEarned: 0,
  totalPartsEarned: 0,
  totalModulesSpent: 0,
  totalPartsSpent: 0,
  recentNotifications: [],
  nearbyStation: null,
  nearbyStationName: null,
  activeStationModal: null,
  repairStationPosition: {
    x: SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION.x,
    y: SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION.y,
  },
  skillMachinePosition: {
    x: SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE.x,
    y: SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE.y,
  },
  inventoryStationPosition: {
    x: SAFE_ZONE_STATIONS_CONFIG.INVENTORY_STATION.x,
    y: SAFE_ZONE_STATIONS_CONFIG.INVENTORY_STATION.y,
  },
  mecaConstructorPosition: {
    x: SAFE_ZONE_STATIONS_CONFIG.MECA_CONSTRUCTOR.x,
    y: SAFE_ZONE_STATIONS_CONFIG.MECA_CONSTRUCTOR.y,
  },
  stationInteractionRadiusPx:
    SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION.interactionRadiusPx,
  partialRepairHealAmount: 0,
  partialRepairCost: REPAIR_STATION_OPTIONS_CONFIG.partialRepairCost,
  fullRepairHealAmount: 0,
  fullRepairCost: REPAIR_STATION_OPTIONS_CONFIG.fullRepairCost,
  canAffordPartialRepair: false,
  canAffordFullRepair: false,
  repairsPerformedCount: 0,
  totalHpRepaired: 0,
  purchasedSkillIds: [],
  collectedBossSkillIds: [],
  equippedSlots: {
    SLOT_1: null,
    SLOT_2: null,
  },
  isSlot2Unlocked: false,
  slotStates: {
    SLOT_1: {
      slotKey: 'SLOT_1',
      keyLabel: '1',
      isUnlocked: true,
      skillId: null,
      skillKind: null,
      skillName: 'Ranura 1 vacía',
      iconSymbol: '—',
      accentColorHex: '#64748b',
      status: 'EMPTY',
      durationMs: 0,
      activeRemainingMs: 0,
      activeProgressPercent: 0,
      cooldownMs: 0,
      cooldownRemainingMs: 0,
      cooldownProgressPercent: 0,
      activationsCount: 0,
    },
    SLOT_2: {
      slotKey: 'SLOT_2',
      keyLabel: '2',
      isUnlocked: false,
      skillId: null,
      skillKind: null,
      skillName: 'Ranura 2 bloqueada (Evo. Nv.5)',
      iconSymbol: '🔒',
      accentColorHex: '#475569',
      status: 'LOCKED',
      durationMs: 0,
      activeRemainingMs: 0,
      activeProgressPercent: 0,
      cooldownMs: 0,
      cooldownRemainingMs: 0,
      cooldownProgressPercent: 0,
      activationsCount: 0,
    },
  },
  activeAuxiliarySpeedMultiplier: 1,
  activeTemporalDamageReductionPercent: 0,
  lastAuxiliaryActivationFeedback: null,
  lastStationFeedback: null,
  lastBossSkillDropNotification: null,
};

const INITIAL_TELEMETRY: ArenaTelemetryState = {
  positionX: ARENA_CONFIG.worldWidth / 2,
  positionY: ARENA_CONFIG.worldHeight / 2,
  velocityX: 0,
  velocityY: 0,
  speed: 0,
  aimAngleDeg: 0,
  worldWidth: ARENA_CONFIG.worldWidth,
  worldHeight: ARENA_CONFIG.worldHeight,
  activeWeaponName: 'Cañón Cinético Mk.I',
  weaponReady: true,
  shotsTriggered: 0,
  activeProjectiles: 0,
  enemyProjectilesActive: 0,
  activePolygons: 0,
  outerRegionPolygons: 0,
  polygonsDestroyed: 0,
  activeEnemies: 0,
  enemiesDefeated: 0,
  enemiesAlerted: 0,
  enemyCountsByArchetype: {
    SENTINEL_SCOUT: 0,
    VANGUARD_STRIKER: 0,
    INTERCEPTOR_VELOZ: 0,
    COLOSO_BLINDADO: 0,
    FRANCOTIRADOR: 0,
    APEX_BOSS: 0,
  },
  enemyRadarPoints: [],
  safeZone: {
    centerX: SAFE_ZONE_CONFIG.centerX,
    centerY: SAFE_ZONE_CONFIG.centerY,
    radiusPx: SAFE_ZONE_CONFIG.radiusPx,
    playerInside: true,
    lastTransition: null,
    transitionBannerRemainingMs: 0,
    enemyProjectilesIntercepted: 0,
    playerOutboundProjectilesBlocked: 0,
    enemyEntriesBlocked: 0,
  },
  boss: INITIAL_BOSS_STATE,
  economy: INITIAL_ECONOMY_STATE,
  currentHp: PLAYER_BASE_CONFIG.maxHealth,
  maxHp: PLAYER_BASE_CONFIG.maxHealth,
  healthPercent: 100,
  isDefeated: false,
  lastDamageTaken: 0,
  lastDamageSourceName: null,
  level: 1,
  currentLevelXp: 0,
  xpRequiredForNextLevel: INITIAL_REQUIRED_XP,
  xpRemainingForNextLevel: INITIAL_REQUIRED_XP,
  totalXpAccumulated: 0,
  levelProgressPercent: 0,
  evolution: INITIAL_EVOLUTION_STATE,
  ability: INITIAL_ABILITY_STATE,
  parry: INITIAL_PARRY_STATE,
  weaponHeat: INITIAL_WEAPON_HEAT_STATE,
  runtimeSpecs: {
    hullShape: PLAYER_BASE_CONFIG.hull.shape,
    hullRadius: PLAYER_BASE_CONFIG.hull.radius,
    armorLayers: 0,
    baseMaxSpeed: PLAYER_BASE_CONFIG.movement.maxSpeed,
    maxSpeed: PLAYER_BASE_CONFIG.movement.maxSpeed,
    acceleration: PLAYER_BASE_CONFIG.movement.acceleration,
    mountCount: PLAYER_BASE_CONFIG.defaultMounts.length,
    projectileDamage: KINETIC_PULSE_PROJECTILE_CONFIG.damage,
    projectileSpeed: KINETIC_PULSE_PROJECTILE_CONFIG.speed,
    baseWeaponCooldownMs: PLAYER_BASE_CONFIG.defaultMounts[0].cooldownMs,
    weaponCooldownMs: PLAYER_BASE_CONFIG.defaultMounts[0].cooldownMs,
    specialAbilities: [],
  },
  cameraZoom: ARENA_CONFIG.cameraDefaultZoom,
  cameraDefaultZoom: ARENA_CONFIG.cameraDefaultZoom,
  cameraWithinArenaBounds: true,
  inputDevice: {
    connected: false,
    id: null,
    activeInputMode: 'KEYBOARD_MOUSE',
  },
};

function detectCompactViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerWidth < 768 || window.innerHeight < 540;
}

function getBranchAccentTextClass(branch: EvolutionBranch): string {
  switch (branch) {
    case 'ASSAULT':
      return 'text-cyan-400';
    case 'ARTILLERY':
      return 'text-violet-400';
    case 'DEFENSE':
      return 'text-emerald-400';
    default:
      return 'text-sky-400';
  }
}

function getAbilityTheme(kind: SpecialAbilityKind | null): {
  text: string;
  barActive: string;
  barReady: string;
  borderReady: string;
} {
  switch (kind) {
    case 'KINETIC_IMPULSE':
      return {
        text: 'text-sky-300',
        barActive: 'bg-sky-300',
        barReady: 'bg-sky-400',
        borderReady: 'border-sky-400/70',
      };
    case 'KINETIC_OVERDRIVE':
      return {
        text: 'text-cyan-400',
        barActive: 'bg-cyan-400',
        barReady: 'bg-cyan-500',
        borderReady: 'border-cyan-500/60',
      };
    case 'DEVASTATOR_CANNON':
      return {
        text: 'text-violet-400',
        barActive: 'bg-fuchsia-400',
        barReady: 'bg-violet-500',
        borderReady: 'border-violet-500/60',
      };
    case 'ENERGY_SHIELD':
      return {
        text: 'text-emerald-400',
        barActive: 'bg-emerald-400',
        barReady: 'bg-emerald-500',
        borderReady: 'border-emerald-500/60',
      };
    default:
      return {
        text: 'text-slate-400',
        barActive: 'bg-sky-400',
        barReady: 'bg-slate-600',
        borderReady: 'border-slate-800/80',
      };
  }
}

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatAbilitySummary(spec: EvolutionAbilitySpec): string {
  if (spec.kind === 'KINETIC_IMPULSE') {
    const spd = Math.round(((spec.speedMultiplier ?? 1.38) - 1) * 100);
    return `Impulso +${spd}% vel · empuje ligero · ${formatSeconds(spec.durationMs)} · CD ${formatSeconds(spec.cooldownMs)}`;
  }
  if (spec.kind === 'KINETIC_OVERDRIVE') {
    const spd = Math.round(((spec.speedMultiplier ?? 1) - 1) * 100);
    const fire = Math.round(((spec.fireRateMultiplier ?? 1) - 1) * 100);
    return `+${spd}% vel · +${fire}% cadencia · ${formatSeconds(spec.durationMs)} · CD ${formatSeconds(spec.cooldownMs)}`;
  }
  if (spec.kind === 'DEVASTATOR_CANNON') {
    const dmg = spec.projectileSpec?.damage ?? 0;
    const rad = spec.projectileSpec?.explosionRadius ?? 0;
    return `${dmg} DMG · radio ${rad}px · carga ${formatSeconds(spec.durationMs)} · CD ${formatSeconds(spec.cooldownMs)}`;
  }
  return `Escudo ${spec.shieldCapacity ?? 0} HP · ${formatSeconds(spec.durationMs)} · CD ${formatSeconds(spec.cooldownMs)}`;
}

function formatRejectionLabel(reason: SpecialAbilityRejectionReason): string {
  switch (reason) {
    case 'NO_ABILITY':
      return 'Sin habilidad equipada en este chasis';
    case 'ALREADY_ACTIVE':
      return 'Rechazado: habilidad ya en ejecución (evita duplicados)';
    case 'ON_COOLDOWN':
      return 'Rechazado: habilidad en enfriamiento';
    case 'PAUSED':
      return 'Rechazado: partida en pausa por evolución';
    case 'DEFEATED':
      return 'Rechazado: jugador derrotado';
  }
}

function formatParryRejectionLabel(reason: ParryRejectionReason): string {
  switch (reason) {
    case 'ALREADY_ACTIVE':
      return 'Rechazado: ventana de parry ya activa';
    case 'ON_COOLDOWN':
      return 'Rechazado: parry en enfriamiento';
    case 'PAUSED':
      return 'Rechazado: partida en pausa por evolución';
    case 'DEFEATED':
      return 'Rechazado: jugador derrotado';
  }
}

function getParryUi(
  status: ParryStatus,
  cooldownRemainingMs: number,
  windowRemainingMs: number
): {
  label: string;
  textClass: string;
  barClass: string;
  borderClass: string;
} {
  switch (status) {
    case 'WINDOW_ACTIVE':
      return {
        label: `ACTIVO · ${windowRemainingMs}ms`,
        textClass: 'text-yellow-300',
        barClass: 'bg-yellow-300',
        borderClass: 'border-yellow-300/80',
      };
    case 'PERFECT_TRIGGERED':
      return {
        label: `PERFECTO · ${formatSeconds(cooldownRemainingMs)}`,
        textClass: 'text-amber-300',
        barClass: 'bg-amber-400',
        borderClass: 'border-amber-400/85',
      };
    case 'COOLDOWN':
      return {
        label: `${formatSeconds(cooldownRemainingMs)}`,
        textClass: 'text-slate-400',
        barClass: 'bg-slate-500',
        borderClass: 'border-slate-800/80',
      };
    default:
      return {
        label: 'LISTO',
        textClass: 'text-amber-300',
        barClass: 'bg-amber-400',
        borderClass: 'border-amber-500/45',
      };
  }
}

function getHeatUi(status: WeaponHeatStatus): {
  label: string;
  textClass: string;
  barClass: string;
  borderClass: string;
} {
  switch (status) {
    case 'OVERHEATED':
      return {
        label: 'SOBRECARGADO',
        textClass: 'text-rose-400',
        barClass: 'bg-rose-500',
        borderClass: 'border-rose-500/85',
      };
    case 'CRITICAL':
      return {
        label: 'CRÍTICO',
        textClass: 'text-orange-400',
        barClass: 'bg-orange-500',
        borderClass: 'border-orange-500/70',
      };
    case 'WARM':
      return {
        label: 'CALIENTE',
        textClass: 'text-amber-300',
        barClass: 'bg-amber-400',
        borderClass: 'border-amber-500/45',
      };
    default:
      return {
        label: 'FRÍO',
        textClass: 'text-sky-400',
        barClass: 'bg-sky-400',
        borderClass: 'border-slate-800/80',
      };
  }
}

function getAuxiliarySlotUi(slot: AuxiliarySlotTelemetryState): {
  statusLabel: string;
  textClass: string;
  barClass: string;
  borderClass: string;
  barPercent: number;
} {
  switch (slot.status) {
    case 'LOCKED':
      return {
        statusLabel: 'BLOQUEADA (Nv.5)',
        textClass: 'text-slate-500',
        barClass: 'bg-slate-700',
        borderClass: 'border-slate-800/80',
        barPercent: 0,
      };
    case 'EMPTY':
      return {
        statusLabel: 'VACÍA',
        textClass: 'text-slate-400',
        barClass: 'bg-slate-700',
        borderClass: 'border-slate-800/80',
        barPercent: 0,
      };
    case 'ACTIVE':
      return {
        statusLabel: `ACTIVA ${formatSeconds(slot.activeRemainingMs)}`,
        textClass: 'text-cyan-300',
        barClass: 'bg-cyan-400',
        borderClass: 'border-cyan-400/85',
        barPercent: slot.activeProgressPercent,
      };
    case 'COOLDOWN':
      return {
        statusLabel: `${formatSeconds(slot.cooldownRemainingMs)}`,
        textClass: 'text-amber-300',
        barClass: 'bg-amber-400',
        borderClass: 'border-amber-500/45',
        barPercent: slot.cooldownProgressPercent,
      };
    default:
      return {
        statusLabel: 'LISTA',
        textClass: 'text-emerald-300',
        barClass: 'bg-emerald-400',
        borderClass: 'border-emerald-500/55',
        barPercent: 100,
      };
  }
}

function renderAbilityIcon(
  kind: SpecialAbilityKind | null,
  className: string
) {
  switch (kind) {
    case 'KINETIC_OVERDRIVE':
      return <Zap className={className} />;
    case 'DEVASTATOR_CANNON':
      return <Flame className={className} />;
    case 'ENERGY_SHIELD':
      return <Shield className={className} />;
    default:
      return <Lock className={className} />;
  }
}

export default function App() {
  const gameContainerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<ArenaScene | null>(null);
  const onlineSceneRef = useRef<OnlineArenaScene | null>(null);
  const pvpSceneRef = useRef<PvpArenaScene | null>(null);
  const medievalSceneRef = useRef<MedievalArenaScene | null>(null);
  const medievalCombatNoticeTimerRef = useRef<number | null>(null);
  const [medievalCombatNotice, setMedievalCombatNotice] = useState<{
    readonly text: string;
    readonly tone: 'LOCKED' | 'COOLDOWN' | 'STAMINA';
  } | null>(null);
  const wasInOnlineGameRef = useRef<boolean>(false);
  const [isInMainMenu, setIsInMainMenu] = useState<boolean>(true);
  const [showReturnToMainMenuConfirm, setShowReturnToMainMenuConfirm] =
    useState<boolean>(false);
  const [sessionMode, setSessionMode] = useState<GameSessionMode>('OFFLINE');
  const [showOnlineModal, setShowOnlineModal] = useState<boolean>(false);
  const [showFrontierOfflineModal, setShowFrontierOfflineModal] = useState<boolean>(false);
  const [activeFrontierRoom, setActiveFrontierRoom] = useState<OfflineFrontierRoom | null>(null);
  const [showAccountModal, setShowAccountModal] = useState<boolean>(false);
  const [showMenuShopModal, setShowMenuShopModal] = useState<boolean>(false);
  const [menuShopInitialTab, setMenuShopInitialTab] =
    useState<MenuShopTabId>('SKIN');
  const [showRankingModal, setShowRankingModal] = useState<boolean>(false);
  const [showProfileModal, setShowProfileModal] = useState<boolean>(false);
  const [profileInitialTab, setProfileInitialTab] =
    useState<ProfileModalTab>('PILOT');
  const [profileInitialAchievementFilter, setProfileInitialAchievementFilter] =
    useState<AchievementFilter>('ALL');
  const [accountSnapshot, setAccountSnapshot] =
    useState<AccountClientSnapshot>(() => accountClient.getSnapshot());
  const localProfileStatsTrackerRef = useRef<{
    lastPolygons: number;
    lastEnemies: number;
    wasInMatch: boolean;
  }>({
    lastPolygons: 0,
    lastEnemies: 0,
    wasInMatch: false,
  });
  const soloCheckpointTrackerRef = useRef<{
    lastLevel: number;
    lastEvolutionId: string;
    lastPartsEarned: number;
    lastModulesEarned: number;
    lastDefeatedSent: boolean;
    lastCheckpointMs: number;
  }>({
    lastLevel: 1,
    lastEvolutionId: INITIAL_EVOLUTION_ID,
    lastPartsEarned: 0,
    lastModulesEarned: 0,
    lastDefeatedSent: false,
    lastCheckpointMs: 0,
  });
  const [isMissionHudCollapsed, setIsMissionHudCollapsed] =
    useState<boolean>(false);
  const [onlineSession, setOnlineSession] = useState<OnlineSessionSnapshot>(
    () => onlineRoomService.getSnapshot()
  );
  const [pvpSession, setPvpSession] = useState<PvpSessionSnapshot>(() =>
    pvpClientService.getSnapshot()
  );
  const [medievalSession, setMedievalSession] =
    useState<MedievalSessionSnapshot>(() =>
      medievalPvpClientService.getSnapshot()
    );
  const [medievalTrainingSession, setMedievalTrainingSession] =
    useState<MedievalSessionSnapshot>(() =>
      medievalTrainingController.getSnapshot()
    );
  const [showMedievalTrainingModal, setShowMedievalTrainingModal] =
    useState<boolean>(false);
  const [isMedievalTrainingPaused, setIsMedievalTrainingPaused] =
    useState<boolean>(false);
  const [medievalTrainingDummyMode, setMedievalTrainingDummyMode] = useState<
    'PASSIVE' | 'GUARD' | 'LIGHT_SPAR'
  >('GUARD');
  const [pvpTrainingSession, setPvpTrainingSession] =
    useState<PvpTrainingSessionSnapshot>(() =>
      localPvpTrainingService.getSnapshot()
    );
  const [showPvpModeModal, setShowPvpModeModal] = useState<boolean>(false);
  const [pvpModalInitialTab, setPvpModalInitialTab] = useState<
    'ONLINE' | 'CPU_TRAINING' | 'MEDIEVAL'
  >('CPU_TRAINING');
  const [selectedCpuDifficulty, setSelectedCpuDifficulty] =
    useState<PvpCpuDifficulty>('BEGINNER');
  const [onlineExtras, setOnlineExtras] = useState<OnlineArenaExtraState>(
    () => ({
      roomCode: '',
      localSessionId: '',
      localPlayerName: 'Piloto',
      isLocalHost: false,
      playerCount: 0,
      maxPlayers: 8,
      respawnRemainingMs: 0,
      initialProtectionRemainingMs: 0,
      players: [],
      stationLayoutActive: false,
      controlMode: 'SHIP',
      assignedBayIndex: 0,
      assignedBayCode: 'B-1',
      isShipDocked: false,
      shipCurrentHp: 120,
      shipMaxHp: 120,
      pilotCurrentHp: 100,
      pilotMaxHp: 100,
      isShipPassivelyRepairing: false,
      currentSpaceId: 'EXTERIOR',
      currentSpaceLabel: 'Espacio Exterior',
      canToggleEmbark: false,
      embarkPromptText: null,
      embarkFeedbackMessage: null,
      embarkFeedbackAccepted: true,
      nearbyStationTerminal: null,
      nearbyStationTerminalName: null,
      activeStationTerminal: null,
      calibrationProfileId: 'STANDARD',
      stationSystems: createInitialStationSystemsSnapshot(),
    })
  );
  const [showOnlineSquadPanel, setShowOnlineSquadPanel] =
    useState<boolean>(false);
  const [copiedRoomCode, setCopiedRoomCode] = useState<boolean>(false);
  const [telemetry, setTelemetry] =
    useState<ArenaTelemetryState>(INITIAL_TELEMETRY);
  const deviceProfile = useDeviceProfile();
  const isCompactViewport = deviceProfile.isCompactViewport;
  const isTouchDevice = deviceProfile.isTouchPreferred;
  const medievalMobileAim = useMedievalMobileAimMode();
  const [mobileLockedTarget, setMobileLockedTarget] =
    useState<MobileLockedTargetBadge | null>(null);
  const [touchControlsMode, setTouchControlsMode] = useState<
    'AUTO' | 'ON' | 'OFF'
  >('AUTO');
  const [showMinimap, setShowMinimap] = useState<boolean>(
    () => !detectCompactViewport()
  );
  const [showCombatHud, setShowCombatHud] = useState<boolean>(true);
  const [showEvolutionTree, setShowEvolutionTree] = useState<boolean>(false);
  const [evolutionTreeFeedback, setEvolutionTreeFeedback] = useState<{
    kind: 'SUCCESS' | 'ERROR';
    text: string;
  } | null>(null);
  const [showMobileMenu, setShowMobileMenu] = useState<boolean>(false);
  const [showControlsGuide, setShowControlsGuide] = useState<boolean>(false);
  const [showHudEditor, setShowHudEditor] = useState<boolean>(false);
  const [isAudioMuted, setIsAudioMuted] = useState<boolean>(false);
  const [dismissedShipHint, setDismissedShipHint] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem('ga_hint_ship_v1') === '1';
    } catch {
      return false;
    }
  });
  const [dismissedPilotHint, setDismissedPilotHint] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem('ga_hint_pilot_v1') === '1';
    } catch {
      return false;
    }
  });
  const dismissContextualHint = useCallback((mode: 'SHIP' | 'PILOT') => {
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(mode === 'SHIP' ? 'ga_hint_ship_v1' : 'ga_hint_pilot_v1', '1');
      }
    } catch {
      // ignore storage errors
    }
    if (mode === 'SHIP') {
      setDismissedShipHint(true);
    } else {
      setDismissedPilotHint(true);
    }
  }, []);
  const [showTacticalDetails, setShowTacticalDetails] =
    useState<boolean>(false);
  const [showArchitecturePanel, setShowArchitecturePanel] =
    useState<boolean>(false);
  const [branchLockTestResult, setBranchLockTestResult] =
    useState<BranchLockTestResult | null>(null);
  const [abilityTestResult, setAbilityTestResult] =
    useState<AbilityActivationResult | null>(null);
  const [cleanupTestResult, setCleanupTestResult] =
    useState<AbilityCleanupVerification | null>(null);
  const [parryActivationTestResult, setParryActivationTestResult] =
    useState<ParryActivationResult | null>(null);
  const [parryContactTestResult, setParryContactTestResult] =
    useState<ParryContactTestResult | null>(null);
  const [overheatTestResult, setOverheatTestResult] =
    useState<ThermalOverheatTestResult | null>(null);
  const [enemyParryTestResult, setEnemyParryTestResult] =
    useState<EnemyParryProjectileTestResult | null>(null);
  const [enemyDefeatTestResult, setEnemyDefeatTestResult] =
    useState<EnemyDefeatXpTestResult | null>(null);
  const [safeZoneBlockTestResult, setSafeZoneBlockTestResult] =
    useState<SafeZoneBlockTestResult | null>(null);
  const [economySuiteResult, setEconomySuiteResult] =
    useState<EconomyVerificationSuiteResult | null>(null);
  const [phase2SuiteResult, setPhase2SuiteResult] =
    useState<Phase2AuxiliaryVerificationSuiteResult | null>(null);

  // Mantener sincronizada la insignia del objetivo fijado en móvil (modos NO ONLINE)
  useEffect(() => {
    if (isInMainMenu || !mobileLockedTarget) return;
    const timer = window.setInterval(() => {
      const currentLock =
        sessionMode === 'OFFLINE'
          ? sceneRef.current?.getMobileTargetLock() ?? null
          : sessionMode === 'ONLINE_COOP' && onlineRoomService.isLocalOfflineActive()
            ? onlineSceneRef.current?.getMobileTargetLock() ?? null
            : sessionMode === 'PVP_CPU_TRAINING'
              ? pvpSceneRef.current?.getMobileTargetLock() ?? null
              : null;
      if (!currentLock) {
        setMobileLockedTarget(null);
      } else if (
        currentLock.rankIndex !== mobileLockedTarget.rankIndex ||
        currentLock.totalCandidates !== mobileLockedTarget.totalCandidates ||
        currentLock.label !== mobileLockedTarget.label
      ) {
        setMobileLockedTarget({
          label: currentLock.label,
          rankIndex: currentLock.rankIndex,
          totalCandidates: currentLock.totalCandidates,
        });
      }
    }, 180);
    return () => window.clearInterval(timer);
  }, [isInMainMenu, mobileLockedTarget, sessionMode]);

  // Limpiar fijado táctil al cambiar de modo o volver al menú principal
  useEffect(() => {
    setMobileLockedTarget(null);
  }, [isInMainMenu, sessionMode]);

  // Suscripción reactiva al servicio Colyseus y resultados autoritativos de evolución
  useEffect(() => {
    let lastReactSessionFlushMs = 0;
    let pendingSessionSnapshot: OnlineSessionSnapshot | null = null;
    let pendingFlushTimer: number | null = null;
    let lastUrgentKey = '';

    const computeUrgentSessionKey = (s: OnlineSessionSnapshot): string => {
      const lp = s.localSessionId
        ? s.players.find((p) => p.sessionId === s.localSessionId)
        : undefined;
      return [
        s.connectionState,
        s.phase,
        s.roomCode,
        s.players.length,
        s.errorMessage ?? '',
        s.noticeMessage ?? '',
        lp?.controlMode ?? '',
        lp?.isDefeated ? 1 : 0,
        lp?.level ?? 1,
        s.survival?.waveNumber ?? 1,
        s.survival?.phase ?? '',
        s.survival?.bannerTitle ?? '',
        ...(s.stationLayoutActive
          ? [
              lp?.activePilotWeaponSlot ?? '',
              lp?.pilotMagAmmo ?? 0,
              lp?.configuredAmmoReserve ?? 0,
              Math.round(lp?.pilotCurrentHp ?? 0),
              lp?.pilotIncapacitated ? 1 : 0,
              lp?.pilotReloadRemainingMs && lp.pilotReloadRemainingMs > 0 ? 1 : 0,
              s.invasion.phase,
              s.invasion.invadersRemaining,
              s.stationSystems.securityAlarmLevel,
              s.missionsProgression.activeOperationId,
              s.campaign.active ? 1 : 0,
              s.campaign.currentPhaseId,
              s.campaign.phaseProgressCurrent,
              s.campaign.hangarKeyGranted ? 1 : 0,
              s.campaign.hangarDoorUnlocked ? 1 : 0,
              s.campaign.hangarLiberated ? 1 : 0,
              s.campaign.lastBanner?.seq ?? 0,
            ]
          : []),
      ].join('|');
    };

    const flushSessionToReact = (nextSession: OnlineSessionSnapshot): void => {
      lastReactSessionFlushMs =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      pendingSessionSnapshot = null;
      if (pendingFlushTimer !== null) {
        window.clearTimeout(pendingFlushTimer);
        pendingFlushTimer = null;
      }
      setOnlineSession(nextSession);
    };

    const isCoarseMobileViewport =
      typeof window !== 'undefined' &&
      ((window.matchMedia?.('(pointer: coarse)')?.matches ?? false) ||
        window.innerWidth <= 900);
    const routineReactFlushIntervalMs = isCoarseMobileViewport ? 220 : 120;

    const unsubscribe = onlineRoomService.subscribe((nextSession) => {
      const isNowInOnlineGame =
        (nextSession.connectionState === 'CONNECTED' ||
          nextSession.connectionState === 'RECONNECTING') &&
        nextSession.phase === 'IN_GAME';

      const urgentKey = computeUrgentSessionKey(nextSession);
      const isUrgent =
        !isNowInOnlineGame ||
        !wasInOnlineGameRef.current ||
        urgentKey !== lastUrgentKey;
      lastUrgentKey = urgentKey;

      const nowMs =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (isUrgent || nowMs - lastReactSessionFlushMs >= routineReactFlushIntervalMs) {
        flushSessionToReact(nextSession);
      } else {
        pendingSessionSnapshot = nextSession;
        if (pendingFlushTimer === null) {
          const waitMs = Math.max(
            16,
            routineReactFlushIntervalMs - (nowMs - lastReactSessionFlushMs)
          );
          pendingFlushTimer = window.setTimeout(() => {
            pendingFlushTimer = null;
            if (pendingSessionSnapshot) {
              flushSessionToReact(pendingSessionSnapshot);
            }
          }, waitMs);
        }
      }

      if (isNowInOnlineGame && !wasInOnlineGameRef.current) {
        // Ejecutar cierre de modales de sala ÚNICAMENTE en la transición inicial a IN_GAME
        // (nunca en cada parche de estado 20 Hz, que cerraba inmediatamente el árbol [T])
        wasInOnlineGameRef.current = true;
        setShowOnlineModal(false);
        setShowReturnToMainMenuConfirm(false);
        setShowMobileMenu(false);
        setShowEvolutionTree(false);
        setShowArchitecturePanel(false);
        setSessionMode('ONLINE_COOP');
        setIsInMainMenu(false);
      } else if (!isNowInOnlineGame) {
        wasInOnlineGameRef.current = false;
      }
    });

    const unsubscribeEvo = onlineRoomService.subscribeEvolutionResult(
      (result) => {
        if (result.accepted) {
          setEvolutionTreeFeedback({
            kind: 'SUCCESS',
            text: `Evolución confirmada: ${result.evolutionName ?? result.evolutionId}`,
          });
        } else {
          const reasonMap: Record<string, string> = {
            LEVEL_TOO_LOW: 'Nivel insuficiente para esta evolución.',
            BRANCH_LOCKED: 'No puedes cambiar de rama durante esta partida.',
            INVALID_PREREQUISITE: 'Debes evolucionar al nivel anterior primero.',
            ALREADY_UNLOCKED: 'Esta evolución ya fue desbloqueada.',
            INVALID_TARGET: 'El chasis inicial no se puede volver a seleccionar.',
            DEFEATED: 'No puedes evolucionar mientras reapareces.',
            NOT_FOUND: 'Evolución no encontrada.',
          };
          setEvolutionTreeFeedback({
            kind: 'ERROR',
            text: reasonMap[result.reason ?? ''] ?? 'Evolución no disponible.',
          });
        }
      }
    );

    return () => {
      if (pendingFlushTimer !== null) {
        window.clearTimeout(pendingFlushTimer);
        pendingFlushTimer = null;
      }
      pendingSessionSnapshot = null;
      unsubscribe();
      unsubscribeEvo();
    };
  }, []);

  useEffect(() => {
    // Mientras el jugador está en el Menú Principal, no se inicia ninguna partida offline ni online
    if (isInMainMenu) {
      sceneRef.current = null;
      onlineSceneRef.current = null;
      pvpSceneRef.current = null;
      medievalSceneRef.current = null;
      return;
    }

    const container = gameContainerRef.current;
    if (!container) return;

    const uiToggleCallbacks = {
      onToggleMinimap: () => setShowMinimap((prev) => !prev),
      onToggleHud: () => setShowCombatHud((prev) => !prev),
      onToggleEvolutionTree: () => {
        setEvolutionTreeFeedback(null);
        setShowEvolutionTree((prev) => {
          const next = !prev;
          if (next) {
            sceneRef.current?.closeStationModal();
            onlineSceneRef.current?.closeStationModal();
          }
          return next;
        });
      },
      onCloseEvolutionTree: () => setShowEvolutionTree(false),
    };

    if (
      sessionMode === 'ONLINE_MEDIEVAL_PVP' ||
      sessionMode === 'MEDIEVAL_TRAINING'
    ) {
      const medievalScene = new MedievalArenaScene(
        sessionMode === 'MEDIEVAL_TRAINING' ? 'TRAINING' : 'ONLINE'
      );
      medievalScene.setCombatFeedbackListener((notice) => {
        setMedievalCombatNotice(notice);
        if (medievalCombatNoticeTimerRef.current !== null) {
          window.clearTimeout(medievalCombatNoticeTimerRef.current);
        }
        medievalCombatNoticeTimerRef.current = window.setTimeout(() => {
          setMedievalCombatNotice(null);
          medievalCombatNoticeTimerRef.current = null;
        }, 1600);
      });
      medievalSceneRef.current = medievalScene;
      pvpSceneRef.current = null;
      onlineSceneRef.current = null;
      sceneRef.current = null;

      const config = createPhaserGameConfig(container, [medievalScene]);
      const game = new Phaser.Game(config);

      return () => {
        if (medievalCombatNoticeTimerRef.current !== null) {
          window.clearTimeout(medievalCombatNoticeTimerRef.current);
          medievalCombatNoticeTimerRef.current = null;
        }
        setMedievalCombatNotice(null);
        medievalSceneRef.current = null;
        game.destroy(true);
      };
    }

    if (sessionMode === 'ONLINE_PVP' || sessionMode === 'PVP_CPU_TRAINING') {
      const pvpScene = new PvpArenaScene(
        sessionMode === 'PVP_CPU_TRAINING' ? 'CPU_TRAINING' : 'ONLINE'
      );
      pvpScene.setMobileAimReticleEnabled(
        sessionMode === 'ONLINE_PVP' &&
          deviceProfile.isMobileOrTablet &&
          isTouchDevice
      );
      pvpSceneRef.current = pvpScene;
      medievalSceneRef.current = null;
      onlineSceneRef.current = null;
      sceneRef.current = null;

      const config = createPhaserGameConfig(container, [pvpScene]);
      const game = new Phaser.Game(config);

      return () => {
        pvpSceneRef.current = null;
        game.destroy(true);
      };
    }

    if (sessionMode === 'ONLINE_COOP') {
      const onlineScene = new OnlineArenaScene(
        (nextTelemetry, nextOnlineExtras) => {
          setTelemetry(nextTelemetry);
          setOnlineExtras(nextOnlineExtras);
        }
      );
      onlineScene.setUiToggleCallbacks(uiToggleCallbacks);
      onlineScene.setMobileAimReticleEnabled(
        deviceProfile.isMobileOrTablet && isTouchDevice
      );
      onlineSceneRef.current = onlineScene;
      sceneRef.current = null;
      pvpSceneRef.current = null;
      medievalSceneRef.current = null;

      const config = createPhaserGameConfig(container, [onlineScene]);
      const game = new Phaser.Game(config);

      return () => {
        onlineSceneRef.current = null;
        game.destroy(true);
      };
    }

    setTelemetry(INITIAL_TELEMETRY);
    const arenaScene = new ArenaScene((nextTelemetry) => {
      setTelemetry(nextTelemetry);
    });
    arenaScene.setUiToggleCallbacks(uiToggleCallbacks);
    sceneRef.current = arenaScene;
    onlineSceneRef.current = null;
    pvpSceneRef.current = null;
    medievalSceneRef.current = null;

    const config = createPhaserGameConfig(container, [arenaScene]);
    const game = new Phaser.Game(config);

    return () => {
      sceneRef.current = null;
      game.destroy(true);
    };
  }, [sessionMode, isInMainMenu]);

  // Suscripción al servicio dedicado de Online PvP 1 vs 1
  useEffect(() => {
    return pvpClientService.subscribe((next) => {
      setPvpSession(next);
    });
  }, []);

  // Suscripción al servicio independiente de Arena Medieval 1 vs 1
  useEffect(() => {
    return medievalPvpClientService.subscribe((next) => {
      setMedievalSession(next);
    });
  }, []);

  // Suscripción al servicio 100% local de Entrenamiento Medieval
  useEffect(() => {
    return medievalTrainingController.subscribe((next) => {
      setMedievalTrainingSession(next);
    });
  }, []);

  // Suscripción al servicio 100% local de Entrenamiento CPU 1 vs 1
  useEffect(() => {
    return localPvpTrainingService.subscribe((next) => {
      setPvpTrainingSession(next);
    });
  }, []);

  // Sincronizar estado de silencio de audio en todos los modos y en la UI global
  useEffect(() => {
    sceneRef.current?.setAudioMuted(isAudioMuted);
    onlineSceneRef.current?.setAudioMuted(isAudioMuted);
    pvpSceneRef.current?.setAudioMuted(isAudioMuted);
    medievalSceneRef.current?.setAudioMuted(isAudioMuted);
    uiAudioController.setMuted(isAudioMuted);
  }, [isAudioMuted, sessionMode, isInMainMenu]);

  // Mira de apuntado táctil exclusiva de móviles en PVP Online 1 vs 1 y Supervivencia Online
  useEffect(() => {
    const mobileTouchActive =
      !isInMainMenu && deviceProfile.isMobileOrTablet && isTouchDevice;
    pvpSceneRef.current?.setMobileAimReticleEnabled(
      mobileTouchActive && sessionMode === 'ONLINE_PVP'
    );
    onlineSceneRef.current?.setMobileAimReticleEnabled(
      mobileTouchActive && sessionMode === 'ONLINE_COOP'
    );
  }, [
    isInMainMenu,
    sessionMode,
    deviceProfile.isMobileOrTablet,
    isTouchDevice,
  ]);

  // Instalar sonidos globales de botones de UI y desbloqueo de música del menú
  useEffect(() => {
    return uiAudioController.installGlobalInteractionListeners();
  }, []);

  // Música de piano en bucle para el Menú Principal y las salas de espera (WAITING / MATCHMAKING)
  useEffect(() => {
    const shouldPlayMenuMusic =
      isInMainMenu ||
      (sessionMode === 'ONLINE_COOP' && onlineSession.phase === 'WAITING') ||
      (sessionMode === 'ONLINE_PVP' &&
        (pvpSession.phase === 'MATCHMAKING' ||
          pvpSession.phase === 'PREPARING')) ||
      (sessionMode === 'ONLINE_MEDIEVAL_PVP' &&
        (medievalSession.phase === 'MATCHMAKING' ||
          medievalSession.phase === 'PREPARING'));
    uiAudioController.setMenuMusicActive(shouldPlayMenuMusic);
  }, [
    isInMainMenu,
    sessionMode,
    onlineSession.phase,
    pvpSession.phase,
    medievalSession.phase,
  ]);

  // Sincronizar cosméticos, inventario MECA y saldo de Estelas con la cuenta autenticada (o modo local)
  useEffect(() => {
    const activeProgress = accountSnapshot.isAuthenticated
      ? accountSnapshot.progress
      : null;
    playerCosmeticStore.syncFromAccountProgress(activeProgress);
    playerMecaStore.syncFromAccountProgress(activeProgress);
  }, [accountSnapshot.isAuthenticated, accountSnapshot.progress]);

  // Registrar progreso de partida local en PlayerCosmeticStore para Perfil y Logros Offline/Invitado
  useEffect(() => {
    const tracker = localProfileStatsTrackerRef.current;
    if (isInMainMenu) {
      tracker.lastPolygons = 0;
      tracker.lastEnemies = 0;
      tracker.wasInMatch = false;
      return;
    }
    if (!tracker.wasInMatch) {
      tracker.wasInMatch = true;
      playerCosmeticStore.recordLocalGameplayStats({ matchesDelta: 1 });
    }
    const polysDelta = Math.max(
      0,
      telemetry.polygonsDestroyed - tracker.lastPolygons
    );
    const enemiesDelta = Math.max(
      0,
      telemetry.enemiesDefeated - tracker.lastEnemies
    );
    if (telemetry.polygonsDestroyed < tracker.lastPolygons) {
      tracker.lastPolygons = telemetry.polygonsDestroyed;
    } else if (polysDelta > 0) {
      tracker.lastPolygons = telemetry.polygonsDestroyed;
    }
    if (telemetry.enemiesDefeated < tracker.lastEnemies) {
      tracker.lastEnemies = telemetry.enemiesDefeated;
    } else if (enemiesDelta > 0) {
      tracker.lastEnemies = telemetry.enemiesDefeated;
    }

    if (
      polysDelta > 0 ||
      enemiesDelta > 0 ||
      telemetry.level > 1 ||
      telemetry.totalXpAccumulated > 0
    ) {
      playerCosmeticStore.recordLocalGameplayStats({
        level: telemetry.level,
        score: telemetry.totalXpAccumulated,
        polygonsDelta: polysDelta,
        enemiesDelta: enemiesDelta,
      });
    }
  }, [
    isInMainMenu,
    telemetry.level,
    telemetry.totalXpAccumulated,
    telemetry.polygonsDestroyed,
    telemetry.enemiesDefeated,
  ]);

  // Sonido de apertura de ventana/panel (pop-up) al abrir modales o terminales de estación
  const prevOpenModalCountRef = useRef<number>(0);
  useEffect(() => {
    const openCount =
      (showOnlineModal ? 1 : 0) +
      (showPvpModeModal ? 1 : 0) +
      (showMedievalTrainingModal ? 1 : 0) +
      (showAccountModal ? 1 : 0) +
      (showMenuShopModal ? 1 : 0) +
      (showRankingModal ? 1 : 0) +
      (showProfileModal ? 1 : 0) +
      (showEvolutionTree ? 1 : 0) +
      (showControlsGuide ? 1 : 0) +
      (showHudEditor ? 1 : 0) +
      (showMobileMenu ? 1 : 0) +
      (showOnlineSquadPanel ? 1 : 0) +
      (showReturnToMainMenuConfirm ? 1 : 0) +
      (telemetry.economy.activeStationModal !== null ? 1 : 0) +
      (onlineExtras.activeStationTerminal !== null ? 1 : 0);
    if (openCount > prevOpenModalCountRef.current) {
      uiAudioController.playPopupOpen();
    }
    prevOpenModalCountRef.current = openCount;
  }, [
    showOnlineModal,
    showPvpModeModal,
    showMedievalTrainingModal,
    showAccountModal,
    showMenuShopModal,
    showRankingModal,
    showProfileModal,
    showEvolutionTree,
    showControlsGuide,
    showHudEditor,
    showMobileMenu,
    showOnlineSquadPanel,
    showReturnToMainMenuConfirm,
    telemetry.economy.activeStationModal,
    onlineExtras.activeStationTerminal,
  ]);

  // Sonido de subida de nivel (Level Up) en partidas activas de Aegis-Hex (Online y Offline)
  const prevOnlineLevelRef = useRef<number>(1);
  useEffect(() => {
    if (isInMainMenu || sessionMode !== 'ONLINE_COOP') {
      prevOnlineLevelRef.current = 1;
      return;
    }
    if (telemetry.level > prevOnlineLevelRef.current && prevOnlineLevelRef.current >= 1) {
      uiAudioController.playLevelUp();
    }
    prevOnlineLevelRef.current = telemetry.level;
  }, [telemetry.level, isInMainMenu, sessionMode]);

  // Sonido de éxito / rechazo en feedback de evolución y acciones autoritativas de estación
  useEffect(() => {
    if (!evolutionTreeFeedback) return;
    if (evolutionTreeFeedback.kind === 'SUCCESS') {
      uiAudioController.playSuccess();
    } else {
      uiAudioController.playDiscard();
    }
  }, [evolutionTreeFeedback]);

  useEffect(() => {
    return onlineRoomService.subscribeActionFeedback((feedback) => {
      if (feedback.accepted) {
        uiAudioController.playSuccess();
      } else {
        uiAudioController.playDiscard();
      }
    });
  }, []);

  // Sonido de notificación de texto para avisos de campaña, sala y copiado de código
  const prevCampaignBannerSeqRef = useRef<number>(0);
  useEffect(() => {
    const seq = onlineSession.campaign.lastBanner?.seq ?? 0;
    if (seq > 0 && seq !== prevCampaignBannerSeqRef.current) {
      uiAudioController.playNotification();
    }
    prevCampaignBannerSeqRef.current = seq;
  }, [onlineSession.campaign.lastBanner?.seq]);

  const prevNoticeMessageRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      onlineSession.noticeMessage &&
      onlineSession.noticeMessage !== prevNoticeMessageRef.current
    ) {
      uiAudioController.playNotification();
    }
    prevNoticeMessageRef.current = onlineSession.noticeMessage;
  }, [onlineSession.noticeMessage]);

  useEffect(() => {
    if (copiedRoomCode) {
      uiAudioController.playNotification();
    }
  }, [copiedRoomCode]);

  // Suscripción al servicio de cuentas propias y verificación inicial de estado del servidor
  useEffect(() => {
    const unsubscribe = accountClient.subscribe((next) => {
      setAccountSnapshot(next);
    });
    void accountClient.fetchServiceStatus();
    return () => {
      unsubscribe();
    };
  }, []);

  // Guardado inteligente por hitos en modo Solo (sin escribir en cada tick)
  const flushSoloProgressCheckpoint = useCallback(
    (forceFinish: boolean = false) => {
      if (sessionMode !== 'OFFLINE' || isInMainMenu) return;
      const tracker = soloCheckpointTrackerRef.current;
      const partsDelta = Math.max(
        0,
        telemetry.economy.totalPartsEarned - tracker.lastPartsEarned
      );
      const modulesDelta = Math.max(
        0,
        telemetry.economy.totalModulesEarned - tracker.lastModulesEarned
      );
      const levelChanged = telemetry.level > tracker.lastLevel;
      const evoChanged =
        telemetry.evolution.currentEvolutionId !== tracker.lastEvolutionId;
      const defeatedNow = telemetry.isDefeated && !tracker.lastDefeatedSent;
      const hasAnyProgress =
        telemetry.level > 1 ||
        telemetry.totalXpAccumulated > 0 ||
        partsDelta > 0 ||
        modulesDelta > 0 ||
        telemetry.polygonsDestroyed > 0 ||
        telemetry.enemiesDefeated > 0;

      if (
        !hasAnyProgress ||
        (!forceFinish && !levelChanged && !evoChanged && !defeatedNow)
      ) {
        return;
      }

      tracker.lastLevel = Math.max(tracker.lastLevel, telemetry.level);
      tracker.lastEvolutionId = telemetry.evolution.currentEvolutionId;
      tracker.lastPartsEarned = telemetry.economy.totalPartsEarned;
      tracker.lastModulesEarned = telemetry.economy.totalModulesEarned;
      tracker.lastDefeatedSent = telemetry.isDefeated;
      tracker.lastCheckpointMs = Date.now();

      void accountClient.saveSoloCheckpoint({
        level: telemetry.level,
        currentLevelXp: telemetry.currentLevelXp,
        totalXpAccumulated: telemetry.totalXpAccumulated,
        score: telemetry.totalXpAccumulated,
        polygonsDestroyed: telemetry.polygonsDestroyed,
        enemiesDefeated: telemetry.enemiesDefeated,
        selectedBranch: telemetry.evolution.selectedBranch ?? '',
        currentEvolutionId: telemetry.evolution.currentEvolutionId,
        unlockedEvolutionIds: telemetry.evolution.unlockedEvolutionIds,
        partsEarnedDelta: partsDelta,
        modulesEarnedDelta: modulesDelta,
        matchFinished: forceFinish || telemetry.isDefeated,
      });

      // Guardar récord permanente de Supervivencia Offline (idempotente por survivalMatchId)
      if ((forceFinish || defeatedNow) && telemetry.survival && telemetry.survivalMatchId) {
        const s = telemetry.survival;
        if (s.enemiesDefeated > 0 || s.wavesCompleted > 0 || s.dropsCollected > 0) {
          const survivalPayload = {
            matchId: telemetry.survivalMatchId,
            mode: 'OFFLINE' as const,
            waveReached: s.waveNumber,
            wavesCompleted: s.wavesCompleted,
            score: s.score,
            enemiesDefeated: s.enemiesDefeated,
            bossesDefeated: s.bossesDefeated,
            dropsCollected: s.dropsCollected,
            orbsCollected: s.orbsCollected,
            noDamageWaves: s.noDamageWaves,
          };
          playerCosmeticStore.recordLocalSurvivalMatchResult(survivalPayload);
          if (accountClient.getSnapshot().isAuthenticated) {
            void accountClient.recordSurvivalMatchResult(survivalPayload);
          }
        }
      }
    },
    [sessionMode, isInMainMenu, telemetry]
  );

  useEffect(() => {
    if (sessionMode !== 'OFFLINE' || isInMainMenu) return;
    flushSoloProgressCheckpoint(false);
  }, [
    sessionMode,
    isInMainMenu,
    telemetry.level,
    telemetry.evolution.currentEvolutionId,
    telemetry.isDefeated,
    flushSoloProgressCheckpoint,
  ]);

  // Sincronizar bloqueo de controles del jugador local al abrir cualquier menú, modal, sala de espera o estación
  useEffect(() => {
    const shouldLockCombat =
      isInMainMenu ||
      showReturnToMainMenuConfirm ||
      (showEvolutionTree && !telemetry.isDefeated) ||
      showOnlineModal ||
      showAccountModal ||
      showMenuShopModal ||
      showRankingModal ||
      showProfileModal ||
      showControlsGuide ||
      showHudEditor ||
      showMobileMenu ||
      showOnlineSquadPanel ||
      telemetry.economy.activeStationModal !== null ||
      onlineExtras.activeStationTerminal !== null;
    sceneRef.current?.setEvolutionTreeOpen(shouldLockCombat);
    onlineSceneRef.current?.setCombatBlocked(shouldLockCombat);
    if (!shouldLockCombat && typeof document !== 'undefined') {
      const activeEl = document.activeElement as HTMLElement | null;
      if (
        activeEl &&
        (activeEl.tagName === 'BUTTON' || activeEl.tagName === 'A') &&
        typeof activeEl.blur === 'function'
      ) {
        activeEl.blur();
      }
    }
  }, [
    isInMainMenu,
    showReturnToMainMenuConfirm,
    showEvolutionTree,
    telemetry.isDefeated,
    showOnlineModal,
    showAccountModal,
    showMenuShopModal,
    showRankingModal,
    showProfileModal,
    showControlsGuide,
    showHudEditor,
    showMobileMenu,
    showOnlineSquadPanel,
    telemetry.economy.activeStationModal,
    onlineExtras.activeStationTerminal,
    sessionMode,
  ]);

  useEffect(() => {
    if (telemetry.isDefeated && showEvolutionTree) {
      setShowEvolutionTree(false);
    }
  }, [telemetry.isDefeated, showEvolutionTree]);

  // Conmutadores rápidos: Tecla M (Minimapa), Tecla V (HUD), Tecla T (Árbol de Evoluciones) y Escape (Cerrar)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;
      const target = event.target as HTMLElement | null;
      const activeEl = document.activeElement as HTMLElement | null;
      if (
        (target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)) ||
        (activeEl &&
          (activeEl.tagName === 'INPUT' ||
            activeEl.tagName === 'TEXTAREA' ||
            activeEl.tagName === 'SELECT' ||
            activeEl.isContentEditable))
      ) {
        return;
      }
      if (showAccountModal) {
        if (event.code === 'Escape' || event.key === 'Escape') {
          setShowAccountModal(false);
        }
        return;
      }
      if (showOnlineModal) {
        if (event.code === 'Escape' || event.key === 'Escape') {
          if (onlineRoomService.getSnapshot().connectionState !== 'CONNECTED') {
            setShowOnlineModal(false);
          }
        }
        return;
      }
      if (showReturnToMainMenuConfirm) {
        if (event.code === 'Escape' || event.key === 'Escape') {
          setShowReturnToMainMenuConfirm(false);
        }
        return;
      }
      if (isInMainMenu) {
        if (event.code === 'Escape' || event.key === 'Escape') {
          setShowControlsGuide(false);
        }
        return;
      }
      if (event.code === 'KeyM' || event.key === 'm' || event.key === 'M') {
        setShowMinimap((prev) => !prev);
      } else if (
        event.code === 'KeyV' ||
        event.key === 'v' ||
        event.key === 'V'
      ) {
        if (
          !(
            sessionMode === 'ONLINE_COOP' &&
            onlineExtras.controlMode === 'PILOT'
          )
        ) {
          setShowCombatHud((prev) => !prev);
        }
      } else if (
        event.code === 'KeyT' ||
        event.key === 't' ||
        event.key === 'T'
      ) {
        setEvolutionTreeFeedback(null);
        setShowEvolutionTree((prev) => {
          const next = !prev;
          if (next) {
            sceneRef.current?.closeStationModal();
            onlineSceneRef.current?.closeStationModal();
          }
          return next;
        });
      } else if (event.code === 'Escape' || event.key === 'Escape') {
        setShowEvolutionTree(false);
        setShowControlsGuide(false);
        setShowMobileMenu(false);
        setShowOnlineSquadPanel(false);
        sceneRef.current?.closeStationModal();
        onlineSceneRef.current?.closeStationModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    showAccountModal,
    showOnlineModal,
    showReturnToMainMenuConfirm,
    isInMainMenu,
    sessionMode,
    onlineExtras.controlMode,
  ]);

  const syncAccountAfterLeavingSession = useCallback(() => {
    // El modo OFFLINE de Aegis-Hex persiste exclusivamente en almacenamiento local
    // y nunca realiza llamadas a cuentas, Render, Colyseus ni Firebase.
    if (
      onlineRoomService.getSnapshot().isLocalOffline ||
      onlineSession.isLocalOffline
    ) {
      return;
    }

    const accSnap = accountClient.getSnapshot();
    if (sessionMode === 'OFFLINE') {
      flushSoloProgressCheckpoint(true);
      soloCheckpointTrackerRef.current = {
        lastLevel: 1,
        lastEvolutionId: INITIAL_EVOLUTION_ID,
        lastPartsEarned: 0,
        lastModulesEarned: 0,
        lastDefeatedSent: false,
        lastCheckpointMs: 0,
      };
      return;
    }

    if (accSnap.isAuthenticated) {
      window.setTimeout(() => {
        void accountClient.refreshProfile();
      }, 350);
    } else {
      const localOnline = onlineSession.players.find(
        (p) => p.sessionId === onlineSession.localSessionId
      );
      if (localOnline) {
        const mp =
          onlineSession.missionsProgression.playersByPlayerId[
            localOnline.playerId
          ];
        accountClient.captureGuestProgress({
          source: 'ONLINE_GUEST',
          soloBestLevel: localOnline.level,
          parts: localOnline.parts,
          modules: localOnline.modules,
          unlockedEvolutionIds: localOnline.unlockedEvolutionIds,
          currentEvolutionId: localOnline.currentEvolutionId,
          selectedBranch: localOnline.selectedBranch ?? undefined,
          reputation: mp?.reputation ?? 0,
          stationXp: mp?.stationXp ?? 0,
          completedMissionsCount: mp?.completedMissionsCount ?? 0,
          completedOperationsCount: mp?.completedOperationsCount ?? 0,
          completedContractsCount: mp?.completedContractsCount ?? 0,
        });
      }
    }
  }, [
    sessionMode,
    flushSoloProgressCheckpoint,
    onlineSession.isLocalOffline,
    onlineSession.players,
    onlineSession.localSessionId,
    onlineSession.missionsProgression.playersByPlayerId,
  ]);

  const handleResetOfflineAegisProgress = useCallback(async () => {
    await onlineRoomService.leaveRoom();
    await onlineRoomService.resetOfflineStationProgress();
    await onlineRoomService.startOfflineStationSession({
      playerName: 'Piloto Local',
    });
    setShowReturnToMainMenuConfirm(false);
    setShowOnlineSquadPanel(false);
    setShowEvolutionTree(false);
    setShowMobileMenu(false);
    setShowArchitecturePanel(false);
    setSessionMode('ONLINE_COOP');
    setIsInMainMenu(false);
  }, []);

  const handleSelectSurvivalFromMainMenu = useCallback(async () => {
    if (onlineRoomService.getSnapshot().connectionState === 'CONNECTED') {
      await onlineRoomService.leaveRoom();
    } else {
      onlineRoomService.clearFeedback();
    }
    setShowOnlineModal(false);
    setShowReturnToMainMenuConfirm(false);
    setShowOnlineSquadPanel(false);
    setShowEvolutionTree(false);
    setShowMobileMenu(false);
    setShowArchitecturePanel(false);
    setSessionMode('OFFLINE');
    setIsInMainMenu(false);
    if (typeof document !== 'undefined') {
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl && typeof activeEl.blur === 'function') {
        activeEl.blur();
      }
    }
  }, []);

  const handleSelectOnlineCoopFromMainMenu = useCallback(() => {
    onlineRoomService.clearFeedback();
    setShowReturnToMainMenuConfirm(false);
    setShowOnlineModal(true);
  }, []);

  const handleSelectOnlinePvpFromMainMenu = useCallback(async () => {
    localPvpTrainingService.stopTrainingMatch();
    if (medievalPvpClientService.getSnapshot().connectionState !== 'IDLE') {
      await medievalPvpClientService.leaveMatch();
    }
    if (onlineRoomService.getSnapshot().connectionState === 'CONNECTED') {
      await onlineRoomService.leaveRoom();
    } else {
      onlineRoomService.clearFeedback();
    }
    setShowPvpModeModal(false);
    setShowOnlineModal(false);
    setShowReturnToMainMenuConfirm(false);
    setShowOnlineSquadPanel(false);
    setShowEvolutionTree(false);
    setShowMobileMenu(false);
    setShowArchitecturePanel(false);
    setSessionMode('ONLINE_PVP');
    setIsInMainMenu(false);
    if (typeof document !== 'undefined') {
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl && typeof activeEl.blur === 'function') {
        activeEl.blur();
      }
    }
    void pvpClientService.findMatch();
  }, []);

  const handleOpenPvpCpuModalFromMainMenu = useCallback(() => {
    setPvpModalInitialTab('CPU_TRAINING');
    setShowReturnToMainMenuConfirm(false);
    setShowPvpModeModal(true);
  }, []);

  const handleStartPvpCpuTraining = useCallback(
    async (difficulty: PvpCpuDifficulty) => {
      // Garantizar desconexión de cualquier sala online previa (cero conexión en práctica CPU)
      if (pvpClientService.getSnapshot().connectionState !== 'IDLE') {
        await pvpClientService.leaveMatch();
      }
      if (medievalPvpClientService.getSnapshot().connectionState !== 'IDLE') {
        await medievalPvpClientService.leaveMatch();
      }
      if (onlineRoomService.getSnapshot().connectionState === 'CONNECTED') {
        await onlineRoomService.leaveRoom();
      } else {
        onlineRoomService.clearFeedback();
      }

      const acct = accountClient.getSnapshot();
      const displayName =
        acct.isAuthenticated && acct.account
          ? acct.account.username
          : 'Piloto';

      setSelectedCpuDifficulty(difficulty);
      setShowPvpModeModal(false);
      setShowOnlineModal(false);
      setShowReturnToMainMenuConfirm(false);
      setShowOnlineSquadPanel(false);
      setShowEvolutionTree(false);
      setShowMobileMenu(false);
      setShowArchitecturePanel(false);

      localPvpTrainingService.startTrainingMatch({
        difficulty,
        playerName: displayName,
      });

      setSessionMode('PVP_CPU_TRAINING');
      setIsInMainMenu(false);
      if (typeof document !== 'undefined') {
        const activeEl = document.activeElement as HTMLElement | null;
        if (activeEl && typeof activeEl.blur === 'function') {
          activeEl.blur();
        }
      }
    },
    []
  );

  const handleRestartPvpCpuTraining = useCallback(() => {
    const acct = accountClient.getSnapshot();
    const displayName =
      acct.isAuthenticated && acct.account ? acct.account.username : 'Piloto';
    localPvpTrainingService.startTrainingMatch({
      difficulty: selectedCpuDifficulty,
      playerName: displayName,
    });
  }, [selectedCpuDifficulty]);

  const handleSwitchPvpCpuDifficulty = useCallback(
    (nextDifficulty: PvpCpuDifficulty) => {
      const acct = accountClient.getSnapshot();
      const displayName =
        acct.isAuthenticated && acct.account ? acct.account.username : 'Piloto';
      setSelectedCpuDifficulty(nextDifficulty);
      localPvpTrainingService.startTrainingMatch({
        difficulty: nextDifficulty,
        playerName: displayName,
      });
    },
    []
  );

  const handleLeavePvpCpuToMainMenu = useCallback(() => {
    // Práctica local: detener simulación y volver al menú sin tocar cuentas ni recompensas
    localPvpTrainingService.stopTrainingMatch();
    setShowReturnToMainMenuConfirm(false);
    setSessionMode('OFFLINE');
    setIsInMainMenu(true);
  }, []);

  const handleFindAnotherPvpMatch = useCallback(() => {
    if (pvpClientService.getSnapshot().connectionState === 'CONNECTING') {
      return;
    }
    void pvpClientService.findMatch();
  }, []);

  const handleLeavePvpToMainMenu = useCallback(async () => {
    await pvpClientService.leaveMatch();
    if (accountClient.getSnapshot().isAuthenticated) {
      void accountClient.refreshProfile();
    }
    setShowReturnToMainMenuConfirm(false);
    setSessionMode('OFFLINE');
    setIsInMainMenu(true);
  }, []);

  const handleSelectMedievalArenaFromMainMenu = useCallback(async () => {
    localPvpTrainingService.stopTrainingMatch();
    medievalTrainingController.stopSession();
    if (pvpClientService.getSnapshot().connectionState !== 'IDLE') {
      await pvpClientService.leaveMatch();
    }
    if (onlineRoomService.getSnapshot().connectionState === 'CONNECTED') {
      await onlineRoomService.leaveRoom();
    } else {
      onlineRoomService.clearFeedback();
    }
    setShowPvpModeModal(false);
    setShowMedievalTrainingModal(false);
    setShowOnlineModal(false);
    setShowReturnToMainMenuConfirm(false);
    setShowOnlineSquadPanel(false);
    setShowEvolutionTree(false);
    setShowMobileMenu(false);
    setShowArchitecturePanel(false);
    setSessionMode('ONLINE_MEDIEVAL_PVP');
    setIsInMainMenu(false);
    if (typeof document !== 'undefined') {
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl && typeof activeEl.blur === 'function') {
        activeEl.blur();
      }
    }
    void medievalPvpClientService.findMatch();
  }, []);

  const handleFindAnotherMedievalMatch = useCallback(() => {
    if (medievalPvpClientService.getSnapshot().connectionState === 'CONNECTING') {
      return;
    }
    void medievalPvpClientService.findMatch();
  }, []);

  const handleLeaveMedievalToMainMenu = useCallback(async () => {
    await medievalPvpClientService.leaveMatch();
    if (accountClient.getSnapshot().isAuthenticated) {
      void accountClient.refreshProfile();
    }
    setShowReturnToMainMenuConfirm(false);
    setSessionMode('OFFLINE');
    setIsInMainMenu(true);
  }, []);

  const handleOpenGladiatorProfileFromMedieval = useCallback(async () => {
    await medievalPvpClientService.leaveMatch();
    if (accountClient.getSnapshot().isAuthenticated) {
      void accountClient.refreshProfile();
    }
    setShowReturnToMainMenuConfirm(false);
    setSessionMode('OFFLINE');
    setIsInMainMenu(true);
    setProfileInitialTab('GLADIATOR');
    setShowProfileModal(true);
  }, []);

  const handleOpenMedievalShopFromMatch = useCallback(async () => {
    await medievalPvpClientService.leaveMatch();
    if (accountClient.getSnapshot().isAuthenticated) {
      void accountClient.refreshProfile();
    }
    setShowReturnToMainMenuConfirm(false);
    setSessionMode('OFFLINE');
    setIsInMainMenu(true);
    setMenuShopInitialTab('MEDIEVAL');
    setShowMenuShopModal(true);
  }, []);

  const handleOpenMedievalTrainingModal = useCallback(() => {
    setShowPvpModeModal(false);
    setShowMedievalTrainingModal(true);
  }, []);

  const handleStartMedievalTraining = useCallback(
    async (config: MedievalTrainingConfig) => {
      localPvpTrainingService.stopTrainingMatch();
      if (medievalPvpClientService.getSnapshot().connectionState !== 'IDLE') {
        await medievalPvpClientService.leaveMatch();
      }
      if (pvpClientService.getSnapshot().connectionState !== 'IDLE') {
        await pvpClientService.leaveMatch();
      }
      if (onlineRoomService.getSnapshot().connectionState === 'CONNECTED') {
        await onlineRoomService.leaveRoom();
      } else {
        onlineRoomService.clearFeedback();
      }
      setShowMedievalTrainingModal(false);
      setShowPvpModeModal(false);
      setShowOnlineModal(false);
      setShowReturnToMainMenuConfirm(false);
      setShowOnlineSquadPanel(false);
      setShowEvolutionTree(false);
      setShowMobileMenu(false);
      setShowArchitecturePanel(false);
      setIsMedievalTrainingPaused(false);
      setMedievalTrainingDummyMode(config.freePracticeDummyBehavior);
      setSessionMode('MEDIEVAL_TRAINING');
      setIsInMainMenu(false);
      if (typeof document !== 'undefined') {
        const activeEl = document.activeElement as HTMLElement | null;
        if (activeEl && typeof activeEl.blur === 'function') {
          activeEl.blur();
        }
      }
      medievalTrainingController.startSession(config);
    },
    []
  );

  const handleRestartMedievalTraining = useCallback(() => {
    setIsMedievalTrainingPaused(false);
    medievalTrainingController.restartSession();
  }, []);

  const handleLeaveMedievalTrainingToMainMenu = useCallback(() => {
    // Práctica local: detener simulación y volver al menú sin tocar cuentas ni recompensas
    medievalTrainingController.stopSession();
    setIsMedievalTrainingPaused(false);
    setShowReturnToMainMenuConfirm(false);
    setSessionMode('OFFLINE');
    setIsInMainMenu(true);
  }, []);

  const handleToggleMedievalTrainingPause = useCallback(() => {
    setIsMedievalTrainingPaused((prev) => {
      const next = !prev;
      medievalTrainingController.setPaused(next);
      return next;
    });
  }, []);

  const handleSwitchMedievalTrainingWeapon = useCallback(
    (weaponId: MedievalWeaponId) => {
      medievalTrainingController.switchPlayerWeaponLive(weaponId);
    },
    []
  );

  const handleChangeMedievalTrainingDummy = useCallback(
    (behavior: 'PASSIVE' | 'GUARD' | 'LIGHT_SPAR') => {
      setMedievalTrainingDummyMode(behavior);
      medievalTrainingController.setFreePracticeDummyBehavior(behavior);
    },
    []
  );

  const handleFinishMedievalFreePractice = useCallback(() => {
    medievalTrainingController.finishFreePracticeWithSummary();
  }, []);

  const handleRequestReturnToMainMenu = useCallback(() => {
    setShowMobileMenu(false);
    setShowOnlineSquadPanel(false);
    setShowReturnToMainMenuConfirm(true);
  }, []);

  const handleConfirmReturnToMainMenu = useCallback(async () => {
    syncAccountAfterLeavingSession();
    if (pvpClientService.getSnapshot().connectionState !== 'IDLE') {
      await pvpClientService.leaveMatch();
    }
    if (medievalPvpClientService.getSnapshot().connectionState !== 'IDLE') {
      await medievalPvpClientService.leaveMatch();
    }
    if (onlineRoomService.getSnapshot().connectionState === 'CONNECTED') {
      await onlineRoomService.leaveRoom();
    } else {
      onlineRoomService.clearFeedback();
    }
    setShowReturnToMainMenuConfirm(false);
    setShowOnlineModal(false);
    setShowOnlineSquadPanel(false);
    setShowEvolutionTree(false);
    setShowMobileMenu(false);
    setShowArchitecturePanel(false);
    setSessionMode('OFFLINE');
    setIsInMainMenu(true);
  }, [syncAccountAfterLeavingSession]);

  const handleLeaveOnlineToOffline = useCallback(async () => {
    syncAccountAfterLeavingSession();
    await onlineRoomService.leaveRoom();
    setShowOnlineModal(false);
    setShowReturnToMainMenuConfirm(false);
    setShowOnlineSquadPanel(false);
    setShowEvolutionTree(false);
    setSessionMode('OFFLINE');
    setIsInMainMenu(false);
  }, [syncAccountAfterLeavingSession]);

  const handleLeaveOnlineToMenu = useCallback(async () => {
    syncAccountAfterLeavingSession();
    await onlineRoomService.leaveRoom();
    setShowReturnToMainMenuConfirm(false);
    setShowOnlineSquadPanel(false);
    setShowEvolutionTree(false);
    setSessionMode('OFFLINE');
    setIsInMainMenu(true);
    setShowOnlineModal(true);
  }, [syncAccountAfterLeavingSession]);

  const handleCopyOnlineRoomCode = useCallback(async () => {
    const code = onlineExtras.roomCode || onlineSession.roomCode;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopiedRoomCode(true);
      window.setTimeout(() => setCopiedRoomCode(false), 1800);
    } catch {
      // Ignorar si el portapapeles no está disponible en el navegador
    }
  }, [onlineExtras.roomCode, onlineSession.roomCode]);

  const handleTouchMove = useCallback(
    (x: number, y: number) => {
      if (sessionMode === 'ONLINE_COOP') {
        onlineSceneRef.current?.setTouchMoveInput(x, y);
      } else {
        sceneRef.current?.setTouchMoveInput(x, y);
      }
    },
    [sessionMode]
  );

  const handleTouchAim = useCallback(
    (x: number, y: number, isFiring: boolean) => {
      if (sessionMode === 'ONLINE_COOP') {
        onlineSceneRef.current?.setTouchAimInput(x, y, isFiring);
      } else {
        sceneRef.current?.setTouchAimInput(x, y, isFiring);
      }
    },
    [sessionMode]
  );

  const handleTouchAction = useCallback(
    (action: TouchOneShotAction) => {
      if (sessionMode === 'ONLINE_COOP') {
        onlineSceneRef.current?.triggerTouchAction(action);
      } else {
        sceneRef.current?.triggerTouchAction(action);
      }
    },
    [sessionMode]
  );

  const handleTouchBlockHoldChange = useCallback(
    (isBlocking: boolean) => {
      if (sessionMode === 'ONLINE_COOP') {
        onlineSceneRef.current?.setTouchBlockPressed(isBlocking);
      }
    },
    [sessionMode]
  );

  const handleCycleOfflineTargetLock = useCallback(() => {
    if (sessionMode === 'OFFLINE') {
      const locked = sceneRef.current?.cycleMobileTargetLock() ?? null;
      setMobileLockedTarget(
        locked
          ? {
              label: locked.label,
              rankIndex: locked.rankIndex,
              totalCandidates: locked.totalCandidates,
            }
          : null
      );
      return;
    }
    if (sessionMode === 'ONLINE_COOP' && onlineRoomService.isLocalOfflineActive()) {
      const locked = onlineSceneRef.current?.cycleMobileTargetLock() ?? null;
      setMobileLockedTarget(
        locked
          ? {
              label: locked.label,
              rankIndex: locked.rankIndex,
              totalCandidates: locked.totalCandidates,
            }
          : null
      );
      return;
    }
    setMobileLockedTarget(null);
  }, [sessionMode]);

  const handlePvpTouchMove = useCallback((x: number, y: number) => {
    pvpSceneRef.current?.setTouchMoveInput(x, y);
  }, []);

  const handlePvpTouchAim = useCallback(
    (x: number, y: number, isFiring: boolean) => {
      pvpSceneRef.current?.setTouchAimInput(x, y, isFiring);
    },
    []
  );

  const handlePvpTouchAction = useCallback(
    (action: 'DASH' | 'ABILITY' | 'LASER' | 'CYCLE_AMMO' | 'TARGET_LOCK') => {
      if (action === 'TARGET_LOCK') {
        if (sessionMode !== 'PVP_CPU_TRAINING') {
          setMobileLockedTarget(null);
          return;
        }
        const locked = pvpSceneRef.current?.cycleMobileTargetLock() ?? null;
        setMobileLockedTarget(
          locked
            ? {
                label: locked.label,
                rankIndex: locked.rankIndex,
                totalCandidates: locked.totalCandidates,
              }
            : null
        );
        return;
      }
      pvpSceneRef.current?.triggerTouchAction(action);
    },
    [sessionMode]
  );

  const handleMedievalTouchMove = useCallback((x: number, y: number) => {
    medievalSceneRef.current?.setTouchMove(x, y);
  }, []);

  const handleMedievalTouchAimAndAttack = useCallback(
    (x: number, y: number, active: boolean) => {
      medievalSceneRef.current?.setTouchAim(x, y, active);
    },
    []
  );

  const handleMedievalTouchAttack = useCallback(
    (kind: MedievalAttackKind = 'NORMAL') => {
      medievalSceneRef.current?.triggerTouchAttack(kind);
    },
    []
  );

  const handleMedievalTouchNormalStart = useCallback(() => {
    medievalSceneRef.current?.startTouchNormalAction();
  }, []);

  const handleMedievalTouchNormalEnd = useCallback(() => {
    medievalSceneRef.current?.releaseTouchNormalAction();
  }, []);

  const handleMedievalTouchNormalCancel = useCallback(() => {
    medievalSceneRef.current?.cancelTouchNormalAction();
  }, []);

  const handleMedievalTouchDodge = useCallback(() => {
    medievalSceneRef.current?.triggerTouchDodge();
  }, []);

  const handleMedievalTouchBlock = useCallback((blocking: boolean) => {
    medievalSceneRef.current?.setTouchBlock(blocking);
  }, []);

  const handlePilotCombatAction = useCallback(
    (action: PilotCombatActionKind, targetSlot?: PilotWeaponSlotId) => {
      if (sessionMode !== 'ONLINE_COOP') return;
      onlineRoomService.requestPilotCombatAction({
        action,
        slotId: targetSlot,
      });
    },
    [sessionMode]
  );

  const handleRecenter = () => {
    if (sessionMode === 'ONLINE_COOP') {
      onlineSceneRef.current?.recenterCamera();
    } else {
      sceneRef.current?.recenterPlayerInArena();
    }
  };

  const handleToggleAudioMute = () => {
    setIsAudioMuted((prev) => {
      const next = !prev;
      sceneRef.current?.setAudioMuted(next);
      onlineSceneRef.current?.setAudioMuted(next);
      return next;
    });
  };

  const handleRestartMatch = () => {
    setShowEvolutionTree(false);
    setShowMobileMenu(false);
    setShowControlsGuide(false);
    setShowHudEditor(false);
    setMobileLockedTarget(null);
    setEvolutionTreeFeedback(null);
    setEconomySuiteResult(null);
    setPhase2SuiteResult(null);
    setBranchLockTestResult(null);
    setAbilityTestResult(null);
    setCleanupTestResult(null);
    setParryActivationTestResult(null);
    setParryContactTestResult(null);
    setOverheatTestResult(null);
    setEnemyParryTestResult(null);
    setEnemyDefeatTestResult(null);
    setSafeZoneBlockTestResult(null);
    sceneRef.current?.resetTouchInputs();
    sceneRef.current?.restartMatch();
    if (typeof document !== 'undefined') {
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl && typeof activeEl.blur === 'function') {
        activeEl.blur();
      }
    }
  };

  const handleOpenNearbyStation = () => {
    if (sessionMode === 'ONLINE_COOP') {
      onlineSceneRef.current?.openNearbyStationModal();
    } else {
      sceneRef.current?.openNearbyStationModal();
    }
  };

  const handleCloseStationModal = () => {
    sceneRef.current?.closeStationModal();
    onlineSceneRef.current?.closeStationModal();
  };

  const handleRepairAtStation = (mode: 'PARTIAL' | 'FULL') => {
    if (sessionMode === 'ONLINE_COOP') {
      onlineRoomService.requestStationRepair(mode);
    } else {
      sceneRef.current?.tryRepairAtStation(mode);
    }
  };

  const handlePurchaseAuxiliarySkill = (skillId: string) => {
    if (sessionMode === 'ONLINE_COOP') {
      onlineRoomService.requestBuyAuxiliarySkill(skillId);
    } else {
      sceneRef.current?.tryPurchaseAuxiliarySkillAtStation(skillId);
    }
  };

  const handleEquipAuxiliarySkill = (
    slotKey: AuxiliarySkillSlotKey,
    skillId: string | null
  ) => {
    if (sessionMode === 'ONLINE_COOP') {
      onlineRoomService.requestEquipAuxiliarySkill(slotKey, skillId);
    } else {
      sceneRef.current?.equipAuxiliarySkillToSlot(slotKey, skillId);
    }
  };

  const handleActivateSpecialAbility = () => {
    if (sessionMode === 'ONLINE_COOP') {
      onlineSceneRef.current?.triggerSpecialAbility();
    } else {
      sceneRef.current?.tryActivateSpecialAbility();
    }
  };

  const handleActivateAuxiliarySlot = (slotKey: AuxiliarySkillSlotKey) => {
    if (sessionMode === 'ONLINE_COOP') {
      onlineRoomService.activateAuxiliarySkill(slotKey);
    } else {
      sceneRef.current?.tryActivateAuxiliarySkillSlot(slotKey);
    }
  };

  const handleTeleportToStation = (kind: SafeZoneStationKind) => {
    sceneRef.current?.teleportToStationInSafeZone(kind, true);
  };

  const handleGrantTestResources = (modules: number, parts: number) => {
    sceneRef.current?.grantResourcesForTesting(modules, parts);
  };

  const handleApplyTestDamageForRepair = () => {
    sceneRef.current?.applyTestDamageForRepairStation(45);
  };

  const handleRunEconomyVerificationSuite = () => {
    const res =
      sceneRef.current?.runEconomyAndStationsVerificationSuiteForTesting() ??
      null;
    setEconomySuiteResult(res);
  };

  const handleRunPhase2VerificationSuite = () => {
    const res =
      sceneRef.current?.runPhase2AuxiliarySkillsVerificationSuiteForTesting() ??
      null;
    setPhase2SuiteResult(res);
  };

  const handleTeleportOuterRegion = () => {
    sceneRef.current?.teleportToOuterRegionForTesting();
  };

  const handleZoomIn = () => {
    if (sessionMode === 'ONLINE_COOP') {
      onlineSceneRef.current?.adjustZoom(0.1);
    } else {
      sceneRef.current?.adjustCameraZoom(0.1);
    }
  };

  const handleZoomOut = () => {
    if (sessionMode === 'ONLINE_COOP') {
      onlineSceneRef.current?.adjustZoom(-0.1);
    } else {
      sceneRef.current?.adjustCameraZoom(-0.1);
    }
  };

  const handleResetZoom = () => {
    if (sessionMode === 'ONLINE_COOP') {
      onlineSceneRef.current?.resetZoom();
    } else {
      sceneRef.current?.resetCameraZoom();
    }
  };

  const handleSelectEvolution = (evolutionId: string) => {
    if (sessionMode === 'ONLINE_COOP') {
      onlineRoomService.selectEvolution(evolutionId);
      return;
    }

    setBranchLockTestResult(null);
    setAbilityTestResult(null);
    setCleanupTestResult(null);
    const result = sceneRef.current?.selectEvolution(evolutionId);
    if (!result) return;
    if (result.accepted && result.selectedEvolution) {
      setEvolutionTreeFeedback({
        kind: 'SUCCESS',
        text: `Evolución confirmada: ${result.selectedEvolution.name}`,
      });
    } else {
      const reasonMap: Record<string, string> = {
        LEVEL_TOO_LOW: 'Nivel insuficiente para esta evolución.',
        BRANCH_LOCKED: 'No puedes cambiar de rama durante esta partida.',
        INVALID_PREREQUISITE: 'Debes evolucionar al nivel anterior primero.',
        ALREADY_UNLOCKED: 'Esta evolución ya fue desbloqueada.',
        INVALID_TARGET: 'El chasis inicial no se puede volver a seleccionar.',
        NOT_FOUND: 'Evolución no encontrada.',
      };
      setEvolutionTreeFeedback({
        kind: 'ERROR',
        text: reasonMap[result.reason ?? ''] ?? 'Evolución no disponible.',
      });
    }
  };

  const handleToggleEvolutionTree = () => {
    setEvolutionTreeFeedback(null);
    setShowEvolutionTree((prev) => {
      const next = !prev;
      if (next) {
        sceneRef.current?.closeStationModal();
        onlineSceneRef.current?.closeStationModal();
      }
      return next;
    });
  };

  const handleSimulateLevel = (targetLevel: number) => {
    sceneRef.current?.simulateLevelForTesting(targetLevel);
  };

  const handleTestBranchLock = () => {
    const result = sceneRef.current?.testCrossBranchLockForTesting() ?? null;
    setBranchLockTestResult(result);
  };

  const handleTestAbilityActivate = () => {
    const result = sceneRef.current?.tryActivateSpecialAbility() ?? null;
    setAbilityTestResult(result);
  };

  const handleTestAbilityCleanup = () => {
    const result = sceneRef.current?.testAbilityCleanupForTesting() ?? null;
    setCleanupTestResult(result);
  };

  const handleTestParryActivate = () => {
    const result = sceneRef.current?.tryActivateParry() ?? null;
    setParryActivationTestResult(result);
  };

  const handleTestParryPerfectContact = () => {
    const result = sceneRef.current?.testPerfectParryContactForTesting() ?? null;
    setParryContactTestResult(result);
  };

  const handleTestConsecutiveThermalShots = () => {
    sceneRef.current?.testConsecutiveThermalShotsForTesting(4);
  };

  const handleTestForceOverheat = () => {
    const result = sceneRef.current?.testForceOverheatForTesting() ?? null;
    setOverheatTestResult(result);
  };

  const handleSpawnEnemyNearPlayer = (archetypeId: EnemyArchetypeId) => {
    sceneRef.current?.spawnEnemyNearPlayerForTesting(archetypeId);
  };

  const handleTestParryEnemyProjectile = () => {
    const result = sceneRef.current?.testParryEnemyProjectileForTesting() ?? null;
    setEnemyParryTestResult(result);
  };

  const handleTestEnemyDefeatXp = () => {
    const result = sceneRef.current?.testEnemyDefeatAndSingleXpForTesting() ?? null;
    setEnemyDefeatTestResult(result);
  };

  const handleTeleportOutsideSafeZone = () => {
    sceneRef.current?.teleportJustOutsideSafeZoneForTesting();
  };

  const handleTestSafeZoneBlock = () => {
    const result =
      sceneRef.current?.testSafeZoneEnemyProjectileBlockForTesting() ?? null;
    setSafeZoneBlockTestResult(result);
  };

  const handleForceSpawnBoss = (bossArchetypeId: BossArchetypeId) => {
    sceneRef.current?.forceSpawnBossForTesting(bossArchetypeId);
  };

  const handleForceBossAttack = (attackIndex: 0 | 1 | 2) => {
    sceneRef.current?.forceBossAttackForTesting(attackIndex);
  };

  const handleForceBossFury = () => {
    sceneRef.current?.forceBossFuryForTesting();
  };

  const handleForceBossDash = () => {
    sceneRef.current?.forceBossDashForTesting();
  };

  const handleAddFamilyKills = (archetypeId: EnemyArchetypeId, count: number) => {
    sceneRef.current?.addFamilyKillsForTesting(archetypeId, count);
  };

  const handleSimulateBossSkillDrop = (bossArchetypeId: BossArchetypeId) => {
    const cfg = BOSS_ARCHETYPES[bossArchetypeId];
    sceneRef.current?.simulateBossSkillDropForTesting(
      bossArchetypeId,
      cfg.displayName
    );
  };

  const handleToggleEmbark = useCallback(() => {
    if (sessionMode === 'ONLINE_COOP') {
      onlineSceneRef.current?.requestToggleEmbark('TOGGLE');
    }
  }, [sessionMode]);

  const handleRealignShipInBay = useCallback(() => {
    if (sessionMode === 'ONLINE_COOP') {
      onlineRoomService.requestHangarRealignShip();
    }
  }, [sessionMode]);

  const handleSelectCalibrationProfile = useCallback(
    (profileId: ShipCalibrationProfileId) => {
      if (sessionMode === 'ONLINE_COOP') {
        onlineRoomService.requestSetCalibrationProfile(profileId);
      }
    },
    [sessionMode]
  );

  const handleSetReactorCircuit = useCallback(
    (circuitId: ReactorCircuitId, level: ReactorCircuitLevel) => {
      if (sessionMode === 'ONLINE_COOP') {
        onlineRoomService.requestSetReactorCircuit(circuitId, level);
      }
    },
    [sessionMode]
  );

  const handleExecuteReactorAction = useCallback(
    (action: ReactorControlActionType) => {
      if (sessionMode === 'ONLINE_COOP') {
        onlineRoomService.requestReactorAction(action);
      }
    },
    [sessionMode]
  );

  const handleSetSecurityDoor = useCallback(
    (doorId: string, mode: SecurityDoorControlMode | 'RESET_ALL_DOORS') => {
      if (sessionMode === 'ONLINE_COOP') {
        onlineRoomService.requestSetSecurityDoor(doorId, mode);
      }
    },
    [sessionMode]
  );

  const handleSetSecuritySystem = useCallback(
    (payload: SecuritySetSystemPayload) => {
      if (sessionMode === 'ONLINE_COOP') {
        onlineRoomService.requestSetSecuritySystem(payload);
      }
    },
    [sessionMode]
  );

  const handleExecuteInfirmaryAction = useCallback(
    (payload: InfirmaryActionPayload) => {
      if (sessionMode === 'ONLINE_COOP') {
        onlineRoomService.requestInfirmaryAction(payload);
      }
    },
    [sessionMode]
  );

  const handleExecuteArsenalAction = useCallback(
    (payload: ArsenalActionPayload) => {
      if (sessionMode === 'ONLINE_COOP') {
        onlineRoomService.requestArsenalAction(payload);
      }
    },
    [sessionMode]
  );

  const handleExecuteLaboratoryAction = useCallback(
    (payload: LaboratoryActionPayload) => {
      if (sessionMode === 'ONLINE_COOP') {
        onlineRoomService.requestLaboratoryAction(payload);
      }
    },
    [sessionMode]
  );

  const handleExecuteCommunicationsAction = useCallback(
    (payload: CommunicationsActionPayload) => {
      if (sessionMode === 'ONLINE_COOP') {
        onlineRoomService.requestCommunicationsAction(payload);
      }
    },
    [sessionMode]
  );

  const handleExecuteOperationsAction = useCallback(
    (payload: OperationsActionPayload) => {
      if (sessionMode === 'ONLINE_COOP') {
        onlineRoomService.requestOperationsAction(payload);
      }
    },
    [sessionMode]
  );

  const handleExecuteInvasionAction = useCallback(
    (payload: InvasionActionPayload) => {
      if (sessionMode === 'ONLINE_COOP') {
        onlineRoomService.requestInvasionAction(payload);
      }
    },
    [sessionMode]
  );

  const handleExecuteMissionProgressionAction = useCallback(
    (payload: MissionProgressionActionPayload) => {
      if (sessionMode === 'ONLINE_COOP') {
        onlineRoomService.requestMissionProgressionAction(payload);
      }
    },
    [sessionMode]
  );

  const handleExecuteCampaignAction = useCallback(
    (payload: CampaignActionPayload) => {
      if (sessionMode === 'ONLINE_COOP') {
        onlineRoomService.sendCampaignAction(payload);
      }
    },
    [sessionMode]
  );

  const isLocalOfflineStation =
    sessionMode === 'ONLINE_COOP' && Boolean(onlineSession.isLocalOffline);
  const isOnlineStationActive =
    sessionMode === 'ONLINE_COOP' && onlineExtras.stationLayoutActive;
  const localOnlinePlayerSnapshot = useMemo(
    () =>
      onlineSession.players.find(
        (p) => p.sessionId === onlineSession.localSessionId
      ) ?? null,
    [onlineSession.players, onlineSession.localSessionId]
  );
  const localMissionProfile = useMemo(() => {
    const map = onlineSession.missionsProgression.playersByPlayerId;
    if (localOnlinePlayerSnapshot?.playerId && map[localOnlinePlayerSnapshot.playerId]) {
      return map[localOnlinePlayerSnapshot.playerId];
    }
    return null;
  }, [
    onlineSession.missionsProgression.playersByPlayerId,
    localOnlinePlayerSnapshot?.playerId,
  ]);
  const isOnlinePilotMode =
    isOnlineStationActive && onlineExtras.controlMode === 'PILOT';
  const stationMinimap = isOnlineStationActive
    ? computeStationMinimapRectPercents(
        telemetry.worldWidth,
        telemetry.worldHeight
      )
    : null;

  // Posición normalizada para el radar espacial (0% a 100%)
  const radarPercentX = Math.min(
    100,
    Math.max(0, (telemetry.positionX / telemetry.worldWidth) * 100)
  );
  const radarPercentY = Math.min(
    100,
    Math.max(0, (telemetry.positionY / telemetry.worldHeight) * 100)
  );
  const safeZoneRadarLeftPercent =
    (telemetry.safeZone.centerX / telemetry.worldWidth) * 100;
  const safeZoneRadarTopPercent =
    (telemetry.safeZone.centerY / telemetry.worldHeight) * 100;
  const safeZoneRadarWidthPercent =
    ((telemetry.safeZone.radiusPx * 2) / telemetry.worldWidth) * 100;
  const safeZoneRadarHeightPercent =
    ((telemetry.safeZone.radiusPx * 2) / telemetry.worldHeight) * 100;

  const healthBarColorClass = telemetry.isDefeated
    ? 'bg-rose-600'
    : telemetry.healthPercent <= 25
      ? 'bg-rose-500'
      : telemetry.healthPercent <= 60
        ? 'bg-amber-400'
        : 'bg-emerald-400';

  const healthTextColorClass = telemetry.isDefeated
    ? 'text-rose-400'
    : telemetry.healthPercent <= 25
      ? 'text-rose-400'
      : telemetry.healthPercent <= 60
        ? 'text-amber-300'
        : 'text-emerald-400';

  const { evolution, ability, parry, weaponHeat, runtimeSpecs, boss, economy } =
    telemetry;
  const activeBoss = boss.activeBoss;
  const activeBossConfig = activeBoss
    ? BOSS_ARCHETYPES[activeBoss.archetypeId]
    : null;
  const slot1Skill = economy.equippedSlots.SLOT_1
    ? findAuxiliarySkillById(economy.equippedSlots.SLOT_1) ?? null
    : null;
  const slot2Skill = economy.equippedSlots.SLOT_2
    ? findAuxiliarySkillById(economy.equippedSlots.SLOT_2) ?? null
    : null;
  const slot1State = economy.slotStates.SLOT_1;
  const slot2State = economy.slotStates.SLOT_2;
  const slot1Ui = getAuxiliarySlotUi(slot1State);
  const slot2Ui = getAuxiliarySlotUi(slot2State);

  const isEvolutionModalVisible = showEvolutionTree && !telemetry.isDefeated;
  const activeBranchLabel = evolution.selectedBranch
    ? EVOLUTION_BRANCH_LABELS[evolution.selectedBranch]
    : 'Base';

  const abilityTheme = getAbilityTheme(ability.kind);

  const effectiveAbilityStatus: PlayerAbilityState['status'] =
    ability.equipped && ability.status === 'LOCKED' ? 'READY' : ability.status;

  const abilityStatusText =
    !ability.equipped
      ? '—'
      : effectiveAbilityStatus === 'READY'
        ? 'READY'
        : effectiveAbilityStatus === 'ACTIVE'
          ? ability.kind === 'DEVASTATOR_CANNON'
            ? `CARGA ${formatSeconds(ability.activeRemainingMs)}`
            : `ACTIVA ${formatSeconds(ability.activeRemainingMs)}`
          : `${formatSeconds(ability.cooldownRemainingMs)}`;

  const abilityBarPercent =
    !ability.equipped
      ? 0
      : effectiveAbilityStatus === 'READY'
        ? 100
        : effectiveAbilityStatus === 'ACTIVE'
          ? ability.kind === 'DEVASTATOR_CANNON'
            ? 100 - ability.activeProgressPercent
            : ability.activeProgressPercent
          : ability.cooldownProgressPercent;

  const abilityBarColor =
    effectiveAbilityStatus === 'ACTIVE'
      ? abilityTheme.barActive
      : effectiveAbilityStatus === 'READY'
        ? abilityTheme.barReady
        : 'bg-slate-500';

  const abilityCardBorder =
    effectiveAbilityStatus === 'ACTIVE' || effectiveAbilityStatus === 'READY'
      ? abilityTheme.borderReady
      : 'border-slate-800/80';

  const parryUi = getParryUi(
    parry.status,
    parry.cooldownRemainingMs,
    parry.windowRemainingMs
  );
  const parryBarPercent =
    parry.status === 'WINDOW_ACTIVE'
      ? Math.round(
          (parry.windowRemainingMs / Math.max(1, parry.perfectWindowMs)) * 100
        )
      : parry.cooldownProgressPercent;

  const heatUi = getHeatUi(weaponHeat.status);
  const { inputDevice } = telemetry;

  const isAnyOverlayModalOpen =
    isInMainMenu ||
    showReturnToMainMenuConfirm ||
    telemetry.isDefeated ||
    isEvolutionModalVisible ||
    economy.activeStationModal !== null ||
    onlineExtras.activeStationTerminal !== null ||
    showArchitecturePanel ||
    showMobileMenu ||
    showControlsGuide ||
    showHudEditor ||
    showOnlineModal;

  const isTouchControlsWanted =
    !isInMainMenu &&
    (touchControlsMode === 'ON'
      ? true
      : touchControlsMode === 'OFF'
        ? false
        : isTouchDevice &&
          !(
            inputDevice.connected &&
            inputDevice.activeInputMode === 'GAMEPAD'
          ));

  const isTouchControlsVisible =
    isTouchControlsWanted && !isAnyOverlayModalOpen;

  const activeHudProfile: HudLayoutProfileKey =
    touchControlsMode === 'ON' || isTouchDevice || isCompactViewport
      ? 'MOBILE'
      : 'DESKTOP';
  const hudLayout = useHudLayout(activeHudProfile);
  const combatStatusHudLayout = hudLayout.elements.combatStatusHud;
  const minimapHudLayout = hudLayout.elements.minimapHud;

  const cycleTouchControlsMode = () => {
    setTouchControlsMode((prev) =>
      prev === 'AUTO' ? 'ON' : prev === 'ON' ? 'OFF' : 'AUTO'
    );
  };

  return (
    <div
      className="relative w-screen h-dvh overflow-hidden bg-[#040d10] text-slate-100 select-none"
      style={getSciFiButtonCssVars() as unknown as React.CSSProperties}
    >
      {/* Contenedor del motor Phaser */}
      <div
        ref={gameContainerRef}
        className="w-full h-full"
        aria-label="Lienzo interactivo de Geometric Arena"
      />

      {/* Menú Principal al abrir la aplicación (no inicia partida hasta elegir modo) */}
      {isInMainMenu && (
        <MainMenuScreen
          onSelectSurvival={() => void handleSelectSurvivalFromMainMenu()}
          onSelectOnlineCoop={handleSelectOnlineCoopFromMainMenu}
          onSelectOnlinePvp={() => void handleSelectOnlinePvpFromMainMenu()}
          onSelectPvpCpuTraining={handleOpenPvpCpuModalFromMainMenu}
          onSelectMedievalArena={() => void handleSelectMedievalArenaFromMainMenu()}
          onSelectMedievalTraining={handleOpenMedievalTrainingModal}
          onOpenFrontierOffline={() => setShowFrontierOfflineModal(true)}
          isAudioMuted={isAudioMuted}
          onToggleAudioMute={handleToggleAudioMute}
          onOpenControlsGuide={() => setShowControlsGuide(true)}
          isTouchDevice={isTouchDevice}
          devicePlatformLabel={deviceProfile.platformLabel}
          isGamepadConnected={inputDevice.connected}
          accountSnapshot={accountSnapshot}
          onOpenAccountModal={() => setShowAccountModal(true)}
          onLogout={() => void accountClient.logout()}
          onOpenMenuShop={() => {
            setMenuShopInitialTab('SKIN');
            setShowMenuShopModal(true);
          }}
          onOpenCustomization={() => {
            setMenuShopInitialTab('SKIN');
            setShowMenuShopModal(true);
          }}
          onOpenRanking={() => setShowRankingModal(true)}
          onOpenProfile={() => {
            setProfileInitialTab('PILOT');
            setProfileInitialAchievementFilter('ALL');
            setShowProfileModal(true);
          }}
          onOpenAchievements={() => {
            setProfileInitialTab('PILOT');
            setProfileInitialAchievementFilter('SUPERVIVENCIA');
            setShowProfileModal(true);
          }}
        />
      )}

      {/* HUD de Supervivencia Renovada (Offline y Online Cooperativo) */}
      {!isInMainMenu &&
        sessionMode === 'OFFLINE' &&
        telemetry.survival && (
          <SurvivalHudOverlay
            survival={telemetry.survival}
            isOnline={false}
            compact={isTouchDevice || deviceProfile.isShortLandscape}
          />
        )}
      {!isInMainMenu &&
        sessionMode === 'ONLINE_COOP' &&
        !onlineSession.stationLayoutActive &&
        onlineSession.phase === 'IN_GAME' &&
        onlineSession.survival && (
          <SurvivalHudOverlay
            survival={onlineSession.survival}
            isOnline
            compact={isTouchDevice || deviceProfile.isShortLandscape}
          />
        )}

      {/* Modo independiente ARENA MEDIEVAL 1 vs 1 (Gladiadores Online) */}
      {!isInMainMenu && sessionMode === 'ONLINE_MEDIEVAL_PVP' && (
        <>
          <MedievalMatchOverlay
            snapshot={medievalSession}
            isTouchDevice={isTouchDevice}
            isShortLandscape={deviceProfile.isShortLandscape}
            isAudioMuted={isAudioMuted}
            onToggleAudioMuted={handleToggleAudioMute}
            onOpenHudEditor={() => setShowHudEditor(true)}
            onOpenSettings={() => setShowControlsGuide(true)}
            onPlayAgain={handleFindAnotherMedievalMatch}
            onOpenGladiatorProfile={() =>
              void handleOpenGladiatorProfileFromMedieval()
            }
            onOpenMedievalShop={() => void handleOpenMedievalShopFromMatch()}
            onUpdatePrepLoadout={(patch) =>
              medievalPvpClientService.updatePrepLoadout(patch)
            }
            onSetPrepReady={(ready) =>
              medievalPvpClientService.setPrepReady(ready)
            }
            onLeaveMatch={() => void handleLeaveMedievalToMainMenu()}
            combatNotice={medievalCombatNotice}
          />
          <MobileMedievalTouchControls
            visible={
              isTouchControlsVisible && medievalSession.phase === 'IN_GAME'
            }
            localGladiator={
              medievalSession.gladiators.find(
                (g) => g.sessionId === medievalSession.localSessionId
              ) ?? null
            }
            isShortLandscape={deviceProfile.isShortLandscape}
            isVeryNarrow={deviceProfile.isVeryNarrow}
            onMoveChange={handleMedievalTouchMove}
            onAimChange={handleMedievalTouchAimAndAttack}
            onQuickAttack={handleMedievalTouchAttack}
            onNormalPressStart={handleMedievalTouchNormalStart}
            onNormalPressEnd={handleMedievalTouchNormalEnd}
            onNormalPressCancel={handleMedievalTouchNormalCancel}
            onDodge={handleMedievalTouchDodge}
            onBlockChange={handleMedievalTouchBlock}
          />
        </>
      )}

      {/* Modo independiente ENTRENAMIENTO MEDIEVAL (Local: Libre, vs CPU y CPU vs CPU) */}
      {!isInMainMenu && sessionMode === 'MEDIEVAL_TRAINING' && (
        <>
          <MedievalMatchOverlay
            snapshot={medievalTrainingSession}
            isTouchDevice={isTouchDevice}
            isShortLandscape={deviceProfile.isShortLandscape}
            isAudioMuted={isAudioMuted}
            isTrainingPaused={isMedievalTrainingPaused}
            freePracticeDummyBehavior={medievalTrainingDummyMode}
            onToggleAudioMuted={handleToggleAudioMute}
            onOpenHudEditor={() => setShowHudEditor(true)}
            onOpenSettings={() => setShowControlsGuide(true)}
            onPlayAgain={handleRestartMedievalTraining}
            onOpenGladiatorProfile={() => {
              handleLeaveMedievalTrainingToMainMenu();
              setProfileInitialTab('GLADIATOR');
              setShowProfileModal(true);
            }}
            onLeaveMatch={handleLeaveMedievalTrainingToMainMenu}
            onOpenTrainingSetup={() => {
              medievalTrainingController.setPaused(true);
              setIsMedievalTrainingPaused(true);
              setShowMedievalTrainingModal(true);
            }}
            onToggleTrainingPause={handleToggleMedievalTrainingPause}
            onSwitchTrainingWeapon={handleSwitchMedievalTrainingWeapon}
            onChangeDummyBehavior={handleChangeMedievalTrainingDummy}
            onFinishFreePractice={handleFinishMedievalFreePractice}
            combatNotice={medievalCombatNotice}
          />
          <MobileMedievalTouchControls
            visible={
              isTouchControlsVisible &&
              medievalTrainingSession.phase === 'IN_GAME' &&
              medievalTrainingSession.trainingSubMode !== 'CPU_VS_CPU'
            }
            localGladiator={
              medievalTrainingSession.gladiators.find(
                (g) => g.sessionId === medievalTrainingSession.localSessionId
              ) ?? null
            }
            isShortLandscape={deviceProfile.isShortLandscape}
            isVeryNarrow={deviceProfile.isVeryNarrow}
            onMoveChange={handleMedievalTouchMove}
            onAimChange={handleMedievalTouchAimAndAttack}
            onQuickAttack={handleMedievalTouchAttack}
            onNormalPressStart={handleMedievalTouchNormalStart}
            onNormalPressEnd={handleMedievalTouchNormalEnd}
            onNormalPressCancel={handleMedievalTouchNormalCancel}
            onDodge={handleMedievalTouchDodge}
            onBlockChange={handleMedievalTouchBlock}
          />
        </>
      )}

      {/* Modo independiente ONLINE PVP 1 vs 1 (Competitivo) */}
      {!isInMainMenu && sessionMode === 'ONLINE_PVP' && (
        <>
          <PvpMatchOverlay
            pvpSession={pvpSession}
            matchMode="ONLINE_COMPETITIVE"
            accountSnapshot={accountSnapshot}
            isAudioMuted={isAudioMuted}
            isTouchControlsVisible={
              isTouchControlsVisible && pvpSession.phase === 'IN_GAME'
            }
            isCompactViewport={isCompactViewport}
            onToggleAudioMute={handleToggleAudioMute}
            onFindAnotherMatch={handleFindAnotherPvpMatch}
            onSelectAmmo={(ammoType) => pvpClientService.selectAmmo(ammoType)}
            onBuyShopItem={(itemId) => pvpClientService.buyShopItem(itemId)}
            onSetPauseReady={(ready) => pvpClientService.setPauseReady(ready)}
            onUpdatePrepLoadout={(patch) =>
              pvpClientService.updatePrepLoadout(patch)
            }
            onSetPrepReady={(ready) => pvpClientService.setPrepReady(ready)}
            onLeaveToMainMenu={() => void handleLeavePvpToMainMenu()}
            onOpenAccountModal={() => setShowAccountModal(true)}
            onOpenHudEditor={() => setShowHudEditor(true)}
          />
          <MobilePvpTouchControls
            visible={isTouchControlsVisible && pvpSession.phase === 'IN_GAME'}
            localPlayer={
              pvpSession.players.find(
                (p) => p.sessionId === pvpSession.localSessionId
              ) ??
              pvpSession.players[0] ??
              null
            }
            allowAutoTargetLock={false}
            isShortLandscape={deviceProfile.isShortLandscape}
            isVeryNarrow={deviceProfile.isVeryNarrow}
            onMoveChange={handlePvpTouchMove}
            onAimChange={handlePvpTouchAim}
            onTriggerAction={handlePvpTouchAction}
          />
        </>
      )}

      {/* Modo independiente ENTRENAMIENTO CPU 1 vs 1 (Local, sin recompensas) */}
      {!isInMainMenu && sessionMode === 'PVP_CPU_TRAINING' && (
        <>
          <PvpMatchOverlay
            pvpSession={pvpTrainingSession}
            matchMode="CPU_TRAINING"
            cpuDifficulty={pvpTrainingSession.cpuDifficulty}
            accountSnapshot={accountSnapshot}
            isAudioMuted={isAudioMuted}
            isTouchControlsVisible={
              isTouchControlsVisible && pvpTrainingSession.phase === 'IN_GAME'
            }
            isCompactViewport={isCompactViewport}
            onToggleAudioMute={handleToggleAudioMute}
            onFindAnotherMatch={handleRestartPvpCpuTraining}
            onSwitchCpuDifficulty={handleSwitchPvpCpuDifficulty}
            onSelectAmmo={(ammoType) =>
              localPvpTrainingService.selectAmmo(ammoType)
            }
            onBuyShopItem={(itemId) =>
              localPvpTrainingService.buyShopItem(itemId)
            }
            onSetPauseReady={(ready) =>
              localPvpTrainingService.setPauseReady(ready)
            }
            onLeaveToMainMenu={handleLeavePvpCpuToMainMenu}
            onOpenAccountModal={() => setShowAccountModal(true)}
            onOpenHudEditor={() => setShowHudEditor(true)}
          />
          <MobilePvpTouchControls
            visible={
              isTouchControlsVisible && pvpTrainingSession.phase === 'IN_GAME'
            }
            localPlayer={
              pvpTrainingSession.players.find(
                (p) => p.sessionId === pvpTrainingSession.localSessionId
              ) ??
              pvpTrainingSession.players[0] ??
              null
            }
            allowAutoTargetLock={true}
            lockedTargetInfo={mobileLockedTarget}
            isShortLandscape={deviceProfile.isShortLandscape}
            isVeryNarrow={deviceProfile.isVeryNarrow}
            onMoveChange={handlePvpTouchMove}
            onAimChange={handlePvpTouchAim}
            onTriggerAction={handlePvpTouchAction}
          />
        </>
      )}

      {!isInMainMenu &&
        sessionMode !== 'ONLINE_PVP' &&
        sessionMode !== 'PVP_CPU_TRAINING' &&
        sessionMode !== 'ONLINE_MEDIEVAL_PVP' &&
        sessionMode !== 'MEDIEVAL_TRAINING' && (
        <>
          {/* Barra Superior sci-fi unificada para OFFLINE y ONLINE_COOP */}
          <header className="pointer-events-auto fixed top-0 left-0 right-0 z-20 flex items-center justify-between gap-1.5 sm:gap-4 px-2 sm:px-4 py-1.5 sm:py-2 bg-[#041114]/92 backdrop-blur-md border-b border-teal-500/35 shadow-[0_6px_22px_rgba(0,0,0,0.45)]">
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0 shrink">
          <span className="inline-flex items-center gap-1.5 text-xs sm:text-base font-bold tracking-tight text-teal-50 whitespace-nowrap shrink-0">
            <UiIcon name="TARGET" size={16} className="hidden sm:inline-block" />
            <span className="sm:hidden">G.A.</span>
            <span className="hidden sm:inline">Geometric Arena</span>
          </span>
          {!isLocalOfflineStation && (
            <button
              type="button"
              onClick={() => setShowAccountModal(true)}
              className={`hidden md:inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[10px] font-mono-tabular transition-colors cursor-pointer shrink-0 ${
                accountSnapshot.isAuthenticated
                  ? 'bg-emerald-950/75 border-emerald-400/50 text-emerald-200 hover:bg-emerald-900/60'
                  : 'bg-[#05181c]/90 border-teal-500/35 text-teal-200/80 hover:border-amber-300/60'
              }`}
              title={
                accountSnapshot.isAuthenticated && accountSnapshot.account
                  ? `Cuenta @${accountSnapshot.account.username} · ${
                      accountSnapshot.syncState === 'SAVED'
                        ? 'Guardado en Firestore'
                        : accountSnapshot.syncState === 'SYNCING'
                          ? 'Sincronizando...'
                          : 'Sesión activa'
                    }`
                  : 'Jugando como Invitado · Pulsa para iniciar sesión o crear cuenta'
              }
            >
              <span>
                {accountSnapshot.isAuthenticated && accountSnapshot.account
                  ? `@${accountSnapshot.account.username}`
                  : 'Invitado'}
              </span>
              {accountSnapshot.isAuthenticated && (
                <span className="text-[9px] opacity-80">
                  ·{' '}
                  {accountSnapshot.syncState === 'SYNCING'
                    ? 'Guardando'
                    : accountSnapshot.firestoreConfigured
                      ? 'Cloud'
                      : 'Sesión'}
                </span>
              )}
            </button>
          )}
          {isLocalOfflineStation && (
            <span
              data-testid="hud-offline-local-badge"
              className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded bg-emerald-950/90 border border-emerald-400/60 text-[10px] font-mono-tabular font-bold text-emerald-200 shrink-0"
              title="Modo OFFLINE local · Sin conexión a servidor · Guardado automático en este dispositivo"
            >
              <ShieldCheck className="w-3 h-3 text-emerald-300 shrink-0" />
              <span className="sm:hidden">OFF</span>
              <span className="hidden sm:inline">OFFLINE · LOCAL</span>
            </span>
          )}
          {sessionMode === 'ONLINE_COOP' && !isLocalOfflineStation && (
            <>
              <button
                type="button"
                onClick={handleCopyOnlineRoomCode}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-cyan-950/90 border border-cyan-400/50 text-[10px] font-mono-tabular font-bold text-cyan-200 hover:bg-cyan-900/75 transition-colors cursor-pointer shrink-0"
                title="Copiar código de la sala cooperativa"
              >
                <Wifi className="w-3 h-3 text-emerald-300" />
                <span>{onlineExtras.roomCode || onlineSession.roomCode || '------'}</span>
                {copiedRoomCode ? (
                  <Check className="w-3 h-3 text-emerald-300" />
                ) : (
                  <Copy className="w-3 h-3 text-cyan-300/80" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setShowOnlineSquadPanel((prev) => !prev)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#05181c]/95 border border-teal-500/40 text-[10px] font-mono-tabular text-teal-100 hover:border-teal-300/70 transition-colors cursor-pointer shrink-0"
                title="Ver escuadrón aliado conectado"
              >
                <Users className="w-3 h-3 text-cyan-300" />
                <span>
                  {onlineExtras.playerCount || onlineSession.players.length}/
                  {onlineExtras.maxPlayers || onlineSession.maxPlayers}
                </span>
              </button>
            </>
          )}
          {isOnlineStationActive && (
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-cyan-950/85 border border-cyan-400/50 text-[10px] font-mono-tabular text-cyan-100 whitespace-nowrap shrink-0">
              <span
                className={`px-1 rounded text-[9px] font-bold ${
                  isOnlinePilotMode
                    ? 'bg-emerald-500/25 text-emerald-200'
                    : 'bg-sky-500/25 text-sky-200'
                }`}
              >
                {isOnlinePilotMode ? 'PILOTO' : 'NAVE'}
              </span>
              <span className="text-amber-300 font-bold">
                {onlineExtras.assignedBayCode}
              </span>
              <span className="text-cyan-200/85">
                {onlineExtras.currentSpaceLabel}
              </span>
            </span>
          )}
          {!isOnlineStationActive && telemetry.safeZone.playerInside && (
            <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-teal-950/85 border border-teal-400/45 text-[10px] font-mono-tabular text-teal-200 whitespace-nowrap shrink-0">
              <UiIcon name="SHIELD" size={12} />
              <span>Zona Segura</span>
            </span>
          )}
          {inputDevice.connected && (
            <button
              type="button"
              onClick={() => setShowControlsGuide((prev) => !prev)}
              className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded bg-emerald-950/85 border border-emerald-400/50 text-[10px] font-mono-tabular text-emerald-200 hover:bg-emerald-900/70 transition-colors cursor-pointer shrink-0"
              title={`Mando conectado: ${inputDevice.id ?? 'Gamepad'} · Abrir Ajustes`}
            >
              <UiIcon name="GAMEPAD_CHAT" size={12} />
              <span className="hidden sm:inline">Mando</span>
            </button>
          )}
        </div>

        <nav className="hidden md:flex items-center gap-3 text-xs font-medium text-teal-100/80 shrink-0">
          <button
            type="button"
            onClick={() => setShowControlsGuide((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              evolution.hasAvailableEvolution
                ? 'text-amber-300 hover:text-amber-200 font-bold'
                : inputDevice.connected
                  ? 'text-emerald-300 hover:text-emerald-200'
                  : 'hover:text-teal-300'
            }`}
            title="Abrir ajustes de cámara, mapa, HUD, evoluciones y controles"
          >
            <GreenBadgeIcon
              name="OPTIONS"
              tone={evolution.hasAvailableEvolution ? 'amber' : 'emerald'}
              size={16}
            />
            <span>Ajustes</span>
          </button>
          {sessionMode === 'OFFLINE' && (
            <>
              <button
                type="button"
                onClick={() => setShowArchitecturePanel((prev) => !prev)}
                className="hover:text-teal-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {showArchitecturePanel ? 'Ocultar Pruebas' : 'Pruebas'}
              </button>
              <button
                type="button"
                onClick={() => {
                  onlineRoomService.clearFeedback();
                  setShowOnlineModal(true);
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-cyan-400/50 bg-cyan-950/60 text-cyan-200 hover:bg-cyan-900/70 hover:text-cyan-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer font-semibold"
                title="Crear o unirse a una sala cooperativa online"
              >
                <Wifi className="w-3.5 h-3.5" />
                <span>Online Coop</span>
              </button>
            </>
          )}
        </nav>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Contadores visibles y discretos de Recursos (Módulos y Piezas) */}
          <div className="flex items-center gap-1.5 sm:gap-2 px-2 sm:px-2.5 py-1 rounded-lg bg-[#05181c]/95 border border-teal-500/35 text-[11px] sm:text-xs font-mono-tabular">
            <span
              className="inline-flex items-center gap-1 text-teal-200 font-semibold"
              title="Módulos obtenidos de Enemigos y Jefes"
            >
              <UiIcon name="MODULES" size={14} />
              <span>{economy.modules}</span>
              <span className="hidden sm:inline text-[10px] text-teal-300/65 font-sans">
                Mód.
              </span>
            </span>
            <span className="text-teal-800" aria-hidden="true">
              |
            </span>
            <span
              className="inline-flex items-center gap-1 text-amber-300 font-semibold"
              title="Piezas obtenidas de Polígonos y Jefes"
            >
              <UiIcon
                name="PARTS"
                size={14}
                filter="hue-rotate(-130deg) saturate(1.6) brightness(1.1)"
              />
              <span>{economy.parts}</span>
              <span className="hidden sm:inline text-[10px] text-teal-300/65 font-sans">
                Pzs.
              </span>
            </span>
          </div>

          {/* Botón real de Sonido Activo / Silenciado */}
          <button
            type="button"
            onClick={handleToggleAudioMute}
            aria-label={isAudioMuted ? 'Activar música' : 'Silenciar música'}
            title={
              isAudioMuted
                ? 'Activar música (efectos de sonido siempre activos)'
                : 'Silenciar solo la música (mantiene efectos de sonido)'
            }
            className={`p-1 rounded-lg border transition-all hover:scale-105 cursor-pointer ${
              isAudioMuted
                ? 'bg-rose-950/65 border-rose-500/45'
                : 'bg-[#05181c]/95 border-emerald-400/40 hover:border-emerald-300/80'
            }`}
          >
            <GreenBadgeIcon
              name={isAudioMuted ? 'MUSIC_OFF' : 'MUSIC_ON'}
              tone={isAudioMuted ? 'rose' : 'emerald'}
              size={20}
            />
          </button>

          {/* Botones rápidos en móviles: Árbol de Evoluciones, HUD, Mapa y Menú plegable */}
          <div className="flex md:hidden items-center gap-1">
            <button
              type="button"
              onClick={handleToggleEvolutionTree}
              disabled={telemetry.isDefeated}
              aria-label="Abrir Árbol de Evoluciones"
              className={`p-1.5 rounded-lg border transition-colors cursor-pointer disabled:opacity-40 ${
                showEvolutionTree
                  ? 'bg-teal-500/25 border-teal-300'
                  : evolution.hasAvailableEvolution
                    ? 'bg-amber-950/85 border-amber-400'
                    : 'bg-[#05181c]/95 border-teal-500/35'
              }`}
            >
              <UiIcon
                name="TREE"
                size={14}
                filter={
                  evolution.hasAvailableEvolution
                    ? 'hue-rotate(-128deg) saturate(1.8) brightness(1.15)'
                    : undefined
                }
              />
            </button>
            <button
              type="button"
              onClick={() => setShowCombatHud((prev) => !prev)}
              aria-label="Mostrar u ocultar HUD"
              className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                showCombatHud
                  ? 'bg-[#05181c]/95 border-teal-400/55 text-teal-200'
                  : 'bg-[#041013]/85 border-teal-900 text-slate-400'
              }`}
            >
              {showCombatHud ? (
                <Eye className="w-3.5 h-3.5" />
              ) : (
                <EyeOff className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setShowMinimap((prev) => !prev)}
              aria-label="Mostrar u ocultar Minimapa"
              className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                showMinimap
                  ? 'bg-[#05181c]/95 border-teal-400/55'
                  : 'bg-[#041013]/85 border-teal-900 opacity-60'
              }`}
            >
              <UiIcon name="PIN" size={14} />
            </button>
            <button
              type="button"
              onClick={() => setShowMobileMenu((prev) => !prev)}
              aria-label="Abrir menú rápido"
              className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                showMobileMenu
                  ? 'bg-teal-500/25 border-teal-300'
                  : 'bg-[#05181c]/95 border-teal-500/40'
              }`}
            >
              <UiIcon name={showMobileMenu ? 'CLOSE' : 'MENU'} size={15} />
            </button>
          </div>

          {/* Botones directos con sprites Button_Normal/Hover/Active en escritorio */}
          <SciFiButton
            size="sm"
            onClick={handleRecenter}
            disabled={telemetry.isDefeated || evolution.isPausedForEvolution}
            className="hidden md:inline-flex"
            title={
              sessionMode === 'ONLINE_COOP'
                ? 'Centrar cámara sobre tu tanque'
                : 'Volver a la Zona Segura'
            }
          >
            <UiIcon name="HOME" size={13} />
            <span>{sessionMode === 'ONLINE_COOP' ? 'Centrar' : 'Zona Segura'}</span>
          </SciFiButton>

          {sessionMode === 'ONLINE_COOP' ? (
            <SciFiButton
              size="sm"
              tone="rose"
              onClick={handleRequestReturnToMainMenu}
              className="hidden md:inline-flex"
              title="Salir de la sala cooperativa o volver al Menú Principal"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Menú / Salir</span>
            </SciFiButton>
          ) : (
            <>
              <SciFiButton
                size="sm"
                tone="amber"
                onClick={handleRestartMatch}
                className="hidden md:inline-flex"
                title="Iniciar una partida nueva (reinicia recursos, nivel y estaciones)"
              >
                <UiIcon name="RESTART" size={13} />
                <span>Nueva Partida</span>
              </SciFiButton>
              <SciFiButton
                size="sm"
                tone="rose"
                onClick={handleRequestReturnToMainMenu}
                className="hidden md:inline-flex"
                title="Volver al Menú Principal (pide confirmación)"
              >
                <UiIcon name="EXIT" size={13} />
                <span>Menú</span>
              </SciFiButton>
            </>
          )}
        </div>
      </header>

      {/* Popover compacto del Escuadrón Aliado en modo ONLINE_COOP */}
      {sessionMode === 'ONLINE_COOP' &&
        !isLocalOfflineStation &&
        showOnlineSquadPanel && (
        <SciFiPanel
          variant="hud"
          className="pointer-events-auto fixed top-12 left-3 z-30 w-64 max-h-72 overflow-y-auto p-3 space-y-2 text-xs"
        >
          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-teal-500/25">
            <div className="space-y-1">
              <span className="font-bold text-cyan-200 inline-flex items-center gap-1.5">
                <GreenBadgeIcon name="DISCORD" tone="cyan" size={18} />
                <span>
                  Escuadrón ({onlineExtras.playerCount}/{onlineExtras.maxPlayers})
                </span>
              </span>
              <div>
                <TacticalPips
                  filled={onlineExtras.playerCount}
                  total={onlineExtras.maxPlayers}
                  variant="dots"
                  tone="cyan"
                  size={8}
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowOnlineSquadPanel(false)}
              className="p-0.5 text-teal-300/75 hover:text-teal-100 cursor-pointer"
              aria-label="Cerrar lista de escuadrón"
            >
              <GreenBadgeIcon name="CLOSE" tone="slate" size={18} />
            </button>
          </div>
          <ul className="space-y-1.5">
            {onlineExtras.players.map((p) => (
              <li
                key={p.sessionId}
                className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-[#051518]/90 border border-teal-500/25"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: p.colorHex }}
                  />
                  <span className="truncate font-semibold text-teal-50">
                    {p.isHost ? '★ ' : ''}
                    {p.name}
                    {p.isLocal ? ' (Tú)' : ''}
                  </span>
                </div>
                <span className="font-mono-tabular text-[10px] text-teal-300 shrink-0">
                  Nv.{p.level} · {p.isDefeated ? 'Respawn' : `${p.currentHp}/${p.maxHp}`}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-[10px] text-teal-200/65">
            PvE Cooperativo · Sin fuego amigo · Reaparición 5s en Zona Segura
          </p>
        </SciFiPanel>
      )}

      {/* Menú desplegable compacto para móviles con marco Card_X3 y CheckBox sprites */}
      {showMobileMenu && (
        <SciFiPanel
          variant="hud"
          className="pointer-events-auto fixed top-11 right-1.5 z-30 w-[min(17.5rem,calc(100vw-0.75rem))] max-h-[calc(100dvh-3.25rem)] overflow-y-auto touch-scroll-y scifi-scroll p-3 space-y-2 text-xs"
        >
          <div className="flex items-center justify-between pb-1.5 border-b border-teal-500/25">
            <span className="font-semibold text-teal-50 inline-flex items-center gap-1.5">
              <UiIcon name="MENU" size={14} />
              <span>Menú Rápido</span>
            </span>
            <button
              type="button"
              onClick={() => setShowMobileMenu(false)}
              className="p-1 hover:opacity-80 cursor-pointer"
              aria-label="Cerrar menú rápido"
            >
              <UiIcon name="CLOSE" size={14} />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <SciFiButton
              size="sm"
              onClick={() => {
                handleRecenter();
                setShowMobileMenu(false);
              }}
              disabled={telemetry.isDefeated || evolution.isPausedForEvolution}
            >
              <UiIcon name="HOME" size={12} />
              <span>{sessionMode === 'ONLINE_COOP' ? 'Centrar' : 'Zona Segura'}</span>
            </SciFiButton>
            {sessionMode === 'ONLINE_COOP' ? (
              <SciFiButton
                size="sm"
                tone="rose"
                onClick={handleRequestReturnToMainMenu}
              >
                <LogOut className="w-3 h-3" />
                <span>Menú / Salir</span>
              </SciFiButton>
            ) : (
              <SciFiButton
                size="sm"
                tone="amber"
                onClick={() => {
                  handleRestartMatch();
                  setShowMobileMenu(false);
                }}
              >
                <UiIcon name="RESTART" size={12} />
                <span>Reiniciar</span>
              </SciFiButton>
            )}
          </div>

          {isLocalOfflineStation ? (
            <div className="grid grid-cols-2 gap-1.5">
              <SciFiButton
                size="sm"
                tone="amber"
                onClick={() => void handleResetOfflineAegisProgress()}
              >
                <UiIcon name="RESTART" size={12} />
                <span>Reiniciar Offline</span>
              </SciFiButton>
              <SciFiButton
                size="sm"
                tone="rose"
                onClick={handleRequestReturnToMainMenu}
              >
                <UiIcon name="EXIT" size={12} />
                <span>Menú Principal</span>
              </SciFiButton>
            </div>
          ) : sessionMode === 'ONLINE_COOP' ? (
            <SciFiButton
              size="sm"
              tone="mint"
              onClick={() => {
                void handleCopyOnlineRoomCode();
              }}
              className="w-full"
            >
              {copiedRoomCode ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>
                {copiedRoomCode
                  ? 'Código copiado'
                  : `Código Sala: ${onlineExtras.roomCode || onlineSession.roomCode}`}
              </span>
            </SciFiButton>
          ) : (
            <div className="grid grid-cols-2 gap-1.5">
              <SciFiButton
                size="sm"
                tone="mint"
                onClick={() => {
                  onlineRoomService.clearFeedback();
                  setShowMobileMenu(false);
                  setShowOnlineModal(true);
                }}
              >
                <Wifi className="w-3.5 h-3.5" />
                <span>Online Coop</span>
              </SciFiButton>
              <SciFiButton
                size="sm"
                tone="rose"
                onClick={handleRequestReturnToMainMenu}
              >
                <UiIcon name="EXIT" size={12} />
                <span>Menú Principal</span>
              </SciFiButton>
            </div>
          )}

          <SciFiButton
            size="sm"
            tone={evolution.hasAvailableEvolution ? 'amber' : 'mint'}
            onClick={() => {
              handleToggleEvolutionTree();
              setShowMobileMenu(false);
            }}
            disabled={telemetry.isDefeated}
            className="w-full"
          >
            <UiIcon name="TREE" size={14} />
            <span>
              {evolution.hasAvailableEvolution
                ? 'Evolución Disponible'
                : 'Árbol de Evoluciones'}
            </span>
          </SciFiButton>

          <div className="grid grid-cols-2 gap-1.5">
            <SciFiButton size="sm" onClick={handleZoomOut}>
              <UiIcon name="MINUS" size={12} />
              <span>Alejar</span>
            </SciFiButton>
            <SciFiButton size="sm" onClick={handleZoomIn}>
              <UiIcon name="PLUS" size={12} />
              <span>Acercar</span>
            </SciFiButton>
          </div>

          {/* Interruptores deslizantes tácticos (Switch_2Green + Switch_2_BtnGreen) */}
          <div className="space-y-1.5 pt-1 border-t border-teal-500/20">
            <SciFiSwitch
              checked={showCombatHud}
              onChange={() => setShowCombatHud((prev) => !prev)}
              label="HUD de Combate"
              description="Vida, nivel y habilidades"
            />
            <SciFiSwitch
              checked={showMinimap}
              onChange={() => setShowMinimap((prev) => !prev)}
              label="Minimapa Táctico"
              description="Radar en esquina superior"
            />
            <SciFiSwitch
              checked={!isAudioMuted}
              onChange={handleToggleAudioMute}
              label="Música Activa"
              description="Silencia solo música (efectos activos)"
            />
          </div>

          <button
            type="button"
            onClick={cycleTouchControlsMode}
            className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-[#051518]/90 border border-teal-500/30 text-teal-50 cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5">
              <Smartphone className="w-3.5 h-3.5 text-teal-300" />
              <span>Controles Táctiles</span>
            </span>
            <span className="font-mono-tabular font-bold text-teal-300">
              {touchControlsMode === 'AUTO'
                ? 'Auto'
                : touchControlsMode === 'ON'
                  ? 'Activos'
                  : 'Ocultos'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowMobileMenu(false);
              setShowHudEditor(true);
            }}
            className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-amber-950/55 border border-amber-400/55 text-amber-100 cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Sliders className="w-3.5 h-3.5 text-amber-300" />
              <span>Editar HUD</span>
            </span>
            <span className="font-mono-tabular text-[10px] text-amber-200">
              Personalizar
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowControlsGuide(true);
              setShowMobileMenu(false);
            }}
            className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-[#051518]/90 border border-teal-500/30 text-teal-50 cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5">
              <UiIcon name="GAMEPAD_CHAT" size={14} />
              <span>Ajustes y Controles</span>
            </span>
            <span
              className={`font-mono-tabular text-[10px] ${
                inputDevice.connected ? 'text-emerald-300' : 'text-teal-200/60'
              }`}
            >
              {inputDevice.connected ? 'Conectado' : 'Abrir'}
            </span>
          </button>

          {sessionMode === 'OFFLINE' && (
            <button
              type="button"
              onClick={() => {
                setShowArchitecturePanel((prev) => !prev);
                setShowMobileMenu(false);
              }}
              className="w-full text-left px-3 py-2 rounded-lg bg-[#041013]/85 border border-teal-900/80 text-teal-200/70 cursor-pointer"
            >
              {showArchitecturePanel
                ? 'Ocultar Arquitectura y Pruebas'
                : 'Arquitectura y Pruebas'}
            </button>
          )}
        </SciFiPanel>
      )}

      {/* HUD Superior Central: Barra del Jefe y avisos discretos transitorios (sin ventanas permanentes) */}
      {!telemetry.isDefeated && !isEvolutionModalVisible && (
        <div className="pointer-events-none fixed top-11 sm:top-12 left-1/2 -translate-x-1/2 z-20 w-full max-w-[calc(100vw-1rem)] sm:max-w-xl px-1 sm:px-4 flex flex-col items-center gap-1 sm:gap-1.5">
          {/* Notificación discreta de Evolución Manual Disponible (solo modo Nave) */}
          {!isOnlinePilotMode && evolution.hasAvailableEvolution && (
            <SciFiButton
              size="sm"
              tone="amber"
              onClick={handleToggleEvolutionTree}
              className="pointer-events-auto shadow-xl"
              title="Abrir Árbol de Evoluciones (Tecla T)"
            >
              <UiIcon
                name="TREE"
                size={14}
                filter="hue-rotate(-128deg) saturate(1.8) brightness(1.15)"
              />
              <span className="text-[11px] font-mono-tabular font-bold tracking-wide text-amber-100">
                EVOLUCIÓN DISPONIBLE ·{' '}
                {inputDevice.activeInputMode === 'GAMEPAD'
                  ? 'Pulsa [L3]'
                  : isTouchDevice
                    ? 'Toca para abrir'
                    : 'Pulsa [T]'}
              </span>
            </SciFiButton>
          )}

          {/* Barra de Vida Dedicada del Jefe Activo */}
          {activeBoss && (
            <SciFiPanel
              variant="hud"
              className={`w-full px-3 py-2 sm:px-4 sm:py-2.5 transition-colors ${
                activeBoss.isEnraged ? 'ring-1 ring-amber-400/75' : ''
              }`}
            >
              <div className="flex items-center justify-between gap-3 mb-1.5">
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src={BOSS_CREST_ICON_URL}
                    alt=""
                    aria-hidden="true"
                    referrerPolicy="no-referrer"
                    draggable={false}
                    className={`w-6 h-6 rounded-md border border-rose-400/70 object-cover shrink-0 ${
                      activeBoss.isEnraged ? 'animate-pulse' : ''
                    }`}
                  />
                  <span className="text-xs font-bold text-teal-50 truncate">
                    {activeBoss.displayName}
                  </span>
                  <span className="hidden sm:inline text-[11px] text-teal-200/70 truncate">
                    · {activeBoss.titleLabel}
                  </span>
                  {activeBoss.isEnraged && (
                    <span className="px-1.5 py-0.5 rounded bg-rose-600/90 border border-yellow-300/80 text-[10px] font-mono-tabular font-bold text-yellow-200 animate-pulse shrink-0">
                      ¡FURIA &lt;30%!
                    </span>
                  )}
                  {activeBoss.isDashing && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/90 text-[10px] font-mono-tabular font-bold text-slate-950 shrink-0">
                      DASH
                    </span>
                  )}
                </div>

                <span className="text-xs font-mono-tabular font-bold text-rose-300 shrink-0">
                  {activeBoss.currentHp} / {activeBoss.maxHp} HP (
                  {activeBoss.healthPercent}%)
                </span>
              </div>

              {/* Barra de salud del jefe segmentada con marca de umbral de Furia al 30% */}
              <SciFiBar
                percent={activeBoss.healthPercent}
                heightClass="h-3"
                fillClassName={
                  activeBoss.isEnraged
                    ? 'bg-gradient-to-r from-rose-600 via-orange-500 to-yellow-400'
                    : 'bg-gradient-to-r from-rose-600 to-amber-500'
                }
                segmented
                thresholdMarkerPercent={30}
              />

              <div className="mt-1 flex items-center justify-between gap-2 text-[10px] font-mono-tabular text-teal-100/80">
                <span className="truncate">
                  Familia:{' '}
                  <strong className="text-teal-50">
                    {ENEMY_ARCHETYPES[activeBoss.familyArchetypeId]?.displayName ??
                      activeBoss.familyArchetypeId}
                  </strong>
                  {activeBoss.isTelegraphing && activeBoss.activeAttackName && (
                    <span className="ml-2 text-amber-300 font-semibold">
                      · ⚠ Preparando: {activeBoss.activeAttackName}
                    </span>
                  )}
                  {!activeBoss.isTelegraphing &&
                    activeBoss.activeAttackName && (
                      <span className="ml-2 text-rose-300">
                        · {activeBoss.activeAttackName}
                      </span>
                    )}
                </span>

                {boss.queuedBossNames.length > 0 && (
                  <span className="text-amber-300 shrink-0">
                    En cola ({boss.queuedBossNames.length}):{' '}
                    {boss.queuedBossNames[0]}
                  </span>
                )}
              </div>
            </SciFiPanel>
          )}

          {/* Banner de Presentación / Advertencia / Furia / Victoria de Jefe */}
          {boss.bannerNotification && (
            <div
              className={`px-4 py-1.5 rounded-lg bg-[#041215]/95 border shadow-xl flex flex-col items-center text-center ${
                boss.bannerNotification.kind === 'BOSS_DEFEATED'
                  ? 'border-emerald-400/90'
                  : boss.bannerNotification.kind === 'FURY_TRIGGERED'
                    ? 'border-yellow-300/90'
                    : 'border-rose-500/90'
              }`}
            >
              <span
                className={`text-xs font-mono-tabular font-bold tracking-wide ${
                  boss.bannerNotification.kind === 'BOSS_DEFEATED'
                    ? 'text-emerald-300'
                    : boss.bannerNotification.kind === 'FURY_TRIGGERED'
                      ? 'text-yellow-200'
                      : 'text-rose-200'
                }`}
              >
                {boss.bannerNotification.bossName}
              </span>
              <span className="text-[11px] text-teal-100/80">
                {boss.bannerNotification.subtitle}
              </span>
              {boss.bannerNotification.rewardText && (
                <span className="text-[10px] font-mono-tabular text-emerald-300 mt-0.5">
                  {boss.bannerNotification.rewardText}
                </span>
              )}
            </div>
          )}

          {/* Indicación contextual de Embarque / Desembarque en Aegis-Hex */}
          {isOnlineStationActive &&
            onlineExtras.embarkPromptText &&
            !isTouchControlsVisible && (
              <SciFiButton
                size="sm"
                tone={isOnlinePilotMode ? 'mint' : 'amber'}
                disabled={!onlineExtras.canToggleEmbark}
                onClick={handleToggleEmbark}
                className="pointer-events-auto shadow-xl"
              >
                <UiIcon
                  name={isOnlinePilotMode ? 'STAR' : 'SHIELD'}
                  size={14}
                />
                <span className="text-[11px] font-mono-tabular font-bold tracking-wide">
                  {onlineExtras.embarkPromptText}
                  {onlineExtras.canToggleEmbark &&
                    inputDevice.activeInputMode === 'GAMEPAD' &&
                    ' · [LB]'}
                </span>
              </SciFiButton>
            )}

          {/* Feedback efímero del servidor sobre embarque / desembarque */}
          {isOnlineStationActive && onlineExtras.embarkFeedbackMessage && (
            <div
              className={`px-3 py-1 rounded-lg border text-[11px] font-mono-tabular font-semibold shadow-lg backdrop-blur-md ${
                onlineExtras.embarkFeedbackAccepted
                  ? 'bg-emerald-950/85 border-emerald-400/60 text-emerald-100'
                  : 'bg-amber-950/90 border-amber-400/60 text-amber-100'
              }`}
            >
              {onlineExtras.embarkFeedbackMessage}
            </div>
          )}

          {/* Banner táctico de Invasión y Emergencias de Aegis-Hex (Etapa 5.3) */}
          {isOnlineStationActive &&
            (onlineSession.invasion.phase !== 'STANDBY' ||
              onlineSession.invasion.sabotages.length > 0 ||
              onlineSession.invasion.damagedSystems.some(
                (d) => d.integrityPct < 100
              )) && (
              <div className="pointer-events-none px-3.5 py-2 rounded-xl bg-rose-950/88 border border-rose-400/75 shadow-2xl backdrop-blur-md max-w-xl w-full text-center space-y-1">
                <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] font-mono-tabular font-bold">
                  <span className="px-1.5 py-0.5 rounded bg-rose-500/35 border border-rose-300/60 text-rose-100">
                    {INVASION_PHASE_LABELS[onlineSession.invasion.phase]}
                  </span>
                  <span className="text-amber-200">
                    AMENAZA {onlineSession.invasion.threatLevel}%
                  </span>
                  {onlineSession.invasion.activeSectorLabel && (
                    <span className="text-teal-100">
                      · {onlineSession.invasion.activeSectorLabel}
                    </span>
                  )}
                  {onlineSession.invasion.invadersRemaining > 0 && (
                    <span className="text-rose-200">
                      · {onlineSession.invasion.invadersRemaining} Invasores
                    </span>
                  )}
                  {onlineSession.invasion.sabotages.length > 0 && (
                    <span className="text-yellow-200">
                      · {onlineSession.invasion.sabotages.length} Sabotaje(s)
                    </span>
                  )}
                  {onlineSession.invasion.phaseRemainingMs > 0 && (
                    <span className="text-cyan-200">
                      · {Math.ceil(onlineSession.invasion.phaseRemainingMs / 1000)}s
                    </span>
                  )}
                </div>
                {onlineSession.invasion.objectives.length > 0 && (
                  <div className="flex flex-wrap items-center justify-center gap-2 text-[10px] font-mono-tabular text-teal-100/90">
                    {onlineSession.invasion.objectives.slice(0, 2).map((obj) => (
                      <span
                        key={obj.id}
                        className={`px-2 py-0.5 rounded border ${
                          obj.completed
                            ? 'bg-emerald-950/70 border-emerald-400/60 text-emerald-200'
                            : 'bg-slate-950/70 border-cyan-400/45 text-cyan-100'
                        }`}
                      >
                        {obj.title}: {obj.progress}/{obj.target}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

          {/* (El rastreador de Misiones Aegis-Hex se ubica en la esquina superior derecha para mantener el centro despejado) */}

          {/* Indicación de interacción directa con dispositivo de sabotaje / brecha / sistema dañado */}
          {isOnlineStationActive &&
            onlineExtras.nearbyInvasionPrompt &&
            !onlineExtras.activeStationTerminal && (
              <div className="px-3 py-1.5 rounded-lg bg-amber-950/90 border border-yellow-400/75 text-yellow-100 text-[11px] font-mono-tabular font-bold shadow-xl backdrop-blur-md">
                {onlineExtras.nearbyInvasionPrompt}
              </div>
            )}

          {/* Indicación contextual de Terminal Interactiva de Aegis-Hex (Hangar / Taller) */}
          {isOnlineStationActive &&
            onlineExtras.nearbyStationTerminal &&
            !onlineExtras.activeStationTerminal &&
            !isTouchControlsVisible && (
              <SciFiButton
                size="sm"
                tone={
                  onlineExtras.nearbyStationTerminal === 'HANGAR_CONSOLE'
                    ? 'mint'
                    : 'amber'
                }
                onClick={handleOpenNearbyStation}
                className="pointer-events-auto shadow-xl"
              >
                <UiIcon
                  name={
                    onlineExtras.nearbyStationTerminal === 'HANGAR_CONSOLE'
                      ? 'SHIELD'
                      : 'SHOP'
                  }
                  size={14}
                />
                <span className="text-[11px] font-mono-tabular font-bold tracking-wide">
                  {onlineExtras.nearbyStationTerminalName} ·{' '}
                  {inputDevice.activeInputMode === 'GAMEPAD'
                    ? 'Pulsa [LB] para abrir'
                    : 'Pulsa [F] o Haz Clic'}
                </span>
              </SciFiButton>
            )}

          {/* Indicación discreta de proximidad cuando el jugador se acerca a una Estación en la Zona Segura */}
          {!isOnlineStationActive &&
            economy.nearbyStation &&
            !economy.activeStationModal &&
            !isTouchControlsVisible && (
              <SciFiButton
                size="sm"
                tone={
                  economy.nearbyStation === 'REPAIR_STATION' ||
                  economy.nearbyStation === 'MECA_CONSTRUCTOR'
                    ? 'mint'
                    : economy.nearbyStation === 'INVENTORY_STATION'
                      ? 'amber'
                      : 'violet'
                }
                onClick={handleOpenNearbyStation}
                className="pointer-events-auto shadow-xl"
              >
                <UiIcon
                  name={
                    economy.nearbyStation === 'REPAIR_STATION'
                      ? 'HEART'
                      : economy.nearbyStation === 'INVENTORY_STATION'
                        ? 'STAR'
                        : economy.nearbyStation === 'MECA_CONSTRUCTOR'
                          ? 'MODULES'
                          : 'SHOP'
                  }
                  size={14}
                />
                <span className="text-[11px] font-mono-tabular font-bold tracking-wide">
                  {economy.nearbyStationName} cercana ·{' '}
                  {inputDevice.activeInputMode === 'GAMEPAD'
                    ? 'Pulsa [LB] para abrir'
                    : 'Pulsa [F] o Haz Clic'}
                </span>
              </SciFiButton>
            )}

          {/* Banner dorado cuando un Jefe suelta una de sus 2 Habilidades Únicas */}
          {economy.lastBossSkillDropNotification && (
            <SciFiPanel
              variant="hud"
              className="px-4 py-2.5 flex items-center gap-3 ring-1 ring-amber-400/80"
            >
              <SkillArtIcon
                skillId={economy.lastBossSkillDropNotification.skillId}
                size={42}
                active
              />
              <div className="flex flex-col text-left gap-0.5">
                <span className="inline-flex items-center gap-1 text-[10px] font-mono-tabular font-bold tracking-wide text-amber-300">
                  <UiIcon
                    name="STAR"
                    size={12}
                    filter="hue-rotate(-128deg) saturate(1.8) brightness(1.15)"
                  />
                  <span>¡HABILIDAD ÚNICA DE JEFE OBTENIDA!</span>
                </span>
                <span className="text-xs font-bold text-white">
                  {economy.lastBossSkillDropNotification.skillName}
                </span>
                <span className="text-[10px] text-amber-200/85">
                  Botín de {economy.lastBossSkillDropNotification.bossName} ·
                  Guardada en el Inventario
                </span>
              </div>
            </SciFiPanel>
          )}

          {/* Pequeñas notificaciones discretas al recoger Módulos o Piezas */}
          {economy.recentNotifications.length > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {economy.recentNotifications.slice(0, 2).map((notif) => (
                <div
                  key={notif.id}
                  className="px-2.5 py-0.5 rounded-md bg-[#041215]/92 border border-teal-500/35 text-[10px] font-mono-tabular text-teal-50 shadow flex items-center gap-1.5"
                >
                  <span className="text-teal-200/70">{notif.sourceLabel}:</span>
                  {notif.modulesAdded > 0 && (
                    <span className="text-teal-300 font-bold">
                      +{notif.modulesAdded} Mód.
                    </span>
                  )}
                  {notif.partsAdded > 0 && (
                    <span className="text-amber-300 font-bold">
                      +{notif.partsAdded} Pzs.
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Notificación discreta transitoria de activación de Habilidad Auxiliar [1] o [2] */}
          {economy.lastAuxiliaryActivationFeedback && (
            <div
              className={`px-3 py-1 rounded-lg bg-[#041215]/94 border shadow-lg text-[11px] font-mono-tabular font-semibold ${
                economy.lastAuxiliaryActivationFeedback.accepted
                  ? 'border-teal-400/80 text-teal-200'
                  : 'border-amber-400/80 text-amber-200'
              }`}
            >
              {economy.lastAuxiliaryActivationFeedback.message}
            </div>
          )}

          {/* Avisos tácticos exclusivamente transitorios */}
          {telemetry.safeZone.transitionBannerRemainingMs > 0 && (
            <div
              className={`px-3 py-1 rounded-lg bg-[#041215]/92 border shadow-lg flex items-center gap-1.5 ${
                telemetry.safeZone.lastTransition === 'ENTERED'
                  ? 'border-teal-400/80 text-teal-200'
                  : 'border-amber-400/80 text-amber-200'
              }`}
            >
              <UiIcon
                name={
                  telemetry.safeZone.lastTransition === 'ENTERED'
                    ? 'SHIELD'
                    : 'ALERT'
                }
                size={14}
              />
              <span className="text-[11px] font-mono-tabular font-bold tracking-wide">
                {telemetry.safeZone.lastTransition === 'ENTERED'
                  ? 'ENTRANDO EN ZONA SEGURA · INMUNIDAD ACTIVA'
                  : 'SALIENDO DE ZONA SEGURA · COMBATE ACTIVO'}
              </span>
            </div>
          )}
          {parry.status === 'PERFECT_TRIGGERED' && (
            <div className="px-3 py-1 rounded-lg bg-[#041215]/94 border border-amber-400/90 shadow-lg flex items-center gap-1.5">
              <UiIcon
                name="STAR"
                size={14}
                filter="hue-rotate(-128deg) saturate(1.8) brightness(1.15)"
              />
              <span className="text-[11px] font-mono-tabular font-bold tracking-wide text-yellow-200">
                PARRY PERFECTO · IMPACTO ANULADO
              </span>
            </div>
          )}
          {!isOnlinePilotMode && weaponHeat.isOverheated && (
            <div className="px-3 py-1 rounded-lg bg-rose-950/92 border border-rose-500/90 shadow-lg flex items-center gap-1.5 animate-pulse">
              <UiIcon name="ALERT" size={14} />
              <span className="text-[11px] font-mono-tabular font-bold tracking-wide text-rose-100">
                CAÑÓN SOBRECARGADO ({weaponHeat.temperaturePercent}% → 0%)
              </span>
            </div>
          )}
        </div>
      )}

      {/* Panel discreto de Campaña Online Cooperativa y banner temporal de completado */}
      {isOnlineStationActive &&
        onlineSession.phase === 'IN_GAME' &&
        onlineSession.campaign.active &&
        !telemetry.isDefeated && (
          <CampaignHudOverlay
            campaign={onlineSession.campaign}
            playerModules={economy.modules}
            playerParts={economy.parts}
            isCompactViewport={isCompactViewport}
            showCombatHud={showCombatHud}
            isAnyOverlayModalOpen={
              isAnyOverlayModalOpen || onlineExtras.activeStationTerminal !== null
            }
            onCampaignAction={handleExecuteCampaignAction}
          />
        )}

      {/* Rastreador periférico de Misión Activa, Operación y Rango Aegis-Hex (esquina superior derecha, sin invadir el centro ni los controles táctiles) */}
      {isOnlineStationActive &&
        showCombatHud &&
        !telemetry.isDefeated &&
        !isAnyOverlayModalOpen &&
        !onlineExtras.activeStationTerminal &&
        !isTouchControlsVisible &&
        localMissionProfile &&
        (() => {
          const trackedRt = localMissionProfile.trackedMissionId
            ? localMissionProfile.missions.find(
                (m) => m.missionId === localMissionProfile.trackedMissionId
              )
            : localMissionProfile.missions.find(
                (m) => m.state === 'ACTIVE' || m.state === 'COMPLETED'
              );
          const trackedDef = trackedRt
            ? STATION_MISSION_BY_ID[trackedRt.missionId]
            : null;
          const activeOp = onlineSession.missionsProgression.activeOperation;
          const readyCount =
            localMissionProfile.missions.filter(
              (m) => m.state === 'COMPLETED'
            ).length +
            localMissionProfile.contracts.filter(
              (c) => c.state === 'COMPLETED'
            ).length +
            (activeOp &&
            activeOp.status === 'COMPLETED' &&
            activeOp.participantContributions[localMissionProfile.playerId]
              ?.contributionPoints > 0 &&
            !activeOp.participantContributions[localMissionProfile.playerId]
              ?.rewardClaimed
              ? 1
              : 0);

          return (
            <aside
              aria-label="Misión activa y rango Aegis-Hex"
              className={`pointer-events-auto fixed z-15 rounded-lg bg-slate-950/86 border border-slate-700/75 px-2.5 py-2 shadow-lg backdrop-blur-md text-[11px] font-mono-tabular ${
                isCompactViewport
                  ? showMinimap
                    ? 'top-[9.25rem] right-2 w-48'
                    : 'top-11 right-2 w-48'
                  : 'top-12 right-3 w-60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-cyan-200 font-semibold truncate text-[10px]">
                  {localMissionProfile.rankIndex}.{' '}
                  {localMissionProfile.rankName} ·{' '}
                  {localMissionProfile.reputation} rep
                </span>
                <button
                  type="button"
                  onClick={() => setIsMissionHudCollapsed((v) => !v)}
                  className="text-[10px] text-slate-400 hover:text-cyan-200 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {isMissionHudCollapsed ? 'Objetivos +' : 'Ocultar'}
                </button>
              </div>
              {!isMissionHudCollapsed && (
                <div className="mt-1.5 space-y-1 border-t border-slate-800/90 pt-1.5">
                  {activeOp && activeOp.status === 'ACTIVE' && (
                    <div className="text-[10px] text-amber-200 truncate">
                      Op: {activeOp.name.replace('Operación ', '')} · F
                      {activeOp.currentPhaseIndex}/{activeOp.totalPhases}
                    </div>
                  )}
                  {trackedDef && trackedRt && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[10px]">
                        <span className="text-slate-100 truncate">
                          {trackedDef.name}
                        </span>
                        <span className="text-cyan-300 font-semibold tabular-nums whitespace-nowrap">
                          {trackedRt.state === 'COMPLETED'
                            ? 'LISTA'
                            : `${trackedRt.objectives[0]?.current ?? 0}/${trackedRt.objectives[0]?.target ?? 1}`}
                        </span>
                      </div>
                      <div className="h-1 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full transition-all ${
                            trackedRt.state === 'COMPLETED'
                              ? 'bg-emerald-400'
                              : 'bg-cyan-400'
                          }`}
                          style={{ width: `${trackedRt.progressPct}%` }}
                        />
                      </div>
                    </div>
                  )}
                  {readyCount > 0 && (
                    <div className="text-[10px] text-emerald-300 font-semibold">
                      {readyCount} recompensa(s) lista(s)
                    </div>
                  )}
                </div>
              )}
            </aside>
          );
        })()}

      {/* Árbol Visual de Evoluciones estilo Diep.io */}
      <EvolutionTreeModal
        isOpen={isEvolutionModalVisible}
        playerLevel={telemetry.level}
        isDefeated={telemetry.isDefeated}
        evolution={evolution}
        runtimeSpecs={runtimeSpecs}
        feedbackMessage={evolutionTreeFeedback}
        onClose={() => setShowEvolutionTree(false)}
        onConfirmEvolution={handleSelectEvolution}
      />

      {/* Estado de Derrota (OFFLINE) o Reaparición Cooperativa en Zona Segura (ONLINE_COOP) */}
      {telemetry.isDefeated && (
        <section
          aria-live="assertive"
          data-testid="player-defeated-overlay"
          className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-[#02080a]/78 backdrop-blur-sm p-2 sm:p-4"
        >
          <SciFiPanel
            variant="modal-header-line"
            className="w-full max-w-md max-h-[calc(100dvh-1.5rem)] overflow-y-auto touch-scroll-y scifi-scroll p-4 sm:p-6"
          >
            <div className="flex items-center gap-3 pb-4 mb-4 border-b border-teal-500/25">
              <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-400/50">
                <UiIcon
                  name="ALERT"
                  size={24}
                  filter="hue-rotate(-175deg) saturate(1.7) brightness(1.08)"
                />
              </div>
              <div>
                <h2 className="text-xl font-bold text-teal-50">
                  {sessionMode === 'ONLINE_COOP'
                    ? 'Chasis Dañado · Reapareciendo'
                    : 'Chasis Destruido · Derrota'}
                </h2>
                <p className="text-xs text-teal-200/70">
                  {sessionMode === 'ONLINE_COOP'
                    ? 'Reconstruyendo unidad en Zona Segura · progreso conservado'
                    : `Integridad agotada (0 / ${telemetry.maxHp} HP)`}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-xl bg-[#051518]/90 border border-teal-500/25 text-xs mb-4">
              <div>
                <span className="block text-teal-200/65">Nivel</span>
                <span className="font-mono-tabular text-sm font-bold text-teal-300">
                  Nv. {telemetry.level}
                </span>
              </div>
              <div>
                <span className="block text-teal-200/65">XP Total</span>
                <span className="font-mono-tabular text-sm font-bold text-teal-50">
                  {telemetry.totalXpAccumulated}
                </span>
              </div>
              <div>
                <span className="block text-teal-200/65">
                  {sessionMode === 'ONLINE_COOP' ? 'Polígonos' : 'Jefes'}
                </span>
                <span className="font-mono-tabular text-sm font-bold text-amber-300">
                  {sessionMode === 'ONLINE_COOP'
                    ? telemetry.polygonsDestroyed
                    : boss.bossesDefeatedTotal}
                </span>
              </div>
              <div>
                <span className="block text-teal-200/65">Enemigos</span>
                <span className="font-mono-tabular text-sm font-bold text-rose-400">
                  {telemetry.enemiesDefeated}
                </span>
              </div>
            </div>

            {telemetry.lastDamageSourceName && (
              <p className="text-xs text-teal-100/85 leading-relaxed mb-5">
                Impacto crítico final recibido por{' '}
                <strong className="text-rose-400">
                  {telemetry.lastDamageSourceName} (-{telemetry.lastDamageTaken}{' '}
                  HP)
                </strong>
                .
              </p>
            )}

            {sessionMode === 'ONLINE_COOP' ? (
              <div className="p-3.5 rounded-xl bg-cyan-950/55 border border-cyan-400/45 text-center space-y-1.5">
                <div className="text-sm font-mono-tabular font-bold text-cyan-200">
                  {onlineExtras.stationLayoutActive
                    ? 'Reaparición táctica en '
                    : 'Reaparición en Zona Segura en '}
                  {Math.max(0.1, onlineExtras.respawnRemainingMs / 1000).toFixed(
                    1
                  )}
                  s
                </div>
                <p className="text-[11px] text-teal-200/75">
                  Conservarás tu progreso de campaña, nivel, evolución y recursos.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <SciFiButton
                  size="lg"
                  tone="mint"
                  onClick={handleRestartMatch}
                  className="w-full"
                >
                  <UiIcon name="RESTART" size={16} />
                  <span>Comenzar Nueva Partida</span>
                </SciFiButton>
                <SciFiButton
                  size="sm"
                  tone="amber"
                  onClick={() => void handleConfirmReturnToMainMenu()}
                  className="w-full"
                >
                  <UiIcon name="HOME" size={14} />
                  <span>Volver al Menú Principal</span>
                </SciFiButton>
              </div>
            )}
          </SciFiPanel>
        </section>
      )}

      {/* Indicador de Protección Inicial de Entrada (3 segundos autoritativos Online) */}
      {sessionMode === 'ONLINE_COOP' &&
        !telemetry.isDefeated &&
        onlineExtras.initialProtectionRemainingMs > 0 && (
          <div
            data-testid="online-initial-protection-banner"
            className="fixed top-20 left-1/2 -translate-x-1/2 z-40 pointer-events-none select-none"
          >
            <div className="px-5 py-2.5 rounded-xl bg-slate-950/90 border border-cyan-400/75 shadow-[0_0_24px_rgba(56,189,248,0.35)] backdrop-blur-md min-w-[280px] text-center space-y-1.5">
              <div className="flex items-center justify-center gap-2 text-cyan-200 text-xs font-bold uppercase tracking-wider">
                <span className="inline-block w-2.5 h-2.5 rounded-full bg-cyan-400 animate-pulse" />
                <span>Protección inicial activa</span>
                <span className="font-mono-tabular text-amber-300 text-sm">
                  {(onlineExtras.initialProtectionRemainingMs / 1000).toFixed(1)}s
                </span>
              </div>
              <div className="text-[11px] text-slate-300/90">
                Invencible · Controles bloqueados temporalmente
              </div>
              <div className="w-full h-1.5 rounded-full bg-slate-800/90 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-cyan-400 to-amber-300 transition-[width] duration-75"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.max(
                        0,
                        (onlineExtras.initialProtectionRemainingMs / 3000) * 100
                      )
                    )}%`,
                  }}
                />
              </div>
            </div>
          </div>
        )}

      {/* Terminales Funcionales de Aegis-Hex (Etapa 4.1: Hangar y Taller · Etapa 4.2: Reactor y Seguridad) */}
      {isOnlineStationActive &&
        !telemetry.isDefeated &&
        !isEvolutionModalVisible &&
        onlineExtras.activeStationTerminal !== null && (
          <AegisStationTerminalsModal
            activeTerminal={onlineExtras.activeStationTerminal}
            localSessionId={onlineSession.localSessionId}
            players={onlineSession.players}
            telemetry={telemetry}
            shipCurrentHp={onlineExtras.shipCurrentHp}
            shipMaxHp={onlineExtras.shipMaxHp}
            pilotCurrentHp={onlineExtras.pilotCurrentHp}
            pilotMaxHp={onlineExtras.pilotMaxHp}
            assignedBayIndex={onlineExtras.assignedBayIndex}
            isShipDocked={onlineExtras.isShipDocked}
            controlMode={onlineExtras.controlMode}
            calibrationProfileId={onlineExtras.calibrationProfileId}
            stationSystems={onlineExtras.stationSystems}
            invasion={onlineSession.invasion}
            missionsProgression={onlineSession.missionsProgression}
            evolutionFeedback={evolutionTreeFeedback}
            onClose={handleCloseStationModal}
            onRepairShip={handleRepairAtStation}
            onRealignShipInBay={handleRealignShipInBay}
            onBuyAuxiliarySkill={handlePurchaseAuxiliarySkill}
            onEquipAuxiliarySkill={handleEquipAuxiliarySkill}
            onSelectEvolution={handleSelectEvolution}
            onOpenFullEvolutionTree={handleToggleEvolutionTree}
            onSelectCalibrationProfile={handleSelectCalibrationProfile}
            onSetReactorCircuit={handleSetReactorCircuit}
            onExecuteReactorAction={handleExecuteReactorAction}
            onSetSecurityDoor={handleSetSecurityDoor}
            onSetSecuritySystem={handleSetSecuritySystem}
            onExecuteInfirmaryAction={handleExecuteInfirmaryAction}
            onExecuteArsenalAction={handleExecuteArsenalAction}
            onExecuteLaboratoryAction={handleExecuteLaboratoryAction}
            onExecuteCommunicationsAction={handleExecuteCommunicationsAction}
            onExecuteOperationsAction={handleExecuteOperationsAction}
            onExecuteInvasionAction={handleExecuteInvasionAction}
            onExecuteMissionProgressionAction={
              handleExecuteMissionProgressionAction
            }
          />
        )}

      {/* Modal de Interacción con Estación de Reparación */}
      {!telemetry.isDefeated &&
        !isEvolutionModalVisible &&
        economy.activeStationModal === 'REPAIR_STATION' && (
          <section
            aria-modal="true"
            role="dialog"
            aria-label="Estación de Reparación de la Zona Segura"
            className="pointer-events-auto fixed top-11 sm:top-20 left-1/2 -translate-x-1/2 z-30 w-full max-w-lg px-1.5 sm:px-4"
          >
            <SciFiPanel
              variant="modal"
              className="p-3 sm:p-6 max-h-[calc(100dvh-3.25rem)] sm:max-h-[calc(100dvh-5.5rem)] overflow-y-auto touch-scroll-y scifi-scroll"
            >
              <div className="flex items-start justify-between gap-3 pb-3.5 mb-4 border-b border-teal-500/25">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-teal-500/15 border border-teal-400/45">
                    <UiIcon name="HEART" size={20} />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-teal-50">
                      Estación de Reparación · Zona Segura
                    </h2>
                    <p className="text-[11px] text-teal-200/70">
                      Bahía Octogonal de Mantenimiento · Se cierra al cancelar o
                      alejarte
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCloseStationModal}
                  className="p-1.5 rounded-lg hover:bg-teal-900/40 transition-colors cursor-pointer"
                  title="Cerrar Estación [F]"
                  aria-label="Cerrar Estación de Reparación"
                >
                  <UiIcon name="CLOSE" size={16} />
                </button>
              </div>

              {/* Estado actual de Salud y Recursos disponibles */}
              <div className="grid grid-cols-3 gap-2.5 p-3 rounded-xl bg-[#051518]/90 border border-teal-500/25 text-xs mb-4">
                <div>
                  <span className="block text-teal-200/65 text-[10px]">
                    Integridad Actual
                  </span>
                  <span
                    className={`font-mono-tabular font-bold ${healthTextColorClass}`}
                  >
                    {telemetry.currentHp} / {telemetry.maxHp} HP
                  </span>
                </div>
                <div>
                  <span className="block text-teal-200/65 text-[10px]">
                    Módulos Disp.
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono-tabular font-bold text-teal-200">
                    <UiIcon name="MODULES" size={12} />
                    {economy.modules} Mód.
                  </span>
                </div>
                <div>
                  <span className="block text-teal-200/65 text-[10px]">
                    Piezas Disp.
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
              </div>

              {telemetry.currentHp >= telemetry.maxHp && (
                <div className="mb-4 px-3 py-2 rounded-lg bg-emerald-950/55 border border-emerald-400/45 text-xs text-emerald-200 flex items-center gap-2">
                  <UiIcon name="CHECK" size={15} />
                  <span>
                    Tu tanque ya tiene la vida completa (100% HP). No requiere
                    reparaciones.
                  </span>
                </div>
              )}

              {/* Dos opciones de reparación: Parcial y Completa */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
                {/* Opción 1: Reparación Parcial */}
                <div className="p-3.5 rounded-xl bg-[#051518]/90 border border-teal-500/25 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-xs font-bold text-teal-50">
                        Reparación Parcial
                      </span>
                      <span className="text-xs font-mono-tabular font-bold text-emerald-300">
                        +{economy.partialRepairHealAmount} HP
                      </span>
                    </div>
                    <p className="text-[11px] text-teal-200/70 mb-2.5">
                      Restaura hasta un 35% de la capacidad estructural del
                      chasis.
                    </p>
                    <div className="flex items-center gap-3 text-[11px] font-mono-tabular pt-2 border-t border-teal-500/20">
                      <span
                        className={
                          economy.modules >= economy.partialRepairCost.modules
                            ? 'text-teal-300'
                            : 'text-rose-400 font-semibold'
                        }
                      >
                        {economy.partialRepairCost.modules} Módulos
                      </span>
                      <span className="text-teal-800">·</span>
                      <span
                        className={
                          economy.parts >= economy.partialRepairCost.parts
                            ? 'text-amber-300'
                            : 'text-rose-400 font-semibold'
                        }
                      >
                        {economy.partialRepairCost.parts} Piezas
                      </span>
                    </div>
                  </div>

                  <SciFiButton
                    size="sm"
                    tone="mint"
                    onClick={() => handleRepairAtStation('PARTIAL')}
                    disabled={
                      telemetry.currentHp >= telemetry.maxHp ||
                      !economy.canAffordPartialRepair
                    }
                    className="w-full"
                  >
                    {telemetry.currentHp >= telemetry.maxHp
                      ? 'Vida Completa'
                      : !economy.canAffordPartialRepair
                        ? 'Recursos Insuficientes'
                        : 'Reparación Parcial'}
                  </SciFiButton>
                </div>

                {/* Opción 2: Reparación Completa */}
                <div className="p-3.5 rounded-xl bg-[#051518]/90 border border-teal-500/25 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-xs font-bold text-teal-50">
                        Reparación Completa
                      </span>
                      <span className="text-xs font-mono-tabular font-bold text-emerald-300">
                        +{economy.fullRepairHealAmount} HP (100%)
                      </span>
                    </div>
                    <p className="text-[11px] text-teal-200/70 mb-2.5">
                      Restaura toda la vida disponible del tanque hasta el
                      máximo.
                    </p>
                    <div className="flex items-center gap-3 text-[11px] font-mono-tabular pt-2 border-t border-teal-500/20">
                      <span
                        className={
                          economy.modules >= economy.fullRepairCost.modules
                            ? 'text-teal-300'
                            : 'text-rose-400 font-semibold'
                        }
                      >
                        {economy.fullRepairCost.modules} Módulos
                      </span>
                      <span className="text-teal-800">·</span>
                      <span
                        className={
                          economy.parts >= economy.fullRepairCost.parts
                            ? 'text-amber-300'
                            : 'text-rose-400 font-semibold'
                        }
                      >
                        {economy.fullRepairCost.parts} Piezas
                      </span>
                    </div>
                  </div>

                  <SciFiButton
                    size="sm"
                    tone="mint"
                    onClick={() => handleRepairAtStation('FULL')}
                    disabled={
                      telemetry.currentHp >= telemetry.maxHp ||
                      !economy.canAffordFullRepair
                    }
                    className="w-full"
                  >
                    {telemetry.currentHp >= telemetry.maxHp
                      ? 'Vida Completa'
                      : !economy.canAffordFullRepair
                        ? 'Recursos Insuficientes'
                        : 'Reparar Chasis (100%)'}
                  </SciFiButton>
                </div>
              </div>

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
                  Reparaciones en partida: {economy.repairsPerformedCount} (+
                  {economy.totalHpRepaired} HP)
                </span>
                <SciFiButton size="sm" onClick={handleCloseStationModal}>
                  <span>Cerrar</span>
                </SciFiButton>
              </div>
            </SciFiPanel>
          </section>
        )}

      {/* Modal de Interacción con Máquina de Habilidades (Catálogo + Iconos 64x64 + Ranuras Tecla 1 y 2) */}
      {!telemetry.isDefeated &&
        !isEvolutionModalVisible &&
        economy.activeStationModal === 'SKILL_MACHINE' && (
          <section
            aria-modal="true"
            role="dialog"
            aria-label="Máquina de Habilidades de la Zona Segura"
            className="pointer-events-auto fixed top-11 sm:top-20 left-1/2 -translate-x-1/2 z-30 w-full max-w-2xl px-1.5 sm:px-4"
          >
            <SciFiPanel
              variant="modal"
              className="p-3 sm:p-6 max-h-[calc(100dvh-3.25rem)] sm:max-h-[calc(100dvh-6rem)] overflow-y-auto touch-scroll-y scifi-scroll"
            >
              <div className="flex items-start justify-between gap-3 pb-3.5 mb-4 border-b border-teal-500/25">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-teal-500/15 border border-teal-400/45">
                    <UiIcon name="SHOP" size={20} />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-teal-50">
                      Máquina de Habilidades · Zona Segura
                    </h2>
                    <p className="text-[11px] text-teal-200/70">
                      Adquiere módulos tácticos y asígnalos a Tecla [1] y Tecla
                      [2] · Conserva [ESPACIO] y Parry [E]
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCloseStationModal}
                  className="p-1.5 rounded-lg hover:bg-teal-900/40 transition-colors cursor-pointer"
                  title="Cerrar Máquina de Habilidades [F]"
                  aria-label="Cerrar Máquina de Habilidades"
                >
                  <UiIcon name="CLOSE" size={16} />
                </button>
              </div>

              {/* Resumen de Recursos y Ranuras Equipadas Tecla 1 y Tecla 2 */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mb-4">
                <div className="p-3 rounded-xl bg-[#051518]/90 border border-teal-500/25 text-xs flex flex-col justify-between">
                  <span className="text-[10px] text-teal-200/65">
                    Recursos y Nivel Actual
                  </span>
                  <div className="flex items-center justify-between font-mono-tabular mt-1">
                    <span className="text-teal-300 font-bold">
                      Nv. {telemetry.level}
                    </span>
                    <span className="text-cyan-300 font-bold">
                      {economy.modules} Mód.
                    </span>
                    <span className="text-amber-300 font-bold">
                      {economy.parts} Pzs.
                    </span>
                  </div>
                </div>

                {/* Ranura Tecla 1 */}
                <div className="p-2.5 rounded-xl bg-[#051518]/90 border border-amber-400/45 text-xs flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <SkillArtIcon
                      skillId={slot1Skill?.id ?? null}
                      size={32}
                      active={Boolean(slot1Skill)}
                    />
                    <div className="min-w-0">
                      <span className="block text-[10px] font-mono-tabular font-bold text-amber-300">
                        RANURA 1 · [1]
                      </span>
                      <span className="block font-semibold text-teal-50 truncate">
                        {slot1Skill ? slot1Skill.name : 'Vacía'}
                      </span>
                    </div>
                  </div>
                  {slot1Skill && (
                    <button
                      type="button"
                      onClick={() => handleEquipAuxiliarySkill('SLOT_1', null)}
                      className="px-2 py-1 text-[10px] rounded bg-[#041013] hover:bg-teal-950 text-teal-200 border border-teal-500/35 shrink-0 cursor-pointer"
                    >
                      Quitar
                    </button>
                  )}
                </div>

                {/* Ranura Tecla 2 */}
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
                      size={32}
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
                        RANURA 2 · [2]
                      </span>
                      <span className="block font-semibold text-teal-50 truncate">
                        {!economy.isSlot2Unlocked
                          ? 'Bloqueada (Nv.5)'
                          : slot2Skill
                            ? slot2Skill.name
                            : 'Vacía'}
                      </span>
                    </div>
                  </div>
                  {economy.isSlot2Unlocked && slot2Skill && (
                    <button
                      type="button"
                      onClick={() => handleEquipAuxiliarySkill('SLOT_2', null)}
                      className="px-2 py-1 text-[10px] rounded bg-[#041013] hover:bg-teal-950 text-teal-200 border border-teal-500/35 shrink-0 cursor-pointer"
                    >
                      Quitar
                    </button>
                  )}
                </div>
              </div>

              {/* Catálogo de Habilidades Adicionales Funcionales */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
                {AUXILIARY_SKILL_CATALOG.map((skill) => {
                  const isPurchased = economy.purchasedSkillIds.includes(
                    skill.id
                  );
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
                      className={`p-3.5 rounded-xl bg-[#051518]/90 border flex flex-col justify-between gap-3 ${
                        isPurchased
                          ? 'border-teal-400/60'
                          : 'border-teal-900/80'
                      }`}
                    >
                      <div>
                        <div className="flex items-start gap-3 mb-2">
                          <SkillArtIcon
                            skillId={skill.id}
                            size={46}
                            active={equippedInSlot1 || equippedInSlot2}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1.5 mb-0.5">
                              <span className="text-[10px] font-semibold uppercase tracking-wider text-teal-300 truncate">
                                {skill.categoryLabel}
                              </span>
                              <span
                                className={`text-[10px] font-mono-tabular px-1.5 py-0.5 rounded shrink-0 ${
                                  isPurchased
                                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/45 font-bold'
                                    : meetsLevel
                                      ? 'bg-[#041013] text-teal-200/80 border border-teal-800'
                                      : 'bg-rose-950/70 text-rose-300 border border-rose-500/40'
                                }`}
                              >
                                {isPurchased
                                  ? 'ADQUIRIDA'
                                  : `Req. Nv.${skill.requiredLevel}`}
                              </span>
                            </div>
                            <h3 className="text-sm font-bold text-teal-50 truncate">
                              {skill.name}
                            </h3>
                          </div>
                        </div>

                        <p className="text-[11px] text-teal-100/80 leading-relaxed mb-2.5">
                          {skill.description}
                        </p>

                        <div className="flex items-center justify-between text-[11px] font-mono-tabular pt-2 border-t border-teal-500/20">
                          <div className="flex items-center gap-2">
                            <span
                              className={
                                isPurchased ||
                                economy.modules >= skill.cost.modules
                                  ? 'text-teal-300'
                                  : 'text-rose-400 font-semibold'
                              }
                            >
                              {skill.cost.modules} Mód.
                            </span>
                            <span className="text-teal-800">·</span>
                            <span
                              className={
                                isPurchased || economy.parts >= skill.cost.parts
                                  ? 'text-amber-300'
                                  : 'text-rose-400 font-semibold'
                              }
                            >
                              {skill.cost.parts} Pzs.
                            </span>
                          </div>
                          <span className="text-teal-200/70">
                            {skill.durationMs > 0
                              ? `Dur. ${formatSeconds(skill.durationMs)} · `
                              : ''}
                            CD {formatSeconds(skill.cooldownMs)}
                          </span>
                        </div>
                      </div>

                      {!isPurchased ? (
                        <SciFiButton
                          size="sm"
                          tone="violet"
                          onClick={() => handlePurchaseAuxiliarySkill(skill.id)}
                          disabled={!meetsLevel || !canAfford}
                          className="w-full"
                        >
                          {!meetsLevel
                            ? `Requiere Nivel ${skill.requiredLevel}`
                            : !canAfford
                              ? 'Recursos Insuficientes'
                              : 'Comprar Habilidad'}
                        </SciFiButton>
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          <SciFiButton
                            size="sm"
                            tone="amber"
                            active={equippedInSlot1}
                            onClick={() =>
                              handleEquipAuxiliarySkill('SLOT_1', skill.id)
                            }
                          >
                            {equippedInSlot1 ? (
                              <>
                                <UiIcon name="CHECK" size={12} />
                                <span>En [1]</span>
                              </>
                            ) : (
                              <span>Equipar [1]</span>
                            )}
                          </SciFiButton>
                          <SciFiButton
                            size="sm"
                            tone="violet"
                            active={equippedInSlot2}
                            disabled={!economy.isSlot2Unlocked}
                            onClick={() =>
                              handleEquipAuxiliarySkill('SLOT_2', skill.id)
                            }
                            title={
                              !economy.isSlot2Unlocked
                                ? 'La Ranura 2 se desbloquea al evolucionar tu tanque (Nivel 5)'
                                : 'Asignar habilidad a la Tecla [2]'
                            }
                          >
                            {!economy.isSlot2Unlocked ? (
                              <>
                                <UiIcon name="LOCK" size={12} />
                                <span>Nv.5</span>
                              </>
                            ) : equippedInSlot2 ? (
                              <>
                                <UiIcon name="CHECK" size={12} />
                                <span>En [2]</span>
                              </>
                            ) : (
                              <span>Equipar [2]</span>
                            )}
                          </SciFiButton>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>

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
                  Habilidades adquiridas: {economy.purchasedSkillIds.length} /{' '}
                  {AUXILIARY_SKILL_CATALOG.length} ·{' '}
                  {economy.isSlot2Unlocked
                    ? '2 ranuras activas ([1] y [2])'
                    : 'Tanque base: 1 ranura activa ([1])'}
                </span>
                <SciFiButton size="sm" onClick={handleCloseStationModal}>
                  <span>Cerrar</span>
                </SciFiButton>
              </div>
            </SciFiPanel>
          </section>
        )}

      {/* Modal de Estación INVENTARIO (Habilidades Únicas de los 5 Jefes con iconos 64x64) */}
      {!telemetry.isDefeated &&
        !isEvolutionModalVisible &&
        economy.activeStationModal === 'INVENTORY_STATION' && (
          <section
            aria-modal="true"
            role="dialog"
            aria-label="Inventario de Habilidades Únicas de Jefes"
            className="pointer-events-auto fixed top-11 sm:top-16 left-1/2 -translate-x-1/2 z-30 w-full max-w-3xl px-1.5 sm:px-4"
          >
            <SciFiPanel
              variant="modal"
              className="p-3 sm:p-6 max-h-[calc(100dvh-3.25rem)] sm:max-h-[calc(100dvh-5.5rem)] overflow-y-auto touch-scroll-y scifi-scroll"
            >
              <div className="flex items-start justify-between gap-3 pb-3.5 mb-4 border-b border-teal-500/25">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-400/45">
                    <UiIcon
                      name="STAR"
                      size={20}
                      filter="hue-rotate(-128deg) saturate(1.7) brightness(1.1)"
                    />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-teal-50">
                      Inventario · Habilidades Únicas de Jefes
                    </h2>
                    <p className="text-[11px] text-teal-200/70">
                      Cada jefe puede soltar con probabilidad baja una de sus 2
                      habilidades características (nunca juntas). Equípalas en
                      Tecla [1] o Tecla [2].
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCloseStationModal}
                  className="p-1.5 rounded-lg hover:bg-teal-900/40 transition-colors cursor-pointer"
                  title="Cerrar Inventario [F]"
                  aria-label="Cerrar Inventario"
                >
                  <UiIcon name="CLOSE" size={16} />
                </button>
              </div>

              {/* Resumen de Colección y Ranuras Equipadas [1] y [2] */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mb-4">
                <div className="p-3 rounded-xl bg-[#051518]/90 border border-amber-400/40 text-xs flex flex-col justify-between">
                  <span className="text-[10px] text-teal-200/65">
                    Reliquias de Jefes
                  </span>
                  <div className="flex items-center justify-between font-mono-tabular mt-1">
                    <span className="text-amber-300 font-bold text-sm">
                      {economy.collectedBossSkillIds.length} /{' '}
                      {BOSS_UNIQUE_SKILL_CATALOG.length}
                    </span>
                    <span className="text-[10px] text-teal-200/65">
                      Desbloqueadas
                    </span>
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-[#051518]/90 border border-amber-400/45 text-xs flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <SkillArtIcon
                      skillId={slot1Skill?.id ?? null}
                      size={32}
                      active={Boolean(slot1Skill)}
                    />
                    <div className="min-w-0">
                      <span className="block text-[10px] font-mono-tabular font-bold text-amber-300">
                        RANURA 1 · [1]
                      </span>
                      <span className="block font-semibold text-teal-50 truncate">
                        {slot1Skill ? slot1Skill.name : 'Vacía'}
                      </span>
                    </div>
                  </div>
                  {slot1Skill && (
                    <button
                      type="button"
                      onClick={() => handleEquipAuxiliarySkill('SLOT_1', null)}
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
                      size={32}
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
                        RANURA 2 · [2]
                      </span>
                      <span className="block font-semibold text-teal-50 truncate">
                        {!economy.isSlot2Unlocked
                          ? 'Bloqueada (Nv.5)'
                          : slot2Skill
                            ? slot2Skill.name
                            : 'Vacía'}
                      </span>
                    </div>
                  </div>
                  {economy.isSlot2Unlocked && slot2Skill && (
                    <button
                      type="button"
                      onClick={() => handleEquipAuxiliarySkill('SLOT_2', null)}
                      className="px-2 py-1 text-[10px] rounded bg-[#041013] hover:bg-teal-950 text-teal-200 border border-teal-500/35 shrink-0 cursor-pointer"
                    >
                      Quitar
                    </button>
                  )}
                </div>
              </div>

              {/* Catálogo agrupado por cada uno de los 5 Jefes */}
              <div className="space-y-3 mb-4">
                {ALL_BOSS_ARCHETYPE_IDS.map((bossId) => {
                  const bossCfg = BOSS_ARCHETYPES[bossId];
                  const bossSkills = getBossUniqueSkillsByBossId(bossId);
                  const ownedFromBoss = bossSkills.filter((s) =>
                    economy.collectedBossSkillIds.includes(s.id)
                  ).length;

                  return (
                    <div
                      key={bossId}
                      className="p-3 rounded-xl bg-[#041215]/85 border border-teal-500/25 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: bossCfg.radarColorHex }}
                          />
                          <span className="text-xs font-bold text-teal-50 truncate">
                            {bossCfg.displayName}
                          </span>
                          <span className="hidden sm:inline text-[10px] text-teal-200/60 truncate">
                            · {bossCfg.titleLabel}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono-tabular font-semibold text-amber-300 shrink-0">
                          {ownedFromBoss} / 2 obtenidas
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {bossSkills.map((skill) => {
                          const isCollected =
                            economy.collectedBossSkillIds.includes(skill.id);
                          const equippedInSlot1 =
                            economy.equippedSlots.SLOT_1 === skill.id;
                          const equippedInSlot2 =
                            economy.equippedSlots.SLOT_2 === skill.id;

                          return (
                            <article
                              key={skill.id}
                              className={`p-3 rounded-xl border flex flex-col justify-between gap-2.5 ${
                                isCollected
                                  ? 'bg-[#06181c]/95 border-amber-400/60'
                                  : 'bg-[#040f12]/70 border-teal-950/90 opacity-80'
                              }`}
                            >
                              <div>
                                <div className="flex items-start gap-2.5 mb-2">
                                  <SkillArtIcon
                                    skillId={skill.id}
                                    locked={!isCollected}
                                    active={
                                      isCollected &&
                                      (equippedInSlot1 || equippedInSlot2)
                                    }
                                    size={44}
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center justify-between gap-1.5 mb-0.5">
                                      <span
                                        className="text-[10px] font-semibold uppercase tracking-wider truncate"
                                        style={{
                                          color: isCollected
                                            ? skill.accentColorHex
                                            : '#94a3b8',
                                        }}
                                      >
                                        {skill.categoryLabel}
                                      </span>
                                      <span
                                        className={`text-[10px] font-mono-tabular px-1.5 py-0.5 rounded shrink-0 ${
                                          isCollected
                                            ? 'bg-amber-500/20 text-amber-300 border border-amber-400/45 font-bold'
                                            : 'bg-[#041013] text-slate-400 border border-teal-950'
                                        }`}
                                      >
                                        {isCollected ? 'OBTENIDA' : 'BLOQUEADA'}
                                      </span>
                                    </div>
                                    <h3 className="text-xs font-bold text-teal-50 truncate">
                                      {skill.name}
                                    </h3>
                                  </div>
                                </div>

                                <p className="text-[11px] text-teal-100/80 leading-relaxed mb-2">
                                  {isCollected
                                    ? skill.description
                                    : `Botín raro al derrotar a ${bossCfg.displayName}. Nunca caen las 2 habilidades juntas.`}
                                </p>
                                <div className="text-[10px] font-mono-tabular text-teal-200/65">
                                  {skill.durationMs > 0
                                    ? `Dur. ${formatSeconds(skill.durationMs)} · `
                                    : ''}
                                  CD {formatSeconds(skill.cooldownMs)}
                                </div>
                              </div>

                              {isCollected ? (
                                <div className="grid grid-cols-2 gap-1.5">
                                  <SciFiButton
                                    size="sm"
                                    tone="amber"
                                    active={equippedInSlot1}
                                    onClick={() =>
                                      handleEquipAuxiliarySkill(
                                        'SLOT_1',
                                        skill.id
                                      )
                                    }
                                  >
                                    {equippedInSlot1 ? (
                                      <>
                                        <UiIcon name="CHECK" size={11} />
                                        <span>En [1]</span>
                                      </>
                                    ) : (
                                      <span>Equipar [1]</span>
                                    )}
                                  </SciFiButton>
                                  <SciFiButton
                                    size="sm"
                                    tone="violet"
                                    active={equippedInSlot2}
                                    disabled={!economy.isSlot2Unlocked}
                                    onClick={() =>
                                      handleEquipAuxiliarySkill(
                                        'SLOT_2',
                                        skill.id
                                      )
                                    }
                                    title={
                                      !economy.isSlot2Unlocked
                                        ? 'La Ranura 2 se desbloquea al evolucionar tu tanque (Nivel 5)'
                                        : 'Asignar habilidad única a la Tecla [2]'
                                    }
                                  >
                                    {!economy.isSlot2Unlocked ? (
                                      <>
                                        <UiIcon name="LOCK" size={11} />
                                        <span>Nv.5</span>
                                      </>
                                    ) : equippedInSlot2 ? (
                                      <>
                                        <UiIcon name="CHECK" size={11} />
                                        <span>En [2]</span>
                                      </>
                                    ) : (
                                      <span>Equipar [2]</span>
                                    )}
                                  </SciFiButton>
                                </div>
                              ) : (
                                <div className="px-2.5 py-1.5 rounded-lg bg-[#041013] border border-teal-950 text-[10px] font-mono-tabular text-slate-500 text-center">
                                  Derrota a {bossCfg.displayName} para intentar
                                  desbloquearla
                                </div>
                              )}
                            </article>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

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
                  Habilidades únicas en Inventario:{' '}
                  {economy.collectedBossSkillIds.length} /{' '}
                  {BOSS_UNIQUE_SKILL_CATALOG.length} · Pulsa [F] para cerrar
                </span>
                <SciFiButton size="sm" onClick={handleCloseStationModal}>
                  <span>Cerrar Inventario</span>
                </SciFiButton>
              </div>
            </SciFiPanel>
          </section>
        )}

      {/* Modal de Estación CONSTRUCTOR MECA (exclusivo de Supervivencia Offline y Online Coop) */}
      {!telemetry.isDefeated &&
        !isEvolutionModalVisible &&
        (sessionMode === 'OFFLINE' || sessionMode === 'ONLINE_COOP') &&
        economy.activeStationModal === 'MECA_CONSTRUCTOR' && (
          <MecaConstructorModal
            isOpen={true}
            onClose={handleCloseStationModal}
            accountSnapshot={accountSnapshot}
            currentEvolutionId={telemetry.evolution.currentEvolutionId}
            equippedSkinId={playerCosmeticStore.getEquippedSkinId()}
            gameMode={
              sessionMode === 'ONLINE_COOP'
                ? 'SURVIVAL_COOP'
                : 'SURVIVAL_OFFLINE'
            }
            onOpenMecaMarket={() => {
              handleCloseStationModal();
              setMenuShopInitialTab('MECA');
              setShowMenuShopModal(true);
            }}
          />
        )}

      {/* Micro-HUD ultra-discreto de NAVE para móviles (esquina superior izquierda; exclusivo de modo SHIP) */}
      {showCombatHud &&
        isCompactViewport &&
        !isOnlinePilotMode &&
        !isAnyOverlayModalOpen &&
        combatStatusHudLayout.visible && (
        <aside
          aria-label="Indicadores compactos de Vida y Nivel"
          className="pointer-events-none fixed z-10 w-38 sm:w-44"
          style={{
            left: `${combatStatusHudLayout.xPct}%`,
            top: `${combatStatusHudLayout.yPct}%`,
            opacity: combatStatusHudLayout.opacity,
            transform: `translate(-50%, -50%) scale(${combatStatusHudLayout.scale})`,
          }}
        >
          <SciFiPanel variant="hud" className="p-2 space-y-1">
            <div className="flex items-center justify-between gap-1 text-[9px] font-mono-tabular">
              <span
                className={`inline-flex items-center gap-1 font-bold ${healthTextColorClass}`}
              >
                <GreenBadgeIcon
                  name="HEART"
                  tone={telemetry.healthPercent <= 30 ? 'rose' : 'emerald'}
                  size={13}
                />
                {telemetry.currentHp}/{telemetry.maxHp}
              </span>
              <span className="inline-flex items-center gap-0.5 text-teal-300 font-bold">
                <GreenBadgeIcon name="EXPERIENCE" tone="cyan" size={13} />
                Nv.{telemetry.level}
              </span>
            </div>
            <SciFiBar
              percent={telemetry.healthPercent}
              heightClass="h-2"
              fillClassName={healthBarColorClass}
              segmented
            />
            <SciFiBar
              percent={telemetry.levelProgressPercent}
              heightClass="h-1.5"
              useMintSpriteFill
              segmented
            />
            {(weaponHeat.temperaturePercent > 0 || weaponHeat.isOverheated) && (
              <div className="space-y-0.5 pt-0.5">
                <div className="flex items-center justify-between text-[8px] font-mono-tabular">
                  <span className={heatUi.textClass}>
                    {weaponHeat.isOverheated ? 'SOBRECALENTADO' : 'CALOR'}
                  </span>
                  <span className={heatUi.textClass}>
                    {weaponHeat.temperaturePercent}%
                  </span>
                </div>
                <SciFiBar
                  percent={weaponHeat.temperaturePercent}
                  heightClass="h-1.5"
                  fillClassName={heatUi.barClass}
                  segmented
                />
              </div>
            )}
            {economy.activeTemporalDamageReductionPercent > 0 && (
              <div className="text-[8px] font-mono-tabular text-teal-200">
                ⬡ Blindaje -{economy.activeTemporalDamageReductionPercent}%
              </div>
            )}
          </SciFiPanel>
        </aside>
      )}

      {/* Tira inferior ultra-compacta de habilidades de NAVE cuando se juega en móvil con Mando físico (exclusivo modo SHIP) */}
      {showCombatHud &&
        isCompactViewport &&
        !isOnlinePilotMode &&
        !isTouchControlsVisible &&
        !isAnyOverlayModalOpen && (
          <SciFiPanel
            variant="hud"
            className="pointer-events-none fixed bottom-2 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2 px-2.5 py-1 text-[9px] font-mono-tabular"
          >
            <span className={parryUi.textClass}>LT/B: {parryUi.label}</span>
            <span className="text-teal-800">|</span>
            <span
              className={
                effectiveAbilityStatus === 'READY' ||
                effectiveAbilityStatus === 'ACTIVE'
                  ? abilityTheme.text
                  : 'text-slate-400'
              }
            >
              A: {abilityStatusText}
            </span>
            <span className="text-teal-800">|</span>
            <span className={slot1Ui.textClass}>
              X: {slot1Ui.statusLabel}
            </span>
            {economy.isSlot2Unlocked && (
              <>
                <span className="text-teal-800">|</span>
                <span className={slot2Ui.textClass}>
                  Y: {slot2Ui.statusLabel}
                </span>
              </>
            )}
          </SciFiPanel>
        )}

      {/* HUD de Combate de NAVE (Escritorio; exclusivo de modo SHIP, personalizable desde Editor HUD) */}
      {showCombatHud &&
        !isCompactViewport &&
        !isOnlinePilotMode &&
        combatStatusHudLayout.visible && (
        <aside
          aria-label="Panel de combate: Vida, Nivel, Parry y Habilidades (Tecla V para mostrar u ocultar)"
          className="pointer-events-none fixed z-10 w-72 sm:w-80 flex flex-col gap-1.5"
          style={{
            left: `${combatStatusHudLayout.xPct}%`,
            top: `${combatStatusHudLayout.yPct}%`,
            opacity: combatStatusHudLayout.opacity,
            transform: `translate(-50%, -50%) scale(${combatStatusHudLayout.scale})`,
          }}
        >
          {/* Panel opcional de estadísticas avanzadas del tanque y familias IA */}
          {showTacticalDetails && (
            <SciFiPanel
              variant="hud"
              className="pointer-events-auto p-3 text-[10px] space-y-2"
            >
              <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-teal-500/25">
                <div className="min-w-0">
                  <span className="block text-[11px] font-semibold text-teal-50 truncate">
                    {evolution.currentEvolutionName} ({activeBranchLabel})
                  </span>
                  <span className="block text-teal-200/70 truncate">
                    {runtimeSpecs.mountCount}{' '}
                    {runtimeSpecs.mountCount === 1 ? 'cañón' : 'cañones'} · Vel.
                    Aux: x{economy.activeAuxiliarySpeedMultiplier}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTacticalDetails(false)}
                  className="p-1 rounded hover:bg-teal-900/40 cursor-pointer"
                  title="Ocultar detalles avanzados"
                >
                  <UiIcon name="CLOSE" size={12} />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5 font-mono-tabular">
                <div>
                  <span className="block text-teal-200/65">Vel.</span>
                  <span className="font-semibold text-teal-300">
                    {telemetry.speed}/{runtimeSpecs.maxSpeed}
                  </span>
                </div>
                <div>
                  <span className="block text-teal-200/65">DMG/CD</span>
                  <span className="font-semibold text-teal-50">
                    {runtimeSpecs.projectileDamage}/
                    {runtimeSpecs.weaponCooldownMs}ms
                  </span>
                </div>
                <div>
                  <span className="block text-teal-200/65">Proyectiles</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-teal-100">
                    <UiIcon name="CROSSHAIR" size={10} />
                    {telemetry.activeProjectiles}
                  </span>
                </div>
              </div>

              {/* Contadores de Familias IA (10 → Jefe) */}
              <div className="pt-1.5 border-t border-teal-500/20">
                <div className="flex items-center justify-between text-[10px] font-semibold mb-1">
                  <span className="inline-flex items-center gap-1 text-rose-300">
                    <UiIcon name="TARGET" size={11} />
                    <span>Familias IA (10 → Jefe)</span>
                  </span>
                  <span className="font-mono-tabular text-amber-300">
                    Jefes: {boss.bossesDefeatedTotal}
                  </span>
                </div>

                <div className="grid grid-cols-5 gap-1 text-[10px] font-mono-tabular text-teal-100">
                  {ACTIVE_ENEMY_ARCHETYPE_IDS.map((archetypeId) => {
                    const spec = ENEMY_ARCHETYPES[archetypeId];
                    const kills = boss.familyKillCounts[archetypeId] ?? 0;
                    const progressInCycle =
                      boss.familyKillsTowardsNextBoss[archetypeId] ?? 0;
                    const shortTag =
                      archetypeId === 'SENTINEL_SCOUT'
                        ? 'CEN'
                        : archetypeId === 'VANGUARD_STRIKER'
                          ? 'ASA'
                          : archetypeId === 'INTERCEPTOR_VELOZ'
                            ? 'INT'
                            : archetypeId === 'COLOSO_BLINDADO'
                              ? 'COL'
                              : 'FRA';
                    return (
                      <div
                        key={archetypeId}
                        title={`${spec.displayName}: ${kills} bajas (${progressInCycle}/${KILLS_PER_FAMILY_FOR_BOSS} para Jefe)`}
                        className="flex flex-col items-center gap-0.5"
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: spec.radarColorHex }}
                        />
                        <span className="text-[9px] text-teal-200/65">
                          {shortTag}
                        </span>
                        <span className="font-bold text-teal-50">
                          {progressInCycle}/{KILLS_PER_FAMILY_FOR_BOSS}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </SciFiPanel>
          )}

          {/* Bloque principal de combate con marco sci-fi Card_X3 */}
          <SciFiPanel variant="hud" className="p-3 space-y-2">
            {/* Encabezado compacto con atajo [V] y botón de detalles */}
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-teal-500/25">
              <span className="text-[11px] font-bold text-teal-50 truncate">
                {evolution.currentEvolutionName}
              </span>
              <div className="pointer-events-auto flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowTacticalDetails((prev) => !prev)}
                  className="text-[9px] font-mono-tabular px-1.5 py-0.5 rounded bg-[#05181c] hover:bg-teal-950 text-teal-200 border border-teal-500/35 transition-colors cursor-pointer"
                  title="Mostrar u ocultar estadísticas detalladas y contadores de jefes"
                >
                  {showTacticalDetails ? '- Stats' : '+ Stats'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowCombatHud(false)}
                  className="text-[9px] font-mono-tabular px-1.5 py-0.5 rounded bg-[#05181c] hover:bg-teal-950 text-teal-300 border border-teal-500/35 transition-colors cursor-pointer"
                  title="Ocultar HUD de combate (Tecla V)"
                >
                  [V]
                </button>
              </div>
            </div>

            {/* Vida del Jugador con corazones tácticos LiveGreen/Live_NotGreen y barra segmentada */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <GreenBadgeIcon
                    name="HEART"
                    tone={telemetry.healthPercent <= 30 ? 'rose' : 'emerald'}
                    size={16}
                  />
                  <span className="text-[10px] font-bold text-teal-50 truncate">
                    VIDA
                  </span>
                  <TacticalPips
                    filled={
                      telemetry.currentHp <= 0
                        ? 0
                        : Math.ceil((telemetry.healthPercent / 100) * 5)
                    }
                    total={5}
                    variant="hearts"
                    tone={telemetry.healthPercent <= 30 ? 'rose' : 'emerald'}
                    size={11}
                  />
                  {economy.activeTemporalDamageReductionPercent > 0 && (
                    <span className="px-1 py-0.2 rounded bg-teal-950/90 border border-teal-400/60 text-[9px] font-mono-tabular text-teal-200 shrink-0">
                      ⬡ -{economy.activeTemporalDamageReductionPercent}%
                    </span>
                  )}
                </div>
                <span
                  className={`text-[10px] font-mono-tabular font-semibold shrink-0 ${healthTextColorClass}`}
                >
                  {telemetry.currentHp}/{telemetry.maxHp} HP
                </span>
              </div>
              <SciFiBar
                percent={telemetry.healthPercent}
                heightClass="h-2.5"
                fillClassName={healthBarColorClass}
                segmented
              />
            </div>

            {/* Nivel y Experiencia */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <GreenBadgeIcon name="EXPERIENCE" tone="cyan" size={16} />
                  <span className="text-[10px] font-bold text-teal-50">
                    Nv. {telemetry.level}
                  </span>
                </div>
                <span className="text-[10px] font-mono-tabular text-teal-300 shrink-0">
                  {telemetry.currentLevelXp}/{telemetry.xpRequiredForNextLevel}{' '}
                  XP
                </span>
              </div>
              <SciFiBar
                percent={telemetry.levelProgressPercent}
                heightClass="h-2"
                useMintSpriteFill
                segmented
              />
            </div>

            {/* Calor del Arma y Sobrecalentamiento */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Thermometer
                    className={`w-3.5 h-3.5 shrink-0 ${heatUi.textClass}`}
                  />
                  <span className="text-[10px] font-bold text-teal-50 truncate">
                    CALOR CAÑÓN
                  </span>
                </div>
                <span
                  className={`text-[10px] font-mono-tabular font-semibold shrink-0 ${heatUi.textClass}`}
                >
                  {weaponHeat.temperaturePercent}% · {heatUi.label}
                </span>
              </div>
              <SciFiBar
                percent={weaponHeat.temperaturePercent}
                heightClass="h-2"
                fillClassName={heatUi.barClass}
                segmented
              />
            </div>

            {/* Parry [E] */}
            <div className="pt-1.5 border-t border-teal-500/20">
              <div className="flex items-center justify-between gap-2 mb-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <GreenBadgeIcon
                    name="SHIELD"
                    tone={
                      parry.status === 'WINDOW_ACTIVE' ||
                      parry.status === 'PERFECT_TRIGGERED'
                        ? 'amber'
                        : 'emerald'
                    }
                    size={16}
                  />
                  <span className="text-[10px] font-bold text-teal-50 truncate">
                    PARRY [E]
                  </span>
                </div>
                <span
                  className={`text-[10px] font-mono-tabular font-semibold shrink-0 ${parryUi.textClass}`}
                >
                  {parryUi.label}
                </span>
              </div>
              <SciFiBar
                percent={parryBarPercent}
                heightClass="h-2"
                fillClassName={parryUi.barClass}
                segmented
              />
            </div>

            {/* Habilidad Activa del Tanque [ESPACIO] — disponible desde Nivel 1 y activable por clic/ESPACIO/Mando/Móvil */}
            <button
              type="button"
              disabled={!ability.equipped}
              onClick={(e) => {
                e.currentTarget.blur();
                handleActivateSpecialAbility();
              }}
              className={`pointer-events-auto w-full text-left pt-2 px-2 pb-1.5 rounded-lg border transition-colors cursor-pointer disabled:opacity-50 ${
                effectiveAbilityStatus === 'ACTIVE'
                  ? 'bg-sky-950/60 border-sky-300/80 shadow-[0_0_12px_rgba(56,189,248,0.28)]'
                  : effectiveAbilityStatus === 'READY'
                    ? `bg-[#05161c]/90 hover:bg-[#08222b] ${abilityCardBorder}`
                    : 'bg-[#041014]/80 border-slate-800/80'
              }`}
              title={
                ability.equipped
                  ? `${ability.name} [ESPACIO] · ${abilityStatusText}`
                  : 'Sin habilidad activa equipada'
              }
            >
              <div className="flex items-center gap-2.5">
                <SkillArtIcon
                  abilityKind={ability.kind}
                  locked={!ability.equipped}
                  active={effectiveAbilityStatus === 'ACTIVE'}
                  dimmed={effectiveAbilityStatus === 'COOLDOWN'}
                  size={34}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1.5 mb-1">
                    <span className="text-[10px] font-bold text-teal-50 truncate">
                      {ability.equipped
                        ? `${ability.name} [ESPACIO]`
                        : 'HABILIDAD [ESPACIO]'}
                    </span>
                    <span
                      className={`text-[10px] font-mono-tabular font-semibold shrink-0 ${
                        effectiveAbilityStatus === 'ACTIVE' ||
                        effectiveAbilityStatus === 'READY'
                          ? abilityTheme.text
                          : 'text-slate-400'
                      }`}
                    >
                      {abilityStatusText}
                    </span>
                  </div>
                  <SciFiBar
                    percent={abilityBarPercent}
                    heightClass="h-2"
                    fillClassName={abilityBarColor}
                    segmented
                  />
                  {effectiveAbilityStatus === 'ACTIVE' &&
                    ability.kind === 'ENERGY_SHIELD' && (
                      <div className="mt-1 text-[10px] font-mono-tabular text-emerald-300">
                        Escudo: {ability.shieldCurrent}/{ability.shieldMax} HP
                      </div>
                    )}
                </div>
              </div>
            </button>

            {/* Ranuras Auxiliares / Únicas de Jefes: [1] y [2] con iconos 64x64 reales */}
            <div className="pt-1.5 border-t border-teal-500/20 grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => handleActivateAuxiliarySlot('SLOT_1')}
                className={`pointer-events-auto text-left p-2 rounded-lg bg-[#051518]/95 border transition-colors cursor-pointer ${slot1Ui.borderClass}`}
                title={
                  slot1Skill
                    ? `Tecla [1]: ${slot1Skill.name} (${slot1Ui.statusLabel})`
                    : 'Ranura 1 vacía · Equipa una habilidad en la Máquina o el Inventario'
                }
              >
                <div className="flex items-center gap-2 mb-1.5">
                  <SkillArtIcon
                    skillId={slot1State.skillId}
                    active={slot1State.status === 'ACTIVE'}
                    dimmed={slot1State.status === 'COOLDOWN'}
                    size={28}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1 font-mono-tabular text-[9px]">
                      <span className="font-bold text-amber-300">[1]</span>
                      <span
                        className={`font-semibold truncate ${slot1Ui.textClass}`}
                      >
                        {slot1Ui.statusLabel}
                      </span>
                    </div>
                    <div className="text-[10px] font-semibold text-teal-50 truncate">
                      {slot1Skill ? slot1Skill.name : 'Vacía'}
                    </div>
                  </div>
                </div>
                <SciFiBar
                  percent={slot1Ui.barPercent}
                  heightClass="h-1"
                  fillClassName={slot1Ui.barClass}
                />
              </button>

              <button
                type="button"
                onClick={() => handleActivateAuxiliarySlot('SLOT_2')}
                className={`pointer-events-auto text-left p-2 rounded-lg bg-[#051518]/95 border transition-colors cursor-pointer ${slot2Ui.borderClass}`}
                title={
                  !economy.isSlot2Unlocked
                    ? 'Tecla [2] bloqueada en el tanque inicial (evoluciona en Nivel 5 para desbloquear)'
                    : slot2Skill
                      ? `Tecla [2]: ${slot2Skill.name} (${slot2Ui.statusLabel})`
                      : 'Ranura 2 vacía · Equipa una habilidad en la Máquina o el Inventario'
                }
              >
                <div className="flex items-center gap-2 mb-1.5">
                  <SkillArtIcon
                    skillId={slot2State.skillId}
                    locked={!economy.isSlot2Unlocked}
                    active={slot2State.status === 'ACTIVE'}
                    dimmed={slot2State.status === 'COOLDOWN'}
                    size={28}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1 font-mono-tabular text-[9px]">
                      <span
                        className={`font-bold ${
                          economy.isSlot2Unlocked
                            ? 'text-violet-300'
                            : 'text-slate-500'
                        }`}
                      >
                        [2]
                      </span>
                      <span
                        className={`font-semibold truncate ${slot2Ui.textClass}`}
                      >
                        {slot2Ui.statusLabel}
                      </span>
                    </div>
                    <div className="text-[10px] font-semibold text-teal-50 truncate">
                      {!economy.isSlot2Unlocked
                        ? 'Bloqueada'
                        : slot2Skill
                          ? slot2Skill.name
                          : 'Vacía'}
                    </div>
                  </div>
                </div>
                <SciFiBar
                  percent={slot2Ui.barPercent}
                  heightClass="h-1"
                  fillClassName={slot2Ui.barClass}
                />
              </button>
            </div>

            {/* Combate en Nave: Láser Melee [Clic Izq] · Cañón [Clic Der] · Lanzadores [Q]/[C] */}
            {(() => {
              const sc = telemetry.shipCombat;
              const meleeReady = !sc || sc.meleeCooldownRemainingMs <= 0;
              const grenadeCharges = sc ? sc.stunGrenadeCharges : 2;
              const grenadeMax = sc ? sc.stunGrenadeMaxCharges : 2;
              const grenadeCd = sc ? sc.stunGrenadeCooldownRemainingMs : 0;
              const mineCharges = sc ? sc.stunMineCharges : 2;
              const mineMax = sc ? sc.stunMineMaxCharges : 2;
              const mineCd = sc ? sc.stunMineCooldownRemainingMs : 0;
              const activeMines = sc ? sc.activeStunMinesCount : 0;
              return (
                <div className="pt-1.5 border-t border-teal-500/20 space-y-1.5">
                  <div className="flex items-center justify-between text-[9px] text-teal-200/75">
                    <span className="font-semibold text-cyan-300">⚔ Izq: Láser · ⌖ Der: Cañón</span>
                    <span className="font-mono-tabular text-amber-200/80">
                      Minas: {activeMines}/3
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        handleTouchAction('SHIP_MELEE');
                      }}
                      className={`pointer-events-auto px-1.5 py-1.5 rounded-lg border text-left transition-all cursor-pointer ${
                        meleeReady
                          ? 'bg-cyan-950/65 border-cyan-400/60 hover:bg-cyan-900/60'
                          : 'bg-[#041014]/85 border-slate-700/70 opacity-75'
                      }`}
                      title="Láser cuerpo a cuerpo (Clic Izq.)"
                    >
                      <div className="flex items-center justify-between font-mono-tabular text-[9px]">
                        <span className="font-bold text-cyan-300">⚔ IZQ</span>
                        <span className={meleeReady ? 'text-emerald-300 font-bold' : 'text-slate-400'}>
                          {meleeReady ? 'OK' : `${(sc!.meleeCooldownRemainingMs / 1000).toFixed(1)}s`}
                        </span>
                      </div>
                      <div className="text-[10px] font-semibold text-teal-50 truncate">Láser</div>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        handleTouchAction('STUN_GRENADE');
                      }}
                      className={`pointer-events-auto px-1.5 py-1.5 rounded-lg border text-left transition-all cursor-pointer ${
                        grenadeCharges > 0 && grenadeCd <= 0
                          ? 'bg-sky-950/65 border-sky-400/60 hover:bg-sky-900/60'
                          : 'bg-[#041014]/85 border-slate-700/70 opacity-75'
                      }`}
                      title="Granada aturdidora [Q]"
                    >
                      <div className="flex items-center justify-between font-mono-tabular text-[9px]">
                        <span className="font-bold text-sky-300">⚡ [Q]</span>
                        <span className={grenadeCharges > 0 ? 'text-sky-200 font-bold' : 'text-slate-400'}>
                          {grenadeCd > 0 ? `${(grenadeCd / 1000).toFixed(1)}s` : `${grenadeCharges}/${grenadeMax}`}
                        </span>
                      </div>
                      <div className="text-[10px] font-semibold text-teal-50 truncate">Granada</div>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        handleTouchAction('STUN_MINE');
                      }}
                      className={`pointer-events-auto px-1.5 py-1.5 rounded-lg border text-left transition-all cursor-pointer ${
                        mineCharges > 0 && mineCd <= 0
                          ? 'bg-amber-950/60 border-amber-400/60 hover:bg-amber-900/55'
                          : 'bg-[#041014]/85 border-slate-700/70 opacity-75'
                      }`}
                      title="Mina aturdidora [C]"
                    >
                      <div className="flex items-center justify-between font-mono-tabular text-[9px]">
                        <span className="font-bold text-amber-300">⬡ [C]</span>
                        <span className={mineCharges > 0 ? 'text-amber-200 font-bold' : 'text-slate-400'}>
                          {mineCd > 0 ? `${(mineCd / 1000).toFixed(1)}s` : `${mineCharges}/${mineMax}`}
                        </span>
                      </div>
                      <div className="text-[10px] font-semibold text-teal-50 truncate">Mina</div>
                    </button>
                  </div>
                </div>
              );
            })()}
          </SciFiPanel>
        </aside>
      )}

      {/* Minimapa táctico con marco Card_X3 (personalizable desde Editor HUD) */}
      {showMinimap && !isAnyOverlayModalOpen && minimapHudLayout.visible && (
        <aside
          aria-label="Minimapa táctico en esquina (Tecla M para mostrar u ocultar)"
          className="pointer-events-none fixed z-10 flex flex-col items-end"
          style={{
            left: `${minimapHudLayout.xPct}%`,
            top: `${minimapHudLayout.yPct}%`,
            opacity: minimapHudLayout.opacity,
            transform: `translate(-50%, -50%) scale(${minimapHudLayout.scale})`,
          }}
        >
          <SciFiPanel variant="hud" className="p-2 sm:p-2.5">
            <div className="flex items-center justify-between gap-2 mb-1 text-[9px] sm:text-[10px] text-teal-200/75">
              <span className="inline-flex items-center gap-1.5 font-semibold text-teal-50">
                <GreenBadgeIcon name="MARKER" tone="cyan" size={15} />
                <span>{isCompactViewport ? 'Mapa' : 'Mapa [M]'}</span>
              </span>
              <span className="font-mono-tabular text-[9px] text-teal-300">
                IA: {telemetry.activeEnemies}
              </span>
            </div>

            {/* Mini-mapa geométrico pequeño en esquina */}
            <div
              className={`relative rounded-lg bg-[#041114]/95 border border-teal-400/45 overflow-hidden ${
                isCompactViewport
                  ? 'w-20 h-20'
                  : 'w-28 h-28 sm:w-32 sm:h-32'
              }`}
            >
              {/* Líneas de cuadrícula del radar */}
              <div className="absolute inset-0 grid grid-cols-4 grid-rows-4 pointer-events-none">
                {Array.from({ length: 16 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="border-[0.5px] border-teal-500/20"
                  />
                ))}
              </div>

              {/* Perímetro de Aegis-Hex (modo estación) o Zona Segura circular (clásico/offline) */}
              {stationMinimap ? (
                <>
                  <div
                    className="absolute border border-sky-400/85 bg-slate-900/75"
                    style={{
                      left: `${stationMinimap.hull.leftPct}%`,
                      top: `${stationMinimap.hull.topPct}%`,
                      width: `${stationMinimap.hull.widthPct}%`,
                      height: `${stationMinimap.hull.heightPct}%`,
                    }}
                  />
                  {stationMinimap.rooms.map((room) => (
                    <div
                      key={room.id}
                      className="absolute border-[0.5px]"
                      style={{
                        left: `${room.leftPct}%`,
                        top: `${room.topPct}%`,
                        width: `${room.widthPct}%`,
                        height: `${room.heightPct}%`,
                        borderColor: `${room.accentColorHex}99`,
                        backgroundColor: `${room.accentColorHex}22`,
                      }}
                    />
                  ))}
                  <div
                    className="absolute bg-sky-300/90"
                    style={{
                      left: `${stationMinimap.shield.leftPct}%`,
                      top: `${stationMinimap.shield.topPct}%`,
                      width: `${stationMinimap.shield.widthPct}%`,
                      height: `${Math.max(1.2, stationMinimap.shield.heightPct)}%`,
                    }}
                  />
                </>
              ) : (
                <div
                  className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-teal-300/85 bg-teal-400/15"
                  style={{
                    left: `${safeZoneRadarLeftPercent}%`,
                    top: `${safeZoneRadarTopPercent}%`,
                    width: `${safeZoneRadarWidthPercent}%`,
                    height: `${safeZoneRadarHeightPercent}%`,
                  }}
                />
              )}

              {/* Marcadores diferenciados de las 5 clases de tanques enemigos activos */}
              {telemetry.enemyRadarPoints.map((enemyPt) => {
                const ex = Math.min(
                  100,
                  Math.max(0, (enemyPt.x / telemetry.worldWidth) * 100)
                );
                const ey = Math.min(
                  100,
                  Math.max(0, (enemyPt.y / telemetry.worldHeight) * 100)
                );
                const spec = ENEMY_ARCHETYPES[enemyPt.archetypeId];
                const sizeShapeClass =
                  enemyPt.archetypeId === 'COLOSO_BLINDADO'
                    ? 'w-2.5 h-2.5 rounded-sm'
                    : enemyPt.archetypeId === 'INTERCEPTOR_VELOZ'
                      ? 'w-1.5 h-1.5 rotate-45 rounded-[1px]'
                      : enemyPt.archetypeId === 'FRANCOTIRADOR'
                        ? 'w-2 h-2 rotate-45 rounded-[1px]'
                        : enemyPt.archetypeId === 'VANGUARD_STRIKER'
                          ? 'w-2 h-2 rounded-full'
                          : 'w-1.5 h-1.5 rounded-full';
                return (
                  <div
                    key={enemyPt.id}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 ${sizeShapeClass} ${
                      enemyPt.aiState !== 'PATROL'
                        ? 'ring-2 ring-white/50'
                        : ''
                    }`}
                    style={{
                      left: `${ex}%`,
                      top: `${ey}%`,
                      backgroundColor: spec?.radarColorHex ?? '#f43f5e',
                    }}
                  />
                );
              })}

              {/* Marcador de advertencia previa de aparición de Jefe en el radar */}
              {boss.spawnWarning && (
                <div
                  className="absolute w-3.5 h-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-yellow-300 animate-ping"
                  style={{
                    left: `${Math.min(100, Math.max(0, (boss.spawnWarning.x / telemetry.worldWidth) * 100))}%`,
                    top: `${Math.min(100, Math.max(0, (boss.spawnWarning.y / telemetry.worldHeight) * 100))}%`,
                  }}
                />
              )}

              {/* Marcador especial del Jefe Activo en el radar */}
              {activeBoss && (
                <div
                  title={`JEFE: ${activeBoss.displayName}`}
                  className="absolute w-3.5 h-3.5 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[2px] ring-2 ring-yellow-300 animate-pulse"
                  style={{
                    left: `${Math.min(100, Math.max(0, (activeBoss.positionX / telemetry.worldWidth) * 100))}%`,
                    top: `${Math.min(100, Math.max(0, (activeBoss.positionY / telemetry.worldHeight) * 100))}%`,
                    backgroundColor: activeBoss.radarColorHex,
                  }}
                />
              )}

              {/* Naves estacionadas en el Hangar de Aegis-Hex (cuando su dueño está a pie) */}
              {isOnlineStationActive &&
                onlineExtras.players
                  .filter((p) => p.isShipDocked && p.controlMode === 'PILOT')
                  .map((docked) => {
                    const sx = Math.min(
                      100,
                      Math.max(0, (docked.shipX / telemetry.worldWidth) * 100)
                    );
                    const sy = Math.min(
                      100,
                      Math.max(0, (docked.shipY / telemetry.worldHeight) * 100)
                    );
                    return (
                      <div
                        key={`docked-${docked.sessionId}`}
                        title={`Nave de ${docked.name} (Atracada)`}
                        className="absolute w-1.5 h-1.5 -translate-x-1/2 -translate-y-1/2 rounded-[1px] border border-amber-300/90"
                        style={{
                          left: `${sx}%`,
                          top: `${sy}%`,
                          backgroundColor: `${docked.colorHex}88`,
                        }}
                      />
                    );
                  })}

              {/* Jugadores aliados en modo ONLINE_COOP */}
              {sessionMode === 'ONLINE_COOP' &&
                onlineExtras.players
                  .filter((p) => !p.isLocal)
                  .map((ally) => {
                    const ax = Math.min(
                      100,
                      Math.max(0, (ally.x / telemetry.worldWidth) * 100)
                    );
                    const ay = Math.min(
                      100,
                      Math.max(0, (ally.y / telemetry.worldHeight) * 100)
                    );
                    return (
                      <div
                        key={ally.sessionId}
                        title={`${ally.name} (${ally.controlMode === 'PILOT' ? 'Piloto' : `Nv.${ally.level}`})`}
                        className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full ring-1 ring-white/75 ${
                          ally.controlMode === 'PILOT' ? 'w-1.5 h-1.5' : 'w-2 h-2'
                        }`}
                        style={{
                          left: `${ax}%`,
                          top: `${ay}%`,
                          backgroundColor: ally.colorHex,
                          opacity: ally.connected ? 1 : 0.4,
                        }}
                      />
                    );
                  })}

              {/* Posición actual del jugador en tiempo real */}
              <div
                className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full ${
                  isOnlinePilotMode
                    ? 'w-2 h-2 bg-emerald-300 ring-2 ring-cyan-200/80'
                    : 'w-2.5 h-2.5 bg-teal-300 ring-2 ring-teal-200/70'
                }`}
                style={{
                  left: `${radarPercentX}%`,
                  top: `${radarPercentY}%`,
                }}
              />
            </div>

            <div className="mt-1 flex items-center justify-between text-[9px] font-mono-tabular text-teal-200/70">
              <span>
                {telemetry.positionX}, {telemetry.positionY}
              </span>
              <span>{telemetry.cameraZoom.toFixed(2)}x</span>
            </div>
          </SciFiPanel>
        </aside>
      )}

      {/* Sugerencia contextual breve de primer uso (descartable, no bloqueante) */}
      {!isAnyOverlayModalOpen && !telemetry.isDefeated && !isTouchControlsVisible && (
        isOnlineStationActive && isOnlinePilotMode ? (
          !dismissedPilotHint && (
            <div className="pointer-events-none fixed bottom-28 left-1/2 -translate-x-1/2 z-10 px-2">
              <div className="pointer-events-auto inline-flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-[#041317]/92 border border-emerald-400/45 shadow-lg text-[11px] text-teal-100 whitespace-nowrap">
                <span className="text-emerald-300 font-bold">⇅ Rueda</span>
                <span>Cambiar arma</span>
                <span className="text-teal-500/60">·</span>
                <span className="text-amber-300 font-bold">★ 4º golpe</span>
                <span>Remate fuerte</span>
                <span className="text-teal-500/60">·</span>
                <span className="text-cyan-300 font-bold">[Shift]</span>
                <span>Esquiva</span>
                <button
                  type="button"
                  onClick={() => dismissContextualHint('PILOT')}
                  className="ml-1 px-1.5 py-0.5 rounded bg-teal-900/60 hover:bg-teal-800/80 text-[10px] font-bold text-teal-200 cursor-pointer"
                  aria-label="Ocultar pista de combate a pie"
                >
                  ✕
                </button>
              </div>
            </div>
          )
        ) : (
          !dismissedShipHint && (
            <div className="pointer-events-none fixed bottom-4 left-1/2 -translate-x-1/2 z-10 px-2">
              <div className="pointer-events-auto inline-flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-[#041317]/92 border border-cyan-400/45 shadow-lg text-[11px] text-teal-100 whitespace-nowrap">
                <span className="text-cyan-300 font-bold">⚔ Clic Izq</span>
                <span>Láser</span>
                <span className="text-teal-500/60">·</span>
                <span className="text-emerald-300 font-bold">⌖ Clic Der</span>
                <span>Cañón</span>
                <span className="text-teal-500/60">·</span>
                <span className="text-sky-300 font-bold">⚡ [Q]</span>
                <span>Granada</span>
                <span className="text-teal-500/60">·</span>
                <span className="text-amber-300 font-bold">⬡ [C]</span>
                <span>Mina</span>
                <button
                  type="button"
                  onClick={() => dismissContextualHint('SHIP')}
                  className="ml-1 px-1.5 py-0.5 rounded bg-teal-900/60 hover:bg-teal-800/80 text-[10px] font-bold text-teal-200 cursor-pointer"
                  aria-label="Ocultar pista de combate en nave"
                >
                  ✕
                </button>
              </div>
            </div>
          )
        )
      )}

      {/* HUD Contextual de Combate Terrestre del Piloto (exclusivo de modo PILOT) */}
      {isOnlineStationActive &&
        isOnlinePilotMode &&
        showCombatHud &&
        !isAnyOverlayModalOpen && (
          <PilotCombatHud
            localPlayer={
              onlineSession.players.find(
                (p) => p.sessionId === onlineSession.localSessionId
              ) ?? null
            }
            assignedBayCode={onlineExtras.assignedBayCode}
            currentSpaceLabel={onlineExtras.currentSpaceLabel}
            isShipPassivelyRepairing={onlineExtras.isShipPassivelyRepairing}
            weaponSwitchToast={onlineExtras.pilotWeaponSwitchToast ?? null}
            isCompactViewport={isCompactViewport}
            isTouchControlsVisible={isTouchControlsVisible}
            onCombatAction={handlePilotCombatAction}
            onOpenArsenal={
              onlineExtras.nearbyStationTerminal === 'ARSENAL_CONSOLE'
                ? handleOpenNearbyStation
                : undefined
            }
            onHideHud={() => setShowCombatHud(false)}
          />
        )}

      {/* Controles Táctiles Twin-Stick para Teléfonos y Tablets (se ocultan al usar mando físico o abrir menús) */}
      <MobileTouchControls
        visible={isTouchControlsVisible}
        parry={parry}
        ability={ability}
        slot1State={slot1State}
        slot2State={slot2State}
        isSlot2Unlocked={economy.isSlot2Unlocked}
        shipCombat={telemetry.shipCombat}
        nearbyStation={economy.nearbyStation}
        nearbyStationName={economy.nearbyStationName}
        nearbyStationTerminalName={
          isOnlineStationActive ? onlineExtras.nearbyStationTerminalName : null
        }
        controlMode={isOnlineStationActive ? onlineExtras.controlMode : 'SHIP'}
        activePilotWeaponSlot={
          onlineSession.players.find(
            (p) => p.sessionId === onlineSession.localSessionId
          )?.activePilotWeaponSlot ?? 'SLOT_1'
        }
        embarkPromptLabel={
          isOnlineStationActive ? onlineExtras.embarkPromptText : null
        }
        canToggleEmbark={
          isOnlineStationActive ? onlineExtras.canToggleEmbark : false
        }
        allowAutoTargetLock={
          sessionMode === 'OFFLINE' || isLocalOfflineStation
        }
        lockedTargetInfo={
          sessionMode === 'OFFLINE' || isLocalOfflineStation
            ? mobileLockedTarget
            : null
        }
        onCycleTargetLock={handleCycleOfflineTargetLock}
        isShortLandscape={deviceProfile.isShortLandscape}
        isVeryNarrow={deviceProfile.isVeryNarrow}
        onToggleEmbark={handleToggleEmbark}
        onMoveChange={handleTouchMove}
        onAimChange={handleTouchAim}
        onTriggerAction={handleTouchAction}
        onBlockHoldChange={handleTouchBlockHoldChange}
        onOpenNearbyStation={handleOpenNearbyStation}
      />
        </>
      )}

      {/* Modal de Ajustes: Cámara, HUD, Mapa, Evoluciones y Controles */}
      {showControlsGuide && (
        <section
          aria-modal="true"
          role="dialog"
          aria-label="Ajustes de cámara, HUD, evoluciones y controles"
          className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-[#02080a]/82 backdrop-blur-sm p-1.5 sm:p-4"
        >
          <SciFiPanel
            variant="modal"
            className="w-full max-w-lg max-h-[95dvh] sm:max-h-[calc(100dvh-2rem)] overflow-y-auto touch-scroll-y scifi-scroll p-3.5 sm:p-6 space-y-3.5 sm:space-y-4"
          >
            <div className="flex items-start justify-between gap-2.5 pb-2.5 sm:pb-3 border-b border-teal-500/25">
              <div className="flex items-center gap-2.5 min-w-0">
                <GreenBadgeIcon
                  name="OPTIONS"
                  tone="emerald"
                  size={32}
                  className="shrink-0"
                />
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-base font-bold text-teal-50 truncate">
                    Configuración y Controles
                  </h2>
                  <p className="text-[11px] text-teal-200/70 truncate">
                    Personaliza tu HUD, cámara, mapa y controles
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowControlsGuide(false)}
                className="p-1 rounded-lg hover:scale-105 transition-transform cursor-pointer shrink-0"
                aria-label="Cerrar ajustes"
              >
                <GreenBadgeIcon name="CLOSE" tone="slate" size={22} />
              </button>
            </div>

            {/* Acción destacada: Editor interactivo de HUD */}
            <div className="rounded-xl border border-amber-400/50 bg-amber-950/30 p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-amber-200">
                  <Sliders className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <span>Diseño del HUD Personalizable</span>
                </div>
                <p className="text-[11px] text-amber-100/80 mt-0.5 leading-snug">
                  Arrastra joysticks, botones táctiles, vida y minimapa para ajustar posición, tamaño y opacidad en móvil o PC.
                </p>
              </div>
              <SciFiButton
                size="sm"
                tone="amber"
                onClick={() => {
                  setShowControlsGuide(false);
                  setShowHudEditor(true);
                }}
                data-testid="settings-open-hud-editor-btn"
                className="shrink-0 w-full sm:w-auto"
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>Editar HUD</span>
              </SciFiButton>
            </div>

            {/* Configuración de cámara dedicada para PVP Online y PVP vs CPU */}
            <PvpCameraSettingsControl variant="settings" />

            {/* Apuntado móvil dedicado para Arena Medieval (Automático por defecto, cambiable a Manual) */}
            <div
              className="rounded-xl border border-amber-500/45 bg-amber-950/25 p-3 space-y-2.5"
              data-testid="settings-medieval-mobile-aim-card"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-amber-200">
                    <Swords className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <span>Arena Medieval · Apuntado en Celulares</span>
                  </div>
                  <p className="text-[11px] text-amber-100/80 mt-0.5 leading-snug">
                    {medievalMobileAim.isAutoAim
                      ? 'Automático activo: tu gladiador orienta cada ataque (Normal, Fuerte y Especial) hacia el objetivo enemigo.'
                      : 'Manual activo: controla la dirección de tu gladiador con el pad táctil derecho de apuntado.'}
                  </p>
                </div>
                <span className="shrink-0 px-2 py-0.5 rounded bg-black/50 border border-amber-400/45 text-[10px] font-mono-tabular font-bold text-amber-200 uppercase">
                  {medievalMobileAim.isAutoAim ? 'Auto' : 'Manual'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => medievalMobileAim.setMode('AUTO')}
                  data-testid="settings-medieval-aim-auto"
                  aria-pressed={medievalMobileAim.isAutoAim}
                  className={`py-2 px-3 rounded-lg border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    medievalMobileAim.isAutoAim
                      ? 'border-emerald-400 bg-emerald-950/80 text-emerald-100 shadow-[0_0_12px_rgba(16,185,129,0.28)]'
                      : 'border-stone-700/80 bg-black/40 text-stone-300 hover:border-amber-400/50'
                  }`}
                >
                  <Crosshair className="w-3.5 h-3.5 shrink-0" />
                  <span>Automático</span>
                </button>
                <button
                  type="button"
                  onClick={() => medievalMobileAim.setMode('MANUAL')}
                  data-testid="settings-medieval-aim-manual"
                  aria-pressed={!medievalMobileAim.isAutoAim}
                  className={`py-2 px-3 rounded-lg border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    !medievalMobileAim.isAutoAim
                      ? 'border-cyan-400 bg-cyan-950/80 text-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.28)]'
                      : 'border-stone-700/80 bg-black/40 text-stone-300 hover:border-amber-400/50'
                  }`}
                >
                  <Compass className="w-3.5 h-3.5 shrink-0" />
                  <span>Manual</span>
                </button>
              </div>
            </div>

            {/* Instalación como App (PWA) en PC y móviles */}
            <PWAInstallButton variant="settings" />

            <div
              className={`px-3 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                inputDevice.connected
                  ? 'bg-emerald-950/55 border-emerald-400/55 text-emerald-200'
                  : 'bg-[#051518]/90 border-teal-500/25 text-teal-100'
              }`}
            >
              <span className="truncate">
                {inputDevice.connected
                  ? `Mando detectado: ${inputDevice.id ?? 'Controlador estándar'}`
                  : `Entorno detectado: ${deviceProfile.platformLabel} (${deviceProfile.viewportWidth}×${deviceProfile.viewportHeight})`}
              </span>
              <span className="font-mono-tabular text-[10px] shrink-0 px-1.5 py-0.5 rounded bg-[#041013] border border-teal-500/35 text-teal-200">
                {inputDevice.activeInputMode === 'GAMEPAD'
                  ? 'MANDO'
                  : deviceProfile.isTouchPreferred
                    ? deviceProfile.deviceClass === 'TABLET'
                      ? 'TABLET'
                      : 'MÓVIL'
                    : 'PC'}
              </span>
            </div>

            {/* Controles rápidos de Cámara (Alejar / Acercar) y Evoluciones */}
            {!isInMainMenu && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-lg bg-[#051518]/90 border border-teal-500/25">
                  <SciFiButton
                    size="sm"
                    onClick={handleZoomOut}
                    title="Alejar cámara"
                  >
                    <UiIcon name="MINUS" size={12} />
                    <span>Alejar</span>
                  </SciFiButton>
                  <span className="font-mono-tabular text-[11px] font-semibold text-teal-200">
                    {telemetry.cameraZoom.toFixed(2)}x
                  </span>
                  <SciFiButton
                    size="sm"
                    onClick={handleZoomIn}
                    title="Acercar cámara"
                  >
                    <UiIcon name="PLUS" size={12} />
                    <span>Acercar</span>
                  </SciFiButton>
                </div>

                <SciFiButton
                  size="sm"
                  tone={evolution.hasAvailableEvolution ? 'amber' : 'mint'}
                  disabled={telemetry.isDefeated}
                  onClick={() => {
                    setShowControlsGuide(false);
                    handleToggleEvolutionTree();
                  }}
                  className="w-full h-full"
                  title="Abrir o cerrar el Árbol de Evoluciones"
                >
                  <UiIcon
                    name="TREE"
                    size={14}
                    filter={
                      evolution.hasAvailableEvolution
                        ? 'hue-rotate(-128deg) saturate(1.8) brightness(1.15)'
                        : undefined
                    }
                  />
                  <span>
                    {evolution.hasAvailableEvolution
                      ? isTouchDevice
                        ? 'Evolución lista!'
                        : 'Evolución [T]!'
                      : isTouchDevice
                        ? 'Árbol Evoluciones'
                        : 'Evoluciones [T]'}
                  </span>
                </SciFiButton>
              </div>
            )}

            {/* Preferencias rápidas usando interruptores deslizantes Switch_2Green */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <SciFiSwitch
                checked={showCombatHud}
                onChange={() => setShowCombatHud((prev) => !prev)}
                label={isTouchDevice ? 'HUD' : 'HUD [V]'}
              />
              <SciFiSwitch
                checked={showMinimap}
                onChange={() => setShowMinimap((prev) => !prev)}
                label={isTouchDevice ? 'Mapa' : 'Mapa [M]'}
              />
              <SciFiSwitch
                checked={!isAudioMuted}
                onChange={handleToggleAudioMute}
                label="Música"
              />
            </div>

            <div className="space-y-3 text-xs">
              {deviceProfile.isTouchPreferred && (
                <div>
                  <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-300 mb-1.5">
                    <span>◈</span>
                    <span>Controles Táctiles (Móvil / Tablet)</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {[
                      ['🕹 Mover / Apuntar y Disparar', 'Joysticks Izq. / Der.'],
                      ['⌖ Botón APUNTAR (Offline)', 'Fija al enemigo cercano / cambia'],
                      ['✦ Habilidad / Dash / Láser', 'Botones táctiles derechos'],
                      ['⇅ Munición / Armas', 'Botón rápido en pantalla'],
                    ].map(([action, binding]) => (
                      <div
                        key={action}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#051518]/90 border border-amber-400/25"
                      >
                        <span className="text-teal-100/90">{action}</span>
                        <span className="font-mono-tabular text-[10px] font-semibold text-amber-300 text-right shrink-0">
                          {binding}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-cyan-300 mb-1.5">
                  <span>▲</span>
                  <span>Combate en Nave</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {(deviceProfile.isTouchPreferred
                    ? [
                        ['⌖ Cañones de energía', 'Joystick Der. / Tocar si fijado'],
                        ['⚔ Láser / Parry', 'Botón LÁSER / PARRY'],
                        ['⚡ Granada / Mina', 'Botones GRN / MIN'],
                        ['✦ Habilidad de chasis', 'Botón Habilidad'],
                        ['⚙ Auxiliares 1 / 2', 'Botones [1] / [2]'],
                        ['⌖ Fijar Objetivo (Offline)', 'Botón APUNTAR'],
                      ]
                    : [
                        ['⚔ Láser cuerpo a cuerpo', 'Clic Izq. · RB'],
                        ['⌖ Cañones de energía', 'Clic Der. · RT / R2'],
                        ['⚡ Granada aturdidora', '[Q]'],
                        ['⬡ Mina aturdidora', '[C]'],
                        ['⛨ Parry defensivo', '[E] · LT / B (○)'],
                        ['✦ Habilidad / Dash PVP', '[ESPACIO] · [SHIFT]'],
                        ['⚙ Auxiliares / Balas PVP', '[1][2] · Rueda Ratón'],
                        ['◎ Mapa / HUD / Árbol', '[M] · [V] · [T]'],
                      ]
                  ).map(([action, binding]) => (
                    <div
                      key={action}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#051518]/90 border border-cyan-500/20"
                    >
                      <span className="text-teal-100/90">{action}</span>
                      <span className="font-mono-tabular text-[10px] font-semibold text-cyan-300 text-right shrink-0">
                        {binding}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-300 mb-1.5">
                  <span>⚔</span>
                  <span>Combate a Pie (Estación)</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {(deviceProfile.isTouchPreferred
                    ? [
                        ['⇅ Cambiar arma equipada', 'Botón ⇅ ARMA / [1][2]'],
                        ['★ Ataque / Pesado / Patada', 'Botones táctiles'],
                        ['⛨ Bloqueo / Parry / Esquiva', 'BLOQ · PARRY · DASH'],
                        ['▲ Embarcar / Terminal', 'Botón contextual izq.'],
                      ]
                    : [
                        ['⇅ Cambiar arma equipada', 'Rueda Ratón · [1][2][3]'],
                        ['★ Ataque / Combo 4 golpes', 'Clic Izq. (4º = Remate)'],
                        ['⚡ Ataque pesado / Patada', '[Q]/[Esp] · [C]/[V]'],
                        ['⛨ Bloqueo / Parry', 'Clic Der. · [E]'],
                        ['⇢ Esquiva táctica', '[Shift] · A (✕)'],
                        ['▲ Embarcar / Terminal', '[F] · LB / L1'],
                      ]
                  ).map(([action, binding]) => (
                    <div
                      key={action}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#051518]/90 border border-emerald-500/20"
                    >
                      <span className="text-teal-100/90">{action}</span>
                      <span className="font-mono-tabular text-[10px] font-semibold text-emerald-300 text-right shrink-0">
                        {binding}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-teal-500/25 text-[11px]">
              <SciFiButton size="sm" onClick={cycleTouchControlsMode}>
                <span>
                  Táctil:{' '}
                  {touchControlsMode === 'AUTO'
                    ? 'Auto'
                    : touchControlsMode === 'ON'
                      ? 'Siempre activo'
                      : 'Oculto'}
                </span>
              </SciFiButton>
              <SciFiButton
                size="sm"
                tone="mint"
                onClick={() => setShowControlsGuide(false)}
              >
                <UiIcon name="CHECK" size={13} />
                <span>Entendido</span>
              </SciFiButton>
            </div>
          </SciFiPanel>
        </section>
      )}

      {/* Panel Desplegable de Inspección de Arquitectura Modular y Pruebas (oculto por defecto) */}
      {showArchitecturePanel && (
        <section className="pointer-events-auto fixed top-12 right-2 sm:right-4 z-20 w-[calc(100vw-1rem)] sm:w-[28rem] max-h-[calc(100dvh-3.75rem)] overflow-y-auto touch-scroll-y p-4 rounded-xl bg-slate-950/95 backdrop-blur-md border border-slate-800 text-xs text-slate-300 shadow-2xl space-y-3.5">
          <div className="flex items-center justify-between pb-2.5 border-b border-slate-800">
            <h3 className="text-sm font-semibold text-slate-100">
              Arquitectura Modular y Pruebas
            </h3>
            <button
              type="button"
              onClick={() => setShowArchitecturePanel(false)}
              className="text-slate-400 hover:text-slate-100 transition-colors cursor-pointer"
            >
              Cerrar
            </button>
          </div>

          {/* FASE 2: HABILIDADES ADICIONALES REALES (TECLAS 1 Y 2), RANURA 2 Y HUD LIMPIO */}
          <div className="p-3 rounded-lg bg-slate-900/90 border border-violet-500/50 space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-100">
                Fase 2 · Habilidades Auxiliares [1] y [2]
              </h4>
              <span className="text-[11px] font-mono-tabular font-semibold text-violet-300">
                Ranura 2: {economy.isSlot2Unlocked ? 'ABIERTA' : 'BLOQUEADA'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono-tabular text-[11px]">
              <span className="text-slate-400">Tecla [1]:</span>
              <span className="text-amber-300 truncate">
                {slot1State.skillName} ({slot1Ui.statusLabel})
              </span>
              <span className="text-slate-400">Tecla [2]:</span>
              <span className="text-violet-300 truncate">
                {slot2State.skillName} ({slot2Ui.statusLabel})
              </span>
              <span className="text-slate-400">Impulso Cinético:</span>
              <span className="text-cyan-300">
                x{economy.activeAuxiliarySpeedMultiplier}
              </span>
              <span className="text-slate-400">Blindaje Temporal:</span>
              <span className="text-emerald-300">
                -{economy.activeTemporalDamageReductionPercent}% DMG
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5 pt-1">
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={() => handleActivateAuxiliarySlot('SLOT_1')}
                className="px-2 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-950 border border-amber-500/50 hover:border-amber-300 text-amber-200 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Activar Ranura [1]
              </button>
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={() => handleActivateAuxiliarySlot('SLOT_2')}
                className="px-2 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-950 border border-violet-500/50 hover:border-violet-300 text-violet-200 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Activar Ranura [2]
              </button>
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={handleRunPhase2VerificationSuite}
                className="col-span-2 px-2.5 py-2 text-[11px] font-semibold rounded-lg bg-violet-950/60 border border-violet-500/60 hover:border-violet-300 text-violet-200 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Ejecutar Batería de Verificación Fase 2 (4 Módulos, Ranura 2 y Cooldowns)
              </button>
            </div>

            {phase2SuiteResult && (
              <div
                className={`p-2.5 rounded-lg bg-slate-950 border text-[11px] font-mono-tabular space-y-1 ${
                  phase2SuiteResult.allPassed
                    ? 'border-emerald-500/60 text-emerald-300'
                    : 'border-rose-500/60 text-rose-300'
                }`}
              >
                <div className="font-bold">
                  {phase2SuiteResult.allPassed
                    ? 'VERIFICACIÓN FASE 2 COMPLETADA (100% OK)'
                    : 'FALLO EN VERIFICACIÓN FASE 2'}
                </div>
                {phase2SuiteResult.summaryLines.map(
                  (line: string, idx: number) => (
                    <div key={idx} className="text-[10px] text-slate-200">
                      {line}
                    </div>
                  )
                )}
              </div>
            )}
          </div>

          {/* FASE 1: ECONOMÍA, RECURSOS (MÓDULOS Y PIEZAS) Y ESTACIONES DE ZONA SEGURA */}
          <div className="p-3 rounded-lg bg-slate-900/90 border border-emerald-500/45 space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-100">
                Fase 1 · Economía y Estaciones (Zona Segura)
              </h4>
              <span className="text-[11px] font-mono-tabular font-semibold text-emerald-300">
                {economy.modules} Mód. · {economy.parts} Pzs.
              </span>
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono-tabular text-[11px]">
              <span className="text-slate-400">Total ganado:</span>
              <span className="text-cyan-300">
                +{economy.totalModulesEarned} Mód. · +{economy.totalPartsEarned}{' '}
                Pzs.
              </span>
              <span className="text-slate-400">Total gastado:</span>
              <span className="text-amber-300">
                -{economy.totalModulesSpent} Mód. · -{economy.totalPartsSpent}{' '}
                Pzs.
              </span>
              <span className="text-slate-400">Estación cercana:</span>
              <span className="text-emerald-300 truncate">
                {economy.nearbyStationName ?? 'Ninguna'}
              </span>
              <span className="text-slate-400">Habilidades / Inventario:</span>
              <span className="text-violet-300">
                {economy.purchasedSkillIds.length} compradas ·{' '}
                {economy.collectedBossSkillIds.length}/
                {BOSS_UNIQUE_SKILL_CATALOG.length} jefes
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5 pt-1">
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={() => handleTeleportToStation('REPAIR_STATION')}
                className="px-2 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-950 border border-emerald-500/50 hover:border-emerald-300 text-emerald-200 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Ir a Estación Reparación
              </button>
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={() => handleTeleportToStation('SKILL_MACHINE')}
                className="px-2 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-950 border border-violet-500/50 hover:border-violet-300 text-violet-200 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Ir a Máquina Habilidades
              </button>
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={() => handleTeleportToStation('INVENTORY_STATION')}
                className="px-2 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-950 border border-amber-500/60 hover:border-amber-300 text-amber-200 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Ir a Inventario (Jefes)
              </button>
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={() => handleTeleportToStation('MECA_CONSTRUCTOR')}
                className="px-2 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-950 border border-cyan-500/60 hover:border-cyan-300 text-cyan-200 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Ir a Constructor MECA
              </button>
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={() => handleGrantTestResources(15, 40)}
                className="px-2 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-cyan-400 text-cyan-200 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                +15 Módulos y +40 Piezas
              </button>
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={handleApplyTestDamageForRepair}
                className="px-2 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-rose-400 text-rose-200 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Simular -45 HP (Probar Taller)
              </button>
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={handleRunEconomyVerificationSuite}
                className="col-span-2 px-2.5 py-2 text-[11px] font-semibold rounded-lg bg-emerald-950/60 border border-emerald-500/60 hover:border-emerald-300 text-emerald-200 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Ejecutar Batería de Verificación Fase 1 (Anti-Duplicados, Taller y Máquina)
              </button>
            </div>

            {economySuiteResult && (
              <div
                className={`p-2.5 rounded-lg bg-slate-950 border text-[11px] font-mono-tabular space-y-1 ${
                  economySuiteResult.allPassed
                    ? 'border-emerald-500/60 text-emerald-300'
                    : 'border-rose-500/60 text-rose-300'
                }`}
              >
                <div className="font-bold">
                  {economySuiteResult.allPassed
                    ? 'VERIFICACIÓN FASE 1 COMPLETADA (100% OK)'
                    : 'FALLO EN VERIFICACIÓN'}
                </div>
                {economySuiteResult.summaryLines.map((line, idx) => (
                  <div key={idx} className="text-[10px] text-slate-200">
                    {line}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 0. SISTEMA AVANZADO DE JEFES (5 FAMILIAS · 10 BAJAS · FURIA · DASH) */}
          <div className="p-3 rounded-lg bg-slate-900/90 border border-amber-500/45 space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-100">
                Sistema de Jefes (5 Familias · 10 Bajas)
              </h4>
              <span className="text-[11px] font-mono-tabular font-semibold text-amber-300">
                Derrotados: {boss.bossesDefeatedTotal} · Cola:{' '}
                {boss.queuedBossIds.length}
              </span>
            </div>

            {/* Contadores individuales por familia + botón rápido +5 bajas */}
            <div className="grid grid-cols-5 gap-1.5 text-center font-mono-tabular text-[10px]">
              {ACTIVE_ENEMY_ARCHETYPE_IDS.map((archetypeId) => {
                const kills = boss.familyKillCounts[archetypeId] ?? 0;
                const shortTag =
                  archetypeId === 'SENTINEL_SCOUT'
                    ? 'CEN'
                    : archetypeId === 'VANGUARD_STRIKER'
                      ? 'ASA'
                      : archetypeId === 'INTERCEPTOR_VELOZ'
                        ? 'INT'
                        : archetypeId === 'COLOSO_BLINDADO'
                          ? 'COL'
                          : 'FRA';
                return (
                  <div
                    key={archetypeId}
                    className="p-1.5 rounded bg-slate-950 border border-slate-800 flex flex-col items-center gap-1"
                  >
                    <span className="text-slate-400">{shortTag}</span>
                    <span className="font-bold text-slate-100">
                      {kills} ({kills % 10}/10)
                    </span>
                    <button
                      type="button"
                      disabled={
                        telemetry.isDefeated || evolution.isPausedForEvolution
                      }
                      onClick={() => handleAddFamilyKills(archetypeId, 5)}
                      className="w-full py-0.5 rounded bg-slate-900 hover:bg-amber-500/20 border border-slate-700 hover:border-amber-400 text-[9px] text-amber-300 transition-colors cursor-pointer"
                    >
                      +5 Bajas
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Invocación directa de los 5 Jefes */}
            <div className="grid grid-cols-1 gap-1.5 pt-1">
              <span className="text-[10px] font-semibold text-slate-400">
                Invocar Jefe directamente (o probar sus 3 ataques, Furia y DASH):
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {ALL_BOSS_ARCHETYPE_IDS.map((bossId) => {
                  const cfg = BOSS_ARCHETYPES[bossId];
                  return (
                    <button
                      key={bossId}
                      type="button"
                      disabled={
                        telemetry.isDefeated || evolution.isPausedForEvolution
                      }
                      onClick={() => handleForceSpawnBoss(bossId)}
                      className="px-2 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-amber-400 hover:text-amber-200 disabled:opacity-35 disabled:pointer-events-none transition-colors text-left truncate cursor-pointer"
                    >
                      {cfg.displayName} ({cfg.maxHealth} HP)
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={() =>
                  handleSimulateBossSkillDrop(
                    activeBoss?.archetypeId ?? 'MOTHERSHIP_CRIMSON'
                  )
                }
                className="w-full px-2 py-1.5 text-[11px] font-semibold rounded-lg bg-amber-950/50 border border-amber-500/50 hover:border-amber-300 text-amber-200 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Probar Tirada de Habilidad Única de Jefe
              </button>
            </div>

            {/* Controles del Jefe Activo: Ataque 1, Ataque 2, Ataque 3, Fase de Furia y DASH */}
            {activeBoss && activeBossConfig && (
              <div className="pt-2 border-t border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                  <span className="text-rose-300 font-semibold truncate">
                    Activo: {activeBoss.displayName}
                  </span>
                  <span className="text-slate-300">
                    {activeBoss.currentHp}/{activeBoss.maxHp} HP (
                    {activeBoss.healthPercent}%)
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {activeBossConfig.attacks.map((atk, idx) => (
                    <button
                      key={atk.id}
                      type="button"
                      onClick={() =>
                        handleForceBossAttack(idx as 0 | 1 | 2)
                      }
                      className="px-2 py-1.5 text-[10px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-rose-400 hover:text-rose-200 transition-colors truncate cursor-pointer"
                      title={atk.description}
                    >
                      A{idx + 1}: {atk.name}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={handleForceBossFury}
                    className="px-2 py-1.5 text-[11px] font-semibold rounded-lg bg-rose-950/60 border border-rose-500/60 hover:border-yellow-300 text-yellow-200 transition-colors cursor-pointer"
                  >
                    Forzar Fase Furia (&lt;30% HP)
                  </button>
                  <button
                    type="button"
                    onClick={handleForceBossDash}
                    className="px-2 py-1.5 text-[11px] font-semibold rounded-lg bg-amber-950/50 border border-amber-500/60 hover:border-amber-300 text-amber-200 transition-colors cursor-pointer"
                  >
                    Forzar DASH de Jefe
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 0a. Pruebas de ZONA SEGURA PERMANENTE */}
          <div className="p-3 rounded-lg bg-slate-900/90 border border-cyan-500/40 space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-100">
                Zona Segura Permanente
              </h4>
              <span
                className={`text-[11px] font-mono-tabular font-semibold ${
                  telemetry.safeZone.playerInside
                    ? 'text-cyan-300'
                    : 'text-amber-300'
                }`}
              >
                {telemetry.safeZone.playerInside
                  ? 'PROTEGIDO (DENTRO)'
                  : 'EXPUESTO (FUERA)'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono-tabular text-[11px]">
              <span className="text-slate-400">Centro / Radio:</span>
              <span className="text-cyan-200">
                ({telemetry.safeZone.centerX}, {telemetry.safeZone.centerY}) · r
                {telemetry.safeZone.radiusPx}px
              </span>
              <span className="text-slate-400">Proyectiles IA bloqueados:</span>
              <span className="text-cyan-300 font-semibold">
                {telemetry.safeZone.enemyProjectilesIntercepted}
              </span>
              <span className="text-slate-400">Disparos salientes bloq.:</span>
              <span className="text-amber-300 font-semibold">
                {telemetry.safeZone.playerOutboundProjectilesBlocked}
              </span>
              <span className="text-slate-400">Accesos IA repelidos:</span>
              <span className="text-sky-300">
                {telemetry.safeZone.enemyEntriesBlocked}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={handleRecenter}
                className="px-2.5 py-2 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-cyan-400 hover:text-cyan-300 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Entrar a Zona Segura
              </button>
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={handleTeleportOutsideSafeZone}
                className="px-2.5 py-2 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-amber-400 hover:text-amber-300 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Salir de Zona Segura
              </button>
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={handleTestSafeZoneBlock}
                className="col-span-2 px-2.5 py-2 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-cyan-300 hover:text-cyan-200 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Probar Barrera vs Proyectil Enemigo
              </button>
            </div>

            {safeZoneBlockTestResult && (
              <div className="p-2 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono-tabular leading-relaxed text-cyan-200">
                {safeZoneBlockTestResult.detail}
              </div>
            )}
          </div>

          {/* 0b. Pruebas de TANQUES ENEMIGOS IA (5 CLASES) */}
          <div className="p-3 rounded-lg bg-slate-900/90 border border-rose-500/35 space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-100">
                Tanques Enemigos IA (5 Clases)
              </h4>
              <span className="text-[11px] font-mono-tabular font-semibold text-rose-400">
                {telemetry.activeEnemies} activos · {telemetry.enemiesAlerted}{' '}
                en combate
              </span>
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono-tabular text-[11px]">
              <span className="text-slate-400">Derrotados:</span>
              <span className="text-amber-300 font-semibold">
                {telemetry.enemiesDefeated}
              </span>
              <span className="text-slate-400">Proyectiles enemigos:</span>
              <span className="text-rose-300">
                {telemetry.enemyProjectilesActive} activos
              </span>
              <span className="text-slate-400">Reflejados (Parry):</span>
              <span className="text-yellow-300">
                {parry.reflectedProjectilesCount}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5 pt-1">
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={() => handleSpawnEnemyNearPlayer('SENTINEL_SCOUT')}
                className="px-2 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-rose-400 hover:text-rose-300 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Centinela (45 XP) ·{' '}
                {telemetry.enemyCountsByArchetype.SENTINEL_SCOUT}
              </button>
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={() => handleSpawnEnemyNearPlayer('VANGUARD_STRIKER')}
                className="px-2 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-orange-400 hover:text-orange-300 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Asaltante (95 XP) ·{' '}
                {telemetry.enemyCountsByArchetype.VANGUARD_STRIKER}
              </button>
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={() => handleSpawnEnemyNearPlayer('INTERCEPTOR_VELOZ')}
                className="px-2 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-amber-400 hover:text-amber-300 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Interceptor (75 XP) ·{' '}
                {telemetry.enemyCountsByArchetype.INTERCEPTOR_VELOZ}
              </button>
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={() => handleSpawnEnemyNearPlayer('COLOSO_BLINDADO')}
                className="px-2 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-red-400 hover:text-red-300 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Coloso (195 XP) ·{' '}
                {telemetry.enemyCountsByArchetype.COLOSO_BLINDADO}
              </button>
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={() => handleSpawnEnemyNearPlayer('FRANCOTIRADOR')}
                className="col-span-2 px-2 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-violet-400 hover:text-violet-300 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Invocar Francotirador (120 XP) ·{' '}
                {telemetry.enemyCountsByArchetype.FRANCOTIRADOR}
              </button>
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={handleTestParryEnemyProjectile}
                className="px-2.5 py-2 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-yellow-300 hover:text-yellow-200 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Parry vs Proyectil IA
              </button>
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={handleTestEnemyDefeatXp}
                className="px-2.5 py-2 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-emerald-400 hover:text-emerald-300 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Destruir IA (XP única)
              </button>
            </div>

            {enemyParryTestResult && (
              <div className="p-2 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono-tabular leading-relaxed text-yellow-200">
                {enemyParryTestResult.detail}
              </div>
            )}

            {enemyDefeatTestResult && (
              <div className="p-2 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono-tabular leading-relaxed text-emerald-300">
                {enemyDefeatTestResult.enemyName} destruido (+
                {enemyDefeatTestResult.xpAwarded} XP · Nv.
                {enemyDefeatTestResult.levelBefore}→
                {enemyDefeatTestResult.levelAfter}) · Duplicado bloqueado:{' '}
                {enemyDefeatTestResult.duplicateGrantBlocked ? 'SÍ' : 'NO'} ·
                Total derrotados: {enemyDefeatTestResult.enemiesDefeatedTotal}
              </div>
            )}
          </div>

          {/* 1. Pruebas de PARRY / ESCUDO PERFECTO [E] */}
          <div className="p-3 rounded-lg bg-slate-900/90 border border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-100">
                Pruebas de Parry / Escudo Perfecto [E]
              </h4>
              <span
                className={`text-[11px] font-mono-tabular font-semibold ${parryUi.textClass}`}
              >
                {parry.status}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono-tabular text-[11px]">
              <span className="text-slate-400">Ventana / CD:</span>
              <span className="text-slate-100">
                {parry.perfectWindowMs}ms / {parry.cooldownMs}ms
              </span>
              <span className="text-slate-400">CD restante:</span>
              <span className="text-slate-100">
                {formatSeconds(parry.cooldownRemainingMs)}
              </span>
              <span className="text-slate-400">Parries / Fallos:</span>
              <span className="text-amber-300">
                {parry.perfectParryCount} exitosos · {parry.failedAttemptsCount}{' '}
                fallidos
              </span>
              <span className="text-slate-400">Onda choque (radio):</span>
              <span className="text-slate-100">
                {parry.shockwaveRadiusPx}px · {parry.lastShockwavePushedCount}{' '}
                empujados
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={handleTestParryActivate}
                className="px-2.5 py-2 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-amber-400 hover:text-amber-300 transition-colors cursor-pointer"
              >
                Activar Parry [E] / CD
              </button>
              <button
                type="button"
                onClick={handleTestParryPerfectContact}
                className="px-2.5 py-2 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-yellow-300 hover:text-yellow-200 transition-colors cursor-pointer"
              >
                Simular Contacto Perfecto
              </button>
            </div>

            {parryActivationTestResult && (
              <div className="p-2 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono-tabular leading-relaxed">
                {parryActivationTestResult.activated ? (
                  <span className="text-amber-300">
                    Ventana perfecta abierta ({parry.perfectWindowMs}ms). Sin
                    impacto, fallará y pasará a enfriamiento de{' '}
                    {parry.cooldownMs}ms.
                  </span>
                ) : (
                  <span className="text-slate-300">
                    {parryActivationTestResult.rejectionReason
                      ? formatParryRejectionLabel(
                          parryActivationTestResult.rejectionReason
                        )
                      : 'Activación bloqueada'}
                  </span>
                )}
              </div>
            )}

            {parryContactTestResult && (
              <div className="p-2 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono-tabular leading-relaxed text-emerald-300">
                {parryContactTestResult.detail}
              </div>
            )}
          </div>

          {/* 2. Pruebas de CALENTAMIENTO Y SOBRECARGA TÉRMICA */}
          <div className="p-3 rounded-lg bg-slate-900/90 border border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-100">
                Pruebas de Calentamiento y Sobrecarga
              </h4>
              <span
                className={`text-[11px] font-mono-tabular font-semibold ${heatUi.textClass}`}
              >
                {weaponHeat.temperaturePercent}% · {heatUi.label}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono-tabular text-[11px]">
              <span className="text-slate-400">Perfil térmico:</span>
              <span className="text-slate-100 truncate">
                {weaponHeat.profileLabel}
              </span>
              <span className="text-slate-400">Calor / Enfriamiento:</span>
              <span className="text-slate-100">
                +{weaponHeat.heatPerShotAction}/disp · -
                {weaponHeat.coolingRatePerSecond}/s
              </span>
              <span className="text-slate-400">Disparo principal:</span>
              <span
                className={
                  weaponHeat.canFirePrimary
                    ? 'text-emerald-400'
                    : 'text-rose-400 font-semibold'
                }
              >
                {weaponHeat.canFirePrimary
                  ? 'PERMITIDO'
                  : 'BLOQUEADO HASTA 0%'}
              </span>
              <span className="text-slate-400">Acción multi-cañón:</span>
              <span className="text-slate-100">
                {weaponHeat.thermalActionsRecorded} acc. (últ.:{' '}
                {weaponHeat.lastThermalActionBarrelCount} cañ. = 1 acc.)
              </span>
              <span className="text-slate-400">Sobrecargas / Daño:</span>
              <span className="text-rose-300">
                {weaponHeat.overheatCount} ({weaponHeat.overheatSelfDamage} HP
                propio)
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={
                  !weaponHeat.canFirePrimary ||
                  telemetry.isDefeated ||
                  evolution.isPausedForEvolution
                }
                onClick={handleTestConsecutiveThermalShots}
                className="px-2.5 py-2 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-orange-400 hover:text-orange-300 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Simular 4 Disparos
              </button>
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={handleTestForceOverheat}
                className="px-2.5 py-2 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-rose-400 hover:text-rose-300 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Forzar 100% (Sobrecarga)
              </button>
            </div>

            {overheatTestResult && (
              <div className="p-2 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono-tabular leading-relaxed text-rose-300">
                Sobrecarga forzada: HP {overheatTestResult.hpBefore}→
                {overheatTestResult.hpAfter} (-{overheatTestResult.damageTaken}{' '}
                HP propio) · Disparo:{' '}
                {overheatTestResult.canFirePrimary
                  ? 'Abierto'
                  : 'Bloqueado hasta 0%'}{' '}
                · Parry ignoró daño propio:{' '}
                {overheatTestResult.parryBypassedSelfDamage ? 'SÍ' : 'NO'}
              </div>
            )}
          </div>

          {/* 3. Pruebas de MAPA 4200×4200 Y CÁMARA (Zoom 0.75) */}
          <div className="p-3 rounded-lg bg-slate-900/90 border border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-100">
                Mapa Ampliado y Cámara
              </h4>
              <span
                className={`text-[11px] font-mono-tabular font-semibold ${
                  telemetry.cameraWithinArenaBounds
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                }`}
              >
                {telemetry.cameraWithinArenaBounds
                  ? 'LÍMITES OK'
                  : 'FUERA DE LÍMITE'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono-tabular text-[11px]">
              <span className="text-slate-400">Dimensiones Arena:</span>
              <span className="text-sky-400">
                {telemetry.worldWidth} × {telemetry.worldHeight}
              </span>
              <span className="text-slate-400">Zoom Actual / Base:</span>
              <span className="text-slate-100">
                {telemetry.cameraZoom.toFixed(2)}x /{' '}
                {telemetry.cameraDefaultZoom.toFixed(2)}x
              </span>
              <span className="text-slate-400">Posición Tanque:</span>
              <span className="text-slate-100">
                ({telemetry.positionX}, {telemetry.positionY})
              </span>
              <span className="text-slate-400">Polígonos (Total / Ext.):</span>
              <span className="text-emerald-300">
                {telemetry.activePolygons} ({telemetry.outerRegionPolygons} en
                zonas nuevas)
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={
                  telemetry.isDefeated || evolution.isPausedForEvolution
                }
                onClick={handleTeleportOuterRegion}
                className="px-2.5 py-2 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-sky-400 hover:text-sky-300 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                Ir a Zona Exterior
              </button>
              <button
                type="button"
                onClick={handleResetZoom}
                className="px-2.5 py-2 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-sky-400 hover:text-sky-300 transition-colors cursor-pointer"
              >
                Zoom Base ({telemetry.cameraDefaultZoom.toFixed(2)}x)
              </button>
            </div>
          </div>

          {/* 4. Diagnóstico y pruebas de Habilidad Especial Activa [ESPACIO] */}
          <div className="p-3 rounded-lg bg-slate-900/90 border border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-100">
                Pruebas de Habilidad Especial [ESPACIO]
              </h4>
              <span
                className={`text-[11px] font-mono-tabular font-semibold ${abilityTheme.text}`}
              >
                {ability.status}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono-tabular text-[11px]">
              <span className="text-slate-400">Habilidad:</span>
              <span className="text-slate-100 truncate">
                {ability.name} {ability.tier > 0 ? `(G${ability.tier})` : ''}
              </span>
              <span className="text-slate-400">Mult. Vel / Cad:</span>
              <span className="text-cyan-300">
                x{ability.effectiveSpeedMultiplier} · x
                {ability.effectiveFireRateMultiplier}
              </span>
              <span className="text-slate-400">Devastadores / Escudo:</span>
              <span className="text-slate-100">
                {ability.devastatorShotsFired} disp. ·{' '}
                {ability.totalDamageBlockedByShield} bloq.
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={handleTestAbilityActivate}
                className="px-2.5 py-2 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-sky-400 hover:text-sky-300 transition-colors cursor-pointer"
              >
                Activar / Probar CD
              </button>
              <button
                type="button"
                onClick={handleTestAbilityCleanup}
                className="px-2.5 py-2 text-[11px] font-semibold rounded-lg bg-slate-950 border border-slate-700 hover:border-emerald-400 hover:text-emerald-300 transition-colors cursor-pointer"
              >
                Probar Limpieza Efectos
              </button>
            </div>

            {abilityTestResult && (
              <div className="p-2 rounded-lg bg-slate-950 border border-slate-800 text-[11px] leading-relaxed">
                {abilityTestResult.activated ? (
                  <span className="text-emerald-400 font-mono-tabular">
                    Activada correctamente ({abilityTestResult.state.name}).
                  </span>
                ) : (
                  <span className="text-amber-300 font-mono-tabular">
                    {abilityTestResult.rejectionReason
                      ? formatRejectionLabel(abilityTestResult.rejectionReason)
                      : 'Activación no disponible'}
                  </span>
                )}
              </div>
            )}

            {cleanupTestResult && (
              <div className="p-2 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono-tabular text-emerald-300 leading-relaxed">
                Limpieza: Vel. x{cleanupTestResult.speedMultiplierRestored} ·
                Cad. x{cleanupTestResult.fireRateMultiplierRestored} · Escudo:{' '}
                {cleanupTestResult.shieldActiveAfterCleanup
                  ? 'Activo'
                  : 'Inactivo'}
              </div>
            )}
          </div>

          {/* 5. Simulador de niveles, ramas y bloqueo de rama */}
          <div className="pt-3 border-t border-slate-800 space-y-2.5">
            <div>
              <h4 className="text-xs font-semibold text-slate-200 mb-1">
                Simulador de Niveles y Ramas
              </h4>
              <p className="text-[11px] text-slate-400">
                Salta a Nv.3, 5, 10, 15 o 20 para probar el equilibrio térmico,
                cañones múltiples, Parry y habilidades en las tres ramas.
              </p>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {[3, 5, 10, 15, 20].map((lvl) => {
                const disabled =
                  telemetry.isDefeated ||
                  evolution.isPausedForEvolution ||
                  telemetry.level >= lvl;
                return (
                  <button
                    key={lvl}
                    type="button"
                    disabled={disabled}
                    onClick={() => handleSimulateLevel(lvl)}
                    className="px-2 py-1.5 text-xs font-mono-tabular font-semibold rounded-lg bg-slate-900 border border-slate-700 hover:border-sky-400 hover:text-sky-300 disabled:opacity-35 disabled:pointer-events-none transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Nv.{lvl}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={
                !evolution.selectedBranch ||
                telemetry.isDefeated ||
                evolution.isPausedForEvolution
              }
              onClick={handleTestBranchLock}
              className="w-full px-3 py-2 text-xs font-medium rounded-lg bg-slate-900 border border-slate-700 hover:border-amber-400 hover:text-amber-300 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
            >
              Probar Bloqueo de Rama (Intentar otra rama)
            </button>

            {branchLockTestResult && (
              <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 text-[11px] leading-relaxed">
                <span className="font-mono-tabular text-emerald-400 font-semibold">
                  Rechazado correctamente ({branchLockTestResult.reason}):
                </span>{' '}
                Rama{' '}
                <strong>
                  {EVOLUTION_BRANCH_LABELS[branchLockTestResult.lockedBranch]}
                </strong>{' '}
                bloqueada; se impidió cambiar a{' '}
                <strong>
                  {
                    EVOLUTION_BRANCH_LABELS[
                      branchLockTestResult.attemptedBranch
                    ]
                  }
                </strong>
                .
              </div>
            )}
          </div>
        </section>
      )}

      {/* Modal explícito de confirmación para evitar volver al Menú Principal por accidente durante una partida activa */}
      {!isInMainMenu && showReturnToMainMenuConfirm && (
        <section
          aria-modal="true"
          role="dialog"
          aria-label="Confirmar regreso al Menú Principal"
          className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-[#02080a]/85 backdrop-blur-sm p-2 sm:p-4"
        >
          <SciFiPanel variant="modal" className="w-full max-w-md max-h-[94dvh] overflow-y-auto touch-scroll-y scifi-scroll p-4 sm:p-6 space-y-3.5 sm:space-y-4">
            <div className="flex items-center gap-3 pb-3 border-b border-teal-500/25">
              <GreenBadgeIcon
                name="EXIT"
                tone="amber"
                size={38}
                className="shrink-0"
              />
              <div>
                <h2 className="text-base font-bold text-teal-50">
                  ¿Volver al Menú Principal?
                </h2>
                <p className="text-xs text-teal-200/75">
                  {isLocalOfflineStation
                    ? 'Tu progreso OFFLINE en Aegis-Hex se guarda automáticamente en este dispositivo.'
                    : sessionMode === 'ONLINE_COOP'
                      ? 'Saldrás de tu sesión actual en la sala cooperativa online.'
                      : 'Se cerrará la partida actual de Supervivencia para regresar a la selección de modo.'}
                </p>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 pt-1">
              <SciFiButton
                size="sm"
                tone="mint"
                onClick={() => setShowReturnToMainMenuConfirm(false)}
              >
                <UiIcon name="CHECK" size={13} />
                <span>Continuar Jugando</span>
              </SciFiButton>

              {isLocalOfflineStation && (
                <SciFiButton
                  size="sm"
                  tone="amber"
                  onClick={() => void handleResetOfflineAegisProgress()}
                >
                  <UiIcon name="RESTART" size={13} />
                  <span>Reiniciar Offline</span>
                </SciFiButton>
              )}

              {sessionMode === 'ONLINE_COOP' && !isLocalOfflineStation && (
                <SciFiButton
                  size="sm"
                  tone="amber"
                  onClick={() => void handleLeaveOnlineToOffline()}
                >
                  <UiIcon name="PLAY_BOX" size={13} />
                  <span>Ir a Supervivencia</span>
                </SciFiButton>
              )}

              <SciFiButton
                size="sm"
                tone="rose"
                onClick={() => void handleConfirmReturnToMainMenu()}
              >
                <UiIcon name="EXIT" size={13} />
                <span>Ir al Menú Principal</span>
              </SciFiButton>
            </div>
          </SciFiPanel>
        </section>
      )}

      {/* Aviso no destructivo de reconexión automática en partida ONLINE_COOP */}
      {!isInMainMenu &&
        sessionMode === 'ONLINE_COOP' &&
        !isLocalOfflineStation &&
        onlineSession.connectionState === 'RECONNECTING' && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-auto fixed top-14 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 px-4 py-2.5 rounded-xl bg-[#041118]/95 border border-amber-400/55 shadow-xl"
          >
            <span className="inline-block w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse" />
            <span className="text-xs font-semibold text-amber-100">
              {onlineSession.noticeMessage ||
                'Conexión inestable. Reconectando automáticamente...'}
            </span>
          </div>
        )}

      {/* Modal de Recuperación si se pierde definitivamente la conexión en partida ONLINE_COOP */}
      {!isInMainMenu &&
        sessionMode === 'ONLINE_COOP' &&
        !isLocalOfflineStation &&
        onlineSession.connectionState !== 'CONNECTED' &&
        onlineSession.connectionState !== 'RECONNECTING' && (
          <section
            aria-modal="true"
            role="dialog"
            aria-label="Conexión perdida con la sala"
            className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-[#02080a]/90 p-2 sm:p-4"
          >
            <SciFiPanel variant="modal" className="w-full max-w-md max-h-[94dvh] overflow-y-auto touch-scroll-y scifi-scroll p-4 sm:p-6 space-y-3.5 sm:space-y-4">
              <div className="flex items-center gap-3 pb-3 border-b border-teal-500/25">
                <div className="p-2 rounded-xl bg-rose-500/15 border border-rose-400/50">
                  <UiIcon name="ALERT" size={22} />
                </div>
                <div>
                  <h2 className="text-base font-bold text-teal-50">
                    Conexión perdida con la sala
                  </h2>
                  <p className="text-xs text-teal-200/75">
                    {onlineSession.errorMessage ||
                      'La conexión con el servidor multijugador se ha interrumpido.'}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <SciFiButton
                  size="sm"
                  tone="mint"
                  onClick={() => void handleLeaveOnlineToMenu()}
                >
                  <Wifi className="w-3.5 h-3.5" />
                  <span>Volver al Menú Online</span>
                </SciFiButton>
                <SciFiButton
                  size="sm"
                  tone="amber"
                  onClick={() => void handleConfirmReturnToMainMenu()}
                >
                  <UiIcon name="HOME" size={14} />
                  <span>Ir al Menú Principal</span>
                </SciFiButton>
              </div>
            </SciFiPanel>
          </section>
        )}

      {/* Modal de Multijugador Online Cooperativo (Menú + Sala de Espera) */}
      <OnlineMultiplayerModal
        isOpen={showOnlineModal}
        session={onlineSession}
        backButtonLabel={
          isInMainMenu ? 'Volver al Menú Principal' : 'Volver a la Partida'
        }
        onCloseToOffline={() => setShowOnlineModal(false)}
        accountSnapshot={accountSnapshot}
        onOpenAccountModal={() => setShowAccountModal(true)}
      />

      {/* Gestor y sesión local de Frontier Offline (IndexedDB) */}
      <FrontierOfflineModal
        isOpen={showFrontierOfflineModal}
        onClose={() => setShowFrontierOfflineModal(false)}
        onEnterWorld={(room) => {
          setShowFrontierOfflineModal(false);
          setActiveFrontierRoom(room);
        }}
      />
      {activeFrontierRoom && (
        <React.Suspense
          fallback={
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#030912] text-teal-100 text-sm font-bold tracking-wider">
              Cargando sesión de Frontier Offline...
            </div>
          }
        >
          <LazyFrontierOfflineSessionView
            room={activeFrontierRoom}
            onExitedToMainMenu={() => setActiveFrontierRoom(null)}
          />
        </React.Suspense>
      )}

      {/* Modal de selección de modalidad ONLINE PVP (Competitivo vs Entrenamiento CPU vs Arena Medieval) */}
      <PvpModeSelectorModal
        isOpen={showPvpModeModal}
        initialTab={pvpModalInitialTab}
        initialDifficulty={selectedCpuDifficulty}
        onClose={() => setShowPvpModeModal(false)}
        onStartOnlineCompetitive={() => void handleSelectOnlinePvpFromMainMenu()}
        onStartCpuTraining={(diff) => void handleStartPvpCpuTraining(diff)}
        onStartMedievalArena={() => void handleSelectMedievalArenaFromMainMenu()}
        onStartMedievalTraining={handleOpenMedievalTrainingModal}
      />

      {/* Modal de configuración de ENTRENAMIENTO MEDIEVAL (Libre, vs CPU y CPU vs CPU) */}
      <MedievalTrainingModal
        isOpen={showMedievalTrainingModal}
        defaultPlayerName={
          accountSnapshot.progress?.gladiator?.name ??
          accountSnapshot.account?.username ??
          'Gladiador'
        }
        defaultPlayerColorId={
          accountSnapshot.progress?.gladiator?.colorId ?? 'RED'
        }
        defaultPlayerWeaponId={
          accountSnapshot.progress?.gladiator?.equippedWeaponId ?? 'SPEAR_BASIC'
        }
        onClose={() => {
          setShowMedievalTrainingModal(false);
          if (sessionMode === 'MEDIEVAL_TRAINING' && isMedievalTrainingPaused) {
            medievalTrainingController.setPaused(false);
            setIsMedievalTrainingPaused(false);
          }
        }}
        onStartTraining={(cfg) => void handleStartMedievalTraining(cfg)}
      />

      {/* Modal de Cuenta Propia, Perfil y Guardado Permanente (Etapa 6) */}
      <AccountModal
        isOpen={showAccountModal}
        snapshot={accountSnapshot}
        onClose={() => setShowAccountModal(false)}
      />

      {/* Tienda del Menú: Skins, Estelas Láser, Títulos, Emblemas y Tienda Medieval */}
      <MenuShopModal
        isOpen={showMenuShopModal}
        initialTab={menuShopInitialTab}
        onClose={() => setShowMenuShopModal(false)}
        accountSnapshot={accountSnapshot}
        onOpenProfile={() => {
          setShowMenuShopModal(false);
          setProfileInitialTab(
            menuShopInitialTab === 'MEDIEVAL' ? 'GLADIATOR' : 'PILOT'
          );
          setShowProfileModal(true);
        }}
      />

      {/* Sistema de Ranking Global (Global, PVP 1v1 y Nivel) */}
      <RankingModal
        isOpen={showRankingModal}
        onClose={() => setShowRankingModal(false)}
        accountSnapshot={accountSnapshot}
        onOpenAccountModal={() => {
          setShowRankingModal(false);
          setShowAccountModal(true);
        }}
        onOpenProfile={() => {
          setShowRankingModal(false);
          setProfileInitialTab('PILOT');
          setShowProfileModal(true);
        }}
      />

      {/* Perfil del Piloto y Gladiador Medieval: Logros, Nivel, Atributos y Ranking */}
      <ProfileModal
        isOpen={showProfileModal}
        initialTab={profileInitialTab}
        initialAchievementFilter={profileInitialAchievementFilter}
        onClose={() => setShowProfileModal(false)}
        accountSnapshot={accountSnapshot}
        onOpenShop={() => {
          setShowProfileModal(false);
          setMenuShopInitialTab('SKIN');
          setShowMenuShopModal(true);
        }}
        onOpenMedievalShop={() => {
          setShowProfileModal(false);
          setMenuShopInitialTab('MEDIEVAL');
          setShowMenuShopModal(true);
        }}
        onOpenRanking={() => {
          setShowProfileModal(false);
          setShowRankingModal(true);
        }}
        onOpenAccountModal={() => {
          setShowProfileModal(false);
          setShowAccountModal(true);
        }}
      />

      {/* Editor interactivo de HUD (posición, tamaño, opacidad y presets para Móvil y PC) */}
      <HudLayoutEditorModal
        isOpen={showHudEditor}
        initialProfile={activeHudProfile}
        onClose={() => setShowHudEditor(false)}
      />
    </div>
  );
}
