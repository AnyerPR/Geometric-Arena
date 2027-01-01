/**
 * GEOMETRIC ARENA: FRONTIER — Colony Energy Grid, Storage & Workstation Economy (Offline Stage 4)
 *
 * Pure, DOM-independent, deterministic simulation module shared by `OfflineFrontierRoom`,
 * `FrontierScene`, `FrontierOfflineSessionView`, and Node automated tests.
 *
 * Key guarantees:
 * - Fixed-timestep deterministic energy simulation (250ms quanta) — independent of frame rate.
 * - Explicit offline time policy (`PAUSED_WHILE_OFFLINE`): zero phantom production while disconnected.
 * - Deduplicated BFS power grid rooted at the unique Colony Core (0,0) with direct proximity
 *   (760px) and generator/relay extension (420px). Disconnected structures consume 0 energy.
 * - Real bounded storage depots with atomic conservation-checked transfers.
 * - Configurable Workstation recipes using existing base resources and persisted custom components.
 */

import { FRONTIER_BUILD_CONFIG } from './FrontierBuildCatalog';
import {
  FRONTIER_OFFLINE_LIMITS,
  type FrontierColonyEnergyGridStatus,
  type FrontierColonyEnergyState,
  type FrontierOfflineWorldDocument,
  type FrontierResourcesState,
  type FrontierStructureKind,
  type FrontierStructureOperationalState,
  type FrontierStructureRecord,
  type FrontierStructureStorageState,
} from './FrontierOfflineTypes';

import { getColonyProgressionEnergyReserveBonus } from './FrontierColonyProgression';

export type FrontierBaseResourceKey = 'minerals' | 'alloy' | 'crystal' | 'biomass';
export type FrontierCraftedComponentKey =
  | 'structural_frame'
  | 'refined_alloy_plate'
  | 'power_conduit_core'
  | 'repair_kit_cell'
  | 'shield_matrix_cell';
export type FrontierStorableResourceKey =
  | FrontierBaseResourceKey
  | FrontierCraftedComponentKey;

export interface FrontierCraftedComponentSpec {
  readonly id: FrontierCraftedComponentKey;
  readonly name: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly accentColorHex: string;
}

export interface FrontierWorkstationRecipe {
  readonly id: string;
  readonly name: string;
  readonly category: 'STRUCTURAL' | 'REFINED' | 'COMPONENT';
  readonly description: string;
  readonly inputs: Readonly<Partial<Record<FrontierStorableResourceKey, number>>>;
  readonly energyCost: number;
  readonly outputKey: FrontierStorableResourceKey;
  readonly outputAmount: number;
  /** Optional Stage 6 unlock ID required (undefined = unlocked from Rank 1). */
  readonly requiredUnlockId?: string;
}

export interface StructurePowerProfile {
  readonly role: 'PRODUCER' | 'CONSUMER' | 'PASSIVE';
  readonly producesPerSec: number;
  readonly consumesPerSec: number;
  readonly reserveCapacityBonus: number;
  readonly relaysPower: boolean;
}

export const FRONTIER_COLONY_CONFIG = {
  /** Fixed deterministic simulation quantum in ms (4 ticks per second, independent of FPS). */
  SIM_QUANTUM_MS: 250,
  /** Maximum single-call simulation step in ms (60 seconds) to prevent runaway jumps. */
  MAX_STEP_DELTA_MS: 60_000,
  /** Direct connection radius from the unique Colony Core at (0,0). */
  CORE_DIRECT_GRID_RADIUS_PX: FRONTIER_BUILD_CONFIG.COLONY_CORE_LINK_RADIUS_PX, // 760px
  /** Secondary relay connection radius from any connected active generator / relay beacon. */
  RELAY_GRID_RADIUS_PX: 420,
  /** Baseline Colony Core micro-reactor production (energy/sec) when coreHp > 0. */
  CORE_BASE_PRODUCTION_PER_SEC: 2.0,
  /** Baseline Colony Core life-support & telemetry consumption (energy/sec) when coreHp > 0. */
  CORE_BASE_CONSUMPTION_PER_SEC: 1.5,
  /** Baseline Colony Core energy reserve buffer capacity. */
  CORE_BASE_RESERVE_CAPACITY: 120,
  /** Initial energy reserve when creating a brand-new Offline world. */
  INITIAL_ENERGY_RESERVE: 80,
  /** Default item capacity per constructed STORAGE_DEPOT. */
  STORAGE_DEPOT_CAPACITY: 200,
  /** Explicit offline time handling policy (no phantom offline generation). */
  OFFLINE_TIME_POLICY: 'PAUSED_WHILE_OFFLINE' as const,
} as const;

