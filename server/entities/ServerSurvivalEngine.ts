/**
 * Motor autoritativo de Supervivencia Online (Oleadas, Escalado cada 3 oleadas,
 * Drops físicos con validación anti-duplicado + TTL y 7 Orbes Temporales).
 *
 * Se ejecuta únicamente cuando `state.stationLayoutActive === false` (Supervivencia Online Clásica).
 * Reutiliza al 100% las reglas puras de `shared/config/SurvivalConfig.ts`.
 */

import { ENEMY_RESOURCE_REWARDS } from '../../shared/config/EconomyConfig';
import type { EnemyArchetypeId } from '../../shared/types/SimulationTypes';
import {
  SURVIVAL_DROP_CONFIG,
  SURVIVAL_ORBS_BY_KIND,
  SURVIVAL_WAVE_INITIAL_DELAY_MS,
  SURVIVAL_WAVE_TRANSITION_MS,
  applySurvivalOrbPickup,
  buildSurvivalWaveComposition,
  computeSurvivalMatchScore,
  pickWeightedSurvivalOrbKind,
  pruneExpiredSurvivalOrbs,
  resolveSurvivalOrbModifiers,
  type ResolvedSurvivalOrbModifiers,
  type SurvivalDropKind,
  type SurvivalOrbKind,
  type SurvivalWaveComposition,
  type SurvivalWavePhase,
} from '../../shared/config/SurvivalConfig';
import type { OnlineCombatEventPayload } from '../../shared/protocol/GameProtocol';
import {
  ArenaRoomState,
  PlayerSchema,
  SurvivalWorldDropSchema,
} from '../schema/ArenaRoomState';

export interface ServerSurvivalHooks {
  readonly spawnScaledWaveEnemy: (
    state: ArenaRoomState,
    archetypeId: EnemyArchetypeId,
    hpMultiplier: number,
    damageMultiplier: number,
    isWaveBoss: boolean
  ) => boolean;
  readonly grantResources: (
    player: PlayerSchema,
    modules: number,
    parts: number,
    sourceLabel?: string
  ) => void;
  readonly grantXp: (player: PlayerSchema, xp: number) => void;
  readonly emitCombatEvent: (event: OnlineCombatEventPayload) => void;
  readonly onFullTeamWipeReset?: (state: ArenaRoomState) => void;
}

interface ServerDropRuntime {
  readonly id: string;
  readonly kind: SurvivalDropKind;
  readonly x: number;
  readonly y: number;
  readonly parts: number;
  readonly modules: number;
  readonly orbKind: SurvivalOrbKind | null;
  readonly label: string;
  readonly colorHex: string;
  readonly expiresAtMs: number;
  claimed: boolean;
}

interface PlayerSurvivalStatsRuntime {
  enemiesDefeated: number;
  bossesDefeated: number;
  dropsCollected: number;
  orbsCollected: number;
  wavesCompleted: number;
  noDamageWaves: number;
  tookDamageThisWave: boolean;
}

const DEFAULT_TEAM_WIPE_RESET_DELAY_MS = 1800;

export class ServerSurvivalEngine {
  private readonly hooks: ServerSurvivalHooks;

  private elapsedMs = 0;
  private initialized = false;
  private matchId = '';
  private phase: SurvivalWavePhase = 'PREPARE';
  private waveNumber = 1;
  private composition: SurvivalWaveComposition = buildSurvivalWaveComposition(1, 1);
  private enemiesSpawnedInWave = 0;
  private bossSpawnedInWave = false;
  private bossAliveInWave = false;
  private lastSpawnAtMs = 0;
  private phaseTransitionEndAtMs = 0;

  private wavesCompleted = 0;
  private totalEnemiesDefeated = 0;
  private totalBossesDefeated = 0;
  private totalDropsCollected = 0;
  private totalOrbsCollected = 0;

  private bannerTitle = '';
  private bannerSubtitle = '';
  private bannerTone: 'INFO' | 'SUCCESS' | 'WARNING' | 'BOSS' = 'INFO';
  private bannerExpiresAtMs = 0;

