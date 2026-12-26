import assert from 'node:assert/strict';
import http from 'node:http';
import { Client } from '@colyseus/sdk';
import {
  INITIAL_PVP_UPGRADE_TIERS,
  PVP_ARENA_COVER_BLOCKS,
  PVP_CLIENT_MESSAGES,
  PVP_COMBAT_CONFIG,
  PVP_FIXED_TICK_MS,
  PVP_LASER_PARRY_CONFIG,
  PVP_PATCH_RATE_MS,
  PVP_PLAYER_RADIUS,
  PVP_ROOM_NAME,
  PVP_SERVER_MESSAGES,
  PVP_TANK_ABILITIES,
  computePvpShipDerivedStats,
  cycleAvailablePvpAmmo,
  type PvpCombatEventPayload,
  type PvpTankId,
} from '../shared/config/PvpConfig';
import { PvpMatchEngine } from '../shared/pvp/PvpMatchEngine';
import { LocalPvpCpuSimulation } from '../src/game/systems/LocalPvpCpuSimulation';
import {
  predictAndReconcileLocalPvpShip,
  resolvePvpPredictionMovement,
  triggerLocalDashBurstPrediction,
  type PvpPendingInputEntry,
  type PvpPredictedPose,
} from '../src/game/systems/PvpOnlinePrediction';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import { createHttpApp } from '../server/http/createHttpApp';
import { PvpArenaRoom } from '../server/rooms/PvpArenaRoom';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs: number = 5000,
  label: string = 'condición'
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await delay(20);
  }
  throw new Error(`Timeout esperando condición: ${label}`);
}

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function createDuelEngine(
  events: PvpCombatEventPayload[],
  tank1: PvpTankId = 'STANDARD',
  tank2: PvpTankId = 'STANDARD'
) {
  const engine = new PvpMatchEngine('test_abilities_dash_wheel', {
    onCombatEvent: (e) => events.push(e),
  });
  const p1 = engine.addParticipant({
    sessionId: 'p1',
    name: 'Alpha',
    slotIndex: 0,
  });
  const p2 = engine.addParticipant({
    sessionId: 'p2',
    name: 'Beta',
    slotIndex: 1,
  });
  p1.ownedTanks.add(tank1);
  p1.activeTankId = tank1;
  p1.pendingTankId = tank1;
  p1.derived = computePvpShipDerivedStats(tank1, p1.activeUpgrades);
  p1.abilityKind = p1.derived.abilitySpec.kind;

  p2.ownedTanks.add(tank2);
  p2.activeTankId = tank2;
  p2.pendingTankId = tank2;
  p2.derived = computePvpShipDerivedStats(tank2, p2.activeUpgrades);
  p2.abilityKind = p2.derived.abilitySpec.kind;

  engine.startCountdown(true);
  p1.spawnShieldRemainingMs = 0;
  p2.spawnShieldRemainingMs = 0;
  p1.shield = 0;
  p2.shield = 0;
  p1.timeSinceLastDamageMs = 0;
  p2.timeSinceLastDamageMs = 0;
  return { engine, p1, p2 };
}

