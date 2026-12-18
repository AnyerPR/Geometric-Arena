import Phaser from 'phaser';
import {
  EvolutionDefinitionSpec,
  GeometricHullSpec,
  PlayerTransformState,
  Vector2D,
  WeaponMountSpec,
} from '../types/GameTypes';
import {
  getShipDamageOverlayTextureKey,
  playEvolutionBuffUpVfx,
} from '../config/SpaceVfxAndMeteorAssets';

/**
 * PlayerEntity encapsula la representación visual y el contenedor físico del jugador.
 * Soporta actualización en tiempo real de su geometría, tamaño, capas de blindaje,
 * colores y configuración de cañones al evolucionar sin crear entidades duplicadas.
 */
export class PlayerEntity {
  public readonly id: string;
  private readonly scene: Phaser.Scene;
  private readonly rootContainer: Phaser.GameObjects.Container;
  private readonly evolutionPulseGraphics: Phaser.GameObjects.Graphics;
  private readonly turretContainer: Phaser.GameObjects.Container;
  private readonly hullContainer: Phaser.GameObjects.Container;
  private readonly hullGraphics: Phaser.GameObjects.Graphics;
  private hullDamageOverlay: Phaser.GameObjects.Image | null = null;
  private lastDamageOverlayKey: string | null = null;
  private lastHpRatio: number = 1;
  private readonly barrelGraphicsMap: Map<string, Phaser.GameObjects.Graphics>;
  private readonly barrelRecoilOffsetMap: Map<string, number>;

  private hullSpec: GeometricHullSpec;
  private mounts: readonly WeaponMountSpec[];
  private hullRotationRad: number = 0;
  private aimAngleRad: number = 0;

  private lastDamageFlashTimestampMs: number = -Infinity;
  private readonly damageFlashDurationMs: number = 175;
  private isCurrentlyFlashingDamage: boolean = false;
  private isDefeatedVisual: boolean = false;

  private evolutionPulseStartMs: number = -Infinity;
  private readonly evolutionPulseDurationMs: number = 420;
  private evolutionPulseColor: number = 0x38bdf8;

  constructor(
    scene: Phaser.Scene,
    id: string,
    spawnPosition: Vector2D,
    hullSpec: GeometricHullSpec,
    mounts: readonly WeaponMountSpec[]
  ) {
    this.scene = scene;
    this.id = id;
    this.hullSpec = { ...hullSpec };
    this.mounts = [...mounts];
    this.barrelGraphicsMap = new Map();
    this.barrelRecoilOffsetMap = new Map();

    // Contenedor raíz con cuerpo físico Arcade
    this.rootContainer = this.scene.add.container(
      spawnPosition.x,
      spawnPosition.y
    );
    this.rootContainer.setDepth(20);

    // Gráfico de onda de transformación al evolucionar
    this.evolutionPulseGraphics = this.scene.add.graphics();

    // Sub-contenedor para los cañones/armas (gira con el apuntado del ratón)
    this.turretContainer = this.scene.add.container(0, 0);

    // Sub-contenedor para el chasis geométrico (gira suavemente hacia la dirección de movimiento)
    this.hullContainer = this.scene.add.container(0, 0);
    this.hullGraphics = this.scene.add.graphics();
    this.hullContainer.add(this.hullGraphics);

    this.rootContainer.add([
      this.evolutionPulseGraphics,
      this.turretContainer,
      this.hullContainer,
    ]);

    // Habilitar cuerpo físico circular en el contenedor raíz
    this.scene.physics.world.enable(this.rootContainer);
    const body = this.getPhysicsBody();
    body.setCircle(
      this.hullSpec.radius,
      -this.hullSpec.radius,
      -this.hullSpec.radius
    );
    body.setCollideWorldBounds(true);

    this.rebuildMounts(this.mounts);
    this.renderHull(this.hullSpec, false, false);
  }

  public getPhysicsBody(): Phaser.Physics.Arcade.Body {
    return this.rootContainer.body as Phaser.Physics.Arcade.Body;
  }

  public getContainer(): Phaser.GameObjects.Container {
    return this.rootContainer;
  }

  public getPosition(): Vector2D {
    return {
      x: this.rootContainer.x,
      y: this.rootContainer.y,
    };
  }

