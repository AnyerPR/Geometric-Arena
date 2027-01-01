/**
 * Geometric Arena: Frontier — Stage 5 Deterministic Colony Defense, Threat & Integrity Engine
 *
 * Pure, frame-rate-independent simulation module executed in fixed 250ms simulation quanta
 * alongside `FrontierColonyEconomy.ts`.
 *
 * Guarantees:
 * - Deterministic PRNG seeded by world seed + wave + counter (zero Math.random).
 * - Strict simultaneous enemy cap (never spawns infinitely).
 * - Structure HP clamping (>= 0), armor mitigation, non-free validated repairs.
 * - Safe STORAGE_DEPOT salvage upon destruction (zero inventory loss, duplication, or NaN).
 * - Immediate power-grid recalculation on structure destruction or repair.
 * - Functional TURRET logic strictly gated by operationalState === 'ACTIVE', energy reserve,
 *   configurable ammo cost, simulation-clock cooldowns (zero frame-duplicate shots), and live targets.
 * - Colony Core defeat condition (coreHp === 0) NEVER deletes the world or wipes saved progress.
 * - Offline policy: PAUSED_WHILE_OFFLINE (no offline combat catch-up).
 */

import {
  FRONTIER_OFFLINE_LIMITS,
  FrontierColonyThreatState,
  FrontierEnemyArchetype,
  FrontierEnemyRecord,
  FrontierOfflineWorldDocument,
  FrontierResourcesState,
  FrontierStructureKind,
  FrontierStructureRecord,
  FrontierStructureTurretState,
  FrontierThreatConfig,
  getOfflineWorldBounds,
} from './FrontierOfflineTypes';
import {
  FRONTIER_BUILD_CONFIG,
  FrontierResourceCost,
  getFrontierBuildBlueprint,
} from './FrontierBuildCatalog';
import {
  FRONTIER_COLONY_CONFIG,
  applyColonyPowerGridEvaluation,
  evaluateColonyPowerGrid,
  getShipResourceAmount,
  isStorableResourceKey,
  setShipResourceAmount,
  FrontierStorableResourceKey,
} from './FrontierColonyEconomy';
import {
  FrontierSolidCollider,
  SolidAabbCollider,
  collectFrontierSolidColliders,
  isStructurePhysicallySolid,
  resolveCircleMovementCollisions,
} from './FrontierCollisionPhysics';
import {
  normalizeAngleRad,
  rotateAngleAtRate,
  shortestAngleDeltaRad,
} from './FrontierShipKinematics';

/**
 * Exact 60 Hz motion substeps synchronized with the 250 ms deterministic simulation quantum:
 * 15 * (250 / 15 ms) = 250.000 ms (exact integer ratio -> bit-for-bit FPS-independent determinism).
 */
export const ENEMY_MOTION_SUBSTEPS_PER_QUANTUM = 15;
export const ENEMY_MOTION_STEP_MS =
  FRONTIER_COLONY_CONFIG.SIM_QUANTUM_MS / ENEMY_MOTION_SUBSTEPS_PER_QUANTUM;

export interface EnemyArchetypeKinematicsSpec {
  readonly accelPxPerSec2: number;
  readonly decelPxPerSec2: number;
  readonly turnRateRadPerSec: number;
  readonly arrivalBrakeDistancePx: number;
}

export const ENEMY_KINEMATICS_BY_ARCHETYPE: Readonly<
  Record<FrontierEnemyArchetype, EnemyArchetypeKinematicsSpec>
> = Object.freeze({
  SCOUT_DRONE: Object.freeze({
    accelPxPerSec2: 380,
    decelPxPerSec2: 460,
    turnRateRadPerSec: 6.2,
    arrivalBrakeDistancePx: 34,
  }),
  RAIDER_CORVETTE: Object.freeze({
    accelPxPerSec2: 270,
    decelPxPerSec2: 340,
    turnRateRadPerSec: 4.5,
    arrivalBrakeDistancePx: 42,
  }),
  SIEGE_CRUISER: Object.freeze({
    accelPxPerSec2: 190,
    decelPxPerSec2: 250,
    turnRateRadPerSec: 3.1,
    arrivalBrakeDistancePx: 52,
  }),
});

export interface EnemyVisualTransform {
  readonly enemyId: string;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly headingRad: number;
  readonly speedRatio: number;
  readonly hitFlashRatio: number;
}

export const FRONTIER_DEFENSE_CONFIG = Object.freeze({
  DEFAULT_PREP_DURATION_MS: 90_000,
  DEFAULT_WAVE_INTERVAL_MS: 75_000,
  DEFAULT_MAX_SIMULTANEOUS_ENEMIES: 8,
  DEFAULT_BASE_WAVE_ENEMY_COUNT: 3,
  DEFAULT_ENEMIES_PER_WAVE_INCREMENT: 1,
  DEFAULT_MAX_ENEMIES_PER_WAVE: 8,
  DEFAULT_SPAWN_MIN_RADIUS_PX: 920,
  DEFAULT_SPAWN_MAX_RADIUS_PX: 1180,
  SPAWN_STAGGER_INTERVAL_MS: 1250,
  TURRET_RANGE_PX: 380,
  TURRET_DAMAGE_PER_SHOT: 28,
  TURRET_FIRE_COOLDOWN_MS: 1000,
  HEAVY_TURRET_RANGE_PX: 460,
  HEAVY_TURRET_DAMAGE_PER_SHOT: 46,
  HEAVY_TURRET_FIRE_COOLDOWN_MS: 1250,
  HEAVY_TURRET_ENERGY_PER_SHOT: 4,
  HEAVY_TURRET_AMMO_COST_PER_SHOT: 2,
  CORE_SHIELD_PYLON_REGEN_PER_SEC: 4.0,
  DEFAULT_TURRET_ENERGY_PER_SHOT: 3,
  DEFAULT_TURRET_AMMO_RESOURCE_KEY: 'alloy' as const,
  DEFAULT_TURRET_AMMO_COST_PER_SHOT: 1,
  CORE_HIT_RADIUS_PX: 58,
  PLAYER_HIT_RADIUS_PX: 24,
  PLAYER_ARMOR: 1,
  ENEMY_PLAYER_DETECT_RANGE_PX: 460,
  ENEMY_PLAYER_LEASH_RANGE_PX: 640,
  ENEMY_TARGET_REEVAL_MS: 1000,
  ENEMY_NAV_STUCK_THRESHOLD_TICKS: 4,
  ENEMY_NAV_MAX_WINDOW_HALF_CELLS: 22,
  ENEMY_BREACH_WALL_PENALTY: 500,
  ENEMY_BREACH_FACILITY_PENALTY: 620,
  NEARBY_ALERT_RADIUS_PX: 950,
  REPAIR_COST_SCALE: 0.65,
  CORE_FULL_REPAIR_BASE_COST: Object.freeze({
    alloy: 80,
    minerals: 90,
    crystal: 10,
  }),
  CORE_RECOVERY_COST: Object.freeze({
    alloy: 20,
    minerals: 20,
  }),
  CORE_RECOVERY_HP_FRACTION: 0.5,
});

/**
 * Solid collision radii per enemy archetype (diameters 26..40px pass cleanly through 80px open gates
 * while staying strictly blocked by walls, closed gates, corners, facilities, and Colony Core).
 */
export const ENEMY_COLLISION_RADIUS_BY_ARCHETYPE: Readonly<
  Record<FrontierEnemyArchetype, number>
> = Object.freeze({
  SCOUT_DRONE: 13,
  RAIDER_CORVETTE: 16,
  SIEGE_CRUISER: 20,
});

export const STRUCTURE_ARMOR_BY_KIND: Readonly<Record<FrontierStructureKind, number>> =
  Object.freeze({
    COLONY_CORE: 4,
    WALL_SEGMENT: 3,
    ARMORED_WALL: 5,
    MODULAR_CORNER: 3,
    REINFORCED_PLATFORM: 2,
    GATE_DOOR: 2,
    TURRET: 2,
    HEAVY_TURRET: 3,
    CORE_SHIELD_PYLON: 2,
    SOLAR_CAPACITOR: 1,
    STORAGE_DEPOT: 1,
    GENERATOR: 1,
    WORKSTATION: 1,
    MODULAR_FLOOR: 0,
    EXTRACTOR: 1,
    SOLAR_ARRAY: 1,
    RELAY_BEACON: 1,
  });

export interface EnemyArchetypeSpec {
  readonly archetype: FrontierEnemyArchetype;
  readonly name: string;
  readonly baseHp: number;
  readonly speedPxPerSec: number;
  readonly baseAttackDamage: number;
  readonly attackRangePx: number;
  readonly attackCooldownMs: number;
}

export const ENEMY_ARCHETYPE_SPECS: Readonly<Record<FrontierEnemyArchetype, EnemyArchetypeSpec>> =
  Object.freeze({
    SCOUT_DRONE: Object.freeze({
      archetype: 'SCOUT_DRONE',
      name: 'Dron Explorador Hostil',
      baseHp: 45,
      speedPxPerSec: 92,
      baseAttackDamage: 10,
      attackRangePx: 64,
      attackCooldownMs: 1250,
    }),
    RAIDER_CORVETTE: Object.freeze({
      archetype: 'RAIDER_CORVETTE',
      name: 'Corbeta Incursora',
      baseHp: 95,
      speedPxPerSec: 64,
      baseAttackDamage: 18,
      attackRangePx: 84,
      attackCooldownMs: 1500,
    }),
    SIEGE_CRUISER: Object.freeze({
      archetype: 'SIEGE_CRUISER',
      name: 'Crucero de Asedio',
      baseHp: 170,
      speedPxPerSec: 44,
      baseAttackDamage: 32,
      attackRangePx: 104,
      attackCooldownMs: 2000,
    }),
  });

export interface FrontierTurretShotEvent {
  readonly type: 'TURRET_SHOT';
  readonly turretId: string;
  readonly enemyId: string;
  readonly fromX: number;
  readonly fromY: number;
  readonly toX: number;
  readonly toY: number;
  readonly damage: number;
  readonly killed: boolean;
  readonly simClockMs: number;
}

export interface FrontierEnemyAttackEvent {
  readonly type: 'ENEMY_ATTACK';
  readonly enemyId: string;
  readonly targetId: string;
  readonly fromX: number;
  readonly fromY: number;
  readonly toX: number;
  readonly toY: number;
  readonly damageApplied: number;
  readonly targetDestroyed: boolean;
  readonly simClockMs: number;
}

export interface FrontierStructureDestroyedEvent {
  readonly type: 'STRUCTURE_DESTROYED';
  readonly structureId: string;
  readonly kind: FrontierStructureKind;
  readonly x: number;
  readonly y: number;
  readonly salvagedItems: Readonly<Record<string, number>>;
  readonly simClockMs: number;
}

export type FrontierCombatVisualEvent =
  | FrontierTurretShotEvent
  | FrontierEnemyAttackEvent
  | FrontierStructureDestroyedEvent;

export interface ApplyDamageResult {
  readonly valid: boolean;
  readonly targetId: string;
  readonly isCore: boolean;
  readonly rawDamage: number;
  readonly armorApplied: number;
  readonly damageApplied: number;
  readonly hpBefore: number;
  readonly hpAfter: number;
  readonly maxHp: number;
  readonly destroyed: boolean;
  readonly defeatTriggered: boolean;
  readonly salvagedItems: Record<string, number>;
}

export interface RepairPreview {
  readonly valid: boolean;
  readonly targetId: string;
  readonly targetName: string;
  readonly isCore: boolean;
  readonly currentHp: number;
  readonly maxHp: number;
  readonly missingHp: number;
  readonly cost: FrontierResourceCost;
  readonly affordable: boolean;
  readonly reason?:
    | 'NOT_FOUND'
    | 'ALREADY_FULL_HP'
    | 'INSUFFICIENT_RESOURCES'
    | 'SESSION_CLOSED';
  readonly message: string;
}

