import {
  INITIAL_PVP_UPGRADE_TIERS,
  PVP_AIM_TURN_LERP,
  PVP_AMMO_CONFIGS,
  PVP_ARENA_COVER_BLOCKS,
  PVP_ARENA_HEIGHT,
  PVP_ARENA_WIDTH,
  PVP_COMBAT_CONFIG,
  PVP_ECONOMY_CONFIG,
  PVP_KILL_PAUSE_DURATION_MS,
  PVP_LASER_PARRY_CONFIG,
  PVP_MATCH_DURATION_MS,
  PVP_PLAYER_RADIUS,
  PVP_PREMATCH_COUNTDOWN_MS,
  PVP_PRIMARY_SPAWN_POINTS,
  PVP_SAFE_ZONES,
  PVP_SHOP_ITEMS_BY_ID,
  PVP_SPAWN_SHIELD_MS,
  PVP_STICKY_DETONATION_MS,
  PVP_TARGET_KILLS,
  computePvpShipDerivedStats,
  isPointInPvpSafeZone,
  type PvpActionHintMessage,
  type PvpAmmoType,
  type PvpClientInputMessage,
  type PvpCombatEventPayload,
  type PvpDerivedShipStats,
  type PvpPhase,
  type PvpShopItemId,
  type PvpShopPurchaseResult,
  type PvpTankAbilityKind,
  type PvpTankId,
  type PvpUpgradeTiers,
} from '../config/PvpConfig';
import {
  resolveValidatedLoadoutBonuses,
  type ValidatedCosmeticLoadoutBonuses,
} from '../config/CosmeticsAndRankingConfig';
import { clamp, clampCircleWithinRect, normalizeVector } from '../math/GeometryMath';
import {
  normalizeAngleRad,
  shortestAngleDeltaRad,
  stepTankMovement,
} from '../math/PlayerPhysicsMath';
import {
  checkProjectileAgainstSpaceBlocks,
  resolveEntityAgainstSpaceBlocks,
  type SpaceBlockObstacle,
} from '../math/SolidBlockPhysics';
import { resolveCircleAgainstSolidCircle } from '../math/StationCollisionMath';
import {
  getMeteoriteMaxHp,
  METEORITE_CONTACT_COOLDOWN_MS,
  METEORITE_CONTACT_KNOCKBACK_IMPULSE,
  METEORITE_PLAYER_OBSTACLE_SHARE,
  METEORITE_SPAWN_LIMITS,
  METEORITE_TIER_STATS,
  pickMeteoriteVariant,
  pickRandomMeteoriteTier,
  rollMeteoriteLoot,
  type MeteoriteColor,
  type MeteoriteTier,
} from '../config/MeteoriteConfig';

export interface PvpEngineAmmoReserves {
  RICOCHET: number;
  AREA: number;
  STICKY: number;
}

export interface PvpEngineShip {
  sessionId: string;
  accountId: string;
  isAuthenticated: boolean;
  name: string;
  slotIndex: 0 | 1;
  connected: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hullRotation: number;
  aimAngle: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  timeSinceLastDamageMs: number;
  alive: boolean;
  inSafeZone: boolean;
  respawnRemainingMs: number;
  spawnShieldRemainingMs: number;
  dashCooldownRemainingMs: number;
  dashBurstRemainingMs: number;
  dashDirX: number;
  dashDirY: number;
  laserCooldownRemainingMs: number;
  laserActiveRemainingMs: number;
  parryWindowRemainingMs: number;
  laserAimAngle: number;
  laserMeleeHitApplied: boolean;
  /** Habilidad especial de tanque activable con [ESPACIO]. */
  abilityKind: PvpTankAbilityKind;
  abilityActiveRemainingMs: number;
  abilityCooldownRemainingMs: number;
  abilityShieldHp: number;
  abilityShieldMaxHp: number;
  kineticBurstRemainingMs: number;
  kineticBurstDirX: number;
  kineticBurstDirY: number;
  kineticHitApplied: boolean;
  kills: number;
  deaths: number;
  parriesCount: number;
  lastProcessedInputSeq: number;
  /** Créditos temporales exclusivos de esta partida (nunca Estelas). */
  credits: number;
  /** Tanque activo en el combate actual. */
  activeTankId: PvpTankId;
  /** Tanque pendiente a aplicar al terminar la pausa de 7 s. */
  pendingTankId: PvpTankId;
  ownedTanks: Set<PvpTankId>;
  /** Niveles activos en el combate actual. */
  activeUpgrades: PvpUpgradeTiers;
  /** Niveles comprados durante la pausa, aplicados al reanudar combate. */
  pendingUpgrades: {
    hull: number;
    mobility: number;
    damage: number;
    fireRate: number;
    shield: number;
    parry: number;
    laser: number;
    cooldown: number;
    shieldEff: number;
  };
  derived: PvpDerivedShipStats;
  cosmeticLoadout: ValidatedCosmeticLoadoutBonuses;
  selectedAmmo: PvpAmmoType;
  ammoReserves: PvpEngineAmmoReserves;
  /** True cuando el jugador presionó LISTO en la tienda táctica (ROUND_PAUSE). */
  pauseReady: boolean;
}

export interface PvpEngineProjectile {
  id: string;
  ownerSessionId: string;
  slotIndex: 0 | 1;
  ammoType: PvpAmmoType;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  damage: number;
  remainingLifetimeMs: number;
  bouncesRemaining: number;
  deflected: boolean;
  isDevastator: boolean;
  blastRadius: number;
  stuck: boolean;
  stuckToSessionId: string;
  stuckOffsetX: number;
  stuckOffsetY: number;
  stickyTimerMs: number;
}

export interface PvpEngineMeteorite {
  id: string;
  variantKey: string;
  tier: MeteoriteTier;
  color: MeteoriteColor;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rotation: number;
  rotSpeed: number;
  radius: number;
  hp: number;
  maxHp: number;
}

export interface PvpEngineInputState {
  seq: number;
  moveX: number;
  moveY: number;
  aimAngle: number;
  firing: boolean;
  fireCooldownMs: number;
  forfeited: boolean;
  timeSinceLastInputMs: number;
  staleInputsDiscarded: number;
  inputTimeoutStops: number;
}

export interface PvpEngineTelemetry {
  readonly shotsFiredBySession: Readonly<Record<string, number>>;
  readonly hitsLandedBySession: Readonly<Record<string, number>>;
  readonly dashesBySession: Readonly<Record<string, number>>;
  readonly abilitiesBySession: Readonly<Record<string, number>>;
  readonly laserSwingsBySession: Readonly<Record<string, number>>;
  readonly parriesBySession: Readonly<Record<string, number>>;
  readonly bouncesCount: number;
  readonly areaExplosionsCount: number;
  readonly stickyAttachmentsCount: number;
  readonly stickyDetonationsCount: number;
  readonly blockCollisionsBlocked: number;
  readonly projectileBlockHits: number;
  readonly staleInputsDiscarded: number;
  readonly inputTimeoutStops: number;
}

export interface PvpMatchEngineCallbacks {
  readonly onCombatEvent?: (event: PvpCombatEventPayload) => void;
  readonly onMatchEnd?: (
    reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT'
  ) => void;
  /**
   * Si > 0, detiene automáticamente el movimiento/disparo residual de un jugador
   * tras pasar tantos ms sin recibir entradas válidas (protección anti-atasco en PVP Online).
   */
  readonly inputTimeoutMs?: number;
}

/**
 * Motor determinista compartido para PVP 1 vs 1 (ONLINE autoritativo y CONTRA CPU local).
 *
 * Garantiza paridad absoluta en:
 *  - Victoria inmediata a 10 eliminaciones o al expirar 02:30.
 *  - Láser cuerpo a cuerpo + Parry con ventana precisa y desvío real de proyectiles.
 *  - 4 tipos de munición: Normal, Rebote, Daño de Área y Pegadiza (detonación exacta a 1.0 s).
 *  - Pausa sincronizada de 7 s tras cada eliminación en zonas seguras opuestas con tienda táctica.
 *  - Economía temporal independiente de créditos (nunca Estelas) con aplicación de mejoras al reanudar.
 *  - Física sólida sin modificaciones a `SolidBlockPhysics.ts`.
 */
export class PvpMatchEngine {
  public matchId: string;
  public phase: PvpPhase = 'MATCHMAKING';
  public roundNumber = 1;
  public matchDurationMs: number = PVP_MATCH_DURATION_MS;
  public remainingTimeMs: number = PVP_MATCH_DURATION_MS;
  public countdownRemainingMs: number = PVP_PREMATCH_COUNTDOWN_MS;
  public pauseRemainingMs = 0;
  public lastEliminatedSessionId = '';
  public lastKillerSessionId = '';

  public readonly ships = new Map<string, PvpEngineShip>();
  public readonly inputs = new Map<string, PvpEngineInputState>();
  public readonly projectiles = new Map<string, PvpEngineProjectile>();
  public readonly meteorites = new Map<string, PvpEngineMeteorite>();

  private readonly onCombatEvent: (event: PvpCombatEventPayload) => void;
  private readonly onMatchEnd: (
    reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT'
  ) => void;
  private readonly inputTimeoutMs: number;

  private projectileCounter = 0;
  private meteoriteCounter = 0;
  private meteoriteRespawnAccMs = 0;
  private elapsedInGameMs = 0;
  private readonly meteoriteContactCooldownUntil = new Map<string, number>();
  private ended = false;

  // Telemetría interna para diagnósticos y pruebas automatizadas
  private readonly shotsFiredBySession: Record<string, number> = {};
  private readonly hitsLandedBySession: Record<string, number> = {};
  private readonly dashesBySession: Record<string, number> = {};
  private readonly abilitiesBySession: Record<string, number> = {};
  private readonly laserSwingsBySession: Record<string, number> = {};
  private readonly parriesBySession: Record<string, number> = {};
  private bouncesCount = 0;
  private areaExplosionsCount = 0;
  private stickyAttachmentsCount = 0;
  private stickyDetonationsCount = 0;
  private blockCollisionsBlocked = 0;
  private projectileBlockHits = 0;

  // Buffers reutilizables para eliminar asignaciones por tick (cero jitter GC)
  private readonly shipsScratch: PvpEngineShip[] = [];
  private readonly toRemoveScratch: string[] = [];
  private readonly meteorObstaclesScratch: SpaceBlockObstacle[] = [];
  private readonly singleTargetObstacle: Array<{
    id: string;
    x: number;
    y: number;
    radius: number;
  }> = [{ id: '', x: 0, y: 0, radius: PVP_PLAYER_RADIUS }];
  private readonly effectiveMovementScratch = {
    maxSpeed: 0,
    acceleration: 0,
    drag: 0,
    hullTurnLerp: 0,
  };

  constructor(matchId: string, callbacks: PvpMatchEngineCallbacks = {}) {
    this.matchId = matchId;
    this.onCombatEvent = callbacks.onCombatEvent ?? (() => {});
    this.onMatchEnd = callbacks.onMatchEnd ?? (() => {});
    this.inputTimeoutMs =
      typeof callbacks.inputTimeoutMs === 'number' &&
      Number.isFinite(callbacks.inputTimeoutMs) &&
      callbacks.inputTimeoutMs > 0
        ? callbacks.inputTimeoutMs
        : 0;
  }

  public addParticipant(options: {
    sessionId: string;
    name: string;
    slotIndex: 0 | 1;
    accountId?: string;
    isAuthenticated?: boolean;
    skinId?: string | null;
    trailId?: string | null;
    unlockedSkinIds?: readonly string[];
    unlockedLaserTrailIds?: readonly string[];
  }): PvpEngineShip {
    const spawn = PVP_PRIMARY_SPAWN_POINTS[options.slotIndex];
    const cosmeticLoadout = resolveValidatedLoadoutBonuses({
      skinId: options.skinId,
      trailId: options.trailId,
      unlockedSkinIds: options.unlockedSkinIds,
      unlockedLaserTrailIds: options.unlockedLaserTrailIds,
    });
    const derived = this.applyCosmeticLoadoutToDerived(
      computePvpShipDerivedStats('STANDARD', INITIAL_PVP_UPGRADE_TIERS),
      cosmeticLoadout
    );

    const ship: PvpEngineShip = {
      sessionId: options.sessionId,
      accountId: options.accountId ?? '',
      isAuthenticated: Boolean(options.isAuthenticated),
      name: options.name,
      slotIndex: options.slotIndex,
      connected: true,
      x: spawn.x,
      y: spawn.y,
      vx: 0,
      vy: 0,
      hullRotation: spawn.angle,
      aimAngle: spawn.angle,
      hp: derived.maxHp,
      maxHp: derived.maxHp,
      shield: derived.maxShield,
      maxShield: derived.maxShield,
      timeSinceLastDamageMs: derived.shieldRegenDelayMs,
      alive: true,
      inSafeZone: false,
      respawnRemainingMs: 0,
      spawnShieldRemainingMs: PVP_SPAWN_SHIELD_MS,
      dashCooldownRemainingMs: 0,
      dashBurstRemainingMs: 0,
      dashDirX: Math.cos(spawn.angle),
      dashDirY: Math.sin(spawn.angle),
      laserCooldownRemainingMs: 0,
      laserActiveRemainingMs: 0,
      parryWindowRemainingMs: 0,
      laserAimAngle: spawn.angle,
      laserMeleeHitApplied: false,
      abilityKind: derived.abilitySpec.kind,
      abilityActiveRemainingMs: 0,
      abilityCooldownRemainingMs: 0,
      abilityShieldHp: 0,
      abilityShieldMaxHp: 0,
      kineticBurstRemainingMs: 0,
      kineticBurstDirX: Math.cos(spawn.angle),
      kineticBurstDirY: Math.sin(spawn.angle),
      kineticHitApplied: false,
      kills: 0,
      deaths: 0,
      parriesCount: 0,
      lastProcessedInputSeq: 0,
      credits: PVP_ECONOMY_CONFIG.startingCredits,
      activeTankId: 'STANDARD',
      pendingTankId: 'STANDARD',
      ownedTanks: new Set<PvpTankId>(['STANDARD']),
      activeUpgrades: { ...INITIAL_PVP_UPGRADE_TIERS },
      pendingUpgrades: { ...INITIAL_PVP_UPGRADE_TIERS },
      derived,
      cosmeticLoadout,
      selectedAmmo: 'NORMAL',
      ammoReserves: {
        RICOCHET: 0,
        AREA: 0,
        STICKY: 0,
      },
      pauseReady: false,
    };

    this.ships.set(ship.sessionId, ship);
    this.inputs.set(ship.sessionId, {
      seq: 0,
      moveX: 0,
      moveY: 0,
      aimAngle: spawn.angle,
      firing: false,
      fireCooldownMs: 0,
      forfeited: false,
      timeSinceLastInputMs: 0,
      staleInputsDiscarded: 0,
      inputTimeoutStops: 0,
    });

    return ship;
  }

