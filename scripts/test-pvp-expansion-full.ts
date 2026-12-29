import assert from 'node:assert/strict';
import http from 'node:http';
import { performance } from 'node:perf_hooks';
import { Client } from '@colyseus/sdk';
import {
  PVP_AMMO_CONFIGS,
  PVP_ARENA_COVER_BLOCKS,
  PVP_ARENA_HEIGHT,
  PVP_ARENA_WIDTH,
  PVP_CLIENT_MESSAGES,
  PVP_COMBAT_CONFIG,
  PVP_ECONOMY_CONFIG,
  PVP_FIXED_TICK_MS,
  PVP_KILL_PAUSE_DURATION_MS,
  PVP_LASER_PARRY_CONFIG,
  PVP_MATCH_DURATION_MS,
  PVP_PLAYER_RADIUS,
  PVP_REWARDS,
  PVP_ROOM_NAME,
  PVP_SAFE_ZONES,
  PVP_SERVER_MESSAGES,
  PVP_SHOP_ITEMS_BY_ID,
  PVP_STICKY_DETONATION_MS,
  PVP_TANK_SPECS,
  PVP_TARGET_KILLS,
  isPointInPvpSafeZone,
  type PvpCombatEventPayload,
  type PvpMatchResultPayload,
  type PvpShopPurchaseResult,
} from '../shared/config/PvpConfig';
import {
  PVP_LOCAL_CPU_SESSION_ID,
  PVP_LOCAL_HUMAN_SESSION_ID,
} from '../shared/config/PvpCpuConfig';
import { PvpMatchEngine } from '../shared/pvp/PvpMatchEngine';
import { LocalPvpCpuSimulation } from '../src/game/systems/LocalPvpCpuSimulation';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import { createHttpApp } from '../server/http/createHttpApp';
import { getSharedAccountAuthService } from '../server/auth/AccountAuthService';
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
  onEnd?: (reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT') => void
): {
  engine: PvpMatchEngine;
  p1: ReturnType<PvpMatchEngine['addParticipant']>;
  p2: ReturnType<PvpMatchEngine['addParticipant']>;
} {
  const engine = new PvpMatchEngine('test_duel', {
    onCombatEvent: (e) => events.push(e),
    onMatchEnd: onEnd,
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
  engine.startCountdown(true);
  p1.spawnShieldRemainingMs = 0;
  p2.spawnShieldRemainingMs = 0;
  return { engine, p1, p2 };
}

// ============================================================================
// TEST 1: Parry de precisión con láser + desvío real + fallo temprano/tardío + recarga + Parry CPU
// ============================================================================
function testParryDeflectionAndTiming(): void {
  const events: PvpCombatEventPayload[] = [];
  const { engine, p1, p2 } = createDuelEngine(events);

  // Colocar ambas naves en línea recta despejada
  p1.x = 400;
  p1.y = 260;
  p1.aimAngle = 0;
  p2.x = 640;
  p2.y = 260;
  p2.aimAngle = Math.PI;
  p1.shield = 0;
  p2.shield = 0;

  // 1a. Disparo de P1 hacia P2 y parry oportuno de P2
  engine.setParticipantInput('p1', {
    seq: 1,
    moveX: 0,
    moveY: 0,
    aimAngle: 0,
    firing: true,
  });
  engine.step(PVP_FIXED_TICK_MS);
  engine.setParticipantInput('p1', {
    seq: 2,
    moveX: 0,
    moveY: 0,
    aimAngle: 0,
    firing: false,
  });
  assert.equal(engine.projectiles.size, 1, 'P1 debe haber disparado 1 proyectil');
  const [proj] = Array.from(engine.projectiles.values());
  const originalDamage = proj.damage;
  const originalVx = proj.vx;
  assert.ok(originalVx > 0, 'Proyectil debe viajar hacia P2 (+X)');

  // Avanzar hasta que el proyectil entre cerca del alcance del láser de P2
  let safety = 0;
  while (p2.x - proj.x > p2.derived.laserReachPx - 10 && safety < 30) {
    engine.step(PVP_FIXED_TICK_MS);
    safety += 1;
  }

  // Activar parry en la ventana exacta
  const activated = engine.requestLaser('p2');
  assert.equal(activated, true, 'P2 debe poder activar el láser/parry');
  assert.equal(proj.deflected, true, 'El proyectil debe marcarse como desviado');
  assert.equal(proj.ownerSessionId, 'p2', 'El dueño del proyectil desviado pasa a P2');
  assert.ok(proj.vx < 0, 'La velocidad X debe invertirse de vuelta hacia P1');
  assert.ok(
    proj.damage > originalDamage,
    'El proyectil desviado debe ganar bonificación de daño'
  );
  assert.equal(p2.parriesCount, 1, 'Contador de parries debe subir a 1');
  assert.ok(
    events.some((e) => e.kind === 'PARRY_DEFLECT' && e.actorSessionId === 'p2'),
    'Debe emitirse evento PARRY_DEFLECT'
  );

  // Verificar recarga (no permitir spam inmediato)
  assert.equal(
    engine.requestLaser('p2'),
    false,
    'La recarga debe impedir abusar del parry inmediatamente'
  );

  // Dejar que el proyectil desviado regrese e impacte al atacante original (P1)
  const p1HpBefore = p1.hp;
  for (let i = 0; i < 30; i += 1) {
    engine.step(PVP_FIXED_TICK_MS);
  }
  assert.ok(
    p1.hp < p1HpBefore,
    `El proyectil desviado debe regresar e impactar al atacante P1 (antes=${p1HpBefore}, después=${p1.hp})`
  );

  // 1b. Activación DEMASIADO TEMPRANA: ventana de parry expira antes de que llegue el disparo
  const earlyEvents: PvpCombatEventPayload[] = [];
  const early = createDuelEngine(earlyEvents);
  early.p1.x = 240;
  early.p1.y = 260;
  early.p1.aimAngle = 0;
  early.p2.x = 760;
  early.p2.y = 260;
  early.p2.aimAngle = Math.PI;
  early.p2.shield = 0;

  // P2 activa parry mucho antes de que el disparo se acerque
  assert.equal(early.engine.requestLaser('p2'), true);
  // Avanzar más allá de parryWindowMs (220ms)
  for (let i = 0; i < 10; i += 1) {
    early.engine.step(PVP_FIXED_TICK_MS);
  }
  assert.equal(early.p2.parryWindowRemainingMs, 0, 'Ventana de parry temprana ya expiró');

  // Ahora P1 dispara y P2 sigue en recarga / sin ventana de parry
  early.engine.setParticipantInput('p1', {
    seq: 1,
    moveX: 0,
    moveY: 0,
    aimAngle: 0,
    firing: true,
  });
  early.engine.step(PVP_FIXED_TICK_MS);
  early.engine.setParticipantInput('p1', {
    seq: 2,
    moveX: 0,
    moveY: 0,
    aimAngle: 0,
    firing: false,
  });
  const p2HpBeforeEarly = early.p2.hp;
  for (let i = 0; i < 40; i += 1) {
    early.engine.step(PVP_FIXED_TICK_MS);
  }
  assert.equal(early.p2.parriesCount, 0, 'Un parry demasiado temprano no debe desviar');
  assert.ok(early.p2.hp < p2HpBeforeEarly, 'El proyectil debe impactar a P2 tras parry temprano');

  // 1c. Activación DEMASIADO TARDÍA: P2 intenta activar parry después del impacto
  const lateEvents: PvpCombatEventPayload[] = [];
  const late = createDuelEngine(lateEvents);
  late.p1.x = 400;
  late.p1.y = 260;
  late.p1.aimAngle = 0;
  late.p2.x = 500;
  late.p2.y = 260;
  late.p2.aimAngle = Math.PI;
  late.p2.shield = 0;

  late.engine.setParticipantInput('p1', {
    seq: 1,
    moveX: 0,
    moveY: 0,
    aimAngle: 0,
    firing: true,
  });
  for (let i = 0; i < 10; i += 1) {
    late.engine.step(PVP_FIXED_TICK_MS);
    late.engine.setParticipantInput('p1', {
      seq: i + 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
    });
  }
  assert.ok(late.p2.hp < late.p2.maxHp, 'El disparo ya impactó antes de activar parry');
  late.engine.requestLaser('p2');
  assert.equal(late.p2.parriesCount, 0, 'Activar parry demasiado tarde no debe producir desvío');

  // 1d. Verificar que CPU COMPETIDOR realiza parries reales frente a proyectiles entrantes
  let cpuParried = false;
  for (let attempt = 0; attempt < 4 && !cpuParried; attempt += 1) {
    const cpuSim = new LocalPvpCpuSimulation({
      difficulty: 'COMPETITOR',
      humanPlayerName: 'Tester',
      rng: createSeededRng(4200 + attempt),
      skipCountdown: true,
    });
    const human = cpuSim.getHumanShip();
    const cpu = cpuSim.getCpuShip();
    human.spawnShieldRemainingMs = 0;
    cpu.spawnShieldRemainingMs = 0;
    human.x = 380;
    human.y = 260;
    cpu.x = 640;
    cpu.y = 260;
    cpu.vx = 0;
    cpu.vy = 0;
    cpu.aimAngle = Math.PI;

    for (let tick = 0; tick < 120; tick += 1) {
      const aim = Math.atan2(cpu.y - human.y, cpu.x - human.x);
      cpuSim.setHumanInput({
        seq: tick + 1,
        moveX: 0,
        moveY: 0,
        aimAngle: aim,
        firing: tick % 8 === 0,
      });
      cpuSim.step(PVP_FIXED_TICK_MS);
      if (cpu.parriesCount > 0) {
        cpuParried = true;
        break;
      }
    }
  }
  assert.ok(cpuParried, 'La CPU COMPETIDOR debe reconocer proyectiles y ejecutar parries reales');

  console.log(
    '✓ Test 1: Parry con láser, desvío hacia el atacante, fallo temprano/tardío, recarga y parry de CPU verificados'
  );
}

// ============================================================================
// TEST 2: Láser cuerpo a cuerpo (daño, alcance, recarga y bloqueo por obstáculos)
// ============================================================================
function testLaserMeleeAndObstacleOcclusion(): void {
  const events: PvpCombatEventPayload[] = [];
  const { engine, p1, p2 } = createDuelEngine(events);

  p1.x = 500;
  p1.y = 260;
  p1.aimAngle = 0;
  p2.x = 500 + PVP_LASER_PARRY_CONFIG.baseReachPx - 15;
  p2.y = 260;
  p2.shield = 0;

  const hpBefore = p2.hp;
  assert.equal(engine.requestLaser('p1'), true, 'P1 activa láser cuerpo a cuerpo');
  assert.equal(
    p2.hp,
    hpBefore - PVP_LASER_PARRY_CONFIG.baseMeleeDamage,
    'El láser cuerpo a cuerpo debe aplicar su daño exacto al estar en alcance y ángulo'
  );
  assert.ok(
    events.some((e) => e.kind === 'LASER_HIT' && e.actorSessionId === 'p1'),
    'Debe emitirse evento LASER_HIT'
  );

  // En siguientes ticks de la misma activación no debe golpear una segunda vez
  const hpAfterFirstHit = p2.hp;
  engine.step(PVP_FIXED_TICK_MS);
  engine.step(PVP_FIXED_TICK_MS);
  assert.equal(p2.hp, hpAfterFirstHit, 'Un mismo tajo láser no debe duplicar el daño');

  // Verificar que a media distancia (fuera del rango reducido) el láser NO impacta
  p1.laserCooldownRemainingMs = 0;
  p1.laserActiveRemainingMs = 0;
  p2.x = 500 + PVP_LASER_PARRY_CONFIG.baseReachPx + PVP_PLAYER_RADIUS + 14;
  p2.y = 260;
  const hpOutOfRange = p2.hp;
  assert.equal(engine.requestLaser('p1'), true);
  assert.equal(
    p2.hp,
    hpOutOfRange,
    'El láser cuerpo a cuerpo no debe golpear objetivos fuera de su alcance reducido'
  );

  // Verificar que un bloque sólido intermedio bloquea el láser cuerpo a cuerpo
  const block = PVP_ARENA_COVER_BLOCKS[0];
  p1.laserCooldownRemainingMs = 0;
  p1.laserActiveRemainingMs = 0;
  p1.x = block.x - block.radius - PVP_PLAYER_RADIUS - 6;
  p1.y = block.y;
  p1.aimAngle = 0;
  p2.x = block.x + block.radius + PVP_PLAYER_RADIUS + 6;
  p2.y = block.y;
  // Aumentar alcance temporalmente para asegurar que la única barrera sea el bloque sólido
  p1.derived = { ...p1.derived, laserReachPx: 300 };

  const hpBehindCover = p2.hp;
  assert.equal(engine.requestLaser('p1'), true);
  assert.equal(
    p2.hp,
    hpBehindCover,
    'El láser cuerpo a cuerpo no debe atravesar bloques sólidos de cobertura'
  );

  console.log(
    '✓ Test 2: Láser cuerpo a cuerpo (daño, alcance, no duplicado y bloqueo por obstáculos) verificado'
  );
}

// ============================================================================
// TEST 3: Los 4 tipos de munición (Normal, Rebote, Área con distancia, Pegadiza 1.0 s)
// ============================================================================
function testAllFourAmmoTypes(): void {
  // --- 3a. Munición NORMAL (infinita) ---
  {
    const events: PvpCombatEventPayload[] = [];
    const { engine, p1 } = createDuelEngine(events);
    assert.equal(p1.selectedAmmo, 'NORMAL');
    for (let i = 0; i < 40; i += 1) {
      engine.setParticipantInput('p1', {
        seq: i + 1,
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        firing: true,
      });
      engine.step(PVP_FIXED_TICK_MS);
    }
    assert.ok(
      (engine.getTelemetry().shotsFiredBySession.p1 ?? 0) >= 3,
      'La munición NORMAL debe dispararse de forma ilimitada'
    );
  }

  // --- 3b. Munición de REBOTE (rebotes reales en bloques sólidos y paredes, máx 3) ---
  {
    const events: PvpCombatEventPayload[] = [];
    const { engine, p1, p2 } = createDuelEngine(events);
    p2.x = 1800;
    p2.y = 1400; // lejos de la trayectoria
    const block = PVP_ARENA_COVER_BLOCKS[0];
    p1.x = block.x - block.radius - 95;
    p1.y = block.y - 18;
    p1.aimAngle = 0.08; // ángulo ligero hacia el bloque sólido para rebotar
    p1.ammoReserves.RICOCHET = 5;
    assert.equal(engine.selectAmmo('p1', 'RICOCHET'), true);

    engine.setParticipantInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: p1.aimAngle,
      firing: true,
    });
    engine.step(PVP_FIXED_TICK_MS);
    engine.setParticipantInput('p1', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: p1.aimAngle,
      firing: false,
    });

    assert.equal(p1.ammoReserves.RICOCHET, 4, 'Disparar rebote consume 1 bala');

    for (let i = 0; i < 65; i += 1) {
      engine.step(PVP_FIXED_TICK_MS);
    }

    const bounceEvents = events.filter((e) => e.kind === 'BOUNCE');
    assert.ok(
      bounceEvents.length >= 1,
      `La munición RICOCHET debe rebotar en bloques/paredes (rebotes=${bounceEvents.length})`
    );
    assert.ok(
      bounceEvents.length <= PVP_AMMO_CONFIGS.RICOCHET.maxBounces,
      `No puede exceder el máximo de ${PVP_AMMO_CONFIGS.RICOCHET.maxBounces} rebotes`
    );

    // Probar rebote contra pared superior y destrucción al agotar rebotes
    const wallEvents: PvpCombatEventPayload[] = [];
    const wallDuel = createDuelEngine(wallEvents);
    wallDuel.p2.x = 1800;
    wallDuel.p2.y = 1400;
    wallDuel.p1.x = 600;
    wallDuel.p1.y = 70;
    wallDuel.p1.aimAngle = -Math.PI / 2 + 0.12;
    wallDuel.p1.ammoReserves.RICOCHET = 2;
    wallDuel.engine.selectAmmo('p1', 'RICOCHET');
    wallDuel.engine.setParticipantInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: wallDuel.p1.aimAngle,
      firing: true,
    });
    wallDuel.engine.step(PVP_FIXED_TICK_MS);
    wallDuel.engine.setParticipantInput('p1', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: wallDuel.p1.aimAngle,
      firing: false,
    });
    for (let i = 0; i < 20; i += 1) {
      wallDuel.engine.step(PVP_FIXED_TICK_MS);
    }
    assert.ok(
      wallEvents.some((e) => e.kind === 'BOUNCE'),
      'RICOCHET también debe rebotar contra los límites de la arena'
    );
  }

  // --- 3c. Munición de DAÑO DE ÁREA (explosión + caída por distancia + protección en zona segura) ---
  {
    const measureAreaDamageAtOffset = (offsetFromImpactY: number): number => {
      const events: PvpCombatEventPayload[] = [];
      const { engine, p1, p2 } = createDuelEngine(events);
      const block = PVP_ARENA_COVER_BLOCKS[0];
      // P1 dispara proyectil AREA contra el borde izquierdo del bloque sólido
      p1.x = block.x - block.radius - 130;
      p1.y = block.y;
      p1.aimAngle = 0;
      p1.ammoReserves.AREA = 3;
      engine.selectAmmo('p1', 'AREA');

      // P2 está desplazado verticalmente respecto al punto de explosión
      const impactX = block.x - block.radius - 10;
      p2.x = impactX - 18;
      p2.y = block.y + offsetFromImpactY;
      p2.shield = 0;

      const hpBefore = p2.hp;
      engine.setParticipantInput('p1', {
        seq: 1,
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        firing: true,
      });
      engine.step(PVP_FIXED_TICK_MS);
      engine.setParticipantInput('p1', {
        seq: 2,
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        firing: false,
      });
      for (let i = 0; i < 30; i += 1) {
        engine.step(PVP_FIXED_TICK_MS);
      }
      assert.ok(
        events.some((e) => e.kind === 'EXPLOSION'),
        'La munición AREA debe detonar generando evento EXPLOSION'
      );
      return hpBefore - p2.hp;
    };

    const nearDamage = measureAreaDamageAtOffset(36);
    const farDamage = measureAreaDamageAtOffset(120);
    const outsideRadiusDamage = measureAreaDamageAtOffset(230);

    assert.ok(nearDamage > 0, 'Un objetivo cercano al centro debe recibir daño de área');
    assert.ok(farDamage > 0, 'Un objetivo en el borde del radio debe recibir daño reducido');
    assert.ok(
      nearDamage > farDamage,
      `El daño de área debe depender de la distancia (cerca=${nearDamage}, lejos=${farDamage})`
    );
    assert.equal(
      outsideRadiusDamage,
      0,
      'Fuera del radio de explosión no debe aplicarse daño de área'
    );

    // Verificar que una explosión de área NO daña a nadie dentro de zona segura
    const safeEvents: PvpCombatEventPayload[] = [];
    const safeDuel = createDuelEngine(safeEvents);
    const sz = PVP_SAFE_ZONES[1];
    safeDuel.p2.x = sz.x + sz.width * 0.5;
    safeDuel.p2.y = sz.y + sz.height * 0.5;
    safeDuel.p2.inSafeZone = true;
    safeDuel.p2.shield = 0;
    safeDuel.p1.x = sz.x - 100;
    safeDuel.p1.y = safeDuel.p2.y;
    safeDuel.p1.aimAngle = 0;
    safeDuel.p1.ammoReserves.AREA = 2;
    safeDuel.engine.selectAmmo('p1', 'AREA');

    const safeHpBefore = safeDuel.p2.hp;
    safeDuel.engine.setParticipantInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
    });
    safeDuel.engine.step(PVP_FIXED_TICK_MS);
    safeDuel.engine.setParticipantInput('p1', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
    });
    for (let i = 0; i < 45; i += 1) {
      safeDuel.engine.step(PVP_FIXED_TICK_MS);
    }
    assert.equal(
      safeDuel.p2.hp,
      safeHpBefore,
      'El daño de área nunca debe dañar jugadores dentro de zonas seguras'
    );
  }

  // --- 3d. Munición PEGADIZA (adhesión a nave en movimiento + explosión exacta a 1.0 s + adhesión a superficie) ---
  {
    const events: PvpCombatEventPayload[] = [];
    const { engine, p1, p2 } = createDuelEngine(events);
    p1.x = 360;
    p1.y = 320;
    p1.aimAngle = 0;
    p2.x = 470;
    p2.y = 320;
    p2.shield = 0;
    p1.ammoReserves.STICKY = 3;
    assert.equal(engine.selectAmmo('p1', 'STICKY'), true);

    engine.setParticipantInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
    });
    engine.step(PVP_FIXED_TICK_MS);
    engine.setParticipantInput('p1', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
    });

    // Esperar a que se adhiera a P2
    let attached = false;
    for (let i = 0; i < 20; i += 1) {
      engine.step(PVP_FIXED_TICK_MS);
      const [proj] = Array.from(engine.projectiles.values());
      if (proj && proj.stuck && proj.stuckToSessionId === 'p2') {
        attached = true;
        assert.equal(
          proj.stickyTimerMs,
          PVP_STICKY_DETONATION_MS,
          'Al adherirse, el temporizador debe arrancar exactamente en 1000 ms'
        );
        break;
      }
    }
    assert.ok(attached, 'La bala pegadiza debe adherirse a la nave enemiga');
    assert.ok(
      events.some((e) => e.kind === 'STICKY_ATTACH' && e.targetSessionId === 'p2'),
      'Debe emitirse evento STICKY_ATTACH'
    );

    // Mover a P2 mientras lleva la bala pegada durante 900 ms y comprobar que lo sigue y NO explota antes de 1.0 s
    const hpRightAfterAttach = p2.hp;
    const startP2Y = p2.y;
    let elapsedAttachedMs = 0;
    let detonatedAtMs = -1;

    for (let tick = 1; tick <= 40; tick += 1) {
      engine.setParticipantInput('p2', {
        seq: tick,
        moveX: 0,
        moveY: 1, // P2 se desplaza hacia abajo
        aimAngle: Math.PI,
        firing: false,
      });
      engine.step(PVP_FIXED_TICK_MS);
      elapsedAttachedMs += PVP_FIXED_TICK_MS;

      const detEvent = events.find((e) => e.kind === 'STICKY_DETONATE');
      if (detEvent) {
        detonatedAtMs = elapsedAttachedMs;
        break;
      }

      if (elapsedAttachedMs < 900) {
        const [proj] = Array.from(engine.projectiles.values());
        assert.ok(proj && proj.stuck, 'Antes de 1.0 s la bala pegadiza debe seguir adherida');
        assert.ok(
          Math.hypot(proj.x - p2.x, proj.y - p2.y) <= PVP_PLAYER_RADIUS + 8,
          'La bala pegadiza debe acompañar a la nave enemiga mientras se mueve'
        );
      }
    }

    assert.ok(p2.y > startP2Y + 40, 'P2 se desplazó mientras tenía la bala pegada');
    assert.ok(
      detonatedAtMs >= PVP_STICKY_DETONATION_MS - PVP_FIXED_TICK_MS &&
        detonatedAtMs <= PVP_STICKY_DETONATION_MS + PVP_FIXED_TICK_MS,
      `La bala pegadiza debe detonar exactamente a 1.0 s (detonó a ${detonatedAtMs.toFixed(1)} ms)`
    );
    assert.ok(
      p2.hp < hpRightAfterAttach,
      'La detonación de la bala pegadiza debe infligir daño al enemigo'
    );

    // Probar adhesión a bloque sólido (sin atravesarlo) y detonación a 1.0 s
    const surfEvents: PvpCombatEventPayload[] = [];
    const surf = createDuelEngine(surfEvents);
    const block = PVP_ARENA_COVER_BLOCKS[0];
    surf.p1.x = block.x - block.radius - 95;
    surf.p1.y = block.y;
    surf.p1.aimAngle = 0;
    surf.p2.x = 1800;
    surf.p2.y = 1400;
    surf.p1.ammoReserves.STICKY = 2;
    surf.engine.selectAmmo('p1', 'STICKY');

    surf.engine.setParticipantInput('p1', {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: true,
    });
    surf.engine.step(PVP_FIXED_TICK_MS);
    surf.engine.setParticipantInput('p1', {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
    });

    let stuckToBlock = false;
    let blockDetonated = false;
    for (let i = 0; i < 60; i += 1) {
      surf.engine.step(PVP_FIXED_TICK_MS);
      const [proj] = Array.from(surf.engine.projectiles.values());
      if (proj && proj.stuck && proj.stuckToSessionId === '') {
        stuckToBlock = true;
        const distToBlockCenter = Math.hypot(proj.x - block.x, proj.y - block.y);
        assert.ok(
          distToBlockCenter >= block.radius - 2,
          'La bala pegadiza adherida al bloque no debe atravesar su interior'
        );
      }
      if (surfEvents.some((e) => e.kind === 'STICKY_DETONATE')) {
        blockDetonated = true;
        break;
      }
    }
    assert.ok(stuckToBlock, 'La bala pegadiza debe adherirse a superficies sólidas');
    assert.ok(blockDetonated, 'La bala pegadiza en superficie debe detonar tras 1.0 s');
  }

  console.log(
    '✓ Test 3: 4 tipos de munición (Normal, Rebote, Área con caída por distancia y Pegadiza 1.0 s) verificados'
  );
}

