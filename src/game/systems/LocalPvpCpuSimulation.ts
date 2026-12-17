import {
  PVP_AIM_TURN_LERP,
  PVP_ARENA_COVER_BLOCKS,
  PVP_ARENA_HEIGHT,
  PVP_ARENA_WIDTH,
  PVP_COMBAT_CONFIG,
  PVP_MATCH_DURATION_MS,
  PVP_MOVEMENT_STATS,
  PVP_PLAYER_MAX_HP,
  PVP_PLAYER_RADIUS,
  PVP_PREMATCH_COUNTDOWN_MS,
  PVP_PRIMARY_SPAWN_POINTS,
  PVP_RESPAWN_CANDIDATES,
  PVP_RESPAWN_DELAY_MS,
  PVP_SPAWN_SHIELD_MS,
  type PvpClientInputMessage,
  type PvpCombatEventPayload,
  type PvpMatchResultPayload,
  type PvpPhase,
  type PvpPlayerMatchResult,
  type PvpSpawnPoint,
} from '../../../shared/config/PvpConfig';
import {
  PVP_CPU_DIFFICULTY_PROFILES,
  PVP_LOCAL_CPU_SESSION_ID,
  PVP_LOCAL_HUMAN_SESSION_ID,
  PVP_TRAINING_REWARD_POLICY,
  resolvePvpTrainingOutcome,
  type PvpCpuDifficulty,
} from '../../../shared/config/PvpCpuConfig';
import { clamp, clampCircleWithinRect } from '../../../shared/math/GeometryMath';
import {
  normalizeAngleRad,
  stepTankMovement,
} from '../../../shared/math/PlayerPhysicsMath';
import {
  checkProjectileAgainstSpaceBlocks,
  resolveEntityAgainstSpaceBlocks,
} from '../../../shared/math/SolidBlockPhysics';
import { resolveCircleAgainstSolidCircle } from '../../../shared/math/StationCollisionMath';
import {
  PvpCpuAiController,
  type CpuObservedProjectile,
} from './PvpCpuAiController';

export interface LocalPvpShipState {
  sessionId: string;
  accountId: string;
  isAuthenticated: boolean;
  name: string;
  slotIndex: number;
  connected: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hullRotation: number;
  aimAngle: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  respawnRemainingMs: number;
  spawnShieldRemainingMs: number;
  dashCooldownRemainingMs: number;
  kills: number;
  deaths: number;
  lastProcessedInputSeq: number;
}

export interface LocalPvpProjectileState {
  id: string;
  ownerSessionId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  slotIndex: number;
  remainingLifetimeMs: number;
  damage: number;
}

export interface LocalPvpSimulationState {
  matchId: string;
  difficulty: PvpCpuDifficulty;
  phase: PvpPhase;
  matchDurationMs: number;
  remainingTimeMs: number;
  countdownRemainingMs: number;
  outcomeType: 'NONE' | 'WIN' | 'DRAW';
  winnerSessionId: string;
  rewardsSettled: boolean;
  players: Map<string, LocalPvpShipState>;
  projectiles: Map<string, LocalPvpProjectileState>;
}

interface ShipRuntimeInput {
  seq: number;
  moveX: number;
  moveY: number;
  aimAngle: number;
  firing: boolean;
  fireCooldownMs: number;
}

export interface LocalPvpTrainingTelemetry {
  readonly cpuShotsFired: number;
  readonly cpuDashesExecuted: number;
  readonly cpuHitsLanded: number;
  readonly humanHitsLanded: number;
  readonly blockCollisionsBlocked: number;
  readonly projectileBlockHits: number;
}

/**
 * Simulación local autoritativa para ENTRENAMIENTO CPU (1 vs 1).
 *
 * Replica exactamente las reglas de `PvpArenaRoom.ts` (movimiento, colisiones contra
 * `PVP_ARENA_COVER_BLOCKS`, separación entre naves, proyectiles, daño, escudo de spawn,
 * reaparición y duración oficial de 02:30), ejecutándose 100% en el cliente sin conexión
 * a Render/Colyseus y con garantía absoluta de 0 recompensas competitivas.
 */