  public removeParticipant(sessionId: string): void {
    this.ships.delete(sessionId);
    this.inputs.delete(sessionId);
  }

  /**
   * Aplica de forma autoritativa el snapshot definitivo validado por el servidor
   * al cerrarse el lobby de preparación de 15 s (antes de iniciar el combate).
   */
  public applyValidatedPrepLoadout(
    sessionId: string,
    options: {
      readonly tankId: PvpTankId;
      readonly skinId: string;
      readonly trailId: string;
      readonly unlockedSkinIds: readonly string[];
      readonly unlockedLaserTrailIds: readonly string[];
    }
  ): boolean {
    const ship = this.ships.get(sessionId);
    if (!ship) return false;
    const cosmeticLoadout = resolveValidatedLoadoutBonuses({
      skinId: options.skinId,
      trailId: options.trailId,
      unlockedSkinIds: options.unlockedSkinIds,
      unlockedLaserTrailIds: options.unlockedLaserTrailIds,
    });
    const safeTankId: PvpTankId =
      options.tankId === 'STANDARD' ? 'STANDARD' : 'STANDARD';
    ship.activeTankId = safeTankId;
    ship.pendingTankId = safeTankId;
    ship.ownedTanks = new Set<PvpTankId>([safeTankId]);
    ship.cosmeticLoadout = cosmeticLoadout;
    ship.derived = this.applyCosmeticLoadoutToDerived(
      computePvpShipDerivedStats(safeTankId, INITIAL_PVP_UPGRADE_TIERS),
      cosmeticLoadout
    );
    ship.maxHp = ship.derived.maxHp;
    ship.hp = ship.derived.maxHp;
    ship.maxShield = ship.derived.maxShield;
    ship.shield = ship.derived.maxShield;
    ship.abilityKind = ship.derived.abilitySpec.kind;
    return true;
  }

  public startCountdown(skipCountdown = false): void {
    this.ended = false;
    this.roundNumber = 1;
    this.remainingTimeMs = PVP_MATCH_DURATION_MS;
    this.pauseRemainingMs = 0;
    this.lastEliminatedSessionId = '';
    this.lastKillerSessionId = '';
    this.projectiles.clear();
    this.spawnInitialMeteorites();

    this.ships.forEach((ship) => {
      this.commitPendingUpgradesForShip(ship);
      const spawn = PVP_PRIMARY_SPAWN_POINTS[ship.slotIndex];
      ship.x = spawn.x;
      ship.y = spawn.y;
      ship.vx = 0;
      ship.vy = 0;
      ship.hullRotation = spawn.angle;
      ship.aimAngle = spawn.angle;
      ship.pauseReady = false;
      ship.hp = ship.derived.maxHp;
      ship.maxHp = ship.derived.maxHp;
      ship.shield = ship.derived.maxShield;
      ship.maxShield = ship.derived.maxShield;
      ship.timeSinceLastDamageMs = ship.derived.shieldRegenDelayMs;
      ship.alive = true;
      ship.inSafeZone = false;
      ship.respawnRemainingMs = 0;
      ship.spawnShieldRemainingMs = PVP_SPAWN_SHIELD_MS;
      ship.dashCooldownRemainingMs = 0;
      ship.dashBurstRemainingMs = 0;
      ship.laserCooldownRemainingMs = 0;
      ship.laserActiveRemainingMs = 0;
      ship.parryWindowRemainingMs = 0;
      ship.laserMeleeHitApplied = false;
      ship.abilityKind = ship.derived.abilitySpec.kind;
      ship.abilityActiveRemainingMs = 0;
      ship.abilityCooldownRemainingMs = 0;
      ship.abilityShieldHp = 0;
      ship.abilityShieldMaxHp = 0;
      ship.kineticBurstRemainingMs = 0;
      ship.kineticHitApplied = false;
      ship.kills = 0;
      ship.deaths = 0;
      ship.parriesCount = 0;
      ship.credits = PVP_ECONOMY_CONFIG.startingCredits;
    });

    if (skipCountdown) {
      this.phase = 'IN_GAME';
      this.countdownRemainingMs = 0;
    } else {
      this.phase = 'COUNTDOWN';
      this.countdownRemainingMs = PVP_PREMATCH_COUNTDOWN_MS;
    }
  }

  public resetToMatchmaking(): void {
    this.ended = false;
    this.phase = 'MATCHMAKING';
    this.roundNumber = 1;
    this.remainingTimeMs = PVP_MATCH_DURATION_MS;
    this.countdownRemainingMs = PVP_PREMATCH_COUNTDOWN_MS;
    this.pauseRemainingMs = 0;
    this.elapsedInGameMs = 0;
    this.lastEliminatedSessionId = '';
    this.lastKillerSessionId = '';
    this.projectiles.clear();
    this.meteorites.clear();
    this.meteoriteContactCooldownUntil.clear();
    this.meteoriteRespawnAccMs = 0;

    this.ships.forEach((ship) => {
      const spawn = PVP_PRIMARY_SPAWN_POINTS[ship.slotIndex];
      ship.x = spawn.x;
      ship.y = spawn.y;
      ship.vx = 0;
      ship.vy = 0;
      ship.hullRotation = spawn.angle;
      ship.aimAngle = spawn.angle;
      ship.hp = ship.derived.maxHp;
      ship.maxHp = ship.derived.maxHp;
      ship.shield = ship.derived.maxShield;
      ship.maxShield = ship.derived.maxShield;
      ship.timeSinceLastDamageMs = ship.derived.shieldRegenDelayMs;
      ship.alive = true;
      ship.inSafeZone = false;
      ship.respawnRemainingMs = 0;
      ship.spawnShieldRemainingMs = PVP_SPAWN_SHIELD_MS;
      ship.dashCooldownRemainingMs = 0;
      ship.dashBurstRemainingMs = 0;
      ship.laserCooldownRemainingMs = 0;
      ship.laserActiveRemainingMs = 0;
      ship.parryWindowRemainingMs = 0;
      ship.laserMeleeHitApplied = false;
      ship.abilityActiveRemainingMs = 0;
      ship.abilityCooldownRemainingMs = 0;
      ship.abilityShieldHp = 0;
      ship.abilityShieldMaxHp = 0;
      ship.kineticBurstRemainingMs = 0;
      ship.kineticHitApplied = false;
      ship.kills = 0;
      ship.deaths = 0;
      ship.parriesCount = 0;
      ship.credits = PVP_ECONOMY_CONFIG.startingCredits;
      ship.pauseReady = false;
      this.clearParticipantInput(ship.sessionId);
    });
  }

  public setParticipantInput(
    sessionId: string,
    input: PvpClientInputMessage
  ): boolean {
    if (this.phase === 'PREPARING' || this.phase === 'MATCHMAKING') {
      return false;
    }
    const runtime = this.inputs.get(sessionId);
    if (!runtime) return false;
    const incomingSeq = Number.isFinite(input.seq)
      ? Math.max(0, Math.floor(input.seq))
      : 0;
    // Rechazar estrictamente paquetes desordenados, duplicados o sin secuencia
    // una vez que el cliente comenzó a enviar entradas secuenciadas.
    if (runtime.seq > 0 && incomingSeq <= runtime.seq) {
      runtime.staleInputsDiscarded += 1;
      return false;
    }
    if (incomingSeq > 0) {
      runtime.seq = incomingSeq;
    }
    const rawMoveX = Number.isFinite(input.moveX) ? clamp(input.moveX, -1, 1) : 0;
    const rawMoveY = Number.isFinite(input.moveY) ? clamp(input.moveY, -1, 1) : 0;
    runtime.moveX = Math.abs(rawMoveX) < 0.05 ? 0 : rawMoveX;
    runtime.moveY = Math.abs(rawMoveY) < 0.05 ? 0 : rawMoveY;
    runtime.aimAngle = Number.isFinite(input.aimAngle)
      ? normalizeAngleRad(input.aimAngle)
      : runtime.aimAngle;
    runtime.firing = input.firing === true;
    runtime.timeSinceLastInputMs = 0;
    return true;
  }

  /**
   * Detiene inmediatamente movimiento y disparo residual de un jugador (desconexión,
   * reconexión o cambio de fase) sin retroceder `seq`, de modo que paquetes viejos
   * todavía en tránsito sigan siendo rechazados.
   */
  public clearParticipantInput(sessionId: string): void {
    const runtime = this.inputs.get(sessionId);
    if (!runtime) return;
    runtime.moveX = 0;
    runtime.moveY = 0;
    runtime.firing = false;
    runtime.timeSinceLastInputMs = 0;
  }

  public getInputDiagnostics(sessionId?: string): {
    readonly staleInputsDiscarded: number;
    readonly inputTimeoutStops: number;
  } {
    if (sessionId) {
      const rt = this.inputs.get(sessionId);
      return {
        staleInputsDiscarded: rt?.staleInputsDiscarded ?? 0,
        inputTimeoutStops: rt?.inputTimeoutStops ?? 0,
      };
    }
    let staleInputsDiscarded = 0;
    let inputTimeoutStops = 0;
    this.inputs.forEach((rt) => {
      staleInputsDiscarded += rt.staleInputsDiscarded;
      inputTimeoutStops += rt.inputTimeoutStops;
    });
    return { staleInputsDiscarded, inputTimeoutStops };
  }

  public selectAmmo(sessionId: string, ammoType: PvpAmmoType): boolean {
    const ship = this.ships.get(sessionId);
    if (!ship) return false;
    if (ammoType === 'NORMAL') {
      ship.selectedAmmo = 'NORMAL';
      return true;
    }
    if (ship.ammoReserves[ammoType] <= 0) {
      return false;
    }
    ship.selectedAmmo = ammoType;
    return true;
  }

  public requestDash(
    sessionId: string,
    hint?: PvpActionHintMessage
  ): boolean {
    if (this.phase !== 'IN_GAME') return false;
    const ship = this.ships.get(sessionId);
    const runtime = this.inputs.get(sessionId);
    if (!ship || !runtime || !ship.alive || ship.inSafeZone) return false;
    if (ship.dashCooldownRemainingMs > 0) return false;

    if (
      hint &&
      typeof hint.seq === 'number' &&
      Number.isFinite(hint.seq) &&
      runtime.seq > 0 &&
      Math.floor(hint.seq) < runtime.seq
    ) {
      runtime.staleInputsDiscarded += 1;
      return false;
    }

    const hintMoveX =
      hint && typeof hint.moveX === 'number' && Number.isFinite(hint.moveX)
        ? clamp(hint.moveX, -1, 1)
        : runtime.moveX;
    const hintMoveY =
      hint && typeof hint.moveY === 'number' && Number.isFinite(hint.moveY)
        ? clamp(hint.moveY, -1, 1)
        : runtime.moveY;
    const hintAim =
      hint && typeof hint.aimAngle === 'number' && Number.isFinite(hint.aimAngle)
        ? normalizeAngleRad(hint.aimAngle)
        : ship.aimAngle;

    const hasMove = Math.hypot(hintMoveX, hintMoveY) > 0.1;
    const dirX = hasMove ? hintMoveX : Math.cos(hintAim);
    const dirY = hasMove ? hintMoveY : Math.sin(hintAim);
    const mag = Math.hypot(dirX, dirY) || 1;
    const nx = dirX / mag;
    const ny = dirY / mag;

    ship.dashDirX = nx;
    ship.dashDirY = ny;
    ship.dashBurstRemainingMs = PVP_COMBAT_CONFIG.dashBurstDurationMs;
    ship.vx = nx * PVP_COMBAT_CONFIG.dashImpulseSpeed;
    ship.vy = ny * PVP_COMBAT_CONFIG.dashImpulseSpeed;
    ship.dashCooldownRemainingMs = ship.derived.dashCooldownMs;

    this.dashesBySession[sessionId] = (this.dashesBySession[sessionId] ?? 0) + 1;

    this.onCombatEvent({
      kind: 'DASH',
      x: ship.x,
      y: ship.y,
      actorSessionId: sessionId,
      angle: Math.atan2(ny, nx),
    });
    return true;
  }