function testFasterLaserCooldown(): void {
  assert.ok(
    PVP_LASER_PARRY_CONFIG.baseCooldownMs <= 900,
    `Cooldown base del láser debería ser <= 900 ms (actual: ${PVP_LASER_PARRY_CONFIG.baseCooldownMs})`
  );
  assert.equal(PVP_PATCH_RATE_MS, 33, 'PVP_PATCH_RATE_MS debe estar sincronizado a 30 Hz (33 ms)');

  const events: PvpCombatEventPayload[] = [];
  const { engine, p1, p2 } = createDuelEngine(events);
  p1.x = 500;
  p1.y = 300;
  p2.x = 760;
  p2.y = 300;

  assert.equal(
    engine.requestLaser('p1', { aimAngle: 0.45 }),
    true,
    'El láser debe activarse inmediatamente'
  );
  assert.ok(
    Math.abs(p1.aimAngle - 0.45) < 0.001,
    'El láser debe usar el ángulo vivo del hint'
  );
  assert.equal(
    p1.laserCooldownRemainingMs,
    PVP_LASER_PARRY_CONFIG.baseCooldownMs,
    'Cooldown inicial del láser debe ser 850 ms'
  );

  for (let i = 0; i < 28; i++) {
    engine.step(PVP_FIXED_TICK_MS);
  }
  assert.equal(p1.laserCooldownRemainingMs, 0, 'El láser debe estar recargado tras ~900 ms');
  assert.equal(engine.requestLaser('p1'), true, 'Debe poder reactivarse el láser tras 850 ms');

  const upgraded = computePvpShipDerivedStats('STANDARD', {
    ...INITIAL_PVP_UPGRADE_TIERS,
    cooldown: 3,
  });
  assert.ok(
    upgraded.laserCooldownMs < PVP_LASER_PARRY_CONFIG.baseCooldownMs,
    'ABL_COOLDOWN debe reducir aún más el cooldown del láser'
  );
  console.log(
    `[OK] Láser rápido: base=${PVP_LASER_PARRY_CONFIG.baseCooldownMs}ms, con ABL_COOLDOWN T3=${upgraded.laserCooldownMs}ms`
  );
}

function testEnhancedShiftDashAndPrediction(): void {
  const events: PvpCombatEventPayload[] = [];
  const { engine, p1, p2 } = createDuelEngine(events);
  p1.x = 400;
  p1.y = 300;
  p2.x = 1800;
  p2.y = 300;

  const startX = p1.x;
  assert.equal(
    engine.requestDash('p1', { moveX: 1, moveY: 0, aimAngle: 0 }),
    true,
    'Dash con SHIFT debe activarse'
  );
  assert.equal(
    p1.dashBurstRemainingMs,
    PVP_COMBAT_CONFIG.dashBurstDurationMs,
    'El dash debe activar el burst sostenido'
  );

  const localPose: PvpPredictedPose = {
    x: startX,
    y: 300,
    vx: 0,
    vy: 0,
    hullRotation: 0,
    aimAngle: 0,
  };
  const pending: PvpPendingInputEntry[] = [];
  const movement = resolvePvpPredictionMovement('STANDARD', INITIAL_PVP_UPGRADE_TIERS);
  triggerLocalDashBurstPrediction(localPose, 1, 0, 0);

  let maxErr = 0;
  for (let i = 0; i < 8; i++) {
    engine.step(PVP_FIXED_TICK_MS);
    predictAndReconcileLocalPvpShip(
      localPose,
      {
        x: p1.x,
        y: p1.y,
        vx: p1.vx,
        vy: p1.vy,
        hullRotation: p1.hullRotation,
        aimAngle: p1.aimAngle,
        alive: p1.alive,
        lastProcessedInputSeq: p1.lastProcessedInputSeq,
      },
      pending,
      0,
      0,
      0,
      PVP_FIXED_TICK_MS,
      movement,
      true
    );
    const err = Math.hypot(localPose.x - p1.x, localPose.y - p1.y);
    if (err > maxErr) maxErr = err;
  }

  const distanceMoved = p1.x - startX;
  assert.ok(
    distanceMoved >= 115,
    `El dash sostenido debe ser notorio (>= 115 px), recorrido real: ${distanceMoved.toFixed(1)} px`
  );
  assert.ok(
    maxErr < 25,
    `La predicción de dash debe mantenerse sincronizada (< 25 px), error máx: ${maxErr.toFixed(1)} px`
  );

  // Colisión sólida durante dash contra un bloque de cobertura
  const block = PVP_ARENA_COVER_BLOCKS[0];
  p1.dashCooldownRemainingMs = 0;
  p1.dashBurstRemainingMs = 0;
  p1.vx = 0;
  p1.vy = 0;
  p1.x = block.x - block.radius - PVP_PLAYER_RADIUS - 35;
  p1.y = block.y;

  assert.equal(engine.requestDash('p1', { moveX: 1, moveY: 0, aimAngle: 0 }), true);
  for (let i = 0; i < 12; i++) {
    engine.step(PVP_FIXED_TICK_MS);
    const distToBlockCenter = Math.hypot(p1.x - block.x, p1.y - block.y);
    assert.ok(
      distToBlockCenter >= block.radius + PVP_PLAYER_RADIUS - 1.5,
      `El dash NUNCA puede atravesar un bloque sólido (dist=${distToBlockCenter.toFixed(1)}, min=${block.radius + PVP_PLAYER_RADIUS})`
    );
  }
  assert.ok(
    p1.x <= block.x - block.radius - PVP_PLAYER_RADIUS + 2,
    'La nave debe detenerse antes de cruzar el bloque sólido'
  );
  console.log(
    `[OK] Dash SHIFT: recorrido=${distanceMoved.toFixed(1)}px, errorPredMáx=${maxErr.toFixed(1)}px, 0 túneles en bloques`
  );
}

