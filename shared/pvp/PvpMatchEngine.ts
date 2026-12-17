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
import { clamp, clampCircleWithinRect, normalizeVector } from '../math/GeometryMath';
import {
  normalizeAngleRad,
  shortestAngleDeltaRad,
  stepTankMovement,
} from '../math/PlayerPhysicsMath';
import {
  checkProjectileAgainstSpaceBlocks,
  resolveEntityAgainstSpaceBlocks,
} from '../math/SolidBlockPhysics';
import { resolveCircleAgainstSolidCircle } from '../math/StationCollisionMath';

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
  selectedAmmo: PvpAmmoType;
  ammoReserves: PvpEngineAmmoReserves;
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

export interface PvpEngineInputState {
  seq: number;
  moveX: number;
  moveY: number;
  aimAngle: number;
  firing: boolean;
  fireCooldownMs: number;
  forfeited: boolean;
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
}

export interface PvpMatchEngineCallbacks {
  readonly onCombatEvent?: (event: PvpCombatEventPayload) => void;
  readonly onMatchEnd?: (
    reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT'
  ) => void;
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

  private readonly onCombatEvent: (event: PvpCombatEventPayload) => void;
  private readonly onMatchEnd: (
    reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT'
  ) => void;

  private projectileCounter = 0;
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
  private readonly singleTargetObstacle = [
    { id: '', x: 0, y: 0, radius: PVP_PLAYER_RADIUS },
  ];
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
  }

  public addParticipant(options: {
    sessionId: string;
    name: string;
    slotIndex: 0 | 1;
    accountId?: string;
    isAuthenticated?: boolean;
  }): PvpEngineShip {
    const spawn = PVP_PRIMARY_SPAWN_POINTS[options.slotIndex];
    const derived = computePvpShipDerivedStats('STANDARD', INITIAL_PVP_UPGRADE_TIERS);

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
      selectedAmmo: 'NORMAL',
      ammoReserves: {
        RICOCHET: 0,
        AREA: 0,
        STICKY: 0,
      },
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
    });

    return ship;
  }

  public removeParticipant(sessionId: string): void {
    this.ships.delete(sessionId);
    this.inputs.delete(sessionId);
  }

  public startCountdown(skipCountdown = false): void {
    this.ended = false;
    this.roundNumber = 1;
    this.remainingTimeMs = PVP_MATCH_DURATION_MS;
    this.pauseRemainingMs = 0;
    this.lastEliminatedSessionId = '';
    this.lastKillerSessionId = '';
    this.projectiles.clear();

    this.ships.forEach((ship) => {
      this.commitPendingUpgradesForShip(ship);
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

  public setParticipantInput(
    sessionId: string,
    input: PvpClientInputMessage
  ): void {
    const runtime = this.inputs.get(sessionId);
    if (!runtime) return;
    if (input.seq > 0 && input.seq < runtime.seq) return;
    runtime.seq = Math.max(runtime.seq, Math.floor(input.seq));
    runtime.moveX = Number.isFinite(input.moveX) ? clamp(input.moveX, -1, 1) : 0;
    runtime.moveY = Number.isFinite(input.moveY) ? clamp(input.moveY, -1, 1) : 0;
    runtime.aimAngle = Number.isFinite(input.aimAngle)
      ? normalizeAngleRad(input.aimAngle)
      : runtime.aimAngle;
    runtime.firing = input.firing === true;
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

    if (hint) {
      if (typeof hint.aimAngle === 'number' && Number.isFinite(hint.aimAngle)) {
        const normalizedAim = normalizeAngleRad(hint.aimAngle);
        runtime.aimAngle = normalizedAim;
        ship.aimAngle = normalizedAim;
      }
      if (typeof hint.moveX === 'number' && Number.isFinite(hint.moveX)) {
        runtime.moveX = clamp(hint.moveX, -1, 1);
      }
      if (typeof hint.moveY === 'number' && Number.isFinite(hint.moveY)) {
        runtime.moveY = clamp(hint.moveY, -1, 1);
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
      const hasMove = Math.hypot(runtime.moveX, runtime.moveY) > 0.1;
      const dirX = hasMove ? runtime.moveX : Math.cos(ship.aimAngle);
      const dirY = hasMove ? runtime.moveY : Math.sin(ship.aimAngle);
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

    if (hint && typeof hint.aimAngle === 'number' && Number.isFinite(hint.aimAngle)) {
      const normalizedAim = normalizeAngleRad(hint.aimAngle);
      ship.aimAngle = normalizedAim;
      const runtime = this.inputs.get(sessionId);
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
   * Las mejoras y tanques se aplican automáticamente al finalizar la pausa de 7 s.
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
        message: 'La tienda táctica solo está disponible durante la pausa de 7 s.',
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

    return {
      ok: true,
      itemId,
      message: `${item.name} Nv.${currentTier + 1} listo para la siguiente ronda.`,
      remainingCredits: ship.credits,
    };
  }

  public step(deltaMs: number): void {
    const safeDelta = Math.max(0, Math.min(deltaMs, 100));
    if (safeDelta <= 0) return;

    if (this.phase === 'MATCHMAKING' || this.phase === 'FINISHED') {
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
    this.remainingTimeMs = Math.max(0, this.remainingTimeMs - safeDelta);

    if (this.remainingTimeMs <= 0.001) {
      this.remainingTimeMs = 0;
      this.finishMatch('TIME_EXPIRED');
      return;
    }

    this.stepShipsInCombat(safeDelta);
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
    };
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

  private commitPendingUpgradesForShip(ship: PvpEngineShip): void {
    ship.activeTankId = ship.pendingTankId;
    ship.activeUpgrades = { ...ship.pendingUpgrades };
    ship.derived = computePvpShipDerivedStats(ship.activeTankId, ship.activeUpgrades);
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

      const rt = this.inputs.get(ship.sessionId);
      if (rt) {
        rt.fireCooldownMs = 0;
        rt.firing = false;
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
    this.pauseRemainingMs = 0;
    this.phase = 'IN_GAME';

    this.ships.forEach((ship) => {
      // Aplicar mejoras y tanques comprados durante los 7 s justo al reanudar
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
    const halfArc = PVP_LASER_PARRY_CONFIG.baseArcHalfAngleRad + 0.16;

    this.projectiles.forEach((proj) => {
      if (proj.stuck) return;
      if (proj.ownerSessionId === ship.sessionId) return;

      const dx = proj.x - ship.x;
      const dy = proj.y - ship.y;
      const dist = Math.hypot(dx, dy);
      if (dist > reach + proj.radius + 10) return;

      const angleToProj = Math.atan2(dy, dx);
      const angleDiff = Math.abs(
        shortestAngleDeltaRad(ship.laserAimAngle, angleToProj)
      );
      const closeInFront =
        dist <= PVP_PLAYER_RADIUS + proj.radius + 24 && angleDiff <= Math.PI * 0.65;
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
        if (distNext <= candidate.derived.laserReachPx + proj.radius + 10) {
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

      // 2d. Impacto contra nave rival
      let hitTarget: PvpEngineShip | null = null;
      let hitPointX = nextX;
      let hitPointY = nextY;

      this.ships.forEach((candidate) => {
        if (hitTarget) return;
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
        if (targetHit) {
          hitTarget = candidate;
          hitPointX = targetHit.hitX;
          hitPointY = targetHit.hitY;
        }
      });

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
}
