import {
  MECA_GLOBAL_MAX_DR_NO_ENERGY_SHIELD,
  MECA_GLOBAL_MAX_DR_WITH_ENERGY_SHIELD,
} from '../../../shared/config/MecaCatalogConfig';
import { PLAYER_BASE_CONFIG } from '../config/PlayerConfig';
import { PlayerHealthState } from '../types/GameTypes';

const MECA_AUX_SHIELD_REGEN_DELAY_MS = 4200;
const MECA_AUX_SHIELD_REGEN_RATIO_PER_SEC = 0.22;

export interface ContactDamageEvent {
  readonly applied: boolean;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly damageApplied: number;
  readonly absorbedByShield: number;
  readonly shieldBroken: boolean;
  readonly justDefeated: boolean;
  readonly state: PlayerHealthState;
}

/**
 * Sistema modular de salud y escudo del jugador, 100% desacoplado de Phaser.
 * Gestiona el HP actual y máximo (entre 0 y maxHp), el escudo de energía activo
 * (interceptando daño antes de afectar el HP), la armadura/escudo auxiliar MECA opcionales,
 * el estado de derrota y el cooldown individual por atacante.
 */
export class HealthSystem {
  private readonly lastContactTimestampBySourceId: Map<string, number> =
    new Map();

  private maxHp: number;
  private currentHp: number;
  private lastDamageTaken: number = 0;
  private lastDamageSourceName: string | null = null;

  private shieldActive: boolean = false;
  private shieldCapacity: number = 0;
  private shieldRemaining: number = 0;
  private totalDamageBlockedByShield: number = 0;
  private safeZoneProtected: boolean = false;
  private orbInvulnerable: boolean = false;
  private temporalDamageReductionRatio: number = 0;
  private armorDamageReductionRatio: number = 0;
  private mecaAuxShieldMax: number = 0;
  private mecaAuxShieldCurrent: number = 0;
  private mecaAuxShieldRegenDelayRemainingMs: number = 0;
  private mecaAuxShieldRegenCarry: number = 0;
  private readonly onPlayerDefeated?: () => void;

  constructor(
    initialMaxHp: number = PLAYER_BASE_CONFIG.maxHealth,
    onPlayerDefeated?: () => void
  ) {
    this.maxHp = Math.max(1, Math.floor(initialMaxHp));
    this.currentHp = this.maxHp;
    this.onPlayerDefeated = onPlayerDefeated;
  }

  /**
   * Activa o desactiva la inmunidad frente a ataques enemigos mientras el jugador
   * permanece dentro de la Zona Segura. No bloquea daño propio (sobrecalentamiento).
   */
  public setSafeZoneProtected(isProtected: boolean): void {
    this.safeZoneProtected = isProtected;
  }

  public isSafeZoneProtected(): boolean {
    return this.safeZoneProtected;
  }

  /**
   * Activa o desactiva la inmunidad temporal concedida por el Orbe de Invulnerabilidad.
   */
  public setOrbInvulnerable(active: boolean): void {
    this.orbInvulnerable = active;
  }

  public isOrbInvulnerable(): boolean {
    return this.orbInvulnerable;
  }

  /**
   * Establece la reducción temporal de daño externo recibido procedente de la habilidad
   * auxiliar Blindaje Temporal [1/2] (acotada entre 0 y 0.65 para preservar el equilibrio).
   */
  public setTemporalDamageReduction(reductionRatio: number): void {
    if (this.isDefeated()) {
      this.temporalDamageReductionRatio = 0;
      return;
    }
    this.temporalDamageReductionRatio = Math.max(
      0,
      Math.min(0.65, reductionRatio)
    );
  }

  public getTemporalDamageReduction(): number {
    return this.temporalDamageReductionRatio;
  }

  /**
   * Establece la armadura permanente procedente de MECA UNION (0 en Modo Clásico).
   * Se combina con Blindaje Temporal respetando estrictamente los topes globales:
   * 0.55 sin Escudo de Energía y 0.28 cuando el Escudo de Energía [ESPACIO] está activo.
   */
  public setArmorDamageReduction(reductionRatio: number): void {
    const safe = Number.isFinite(reductionRatio) ? reductionRatio : 0;
    this.armorDamageReductionRatio = Math.max(
      0,
      Math.min(MECA_GLOBAL_MAX_DR_NO_ENERGY_SHIELD, safe)
    );
  }

