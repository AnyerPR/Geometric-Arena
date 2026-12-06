/**
 * Tipos base preparados para una futura arquitectura con servidor autoritativo (Colyseus).
 * Ninguna interfaz aquí depende de objetos internos de renderizado de Phaser.
 */

export interface Vector2D {
  x: number;
  y: number;
}

/**
 * Snapshot de entrada del jugador en un tick determinado.
 * En el futuro, este paquete se enviará al servidor autoritativo en cada tick.
 */
export type ActiveInputMode = 'KEYBOARD_MOUSE' | 'TOUCH' | 'GAMEPAD';

export interface GamepadTelemetryState {
  readonly connected: boolean;
  readonly id: string | null;
  readonly activeInputMode: ActiveInputMode;
}

export interface PlayerInputSnapshot {
  sequenceNumber: number;
  moveX: number; // -1..1 (digital o analógico)
  moveY: number; // -1..1 (digital o analógico)
  aimWorldX: number;
  aimWorldY: number;
  isPrimaryFirePressed: boolean;
  isSecondaryFirePressed: boolean;
  isSpecialAbilityPressed: boolean;
  isSpecialAbilityJustPressed: boolean;
  isParryJustPressed: boolean;
  isStationInteractJustPressed: boolean;
  isAuxSlot1JustPressed: boolean;
  isAuxSlot2JustPressed: boolean;
  isMinimapToggleJustPressed: boolean;
  isHudToggleJustPressed: boolean;
  isEvolutionTreeToggleJustPressed: boolean;
  isGamepadCancelJustPressed: boolean;
  timestamp: number;
}

/**
 * Estado cinemático y espacial de una entidad jugador.
 * Representa el estado que un servidor autoritativo sincronizaría con los clientes.
 */
export interface PlayerTransformState {
  id: string;
  position: Vector2D;
  velocity: Vector2D;
  hullRotation: number;
  aimAngle: number;
}

export type GeometricShapeType = 'CIRCLE' | 'HEXAGON' | 'OCTAGON' | 'DIAMOND';

export type HullVisualStyle =
  | 'STANDARD'
  | 'ASSAULT_STRIKER'
  | 'ASSAULT_VORTEX'
  | 'ASSAULT_TEMPEST'
  | 'ASSAULT_HYPERION'
  | 'ARTILLERY_RAIL'
  | 'ARTILLERY_SIEGE'
  | 'ARTILLERY_OBELISK'
  | 'ARTILLERY_NOVA'
  | 'DEFENSE_BASTION'
  | 'DEFENSE_AEGIS'
  | 'DEFENSE_CITADEL'
  | 'DEFENSE_MONOLITH';

/**
 * Especificación geométrica del chasis del tanque.
 */
export interface GeometricHullSpec {
  shape: GeometricShapeType;
  radius: number;
  primaryColor: number;
  strokeColor: number;
  coreColor: number;
  strokeWidth: number;
  armorLayers?: number;
  visualStyle?: HullVisualStyle;
  barrelFillColor?: number;
  barrelStrokeColor?: number;
  barrelMuzzleColor?: number;
}

/**
 * Punto de anclaje para cañones/armas modulares en el chasis.
 */
export interface WeaponMountSpec {
  slotId: string;
  offsetX: number;
  offsetY: number;
  angleOffsetRad: number;
  length: number;
  width: number;
  recoilDistance: number;
  cooldownMs: number;
}

/**
 * Configuración de atributos de movimiento desacoplada del comportamiento.
 */
export interface MovementStatsConfig {
  maxSpeed: number;
  acceleration: number;
  drag: number;
  hullTurnLerp: number;
}

export type ProjectileShapeType = 'CIRCLE' | 'DIAMOND' | 'HEXAGON' | 'BOLT';

export type ProjectileFaction = 'PLAYER' | 'ENEMY';

/**
 * Configuración pura de un proyectil, libre de dependencias de Phaser.
 */
export interface ProjectileConfigSpec {
  readonly id: string;
  readonly shape: ProjectileShapeType;
  readonly speed: number;
  readonly radius: number;
  readonly damage: number;
  readonly lifetimeMs: number;
  readonly primaryColor: number;
  readonly strokeColor: number;
  readonly coreColor: number;
  readonly strokeWidth: number;
  readonly trailLength: number;
  readonly explosionRadius?: number;
  readonly splashDamage?: number;
  /** Si es false, el Parry Perfecto anula el impacto pero no devuelve el proyectil (ej. obuses de asedio masivos). Por defecto true. */
  readonly isReflectable?: boolean;
  /** Velocidad angular de rastreo hacia el jugador en rad/s (0 o undefined = trayectoria recta). */
  readonly homingTurnRateRadPerSec?: number;
  /** Distancia máxima en píxeles durante la cual el proyectil corrige rumbo hacia el jugador. */
  readonly homingMaxDistancePx?: number;
}

