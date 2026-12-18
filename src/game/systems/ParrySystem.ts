import Phaser from 'phaser';
import {
  clamp,
  clampDeltaMs,
  computeCooldownProgressPercent,
} from '../../../shared/math';
import { PARRY_DEFAULT_CONFIG } from '../config/ParryConfig';
import { playParryHolyVfx } from '../config/SpaceVfxAndMeteorAssets';
import { PlayerEntity } from '../entities/PlayerEntity';
import {
  IReflectableEnemyProjectile,
  ParryConfigSpec,
  ParryRejectionReason,
  ParryStatus,
  PlayerParryState,
  Vector2D,
} from '../types/GameTypes';

export interface ParryActivationResult {
  readonly activated: boolean;
  readonly rejectionReason: ParryRejectionReason | null;
  readonly state: PlayerParryState;
}

export interface ParryInterceptResult {
  readonly parried: boolean;
  readonly pushedPolygons: number;
}

export interface ParryReflectionResult {
  readonly reflected: boolean;
  readonly reason: 'REFLECTED' | 'OWN_PROJECTILE' | 'WINDOW_NOT_ACTIVE';
}

export interface ParrySystemCallbacks {
  readonly onPerfectParryShockwave: (
    epicenter: Vector2D,
    radiusPx: number,
    pushForce: number
  ) => number;
  readonly onPerfectParryAudio?: () => void;
  readonly onFailedParryAudio?: () => void;
  readonly onStateChanged?: () => void;
}

interface ShockwaveRingEffect {
  x: number;
  y: number;
  maxRadius: number;
  isPerfect: boolean;
  createdAtMs: number;
  durationMs: number;
}

interface ShockwaveParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: number;
  createdAtMs: number;
  durationMs: number;
}

interface FloatingParryBanner {
  textObj: Phaser.GameObjects.Text;
  startY: number;
  createdAtMs: number;
  durationMs: number;
}

/**
 * Sistema modular de Parry / Escudo Perfecto activado con la tecla E.
 * - Ventana perfecta configurable (200 ms por defecto) + enfriamiento configurable (1200 ms).
 * - Intercepta ataques externos válidos (contacto de polígonos hoy, proyectiles enemigos en el futuro)
 *   anulando por completo el daño a HP y detonando una onda de choque geométrica que empuja polígonos.
 * - Independiente del Escudo de Energía de la rama Defensa.
 * - Jamás bloquea daño propio (como explosiones por sobrecalentamiento) ni proyectiles propios.
 * - Mantiene al jugador 100% vulnerable fuera de la ventana perfecta.
 */
export class ParrySystem {
  private readonly scene: Phaser.Scene;
  private readonly config: ParryConfigSpec;
  private readonly callbacks: ParrySystemCallbacks;
  private readonly graphics: Phaser.GameObjects.Graphics;

  private status: ParryStatus = 'READY';
  private windowRemainingMs: number = 0;
  private cooldownRemainingMs: number = 0;
  private perfectBannerRemainingMs: number = 0;

  private perfectParryCount: number = 0;
  private failedAttemptsCount: number = 0;
  private reflectedProjectilesCount: number = 0;
  private lastShockwavePushedCount: number = 0;
  private lastRejectionReason: ParryRejectionReason | null = null;

  private shockwaves: ShockwaveRingEffect[] = [];
  private particles: ShockwaveParticle[] = [];
  private banners: FloatingParryBanner[] = [];

  constructor(
    scene: Phaser.Scene,
    callbacks: ParrySystemCallbacks,
    config: ParryConfigSpec = PARRY_DEFAULT_CONFIG
  ) {
    this.scene = scene;
    this.callbacks = callbacks;
    this.config = config;

    this.graphics = this.scene.add.graphics();
    this.graphics.setDepth(28);
  }

