import Phaser from 'phaser';
import type { MecaResolvedCombatProfile } from '../../../shared/meca/MecaTypes';
import type { Vector2D } from '../types/GameTypes';
import type {
  MecaElectricArcVfxEvent,
  MecaHomingMissileEntityState,
  MecaTurretBeamVfxEvent,
  MecaTurretEntityState,
} from './MecaOfflineCombatEngine';

/**
 * Renderizador ligero Phaser de efectos y entidades autónomas MECA UNION
 * para Supervivencia Offline (`ArenaScene`):
 * - Torretas centinela y drones orbitales activos.
 * - Trazas láser de torretas automáticas.
 * - Misiles teledirigidos con estela de escape.
 * - Arcos eléctricos Tesla y descargas en cadena.
 * - Anillo del escudo auxiliar MECA y propulsores MECA (Vector / Sobremarcha).
 */
export class MecaOfflineSubsystemRenderer {
  private readonly underGraphics: Phaser.GameObjects.Graphics;
  private readonly overGraphics: Phaser.GameObjects.Graphics;
  private activeBeams: MecaTurretBeamVfxEvent[] = [];
  private activeArcs: MecaElectricArcVfxEvent[] = [];

  constructor(scene: Phaser.Scene) {
    this.underGraphics = scene.add.graphics();
    this.underGraphics.setDepth(18.5);

    this.overGraphics = scene.add.graphics();
    this.overGraphics.setDepth(25.5);
  }

  public pushTurretBeams(beams: readonly MecaTurretBeamVfxEvent[]): void {
    for (let i = 0; i < beams.length; i += 1) {
      this.activeBeams.push(beams[i]);
    }
  }

  public pushElectricArcs(arcs: readonly MecaElectricArcVfxEvent[]): void {
    for (let i = 0; i < arcs.length; i += 1) {
      this.activeArcs.push(arcs[i]);
    }
  }

  public clearAll(): void {
    this.activeBeams = [];
    this.activeArcs = [];
    this.underGraphics.clear();
    this.overGraphics.clear();
  }

