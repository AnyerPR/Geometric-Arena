/**
 * ESQUEMAS, INVENTARIOS Y VALIDADORES ESTRICTOS DE EQUIPAMIENTO PARA LOS DOS LOBBIES 1 VS 1
 *
 * Aislamiento total:
 *  - Sección A: Space PVP 1 vs 1 (`SpacePvpPrep*`) — solo chasis/nave PVP, skins, estelas láser,
 *    emblemas y títulos espaciales.
 *  - Sección B: Arena Medieval 1 vs 1 (`MedievalPrep*`) — solo armas medievales desbloqueadas,
 *    maestría real de arma, habilidades Normal/Fuerte/Especial y color de gladiador.
 *
 * Nunca se mezclan configuraciones ni se aceptan estadísticas enviadas por el cliente.
 */

import {
  DEFAULT_BADGE_ID,
  DEFAULT_SKIN_ID,
  DEFAULT_TITLE_ID,
  DEFAULT_TRAIL_ID,
  getCosmeticShopItem,
  resolveValidatedLoadoutBonuses,
} from '../config/CosmeticsAndRankingConfig';
import {
  INITIAL_PVP_UPGRADE_TIERS,
  computePvpShipDerivedStats,
  type PvpTankId,
} from '../config/PvpConfig';
import {
  DEFAULT_MEDIEVAL_WEAPON_ID,
  MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
  MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
  computeGladiatorDerivedStats,
  isValidGladiatorColorId,
  isValidMedievalWeaponId,
  type GladiatorAttributeAllocation,
  type GladiatorColorId,
  type MedievalAttackKind,
  type MedievalWeaponId,
} from '../config/MedievalArenaConfig';
import type {
  PrepLobbyFinalizeReason,
  PrepLobbyLifecycleStatus,
  PrepLobbyValidationOutcome,
} from './CompetitivePrepLobby';

// ============================================================================
// SECCIÓN A — SPACE PVP 1 VS 1 (NAVES, SKINS, ESTELAS Y COSMÉTICOS COMPATIBLES)
// ============================================================================

export interface SpacePvpPrepInventory {
  /** Chasis permitidos al inicio del duelo 1v1 según reglas oficiales (STANDARD). */
  readonly allowedStartingTankIds: readonly PvpTankId[];
  readonly unlockedSkinIds: readonly string[];
  readonly unlockedTrailIds: readonly string[];
  readonly unlockedBadgeIds: readonly string[];
  readonly unlockedTitleIds: readonly string[];
}

export interface SpacePvpPrepLoadout {
  readonly tankId: PvpTankId;
  readonly skinId: string;
  readonly trailId: string;
  readonly badgeId: string;
  readonly titleId: string;
}

export interface SpacePvpPrepUpdateMessage {
  readonly tankId?: string;
  readonly skinId?: string;
  readonly trailId?: string;
  readonly badgeId?: string;
  readonly titleId?: string;
}

export interface SpacePvpPrepReadyMessage {
  readonly ready: boolean;
}

export interface SpacePvpPrepComputedStats {
  readonly maxHp: number;
  readonly maxShield: number;
  readonly maxSpeed: number;
  readonly damageMultiplier: number;
  readonly fireRateMultiplier: number;
  readonly projectileSpeedMultiplier: number;
  readonly laserMeleeDamage: number;
  readonly parryWindowMs: number;
  readonly abilityName: string;
  readonly abilityShortLabel: string;
}

export interface SpacePvpPrepPlayerSlot {
  readonly sessionId: string;
  readonly accountId: string;
  readonly isAuthenticated: boolean;
  readonly name: string;
  readonly slotIndex: 0 | 1;
  readonly connected: boolean;
  readonly ready: boolean;
  readonly loadout: SpacePvpPrepLoadout;
  readonly stats: SpacePvpPrepComputedStats;
}

export interface SpacePvpPrepLobbySnapshot {
  readonly status: PrepLobbyLifecycleStatus;
  readonly durationMs: number;
  readonly remainingMs: number;
  readonly revision: number;
  readonly lockedReason?: PrepLobbyFinalizeReason;
  readonly notice?: string;
  readonly noticeTone?: 'INFO' | 'WARNING' | 'ERROR';
  readonly players: readonly SpacePvpPrepPlayerSlot[];
  /** Inventario autoritativo exclusivo del jugador receptor del mensaje. */
  readonly localInventory?: SpacePvpPrepInventory;
}