// ============================================================================
// TEST 4: Pausa de 7 s, zonas seguras, tienda táctica, créditos temporales y aplicación post-pausa
// ============================================================================
function testSevenSecondPauseSafeZonesShopAndUpgradeCommit(): void {
  const events: PvpCombatEventPayload[] = [];
  const { engine, p1, p2 } = createDuelEngine(events);

  // Fuera de pausa, la tienda debe estar bloqueada
  const outOfPhaseBuy = engine.purchaseShopItem('p1', 'UPG_HULL');
  assert.equal(outOfPhaseBuy.ok, false, 'No se puede comprar en la tienda durante IN_GAME');

  // Reducir vida de P2 para provocar una eliminación limpia
  p1.x = 400;
  p1.y = 300;
  p1.aimAngle = 0;
  p2.x = 500;
  p2.y = 300;
  p2.shield = 0;
  p2.hp = 10;

  const matchClockBeforeKill = engine.remainingTimeMs;
  engine.requestLaser('p1');

  // Comprobar transición inmediata a pausa de 7 s y zonas seguras opuestas
  assert.equal(engine.phase, 'ROUND_PAUSE', 'Tras eliminar debe iniciar ROUND_PAUSE');
  assert.equal(p1.kills, 1);
  assert.equal(p2.deaths, 1);
  assert.equal(
    engine.pauseRemainingMs,
    PVP_KILL_PAUSE_DURATION_MS,
    'La pausa debe arrancar exactamente en 15000 ms'
  );
  assert.equal(PVP_KILL_PAUSE_DURATION_MS, 15_000, 'La tienda táctica debe durar 15 s');
  assert.equal(p1.inSafeZone, true);
  assert.equal(p2.inSafeZone, true);
  assert.ok(
    isPointInPvpSafeZone(p1.x, p1.y) &&
      p1.x >= PVP_SAFE_ZONES[0].x &&
      p1.x <= PVP_SAFE_ZONES[0].x + PVP_SAFE_ZONES[0].width,
    'P1 debe estar en zona segura izquierda'
  );
  assert.ok(
    isPointInPvpSafeZone(p2.x, p2.y) &&
      p2.x >= PVP_SAFE_ZONES[1].x &&
      p2.x <= PVP_SAFE_ZONES[1].x + PVP_SAFE_ZONES[1].width,
    'P2 debe estar en zona segura derecha'
  );
  assert.equal(
    p1.credits,
    PVP_ECONOMY_CONFIG.startingCredits +
      PVP_ECONOMY_CONFIG.roundStipendCredits +
      PVP_ECONOMY_CONFIG.killBonusCredits,
    'El atacante debe ganar créditos temporales de ronda + bono por eliminación'
  );
  assert.equal(
    p2.credits,
    PVP_ECONOMY_CONFIG.startingCredits + PVP_ECONOMY_CONFIG.roundStipendCredits,
    'El eliminado debe recibir el estipendio táctico de créditos temporales'
  );

  // Dar créditos suficientes a P1 para probar validaciones de tienda
  p1.credits = 500;
  const maxHpBeforeResume = p1.maxHp;
  const activeTankBeforeResume = p1.activeTankId;

  // 4a. Comprar tanque VANGUARD
  const buyTank1 = engine.purchaseShopItem('p1', 'TANK_VANGUARD');
  assert.equal(buyTank1.ok, true, 'Debe permitir comprar tanque VANGUARD');
  assert.equal(p1.pendingTankId, 'VANGUARD');
  assert.equal(
    p1.activeTankId,
    activeTankBeforeResume,
    'El nuevo tanque no debe aplicarse hasta terminar la pausa de 7 s'
  );

  // 4b. Prevenir compra duplicada del mismo tanque
  const dupTank = engine.purchaseShopItem('p1', 'TANK_VANGUARD');
  assert.equal(dupTank.ok, false, 'Debe impedir compra duplicada de un tanque ya adquirido');

  // 4c. Comprar mejora de blindaje UPG_HULL hasta maxTier y verificar bloqueo al exceder maxTier
  const hullItem = PVP_SHOP_ITEMS_BY_ID.UPG_HULL;
  p1.credits = 999;
  for (let tier = 0; tier < hullItem.maxTier; tier += 1) {
    const res = engine.purchaseShopItem('p1', 'UPG_HULL');
    assert.equal(res.ok, true, `Debe permitir comprar UPG_HULL nivel ${tier + 1}`);
  }
  const overMax = engine.purchaseShopItem('p1', 'UPG_HULL');
  assert.equal(overMax.ok, false, 'No debe permitir superar el nivel máximo de una mejora');

  // 4d. Comprar sin saldo suficiente debe ser rechazado
  p1.credits = 10;
  const brokeBuy = engine.purchaseShopItem('p1', 'AMMO_STICKY');
  assert.equal(brokeBuy.ok, false, 'No debe permitir comprar sin créditos temporales suficientes');

  // 4e. Comprar munición y verificar tope de reserva
  p1.credits = 1000;
  let ammoBuyOkCount = 0;
  for (let i = 0; i < 10; i += 1) {
    if (engine.purchaseShopItem('p1', 'AMMO_AREA').ok) {
      ammoBuyOkCount += 1;
    }
  }
  assert.ok(ammoBuyOkCount >= 1);
  assert.equal(
    p1.ammoReserves.AREA,
    PVP_AMMO_CONFIGS.AREA.maxReserve,
    'La reserva de munición no debe exceder el máximo permitido'
  );
  assert.equal(
    engine.purchaseShopItem('p1', 'AMMO_AREA').ok,
    false,
    'Al llegar al máximo de munición debe rechazar más compras'
  );

  // 4f. Durante la pausa, los intentos de salir de la zona segura o atacar deben bloquearse
  assert.equal(engine.requestLaser('p1'), false, 'Láser bloqueado durante pausa');
  assert.equal(engine.requestDash('p1'), false, 'Dash bloqueado durante pausa');

  // 4f-bis. Confirmación parcial LISTO: si solo 1 jugador presiona LISTO, sigue en ROUND_PAUSE;
  // si luego compra otro artículo, su estado LISTO se reinicia.
  const readyOnlyP1 = engine.setRoundPauseReady('p1', true);
  assert.equal(readyOnlyP1.ok, true);
  assert.equal(readyOnlyP1.resumed, false, 'Con un solo jugador LISTO no debe reanudar aún');
  assert.equal(p1.pauseReady, true);
  assert.equal(engine.phase, 'ROUND_PAUSE');
  const buyAfterReady = engine.purchaseShopItem('p1', 'AMMO_RICOCHET');
  assert.equal(buyAfterReady.ok, true);
  assert.equal(p1.pauseReady, false, 'Comprar tras marcar LISTO debe exigir nueva confirmación');

  // Avanzar exactamente 449 ticks (14966.7 ms) -> aún en pausa, cronómetro de partida congelado
  for (let i = 0; i < 449; i += 1) {
    engine.setParticipantInput('p1', {
      seq: i + 1,
      moveX: 1, // intentar salir hacia el centro de la arena
      moveY: 0,
      aimAngle: 0,
      firing: true,
    });
    engine.step(PVP_FIXED_TICK_MS);
    assert.equal(engine.phase, 'ROUND_PAUSE');
    assert.ok(
      isPointInPvpSafeZone(p1.x, p1.y) &&
        p1.x <= PVP_SAFE_ZONES[0].x + PVP_SAFE_ZONES[0].width,
      'P1 no puede abandonar su zona segura durante la pausa'
    );
    assert.equal(engine.projectiles.size, 0, 'No se generan proyectiles en la pausa');
  }
  assert.equal(
    engine.remainingTimeMs,
    matchClockBeforeKill,
    'El cronómetro principal de 2:30 debe permanecer pausado durante los 15 s'
  );
  assert.equal(
    p1.activeTankId,
    activeTankBeforeResume,
    'Aún en pausa: las mejoras/tanque siguen pendientes'
  );
  assert.equal(p1.maxHp, maxHpBeforeResume);

  // Tick 450 (exactamente 15000 ms) -> reanudación simultánea con mejoras aplicadas
  engine.step(PVP_FIXED_TICK_MS);
  assert.equal(engine.phase, 'IN_GAME', 'La ronda debe reanudarse exactamente a los 15.0 s');
  assert.equal(engine.roundNumber, 2);
  assert.equal(p1.activeTankId, 'VANGUARD', 'El tanque comprado debe aplicarse al terminar la pausa');
  assert.ok(
    p1.maxHp > maxHpBeforeResume,
    `La mejora de blindaje debe aplicarse al reanudar (antes=${maxHpBeforeResume}, después=${p1.maxHp})`
  );
  assert.equal(p1.hp, p1.maxHp, 'Al reanudar la nave inicia con vida completa mejorada');
  assert.equal(p1.shield, p1.maxShield, 'Al reanudar la nave inicia con escudo completo');
  assert.equal(p1.inSafeZone, false);
  assert.equal(p2.inSafeZone, false);
  assert.ok(
    PVP_TANK_SPECS.VANGUARD.bonusHp > 0 &&
      events.some((e) => e.kind === 'ROUND_RESUME'),
    'Debe emitirse evento ROUND_RESUME'
  );

  // 4g. Segunda pausa: ambos jugadores presionan LISTO antes de los 15 s -> combate inmediato
  p1.spawnShieldRemainingMs = 0;
  p2.spawnShieldRemainingMs = 0;
  p1.laserCooldownRemainingMs = 0;
  p1.x = 400;
  p1.y = 300;
  p1.aimAngle = 0;
  p2.x = 460;
  p2.y = 300;
  p2.shield = 0;
  p2.hp = 10;
  engine.requestLaser('p1');
  assert.equal(engine.phase, 'ROUND_PAUSE', 'Segunda baja debe abrir pausa de 15 s');
  p1.credits = 500;
  assert.equal(engine.purchaseShopItem('p1', 'TANK_STRIKER').ok, true);
  assert.equal(engine.setRoundPauseReady('p1', true).resumed, false);
  assert.equal(engine.phase, 'ROUND_PAUSE');
  const bothReady = engine.setRoundPauseReady('p2', true);
  assert.equal(bothReady.ok, true);
  assert.equal(bothReady.resumed, true, 'Cuando ambos presionan LISTO debe reanudar de inmediato');
  assert.equal(engine.phase, 'IN_GAME');
  assert.equal(engine.pauseRemainingMs, 0);
  assert.equal(p1.activeTankId, 'STRIKER', 'Las compras pendientes deben aplicarse al reanudar por LISTO');
  assert.equal(p1.pauseReady, false);
  assert.equal(p2.pauseReady, false);

  console.log(
    '✓ Test 4: Pausa exacta de 15 s, zonas seguras, tienda táctica, botón LISTO inmediato y aplicación post-pausa verificados'
  );
}

