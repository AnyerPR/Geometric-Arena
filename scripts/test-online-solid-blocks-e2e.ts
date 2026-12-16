/**
 * PRUEBA INTEGRADA REAL CLIENTE-SERVIDOR (E2E LIVE WEBSOCKET) — FÍSICA DE BLOQUES SÓLIDOS EN ONLINE
 *
 * Levanta un servidor Colyseus REAL (`ArenaRoom` a 30 Hz + parches de esquema a 20 Hz)
 * y conecta clientes WebSocket REALES (`@colyseus/sdk`) ejecutando el bucle real de predicción,
 * reconciliación y sincronización visual a 60 Hz (`OnlineClientReconciliation.ts`, el mismo
 * módulo que ejecuta `OnlineArenaScene.ts`).
 *
 * Valida en vivo (SIN mocks ni pruebas aisladas):
 *   A. ONLINE Aegis-Hex (`stationLayoutActive = true`):
 *      1. Nave vs Bloque Cuadrado (`SQUARE`) a velocidad normal
 *      2. Nave vs Bloque Triángulo (`TRIANGLE`) y Pentágono (`PENTAGON`) a velocidad normal
 *      3. Nave con Impulso Cinético (`ACTIVATE_ABILITY` real por WebSocket) vs bloque
 *      4. Bloque espacial en deriva chocando contra nave estacionaria (30 Hz `stepWorld`)
 *      5. Contacto repetido + cooldown de daño por bloque (sin daño infinito ni ruptura de separación)
 *      6. Reconciliación adversaria + prueba de cero solapamiento visual tras retroceso
 *      7. Piloto a pie + Dodge (`isDodgeJustPressed`) vs bloque interior del Hangar y bloque exterior
 *      8. Proyectiles aliados (disparo real por WebSocket) y enemigos vs bloque (0 XP enemigo)
 *   B. ONLINE Clásico / PVP (`stationMode: false` -> `stationLayoutActive = false`):
 *      9. Nave vs bloque espacial + Impulso Cinético + reconciliación en modo Clásico/PVP
 */

import http from 'node:http';
import { matchMaker } from 'colyseus';
import { Client, type Room } from '@colyseus/sdk';
import { createHttpApp } from '../server/http/createHttpApp';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import { loadServerConfig } from '../server/config/ServerConfig';
import {
  type ArenaRoomState,
  type PolygonSchema,
  setInitialProtectionRemainingMs,
} from '../server/schema/ArenaRoomState';
import { type ArenaRoom } from '../server/rooms/ArenaRoom';
import {
  ARENA_ROOM_NAME,
  PHASE1_MESSAGE_TYPES,
  type PlayerControlMode,
} from '../shared/protocol/GameProtocol';
import { ENEMY_ARCHETYPES } from '../shared/config/EnemyConfig';
import { POLYGON_ARCHETYPES } from '../shared/config/PolygonConfig';
import { type PolygonType } from '../shared/types/SimulationTypes';
import {
  EVOLUTION_DEFINITIONS,
  INITIAL_EVOLUTION_ID,
} from '../shared/config/EvolutionConfig';
import { PLAYER_BASE_CONFIG } from '../shared/config/PlayerConfig';
import {
  PILOT_RADIUS_PX,
  STATION_INTERIOR_SOLID_BLOCKS,
} from '../shared/config/SpaceStationConfig';
import {
  type TankKinematicsState,
  type TankPhysicsWorldParams,
} from '../shared/math/PlayerPhysicsMath';
import { type SpaceBlockObstacle } from '../shared/math/SolidBlockPhysics';
import {
  reconcileOnlinePredictionState,
  resolveOnlinePolygonVisualSync,
  stepOnlinePredictedKinematics,
  type OnlineKineticBurstSnapshot,
  type OnlinePendingInput,
  type OnlineSolidCollisionContext,
} from '../shared/math/OnlineClientReconciliation';

let passed = 0;
let failed = 0;

