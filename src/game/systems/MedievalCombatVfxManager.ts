/**
 * ARENA MEDIEVAL — GESTOR MODULAR DE VFX DE COMBATE
 *
 * Responsabilidades:
 * 1. Reproducir secuencias verificadas de VFX (`rogue_skill1..5` + `punch_swoosh`,
 *    `shield_hit`, `hit_parry_holy`, `buff_up`) sincronizadas con armas, combos y fases.
 * 2. Dibujar estelas de arma (Weapon Trails) activas únicamente durante `ACTIVE`.
 * 3. Gestionar impactos confirmados (`HIT_LANDED`), chispas, bloqueos (`HIT_BLOCKED`),
 *    rotura de guardia (`GUARD_BROKEN`), ondas de choque, polvo de movimiento, estela
 *    de esquiva, auras de carga (Arco / Fuerte / Especial) y destellos de flecha.
 * 4. Deduplicar eventos por `(sessionId, attackId, comboStep, eventType)` y limpiar
 *    inmediatamente cualquier VFX en curso al terminar, interrumpirse o morir.
 * 5. Escalar automáticamente densidad de partículas y segmentos en móvil sin perder
 *    legibilidad táctica del combate.
 */

import Phaser from 'phaser';
import {
  getMedievalWeaponSpec,
  type MedievalAttackKind,
  type MedievalBowChargeTier,
  type MedievalWeaponId,
} from '../../../shared/config/MedievalArenaConfig';
import {
  ensureMedievalVfxAnimations,
  MEDIEVAL_VERIFIED_VFX_CATALOG,
} from '../config/MedievalAssetsConfig';
import {
  playEvolutionBuffUpVfx,
  playParryHolyVfx,
  playPunchSwooshVfx,
  playShieldHitVfx,
} from '../config/SpaceVfxAndMeteorAssets';
import { isMobileFeedbackDevice } from './MobileFeedback';
import {
  MedievalVfxDeduplicator,
  getMedievalVfxQualityBudget,
  resolveMedievalMoveChoreography,
  type MedievalVfxAnimPresetId,
  type MedievalVfxQualityBudget,
  type MedievalVfxQualityTier,
} from './MedievalCombatAnimationSystem';

export {
  MedievalVfxDeduplicator,
  getMedievalVfxQualityBudget,
  type MedievalVfxQualityBudget,
  type MedievalVfxQualityTier,
};

interface TrailSample {
  tipX: number;
  tipY: number;
  baseX: number;
  baseY: number;
  color: number;
  width: number;
  createdAtMs: number;
}

interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: number;
  size: number;
  ageMs: number;
  lifeMs: number;
}

interface DustParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  maxRadius: number;
  color: number;
  alpha: number;
  ageMs: number;
  lifeMs: number;
}

interface ShockwaveRing {
  x: number;
  y: number;
  startRadius: number;
  endRadius: number;
  color: number;
  lineWidth: number;
  ageMs: number;
  lifeMs: number;
}

export class MedievalCombatVfxManager {
  private readonly scene: Phaser.Scene;
  private readonly budget: MedievalVfxQualityBudget;
  private readonly deduplicator = new MedievalVfxDeduplicator();

  private readonly trailGraphics: Phaser.GameObjects.Graphics;
  private readonly particleGraphics: Phaser.GameObjects.Graphics;
  private readonly groundGraphics: Phaser.GameObjects.Graphics;

  private readonly trailsBySession = new Map<string, TrailSample[]>();
  private readonly chargeAuraBySession = new Map<
    string,
    { sprite: Phaser.GameObjects.Sprite; mode: string }
  >();
  private readonly lastDodgeGhostAtBySession = new Map<string, number>();
  private readonly activeOneShotSprites = new Set<Phaser.GameObjects.Sprite>();

  private readonly sparks: SparkParticle[] = [];
  private readonly dust: DustParticle[] = [];
  private readonly shockwaves: ShockwaveRing[] = [];
  private destroyed = false;

  constructor(scene: Phaser.Scene, forceQuality?: MedievalVfxQualityTier) {
    this.scene = scene;
    const isMobile =
      isMobileFeedbackDevice() ||
      (typeof window !== 'undefined' &&
        Math.min(window.innerWidth, window.innerHeight) <= 760);
    const tier: MedievalVfxQualityTier =
      forceQuality ?? (isMobile ? 'MOBILE' : 'HIGH');
    this.budget = getMedievalVfxQualityBudget(tier);

    this.groundGraphics = scene.add.graphics().setDepth(16);
    this.trailGraphics = scene.add.graphics().setDepth(28);
    this.particleGraphics = scene.add.graphics().setDepth(37);

    ensureMedievalVfxAnimations(scene);
  }