// ============================================================================
// TEST 5: Victoria inmediata a 10 eliminaciones, fin por tiempo agotado y empate
// ============================================================================
function testWinAtTenKillsTimeoutAndDraw(): void {
  // 5a. Victoria inmediata al alcanzar 10 eliminaciones (SIN entrar en ROUND_PAUSE)
  let endReason: string | null = null;
  const events: PvpCombatEventPayload[] = [];
  const { engine, p1, p2 } = createDuelEngine(events, (r) => {
    endReason = r;
  });

  p1.kills = PVP_TARGET_KILLS - 1;
  p2.deaths = PVP_TARGET_KILLS - 1;
  p1.x = 400;
  p1.y = 300;
  p1.aimAngle = 0;
  p2.x = 480;
  p2.y = 300;
  p2.shield = 0;
  p2.hp = 10;

  engine.requestLaser('p1');
  assert.equal(p1.kills, PVP_TARGET_KILLS);
  assert.equal(
    engine.phase,
    'FINISHED',
    'Al llegar a 10 eliminaciones la partida debe terminar de inmediato sin pausa'
  );
  assert.equal(endReason, 'TARGET_KILLS_REACHED');
  assert.ok(
    events.some((e) => e.kind === 'TEN_KILL_VICTORY' && e.actorSessionId === 'p1'),
    'Debe emitirse evento TEN_KILL_VICTORY'
  );

  // 5b. Victoria por tiempo agotado (2:30)
  let timeoutReason: string | null = null;
  const timeoutDuel = createDuelEngine([], (r) => {
    timeoutReason = r;
  });
  timeoutDuel.p1.kills = 6;
  timeoutDuel.p2.kills = 4;
  timeoutDuel.engine.remainingTimeMs = PVP_FIXED_TICK_MS;
  timeoutDuel.engine.step(PVP_FIXED_TICK_MS);
  assert.equal(timeoutDuel.engine.phase, 'FINISHED');
  assert.equal(timeoutReason, 'TIME_EXPIRED');

  // 5c. Empate por tiempo agotado con eliminaciones iguales (incluyendo CPU)
  const cpuSim = new LocalPvpCpuSimulation({
    difficulty: 'COMPETITOR',
    humanPlayerName: 'EmpatePilot',
    rng: createSeededRng(909),
    skipCountdown: true,
  });
  cpuSim.getHumanShip().kills = 5;
  cpuSim.getCpuShip().kills = 5;
  const drawResult = cpuSim.forceFinishForTest();
  assert.equal(drawResult.outcomeType, 'DRAW');
  assert.equal(drawResult.winnerSessionId, '');
  assert.equal(drawResult.reason, 'TIME_EXPIRED');
  for (const pl of drawResult.players) {
    assert.equal(pl.estelasEarned, 0, 'CPU DRAW otorga 0 Estelas');
    assert.equal(pl.victoryPointsEarned, 0, 'CPU DRAW otorga 0 PV');
    assert.equal(pl.persistedToAccount, false);
  }

  console.log(
    '✓ Test 5: Victoria inmediata a 10 eliminaciones, fin por 2:30 y empate verificados'
  );
}

