import Phaser from 'phaser';
import {
  BOSS_RESOURCE_REWARDS,
  ENEMY_RESOURCE_REWARDS,
} from '../../../shared/config/EconomyConfig';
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
  type SurvivalHudSnapshot,
  type SurvivalOrbKind,
  type SurvivalWaveComposition,
  type SurvivalWavePhase,
  type SurvivalWorldDropData,
} from '../../../shared/config/SurvivalConfig';
import type { BossArchetypeId, EnemyArchetypeId } from '../../../shared/types/SimulationTypes';
import type { Vector2D } from '../types/GameTypes';

export interface SurvivalWaveDropCallbacks {
  readonly onSpawnWaveEnemy: (
    archetypeId: EnemyArchetypeId,
    hpMultiplier: number,
    damageMultiplier: number,
    nowMs: number
  ) => boolean;
  readonly onSpawnWaveBoss: (
    bossArchetypeId: BossArchetypeId,
    hpMultiplier: number,
    damageMultiplier: number,
    nowMs: number
  ) => boolean;
  readonly getActiveEnemiesCount: () => number;
  readonly isWaveBossActive: () => boolean;
  readonly onResourceDropCollected: (
    dropId: string,
    parts: number,
    modules: number,
    label: string,
    position: Vector2D,
    nowMs: number
  ) => void;
  readonly onOrbCollected: (
    orbKind: SurvivalOrbKind,
    position: Vector2D,
    nowMs: number
  ) => void;
  readonly onWaveCleared: (
    waveNumber: number,
    bonusParts: number,
    bonusModules: number,
    bonusXp: number,
    noDamageWave: boolean,
    nowMs: number
  ) => void;
  readonly onBannerSound?: (kind: 'WAVE_START' | 'WAVE_CLEAR' | 'DROP_PICKUP' | 'ORB_POS' | 'ORB_NEG') => void;
}

interface InternalDropEntry extends SurvivalWorldDropData {
  readonly spawnOriginX: number;
  readonly spawnOriginY: number;
  readonly bobPhase: number;
  labelObj: Phaser.GameObjects.Text;
}

interface PickupBurstVfx {
  x: number;
  y: number;
  color: number;
  createdAtMs: number;
  durationMs: number;
}

/**
 * Sistema completo de Oleadas, Drops Físicos (sin recolección automática) y 7 Orbes
 * Temporales para Supervivencia Offline (`ArenaScene`).
 * Comparte todas las fórmulas y reglas con el servidor autoritativo (`shared/config/SurvivalConfig.ts`).
 */
export class SurvivalWaveDropSystem {
  private readonly scene: Phaser.Scene;
  private readonly callbacks: SurvivalWaveDropCallbacks;
  private readonly dropGraphics: Phaser.GameObjects.Graphics;
  private readonly orbAuraGraphics: Phaser.GameObjects.Graphics;