export interface DefenseTickResult {
  readonly events: FrontierCombatVisualEvent[];
  readonly spawnedEnemyIds: string[];
  readonly defeatedEnemyIds: string[];
  readonly destroyedStructureIds: string[];
  readonly turretShotsCount: number;
  readonly enemyAttacksCount: number;
  readonly waveStarted: number | null;
  readonly waveCleared: number | null;
  readonly defeatTriggered: boolean;
  readonly stateChangedSignificantly: boolean;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

/**
 * Deterministic PRNG unit float in [0, 1) derived from seedHashHex + salt string.
 */
export function deterministicDefenseFloat(seedHashHex: string, salt: string): number {
  let h = 2166136261 >>> 0;
  const input = `${seedHashHex}|${salt}`;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995) >>> 0;
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export function getStructureArmor(kind: FrontierStructureKind, explicitArmor?: number): number {
  if (typeof explicitArmor === 'number' && Number.isFinite(explicitArmor) && explicitArmor >= 0) {
    return explicitArmor;
  }
  return STRUCTURE_ARMOR_BY_KIND[kind] ?? 0;
}

export function getStructureWorldCoords(
  st: FrontierStructureRecord
): { x: number; y: number } {
  if (
    typeof st.worldX === 'number' &&
    typeof st.worldY === 'number' &&
    Number.isFinite(st.worldX) &&
    Number.isFinite(st.worldY)
  ) {
    return { x: st.worldX, y: st.worldY };
  }
  const chunkSize = FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX;
  return {
    x: round2(st.cx * chunkSize - chunkSize / 2 + st.localX),
    y: round2(st.cy * chunkSize - chunkSize / 2 + st.localY),
  };
}

export function createDefaultThreatConfig(
  overrides?: Partial<FrontierThreatConfig>
): FrontierThreatConfig {
  const maxSimultaneousEnemies = clamp(
    Math.floor(overrides?.maxSimultaneousEnemies ?? FRONTIER_DEFENSE_CONFIG.DEFAULT_MAX_SIMULTANEOUS_ENEMIES),
    1,
    32
  );
  const maxEnemiesPerWave = clamp(
    Math.floor(overrides?.maxEnemiesPerWave ?? FRONTIER_DEFENSE_CONFIG.DEFAULT_MAX_ENEMIES_PER_WAVE),
    1,
    32
  );
  const spawnMin = Math.max(
    200,
    overrides?.spawnMinRadiusPx ?? FRONTIER_DEFENSE_CONFIG.DEFAULT_SPAWN_MIN_RADIUS_PX
  );
  const spawnMax = Math.max(
    spawnMin + 50,
    overrides?.spawnMaxRadiusPx ?? FRONTIER_DEFENSE_CONFIG.DEFAULT_SPAWN_MAX_RADIUS_PX
  );
  return {
    enabled: overrides?.enabled ?? true,
    prepDurationMs: Math.max(
      0,
      overrides?.prepDurationMs ?? FRONTIER_DEFENSE_CONFIG.DEFAULT_PREP_DURATION_MS
    ),
    waveIntervalMs: Math.max(
      1000,
      overrides?.waveIntervalMs ?? FRONTIER_DEFENSE_CONFIG.DEFAULT_WAVE_INTERVAL_MS
    ),
    maxSimultaneousEnemies,
    baseWaveEnemyCount: clamp(
      Math.floor(overrides?.baseWaveEnemyCount ?? FRONTIER_DEFENSE_CONFIG.DEFAULT_BASE_WAVE_ENEMY_COUNT),
      1,
      maxEnemiesPerWave
    ),
    enemiesPerWaveIncrement: Math.max(
      0,
      Math.floor(
        overrides?.enemiesPerWaveIncrement ??
          FRONTIER_DEFENSE_CONFIG.DEFAULT_ENEMIES_PER_WAVE_INCREMENT
      )
    ),
    maxEnemiesPerWave,
    spawnMinRadiusPx: spawnMin,
    spawnMaxRadiusPx: spawnMax,
    turretEnergyPerShot: Math.max(
      0,
      overrides?.turretEnergyPerShot ?? FRONTIER_DEFENSE_CONFIG.DEFAULT_TURRET_ENERGY_PER_SHOT
    ),
    turretAmmoResourceKey:
      overrides?.turretAmmoResourceKey !== undefined
        ? overrides.turretAmmoResourceKey
        : FRONTIER_DEFENSE_CONFIG.DEFAULT_TURRET_AMMO_RESOURCE_KEY,
    turretAmmoCostPerShot: Math.max(
      0,
      overrides?.turretAmmoCostPerShot ?? FRONTIER_DEFENSE_CONFIG.DEFAULT_TURRET_AMMO_COST_PER_SHOT
    ),
    defeatOnCoreZero: overrides?.defeatOnCoreZero ?? true,
  };
}

export function createInitialColonyThreatState(
  simClockMs: number = 0,
  configOverrides?: Partial<FrontierThreatConfig>
): FrontierColonyThreatState {
  const config = createDefaultThreatConfig(configOverrides);
  return {
    phase: 'PREP',
    waveNumber: 0,
    nextWaveAtSimMs: round2(simClockMs + config.prepDurationMs),
    activeWaveStartedAtSimMs: null,
    remainingToSpawnInWave: 0,
    spawnCooldownRemainingMs: 0,
    totalEnemiesDefeated: 0,
    totalStructuresLost: 0,
    totalRepairsCompleted: 0,
    defeatTriggered: false,
    defeatAtSimMs: null,
    enemyCounter: 0,
    enemies: [],
    config,
    offlinePolicy: 'PAUSED_WHILE_OFFLINE',
  };
}

export function ensureColonyThreatState(
  world: FrontierOfflineWorldDocument
): FrontierColonyThreatState {
  if (!world.colony.threatState) {
    const simClockMs = world.colony.energyGrid?.simulationClockMs ?? 0;
    world.colony.threatState = createInitialColonyThreatState(simClockMs);
  }
  return world.colony.threatState;
}

export function ensureTurretState(st: FrontierStructureRecord): FrontierStructureTurretState {
  if (!st.turret) {
    st.turret = {
      cooldownRemainingMs: 0,
      lastFiredSimMs: null,
      totalShotsFired: 0,
      totalKills: 0,
      currentTargetEnemyId: null,
      lastShotBlockReason: null,
    };
  }
  return st.turret;
}

export function computeWaveEnemyCount(waveNumber: number, config: FrontierThreatConfig): number {
  const w = Math.max(1, Math.floor(waveNumber));
  return Math.min(
    config.maxEnemiesPerWave,
    config.baseWaveEnemyCount + (w - 1) * config.enemiesPerWaveIncrement
  );
}

export function pickArchetypeForWaveSpawn(
  waveNumber: number,
  spawnSlotIndex: number,
  seedHashHex: string
): FrontierEnemyArchetype {
  const roll = deterministicDefenseFloat(
    seedHashHex,
    `archetype:${waveNumber}:${spawnSlotIndex}`
  );
  if (waveNumber <= 1) {
    return 'SCOUT_DRONE';
  }
  if (waveNumber === 2) {
    return roll < 0.45 ? 'RAIDER_CORVETTE' : 'SCOUT_DRONE';
  }
  if (roll < 0.22) return 'SIEGE_CRUISER';
  if (roll < 0.62) return 'RAIDER_CORVETTE';
  return 'SCOUT_DRONE';
}

export function createEnemyForWave(options: {
  world: FrontierOfflineWorldDocument;
  threat: FrontierColonyThreatState;
  waveNumber: number;
  simClockMs: number;
  archetype?: FrontierEnemyArchetype;
  overridePosition?: { x: number; y: number };
  overrideHp?: number;
}): FrontierEnemyRecord {
  const { world, threat, waveNumber, simClockMs } = options;
  const bounds = getOfflineWorldBounds(world.preset);
  threat.enemyCounter += 1;
  const counter = threat.enemyCounter;
  const archetype =
    options.archetype ?? pickArchetypeForWaveSpawn(waveNumber, counter, world.seedHashHex);
  const spec = ENEMY_ARCHETYPE_SPECS[archetype];

  const hpScale = Math.min(2.4, 1 + Math.max(0, waveNumber - 1) * 0.14);
  const dmgScale = Math.min(2.0, 1 + Math.max(0, waveNumber - 1) * 0.1);
  const maxHp = Math.max(1, Math.round(spec.baseHp * hpScale));
  const hp =
    options.overrideHp !== undefined
      ? clamp(round2(options.overrideHp), 1, maxHp)
      : maxHp;
  const attackDamage = Math.max(1, Math.round(spec.baseAttackDamage * dmgScale));

  let x: number;
  let y: number;
  if (options.overridePosition) {
    x = clamp(round2(options.overridePosition.x), -bounds.halfExtentPx + 40, bounds.halfExtentPx - 40);
    y = clamp(round2(options.overridePosition.y), -bounds.halfExtentPx + 40, bounds.halfExtentPx - 40);
  } else {
    const angle =
      deterministicDefenseFloat(world.seedHashHex, `spawn_angle:${waveNumber}:${counter}`) *
      Math.PI *
      2;
    const radiusFrac = deterministicDefenseFloat(
      world.seedHashHex,
      `spawn_radius:${waveNumber}:${counter}`
    );
    const radius =
      threat.config.spawnMinRadiusPx +
      radiusFrac * Math.max(1, threat.config.spawnMaxRadiusPx - threat.config.spawnMinRadiusPx);
    x = clamp(
      round2(world.colony.corePosition.x + Math.cos(angle) * radius),
      -bounds.halfExtentPx + 40,
      bounds.halfExtentPx - 40
    );
    y = clamp(
      round2(world.colony.corePosition.y + Math.sin(angle) * radius),
      -bounds.halfExtentPx + 40,
      bounds.halfExtentPx - 40
    );
  }

  return {
    enemyId: `enemy_w${waveNumber}_${counter}`,
    archetype,
    name: spec.name,
    x,
    y,
    hp,
    maxHp,
    speedPxPerSec: spec.speedPxPerSec,
    attackDamage,
    attackRangePx: spec.attackRangePx,
    attackCooldownMs: spec.attackCooldownMs,
    attackCooldownRemainingMs: 0,
    targetStructureId: null,
    state: 'APPROACHING',
    waveNumber: Math.max(1, waveNumber),
    spawnedAtSimMs: simClockMs,
  };
}

/**
 * Safely salvages all items stored inside a destroyed `STORAGE_DEPOT` into `world.resources`
 * so inventory conservation holds strictly (zero lost/duplicated/negative units).
 */
export function salvageDestroyedDepotInventory(
  world: FrontierOfflineWorldDocument,
  depot: FrontierStructureRecord
): Record<string, number> {
  const salvaged: Record<string, number> = {};
  if (depot.kind !== 'STORAGE_DEPOT' || !depot.storage) {
    return salvaged;
  }
  for (const [key, rawQty] of Object.entries(depot.storage.items)) {
    if (!isStorableResourceKey(key)) continue;
    const qty = round2(Math.max(0, rawQty));
    if (qty <= 0) continue;
    const currentShip = getShipResourceAmount(world.resources, key);
    setShipResourceAmount(world.resources, key, round2(currentShip + qty));
    salvaged[key] = qty;
  }
  depot.storage.items = {};
  return salvaged;
}

/**
 * Recomputes colony.status from current coreHp and defeat state without wiping anything.
 */
export function syncColonyHealthStatus(world: FrontierOfflineWorldDocument): void {
  const threat = ensureColonyThreatState(world);
  if (threat.defeatTriggered && threat.config.defeatOnCoreZero) {
    world.colony.status = 'DEFEATED';
    return;
  }
  if (world.colony.coreHp <= 0 && threat.config.defeatOnCoreZero) {
    world.colony.status = 'DEFEATED';
    return;
  }
  const ratio = world.colony.coreMaxHp > 0 ? world.colony.coreHp / world.colony.coreMaxHp : 0;
  if (ratio <= 0.35) {
    world.colony.status = 'CRITICAL';
  } else if (ratio < 1) {
    world.colony.status = 'DAMAGED';
  } else {
    world.colony.status = 'OPERATIONAL';
  }
}

/**
 * Applies validated damage to either `'colony_core'` or a built structure ID.
 * - Reduces raw damage by armor (always at least 1 damage if rawDamage > 0).
 * - Clamps HP >= 0 (never negative).
 * - Destroys structures at 0 HP, salvaging depot inventory safely and recalculating the power grid.
 * - Triggers DEFEATED state if Colony Core reaches 0 HP without deleting the world.
 */
export function applyDamageToTarget(options: {
  world: FrontierOfflineWorldDocument;
  targetId: string;
  rawDamage: number;
  nowMs: number;
  simClockMs?: number;
}): ApplyDamageResult {
  const { world, targetId, rawDamage, nowMs } = options;
  const simClockMs = options.simClockMs ?? world.colony.energyGrid?.simulationClockMs ?? 0;
  const threat = ensureColonyThreatState(world);

  if (!Number.isFinite(rawDamage) || rawDamage <= 0) {
    return {
      valid: false,
      targetId,
      isCore: targetId === 'colony_core',
      rawDamage,
      armorApplied: 0,
      damageApplied: 0,
      hpBefore: 0,
      hpAfter: 0,
      maxHp: 0,
      destroyed: false,
      defeatTriggered: false,
      salvagedItems: {},
    };
  }

  if (targetId === 'colony_core') {
    const armor = getStructureArmor('COLONY_CORE');
    const effectiveDamage = Math.max(1, round2(rawDamage - armor));
    const hpBefore = world.colony.coreHp;
    const hpAfter = Math.max(0, round2(hpBefore - effectiveDamage));
    world.colony.coreHp = hpAfter;
    let defeatTriggered = false;
    if (hpAfter <= 0 && threat.config.defeatOnCoreZero && !threat.defeatTriggered) {
      threat.defeatTriggered = true;
      threat.defeatAtSimMs = simClockMs;
      threat.phase = 'DEFEATED';
      defeatTriggered = true;
    }
    syncColonyHealthStatus(world);
    const evalGrid = evaluateColonyPowerGrid(world);
    applyColonyPowerGridEvaluation(world, evalGrid);
    return {
      valid: true,
      targetId: 'colony_core',
      isCore: true,
      rawDamage,
      armorApplied: armor,
      damageApplied: round2(hpBefore - hpAfter),
      hpBefore,
      hpAfter,
      maxHp: world.colony.coreMaxHp,
      destroyed: hpAfter <= 0,
      defeatTriggered,
      salvagedItems: {},
    };
  }

  if (targetId === 'player') {
    const armor = FRONTIER_DEFENSE_CONFIG.PLAYER_ARMOR;
    const effectiveDamage = Math.max(1, round2(rawDamage - armor));
    const hpBefore = world.playerState.hp;
    const hpAfter = Math.max(0, round2(hpBefore - effectiveDamage));
    world.playerState.hp = hpAfter;
    return {
      valid: true,
      targetId: 'player',
      isCore: false,
      rawDamage,
      armorApplied: armor,
      damageApplied: round2(hpBefore - hpAfter),
      hpBefore,
      hpAfter,
      maxHp: world.playerState.maxHp,
      destroyed: hpAfter <= 0,
      defeatTriggered: false,
      salvagedItems: {},
    };
  }

  const st = world.structures[targetId];
  if (!st) {
    return {
      valid: false,
      targetId,
      isCore: false,
      rawDamage,
      armorApplied: 0,
      damageApplied: 0,
      hpBefore: 0,
      hpAfter: 0,
      maxHp: 0,
      destroyed: false,
      defeatTriggered: false,
      salvagedItems: {},
    };
  }

  const armor = getStructureArmor(st.kind, st.armor);
  const effectiveDamage = Math.max(1, round2(rawDamage - armor));
  const hpBefore = st.hp;
  const hpAfter = Math.max(0, round2(hpBefore - effectiveDamage));
  st.hp = hpAfter;
  st.updatedAtMs = nowMs;

  let destroyed = false;
  let salvagedItems: Record<string, number> = {};

  if (hpAfter <= 0) {
    destroyed = true;
    salvagedItems = salvageDestroyedDepotInventory(world, st);
    const bp = getFrontierBuildBlueprint(st.kind);
    if (bp) {
      if (bp.powerCapacityDelta > 0) {
        world.colony.powerCapacity = Math.max(50, world.colony.powerCapacity - bp.powerCapacityDelta);
      }
      if (bp.powerUsedDelta > 0) {
        world.colony.powerUsed = Math.max(0, world.colony.powerUsed - bp.powerUsedDelta);
      }
    }
    delete world.structures[targetId];
    worldTopologyCache.delete(world.worldId);
    threat.totalStructuresLost += 1;
    // Clear target lock on enemies pointing to this destroyed structure
    for (const enemy of threat.enemies) {
      if (enemy.targetStructureId === targetId) {
        enemy.targetStructureId = null;
      }
    }
  }

  // Always recompute power grid immediately so relays/generators/consumers update cleanly
  const evalGrid = evaluateColonyPowerGrid(world);
  applyColonyPowerGridEvaluation(world, evalGrid);

  return {
    valid: true,
    targetId,
    isCore: false,
    rawDamage,
    armorApplied: armor,
    damageApplied: round2(hpBefore - hpAfter),
    hpBefore,
    hpAfter,
    maxHp: st.maxHp,
    destroyed,
    defeatTriggered: false,
    salvagedItems,
  };
}

/**
 * Calculates non-free material repair cost proportional to missing HP.
 */
export function calculateStructureRepairCost(
  st: Pick<FrontierStructureRecord, 'kind' | 'hp' | 'maxHp'>
): FrontierResourceCost {
  const missingHp = Math.max(0, round2(st.maxHp - st.hp));
  if (missingHp <= 0 || st.maxHp <= 0) return {};

  const ratio = clamp(missingHp / st.maxHp, 0.05, 1);
  const bp = getFrontierBuildBlueprint(st.kind);
  const baseCost: FrontierResourceCost = bp?.cost ?? { minerals: 20, alloy: 15 };
  const cost: Partial<Record<keyof FrontierResourceCost, number>> = {};

  const keys: Array<keyof FrontierResourceCost> = [
    'minerals',
    'alloy',
    'energy',
    'crystal',
    'biomass',
  ];
  let totalUnits = 0;
  for (const k of keys) {
    const baseVal = baseCost[k] ?? 0;
    if (baseVal <= 0) continue;
    const needed = Math.max(1, Math.ceil(baseVal * FRONTIER_DEFENSE_CONFIG.REPAIR_COST_SCALE * ratio));
    cost[k] = needed;
    totalUnits += needed;
  }

  // Safety guarantee: repair is NEVER free when damaged
  if (totalUnits <= 0) {
    cost.minerals = 1;
    cost.alloy = 1;
  }
  return cost;
}

export function calculateCoreRepairCost(coreHp: number, coreMaxHp: number): FrontierResourceCost {
  const missingHp = Math.max(0, round2(coreMaxHp - coreHp));
  if (missingHp <= 0 || coreMaxHp <= 0) return {};

  const ratio = clamp(missingHp / coreMaxHp, 0.05, 1);
  const base = FRONTIER_DEFENSE_CONFIG.CORE_FULL_REPAIR_BASE_COST;
  return {
    alloy: Math.max(2, Math.ceil(base.alloy * ratio)),
    minerals: Math.max(2, Math.ceil(base.minerals * ratio)),
    crystal: ratio >= 0.25 ? Math.max(1, Math.ceil(base.crystal * ratio)) : undefined,
  };
}

export function hasResourcesForCost(
  resources: FrontierResourcesState,
  cost: FrontierResourceCost
): boolean {
  const keys: Array<keyof FrontierResourceCost> = [
    'alloy',
    'energy',
    'crystal',
    'minerals',
    'biomass',
  ];
  for (const k of keys) {
    const req = cost[k] ?? 0;
    if (req > 0 && resources[k] < req) {
      return false;
    }
  }
  return true;
}

export function deductResourcesForCost(
  resources: FrontierResourcesState,
  cost: FrontierResourceCost
): void {
  const keys: Array<keyof FrontierResourceCost> = [
    'alloy',
    'energy',
    'crystal',
    'minerals',
    'biomass',
  ];
  for (const k of keys) {
    const req = cost[k] ?? 0;
    if (req > 0) {
      resources[k] = Math.max(0, round2(resources[k] - req));
    }
  }
}

export function previewTargetRepair(
  world: FrontierOfflineWorldDocument,
  targetId: string
): RepairPreview {
  if (targetId === 'colony_core') {
    const missingHp = Math.max(0, round2(world.colony.coreMaxHp - world.colony.coreHp));
    if (missingHp <= 0) {
      return {
        valid: false,
        targetId: 'colony_core',
        targetName: world.colony.colonyName,
        isCore: true,
        currentHp: world.colony.coreHp,
        maxHp: world.colony.coreMaxHp,
        missingHp: 0,
        cost: {},
        affordable: false,
        reason: 'ALREADY_FULL_HP',
        message: 'El Núcleo de Colonia ya tiene integridad máxima.',
      };
    }
    const cost = calculateCoreRepairCost(world.colony.coreHp, world.colony.coreMaxHp);
    const affordable = hasResourcesForCost(world.resources, cost);
    return {
      valid: affordable,
      targetId: 'colony_core',
      targetName: world.colony.colonyName,
      isCore: true,
      currentHp: world.colony.coreHp,
      maxHp: world.colony.coreMaxHp,
      missingHp,
      cost,
      affordable,
      reason: affordable ? undefined : 'INSUFFICIENT_RESOURCES',
      message: affordable
        ? `Listo para reparar el Núcleo (+${missingHp} HP).`
        : 'Materiales insuficientes para reparar el Núcleo de Colonia.',
    };
  }

  const st = world.structures[targetId];
  if (!st) {
    return {
      valid: false,
      targetId,
      targetName: 'Estructura desconocida',
      isCore: false,
      currentHp: 0,
      maxHp: 0,
      missingHp: 0,
      cost: {},
      affordable: false,
      reason: 'NOT_FOUND',
      message: 'Estructura no encontrada.',
    };
  }
  const missingHp = Math.max(0, round2(st.maxHp - st.hp));
  if (missingHp <= 0) {
    return {
      valid: false,
      targetId,
      targetName: st.name,
      isCore: false,
      currentHp: st.hp,
      maxHp: st.maxHp,
      missingHp: 0,
      cost: {},
      affordable: false,
      reason: 'ALREADY_FULL_HP',
      message: `${st.name} ya tiene integridad completa.`,
    };
  }
  const cost = calculateStructureRepairCost(st);
  const affordable = hasResourcesForCost(world.resources, cost);
  return {
    valid: affordable,
    targetId,
    targetName: st.name,
    isCore: false,
    currentHp: st.hp,
    maxHp: st.maxHp,
    missingHp,
    cost,
    affordable,
    reason: affordable ? undefined : 'INSUFFICIENT_RESOURCES',
    message: affordable
      ? `Listo para reparar ${st.name} (+${missingHp} HP).`
      : `Materiales insuficientes para reparar ${st.name}.`,
  };
}

// ============================================================================
// Obstacle-Aware Grid Navigation, Target Priorities & Siege Breaching AI
// ============================================================================

export type EnemyPrimaryGoalId = 'player' | 'colony_core';
export type EnemyNavigationMode = 'DIRECT_ROUTE' | 'BREACH';

export interface NavGridCell {
  readonly gx: number;
  readonly gy: number;
}

export interface EnemyNavigationPlan {
  readonly primaryGoalId: EnemyPrimaryGoalId;
  readonly mode: EnemyNavigationMode;
  readonly breachTargetId: string | null;
  readonly waypoints: ReadonlyArray<{ readonly x: number; readonly y: number }>;
  readonly goalCellKey: string;
  readonly topologySig: string;
}

interface ColonyNavGraph {
  readonly topologySig: string;
  /** Undirected cell-pair edge key ("gx1,gy1|gx2,gy2") -> blocking structureId (edge WALL / closed GATE). */
  readonly edgeBlockerByKey: Map<string, string>;
  /** Cell key ("gx,gy") -> blocking cell-centered structureId (facilities, turrets, legacy walls/gates). */
  readonly cellBlockerByKey: Map<string, string>;
  /** Bounding box of all solid structures in grid cell coordinates. */
  readonly minStructGx: number;
  readonly maxStructGx: number;
  readonly minStructGy: number;
  readonly maxStructGy: number;
}

interface CachedEnemyNavState {
  topologySig: string;
  primaryGoalId: EnemyPrimaryGoalId;
  goalCellKey: string;
  mode: EnemyNavigationMode;
  breachTargetId: string | null;
  waypoints: Array<{ x: number; y: number }>;
  waypointIdx: number;
  lastEvalSimMs: number;
  lastProgressX: number;
  lastProgressY: number;
  stuckTicks: number;
  recentCellCounts: Map<string, number>;
  // Continuous 60 Hz runtime kinematics & sub-frame interpolation state (never persisted to IndexedDB)
  vx: number;
  vy: number;
  headingRad: number;
  prevX: number;
  prevY: number;
  prevHeadingRad: number;
  speedRatio: number;
  hitFlashMs: number;
  stepDistanceAccum: number;
  lastCollidedStructureIds: string[];
  collidedLastSubstep: boolean;
}

interface CachedWorldTopology {
  readonly quickSig: string;
  readonly navGraph: ColonyNavGraph;
  readonly allSolidColliders: ReadonlyArray<FrontierSolidCollider>;
}

/**
 * Runtime-only navigation & kinematics cache keyed by `${worldId}::${enemyId}` so pathfinding
 * is never recomputed every frame/tick and zero schema changes are required for IndexedDB persistence.
 */
const enemyNavRuntimeCache = new Map<string, CachedEnemyNavState>();
const worldTopologyCache = new Map<string, CachedWorldTopology>();
const localCollidersScratch: FrontierSolidCollider[] = [];

export function clearEnemyNavigationCache(worldId?: string): void {
  if (!worldId) {
    enemyNavRuntimeCache.clear();
    worldTopologyCache.clear();
    return;
  }
  worldTopologyCache.delete(worldId);
  const prefix = `${worldId}::`;
  for (const key of Array.from(enemyNavRuntimeCache.keys())) {
    if (key.startsWith(prefix)) {
      enemyNavRuntimeCache.delete(key);
    }
  }
}

/**
 * Triggers a short white/red impact flash on an enemy's runtime visual state.
 */
export function notifyEnemyHitVisual(
  worldId: string,
  enemyId: string,
  durationMs: number = 150
): void {
  const navState = enemyNavRuntimeCache.get(`${worldId}::${enemyId}`);
  if (navState) {
    navState.hitFlashMs = Math.max(navState.hitFlashMs, Math.max(0, durationMs));
  }
}

/**
 * Computes a cheap deterministic signature of all physically solid structures & core position
 * so both the navigation graph and global solid collider list are reused across 60 Hz substeps.
 */
function computeQuickTopologySignature(world: FrontierOfflineWorldDocument): string {
  const parts: string[] = [
    `${world.colony.corePosition.x},${world.colony.corePosition.y},${world.colony.coreHp > 0 ? 1 : 0}`,
  ];
  const ids = Object.keys(world.structures).sort();
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const st = world.structures[id];
    if (!st || st.hp <= 0 || !isStructurePhysicallySolid(st)) continue;
    parts.push(
      `${id}:${st.kind}:${st.doorState ?? ''}:${st.cx},${st.cy},${st.localX},${st.localY}:${st.edgeSide ?? ''}:${st.rotationDeg ?? 0}`
    );
  }
  return parts.join('|');
}

