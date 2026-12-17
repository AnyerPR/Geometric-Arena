import { randomBytes } from 'node:crypto';
import { Room, type Client } from 'colyseus';
import {
  PVP_AIM_TURN_LERP,
  PVP_ARENA_COVER_BLOCKS,
  PVP_ARENA_HEIGHT,
  PVP_ARENA_WIDTH,
  PVP_CLIENT_MESSAGES,
  PVP_COMBAT_CONFIG,
  PVP_FIXED_TICK_MS,
  PVP_MATCH_DURATION_MS,
  PVP_MAX_PLAYERS,
  PVP_MOVEMENT_STATS,
  PVP_PATCH_RATE_MS,
  PVP_PLAYER_MAX_HP,
  PVP_PLAYER_RADIUS,
  PVP_PREMATCH_COUNTDOWN_MS,
  PVP_PRIMARY_SPAWN_POINTS,
  PVP_RESPAWN_CANDIDATES,
  PVP_RESPAWN_DELAY_MS,
  PVP_SERVER_MESSAGES,
  PVP_SPAWN_SHIELD_MS,
  resolvePvpRewardsForPair,
  type PvpClientInputMessage,
  type PvpCombatEventPayload,
  type PvpMatchResultPayload,
  type PvpPlayerMatchResult,
  type PvpSpawnPoint,
} from '../../shared/config/PvpConfig';
import { clamp, clampCircleWithinRect } from '../../shared/math/GeometryMath';
import {
  normalizeAngleRad,
  stepTankMovement,
} from '../../shared/math/PlayerPhysicsMath';
import {
  checkProjectileAgainstSpaceBlocks,
  resolveEntityAgainstSpaceBlocks,
} from '../../shared/math/SolidBlockPhysics';
import { resolveCircleAgainstSolidCircle } from '../../shared/math/StationCollisionMath';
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
  PvpPlayerSchema,
  PvpProjectileSchema,
  PvpRoomState,
} from '../schema/PvpRoomState';

interface PlayerRuntimeInput {
  seq: number;
  moveX: number;
  moveY: number;
  aimAngle: number;
  firing: boolean;
  fireCooldownMs: number;
  forfeited: boolean;
}

interface ProjectileRuntimeMeta {
  remainingLifetimeMs: number;
  damage: number;
}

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