export class LocalPvpCpuSimulation {
  public readonly state: LocalPvpSimulationState;

  private readonly aiController: PvpCpuAiController;
  private readonly inputs = new Map<string, ShipRuntimeInput>();
  private readonly onCombatEvent: (event: PvpCombatEventPayload) => void;
  private readonly onMatchFinished: (result: PvpMatchResultPayload) => void;

  private projectileCounter = 0;
  private finalResult: PvpMatchResultPayload | null = null;
  private cpuShotsFired = 0;
  private cpuDashesExecuted = 0;
  private cpuHitsLanded = 0;
  private humanHitsLanded = 0;
  private blockCollisionsBlocked = 0;
  private projectileBlockHits = 0;

  constructor(options: {
    difficulty: PvpCpuDifficulty;
    humanPlayerName: string;
    onCombatEvent?: (event: PvpCombatEventPayload) => void;
    onMatchFinished?: (result: PvpMatchResultPayload) => void;
    rng?: () => number;
    skipCountdown?: boolean;
  }) {
    const profile = PVP_CPU_DIFFICULTY_PROFILES[options.difficulty];
    this.aiController = new PvpCpuAiController(options.difficulty, options.rng);
    this.onCombatEvent = options.onCombatEvent ?? (() => {});
    this.onMatchFinished = options.onMatchFinished ?? (() => {});

    const humanSpawn = PVP_PRIMARY_SPAWN_POINTS[0];
    const cpuSpawn = PVP_PRIMARY_SPAWN_POINTS[1];

    const humanShip: LocalPvpShipState = {
      sessionId: PVP_LOCAL_HUMAN_SESSION_ID,
      accountId: '',
      isAuthenticated: false,
      name: options.humanPlayerName.trim() || 'Piloto',
      slotIndex: 0,
      connected: true,
      x: humanSpawn.x,
      y: humanSpawn.y,
      vx: 0,
      vy: 0,
      hullRotation: humanSpawn.angle,
      aimAngle: humanSpawn.angle,
      hp: PVP_PLAYER_MAX_HP,
      maxHp: PVP_PLAYER_MAX_HP,
      alive: true,
      respawnRemainingMs: 0,
      spawnShieldRemainingMs: PVP_SPAWN_SHIELD_MS,
      dashCooldownRemainingMs: 0,
      kills: 0,
      deaths: 0,
      lastProcessedInputSeq: 0,
    };

    const cpuShip: LocalPvpShipState = {
      sessionId: PVP_LOCAL_CPU_SESSION_ID,
      accountId: '',
      isAuthenticated: false,
      name: profile.botName,
      slotIndex: 1,
      connected: true,
      x: cpuSpawn.x,
      y: cpuSpawn.y,
      vx: 0,
      vy: 0,
      hullRotation: cpuSpawn.angle,
      aimAngle: cpuSpawn.angle,
      hp: PVP_PLAYER_MAX_HP,
      maxHp: PVP_PLAYER_MAX_HP,
      alive: true,
      respawnRemainingMs: 0,
      spawnShieldRemainingMs: PVP_SPAWN_SHIELD_MS,
      dashCooldownRemainingMs: 0,
      kills: 0,
      deaths: 0,
      lastProcessedInputSeq: 0,
    };

    const players = new Map<string, LocalPvpShipState>();
    players.set(humanShip.sessionId, humanShip);
    players.set(cpuShip.sessionId, cpuShip);

    this.inputs.set(humanShip.sessionId, {
      seq: 0,
      moveX: 0,
      moveY: 0,
      aimAngle: humanSpawn.angle,
      firing: false,
      fireCooldownMs: 0,
    });
    this.inputs.set(cpuShip.sessionId, {
      seq: 0,
      moveX: 0,
      moveY: 0,
      aimAngle: cpuSpawn.angle,
      firing: false,
      fireCooldownMs: 0,
    });

    this.aiController.reset(cpuSpawn.angle);

    this.state = {
      matchId: `pvp_cpu_${options.difficulty.toLowerCase()}_${Date.now().toString(36)}`,
      difficulty: options.difficulty,
      phase: options.skipCountdown ? 'IN_GAME' : 'COUNTDOWN',
      matchDurationMs: PVP_MATCH_DURATION_MS,
      remainingTimeMs: PVP_MATCH_DURATION_MS,
      countdownRemainingMs: options.skipCountdown ? 0 : PVP_PREMATCH_COUNTDOWN_MS,
      outcomeType: 'NONE',
      winnerSessionId: '',
      rewardsSettled: false,
      players,
      projectiles: new Map<string, LocalPvpProjectileState>(),
    };
  }