  private matchId: string = `surv-off-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  private phase: SurvivalWavePhase = 'PREPARE';
  private waveNumber: number = 1;
  private composition: SurvivalWaveComposition = buildSurvivalWaveComposition(1, 1);
  private enemiesSpawnedInWave: number = 0;
  private enemiesDefeatedInWave: number = 0;
  private bossSpawnedInWave: boolean = false;
  private bossDefeatedInWave: boolean = false;
  private lastSpawnAtMs: number = 0;
  private phaseTransitionEndAtMs: number = 0;
  private tookDamageInCurrentWave: boolean = false;

  // Estadísticas acumuladas de la partida actual (se resetean al salir/reiniciar)
  private wavesCompleted: number = 0;
  private totalEnemiesDefeated: number = 0;
  private totalBossesDefeated: number = 0;
  private totalDropsCollected: number = 0;
  private totalOrbsCollected: number = 0;
  private noDamageWaves: number = 0;

  // Banner temporal de oleada / escalado
  private bannerTitle: string | null = null;
  private bannerSubtitle: string | null = null;
  private bannerTone: 'INFO' | 'SUCCESS' | 'WARNING' | 'BOSS' = 'INFO';
  private bannerExpiresAtMs: number = 0;

  // Drops físicos activos en el mapa
  private dropSeq: number = 0;
  private readonly drops: Map<string, InternalDropEntry> = new Map();
  private pickupBursts: PickupBurstVfx[] = [];

  // Orbes activos en el jugador
  private activeOrbsRaw: Array<{
    kind: SurvivalOrbKind;
    startedAtMs: number;
    expiresAtMs: number;
  }> = [];

  constructor(scene: Phaser.Scene, callbacks: SurvivalWaveDropCallbacks) {
    this.scene = scene;
    this.callbacks = callbacks;

    this.dropGraphics = this.scene.add.graphics();
    this.dropGraphics.setDepth(15);

    this.orbAuraGraphics = this.scene.add.graphics();
    this.orbAuraGraphics.setDepth(24);
  }

  public startNewMatch(nowMs: number): void {
    this.clearAllDrops();
    this.activeOrbsRaw = [];
    this.pickupBursts = [];
    this.matchId = `surv-off-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    this.waveNumber = 1;
    this.composition = buildSurvivalWaveComposition(1, 1);
    this.phase = 'PREPARE';
    this.phaseTransitionEndAtMs = nowMs + SURVIVAL_WAVE_INITIAL_DELAY_MS;
    this.enemiesSpawnedInWave = 0;
    this.enemiesDefeatedInWave = 0;
    this.bossSpawnedInWave = false;
    this.bossDefeatedInWave = false;
    this.tookDamageInCurrentWave = false;
    this.wavesCompleted = 0;
    this.totalEnemiesDefeated = 0;
    this.totalBossesDefeated = 0;
    this.totalDropsCollected = 0;
    this.totalOrbsCollected = 0;
    this.noDamageWaves = 0;