  public getQualityTier(): MedievalVfxQualityTier {
    return this.budget.tier;
  }

  // ============================================================================
  // ESTELA DE ARMA (WEAPON TRAIL) — ACTIVA EXCLUSIVAMENTE EN FASE `ACTIVE`
  // ============================================================================

  public updateWeaponTrailSample(params: {
    sessionId: string;
    active: boolean;
    tipWorldX: number;
    tipWorldY: number;
    baseWorldX: number;
    baseWorldY: number;
    color: number;
    width: number;
    nowMs: number;
  }): void {
    if (this.destroyed) return;
    if (!params.active) {
      const existing = this.trailsBySession.get(params.sessionId);
      if (existing && existing.length > 0) {
        // Dejar decaer rápidamente al salir de ACTIVE (120 ms máx.)
        const cutoff = params.nowMs - 95;
        while (existing.length > 0 && existing[0].createdAtMs < cutoff) {
          existing.shift();
        }
        if (existing.length === 0) {
          this.trailsBySession.delete(params.sessionId);
        }
      }
      return;
    }

    let list = this.trailsBySession.get(params.sessionId);
    if (!list) {
      list = [];
      this.trailsBySession.set(params.sessionId, list);
    }

    const last = list[list.length - 1];
    if (
      !last ||
      Math.hypot(params.tipWorldX - last.tipX, params.tipWorldY - last.tipY) >= 4
    ) {
      list.push({
        tipX: params.tipWorldX,
        tipY: params.tipWorldY,
        baseX: params.baseWorldX,
        baseY: params.baseWorldY,
        color: params.color,
        width: params.width,
        createdAtMs: params.nowMs,
      });
      if (list.length > this.budget.maxTrailSamples) {
        list.shift();
      }
    }
  }

  public clearGladiatorOngoingVfx(sessionId: string): void {
    this.trailsBySession.delete(sessionId);
    this.stopChargeAura(sessionId);
    this.lastDodgeGhostAtBySession.delete(sessionId);
  }

  // ============================================================================
  // AURA DE CARGA ACTIVA (ARCO TENSO / PREPARACIÓN FUERTE / ESPECIAL)
  // ============================================================================

  public syncChargeAura(params: {
    sessionId: string;
    active: boolean;
    x: number;
    y: number;
    tint: number;
    scale: number;
    mode: string;
  }): void {
    if (this.destroyed) return;
    const existing = this.chargeAuraBySession.get(params.sessionId);

    if (!params.active) {
      if (existing) {
        if (existing.sprite.active) existing.sprite.destroy();
        this.chargeAuraBySession.delete(params.sessionId);
      }
      return;
    }

    const spec = MEDIEVAL_VERIFIED_VFX_CATALOG.energyCharge;
    ensureMedievalVfxAnimations(this.scene);
    if (
      !this.scene.anims.exists(spec.animKey) ||
      !this.scene.textures.exists(spec.frames[0].key)
    ) {
      return;
    }

    if (existing && existing.sprite.active) {
      existing.sprite.setPosition(params.x, params.y);
      existing.sprite.setScale(params.scale);
      existing.sprite.setTint(params.tint);
      existing.mode = params.mode;
      return;
    }

    const sprite = this.scene.add.sprite(params.x, params.y, spec.frames[0].key);
    sprite.setOrigin(0.5, 0.5);
    sprite.setScale(params.scale);
    sprite.setDepth(26);
    sprite.setAlpha(0.76);
    sprite.setBlendMode(Phaser.BlendModes.ADD);
    sprite.setTint(params.tint);
    sprite.play(spec.animKey);
    this.chargeAuraBySession.set(params.sessionId, {
      sprite,
      mode: params.mode,
    });
  }

  private stopChargeAura(sessionId: string): void {
    const existing = this.chargeAuraBySession.get(sessionId);
    if (existing) {
      if (existing.sprite.active) existing.sprite.destroy();
      this.chargeAuraBySession.delete(sessionId);
    }
  }

  // ============================================================================
  // VFX DE SWING / ATAQUE SINCRONIZADO POR ARMA, COMBO Y VARIACIÓN
  // ============================================================================