  /**
   * Activa la habilidad especial del tanque equipado con [ESPACIO]:
   *  - STANDARD -> Impulso Cinético (KINETIC_IMPULSE)
   *  - VANGUARD -> Cañón Devastador (DEVASTATOR_CANNON)
   *  - STRIKER  -> Sobrecarga Cinética (KINETIC_OVERDRIVE)
   *  - AEGIS    -> Escudo de Energía (ENERGY_SHIELD)
   */
  public requestAbility(
    sessionId: string,
    hint?: PvpActionHintMessage
  ): boolean {
    if (this.phase !== 'IN_GAME') return false;
    const ship = this.ships.get(sessionId);
    const runtime = this.inputs.get(sessionId);
    if (!ship || !runtime || !ship.alive || ship.inSafeZone) return false;
    if (ship.abilityActiveRemainingMs > 0 || ship.abilityCooldownRemainingMs > 0) {
      return false;
    }

    // Rechazar paquetes ABILITY atrasados (seq < runtime.seq) para evitar impulsos involuntarios tras detenerse
    if (
      hint &&
      typeof hint.seq === 'number' &&
      Number.isFinite(hint.seq) &&
      runtime.seq > 0 &&
      Math.floor(hint.seq) < runtime.seq
    ) {
      runtime.staleInputsDiscarded += 1;
      return false;
    }

    let impulseMoveX = runtime.moveX;
    let impulseMoveY = runtime.moveY;
    if (hint) {
      if (typeof hint.aimAngle === 'number' && Number.isFinite(hint.aimAngle)) {
        const normalizedAim = normalizeAngleRad(hint.aimAngle);
        runtime.aimAngle = normalizedAim;
        ship.aimAngle = normalizedAim;
      }
      if (typeof hint.moveX === 'number' && Number.isFinite(hint.moveX)) {
        impulseMoveX = clamp(hint.moveX, -1, 1);
      }
      if (typeof hint.moveY === 'number' && Number.isFinite(hint.moveY)) {
        impulseMoveY = clamp(hint.moveY, -1, 1);
      }
    }

    const spec = ship.derived.abilitySpec;
    ship.abilityKind = spec.kind;
    ship.abilityActiveRemainingMs = spec.durationMs;
    ship.abilityShieldHp = 0;
    ship.abilityShieldMaxHp = 0;
    ship.kineticBurstRemainingMs = 0;
    ship.kineticHitApplied = false;

    if (spec.kind === 'KINETIC_IMPULSE') {
      const hasMove = Math.hypot(impulseMoveX, impulseMoveY) > 0.1;
      const dirX = hasMove ? impulseMoveX : Math.cos(ship.aimAngle);
      const dirY = hasMove ? impulseMoveY : Math.sin(ship.aimAngle);
      const mag = Math.hypot(dirX, dirY) || 1;
      const nx = dirX / mag;
      const ny = dirY / mag;
      const burstSpeed = spec.impulseSpeedPxPerSec ?? 650;
      ship.kineticBurstDirX = nx;
      ship.kineticBurstDirY = ny;
      ship.kineticBurstRemainingMs = spec.impulseBurstMs ?? 260;
      ship.vx = nx * burstSpeed;
      ship.vy = ny * burstSpeed;
    } else if (spec.kind === 'ENERGY_SHIELD') {
      const cap = spec.shieldCapacity ?? 80;
      ship.abilityShieldHp = cap;
      ship.abilityShieldMaxHp = cap;
    }

    this.abilitiesBySession[sessionId] =
      (this.abilitiesBySession[sessionId] ?? 0) + 1;

    this.onCombatEvent({
      kind: 'ABILITY_ACTIVATE',
      x: ship.x,
      y: ship.y,
      actorSessionId: sessionId,
      angle: ship.aimAngle,
      abilityKind: spec.kind,
    });

    if (spec.kind === 'KINETIC_IMPULSE') {
      this.processKineticImpulseCollision(ship);
    }

    return true;
  }

  /**
   * Activa el Láser de Combate Cuerpo a Cuerpo + Ventana de Parry de precisión.
   */
  public requestLaser(
    sessionId: string,
    hint?: PvpActionHintMessage
  ): boolean {
    if (this.phase !== 'IN_GAME') return false;
    const ship = this.ships.get(sessionId);
    if (!ship || !ship.alive || ship.inSafeZone) return false;
    if (ship.laserCooldownRemainingMs > 0) return false;

    const runtime = this.inputs.get(sessionId);
    const hintIsFresh =
      !hint ||
      !runtime ||
      hint.seq === undefined ||
      !Number.isFinite(hint.seq) ||
      Math.floor(hint.seq) >= runtime.seq;

    if (
      hint &&
      hintIsFresh &&
      typeof hint.aimAngle === 'number' &&
      Number.isFinite(hint.aimAngle)
    ) {
      const normalizedAim = normalizeAngleRad(hint.aimAngle);
      ship.aimAngle = normalizedAim;
      if (runtime) {
        runtime.aimAngle = normalizedAim;
      }
    }

    ship.laserActiveRemainingMs = PVP_LASER_PARRY_CONFIG.activeDurationMs;
    ship.parryWindowRemainingMs = ship.derived.parryWindowMs;
    ship.laserCooldownRemainingMs = ship.derived.laserCooldownMs;
    ship.laserAimAngle = ship.aimAngle;
    ship.laserMeleeHitApplied = false;

    this.laserSwingsBySession[sessionId] =
      (this.laserSwingsBySession[sessionId] ?? 0) + 1;

    this.onCombatEvent({
      kind: 'LASER_SWING',
      x: ship.x,
      y: ship.y,
      actorSessionId: sessionId,
      angle: ship.laserAimAngle,
      reach: ship.derived.laserReachPx,
    });

    // Comprobar parry inmediato en el fotograma exacto de activación
    this.processParryDeflectionsForShip(ship);
    this.processLaserMeleeHitForShip(ship);
    return true;
  }

  /**
   * Valida y ejecuta una compra en la tienda táctica con créditos temporales.
   * Las mejoras y tanques se aplican automáticamente al finalizar la pausa de 15 s
   * (o de inmediato cuando ambos jugadores presionan LISTO).
   */
  public purchaseShopItem(
    sessionId: string,
    itemId: PvpShopItemId
  ): PvpShopPurchaseResult {
    const ship = this.ships.get(sessionId);
    if (!ship) {
      return {
        ok: false,
        itemId,
        message: 'Participante no encontrado.',
        remainingCredits: 0,
      };
    }

    if (this.phase !== 'ROUND_PAUSE' && this.phase !== 'COUNTDOWN') {
      return {
        ok: false,
        itemId,
        message: 'La tienda táctica solo está disponible durante la pausa de 15 s.',
        remainingCredits: ship.credits,
      };
    }

    const item = PVP_SHOP_ITEMS_BY_ID[itemId];
    if (!item) {
      return {
        ok: false,
        itemId,
        message: 'Artículo no válido.',
        remainingCredits: ship.credits,
      };
    }

    if (ship.credits < item.price) {
      return {
        ok: false,
        itemId,
        message: `Créditos insuficientes (${ship.credits}/${item.price}).`,
        remainingCredits: ship.credits,
      };
    }

    // 1. Tanques (no acumulables; evita compra duplicada)
    if (item.category === 'TANK' && item.tankId) {
      if (ship.ownedTanks.has(item.tankId)) {
        return {
          ok: false,
          itemId,
          message: 'Ya posees este tanque.',
          remainingCredits: ship.credits,
        };
      }
      ship.credits -= item.price;
      ship.ownedTanks.add(item.tankId);
      ship.pendingTankId = item.tankId;
      ship.pauseReady = false;
      return {
        ok: true,
        itemId,
        message: `${item.name} equipado para la siguiente ronda.`,
        remainingCredits: ship.credits,
      };
    }

    // 2. Munición especial (respetando límite máximo equilibrado)
    if (item.category === 'AMMO' && item.ammoType && item.ammoType !== 'NORMAL') {
      const ammoCfg = PVP_AMMO_CONFIGS[item.ammoType];
      const current = ship.ammoReserves[item.ammoType];
      if (current >= ammoCfg.maxReserve) {
        return {
          ok: false,
          itemId,
          message: `Reserva de ${ammoCfg.shortLabel} al máximo (${ammoCfg.maxReserve}).`,
          remainingCredits: ship.credits,
        };
      }
      ship.credits -= item.price;
      ship.ammoReserves[item.ammoType] = Math.min(
        ammoCfg.maxReserve,
        current + ammoCfg.packAmount
      );
      ship.pauseReady = false;
      // Si el jugador tenía munición normal y compró especial por primera vez, queda disponible para elegir
      return {
        ok: true,
        itemId,
        message: `+${ammoCfg.packAmount} ${ammoCfg.shortLabel} añadidos.`,
        remainingCredits: ship.credits,
      };
    }

    // 3. Mejoras y Habilidades (evitar superar maxTier)
    const upgradeKey = this.mapShopItemToUpgradeKey(itemId);
    if (!upgradeKey) {
      return {
        ok: false,
        itemId,
        message: 'Mejora no reconocida.',
        remainingCredits: ship.credits,
      };
    }

    const currentTier = ship.pendingUpgrades[upgradeKey];
    if (currentTier >= item.maxTier) {
      return {
        ok: false,
        itemId,
        message: `${item.name} ya está al nivel máximo (${item.maxTier}).`,
        remainingCredits: ship.credits,
      };
    }

    ship.credits -= item.price;
    ship.pendingUpgrades[upgradeKey] = currentTier + 1;
    ship.pauseReady = false;

    return {
      ok: true,
      itemId,
      message: `${item.name} Nv.${currentTier + 1} listo para la siguiente ronda.`,
      remainingCredits: ship.credits,
    };
  }

  /**
   * Marca o desmarca el estado LISTO de un jugador durante la pausa de tienda táctica.
   * Si ambos jugadores conectados confirman LISTO antes de los 15 s, el combate
   * se reanuda de inmediato aplicando todas las mejoras y compras pendientes.
   */
  public setRoundPauseReady(
    sessionId: string,
    ready: boolean
  ): { readonly ok: boolean; readonly ready: boolean; readonly resumed: boolean } {
    if (this.phase !== 'ROUND_PAUSE') {
      return { ok: false, ready: false, resumed: false };
    }
    const ship = this.ships.get(sessionId);
    if (!ship) {
      return { ok: false, ready: false, resumed: false };
    }

    ship.pauseReady = Boolean(ready);

    if (this.ships.size >= 2) {
      let allReady = true;
      this.ships.forEach((participant) => {
        if (!participant.connected || !participant.pauseReady) {
          allReady = false;
        }
      });
      if (allReady) {
        this.resumeFromRoundPause();
        return { ok: true, ready: true, resumed: true };
      }
    }

    return { ok: true, ready: ship.pauseReady, resumed: false };
  }

  public step(deltaMs: number): void {
    const safeDelta = Math.max(0, Math.min(deltaMs, 100));
    if (safeDelta <= 0) return;

    if (
      this.phase === 'MATCHMAKING' ||
      this.phase === 'PREPARING' ||
      this.phase === 'FINISHED'
    ) {
      return;
    }

    if (this.phase === 'COUNTDOWN') {
      this.countdownRemainingMs = Math.max(
        0,
        this.countdownRemainingMs - safeDelta
      );
      if (this.countdownRemainingMs <= 0.001) {
        this.countdownRemainingMs = 0;
        this.ships.forEach((ship) => this.commitPendingUpgradesForShip(ship));
        this.phase = 'IN_GAME';
        this.remainingTimeMs = PVP_MATCH_DURATION_MS;
      }
      return;
    }

    if (this.phase === 'ROUND_PAUSE') {
      this.stepSafeZoneMovement(safeDelta);
      this.pauseRemainingMs = Math.max(0, this.pauseRemainingMs - safeDelta);
      if (this.pauseRemainingMs <= 0.001) {
        this.pauseRemainingMs = 0;
        this.resumeFromRoundPause();
      }
      return;
    }

    // Fase IN_GAME: cronómetro oficial de 2:30 (se pausa durante ROUND_PAUSE)
    this.elapsedInGameMs += safeDelta;
    this.remainingTimeMs = Math.max(0, this.remainingTimeMs - safeDelta);

    if (this.remainingTimeMs <= 0.001) {
      this.remainingTimeMs = 0;
      this.finishMatch('TIME_EXPIRED');
      return;
    }

    this.stepShipsInCombat(safeDelta);
    if ((this.phase as PvpPhase) !== 'IN_GAME') return;

    this.stepMeteorites(safeDelta);
    this.resolveAllShipsAgainstMeteorites();
    if ((this.phase as PvpPhase) !== 'IN_GAME') return;

    this.stepProjectiles(safeDelta);
  }

  public markForfeitAndFinish(sessionId: string): void {
    const runtime = this.inputs.get(sessionId);
    if (runtime) {
      runtime.forfeited = true;
    }
    this.finishMatch('OPPONENT_LEFT');
  }

  public forceExpireTimerForTest(): void {
    this.remainingTimeMs = 0;
    this.finishMatch('TIME_EXPIRED');
  }

  public getTelemetry(): PvpEngineTelemetry {
    const inputDiag = this.getInputDiagnostics();
    return {
      shotsFiredBySession: { ...this.shotsFiredBySession },
      hitsLandedBySession: { ...this.hitsLandedBySession },
      dashesBySession: { ...this.dashesBySession },
      abilitiesBySession: { ...this.abilitiesBySession },
      laserSwingsBySession: { ...this.laserSwingsBySession },
      parriesBySession: { ...this.parriesBySession },
      bouncesCount: this.bouncesCount,
      areaExplosionsCount: this.areaExplosionsCount,
      stickyAttachmentsCount: this.stickyAttachmentsCount,
      stickyDetonationsCount: this.stickyDetonationsCount,
      blockCollisionsBlocked: this.blockCollisionsBlocked,
      projectileBlockHits: this.projectileBlockHits,
      staleInputsDiscarded: inputDiag.staleInputsDiscarded,
      inputTimeoutStops: inputDiag.inputTimeoutStops,
    };
  }

  private applyInputWatchdog(runtime: PvpEngineInputState, deltaMs: number): void {
    if (this.inputTimeoutMs <= 0) return;
    runtime.timeSinceLastInputMs += deltaMs;
    if (
      runtime.timeSinceLastInputMs >= this.inputTimeoutMs &&
      (runtime.moveX !== 0 || runtime.moveY !== 0 || runtime.firing)
    ) {
      runtime.moveX = 0;
      runtime.moveY = 0;
      runtime.firing = false;
      runtime.inputTimeoutStops += 1;
    }
  }

  private mapShopItemToUpgradeKey(
    itemId: PvpShopItemId
  ): keyof PvpEngineShip['pendingUpgrades'] | null {
    switch (itemId) {
      case 'UPG_HULL':
        return 'hull';
      case 'UPG_MOBILITY':
        return 'mobility';
      case 'UPG_DAMAGE':
        return 'damage';
      case 'UPG_FIRE_RATE':
        return 'fireRate';
      case 'UPG_SHIELD':
        return 'shield';
      case 'ABL_PARRY':
        return 'parry';
      case 'ABL_LASER':
        return 'laser';
      case 'ABL_COOLDOWN':
        return 'cooldown';
      case 'ABL_SHIELD_EFF':
        return 'shieldEff';
      default:
        return null;
    }
  }

  private applyCosmeticLoadoutToDerived(
    base: PvpDerivedShipStats,
    loadout: ValidatedCosmeticLoadoutBonuses
  ): PvpDerivedShipStats {
    return {
      ...base,
      maxHp: base.maxHp + loadout.bonusMaxHp,
      maxShield: base.maxShield + loadout.bonusShield,
      damageMultiplier: Number(
        (base.damageMultiplier * loadout.damageMultiplier).toFixed(4)
      ),
      fireCooldownMultiplier: Number(
        Math.max(
          0.55,
          base.fireCooldownMultiplier /
            Math.max(0.75, loadout.fireRateMultiplier)
        ).toFixed(4)
      ),
      movement: {
        ...base.movement,
        maxSpeed: Math.round(base.movement.maxSpeed * loadout.speedMultiplier),
      },
    };
  }