  public setPosition(x: number, y: number): void {
    this.rootContainer.setPosition(x, y);
  }

  public getVelocity(): Vector2D {
    const body = this.getPhysicsBody();
    return {
      x: body.velocity.x,
      y: body.velocity.y,
    };
  }

  public setHullRotation(angleRad: number): void {
    this.hullRotationRad = angleRad;
    this.hullContainer.setRotation(angleRad);
  }

  public getHullRotation(): number {
    return this.hullRotationRad;
  }

  public setAimAngle(angleRad: number): void {
    this.aimAngleRad = angleRad;
    this.turretContainer.setRotation(angleRad);
  }

  public getAimAngle(): number {
    return this.aimAngleRad;
  }

  public getHullRadius(): number {
    return this.hullSpec.radius;
  }

  public getHullSpec(): GeometricHullSpec {
    return { ...this.hullSpec };
  }

  public getMountCount(): number {
    return this.mounts.length;
  }

  /**
   * Aplica inmediatamente todos los cambios visuales y físicos de una evolución
   * sobre el PlayerEntity existente (geometría, tamaño, blindaje, colores y cañones).
   */
  public applyEvolutionVisuals(
    evolution: EvolutionDefinitionSpec,
    currentTimeMs: number
  ): void {
    this.updateHullSpec(evolution.hull);
    this.rebuildMounts(evolution.weaponLoadout.mounts);

    // Efecto visual de transformación sobre el mismo tanque
    this.evolutionPulseStartMs = currentTimeMs;
    this.evolutionPulseColor = evolution.hull.strokeColor;
    this.hullContainer.setScale(1.18);
    this.renderEvolutionPulse(currentTimeMs);

    // Animación pixel-art buff_up sobre el tanque en cada evolución
    playEvolutionBuffUpVfx(
      this.scene,
      this.rootContainer.x,
      this.rootContainer.y,
      {
        scale: Phaser.Math.Clamp(evolution.hull.radius / 21, 1.05, 1.75),
        followContainer: this.rootContainer,
      }
    );
  }

  /**
   * Actualiza la capa progresiva de grietas del casco (playerShip1/2/3_damage1/2/3)
   * según el porcentaje actual de salud del tanque.
   */
  public setHullDamageRatio(hpRatio: number): void {
    this.lastHpRatio = hpRatio;
    this.refreshHullDamageOverlay();
  }

  private resolveDamageShipGroup(): 1 | 2 | 3 {
    const style = this.hullSpec.visualStyle ?? 'STANDARD';
    if (style.startsWith('ARTILLERY_')) return 2;
    if (style.startsWith('DEFENSE_')) return 3;
    return 1;
  }

  private refreshHullDamageOverlay(): void {
    if (this.isDefeatedVisual) {
      if (this.hullDamageOverlay) {
        this.hullDamageOverlay.setVisible(false);
      }
      this.lastDamageOverlayKey = null;
      return;
    }

    const textureKey = getShipDamageOverlayTextureKey(
      this.resolveDamageShipGroup(),
      this.lastHpRatio
    );
    if (!textureKey || !this.scene.textures.exists(textureKey)) {
      if (this.hullDamageOverlay) {
        this.hullDamageOverlay.setVisible(false);
      }
      this.lastDamageOverlayKey = null;
      return;
    }

    if (!this.hullDamageOverlay) {
      this.hullDamageOverlay = this.scene.add.image(0, 0, textureKey);
      this.hullDamageOverlay.setOrigin(0.5, 0.5);
      this.hullDamageOverlay.setRotation(Math.PI / 2);
      this.hullDamageOverlay.setAlpha(0.86);
      this.hullContainer.add(this.hullDamageOverlay);
    } else if (this.lastDamageOverlayKey !== textureKey) {
      this.hullDamageOverlay.setTexture(textureKey);
    }

    this.lastDamageOverlayKey = textureKey;
    const targetSpan = this.hullSpec.radius * 1.9;
    const scale = targetSpan / Math.max(this.hullDamageOverlay.width, 76);
    this.hullDamageOverlay.setScale(scale);
    this.hullDamageOverlay.setVisible(true);
  }