/**
 * Estado serializable de un proyectil activo (preparado para colisiones y servidor autoritativo).
 */
export interface ProjectileStateSnapshot {
  readonly id: string;
  readonly ownerId: string;
  readonly faction: ProjectileFaction;
  readonly reflected: boolean;
  readonly position: Vector2D;
  readonly velocity: Vector2D;
  readonly rotationRad: number;
  readonly radius: number;
  readonly damage: number;
  readonly remainingLifetimeMs: number;
}

export type PolygonType = 'SQUARE' | 'TRIANGLE' | 'PENTAGON';

/**
 * Configuración pura de una entidad geométrica destructible (polígono), independiente de Phaser.
 */
export interface DestructiblePolygonConfigSpec {
  readonly type: PolygonType;
  readonly displayName: string;
  readonly sides: number;
  readonly radius: number;
  readonly maxHealth: number;
  readonly xpReward: number;
  readonly contactDamage: number;
  readonly contactCooldownMs: number;
  readonly primaryColor: number;
  readonly strokeColor: number;
  readonly coreColor: number;
  readonly strokeWidth: number;
  readonly driftSpeed: number;
  readonly rotationSpeedRadPerSec: number;
  readonly spawnWeight: number;
}

/**
 * Resultado de aplicar daño a cualquier objetivo destructible (polígono o futuro enemigo).
 */
export interface DamageApplicationResult {
  readonly applied: boolean;
  readonly targetId: string;
  readonly damageDealt: number;
  readonly remainingHealth: number;
  readonly maxHealth: number;
  readonly destroyed: boolean;
  readonly xpReward: number;
  readonly targetPosition: Vector2D;
}

/**
 * Contrato genérico para cualquier entidad que pueda recibir impactos de proyectiles
 * (polígonos destructibles hoy, tanques enemigos o jefes en futuras fases).
 */
export interface IDamageableTarget {
  readonly id: string;
  getPosition(): Vector2D;
  getRadius(): number;
  isAlive(): boolean;
  applyDamage(
    damageAmount: number,
    sourceOwnerId: string,
    hitAngleRad: number,
    currentTimeMs: number
  ): DamageApplicationResult;
}

/**
 * Estado de salud y escudo activo del jugador, 100% desacoplado de Phaser.
 */
export interface PlayerHealthState {
  readonly currentHp: number;
  readonly maxHp: number;
  readonly healthPercent: number;
  readonly isDefeated: boolean;
  readonly lastDamageTaken: number;
  readonly lastDamageSourceName: string | null;
  readonly shieldActive: boolean;
  readonly shieldCurrent: number;
  readonly shieldMax: number;
  readonly totalDamageBlockedByShield: number;
}

/**
 * Estado de experiencia y progreso de nivel del jugador, 100% desacoplado de Phaser.
 */
export interface PlayerExperienceState {
  readonly level: number;
  readonly currentLevelXp: number;
  readonly xpRequiredForNextLevel: number;
  readonly xpRemainingForNextLevel: number;
  readonly totalXpAccumulated: number;
  readonly progressRatio: number; // 0.0 a 1.0
  readonly polygonsDestroyed: number;
  readonly enemiesDefeated: number;
  readonly bossesDefeated: number;
}

export type EvolutionBranch = 'BASE' | 'ASSAULT' | 'ARTILLERY' | 'DEFENSE';

export type SelectableEvolutionBranch = Exclude<EvolutionBranch, 'BASE'>;

export type SpecialAbilityKind =
  | 'KINETIC_OVERDRIVE'
  | 'DEVASTATOR_CANNON'
  | 'ENERGY_SHIELD';

export type SpecialAbilityStatus = 'LOCKED' | 'READY' | 'ACTIVE' | 'COOLDOWN';

export type SpecialAbilityRejectionReason =
  | 'NO_ABILITY'
  | 'ALREADY_ACTIVE'
  | 'ON_COOLDOWN'
  | 'PAUSED'
  | 'DEFEATED';

/**
 * Definición configurable de una habilidad especial activa asociada a una evolución.
 */
export interface EvolutionAbilitySpec {
  readonly id: string;
  readonly kind: SpecialAbilityKind;
  readonly name: string;
  readonly description: string;
  readonly tier: number;
  readonly durationMs: number;
  readonly cooldownMs: number;
  readonly speedMultiplier?: number;
  readonly fireRateMultiplier?: number;
  readonly projectileSpec?: ProjectileConfigSpec;
  readonly shieldCapacity?: number;
}

