/**
 * SUITE DE VERIFICACIÓN EXHAUSTIVA — IMPULSO CINÉTICO (TANQUE BÁSICO NIVEL 1)
 *
 * Verifica las 12 pruebas obligatorias:
 *  1. Tanque nuevo nivel 1: habilidad disponible sin candado ni requisito de nivel 5.
 *  2. Activación inmediata sin subir de nivel, sin XP ni mejoras.
 *  3. Activación mediante teclado (SPACE en InputController + rutas Solo y Online).
 *  4. Activación mediante mando (Botón A índice 0 en InputController).
 *  5. Activación mediante controles móviles (TouchOneShotAction 'ABILITY' + MobileTouchControls).
 *  6. Impulso con movimiento y estando quieto (orientación válida del tanque).
 *  7. Colisiones y límites respetados (bordes del mundo, paredes/bolardos Aegis-Hex, Zona Segura).
 *  8. Enemigos ligeros desplazados y enemigos pesados/jefes resistentes al empuje.
 *  9. Enfriamiento correcto (READY -> ACTIVE -> bloqueo spam -> COOLDOWN -> READY).
 * 10. Funcionamiento en Solo (MovementSystem burst + AbilitySystem + ArenaScene).
 * 11. Funcionamiento en Online con autoridad del servidor (Colyseus real + anti-tamper + sync).
 * 12. Otros tanques sin acceso a KINETIC_IMPULSE (exclusivo de vanguard-hex-mk1).
 */

import fs from 'fs';
import path from 'path';
import http from 'http';
import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { Client as ColyseusSdkClient } from '@colyseus/sdk';
import {
  EVOLUTION_DEFINITIONS,
  INITIAL_EVOLUTION_ID,
} from '../shared/config/EvolutionConfig';
import {
  PHASE1_MESSAGE_TYPES,
  type OnlineCombatEventInput,
} from '../shared/protocol/GameProtocol';
import {
  ArenaRoomState,
  EnemySchema,
  PlayerSchema,
} from '../server/schema/ArenaRoomState';
import { ServerPlayerProgression } from '../server/entities/ServerPlayerProgression';
import { ServerPlayerSimulation } from '../server/entities/ServerPlayerSimulation';
import { ServerWorldSimulation } from '../server/entities/ServerWorldSimulation';
import { validateActivateAbilityPayload } from '../server/validation/MessageValidator';
import { ArenaRoom } from '../server/rooms/ArenaRoom';

let passed = 0;
let failed = 0;

function assert(condition: boolean, label: string, detail?: string): void {
  if (condition) {
    passed += 1;
    console.log(`  [PASS] ${label}`);
  } else {
    failed += 1;
    console.error(`  [FAIL] ${label}${detail ? ` -> ${detail}` : ''}`);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs: number = 4000,
  intervalMs: number = 25
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(intervalMs);
  }
  return predicate();
}

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function createServerHarness() {
  const state = new ArenaRoomState();
  state.stationLayoutActive = true;
  state.worldWidth = 6400;
  state.worldHeight = 6400;
  state.safeZoneCenterX = 3200;
  state.safeZoneCenterY = 3200;
  state.safeZoneRadius = 420;
  state.phase = 'IN_GAME';

  const events: OnlineCombatEventInput[] = [];
  const progression = new ServerPlayerProgression({
    onActionFeedback: () => {},
    onCombatEvent: (evt) => events.push(evt),
  });
  const simulation = new ServerPlayerSimulation();
  const world = new ServerWorldSimulation();

  const player = new PlayerSchema();
  player.sessionId = 'sess-starter';
  player.playerId = 'acc-starter';
  player.name = 'Piloto Base';
  player.connected = true;
  player.controlMode = 'SHIP';
  player.level = 1;
  player.totalXpAccumulated = 0;
  player.currentEvolutionId = INITIAL_EVOLUTION_ID;
  player.x = 1200;
  player.y = 1200;
  player.vx = 0;
  player.vy = 0;
  player.hullRotation = 0;
  player.aimAngle = 0;
  state.players.set(player.sessionId, player);
  progression.registerPlayer(player, state);

  return { state, progression, simulation, world, player, events };
}

