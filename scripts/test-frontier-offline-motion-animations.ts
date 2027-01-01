/**
 * GEOMETRIC ARENA: FRONTIER — Etapa de Optimización Visual: Pruebas de Movimiento Fluido y Animaciones
 *
 * Valida las 13 pruebas obligatorias con `FrontierShipKinematics`, `FrontierColonyDefense`,
 * `FrontierCollisionPhysics`, `OfflineFrontierRoom` e IndexedDB real (`fake-indexeddb`):
 *  MOT-T01: Movimiento de nave y enemigos independiente de FPS (30/60/120 FPS y 60 Hz vs 1 Hz)
 *  MOT-T02: Estabilidad del movimiento con deltas variables y picos de frame (sin teletransportación ni NaN)
 *  MOT-T03: Respuesta inmediata del control de la nave desde el primer frame, inercia suave y tope de velocidad
 *  MOT-T04: Rotación progresiva de casco, torreta de nave y enemigos sin giros bruscos instantáneos
 *  MOT-T05: Desplazamiento continuo de enemigos a 60 Hz entre ticks de 250 ms (sin avance a saltos por cuadros)
 *  MOT-T06: Seguimiento fluido de waypoints alrededor de esquinas y separación determinista entre enemigos
 *  MOT-T07: Cambio de objetivo de enemigos (Núcleo <-> Jugador) sin salto visual de posición ni giro instantáneo
 *  MOT-T08: Cero penetración de paredes, puertas cerradas y esquinas para nave, enemigos e interpolación sub-frame
 *  MOT-T09: Estabilidad de colisiones a distintas velocidades (baja, máxima y alta velocidad con deslizamiento tangencial)
 *  MOT-T10: Movimiento fluido y continuo al atravesar una brecha recién abierta tras destruir una pared
 *  MOT-T11: Torretas y disparos funcionales e independientes de FPS (cadencia, energía/munición, hit flash y destrucción)
 *  MOT-T12: Pausa y reanudación detienen y reanudan limpiamente tanto cinemática 60 Hz como simulación 250 ms
 *  MOT-T13: Persistencia IndexedDB intacta (schemaVersion = 2, posiciones, estructuras, amenazas, PAUSED_WHILE_OFFLINE)
 */

import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import {
  ENEMY_COLLISION_RADIUS_BY_ARCHETYPE,
  ENEMY_MOTION_STEP_MS,
  FRONTIER_BUILD_CONFIG,
  FRONTIER_OFFLINE_WORLD_SCHEMA_VERSION,
  FRONTIER_PHYSICS_CONFIG,
  FRONTIER_SHIP_MOTION_CONFIG,
  FrontierOfflinePersistence,
  OfflineFrontierRoom,
  buildGridToWorldCenter,
  collectFrontierSolidColliders,
  computeCanonicalEdgeGeometry,
  createInitialShipKinematicState,
  dampAngleExp,
  shortestAngleDeltaRad,
  stepFrontierShipKinematics,
  stepSmoothCameraFollow,
  type FrontierStructureRecord,
  type FrontierWallEdgeSide,
  type SmoothCameraState,
} from '../src/frontier';

type TestCase = {
  id: string;
  name: string;
  run: () => Promise<void>;
};

function createTestPersistence(idb?: InstanceType<typeof IDBFactory>) {
  const factory = idb ?? new IDBFactory();
  const dbName = 'geometric_arena_frontier_offline_motion_test';
  const persistence = new FrontierOfflinePersistence({
    indexedDBFactory: factory,
    dbName,
  });
  return { factory, dbName, persistence };
}

function buildCorePerimeterFortress(
  room: OfflineFrontierRoom,
  options?: {
    readonly openGapTag?: string;
    readonly gateTag?: string;
    readonly openGate?: boolean;
    readonly includeCorners?: boolean;
  }
): {
  readonly wallIds: string[];
  readonly wallByTag: Record<string, FrontierStructureRecord>;
  readonly gate: FrontierStructureRecord | null;
} {
  const cell = FRONTIER_BUILD_CONFIG.GRID_CELL_PX;
  const half = cell / 2;

  for (let gy = -1; gy <= 1; gy++) {
    for (let gx = -1; gx <= 1; gx++) {
      if (gx === 0 && gy === 0) continue;
      const pos = buildGridToWorldCenter(gx, gy);
      room.syncShipPosition(pos.worldX, pos.worldY);
      const res = room.placeModularStructure({
        blueprintId: 'MODULAR_FLOOR',
        worldX: pos.worldX,
        worldY: pos.worldY,
      });
      assert.equal(res.accepted, true, `Platform (${gx},${gy}) failed: ${res.message}`);
    }
  }

  const outerEdges: Array<{ tag: string; gx: number; gy: number; side: FrontierWallEdgeSide }> = [
    { tag: 'N_W', gx: -1, gy: -1, side: 'NORTH' },
    { tag: 'N_C', gx: 0, gy: -1, side: 'NORTH' },
    { tag: 'N_E', gx: 1, gy: -1, side: 'NORTH' },
    { tag: 'S_W', gx: -1, gy: 1, side: 'SOUTH' },
    { tag: 'S_C', gx: 0, gy: 1, side: 'SOUTH' },
    { tag: 'S_E', gx: 1, gy: 1, side: 'SOUTH' },
    { tag: 'W_N', gx: -1, gy: -1, side: 'WEST' },
    { tag: 'W_C', gx: -1, gy: 0, side: 'WEST' },
    { tag: 'W_S', gx: -1, gy: 1, side: 'WEST' },
    { tag: 'E_N', gx: 1, gy: -1, side: 'EAST' },
    { tag: 'E_C', gx: 1, gy: 0, side: 'EAST' },
    { tag: 'E_S', gx: 1, gy: 1, side: 'EAST' },
  ];

  const wallIds: string[] = [];
  const wallByTag: Record<string, FrontierStructureRecord> = {};
  let gate: FrontierStructureRecord | null = null;

  for (const edge of outerEdges) {
    if (options?.openGapTag === edge.tag) continue;
    const geom = computeCanonicalEdgeGeometry(edge.gx, edge.gy, edge.side);
    room.syncShipPosition(geom.worldX, geom.worldY);
    const blueprintId = options?.gateTag === edge.tag ? 'GATE_DOOR' : 'WALL_SEGMENT';
    const res = room.placeModularStructure({
      blueprintId,
      worldX: geom.worldX,
      worldY: geom.worldY,
    });
    assert.equal(res.accepted, true, `${blueprintId} ${edge.tag} failed: ${res.message}`);
    const placed = res.structure!;
    if (blueprintId === 'GATE_DOOR') {
      gate = placed;
      if (options?.openGate) {
        const toggled = room.toggleGateDoor(placed.structureId);
        assert.equal(toggled.accepted, true);
        assert.equal(toggled.doorState, 'OPEN');
      }
    } else {
      wallIds.push(placed.structureId);
      wallByTag[edge.tag] = placed;
    }
  }

  if (options?.includeCorners) {
    const outerCorners: Array<[number, number]> = [
      [-cell - half, -cell - half],
      [cell + half, -cell - half],
      [-cell - half, cell + half],
      [cell + half, cell + half],
    ];
    for (const [cx, cy] of outerCorners) {
      room.syncShipPosition(cx, cy);
      const res = room.placeModularStructure({
        blueprintId: 'MODULAR_CORNER',
        worldX: cx,
        worldY: cy,
      });
      assert.equal(res.accepted, true, `Corner (${cx},${cy}) failed: ${res.message}`);
    }
  }

  return { wallIds, wallByTag, gate };
}