export function buildDefaultSpacePvpInventory(raw?: {
  readonly unlockedSkinIds?: readonly string[];
  readonly unlockedTrailIds?: readonly string[];
  readonly unlockedBadgeIds?: readonly string[];
  readonly unlockedTitleIds?: readonly string[];
}): SpacePvpPrepInventory {
  const skins = new Set<string>([DEFAULT_SKIN_ID]);
  const trails = new Set<string>([DEFAULT_TRAIL_ID]);
  const badges = new Set<string>([DEFAULT_BADGE_ID]);
  const titles = new Set<string>([DEFAULT_TITLE_ID]);

  if (Array.isArray(raw?.unlockedSkinIds)) {
    for (const id of raw.unlockedSkinIds) {
      const item = getCosmeticShopItem(id);
      if (item && item.category === 'SKIN') skins.add(item.id);
    }
  }
  if (Array.isArray(raw?.unlockedTrailIds)) {
    for (const id of raw.unlockedTrailIds) {
      const item = getCosmeticShopItem(id);
      if (item && item.category === 'TRAIL') trails.add(item.id);
    }
  }
  if (Array.isArray(raw?.unlockedBadgeIds)) {
    for (const id of raw.unlockedBadgeIds) {
      const item = getCosmeticShopItem(id);
      if (item && item.category === 'BADGE') badges.add(item.id);
    }
  }
  if (Array.isArray(raw?.unlockedTitleIds)) {
    for (const id of raw.unlockedTitleIds) {
      const item = getCosmeticShopItem(id);
      if (item && item.category === 'TITLE') titles.add(item.id);
    }
  }

  return {
    // Regla oficial Space PVP: todos inician con Interceptor Mk.I (STANDARD);
    // Vanguard/Striker/Aegis se compran en combate con créditos temporales.
    allowedStartingTankIds: ['STANDARD'],
    unlockedSkinIds: Array.from(skins),
    unlockedTrailIds: Array.from(trails),
    unlockedBadgeIds: Array.from(badges),
    unlockedTitleIds: Array.from(titles),
  };
}

export function computeSpacePvpPrepStats(
  loadout: SpacePvpPrepLoadout,
  inventory: SpacePvpPrepInventory
): SpacePvpPrepComputedStats {
  const bonuses = resolveValidatedLoadoutBonuses({
    skinId: loadout.skinId,
    trailId: loadout.trailId,
    unlockedSkinIds: inventory.unlockedSkinIds,
    unlockedLaserTrailIds: inventory.unlockedTrailIds,
  });
  const base = computePvpShipDerivedStats(loadout.tankId, INITIAL_PVP_UPGRADE_TIERS);
  const fireRateMult =
    Math.round((1 / Math.max(0.25, base.fireCooldownMultiplier)) * bonuses.fireRateMultiplier * 100) /
    100;

  return {
    maxHp: Math.round(base.maxHp + bonuses.bonusMaxHp),
    maxShield: Math.round(base.maxShield + bonuses.bonusShield),
    maxSpeed: Math.round(base.movement.maxSpeed * bonuses.speedMultiplier),
    damageMultiplier:
      Math.round(base.damageMultiplier * bonuses.damageMultiplier * 1000) / 1000,
    fireRateMultiplier: fireRateMult,
    projectileSpeedMultiplier: bonuses.projectileSpeedMultiplier,
    laserMeleeDamage: base.laserMeleeDamage,
    parryWindowMs: base.parryWindowMs,
    abilityName: base.abilitySpec.name,
    abilityShortLabel: base.abilitySpec.shortLabel,
  };
}