  /**
   * Activa el efecto visual de impacto en el tanque al recibir daño por contacto.
   */
  public triggerDamageImpactVisual(currentTimeMs: number): void {
    this.lastDamageFlashTimestampMs = currentTimeMs;
    this.isCurrentlyFlashingDamage = true;
    this.hullContainer.setScale(1.16);
    this.renderHull(this.hullSpec, true, this.isDefeatedVisual);
  }

  /**
   * Actualiza la apariencia del tanque cuando entra en estado de derrota (0 HP).
   */
  public setDefeatedVisualState(defeated: boolean): void {
    if (this.isDefeatedVisual === defeated) return;
    this.isDefeatedVisual = defeated;
    this.hullContainer.setScale(1);
    this.turretContainer.setAlpha(defeated ? 0.35 : 1);
    this.renderHull(this.hullSpec, false, defeated);
    this.refreshHullDamageOverlay();
  }

  /**
   * Actualiza dinámicamente la geometría del chasis y el radio de colisión Arcade.
   */
  public updateHullSpec(newSpec: GeometricHullSpec): void {
    this.hullSpec = { ...newSpec };
    const body = this.getPhysicsBody();
    body.setCircle(newSpec.radius, -newSpec.radius, -newSpec.radius);
    this.renderHull(
      this.hullSpec,
      this.isCurrentlyFlashingDamage,
      this.isDefeatedVisual
    );
    this.refreshHullDamageOverlay();
  }

  /**
   * Reconstruye los puntos de anclaje de cañones destruyendo limpiamente los gráficos previos.
   */
  public rebuildMounts(mounts: readonly WeaponMountSpec[]): void {
    this.mounts = [...mounts];
    this.turretContainer.removeAll(true);
    this.barrelGraphicsMap.clear();
    this.barrelRecoilOffsetMap.clear();

    for (const mount of this.mounts) {
      const barrelGfx = this.scene.add.graphics();
      this.barrelGraphicsMap.set(mount.slotId, barrelGfx);
      this.barrelRecoilOffsetMap.set(mount.slotId, 0);
      this.turretContainer.add(barrelGfx);
      this.drawBarrelMount(mount, 0);
    }
  }

  /**
   * Aplica un desplazamiento visual de retroceso al cañón indicado y lo recupera suavemente.
   */
  public applyVisualBarrelRecoil(slotId: string, recoilPx: number): void {
    this.barrelRecoilOffsetMap.set(slotId, recoilPx);
    const mount = this.mounts.find((m) => m.slotId === slotId);
    if (mount) {
      this.drawBarrelMount(mount, recoilPx);
    }
  }

  /**
   * Interpola la recuperación del retroceso de cañones, el destello de daño y el pulso de evolución.
   */
  public updateVisualEffects(deltaMs: number, currentTimeMs?: number): void {
    const recoverySpeed = 0.025 * deltaMs;
    for (const mount of this.mounts) {
      const currentRecoil = this.barrelRecoilOffsetMap.get(mount.slotId) ?? 0;
      if (currentRecoil > 0.05) {
        const nextRecoil = Phaser.Math.Linear(
          currentRecoil,
          0,
          Math.min(1, recoverySpeed)
        );
        this.barrelRecoilOffsetMap.set(mount.slotId, nextRecoil);
        this.drawBarrelMount(mount, nextRecoil);
      } else if (currentRecoil !== 0) {
        this.barrelRecoilOffsetMap.set(mount.slotId, 0);
        this.drawBarrelMount(mount, 0);
      }
    }

    // Recuperar escala elástica del chasis tras impacto de daño o evolución
    if (this.hullContainer.scaleX > 1.005) {
      const nextScale = Phaser.Math.Linear(
        this.hullContainer.scaleX,
        1,
        Math.min(1, deltaMs * 0.02)
      );
      this.hullContainer.setScale(nextScale);
    } else if (this.hullContainer.scaleX !== 1) {
      this.hullContainer.setScale(1);
    }

    // Verificar finalización del destello de daño
    if (currentTimeMs !== undefined && this.isCurrentlyFlashingDamage) {
      const shouldFlash =
        currentTimeMs - this.lastDamageFlashTimestampMs <
        this.damageFlashDurationMs;
      if (!shouldFlash) {
        this.isCurrentlyFlashingDamage = false;
        this.renderHull(this.hullSpec, false, this.isDefeatedVisual);
      }
    }

    if (currentTimeMs !== undefined) {
      this.renderEvolutionPulse(currentTimeMs);
    }
  }

