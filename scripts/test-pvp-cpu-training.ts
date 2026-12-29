import assert from 'node:assert/strict';
import {
  PVP_ARENA_COVER_BLOCKS,
  PVP_ARENA_HEIGHT,
  PVP_ARENA_WIDTH,
  PVP_COMBAT_CONFIG,
  PVP_FIXED_TICK_MS,
  PVP_KILL_PAUSE_DURATION_MS,
  PVP_MATCH_DURATION_MS,
  PVP_MOVEMENT_STATS,
  PVP_PLAYER_MAX_HP,
  PVP_PLAYER_RADIUS,
  PVP_SPAWN_SHIELD_MS,
  resolvePvpRewardsForPair,
} from '../shared/config/PvpConfig';
import {
  PVP_CPU_DIFFICULTY_PROFILES,
  PVP_LOCAL_CPU_SESSION_ID,
  PVP_LOCAL_HUMAN_SESSION_ID,
  resolvePvpTrainingOutcome,
  type PvpCpuDifficulty,
} from '../shared/config/PvpCpuConfig';
import { LocalPvpCpuSimulation } from '../src/game/systems/LocalPvpCpuSimulation';
import { LocalPvpTrainingService } from '../src/network/LocalPvpTrainingService';

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function assertShipOutsideAllCoverBlocks(
  label: string,
  x: number,
  y: number
): void {
  assert.ok(
    x >= PVP_PLAYER_RADIUS - 0.5 && x <= PVP_ARENA_WIDTH - PVP_PLAYER_RADIUS + 0.5,
    `${label} salió de los límites X: ${x}`
  );
  assert.ok(
    y >= PVP_PLAYER_RADIUS - 0.5 && y <= PVP_ARENA_HEIGHT - PVP_PLAYER_RADIUS + 0.5,
    `${label} salió de los límites Y: ${y}`
  );
  for (const block of PVP_ARENA_COVER_BLOCKS) {
    const dist = Math.hypot(x - block.x, y - block.y);
    const minDist = block.radius + PVP_PLAYER_RADIUS - 0.75;
    assert.ok(
      dist >= minDist,
      `${label} penetró el bloque sólido ${block.id} (dist=${dist.toFixed(2)}, min=${minDist.toFixed(2)})`
    );
  }
}

function testDifficultyProfiles(): void {
  const beginner = PVP_CPU_DIFFICULTY_PROFILES.BEGINNER;
  const competitor = PVP_CPU_DIFFICULTY_PROFILES.COMPETITOR;

  assert.equal(beginner.label, 'PRINCIPIANTE');
  assert.equal(competitor.label, 'COMPETIDOR');
  assert.ok(
    beginner.reactionIntervalMs > competitor.reactionIntervalMs,
    'Principiante debe tener reacciones más lentas que Competidor'
  );
  assert.ok(
    beginner.aimSpreadRad > competitor.aimSpreadRad,
    'Principiante debe tener mayor dispersión de disparo que Competidor'
  );
  assert.ok(
    competitor.leadFactor > beginner.leadFactor,
    'Competidor debe tener predicción de seguimiento superior'
  );
  assert.ok(
    competitor.strafeWeight > beginner.strafeWeight,
    'Competidor debe realizar más movimientos evasivos'
  );
  assert.ok(
    beginner.minDashDecisionIntervalMs > competitor.minDashDecisionIntervalMs,
    'Principiante debe usar impulsos evasivos con menor frecuencia'
  );
  assert.ok(
    competitor.minDashDecisionIntervalMs >= PVP_COMBAT_CONFIG.dashCooldownMs,
    'Competidor nunca puede superar el cooldown oficial del impulso'
  );
  assert.ok(
    beginner.fireHesitationExtraMs >= 0 && competitor.fireHesitationExtraMs >= 0,
    'Ninguna dificultad puede disparar más rápido que la cadencia base de un jugador'
  );
  console.log('✓ Test 1: Perfiles de dificultad PRINCIPIANTE y COMPETIDOR verificados');
}