/**
 * Estado serializable en tiempo real de la habilidad especial del jugador.
 */
export interface PlayerAbilityState {
  readonly equipped: boolean;
  readonly id: string | null;
  readonly kind: SpecialAbilityKind | null;
  readonly name: string;
  readonly description: string;
  readonly tier: number;
  readonly status: SpecialAbilityStatus;
  readonly durationMs: number;
  readonly activeRemainingMs: number;
  readonly cooldownMs: number;
  readonly cooldownRemainingMs: number;
  readonly activeProgressPercent: number;
  readonly cooldownProgressPercent: number;
  readonly activationsCount: number;
  readonly devastatorShotsFired: number;
  readonly shieldCurrent: number;
  readonly shieldMax: number;
  readonly totalDamageBlockedByShield: number;
  readonly effectiveSpeedMultiplier: number;
  readonly effectiveFireRateMultiplier: number;
  readonly lastRejectionReason: SpecialAbilityRejectionReason | null;
}

export type ParryStatus =
  | 'READY'
  | 'WINDOW_ACTIVE'
  | 'PERFECT_TRIGGERED'
  | 'COOLDOWN';

export type ParryRejectionReason =
  | 'ALREADY_ACTIVE'
  | 'ON_COOLDOWN'
  | 'PAUSED'
  | 'DEFEATED';

export interface ParryConfigSpec {
  readonly perfectWindowMs: number;
  readonly cooldownMs: number;
  readonly perfectBannerDurationMs: number;
  readonly shockwaveRadiusPx: number;
  readonly shockwavePushForce: number;
  readonly shockwaveVisualDurationMs: number;
}

/**
 * Interfaz preparada para futura reflexión de proyectiles enemigos compatibles.
 * Los proyectiles propios del jugador jamás son redirigidos.
 */
export interface IReflectableEnemyProjectile {
  readonly id: string;
  readonly ownerId: string;
  getPosition(): Vector2D;
  getVelocity(): Vector2D;
  reflectFromParry(newOwnerId: string, newDirectionAngleRad: number): void;
}

export interface PlayerParryState {
  readonly status: ParryStatus;
  readonly perfectWindowMs: number;
  readonly windowRemainingMs: number;
  readonly cooldownMs: number;
  readonly cooldownRemainingMs: number;
  readonly perfectBannerRemainingMs: number;
  readonly cooldownProgressPercent: number;
  readonly perfectParryCount: number;
  readonly failedAttemptsCount: number;
  readonly reflectedProjectilesCount: number;
  readonly lastShockwavePushedCount: number;
  readonly shockwaveRadiusPx: number;
  readonly shockwavePushForce: number;
  readonly lastRejectionReason: ParryRejectionReason | null;
}

export type EnemyArchetypeId =
  | 'SENTINEL_SCOUT'
  | 'VANGUARD_STRIKER'
  | 'INTERCEPTOR_VELOZ'
  | 'COLOSO_BLINDADO'
  | 'FRANCOTIRADOR'
  | 'APEX_BOSS';

export type EnemyHullShapeType =
  | 'TRIANGLE_CHASSIS'
  | 'PENTAGON_CHASSIS'
  | 'INTERCEPTOR_DELTA'
  | 'COLOSSUS_OCTAGON'
  | 'SNIPER_PRISM'
  | 'STAR_CORE';

export type EnemyBehaviorProfile =
  | 'STANDARD'
  | 'AGGRESSIVE_FLANKER'
  | 'HEAVY_ADVANCE'
  | 'SNIPER_KITE';

export type EnemyAIState = 'PATROL' | 'CHASE' | 'COMBAT';

export interface EnemyWeaponConfigSpec {
  readonly weaponId: string;
  readonly mounts: readonly WeaponMountSpec[];
  readonly projectileSpec: ProjectileConfigSpec;
  readonly fireRangePx: number;
  readonly idealCombatDistancePx: number;
  readonly minCombatDistancePx: number;
  readonly aimToleranceRad: number;
  /** Número de disparos por ráfaga (1 = disparo estándar; >1 = ráfaga como Interceptor Veloz). */
  readonly burstCount?: number;
  /** Intervalo en milisegundos entre proyectiles dentro de una misma ráfaga. */
  readonly burstIntervalMs?: number;
  /** Tiempo de preparación visual antes de disparar (ej. indicador láser del Francotirador). */
  readonly telegraphDurationMs?: number;
}