  private teamWipePending = false;
  private teamWipeResetAtMs = 0;
  private teamWipeDelayMs = DEFAULT_TEAM_WIPE_RESET_DELAY_MS;
  private wipeResetCount = 0;

  private dropSeq = 0;
  private readonly dropsRuntime = new Map<string, ServerDropRuntime>();
  private readonly activeOrbsBySession = new Map<
    string,
    Array<{ kind: SurvivalOrbKind; startedAtMs: number; expiresAtMs: number }>
  >();
  private readonly statsBySession = new Map<string, PlayerSurvivalStatsRuntime>();
  private readonly cosmeticsBySession = new Map<
    string,
    { skinId: string; trailId: string }
  >();
  private lastJsonSyncAtMs = -1000;
  private lastSerializedOrbsJson = '';
  private lastSerializedCosmeticsJson = '';

  constructor(hooks: ServerSurvivalHooks) {
    this.hooks = hooks;
  }

  public isActive(state: ArenaRoomState): boolean {
    return !state.stationLayoutActive;
  }

  public isTeamWipeResetPending(): boolean {
    return this.teamWipePending;
  }

  public getWipeResetCount(): number {
    return this.wipeResetCount;
  }

  public setTeamWipeDelayMs(delayMs: number): void {
    this.teamWipeDelayMs = Math.max(0, Math.min(10_000, Math.round(delayMs)));
  }

  public ensureInitialized(state: ArenaRoomState): void {
    if (!this.isActive(state) || this.initialized) return;
    this.initialized = true;
    this.elapsedMs = 0;
    this.matchId = `surv-on-${state.roomCode || 'room'}-${Date.now()}`;
    this.waveNumber = 1;
    this.composition = buildSurvivalWaveComposition(
      1,
      Math.max(1, state.players.size)
    );
    this.phase = 'PREPARE';
    this.phaseTransitionEndAtMs = SURVIVAL_WAVE_INITIAL_DELAY_MS;
    this.enemiesSpawnedInWave = 0;
    this.bossSpawnedInWave = false;
    this.bossAliveInWave = false;
    this.teamWipePending = false;
    this.teamWipeResetAtMs = 0;
    this.setBanner(
      'OLEADA 1 INMINENTE',
      'Todos los pilotos inician en Nivel 1 · Sobrevive a las oleadas',
      'INFO',
      3000
    );
    this.syncSchemaState(state, true);
  }

  /**
   * Reinicia por completo el estado de oleadas, drops, orbes y métricas de Supervivencia
   * de vuelta a la Oleada 1 cuando todos los jugadores de la sala mueren.
   */
  public resetMatchToWaveOne(state: ArenaRoomState): void {
    if (!this.isActive(state)) return;

    this.initialized = true;
    this.teamWipePending = false;
    this.teamWipeResetAtMs = 0;
    this.wipeResetCount += 1;
    this.matchId = `surv-on-${state.roomCode || 'room'}-${Date.now()}-w${this.wipeResetCount}`;
    this.waveNumber = 1;
    this.composition = buildSurvivalWaveComposition(
      1,
      Math.max(1, state.players.size)
    );
    this.phase = 'PREPARE';
    this.phaseTransitionEndAtMs = this.elapsedMs + SURVIVAL_WAVE_INITIAL_DELAY_MS;
    this.enemiesSpawnedInWave = 0;
    this.bossSpawnedInWave = false;
    this.bossAliveInWave = false;
    this.lastSpawnAtMs = this.elapsedMs;
    this.wavesCompleted = 0;
    this.totalEnemiesDefeated = 0;
    this.totalBossesDefeated = 0;
    this.totalDropsCollected = 0;
    this.totalOrbsCollected = 0;

    this.dropsRuntime.clear();
    state.survivalDrops.clear();

    this.activeOrbsBySession.forEach((_list, sid) => {
      this.activeOrbsBySession.set(sid, []);
    });
    this.statsBySession.forEach((_st, sid) => {
      this.statsBySession.set(sid, {
        enemiesDefeated: 0,
        bossesDefeated: 0,
        dropsCollected: 0,
        orbsCollected: 0,
        wavesCompleted: 0,
        noDamageWaves: 0,
        tookDamageThisWave: false,
      });
    });

    this.setBanner(
      'REINICIO · OLEADA 1',
      'Todos los pilotos comienzan de nuevo en Nivel 1 · Oleada 1',
      'INFO',
      3400
    );
    this.lastSerializedOrbsJson = '';
    this.syncSchemaState(state, true);
  }