export function validateSpacePvpPrepLoadout(
  patch: SpacePvpPrepUpdateMessage | null | undefined,
  inventory: SpacePvpPrepInventory,
  current: SpacePvpPrepLoadout,
  fallback: SpacePvpPrepLoadout
): PrepLobbyValidationOutcome<SpacePvpPrepLoadout> {
  const safePatch =
    patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
  const rejectedFields: string[] = [];

  // 1. Chasis / Nave inicial (respetando estrictamente las reglas PVP)
  let tankId: PvpTankId = current.tankId;
  if (safePatch.tankId !== undefined) {
    if (
      typeof safePatch.tankId === 'string' &&
      (inventory.allowedStartingTankIds as readonly string[]).includes(
        safePatch.tankId
      )
    ) {
      tankId = safePatch.tankId as PvpTankId;
    } else {
      rejectedFields.push('tankId');
      tankId = (inventory.allowedStartingTankIds as readonly string[]).includes(
        current.tankId
      )
        ? current.tankId
        : fallback.tankId;
    }
  }
  if (!(inventory.allowedStartingTankIds as readonly string[]).includes(tankId)) {
    tankId = 'STANDARD';
  }

  // 2. Skin desbloqueada
  let skinId = current.skinId;
  if (safePatch.skinId !== undefined) {
    const item = getCosmeticShopItem(
      typeof safePatch.skinId === 'string' ? safePatch.skinId : ''
    );
    if (
      item &&
      item.category === 'SKIN' &&
      inventory.unlockedSkinIds.includes(item.id)
    ) {
      skinId = item.id;
    } else {
      rejectedFields.push('skinId');
      skinId = inventory.unlockedSkinIds.includes(current.skinId)
        ? current.skinId
        : fallback.skinId;
    }
  }
  if (!inventory.unlockedSkinIds.includes(skinId)) {
    skinId = DEFAULT_SKIN_ID;
  }

  // 3. Estela láser desbloqueada
  let trailId = current.trailId;
  if (safePatch.trailId !== undefined) {
    const item = getCosmeticShopItem(
      typeof safePatch.trailId === 'string' ? safePatch.trailId : ''
    );
    if (
      item &&
      item.category === 'TRAIL' &&
      inventory.unlockedTrailIds.includes(item.id)
    ) {
      trailId = item.id;
    } else {
      rejectedFields.push('trailId');
      trailId = inventory.unlockedTrailIds.includes(current.trailId)
        ? current.trailId
        : fallback.trailId;
    }
  }
  if (!inventory.unlockedTrailIds.includes(trailId)) {
    trailId = DEFAULT_TRAIL_ID;
  }

  // 4. Emblema / Avatar compatible desbloqueado
  let badgeId = current.badgeId;
  if (safePatch.badgeId !== undefined) {
    const item = getCosmeticShopItem(
      typeof safePatch.badgeId === 'string' ? safePatch.badgeId : ''
    );
    if (
      item &&
      item.category === 'BADGE' &&
      inventory.unlockedBadgeIds.includes(item.id)
    ) {
      badgeId = item.id;
    } else {
      rejectedFields.push('badgeId');
      badgeId = inventory.unlockedBadgeIds.includes(current.badgeId)
        ? current.badgeId
        : fallback.badgeId;
    }
  }
  if (!inventory.unlockedBadgeIds.includes(badgeId)) {
    badgeId = DEFAULT_BADGE_ID;
  }

  // 5. Título de piloto desbloqueado
  let titleId = current.titleId;
  if (safePatch.titleId !== undefined) {
    const item = getCosmeticShopItem(
      typeof safePatch.titleId === 'string' ? safePatch.titleId : ''
    );
    if (
      item &&
      item.category === 'TITLE' &&
      inventory.unlockedTitleIds.includes(item.id)
    ) {
      titleId = item.id;
    } else {
      rejectedFields.push('titleId');
      titleId = inventory.unlockedTitleIds.includes(current.titleId)
        ? current.titleId
        : fallback.titleId;
    }
  }
  if (!inventory.unlockedTitleIds.includes(titleId)) {
    titleId = DEFAULT_TITLE_ID;
  }

  const nextLoadout: SpacePvpPrepLoadout = {
    tankId,
    skinId,
    trailId,
    badgeId,
    titleId,
  };

  if (rejectedFields.length > 0) {
    const notice = rejectedFields.includes('tankId')
      ? 'Chasis restringido en inicio de duelo: los tanques tácticos se adquieren durante la partida.'
      : 'Uno o más elementos seleccionados no están desbloqueados en tu cuenta.';
    return {
      ok: false,
      loadout: nextLoadout,
      rejectedFields,
      notice,
    };
  }

  return {
    ok: true,
    loadout: nextLoadout,
    rejectedFields: [],
  };
}

// ============================================================================
// SECCIÓN B — ARENA MEDIEVAL 1 VS 1 (ARMAS, HABILIDADES Y EQUIPAMIENTO MEDIEVAL)
// ============================================================================

