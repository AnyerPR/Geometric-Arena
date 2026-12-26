import { ARENA_CONFIG } from '../../shared/config/ArenaConfig';
import { PLAYER_BASE_CONFIG } from '../../shared/config/PlayerConfig';
import { SAFE_ZONE_CONFIG } from '../../shared/config/SafeZoneConfig';
import {
  AxisAlignedRect,
  getHangarBayByIndex,
  PILOT_MOVEMENT_COMBAT_CONFIG,
  PILOT_RADIUS_PX,
  PILOT_WALK_SPEED_PX_PER_SEC,
} from '../../shared/config/SpaceStationConfig';
import {
  normalizeAngleRad,
  stepTankMovement,
  TankMotionInput,
  TankPhysicsWorldParams,
} from '../../shared/math/PlayerPhysicsMath';
import {
  resolvePilotStationCollisions,
  resolveShipStationCollisions,
  type SolidCircleObstacle,
} from '../../shared/math/StationCollisionMath';
import {
  resolveEntityAgainstSpaceBlocks,
  SPACE_BLOCK_PHYSICS_CONSTANTS,
  type SpaceBlockImpactEvent,
} from '../../shared/math/SolidBlockPhysics';
import { Phase1PlayerInputPayload } from '../../shared/protocol/GameProtocol';
import { PlayerSchema } from '../schema/ArenaRoomState';
import { getEvolutionDefinition } from './ServerPlayerProgression';

/** Velocidad máxima permitida de la nave (px/s) para acoplarse y desembarcar en bahía. */
export const MAX_DISEMBARK_SPEED_PX_PER_SEC = 120;

export interface ServerPlayerInputState {
  moveX: number;
  moveY: number;
  aimAngle: number;
  isPrimaryFirePressed: boolean;
  isSecondaryFirePressed: boolean;
  isDodgeJustPressed: boolean;
  isHeavyAttackJustPressed: boolean;
  isKickJustPressed: boolean;
  isReloadJustPressed: boolean;
  lastSeq: number;
  lastUpdatedAtMs: number;
}

export interface ServerPlayerStepContext {
  readonly worldWidth?: number;
  readonly worldHeight?: number;
  readonly stationLayoutActive?: boolean;
  readonly hangarShieldLocked?: boolean;
  readonly initialProtectionActive?: boolean;
  readonly openDoorIds?: ReadonlySet<string>;
  readonly openBreachPassages?: readonly AxisAlignedRect[];
  readonly extraSolidRects?: readonly AxisAlignedRect[];
  readonly solidPolygons?: readonly SolidCircleObstacle[];
  readonly kineticBurst?: {
    readonly dirX: number;
    readonly dirY: number;
    readonly speedPxPerSec: number;
  } | null;
  readonly mecaMovement?: {
    readonly maxSpeed: number;
    readonly acceleration: number;
    readonly hullTurnLerp: number;
    readonly hullRadius: number;
  } | null;
}

export interface ServerPlayerStepResult {
  readonly hitSolidBlockIds: readonly string[];
  readonly hitSpaceBlockImpacts: readonly SpaceBlockImpactEvent[];
}

const EMPTY_SOLID_BLOCK_IDS: readonly string[] = [];
const EMPTY_SPACE_BLOCK_IMPACTS: readonly SpaceBlockImpactEvent[] = [];

/**
 * Calcula una posición inicial distribuida en anillo dentro de la Zona Segura
 * para que ningún jugador aparezca superpuesto sobre otro al iniciar la partida.
 */
export function computeSafeZoneSpawnPosition(
  slotIndex: number,
  totalSlots: number,
  ringRadiusPx: number
): { x: number; y: number; initialAngle: number } {
  const safeTotal = Math.max(1, totalSlots);
  if (safeTotal === 1) {
    return {
      x: SAFE_ZONE_CONFIG.centerX,
      y: SAFE_ZONE_CONFIG.centerY,
      initialAngle: 0,
    };
  }

  const angle = (slotIndex * Math.PI * 2) / safeTotal - Math.PI / 2;
  return {
    x: Math.round(SAFE_ZONE_CONFIG.centerX + Math.cos(angle) * ringRadiusPx),
    y: Math.round(SAFE_ZONE_CONFIG.centerY + Math.sin(angle) * ringRadiusPx),
    initialAngle: angle,
  };
}