  private commitPendingUpgradesForShip(ship: PvpEngineShip): void {
    ship.activeTankId = ship.pendingTankId;
    ship.activeUpgrades = { ...ship.pendingUpgrades };
    ship.derived = this.applyCosmeticLoadoutToDerived(
      computePvpShipDerivedStats(ship.activeTankId, ship.activeUpgrades),
      ship.cosmeticLoadout
    );
    ship.abilityKind = ship.derived.abilitySpec.kind;
    ship.abilityActiveRemainingMs = 0;
    ship.abilityCooldownRemainingMs = 0;
    ship.abilityShieldHp = 0;
    ship.abilityShieldMaxHp = 0;
    ship.kineticBurstRemainingMs = 0;
    ship.kineticHitApplied = false;
    ship.dashBurstRemainingMs = 0;
    ship.maxHp = ship.derived.maxHp;
    ship.hp = ship.derived.maxHp;
    ship.maxShield = ship.derived.maxShield;
    ship.shield = ship.derived.maxShield;
    ship.timeSinceLastDamageMs = ship.derived.shieldRegenDelayMs;
  }

  private stepSafeZoneMovement(deltaMs: number): void {
    // Durante la pausa de 7 s cada nave puede moverse libremente SOLO dentro de su zona segura;
    // jamás puede atacar, recibir daño ni salir de la zona segura.
    this.ships.forEach((ship) => {
      const runtime = this.inputs.get(ship.sessionId);
      if (!runtime) return;
      this.applyInputWatchdog(runtime, deltaMs);

      const zone = PVP_SAFE_ZONES[ship.slotIndex];
      const stepped = stepTankMovement(
        {
          x: ship.x,
          y: ship.y,
          vx: ship.vx,
          vy: ship.vy,
          hullRotation: ship.hullRotation,
          aimAngle: ship.aimAngle,
        },
        {
          moveX: runtime.moveX,
          moveY: runtime.moveY,
          aimAngle: runtime.aimAngle,
        },
        deltaMs,
        {
          movement: ship.derived.movement,
          aimTurnLerp: PVP_AIM_TURN_LERP,
          hullRadius: PVP_PLAYER_RADIUS,
          worldWidth: PVP_ARENA_WIDTH,
          worldHeight: PVP_ARENA_HEIGHT,
        }
      );

      const minX = zone.x + PVP_PLAYER_RADIUS;
      const maxX = zone.x + zone.width - PVP_PLAYER_RADIUS;
      const minY = zone.y + PVP_PLAYER_RADIUS;
      const maxY = zone.y + zone.height - PVP_PLAYER_RADIUS;

      ship.x = clamp(stepped.x, minX, maxX);
      ship.y = clamp(stepped.y, minY, maxY);
      ship.vx = stepped.x !== ship.x ? 0 : stepped.vx;
      ship.vy = stepped.y !== ship.y ? 0 : stepped.vy;
      ship.hullRotation = stepped.hullRotation;
      ship.aimAngle = stepped.aimAngle;
      ship.lastProcessedInputSeq = runtime.seq;
      ship.inSafeZone = true;
    });
  }

  private triggerRoundPauseAfterKill(
    killer: PvpEngineShip | undefined,
    victim: PvpEngineShip
  ): void {
    this.projectiles.clear();
    this.phase = 'ROUND_PAUSE';
    this.pauseRemainingMs = PVP_KILL_PAUSE_DURATION_MS;
    this.roundNumber += 1;
    this.lastEliminatedSessionId = victim.sessionId;
    this.lastKillerSessionId = killer?.sessionId ?? '';

    // Otorgar créditos temporales de la partida a ambos jugadores
    this.ships.forEach((ship) => {
      const isKiller = killer && ship.sessionId === killer.sessionId;
      ship.credits +=
        PVP_ECONOMY_CONFIG.roundStipendCredits +
        (isKiller ? PVP_ECONOMY_CONFIG.killBonusCredits : 0);

      const zone = PVP_SAFE_ZONES[ship.slotIndex];
      ship.x = zone.spawnX;
      ship.y = zone.spawnY;
      ship.vx = 0;
      ship.vy = 0;
      ship.hullRotation = zone.spawnAngle;
      ship.aimAngle = zone.spawnAngle;
      ship.alive = true;
      ship.inSafeZone = true;
      ship.hp = ship.maxHp;
      ship.shield = ship.maxShield;
      ship.respawnRemainingMs = 0;
      ship.spawnShieldRemainingMs = 0;
      ship.dashCooldownRemainingMs = 0;
      ship.dashBurstRemainingMs = 0;
      ship.laserCooldownRemainingMs = 0;
      ship.laserActiveRemainingMs = 0;
      ship.parryWindowRemainingMs = 0;
      ship.laserMeleeHitApplied = false;
      ship.abilityActiveRemainingMs = 0;
      ship.abilityCooldownRemainingMs = 0;
      ship.abilityShieldHp = 0;
      ship.abilityShieldMaxHp = 0;
      ship.kineticBurstRemainingMs = 0;
      ship.kineticHitApplied = false;
      ship.pauseReady = false;

      const rt = this.inputs.get(ship.sessionId);
      if (rt) {
        rt.fireCooldownMs = 0;
        rt.moveX = 0;
        rt.moveY = 0;
        rt.firing = false;
        rt.timeSinceLastInputMs = 0;
      }
    });

    this.onCombatEvent({
      kind: 'ROUND_PAUSE_START',
      x: victim.x,
      y: victim.y,
      actorSessionId: killer?.sessionId ?? victim.sessionId,
      targetSessionId: victim.sessionId,
    });
  }

  private resumeFromRoundPause(): void {
    this.projectiles.clear();
    this.meteoriteContactCooldownUntil.clear();
    this.pauseRemainingMs = 0;
    this.phase = 'IN_GAME';

    this.ships.forEach((ship) => {
      // Aplicar mejoras y tanques comprados durante la pausa táctica justo al reanudar
      ship.pauseReady = false;
      this.commitPendingUpgradesForShip(ship);
      const spawn = PVP_PRIMARY_SPAWN_POINTS[ship.slotIndex];
      ship.x = spawn.x;
      ship.y = spawn.y;
      ship.vx = 0;
      ship.vy = 0;
      ship.hullRotation = spawn.angle;
      ship.aimAngle = spawn.angle;
      ship.alive = true;
      ship.inSafeZone = false;
      ship.spawnShieldRemainingMs = PVP_SPAWN_SHIELD_MS;
      ship.dashCooldownRemainingMs = 0;
      ship.dashBurstRemainingMs = 0;
      ship.laserCooldownRemainingMs = 0;
      ship.laserActiveRemainingMs = 0;
      ship.parryWindowRemainingMs = 0;
      ship.laserMeleeHitApplied = false;
      ship.abilityActiveRemainingMs = 0;
      ship.abilityCooldownRemainingMs = 0;
      ship.abilityShieldHp = 0;
      ship.abilityShieldMaxHp = 0;
      ship.kineticBurstRemainingMs = 0;
      ship.kineticHitApplied = false;

      const rt = this.inputs.get(ship.sessionId);
      if (rt) {
        rt.moveX = 0;
        rt.moveY = 0;
        rt.firing = false;
        rt.timeSinceLastInputMs = 0;
      }

      this.onCombatEvent({
        kind: 'ROUND_RESUME',
        x: ship.x,
        y: ship.y,
        actorSessionId: ship.sessionId,
      });
    });
  }

  private stepShipsInCombat(deltaMs: number): void {
    const dtSec = deltaMs / 1000;
    const shipsList = this.shipsScratch;
    shipsList.length = 0;
    this.ships.forEach((s) => shipsList.push(s));

    for (let i = 0; i < shipsList.length; i += 1) {
      const ship = shipsList[i];
      const runtime = this.inputs.get(ship.sessionId);
      if (!runtime) continue;
      this.applyInputWatchdog(runtime, deltaMs);

      if (runtime.fireCooldownMs > 0) {
        runtime.fireCooldownMs = Math.max(0, runtime.fireCooldownMs - deltaMs);
      }
      if (ship.dashCooldownRemainingMs > 0) {
        ship.dashCooldownRemainingMs = Math.max(
          0,
          ship.dashCooldownRemainingMs - deltaMs
        );
      }
      if (ship.laserCooldownRemainingMs > 0) {
        ship.laserCooldownRemainingMs = Math.max(
          0,
          ship.laserCooldownRemainingMs - deltaMs
        );
      }
      if (ship.laserActiveRemainingMs > 0) {
        ship.laserActiveRemainingMs = Math.max(
          0,
          ship.laserActiveRemainingMs - deltaMs
        );
      }
      if (ship.parryWindowRemainingMs > 0) {
        ship.parryWindowRemainingMs = Math.max(
          0,
          ship.parryWindowRemainingMs - deltaMs
        );
      }
      if (ship.spawnShieldRemainingMs > 0) {
        ship.spawnShieldRemainingMs = Math.max(
          0,
          ship.spawnShieldRemainingMs - deltaMs
        );
      }

      // Ciclo de vida de la habilidad especial del tanque ([ESPACIO])
      if (ship.abilityActiveRemainingMs > 0) {
        ship.abilityActiveRemainingMs = Math.max(
          0,
          ship.abilityActiveRemainingMs - deltaMs
        );
        if (ship.abilityActiveRemainingMs <= 0.001) {
          ship.abilityActiveRemainingMs = 0;
          if (ship.alive && ship.abilityKind === 'DEVASTATOR_CANNON') {
            this.fireDevastatorProjectile(ship);
          }
          ship.abilityShieldHp = 0;
          ship.abilityShieldMaxHp = 0;
          ship.kineticBurstRemainingMs = 0;
          ship.abilityCooldownRemainingMs = ship.derived.abilityCooldownMs;
        }
      } else if (ship.abilityCooldownRemainingMs > 0) {
        ship.abilityCooldownRemainingMs = Math.max(
          0,
          ship.abilityCooldownRemainingMs - deltaMs
        );
      }

      if (!ship.alive) continue;

      // Regeneración progresiva de escudo energético tras pausa sin recibir daño
      ship.timeSinceLastDamageMs += deltaMs;
      if (
        ship.shield < ship.maxShield &&
        ship.timeSinceLastDamageMs >= ship.derived.shieldRegenDelayMs
      ) {
        ship.shield = Math.min(
          ship.maxShield,
          ship.shield + (ship.derived.shieldRegenPerSec * deltaMs) / 1000
        );
      }

      const prevX = ship.x;
      const prevY = ship.y;

      let candidateX: number;
      let candidateY: number;
      let candidateVx: number;
      let candidateVy: number;
      let nextHullRotation = ship.hullRotation;
      let nextAimAngle = normalizeAngleRad(
        ship.aimAngle +
          shortestAngleDeltaRad(ship.aimAngle, runtime.aimAngle) *
            (1 - Math.pow(1 - PVP_AIM_TURN_LERP, Math.max(0.25, deltaMs / 16.6667)))
      );

      if (ship.dashBurstRemainingMs > 0) {
        // Impulso sostenido del Dash [SHIFT]: se mantiene sobre maxSpeed durante 190ms
        // pasando siempre por la física sólida de bloques (cero atravesamiento).
        const burstFrac = clamp(
          ship.dashBurstRemainingMs / PVP_COMBAT_CONFIG.dashBurstDurationMs,
          0,
          1
        );
        const burstSpeed =
          PVP_COMBAT_CONFIG.dashImpulseSpeed * (0.82 + 0.18 * burstFrac);
        candidateVx = ship.dashDirX * burstSpeed;
        candidateVy = ship.dashDirY * burstSpeed;
        candidateX = prevX + candidateVx * dtSec;
        candidateY = prevY + candidateVy * dtSec;
        const dashHeading = Math.atan2(ship.dashDirY, ship.dashDirX);
        nextHullRotation = normalizeAngleRad(
          ship.hullRotation +
            shortestAngleDeltaRad(ship.hullRotation, dashHeading) * 0.45
        );
        ship.dashBurstRemainingMs = Math.max(0, ship.dashBurstRemainingMs - deltaMs);
      } else if (ship.kineticBurstRemainingMs > 0) {
        // Fase de embestida inicial de Impulso Cinético ([ESPACIO] en Chasis Base)
        const burstSpeed = ship.derived.abilitySpec.impulseSpeedPxPerSec ?? 650;
        candidateVx = ship.kineticBurstDirX * burstSpeed;
        candidateVy = ship.kineticBurstDirY * burstSpeed;
        candidateX = prevX + candidateVx * dtSec;
        candidateY = prevY + candidateVy * dtSec;
        const burstHeading = Math.atan2(
          ship.kineticBurstDirY,
          ship.kineticBurstDirX
        );
        nextHullRotation = normalizeAngleRad(
          ship.hullRotation +
            shortestAngleDeltaRad(ship.hullRotation, burstHeading) * 0.38
        );
        ship.kineticBurstRemainingMs = Math.max(
          0,
          ship.kineticBurstRemainingMs - deltaMs
        );
      } else {
        const speedMult = this.getActiveSpeedMultiplier(ship);
        const mov = this.effectiveMovementScratch;
        mov.maxSpeed = ship.derived.movement.maxSpeed * speedMult;
        mov.acceleration = ship.derived.movement.acceleration * speedMult;
        mov.drag = ship.derived.movement.drag;
        mov.hullTurnLerp = ship.derived.movement.hullTurnLerp;

        const stepped = stepTankMovement(
          {
            x: ship.x,
            y: ship.y,
            vx: ship.vx,
            vy: ship.vy,
            hullRotation: ship.hullRotation,
            aimAngle: ship.aimAngle,
          },
          {
            moveX: runtime.moveX,
            moveY: runtime.moveY,
            aimAngle: runtime.aimAngle,
          },
          deltaMs,
          {
            movement: mov,
            aimTurnLerp: PVP_AIM_TURN_LERP,
            hullRadius: PVP_PLAYER_RADIUS,
            worldWidth: PVP_ARENA_WIDTH,
            worldHeight: PVP_ARENA_HEIGHT,
          }
        );

        candidateX = stepped.x;
        candidateY = stepped.y;
        candidateVx = stepped.vx;
        candidateVy = stepped.vy;
        nextHullRotation = stepped.hullRotation;
        nextAimAngle = stepped.aimAngle;
      }

      // Física sólida compartida sin modificaciones
      const blockRes = resolveEntityAgainstSpaceBlocks(
        prevX,
        prevY,
        candidateX,
        candidateY,
        PVP_PLAYER_RADIUS,
        candidateVx,
        candidateVy,
        PVP_ARENA_COVER_BLOCKS,
        0,
        0
      );

      if (blockRes.collided) {
        this.blockCollisionsBlocked += 1;
      }

      const bounded = clampCircleWithinRect(
        blockRes.x,
        blockRes.y,
        PVP_PLAYER_RADIUS,
        PVP_ARENA_WIDTH,
        PVP_ARENA_HEIGHT,
        blockRes.vx,
        blockRes.vy
      );

      ship.x = bounded.x;
      ship.y = bounded.y;
      ship.vx = bounded.vx;
      ship.vy = bounded.vy;
      ship.hullRotation = nextHullRotation;
      ship.aimAngle = nextAimAngle;
      ship.lastProcessedInputSeq = runtime.seq;
      ship.inSafeZone = false;

      // Colisión física sólida + daño mutuo contra meteoritos (con barrido anti-tunelización para dash)
      this.resolveShipAgainstMeteorites(ship, prevX, prevY);
      if ((this.phase as PvpPhase) !== 'IN_GAME') return;
      if (!ship.alive) continue;

      // Impacto cinético si Impulso Cinético está activo en su ventana de embestida
      if (ship.kineticBurstRemainingMs > 0 && !ship.kineticHitApplied) {
        this.processKineticImpulseCollision(ship);
        if ((this.phase as PvpPhase) !== 'IN_GAME') return;
      }

      // Procesar parry activo y láser cuerpo a cuerpo
      if (ship.parryWindowRemainingMs > 0) {
        this.processParryDeflectionsForShip(ship);
      }
      if (ship.laserActiveRemainingMs > 0 && !ship.laserMeleeHitApplied) {
        this.processLaserMeleeHitForShip(ship);
        if ((this.phase as PvpPhase) !== 'IN_GAME') return;
      }

      // Disparo de proyectiles (no disparar mientras carga el Cañón Devastador)
      const isChargingDevastator =
        ship.abilityActiveRemainingMs > 0 &&
        ship.abilityKind === 'DEVASTATOR_CANNON';
      if (runtime.firing && runtime.fireCooldownMs <= 0 && !isChargingDevastator) {
        this.spawnProjectileForShip(ship, runtime);
      }
    }

    // Separación física entre ambas naves
    if (shipsList.length === 2 && shipsList[0].alive && shipsList[1].alive) {
      const a = shipsList[0];
      const b = shipsList[1];
      const sep = resolveCircleAgainstSolidCircle(
        a.x,
        a.y,
        PVP_PLAYER_RADIUS,
        a.vx,
        a.vy,
        b.x,
        b.y,
        PVP_PLAYER_RADIUS,
        0.5
      );
      if (sep.collided) {
        a.x = sep.x;
        a.y = sep.y;
        a.vx = sep.vx;
        a.vy = sep.vy;
        b.x += sep.obstacleDeltaX;
        b.y += sep.obstacleDeltaY;

        for (let k = 0; k < 2; k += 1) {
          const s = k === 0 ? a : b;
          const postBlock = resolveEntityAgainstSpaceBlocks(
            s.x,
            s.y,
            s.x,
            s.y,
            PVP_PLAYER_RADIUS,
            s.vx,
            s.vy,
            PVP_ARENA_COVER_BLOCKS,
            0,
            0
          );
          const postRect = clampCircleWithinRect(
            postBlock.x,
            postBlock.y,
            PVP_PLAYER_RADIUS,
            PVP_ARENA_WIDTH,
            PVP_ARENA_HEIGHT,
            postBlock.vx,
            postBlock.vy
          );
          s.x = postRect.x;
          s.y = postRect.y;
          s.vx = postRect.vx;
          s.vy = postRect.vy;
        }
      }
    }
  }

