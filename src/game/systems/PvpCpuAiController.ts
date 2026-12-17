import {
  PVP_AMMO_CONFIGS,
  PVP_ARENA_COVER_BLOCKS,
  PVP_ARENA_HEIGHT,
  PVP_ARENA_WIDTH,
  PVP_COMBAT_CONFIG,
  PVP_PLAYER_RADIUS,
  PVP_SHOP_ITEMS_BY_ID,
  type PvpAmmoType,
  type PvpShopItemId,
} from '../../../shared/config/PvpConfig';
import {
  PVP_CPU_DIFFICULTY_PROFILES,
  type PvpCpuDifficulty,
  type PvpCpuDifficultyProfile,
} from '../../../shared/config/PvpCpuConfig';
import { clamp, normalizeVector } from '../../../shared/math/GeometryMath';
import {
  normalizeAngleRad,
  shortestAngleDeltaRad,
} from '../../../shared/math/PlayerPhysicsMath';
import { checkProjectileAgainstSpaceBlocks } from '../../../shared/math/SolidBlockPhysics';
import type {
  PvpEngineProjectile,
  PvpEngineShip,
} from '../../../shared/pvp/PvpMatchEngine';

export interface CpuDecisionOutput {
  readonly moveX: number;
  readonly moveY: number;
  readonly aimAngle: number;
  readonly firing: boolean;
  readonly requestDash: boolean;
  readonly requestLaser: boolean;
  readonly requestAbility: boolean;
  readonly selectAmmo: PvpAmmoType | null;
}

interface IncomingThreat {
  readonly projectile: PvpEngineProjectile;
  readonly dist: number;
  readonly timeToClosestMs: number;
  readonly angleFromSelf: number;
  readonly dodgeX: number;
  readonly dodgeY: number;
}

/**
 * Controlador de Inteligencia Artificial local para PVP CONTRA CPU (1 vs 1).
 *
 * Actúa como un participante real usando exactamente las mismas acciones permitidas a un jugador:
 * movimiento, apuntado, disparo, impulso, láser/parry, cambio de munición y compras con sus
 * propios créditos temporales durante la pausa de 7 s.
 */
export class PvpCpuAiController {
  private readonly profile: PvpCpuDifficultyProfile;
  private readonly rng: () => number;

  private reactionTimerMs = 0;
  private aimUpdateTimerMs = 0;
  private strafeTimerMs = 0;
  private dashDecisionCooldownMs = 0;
  private laserDecisionCooldownMs = 0;
  private abilityDecisionCooldownMs = 0;
  private fireHesitationTimerMs = 0;
  private shopDecisionTimerMs = 0;

  private strafeSign = 1;
  private cachedMoveX = 0;
  private cachedMoveY = 0;
  private cachedAimAngle = Math.PI;
  private cachedFiring = false;
  private currentAimNoiseRad = 0;
  private perceivedTargetX = PVP_ARENA_WIDTH * 0.2;
  private perceivedTargetY = PVP_ARENA_HEIGHT * 0.5;
  private perceivedTargetVx = 0;
  private perceivedTargetVy = 0;

  constructor(difficulty: PvpCpuDifficulty, rng: () => number = Math.random) {
    this.profile = PVP_CPU_DIFFICULTY_PROFILES[difficulty];
    this.rng = rng;
    this.strafeSign = this.rng() >= 0.5 ? 1 : -1;
    this.strafeTimerMs = this.profile.strafeSwitchIntervalMs;
    this.dashDecisionCooldownMs = Math.min(
      1800,
      this.profile.minDashDecisionIntervalMs * 0.4
    );
  }

  public getDifficulty(): PvpCpuDifficulty {
    return this.profile.id;
  }

  public getProfile(): PvpCpuDifficultyProfile {
    return this.profile;
  }