function getOrBuildWorldTopology(world: FrontierOfflineWorldDocument): CachedWorldTopology {
  const quickSig = computeQuickTopologySignature(world);
  const existing = worldTopologyCache.get(world.worldId);
  if (existing && existing.quickSig === quickSig) {
    return existing;
  }
  const navGraph = buildColonyNavGraph(world);
  const allSolidColliders = collectFrontierSolidColliders({
    world,
    centerX: world.colony.corePosition.x,
    centerY: world.colony.corePosition.y,
    queryRadiusPx: 1_000_000,
  });
  const built: CachedWorldTopology = {
    quickSig,
    navGraph,
    allSolidColliders,
  };
  worldTopologyCache.set(world.worldId, built);
  return built;
}

/**
 * Filters cached world solid colliders into a reusable scratch array (zero per-substep allocations).
 */
function fillLocalSolidColliders(
  allColliders: ReadonlyArray<FrontierSolidCollider>,
  centerX: number,
  centerY: number,
  queryRadiusPx: number,
  out: FrontierSolidCollider[]
): FrontierSolidCollider[] {
  out.length = 0;
  for (let i = 0; i < allColliders.length; i++) {
    const col = allColliders[i];
    if (col.shape === 'CIRCLE') {
      const maxD = queryRadiusPx + col.radius;
      const dx = col.cx - centerX;
      const dy = col.cy - centerY;
      if (dx * dx + dy * dy <= maxD * maxD) {
        out.push(col);
      }
    } else {
      if (
        centerX + queryRadiusPx >= col.minX &&
        centerX - queryRadiusPx <= col.maxX &&
        centerY + queryRadiusPx >= col.minY &&
        centerY - queryRadiusPx <= col.maxY
      ) {
        out.push(col);
      }
    }
  }
  return out;
}

