import Phaser from 'phaser';
import {
  getMeteoriteMaxHp,
  METEORITE_CONTACT_COOLDOWN_MS,
  METEORITE_CONTACT_KNOCKBACK_IMPULSE,
  METEORITE_PLAYER_OBSTACLE_SHARE,
  METEORITE_SPAWN_LIMITS,
  METEORITE_TIER_STATS,
  pickMeteoriteVariant,
  pickRandomMeteoriteTier,
  rollMeteoriteLoot,
  type MeteoriteColor,
  type MeteoriteTier,
  type MeteoriteVariantKey,
} from '../../../shared/config/MeteoriteConfig';
import {
  checkProjectileAgainstSpaceBlocks,
  resolveEntityAgainstSpaceBlocks,
  type SpaceBlockObstacle,
} from '../../../shared/math/SolidBlockPhysics';
import {
  getMeteoriteTextureKey,
  ensureSpaceVfxAnimations,
} from '../config/SpaceVfxAndMeteorAssets';
import type { ArenaConfigSpec } from '../../../shared/config/ArenaConfig';
import { SafeZoneConfigSpec, Vector2D } from '../types/GameTypes';
import { OnlineVfxSystem } from './OnlineVfxSystem';

export interface ActiveSurvivalMeteorite {
  readonly id: string;
  readonly variantKey: MeteoriteVariantKey;
  readonly tier: MeteoriteTier;
  readonly color: MeteoriteColor;
  readonly displayName: string;
  readonly radius: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rotation: number;
  rotSpeed: number;
  hp: number;
  maxHp: number;
  sprite: Phaser.GameObjects.Image;
  hitFlashUntilMs: number;
  contactCooldownUntilMs: number;
}

export interface SurvivalMeteoriteDrop {
  readonly id: string;
  readonly sourceLabel: string;
  readonly modules: number;
  readonly parts: number;
  readonly dropKind: 'MODULES' | 'PARTS' | 'MIXED';
  x: number;
  y: number;
  vx: number;
  vy: number;
  createdAtMs: number;
  expiresAtMs: number;
}

export interface MeteoriteDestroyCallbacks {
  readonly onMeteoriteDestroyed: (info: {
    meteoriteId: string;
    displayName: string;
    x: number;
    y: number;
    xpReward: number;
    color: MeteoriteColor;
  }) => void;
  readonly onDropCollected: (drop: {
    dropId: string;
    sourceLabel: string;
    modules: number;
    parts: number;
    x: number;
    y: number;
  }) => void;
}

/**
 * Sistema modular de meteoritos destructibles del espacio exterior para Supervivencia (ArenaScene).
 * - Genera meteoritos (marrones y grises, 4 tamaños) exclusivamente fuera de la Zona Segura.
 * - Al destruirse, los meteoritos colosales se fragmentan y sueltan cápsulas recolectables de
 *   Módulos y/o Piezas que son atraídas magnéticamente al acercarse la nave.
 */
export class MeteoriteFieldSystem {
  private readonly scene: Phaser.Scene;
  private readonly arenaConfig: ArenaConfigSpec;
  private readonly safeZoneConfig: SafeZoneConfigSpec;
  private readonly callbacks: MeteoriteDestroyCallbacks;
  private readonly hudGraphics: Phaser.GameObjects.Graphics;

  private readonly meteorites: ActiveSurvivalMeteorite[] = [];
  private readonly drops: SurvivalMeteoriteDrop[] = [];
  private seqCounter = 0;
  private dropSeqCounter = 0;
  private respawnAccumulatorMs = 0;
  private destroyed = false;
  private lastPlayerPos: Vector2D | null = null;

  constructor(
    scene: Phaser.Scene,
    arenaConfig: ArenaConfigSpec,
    safeZoneConfig: SafeZoneConfigSpec,
    callbacks: MeteoriteDestroyCallbacks
  ) {
    this.scene = scene;
    this.arenaConfig = arenaConfig;
    this.safeZoneConfig = safeZoneConfig;
    this.callbacks = callbacks;
    this.hudGraphics = this.scene.add.graphics();
    this.hudGraphics.setDepth(21);
    ensureSpaceVfxAnimations(scene);
  }