  public reset(initialAimAngle: number): void {
    this.reactionTimerMs = 0;
    this.aimUpdateTimerMs = 0;
    this.strafeTimerMs = this.profile.strafeSwitchIntervalMs;
    this.dashDecisionCooldownMs = Math.min(
      1800,
      this.profile.minDashDecisionIntervalMs * 0.4
    );
    this.laserDecisionCooldownMs = 0;
    this.abilityDecisionCooldownMs = 900;
    this.fireHesitationTimerMs = 0;
    this.shopDecisionTimerMs = 450;
    this.cachedMoveX = 0;
    this.cachedMoveY = 0;
    this.cachedAimAngle = normalizeAngleRad(initialAimAngle);
    this.cachedFiring = false;
    this.currentAimNoiseRad = 0;
  }

  /**
   * Elige compras tácticas en la tienda durante la pausa de 7 s usando SOLO
   * los créditos temporales que la CPU ha ganado en la partida.
   */
  public pickShopPurchaseDuringPause(
    deltaMs: number,
    self: PvpEngineShip,
    opponent: PvpEngineShip
  ): PvpShopItemId | null {
    this.shopDecisionTimerMs -= deltaMs;
    if (this.shopDecisionTimerMs > 0) return null;

    const isCompetitor = this.profile.id === 'COMPETITOR';
    this.shopDecisionTimerMs = isCompetitor ? 520 : 1200;

    // Lista priorizada según dificultad y situación del combate
    const priorities: PvpShopItemId[] = isCompetitor
      ? this.buildCompetitorShopPlan(self, opponent)
      : this.buildBeginnerShopPlan(self);

    for (const itemId of priorities) {
      const item = PVP_SHOP_ITEMS_BY_ID[itemId];
      if (!item || self.credits < item.price) continue;

      if (item.category === 'TANK' && item.tankId) {
        if (self.ownedTanks.has(item.tankId)) continue;
        return itemId;
      }

      if (item.category === 'AMMO' && item.ammoType && item.ammoType !== 'NORMAL') {
        const cfg = PVP_AMMO_CONFIGS[item.ammoType];
        const current = self.ammoReserves[item.ammoType];
        // No acaparar más de lo necesario si ya tiene suficiente stock
        if (current >= Math.min(cfg.maxReserve, isCompetitor ? cfg.packAmount : 8)) {
          continue;
        }
        return itemId;
      }

      const tier = this.getPendingTier(self, itemId);
      if (tier < item.maxTier) {
        return itemId;
      }
    }

    return null;
  }