export const FRONTIER_CRAFTED_COMPONENTS: readonly FrontierCraftedComponentSpec[] = Object.freeze([
  {
    id: 'structural_frame',
    name: 'Marco estructural',
    shortLabel: 'Marco',
    description: 'Armazón modular prefabricado para expansiones de colonia.',
    accentColorHex: '#38bdf8',
  },
  {
    id: 'refined_alloy_plate',
    name: 'Placa refinada',
    shortLabel: 'Placa',
    description: 'Blindaje metálico procesado de alta densidad.',
    accentColorHex: '#94a3b8',
  },
  {
    id: 'power_conduit_core',
    name: 'Núcleo conductor',
    shortLabel: 'Conduc.',
    description: 'Componente electrónico de precisión para futuras instalaciones.',
    accentColorHex: '#c084fc',
  },
  {
    id: 'repair_kit_cell',
    name: 'Célula de reparación',
    shortLabel: 'Repar.',
    description: 'Módulo de nanomateriales industriales (Rango 2) para mantenimiento avanzado.',
    accentColorHex: '#34d399',
  },
  {
    id: 'shield_matrix_cell',
    name: 'Matriz de escudo',
    shortLabel: 'Escudo',
    description: 'Condensador cuántico de barrera (Rango 4) para sistemas de ciudadela.',
    accentColorHex: '#38bdf8',
  },
]);

export const FRONTIER_CRAFTED_COMPONENT_BY_ID: Readonly<
  Record<FrontierCraftedComponentKey, FrontierCraftedComponentSpec>
> = Object.freeze(
  Object.fromEntries(FRONTIER_CRAFTED_COMPONENTS.map((c) => [c.id, c])) as Record<
    FrontierCraftedComponentKey,
    FrontierCraftedComponentSpec
  >
);

export const FRONTIER_STORABLE_RESOURCE_KEYS: readonly FrontierStorableResourceKey[] =
  Object.freeze([
    'minerals',
    'alloy',
    'crystal',
    'biomass',
    'structural_frame',
    'refined_alloy_plate',
    'power_conduit_core',
    'repair_kit_cell',
    'shield_matrix_cell',
  ]);

const STORABLE_KEY_SET: ReadonlySet<string> = new Set<string>(FRONTIER_STORABLE_RESOURCE_KEYS);

export function isStorableResourceKey(key: string): key is FrontierStorableResourceKey {
  return STORABLE_KEY_SET.has(key);
}

export function isBaseResourceKey(key: string): key is FrontierBaseResourceKey {
  return key === 'minerals' || key === 'alloy' || key === 'crystal' || key === 'biomass';
}

export const FRONTIER_RESOURCE_DISPLAY_LABELS: Readonly<
  Record<FrontierStorableResourceKey, string>
> = Object.freeze({
  minerals: 'Minerales',
  alloy: 'Aleación',
  crystal: 'Cristal',
  biomass: 'Biomasa',
  structural_frame: 'Marco estructural',
  refined_alloy_plate: 'Placa refinada',
  power_conduit_core: 'Núcleo conductor',
  repair_kit_cell: 'Célula de reparación',
  shield_matrix_cell: 'Matriz de escudo',
});