  public registerPlayer(
    state: ArenaRoomState,
    sessionId: string,
    skinId: string,
    trailId: string
  ): void {
    if (!this.statsBySession.has(sessionId)) {
      this.statsBySession.set(sessionId, {
        enemiesDefeated: 0,
        bossesDefeated: 0,
        dropsCollected: 0,
        orbsCollected: 0,
        wavesCompleted: 0,
        noDamageWaves: 0,
        tookDamageThisWave: false,
      });
    }
    this.activeOrbsBySession.set(sessionId, []);
    this.cosmeticsBySession.set(sessionId, { skinId, trailId });
    this.syncSchemaState(state, true);
  }

  public unregisterPlayer(state: ArenaRoomState, sessionId: string): void {
    this.activeOrbsBySession.delete(sessionId);
    this.cosmeticsBySession.delete(sessionId);
    this.syncSchemaState(state, true);
  }

  public clearPlayerTemporaryOrbs(state: ArenaRoomState, sessionId: string): void {
    this.activeOrbsBySession.set(sessionId, []);
    this.syncSchemaState(state, true);
  }

  public notifyPlayerTookDamage(sessionId: string): void {
    const st = this.statsBySession.get(sessionId);
    if (st) {
      st.tookDamageThisWave = true;
    }
  }

  public getPlayerOrbModifiers(sessionId: string): ResolvedSurvivalOrbModifiers {
    const raw = this.activeOrbsBySession.get(sessionId) ?? [];
    const pruned = pruneExpiredSurvivalOrbs(raw, this.elapsedMs);
    if (pruned.length !== raw.length) {
      this.activeOrbsBySession.set(sessionId, pruned);
    }
    return resolveSurvivalOrbModifiers(pruned, this.elapsedMs);
  }

  public getPlayerSurvivalMatchSummary(sessionId: string): {
    readonly matchId: string;
    readonly waveReached: number;
    readonly wavesCompleted: number;
    readonly score: number;
    readonly enemiesDefeated: number;
    readonly bossesDefeated: number;
    readonly dropsCollected: number;
    readonly orbsCollected: number;
    readonly noDamageWaves: number;
  } | null {
    const st = this.statsBySession.get(sessionId);
    if (!st || !this.matchId) return null;
    const score = computeSurvivalMatchScore({
      wavesCompleted: Math.max(st.wavesCompleted, this.wavesCompleted),
      enemiesDefeated: st.enemiesDefeated,
      bossesDefeated: st.bossesDefeated,
      dropsCollected: st.dropsCollected,
      orbsCollected: st.orbsCollected,
    });
    return {
      matchId: `${this.matchId}:${sessionId}`,
      waveReached: this.waveNumber,
      wavesCompleted: Math.max(st.wavesCompleted, this.wavesCompleted),
      score,
      enemiesDefeated: st.enemiesDefeated,
      bossesDefeated: st.bossesDefeated,
      dropsCollected: st.dropsCollected,
      orbsCollected: st.orbsCollected,
      noDamageWaves: st.noDamageWaves,
    };
  }