// ============================================================================
// TEST 6: CPU CONTRA JUGADOR — Compras autónomas en pausa y cero recompensas en 10 kills
// ============================================================================
function testCpuShopDuringPauseAndZeroRewardsOnTenKills(): void {
  const sim = new LocalPvpCpuSimulation({
    difficulty: 'COMPETITOR',
    humanPlayerName: 'Humano',
    rng: createSeededRng(555),
    skipCountdown: true,
  });
  const human = sim.getHumanShip();
  const cpu = sim.getCpuShip();
  human.spawnShieldRemainingMs = 0;
  cpu.spawnShieldRemainingMs = 0;

  // Provocar una eliminación para que entre en ROUND_PAUSE y la CPU compre con sus propios créditos
  cpu.x = 470;
  cpu.y = 300;
  human.x = 400;
  human.y = 300;
  human.aimAngle = 0;
  cpu.shield = 0;
  cpu.hp = 10;
  sim.requestHumanLaser();
  assert.equal(sim.state.phase, 'ROUND_PAUSE');

  cpu.credits = 350;
  const cpuCreditsBefore = cpu.credits;
  // Avanzar los 15 segundos de pausa
  for (let i = 0; i < 455; i += 1) {
    sim.step(PVP_FIXED_TICK_MS);
  }
  assert.equal(sim.state.phase, 'IN_GAME');
  assert.ok(
    cpu.credits < cpuCreditsBefore,
    'La CPU COMPETIDOR debe gastar sus propios créditos en la tienda durante la pausa de 15 s'
  );

  // Llevar a 10 eliminaciones y confirmar cero recompensas competitivas
  human.kills = PVP_TARGET_KILLS - 1;
  human.spawnShieldRemainingMs = 0;
  cpu.spawnShieldRemainingMs = 0;
  human.x = 400;
  human.y = 300;
  human.aimAngle = 0;
  human.laserCooldownRemainingMs = 0;
  cpu.x = 470;
  cpu.y = 300;
  cpu.shield = 0;
  cpu.hp = 10;
  sim.requestHumanLaser();

  const res = sim.getFinalResult();
  assert.ok(res, 'Debe generarse resultado final al alcanzar 10 kills contra CPU');
  assert.equal(res.reason, 'TARGET_KILLS_REACHED');
  assert.equal(res.outcomeType, 'WIN');
  assert.equal(res.winnerSessionId, PVP_LOCAL_HUMAN_SESSION_ID);
  for (const pl of res.players) {
    assert.equal(pl.estelasEarned, 0, 'Victoria a 10 kills contra CPU da 0 Estelas');
    assert.equal(pl.victoryPointsEarned, 0, 'Victoria a 10 kills contra CPU da 0 PV');
    assert.equal(pl.persistedToAccount, false);
  }

  console.log(
    '✓ Test 6: CPU compra autónomamente en la pausa de 7 s y nunca genera recompensas competitivas (ni a 10 kills)'
  );
}

