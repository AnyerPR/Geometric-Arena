import assert from 'node:assert/strict';
import {
  PVP_ARENA_COVER_BLOCKS,
  PVP_ARENA_HEIGHT,
  PVP_ARENA_WIDTH,
  PVP_PLAYER_RADIUS,
} from '../shared/config/PvpConfig';
import {
  PVP_MOBILE_AIM_ACTIVE_RANGE_PX,
  computePvpMobileAimRay,
  createPvpMobileAimRayScratch,
  shouldShowPvpMobileAimReticle,
} from '../src/game/systems/PvpMobileAimReticle';
import { PvpRemoteInterpolationBuffer } from '../src/game/systems/PvpOnlinePrediction';
import { shouldDropContinuousPvpInputForBackpressure } from '../src/network/PvpClientService';

function runVisibilityChecks(): void {
  // 1. Mobile + ONLINE + IN_GAME + alive + outside safe zone -> TRUE
  assert.equal(
    shouldShowPvpMobileAimReticle({
      runtimeMode: 'ONLINE',
      mobileReticleEnabled: true,
      phase: 'IN_GAME',
      localShipAlive: true,
      localShipInSafeZone: false,
    }),
    true,
    'Mobile reticle must be visible in Classic Arena PvP Online 1v1 when alive in IN_GAME'
  );

  // 2. Desktop PC (mobileReticleEnabled: false) -> STRICTLY FALSE
  assert.equal(
    shouldShowPvpMobileAimReticle({
      runtimeMode: 'ONLINE',
      mobileReticleEnabled: false,
      phase: 'IN_GAME',
      localShipAlive: true,
      localShipInSafeZone: false,
    }),
    false,
    'Desktop PC must NEVER display the mobile aiming reticle'
  );

  // 3. CPU Training mode -> STRICTLY FALSE even on mobile
  assert.equal(
    shouldShowPvpMobileAimReticle({
      runtimeMode: 'CPU_TRAINING',
      mobileReticleEnabled: true,
      phase: 'IN_GAME',
      localShipAlive: true,
      localShipInSafeZone: false,
    }),
    false,
    'CPU Training mode must NEVER display the PvP Online mobile reticle'
  );

  // 4. Non-combat phases, dead, or inside safe zone -> FALSE
  for (const phase of ['MATCHMAKING', 'PREPARING', 'COUNTDOWN', 'ROUND_PAUSE', 'FINISHED']) {
    assert.equal(
      shouldShowPvpMobileAimReticle({
        runtimeMode: 'ONLINE',
        mobileReticleEnabled: true,
        phase,
        localShipAlive: true,
        localShipInSafeZone: false,
      }),
      false,
      `Reticle must be hidden during phase ${phase}`
    );
  }

  assert.equal(
    shouldShowPvpMobileAimReticle({
      runtimeMode: 'ONLINE',
      mobileReticleEnabled: true,
      phase: 'IN_GAME',
      localShipAlive: false,
      localShipInSafeZone: false,
    }),
    false,
    'Reticle must be hidden when local ship is defeated'
  );

  assert.equal(
    shouldShowPvpMobileAimReticle({
      runtimeMode: 'ONLINE',
      mobileReticleEnabled: true,
      phase: 'IN_GAME',
      localShipAlive: true,
      localShipInSafeZone: true,
    }),
    false,
    'Reticle must be hidden inside safe zone'
  );
}