    this.setBanner(
      'OLEADA 1 INMINENTE',
      'Recoge drops físicos y orbes del campo de batalla',
      'INFO',
      nowMs + 2800
    );
  }

  public getMatchId(): string {
    return this.matchId;
  }

  public notifyPlayerTookDamage(): void {
    this.tookDamageInCurrentWave = true;
  }

  public getOrbModifiers(nowMs: number): ResolvedSurvivalOrbModifiers {
    this.activeOrbsRaw = pruneExpiredSurvivalOrbs(this.activeOrbsRaw, nowMs);
    return resolveSurvivalOrbModifiers(this.activeOrbsRaw, nowMs);
  }

  public clearTemporaryEffects(): void {
    this.activeOrbsRaw = [];
    this.orbAuraGraphics.clear();
  }

  /**
   * Llamado al derrotar un enemigo normal: registra progreso de oleada y suelta drops físicos en sus coordenadas.
   */
  public handleEnemyDefeated(
    enemyId: string,
    archetypeId: EnemyArchetypeId,
    displayName: string,
    position: Vector2D,
    nowMs: number
  ): void {
    this.totalEnemiesDefeated += 1;
    this.enemiesDefeatedInWave += 1;

    const reward = ENEMY_RESOURCE_REWARDS[archetypeId] ?? {
      parts: 6,
      modules: 0,
    };

    const kind: SurvivalDropKind =
      reward.modules > 0 && reward.parts > 0
        ? 'RESOURCE_BUNDLE'
        : reward.modules > 0
          ? 'MODULES'
          : 'PARTS';

    const offsetAngle = Math.random() * Math.PI * 2;
    this.spawnWorldDrop({
      kind,
      x: position.x + Math.cos(offsetAngle) * 14,
      y: position.y + Math.sin(offsetAngle) * 14,
      originX: position.x,
      originY: position.y,
      parts: reward.parts,
      modules: reward.modules,
      orbKind: null,
      label:
        reward.modules > 0 && reward.parts > 0
          ? `+${reward.parts}P +${reward.modules}M`
          : reward.modules > 0
            ? `+${reward.modules} MÓD`
            : `+${reward.parts} PZS`,
      colorHex:
        kind === 'MODULES'
          ? '#38bdf8'
          : kind === 'RESOURCE_BUNDLE'
            ? '#34d399'
            : '#fbbf24',
      nowMs,
    });

    // Posibilidad de soltar uno de los 7 Orbes temporales
    if (Math.random() < SURVIVAL_DROP_CONFIG.enemyOrbDropChance) {
      const orbKind = pickWeightedSurvivalOrbKind(Math.random(), false);
      const orbDef = SURVIVAL_ORBS_BY_KIND[orbKind];
      const orbAngle = offsetAngle + Math.PI;
      this.spawnWorldDrop({
        kind: 'ORB',
        x: position.x + Math.cos(orbAngle) * 26,
        y: position.y + Math.sin(orbAngle) * 26,
        originX: position.x,
        originY: position.y,
        parts: 0,
        modules: 0,
        orbKind,
        label: orbDef.shortLabel,
        colorHex: orbDef.colorHex,
        nowMs,
      });
    }

    // Evitar warnings de variable sin uso
    void enemyId;
    void displayName;
  }

  /**
   * Llamado al derrotar un Jefe: registra baja y suelta un núcleo de recursos + orbe positivo garantizado.
   */
  public handleBossDefeated(
    bossId: string,
    bossArchetypeId: BossArchetypeId,
    displayName: string,
    position: Vector2D,
    nowMs: number
  ): void {
    this.totalBossesDefeated += 1;
    this.bossDefeatedInWave = true;

    const reward = BOSS_RESOURCE_REWARDS[bossArchetypeId] ?? {
      parts: 40,
      modules: 4,
    };

    this.spawnWorldDrop({
      kind: 'BOSS_CORE',
      x: position.x - 24,
      y: position.y,
      originX: position.x,
      originY: position.y,
      parts: reward.parts,
      modules: reward.modules,
      orbKind: null,
      label: `NÚCLEO +${reward.parts}P +${reward.modules}M`,
      colorHex: '#facc15',
      nowMs,
    });

    const orbKind = pickWeightedSurvivalOrbKind(Math.random(), true);
    const orbDef = SURVIVAL_ORBS_BY_KIND[orbKind];
    this.spawnWorldDrop({
      kind: 'ORB',
      x: position.x + 28,
      y: position.y,
      originX: position.x,
      originY: position.y,
      parts: 0,
      modules: 0,
      orbKind,
      label: orbDef.shortLabel,
      colorHex: orbDef.colorHex,
      nowMs,
    });

    void bossId;
    void displayName;
  }

  public update(
    playerPosition: Vector2D,
    playerHullRadius: number,
    isPlayerDefeated: boolean,
    nowMs: number
  ): ResolvedSurvivalOrbModifiers {
    // 1. Limpiar orbes expirados
    this.activeOrbsRaw = pruneExpiredSurvivalOrbs(this.activeOrbsRaw, nowMs);

    // 2. Actualizar ciclo de oleadas
    if (!isPlayerDefeated) {
      this.stepWaveLifecycle(nowMs);
    }

    // 3. Actualizar drops físicos (expiración TTL + recogida estrictamente por proximidad)
    this.stepDrops(playerPosition, playerHullRadius, isPlayerDefeated, nowMs);

    // 4. Renderizar drops físicos y auras de orbes activos sobre la nave
    const mods = resolveSurvivalOrbModifiers(this.activeOrbsRaw, nowMs);
    this.renderDropsAndBursts(playerPosition, nowMs);
    this.renderPlayerOrbAuras(playerPosition, playerHullRadius, mods, isPlayerDefeated, nowMs);

    return mods;
  }

  private stepWaveLifecycle(nowMs: number): void {
    if (this.phase === 'PREPARE' || this.phase === 'TRANSITION') {
      if (nowMs >= this.phaseTransitionEndAtMs) {
        this.phase = 'COMBAT';
        this.enemiesSpawnedInWave = 0;
        this.enemiesDefeatedInWave = 0;
        this.bossSpawnedInWave = false;
        this.bossDefeatedInWave = false;
        this.tookDamageInCurrentWave = false;
        this.lastSpawnAtMs = nowMs - this.composition.spawnIntervalMs;

        const scaling = this.composition.scaling;
        const subtitle = scaling.steppedUpThisWave
          ? `¡ESCALADO +HP ${Math.round((scaling.enemyHpMultiplier - 1) * 100)}% · +DAÑO ${Math.round((scaling.enemyDamageMultiplier - 1) * 100)}%!`
          : this.composition.bossArchetypeId
            ? `Oleada de Jefe · ${this.composition.totalEnemies} enemigos + Jefe`
            : `${this.composition.totalEnemies} enemigos hostiles en camino`;

        this.setBanner(
          `OLEADA ${this.waveNumber}`,
          subtitle,
          this.composition.bossArchetypeId
            ? 'BOSS'
            : scaling.steppedUpThisWave
              ? 'WARNING'
              : 'INFO',
          nowMs + 3100
        );
        this.callbacks.onBannerSound?.('WAVE_START');
      }
      return;
    }

    // Fase COMBAT: generar enemigos de la oleada hasta completar el total
    const activeEnemies = this.callbacks.getActiveEnemiesCount();
    const remainingToSpawn = Math.max(
      0,
      this.composition.totalEnemies - this.enemiesSpawnedInWave
    );

    if (
      remainingToSpawn > 0 &&
      activeEnemies < this.composition.maxSimultaneousEnemies &&
      nowMs - this.lastSpawnAtMs >= this.composition.spawnIntervalMs
    ) {
      const pool = this.composition.archetypePool;
      const archetypeId = pool[this.enemiesSpawnedInWave % pool.length];
      const spawned = this.callbacks.onSpawnWaveEnemy(
        archetypeId,
        this.composition.scaling.enemyHpMultiplier,
        this.composition.scaling.enemyDamageMultiplier,
        nowMs
      );
      if (spawned) {
        this.enemiesSpawnedInWave += 1;
        this.lastSpawnAtMs = nowMs;
      }
    }

    // En oleadas múltiplo de 3, invocar al Jefe cuando queda menos de la mitad de la oleada
    if (
      this.composition.bossArchetypeId &&
      !this.bossSpawnedInWave &&
      this.enemiesSpawnedInWave >= Math.ceil(this.composition.totalEnemies * 0.5)
    ) {
      const triggered = this.callbacks.onSpawnWaveBoss(
        this.composition.bossArchetypeId,
        this.composition.scaling.enemyHpMultiplier,
        this.composition.scaling.enemyDamageMultiplier,
        nowMs
      );
      if (triggered) {
        this.bossSpawnedInWave = true;
      }
    }

    // Verificar fin de oleada
    const allEnemiesDefeated =
      this.enemiesSpawnedInWave >= this.composition.totalEnemies &&
      activeEnemies === 0;
    const bossRequirementMet =
      !this.composition.bossArchetypeId ||
      (this.bossSpawnedInWave &&
        (this.bossDefeatedInWave || !this.callbacks.isWaveBossActive()));

    if (allEnemiesDefeated && bossRequirementMet) {
      const completedWave = this.waveNumber;
      const wasNoDamage = !this.tookDamageInCurrentWave;
      this.wavesCompleted += 1;
      if (wasNoDamage) {
        this.noDamageWaves += 1;
      }

      this.callbacks.onWaveCleared(
        completedWave,
        this.composition.waveClearBonusParts,
        this.composition.waveClearBonusModules,
        this.composition.waveClearBonusXp,
        wasNoDamage,
        nowMs
      );
      this.callbacks.onBannerSound?.('WAVE_CLEAR');

      this.waveNumber = completedWave + 1;
      this.composition = buildSurvivalWaveComposition(this.waveNumber, 1);
      this.phase = 'TRANSITION';
      this.phaseTransitionEndAtMs = nowMs + SURVIVAL_WAVE_TRANSITION_MS;

      const nextScaleMsg = this.composition.scaling.steppedUpThisWave
        ? `Próxima oleada ${this.waveNumber}: Enemigos reforzados`
        : `Siguiente oleada ${this.waveNumber} en breve`;

      this.setBanner(
        `OLEADA ${completedWave} COMPLETADA`,
        `${wasNoDamage ? '¡Sin daño! · ' : ''}${nextScaleMsg}`,
        'SUCCESS',
        nowMs + SURVIVAL_WAVE_TRANSITION_MS - 200
      );
    }
  }

  private spawnWorldDrop(input: {
    readonly kind: SurvivalDropKind;
    readonly x: number;
    readonly y: number;
    readonly originX: number;
    readonly originY: number;
    readonly parts: number;
    readonly modules: number;
    readonly orbKind: SurvivalOrbKind | null;
    readonly label: string;
    readonly colorHex: string;
    readonly nowMs: number;
  }): void {
    // Limitar cantidad máxima de drops simultáneos retirando el más antiguo
    if (this.drops.size >= SURVIVAL_DROP_CONFIG.maxActiveDrops) {
      const oldestKey = this.drops.keys().next().value;
      if (oldestKey) {
        const old = this.drops.get(oldestKey);
        old?.labelObj.destroy();
        this.drops.delete(oldestKey);
      }
    }

    this.dropSeq += 1;
    const id = `sdrop-${this.dropSeq}`;

    const labelObj = this.scene.add.text(input.x, input.y + 20, input.label, {
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: '10px',
      fontStyle: 'bold',
      color: input.colorHex,
      stroke: '#020617',
      strokeThickness: 3,
    });
    labelObj.setOrigin(0.5, 0.5);
    labelObj.setDepth(16);

    this.drops.set(id, {
      id,
      kind: input.kind,
      x: input.x,
      y: input.y,
      spawnOriginX: input.originX,
      spawnOriginY: input.originY,
      parts: input.parts,
      modules: input.modules,
      orbKind: input.orbKind,
      label: input.label,
      colorHex: input.colorHex,
      createdAtMs: input.nowMs,
      expiresAtMs: input.nowMs + SURVIVAL_DROP_CONFIG.ttlMs,
      bobPhase: this.dropSeq * 1.13,
      labelObj,
    });
  }

  private stepDrops(
    playerPosition: Vector2D,
    playerHullRadius: number,
    isPlayerDefeated: boolean,
    nowMs: number
  ): void {
    const pickupDist = SURVIVAL_DROP_CONFIG.pickupRadiusPx + playerHullRadius * 0.45;

    for (const [id, drop] of this.drops.entries()) {
      // 1. Expiración por TTL configurable
      if (nowMs >= drop.expiresAtMs) {
        drop.labelObj.destroy();
        this.drops.delete(id);
        continue;
      }

      // 2. Recogida física únicamente al acercarse al radio del drop (sin auto-recolección)
      if (!isPlayerDefeated) {
        const dist = Math.hypot(
          playerPosition.x - drop.x,
          playerPosition.y - drop.y
        );
        if (dist <= pickupDist) {
          this.collectDrop(drop, nowMs);
        }
      }
    }
  }

  private collectDrop(drop: InternalDropEntry, nowMs: number): void {
    drop.labelObj.destroy();
    this.drops.delete(drop.id);

    this.totalDropsCollected += 1;

    const colorNum = Phaser.Display.Color.HexStringToColor(drop.colorHex).color;
    this.pickupBursts.push({
      x: drop.x,
      y: drop.y,
      color: colorNum,
      createdAtMs: nowMs,
      durationMs: 360,
    });

    if (drop.kind === 'ORB' && drop.orbKind) {
      this.totalOrbsCollected += 1;
      this.activeOrbsRaw = applySurvivalOrbPickup(
        this.activeOrbsRaw,
        drop.orbKind,
        nowMs
      );
      const orbDef = SURVIVAL_ORBS_BY_KIND[drop.orbKind];
      this.callbacks.onOrbCollected(
        drop.orbKind,
        { x: drop.x, y: drop.y },
        nowMs
      );
      this.callbacks.onBannerSound?.(
        orbDef.polarity === 'POSITIVE' ? 'ORB_POS' : 'ORB_NEG'
      );
    } else {
      this.callbacks.onResourceDropCollected(
        drop.id,
        drop.parts,
        drop.modules,
        drop.label,
        { x: drop.x, y: drop.y },
        nowMs
      );
      this.callbacks.onBannerSound?.('DROP_PICKUP');
    }
  }

  private renderDropsAndBursts(playerPosition: Vector2D, nowMs: number): void {
    this.dropGraphics.clear();

    for (const drop of this.drops.values()) {
      const ageMs = Math.max(0, nowMs - drop.createdAtMs);
      const remainingMs = Math.max(0, drop.expiresAtMs - nowMs);

      // Animación de aparición (pop-out desde la posición de muerte)
      const spawnProgress = Math.min(1, ageMs / 280);
      const easeOut = 1 - Math.pow(1 - spawnProgress, 3);
      const curX = drop.spawnOriginX + (drop.x - drop.spawnOriginX) * easeOut;
      const curYBase = drop.spawnOriginY + (drop.y - drop.spawnOriginY) * easeOut;
      const bobOffset = Math.sin(nowMs * 0.0055 + drop.bobPhase) * 3.8;
      const curY = curYBase + bobOffset;

      // Animación de parpadeo previo a desaparecer
      let alpha = 0.96;
      if (remainingMs < SURVIVAL_DROP_CONFIG.despawnWarningMs) {
        const blinkFreq = remainingMs < 1400 ? 0.032 : 0.016;
        alpha = 0.3 + 0.65 * Math.abs(Math.sin(nowMs * blinkFreq));
      }

      const scale = 0.4 + 0.6 * easeOut;
      const baseR = SURVIVAL_DROP_CONFIG.visualRadiusPx * scale;
      const colorNum = Phaser.Display.Color.HexStringToColor(drop.colorHex).color;

      // Indicador sutil de radio de recogida cuando el jugador se acerca (< 170 px)
      const distToPlayer = Math.hypot(playerPosition.x - curX, playerPosition.y - curY);
      if (distToPlayer < 175) {
        const proxAlpha = Math.min(0.42, (1 - distToPlayer / 175) * 0.5) * alpha;
        this.dropGraphics.lineStyle(1.4, colorNum, proxAlpha);
        this.dropGraphics.strokeCircle(curX, curY, SURVIVAL_DROP_CONFIG.pickupRadiusPx * 0.72);
      }

      // Halo exterior de energía
      this.dropGraphics.fillStyle(colorNum, 0.16 * alpha);
      this.dropGraphics.fillCircle(curX, curY, baseR * 1.55);

      if (drop.kind === 'ORB' && drop.orbKind) {
        const orbDef = SURVIVAL_ORBS_BY_KIND[drop.orbKind];
        const isNegative = orbDef.polarity === 'NEGATIVE';

        // Esfera luminosa de orbe
        this.dropGraphics.fillStyle(0x020617, 0.85 * alpha);
        this.dropGraphics.fillCircle(curX, curY, baseR * 1.05);
        this.dropGraphics.fillStyle(colorNum, 0.85 * alpha);
        this.dropGraphics.fillCircle(curX, curY, baseR * 0.72);
        this.dropGraphics.fillStyle(0xffffff, 0.9 * alpha);
        this.dropGraphics.fillCircle(curX - baseR * 0.22, curY - baseR * 0.22, baseR * 0.24);

        // Anillo distintivo (negativo = triángulo/puntas de alerta; positivo = anillo orbital suave)
        if (isNegative) {
          const rot = nowMs * 0.003;
          const pts: Phaser.Math.Vector2[] = [];
          for (let i = 0; i < 6; i++) {
            const r = i % 2 === 0 ? baseR * 1.38 : baseR * 0.96;
            const a = rot + (i * Math.PI) / 3;
            pts.push(new Phaser.Math.Vector2(curX + Math.cos(a) * r, curY + Math.sin(a) * r));
          }
          this.dropGraphics.lineStyle(2, colorNum, alpha);
          this.dropGraphics.strokePoints(pts, true);
        } else {
          this.dropGraphics.lineStyle(2.2, colorNum, alpha);
          this.dropGraphics.strokeCircle(curX, curY, baseR * 1.24);
        }
      } else if (drop.kind === 'BOSS_CORE') {
        // Estrella octogonal dorada de Jefe
        const rot = nowMs * 0.0022;
        const pts: Phaser.Math.Vector2[] = [];
        for (let i = 0; i < 8; i++) {
          const r = i % 2 === 0 ? baseR * 1.4 : baseR * 0.72;
          const a = rot + (i * Math.PI) / 4;
          pts.push(new Phaser.Math.Vector2(curX + Math.cos(a) * r, curY + Math.sin(a) * r));
        }
        this.dropGraphics.fillStyle(colorNum, 0.9 * alpha);
        this.dropGraphics.fillPoints(pts, true);
        this.dropGraphics.lineStyle(2, 0xffffff, alpha);
        this.dropGraphics.strokePoints(pts, true);
      } else {
        // Piezas (hexágono) / Módulos (rombo) / Paquete mixto (cuadrado rotado)
        const sides = drop.kind === 'PARTS' ? 6 : 4;
        const rot = drop.kind === 'MODULES' ? Math.PI / 4 : nowMs * 0.0014;
        const pts: Phaser.Math.Vector2[] = [];
        for (let i = 0; i < sides; i++) {
          const a = rot + (i * Math.PI * 2) / sides;
          pts.push(
            new Phaser.Math.Vector2(curX + Math.cos(a) * baseR, curY + Math.sin(a) * baseR)
          );
        }
        this.dropGraphics.fillStyle(0x020617, 0.86 * alpha);
        this.dropGraphics.fillPoints(pts, true);
        this.dropGraphics.lineStyle(2.2, colorNum, alpha);
        this.dropGraphics.strokePoints(pts, true);
        this.dropGraphics.fillStyle(colorNum, 0.8 * alpha);
        this.dropGraphics.fillCircle(curX, curY, baseR * 0.35);
      }

      drop.labelObj.setPosition(curX, curY + baseR + 11);
      drop.labelObj.setAlpha(alpha);
    }

    // Ondas de recogida
    this.pickupBursts = this.pickupBursts.filter(
      (b) => nowMs - b.createdAtMs < b.durationMs
    );
    for (const burst of this.pickupBursts) {
      const p = (nowMs - burst.createdAtMs) / burst.durationMs;
      const r = 10 + p * 38;
      this.dropGraphics.lineStyle(2.6, burst.color, (1 - p) * 0.92);
      this.dropGraphics.strokeCircle(burst.x, burst.y, r);
    }
  }

  private renderPlayerOrbAuras(
    playerPos: Vector2D,
    hullRadius: number,
    mods: ResolvedSurvivalOrbModifiers,
    isDefeated: boolean,
    nowMs: number
  ): void {
    this.orbAuraGraphics.clear();
    if (isDefeated || mods.activeOrbs.length === 0) return;

    let ringIndex = 0;
    for (const orb of mods.activeOrbs) {
      const def = SURVIVAL_ORBS_BY_KIND[orb.kind];
      const radius = hullRadius + 11 + ringIndex * 6;
      const pulse = 0.65 + 0.35 * Math.sin(nowMs * 0.01 + ringIndex * 1.5);
      const isNegative = def.polarity === 'NEGATIVE';

      if (orb.kind === 'INVULNERABILITY') {
        this.orbAuraGraphics.fillStyle(def.colorNumber, 0.12 * pulse);
        this.orbAuraGraphics.fillCircle(playerPos.x, playerPos.y, hullRadius + 15);
        this.orbAuraGraphics.lineStyle(3, def.colorNumber, 0.92 * pulse);
        this.orbAuraGraphics.strokeCircle(playerPos.x, playerPos.y, hullRadius + 15);
      } else if (isNegative) {
        // Arco discontinuo giratorio para orbes negativos
        const startA = nowMs * 0.004 + ringIndex;
        this.orbAuraGraphics.lineStyle(2.4, def.colorNumber, 0.82 * pulse);
        for (let seg = 0; seg < 4; seg++) {
          const a0 = startA + (seg * Math.PI) / 2;
          this.orbAuraGraphics.beginPath();
          this.orbAuraGraphics.arc(
            playerPos.x,
            playerPos.y,
            radius,
            a0,
            a0 + Math.PI / 4
          );
          this.orbAuraGraphics.strokePath();
        }
      } else {
        this.orbAuraGraphics.lineStyle(2, def.colorNumber, 0.78 * pulse);
        this.orbAuraGraphics.strokeCircle(playerPos.x, playerPos.y, radius);
      }

      ringIndex += 1;
    }
  }

  private setBanner(
    title: string,
    subtitle: string,
    tone: 'INFO' | 'SUCCESS' | 'WARNING' | 'BOSS',
    expiresAtMs: number
  ): void {
    this.bannerTitle = title;
    this.bannerSubtitle = subtitle;
    this.bannerTone = tone;
    this.bannerExpiresAtMs = expiresAtMs;
  }

  public getHudSnapshot(nowMs: number): SurvivalHudSnapshot {
    const mods = this.getOrbModifiers(nowMs);
    const activeEnemies = this.callbacks.getActiveEnemiesCount();
    const unspawned = Math.max(
      0,
      this.composition.totalEnemies - this.enemiesSpawnedInWave
    );
    const enemiesRemainingInWave =
      this.phase === 'COMBAT' ? activeEnemies + unspawned : 0;

    const score = computeSurvivalMatchScore({
      wavesCompleted: this.wavesCompleted,
      enemiesDefeated: this.totalEnemiesDefeated,
      bossesDefeated: this.totalBossesDefeated,
      dropsCollected: this.totalDropsCollected,
      orbsCollected: this.totalOrbsCollected,
    });

    const bannerVisible = nowMs < this.bannerExpiresAtMs && this.bannerTitle !== null;

    return {
      active: true,
      waveNumber: this.waveNumber,
      phase: this.phase,
      scalingTier: this.composition.scaling.scalingTier,
      enemyHpMultiplier: this.composition.scaling.enemyHpMultiplier,
      enemyDamageMultiplier: this.composition.scaling.enemyDamageMultiplier,
      enemiesRemainingInWave,
      totalEnemiesInWave: this.composition.totalEnemies,
      transitionRemainingMs:
        this.phase === 'TRANSITION' || this.phase === 'PREPARE'
          ? Math.max(0, Math.round(this.phaseTransitionEndAtMs - nowMs))
          : 0,
      bossActiveInWave: Boolean(
        this.composition.bossArchetypeId &&
          this.bossSpawnedInWave &&
          !this.bossDefeatedInWave
      ),
      wavesCompleted: this.wavesCompleted,
      score,
      enemiesDefeated: this.totalEnemiesDefeated,
      bossesDefeated: this.totalBossesDefeated,
      dropsCollected: this.totalDropsCollected,
      orbsCollected: this.totalOrbsCollected,
      noDamageWaves: this.noDamageWaves,
      activeDropCount: this.drops.size,
      activeOrbs: mods.activeOrbs,
      bannerTitle: bannerVisible ? this.bannerTitle : null,
      bannerSubtitle: bannerVisible ? this.bannerSubtitle : null,
      bannerTone: this.bannerTone,
    };
  }

  private clearAllDrops(): void {
    for (const drop of this.drops.values()) {
      drop.labelObj.destroy();
    }
    this.drops.clear();
    this.dropGraphics.clear();
  }

  public destroy(): void {
    this.clearAllDrops();
    this.clearTemporaryEffects();
    this.dropGraphics.destroy();
    this.orbAuraGraphics.destroy();
  }
}
