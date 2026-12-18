import { randomBytes } from 'node:crypto';
import { Room, type Client } from 'colyseus';
import {
  PVP_AMMO_ORDER,
  PVP_ARENA_COVER_BLOCKS,
  PVP_ARENA_HEIGHT,
  PVP_ARENA_WIDTH,
  PVP_CLIENT_MESSAGES,
  PVP_FIXED_TICK_MS,
  PVP_MATCH_DURATION_MS,
  PVP_MAX_PLAYERS,
  PVP_PATCH_RATE_MS,
  PVP_PREMATCH_COUNTDOWN_MS,
  PVP_SERVER_MESSAGES,
  PVP_SHOP_ITEMS_BY_ID,
  PVP_TARGET_KILLS,
  resolvePvpRewardsForPair,
  type PvpActionHintMessage,
  type PvpAmmoType,
  type PvpClientInputMessage,
  type PvpCombatEventPayload,
  type PvpMatchResultPayload,
  type PvpPlayerMatchResult,
  type PvpShopItemId,
} from '../../shared/config/PvpConfig';
import { clamp } from '../../shared/math/GeometryMath';
import { normalizeAngleRad } from '../../shared/math/PlayerPhysicsMath';
import { PvpMatchEngine } from '../../shared/pvp/PvpMatchEngine';
import { sanitizePlayerName } from '../../shared/protocol/GameProtocol';
import {
  AuthServiceError,
  getSharedAccountAuthService,
  type AccountAuthService,
  type VerifiedSessionContext,
} from '../auth/AccountAuthService';
import { SlidingWindowRateLimiter } from '../validation/MessageValidator';
import {
  PvpBlockSchema,
  PvpMeteoriteSchema,
  PvpPlayerSchema,
  PvpProjectileSchema,
  PvpRoomState,
} from '../schema/PvpRoomState';

function generatePvpMatchId(): string {
  return `pvp_${Date.now().toString(36)}_${randomBytes(6).toString('hex')}`;
}

function parsePvpInput(raw: unknown): PvpClientInputMessage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const seq =
    typeof obj.seq === 'number' && Number.isFinite(obj.seq)
      ? Math.max(0, Math.floor(obj.seq))
      : 0;
  const moveX =
    typeof obj.moveX === 'number' && Number.isFinite(obj.moveX)
      ? clamp(obj.moveX, -1, 1)
      : 0;
  const moveY =
    typeof obj.moveY === 'number' && Number.isFinite(obj.moveY)
      ? clamp(obj.moveY, -1, 1)
      : 0;
  const aimAngle =
    typeof obj.aimAngle === 'number' && Number.isFinite(obj.aimAngle)
      ? normalizeAngleRad(obj.aimAngle)
      : 0;
  const firing = obj.firing === true;
  return { seq, moveX, moveY, aimAngle, firing };
}

function parseAmmoType(raw: unknown): PvpAmmoType | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = (raw as Record<string, unknown>).ammoType;
  if (
    typeof candidate === 'string' &&
    (PVP_AMMO_ORDER as readonly string[]).includes(candidate)
  ) {
    return candidate as PvpAmmoType;
  }
  return null;
}

function parseShopItemId(raw: unknown): PvpShopItemId | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = (raw as Record<string, unknown>).itemId;
  if (typeof candidate === 'string' && candidate in PVP_SHOP_ITEMS_BY_ID) {
    return candidate as PvpShopItemId;
  }
  return null;
}

function parseActionHint(raw: unknown): PvpActionHintMessage | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const moveX =
    typeof obj.moveX === 'number' && Number.isFinite(obj.moveX)
      ? clamp(obj.moveX, -1, 1)
      : undefined;
  const moveY =
    typeof obj.moveY === 'number' && Number.isFinite(obj.moveY)
      ? clamp(obj.moveY, -1, 1)
      : undefined;
  const aimAngle =
    typeof obj.aimAngle === 'number' && Number.isFinite(obj.aimAngle)
      ? normalizeAngleRad(obj.aimAngle)
      : undefined;
  if (moveX === undefined && moveY === undefined && aimAngle === undefined) {
    return undefined;
  }
  return { moveX, moveY, aimAngle };
}

