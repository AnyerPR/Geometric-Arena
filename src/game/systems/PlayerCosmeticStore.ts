/**
 * ALMACÉN DE COSMÉTICOS, LOGROS LOCALES Y PERFIL OFFLINE/ONLINE — GEOMETRIC ARENA
 *
 * - Si el jugador está autenticado, sincroniza las skins/estelas/títulos/emblemas y Estelas
 *   directamente desde el `AccountProgressDocument` autoritativo del servidor.
 * - Si juega sin conexión o como invitado, mantiene un perfil local persistente en `localStorage`
 *   para que pueda ganar Estelas mediante logros, comprar skins en la Tienda del Menú y verlas
 *   en tiempo real tanto en OFFLINE (Aegis-Hex / Supervivencia / CPU) como al entrar a ONLINE.
 */

import {
  createInitialAccountSurvivalRecords,
  type AccountProgressDocument,
  type AccountSurvivalRecords,
  type SurvivalMatchResultPayload,
} from '../../../shared/config/AccountSchemaConfig';
import {
  ACHIEVEMENTS_BY_ID,
  COSMETIC_SHOP_ITEMS_BY_ID,
  DEFAULT_BADGE_ID,
  DEFAULT_SKIN_ID,
  DEFAULT_TITLE_ID,
  DEFAULT_TRAIL_ID,
  buildAchievementRewardKey,
  computeRankingScore,
  evaluateAchievements,
  extractProfileMetricsFromProgress,
  getSkinPaletteOverride,
  getTrailAccentColorHex,
  getTrailAccentColorNumber,
  resolveRankingTier,
  type CosmeticShopItemSpec,
  type EvaluatedAchievement,
  type PlayerProfileMetricsInput,
  type RankingTierSpec,
} from '../../../shared/config/CosmeticsAndRankingConfig';
import type { GeometricHullSpec } from '../types/GameTypes';

const LOCAL_PROFILE_STORAGE_KEY = 'geometric_arena_local_profile_v1';

export interface LocalPilotProfileData {
  estelas: number;
  goldCoins: number;
  unlockedSkins: string[];
  unlockedTrails: string[];
  unlockedTitles: string[];
  unlockedBadges: string[];
  equippedSkinId: string;
  equippedTrailId: string;
  equippedTitleId: string;
  equippedBadgeId: string;
  claimedAchievementIds: string[];
  bestLevel: number;
  bestScore: number;
  polygonsDestroyed: number;
  enemiesDefeated: number;
  parriesCount: number;
  matchesPlayed: number;
  survival: AccountSurvivalRecords;
}

export interface EquippedCosmeticsSnapshot {
  readonly skinId: string;
  readonly trailId: string;
  readonly titleId: string;
  readonly badgeId: string;
  readonly estelas: number;
  readonly goldCoins: number;
  readonly unlockedIds: ReadonlySet<string>;
}

const DEFAULT_LOCAL_PROFILE: LocalPilotProfileData = {
  estelas: 150, // Bono inicial local para probar la Tienda Offline/Invitado y ganar más con logros
  goldCoins: 0,
  unlockedSkins: [DEFAULT_SKIN_ID],
  unlockedTrails: [DEFAULT_TRAIL_ID],
  unlockedTitles: [DEFAULT_TITLE_ID],
  unlockedBadges: [DEFAULT_BADGE_ID],
  equippedSkinId: DEFAULT_SKIN_ID,
  equippedTrailId: DEFAULT_TRAIL_ID,
  equippedTitleId: DEFAULT_TITLE_ID,
  equippedBadgeId: DEFAULT_BADGE_ID,
  claimedAchievementIds: [],
  bestLevel: 1,
  bestScore: 0,
  polygonsDestroyed: 0,
  enemiesDefeated: 0,
  parriesCount: 0,
  matchesPlayed: 0,
  survival: createInitialAccountSurvivalRecords(),
};

function getSafeLocalStorage(): {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
} | null {
  const g = globalThis as unknown as {
    localStorage?: {
      getItem(key: string): string | null;
      setItem(key: string, value: string): void;
    };
  };
  try {
    return g.localStorage ?? null;
  } catch {
    return null;
  }
}