  /**
   * Inicia la ventana perfecta de parry (invocado mediante pulsación única de la tecla E).
   * Bloquea activación en pausa, derrota, ventana ya activa o enfriamiento.
   */
  public tryActivate(
    isPaused: boolean,
    isDefeated: boolean
  ): ParryActivationResult {
    if (isDefeated) {
      this.lastRejectionReason = 'DEFEATED';
      this.callbacks.onStateChanged?.();
      return {
        activated: false,
        rejectionReason: 'DEFEATED',
        state: this.getState(),
      };
    }

    if (isPaused) {
      this.lastRejectionReason = 'PAUSED';
      this.callbacks.onStateChanged?.();
      return {
        activated: false,
        rejectionReason: 'PAUSED',
        state: this.getState(),
      };
    }

    if (this.status === 'WINDOW_ACTIVE') {
      this.lastRejectionReason = 'ALREADY_ACTIVE';
      this.callbacks.onFailedParryAudio?.();
      this.callbacks.onStateChanged?.();
      return {
        activated: false,
        rejectionReason: 'ALREADY_ACTIVE',
        state: this.getState(),
      };
    }

    if (this.status === 'COOLDOWN' || this.status === 'PERFECT_TRIGGERED') {
      this.lastRejectionReason = 'ON_COOLDOWN';
      this.callbacks.onFailedParryAudio?.();
      this.callbacks.onStateChanged?.();
      return {
        activated: false,
        rejectionReason: 'ON_COOLDOWN',
        state: this.getState(),
      };
    }

    this.status = 'WINDOW_ACTIVE';
    this.windowRemainingMs = this.config.perfectWindowMs;
    this.cooldownRemainingMs = 0;
    this.perfectBannerRemainingMs = 0;
    this.lastRejectionReason = null;
    this.callbacks.onStateChanged?.();

    return {
      activated: true,
      rejectionReason: null,
      state: this.getState(),
    };
  }

  public isPerfectWindowActive(): boolean {
    return this.status === 'WINDOW_ACTIVE' && this.windowRemainingMs > 0;
  }

  /**
   * Evalúa si un ataque externo válido que impacta al jugador cae dentro de la ventana perfecta.
   * Si es así, anula completamente el daño a HP, genera la onda de choque y empuja polígonos cercanos.
   * Nunca intercepta daño propio (isExternalAttack = false).
   */
  public tryInterceptIncomingAttack(
    playerPosition: Vector2D,
    isExternalAttack: boolean,
    currentTimeMs: number
  ): ParryInterceptResult {
    if (!isExternalAttack || !this.isPerfectWindowActive()) {
      return { parried: false, pushedPolygons: 0 };
    }

    return this.executePerfectParry(playerPosition, currentTimeMs);
  }

  /**
   * Interfaz preparada para futura reflexión de proyectiles enemigos compatibles.
   * Garantiza que jamás se redirijan proyectiles propios del jugador.
   */
  public tryReflectEnemyProjectile(
    projectile: IReflectableEnemyProjectile,
    playerPosition: Vector2D,
    playerId: string,
    currentTimeMs: number
  ): ParryReflectionResult {
    if (projectile.ownerId === playerId) {
      return { reflected: false, reason: 'OWN_PROJECTILE' };
    }

    if (!this.isPerfectWindowActive()) {
      return { reflected: false, reason: 'WINDOW_NOT_ACTIVE' };
    }

    const projPos = projectile.getPosition();
    const reflectAngle = Math.atan2(
      projPos.y - playerPosition.y,
      projPos.x - playerPosition.x
    );
    projectile.reflectFromParry(playerId, reflectAngle);
    this.reflectedProjectilesCount += 1;
    this.executePerfectParry(playerPosition, currentTimeMs);

    return { reflected: true, reason: 'REFLECTED' };
  }