function assertCircleNoSolidPenetration(
  world: ReturnType<OfflineFrontierRoom['getSnapshot']>['world'],
  x: number,
  y: number,
  radius: number,
  context: string
): void {
  const colliders = collectFrontierSolidColliders({
    world,
    centerX: x,
    centerY: y,
    queryRadiusPx: 800,
  });
  for (const col of colliders) {
    if (col.shape === 'CIRCLE') {
      const dist = Math.hypot(x - col.cx, y - col.cy);
      assert.ok(
        dist >= col.radius + radius - 1.25,
        `${context}: circle penetrated circular collider ${col.id} (dist=${dist.toFixed(2)}, min=${(col.radius + radius).toFixed(2)})`
      );
    } else {
      const nearX = Math.max(col.minX, Math.min(col.maxX, x));
      const nearY = Math.max(col.minY, Math.min(col.maxY, y));
      const dist = Math.hypot(x - nearX, y - nearY);
      assert.ok(
        dist >= radius - 1.25,
        `${context}: circle (${x.toFixed(2)},${y.toFixed(2)}) penetrated AABB ${col.id} (${col.sourceKind}) dist=${dist.toFixed(2)} < r=${radius}`
      );
    }
  }
}

const tests: TestCase[] = [
  {
    id: 'MOT-T01',
    name: 'Movimiento de nave y enemigos independiente de FPS (30/60/120 FPS y 60 Hz vs 1 Hz)',
    run: async () => {
      // A) Ship kinematics over 1.0s thrust + 0.5s coast at 30 FPS, 60 FPS, and 120 FPS
      const runShipAtFps = (fps: number) => {
        const dtMs = 1000 / fps;
        const st = createInitialShipKinematicState(200, 0, 0, 0);
        const thrustFrames = Math.round(fps * 1.0);
        const coastFrames = Math.round(fps * 0.5);
        for (let i = 0; i < thrustFrames; i++) {
          stepFrontierShipKinematics({
            state: st,
            deltaMs: dtMs,
            inputX: 1,
            inputY: 0.4,
            desiredAimAngleRad: Math.PI / 3,
            worldHalfExtentPx: 4000,
          });
        }
        for (let i = 0; i < coastFrames; i++) {
          stepFrontierShipKinematics({
            state: st,
            deltaMs: dtMs,
            inputX: 0,
            inputY: 0,
            desiredAimAngleRad: Math.PI / 3,
            worldHalfExtentPx: 4000,
          });
        }
        return st;
      };

      const s30 = runShipAtFps(30);
      const s60 = runShipAtFps(60);
      const s120 = runShipAtFps(120);

      assert.ok(Math.hypot(s30.x - s60.x, s30.y - s60.y) < 3.5, `30 vs 60 FPS ship drift too high`);
      assert.ok(Math.hypot(s120.x - s60.x, s120.y - s60.y) < 3.5, `120 vs 60 FPS ship drift too high`);
      assert.ok(Math.abs(shortestAngleDeltaRad(s30.hullRotationRad, s60.hullRotationRad)) < 0.04);
      assert.ok(Math.abs(shortestAngleDeltaRad(s120.aimAngleRad, s60.aimAngleRad)) < 0.02);

      // B) Enemy motion + colony simulation: 120 x 16.6667ms (60 FPS) === 240 x 8.3333ms (120 FPS) === 2 x 1000ms
      const runRoomAtSchedule = async (steps: number, dtMs: number) => {
        const { persistence } = createTestPersistence();
        const room = await OfflineFrontierRoom.createNew(
          { name: 'FPS Parity', seed: 'mot-fps-seed-01', preset: 'COMPACT' },
          { persistence, autoSaveDebounceMs: 0, nowMs: () => 10_000 }
        );
        room.syncShipPosition(950, 950); // Keep player far so enemy heads to Core
        const sp = room.spawnThreatEnemy({ archetype: 'SCOUT_DRONE', x: 420, y: 80 });
        assert.equal(sp.accepted, true);
        for (let i = 0; i < steps; i++) {
          room.stepColonySimulation(dtMs);
        }
        const enemy = room.getThreatState().enemies[0];
        const energy = room.getColonyEnergyState();
        await room.flushAndClose();
        return { enemy, energy };
      };

      const r60 = await runRoomAtSchedule(120, 1000 / 60);
      const r120 = await runRoomAtSchedule(240, 1000 / 120);
      const r1 = await runRoomAtSchedule(2, 1000);

      assert.equal(r60.enemy.x, r120.enemy.x, '60 FPS and 120 FPS enemy X must match bit-for-bit');
      assert.equal(r60.enemy.y, r120.enemy.y, '60 FPS and 120 FPS enemy Y must match bit-for-bit');
      assert.equal(r60.enemy.x, r1.enemy.x, '60 FPS and 1 Hz enemy X must match bit-for-bit');
      assert.equal(r60.enemy.y, r1.enemy.y, '60 FPS and 1 Hz enemy Y must match bit-for-bit');
      assert.equal(r60.energy.simulationClockMs, r1.energy.simulationClockMs);
      assert.equal(r60.energy.energyReserve, r1.energy.energyReserve);
    },
  },
  {
    id: 'MOT-T02',
    name: 'Estabilidad del movimiento con deltas variables y picos de frame (sin saltos ni NaN)',
    run: async () => {
      const ship = createInitialShipKinematicState(0, 0, 0, 0);
      const cam: SmoothCameraState = { focusX: 0, focusY: 0, lookAheadX: 0, lookAheadY: 0, zoom: 0.86 };
      const deltas = [8.33, 16.67, 33.33, 50, 500, 0, -5, Number.NaN, 12.5, 41.2, 16.67];

      let prevX = ship.x;
      let prevY = ship.y;
      for (const dt of deltas) {
        const res = stepFrontierShipKinematics({
          state: ship,
          deltaMs: dt,
          inputX: 1,
          inputY: 0,
          desiredAimAngleRad: 0.6,
          worldHalfExtentPx: 4000,
        });
        stepSmoothCameraFollow({
          state: cam,
          targetX: res.x,
          targetY: res.y,
          targetVx: res.vx,
          targetVy: res.vy,
          targetZoom: 0.95,
          deltaMs: dt,
        });

        assert.ok(Number.isFinite(res.x) && Number.isFinite(res.y));
        assert.ok(Number.isFinite(res.vx) && Number.isFinite(res.vy));
        assert.ok(Number.isFinite(cam.focusX) && Number.isFinite(cam.focusY) && Number.isFinite(cam.zoom));

        const jump = Math.hypot(res.x - prevX, res.y - prevY);
        // Capped maxDeltaSec = 0.1s * maxSpeed (391 px/s) <= 40 px even on a 500ms spike
        assert.ok(
          jump <= FRONTIER_SHIP_MOTION_CONFIG.maxSpeedPxPerSec * FRONTIER_SHIP_MOTION_CONFIG.maxDeltaSec + 1,
          `Spike delta ${dt}ms caused excessive displacement ${jump.toFixed(2)}px`
        );
        prevX = res.x;
        prevY = res.y;
      }

      // Also verify variable deltas in OfflineFrontierRoom enemy motion
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Variable Deltas', seed: 'mot-var-dt-02', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 0, nowMs: () => 20_000 }
      );
      room.syncShipPosition(950, 950);
      room.spawnThreatEnemy({ archetype: 'RAIDER_CORVETTE', x: 350, y: 0 });
      for (const dt of [8, 22, 11, 35, 19, 14, 28, 16, 45, 7]) {
        const rep = room.stepColonySimulation(dt);
        assert.ok(rep.motionInterpolationAlpha >= 0 && rep.motionInterpolationAlpha <= 1);
        const e = room.getThreatState().enemies[0];
        assert.ok(Number.isFinite(e.x) && Number.isFinite(e.y));
      }
      await room.flushAndClose();
    },
  },
  {
    id: 'MOT-T03',
    name: 'Respuesta inmediata del control de la nave, inercia suave y límite de velocidad',
    run: async () => {
      const st = createInitialShipKinematicState(0, 0, 0, 0);

      // Frame 1 (16.67ms): immediate acceleration & non-zero displacement
      const f1 = stepFrontierShipKinematics({
        state: st,
        deltaMs: 16.6667,
        inputX: 1,
        inputY: 0,
      });
      assert.ok(f1.vx > 20, `Expected immediate velocity response on frame 1, got vx=${f1.vx}`);
      assert.ok(f1.x > 0.3, `Expected immediate displacement on frame 1, got x=${f1.x}`);
      assert.ok(f1.throttleRatio > 0.05, 'Expected thruster throttle ramp on frame 1');

      // Sustain full diagonal thrust for 1.5s: speed must saturate cleanly at maxSpeedPxPerSec (never exceed)
      for (let i = 0; i < 90; i++) {
        const step = stepFrontierShipKinematics({
          state: st,
          deltaMs: 16.6667,
          inputX: 1,
          inputY: 1,
        });
        assert.ok(
          step.speedPxPerSec <= FRONTIER_SHIP_MOTION_CONFIG.maxSpeedPxPerSec + 0.01,
          `Speed ${step.speedPxPerSec} exceeded cap ${FRONTIER_SHIP_MOTION_CONFIG.maxSpeedPxPerSec}`
        );
      }
      const peakSpeed = Math.hypot(st.vx, st.vy);
      assert.ok(
        peakSpeed > FRONTIER_SHIP_MOTION_CONFIG.maxSpeedPxPerSec * 0.98,
        `Expected ship to reach cruise speed, got ${peakSpeed}`
      );

      // Release controls: gentle space inertia decelerates smoothly to exact 0
      const after1FrameCoast = stepFrontierShipKinematics({
        state: st,
        deltaMs: 16.6667,
        inputX: 0,
        inputY: 0,
      });
      assert.ok(
        after1FrameCoast.speedPxPerSec < peakSpeed && after1FrameCoast.speedPxPerSec > peakSpeed * 0.85,
        'Ship should coast smoothly with balanced inertia rather than stopping instantaneously'
      );

      for (let i = 0; i < 40; i++) {
        stepFrontierShipKinematics({
          state: st,
          deltaMs: 16.6667,
          inputX: 0,
          inputY: 0,
        });
      }
      assert.equal(st.vx, 0, 'Ship should settle cleanly to 0 vx with no micro-drift');
      assert.equal(st.vy, 0, 'Ship should settle cleanly to 0 vy with no micro-drift');
    },
  },
  {
    id: 'MOT-T04',
    name: 'Rotación progresiva de casco, torreta y enemigos sin saltos angulares instantáneos',
    run: async () => {
      // A) Ship hull & aim progressive turn across frames when reversing 180 deg / turning 90 deg
      const st = createInitialShipKinematicState(0, 0, 0, 0);
      const hullAngles: number[] = [st.hullRotationRad];
      const aimAngles: number[] = [st.aimAngleRad];
      const targetAngle = Math.PI / 2;

      for (let i = 0; i < 20; i++) {
        stepFrontierShipKinematics({
          state: st,
          deltaMs: 16.6667,
          inputX: 0,
          inputY: 1,
          desiredAimAngleRad: targetAngle,
        });
        hullAngles.push(st.hullRotationRad);
        aimAngles.push(st.aimAngleRad);
      }

      // First frame must turn partially, NOT snap all 90° instantaneously
      assert.ok(
        hullAngles[1] > 0.05 && hullAngles[1] < targetAngle * 0.5,
        `Hull should rotate progressively (frame 1 angle=${hullAngles[1].toFixed(3)})`
      );
      assert.ok(
        aimAngles[1] > 0.1 && aimAngles[1] < targetAngle * 0.75,
        `Aim turret should rotate progressively (frame 1 angle=${aimAngles[1].toFixed(3)})`
      );
      // Monotonically converges toward PI/2
      assert.ok(Math.abs(shortestAngleDeltaRad(st.hullRotationRad, targetAngle)) < 0.12);
      assert.ok(Math.abs(shortestAngleDeltaRad(st.aimAngleRad, targetAngle)) < 0.01);

      // Exponential damping parity: 1 step of 33.33ms === 2 steps of 16.67ms
      const aOne = dampAngleExp(0, Math.PI * 0.75, 9.6, 1 / 30);
      const aTwo = dampAngleExp(dampAngleExp(0, Math.PI * 0.75, 9.6, 1 / 60), Math.PI * 0.75, 9.6, 1 / 60);
      assert.ok(Math.abs(shortestAngleDeltaRad(aOne, aTwo)) < 1e-6, 'dampAngleExp must be mathematically FPS-invariant');

      // B) Enemy progressive heading rotation when turning toward a perpendicular target
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Enemy Turn', seed: 'mot-turn-04', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 0, nowMs: () => 30_000 }
      );
      room.syncShipPosition(950, 950);
      const sp = room.spawnThreatEnemy({ archetype: 'SIEGE_CRUISER', x: 320, y: 0 });
      assert.equal(sp.accepted, true);
      const id = sp.enemy!.enemyId;

      // Advance briefly toward core (west, heading ~ PI)
      for (let i = 0; i < 15; i++) room.stepColonySimulation(ENEMY_MOTION_STEP_MS);
      const headingBefore = room.getEnemyVisualTransform(id, 1)!.headingRad;

      // Move player north of cruiser within detect range -> cruiser switches target & turns progressively north (-PI/2)
      room.syncShipPosition(310, -240);
      room.stepColonySimulation(250); // Strategic replan triggers
      const headingAfterOneFrame = room.getEnemyVisualTransform(id, 1)!.headingRad;
      const stepDelta = Math.abs(shortestAngleDeltaRad(headingBefore, headingAfterOneFrame));
      assert.ok(
        stepDelta < Math.PI * 0.55,
        `Siege Cruiser snapped rotation too fast (${stepDelta.toFixed(3)} rad in 250ms)`
      );
      await room.flushAndClose();
    },
  },
  {
    id: 'MOT-T05',
    name: 'Desplazamiento continuo de enemigos a 60 Hz entre ticks de 250 ms (sin saltos por cuadros)',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Continuous Enemy Motion', seed: 'mot-cont-05', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 0, nowMs: () => 40_000 }
      );
      room.syncShipPosition(950, 950);
      const sp = room.spawnThreatEnemy({ archetype: 'SCOUT_DRONE', x: 360, y: 0 });
      assert.equal(sp.accepted, true);
      const id = sp.enemy!.enemyId;

      const stepDistances: number[] = [];
      let prevX = sp.enemy!.x;
      let prevY = sp.enemy!.y;
      let total250TicksBeforeEnd = 0;

      // Execute 14 frames of 16.6667 ms (< 1 simulation tick of 250 ms!)
      for (let f = 0; f < 14; f++) {
        const rep = room.stepColonySimulation(ENEMY_MOTION_STEP_MS);
        total250TicksBeforeEnd += rep.ticksExecuted;
        assert.equal(rep.motionSubstepsExecuted, 1);
        const enemy = room.getThreatState().enemies[0];
        const dist = Math.hypot(enemy.x - prevX, enemy.y - prevY);
        stepDistances.push(dist);
        prevX = enemy.x;
        prevY = enemy.y;
      }

      assert.equal(total250TicksBeforeEnd, 0, 'First 14 frames (233ms) should have 0 strategic 250ms ticks');
      // EVERY SINGLE frame moved smoothly (> 0px) and had NO giant 23px frame-stepped jump!
      for (let f = 0; f < stepDistances.length; f++) {
        assert.ok(
          stepDistances[f] > 0.05 && stepDistances[f] <= 2.2,
          `Frame ${f + 1} enemy step ${stepDistances[f].toFixed(3)}px must be smooth continuous motion (not 0 or 23px jump)`
        );
      }
      // Smooth acceleration ramp: later frames move faster than frame 1
      assert.ok(
        stepDistances[13] > stepDistances[0] * 3,
        `Expected smooth acceleration ramp (frame1=${stepDistances[0].toFixed(3)}px -> frame14=${stepDistances[13].toFixed(3)}px)`
      );

      // Sub-frame interpolation alpha=0.5 sits cleanly midway between prev and curr
      const vis0 = room.getEnemyVisualTransform(id, 0)!;
      const visHalf = room.getEnemyVisualTransform(id, 0.5)!;
      const vis1 = room.getEnemyVisualTransform(id, 1)!;
      assert.ok(Math.abs(visHalf.x - (vis0.x + vis1.x) * 0.5) < 0.01);
      assert.ok(Math.abs(visHalf.y - (vis0.y + vis1.y) * 0.5) < 0.01);

      await room.flushAndClose();
    },
  },
  {
    id: 'MOT-T06',
    name: 'Seguimiento fluido de waypoints en esquinas y separación determinista entre enemigos',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Waypoint & Separation', seed: 'mot-wp-06', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 0, nowMs: () => 50_000 }
      );
      room.addResources({ minerals: 1500, alloy: 1500, crystal: 300 });
      // Open gap on SOUTH, spawn 2 enemies on EAST side so they smoothly round the SE corner together
      buildCorePerimeterFortress(room, { openGapTag: 'S_C', includeCorners: true });
      room.syncShipPosition(950, 950);

      const e1 = room.spawnThreatEnemy({ archetype: 'SCOUT_DRONE', x: 260, y: 0 });
      const e2 = room.spawnThreatEnemy({ archetype: 'SCOUT_DRONE', x: 262, y: 2 });
      assert.equal(e1.accepted, true);
      assert.equal(e2.accepted, true);

      let maxHeadingJumpPerFrame = 0;
      let prevH1 = room.getEnemyVisualTransform(e1.enemy!.enemyId, 1)?.headingRad ?? 0;
      let minPairDistAfterWarmup = Number.POSITIVE_INFINITY;
      let reachedCore = false;

      for (let f = 0; f < 60 * 14; f++) {
        room.stepColonySimulation(ENEMY_MOTION_STEP_MS);
        const snap = room.getSnapshot();
        const live = room.getThreatState().enemies;
        if (live.length === 2) {
          const vis1 = room.getEnemyVisualTransform(e1.enemy!.enemyId, 1)!;
          if (f > 2) {
            const dh = Math.abs(shortestAngleDeltaRad(prevH1, vis1.headingRad));
            if (dh > maxHeadingJumpPerFrame) maxHeadingJumpPerFrame = dh;
          }
          prevH1 = vis1.headingRad;

          if (f >= 30) {
            const sep = Math.hypot(live[0].x - live[1].x, live[0].y - live[1].y);
            if (sep < minPairDistAfterWarmup) minPairDistAfterWarmup = sep;
          }
          // Every frame zero wall penetration
          assertCircleNoSolidPenetration(
            snap.world,
            live[0].x,
            live[0].y,
            ENEMY_COLLISION_RADIUS_BY_ARCHETYPE.SCOUT_DRONE,
            `MOT-T06 e1 frame ${f}`
          );
          assertCircleNoSolidPenetration(
            snap.world,
            live[1].x,
            live[1].y,
            ENEMY_COLLISION_RADIUS_BY_ARCHETYPE.SCOUT_DRONE,
            `MOT-T06 e2 frame ${f}`
          );
        }
        if (snap.world.colony.coreHp < snap.world.colony.coreMaxHp) {
          reachedCore = true;
          break;
        }
      }

      assert.equal(reachedCore, true, 'Enemies should smoothly navigate around SE corner through S_C gap to Core');
      assert.ok(
        maxHeadingJumpPerFrame <= 0.16,
        `Enemy heading should turn smoothly per 60Hz frame, max delta was ${maxHeadingJumpPerFrame.toFixed(3)} rad`
      );
      assert.ok(
        minPairDistAfterWarmup > 8,
        `Inter-enemy separation should prevent exact stacking (minDist=${minPairDistAfterWarmup.toFixed(2)}px)`
      );
      await room.flushAndClose();
    },
  },
  {
    id: 'MOT-T07',
    name: 'Cambio de objetivo de enemigos (Núcleo -> Jugador -> Núcleo) sin salto visual',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Target Switch Smooth', seed: 'mot-switch-07', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 0, nowMs: () => 60_000 }
      );
      room.syncShipPosition(950, 950);
      const sp = room.spawnThreatEnemy({ archetype: 'RAIDER_CORVETTE', x: 320, y: 0 });
      assert.equal(sp.accepted, true);
      const id = sp.enemy!.enemyId;

      // Advance 1s toward Colony Core
      for (let f = 0; f < 60; f++) room.stepColonySimulation(ENEMY_MOTION_STEP_MS);
      const beforeSwitch = room.getEnemyVisualTransform(id, 1)!;
      assert.equal(room.getThreatState().enemies[0].targetStructureId, 'colony_core');

      // Player enters detection range behind/above enemy -> forces 135° target switch
      room.syncShipPosition(beforeSwitch.x + 120, beforeSwitch.y - 160);

      let prevX = beforeSwitch.x;
      let prevY = beforeSwitch.y;
      let prevH = beforeSwitch.headingRad;
      let switchedToPlayer = false;

      for (let f = 0; f < 45; f++) {
        room.stepColonySimulation(ENEMY_MOTION_STEP_MS);
        const vis = room.getEnemyVisualTransform(id, 1)!;
        const posStep = Math.hypot(vis.x - prevX, vis.y - prevY);
        const angStep = Math.abs(shortestAngleDeltaRad(prevH, vis.headingRad));

        assert.ok(posStep <= 2.2, `Position jumped ${posStep.toFixed(2)}px during target switch`);
        assert.ok(angStep <= 0.14, `Heading snapped ${angStep.toFixed(3)} rad during target switch`);
        prevX = vis.x;
        prevY = vis.y;
        prevH = vis.headingRad;

        if (room.getThreatState().enemies[0].targetStructureId === 'player') {
          switchedToPlayer = true;
        }
      }
      assert.equal(switchedToPlayer, true, 'Enemy must switch to player target');

      // Now player flees outside leash -> switches smoothly back to colony_core without jumps
      room.syncShipPosition(980, 980);
      let switchedBackToCore = false;
      for (let f = 0; f < 45; f++) {
        room.stepColonySimulation(ENEMY_MOTION_STEP_MS);
        const vis = room.getEnemyVisualTransform(id, 1)!;
        const posStep = Math.hypot(vis.x - prevX, vis.y - prevY);
        const angStep = Math.abs(shortestAngleDeltaRad(prevH, vis.headingRad));
        assert.ok(posStep <= 2.2, `Position jumped ${posStep.toFixed(2)}px switching back to core`);
        assert.ok(angStep <= 0.14, `Heading snapped ${angStep.toFixed(3)} rad switching back to core`);
        prevX = vis.x;
        prevY = vis.y;
        prevH = vis.headingRad;
        if (room.getThreatState().enemies[0].targetStructureId === 'colony_core') {
          switchedBackToCore = true;
        }
      }
      assert.equal(switchedBackToCore, true, 'Enemy must return to colony_core when player escapes');
      await room.flushAndClose();
    },
  },
  {
    id: 'MOT-T08',
    name: 'Cero penetración de paredes, puertas cerradas y esquinas (nave, enemigos e interpolación)',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Zero Wall Penetration', seed: 'mot-wall-08', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 0, nowMs: () => 70_000 }
      );
      room.addResources({ minerals: 1500, alloy: 1500, crystal: 300 });
      buildCorePerimeterFortress(room, { gateTag: 'E_C', openGate: false, includeCorners: true });

      // A) Ship ramming closed gate E_C (at x=120, y=0) and NE corner (at x=120, y=-120)
      const ship = createInitialShipKinematicState(210, 0, Math.PI, Math.PI);
      for (let f = 0; f < 90; f++) {
        stepFrontierShipKinematics({
          state: ship,
          deltaMs: 16.6667,
          inputX: -1,
          inputY: 0,
          resolveCollision: (step) =>
            room.resolveShipPhysicsStep({
              prevX: step.prevX,
              prevY: step.prevY,
              targetX: step.targetX,
              targetY: step.targetY,
              vx: step.vx,
              vy: step.vy,
              radius: step.radius,
              includeAsteroids: false,
            }),
        });
        assertCircleNoSolidPenetration(
          room.getSnapshot().world,
          ship.x,
          ship.y,
          FRONTIER_PHYSICS_CONFIG.SHIP_COLLISION_RADIUS_PX,
          `MOT-T08 ship ramming closed gate frame ${f}`
        );
      }
      assert.ok(ship.x > 120 + FRONTIER_PHYSICS_CONFIG.SHIP_COLLISION_RADIUS_PX, 'Ship must stay outside closed gate');

      // B) Enemy pushing against closed perimeter & checking interpolated sub-frame alphas 0.25/0.5/0.75
      room.syncShipPosition(950, 950);
      const sp = room.spawnThreatEnemy({ archetype: 'SCOUT_DRONE', x: 185, y: 0 });
      assert.equal(sp.accepted, true);
      const enemyId = sp.enemy!.enemyId;

      for (let f = 0; f < 120; f++) {
        room.stepColonySimulation(ENEMY_MOTION_STEP_MS);
        const snap = room.getSnapshot();
        const enemy = room.getThreatState().enemies[0];
        if (!enemy) break;
        const r = ENEMY_COLLISION_RADIUS_BY_ARCHETYPE.SCOUT_DRONE;
        for (const alpha of [0, 0.25, 0.5, 0.75, 1]) {
          const vis = room.getEnemyVisualTransform(enemyId, alpha)!;
          assertCircleNoSolidPenetration(
            snap.world,
            vis.x,
            vis.y,
            r,
            `MOT-T08 enemy alpha=${alpha} frame=${f}`
          );
        }
      }
      await room.flushAndClose();
    },
  },
  {
    id: 'MOT-T09',
    name: 'Colisiones estables a distintas velocidades (baja, máxima y alta velocidad con deslizamiento)',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Speed Collision Stability', seed: 'mot-speed-09', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 0, nowMs: () => 80_000 }
      );
      room.addResources({ minerals: 1500, alloy: 1500, crystal: 300 });
      buildCorePerimeterFortress(room, { includeCorners: true });
      const worldSnap = room.getSnapshot().world;
      const colliders = collectFrontierSolidColliders({
        world: worldSnap,
        centerX: 0,
        centerY: 0,
        queryRadiusPx: 2000,
      });

      const testSpeeds = [90, FRONTIER_SHIP_MOTION_CONFIG.maxSpeedPxPerSec, 1100];
      for (const maxSpd of testSpeeds) {
        // 1) Head-on impact directly into eastern wall at x=120: must NEVER tunnel past x=120
        const headOn = createInitialShipKinematicState(220, 0, Math.PI, Math.PI);
        for (let f = 0; f < 60; f++) {
          stepFrontierShipKinematics({
            state: headOn,
            deltaMs: 16.6667,
            inputX: -1,
            inputY: 0,
            colliders,
            worldHalfExtentPx: 4000,
            config: {
              maxSpeedPxPerSec: maxSpd,
              accelerationPxPerSec2: maxSpd * 8,
            },
          });
          assertCircleNoSolidPenetration(
            worldSnap,
            headOn.x,
            headOn.y,
            FRONTIER_PHYSICS_CONFIG.SHIP_COLLISION_RADIUS_PX,
            `MOT-T09 head-on speed=${maxSpd} frame=${f}`
          );
          assert.ok(
            headOn.x >= 148,
            `Ship tunneled into eastern wall on head-on impact at speed=${maxSpd} (x=${headOn.x})`
          );
        }

        // 2) Diagonal SW flight into eastern wall: must slide smoothly along +Y and NEVER enter fortress interior
        const st = createInitialShipKinematicState(220, -40, Math.PI, Math.PI);
        const startY = st.y;
        for (let f = 0; f < 90; f++) {
          stepFrontierShipKinematics({
            state: st,
            deltaMs: 16.6667,
            inputX: -1,
            inputY: 0.7,
            colliders,
            worldHalfExtentPx: 4000,
            config: {
              maxSpeedPxPerSec: maxSpd,
              accelerationPxPerSec2: maxSpd * 8,
            },
          });
          assertCircleNoSolidPenetration(
            worldSnap,
            st.x,
            st.y,
            FRONTIER_PHYSICS_CONFIG.SHIP_COLLISION_RADIUS_PX,
            `MOT-T09 slide speed=${maxSpd} frame=${f}`
          );
          const insideFortress = Math.abs(st.x) < 120 && Math.abs(st.y) < 120;
          assert.equal(
            insideFortress,
            false,
            `Ship entered closed fortress interior at speed=${maxSpd} (x=${st.x}, y=${st.y})`
          );
        }
        assert.ok(
          st.y > startY + 25,
          `Ship should slide tangentially along wall at speed=${maxSpd} (startY=${startY}, endY=${st.y})`
        );
      }
      await room.flushAndClose();
    },
  },
  {
    id: 'MOT-T10',
    name: 'Movimiento fluido tras abrir brecha en una pared destruida hacia el Núcleo',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Smooth Post-Breach', seed: 'mot-breach-10', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 0, nowMs: () => 90_000 }
      );
      room.addResources({ minerals: 1500, alloy: 1500, crystal: 300 });
      const fort = buildCorePerimeterFortress(room, { includeCorners: true });
      // Weaken E_C wall so siege cruiser breaches it quickly
      const wallId = fort.wallByTag.E_C.structureId;
      room.applyStructureDamage(wallId, 200);
      room.syncShipPosition(950, 950);

      const sp = room.spawnThreatEnemy({ archetype: 'SIEGE_CRUISER', x: 205, y: 0 });
      assert.equal(sp.accepted, true);
      const id = sp.enemy!.enemyId;

      let breachDetected = false;
      let postBreachSmoothFrames = 0;
      let coreHitAfterBreach = false;
      let prevX = sp.enemy!.x;
      let prevY = sp.enemy!.y;

      for (let f = 0; f < 60 * 18; f++) {
        room.stepColonySimulation(ENEMY_MOTION_STEP_MS);
        const snap = room.getSnapshot();
        const enemy = room.getThreatState().enemies[0];
        if (!enemy) break;
        const stepDist = Math.hypot(enemy.x - prevX, enemy.y - prevY);
        assert.ok(stepDist <= 2.5, `Frame ${f} step ${stepDist.toFixed(2)}px jumped unexpectedly`);
        prevX = enemy.x;
        prevY = enemy.y;

        if (!breachDetected && !snap.world.structures[wallId]) {
          breachDetected = true;
        }
        if (breachDetected && stepDist > 0.05) {
          postBreachSmoothFrames += 1;
        }
        if (breachDetected && snap.world.colony.coreHp < snap.world.colony.coreMaxHp) {
          coreHitAfterBreach = true;
          break;
        }
      }

      assert.equal(breachDetected, true, 'Siege cruiser must breach the blocking wall');
      assert.ok(
        postBreachSmoothFrames >= 10,
        `Enemy must advance smoothly frame-by-frame through the breach (${postBreachSmoothFrames} smooth frames)`
      );
      assert.equal(coreHitAfterBreach, true, 'Enemy must advance through opening and damage Colony Core');
      await room.flushAndClose();
    },
  },
  {
    id: 'MOT-T11',
    name: 'Torretas y disparos funcionales e independientes de FPS (cadencia, hit flash y bajas)',
    run: async () => {
      const runTurretCombat = async (steps: number, dtMs: number) => {
        const { persistence } = createTestPersistence();
        const room = await OfflineFrontierRoom.createNew(
          { name: 'Turret Smooth', seed: 'mot-turret-11', preset: 'COMPACT' },
          { persistence, autoSaveDebounceMs: 0, nowMs: () => 100_000 }
        );
        room.addResources({ minerals: 1000, alloy: 1000, crystal: 200 });
        room.syncShipPosition(80, 0);
        assert.equal(
          room.placeModularStructure({ blueprintId: 'GENERATOR', worldX: 80, worldY: -80 }).accepted,
          true
        );
        assert.equal(
          room.placeModularStructure({ blueprintId: 'TURRET', worldX: 160, worldY: 0 }).accepted,
          true
        );
        room.setColonyEnergyReserve(100);
        room.syncShipPosition(950, 950);

        const sp = room.spawnThreatEnemy({ archetype: 'RAIDER_CORVETTE', x: 340, y: 0 });
        assert.equal(sp.accepted, true);
        const enemyId = sp.enemy!.enemyId;

        let totalShots = 0;
        let sawHitFlash = false;
        let killed = false;
        for (let i = 0; i < steps; i++) {
          const rep = room.stepColonySimulation(dtMs);
          totalShots += rep.turretShotsCount;
          const vis = room.getEnemyVisualTransform(enemyId, 1);
          if (vis && vis.hitFlashRatio > 0.1) {
            sawHitFlash = true;
          }
          if (rep.defeatedEnemyIds.includes(enemyId)) {
            killed = true;
          }
        }
        const events = room.drainCombatEvents();
        const turretEvents = events.filter((e) => e.type === 'TURRET_SHOT');
        const alloyAfter = room.getSnapshot().world.resources.alloy;
        await room.flushAndClose();
        return { totalShots, turretEventsCount: turretEvents.length, sawHitFlash, killed, alloyAfter };
      };

      const res60 = await runTurretCombat(60 * 5, 1000 / 60);
      const res1 = await runTurretCombat(5, 1000);

      assert.equal(res60.killed, true, 'Turret must eliminate Raider Corvette within 5s');
      assert.equal(res60.sawHitFlash, true, 'Turret hits must trigger visual hit flash on enemy');
      assert.equal(res60.totalShots, res1.totalShots, 'Turret shots count must be FPS-independent');
      assert.equal(res60.turretEventsCount, res1.turretEventsCount);
      assert.equal(res60.alloyAfter, res1.alloyAfter, 'Turret ammo deduction must be FPS-independent');
    },
  },
  {
    id: 'MOT-T12',
    name: 'Pausa y reanudación detienen y reanudan limpiamente cinemática 60 Hz y simulación 250 ms',
    run: async () => {
      const { persistence } = createTestPersistence();
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Pause Resume Motion', seed: 'mot-pause-12', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 0, nowMs: () => 110_000 }
      );
      room.syncShipPosition(950, 950);
      const sp = room.spawnThreatEnemy({ archetype: 'SCOUT_DRONE', x: 320, y: 0 });
      assert.equal(sp.accepted, true);
      const id = sp.enemy!.enemyId;

      // Move 0.5s smoothly
      for (let f = 0; f < 30; f++) room.stepColonySimulation(ENEMY_MOTION_STEP_MS);
      const beforePause = room.getThreatState().enemies[0];
      const clockBeforePause = room.getColonyEnergyState().simulationClockMs;

      // Pause and step 60 frames: ZERO movement, ZERO ticks, ZERO motion substeps
      room.setSimulationPaused(true);
      for (let f = 0; f < 60; f++) {
        const rep = room.stepColonySimulation(ENEMY_MOTION_STEP_MS);
        assert.equal(rep.paused, true);
        assert.equal(rep.motionSubstepsExecuted, 0);
        assert.equal(rep.ticksExecuted, 0);
      }
      const duringPause = room.getThreatState().enemies[0];
      assert.equal(duringPause.x, beforePause.x);
      assert.equal(duringPause.y, beforePause.y);
      assert.equal(room.getColonyEnergyState().simulationClockMs, clockBeforePause);

      // Resume: first frame moves smoothly (no catch-up teleport)
      room.setSimulationPaused(false);
      const r1 = room.stepColonySimulation(ENEMY_MOTION_STEP_MS);
      assert.equal(r1.paused, false);
      assert.equal(r1.motionSubstepsExecuted, 1);
      const afterResume = room.getThreatState().enemies[0];
      const resumeStep = Math.hypot(afterResume.x - beforePause.x, afterResume.y - beforePause.y);
      assert.ok(resumeStep > 0.1 && resumeStep <= 2.2, `Resume frame jumped ${resumeStep.toFixed(2)}px`);
      assert.ok(room.getEnemyVisualTransform(id, 1) !== null);
      await room.flushAndClose();
    },
  },
  {
    id: 'MOT-T13',
    name: 'Persistencia IndexedDB sin cambios de esquema (schemaVersion=2, PAUSED_WHILE_OFFLINE +12h)',
    run: async () => {
      const { factory, persistence } = createTestPersistence();
      let now = 200_000;
      const room = await OfflineFrontierRoom.createNew(
        { name: 'Persistence Unchanged', seed: 'mot-persist-13', preset: 'COMPACT' },
        { persistence, autoSaveDebounceMs: 0, nowMs: () => now }
      );
      const worldId = room.worldId;
      room.addResources({ minerals: 900, alloy: 900, crystal: 150 });
      room.syncShipPosition(160, 0);
      assert.equal(
        room.placeModularStructure({ blueprintId: 'MODULAR_FLOOR', worldX: 160, worldY: 0 }).accepted,
        true
      );
      room.syncShipPosition(950, 950);
      const sp = room.spawnThreatEnemy({ archetype: 'SCOUT_DRONE', x: 350, y: 40 });
      assert.equal(sp.accepted, true);

      // Run 2 seconds of smooth 60 Hz motion + 250ms ticks
      for (let f = 0; f < 120; f++) {
        room.stepColonySimulation(ENEMY_MOTION_STEP_MS);
      }

      const preSaveSnap = room.getSnapshot();
      assert.equal(preSaveSnap.world.schemaVersion, FRONTIER_OFFLINE_WORLD_SCHEMA_VERSION);
      assert.equal(FRONTIER_OFFLINE_WORLD_SCHEMA_VERSION, 2);
      const savedEnemy = preSaveSnap.world.colony.threatState!.enemies[0];
      const savedSimClock = preSaveSnap.world.colony.energyGrid!.simulationClockMs;
      const savedStructureCount = Object.keys(preSaveSnap.world.structures).length;
      await room.flushAndClose();

      // Reopen 12 hours later: PAUSED_WHILE_OFFLINE guarantees exact positions, structures, and zero catch-up
      now += 12 * 3600 * 1000;
      const reopened = await OfflineFrontierRoom.openExisting(worldId, {
        persistence: createTestPersistence(factory).persistence,
        autoSaveDebounceMs: 0,
        nowMs: () => now,
      });
      const reloaded = reopened.getSnapshot();
      assert.equal(reloaded.world.schemaVersion, 2);
      assert.equal(Object.keys(reloaded.world.structures).length, savedStructureCount);
      assert.equal(reloaded.world.colony.energyGrid!.simulationClockMs, savedSimClock);
      const reloadedEnemy = reloaded.world.colony.threatState!.enemies[0];
      assert.equal(reloadedEnemy.x, savedEnemy.x);
      assert.equal(reloadedEnemy.y, savedEnemy.y);
      assert.equal(reloadedEnemy.hp, savedEnemy.hp);

      // Resumes smoothly at 60 Hz immediately after reload
      const firstFrame = reopened.stepColonySimulation(ENEMY_MOTION_STEP_MS);
      assert.equal(firstFrame.motionSubstepsExecuted, 1);
      const movedEnemy = reopened.getThreatState().enemies[0];
      const stepAfterReload = Math.hypot(movedEnemy.x - reloadedEnemy.x, movedEnemy.y - reloadedEnemy.y);
      assert.ok(stepAfterReload > 0.05 && stepAfterReload <= 2.2);
      await reopened.flushAndClose();
    },
  },
];

async function main() {
  console.log('=== FRONTIER OFFLINE MOTION & ANIMATIONS TEST SUITE (13 CASES) ===');
  let passed = 0;
  for (const tc of tests) {
    try {
      await tc.run();
      passed += 1;
      console.log(`PASS [${tc.id}] ${tc.name}`);
    } catch (err) {
      console.error(`FAIL [${tc.id}] ${tc.name}`);
      console.error(err);
      process.exitCode = 1;
    }
  }
  console.log(`=== RESULT: ${passed}/${tests.length} MOTION & ANIMATIONS TESTS PASSED ===`);
  if (passed !== tests.length) {
    process.exit(1);
  }
}

void main();