// ============================================================================
// TEST 7: Rendimiento y estabilidad bajo múltiples proyectiles, rebotes, explosiones y parries
// ============================================================================
function testPerformanceAndStabilityUnderHeavyLoad(): void {
  const events: PvpCombatEventPayload[] = [];
  const { engine, p1, p2 } = createDuelEngine(events);

  p1.ammoReserves = { RICOCHET: 60, AREA: 60, STICKY: 60 };
  p2.ammoReserves = { RICOCHET: 60, AREA: 60, STICKY: 60 };

  const ammoCycle = ['NORMAL', 'RICOCHET', 'AREA', 'STICKY'] as const;
  const ticks = 300;
  const t0 = performance.now();

  for (let tick = 0; tick < ticks; tick += 1) {
    if (engine.phase === 'FINISHED') break;
    // Mantener vida alta para sostener combate intenso continuo
    if (engine.phase === 'IN_GAME') {
      p1.hp = Math.max(p1.hp, 60);
      p2.hp = Math.max(p2.hp, 60);
    }

    const ammo = ammoCycle[tick % ammoCycle.length];
    engine.selectAmmo('p1', ammo);
    engine.selectAmmo('p2', ammoCycle[(tick + 1) % ammoCycle.length]);

    const angle1 = Math.atan2(p2.y - p1.y, p2.x - p1.x) + Math.sin(tick * 0.2) * 0.3;
    const angle2 = Math.atan2(p1.y - p2.y, p1.x - p2.x) + Math.cos(tick * 0.2) * 0.3;
    engine.setParticipantInput('p1', {
      seq: tick + 1,
      moveX: Math.sin(tick * 0.08),
      moveY: Math.cos(tick * 0.06),
      aimAngle: angle1,
      firing: true,
    });
    engine.setParticipantInput('p2', {
      seq: tick + 1,
      moveX: -Math.sin(tick * 0.07),
      moveY: -Math.cos(tick * 0.09),
      aimAngle: angle2,
      firing: true,
    });
    if (tick % 18 === 0) {
      engine.requestLaser('p1');
      engine.requestLaser('p2');
    }
    if (tick % 25 === 0) {
      engine.requestDash('p1');
      engine.requestDash('p2');
    }

    engine.step(PVP_FIXED_TICK_MS);

    for (const s of [p1, p2]) {
      assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y), 'Posición de nave debe ser finita');
      assert.ok(
        s.x >= PVP_PLAYER_RADIUS - 0.5 && s.x <= PVP_ARENA_WIDTH - PVP_PLAYER_RADIUS + 0.5,
        'Nave dentro de límites X'
      );
      assert.ok(
        s.y >= PVP_PLAYER_RADIUS - 0.5 && s.y <= PVP_ARENA_HEIGHT - PVP_PLAYER_RADIUS + 0.5,
        'Nave dentro de límites Y'
      );
    }
    assert.ok(
      engine.projectiles.size <= PVP_COMBAT_CONFIG.maxActiveProjectilesPerPlayer * 4,
      'Cantidad de proyectiles simultáneos debe mantenerse acotada'
    );
  }

  const elapsedMs = performance.now() - t0;
  const avgTickMs = elapsedMs / ticks;
  const tel = engine.getTelemetry();

  assert.ok(
    avgTickMs < 2.0,
    `Rendimiento por tick demasiado lento (${avgTickMs.toFixed(3)} ms/tick)`
  );
  assert.ok(
    tel.bouncesCount > 0 || tel.areaExplosionsCount > 0 || tel.stickyAttachmentsCount > 0,
    'La prueba de carga debe ejercitar múltiples mecánicas simultáneas'
  );

  console.log(
    `✓ Test 7: Estabilidad y rendimiento bajo carga verificados — ${ticks} ticks en ${elapsedMs.toFixed(2)} ms (${avgTickMs.toFixed(3)} ms/tick, eventos=${events.length}, rebotes=${tel.bouncesCount}, explosiones=${tel.areaExplosionsCount}, pegadizas=${tel.stickyAttachmentsCount})`
  );
}