  public getHumanShip(): LocalPvpShipState {
    return this.state.players.get(PVP_LOCAL_HUMAN_SESSION_ID)!;
  }

  public getCpuShip(): LocalPvpShipState {
    return this.state.players.get(PVP_LOCAL_CPU_SESSION_ID)!;
  }

  public getFinalResult(): PvpMatchResultPayload | null {
    return this.finalResult;
  }

  public getTelemetry(): LocalPvpTrainingTelemetry {
    return {
      cpuShotsFired: this.cpuShotsFired,
      cpuDashesExecuted: this.cpuDashesExecuted,
      cpuHitsLanded: this.cpuHitsLanded,
      humanHitsLanded: this.humanHitsLanded,
      blockCollisionsBlocked: this.blockCollisionsBlocked,
      projectileBlockHits: this.projectileBlockHits,
    };
  }

  public setHumanInput(input: PvpClientInputMessage): void {
    const runtime = this.inputs.get(PVP_LOCAL_HUMAN_SESSION_ID);
    if (!runtime) return;
    runtime.seq = Math.max(runtime.seq, Math.trunc(input.seq));
    runtime.moveX = Number.isFinite(input.moveX) ? clamp(input.moveX, -1, 1) : 0;
    runtime.moveY = Number.isFinite(input.moveY) ? clamp(input.moveY, -1, 1) : 0;
    runtime.aimAngle = Number.isFinite(input.aimAngle)
      ? normalizeAngleRad(input.aimAngle)
      : runtime.aimAngle;
    runtime.firing = Boolean(input.firing);
  }

  public requestHumanDash(): boolean {
    return this.executeDash(PVP_LOCAL_HUMAN_SESSION_ID);
  }