  /**
   * Registra la derrota de un enemigo en Supervivencia Online y genera drops físicos
   * autoritativos en sus coordenadas exactas (sin recolección automática).
   */
  public onEnemyDefeated(
    state: ArenaRoomState,
    archetypeId: EnemyArchetypeId,
    x: number,
    y: number,
    isWaveBoss: boolean,
    attackerSessionId?: string
  ): void {
    if (!this.isActive(state)) return;
    this.ensureInitialized(state);

    this.totalEnemiesDefeated += 1;
    if (isWaveBoss) {
      this.totalBossesDefeated += 1;
      this.bossAliveInWave = false;
    }

    if (attackerSessionId) {
      const st = this.statsBySession.get(attackerSessionId);
      if (st) {
        st.enemiesDefeated += 1;
        if (isWaveBoss) {
          st.bossesDefeated += 1;
        }
      }
    }

    const baseReward = ENEMY_RESOURCE_REWARDS[archetypeId] ?? {
      parts: 8,
      modules: 0,
    };
    const parts = isWaveBoss ? Math.max(36, baseReward.parts * 3) : baseReward.parts;
    const modules = isWaveBoss
      ? Math.max(3, baseReward.modules + 3)
      : baseReward.modules;
    const kind: SurvivalDropKind = isWaveBoss
      ? 'BOSS_CORE'
      : modules > 0 && parts > 0
        ? 'RESOURCE_BUNDLE'
        : modules > 0
          ? 'MODULES'
          : 'PARTS';

    const angle = Math.random() * Math.PI * 2;
    this.spawnAuthoritativeDrop(state, {
      kind,
      x: x + Math.cos(angle) * 14,
      y: y + Math.sin(angle) * 14,
      parts,
      modules,
      orbKind: null,
      label: isWaveBoss
        ? `NÚCLEO +${parts}P +${modules}M`
        : modules > 0 && parts > 0
          ? `+${parts}P +${modules}M`
          : modules > 0
            ? `+${modules} MÓD`
            : `+${parts} PZS`,
      colorHex: isWaveBoss
        ? '#facc15'
        : kind === 'MODULES'
          ? '#38bdf8'
          : kind === 'RESOURCE_BUNDLE'
            ? '#34d399'
            : '#fbbf24',
    });

    const orbChance = isWaveBoss
      ? SURVIVAL_DROP_CONFIG.bossOrbDropChance
      : SURVIVAL_DROP_CONFIG.enemyOrbDropChance;
    if (Math.random() < orbChance) {
      const orbKind = pickWeightedSurvivalOrbKind(Math.random(), isWaveBoss);
      const orbDef = SURVIVAL_ORBS_BY_KIND[orbKind];
      this.spawnAuthoritativeDrop(state, {
        kind: 'ORB',
        x: x + Math.cos(angle + Math.PI) * 26,
        y: y + Math.sin(angle + Math.PI) * 26,
        parts: 0,
        modules: 0,
        orbKind,
        label: orbDef.shortLabel,
        colorHex: orbDef.colorHex,
      });
    }
  }

  /**
   * Tick autoritativo (20 Hz): avanza oleadas, genera enemigos escalados,
   * expira drops al superar su TTL y valida recogidas de drops sin duplicados.
   */
  public step(state: ArenaRoomState, deltaTimeMs: number): void {
    if (!this.isActive(state)) return;
    this.ensureInitialized(state);

    const safeDelta = Math.max(0, Math.min(250, deltaTimeMs));
    this.elapsedMs += safeDelta;

    // 1. Limpiar orbes expirados de cada jugador
    this.activeOrbsBySession.forEach((list, sid) => {
      const pruned = pruneExpiredSurvivalOrbs(list, this.elapsedMs);
      if (pruned.length !== list.length) {
        this.activeOrbsBySession.set(sid, pruned);
      }
    });

    // 2. Ciclo de oleadas + detección de eliminación total del equipo (solo durante IN_GAME)
    if (state.phase === 'IN_GAME') {
      const wipeHandled = this.stepFullTeamWipeCheck(state);
      if (!wipeHandled) {
        this.stepWaveLifecycle(state);
        this.stepAuthoritativeDrops(state);
      }
    }

    // 3. Sincronizar estado hacia Colyseus
    this.syncSchemaState(state, false);
  }

