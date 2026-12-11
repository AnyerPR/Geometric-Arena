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

const DEPTH_GROUND_ENEMY_TELEGRAPH = 28.4;
const DEPTH_GROUND_ENEMY_BODY = 30.8;
const DEPTH_GROUND_ENEMY_HUD = 41.8;

function hexToColorInt(hex: string, fallback: number = 0x38bdf8): number {
  const cleaned = hex.replace('#', '').trim();
  const parsed = parseInt(cleaned, 16);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const AI_STATE_BADGE_LABELS: Readonly<Record<GroundEnemyAIState, string>> = {
  PATROL: 'PATRULLA',
  INVESTIGATE: 'INVESTIGANDO',
  CHASE: 'PERSECUCIÓN',
  APPROACH: 'APROXIMACIÓN',
  COMBAT: 'COMBATE',
  RETREAT: 'REPLIEGUE',
  SEEK_COVER: 'COBERTURA',
  RELOAD: 'RECARGANDO',
  GUARD: 'VIGILANCIA',
  STUNNED: '¡ATURDIDO!',
};

/**
 * ETAPA 5.2 — Entidad visual de enemigo terrestre en la estación orbital Aegis-Hex.
 *
 * Representa las 6 clases (Asaltante, Tirador, Escopetero, Pesado, Francotirador e Ingeniero)
 * con siluetas geométricas diferenciadas, arma identificable en mano, animaciones procedurales
 * y telegrafía de ataque (cono de impacto pesado, línea láser de francotirador, brillo de hoja).
 */
export class GroundEnemyEntity {
  public readonly id: string;
  private readonly scene: Phaser.Scene;
  private readonly telegraphGraphics: Phaser.GameObjects.Graphics;
  private readonly bodyGraphics: Phaser.GameObjects.Graphics;
  private readonly hudGraphics: Phaser.GameObjects.Graphics;
  private readonly nameLabel: Phaser.GameObjects.Text;
  private readonly stateLabel: Phaser.GameObjects.Text;

  private classId: AnyGroundEnemyClassId;
  private spec: InvasionUnitClassSpec;
  private x: number;
  private y: number;
  private targetX: number;
  private targetY: number;
  private facingAngle: number;
  private aimAngle: number;
  private hp: number;
  private maxHp: number;
  private shieldHp: number;
  private aiState: GroundEnemyAIState = 'PATROL';
  private animState: GroundEnemyAnimState = 'IDLE';
  private telegraphActive: boolean = false;
  private telegraphKind: ExtendedGroundEnemyTelegraphKind = 'NONE';
  private telegraphProgress: number = 0;
  private telegraphAngle: number = 0;
  private telegraphRangePx: number = 0;
  private hasDefensiveBuff: boolean = false;
  private isInvasionUnit: boolean = false;
  private walkPhaseRad: number = 0;
  private pulseClockMs: number = 0;
  private attackSwingTimerMs: number = 0;
  private hitFlashTimerMs: number = 0;

  constructor(scene: Phaser.Scene, snapshot: OnlineGroundEnemySnapshot) {
    this.scene = scene;
    this.id = snapshot.id;
    this.classId = snapshot.classId;
    this.spec = getAnyGroundEnemyClassSpec(snapshot.classId);
    this.x = snapshot.x;
    this.y = snapshot.y;
    this.targetX = snapshot.x;
    this.targetY = snapshot.y;
    this.facingAngle = snapshot.facingAngle;
    this.aimAngle = snapshot.aimAngle;
    this.hp = snapshot.hp;
    this.maxHp = snapshot.maxHp;
    this.shieldHp = snapshot.shieldHp;

    this.telegraphGraphics = scene.add.graphics();
    this.telegraphGraphics.setDepth(DEPTH_GROUND_ENEMY_TELEGRAPH);

    this.bodyGraphics = scene.add.graphics();
    this.bodyGraphics.setDepth(DEPTH_GROUND_ENEMY_BODY);

    this.hudGraphics = scene.add.graphics();
    this.hudGraphics.setDepth(DEPTH_GROUND_ENEMY_HUD);

    this.nameLabel = scene.add.text(
      this.x,
      this.y - 34,
      `${this.spec.shortLabel} · ${snapshot.name}`,
      {
        fontFamily: 'Orbitron, monospace',
        fontSize: '9px',
        color: this.spec.accentColorHex,
        stroke: '#020617',
        strokeThickness: 3,
      }
    );
    this.nameLabel.setOrigin(0.5, 1);
    this.nameLabel.setDepth(DEPTH_GROUND_ENEMY_HUD);

    this.stateLabel = scene.add.text(this.x, this.y + 24, '', {
      fontFamily: 'JetBrains Mono, monospace',
      fontSize: '8px',
      color: '#cbd5e1',
      stroke: '#020617',
      strokeThickness: 2,
    });
    this.stateLabel.setOrigin(0.5, 0);
    this.stateLabel.setDepth(DEPTH_GROUND_ENEMY_HUD);

    this.applySnapshot(snapshot);
  }

  public applySnapshot(snapshot: OnlineGroundEnemySnapshot): void {
    if (snapshot.classId !== this.classId) {
      this.classId = snapshot.classId;
      this.spec = getAnyGroundEnemyClassSpec(snapshot.classId);
    }
    if (snapshot.hp < this.hp) {
      this.hitFlashTimerMs = 170;
    }
    if (snapshot.animState === 'ATTACK' && this.animState !== 'ATTACK') {
      this.attackSwingTimerMs = 210;
    }

    this.targetX = snapshot.x;
    this.targetY = snapshot.y;
    this.facingAngle = snapshot.facingAngle;
    this.aimAngle = snapshot.aimAngle;
    this.hp = snapshot.hp;
    this.maxHp = Math.max(1, snapshot.maxHp);
    this.shieldHp = snapshot.shieldHp;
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
    this.attackSwingTimerMs = 230;
  }

  public triggerHitFlashVisual(): void {
    this.hitFlashTimerMs = 190;
  }

  public updateVisual(deltaTimeMs: number, visible: boolean = true): void {
    if (!visible || this.hp <= 0 || this.animState === 'DEATH') {
      this.telegraphGraphics.clear();
      this.bodyGraphics.clear();
      this.hudGraphics.clear();
      this.nameLabel.setVisible(false);
      this.stateLabel.setVisible(false);
      return;
    }

    this.nameLabel.setVisible(true);
    this.stateLabel.setVisible(true);
    this.pulseClockMs += deltaTimeMs;

    if (this.attackSwingTimerMs > 0) {
      this.attackSwingTimerMs = Math.max(
        0,
        this.attackSwingTimerMs - deltaTimeMs
      );
    }
    if (this.hitFlashTimerMs > 0) {
      this.hitFlashTimerMs = Math.max(0, this.hitFlashTimerMs - deltaTimeMs);
    }

    // Interpolación suave hacia la posición autoritativa del servidor
    const lerpFactor = Math.min(1, deltaTimeMs / 65);
    const prevX = this.x;
    const prevY = this.y;
    this.x += (this.targetX - this.x) * lerpFactor;
    this.y += (this.targetY - this.y) * lerpFactor;

    const movedPx = Math.hypot(this.x - prevX, this.y - prevY);
    if (
      movedPx > 0.25 ||
      this.animState === 'WALK' ||
      this.animState === 'RUN'
    ) {
      const rate = this.animState === 'RUN' ? 0.017 : 0.011;
      this.walkPhaseRad = (this.walkPhaseRad + deltaTimeMs * rate) % (Math.PI * 2);
    } else {
      this.walkPhaseRad *= 0.85;
    }

    this.drawTelegraph();
    this.drawBodyAndWeapon();
    this.drawHudOverlay();
  }

  private drawTelegraph(): void {
    const g = this.telegraphGraphics;
    g.clear();

    if (!this.telegraphActive) {
      return;
    }

    const angle = this.telegraphAngle;
    const progress = Phaser.Math.Clamp(this.telegraphProgress, 0.05, 1);

    if (this.telegraphKind === 'SNIPER_LASER') {
      const range = Math.max(240, this.telegraphRangePx || 620);
      const endX = this.x + Math.cos(angle) * range;
      const endY = this.y + Math.sin(angle) * range;
      const pulseAlpha =
        0.35 + 0.55 * Math.abs(Math.sin(this.pulseClockMs * 0.018));

      // Haz exterior difuso de advertencia
      g.lineStyle(5, 0xa855f7, pulseAlpha * 0.35);
      g.beginPath();
      g.moveTo(this.x, this.y);
      g.lineTo(endX, endY);
      g.strokePath();

      // Línea láser central nítida
      g.lineStyle(1.8 + progress * 1.4, 0xf0abfc, Math.min(1, 0.5 + progress * 0.5));
      g.beginPath();
      g.moveTo(this.x, this.y);
      g.lineTo(endX, endY);
      g.strokePath();

      // Punto de mira al final del láser
      g.fillStyle(0xe879f9, 0.85);
      g.fillCircle(endX, endY, 4 + progress * 3);
      return;
    }

    if (
      this.telegraphKind === 'HEAVY_SLAM' ||
      this.telegraphKind === 'MELEE_SLASH'
    ) {
      const range = Math.max(52, this.telegraphRangePx || 82);
      const halfArc =
        (((this.spec.weapon.arcDeg || 110) * 0.5) * Math.PI) / 180;
      const color =
        this.telegraphKind === 'HEAVY_SLAM' ? 0xf59e0b : 0xf43f5e;

      // Sector de peligro total
      g.fillStyle(color, 0.14 + progress * 0.16);
      g.beginPath();
      g.moveTo(this.x, this.y);
      g.arc(this.x, this.y, range, angle - halfArc, angle + halfArc, false);
      g.closePath();
      g.fillPath();

      // Cono interior que crece con el progreso de preparación (`telegraphProgress`)
      g.fillStyle(color, 0.25 + progress * 0.28);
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

      g.lineStyle(2, color, 0.85);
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
        0.4 + 0.45 * Math.abs(Math.sin(this.pulseClockMs * 0.014));
      g.fillStyle(0xfacc15, 0.1 + progress * 0.16);
      g.fillCircle(this.x, this.y, ringRadius);
      g.lineStyle(2, 0xfde047, pulseAlpha);
      g.strokeCircle(this.x, this.y, ringRadius);
      // Arco de progreso de sabotaje
      g.lineStyle(4, 0xfacc15, 0.95);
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
        0.45 + 0.45 * Math.abs(Math.sin(this.pulseClockMs * 0.02));
      g.fillStyle(0xef4444, 0.12 + progress * 0.18);
      g.fillCircle(this.x, this.y, blastRadius);
      g.fillStyle(0xf97316, 0.22 + progress * 0.28);
      g.fillCircle(this.x, this.y, blastRadius * progress);
      g.lineStyle(2.5, 0xfb923c, pulseAlpha);
      g.strokeCircle(this.x, this.y, blastRadius);
      g.lineStyle(2, 0xfef08a, 0.85);
      g.strokeCircle(this.x, this.y, blastRadius * progress);
    }
  }

  private drawBodyAndWeapon(): void {
    const g = this.bodyGraphics;
    g.clear();

    const r = this.spec.radiusPx;
    const primaryColor =
      this.hitFlashTimerMs > 0
        ? 0xffffff
        : hexToColorInt(this.spec.primaryColorHex, 0x0284c7);
    const accentColor = hexToColorInt(this.spec.accentColorHex, 0x7dd3fc);
    const weaponColor = hexToColorInt(this.spec.weapon.colorHex, accentColor);

    const rot = this.aimAngle;
    const cosA = Math.cos(rot);
    const sinA = Math.sin(rot);
    const perpX = -sinA;
    const perpY = cosA;

    // 1. Sombra base en el suelo de la estación
    g.fillStyle(0x020617, 0.5);
    g.fillCircle(this.x, this.y + 3, r + 3);

    // 2. Aura de mejora defensiva del Ingeniero (`hasDefensiveBuff` / `shieldHp > 0`)
    if (this.hasDefensiveBuff || this.shieldHp > 0) {
      g.lineStyle(2, 0x2dd4bf, 0.8);
      g.strokeCircle(this.x, this.y, r + 6);
    }

    // 2b. Anillo táctico de unidad de invasión (Etapa 5.3)
    if (this.isInvasionUnit) {
      const invPulse = 0.45 + 0.4 * Math.abs(Math.sin(this.pulseClockMs * 0.01));
      g.lineStyle(1.6, 0xf43f5e, invPulse);
      g.strokeCircle(this.x, this.y, r + 9);
    }

    // 3. Piernas animadas (paso alterno al caminar/correr)
    const stride = Math.sin(this.walkPhaseRad) * 4.5;
    const leftFootX = this.x + cosA * stride + perpX * (r * 0.48);
    const leftFootY = this.y + sinA * stride + perpY * (r * 0.48);
    const rightFootX = this.x - cosA * stride - perpX * (r * 0.48);
    const rightFootY = this.y - sinA * stride - perpY * (r * 0.48);
    g.fillStyle(0x0f172a, 0.95);
    g.fillCircle(leftFootX, leftFootY, 4.2);
    g.fillCircle(rightFootX, rightFootY, 4.2);

    // 4. Arma identificable en mano según la clase
    const swingOffsetRad =
      this.attackSwingTimerMs > 0
        ? Math.sin((this.attackSwingTimerMs / 230) * Math.PI) * 0.75
        : this.animState === 'PREPARE'
          ? -0.45
          : 0;
    const weaponAngle = rot + swingOffsetRad;
    const wCos = Math.cos(weaponAngle);
    const wSin = Math.sin(weaponAngle);
    const handX = this.x + cosA * (r * 0.45) + perpX * (r * 0.58);
    const handY = this.y + sinA * (r * 0.45) + perpY * (r * 0.58);

    if (this.classId === 'ASSAULTER') {
      // Espada de energía / hoja luminosa
      const tipX = handX + wCos * 24;
      const tipY = handY + wSin * 24;
      g.lineStyle(4, weaponColor, 0.95);
      g.beginPath();
      g.moveTo(handX, handY);
      g.lineTo(tipX, tipY);
      g.strokePath();
      g.lineStyle(1.6, 0xffffff, 0.9);
      g.beginPath();
      g.moveTo(handX, handY);
      g.lineTo(tipX, tipY);
      g.strokePath();
    } else if (this.classId === 'HEAVY') {
      // Martillo de impacto pesado con cabezal rectangular
      const shaftEndX = handX + wCos * 22;
      const shaftEndY = handY + wSin * 22;
      g.lineStyle(3.5, 0x94a3b8, 1);
      g.beginPath();
      g.moveTo(handX, handY);
      g.lineTo(shaftEndX, shaftEndY);
      g.strokePath();

      const headPerpX = -wSin * 8;
      const headPerpY = wCos * 8;
      g.lineStyle(6, weaponColor, 0.98);
      g.beginPath();
      g.moveTo(shaftEndX - headPerpX, shaftEndY - headPerpY);
      g.lineTo(shaftEndX + headPerpX, shaftEndY + headPerpY);
      g.strokePath();
    } else if (this.classId === 'SNIPER') {
      // Rifle de precisión de cañón largo + visor óptico
      const muzzleX = handX + cosA * 27;
      const muzzleY = handY + sinA * 27;
      g.lineStyle(3, 0x1e293b, 1);
      g.beginPath();
      g.moveTo(handX, handY);
      g.lineTo(muzzleX, muzzleY);
      g.strokePath();
      g.fillStyle(weaponColor, 1);
      g.fillCircle(muzzleX, muzzleY, 2.6);
    } else if (this.classId === 'SHOTGUNNER') {
      // Escopeta de brecha de cañón ancho doble
      const muzzleX = handX + cosA * 18;
      const muzzleY = handY + sinA * 18;
      g.lineStyle(5, 0x334155, 1);
      g.beginPath();
      g.moveTo(handX, handY);
      g.lineTo(muzzleX, muzzleY);
      g.strokePath();
      g.fillStyle(weaponColor, 0.95);
      g.fillCircle(muzzleX, muzzleY, 3.2);
    } else if (this.classId === 'SABOTEUR') {
      // Pistola disruptora compacta + baliza de interferencia amarilla
      const muzzleX = handX + cosA * 15;
      const muzzleY = handY + sinA * 15;
      g.lineStyle(3, 0x1e293b, 1);
      g.beginPath();
      g.moveTo(handX, handY);
      g.lineTo(muzzleX, muzzleY);
      g.strokePath();
      g.fillStyle(0xfacc15, 0.98);
      g.fillCircle(muzzleX, muzzleY, 3.2);
    } else if (this.classId === 'DEMOLITION') {
      // Lanzador de cargas de brecha pesado con núcleo incandescente
      const muzzleX = handX + cosA * 22;
      const muzzleY = handY + sinA * 22;
      g.lineStyle(5.5, 0x450a0a, 1);
      g.beginPath();
      g.moveTo(handX, handY);
      g.lineTo(muzzleX, muzzleY);
      g.strokePath();
      g.fillStyle(0xf97316, 0.98);
      g.fillCircle(muzzleX, muzzleY, 4.2);
    } else {
      // RIFLEMAN / SUPPORT_ENGINEER: rifle o pistola táctica de energía
      const len = this.classId === 'RIFLEMAN' ? 20 : 14;
      const muzzleX = handX + cosA * len;
      const muzzleY = handY + sinA * len;
      g.lineStyle(3.2, 0x1e293b, 1);
      g.beginPath();
      g.moveTo(handX, handY);
      g.lineTo(muzzleX, muzzleY);
      g.strokePath();
      g.fillStyle(weaponColor, 0.95);
      g.fillCircle(muzzleX, muzzleY, 2.4);
    }

    // 5. Silueta geométrica del torso blindado según clase
    g.fillStyle(primaryColor, 0.96);
    g.lineStyle(2, accentColor, 0.95);

    if (this.classId === 'HEAVY') {
      // Hexágono pesado blindado
      const pts: Phaser.Math.Vector2[] = [];
      for (let i = 0; i < 6; i += 1) {
        const a = rot + (i * Math.PI) / 3;
        pts.push(
          new Phaser.Math.Vector2(
            this.x + Math.cos(a) * r,
            this.y + Math.sin(a) * r
          )
        );
      }
      g.fillPoints(pts, true);
      g.strokePoints(pts, true);
    } else if (this.classId === 'DEMOLITION') {
      // Octágono acorazado de demolición con franja de carga explosiva
      const pts: Phaser.Math.Vector2[] = [];
      for (let i = 0; i < 8; i += 1) {
        const a = rot + (i * Math.PI) / 4;
        pts.push(
          new Phaser.Math.Vector2(
            this.x + Math.cos(a) * r,
            this.y + Math.sin(a) * r
          )
        );
      }
      g.fillPoints(pts, true);
      g.strokePoints(pts, true);
    } else if (this.classId === 'SABOTEUR') {
      // Chevron triangular sigiloso
      const pts: Phaser.Math.Vector2[] = [
        new Phaser.Math.Vector2(
          this.x + cosA * (r * 1.25),
          this.y + sinA * (r * 1.25)
        ),
        new Phaser.Math.Vector2(
          this.x - cosA * (r * 0.85) + perpX * (r * 1.05),
          this.y - sinA * (r * 0.85) + perpY * (r * 1.05)
        ),
        new Phaser.Math.Vector2(
          this.x - cosA * (r * 0.45),
          this.y - sinA * (r * 0.45)
        ),
        new Phaser.Math.Vector2(
          this.x - cosA * (r * 0.85) - perpX * (r * 1.05),
          this.y - sinA * (r * 0.85) - perpY * (r * 1.05)
        ),
      ];
      g.fillPoints(pts, true);
      g.strokePoints(pts, true);
    } else if (this.classId === 'ASSAULTER' || this.classId === 'SNIPER') {
      // Rombo / diamante ágil orientado hacia `rot`
      const pts: Phaser.Math.Vector2[] = [
        new Phaser.Math.Vector2(
          this.x + cosA * (r * 1.15),
          this.y + sinA * (r * 1.15)
        ),
        new Phaser.Math.Vector2(
          this.x + perpX * (r * 0.9),
          this.y + perpY * (r * 0.9)
        ),
        new Phaser.Math.Vector2(
          this.x - cosA * (r * 0.95),
          this.y - sinA * (r * 0.95)
        ),
        new Phaser.Math.Vector2(
          this.x - perpX * (r * 0.9),
          this.y - perpY * (r * 0.9)
        ),
      ];
      g.fillPoints(pts, true);
      g.strokePoints(pts, true);
    } else {
      // Círculo blindado con hombreras tácticas
      g.fillCircle(this.x, this.y, r);
      g.strokeCircle(this.x, this.y, r);
    }

    // 6. Visor frontal direccional
    const visorX = this.x + cosA * (r * 0.45);
    const visorY = this.y + sinA * (r * 0.45);
    g.fillStyle(0x020617, 0.95);
    g.fillCircle(visorX, visorY, r * 0.34);
    g.fillStyle(
      this.aiState === 'STUNNED' ? 0xfbbf24 : weaponColor,
      0.95
    );
    g.fillCircle(visorX + cosA * 1.5, visorY + sinA * 1.5, r * 0.18);

    // 7. Estrellas/anillo giratorio si está aturdido (`STUNNED`)
    if (this.aiState === 'STUNNED' || this.animState === 'STUNNED') {
      g.lineStyle(1.8, 0xfbbf24, 0.95);
      for (let i = 0; i < 3; i += 1) {
        const starAngle = this.pulseClockMs * 0.008 + (i * Math.PI * 2) / 3;
        const sx = this.x + Math.cos(starAngle) * (r + 5);
        const sy = this.y + Math.sin(starAngle) * (r + 5);
        g.strokeCircle(sx, sy, 2.5);
      }
    }
  }

  private drawHudOverlay(): void {
    const g = this.hudGraphics;
    g.clear();

    const barWidth = 36;
    const barHeight = 4;
    const barX = this.x - barWidth * 0.5;
    const barY = this.y - this.spec.radiusPx - 13;

    g.fillStyle(0x020617, 0.85);
    g.fillRect(barX - 1, barY - 1, barWidth + 2, barHeight + 2);

    const hpRatio = Phaser.Math.Clamp(this.hp / this.maxHp, 0, 1);
    const fillColor = hexToColorInt(this.spec.primaryColorHex, 0xef4444);
    g.fillStyle(fillColor, 0.95);
    g.fillRect(barX, barY, Math.round(barWidth * hpRatio), barHeight);

    // Barra superior de escudo si tiene mejora del Ingeniero (`shieldHp > 0`)
    if (this.shieldHp > 0) {
      const shieldRatio = Phaser.Math.Clamp(this.shieldHp / 32, 0, 1);
      g.fillStyle(0x2dd4bf, 0.95);
      g.fillRect(
        barX,
        barY - 3,
        Math.max(3, Math.round(barWidth * shieldRatio)),
        2
      );
    }

    this.nameLabel.setPosition(this.x, barY - 4);
    const badgeText = AI_STATE_BADGE_LABELS[this.aiState] ?? this.aiState;
    this.stateLabel.setText(badgeText);
    this.stateLabel.setPosition(this.x, this.y + this.spec.radiusPx + 5);
    this.stateLabel.setColor(
      this.aiState === 'STUNNED'
        ? '#fbbf24'
        : this.aiState === 'COMBAT'
          ? '#f87171'
          : this.aiState === 'RELOAD'
            ? '#38bdf8'
            : '#94a3b8'
    );
  }

  public getPosition(): { x: number; y: number } {
    return { x: this.x, y: this.y };
  }

  public destroy(): void {
    this.telegraphGraphics.destroy();
    this.bodyGraphics.destroy();
    this.hudGraphics.destroy();
    this.nameLabel.destroy();
    this.stateLabel.destroy();
  }
}