/**
 * Sala autoritativa ONLINE PVP 1 vs 1 (Colyseus) respaldada por `PvpMatchEngine`.
 *
 * Garantías autoritativas del servidor:
 *  - Estrictamente 2 jugadores (1 vs 1) con bloqueo automático (`lock()`) al llenarse.
 *  - Victoria inmediata al alcanzar 10 eliminaciones o al expirar 02:30 (empate si igualados).
 *  - Pausa sincronizada de 7 s tras cada eliminación en zonas seguras opuestas con tienda táctica.
 *  - Validación exclusiva en servidor de impactos, parries, láser, rebotes, daño de área,
 *    detonación de balas pegadizas a 1.0 s, créditos temporales, compras y recompensas.
 *  - Recompensas idempotentes exclusivas de PVP ONLINE:
 *      Ganador: +1 punto de victoria, +100 Estelas
 *      Perdedor: +0 puntos de victoria, +40 Estelas
 *      Empate: +0 puntos de victoria, +20 Estelas cada uno
 */
export class PvpArenaRoom extends Room<{ state: PvpRoomState }> {
  private static readonly activeRoomsById = new Map<string, PvpArenaRoom>();

  public static getActiveRoomById(roomId: string): PvpArenaRoom | undefined {
    return PvpArenaRoom.activeRoomsById.get(roomId);
  }

  private readonly authService: AccountAuthService = getSharedAccountAuthService();
  private readonly inputRateLimiter = new SlidingWindowRateLimiter(75, 1000);
  private readonly actionRateLimiter = new SlidingWindowRateLimiter(30, 1000);

  private engine!: PvpMatchEngine;
  private settlementPromise: Promise<PvpMatchResultPayload> | null = null;
  private finalResultPayload: PvpMatchResultPayload | null = null;
  private simulationAccumulatorMs = 0;
  private readonly seenPlayersScratch = new Set<string>();
  private readonly seenProjectilesScratch = new Set<string>();
  private readonly seenMeteoritesScratch = new Set<string>();
  private readonly ownedTanksCsvCache = new Map<string, { size: number; csv: string }>();