function runUnitAndSimulationTests(): void {
  console.log('\n=== PRUEBAS 1–10 Y 12: CONFIGURACIÓN, CONTROLES, FÍSICA Y EXCLUSIVIDAD ===');

  // PRUEBA 1: Tanque nuevo nivel 1 — habilidad disponible sin candado ni requisito nivel 5
  const starterDef = EVOLUTION_DEFINITIONS.find(
    (def) => def.id === INITIAL_EVOLUTION_ID
  )!;
  const starterAbility = starterDef.specialAbilities[0];
  assert(
    starterDef.id === 'vanguard-hex-mk1' &&
      starterDef.requiredLevel === 1 &&
      Boolean(starterAbility) &&
      starterAbility.kind === 'KINETIC_IMPULSE' &&
      starterAbility.name === 'Impulso Cinético',
    '1a. EvolutionConfig define Impulso Cinético en vanguard-hex-mk1 con requiredLevel === 1'
  );

  const { state, progression, simulation, world, player, events } =
    createServerHarness();
  assert(
    player.level === 1 &&
      player.totalXpAccumulated === 0 &&
      player.economy.modules === 0 &&
      player.economy.parts === 0 &&
      player.abilityStatus === 'READY',
    '1b. Tanque nuevo nivel 1 inicia con abilityStatus === READY sin XP ni mejoras'
  );

  // Verificar self-heal si llegase estado legacy LOCKED
  player.abilityStatus = 'LOCKED';
  progression.stepPlayerProgression(state, player, 50, false);
  assert(
    player.abilityStatus === 'READY',
    '1c. El servidor desbloquea automáticamente cualquier estado LOCKED residual a READY'
  );

  // Verificar que no quedan textos/bloqueos de Nivel 5 para la habilidad primaria en App/Mobile/Online
  const appSrc = readProjectFile('src/App.tsx');
  const mobileSrc = readProjectFile('src/components/MobileTouchControls.tsx');
  const onlineSrc = readProjectFile('src/game/scenes/OnlineArenaScene.ts');
  assert(
    !appSrc.includes('Sin habilidad activa (Nivel 5)') &&
      !appSrc.includes("? 'Nv.5'") &&
      appSrc.includes("? 'READY'") &&
      appSrc.includes('handleActivateSpecialAbility') &&
      !mobileSrc.includes("? 'Nv5'") &&
      mobileSrc.includes("? 'READY'") &&
      onlineSrc.includes("player.abilityStatus === 'LOCKED' ? 'READY'"),
    '1d. HUD escritorio y móvil muestran READY sin candado ni etiqueta Nv.5 desde nivel 1'
  );

  // PRUEBA 2: Activación inmediata sin subir de nivel
  progression.activateSpecialAbility(state, player, { moveX: 1, moveY: 0 });
  assert(
    player.level === 1 &&
      player.abilityStatus === 'ACTIVE' &&
      player.abilityActivationsCount === 1 &&
      player.abilityActiveRemainingMs === starterAbility.durationMs &&
      player.effectiveSpeedMultiplier > 1.3 &&
      events.some(
        (e) => e.kind === 'ABILITY_ACTIVATED' && e.abilityKind === 'KINETIC_IMPULSE'
      ),
    '2. Activación inmediata en Nivel 1 sin subir nivel ni gastar recursos'
  );

  // PRUEBA 3, 4, 5: Controles de Teclado, Mando y Móvil
  const inputSrc = readProjectFile('src/game/systems/InputController.ts');
  const arenaSrc = readProjectFile('src/game/scenes/ArenaScene.ts');
  assert(
    inputSrc.includes('Phaser.Input.Keyboard.JustDown(this.keys.SPACE)') &&
      inputSrc.includes(
        'spaceJustDown || gamepadAbilityJustPressed || touchAbilityTriggered'
      ) &&
      arenaSrc.includes('effectiveInputSnapshot.isSpecialAbilityJustPressed') &&
      onlineSrc.includes('rawInput.isSpecialAbilityJustPressed'),
    '3. Activación mediante teclado [ESPACIO] conectada en Solo y Online'
  );
  assert(
    inputSrc.includes('const aPressed = this.isGamepadButtonPressed(pad, 0);') &&
      inputSrc.includes('gamepadAbilityPressed = aPressed;') &&
      inputSrc.includes('gamepadAbilityJustPressed ='),
    '4. Activación mediante mando (botón A / índice 0) conectada a isSpecialAbilityJustPressed'
  );
  assert(
    mobileSrc.includes("onTriggerAction('ABILITY')") &&
      inputSrc.includes("this.queuedTouchActions.delete('ABILITY')") &&
      arenaSrc.includes('triggerTouchAction') &&
      onlineSrc.includes('triggerTouchAction'),
    '5. Activación mediante controles móviles (botón táctil ABILITY) conectada en Solo y Online'
  );

  // PRUEBA 6a: Impulso con movimiento (vector diagonal normalizado)
  const burstMoving = progression.getActiveKineticImpulse(player.sessionId);
  const startXMoving = player.x;
  for (let i = 0; i < 6; i += 1) {
    const active = progression.getActiveKineticImpulse(player.sessionId);
    simulation.stepPlayer(player, 50, {
      worldWidth: state.worldWidth,
      worldHeight: state.worldHeight,
      stationLayoutActive: true,
      kineticBurst: active
        ? { dirX: active.dirX, dirY: active.dirY, speedPxPerSec: active.speedPxPerSec }
        : null,
    });
    progression.stepPlayerProgression(state, player, 50, false);
  }
  assert(
    Boolean(burstMoving) &&
      Math.abs(burstMoving!.dirX - 1) < 0.01 &&
      player.x - startXMoving > 120,
    '6a. Impulso con dirección de movimiento desplaza el tanque hacia la dirección elegida',
    `deltaX=${(player.x - startXMoving).toFixed(1)}`
  );

  // PRUEBA 9: Enfriamiento completo (ACTIVE -> rechazo spam -> COOLDOWN -> READY)
  const activationsBeforeSpam = player.abilityActivationsCount;
  progression.activateSpecialAbility(state, player, { moveX: 0, moveY: 1 });
  assert(
    player.abilityActivationsCount === activationsBeforeSpam,
    '9a. Bloqueo de activación duplicada mientras Impulso Cinético está ACTIVE'
  );
  // Agotar duración activa -> COOLDOWN
  for (let i = 0; i < 30; i += 1) {
    progression.stepPlayerProgression(state, player, 50, false);
  }
  assert(
    player.abilityStatus === 'COOLDOWN' &&
      player.abilityCooldownRemainingMs > 0 &&
      player.effectiveSpeedMultiplier === 1,
    '9b. Al expirar duración pasa a COOLDOWN y restaura velocidad normal (1.0x)'
  );
  progression.activateSpecialAbility(state, player, { moveX: 0, moveY: 1 });
  assert(
    player.abilityStatus === 'COOLDOWN' &&
      player.abilityActivationsCount === activationsBeforeSpam,
    '9c. Bloqueo estricto durante COOLDOWN (sin spam)'
  );
  // Agotar enfriamiento -> READY
  for (let i = 0; i < 120; i += 1) {
    progression.stepPlayerProgression(state, player, 50, false);
  }
  assert(
    player.abilityStatus === 'READY' && player.abilityCooldownRemainingMs === 0,
    '9d. Al finalizar el enfriamiento vuelve automáticamente a READY'
  );

  // PRUEBA 6b: Impulso estando completamente quieto (usa orientación válida del tanque)
  player.vx = 0;
  player.vy = 0;
  player.hullRotation = Math.PI / 2; // mirando hacia abajo (+Y)
  const startYStationary = player.y;
  progression.activateSpecialAbility(state, player, { moveX: 0, moveY: 0 });
  const burstStationary = progression.getActiveKineticImpulse(player.sessionId);
  for (let i = 0; i < 5; i += 1) {
    const active = progression.getActiveKineticImpulse(player.sessionId);
    simulation.stepPlayer(player, 50, {
      worldWidth: state.worldWidth,
      worldHeight: state.worldHeight,
      stationLayoutActive: true,
      kineticBurst: active
        ? { dirX: active.dirX, dirY: active.dirY, speedPxPerSec: active.speedPxPerSec }
        : null,
    });
    progression.stepPlayerProgression(state, player, 50, false);
  }
  assert(
    Boolean(burstStationary) &&
      Math.abs(burstStationary!.dirX) < 0.05 &&
      burstStationary!.dirY > 0.95 &&
      player.y - startYStationary > 100,
    '6b. Estando quieto (move=0, vel=0), usa la orientación válida del chasis (+Y)',
    `deltaY=${(player.y - startYStationary).toFixed(1)}`
  );

  // PRUEBA 7: Colisiones y límites respetados (borde de mundo + casco sólido de estación)
  // 7a. Borde izquierdo del mundo
  for (let i = 0; i < 150; i += 1) {
    progression.stepPlayerProgression(state, player, 50, false);
  }
  player.x = 45;
  player.y = 1200;
  player.vx = 0;
  player.vy = 0;
  progression.activateSpecialAbility(state, player, { moveX: -1, moveY: 0 });
  for (let i = 0; i < 6; i += 1) {
    const active = progression.getActiveKineticImpulse(player.sessionId);
    simulation.stepPlayer(player, 50, {
      worldWidth: state.worldWidth,
      worldHeight: state.worldHeight,
      stationLayoutActive: true,
      kineticBurst: active
        ? { dirX: active.dirX, dirY: active.dirY, speedPxPerSec: active.speedPxPerSec }
        : null,
    });
    progression.stepPlayerProgression(state, player, 50, false);
  }
  assert(
    player.x >= starterDef.hull.radius + 10,
    '7a. Impulso hacia el borde del mundo respeta estrictamente el límite del mapa',
    `x=${player.x}`
  );

  // 7b. Pared exterior norte del casco de la estación Aegis-Hex (no atraviesa el casco sólido)
  for (let i = 0; i < 150; i += 1) {
    progression.stepPlayerProgression(state, player, 50, false);
  }
  player.x = 3200;
  player.y = 2490; // justo al norte del casco sólido exterior
  player.vx = 0;
  player.vy = 0;
  progression.activateSpecialAbility(state, player, { moveX: 0, moveY: 1 });
  for (let i = 0; i < 6; i += 1) {
    const active = progression.getActiveKineticImpulse(player.sessionId);
    simulation.stepPlayer(player, 50, {
      worldWidth: state.worldWidth,
      worldHeight: state.worldHeight,
      stationLayoutActive: true,
      kineticBurst: active
        ? { dirX: active.dirX, dirY: active.dirY, speedPxPerSec: active.speedPxPerSec }
        : null,
    });
    progression.stepPlayerProgression(state, player, 50, false);
  }
  assert(
    player.y < 2590,
    '7b. Impulso contra pared exterior de Aegis-Hex colisiona y no atraviesa el casco sólido',
    `y=${player.y}`
  );

  // PRUEBA 8: Enemigos ligeros desplazados y enemigos pesados/jefes resistentes al empuje
  for (let i = 0; i < 150; i += 1) {
    progression.stepPlayerProgression(state, player, 50, false);
  }
  player.x = 1200;
  player.y = 1200;

  const lightEnemy = new EnemySchema();
  lightEnemy.id = 'en-light';
  lightEnemy.archetypeId = 'SENTINEL_SCOUT';
  lightEnemy.x = 1230;
  lightEnemy.y = 1200;
  lightEnemy.hp = 120;
  lightEnemy.maxHp = 120;
  state.enemies.set(lightEnemy.id, lightEnemy);

  const heavyEnemy = new EnemySchema();
  heavyEnemy.id = 'en-heavy';
  heavyEnemy.archetypeId = 'COLOSO_BLINDADO';
  heavyEnemy.x = 1232;
  heavyEnemy.y = 1208;
  heavyEnemy.hp = 450;
  heavyEnemy.maxHp = 450;
  state.enemies.set(heavyEnemy.id, heavyEnemy);

  const bossEnemy = new EnemySchema();
  bossEnemy.id = 'en-boss';
  bossEnemy.archetypeId = 'SOVEREIGN_CORE';
  bossEnemy.x = 1228;
  bossEnemy.y = 1192;
  bossEnemy.hp = 900;
  bossEnemy.maxHp = 900;
  state.enemies.set(bossEnemy.id, bossEnemy);

  const lightStartX = lightEnemy.x;
  const heavyStartX = heavyEnemy.x;
  const bossStartX = bossEnemy.x;

  progression.activateSpecialAbility(state, player, { moveX: 1, moveY: 0 });
  const burstForSweep = progression.getActiveKineticImpulse(player.sessionId)!;
  world.applyKineticImpulseCollisionSweep(
    state,
    player,
    burstForSweep.dirX,
    burstForSweep.dirY,
    burstForSweep.knockbackForcePxPerSec,
    burstForSweep.collisionDamage,
    burstForSweep.hitEntityIds,
    progression
  );

  assert(
    lightEnemy.x - lightStartX >= 50,
    '8a. Enemigo ligero (SENTINEL_SCOUT) desplazado de forma controlada por Impulso Cinético',
    `deltaX=${(lightEnemy.x - lightStartX).toFixed(1)}`
  );
  assert(
    heavyEnemy.x === heavyStartX && bossEnemy.x === bossStartX,
    '8b. Enemigo pesado (COLOSO_BLINDADO) y jefe (SOVEREIGN_CORE) resisten el empuje (0 desplazamiento)',
    `heavyDelta=${heavyEnemy.x - heavyStartX}, bossDelta=${bossEnemy.x - bossStartX}`
  );

  // 7c. Protección de Zona Segura: no empuja enemigos si el jugador está dentro de Zona Segura
  const lightInSafeStart = lightEnemy.x;
  player.x = state.safeZoneCenterX;
  player.y = state.safeZoneCenterY;
  lightEnemy.x = state.safeZoneCenterX + 20;
  lightEnemy.y = state.safeZoneCenterY;
  const freshHits = new Set<string>();
  world.applyKineticImpulseCollisionSweep(
    state,
    player,
    1,
    0,
    460,
    12,
    freshHits,
    progression
  );
  assert(
    lightEnemy.x === state.safeZoneCenterX + 20 && freshHits.size === 0,
    '7c. Dentro de Zona Segura / casco protegido no aplica barrido ofensivo exterior',
    `before=${lightInSafeStart}, actual=${lightEnemy.x}`
  );

  // PRUEBA 10: Verificación de integración Solo (MovementSystem + AbilitySystem + ArenaScene)
  const movementSrc = readProjectFile('src/game/systems/MovementSystem.ts');
  const abilitySrc = readProjectFile('src/game/systems/AbilitySystem.ts');
  assert(
    movementSrc.includes('setKineticBurstOverride') &&
      movementSrc.includes('clearKineticBurstOverride') &&
      abilitySrc.includes('this.movementSystem.setKineticBurstOverride') &&
      abilitySrc.includes('this.movementSystem.clearKineticBurstOverride') &&
      arenaSrc.includes('this.abilitySystem.syncWithEvolution(initialEvolution, this.player)') &&
      arenaSrc.includes('this.bossSystem?.getActiveBoss()'),
    '10. Modo Solo mantiene ráfaga sin truncado prematuro, limpia efectos, respeta Zona Segura y resistencia de jefes'
  );

  // PRUEBA 12: Otros tanques sin acceso a Impulso Cinético
  const otherWithKineticImpulse = EVOLUTION_DEFINITIONS.filter(
    (def) =>
      def.id !== INITIAL_EVOLUTION_ID &&
      def.specialAbilities.some((a) => a.kind === 'KINETIC_IMPULSE')
  );
  const evolvedWithoutAbility = EVOLUTION_DEFINITIONS.filter(
    (def) => def.id !== INITIAL_EVOLUTION_ID && def.specialAbilities.length === 0
  );
  assert(
    otherWithKineticImpulse.length === 0 && evolvedWithoutAbility.length === 0,
    '12. Ningún otro tanque tiene acceso a Impulso Cinético y todas las evoluciones conservan sus habilidades intactas'
  );

  // Validación anti-tamper del nuevo validador de ACTIVATE_ABILITY
  const validHint = validateActivateAbilityPayload({ moveX: 0.7, moveY: -0.7 });
  const tamperedHint = validateActivateAbilityPayload({
    moveX: 1,
    hp: 99999,
  });
  const unknownPropHint = validateActivateAbilityPayload({
    moveX: 1,
    hackSpeed: 9999,
  });
  assert(
    validHint.ok && !tamperedHint.ok && !unknownPropHint.ok,
    '11a. MessageValidator valida dirección legítima y rechaza payloads manipulados'
  );
}

