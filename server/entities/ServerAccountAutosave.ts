/**
 * ETAPA 6 — PUENTE DE HIDRATACIÓN Y AUTOGUARDADO EFICIENTE PARA SALAS COLYSEUS
 *
 * - Restaura el progreso completo de un jugador autenticado al entrar en `ArenaRoom`
 *   (nivel, XP, evolución, recursos, habilidades, Arsenal, Enfermería, Laboratorio,
 *    misiones Etapa 4.4 y progresión completa Aegis-Hex Etapa 5.4).
 * - Guarda automáticamente solo cuando existen cambios relevantes (`dirty` + fingerprint),
 *   respetando una cadencia mínima compatible con el plan gratuito Spark (sin escribir
 *   por movimiento o ticks visuales) y realizando flush inmediato al desconectar/cerrar sala.
 */

import { calculateRequiredXpForLevel } from '../../shared/config/ExperienceConfig';
import {
  EVOLUTION_DEFINITIONS,
  INITIAL_EVOLUTION_ID,
} from '../../shared/config/EvolutionConfig';
import { resolveAegisRankForReputation } from '../../shared/config/StationMissionProgressionConfig';
import type { AccountProgressDocument } from '../../shared/config/AccountSchemaConfig';
import type { AccountAuthService } from '../auth/AccountAuthService';
import type { ArenaRoomState, PlayerSchema } from '../schema/ArenaRoomState';
import type { ServerPlayerProgression } from './ServerPlayerProgression';

const VALID_EVOLUTION_IDS = new Set<string>(
  EVOLUTION_DEFINITIONS.map((d) => d.id)
);

const MIN_ROUTINE_SAVE_INTERVAL_MS = 15_000; // Mínimo 15 s entre guardados rutinarios por cuenta
const PERIODIC_CHECK_INTERVAL_MS = 30_000; // Revisión periódica cada 30 s si hay cambios