  public spawnAttackSwingVfx(params: {
    sessionId: string;
    weaponId: MedievalWeaponId;
    attackKind: MedievalAttackKind;
    comboStep: number;
    attackId: number;
    x: number;
    y: number;
    angleRad: number;
    chargeTier?: MedievalBowChargeTier;
    nowMs: number;
  }): boolean {
    if (this.destroyed) return false;
    const dedupKey = `swing:${params.sessionId}:${params.attackId}:${params.comboStep}:${params.attackKind}`;
    if (!this.deduplicator.shouldTrigger(dedupKey, params.nowMs)) {
      return false;
    }

    const weaponSpec = getMedievalWeaponSpec(params.weaponId);
    const moveSpec = weaponSpec.moves[params.attackKind] ?? weaponSpec.moves.NORMAL;
    const resolved = resolveMedievalMoveChoreography({
      weaponId: params.weaponId,
      attackKind: params.attackKind,
      comboStep: params.comboStep,
      attackId: params.attackId,
      attackPhase: 'ACTIVE',
      bowChargeTier: params.chargeTier,
    });

    const { move, flipVfxY } = resolved;
    const tint = moveSpec.vfxColorNumber;

    // 1. Disparo visual principal según el preset de movimiento
    this.playPresetSprite({
      preset: move.vfxPreset,
      x: params.x,
      y: params.y,
      angleRad: params.angleRad,
      offsetPx: move.vfxOffsetPx,
      scale: move.vfxScaleMultiplier,
      tint,
      flipY: flipVfxY,
      depth: params.attackKind === 'SPECIAL' ? 34 : 32,
    });

    // 2. Capas secundarias distintivas para Especiales y Pesados (sin saturar móvil)
    if (params.attackKind === 'SPECIAL') {
      if (params.weaponId === 'WAR_MACE') {
        this.spawnShockwave(
          params.x,
          params.y,
          18,
          weaponSpec.reachPx + moveSpec.reachBonusPx,
          0xfbbf24,
          6,
          360
        );
        this.spawnShockwave(
          params.x,
          params.y,
          10,
          (weaponSpec.reachPx + moveSpec.reachBonusPx) * 0.72,
          0xfef3c7,
          3.5,
          280
        );
        this.spawnDustBurst(params.x, params.y, 12, 1.25);
      } else if (params.weaponId === 'ROYAL_HALBERD') {
        // Barrido circular 360° en doble dirección
        this.playPresetSprite({
          preset: 'WIDE_SWEEP',
          x: params.x,
          y: params.y,
          angleRad: params.angleRad + Math.PI,
          offsetPx: 22,
          scale: move.vfxScaleMultiplier * 0.92,
          tint: 0xfde68a,
          flipY: !flipVfxY,
          depth: 33,
        });
        this.spawnShockwave(
          params.x,
          params.y,
          24,
          weaponSpec.reachPx + moveSpec.reachBonusPx,
          0xf59e0b,
          4.5,
          310
        );
      } else if (params.weaponId === 'HUNTER_BOW') {
        // Abanico de 3 destellos de salida para Salva de Tres Flechas
        for (const offsetDeg of [-11, 0, 11]) {
          const rad = params.angleRad + (offsetDeg * Math.PI) / 180;
          this.spawnDirectionalSparks(
            params.x + Math.cos(rad) * 26,
            params.y + Math.sin(rad) * 26,
            rad,
            0xa3e635,
            4,
            190
          );
        }
      } else if (this.budget.enableSecondaryBurst) {
        playEvolutionBuffUpVfx(this.scene, params.x, params.y, {
          scale: 0.72,
          depth: 29,
        });
      }
    } else if (params.attackKind === 'HEAVY') {
      if (move.hasShockwave) {
        const ringX = params.x + Math.cos(params.angleRad) * (move.vfxOffsetPx * 0.65);
        const ringY = params.y + Math.sin(params.angleRad) * (move.vfxOffsetPx * 0.65);
        this.spawnShockwave(ringX, ringY, 12, 62, tint, 3.5, 220);
      }
      if (params.weaponId === 'HUNTER_BOW') {
        // Retroceso de aire + destello perforante en la boca del arco
        this.spawnDirectionalSparks(
          params.x + Math.cos(params.angleRad) * 32,
          params.y + Math.sin(params.angleRad) * 32,
          params.angleRad,
          0xa3e635,
          8,
          260
        );
      } else {
        this.spawnDustBurst(params.x, params.y, 5, 0.85);
      }
    } else if (params.weaponId === 'HUNTER_BOW') {
      const tierColor =
        params.chargeTier === 'FULL'
          ? 0xa3e635
          : params.chargeTier === 'MEDIUM'
            ? 0xfbbf24
            : 0xfef3c7;
      this.spawnDirectionalSparks(
        params.x + Math.cos(params.angleRad) * 28,
        params.y + Math.sin(params.angleRad) * 28,
        params.angleRad,
        tierColor,
        params.chargeTier === 'FULL' ? 7 : 4,
        params.chargeTier === 'FULL' ? 240 : 160
      );
    }

    return true;
  }

