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
import {
  angleRadToPilotSpriteDirection,
  ensurePilotSpriteAnimations,
  getPilotAnimKey,
  PILOT_SPRITE_RENDER_CONFIG,
  PILOT_SPRITE_SHEETS,
  type PilotSpriteRow,
  type PilotSpriteSheetAction,
} from '../config/PilotSpriteConfig';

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
 * Representación visual del piloto a pie en Aegis-Hex (Offline y Online).
 *
 * Usa las 8 hojas de sprites 16×16 (48×48/celda) en 8 direcciones con filtrado pixel-art NEAREST:
 * - IDLE      -> 16x16_Idle-Sheet (4×5)
 * - WALK      -> 16x16_Walk-Sheet (4×5)
 * - RUN       -> 16x16_Run-Sheet (6×5)
 * - ATTACK    -> 16x16_Punch-Sheet (6×5)
 * - DODGE     -> 16x16_Jump-Sheet (5×5)
 * - HIT/INCAP -> 16x16_Hit-Sheet (7×5)
 * - INTERACT/BLOCK -> 16x16_Interact-Sheet (4×5)
 * - PARRY     -> 16x16_Rotate-Sheet (8×1)
 *
 * Conserva el anillo de sombra/indicador bajo los pies y una capa táctica ligera para
 * armas equipadas (ranura 1/2), estela de esquiva y escudo de bloqueo. Si las texturas
 * no estuvieran cargadas (ej. pruebas sin WebGL), usa un fallback geométrico seguro.
 */
export class PilotEntity {
  private readonly scene: Phaser.Scene;
  private readonly container: Phaser.GameObjects.Container;
  private readonly localRingGraphics: Phaser.GameObjects.Graphics;
  private readonly bodyGraphics: Phaser.GameObjects.Graphics;
  private readonly pilotSprite: Phaser.GameObjects.Sprite | null;
  private readonly useSpriteMode: boolean;
  private readonly suitColor: number;
  private readonly isLocalPlayer: boolean;

  private aimAngle = Math.PI / 2;
  private spriteRow: PilotSpriteRow = 0;
  private spriteFlipX = false;
  private currentSpriteAction: PilotSpriteSheetAction | null = null;
  private currentSpriteAnimKey = '';
  private interactAnimRemainingMs = 0;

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

    const spritesReady = ensurePilotSpriteAnimations(scene);
    if (spritesReady) {
      this.useSpriteMode = true;
      this.pilotSprite = scene.add
        .sprite(0, 0, PILOT_SPRITE_SHEETS.IDLE.key, 0)
        .setOrigin(
          PILOT_SPRITE_RENDER_CONFIG.originX,
          PILOT_SPRITE_RENDER_CONFIG.originY
        )
        .setScale(PILOT_SPRITE_RENDER_CONFIG.scale);
      this.container.add([
        this.localRingGraphics,
        this.pilotSprite,
        this.bodyGraphics,
      ]);
      this.syncSpriteAnimation(true);
    } else {
      this.useSpriteMode = false;
      this.pilotSprite = null;
      this.container.add([this.localRingGraphics, this.bodyGraphics]);
    }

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