export interface MedievalPrepInventory {
  readonly gladiatorLevel: number;
  readonly attributes: GladiatorAttributeAllocation;
  readonly ownedWeaponIds: readonly MedievalWeaponId[];
  /** Maestría autoritativa por arma (Nv. 1..25) leída del servidor. */
  readonly weaponLevels: Readonly<Record<MedievalWeaponId, number>>;
}

export interface MedievalPrepLoadout {
  readonly weaponId: MedievalWeaponId;
  readonly weaponLevel: number;
  readonly colorId: GladiatorColorId;
  readonly enableHeavyAttack: boolean;
  readonly enableSpecialSkill: boolean;
  /** Habilidad actualmente destacada/previsualizada en el lobby (solo visual). */
  readonly focusAbility: MedievalAttackKind;
}

export interface MedievalPrepUpdateMessage {
  readonly weaponId?: string;
  readonly colorId?: string;
  readonly enableHeavyAttack?: boolean;
  readonly enableSpecialSkill?: boolean;
  readonly focusAbility?: string;
}

export interface MedievalPrepReadyMessage {
  readonly ready: boolean;
}

export interface MedievalPrepComputedStats {
  readonly gladiatorLevel: number;
  readonly maxHp: number;
  readonly damagePerHit: number;
  readonly defenseReductionPct: number;
  readonly attacksPerSecond: number;
  readonly reachPx: number;
  readonly moveSpeedPxPerSec: number;
  readonly guardDamage: number;
  readonly specialCooldownMs: number;
  readonly unlockedHeavyAttack: boolean;
  readonly unlockedSpecialSkill: boolean;
}

export interface MedievalPrepPlayerSlot {
  readonly sessionId: string;
  readonly accountId: string;
  readonly isAuthenticated: boolean;
  readonly name: string;
  readonly slotIndex: 0 | 1;
  readonly connected: boolean;
  readonly ready: boolean;
  readonly loadout: MedievalPrepLoadout;
  readonly stats: MedievalPrepComputedStats;
}

export interface MedievalPrepLobbySnapshot {
  readonly status: PrepLobbyLifecycleStatus;
  readonly durationMs: number;
  readonly remainingMs: number;
  readonly revision: number;
  readonly lockedReason?: PrepLobbyFinalizeReason;
  readonly notice?: string;
  readonly noticeTone?: 'INFO' | 'WARNING' | 'ERROR';
  readonly players: readonly MedievalPrepPlayerSlot[];
  /** Inventario autoritativo exclusivo del gladiador receptor del mensaje. */
  readonly localInventory?: MedievalPrepInventory;
}

function isValidMedievalAttackKind(raw: unknown): raw is MedievalAttackKind {
  return raw === 'NORMAL' || raw === 'HEAVY' || raw === 'SPECIAL';
}

export function computeMedievalPrepStats(
  loadout: MedievalPrepLoadout,
  inventory: MedievalPrepInventory
): MedievalPrepComputedStats {
  const safeLevel = Math.max(
    1,
    Math.min(25, Math.floor(inventory.weaponLevels[loadout.weaponId] ?? 1))
  );
  const derived = computeGladiatorDerivedStats(
    inventory.attributes,
    loadout.weaponId,
    safeLevel
  );
  return {
    gladiatorLevel: inventory.gladiatorLevel,
    maxHp: derived.maxHp,
    damagePerHit: derived.damagePerHit,
    defenseReductionPct: Math.round(derived.defenseReduction * 100),
    attacksPerSecond: derived.attacksPerSecond,
    reachPx: derived.reachPx,
    moveSpeedPxPerSec: derived.moveSpeedPxPerSec,
    guardDamage: derived.guardDamage,
    specialCooldownMs: derived.specialCooldownMs,
    unlockedHeavyAttack: safeLevel >= MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
    unlockedSpecialSkill: safeLevel >= MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
  };
}