  // ============================================================================
  // IMPACTOS CONFIRMADOS (`HIT_LANDED`, `HIT_BLOCKED`, `GUARD_BROKEN`, MURO)
  // Nunca se invocan cuando un ataque falla.
  // ============================================================================

  public spawnConfirmedHitImpact(params: {
    targetSessionId: string;
    attackerSessionId: string;
    weaponId: MedievalWeaponId;
    attackKind: MedievalAttackKind;
    attackId: number;
    comboStep: number;
    x: number;
    y: number;
    angleRad: number;
    chargeTier?: MedievalBowChargeTier;
    pierced?: boolean;
    nowMs: number;
  }): boolean {
    if (this.destroyed) return false;
    const dedupKey = `hit:${params.attackerSessionId}:${params.targetSessionId}:${params.attackId}:${params.comboStep}`;
    if (!this.deduplicator.shouldTrigger(dedupKey, params.nowMs)) {
      return false;
    }

    const weaponSpec = getMedievalWeaponSpec(params.weaponId);
    const moveSpec = weaponSpec.moves[params.attackKind] ?? weaponSpec.moves.NORMAL;
    const isStrong =
      params.attackKind === 'HEAVY' ||
      params.attackKind === 'SPECIAL' ||
      params.chargeTier === 'FULL' ||
      Boolean(params.pierced);

    // 1. Sprite de impacto verificado según tipo de golpe
    if (isStrong) {
      this.playAnimSprite(
        MEDIEVAL_VERIFIED_VFX_CATALOG.heavyHitBurst.animKey,
        MEDIEVAL_VERIFIED_VFX_CATALOG.heavyHitBurst.frames[0].key,
        params.x,
        params.y,
        {
          rotation: params.angleRad,
          scale: params.attackKind === 'SPECIAL' ? 1.05 : 0.88,
          tint: moveSpec.vfxColorNumber,
          depth: 36,
          blendMode: Phaser.BlendModes.ADD,
        }
      );
      playParryHolyVfx(this.scene, params.x, params.y, {
        scale: params.attackKind === 'SPECIAL' ? 2.1 : 1.75,
        depth: 37,
      });
    } else if (
      params.weaponId === 'DAGGER_GLADIATOR' ||
      params.weaponId === 'SWORD_IRON'
    ) {
      this.playAnimSprite(
        MEDIEVAL_VERIFIED_VFX_CATALOG.crossSlash.animKey,
        MEDIEVAL_VERIFIED_VFX_CATALOG.crossSlash.frames[0].key,
        params.x,
        params.y,
        {
          rotation: params.angleRad,
          scale: 0.62,
          tint: moveSpec.vfxColorNumber,
          depth: 36,
          blendMode: Phaser.BlendModes.ADD,
        }
      );
    } else {
      playParryHolyVfx(this.scene, params.x, params.y, {
        scale: 1.45,
        depth: 36,
      });
    }

    // 2. Chispas direccionales y anillo de choque en golpes pesados/especiales/perforantes
    const sparkCount =
      params.attackKind === 'SPECIAL'
        ? 14
        : params.attackKind === 'HEAVY' || params.pierced
          ? 11
          : 7;
    this.spawnDirectionalSparks(
      params.x,
      params.y,
      params.angleRad,
      moveSpec.vfxColorNumber,
      sparkCount,
      isStrong ? 290 : 200
    );

    if (isStrong) {
      this.spawnShockwave(
        params.x,
        params.y,
        10,
        params.attackKind === 'SPECIAL' ? 72 : 54,
        moveSpec.vfxColorNumber,
        3.5,
        210
      );
    }

    return true;
  }

