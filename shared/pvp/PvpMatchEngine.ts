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
  type PvpAmmoType,
  type PvpClientInputMessage,
  type PvpCombatEventPayload,
  type PvpDerivedShipStats,
  type PvpPhase,
  type PvpShopItemId,
  type PvpShopPurchaseResult,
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
  laserCooldownRemainingMs: number;
  laserActiveRemainingMs: number;
  parryWindowRemainingMs: number;
  laserAimAngle: number;
  laserMeleeHitApplied: boolean;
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
  private readonly laserSwingsBySession: Record<string, number> = {};
  private readonly parriesBySession: Record<string, number> = {};
  private bouncesCount = 0;
  private areaExplosionsCount = 0;
  private stickyAttachmentsCount = 0;
  private stickyDetonationsCount = 0;
  private blockCollisionsBlocked = 0;
  private projectileBlockHits = 0;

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
      laserCooldownRemainingMs: 0,
      laserActiveRemainingMs: 0,
      parryWindowRemainingMs: 0,
      laserAimAngle: spawn.angle,
      laserMeleeHitApplied: false,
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
      ship.laserCooldownRemainingMs = 0;
      ship.laserActiveRemainingMs = 0;
      ship.parryWindowRemainingMs = 0;
      ship.laserMeleeHitApplied = false;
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

  public requestDash(sessionId: string): boolean {
    if (this.phase !== 'IN_GAME') return false;
    const ship = this.ships.get(sessionId);
    const runtime = this.inputs.get(sessionId);
    if (!ship || !runtime || !ship.alive || ship.inSafeZone) return false;
    if (ship.dashCooldownRemainingMs > 0) return false;

    const hasMove = Math.hypot(runtime.moveX, runtime.moveY) > 0.1;
    const dirX = hasMove ? runtime.moveX : Math.cos(ship.aimAngle);
    const dirY = hasMove ? runtime.moveY : Math.sin(ship.aimAngle);
    const mag = Math.hypot(dirX, dirY) || 1;

    ship.vx = (dirX / mag) * PVP_COMBAT_CONFIG.dashImpulseSpeed;
    ship.vy = (dirY / mag) * PVP_COMBAT_CONFIG.dashImpulseSpeed;
    ship.dashCooldownRemainingMs = ship.derived.dashCooldownMs;

    this.dashesBySession[sessionId] = (this.dashesBySession[sessionId] ?? 0) + 1;

    this.onCombatEvent({
      kind: 'DASH',
      x: ship.x,
      y: ship.y,
      actorSessionId: sessionId,
    });
    return true;
  }

  /**
   * Activa el Láser de Combate Cuerpo a Cuerpo + Ventana de Parry de precisión.
   */
  public requestLaser(sessionId: string): boolean {
    if (this.phase !== 'IN_GAME') return false;
    const ship = this.ships.get(sessionId);
    if (!ship || !ship.alive || ship.inSafeZone) return false;
    if (ship.laserCooldownRemainingMs > 0) return false;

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
      ship.laserCooldownRemainingMs = 0;
      ship.laserActiveRemainingMs = 0;
      ship.parryWindowRemainingMs = 0;
      ship.laserMeleeHitApplied = false;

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
      ship.laserCooldownRemainingMs = 0;
      ship.laserActiveRemainingMs = 0;
      ship.parryWindowRemainingMs = 0;
      ship.laserMeleeHitApplied = false;

      this.onCombatEvent({
        kind: 'ROUND_RESUME',
        x: ship.x,
        y: ship.y,
        actorSessionId: ship.sessionId,
      });
    });
  }

  private stepShipsInCombat(deltaMs: number): void {
    const shipsList = Array.from(this.ships.values());

    for (const ship of shipsList) {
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

      // Física sólida compartida sin modificaciones
      const blockRes = resolveEntityAgainstSpaceBlocks(
        prevX,
        prevY,
        stepped.x,
        stepped.y,
        PVP_PLAYER_RADIUS,
        stepped.vx,
        stepped.vy,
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
      ship.hullRotation = stepped.hullRotation;
      ship.aimAngle = stepped.aimAngle;
      ship.lastProcessedInputSeq = runtime.seq;
      ship.inSafeZone = false;

      // Procesar parry activo y láser cuerpo a cuerpo
      if (ship.parryWindowRemainingMs > 0) {
        this.processParryDeflectionsForShip(ship);
      }
      if (ship.laserActiveRemainingMs > 0 && !ship.laserMeleeHitApplied) {
        this.processLaserMeleeHitForShip(ship);
        if ((this.phase as PvpPhase) !== 'IN_GAME') return;
      }

      // Disparo de proyectiles (no disparar durante los primeros ms del golpe láser)
      if (runtime.firing && runtime.fireCooldownMs <= 0) {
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

        for (const s of [a, b]) {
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

    runtime.fireCooldownMs = Math.max(
      110,
      Math.round(ammoCfg.fireCooldownMs * ship.derived.fireCooldownMultiplier)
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
    const toRemove: string[] = [];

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

        const targetHit = checkProjectileAgainstSpaceBlocks(
          prevX,
          prevY,
          nextX,
          nextY,
          proj.radius,
          [
            {
              id: candidate.sessionId,
              x: candidate.x,
              y: candidate.y,
              radius: PVP_PLAYER_RADIUS,
            },
          ]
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
    const blastRadius = cfg.explosionRadius;
    this.areaExplosionsCount += 1;

    this.onCombatEvent({
      kind: 'EXPLOSION',
      x: cx,
      y: cy,
      actorSessionId: proj.ownerSessionId,
      radius: blastRadius,
      ammoType: 'AREA',
    });

    if (this.phase !== 'IN_GAME') return;

    const attacker = this.ships.get(proj.ownerSessionId);
    this.ships.forEach((candidate) => {
      if ((this.phase as PvpPhase) !== 'IN_GAME') return;
      if (candidate.sessionId === proj.ownerSessionId) return;
      if (!candidate.alive || candidate.inSafeZone) return;
      if (isPointInPvpSafeZone(candidate.x, candidate.y)) return;

      const dist = Math.hypot(candidate.x - cx, candidate.y - cy);
      const effectiveDist = Math.max(0, dist - PVP_PLAYER_RADIUS);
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
    if (victim.shield > 0 && remainingDamage > 0) {
      shieldAbsorbed = Math.min(victim.shield, remainingDamage);
      victim.shield = Math.max(0, victim.shield - shieldAbsorbed);
      remainingDamage -= shieldAbsorbed;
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