/**
 * Definición modular de un arquetipo de tanque enemigo controlado por IA.
 * Preparada para incorporar nuevos chasis, armas múltiples, blindaje, jefes y evoluciones enemigas.
 */
export interface EnemyArchetypeConfigSpec {
  readonly id: EnemyArchetypeId;
  readonly displayName: string;
  readonly roleLabel: string;
  readonly tier: number;
  readonly behaviorProfile: EnemyBehaviorProfile;
  readonly hullShape: EnemyHullShapeType;
  readonly radius: number;
  readonly primaryColor: number;
  readonly strokeColor: number;
  readonly coreColor: number;
  readonly accentColor?: number;
  readonly barrelFillColor: number;
  readonly barrelStrokeColor: number;
  readonly barrelMuzzleColor: number;
  readonly armorPlates: number;
  /** Reducción proporcional de daño por blindaje adicional (0 a 0.5). */
  readonly armorDamageReduction: number;
  readonly maxHealth: number;
  readonly moveSpeed: number;
  readonly patrolSpeed: number;
  readonly turnLerp: number;
  readonly detectionRadiusPx: number;
  readonly loseAggroRadiusPx: number;
  readonly contactDamage: number;
  readonly contactCooldownMs: number;
  readonly xpReward: number;
  readonly spawnWeight: number;
  readonly enabledInSpawner: boolean;
  readonly radarColorHex: string;
  readonly weapon: EnemyWeaponConfigSpec;
}

export interface EnemySpawnerConfigSpec {
  readonly initialCount: number;
  readonly maxActiveEnemies: number;
  readonly respawnIntervalMs: number;
  readonly mapPaddingPx: number;
  readonly minDistanceFromPlayerPx: number;
  readonly minDistanceBetweenEnemiesPx: number;
  readonly zoneGridDivisions: number;
}

export interface EnemyRadarPoint {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly archetypeId: EnemyArchetypeId;
  readonly aiState: EnemyAIState;
}

export type BossArchetypeId =
  | 'MOTHERSHIP_CRIMSON'
  | 'DESTROYER_SOLAR'
  | 'PREDATOR_VORTEX'
  | 'TITAN_SIEGE'
  | 'EYE_VOID';

export type BossHullShapeType =
  | 'MOTHERSHIP_DELTA'
  | 'SOLAR_DREADNOUGHT'
  | 'VORTEX_RAPTOR'
  | 'SIEGE_CITADEL'
  | 'VOID_OCULUS';

export type BossAttackKind =
  | 'FAN_VOLLEY'
  | 'RADIAL_RING'
  | 'HOMING_SWARM'
  | 'CONCENTRATED_SALVO'
  | 'HEAVY_EXPLOSIVE_CORE'
  | 'ZONE_BOMBARDMENT'
  | 'SPIRAL_BURST'
  | 'CHARGE_LUNGE'
  | 'SEISMIC_SHOCKWAVE'
  | 'PRECISION_SNIPER_BEAM'
  | 'CONVERGING_LANCES';

export interface BossAttackConfigSpec {
  readonly id: string;
  readonly name: string;
  readonly kind: BossAttackKind;
  readonly description: string;
  readonly cooldownMs: number;
  readonly telegraphDurationMs: number;
  readonly executeDurationMs: number;
  readonly damage: number;
  readonly projectileCount: number;
  readonly spreadAngleRad: number;
  readonly projectileSpec?: ProjectileConfigSpec;
  readonly secondaryProjectileSpec?: ProjectileConfigSpec;
  readonly aoeRadiusPx?: number;
  readonly zoneCount?: number;
  readonly chargeSpeedPxPerSec?: number;
  readonly isReflectable: boolean;
}

export interface BossDashConfigSpec {
  readonly speedPxPerSec: number;
  readonly durationMs: number;
  readonly cooldownMs: number;
  readonly telegraphDurationMs: number;
}

export interface BossSpecialRewardSpec {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly healPercentOfMaxHp: number;
  readonly bonusXp: number;
}