  public getArmorDamageReduction(): number {
    return this.armorDamageReductionRatio;
  }

  /**
   * Configura el escudo auxiliar pasivo MECA (0 en Modo Clásico).
   * Independiente del Escudo de Energía [ESPACIO] de la rama Defensa.
   */
  public setMecaAuxShieldMax(
    maxShield: number,
    options?: { readonly fillToMax?: boolean }
  ): void {
    const sanitized = Number.isFinite(maxShield)
      ? Math.max(0, Math.round(maxShield))
      : 0;
    if (sanitized <= 0) {
      this.mecaAuxShieldMax = 0;
      this.mecaAuxShieldCurrent = 0;
      this.mecaAuxShieldRegenDelayRemainingMs = 0;
      this.mecaAuxShieldRegenCarry = 0;
      return;
    }

    const previousMax = this.mecaAuxShieldMax;
    this.mecaAuxShieldMax = sanitized;
    if (options?.fillToMax) {
      this.mecaAuxShieldCurrent = sanitized;
      this.mecaAuxShieldRegenDelayRemainingMs = 0;
      this.mecaAuxShieldRegenCarry = 0;
    } else if (previousMax === 0) {
      this.mecaAuxShieldCurrent = sanitized;
    } else {
      this.mecaAuxShieldCurrent = Math.min(sanitized, this.mecaAuxShieldCurrent);
    }
  }

  public getMecaAuxShieldCurrent(): number {
    return this.mecaAuxShieldCurrent;
  }

  public getMecaAuxShieldMax(): number {
    return this.mecaAuxShieldMax;
  }

  /**
   * Regenera gradualmente el escudo auxiliar MECA tras salir de combate.
   */
  public stepMecaAuxShieldRegen(deltaMs: number): void {
    if (
      this.isDefeated() ||
      this.mecaAuxShieldMax <= 0 ||
      this.mecaAuxShieldCurrent >= this.mecaAuxShieldMax ||
      deltaMs <= 0
    ) {
      return;
    }
    const safeDelta = Math.min(100, deltaMs);
    if (this.mecaAuxShieldRegenDelayRemainingMs > 0) {
      this.mecaAuxShieldRegenDelayRemainingMs = Math.max(
        0,
        this.mecaAuxShieldRegenDelayRemainingMs - safeDelta
      );
      return;
    }
    this.mecaAuxShieldRegenCarry +=
      this.mecaAuxShieldMax *
      MECA_AUX_SHIELD_REGEN_RATIO_PER_SEC *
      (safeDelta / 1000);
    const whole = Math.floor(this.mecaAuxShieldRegenCarry);
    if (whole >= 1) {
      this.mecaAuxShieldRegenCarry -= whole;
      this.mecaAuxShieldCurrent = Math.min(
        this.mecaAuxShieldMax,
        this.mecaAuxShieldCurrent + whole
      );
    }
  }

  private computeMitigatedExternalDamage(
    rawDamage: number,
    wasPartiallyAbsorbedByEnergyShield: boolean
  ): number {
    if (rawDamage <= 0) return 0;
    if (
      this.armorDamageReductionRatio <= 0 &&
      this.temporalDamageReductionRatio <= 0
    ) {
      return Math.round(rawDamage);
    }

    let effectiveReduction: number;
    if (this.armorDamageReductionRatio > 0) {
      const drCap = wasPartiallyAbsorbedByEnergyShield
        ? MECA_GLOBAL_MAX_DR_WITH_ENERGY_SHIELD
        : MECA_GLOBAL_MAX_DR_NO_ENERGY_SHIELD;
      effectiveReduction = Math.min(
        drCap,
        this.armorDamageReductionRatio + this.temporalDamageReductionRatio
      );
    } else {
      // Modo Clásico intacto
      effectiveReduction = wasPartiallyAbsorbedByEnergyShield
        ? Math.min(0.28, this.temporalDamageReductionRatio)
        : this.temporalDamageReductionRatio;
    }
    return Math.max(1, Math.round(rawDamage * (1 - effectiveReduction)));
  }