  /**
   * Detecta cuando TODOS los jugadores presentes en la sala han muerto.
   * Si queda al menos un jugador vivo en la sala, NO se reinicia la oleada.
   * Cuando todos mueren, inicia una breve cuenta atrás visual y reinicia la sala
   * completa desde la Oleada 1 con todos los jugadores en Nivel 1.
   */
  private stepFullTeamWipeCheck(state: ArenaRoomState): boolean {
    let totalPlayers = 0;
    let connectedPlayers = 0;
    let aliveConnectedPlayers = 0;
    let aliveAnyPlayers = 0;

    state.players.forEach((player) => {
      totalPlayers += 1;
      if (!player.isDefeated) {
        aliveAnyPlayers += 1;
      }
      if (player.connected) {
        connectedPlayers += 1;
        if (!player.isDefeated) {
          aliveConnectedPlayers += 1;
        }
      }
    });

    if (totalPlayers === 0) {
      this.teamWipePending = false;
      return false;
    }

    const allPlayersDead =
      connectedPlayers > 0 ? aliveConnectedPlayers === 0 : aliveAnyPlayers === 0;

    if (!this.teamWipePending) {
      if (!allPlayersDead) {
        return false;
      }
      this.teamWipePending = true;
      this.teamWipeResetAtMs = this.elapsedMs + this.teamWipeDelayMs;
      this.setBanner(
        'TODOS LOS PILOTOS CAÍDOS',
        'Reiniciando desde Oleada 1 · Nivel 1...',
        'WARNING',
        this.teamWipeDelayMs + 450
      );
      this.syncSchemaState(state, true);
      if (this.teamWipeDelayMs > 0) {
        return true;
      }
    }

    if (this.elapsedMs >= this.teamWipeResetAtMs) {
      this.hooks.onFullTeamWipeReset?.(state);
      this.resetMatchToWaveOne(state);
      return true;
    }

    return true;
  }

  private stepWaveLifecycle(state: ArenaRoomState): void {
    if (this.phase === 'PREPARE' || this.phase === 'TRANSITION') {
      if (this.elapsedMs >= this.phaseTransitionEndAtMs) {
        this.phase = 'COMBAT';
        this.enemiesSpawnedInWave = 0;
        this.bossSpawnedInWave = false;
        this.bossAliveInWave = false;
        this.lastSpawnAtMs = this.elapsedMs - this.composition.spawnIntervalMs;
        this.statsBySession.forEach((st) => {
          st.tookDamageThisWave = false;
        });

        const scaling = this.composition.scaling;
        const subtitle = scaling.steppedUpThisWave
          ? `¡ESCALADO +HP ${Math.round((scaling.enemyHpMultiplier - 1) * 100)}% · +DAÑO ${Math.round((scaling.enemyDamageMultiplier - 1) * 100)}%!`
          : this.composition.bossArchetypeId
            ? `Oleada de Jefe · ${this.composition.totalEnemies} enemigos + Jefe de Oleada`
            : `${this.composition.totalEnemies} enemigos hostiles detectados`;

        this.setBanner(
          `OLEADA ${this.waveNumber}`,
          subtitle,
          this.composition.bossArchetypeId
            ? 'BOSS'
            : scaling.steppedUpThisWave
              ? 'WARNING'
              : 'INFO',
          3200
        );
      }
      return;
    }

    const activeEnemies = state.enemies.size;
    const remainingToSpawn = Math.max(
      0,
      this.composition.totalEnemies - this.enemiesSpawnedInWave
    );

    if (
      remainingToSpawn > 0 &&
      activeEnemies < this.composition.maxSimultaneousEnemies &&
      this.elapsedMs - this.lastSpawnAtMs >= this.composition.spawnIntervalMs
    ) {
      const pool = this.composition.archetypePool;
      const archetypeId = pool[this.enemiesSpawnedInWave % pool.length];
      const spawned = this.hooks.spawnScaledWaveEnemy(
        state,
        archetypeId,
        this.composition.scaling.enemyHpMultiplier,
        this.composition.scaling.enemyDamageMultiplier,
        false
      );
      if (spawned) {
        this.enemiesSpawnedInWave += 1;
        this.lastSpawnAtMs = this.elapsedMs;
      }
    }

    // Jefe de oleada en oleadas múltiplo de 3 (HP y daño reforzados de Jefe)
    if (
      this.composition.bossArchetypeId &&
      !this.bossSpawnedInWave &&
      this.enemiesSpawnedInWave >= Math.ceil(this.composition.totalEnemies * 0.5)
    ) {
      const bossSpawned = this.hooks.spawnScaledWaveEnemy(
        state,
        'APEX_BOSS',
        this.composition.scaling.enemyHpMultiplier * 1.45,
        this.composition.scaling.enemyDamageMultiplier * 1.25,
        true
      );
      if (bossSpawned) {
        this.bossSpawnedInWave = true;
        this.bossAliveInWave = true;
        this.setBanner(
          '¡JEFE DE OLEADA DETECTADO!',
          `Oleada ${this.waveNumber} · Blindaje reforzado`,
          'BOSS',
          3000
        );
      }
    }

    const allSpawnedAndCleared =
      this.enemiesSpawnedInWave >= this.composition.totalEnemies &&
      state.enemies.size === 0 &&
      (!this.composition.bossArchetypeId ||
        (this.bossSpawnedInWave && !this.bossAliveInWave));

    if (allSpawnedAndCleared) {
      const completedWave = this.waveNumber;
      this.wavesCompleted += 1;

      state.players.forEach((player, sid) => {
        if (player.isDefeated) return;
        const st = this.statsBySession.get(sid);
        if (st) {
          st.wavesCompleted += 1;
          if (!st.tookDamageThisWave) {
            st.noDamageWaves += 1;
          }
        }
        this.hooks.grantResources(
          player,
          this.composition.waveClearBonusModules,
          this.composition.waveClearBonusParts,
          `Oleada ${completedWave} completada`
        );
        this.hooks.grantXp(player, this.composition.waveClearBonusXp);
      });

      this.waveNumber = completedWave + 1;
      this.composition = buildSurvivalWaveComposition(
        this.waveNumber,
        Math.max(1, state.players.size)
      );
      this.phase = 'TRANSITION';
      this.phaseTransitionEndAtMs = this.elapsedMs + SURVIVAL_WAVE_TRANSITION_MS;

      const nextNote = this.composition.scaling.steppedUpThisWave
        ? `Próxima oleada ${this.waveNumber}: Enemigos reforzados`
        : `Preparando oleada ${this.waveNumber}...`;
      this.setBanner(
        `OLEADA ${completedWave} COMPLETADA`,
        nextNote,
        'SUCCESS',
        SURVIVAL_WAVE_TRANSITION_MS - 200
      );
    }
  }