  public render(params: {
    readonly currentTimeMs: number;
    readonly profile: MecaResolvedCombatProfile;
    readonly playerPosition: Vector2D;
    readonly hullRotationRad: number;
    readonly playerVelocity: Vector2D;
    readonly isPlayerDefeated: boolean;
    readonly mecaAuxShieldCurrent: number;
    readonly mecaAuxShieldMax: number;
    readonly turrets: readonly MecaTurretEntityState[];
    readonly missiles: readonly MecaHomingMissileEntityState[];
  }): void {
    this.underGraphics.clear();
    this.overGraphics.clear();

    const now = params.currentTimeMs;

    // Purgar trazas y arcos expirados incluso si se cambió a Modo Clásico
    this.activeBeams = this.activeBeams.filter(
      (b) => now - b.createdAtMs < b.durationMs
    );
    this.activeArcs = this.activeArcs.filter(
      (a) => now - a.createdAtMs < a.durationMs
    );

    if (!params.profile.mecaActive) {
      return;
    }

    // 1. Propulsores MECA (THRUSTER_VFX) bajo el chasis cuando la nave se desplaza
    if (!params.isPlayerDefeated) {
      this.renderMecaThrusterPlumes(
        params.profile,
        params.playerPosition,
        params.hullRotationRad,
        params.playerVelocity,
        now
      );
    }

    // 2. Anillo del escudo auxiliar MECA (independiente del Escudo de Energía [ESPACIO])
    if (
      !params.isPlayerDefeated &&
      params.mecaAuxShieldMax > 0 &&
      params.mecaAuxShieldCurrent > 0
    ) {
      const shieldRatio = Math.max(
        0,
        Math.min(1, params.mecaAuxShieldCurrent / params.mecaAuxShieldMax)
      );
      const pulse = 0.65 + 0.35 * Math.sin(now * 0.006);
      const shieldRadius = params.profile.geometry.hullRadiusPx + 5.5;
      this.overGraphics.lineStyle(
        2,
        0x38bdf8,
        (0.28 + 0.42 * shieldRatio) * pulse
      );
      this.overGraphics.strokeCircle(
        params.playerPosition.x,
        params.playerPosition.y,
        shieldRadius
      );
    }

    // 3. Torretas automáticas y drones orbitales
    for (const turret of params.turrets) {
      this.renderTurretEntity(turret, params.isPlayerDefeated, now);
    }

    // 4. Misiles teledirigidos en vuelo
    for (const missile of params.missiles) {
      this.renderHomingMissile(missile, now);
    }

    // 5. Trazas láser de torretas
    for (const beam of this.activeBeams) {
      const progress = Math.max(
        0,
        Math.min(1, (now - beam.createdAtMs) / beam.durationMs)
      );
      const alpha = (1 - progress) * 0.92;
      this.overGraphics.lineStyle(3.2, beam.colorHex, alpha * 0.45);
      this.overGraphics.beginPath();
      this.overGraphics.moveTo(beam.from.x, beam.from.y);
      this.overGraphics.lineTo(beam.to.x, beam.to.y);
      this.overGraphics.strokePath();

      this.overGraphics.lineStyle(1.4, 0xffffff, alpha);
      this.overGraphics.beginPath();
      this.overGraphics.moveTo(beam.from.x, beam.from.y);
      this.overGraphics.lineTo(beam.to.x, beam.to.y);
      this.overGraphics.strokePath();
    }

    // 6. Arcos eléctricos (Tesla y Condensador en Cadena)
    for (const arc of this.activeArcs) {
      const progress = Math.max(
        0,
        Math.min(1, (now - arc.createdAtMs) / arc.durationMs)
      );
      const alpha = (1 - progress) * 0.95;

      for (let sIdx = 0; sIdx < arc.segments.length; sIdx += 1) {
        const seg = arc.segments[sIdx];
        const dx = seg.to.x - seg.from.x;
        const dy = seg.to.y - seg.from.y;
        const dist = Math.hypot(dx, dy) || 1;
        const nx = -dy / dist;
        const ny = dx / dist;
        const steps = 5;

        this.overGraphics.lineStyle(3.6, arc.colorHex, alpha * 0.42);
        this.overGraphics.beginPath();
        this.overGraphics.moveTo(seg.from.x, seg.from.y);
        for (let k = 1; k < steps; k += 1) {
          const t = k / steps;
          const jitter =
            Math.sin(now * 0.045 + k * 2.1 + sIdx * 3.7) * 9 * (1 - progress * 0.4);
          this.overGraphics.lineTo(
            seg.from.x + dx * t + nx * jitter,
            seg.from.y + dy * t + ny * jitter
          );
        }
        this.overGraphics.lineTo(seg.to.x, seg.to.y);
        this.overGraphics.strokePath();

        this.overGraphics.lineStyle(1.5, 0xe0f2fe, alpha);
        this.overGraphics.beginPath();
        this.overGraphics.moveTo(seg.from.x, seg.from.y);
        for (let k = 1; k < steps; k += 1) {
          const t = k / steps;
          const jitter =
            Math.sin(now * 0.045 + k * 2.1 + sIdx * 3.7) * 6 * (1 - progress * 0.4);
          this.overGraphics.lineTo(
            seg.from.x + dx * t + nx * jitter,
            seg.from.y + dy * t + ny * jitter
          );
        }
        this.overGraphics.lineTo(seg.to.x, seg.to.y);
        this.overGraphics.strokePath();
      }
    }
  }

  private renderMecaThrusterPlumes(
    profile: MecaResolvedCombatProfile,
    playerPosition: Vector2D,
    hullRotationRad: number,
    velocity: Vector2D,
    nowMs: number
  ): void {
    const speed = Math.hypot(velocity.x, velocity.y);
    if (speed < 20) return;

    const thrusters = profile.geometry.slotMounts.filter(
      (s) =>
        s.slotType === 'THRUSTER' &&
        (s.componentId === 'comp-thruster-vector' ||
          s.componentId === 'comp-thruster-overdrive')
    );
    if (thrusters.length === 0) return;

    const throttle = Math.min(1, speed / 240);
    const flicker = 0.8 + 0.2 * Math.sin(nowMs * 0.038);
    const cosH = Math.cos(hullRotationRad);
    const sinH = Math.sin(hullRotationRad);
    const backAngle = hullRotationRad + Math.PI;
    const backCos = Math.cos(backAngle);
    const backSin = Math.sin(backAngle);
    const perpX = -backSin;
    const perpY = backCos;

    for (const slot of thrusters) {
      const isOverdrive = slot.componentId === 'comp-thruster-overdrive';
      const outerColor = isOverdrive ? 0xfb923c : 0x38bdf8;
      const coreColor = isOverdrive ? 0xfef08a : 0xe0f2fe;
      const worldX =
        playerPosition.x + slot.offsetX * cosH - slot.offsetY * sinH;
      const worldY =
        playerPosition.y + slot.offsetX * sinH + slot.offsetY * cosH;
      const flameLen = (isOverdrive ? 19 : 14) * (0.7 + 0.6 * throttle) * flicker;
      const halfW = isOverdrive ? 5.2 : 4;

      this.underGraphics.fillStyle(outerColor, 0.82 * throttle);
      this.underGraphics.fillTriangle(
        worldX + perpX * halfW,
        worldY + perpY * halfW,
        worldX - perpX * halfW,
        worldY - perpY * halfW,
        worldX + backCos * flameLen,
        worldY + backSin * flameLen
      );
      this.underGraphics.fillStyle(coreColor, 0.9 * throttle);
      this.underGraphics.fillTriangle(
        worldX + perpX * (halfW * 0.45),
        worldY + perpY * (halfW * 0.45),
        worldX - perpX * (halfW * 0.45),
        worldY - perpY * (halfW * 0.45),
        worldX + backCos * (flameLen * 0.56),
        worldY + backSin * (flameLen * 0.56)
      );
    }
  }