function testAllFourTankAbilities(): void {
  // 1) STANDARD — KINETIC_IMPULSE
  {
    const events: PvpCombatEventPayload[] = [];
    const { engine, p1, p2 } = createDuelEngine(events, 'STANDARD', 'STANDARD');
    p1.x = 500;
    p1.y = 300;
    p2.x = 590;
    p2.y = 300;
    const p2HpBefore = p2.hp;

    assert.equal(
      engine.requestAbility('p1', { moveX: 1, moveY: 0, aimAngle: 0 }),
      true,
      'STANDARD debe activar Impulso Cinético'
    );
    assert.equal(p1.abilityKind, 'KINETIC_IMPULSE');
    assert.ok(p1.abilityActiveRemainingMs > 0);
    assert.equal(engine.requestAbility('p1'), false, 'No debe reactivarse mientras está activa');

    for (let i = 0; i < 10; i++) {
      engine.step(PVP_FIXED_TICK_MS);
    }

    assert.ok(p2.hp < p2HpBefore, 'Impulso Cinético debe dañar al rival cercano');
    assert.ok(p2.x > 610, 'Impulso Cinético debe empujar al rival');
    assert.ok(
      events.some((e) => e.kind === 'ABILITY_KINETIC_HIT'),
      'Debe emitirse evento ABILITY_KINETIC_HIT'
    );
    // Avanzar hasta finalizar la duración activa para confirmar el inicio del cooldown
    for (let i = 0; i < 45; i++) {
      engine.step(PVP_FIXED_TICK_MS);
    }
    assert.equal(p1.abilityActiveRemainingMs, 0);
    assert.ok(p1.abilityCooldownRemainingMs > 0, 'Al finalizar la fase activa debe iniciar el cooldown');
    console.log(
      `[OK] Habilidad STANDARD (Impulso Cinético): daño=${p2HpBefore - p2.hp}, empuje=${(p2.x - 590).toFixed(1)}px`
    );
  }

  // 2) VANGUARD — DEVASTATOR_CANNON (carga + disparo pesado + explosión + parryable)
  {
    const events: PvpCombatEventPayload[] = [];
    const { engine, p1, p2 } = createDuelEngine(events, 'VANGUARD', 'STANDARD');
    p1.x = 420;
    p1.y = 300;
    p2.x = 690;
    p2.y = 300;
    const p2HpBefore = p2.hp;

    assert.equal(
      engine.requestAbility('p1', { aimAngle: 0 }),
      true,
      'VANGUARD debe iniciar carga del Cañón Devastador'
    );
    assert.equal(p1.abilityKind, 'DEVASTATOR_CANNON');
    assert.equal(p1.abilityActiveRemainingMs, PVP_TANK_ABILITIES.VANGUARD.durationMs);

    let sawDevastatorProjectile = false;
    for (let i = 0; i < 25; i++) {
      engine.step(PVP_FIXED_TICK_MS);
      for (const proj of engine.projectiles.values()) {
        if (proj.isDevastator) sawDevastatorProjectile = true;
      }
    }
    assert.equal(sawDevastatorProjectile, true, 'Debe generarse proyectil con isDevastator=true');
    assert.ok(
      events.some((e) => e.kind === 'ABILITY_DEVASTATOR_SHOT'),
      'Debe emitirse evento ABILITY_DEVASTATOR_SHOT'
    );
    assert.ok(
      p2.hp <= p2HpBefore - 50,
      `El Cañón Devastador debe infligir daño pesado (HP antes=${p2HpBefore}, después=${p2.hp})`
    );
    console.log(
      `[OK] Habilidad VANGUARD (Cañón Devastador): daño=${p2HpBefore - p2.hp}, isDevastator verificado`
    );

    // Parry láser contra proyectil Devastador
    const eventsParry: PvpCombatEventPayload[] = [];
    const duel2 = createDuelEngine(eventsParry, 'VANGUARD', 'STANDARD');
    duel2.p1.x = 420;
    duel2.p1.y = 300;
    duel2.p2.x = 640;
    duel2.p2.y = 300;
    duel2.p2.aimAngle = Math.PI;
    duel2.engine.requestAbility('p1', { aimAngle: 0 });
    let parried = false;
    for (let i = 0; i < 30; i++) {
      duel2.engine.step(PVP_FIXED_TICK_MS);
      let devProj: { x: number; y: number } | null = null;
      for (const p of duel2.engine.projectiles.values()) {
        if (p.isDevastator) {
          devProj = p;
          break;
        }
      }
      if (devProj && Math.hypot(devProj.x - duel2.p2.x, devProj.y - duel2.p2.y) <= 130) {
        duel2.engine.requestLaser('p2', { aimAngle: Math.PI });
      }
      if (eventsParry.some((e) => e.kind === 'PARRY_DEFLECT')) {
        parried = true;
        break;
      }
    }
    assert.equal(parried, true, 'El proyectil del Cañón Devastador debe ser parryable con láser');
    console.log('[OK] Cañón Devastador desviable con Parry Láser');
  }

  // 3) STRIKER — KINETIC_OVERDRIVE (velocidad + cadencia aumentada)
  {
    const events: PvpCombatEventPayload[] = [];
    const { engine, p1, p2 } = createDuelEngine(events, 'STRIKER', 'STANDARD');
    p1.x = 400;
    p1.y = 300;
    p2.x = 1800;
    p2.y = 300;

    // Medir disparos en 1.5 s sin Sobrecarga
    engine.setParticipantInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
    });
    for (let i = 0; i < 45; i++) engine.step(PVP_FIXED_TICK_MS);
    const baselineShots = engine.getTelemetry().shotsFiredBySession['p1'] ?? 0;

    // Pausar disparos 0.4 s para que no queden proyectiles bloqueando el límite
    engine.setParticipantInput('p1', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
    });
    for (let i = 0; i < 15; i++) engine.step(PVP_FIXED_TICK_MS);
    engine.projectiles.clear();

    // Activar Sobrecarga Cinética y medir disparos + velocidad durante 1.5 s
    const beforeOverdriveShots = engine.getTelemetry().shotsFiredBySession['p1'] ?? 0;
    assert.equal(engine.requestAbility('p1'), true, 'STRIKER debe activar Sobrecarga Cinética');
    assert.equal(p1.abilityKind, 'KINETIC_OVERDRIVE');
    engine.setParticipantInput('p1', {
      seq: 3,
      moveX: 1,
      moveY: 0,
      aimAngle: 0,
      firing: true,
    });
    let maxObservedSpeed = 0;
    for (let i = 0; i < 45; i++) {
      engine.step(PVP_FIXED_TICK_MS);
      const spd = Math.hypot(p1.vx, p1.vy);
      if (spd > maxObservedSpeed) maxObservedSpeed = spd;
      // Limpiar proyectiles lejanos para no topar el cap de 10 proyectiles simultáneos
      if (engine.projectiles.size >= 8) {
        engine.projectiles.clear();
      }
    }
    const overdriveShots =
      (engine.getTelemetry().shotsFiredBySession['p1'] ?? 0) - beforeOverdriveShots;

    assert.ok(
      overdriveShots >= Math.ceil(baselineShots * 1.3),
      `Sobrecarga debe aumentar notablemente los disparos en 1.5s (base=${baselineShots}, overdrive=${overdriveShots})`
    );
    const baseMaxSpeed = computePvpShipDerivedStats('STRIKER', INITIAL_PVP_UPGRADE_TIERS).movement.maxSpeed;
    assert.ok(
      maxObservedSpeed > baseMaxSpeed * 1.2,
      `Sobrecarga Cinética debe aumentar la velocidad máxima real (base=${baseMaxSpeed}, obs=${maxObservedSpeed.toFixed(0)})`
    );
    console.log(
      `[OK] Habilidad STRIKER (Sobrecarga Cinética): disparos 1.5s ${baselineShots} -> ${overdriveShots}, vel=${maxObservedSpeed.toFixed(0)}px/s`
    );
  }

  // 4) AEGIS — ENERGY_SHIELD (absorbe daño antes que HP/escudo pasivo + evento SHATTER)
  {
    const events: PvpCombatEventPayload[] = [];
    const { engine, p1, p2 } = createDuelEngine(events, 'AEGIS', 'STANDARD');
    p1.x = 500;
    p1.y = 300;
    p2.x = 700;
    p2.y = 300;
    p2.aimAngle = Math.PI;
    const p1HpStart = p1.hp;

    assert.equal(engine.requestAbility('p1'), true, 'AEGIS debe activar Escudo de Energía');
    assert.equal(p1.abilityKind, 'ENERGY_SHIELD');
    assert.equal(p1.abilityShieldHp, PVP_TANK_ABILITIES.AEGIS.shieldCapacity);

    engine.setParticipantInput('p2', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: Math.PI,
      firing: true,
    });
    engine.step(PVP_FIXED_TICK_MS);
    engine.setParticipantInput('p2', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: Math.PI,
      firing: false,
    });
    for (let i = 0; i < 12; i++) engine.step(PVP_FIXED_TICK_MS);

    assert.equal(p1.hp, p1HpStart, 'El Escudo de Energía debe absorber el primer impacto antes del HP');
    assert.ok(
      p1.abilityShieldHp < p1.abilityShieldMaxHp && p1.abilityShieldHp > 0,
      `El Escudo de Energía debe haber bajado parcialmente (actual=${p1.abilityShieldHp}/${p1.abilityShieldMaxHp})`
    );

    engine.setParticipantInput('p2', {
      seq: 3,
      moveX: 0,
      moveY: 0,
      aimAngle: Math.PI,
      firing: true,
    });
    for (let i = 0; i < 45; i++) {
      engine.step(PVP_FIXED_TICK_MS);
      if (p1.abilityShieldHp <= 0) break;
    }
    assert.equal(p1.abilityShieldHp, 0, 'El Escudo de Energía debe agotarse tras recibir >80 DMG');
    assert.ok(
      events.some((e) => e.kind === 'ABILITY_SHIELD_BREAK'),
      'Debe emitirse ABILITY_SHIELD_BREAK al romperse el escudo'
    );
    console.log('[OK] Habilidad AEGIS (Escudo de Energía): absorción prioritaria + ruptura verificada');
  }
}

