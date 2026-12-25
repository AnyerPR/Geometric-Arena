import Phaser from 'phaser';
import { KINETIC_PULSE_PROJECTILE_CONFIG } from '../config/ProjectileConfig';
import { PlayerEntity } from '../entities/PlayerEntity';
import {
  EvolutionWeaponLoadoutSpec,
  IWeaponModule,
  PlayerInputSnapshot,
  ProjectileConfigSpec,
  Vector2D,
  WeaponFireResult,
  WeaponMountSpec,
} from '../types/GameTypes';

/**
 * Módulo de arma base desacoplado que implementa IWeaponModule.
 * Calcula la posición exacta de la boca del cañón en el mundo usando rotación 2D completa
 * (soportando offsets longitudinales y laterales) y adjunta la configuración del proyectil.
 */
export class KineticCannonWeaponModule implements IWeaponModule {
  public readonly id: string;
  public readonly name: string;
  public readonly mountSpec: WeaponMountSpec;
  public readonly projectileSpec: ProjectileConfigSpec;
  private readonly recoilImpulseValue: number;
  private lastFiredTimestampMs: number = -Infinity;

  constructor(
    id: string,
    name: string,
    mountSpec: WeaponMountSpec,
    projectileSpec: ProjectileConfigSpec = KINETIC_PULSE_PROJECTILE_CONFIG,
    recoilImpulseValue?: number
  ) {
    this.id = id;
    this.name = name;
    this.mountSpec = mountSpec;
    this.projectileSpec = projectileSpec;
    this.recoilImpulseValue =
      recoilImpulseValue ?? Math.round(mountSpec.recoilDistance * 4);
  }

  public canFire(
    currentTimeMs: number,
    fireRateMultiplier: number = 1
  ): boolean {
    const effectiveCooldownMs =
      this.mountSpec.cooldownMs / Math.max(0.1, fireRateMultiplier);
    return currentTimeMs - this.lastFiredTimestampMs >= effectiveCooldownMs;
  }

  public getCooldownProgress(
    currentTimeMs: number,
    fireRateMultiplier: number = 1
  ): number {
    const effectiveCooldownMs =
      this.mountSpec.cooldownMs / Math.max(0.1, fireRateMultiplier);
    const elapsed = currentTimeMs - this.lastFiredTimestampMs;
    if (elapsed >= effectiveCooldownMs) return 1;
    return Math.max(0, elapsed / effectiveCooldownMs);
  }

  public triggerFire(
    currentTimeMs: number,
    origin: Vector2D,
    aimAngleRad: number,
    fireRateMultiplier: number = 1
  ): WeaponFireResult {
    if (!this.canFire(currentTimeMs, fireRateMultiplier)) {
      return {
        fired: false,
        slotId: this.mountSpec.slotId,
        muzzlePosition: origin,
        directionAngleRad: aimAngleRad,
        recoilImpulse: 0,
        projectileSpec: this.projectileSpec,
      };
    }

    this.lastFiredTimestampMs = currentTimeMs;
    const totalAngle = aimAngleRad + this.mountSpec.angleOffsetRad;

    // Coordenadas locales de la boca del cañón respecto al centro del jugador
    const localMuzzleX = this.mountSpec.offsetX + this.mountSpec.length;
    const localMuzzleY = this.mountSpec.offsetY;

    // Transformación de rotación 2D para obtener la posición real en el mundo
    const cosA = Math.cos(totalAngle);
    const sinA = Math.sin(totalAngle);

    const muzzlePosition: Vector2D = {
      x: origin.x + (localMuzzleX * cosA - localMuzzleY * sinA),
      y: origin.y + (localMuzzleX * sinA + localMuzzleY * cosA),
    };

    return {
      fired: true,
      slotId: this.mountSpec.slotId,
      muzzlePosition,
      directionAngleRad: totalAngle,
      recoilImpulse: this.recoilImpulseValue,
      projectileSpec: this.projectileSpec,
    };
  }
}

export type OnWeaponFiredCallback = (result: WeaponFireResult) => void;
export type CanPrimaryFirePredicate = () => boolean;
export type OnPrimaryFireActionCompletedCallback = (
  barrelZonePosition: Vector2D,
  barrelsFiredCount: number,
  currentTimeMs: number
) => void;

/**
 * Arquitectura modular del sistema de armas.
 * Gestiona los slots equipados en un jugador, permite reemplazar por completo la configuración
 * de armamento al evolucionar (sin dejar módulos anteriores activos), soporta multiplicador
 * temporal de cadencia para habilidades, respeta el bloqueo térmico y emite resultados de disparo.
 */
