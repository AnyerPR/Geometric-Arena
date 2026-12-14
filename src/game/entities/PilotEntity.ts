import Phaser from 'phaser';
import {
  getPilotFirearmSpecById,
  getPilotMeleeWeaponSpecById,
  PILOT_MOVEMENT_COMBAT_CONFIG,
  PILOT_RADIUS_PX,
  type PilotActiveWeaponSlot,
  type PilotAnimState,
  type PilotMeleeId,
  type PilotWeaponId,
} from '../../../shared/config/SpaceStationConfig';
import { Vector2D } from '../../../shared/types/SimulationTypes';

export interface PilotEntityConfig {
  readonly x: number;
  readonly y: number;
  readonly colorHex?: string;
  readonly isLocalPlayer?: boolean;
}

export interface PilotCombatVisualState {
  readonly animState: PilotAnimState;
  readonly activeSlot: PilotActiveWeaponSlot;
  readonly equippedWeaponId: PilotWeaponId | '';
  readonly equippedMeleeId: PilotMeleeId | '';
  readonly activeAttackId: string;
  readonly comboStep: number;
  readonly isBlocking: boolean;
  readonly isIncapacitated: boolean;
  readonly recoveryRemainingMs: number;
}

function parseColorHex(colorHex: string | undefined, fallback: number): number {
  if (!colorHex) return fallback;
  const cleaned = colorHex.replace('#', '');
  const parsed = Number.parseInt(cleaned, 16);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Representación visual geométrica y procedimental del piloto a pie (Etapa 5.1).
 *
 * Radio físico sincronizado con `PILOT_RADIUS_PX` (16 px).
 * Incluye animaciones procedimentales de:
 * - IDLE (respiración y pulso sutil)
 * - WALK / RUN (zancada de botas EVA y balanceo de hombros)
 * - DODGE (impulso de propulsores, elongación y estela energética)
 * - ATTACK (estocada desarmada, patada, retroceso de arma de fuego o arco de barrido cuerpo a cuerpo)
 * - BLOCK (arco direccional frontal de escudo cinético)
 * - PARRY (anillo de deflexión electromagnética)
 * - HIT (destello de impacto)
 * - INCAPACITATED (baliza de emergencia médica y arco de reanimación)
 */
export class PilotEntity {
  private readonly scene: Phaser.Scene;
  private readonly container: Phaser.GameObjects.Container;
  private readonly localRingGraphics: Phaser.GameObjects.Graphics;
  private readonly bodyGraphics: Phaser.GameObjects.Graphics;
  private readonly suitColor: number;
  private readonly isLocalPlayer: boolean;

  private aimAngle = -Math.PI / 2;
  private walkPhase = 0;
  private walkSpeedRatio = 0;
  private idleBreathPhase = 0;
  private isDamagedFlash = false;
  private isDefeated = false;
  private flashTimer?: Phaser.Time.TimerEvent;
  private destroyed = false;

  // Estado de combate terrestre Etapa 5.1
  private animState: PilotAnimState = 'IDLE';
  private activeSlot: PilotActiveWeaponSlot = 'SLOT_1';
  private equippedWeaponId: PilotWeaponId | '' = 'PULSE_CARBINE';
  private equippedMeleeId: PilotMeleeId | '' = 'ENERGY_SWORD';
  private activeAttackId = '';
  private comboStep = 0;
  private isBlocking = false;
  private isIncapacitated = false;
  private recoveryRemainingMs = 0;
  private slotSwitchAnimProgress = 1;
  private attackSwingPhase = 0;
  private lastDrawnStrideOffset = Number.NaN;
  private lastDrawnAttackSwing = Number.NaN;
  private lastDrawnSlotSwitch = Number.NaN;
  private lastDrawnRecoveryBucket = 0;
  private lastRingAnimKey = '';

  constructor(scene: Phaser.Scene, config: PilotEntityConfig) {
    this.scene = scene;
    this.suitColor = parseColorHex(config.colorHex, 0x22d3ee);
    this.isLocalPlayer = Boolean(config.isLocalPlayer);

    this.container = scene.add.container(config.x, config.y).setDepth(11);
    this.localRingGraphics = scene.add.graphics();
    this.bodyGraphics = scene.add.graphics();

    this.container.add([this.localRingGraphics, this.bodyGraphics]);
    this.redraw(true);
  }

  public setPosition(x: number, y: number): void {
    if (this.destroyed) return;
    this.container.setPosition(x, y);
  }

  public getPosition(): Vector2D {
    return {
      x: this.container.x,
      y: this.container.y,
    };
  }

  public setAimAngle(angleRad: number): void {
    if (this.destroyed) return;
    if (Math.abs(this.aimAngle - angleRad) > 0.004) {
      this.aimAngle = angleRad;
      this.bodyGraphics.setRotation(angleRad);
    }
  }

  public setWalkVelocity(vx: number, vy: number, deltaMs: number): void {
    if (this.destroyed) return;
    const speed = Math.hypot(vx, vy);
    const nextRatio = Math.min(1.4, speed / 210);
    const dtSec = Math.max(0, Math.min(0.1, deltaMs / 1000));

    this.idleBreathPhase = (this.idleBreathPhase + dtSec * 3.2) % (Math.PI * 2);

    let needsBodyRedraw = false;
    let needsRingRedraw = false;

    if (this.slotSwitchAnimProgress < 1) {
      this.slotSwitchAnimProgress = Math.min(
        1,
        this.slotSwitchAnimProgress + dtSec * 8
      );
      if (Math.abs(this.slotSwitchAnimProgress - this.lastDrawnSlotSwitch) > 0.04 || this.slotSwitchAnimProgress >= 1) {
        needsBodyRedraw = true;
      }
    }

    if (this.animState === 'ATTACK') {
      this.attackSwingPhase = Math.min(1, this.attackSwingPhase + dtSec * 7.5);
      if (Math.abs(this.attackSwingPhase - this.lastDrawnAttackSwing) > 0.03) {
        needsBodyRedraw = true;
      }
    } else if (this.attackSwingPhase !== 0) {
      this.attackSwingPhase = 0;
      needsBodyRedraw = true;
    }

    if (nextRatio > 0.05) {
      this.walkPhase = (this.walkPhase + dtSec * 12.5 * nextRatio) % (Math.PI * 2);
      this.walkSpeedRatio = nextRatio;
    } else {
      this.walkSpeedRatio = 0;
      this.walkPhase = 0;
    }

    const strideOffset =
      Math.sin(this.walkPhase) * 4.5 * Math.min(1.15, this.walkSpeedRatio);
    if (
      !Number.isFinite(this.lastDrawnStrideOffset) ||
      Math.abs(strideOffset - this.lastDrawnStrideOffset) > 0.35 ||
      (strideOffset === 0 && this.lastDrawnStrideOffset !== 0)
    ) {
      needsBodyRedraw = true;
    }

    if (this.isIncapacitated || this.animState === 'INCAPACITATED') {
      needsRingRedraw = true;
    }

    // Respiración EVA sutil vía escala GPU sin limpiar ni reteselar Graphics cada frame
    const breathScale = 1 + Math.sin(this.idleBreathPhase) * 0.022;
    this.bodyGraphics.setScale(breathScale);

    if (needsBodyRedraw || needsRingRedraw) {
      this.redraw(needsRingRedraw);
    }
  }

  public setCombatVisualState(state: PilotCombatVisualState): void {
    if (this.destroyed) return;
    const recoveryBucket = Math.round(state.recoveryRemainingMs / 80);
    const unchanged =
      this.animState === state.animState &&
      this.activeSlot === state.activeSlot &&
      this.equippedWeaponId === state.equippedWeaponId &&
      this.equippedMeleeId === state.equippedMeleeId &&
      this.activeAttackId === state.activeAttackId &&
      this.comboStep === state.comboStep &&
      this.isBlocking === state.isBlocking &&
      this.isIncapacitated === state.isIncapacitated &&
      recoveryBucket === this.lastDrawnRecoveryBucket;

    if (unchanged) {
      this.recoveryRemainingMs = state.recoveryRemainingMs;
      return;
    }

    const slotChanged = this.activeSlot !== state.activeSlot;
    const attackStarted =
      state.animState === 'ATTACK' && this.animState !== 'ATTACK';

    this.animState = state.animState;
    this.activeSlot = state.activeSlot;
    this.equippedWeaponId = state.equippedWeaponId;
    this.equippedMeleeId = state.equippedMeleeId;
    this.activeAttackId = state.activeAttackId;
    this.comboStep = state.comboStep;
    this.isBlocking = state.isBlocking;
    this.isIncapacitated = state.isIncapacitated;
    this.recoveryRemainingMs = state.recoveryRemainingMs;
    this.lastDrawnRecoveryBucket = recoveryBucket;

    if (slotChanged) {
      this.slotSwitchAnimProgress = 0;
    }
    if (attackStarted) {
      this.attackSwingPhase = 0.1;
    }
    if (state.animState === 'HIT' && !this.isDamagedFlash) {
      this.triggerDamageFlash();
    }
    this.redraw(true);
  }

  public triggerDamageFlash(): void {
    if (this.destroyed) return;
    this.isDamagedFlash = true;
    this.redraw(false);

    this.flashTimer?.remove(false);
    this.flashTimer = this.scene.time.delayedCall(120, () => {
      if (this.destroyed) return;
      this.isDamagedFlash = false;
      this.redraw(false);
    });
  }

  public setDefeated(defeated: boolean): void {
    if (this.destroyed || this.isDefeated === defeated) return;
    this.isDefeated = defeated;
    this.container.setAlpha(defeated ? 0.35 : 1);
  }

  public setVisible(visible: boolean): void {
    if (this.destroyed) return;
    if (this.container.visible !== visible) {
      this.container.setVisible(visible);
    }
  }

  public isVisible(): boolean {
    if (this.destroyed) return false;
    return this.container.visible;
  }

  public getContainer(): Phaser.GameObjects.Container {
    return this.container;
  }

  private redraw(forceRingRedraw: boolean = true): void {
    const r = PILOT_RADIUS_PX; // 16 px

    // 1. Anillo sutil bajo el piloto (sin rotar) solo si cambió estado visual
    const ringAnimKey = `${this.isIncapacitated ? 1 : 0}|${this.animState}|${this.isIncapacitated ? Math.round(this.recoveryRemainingMs / 80) : 0}`;
    if (forceRingRedraw || ringAnimKey !== this.lastRingAnimKey || this.isIncapacitated) {
      this.lastRingAnimKey = ringAnimKey;
      this.localRingGraphics.clear();
      this.localRingGraphics.fillStyle(0x020617, 0.45);
      this.localRingGraphics.fillCircle(0, 2, r + 1);

      if (this.isIncapacitated || this.animState === 'INCAPACITATED') {
        const pulse = 0.5 + 0.5 * Math.sin(this.idleBreathPhase * 2.5);
        this.localRingGraphics.lineStyle(2.5, 0xef4444, 0.6 + pulse * 0.35);
        this.localRingGraphics.strokeCircle(0, 0, r + 8);

        const totalRec = PILOT_MOVEMENT_COMBAT_CONFIG.incapacitatedRecoveryDurationMs;
        const progress = Math.max(
          0.04,
          Math.min(1, 1 - this.recoveryRemainingMs / Math.max(1, totalRec))
        );
        this.localRingGraphics.lineStyle(3.2, 0x34d399, 0.92);
        this.localRingGraphics.beginPath();
        this.localRingGraphics.arc(
          0,
          0,
          r + 11,
          -Math.PI / 2,
          -Math.PI / 2 + Math.PI * 2 * progress,
          false
        );
        this.localRingGraphics.strokePath();
      } else if (this.isLocalPlayer) {
        const ringColor =
          this.animState === 'PARRY'
            ? 0x38bdf8
            : this.animState === 'DODGE'
              ? 0x22d3ee
              : this.suitColor;
        this.localRingGraphics.lineStyle(1.6, ringColor, 0.58);
        this.localRingGraphics.strokeCircle(0, 0, r + 5);
      }

      if (this.animState === 'PARRY') {
        this.localRingGraphics.lineStyle(2.6, 0x7dd3fc, 0.92);
        this.localRingGraphics.strokeCircle(0, 0, r + 10);
        this.localRingGraphics.lineStyle(1.4, 0xe0f2fe, 0.65);
        this.localRingGraphics.strokeCircle(0, 0, r + 15);
      }
    }

    // 2. Avatar EVA visto desde arriba orientado hacia +X (rotado por aimAngle)
    const g = this.bodyGraphics;
    g.clear();

    const breathScale = 1;
    const isDodging = this.animState === 'DODGE';
    const strideOffset =
      Math.sin(this.walkPhase) * 4.5 * Math.min(1.15, this.walkSpeedRatio);
    this.lastDrawnStrideOffset = strideOffset;
    this.lastDrawnAttackSwing = this.attackSwingPhase;
    this.lastDrawnSlotSwitch = this.slotSwitchAnimProgress;
    const primaryFill = this.isDamagedFlash
      ? 0xf87171
      : this.isIncapacitated
        ? 0x64748b
        : this.suitColor;

    // Estela de propulsores durante Esquiva [SHIFT]
    if (isDodging) {
      g.fillStyle(0x22d3ee, 0.32);
      g.fillEllipse(-18, 0, 22, 14);
      g.lineStyle(1.8, 0x7dd3fc, 0.8);
      g.beginPath();
      g.moveTo(-12, -6);
      g.lineTo(-27, -3);
      g.moveTo(-12, 0);
      g.lineTo(-30, 0);
      g.moveTo(-12, 6);
      g.lineTo(-27, 3);
      g.strokePath();
    }

    // Botas EVA animadas
    g.fillStyle(0x1e293b, 1);
    g.lineStyle(1.2, 0x94a3b8, 0.85);
    g.fillRoundedRect(-4 + strideOffset, -10.5, 9, 5, 2);
    g.strokeRoundedRect(-4 + strideOffset, -10.5, 9, 5, 2);
    g.fillRoundedRect(-4 - strideOffset, 5.5, 9, 5, 2);
    g.strokeRoundedRect(-4 - strideOffset, 5.5, 9, 5, 2);

    // Patada táctica [C/V] cuando está activa
    if (
      this.animState === 'ATTACK' &&
      this.activeAttackId === 'UNARMED_KICK'
    ) {
      const kickExt = 11 + Math.sin(this.attackSwingPhase * Math.PI) * 9;
      g.fillStyle(0x334155, 1);
      g.lineStyle(1.8, 0x38bdf8, 0.95);
      g.fillRoundedRect(4, -3.5, kickExt, 7, 2);
      g.strokeRoundedRect(4, -3.5, kickExt, 7, 2);
    }

    // Mochila de soporte vital detrás del torso
    g.fillStyle(0x0f172a, 1);
    g.lineStyle(1.4, 0x64748b, 0.95);
    g.fillRoundedRect(-12, -7.5, 7, 15, 3);
    g.strokeRoundedRect(-12, -7.5, 7, 15, 3);

    // LED de telemetría en la mochila
    const ledColor = this.isIncapacitated
      ? 0xef4444
      : isDodging
        ? 0x22d3ee
        : 0x38bdf8;
    g.fillStyle(ledColor, 0.95);
    g.fillRect(-10.5, -2, 2.5, 4);

    // Hombros y torso del traje espacial
    const torsoW = 13 * breathScale;
    const torsoH = 22 * breathScale;
    g.fillStyle(primaryFill, 0.95);
    g.lineStyle(1.8, 0x020617, 0.95);
    g.fillRoundedRect(-6, -torsoH / 2, torsoW, torsoH, 6);
    g.strokeRoundedRect(-6, -torsoH / 2, torsoW, torsoH, 6);

    // Armas o postura de combate según la ranura activa (`SLOT_1`, `SLOT_2` o `UNARMED`)
    if (!this.isIncapacitated) {
      this.drawEquippedWeaponOrUnarmed(g);
    }

    // Casco presurizado
    g.fillStyle(this.isIncapacitated ? 0x94a3b8 : 0xe2e8f0, 1);
    g.lineStyle(1.6, 0x0f172a, 1);
    g.fillCircle(2, 0, 7.6);
    g.strokeCircle(2, 0, 7.6);

    // Visor frontal reflectante apuntando a +X
    const visorColor = this.isIncapacitated
      ? 0xef4444
      : this.animState === 'PARRY'
        ? 0x38bdf8
        : 0x0ea5e9;
    g.fillStyle(visorColor, 0.95);
    g.fillEllipse(6.2, 0, 5.6, 8.6);
    g.lineStyle(1, 0xe0f2fe, 0.9);
    g.strokeEllipse(6.2, 0, 5.6, 8.6);

    // Escudo direccional frontal durante Bloqueo [CLIC DERECHO]
    if (this.isBlocking || this.animState === 'BLOCK') {
      const halfArc = PILOT_MOVEMENT_COMBAT_CONFIG.blockHalfAngleRad;
      g.lineStyle(3.2, 0x38bdf8, 0.92);
      g.beginPath();
      g.arc(0, 0, r + 5, -halfArc, halfArc, false);
      g.strokePath();

      g.lineStyle(1.5, 0xbae6fd, 0.55);
      g.beginPath();
      g.arc(0, 0, r + 8, -halfArc * 0.85, halfArc * 0.85, false);
      g.strokePath();
    }

    this.bodyGraphics.setRotation(this.aimAngle);
  }

  private drawEquippedWeaponOrUnarmed(g: Phaser.GameObjects.Graphics): void {
    const switchScale = 0.65 + 0.35 * this.slotSwitchAnimProgress;
    const isAttacking = this.animState === 'ATTACK';

    // Ranura 1: Arma de fuego equipada
    if (this.activeSlot === 'SLOT_1' && this.equippedWeaponId) {
      const firearm = getPilotFirearmSpecById(this.equippedWeaponId);
      const weaponColor = parseColorHex(firearm?.projectileColorHex, 0x38bdf8);
      const recoilOffset = isAttacking ? -2.8 : 0;

      // Brazo de soporte y armazón del arma de fuego
      g.fillStyle(0x1e293b, 1);
      g.lineStyle(1.4, 0x94a3b8, 0.9);
      g.fillRoundedRect(
        3 + recoilOffset,
        4,
        15 * switchScale,
        4.6,
        1.5
      );
      g.strokeRoundedRect(
        3 + recoilOffset,
        4,
        15 * switchScale,
        4.6,
        1.5
      );

      // Riel luminoso según modelo de arma
      g.fillStyle(weaponColor, 0.95);
      const barrelLen =
        this.equippedWeaponId === 'PRECISION_RAIL_PISTOL'
          ? 14
          : this.equippedWeaponId === 'ION_SCATTERGUN'
            ? 11
            : 13;
      g.fillRect(6 + recoilOffset, 5.1, barrelLen * switchScale, 2.2);

      if (isAttacking) {
        g.fillStyle(weaponColor, 0.85);
        g.fillCircle(20, 6.2, 4.5);
      }
      return;
    }

    // Ranura 2: Arma cuerpo a cuerpo equipada
    if (this.activeSlot === 'SLOT_2' && this.equippedMeleeId) {
      const melee = getPilotMeleeWeaponSpecById(this.equippedMeleeId);
      const bladeColor = parseColorHex(melee?.bladeColorHex, 0x38bdf8);
      const swingAngle = isAttacking
        ? -0.85 + this.attackSwingPhase * 1.7
        : 0.25;

      if (this.equippedMeleeId === 'DUAL_ION_BLADES') {
        // Hojas Duales Iónicas en ambos brazos
        g.lineStyle(2.6, bladeColor, 0.95);
        g.beginPath();
        g.moveTo(4, -10);
        g.lineTo(19 * switchScale, -7 + (isAttacking ? 5 : 0));
        g.moveTo(4, 10);
        g.lineTo(19 * switchScale, 7 - (isAttacking ? 5 : 0));
        g.strokePath();
      } else if (this.equippedMeleeId === 'ELECTROMAGNETIC_GAUNTLETS') {
        // Guanteletes Electromagnéticos reforzados en ambos puños
        const punchTop = isAttacking && this.comboStep % 2 === 1 ? 8 : 0;
        const punchBot = isAttacking && this.comboStep % 2 === 0 ? 8 : 0;
        g.fillStyle(0x1e293b, 1);
        g.lineStyle(2, bladeColor, 0.95);
        g.fillRoundedRect(4 + punchTop, -11, 9, 6, 2);
        g.strokeRoundedRect(4 + punchTop, -11, 9, 6, 2);
        g.fillRoundedRect(4 + punchBot, 5, 9, 6, 2);
        g.strokeRoundedRect(4 + punchBot, 5, 9, 6, 2);
      } else if (this.equippedMeleeId === 'PLASMA_SPEAR') {
        // Lanza de Plasma de largo alcance
        const thrust = isAttacking ? 9 * Math.sin(this.attackSwingPhase * Math.PI) : 0;
        g.lineStyle(2.2, 0x94a3b8, 0.95);
        g.beginPath();
        g.moveTo(-4 + thrust, 7);
        g.lineTo(22 * switchScale + thrust, 7);
        g.strokePath();
        g.fillStyle(bladeColor, 0.95);
        g.fillTriangle(
          22 * switchScale + thrust,
          4,
          29 * switchScale + thrust,
          7,
          22 * switchScale + thrust,
          10
        );
      } else if (this.equippedMeleeId === 'IMPACT_HAMMER') {
        // Martillo de Impacto Cinético
        const headX = 18 * switchScale + Math.cos(swingAngle) * 4;
        const headY = 6 + Math.sin(swingAngle) * 6;
        g.lineStyle(2.5, 0x94a3b8, 0.95);
        g.beginPath();
        g.moveTo(3, 6);
        g.lineTo(headX, headY);
        g.strokePath();
        g.fillStyle(0x334155, 1);
        g.lineStyle(2, bladeColor, 0.95);
        g.fillRect(headX - 4, headY - 6, 8, 12);
        g.strokeRect(headX - 4, headY - 6, 8, 12);
      } else {
        // Espada de Energía Estándar (ENERGY_SWORD)
        const tipX = 5 + Math.cos(swingAngle) * 19 * switchScale;
        const tipY = 6 + Math.sin(swingAngle) * 16 * switchScale;
        g.lineStyle(3, bladeColor, 0.95);
        g.beginPath();
        g.moveTo(4, 6);
        g.lineTo(tipX, tipY);
        g.strokePath();
      }

      if (isAttacking) {
        g.lineStyle(2, bladeColor, 0.55);
        g.beginPath();
        g.arc(4, 0, 22, -0.75, 0.75, false);
        g.strokePath();
      }
      return;
    }

    // Postura Desarmada (Puños EVA listos)
    const leftExt =
      isAttacking &&
      this.activeAttackId !== 'UNARMED_KICK' &&
      this.comboStep % 2 === 1
        ? 8
        : 0;
    const rightExt =
      isAttacking &&
      this.activeAttackId !== 'UNARMED_KICK' &&
      this.comboStep % 2 === 0
        ? 8
        : 0;
    g.fillStyle(0x1e293b, 1);
    g.lineStyle(1.4, 0x38bdf8, 0.85);
    g.fillCircle(6 + leftExt, -8.5, 3.6);
    g.strokeCircle(6 + leftExt, -8.5, 3.6);
    g.fillCircle(6 + rightExt, 8.5, 3.6);
    g.strokeCircle(6 + rightExt, 8.5, 3.6);
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.flashTimer?.remove(false);
    this.localRingGraphics.destroy();
    this.bodyGraphics.destroy();
    this.container.destroy();
  }
}