// ============================================================================
// TEST 8: INTEGRACIÓN REAL PVP ONLINE (2 clientes Colyseus + servidor autoritativo + tienda + 10 kills + empate + persistencia idempotente)
// ============================================================================
async function testRealOnlinePvpTwoClientsAndRewards(): Promise<void> {
  const baseConfig = loadServerConfig();
  const testConfig = {
    ...baseConfig,
    port: 0,
    standaloneServer: true,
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
  assert.ok(addr && typeof addr === 'object', 'El servidor de prueba debe escuchar en un puerto');
  const wsUrl = `ws://127.0.0.1:${addr.port}`;

  // Registrar 2 cuentas reales en AccountAuthService (persistencia autoritativa)
  const authService = getSharedAccountAuthService();
  const suffix = Date.now().toString(36).slice(-5);
  const regA = await authService.register(
    {
      email: `pvp_a_${suffix}@example.com`,
      username: `PvpAlpha_${suffix}`,
      password: 'StrongPassword123!',
    },
    '127.0.0.1'
  );
  const regB = await authService.register(
    {
      email: `pvp_b_${suffix}@example.com`,
      username: `PvpBeta_${suffix}`,
      password: 'StrongPassword123!',
    },
    '127.0.0.1'
  );

  const clientA = new Client(wsUrl);
  const clientB = new Client(wsUrl);
  const clientC = new Client(wsUrl);

  try {
    // --- PARTIDA 1: 2 clientes reales, tienda durante pausa, victoria a 10 kills y recompensas persistidas ---
    const roomA = await clientA.joinOrCreate(PVP_ROOM_NAME, {
      accessToken: regA.accessToken,
      name: regA.account.username,
    });
    const roomB = await clientB.joinById(roomA.roomId, {
      accessToken: regB.accessToken,
      name: regB.account.username,
    });

    // Un tercer cliente debe ser rechazado (sala bloqueada estrictamente 1 vs 1)
    let thirdRejected = false;
    try {
      await clientC.joinById(roomA.roomId, { name: 'Intruso' });
    } catch {
      thirdRejected = true;
    }
    assert.equal(thirdRejected, true, 'La sala PVP ONLINE debe rechazar a un tercer jugador');

    const serverRoom = PvpArenaRoom.getActiveRoomById(roomA.roomId);
    assert.ok(serverRoom, 'Debe existir instancia activa de PvpArenaRoom en servidor');

    const shopFeedbackA: PvpShopPurchaseResult[] = [];
    let matchResultA: PvpMatchResultPayload | null = null;
    let matchResultB: PvpMatchResultPayload | null = null;

    roomA.onMessage(PVP_SERVER_MESSAGES.SHOP_FEEDBACK, (fb: PvpShopPurchaseResult) => {
      shopFeedbackA.push(fb);
    });
    roomA.onMessage(PVP_SERVER_MESSAGES.MATCH_RESULT, (res: PvpMatchResultPayload) => {
      matchResultA = res;
    });
    roomB.onMessage(PVP_SERVER_MESSAGES.MATCH_RESULT, (res: PvpMatchResultPayload) => {
      matchResultB = res;
    });
    roomA.onMessage(PVP_SERVER_MESSAGES.COMBAT_EVENT, () => {});
    roomB.onMessage(PVP_SERVER_MESSAGES.COMBAT_EVENT, () => {});
    roomA.onMessage(PVP_SERVER_MESSAGES.PREP_LOBBY_STATE, () => {});
    roomB.onMessage(PVP_SERVER_MESSAGES.PREP_LOBBY_STATE, () => {});

    // Completar lobby de preparación de 15 s con ambos jugadores LISTOS
    const engine1 = serverRoom.getEngineForServerTest();
    await waitForCondition(
      () => engine1.phase === 'PREPARING',
      4000,
      'fase PREPARING en partida 1'
    );
    roomA.send(PVP_CLIENT_MESSAGES.PREP_READY, { ready: true });
    roomB.send(PVP_CLIENT_MESSAGES.PREP_READY, { ready: true });
    await waitForCondition(
      () => engine1.phase === 'COUNTDOWN',
      4000,
      'transición a COUNTDOWN tras PREP_READY'
    );

    // Avanzar cuenta atrás en el servidor para entrar en IN_GAME
    engine1.countdownRemainingMs = 10;
    serverRoom.stepSimulation(PVP_FIXED_TICK_MS);
    await waitForCondition(
      () => (roomA.state as { phase: string }).phase === 'IN_GAME',
      3000,
      'fase IN_GAME sincronizada en cliente A'
    );

    // Intento de compra fuera de pausa debe ser rechazado por el servidor
    roomA.send(PVP_CLIENT_MESSAGES.SHOP_BUY, { itemId: 'UPG_HULL' });
    await waitForCondition(
      () => shopFeedbackA.length >= 1,
      3000,
      'respuesta SHOP_FEEDBACK en IN_GAME'
    );
    assert.equal(
      shopFeedbackA[0].ok,
      false,
      'El servidor debe rechazar compras de tienda fuera de pausa'
    );

    // Provocar 1 eliminación en el servidor para entrar en pausa de 7 s
    const shipA = engine1.ships.get(roomA.sessionId)!;
    const shipB = engine1.ships.get(roomB.sessionId)!;
    shipA.spawnShieldRemainingMs = 0;
    shipB.spawnShieldRemainingMs = 0;
    shipA.x = 400;
    shipA.y = 300;
    shipA.aimAngle = 0;
    shipB.x = 470;
    shipB.y = 300;
    shipB.shield = 0;
    shipB.hp = 10;

    roomA.send(PVP_CLIENT_MESSAGES.LASER);
    await waitForCondition(
      () => (roomA.state as { phase: string }).phase === 'ROUND_PAUSE',
      3000,
      'transición a ROUND_PAUSE sincronizada en cliente'
    );

    // En pausa de 7 s, cliente A compra munición RICOCHET y tanque VANGUARD
    shipA.credits = 400;
    roomA.send(PVP_CLIENT_MESSAGES.SHOP_BUY, { itemId: 'AMMO_RICOCHET' });
    roomA.send(PVP_CLIENT_MESSAGES.SHOP_BUY, { itemId: 'TANK_VANGUARD' });
    roomA.send(PVP_CLIENT_MESSAGES.SHOP_BUY, { itemId: 'TANK_VANGUARD' }); // duplicado
    await waitForCondition(
      () => shopFeedbackA.length >= 4,
      3000,
      'respuestas de tienda en ROUND_PAUSE'
    );
    assert.equal(shopFeedbackA[1].ok, true, 'Compra de AMMO_RICOCHET válida en servidor');
    assert.equal(shopFeedbackA[2].ok, true, 'Compra de TANK_VANGUARD válida en servidor');
    assert.equal(shopFeedbackA[3].ok, false, 'Compra duplicada rechazada por servidor');

    // Confirmar LISTO en ambos clientes para reanudar de inmediato antes de los 15 s
    roomA.send(PVP_CLIENT_MESSAGES.PAUSE_READY, { ready: true });
    await waitForCondition(
      () => {
        const players = (roomA.state as { players: Map<string, { pauseReady: boolean }> }).players;
        return Boolean(
          (roomA.state as { phase: string }).phase === 'ROUND_PAUSE' &&
            players.get(roomA.sessionId)?.pauseReady === true
        );
      },
      3000,
      'cliente A marcado como LISTO mientras espera a cliente B'
    );

    roomB.send(PVP_CLIENT_MESSAGES.PAUSE_READY, { ready: true });
    await waitForCondition(
      () => (roomA.state as { phase: string }).phase === 'IN_GAME',
      3000,
      'reanudación inmediata de IN_GAME al confirmar ambos LISTO'
    );

    roomA.send(PVP_CLIENT_MESSAGES.SELECT_AMMO, { ammoType: 'RICOCHET' });
    await waitForCondition(
      () => {
        const players = (roomA.state as { players: Map<string, { activeTankId: string; selectedAmmo: string }> }).players;
        const me = players.get(roomA.sessionId);
        return Boolean(me && me.activeTankId === 'VANGUARD' && me.selectedAmmo === 'RICOCHET');
      },
      3000,
      'tanque VANGUARD y munición RICOCHET sincronizados tras pausa'
    );

    // Llevar a A a 9 eliminaciones y ejecutar la 10ª eliminación real -> victoria inmediata
    shipA.kills = PVP_TARGET_KILLS - 1;
    shipA.spawnShieldRemainingMs = 0;
    shipB.spawnShieldRemainingMs = 0;
    shipA.laserCooldownRemainingMs = 0;
    shipA.x = 400;
    shipA.y = 300;
    shipA.aimAngle = 0;
    shipB.x = 470;
    shipB.y = 300;
    shipB.shield = 0;
    shipB.hp = 10;
    roomA.send(PVP_CLIENT_MESSAGES.LASER);

    await waitForCondition(
      () => matchResultA !== null && matchResultB !== null,
      4000,
      'MATCH_RESULT recibido por ambos clientes tras 10 eliminaciones'
    );

    const res1 = matchResultA!;
    assert.equal(res1.reason, 'TARGET_KILLS_REACHED');
    assert.equal(res1.outcomeType, 'WIN');
    assert.equal(res1.winnerSessionId, roomA.sessionId);

    const playerResA = res1.players.find((p) => p.sessionId === roomA.sessionId)!;
    const playerResB = res1.players.find((p) => p.sessionId === roomB.sessionId)!;

    assert.equal(playerResA.estelasEarned, PVP_REWARDS.WIN.estelas);
    assert.equal(playerResA.victoryPointsEarned, PVP_REWARDS.WIN.victoryPoints);
    assert.equal(playerResA.persistedToAccount, true);
    assert.equal(playerResA.totalEstelas, 100);
    assert.equal(playerResA.totalVictoryPoints, 1);

    assert.equal(playerResB.estelasEarned, PVP_REWARDS.LOSS.estelas);
    assert.equal(playerResB.victoryPointsEarned, PVP_REWARDS.LOSS.victoryPoints);
    assert.equal(playerResB.persistedToAccount, true);
    assert.equal(playerResB.totalEstelas, 40);
    assert.equal(playerResB.totalVictoryPoints, 0);

    // Verificar idempotencia estricta: liquidar de nuevo no duplica recompensas
    await serverRoom.settleMatchRewardsOnce('TARGET_KILLS_REACHED');
    const progressA = await authService.getAccountProgress(regA.account.accountId);
    assert.equal(
      progressA.resources.estelas,
      100,
      'Las Estelas nunca deben duplicarse por doble liquidación'
    );
    assert.equal(progressA.pvp.victoryPoints, 1);

    await roomA.leave();
    await roomB.leave();

    // --- PARTIDA 2: Empate por tiempo agotado (2:30) y persistencia de +20 Estelas / +0 PV ---
    const room2A = await clientA.joinOrCreate(PVP_ROOM_NAME, {
      accessToken: regA.accessToken,
      name: regA.account.username,
    });
    const room2B = await clientB.joinById(room2A.roomId, {
      accessToken: regB.accessToken,
      name: regB.account.username,
    });

    let drawResultA: PvpMatchResultPayload | null = null;
    room2A.onMessage(PVP_SERVER_MESSAGES.MATCH_RESULT, (res: PvpMatchResultPayload) => {
      drawResultA = res;
    });
    room2A.onMessage(PVP_SERVER_MESSAGES.COMBAT_EVENT, () => {});
    room2B.onMessage(PVP_SERVER_MESSAGES.COMBAT_EVENT, () => {});
    room2B.onMessage(PVP_SERVER_MESSAGES.MATCH_RESULT, () => {});
    room2A.onMessage(PVP_SERVER_MESSAGES.PREP_LOBBY_STATE, () => {});
    room2B.onMessage(PVP_SERVER_MESSAGES.PREP_LOBBY_STATE, () => {});

    const serverRoom2 = PvpArenaRoom.getActiveRoomById(room2A.roomId)!;
    const engine2 = serverRoom2.getEngineForServerTest();
    await waitForCondition(
      () => engine2.phase === 'PREPARING',
      4000,
      'fase PREPARING en partida 2'
    );
    room2A.send(PVP_CLIENT_MESSAGES.PREP_READY, { ready: true });
    room2B.send(PVP_CLIENT_MESSAGES.PREP_READY, { ready: true });
    await waitForCondition(
      () => engine2.phase === 'COUNTDOWN',
      4000,
      'transición a COUNTDOWN en partida 2'
    );
    engine2.countdownRemainingMs = 10;
    serverRoom2.stepSimulation(PVP_FIXED_TICK_MS);
    engine2.ships.get(room2A.sessionId)!.kills = 3;
    engine2.ships.get(room2B.sessionId)!.kills = 3;
    await serverRoom2.fastForwardClockForServerTest(PVP_MATCH_DURATION_MS + 100);

    await waitForCondition(
      () => drawResultA !== null,
      4000,
      'MATCH_RESULT de empate por tiempo agotado'
    );

    assert.equal(drawResultA!.outcomeType, 'DRAW');
    assert.equal(drawResultA!.reason, 'TIME_EXPIRED');
    const drawA = drawResultA!.players.find((p) => p.sessionId === room2A.sessionId)!;
    const drawB = drawResultA!.players.find((p) => p.sessionId === room2B.sessionId)!;
    assert.equal(drawA.estelasEarned, PVP_REWARDS.DRAW.estelas);
    assert.equal(drawA.victoryPointsEarned, PVP_REWARDS.DRAW.victoryPoints);
    assert.equal(drawA.totalEstelas, 120); // 100 previos + 20 empate
    assert.equal(drawA.totalVictoryPoints, 1);
    assert.equal(drawB.estelasEarned, PVP_REWARDS.DRAW.estelas);
    assert.equal(drawB.totalEstelas, 60); // 40 previos + 20 empate
    assert.equal(drawB.totalVictoryPoints, 0);

    await room2A.leave();
    await room2B.leave();

    console.log(
      '✓ Test 8: PVP ONLINE real (2 clientes Colyseus, bloqueo 3er cliente, pausa 7 s, tienda autoritativa, 10 kills, empate 2:30 y persistencia idempotente de Estelas/PV) verificado'
    );
  } finally {
    await gameServer.gracefullyShutdown(false);
    if (httpServer.listening) {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  }
}

async function main(): Promise<void> {
  testParryDeflectionAndTiming();
  testLaserMeleeAndObstacleOcclusion();
  testAllFourAmmoTypes();
  testSevenSecondPauseSafeZonesShopAndUpgradeCommit();
  testWinAtTenKillsTimeoutAndDraw();
  testCpuShopDuringPauseAndZeroRewardsOnTenKills();
  testPerformanceAndStabilityUnderHeavyLoad();
  await testRealOnlinePvpTwoClientsAndRewards();

  console.log('\n✅ SUITE COMPLETA DE EXPANSIÓN PVP ONLINE + CPU SUPERADA (8/8 BLOQUES).');
  process.exit(0);
}

main().catch((err) => {
  console.error('❌ FALLÓ LA SUITE DE EXPANSIÓN PVP:', err);
  process.exit(1);
});