/**
 * Returns the smoothly interpolated visual transform `(x, y, headingRad, speedRatio, hitFlashRatio)`
 * for an enemy at sub-frame interpolation `alpha ∈ [0, 1]`.
 * Both endpoints `(prevX, prevY)` and `(enemy.x, enemy.y)` are collision-resolved at 60 Hz,
 * guaranteeing zero wall penetration even at 120/144 FPS.
 */
export function getEnemyVisualTransform(
  worldId: string,
  enemy: Pick<FrontierEnemyRecord, 'enemyId' | 'x' | 'y' | 'targetStructureId'>,
  alpha: number = 1,
  fallbackTargetPos?: { readonly x: number; readonly y: number }
): EnemyVisualTransform {
  const navState = enemyNavRuntimeCache.get(`${worldId}::${enemy.enemyId}`);
  const t = clamp(Number.isFinite(alpha) ? alpha : 1, 0, 1);

  if (!navState) {
    const fallbackHeading = fallbackTargetPos
      ? Math.atan2(fallbackTargetPos.y - enemy.y, fallbackTargetPos.x - enemy.x)
      : 0;
    return {
      enemyId: enemy.enemyId,
      x: enemy.x,
      y: enemy.y,
      vx: 0,
      vy: 0,
      headingRad: fallbackHeading,
      speedRatio: 0,
      hitFlashRatio: 0,
    };
  }

  const interpX = navState.prevX + (enemy.x - navState.prevX) * t;
  const interpY = navState.prevY + (enemy.y - navState.prevY) * t;
  const headingDelta = shortestAngleDeltaRad(navState.prevHeadingRad, navState.headingRad);
  const interpHeading = normalizeAngleRad(navState.prevHeadingRad + headingDelta * t);

  return {
    enemyId: enemy.enemyId,
    x: interpX,
    y: interpY,
    vx: navState.vx,
    vy: navState.vy,
    headingRad: interpHeading,
    speedRatio: navState.speedRatio,
    hitFlashRatio: clamp(navState.hitFlashMs / 150, 0, 1),
  };
}

const CARDINAL_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

function worldCoordToGridIndex(coordPx: number): number {
  const cell = FRONTIER_BUILD_CONFIG.GRID_CELL_PX;
  return Math.floor((coordPx + cell / 2) / cell);
}

function gridIndexToWorldCenter(g: number): number {
  return g * FRONTIER_BUILD_CONFIG.GRID_CELL_PX;
}

function formatNavCellKey(gx: number, gy: number): string {
  return `${gx},${gy}`;
}

function formatCanonicalCellEdgeKey(x1: number, y1: number, x2: number, y2: number): string {
  if (x1 < x2 || (x1 === x2 && y1 <= y2)) {
    return `${x1},${y1}|${x2},${y2}`;
  }
  return `${x2},${y2}|${x1},${y1}`;
}

/**
 * Builds a deterministic obstacle graph over the 80px modular build grid:
 * - Edge-placed `WALL_SEGMENT` & closed `GATE_DOOR` block ONLY the exact border between adjacent cells.
 * - `MODULAR_FLOOR`, `REINFORCED_PLATFORM`, and `GATE_DOOR` with `doorState === 'OPEN'` are passable.
 * - Corner bastions (`placementMode === 'CORNER'`) sit on vertices and do not block cardinal cell corridors
 *   (while physical collision physics still prevents enemies from cutting through corners).
 * - Solid cell-centered facilities, turrets, and legacy Stage 3/4 walls/closed gates block their cell.
 */
function buildColonyNavGraph(world: FrontierOfflineWorldDocument): ColonyNavGraph {
  const cell = FRONTIER_BUILD_CONFIG.GRID_CELL_PX;
  const edgeBlockerByKey = new Map<string, string>();
  const cellBlockerByKey = new Map<string, string>();
  const sigParts: string[] = [];

  const coreGx = worldCoordToGridIndex(world.colony.corePosition.x);
  const coreGy = worldCoordToGridIndex(world.colony.corePosition.y);
  let minStructGx = coreGx;
  let maxStructGx = coreGx;
  let minStructGy = coreGy;
  let maxStructGy = coreGy;

  const sortedIds = Object.keys(world.structures).sort();
  for (const id of sortedIds) {
    const st = world.structures[id];
    if (!st || st.hp <= 0) continue;
    if (!isStructurePhysicallySolid(st)) continue;

    const pos = getStructureWorldCoords(st);
    const isEdgeWallOrGate =
      (st.kind === 'WALL_SEGMENT' || st.kind === 'ARMORED_WALL' || st.kind === 'GATE_DOOR') &&
      (st.placementMode === 'EDGE' || st.edgeSide !== undefined);

    if (isEdgeWallOrGate) {
      const isVertical =
        st.edgeSide === 'EAST' ||
        st.edgeSide === 'WEST' ||
        (st.edgeSide === undefined && (st.rotationDeg === 90 || st.rotationDeg === 270));
      if (isVertical) {
        const gy = worldCoordToGridIndex(pos.y);
        const gxLeft = Math.floor(pos.x / cell);
        const gxRight = gxLeft + 1;
        const ek = formatCanonicalCellEdgeKey(gxLeft, gy, gxRight, gy);
        edgeBlockerByKey.set(ek, id);
        minStructGx = Math.min(minStructGx, gxLeft);
        maxStructGx = Math.max(maxStructGx, gxRight);
        minStructGy = Math.min(minStructGy, gy);
        maxStructGy = Math.max(maxStructGy, gy);
        sigParts.push(`E:${id}:${ek}:${st.doorState ?? ''}`);
      } else {
        const gx = worldCoordToGridIndex(pos.x);
        const gyTop = Math.floor(pos.y / cell);
        const gyBottom = gyTop + 1;
        const ek = formatCanonicalCellEdgeKey(gx, gyTop, gx, gyBottom);
        edgeBlockerByKey.set(ek, id);
        minStructGx = Math.min(minStructGx, gx);
        maxStructGx = Math.max(maxStructGx, gx);
        minStructGy = Math.min(minStructGy, gyTop);
        maxStructGy = Math.max(maxStructGy, gyBottom);
        sigParts.push(`E:${id}:${ek}:${st.doorState ?? ''}`);
      }
      continue;
    }

    // Vertex-placed corner bastions sit at cell corners and do not block cardinal cell-to-cell corridors
    if (st.kind === 'MODULAR_CORNER' && st.placementMode === 'CORNER') {
      const gx = worldCoordToGridIndex(pos.x);
      const gy = worldCoordToGridIndex(pos.y);
      minStructGx = Math.min(minStructGx, gx);
      maxStructGx = Math.max(maxStructGx, gx);
      minStructGy = Math.min(minStructGy, gy);
      maxStructGy = Math.max(maxStructGy, gy);
      sigParts.push(`V:${id}:${gx},${gy}`);
      continue;
    }

    // Cell-centered solid structure (facilities, turrets, legacy walls/gates/corners)
    const gx = st.gridX ?? worldCoordToGridIndex(pos.x);
    const gy = st.gridY ?? worldCoordToGridIndex(pos.y);
    const ck = formatNavCellKey(gx, gy);
    if (!cellBlockerByKey.has(ck)) {
      cellBlockerByKey.set(ck, id);
    }
    minStructGx = Math.min(minStructGx, gx);
    maxStructGx = Math.max(maxStructGx, gx);
    minStructGy = Math.min(minStructGy, gy);
    maxStructGy = Math.max(maxStructGy, gy);
    sigParts.push(`C:${id}:${ck}:${st.doorState ?? ''}`);
  }

  return {
    topologySig: sigParts.join(';'),
    edgeBlockerByKey,
    cellBlockerByKey,
    minStructGx,
    maxStructGx,
    minStructGy,
    maxStructGy,
  };
}

function getGoalWorldCoords(
  world: FrontierOfflineWorldDocument,
  goalId: EnemyPrimaryGoalId
): { x: number; y: number; hitRadiusPx: number } {
  if (goalId === 'player') {
    return {
      x: world.playerState.x,
      y: world.playerState.y,
      hitRadiusPx: FRONTIER_DEFENSE_CONFIG.PLAYER_HIT_RADIUS_PX,
    };
  }
  return {
    x: world.colony.corePosition.x,
    y: world.colony.corePosition.y,
    hitRadiusPx: FRONTIER_DEFENSE_CONFIG.CORE_HIT_RADIUS_PX,
  };
}

/**
 * Pure deterministic 2-pass bounded grid navigator:
 * - Pass 1 (Free Path BFS): finds shortest unobstructed 4-neighbor path through open space,
 *   perimeter gaps, and OPEN gates. If reachable -> returns `DIRECT_ROUTE` with ZERO walls targeted.
 * - Pass 2 (Minimum-Breach Dijkstra): runs ONLY when Pass 1 finds NO free path (completely enclosed).
 *   Prefers minimum wall breaches and already-weakened walls, identifies the FIRST blocking obstacle
 *   along the breach path (`breachTargetId`), and routes the enemy right up to it.
 */