  private spawnAuthoritativeDrop(
    state: ArenaRoomState,
    input: {
      readonly kind: SurvivalDropKind;
      readonly x: number;
      readonly y: number;
      readonly parts: number;
      readonly modules: number;
      readonly orbKind: SurvivalOrbKind | null;
      readonly label: string;
      readonly colorHex: string;
    }
  ): SurvivalWorldDropSchema {
    if (this.dropsRuntime.size >= SURVIVAL_DROP_CONFIG.maxActiveDrops) {
      const oldestKey = this.dropsRuntime.keys().next().value;
      if (oldestKey) {
        this.dropsRuntime.delete(oldestKey);
        state.survivalDrops.delete(oldestKey);
      }
    }

    this.dropSeq += 1;
    const id = `sdrop-${this.dropSeq}`;
    const clampedX = Math.max(90, Math.min(state.worldWidth - 90, input.x));
    const clampedY = Math.max(90, Math.min(state.worldHeight - 90, input.y));

    const schemaDrop = new SurvivalWorldDropSchema();
    schemaDrop.id = id;
    schemaDrop.kind = input.kind;
    schemaDrop.x = Math.round(clampedX * 10) / 10;
    schemaDrop.y = Math.round(clampedY * 10) / 10;
    schemaDrop.parts = Math.max(0, Math.round(input.parts));
    schemaDrop.modules = Math.max(0, Math.round(input.modules));
    schemaDrop.orbKind = input.orbKind ?? '';
    schemaDrop.label = input.label;
    schemaDrop.colorHex = input.colorHex;
    schemaDrop.remainingMs = SURVIVAL_DROP_CONFIG.ttlMs;

    state.survivalDrops.set(id, schemaDrop);
    this.dropsRuntime.set(id, {
      id,
      kind: input.kind,
      x: schemaDrop.x,
      y: schemaDrop.y,
      parts: schemaDrop.parts,
      modules: schemaDrop.modules,
      orbKind: input.orbKind,
      label: input.label,
      colorHex: input.colorHex,
      expiresAtMs: this.elapsedMs + SURVIVAL_DROP_CONFIG.ttlMs,
      claimed: false,
    });

    return schemaDrop;
  }