function safeReadLocalProfile(): LocalPilotProfileData {
  const storage = getSafeLocalStorage();
  if (!storage) {
    return { ...DEFAULT_LOCAL_PROFILE };
  }
  try {
    const raw = storage.getItem(LOCAL_PROFILE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_LOCAL_PROFILE };
    const parsed = JSON.parse(raw) as Partial<LocalPilotProfileData>;
    const unique = (arr: unknown, fallback: string[]) =>
      Array.isArray(arr)
        ? Array.from(new Set([...fallback, ...arr.filter((v): v is string => typeof v === 'string')]))
        : [...fallback];
    return {
      estelas:
        typeof parsed.estelas === 'number' && Number.isFinite(parsed.estelas)
          ? Math.max(0, Math.floor(parsed.estelas))
          : DEFAULT_LOCAL_PROFILE.estelas,
      goldCoins:
        typeof parsed.goldCoins === 'number' && Number.isFinite(parsed.goldCoins)
          ? Math.max(0, Math.floor(parsed.goldCoins))
          : DEFAULT_LOCAL_PROFILE.goldCoins,
      unlockedSkins: unique(parsed.unlockedSkins, [DEFAULT_SKIN_ID]),
      unlockedTrails: unique(parsed.unlockedTrails, [DEFAULT_TRAIL_ID]),
      unlockedTitles: unique(parsed.unlockedTitles, [DEFAULT_TITLE_ID]),
      unlockedBadges: unique(parsed.unlockedBadges, [DEFAULT_BADGE_ID]),
      equippedSkinId:
        typeof parsed.equippedSkinId === 'string' && parsed.equippedSkinId
          ? parsed.equippedSkinId
          : DEFAULT_SKIN_ID,
      equippedTrailId:
        typeof parsed.equippedTrailId === 'string' && parsed.equippedTrailId
          ? parsed.equippedTrailId
          : DEFAULT_TRAIL_ID,
      equippedTitleId:
        typeof parsed.equippedTitleId === 'string' && parsed.equippedTitleId
          ? parsed.equippedTitleId
          : DEFAULT_TITLE_ID,
      equippedBadgeId:
        typeof parsed.equippedBadgeId === 'string' && parsed.equippedBadgeId
          ? parsed.equippedBadgeId
          : DEFAULT_BADGE_ID,
      claimedAchievementIds: Array.isArray(parsed.claimedAchievementIds)
        ? parsed.claimedAchievementIds.filter((v): v is string => typeof v === 'string')
        : [],
      bestLevel:
        typeof parsed.bestLevel === 'number' && Number.isFinite(parsed.bestLevel)
          ? Math.max(1, Math.floor(parsed.bestLevel))
          : 1,
      bestScore:
        typeof parsed.bestScore === 'number' && Number.isFinite(parsed.bestScore)
          ? Math.max(0, Math.floor(parsed.bestScore))
          : 0,
      polygonsDestroyed:
        typeof parsed.polygonsDestroyed === 'number' && Number.isFinite(parsed.polygonsDestroyed)
          ? Math.max(0, Math.floor(parsed.polygonsDestroyed))
          : 0,
      enemiesDefeated:
        typeof parsed.enemiesDefeated === 'number' && Number.isFinite(parsed.enemiesDefeated)
          ? Math.max(0, Math.floor(parsed.enemiesDefeated))
          : 0,
      parriesCount:
        typeof parsed.parriesCount === 'number' && Number.isFinite(parsed.parriesCount)
          ? Math.max(0, Math.floor(parsed.parriesCount))
          : 0,
      matchesPlayed:
        typeof parsed.matchesPlayed === 'number' && Number.isFinite(parsed.matchesPlayed)
          ? Math.max(0, Math.floor(parsed.matchesPlayed))
          : 0,
      survival: {
        ...createInitialAccountSurvivalRecords(),
        ...(parsed.survival && typeof parsed.survival === 'object'
          ? parsed.survival
          : {}),
        recordedMatchIds: Array.isArray(parsed.survival?.recordedMatchIds)
          ? parsed.survival.recordedMatchIds.slice(-64)
          : [],
      },
    };
  } catch {
    return { ...DEFAULT_LOCAL_PROFILE };
  }
}

function safeWriteLocalProfile(profile: LocalPilotProfileData): void {
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(LOCAL_PROFILE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignorar límites de almacenamiento
  }
}

type CosmeticListener = (snapshot: EquippedCosmeticsSnapshot) => void;

class PlayerCosmeticStore {
  private localProfile: LocalPilotProfileData = safeReadLocalProfile();
  private accountProgress: AccountProgressDocument | null = null;
  private readonly listeners = new Set<CosmeticListener>();