function testMouseWheelAmmoCycling(): void {
  assert.equal(
    cycleAvailablePvpAmmo('NORMAL', { RICOCHET: 0, AREA: 0, STICKY: 0 }, 1),
    'NORMAL'
  );
  assert.equal(
    cycleAvailablePvpAmmo('NORMAL', { RICOCHET: 0, AREA: 0, STICKY: 0 }, -1),
    'NORMAL'
  );

  const reserves = { RICOCHET: 10, AREA: 0, STICKY: 5 };
  assert.equal(cycleAvailablePvpAmmo('NORMAL', reserves, 1), 'RICOCHET');
  assert.equal(cycleAvailablePvpAmmo('RICOCHET', reserves, 1), 'STICKY');
  assert.equal(cycleAvailablePvpAmmo('STICKY', reserves, 1), 'NORMAL');
  assert.equal(cycleAvailablePvpAmmo('NORMAL', reserves, -1), 'STICKY');
  assert.equal(cycleAvailablePvpAmmo('STICKY', reserves, -1), 'RICOCHET');
  assert.equal(cycleAvailablePvpAmmo('RICOCHET', reserves, -1), 'NORMAL');

  const full = { RICOCHET: 4, AREA: 3, STICKY: 2 };
  assert.equal(cycleAvailablePvpAmmo('NORMAL', full, 1), 'RICOCHET');
  assert.equal(cycleAvailablePvpAmmo('RICOCHET', full, 1), 'AREA');
  assert.equal(cycleAvailablePvpAmmo('AREA', full, 1), 'STICKY');
  assert.equal(cycleAvailablePvpAmmo('STICKY', full, 1), 'NORMAL');
  console.log('[OK] Rueda del ratón: ciclo de munición disponible verificado en ambos sentidos');
}

