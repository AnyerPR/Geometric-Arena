export type TacticalLauncherKind = 'STUN_GRENADE' | 'STUN_MINE';

export interface ShipMeleeConfigSpec {
  readonly id: 'SHIP_LASER_MELEE';
  readonly displayName: string;
  readonly shortLabel: string;
  readonly rangePx: number;
  readonly arcHalfAngleRad: number;
  readonly damage: number;
  readonly polygonDamageMultiplier: number;
  readonly bossDamageMultiplier: number;
  readonly cooldownMs: number;
  readonly recoveryMs: number;
  readonly knockbackSpeedPxPerSec: number;
  readonly hitRadiusPaddingPx: number;
  readonly vfxDurationMs: number;
  readonly colorHex: string;
  readonly colorNumber: number;
  /** Ventana exacta (ms) desde la activación del láser para devolver ataques enemigos si se taimea bien. */
  readonly deflectWindowMs: number;
  /** Alcance frontal efectivo para devolver proyectiles enemigos con el láser. */
  readonly deflectRangePx: number;
  /** Semi-ángulo frontal del arco de desvío láser. */
  readonly deflectArcHalfAngleRad: number;
  /** Multiplicador de velocidad al devolver un ataque enemigo. */
  readonly deflectSpeedMultiplier: number;
  /** Multiplicador de daño al devolver un ataque enemigo. */
  readonly deflectDamageMultiplier: number;
}

export interface TacticalLauncherSpec {
  readonly id: TacticalLauncherKind;
  readonly displayName: string;
  readonly shortLabel: string;
  readonly category: 'CONTROL';
  readonly directDamage: number;
  readonly blastRadiusPx: number;
  readonly triggerRadiusPx: number;
  readonly throwSpeedPxPerSec: number;
  readonly maxThrowRangePx: number;
  readonly fuseMs: number;
  readonly armDelayMs: number;
  readonly lifetimeMs: number;
  readonly stunDurationMs: number;
  readonly slowDurationMs: number;
  readonly slowSpeedMultiplier: number;
  readonly maxCharges: number;
  readonly rechargeMs: number;
  readonly fireCooldownMs: number;
  readonly maxActivePerPlayer: number;
  readonly colorHex: string;
  readonly colorNumber: number;
}

export const SHIP_MELEE_CONFIG: ShipMeleeConfigSpec = {
  id: 'SHIP_LASER_MELEE',
  displayName: 'Corte Láser',
  shortLabel: 'Láser',
  rangePx: 148,
  arcHalfAngleRad: Math.PI * 0.44,
  damage: 28,
  polygonDamageMultiplier: 1.35,
  bossDamageMultiplier: 0.9,
  cooldownMs: 420,
  recoveryMs: 220,
  knockbackSpeedPxPerSec: 290,
  hitRadiusPaddingPx: 20,
  vfxDurationMs: 240,
  colorHex: '#22d3ee',
  colorNumber: 0x22d3ee,
  deflectWindowMs: 165,
  deflectRangePx: 142,
  deflectArcHalfAngleRad: Math.PI * 0.42,
  deflectSpeedMultiplier: 1.35,
  deflectDamageMultiplier: 1.45,
};

/**
 * Evalúa si un proyectil enemigo entrante se encuentra en la zona y dirección válidas
 * para ser devuelto por el corte láser cuando el jugador taimea correctamente la ventana activa.
 */
export function canLaserDeflectIncomingProjectile(params: {
  readonly playerX: number;
  readonly playerY: number;
  readonly aimAngleRad: number;
  readonly shipRadius: number;
  readonly projX: number;
  readonly projY: number;
  readonly projVx: number;
  readonly projVy: number;
  readonly projRadius: number;
}): boolean {
  const dx = params.projX - params.playerX;
  const dy = params.projY - params.playerY;
  const dist = Math.hypot(dx, dy);
  const maxReach = SHIP_MELEE_CONFIG.deflectRangePx + params.projRadius;
  if (!Number.isFinite(dist) || dist > maxReach) {
    return false;
  }

  // Verificar orientación frontal (salvo impacto a quemarropa inminente)
  if (dist > params.shipRadius + params.projRadius + 20) {
    const angleToProj = Math.atan2(dy, dx);
    let diff = angleToProj - params.aimAngleRad;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    if (Math.abs(diff) > SHIP_MELEE_CONFIG.deflectArcHalfAngleRad) {
      return false;
    }
  }

  // Verificar que el proyectil se aproxima hacia la nave (no alejándose tras pasarla)
  const projSpeed = Math.hypot(params.projVx, params.projVy);
  if (projSpeed > 1 && dist > 1) {
    // Vector desde el proyectil hacia el jugador: (-dx/dist, -dy/dist)
    const approachDot =
      (params.projVx * -dx + params.projVy * -dy) / (projSpeed * dist);
    if (approachDot < -0.15) {
      return false;
    }
  }

  return true;
}

