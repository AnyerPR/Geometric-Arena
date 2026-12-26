import Phaser from 'phaser';
import {
  clamp,
  clampDeltaMs,
  computeWeaponHeatPercent,
  computeWeaponHeatStatus,
  stepWeaponCooling,
} from '../../../shared/math';
import {
  BASE_WEAPON_HEAT_CONFIG,
  resolveThermalConfigForEvolution,
} from '../config/WeaponHeatConfig';
import {
  EvolutionDefinitionSpec,
  PlayerWeaponHeatState,
  Vector2D,
  WeaponHeatConfigSpec,
} from '../types/GameTypes';

export interface WeaponHeatCallbacks {
  readonly onOverheatTriggered: (
    selfDamage: number,
    explosionPosition: Vector2D,
    currentTimeMs: number
  ) => void;
  readonly onOverheatCleared?: () => void;
  readonly onStateChanged?: () => void;
}

interface ThermalExplosionRing {
  x: number;
  y: number;
  createdAtMs: number;
  durationMs: number;
}

interface ThermalEmber {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: number;
  createdAtMs: number;
  durationMs: number;
}

interface FloatingOverheatBanner {
  textObj: Phaser.GameObjects.Text;
  startY: number;
  createdAtMs: number;
  durationMs: number;
}

/**
 * Sistema modular e independiente de calentamiento y sobrecarga térmica del cañón principal.
 * - Registra una sola acción térmica por evento de disparo (sin multiplicar calor por cañones múltiples).
 * - Actualiza enfriamiento basado estrictamente en deltaMs.
 * - Al alcanzar 100%, activa OVERHEATED, bloquea el disparo hasta llegar a 0%, genera una
 *   pequeña explosión térmica en la zona de cañones e inflige daño propio configurable (8 HP).
 * - Posee una regla independiente para el Cañón Devastador de Artillería para evitar duplicar calor.
 */
export class WeaponHeatSystem {
  private readonly scene: Phaser.Scene;
  private readonly callbacks: WeaponHeatCallbacks;
  private readonly graphics: Phaser.GameObjects.Graphics;

  private config: WeaponHeatConfigSpec = BASE_WEAPON_HEAT_CONFIG;
  private temperature: number = 0;
  private isOverheated: boolean = false;
  private overheatCount: number = 0;
  private thermalActionsRecorded: number = 0;
  private lastThermalActionBarrelCount: number = 0;
  private devastatorThermalActions: number = 0;
  private heatGenerationMultiplier: number = 1;

  private explosions: ThermalExplosionRing[] = [];
  private embers: ThermalEmber[] = [];
  private banners: FloatingOverheatBanner[] = [];

  constructor(
    scene: Phaser.Scene,
    callbacks: WeaponHeatCallbacks,
    initialConfig: WeaponHeatConfigSpec = BASE_WEAPON_HEAT_CONFIG
  ) {
    this.scene = scene;
    this.callbacks = callbacks;
    this.config = initialConfig;

    this.graphics = this.scene.add.graphics();
    this.graphics.setDepth(27);
  }

  /**
   * Ajusta la eficiencia térmica de forma equilibrada según la rama y nivel de evolución.
   */
  public applyEvolutionThermalProfile(
    evolution: EvolutionDefinitionSpec
  ): void {
    this.config = resolveThermalConfigForEvolution(
      evolution.branch,
      evolution.requiredLevel
    );
    this.temperature = clamp(
      this.temperature,
      0,
      this.config.maxTemperature
    );
    this.callbacks.onStateChanged?.();
  }

  /**
   * Aplica una configuración térmica ya resuelta por `MecaStatResolver` (enfriamiento MECA, etc.).
   */
  public applyResolvedThermalConfig(
    resolvedConfig: WeaponHeatConfigSpec
  ): void {
    this.config = { ...resolvedConfig };
    this.temperature = clamp(
      this.temperature,
      0,
      this.config.maxTemperature
    );
    this.callbacks.onStateChanged?.();
  }

  /**
   * Devuelve true únicamente si el cañón principal puede disparar (bloqueado durante OVERHEATED hasta 0%).
   * La habilidad Sobrecarga Cinética no puede anular este bloqueo.
   */
  public canFirePrimary(): boolean {
    return !this.isOverheated;
  }

  public setHeatGenerationMultiplier(multiplier: number): void {
    this.heatGenerationMultiplier = Math.max(0, Math.min(2, multiplier));
  }

  public getHeatGenerationMultiplier(): number {
    return this.heatGenerationMultiplier;
  }