export interface BossArchetypeConfigSpec {
  readonly id: BossArchetypeId;
  readonly familyArchetypeId: EnemyArchetypeId;
  readonly familyDisplayName: string;
  readonly killsRequiredToTrigger: number;
  readonly displayName: string;
  readonly titleLabel: string;
  readonly hullShape: BossHullShapeType;
  readonly radius: number;
  readonly primaryColor: number;
  readonly strokeColor: number;
  readonly coreColor: number;
  readonly accentColor: number;
  readonly furyPrimaryColor: number;
  readonly furyStrokeColor: number;
  readonly furyAuraColor: number;
  readonly barrelFillColor: number;
  readonly barrelStrokeColor: number;
  readonly barrelMuzzleColor: number;
  readonly armorPlates: number;
  readonly armorDamageReduction: number;
  readonly maxHealth: number;
  readonly moveSpeed: number;
  readonly furyMoveSpeedMultiplier: number;
  readonly furyCooldownMultiplier: number;
  readonly furyProjectileSpeedMultiplier: number;
  readonly furyThresholdRatio: number;
  readonly turnLerp: number;
  readonly idealCombatDistancePx: number;
  readonly minCombatDistancePx: number;
  readonly contactDamage: number;
  readonly contactCooldownMs: number;
  readonly xpReward: number;
  readonly radarColorHex: string;
  readonly mounts: readonly WeaponMountSpec[];
  readonly dash: BossDashConfigSpec;
  readonly specialReward: BossSpecialRewardSpec;
  readonly attacks: readonly [
    BossAttackConfigSpec,
    BossAttackConfigSpec,
    BossAttackConfigSpec,
  ];
}

export interface ActiveBossTelemetrySnapshot {
  readonly id: string;
  readonly archetypeId: BossArchetypeId;
  readonly displayName: string;
  readonly titleLabel: string;
  readonly familyArchetypeId: EnemyArchetypeId;
  readonly currentHp: number;
  readonly maxHp: number;
  readonly healthPercent: number;
  readonly isEnraged: boolean;
  readonly isDashing: boolean;
  readonly isChargingLunge: boolean;
  readonly activeAttackName: string | null;
  readonly activeAttackKind: BossAttackKind | null;
  readonly isTelegraphing: boolean;
  readonly positionX: number;
  readonly positionY: number;
  readonly radarColorHex: string;
}

export interface BossSpawnWarningSnapshot {
  readonly archetypeId: BossArchetypeId;
  readonly displayName: string;
  readonly titleLabel: string;
  readonly x: number;
  readonly y: number;
  readonly remainingMs: number;
  readonly radarColorHex: string;
}

export interface BossBannerNotificationSnapshot {
  readonly kind: 'SPAWN_WARNING' | 'BOSS_APPEARED' | 'FURY_TRIGGERED' | 'BOSS_DEFEATED';
  readonly bossName: string;
  readonly subtitle: string;
  readonly rewardText: string | null;
  readonly isEnraged: boolean;
  readonly remainingMs: number;
}

export interface BossSystemTelemetryState {
  readonly familyKillCounts: Readonly<Record<EnemyArchetypeId, number>>;
  readonly familyKillsTowardsNextBoss: Readonly<Record<EnemyArchetypeId, number>>;
  readonly killsRequiredPerBoss: number;
  readonly activeBoss: ActiveBossTelemetrySnapshot | null;
  readonly spawnWarning: BossSpawnWarningSnapshot | null;
  readonly queuedBossIds: readonly BossArchetypeId[];
  readonly queuedBossNames: readonly string[];
  readonly bossesDefeatedTotal: number;
  readonly defeatedBossCountsByArchetype: Readonly<Record<BossArchetypeId, number>>;
  readonly unlockedRewards: readonly string[];
  readonly bannerNotification: BossBannerNotificationSnapshot | null;
}

export interface SafeZoneConfigSpec {
  readonly centerX: number;
  readonly centerY: number;
  readonly radiusPx: number;
  readonly enemyRepelMarginPx: number;
  readonly enemySpawnBufferPx: number;
  readonly fillColor: number;
  readonly fillAlpha: number;
  readonly borderColor: number;
  readonly borderGlowColor: number;
  readonly pulseColor: number;
}

export type SafeZoneTransitionEvent = 'ENTERED' | 'EXITED' | null;

export interface SafeZoneTelemetryState {
  readonly centerX: number;
  readonly centerY: number;
  readonly radiusPx: number;
  readonly playerInside: boolean;
  readonly lastTransition: SafeZoneTransitionEvent;
  readonly transitionBannerRemainingMs: number;
  readonly enemyProjectilesIntercepted: number;
  readonly playerOutboundProjectilesBlocked: number;
  readonly enemyEntriesBlocked: number;
}

export type WeaponHeatStatus = 'COLD' | 'WARM' | 'CRITICAL' | 'OVERHEATED';

export interface WeaponHeatConfigSpec {
  readonly profileLabel: string;
  readonly maxTemperature: number;
  readonly heatPerShotAction: number;
  readonly coolingRatePerSecond: number;
  readonly overheatSelfDamage: number;
  readonly warmThreshold: number;
  readonly criticalThreshold: number;
  readonly devastatorHeatCost: number;
}

