/**
 * MECA UNION (Fase 6) — Renderizador Phaser de subsistemas MECA para Supervivencia Online Coop.
 *
 * Exclusivo de `OnlineArenaScene.ts` (no toca `MecaOfflineSubsystemRenderer.ts`).
 * Dibuja para TODOS los jugadores conectados (locales y remotos):
 * - Plumas de propulsores MECA sobre cada chasis.
 * - Anillo de escudo auxiliar MECA sincronizado por el servidor.
 * - Torretas automáticas, drones orbitales y misiles teledirigidos sincronizados (`mecaSubsystems`).
 * - Rayos láser de torretas (`MECA_TURRET_BEAM`), arcos eléctricos (`MECA_ELECTRIC_ARC`)
 *   e impactos de misiles (`MECA_MISSILE_IMPACT`) emitidos por el servidor.
 */

import Phaser from 'phaser';
import type { MecaVisualRenderPlan } from '../rendering/MecaRenderer';
import type { OnlineMecaSubsystemSnapshot } from '../../network/ColyseusClient';

export interface OnlineMecaPlayerVisualEntry {
  readonly sessionId: string;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly hullRotationRad: number;
  readonly isDefeated: boolean;
  readonly auxShieldCurrent: number;
  readonly auxShieldMax: number;
  readonly plan: MecaVisualRenderPlan | null;
}

interface ActiveOnlineBeamVfx {
  readonly fromX: number;
  readonly fromY: number;
  readonly toX: number;
  readonly toY: number;
  readonly colorHex: number;
  readonly createdAtMs: number;
  readonly durationMs: number;
}

interface ActiveOnlineElectricArcVfx {
  readonly pointsFlat: readonly number[];
  readonly colorHex: number;
  readonly createdAtMs: number;
  readonly durationMs: number;
}

interface ActiveOnlineMissileBlastVfx {
  readonly x: number;
  readonly y: number;
  readonly colorHex: number;
  readonly createdAtMs: number;
  readonly durationMs: number;
}