  public update(
    deltaMs: number,
    self: PvpEngineShip,
    opponent: PvpEngineShip,
    projectiles: readonly PvpEngineProjectile[]
  ): CpuDecisionOutput {
    if (!self.alive || self.inSafeZone) {
      this.cachedMoveX = 0;
      this.cachedMoveY = 0;
      this.cachedFiring = false;
      return {
        moveX: 0,
        moveY: 0,
        aimAngle: self.aimAngle,
        firing: false,
        requestDash: false,
        requestLaser: false,
        requestAbility: false,
        selectAmmo: null,
      };
    }

    const isCompetitor = this.profile.id === 'COMPETITOR';

    this.reactionTimerMs -= deltaMs;
    this.aimUpdateTimerMs -= deltaMs;
    this.strafeTimerMs -= deltaMs;
    this.dashDecisionCooldownMs = Math.max(0, this.dashDecisionCooldownMs - deltaMs);
    this.laserDecisionCooldownMs = Math.max(
      0,
      this.laserDecisionCooldownMs - deltaMs
    );
    this.abilityDecisionCooldownMs = Math.max(
      0,
      this.abilityDecisionCooldownMs - deltaMs
    );
    this.fireHesitationTimerMs = Math.max(0, this.fireHesitationTimerMs - deltaMs);

    if (this.strafeTimerMs <= 0) {
      this.strafeSign = -this.strafeSign;
      const jitter = 0.75 + this.rng() * 0.5;
      this.strafeTimerMs = this.profile.strafeSwitchIntervalMs * jitter;
    }

    let requestDash = false;
    let requestLaser = false;
    let requestAbility = false;
    let selectAmmo: PvpAmmoType | null = null;

    // 0. Comprobación prioritaria de PARRY en cada tick para proyectiles muy cercanos
    const threat = this.findMostDangerousProjectile(self, projectiles);
    if (
      threat &&
      self.laserCooldownRemainingMs <= 0 &&
      this.laserDecisionCooldownMs <= 0
    ) {
      const parryReach = self.derived.laserReachPx + threat.projectile.radius + 8;
      const inParryRange =
        threat.dist <= parryReach && threat.timeToClosestMs <= 210;

      if (inParryRange) {
        const parryChance = isCompetitor ? 0.84 : 0.14;
        if (this.rng() < parryChance) {
          // Apuntar hacia el proyectil entrante para realizar un parry limpio
          this.cachedAimAngle = threat.angleFromSelf;
          requestLaser = true;
          this.laserDecisionCooldownMs = isCompetitor ? 600 : 3200;
        } else if (!isCompetitor) {
          // Principiante evita spamear checks cada frame si decide no parrear
          this.laserDecisionCooldownMs = 900;
        }
      }
    }

    // 1. Percepción y actualización de puntería según velocidad de reacción
    if (this.aimUpdateTimerMs <= 0 && !requestLaser) {
      this.aimUpdateTimerMs = this.profile.aimUpdateIntervalMs;
      this.perceivedTargetX = opponent.x;
      this.perceivedTargetY = opponent.y;
      this.perceivedTargetVx = opponent.vx;
      this.perceivedTargetVy = opponent.vy;
      this.currentAimNoiseRad = (this.rng() * 2 - 1) * this.profile.aimSpreadRad;

      if (opponent.alive) {
        const activeAmmo = PVP_AMMO_CONFIGS[self.selectedAmmo];
        const dx = this.perceivedTargetX - self.x;
        const dy = this.perceivedTargetY - self.y;
        const dist = Math.hypot(dx, dy);
        const leadTimeSec = clamp(
          (dist / activeAmmo.speed) * this.profile.leadFactor,
          0,
          0.85
        );
        const targetX = this.perceivedTargetX + this.perceivedTargetVx * leadTimeSec;
        const targetY = this.perceivedTargetY + this.perceivedTargetVy * leadTimeSec;

        // Si Competidor tiene munición de rebote y no hay línea directa, buscar ángulo de rebote
        const hasLos = this.hasClearLineOfSight(self, opponent);
        let rawAngle = Math.atan2(targetY - self.y, targetX - self.x);
        if (isCompetitor && !hasLos && self.selectedAmmo === 'RICOCHET') {
          const bankAngle = this.findRicochetBankAngle(self, opponent);
          if (bankAngle !== null) {
            rawAngle = bankAngle;
          }
        }
        this.cachedAimAngle = normalizeAngleRad(rawAngle + this.currentAimNoiseRad);
      }
    }

    // 2. Evaluación táctica de movimiento, munición, láser cuerpo a cuerpo y disparo
    if (this.reactionTimerMs <= 0) {
      this.reactionTimerMs = this.profile.reactionIntervalMs;

      if (!opponent.alive) {
        const toCenter = normalizeVector(
          PVP_ARENA_WIDTH / 2 - self.x,
          PVP_ARENA_HEIGHT / 2 - self.y
        );
        const steered = this.applyObstacleAndWallAvoidance(
          self.x,
          self.y,
          toCenter.x * 0.55,
          toCenter.y * 0.55
        );
        this.cachedMoveX = steered.x;
        this.cachedMoveY = steered.y;
        this.cachedFiring = false;
      } else {
        const toOppX = opponent.x - self.x;
        const toOppY = opponent.y - self.y;
        const distToOpp = Math.hypot(toOppX, toOppY);
        const dirToOpp = normalizeVector(toOppX, toOppY);
        const perpX = -dirToOpp.y * this.strafeSign;
        const perpY = dirToOpp.x * this.strafeSign;

        const hasClearLos = this.hasClearLineOfSight(self, opponent);
        const selfLowHp = self.hp + self.shield <= (self.maxHp + self.maxShield) * 0.38;
        const oppLowHp =
          opponent.hp + opponent.shield <= (opponent.maxHp + opponent.maxShield) * 0.4;

        // 2a. Selección táctica de munición según situación
        selectAmmo = this.chooseBestAmmoForSituation(
          self,
          opponent,
          distToOpp,
          hasClearLos,
          isCompetitor
        );

        // 2b. Ataque láser cuerpo a cuerpo cuando el rival está a alcance directo
        if (
          !requestLaser &&
          self.laserCooldownRemainingMs <= 0 &&
          this.laserDecisionCooldownMs <= 0 &&
          hasClearLos &&
          opponent.spawnShieldRemainingMs <= 0 &&
          distToOpp <= self.derived.laserReachPx + PVP_PLAYER_RADIUS - 6
        ) {
          const meleeChance = isCompetitor ? 0.88 : 0.35;
          if (this.rng() < meleeChance) {
            this.cachedAimAngle = Math.atan2(toOppY, toOppX);
            requestLaser = true;
            this.laserDecisionCooldownMs = isCompetitor ? 500 : 2200;
          }
        }

        // 2c. Movimiento táctico
        let desiredX = 0;
        let desiredY = 0;

        if (threat && this.profile.evadeProjectiles && !requestLaser) {
          desiredX = threat.dodgeX * 1.15 + perpX * 0.25;
          desiredY = threat.dodgeY * 1.15 + perpY * 0.25;

          if (
            threat.timeToClosestMs <= 340 &&
            self.dashCooldownRemainingMs <= 0 &&
            this.dashDecisionCooldownMs <= 0 &&
            this.rng() < this.profile.dashEvadeProbability
          ) {
            requestDash = true;
            this.dashDecisionCooldownMs = this.profile.minDashDecisionIntervalMs;
          }
        } else if (
          this.profile.useCoverWhenLowHp &&
          (selfLowHp || opponent.spawnShieldRemainingMs > 250)
        ) {
          const coverTarget = this.findTacticalCoverPoint(self, opponent);
          if (coverTarget) {
            const toCover = normalizeVector(
              coverTarget.x - self.x,
              coverTarget.y - self.y
            );
            desiredX = toCover.x * 0.95 + perpX * 0.25;
            desiredY = toCover.y * 0.95 + perpY * 0.25;
          } else {
            desiredX = -dirToOpp.x * 0.65 + perpX * this.profile.strafeWeight;
            desiredY = -dirToOpp.y * 0.65 + perpY * this.profile.strafeWeight;
          }

          if (
            selfLowHp &&
            distToOpp < 360 &&
            self.dashCooldownRemainingMs <= 0 &&
            this.dashDecisionCooldownMs <= 0 &&
            this.rng() < this.profile.dashEvadeProbability
          ) {
            requestDash = true;
            this.dashDecisionCooldownMs = this.profile.minDashDecisionIntervalMs;
          }
        } else {
          let radialWeight = 0;
          if (distToOpp > this.profile.preferredMaxRangePx) {
            radialWeight = 0.85;
          } else if (distToOpp < this.profile.preferredMinRangePx) {
            radialWeight = -0.78;
          } else {
            radialWeight = 0.12;
          }

          const strafeBoost =
            !hasClearLos && this.profile.requireClearLineOfSight
              ? 1.15
              : this.profile.strafeWeight;

          desiredX = dirToOpp.x * radialWeight + perpX * strafeBoost;
          desiredY = dirToOpp.y * radialWeight + perpY * strafeBoost;

          if (
            self.dashCooldownRemainingMs <= 0 &&
            this.dashDecisionCooldownMs <= 0
          ) {
            if (
              this.profile.dashFlankWhenAdvantage &&
              opponent.spawnShieldRemainingMs <= 0 &&
              (oppLowHp || !hasClearLos) &&
              distToOpp >= 210 &&
              distToOpp <= 680 &&
              this.rng() < 0.62
            ) {
              requestDash = true;
              this.dashDecisionCooldownMs = this.profile.minDashDecisionIntervalMs;
            } else if (
              threat &&
              !this.profile.evadeProjectiles &&
              threat.timeToClosestMs <= 220 &&
              this.rng() < this.profile.dashEvadeProbability
            ) {
              desiredX = threat.dodgeX;
              desiredY = threat.dodgeY;
              requestDash = true;
              this.dashDecisionCooldownMs = this.profile.minDashDecisionIntervalMs;
            }
          }
        }

        const steered = this.applyObstacleAndWallAvoidance(
          self.x,
          self.y,
          desiredX,
          desiredY
        );
        this.cachedMoveX = steered.x;
        this.cachedMoveY = steered.y;

        // 2d. Decisión de disparo
        const angleToTarget = Math.atan2(toOppY, toOppX);
        const aimError = Math.abs(
          shortestAngleDeltaRad(self.aimAngle, angleToTarget)
        );
        const usingIndirectAmmo =
          self.selectedAmmo === 'RICOCHET' || self.selectedAmmo === 'AREA';
        const withinRange = distToOpp <= 1050;
        const losOk =
          !this.profile.requireClearLineOfSight ||
          hasClearLos ||
          (isCompetitor && usingIndirectAmmo);
        const shieldOk =
          !this.profile.requireClearLineOfSight ||
          opponent.spawnShieldRemainingMs <= 150;
        const aligned =
          aimError <= this.profile.fireAlignmentToleranceRad ||
          (isCompetitor && self.selectedAmmo === 'RICOCHET' && !hasClearLos);

        if (
          withinRange &&
          losOk &&
          shieldOk &&
          aligned &&
          this.fireHesitationTimerMs <= 0 &&
          this.rng() <= this.profile.fireBurstProbability
        ) {
          this.cachedFiring = true;
          if (this.profile.fireHesitationExtraMs > 0) {
            this.fireHesitationTimerMs =
              PVP_COMBAT_CONFIG.fireCooldownMs +
              this.profile.fireHesitationExtraMs;
          }
        } else {
          this.cachedFiring = false;
        }
        // 2e. Uso táctico de la habilidad especial del tanque ([ESPACIO])
        if (
          !requestLaser &&
          self.abilityActiveRemainingMs <= 0 &&
          self.abilityCooldownRemainingMs <= 0 &&
          this.abilityDecisionCooldownMs <= 0
        ) {
          const triggerChance = isCompetitor ? 0.52 : 0.16;
          let shouldTrigger = false;
          switch (self.abilityKind) {
            case 'KINETIC_IMPULSE':
              shouldTrigger =
                (distToOpp <= 320 && opponent.spawnShieldRemainingMs <= 0) ||
                (threat !== null && selfLowHp);
              break;
            case 'DEVASTATOR_CANNON':
              shouldTrigger =
                hasClearLos &&
                distToOpp >= 180 &&
                distToOpp <= 840 &&
                opponent.spawnShieldRemainingMs <= 150 &&
                aimError <= 0.35;
              break;
            case 'KINETIC_OVERDRIVE':
              shouldTrigger =
                hasClearLos &&
                distToOpp <= 720 &&
                opponent.spawnShieldRemainingMs <= 150;
              break;
            case 'ENERGY_SHIELD':
              shouldTrigger =
                Boolean(threat) ||
                selfLowHp ||
                (distToOpp <= 380 && hasClearLos);
              break;
          }
          if (shouldTrigger && this.rng() < triggerChance) {
            requestAbility = true;
            this.abilityDecisionCooldownMs = isCompetitor ? 1200 : 3800;
          }
        }
      }
    } else if (
      this.profile.fireHesitationExtraMs > 0 &&
      this.fireHesitationTimerMs > 0
    ) {
      this.cachedFiring = false;
    }

    return {
      moveX: clamp(this.cachedMoveX, -1, 1),
      moveY: clamp(this.cachedMoveY, -1, 1),
      aimAngle: this.cachedAimAngle,
      firing: this.cachedFiring,
      requestDash,
      requestLaser,
      requestAbility,
      selectAmmo,
    };
  }