export interface PlayerWeaponHeatState {
  readonly temperature: number;
  readonly maxTemperature: number;
  readonly temperaturePercent: number;
  readonly status: WeaponHeatStatus;
  readonly isOverheated: boolean;
  readonly canFirePrimary: boolean;
  readonly profileLabel: string;
  readonly heatPerShotAction: number;
  readonly coolingRatePerSecond: number;
  readonly overheatSelfDamage: number;
  readonly criticalThreshold: number;
  readonly overheatCount: number;
  readonly thermalActionsRecorded: number;
  readonly lastThermalActionBarrelCount: number;
  readonly devastatorThermalActions: number;
}

/**
 * Configuración declarativa de cañones, arma y proyectil para una evolución.
 */
export interface EvolutionWeaponLoadoutSpec {
  readonly weaponId: string;
  readonly weaponName: string;
  readonly mounts: readonly WeaponMountSpec[];
  readonly projectileSpec: ProjectileConfigSpec;
}

/**
 * Definición configurable de una evolución del tanque, 100% independiente de Phaser.
 */
export interface EvolutionDefinitionSpec {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly branch: EvolutionBranch;
  readonly requiredLevel: number;
  readonly previousEvolutionId: string | null;
  readonly hull: GeometricHullSpec;
  readonly movement: MovementStatsConfig;
  readonly maxHealth: number;
  readonly weaponLoadout: EvolutionWeaponLoadoutSpec;
  readonly specialAbilities: readonly EvolutionAbilitySpec[];
  readonly graphicsAssetId: string;
}

/**
 * Registro inmutable en el historial de evoluciones de la partida.
 */
export interface EvolutionHistoryEntry {
  readonly evolutionId: string;
  readonly evolutionName: string;
  readonly branch: EvolutionBranch;
  readonly requiredLevel: number;
  readonly unlockedAtLevel: number;
  readonly selectedAtTimestampMs: number;
}

/**
 * Representa una elección pendiente de evolución cuando el jugador alcanza un nivel hito.
 */
export interface PendingEvolutionChoice {
  readonly requiredLevel: number;
  readonly isBranchSelection: boolean;
  readonly options: readonly EvolutionDefinitionSpec[];
}

/**
 * Estado completo del sistema de evoluciones del jugador.
 * Serializable y libre de dependencias de Phaser para futura sincronización con Colyseus.
 */
export interface PlayerEvolutionState {
  readonly selectedBranch: SelectableEvolutionBranch | null;
  readonly currentEvolutionId: string;
  readonly currentEvolutionName: string;
  readonly unlockedEvolutionIds: readonly string[];
  readonly history: readonly EvolutionHistoryEntry[];
  readonly pendingChoice: PendingEvolutionChoice | null;
  readonly availableEvolutionIds: readonly string[];
  readonly hasAvailableEvolution: boolean;
  readonly isPausedForEvolution: boolean;
  readonly nextEvolutionLevel: number | null;
}

/**
 * Contrato para cualquier módulo de arma que se conecte al WeaponSystem.
 */
export interface IWeaponModule {
  readonly id: string;
  readonly name: string;
  readonly mountSpec: WeaponMountSpec;
  readonly projectileSpec: ProjectileConfigSpec;
  canFire(currentTimeMs: number, fireRateMultiplier?: number): boolean;
  triggerFire(
    currentTimeMs: number,
    origin: Vector2D,
    aimAngleRad: number,
    fireRateMultiplier?: number
  ): WeaponFireResult;
  getCooldownProgress(
    currentTimeMs: number,
    fireRateMultiplier?: number
  ): number;
}

export interface WeaponFireResult {
  fired: boolean;
  slotId: string;
  muzzlePosition: Vector2D;
  directionAngleRad: number;
  recoilImpulse: number;
  projectileSpec: ProjectileConfigSpec;
}

/**
 * Resumen de valores reales activos actualmente en PlayerEntity, MovementSystem, WeaponSystem y HealthSystem.
 */
export interface ActiveTankRuntimeSpecs {
  readonly hullShape: GeometricShapeType;
  readonly hullRadius: number;
  readonly armorLayers: number;
  readonly baseMaxSpeed: number;
  readonly maxSpeed: number;
  readonly acceleration: number;
  readonly mountCount: number;
  readonly projectileDamage: number;
  readonly projectileSpeed: number;
  readonly baseWeaponCooldownMs: number;
  readonly weaponCooldownMs: number;
  readonly specialAbilities: readonly EvolutionAbilitySpec[];
}