/**
 * Devuelve la posición y orientación exactas de aparición de una nave en su bahía asignada del Hangar.
 */
export function computeHangarBaySpawnPosition(bayIndex: number): {
  x: number;
  y: number;
  initialAngle: number;
} {
  const bay = getHangarBayByIndex(bayIndex);
  return {
    x: bay.shipX,
    y: bay.shipY,
    initialAngle: bay.shipRotationRad,
  };
}

/**
 * Gestor autoritativo de entradas y simulación física 2D de los jugadores de una sala.
 * 100% libre de Phaser: reutiliza shared/math/PlayerPhysicsMath, shared/math/StationCollisionMath
 * y las estadísticas reales de evolución y modo de control (SHIP | PILOT) de cada jugador.
 */
export class ServerPlayerSimulation {
  private readonly inputsBySessionId = new Map<string, ServerPlayerInputState>();

  public registerPlayer(sessionId: string, initialAimAngle: number = 0): void {
    this.inputsBySessionId.set(sessionId, {
      moveX: 0,
      moveY: 0,
      aimAngle: initialAimAngle,
      isPrimaryFirePressed: false,
      isSecondaryFirePressed: false,
      isDodgeJustPressed: false,
      isHeavyAttackJustPressed: false,
      isKickJustPressed: false,
      isReloadJustPressed: false,
      lastSeq: 0,
      lastUpdatedAtMs: Date.now(),
    });
  }

  public removePlayer(sessionId: string): void {
    this.inputsBySessionId.delete(sessionId);
  }

  public clearInput(sessionId: string): void {
    const existing = this.inputsBySessionId.get(sessionId);
    if (!existing) return;
    existing.moveX = 0;
    existing.moveY = 0;
    existing.isPrimaryFirePressed = false;
    existing.isSecondaryFirePressed = false;
    existing.isDodgeJustPressed = false;
    existing.isHeavyAttackJustPressed = false;
    existing.isKickJustPressed = false;
    existing.isReloadJustPressed = false;
  }

  public acknowledgeSeqOnly(sessionId: string, seq: number): void {
    const existing = this.inputsBySessionId.get(sessionId);
    if (!existing) return;
    this.clearInput(sessionId);
    if (seq > existing.lastSeq) {
      existing.lastSeq = seq;
    }
  }

  public isPrimaryFirePressed(sessionId: string): boolean {
    const existing = this.inputsBySessionId.get(sessionId);
    return Boolean(existing?.isPrimaryFirePressed);
  }

  public getInputState(sessionId: string): ServerPlayerInputState | undefined {
    return this.inputsBySessionId.get(sessionId);
  }

  public consumeOneShotFlags(sessionId: string): void {
    const existing = this.inputsBySessionId.get(sessionId);
    if (!existing) return;
    existing.isDodgeJustPressed = false;
    existing.isHeavyAttackJustPressed = false;
    existing.isKickJustPressed = false;
    existing.isReloadJustPressed = false;
  }

  public recordInput(
    sessionId: string,
    payload: Phase1PlayerInputPayload,
    nowMs: number = Date.now()
  ): void {
    const existing = this.inputsBySessionId.get(sessionId);
    if (!existing) return;

    // Ignorar paquetes desordenados más antiguos que el último procesado
    if (payload.seq < existing.lastSeq) {
      return;
    }

    existing.moveX = payload.moveX;
    existing.moveY = payload.moveY;
    existing.aimAngle = payload.aimAngle;
    existing.isPrimaryFirePressed = payload.isPrimaryFirePressed === true;
    existing.isSecondaryFirePressed = payload.isSecondaryFirePressed === true;
    if (payload.isDodgeJustPressed) existing.isDodgeJustPressed = true;
    if (payload.isHeavyAttackJustPressed) existing.isHeavyAttackJustPressed = true;
    if (payload.isKickJustPressed) existing.isKickJustPressed = true;
    if (payload.isReloadJustPressed) existing.isReloadJustPressed = true;
    existing.lastSeq = payload.seq;
    existing.lastUpdatedAtMs = nowMs;
  }