  private chooseBestAmmoForSituation(
    self: PvpEngineShip,
    opponent: PvpEngineShip,
    distToOpp: number,
    hasClearLos: boolean,
    isCompetitor: boolean
  ): PvpAmmoType | null {
    if (!isCompetitor) {
      // Principiante usa munición especial solo ocasionalmente si la compró
      if (self.selectedAmmo === 'NORMAL' && this.rng() < 0.25) {
        if (self.ammoReserves.RICOCHET > 0) return 'RICOCHET';
        if (self.ammoReserves.AREA > 0) return 'AREA';
        if (self.ammoReserves.STICKY > 0) return 'STICKY';
      }
      return null;
    }

    // Competidor elige la mejor munición según cobertura, distancia y movimiento
    const opponentNearCover = this.isPointNearCoverBlock(opponent.x, opponent.y, 125);

    if (!hasClearLos) {
      if (self.ammoReserves.RICOCHET > 0) {
        return self.selectedAmmo === 'RICOCHET' ? null : 'RICOCHET';
      }
      if (opponentNearCover && self.ammoReserves.AREA > 0) {
        return self.selectedAmmo === 'AREA' ? null : 'AREA';
      }
    }

    if (distToOpp <= 440 && self.ammoReserves.STICKY > 0 && opponent.spawnShieldRemainingMs <= 0) {
      return self.selectedAmmo === 'STICKY' ? null : 'STICKY';
    }

    if (opponentNearCover && self.ammoReserves.AREA > 0) {
      return self.selectedAmmo === 'AREA' ? null : 'AREA';
    }

    if (distToOpp > 560 && self.ammoReserves.RICOCHET > 0 && this.rng() < 0.45) {
      return self.selectedAmmo === 'RICOCHET' ? null : 'RICOCHET';
    }

    return self.selectedAmmo === 'NORMAL' ? null : 'NORMAL';
  }