  public spawnBlockedImpact(params: {
    x: number;
    y: number;
    angleRad: number;
    weaponId: MedievalWeaponId;
    pierced?: boolean;
  }): void {
    if (this.destroyed) return;
    playShieldHitVfx(this.scene, params.x, params.y, {
      scale: params.pierced ? 1.45 : 1.25,
      tint: params.pierced ? 0xa3e635 : 0xfde047,
      depth: 36,
    });
    // Chispas metálicas reflejadas contra el atacante
    this.spawnDirectionalSparks(
      params.x,
      params.y,
      params.angleRad + Math.PI,
      0xfef08a,
      8,
      230
    );
    this.spawnShockwave(params.x, params.y, 12, 46, 0xfde047, 2.8, 175);
  }

  public spawnGuardBrokenBurst(x: number, y: number): void {
    if (this.destroyed) return;
    playParryHolyVfx(this.scene, x, y, { scale: 2.8, depth: 38 });
    this.spawnShockwave(x, y, 16, 92, 0xf87171, 5.5, 320);
    this.spawnShockwave(x, y, 8, 60, 0xfef08a, 3, 240);
    this.spawnRadialSparks(x, y, 0xf87171, 16, 260);
  }

  public spawnDodgeEffect(params: {
    sessionId: string;
    x: number;
    y: number;
    angleRad: number;
  }): void {
    if (this.destroyed) return;
    playPunchSwooshVfx(this.scene, params.x, params.y, params.angleRad + Math.PI, {
      scale: 1.15,
      offsetPx: 14,
      depth: 25,
    });
    this.spawnShockwave(params.x, params.y, 10, 44, 0x38bdf8, 2.5, 190);
    this.spawnDustBurst(params.x, params.y, 6, 0.9);
  }

  public spawnDodgeGhost(params: {
    sessionId: string;
    x: number;
    y: number;
    rotation: number;
    bodyTextureKey: string;
    nowMs: number;
  }): void {
    if (this.destroyed || !this.budget.enableDodgeGhosts) return;
    const lastAt = this.lastDodgeGhostAtBySession.get(params.sessionId) ?? 0;
    if (params.nowMs - lastAt < this.budget.dodgeGhostIntervalMs) return;
    this.lastDodgeGhostAtBySession.set(params.sessionId, params.nowMs);

    if (!this.scene.textures.exists(params.bodyTextureKey)) return;
    const ghost = this.scene.add.image(params.x, params.y, params.bodyTextureKey);
    ghost.setRotation(params.rotation);
    ghost.setScale(1.02);
    ghost.setDepth(21);
    ghost.setAlpha(0.45);
    ghost.setTint(0x38bdf8);
    ghost.setBlendMode(Phaser.BlendModes.ADD);

    this.scene.tweens.add({
      targets: ghost,
      alpha: 0,
      scale: 0.85,
      duration: 210,
      ease: 'Quad.easeOut',
      onComplete: () => {
        if (ghost.active) ghost.destroy();
      },
    });
  }

  public spawnArrowWallImpact(x: number, y: number, angleRad: number): void {
    if (this.destroyed) return;
    this.spawnDirectionalSparks(x, y, angleRad + Math.PI, 0xe7e5e4, 6, 170);
    this.spawnDustBurst(x, y, 4, 0.65);
  }

  public spawnRespawnOrVictoryAura(x: number, y: number, scale = 1.35): void {
    if (this.destroyed) return;
    playEvolutionBuffUpVfx(this.scene, x, y, { scale, depth: 36 });
    this.spawnShockwave(x, y, 14, 72, 0xfbbf24, 3.5, 340);
  }

  public spawnBowChargeInterruptedEffect(x: number, y: number): void {
    if (this.destroyed) return;
    this.spawnShockwave(x, y, 10, 40, 0xf87171, 2.5, 180);
    this.spawnRadialSparks(x, y, 0xfca5a5, 7, 170);
  }

  public spawnFootstepDust(x: number, y: number, intensity = 0.6): void {
    if (this.destroyed) return;
    const count = this.budget.tier === 'MOBILE' ? 1 : intensity > 0.7 ? 2 : 1;
    this.spawnDustBurst(x, y, count, 0.45 + intensity * 0.4);
  }

  // ============================================================================
  // ACTUALIZACIÓN FRAME-A-FRAME (RENDERIZADO POOLED DE TRAILS, CHISPAS, POLVO, ONDAS)
  // ============================================================================