  /**
   * Valida recogida física por proximidad y expiración TTL en el servidor.
   * El flag `drop.claimed` + borrado inmediato garantiza que jamás dos jugadores
   * puedan reclamar el mismo drop en el mismo tick.
   */
  private stepAuthoritativeDrops(state: ArenaRoomState): void {
    const pickupRadius = SURVIVAL_DROP_CONFIG.pickupRadiusPx + 18;

    for (const [id, drop] of this.dropsRuntime.entries()) {
      const remainingMs = drop.expiresAtMs - this.elapsedMs;
      if (remainingMs <= 0 || drop.claimed) {
        this.dropsRuntime.delete(id);
        state.survivalDrops.delete(id);
        continue;
      }

      const schemaDrop = state.survivalDrops.get(id);
      if (schemaDrop) {
        schemaDrop.remainingMs = Math.max(
          0,
          Math.min(65535, Math.round(remainingMs))
        );
      }

      // Buscar el jugador vivo más cercano dentro del radio de recogida física
      let winner: PlayerSchema | null = null;
      let bestDist = Infinity;
      state.players.forEach((player) => {
        if (player.isDefeated) return;
        const dist = Math.hypot(player.x - drop.x, player.y - drop.y);
        if (dist <= pickupRadius && dist < bestDist) {
          bestDist = dist;
          winner = player;
        }
      });

      if (winner) {
        this.claimDropForPlayer(state, drop, winner);
      }
    }
  }

  public tryValidateManualPickup(
    state: ArenaRoomState,
    player: PlayerSchema,
    dropId: string
  ): boolean {
    const drop = this.dropsRuntime.get(dropId);
    if (!drop || drop.claimed || player.isDefeated) return false;
    if (this.elapsedMs >= drop.expiresAtMs) {
      this.dropsRuntime.delete(dropId);
      state.survivalDrops.delete(dropId);
      return false;
    }
    const dist = Math.hypot(player.x - drop.x, player.y - drop.y);
    if (dist > SURVIVAL_DROP_CONFIG.pickupRadiusPx + 24) {
      return false;
    }
    this.claimDropForPlayer(state, drop, player);
    return true;
  }

  private claimDropForPlayer(
    state: ArenaRoomState,
    drop: ServerDropRuntime,
    player: PlayerSchema
  ): void {
    if (drop.claimed) return;
    drop.claimed = true;
    this.dropsRuntime.delete(drop.id);
    state.survivalDrops.delete(drop.id);

    this.totalDropsCollected += 1;
    const st = this.statsBySession.get(player.sessionId);
    if (st) {
      st.dropsCollected += 1;
    }

    if (drop.kind === 'ORB' && drop.orbKind) {
      this.totalOrbsCollected += 1;
      if (st) {
        st.orbsCollected += 1;
      }
      const prev = this.activeOrbsBySession.get(player.sessionId) ?? [];
      const next = applySurvivalOrbPickup(prev, drop.orbKind, this.elapsedMs);
      this.activeOrbsBySession.set(player.sessionId, next);

      const def = SURVIVAL_ORBS_BY_KIND[drop.orbKind];
      this.hooks.emitCombatEvent({
        eventId: `surv-orb-${this.dropSeq}-${Math.round(this.elapsedMs)}`,
        kind: 'AUX_SKILL_ACTIVATED',
        sessionId: player.sessionId,
        x: drop.x,
        y: drop.y,
        colorHex: def.colorHex,
        label: `${def.polarity === 'POSITIVE' ? '▲' : '▼'} ${def.name}`,
      });
      this.syncSchemaState(state, true);
    } else {
      this.hooks.grantResources(
        player,
        drop.modules,
        drop.parts,
        drop.label
      );
    }
  }

  private setBanner(
    title: string,
    subtitle: string,
    tone: 'INFO' | 'SUCCESS' | 'WARNING' | 'BOSS',
    durationMs: number
  ): void {
    this.bannerTitle = title;
    this.bannerSubtitle = subtitle;
    this.bannerTone = tone;
    this.bannerExpiresAtMs = this.elapsedMs + durationMs;
  }