      if (this.useSpriteMode) {
        const dir = angleRadToPilotSpriteDirection(angleRad);
        if (dir.row !== this.spriteRow || dir.flipX !== this.spriteFlipX) {
          this.spriteRow = dir.row;
          this.spriteFlipX = dir.flipX;
          this.syncSpriteAnimation(false);
        }
      }
    }
  }

  /**
   * Dispara brevemente la animación de interacción (`16x16_Interact-Sheet`)
   * al usar terminales de la estación Aegis-Hex o interactuar con la bahía.
   */
  public triggerInteractAnimation(durationMs: number = 460): void {
    if (this.destroyed || !this.useSpriteMode) return;
    this.interactAnimRemainingMs = Math.max(
      this.interactAnimRemainingMs,
      durationMs
    );
    this.syncSpriteAnimation(true);
  }

  public setWalkVelocity(vx: number, vy: number, deltaMs: number): void {
    if (this.destroyed) return;
    const speed = Math.hypot(vx, vy);
    const nextRatio = Math.min(1.4, speed / 210);
    const dtSec = Math.max(0, Math.min(0.1, deltaMs / 1000));

    this.idleBreathPhase = (this.idleBreathPhase + dtSec * 3.2) % (Math.PI * 2);

    if (this.interactAnimRemainingMs > 0) {
      this.interactAnimRemainingMs = Math.max(
        0,
        this.interactAnimRemainingMs - Math.max(0, deltaMs)
      );
    }

    let needsBodyRedraw = false;
    let needsRingRedraw = false;

    if (this.slotSwitchAnimProgress < 1) {
      this.slotSwitchAnimProgress = Math.min(
        1,
        this.slotSwitchAnimProgress + dtSec * 8
      );
      if (
        Math.abs(this.slotSwitchAnimProgress - this.lastDrawnSlotSwitch) > 0.04 ||
        this.slotSwitchAnimProgress >= 1
      ) {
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

    if (!this.useSpriteMode) {
      const strideOffset =
        Math.sin(this.walkPhase) * 4.5 * Math.min(1.15, this.walkSpeedRatio);
      if (
        !Number.isFinite(this.lastDrawnStrideOffset) ||
        Math.abs(strideOffset - this.lastDrawnStrideOffset) > 0.35 ||
        (strideOffset === 0 && this.lastDrawnStrideOffset !== 0)
      ) {
        needsBodyRedraw = true;
      }
      const breathScale = 1 + Math.sin(this.idleBreathPhase) * 0.022;
      this.bodyGraphics.setScale(breathScale);
    } else {
      this.syncSpriteAnimation(false);
    }

    if (this.isIncapacitated || this.animState === 'INCAPACITATED') {
      needsRingRedraw = true;
    }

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
      state.animState === 'ATTACK' &&
      (this.animState !== 'ATTACK' ||
        this.comboStep !== state.comboStep ||
        this.activeAttackId !== state.activeAttackId);
    const dodgeStarted =
      state.animState === 'DODGE' && this.animState !== 'DODGE';
    const hitStarted = state.animState === 'HIT' && this.animState !== 'HIT';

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

    if (this.useSpriteMode) {
      this.syncSpriteAnimation(attackStarted || dodgeStarted || hitStarted);
    }

    this.redraw(true);
  }

  public triggerDamageFlash(): void {
    if (this.destroyed) return;
    this.isDamagedFlash = true;
    if (this.useSpriteMode) {
      this.syncSpriteAnimation(true);
    }
    this.redraw(false);

    this.flashTimer?.remove(false);
    this.flashTimer = this.scene.time.delayedCall(260, () => {
      if (this.destroyed) return;
      this.isDamagedFlash = false;
      if (this.useSpriteMode) {
        this.syncSpriteAnimation(false);
      }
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

  private resolveDesiredSpriteAction(): PilotSpriteSheetAction {
    if (this.isIncapacitated || this.animState === 'INCAPACITATED') {
      return 'HIT';
    }
    if (this.isDamagedFlash || this.animState === 'HIT') {
      return 'HIT';
    }
    if (this.animState === 'PARRY') {
      return 'ROTATE';
    }
    if (this.animState === 'DODGE') {
      return 'JUMP';
    }
    if (this.animState === 'ATTACK') {
      return 'PUNCH';
    }
    if (
      this.isBlocking ||
      this.animState === 'BLOCK' ||
      this.interactAnimRemainingMs > 0
    ) {
      return 'INTERACT';
    }
    if (this.animState === 'RUN' || this.walkSpeedRatio >= 0.72) {
      return 'RUN';
    }
    if (this.animState === 'WALK' || this.walkSpeedRatio > 0.06) {
      return 'WALK';
    }
    return 'IDLE';
  }

  private syncSpriteAnimation(forceRestart: boolean): void {
    if (!this.pilotSprite || !this.useSpriteMode) return;

    const action = this.resolveDesiredSpriteAction();
    const animKey = getPilotAnimKey(action, this.spriteRow);

    this.pilotSprite.setFlipX(action === 'ROTATE' ? false : this.spriteFlipX);

    // Tinte limpio solo en impacto o incapacitación; aspecto original nítido en juego normal
    if (this.isIncapacitated || this.animState === 'INCAPACITATED') {
      this.pilotSprite.setTint(0x94a3b8);
    } else if (this.isDamagedFlash) {
      this.pilotSprite.setTint(0xfca5a5);
    } else if (this.animState === 'PARRY') {
      this.pilotSprite.setTint(0xbae6fd);
    } else {
      this.pilotSprite.clearTint();
    }

    if (this.isIncapacitated || this.animState === 'INCAPACITATED') {
      // Congelar en el fotograma de caída/impacto de la dirección actual
      const hitSpec = PILOT_SPRITE_SHEETS.HIT;
      const frameIndex = this.spriteRow * hitSpec.cols + 1;
      if (this.pilotSprite.anims.isPlaying) {
        this.pilotSprite.anims.stop();
      }
      this.pilotSprite.setTexture(hitSpec.key, frameIndex);
      this.currentSpriteAction = 'HIT';
      this.currentSpriteAnimKey = `incap-r${this.spriteRow}`;
      return;
    }

    if (!this.scene.anims.exists(animKey)) {
      return;
    }

    const sameAction = this.currentSpriteAction === action;
    const sameKey = this.currentSpriteAnimKey === animKey;

    if (!forceRestart && sameKey && this.pilotSprite.anims.isPlaying) {
      return;
    }

    // Si solo cambió la dirección durante IDLE/WALK/RUN, conservar el paso de fotograma
    const preserveFrameIndex =
      !forceRestart &&
      sameAction &&
      (action === 'IDLE' || action === 'WALK' || action === 'RUN') &&
      this.pilotSprite.anims.currentFrame
        ? this.pilotSprite.anims.currentFrame.index - 1
        : 0;

    this.currentSpriteAction = action;
    this.currentSpriteAnimKey = animKey;

    this.pilotSprite.play(
      {
        key: animKey,
        startFrame: Math.max(0, preserveFrameIndex),
      },
      !forceRestart
    );
  }

  private redraw(forceRingRedraw: boolean = true): void {
    const r = PILOT_RADIUS_PX; // 16 px

    // 1. Sombra y anillo sutil bajo el piloto (sin rotar)
    const ringAnimKey = `${this.isIncapacitated ? 1 : 0}|${this.animState}|${this.isIncapacitated ? Math.round(this.recoveryRemainingMs / 80) : 0}`;
    if (
      forceRingRedraw ||
      ringAnimKey !== this.lastRingAnimKey ||
      this.isIncapacitated
    ) {
      this.lastRingAnimKey = ringAnimKey;
      this.localRingGraphics.clear();
      this.localRingGraphics.fillStyle(0x020617, 0.45);
      this.localRingGraphics.fillEllipse(0, 6, r * 1.9, r * 1.05);

      if (this.isIncapacitated || this.animState === 'INCAPACITATED') {
        const pulse = 0.5 + 0.5 * Math.sin(this.idleBreathPhase * 2.5);
        this.localRingGraphics.lineStyle(2.5, 0xef4444, 0.6 + pulse * 0.35);
        this.localRingGraphics.strokeCircle(0, 2, r + 8);

        const totalRec =
          PILOT_MOVEMENT_COMBAT_CONFIG.incapacitatedRecoveryDurationMs;
        const progress = Math.max(
          0.04,
          Math.min(1, 1 - this.recoveryRemainingMs / Math.max(1, totalRec))
        );
        this.localRingGraphics.lineStyle(3.2, 0x34d399, 0.92);
        this.localRingGraphics.beginPath();
        this.localRingGraphics.arc(
          0,
          2,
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
        this.localRingGraphics.lineStyle(1.5, ringColor, 0.52);
        this.localRingGraphics.strokeEllipse(0, 6, (r + 5) * 1.9, (r + 5) * 1.15);
      }

      if (this.animState === 'PARRY') {
        this.localRingGraphics.lineStyle(2.6, 0x7dd3fc, 0.92);
        this.localRingGraphics.strokeCircle(0, 0, r + 10);
        this.localRingGraphics.lineStyle(1.4, 0xe0f2fe, 0.65);
        this.localRingGraphics.strokeCircle(0, 0, r + 15);
      }
    }

    // 2. Capa de armas/efectos (modo sprite) o avatar geométrico completo (fallback)
    const g = this.bodyGraphics;
    g.clear();

    const isDodging = this.animState === 'DODGE';
    this.lastDrawnAttackSwing = this.attackSwingPhase;
    this.lastDrawnSlotSwitch = this.slotSwitchAnimProgress;

    if (this.useSpriteMode) {
      // Estela de propulsores durante Esquiva [SHIFT]
      if (isDodging) {
        g.fillStyle(0x22d3ee, 0.28);
        g.fillEllipse(-16, 0, 20, 12);
        g.lineStyle(1.8, 0x7dd3fc, 0.78);
        g.beginPath();
        g.moveTo(-10, -5);
        g.lineTo(-25, -2.5);
        g.moveTo(-10, 0);
        g.lineTo(-28, 0);
        g.moveTo(-10, 5);
        g.lineTo(-25, 2.5);
        g.strokePath();
      }

      // Armas equipadas (solo ranura 1 o ranura 2; desarmado deja ver el sprite limpio con su puño)
      if (!this.isIncapacitated && this.activeSlot !== 'UNARMED') {
        this.drawEquippedWeaponOrUnarmed(g, true);
      }

      // Escudo direccional frontal durante Bloqueo [CLIC DERECHO]
      if (this.isBlocking || this.animState === 'BLOCK') {
        const halfArc = PILOT_MOVEMENT_COMBAT_CONFIG.blockHalfAngleRad;
        g.lineStyle(3.2, 0x38bdf8, 0.92);
        g.beginPath();
        g.arc(0, 0, r + 6, -halfArc, halfArc, false);
        g.strokePath();

        g.lineStyle(1.5, 0xbae6fd, 0.55);
        g.beginPath();
        g.arc(0, 0, r + 9, -halfArc * 0.85, halfArc * 0.85, false);
        g.strokePath();
      }

      this.bodyGraphics.setRotation(this.aimAngle);
      return;
    }

    // Fallback procedimental completo (si las texturas de sprite no estuvieran disponibles)
    const strideOffset =
      Math.sin(this.walkPhase) * 4.5 * Math.min(1.15, this.walkSpeedRatio);
    this.lastDrawnStrideOffset = strideOffset;
    const primaryFill = this.isDamagedFlash
      ? 0xf87171
      : this.isIncapacitated
        ? 0x64748b
        : this.suitColor;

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

    g.fillStyle(0x1e293b, 1);
    g.lineStyle(1.2, 0x94a3b8, 0.85);
    g.fillRoundedRect(-4 + strideOffset, -10.5, 9, 5, 2);
    g.strokeRoundedRect(-4 + strideOffset, -10.5, 9, 5, 2);
    g.fillRoundedRect(-4 - strideOffset, 5.5, 9, 5, 2);
    g.strokeRoundedRect(-4 - strideOffset, 5.5, 9, 5, 2);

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

    g.fillStyle(0x0f172a, 1);
    g.lineStyle(1.4, 0x64748b, 0.95);
    g.fillRoundedRect(-12, -7.5, 7, 15, 3);
    g.strokeRoundedRect(-12, -7.5, 7, 15, 3);

    const ledColor = this.isIncapacitated
      ? 0xef4444
      : isDodging
        ? 0x22d3ee
        : 0x38bdf8;
    g.fillStyle(ledColor, 0.95);
    g.fillRect(-10.5, -2, 2.5, 4);

    g.fillStyle(primaryFill, 0.95);
    g.lineStyle(1.8, 0x020617, 0.95);
    g.fillRoundedRect(-6, -11, 13, 22, 6);
    g.strokeRoundedRect(-6, -11, 13, 22, 6);

    if (!this.isIncapacitated) {
      this.drawEquippedWeaponOrUnarmed(g, false);
    }

    g.fillStyle(this.isIncapacitated ? 0x94a3b8 : 0xe2e8f0, 1);
    g.lineStyle(1.6, 0x0f172a, 1);
    g.fillCircle(2, 0, 7.6);
    g.strokeCircle(2, 0, 7.6);

    const visorColor = this.isIncapacitated
      ? 0xef4444
      : this.animState === 'PARRY'
        ? 0x38bdf8
        : 0x0ea5e9;
    g.fillStyle(visorColor, 0.95);
    g.fillEllipse(6.2, 0, 5.6, 8.6);
    g.lineStyle(1, 0xe0f2fe, 0.9);
    g.strokeEllipse(6.2, 0, 5.6, 8.6);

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

  private drawEquippedWeaponOrUnarmed(
    g: Phaser.GameObjects.Graphics,
    compactForSprite: boolean
  ): void {
    const switchScale = 0.65 + 0.35 * this.slotSwitchAnimProgress;
    const isAttacking = this.animState === 'ATTACK';
    const xBase = compactForSprite ? 7 : 3;

    // Ranura 1: Arma de fuego equipada
    if (this.activeSlot === 'SLOT_1' && this.equippedWeaponId) {
      const firearm = getPilotFirearmSpecById(this.equippedWeaponId);
      const weaponColor = parseColorHex(firearm?.projectileColorHex, 0x38bdf8);
      const recoilOffset = isAttacking ? -2.8 : 0;

      g.fillStyle(0x1e293b, 1);
      g.lineStyle(1.4, 0x94a3b8, 0.9);
      g.fillRoundedRect(
        xBase + recoilOffset,
        3.5,
        14 * switchScale,
        4.4,
        1.5
      );
      g.strokeRoundedRect(
        xBase + recoilOffset,
        3.5,
        14 * switchScale,
        4.4,
        1.5
      );

      g.fillStyle(weaponColor, 0.95);
      const barrelLen =
        this.equippedWeaponId === 'PRECISION_RAIL_PISTOL'
          ? 13
          : this.equippedWeaponId === 'ION_SCATTERGUN'
            ? 10
            : 12;
      g.fillRect(xBase + 3 + recoilOffset, 4.6, barrelLen * switchScale, 2.2);

      if (isAttacking) {
        g.fillStyle(weaponColor, 0.85);
        g.fillCircle(xBase + 16, 5.7, 4.5);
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
        g.lineStyle(2.6, bladeColor, 0.95);
        g.beginPath();
        g.moveTo(xBase + 1, -9);
        g.lineTo((xBase + 15) * switchScale, -6 + (isAttacking ? 5 : 0));
        g.moveTo(xBase + 1, 9);
        g.lineTo((xBase + 15) * switchScale, 6 - (isAttacking ? 5 : 0));
        g.strokePath();
      } else if (this.equippedMeleeId === 'ELECTROMAGNETIC_GAUNTLETS') {
        const punchTop = isAttacking && this.comboStep % 2 === 1 ? 8 : 0;
        const punchBot = isAttacking && this.comboStep % 2 === 0 ? 8 : 0;
        g.fillStyle(0x1e293b, 1);
        g.lineStyle(2, bladeColor, 0.95);
        g.fillRoundedRect(xBase + 1 + punchTop, -10.5, 8.5, 5.5, 2);
        g.strokeRoundedRect(xBase + 1 + punchTop, -10.5, 8.5, 5.5, 2);
        g.fillRoundedRect(xBase + 1 + punchBot, 5, 8.5, 5.5, 2);
        g.strokeRoundedRect(xBase + 1 + punchBot, 5, 8.5, 5.5, 2);
      } else if (this.equippedMeleeId === 'PLASMA_SPEAR') {
        const thrust = isAttacking
          ? 9 * Math.sin(this.attackSwingPhase * Math.PI)
          : 0;
        g.lineStyle(2.2, 0x94a3b8, 0.95);
        g.beginPath();
        g.moveTo(xBase - 5 + thrust, 6.5);
        g.lineTo((xBase + 19) * switchScale + thrust, 6.5);
        g.strokePath();
        g.fillStyle(bladeColor, 0.95);
        g.fillTriangle(
          (xBase + 19) * switchScale + thrust,
          3.5,
          (xBase + 26) * switchScale + thrust,
          6.5,
          (xBase + 19) * switchScale + thrust,
          9.5
        );
      } else if (this.equippedMeleeId === 'IMPACT_HAMMER') {
        const headX = (xBase + 15) * switchScale + Math.cos(swingAngle) * 4;
        const headY = 5.5 + Math.sin(swingAngle) * 6;
        g.lineStyle(2.5, 0x94a3b8, 0.95);
        g.beginPath();
        g.moveTo(xBase, 5.5);
        g.lineTo(headX, headY);
        g.strokePath();
        g.fillStyle(0x334155, 1);
        g.lineStyle(2, bladeColor, 0.95);
        g.fillRect(headX - 4, headY - 6, 8, 12);
        g.strokeRect(headX - 4, headY - 6, 8, 12);
      } else {
        const tipX = xBase + 2 + Math.cos(swingAngle) * 18 * switchScale;
        const tipY = 5.5 + Math.sin(swingAngle) * 15 * switchScale;
        g.lineStyle(3, bladeColor, 0.95);
        g.beginPath();
        g.moveTo(xBase + 1, 5.5);
        g.lineTo(tipX, tipY);
        g.strokePath();
      }

      if (isAttacking) {
        g.lineStyle(2, bladeColor, 0.55);
        g.beginPath();
        g.arc(xBase, 0, 21, -0.75, 0.75, false);
        g.strokePath();
      }
      return;
    }

    if (compactForSprite) {
      return;
    }

    // Postura Desarmada (fallback procedimental)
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
    this.pilotSprite?.destroy();
    this.localRingGraphics.destroy();
    this.bodyGraphics.destroy();
    this.container.destroy();
  }
}