function parseHexColor(raw: string | undefined, fallback: number): number {
  if (!raw || typeof raw !== 'string') return fallback;
  const cleaned = raw.trim().replace(/^#/, '');
  const parsed = Number.parseInt(cleaned, 16);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export class MecaOnlineSubsystemRenderer {
  private readonly underHullGraphics: Phaser.GameObjects.Graphics;
  private readonly overHullGraphics: Phaser.GameObjects.Graphics;
  private readonly beams: ActiveOnlineBeamVfx[] = [];
  private readonly electricArcs: ActiveOnlineElectricArcVfx[] = [];
  private readonly missileBlasts: ActiveOnlineMissileBlastVfx[] = [];

  constructor(scene: Phaser.Scene) {
    this.underHullGraphics = scene.add.graphics();
    this.underHullGraphics.setDepth(18.5);
    this.overHullGraphics = scene.add.graphics();
    this.overHullGraphics.setDepth(24.5);
  }

  public pushTurretBeam(params: {
    readonly fromX: number;
    readonly fromY: number;
    readonly toX: number;
    readonly toY: number;
    readonly colorHex?: string;
    readonly nowMs: number;
  }): void {
    this.beams.push({
      fromX: params.fromX,
      fromY: params.fromY,
      toX: params.toX,
      toY: params.toY,
      colorHex: parseHexColor(params.colorHex, 0x34d399),
      createdAtMs: params.nowMs,
      durationMs: 155,
    });
    if (this.beams.length > 48) {
      this.beams.splice(0, this.beams.length - 48);
    }
  }

  public pushElectricArc(params: {
    readonly pointsFlat: readonly number[];
    readonly colorHex?: string;
    readonly nowMs: number;
  }): void {
    if (params.pointsFlat.length < 4) return;
    this.electricArcs.push({
      pointsFlat: params.pointsFlat,
      colorHex: parseHexColor(params.colorHex, 0x22d3ee),
      createdAtMs: params.nowMs,
      durationMs: 220,
    });
    if (this.electricArcs.length > 32) {
      this.electricArcs.splice(0, this.electricArcs.length - 32);
    }
  }

  public pushMissileImpact(params: {
    readonly x: number;
    readonly y: number;
    readonly colorHex?: string;
    readonly nowMs: number;
  }): void {
    this.missileBlasts.push({
      x: params.x,
      y: params.y,
      colorHex: parseHexColor(params.colorHex, 0xfb923c),
      createdAtMs: params.nowMs,
      durationMs: 240,
    });
    if (this.missileBlasts.length > 32) {
      this.missileBlasts.splice(0, this.missileBlasts.length - 32);
    }
  }

  public clear(): void {
    this.beams.length = 0;
    this.electricArcs.length = 0;
    this.missileBlasts.length = 0;
    this.underHullGraphics.clear();
    this.overHullGraphics.clear();
  }

  public render(params: {
    readonly timeMs: number;
    readonly players: readonly OnlineMecaPlayerVisualEntry[];
    readonly subsystems: readonly OnlineMecaSubsystemSnapshot[];
  }): void {
    const { timeMs, players, subsystems } = params;
    this.underHullGraphics.clear();
    this.overHullGraphics.clear();

    // 1. Plumas de propulsores y anillos de escudo auxiliar para todos los jugadores MECA activos
    for (let i = 0; i < players.length; i += 1) {
      const p = players[i];
      if (p.isDefeated || !p.plan) continue;
      const speedPx = Math.hypot(p.vx, p.vy);
      this.drawThrusterPlumes(p, speedPx, timeMs);
      if (p.auxShieldMax > 0 && p.auxShieldCurrent > 0) {
        this.drawAuxShieldRing(p, timeMs);
      }
    }

    // 2. Entidades autónomas sincronizadas por servidor (torretas, drones orbitales y misiles)
    for (let i = 0; i < subsystems.length; i += 1) {
      const entity = subsystems[i];
      const color = parseHexColor(entity.colorHex, 0x34d399);
      if (entity.kind === 'HOMING_MISSILE') {
        this.drawMissile(entity, color, timeMs);
      } else if (entity.kind === 'ORBITAL_DRONE') {
        this.drawOrbitalDrone(entity, color, timeMs);
      } else {
        this.drawAutoTurret(entity, color);
      }
    }

    // 3. Efectos transitorios recibidos por COMBAT_EVENT
    this.renderBeams(timeMs);
    this.renderElectricArcs(timeMs);
    this.renderMissileBlasts(timeMs);
  }

  public destroy(): void {
    this.clear();
    this.underHullGraphics.destroy();
    this.overHullGraphics.destroy();
  }

  private drawThrusterPlumes(
    player: OnlineMecaPlayerVisualEntry,
    speedPx: number,
    timeMs: number
  ): void {
    const thrusters = player.plan?.slotModules.filter(
      (s) =>
        s.slotType === 'THRUSTER' &&
        (s.componentId === 'comp-thruster-vector' ||
          s.componentId === 'comp-thruster-overdrive')
    );
    if (!thrusters || thrusters.length === 0) return;

    const throttle = Math.min(1, Math.max(0.24, speedPx / 260));
    const flicker = 0.85 + 0.15 * Math.sin(timeMs * 0.032 + player.x * 0.02);
    const cosH = Math.cos(player.hullRotationRad);
    const sinH = Math.sin(player.hullRotationRad);
    const backX = -cosH;
    const backY = -sinH;
    const perpX = -sinH;
    const perpY = cosH;

    for (let i = 0; i < thrusters.length; i += 1) {
      const slot = thrusters[i];
      const isOverdrive = slot.componentId === 'comp-thruster-overdrive';
      const outerColor = isOverdrive ? 0xfb923c : 0x38bdf8;
      const coreColor = isOverdrive ? 0xfef08a : 0xe0f2fe;
      const baseX =
        player.x + slot.offsetX * cosH - slot.offsetY * sinH;
      const baseY =
        player.y + slot.offsetX * sinH + slot.offsetY * cosH;
      const length = (isOverdrive ? 19 : 14) * (0.7 + 0.6 * throttle) * flicker;
      const halfW = isOverdrive ? 5.2 : 4.0;

      const tipX = baseX + backX * length;
      const tipY = baseY + backY * length;
      const leftX = baseX + perpX * halfW;
      const leftY = baseY + perpY * halfW;
      const rightX = baseX - perpX * halfW;
      const rightY = baseY - perpY * halfW;

      this.underHullGraphics.fillStyle(outerColor, 0.72 * throttle);
      this.underHullGraphics.fillTriangle(
        leftX,
        leftY,
        rightX,
        rightY,
        tipX,
        tipY
      );
      this.underHullGraphics.fillStyle(coreColor, 0.85 * throttle);
      this.underHullGraphics.fillTriangle(
        baseX + perpX * (halfW * 0.45),
        baseY + perpY * (halfW * 0.45),
        baseX - perpX * (halfW * 0.45),
        baseY - perpY * (halfW * 0.45),
        baseX + backX * (length * 0.56),
        baseY + backY * (length * 0.56)
      );
    }
  }

  private drawAuxShieldRing(
    player: OnlineMecaPlayerVisualEntry,
    timeMs: number
  ): void {
    const ratio = Math.min(1, Math.max(0, player.auxShieldCurrent / player.auxShieldMax));
    const radius = (player.plan?.collisionRadiusPx ?? 26) + 9;
    const pulse = 0.72 + 0.28 * Math.sin(timeMs * 0.007 + player.y * 0.01);
    const startAngle = -Math.PI / 2;
    const endAngle = startAngle + Math.PI * 2 * ratio;

    this.overHullGraphics.lineStyle(2.4, 0x38bdf8, 0.24 * pulse);
    this.overHullGraphics.strokeCircle(player.x, player.y, radius);

    this.overHullGraphics.lineStyle(2.6, 0x67e8f9, 0.75 * pulse);
    this.overHullGraphics.beginPath();
    this.overHullGraphics.arc(player.x, player.y, radius, startAngle, endAngle, false);
    this.overHullGraphics.strokePath();
  }

  private drawAutoTurret(
    entity: OnlineMecaSubsystemSnapshot,
    color: number
  ): void {
    const g = this.overHullGraphics;
    g.fillStyle(0x0f172a, 0.94);
    g.lineStyle(1.8, color, 0.95);
    g.fillCircle(entity.x, entity.y, 7.5);
    g.strokeCircle(entity.x, entity.y, 7.5);

    const tipX = entity.x + Math.cos(entity.angleRad) * 13;
    const tipY = entity.y + Math.sin(entity.angleRad) * 13;
    g.lineStyle(3, color, 0.98);
    g.beginPath();
    g.moveTo(entity.x, entity.y);
    g.lineTo(tipX, tipY);
    g.strokePath();
  }

  private drawOrbitalDrone(
    entity: OnlineMecaSubsystemSnapshot,
    color: number,
    timeMs: number
  ): void {
    const g = this.overHullGraphics;
    const pulse = 0.78 + 0.22 * Math.sin(timeMs * 0.012 + entity.orbitIndex * 2.1);
    g.fillStyle(color, 0.22 * pulse);
    g.fillCircle(entity.x, entity.y, 11);

    const cosA = Math.cos(entity.angleRad);
    const sinA = Math.sin(entity.angleRad);
    const x0 = entity.x + cosA * 9;
    const y0 = entity.y + sinA * 9;
    const x1 = entity.x - sinA * 6;
    const y1 = entity.y + cosA * 6;
    const x2 = entity.x - cosA * 7;
    const y2 = entity.y - sinA * 7;
    const x3 = entity.x + sinA * 6;
    const y3 = entity.y - cosA * 6;

    g.fillStyle(0x1e1b4b, 0.95);
    g.lineStyle(2, color, 0.95);
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.lineTo(x2, y2);
    g.lineTo(x3, y3);
    g.closePath();
    g.fillPath();
    g.strokePath();
    g.fillStyle(0xffffff, 0.9);
    g.fillCircle(entity.x + cosA * 3, entity.y + sinA * 3, 2);
  }

  private drawMissile(
    entity: OnlineMecaSubsystemSnapshot,
    color: number,
    timeMs: number
  ): void {
    const g = this.overHullGraphics;
    const cosA = Math.cos(entity.angleRad);
    const sinA = Math.sin(entity.angleRad);
    const flameLen = 10 + 4 * Math.sin(timeMs * 0.045);

    // Estela de propulsión del misil
    g.lineStyle(3.2, color, 0.5);
    g.beginPath();
    g.moveTo(entity.x - cosA * 5, entity.y - sinA * 5);
    g.lineTo(entity.x - cosA * (5 + flameLen), entity.y - sinA * (5 + flameLen));
    g.strokePath();

    // Cuerpo triangular del misil
    const noseX = entity.x + cosA * 9;
    const noseY = entity.y + sinA * 9;
    const tailLeftX = entity.x - cosA * 6 - sinA * 4.5;
    const tailLeftY = entity.y - sinA * 6 + cosA * 4.5;
    const tailRightX = entity.x - cosA * 6 + sinA * 4.5;
    const tailRightY = entity.y - sinA * 6 - cosA * 4.5;

    g.fillStyle(color, 0.96);
    g.lineStyle(1.4, 0xffffff, 0.9);
    g.fillTriangle(noseX, noseY, tailLeftX, tailLeftY, tailRightX, tailRightY);
    g.strokeTriangle(noseX, noseY, tailLeftX, tailLeftY, tailRightX, tailRightY);
  }

  private renderBeams(timeMs: number): void {
    const g = this.overHullGraphics;
    for (let i = this.beams.length - 1; i >= 0; i -= 1) {
      const b = this.beams[i];
      const elapsed = timeMs - b.createdAtMs;
      if (elapsed >= b.durationMs) {
        this.beams.splice(i, 1);
        continue;
      }
      const alpha = Math.max(0, 1 - elapsed / b.durationMs);
      g.lineStyle(5, b.colorHex, 0.35 * alpha);
      g.beginPath();
      g.moveTo(b.fromX, b.fromY);
      g.lineTo(b.toX, b.toY);
      g.strokePath();

      g.lineStyle(2, 0xffffff, 0.9 * alpha);
      g.beginPath();
      g.moveTo(b.fromX, b.fromY);
      g.lineTo(b.toX, b.toY);
      g.strokePath();

      g.fillStyle(b.colorHex, 0.85 * alpha);
      g.fillCircle(b.toX, b.toY, 5 * alpha + 2);
    }
  }

  private renderElectricArcs(timeMs: number): void {
    const g = this.overHullGraphics;
    for (let i = this.electricArcs.length - 1; i >= 0; i -= 1) {
      const arc = this.electricArcs[i];
      const elapsed = timeMs - arc.createdAtMs;
      if (elapsed >= arc.durationMs) {
        this.electricArcs.splice(i, 1);
        continue;
      }
      const alpha = Math.max(0, 1 - elapsed / arc.durationMs);
      const pts = arc.pointsFlat;
      for (let p = 0; p + 3 < pts.length; p += 2) {
        const x0 = pts[p];
        const y0 = pts[p + 1];
        const x1 = pts[p + 2];
        const y1 = pts[p + 3];
        const dx = x1 - x0;
        const dy = y1 - y0;
        const len = Math.max(1, Math.hypot(dx, dy));
        const perpX = -dy / len;
        const perpY = dx / len;
        const jitter1 = Math.sin(timeMs * 0.09 + p * 3.1) * 11;
        const jitter2 = Math.cos(timeMs * 0.11 + p * 5.7) * 10;

        const m1x = x0 + dx * 0.33 + perpX * jitter1;
        const m1y = y0 + dy * 0.33 + perpY * jitter1;
        const m2x = x0 + dx * 0.67 + perpX * jitter2;
        const m2y = y0 + dy * 0.67 + perpY * jitter2;

        g.lineStyle(5, arc.colorHex, 0.38 * alpha);
        g.beginPath();
        g.moveTo(x0, y0);
        g.lineTo(m1x, m1y);
        g.lineTo(m2x, m2y);
        g.lineTo(x1, y1);
        g.strokePath();

        g.lineStyle(2, 0xe0f2fe, 0.95 * alpha);
        g.beginPath();
        g.moveTo(x0, y0);
        g.lineTo(m1x, m1y);
        g.lineTo(m2x, m2y);
        g.lineTo(x1, y1);
        g.strokePath();

        g.fillStyle(arc.colorHex, 0.8 * alpha);
        g.fillCircle(x1, y1, 6 * alpha + 2);
      }
    }
  }

  private renderMissileBlasts(timeMs: number): void {
    const g = this.overHullGraphics;
    for (let i = this.missileBlasts.length - 1; i >= 0; i -= 1) {
      const blast = this.missileBlasts[i];
      const elapsed = timeMs - blast.createdAtMs;
      if (elapsed >= blast.durationMs) {
        this.missileBlasts.splice(i, 1);
        continue;
      }
      const progress = elapsed / blast.durationMs;
      const alpha = Math.max(0, 1 - progress);
      const radius = 8 + progress * 28;
      g.lineStyle(3, blast.colorHex, 0.85 * alpha);
      g.strokeCircle(blast.x, blast.y, radius);
      g.fillStyle(blast.colorHex, 0.32 * alpha);
      g.fillCircle(blast.x, blast.y, radius * 0.65);
    }
  }
}