export interface ResourceCostSpec {
  readonly modules: number;
  readonly parts: number;
}

export type SafeZoneStationKind =
  | 'REPAIR_STATION'
  | 'SKILL_MACHINE'
  | 'INVENTORY_STATION';

export type AuxiliarySkillSlotKey = 'SLOT_1' | 'SLOT_2';

export type AuxiliarySkillKind =
  | 'KINETIC_PULSE'
  | 'REGENERATIVE_FIELD'
  | 'EMP_DISCHARGE'
  | 'TEMPORAL_ARMOR'
  | 'BOSS_CRIMSON_RADIAL'
  | 'BOSS_CRIMSON_SWARM'
  | 'BOSS_SOLAR_SALVO'
  | 'BOSS_SOLAR_SUPERNOVA'
  | 'BOSS_VORTEX_LUNGE'
  | 'BOSS_VORTEX_SPIRAL'
  | 'BOSS_TITAN_QUAKE'
  | 'BOSS_TITAN_FORTRESS'
  | 'BOSS_VOID_LANCE'
  | 'BOSS_VOID_CONVERGENCE';

export type AuxiliarySlotStatus =
  | 'LOCKED'
  | 'EMPTY'
  | 'READY'
  | 'ACTIVE'
  | 'COOLDOWN';

export type AuxiliarySkillRejectionReason =
  | 'SLOT_LOCKED'
  | 'EMPTY_SLOT'
  | 'ALREADY_ACTIVE'
  | 'ON_COOLDOWN'
  | 'STATION_MODAL_OPEN'
  | 'PAUSED'
  | 'DEFEATED';

export interface AuxiliarySkillBranchScalingSpec {
  readonly speedMultiplierByBranch?: Readonly<Record<EvolutionBranch, number>>;
  readonly totalHealFractionByBranch?: Readonly<Record<EvolutionBranch, number>>;
  readonly empDamageByBranch?: Readonly<Record<EvolutionBranch, number>>;
  readonly empRadiusPxByBranch?: Readonly<Record<EvolutionBranch, number>>;
  readonly empPushForceByBranch?: Readonly<Record<EvolutionBranch, number>>;
  readonly damageReductionByBranch?: Readonly<Record<EvolutionBranch, number>>;
}

export interface AuxiliarySkillCatalogItemSpec {
  readonly id: string;
  readonly kind: AuxiliarySkillKind;
  readonly name: string;
  readonly iconSymbol: string;
  readonly categoryLabel: string;
  readonly description: string;
  readonly cost: ResourceCostSpec;
  readonly requiredLevel: number;
  readonly durationMs: number;
  readonly cooldownMs: number;
  readonly accentColorHex: string;
  readonly branchScaling: AuxiliarySkillBranchScalingSpec;
  readonly isBossUnique?: boolean;
  readonly sourceBossId?: BossArchetypeId;
  readonly sourceBossName?: string;
}

export interface BossSkillDropNotificationSnapshot {
  readonly id: string;
  readonly bossId: BossArchetypeId;
  readonly bossName: string;
  readonly skillId: string;
  readonly skillName: string;
  readonly iconSymbol: string;
  readonly accentColorHex: string;
  readonly remainingMs: number;
}

export interface AuxiliarySlotTelemetryState {
  readonly slotKey: AuxiliarySkillSlotKey;
  readonly keyLabel: '1' | '2';
  readonly isUnlocked: boolean;
  readonly skillId: string | null;
  readonly skillKind: AuxiliarySkillKind | null;
  readonly skillName: string;
  readonly iconSymbol: string;
  readonly accentColorHex: string;
  readonly status: AuxiliarySlotStatus;
  readonly durationMs: number;
  readonly activeRemainingMs: number;
  readonly activeProgressPercent: number;
  readonly cooldownMs: number;
  readonly cooldownRemainingMs: number;
  readonly cooldownProgressPercent: number;
  readonly activationsCount: number;
}

export interface SafeZoneStationPlacementSpec {
  readonly kind: SafeZoneStationKind;
  readonly displayName: string;
  readonly subtitle: string;
  readonly x: number;
  readonly y: number;
  readonly structureRadiusPx: number;
  readonly interactionRadiusPx: number;
  readonly primaryColor: number;
  readonly strokeColor: number;
  readonly accentColor: number;
  readonly glowColor: number;
}

export interface RepairStationOptionsConfigSpec {
  readonly partialHealPercentOfMaxHp: number;
  readonly partialRepairCost: ResourceCostSpec;
  readonly fullRepairCost: ResourceCostSpec;
}