function splitCsv(csv: string): string[] {
  if (!csv) return [];
  return csv
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function joinCsv(values: readonly string[]): string {
  return Array.from(new Set(values.filter((v) => v.trim().length > 0))).join(',');
}

interface TrackedAccountSession {
  readonly accountId: string;
  readonly sessionId: string;
  lastSavedFingerprint: string;
  lastSavedAtMs: number;
  basePolygons: number;
  baseEnemies: number;
  baseParries: number;
  hasCountedMatchJoin: boolean;
  saveInFlight: boolean;
  pendingImmediateFlush: boolean;
}

export class ServerAccountAutosave {
  private readonly authService: AccountAuthService;
  private readonly trackedBySessionId = new Map<string, TrackedAccountSession>();
  private periodicAccumulatorMs = 0;

  constructor(authService: AccountAuthService) {
    this.authService = authService;
  }

  /**
   * Hidrata `PlayerSchema` y `ServerMissionProgressionSystem` con el documento
   * permanente de Firestore / almacén del servidor al unirse a la sala.
   */
  public hydratePlayerFromAccountProgress(
    state: ArenaRoomState,
    player: PlayerSchema,
    progression: ServerPlayerProgression,
    progress: AccountProgressDocument
  ): void {
    // 1. Nivel, XP y Evolución de nave
    player.level = Math.max(1, progress.ship.level);
    player.currentLevelXp = Math.max(0, progress.ship.currentLevelXp);
    player.xpRequiredForNextLevel = calculateRequiredXpForLevel(player.level);
    player.totalXpAccumulated = Math.max(0, progress.ship.totalXpAccumulated);

    const safeUnlocked = progress.ship.unlockedEvolutionIds.filter((id) =>
      VALID_EVOLUTION_IDS.has(id)
    );
    if (!safeUnlocked.includes(INITIAL_EVOLUTION_ID)) {
      safeUnlocked.unshift(INITIAL_EVOLUTION_ID);
    }
    player.unlockedEvolutionIdsCsv = joinCsv(safeUnlocked);
    player.currentEvolutionId = VALID_EVOLUTION_IDS.has(
      progress.ship.currentEvolutionId
    )
      ? progress.ship.currentEvolutionId
      : INITIAL_EVOLUTION_ID;
    player.selectedBranch = progress.ship.selectedBranch || '';
    player.calibrationProfileId =
      progress.ship.calibrationProfileId || 'STANDARD';

    // 2. Economía, recursos, Enfermería, Arsenal y Laboratorio
    const eco = player.economy;
    eco.parts = Math.max(0, progress.resources.parts);
    eco.modules = Math.max(0, progress.resources.modules);
    eco.totalPartsEarned = Math.max(0, progress.resources.totalPartsEarned);
    eco.totalModulesEarned = Math.max(0, progress.resources.totalModulesEarned);
    eco.totalPartsSpent = Math.max(0, progress.resources.totalPartsSpent);
    eco.totalModulesSpent = Math.max(0, progress.resources.totalModulesSpent);
    eco.medkitsCount = Math.max(0, Math.min(20, progress.resources.medkitsCount));
    eco.emergencyProtocolId =
      progress.resources.emergencyProtocolId || 'STANDARD_TRIAGE';
    eco.availableLabSamplesCsv = joinCsv(progress.resources.availableLabSamples);
    eco.analyzedLabSamplesCsv = joinCsv(progress.resources.analyzedLabSamples);
    eco.completedResearchIdsCsv = joinCsv(progress.resources.completedResearchIds);

    eco.purchasedSkillIdsCsv = joinCsv(progress.equipment.purchasedSkillIds);
    eco.collectedBossSkillIdsCsv = joinCsv(progress.equipment.collectedBossSkillIds);
    eco.isSlot2Unlocked = Boolean(progress.equipment.isSlot2Unlocked);
    eco.slot1SkillId = progress.equipment.slot1SkillId || '';
    eco.slot2SkillId = progress.equipment.slot2SkillId || '';
    eco.unlockedPilotEquipmentCsv = joinCsv(
      progress.equipment.unlockedPilotEquipment
    );
    eco.equippedWeaponId =
      progress.equipment.equippedWeaponId || 'PULSE_CARBINE';
    eco.equippedMeleeId = progress.equipment.equippedMeleeId || 'ENERGY_SWORD';
    eco.equippedShieldId =
      progress.equipment.equippedShieldId || 'AEGIS_KINETIC_VEST';
    eco.equippedUtilityId =
      progress.equipment.equippedUtilityId || 'TACTICAL_SCANNER';
    eco.configuredAmmoType =
      progress.equipment.configuredAmmoType || 'STANDARD_CELL';
    eco.configuredAmmoReserve = Math.max(
      0,
      Math.min(999, progress.equipment.configuredAmmoReserve)
    );
    eco.activeLoadoutSlotId = progress.equipment.activeLoadoutSlotId || 'ALPHA';
    eco.savedLoadoutProfilesJson =
      progress.equipment.savedLoadoutProfilesJson || '';
    eco.claimedMissionRewardIdsCsv = joinCsv(
      progress.station.stage44CompletedMissionIds
    );

    // 3. Progresión Aegis-Hex (Etapa 5.4: reputación, rangos, misiones, operaciones, contratos y desbloqueos)
    if (progress.station.aegisFirestoreDoc) {
      progression.missionProgressionSystem.importPlayerPersistenceDoc(state, {
        ...progress.station.aegisFirestoreDoc,
        playerId: player.playerId,
        displayName: player.name,
      });
    } else if (
      progress.station.reputation > 0 ||
      progress.station.stationXp > 0 ||
      progress.station.claimedMissionIds.length > 0
    ) {
      progression.missionProgressionSystem.importPlayerPersistenceDoc(state, {
        schemaVersion: 1,
        playerId: player.playerId,
        displayName: player.name,
        updatedAtMs: progress.updatedAtMs,
        reputation: progress.station.reputation,
        stationXp: progress.station.stationXp,
        rankId: progress.station.rankId,
        claimedMissionIds: progress.station.claimedMissionIds,
        claimedOperationInstanceIds:
          progress.station.claimedOperationInstanceIds,
        claimedContractCycleKeys: progress.station.claimedContractCycleKeys,
        unlockedCosmetics: progress.station.unlockedCosmetics,
        unlockedBadges: progress.station.unlockedBadges,
        unlockedTitles: progress.station.unlockedTitles,
        unlockedVisualDesigns: progress.station.unlockedVisualDesigns,
        unlockedProfiles: progress.station.unlockedProfiles,
        equippedCosmeticId: progress.station.equippedCosmeticId,
        equippedBadgeId: progress.station.equippedBadgeId,
        equippedTitleId: progress.station.equippedTitleId,
        equippedVisualDesignId: progress.station.equippedVisualDesignId,
        completedMissionsCount: progress.station.completedMissionsCount,
        completedOperationsCount: progress.station.completedOperationsCount,
        completedContractsCount: progress.station.completedContractsCount,
        history: [],
      });
    }

    // Registrar seguimiento para autoguardado eficiente
    const fingerprint = this.computeFingerprint(player, progression);
    this.trackedBySessionId.set(player.sessionId, {
      accountId: progress.accountId,
      sessionId: player.sessionId,
      lastSavedFingerprint: fingerprint,
      lastSavedAtMs: Date.now(),
      basePolygons: player.polygonsDestroyed,
      baseEnemies: player.enemiesDefeated,
      baseParries: player.parryPerfectCount,
      hasCountedMatchJoin: false,
      saveInFlight: false,
      pendingImmediateFlush: false,
    });
  }

  public isSessionTracked(sessionId: string): boolean {
    return this.trackedBySessionId.has(sessionId);
  }

  public getAccountIdForSession(sessionId: string): string | null {
    return this.trackedBySessionId.get(sessionId)?.accountId ?? null;
  }

  /**
   * Marca un hito importante (subida de nivel, evolución, recompensa de misión, compra en estación)
   * y dispara un guardado respetando la cadencia mínima anti-spam de Firestore Spark.
   */
  public notifyImportantProgressEvent(
    state: ArenaRoomState,
    sessionId: string,
    progression: ServerPlayerProgression,
    forceImmediate: boolean = false
  ): void {
    const tracker = this.trackedBySessionId.get(sessionId);
    if (!tracker) return;
    const player = state.players.get(sessionId);
    if (!player) return;

    const nowMs = Date.now();
    if (
      !forceImmediate &&
      nowMs - tracker.lastSavedAtMs < MIN_ROUTINE_SAVE_INTERVAL_MS
    ) {
      return;
    }
    void this.flushPlayerProgress(state, sessionId, progression, forceImmediate);
  }

  public stepPeriodicAutosave(
    state: ArenaRoomState,
    progression: ServerPlayerProgression,
    dtMs: number
  ): void {
    this.periodicAccumulatorMs += dtMs;
    if (this.periodicAccumulatorMs < PERIODIC_CHECK_INTERVAL_MS) {
      return;
    }
    this.periodicAccumulatorMs = 0;

    const nowMs = Date.now();
    this.trackedBySessionId.forEach((tracker, sessionId) => {
      if (nowMs - tracker.lastSavedAtMs < MIN_ROUTINE_SAVE_INTERVAL_MS) return;
      const player = state.players.get(sessionId);
      if (!player) return;
      const fp = this.computeFingerprint(player, progression);
      if (fp !== tracker.lastSavedFingerprint) {
        void this.flushPlayerProgress(state, sessionId, progression, false);
      }
    });
  }

  public async flushPlayerProgress(
    state: ArenaRoomState,
    sessionId: string,
    progression: ServerPlayerProgression,
    isDisconnectFlush: boolean
  ): Promise<AccountProgressDocument | null> {
    const tracker = this.trackedBySessionId.get(sessionId);
    if (!tracker) return null;
    const player = state.players.get(sessionId);
    if (!player) return null;

    const fingerprint = this.computeFingerprint(player, progression);
    if (!isDisconnectFlush && fingerprint === tracker.lastSavedFingerprint) {
      return null;
    }

    if (tracker.saveInFlight) {
      if (isDisconnectFlush) {
        tracker.pendingImmediateFlush = true;
      }
      return null;
    }

    tracker.saveInFlight = true;
    const deltaPolys = Math.max(0, player.polygonsDestroyed - tracker.basePolygons);
    const deltaEnemies = Math.max(0, player.enemiesDefeated - tracker.baseEnemies);
    const deltaParries = Math.max(0, player.parryPerfectCount - tracker.baseParries);
    const aegisDoc =
      progression.missionProgressionSystem.exportPlayerPersistenceDoc(
        player.playerId
      );

    const newRewardIds: string[] = [];
    if (aegisDoc) {
      for (const m of aegisDoc.claimedMissionIds) newRewardIds.push(`M:${m}`);
      for (const op of aegisDoc.claimedOperationInstanceIds)
        newRewardIds.push(`OP:${op}`);
      for (const c of aegisDoc.claimedContractCycleKeys)
        newRewardIds.push(`C:${c}`);
    }

    try {
      const saved = await this.authService.saveAuthoritativeOnlineProgress(
        tracker.accountId,
        (current) => {
          const eco = player.economy;
          const nextRep = Math.max(
            current.station.reputation,
            aegisDoc?.reputation ?? current.station.reputation
          );
          const resolvedRank = resolveAegisRankForReputation(nextRep);

          const unlockedEvos = Array.from(
            new Set([
              ...current.ship.unlockedEvolutionIds,
              ...splitCsv(player.unlockedEvolutionIdsCsv),
            ])
          ).filter((id) => VALID_EVOLUTION_IDS.has(id));

          return {
            ...current,
            ship: {
              level: Math.max(current.ship.level, player.level),
              currentLevelXp:
                player.level >= current.ship.level
                  ? player.currentLevelXp
                  : current.ship.currentLevelXp,
              totalXpAccumulated: Math.max(
                current.ship.totalXpAccumulated,
                player.totalXpAccumulated
              ),
              selectedBranch:
                player.selectedBranch || current.ship.selectedBranch,
              currentEvolutionId:
                player.currentEvolutionId || current.ship.currentEvolutionId,
              unlockedEvolutionIds:
                unlockedEvos.length > 0 ? unlockedEvos : [INITIAL_EVOLUTION_ID],
              calibrationProfileId:
                player.calibrationProfileId ||
                current.ship.calibrationProfileId,
            },
            resources: {
              estelas: current.resources.estelas,
              goldCoins: current.resources.goldCoins ?? 0,
              parts: eco.parts,
              modules: eco.modules,
              totalPartsEarned: Math.max(
                current.resources.totalPartsEarned,
                eco.totalPartsEarned
              ),
              totalModulesEarned: Math.max(
                current.resources.totalModulesEarned,
                eco.totalModulesEarned
              ),
              totalPartsSpent: Math.max(
                current.resources.totalPartsSpent,
                eco.totalPartsSpent
              ),
              totalModulesSpent: Math.max(
                current.resources.totalModulesSpent,
                eco.totalModulesSpent
              ),
              medkitsCount: eco.medkitsCount,
              emergencyProtocolId: eco.emergencyProtocolId,
              availableLabSamples: splitCsv(eco.availableLabSamplesCsv),
              analyzedLabSamples: splitCsv(eco.analyzedLabSamplesCsv),
              completedResearchIds: splitCsv(eco.completedResearchIdsCsv),
            },
            equipment: {
              purchasedSkillIds: splitCsv(eco.purchasedSkillIdsCsv),
              collectedBossSkillIds: splitCsv(eco.collectedBossSkillIdsCsv),
              isSlot2Unlocked: eco.isSlot2Unlocked,
              slot1SkillId: eco.slot1SkillId,
              slot2SkillId: eco.slot2SkillId,
              unlockedPilotEquipment: splitCsv(eco.unlockedPilotEquipmentCsv),
              equippedWeaponId: eco.equippedWeaponId,
              equippedMeleeId: eco.equippedMeleeId,
              equippedShieldId: eco.equippedShieldId,
              equippedUtilityId: eco.equippedUtilityId,
              configuredAmmoType: eco.configuredAmmoType,
              configuredAmmoReserve: eco.configuredAmmoReserve,
              activeLoadoutSlotId: eco.activeLoadoutSlotId,
              savedLoadoutProfilesJson: eco.savedLoadoutProfilesJson,
            },
            station: {
              reputation: nextRep,
              stationXp: Math.max(
                current.station.stationXp,
                aegisDoc?.stationXp ?? current.station.stationXp
              ),
              rankId: resolvedRank.currentRank.id,
              completedMissionsCount: Math.max(
                current.station.completedMissionsCount,
                aegisDoc?.completedMissionsCount ??
                  current.station.completedMissionsCount
              ),
              completedOperationsCount: Math.max(
                current.station.completedOperationsCount,
                aegisDoc?.completedOperationsCount ??
                  current.station.completedOperationsCount
              ),
              completedContractsCount: Math.max(
                current.station.completedContractsCount,
                aegisDoc?.completedContractsCount ??
                  current.station.completedContractsCount
              ),
              claimedMissionIds: Array.from(
                new Set([
                  ...current.station.claimedMissionIds,
                  ...(aegisDoc?.claimedMissionIds ?? []),
                ])
              ),
              claimedOperationInstanceIds: Array.from(
                new Set([
                  ...current.station.claimedOperationInstanceIds,
                  ...(aegisDoc?.claimedOperationInstanceIds ?? []),
                ])
              ),
              claimedContractCycleKeys: Array.from(
                new Set([
                  ...current.station.claimedContractCycleKeys,
                  ...(aegisDoc?.claimedContractCycleKeys ?? []),
                ])
              ),
              unlockedCosmetics: Array.from(
                new Set([
                  ...current.station.unlockedCosmetics,
                  ...(aegisDoc?.unlockedCosmetics ?? []),
                ])
              ),
              unlockedBadges: Array.from(
                new Set([
                  ...current.station.unlockedBadges,
                  ...(aegisDoc?.unlockedBadges ?? []),
                ])
              ),
              unlockedTitles: Array.from(
                new Set([
                  ...current.station.unlockedTitles,
                  ...(aegisDoc?.unlockedTitles ?? []),
                ])
              ),
              unlockedVisualDesigns: Array.from(
                new Set([
                  ...current.station.unlockedVisualDesigns,
                  ...(aegisDoc?.unlockedVisualDesigns ?? []),
                ])
              ),
              unlockedProfiles: Array.from(
                new Set([
                  ...current.station.unlockedProfiles,
                  ...(aegisDoc?.unlockedProfiles ?? []),
                ])
              ),
              equippedCosmeticId:
                aegisDoc?.equippedCosmeticId ?? current.station.equippedCosmeticId,
              equippedBadgeId:
                aegisDoc?.equippedBadgeId ?? current.station.equippedBadgeId,
              equippedTitleId:
                aegisDoc?.equippedTitleId ?? current.station.equippedTitleId,
              equippedVisualDesignId:
                aegisDoc?.equippedVisualDesignId ??
                current.station.equippedVisualDesignId,
              stage44CompletedMissionIds: Array.from(
                new Set([
                  ...current.station.stage44CompletedMissionIds,
                  ...splitCsv(eco.claimedMissionRewardIdsCsv),
                ])
              ),
              aegisFirestoreDoc: aegisDoc ?? current.station.aegisFirestoreDoc,
            },
            stats: {
              ...current.stats,
              onlinePolygonsDestroyed:
                current.stats.onlinePolygonsDestroyed + deltaPolys,
              onlineEnemiesDefeated:
                current.stats.onlineEnemiesDefeated + deltaEnemies,
              onlineParryPerfectCount:
                current.stats.onlineParryPerfectCount + deltaParries,
              onlineMatchesJoined:
                current.stats.onlineMatchesJoined +
                (tracker.hasCountedMatchJoin ? 0 : 1),
            },
          };
        },
        newRewardIds
      );

      tracker.hasCountedMatchJoin = true;
      tracker.lastSavedFingerprint = fingerprint;
      tracker.lastSavedAtMs = Date.now();
      tracker.basePolygons = player.polygonsDestroyed;
      tracker.baseEnemies = player.enemiesDefeated;
      tracker.baseParries = player.parryPerfectCount;
      return saved;
    } catch (err) {
      console.error(
        `[Stage6 Autosave] Error al guardar progreso para ${tracker.accountId}:`,
        err instanceof Error ? err.message : String(err)
      );
      return null;
    } finally {
      tracker.saveInFlight = false;
      if (tracker.pendingImmediateFlush) {
        tracker.pendingImmediateFlush = false;
        void this.flushPlayerProgress(state, sessionId, progression, true);
      }
    }
  }

  public untrackSession(sessionId: string): void {
    this.trackedBySessionId.delete(sessionId);
  }

  public clear(): void {
    this.trackedBySessionId.clear();
  }

  private computeFingerprint(
    player: PlayerSchema,
    progression: ServerPlayerProgression
  ): string {
    const eco = player.economy;
    const aegis = progression.missionProgressionSystem.exportPlayerPersistenceDoc(
      player.playerId
    );
    return [
      player.level,
      player.totalXpAccumulated,
      player.currentEvolutionId,
      player.unlockedEvolutionIdsCsv,
      player.calibrationProfileId,
      player.polygonsDestroyed,
      player.enemiesDefeated,
      player.parryPerfectCount,
      eco.parts,
      eco.modules,
      eco.medkitsCount,
      eco.purchasedSkillIdsCsv,
      eco.collectedBossSkillIdsCsv,
      eco.unlockedPilotEquipmentCsv,
      eco.equippedWeaponId,
      eco.equippedMeleeId,
      eco.equippedShieldId,
      eco.equippedUtilityId,
      eco.configuredAmmoType,
      eco.configuredAmmoReserve,
      eco.analyzedLabSamplesCsv,
      eco.completedResearchIdsCsv,
      eco.claimedMissionRewardIdsCsv,
      aegis?.reputation ?? 0,
      aegis?.stationXp ?? 0,
      aegis?.claimedMissionIds.length ?? 0,
      aegis?.claimedOperationInstanceIds.length ?? 0,
      aegis?.claimedContractCycleKeys.length ?? 0,
      aegis?.equippedCosmeticId ?? '',
      aegis?.equippedTitleId ?? '',
      aegis?.equippedBadgeId ?? '',
      aegis?.equippedVisualDesignId ?? '',
    ].join('|');
  }
}