function testPhysicsParityAndSolidBlocks(difficulty: PvpCpuDifficulty): void {
  const sim = new LocalPvpCpuSimulation({
    difficulty,
    humanPlayerName: 'Tester',
    rng: createSeededRng(difficulty === 'BEGINNER' ? 101 : 202),
    skipCountdown: true,
  });

  const human = sim.getHumanShip();
  const cpu = sim.getCpuShip();

  // Paridad exacta de atributos iniciales (respetando bonificación cosmética base)
  assert.equal(cpu.hp, cpu.maxHp);
  assert.equal(human.hp, human.maxHp);
  assert.equal(cpu.maxHp, human.maxHp);
  assert.ok(cpu.maxHp >= PVP_PLAYER_MAX_HP);
  assert.equal(cpu.spawnShieldRemainingMs, PVP_SPAWN_SHIELD_MS);
  assert.equal(sim.state.matchDurationMs, PVP_MATCH_DURATION_MS);

  // Colocar a la CPU justo al lado de un bloque sólido central y forzar simulación intensa
  const centerBlock = PVP_ARENA_COVER_BLOCKS[0];
  cpu.x = centerBlock.x + centerBlock.radius + PVP_PLAYER_RADIUS + 4;
  cpu.y = centerBlock.y;
  cpu.vx = -PVP_COMBAT_CONFIG.dashImpulseSpeed;
  cpu.vy = 0;

  let maxObservedSpeed = 0;
  for (let tick = 0; tick < 240; tick += 1) {
    const angleToCpu = Math.atan2(cpu.y - human.y, cpu.x - human.x);
    sim.setHumanInput({
      seq: tick + 1,
      moveX: tick % 80 < 40 ? 1 : -1,
      moveY: tick % 60 < 30 ? 1 : -1,
      aimAngle: angleToCpu,
      firing: tick % 4 === 0,
    });
    sim.step(PVP_FIXED_TICK_MS);

    assertShipOutsideAllCoverBlocks(`CPU(${difficulty}) tick=${tick}`, cpu.x, cpu.y);
    assertShipOutsideAllCoverBlocks(`Human tick=${tick}`, human.x, human.y);

    const speed = Math.hypot(cpu.vx, cpu.vy);
    if (speed > maxObservedSpeed) maxObservedSpeed = speed;

    // Nunca puede exceder velocidad de dash oficial (+ pequeña tolerancia numérica)
    assert.ok(
      speed <= PVP_COMBAT_CONFIG.dashImpulseSpeed + 2,
      `CPU(${difficulty}) superó velocidad máxima permitida: ${speed.toFixed(2)}`
    );

    // Nunca excede límite de proyectiles activos por jugador
    let cpuProjCount = 0;
    sim.state.projectiles.forEach((p) => {
      if (p.ownerSessionId === PVP_LOCAL_CPU_SESSION_ID) cpuProjCount += 1;
    });
    assert.ok(
      cpuProjCount <= PVP_COMBAT_CONFIG.maxActiveProjectilesPerPlayer,
      `CPU(${difficulty}) superó el máximo de proyectiles activos`
    );
  }

  assert.ok(
    maxObservedSpeed <= PVP_COMBAT_CONFIG.dashImpulseSpeed + 2 &&
      maxObservedSpeed > PVP_MOVEMENT_STATS.maxSpeed * 0.4,
    `CPU(${difficulty}) debe moverse activamente dentro de los límites físicos reales`
  );
  console.log(
    `✓ Test 2 (${difficulty}): Paridad física, velocidad y colisiones contra bloques sólidos verificadas`
  );
}

