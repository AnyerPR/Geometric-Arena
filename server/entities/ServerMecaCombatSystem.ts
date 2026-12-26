/**
 * MECA UNION (Fase 6) — Sistema Autoritativo de Combate MECA en Servidor (`ServerMecaCombatSystem.ts`).
 *
 * Responsabilidades exclusivas del servidor para Supervivencia Online Coop (`ArenaRoom`):
 * - Cargar y validar la propiedad real de chasis y componentes desde el estado autoritativo de cuenta.
 * - Resolver estadísticas efectivas mediante el resolutor compartido `resolveMecaCombatProfile`
 *   sin duplicar fórmulas ni multiplicar bonos dos veces.
 * - Aplicar presupuesto compartido del 106 % en armas principales, calor único por activación
 *   y acumulador fraccionario determinista por `(sessionId, slotId)` con `DAMAGE_CARRY_SCALE = 1_000_000`.
 * - Simular autoritativamente subsistemas autónomos:
 *   * Torretas automáticas (`AUTO_TURRET`: Centinela Láser = 1, Drones Orbitales = 2).
 *   * Lanzadores de misiles teledirigidos (`HOMING_MISSILE`: guía, impacto único, tope por ranura y sala).
 *   * Sistemas eléctricos (`ELECTRIC_ARC`: Arco Tesla = 1 objetivo, Condensador en Cadena <= 3 distintos).
 * - Aplicar mitigación defensiva MECA respetando los topes globales de DR (0.55 base / 0.28 con Escudo [ESPACIO])
 *   y el escudo auxiliar regenerable sin curaciones gratuitas al cambiar de diseño.
 * - Sincronizar `state.playerMecaLoadouts` y `state.mecaSubsystems` sin tocar `PlayerSchema` (63/63)
 *   ni `PlayerEconomySchema` (63/63).
 * - Limpiar inmediatamente entidades y acumuladores ante derrota, cambio de diseño, desconexión o cierre.
 */

import { ARENA_CONFIG } from '../../shared/config/ArenaConfig';
import { SAFE_ZONE_CONFIG } from '../../shared/config/SafeZoneConfig';
import {
  EVOLUTION_DEFINITIONS,
  INITIAL_EVOLUTION_ID,
} from '../../shared/config/EvolutionConfig';
import { resolveThermalConfigForEvolution } from '../../shared/config/WeaponHeatConfig';
import {
  MECA_GLOBAL_MAX_DR_NO_ENERGY_SHIELD,
  MECA_GLOBAL_MAX_DR_WITH_ENERGY_SHIELD,
  MECA_GLOBAL_MAX_SPEED_MULTIPLIER,
  createEmptyAccountMecaState,
  getMecaComponent,
} from '../../shared/config/MecaCatalogConfig';
import {
  DAMAGE_CARRY_SCALE,
  MecaWeaponCarryStore,
} from '../../shared/meca/MecaDamageMath';
import {
  checkCircleCollision,
  computeMuzzleWorldPosition,
} from '../../shared/meca/MecaGeometryResolver';
import { normalizeAccountMecaState } from '../../shared/meca/MecaPersistence';
import {
  NEUTRAL_COSMETIC_MODIFIERS,
  resolveMecaCombatProfile,
} from '../../shared/meca/MecaStatResolver';
import type {
  AccountMecaState,
  MecaCosmeticModifiersInput,
  MecaPresetRecord,
  MecaResolvedCombatProfile,
  MecaResolvedSubsystemEntry,
  MecaResolvedWeaponEntry,
  MecaTemporalModifiers,
} from '../../shared/meca/MecaTypes';
import { validateMecaPreset } from '../../shared/meca/MecaValidator';
import type { OnlineCombatEventInput } from '../../shared/protocol/GameProtocol';
import { encodeMecaSlotsCsv } from '../../shared/protocol/MecaNetworkCodec';
import type {
  EvolutionDefinitionSpec,
  ProjectileConfigSpec,
  Vector2D,
} from '../../shared/types/SimulationTypes';
import {
  ArenaRoomState,
  MecaSubsystemEntitySchema,
  PlayerMecaLoadoutSchema,
  PlayerSchema,
  getInitialProtectionRemainingMs,
} from '../schema/ArenaRoomState';
import { syncActiveHealthToHud } from './ServerPlayerProgression';

export type ServerMecaTargetKind = 'ENEMY' | 'BOSS' | 'POLYGON' | 'METEORITE';

export interface ServerMecaTargetCandidate {
  readonly id: string;
  readonly kind: ServerMecaTargetKind;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly isInsideSafeZone?: boolean;
}

export interface ServerMecaMovementOverride {
  readonly maxSpeed: number;
  readonly acceleration: number;
  readonly hullTurnLerp: number;
  readonly hullRadius: number;
  readonly maxSpeedCapPxPerSec: number;
}

export interface ServerMecaSpawnedProjectile {
  readonly slotId: string;
  readonly componentId: string;
  readonly muzzlePosition: Vector2D;
  readonly directionAngleRad: number;
  readonly damage: number;
  readonly projectileSpec: ProjectileConfigSpec;
}

export interface ServerMecaWeaponActivation {
  readonly slotId: string;
  readonly componentId: string;
  readonly weaponName: string;
  readonly muzzlePosition: Vector2D;
  readonly barrelRecoilPx: number;
  readonly recoilImpulse: number;
  readonly heatPerFireEvent: number;
  readonly totalActivationDamage: number;
  readonly rawActivationDamage: number;
  readonly shotIndexUsed: number;
  readonly remainingCarryScaled: number;
  readonly projectiles: readonly ServerMecaSpawnedProjectile[];
}

export interface ServerMecaSubsystemDamageHit {
  readonly hitKey: string;
  readonly ownerSessionId: string;
  readonly sourceKind: 'AUTO_TURRET' | 'HOMING_MISSILE' | 'ELECTRIC_ARC';
  readonly slotId: string;
  readonly componentId: string;
  readonly targetId: string;
  readonly targetKind: ServerMecaTargetKind;
  readonly damage: number;
  readonly impactPosition: Vector2D;
  readonly hitAngleRad: number;
  readonly colorHex: string;
}

export interface ServerMecaEquipResult {
  readonly accepted: boolean;
  readonly active: boolean;
  readonly presetId: string | null;
  readonly chassisId: string | null;
  readonly reason?:
    | 'PLAYER_NOT_FOUND'
    | 'MODE_NOT_SUPPORTED'
    | 'PLAYER_DEFEATED'
    | 'COMBAT_BLOCKED'
    | 'OUTSIDE_SAFE_ZONE'
    | 'NOT_AUTHENTICATED'
    | 'PRESET_NOT_FOUND'
    | 'PRESET_INVALID'
    | 'PILOT_MODE_BLOCKED';
  readonly message: string;
}

export interface ServerMecaDefensiveMitigationResult {
  readonly hpDamage: number;
  readonly auxShieldAbsorbed: number;
  readonly armorDrApplied: number;
  readonly remainingAuxShield: number;
}

interface ServerMecaTurretRuntime {
  readonly entityId: string;
  readonly ownerSessionId: string;
  readonly slotId: string;
  readonly componentId: string;
  readonly isOrbitalDrone: boolean;
  readonly orbitIndex: number;
  readonly orbitCount: number;
  x: number;
  y: number;
  aimAngleRad: number;
  targetId: string | null;
  readonly colorHex: string;
}

interface ServerMecaMissileRuntime {
  readonly entityId: string;
  readonly ownerSessionId: string;
  readonly slotId: string;
  readonly componentId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angleRad: number;
  readonly speedPxPerSec: number;
  readonly turnRateRadPerSec: number;
  readonly radiusPx: number;
  readonly damage: number;
  remainingLifetimeMs: number;
  targetId: string | null;
  readonly colorHex: string;
}

interface ServerPlayerMecaRuntime {
  readonly sessionId: string;
  accountId: string | null;
  accountMecaState: AccountMecaState;
  equippedPreset: MecaPresetRecord | null;
  profile: MecaResolvedCombatProfile;
  cosmetics: MecaCosmeticModifiersInput;
  temporal: MecaTemporalModifiers;
  auxShieldCurrent: number;
  auxShieldMax: number;
  lastCombatDamageAtMs: number;
  readonly weaponLastFireAtMs: Map<string, number>;
  readonly subsystemNextReadyAtMs: Map<string, number>;
  readonly turretDroneFireCursor: Map<string, number>;
  orbitPhaseRad: number;
  revision: number;
  turrets: ServerMecaTurretRuntime[];
  missiles: ServerMecaMissileRuntime[];
  totalMecaShotsTriggered: number;
}

const AUX_SHIELD_REGEN_DELAY_MS = 4200;
const AUX_SHIELD_REGEN_PCT_PER_SEC = 0.22;
const MISSILE_DEFAULT_SPEED_PX_PER_SEC = 470;
const MISSILE_DEFAULT_TURN_RATE_RAD_PER_SEC = 5.4;
const MISSILE_DEFAULT_RADIUS_PX = 6;
const MISSILE_DEFAULT_LIFETIME_MS = 2800;
const ORBITAL_DRONE_ANGULAR_SPEED_RAD_PER_SEC = 1.95;
const MAX_ROOM_ACTIVE_MISSILES = 32;
const MAX_APPLIED_HIT_KEYS = 2048;