  public populateInitialField(): void {
    const target = METEORITE_SPAWN_LIMITS.SURVIVAL.targetCount;
    for (let i = 0; i < target; i += 1) {
      this.spawnRandomMeteorite();
    }
  }

  public getActiveMeteorites(): readonly ActiveSurvivalMeteorite[] {
    return this.meteorites;
  }

  public getActiveDrops(): readonly SurvivalMeteoriteDrop[] {
    return this.drops;
  }

  public update(
    timeMs: number,
    deltaMs: number,
    playerPos: Vector2D,
    playerRadius: number,
    isPlayerDefeated: boolean
  ): void {
    if (this.destroyed) return;
    const dtSec = Math.min(0.1, Math.max(0, deltaMs / 1000));
    const worldW = this.arenaConfig.worldWidth;
    const worldH = this.arenaConfig.worldHeight;
    const safeCx = this.safeZoneConfig.centerX;
    const safeCy = this.safeZoneConfig.centerY;
    const minSafeDist =
      this.safeZoneConfig.radiusPx +
      METEORITE_SPAWN_LIMITS.SURVIVAL.safeZoneClearancePx;

    // 1. Actualizar deriva, rotación y rebote exterior de meteoritos
    for (let i = 0; i < this.meteorites.length; i += 1) {
      const m = this.meteorites[i];
      m.x += m.vx * dtSec;
      m.y += m.vy * dtSec;
      m.rotation += m.rotSpeed * dtSec;

      const margin = m.radius + 26;
      if (m.x < margin) {
        m.x = margin;
        m.vx = Math.abs(m.vx);
      } else if (m.x > worldW - margin) {
        m.x = worldW - margin;
        m.vx = -Math.abs(m.vx);
      }
      if (m.y < margin) {
        m.y = margin;
        m.vy = Math.abs(m.vy);
      } else if (m.y > worldH - margin) {
        m.y = worldH - margin;
        m.vy = -Math.abs(m.vy);
      }

      // Mantener siempre fuera de la Zona Segura
      const dxSafe = m.x - safeCx;
      const dySafe = m.y - safeCy;
      const distSafe = Math.hypot(dxSafe, dySafe);
      const minAllowed = minSafeDist + m.radius;
      if (distSafe < minAllowed) {
        const nx = distSafe > 0.001 ? dxSafe / distSafe : 1;
        const ny = distSafe > 0.001 ? dySafe / distSafe : 0;
        m.x = safeCx + nx * minAllowed;
        m.y = safeCy + ny * minAllowed;
        const dot = m.vx * nx + m.vy * ny;
        if (dot < 0) {
          m.vx -= 2 * dot * nx;
          m.vy -= 2 * dot * ny;
        }
      }

      m.sprite.setPosition(m.x, m.y);
      m.sprite.setRotation(m.rotation);
      if (m.hitFlashUntilMs > 0 && timeMs >= m.hitFlashUntilMs) {
        m.hitFlashUntilMs = 0;
        m.sprite.clearTint().setTintMode(Phaser.TintModes.MULTIPLY);
      }
    }

    // 2. Actualizar botines soltados (Módulos / Piezas) con atracción magnética hacia la nave
    const magnetRangePx = 250;
    const collectRadiusPx = playerRadius + 24;
    for (let i = this.drops.length - 1; i >= 0; i -= 1) {
      const drop = this.drops[i];
      if (timeMs >= drop.expiresAtMs) {
        this.drops.splice(i, 1);
        continue;
      }

      drop.x += drop.vx * dtSec;
      drop.y += drop.vy * dtSec;
      drop.vx *= 0.92;
      drop.vy *= 0.92;

      if (!isPlayerDefeated) {
        const dx = playerPos.x - drop.x;
        const dy = playerPos.y - drop.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= collectRadiusPx) {
          this.drops.splice(i, 1);
          this.callbacks.onDropCollected({
            dropId: drop.id,
            sourceLabel: drop.sourceLabel,
            modules: drop.modules,
            parts: drop.parts,
            x: drop.x,
            y: drop.y,
          });
          continue;
        }
        if (dist <= magnetRangePx && dist > 0.01) {
          const pullStrength = 340 + (1 - dist / magnetRangePx) * 420;
          drop.vx += (dx / dist) * pullStrength * dtSec * 3.2;
          drop.vy += (dy / dist) * pullStrength * dtSec * 3.2;
          const speed = Math.hypot(drop.vx, drop.vy);
          if (speed > 540) {
            drop.vx = (drop.vx / speed) * 540;
            drop.vy = (drop.vy / speed) * 540;
          }
        }
      }
    }