function testDamageKillAndRespawnRules(): void {
  const sim = new LocalPvpCpuSimulation({
    difficulty: 'BEGINNER',
    humanPlayerName: 'Tester',
    rng: createSeededRng(303),
    skipCountdown: true,
  });

  const human = sim.getHumanShip();
  const cpu = sim.getCpuShip();

  // Desactivar escudos iniciales y alinear en zona despejada (sin bloques en medio)
  human.spawnShieldRemainingMs = 0;
  cpu.spawnShieldRemainingMs = 0;
  cpu.shield = 0;
  human.x = 300;
  human.y = 300;
  cpu.x = 460;
  cpu.y = 300;
  human.vx = 0;
  human.vy = 0;
  cpu.vx = 0;
  cpu.vy = 0;

  let enteredPause = false;
  let resumedAfterPause = false;
  let pauseTicks = 0;

  for (let tick = 0; tick < 900; tick += 1) {
    const aim = Math.atan2(cpu.y - human.y, cpu.x - human.x);
    sim.setHumanInput({
      seq: tick + 1,
      moveX: 0,
      moveY: 0,
      aimAngle: aim,
      firing: true,
    });
    sim.step(PVP_FIXED_TICK_MS);

    if (sim.state.phase === 'ROUND_PAUSE' && !enteredPause) {
      enteredPause = true;
      assert.equal(human.kills, 1, 'Al eliminar a la CPU debe sumarse 1 eliminación');
      assert.equal(cpu.deaths, 1, 'Al morir la CPU debe sumarse 1 baja');
      assert.ok(
        sim.state.pauseRemainingMs > 0 &&
          sim.state.pauseRemainingMs <= PVP_KILL_PAUSE_DURATION_MS,
        'Debe iniciarse la pausa sincronizada oficial de 15 segundos'
      );
      assert.equal(human.inSafeZone, true, 'El jugador debe ubicarse en su zona segura');
      assert.equal(cpu.inSafeZone, true, 'La CPU debe ubicarse en su zona segura opuesta');
    } else if (enteredPause && sim.state.phase === 'ROUND_PAUSE') {
      pauseTicks += 1;
      // En pausa táctica nadie puede sufrir daño ni disparar proyectiles
      assert.equal(sim.state.projectiles.size, 0, 'No deben dispararse proyectiles durante la pausa');
      assert.equal(human.hp, human.maxHp, 'Sin daño durante la pausa de zona segura');
      assert.equal(cpu.hp, cpu.maxHp, 'Sin daño a la CPU durante la pausa de zona segura');
    } else if (enteredPause && sim.state.phase === 'IN_GAME' && !resumedAfterPause) {
      resumedAfterPause = true;
      assert.equal(cpu.hp, cpu.maxHp, 'CPU debe reanudar con vida completa');
      assert.ok(
        cpu.spawnShieldRemainingMs > 0,
        'CPU debe reanudar con escudo breve de spawn'
      );
      assert.equal(sim.state.roundNumber, 2, 'Debe avanzar a la ronda 2 tras la pausa');
      break;
    }
  }

  assert.ok(enteredPause, 'La CPU debe poder recibir daño, morir y activar la pausa de 15 segundos');
  assert.ok(resumedAfterPause, 'La ronda debe reanudarse simultáneamente al terminar los 15 segundos');
  const measuredPauseMs = (pauseTicks + 1) * PVP_FIXED_TICK_MS;
  assert.ok(
    Math.abs(measuredPauseMs - PVP_KILL_PAUSE_DURATION_MS) <= PVP_FIXED_TICK_MS * 2,
    `La pausa debe durar exactamente 15s (medido=${measuredPauseMs}ms)`
  );

  // Verificar que presionar LISTO durante una segunda pausa reanuda de inmediato
  human.spawnShieldRemainingMs = 0;
  cpu.spawnShieldRemainingMs = 0;
  human.laserCooldownRemainingMs = 0;
  human.x = 300;
  human.y = 300;
  human.aimAngle = 0;
  cpu.x = 360;
  cpu.y = 300;
  cpu.shield = 0;
  cpu.hp = 10;
  sim.requestHumanLaser();
  assert.equal(sim.state.phase, 'ROUND_PAUSE');
  const readyRes = sim.setHumanPauseReady(true);
  assert.equal(readyRes.ok, true);
  assert.equal(readyRes.resumed, true, 'Al presionar LISTO contra CPU debe reanudar de inmediato');
  assert.equal(sim.state.phase, 'IN_GAME');
  console.log('✓ Test 3: Daño, eliminación, pausa de 15 s, botón LISTO inmediato y reanudación simultánea verificados');
}