  public update(nowMs: number, dtSec: number): void {
    if (this.destroyed) return;
    const dtMs = Math.min(50, Math.max(1, dtSec * 1000));

    // 1. Renderizar Weapon Trails
    this.trailGraphics.clear();
    const trailCutoff = nowMs - 165;
    for (const [sessionId, samples] of this.trailsBySession.entries()) {
      while (samples.length > 0 && samples[0].createdAtMs < trailCutoff) {
        samples.shift();
      }
      if (samples.length < 2) {
        if (samples.length === 0) this.trailsBySession.delete(sessionId);
        continue;
      }

      for (let i = 1; i < samples.length; i += 1) {
        const a = samples[i - 1];
        const b = samples[i];
        const ratio = i / (samples.length - 1);
        const ageFactor = Math.max(0, 1 - (nowMs - b.createdAtMs) / 165);
        const alpha = ratio * ageFactor * 0.62;
        if (alpha <= 0.02) continue;

        // Cuchilla rellena suave entre tip y base
        this.trailGraphics.fillStyle(b.color, alpha * 0.52);
        this.trailGraphics.beginPath();
        this.trailGraphics.moveTo(a.baseX, a.baseY);
        this.trailGraphics.lineTo(a.tipX, a.tipY);
        this.trailGraphics.lineTo(b.tipX, b.tipY);
        this.trailGraphics.lineTo(b.baseX, b.baseY);
        this.trailGraphics.closePath();
        this.trailGraphics.fillPath();

        // Filo exterior luminoso
        this.trailGraphics.lineStyle(
          Math.max(1.5, b.width * 0.28 * ratio),
          0xffffff,
          alpha * 0.85
        );
        this.trailGraphics.lineBetween(a.tipX, a.tipY, b.tipX, b.tipY);
      }
    }

    // 2. Renderizar polvo de suelo y ondas expansivas
    this.groundGraphics.clear();

    for (let i = this.dust.length - 1; i >= 0; i -= 1) {
      const p = this.dust[i];
      p.ageMs += dtMs;
      if (p.ageMs >= p.lifeMs) {
        this.dust.splice(i, 1);
        continue;
      }
      const prog = p.ageMs / p.lifeMs;
      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
      p.vx *= 0.92;
      p.vy *= 0.92;
      const rad = p.radius + (p.maxRadius - p.radius) * prog;
      const alpha = p.alpha * (1 - prog);
      this.groundGraphics.fillStyle(p.color, alpha);
      this.groundGraphics.fillCircle(p.x, p.y, rad);
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i -= 1) {
      const sw = this.shockwaves[i];
      sw.ageMs += dtMs;
      if (sw.ageMs >= sw.lifeMs) {
        this.shockwaves.splice(i, 1);
        continue;
      }
      const prog = sw.ageMs / sw.lifeMs;
      const eased = 1 - Math.pow(1 - prog, 2.4);
      const rad = sw.startRadius + (sw.endRadius - sw.startRadius) * eased;
      const alpha = (1 - prog) * 0.85;
      this.groundGraphics.lineStyle(
        Math.max(1, sw.lineWidth * (1 - prog * 0.65)),
        sw.color,
        alpha
      );
      this.groundGraphics.strokeCircle(sw.x, sw.y, rad);
    }

    // 3. Renderizar chispas de impacto
    this.particleGraphics.clear();
    for (let i = this.sparks.length - 1; i >= 0; i -= 1) {
      const s = this.sparks[i];
      s.ageMs += dtMs;
      if (s.ageMs >= s.lifeMs) {
        this.sparks.splice(i, 1);
        continue;
      }
      const prog = s.ageMs / s.lifeMs;
      const prevX = s.x;
      const prevY = s.y;
      s.x += s.vx * dtSec;
      s.y += s.vy * dtSec;
      s.vx *= 0.9;
      s.vy *= 0.9;
      const alpha = 1 - prog;
      this.particleGraphics.lineStyle(
        Math.max(1.2, s.size * (1 - prog * 0.5)),
        s.color,
        alpha
      );
      this.particleGraphics.lineBetween(prevX, prevY, s.x, s.y);
      this.particleGraphics.fillStyle(0xffffff, alpha * 0.9);
      this.particleGraphics.fillCircle(s.x, s.y, Math.max(1, s.size * 0.45));
    }
  }