  private absorbWithMecaAuxShield(incomingAfterMitigation: number): {
    readonly absorbed: number;
    readonly remaining: number;
    readonly broken: boolean;
  } {
    if (this.mecaAuxShieldMax > 0) {
      this.mecaAuxShieldRegenDelayRemainingMs = MECA_AUX_SHIELD_REGEN_DELAY_MS;
      this.mecaAuxShieldRegenCarry = 0;
    }
    if (incomingAfterMitigation <= 0 || this.mecaAuxShieldCurrent <= 0) {
      return { absorbed: 0, remaining: incomingAfterMitigation, broken: false };
    }
    const absorbed = Math.min(
      this.mecaAuxShieldCurrent,
      incomingAfterMitigation
    );
    this.mecaAuxShieldCurrent = Math.max(
      0,
      this.mecaAuxShieldCurrent - absorbed
    );
    this.totalDamageBlockedByShield += absorbed;
    return {
      absorbed,
      remaining: incomingAfterMitigation - absorbed,
      broken: this.mecaAuxShieldCurrent <= 0,
    };
  }

  /**
   * Activa el Escudo de Energía de la rama Defensa con la capacidad configurada.
   */
  public activateEnergyShield(capacity: number): PlayerHealthState {
    if (this.isDefeated()) return this.getState();
    const sanitized = Math.max(1, Math.floor(capacity));
    this.shieldActive = true;
    this.shieldCapacity = sanitized;
    this.shieldRemaining = sanitized;
    return this.getState();
  }

  /**
   * Desactiva y limpia el Escudo de Energía (al expirar duración, romperse o limpiar partida).
   */
  public deactivateEnergyShield(): PlayerHealthState {
    this.shieldActive = false;
    this.shieldCapacity = 0;
    this.shieldRemaining = 0;
    return this.getState();
  }

  public isShieldActive(): boolean {
    return this.shieldActive && this.shieldRemaining > 0;
  }

  /**
   * Intenta aplicar daño por contacto procedente de una entidad específica (como un polígono).
   * Si el Escudo de Energía está activo, absorbe/bloquea el daño antes de tocar la vida del jugador.
   */
  public tryApplyContactDamage(
    sourceId: string,
    sourceName: string,
    damageAmount: number,
    cooldownMs: number,
    currentTimeMs: number,
    isEnemySource: boolean = false
  ): ContactDamageEvent {
    if (
      this.isDefeated() ||
      damageAmount <= 0 ||
      this.orbInvulnerable ||
      (isEnemySource && this.safeZoneProtected)
    ) {
      return {
        applied: false,
        sourceId,
        sourceName,
        damageApplied: 0,
        absorbedByShield: 0,
        shieldBroken: false,
        justDefeated: false,
        state: this.getState(),
      };
    }

    const lastHitTime = this.lastContactTimestampBySourceId.get(sourceId);
    if (
      lastHitTime !== undefined &&
      currentTimeMs - lastHitTime < Math.max(50, cooldownMs)
    ) {
      return {
        applied: false,
        sourceId,
        sourceName,
        damageApplied: 0,
        absorbedByShield: 0,
        shieldBroken: false,
        justDefeated: false,
        state: this.getState(),
      };
    }

    // Registrar timestamp del impacto para esta entidad concreta
    this.lastContactTimestampBySourceId.set(sourceId, currentTimeMs);

    if (this.lastContactTimestampBySourceId.size > 1000) {
      const oldestKey = this.lastContactTimestampBySourceId
        .keys()
        .next().value;
      if (oldestKey) {
        this.lastContactTimestampBySourceId.delete(oldestKey);
      }
    }

    let remainingIncomingDamage = damageAmount;
    let absorbedByShield = 0;
    let shieldBroken = false;
    const hadActiveEnergyShield = this.shieldActive && this.shieldRemaining > 0;

    // Interceptar daño entrante mediante el Escudo de Energía si está activo
    if (hadActiveEnergyShield) {
      absorbedByShield = Math.min(this.shieldRemaining, remainingIncomingDamage);
      this.shieldRemaining = Math.max(
        0,
        this.shieldRemaining - absorbedByShield
      );
      this.totalDamageBlockedByShield += absorbedByShield;
      remainingIncomingDamage -= absorbedByShield;

      if (this.shieldRemaining <= 0) {
        this.shieldActive = false;
        this.shieldRemaining = 0;
        shieldBroken = true;
      }
    }

    const previousHp = this.currentHp;
    if (remainingIncomingDamage > 0) {
      const mitigatedDamage = this.computeMitigatedExternalDamage(
        remainingIncomingDamage,
        hadActiveEnergyShield
      );
      const auxRes = this.absorbWithMecaAuxShield(mitigatedDamage);
      absorbedByShield += auxRes.absorbed;
      if (auxRes.broken && !hadActiveEnergyShield) {
        shieldBroken = true;
      }
      if (auxRes.remaining > 0) {
        this.currentHp = Math.max(
          0,
          Math.min(this.maxHp, this.currentHp - auxRes.remaining)
        );
      }
    }

    const actualDamageApplied = previousHp - this.currentHp;

    if (actualDamageApplied > 0) {
      this.lastDamageTaken = actualDamageApplied;
      this.lastDamageSourceName = sourceName;
    }

    const justDefeated = previousHp > 0 && this.currentHp === 0;
    if (this.currentHp <= 0) {
      this.deactivateEnergyShield();
      this.temporalDamageReductionRatio = 0;
      this.mecaAuxShieldCurrent = 0;
    }
    if (justDefeated) {
      this.onPlayerDefeated?.();
    }

    return {
      applied: actualDamageApplied > 0 || absorbedByShield > 0,
      sourceId,
      sourceName,
      damageApplied: actualDamageApplied,
      absorbedByShield,
      shieldBroken,
      justDefeated,
      state: this.getState(),
    };
  }