function testBehavioralDifferenceBetweenDifficulties(): void {
  const runBenchmark = (difficulty: PvpCpuDifficulty) => {
    const sim = new LocalPvpCpuSimulation({
      difficulty,
      humanPlayerName: 'TargetPilot',
      rng: createSeededRng(777),
      skipCountdown: true,
    });

    const human = sim.getHumanShip();
    const cpu = sim.getCpuShip();
    human.spawnShieldRemainingMs = 0;
    cpu.spawnShieldRemainingMs = 0;
    human.x = 420;
    human.y = 800;
    cpu.x = 920;
    cpu.y = 800;

    // Simular 20 segundos de combate continuo contra un jugador que se mueve en zigzag y dispara
    const totalTicks = 600;
    for (let tick = 0; tick < totalTicks; tick += 1) {
      const tSec = (tick * PVP_FIXED_TICK_MS) / 1000;
      const aimAtCpu = Math.atan2(cpu.y - human.y, cpu.x - human.x);
      sim.setHumanInput({
        seq: tick + 1,
        moveX: Math.sin(tSec * 1.4) * 0.45,
        moveY: Math.cos(tSec * 2.1),
        aimAngle: aimAtCpu,
        firing: tick % 6 === 0,
      });
      sim.step(PVP_FIXED_TICK_MS);
    }

    const telemetry = sim.getTelemetry();
    const accuracy =
      telemetry.cpuShotsFired > 0
        ? telemetry.cpuHitsLanded / telemetry.cpuShotsFired
        : 0;
    return { telemetry, accuracy, cpuKills: cpu.kills };
  };

  const beginnerRes = runBenchmark('BEGINNER');
  const competitorRes = runBenchmark('COMPETITOR');

  assert.ok(
    beginnerRes.telemetry.cpuShotsFired > 0,
    'CPU Principiante debe disparar durante el combate'
  );
  assert.ok(
    competitorRes.telemetry.cpuShotsFired > 0,
    'CPU Competidor debe disparar durante el combate'
  );
  assert.ok(
    competitorRes.telemetry.cpuHitsLanded > beginnerRes.telemetry.cpuHitsLanded,
    `CPU Competidor (${competitorRes.telemetry.cpuHitsLanded} impactos) debe acertar más que Principiante (${beginnerRes.telemetry.cpuHitsLanded} impactos)`
  );
  assert.ok(
    competitorRes.telemetry.cpuDashesExecuted > beginnerRes.telemetry.cpuDashesExecuted,
    `CPU Competidor (${competitorRes.telemetry.cpuDashesExecuted} impulsos) debe usar más impulsos tácticos que Principiante (${beginnerRes.telemetry.cpuDashesExecuted} impulsos)`
  );

  console.log(
    `✓ Test 4: Diferencia real entre dificultades verificada — ` +
      `Principiante (impactos=${beginnerRes.telemetry.cpuHitsLanded}/${beginnerRes.telemetry.cpuShotsFired}, impulsos=${beginnerRes.telemetry.cpuDashesExecuted}) vs ` +
      `Competidor (impactos=${competitorRes.telemetry.cpuHitsLanded}/${competitorRes.telemetry.cpuShotsFired}, impulsos=${competitorRes.telemetry.cpuDashesExecuted})`
  );
}