export const TACTICAL_LAUNCHERS_CATALOG: Readonly<
  Record<TacticalLauncherKind, TacticalLauncherSpec>
> = {
  STUN_GRENADE: {
    id: 'STUN_GRENADE',
    displayName: 'Granada Aturdidora',
    shortLabel: 'Granada',
    category: 'CONTROL',
    directDamage: 8,
    blastRadiusPx: 168,
    triggerRadiusPx: 34,
    throwSpeedPxPerSec: 650,
    maxThrowRangePx: 420,
    fuseMs: 650,
    armDelayMs: 0,
    lifetimeMs: 700,
    stunDurationMs: 2400,
    slowDurationMs: 3600,
    slowSpeedMultiplier: 0.45,
    maxCharges: 2,
    rechargeMs: 7500,
    fireCooldownMs: 900,
    maxActivePerPlayer: 4,
    colorHex: '#38bdf8',
    colorNumber: 0x38bdf8,
  },
  STUN_MINE: {
    id: 'STUN_MINE',
    displayName: 'Mina Aturdidora',
    shortLabel: 'Mina',
    category: 'CONTROL',
    directDamage: 10,
    blastRadiusPx: 176,
    triggerRadiusPx: 94,
    throwSpeedPxPerSec: 0,
    maxThrowRangePx: 68,
    fuseMs: 0,
    armDelayMs: 600,
    lifetimeMs: 22000,
    stunDurationMs: 2800,
    slowDurationMs: 4000,
    slowSpeedMultiplier: 0.4,
    maxCharges: 2,
    rechargeMs: 9500,
    fireCooldownMs: 1000,
    maxActivePerPlayer: 3,
    colorHex: '#f59e0b',
    colorNumber: 0xf59e0b,
  },
};

export const HEAVY_SPACE_ENEMY_ARCHETYPES: ReadonlySet<string> = new Set([
  'COLOSO_BLINDADO',
]);

export const HEAVY_GROUND_ENEMY_ROLES: ReadonlySet<string> = new Set([
  'HEAVY',
  'BREACHER',
  'SHIELDED',
  'COMMANDER',
  'HEAVY_TROOPER',
  'TANK_BREACHER',
  'ASSAULT_MECH',
]);

export interface StunResistanceResult {
  readonly effectiveStunMs: number;
  readonly effectiveSlowMs: number;
  readonly effectiveSlowMultiplier: number;
  readonly resistanceTier: 'NORMAL' | 'HEAVY' | 'BOSS';
}

export function computeEffectiveStunEffect(
  baseStunMs: number,
  baseSlowMs: number,
  baseSlowMultiplier: number,
  options: {
    readonly isBoss?: boolean;
    readonly archetypeId?: string;
    readonly roleId?: string;
    readonly maxHp?: number;
  }
): StunResistanceResult {
  if (options.isBoss) {
    // Jefes resisten el aturdimiento completo: solo micro-interrupción breve + ralentización parcial
    return {
      effectiveStunMs: Math.min(650, Math.round(baseStunMs * 0.25)),
      effectiveSlowMs: Math.round(baseSlowMs * 0.5),
      effectiveSlowMultiplier: Math.max(0.72, baseSlowMultiplier + 0.3),
      resistanceTier: 'BOSS',
    };
  }

  const isHeavy =
    (options.archetypeId && HEAVY_SPACE_ENEMY_ARCHETYPES.has(options.archetypeId)) ||
    (options.roleId && HEAVY_GROUND_ENEMY_ROLES.has(options.roleId)) ||
    (typeof options.maxHp === 'number' && options.maxHp >= 140);

  if (isHeavy) {
    return {
      effectiveStunMs: Math.round(baseStunMs * 0.48),
      effectiveSlowMs: Math.round(baseSlowMs * 0.68),
      effectiveSlowMultiplier: Math.max(0.58, baseSlowMultiplier + 0.16),
      resistanceTier: 'HEAVY',
    };
  }

  return {
    effectiveStunMs: Math.round(baseStunMs),
    effectiveSlowMs: Math.round(baseSlowMs),
    effectiveSlowMultiplier: baseSlowMultiplier,
    resistanceTier: 'NORMAL',
  };
}