    // 3. Reponer campo de meteoritos suavemente
    this.respawnAccumulatorMs += deltaMs;
    if (
      this.respawnAccumulatorMs >=
      METEORITE_SPAWN_LIMITS.SURVIVAL.respawnIntervalMs
    ) {
      this.respawnAccumulatorMs = 0;
      if (this.meteorites.length < METEORITE_SPAWN_LIMITS.SURVIVAL.targetCount) {
        this.spawnRandomMeteorite(playerPos);
      }
    }

    // 4. Renderizar barras de salud de meteoritos dañados y cápsulas de Módulos/Piezas
    this.renderOverlayGraphics(timeMs);
  }

  /**
   * Resuelve colisión física sólida (con barrido anti-tunelización) entre la nave del jugador
   * y los meteoritos activos:
   *  - Separa sólidamente la nave y el meteorito con rebote/empuje físico.
   *  - Invoca `onMeteoriteContact` para aplicar daño por contacto al jugador (respetando
   *    Zona Segura, Parry [E], Escudo y cooldown individual).
   *  - Aplica un daño moderado de impacto al propio meteorito (pudiendo fracturarlo o destruirlo).
   */
  public resolvePlayerCollisions(
    playerPos: Vector2D,
    playerRadius: number,
    playerVx: number,
    playerVy: number,
    isPlayerDefeated: boolean,
    timeMs: number,
    onMeteoriteContact: (info: {
      meteoriteId: string;
      displayName: string;
      contactDamage: number;
      cooldownMs: number;
      normalX: number;
      normalY: number;
      playerX: number;
      playerY: number;
    }) => void,
    vfxSystem?: OnlineVfxSystem
  ): { collided: boolean; x: number; y: number; vx: number; vy: number } {
    if (this.destroyed || this.meteorites.length === 0) {
      this.lastPlayerPos = { x: playerPos.x, y: playerPos.y };
      return {
        collided: false,
        x: playerPos.x,
        y: playerPos.y,
        vx: playerVx,
        vy: playerVy,
      };
    }

    const prevX = this.lastPlayerPos ? this.lastPlayerPos.x : playerPos.x;
    const prevY = this.lastPlayerPos ? this.lastPlayerPos.y : playerPos.y;

    const obstacles: SpaceBlockObstacle[] = [];
    const meteorById = new Map<string, ActiveSurvivalMeteorite>();
    for (let i = 0; i < this.meteorites.length; i += 1) {
      const m = this.meteorites[i];
      if (m.hp <= 0) continue;
      obstacles.push({
        id: m.id,
        x: m.x,
        y: m.y,
        radius: m.radius,
      });
      meteorById.set(m.id, m);
    }

    if (obstacles.length === 0) {
      this.lastPlayerPos = { x: playerPos.x, y: playerPos.y };
      return {
        collided: false,
        x: playerPos.x,
        y: playerPos.y,
        vx: playerVx,
        vy: playerVy,
      };
    }

    const resolution = resolveEntityAgainstSpaceBlocks(
      prevX,
      prevY,
      playerPos.x,
      playerPos.y,
      playerRadius,
      playerVx,
      playerVy,
      obstacles,
      METEORITE_PLAYER_OBSTACLE_SHARE,
      METEORITE_CONTACT_KNOCKBACK_IMPULSE
    );

    if (!resolution.collided) {
      this.lastPlayerPos = { x: playerPos.x, y: playerPos.y };
      return {
        collided: false,
        x: playerPos.x,
        y: playerPos.y,
        vx: playerVx,
        vy: playerVy,
      };
    }

    const worldW = this.arenaConfig.worldWidth;
    const worldH = this.arenaConfig.worldHeight;
    const safeCx = this.safeZoneConfig.centerX;
    const safeCy = this.safeZoneConfig.centerY;
    const minSafeDist =
      this.safeZoneConfig.radiusPx +
      METEORITE_SPAWN_LIMITS.SURVIVAL.safeZoneClearancePx;

    const finalPlayerX = Phaser.Math.Clamp(
      resolution.x,
      playerRadius + 10,
      worldW - playerRadius - 10
    );
    const finalPlayerY = Phaser.Math.Clamp(
      resolution.y,
      playerRadius + 10,
      worldH - playerRadius - 10
    );

    for (let i = 0; i < resolution.impacts.length; i += 1) {
      const impact = resolution.impacts[i];
      const meteor = meteorById.get(impact.blockId);
      if (!meteor || meteor.hp <= 0) continue;

      // 1. Separación física e impulso sobre el meteorito
      if (impact.blockDeltaX !== 0 || impact.blockDeltaY !== 0) {
        const margin = meteor.radius + 26;
        meteor.x = Phaser.Math.Clamp(
          meteor.x + impact.blockDeltaX,
          margin,
          worldW - margin
        );
        meteor.y = Phaser.Math.Clamp(
          meteor.y + impact.blockDeltaY,
          margin,
          worldH - margin
        );
        const dxSafe = meteor.x - safeCx;
        const dySafe = meteor.y - safeCy;
        const distSafe = Math.hypot(dxSafe, dySafe);
        const minAllowed = minSafeDist + meteor.radius;
        if (distSafe < minAllowed) {
          const nx = distSafe > 0.001 ? dxSafe / distSafe : 1;
          const ny = distSafe > 0.001 ? dySafe / distSafe : 0;
          meteor.x = safeCx + nx * minAllowed;
          meteor.y = safeCy + ny * minAllowed;
        }
      }

      meteor.vx = Phaser.Math.Clamp(meteor.vx + impact.blockImpulseVx, -220, 220);
      meteor.vy = Phaser.Math.Clamp(meteor.vy + impact.blockImpulseVy, -220, 220);
      meteor.sprite.setPosition(meteor.x, meteor.y);

      if (isPlayerDefeated) continue;

      const tierStats =
        METEORITE_TIER_STATS[meteor.tier] ?? METEORITE_TIER_STATS.MED;

      // 2. Daño por contacto hacia el jugador (con Parry, Escudo, Zona Segura y cooldown propio)
      onMeteoriteContact({
        meteoriteId: meteor.id,
        displayName: tierStats.displayName,
        contactDamage: tierStats.contactDamage,
        cooldownMs: METEORITE_CONTACT_COOLDOWN_MS,
        normalX: impact.normalX,
        normalY: impact.normalY,
        playerX: finalPlayerX,
        playerY: finalPlayerY,
      });

      // 3. Daño leve propio al meteorito por el choque (respetando cooldown para no borrarlo en 1 frame)
      if (timeMs >= meteor.contactCooldownUntilMs) {
        meteor.contactCooldownUntilMs = timeMs + METEORITE_CONTACT_COOLDOWN_MS;
        const pushAngle = Math.atan2(-impact.normalY, -impact.normalX);
        const hitPointX = meteor.x + impact.normalX * meteor.radius;
        const hitPointY = meteor.y + impact.normalY * meteor.radius;
        vfxSystem?.spawnProjectileImpact(
          hitPointX,
          hitPointY,
          9,
          meteor.color === 'GREY' ? 0x38bdf8 : 0xf59e0b,
          timeMs
        );
        this.applyDamageToMeteorite(
          meteor.id,
          tierStats.selfContactDamage,
          pushAngle,
          timeMs,
          vfxSystem
        );
      }
    }

    this.lastPlayerPos = { x: finalPlayerX, y: finalPlayerY };
    return {
      collided: true,
      x: finalPlayerX,
      y: finalPlayerY,
      vx: resolution.vx,
      vy: resolution.vy,
    };
  }

  /**
   * Detecta de forma continua (segmento-círculo, sin tunelización) el PRIMER meteorito
   * vivo impactado por un proyectil a lo largo del segmento [prev -> next].
   */
  public findFirstProjectileImpact(
    prevX: number,
    prevY: number,
    nextX: number,
    nextY: number,
    projectileRadius: number
  ): {
    readonly meteorite: ActiveSurvivalMeteorite;
    readonly hitX: number;
    readonly hitY: number;
    readonly t: number;
  } | null {
    if (this.destroyed || this.meteorites.length === 0) return null;

    const obstacles: SpaceBlockObstacle[] = [];
    const byId = new Map<string, ActiveSurvivalMeteorite>();
    for (let i = 0; i < this.meteorites.length; i += 1) {
      const m = this.meteorites[i];
      if (!m || m.hp <= 0) continue;
      obstacles.push({ id: m.id, x: m.x, y: m.y, radius: m.radius });
      byId.set(m.id, m);
    }
    if (obstacles.length === 0) return null;

    const hit = checkProjectileAgainstSpaceBlocks(
      prevX,
      prevY,
      nextX,
      nextY,
      projectileRadius,
      obstacles
    );
    if (!hit) return null;

    const meteorite = byId.get(hit.blockId);
    if (!meteorite || meteorite.hp <= 0) return null;

    return {
      meteorite,
      hitX: hit.hitX,
      hitY: hit.hitY,
      t: hit.t,
    };
  }

  public applyDamageToMeteorite(
    meteoriteId: string,
    damage: number,
    hitAngleRad: number,
    timeMs: number,
    vfxSystem?: OnlineVfxSystem,
    options?: { readonly awardXpToPlayer?: boolean }
  ): { hit: boolean; destroyed: boolean; xpReward: number } {
    const idx = this.meteorites.findIndex((m) => m.id === meteoriteId);
    if (idx < 0 || damage <= 0) {
      return { hit: false, destroyed: false, xpReward: 0 };
    }
    const m = this.meteorites[idx];
    if (m.hp <= 0) {
      return { hit: false, destroyed: false, xpReward: 0 };
    }
    m.hp = Math.max(0, m.hp - damage);
    m.hitFlashUntilMs = timeMs + 90;
    m.sprite.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL);
    // Retroceso ligero al recibir impacto
    m.vx += Math.cos(hitAngleRad) * 18;
    m.vy += Math.sin(hitAngleRad) * 18;

    if (m.hp > 0) {
      return { hit: true, destroyed: false, xpReward: 0 };
    }

    // Destrucción del meteorito
    this.meteorites.splice(idx, 1);
    m.sprite.destroy();

    const loot = rollMeteoriteLoot('SURVIVAL', m.tier, m.color);
    vfxSystem?.spawnMeteoriteDestruction(
      m.x,
      m.y,
      m.radius,
      m.color,
      null,
      false,
      timeMs
    );

    // Soltar cápsula(s) recolectables de Módulos y/o Piezas
    if (loot.modules > 0 || loot.parts > 0) {
      const scatterAngle = Math.random() * Math.PI * 2;
      const scatterSpeed = 55 + Math.random() * 50;
      this.dropSeqCounter += 1;
      this.drops.push({
        id: `meteor-drop-${this.dropSeqCounter}`,
        sourceLabel: m.displayName,
        modules: loot.modules,
        parts: loot.parts,
        dropKind:
          loot.modules > 0 && loot.parts > 0
            ? 'MIXED'
            : loot.modules > 0
              ? 'MODULES'
              : 'PARTS',
        x: m.x,
        y: m.y,
        vx: Math.cos(scatterAngle) * scatterSpeed,
        vy: Math.sin(scatterAngle) * scatterSpeed,
        createdAtMs: timeMs,
        expiresAtMs: timeMs + 22000,
      });
    }

    // Fragmentar meteoritos colosales en 2 fragmentos pequeños
    const tierSpec = METEORITE_TIER_STATS[m.tier];
    if (
      tierSpec.splitIntoTier &&
      tierSpec.splitCount > 0 &&
      this.meteorites.length < METEORITE_SPAWN_LIMITS.SURVIVAL.maxCountWithSplits
    ) {
      for (let s = 0; s < tierSpec.splitCount; s += 1) {
        const splitAngle = hitAngleRad + (s === 0 ? 1.05 : -1.05);
        this.spawnMeteoriteAt(
          tierSpec.splitIntoTier,
          m.color,
          m.x + Math.cos(splitAngle) * (m.radius * 0.45),
          m.y + Math.sin(splitAngle) * (m.radius * 0.45),
          Math.cos(splitAngle) * 58,
          Math.sin(splitAngle) * 58
        );
      }
    }

    const awardedXp = options?.awardXpToPlayer === false ? 0 : loot.xp;

    this.callbacks.onMeteoriteDestroyed({
      meteoriteId: m.id,
      displayName: m.displayName,
      x: m.x,
      y: m.y,
      xpReward: awardedXp,
      color: m.color,
    });

    return { hit: true, destroyed: true, xpReward: awardedXp };
  }

  public applyAreaDamage(
    epicenter: Vector2D,
    radiusPx: number,
    damage: number,
    timeMs: number,
    vfxSystem?: OnlineVfxSystem
  ): number {
    let hitCount = 0;
    for (let i = this.meteorites.length - 1; i >= 0; i -= 1) {
      const m = this.meteorites[i];
      const dist = Math.hypot(m.x - epicenter.x, m.y - epicenter.y);
      if (dist > radiusPx + m.radius) continue;
      hitCount += 1;
      const angle = Math.atan2(m.y - epicenter.y, m.x - epicenter.x);
      this.applyDamageToMeteorite(m.id, damage, angle, timeMs, vfxSystem);
    }
    return hitCount;
  }

  public applyLaserMeleeSweep(
    playerPos: Vector2D,
    aimAngleRad: number,
    rangePx: number,
    halfArcRad: number,
    damage: number,
    timeMs: number,
    vfxSystem?: OnlineVfxSystem
  ): number {
    let hitCount = 0;
    for (let i = this.meteorites.length - 1; i >= 0; i -= 1) {
      const m = this.meteorites[i];
      const dx = m.x - playerPos.x;
      const dy = m.y - playerPos.y;
      const dist = Math.hypot(dx, dy);
      if (dist > rangePx + m.radius) continue;
      const angleTo = Math.atan2(dy, dx);
      const diff = Math.abs(Phaser.Math.Angle.Wrap(angleTo - aimAngleRad));
      if (diff > halfArcRad && dist > m.radius + 26) continue;
      hitCount += 1;
      vfxSystem?.spawnProjectileImpact(m.x, m.y, 11, 0x38bdf8, timeMs);
      this.applyDamageToMeteorite(m.id, damage, angleTo, timeMs, vfxSystem);
    }
    return hitCount;
  }

  private spawnRandomMeteorite(avoidPos?: Vector2D): void {
    const tier = pickRandomMeteoriteTier('SURVIVAL');
    const color: MeteoriteColor = Math.random() < 0.5 ? 'BROWN' : 'GREY';
    const stats = METEORITE_TIER_STATS[tier];
    const worldW = this.arenaConfig.worldWidth;
    const worldH = this.arenaConfig.worldHeight;
    const safeCx = this.safeZoneConfig.centerX;
    const safeCy = this.safeZoneConfig.centerY;
    const minSafeDist =
      this.safeZoneConfig.radiusPx +
      METEORITE_SPAWN_LIMITS.SURVIVAL.safeZoneClearancePx +
      stats.radiusPx;

    let spawnX = 240;
    let spawnY = 240;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const cx = 120 + Math.random() * (worldW - 240);
      const cy = 120 + Math.random() * (worldH - 240);
      if (Math.hypot(cx - safeCx, cy - safeCy) < minSafeDist) {
        continue;
      }
      if (avoidPos && Math.hypot(cx - avoidPos.x, cy - avoidPos.y) < 340) {
        continue;
      }
      spawnX = cx;
      spawnY = cy;
      break;
    }

    const driftAngle = Math.random() * Math.PI * 2;
    const driftSpeed =
      stats.driftSpeedMinPx +
      Math.random() * (stats.driftSpeedMaxPx - stats.driftSpeedMinPx);
    this.spawnMeteoriteAt(
      tier,
      color,
      spawnX,
      spawnY,
      Math.cos(driftAngle) * driftSpeed,
      Math.sin(driftAngle) * driftSpeed
    );
  }

  private spawnMeteoriteAt(
    tier: MeteoriteTier,
    color: MeteoriteColor,
    x: number,
    y: number,
    vx: number,
    vy: number
  ): void {
    const variant = pickMeteoriteVariant(tier, color);
    const stats = METEORITE_TIER_STATS[tier];
    const maxHp = getMeteoriteMaxHp(tier, 'SURVIVAL');
    const textureKey = getMeteoriteTextureKey(variant.variantKey);

    this.seqCounter += 1;
    const id = `surv-meteor-${this.seqCounter}`;
    const sprite = this.scene.add.image(x, y, textureKey);
    sprite.setDepth(14);
    sprite.setScale(stats.displayScale);
    const initialRot = Math.random() * Math.PI * 2;
    sprite.setRotation(initialRot);

    this.meteorites.push({
      id,
      variantKey: variant.variantKey,
      tier,
      color,
      displayName: stats.displayName,
      radius: stats.radiusPx,
      x,
      y,
      vx,
      vy,
      rotation: initialRot,
      rotSpeed: (Math.random() * 2 - 1) * stats.rotSpeedMaxRad,
      hp: maxHp,
      maxHp,
      sprite,
      hitFlashUntilMs: 0,
      contactCooldownUntilMs: 0,
    });
  }

  private renderOverlayGraphics(timeMs: number): void {
    this.hudGraphics.clear();
    const pulse = 0.65 + 0.35 * Math.sin(timeMs * 0.008);

    // 1. Barras de salud en meteoritos dañados
    for (let i = 0; i < this.meteorites.length; i += 1) {
      const m = this.meteorites[i];
      if (m.hp >= m.maxHp || m.hp <= 0) continue;
      const ratio = Phaser.Math.Clamp(m.hp / m.maxHp, 0, 1);
      const bw = Math.max(28, m.radius * 1.45);
      const bx = m.x - bw / 2;
      const by = m.y - m.radius - 13;
      this.hudGraphics.fillStyle(0x020617, 0.84);
      this.hudGraphics.fillRect(bx - 1, by - 1, bw + 2, 6);
      this.hudGraphics.fillStyle(
        m.color === 'GREY' ? 0x38bdf8 : 0xf59e0b,
        0.95
      );
      this.hudGraphics.fillRect(bx, by, bw * ratio, 4);
    }

    // 2. Cápsulas brillantes de Módulos (cian hexagonal) y Piezas (ámbar rombo)
    for (let i = 0; i < this.drops.length; i += 1) {
      const d = this.drops[i];
      const isMod = d.dropKind === 'MODULES';
      const isMixed = d.dropKind === 'MIXED';
      const accent = isMod ? 0x38bdf8 : isMixed ? 0x34d399 : 0xfbbf24;
      const r = isMixed ? 10.5 : 8.5;

      // Halo pulsante
      this.hudGraphics.fillStyle(accent, 0.2 * pulse);
      this.hudGraphics.fillCircle(d.x, d.y, r + 7 + pulse * 3);
      this.hudGraphics.lineStyle(1.6, accent, 0.72 * pulse);
      this.hudGraphics.strokeCircle(d.x, d.y, r + 4);

      // Núcleo geométrico
      const sides = isMod || isMixed ? 6 : 4;
      const rot = timeMs * 0.0028 * (isMod ? 1 : -1);
      const pts: Phaser.Math.Vector2[] = [];
      for (let v = 0; v < sides; v += 1) {
        const a = rot + (v * Math.PI * 2) / sides;
        pts.push(
          new Phaser.Math.Vector2(d.x + Math.cos(a) * r, d.y + Math.sin(a) * r)
        );
      }
      this.hudGraphics.fillStyle(0x0f172a, 0.94);
      this.hudGraphics.lineStyle(2.2, accent, 0.98);
      this.hudGraphics.fillPoints(pts, true);
      this.hudGraphics.strokePoints(pts, true);
      this.hudGraphics.fillStyle(0xffffff, 0.92);
      this.hudGraphics.fillCircle(d.x, d.y, 2.8);
    }
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const m of this.meteorites) {
      m.sprite.destroy();
    }
    this.meteorites.length = 0;
    this.drops.length = 0;
    this.hudGraphics.clear();
    this.hudGraphics.destroy();
  }
}