  private buildBeginnerShopPlan(self: PvpEngineShip): PvpShopItemId[] {
    // Compras sencillas y conservadoras
    if (self.pendingUpgrades.hull < 2) {
      return ['UPG_HULL', 'UPG_SHIELD', 'AMMO_RICOCHET', 'UPG_DAMAGE'];
    }
    return ['UPG_DAMAGE', 'UPG_SHIELD', 'AMMO_AREA', 'UPG_MOBILITY'];
  }

  private buildCompetitorShopPlan(
    self: PvpEngineShip,
    opponent: PvpEngineShip
  ): PvpShopItemId[] {
    const plan: PvpShopItemId[] = [];

    // Asegurar reserva táctica de municiones especiales variadas
    if (self.ammoReserves.RICOCHET < 6) plan.push('AMMO_RICOCHET');
    if (self.ammoReserves.STICKY < 4) plan.push('AMMO_STICKY');
    if (self.ammoReserves.AREA < 5) plan.push('AMMO_AREA');

    // Adaptarse al rival: si el rival tiene más kills o pega fuerte, reforzar escudo y parry
    if (opponent.kills > self.kills) {
      plan.push('TANK_AEGIS', 'ABL_PARRY', 'UPG_SHIELD', 'ABL_SHIELD_EFF');
    } else {
      plan.push('TANK_STRIKER', 'UPG_DAMAGE', 'UPG_FIRE_RATE', 'ABL_PARRY');
    }

    plan.push(
      'ABL_LASER',
      'ABL_COOLDOWN',
      'UPG_MOBILITY',
      'UPG_HULL',
      'TANK_VANGUARD'
    );
    return plan;
  }