export const FRONTIER_WORKSTATION_RECIPES: readonly FrontierWorkstationRecipe[] = Object.freeze([
  {
    id: 'REFINE_ALLOY_BATCH',
    name: 'Refinar aleación',
    category: 'REFINED',
    description: 'Procesa minerales en bruto para producir aleación industrial.',
    inputs: { minerals: 20 },
    energyCost: 10,
    outputKey: 'alloy',
    outputAmount: 12,
  },
  {
    id: 'CRAFT_STRUCTURAL_FRAME',
    name: 'Marco estructural',
    category: 'STRUCTURAL',
    description: 'Ensambla un marco modular reforzado a partir de minerales y aleación.',
    inputs: { minerals: 14, alloy: 10 },
    energyCost: 12,
    outputKey: 'structural_frame',
    outputAmount: 1,
  },
  {
    id: 'CRAFT_REFINED_PLATE',
    name: 'Placa refinada',
    category: 'REFINED',
    description: 'Lamina aleación con fundente mineral para blindajes de colonia.',
    inputs: { alloy: 18, minerals: 8 },
    energyCost: 15,
    outputKey: 'refined_alloy_plate',
    outputAmount: 1,
  },
  {
    id: 'CRAFT_POWER_CONDUIT',
    name: 'Núcleo conductor',
    category: 'COMPONENT',
    description: 'Integra cristal y aleación en un componente energético avanzado.',
    inputs: { alloy: 14, crystal: 8 },
    energyCost: 18,
    outputKey: 'power_conduit_core',
    outputAmount: 1,
  },
  // Stage 6 Tier 2-4 additive recipes
  {
    id: 'CRAFT_REPAIR_KIT_CELL',
    name: 'Célula de reparación',
    category: 'COMPONENT',
    description: 'Sintetiza una célula de reparación avanzada (Rango 2).',
    inputs: { alloy: 12, minerals: 14, crystal: 4 },
    energyCost: 14,
    outputKey: 'repair_kit_cell',
    outputAmount: 1,
    requiredUnlockId: 'CRAFT_REPAIR_KIT_CELL',
  },
  {
    id: 'CRAFT_ALLOY_CONCENTRATE',
    name: 'Aleación concentrada',
    category: 'REFINED',
    description: 'Refinado catalítico de alto rendimiento (Rango 3): +24 aleación.',
    inputs: { minerals: 28, crystal: 4 },
    energyCost: 16,
    outputKey: 'alloy',
    outputAmount: 24,
    requiredUnlockId: 'CRAFT_ALLOY_CONCENTRATE',
  },
  {
    id: 'CRAFT_SHIELD_MATRIX_CELL',
    name: 'Matriz de escudo',
    category: 'COMPONENT',
    description: 'Ensambla una matriz de escudo cuántica (Rango 4) usando componentes refinados.',
    inputs: { alloy: 20, crystal: 14, power_conduit_core: 1 },
    energyCost: 24,
    outputKey: 'shield_matrix_cell',
    outputAmount: 1,
    requiredUnlockId: 'CRAFT_SHIELD_MATRIX_CELL',
  },
]);

export const FRONTIER_WORKSTATION_RECIPE_BY_ID: Readonly<
  Record<string, FrontierWorkstationRecipe>
> = Object.freeze(
  Object.fromEntries(FRONTIER_WORKSTATION_RECIPES.map((r) => [r.id, r]))
);

export function getFrontierWorkstationRecipe(recipeId: string): FrontierWorkstationRecipe | null {
  return FRONTIER_WORKSTATION_RECIPE_BY_ID[recipeId] ?? null;
}