  /**
   * Aplica daño procedente de un proyectil enemigo.
   * Interactúa primero con el Escudo de Energía de Defensa y luego con el HP del jugador,
   * sin cooldown de contacto porque cada proyectil se consume al impactar.
   */
  public applyExternalProjectileDamage(
    sourceId: string,
    sourceName: string,
    damageAmount: number
  ): ContactDamageEvent {
    if (
      this.isDefeated() ||
      damageAmount <= 0 ||
      this.safeZoneProtected ||
      this.orbInvulnerable
    ) {
      return {
        applied: false,
        sourceId,
        sourceName,
        damageApplied: 0,
        absorbedByShield: 0,
        shieldBroken: false,
        justDefeated: false,
        state: this.getState(),
      };
    }

    let remainingIncomingDamage = Math.round(damageAmount);
    let absorbedByShield = 0;
    let shieldBroken = false;
    const hadActiveEnergyShield = this.shieldActive && this.shieldRemaining > 0;

    if (hadActiveEnergyShield) {
      absorbedByShield = Math.min(this.shieldRemaining, remainingIncomingDamage);
      this.shieldRemaining = Math.max(
        0,
        this.shieldRemaining - absorbedByShield
      );
      this.totalDamageBlockedByShield += absorbedByShield;
      remainingIncomingDamage -= absorbedByShield;

      if (this.shieldRemaining <= 0) {
        this.shieldActive = false;
        this.shieldRemaining = 0;
        shieldBroken = true;
      }
    }

    const previousHp = this.currentHp;
    if (remainingIncomingDamage > 0) {
      const mitigatedDamage = this.computeMitigatedExternalDamage(
        remainingIncomingDamage,
        hadActiveEnergyShield
      );
      const auxRes = this.absorbWithMecaAuxShield(mitigatedDamage);
      absorbedByShield += auxRes.absorbed;
      if (auxRes.broken && !hadActiveEnergyShield) {
        shieldBroken = true;
      }
      if (auxRes.remaining > 0) {
        this.currentHp = Math.max(
          0,
          Math.min(this.maxHp, this.currentHp - auxRes.remaining)
        );
      }
    }

    const actualDamageApplied = previousHp - this.currentHp;

    if (actualDamageApplied > 0) {
      this.lastDamageTaken = actualDamageApplied;
      this.lastDamageSourceName = sourceName;
    }

    const justDefeated = previousHp > 0 && this.currentHp === 0;
    if (this.currentHp <= 0) {
      this.deactivateEnergyShield();
      this.temporalDamageReductionRatio = 0;
      this.mecaAuxShieldCurrent = 0;
    }
    if (justDefeated) {
      this.onPlayerDefeated?.();
    }

    return {
      applied: actualDamageApplied > 0 || absorbedByShield > 0,
      sourceId,
      sourceName,
      damageApplied: actualDamageApplied,
      absorbedByShield,
      shieldBroken,
      justDefeated,
      state: this.getState(),
    };
  }