  private getPendingTier(self: PvpEngineShip, itemId: PvpShopItemId): number {
    switch (itemId) {
      case 'UPG_HULL':
        return self.pendingUpgrades.hull;
      case 'UPG_MOBILITY':
        return self.pendingUpgrades.mobility;
      case 'UPG_DAMAGE':
        return self.pendingUpgrades.damage;
      case 'UPG_FIRE_RATE':
        return self.pendingUpgrades.fireRate;
      case 'UPG_SHIELD':
        return self.pendingUpgrades.shield;
      case 'ABL_PARRY':
        return self.pendingUpgrades.parry;
      case 'ABL_LASER':
        return self.pendingUpgrades.laser;
      case 'ABL_COOLDOWN':
        return self.pendingUpgrades.cooldown;
      case 'ABL_SHIELD_EFF':
        return self.pendingUpgrades.shieldEff;
      default:
        return 0;
    }
  }

  private findRicochetBankAngle(
    self: PvpEngineShip,
    opponent: PvpEngineShip
  ): number | null {
    // Probar rebote contra paredes norte/sur sin crear arreglos temporales por tick
    const midX = (self.x + opponent.x) * 0.5;
    const radius = PVP_AMMO_CONFIGS.RICOCHET.radius;

    if (
      !checkProjectileAgainstSpaceBlocks(
        self.x,
        self.y,
        midX,
        8,
        radius,
        PVP_ARENA_COVER_BLOCKS
      )
    ) {
      return Math.atan2(8 - self.y, midX - self.x);
    }

    const southY = PVP_ARENA_HEIGHT - 8;
    if (
      !checkProjectileAgainstSpaceBlocks(
        self.x,
        self.y,
        midX,
        southY,
        radius,
        PVP_ARENA_COVER_BLOCKS
      )
    ) {
      return Math.atan2(southY - self.y, midX - self.x);
    }
    return null;
  }