export function getStructurePowerProfile(kind: FrontierStructureKind): StructurePowerProfile {
  switch (kind) {
    case 'GENERATOR':
      return {
        role: 'PRODUCER',
        producesPerSec: 6.0,
        consumesPerSec: 0,
        reserveCapacityBonus: 60,
        relaysPower: true,
      };
    case 'SOLAR_ARRAY':
      return {
        role: 'PRODUCER',
        producesPerSec: 4.0,
        consumesPerSec: 0,
        reserveCapacityBonus: 40,
        relaysPower: false,
      };
    case 'WORKSTATION':
      return {
        role: 'CONSUMER',
        producesPerSec: 0,
        consumesPerSec: 2.0,
        reserveCapacityBonus: 0,
        relaysPower: false,
      };
    case 'STORAGE_DEPOT':
      return {
        role: 'CONSUMER',
        producesPerSec: 0,
        consumesPerSec: 1.0,
        reserveCapacityBonus: 0,
        relaysPower: false,
      };
    case 'TURRET':
      return {
        role: 'CONSUMER',
        producesPerSec: 0,
        consumesPerSec: 2.5,
        reserveCapacityBonus: 0,
        relaysPower: false,
      };
    case 'GATE_DOOR':
      return {
        role: 'CONSUMER',
        producesPerSec: 0,
        consumesPerSec: 0.5,
        reserveCapacityBonus: 0,
        relaysPower: false,
      };
    case 'EXTRACTOR':
      return {
        role: 'CONSUMER',
        producesPerSec: 0,
        consumesPerSec: 1.5,
        reserveCapacityBonus: 0,
        relaysPower: false,
      };
    case 'SOLAR_CAPACITOR':
      return {
        role: 'PRODUCER',
        producesPerSec: 3.5,
        consumesPerSec: 0,
        reserveCapacityBonus: 140,
        relaysPower: false,
      };
    case 'HEAVY_TURRET':
      return {
        role: 'CONSUMER',
        producesPerSec: 0,
        consumesPerSec: 4.0,
        reserveCapacityBonus: 0,
        relaysPower: false,
      };
    case 'CORE_SHIELD_PYLON':
      return {
        role: 'CONSUMER',
        producesPerSec: 0,
        consumesPerSec: 3.0,
        reserveCapacityBonus: 0,
        relaysPower: false,
      };
    case 'RELAY_BEACON':
      return {
        role: 'CONSUMER',
        producesPerSec: 0,
        consumesPerSec: 0.5,
        reserveCapacityBonus: 0,
        relaysPower: true,
      };
    default:
      // MODULAR_FLOOR, REINFORCED_PLATFORM, WALL_SEGMENT, ARMORED_WALL, MODULAR_CORNER, COLONY_CORE
      return {
        role: 'PASSIVE',
        producesPerSec: 0,
        consumesPerSec: 0,
        reserveCapacityBonus: 0,
        relaysPower: false,
      };
  }
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function resolveStructureWorldPosition(st: FrontierStructureRecord): { x: number; y: number } {
  const chunkSize = FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX;
  const x = st.worldX ?? st.cx * chunkSize - chunkSize / 2 + st.localX;
  const y = st.worldY ?? st.cy * chunkSize - chunkSize / 2 + st.localY;
  return { x, y };
}

export function createInitialColonyEnergyState(nowMs: number): FrontierColonyEnergyState {
  const baseProd = FRONTIER_COLONY_CONFIG.CORE_BASE_PRODUCTION_PER_SEC;
  const baseCons = FRONTIER_COLONY_CONFIG.CORE_BASE_CONSUMPTION_PER_SEC;
  return {
    energyReserve: FRONTIER_COLONY_CONFIG.INITIAL_ENERGY_RESERVE,
    energyReserveCapacity: FRONTIER_COLONY_CONFIG.CORE_BASE_RESERVE_CAPACITY,
    energyProducedPerSec: baseProd,
    energyConsumedPerSec: baseCons,
    energyNetPerSec: round2(baseProd - baseCons),
    gridStatus: 'SURPLUS',
    generatorCount: 0,
    activeGeneratorCount: 0,
    connectedFacilityCount: 0,
    disconnectedFacilityCount: 0,
    unpoweredFacilityCount: 0,
    damagedStructureCount: 0,
    connectedStructureIds: [],
    disconnectedStructureIds: [],
    simulationClockMs: 0,
    lastSimulationTickAtMs: nowMs,
    offlinePolicy: FRONTIER_COLONY_CONFIG.OFFLINE_TIME_POLICY,
  };
}

export interface ColonyPowerGridEvaluation {
  readonly energyState: FrontierColonyEnergyState;
  readonly structureStates: Readonly<Record<string, FrontierStructureOperationalState>>;
  readonly connectedSet: ReadonlySet<string>;
}

/**
 * Pure deterministic BFS evaluation of the Colony Power Network.
 *
 * Rules:
 * 1. Unique Colony Core at `world.colony.corePosition` is the network root (if `coreHp > 0`).
 * 2. Any intact (`hp > 0`) power-participating structure within `CORE_DIRECT_GRID_RADIUS_PX` (760px)
 *    of the Core connects directly.
 * 3. Any connected intact relay/generator (`relaysPower === true`) extends connectivity by
 *    `RELAY_GRID_RADIUS_PX` (420px) to neighboring power-participating structures (BFS).
 * 4. Every structure is visited at most once (Set deduplication — zero duplicate assignment).
 * 5. Disconnected structures produce 0 and consume 0 energy.
 * 6. When net energy < 0 and reserve <= 0 (or Core is damaged/offline), connected consumers enter `NO_POWER`.
 */
export function evaluateColonyPowerGrid(
  world: FrontierOfflineWorldDocument,
  options?: {
    readonly overrideReserve?: number;
    readonly simulationClockMs?: number;
    readonly lastSimulationTickAtMs?: number;
  }
): ColonyPowerGridEvaluation {
  const prev = world.colony.energyGrid ?? createInitialColonyEnergyState(world.updatedAtMs);
  const coreAlive = world.colony.coreHp > 0;
  const corePos = world.colony.corePosition;

  const structures = Object.values(world.structures).sort((a, b) =>
    a.structureId.localeCompare(b.structureId)
  );

  // Pre-resolve coordinates & profiles once
  const metaById = new Map<
    string,
    {
      st: FrontierStructureRecord;
      x: number;
      y: number;
      profile: StructurePowerProfile;
      isDamaged: boolean;
    }
  >();

  for (const st of structures) {
    const pos = resolveStructureWorldPosition(st);
    const profile = getStructurePowerProfile(st.kind);
    metaById.set(st.structureId, {
      st,
      x: pos.x,
      y: pos.y,
      profile,
      isDamaged: st.hp <= 0,
    });
  }

  // BFS from Colony Core to determine connected power-participating structures (deduplicated)
  const connectedSet = new Set<string>();
  const bfsQueue: Array<{ x: number; y: number; radius: number }> = [];

  if (coreAlive) {
    bfsQueue.push({
      x: corePos.x,
      y: corePos.y,
      radius: FRONTIER_COLONY_CONFIG.CORE_DIRECT_GRID_RADIUS_PX,
    });
  }

  while (bfsQueue.length > 0) {
    const source = bfsQueue.shift()!;
    for (const [id, info] of metaById.entries()) {
      if (info.profile.role === 'PASSIVE' || info.isDamaged) continue;
      if (connectedSet.has(id)) continue;
      const dist = Math.hypot(info.x - source.x, info.y - source.y);
      if (dist <= source.radius) {
        connectedSet.add(id);
        if (info.profile.relaysPower) {
          bfsQueue.push({
            x: info.x,
            y: info.y,
            radius: FRONTIER_COLONY_CONFIG.RELAY_GRID_RADIUS_PX,
          });
        }
      }
    }
  }

  // Aggregate deterministic production, consumption, and reserve capacity
  const progressionReserveBonus = coreAlive ? getColonyProgressionEnergyReserveBonus(world) : 0;
  let producedPerSec = coreAlive ? FRONTIER_COLONY_CONFIG.CORE_BASE_PRODUCTION_PER_SEC : 0;
  let consumedPerSec = coreAlive ? FRONTIER_COLONY_CONFIG.CORE_BASE_CONSUMPTION_PER_SEC : 0;
  let reserveCapacity = coreAlive
    ? FRONTIER_COLONY_CONFIG.CORE_BASE_RESERVE_CAPACITY + progressionReserveBonus
    : 0;

  let generatorCount = 0;
  let activeGeneratorCount = 0;
  let connectedFacilityCount = 0;
  let disconnectedFacilityCount = 0;
  let damagedStructureCount = 0;

  const connectedIds: string[] = [];
  const disconnectedIds: string[] = [];

  for (const [id, info] of metaById.entries()) {
    if (info.st.kind === 'GENERATOR') {
      generatorCount += 1;
    }
    if (info.isDamaged) {
      damagedStructureCount += 1;
      continue;
    }
    if (info.profile.role === 'PASSIVE') {
      continue;
    }
    if (connectedSet.has(id)) {
      connectedIds.push(id);
      if (info.profile.role === 'PRODUCER') {
        producedPerSec = round2(producedPerSec + info.profile.producesPerSec);
        reserveCapacity = round2(reserveCapacity + info.profile.reserveCapacityBonus);
        if (info.st.kind === 'GENERATOR') {
          activeGeneratorCount += 1;
        }
      } else {
        consumedPerSec = round2(consumedPerSec + info.profile.consumesPerSec);
        connectedFacilityCount += 1;
      }
    } else {
      disconnectedIds.push(id);
      if (info.profile.role === 'CONSUMER') {
        disconnectedFacilityCount += 1;
      }
    }
  }

  const rawReserve =
    options?.overrideReserve !== undefined ? options.overrideReserve : prev.energyReserve;
  const clampedReserve = round4(Math.max(0, Math.min(reserveCapacity, rawReserve)));
  const netPerSec = round2(producedPerSec - consumedPerSec);

  let gridStatus: FrontierColonyEnergyGridStatus;
  if (!coreAlive) {
    gridStatus = 'OFFLINE';
  } else if (netPerSec < 0 && clampedReserve <= 0) {
    gridStatus = 'DEPLETED';
  } else if (netPerSec < 0) {
    gridStatus = 'DEFICIT';
  } else if (netPerSec > 0) {
    gridStatus = 'SURPLUS';
  } else {
    gridStatus = 'BALANCED';
  }

  const consumersUnpowered = !coreAlive || gridStatus === 'DEPLETED';
  const structureStates: Record<string, FrontierStructureOperationalState> = {};
  let unpoweredFacilityCount = 0;

  for (const [id, info] of metaById.entries()) {
    if (info.isDamaged) {
      structureStates[id] = 'DAMAGED';
      continue;
    }
    if (info.profile.role === 'PASSIVE') {
      structureStates[id] = 'ACTIVE';
      continue;
    }
    if (!connectedSet.has(id)) {
      structureStates[id] = 'DISCONNECTED';
      continue;
    }
    if (info.profile.role === 'PRODUCER') {
      structureStates[id] = 'ACTIVE';
    } else if (consumersUnpowered) {
      structureStates[id] = 'NO_POWER';
      unpoweredFacilityCount += 1;
    } else {
      structureStates[id] = 'ACTIVE';
    }
  }

  return {
    energyState: {
      energyReserve: clampedReserve,
      energyReserveCapacity: reserveCapacity,
      energyProducedPerSec: producedPerSec,
      energyConsumedPerSec: consumedPerSec,
      energyNetPerSec: netPerSec,
      gridStatus,
      generatorCount,
      activeGeneratorCount,
      connectedFacilityCount,
      disconnectedFacilityCount,
      unpoweredFacilityCount,
      damagedStructureCount,
      connectedStructureIds: connectedIds.sort(),
      disconnectedStructureIds: disconnectedIds.sort(),
      simulationClockMs: options?.simulationClockMs ?? prev.simulationClockMs,
      lastSimulationTickAtMs: options?.lastSimulationTickAtMs ?? prev.lastSimulationTickAtMs,
      offlinePolicy: FRONTIER_COLONY_CONFIG.OFFLINE_TIME_POLICY,
    },
    structureStates,
    connectedSet,
  };
}

/**
 * Applies evaluated power grid status onto `world.colony.energyGrid` and each structure record.
 */
export function applyColonyPowerGridEvaluation(
  world: FrontierOfflineWorldDocument,
  evaluation: ColonyPowerGridEvaluation
): void {
  world.colony.energyGrid = {
    ...evaluation.energyState,
    connectedStructureIds: [...evaluation.energyState.connectedStructureIds],
    disconnectedStructureIds: [...evaluation.energyState.disconnectedStructureIds],
  };

  for (const [id, st] of Object.entries(world.structures)) {
    const opState = evaluation.structureStates[id] ?? 'ACTIVE';
    const profile = getStructurePowerProfile(st.kind);
    st.operationalState = opState;
    if (profile.role !== 'PASSIVE') {
      st.linkedCoreId = evaluation.connectedSet.has(id) ? 'colony_core' : null;
      if (st.buildState !== undefined) {
        st.buildState = opState === 'ACTIVE' ? 'OPERATIONAL' : 'OFFLINE';
      }
    }
  }
}

export interface EnergySimulationStepResult {
  readonly ticksExecuted: number;
  readonly advancedMs: number;
  readonly remainingAccumulatorMs: number;
  readonly reserveBefore: number;
  readonly reserveAfter: number;
  readonly gridStatusChanged: boolean;
  readonly evaluation: ColonyPowerGridEvaluation;
}

/**
 * Deterministic fixed-timestep simulation advance.
 * Consumes `accumulatorMs + clampedDeltaMs` in exact `SIM_QUANTUM_MS` (250ms) steps so
 * 60x16.67ms produces the exact same reserve as 4x250ms or 1x1000ms.
 */
export function advanceColonyEnergySimulation(input: {
  readonly world: FrontierOfflineWorldDocument;
  readonly deltaMs: number;
  readonly accumulatorMs: number;
  readonly nowMs: number;
}): EnergySimulationStepResult {
  const safeDelta = Number.isFinite(input.deltaMs)
    ? Math.max(0, Math.min(FRONTIER_COLONY_CONFIG.MAX_STEP_DELTA_MS, input.deltaMs))
    : 0;
  const quantum = FRONTIER_COLONY_CONFIG.SIM_QUANTUM_MS;
  const totalAccum = Math.max(0, Number.isFinite(input.accumulatorMs) ? input.accumulatorMs : 0) + safeDelta;
  const ticks = Math.floor((totalAccum + 1e-6) / quantum);
  const remainingAccum = Math.max(0, totalAccum - ticks * quantum);

  const prevEval = evaluateColonyPowerGrid(input.world);
  const prevStatus = prevEval.energyState.gridStatus;
  const reserveBefore = prevEval.energyState.energyReserve;

  if (ticks <= 0) {
    return {
      ticksExecuted: 0,
      advancedMs: 0,
      remainingAccumulatorMs: remainingAccum,
      reserveBefore,
      reserveAfter: reserveBefore,
      gridStatusChanged: false,
      evaluation: prevEval,
    };
  }

  let reserve = reserveBefore;
  const cap = prevEval.energyState.energyReserveCapacity;
  const deltaPerTick = round4((prevEval.energyState.energyNetPerSec * quantum) / 1000);

  if (input.world.colony.coreHp > 0) {
    for (let i = 0; i < ticks; i++) {
      reserve = round4(Math.max(0, Math.min(cap, reserve + deltaPerTick)));
    }
  } else {
    reserve = 0;
  }

  const advancedMs = ticks * quantum;
  const nextClockMs = prevEval.energyState.simulationClockMs + advancedMs;
  const nextEval = evaluateColonyPowerGrid(input.world, {
    overrideReserve: reserve,
    simulationClockMs: nextClockMs,
    lastSimulationTickAtMs: input.nowMs,
  });

  applyColonyPowerGridEvaluation(input.world, nextEval);

  return {
    ticksExecuted: ticks,
    advancedMs,
    remainingAccumulatorMs: remainingAccum,
    reserveBefore,
    reserveAfter: nextEval.energyState.energyReserve,
    gridStatusChanged: nextEval.energyState.gridStatus !== prevStatus,
    evaluation: nextEval,
  };
}

// ============================================================================
// Resource & Storage Depot Helpers
// ============================================================================

export function getShipResourceAmount(
  resources: FrontierResourcesState,
  key: FrontierStorableResourceKey
): number {
  if (isBaseResourceKey(key)) {
    return resources[key];
  }
  return resources.custom?.[key] ?? 0;
}

export function setShipResourceAmount(
  resources: FrontierResourcesState,
  key: FrontierStorableResourceKey,
  nextValue: number
): void {
  const safe = Math.max(0, round2(nextValue));
  if (isBaseResourceKey(key)) {
    resources[key] = safe;
    return;
  }
  if (!resources.custom) {
    resources.custom = {};
  }
  if (safe <= 0) {
    delete resources.custom[key];
    if (Object.keys(resources.custom).length === 0) {
      resources.custom = undefined;
    }
  } else {
    resources.custom[key] = safe;
  }
}

export function createInitialDepotStorageState(
  capacity: number = FRONTIER_COLONY_CONFIG.STORAGE_DEPOT_CAPACITY
): FrontierStructureStorageState {
  return {
    capacity: Math.max(1, Math.floor(capacity)),
    items: {},
  };
}

export function ensureDepotStorageState(st: FrontierStructureRecord): FrontierStructureStorageState {
  if (!st.storage) {
    st.storage = createInitialDepotStorageState();
  }
  return st.storage;
}

export function getDepotUsedUnits(storage: FrontierStructureStorageState | undefined): number {
  if (!storage) return 0;
  let total = 0;
  for (const val of Object.values(storage.items)) {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      total += val;
    }
  }
  return round2(total);
}