  private getActiveSpeedMultiplier(ship: PvpEngineShip): number {
    if (ship.abilityActiveRemainingMs <= 0) return 1;
    if (
      ship.abilityKind === 'KINETIC_IMPULSE' ||
      ship.abilityKind === 'KINETIC_OVERDRIVE'
    ) {
      return ship.derived.abilitySpec.speedMultiplier ?? 1;
    }
    return 1;
  }

  private getActiveFireRateMultiplier(ship: PvpEngineShip): number {
    if (
      ship.abilityActiveRemainingMs > 0 &&
      ship.abilityKind === 'KINETIC_OVERDRIVE'
    ) {
      return ship.derived.abilitySpec.fireRateMultiplier ?? 1;
    }
    return 1;
  }

  private processKineticImpulseCollision(attacker: PvpEngineShip): void {
    if (this.phase !== 'IN_GAME' || !attacker.alive || attacker.kineticHitApplied) {
      return;
    }
    const spec = attacker.derived.abilitySpec;
    const hitRange = PVP_PLAYER_RADIUS * 2 + 64;
    const knockback = spec.knockbackForcePxPerSec ?? 480;
    const damage = Math.round(
      (spec.collisionDamage ?? 22) * attacker.derived.damageMultiplier
    );

    this.ships.forEach((target) => {
      if (attacker.kineticHitApplied) return;
      if (target.sessionId === attacker.sessionId) return;
      if (!target.alive || target.inSafeZone) return;

      const dx = target.x - attacker.x;
      const dy = target.y - attacker.y;
      const dist = Math.hypot(dx, dy);
      if (dist > hitRange) return;

      const blocked = checkProjectileAgainstSpaceBlocks(
        attacker.x,
        attacker.y,
        target.x,
        target.y,
        4,
        PVP_ARENA_COVER_BLOCKS
      );
      if (blocked) return;

      attacker.kineticHitApplied = true;
      const dir = normalizeVector(dx, dy);
      const nx = dir.length > 0.001 ? dir.x : attacker.kineticBurstDirX;
      const ny = dir.length > 0.001 ? dir.y : attacker.kineticBurstDirY;
      target.vx = nx * knockback;
      target.vy = ny * knockback;

      this.onCombatEvent({
        kind: 'ABILITY_KINETIC_HIT',
        x: target.x,
        y: target.y,
        actorSessionId: attacker.sessionId,
        targetSessionId: target.sessionId,
        damage,
        angle: Math.atan2(ny, nx),
        abilityKind: 'KINETIC_IMPULSE',
      });

      this.applyDamageToShip(attacker, target, damage, 'HIT');
    });
  }

  private fireDevastatorProjectile(ship: PvpEngineShip): void {
    if (this.phase !== 'IN_GAME' || !ship.alive || ship.inSafeZone) return;
    const spec = ship.derived.abilitySpec;
    const angle = ship.aimAngle;
    const muzzleReach = PVP_COMBAT_CONFIG.muzzleOffsetPx + 14;
    const muzzleX = clamp(
      ship.x + Math.cos(angle) * muzzleReach,
      18,
      PVP_ARENA_WIDTH - 18
    );
    const muzzleY = clamp(
      ship.y + Math.sin(angle) * muzzleReach,
      18,
      PVP_ARENA_HEIGHT - 18
    );

    const speed = spec.devastatorSpeed ?? 960;
    const radius = spec.devastatorRadius ?? 15;
    const damage = Math.round(
      (spec.devastatorDamage ?? 58) * ship.derived.damageMultiplier
    );
    const blastRadius = spec.devastatorBlastRadius ?? 125;
    const lifetimeMs = spec.devastatorLifetimeMs ?? 1850;

    const id = `pp_dev_${++this.projectileCounter}`;
    this.projectiles.set(id, {
      id,
      ownerSessionId: ship.sessionId,
      slotIndex: ship.slotIndex,
      ammoType: 'AREA',
      x: muzzleX,
      y: muzzleY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      radius,
      damage,
      remainingLifetimeMs: lifetimeMs,
      bouncesRemaining: 0,
      deflected: false,
      isDevastator: true,
      blastRadius,
      stuck: false,
      stuckToSessionId: '',
      stuckOffsetX: 0,
      stuckOffsetY: 0,
      stickyTimerMs: 0,
    });

    // Retroceso físico al disparar el Cañón Devastador
    const recoil = spec.devastatorRecoilPxPerSec ?? 155;
    ship.vx -= Math.cos(angle) * recoil;
    ship.vy -= Math.sin(angle) * recoil;

    this.shotsFiredBySession[ship.sessionId] =
      (this.shotsFiredBySession[ship.sessionId] ?? 0) + 1;

    this.onCombatEvent({
      kind: 'ABILITY_DEVASTATOR_SHOT',
      x: muzzleX,
      y: muzzleY,
      actorSessionId: ship.sessionId,
      angle,
      radius: blastRadius,
      abilityKind: 'DEVASTATOR_CANNON',
    });
  }

  private processParryDeflectionsForShip(ship: PvpEngineShip): void {
    if (this.phase !== 'IN_GAME' || !ship.alive || ship.parryWindowRemainingMs <= 0) {
      return;
    }

    const reach = ship.derived.laserReachPx;
    const halfArc = PVP_LASER_PARRY_CONFIG.baseArcHalfAngleRad + 0.10;

    this.projectiles.forEach((proj) => {
      if (proj.stuck) return;
      if (proj.ownerSessionId === ship.sessionId) return;

      const dx = proj.x - ship.x;
      const dy = proj.y - ship.y;
      const dist = Math.hypot(dx, dy);
      if (dist > reach + proj.radius + 4) return;

      const angleToProj = Math.atan2(dy, dx);
      const angleDiff = Math.abs(
        shortestAngleDeltaRad(ship.laserAimAngle, angleToProj)
      );
      const closeInFront =
        dist <= PVP_PLAYER_RADIUS + proj.radius + 14 && angleDiff <= Math.PI * 0.55;
      if (angleDiff > halfArc && !closeInFront) return;

      // ¡PARRY EXITOSO! Desviar proyectil de vuelta hacia el atacante
      const originalOwner = this.ships.get(proj.ownerSessionId);
      const currentSpeed =
        Math.hypot(proj.vx, proj.vy) || PVP_AMMO_CONFIGS[proj.ammoType].speed;
      const deflectedSpeed =
        currentSpeed * PVP_LASER_PARRY_CONFIG.deflectedSpeedMultiplier;

      let returnAngle = ship.laserAimAngle;
      if (originalOwner && originalOwner.alive) {
        returnAngle = Math.atan2(
          originalOwner.y - proj.y,
          originalOwner.x - proj.x
        );
      }

      proj.ownerSessionId = ship.sessionId;
      proj.slotIndex = ship.slotIndex;
      proj.deflected = true;
      proj.vx = Math.cos(returnAngle) * deflectedSpeed;
      proj.vy = Math.sin(returnAngle) * deflectedSpeed;
      proj.damage = Math.round(
        proj.damage * ship.derived.parryDeflectDamageMultiplier
      );
      proj.remainingLifetimeMs = Math.max(
        proj.remainingLifetimeMs,
        PVP_AMMO_CONFIGS[proj.ammoType].lifetimeMs
      );

      // Asegurar que el proyectil salga limpiamente del perímetro del defensor
      const safeDist = Math.max(dist, PVP_PLAYER_RADIUS + proj.radius + 10);
      proj.x = clamp(
        ship.x + Math.cos(returnAngle) * safeDist,
        proj.radius + 2,
        PVP_ARENA_WIDTH - proj.radius - 2
      );
      proj.y = clamp(
        ship.y + Math.sin(returnAngle) * safeDist,
        proj.radius + 2,
        PVP_ARENA_HEIGHT - proj.radius - 2
      );

      ship.parriesCount += 1;
      ship.credits += PVP_ECONOMY_CONFIG.parryBonusCredits;
      this.parriesBySession[ship.sessionId] =
        (this.parriesBySession[ship.sessionId] ?? 0) + 1;

      this.onCombatEvent({
        kind: 'PARRY_DEFLECT',
        x: proj.x,
        y: proj.y,
        actorSessionId: ship.sessionId,
        targetSessionId: originalOwner?.sessionId,
        angle: returnAngle,
        ammoType: proj.ammoType,
      });
    });
  }

  private processLaserMeleeHitForShip(ship: PvpEngineShip): void {
    if (
      this.phase !== 'IN_GAME' ||
      !ship.alive ||
      ship.laserActiveRemainingMs <= 0 ||
      ship.laserMeleeHitApplied
    ) {
      return;
    }

    const reach = ship.derived.laserReachPx;
    const halfArc = PVP_LASER_PARRY_CONFIG.baseArcHalfAngleRad;

    this.ships.forEach((target) => {
      if (ship.laserMeleeHitApplied) return;
      if (target.sessionId === ship.sessionId) return;
      if (!target.alive || target.inSafeZone) return;

      const dx = target.x - ship.x;
      const dy = target.y - ship.y;
      const dist = Math.hypot(dx, dy);
      if (dist > reach + PVP_PLAYER_RADIUS) return;

      const angleToTarget = Math.atan2(dy, dx);
      const angleDiff = Math.abs(
        shortestAngleDeltaRad(ship.laserAimAngle, angleToTarget)
      );
      if (angleDiff > halfArc) return;

      // No golpear a través de bloques sólidos de cobertura
      const blocked = checkProjectileAgainstSpaceBlocks(
        ship.x,
        ship.y,
        target.x,
        target.y,
        4,
        PVP_ARENA_COVER_BLOCKS
      );
      if (blocked) return;

      ship.laserMeleeHitApplied = true;
      const damage = Math.round(ship.derived.laserMeleeDamage);
      this.applyDamageToShip(ship, target, damage, 'LASER_HIT');
    });

    // El barrido láser también puede destrozar meteoritos del espacio exterior
    const meteorEntries = Array.from(this.meteorites.values());
    for (let i = 0; i < meteorEntries.length; i += 1) {
      const meteor = meteorEntries[i];
      if (meteor.hp <= 0) continue;
      const dx = meteor.x - ship.x;
      const dy = meteor.y - ship.y;
      const dist = Math.hypot(dx, dy);
      if (dist > reach + meteor.radius + 4) continue;
      const angleToMeteor = Math.atan2(dy, dx);
      const angleDiff = Math.abs(
        shortestAngleDeltaRad(ship.laserAimAngle, angleToMeteor)
      );
      if (angleDiff > halfArc + 0.08) continue;
      const blocked = checkProjectileAgainstSpaceBlocks(
        ship.x,
        ship.y,
        meteor.x,
        meteor.y,
        4,
        PVP_ARENA_COVER_BLOCKS
      );
      if (blocked) continue;
      this.damageMeteorite(
        meteor.id,
        Math.round(ship.derived.laserMeleeDamage),
        ship,
        angleToMeteor
      );
    }
  }