export function planEnemyNavigation(
  world: FrontierOfflineWorldDocument,
  enemy: Pick<FrontierEnemyRecord, 'x' | 'y'>,
  primaryGoalId: EnemyPrimaryGoalId,
  existingGraph?: ColonyNavGraph
): EnemyNavigationPlan {
  const graph = existingGraph ?? buildColonyNavGraph(world);
  const goalCoords = getGoalWorldCoords(world, primaryGoalId);
  const rawStartGx = worldCoordToGridIndex(enemy.x);
  const rawStartGy = worldCoordToGridIndex(enemy.y);
  const goalGx = worldCoordToGridIndex(goalCoords.x);
  const goalGy = worldCoordToGridIndex(goalCoords.y);
  const goalCellKey = formatNavCellKey(goalGx, goalGy);

  // Bounded local window centered around goal & structures (prevents unbounded search on LARGE worlds)
  const maxHalf = FRONTIER_DEFENSE_CONFIG.ENEMY_NAV_MAX_WINDOW_HALF_CELLS;
  const pad = 3;
  const minGx = Math.max(
    goalGx - maxHalf,
    Math.min(graph.minStructGx, rawStartGx, goalGx) - pad
  );
  const maxGx = Math.min(
    goalGx + maxHalf,
    Math.max(graph.maxStructGx, rawStartGx, goalGx) + pad
  );
  const minGy = Math.max(
    goalGy - maxHalf,
    Math.min(graph.minStructGy, rawStartGy, goalGy) - pad
  );
  const maxGy = Math.min(
    goalGy + maxHalf,
    Math.max(graph.maxStructGy, rawStartGy, goalGy) + pad
  );

  // If enemy is outside the bounded search window (far outer approach), steer straight toward window edge first
  const startGx = clamp(rawStartGx, minGx, maxGx);
  const startGy = clamp(rawStartGy, minGy, maxGy);
  const width = maxGx - minGx + 1;
  const height = maxGy - minGy + 1;
  const totalNodes = width * height;

  const toIdx = (gx: number, gy: number): number => (gy - minGy) * width + (gx - minGx);
  const startIdx = toIdx(startGx, startGy);
  const goalIdx = toIdx(goalGx, goalGy);

  const idxToCell = (idx: number): NavGridCell => ({
    gx: minGx + (idx % width),
    gy: minGy + Math.floor(idx / width),
  });

  if (startIdx === goalIdx) {
    return {
      primaryGoalId,
      mode: 'DIRECT_ROUTE',
      breachTargetId: null,
      waypoints: [{ x: goalCoords.x, y: goalCoords.y }],
      goalCellKey,
      topologySig: graph.topologySig,
    };
  }

  // ---- Pass 1: Deterministic BFS for an unobstructed route (0 breaches) ----
  const bfsParent = new Int32Array(totalNodes);
  bfsParent.fill(-1);
  const bfsVisited = new Uint8Array(totalNodes);
  const queue = new Int32Array(totalNodes);
  let qHead = 0;
  let qTail = 0;

  bfsVisited[startIdx] = 1;
  queue[qTail++] = startIdx;
  let freePathFound = false;

  while (qHead < qTail) {
    const cur = queue[qHead++];
    if (cur === goalIdx) {
      freePathFound = true;
      break;
    }
    const { gx, gy } = idxToCell(cur);

    for (let d = 0; d < CARDINAL_DIRS.length; d++) {
      const nx = gx + CARDINAL_DIRS[d][0];
      const ny = gy + CARDINAL_DIRS[d][1];
      if (nx < minGx || nx > maxGx || ny < minGy || ny > maxGy) continue;
      const nIdx = toIdx(nx, ny);
      if (bfsVisited[nIdx]) continue;

      // Edge wall or closed gate blocks transition between (gx,gy) and (nx,ny)
      const edgeKey = formatCanonicalCellEdgeKey(gx, gy, nx, ny);
      if (graph.edgeBlockerByKey.has(edgeKey)) continue;

      // Cell-centered solid structure blocks entering (nx,ny) unless (nx,ny) is the goal cell itself
      if (nIdx !== goalIdx && graph.cellBlockerByKey.has(formatNavCellKey(nx, ny))) {
        continue;
      }

      bfsVisited[nIdx] = 1;
      bfsParent[nIdx] = cur;
      queue[qTail++] = nIdx;
    }
  }

  if (freePathFound) {
    const cells: NavGridCell[] = [];
    let trace = goalIdx;
    while (trace !== -1 && trace !== startIdx) {
      cells.push(idxToCell(trace));
      trace = bfsParent[trace];
    }
    cells.reverse();

    const waypoints: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (i === cells.length - 1) {
        waypoints.push({ x: goalCoords.x, y: goalCoords.y });
      } else {
        waypoints.push({
          x: gridIndexToWorldCenter(c.gx),
          y: gridIndexToWorldCenter(c.gy),
        });
      }
    }

    return {
      primaryGoalId,
      mode: 'DIRECT_ROUTE',
      breachTargetId: null,
      waypoints,
      goalCellKey,
      topologySig: graph.topologySig,
    };
  }

  // ---- Pass 2: Deterministic Minimum-Breach Dijkstra (completely enclosed objective) ----
  const dist = new Float64Array(totalNodes);
  dist.fill(Number.POSITIVE_INFINITY);
  const dijParent = new Int32Array(totalNodes);
  dijParent.fill(-1);
  const settled = new Uint8Array(totalNodes);

  // Simple deterministic binary min-heap (indices + priorities)
  const heapNodes: number[] = [];
  const heapDists: number[] = [];

  const heapPush = (node: number, cost: number): void => {
    heapNodes.push(node);
    heapDists.push(cost);
    let i = heapNodes.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (
        heapDists[p] < heapDists[i] ||
        (heapDists[p] === heapDists[i] && heapNodes[p] <= heapNodes[i])
      ) {
        break;
      }
      const tn = heapNodes[p];
      const td = heapDists[p];
      heapNodes[p] = heapNodes[i];
      heapDists[p] = heapDists[i];
      heapNodes[i] = tn;
      heapDists[i] = td;
      i = p;
    }
  };

  const heapPop = (): number => {
    const top = heapNodes[0];
    const lastN = heapNodes.pop()!;
    const lastD = heapDists.pop()!;
    if (heapNodes.length > 0) {
      heapNodes[0] = lastN;
      heapDists[0] = lastD;
      let i = 0;
      const len = heapNodes.length;
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        let smallest = i;
        if (
          l < len &&
          (heapDists[l] < heapDists[smallest] ||
            (heapDists[l] === heapDists[smallest] && heapNodes[l] < heapNodes[smallest]))
        ) {
          smallest = l;
        }
        if (
          r < len &&
          (heapDists[r] < heapDists[smallest] ||
            (heapDists[r] === heapDists[smallest] && heapNodes[r] < heapNodes[smallest]))
        ) {
          smallest = r;
        }
        if (smallest === i) break;
        const tn = heapNodes[i];
        const td = heapDists[i];
        heapNodes[i] = heapNodes[smallest];
        heapDists[i] = heapDists[smallest];
        heapNodes[smallest] = tn;
        heapDists[smallest] = td;
        i = smallest;
      }
    }
    return top;
  };

  dist[startIdx] = 0;
  heapPush(startIdx, 0);

  while (heapNodes.length > 0) {
    const cur = heapPop();
    if (settled[cur]) continue;
    settled[cur] = 1;
    if (cur === goalIdx) break;

    const curCost = dist[cur];
    const { gx, gy } = idxToCell(cur);

    for (let d = 0; d < CARDINAL_DIRS.length; d++) {
      const nx = gx + CARDINAL_DIRS[d][0];
      const ny = gy + CARDINAL_DIRS[d][1];
      if (nx < minGx || nx > maxGx || ny < minGy || ny > maxGy) continue;
      const nIdx = toIdx(nx, ny);
      if (settled[nIdx]) continue;

      let stepCost = 1;
      const edgeKey = formatCanonicalCellEdgeKey(gx, gy, nx, ny);
      const edgeBlockerId = graph.edgeBlockerByKey.get(edgeKey);
      if (edgeBlockerId) {
        const st = world.structures[edgeBlockerId];
        const hpWeight = st ? Math.round(st.hp / 25) : 10;
        stepCost += FRONTIER_DEFENSE_CONFIG.ENEMY_BREACH_WALL_PENALTY + hpWeight;
      }

      if (nIdx !== goalIdx) {
        const cellBlockerId = graph.cellBlockerByKey.get(formatNavCellKey(nx, ny));
        if (cellBlockerId) {
          const st = world.structures[cellBlockerId];
          const hpWeight = st ? Math.round(st.hp / 25) : 10;
          stepCost += FRONTIER_DEFENSE_CONFIG.ENEMY_BREACH_FACILITY_PENALTY + hpWeight;
        }
      }

      const nextCost = curCost + stepCost;
      if (nextCost < dist[nIdx]) {
        dist[nIdx] = nextCost;
        dijParent[nIdx] = cur;
        heapPush(nIdx, nextCost);
      }
    }
  }

  // Reconstruct breach path from startIdx -> goalIdx and pick the FIRST blocking obstacle
  const breachCells: NavGridCell[] = [];
  if (dijParent[goalIdx] !== -1) {
    let trace = goalIdx;
    while (trace !== -1) {
      breachCells.push(idxToCell(trace));
      if (trace === startIdx) break;
      trace = dijParent[trace];
    }
    breachCells.reverse();
  }

  let breachTargetId: string | null = null;
  const approachWaypoints: Array<{ x: number; y: number }> = [];

  for (let i = 0; i < breachCells.length - 1; i++) {
    const a = breachCells[i];
    const b = breachCells[i + 1];
    if (i > 0) {
      approachWaypoints.push({
        x: gridIndexToWorldCenter(a.gx),
        y: gridIndexToWorldCenter(a.gy),
      });
    }

    const edgeKey = formatCanonicalCellEdgeKey(a.gx, a.gy, b.gx, b.gy);
    const edgeBlocker = graph.edgeBlockerByKey.get(edgeKey);
    if (edgeBlocker && world.structures[edgeBlocker]) {
      breachTargetId = edgeBlocker;
      break;
    }

    const cellBlocker = graph.cellBlockerByKey.get(formatNavCellKey(b.gx, b.gy));
    if (cellBlocker && world.structures[cellBlocker]) {
      breachTargetId = cellBlocker;
      break;
    }
  }

  if (breachTargetId && world.structures[breachTargetId]) {
    const stPos = getStructureWorldCoords(world.structures[breachTargetId]);
    approachWaypoints.push({ x: stPos.x, y: stPos.y });
    return {
      primaryGoalId,
      mode: 'BREACH',
      breachTargetId,
      waypoints: approachWaypoints,
      goalCellKey,
      topologySig: graph.topologySig,
    };
  }

  return {
    primaryGoalId,
    mode: 'DIRECT_ROUTE',
    breachTargetId: null,
    waypoints: [{ x: goalCoords.x, y: goalCoords.y }],
    goalCellKey,
    topologySig: graph.topologySig,
  };
}

/**
 * Exact 2D slab test: checks whether segment (x1,y1)->(x2,y2) intersects an AABB collider.
 */