  private isPointNearCoverBlock(
    x: number,
    y: number,
    marginPx: number
  ): boolean {
    for (let i = 0; i < PVP_ARENA_COVER_BLOCKS.length; i += 1) {
      const block = PVP_ARENA_COVER_BLOCKS[i];
      const dx = x - block.x;
      const dy = y - block.y;
      const limit = block.radius + marginPx;
      if (dx * dx + dy * dy <= limit * limit) {
        return true;
      }
    }
    return false;
  }

  private hasClearLineOfSight(
    self: PvpEngineShip,
    opponent: PvpEngineShip
  ): boolean {
    const hit = checkProjectileAgainstSpaceBlocks(
      self.x,
      self.y,
      opponent.x,
      opponent.y,
      PVP_COMBAT_CONFIG.projectileRadius,
      PVP_ARENA_COVER_BLOCKS
    );
    return hit === null;
  }

  private findMostDangerousProjectile(
    self: PvpEngineShip,
    projectiles: readonly PvpEngineProjectile[]
  ): IncomingThreat | null {
    const maxLookaheadSec = this.profile.projectileThreatLookaheadMs / 1000;
    let best: IncomingThreat | null = null;

    for (const proj of projectiles) {
      if (proj.stuck) continue;
      if (proj.ownerSessionId === self.sessionId) continue;

      const speedSq = proj.vx * proj.vx + proj.vy * proj.vy;
      if (speedSq < 1) continue;

      const relX = self.x - proj.x;
      const relY = self.y - proj.y;
      const tClosestSec = (relX * proj.vx + relY * proj.vy) / speedSq;
      if (tClosestSec < 0 || tClosestSec > maxLookaheadSec) continue;

      const closestX = proj.x + proj.vx * tClosestSec;
      const closestY = proj.y + proj.vy * tClosestSec;
      const perpDx = self.x - closestX;
      const perpDy = self.y - closestY;
      const missDist = Math.hypot(perpDx, perpDy);
      const dangerRadius = PVP_PLAYER_RADIUS + proj.radius + 34;

      if (missDist > dangerRadius) continue;

      const timeMs = tClosestSec * 1000;
      if (best && timeMs >= best.timeToClosestMs) continue;

      let dodge = normalizeVector(perpDx, perpDy);
      if (dodge.length <= 0.001) {
        const projDir = normalizeVector(proj.vx, proj.vy);
        dodge = {
          x: -projDir.y * this.strafeSign,
          y: projDir.x * this.strafeSign,
          length: 1,
        };
      }

      const dist = Math.hypot(proj.x - self.x, proj.y - self.y);
      best = {
        projectile: proj,
        dist,
        timeToClosestMs: timeMs,
        angleFromSelf: Math.atan2(proj.y - self.y, proj.x - self.x),
        dodgeX: dodge.x,
        dodgeY: dodge.y,
      };
    }

    return best;
  }