export function getDepotRemainingCapacity(
  storage: FrontierStructureStorageState | undefined
): number {
  if (!storage) return 0;
  return Math.max(0, round2(storage.capacity - getDepotUsedUnits(storage)));
}

export interface ColonyStorageSummary {
  readonly depotCount: number;
  readonly totalCapacity: number;
  readonly totalUsed: number;
  readonly totalRemaining: number;
  readonly totalsByResource: Readonly<Partial<Record<FrontierStorableResourceKey, number>>>;
}

export function computeColonyStorageSummary(
  structures: Readonly<Record<string, FrontierStructureRecord>>
): ColonyStorageSummary {
  let depotCount = 0;
  let totalCapacity = 0;
  let totalUsed = 0;
  const totals: Partial<Record<FrontierStorableResourceKey, number>> = {};

  for (const st of Object.values(structures)) {
    if (st.kind !== 'STORAGE_DEPOT') continue;
    depotCount += 1;
    const storage = st.storage ?? createInitialDepotStorageState();
    totalCapacity += storage.capacity;
    for (const [k, v] of Object.entries(storage.items)) {
      if (isStorableResourceKey(k) && typeof v === 'number' && Number.isFinite(v) && v > 0) {
        totalUsed = round2(totalUsed + v);
        totals[k] = round2((totals[k] ?? 0) + v);
      }
    }
  }

  return {
    depotCount,
    totalCapacity: round2(totalCapacity),
    totalUsed: round2(totalUsed),
    totalRemaining: Math.max(0, round2(totalCapacity - totalUsed)),
    totalsByResource: totals,
  };
}

export function hasResourcesForWorkstationRecipe(
  resources: FrontierResourcesState,
  recipe: FrontierWorkstationRecipe
): boolean {
  for (const [key, needed] of Object.entries(recipe.inputs)) {
    if (!needed || needed <= 0) continue;
    if (!isStorableResourceKey(key)) return false;
    if (getShipResourceAmount(resources, key) < needed) {
      return false;
    }
  }
  return true;
}