  private renderTurretEntity(
    turret: MecaTurretEntityState,
    isDefeated: boolean,
    nowMs: number
  ): void {
    const primary = isDefeated
      ? 0x475569
      : turret.isOrbitalDrone
        ? 0xa855f7
        : 0x10b981;
    const glow = isDefeated
      ? 0x64748b
      : turret.isOrbitalDrone
        ? 0xe9d5ff
        : 0xa7f3d0;
    const barrelLen = turret.isOrbitalDrone ? 9 : 11;
    const bodyRadius = turret.isOrbitalDrone ? 6.5 : 5.5;

    // Halo sutil para drones orbitales
    if (turret.isOrbitalDrone && !isDefeated) {
      const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.008 + turret.orbitIndex * 2);
      this.overGraphics.lineStyle(1.2, primary, 0.35 + 0.25 * pulse);
      this.overGraphics.strokeCircle(turret.x, turret.y, bodyRadius + 3);
    }

    // Cañón giratorio de la torreta
    const tipX = turret.x + Math.cos(turret.aimAngleRad) * barrelLen;
    const tipY = turret.y + Math.sin(turret.aimAngleRad) * barrelLen;
    this.overGraphics.lineStyle(2.6, glow, isDefeated ? 0.35 : 0.95);
    this.overGraphics.beginPath();
    this.overGraphics.moveTo(turret.x, turret.y);
    this.overGraphics.lineTo(tipX, tipY);
    this.overGraphics.strokePath();

    // Base de la torreta / dron
    this.overGraphics.fillStyle(0x0f172a, 0.95);
    this.overGraphics.lineStyle(1.8, primary, 0.95);
    this.overGraphics.fillCircle(turret.x, turret.y, bodyRadius);
    this.overGraphics.strokeCircle(turret.x, turret.y, bodyRadius);
    this.overGraphics.fillStyle(glow, isDefeated ? 0.25 : 0.95);
    this.overGraphics.fillCircle(turret.x, turret.y, 2.2);
  }

  private renderHomingMissile(
    missile: MecaHomingMissileEntityState,
    nowMs: number
  ): void {
    const cos = Math.cos(missile.angleRad);
    const sin = Math.sin(missile.angleRad);
    const perpX = -sin;
    const perpY = cos;
    const flicker = 0.78 + 0.22 * Math.sin(nowMs * 0.06);

    // Estela de escape del misil
    this.overGraphics.fillStyle(0xfef08a, 0.78 * flicker);
    this.overGraphics.fillTriangle(
      missile.x - cos * 5 + perpX * 2.5,
      missile.y - sin * 5 + perpY * 2.5,
      missile.x - cos * 5 - perpX * 2.5,
      missile.y - sin * 5 - perpY * 2.5,
      missile.x - cos * (13 * flicker),
      missile.y - sin * (13 * flicker)
    );

    // Cuerpo aerodinámico del misil
    const noseX = missile.x + cos * 7.5;
    const noseY = missile.y + sin * 7.5;
    const leftX = missile.x - cos * 5 + perpX * 3.8;
    const leftY = missile.y - sin * 5 + perpY * 3.8;
    const rightX = missile.x - cos * 5 - perpX * 3.8;
    const rightY = missile.y - sin * 5 - perpY * 3.8;

    this.overGraphics.fillStyle(missile.colorHex, 0.98);
    this.overGraphics.lineStyle(1.2, 0xffffff, 0.9);
    this.overGraphics.fillTriangle(noseX, noseY, leftX, leftY, rightX, rightY);
    this.overGraphics.strokeTriangle(noseX, noseY, leftX, leftY, rightX, rightY);
  }

  public destroy(): void {
    this.clearAll();
    this.underGraphics.destroy();
    this.overGraphics.destroy();
  }
}