function testZeroCompetitiveRewardsAndOfflineExecution(): void {
  // 1. Verificar política pura de resultados de entrenamiento para WIN, LOSS y DRAW
  const scenarios = [
    { name: 'WIN', humanKills: 5, cpuKills: 2, expected: 'WIN' as const },
    { name: 'LOSS', humanKills: 1, cpuKills: 4, expected: 'LOSS' as const },
    { name: 'DRAW', humanKills: 3, cpuKills: 3, expected: 'DRAW' as const },
  ];

  for (const sc of scenarios) {
    const res = resolvePvpTrainingOutcome(
      { sessionId: PVP_LOCAL_HUMAN_SESSION_ID, kills: sc.humanKills },
      { sessionId: PVP_LOCAL_CPU_SESSION_ID, kills: sc.cpuKills }
    );
    assert.equal(res.outcomeBySessionId[PVP_LOCAL_HUMAN_SESSION_ID], sc.expected);
    assert.equal(res.estelasEarned, 0, `Entrenamiento ${sc.name} debe dar 0 Estelas`);
    assert.equal(res.victoryPointsEarned, 0, `Entrenamiento ${sc.name} debe dar 0 PV`);
  }

  // 2. Verificar que LocalPvpTrainingService nunca abre sockets ni hace fetch y jamás entrega recompensas
  let networkCallsDetected = 0;
  const originalFetch = globalThis.fetch;
  const originalWebSocket = (globalThis as { WebSocket?: unknown }).WebSocket;

  (globalThis as { fetch: unknown }).fetch = () => {
    networkCallsDetected += 1;
    throw new Error('Entrenamiento CPU no debe usar red');
  };
  (globalThis as { WebSocket: unknown }).WebSocket = class ForbiddenWs {
    constructor() {
      networkCallsDetected += 1;
      throw new Error('Entrenamiento CPU no debe abrir WebSocket');
    }
  };

  try {
    const service = new LocalPvpTrainingService();

    for (const difficulty of ['BEGINNER', 'COMPETITOR'] as const) {
      for (const sc of scenarios) {
        service.startTrainingMatch({
          difficulty,
          playerName: 'PilotoPrueba',
        });

        const sim = service.getSimulation();
        assert.ok(sim, 'Debe existir simulación local activa');

        // Avanzar cuenta atrás completa localmente
        for (let i = 0; i < 100; i += 1) {
          service.stepFrame(PVP_FIXED_TICK_MS);
        }
        assert.equal(service.getSnapshot().phase, 'IN_GAME');
        assert.equal(service.getSnapshot().cpuDifficulty, difficulty);

        sim.getHumanShip().kills = sc.humanKills;
        sim.getCpuShip().kills = sc.cpuKills;

        const finalPayload = sim.forceFinishForTest();
        const snap = service.getSnapshot();

        assert.equal(snap.phase, 'FINISHED');
        assert.equal(snap.rewardsSettled, false);
        assert.equal(snap.matchMode, 'CPU_TRAINING');
        assert.equal(snap.cpuDifficulty, difficulty);
        assert.equal(finalPayload.players.length, 2);

        for (const p of finalPayload.players) {
          assert.equal(
            p.estelasEarned,
            0,
            `CPU(${difficulty})/${sc.name} no puede generar Estelas`
          );
          assert.equal(
            p.victoryPointsEarned,
            0,
            `CPU(${difficulty})/${sc.name} no puede generar Puntos de victoria`
          );
          assert.equal(
            p.persistedToAccount,
            false,
            `CPU(${difficulty})/${sc.name} no puede persistir recompensas en cuenta`
          );
          assert.equal(p.totalEstelas, null);
          assert.equal(p.totalVictoryPoints, null);
        }

        service.stopTrainingMatch();
      }
    }
  } finally {
    (globalThis as { fetch: unknown }).fetch = originalFetch;
    (globalThis as { WebSocket?: unknown }).WebSocket = originalWebSocket;
  }

  assert.equal(
    networkCallsDetected,
    0,
    'Entrenamiento CPU debe ejecutarse 100% local sin red ni Render'
  );

  // 3. Verificar que el cálculo competitivo de PVP Online sigue intacto
  const onlineWin = resolvePvpRewardsForPair(
    { sessionId: 'p1', kills: 4 },
    { sessionId: 'p2', kills: 1 }
  );
  assert.equal(onlineWin.bySessionId.p1.estelas, 100);
  assert.equal(onlineWin.bySessionId.p1.victoryPoints, 1);
  assert.equal(onlineWin.bySessionId.p2.estelas, 40);
  assert.equal(onlineWin.bySessionId.p2.victoryPoints, 0);

  console.log(
    '✓ Test 5: Cero recompensas competitivas, ejecución 100% local sin red y aislamiento del PvP Online verificados'
  );
}

function main(): void {
  testDifficultyProfiles();
  testPhysicsParityAndSolidBlocks('BEGINNER');
  testPhysicsParityAndSolidBlocks('COMPETITOR');
  testDamageKillAndRespawnRules();
  testBehavioralDifferenceBetweenDifficulties();
  testZeroCompetitiveRewardsAndOfflineExecution();
  console.log('\n✅ TODAS LAS PRUEBAS DE ENTRENAMIENTO CPU PVP PASARON EXITOSAMENTE.');
}

main();