  /**
   * Aplica daño propio directo (ej. explosión por sobrecalentamiento del cañón).
   * No se ve bloqueado por Parry ni por el Escudo de Energía y nunca genera XP.
   */
  public applySelfInflictedDamage(
    sourceName: string,
    damageAmount: number
  ): {
    readonly applied: boolean;
    readonly damageApplied: number;
    readonly justDefeated: boolean;
    readonly state: PlayerHealthState;
  } {
    if (this.isDefeated() || damageAmount <= 0) {
      return {
        applied: false,
        damageApplied: 0,
        justDefeated: false,
        state: this.getState(),
      };
    }

    const previousHp = this.currentHp;
    this.currentHp = Math.max(
      0,
      Math.min(this.maxHp, this.currentHp - Math.round(damageAmount))
    );
    const actualDamage = previousHp - this.currentHp;

    if (actualDamage > 0) {
      this.lastDamageTaken = actualDamage;
      this.lastDamageSourceName = sourceName;
    }

    const justDefeated = previousHp > 0 && this.currentHp === 0;
    if (this.currentHp <= 0) {
      this.deactivateEnergyShield();
    }
    if (justDefeated) {
      this.onPlayerDefeated?.();
    }

    return {
      applied: actualDamage > 0,
      damageApplied: actualDamage,
      justDefeated,
      state: this.getState(),
    };
  }

  /**
   * Actualiza la vida máxima al aplicar una evolución real del tanque.
   * Si el jugador está vivo y la vida máxima aumenta, suma la bonificación ganada
   * respetando siempre los límites estrictos [0, maxHp].
   */
  public applyEvolutionMaxHealth(newMaxHp: number): PlayerHealthState {
    return this.applyResolvedMaxHealth(newMaxHp, { grantIncreaseAsHeal: true });
  }

  /**
   * Actualiza la vida máxima con control explícito sobre si el incremento cura al jugador.
   * - Evoluciones: `grantIncreaseAsHeal: true` (mismo comportamiento clásico).
   * - Cambio de diseño MECA en vivo: `grantIncreaseAsHeal: false` (ajusta `maxHp` y acota `currentHp <= maxHp`
   *   para impedir exploits de curación gratuita alternando chasis).
   */
  public applyResolvedMaxHealth(
    newMaxHp: number,
    options?: { readonly grantIncreaseAsHeal?: boolean }
  ): PlayerHealthState {
    const sanitizedMaxHp = Math.max(1, Math.floor(newMaxHp));
    const previousMaxHp = this.maxHp;
    this.maxHp = sanitizedMaxHp;

    if (this.currentHp > 0) {
      const bonusHp = options?.grantIncreaseAsHeal
        ? Math.max(0, sanitizedMaxHp - previousMaxHp)
        : 0;
      this.currentHp = Math.min(
        this.maxHp,
        Math.max(1, this.currentHp + bonusHp)
      );
    } else {
      this.currentHp = 0;
    }

    return this.getState();
  }

  /**
   * Restaura puntos de vida al jugador (ej. recompensa especial al derrotar a un Jefe),
   * respetando siempre el límite máximo [0, maxHp].
   */
  public healPlayer(healAmount: number): {
    readonly healed: number;
    readonly state: PlayerHealthState;
  } {
    if (this.isDefeated() || healAmount <= 0) {
      return { healed: 0, state: this.getState() };
    }
    const prev = this.currentHp;
    this.currentHp = Math.min(
      this.maxHp,
      Math.max(1, this.currentHp + Math.round(healAmount))
    );
    return {
      healed: this.currentHp - prev,
      state: this.getState(),
    };
  }

  /**
   * Limpia el registro de cooldown de un polígono cuando éste es destruido.
   */
  public clearSourceCooldown(sourceId: string): void {
    this.lastContactTimestampBySourceId.delete(sourceId);
  }

  public isDefeated(): boolean {
    return this.currentHp <= 0;
  }

  public getCurrentHp(): number {
    return this.currentHp;
  }

  public getMaxHp(): number {
    return this.maxHp;
  }

  public getState(): PlayerHealthState {
    const ratio =
      this.maxHp > 0
        ? Math.min(1, Math.max(0, this.currentHp / this.maxHp))
        : 0;

    return {
      currentHp: this.currentHp,
      maxHp: this.maxHp,
      healthPercent: Math.round(ratio * 100),
      isDefeated: this.currentHp <= 0,
      lastDamageTaken: this.lastDamageTaken,
      lastDamageSourceName: this.lastDamageSourceName,
      shieldActive: this.shieldActive && this.shieldRemaining > 0,
      shieldCurrent: this.shieldRemaining,
      shieldMax: this.shieldCapacity,
      totalDamageBlockedByShield: this.totalDamageBlockedByShield,
    };
  }
}