function segmentIntersectsAabb(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  box: SolidAabbCollider
): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  let tMin = 0;
  let tMax = 1;

  if (Math.abs(dx) < 1e-8) {
    if (x1 < box.minX || x1 > box.maxX) return false;
  } else {
    let t1 = (box.minX - x1) / dx;
    let t2 = (box.maxX - x1) / dx;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  if (Math.abs(dy) < 1e-8) {
    if (y1 < box.minY || y1 > box.maxY) return false;
  } else {
    let t1 = (box.minY - y1) / dy;
    let t2 = (box.maxY - y1) / dy;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  return tMax >= 0 && tMin <= 1;
}

/**
 * Returns true if any solid wall, closed gate, or corner bastion physically blocks
 * the attack line-of-sight between `(fromX, fromY)` and `(toX, toY)`.
 * Prevents enemies from melee/ranged attacking the player or Colony Core *through* a wall.
 */
function isAttackLineBlockedByWall(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  colliders: ReadonlyArray<FrontierSolidCollider>,
  targetId: string
): boolean {
  for (const col of colliders) {
    if (col.id === targetId || col.id === 'colony_core') continue;
    if (col.shape !== 'AABB') continue;
    if (
      col.sourceKind !== 'WALL_SEGMENT' &&
      col.sourceKind !== 'ARMORED_WALL' &&
      col.sourceKind !== 'GATE_DOOR' &&
      col.sourceKind !== 'MODULAR_CORNER'
    ) {
      continue;
    }
    if (segmentIntersectsAabb(fromX, fromY, toX, toY, col)) {
      return true;
    }
  }
  return false;
}

/**
 * Determines the enemy's primary strategic objective strictly by priority:
 *  1. Player ('player') if alive (`playerState.hp > 0`) and within detection/leash radius.
 *  2. Colony Core ('colony_core') if alive (`colony.coreHp > 0`).
 * Uses hysteresis (detect=460px, leash=640px) so enemies do not thrash at range boundaries.
 */
function selectEnemyPrimaryGoal(
  world: FrontierOfflineWorldDocument,
  enemy: FrontierEnemyRecord,
  cachedGoal: EnemyPrimaryGoalId | null
): EnemyPrimaryGoalId | null {
  const playerAlive = world.playerState.hp > 0;
  if (playerAlive) {
    const distToPlayer = Math.hypot(
      world.playerState.x - enemy.x,
      world.playerState.y - enemy.y
    );
    const threshold =
      cachedGoal === 'player' || enemy.targetStructureId === 'player'
        ? FRONTIER_DEFENSE_CONFIG.ENEMY_PLAYER_LEASH_RANGE_PX
        : FRONTIER_DEFENSE_CONFIG.ENEMY_PLAYER_DETECT_RANGE_PX;
    if (distToPlayer <= threshold) {
      return 'player';
    }
  }

  if (world.colony.coreHp > 0) {
    return 'colony_core';
  }
  return playerAlive ? 'player' : null;
}

interface ResolvedCombatTarget {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly hitRadiusPx: number;
}

function resolveCombatTargetDetails(
  world: FrontierOfflineWorldDocument,
  targetId: string
): ResolvedCombatTarget | null {
  if (targetId === 'player') {
    if (world.playerState.hp <= 0) return null;
    return {
      id: 'player',
      x: world.playerState.x,
      y: world.playerState.y,
      hitRadiusPx: FRONTIER_DEFENSE_CONFIG.PLAYER_HIT_RADIUS_PX,
    };
  }
  if (targetId === 'colony_core') {
    if (world.colony.coreHp <= 0) return null;
    return {
      id: 'colony_core',
      x: world.colony.corePosition.x,
      y: world.colony.corePosition.y,
      hitRadiusPx: FRONTIER_DEFENSE_CONFIG.CORE_HIT_RADIUS_PX,
    };
  }
  const st = world.structures[targetId];
  if (!st || st.hp <= 0 || !isStructurePhysicallySolid(st)) return null;
  const pos = getStructureWorldCoords(st);
  const isEdge =
    (st.kind === 'WALL_SEGMENT' || st.kind === 'ARMORED_WALL' || st.kind === 'GATE_DOOR') &&
    (st.placementMode === 'EDGE' || st.edgeSide !== undefined);
  return {
    id: st.structureId,
    x: pos.x,
    y: pos.y,
    hitRadiusPx: isEdge ? 28 : FRONTIER_BUILD_CONFIG.GRID_CELL_PX * 0.42,
  };
}

/**
 * Checks and consumes turret ammo atomically from ship resources first, then intact STORAGE_DEPOTs.
 * Never allows negative balances.
 */
function tryConsumeTurretAmmo(
  world: FrontierOfflineWorldDocument,
  resourceKey: FrontierStorableResourceKey,
  cost: number
): boolean {
  if (cost <= 0) return true;
  const shipAvailable = getShipResourceAmount(world.resources, resourceKey);
  if (shipAvailable >= cost) {
    setShipResourceAmount(world.resources, resourceKey, round2(shipAvailable - cost));
    return true;
  }

  // Fallback: check intact STORAGE_DEPOTs deterministically by sorted ID
  const depotIds = Object.keys(world.structures)
    .filter((id) => {
      const st = world.structures[id];
      return st.kind === 'STORAGE_DEPOT' && st.hp > 0 && st.operationalState !== 'DAMAGED' && st.storage;
    })
    .sort();

  let totalAvailable = shipAvailable;
  for (const id of depotIds) {
    totalAvailable = round2(totalAvailable + (world.structures[id].storage?.items[resourceKey] ?? 0));
  }
  if (totalAvailable < cost) {
    return false;
  }

  let remaining = cost;
  if (shipAvailable > 0) {
    const take = Math.min(shipAvailable, remaining);
    setShipResourceAmount(world.resources, resourceKey, round2(shipAvailable - take));
    remaining = round2(remaining - take);
  }
  for (const id of depotIds) {
    if (remaining <= 0) break;
    const stg = world.structures[id].storage!;
    const avail = stg.items[resourceKey] ?? 0;
    if (avail <= 0) continue;
    const take = Math.min(avail, remaining);
    const nextVal = round2(avail - take);
    if (nextVal <= 0) {
      delete stg.items[resourceKey];
    } else {
      stg.items[resourceKey] = nextVal;
    }
    remaining = round2(remaining - take);
  }
  return true;
}

function isCorridorClearForLookahead(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  radius: number,
  colliders: ReadonlyArray<FrontierSolidCollider>
): boolean {
  const pad = radius + 4;
  for (let i = 0; i < colliders.length; i++) {
    const col = colliders[i];
    if (col.shape === 'AABB') {
      const expanded: SolidAabbCollider = {
        id: col.id,
        shape: 'AABB',
        minX: col.minX - pad,
        minY: col.minY - pad,
        maxX: col.maxX + pad,
        maxY: col.maxY + pad,
        sourceKind: col.sourceKind,
      };
      if (segmentIntersectsAabb(fromX, fromY, toX, toY, expanded)) {
        return false;
      }
    } else {
      // Circle distance to segment check
      const dx = toX - fromX;
      const dy = toY - fromY;
      const lenSq = dx * dx + dy * dy;
      let proj = 0;
      if (lenSq > 1e-6) {
        proj = clamp(((col.cx - fromX) * dx + (col.cy - fromY) * dy) / lenSq, 0, 1);
      }
      const nearX = fromX + dx * proj;
      const nearY = fromY + dy * proj;
      const minD = col.radius + pad;
      const distSq = (col.cx - nearX) * (col.cx - nearX) + (col.cy - nearY) * (col.cy - nearY);
      if (distSq < minD * minD) {
        return false;
      }
    }
  }
  return true;
}

function createOrUpdateEnemyNavState(
  prev: CachedEnemyNavState | undefined,
  plan: EnemyNavigationPlan,
  enemy: FrontierEnemyRecord,
  simClockMs: number
): CachedEnemyNavState {
  const firstWp = plan.waypoints[0];
  const initialHeading =
    prev?.headingRad ??
    (firstWp ? Math.atan2(firstWp.y - enemy.y, firstWp.x - enemy.x) : 0);

  return {
    topologySig: plan.topologySig,
    primaryGoalId: plan.primaryGoalId,
    goalCellKey: plan.goalCellKey,
    mode: plan.mode,
    breachTargetId: plan.breachTargetId,
    waypoints: plan.waypoints.map((wp) => ({ x: wp.x, y: wp.y })),
    waypointIdx: 0,
    lastEvalSimMs: simClockMs,
    lastProgressX: enemy.x,
    lastProgressY: enemy.y,
    stuckTicks: 0,
    recentCellCounts: new Map<string, number>(),
    // Preserve continuous velocity, heading & interpolation history across target/route replans
    vx: prev?.vx ?? 0,
    vy: prev?.vy ?? 0,
    headingRad: initialHeading,
    prevX: prev?.prevX ?? enemy.x,
    prevY: prev?.prevY ?? enemy.y,
    prevHeadingRad: prev?.prevHeadingRad ?? initialHeading,
    speedRatio: prev?.speedRatio ?? 0,
    hitFlashMs: prev?.hitFlashMs ?? 0,
    stepDistanceAccum: prev?.stepDistanceAccum ?? 0,
    lastCollidedStructureIds: prev?.lastCollidedStructureIds ?? [],
    collidedLastSubstep: prev?.collidedLastSubstep ?? false,
  };
}

/**
 * Executes ONE deterministic 60 Hz continuous enemy kinematics substep (`stepMs = 16.6667 ms`):
 * - Smooth per-archetype acceleration, arrival braking, and deceleration (zero frame-jumping).
 * - Progressive angular turning (`rotateAngleAtRate`) so enemies never snap rotation on waypoint or target switches.
 * - Wall-safe waypoint lookahead for smooth curves around colony corners & open gates.
 * - Mild deterministic inter-enemy separation to avoid stacking without jamming doorways.
 * - Strict 2D solid collision enforcement (`resolveCircleMovementCollisions`) on EVERY substep.
 * - Records `(prevX, prevY, prevHeadingRad)` for zero-tunneling 120/144 Hz visual interpolation.
 */
export function advanceColonyEnemyKinematicsStep(options: {
  readonly world: FrontierOfflineWorldDocument;
  readonly simClockMs: number;
  readonly stepMs?: number;
}): void {
  const { world, simClockMs } = options;
  const stepMs = options.stepMs ?? ENEMY_MOTION_STEP_MS;
  if (!Number.isFinite(stepMs) || stepMs <= 0) return;

  const threat = world.colony.threatState;
  if (!threat || !threat.config.enabled || threat.enemies.length === 0) return;
  if (threat.defeatTriggered && threat.config.defeatOnCoreZero) return;

  const dtSec = stepMs / 1000;
  const worldBounds = getOfflineWorldBounds(world.preset);
  const topology = getOrBuildWorldTopology(world);
  const worldCachePrefix = `${world.worldId}::`;
  const sortedEnemies = [...threat.enemies].sort((a, b) => a.enemyId.localeCompare(b.enemyId));

  for (let i = 0; i < sortedEnemies.length; i++) {
    const enemy = sortedEnemies[i];
    if (enemy.hp <= 0) continue;

    const cacheKey = `${worldCachePrefix}${enemy.enemyId}`;
    let navState = enemyNavRuntimeCache.get(cacheKey);

    // Lazily initialize navState if enemy just spawned before the next 250ms strategic tick
    if (!navState) {
      const primaryGoalId = selectEnemyPrimaryGoal(world, enemy, null);
      if (!primaryGoalId) {
        enemy.targetStructureId = null;
        enemy.state = 'APPROACHING';
        continue;
      }
      const plan = planEnemyNavigation(world, enemy, primaryGoalId, topology.navGraph);
      navState = createOrUpdateEnemyNavState(undefined, plan, enemy, simClockMs);
      enemyNavRuntimeCache.set(cacheKey, navState);
    }

    // Record pre-step snapshot for sub-frame visual interpolation
    navState.prevX = enemy.x;
    navState.prevY = enemy.y;
    navState.prevHeadingRad = navState.headingRad;
    if (navState.hitFlashMs > 0) {
      navState.hitFlashMs = Math.max(0, navState.hitFlashMs - stepMs);
    }

    const activeTargetId: string =
      navState.mode === 'BREACH' && navState.breachTargetId
        ? navState.breachTargetId
        : navState.primaryGoalId;
    const combatTarget = resolveCombatTargetDetails(world, activeTargetId);
    if (!combatTarget) {
      // Gently decelerate while waiting for next 250ms strategic replan
      const kin = ENEMY_KINEMATICS_BY_ARCHETYPE[enemy.archetype] ?? ENEMY_KINEMATICS_BY_ARCHETYPE.SCOUT_DRONE;
      const curSpd = Math.hypot(navState.vx, navState.vy);
      if (curSpd > 0.5) {
        const nextSpd = Math.max(0, curSpd - kin.decelPxPerSec2 * dtSec);
        const s = nextSpd / curSpd;
        navState.vx *= s;
        navState.vy *= s;
      } else {
        navState.vx = 0;
        navState.vy = 0;
      }
      navState.speedRatio = clamp(Math.hypot(navState.vx, navState.vy) / Math.max(1, enemy.speedPxPerSec), 0, 1);
      continue;
    }

    enemy.targetStructureId = combatTarget.id;

    const kin =
      ENEMY_KINEMATICS_BY_ARCHETYPE[enemy.archetype] ?? ENEMY_KINEMATICS_BY_ARCHETYPE.SCOUT_DRONE;
    const enemyRadius = ENEMY_COLLISION_RADIUS_BY_ARCHETYPE[enemy.archetype] ?? 15;
    const localColliders = fillLocalSolidColliders(
      topology.allSolidColliders,
      enemy.x,
      enemy.y,
      Math.max(240, enemy.attackRangePx + combatTarget.hitRadiusPx + 80),
      localCollidersScratch
    );

    const dxToTarget = combatTarget.x - enemy.x;
    const dyToTarget = combatTarget.y - enemy.y;
    const distToTarget = Math.hypot(dxToTarget, dyToTarget);
    const effectiveRange = enemy.attackRangePx + combatTarget.hitRadiusPx;

    const lineBlocked =
      distToTarget <= effectiveRange
        ? isAttackLineBlockedByWall(
            enemy.x,
            enemy.y,
            combatTarget.x,
            combatTarget.y,
            localColliders,
            combatTarget.id
          )
        : false;

    const canAttackNow = distToTarget <= effectiveRange && !lineBlocked;

    if (canAttackNow) {
      enemy.state = 'ATTACKING';
      // Smoothly brake to a steady attack hover (prevents range-edge jitter) and rotate progressively toward target
      const curSpd = Math.hypot(navState.vx, navState.vy);
      if (curSpd > 0.5) {
        const nextSpd = Math.max(0, curSpd - kin.decelPxPerSec2 * dtSec);
        const s = nextSpd / curSpd;
        navState.vx *= s;
        navState.vy *= s;
      } else {
        navState.vx = 0;
        navState.vy = 0;
      }

      if (Math.abs(navState.vx) > 0.25 || Math.abs(navState.vy) > 0.25) {
        const resolved = resolveCircleMovementCollisions({
          prevX: enemy.x,
          prevY: enemy.y,
          targetX: enemy.x + navState.vx * dtSec,
          targetY: enemy.y + navState.vy * dtSec,
          vx: navState.vx,
          vy: navState.vy,
          radius: enemyRadius,
          colliders: localColliders,
          worldHalfExtentPx: worldBounds.halfExtentPx,
        });
        enemy.x = round2(resolved.x);
        enemy.y = round2(resolved.y);
        navState.vx = resolved.vx;
        navState.vy = resolved.vy;
        navState.collidedLastSubstep = resolved.collided;
      } else {
        navState.collidedLastSubstep = false;
      }

      if (distToTarget > 0.01) {
        const aimAngle = Math.atan2(dyToTarget, dxToTarget);
        navState.headingRad = rotateAngleAtRate(
          navState.headingRad,
          aimAngle,
          kin.turnRateRadPerSec * 1.15,
          dtSec
        );
      }
      navState.speedRatio = clamp(
        Math.hypot(navState.vx, navState.vy) / Math.max(1, enemy.speedPxPerSec),
        0,
        1
      );
      continue;
    }

    enemy.state = 'APPROACHING';

    // Keep final waypoint tracking the moving player smoothly
    if (
      navState.waypoints.length > 0 &&
      navState.primaryGoalId === 'player' &&
      navState.mode === 'DIRECT_ROUTE'
    ) {
      const lastWp = navState.waypoints[navState.waypoints.length - 1];
      lastWp.x = combatTarget.x;
      lastWp.y = combatTarget.y;
    }

    // Advance waypoints smoothly with wall-safe corner lookahead
    while (navState.waypointIdx < navState.waypoints.length - 1) {
      const wp = navState.waypoints[navState.waypointIdx];
      const wpDist = Math.hypot(wp.x - enemy.x, wp.y - enemy.y);
      if (wpDist <= 22) {
        navState.waypointIdx += 1;
        continue;
      }
      if (wpDist <= 44) {
        const nextWp = navState.waypoints[navState.waypointIdx + 1];
        if (
          isCorridorClearForLookahead(
            enemy.x,
            enemy.y,
            nextWp.x,
            nextWp.y,
            enemyRadius,
            localColliders
          )
        ) {
          navState.waypointIdx += 1;
          continue;
        }
      }
      break;
    }

    const activeWp =
      navState.waypointIdx < navState.waypoints.length
        ? navState.waypoints[navState.waypointIdx]
        : { x: combatTarget.x, y: combatTarget.y };

    const wdx = activeWp.x - enemy.x;
    const wdy = activeWp.y - enemy.y;
    const wDist = Math.hypot(wdx, wdy);
    const isFinalWp = navState.waypointIdx >= navState.waypoints.length - 1;

    let desiredSpeed = enemy.speedPxPerSec;
    if (isFinalWp) {
      const stopBuffer = Math.min(effectiveRange * 0.72, 24);
      const remain = Math.max(0, wDist - stopBuffer);
      if (remain < kin.arrivalBrakeDistancePx) {
        desiredSpeed = enemy.speedPxPerSec * clamp(remain / kin.arrivalBrakeDistancePx, 0.2, 1);
      }
    }

    let desiredVx = wDist > 0.001 ? (wdx / wDist) * desiredSpeed : 0;
    let desiredVy = wDist > 0.001 ? (wdy / wDist) * desiredSpeed : 0;

    // Mild deterministic inter-enemy separation (prevents stacking without jamming doorways)
    if (sortedEnemies.length > 1) {
      let sepX = 0;
      let sepY = 0;
      for (let j = 0; j < sortedEnemies.length; j++) {
        if (j === i) continue;
        const other = sortedEnemies[j];
        if (other.hp <= 0) continue;
        const otherRadius = ENEMY_COLLISION_RADIUS_BY_ARCHETYPE[other.archetype] ?? 15;
        const minSep = enemyRadius + otherRadius + 16;
        const sdx = enemy.x - other.x;
        const sdy = enemy.y - other.y;
        const sDistSq = sdx * sdx + sdy * sdy;
        if (sDistSq >= minSep * minSep) continue;
        const sDist = Math.sqrt(sDistSq);
        const weight = (minSep - sDist) / minSep;
        if (sDist > 0.001) {
          sepX += (sdx / sDist) * weight;
          sepY += (sdy / sDist) * weight;
        } else {
          const tieAngle = i < j ? -Math.PI * 0.5 : Math.PI * 0.5;
          sepX += Math.cos(tieAngle) * 0.5;
          sepY += Math.sin(tieAngle) * 0.5;
        }
      }
      const sepMag = Math.hypot(sepX, sepY);
      if (sepMag > 0.001) {
        const sepScale = navState.collidedLastSubstep ? 0.12 : 0.28;
        const maxSepSpeed = enemy.speedPxPerSec * sepScale;
        const capped = Math.min(maxSepSpeed, sepMag * enemy.speedPxPerSec * 0.45);
        desiredVx += (sepX / sepMag) * capped;
        desiredVy += (sepY / sepMag) * capped;
        const totalDesired = Math.hypot(desiredVx, desiredVy);
        if (totalDesired > enemy.speedPxPerSec && totalDesired > 1e-6) {
          desiredVx = (desiredVx / totalDesired) * enemy.speedPxPerSec;
          desiredVy = (desiredVy / totalDesired) * enemy.speedPxPerSec;
        }
      }
    }

    // Smooth steering acceleration toward desired velocity
    const dvx = desiredVx - navState.vx;
    const dvy = desiredVy - navState.vy;
    const dvMag = Math.hypot(dvx, dvy);
    const maxAccelDelta = kin.accelPxPerSec2 * dtSec;
    if (dvMag <= maxAccelDelta) {
      navState.vx = desiredVx;
      navState.vy = desiredVy;
    } else if (dvMag > 1e-6) {
      navState.vx += (dvx / dvMag) * maxAccelDelta;
      navState.vy += (dvy / dvMag) * maxAccelDelta;
    }

    // Enforce speed cap
    const spd = Math.hypot(navState.vx, navState.vy);
    if (spd > enemy.speedPxPerSec && spd > 1e-6) {
      const s = enemy.speedPxPerSec / spd;
      navState.vx *= s;
      navState.vy *= s;
    }

    const prevX = enemy.x;
    const prevY = enemy.y;
    const proposedX = prevX + navState.vx * dtSec;
    const proposedY = prevY + navState.vy * dtSec;

    const resolved = resolveCircleMovementCollisions({
      prevX,
      prevY,
      targetX: proposedX,
      targetY: proposedY,
      vx: navState.vx,
      vy: navState.vy,
      radius: enemyRadius,
      colliders: localColliders,
      worldHalfExtentPx: worldBounds.halfExtentPx,
    });

    enemy.x = round2(resolved.x);
    enemy.y = round2(resolved.y);
    navState.vx = resolved.vx;
    navState.vy = resolved.vy;
    navState.collidedLastSubstep = resolved.collided;
    if (resolved.hitColliderIds.length > 0) {
      navState.lastCollidedStructureIds = [...resolved.hitColliderIds];
    }

    const movedDist = Math.hypot(enemy.x - prevX, enemy.y - prevY);
    navState.stepDistanceAccum += movedDist;

    // Progressive smooth angular heading (never snaps instantly)
    const moveSpd = Math.hypot(navState.vx, navState.vy);
    const targetHeading =
      moveSpd > 8
        ? Math.atan2(navState.vy, navState.vx)
        : wDist > 0.01
          ? Math.atan2(wdy, wdx)
          : navState.headingRad;
    navState.headingRad = rotateAngleAtRate(
      navState.headingRad,
      targetHeading,
      kin.turnRateRadPerSec,
      dtSec
    );
    navState.speedRatio = clamp(moveSpd / Math.max(1, enemy.speedPxPerSec), 0, 1);

    // Track cell transitions for anti-cycle protection
    const curCellKey = formatNavCellKey(
      worldCoordToGridIndex(enemy.x),
      worldCoordToGridIndex(enemy.y)
    );
    const prevCellKey = formatNavCellKey(
      worldCoordToGridIndex(prevX),
      worldCoordToGridIndex(prevY)
    );
    if (curCellKey !== prevCellKey) {
      const visitCount = (navState.recentCellCounts.get(curCellKey) ?? 0) + 1;
      navState.recentCellCounts.set(curCellKey, visitCount);
      if (visitCount >= 4) {
        navState.stuckTicks = FRONTIER_DEFENSE_CONFIG.ENEMY_NAV_STUCK_THRESHOLD_TICKS;
      }
    }
  }
}

/**
 * Executes EXACTLY ONE deterministic simulation tick (`tickMs = 250ms`) of colony defense:
 * 1. Wave progression & capped outer-perimeter spawning.
 * 2. Enemy strategic target priority, obstacle-aware route planning, anti-stuck recovery & siege attacks.
 *    (Continuous 60 Hz displacement is driven by `advanceColonyEnemyKinematicsStep`; if `skipMotionInTick`
 *    is omitted/false for direct standalone callers, this method automatically executes the 15x60 Hz substeps.)
 * 3. Functional TURRET cooldowns, operational power checks, energy/ammo consumption, and firing.
 */
export function advanceColonyDefenseTick(options: {
  world: FrontierOfflineWorldDocument;
  simClockMs: number;
  nowMs: number;
  tickMs?: number;
  /** When true, caller already executed the 15x60 Hz motion substeps for this 250ms quantum. */
  skipMotionInTick?: boolean;
}): DefenseTickResult {
  const { world, simClockMs, nowMs, skipMotionInTick = false } = options;
  const tickMs = options.tickMs ?? FRONTIER_COLONY_CONFIG.SIM_QUANTUM_MS;
  const threat = ensureColonyThreatState(world);

  const events: FrontierCombatVisualEvent[] = [];
  const spawnedEnemyIds: string[] = [];
  const defeatedEnemyIds: string[] = [];
  const destroyedStructureIds: string[] = [];
  let turretShotsCount = 0;
  let enemyAttacksCount = 0;
  let waveStarted: number | null = null;
  let waveCleared: number | null = null;
  let defeatTriggered = false;
  let energyConsumedByTurrets = false;

  if (!threat.config.enabled || (threat.defeatTriggered && threat.config.defeatOnCoreZero)) {
    return {
      events,
      spawnedEnemyIds,
      defeatedEnemyIds,
      destroyedStructureIds,
      turretShotsCount,
      enemyAttacksCount,
      waveStarted,
      waveCleared,
      defeatTriggered,
      stateChangedSignificantly: false,
    };
  }

  // 1. Wave state machine & spawning
  if (threat.phase === 'PREP' && simClockMs >= threat.nextWaveAtSimMs) {
    threat.waveNumber += 1;
    threat.phase = 'ACTIVE';
    threat.activeWaveStartedAtSimMs = simClockMs;
    threat.remainingToSpawnInWave = computeWaveEnemyCount(threat.waveNumber, threat.config);
    threat.spawnCooldownRemainingMs = 0;
    waveStarted = threat.waveNumber;
  }

  if (threat.phase === 'ACTIVE') {
    if (threat.remainingToSpawnInWave > 0) {
      threat.spawnCooldownRemainingMs = Math.max(0, threat.spawnCooldownRemainingMs - tickMs);
      if (
        threat.spawnCooldownRemainingMs <= 0 &&
        threat.enemies.length < threat.config.maxSimultaneousEnemies
      ) {
        const enemy = createEnemyForWave({
          world,
          threat,
          waveNumber: Math.max(1, threat.waveNumber),
          simClockMs,
        });
        threat.enemies.push(enemy);
        threat.remainingToSpawnInWave -= 1;
        threat.spawnCooldownRemainingMs = FRONTIER_DEFENSE_CONFIG.SPAWN_STAGGER_INTERVAL_MS;
        spawnedEnemyIds.push(enemy.enemyId);
      }
    }
  }

  // 2. Enemy target priority, obstacle-aware route planning, anti-stuck evaluation & siege attacks
  let topology = getOrBuildWorldTopology(world);
  const sortedEnemies = [...threat.enemies].sort((a, b) => a.enemyId.localeCompare(b.enemyId));

  // Prune stale nav cache entries for enemies that no longer exist in this world
  const liveEnemyIds = new Set(sortedEnemies.map((e) => e.enemyId));
  const worldCachePrefix = `${world.worldId}::`;
  for (const cacheKey of Array.from(enemyNavRuntimeCache.keys())) {
    if (cacheKey.startsWith(worldCachePrefix)) {
      const id = cacheKey.slice(worldCachePrefix.length);
      if (!liveEnemyIds.has(id)) {
        enemyNavRuntimeCache.delete(cacheKey);
      }
    }
  }

  // Phase 2a: Re-evaluate strategic priorities & route plans (preserving smooth velocity & heading!)
  for (const enemy of sortedEnemies) {
    if (enemy.hp <= 0) continue;
    if (threat.defeatTriggered && threat.config.defeatOnCoreZero) break;

    const cacheKey = `${worldCachePrefix}${enemy.enemyId}`;
    let navState = enemyNavRuntimeCache.get(cacheKey);

    const primaryGoalId = selectEnemyPrimaryGoal(
      world,
      enemy,
      navState?.primaryGoalId ?? null
    );
    if (!primaryGoalId) {
      enemy.targetStructureId = null;
      enemy.state = 'APPROACHING';
      continue;
    }

    const goalCoords = getGoalWorldCoords(world, primaryGoalId);
    const goalCellKey = formatNavCellKey(
      worldCoordToGridIndex(goalCoords.x),
      worldCoordToGridIndex(goalCoords.y)
    );

    const breachTargetGone =
      navState?.mode === 'BREACH' &&
      (!navState.breachTargetId ||
        !world.structures[navState.breachTargetId] ||
        !isStructurePhysicallySolid(world.structures[navState.breachTargetId]));

    const needsReplan =
      !navState ||
      navState.topologySig !== topology.navGraph.topologySig ||
      navState.primaryGoalId !== primaryGoalId ||
      navState.goalCellKey !== goalCellKey ||
      breachTargetGone ||
      simClockMs - navState.lastEvalSimMs >= FRONTIER_DEFENSE_CONFIG.ENEMY_TARGET_REEVAL_MS ||
      navState.stuckTicks >= FRONTIER_DEFENSE_CONFIG.ENEMY_NAV_STUCK_THRESHOLD_TICKS;

    if (!navState || needsReplan) {
      const plan = planEnemyNavigation(world, enemy, primaryGoalId, topology.navGraph);
      navState = createOrUpdateEnemyNavState(navState, plan, enemy, simClockMs);
      enemyNavRuntimeCache.set(cacheKey, navState);
    }
  }

  // Phase 2b: If called standalone without external 60 Hz substepping, execute exact 60 Hz substeps now
  if (!skipMotionInTick && sortedEnemies.length > 0) {
    const subCount = Math.max(1, Math.round(tickMs / ENEMY_MOTION_STEP_MS));
    const subStepMs = tickMs / subCount;
    for (let s = 0; s < subCount; s++) {
      advanceColonyEnemyKinematicsStep({
        world,
        simClockMs,
        stepMs: subStepMs,
      });
    }
  }

  // Phase 2c: Anti-stuck assessment & deterministic 250ms attack cadence
  for (const enemy of sortedEnemies) {
    if (enemy.hp <= 0) continue;
    if (threat.defeatTriggered && threat.config.defeatOnCoreZero) break;

    const cacheKey = `${worldCachePrefix}${enemy.enemyId}`;
    const navState = enemyNavRuntimeCache.get(cacheKey);
    if (!navState) continue;

    const activeTargetId: string =
      navState.mode === 'BREACH' && navState.breachTargetId
        ? navState.breachTargetId
        : navState.primaryGoalId;
    const combatTarget = resolveCombatTargetDetails(world, activeTargetId);
    if (!combatTarget) {
      enemy.targetStructureId = null;
      enemy.state = 'APPROACHING';
      navState.stuckTicks = FRONTIER_DEFENSE_CONFIG.ENEMY_NAV_STUCK_THRESHOLD_TICKS;
      continue;
    }

    enemy.targetStructureId = combatTarget.id;
    enemy.attackCooldownRemainingMs = Math.max(0, enemy.attackCooldownRemainingMs - tickMs);

    const localColliders = fillLocalSolidColliders(
      topology.allSolidColliders,
      enemy.x,
      enemy.y,
      Math.max(240, enemy.attackRangePx + combatTarget.hitRadiusPx + 80),
      localCollidersScratch
    );

    const dxToTarget = combatTarget.x - enemy.x;
    const dyToTarget = combatTarget.y - enemy.y;
    const distToTarget = Math.hypot(dxToTarget, dyToTarget);
    const effectiveRange = enemy.attackRangePx + combatTarget.hitRadiusPx;

    const lineBlocked =
      distToTarget <= effectiveRange
        ? isAttackLineBlockedByWall(
            enemy.x,
            enemy.y,
            combatTarget.x,
            combatTarget.y,
            localColliders,
            combatTarget.id
          )
        : false;

    const canAttackNow = distToTarget <= effectiveRange && !lineBlocked;

    if (!canAttackNow) {
      enemy.state = 'APPROACHING';
      const movedDist = navState.stepDistanceAccum;
      navState.stepDistanceAccum = 0;

      if (movedDist < 2.5) {
        navState.stuckTicks += 1;
        if (
          navState.stuckTicks >= FRONTIER_DEFENSE_CONFIG.ENEMY_NAV_STUCK_THRESHOLD_TICKS &&
          navState.lastCollidedStructureIds.length > 0
        ) {
          const blockingStructureId = navState.lastCollidedStructureIds.find(
            (cid) =>
              cid !== 'colony_core' &&
              world.structures[cid] &&
              isStructurePhysicallySolid(world.structures[cid])
          );
          if (blockingStructureId && navState.mode === 'BREACH') {
            navState.breachTargetId = blockingStructureId;
            navState.stuckTicks = 0;
          }
        }
      } else {
        navState.stuckTicks = 0;
        navState.lastProgressX = enemy.x;
        navState.lastProgressY = enemy.y;
      }
      navState.lastCollidedStructureIds = [];
    } else {
      enemy.state = 'ATTACKING';
      navState.stuckTicks = 0;
      navState.stepDistanceAccum = 0;
      navState.lastCollidedStructureIds = [];

      if (enemy.attackCooldownRemainingMs <= 0) {
        const targetKindBefore: FrontierStructureKind =
          combatTarget.id === 'colony_core'
            ? 'COLONY_CORE'
            : (world.structures[combatTarget.id]?.kind ?? 'WALL_SEGMENT');
        const dmgResult = applyDamageToTarget({
          world,
          targetId: combatTarget.id,
          rawDamage: enemy.attackDamage,
          nowMs,
          simClockMs,
        });
        enemy.attackCooldownRemainingMs = enemy.attackCooldownMs;

        if (dmgResult.valid) {
          enemyAttacksCount += 1;
          events.push({
            type: 'ENEMY_ATTACK',
            enemyId: enemy.enemyId,
            targetId: combatTarget.id,
            fromX: enemy.x,
            fromY: enemy.y,
            toX: combatTarget.x,
            toY: combatTarget.y,
            damageApplied: dmgResult.damageApplied,
            targetDestroyed: dmgResult.destroyed,
            simClockMs,
          });
          if (dmgResult.destroyed && !dmgResult.isCore && combatTarget.id !== 'player') {
            destroyedStructureIds.push(combatTarget.id);
            events.push({
              type: 'STRUCTURE_DESTROYED',
              structureId: combatTarget.id,
              kind: targetKindBefore,
              x: combatTarget.x,
              y: combatTarget.y,
              salvagedItems: dmgResult.salvagedItems,
              simClockMs,
            });
            // Structure breached! Immediately rebuild cached topology so enemies enter the opening cleanly
            worldTopologyCache.delete(world.worldId);
            topology = getOrBuildWorldTopology(world);
          }
          if (dmgResult.defeatTriggered) {
            defeatTriggered = true;
            break;
          }
        }
      }
    }
  }

  // 3. Functional Turret targeting & firing (TURRET + HEAVY_TURRET, deterministic structureId order)
  if (!defeatTriggered) {
    const turretIds = Object.keys(world.structures)
      .filter((id) => {
        const k = world.structures[id].kind;
        return k === 'TURRET' || k === 'HEAVY_TURRET';
      })
      .sort();

    for (const turretId of turretIds) {
      const st = world.structures[turretId];
      if (!st) continue;
      const isHeavy = st.kind === 'HEAVY_TURRET';
      const turretState = ensureTurretState(st);
      turretState.cooldownRemainingMs = Math.max(0, turretState.cooldownRemainingMs - tickMs);

      // Strict operational state check
      if (st.hp <= 0 || st.operationalState === 'DAMAGED') {
        turretState.currentTargetEnemyId = null;
        turretState.lastShotBlockReason = 'DAMAGED';
        continue;
      }
      if (st.operationalState === 'DISCONNECTED') {
        turretState.currentTargetEnemyId = null;
        turretState.lastShotBlockReason = 'DISCONNECTED';
        continue;
      }
      if (st.operationalState !== 'ACTIVE') {
        turretState.currentTargetEnemyId = null;
        turretState.lastShotBlockReason = 'NO_POWER';
        continue;
      }

      const turretPos = getStructureWorldCoords(st);
      const rangePx = isHeavy
        ? FRONTIER_DEFENSE_CONFIG.HEAVY_TURRET_RANGE_PX
        : FRONTIER_DEFENSE_CONFIG.TURRET_RANGE_PX;
      const maxRangeSq = rangePx * rangePx;

      let bestEnemy: FrontierEnemyRecord | null = null;
      let bestDistSq = Number.POSITIVE_INFINITY;
      for (const enemy of threat.enemies) {
        if (enemy.hp <= 0) continue; // Never target dead enemies
        const dx = enemy.x - turretPos.x;
        const dy = enemy.y - turretPos.y;
        const dSq = dx * dx + dy * dy;
        if (dSq <= maxRangeSq && dSq < bestDistSq) {
          bestDistSq = dSq;
          bestEnemy = enemy;
        }
      }

      if (!bestEnemy) {
        turretState.currentTargetEnemyId = null;
        turretState.lastShotBlockReason = 'NO_TARGET';
        continue;
      }

      turretState.currentTargetEnemyId = bestEnemy.enemyId;

      if (turretState.cooldownRemainingMs > 0) {
        turretState.lastShotBlockReason = null;
        continue;
      }

      // Check colony energy reserve per shot
      const eg = world.colony.energyGrid;
      const energyCost = isHeavy
        ? Math.max(
            threat.config.turretEnergyPerShot,
            threat.config.turretEnergyPerShot > 0
              ? FRONTIER_DEFENSE_CONFIG.HEAVY_TURRET_ENERGY_PER_SHOT
              : 0
          )
        : threat.config.turretEnergyPerShot;
      if (energyCost > 0 && (!eg || eg.energyReserve < energyCost)) {
        turretState.lastShotBlockReason = 'NO_ENERGY';
        continue;
      }

      // Check and deduct configurable ammo cost atomically
      const ammoKey = threat.config.turretAmmoResourceKey;
      const ammoCost = isHeavy
        ? threat.config.turretAmmoCostPerShot > 0
          ? Math.max(
              threat.config.turretAmmoCostPerShot,
              FRONTIER_DEFENSE_CONFIG.HEAVY_TURRET_AMMO_COST_PER_SHOT
            )
          : 0
        : threat.config.turretAmmoCostPerShot;
      if (ammoKey !== null && ammoCost > 0) {
        const consumed = tryConsumeTurretAmmo(world, ammoKey, ammoCost);
        if (!consumed) {
          turretState.lastShotBlockReason = 'NO_AMMO';
          continue;
        }
      }

      // Deduct colony energy reserve
      if (energyCost > 0 && eg) {
        eg.energyReserve = Math.max(0, round2(eg.energyReserve - energyCost));
        energyConsumedByTurrets = true;
      }

      // Apply damage to live target
      const dmg = isHeavy
        ? FRONTIER_DEFENSE_CONFIG.HEAVY_TURRET_DAMAGE_PER_SHOT
        : FRONTIER_DEFENSE_CONFIG.TURRET_DAMAGE_PER_SHOT;
      bestEnemy.hp = Math.max(0, round2(bestEnemy.hp - dmg));
      const killed = bestEnemy.hp <= 0;
      if (!killed) {
        notifyEnemyHitVisual(world.worldId, bestEnemy.enemyId, 150);
      }

      turretState.cooldownRemainingMs = isHeavy
        ? FRONTIER_DEFENSE_CONFIG.HEAVY_TURRET_FIRE_COOLDOWN_MS
        : FRONTIER_DEFENSE_CONFIG.TURRET_FIRE_COOLDOWN_MS;
      turretState.lastFiredSimMs = simClockMs;
      turretState.totalShotsFired += 1;
      turretState.lastShotBlockReason = null;
      turretShotsCount += 1;

      if (killed) {
        turretState.totalKills += 1;
        turretState.currentTargetEnemyId = null;
        threat.totalEnemiesDefeated += 1;
        defeatedEnemyIds.push(bestEnemy.enemyId);
      }

      events.push({
        type: 'TURRET_SHOT',
        turretId,
        enemyId: bestEnemy.enemyId,
        fromX: turretPos.x,
        fromY: turretPos.y,
        toX: bestEnemy.x,
        toY: bestEnemy.y,
        damage: dmg,
        killed,
        simClockMs,
      });
    }

    // 3b. Active CORE_SHIELD_PYLON deterministic Colony Core shield regeneration
    if (
      world.colony.coreHp > 0 &&
      world.colony.coreMaxShield > 0 &&
      world.colony.coreShield < world.colony.coreMaxShield
    ) {
      let activePylons = 0;
      for (const st of Object.values(world.structures)) {
        if (
          st.kind === 'CORE_SHIELD_PYLON' &&
          st.hp > 0 &&
          st.operationalState === 'ACTIVE'
        ) {
          activePylons += 1;
        }
      }
      if (activePylons > 0) {
        const regenDelta =
          activePylons *
          FRONTIER_DEFENSE_CONFIG.CORE_SHIELD_PYLON_REGEN_PER_SEC *
          (tickMs / 1000);
        world.colony.coreShield = Math.min(
          world.colony.coreMaxShield,
          round2(world.colony.coreShield + regenDelta)
        );
      }
    }

    // Prune dead enemies cleanly so they disappear and can never be targeted again
    if (defeatedEnemyIds.length > 0) {
      threat.enemies = threat.enemies.filter((e) => e.hp > 0);
    }

    // Check wave completion
    if (
      threat.phase === 'ACTIVE' &&
      threat.remainingToSpawnInWave === 0 &&
      threat.enemies.length === 0
    ) {
      waveCleared = threat.waveNumber;
      threat.phase = 'PREP';
      threat.activeWaveStartedAtSimMs = null;
      threat.nextWaveAtSimMs = round2(simClockMs + threat.config.waveIntervalMs);
    }
  }

  // Re-evaluate power grid if turrets drained colony energy reserve (e.g. hit 0 -> NO_POWER)
  if (energyConsumedByTurrets) {
    const evalGrid = evaluateColonyPowerGrid(world);
    applyColonyPowerGridEvaluation(world, evalGrid);
  }

  const stateChangedSignificantly =
    spawnedEnemyIds.length > 0 ||
    defeatedEnemyIds.length > 0 ||
    destroyedStructureIds.length > 0 ||
    enemyAttacksCount > 0 ||
    turretShotsCount > 0 ||
    waveStarted !== null ||
    waveCleared !== null ||
    defeatTriggered;

  return {
    events,
    spawnedEnemyIds,
    defeatedEnemyIds,
    destroyedStructureIds,
    turretShotsCount,
    enemyAttacksCount,
    waveStarted,
    waveCleared,
    defeatTriggered,
    stateChangedSignificantly,
  };
}