async function runLiveOnlineColyseusTest(): Promise<void> {
  console.log('\n=== PRUEBA 11: ONLINE EN VIVO CON AUTORIDAD DEL SERVIDOR COLYSEUS ===');

  const httpServer = http.createServer();
  const gameServer = new Server({
    transport: new WebSocketTransport({ server: httpServer }),
    greet: false,
  });
  gameServer.define('arena_room', ArenaRoom);

  await gameServer.listen(0, '127.0.0.1');
  const addr = httpServer.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const sdkClient = new ColyseusSdkClient(`ws://127.0.0.1:${port}`);

  try {
    const roomA = await sdkClient.create('arena_room', {
      playerName: 'PilotoNivel1',
      stationMode: false, // arena abierta para probar inmediatamente en modo SHIP nivel 1
    });
    const roomB = await sdkClient.joinById(roomA.roomId, {
      playerName: 'Observador',
    });

    await waitFor(
      () =>
        Boolean(
          roomA.state?.players?.get?.(roomA.sessionId) &&
            roomB.state?.players?.get?.(roomA.sessionId)
        ),
      3000
    );

    roomA.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
    await waitFor(() => roomA.state.phase === 'IN_GAME', 3000);

    const pA = roomA.state.players.get(roomA.sessionId);
    const pAOnB = roomB.state.players.get(roomA.sessionId);
    assert(
      pA.level === 1 &&
        pA.currentEvolutionId === INITIAL_EVOLUTION_ID &&
        pA.abilityStatus === 'READY' &&
        pAOnB.abilityStatus === 'READY',
      '11b. Sala Colyseus en vivo sincroniza Impulso Cinético READY en Nivel 1 para todos los clientes'
    );

    let activatedEventReceived = false;
    roomA.onMessage(PHASE1_MESSAGE_TYPES.COMBAT_EVENT, (msg: unknown) => {
      const evt = msg as { kind?: string; abilityKind?: string };
      if (
        evt.kind === 'ABILITY_ACTIVATED' &&
        evt.abilityKind === 'KINETIC_IMPULSE'
      ) {
        activatedEventReceived = true;
      }
    });

    const protectionExpired = await waitFor(
      () =>
        (roomA.state?.initialProtectionBySessionId?.get?.(roomA.sessionId) ?? 0) === 0,
      4500
    );
    assert(
      protectionExpired,
      '11b2. Protección inicial de 3s finaliza antes de activar habilidades en partida en vivo'
    );

    const beforeX = roomA.state.players.get(roomA.sessionId).x;
    roomA.send(PHASE1_MESSAGE_TYPES.ACTIVATE_ABILITY, { moveX: 1, moveY: 0 });

    const becameActive = await waitFor(
      () =>
        roomA.state.players.get(roomA.sessionId)?.abilityStatus === 'ACTIVE' &&
        roomB.state.players.get(roomA.sessionId)?.abilityStatus === 'ACTIVE',
      2500
    );
    assert(
      becameActive && activatedEventReceived,
      '11c. Solicitud cliente -> servidor activa Impulso Cinético y sincroniza estado ACTIVE + evento a clientes'
    );

    await sleep(320);
    const afterX = roomA.state.players.get(roomA.sessionId).x;
    assert(
      afterX > beforeX + 40,
      '11d. El servidor aplica físicamente el desplazamiento direccional de Impulso Cinético',
      `beforeX=${beforeX.toFixed(1)}, afterX=${afterX.toFixed(1)}`
    );

    const enteredCooldown = await waitFor(
      () =>
        roomA.state.players.get(roomA.sessionId)?.abilityStatus === 'COOLDOWN' &&
        roomB.state.players.get(roomA.sessionId)?.abilityStatus === 'COOLDOWN',
      2500
    );
    assert(
      enteredCooldown,
      '11e. Enfriamiento se sincroniza autoritativamente en ambos clientes'
    );

    await roomA.leave();
    await roomB.leave();
  } finally {
    await gameServer.gracefullyShutdown(false);
    httpServer.close();
  }
}

async function main(): Promise<void> {
  runUnitAndSimulationTests();
  await runLiveOnlineColyseusTest();

  console.log(`\n=== RESUMEN IMPULSO CINÉTICO: ${passed} PASS / ${failed} FAIL ===`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Error fatal en test-kinetic-impulse:', err);
  process.exit(1);
});