function runRaycastChecks(): void {
  const scratch = createPvpMobileAimRayScratch();

  // 1. Open space ray stops cleanly at maxRangePx with hitKind = NONE
  const openRay = computePvpMobileAimRay(
    360,
    220,
    0,
    420,
    'NORMAL',
    [],
    null,
    scratch
  );
  assert.equal(openRay, scratch, 'Must reuse scratch object with zero allocations');
  assert.equal(openRay.hitKind, 'NONE');
  assert.ok(Math.abs(openRay.distancePx - 420) < 0.01);
  assert.equal(openRay.hasBounce, false);

  // 2. Arena wall hit + RICOCHET bounce preview
  const wallRay = computePvpMobileAimRay(
    PVP_ARENA_WIDTH - 150,
    PVP_ARENA_HEIGHT / 2,
    Math.PI / 6,
    PVP_MOBILE_AIM_ACTIVE_RANGE_PX,
    'RICOCHET',
    [],
    null,
    scratch
  );
  assert.equal(wallRay.hitKind, 'WALL', 'Ray aimed toward right wall must hit WALL');
  assert.equal(wallRay.normalX, -1);
  assert.equal(wallRay.hasBounce, true, 'RICOCHET must show 1st bounce preview on wall');
  assert.ok(
    wallRay.bounceEndX < wallRay.endX,
    'Reflected bounce off right wall must travel back left into arena'
  );

  // 3. Cover block hit
  const cover = PVP_ARENA_COVER_BLOCKS[0];
  const coverRay = computePvpMobileAimRay(
    cover.x - cover.radius - 160,
    cover.y,
    0,
    PVP_MOBILE_AIM_ACTIVE_RANGE_PX,
    'NORMAL',
    [],
    null,
    scratch
  );
  assert.equal(coverRay.hitKind, 'COVER', 'Ray aimed into cover block must stop on COVER');
  assert.ok(coverRay.endX < cover.x, 'Impact must stop on front edge of cover block');

  // 4. Meteorite hit
  const meteorRay = computePvpMobileAimRay(
    360,
    220,
    0,
    PVP_MOBILE_AIM_ACTIVE_RANGE_PX,
    'NORMAL',
    [{ x: 560, y: 220, radius: 26 }],
    null,
    scratch
  );
  assert.equal(meteorRay.hitKind, 'METEORITE', 'Ray aimed into meteorite must stop on METEORITE');

  // 5. Opponent manual alignment detection (visual indicator only)
  const oppRay = computePvpMobileAimRay(
    360,
    220,
    0,
    PVP_MOBILE_AIM_ACTIVE_RANGE_PX,
    'NORMAL',
    [],
    { x: 640, y: 220, radius: PVP_PLAYER_RADIUS },
    scratch
  );
  assert.equal(oppRay.hitKind, 'OPPONENT', 'Ray manually aligned with opponent must report OPPONENT');
  assert.ok(oppRay.endX < 640 && oppRay.endX > 590);
}

function runMobileNetworkPerfChecks(): void {
  // 1. Backpressure drops redundant continuous move packets when WS queue > 8192 bytes
  assert.equal(
    shouldDropContinuousPvpInputForBackpressure(
      { seq: 10, moveX: 0.8, moveY: 0, aimAngle: 0.2, firing: true },
      12_000
    ),
    true,
    'High WS bufferedAmount must drop redundant continuous move packets to prevent bufferbloat'
  );

  // 2. Normal WS queue never drops inputs
  assert.equal(
    shouldDropContinuousPvpInputForBackpressure(
      { seq: 11, moveX: 0.8, moveY: 0, aimAngle: 0.2, firing: true },
      1024
    ),
    false,
    'Healthy WS queue must send all continuous inputs'
  );

  // 3. Explicit STOP packets are NEVER dropped even under severe backpressure
  assert.equal(
    shouldDropContinuousPvpInputForBackpressure(
      { seq: 12, moveX: 0, moveY: 0, aimAngle: 0.2, firing: false },
      64_000
    ),
    false,
    'Explicit stop input must NEVER be dropped even under severe backpressure'
  );

  // 4. Remote interpolation buffer smoothly absorbs high mobile jitter (up to 170ms delay)
  const buf = new PvpRemoteInterpolationBuffer();
  const pose = {
    x: 400,
    y: 400,
    vx: 250,
    vy: 0,
    hullRotation: 0,
    aimAngle: 0,
  };
  let patch = 1;
  for (let t = 0; t <= 600; t += 33) {
    buf.pushSnapshot(
      t,
      {
        x: 400 + (t / 1000) * 250,
        y: 400,
        vx: 250,
        vy: 0,
        hullRotation: 0,
        aimAngle: 0,
        alive: true,
        lastProcessedInputSeq: 0,
      },
      patch++
    );
  }
  for (let t = 600; t <= 720; t += 16) {
    buf.sample(t, 85, 16, pose);
  }
  const delayMs = buf.getCurrentDelayMs();
  assert.ok(
    delayMs > 90 && delayMs <= 170,
    `Adaptive delay should scale smoothly into mobile jitter range (got ${delayMs.toFixed(1)}ms)`
  );
  assert.ok(
    Number.isFinite(pose.x) && pose.x > 460 && pose.x < 650,
    `Sampled rival pose must stay smooth and bounded under jitter (got x=${pose.x.toFixed(1)})`
  );
}

runVisibilityChecks();
runRaycastChecks();
runMobileNetworkPerfChecks();
console.log(
  '✅ test-pvp-mobile-reticle-and-perf: ALL CHECKS PASSED (mobile-only reticle visibility, raycast/ricochet, WS backpressure, jitter buffer)'
);
