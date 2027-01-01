/**
 * GEOMETRIC ARENA: FRONTIER — Stage 6 Pure Deterministic Colony Progression & Missions Engine
 *
 * DOM/Phaser-independent domain module shared by `OfflineFrontierRoom`, UI views, and Node tests.
 *
 * Guarantees:
 * - Deterministic, idempotent, non-destructive backfill for legacy Stage 1-5 worlds:
 *   - Reconstructs ONLY verifiable data (discovered chunks, deterministic biomes, and
 *     existing world-level historical counters like `threatState.totalEnemiesDefeated` and
 *     `threatState.totalRepairsCompleted`).
 *   - NEVER fabricates unknown historical stats (mined totals, built history, recipe counts,
 *     or cleared waves stay strictly 0 / empty until real authoritative events occur).
 * - Colony Rank is linked 1:1 with `world.colony.coreLevel` (1..5).
 * - Single-delivery reward guarantee via monotonic state machine + persistent `claimedRewardIds`.
 * - Authoritative unlock checks for blueprints, workstation recipes, and Colony Core perks.
 */

import {
  FRONTIER_COLONY_RANKS,
  FRONTIER_PROGRESSION_CONFIG,
  FRONTIER_PROGRESSION_MISSIONS,
  getColonyRankSpec,
  getFrontierMissionSpec,
  getRequiredRankForBlueprint,
  getRequiredRankForRecipe,
  type FrontierColonyRankSpec,
  type FrontierMissionObjectiveSpec,
  type FrontierMissionReward,
  type FrontierMissionSpec,
  type FrontierRankRequirementSpec,
} from './FrontierProgressionCatalog';
import {
  cloneColonyProgressionState,
  parseChunkKeyStrict,
  sampleOfflineChunkBiome,
  type FrontierColonyProgressionState,
  type FrontierMissionProgressRecord,
  type FrontierOfflineWorldDocument,
  type NormalizedOfflineSeedMaterial,
  type OfflineBiomeId,
} from './FrontierOfflineTypes';

export type FrontierProgressionEvent =
  | {
      readonly type: 'CHUNK_DISCOVERED';
      readonly chunkKey: string;
      readonly biomeId: OfflineBiomeId;
      readonly eventKey?: string;
    }
  | {
      readonly type: 'RESOURCE_MINED';
      readonly resourceKind: 'minerals' | 'alloy' | 'crystal';
      readonly amount: number;
      readonly asteroidId: string;
      readonly depleted: boolean;
      readonly eventKey?: string;
    }
  | {
      readonly type: 'STRUCTURE_BUILT';
      readonly structureId: string;
      readonly kind: string;
      readonly linkedToCore: boolean;
      readonly eventKey?: string;
    }
  | {
      readonly type: 'RECIPE_CRAFTED';
      readonly recipeId: string;
      readonly outputKey: string;
      readonly outputAmount: number;
      readonly eventKey?: string;
    }
  | {
      readonly type: 'ENEMIES_DEFEATED';
      readonly enemyIds: readonly string[];
    }
  | {
      readonly type: 'WAVE_CLEARED';
      readonly waveNumber: number;
    }
  | {
      readonly type: 'STRUCTURE_REPAIRED';
      readonly targetId: string;
      readonly isCore: boolean;
      readonly hpRestored: number;
      readonly eventKey?: string;
    }
  | {
      readonly type: 'WORLD_STATE_SYNC';
    };

export type FrontierProgressionNotificationKind =
  | 'MISSION_COMPLETED'
  | 'REWARD_CLAIMED'
  | 'RANK_PROMOTED';

export interface FrontierProgressionNotification {
  readonly id: string;
  readonly kind: FrontierProgressionNotificationKind;
  readonly title: string;
  readonly subtitle: string;
  readonly missionId?: string;
  readonly rank?: number;
  readonly simClockMs: number;
}

export interface EvaluatedRankRequirement {
  readonly id: string;
  readonly label: string;
  readonly current: number;
  readonly target: number;
  readonly met: boolean;
}

export interface ColonyRankPromotionStatus {
  readonly currentRank: number;
  readonly currentTitle: string;
  readonly maxRank: number;
  readonly isMaxRank: boolean;
  readonly nextRankSpec: FrontierColonyRankSpec | null;
  readonly requirements: readonly EvaluatedRankRequirement[];
  readonly canPromote: boolean;
}

export type AcceptMissionRejectionReason =
  | 'SESSION_CLOSED'
  | 'UNKNOWN_MISSION'
  | 'NOT_A_CONTRACT'
  | 'MISSION_LOCKED'
  | 'ALREADY_ACTIVE_OR_DONE'
  | 'MAX_ACTIVE_CONTRACTS';

export interface AcceptMissionResult {
  readonly accepted: boolean;
  readonly reason?: AcceptMissionRejectionReason;
  readonly message: string;
  readonly missionId: string;
  readonly notifications: readonly FrontierProgressionNotification[];
}

export type ClaimMissionRewardRejectionReason =
  | 'SESSION_CLOSED'
  | 'UNKNOWN_MISSION'
  | 'DUPLICATE_CLAIM_REQUEST'
  | 'MISSION_NOT_COMPLETED'
  | 'REWARD_ALREADY_CLAIMED';

export interface ClaimMissionRewardResult {
  readonly accepted: boolean;
  readonly reason?: ClaimMissionRewardRejectionReason;
  readonly message: string;
  readonly missionId: string;
  readonly rewardGranted: FrontierMissionReward | null;
  readonly notifications: readonly FrontierProgressionNotification[];
}