  public getTransformStateSnapshot(): PlayerTransformState {
    return {
      id: this.id,
      position: this.getPosition(),
      velocity: this.getVelocity(),
      hullRotation: this.hullRotationRad,
      aimAngle: this.aimAngleRad,
    };
  }

  private renderEvolutionPulse(currentTimeMs: number): void {
    this.evolutionPulseGraphics.clear();
    const elapsed = currentTimeMs - this.evolutionPulseStartMs;
    if (elapsed < 0 || elapsed >= this.evolutionPulseDurationMs) {
      return;
    }

    const progress = Phaser.Math.Clamp(
      elapsed / this.evolutionPulseDurationMs,
      0,
      1
    );
    const alpha = (1 - progress) * 0.85;
    const pulseRadius = this.hullSpec.radius + 6 + progress * 34;

    this.evolutionPulseGraphics.lineStyle(3, this.evolutionPulseColor, alpha);
    this.evolutionPulseGraphics.strokeCircle(0, 0, pulseRadius);

    this.evolutionPulseGraphics.lineStyle(1.5, 0xffffff, alpha * 0.7);
    this.evolutionPulseGraphics.strokeCircle(0, 0, pulseRadius * 0.78);
  }

  private drawBarrelMount(mount: WeaponMountSpec, recoilOffset: number): void {
    const gfx = this.barrelGraphicsMap.get(mount.slotId);
    if (!gfx) return;

    gfx.clear();
    gfx.setRotation(mount.angleOffsetRad);

    const startX = mount.offsetX - recoilOffset;
    const startY = mount.offsetY - mount.width / 2;

    const fillColor = this.hullSpec.barrelFillColor ?? 0x1e293b;
    const strokeColor =
      this.hullSpec.barrelStrokeColor ?? this.hullSpec.strokeColor;
    const muzzleColor = this.hullSpec.barrelMuzzleColor ?? 0x7dd3fc;
    const visualStyle = this.hullSpec.visualStyle ?? 'STANDARD';

    // Cuerpo principal del cañón
    gfx.fillStyle(fillColor, 1);
    gfx.lineStyle(2, strokeColor, 0.95);
    gfx.fillRect(startX, startY, mount.length, mount.width);
    gfx.strokeRect(startX, startY, mount.length, mount.width);

    // Detalles específicos de cañón según la rama evolucionada
    if (visualStyle.startsWith('ARTILLERY_')) {
      // Collar reforzado en la recámara + rieles longitudinales de artillería
      const collarLength = Math.min(14, mount.length * 0.32);
      gfx.fillStyle(this.hullSpec.primaryColor, 1);
      gfx.lineStyle(1.8, strokeColor, 1);
      gfx.fillRect(startX, startY - 2, collarLength, mount.width + 4);
      gfx.strokeRect(startX, startY - 2, collarLength, mount.width + 4);

      // Riel energético central a lo largo del cañón
      gfx.lineStyle(2, muzzleColor, 0.75);
      gfx.beginPath();
      gfx.moveTo(startX + collarLength + 2, mount.offsetY);
      gfx.lineTo(startX + mount.length - 5, mount.offsetY);
      gfx.strokePath();
    } else if (visualStyle.startsWith('DEFENSE_')) {
      // Manguito blindado alrededor del cañón
      const sleeveStart = startX + mount.length * 0.18;
      const sleeveLen = mount.length * 0.42;
      gfx.fillStyle(this.hullSpec.primaryColor, 0.95);
      gfx.lineStyle(2, strokeColor, 0.95);
      gfx.fillRect(sleeveStart, startY - 1.5, sleeveLen, mount.width + 3);
      gfx.strokeRect(sleeveStart, startY - 1.5, sleeveLen, mount.width + 3);
    } else if (visualStyle.startsWith('ASSAULT_')) {
      // Canal acelerador fino en el cañón de asalto
      gfx.lineStyle(1.5, muzzleColor, 0.65);
      gfx.beginPath();
      gfx.moveTo(startX + 4, mount.offsetY);
      gfx.lineTo(startX + mount.length - 4, mount.offsetY);
      gfx.strokePath();
    }

    // Boca energética del cañón
    const muzzleWidth = mount.width >= 20 ? 6 : 4;
    gfx.fillStyle(muzzleColor, 0.95);
    gfx.fillRect(
      startX + mount.length - muzzleWidth,
      startY + 2,
      muzzleWidth,
      Math.max(2, mount.width - 4)
    );
  }