export class WeaponSystem {
  private readonly scene: Phaser.Scene;
  private readonly equippedModules: Map<string, IWeaponModule> = new Map();
  private readonly muzzleEffectGraphics: Phaser.GameObjects.Graphics;
  private shotsTriggeredCount: number = 0;
  private fireRateMultiplier: number = 1;
  private externalFireRateMultiplier: number = 1;
  private onWeaponFired?: OnWeaponFiredCallback;
  private canPrimaryFirePredicate?: CanPrimaryFirePredicate;
  private onPrimaryFireActionCompleted?: OnPrimaryFireActionCompletedCallback;

  private activeMuzzleFlashes: Array<{
    x: number;
    y: number;
    angle: number;
    color: number;
    createdAt: number;
    durationMs: number;
  }> = [];

  constructor(
    scene: Phaser.Scene,
    onWeaponFired?: OnWeaponFiredCallback,
    canPrimaryFirePredicate?: CanPrimaryFirePredicate,
    onPrimaryFireActionCompleted?: OnPrimaryFireActionCompletedCallback
  ) {
    this.scene = scene;
    this.onWeaponFired = onWeaponFired;
    this.canPrimaryFirePredicate = canPrimaryFirePredicate;
    this.onPrimaryFireActionCompleted = onPrimaryFireActionCompleted;
    this.muzzleEffectGraphics = this.scene.add.graphics();
    this.muzzleEffectGraphics.setDepth(25);
  }

  public registerWeaponModule(module: IWeaponModule): void {
    this.equippedModules.set(module.mountSpec.slotId, module);
  }

  public clearWeaponModules(): void {
    this.equippedModules.clear();
  }

  /**
   * Establece un multiplicador temporal de cadencia (ej. x1.55) sin sobrescribir los cooldowns base.
   * Al volver a 1.0 se restaura exactamente la cadencia original del armamento equipado.
   */
  public setFireRateMultiplier(multiplier: number): void {
    this.fireRateMultiplier = Math.max(0.1, multiplier);
  }

  public setExternalFireRateMultiplier(multiplier: number): void {
    this.externalFireRateMultiplier = Math.max(0.45, Math.min(1.5, multiplier));
  }

  public getFireRateMultiplier(): number {
    return Math.max(0.25, this.fireRateMultiplier * this.externalFireRateMultiplier);
  }

  /**
   * Reemplaza por completo el armamento equipado con el loadout de la evolución seleccionada,
   * garantizando que ningún cañón ni estadística anterior permanezca activo.
   */
  public applyWeaponLoadout(loadout: EvolutionWeaponLoadoutSpec): void {
    this.clearWeaponModules();

    const mountCount = Math.max(1, loadout.mounts.length);
    for (const mountSpec of loadout.mounts) {
      // Distribuir el retroceso de forma equilibrada cuando se disparan múltiples cañones a la vez
      const scaledRecoil = Math.max(
        6,
        Math.round((mountSpec.recoilDistance * 4) / Math.sqrt(mountCount))
      );

      this.registerWeaponModule(
        new KineticCannonWeaponModule(
          `${loadout.weaponId}-${mountSpec.slotId}`,
          loadout.weaponName,
          mountSpec,
          loadout.projectileSpec,
          scaledRecoil
        )
      );
    }
  }

  public getPrimaryWeaponName(): string {
    const first = this.equippedModules.values().next().value as
      | IWeaponModule
      | undefined;
    return first ? first.name : 'Sin Arma Equipada';
  }

  public getEquippedMountCount(): number {
    return this.equippedModules.size;
  }

  public getPrimaryProjectileDamage(): number {
    const first = this.equippedModules.values().next().value as
      | IWeaponModule
      | undefined;
    return first ? first.projectileSpec.damage : 0;
  }

  public getPrimaryProjectileSpeed(): number {
    const first = this.equippedModules.values().next().value as
      | IWeaponModule
      | undefined;
    return first ? first.projectileSpec.speed : 0;
  }

  public getPrimaryCooldownMs(): number {
    const first = this.equippedModules.values().next().value as
      | IWeaponModule
      | undefined;
    return first ? first.mountSpec.cooldownMs : 0;
  }

  public getEffectivePrimaryCooldownMs(): number {
    const baseCooldown = this.getPrimaryCooldownMs();
    if (baseCooldown <= 0) return 0;
    return Math.round(baseCooldown / this.getFireRateMultiplier());
  }