  private spawnProjectileForShip(
    ship: PvpEngineShip,
    runtime: PvpEngineInputState
  ): void {
    let ownedCount = 0;
    this.projectiles.forEach((proj) => {
      if (proj.ownerSessionId === ship.sessionId && !proj.stuck) {
        ownedCount += 1;
      }
    });
    if (ownedCount >= PVP_COMBAT_CONFIG.maxActiveProjectilesPerPlayer) {
      return;
    }

    // Verificar disponibilidad de la munición seleccionada
    let ammoType: PvpAmmoType = ship.selectedAmmo;
    if (ammoType !== 'NORMAL' && ship.ammoReserves[ammoType] <= 0) {
      ammoType = 'NORMAL';
      ship.selectedAmmo = 'NORMAL';
    }

    const ammoCfg = PVP_AMMO_CONFIGS[ammoType];
    if (ammoType !== 'NORMAL') {
      ship.ammoReserves[ammoType] = Math.max(0, ship.ammoReserves[ammoType] - 1);
      if (ship.ammoReserves[ammoType] <= 0) {
        ship.selectedAmmo = 'NORMAL';
      }
    }

    const activeFireRateMult = this.getActiveFireRateMultiplier(ship);
    runtime.fireCooldownMs = Math.max(
      85,
      Math.round(
        (ammoCfg.fireCooldownMs * ship.derived.fireCooldownMultiplier) /
          activeFireRateMult
      )
    );

    const angle = ship.aimAngle;
    const muzzleX = ship.x + Math.cos(angle) * PVP_COMBAT_CONFIG.muzzleOffsetPx;
    const muzzleY = ship.y + Math.sin(angle) * PVP_COMBAT_CONFIG.muzzleOffsetPx;

    const id = `pp_${++this.projectileCounter}`;
    this.projectiles.set(id, {
      id,
      ownerSessionId: ship.sessionId,
      slotIndex: ship.slotIndex,
      ammoType,
      x: muzzleX,
      y: muzzleY,
      vx: Math.cos(angle) * ammoCfg.speed,
      vy: Math.sin(angle) * ammoCfg.speed,
      radius: ammoCfg.radius,
      damage: Math.round(ammoCfg.damage * ship.derived.damageMultiplier),
      remainingLifetimeMs: ammoCfg.lifetimeMs,
      bouncesRemaining: ammoCfg.maxBounces,
      deflected: false,
      isDevastator: false,
      blastRadius: ammoCfg.explosionRadius,
      stuck: false,
      stuckToSessionId: '',
      stuckOffsetX: 0,
      stuckOffsetY: 0,
      stickyTimerMs: 0,
    });

    this.shotsFiredBySession[ship.sessionId] =
      (this.shotsFiredBySession[ship.sessionId] ?? 0) + 1;

    this.onCombatEvent({
      kind: 'SHOT',
      x: muzzleX,
      y: muzzleY,
      actorSessionId: ship.sessionId,
      angle,
      ammoType,
    });
  }

  private stepProjectiles(deltaMs: number): void {
    const dtSec = deltaMs / 1000;
    const toRemove = this.toRemoveScratch;
    toRemove.length = 0;

    for (const [projId, proj] of this.projectiles.entries()) {
      if ((this.phase as PvpPhase) !== 'IN_GAME') {
        break;
      }

      // 1. Balas pegadizas ya adheridas: seguir objetivo y detonar tras exactamente 1.0 s
      if (proj.stuck) {
        if (proj.stuckToSessionId) {
          const host = this.ships.get(proj.stuckToSessionId);
          if (!host || !host.alive || host.inSafeZone) {
            toRemove.push(projId);
            continue;
          }
          proj.x = clamp(
            host.x + proj.stuckOffsetX,
            proj.radius,
            PVP_ARENA_WIDTH - proj.radius
          );
          proj.y = clamp(
            host.y + proj.stuckOffsetY,
            proj.radius,
            PVP_ARENA_HEIGHT - proj.radius
          );
        }

        proj.stickyTimerMs = Math.max(0, proj.stickyTimerMs - deltaMs);
        if (proj.stickyTimerMs <= 0.001) {
          proj.stickyTimerMs = 0;
          toRemove.push(projId);
          this.detonateStickyProjectile(proj);
        }
        continue;
      }

      // 2. Proyectiles en vuelo
      proj.remainingLifetimeMs -= deltaMs;
      if (proj.remainingLifetimeMs <= 0) {
        toRemove.push(projId);
        if (proj.ammoType === 'AREA') {
          this.detonateAreaProjectile(proj, proj.x, proj.y);
        }
        continue;
      }

      const prevX = proj.x;
      const prevY = proj.y;
      let nextX = prevX + proj.vx * dtSec;
      let nextY = prevY + proj.vy * dtSec;

      // 2a. Comprobar parry de rival si el proyectil entra en su arco láser activo
      let parriedThisTick = false;
      this.ships.forEach((candidate) => {
        if (parriedThisTick) return;
        if (candidate.sessionId === proj.ownerSessionId) return;
        if (!candidate.alive || candidate.parryWindowRemainingMs <= 0) return;

        const distNext = Math.hypot(nextX - candidate.x, nextY - candidate.y);
        if (distNext <= candidate.derived.laserReachPx + proj.radius + 4) {
          proj.x = nextX;
          proj.y = nextY;
          this.processParryDeflectionsForShip(candidate);
          if (proj.ownerSessionId === candidate.sessionId) {
            parriedThisTick = true;
          }
        }
      });
      if (parriedThisTick) {
        continue;
      }

      // 2b. Límites perimetrales de la arena
      const hitLeft = nextX < proj.radius;
      const hitRight = nextX > PVP_ARENA_WIDTH - proj.radius;
      const hitTop = nextY < proj.radius;
      const hitBottom = nextY > PVP_ARENA_HEIGHT - proj.radius;
      if (hitLeft || hitRight || hitTop || hitBottom) {
        const clampedX = clamp(nextX, proj.radius, PVP_ARENA_WIDTH - proj.radius);
        const clampedY = clamp(nextY, proj.radius, PVP_ARENA_HEIGHT - proj.radius);

        if (proj.ammoType === 'RICOCHET' && proj.bouncesRemaining > 0) {
          if (hitLeft || hitRight) proj.vx = -proj.vx;
          if (hitTop || hitBottom) proj.vy = -proj.vy;
          proj.x = clampedX;
          proj.y = clampedY;
          proj.bouncesRemaining -= 1;
          this.bouncesCount += 1;
          this.onCombatEvent({
            kind: 'BOUNCE',
            x: clampedX,
            y: clampedY,
            actorSessionId: proj.ownerSessionId,
            ammoType: 'RICOCHET',
          });
          continue;
        }

        if (proj.ammoType === 'STICKY') {
          this.attachStickyToSurface(proj, clampedX, clampedY);
          continue;
        }

        if (proj.ammoType === 'AREA') {
          toRemove.push(projId);
          this.detonateAreaProjectile(proj, clampedX, clampedY);
          continue;
        }

        toRemove.push(projId);
        continue;
      }

      // 2c. Impacto contra bloques sólidos de cobertura (usando SolidBlockPhysics sin modificar)
      const blockHit = checkProjectileAgainstSpaceBlocks(
        prevX,
        prevY,
        nextX,
        nextY,
        proj.radius,
        PVP_ARENA_COVER_BLOCKS
      );
      if (blockHit) {
        this.projectileBlockHits += 1;

        if (proj.ammoType === 'RICOCHET' && proj.bouncesRemaining > 0) {
          const hitBlock = PVP_ARENA_COVER_BLOCKS.find(
            (b) => b.id === blockHit.blockId
          );
          if (hitBlock) {
            const normal = normalizeVector(
              blockHit.hitX - hitBlock.x,
              blockHit.hitY - hitBlock.y
            );
            const nx = normal.length > 0.001 ? normal.x : -Math.sign(proj.vx || 1);
            const ny = normal.length > 0.001 ? normal.y : -Math.sign(proj.vy || 0);
            const dot = proj.vx * nx + proj.vy * ny;
            proj.vx = proj.vx - 2 * dot * nx;
            proj.vy = proj.vy - 2 * dot * ny;
            const pushOut = hitBlock.radius + proj.radius + 2.5;
            proj.x = clamp(
              hitBlock.x + nx * pushOut,
              proj.radius,
              PVP_ARENA_WIDTH - proj.radius
            );
            proj.y = clamp(
              hitBlock.y + ny * pushOut,
              proj.radius,
              PVP_ARENA_HEIGHT - proj.radius
            );
            proj.bouncesRemaining -= 1;
            this.bouncesCount += 1;

            this.onCombatEvent({
              kind: 'BOUNCE',
              x: blockHit.hitX,
              y: blockHit.hitY,
              actorSessionId: proj.ownerSessionId,
              ammoType: 'RICOCHET',
            });
            continue;
          }
        }

        if (proj.ammoType === 'STICKY') {
          this.attachStickyToSurface(proj, blockHit.hitX, blockHit.hitY);
          continue;
        }

        if (proj.ammoType === 'AREA') {
          toRemove.push(projId);
          this.detonateAreaProjectile(proj, blockHit.hitX, blockHit.hitY);
          continue;
        }

        this.onCombatEvent({
          kind: 'BLOCK_HIT',
          x: blockHit.hitX,
          y: blockHit.hitY,
          actorSessionId: proj.ownerSessionId,
          ammoType: proj.ammoType,
        });
        toRemove.push(projId);
        continue;
      }

      // 2d. Evaluar impacto más cercano a lo largo del segmento entre nave rival y meteoritos destructibles
      let hitTarget: PvpEngineShip | null = null;
      let hitPointX = nextX;
      let hitPointY = nextY;
      let hitTargetT = Infinity;

      this.ships.forEach((candidate) => {
        if (candidate.sessionId === proj.ownerSessionId) return;
        if (!candidate.alive || candidate.inSafeZone) return;

        const targetObj = this.singleTargetObstacle[0];
        targetObj.id = candidate.sessionId;
        targetObj.x = candidate.x;
        targetObj.y = candidate.y;
        targetObj.radius = PVP_PLAYER_RADIUS;

        const targetHit = checkProjectileAgainstSpaceBlocks(
          prevX,
          prevY,
          nextX,
          nextY,
          proj.radius,
          this.singleTargetObstacle
        );
        if (targetHit && targetHit.t < hitTargetT) {
          hitTarget = candidate;
          hitPointX = targetHit.hitX;
          hitPointY = targetHit.hitY;
          hitTargetT = targetHit.t;
        }
      });

      // 2e. Impacto más cercano contra meteoritos destructibles del espacio exterior
      let hitMeteor: PvpEngineMeteorite | null = null;
      let hitMeteorX = nextX;
      let hitMeteorY = nextY;
      let hitMeteorT = Infinity;

      this.meteorites.forEach((meteor) => {
        if (meteor.hp <= 0) return;
        const targetObj = this.singleTargetObstacle[0];
        targetObj.id = meteor.id;
        targetObj.x = meteor.x;
        targetObj.y = meteor.y;
        targetObj.radius = meteor.radius;

        const mHit = checkProjectileAgainstSpaceBlocks(
          prevX,
          prevY,
          nextX,
          nextY,
          proj.radius,
          this.singleTargetObstacle
        );
        if (mHit && mHit.t < hitMeteorT) {
          hitMeteor = meteor;
          hitMeteorX = mHit.hitX;
          hitMeteorY = mHit.hitY;
          hitMeteorT = mHit.t;
        }
      });

      // Si un meteorito se interpone ANTES que la nave rival en la trayectoria, bloquea el proyectil
      if (hitMeteor && (!hitTarget || hitMeteorT <= hitTargetT)) {
        const targetMeteor: PvpEngineMeteorite = hitMeteor;
        const attacker = this.ships.get(proj.ownerSessionId);
        const hitAngle = Math.atan2(proj.vy, proj.vx);

        if (proj.ammoType === 'RICOCHET' && proj.bouncesRemaining > 0) {
          this.damageMeteorite(targetMeteor.id, proj.damage, attacker, hitAngle);
          const normal = normalizeVector(
            hitMeteorX - targetMeteor.x,
            hitMeteorY - targetMeteor.y
          );
          const nx = normal.length > 0.001 ? normal.x : -Math.sign(proj.vx || 1);
          const ny = normal.length > 0.001 ? normal.y : -Math.sign(proj.vy || 0);
          const dot = proj.vx * nx + proj.vy * ny;
          if (dot < 0) {
            proj.vx = proj.vx - 2 * dot * nx;
            proj.vy = proj.vy - 2 * dot * ny;
          }
          const pushOut = targetMeteor.radius + proj.radius + 2.5;
          proj.x = clamp(
            targetMeteor.x + nx * pushOut,
            proj.radius,
            PVP_ARENA_WIDTH - proj.radius
          );
          proj.y = clamp(
            targetMeteor.y + ny * pushOut,
            proj.radius,
            PVP_ARENA_HEIGHT - proj.radius
          );
          proj.bouncesRemaining -= 1;
          this.bouncesCount += 1;
          this.onCombatEvent({
            kind: 'BOUNCE',
            x: hitMeteorX,
            y: hitMeteorY,
            actorSessionId: proj.ownerSessionId,
            ammoType: 'RICOCHET',
          });
          continue;
        }

        if (proj.ammoType === 'STICKY') {
          this.attachStickyToSurface(proj, hitMeteorX, hitMeteorY);
          continue;
        }

        toRemove.push(projId);
        if (proj.ammoType === 'AREA') {
          this.detonateAreaProjectile(proj, hitMeteorX, hitMeteorY);
          continue;
        }

        this.onCombatEvent({
          kind: 'BLOCK_HIT',
          x: hitMeteorX,
          y: hitMeteorY,
          actorSessionId: proj.ownerSessionId,
          ammoType: proj.ammoType,
        });
        this.damageMeteorite(targetMeteor.id, proj.damage, attacker, hitAngle);
        continue;
      }

      if (hitTarget) {
        const victim: PvpEngineShip = hitTarget;

        if (proj.ammoType === 'STICKY') {
          this.attachStickyToShip(proj, victim, hitPointX, hitPointY);
          continue;
        }

        toRemove.push(projId);

        if (proj.ammoType === 'AREA') {
          this.detonateAreaProjectile(proj, hitPointX, hitPointY);
          continue;
        }

        const attacker = this.ships.get(proj.ownerSessionId);
        this.applyDamageToShip(attacker, victim, proj.damage, 'HIT', proj.ammoType);
        continue;
      }

      proj.x = nextX;
      proj.y = nextY;
    }

    for (const id of toRemove) {
      this.projectiles.delete(id);
    }
  }