  private renderHull(
    spec: GeometricHullSpec,
    isDamageFlashing: boolean,
    isDefeated: boolean
  ): void {
    this.hullGraphics.clear();

    const sides =
      spec.shape === 'HEXAGON'
        ? 6
        : spec.shape === 'OCTAGON'
          ? 8
          : spec.shape === 'DIAMOND'
            ? 4
            : 0;

    const armorLayers = spec.armorLayers ?? 0;
    const visualStyle = spec.visualStyle ?? 'STANDARD';

    const activePrimaryColor = isDefeated
      ? 0x1e293b
      : isDamageFlashing
        ? 0x881337
        : spec.primaryColor;
    const activeStrokeColor = isDefeated
      ? 0x64748b
      : isDamageFlashing
        ? 0xf43f5e
        : spec.strokeColor;
    const activeCoreColor = isDefeated
      ? 0x475569
      : isDamageFlashing
        ? 0xffe4e6
        : spec.coreColor;

    // 1. Capas de blindaje exterior para evoluciones con armorLayers > 0 (especialmente rama Defensa)
    if (armorLayers > 0) {
      this.renderArmorLayers(
        spec,
        sides,
        armorLayers,
        activePrimaryColor,
        activeStrokeColor,
        isDefeated
      );
    }

    // 2. Aletas o estabilizadores exteriores según rama
    this.renderBranchSilhouetteAttachments(
      spec,
      visualStyle,
      activePrimaryColor,
      activeStrokeColor,
      activeCoreColor,
      isDefeated
    );

    // 3. Halo sutil exterior
    this.hullGraphics.lineStyle(
      spec.strokeWidth + (isDamageFlashing ? 6 : 4),
      activeStrokeColor,
      isDamageFlashing ? 0.55 : isDefeated ? 0.1 : 0.2
    );
    this.strokeHullShape(spec, sides, spec.radius + 2);

    // 4. Chasis principal
    this.hullGraphics.fillStyle(activePrimaryColor, isDefeated ? 0.75 : 1);
    this.hullGraphics.lineStyle(spec.strokeWidth, activeStrokeColor, 1);
    this.fillAndStrokeHullShape(spec, sides, spec.radius);

    // 5. Núcleo geométrico interno (más elaborado en niveles altos)
    const coreRadius = spec.radius * 0.44;
    this.hullGraphics.fillStyle(
      activeCoreColor,
      isDamageFlashing ? 0.75 : isDefeated ? 0.15 : 0.28
    );
    this.hullGraphics.lineStyle(
      1.6,
      isDamageFlashing ? 0xffffff : isDefeated ? 0x64748b : activeStrokeColor,
      0.92
    );
    this.fillAndStrokeHullShape(spec, sides, coreRadius);

    // Segundo anillo de núcleo en evoluciones avanzadas (Nv. 15 y 20)
    if (
      visualStyle === 'ASSAULT_HYPERION' ||
      visualStyle === 'ARTILLERY_OBELISK' ||
      visualStyle === 'ARTILLERY_NOVA' ||
      visualStyle === 'DEFENSE_CITADEL' ||
      visualStyle === 'DEFENSE_MONOLITH'
    ) {
      this.hullGraphics.lineStyle(1.4, activeCoreColor, 0.85);
      this.hullGraphics.strokeCircle(0, 0, spec.radius * 0.68);
    }

    // 6. Indicador frontal de orientación del chasis
    if (!isDefeated) {
      this.hullGraphics.fillStyle(
        isDamageFlashing ? 0xffffff : activeStrokeColor,
        0.95
      );
      this.hullGraphics.fillCircle(spec.radius * 0.62, 0, 2.8);
    }
  }

