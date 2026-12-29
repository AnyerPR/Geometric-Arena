import Phaser from 'phaser';
import { type PolygonType, type Vector2D } from '../types/GameTypes';
import { POLYGON_ARCHETYPES } from '../config/PolygonConfig';
import { ENEMY_ARCHETYPES } from '../config/EnemyConfig';
import { type EnemyArchetypeId } from '../types/GameTypes';
import {
  playParryHolyVfx,
  playPunchSwooshVfx,
  playShieldHitVfx,
} from '../config/SpaceVfxAndMeteorAssets';

interface PolygonDestructionBurst {
  x: number;
  y: number;
  sides: number;
  baseRadius: number;
  strokeColor: number;
  coreColor: number;
  createdAtMs: number;
  durationMs: number;
}

interface EnemyDestructionBurst {
  x: number;
  y: number;
  baseRadius: number;
  strokeColor: number;
  coreColor: number;
  createdAtMs: number;
  durationMs: number;
}

interface GeometricExplosionEffect {
  x: number;
  y: number;
  maxRadius: number;
  primaryColor: number;
  strokeColor: number;
  createdAtMs: number;
  durationMs: number;
}

interface ImpactFlashEffect {
  x: number;
  y: number;
  baseRadius: number;
  color: number;
  createdAtMs: number;
  durationMs: number;
}

interface MuzzleFlashEffect {
  x: number;
  y: number;
  angleRad: number;
  color: number;
  createdAtMs: number;
  durationMs: number;
}

interface ShockwaveRingEffect {
  x: number;
  y: number;
  maxRadius: number;
  color: number;
  innerOctagon: boolean;
  initialFlash: boolean;
  createdAtMs: number;
  durationMs: number;
}

interface KineticParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: number;
  drag: number;
  diamond: boolean;
  createdAtMs: number;
  durationMs: number;
}

interface FloatingCombatLabel {
  textObj: Phaser.GameObjects.Text;
  startY: number;
  risePx: number;
  createdAtMs: number;
  durationMs: number;
}

interface ShipMeleeSlashEffect {
  x: number;
  y: number;
  angleRad: number;
  rangePx: number;
  halfArcRad: number;
  color: number;
  createdAtMs: number;
  durationMs: number;
}

interface TacticalStunBlastEffect {
  x: number;
  y: number;
  radiusPx: number;
  color: number;
  isMine: boolean;
  seed: number;
  createdAtMs: number;
  durationMs: number;
}

const MAX_PARTICLES = 180;
const MAX_BURSTS = 52;
const MAX_FLOATING_LABELS = 30;

/**
 * Sistema modular de efectos visuales, partículas, explosiones geométricas,
 * ondas de choque y etiquetas flotantes para el modo ONLINE_COOP.
 * Reconstruye la misma calidad visual del modo OFFLINE a partir de eventos
 * autoritativos compactos del servidor (nunca enviando partículas por red).
 */
export class OnlineVfxSystem {
  private readonly scene: Phaser.Scene;
  private readonly underGraphics: Phaser.GameObjects.Graphics;
  private readonly overGraphics: Phaser.GameObjects.Graphics;

  private readonly polygonBursts: PolygonDestructionBurst[] = [];
  private readonly enemyBursts: EnemyDestructionBurst[] = [];
  private readonly geometricExplosions: GeometricExplosionEffect[] = [];
  private readonly impactFlashes: ImpactFlashEffect[] = [];
  private readonly muzzleFlashes: MuzzleFlashEffect[] = [];
  private readonly shockwaves: ShockwaveRingEffect[] = [];
  private readonly particles: KineticParticle[] = [];
  private readonly floatingLabels: FloatingCombatLabel[] = [];
  private readonly shipMeleeSlashes: ShipMeleeSlashEffect[] = [];
  private readonly tacticalStunBlasts: TacticalStunBlastEffect[] = [];

  private destroyed: boolean = false;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;

    this.underGraphics = this.scene.add.graphics();
    this.underGraphics.setDepth(17);