  /**
   * Registra UNA única acción térmica de disparo principal, sin importar cuántos cañones dispararon en ese tick.
   */
  public registerPrimaryFireAction(
    barrelZonePosition: Vector2D,
    barrelsFiredInAction: number,
    currentTimeMs: number
  ): void {
    if (this.isOverheated) return;

    this.thermalActionsRecorded += 1;
    this.lastThermalActionBarrelCount = Math.max(1, barrelsFiredInAction);
    const effectiveHeat =
      this.config.heatPerShotAction * this.heatGenerationMultiplier;
    if (effectiveHeat > 0) {
      this.addTemperature(effectiveHeat, barrelZonePosition, currentTimeMs);
    }
  }

  /**
   * Registra UNA única acción térmica con el calor exacto ya resuelto por `MecaStatResolver`
   * (sin volver a multiplicar por `heatGenerationMultiplier`, evitando doble escalado).
   */
  public registerExactFireHeat(
    exactHeatAmount: number,
    barrelZonePosition: Vector2D,
    barrelsFiredInAction: number,
    currentTimeMs: number
  ): void {
    if (this.isOverheated) return;
    this.thermalActionsRecorded += 1;
    this.lastThermalActionBarrelCount = Math.max(1, barrelsFiredInAction);
    if (Number.isFinite(exactHeatAmount) && exactHeatAmount > 0) {
      this.addTemperature(exactHeatAmount, barrelZonePosition, currentTimeMs);
    }
  }

  /**
   * Regla térmica independiente para el Cañón Devastador de Artillería:
   * aplica una carga térmica dedicada sin duplicar el calentamiento normal ni multiplicar por cañones.
   */
  public registerDevastatorCannonAction(
    barrelZonePosition: Vector2D,
    currentTimeMs: number
  ): void {
    this.devastatorThermalActions += 1;
    if (this.isOverheated) {
      this.callbacks.onStateChanged?.();
      return;
    }

    const effectiveHeat =
      this.config.devastatorHeatCost * this.heatGenerationMultiplier;
    if (effectiveHeat > 0) {
      this.addTemperature(effectiveHeat, barrelZonePosition, currentTimeMs);
    }
  }

  /**
   * Fuerza la temperatura al 100% ejecutando exactamente el flujo real de sobrecarga térmica
   * (explosión visual, daño propio y bloqueo hasta 0%) para el panel de pruebas.
   */
  public forceOverheatForTesting(
    barrelZonePosition: Vector2D,
    currentTimeMs: number
  ): PlayerWeaponHeatState {
    if (!this.isOverheated) {
      const remaining = Math.max(
        this.config.heatPerShotAction,
        this.config.maxTemperature - this.temperature
      );
      this.addTemperature(remaining, barrelZonePosition, currentTimeMs);
    }
    return this.getState();
  }

  /**
   * Actualiza el enfriamiento por deltaMs cuando no se dispara (o durante recuperación de sobrecarga)
   * y renderiza los efectos de explosión térmica. Se pausa por completo durante menús de evolución.
   */
  public update(
    deltaMs: number,
    isPrimaryFireTriggerHeld: boolean,
    isPaused: boolean,
    isDefeated: boolean,
    currentTimeMs: number,
    playerPosition?: Vector2D,
    playerAimAngleRad?: number,
    playerHullRadius?: number
  ): void {
    if (isDefeated) {
      this.clearVisuals();
      return;
    }

    if (isPaused) {
      return;
    }

    const safeDeltaMs = clampDeltaMs(deltaMs, 100);

    // Enfriar cuando el cañón está sobrecalentado o cuando el jugador deja de disparar
    const coolingResult = stepWeaponCooling(
      this.temperature,
      this.isOverheated,
      isPrimaryFireTriggerHeld,
      this.config.coolingRatePerSecond,
      safeDeltaMs
    );
    this.temperature = coolingResult.nextTemperature;

    // Desbloquear automáticamente el disparo únicamente al llegar exactamente a 0%
    if (coolingResult.overheatCleared) {
      this.isOverheated = false;
      this.callbacks.onOverheatCleared?.();
      this.callbacks.onStateChanged?.();
    }

    this.renderThermalEffects(
      currentTimeMs,
      safeDeltaMs,
      playerPosition,
      playerAimAngleRad,
      playerHullRadius
    );
  }

  public getConfig(): WeaponHeatConfigSpec {
    return this.config;
  }

  public getState(): PlayerWeaponHeatState {
    const clampedTemp = clamp(
      this.temperature,
      0,
      this.config.maxTemperature
    );
    const percent = computeWeaponHeatPercent(
      clampedTemp,
      this.config.maxTemperature
    );
    const status = computeWeaponHeatStatus(
      clampedTemp,
      this.isOverheated,
      this.config
    );

    return {
      temperature: Number(clampedTemp.toFixed(1)),
      maxTemperature: this.config.maxTemperature,
      temperaturePercent: percent,
      status,
      isOverheated: this.isOverheated,
      canFirePrimary: !this.isOverheated,
      profileLabel: this.config.profileLabel,
      heatPerShotAction: this.config.heatPerShotAction,
      coolingRatePerSecond: this.config.coolingRatePerSecond,
      overheatSelfDamage: this.config.overheatSelfDamage,
      criticalThreshold: this.config.criticalThreshold,
      overheatCount: this.overheatCount,
      thermalActionsRecorded: this.thermalActionsRecorded,
      lastThermalActionBarrelCount: this.lastThermalActionBarrelCount,
      devastatorThermalActions: this.devastatorThermalActions,
    };
  }