  public async onCreate(): Promise<void> {
    this.maxClients = PVP_MAX_PLAYERS;
    this.autoDispose = true;
    this.patchRate = PVP_PATCH_RATE_MS;

    await this.setPrivate(false);

    const matchId = generatePvpMatchId();
    this.engine = new PvpMatchEngine(matchId, {
      onCombatEvent: (evt) => this.broadcastCombatEvent(evt),
      onMatchEnd: (reason) => {
        void this.settleMatchRewardsOnce(reason);
      },
    });

    const state = new PvpRoomState();
    state.matchId = matchId;
    state.phase = 'MATCHMAKING';
    state.maxPlayers = PVP_MAX_PLAYERS;
    state.targetKills = PVP_TARGET_KILLS;
    state.roundNumber = 1;
    state.worldWidth = PVP_ARENA_WIDTH;
    state.worldHeight = PVP_ARENA_HEIGHT;
    state.matchDurationMs = PVP_MATCH_DURATION_MS;
    state.remainingTimeMs = PVP_MATCH_DURATION_MS;
    state.countdownRemainingMs = PVP_PREMATCH_COUNTDOWN_MS;
    state.pauseRemainingMs = 0;
    state.outcomeType = 'NONE';
    state.winnerSessionId = '';
    state.rewardsSettled = false;

    for (const blockSpec of PVP_ARENA_COVER_BLOCKS) {
      const blk = new PvpBlockSchema();
      blk.id = blockSpec.id;
      blk.shape = blockSpec.shape;
      blk.x = blockSpec.x;
      blk.y = blockSpec.y;
      blk.radius = blockSpec.radius;
      blk.fillHex = blockSpec.fillHex;
      blk.strokeHex = blockSpec.strokeHex;
      state.blocks.set(blk.id, blk);
    }

    this.setState(state);
    PvpArenaRoom.activeRoomsById.set(this.roomId, this);

    this.onMessage(PVP_CLIENT_MESSAGES.INPUT, (client, rawMessage) => {
      if (!this.inputRateLimiter.allow(client.sessionId)) return;
      const parsed = parsePvpInput(rawMessage);
      if (!parsed) return;
      this.engine.setParticipantInput(client.sessionId, parsed);
    });

    this.onMessage(PVP_CLIENT_MESSAGES.DASH, (client, rawMessage) => {
      if (!this.actionRateLimiter.allow(client.sessionId)) return;
      this.engine.requestDash(client.sessionId, parseActionHint(rawMessage));
      this.syncEngineToSchema();
    });

    this.onMessage(PVP_CLIENT_MESSAGES.LASER, (client, rawMessage) => {
      if (!this.actionRateLimiter.allow(client.sessionId)) return;
      this.engine.requestLaser(client.sessionId, parseActionHint(rawMessage));
      this.syncEngineToSchema();
    });

    this.onMessage(PVP_CLIENT_MESSAGES.ABILITY, (client, rawMessage) => {
      if (!this.actionRateLimiter.allow(client.sessionId)) return;
      this.engine.requestAbility(client.sessionId, parseActionHint(rawMessage));
      this.syncEngineToSchema();
    });

    this.onMessage(PVP_CLIENT_MESSAGES.SELECT_AMMO, (client, rawMessage) => {
      if (!this.actionRateLimiter.allow(client.sessionId)) return;
      const ammoType = parseAmmoType(rawMessage);
      if (!ammoType) return;
      this.engine.selectAmmo(client.sessionId, ammoType);
      this.syncEngineToSchema();
    });

    this.onMessage(PVP_CLIENT_MESSAGES.SHOP_BUY, (client, rawMessage) => {
      if (!this.actionRateLimiter.allow(client.sessionId)) return;
      const itemId = parseShopItemId(rawMessage);
      if (!itemId) return;
      const result = this.engine.purchaseShopItem(client.sessionId, itemId);
      this.syncEngineToSchema();
      client.send(PVP_SERVER_MESSAGES.SHOP_FEEDBACK, result);
    });

    this.setSimulationInterval((deltaMs) => {
      this.simulationAccumulatorMs += Math.min(deltaMs, 100);
      while (this.simulationAccumulatorMs >= PVP_FIXED_TICK_MS) {
        this.stepSimulation(PVP_FIXED_TICK_MS);
        this.simulationAccumulatorMs -= PVP_FIXED_TICK_MS;
      }
    }, PVP_FIXED_TICK_MS);
  }

  public async onAuth(
    _client: Client,
    rawOptions?: unknown
  ): Promise<VerifiedSessionContext | boolean> {
    if (
      this.engine.ships.size >= PVP_MAX_PLAYERS ||
      this.engine.phase === 'FINISHED'
    ) {
      throw new Error('PVP_ROOM_FULL');
    }

    const opts =
      rawOptions && typeof rawOptions === 'object' && !Array.isArray(rawOptions)
        ? (rawOptions as Record<string, unknown>)
        : {};

    const rawToken =
      typeof opts.accessToken === 'string' ? opts.accessToken.trim() : '';

    if (!rawToken && ('accountId' in opts || 'playerId' in opts)) {
      throw new Error('AUTH_IMPERSONATION_BLOCKED');
    }

    if (rawToken) {
      try {
        const verified =
          await this.authService.verifyAccessTokenAndLoadAccount(rawToken);
        let duplicateAccount = false;
        this.engine.ships.forEach((existing) => {
          if (
            existing.accountId &&
            existing.accountId === verified.account.accountId
          ) {
            duplicateAccount = true;
          }
        });
        if (duplicateAccount) {
          throw new Error('PVP_SAME_ACCOUNT_DUPLICATE');
        }
        return verified;
      } catch (err) {
        if (err instanceof Error && err.message === 'PVP_SAME_ACCOUNT_DUPLICATE') {
          throw err;
        }
        if (err instanceof AuthServiceError) {
          throw new Error(err.code);
        }
        throw new Error('AUTH_INVALID');
      }
    }

    return true;
  }