  private renderArmorLayers(
    spec: GeometricHullSpec,
    sides: number,
    armorLayers: number,
    fillColor: number,
    strokeColor: number,
    isDefeated: boolean
  ): void {
    const r = spec.radius;
    const plateSides = sides > 0 ? sides : 8;
    const isDefense = (spec.visualStyle ?? '').startsWith('DEFENSE_');

    // Capa 1+: placas geométricas exteriores biseladas
    const outerArmorRadius = r + (isDefense ? 6 : 4);
    this.hullGraphics.lineStyle(
      isDefense ? 3.2 : 2,
      strokeColor,
      isDefeated ? 0.25 : 0.75
    );
    const outerArmorPts = this.createPolygonPoints(
      plateSides,
      outerArmorRadius,
      Math.PI / plateSides
    );
    this.hullGraphics.strokePoints(outerArmorPts, true);

    // Capa 2+: placas blindadas segmentadas en los vértices
    if (armorLayers >= 2) {
      const shieldSegmentCount = isDefense ? 4 : 2;
      this.hullGraphics.fillStyle(fillColor, isDefeated ? 0.45 : 0.92);
      this.hullGraphics.lineStyle(2, strokeColor, isDefeated ? 0.35 : 0.95);
      for (let i = 0; i < shieldSegmentCount; i++) {
        const angle = (i * 2 * Math.PI) / shieldSegmentCount + Math.PI / 4;
        const cx = Math.cos(angle) * (r + 3);
        const cy = Math.sin(angle) * (r + 3);
        this.hullGraphics.fillCircle(cx, cy, isDefense ? 6.5 : 4.5);
        this.hullGraphics.strokeCircle(cx, cy, isDefense ? 6.5 : 4.5);
      }
    }

    // Capa 3+: refuerzo perimetral pesado (Ciudadela / Monolito)
    if (armorLayers >= 3) {
      this.hullGraphics.lineStyle(2.4, strokeColor, isDefeated ? 0.2 : 0.55);
      const citadelPts = this.createPolygonPoints(plateSides, r + 10.5, 0);
      this.hullGraphics.strokePoints(citadelPts, true);
    }

    // Capa 4: anillo de cúpula defensiva exterior (Monolito Titán Mk.V)
    if (armorLayers >= 4) {
      this.hullGraphics.lineStyle(2, 0xd1fae5, isDefeated ? 0.2 : 0.65);
      this.hullGraphics.strokeCircle(0, 0, r + 14.5);
    }
  }

  private renderBranchSilhouetteAttachments(
    spec: GeometricHullSpec,
    visualStyle: NonNullable<GeometricHullSpec['visualStyle']>,
    fillColor: number,
    strokeColor: number,
    coreColor: number,
    isDefeated: boolean
  ): void {
    const r = spec.radius;
    const alpha = isDefeated ? 0.35 : 0.95;

    if (visualStyle.startsWith('ASSAULT_')) {
      // Aletas aerodinámicas barridas hacia atrás para la rama Asalto
      const finReach =
        visualStyle === 'ASSAULT_HYPERION'
          ? 14
          : visualStyle === 'ASSAULT_TEMPEST'
            ? 11
            : 8;

      this.hullGraphics.fillStyle(fillColor, alpha);
      this.hullGraphics.lineStyle(2, strokeColor, alpha);

      const topFin = [
        new Phaser.Math.Vector2(r * 0.2, -r * 0.65),
        new Phaser.Math.Vector2(-r * 0.85, -r - finReach),
        new Phaser.Math.Vector2(-r * 1.05, -r * 0.42),
      ];
      const bottomFin = [
        new Phaser.Math.Vector2(r * 0.2, r * 0.65),
        new Phaser.Math.Vector2(-r * 0.85, r + finReach),
        new Phaser.Math.Vector2(-r * 1.05, r * 0.42),
      ];

      this.hullGraphics.fillPoints(topFin, true);
      this.hullGraphics.strokePoints(topFin, true);
      this.hullGraphics.fillPoints(bottomFin, true);
      this.hullGraphics.strokePoints(bottomFin, true);

      // Doble salida propulsora trasera en Vórtice / Tempestad / Hiperión
      if (visualStyle !== 'ASSAULT_STRIKER') {
        this.hullGraphics.fillStyle(coreColor, isDefeated ? 0.2 : 0.85);
        this.hullGraphics.fillRect(-r - 5, -9, 5, 5);
        this.hullGraphics.fillRect(-r - 5, 4, 5, 5);
      }
      return;
    }

    if (visualStyle.startsWith('ARTILLERY_')) {
      // Contrapeso trasero y estabilizadores balísticos para la rama Artillería
      const stabilizerLength =
        visualStyle === 'ARTILLERY_NOVA'
          ? 13
          : visualStyle === 'ARTILLERY_OBELISK'
            ? 11
            : 8;

      this.hullGraphics.fillStyle(fillColor, alpha);
      this.hullGraphics.lineStyle(2, strokeColor, alpha);

      // Bloque estabilizador trasero
      this.hullGraphics.fillRect(
        -r - stabilizerLength * 0.7,
        -r * 0.48,
        stabilizerLength,
        r * 0.96
      );
      this.hullGraphics.strokeRect(
        -r - stabilizerLength * 0.7,
        -r * 0.48,
        stabilizerLength,
        r * 0.96
      );

      // Rieles condensadores laterales en Asedio / Obelisco / Nova
      if (visualStyle !== 'ARTILLERY_RAIL') {
        this.hullGraphics.lineStyle(2.5, coreColor, alpha);
        this.hullGraphics.beginPath();
        this.hullGraphics.moveTo(-r * 0.6, -r - 4);
        this.hullGraphics.lineTo(r * 0.55, -r - 4);
        this.hullGraphics.moveTo(-r * 0.6, r + 4);
        this.hullGraphics.lineTo(r * 0.55, r + 4);
        this.hullGraphics.strokePath();
      }
    }
  }