  public getPrimaryMountReachPx(): number {
    const first = this.equippedModules.values().next().value as
      | IWeaponModule
      | undefined;
    if (!first) return 50;
    return first.mountSpec.offsetX + first.mountSpec.length;
  }

  public getPrimaryBarrelZonePosition(player: PlayerEntity): Vector2D {
    const origin = player.getPosition();
    const aimAngle = player.getAimAngle();
    const reach = this.getPrimaryMountReachPx();
    return {
      x: origin.x + Math.cos(aimAngle) * reach,
      y: origin.y + Math.sin(aimAngle) * reach,
    };
  }

  public isPrimaryWeaponReady(currentTimeMs: number): boolean {
    if (this.canPrimaryFirePredicate && !this.canPrimaryFirePredicate()) {
      return false;
    }
    const first = this.equippedModules.values().next().value as
      | IWeaponModule
      | undefined;
    return first
      ? first.canFire(currentTimeMs, this.getFireRateMultiplier())
      : false;
  }

  public getShotsTriggeredCount(): number {
    return this.shotsTriggeredCount;
  }

  public update(
    player: PlayerEntity,
    input: PlayerInputSnapshot,
    currentTimeMs: number,
    deltaMs: number
  ): void {
    player.updateVisualEffects(deltaMs, currentTimeMs);

    const thermallyAllowed = this.canPrimaryFirePredicate
      ? this.canPrimaryFirePredicate()
      : true;

    if (input.isPrimaryFirePressed && thermallyAllowed) {
      const origin = player.getPosition();
      const aimAngle = player.getAimAngle();

      let barrelsFiredThisTick = 0;
      let muzzleSumX = 0;
      let muzzleSumY = 0;

      const effectiveFireRate = this.getFireRateMultiplier();
      for (const module of this.equippedModules.values()) {
        if (module.canFire(currentTimeMs, effectiveFireRate)) {
          const fireResult = module.triggerFire(
            currentTimeMs,
            origin,
            aimAngle,
            effectiveFireRate
          );
          if (fireResult.fired) {
            barrelsFiredThisTick += 1;
            muzzleSumX += fireResult.muzzlePosition.x;
            muzzleSumY += fireResult.muzzlePosition.y;
            this.shotsTriggeredCount += 1;
            player.applyVisualBarrelRecoil(
              module.mountSpec.slotId,
              module.mountSpec.recoilDistance
            );

            this.activeMuzzleFlashes.push({
              x: fireResult.muzzlePosition.x,
              y: fireResult.muzzlePosition.y,
              angle: fireResult.directionAngleRad,
              color: fireResult.projectileSpec.strokeColor,
              createdAt: currentTimeMs,
              durationMs: 110,
            });

            if (this.onWeaponFired) {
              this.onWeaponFired(fireResult);
            }
          }
        }
      }

      // Contar múltiples cañones simultáneos como UNA sola acción térmica
      if (barrelsFiredThisTick > 0 && this.onPrimaryFireActionCompleted) {
        this.onPrimaryFireActionCompleted(
          {
            x: muzzleSumX / barrelsFiredThisTick,
            y: muzzleSumY / barrelsFiredThisTick,
          },
          barrelsFiredThisTick,
          currentTimeMs
        );
      }
    }

    this.renderMuzzleFlashes(currentTimeMs);
  }

  private renderMuzzleFlashes(currentTimeMs: number): void {
    this.muzzleEffectGraphics.clear();

    this.activeMuzzleFlashes = this.activeMuzzleFlashes.filter(
      (flash) => currentTimeMs - flash.createdAt < flash.durationMs
    );

    for (const flash of this.activeMuzzleFlashes) {
      const progress = (currentTimeMs - flash.createdAt) / flash.durationMs;
      const alpha = 1 - progress;
      const radius = 6 + progress * 10;

      this.muzzleEffectGraphics.lineStyle(2, flash.color, alpha);
      this.muzzleEffectGraphics.strokeCircle(flash.x, flash.y, radius);

      const sparkEndX = flash.x + Math.cos(flash.angle) * (10 + progress * 14);
      const sparkEndY = flash.y + Math.sin(flash.angle) * (10 + progress * 14);
      this.muzzleEffectGraphics.lineStyle(2.5, 0xe0f2fe, alpha);
      this.muzzleEffectGraphics.beginPath();
      this.muzzleEffectGraphics.moveTo(flash.x, flash.y);
      this.muzzleEffectGraphics.lineTo(sparkEndX, sparkEndY);
      this.muzzleEffectGraphics.strokePath();
    }
  }

  public destroy(): void {
    this.muzzleEffectGraphics.destroy();
    this.equippedModules.clear();
  }
}