  private addTemperature(
    amount: number,
    barrelZonePosition: Vector2D,
    currentTimeMs: number
  ): void {
    if (amount <= 0) return;

    this.temperature = clamp(
      this.temperature + amount,
      0,
      this.config.maxTemperature
    );

    if (this.temperature >= this.config.maxTemperature && !this.isOverheated) {
      this.triggerOverheat(barrelZonePosition, currentTimeMs);
    } else {
      this.callbacks.onStateChanged?.();
    }
  }

  private triggerOverheat(
    barrelZonePosition: Vector2D,
    currentTimeMs: number
  ): void {
    this.temperature = this.config.maxTemperature;
    this.isOverheated = true;
    this.overheatCount += 1;

    this.spawnThermalExplosionVisual(barrelZonePosition, currentTimeMs);
    this.callbacks.onOverheatTriggered(
      this.config.overheatSelfDamage,
      barrelZonePosition,
      currentTimeMs
    );
    this.callbacks.onStateChanged?.();
  }

  private spawnThermalExplosionVisual(
    position: Vector2D,
    currentTimeMs: number
  ): void {
    this.explosions.push({
      x: position.x,
      y: position.y,
      createdAtMs: currentTimeMs,
      durationMs: 360,
    });

    const emberCount = 12;
    for (let i = 0; i < emberCount; i++) {
      const angle = (i * Math.PI * 2) / emberCount + (Math.random() - 0.5) * 0.35;
      const speed = 95 + Math.random() * 145;
      this.embers.push({
        x: position.x,
        y: position.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 2.5 + Math.random() * 2.5,
        color: i % 2 === 0 ? 0xf97316 : 0xef4444,
        createdAtMs: currentTimeMs,
        durationMs: 340,
      });
    }

    const bannerText = this.scene.add.text(
      position.x,
      position.y - 34,
      'CAÑÓN SOBRECARGADO',
      {
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#fb7185',
        stroke: '#020617',
        strokeThickness: 4,
      }
    );
    bannerText.setOrigin(0.5, 0.5);
    bannerText.setDepth(35);

    this.banners.push({
      textObj: bannerText,
      startY: position.y - 34,
      createdAtMs: currentTimeMs,
      durationMs: 950,
    });
  }