export interface ResourceGainNotificationSnapshot {
  readonly id: string;
  readonly sourceLabel: string;
  readonly modulesAdded: number;
  readonly partsAdded: number;
  readonly remainingMs: number;
}

export type RepairRejectionReason =
  | 'FULL_HEALTH'
  | 'INSUFFICIENT_RESOURCES'
  | 'NOT_NEAR_STATION'
  | 'DEFEATED'
  | 'PAUSED';

export type SkillPurchaseRejectionReason =
  | 'ALREADY_PURCHASED'
  | 'INSUFFICIENT_RESOURCES'
  | 'LEVEL_TOO_LOW'
  | 'NOT_NEAR_STATION'
  | 'INVALID_SKILL'
  | 'DEFEATED'
  | 'PAUSED';

export interface PlayerEconomyTelemetryState {
  readonly modules: number;
  readonly parts: number;
  readonly totalModulesEarned: number;
  readonly totalPartsEarned: number;
  readonly totalModulesSpent: number;
  readonly totalPartsSpent: number;
  readonly recentNotifications: readonly ResourceGainNotificationSnapshot[];
  readonly nearbyStation: SafeZoneStationKind | null;
  readonly nearbyStationName: string | null;
  readonly activeStationModal: SafeZoneStationKind | null;
  readonly repairStationPosition: Vector2D;
  readonly skillMachinePosition: Vector2D;
  readonly inventoryStationPosition: Vector2D;
  readonly stationInteractionRadiusPx: number;
  readonly partialRepairHealAmount: number;
  readonly partialRepairCost: ResourceCostSpec;
  readonly fullRepairHealAmount: number;
  readonly fullRepairCost: ResourceCostSpec;
  readonly canAffordPartialRepair: boolean;
  readonly canAffordFullRepair: boolean;
  readonly repairsPerformedCount: number;
  readonly totalHpRepaired: number;
  readonly purchasedSkillIds: readonly string[];
  readonly collectedBossSkillIds: readonly string[];
  readonly lastBossSkillDropNotification: BossSkillDropNotificationSnapshot | null;
  readonly isSlot2Unlocked: boolean;
  readonly equippedSlots: Readonly<Record<AuxiliarySkillSlotKey, string | null>>;
  readonly slotStates: Readonly<
    Record<AuxiliarySkillSlotKey, AuxiliarySlotTelemetryState>
  >;
  readonly activeAuxiliarySpeedMultiplier: number;
  readonly activeTemporalDamageReductionPercent: number;
  readonly lastStationFeedback: {
    readonly kind: 'SUCCESS' | 'ERROR';
    readonly message: string;
  } | null;
  readonly lastAuxiliaryActivationFeedback: {
    readonly slotKey: AuxiliarySkillSlotKey;
    readonly accepted: boolean;
    readonly rejectionReason: AuxiliarySkillRejectionReason | null;
    readonly message: string;
  } | null;
}

/**
 * Telemetría ligera enviada desde ArenaScene a la interfaz React para inspección y HUD.
 */
export interface ArenaTelemetryState {
  positionX: number;
  positionY: number;
  velocityX: number;
  velocityY: number;
  speed: number;
  aimAngleDeg: number;
  worldWidth: number;
  worldHeight: number;
  activeWeaponName: string;
  weaponReady: boolean;
  shotsTriggered: number;
  activeProjectiles: number;
  enemyProjectilesActive: number;
  activePolygons: number;
  outerRegionPolygons: number;
  polygonsDestroyed: number;
  activeEnemies: number;
  enemiesDefeated: number;
  enemiesAlerted: number;
  enemyCountsByArchetype: Readonly<Record<EnemyArchetypeId, number>>;
  enemyRadarPoints: readonly EnemyRadarPoint[];
  safeZone: SafeZoneTelemetryState;
  boss: BossSystemTelemetryState;
  economy: PlayerEconomyTelemetryState;
  currentHp: number;
  maxHp: number;
  healthPercent: number;
  isDefeated: boolean;
  lastDamageTaken: number;
  lastDamageSourceName: string | null;
  level: number;
  currentLevelXp: number;
  xpRequiredForNextLevel: number;
  xpRemainingForNextLevel: number;
  totalXpAccumulated: number;
  levelProgressPercent: number;
  evolution: PlayerEvolutionState;
  ability: PlayerAbilityState;
  parry: PlayerParryState;
  weaponHeat: PlayerWeaponHeatState;
  runtimeSpecs: ActiveTankRuntimeSpecs;
  cameraZoom: number;
  cameraDefaultZoom: number;
  cameraWithinArenaBounds: boolean;
  inputDevice: GamepadTelemetryState;
}