  private executePerfectParry(
    playerPosition: Vector2D,
    currentTimeMs: number
  ): ParryInterceptResult {
    // Cerrar inmediatamente la ventana activa (jugador vuelve a ser vulnerable tras la onda)
    this.windowRemainingMs = 0;
    this.cooldownRemainingMs = this.config.cooldownMs;
    this.perfectBannerRemainingMs = Math.min(
      this.config.perfectBannerDurationMs,
      this.config.cooldownMs
    );
    this.status = 'PERFECT_TRIGGERED';
    this.perfectParryCount += 1;
    this.lastRejectionReason = null;

    // Empujar polígonos cercanos sin destruirlos automáticamente ni otorgar XP
    const pushedPolygons = this.callbacks.onPerfectParryShockwave(
      playerPosition,
      this.config.shockwaveRadiusPx,
      this.config.shockwavePushForce
    );
    this.lastShockwavePushedCount = pushedPolygons;

    // Generar efectos visuales de onda geométrica, partículas y aviso destacado
    this.spawnPerfectParryVisuals(playerPosition, currentTimeMs);
    this.callbacks.onPerfectParryAudio?.();
    this.callbacks.onStateChanged?.();

    return {
      parried: true,
      pushedPolygons,
    };
  }

  public update(
    player: PlayerEntity,
    currentTimeMs: number,
    deltaMs: number,
    isPaused: boolean,
    isDefeated: boolean
  ): void {
    if (isDefeated) {
      this.handlePlayerDefeated();
      return;
    }

    if (isPaused) {
      return;
    }

    const safeDeltaMs = clampDeltaMs(deltaMs, 100);
    const playerPos = player.getPosition();

    if (this.status === 'WINDOW_ACTIVE') {
      this.windowRemainingMs = Math.max(0, this.windowRemainingMs - safeDeltaMs);
      if (this.windowRemainingMs <= 0) {
        // La ventana expiró sin recibir ataque -> intento fallido y entra en enfriamiento
        this.failedAttemptsCount += 1;
        this.status = 'COOLDOWN';
        this.cooldownRemainingMs = this.config.cooldownMs;
        this.spawnFailedParryVisual(playerPos, player.getHullRadius(), currentTimeMs);
        this.callbacks.onFailedParryAudio?.();
        this.callbacks.onStateChanged?.();
      }
    } else if (
      this.status === 'PERFECT_TRIGGERED' ||
      this.status === 'COOLDOWN'
    ) {
      this.cooldownRemainingMs = Math.max(
        0,
        this.cooldownRemainingMs - safeDeltaMs
      );

      if (this.status === 'PERFECT_TRIGGERED') {
        this.perfectBannerRemainingMs = Math.max(
          0,
          this.perfectBannerRemainingMs - safeDeltaMs
        );
        if (this.perfectBannerRemainingMs <= 0 && this.cooldownRemainingMs > 0) {
          this.status = 'COOLDOWN';
          this.callbacks.onStateChanged?.();
        }
      }

      if (this.cooldownRemainingMs <= 0) {
        this.cooldownRemainingMs = 0;
        this.perfectBannerRemainingMs = 0;
        this.status = 'READY';
        this.callbacks.onStateChanged?.();
      }
    }

    this.renderEffects(player, currentTimeMs, safeDeltaMs);
  }

  public handlePlayerDefeated(): void {
    if (this.status !== 'READY') {
      this.windowRemainingMs = 0;
      this.perfectBannerRemainingMs = 0;
      this.status = 'COOLDOWN';
      this.cooldownRemainingMs = this.config.cooldownMs;
    }
    this.clearVisuals();
  }

  public getConfig(): ParryConfigSpec {
    return this.config;
  }

  public getState(): PlayerParryState {
    const cooldownProgressPercent =
      this.status === 'READY' || this.status === 'WINDOW_ACTIVE'
        ? 100
        : computeCooldownProgressPercent(
            this.cooldownRemainingMs,
            this.config.cooldownMs
          );

    return {
      status: this.status,
      perfectWindowMs: this.config.perfectWindowMs,
      windowRemainingMs: Math.round(this.windowRemainingMs),
      cooldownMs: this.config.cooldownMs,
      cooldownRemainingMs: Math.round(this.cooldownRemainingMs),
      perfectBannerRemainingMs: Math.round(this.perfectBannerRemainingMs),
      cooldownProgressPercent,
      perfectParryCount: this.perfectParryCount,
      failedAttemptsCount: this.failedAttemptsCount,
      reflectedProjectilesCount: this.reflectedProjectilesCount,
      lastShockwavePushedCount: this.lastShockwavePushedCount,
      shockwaveRadiusPx: this.config.shockwaveRadiusPx,
      shockwavePushForce: this.config.shockwavePushForce,
      lastRejectionReason: this.lastRejectionReason,
    };
  }