  private attachStickyToSurface(
    proj: PvpEngineProjectile,
    x: number,
    y: number
  ): void {
    proj.stuck = true;
    proj.stuckToSessionId = '';
    proj.stuckOffsetX = 0;
    proj.stuckOffsetY = 0;
    proj.x = clamp(x, proj.radius, PVP_ARENA_WIDTH - proj.radius);
    proj.y = clamp(y, proj.radius, PVP_ARENA_HEIGHT - proj.radius);
    proj.vx = 0;
    proj.vy = 0;
    proj.stickyTimerMs = PVP_STICKY_DETONATION_MS;
    this.stickyAttachmentsCount += 1;

    this.onCombatEvent({
      kind: 'STICKY_ATTACH',
      x: proj.x,
      y: proj.y,
      actorSessionId: proj.ownerSessionId,
      ammoType: 'STICKY',
    });
  }

  private attachStickyToShip(
    proj: PvpEngineProjectile,
    victim: PvpEngineShip,
    hitX: number,
    hitY: number
  ): void {
    const offset = normalizeVector(hitX - victim.x, hitY - victim.y);
    const attachDist = Math.min(PVP_PLAYER_RADIUS * 0.72, offset.length);
    proj.stuck = true;
    proj.stuckToSessionId = victim.sessionId;
    proj.stuckOffsetX = offset.x * attachDist;
    proj.stuckOffsetY = offset.y * attachDist;
    proj.x = victim.x + proj.stuckOffsetX;
    proj.y = victim.y + proj.stuckOffsetY;
    proj.vx = 0;
    proj.vy = 0;
    proj.stickyTimerMs = PVP_STICKY_DETONATION_MS;
    this.stickyAttachmentsCount += 1;

    this.onCombatEvent({
      kind: 'STICKY_ATTACH',
      x: proj.x,
      y: proj.y,
      actorSessionId: proj.ownerSessionId,
      targetSessionId: victim.sessionId,
      ammoType: 'STICKY',
    });
  }

  private detonateAreaProjectile(
    proj: PvpEngineProjectile,
    cx: number,
    cy: number
  ): void {
    const cfg = PVP_AMMO_CONFIGS.AREA;
    const blastRadius =
      proj.blastRadius > 0 ? proj.blastRadius : cfg.explosionRadius;
    this.areaExplosionsCount += 1;

    this.onCombatEvent({
      kind: 'EXPLOSION',
      x: cx,
      y: cy,
      actorSessionId: proj.ownerSessionId,
      radius: blastRadius,
      ammoType: 'AREA',
      abilityKind: proj.isDevastator ? 'DEVASTATOR_CANNON' : undefined,
    });

    if (this.phase !== 'IN_GAME') return;

    const attacker = this.ships.get(proj.ownerSessionId);
    this.ships.forEach((candidate) => {
      if ((this.phase as PvpPhase) !== 'IN_GAME') return;
      if (candidate.sessionId === proj.ownerSessionId) return;
      if (!candidate.alive || candidate.inSafeZone) return;
      if (isPointInPvpSafeZone(candidate.x, candidate.y)) return;

      const dist = Math.hypot(candidate.x - cx, candidate.y - cy);
      const effectiveDist = Math.max(
        0,
        dist - PVP_PLAYER_RADIUS - (proj.isDevastator ? proj.radius : 0)
      );
      if (effectiveDist > blastRadius) return;

      const proximity = clamp(1 - effectiveDist / blastRadius, 0, 1);
      const scale =
        cfg.minFalloffRatio + (1 - cfg.minFalloffRatio) * proximity;
      const dmg = Math.max(1, Math.round(proj.damage * scale));
      this.applyDamageToShip(attacker, candidate, dmg, 'HIT', 'AREA');
    });

    const meteorIds = Array.from(this.meteorites.keys());
    for (let i = 0; i < meteorIds.length; i += 1) {
      const meteor = this.meteorites.get(meteorIds[i]);
      if (!meteor || meteor.hp <= 0) continue;
      const dist = Math.hypot(meteor.x - cx, meteor.y - cy);
      if (dist <= blastRadius + meteor.radius) {
        const hitAngle = Math.atan2(meteor.y - cy, meteor.x - cx);
        this.damageMeteorite(meteor.id, Math.max(1, Math.round(proj.damage)), attacker, hitAngle);
      }
    }
  }

  private detonateStickyProjectile(proj: PvpEngineProjectile): void {
    const cfg = PVP_AMMO_CONFIGS.STICKY;
    const blastRadius = cfg.stickySplashRadius;
    this.stickyDetonationsCount += 1;

    this.onCombatEvent({
      kind: 'STICKY_DETONATE',
      x: proj.x,
      y: proj.y,
      actorSessionId: proj.ownerSessionId,
      targetSessionId: proj.stuckToSessionId || undefined,
      radius: blastRadius,
      ammoType: 'STICKY',
    });

    if (this.phase !== 'IN_GAME') return;

    const attacker = this.ships.get(proj.ownerSessionId);
    this.ships.forEach((candidate) => {
      if ((this.phase as PvpPhase) !== 'IN_GAME') return;
      if (candidate.sessionId === proj.ownerSessionId) return;
      if (!candidate.alive || candidate.inSafeZone) return;
      if (isPointInPvpSafeZone(candidate.x, candidate.y)) return;

      if (proj.stuckToSessionId === candidate.sessionId) {
        this.applyDamageToShip(attacker, candidate, proj.damage, 'HIT', 'STICKY');
        return;
      }

      const dist = Math.hypot(candidate.x - proj.x, candidate.y - proj.y);
      const effectiveDist = Math.max(0, dist - PVP_PLAYER_RADIUS);
      if (effectiveDist > blastRadius) return;

      const proximity = clamp(1 - effectiveDist / blastRadius, 0, 1);
      const scale =
        cfg.minFalloffRatio + (1 - cfg.minFalloffRatio) * proximity;
      const dmg = Math.max(1, Math.round(proj.damage * scale));
      this.applyDamageToShip(attacker, candidate, dmg, 'HIT', 'STICKY');
    });

    const meteorIds = Array.from(this.meteorites.keys());
    for (let i = 0; i < meteorIds.length; i += 1) {
      const meteor = this.meteorites.get(meteorIds[i]);
      if (!meteor || meteor.hp <= 0) continue;
      const dist = Math.hypot(meteor.x - proj.x, meteor.y - proj.y);
      if (dist <= blastRadius + meteor.radius) {
        const hitAngle = Math.atan2(meteor.y - proj.y, meteor.x - proj.x);
        this.damageMeteorite(meteor.id, Math.max(1, Math.round(proj.damage)), attacker, hitAngle);
      }
    }
  }

  private applyDamageToShip(
    attacker: PvpEngineShip | undefined,
    victim: PvpEngineShip,
    rawDamage: number,
    eventKind: 'HIT' | 'LASER_HIT',
    ammoType?: PvpAmmoType
  ): void {
    if (this.phase !== 'IN_GAME' || !victim.alive || victim.inSafeZone) return;

    if (victim.spawnShieldRemainingMs > 0) {
      this.onCombatEvent({
        kind: eventKind,
        x: victim.x,
        y: victim.y,
        actorSessionId: attacker?.sessionId ?? '',
        targetSessionId: victim.sessionId,
        damage: 0,
        ammoType,
      });
      return;
    }

    if (attacker) {
      this.hitsLandedBySession[attacker.sessionId] =
        (this.hitsLandedBySession[attacker.sessionId] ?? 0) + 1;
    }

    victim.timeSinceLastDamageMs = 0;

    let remainingDamage = Math.max(0, rawDamage);
    let shieldAbsorbed = 0;

    // 1. Escudo de Energía activo de habilidad [ESPACIO] (Aegis) absorbe primero
    if (
      victim.abilityActiveRemainingMs > 0 &&
      victim.abilityKind === 'ENERGY_SHIELD' &&
      victim.abilityShieldHp > 0 &&
      remainingDamage > 0
    ) {
      const abilityAbsorb = Math.min(victim.abilityShieldHp, remainingDamage);
      victim.abilityShieldHp = Math.max(0, victim.abilityShieldHp - abilityAbsorb);
      shieldAbsorbed += abilityAbsorb;
      remainingDamage -= abilityAbsorb;
      if (victim.abilityShieldHp <= 0) {
        victim.abilityShieldHp = 0;
        victim.abilityShieldMaxHp = 0;
        victim.abilityActiveRemainingMs = 0;
        victim.abilityCooldownRemainingMs = victim.derived.abilityCooldownMs;
        this.onCombatEvent({
          kind: 'ABILITY_SHIELD_BREAK',
          x: victim.x,
          y: victim.y,
          actorSessionId: victim.sessionId,
          abilityKind: 'ENERGY_SHIELD',
        });
      }
    }

    // 2. Escudo energético pasivo regenerable
    if (victim.shield > 0 && remainingDamage > 0) {
      const passiveAbsorb = Math.min(victim.shield, remainingDamage);
      victim.shield = Math.max(0, victim.shield - passiveAbsorb);
      shieldAbsorbed += passiveAbsorb;
      remainingDamage -= passiveAbsorb;
    }

    const nextHp = Math.max(0, Math.round(victim.hp - remainingDamage));
    victim.hp = nextHp;

    this.onCombatEvent({
      kind: eventKind,
      x: victim.x,
      y: victim.y,
      actorSessionId: attacker?.sessionId ?? '',
      targetSessionId: victim.sessionId,
      damage: rawDamage,
      shieldAbsorbed: Math.round(shieldAbsorbed),
      ammoType,
    });

    if (nextHp <= 0) {
      victim.alive = false;
      victim.vx = 0;
      victim.vy = 0;
      victim.deaths += 1;

      if (attacker && attacker.sessionId !== victim.sessionId) {
        attacker.kills += 1;
      }

      this.onCombatEvent({
        kind: 'KILL',
        x: victim.x,
        y: victim.y,
        actorSessionId: attacker?.sessionId ?? '',
        targetSessionId: victim.sessionId,
        ammoType,
      });

      // Comprobar victoria inmediata al alcanzar 10 eliminaciones
      if (attacker && attacker.kills >= PVP_TARGET_KILLS) {
        this.onCombatEvent({
          kind: 'TEN_KILL_VICTORY',
          x: attacker.x,
          y: attacker.y,
          actorSessionId: attacker.sessionId,
          targetSessionId: victim.sessionId,
        });
        this.finishMatch('TARGET_KILLS_REACHED');
        return;
      }

      // Si nadie llegó a 10 eliminaciones, activar pausa oficial de 7 s en zonas seguras
      this.triggerRoundPauseAfterKill(attacker, victim);
    }
  }

  private finishMatch(
    reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT'
  ): void {
    if (this.ended) return;
    this.ended = true;
    this.phase = 'FINISHED';
    this.projectiles.clear();
    this.onMatchEnd(reason);
  }

  private isPvpMeteoritePositionValid(
    x: number,
    y: number,
    radius: number
  ): boolean {
    const limits = METEORITE_SPAWN_LIMITS.PVP;
    const pad = radius + 36;
    if (
      x < pad ||
      x > PVP_ARENA_WIDTH - pad ||
      y < pad ||
      y > PVP_ARENA_HEIGHT - pad
    ) {
      return false;
    }

    // Nunca invadir las Zonas Seguras de la arena PVP
    for (let i = 0; i < PVP_SAFE_ZONES.length; i += 1) {
      const z = PVP_SAFE_ZONES[i];
      const m = radius + limits.safeZoneClearancePx;
      if (
        x >= z.x - m &&
        x <= z.x + z.width + m &&
        y >= z.y - m &&
        y <= z.y + z.height + m
      ) {
        return false;
      }
    }

    // Mantener despejados los puntos iniciales de aparición de los tanques
    for (let i = 0; i < PVP_PRIMARY_SPAWN_POINTS.length; i += 1) {
      const sp = PVP_PRIMARY_SPAWN_POINTS[i];
      const minDist = radius + PVP_PLAYER_RADIUS + 130;
      const dx = x - sp.x;
      const dy = y - sp.y;
      if (dx * dx + dy * dy < minDist * minDist) {
        return false;
      }
    }

    // Evitar solapamiento con bloques sólidos de cobertura
    for (let i = 0; i < PVP_ARENA_COVER_BLOCKS.length; i += 1) {
      const blk = PVP_ARENA_COVER_BLOCKS[i];
      const minDist = radius + blk.radius + limits.blockClearancePx;
      const dx = x - blk.x;
      const dy = y - blk.y;
      if (dx * dx + dy * dy < minDist * minDist) {
        return false;
      }
    }

    return true;
  }

  private spawnInitialMeteorites(): void {
    this.meteorites.clear();
    this.meteoriteContactCooldownUntil.clear();
    this.meteoriteRespawnAccMs = 0;
    const count = METEORITE_SPAWN_LIMITS.PVP.targetCount;
    for (let i = 0; i < count; i += 1) {
      const tier = pickRandomMeteoriteTier('PVP');
      this.spawnPvpMeteorite(tier);
    }
  }