/**
 * Sala autoritativa ONLINE PVP 1 vs 1 (Colyseus).
 *
 * Garantías:
 *  - Estrictamente 2 jugadores (1 vs 1). Al conectarse el 2.º jugador, la sala se bloquea (`lock()`),
 *    por lo que cualquier 3.º jugador es emparejado en otra sala nueva automáticamente.
 *  - No inicia el duelo ni el cronómetro hasta que ambos jugadores están presentes.
 *  - Duración exacta controlada por servidor: 2 minutos 30 segundos (150 000 ms).
 *  - Recompensas calculadas y persistidas exclusivamente en el servidor de forma idempotente:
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
  private readonly playerInputs = new Map<string, PlayerRuntimeInput>();
  private readonly projectileMeta = new Map<string, ProjectileRuntimeMeta>();

  private projectileCounter = 0;
  private settlementPromise: Promise<PvpMatchResultPayload> | null = null;
  private finalResultPayload: PvpMatchResultPayload | null = null;
  private simulationAccumulatorMs = 0;

  public async onCreate(): Promise<void> {
    this.maxClients = PVP_MAX_PLAYERS;
    this.autoDispose = true;
    this.patchRate = PVP_PATCH_RATE_MS;

    // Sala pública de emparejamiento 1v1: se bloqueará automáticamente al alcanzar 2 jugadores.
    await this.setPrivate(false);

    const state = new PvpRoomState();
    state.matchId = generatePvpMatchId();
    state.phase = 'MATCHMAKING';
    state.maxPlayers = PVP_MAX_PLAYERS;
    state.worldWidth = PVP_ARENA_WIDTH;
    state.worldHeight = PVP_ARENA_HEIGHT;
    state.matchDurationMs = PVP_MATCH_DURATION_MS;
    state.remainingTimeMs = PVP_MATCH_DURATION_MS;
    state.countdownRemainingMs = PVP_PREMATCH_COUNTDOWN_MS;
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
      const runtime = this.playerInputs.get(client.sessionId);
      if (!runtime) return;
      if (parsed.seq > 0 && parsed.seq < runtime.seq) return;
      runtime.seq = Math.max(runtime.seq, parsed.seq);
      runtime.moveX = parsed.moveX;
      runtime.moveY = parsed.moveY;
      runtime.aimAngle = parsed.aimAngle;
      runtime.firing = parsed.firing;
    });

    this.onMessage(PVP_CLIENT_MESSAGES.DASH, (client) => {
      if (!this.inputRateLimiter.allow(client.sessionId)) return;
      this.handleDashRequest(client.sessionId);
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
    if (this.state.players.size >= PVP_MAX_PLAYERS || this.state.phase === 'FINISHED') {
      throw new Error('PVP_ROOM_FULL');
    }

    const opts =
      rawOptions && typeof rawOptions === 'object' && !Array.isArray(rawOptions)
        ? (rawOptions as Record<string, unknown>)
        : {};

    const rawToken =
      typeof opts.accessToken === 'string' ? opts.accessToken.trim() : '';

    // Anti-suplantación: nunca aceptar accountId/playerId enviados por el cliente sin token verificado.
    if (!rawToken && ('accountId' in opts || 'playerId' in opts)) {
      throw new Error('AUTH_IMPERSONATION_BLOCKED');
    }

    if (rawToken) {
      try {
        const verified =
          await this.authService.verifyAccessTokenAndLoadAccount(rawToken);
        // Evitar que la misma cuenta entre dos veces al mismo duelo 1v1
        let duplicateAccount = false;
        this.state.players.forEach((existing) => {
          if (existing.accountId && existing.accountId === verified.account.accountId) {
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
    if (this.state.players.size >= PVP_MAX_PLAYERS) {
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

    // Asignar ranura libre 0 o 1
    let slotIndex = 0;
    this.state.players.forEach((existing) => {
      if (existing.slotIndex === 0) {
        slotIndex = 1;
      }
    });

    const spawn = PVP_PRIMARY_SPAWN_POINTS[slotIndex];
    const displayName = verifiedAuth
      ? verifiedAuth.account.username
      : sanitizePlayerName(opts.name, slotIndex + 1);

    const player = new PvpPlayerSchema();
    player.sessionId = client.sessionId;
    player.accountId = verifiedAuth ? verifiedAuth.account.accountId : '';
    player.isAuthenticated = Boolean(verifiedAuth);
    player.name = displayName;
    player.slotIndex = slotIndex;
    player.connected = true;
    player.x = spawn.x;
    player.y = spawn.y;
    player.vx = 0;
    player.vy = 0;
    player.hullRotation = spawn.angle;
    player.aimAngle = spawn.angle;
    player.hp = PVP_PLAYER_MAX_HP;
    player.maxHp = PVP_PLAYER_MAX_HP;
    player.alive = true;
    player.respawnRemainingMs = 0;
    player.spawnShieldRemainingMs = 0;
    player.dashCooldownRemainingMs = 0;
    player.kills = 0;
    player.deaths = 0;
    player.lastProcessedInputSeq = 0;

    this.state.players.set(client.sessionId, player);
    this.playerInputs.set(client.sessionId, {
      seq: 0,
      moveX: 0,
      moveY: 0,
      aimAngle: spawn.angle,
      firing: false,
      fireCooldownMs: 0,
      forfeited: false,
    });

    // Solo cuando ambos jugadores (2/2) están conectados se bloquea la sala y arranca el duelo.
    if (this.state.players.size === PVP_MAX_PLAYERS) {
      await this.lock();
      this.resetPlayersToStartingPositions();
      this.state.phase = 'COUNTDOWN';
      this.state.countdownRemainingMs = PVP_PREMATCH_COUNTDOWN_MS;
      this.state.remainingTimeMs = PVP_MATCH_DURATION_MS;
    }
  }

  public async onLeave(client: Client): Promise<void> {
    const player = this.state.players.get(client.sessionId);
    if (!player) return;

    player.connected = false;

    if (this.state.phase === 'MATCHMAKING') {
      this.state.players.delete(client.sessionId);
      this.playerInputs.delete(client.sessionId);
      return;
    }

    if (this.state.phase === 'COUNTDOWN') {
      // Un jugador salió antes de empezar el combate: volver a emparejar si queda el otro
      this.state.players.delete(client.sessionId);
      this.playerInputs.delete(client.sessionId);
      this.state.phase = 'MATCHMAKING';
      this.state.countdownRemainingMs = PVP_PREMATCH_COUNTDOWN_MS;
      this.state.remainingTimeMs = PVP_MATCH_DURATION_MS;
      await this.unlock();
      return;
    }

    if (this.state.phase === 'IN_GAME') {
      const runtime = this.playerInputs.get(client.sessionId);
      if (runtime) {
        runtime.forfeited = true;
      }
      await this.settleMatchRewardsOnce('OPPONENT_LEFT');
    }
  }

  public onDispose(): void {
    PvpArenaRoom.activeRoomsById.delete(this.roomId);
    this.playerInputs.clear();
    this.projectileMeta.clear();
  }

  /**
   * Avanza la simulación autoritativa del servidor por `deltaMs`.
   * Público únicamente para inspección/avance determinista en pruebas de servidor;
   * nunca expuesto a mensajes de clientes.
   */
  public stepSimulation(deltaMs: number): void {
    const safeDelta = Math.max(0, Math.min(deltaMs, 250));
    if (safeDelta <= 0) return;

    if (this.state.phase === 'MATCHMAKING' || this.state.phase === 'FINISHED') {
      return;
    }

    if (this.state.phase === 'COUNTDOWN') {
      const nextCountdown = Math.max(0, this.state.countdownRemainingMs - safeDelta);
      this.state.countdownRemainingMs = Math.ceil(nextCountdown);
      if (nextCountdown <= 0) {
        this.state.phase = 'IN_GAME';
        this.state.remainingTimeMs = PVP_MATCH_DURATION_MS;
      }
      return;
    }

    // Fase IN_GAME: cronómetro estricto de 2:30 controlado por el servidor
    const nextRemaining = Math.max(0, this.state.remainingTimeMs - safeDelta);
    this.state.remainingTimeMs = Math.ceil(nextRemaining);

    if (nextRemaining <= 0) {
      void this.settleMatchRewardsOnce('TIME_EXPIRED');
      return;
    }

    this.stepPlayers(safeDelta);
    this.stepProjectiles(safeDelta);
  }

  /**
   * Permite avanzar el reloj de combate directamente en pruebas automatizadas
   * sin modificar jamás la duración oficial (150 000 ms) ni aceptar overrides de cliente.
   */
  public fastForwardClockForServerTest(advanceMs: number): Promise<PvpMatchResultPayload | null> {
    if (this.state.phase === 'COUNTDOWN') {
      const countdownStep = Math.min(advanceMs, this.state.countdownRemainingMs + 50);
      this.stepSimulation(countdownStep);
      advanceMs = Math.max(0, advanceMs - countdownStep);
    }
    if (this.state.phase === 'IN_GAME' && advanceMs > 0) {
      const nextRemaining = Math.max(0, this.state.remainingTimeMs - advanceMs);
      this.state.remainingTimeMs = Math.ceil(nextRemaining);
      if (nextRemaining <= 0) {
        return this.settleMatchRewardsOnce('TIME_EXPIRED');
      }
    }
    return Promise.resolve(this.finalResultPayload);
  }

  public getFinalResultPayload(): PvpMatchResultPayload | null {
    return this.finalResultPayload;
  }

  private resetPlayersToStartingPositions(): void {
    this.state.projectiles.clear();
    this.projectileMeta.clear();

    this.state.players.forEach((player) => {
      const spawn = PVP_PRIMARY_SPAWN_POINTS[player.slotIndex % 2];
      player.x = spawn.x;
      player.y = spawn.y;
      player.vx = 0;
      player.vy = 0;
      player.hullRotation = spawn.angle;
      player.aimAngle = spawn.angle;
      player.hp = PVP_PLAYER_MAX_HP;
      player.maxHp = PVP_PLAYER_MAX_HP;
      player.alive = true;
      player.respawnRemainingMs = 0;
      player.spawnShieldRemainingMs = PVP_SPAWN_SHIELD_MS;
      player.dashCooldownRemainingMs = 0;
      player.kills = 0;
      player.deaths = 0;
    });
  }

  private handleDashRequest(sessionId: string): void {
    if (this.state.phase !== 'IN_GAME') return;
    const player = this.state.players.get(sessionId);
    const runtime = this.playerInputs.get(sessionId);
    if (!player || !runtime || !player.alive) return;
    if (player.dashCooldownRemainingMs > 0) return;

    const dirX =
      Math.hypot(runtime.moveX, runtime.moveY) > 0.1
        ? runtime.moveX
        : Math.cos(player.aimAngle);
    const dirY =
      Math.hypot(runtime.moveX, runtime.moveY) > 0.1
        ? runtime.moveY
        : Math.sin(player.aimAngle);
    const mag = Math.hypot(dirX, dirY) || 1;

    player.vx = (dirX / mag) * PVP_COMBAT_CONFIG.dashImpulseSpeed;
    player.vy = (dirY / mag) * PVP_COMBAT_CONFIG.dashImpulseSpeed;
    player.dashCooldownRemainingMs = PVP_COMBAT_CONFIG.dashCooldownMs;

    this.broadcastCombatEvent({
      kind: 'DASH',
      x: player.x,
      y: player.y,
      actorSessionId: sessionId,
    });
  }

  private stepPlayers(deltaMs: number): void {
    const playersList: PvpPlayerSchema[] = [];
    this.state.players.forEach((p) => playersList.push(p));

    for (const player of playersList) {
      const runtime = this.playerInputs.get(player.sessionId);
      if (!runtime) continue;

      if (runtime.fireCooldownMs > 0) {
        runtime.fireCooldownMs = Math.max(0, runtime.fireCooldownMs - deltaMs);
      }
      if (player.dashCooldownRemainingMs > 0) {
        player.dashCooldownRemainingMs = Math.max(
          0,
          Math.ceil(player.dashCooldownRemainingMs - deltaMs)
        );
      }
      if (player.spawnShieldRemainingMs > 0) {
        player.spawnShieldRemainingMs = Math.max(
          0,
          Math.ceil(player.spawnShieldRemainingMs - deltaMs)
        );
      }

      if (!player.alive) {
        const nextRespawn = Math.max(0, player.respawnRemainingMs - deltaMs);
        player.respawnRemainingMs = Math.ceil(nextRespawn);
        if (nextRespawn <= 0) {
          this.respawnPlayer(player);
        }
        continue;
      }

      const prevX = player.x;
      const prevY = player.y;

      const stepped = stepTankMovement(
        {
          x: player.x,
          y: player.y,
          vx: player.vx,
          vy: player.vy,
          hullRotation: player.hullRotation,
          aimAngle: player.aimAngle,
        },
        {
          moveX: runtime.moveX,
          moveY: runtime.moveY,
          aimAngle: runtime.aimAngle,
        },
        deltaMs,
        {
          movement: PVP_MOVEMENT_STATS,
          aimTurnLerp: PVP_AIM_TURN_LERP,
          hullRadius: PVP_PLAYER_RADIUS,
          worldWidth: PVP_ARENA_WIDTH,
          worldHeight: PVP_ARENA_HEIGHT,
        }
      );

      // Física sólida idéntica contra las coberturas geométricas de la arena
      const blockRes = resolveEntityAgainstSpaceBlocks(
        prevX,
        prevY,
        stepped.x,
        stepped.y,
        PVP_PLAYER_RADIUS,
        stepped.vx,
        stepped.vy,
        PVP_ARENA_COVER_BLOCKS,
        0, // Bloques de cobertura fijos
        0
      );

      const bounded = clampCircleWithinRect(
        blockRes.x,
        blockRes.y,
        PVP_PLAYER_RADIUS,
        PVP_ARENA_WIDTH,
        PVP_ARENA_HEIGHT,
        blockRes.vx,
        blockRes.vy
      );

      player.x = bounded.x;
      player.y = bounded.y;
      player.vx = bounded.vx;
      player.vy = bounded.vy;
      player.hullRotation = stepped.hullRotation;
      player.aimAngle = stepped.aimAngle;
      player.lastProcessedInputSeq = runtime.seq;

      if (runtime.firing && runtime.fireCooldownMs <= 0) {
        this.spawnPlayerProjectile(player, runtime);
      }
    }

    // Separación física entre ambas naves para evitar solapamiento
    if (playersList.length === 2 && playersList[0].alive && playersList[1].alive) {
      const a = playersList[0];
      const b = playersList[1];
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
      }
    }
  }

  private spawnPlayerProjectile(
    player: PvpPlayerSchema,
    runtime: PlayerRuntimeInput
  ): void {
    let ownedCount = 0;
    this.state.projectiles.forEach((proj) => {
      if (proj.ownerSessionId === player.sessionId) ownedCount += 1;
    });
    if (ownedCount >= PVP_COMBAT_CONFIG.maxActiveProjectilesPerPlayer) {
      return;
    }

    runtime.fireCooldownMs = PVP_COMBAT_CONFIG.fireCooldownMs;
    const angle = player.aimAngle;
    const muzzleX = player.x + Math.cos(angle) * PVP_COMBAT_CONFIG.muzzleOffsetPx;
    const muzzleY = player.y + Math.sin(angle) * PVP_COMBAT_CONFIG.muzzleOffsetPx;

    const projId = `pp_${++this.projectileCounter}`;
    const proj = new PvpProjectileSchema();
    proj.id = projId;
    proj.ownerSessionId = player.sessionId;
    proj.x = muzzleX;
    proj.y = muzzleY;
    proj.vx = Math.cos(angle) * PVP_COMBAT_CONFIG.projectileSpeed;
    proj.vy = Math.sin(angle) * PVP_COMBAT_CONFIG.projectileSpeed;
    proj.radius = PVP_COMBAT_CONFIG.projectileRadius;
    proj.slotIndex = player.slotIndex;

    this.state.projectiles.set(projId, proj);
    this.projectileMeta.set(projId, {
      remainingLifetimeMs: PVP_COMBAT_CONFIG.projectileLifetimeMs,
      damage: PVP_COMBAT_CONFIG.projectileDamage,
    });

    this.broadcastCombatEvent({
      kind: 'SHOT',
      x: muzzleX,
      y: muzzleY,
      actorSessionId: player.sessionId,
    });
  }

  private stepProjectiles(deltaMs: number): void {
    const dtSec = deltaMs / 1000;
    const toRemove: string[] = [];

    this.state.projectiles.forEach((proj, projId) => {
      const meta = this.projectileMeta.get(projId);
      if (!meta) {
        toRemove.push(projId);
        return;
      }

      meta.remainingLifetimeMs -= deltaMs;
      if (meta.remainingLifetimeMs <= 0) {
        toRemove.push(projId);
        return;
      }

      const prevX = proj.x;
      const prevY = proj.y;
      const nextX = prevX + proj.vx * dtSec;
      const nextY = prevY + proj.vy * dtSec;

      if (
        nextX < 0 ||
        nextX > PVP_ARENA_WIDTH ||
        nextY < 0 ||
        nextY > PVP_ARENA_HEIGHT
      ) {
        toRemove.push(projId);
        return;
      }

      // 1. Comprobar impacto contra bloques sólidos de cobertura (cero tunelización)
      const blockHit = checkProjectileAgainstSpaceBlocks(
        prevX,
        prevY,
        nextX,
        nextY,
        proj.radius,
        PVP_ARENA_COVER_BLOCKS
      );
      if (blockHit) {
        this.broadcastCombatEvent({
          kind: 'BLOCK_HIT',
          x: blockHit.hitX,
          y: blockHit.hitY,
          actorSessionId: proj.ownerSessionId,
        });
        toRemove.push(projId);
        return;
      }

      // 2. Comprobar impacto contra el jugador rival
      let hitTarget: PvpPlayerSchema | null = null;
      this.state.players.forEach((candidate) => {
        if (hitTarget) return;
        if (candidate.sessionId === proj.ownerSessionId) return;
        if (!candidate.alive) return;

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
        }
      });

      if (hitTarget) {
        const victim: PvpPlayerSchema = hitTarget;
        toRemove.push(projId);

        if (victim.spawnShieldRemainingMs > 0) {
          this.broadcastCombatEvent({
            kind: 'HIT',
            x: victim.x,
            y: victim.y,
            actorSessionId: proj.ownerSessionId,
            targetSessionId: victim.sessionId,
            damage: 0,
          });
          return;
        }

        const nextHp = Math.max(0, victim.hp - meta.damage);
        victim.hp = nextHp;

        this.broadcastCombatEvent({
          kind: 'HIT',
          x: victim.x,
          y: victim.y,
          actorSessionId: proj.ownerSessionId,
          targetSessionId: victim.sessionId,
          damage: meta.damage,
        });

        if (nextHp <= 0) {
          victim.alive = false;
          victim.vx = 0;
          victim.vy = 0;
          victim.deaths += 1;
          victim.respawnRemainingMs = PVP_RESPAWN_DELAY_MS;

          const attacker = this.state.players.get(proj.ownerSessionId);
          if (attacker) {
            attacker.kills += 1;
          }

          this.broadcastCombatEvent({
            kind: 'KILL',
            x: victim.x,
            y: victim.y,
            actorSessionId: proj.ownerSessionId,
            targetSessionId: victim.sessionId,
          });
        }
        return;
      }

      proj.x = nextX;
      proj.y = nextY;
    });

    for (const id of toRemove) {
      this.state.projectiles.delete(id);
      this.projectileMeta.delete(id);
    }
  }

  private respawnPlayer(player: PvpPlayerSchema): void {
    let opponent: PvpPlayerSchema | null = null;
    this.state.players.forEach((p) => {
      if (p.sessionId !== player.sessionId) opponent = p;
    });

    let bestSpawn: PvpSpawnPoint = PVP_PRIMARY_SPAWN_POINTS[player.slotIndex % 2];
    if (opponent) {
      const opp: PvpPlayerSchema = opponent;
      let maxDistSq = -1;
      for (const candidate of PVP_RESPAWN_CANDIDATES) {
        const dx = candidate.x - opp.x;
        const dy = candidate.y - opp.y;
        const dSq = dx * dx + dy * dy;
        if (dSq > maxDistSq) {
          maxDistSq = dSq;
          bestSpawn = candidate;
        }
      }
    }

    player.x = bestSpawn.x;
    player.y = bestSpawn.y;
    player.vx = 0;
    player.vy = 0;
    player.hullRotation = bestSpawn.angle;
    player.aimAngle = bestSpawn.angle;
    player.hp = PVP_PLAYER_MAX_HP;
    player.alive = true;
    player.respawnRemainingMs = 0;
    player.spawnShieldRemainingMs = PVP_SPAWN_SHIELD_MS;

    this.broadcastCombatEvent({
      kind: 'RESPAWN',
      x: player.x,
      y: player.y,
      actorSessionId: player.sessionId,
    });
  }

  /**
   * Liquida resultado y recompensas exactamente UNA vez por partida de forma autoritativa.
   * Protegido doblemente:
   *  1) En memoria por `settlementPromise` + `state.rewardsSettled`.
   *  2) En persistencia (Firestore / Store) por `appliedRewardIds` (`pvp:<matchId>`).
   */
  public settleMatchRewardsOnce(
    reason: 'TIME_EXPIRED' | 'OPPONENT_LEFT'
  ): Promise<PvpMatchResultPayload> {
    if (this.settlementPromise) {
      return this.settlementPromise;
    }

    this.state.phase = 'FINISHED';
    this.state.projectiles.clear();
    this.projectileMeta.clear();

    this.settlementPromise = this.executeSettlement(reason);
    return this.settlementPromise;
  }

  private async executeSettlement(
    reason: 'TIME_EXPIRED' | 'OPPONENT_LEFT'
  ): Promise<PvpMatchResultPayload> {
    const participants: PvpPlayerSchema[] = [];
    this.state.players.forEach((p) => participants.push(p));
    participants.sort((a, b) => a.slotIndex - b.slotIndex);

    const playerA = participants[0];
    const playerB = participants[1];

    const resolved =
      playerA && playerB
        ? resolvePvpRewardsForPair(
            {
              sessionId: playerA.sessionId,
              kills: playerA.kills,
              forfeited: this.playerInputs.get(playerA.sessionId)?.forfeited === true,
            },
            {
              sessionId: playerB.sessionId,
              kills: playerB.kills,
              forfeited: this.playerInputs.get(playerB.sessionId)?.forfeited === true,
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

  private broadcastCombatEvent(event: PvpCombatEventPayload): void {
    this.broadcast(PVP_SERVER_MESSAGES.COMBAT_EVENT, event);
  }
}