    this.overGraphics = this.scene.add.graphics();
    this.overGraphics.setDepth(29);
  }

  public spawnMuzzleFlash(
    x: number,
    y: number,
    angleRad: number,
    color: number,
    nowMs: number
  ): void {
    if (this.destroyed) return;
    if (this.muzzleFlashes.length >= MAX_BURSTS) {
      this.muzzleFlashes.shift();
    }
    this.muzzleFlashes.push({
      x,
      y,
      angleRad,
      color,
      createdAtMs: nowMs,
      durationMs: 95,
    });
  }

  public spawnProjectileImpact(
    x: number,
    y: number,
    radius: number,
    color: number,
    nowMs: number
  ): void {
    if (this.destroyed) return;
    if (this.impactFlashes.length >= MAX_BURSTS) {
      this.impactFlashes.shift();
    }
    this.impactFlashes.push({
      x,
      y,
      baseRadius: Math.max(4, radius),
      color,
      createdAtMs: nowMs,
      durationMs: 175,
    });

    for (let i = 0; i < 4; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 75 + Math.random() * 115;
      this.pushParticle({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 2 + Math.random() * 1.8,
        color: i === 0 ? 0xffffff : color,
        drag: 0.9,
        diamond: false,
        createdAtMs: nowMs,
        durationMs: 210,
      });
    }
  }

  public spawnPolygonDestruction(
    x: number,
    y: number,
    polygonType: PolygonType,
    xpAwarded: number,
    showXpLabel: boolean,
    nowMs: number
  ): void {
    if (this.destroyed) return;
    const spec = POLYGON_ARCHETYPES[polygonType] ?? POLYGON_ARCHETYPES.SQUARE;
    if (this.polygonBursts.length >= MAX_BURSTS) {
      this.polygonBursts.shift();
    }
    this.polygonBursts.push({
      x,
      y,
      sides: spec.sides,
      baseRadius: spec.radius,
      strokeColor: spec.strokeColor,
      coreColor: spec.coreColor,
      createdAtMs: nowMs,
      durationMs: 320,
    });

    const shardCount = spec.sides + 4;
    for (let i = 0; i < shardCount; i++) {
      const angle = (i * Math.PI * 2) / shardCount + (Math.random() - 0.5) * 0.35;
      const speed = 95 + Math.random() * 135;
      this.pushParticle({
        x: x + Math.cos(angle) * (spec.radius * 0.45),
        y: y + Math.sin(angle) * (spec.radius * 0.45),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 3 + Math.random() * 2.6,
        color: i % 2 === 0 ? spec.strokeColor : spec.coreColor,
        drag: 0.92,
        diamond: true,
        createdAtMs: nowMs,
        durationMs: 340,
      });
    }

    if (showXpLabel && xpAwarded > 0) {
      this.spawnFloatingLabel(
        x,
        y - 10,
        `+${xpAwarded} XP`,
        '#38bdf8',
        '13px',
        26,
        760,
        nowMs
      );
    }
  }

  public spawnEnemyDestruction(
    x: number,
    y: number,
    archetypeId: EnemyArchetypeId,
    xpAwarded: number,
    showXpLabel: boolean,
    nowMs: number
  ): void {
    if (this.destroyed) return;
    const spec =
      ENEMY_ARCHETYPES[archetypeId] ?? ENEMY_ARCHETYPES.SENTINEL_SCOUT;

    if (this.enemyBursts.length >= MAX_BURSTS) {
      this.enemyBursts.shift();
    }
    this.enemyBursts.push({
      x,
      y,
      baseRadius: spec.radius,
      strokeColor: spec.strokeColor,
      coreColor: spec.coreColor,
      createdAtMs: nowMs,
      durationMs: 440,
    });

    const fragmentCount = 14;
    for (let i = 0; i < fragmentCount; i++) {
      const angle = (i * Math.PI * 2) / fragmentCount + (Math.random() - 0.5) * 0.3;
      const speed = 135 + Math.random() * 190;
      this.pushParticle({
        x: x + Math.cos(angle) * (spec.radius * 0.4),
        y: y + Math.sin(angle) * (spec.radius * 0.4),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 3.5 + Math.random() * 3.5,
        color: i % 3 === 0 ? 0xffffff : i % 2 === 0 ? spec.strokeColor : spec.coreColor,
        drag: 0.93,
        diamond: i % 2 === 0,
        createdAtMs: nowMs,
        durationMs: 420,
      });
    }

    if (showXpLabel && xpAwarded > 0) {
      this.spawnFloatingLabel(
        x,
        y - 14,
        `+${xpAwarded} XP · ${spec.displayName}`,
        '#fbbf24',
        '13px',
        34,
        960,
        nowMs
      );
    }
  }

  public spawnGeometricExplosion(
    x: number,
    y: number,
    maxRadius: number,
    primaryColor: number,
    strokeColor: number,
    nowMs: number
  ): void {
    if (this.destroyed) return;
    if (this.geometricExplosions.length >= MAX_BURSTS) {
      this.geometricExplosions.shift();
    }
    this.geometricExplosions.push({
      x,
      y,
      maxRadius: Math.max(42, maxRadius),
      primaryColor,
      strokeColor,
      createdAtMs: nowMs,
      durationMs: 360,
    });

    for (let i = 0; i < 10; i++) {
      const angle = (i * Math.PI * 2) / 10 + (Math.random() - 0.5) * 0.25;
      const speed = 140 + Math.random() * 180;
      this.pushParticle({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 3 + Math.random() * 2.5,
        color: i % 2 === 0 ? strokeColor : 0xfef08a,
        drag: 0.92,
        diamond: true,
        createdAtMs: nowMs,
        durationMs: 340,
      });
    }
  }

  public spawnPerfectParry(
    x: number,
    y: number,
    maxRadius: number,
    showBanner: boolean,
    nowMs: number
  ): void {
    if (this.destroyed) return;
    playParryHolyVfx(this.scene, x, y, { scale: 2.35 });
    this.pushShockwave({
      x,
      y,
      maxRadius,
      color: 0xfef08a,
      innerOctagon: true,
      initialFlash: true,
      createdAtMs: nowMs,
      durationMs: 420,
    });

    const particleCount = 14;
    for (let i = 0; i < particleCount; i++) {
      const angle = (i * Math.PI * 2) / particleCount + (Math.random() - 0.5) * 0.18;
      const speed = 220 + Math.random() * 190;
      this.pushParticle({
        x: x + Math.cos(angle) * 26,
        y: y + Math.sin(angle) * 26,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 3.5 + Math.random() * 2.5,
        color: i % 2 === 0 ? 0xfef08a : 0x38bdf8,
        drag: 0.92,
        diamond: true,
        createdAtMs: nowMs,
        durationMs: 360,
      });
    }

    if (showBanner) {
      this.spawnFloatingLabel(
        x,
        y - 48,
        'PARRY PERFECTO',
        '#fef08a',
        '15px',
        32,
        880,
        nowMs
      );
    }
  }

  public spawnFailedParry(
    x: number,
    y: number,
    radius: number,
    nowMs: number
  ): void {
    if (this.destroyed) return;
    this.pushShockwave({
      x,
      y,
      maxRadius: Math.max(38, radius),
      color: 0xfb7185,
      innerOctagon: false,
      initialFlash: false,
      createdAtMs: nowMs,
      durationMs: 200,
    });
  }

  public spawnOverheatExplosion(
    x: number,
    y: number,
    showBanner: boolean,
    nowMs: number
  ): void {
    if (this.destroyed) return;
    this.spawnGeometricExplosion(x, y, 64, 0xef4444, 0xf97316, nowMs);

    for (let i = 0; i < 12; i++) {
      const angle = (i * Math.PI * 2) / 12 + (Math.random() - 0.5) * 0.35;
      const speed = 95 + Math.random() * 145;
      this.pushParticle({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 2.5 + Math.random() * 2.5,
        color: i % 2 === 0 ? 0xf97316 : 0xef4444,
        drag: 0.93,
        diamond: false,
        createdAtMs: nowMs,
        durationMs: 350,
      });
    }

    if (showBanner) {
      this.spawnFloatingLabel(
        x,
        y - 34,
        'CAÑÓN SOBRECARGADO',
        '#fb7185',
        '13px',
        28,
        950,
        nowMs
      );
    }
  }

  public spawnEvolutionBurst(
    x: number,
    y: number,
    color: number,
    evolutionName: string,
    showBanner: boolean,
    nowMs: number
  ): void {
    if (this.destroyed) return;
    this.pushShockwave({
      x,
      y,
      maxRadius: 115,
      color,
      innerOctagon: true,
      initialFlash: true,
      createdAtMs: nowMs,
      durationMs: 560,
    });

    for (let i = 0; i < 16; i++) {
      const angle = (i * Math.PI * 2) / 16;
      const speed = 130 + Math.random() * 140;
      this.pushParticle({
        x: x + Math.cos(angle) * 20,
        y: y + Math.sin(angle) * 20,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 3 + Math.random() * 2.5,
        color: i % 2 === 0 ? color : 0xffffff,
        drag: 0.93,
        diamond: true,
        createdAtMs: nowMs,
        durationMs: 460,
      });
    }

    if (showBanner) {
      this.spawnFloatingLabel(
        x,
        y - 54,
        `¡EVOLUCIÓN! · ${evolutionName.toUpperCase()}`,
        '#fde047',
        '14px',
        34,
        1250,
        nowMs
      );
    }
  }

  public spawnEmpPulse(
    x: number,
    y: number,
    radiusPx: number,
    nowMs: number
  ): void {
    if (this.destroyed) return;
    this.pushShockwave({
      x,
      y,
      maxRadius: Math.max(120, radiusPx),
      color: 0x38bdf8,
      innerOctagon: true,
      initialFlash: true,
      createdAtMs: nowMs,
      durationMs: 480,
    });

    for (let i = 0; i < 14; i++) {
      const angle = (i * Math.PI * 2) / 14;
      const speed = 190 + Math.random() * 160;
      this.pushParticle({
        x: x + Math.cos(angle) * 24,
        y: y + Math.sin(angle) * 24,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 3 + Math.random() * 2,
        color: i % 2 === 0 ? 0x38bdf8 : 0xe0f2fe,
        drag: 0.92,
        diamond: true,
        createdAtMs: nowMs,
        durationMs: 360,
      });
    }
  }

  public spawnShockwave(
    x: number,
    y: number,
    maxRadius: number,
    color: number,
    durationMs: number,
    nowMs: number
  ): void {
    if (this.destroyed) return;
    this.pushShockwave({
      x,
      y,
      maxRadius,
      color,
      innerOctagon: false,
      initialFlash: false,
      createdAtMs: nowMs,
      durationMs,
    });
  }

  public spawnThrusterSpark(
    x: number,
    y: number,
    vx: number,
    vy: number,
    color: number,
    radius: number,
    durationMs: number,
    nowMs: number
  ): void {
    if (this.destroyed) return;
    this.pushParticle({
      x,
      y,
      vx,
      vy,
      radius,
      color,
      drag: 0.93,
      diamond: false,
      createdAtMs: nowMs,
      durationMs,
    });
  }

  public spawnShieldAbsorb(
    x: number,
    y: number,
    absorbedAmount: number,
    shieldBroken: boolean,
    showLabel: boolean,
    nowMs: number
  ): void {
    if (this.destroyed) return;
    playShieldHitVfx(this.scene, x, y, {
      scale: shieldBroken ? 1.4 : 1.15,
      tint: shieldBroken ? 0xfde047 : undefined,
    });
    this.pushShockwave({
      x,
      y,
      maxRadius: shieldBroken ? 96 : 62,
      color: shieldBroken ? 0xfde047 : 0x34d399,
      innerOctagon: shieldBroken,
      initialFlash: shieldBroken,
      createdAtMs: nowMs,
      durationMs: shieldBroken ? 360 : 240,
    });
    if (showLabel && absorbedAmount > 0) {
      this.spawnFloatingLabel(
        x,
        y - 40,
        shieldBroken
          ? `ESCUDO ROTO (-${absorbedAmount})`
          : `ESCUDO -${absorbedAmount}`,
        shieldBroken ? '#fde047' : '#34d399',
        '13px',
        26,
        820,
        nowMs
      );
    }
  }

  public spawnMeteoriteDestruction(
    x: number,
    y: number,
    radiusPx: number,
    color: 'BROWN' | 'GREY',
    lootLabel: string | null,
    showLabel: boolean,
    nowMs: number
  ): void {
    if (this.destroyed) return;
    const primaryRock = color === 'BROWN' ? 0xb45309 : 0x94a3b8;
    const accentRock = color === 'BROWN' ? 0xf59e0b : 0x38bdf8;
    const shardCount = Math.max(8, Math.min(18, Math.round(radiusPx * 0.35)));

    this.pushShockwave({
      x,
      y,
      maxRadius: Math.max(42, radiusPx * 2.1),
      color: accentRock,
      innerOctagon: radiusPx >= 30,
      initialFlash: true,
      createdAtMs: nowMs,
      durationMs: 360,
    });

    for (let i = 0; i < shardCount; i += 1) {
      const angle = (i * Math.PI * 2) / shardCount + (Math.random() - 0.5) * 0.4;
      const speed = 95 + Math.random() * 175;
      this.pushParticle({
        x: x + Math.cos(angle) * (radiusPx * 0.35),
        y: y + Math.sin(angle) * (radiusPx * 0.35),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 2.8 + Math.random() * 3.4,
        color: i % 3 === 0 ? accentRock : i % 2 === 0 ? primaryRock : 0xe2e8f0,
        drag: 0.92,
        diamond: i % 2 === 0,
        createdAtMs: nowMs,
        durationMs: 390,
      });
    }

    if (showLabel && lootLabel) {
      this.spawnFloatingLabel(
        x,
        y - Math.max(18, radiusPx * 0.65),
        lootLabel,
        color === 'GREY' ? '#38bdf8' : '#fbbf24',
        '13px',
        34,
        1050,
        nowMs
      );
    }
  }

  public spawnShipMeleeSlash(
    x: number,
    y: number,
    angleRad: number,
    rangePx: number,
    color: number,
    nowMs: number,
    halfArcRad = 0.94
  ): void {
    if (this.destroyed) return;
    if (this.shipMeleeSlashes.length >= MAX_BURSTS) {
      this.shipMeleeSlashes.shift();
    }
    const clampedRange = Math.max(48, rangePx);
    const clampedHalfArc = Math.max(0.25, Math.min(Math.PI * 0.65, halfArcRad));
    this.shipMeleeSlashes.push({
      x,
      y,
      angleRad,
      rangePx: clampedRange,
      halfArcRad: clampedHalfArc,
      color,
      createdAtMs: nowMs,
      durationMs: 240,
    });

    for (let i = 0; i < 10; i++) {
      const t = i / 9 - 0.5;
      const a = angleRad + t * clampedHalfArc * 2;
      const dist = clampedRange * (0.45 + Math.random() * 0.45);
      const speed = 115 + Math.random() * 125;
      this.pushParticle({
        x: x + Math.cos(a) * dist,
        y: y + Math.sin(a) * dist,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        radius: 2.2 + Math.random() * 2.2,
        color: i % 3 === 0 ? 0xffffff : color,
        drag: 0.89,
        diamond: true,
        createdAtMs: nowMs,
        durationMs: 220,
      });
    }
  }

  public spawnTacticalStunBlast(
    x: number,
    y: number,
    radiusPx: number,
    color: number,
    isMine: boolean,
    nowMs: number
  ): void {
    if (this.destroyed) return;
    const effectiveRadius = Math.max(90, radiusPx);
    this.pushShockwave({
      x,
      y,
      maxRadius: effectiveRadius,
      color,
      innerOctagon: true,
      initialFlash: true,
      createdAtMs: nowMs,
      durationMs: 420,
    });

    if (this.tacticalStunBlasts.length >= MAX_BURSTS) {
      this.tacticalStunBlasts.shift();
    }
    this.tacticalStunBlasts.push({
      x,
      y,
      radiusPx: effectiveRadius,
      color,
      isMine,
      seed: Math.random() * 100,
      createdAtMs: nowMs,
      durationMs: 390,
    });

    const sparkCount = isMine ? 16 : 14;
    for (let i = 0; i < sparkCount; i++) {
      const a = (i * Math.PI * 2) / sparkCount + (Math.random() - 0.5) * 0.25;
      const speed = 165 + Math.random() * 180;
      this.pushParticle({
        x: x + Math.cos(a) * 18,
        y: y + Math.sin(a) * 18,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        radius: 2.8 + Math.random() * 2.4,
        color: i % 3 === 0 ? 0xffffff : color,
        drag: 0.91,
        diamond: true,
        createdAtMs: nowMs,
        durationMs: 340,
      });
    }
  }

  public spawnPilotComboFinisher(
    x: number,
    y: number,
    angleRad: number,
    rangePx: number,
    color: number,
    showLabel: boolean,
    nowMs: number
  ): void {
    if (this.destroyed) return;
    playPunchSwooshVfx(this.scene, x, y, angleRad, {
      scale: 1.75,
      offsetPx: Math.max(22, rangePx * 0.45),
    });
    const hitX = x + Math.cos(angleRad) * Math.max(22, rangePx * 0.6);
    const hitY = y + Math.sin(angleRad) * Math.max(22, rangePx * 0.6);

    if (this.shipMeleeSlashes.length >= MAX_BURSTS) {
      this.shipMeleeSlashes.shift();
    }
    this.shipMeleeSlashes.push({
      x,
      y,
      angleRad,
      rangePx: Math.max(46, rangePx),
      halfArcRad: 1.15,
      color,
      createdAtMs: nowMs,
      durationMs: 260,
    });

    this.pushShockwave({
      x: hitX,
      y: hitY,
      maxRadius: Math.max(54, rangePx * 0.9),
      color,
      innerOctagon: false,
      initialFlash: true,
      createdAtMs: nowMs,
      durationMs: 280,
    });

    for (let i = 0; i < 14; i++) {
      const a = angleRad + (Math.random() - 0.5) * 1.9;
      const speed = 135 + Math.random() * 175;
      this.pushParticle({
        x: hitX,
        y: hitY,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        radius: 2.6 + Math.random() * 2.2,
        color: i % 2 === 0 ? 0xfef08a : color,
        drag: 0.9,
        diamond: true,
        createdAtMs: nowMs,
        durationMs: 290,
      });
    }

    if (showLabel) {
      this.spawnFloatingLabel(
        hitX,
        hitY - 28,
        '★ GOLPE FUERTE',
        '#fde047',
        '13px',
        26,
        680,
        nowMs
      );
    }
  }

  public spawnFloatingLabel(
    x: number,
    y: number,
    text: string,
    colorHex: string,
    fontSize: string,
    risePx: number,
    durationMs: number,
    nowMs: number
  ): void {
    if (this.destroyed) return;
    while (this.floatingLabels.length >= MAX_FLOATING_LABELS) {
      const oldest = this.floatingLabels.shift();
      oldest?.textObj.destroy();
    }
    const textObj = this.scene.add.text(x, y, text, {
      fontFamily: '"JetBrains Mono", monospace',
      fontSize,
      fontStyle: 'bold',
      color: colorHex,
      stroke: '#020617',
      strokeThickness: 3.5,
    });
    textObj.setOrigin(0.5, 0.5);
    textObj.setDepth(35);

    this.floatingLabels.push({
      textObj,
      startY: y,
      risePx,
      createdAtMs: nowMs,
      durationMs,
    });
  }

  /**
   * Dibuja en el frame actual los efectos continuos por tanque (Sobrecarga Cinética,
   * carga del Cañón Devastador, Escudo de Energía rotatorio, postura de Parry y medidor térmico)
   * más todas las explosiones, fragmentos, ondas y etiquetas activas.
   */
  public beginFrame(): void {
    if (this.destroyed) return;
    this.underGraphics.clear();
    this.overGraphics.clear();
  }

  public drawTankKineticOverdrive(
    pos: Vector2D,
    vel: Vector2D,
    aimAngle: number,
    hullRadius: number,
    nowMs: number,
    emitSparks: boolean
  ): void {
    const speed = Math.hypot(vel.x, vel.y);
    const headingAngle = speed > 18 ? Math.atan2(vel.y, vel.x) : aimAngle;
    const rearAngle = headingAngle + Math.PI;
    const pulse = 0.78 + Math.sin(nowMs * 0.024) * 0.22;

    this.underGraphics.fillStyle(0x06b6d4, 0.14 * pulse);
    this.underGraphics.fillCircle(pos.x, pos.y, hullRadius + 10 + pulse * 4);

    const hexPts: Phaser.Math.Vector2[] = [];
    const rot = nowMs * 0.0055;
    for (let i = 0; i < 6; i++) {
      const a = rot + (i * Math.PI) / 3;
      hexPts.push(
        new Phaser.Math.Vector2(
          pos.x + Math.cos(a) * (hullRadius + 9),
          pos.y + Math.sin(a) * (hullRadius + 9)
        )
      );
    }
    this.overGraphics.lineStyle(2.2, 0x22d3ee, 0.85 * pulse);
    this.overGraphics.strokePoints(hexPts, true);

    const perpX = -Math.sin(headingAngle);
    const perpY = Math.cos(headingAngle);
    const thrusterOffsets = [-hullRadius * 0.48, hullRadius * 0.48];
    const flameLength = 18 + Math.min(22, speed * 0.045) + pulse * 8;

    for (const lateral of thrusterOffsets) {
      const baseX = pos.x + Math.cos(rearAngle) * (hullRadius * 0.78) + perpX * lateral;
      const baseY = pos.y + Math.sin(rearAngle) * (hullRadius * 0.78) + perpY * lateral;
      const tipX = baseX + Math.cos(rearAngle) * flameLength;
      const tipY = baseY + Math.sin(rearAngle) * flameLength;
      const wing = 5.5;

      this.underGraphics.fillStyle(0x22d3ee, 0.85);
      this.underGraphics.fillTriangle(
        baseX + perpX * wing,
        baseY + perpY * wing,
        baseX - perpX * wing,
        baseY - perpY * wing,
        tipX,
        tipY
      );

      this.underGraphics.fillStyle(0xecfeff, 0.92);
      this.underGraphics.fillTriangle(
        baseX + perpX * (wing * 0.48),
        baseY + perpY * (wing * 0.48),
        baseX - perpX * (wing * 0.48),
        baseY - perpY * (wing * 0.48),
        baseX + Math.cos(rearAngle) * (flameLength * 0.62),
        baseY + Math.sin(rearAngle) * (flameLength * 0.62)
      );

      if (emitSparks) {
        const spread = (Math.random() - 0.5) * 0.45;
        const sparkSpeed = 95 + Math.random() * 85;
        this.spawnThrusterSpark(
          pos.x + Math.cos(rearAngle) * (hullRadius + 4) + perpX * lateral,
          pos.y + Math.sin(rearAngle) * (hullRadius + 4) + perpY * lateral,
          Math.cos(rearAngle + spread) * sparkSpeed,
          Math.sin(rearAngle + spread) * sparkSpeed,
          0x22d3ee,
          2.5 + Math.random() * 2,
          250,
          nowMs
        );
      }
    }
  }

  public drawTankDevastatorCharge(
    pos: Vector2D,
    hullRadius: number,
    aimAngle: number,
    chargeProgress: number,
    nowMs: number
  ): void {
    const progress = Phaser.Math.Clamp(chargeProgress, 0, 1);
    const muzzleReach = hullRadius + 28;
    const muzzleX = pos.x + Math.cos(aimAngle) * muzzleReach;
    const muzzleY = pos.y + Math.sin(aimAngle) * muzzleReach;
    const orbRadius = 5 + progress * 17;

    const beamLength = 150 + progress * 190;
    this.overGraphics.lineStyle(1.5 + progress * 1.5, 0xc084fc, 0.25 + progress * 0.45);
    this.overGraphics.beginPath();
    this.overGraphics.moveTo(muzzleX, muzzleY);
    this.overGraphics.lineTo(
      muzzleX + Math.cos(aimAngle) * beamLength,
      muzzleY + Math.sin(aimAngle) * beamLength
    );
    this.overGraphics.strokePath();

    const outerConvergeRadius = Math.max(orbRadius + 4, (1 - progress) * 44 + orbRadius);
    const rot = nowMs * 0.01;
    const hexPts: Phaser.Math.Vector2[] = [];
    for (let i = 0; i < 6; i++) {
      const a = rot + (i * Math.PI) / 3;
      hexPts.push(
        new Phaser.Math.Vector2(
          muzzleX + Math.cos(a) * outerConvergeRadius,
          muzzleY + Math.sin(a) * outerConvergeRadius
        )
      );
    }
    this.overGraphics.lineStyle(2.5, 0xd8b4fe, 0.75 + progress * 0.25);
    this.overGraphics.strokePoints(hexPts, true);

    this.overGraphics.fillStyle(0x9333ea, 0.32 + progress * 0.4);
    this.overGraphics.fillCircle(muzzleX, muzzleY, orbRadius * 1.35);
    this.overGraphics.fillStyle(0xc084fc, 0.9);
    this.overGraphics.fillCircle(muzzleX, muzzleY, orbRadius);
    this.overGraphics.fillStyle(0xffffff, 0.95);
    this.overGraphics.fillCircle(muzzleX, muzzleY, orbRadius * 0.48);
  }

  public drawTankEnergyShield(
    pos: Vector2D,
    hullRadius: number,
    shieldCurrent: number,
    shieldMax: number,
    nowMs: number
  ): void {
    const ratio = shieldMax > 0 ? Phaser.Math.Clamp(shieldCurrent / shieldMax, 0, 1) : 1;
    const shieldRadius = hullRadius + 20;
    const rot = nowMs * 0.0012;

    this.overGraphics.fillStyle(0x10b981, 0.1 + ratio * 0.1);
    this.overGraphics.fillCircle(pos.x, pos.y, shieldRadius);

    const octPts: Phaser.Math.Vector2[] = [];
    for (let i = 0; i < 8; i++) {
      const a = rot + (i * Math.PI) / 4;
      octPts.push(
        new Phaser.Math.Vector2(
          pos.x + Math.cos(a) * shieldRadius,
          pos.y + Math.sin(a) * shieldRadius
        )
      );
    }
    this.overGraphics.lineStyle(3, 0x34d399, 0.65 + ratio * 0.3);
    this.overGraphics.strokePoints(octPts, true);

    this.overGraphics.lineStyle(1.4, 0x6ee7b7, 0.55);
    this.overGraphics.strokeCircle(pos.x, pos.y, shieldRadius - 5);
  }

  public drawTankParryWindow(
    pos: Vector2D,
    hullRadius: number,
    nowMs: number
  ): void {
    const stanceRadius = hullRadius + 14;
    const rot = nowMs * 0.015;

    this.overGraphics.fillStyle(0xfef08a, 0.22);
    this.overGraphics.fillCircle(pos.x, pos.y, stanceRadius);
    this.overGraphics.lineStyle(3.5, 0xfef08a, 0.95);
    this.overGraphics.strokeCircle(pos.x, pos.y, stanceRadius);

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
    this.overGraphics.lineStyle(2.2, 0xffffff, 0.9);
    this.overGraphics.strokePoints(hexPts, true);
  }

  public drawTankBarrelHeatGauge(
    pos: Vector2D,
    aimAngleRad: number,
    hullRadius: number,
    temperature: number,
    maxTemperature: number,
    warmThreshold: number,
    criticalThreshold: number,
    isOverheated: boolean,
    nowMs: number
  ): void {
    if (maxTemperature <= 0) return;
    const clampedTemp = Phaser.Math.Clamp(temperature, 0, maxTemperature);
    const heatRatio = clampedTemp / maxTemperature;
    if (heatRatio <= 0.005) return;

    const forwardOffset = hullRadius * 0.45;
    const sideOffset = hullRadius + 13;
    const perpAngle = aimAngleRad + Math.PI / 2;

    const gaugeCenterX =
      pos.x +
      Math.cos(aimAngleRad) * forwardOffset +
      Math.cos(perpAngle) * sideOffset;
    const gaugeCenterY =
      pos.y +
      Math.sin(aimAngleRad) * forwardOffset +
      Math.sin(perpAngle) * sideOffset;

    const gaugeLength = 26;
    const halfLen = gaugeLength / 2;
    const dirX = Math.cos(aimAngleRad);
    const dirY = Math.sin(aimAngleRad);

    const startX = gaugeCenterX - dirX * halfLen;
    const startY = gaugeCenterY - dirY * halfLen;
    const endX = gaugeCenterX + dirX * halfLen;
    const endY = gaugeCenterY + dirY * halfLen;

    this.overGraphics.lineStyle(6.5, 0x020617, 0.9);
    this.overGraphics.beginPath();
    this.overGraphics.moveTo(startX, startY);
    this.overGraphics.lineTo(endX, endY);
    this.overGraphics.strokePath();

    this.overGraphics.lineStyle(3.5, 0x1e293b, 0.9);
    this.overGraphics.beginPath();
    this.overGraphics.moveTo(startX, startY);
    this.overGraphics.lineTo(endX, endY);
    this.overGraphics.strokePath();

    let fillColor = 0x38bdf8;
    if (isOverheated) {
      fillColor = Math.sin(nowMs * 0.025) > 0 ? 0xf43f5e : 0xfef08a;
    } else if (clampedTemp >= criticalThreshold) {
      fillColor = 0xf97316;
    } else if (clampedTemp >= warmThreshold) {
      fillColor = 0xfbbf24;
    }

    const fillEndX = startX + dirX * (gaugeLength * heatRatio);
    const fillEndY = startY + dirY * (gaugeLength * heatRatio);

    this.overGraphics.lineStyle(3.5, fillColor, 0.98);
    this.overGraphics.beginPath();
    this.overGraphics.moveTo(startX, startY);
    this.overGraphics.lineTo(fillEndX, fillEndY);
    this.overGraphics.strokePath();

    this.overGraphics.fillStyle(0xffffff, 0.92);
    this.overGraphics.fillCircle(fillEndX, fillEndY, 2.1);

    if (isOverheated) {
      this.overGraphics.lineStyle(1.6, 0xf43f5e, 0.85);
      this.overGraphics.strokeCircle(gaugeCenterX, gaugeCenterY, 16);
    }
  }

  public finishFrame(nowMs: number, deltaMs: number): void {
    if (this.destroyed) return;
    const dtSec = Math.max(0, deltaMs) / 1000;

    // 1. Destellos de boca de cañón
    for (let i = this.muzzleFlashes.length - 1; i >= 0; i--) {
      const fx = this.muzzleFlashes[i];
      const elapsed = nowMs - fx.createdAtMs;
      if (elapsed >= fx.durationMs) {
        this.muzzleFlashes.splice(i, 1);
        continue;
      }
      const p = Phaser.Math.Clamp(elapsed / fx.durationMs, 0, 1);
      const alpha = (1 - p) * 0.95;
      const r = 6 + p * 7;
      this.overGraphics.fillStyle(fx.color, alpha * 0.55);
      this.overGraphics.fillCircle(fx.x, fx.y, r);
      this.overGraphics.fillStyle(0xffffff, alpha);
      this.overGraphics.fillCircle(fx.x, fx.y, Math.max(2, r * 0.45));
    }

    // 2. Destellos de impacto de proyectiles
    for (let i = this.impactFlashes.length - 1; i >= 0; i--) {
      const fx = this.impactFlashes[i];
      const elapsed = nowMs - fx.createdAtMs;
      if (elapsed >= fx.durationMs) {
        this.impactFlashes.splice(i, 1);
        continue;
      }
      const p = Phaser.Math.Clamp(elapsed / fx.durationMs, 0, 1);
      const alpha = (1 - p) * 0.88;
      const r = fx.baseRadius + p * 16;
      this.overGraphics.lineStyle(2.2, fx.color, alpha);
      this.overGraphics.strokeCircle(fx.x, fx.y, r);
      if (p < 0.4) {
        this.overGraphics.fillStyle(0xffffff, (1 - p / 0.4) * 0.8);
        this.overGraphics.fillCircle(fx.x, fx.y, Math.max(2.5, fx.baseRadius * (1 - p)));
      }
    }

    // 3. Animaciones de destrucción de polígonos (idénticas a PolygonSystem OFFLINE)
    for (let i = this.polygonBursts.length - 1; i >= 0; i--) {
      const burst = this.polygonBursts[i];
      const elapsed = nowMs - burst.createdAtMs;
      if (elapsed >= burst.durationMs) {
        this.polygonBursts.splice(i, 1);
        continue;
      }
      const p = Phaser.Math.Clamp(elapsed / burst.durationMs, 0, 1);
      const alpha = (1 - p) * 0.92;
      const expandedRadius = burst.baseRadius * (1 + p * 1.25);

      if (p < 0.35) {
        this.overGraphics.fillStyle(0xffffff, (1 - p / 0.35) * 0.72);
        this.overGraphics.fillCircle(
          burst.x,
          burst.y,
          Math.max(5, burst.baseRadius * (1 - p))
        );
      }

      const vertices: Phaser.Math.Vector2[] = [];
      for (let v = 0; v < burst.sides; v++) {
        const angle = (v * 2 * Math.PI) / burst.sides + p * 0.65;
        vertices.push(
          new Phaser.Math.Vector2(
            burst.x + Math.cos(angle) * expandedRadius,
            burst.y + Math.sin(angle) * expandedRadius
          )
        );
      }
      this.overGraphics.lineStyle(2.8, burst.strokeColor, alpha);
      this.overGraphics.strokePoints(vertices, true);

      this.overGraphics.fillStyle(burst.coreColor, alpha);
      for (const pt of vertices) {
        this.overGraphics.fillCircle(pt.x, pt.y, Math.max(1.5, 4.2 * (1 - p)));
      }
    }

    // 4. Explosiones de destrucción de enemigos (idénticas a EnemySystem OFFLINE)
    for (let i = this.enemyBursts.length - 1; i >= 0; i--) {
      const burst = this.enemyBursts[i];
      const elapsed = nowMs - burst.createdAtMs;
      if (elapsed >= burst.durationMs) {
        this.enemyBursts.splice(i, 1);
        continue;
      }
      const p = Phaser.Math.Clamp(elapsed / burst.durationMs, 0, 1);
      const easeOut = 1 - Math.pow(1 - p, 3);
      const alpha = (1 - p) * 0.95;
      const outerRadius = burst.baseRadius * (1 + easeOut * 2.0);
      const innerRadius = burst.baseRadius * (0.65 + easeOut * 1.1);

      if (p < 0.4) {
        this.overGraphics.fillStyle(0xffffff, (1 - p / 0.4) * 0.85);
        this.overGraphics.fillCircle(
          burst.x,
          burst.y,
          Math.max(8, burst.baseRadius * (1 - p * 1.2))
        );
      }

      const hexPts: Phaser.Math.Vector2[] = [];
      for (let v = 0; v < 6; v++) {
        const a = (v * Math.PI) / 3 + p * 0.65;
        hexPts.push(
          new Phaser.Math.Vector2(
            burst.x + Math.cos(a) * outerRadius,
            burst.y + Math.sin(a) * outerRadius
          )
        );
      }
      this.overGraphics.lineStyle(3.2, burst.strokeColor, alpha);
      this.overGraphics.strokePoints(hexPts, true);

      const innerPts: Phaser.Math.Vector2[] = [];
      for (let v = 0; v < 5; v++) {
        const a = (v * Math.PI * 2) / 5 - p * 0.8;
        innerPts.push(
          new Phaser.Math.Vector2(
            burst.x + Math.cos(a) * innerRadius,
            burst.y + Math.sin(a) * innerRadius
          )
        );
      }
      this.overGraphics.lineStyle(2, burst.coreColor, alpha * 0.85);
      this.overGraphics.strokePoints(innerPts, true);

      this.overGraphics.fillStyle(burst.strokeColor, alpha);
      for (const v of hexPts) {
        const sz = Math.max(2, 6 * (1 - p));
        this.overGraphics.fillPoints(
          [
            new Phaser.Math.Vector2(v.x, v.y - sz),
            new Phaser.Math.Vector2(v.x + sz, v.y),
            new Phaser.Math.Vector2(v.x, v.y + sz),
            new Phaser.Math.Vector2(v.x - sz, v.y),
          ],
          true
        );
      }
    }

    // 5. Explosiones geométricas (Cañón Devastador / Sobrecalentamiento)
    for (let i = this.geometricExplosions.length - 1; i >= 0; i--) {
      const exp = this.geometricExplosions[i];
      const elapsed = nowMs - exp.createdAtMs;
      if (elapsed >= exp.durationMs) {
        this.geometricExplosions.splice(i, 1);
        continue;
      }
      const p = Phaser.Math.Clamp(elapsed / exp.durationMs, 0, 1);
      const easeOut = 1 - Math.pow(1 - p, 3);
      const alpha = (1 - p) * 0.95;
      const outerRadius = exp.maxRadius * easeOut;
      const innerRadius = exp.maxRadius * 0.62 * easeOut;

      this.overGraphics.fillStyle(exp.primaryColor, alpha * 0.24);
      this.overGraphics.fillCircle(exp.x, exp.y, outerRadius);

      if (p < 0.45) {
        this.overGraphics.fillStyle(0xffffff, (1 - p / 0.45) * 0.85);
        this.overGraphics.fillCircle(
          exp.x,
          exp.y,
          Math.max(8, exp.maxRadius * 0.3 * (1 - p))
        );
      }

      const octPts: Phaser.Math.Vector2[] = [];
      for (let v = 0; v < 8; v++) {
        const a = (v * Math.PI) / 4 + p * 0.35;
        octPts.push(
          new Phaser.Math.Vector2(
            exp.x + Math.cos(a) * outerRadius,
            exp.y + Math.sin(a) * outerRadius
          )
        );
      }
      this.overGraphics.lineStyle(3.5, exp.strokeColor, alpha);
      this.overGraphics.strokePoints(octPts, true);

      const hexPts: Phaser.Math.Vector2[] = [];
      for (let v = 0; v < 6; v++) {
        const a = (v * Math.PI) / 3 - p * 0.6;
        hexPts.push(
          new Phaser.Math.Vector2(
            exp.x + Math.cos(a) * innerRadius,
            exp.y + Math.sin(a) * innerRadius
          )
        );
      }
      this.overGraphics.lineStyle(2, 0xffffff, alpha * 0.85);
      this.overGraphics.strokePoints(hexPts, true);
    }

    // 6. Ondas de choque (Parry, EMP, Evolución, Estaciones, Reaparición)
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const wave = this.shockwaves[i];
      const elapsed = nowMs - wave.createdAtMs;
      if (elapsed >= wave.durationMs) {
        this.shockwaves.splice(i, 1);
        continue;
      }
      const p = Phaser.Math.Clamp(elapsed / wave.durationMs, 0, 1);
      const easeOut = 1 - Math.pow(1 - p, 3);
      const alpha = (1 - p) * 0.92;
      const radius = 14 + (wave.maxRadius - 14) * easeOut;

      if (wave.initialFlash && p < 0.35) {
        this.overGraphics.fillStyle(0xffffff, (1 - p / 0.35) * 0.65);
        this.overGraphics.fillCircle(
          wave.x,
          wave.y,
          Math.max(16, wave.maxRadius * 0.34 * (1 - p))
        );
      }

      this.overGraphics.fillStyle(wave.color, alpha * 0.12);
      this.overGraphics.fillCircle(wave.x, wave.y, radius);
      this.overGraphics.lineStyle(4.2 * (1 - p * 0.45), wave.color, alpha);
      this.overGraphics.strokeCircle(wave.x, wave.y, radius);

      if (wave.innerOctagon) {
        const octRadius = radius * 0.76;
        const octPts: Phaser.Math.Vector2[] = [];
        for (let v = 0; v < 8; v++) {
          const a = (v * Math.PI) / 4 + p * 0.45;
          octPts.push(
            new Phaser.Math.Vector2(
              wave.x + Math.cos(a) * octRadius,
              wave.y + Math.sin(a) * octRadius
            )
          );
        }
        this.overGraphics.lineStyle(2, 0xffffff, alpha * 0.82);
        this.overGraphics.strokePoints(octPts, true);
      }
    }

    // 7. Partículas cinéticas (fragmentos, chispas, brasas, propulsores)
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      const elapsed = nowMs - pt.createdAtMs;
      if (elapsed >= pt.durationMs) {
        this.particles.splice(i, 1);
        continue;
      }
      pt.x += pt.vx * dtSec;
      pt.y += pt.vy * dtSec;
      pt.vx *= pt.drag;
      pt.vy *= pt.drag;

      const p = Phaser.Math.Clamp(elapsed / pt.durationMs, 0, 1);
      const alpha = (1 - p) * 0.94;
      const sz = Math.max(1.2, pt.radius * (1 - p * 0.5));

      this.overGraphics.fillStyle(pt.color, alpha);
      if (pt.diamond) {
        this.overGraphics.fillPoints(
          [
            new Phaser.Math.Vector2(pt.x, pt.y - sz),
            new Phaser.Math.Vector2(pt.x + sz, pt.y),
            new Phaser.Math.Vector2(pt.x, pt.y + sz),
            new Phaser.Math.Vector2(pt.x - sz, pt.y),
          ],
          true
        );
      } else {
        this.overGraphics.fillCircle(pt.x, pt.y, sz);
      }
    }

    // 8. Etiquetas flotantes (+XP, -DMG, PARRY PERFECTO, etc.)
    for (let i = this.floatingLabels.length - 1; i >= 0; i--) {
      const label = this.floatingLabels[i];
      const elapsed = nowMs - label.createdAtMs;
      if (elapsed >= label.durationMs) {
        label.textObj.destroy();
        this.floatingLabels.splice(i, 1);
        continue;
      }
      const p = Phaser.Math.Clamp(elapsed / label.durationMs, 0, 1);
      label.textObj.setY(label.startY - p * label.risePx);
      label.textObj.setAlpha(1 - Math.pow(p, 1.65));
    }

    // 9. Cortes láser cuerpo a cuerpo de nave / remates pesados de piloto
    for (let i = this.shipMeleeSlashes.length - 1; i >= 0; i--) {
      const slash = this.shipMeleeSlashes[i];
      const elapsed = nowMs - slash.createdAtMs;
      if (elapsed >= slash.durationMs) {
        this.shipMeleeSlashes.splice(i, 1);
        continue;
      }
      const p = Phaser.Math.Clamp(elapsed / slash.durationMs, 0, 1);
      const easeOut = 1 - Math.pow(1 - p, 3);
      const alpha = (1 - p) * 0.96;
      const outerR = slash.rangePx * (0.72 + 0.28 * easeOut);
      const innerR = outerR * (0.58 + 0.14 * p);
      const sweepStart = slash.angleRad - slash.halfArcRad;
      const sweepEnd =
        sweepStart + slash.halfArcRad * 2 * Math.min(1, p * 2.2 + 0.25);

      const segments = 14;
      const pts: Phaser.Math.Vector2[] = [];
      for (let s = 0; s <= segments; s++) {
        const a = sweepStart + ((sweepEnd - sweepStart) * s) / segments;
        pts.push(
          new Phaser.Math.Vector2(
            slash.x + Math.cos(a) * outerR,
            slash.y + Math.sin(a) * outerR
          )
        );
      }
      for (let s = segments; s >= 0; s--) {
        const a = sweepStart + ((sweepEnd - sweepStart) * s) / segments;
        pts.push(
          new Phaser.Math.Vector2(
            slash.x + Math.cos(a) * innerR,
            slash.y + Math.sin(a) * innerR
          )
        );
      }
      this.overGraphics.fillStyle(slash.color, alpha * 0.34);
      this.overGraphics.fillPoints(pts, true);

      this.overGraphics.lineStyle(4.5 * (1 - p * 0.4), slash.color, alpha);
      this.overGraphics.beginPath();
      this.overGraphics.arc(slash.x, slash.y, outerR, sweepStart, sweepEnd, false);
      this.overGraphics.strokePath();

      this.overGraphics.lineStyle(2.2 * (1 - p * 0.35), 0xffffff, alpha);
      this.overGraphics.beginPath();
      this.overGraphics.arc(
        slash.x,
        slash.y,
        (outerR + innerR) * 0.52,
        sweepStart,
        sweepEnd,
        false
      );
      this.overGraphics.strokePath();
    }

    // 10. Descargas eléctricas de granadas y minas aturdidoras
    for (let i = this.tacticalStunBlasts.length - 1; i >= 0; i--) {
      const blast = this.tacticalStunBlasts[i];
      const elapsed = nowMs - blast.createdAtMs;
      if (elapsed >= blast.durationMs) {
        this.tacticalStunBlasts.splice(i, 1);
        continue;
      }
      const p = Phaser.Math.Clamp(elapsed / blast.durationMs, 0, 1);
      const alpha = (1 - p) * 0.92;
      const r = blast.radiusPx * (0.35 + 0.65 * (1 - Math.pow(1 - p, 2)));
      const boltCount = blast.isMine ? 8 : 6;
      for (let b = 0; b < boltCount; b++) {
        const baseAngle =
          (b * Math.PI * 2) / boltCount + blast.seed + Math.floor(elapsed / 55) * 0.35;
        const midR = r * 0.52;
        const jitterAngle = baseAngle + (b % 2 === 0 ? 0.22 : -0.22);
        const mx = blast.x + Math.cos(jitterAngle) * midR;
        const my = blast.y + Math.sin(jitterAngle) * midR;
        const ex = blast.x + Math.cos(baseAngle) * r;
        const ey = blast.y + Math.sin(baseAngle) * r;

        this.overGraphics.lineStyle(2.8, blast.color, alpha);
        this.overGraphics.beginPath();
        this.overGraphics.moveTo(blast.x, blast.y);
        this.overGraphics.lineTo(mx, my);
        this.overGraphics.lineTo(ex, ey);
        this.overGraphics.strokePath();

        this.overGraphics.lineStyle(1.3, 0xffffff, alpha * 0.9);
        this.overGraphics.beginPath();
        this.overGraphics.moveTo(blast.x, blast.y);
        this.overGraphics.lineTo(mx, my);
        this.overGraphics.lineTo(ex, ey);
        this.overGraphics.strokePath();
      }
    }
  }

  private pushShockwave(wave: ShockwaveRingEffect): void {
    if (this.shockwaves.length >= MAX_BURSTS) {
      this.shockwaves.shift();
    }
    this.shockwaves.push(wave);
  }

  private pushParticle(particle: KineticParticle): void {
    if (this.particles.length >= MAX_PARTICLES) {
      this.particles.shift();
    }
    this.particles.push(particle);
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    for (const label of this.floatingLabels) {
      label.textObj.destroy();
    }
    this.floatingLabels.length = 0;
    this.polygonBursts.length = 0;
    this.enemyBursts.length = 0;
    this.geometricExplosions.length = 0;
    this.impactFlashes.length = 0;
    this.muzzleFlashes.length = 0;
    this.shockwaves.length = 0;
    this.particles.length = 0;
    this.shipMeleeSlashes.length = 0;
    this.tacticalStunBlasts.length = 0;

    this.underGraphics.clear();
    this.underGraphics.destroy();
    this.overGraphics.clear();
    this.overGraphics.destroy();
  }
}