  public async onJoin(
    client: Client,
    rawOptions?: unknown,
    auth?: VerifiedSessionContext | boolean
  ): Promise<void> {
    if (this.engine.ships.size >= PVP_MAX_PLAYERS) {
      throw new Error('PVP_ROOM_FULL');
    }

    const verifiedAuth =
      auth && typeof auth === 'object' && 'account' in auth
        ? (auth as VerifiedSessionContext)
        : null;

    const opts =
      rawOptions && typeof rawOptions === 'object' && !Array.isArray(rawOptions)
        ? (rawOptions as Record<string, unknown>)
        : {};

    let slotIndex: 0 | 1 = 0;
    this.engine.ships.forEach((existing) => {
      if (existing.slotIndex === 0) {
        slotIndex = 1;
      }
    });

    const displayName = verifiedAuth
      ? verifiedAuth.account.username
      : sanitizePlayerName(opts.name, slotIndex + 1);

    this.engine.addParticipant({
      sessionId: client.sessionId,
      name: displayName,
      slotIndex,
      accountId: verifiedAuth ? verifiedAuth.account.accountId : '',
      isAuthenticated: Boolean(verifiedAuth),
    });

    if (this.engine.ships.size === PVP_MAX_PLAYERS) {
      await this.lock();
      this.engine.startCountdown(false);
    }

    this.syncEngineToSchema();
  }

  public async onLeave(client: Client): Promise<void> {
    const ship = this.engine.ships.get(client.sessionId);
    if (!ship) return;

    ship.connected = false;

    if (this.engine.phase === 'MATCHMAKING') {
      this.engine.removeParticipant(client.sessionId);
      this.state.players.delete(client.sessionId);
      return;
    }

    if (this.engine.phase === 'COUNTDOWN') {
      this.engine.removeParticipant(client.sessionId);
      this.state.players.delete(client.sessionId);
      this.engine.phase = 'MATCHMAKING';
      this.engine.countdownRemainingMs = PVP_PREMATCH_COUNTDOWN_MS;
      this.engine.remainingTimeMs = PVP_MATCH_DURATION_MS;
      this.syncEngineToSchema();
      await this.unlock();
      return;
    }

    if (
      this.engine.phase === 'IN_GAME' ||
      this.engine.phase === 'ROUND_PAUSE'
    ) {
      this.engine.markForfeitAndFinish(client.sessionId);
      this.syncEngineToSchema();
      await this.settleMatchRewardsOnce('OPPONENT_LEFT');
    }
  }

  public onDispose(): void {
    PvpArenaRoom.activeRoomsById.delete(this.roomId);
  }

  /**
   * Avanza la simulación autoritativa del servidor por `deltaMs`.
   */
  public stepSimulation(deltaMs: number): void {
    this.engine.step(deltaMs);
    this.syncEngineToSchema();
  }

  public getEngineForServerTest(): PvpMatchEngine {
    return this.engine;
  }

  public fastForwardClockForServerTest(
    advanceMs: number
  ): Promise<PvpMatchResultPayload | null> {
    if (this.engine.phase === 'COUNTDOWN') {
      const countdownStep = Math.min(
        advanceMs,
        this.engine.countdownRemainingMs + 50
      );
      this.stepSimulation(countdownStep);
      advanceMs = Math.max(0, advanceMs - countdownStep);
    }
    if (this.engine.phase === 'IN_GAME' && advanceMs > 0) {
      const nextRemaining = Math.max(0, this.engine.remainingTimeMs - advanceMs);
      this.engine.remainingTimeMs = Math.ceil(nextRemaining);
      if (nextRemaining <= 0) {
        this.engine.forceExpireTimerForTest();
        this.syncEngineToSchema();
        return this.settleMatchRewardsOnce('TIME_EXPIRED');
      }
      this.syncEngineToSchema();
    }
    return Promise.resolve(this.finalResultPayload);
  }

  public getFinalResultPayload(): PvpMatchResultPayload | null {
    return this.finalResultPayload;
  }