  private spawnPerfectParryVisuals(
    position: Vector2D,
    currentTimeMs: number
  ): void {
    this.shockwaves.push({
      x: position.x,
      y: position.y,
      maxRadius: this.config.shockwaveRadiusPx,
      isPerfect: true,
      createdAtMs: currentTimeMs,
      durationMs: this.config.shockwaveVisualDurationMs,
    });

    const particleCount = 14;
    for (let i = 0; i < particleCount; i++) {
      const angle = (i * Math.PI * 2) / particleCount + (Math.random() - 0.5) * 0.18;
      const speed = 220 + Math.random() * 190;
      this.particles.push({
        x: position.x + Math.cos(angle) * 26,
        y: position.y + Math.sin(angle) * 26,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 3.5 + Math.random() * 3,
        color: i % 2 === 0 ? 0xfef08a : 0x38bdf8,
        createdAtMs: currentTimeMs,
        durationMs: 360,
      });
    }

    const bannerText = this.scene.add.text(
      position.x,
      position.y - 48,
      'PARRY PERFECTO',
      {
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: '15px',
        fontStyle: 'bold',
        color: '#fef08a',
        stroke: '#020617',
        strokeThickness: 4,
      }
    );
    bannerText.setOrigin(0.5, 0.5);
    bannerText.setDepth(35);

    playParryHolyVfx(this.scene, position.x, position.y, { scale: 2.35 });

    this.banners.push({
      textObj: bannerText,
      startY: position.y - 48,
      createdAtMs: currentTimeMs,
      durationMs: 880,
    });
  }

  private spawnFailedParryVisual(
    position: Vector2D,
    hullRadius: number,
    currentTimeMs: number
  ): void {
    this.shockwaves.push({
      x: position.x,
      y: position.y,
      maxRadius: hullRadius + 24,
      isPerfect: false,
      createdAtMs: currentTimeMs,
      durationMs: 180,
    });
  }