function testCpuUsesTankAbilities(): void {
  const sim = new LocalPvpCpuSimulation({
    difficulty: 'COMPETITOR',
    humanPlayerName: 'Tester',
    skipCountdown: true,
    rng: createSeededRng(20261217),
  });
  for (let tick = 0; tick < 600; tick++) {
    const human = sim.getHumanShip();
    const cpu = sim.getCpuShip();
    const angle = Math.atan2(cpu.y - human.y, cpu.x - human.x);
    sim.setHumanInput({
      seq: tick + 1,
      moveX: Math.cos(angle),
      moveY: Math.sin(angle),
      aimAngle: angle,
      firing: tick % 4 === 0,
    });
    if (tick === 40) {
      sim.requestHumanAbility({
        moveX: Math.cos(angle),
        moveY: Math.sin(angle),
        aimAngle: angle,
      });
    }
    sim.step(PVP_FIXED_TICK_MS);
  }
  const tel = sim.getTelemetry();
  assert.ok(
    tel.cpuAbilitiesExecuted >= 1,
    `La CPU en COMPETIDOR debe usar su habilidad especial (actual=${tel.cpuAbilitiesExecuted})`
  );
  console.log(
    `[OK] CPU COMPETIDOR usa habilidades especiales: cpuAbilitiesExecuted=${tel.cpuAbilitiesExecuted}, dashes=${tel.cpuDashesExecuted}`
  );
}