  public settleMatchRewardsOnce(
    reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT'
  ): Promise<PvpMatchResultPayload> {
    if (this.settlementPromise) {
      return this.settlementPromise;
    }

    this.engine.phase = 'FINISHED';
    this.engine.projectiles.clear();
    this.syncEngineToSchema();

    this.settlementPromise = this.executeSettlement(reason);
    return this.settlementPromise;
  }

  private async executeSettlement(
    reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT'
  ): Promise<PvpMatchResultPayload> {
    const participants = Array.from(this.engine.ships.values()).sort(
      (a, b) => a.slotIndex - b.slotIndex
    );

    const playerA = participants[0];
    const playerB = participants[1];

    const resolved =
      playerA && playerB
        ? resolvePvpRewardsForPair(
            {
              sessionId: playerA.sessionId,
              kills: playerA.kills,
              forfeited:
                this.engine.inputs.get(playerA.sessionId)?.forfeited === true,
            },
            {
              sessionId: playerB.sessionId,
              kills: playerB.kills,
              forfeited:
                this.engine.inputs.get(playerB.sessionId)?.forfeited === true,
            }
          )
        : {
            outcomeType: 'DRAW' as const,
            winnerSessionId: '',
            bySessionId: {},
          };

    this.state.outcomeType = resolved.outcomeType;
    this.state.winnerSessionId = resolved.winnerSessionId;

    const results: PvpPlayerMatchResult[] = [];
    for (const p of participants) {
      const grant = resolved.bySessionId[p.sessionId] ?? {
        outcome: 'DRAW' as const,
        victoryPoints: 0,
        estelas: 20,
      };

      let persistedToAccount = false;
      let totalEstelas: number | null = null;
      let totalVictoryPoints: number | null = null;

      if (p.isAuthenticated && p.accountId) {
        try {
          const settled = await this.authService.recordPvpMatchRewardOnce(
            p.accountId,
            this.state.matchId,
            {
              outcome: grant.outcome,
              kills: p.kills,
              deaths: p.deaths,
            }
          );
          persistedToAccount = true;
          totalEstelas = settled.totalEstelas;
          totalVictoryPoints = settled.totalVictoryPoints;
        } catch (err) {
          console.error(
            `[PvP 1v1] Error persistiendo recompensa de cuenta ${p.accountId} en ${this.state.matchId}:`,
            err instanceof Error ? err.message : String(err)
          );
        }
      }

      results.push({
        sessionId: p.sessionId,
        accountId: p.accountId,
        isAuthenticated: p.isAuthenticated,
        name: p.name,
        slotIndex: p.slotIndex,
        kills: p.kills,
        deaths: p.deaths,
        outcome: grant.outcome,
        estelasEarned: grant.estelas,
        victoryPointsEarned: grant.victoryPoints,
        persistedToAccount,
        totalEstelas,
        totalVictoryPoints,
      });
    }

    this.state.rewardsSettled = true;

    const payload: PvpMatchResultPayload = {
      matchId: this.state.matchId,
      outcomeType: resolved.outcomeType,
      winnerSessionId: resolved.winnerSessionId,
      reason,
      durationMs: PVP_MATCH_DURATION_MS,
      finishedAtMs: Date.now(),
      players: results,
    };

    this.finalResultPayload = payload;
    this.broadcast(PVP_SERVER_MESSAGES.MATCH_RESULT, payload);
    return payload;
  }

