import Phaser from 'phaser';
import {
  type GroundEnemyAIState,
  type GroundEnemyAnimState,
} from '../../../shared/config/GroundEnemyConfig';
import {
  getAnyGroundEnemyClassSpec,
  type AnyGroundEnemyClassId,
  type ExtendedGroundEnemyTelegraphKind,
  type InvasionUnitClassSpec,
} from '../../../shared/config/StationInvasionConfig';
import { type OnlineGroundEnemySnapshot } from '../../network/ColyseusClient';

// Capas ordenadas en armonía con SpaceStationRenderer (-4..7), PilotEntity (11),
// proyectiles (26), efectos de combate (28) y apagón parcial (34).
const DEPTH_GROUND_ENEMY_TELEGRAPH = 14.5;
const DEPTH_GROUND_ENEMY_BODY = 18.5;
const DEPTH_GROUND_ENEMY_HUD = 35.5;

const DEATH_ANIMATION_DURATION_MS = 360;
const IDLE_BODY_REDRAW_INTERVAL_MS = 66; // ~15 Hz para respiración pasiva en reposo; 60 Hz en movimiento/combate

function hexToColorInt(hex: string, fallback: number = 0x38bdf8): number {
  const cleaned = hex.replace('#', '').trim();
  const parsed = parseInt(cleaned, 16);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function lerpAngleShortest(current: number, target: number, alpha: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

interface DeathShard {
  readonly angleRad: number;
  readonly speedPxPerSec: number;
  readonly sizePx: number;
  readonly spinRadPerSec: number;
  readonly color: number;
}

interface LocalProjectContext {
  cx: number;
  cy: number;
  cosA: number;
  sinA: number;
  perpX: number;
  perpY: number;
  scale: number;
}

/**
 * ETAPA 5.2 / 5.3 — Entidad visual de enemigo terrestre en la estación orbital Aegis-Hex.
 *
 * Representa las 8 clases (6 base: Asaltante, Tirador, Escopetero, Pesado, Francotirador,
 * Ingeniero de Apoyo + 2 especiales de invasión: Saboteador y Unidad de Demolición) con:
 *  - Siluetas tácticas diferenciadas y proporcionadas al piloto EVA
 *  - Orientación independiente de piernas (desplazamiento) y torso/arma (apuntado)
 *  - Animaciones procedurales de marcha, carrera, recarga, preparación, ataque, daño, aturdimiento y muerte
 *  - Alto contraste contra suelos oscuros, muros e iluminación/apagón de la estación
 *  - Barras de vida discretas, legibles y libres de ruido visual
 *  - Optimización de cero asignaciones por frame (buffers Vector2 reutilizables), caché de texto WebGL y frustum culling
 */
export class GroundEnemyEntity {
  public readonly id: string;
  private readonly scene: Phaser.Scene;
  private readonly telegraphGraphics: Phaser.GameObjects.Graphics;
  private readonly bodyGraphics: Phaser.GameObjects.Graphics;
  private readonly hudGraphics: Phaser.GameObjects.Graphics;
  private readonly classLabel: Phaser.GameObjects.Text;
  private readonly statusLabel: Phaser.GameObjects.Text;

  // Buffers reutilizables para evitar asignaciones `new Phaser.Math.Vector2()` por frame
  private readonly poly4: Phaser.Math.Vector2[] = [
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
  ];
  private readonly poly5: Phaser.Math.Vector2[] = [
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
  ];
  private readonly poly6: Phaser.Math.Vector2[] = [
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
  ];
  private readonly poly8: Phaser.Math.Vector2[] = [
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
  ];
  private readonly tmpA = new Phaser.Math.Vector2();
  private readonly tmpB = new Phaser.Math.Vector2();
  private readonly tmpC = new Phaser.Math.Vector2();
  private readonly tmpD = new Phaser.Math.Vector2();
  private readonly projCtx: LocalProjectContext = {
    cx: 0,
    cy: 0,
    cosA: 1,
    sinA: 0,
    perpX: 0,
    perpY: 1,
    scale: 1,
  };

  private classId: AnyGroundEnemyClassId;
  private spec: InvasionUnitClassSpec;
  private cachedPrimaryColor: number;
  private cachedAccentColor: number;
  private cachedWeaponColor: number;

  private x: number;
  private y: number;
  private targetX: number;
  private targetY: number;
  private vx: number = 0;
  private vy: number = 0;
  private facingAngle: number;
  private renderedFacingAngle: number;
  private aimAngle: number;
  private renderedAimAngle: number;
  private hp: number;
  private maxHp: number;
  private displayedHpRatio: number = 1;
  private shieldHp: number;
  private magAmmo: number = 0;
  private maxMagAmmo: number = 0;
  private aiState: GroundEnemyAIState = 'PATROL';
  private animState: GroundEnemyAnimState = 'IDLE';
  private telegraphActive: boolean = false;
  private telegraphKind: ExtendedGroundEnemyTelegraphKind = 'NONE';
  private telegraphProgress: number = 0;
  private telegraphAngle: number = 0;
  private telegraphRangePx: number = 0;
  private hasDefensiveBuff: boolean = false;
  private isInvasionUnit: boolean = false;

  // Relojes y fases de animación procedural
  private walkPhaseRad: number = 0;
  private idlePhaseRad: number = 0;
  private pulseClockMs: number = 0;
  private attackSwingTimerMs: number = 0;
  private attackSwingDurationMs: number = 240;
  private firearmRecoilTimerMs: number = 0;
  private hitFlashTimerMs: number = 0;
  private hitJoltX: number = 0;
  private hitJoltY: number = 0;
  private reloadClockMs: number = 0;
  private isDying: boolean = false;
  private deathElapsedMs: number = 0;
  private deathShards: DeathShard[] = [];
  private destroyed: boolean = false;

  // Cachés de estado visual para evitar redibujados y cargas de textura WebGL redundantes
  private isGraphicsVisible: boolean = true;
  private telegraphHasDrawn: boolean = false;
  private bodyDirty: boolean = true;
  private hudDirty: boolean = true;
  private idleRedrawAccumMs: number = 0;
  private lastDrawnX: number = Number.NaN;
  private lastDrawnY: number = Number.NaN;
  private lastDrawnAimAngle: number = Number.NaN;
  private lastDrawnFacingAngle: number = Number.NaN;
  private lastDrawnHpRatio: number = -1;
  private lastDrawnDisplayedHpRatio: number = -1;
  private lastDrawnShieldHp: number = -1;

  private lastClassText: string = '';
  private lastClassColor: string = '';
  private lastClassVisible: boolean = false;
  private lastClassAlpha: number = -1;
  private lastClassX: number = Number.NaN;
  private lastClassY: number = Number.NaN;

  private lastStatusText: string = '';
  private lastStatusColor: string = '';
  private lastStatusVisible: boolean = false;
  private lastStatusX: number = Number.NaN;
  private lastStatusY: number = Number.NaN;

  constructor(scene: Phaser.Scene, snapshot: OnlineGroundEnemySnapshot) {
    this.scene = scene;
    this.id = snapshot.id;
    this.classId = snapshot.classId;
    this.spec = getAnyGroundEnemyClassSpec(snapshot.classId);
    this.cachedPrimaryColor = hexToColorInt(this.spec.primaryColorHex, 0xe11d48);
    this.cachedAccentColor = hexToColorInt(this.spec.accentColorHex, 0xfda4af);
    this.cachedWeaponColor = hexToColorInt(
      this.spec.weapon.colorHex,
      this.cachedAccentColor
    );

    const safeX = Number.isFinite(snapshot.x) ? snapshot.x : 0;
    const safeY = Number.isFinite(snapshot.y) ? snapshot.y : 0;
    this.x = safeX;
    this.y = safeY;
    this.targetX = safeX;
    this.targetY = safeY;
    this.facingAngle = Number.isFinite(snapshot.facingAngle)
      ? snapshot.facingAngle
      : 0;
    this.renderedFacingAngle = this.facingAngle;
    this.aimAngle = Number.isFinite(snapshot.aimAngle) ? snapshot.aimAngle : 0;
    this.renderedAimAngle = this.aimAngle;
    this.hp = snapshot.hp;
    this.maxHp = Math.max(1, snapshot.maxHp);
    this.displayedHpRatio = Phaser.Math.Clamp(this.hp / this.maxHp, 0, 1);
    this.shieldHp = snapshot.shieldHp;
    this.idlePhaseRad = Math.random() * Math.PI * 2;

    this.telegraphGraphics = scene.add.graphics();
    this.telegraphGraphics.setDepth(DEPTH_GROUND_ENEMY_TELEGRAPH);

    this.bodyGraphics = scene.add.graphics();
    this.bodyGraphics.setDepth(DEPTH_GROUND_ENEMY_BODY);

    this.hudGraphics = scene.add.graphics();
    this.hudGraphics.setDepth(DEPTH_GROUND_ENEMY_HUD);

    this.lastClassText = this.spec.shortLabel;
    this.lastClassColor = this.spec.accentColorHex;
    this.classLabel = scene.add.text(this.x, this.y - 30, this.spec.shortLabel, {
      fontFamily: 'JetBrains Mono, monospace',
      fontSize: '8px',
      fontStyle: 'bold',
      color: this.spec.accentColorHex,
      stroke: '#020617',
      strokeThickness: 3,
    });
    this.classLabel.setOrigin(0.5, 1);
    this.classLabel.setDepth(DEPTH_GROUND_ENEMY_HUD);
    this.lastClassVisible = true;

    this.statusLabel = scene.add.text(this.x, this.y + 24, '', {
      fontFamily: 'JetBrains Mono, monospace',
      fontSize: '8px',
      fontStyle: 'bold',
      color: '#fde68a',
      stroke: '#020617',
      strokeThickness: 3,
    });
    this.statusLabel.setOrigin(0.5, 0);
    this.statusLabel.setDepth(DEPTH_GROUND_ENEMY_HUD);
    this.statusLabel.setVisible(false);
    this.lastStatusVisible = false;

    this.applySnapshot(snapshot);
  }

  private setPt(out: Phaser.Math.Vector2, fwd: number, right: number): Phaser.Math.Vector2 {
    const c = this.projCtx;
    const f = fwd * c.scale;
    const r = right * c.scale;
    out.set(c.cx + c.cosA * f + c.perpX * r, c.cy + c.sinA * f + c.perpY * r);
    return out;
  }

  public applySnapshot(snapshot: OnlineGroundEnemySnapshot): void {
    if (this.destroyed) return;

    if (snapshot.classId !== this.classId) {
      this.classId = snapshot.classId;
      this.spec = getAnyGroundEnemyClassSpec(snapshot.classId);
      this.cachedPrimaryColor = hexToColorInt(this.spec.primaryColorHex, 0xe11d48);
      this.cachedAccentColor = hexToColorInt(this.spec.accentColorHex, 0xfda4af);
      this.cachedWeaponColor = hexToColorInt(
        this.spec.weapon.colorHex,
        this.cachedAccentColor
      );
      if (this.lastClassText !== this.spec.shortLabel) {
        this.lastClassText = this.spec.shortLabel;
        this.classLabel.setText(this.spec.shortLabel);
      }
      if (this.lastClassColor !== this.spec.accentColorHex) {
        this.lastClassColor = this.spec.accentColorHex;
        this.classLabel.setColor(this.spec.accentColorHex);
      }
      this.bodyDirty = true;
      this.hudDirty = true;
    }

    if (snapshot.hp < this.hp && snapshot.hp > 0) {
      this.triggerHitFlashVisual(this.aimAngle + Math.PI);
    }

    if (snapshot.animState === 'ATTACK' && this.animState !== 'ATTACK') {
      if (this.spec.weapon.kind === 'MELEE') {
        this.triggerSwingVisual();
      } else {
        this.triggerFireVisual();
      }
    }

    if (snapshot.animState === 'RELOAD' && this.animState !== 'RELOAD') {
      this.reloadClockMs = 0;
    }

    // Reaparición (p. ej. unidad de estación respawneada)
    if (this.isDying && snapshot.hp > 0 && snapshot.animState !== 'DEATH') {
      this.isDying = false;
      this.deathElapsedMs = 0;
      this.deathShards = [];
      if (Number.isFinite(snapshot.x) && Number.isFinite(snapshot.y)) {
        this.x = snapshot.x;
        this.y = snapshot.y;
      }
      this.displayedHpRatio = Phaser.Math.Clamp(
        snapshot.hp / Math.max(1, snapshot.maxHp),
        0,
        1
      );
      this.bodyDirty = true;
      this.hudDirty = true;
    }

    // Transición a muerte animada
    if (
      !this.isDying &&
      ((this.hp > 0 && snapshot.hp <= 0) || snapshot.animState === 'DEATH')
    ) {
      this.startDeathAnimation();
    }

    if (Number.isFinite(snapshot.x)) this.targetX = snapshot.x;
    if (Number.isFinite(snapshot.y)) this.targetY = snapshot.y;
    if (Number.isFinite(snapshot.vx)) this.vx = snapshot.vx;
    if (Number.isFinite(snapshot.vy)) this.vy = snapshot.vy;
    if (Number.isFinite(snapshot.facingAngle)) this.facingAngle = snapshot.facingAngle;
    if (Number.isFinite(snapshot.aimAngle)) this.aimAngle = snapshot.aimAngle;

    if (
      this.hp !== snapshot.hp ||
      this.maxHp !== Math.max(1, snapshot.maxHp) ||
      this.shieldHp !== snapshot.shieldHp ||
      this.magAmmo !== snapshot.magAmmo ||
      this.maxMagAmmo !== snapshot.maxMagAmmo ||
      this.aiState !== snapshot.aiState ||
      this.animState !== snapshot.animState ||
      this.telegraphActive !== snapshot.telegraphActive ||
      this.telegraphKind !== snapshot.telegraphKind
    ) {
      this.hudDirty = true;
      this.bodyDirty = true;
    }

    this.hp = snapshot.hp;
    this.maxHp = Math.max(1, snapshot.maxHp);
    this.shieldHp = snapshot.shieldHp;
    this.magAmmo = snapshot.magAmmo;
    this.maxMagAmmo = snapshot.maxMagAmmo;
    this.aiState = snapshot.aiState;
    this.animState = snapshot.animState;
    this.telegraphActive = snapshot.telegraphActive;
    this.telegraphKind = snapshot.telegraphKind;
    this.telegraphProgress = snapshot.telegraphProgress;
    this.telegraphAngle = snapshot.telegraphAngle;
    this.telegraphRangePx = snapshot.telegraphRangePx;
    this.hasDefensiveBuff = snapshot.hasDefensiveBuff;
    this.isInvasionUnit = Boolean(snapshot.isInvasionUnit);
  }

  public triggerSwingVisual(): void {
    this.attackSwingDurationMs =
      this.classId === 'HEAVY' || this.classId === 'DEMOLITION' ? 300 : 230;
    this.attackSwingTimerMs = this.attackSwingDurationMs;
    this.bodyDirty = true;
  }

  public triggerFireVisual(): void {
    this.firearmRecoilTimerMs = this.classId === 'SNIPER' ? 220 : 155;
    this.bodyDirty = true;
  }

  public triggerHitFlashVisual(knockAngleRad?: number): void {
    this.hitFlashTimerMs = 175;
    const joltAngle =
      typeof knockAngleRad === 'number'
        ? knockAngleRad
        : this.renderedAimAngle + Math.PI;
    const joltStrength =
      this.classId === 'HEAVY' || this.classId === 'DEMOLITION' ? 2.2 : 4.2;
    this.hitJoltX = Math.cos(joltAngle) * joltStrength;
    this.hitJoltY = Math.sin(joltAngle) * joltStrength;
    this.bodyDirty = true;
  }

  public startDeathAnimation(): void {
    if (this.isDying || this.destroyed) return;
    this.isDying = true;
    this.deathElapsedMs = 0;
    const primary = this.cachedPrimaryColor;
    const accent = this.cachedAccentColor;
    const shardCount =
      this.classId === 'HEAVY' || this.classId === 'DEMOLITION' ? 10 : 7;
    this.deathShards = [];
    for (let i = 0; i < shardCount; i += 1) {
      const baseAngle = (i / shardCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      this.deathShards.push({
        angleRad: baseAngle,
        speedPxPerSec: 65 + Math.random() * 85,
        sizePx: 3 + Math.random() * 3.5,
        spinRadPerSec: (Math.random() - 0.5) * 10,
        color: i % 2 === 0 ? primary : accent,
      });
    }
    this.bodyDirty = true;
  }

  public isDeathAnimationFinished(): boolean {
    return this.isDying && this.deathElapsedMs >= DEATH_ANIMATION_DURATION_MS;
  }

  public isInDeathAnimation(): boolean {
    return this.isDying;
  }

  public getClassSpec(): InvasionUnitClassSpec {
    return this.spec;
  }

  public getClassId(): AnyGroundEnemyClassId {
    return this.classId;
  }

  public hasActiveLongRangeTelegraph(): boolean {
    return this.telegraphActive && this.telegraphKind === 'SNIPER_LASER';
  }

  public isCurrentlyRendered(): boolean {
    return !this.destroyed && this.isGraphicsVisible;
  }

  public getMuzzleWorldPosition(): { x: number; y: number; angleRad: number } {
    const r = this.spec.radiusPx;
    const cosA = Math.cos(this.renderedAimAngle);
    const sinA = Math.sin(this.renderedAimAngle);
    const perpX = -sinA;
    const perpY = cosA;
    const barrelLen =
      this.classId === 'SNIPER'
        ? 30
        : this.classId === 'DEMOLITION'
          ? 24
          : this.classId === 'RIFLEMAN'
            ? 23
            : this.classId === 'SHOTGUNNER'
              ? 20
              : 17;
    return {
      x: this.x + cosA * (r * 0.4 + barrelLen) + perpX * (r * 0.34),
      y: this.y + sinA * (r * 0.4 + barrelLen) + perpY * (r * 0.34),
      angleRad: this.renderedAimAngle,
    };
  }

  public updateVisual(
    deltaTimeMs: number,
    visible: boolean = true,
    inCamera: boolean = true
  ): void {
    if (this.destroyed) return;

    if (!visible) {
      this.setVisualsVisible(false);
      return;
    }

    // Animación de muerte en curso (siempre avanza reloj aunque salga de cámara para liberar memoria a tiempo)
    if (this.isDying) {
      this.deathElapsedMs += deltaTimeMs;
      if (this.deathElapsedMs >= DEATH_ANIMATION_DURATION_MS) {
        this.setVisualsVisible(false);
        return;
      }
      if (!inCamera) {
        this.setVisualsVisible(false);
        return;
      }
      this.setVisualsVisible(true);
      this.drawDeathAnimation();
      return;
    }

    if (this.hp <= 0 || this.animState === 'DEATH') {
      this.startDeathAnimation();
      if (inCamera) {
        this.setVisualsVisible(true);
        this.drawDeathAnimation();
      } else {
        this.setVisualsVisible(false);
      }
      return;
    }

    this.pulseClockMs += deltaTimeMs;
    this.idlePhaseRad = (this.idlePhaseRad + deltaTimeMs * 0.0038) % (Math.PI * 2);

    if (this.attackSwingTimerMs > 0) {
      this.attackSwingTimerMs = Math.max(0, this.attackSwingTimerMs - deltaTimeMs);
      this.bodyDirty = true;
    }
    if (this.firearmRecoilTimerMs > 0) {
      this.firearmRecoilTimerMs = Math.max(
        0,
        this.firearmRecoilTimerMs - deltaTimeMs
      );
      this.bodyDirty = true;
    }
    if (this.hitFlashTimerMs > 0) {
      this.hitFlashTimerMs = Math.max(0, this.hitFlashTimerMs - deltaTimeMs);
      this.bodyDirty = true;
    }
    if (this.aiState === 'RELOAD' || this.animState === 'RELOAD') {
      this.reloadClockMs += deltaTimeMs;
      this.bodyDirty = true;
    } else {
      this.reloadClockMs = 0;
    }

    // Amortiguación elástica del jolt de impacto
    if (this.hitJoltX !== 0 || this.hitJoltY !== 0) {
      const joltDecay = Math.pow(0.0012, deltaTimeMs / 1000);
      this.hitJoltX *= joltDecay;
      this.hitJoltY *= joltDecay;
      if (Math.abs(this.hitJoltX) < 0.08) this.hitJoltX = 0;
      if (Math.abs(this.hitJoltY) < 0.08) this.hitJoltY = 0;
      this.bodyDirty = true;
    }

    // Interpolación suave hacia posición y ángulos autoritativos (siempre activa incluso fuera de cámara)
    const posLerp = Math.min(1, deltaTimeMs / 62);
    const prevX = this.x;
    const prevY = this.y;
    this.x += (this.targetX - this.x) * posLerp;
    this.y += (this.targetY - this.y) * posLerp;

    const dx = this.x - prevX;
    const dy = this.y - prevY;
    const movedSq = dx * dx + dy * dy;
    const serverSpeedSq = this.vx * this.vx + this.vy * this.vy;

    // Orientación de piernas sigue la dirección de movimiento real si se desplaza, o `facingAngle`
    const desiredFootAngle =
      serverSpeedSq > 18 * 18
        ? Math.atan2(this.vy, this.vx)
        : movedSq > 0.35 * 0.35
          ? Math.atan2(dy, dx)
          : this.facingAngle;

    const rotLerp = Math.min(1, deltaTimeMs / 75);
    this.renderedFacingAngle = lerpAngleShortest(
      this.renderedFacingAngle,
      desiredFootAngle,
      rotLerp
    );
    this.renderedAimAngle = lerpAngleShortest(
      this.renderedAimAngle,
      this.aimAngle,
      Math.min(1, deltaTimeMs / 55)
    );

    // Fase de zancada según velocidad real
    const isMoving =
      movedSq > 0.04 ||
      serverSpeedSq > 14 * 14 ||
      this.animState === 'WALK' ||
      this.animState === 'RUN';
    if (isMoving) {
      const isRunning = this.animState === 'RUN' || serverSpeedSq > 175 * 175;
      const rate = isRunning ? 0.0185 : 0.012;
      this.walkPhaseRad =
        (this.walkPhaseRad + deltaTimeMs * rate) % (Math.PI * 2);
      this.bodyDirty = true;
    } else if (this.walkPhaseRad > 0.02) {
      this.walkPhaseRad *= 0.84;
      if (this.walkPhaseRad <= 0.02) this.walkPhaseRad = 0;
      this.bodyDirty = true;
    }

    // Seguimiento suavizado para barra de daño reciente
    const realHpRatio = Phaser.Math.Clamp(this.hp / this.maxHp, 0, 1);
    if (this.displayedHpRatio > realHpRatio) {
      this.displayedHpRatio = Math.max(
        realHpRatio,
        this.displayedHpRatio - (deltaTimeMs / 1000) * 0.85
      );
      this.hudDirty = true;
    } else if (this.displayedHpRatio !== realHpRatio) {
      this.displayedHpRatio = realHpRatio;
      this.hudDirty = true;
    }

    // Frustum culling: si el enemigo está fuera de cámara (y sin láser largo activo), ocultar sin redibujar
    const shouldRender = inCamera || this.hasActiveLongRangeTelegraph();
    if (!shouldRender) {
      this.setVisualsVisible(false);
      return;
    }

    const wasHidden = !this.isGraphicsVisible;
    this.setVisualsVisible(true);
    if (wasHidden) {
      this.bodyDirty = true;
      this.hudDirty = true;
    }

    this.drawTelegraph();

    const posChanged =
      !Number.isFinite(this.lastDrawnX) ||
      Math.abs(this.x - this.lastDrawnX) > 0.15 ||
      Math.abs(this.y - this.lastDrawnY) > 0.15;
    const angleChanged =
      !Number.isFinite(this.lastDrawnAimAngle) ||
      Math.abs(this.renderedAimAngle - this.lastDrawnAimAngle) > 0.012 ||
      Math.abs(this.renderedFacingAngle - this.lastDrawnFacingAngle) > 0.015;
    const hasContinuousAnim =
      this.hasDefensiveBuff ||
      this.shieldHp > 0 ||
      this.isInvasionUnit ||
      this.telegraphActive ||
      this.aiState === 'STUNNED' ||
      this.animState === 'STUNNED' ||
      this.classId === 'DEMOLITION';

    this.idleRedrawAccumMs += deltaTimeMs;
    const shouldRedrawBody =
      this.bodyDirty ||
      posChanged ||
      angleChanged ||
      hasContinuousAnim ||
      this.idleRedrawAccumMs >= IDLE_BODY_REDRAW_INTERVAL_MS;

    if (shouldRedrawBody) {
      this.drawBodyAndWeapon();
      this.lastDrawnX = this.x;
      this.lastDrawnY = this.y;
      this.lastDrawnAimAngle = this.renderedAimAngle;
      this.lastDrawnFacingAngle = this.renderedFacingAngle;
      this.bodyDirty = false;
      this.idleRedrawAccumMs = 0;
    }

    if (
      this.hudDirty ||
      posChanged ||
      Math.abs(realHpRatio - this.lastDrawnHpRatio) > 0.002 ||
      Math.abs(this.displayedHpRatio - this.lastDrawnDisplayedHpRatio) > 0.002 ||
      this.shieldHp !== this.lastDrawnShieldHp
    ) {
      this.drawHudOverlay();
      this.lastDrawnHpRatio = realHpRatio;
      this.lastDrawnDisplayedHpRatio = this.displayedHpRatio;
      this.lastDrawnShieldHp = this.shieldHp;
      this.hudDirty = false;
    }
  }

  private setVisualsVisible(visible: boolean): void {
    if (this.isGraphicsVisible === visible) {
      return;
    }
    this.isGraphicsVisible = visible;
    this.telegraphGraphics.setVisible(visible);
    this.bodyGraphics.setVisible(visible);
    this.hudGraphics.setVisible(visible);
    if (!visible) {
      if (this.lastClassVisible) {
        this.classLabel.setVisible(false);
        this.lastClassVisible = false;
      }
      if (this.lastStatusVisible) {
        this.statusLabel.setVisible(false);
        this.lastStatusVisible = false;
      }
    }
  }

  private drawDeathAnimation(): void {
    if (this.telegraphHasDrawn) {
      this.telegraphGraphics.clear();
      this.telegraphHasDrawn = false;
    }
    this.hudGraphics.clear();
    if (this.lastClassVisible) {
      this.classLabel.setVisible(false);
      this.lastClassVisible = false;
    }
    if (this.lastStatusVisible) {
      this.statusLabel.setVisible(false);
      this.lastStatusVisible = false;
    }

    const g = this.bodyGraphics;
    g.clear();

    const t = Phaser.Math.Clamp(
      this.deathElapsedMs / DEATH_ANIMATION_DURATION_MS,
      0,
      1
    );
    const invT = 1 - t;
    const r = this.spec.radiusPx;
    const primary = this.cachedPrimaryColor;
    const accent = this.cachedAccentColor;

    // 1. Onda expansiva hexagonal de colapso
    const ringRadius = r * (0.9 + t * 2.1);
    g.lineStyle(2.8 * invT + 0.6, accent, invT * 0.9);
    g.strokeCircle(this.x, this.y, ringRadius);

    // 2. Destello central que se encoge rápidamente
    if (t < 0.45) {
      const flashAlpha = (1 - t / 0.45) * 0.85;
      g.fillStyle(0xffffff, flashAlpha);
      g.fillCircle(this.x, this.y, r * (1.05 - t * 1.4));
    }

    // 3. Núcleo del chasis colapsando
    g.fillStyle(primary, invT * 0.55);
    g.fillCircle(this.x, this.y, Math.max(2, r * (1 - t * 0.75)));

    // 4. Fragmentos de blindaje proyectados hacia afuera (sin asignaciones)
    const elapsedSec = this.deathElapsedMs / 1000;
    const p4 = this.poly4;
    for (let i = 0; i < this.deathShards.length; i += 1) {
      const shard = this.deathShards[i];
      const dist = shard.speedPxPerSec * elapsedSec * (1 - t * 0.35);
      const sx = this.x + Math.cos(shard.angleRad) * dist;
      const sy = this.y + Math.sin(shard.angleRad) * dist;
      const rot = shard.angleRad + shard.spinRadPerSec * elapsedSec;
      const sz = shard.sizePx * (0.4 + 0.6 * invT);

      const c = Math.cos(rot);
      const s = Math.sin(rot);
      g.fillStyle(shard.color, invT * 0.95);
      g.lineStyle(1, 0x020617, invT * 0.8);
      p4[0].set(sx + c * sz * 1.3, sy + s * sz * 1.3);
      p4[1].set(sx - s * sz * 0.7, sy + c * sz * 0.7);
      p4[2].set(sx - c * sz, sy - s * sz);
      p4[3].set(sx + s * sz * 0.7, sy - c * sz * 0.7);
      g.fillPoints(p4, true);
      g.strokePoints(p4, true);
    }
  }

  private drawTelegraph(): void {
    const g = this.telegraphGraphics;
    if (!this.telegraphActive) {
      if (this.telegraphHasDrawn) {
        g.clear();
        this.telegraphHasDrawn = false;
      }
      return;
    }

    g.clear();
    this.telegraphHasDrawn = true;

    const angle = this.telegraphAngle;
    const progress = Phaser.Math.Clamp(this.telegraphProgress, 0.05, 1);

    if (this.telegraphKind === 'SNIPER_LASER') {
      const range = Math.max(240, this.telegraphRangePx || 620);
      const muzzle = this.getMuzzleWorldPosition();
      const endX = this.x + Math.cos(angle) * range;
      const endY = this.y + Math.sin(angle) * range;
      const pulseAlpha =
        0.38 + 0.55 * Math.abs(Math.sin(this.pulseClockMs * 0.022));

      // Haz exterior difuso
      g.lineStyle(5.5, 0xa855f7, pulseAlpha * 0.32);
      g.beginPath();
      g.moveTo(muzzle.x, muzzle.y);
      g.lineTo(endX, endY);
      g.strokePath();

      // Línea láser central que se afila al completar el apuntado
      g.lineStyle(
        1.5 + progress * 1.8,
        progress > 0.78 ? 0xffffff : 0xf0abfc,
        Math.min(1, 0.55 + progress * 0.45)
      );
      g.beginPath();
      g.moveTo(muzzle.x, muzzle.y);
      g.lineTo(endX, endY);
      g.strokePath();

      // Retícula romboidal giratoria en el punto final
      const retRadius = 11 - progress * 5;
      g.lineStyle(1.6, 0xf0abfc, 0.9);
      const rRot = this.pulseClockMs * 0.008;
      const p4 = this.poly4;
      for (let i = 0; i < 4; i += 1) {
        const a = rRot + (i * Math.PI) / 2;
        p4[i].set(
          endX + Math.cos(a) * retRadius,
          endY + Math.sin(a) * retRadius
        );
      }
      g.strokePoints(p4, true);
      g.fillStyle(0xf0abfc, 0.92);
      g.fillCircle(endX, endY, 2.8 + progress * 2);
      return;
    }

    if (
      this.telegraphKind === 'HEAVY_SLAM' ||
      this.telegraphKind === 'MELEE_SLASH'
    ) {
      const range = Math.max(54, this.telegraphRangePx || 82);
      const halfArc =
        (((this.spec.weapon.arcDeg || 110) * 0.5) * Math.PI) / 180;
      const color =
        this.telegraphKind === 'HEAVY_SLAM' ? 0xf59e0b : 0xf43f5e;

      g.fillStyle(color, 0.12 + progress * 0.14);
      g.beginPath();
      g.moveTo(this.x, this.y);
      g.arc(this.x, this.y, range, angle - halfArc, angle + halfArc, false);
      g.closePath();
      g.fillPath();

      g.fillStyle(color, 0.24 + progress * 0.26);
      g.beginPath();
      g.moveTo(this.x, this.y);
      g.arc(
        this.x,
        this.y,
        range * progress,
        angle - halfArc,
        angle + halfArc,
        false
      );
      g.closePath();
      g.fillPath();

      g.lineStyle(2, progress > 0.8 ? 0xfef08a : color, 0.9);
      g.beginPath();
      g.moveTo(this.x, this.y);
      g.arc(this.x, this.y, range, angle - halfArc, angle + halfArc, false);
      g.closePath();
      g.strokePath();
      return;
    }

    if (this.telegraphKind === 'SABOTAGE_CHANNEL') {
      const ringRadius = Math.max(32, this.telegraphRangePx || 44);
      const pulseAlpha =
        0.45 + 0.45 * Math.abs(Math.sin(this.pulseClockMs * 0.015));
      g.fillStyle(0xfacc15, 0.1 + progress * 0.14);
      g.fillCircle(this.x, this.y, ringRadius);
      g.lineStyle(1.8, 0xfde047, pulseAlpha);
      g.strokeCircle(this.x, this.y, ringRadius);
      g.lineStyle(3.5, 0xfacc15, 0.95);
      g.beginPath();
      g.arc(
        this.x,
        this.y,
        ringRadius + 5,
        -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * progress,
        false
      );
      g.strokePath();
      return;
    }

    if (this.telegraphKind === 'DEMOLITION_CHARGE') {
      const blastRadius = Math.max(85, this.telegraphRangePx || 145);
      const pulseAlpha =
        0.48 + 0.45 * Math.abs(Math.sin(this.pulseClockMs * 0.022));
      g.fillStyle(0xef4444, 0.11 + progress * 0.18);
      g.fillCircle(this.x, this.y, blastRadius);
      g.fillStyle(0xf97316, 0.2 + progress * 0.28);
      g.fillCircle(this.x, this.y, blastRadius * progress);
      g.lineStyle(2.4, 0xfb923c, pulseAlpha);
      g.strokeCircle(this.x, this.y, blastRadius);
      g.lineStyle(2, 0xfef08a, 0.9);
      g.strokeCircle(this.x, this.y, blastRadius * progress);
    }
  }

  private drawBodyAndWeapon(): void {
    const g = this.bodyGraphics;
    g.clear();

    const r = this.spec.radiusPx;
    const isHitFlash = this.hitFlashTimerMs > 0;
    const isStunned = this.aiState === 'STUNNED' || this.animState === 'STUNNED';
    const isPreparing = this.animState === 'PREPARE' || this.telegraphActive;
    const isReloading = this.aiState === 'RELOAD' || this.animState === 'RELOAD';

    const stunWobbleX = isStunned ? Math.sin(this.pulseClockMs * 0.035) * 1.4 : 0;
    const cx = this.x + this.hitJoltX + stunWobbleX;
    const cy = this.y + this.hitJoltY;

    const primaryColor = isHitFlash ? 0xffffff : this.cachedPrimaryColor;
    const accentColor = isHitFlash ? 0xfef08a : this.cachedAccentColor;
    const weaponColor = this.cachedWeaponColor;

    const aimRot = this.renderedAimAngle;
    const cosA = Math.cos(aimRot);
    const sinA = Math.sin(aimRot);
    const perpX = -sinA;
    const perpY = cosA;

    const footRot = this.renderedFacingAngle;
    const fCos = Math.cos(footRot);
    const fSin = Math.sin(footRot);
    const fPerpX = -fSin;
    const fPerpY = fCos;

    const breathScale = 1 + Math.sin(this.idlePhaseRad) * 0.025;
    const isMovingFast =
      this.animState === 'RUN' || this.vx * this.vx + this.vy * this.vy > 175 * 175;

    this.projCtx.cx = cx;
    this.projCtx.cy = cy;
    this.projCtx.cosA = cosA;
    this.projCtx.sinA = sinA;
    this.projCtx.perpX = perpX;
    this.projCtx.perpY = perpY;
    this.projCtx.scale = breathScale;

    // 1. Sombra de anclaje al suelo + halo hostil sutil de alto contraste
    g.fillStyle(0x020617, 0.62);
    g.fillEllipse(cx, cy + 3.5, (r + 5) * 2, (r + 3.2) * 2);

    const hostileRingColor = this.isInvasionUnit ? 0xf43f5e : accentColor;
    const ringAlpha = this.isInvasionUnit
      ? 0.42 + 0.25 * Math.abs(Math.sin(this.pulseClockMs * 0.008))
      : 0.26;
    g.lineStyle(1.4, hostileRingColor, ringAlpha);
    g.strokeCircle(cx, cy, r + 4.5);

    // 2. Aura de escudo defensivo del Ingeniero (`hasDefensiveBuff` / `shieldHp > 0`)
    if (this.hasDefensiveBuff || this.shieldHp > 0) {
      const hexPts = this.poly6;
      const hexR = r + 7.5;
      const spin = this.pulseClockMs * 0.0014;
      for (let i = 0; i < 6; i += 1) {
        const a = spin + (i * Math.PI) / 3;
        hexPts[i].set(cx + Math.cos(a) * hexR, cy + Math.sin(a) * hexR);
      }
      g.lineStyle(1.8, 0x2dd4bf, 0.82);
      g.strokePoints(hexPts, true);
    }

    // 3. Estela de impulso si corre o embiste (Asaltante / Saboteador)
    if (
      isMovingFast &&
      (this.classId === 'ASSAULTER' || this.classId === 'SABOTEUR')
    ) {
      const tailX = cx - fCos * (r + 9);
      const tailY = cy - fSin * (r + 9);
      g.lineStyle(2.2, accentColor, 0.45);
      g.beginPath();
      g.moveTo(cx - fCos * r, cy - fSin * r);
      g.lineTo(tailX, tailY);
      g.strokePath();
    }

    // 4. Botas tácticas articuladas alineadas con la dirección de desplazamiento
    const strideAmp = isMovingFast ? 6.2 : 4.2;
    const stride = Math.sin(this.walkPhaseRad) * strideAmp;
    const footSep = r * 0.44;
    const bootLen =
      this.classId === 'HEAVY' || this.classId === 'DEMOLITION' ? 5.6 : 4.6;
    const bootW =
      this.classId === 'HEAVY' || this.classId === 'DEMOLITION' ? 3.4 : 2.6;
    this.drawBoot(g, cx, cy, fCos, fSin, fPerpX, fPerpY, stride, -footSep, bootLen, bootW);
    this.drawBoot(g, cx, cy, fCos, fSin, fPerpX, fPerpY, -stride, footSep, bootLen, bootW);

    // 5. Mochila / módulo dorsal característico por clase
    this.drawClassBackpack(g, accentColor, weaponColor);

    // 6. Arma y brazos de combate según clase
    this.drawClassWeapon(
      g,
      cx,
      cy,
      r,
      aimRot,
      cosA,
      sinA,
      perpX,
      perpY,
      weaponColor,
      accentColor,
      isPreparing
    );

    // 7. Torso blindado, hombreras y casco/visor único por clase
    this.drawClassChassisAndHelmet(
      g,
      cx,
      cy,
      r,
      cosA,
      sinA,
      perpX,
      perpY,
      primaryColor,
      accentColor,
      weaponColor,
      isStunned,
      isHitFlash
    );

    // 8. Indicador visual de RECARGA alrededor del enemigo
    if (isReloading) {
      const reloadDuration = Math.max(800, this.spec.weapon.reloadTimeMs || 1600);
      const reloadPct = Phaser.Math.Clamp(
        (this.reloadClockMs % reloadDuration) / reloadDuration,
        0.06,
        1
      );
      g.lineStyle(2.4, 0x38bdf8, 0.92);
      g.beginPath();
      g.arc(
        cx,
        cy,
        r + 7.5,
        -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * reloadPct,
        false
      );
      g.strokePath();
    }

    // 9. Estrellas / chispas orbitales de ATURDIMIENTO
    if (isStunned) {
      g.lineStyle(1.8, 0xfbbf24, 0.95);
      for (let i = 0; i < 3; i += 1) {
        const starAngle = this.pulseClockMs * 0.009 + (i * Math.PI * 2) / 3;
        const sx = cx + Math.cos(starAngle) * (r + 7);
        const sy = cy + Math.sin(starAngle) * (r + 7);
        g.fillStyle(0xfef08a, 0.95);
        g.fillCircle(sx, sy, 2.2);
        g.strokeCircle(sx, sy, 3.6);
      }
    }
  }

  private drawBoot(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    fCos: number,
    fSin: number,
    fPerpX: number,
    fPerpY: number,
    forwardOff: number,
    sideOff: number,
    bootLen: number,
    bootW: number
  ): void {
    const bx = cx + fCos * forwardOff + fPerpX * sideOff;
    const by = cy + fSin * forwardOff + fPerpY * sideOff;
    const dxL = fCos * bootLen;
    const dyL = fSin * bootLen;
    const dxW = fPerpX * bootW;
    const dyW = fPerpY * bootW;
    const p4 = this.poly4;
    p4[0].set(bx + dxL + dxW, by + dyL + dyW);
    p4[1].set(bx + dxL - dxW, by + dyL - dyW);
    p4[2].set(bx - dxL - dxW, by - dyL - dyW);
    p4[3].set(bx - dxL + dxW, by - dyL + dyW);
    g.fillStyle(0x0f172a, 1);
    g.lineStyle(1.2, 0x64748b, 0.9);
    g.fillPoints(p4, true);
    g.strokePoints(p4, true);
  }

  private drawClassBackpack(
    g: Phaser.GameObjects.Graphics,
    accentColor: number,
    weaponColor: number
  ): void {
    const r = this.spec.radiusPx;
    const p4 = this.poly4;

    if (this.classId === 'HEAVY') {
      this.setPt(p4[0], -r * 0.55, -r * 0.62);
      this.setPt(p4[1], -r * 1.18, -r * 0.45);
      this.setPt(p4[2], -r * 1.18, r * 0.45);
      this.setPt(p4[3], -r * 0.55, r * 0.62);
      g.fillStyle(0x1e293b, 1);
      g.lineStyle(1.6, 0x94a3b8, 0.95);
      g.fillPoints(p4, true);
      g.strokePoints(p4, true);

      this.setPt(p4[0], -r * 0.72, -r * 0.24);
      this.setPt(p4[1], -r * 1.05, -r * 0.16);
      this.setPt(p4[2], -r * 1.05, r * 0.16);
      this.setPt(p4[3], -r * 0.72, r * 0.24);
      g.fillStyle(0xf59e0b, 0.95);
      g.fillPoints(p4, true);
      return;
    }

    if (this.classId === 'DEMOLITION') {
      this.setPt(p4[0], -r * 0.52, -r * 0.68);
      this.setPt(p4[1], -r * 1.22, -r * 0.55);
      this.setPt(p4[2], -r * 1.22, r * 0.55);
      this.setPt(p4[3], -r * 0.52, r * 0.68);
      g.fillStyle(0x271316, 1);
      g.lineStyle(1.8, 0xf97316, 0.95);
      g.fillPoints(p4, true);
      g.strokePoints(p4, true);

      const pulse = 0.65 + 0.35 * Math.sin(this.pulseClockMs * 0.014);
      const cellCenter = this.setPt(this.tmpA, -r * 0.88, 0);
      g.fillStyle(0xfb923c, pulse);
      g.fillCircle(cellCenter.x, cellCenter.y, 4.4);
      g.lineStyle(1.2, 0xfef08a, 0.9);
      g.strokeCircle(cellCenter.x, cellCenter.y, 4.4);
      return;
    }

    if (this.classId === 'SNIPER') {
      const p5 = this.poly5;
      this.setPt(p5[0], -r * 0.25, -r * 0.78);
      this.setPt(p5[1], -r * 1.35, -r * 0.42);
      this.setPt(p5[2], -r * 0.95, 0);
      this.setPt(p5[3], -r * 1.35, r * 0.42);
      this.setPt(p5[4], -r * 0.25, r * 0.78);
      g.fillStyle(0x1e1b4b, 0.95);
      g.lineStyle(1.4, accentColor, 0.85);
      g.fillPoints(p5, true);
      g.strokePoints(p5, true);
      return;
    }

    if (this.classId === 'SUPPORT_ENGINEER') {
      this.setPt(p4[0], -r * 0.48, -r * 0.58);
      this.setPt(p4[1], -r * 1.08, -r * 0.52);
      this.setPt(p4[2], -r * 1.08, r * 0.52);
      this.setPt(p4[3], -r * 0.48, r * 0.58);
      g.fillStyle(0x0f172a, 1);
      g.lineStyle(1.4, 0x2dd4bf, 0.95);
      g.fillPoints(p4, true);
      g.strokePoints(p4, true);

      const antL0 = this.setPt(this.tmpA, -r * 0.95, -r * 0.42);
      const antL1 = this.setPt(this.tmpB, -r * 1.45, -r * 0.58);
      const antR0 = this.setPt(this.tmpC, -r * 0.95, r * 0.42);
      const antR1 = this.setPt(this.tmpD, -r * 1.45, r * 0.58);
      g.lineStyle(1.8, 0x5eead4, 0.95);
      g.beginPath();
      g.moveTo(antL0.x, antL0.y);
      g.lineTo(antL1.x, antL1.y);
      g.moveTo(antR0.x, antR0.y);
      g.lineTo(antR1.x, antR1.y);
      g.strokePath();
      g.fillStyle(0x99f6e4, 1);
      g.fillCircle(antL1.x, antL1.y, 2);
      g.fillCircle(antR1.x, antR1.y, 2);
      return;
    }

    if (this.classId === 'SABOTEUR') {
      this.setPt(p4[0], -r * 0.45, -r * 0.52);
      this.setPt(p4[1], -r * 1.05, -r * 0.36);
      this.setPt(p4[2], -r * 1.05, r * 0.36);
      this.setPt(p4[3], -r * 0.45, r * 0.52);
      g.fillStyle(0x1c1917, 1);
      g.lineStyle(1.4, 0xfacc15, 0.95);
      g.fillPoints(p4, true);
      g.strokePoints(p4, true);
      const beacon = this.setPt(this.tmpA, -r * 0.85, 0);
      g.fillStyle(0xfef08a, 0.95);
      g.fillCircle(beacon.x, beacon.y, 2.8);
      return;
    }

    if (this.classId === 'SHOTGUNNER') {
      const leftDrum = this.setPt(this.tmpA, -r * 0.82, -r * 0.34);
      const rightDrum = this.setPt(this.tmpB, -r * 0.82, r * 0.34);
      g.fillStyle(0x1e293b, 1);
      g.lineStyle(1.4, weaponColor, 0.95);
      g.fillCircle(leftDrum.x, leftDrum.y, 4.4);
      g.strokeCircle(leftDrum.x, leftDrum.y, 4.4);
      g.fillCircle(rightDrum.x, rightDrum.y, 4.4);
      g.strokeCircle(rightDrum.x, rightDrum.y, 4.4);
      return;
    }

    // ASSAULTER / RIFLEMAN
    this.setPt(p4[0], -r * 0.45, -r * 0.5);
    this.setPt(p4[1], -r * 0.95, -r * 0.42);
    this.setPt(p4[2], -r * 0.95, r * 0.42);
    this.setPt(p4[3], -r * 0.45, r * 0.5);
    g.fillStyle(0x0f172a, 1);
    g.lineStyle(1.3, 0x64748b, 0.95);
    g.fillPoints(p4, true);
    g.strokePoints(p4, true);
    const led = this.setPt(this.tmpA, -r * 0.76, 0);
    g.fillStyle(weaponColor, 0.95);
    g.fillCircle(led.x, led.y, 2.2);
  }

  private drawClassWeapon(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    r: number,
    aimRot: number,
    cosA: number,
    sinA: number,
    perpX: number,
    perpY: number,
    weaponColor: number,
    accentColor: number,
    isPreparing: boolean
  ): void {
    const swingProgress =
      this.attackSwingTimerMs > 0
        ? 1 - this.attackSwingTimerMs / Math.max(1, this.attackSwingDurationMs)
        : 0;
    const isSwinging = this.attackSwingTimerMs > 0;
    const recoilPx =
      this.firearmRecoilTimerMs > 0
        ? Math.sin((this.firearmRecoilTimerMs / 160) * Math.PI) * 4.5
        : 0;

    const rightHandX = cx + cosA * (r * 0.38 - recoilPx) + perpX * (r * 0.58);
    const rightHandY = cy + sinA * (r * 0.38 - recoilPx) + perpY * (r * 0.58);
    const leftHandX = cx + cosA * (r * 0.36 - recoilPx * 0.6) - perpX * (r * 0.58);
    const leftHandY = cy + sinA * (r * 0.36 - recoilPx * 0.6) - perpY * (r * 0.58);

    if (this.classId === 'ASSAULTER') {
      const mainSwing = isSwinging
        ? -1.05 + swingProgress * 2.25
        : isPreparing
          ? -0.72
          : 0.22;
      const offSwing = isSwinging
        ? 0.95 - swingProgress * 1.9
        : isPreparing
          ? 0.65
          : -0.25;

      const mAngle = aimRot + mainSwing;
      const mTipX = rightHandX + Math.cos(mAngle) * 26;
      const mTipY = rightHandY + Math.sin(mAngle) * 26;
      g.lineStyle(6, weaponColor, 0.35);
      g.beginPath();
      g.moveTo(rightHandX, rightHandY);
      g.lineTo(mTipX, mTipY);
      g.strokePath();
      g.lineStyle(3.4, weaponColor, 0.98);
      g.beginPath();
      g.moveTo(rightHandX, rightHandY);
      g.lineTo(mTipX, mTipY);
      g.strokePath();
      g.lineStyle(1.3, 0xffffff, 0.95);
      g.beginPath();
      g.moveTo(rightHandX, rightHandY);
      g.lineTo(mTipX, mTipY);
      g.strokePath();

      const oAngle = aimRot + offSwing;
      const oTipX = leftHandX + Math.cos(oAngle) * 18;
      const oTipY = leftHandY + Math.sin(oAngle) * 18;
      g.lineStyle(2.8, weaponColor, 0.95);
      g.beginPath();
      g.moveTo(leftHandX, leftHandY);
      g.lineTo(oTipX, oTipY);
      g.strokePath();
      g.lineStyle(1.1, 0xffffff, 0.85);
      g.beginPath();
      g.moveTo(leftHandX, leftHandY);
      g.lineTo(oTipX, oTipY);
      g.strokePath();

      if (isSwinging) {
        const slashAlpha = Math.sin(swingProgress * Math.PI) * 0.72;
        g.lineStyle(4.5, weaponColor, slashAlpha * 0.5);
        g.beginPath();
        g.arc(cx, cy, r + 20, aimRot - 0.95, aimRot + 0.95, false);
        g.strokePath();
        g.lineStyle(1.8, 0xffffff, slashAlpha * 0.9);
        g.beginPath();
        g.arc(cx, cy, r + 21, aimRot - 0.82, aimRot + 0.82, false);
        g.strokePath();
      }
      return;
    }

    if (this.classId === 'HEAVY') {
      const hammerSwing = isSwinging
        ? -1.15 + swingProgress * 2.35
        : isPreparing
          ? -0.95 - this.telegraphProgress * 0.28
          : 0.35;
      const hAngle = aimRot + hammerSwing;
      const hCos = Math.cos(hAngle);
      const hSin = Math.sin(hAngle);
      const hPerpX = -hSin;
      const hPerpY = hCos;

      const gripX = cx + cosA * (r * 0.25) + perpX * (r * 0.55);
      const gripY = cy + sinA * (r * 0.25) + perpY * (r * 0.55);
      const headX = gripX + hCos * 28;
      const headY = gripY + hSin * 28;

      g.lineStyle(4.2, 0x64748b, 1);
      g.beginPath();
      g.moveTo(gripX - hCos * 6, gripY - hSin * 6);
      g.lineTo(headX, headY);
      g.strokePath();

      const hw = 10.5;
      const hl = 5.5;
      const p4 = this.poly4;
      p4[0].set(headX + hCos * hl + hPerpX * hw, headY + hSin * hl + hPerpY * hw);
      p4[1].set(headX + hCos * hl - hPerpX * hw, headY + hSin * hl - hPerpY * hw);
      p4[2].set(headX - hCos * hl - hPerpX * hw, headY - hSin * hl - hPerpY * hw);
      p4[3].set(headX - hCos * hl + hPerpX * hw, headY - hSin * hl + hPerpY * hw);
      g.fillStyle(0x334155, 1);
      g.lineStyle(2, weaponColor, 0.98);
      g.fillPoints(p4, true);
      g.strokePoints(p4, true);

      g.lineStyle(3.2, isPreparing || isSwinging ? 0xfef08a : weaponColor, 0.95);
      g.beginPath();
      g.moveTo(
        headX + hCos * hl + hPerpX * (hw * 0.75),
        headY + hSin * hl + hPerpY * (hw * 0.75)
      );
      g.lineTo(
        headX + hCos * hl - hPerpX * (hw * 0.75),
        headY + hSin * hl - hPerpY * (hw * 0.75)
      );
      g.strokePath();

      if (isSwinging) {
        const arcAlpha = Math.sin(swingProgress * Math.PI) * 0.75;
        g.lineStyle(6, 0xf59e0b, arcAlpha * 0.55);
        g.beginPath();
        g.arc(cx, cy, r + 26, aimRot - 1.05, aimRot + 1.05, false);
        g.strokePath();
      }
      return;
    }

    if (this.classId === 'SNIPER') {
      const stockX = cx + cosA * (-4 - recoilPx) + perpX * (r * 0.34);
      const stockY = cy + sinA * (-4 - recoilPx) + perpY * (r * 0.34);
      const muzzleX = cx + cosA * (r * 0.4 + 31 - recoilPx) + perpX * (r * 0.34);
      const muzzleY = cy + sinA * (r * 0.4 + 31 - recoilPx) + perpY * (r * 0.34);
      const midX = (stockX + muzzleX) * 0.5;
      const midY = (stockY + muzzleY) * 0.5;

      g.lineStyle(4.2, 0x0f172a, 1);
      g.beginPath();
      g.moveTo(stockX, stockY);
      g.lineTo(muzzleX, muzzleY);
      g.strokePath();

      g.lineStyle(1.8, weaponColor, 0.95);
      g.beginPath();
      g.moveTo(midX, midY);
      g.lineTo(muzzleX, muzzleY);
      g.strokePath();

      g.fillStyle(isPreparing ? 0xf0abfc : weaponColor, 1);
      g.fillCircle(muzzleX, muzzleY, isPreparing ? 3.8 : 2.6);
      if (this.firearmRecoilTimerMs > 110) {
        g.fillStyle(0xf0abfc, 0.85);
        g.fillCircle(muzzleX + cosA * 4, muzzleY + sinA * 4, 6.5);
      }
      return;
    }

    if (this.classId === 'SHOTGUNNER') {
      const baseX = cx + cosA * (2 - recoilPx) + perpX * (r * 0.42);
      const baseY = cy + sinA * (2 - recoilPx) + perpY * (r * 0.42);
      const muzzleX = cx + cosA * (r * 0.4 + 20 - recoilPx) + perpX * (r * 0.42);
      const muzzleY = cy + sinA * (r * 0.4 + 20 - recoilPx) + perpY * (r * 0.42);

      g.lineStyle(6.4, 0x1e293b, 1);
      g.beginPath();
      g.moveTo(baseX, baseY);
      g.lineTo(muzzleX, muzzleY);
      g.strokePath();
      g.lineStyle(2.4, weaponColor, 0.95);
      g.beginPath();
      g.moveTo(baseX + cosA * 5, baseY + sinA * 5);
      g.lineTo(muzzleX, muzzleY);
      g.strokePath();

      g.fillStyle(0xfdba74, 0.95);
      g.fillCircle(muzzleX + perpX * 1.8, muzzleY + perpY * 1.8, 2);
      g.fillCircle(muzzleX - perpX * 1.8, muzzleY - perpY * 1.8, 2);
      if (this.firearmRecoilTimerMs > 85) {
        g.fillStyle(0xf97316, 0.8);
        g.fillCircle(muzzleX + cosA * 5, muzzleY + sinA * 5, 7);
      }
      return;
    }

    if (this.classId === 'DEMOLITION') {
      const baseX = cx + cosA * (3 - recoilPx) + perpX * (r * 0.45);
      const baseY = cy + sinA * (3 - recoilPx) + perpY * (r * 0.45);
      const muzzleX = cx + cosA * (r * 0.4 + 23 - recoilPx) + perpX * (r * 0.45);
      const muzzleY = cy + sinA * (r * 0.4 + 23 - recoilPx) + perpY * (r * 0.45);

      g.lineStyle(7.2, 0x271316, 1);
      g.beginPath();
      g.moveTo(baseX, baseY);
      g.lineTo(muzzleX, muzzleY);
      g.strokePath();
      g.lineStyle(2.6, 0xf97316, 0.96);
      g.beginPath();
      g.moveTo(baseX + cosA * 4, baseY + sinA * 4);
      g.lineTo(muzzleX, muzzleY);
      g.strokePath();

      const chargeR = isPreparing ? 5 + this.telegraphProgress * 3 : 4.2;
      g.fillStyle(0xfb923c, 0.95);
      g.fillCircle(muzzleX, muzzleY, chargeR);
      g.fillStyle(0xfef08a, 0.92);
      g.fillCircle(muzzleX, muzzleY, chargeR * 0.5);
      return;
    }

    if (this.classId === 'SUPPORT_ENGINEER') {
      g.fillStyle(0x0f172a, 1);
      g.lineStyle(1.8, 0x2dd4bf, 0.95);
      g.fillCircle(leftHandX + cosA * 3, leftHandY + sinA * 3, 4.2);
      g.strokeCircle(leftHandX + cosA * 3, leftHandY + sinA * 3, 4.2);
      g.fillStyle(0x99f6e4, 0.9);
      g.fillCircle(leftHandX + cosA * 4, leftHandY + sinA * 4, 1.8);

      const muzzleX = rightHandX + cosA * 15;
      const muzzleY = rightHandY + sinA * 15;
      g.lineStyle(3.8, 0x0f172a, 1);
      g.beginPath();
      g.moveTo(rightHandX, rightHandY);
      g.lineTo(muzzleX, muzzleY);
      g.strokePath();
      g.lineStyle(1.6, weaponColor, 0.95);
      g.beginPath();
      g.moveTo(rightHandX + cosA * 4, rightHandY + sinA * 4);
      g.lineTo(muzzleX, muzzleY);
      g.strokePath();
      if (this.firearmRecoilTimerMs > 85) {
        g.fillStyle(weaponColor, 0.85);
        g.fillCircle(muzzleX + cosA * 3, muzzleY + sinA * 3, 5);
      }
      return;
    }

    if (this.classId === 'SABOTEUR') {
      const muzzleX = rightHandX + cosA * 16;
      const muzzleY = rightHandY + sinA * 16;
      g.lineStyle(3.8, 0x1c1917, 1);
      g.beginPath();
      g.moveTo(rightHandX, rightHandY);
      g.lineTo(muzzleX, muzzleY);
      g.strokePath();
      g.fillStyle(0xfacc15, 0.98);
      g.fillCircle(muzzleX, muzzleY, 3.2);

      g.lineStyle(1.6, 0xfef08a, 0.9);
      g.strokeCircle(leftHandX + cosA * 3, leftHandY + sinA * 3, 3.4);
      return;
    }

    // RIFLEMAN
    const baseX = cx + cosA * (1 - recoilPx) + perpX * (r * 0.36);
    const baseY = cy + sinA * (1 - recoilPx) + perpY * (r * 0.36);
    const muzzleX = cx + cosA * (r * 0.4 + 23 - recoilPx) + perpX * (r * 0.36);
    const muzzleY = cy + sinA * (r * 0.4 + 23 - recoilPx) + perpY * (r * 0.36);

    g.lineStyle(3, 0x1e293b, 1);
    g.beginPath();
    g.moveTo(leftHandX, leftHandY);
    g.lineTo(baseX + cosA * 11, baseY + sinA * 11);
    g.strokePath();

    g.lineStyle(4.8, 0x0f172a, 1);
    g.beginPath();
    g.moveTo(baseX, baseY);
    g.lineTo(muzzleX, muzzleY);
    g.strokePath();
    g.lineStyle(2, weaponColor, 0.98);
    g.beginPath();
    g.moveTo(baseX + cosA * 6, baseY + sinA * 6);
    g.lineTo(muzzleX, muzzleY);
    g.strokePath();
    g.fillStyle(accentColor, 1);
    g.fillCircle(muzzleX, muzzleY, 2.4);

    if (this.firearmRecoilTimerMs > 85) {
      g.fillStyle(weaponColor, 0.85);
      g.fillCircle(muzzleX + cosA * 4, muzzleY + sinA * 4, 5.5);
    }
  }

  private drawClassChassisAndHelmet(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    r: number,
    cosA: number,
    sinA: number,
    perpX: number,
    perpY: number,
    primaryColor: number,
    accentColor: number,
    weaponColor: number,
    isStunned: boolean,
    isHitFlash: boolean
  ): void {
    const visorColor = isStunned ? 0xfbbf24 : isHitFlash ? 0xffffff : weaponColor;
    const p4 = this.poly4;
    const p5 = this.poly5;
    const p6 = this.poly6;
    const p8 = this.poly8;

    if (this.classId === 'HEAVY') {
      this.setPt(p8[0], r * 0.52, -r * 0.96);
      this.setPt(p8[1], -r * 0.45, -r * 1.08);
      this.setPt(p8[2], -r * 0.85, -r * 0.65);
      this.setPt(p8[3], -r * 0.85, r * 0.65);
      this.setPt(p8[4], -r * 0.45, r * 1.08);
      this.setPt(p8[5], r * 0.52, r * 0.96);
      this.setPt(p8[6], r * 0.85, r * 0.48);
      this.setPt(p8[7], r * 0.85, -r * 0.48);
      g.fillStyle(primaryColor, 0.98);
      g.lineStyle(2.4, 0x020617, 1);
      g.fillPoints(p8, true);
      g.strokePoints(p8, true);

      this.setPt(p4[0], r * 0.42, -r * 0.62);
      this.setPt(p4[1], -r * 0.45, -r * 0.68);
      this.setPt(p4[2], -r * 0.45, r * 0.68);
      this.setPt(p4[3], r * 0.42, r * 0.62);
      g.fillStyle(0x1e293b, 0.92);
      g.lineStyle(1.6, accentColor, 0.92);
      g.fillPoints(p4, true);
      g.strokePoints(p4, true);

      const headX = cx + cosA * 3;
      const headY = cy + sinA * 3;
      g.fillStyle(0x0f172a, 1);
      g.lineStyle(1.8, accentColor, 0.95);
      g.fillCircle(headX, headY, 8.8);
      g.strokeCircle(headX, headY, 8.8);

      const vL = this.setPt(this.tmpA, 9.5, -5.2);
      const vR = this.setPt(this.tmpB, 9.5, 5.2);
      g.lineStyle(3.2, visorColor, 1);
      g.beginPath();
      g.moveTo(vL.x, vL.y);
      g.lineTo(vR.x, vR.y);
      g.strokePath();
      return;
    }

    if (this.classId === 'DEMOLITION') {
      for (let i = 0; i < 8; i += 1) {
        const a = this.renderedAimAngle + Math.PI / 8 + (i * Math.PI) / 4;
        p8[i].set(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
      g.fillStyle(primaryColor, 0.98);
      g.lineStyle(2.4, 0x020617, 1);
      g.fillPoints(p8, true);
      g.strokePoints(p8, true);

      this.setPt(p4[0], r * 0.72, -r * 0.52);
      this.setPt(p4[1], r * 0.25, -r * 0.78);
      this.setPt(p4[2], r * 0.25, r * 0.78);
      this.setPt(p4[3], r * 0.72, r * 0.52);
      g.fillStyle(0x1f1215, 0.95);
      g.lineStyle(1.8, 0xf97316, 0.95);
      g.fillPoints(p4, true);
      g.strokePoints(p4, true);

      g.fillStyle(0x18181b, 1);
      g.lineStyle(1.8, accentColor, 0.95);
      g.fillCircle(cx + cosA * 2.5, cy + sinA * 2.5, 8.2);
      g.strokeCircle(cx + cosA * 2.5, cy + sinA * 2.5, 8.2);

      const vL = this.setPt(this.tmpA, 8.5, -4.5);
      const vR = this.setPt(this.tmpB, 8.5, 4.5);
      g.lineStyle(3, 0xfb923c, 1);
      g.beginPath();
      g.moveTo(vL.x, vL.y);
      g.lineTo(vR.x, vR.y);
      g.strokePath();
      return;
    }

    if (this.classId === 'ASSAULTER') {
      this.setPt(p6[0], r * 0.92, 0);
      this.setPt(p6[1], r * 0.35, r * 0.95);
      this.setPt(p6[2], -r * 0.72, r * 0.72);
      this.setPt(p6[3], -r * 0.45, 0);
      this.setPt(p6[4], -r * 0.72, -r * 0.72);
      this.setPt(p6[5], r * 0.35, -r * 0.95);
      g.fillStyle(primaryColor, 0.98);
      g.lineStyle(2.2, 0x020617, 1);
      g.fillPoints(p6, true);
      g.strokePoints(p6, true);

      g.lineStyle(1.5, accentColor, 0.95);
      g.strokePoints(p6, true);

      const head = this.setPt(this.tmpA, 2.2, 0);
      g.fillStyle(0x0f172a, 1);
      g.lineStyle(1.5, accentColor, 0.95);
      g.fillCircle(head.x, head.y, 7);
      g.strokeCircle(head.x, head.y, 7);

      const vTip = this.setPt(this.tmpB, 9.2, 0);
      const vL = this.setPt(this.tmpC, 5.5, -4.2);
      const vR = this.setPt(this.tmpD, 5.5, 4.2);
      g.lineStyle(2.4, visorColor, 1);
      g.beginPath();
      g.moveTo(vL.x, vL.y);
      g.lineTo(vTip.x, vTip.y);
      g.lineTo(vR.x, vR.y);
      g.strokePath();
      return;
    }

    if (this.classId === 'SNIPER') {
      this.setPt(p5[0], r * 0.85, 0);
      this.setPt(p5[1], r * 0.12, r * 0.86);
      this.setPt(p5[2], -r * 0.75, r * 0.52);
      this.setPt(p5[3], -r * 0.75, -r * 0.52);
      this.setPt(p5[4], r * 0.12, -r * 0.86);
      g.fillStyle(primaryColor, 0.98);
      g.lineStyle(2, 0x020617, 1);
      g.fillPoints(p5, true);
      g.strokePoints(p5, true);
      g.lineStyle(1.4, accentColor, 0.92);
      g.strokePoints(p5, true);

      const head = this.setPt(this.tmpA, 2, 0);
      g.fillStyle(0x0f172a, 1);
      g.lineStyle(1.4, accentColor, 0.95);
      g.fillCircle(head.x, head.y, 6.6);
      g.strokeCircle(head.x, head.y, 6.6);

      const optic = this.setPt(this.tmpB, 7.2, 0);
      g.fillStyle(visorColor, 1);
      g.fillCircle(optic.x, optic.y, 3.3);
      g.fillStyle(0xffffff, 0.95);
      g.fillCircle(optic.x + cosA * 0.8, optic.y + sinA * 0.8, 1.3);
      return;
    }

    if (this.classId === 'SABOTEUR') {
      this.setPt(p6[0], r * 1.05, 0);
      this.setPt(p6[1], -r * 0.55, r * 0.95);
      this.setPt(p6[2], -r * 0.85, r * 0.45);
      this.setPt(p6[3], -r * 0.35, 0);
      this.setPt(p6[4], -r * 0.85, -r * 0.45);
      this.setPt(p6[5], -r * 0.55, -r * 0.95);
      g.fillStyle(primaryColor, 0.98);
      g.lineStyle(2, 0x020617, 1);
      g.fillPoints(p6, true);
      g.strokePoints(p6, true);
      g.lineStyle(1.5, accentColor, 0.95);
      g.strokePoints(p6, true);

      const head = this.setPt(this.tmpA, 2.2, 0);
      g.fillStyle(0x18181b, 1);
      g.lineStyle(1.4, accentColor, 0.95);
      g.fillCircle(head.x, head.y, 6.5);
      g.strokeCircle(head.x, head.y, 6.5);

      const eyeL = this.setPt(this.tmpB, 6.5, -2.4);
      const eyeR = this.setPt(this.tmpC, 6.5, 2.4);
      g.fillStyle(0xfef08a, 1);
      g.fillCircle(eyeL.x, eyeL.y, 1.6);
      g.fillCircle(eyeR.x, eyeR.y, 1.6);
      return;
    }

    if (this.classId === 'SHOTGUNNER') {
      this.setPt(p6[0], r * 0.58, -r * 0.72);
      this.setPt(p6[1], r * 0.15, -r * 1.04);
      this.setPt(p6[2], -r * 0.65, -r * 0.92);
      this.setPt(p6[3], -r * 0.65, r * 0.92);
      this.setPt(p6[4], r * 0.15, r * 1.04);
      this.setPt(p6[5], r * 0.58, r * 0.72);
      g.fillStyle(primaryColor, 0.98);
      g.lineStyle(2.2, 0x020617, 1);
      g.fillPoints(p6, true);
      g.strokePoints(p6, true);

      this.setPt(p4[0], r * 0.5, -r * 0.45);
      this.setPt(p4[1], -r * 0.35, -r * 0.55);
      this.setPt(p4[2], -r * 0.35, r * 0.55);
      this.setPt(p4[3], r * 0.5, r * 0.45);
      g.fillStyle(0x1e293b, 0.95);
      g.lineStyle(1.4, accentColor, 0.95);
      g.fillPoints(p4, true);
      g.strokePoints(p4, true);

      const head = this.setPt(this.tmpA, 2.2, 0);
      g.fillStyle(0x0f172a, 1);
      g.lineStyle(1.6, accentColor, 0.95);
      g.fillCircle(head.x, head.y, 7.4);
      g.strokeCircle(head.x, head.y, 7.4);

      const vL = this.setPt(this.tmpB, 8.4, -3.8);
      const vR = this.setPt(this.tmpC, 8.4, 3.8);
      g.lineStyle(2.8, visorColor, 1);
      g.beginPath();
      g.moveTo(vL.x, vL.y);
      g.lineTo(vR.x, vR.y);
      g.strokePath();
      return;
    }

    if (this.classId === 'SUPPORT_ENGINEER') {
      this.setPt(p6[0], r * 0.55, -r * 0.65);
      this.setPt(p6[1], -r * 0.1, -r * 0.95);
      this.setPt(p6[2], -r * 0.7, -r * 0.65);
      this.setPt(p6[3], -r * 0.7, r * 0.65);
      this.setPt(p6[4], -r * 0.1, r * 0.95);
      this.setPt(p6[5], r * 0.55, r * 0.65);
      g.fillStyle(primaryColor, 0.98);
      g.lineStyle(2, 0x020617, 1);
      g.fillPoints(p6, true);
      g.strokePoints(p6, true);
      g.lineStyle(1.5, accentColor, 0.95);
      g.strokePoints(p6, true);

      const head = this.setPt(this.tmpA, 2, 0);
      g.fillStyle(0x1e293b, 1);
      g.lineStyle(1.6, 0x99f6e4, 0.98);
      g.fillCircle(head.x, head.y, 7.4);
      g.strokeCircle(head.x, head.y, 7.4);

      const visor = this.setPt(this.tmpB, 7.2, 0);
      g.fillStyle(visorColor, 0.98);
      g.fillCircle(visor.x, visor.y, 2.8);
      g.lineStyle(1.4, 0x99f6e4, 0.9);
      g.beginPath();
      g.moveTo(head.x - cosA * 2.5, head.y - sinA * 2.5);
      g.lineTo(head.x + cosA * 2.5, head.y + sinA * 2.5);
      g.moveTo(head.x - perpX * 2.5, head.y - perpY * 2.5);
      g.lineTo(head.x + perpX * 2.5, head.y + perpY * 2.5);
      g.strokePath();
      return;
    }

    // RIFLEMAN
    this.setPt(p4[0], r * 0.52, -r * 0.78);
    this.setPt(p4[1], -r * 0.55, -r * 0.88);
    this.setPt(p4[2], -r * 0.68, r * 0.78);
    this.setPt(p4[3], r * 0.52, r * 0.72);
    g.fillStyle(primaryColor, 0.98);
    g.lineStyle(2, 0x020617, 1);
    g.fillPoints(p4, true);
    g.strokePoints(p4, true);
    g.lineStyle(1.4, accentColor, 0.92);
    g.strokePoints(p4, true);

    this.setPt(p4[0], r * 0.55, -r * 0.55);
    this.setPt(p4[1], r * 0.12, -r * 1.05);
    this.setPt(p4[2], -r * 0.52, -r * 0.92);
    this.setPt(p4[3], -r * 0.25, -r * 0.52);
    g.fillStyle(0x1e293b, 1);
    g.lineStyle(1.5, accentColor, 0.95);
    g.fillPoints(p4, true);
    g.strokePoints(p4, true);

    const head = this.setPt(this.tmpA, 2.2, 0);
    g.fillStyle(0x0f172a, 1);
    g.lineStyle(1.5, accentColor, 0.95);
    g.fillCircle(head.x, head.y, 7.1);
    g.strokeCircle(head.x, head.y, 7.1);

    const vL = this.setPt(this.tmpB, 7.8, -3.5);
    const vR = this.setPt(this.tmpC, 7.8, 3.5);
    g.lineStyle(2.5, visorColor, 1);
    g.beginPath();
    g.moveTo(vL.x, vL.y);
    g.lineTo(vR.x, vR.y);
    g.strokePath();
  }

  private drawHudOverlay(): void {
    const g = this.hudGraphics;
    g.clear();

    const isHeavyClass =
      this.classId === 'HEAVY' || this.classId === 'DEMOLITION';
    const barWidth = isHeavyClass ? 40 : 32;
    const barHeight = 4;
    const barX = this.x - barWidth * 0.5;
    const barY = this.y - this.spec.radiusPx - 13;

    const hpRatio = Phaser.Math.Clamp(this.hp / this.maxHp, 0, 1);
    const isInCombatOrDamaged =
      hpRatio < 0.999 ||
      this.shieldHp > 0 ||
      this.aiState === 'COMBAT' ||
      this.aiState === 'STUNNED' ||
      this.aiState === 'RELOAD' ||
      this.telegraphActive;

    // Fondo compacto con marco oscuro de alto contraste
    g.fillStyle(0x020617, 0.88);
    g.fillRoundedRect(barX - 1.5, barY - 1.5, barWidth + 3, barHeight + 3, 2);
    g.lineStyle(0.8, 0x334155, 0.85);
    g.strokeRoundedRect(barX - 1.5, barY - 1.5, barWidth + 3, barHeight + 3, 2);

    // Estela de daño reciente (catch-up bar)
    if (this.displayedHpRatio > hpRatio + 0.01) {
      g.fillStyle(0xfef08a, 0.85);
      g.fillRect(
        barX,
        barY,
        Math.round(barWidth * this.displayedHpRatio),
        barHeight
      );
    }

    // Relleno de vida claramente hostil
    const hpColor =
      hpRatio > 0.55 ? 0xf43f5e : hpRatio > 0.28 ? 0xf97316 : 0xfbbf24;
    const fillW = Math.max(hpRatio > 0 ? 2 : 0, Math.round(barWidth * hpRatio));
    g.fillStyle(hpColor, 0.96);
    g.fillRect(barX, barY, fillW, barHeight);

    if (isHeavyClass) {
      g.lineStyle(0.8, 0x020617, 0.7);
      for (let i = 1; i <= 3; i += 1) {
        const tx = barX + (barWidth * i) / 4;
        g.beginPath();
        g.moveTo(tx, barY);
        g.lineTo(tx, barY + barHeight);
        g.strokePath();
      }
    }

    if (this.shieldHp > 0) {
      const shieldRatio = Phaser.Math.Clamp(this.shieldHp / 32, 0, 1);
      g.fillStyle(0x020617, 0.85);
      g.fillRect(barX - 1, barY - 4.5, barWidth + 2, 3);
      g.fillStyle(0x2dd4bf, 0.96);
      g.fillRect(
        barX,
        barY - 4,
        Math.max(3, Math.round(barWidth * shieldRatio)),
        2
      );
    }

    // Etiqueta de clase con caché para evitar actualizaciones innecesarias
    const classY = this.shieldHp > 0 ? barY - 5.5 : barY - 2.5;
    const classAlpha = isInCombatOrDamaged ? 0.96 : 0.65;
    if (!this.lastClassVisible) {
      this.classLabel.setVisible(true);
      this.lastClassVisible = true;
    }
    if (
      Math.abs(this.x - this.lastClassX) > 0.25 ||
      Math.abs(classY - this.lastClassY) > 0.25
    ) {
      this.classLabel.setPosition(this.x, classY);
      this.lastClassX = this.x;
      this.lastClassY = classY;
    }
    if (this.lastClassAlpha !== classAlpha) {
      this.classLabel.setAlpha(classAlpha);
      this.lastClassAlpha = classAlpha;
    }

    // Etiqueta táctica inferior con caché estricta de texto y color (0 cargas WebGL redundantes)
    let tacticalCue = '';
    let cueColor = '#fde68a';
    if (this.aiState === 'STUNNED' || this.animState === 'STUNNED') {
      tacticalCue = 'ATURDIDO';
      cueColor = '#fbbf24';
    } else if (this.telegraphKind === 'SABOTAGE_CHANNEL' && this.telegraphActive) {
      tacticalCue = 'SABOTAJE';
      cueColor = '#fde047';
    } else if (this.telegraphKind === 'DEMOLITION_CHARGE' && this.telegraphActive) {
      tacticalCue = 'CARGA';
      cueColor = '#fb923c';
    } else if (this.aiState === 'RELOAD' || this.animState === 'RELOAD') {
      tacticalCue = 'RECARGA';
      cueColor = '#7dd3fc';
    } else if (
      this.maxMagAmmo > 0 &&
      this.magAmmo === 0 &&
      this.aiState === 'COMBAT'
    ) {
      tacticalCue = 'SIN MUN.';
      cueColor = '#94a3b8';
    }

    if (tacticalCue) {
      if (this.lastStatusText !== tacticalCue) {
        this.statusLabel.setText(tacticalCue);
        this.lastStatusText = tacticalCue;
      }
      if (this.lastStatusColor !== cueColor) {
        this.statusLabel.setColor(cueColor);
        this.lastStatusColor = cueColor;
      }
      const statusY = this.y + this.spec.radiusPx + 6;
      if (
        Math.abs(this.x - this.lastStatusX) > 0.25 ||
        Math.abs(statusY - this.lastStatusY) > 0.25
      ) {
        this.statusLabel.setPosition(this.x, statusY);
        this.lastStatusX = this.x;
        this.lastStatusY = statusY;
      }
      if (!this.lastStatusVisible) {
        this.statusLabel.setVisible(true);
        this.lastStatusVisible = true;
      }
    } else if (this.lastStatusVisible) {
      this.statusLabel.setVisible(false);
      this.lastStatusVisible = false;
    }
  }

  public getPosition(): { x: number; y: number } {
    return { x: this.x, y: this.y };
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.deathShards.length = 0;
    this.telegraphGraphics.destroy();
    this.bodyGraphics.destroy();
    this.hudGraphics.destroy();
    this.classLabel.destroy();
    this.statusLabel.destroy();
  }
}