  private renderEffects(
    player: PlayerEntity,
    currentTimeMs: number,
    deltaMs: number
  ): void {
    this.graphics.clear();

    const pos = player.getPosition();
    const hullRadius = player.getHullRadius();

    // 1. Visual activo durante la ventana perfecta de 200ms (anillo geométrico dorado-blanco)
    if (this.status === 'WINDOW_ACTIVE' && this.windowRemainingMs > 0) {
      const ratio = clamp(
        this.windowRemainingMs / Math.max(1, this.config.perfectWindowMs),
        0,
        1
      );
      const stanceRadius = hullRadius + 14;
      const rot = currentTimeMs * 0.015;

      this.graphics.fillStyle(0xfef08a, 0.18 * ratio + 0.08);
      this.graphics.fillCircle(pos.x, pos.y, stanceRadius);

      this.graphics.lineStyle(3.5, 0xfef08a, 0.95);
      this.graphics.strokeCircle(pos.x, pos.y, stanceRadius);

      // Prisma hexagonal luminoso rotando alrededor del tanque durante la ventana
      const hexPts: Phaser.Math.Vector2[] = [];
      for (let i = 0; i < 6; i++) {
        const a = rot + (i * Math.PI) / 3;
        hexPts.push(
          new Phaser.Math.Vector2(
            pos.x + Math.cos(a) * (stanceRadius + 6),
            pos.y + Math.sin(a) * (stanceRadius + 6)
          )
        );
      }
      this.graphics.lineStyle(2.2, 0xffffff, 0.9);
      this.graphics.strokePoints(hexPts, true);
    }

    // 2. Ondas de choque geométricas circulares + octogonales
    this.shockwaves = this.shockwaves.filter(
      (w) => currentTimeMs - w.createdAtMs < w.durationMs
    );

    for (const wave of this.shockwaves) {
      const progress = clamp(
        (currentTimeMs - wave.createdAtMs) / wave.durationMs,
        0,
        1
      );
      const easeOut = 1 - Math.pow(1 - progress, 3);
      const alpha = (1 - progress) * 0.95;
      const currentRadius = wave.maxRadius * easeOut;

      if (wave.isPerfect) {
        // Destello inicial potente
        if (progress < 0.35) {
          const flashAlpha = (1 - progress / 0.35) * 0.72;
          this.graphics.fillStyle(0xffffff, flashAlpha);
          this.graphics.fillCircle(
            wave.x,
            wave.y,
            Math.max(20, wave.maxRadius * 0.38 * (1 - progress))
          );
        }

        // Relleno circular sutil dorado-cian
        this.graphics.fillStyle(0xfacc15, alpha * 0.14);
        this.graphics.fillCircle(wave.x, wave.y, currentRadius);

        // Anillo circular principal de la onda de choque
        this.graphics.lineStyle(4.5 * (1 - progress * 0.45), 0xfef08a, alpha);
        this.graphics.strokeCircle(wave.x, wave.y, currentRadius);

        // Anillo interior geométrico octogonal
        const octRadius = currentRadius * 0.76;
        const octPts: Phaser.Math.Vector2[] = [];
        for (let i = 0; i < 8; i++) {
          const a = (i * Math.PI) / 4 + progress * 0.45;
          octPts.push(
            new Phaser.Math.Vector2(
              wave.x + Math.cos(a) * octRadius,
              wave.y + Math.sin(a) * octRadius
            )
          );
        }
        this.graphics.lineStyle(2.5, 0x38bdf8, alpha * 0.9);
        this.graphics.strokePoints(octPts, true);
      } else {
        // Disipación tenue cuando el intento de parry falla
        this.graphics.lineStyle(1.8, 0x94a3b8, alpha * 0.6);
        this.graphics.strokeCircle(wave.x, wave.y, currentRadius);
      }
    }

    // 3. Partículas geométricas radiales del Parry Perfecto
    const dtSec = deltaMs / 1000;
    const remainingParticles: ShockwaveParticle[] = [];
    for (const p of this.particles) {
      const elapsed = currentTimeMs - p.createdAtMs;
      if (elapsed >= p.durationMs) continue;

      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
      p.vx *= 0.94;
      p.vy *= 0.94;

      const progress = clamp(elapsed / p.durationMs, 0, 1);
      const alpha = (1 - progress) * 0.95;
      const sz = Math.max(1.5, p.size * (1 - progress * 0.55));

      this.graphics.fillStyle(p.color, alpha);
      this.graphics.fillPoints(
        [
          new Phaser.Math.Vector2(p.x, p.y - sz),
          new Phaser.Math.Vector2(p.x + sz, p.y),
          new Phaser.Math.Vector2(p.x, p.y + sz),
          new Phaser.Math.Vector2(p.x - sz, p.y),
        ],
        true
      );
      remainingParticles.push(p);
    }
    this.particles = remainingParticles;

    // 4. Avisos flotantes "PARRY PERFECTO"
    const remainingBanners: FloatingParryBanner[] = [];
    for (const b of this.banners) {
      const elapsed = currentTimeMs - b.createdAtMs;
      if (elapsed >= b.durationMs) {
        b.textObj.destroy();
        continue;
      }
      const progress = clamp(elapsed / b.durationMs, 0, 1);
      b.textObj.setY(b.startY - progress * 32);
      b.textObj.setAlpha(1 - Math.pow(progress, 1.8));
      remainingBanners.push(b);
    }
    this.banners = remainingBanners;
  }

  private clearVisuals(): void {
    this.shockwaves = [];
    this.particles = [];
    for (const b of this.banners) {
      b.textObj.destroy();
    }
    this.banners = [];
    this.graphics.clear();
  }

  public destroy(): void {
    this.clearVisuals();
    this.graphics.destroy();
  }
}