async function testLiveColyseusAbilityDashLaserSync(): Promise<void> {
  const baseConfig = loadServerConfig();
  const testConfig = {
    ...baseConfig,
    disconnectGraceMsInGame: 300,
  };
  const app = createHttpApp(testConfig);
  const httpServer = http.createServer(app);
  const { gameServer } = createColyseusServer({
    httpServer,
    gracefullyShutdown: false,
    greet: false,
  });

  await gameServer.listen(0, '127.0.0.1');
  const addr = httpServer.address();
  assert.ok(addr && typeof addr === 'object');
  const wsUrl = `ws://127.0.0.1:${addr.port}`;

  const client1 = new Client(wsUrl);
  const client2 = new Client(wsUrl);
  let room1: Awaited<ReturnType<Client['joinOrCreate']>> | null = null;
  let room2: Awaited<ReturnType<Client['joinById']>> | null = null;

  try {
    room1 = await client1.joinOrCreate(PVP_ROOM_NAME, {
      name: 'OnlineAlpha',
    });
    room2 = await client2.joinById(room1.roomId, {
      name: 'OnlineBeta',
    });
    room1.onMessage(PVP_SERVER_MESSAGES.COMBAT_EVENT, () => {});
    room2.onMessage(PVP_SERVER_MESSAGES.COMBAT_EVENT, () => {});
    room1.onMessage(PVP_SERVER_MESSAGES.PREP_LOBBY_STATE, () => {});
    room2.onMessage(PVP_SERVER_MESSAGES.PREP_LOBBY_STATE, () => {});

    // Completar lobby de preparación de 15 s y avanzar cuenta atrás instantáneamente
    const serverRoom = PvpArenaRoom.getActiveRoomById(room1.roomId)!;
    const engine = serverRoom.getEngineForServerTest();
    await waitForCondition(
      () => engine.phase === 'PREPARING',
      4000,
      'PREPARING en ambos clientes'
    );
    room1.send(PVP_CLIENT_MESSAGES.PREP_READY, { ready: true });
    room2.send(PVP_CLIENT_MESSAGES.PREP_READY, { ready: true });
    await waitForCondition(
      () => engine.phase === 'COUNTDOWN',
      4000,
      'COUNTDOWN tras PREP_READY'
    );
    engine.countdownRemainingMs = 10;
    serverRoom.stepSimulation(PVP_FIXED_TICK_MS);

    await waitForCondition(
      () =>
        String((room1!.state as { phase: string }).phase) === 'IN_GAME' &&
        String((room2!.state as { phase: string }).phase) === 'IN_GAME',
      4500,
      'IN_GAME en ambos clientes'
    );

    // 1. Probar DASH con action hint en PVP ONLINE
    room1.send(PVP_CLIENT_MESSAGES.DASH, { moveX: 1, moveY: 0, aimAngle: 0 });
    await waitForCondition(() => {
      const me = (room1!.state as { players: Map<string, { dashCooldownRemainingMs: number }> }).players.get(room1!.sessionId);
      return Boolean(me && Number(me.dashCooldownRemainingMs) > 0);
    }, 2000, 'Dash replicado en Colyseus');

    // 2. Probar ABILITY (ESPACIO) en PVP ONLINE
    room1.send(PVP_CLIENT_MESSAGES.ABILITY, { moveX: 1, moveY: 0, aimAngle: 0 });
    await waitForCondition(() => {
      const me = (room1!.state as {
        players: Map<string, {
          abilityKind: string;
          abilityCooldownRemainingMs: number;
          abilityActiveRemainingMs: number;
        }>;
      }).players.get(room1!.sessionId);
      return Boolean(
        me &&
          String(me.abilityKind) === 'KINETIC_IMPULSE' &&
          Number(me.abilityActiveRemainingMs) > 0
      );
    }, 2000, 'Habilidad ESPACIO replicada en Colyseus');

    // 3. Probar LASER con hint y cooldown corto (<= 850 ms) en PVP ONLINE
    room2.send(PVP_CLIENT_MESSAGES.LASER, { aimAngle: Math.PI });
    await waitForCondition(() => {
      const p2 = (room2!.state as { players: Map<string, { laserCooldownRemainingMs: number }> }).players.get(room2!.sessionId);
      return Boolean(
        p2 &&
          Number(p2.laserCooldownRemainingMs) > 0 &&
          Number(p2.laserCooldownRemainingMs) <= PVP_LASER_PARRY_CONFIG.baseCooldownMs
      );
    }, 2000, 'Láser rápido replicado en Colyseus');

    console.log('[OK] PVP ONLINE (Colyseus 30 Hz): DASH + ABILITY + LASER rápido sincronizados correctamente');
  } finally {
    if (room1) await room1.leave();
    if (room2) await room2.leave();
    await gameServer.gracefullyShutdown(false);
    if (httpServer.listening) {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  }
}

async function main(): Promise<void> {
  testFasterLaserCooldown();
  testEnhancedShiftDashAndPrediction();
  testAllFourTankAbilities();
  testMouseWheelAmmoCycling();
  testCpuUsesTankAbilities();
  await testLiveColyseusAbilityDashLaserSync();
  console.log('\n=== TODAS LAS PRUEBAS PVP (LÁSER RÁPIDO, HABILIDADES ESPACIO, DASH SHIFT, RUEDA BALAS, 30HZ) PASARON ===');
  process.exit(0);
}

main().catch((err) => {
  console.error('[ERROR EN PRUEBA PVP]', err);
  process.exit(1);
});