  public step(deltaMs: number): void {
    const safeDelta = Math.max(0, Math.min(deltaMs, 100));
    if (safeDelta <= 0) return;

    if (this.state.phase === 'FINISHED') {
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

    // Fase IN_GAME: cronómetro oficial de 02:30
    const nextRemaining = Math.max(0, this.state.remainingTimeMs - safeDelta);
    this.state.remainingTimeMs = Math.ceil(nextRemaining);

    if (nextRemaining <= 0) {
      this.finishTrainingMatch();
      return;
    }

    // 1. Actualizar IA local de la CPU para generar sus inputs estándar
    this.updateCpuAiInput(safeDelta);

    // 2. Avanzar física y combate de ambas naves con exactamente las mismas reglas
    this.stepShips(safeDelta);

    // 3. Avanzar proyectiles con detección anti-tunelización contra bloques y naves
    this.stepProjectiles(safeDelta);
  }

  public forceFinishForTest(): PvpMatchResultPayload {
    this.state.remainingTimeMs = 0;
    return this.finishTrainingMatch();
  }

  private updateCpuAiInput(deltaMs: number): void {
    const cpu = this.getCpuShip();
    const human = this.getHumanShip();
    const cpuRuntime = this.inputs.get(PVP_LOCAL_CPU_SESSION_ID);
    if (!cpuRuntime) return;

    const observedProjectiles: CpuObservedProjectile[] = [];
    this.state.projectiles.forEach((p) => {
      observedProjectiles.push({
        id: p.id,
        ownerSessionId: p.ownerSessionId,
        x: p.x,
        y: p.y,
        vx: p.vx,
        vy: p.vy,
        radius: p.radius,
      });
    });

    const decision = this.aiController.update(
      deltaMs,
      cpu,
      human,
      observedProjectiles
    );

    cpuRuntime.seq += 1;
    cpuRuntime.moveX = clamp(decision.moveX, -1, 1);
    cpuRuntime.moveY = clamp(decision.moveY, -1, 1);
    cpuRuntime.aimAngle = normalizeAngleRad(decision.aimAngle);
    cpuRuntime.firing = decision.firing;

    if (decision.requestDash) {
      this.executeDash(PVP_LOCAL_CPU_SESSION_ID);
    }
  }

  private executeDash(sessionId: string): boolean {
    if (this.state.phase !== 'IN_GAME') return false;
    const ship = this.state.players.get(sessionId);
    const runtime = this.inputs.get(sessionId);
    if (!ship || !runtime || !ship.alive) return false;
    if (ship.dashCooldownRemainingMs > 0) return false;

    const hasMove = Math.hypot(runtime.moveX, runtime.moveY) > 0.1;
    const dirX = hasMove ? runtime.moveX : Math.cos(ship.aimAngle);
    const dirY = hasMove ? runtime.moveY : Math.sin(ship.aimAngle);
    const mag = Math.hypot(dirX, dirY) || 1;

    ship.vx = (dirX / mag) * PVP_COMBAT_CONFIG.dashImpulseSpeed;
    ship.vy = (dirY / mag) * PVP_COMBAT_CONFIG.dashImpulseSpeed;
    ship.dashCooldownRemainingMs = PVP_COMBAT_CONFIG.dashCooldownMs;

    if (sessionId === PVP_LOCAL_CPU_SESSION_ID) {
      this.cpuDashesExecuted += 1;
    }

    this.onCombatEvent({
      kind: 'DASH',
      x: ship.x,
      y: ship.y,
      actorSessionId: sessionId,
    });
    return true;
  }

  private stepShips(deltaMs: number): void {
    const ships = [this.getHumanShip(), this.getCpuShip()];

    for (const ship of ships) {
      const runtime = this.inputs.get(ship.sessionId);
      if (!runtime) continue;

      if (runtime.fireCooldownMs > 0) {
        runtime.fireCooldownMs = Math.max(0, runtime.fireCooldownMs - deltaMs);
      }
      if (ship.dashCooldownRemainingMs > 0) {
        ship.dashCooldownRemainingMs = Math.max(
          0,
          Math.ceil(ship.dashCooldownRemainingMs - deltaMs)
        );
      }
      if (ship.spawnShieldRemainingMs > 0) {
        ship.spawnShieldRemainingMs = Math.max(
          0,
          Math.ceil(ship.spawnShieldRemainingMs - deltaMs)
        );
      }

      if (!ship.alive) {
        const nextRespawn = Math.max(0, ship.respawnRemainingMs - deltaMs);
        ship.respawnRemainingMs = Math.ceil(nextRespawn);
        if (nextRespawn <= 0) {
          this.respawnShip(ship);
        }
        continue;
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

      if (runtime.firing && runtime.fireCooldownMs <= 0) {
        this.spawnProjectile(ship, runtime);
      }
    }

    // Separación física entre ambas naves (idéntica a PvpArenaRoom)
    const human = ships[0];
    const cpu = ships[1];
    if (human.alive && cpu.alive) {
      const sep = resolveCircleAgainstSolidCircle(
        human.x,
        human.y,
        PVP_PLAYER_RADIUS,
        human.vx,
        human.vy,
        cpu.x,
        cpu.y,
        PVP_PLAYER_RADIUS,
        0.5
      );
      if (sep.collided) {
        human.x = sep.x;
        human.y = sep.y;
        human.vx = sep.vx;
        human.vy = sep.vy;
        cpu.x += sep.obstacleDeltaX;
        cpu.y += sep.obstacleDeltaY;

        // Revalidar ambos contra bloques sólidos tras separación nave-nave
        for (const s of ships) {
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

  private spawnProjectile(
    ship: LocalPvpShipState,
    runtime: ShipRuntimeInput
  ): void {
    let ownedCount = 0;
    this.state.projectiles.forEach((proj) => {
      if (proj.ownerSessionId === ship.sessionId) ownedCount += 1;
    });
    if (ownedCount >= PVP_COMBAT_CONFIG.maxActiveProjectilesPerPlayer) {
      return;
    }

    runtime.fireCooldownMs = PVP_COMBAT_CONFIG.fireCooldownMs;
    const angle = ship.aimAngle;
    const muzzleX = ship.x + Math.cos(angle) * PVP_COMBAT_CONFIG.muzzleOffsetPx;
    const muzzleY = ship.y + Math.sin(angle) * PVP_COMBAT_CONFIG.muzzleOffsetPx;

    const id = `lpp_${++this.projectileCounter}`;
    this.state.projectiles.set(id, {
      id,
      ownerSessionId: ship.sessionId,
      x: muzzleX,
      y: muzzleY,
      vx: Math.cos(angle) * PVP_COMBAT_CONFIG.projectileSpeed,
      vy: Math.sin(angle) * PVP_COMBAT_CONFIG.projectileSpeed,
      radius: PVP_COMBAT_CONFIG.projectileRadius,
      slotIndex: ship.slotIndex,
      remainingLifetimeMs: PVP_COMBAT_CONFIG.projectileLifetimeMs,
      damage: PVP_COMBAT_CONFIG.projectileDamage,
    });

    if (ship.sessionId === PVP_LOCAL_CPU_SESSION_ID) {
      this.cpuShotsFired += 1;
    }

    this.onCombatEvent({
      kind: 'SHOT',
      x: muzzleX,
      y: muzzleY,
      actorSessionId: ship.sessionId,
    });
  }

  private stepProjectiles(deltaMs: number): void {
    const dtSec = deltaMs / 1000;
    const toRemove: string[] = [];

    this.state.projectiles.forEach((proj, projId) => {
      proj.remainingLifetimeMs -= deltaMs;
      if (proj.remainingLifetimeMs <= 0) {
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

      // 1. Impacto contra bloques sólidos de cobertura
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
        this.onCombatEvent({
          kind: 'BLOCK_HIT',
          x: blockHit.hitX,
          y: blockHit.hitY,
          actorSessionId: proj.ownerSessionId,
        });
        toRemove.push(projId);
        return;
      }

      // 2. Impacto contra la nave rival
      let victim: LocalPvpShipState | null = null;
      this.state.players.forEach((candidate) => {
        if (victim) return;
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
          victim = candidate;
        }
      });

      if (victim) {
        const hitShip: LocalPvpShipState = victim;
        toRemove.push(projId);

        if (hitShip.spawnShieldRemainingMs > 0) {
          this.onCombatEvent({
            kind: 'HIT',
            x: hitShip.x,
            y: hitShip.y,
            actorSessionId: proj.ownerSessionId,
            targetSessionId: hitShip.sessionId,
            damage: 0,
          });
          return;
        }

        if (proj.ownerSessionId === PVP_LOCAL_CPU_SESSION_ID) {
          this.cpuHitsLanded += 1;
        } else {
          this.humanHitsLanded += 1;
        }

        const nextHp = Math.max(0, hitShip.hp - proj.damage);
        hitShip.hp = nextHp;

        this.onCombatEvent({
          kind: 'HIT',
          x: hitShip.x,
          y: hitShip.y,
          actorSessionId: proj.ownerSessionId,
          targetSessionId: hitShip.sessionId,
          damage: proj.damage,
        });

        if (nextHp <= 0) {
          hitShip.alive = false;
          hitShip.vx = 0;
          hitShip.vy = 0;
          hitShip.deaths += 1;
          hitShip.respawnRemainingMs = PVP_RESPAWN_DELAY_MS;

          const attacker = this.state.players.get(proj.ownerSessionId);
          if (attacker) {
            attacker.kills += 1;
          }

          this.onCombatEvent({
            kind: 'KILL',
            x: hitShip.x,
            y: hitShip.y,
            actorSessionId: proj.ownerSessionId,
            targetSessionId: hitShip.sessionId,
          });
        }
        return;
      }

      proj.x = nextX;
      proj.y = nextY;
    });

    for (const id of toRemove) {
      this.state.projectiles.delete(id);
    }
  }

  private respawnShip(ship: LocalPvpShipState): void {
    const opponent =
      ship.sessionId === PVP_LOCAL_HUMAN_SESSION_ID
        ? this.getCpuShip()
        : this.getHumanShip();

    let bestSpawn: PvpSpawnPoint = PVP_PRIMARY_SPAWN_POINTS[ship.slotIndex % 2];
    let maxDistSq = -1;
    for (const candidate of PVP_RESPAWN_CANDIDATES) {
      const dx = candidate.x - opponent.x;
      const dy = candidate.y - opponent.y;
      const dSq = dx * dx + dy * dy;
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        bestSpawn = candidate;
      }
    }

    ship.x = bestSpawn.x;
    ship.y = bestSpawn.y;
    ship.vx = 0;
    ship.vy = 0;
    ship.hullRotation = bestSpawn.angle;
    ship.aimAngle = bestSpawn.angle;
    ship.hp = PVP_PLAYER_MAX_HP;
    ship.alive = true;
    ship.respawnRemainingMs = 0;
    ship.spawnShieldRemainingMs = PVP_SPAWN_SHIELD_MS;

    if (ship.sessionId === PVP_LOCAL_CPU_SESSION_ID) {
      this.aiController.reset(bestSpawn.angle);
    }

    this.onCombatEvent({
      kind: 'RESPAWN',
      x: ship.x,
      y: ship.y,
      actorSessionId: ship.sessionId,
    });
  }

  private finishTrainingMatch(): PvpMatchResultPayload {
    if (this.finalResult) {
      return this.finalResult;
    }

    this.state.phase = 'FINISHED';
    this.state.projectiles.clear();

    const human = this.getHumanShip();
    const cpu = this.getCpuShip();
    const resolved = resolvePvpTrainingOutcome(
      { sessionId: human.sessionId, kills: human.kills },
      { sessionId: cpu.sessionId, kills: cpu.kills }
    );

    this.state.outcomeType = resolved.outcomeType;
    this.state.winnerSessionId = resolved.winnerSessionId;
    // En entrenamiento CPU NO hay liquidación ni guardado de recompensas competitivas.
    this.state.rewardsSettled = false;

    const players: PvpPlayerMatchResult[] = [human, cpu].map((ship) => ({
      sessionId: ship.sessionId,
      accountId: '',
      isAuthenticated: false,
      name: ship.name,
      slotIndex: ship.slotIndex,
      kills: ship.kills,
      deaths: ship.deaths,
      outcome: resolved.outcomeBySessionId[ship.sessionId] ?? 'DRAW',
      estelasEarned: PVP_TRAINING_REWARD_POLICY.estelasEarned,
      victoryPointsEarned: PVP_TRAINING_REWARD_POLICY.victoryPointsEarned,
      persistedToAccount: PVP_TRAINING_REWARD_POLICY.persistedToAccount,
      totalEstelas: null,
      totalVictoryPoints: null,
    }));

    const payload: PvpMatchResultPayload = {
      matchId: this.state.matchId,
      outcomeType: resolved.outcomeType,
      winnerSessionId: resolved.winnerSessionId,
      reason: 'TIME_EXPIRED',
      durationMs: PVP_MATCH_DURATION_MS,
      finishedAtMs: Date.now(),
      players,
    };

    this.finalResult = payload;
    this.onMatchFinished(payload);
    return payload;
  }
}