  private syncEngineToSchema(): void {
    const st = this.state;
    st.phase = this.engine.phase;
    st.roundNumber = this.engine.roundNumber;
    st.remainingTimeMs = Math.max(0, Math.ceil(this.engine.remainingTimeMs));
    st.countdownRemainingMs = Math.max(
      0,
      Math.ceil(this.engine.countdownRemainingMs)
    );
    st.pauseRemainingMs = Math.max(0, Math.ceil(this.engine.pauseRemainingMs));
    st.lastEliminatedSessionId = this.engine.lastEliminatedSessionId;
    st.lastKillerSessionId = this.engine.lastKillerSessionId;

    // Sincronizar jugadores (sin asignaciones de Set por tick)
    const seenPlayers = this.seenPlayersScratch;
    seenPlayers.clear();
    this.engine.ships.forEach((ship, sid) => {
      seenPlayers.add(sid);
      let schemaPlayer = st.players.get(sid);
      if (!schemaPlayer) {
        schemaPlayer = new PvpPlayerSchema();
        schemaPlayer.sessionId = sid;
        st.players.set(sid, schemaPlayer);
      }

      schemaPlayer.accountId = ship.accountId;
      schemaPlayer.isAuthenticated = ship.isAuthenticated;
      schemaPlayer.name = ship.name;
      schemaPlayer.slotIndex = ship.slotIndex;
      schemaPlayer.connected = ship.connected;
      schemaPlayer.x = ship.x;
      schemaPlayer.y = ship.y;
      schemaPlayer.vx = ship.vx;
      schemaPlayer.vy = ship.vy;
      schemaPlayer.hullRotation = ship.hullRotation;
      schemaPlayer.aimAngle = ship.aimAngle;
      schemaPlayer.hp = Math.max(0, Math.round(ship.hp));
      schemaPlayer.maxHp = Math.max(1, Math.round(ship.maxHp));
      schemaPlayer.shield = Math.max(0, Math.round(ship.shield));
      schemaPlayer.maxShield = Math.max(0, Math.round(ship.maxShield));
      schemaPlayer.alive = ship.alive;
      schemaPlayer.inSafeZone = ship.inSafeZone;
      schemaPlayer.respawnRemainingMs = Math.max(
        0,
        Math.ceil(ship.respawnRemainingMs)
      );
      schemaPlayer.spawnShieldRemainingMs = Math.max(
        0,
        Math.ceil(ship.spawnShieldRemainingMs)
      );
      schemaPlayer.dashCooldownRemainingMs = Math.max(
        0,
        Math.ceil(ship.dashCooldownRemainingMs)
      );
      schemaPlayer.dashBurstRemainingMs = Math.max(
        0,
        Math.ceil(ship.dashBurstRemainingMs)
      );
      schemaPlayer.laserCooldownRemainingMs = Math.max(
        0,
        Math.ceil(ship.laserCooldownRemainingMs)
      );
      schemaPlayer.laserActiveRemainingMs = Math.max(
        0,
        Math.ceil(ship.laserActiveRemainingMs)
      );
      schemaPlayer.parryWindowRemainingMs = Math.max(
        0,
        Math.ceil(ship.parryWindowRemainingMs)
      );
      schemaPlayer.laserAimAngle = ship.laserAimAngle;
      schemaPlayer.abilityKind = ship.abilityKind;
      schemaPlayer.abilityActiveRemainingMs = Math.max(
        0,
        Math.ceil(ship.abilityActiveRemainingMs)
      );
      schemaPlayer.abilityCooldownRemainingMs = Math.max(
        0,
        Math.ceil(ship.abilityCooldownRemainingMs)
      );
      schemaPlayer.abilityShieldHp = Math.max(0, Math.round(ship.abilityShieldHp));
      schemaPlayer.abilityShieldMaxHp = Math.max(
        0,
        Math.round(ship.abilityShieldMaxHp)
      );
      schemaPlayer.kills = ship.kills;
      schemaPlayer.deaths = ship.deaths;
      schemaPlayer.parriesCount = ship.parriesCount;
      schemaPlayer.lastProcessedInputSeq = ship.lastProcessedInputSeq;
      schemaPlayer.credits = ship.credits;
      schemaPlayer.activeTankId = ship.activeTankId;
      schemaPlayer.pendingTankId = ship.pendingTankId;

      const cachedCsv = this.ownedTanksCsvCache.get(sid);
      if (!cachedCsv || cachedCsv.size !== ship.ownedTanks.size) {
        const csv = Array.from(ship.ownedTanks).join(',');
        this.ownedTanksCsvCache.set(sid, { size: ship.ownedTanks.size, csv });
        schemaPlayer.ownedTanksCsv = csv;
      } else if (schemaPlayer.ownedTanksCsv !== cachedCsv.csv) {
        schemaPlayer.ownedTanksCsv = cachedCsv.csv;
      }

      schemaPlayer.selectedAmmo = ship.selectedAmmo;
      schemaPlayer.ammoRicochet = ship.ammoReserves.RICOCHET;
      schemaPlayer.ammoArea = ship.ammoReserves.AREA;
      schemaPlayer.ammoSticky = ship.ammoReserves.STICKY;
      schemaPlayer.upgHull = ship.pendingUpgrades.hull;
      schemaPlayer.upgMobility = ship.pendingUpgrades.mobility;
      schemaPlayer.upgDamage = ship.pendingUpgrades.damage;
      schemaPlayer.upgFireRate = ship.pendingUpgrades.fireRate;
      schemaPlayer.upgShield = ship.pendingUpgrades.shield;
      schemaPlayer.upgParry = ship.pendingUpgrades.parry;
      schemaPlayer.upgLaser = ship.pendingUpgrades.laser;
      schemaPlayer.upgCooldown = ship.pendingUpgrades.cooldown;
      schemaPlayer.upgShieldEff = ship.pendingUpgrades.shieldEff;
    });

    st.players.forEach((_p, sid) => {
      if (!seenPlayers.has(sid)) {
        st.players.delete(sid);
        this.ownedTanksCsvCache.delete(sid);
      }
    });

    // Sincronizar proyectiles (incluidas balas de rebote, área, pegadizas y devastador)
    const seenProjectiles = this.seenProjectilesScratch;
    seenProjectiles.clear();
    this.engine.projectiles.forEach((proj, pid) => {
      seenProjectiles.add(pid);
      let schemaProj = st.projectiles.get(pid);
      if (!schemaProj) {
        schemaProj = new PvpProjectileSchema();
        schemaProj.id = pid;
        st.projectiles.set(pid, schemaProj);
      }
      schemaProj.ownerSessionId = proj.ownerSessionId;
      schemaProj.ammoType = proj.ammoType;
      schemaProj.x = proj.x;
      schemaProj.y = proj.y;
      schemaProj.vx = proj.vx;
      schemaProj.vy = proj.vy;
      schemaProj.radius = proj.radius;
      schemaProj.slotIndex = proj.slotIndex;
      schemaProj.deflected = proj.deflected;
      schemaProj.isDevastator = proj.isDevastator;
      schemaProj.stuck = proj.stuck;
      schemaProj.stuckToSessionId = proj.stuckToSessionId;
      schemaProj.stickyTimerMs = Math.max(0, Math.ceil(proj.stickyTimerMs));
    });

    st.projectiles.forEach((_p, pid) => {
      if (!seenProjectiles.has(pid)) {
        st.projectiles.delete(pid);
      }
    });

    // Sincronizar meteoritos destructibles del espacio exterior
    const seenMeteorites = this.seenMeteoritesScratch;
    seenMeteorites.clear();
    this.engine.meteorites.forEach((meteor, mid) => {
      seenMeteorites.add(mid);
      let schemaMeteor = st.meteorites.get(mid);
      if (!schemaMeteor) {
        schemaMeteor = new PvpMeteoriteSchema();
        schemaMeteor.id = mid;
        st.meteorites.set(mid, schemaMeteor);
      }
      schemaMeteor.variantKey = meteor.variantKey;
      schemaMeteor.tier = meteor.tier;
      schemaMeteor.color = meteor.color;
      schemaMeteor.x = meteor.x;
      schemaMeteor.y = meteor.y;
      schemaMeteor.rotation = meteor.rotation;
      schemaMeteor.radius = meteor.radius;
      schemaMeteor.hp = Math.max(0, Math.round(meteor.hp));
      schemaMeteor.maxHp = Math.max(1, Math.round(meteor.maxHp));
    });

    st.meteorites.forEach((_m, mid) => {
      if (!seenMeteorites.has(mid)) {
        st.meteorites.delete(mid);
      }
    });
  }

  private broadcastCombatEvent(event: PvpCombatEventPayload): void {
    this.broadcast(PVP_SERVER_MESSAGES.COMBAT_EVENT, event);
  }
}