  private spawnPvpMeteorite(
    tier: MeteoriteTier,
    options?: {
      x?: number;
      y?: number;
      color?: MeteoriteColor;
      vx?: number;
      vy?: number;
    }
  ): PvpEngineMeteorite {
    const variant = pickMeteoriteVariant(tier, options?.color);
    const tierStats = METEORITE_TIER_STATS[tier];
    const maxHp = getMeteoriteMaxHp(tier, 'PVP');

    let spawnX = options?.x;
    let spawnY = options?.y;
    if (spawnX === undefined || spawnY === undefined) {
      let chosenX = PVP_ARENA_WIDTH * 0.5;
      let chosenY = 180;
      for (let attempt = 0; attempt < 48; attempt += 1) {
        const cx = 140 + Math.random() * (PVP_ARENA_WIDTH - 280);
        const cy = 90 + Math.random() * (PVP_ARENA_HEIGHT - 180);
        if (this.isPvpMeteoritePositionValid(cx, cy, tierStats.radiusPx)) {
          chosenX = cx;
          chosenY = cy;
          break;
        }
      }
      spawnX = chosenX;
      spawnY = chosenY;
    }

    const driftAngle = Math.random() * Math.PI * 2;
    const driftSpeed =
      (tierStats.driftSpeedMinPx +
        Math.random() * (tierStats.driftSpeedMaxPx - tierStats.driftSpeedMinPx)) *
      0.85;
    const rotDir = Math.random() < 0.5 ? -1 : 1;

    const id = `pm_${++this.meteoriteCounter}`;
    const meteor: PvpEngineMeteorite = {
      id,
      variantKey: variant.variantKey,
      tier,
      color: variant.color,
      x: Math.round(spawnX * 10) / 10,
      y: Math.round(spawnY * 10) / 10,
      vx: options?.vx ?? Math.cos(driftAngle) * driftSpeed,
      vy: options?.vy ?? Math.sin(driftAngle) * driftSpeed,
      rotation: Math.round(Math.random() * Math.PI * 2 * 1000) / 1000,
      rotSpeed: (0.3 + Math.random() * 0.7) * tierStats.rotSpeedMaxRad * rotDir,
      radius: tierStats.radiusPx,
      hp: maxHp,
      maxHp,
    };
    this.meteorites.set(id, meteor);
    return meteor;
  }

  private stepMeteorites(deltaMs: number): void {
    const dtSec = deltaMs / 1000;
    const limits = METEORITE_SPAWN_LIMITS.PVP;

    this.meteorites.forEach((meteor) => {
      if (meteor.hp <= 0) return;

      let nx = meteor.x + meteor.vx * dtSec;
      let ny = meteor.y + meteor.vy * dtSec;

      const margin = meteor.radius + 20;
      if (nx < margin) {
        nx = margin;
        meteor.vx = Math.abs(meteor.vx);
      } else if (nx > PVP_ARENA_WIDTH - margin) {
        nx = PVP_ARENA_WIDTH - margin;
        meteor.vx = -Math.abs(meteor.vx);
      }
      if (ny < margin) {
        ny = margin;
        meteor.vy = Math.abs(meteor.vy);
      } else if (ny > PVP_ARENA_HEIGHT - margin) {
        ny = PVP_ARENA_HEIGHT - margin;
        meteor.vy = -Math.abs(meteor.vy);
      }

      // Rebotar suavemente contra bloques sólidos de cobertura
      for (let i = 0; i < PVP_ARENA_COVER_BLOCKS.length; i += 1) {
        const blk = PVP_ARENA_COVER_BLOCKS[i];
        const minDist = meteor.radius + blk.radius + 8;
        const dx = nx - blk.x;
        const dy = ny - blk.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < minDist * minDist) {
          const dist = Math.sqrt(distSq) || 0.001;
          const ox = dx / dist;
          const oy = dy / dist;
          nx = blk.x + ox * minDist;
          ny = blk.y + oy * minDist;
          const speed = Math.hypot(meteor.vx, meteor.vy) || 22;
          meteor.vx = ox * speed;
          meteor.vy = oy * speed;
        }
      }

      // Mantener fuera de zonas seguras PVP
      for (let i = 0; i < PVP_SAFE_ZONES.length; i += 1) {
        const z = PVP_SAFE_ZONES[i];
        const pad = meteor.radius + 26;
        if (
          nx >= z.x - pad &&
          nx <= z.x + z.width + pad &&
          ny >= z.y - pad &&
          ny <= z.y + z.height + pad
        ) {
          const pushDirX = z.slotIndex === 0 ? 1 : -1;
          nx = z.slotIndex === 0 ? z.x + z.width + pad : z.x - pad;
          meteor.vx = Math.abs(meteor.vx) * pushDirX;
        }
      }

      meteor.x = Math.round(nx * 10) / 10;
      meteor.y = Math.round(ny * 10) / 10;
      meteor.rotation = normalizeAngleRad(meteor.rotation + meteor.rotSpeed * dtSec);
    });

    this.meteoriteRespawnAccMs += deltaMs;
    if (this.meteoriteRespawnAccMs >= limits.respawnIntervalMs) {
      this.meteoriteRespawnAccMs = 0;
      if (this.meteorites.size < limits.targetCount) {
        const tier = pickRandomMeteoriteTier('PVP');
        this.spawnPvpMeteorite(tier);
      }
    }
  }

  private buildPvpMeteoriteObstacles(): readonly SpaceBlockObstacle[] {
    const buf = this.meteorObstaclesScratch;
    buf.length = 0;
    this.meteorites.forEach((meteor) => {
      if (meteor.hp <= 0) return;
      buf.push({
        id: meteor.id,
        x: meteor.x,
        y: meteor.y,
        radius: meteor.radius,
      });
    });
    return buf;
  }

  private resolveAllShipsAgainstMeteorites(): void {
    if (this.phase !== 'IN_GAME' || this.meteorites.size === 0) return;
    const shipsList = Array.from(this.ships.values());
    for (let i = 0; i < shipsList.length; i += 1) {
      if ((this.phase as PvpPhase) !== 'IN_GAME') return;
      const ship = shipsList[i];
      if (!ship.alive || ship.inSafeZone) continue;
      this.resolveShipAgainstMeteorites(ship, ship.x, ship.y);
    }
  }

  private resolveShipAgainstMeteorites(
    ship: PvpEngineShip,
    prevX: number,
    prevY: number
  ): void {
    if (
      this.phase !== 'IN_GAME' ||
      !ship.alive ||
      ship.inSafeZone ||
      this.meteorites.size === 0
    ) {
      return;
    }

    const obstacles = this.buildPvpMeteoriteObstacles();
    if (obstacles.length === 0) return;

    const res = resolveEntityAgainstSpaceBlocks(
      prevX,
      prevY,
      ship.x,
      ship.y,
      PVP_PLAYER_RADIUS,
      ship.vx,
      ship.vy,
      obstacles,
      METEORITE_PLAYER_OBSTACLE_SHARE,
      METEORITE_CONTACT_KNOCKBACK_IMPULSE
    );

    if (!res.collided) return;

    // Re-validar contra bloques sólidos de cobertura y límites del mapa para no incrustar la nave
    const coverRes = resolveEntityAgainstSpaceBlocks(
      res.x,
      res.y,
      res.x,
      res.y,
      PVP_PLAYER_RADIUS,
      res.vx,
      res.vy,
      PVP_ARENA_COVER_BLOCKS,
      0,
      0
    );
    const boundedShip = clampCircleWithinRect(
      coverRes.x,
      coverRes.y,
      PVP_PLAYER_RADIUS,
      PVP_ARENA_WIDTH,
      PVP_ARENA_HEIGHT,
      coverRes.vx,
      coverRes.vy
    );

    ship.x = boundedShip.x;
    ship.y = boundedShip.y;
    ship.vx = boundedShip.vx;
    ship.vy = boundedShip.vy;

    for (let i = 0; i < res.impacts.length; i += 1) {
      if ((this.phase as PvpPhase) !== 'IN_GAME' || !ship.alive) return;
      const impact = res.impacts[i];
      const meteor = this.meteorites.get(impact.blockId);
      if (!meteor || meteor.hp <= 0) continue;

      // 1. Empuje sólido e impulso al meteorito respetando bordes, bloques y zonas seguras
      let mx = meteor.x + impact.blockDeltaX;
      let my = meteor.y + impact.blockDeltaY;
      const margin = meteor.radius + 20;
      mx = clamp(mx, margin, PVP_ARENA_WIDTH - margin);
      my = clamp(my, margin, PVP_ARENA_HEIGHT - margin);

      for (let b = 0; b < PVP_ARENA_COVER_BLOCKS.length; b += 1) {
        const blk = PVP_ARENA_COVER_BLOCKS[b];
        const minDist = meteor.radius + blk.radius + 6;
        const dx = mx - blk.x;
        const dy = my - blk.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < minDist * minDist) {
          const dist = Math.sqrt(distSq) || 0.001;
          mx = blk.x + (dx / dist) * minDist;
          my = blk.y + (dy / dist) * minDist;
        }
      }

      for (let zIdx = 0; zIdx < PVP_SAFE_ZONES.length; zIdx += 1) {
        const z = PVP_SAFE_ZONES[zIdx];
        const pad = meteor.radius + 24;
        if (
          mx >= z.x - pad &&
          mx <= z.x + z.width + pad &&
          my >= z.y - pad &&
          my <= z.y + z.height + pad
        ) {
          mx = z.slotIndex === 0 ? z.x + z.width + pad : z.x - pad;
        }
      }

      meteor.x = Math.round(mx * 10) / 10;
      meteor.y = Math.round(my * 10) / 10;
      meteor.vx = clamp(meteor.vx + impact.blockImpulseVx, -220, 220);
      meteor.vy = clamp(meteor.vy + impact.blockImpulseVy, -220, 220);

      // 2. Daño mutuo con cooldown independiente por par (nave, meteorito)
      const pairKey = `${ship.sessionId}:${meteor.id}`;
      const cooldownUntil = this.meteoriteContactCooldownUntil.get(pairKey) ?? 0;
      if (this.elapsedInGameMs < cooldownUntil) continue;
      this.meteoriteContactCooldownUntil.set(
        pairKey,
        this.elapsedInGameMs + METEORITE_CONTACT_COOLDOWN_MS
      );

      const tierStats =
        METEORITE_TIER_STATS[meteor.tier] ?? METEORITE_TIER_STATS.MED;
      const pushAngle = Math.atan2(-impact.normalY, -impact.normalX);

      // Daño leve propio al meteorito por el choque
      this.damageMeteorite(
        meteor.id,
        tierStats.selfContactDamage,
        ship,
        pushAngle
      );

      // Daño por contacto a la nave (respeta escudo de reaparición, habilidad Aegis, escudo pasivo y HP)
      if (!isPointInPvpSafeZone(ship.x, ship.y)) {
        this.applyDamageToShip(
          undefined,
          ship,
          tierStats.contactDamage,
          'HIT'
        );
      }
    }
  }

  public damageMeteorite(
    meteorId: string,
    rawDamage: number,
    attacker: PvpEngineShip | undefined,
    hitAngleRad: number = 0
  ): boolean {
    const meteor = this.meteorites.get(meteorId);
    if (!meteor || meteor.hp <= 0) return false;

    const dmg = Math.max(1, Math.round(rawDamage));
    meteor.hp = Math.max(0, meteor.hp - dmg);

    if (meteor.hp > 0) {
      this.onCombatEvent({
        kind: 'METEORITE_HIT',
        x: meteor.x,
        y: meteor.y,
        actorSessionId: attacker?.sessionId ?? '',
        damage: dmg,
        radius: meteor.radius,
        meteoriteColor: meteor.color,
      });
      return false;
    }

    const deathX = meteor.x;
    const deathY = meteor.y;
    const tier = meteor.tier;
    const color = meteor.color;
    const tierStats = METEORITE_TIER_STATS[tier];
    const loot = rollMeteoriteLoot('PVP', tier, color);

    if (attacker && attacker.alive) {
      attacker.credits += loot.pvpCredits;
      if (loot.pvpShieldRestore > 0) {
        attacker.shield = Math.min(
          attacker.maxShield,
          attacker.shield + loot.pvpShieldRestore
        );
      }
      if (loot.pvpBonusAmmoType && loot.pvpBonusAmmoAmount > 0) {
        const ammoCfg = PVP_AMMO_CONFIGS[loot.pvpBonusAmmoType];
        attacker.ammoReserves[loot.pvpBonusAmmoType] = Math.min(
          ammoCfg.maxReserve,
          attacker.ammoReserves[loot.pvpBonusAmmoType] + loot.pvpBonusAmmoAmount
        );
      }
    }

    this.onCombatEvent({
      kind: 'METEORITE_DESTROYED',
      x: deathX,
      y: deathY,
      actorSessionId: attacker?.sessionId ?? '',
      radius: tierStats.radiusPx,
      label: loot.label,
      meteoriteColor: color,
    });

    this.meteorites.delete(meteorId);

    if (
      tierStats.splitIntoTier &&
      tierStats.splitCount > 0 &&
      this.meteorites.size + tierStats.splitCount <=
        METEORITE_SPAWN_LIMITS.PVP.maxCountWithSplits
    ) {
      const splitStats = METEORITE_TIER_STATS[tierStats.splitIntoTier];
      for (let i = 0; i < tierStats.splitCount; i += 1) {
        const spreadAngle =
          hitAngleRad + (i === 0 ? 1 : -1) * (0.65 + Math.random() * 0.5);
        const speed =
          splitStats.driftSpeedMinPx +
          Math.random() * (splitStats.driftSpeedMaxPx - splitStats.driftSpeedMinPx);
        this.spawnPvpMeteorite(tierStats.splitIntoTier, {
          x: clamp(
            deathX + Math.cos(spreadAngle) * (splitStats.radiusPx + 12),
            splitStats.radiusPx + 24,
            PVP_ARENA_WIDTH - splitStats.radiusPx - 24
          ),
          y: clamp(
            deathY + Math.sin(spreadAngle) * (splitStats.radiusPx + 12),
            splitStats.radiusPx + 24,
            PVP_ARENA_HEIGHT - splitStats.radiusPx - 24
          ),
          color,
          vx: Math.cos(spreadAngle) * speed,
          vy: Math.sin(spreadAngle) * speed,
        });
      }
    }

    return true;
  }
}