  private syncSchemaState(state: ArenaRoomState, forceJson: boolean): void {
    const sw = state.survivalWave;
    sw.active = true;
    sw.matchId = this.matchId;
    sw.waveNumber = this.waveNumber;
    sw.phase = this.phase;
    sw.scalingTier = this.composition.scaling.scalingTier;
    sw.enemyHpMultiplier = this.composition.scaling.enemyHpMultiplier;
    sw.enemyDamageMultiplier = this.composition.scaling.enemyDamageMultiplier;
    const unspawned = Math.max(
      0,
      this.composition.totalEnemies - this.enemiesSpawnedInWave
    );
    sw.enemiesRemaining =
      this.phase === 'COMBAT' ? state.enemies.size + unspawned : 0;
    sw.totalEnemies = this.composition.totalEnemies;
    const rawRemainingMs =
      this.phase === 'PREPARE' || this.phase === 'TRANSITION'
        ? Math.max(0, Math.min(65535, Math.round(this.phaseTransitionEndAtMs - this.elapsedMs)))
        : 0;
    const quantizedRemainingMs =
      rawRemainingMs <= 0 ? 0 : Math.ceil(rawRemainingMs / 100) * 100;
    if (sw.transitionRemainingMs !== quantizedRemainingMs) {
      sw.transitionRemainingMs = quantizedRemainingMs;
    }
    sw.bossActive = this.bossAliveInWave;
    sw.wavesCompleted = this.wavesCompleted;
    sw.enemiesDefeated = this.totalEnemiesDefeated;
    sw.bossesDefeated = this.totalBossesDefeated;
    sw.dropsCollected = this.totalDropsCollected;
    sw.orbsCollected = this.totalOrbsCollected;
    sw.score = computeSurvivalMatchScore({
      wavesCompleted: this.wavesCompleted,
      enemiesDefeated: this.totalEnemiesDefeated,
      bossesDefeated: this.totalBossesDefeated,
      dropsCollected: this.totalDropsCollected,
      orbsCollected: this.totalOrbsCollected,
    });

    const showBanner = this.elapsedMs < this.bannerExpiresAtMs;
    const nextBannerTitle = showBanner ? this.bannerTitle : '';
    const nextBannerSubtitle = showBanner ? this.bannerSubtitle : '';
    if (sw.bannerTitle !== nextBannerTitle) {
      sw.bannerTitle = nextBannerTitle;
    }
    if (sw.bannerSubtitle !== nextBannerSubtitle) {
      sw.bannerSubtitle = nextBannerSubtitle;
    }
    if (sw.bannerTone !== this.bannerTone) {
      sw.bannerTone = this.bannerTone;
    }

    if (forceJson || this.elapsedMs - this.lastJsonSyncAtMs >= 250) {
      this.lastJsonSyncAtMs = this.elapsedMs;
      const orbsMap: Record<
        string,
        Array<{
          kind: SurvivalOrbKind;
          polarity: 'POSITIVE' | 'NEGATIVE';
          remainingMs: number;
          durationMs: number;
        }>
      > = {};
      this.activeOrbsBySession.forEach((_, sid) => {
        const mods = this.getPlayerOrbModifiers(sid);
        if (mods.activeOrbs.length > 0) {
          orbsMap[sid] = mods.activeOrbs.map((o) => ({
            kind: o.kind,
            polarity: o.polarity,
            remainingMs: Math.ceil(o.remainingMs / 250) * 250,
            durationMs: o.durationMs,
          }));
        }
      });
      const nextOrbsJson = JSON.stringify(orbsMap);
      if (forceJson || nextOrbsJson !== this.lastSerializedOrbsJson) {
        this.lastSerializedOrbsJson = nextOrbsJson;
        sw.playerOrbsJson = nextOrbsJson;
      }

      const cosMap: Record<string, { skinId: string; trailId: string }> = {};
      this.cosmeticsBySession.forEach((v, sid) => {
        cosMap[sid] = v;
      });
      const nextCosmeticsJson = JSON.stringify(cosMap);
      if (forceJson || nextCosmeticsJson !== this.lastSerializedCosmeticsJson) {
        this.lastSerializedCosmeticsJson = nextCosmeticsJson;
        sw.playerCosmeticsJson = nextCosmeticsJson;
      }
    }
  }
}