  private renderThermalEffects(
    currentTimeMs: number,
    deltaMs: number,
    playerPosition?: Vector2D,
    playerAimAngleRad?: number,
    playerHullRadius?: number
  ): void {
    this.graphics.clear();

    // Medidor térmico compacto junto al cañón en el mundo (desaparece por completo en 0%)
    const clampedTemp = clamp(
      this.temperature,
      0,
      this.config.maxTemperature
    );
    const heatRatio =
      this.config.maxTemperature > 0
        ? clampedTemp / this.config.maxTemperature
        : 0;

    if (
      heatRatio > 0.005 &&
      playerPosition !== undefined &&
      playerAimAngleRad !== undefined
    ) {
      const hullR = playerHullRadius ?? 24;
      const forwardOffset = hullR * 0.45;
      const sideOffset = hullR + 13;
      const perpAngle = playerAimAngleRad + Math.PI / 2;

      const gaugeCenterX =
        playerPosition.x +
        Math.cos(playerAimAngleRad) * forwardOffset +
        Math.cos(perpAngle) * sideOffset;
      const gaugeCenterY =
        playerPosition.y +
        Math.sin(playerAimAngleRad) * forwardOffset +
        Math.sin(perpAngle) * sideOffset;

      const gaugeLength = 26;
      const halfLen = gaugeLength / 2;
      const dirX = Math.cos(playerAimAngleRad);
      const dirY = Math.sin(playerAimAngleRad);

      const startX = gaugeCenterX - dirX * halfLen;
      const startY = gaugeCenterY - dirY * halfLen;
      const endX = gaugeCenterX + dirX * halfLen;
      const endY = gaugeCenterY + dirY * halfLen;

      // Sombra / marco oscuro del medidor junto al cañón
      this.graphics.lineStyle(6.5, 0x020617, 0.9);
      this.graphics.beginPath();
      this.graphics.moveTo(startX, startY);
      this.graphics.lineTo(endX, endY);
      this.graphics.strokePath();

      // Pista interior gris oscura
      this.graphics.lineStyle(3.5, 0x1e293b, 0.9);
      this.graphics.beginPath();
      this.graphics.moveTo(startX, startY);
      this.graphics.lineTo(endX, endY);
      this.graphics.strokePath();

      // Color progresivo según temperatura (azul -> ámbar -> naranja -> rojo sobrecarga)
      let fillColor = 0x38bdf8;
      if (this.isOverheated) {
        const pulse = Math.sin(currentTimeMs * 0.025) > 0;
        fillColor = pulse ? 0xf43f5e : 0xfef08a;
      } else if (clampedTemp >= this.config.criticalThreshold) {
        fillColor = 0xf97316;
      } else if (clampedTemp >= this.config.warmThreshold) {
        fillColor = 0xfbbf24;
      }

      const fillEndX = startX + dirX * (gaugeLength * heatRatio);
      const fillEndY = startY + dirY * (gaugeLength * heatRatio);

      this.graphics.lineStyle(3.5, fillColor, 0.98);
      this.graphics.beginPath();
      this.graphics.moveTo(startX, startY);
      this.graphics.lineTo(fillEndX, fillEndY);
      this.graphics.strokePath();

      // Punto luminoso en el extremo del nivel térmico actual
      this.graphics.fillStyle(0xffffff, 0.92);
      this.graphics.fillCircle(fillEndX, fillEndY, 2.1);

      if (this.isOverheated) {
        this.graphics.lineStyle(1.6, 0xf43f5e, 0.85);
        this.graphics.strokeCircle(gaugeCenterX, gaugeCenterY, 16);
      }
    }

    this.explosions = this.explosions.filter(
      (exp) => currentTimeMs - exp.createdAtMs < exp.durationMs
    );

    for (const exp of this.explosions) {
      const progress = clamp(
        (currentTimeMs - exp.createdAtMs) / exp.durationMs,
        0,
        1
      );
      const easeOut = 1 - Math.pow(1 - progress, 3);
      const alpha = (1 - progress) * 0.95;
      const radius = 12 + easeOut * 44;

      this.graphics.fillStyle(0xef4444, alpha * 0.35);
      this.graphics.fillCircle(exp.x, exp.y, radius);

      if (progress < 0.4) {
        this.graphics.fillStyle(0xfef08a, (1 - progress / 0.4) * 0.85);
        this.graphics.fillCircle(exp.x, exp.y, Math.max(6, 20 * (1 - progress)));
      }

      this.graphics.lineStyle(3, 0xf97316, alpha);
      this.graphics.strokeCircle(exp.x, exp.y, radius);

      // Anillo hexagonal térmico interno
      const hexPts: Phaser.Math.Vector2[] = [];
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3 + progress * 0.5;
        hexPts.push(
          new Phaser.Math.Vector2(
            exp.x + Math.cos(a) * (radius * 0.68),
            exp.y + Math.sin(a) * (radius * 0.68)
          )
        );
      }
      this.graphics.lineStyle(2, 0xfecaca, alpha * 0.9);
      this.graphics.strokePoints(hexPts, true);
    }

    const dtSec = deltaMs / 1000;
    const remainingEmbers: ThermalEmber[] = [];
    for (const ember of this.embers) {
      const elapsed = currentTimeMs - ember.createdAtMs;
      if (elapsed >= ember.durationMs) continue;

      ember.x += ember.vx * dtSec;
      ember.y += ember.vy * dtSec;
      ember.vx *= 0.93;
      ember.vy *= 0.93;

      const progress = clamp(elapsed / ember.durationMs, 0, 1);
      const alpha = (1 - progress) * 0.92;

      this.graphics.fillStyle(ember.color, alpha);
      this.graphics.fillCircle(
        ember.x,
        ember.y,
        Math.max(1.2, ember.radius * (1 - progress * 0.5))
      );
      remainingEmbers.push(ember);
    }
    this.embers = remainingEmbers;

    const remainingBanners: FloatingOverheatBanner[] = [];
    for (const banner of this.banners) {
      const elapsed = currentTimeMs - banner.createdAtMs;
      if (elapsed >= banner.durationMs) {
        banner.textObj.destroy();
        continue;
      }
      const progress = clamp(elapsed / banner.durationMs, 0, 1);
      banner.textObj.setY(banner.startY - progress * 28);
      banner.textObj.setAlpha(1 - Math.pow(progress, 1.7));
      remainingBanners.push(banner);
    }
    this.banners = remainingBanners;
  }

  private clearVisuals(): void {
    this.explosions = [];
    this.embers = [];
    for (const banner of this.banners) {
      banner.textObj.destroy();
    }
    this.banners = [];
    this.graphics.clear();
  }

  public destroy(): void {
    this.clearVisuals();
    this.graphics.destroy();
  }
}