function assert(condition: boolean, label: string, detail?: string): void {
  if (condition) {
    passed += 1;
    console.log(`  [PASS] ${label}${detail ? ` (${detail})` : ''}`);
  } else {
    failed += 1;
    console.error(`  [FAIL] ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs: number,
  pollMs: number = 25
): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await sleep(pollMs);
  }
  return predicate();
}

function getPolygonSpec(polygonType: string) {
  return (
    POLYGON_ARCHETYPES[polygonType as PolygonType] ?? POLYGON_ARCHETYPES.SQUARE
  );
}

function getShipPhysicsParams(
  worldWidth: number,
  worldHeight: number
): TankPhysicsWorldParams {
  const evo =
    EVOLUTION_DEFINITIONS.find((def) => def.id === INITIAL_EVOLUTION_ID) ??
    EVOLUTION_DEFINITIONS[0];
  return {
    movement: {
      maxSpeed: evo.movement.maxSpeed,
      acceleration: evo.movement.acceleration,
      drag: evo.movement.drag,
      hullTurnLerp: evo.movement.hullTurnLerp,
    },
    aimTurnLerp: PLAYER_BASE_CONFIG.aimTurnLerp,
    hullRadius: evo.hull.radius,
    worldWidth,
    worldHeight,
  };
}

function clearInitialProtectionOnLiveRoom(
  serverRoom: ArenaRoom,
  sessionId: string
): void {
  const rt = (serverRoom as any).progression?.runtimeBySession?.get(sessionId);
  if (rt) {
    rt.hasGrantedInitialEntryProtection = true;
    rt.initialProtectionRemainingPreciseMs = 0;
  }
  setInitialProtectionRemainingMs(serverRoom.state, sessionId, 0);
  const srvPlayer = serverRoom.state.players.get(sessionId);
  if (srvPlayer) {
    srvPlayer.abilityCooldownRemainingMs = 0;
  }
}

/**
 * Simulador de cliente ONLINE a 60 Hz idéntico al pipeline de `OnlineArenaScene.ts`:
 *  - Envía `PLAYER_INPUT` por WebSocket real a 30 Hz con el `dtMs` real transcurrido
 *  - Ejecuta `stepOnlinePredictedKinematics` + `reconcileOnlinePredictionState` cada ~16 ms
 *  - Actualiza la posición visual de cada bloque mediante `resolveOnlinePolygonVisualSync`
 *  - Audita frame a frame la penetración física (servidor y cliente) y el solapamiento visual
 */
class LiveOnlineClientDriver {
  public predicted: TankKinematicsState;
  public cachedAuthTarget: TankKinematicsState | null = null;
  public pendingInputs: OnlinePendingInput[] = [];
  public seq: number = 0;
  public lastSeenServerSig: string = '';
  public lastInputSendMs: number = 0;
  public kineticBurst: OnlineKineticBurstSnapshot | null = null;
  public kineticBurstUntilMs: number = 0;
  public visualPolygons = new Map<string, { x: number; y: number }>();

  public maxClientPhysicalPenetrationPx: number = 0;
  public maxServerPhysicalPenetrationPx: number = 0;
  public maxClientVisualOverlapPx: number = 0;
  public reconciliationClamps: number = 0;
  public visualOverlapPreventSnaps: number = 0;
  public samplesCollected: number = 0;

  constructor(
    private readonly clientRoom: Room<any>,
    private readonly serverRoom: ArenaRoom
  ) {
    const p = this.clientRoom.state.players.get(this.clientRoom.sessionId);
    this.predicted = {
      x: p.x,
      y: p.y,
      vx: p.vx,
      vy: p.vy,
      hullRotation: p.hullRotation,
      aimAngle: p.aimAngle,
    };
    this.syncVisualPolygonsImmediate();
  }

  public resetMetricsAndSyncToServer(): void {
    const srvP = this.serverRoom.state.players.get(this.clientRoom.sessionId)!;
    this.predicted = {
      x: srvP.x,
      y: srvP.y,
      vx: srvP.vx,
      vy: srvP.vy,
      hullRotation: srvP.hullRotation,
      aimAngle: srvP.aimAngle,
    };
    this.cachedAuthTarget = null;
    this.pendingInputs.length = 0;
    this.lastSeenServerSig = '';
    this.kineticBurst = null;
    this.kineticBurstUntilMs = 0;
    this.maxClientPhysicalPenetrationPx = 0;
    this.maxServerPhysicalPenetrationPx = 0;
    this.maxClientVisualOverlapPx = 0;
    this.reconciliationClamps = 0;
    this.visualOverlapPreventSnaps = 0;
    this.samplesCollected = 0;
    this.syncVisualPolygonsImmediate();
  }

  public syncVisualPolygonsImmediate(): void {
    this.visualPolygons.clear();
    this.clientRoom.state.polygons.forEach((poly: any, id: string) => {
      this.visualPolygons.set(id, { x: poly.x, y: poly.y });
    });
  }

  public triggerKineticBurst(dirX: number, dirY: number, nowMs: number): void {
    const mag = Math.hypot(dirX, dirY) || 1;
    this.kineticBurst = {
      dirX: dirX / mag,
      dirY: dirY / mag,
      speedPxPerSec: 1200,
    };
    this.kineticBurstUntilMs = nowMs + 280;
    this.clientRoom.send(PHASE1_MESSAGE_TYPES.ACTIVATE_ABILITY, {
      moveX: dirX / mag,
      moveY: dirY / mag,
    });
  }

  private buildClientSpaceBlocks(): SpaceBlockObstacle[] {
    const blocks: SpaceBlockObstacle[] = [];
    this.clientRoom.state.polygons.forEach((poly: any, id: string) => {
      if (poly.hp > 0) {
        const spec = getPolygonSpec(poly.polygonType);
        blocks.push({
          id,
          x: poly.x,
          y: poly.y,
          radius: spec.radius,
        });
      }
    });
    return blocks;
  }

  public async runLoop(params: {
    readonly durationMs: number;
    readonly trackedBlockId?: string;
    readonly getInput: (elapsedMs: number) => {
      moveX: number;
      moveY: number;
      aimAngle: number;
      isPrimaryFirePressed?: boolean;
      isDodgeJustPressed?: boolean;
    };
    readonly onTick?: (elapsedMs: number, nowMs: number) => void;
  }): Promise<void> {
    const startMs = Date.now();
    this.lastInputSendMs = startMs;
    const inputIntervalMs = 33;
    let prevFrameMs = startMs;

    while (Date.now() - startMs < params.durationMs) {
      await sleep(16);
      const nowMs = Date.now();
      const elapsedMs = nowMs - startMs;
      const frameDtMs = Math.min(50, Math.max(8, nowMs - prevFrameMs));
      prevFrameMs = nowMs;

      params.onTick?.(elapsedMs, nowMs);

      const cliPlayer = this.clientRoom.state.players.get(this.clientRoom.sessionId);
      const srvPlayer = this.serverRoom.state.players.get(this.clientRoom.sessionId);
      if (!cliPlayer || !srvPlayer) continue;

      const mode = cliPlayer.controlMode as PlayerControlMode;
      const input = params.getInput(elapsedMs);
      const activeBurst =
        this.kineticBurst && nowMs < this.kineticBurstUntilMs ? this.kineticBurst : null;

      const physicsParams = getShipPhysicsParams(
        this.clientRoom.state.worldWidth,
        this.clientRoom.state.worldHeight
      );
      const clientBlocks = this.buildClientSpaceBlocks();
      const ctx: OnlineSolidCollisionContext = {
        worldWidth: this.clientRoom.state.worldWidth,
        worldHeight: this.clientRoom.state.worldHeight,
        stationLayoutActive: Boolean(this.clientRoom.state.stationLayoutActive),
        hangarShieldLocked: Boolean(this.clientRoom.state.hangarShieldLocked),
        openDoorIds: new Set<string>(),
        spaceBlocks: clientBlocks,
      };
      const pilotFlags = {
        pilotIncapacitated: Boolean(cliPlayer.pilotIncapacitated),
        pilotDodgeRemainingMs: Number(cliPlayer.pilotDodgeRemainingMs ?? 0),
        pilotIsBlocking: Boolean(cliPlayer.pilotIsBlocking),
        pilotAttackCooldownRemainingMs: Number(cliPlayer.pilotAttackCooldownRemainingMs ?? 0),
      };

      // 1. Predicción local a 60 Hz
      this.predicted = stepOnlinePredictedKinematics(
        this.predicted,
        {
          moveX: input.moveX,
          moveY: input.moveY,
          aimAngle: input.aimAngle,
        },
        frameDtMs,
        physicsParams,
        mode,
        ctx,
        activeBurst,
        pilotFlags
      );

      // 2. Envío WebSocket a 30 Hz con dtMs real transcurrido (idéntico a OnlineArenaScene)
      if (nowMs - this.lastInputSendMs >= inputIntervalMs || input.isDodgeJustPressed) {
        const realDtMs = Math.min(100, Math.max(8, nowMs - this.lastInputSendMs));
        this.lastInputSendMs = nowMs;
        this.seq += 1;
        this.clientRoom.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, {
          seq: this.seq,
          moveX: input.moveX,
          moveY: input.moveY,
          aimAngle: input.aimAngle,
          isPrimaryFirePressed: Boolean(input.isPrimaryFirePressed),
          isSecondaryFirePressed: false,
          isDodgeJustPressed: Boolean(input.isDodgeJustPressed),
        });
        this.pendingInputs.push({
          seq: this.seq,
          mode,
          moveX: input.moveX,
          moveY: input.moveY,
          aimAngle: input.aimAngle,
          dtMs: realDtMs,
          kineticBurst: activeBurst ? { ...activeBurst } : null,
        });
        if (this.pendingInputs.length > 90) {
          this.pendingInputs.splice(0, this.pendingInputs.length - 90);
        }
      }

      // 3. Reconciliación ONLINE (con parches reales Colyseus a 20 Hz)
      const trackedClientPoly = params.trackedBlockId
        ? this.clientRoom.state.polygons.get(params.trackedBlockId)
        : undefined;
      const sig = `${cliPlayer.lastProcessedSeq}|${Math.round(cliPlayer.x * 10)}|${Math.round(cliPlayer.y * 10)}|${Math.round(cliPlayer.vx * 10)}|${Math.round(cliPlayer.vy * 10)}|${cliPlayer.controlMode}|${trackedClientPoly ? `${Math.round(trackedClientPoly.x * 10)},${Math.round(trackedClientPoly.y * 10)}` : ''}`;
      const hasNewServerState = sig !== this.lastSeenServerSig;
      if (hasNewServerState) {
        this.lastSeenServerSig = sig;
      }

      const rec = reconcileOnlinePredictionState({
        currentPredicted: this.predicted,
        serverState: {
          x: cliPlayer.x,
          y: cliPlayer.y,
          vx: cliPlayer.vx,
          vy: cliPlayer.vy,
          hullRotation: cliPlayer.hullRotation,
          aimAngle: cliPlayer.aimAngle,
          lastProcessedSeq: cliPlayer.lastProcessedSeq,
          controlMode: mode,
        },
        pendingInputs: this.pendingInputs,
        hasNewServerState,
        cachedAuthoritativeTarget: this.cachedAuthTarget,
        currentFrameInput: {
          moveX: input.moveX,
          moveY: input.moveY,
          aimAngle: input.aimAngle,
        },
        currentFrameKineticBurst: activeBurst,
        frameDtMs,
        physicsParams,
        ctx,
        pilotFlags,
      });

      this.predicted = rec.predicted;
      this.cachedAuthTarget = rec.cachedAuthoritativeTarget;
      if (rec.clampedBySolid) {
        this.reconciliationClamps += 1;
      }

      // 4. Sincronización visual de bloques (idéntica a OnlineArenaScene `!isLocalOfflineVisual`)
      const entityRadius = mode === 'PILOT' ? PILOT_RADIUS_PX : physicsParams.hullRadius;
      const dtSec = frameDtMs / 1000;
      this.clientRoom.state.polygons.forEach((poly: any, id: string) => {
        const curVis = this.visualPolygons.get(id) ?? { x: poly.x, y: poly.y };
        const polyRadius = getPolygonSpec(poly.polygonType).radius;
        const synced = resolveOnlinePolygonVisualSync({
          currentVisualX: curVis.x,
          currentVisualY: curVis.y,
          serverX: poly.x,
          serverY: poly.y,
          polyRadius,
          dtSec,
          localEntityX: this.predicted.x,
          localEntityY: this.predicted.y,
          localEntityRadius: entityRadius,
        });
        this.visualPolygons.set(id, { x: synced.x, y: synced.y });
        if (synced.snappedToAvoidVisualOverlap) {
          this.visualOverlapPreventSnaps += 1;
        }
      });

      // 5. Auditoría de penetración real (servidor físico, cliente físico y visual renderizada)
      if (params.trackedBlockId) {
        const cliPoly = this.clientRoom.state.polygons.get(params.trackedBlockId);
        const srvPoly = this.serverRoom.state.polygons.get(params.trackedBlockId);
        if (cliPoly && cliPoly.hp > 0) {
          const polyRadius = getPolygonSpec(cliPoly.polygonType).radius;
          const minDist = entityRadius + polyRadius;
          const cliPhysDist = Math.hypot(this.predicted.x - cliPoly.x, this.predicted.y - cliPoly.y);
          const cliPen = Math.max(0, minDist - cliPhysDist);
          if (cliPen > this.maxClientPhysicalPenetrationPx) {
            this.maxClientPhysicalPenetrationPx = cliPen;
          }

          const vis = this.visualPolygons.get(params.trackedBlockId);
          if (vis) {
            const visDist = Math.hypot(this.predicted.x - vis.x, this.predicted.y - vis.y);
            const visPen = Math.max(0, minDist - visDist);
            if (visPen > this.maxClientVisualOverlapPx) {
              this.maxClientVisualOverlapPx = visPen;
            }
          }
        }
        if (srvPoly && srvPoly.hp > 0) {
          const srvRadius =
            srvPlayer.controlMode === 'PILOT' ? PILOT_RADIUS_PX : physicsParams.hullRadius;
          const polyRadius = getPolygonSpec(srvPoly.polygonType).radius;
          const minDist = srvRadius + polyRadius;
          const srvDist = Math.hypot(srvPlayer.x - srvPoly.x, srvPlayer.y - srvPoly.y);
          const srvPen = Math.max(0, minDist - srvDist);
          if (srvPen > this.maxServerPhysicalPenetrationPx) {
            this.maxServerPhysicalPenetrationPx = srvPen;
          }
        }
        this.samplesCollected += 1;
      }
    }
  }
}

function clearSurroundingArena(
  state: ArenaRoomState,
  centerX: number,
  centerY: number,
  clearRadius: number
): void {
  const polyIdsToRemove: string[] = [];
  state.polygons.forEach((poly, id) => {
    if (Math.hypot(poly.x - centerX, poly.y - centerY) < clearRadius) {
      polyIdsToRemove.push(id);
    }
  });
  for (const id of polyIdsToRemove) {
    state.polygons.delete(id);
  }
  const enemyIdsToRemove: string[] = [];
  state.enemies.forEach((enemy, id) => {
    if (Math.hypot(enemy.x - centerX, enemy.y - centerY) < clearRadius) {
      enemyIdsToRemove.push(id);
    }
  });
  for (const id of enemyIdsToRemove) {
    state.enemies.delete(id);
  }
}

function spawnControlledBlock(
  serverRoom: ArenaRoom,
  id: string,
  polygonType: PolygonType,
  x: number,
  y: number,
  vx: number = 0,
  vy: number = 0,
  hpOverride?: number
): PolygonSchema {
  return (serverRoom as any).worldSimulation.spawnPolygonForSimulation(
    serverRoom.state,
    polygonType,
    x,
    y,
    {
      id,
      vx,
      vy,
      hp: hpOverride,
    }
  );
}

async function runSuiteA_OnlineAegisHex(wsUrl: string): Promise<void> {
  console.log('\n=== BLOQUE A: ONLINE AEGIS-HEX (LIVE WEBSOCKET + COLYSEUS 30Hz + RECONCILIACIÓN 60Hz) ===');
  const client = new Client(wsUrl);
  const clientRoom = await client.create<any>(ARENA_ROOM_NAME, {
    playerName: 'PilotoE2E',
    stationMode: true,
    disableCampaignDiskPersistence: true,
  });
  clientRoom.onMessage('*', () => {});

  clientRoom.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
  const started = await waitForCondition(() => clientRoom.state.phase === 'IN_GAME', 3000);
  assert(started, 'A0. Sala ONLINE Aegis-Hex creada e iniciada en fase IN_GAME vía WebSocket real');

  const serverRoom = (await matchMaker.getLocalRoomById(clientRoom.roomId)) as ArenaRoom;
  assert(Boolean(serverRoom), 'A0b. Instancia ArenaRoom viva accesible para inspección de autoridad');

  const srvPlayer = serverRoom.state.players.get(clientRoom.sessionId)!;
  clearInitialProtectionOnLiveRoom(serverRoom, clientRoom.sessionId);
  await waitForCondition(
    () => (clientRoom.state.initialProtectionBySessionId?.get(clientRoom.sessionId) ?? 0) === 0,
    2000
  );

  const driver = new LiveOnlineClientDriver(clientRoom, serverRoom);

  // Coordenadas exteriores despejadas lejos de la estación Aegis-Hex (centro 3200,3200, radio ~1850)
  const testBaseX = 760;
  const testBaseY = 760;

  // ---------------------------------------------------------------------------
  // E2E-1 y E2E-2: Nave vs SQUARE, TRIANGLE y PENTAGON a velocidad normal
  // ---------------------------------------------------------------------------
  const blockKinds: readonly { kind: PolygonType; expectedDmg: number; testId: string }[] = [
    { kind: 'SQUARE', expectedDmg: POLYGON_ARCHETYPES.SQUARE.contactDamage, testId: 'E2E-1' },
    { kind: 'TRIANGLE', expectedDmg: POLYGON_ARCHETYPES.TRIANGLE.contactDamage, testId: 'E2E-2a' },
    { kind: 'PENTAGON', expectedDmg: POLYGON_ARCHETYPES.PENTAGON.contactDamage, testId: 'E2E-2b' },
  ];

  for (const spec of blockKinds) {
    clearSurroundingArena(serverRoom.state, testBaseX, testBaseY, 900);
    srvPlayer.controlMode = 'SHIP';
    srvPlayer.x = testBaseX;
    srvPlayer.y = testBaseY;
    srvPlayer.vx = 0;
    srvPlayer.vy = 0;
    srvPlayer.shipCurrentHp = srvPlayer.shipMaxHp;
    srvPlayer.currentHp = srvPlayer.shipMaxHp;
    const blockId = `e2e_${spec.kind.toLowerCase()}`;
    const blockStartX = testBaseX + 115;
    const block = spawnControlledBlock(
      serverRoom,
      blockId,
      spec.kind,
      blockStartX,
      testBaseY,
      0,
      0,
      5000
    );

    await waitForCondition(() => Boolean(clientRoom.state.polygons.get(blockId)), 1500);
    await sleep(60);
    driver.resetMetricsAndSyncToServer();

    const hpBefore = srvPlayer.shipCurrentHp;
    const shipBeforeX = srvPlayer.x;

    await driver.runLoop({
      durationMs: 850,
      trackedBlockId: blockId,
      getInput: () => ({ moveX: 1, moveY: 0, aimAngle: 0 }),
    });

    const hpAfter = srvPlayer.shipCurrentHp;
    const damageTaken = hpBefore - hpAfter;
    const blockPushDx = block.x - blockStartX;
    const cliPoly = clientRoom.state.polygons.get(blockId);
    const cliVis = driver.visualPolygons.get(blockId);

    console.log(
      `    [TRACE ${spec.testId} ${spec.kind}] shipSrv=(${shipBeforeX.toFixed(1)}->${srvPlayer.x.toFixed(1)}) ` +
        `shipCli=(${driver.predicted.x.toFixed(1)}) blockSrv=(${blockStartX.toFixed(1)}->${block.x.toFixed(1)}, +${blockPushDx.toFixed(1)}px) ` +
        `blockVis=(${cliVis?.x.toFixed(1)}) hp=(${hpBefore}->${hpAfter}, -${damageTaken}) ` +
        `maxPenSrv=${driver.maxServerPhysicalPenetrationPx.toFixed(2)}px maxPenCli=${driver.maxClientPhysicalPenetrationPx.toFixed(2)}px ` +
        `maxVisOverlap=${driver.maxClientVisualOverlapPx.toFixed(2)}px visSnaps=${driver.visualOverlapPreventSnaps}`
    );

    assert(
      srvPlayer.x < block.x &&
        driver.predicted.x < (cliPoly?.x ?? block.x) &&
        driver.maxServerPhysicalPenetrationPx <= 2.0 &&
        driver.maxClientPhysicalPenetrationPx <= 2.5 &&
        driver.maxClientVisualOverlapPx <= 2.5,
      `${spec.testId}. Nave ONLINE vs ${spec.kind}: jamás atraviesa ni solapa visualmente (servidor y cliente)`,
      `srvPen=${driver.maxServerPhysicalPenetrationPx.toFixed(2)}px, cliPen=${driver.maxClientPhysicalPenetrationPx.toFixed(2)}px, visOverlap=${driver.maxClientVisualOverlapPx.toFixed(2)}px`
    );

    assert(
      blockPushDx > 8 && damageTaken >= spec.expectedDmg,
      `${spec.testId}b. Nave ONLINE vs ${spec.kind}: bloque empujado físicamente y daño de contacto aplicado`,
      `pushDx=+${blockPushDx.toFixed(1)}px, dmg=${damageTaken} (esperado >=${spec.expectedDmg})`
    );
  }

  // ---------------------------------------------------------------------------
  // E2E-3: Nave con Impulso Cinético (ACTIVATE_ABILITY real) vs SQUARE
  // ---------------------------------------------------------------------------
  {
    clearSurroundingArena(serverRoom.state, testBaseX, testBaseY, 900);
    srvPlayer.controlMode = 'SHIP';
    srvPlayer.x = testBaseX;
    srvPlayer.y = testBaseY;
    srvPlayer.vx = 0;
    srvPlayer.vy = 0;
    srvPlayer.shipCurrentHp = srvPlayer.shipMaxHp;
    srvPlayer.currentHp = srvPlayer.shipMaxHp;
    srvPlayer.abilityCooldownRemainingMs = 0;
    const blockId = 'e2e_kinetic_square';
    const blockStartX = testBaseX + 100;
    const block = spawnControlledBlock(
      serverRoom,
      blockId,
      'SQUARE',
      blockStartX,
      testBaseY,
      0,
      0,
      5000
    );

    await waitForCondition(() => Boolean(clientRoom.state.polygons.get(blockId)), 1500);
    await sleep(60);
    driver.resetMetricsAndSyncToServer();

    let burstTriggered = false;
    await driver.runLoop({
      durationMs: 750,
      trackedBlockId: blockId,
      getInput: () => ({ moveX: 1, moveY: 0, aimAngle: 0 }),
      onTick: (elapsedMs, nowMs) => {
        if (!burstTriggered && elapsedMs >= 60) {
          burstTriggered = true;
          driver.triggerKineticBurst(1, 0, nowMs);
        }
      },
    });

    const pushDx = block.x - blockStartX;
    const cliPoly = clientRoom.state.polygons.get(blockId);
    console.log(
      `    [TRACE E2E-3 KINETIC] abilCount=${srvPlayer.abilityActivationsCount} shipSrvX=${srvPlayer.x.toFixed(1)} ` +
        `shipCliX=${driver.predicted.x.toFixed(1)} blockSrvX=${block.x.toFixed(1)} (+${pushDx.toFixed(1)}px) ` +
        `maxPenSrv=${driver.maxServerPhysicalPenetrationPx.toFixed(2)}px maxPenCli=${driver.maxClientPhysicalPenetrationPx.toFixed(2)}px ` +
        `maxVisOverlap=${driver.maxClientVisualOverlapPx.toFixed(2)}px`
    );

    assert(
      srvPlayer.abilityActivationsCount >= 1 &&
        srvPlayer.x < block.x &&
        driver.predicted.x < (cliPoly?.x ?? block.x) &&
        driver.maxServerPhysicalPenetrationPx <= 2.5 &&
        driver.maxClientPhysicalPenetrationPx <= 3.0 &&
        driver.maxClientVisualOverlapPx <= 3.0 &&
        pushDx > 20,
      'E2E-3. Impulso Cinético ONLINE por WebSocket: cero tunelización, empuje real y reconciliación limpia',
      `abil=${srvPlayer.abilityActivationsCount}, push=+${pushDx.toFixed(1)}px, srvPen=${driver.maxServerPhysicalPenetrationPx.toFixed(2)}px, cliPen=${driver.maxClientPhysicalPenetrationPx.toFixed(2)}px`
    );
  }

  // ---------------------------------------------------------------------------
  // E2E-4: Bloque en deriva chocando contra nave estacionaria (30 Hz stepWorld)
  // ---------------------------------------------------------------------------
  {
    clearSurroundingArena(serverRoom.state, testBaseX, testBaseY, 900);
    srvPlayer.controlMode = 'SHIP';
    srvPlayer.x = testBaseX;
    srvPlayer.y = testBaseY;
    srvPlayer.vx = 0;
    srvPlayer.vy = 0;
    srvPlayer.shipCurrentHp = srvPlayer.shipMaxHp;
    srvPlayer.currentHp = srvPlayer.shipMaxHp;
    const blockId = 'e2e_drifting_pentagon';
    const blockStartX = testBaseX + 150;
    const block = spawnControlledBlock(
      serverRoom,
      blockId,
      'PENTAGON',
      blockStartX,
      testBaseY,
      -260, // Deriva real en polygonMotion hacia la nave quieta
      0,
      5000
    );

    await waitForCondition(() => Boolean(clientRoom.state.polygons.get(blockId)), 1500);
    await sleep(40);
    driver.resetMetricsAndSyncToServer();
    const hpBefore = srvPlayer.shipCurrentHp;

    await driver.runLoop({
      durationMs: 900,
      trackedBlockId: blockId,
      getInput: () => ({ moveX: 0, moveY: 0, aimAngle: 0 }),
    });

    const dmg = hpBefore - srvPlayer.shipCurrentHp;
    const motion = (serverRoom as any).worldSimulation.polygonMotion.get(blockId);
    console.log(
      `    [TRACE E2E-4 DRIFT] shipSrvX=${srvPlayer.x.toFixed(1)} blockSrvX=(${blockStartX.toFixed(1)}->${block.x.toFixed(1)}) ` +
        `blockMotionVx=${motion?.vx?.toFixed(1)} dmg=${dmg} maxPenSrv=${driver.maxServerPhysicalPenetrationPx.toFixed(2)}px ` +
        `maxPenCli=${driver.maxClientPhysicalPenetrationPx.toFixed(2)}px`
    );

    assert(
      srvPlayer.x < block.x &&
        dmg >= POLYGON_ARCHETYPES.PENTAGON.contactDamage &&
        driver.maxServerPhysicalPenetrationPx <= 2.5 &&
        driver.maxClientPhysicalPenetrationPx <= 3.0,
      'E2E-4. Bloque en deriva contra nave quieta ONLINE (30 Hz): rebote sólido, daño de contacto y sin atravesamiento',
      `dmg=${dmg}, blockVx=${motion?.vx?.toFixed(1)}, srvPen=${driver.maxServerPhysicalPenetrationPx.toFixed(2)}px`
    );
  }

  // ---------------------------------------------------------------------------
  // E2E-5: Contacto repetido y cooldown de daño por bloque (1.45s)
  // ---------------------------------------------------------------------------
  {
    clearSurroundingArena(serverRoom.state, testBaseX, testBaseY, 900);
    srvPlayer.controlMode = 'SHIP';
    srvPlayer.x = testBaseX;
    srvPlayer.y = testBaseY;
    srvPlayer.vx = 0;
    srvPlayer.vy = 0;
    srvPlayer.shipCurrentHp = srvPlayer.shipMaxHp;
    srvPlayer.currentHp = srvPlayer.shipMaxHp;
    const blockId = 'e2e_cooldown_pentagon';
    const block = spawnControlledBlock(
      serverRoom,
      blockId,
      'PENTAGON',
      testBaseX + 95,
      testBaseY,
      0,
      0,
      9000
    );

    await waitForCondition(() => Boolean(clientRoom.state.polygons.get(blockId)), 1500);
    await sleep(60);
    driver.resetMetricsAndSyncToServer();

    let prevHp = srvPlayer.shipCurrentHp;
    const hitTimestamps: number[] = [];

    await driver.runLoop({
      durationMs: 1450,
      trackedBlockId: blockId,
      getInput: () => ({ moveX: 1, moveY: 0, aimAngle: 0 }),
      onTick: (elapsedMs) => {
        if (srvPlayer.shipCurrentHp < prevHp) {
          hitTimestamps.push(elapsedMs);
          prevHp = srvPlayer.shipCurrentHp;
        }
      },
    });

    const cooldownCfg = POLYGON_ARCHETYPES.PENTAGON.contactCooldownMs;
    const minHitGapMs =
      hitTimestamps.length >= 2
        ? Math.min(...hitTimestamps.slice(1).map((t, idx) => t - hitTimestamps[idx]))
        : 0;
    console.log(
      `    [TRACE E2E-5 COOLDOWN] hits=${hitTimestamps.length} timestamps=[${hitTimestamps.join(',')}ms] ` +
        `minGap=${minHitGapMs}ms cooldownCfg=${cooldownCfg}ms ` +
        `maxPenSrv=${driver.maxServerPhysicalPenetrationPx.toFixed(2)}px maxPenCli=${driver.maxClientPhysicalPenetrationPx.toFixed(2)}px`
    );

    assert(
      hitTimestamps.length >= 2 &&
        hitTimestamps.length <= 4 &&
        minHitGapMs >= cooldownCfg - 100 &&
        srvPlayer.x < block.x &&
        driver.maxServerPhysicalPenetrationPx <= 2.5 &&
        driver.maxClientPhysicalPenetrationPx <= 2.5,
      'E2E-5. Contacto repetido ONLINE: cooldown evita daño infinito por frame y jamás rompe la separación sólida',
      `hits=${hitTimestamps.length}, minGap=${minHitGapMs}ms, srvPen=${driver.maxServerPhysicalPenetrationPx.toFixed(2)}px`
    );
  }

  // ---------------------------------------------------------------------------
  // E2E-6: Reconciliación adversaria y prueba anti-lag visual
  // ---------------------------------------------------------------------------
  {
    const physicsParams = getShipPhysicsParams(6400, 6400);
    const block: SpaceBlockObstacle = {
      id: 'adv_pentagon',
      x: 1000,
      y: 1000,
      radius: POLYGON_ARCHETYPES.PENTAGON.radius,
    };
    const ctx: OnlineSolidCollisionContext = {
      worldWidth: 6400,
      worldHeight: 6400,
      stationLayoutActive: true,
      hangarShieldLocked: false,
      openDoorIds: new Set<string>(),
      spaceBlocks: [block],
    };
    const minValidDist = physicsParams.hullRadius + block.radius;

    const blendRes = reconcileOnlinePredictionState({
      currentPredicted: {
        x: block.x - minValidDist - 2,
        y: block.y,
        vx: 180,
        vy: 0,
        hullRotation: 0,
        aimAngle: 0,
      },
      serverState: {
        x: block.x + 20,
        y: block.y,
        vx: 0,
        vy: 0,
        hullRotation: 0,
        aimAngle: 0,
        lastProcessedSeq: 10,
        controlMode: 'SHIP',
      },
      pendingInputs: [],
      hasNewServerState: true,
      cachedAuthoritativeTarget: null,
      currentFrameInput: { moveX: 1, moveY: 0, aimAngle: 0 },
      currentFrameKineticBurst: null,
      frameDtMs: 16.67,
      physicsParams,
      ctx,
    });
    const distAfterBlend = Math.hypot(
      blendRes.predicted.x - block.x,
      blendRes.predicted.y - block.y
    );

    const snapRes = reconcileOnlinePredictionState({
      currentPredicted: {
        x: block.x - 240,
        y: block.y,
        vx: 0,
        vy: 0,
        hullRotation: 0,
        aimAngle: 0,
      },
      serverState: {
        x: block.x,
        y: block.y,
        vx: 0,
        vy: 0,
        hullRotation: 0,
        aimAngle: 0,
        lastProcessedSeq: 11,
        controlMode: 'SHIP',
      },
      pendingInputs: [],
      hasNewServerState: true,
      cachedAuthoritativeTarget: null,
      currentFrameInput: { moveX: 0, moveY: 0, aimAngle: 0 },
      currentFrameKineticBurst: null,
      frameDtMs: 16.67,
      physicsParams,
      ctx,
    });
    const distAfterSnap = Math.hypot(
      snapRes.predicted.x - block.x,
      snapRes.predicted.y - block.y
    );

    const visSync = resolveOnlinePolygonVisualSync({
      currentVisualX: 1000,
      currentVisualY: 1000,
      serverX: 1035,
      serverY: 1000,
      polyRadius: POLYGON_ARCHETYPES.SQUARE.radius,
      dtSec: 1 / 60,
      localEntityX: 1035 - (physicsParams.hullRadius + POLYGON_ARCHETYPES.SQUARE.radius) - 1,
      localEntityY: 1000,
      localEntityRadius: physicsParams.hullRadius,
    });

    assert(
      distAfterBlend >= minValidDist - 0.5 &&
        distAfterSnap >= minValidDist - 0.5 &&
        visSync.snappedToAvoidVisualOverlap &&
        visSync.x === 1035,
      'E2E-6. Reconciliación adversaria (blend + snap) jamás re-introduce la nave en un bloque y visual evita solapamiento',
      `distBlend=${distAfterBlend.toFixed(1)}/${minValidDist.toFixed(1)}, distSnap=${distAfterSnap.toFixed(1)}/${minValidDist.toFixed(1)}, visSnap=${visSync.snappedToAvoidVisualOverlap}`
    );
  }

  // ---------------------------------------------------------------------------
  // E2E-7: Piloto + Dodge vs Bloque Sólido Interior del Hangar y Bloque Exterior
  // ---------------------------------------------------------------------------
  {
    const hangarBlock = STATION_INTERIOR_SOLID_BLOCKS.find(
      (b) => b.id === 'BLK-HAN-COVER-SW'
    )!;
    const { minX, maxX, minY, maxY } = hangarBlock.rect;
    srvPlayer.controlMode = 'PILOT';
    srvPlayer.x = minX - PILOT_RADIUS_PX - 18;
    srvPlayer.y = (minY + maxY) * 0.5;
    srvPlayer.vx = 0;
    srvPlayer.vy = 0;

    await waitForCondition(
      () => clientRoom.state.players.get(clientRoom.sessionId)?.controlMode === 'PILOT',
      1500
    );
    await sleep(60);
    driver.resetMetricsAndSyncToServer();

    let dodgeSent = false;
    await driver.runLoop({
      durationMs: 650,
      getInput: (elapsedMs) => {
        const shouldDodge = !dodgeSent && elapsedMs >= 40;
        if (shouldDodge) dodgeSent = true;
        return {
          moveX: 1,
          moveY: 0,
          aimAngle: 0,
          isDodgeJustPressed: shouldDodge,
        };
      },
    });

    const pilotInsideInteriorBlock =
      srvPlayer.x + PILOT_RADIUS_PX > minX + 2.5 &&
      srvPlayer.x - PILOT_RADIUS_PX < maxX - 2.5 &&
      srvPlayer.y + PILOT_RADIUS_PX > minY + 2.5 &&
      srvPlayer.y - PILOT_RADIUS_PX < maxY - 2.5;
    const cliPilotInsideInteriorBlock =
      driver.predicted.x + PILOT_RADIUS_PX > minX + 2.5 &&
      driver.predicted.x - PILOT_RADIUS_PX < maxX - 2.5 &&
      driver.predicted.y + PILOT_RADIUS_PX > minY + 2.5 &&
      driver.predicted.y - PILOT_RADIUS_PX < maxY - 2.5;

    assert(
      !pilotInsideInteriorBlock &&
        !cliPilotInsideInteriorBlock &&
        srvPlayer.x <= minX - PILOT_RADIUS_PX + 2.0,
      'E2E-7a. Piloto ONLINE + Dodge contra bloque sólido interior del Hangar (BLK-HAN-COVER-SW): bloqueado en servidor y cliente',
      `srvX=${srvPlayer.x.toFixed(1)}, cliX=${driver.predicted.x.toFixed(1)}, wallLeft=${(minX - PILOT_RADIUS_PX).toFixed(1)}`
    );

    // Piloto contra bloque espacial exterior + Dodge
    clearSurroundingArena(serverRoom.state, testBaseX, testBaseY, 900);
    srvPlayer.controlMode = 'PILOT';
    srvPlayer.x = testBaseX;
    srvPlayer.y = testBaseY;
    srvPlayer.vx = 0;
    srvPlayer.vy = 0;
    const extBlockId = 'e2e_pilot_ext_square';
    const extBlock = spawnControlledBlock(
      serverRoom,
      extBlockId,
      'SQUARE',
      testBaseX + 75,
      testBaseY,
      0,
      0,
      5000
    );
    await waitForCondition(() => Boolean(clientRoom.state.polygons.get(extBlockId)), 1500);
    await sleep(60);
    driver.resetMetricsAndSyncToServer();

    let extDodgeSent = false;
    await driver.runLoop({
      durationMs: 650,
      trackedBlockId: extBlockId,
      getInput: (elapsedMs) => {
        const shouldDodge = !extDodgeSent && elapsedMs >= 40;
        if (shouldDodge) extDodgeSent = true;
        return {
          moveX: 1,
          moveY: 0,
          aimAngle: 0,
          isDodgeJustPressed: shouldDodge,
        };
      },
    });

    assert(
      srvPlayer.x < extBlock.x &&
        driver.maxServerPhysicalPenetrationPx <= 2.5 &&
        driver.maxClientPhysicalPenetrationPx <= 2.5,
      'E2E-7b. Piloto ONLINE + Dodge contra bloque espacial exterior: sin penetración en servidor ni cliente',
      `srvPen=${driver.maxServerPhysicalPenetrationPx.toFixed(2)}px, cliPen=${driver.maxClientPhysicalPenetrationPx.toFixed(2)}px`
    );
  }

  // ---------------------------------------------------------------------------
  // E2E-8: Proyectiles aliados (disparo real por WebSocket) y enemigos vs bloque
  // ---------------------------------------------------------------------------
  {
    clearSurroundingArena(serverRoom.state, testBaseX, testBaseY, 900);
    srvPlayer.controlMode = 'SHIP';
    srvPlayer.x = testBaseX;
    srvPlayer.y = testBaseY;
    srvPlayer.vx = 0;
    srvPlayer.vy = 0;
    srvPlayer.aimAngle = 0;
    srvPlayer.hullRotation = 0;
    const alliedTargetId = 'e2e_bullet_target';
    const alliedTarget = spawnControlledBlock(
      serverRoom,
      alliedTargetId,
      'SQUARE',
      testBaseX + 180,
      testBaseY,
      0,
      0,
      500
    );
    await waitForCondition(() => Boolean(clientRoom.state.polygons.get(alliedTargetId)), 1500);
    await sleep(60);
    driver.resetMetricsAndSyncToServer();

    const hpBeforeFire = alliedTarget.hp;
    await driver.runLoop({
      durationMs: 650,
      getInput: () => ({
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        isPrimaryFirePressed: true,
      }),
    });

    assert(
      alliedTarget.hp < hpBeforeFire,
      'E2E-8a. Proyectiles aliados disparados por WebSocket impactan y dañan el bloque sólido sin atravesarlo',
      `blockHp=${hpBeforeFire}->${alliedTarget.hp}`
    );

    // Proyectil enemigo contra bloque -> destruye/daña bloque y otorga 0 XP al jugador
    const xpBeforeEnemyShot = srvPlayer.totalXpAccumulated;
    const enemyTargetId = 'e2e_enemy_bullet_target';
    const enemyTarget = spawnControlledBlock(
      serverRoom,
      enemyTargetId,
      'SQUARE',
      testBaseX + 420,
      testBaseY,
      0,
      0,
      8
    );
    const enemyProjId = (serverRoom as any).progression.spawnEnemyProjectile(
      serverRoom.state,
      'enemy_test_1',
      ENEMY_ARCHETYPES.SENTINEL_SCOUT,
      testBaseX + 320,
      testBaseY,
      0
    );

    const enemyHitResolved = await waitForCondition(
      () =>
        (!serverRoom.state.polygons.has(enemyTargetId) || enemyTarget.hp < 8) &&
        Boolean(enemyProjId) &&
        !serverRoom.state.projectiles.has(enemyProjId),
      1500
    );
    assert(
      enemyHitResolved &&
        Boolean(enemyProjId) &&
        !serverRoom.state.projectiles.has(enemyProjId) &&
        srvPlayer.totalXpAccumulated === xpBeforeEnemyShot,
      'E2E-8b. Proyectil enemigo ONLINE colisiona con bloque, se detiene y otorga 0 XP al jugador',
      `projId=${enemyProjId}, blockDestroyed=${!serverRoom.state.polygons.has(enemyTargetId)}, xpDelta=${srvPlayer.totalXpAccumulated - xpBeforeEnemyShot}`
    );
  }

  await clientRoom.leave();
}

async function runSuiteB_OnlineClassicPvp(wsUrl: string): Promise<void> {
  console.log('\n=== BLOQUE B: ONLINE CLÁSICO / PVP (`stationLayoutActive = false`) ===');
  const client = new Client(wsUrl);
  const clientRoom = await client.create<any>(ARENA_ROOM_NAME, {
    playerName: 'PilotoClasico',
    stationMode: false,
    disableCampaignDiskPersistence: true,
  });
  clientRoom.onMessage('*', () => {});

  clientRoom.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
  const started = await waitForCondition(() => clientRoom.state.phase === 'IN_GAME', 3000);
  assert(
    started && clientRoom.state.stationLayoutActive === false,
    'B0. Sala ONLINE Clásico/PVP iniciada con stationLayoutActive=false vía WebSocket real'
  );

  const serverRoom = (await matchMaker.getLocalRoomById(clientRoom.roomId)) as ArenaRoom;
  const srvPlayer = serverRoom.state.players.get(clientRoom.sessionId)!;
  clearInitialProtectionOnLiveRoom(serverRoom, clientRoom.sessionId);
  await waitForCondition(
    () => (clientRoom.state.initialProtectionBySessionId?.get(clientRoom.sessionId) ?? 0) === 0,
    2000
  );

  const driver = new LiveOnlineClientDriver(clientRoom, serverRoom);
  const baseX = 1200;
  const baseY = 1200;
  clearSurroundingArena(serverRoom.state, baseX, baseY, 900);
  srvPlayer.controlMode = 'SHIP';
  srvPlayer.x = baseX;
  srvPlayer.y = baseY;
  srvPlayer.vx = 0;
  srvPlayer.vy = 0;
  srvPlayer.shipCurrentHp = srvPlayer.shipMaxHp;
  srvPlayer.currentHp = srvPlayer.shipMaxHp;

  const blockId = 'classic_pentagon';
  const blockStartX = baseX + 110;
  const block = spawnControlledBlock(
    serverRoom,
    blockId,
    'PENTAGON',
    blockStartX,
    baseY,
    0,
    0,
    5000
  );
  await waitForCondition(() => Boolean(clientRoom.state.polygons.get(blockId)), 1500);
  await sleep(60);
  driver.resetMetricsAndSyncToServer();

  const hpBefore = srvPlayer.shipCurrentHp;
  let burstSent = false;
  await driver.runLoop({
    durationMs: 850,
    trackedBlockId: blockId,
    getInput: () => ({ moveX: 1, moveY: 0, aimAngle: 0 }),
    onTick: (elapsedMs, nowMs) => {
      if (!burstSent && elapsedMs >= 160) {
        burstSent = true;
        driver.triggerKineticBurst(1, 0, nowMs);
      }
    },
  });

  const pushDx = block.x - blockStartX;
  const dmg = hpBefore - srvPlayer.shipCurrentHp;
  console.log(
    `    [TRACE B1 CLASSIC/PVP] shipSrvX=${srvPlayer.x.toFixed(1)} shipCliX=${driver.predicted.x.toFixed(1)} ` +
      `blockSrvX=${block.x.toFixed(1)} (+${pushDx.toFixed(1)}px) dmg=${dmg} ` +
      `maxPenSrv=${driver.maxServerPhysicalPenetrationPx.toFixed(2)}px maxPenCli=${driver.maxClientPhysicalPenetrationPx.toFixed(2)}px ` +
      `maxVisOverlap=${driver.maxClientVisualOverlapPx.toFixed(2)}px`
  );

  assert(
    srvPlayer.x < block.x &&
      pushDx > 15 &&
      dmg >= POLYGON_ARCHETYPES.PENTAGON.contactDamage &&
      driver.maxServerPhysicalPenetrationPx <= 2.5 &&
      driver.maxClientPhysicalPenetrationPx <= 3.0 &&
      driver.maxClientVisualOverlapPx <= 3.0,
    'B1. ONLINE Clásico/PVP: colisión sólida + Impulso Cinético + empuje + daño + cero solapamiento visual',
    `push=+${pushDx.toFixed(1)}px, dmg=${dmg}, srvPen=${driver.maxServerPhysicalPenetrationPx.toFixed(2)}px, visOverlap=${driver.maxClientVisualOverlapPx.toFixed(2)}px`
  );

  await clientRoom.leave();
}

async function main(): Promise<void> {
  console.log('==============================================================================');
  console.log('PRUEBAS E2E CLIENTE-SERVIDOR ONLINE REAL — FÍSICA DE BLOQUES SÓLIDOS');
  console.log('==============================================================================');

  const config = loadServerConfig();
  const app = createHttpApp(config);
  const httpServer = http.createServer(app);
  const { gameServer } = createColyseusServer({
    httpServer,
    gracefullyShutdown: false,
    greet: false,
  });

  await gameServer.listen(0, '127.0.0.1');

  const addr = httpServer.address();
  const port = typeof addr === 'object' && addr ? addr.port : 2567;
  const wsUrl = `ws://127.0.0.1:${port}`;

  try {
    await runSuiteA_OnlineAegisHex(wsUrl);
    await runSuiteB_OnlineClassicPvp(wsUrl);
  } finally {
    await gameServer.gracefullyShutdown(false);
    httpServer.close();
  }

  console.log('\n==============================================================================');
  console.log(`RESUMEN FINAL E2E ONLINE: ${passed} PASS / ${failed} FAIL`);
  console.log('==============================================================================');
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Error fatal en prueba E2E ONLINE:', err);
  process.exit(1);
});