  public destroy(): void {
    this.destroyed = true;
    this.deduplicator.clear();
    this.trailsBySession.clear();
    this.lastDodgeGhostAtBySession.clear();
    for (const entry of this.chargeAuraBySession.values()) {
      if (entry.sprite.active) entry.sprite.destroy();
    }
    this.chargeAuraBySession.clear();
    for (const sprite of this.activeOneShotSprites) {
      if (sprite.active) sprite.destroy();
    }
    this.activeOneShotSprites.clear();
    this.sparks.length = 0;
    this.dust.length = 0;
    this.shockwaves.length = 0;
    if (this.trailGraphics.active) this.trailGraphics.destroy();
    if (this.particleGraphics.active) this.particleGraphics.destroy();
    if (this.groundGraphics.active) this.groundGraphics.destroy();
  }

  // ============================================================================
  // HELPERS INTERNOS DE REPRODUCCIÓN DE SPRITES Y PARTÍCULAS
  // ============================================================================

  private playPresetSprite(params: {
    preset: MedievalVfxAnimPresetId;
    x: number;
    y: number;
    angleRad: number;
    offsetPx: number;
    scale: number;
    tint: number;
    flipY: boolean;
    depth: number;
  }): void {
    const sx = params.x + Math.cos(params.angleRad) * params.offsetPx;
    const sy = params.y + Math.sin(params.angleRad) * params.offsetPx;

    switch (params.preset) {
      case 'CRESCENT_SLASH':
        this.playAnimSprite(
          MEDIEVAL_VERIFIED_VFX_CATALOG.crescentSlash.animKey,
          MEDIEVAL_VERIFIED_VFX_CATALOG.crescentSlash.frames[0].key,
          sx,
          sy,
          {
            rotation: params.angleRad,
            scale: params.scale,
            tint: params.tint,
            flipY: params.flipY,
            depth: params.depth,
            blendMode: Phaser.BlendModes.ADD,
          }
        );
        break;
      case 'WIDE_SWEEP':
        this.playAnimSprite(
          MEDIEVAL_VERIFIED_VFX_CATALOG.wideSweep.animKey,
          MEDIEVAL_VERIFIED_VFX_CATALOG.wideSweep.frames[0].key,
          sx,
          sy,
          {
            rotation: params.angleRad,
            scale: params.scale,
            tint: params.tint,
            flipY: params.flipY,
            depth: params.depth,
            blendMode: Phaser.BlendModes.ADD,
          }
        );
        break;
      case 'CROSS_SLASH':
        this.playAnimSprite(
          MEDIEVAL_VERIFIED_VFX_CATALOG.crossSlash.animKey,
          MEDIEVAL_VERIFIED_VFX_CATALOG.crossSlash.frames[0].key,
          sx,
          sy,
          {
            rotation: params.angleRad,
            scale: params.scale,
            tint: params.tint,
            flipY: params.flipY,
            depth: params.depth,
            blendMode: Phaser.BlendModes.ADD,
          }
        );
        break;
      case 'THRUST_PIERCE':
      case 'BOW_PIERCE':
        this.playAnimSprite(
          MEDIEVAL_VERIFIED_VFX_CATALOG.thrustPierce.animKey,
          MEDIEVAL_VERIFIED_VFX_CATALOG.thrustPierce.frames[0].key,
          sx,
          sy,
          {
            rotation: params.angleRad,
            scale: params.scale,
            tint: params.tint,
            flipY: params.flipY,
            depth: params.depth,
            blendMode: Phaser.BlendModes.ADD,
          }
        );
        break;
      case 'SLAM_IMPACT':
        this.playAnimSprite(
          MEDIEVAL_VERIFIED_VFX_CATALOG.slamImpact.animKey,
          MEDIEVAL_VERIFIED_VFX_CATALOG.slamImpact.frames[0].key,
          sx,
          sy,
          {
            rotation: params.angleRad,
            scale: params.scale,
            tint: params.tint,
            flipY: params.flipY,
            depth: params.depth,
            blendMode: Phaser.BlendModes.ADD,
          }
        );
        break;
      case 'BOW_SHOT':
      case 'BOW_VOLLEY':
        playPunchSwooshVfx(this.scene, params.x, params.y, params.angleRad, {
          scale: params.scale * 1.15,
          offsetPx: params.offsetPx * 0.85,
          depth: params.depth,
        });
        break;
      case 'PUNCH_SWOOSH':
      default:
        playPunchSwooshVfx(this.scene, params.x, params.y, params.angleRad, {
          scale: params.scale,
          offsetPx: params.offsetPx,
          depth: params.depth,
        });
        break;
    }
  }