function normalizeAngleDelta(targetRad: number, currentRad: number): number {
  let diff = targetRad - currentRad;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

const EVOLUTION_DEF_BY_ID = new Map<string, EvolutionDefinitionSpec>(
  EVOLUTION_DEFINITIONS.map((def) => [def.id, def])
);

function getEvolutionDefSafe(evolutionId: string): EvolutionDefinitionSpec {
  return (
    EVOLUTION_DEF_BY_ID.get(evolutionId) ??
    EVOLUTION_DEF_BY_ID.get(INITIAL_EVOLUTION_ID) ??
    EVOLUTION_DEFINITIONS[0]
  );
}

function isPointInsideSafeZone(x: number, y: number): boolean {
  const dx = x - SAFE_ZONE_CONFIG.centerX;
  const dy = y - SAFE_ZONE_CONFIG.centerY;
  return dx * dx + dy * dy <= SAFE_ZONE_CONFIG.radiusPx * SAFE_ZONE_CONFIG.radiusPx;
}

/**
 * Motor autoritativo de combate MECA UNION para salas cooperativas de Supervivencia Online.
 */
export class ServerMecaCombatSystem {
  private readonly playersBySession = new Map<string, ServerPlayerMecaRuntime>();
  private readonly carryStore = new MecaWeaponCarryStore();
  private readonly appliedHitKeys = new Set<string>();
  private readonly appliedHitKeysQueue: string[] = [];
  private entitySequence: number = 0;

  public getDamageCarryScale(): number {
    return DAMAGE_CARRY_SCALE;
  }

  public getWeaponCarryState(sessionId: string, slotId: string) {
    return this.carryStore.getSlotState(sessionId, slotId);
  }

  public getPlayerProfile(sessionId: string): MecaResolvedCombatProfile | null {
    return this.playersBySession.get(sessionId)?.profile ?? null;
  }

  public isPlayerMecaActive(sessionId: string): boolean {
    return this.playersBySession.get(sessionId)?.profile.mecaActive === true;
  }

  public isPlayerMecaWeaponOverrideActive(sessionId: string): boolean {
    const runtime = this.playersBySession.get(sessionId);
    return (
      !!runtime &&
      runtime.profile.mecaActive &&
      runtime.profile.weaponMode === 'MECA_OVERRIDE' &&
      runtime.profile.mecaWeapons.length > 0
    );
  }

  public getPlayerEffectiveMaxHp(
    sessionId: string,
    fallbackEvolutionMaxHp: number
  ): number {
    const runtime = this.playersBySession.get(sessionId);
    if (!runtime || !runtime.profile.mecaActive) {
      return fallbackEvolutionMaxHp;
    }
    return Math.max(1, Math.round(runtime.profile.maxHealth));
  }

  public getPlayerCollisionRadiusPx(
    sessionId: string,
    fallbackRadiusPx: number
  ): number {
    const runtime = this.playersBySession.get(sessionId);
    if (!runtime || !runtime.profile.mecaActive) {
      return fallbackRadiusPx;
    }
    return runtime.profile.geometry.collisionRadiusPx;
  }

  public getPlayerMovementOverride(
    sessionId: string
  ): ServerMecaMovementOverride | null {
    const runtime = this.playersBySession.get(sessionId);
    if (!runtime || !runtime.profile.mecaActive) return null;
    const baseEvo = getEvolutionDefSafe(runtime.profile.evolutionId);
    return {
      maxSpeed: runtime.profile.effectiveMaxSpeed,
      acceleration: runtime.profile.movement.acceleration,
      hullTurnLerp: runtime.profile.movement.hullTurnLerp,
      hullRadius: runtime.profile.geometry.collisionRadiusPx,
      maxSpeedCapPxPerSec:
        baseEvo.movement.maxSpeed * MECA_GLOBAL_MAX_SPEED_MULTIPLIER,
    };
  }

  public getPlayerCoolingMultiplier(sessionId: string): number {
    const runtime = this.playersBySession.get(sessionId);
    if (!runtime || !runtime.profile.mecaActive) return 1;
    const baseEvo = getEvolutionDefSafe(runtime.profile.evolutionId);
    const baseThermal = resolveThermalConfigForEvolution(
      baseEvo.branch,
      baseEvo.requiredLevel
    );
    if (baseThermal.coolingRatePerSecond <= 0) return 1;
    return (
      runtime.profile.thermal.coolingRatePerSecond /
      baseThermal.coolingRatePerSecond
    );
  }

  public getPlayerAuxShieldState(sessionId: string): {
    readonly current: number;
    readonly max: number;
  } {
    const runtime = this.playersBySession.get(sessionId);
    if (!runtime || !runtime.profile.mecaActive) {
      return { current: 0, max: 0 };
    }
    return {
      current: Math.max(0, Math.round(runtime.auxShieldCurrent)),
      max: Math.max(0, Math.round(runtime.auxShieldMax)),
    };
  }

  public getActiveEntityCounts(sessionId?: string): {
    readonly turrets: number;
    readonly drones: number;
    readonly missiles: number;
    readonly total: number;
  } {
    let turrets = 0;
    let drones = 0;
    let missiles = 0;
    const list = sessionId
      ? [this.playersBySession.get(sessionId)].filter(
          (r): r is ServerPlayerMecaRuntime => !!r
        )
      : [...this.playersBySession.values()];

    for (const runtime of list) {
      for (const t of runtime.turrets) {
        if (t.isOrbitalDrone) drones += 1;
        else turrets += 1;
      }
      missiles += runtime.missiles.length;
    }
    return {
      turrets,
      drones,
      missiles,
      total: turrets + drones + missiles,
    };
  }

  public getPlayerShotsTriggeredCount(sessionId: string): number {
    return this.playersBySession.get(sessionId)?.totalMecaShotsTriggered ?? 0;
  }

  /**
   * Registra al jugador al entrar a la sala y resuelve autoritativamente su estado MECA
   * a partir del documento de cuenta verificado por el servidor (o Modo Clásico para invitados).
   */
  public registerPlayer(params: {
    readonly state: ArenaRoomState;
    readonly player: PlayerSchema;
    readonly accountId: string | null;
    readonly authoritativeMecaState?: AccountMecaState | null;
    readonly cosmetics?: MecaCosmeticModifiersInput;
    readonly currentTimeMs: number;
  }): MecaResolvedCombatProfile {
    const { state, player, accountId, currentTimeMs } = params;
    const sessionId = player.sessionId;
    const cosmetics = params.cosmetics ?? NEUTRAL_COSMETIC_MODIFIERS;
    const normalizedMeca =
      accountId && params.authoritativeMecaState
        ? normalizeAccountMecaState(params.authoritativeMecaState)
        : createEmptyAccountMecaState();

    // En modo Estación Aegis-Hex (no Supervivencia Coop), mantener Modo Clásico intacto
    const selectedPreset =
      !state.stationLayoutActive && accountId
        ? this.findValidatedEquippedPreset(normalizedMeca)
        : null;

    const evolution = getEvolutionDefSafe(player.currentEvolutionId);
    const profile = resolveMecaCombatProfile({
      evolution,
      preset: selectedPreset,
      gameMode: 'SURVIVAL_COOP',
      cosmetics,
      temporal: {},
      ownership: {
        enforceOwnership: true,
        ownedChassisIds: normalizedMeca.ownedChassisIds,
        ownedComponentIds: normalizedMeca.ownedComponentIds,
      },
    });

    const effectivePreset = profile.mecaActive ? selectedPreset : null;
    const maxAuxShield = profile.mecaActive
      ? Math.max(0, Math.round(profile.baseShield))
      : 0;

    const runtime: ServerPlayerMecaRuntime = {
      sessionId,
      accountId,
      accountMecaState: normalizedMeca,
      equippedPreset: effectivePreset,
      profile,
      cosmetics,
      temporal: {},
      auxShieldCurrent: maxAuxShield,
      auxShieldMax: maxAuxShield,
      lastCombatDamageAtMs: -AUX_SHIELD_REGEN_DELAY_MS,
      weaponLastFireAtMs: new Map(),
      subsystemNextReadyAtMs: new Map(),
      turretDroneFireCursor: new Map(),
      orbitPhaseRad: 0,
      revision: 1,
      turrets: [],
      missiles: [],
      totalMecaShotsTriggered: 0,
    };

    this.playersBySession.set(sessionId, runtime);
    this.syncCarryStoreForRuntime(runtime);
    this.rebuildPlayerTurrets(state, runtime, { x: player.x, y: player.y });
    this.applyPlayerMaxHpWithoutFreeHeal(player, runtime, true);
    this.syncPlayerLoadoutSchema(state, runtime);

    return runtime.profile;
  }

  /**
   * Procesa una solicitud autoritativa de cambio de diseño MECA o regreso a Modo Clásico.
   * Valida propiedad real desde `freshAccountMecaState`, zona segura y anti-curación gratuita.
   */
  public requestEquipPreset(params: {
    readonly state: ArenaRoomState;
    readonly player: PlayerSchema;
    readonly presetId: string | null;
    readonly freshAccountMecaState?: AccountMecaState | null;
    readonly currentTimeMs: number;
  }): ServerMecaEquipResult {
    const { state, player, presetId } = params;
    const runtime = this.playersBySession.get(player.sessionId);
    if (!runtime) {
      return {
        accepted: false,
        active: false,
        presetId: null,
        chassisId: null,
        reason: 'PLAYER_NOT_FOUND',
        message: 'Jugador no registrado en el sistema MECA de la sala.',
      };
    }

    if (state.stationLayoutActive) {
      return {
        accepted: false,
        active: runtime.profile.mecaActive,
        presetId: runtime.equippedPreset?.id ?? null,
        chassisId: runtime.equippedPreset?.chassisId ?? null,
        reason: 'MODE_NOT_SUPPORTED',
        message: 'MECA UNION solo está activo en Supervivencia Online Coop.',
      };
    }

    if (player.isDefeated) {
      return {
        accepted: false,
        active: runtime.profile.mecaActive,
        presetId: runtime.equippedPreset?.id ?? null,
        chassisId: runtime.equippedPreset?.chassisId ?? null,
        reason: 'PLAYER_DEFEATED',
        message: 'No puedes cambiar tu diseño MECA mientras estás derrotado.',
      };
    }

    if (player.combatBlocked) {
      return {
        accepted: false,
        active: runtime.profile.mecaActive,
        presetId: runtime.equippedPreset?.id ?? null,
        chassisId: runtime.equippedPreset?.chassisId ?? null,
        reason: 'COMBAT_BLOCKED',
        message: 'Cierra el bloqueo de combate para aplicar el cambio.',
      };
    }

    if (player.controlMode !== 'SHIP') {
      return {
        accepted: false,
        active: runtime.profile.mecaActive,
        presetId: runtime.equippedPreset?.id ?? null,
        chassisId: runtime.equippedPreset?.chassisId ?? null,
        reason: 'PILOT_MODE_BLOCKED',
        message: 'Debes estar en tu nave para cambiar de diseño MECA.',
      };
    }

    // Durante partida activa, el cambio de diseño solo se permite dentro de la Zona Segura
    if (
      state.phase === 'IN_GAME' &&
      !isPointInsideSafeZone(player.x, player.y)
    ) {
      return {
        accepted: false,
        active: runtime.profile.mecaActive,
        presetId: runtime.equippedPreset?.id ?? null,
        chassisId: runtime.equippedPreset?.chassisId ?? null,
        reason: 'OUTSIDE_SAFE_ZONE',
        message: 'Solo puedes cambiar tu diseño MECA dentro de la Zona Segura.',
      };
    }

    // Actualizar snapshot autoritativo de cuenta si el servidor lo obtuvo fresco
    if (runtime.accountId && params.freshAccountMecaState) {
      runtime.accountMecaState = normalizeAccountMecaState(
        params.freshAccountMecaState
      );
    }

    // Regreso a Modo Clásico (siempre permitido bajo reglas válidas, incluso para invitados)
    if (presetId === null) {
      this.purgePlayerSubsystemEntities(state, runtime);
      runtime.equippedPreset = null;
      runtime.weaponLastFireAtMs.clear();
      runtime.subsystemNextReadyAtMs.clear();
      runtime.turretDroneFireCursor.clear();
      this.carryStore.resetPlayer(runtime.sessionId);

      const evolution = getEvolutionDefSafe(player.currentEvolutionId);
      runtime.profile = resolveMecaCombatProfile({
        evolution,
        preset: null,
        gameMode: 'SURVIVAL_COOP',
        cosmetics: runtime.cosmetics,
        temporal: runtime.temporal,
      });
      runtime.auxShieldMax = 0;
      runtime.auxShieldCurrent = 0;
      runtime.revision = (runtime.revision + 1) % 65535 || 1;
      this.applyPlayerMaxHpWithoutFreeHeal(player, runtime, false);
      this.syncPlayerLoadoutSchema(state, runtime);

      return {
        accepted: true,
        active: false,
        presetId: null,
        chassisId: null,
        message: 'Modo Clásico activado en Supervivencia Online Coop.',
      };
    }

    // Equipar un preset MECA requiere cuenta autenticada y validación autoritativa de propiedad
    if (!runtime.accountId) {
      return {
        accepted: false,
        active: runtime.profile.mecaActive,
        presetId: runtime.equippedPreset?.id ?? null,
        chassisId: runtime.equippedPreset?.chassisId ?? null,
        reason: 'NOT_AUTHENTICATED',
        message:
          'Inicia sesión con tu cuenta verificada para equipar diseños MECA en Supervivencia Online.',
      };
    }

    const candidate =
      runtime.accountMecaState.presets.find((p) => p.id === presetId) ?? null;
    if (!candidate) {
      return {
        accepted: false,
        active: runtime.profile.mecaActive,
        presetId: runtime.equippedPreset?.id ?? null,
        chassisId: runtime.equippedPreset?.chassisId ?? null,
        reason: 'PRESET_NOT_FOUND',
        message: 'El diseño MECA solicitado no existe en tu cuenta.',
      };
    }

    const validation = validateMecaPreset(candidate, {
      enforceOwnership: true,
      ownedChassisIds: runtime.accountMecaState.ownedChassisIds,
      ownedComponentIds: runtime.accountMecaState.ownedComponentIds,
    });
    if (!validation.valid) {
      return {
        accepted: false,
        active: runtime.profile.mecaActive,
        presetId: runtime.equippedPreset?.id ?? null,
        chassisId: runtime.equippedPreset?.chassisId ?? null,
        reason: 'PRESET_INVALID',
        message:
          validation.issues[0]?.message ??
          'El diseño MECA contiene piezas no autorizadas o incompatibles.',
      };
    }

    const evolution = getEvolutionDefSafe(player.currentEvolutionId);
    const nextProfile = resolveMecaCombatProfile({
      evolution,
      preset: candidate,
      gameMode: 'SURVIVAL_COOP',
      cosmetics: runtime.cosmetics,
      temporal: runtime.temporal,
      ownership: {
        enforceOwnership: true,
        ownedChassisIds: runtime.accountMecaState.ownedChassisIds,
        ownedComponentIds: runtime.accountMecaState.ownedComponentIds,
      },
    });

    if (!nextProfile.mecaActive) {
      return {
        accepted: false,
        active: runtime.profile.mecaActive,
        presetId: runtime.equippedPreset?.id ?? null,
        chassisId: runtime.equippedPreset?.chassisId ?? null,
        reason: 'PRESET_INVALID',
        message: 'No se pudo activar el diseño MECA solicitado.',
      };
    }

    // Limpiar por completo entidades anteriores y acumuladores (nunca conceder daño ni curación gratis)
    this.purgePlayerSubsystemEntities(state, runtime);
    runtime.equippedPreset = candidate;
    runtime.profile = nextProfile;
    runtime.weaponLastFireAtMs.clear();
    runtime.subsystemNextReadyAtMs.clear();
    runtime.turretDroneFireCursor.clear();
    this.carryStore.resetPlayer(runtime.sessionId);
    this.syncCarryStoreForRuntime(runtime);

    // Anti-exploit: cambiar de diseño NO rellena el escudo auxiliar ni cura HP gratis
    const nextAuxMax = Math.max(
      0,
      Math.round(nextProfile.baseShield)
    );
    const prevAuxRatio =
      runtime.auxShieldMax > 0
        ? Math.min(1, Math.max(0, runtime.auxShieldCurrent / runtime.auxShieldMax))
        : state.phase === 'WAITING'
          ? 1
          : 0;
    runtime.auxShieldMax = nextAuxMax;
    runtime.auxShieldCurrent =
      state.phase === 'WAITING'
        ? nextAuxMax
        : Math.min(nextAuxMax, Math.floor(nextAuxMax * prevAuxRatio));

    runtime.revision = (runtime.revision + 1) % 65535 || 1;
    this.applyPlayerMaxHpWithoutFreeHeal(
      player,
      runtime,
      state.phase === 'WAITING'
    );
    this.rebuildPlayerTurrets(state, runtime, { x: player.x, y: player.y });
    this.syncPlayerLoadoutSchema(state, runtime);

    return {
      accepted: true,
      active: true,
      presetId: candidate.id,
      chassisId: candidate.chassisId,
      message: `Diseño MECA "${candidate.name}" equipado autoritativamente.`,
    };
  }

  /**
   * Re-resuelve el perfil MECA tras una evolución, cambio cosmético o actualización
   * de modificadores temporales (orbes / habilidades / auxiliares) sin perder acumuladores
   * ni duplicar multiplicadores.
   */
  public syncPlayerDynamicContext(params: {
    readonly state: ArenaRoomState;
    readonly player: PlayerSchema;
    readonly cosmetics?: MecaCosmeticModifiersInput;
    readonly temporal?: MecaTemporalModifiers;
    readonly grantMaxHpDeltaAsHeal?: boolean;
  }): MecaResolvedCombatProfile | null {
    const runtime = this.playersBySession.get(params.player.sessionId);
    if (!runtime) return null;

    if (params.cosmetics) {
      runtime.cosmetics = params.cosmetics;
    }
    if (params.temporal) {
      runtime.temporal = params.temporal;
    }

    const evolution = getEvolutionDefSafe(params.player.currentEvolutionId);
    const prevMaxHp = params.player.shipMaxHp || params.player.maxHp;

    runtime.profile = resolveMecaCombatProfile({
      evolution,
      preset: runtime.equippedPreset,
      gameMode: 'SURVIVAL_COOP',
      cosmetics: runtime.cosmetics,
      temporal: runtime.temporal,
      ownership: runtime.accountId
        ? {
            enforceOwnership: true,
            ownedChassisIds: runtime.accountMecaState.ownedChassisIds,
            ownedComponentIds: runtime.accountMecaState.ownedComponentIds,
          }
        : undefined,
    });

    if (runtime.profile.mecaActive) {
      const nextAuxMax = Math.max(
        0,
        Math.round(runtime.profile.baseShield)
      );
      if (nextAuxMax !== runtime.auxShieldMax) {
        const deltaAux = nextAuxMax - runtime.auxShieldMax;
        runtime.auxShieldMax = nextAuxMax;
        if (deltaAux > 0 && params.grantMaxHpDeltaAsHeal) {
          runtime.auxShieldCurrent = Math.min(
            nextAuxMax,
            runtime.auxShieldCurrent + deltaAux
          );
        } else {
          runtime.auxShieldCurrent = Math.min(
            nextAuxMax,
            runtime.auxShieldCurrent
          );
        }
      }

      const nextMaxHp = Math.max(
        1,
        Math.round(runtime.profile.maxHealth)
      );
      if (nextMaxHp !== prevMaxHp) {
        params.player.shipMaxHp = nextMaxHp;
        if (params.grantMaxHpDeltaAsHeal && nextMaxHp > prevMaxHp) {
          params.player.shipCurrentHp = Math.min(
            nextMaxHp,
            params.player.shipCurrentHp + (nextMaxHp - prevMaxHp)
          );
        } else {
          params.player.shipCurrentHp = Math.min(
            nextMaxHp,
            params.player.shipCurrentHp
          );
        }
        syncActiveHealthToHud(params.player);
      }
      this.syncPlayerLoadoutSchema(params.state, runtime);
    }

    return runtime.profile;
  }

  /**
   * Evalúa disparo de armas principales MECA (`weaponMode === 'MECA_OVERRIDE'`)
   * con presupuesto compartido <= 106 %, calor único por activación y acumulador
   * fraccionario por `(sessionId, slotId)` con `DAMAGE_CARRY_SCALE = 1_000_000`.
   */
  public stepPrimaryMecaWeapons(params: {
    readonly player: PlayerSchema;
    readonly isFirePressed: boolean;
    readonly canFireThermally: boolean;
    readonly currentTimeMs: number;
  }): readonly ServerMecaWeaponActivation[] {
    const runtime = this.playersBySession.get(params.player.sessionId);
    if (
      !runtime ||
      !runtime.profile.mecaActive ||
      runtime.profile.weaponMode !== 'MECA_OVERRIDE' ||
      runtime.profile.mecaWeapons.length === 0 ||
      !params.isFirePressed ||
      !params.canFireThermally
    ) {
      return [];
    }

    const activations: ServerMecaWeaponActivation[] = [];
    const playerPos: Vector2D = { x: params.player.x, y: params.player.y };
    const aimAngle = params.player.aimAngle;

    for (const weapon of runtime.profile.mecaWeapons) {
      const lastFired = runtime.weaponLastFireAtMs.get(weapon.slotId) ?? -Infinity;
      if (params.currentTimeMs - lastFired < weapon.finalCooldownMs) {
        continue;
      }

      runtime.weaponLastFireAtMs.set(weapon.slotId, params.currentTimeMs);
      runtime.totalMecaShotsTriggered += 1;

      const activation = this.carryStore.consumeActivation(
        runtime.sessionId,
        weapon.slotId,
        weapon.componentId,
        weapon.rawActivationDamage,
        weapon.projectilesPerShot
      );

      const muzzlePos = computeMuzzleWorldPosition(
        playerPos,
        aimAngle,
        weapon.mount
      );

      const projectiles = this.buildActivationProjectiles(
        weapon,
        muzzlePos,
        aimAngle + weapon.mount.angleOffsetRad,
        activation.perProjectileDamages
      );

      const comp = getMecaComponent(weapon.componentId);
      const recoilImpulse = comp?.weaponSpec
        ? Math.min(28, Math.round(comp.weaponSpec.recoilDistancePx * 1.4))
        : 8;

      activations.push({
        slotId: weapon.slotId,
        componentId: weapon.componentId,
        weaponName: weapon.name,
        muzzlePosition: muzzlePos,
        barrelRecoilPx: weapon.mount.recoilDistance,
        recoilImpulse,
        heatPerFireEvent: weapon.heatPerFireEvent,
        totalActivationDamage: activation.totalActivationDamage,
        rawActivationDamage: weapon.rawActivationDamage,
        shotIndexUsed: activation.shotIndexUsed,
        remainingCarryScaled: activation.remainingCarryScaled,
        projectiles,
      });
    }

    return activations;
  }

  /**
   * Aplica mitigación defensiva MECA (armadura con tope global DR 0.55 / 0.28 + escudo auxiliar).
   * En Modo Clásico (`!mecaActive`) devuelve el daño intacto sin alteración.
   */
  public applyDefensiveMitigation(params: {
    readonly state: ArenaRoomState;
    readonly sessionId: string;
    readonly incomingDamage: number;
    readonly isEnergyShieldActive: boolean;
    readonly externalTemporalDr?: number;
    readonly currentTimeMs: number;
  }): ServerMecaDefensiveMitigationResult {
    const runtime = this.playersBySession.get(params.sessionId);
    const safeDamage = Math.max(0, Math.round(params.incomingDamage));
    if (!runtime || !runtime.profile.mecaActive || safeDamage <= 0) {
      return {
        hpDamage: safeDamage,
        auxShieldAbsorbed: 0,
        armorDrApplied: 0,
        remainingAuxShield: 0,
      };
    }

    const drCap = params.isEnergyShieldActive
      ? MECA_GLOBAL_MAX_DR_WITH_ENERGY_SHIELD
      : MECA_GLOBAL_MAX_DR_NO_ENERGY_SHIELD;
    const rawCombinedDr =
      runtime.profile.armorDamageReduction +
      Math.max(0, params.externalTemporalDr ?? 0);
    const effectiveDr = Math.max(0, Math.min(drCap, rawCombinedDr));

    const postArmorDamage = Math.max(
      1,
      Math.round(safeDamage * (1 - effectiveDr))
    );

    let auxShieldAbsorbed = 0;
    let hpDamage = postArmorDamage;

    if (runtime.auxShieldCurrent > 0) {
      auxShieldAbsorbed = Math.min(runtime.auxShieldCurrent, postArmorDamage);
      runtime.auxShieldCurrent = Math.max(
        0,
        runtime.auxShieldCurrent - auxShieldAbsorbed
      );
      hpDamage = Math.max(0, postArmorDamage - auxShieldAbsorbed);
    }

    runtime.lastCombatDamageAtMs = params.currentTimeMs;
    this.syncPlayerLoadoutAuxShield(params.state, runtime);

    return {
      hpDamage,
      auxShieldAbsorbed,
      armorDrApplied: effectiveDr,
      remainingAuxShield: Math.round(runtime.auxShieldCurrent),
    };
  }

  /**
   * Regenera el escudo auxiliar MECA tras 4.2 s sin recibir daño de combate.
   */
  public stepAuxShieldRegen(params: {
    readonly state: ArenaRoomState;
    readonly player: PlayerSchema;
    readonly deltaMs: number;
    readonly currentTimeMs: number;
  }): void {
    const runtime = this.playersBySession.get(params.player.sessionId);
    if (
      !runtime ||
      !runtime.profile.mecaActive ||
      runtime.auxShieldMax <= 0 ||
      params.player.isDefeated ||
      !params.player.connected
    ) {
      return;
    }

    if (runtime.auxShieldCurrent >= runtime.auxShieldMax) return;
    if (
      params.currentTimeMs - runtime.lastCombatDamageAtMs <
      AUX_SHIELD_REGEN_DELAY_MS
    ) {
      return;
    }

    const regen =
      runtime.auxShieldMax *
      AUX_SHIELD_REGEN_PCT_PER_SEC *
      (Math.max(0, params.deltaMs) / 1000);
    runtime.auxShieldCurrent = Math.min(
      runtime.auxShieldMax,
      runtime.auxShieldCurrent + regen
    );
    this.syncPlayerLoadoutAuxShield(params.state, runtime);
  }

  /**
   * Simula un tick autoritativo de TODOS los subsistemas autónomos MECA de todos
   * los jugadores activos de la sala (torretas, drones orbitales, misiles y arcos eléctricos).
   *
   * Garantiza:
   * - Respeta Zona Segura, protección inicial, derrota, desconexión y `combatBlocked`.
   * - Deduplica impactos por `hitKey` único.
   * - Sincroniza `state.mecaSubsystems` sin entidades huérfanas.
   */
  public stepAutonomousSubsystems(params: {
    readonly state: ArenaRoomState;
    readonly deltaMs: number;
    readonly currentTimeMs: number;
    readonly targets: readonly ServerMecaTargetCandidate[];
    readonly onDamageHit: (hit: ServerMecaSubsystemDamageHit) => void;
    readonly emitCombatEvent: (event: OnlineCombatEventInput) => void;
  }): {
    readonly hitsApplied: number;
    readonly missilesLaunched: number;
  } {
    const { state, currentTimeMs, onDamageHit, emitCombatEvent } = params;
    if (state.stationLayoutActive || state.phase !== 'IN_GAME') {
      return { hitsApplied: 0, missilesLaunched: 0 };
    }

    const safeDeltaMs = Math.max(0, Math.min(100, params.deltaMs));
    const dtSec = safeDeltaMs / 1000;
    const validTargets = params.targets.filter((t) => !t.isInsideSafeZone);
    const activeEntityIds = new Set<string>();
    let hitsApplied = 0;
    let missilesLaunched = 0;

    let roomTotalMissiles = 0;
    for (const r of this.playersBySession.values()) {
      roomTotalMissiles += r.missiles.length;
    }

    for (const [sessionId, runtime] of this.playersBySession.entries()) {
      const player = state.players.get(sessionId);
      if (!player || !player.connected || !runtime.profile.mecaActive) {
        if (runtime.turrets.length > 0 || runtime.missiles.length > 0) {
          this.purgePlayerSubsystemEntities(state, runtime);
        }
        continue;
      }

      if (player.isDefeated) {
        if (runtime.turrets.length > 0 || runtime.missiles.length > 0) {
          this.purgePlayerSubsystemEntities(state, runtime);
        }
        continue;
      }

      runtime.orbitPhaseRad =
        (runtime.orbitPhaseRad +
          ORBITAL_DRONE_ANGULAR_SPEED_RAD_PER_SEC * dtSec) %
        (Math.PI * 2);

      const playerInSafeZone = isPointInsideSafeZone(player.x, player.y);
      const hasInitialProtection =
        getInitialProtectionRemainingMs(state, sessionId) > 0;
      const canEngage =
        player.controlMode === 'SHIP' &&
        !player.combatBlocked &&
        !playerInSafeZone &&
        !hasInitialProtection;

      // 1. Actualizar posición/rotación de torretas y drones orbitales
      this.updateTurretEntityTransforms(
        runtime,
        { x: player.x, y: player.y },
        player.hullRotation,
        canEngage ? validTargets : []
      );

      // 2. Simular misiles teledirigidos en vuelo (impacto único deduplicado)
      const missileHits = this.stepActiveHomingMissiles(
        runtime,
        safeDeltaMs,
        validTargets,
        emitCombatEvent
      );
      for (const hit of missileHits) {
        if (this.recordUniqueHitKey(hit.hitKey)) {
          onDamageHit(hit);
          hitsApplied += 1;
        }
      }

      // 3. Evaluar disparos de subsistemas si el jugador puede combatir
      if (canEngage && validTargets.length > 0) {
        for (const subsystem of runtime.profile.activeSubsystems) {
          if (subsystem.baseDamagePerHit <= 0 || subsystem.cooldownMs <= 0) {
            continue;
          }
          const nextReadyAt =
            runtime.subsystemNextReadyAtMs.get(subsystem.slotId) ?? 0;
          if (currentTimeMs < nextReadyAt) {
            continue;
          }

          if (subsystem.kind === 'AUTO_TURRET') {
            const turretHit = this.tryFireAutoTurretSubsystem(
              runtime,
              subsystem,
              validTargets,
              emitCombatEvent
            );
            if (turretHit) {
              runtime.subsystemNextReadyAtMs.set(
                subsystem.slotId,
                currentTimeMs + subsystem.cooldownMs
              );
              if (this.recordUniqueHitKey(turretHit.hitKey)) {
                onDamageHit(turretHit);
                hitsApplied += 1;
              }
            }
          } else if (subsystem.kind === 'HOMING_MISSILE') {
            const roomRemaining = Math.max(
              0,
              MAX_ROOM_ACTIVE_MISSILES - roomTotalMissiles
            );
            if (roomRemaining > 0) {
              const launched = this.tryLaunchHomingMissileSubsystem(
                runtime,
                subsystem,
                { x: player.x, y: player.y },
                player.hullRotation,
                validTargets,
                roomRemaining
              );
              if (launched > 0) {
                missilesLaunched += launched;
                roomTotalMissiles += launched;
                runtime.subsystemNextReadyAtMs.set(
                  subsystem.slotId,
                  currentTimeMs + subsystem.cooldownMs
                );
              }
            }
          } else if (subsystem.kind === 'ELECTRIC_ARC') {
            const arcHits = this.tryTriggerElectricArcSubsystem(
              runtime,
              subsystem,
              { x: player.x, y: player.y },
              validTargets,
              emitCombatEvent
            );
            if (arcHits.length > 0) {
              runtime.subsystemNextReadyAtMs.set(
                subsystem.slotId,
                currentTimeMs + subsystem.cooldownMs
              );
              for (const hit of arcHits) {
                if (this.recordUniqueHitKey(hit.hitKey)) {
                  onDamageHit(hit);
                  hitsApplied += 1;
                }
              }
            }
          }
        }
      }

      // 4. Sincronizar entidades vivas de este jugador al esquema Colyseus
      for (const turret of runtime.turrets) {
        activeEntityIds.add(turret.entityId);
        this.upsertSubsystemSchema(state, {
          id: turret.entityId,
          ownerSessionId: sessionId,
          kind: turret.isOrbitalDrone ? 'ORBITAL_DRONE' : 'AUTO_TURRET',
          componentId: turret.componentId,
          x: turret.x,
          y: turret.y,
          angleRad: turret.aimAngleRad,
          colorHex: turret.colorHex,
          orbitIndex: turret.orbitIndex,
          isActive: canEngage || turret.isOrbitalDrone,
        });
      }

      for (const missile of runtime.missiles) {
        activeEntityIds.add(missile.entityId);
        this.upsertSubsystemSchema(state, {
          id: missile.entityId,
          ownerSessionId: sessionId,
          kind: 'HOMING_MISSILE',
          componentId: missile.componentId,
          x: missile.x,
          y: missile.y,
          angleRad: missile.angleRad,
          colorHex: missile.colorHex,
          orbitIndex: 0,
          isActive: true,
        });
      }
    }

    // 5. Purgar cualquier entidad del esquema que ya no esté viva
    const staleIds: string[] = [];
    state.mecaSubsystems.forEach((_entity, id) => {
      if (!activeEntityIds.has(id)) {
        staleIds.push(id);
      }
    });
    for (const id of staleIds) {
      state.mecaSubsystems.delete(id);
    }

    return { hitsApplied, missilesLaunched };
  }

  /**
   * Al ser derrotado el jugador: purga entidades autónomas, limpia acumuladores
   * y deja el escudo auxiliar a 0 hasta el respawn.
   */
  public onPlayerDefeated(state: ArenaRoomState, sessionId: string): void {
    const runtime = this.playersBySession.get(sessionId);
    if (!runtime) return;
    this.purgePlayerSubsystemEntities(state, runtime);
    this.carryStore.resetPlayer(sessionId);
    runtime.weaponLastFireAtMs.clear();
    runtime.subsystemNextReadyAtMs.clear();
    runtime.auxShieldCurrent = 0;
    this.syncPlayerLoadoutAuxShield(state, runtime);
  }

  /**
   * Al reaparecer el jugador en Zona Segura: reconstruye torretas/drones limpiamente
   * y restaura escudo auxiliar al máximo.
   */
  public onPlayerRespawned(
    state: ArenaRoomState,
    player: PlayerSchema,
    currentTimeMs: number
  ): void {
    const runtime = this.playersBySession.get(player.sessionId);
    if (!runtime || !runtime.profile.mecaActive) return;
    this.purgePlayerSubsystemEntities(state, runtime);
    runtime.auxShieldCurrent = runtime.auxShieldMax;
    runtime.lastCombatDamageAtMs = currentTimeMs - AUX_SHIELD_REGEN_DELAY_MS;
    this.syncCarryStoreForRuntime(runtime);
    this.rebuildPlayerTurrets(state, runtime, { x: player.x, y: player.y });
    this.syncPlayerLoadoutSchema(state, runtime);
  }

  /**
   * Al desconectarse abruptamente el jugador: purga inmediatamente misiles y torretas
   * para evitar daño fantasma o entidades duplicadas durante la ventana de reconexión.
   */
  public onPlayerDisconnected(state: ArenaRoomState, sessionId: string): void {
    const runtime = this.playersBySession.get(sessionId);
    if (!runtime) return;
    this.purgePlayerSubsystemEntities(state, runtime);
    this.carryStore.resetPlayer(sessionId);
    runtime.weaponLastFireAtMs.clear();
    runtime.subsystemNextReadyAtMs.clear();
  }

  /**
   * Al reconectarse el jugador: restaura torretas/drones sin duplicar entidades ni carry.
   */
  public onPlayerReconnected(
    state: ArenaRoomState,
    player: PlayerSchema
  ): void {
    const runtime = this.playersBySession.get(player.sessionId);
    if (!runtime) return;
    this.purgePlayerSubsystemEntities(state, runtime);
    this.carryStore.resetPlayer(player.sessionId);
    this.syncCarryStoreForRuntime(runtime);
    if (runtime.profile.mecaActive && !player.isDefeated) {
      this.rebuildPlayerTurrets(state, runtime, { x: player.x, y: player.y });
    }
    this.syncPlayerLoadoutSchema(state, runtime);
  }

  /**
   * Elimina por completo el estado MECA de un jugador al abandonar la sala.
   */
  public removePlayer(state: ArenaRoomState, sessionId: string): void {
    const runtime = this.playersBySession.get(sessionId);
    if (runtime) {
      this.purgePlayerSubsystemEntities(state, runtime);
      this.playersBySession.delete(sessionId);
    }
    this.carryStore.resetPlayer(sessionId);
    state.playerMecaLoadouts.delete(sessionId);
  }

  /**
   * Limpia por completo todos los recursos MECA al cerrarse o reiniciarse la sala.
   */
  public clear(state?: ArenaRoomState): void {
    this.playersBySession.clear();
    this.carryStore.clearAll();
    this.appliedHitKeys.clear();
    this.appliedHitKeysQueue.length = 0;
    this.entitySequence = 0;
    if (state) {
      state.playerMecaLoadouts.clear();
      state.mecaSubsystems.clear();
    }
  }

  // ===========================================================================
  // Helpers privados
  // ===========================================================================

  private findValidatedEquippedPreset(
    mecaState: AccountMecaState
  ): MecaPresetRecord | null {
    if (!mecaState.equippedPresetId) return null;
    const preset =
      mecaState.presets.find((p) => p.id === mecaState.equippedPresetId) ?? null;
    if (!preset) return null;
    const validation = validateMecaPreset(preset, {
      enforceOwnership: true,
      ownedChassisIds: mecaState.ownedChassisIds,
      ownedComponentIds: mecaState.ownedComponentIds,
    });
    return validation.valid ? preset : null;
  }

  private syncCarryStoreForRuntime(runtime: ServerPlayerMecaRuntime): void {
    if (
      runtime.profile.mecaActive &&
      runtime.profile.weaponMode === 'MECA_OVERRIDE'
    ) {
      const activeBySlot = new Map<string, string>();
      for (const w of runtime.profile.mecaWeapons) {
        activeBySlot.set(w.slotId, w.componentId);
      }
      this.carryStore.syncPlayerWeapons(runtime.sessionId, activeBySlot);
    } else {
      this.carryStore.resetPlayer(runtime.sessionId);
    }
  }

  private applyPlayerMaxHpWithoutFreeHeal(
    player: PlayerSchema,
    runtime: ServerPlayerMecaRuntime,
    isInitialSpawnOrLobby: boolean
  ): void {
    const evo = getEvolutionDefSafe(player.currentEvolutionId);
    const targetMaxHp = runtime.profile.mecaActive
      ? Math.max(1, Math.round(runtime.profile.maxHealth))
      : evo.maxHealth + Math.max(0, runtime.cosmetics.bonusMaxHp ?? 0);

    player.shipMaxHp = targetMaxHp;
    if (isInitialSpawnOrLobby) {
      player.shipCurrentHp = targetMaxHp;
    } else {
      // Anti-exploit: cambiar de diseño nunca incrementa el HP actual gratis
      player.shipCurrentHp = Math.min(player.shipCurrentHp, targetMaxHp);
    }
    syncActiveHealthToHud(player);
  }

  private syncPlayerLoadoutSchema(
    state: ArenaRoomState,
    runtime: ServerPlayerMecaRuntime
  ): void {
    let schemaEntry = state.playerMecaLoadouts.get(runtime.sessionId);
    if (!schemaEntry) {
      schemaEntry = new PlayerMecaLoadoutSchema();
      schemaEntry.sessionId = runtime.sessionId;
      state.playerMecaLoadouts.set(runtime.sessionId, schemaEntry);
    }

    const active = runtime.profile.mecaActive && runtime.equippedPreset !== null;
    schemaEntry.active = active;
    schemaEntry.presetId = active && runtime.equippedPreset ? runtime.equippedPreset.id : '';
    schemaEntry.presetName = active && runtime.equippedPreset ? runtime.equippedPreset.name : '';
    schemaEntry.chassisId = active && runtime.equippedPreset ? runtime.equippedPreset.chassisId : '';
    schemaEntry.slotsCsv =
      active && runtime.equippedPreset
        ? encodeMecaSlotsCsv(runtime.equippedPreset.slots)
        : '';
    schemaEntry.collisionRadiusPx = Math.max(
      14,
      Math.min(255, Math.round(runtime.profile.geometry.collisionRadiusPx))
    );
    schemaEntry.auxShieldCurrent = Math.max(
      0,
      Math.min(65535, Math.round(runtime.auxShieldCurrent))
    );
    schemaEntry.auxShieldMax = Math.max(
      0,
      Math.min(65535, Math.round(runtime.auxShieldMax))
    );
    schemaEntry.armorDrPct = active
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round(runtime.profile.armorDamageReduction * 100)
          )
        )
      : 0;
    schemaEntry.revision = runtime.revision;
  }

  private syncPlayerLoadoutAuxShield(
    state: ArenaRoomState,
    runtime: ServerPlayerMecaRuntime
  ): void {
    const entry = state.playerMecaLoadouts.get(runtime.sessionId);
    if (!entry) return;
    entry.auxShieldCurrent = Math.max(
      0,
      Math.min(65535, Math.round(runtime.auxShieldCurrent))
    );
    entry.auxShieldMax = Math.max(
      0,
      Math.min(65535, Math.round(runtime.auxShieldMax))
    );
  }

  private purgePlayerSubsystemEntities(
    state: ArenaRoomState,
    runtime: ServerPlayerMecaRuntime
  ): void {
    for (const t of runtime.turrets) {
      state.mecaSubsystems.delete(t.entityId);
    }
    for (const m of runtime.missiles) {
      state.mecaSubsystems.delete(m.entityId);
    }
    runtime.turrets = [];
    runtime.missiles = [];
  }

  private rebuildPlayerTurrets(
    state: ArenaRoomState,
    runtime: ServerPlayerMecaRuntime,
    playerPos: Vector2D
  ): void {
    for (const t of runtime.turrets) {
      state.mecaSubsystems.delete(t.entityId);
    }
    runtime.turrets = [];
    if (!runtime.profile.mecaActive) return;

    const turretSubs = runtime.profile.activeSubsystems.filter(
      (s) => s.kind === 'AUTO_TURRET'
    );
    for (const sub of turretSubs) {
      const entityCount = Math.max(1, sub.maxActiveEntities);
      const isOrbitalDrone =
        sub.componentId === 'comp-turret-orbital-drone' || entityCount > 1;
      const colorHex = isOrbitalDrone ? '#d8b4fe' : '#34d399';

      for (let i = 0; i < entityCount; i += 1) {
        this.entitySequence += 1;
        const entityId = `meca-tur-${runtime.sessionId.slice(0, 6)}-${sub.slotId}-${i}-${this.entitySequence}`;
        const turret: ServerMecaTurretRuntime = {
          entityId,
          ownerSessionId: runtime.sessionId,
          slotId: sub.slotId,
          componentId: sub.componentId,
          isOrbitalDrone,
          orbitIndex: i,
          orbitCount: entityCount,
          x: playerPos.x,
          y: playerPos.y,
          aimAngleRad: 0,
          targetId: null,
          colorHex,
        };
        runtime.turrets.push(turret);
        this.upsertSubsystemSchema(state, {
          id: turret.entityId,
          ownerSessionId: turret.ownerSessionId,
          kind: isOrbitalDrone ? 'ORBITAL_DRONE' : 'AUTO_TURRET',
          componentId: turret.componentId,
          x: turret.x,
          y: turret.y,
          angleRad: turret.aimAngleRad,
          colorHex: turret.colorHex,
          orbitIndex: turret.orbitIndex,
          isActive: true,
        });
      }
    }
  }

  private upsertSubsystemSchema(
    state: ArenaRoomState,
    payload: {
      readonly id: string;
      readonly ownerSessionId: string;
      readonly kind: string;
      readonly componentId: string;
      readonly x: number;
      readonly y: number;
      readonly angleRad: number;
      readonly colorHex: string;
      readonly orbitIndex: number;
      readonly isActive: boolean;
    }
  ): void {
    let entry = state.mecaSubsystems.get(payload.id);
    if (!entry) {
      entry = new MecaSubsystemEntitySchema();
      entry.id = payload.id;
      entry.ownerSessionId = payload.ownerSessionId;
      entry.kind = payload.kind;
      entry.componentId = payload.componentId;
      entry.colorHex = payload.colorHex;
      entry.orbitIndex = payload.orbitIndex;
      state.mecaSubsystems.set(payload.id, entry);
    }
    entry.x = Math.round(payload.x * 10) / 10;
    entry.y = Math.round(payload.y * 10) / 10;
    entry.angleRad = Math.round(payload.angleRad * 1000) / 1000;
    entry.isActive = payload.isActive;
  }

  private buildActivationProjectiles(
    weapon: MecaResolvedWeaponEntry,
    muzzlePos: Vector2D,
    centerAngleRad: number,
    perProjectileDamages: readonly number[]
  ): readonly ServerMecaSpawnedProjectile[] {
    const count = perProjectileDamages.length;
    const result: ServerMecaSpawnedProjectile[] = [];
    for (let i = 0; i < count; i += 1) {
      let angleOffset = 0;
      if (count > 1 && weapon.spreadAngleRad > 0) {
        const normalized = i / (count - 1) - 0.5;
        angleOffset = normalized * weapon.spreadAngleRad;
      }
      const damage = perProjectileDamages[i];
      result.push({
        slotId: weapon.slotId,
        componentId: weapon.componentId,
        muzzlePosition: { x: muzzlePos.x, y: muzzlePos.y },
        directionAngleRad: centerAngleRad + angleOffset,
        damage,
        projectileSpec: {
          ...weapon.projectileSpec,
          damage,
        },
      });
    }
    return result;
  }

  private updateTurretEntityTransforms(
    runtime: ServerPlayerMecaRuntime,
    playerPos: Vector2D,
    hullRotationRad: number,
    validTargets: readonly ServerMecaTargetCandidate[]
  ): void {
    const hullR = runtime.profile.geometry.hullRadiusPx;
    const cosH = Math.cos(hullRotationRad);
    const sinH = Math.sin(hullRotationRad);

    for (const turret of runtime.turrets) {
      const sub = runtime.profile.activeSubsystems.find(
        (s) => s.slotId === turret.slotId && s.kind === 'AUTO_TURRET'
      );
      if (!sub) continue;

      if (turret.isOrbitalDrone) {
        const orbitRadius = hullR + 26;
        const angle =
          runtime.orbitPhaseRad +
          (turret.orbitIndex * Math.PI * 2) / Math.max(1, turret.orbitCount);
        turret.x = playerPos.x + Math.cos(angle) * orbitRadius;
        turret.y = playerPos.y + Math.sin(angle) * orbitRadius;
      } else {
        const slotMount = runtime.profile.geometry.slotMounts.find(
          (m) => m.slotId === turret.slotId
        );
        const localX = slotMount ? slotMount.offsetX : 0;
        const localY = slotMount ? slotMount.offsetY : 0;
        turret.x = playerPos.x + localX * cosH - localY * sinH;
        turret.y = playerPos.y + localX * sinH + localY * cosH;
      }

      const nearest = this.selectPriorityTargetInRange(
        { x: turret.x, y: turret.y },
        sub.rangePx,
        validTargets
      );
      if (nearest) {
        turret.targetId = nearest.id;
        turret.aimAngleRad = Math.atan2(
          nearest.y - turret.y,
          nearest.x - turret.x
        );
      } else {
        turret.targetId = null;
        turret.aimAngleRad = hullRotationRad;
      }
    }
  }

  private tryFireAutoTurretSubsystem(
    runtime: ServerPlayerMecaRuntime,
    subsystem: MecaResolvedSubsystemEntry,
    validTargets: readonly ServerMecaTargetCandidate[],
    emitCombatEvent: (event: OnlineCombatEventInput) => void
  ): ServerMecaSubsystemDamageHit | null {
    const slotTurrets = runtime.turrets.filter(
      (t) => t.slotId === subsystem.slotId
    );
    if (slotTurrets.length === 0) return null;

    const cursor = runtime.turretDroneFireCursor.get(subsystem.slotId) ?? 0;
    const totalEntities = slotTurrets.length;

    for (let attempt = 0; attempt < totalEntities; attempt += 1) {
      const idx = (cursor + attempt) % totalEntities;
      const shooter = slotTurrets[idx];
      const target = this.selectPriorityTargetInRange(
        { x: shooter.x, y: shooter.y },
        subsystem.rangePx,
        validTargets
      );
      if (!target) continue;

      shooter.targetId = target.id;
      shooter.aimAngleRad = Math.atan2(
        target.y - shooter.y,
        target.x - shooter.x
      );
      runtime.turretDroneFireCursor.set(
        subsystem.slotId,
        (idx + 1) % totalEntities
      );

      this.entitySequence += 1;
      const hitKey = `meca-turret-hit-${runtime.sessionId}-${subsystem.slotId}-${this.entitySequence}`;
      emitCombatEvent({
        kind: 'MECA_TURRET_BEAM',
        sessionId: runtime.sessionId,
        x: Math.round(shooter.x),
        y: Math.round(shooter.y),
        targetX: Math.round(target.x),
        targetY: Math.round(target.y),
        angleRad: shooter.aimAngleRad,
        colorHex: shooter.colorHex,
        mecaComponentId: subsystem.componentId,
      });

      return {
        hitKey,
        ownerSessionId: runtime.sessionId,
        sourceKind: 'AUTO_TURRET',
        slotId: subsystem.slotId,
        componentId: subsystem.componentId,
        targetId: target.id,
        targetKind: target.kind,
        damage: subsystem.baseDamagePerHit,
        impactPosition: { x: target.x, y: target.y },
        hitAngleRad: shooter.aimAngleRad,
        colorHex: shooter.colorHex,
      };
    }

    return null;
  }

  private tryLaunchHomingMissileSubsystem(
    runtime: ServerPlayerMecaRuntime,
    subsystem: MecaResolvedSubsystemEntry,
    playerPos: Vector2D,
    hullRotationRad: number,
    validTargets: readonly ServerMecaTargetCandidate[],
    roomRemainingCapacity: number
  ): number {
    const activeForSlot = runtime.missiles.filter(
      (m) => m.slotId === subsystem.slotId
    ).length;
    const slotCapacity = Math.max(
      0,
      subsystem.maxActiveEntities - activeForSlot
    );
    const availableCapacity = Math.min(slotCapacity, roomRemainingCapacity);
    if (availableCapacity <= 0) return 0;

    const primaryTarget = this.selectPriorityTargetInRange(
      playerPos,
      subsystem.rangePx,
      validTargets
    );
    if (!primaryTarget) return 0;

    const launchCount = Math.min(subsystem.hitsPerActivation, availableCapacity);
    const slotMount = runtime.profile.geometry.slotMounts.find(
      (m) => m.slotId === subsystem.slotId
    );
    const cosH = Math.cos(hullRotationRad);
    const sinH = Math.sin(hullRotationRad);
    const baseOriginX = slotMount
      ? playerPos.x + slotMount.offsetX * cosH - slotMount.offsetY * sinH
      : playerPos.x;
    const baseOriginY = slotMount
      ? playerPos.y + slotMount.offsetX * sinH + slotMount.offsetY * cosH
      : playerPos.y;

    const baseAngle = Math.atan2(
      primaryTarget.y - baseOriginY,
      primaryTarget.x - baseOriginX
    );
    const colorHex =
      subsystem.componentId === 'comp-missile-tactical-salvo'
        ? '#f87171'
        : '#fb923c';

    const inRangeTargets = this.getTargetsInRangeSorted(
      playerPos,
      subsystem.rangePx,
      validTargets
    );

    for (let i = 0; i < launchCount; i += 1) {
      this.entitySequence += 1;
      const fanSpread = launchCount > 1 ? (i / (launchCount - 1) - 0.5) * 0.72 : 0;
      const launchAngle = baseAngle + fanSpread;
      const assignedTarget =
        inRangeTargets[i % Math.max(1, inRangeTargets.length)] ?? primaryTarget;

      runtime.missiles.push({
        entityId: `meca-msl-${runtime.sessionId.slice(0, 6)}-${subsystem.slotId}-${this.entitySequence}`,
        ownerSessionId: runtime.sessionId,
        slotId: subsystem.slotId,
        componentId: subsystem.componentId,
        x: baseOriginX + Math.cos(launchAngle) * 8,
        y: baseOriginY + Math.sin(launchAngle) * 8,
        vx: Math.cos(launchAngle) * MISSILE_DEFAULT_SPEED_PX_PER_SEC,
        vy: Math.sin(launchAngle) * MISSILE_DEFAULT_SPEED_PX_PER_SEC,
        angleRad: launchAngle,
        speedPxPerSec: MISSILE_DEFAULT_SPEED_PX_PER_SEC,
        turnRateRadPerSec: MISSILE_DEFAULT_TURN_RATE_RAD_PER_SEC,
        radiusPx: MISSILE_DEFAULT_RADIUS_PX,
        damage: subsystem.baseDamagePerHit,
        remainingLifetimeMs: MISSILE_DEFAULT_LIFETIME_MS,
        targetId: assignedTarget.id,
        colorHex,
      });
    }

    return launchCount;
  }

  private stepActiveHomingMissiles(
    runtime: ServerPlayerMecaRuntime,
    deltaMs: number,
    validTargets: readonly ServerMecaTargetCandidate[],
    emitCombatEvent: (event: OnlineCombatEventInput) => void
  ): ServerMecaSubsystemDamageHit[] {
    if (runtime.missiles.length === 0) return [];

    const dtSec = deltaMs / 1000;
    const targetById = new Map<string, ServerMecaTargetCandidate>();
    for (const t of validTargets) {
      targetById.set(t.id, t);
    }

    const hits: ServerMecaSubsystemDamageHit[] = [];
    const survivors: ServerMecaMissileRuntime[] = [];

    for (const m of runtime.missiles) {
      m.remainingLifetimeMs -= deltaMs;
      if (m.remainingLifetimeMs <= 0) continue;

      let target = m.targetId ? targetById.get(m.targetId) ?? null : null;
      if (!target && validTargets.length > 0) {
        target = this.selectPriorityTargetInRange(
          { x: m.x, y: m.y },
          580,
          validTargets
        );
        m.targetId = target ? target.id : null;
      }

      if (target) {
        const desiredAngle = Math.atan2(target.y - m.y, target.x - m.x);
        const angleDiff = normalizeAngleDelta(desiredAngle, m.angleRad);
        const maxTurn = m.turnRateRadPerSec * dtSec;
        const turnStep = Math.max(-maxTurn, Math.min(maxTurn, angleDiff));
        m.angleRad += turnStep;
      }

      m.vx = Math.cos(m.angleRad) * m.speedPxPerSec;
      m.vy = Math.sin(m.angleRad) * m.speedPxPerSec;
      m.x += m.vx * dtSec;
      m.y += m.vy * dtSec;

      if (
        m.x < 0 ||
        m.y < 0 ||
        m.x > ARENA_CONFIG.worldWidth ||
        m.y > ARENA_CONFIG.worldHeight ||
        isPointInsideSafeZone(m.x, m.y)
      ) {
        continue;
      }

      let impacted: ServerMecaTargetCandidate | null = null;
      for (const candidate of validTargets) {
        if (
          checkCircleCollision(
            m.x,
            m.y,
            m.radiusPx,
            candidate.x,
            candidate.y,
            candidate.radius
          )
        ) {
          impacted = candidate;
          break;
        }
      }

      if (impacted) {
        hits.push({
          hitKey: `meca-missile-hit-${m.entityId}`,
          ownerSessionId: runtime.sessionId,
          sourceKind: 'HOMING_MISSILE',
          slotId: m.slotId,
          componentId: m.componentId,
          targetId: impacted.id,
          targetKind: impacted.kind,
          damage: m.damage,
          impactPosition: { x: m.x, y: m.y },
          hitAngleRad: m.angleRad,
          colorHex: m.colorHex,
        });
        emitCombatEvent({
          kind: 'MECA_MISSILE_IMPACT',
          sessionId: runtime.sessionId,
          x: Math.round(m.x),
          y: Math.round(m.y),
          amount: m.damage,
          colorHex: m.colorHex,
          mecaComponentId: m.componentId,
        });
        continue;
      }

      survivors.push(m);
    }

    runtime.missiles = survivors;
    return hits;
  }

  private tryTriggerElectricArcSubsystem(
    runtime: ServerPlayerMecaRuntime,
    subsystem: MecaResolvedSubsystemEntry,
    playerPos: Vector2D,
    validTargets: readonly ServerMecaTargetCandidate[],
    emitCombatEvent: (event: OnlineCombatEventInput) => void
  ): ServerMecaSubsystemDamageHit[] {
    const maxTargets = Math.max(1, subsystem.hitsPerActivation);
    const firstTarget = this.selectPriorityTargetInRange(
      playerPos,
      subsystem.rangePx,
      validTargets
    );
    if (!firstTarget) return [];

    const chosen: ServerMecaTargetCandidate[] = [firstTarget];
    const visitedIds = new Set<string>([firstTarget.id]);
    const chainHopRangePx = Math.max(150, Math.round(subsystem.rangePx * 0.72));

    while (chosen.length < maxTargets) {
      const anchor = chosen[chosen.length - 1];
      let nextCandidate: ServerMecaTargetCandidate | null = null;
      let bestDistSq = chainHopRangePx * chainHopRangePx;

      for (const candidate of validTargets) {
        if (visitedIds.has(candidate.id)) continue;
        const dx = candidate.x - anchor.x;
        const dy = candidate.y - anchor.y;
        const distSq = dx * dx + dy * dy;
        if (distSq <= bestDistSq) {
          bestDistSq = distSq;
          nextCandidate = candidate;
        }
      }

      if (!nextCandidate) break;
      visitedIds.add(nextCandidate.id);
      chosen.push(nextCandidate);
    }

    this.entitySequence += 1;
    const arcBatchId = this.entitySequence;
    const colorHex =
      subsystem.componentId === 'comp-electric-chain-capacitor'
        ? '#a5b4fc'
        : '#22d3ee';

    const arcPointsFlat: number[] = [
      Math.round(playerPos.x),
      Math.round(playerPos.y),
    ];
    const hits: ServerMecaSubsystemDamageHit[] = [];
    let prevPoint: Vector2D = { x: playerPos.x, y: playerPos.y };

    for (let i = 0; i < chosen.length; i += 1) {
      const target = chosen[i];
      arcPointsFlat.push(Math.round(target.x), Math.round(target.y));
      hits.push({
        hitKey: `meca-arc-${runtime.sessionId}-${subsystem.slotId}-${arcBatchId}-${i}`,
        ownerSessionId: runtime.sessionId,
        sourceKind: 'ELECTRIC_ARC',
        slotId: subsystem.slotId,
        componentId: subsystem.componentId,
        targetId: target.id,
        targetKind: target.kind,
        damage: subsystem.baseDamagePerHit,
        impactPosition: { x: target.x, y: target.y },
        hitAngleRad: Math.atan2(target.y - prevPoint.y, target.x - prevPoint.x),
        colorHex,
      });
      prevPoint = { x: target.x, y: target.y };
    }

    emitCombatEvent({
      kind: 'MECA_ELECTRIC_ARC',
      sessionId: runtime.sessionId,
      x: Math.round(playerPos.x),
      y: Math.round(playerPos.y),
      arcPointsFlat,
      colorHex,
      mecaComponentId: subsystem.componentId,
    });

    return hits;
  }

  private recordUniqueHitKey(hitKey: string): boolean {
    if (this.appliedHitKeys.has(hitKey)) {
      return false;
    }
    this.appliedHitKeys.add(hitKey);
    this.appliedHitKeysQueue.push(hitKey);
    while (this.appliedHitKeysQueue.length > MAX_APPLIED_HIT_KEYS) {
      const oldest = this.appliedHitKeysQueue.shift();
      if (oldest) {
        this.appliedHitKeys.delete(oldest);
      }
    }
    return true;
  }

  private getTargetsInRangeSorted(
    origin: Vector2D,
    rangePx: number,
    validTargets: readonly ServerMecaTargetCandidate[]
  ): ServerMecaTargetCandidate[] {
    const hits: {
      target: ServerMecaTargetCandidate;
      priority: number;
      distSq: number;
    }[] = [];
    for (const target of validTargets) {
      const dx = target.x - origin.x;
      const dy = target.y - origin.y;
      const maxReach = rangePx + target.radius;
      const distSq = dx * dx + dy * dy;
      if (distSq <= maxReach * maxReach) {
        const priority =
          target.kind === 'BOSS'
            ? 0
            : target.kind === 'ENEMY'
              ? 1
              : target.kind === 'POLYGON'
                ? 2
                : 3;
        hits.push({ target, priority, distSq });
      }
    }
    hits.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      if (a.distSq !== b.distSq) return a.distSq - b.distSq;
      return a.target.id.localeCompare(b.target.id);
    });
    return hits.map((h) => h.target);
  }

  private selectPriorityTargetInRange(
    origin: Vector2D,
    rangePx: number,
    validTargets: readonly ServerMecaTargetCandidate[]
  ): ServerMecaTargetCandidate | null {
    const sorted = this.getTargetsInRangeSorted(origin, rangePx, validTargets);
    return sorted.length > 0 ? sorted[0] : null;
  }
}