export type PromoteColonyRankRejectionReason =
  | 'SESSION_CLOSED'
  | 'DUPLICATE_PROMOTE_REQUEST'
  | 'ALREADY_MAX_RANK'
  | 'REQUIREMENTS_NOT_MET'
  | 'RANK_ALREADY_CLAIMED';

export interface PromoteColonyRankResult {
  readonly accepted: boolean;
  readonly reason?: PromoteColonyRankRejectionReason;
  readonly message: string;
  readonly previousRank: number;
  readonly newRank: number;
  readonly unlockedBlueprintIds: readonly string[];
  readonly unlockedRecipeIds: readonly string[];
  readonly unlockedPerkIds: readonly string[];
  readonly notifications: readonly FrontierProgressionNotification[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clampRank(rawLevel: number): number {
  if (!Number.isFinite(rawLevel)) return FRONTIER_PROGRESSION_CONFIG.MIN_COLONY_RANK;
  return Math.max(
    FRONTIER_PROGRESSION_CONFIG.MIN_COLONY_RANK,
    Math.min(FRONTIER_PROGRESSION_CONFIG.MAX_COLONY_RANK, Math.floor(rawLevel))
  );
}

function recordBoundedEventKey(progression: FrontierColonyProgressionState, key: string): boolean {
  if (progression.processedEventKeys.includes(key)) {
    return false;
  }
  progression.processedEventKeys.push(key);
  const maxKeys = FRONTIER_PROGRESSION_CONFIG.MAX_PROCESSED_EVENT_KEYS;
  if (progression.processedEventKeys.length > maxKeys) {
    progression.processedEventKeys.splice(0, progression.processedEventKeys.length - maxKeys);
  }
  return true;
}

function collectDeterministicBiomes(
  discoveredChunkKeys: readonly string[],
  seedMaterial: NormalizedOfflineSeedMaterial
): OfflineBiomeId[] {
  const biomeSet = new Set<OfflineBiomeId>();
  for (let i = 0; i < discoveredChunkKeys.length; i++) {
    try {
      const { cx, cy } = parseChunkKeyStrict(discoveredChunkKeys[i]);
      const sample = sampleOfflineChunkBiome(seedMaterial, cx, cy);
      biomeSet.add(sample.biomeId);
    } catch {
      // Ignore malformed chunk keys safely
    }
  }
  return Array.from(biomeSet).sort() as OfflineBiomeId[];
}

function countLiveStructures(
  world: FrontierOfflineWorldDocument,
  kinds: readonly string[],
  requireActive: boolean
): number {
  const kindSet = new Set(kinds);
  let count = 0;
  for (const st of Object.values(world.structures)) {
    if (!kindSet.has(st.kind)) continue;
    if (st.hp <= 0) continue;
    if (requireActive && st.operationalState !== 'ACTIVE') continue;
    count += 1;
  }
  return count;
}

function evaluateObjectiveMetricValue(
  world: FrontierOfflineWorldDocument,
  progression: FrontierColonyProgressionState,
  obj: FrontierMissionObjectiveSpec
): number {
  const metric = obj.metric;
  const stats = progression.stats;
  let raw = 0;

  switch (metric.type) {
    case 'DISCOVERED_CHUNKS':
      raw = Math.max(stats.totalChunksDiscovered, world.discoveredChunkKeys.length);
      break;
    case 'DISCOVERED_BIOMES':
      raw = stats.discoveredBiomes.length;
      break;
    case 'MINED_RESOURCE':
      if (metric.resourceKind === 'ANY') {
        raw =
          stats.totalResourcesMined.minerals +
          stats.totalResourcesMined.alloy +
          stats.totalResourcesMined.crystal;
      } else {
        raw = stats.totalResourcesMined[metric.resourceKind];
      }
      break;
    case 'ASTEROIDS_DEPLETED':
      raw = stats.totalAsteroidsDepleted;
      break;
    case 'LIVE_ACTIVE_STRUCTURES':
      raw = countLiveStructures(world, metric.kinds, true);
      break;
    case 'LIVE_PRESENT_STRUCTURES':
      raw = countLiveStructures(world, metric.kinds, false);
      break;
    case 'GRID_SURPLUS_ACTIVE':
      raw = world.colony.energyGrid?.gridStatus === 'SURPLUS' ? 1 : 0;
      break;
    case 'CRAFTED_RECIPE':
      raw = stats.totalRecipesCraftedById[metric.recipeId] ?? 0;
      break;
    case 'CRAFTED_TOTAL':
      raw = stats.totalRecipesCrafted;
      break;
    case 'WAVES_CLEARED':
      raw = stats.totalWavesCleared;
      break;
    case 'ENEMIES_DEFEATED':
      raw = stats.totalEnemiesDefeated;
      break;
    case 'REPAIRS_COMPLETED':
      raw = stats.totalRepairsCompleted;
      break;
  }

  if (!Number.isFinite(raw) || raw < 0) return 0;
  return Math.min(obj.target, Math.floor(raw * 100) / 100);
}

function areMissionPrerequisitesMet(
  progression: FrontierColonyProgressionState,
  spec: FrontierMissionSpec
): boolean {
  if (progression.colonyRank < spec.minRank) {
    return false;
  }
  for (const preId of spec.prerequisiteMissionIds) {
    const rec = progression.missions[preId];
    if (!rec || (rec.status !== 'COMPLETED' && rec.status !== 'CLAIMED')) {
      return false;
    }
  }
  return true;
}

function syncTrackedMissions(progression: FrontierColonyProgressionState): void {
  // Retain only currently ACTIVE or COMPLETED missions in tracked list
  const validTracked: string[] = [];
  for (const mid of progression.trackedMissionIds) {
    const rec = progression.missions[mid];
    if (!rec || (rec.status !== 'ACTIVE' && rec.status !== 'COMPLETED')) continue;
    if (!validTracked.includes(mid)) {
      validTracked.push(mid);
    }
  }

  // Auto-pin up to 2 MAIN active/completed missions if player has free tracker slots
  if (validTracked.length < 2) {
    for (const spec of FRONTIER_PROGRESSION_MISSIONS) {
      if (validTracked.length >= 2) break;
      if (spec.kind !== 'MAIN') continue;
      const rec = progression.missions[spec.id];
      if (!rec || (rec.status !== 'ACTIVE' && rec.status !== 'COMPLETED')) continue;
      if (!validTracked.includes(spec.id)) {
        validTracked.push(spec.id);
      }
    }
  }

  progression.trackedMissionIds = validTracked.slice(0, FRONTIER_PROGRESSION_CONFIG.MAX_TRACKED_MISSIONS);
}

/**
 * Deterministically evaluates mission unlock transitions and objective completion.
 * Runs in up to 3 passes so completing a MAIN mission immediately unlocks its chained follow-up.
 */
function evaluateAllMissions(
  world: FrontierOfflineWorldDocument,
  progression: FrontierColonyProgressionState,
  simClockMs: number,
  emitNotifications: boolean
): FrontierProgressionNotification[] {
  const notifications: FrontierProgressionNotification[] = [];

  for (let pass = 0; pass < 3; pass++) {
    let anyStatusChanged = false;

    for (const spec of FRONTIER_PROGRESSION_MISSIONS) {
      let rec = progression.missions[spec.id];
      if (!rec) {
        const objectiveProgress: Record<string, number> = {};
        for (const obj of spec.objectives) {
          objectiveProgress[obj.id] = 0;
        }
        rec = {
          missionId: spec.id,
          status: 'LOCKED',
          objectiveProgress,
          acceptedAtSimMs: null,
          completedAtSimMs: null,
          claimedAtSimMs: null,
        };
        progression.missions[spec.id] = rec;
      }

      // Already terminal claimed state -> never regress
      if (rec.status === 'CLAIMED') {
        for (const obj of spec.objectives) {
          rec.objectiveProgress[obj.id] = obj.target;
        }
        continue;
      }

      // Already completed (awaiting player reward claim) -> preserve completion monotonically
      if (rec.status === 'COMPLETED') {
        for (const obj of spec.objectives) {
          rec.objectiveProgress[obj.id] = obj.target;
        }
        continue;
      }

      // Check unlock eligibility for LOCKED missions
      if (rec.status === 'LOCKED') {
        if (areMissionPrerequisitesMet(progression, spec)) {
          if (spec.kind === 'MAIN') {
            rec.status = 'ACTIVE';
            rec.acceptedAtSimMs = simClockMs;
          } else {
            rec.status = 'AVAILABLE';
          }
          anyStatusChanged = true;
        } else {
          continue;
        }
      }

      // AVAILABLE contracts wait for explicit player acceptance before tracking progress
      if (rec.status === 'AVAILABLE') {
        continue;
      }

      // Evaluate ACTIVE mission objectives
      if (rec.status === 'ACTIVE') {
        let allMet = true;
        for (const obj of spec.objectives) {
          const val = evaluateObjectiveMetricValue(world, progression, obj);
          rec.objectiveProgress[obj.id] = val;
          if (val < obj.target) {
            allMet = false;
          }
        }
        if (allMet) {
          rec.status = 'COMPLETED';
          rec.completedAtSimMs = simClockMs;
          anyStatusChanged = true;
          if (emitNotifications) {
            notifications.push({
              id: `notif_mission_complete_${spec.id}`,
              kind: 'MISSION_COMPLETED',
              title: 'Misión completada',
              subtitle: `${spec.title} — Reclama tu recompensa en el panel de Misiones.`,
              missionId: spec.id,
              simClockMs,
            });
          }
        }
      }
    }

    if (!anyStatusChanged) {
      break;
    }
  }

  progression.lastEvaluatedSimMs = Math.max(progression.lastEvaluatedSimMs, simClockMs);
  syncTrackedMissions(progression);
  return notifications;
}

/**
 * Ensures `world.progression` exists in memory using strict, honest, non-destructive,
 * deterministic, idempotent backfill for legacy Stage 1-5 worlds:
 *
 * - Reconstructs ONLY verifiable data:
 *   - `discoveredChunkKeys` & deterministic `discoveredBiomes` (via `sampleOfflineChunkBiome`).
 *   - Existing world-level counters: `threatState.totalEnemiesDefeated`,
 *     `threatState.totalRepairsCompleted`.
 * - Initializes ALL unknown historical counters strictly to `0` / `{}` / `[]`:
 *   - Does NOT infer `totalStructuresBuiltByKind` from current `world.structures`.
 *   - Does NOT invent `totalRecipesCrafted` or `totalRecipesCraftedById`.
 *   - Does NOT deduce `totalWavesCleared` / `highestWaveCleared` / `clearedWaveNumbers` from `waveNumber`/`phase`.
 *   - Does NOT invent `totalResourcesMined` or `totalAsteroidsDepleted`.
 * - Links `colonyRank` 1:1 with `world.colony.coreLevel`.
 */
export function ensureColonyProgressionState(
  world: FrontierOfflineWorldDocument,
  seedMaterial: NormalizedOfflineSeedMaterial
): FrontierColonyProgressionState {
  const simClockMs = world.colony.energyGrid?.simulationClockMs ?? 0;

  if (!world.progression) {
    const rank = clampRank(world.colony.coreLevel);
    world.colony.coreLevel = rank;

    const discoveredBiomes = collectDeterministicBiomes(world.discoveredChunkKeys, seedMaterial);

    // Populate rank unlocks cleanly if a legacy world somehow had coreLevel > 1
    const unlockedBlueprints = new Set<string>();
    const unlockedRecipes = new Set<string>();
    const unlockedPerks = new Set<string>();
    const claimedRewards = new Set<string>();
    for (let r = 2; r <= rank; r++) {
      const rSpec = getColonyRankSpec(r);
      if (!rSpec) continue;
      for (const b of rSpec.unlockBlueprintIds) unlockedBlueprints.add(b);
      for (const rc of rSpec.unlockRecipeIds) unlockedRecipes.add(rc);
      for (const pk of rSpec.unlockPerkIds) unlockedPerks.add(pk);
      claimedRewards.add(`rank:${r}`);
    }

    // Strict honest backfill: ONLY verifiable world-level counters; unknown history = 0
    const verifiableKills = world.colony.threatState?.totalEnemiesDefeated ?? 0;
    const verifiableRepairs = world.colony.threatState?.totalRepairsCompleted ?? 0;

    const progression: FrontierColonyProgressionState = {
      progressionVersion: 1,
      colonyRank: rank,
      trackedMissionIds: [],
      missions: {},
      unlockedBlueprintIds: Array.from(unlockedBlueprints).sort(),
      unlockedRecipeIds: Array.from(unlockedRecipes).sort(),
      unlockedPerkIds: Array.from(unlockedPerks).sort(),
      claimedRewardIds: Array.from(claimedRewards).sort(),
      processedEventKeys: [],
      stats: {
        totalChunksDiscovered: world.discoveredChunkKeys.length,
        discoveredBiomes,
        totalResourcesMined: {
          minerals: 0,
          alloy: 0,
          crystal: 0,
        },
        totalAsteroidsDepleted: 0,
        totalStructuresBuiltByKind: {},
        totalRecipesCrafted: 0,
        totalRecipesCraftedById: {},
        totalEnemiesDefeated: Math.max(0, Math.floor(verifiableKills)),
        totalWavesCleared: 0,
        highestWaveCleared: 0,
        clearedWaveNumbers: [],
        totalRepairsCompleted: Math.max(0, Math.floor(verifiableRepairs)),
      },
      lastEvaluatedSimMs: simClockMs,
    };

    evaluateAllMissions(world, progression, simClockMs, false);
    world.progression = progression;
    return progression;
  }

  // Existing progression: enforce 1:1 colonyRank <-> coreLevel sync & idempotent evaluation
  const p = world.progression;
  const clampedRank = clampRank(p.colonyRank);
  p.colonyRank = clampedRank;
  world.colony.coreLevel = clampedRank;

  // Keep discovered chunk/biome stats synchronized deterministically if new chunks were added externally
  if (world.discoveredChunkKeys.length > p.stats.totalChunksDiscovered) {
    p.stats.totalChunksDiscovered = world.discoveredChunkKeys.length;
  }
  const recomputedBiomes = collectDeterministicBiomes(world.discoveredChunkKeys, seedMaterial);
  if (recomputedBiomes.length > 0) {
    const mergedBiomes = new Set<OfflineBiomeId>([...p.stats.discoveredBiomes, ...recomputedBiomes]);
    p.stats.discoveredBiomes = Array.from(mergedBiomes).sort() as OfflineBiomeId[];
  }

  evaluateAllMissions(world, p, simClockMs, false);
  return p;
}

/**
 * Processes an authoritative internal game event emitted by `OfflineFrontierRoom` after
 * the underlying world mutation has already been validated and committed.
 */
export function recordColonyProgressionEvent(input: {
  readonly world: FrontierOfflineWorldDocument;
  readonly seedMaterial: NormalizedOfflineSeedMaterial;
  readonly event: FrontierProgressionEvent;
}): {
  readonly changed: boolean;
  readonly notifications: readonly FrontierProgressionNotification[];
} {
  const { world, seedMaterial, event } = input;
  const p = ensureColonyProgressionState(world, seedMaterial);
  const simClockMs = world.colony.energyGrid?.simulationClockMs ?? 0;

  let statsMutated = false;

  switch (event.type) {
    case 'CHUNK_DISCOVERED': {
      const key = event.eventKey ?? `chunk:${event.chunkKey}`;
      if (recordBoundedEventKey(p, key)) {
        p.stats.totalChunksDiscovered = Math.max(
          p.stats.totalChunksDiscovered,
          world.discoveredChunkKeys.length
        );
        if (!p.stats.discoveredBiomes.includes(event.biomeId)) {
          p.stats.discoveredBiomes = [...p.stats.discoveredBiomes, event.biomeId].sort() as OfflineBiomeId[];
        }
        statsMutated = true;
      }
      break;
    }

    case 'RESOURCE_MINED': {
      if (!Number.isFinite(event.amount) || event.amount <= 0) {
        return { changed: false, notifications: [] };
      }
      if (event.eventKey && !recordBoundedEventKey(p, event.eventKey)) {
        return { changed: false, notifications: [] };
      }
      p.stats.totalResourcesMined[event.resourceKind] = round2(
        p.stats.totalResourcesMined[event.resourceKind] + event.amount
      );
      if (event.depleted) {
        const depKey = `asteroid_depleted:${event.asteroidId}`;
        if (recordBoundedEventKey(p, depKey)) {
          p.stats.totalAsteroidsDepleted += 1;
        }
      }
      statsMutated = true;
      break;
    }

    case 'STRUCTURE_BUILT': {
      const key = event.eventKey ?? `build:${event.structureId}`;
      if (recordBoundedEventKey(p, key)) {
        p.stats.totalStructuresBuiltByKind[event.kind] =
          (p.stats.totalStructuresBuiltByKind[event.kind] ?? 0) + 1;
        statsMutated = true;
      }
      break;
    }

    case 'RECIPE_CRAFTED': {
      if (!Number.isFinite(event.outputAmount) || event.outputAmount <= 0) {
        return { changed: false, notifications: [] };
      }
      if (event.eventKey && !recordBoundedEventKey(p, event.eventKey)) {
        return { changed: false, notifications: [] };
      }
      p.stats.totalRecipesCrafted += 1;
      p.stats.totalRecipesCraftedById[event.recipeId] =
        (p.stats.totalRecipesCraftedById[event.recipeId] ?? 0) + 1;
      statsMutated = true;
      break;
    }

    case 'ENEMIES_DEFEATED': {
      for (const eid of event.enemyIds) {
        if (!eid || typeof eid !== 'string') continue;
        if (recordBoundedEventKey(p, `enemy_kill:${eid}`)) {
          p.stats.totalEnemiesDefeated += 1;
          statsMutated = true;
        }
      }
      break;
    }

    case 'WAVE_CLEARED': {
      if (!Number.isInteger(event.waveNumber) || event.waveNumber < 1) {
        return { changed: false, notifications: [] };
      }
      // Strict per-wave deduplication so clearing a wave via damageEnemy() OR stepColonySimulation()
      // NEVER counts the same wave twice.
      if (!p.stats.clearedWaveNumbers.includes(event.waveNumber)) {
        p.stats.clearedWaveNumbers = [...p.stats.clearedWaveNumbers, event.waveNumber].sort(
          (a, b) => a - b
        );
        p.stats.totalWavesCleared = p.stats.clearedWaveNumbers.length;
        p.stats.highestWaveCleared = Math.max(p.stats.highestWaveCleared, event.waveNumber);
        statsMutated = true;
      }
      break;
    }

    case 'STRUCTURE_REPAIRED': {
      if (!Number.isFinite(event.hpRestored) || event.hpRestored <= 0) {
        return { changed: false, notifications: [] };
      }
      if (event.eventKey && !recordBoundedEventKey(p, event.eventKey)) {
        return { changed: false, notifications: [] };
      }
      p.stats.totalRepairsCompleted += 1;
      statsMutated = true;
      break;
    }

    case 'WORLD_STATE_SYNC':
      break;
  }

  const notifications = evaluateAllMissions(world, p, simClockMs, true);
  return {
    changed: statsMutated || notifications.length > 0,
    notifications,
  };
}

export function acceptColonyMission(input: {
  readonly world: FrontierOfflineWorldDocument;
  readonly seedMaterial: NormalizedOfflineSeedMaterial;
  readonly missionId: string;
}): AcceptMissionResult {
  const { world, seedMaterial, missionId } = input;
  const spec = getFrontierMissionSpec(missionId);
  if (!spec) {
    return {
      accepted: false,
      reason: 'UNKNOWN_MISSION',
      message: 'Misión desconocida.',
      missionId,
      notifications: [],
    };
  }
  if (spec.kind !== 'CONTRACT') {
    return {
      accepted: false,
      reason: 'NOT_A_CONTRACT',
      message: 'Las misiones principales se activan automáticamente.',
      missionId,
      notifications: [],
    };
  }

  const p = ensureColonyProgressionState(world, seedMaterial);
  const rec = p.missions[missionId];
  if (!rec || rec.status === 'LOCKED') {
    return {
      accepted: false,
      reason: 'MISSION_LOCKED',
      message: `Esta misión requiere Rango de Colonia ${spec.minRank} y sus prerrequisitos.`,
      missionId,
      notifications: [],
    };
  }
  if (rec.status !== 'AVAILABLE') {
    return {
      accepted: false,
      reason: 'ALREADY_ACTIVE_OR_DONE',
      message: 'Este contrato ya está activo o completado.',
      missionId,
      notifications: [],
    };
  }

  let activeContracts = 0;
  for (const mSpec of FRONTIER_PROGRESSION_MISSIONS) {
    if (mSpec.kind !== 'CONTRACT') continue;
    if (p.missions[mSpec.id]?.status === 'ACTIVE') {
      activeContracts += 1;
    }
  }
  if (activeContracts >= FRONTIER_PROGRESSION_CONFIG.MAX_ACTIVE_CONTRACTS) {
    return {
      accepted: false,
      reason: 'MAX_ACTIVE_CONTRACTS',
      message: `Límite de ${FRONTIER_PROGRESSION_CONFIG.MAX_ACTIVE_CONTRACTS} contratos activos simultáneos alcanzado.`,
      missionId,
      notifications: [],
    };
  }

  const simClockMs = world.colony.energyGrid?.simulationClockMs ?? 0;
  rec.status = 'ACTIVE';
  rec.acceptedAtSimMs = simClockMs;
  if (
    p.trackedMissionIds.length < FRONTIER_PROGRESSION_CONFIG.MAX_TRACKED_MISSIONS &&
    !p.trackedMissionIds.includes(missionId)
  ) {
    p.trackedMissionIds.push(missionId);
  }

  const notifications = evaluateAllMissions(world, p, simClockMs, true);
  return {
    accepted: true,
    message: `Contrato aceptado: ${spec.title}.`,
    missionId,
    notifications,
  };
}

export function setColonyMissionTracked(input: {
  readonly world: FrontierOfflineWorldDocument;
  readonly seedMaterial: NormalizedOfflineSeedMaterial;
  readonly missionId: string;
  readonly tracked: boolean;
}): { readonly accepted: boolean; readonly trackedMissionIds: string[]; readonly message: string } {
  const { world, seedMaterial, missionId, tracked } = input;
  const p = ensureColonyProgressionState(world, seedMaterial);
  const rec = p.missions[missionId];
  if (!rec) {
    return {
      accepted: false,
      trackedMissionIds: [...p.trackedMissionIds],
      message: 'Misión no encontrada.',
    };
  }

  if (!tracked) {
    p.trackedMissionIds = p.trackedMissionIds.filter((id) => id !== missionId);
    return {
      accepted: true,
      trackedMissionIds: [...p.trackedMissionIds],
      message: 'Objetivo retirado del seguimiento rápido.',
    };
  }

  if (rec.status !== 'ACTIVE' && rec.status !== 'COMPLETED') {
    return {
      accepted: false,
      trackedMissionIds: [...p.trackedMissionIds],
      message: 'Solo puedes fijar misiones activas o listas para reclamar.',
    };
  }

  if (!p.trackedMissionIds.includes(missionId)) {
    const next = [...p.trackedMissionIds, missionId];
    if (next.length > FRONTIER_PROGRESSION_CONFIG.MAX_TRACKED_MISSIONS) {
      next.shift();
    }
    p.trackedMissionIds = next;
  }

  return {
    accepted: true,
    trackedMissionIds: [...p.trackedMissionIds],
    message: 'Objetivo fijado en el seguimiento rápido.',
  };
}

/**
 * Atomically claims the resource reward for a COMPLETED mission.
 * Strictly idempotent: checks `status === 'COMPLETED'` AND `!claimedRewardIds.includes(rewardKey)`.
 */
export function claimColonyMissionReward(input: {
  readonly world: FrontierOfflineWorldDocument;
  readonly seedMaterial: NormalizedOfflineSeedMaterial;
  readonly missionId: string;
}): ClaimMissionRewardResult {
  const { world, seedMaterial, missionId } = input;
  const spec = getFrontierMissionSpec(missionId);
  if (!spec) {
    return {
      accepted: false,
      reason: 'UNKNOWN_MISSION',
      message: 'Misión desconocida.',
      missionId,
      rewardGranted: null,
      notifications: [],
    };
  }

  const p = ensureColonyProgressionState(world, seedMaterial);
  const rec = p.missions[missionId];
  const rewardKey = `mission:${missionId}`;

  if (p.claimedRewardIds.includes(rewardKey) || rec?.status === 'CLAIMED') {
    return {
      accepted: false,
      reason: 'REWARD_ALREADY_CLAIMED',
      message: 'La recompensa de esta misión ya fue reclamada.',
      missionId,
      rewardGranted: null,
      notifications: [],
    };
  }

  if (!rec || rec.status !== 'COMPLETED') {
    return {
      accepted: false,
      reason: 'MISSION_NOT_COMPLETED',
      message: 'Debes completar todos los objetivos de la misión antes de reclamar su recompensa.',
      missionId,
      rewardGranted: null,
      notifications: [],
    };
  }

  const simClockMs = world.colony.energyGrid?.simulationClockMs ?? 0;
  const reward = spec.reward;

  // Atomic commit in memory: mark CLAIMED + record ledger + credit exact resources
  rec.status = 'CLAIMED';
  rec.claimedAtSimMs = simClockMs;
  p.claimedRewardIds = [...p.claimedRewardIds, rewardKey].sort();
  p.trackedMissionIds = p.trackedMissionIds.filter((id) => id !== missionId);

  if (reward.minerals && reward.minerals > 0) {
    world.resources.minerals = round2(world.resources.minerals + reward.minerals);
  }
  if (reward.alloy && reward.alloy > 0) {
    world.resources.alloy = round2(world.resources.alloy + reward.alloy);
  }
  if (reward.crystal && reward.crystal > 0) {
    world.resources.crystal = round2(world.resources.crystal + reward.crystal);
  }
  if (reward.biomass && reward.biomass > 0) {
    world.resources.biomass = round2(world.resources.biomass + reward.biomass);
  }
  if (reward.custom) {
    if (!world.resources.custom) {
      world.resources.custom = {};
    }
    for (const [ck, cv] of Object.entries(reward.custom)) {
      if (cv > 0) {
        world.resources.custom[ck] = round2((world.resources.custom[ck] ?? 0) + cv);
      }
    }
  }

  const followUpNotifications = evaluateAllMissions(world, p, simClockMs, true);
  const claimNotif: FrontierProgressionNotification = {
    id: `notif_reward_claimed_${missionId}`,
    kind: 'REWARD_CLAIMED',
    title: 'Recompensa reclamada',
    subtitle: `${spec.title} acreditada en el inventario.`,
    missionId,
    simClockMs,
  };

  return {
    accepted: true,
    message: `Recompensa de "${spec.title}" reclamada correctamente.`,
    missionId,
    rewardGranted: {
      ...reward,
      custom: reward.custom ? { ...reward.custom } : undefined,
    },
    notifications: [claimNotif, ...followUpNotifications],
  };
}

function evaluateRankRequirement(
  world: FrontierOfflineWorldDocument,
  progression: FrontierColonyProgressionState,
  req: FrontierRankRequirementSpec
): EvaluatedRankRequirement {
  let current = 0;

  switch (req.kind) {
    case 'MISSION_COMPLETED': {
      const mRec = req.missionId ? progression.missions[req.missionId] : undefined;
      current = mRec && (mRec.status === 'COMPLETED' || mRec.status === 'CLAIMED') ? 1 : 0;
      break;
    }
    case 'DISCOVERED_CHUNKS':
      current = Math.max(progression.stats.totalChunksDiscovered, world.discoveredChunkKeys.length);
      break;
    case 'LIVE_ACTIVE_STRUCTURES':
      current = countLiveStructures(world, req.structureKinds ?? [], true);
      break;
    case 'LIVE_PRESENT_STRUCTURES':
      current = countLiveStructures(world, req.structureKinds ?? [], false);
      break;
    case 'WAVES_CLEARED':
      current = progression.stats.totalWavesCleared;
      break;
    case 'ENEMIES_DEFEATED':
      current = progression.stats.totalEnemiesDefeated;
      break;
    case 'REPAIRS_COMPLETED':
      current = progression.stats.totalRepairsCompleted;
      break;
  }

  const clampedCurrent = Math.min(req.target, Math.max(0, Math.floor(current)));
  return {
    id: req.id,
    label: req.label,
    current: clampedCurrent,
    target: req.target,
    met: clampedCurrent >= req.target,
  };
}

export function evaluateNextColonyRankStatus(
  world: FrontierOfflineWorldDocument,
  seedMaterial: NormalizedOfflineSeedMaterial
): ColonyRankPromotionStatus {
  const p = ensureColonyProgressionState(world, seedMaterial);
  const currentRank = p.colonyRank;
  const currentSpec = getColonyRankSpec(currentRank) ?? FRONTIER_COLONY_RANKS[0];
  const maxRank = FRONTIER_PROGRESSION_CONFIG.MAX_COLONY_RANK;

  if (currentRank >= maxRank) {
    return {
      currentRank,
      currentTitle: currentSpec.title,
      maxRank,
      isMaxRank: true,
      nextRankSpec: null,
      requirements: [],
      canPromote: false,
    };
  }

  const nextSpec = getColonyRankSpec(currentRank + 1)!;
  const evaluated = nextSpec.requirements.map((req) => evaluateRankRequirement(world, p, req));
  const canPromote =
    evaluated.every((r) => r.met) && !p.claimedRewardIds.includes(`rank:${nextSpec.rank}`);

  return {
    currentRank,
    currentTitle: currentSpec.title,
    maxRank,
    isMaxRank: false,
    nextRankSpec: nextSpec,
    requirements: evaluated,
    canPromote,
  };
}

/**
 * Verifies every requirement for `currentRank + 1`, promotes `colonyRank` & `colony.coreLevel`
 * atomically, grants Tier unlocks + permanent Core perks exactly once, and unlocks next-rank missions.
 */
export function promoteColonyRank(input: {
  readonly world: FrontierOfflineWorldDocument;
  readonly seedMaterial: NormalizedOfflineSeedMaterial;
}): PromoteColonyRankResult {
  const { world, seedMaterial } = input;
  const p = ensureColonyProgressionState(world, seedMaterial);
  const prevRank = p.colonyRank;
  const status = evaluateNextColonyRankStatus(world, seedMaterial);

  if (status.isMaxRank || !status.nextRankSpec) {
    return {
      accepted: false,
      reason: 'ALREADY_MAX_RANK',
      message: 'La colonia ya ha alcanzado el rango máximo (Rango 5).',
      previousRank: prevRank,
      newRank: prevRank,
      unlockedBlueprintIds: [],
      unlockedRecipeIds: [],
      unlockedPerkIds: [],
      notifications: [],
    };
  }

  const nextSpec = status.nextRankSpec;
  const rankKey = `rank:${nextSpec.rank}`;
  if (p.claimedRewardIds.includes(rankKey)) {
    return {
      accepted: false,
      reason: 'RANK_ALREADY_CLAIMED',
      message: `El ascenso a Rango ${nextSpec.rank} ya fue aplicado.`,
      previousRank: prevRank,
      newRank: prevRank,
      unlockedBlueprintIds: [],
      unlockedRecipeIds: [],
      unlockedPerkIds: [],
      notifications: [],
    };
  }

  if (!status.canPromote) {
    const firstMissing = status.requirements.find((r) => !r.met);
    return {
      accepted: false,
      reason: 'REQUIREMENTS_NOT_MET',
      message: firstMissing
        ? `Requisito pendiente para Rango ${nextSpec.rank}: ${firstMissing.label}.`
        : `Faltan requisitos para ascender a Rango ${nextSpec.rank}.`,
      previousRank: prevRank,
      newRank: prevRank,
      unlockedBlueprintIds: [],
      unlockedRecipeIds: [],
      unlockedPerkIds: [],
      notifications: [],
    };
  }

  const simClockMs = world.colony.energyGrid?.simulationClockMs ?? 0;

  // Atomic rank promotion synced 1:1 with colony.coreLevel
  p.colonyRank = nextSpec.rank;
  world.colony.coreLevel = nextSpec.rank;
  p.claimedRewardIds = [...p.claimedRewardIds, rankKey].sort();

  const bpSet = new Set(p.unlockedBlueprintIds);
  for (const id of nextSpec.unlockBlueprintIds) bpSet.add(id);
  p.unlockedBlueprintIds = Array.from(bpSet).sort();

  const rcSet = new Set(p.unlockedRecipeIds);
  for (const id of nextSpec.unlockRecipeIds) rcSet.add(id);
  p.unlockedRecipeIds = Array.from(rcSet).sort();

  const pkSet = new Set(p.unlockedPerkIds);
  for (const id of nextSpec.unlockPerkIds) pkSet.add(id);
  p.unlockedPerkIds = Array.from(pkSet).sort();

  // Apply permanent Colony Core bonuses exactly once
  if (nextSpec.coreMaxHpBonus > 0) {
    world.colony.coreMaxHp = round2(world.colony.coreMaxHp + nextSpec.coreMaxHpBonus);
    if (world.colony.coreHp > 0) {
      world.colony.coreHp = Math.min(
        world.colony.coreMaxHp,
        round2(world.colony.coreHp + nextSpec.coreMaxHpBonus)
      );
    }
  }
  if (nextSpec.coreMaxShieldBonus > 0) {
    world.colony.coreMaxShield = round2(world.colony.coreMaxShield + nextSpec.coreMaxShieldBonus);
    if (world.colony.coreHp > 0) {
      world.colony.coreShield = Math.min(
        world.colony.coreMaxShield,
        round2(world.colony.coreShield + nextSpec.coreMaxShieldBonus)
      );
    }
  }

  const followUpNotifs = evaluateAllMissions(world, p, simClockMs, true);
  const rankNotif: FrontierProgressionNotification = {
    id: `notif_rank_promoted_${nextSpec.rank}`,
    kind: 'RANK_PROMOTED',
    title: `Colonia ascendida a Rango ${nextSpec.rank}`,
    subtitle: `${nextSpec.title}: nuevos planos y recetas desbloqueados.`,
    rank: nextSpec.rank,
    simClockMs,
  };

  return {
    accepted: true,
    message: `¡Colonia ascendida a Rango ${nextSpec.rank} (${nextSpec.title})!`,
    previousRank: prevRank,
    newRank: nextSpec.rank,
    unlockedBlueprintIds: [...nextSpec.unlockBlueprintIds],
    unlockedRecipeIds: [...nextSpec.unlockRecipeIds],
    unlockedPerkIds: [...nextSpec.unlockPerkIds],
    notifications: [rankNotif, ...followUpNotifs],
  };
}

// ============================================================================
// Authoritative Unlock & Bonus Queries (Shared by Room, Economy, Build & UI)
// ============================================================================

export function isBlueprintUnlockedForWorld(
  world: FrontierOfflineWorldDocument,
  blueprintId: string
): boolean {
  const reqRank = getRequiredRankForBlueprint(blueprintId);
  if (reqRank <= 1) return true;
  const p = world.progression;
  if (!p) return false;
  return p.unlockedBlueprintIds.includes(blueprintId);
}

export function isRecipeUnlockedForWorld(
  world: FrontierOfflineWorldDocument,
  recipeId: string
): boolean {
  const reqRank = getRequiredRankForRecipe(recipeId);
  if (reqRank <= 1) return true;
  const p = world.progression;
  if (!p) return false;
  return p.unlockedRecipeIds.includes(recipeId);
}

export function getColonyProgressionEnergyReserveBonus(
  world: FrontierOfflineWorldDocument
): number {
  const p = world.progression;
  if (!p || p.unlockedPerkIds.length === 0) return 0;
  let bonus = 0;
  for (const rSpec of FRONTIER_COLONY_RANKS) {
    if (rSpec.energyReserveCapacityBonus <= 0) continue;
    if (rSpec.unlockPerkIds.some((pk) => p.unlockedPerkIds.includes(pk))) {
      bonus += rSpec.energyReserveCapacityBonus;
    }
  }
  return bonus;
}

export function getProgressionSnapshotCopy(
  world: FrontierOfflineWorldDocument,
  seedMaterial: NormalizedOfflineSeedMaterial
): {
  readonly state: FrontierColonyProgressionState;
  readonly rankStatus: ColonyRankPromotionStatus;
  readonly claimableMissionCount: number;
  readonly activeMissionCount: number;
  readonly completedMissionCount: number;
} {
  const p = ensureColonyProgressionState(world, seedMaterial);
  const rankStatus = evaluateNextColonyRankStatus(world, seedMaterial);
  let claimableMissionCount = 0;
  let activeMissionCount = 0;
  let completedMissionCount = 0;

  for (const rec of Object.values(p.missions)) {
    if (rec.status === 'COMPLETED') {
      claimableMissionCount += 1;
      completedMissionCount += 1;
    } else if (rec.status === 'CLAIMED') {
      completedMissionCount += 1;
    } else if (rec.status === 'ACTIVE') {
      activeMissionCount += 1;
    }
  }

  return {
    state: cloneColonyProgressionState(p),
    rankStatus,
    claimableMissionCount,
    activeMissionCount,
    completedMissionCount,
  };
}

export function getActiveMissionSpecs(
  progression: FrontierColonyProgressionState
): FrontierMissionSpec[] {
  const out: FrontierMissionSpec[] = [];
  for (const spec of FRONTIER_PROGRESSION_MISSIONS) {
    if (progression.missions[spec.id]?.status === 'ACTIVE') {
      out.push(spec);
    }
  }
  return out;
}