  private playAnimSprite(
    animKey: string,
    firstFrameKey: string,
    x: number,
    y: number,
    options: {
      rotation?: number;
      scale?: number;
      tint?: number;
      flipY?: boolean;
      depth?: number;
      alpha?: number;
      blendMode?: Phaser.BlendModes;
    }
  ): Phaser.GameObjects.Sprite | null {
    ensureMedievalVfxAnimations(this.scene);
    if (
      !this.scene.anims.exists(animKey) ||
      !this.scene.textures.exists(firstFrameKey)
    ) {
      return null;
    }

    const sprite = this.scene.add.sprite(x, y, firstFrameKey);
    sprite.setOrigin(0.5, 0.5);
    sprite.setRotation(options.rotation ?? 0);
    sprite.setScale(options.scale ?? 1);
    sprite.setFlipY(Boolean(options.flipY));
    sprite.setDepth(options.depth ?? 33);
    sprite.setAlpha(options.alpha ?? 0.94);
    sprite.setBlendMode(options.blendMode ?? Phaser.BlendModes.ADD);
    if (typeof options.tint === 'number') {
      sprite.setTint(options.tint);
    }

    this.activeOneShotSprites.add(sprite);
    sprite.once(Phaser.Animations.Events.ANIMATION_COMPLETE, () => {
      this.activeOneShotSprites.delete(sprite);
      if (sprite.active) sprite.destroy();
    });
    sprite.play(animKey);
    return sprite;
  }

  private spawnDirectionalSparks(
    x: number,
    y: number,
    baseAngleRad: number,
    color: number,
    baseCount: number,
    baseSpeed: number
  ): void {
    const scaledCount = Math.max(
      2,
      Math.round(baseCount * this.budget.sparkCountScale)
    );
    for (let i = 0; i < scaledCount; i += 1) {
      if (this.sparks.length >= this.budget.maxActiveSparks) {
        this.sparks.shift();
      }
      const spread = (i / Math.max(1, scaledCount - 1) - 0.5) * 1.45;
      const jitter = ((i * 73) % 19) * 0.014 - 0.13;
      const ang = baseAngleRad + spread + jitter;
      const spd = baseSpeed * (0.65 + ((i * 37) % 11) * 0.055);
      this.sparks.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        color,
        size: 2.2 + (i % 3) * 0.75,
        ageMs: 0,
        lifeMs: 170 + (i % 4) * 35,
      });
    }
  }

  private spawnRadialSparks(
    x: number,
    y: number,
    color: number,
    baseCount: number,
    baseSpeed: number
  ): void {
    const scaledCount = Math.max(
      4,
      Math.round(baseCount * this.budget.sparkCountScale)
    );
    for (let i = 0; i < scaledCount; i += 1) {
      if (this.sparks.length >= this.budget.maxActiveSparks) {
        this.sparks.shift();
      }
      const ang = (i / scaledCount) * Math.PI * 2;
      const spd = baseSpeed * (0.7 + (i % 3) * 0.18);
      this.sparks.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        color,
        size: 2.5 + (i % 2) * 0.8,
        ageMs: 0,
        lifeMs: 210 + (i % 3) * 40,
      });
    }
  }

  private spawnDustBurst(
    x: number,
    y: number,
    baseCount: number,
    scale: number
  ): void {
    const count = Math.max(1, Math.round(baseCount * this.budget.sparkCountScale));
    for (let i = 0; i < count; i += 1) {
      if (this.dust.length >= this.budget.maxActiveDust) {
        this.dust.shift();
      }
      const ang = (i / count) * Math.PI * 2 + (x + y) * 0.03;
      const spd = (24 + (i % 3) * 18) * scale;
      this.dust.push({
        x: x + Math.cos(ang) * 4,
        y: y + Math.sin(ang) * 4,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        radius: 3 * scale,
        maxRadius: 11 * scale,
        color: 0xd6c7b2,
        alpha: 0.32,
        ageMs: 0,
        lifeMs: 260 + (i % 3) * 55,
      });
    }
  }

  private spawnShockwave(
    x: number,
    y: number,
    startRadius: number,
    endRadius: number,
    color: number,
    lineWidth: number,
    lifeMs: number
  ): void {
    if (this.shockwaves.length >= this.budget.maxActiveShockwaves) {
      this.shockwaves.shift();
    }
    this.shockwaves.push({
      x,
      y,
      startRadius,
      endRadius,
      color,
      lineWidth,
      ageMs: 0,
      lifeMs,
    });
  }
}