  public syncFromAccountProgress(progress: AccountProgressDocument | null): void {
    this.accountProgress = progress;
    this.notify();
  }

  public subscribe(listener: CosmeticListener): () => void {
    this.listeners.add(listener);
    listener(this.getEquippedSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    const snap = this.getEquippedSnapshot();
    this.listeners.forEach((fn) => {
      try {
        fn(snap);
      } catch {
        // Ignorar errores de suscriptores
      }
    });
  }

  public getLocalProfile(): LocalPilotProfileData {
    return { ...this.localProfile };
  }

  public getEquippedSnapshot(): EquippedCosmeticsSnapshot {
    if (this.accountProgress) {
      const st = this.accountProgress.station;
      const unlocked = new Set<string>([
        DEFAULT_SKIN_ID,
        DEFAULT_TRAIL_ID,
        DEFAULT_TITLE_ID,
        DEFAULT_BADGE_ID,
        ...st.unlockedCosmetics,
        ...st.unlockedVisualDesigns,
        ...st.unlockedTitles,
        ...st.unlockedBadges,
      ]);
      const skinId =
        st.equippedCosmeticId && unlocked.has(st.equippedCosmeticId)
          ? st.equippedCosmeticId
          : DEFAULT_SKIN_ID;
      const trailId =
        st.equippedVisualDesignId && unlocked.has(st.equippedVisualDesignId)
          ? st.equippedVisualDesignId
          : DEFAULT_TRAIL_ID;
      const titleId =
        st.equippedTitleId && unlocked.has(st.equippedTitleId)
          ? st.equippedTitleId
          : DEFAULT_TITLE_ID;
      const badgeId =
        st.equippedBadgeId && unlocked.has(st.equippedBadgeId)
          ? st.equippedBadgeId
          : DEFAULT_BADGE_ID;
      return {
        skinId,
        trailId,
        titleId,
        badgeId,
        estelas: this.accountProgress.resources.estelas,
        goldCoins: this.accountProgress.resources.goldCoins ?? 0,
        unlockedIds: unlocked,
      };
    }

    const unlocked = new Set<string>([
      ...this.localProfile.unlockedSkins,
      ...this.localProfile.unlockedTrails,
      ...this.localProfile.unlockedTitles,
      ...this.localProfile.unlockedBadges,
    ]);
    return {
      skinId: this.localProfile.equippedSkinId || DEFAULT_SKIN_ID,
      trailId: this.localProfile.equippedTrailId || DEFAULT_TRAIL_ID,
      titleId: this.localProfile.equippedTitleId || DEFAULT_TITLE_ID,
      badgeId: this.localProfile.equippedBadgeId || DEFAULT_BADGE_ID,
      estelas: this.localProfile.estelas,
      goldCoins: this.localProfile.goldCoins,
      unlockedIds: unlocked,
    };
  }

  public getEquippedSkinId(): string {
    return this.getEquippedSnapshot().skinId;
  }

  public getEquippedTrailId(): string {
    return this.getEquippedSnapshot().trailId;
  }

  public getEquippedTrailColorNumber(): number {
    return getTrailAccentColorNumber(this.getEquippedTrailId());
  }

  public getEquippedTrailColorHex(): string {
    return getTrailAccentColorHex(this.getEquippedTrailId());
  }

  public purchaseLocalCosmetic(itemId: string): { ok: boolean; message: string } {
    const item = COSMETIC_SHOP_ITEMS_BY_ID[itemId];
    if (!item) {
      return { ok: false, message: 'Artículo no encontrado en la tienda.' };
    }
    const unlocked = this.getEquippedSnapshot().unlockedIds;
    if (unlocked.has(item.id)) {
      return this.equipLocalCosmetic(item.id);
    }
    if (this.localProfile.estelas < item.priceEstelas) {
      return {
        ok: false,
        message: `Estelas insuficientes (${this.localProfile.estelas}/${item.priceEstelas}).`,
      };
    }
    this.localProfile.estelas -= item.priceEstelas;
    this.addUnlockedLocal(item);
    this.setEquippedLocal(item);
    safeWriteLocalProfile(this.localProfile);
    this.notify();
    return { ok: true, message: `${item.name} desbloqueado y equipado.` };
  }

  public equipLocalCosmetic(itemId: string): { ok: boolean; message: string } {
    const item = COSMETIC_SHOP_ITEMS_BY_ID[itemId];
    if (!item) {
      return { ok: false, message: 'Cosmético inválido.' };
    }
    const unlocked = new Set<string>([
      ...this.localProfile.unlockedSkins,
      ...this.localProfile.unlockedTrails,
      ...this.localProfile.unlockedTitles,
      ...this.localProfile.unlockedBadges,
    ]);
    if (!item.isDefaultFree && !unlocked.has(item.id)) {
      return { ok: false, message: 'Primero debes desbloquear este artículo en la Tienda.' };
    }
    this.setEquippedLocal(item);
    safeWriteLocalProfile(this.localProfile);
    this.notify();
    return { ok: true, message: `${item.name} equipado para Online y Offline.` };
  }

  /**
   * Descuenta Estelas locales en modo Invitado/Offline de forma atómica.
   * Nunca se aplica si hay una cuenta autenticada activa (en ese caso el servidor es autoritativo).
   */
  public spendLocalEstelas(amount: number): {
    readonly ok: boolean;
    readonly remainingEstelas: number;
    readonly message?: string;
  } {
    if (this.accountProgress) {
      return {
        ok: false,
        remainingEstelas: this.accountProgress.resources.estelas,
        message: 'Las cuentas autenticadas procesan sus compras exclusivamente en el servidor.',
      };
    }
    if (!Number.isInteger(amount) || amount <= 0) {
      return {
        ok: false,
        remainingEstelas: this.localProfile.estelas,
        message: 'Importe de Estelas inválido.',
      };
    }
    if (this.localProfile.estelas < amount) {
      return {
        ok: false,
        remainingEstelas: this.localProfile.estelas,
        message: `Estelas insuficientes (${this.localProfile.estelas}/${amount}).`,
      };
    }
    this.localProfile.estelas -= amount;
    safeWriteLocalProfile(this.localProfile);
    this.notify();
    return {
      ok: true,
      remainingEstelas: this.localProfile.estelas,
    };
  }

  public recordLocalGameplayStats(delta: {
    readonly level?: number;
    readonly score?: number;
    readonly polygonsDelta?: number;
    readonly enemiesDelta?: number;
    readonly parriesDelta?: number;
    readonly matchesDelta?: number;
  }): void {
    let changed = false;
    if (typeof delta.level === 'number' && delta.level > this.localProfile.bestLevel) {
      this.localProfile.bestLevel = Math.floor(delta.level);
      changed = true;
    }
    if (typeof delta.score === 'number' && delta.score > this.localProfile.bestScore) {
      this.localProfile.bestScore = Math.floor(delta.score);
      changed = true;
    }
    if (typeof delta.polygonsDelta === 'number' && delta.polygonsDelta > 0) {
      this.localProfile.polygonsDestroyed += Math.floor(delta.polygonsDelta);
      changed = true;
    }
    if (typeof delta.enemiesDelta === 'number' && delta.enemiesDelta > 0) {
      this.localProfile.enemiesDefeated += Math.floor(delta.enemiesDelta);
      changed = true;
    }
    if (typeof delta.parriesDelta === 'number' && delta.parriesDelta > 0) {
      this.localProfile.parriesCount += Math.floor(delta.parriesDelta);
      changed = true;
    }
    if (typeof delta.matchesDelta === 'number' && delta.matchesDelta > 0) {
      this.localProfile.matchesPlayed += Math.floor(delta.matchesDelta);
      changed = true;
    }
    if (changed) {
      safeWriteLocalProfile(this.localProfile);
      this.notify();
    }
  }

  public claimLocalAchievement(achievementId: string): {
    ok: boolean;
    message: string;
    estelasAwarded: number;
    goldCoinsAwarded: number;
    rewardCurrency: 'ESTELAS' | 'GOLD_COINS';
  } {
    const def = ACHIEVEMENTS_BY_ID[achievementId];
    if (!def) {
      return {
        ok: false,
        message: 'Logro no válido.',
        estelasAwarded: 0,
        goldCoinsAwarded: 0,
        rewardCurrency: 'ESTELAS',
      };
    }
    const rewardCurrency = def.rewardCurrency ?? 'ESTELAS';
    if (this.localProfile.claimedAchievementIds.includes(achievementId)) {
      return {
        ok: false,
        message: 'Este logro ya fue reclamado.',
        estelasAwarded: 0,
        goldCoinsAwarded: 0,
        rewardCurrency,
      };
    }
    const metrics = this.getActiveMetrics();
    if (def.getCurrentValue(metrics) < def.targetValue) {
      return {
        ok: false,
        message: 'Aún no cumples el objetivo de este logro.',
        estelasAwarded: 0,
        goldCoinsAwarded: 0,
        rewardCurrency,
      };
    }
    this.localProfile.claimedAchievementIds.push(achievementId);
    if (rewardCurrency === 'GOLD_COINS') {
      const goldCoinsAwarded = Math.max(0, def.rewardGoldCoins ?? 0);
      this.localProfile.goldCoins += goldCoinsAwarded;
      safeWriteLocalProfile(this.localProfile);
      this.notify();
      return {
        ok: true,
        message: `¡Recompensa reclamada: +${goldCoinsAwarded} Monedas de Oro!`,
        estelasAwarded: 0,
        goldCoinsAwarded,
        rewardCurrency: 'GOLD_COINS',
      };
    }
    this.localProfile.estelas += def.rewardEstelas;
    safeWriteLocalProfile(this.localProfile);
    this.notify();
    return {
      ok: true,
      message: `¡Recompensa reclamada: +${def.rewardEstelas} Estelas!`,
      estelasAwarded: def.rewardEstelas,
      goldCoinsAwarded: 0,
      rewardCurrency: 'ESTELAS',
    };
  }

  public getSurvivalRecords(): AccountSurvivalRecords {
    if (this.accountProgress?.survival) {
      return this.accountProgress.survival;
    }
    return this.localProfile.survival ?? createInitialAccountSurvivalRecords();
  }

  public recordLocalSurvivalMatchResult(
    payload: SurvivalMatchResultPayload
  ): boolean {
    const prev = this.localProfile.survival ?? createInitialAccountSurvivalRecords();
    if (!payload.matchId || prev.recordedMatchIds.includes(payload.matchId)) {
      return false;
    }
    const nowMs = Date.now();
    const isNewBest =
      payload.score > prev.maxScore || payload.waveReached > prev.bestWave;
    this.localProfile.survival = {
      maxScore: Math.max(prev.maxScore, Math.max(0, Math.round(payload.score))),
      bestWave: Math.max(prev.bestWave, Math.max(1, Math.round(payload.waveReached))),
      totalWavesCompleted:
        prev.totalWavesCompleted + Math.max(0, Math.round(payload.wavesCompleted)),
      totalEnemiesDefeated:
        prev.totalEnemiesDefeated + Math.max(0, Math.round(payload.enemiesDefeated)),
      totalBossesDefeated:
        prev.totalBossesDefeated + Math.max(0, Math.round(payload.bossesDefeated)),
      matchesPlayed: prev.matchesPlayed + 1,
      bestIndividualScore: Math.max(
        prev.bestIndividualScore,
        Math.max(0, Math.round(payload.score))
      ),
      bestRecordDateMs:
        isNewBest || prev.bestRecordDateMs === 0 ? nowMs : prev.bestRecordDateMs,
      totalDropsCollected:
        prev.totalDropsCollected + Math.max(0, Math.round(payload.dropsCollected)),
      totalOrbsCollected:
        prev.totalOrbsCollected + Math.max(0, Math.round(payload.orbsCollected)),
      bestNoDamageWaves: Math.max(
        prev.bestNoDamageWaves,
        Math.max(0, Math.round(payload.noDamageWaves))
      ),
      recordedMatchIds: [...prev.recordedMatchIds, payload.matchId].slice(-64),
    };
    safeWriteLocalProfile(this.localProfile);
    this.notify();
    return true;
  }

  public getActiveMetrics(): PlayerProfileMetricsInput {
    if (this.accountProgress) {
      return extractProfileMetricsFromProgress(this.accountProgress);
    }
    const paidCosmeticsCount = [
      ...this.localProfile.unlockedSkins,
      ...this.localProfile.unlockedTrails,
      ...this.localProfile.unlockedTitles,
      ...this.localProfile.unlockedBadges,
    ].filter((id) => {
      const item = COSMETIC_SHOP_ITEMS_BY_ID[id];
      return Boolean(item && !item.isDefaultFree);
    }).length;
    const surv = this.localProfile.survival ?? createInitialAccountSurvivalRecords();

    return {
      level: Math.max(1, this.localProfile.bestLevel),
      totalXp: this.localProfile.bestScore,
      soloBestLevel: Math.max(1, this.localProfile.bestLevel),
      soloBestScore: Math.max(this.localProfile.bestScore, surv.maxScore),
      totalPolygonsDestroyed: this.localProfile.polygonsDestroyed,
      totalEnemiesDefeated:
        this.localProfile.enemiesDefeated + surv.totalEnemiesDefeated,
      totalParries: this.localProfile.parriesCount,
      totalMatchesPlayed: this.localProfile.matchesPlayed + surv.matchesPlayed,
      pvpWins: 0,
      pvpVictoryPoints: 0,
      pvpKills: 0,
      pvpMatchesPlayed: 0,
      missionsCompleted: 0,
      unlockedCosmeticsCount: paidCosmeticsCount,
      survivalBestWave: surv.bestWave,
      survivalMaxScore: surv.maxScore,
      survivalEnemiesDefeated: surv.totalEnemiesDefeated,
      survivalBossesDefeated: surv.totalBossesDefeated,
      survivalMatchesPlayed: surv.matchesPlayed,
      survivalDropsCollected: surv.totalDropsCollected,
      survivalOrbsCollected: surv.totalOrbsCollected,
      survivalBestNoDamageWaves: surv.bestNoDamageWaves,
      medievalMatchesPlayed: 0,
      medievalWins: 0,
      medievalKills: 0,
      medievalGladiatorLevel: 1,
      medievalOwnedWeaponsCount: 1,
      medievalMaxWeaponLevel: 1,
    };
  }

  public getEvaluatedAchievements(): EvaluatedAchievement[] {
    const metrics = this.getActiveMetrics();
    const claimed = new Set<string>(
      this.accountProgress
        ? this.accountProgress.appliedRewardIds
        : this.localProfile.claimedAchievementIds.map((id) =>
            buildAchievementRewardKey(id)
          )
    );
    return evaluateAchievements(metrics, claimed);
  }

  public getLocalRankingSummary(): {
    readonly score: number;
    readonly tier: RankingTierSpec;
    readonly level: number;
  } {
    const metrics = this.getActiveMetrics();
    const score = computeRankingScore(metrics);
    return {
      score,
      tier: resolveRankingTier(score),
      level: metrics.level,
    };
  }

  private addUnlockedLocal(item: CosmeticShopItemSpec): void {
    if (item.category === 'SKIN' && !this.localProfile.unlockedSkins.includes(item.id)) {
      this.localProfile.unlockedSkins.push(item.id);
    } else if (
      item.category === 'TRAIL' &&
      !this.localProfile.unlockedTrails.includes(item.id)
    ) {
      this.localProfile.unlockedTrails.push(item.id);
    } else if (
      item.category === 'TITLE' &&
      !this.localProfile.unlockedTitles.includes(item.id)
    ) {
      this.localProfile.unlockedTitles.push(item.id);
    } else if (
      item.category === 'BADGE' &&
      !this.localProfile.unlockedBadges.includes(item.id)
    ) {
      this.localProfile.unlockedBadges.push(item.id);
    }
  }

  private setEquippedLocal(item: CosmeticShopItemSpec): void {
    if (item.category === 'SKIN') this.localProfile.equippedSkinId = item.id;
    else if (item.category === 'TRAIL') this.localProfile.equippedTrailId = item.id;
    else if (item.category === 'TITLE') this.localProfile.equippedTitleId = item.id;
    else if (item.category === 'BADGE') this.localProfile.equippedBadgeId = item.id;
  }
}

export const playerCosmeticStore = new PlayerCosmeticStore();

/**
 * Aplica la paleta visual de una skin equipada sobre cualquier `GeometricHullSpec`
 * preservando intacta la forma, el radio, las capas de blindaje y los cañones del tanque.
 */
export function applySkinPaletteToHullSpec(
  baseHull: GeometricHullSpec,
  skinId?: string | null
): GeometricHullSpec {
  const palette = getSkinPaletteOverride(
    skinId ?? playerCosmeticStore.getEquippedSkinId()
  );
  if (!palette) {
    return baseHull;
  }
  return {
    ...baseHull,
    primaryColor: palette.primaryColor,
    strokeColor: palette.strokeColor,
    coreColor: palette.coreColor,
    barrelFillColor: palette.barrelFillColor,
    barrelStrokeColor: palette.barrelStrokeColor,
    barrelMuzzleColor: palette.barrelMuzzleColor,
  };
}