export function validateMedievalPrepLoadout(
  patch: MedievalPrepUpdateMessage | null | undefined,
  inventory: MedievalPrepInventory,
  current: MedievalPrepLoadout,
  fallback: MedievalPrepLoadout
): PrepLobbyValidationOutcome<MedievalPrepLoadout> {
  const safePatch =
    patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
  const rejectedFields: string[] = [];

  // 1. Arma medieval (estrictamente perteneciente al inventario del gladiador)
  let weaponId: MedievalWeaponId = current.weaponId;
  let weaponChanged = false;
  if (safePatch.weaponId !== undefined) {
    if (
      isValidMedievalWeaponId(safePatch.weaponId) &&
      inventory.ownedWeaponIds.includes(safePatch.weaponId)
    ) {
      weaponChanged = safePatch.weaponId !== current.weaponId;
      weaponId = safePatch.weaponId;
    } else {
      rejectedFields.push('weaponId');
      weaponId = inventory.ownedWeaponIds.includes(current.weaponId)
        ? current.weaponId
        : fallback.weaponId;
    }
  }
  if (!inventory.ownedWeaponIds.includes(weaponId)) {
    weaponId = DEFAULT_MEDIEVAL_WEAPON_ID;
  }

  // El nivel del arma siempre viene del servidor, jamás del cliente
  const weaponLevel = Math.max(
    1,
    Math.min(25, Math.floor(inventory.weaponLevels[weaponId] ?? 1))
  );
  const canHeavy = weaponLevel >= MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL;
  const canSpecial = weaponLevel >= MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL;

  // 2. Color de gladiador permitido
  let colorId: GladiatorColorId = current.colorId;
  if (safePatch.colorId !== undefined) {
    if (isValidGladiatorColorId(safePatch.colorId)) {
      colorId = safePatch.colorId;
    } else {
      rejectedFields.push('colorId');
      colorId = fallback.colorId;
    }
  }

  // 3. Habilidades (Ataque Fuerte Nv.5 y Habilidad Especial Nv.12)
  // Al cambiar de arma sin especificar toggles explícitos, habilitar automáticamente
  // lo que realmente esté desbloqueado para la nueva arma.
  let enableHeavyAttack = weaponChanged
    ? canHeavy
    : current.enableHeavyAttack && canHeavy;
  if (safePatch.enableHeavyAttack !== undefined) {
    if (typeof safePatch.enableHeavyAttack === 'boolean') {
      if (safePatch.enableHeavyAttack && !canHeavy) {
        rejectedFields.push('enableHeavyAttack');
        enableHeavyAttack = false;
      } else {
        enableHeavyAttack = safePatch.enableHeavyAttack;
      }
    } else {
      rejectedFields.push('enableHeavyAttack');
    }
  }

  let enableSpecialSkill = weaponChanged
    ? canSpecial
    : current.enableSpecialSkill && canSpecial;
  if (safePatch.enableSpecialSkill !== undefined) {
    if (typeof safePatch.enableSpecialSkill === 'boolean') {
      if (safePatch.enableSpecialSkill && !canSpecial) {
        rejectedFields.push('enableSpecialSkill');
        enableSpecialSkill = false;
      } else {
        enableSpecialSkill = safePatch.enableSpecialSkill;
      }
    } else {
      rejectedFields.push('enableSpecialSkill');
    }
  }

  // 4. Habilidad enfocada para previsualización
  let focusAbility: MedievalAttackKind = current.focusAbility;
  if (safePatch.focusAbility !== undefined) {
    if (isValidMedievalAttackKind(safePatch.focusAbility)) {
      focusAbility = safePatch.focusAbility;
    } else {
      rejectedFields.push('focusAbility');
      focusAbility = 'NORMAL';
    }
  }

  const nextLoadout: MedievalPrepLoadout = {
    weaponId,
    weaponLevel,
    colorId,
    enableHeavyAttack,
    enableSpecialSkill,
    focusAbility,
  };

  if (rejectedFields.length > 0) {
    let notice = 'Selección rechazada por validación del servidor.';
    if (rejectedFields.includes('weaponId')) {
      notice = 'Esa arma no está desbloqueada en tu armería medieval.';
    } else if (rejectedFields.includes('enableHeavyAttack')) {
      notice = `El Ataque Fuerte requiere maestría Nv.${MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL} en esta arma.`;
    } else if (rejectedFields.includes('enableSpecialSkill')) {
      notice = `La Habilidad Especial requiere maestría Nv.${MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL} en esta arma.`;
    }
    return {
      ok: false,
      loadout: nextLoadout,
      rejectedFields,
      notice,
    };
  }

  return {
    ok: true,
    loadout: nextLoadout,
    rejectedFields: [],
  };
}