  public stepPlayer(
    player: PlayerSchema,
    deltaMs: number,
    context?: ServerPlayerStepContext
  ): ServerPlayerStepResult {
    const input = this.inputsBySessionId.get(player.sessionId);

    const canAct =
      player.connected &&
      !player.isDefeated &&
      !player.combatBlocked &&
      !(context?.initialProtectionActive === true);
    if (!canAct) {
      player.vx = 0;
      player.vy = 0;
      if (input) {
        player.lastProcessedSeq = input.lastSeq;
      }
      return {
        hitSolidBlockIds: EMPTY_SOLID_BLOCK_IDS,
        hitSpaceBlockImpacts: EMPTY_SPACE_BLOCK_IMPACTS,
      };
    }

    const motionInput: TankMotionInput = input
      ? {
          moveX: input.moveX,
          moveY: input.moveY,
          aimAngle: input.aimAngle,
        }
      : {
          moveX: 0,
          moveY: 0,
          aimAngle: player.aimAngle,
        };

    // Modo PILOTO a pie dentro de la Estación Orbital Aegis-Hex (210 px/s, radio 16 px)
    if (player.controlMode === 'PILOT') {
      if (player.economy?.pilotIncapacitated) {
        player.vx = 0;
        player.vy = 0;
        player.economy.pilotAnimState = 'INCAPACITATED';
        if (input) {
          player.lastProcessedSeq = input.lastSeq;
        }
        return {
          hitSolidBlockIds: EMPTY_SOLID_BLOCK_IDS,
          hitSpaceBlockImpacts: EMPTY_SPACE_BLOCK_IMPACTS,
        };
      }

      const nextAim = normalizeAngleRad(motionInput.aimAngle);
      player.aimAngle = Math.round(nextAim * 10000) / 10000;

      // Si el piloto está ejecutando un impulso de esquiva (Dodge), el desplazamiento
      // se resuelve en ServerPilotCombatSystem.stepPilotCombatTick
      if ((player.economy?.pilotDodgeRemainingMs ?? 0) > 0) {
        if (input) {
          player.lastProcessedSeq = input.lastSeq;
        }
        return {
          hitSolidBlockIds: EMPTY_SOLID_BLOCK_IDS,
          hitSpaceBlockImpacts: EMPTY_SPACE_BLOCK_IMPACTS,
        };
      }

      const dtSec = Math.max(0, Math.min(deltaMs, 150)) / 1000;
      let dirX = motionInput.moveX;
      let dirY = motionInput.moveY;
      const mag = Math.hypot(dirX, dirY);
      if (mag > 1) {
        dirX /= mag;
        dirY /= mag;
      }

      let speedMult = 1.0;
      if (player.economy?.pilotIsBlocking) {
        speedMult *= PILOT_MOVEMENT_COMBAT_CONFIG.blockMoveSpeedMultiplier;
      } else if ((player.economy?.pilotAttackCooldownRemainingMs ?? 0) > 0) {
        speedMult *= PILOT_MOVEMENT_COMBAT_CONFIG.attackMoveSpeedMultiplier;
      }

      const maxSpeed = PILOT_WALK_SPEED_PX_PER_SEC * speedMult;
      const targetVx = dirX * maxSpeed;
      const targetVy = dirY * maxSpeed;

      // Aceleración y desaceleración suave del piloto
      const dvx = targetVx - player.vx;
      const dvy = targetVy - player.vy;
      const dvMag = Math.hypot(dvx, dvy);
      let nextVx = targetVx;
      let nextVy = targetVy;
      if (dvMag > 0.001 && dtSec > 0) {
        const rate =
          mag > 0.01
            ? PILOT_MOVEMENT_COMBAT_CONFIG.accelerationPxPerSec2
            : PILOT_MOVEMENT_COMBAT_CONFIG.decelerationPxPerSec2;
        const maxDeltaV = rate * dtSec;
        if (dvMag > maxDeltaV) {
          nextVx = player.vx + (dvx / dvMag) * maxDeltaV;
          nextVy = player.vy + (dvy / dvMag) * maxDeltaV;
        }
      }

      const targetX = player.x + nextVx * dtSec;
      const targetY = player.y + nextVy * dtSec;

      const resolved = resolvePilotStationCollisions(
        player.x,
        player.y,
        targetX,
        targetY,
        PILOT_RADIUS_PX,
        context?.openDoorIds ?? new Set<string>(),
        nextVx,
        nextVy,
        context?.openBreachPassages,
        context?.extraSolidRects
      );

      let pilotFinalX = resolved.x;
      let pilotFinalY = resolved.y;
      let pilotFinalVx = resolved.vx;
      let pilotFinalVy = resolved.vy;
      let pilotSpaceBlockImpacts: readonly SpaceBlockImpactEvent[] =
        EMPTY_SPACE_BLOCK_IMPACTS;

      if (context?.solidPolygons && context.solidPolygons.length > 0) {
        const spaceRes = resolveEntityAgainstSpaceBlocks(
          player.x,
          player.y,
          pilotFinalX,
          pilotFinalY,
          PILOT_RADIUS_PX,
          pilotFinalVx,
          pilotFinalVy,
          context.solidPolygons,
          SPACE_BLOCK_PHYSICS_CONSTANTS.PLAYER_TO_BLOCK_OBSTACLE_SHARE,
          SPACE_BLOCK_PHYSICS_CONSTANTS.BLOCK_CONTACT_KNOCKBACK_IMPULSE
        );
        if (spaceRes.collided) {
          pilotFinalX = spaceRes.x;
          pilotFinalY = spaceRes.y;
          pilotFinalVx = spaceRes.vx;
          pilotFinalVy = spaceRes.vy;
          pilotSpaceBlockImpacts = spaceRes.impacts;
        }
      }

      player.x = Math.round(pilotFinalX * 100) / 100;
      player.y = Math.round(pilotFinalY * 100) / 100;
      player.vx = Math.round(pilotFinalVx * 100) / 100;
      player.vy = Math.round(pilotFinalVy * 100) / 100;
      const currentSpeed = Math.hypot(pilotFinalVx, pilotFinalVy);
      if (currentSpeed > 5) {
        player.hullRotation =
          Math.round(
            normalizeAngleRad(Math.atan2(pilotFinalVy, pilotFinalVx)) * 10000
          ) / 10000;
      }

      if (player.economy) {
        if (player.parryStatus === 'WINDOW_ACTIVE') {
          player.economy.pilotAnimState = 'PARRY';
        } else if (player.economy.pilotIsBlocking) {
          player.economy.pilotAnimState = 'BLOCK';
        } else if (player.economy.pilotAttackCooldownRemainingMs > 0) {
          player.economy.pilotAnimState = 'ATTACK';
        } else if (currentSpeed > 155) {
          player.economy.pilotAnimState = 'RUN';
        } else if (currentSpeed > 12) {
          player.economy.pilotAnimState = 'WALK';
        } else {
          player.economy.pilotAnimState = 'IDLE';
        }
      }

      if (input) {
        player.lastProcessedSeq = input.lastSeq;
      }
      return {
        hitSolidBlockIds: resolved.hitSolidBlockIds ?? EMPTY_SOLID_BLOCK_IDS,
        hitSpaceBlockImpacts: pilotSpaceBlockImpacts,
      };
    }

    // Modo NAVE (SHIP)
    const evo = getEvolutionDefinition(player.currentEvolutionId);
    const speedMultiplier = Math.max(
      0.5,
      (player.effectiveSpeedMultiplier || 1) *
        (player.economy?.activeAuxSpeedMultiplier || 1)
    );
    const worldWidth = context?.worldWidth || ARENA_CONFIG.worldWidth;
    const worldHeight = context?.worldHeight || ARENA_CONFIG.worldHeight;
    const effectiveHullRadius = context?.mecaMovement
      ? context.mecaMovement.hullRadius
      : evo.hull.radius;
    const physicsParams: TankPhysicsWorldParams = {
      movement: context?.mecaMovement
        ? {
            maxSpeed: Math.round(context.mecaMovement.maxSpeed),
            acceleration: Math.round(context.mecaMovement.acceleration),
            drag: evo.movement.drag,
            hullTurnLerp: context.mecaMovement.hullTurnLerp,
          }
        : {
            maxSpeed: Math.round(evo.movement.maxSpeed * speedMultiplier),
            acceleration: Math.round(evo.movement.acceleration * speedMultiplier),
            drag: evo.movement.drag,
            hullTurnLerp: evo.movement.hullTurnLerp,
          },
      aimTurnLerp: PLAYER_BASE_CONFIG.aimTurnLerp,
      hullRadius: effectiveHullRadius,
      worldWidth,
      worldHeight,
    };

    const next = stepTankMovement(
      {
        x: player.x,
        y: player.y,
        vx: player.vx,
        vy: player.vy,
        hullRotation: player.hullRotation,
        aimAngle: player.aimAngle,
      },
      motionInput,
      deltaMs,
      physicsParams
    );

    let finalX = next.x;
    let finalY = next.y;
    let finalVx = next.vx;
    let finalVy = next.vy;
    let shipHitSolidBlockIds: Set<string> | null = null;
    let shipSpaceBlockImpactsMap: Map<string, SpaceBlockImpactEvent> | null = null;

    // Impulso Cinético (tanque base): ráfaga corta en la dirección de movimiento respetando límites y colisiones
    if (context?.kineticBurst) {
      const dtSec = Math.max(0, Math.min(deltaMs, 150)) / 1000;
      const burstVx =
        context.kineticBurst.dirX * context.kineticBurst.speedPxPerSec;
      const burstVy =
        context.kineticBurst.dirY * context.kineticBurst.speedPxPerSec;
      const minBound = evo.hull.radius + 10;
      const totalDist = Math.hypot(burstVx * dtSec, burstVy * dtSec);
      const maxSubStep = Math.max(8, evo.hull.radius * 0.45);
      const subSteps = Math.max(1, Math.ceil(totalDist / maxSubStep));
      const subDtSec = dtSec / subSteps;

      let curX = player.x;
      let curY = player.y;
      let curVx = burstVx;
      let curVy = burstVy;

      for (let stepIdx = 0; stepIdx < subSteps; stepIdx += 1) {
        const prevSubX = curX;
        const prevSubY = curY;
        const nextX = Math.max(
          minBound,
          Math.min(worldWidth - minBound, curX + curVx * subDtSec)
        );
        const nextY = Math.max(
          minBound,
          Math.min(worldHeight - minBound, curY + curVy * subDtSec)
        );
        if (context.stationLayoutActive) {
          const shipCollision = resolveShipStationCollisions(
            prevSubX,
            prevSubY,
            nextX,
            nextY,
            evo.hull.radius,
            curVx,
            curVy,
            { hangarShieldLocked: context.hangarShieldLocked }
          );
          curX = shipCollision.x;
          curY = shipCollision.y;
          curVx = shipCollision.vx;
          curVy = shipCollision.vy;
          if (shipCollision.hitSolidBlockIds && shipCollision.hitSolidBlockIds.length > 0) {
            if (!shipHitSolidBlockIds) shipHitSolidBlockIds = new Set<string>();
            for (const bid of shipCollision.hitSolidBlockIds) {
              shipHitSolidBlockIds.add(bid);
            }
          }
        } else {
          curX = nextX;
          curY = nextY;
        }
        if (context.solidPolygons && context.solidPolygons.length > 0) {
          // Barrido continuo exacto [prevSub -> cur] (anti-tunelización durante Impulso Cinético)
          const polyRes = resolveEntityAgainstSpaceBlocks(
            prevSubX,
            prevSubY,
            curX,
            curY,
            evo.hull.radius,
            curVx,
            curVy,
            context.solidPolygons,
            SPACE_BLOCK_PHYSICS_CONSTANTS.PLAYER_TO_BLOCK_OBSTACLE_SHARE,
            SPACE_BLOCK_PHYSICS_CONSTANTS.BLOCK_CONTACT_KNOCKBACK_IMPULSE
          );
          if (polyRes.collided) {
            curX = polyRes.x;
            curY = polyRes.y;
            curVx = polyRes.vx;
            curVy = polyRes.vy;
            if (polyRes.impacts.length > 0) {
              if (!shipSpaceBlockImpactsMap) {
                shipSpaceBlockImpactsMap = new Map<string, SpaceBlockImpactEvent>();
              }
              for (const imp of polyRes.impacts) {
                const prevImp = shipSpaceBlockImpactsMap.get(imp.blockId);
                if (prevImp) {
                  shipSpaceBlockImpactsMap.set(imp.blockId, {
                    blockId: imp.blockId,
                    normalX: imp.normalX,
                    normalY: imp.normalY,
                    blockDeltaX: prevImp.blockDeltaX + imp.blockDeltaX,
                    blockDeltaY: prevImp.blockDeltaY + imp.blockDeltaY,
                    blockImpulseVx: imp.blockImpulseVx,
                    blockImpulseVy: imp.blockImpulseVy,
                  });
                } else {
                  shipSpaceBlockImpactsMap.set(imp.blockId, imp);
                }
              }
            }
          }
        }
      }

      finalX = Math.max(minBound, Math.min(worldWidth - minBound, curX));
      finalY = Math.max(minBound, Math.min(worldHeight - minBound, curY));
      finalVx = curVx;
      finalVy = curVy;
    } else {
      if (context?.stationLayoutActive) {
        // En modo estación Aegis-Hex, la nave atraviesa el Escudo Magnético Sur hacia el Hangar
        // solo cuando está desbloqueado; si la Campaña lo mantiene sellado, bloquea físicamente el paso.
        const shipCollision = resolveShipStationCollisions(
          player.x,
          player.y,
          finalX,
          finalY,
          evo.hull.radius,
          finalVx,
          finalVy,
          { hangarShieldLocked: context.hangarShieldLocked }
        );
        finalX = shipCollision.x;
        finalY = shipCollision.y;
        finalVx = shipCollision.vx;
        finalVy = shipCollision.vy;
        if (shipCollision.hitSolidBlockIds && shipCollision.hitSolidBlockIds.length > 0) {
          if (!shipHitSolidBlockIds) shipHitSolidBlockIds = new Set<string>();
          for (const bid of shipCollision.hitSolidBlockIds) {
            shipHitSolidBlockIds.add(bid);
          }
        }
      }
      if (context?.solidPolygons && context.solidPolygons.length > 0) {
        const polyRes = resolveEntityAgainstSpaceBlocks(
          player.x,
          player.y,
          finalX,
          finalY,
          evo.hull.radius,
          finalVx,
          finalVy,
          context.solidPolygons,
          SPACE_BLOCK_PHYSICS_CONSTANTS.PLAYER_TO_BLOCK_OBSTACLE_SHARE,
          SPACE_BLOCK_PHYSICS_CONSTANTS.BLOCK_CONTACT_KNOCKBACK_IMPULSE
        );
        if (polyRes.collided) {
          finalX = polyRes.x;
          finalY = polyRes.y;
          finalVx = polyRes.vx;
          finalVy = polyRes.vy;
          if (polyRes.impacts.length > 0) {
            if (!shipSpaceBlockImpactsMap) {
              shipSpaceBlockImpactsMap = new Map<string, SpaceBlockImpactEvent>();
            }
            for (const imp of polyRes.impacts) {
              shipSpaceBlockImpactsMap.set(imp.blockId, imp);
            }
          }
        }
      }
    }

    // Cuantizar ligeramente para ahorrar ancho de banda de parches binarios sin perder suavidad
    player.x = Math.round(finalX * 100) / 100;
    player.y = Math.round(finalY * 100) / 100;
    player.vx = Math.round(finalVx * 100) / 100;
    player.vy = Math.round(finalVy * 100) / 100;
    player.hullRotation = Math.round(next.hullRotation * 10000) / 10000;
    player.aimAngle = Math.round(next.aimAngle * 10000) / 10000;

    // Mantener la transformada de la nave sincronizada mientras se pilota
    player.shipX = player.x;
    player.shipY = player.y;
    player.shipRotation = player.hullRotation;

    if (input) {
      player.lastProcessedSeq = input.lastSeq;
    }
    return {
      hitSolidBlockIds: shipHitSolidBlockIds
        ? Array.from(shipHitSolidBlockIds)
        : EMPTY_SOLID_BLOCK_IDS,
      hitSpaceBlockImpacts: shipSpaceBlockImpactsMap
        ? Array.from(shipSpaceBlockImpactsMap.values())
        : EMPTY_SPACE_BLOCK_IMPACTS,
    };
  }

  public clear(): void {
    this.inputsBySessionId.clear();
  }
}