  private fillAndStrokeHullShape(
    spec: GeometricHullSpec,
    sides: number,
    radius: number
  ): void {
    if (spec.shape === 'DIAMOND') {
      // Silueta de interceptor romboidal alargada hacia el frente (+X)
      const diamondPts = [
        new Phaser.Math.Vector2(radius * 1.28, 0),
        new Phaser.Math.Vector2(-radius * 0.12, radius * 0.92),
        new Phaser.Math.Vector2(-radius * 1.04, 0),
        new Phaser.Math.Vector2(-radius * 0.12, -radius * 0.92),
      ];
      this.hullGraphics.fillPoints(diamondPts, true);
      this.hullGraphics.strokePoints(diamondPts, true);
      return;
    }

    if (sides > 0) {
      const points = this.createPolygonPoints(sides, radius);
      this.hullGraphics.fillPoints(points, true);
      this.hullGraphics.strokePoints(points, true);
    } else {
      this.hullGraphics.fillCircle(0, 0, radius);
      this.hullGraphics.strokeCircle(0, 0, radius);
    }
  }

  private strokeHullShape(
    spec: GeometricHullSpec,
    sides: number,
    radius: number
  ): void {
    if (spec.shape === 'DIAMOND') {
      const diamondPts = [
        new Phaser.Math.Vector2(radius * 1.28, 0),
        new Phaser.Math.Vector2(-radius * 0.12, radius * 0.92),
        new Phaser.Math.Vector2(-radius * 1.04, 0),
        new Phaser.Math.Vector2(-radius * 0.12, -radius * 0.92),
      ];
      this.hullGraphics.strokePoints(diamondPts, true);
      return;
    }

    if (sides > 0) {
      const points = this.createPolygonPoints(sides, radius);
      this.hullGraphics.strokePoints(points, true);
    } else {
      this.hullGraphics.strokeCircle(0, 0, radius);
    }
  }

  private createPolygonPoints(
    sides: number,
    radius: number,
    angleOffsetRad: number = 0
  ): Phaser.Math.Vector2[] {
    const points: Phaser.Math.Vector2[] = [];
    for (let i = 0; i < sides; i++) {
      const angle = (i * 2 * Math.PI) / sides + angleOffsetRad;
      points.push(
        new Phaser.Math.Vector2(
          Math.cos(angle) * radius,
          Math.sin(angle) * radius
        )
      );
    }
    return points;
  }

  public destroy(): void {
    this.rootContainer.destroy();
  }
}