  private findTacticalCoverPoint(
    self: PvpEngineShip,
    opponent: PvpEngineShip
  ): { x: number; y: number } | null {
    let bestPoint: { x: number; y: number } | null = null;
    let bestScore = Infinity;

    for (const block of PVP_ARENA_COVER_BLOCKS) {
      const fromOpp = normalizeVector(block.x - opponent.x, block.y - opponent.y);
      if (fromOpp.length <= 0.001) continue;

      const safeOffset = block.radius + PVP_PLAYER_RADIUS + 46;
      const coverX = clamp(
        block.x + fromOpp.x * safeOffset,
        90,
        PVP_ARENA_WIDTH - 90
      );
      const coverY = clamp(
        block.y + fromOpp.y * safeOffset,
        90,
        PVP_ARENA_HEIGHT - 90
      );

      const distToSelf = Math.hypot(coverX - self.x, coverY - self.y);
      const distToOpp = Math.hypot(coverX - opponent.x, coverY - opponent.y);
      if (distToOpp < 200) continue;

      const score = distToSelf - distToOpp * 0.2;
      if (score < bestScore) {
        bestScore = score;
        bestPoint = { x: coverX, y: coverY };
      }
    }

    return bestPoint;
  }

  private applyObstacleAndWallAvoidance(
    x: number,
    y: number,
    desiredX: number,
    desiredY: number
  ): { x: number; y: number } {
    let steerX = desiredX;
    let steerY = desiredY;

    const wallMargin = 130;
    if (x < wallMargin) steerX += ((wallMargin - x) / wallMargin) * 1.4;
    if (x > PVP_ARENA_WIDTH - wallMargin) {
      steerX -= ((x - (PVP_ARENA_WIDTH - wallMargin)) / wallMargin) * 1.4;
    }
    if (y < wallMargin) steerY += ((wallMargin - y) / wallMargin) * 1.4;
    if (y > PVP_ARENA_HEIGHT - wallMargin) {
      steerY -= ((y - (PVP_ARENA_HEIGHT - wallMargin)) / wallMargin) * 1.4;
    }

    for (const block of PVP_ARENA_COVER_BLOCKS) {
      const dx = x - block.x;
      const dy = y - block.y;
      const dist = Math.hypot(dx, dy);
      const avoidRadius =
        block.radius +
        PVP_PLAYER_RADIUS +
        this.profile.obstacleAvoidanceLookaheadPx;

      if (dist > 0.001 && dist < avoidRadius) {
        const proximity = (avoidRadius - dist) / avoidRadius;
        const nx = dx / dist;
        const ny = dy / dist;
        const tx = -ny * this.strafeSign;
        const ty = nx * this.strafeSign;

        steerX += nx * proximity * 1.65 + tx * proximity * 0.95;
        steerY += ny * proximity * 1.65 + ty * proximity * 0.95;
      }
    }

    const norm = normalizeVector(steerX, steerY);
    if (norm.length <= 0.001) {
      return { x: 0, y: 0 };
    }
    return {
      x: clamp(norm.x, -1, 1),
      y: clamp(norm.y, -1, 1),
    };
  }
}
