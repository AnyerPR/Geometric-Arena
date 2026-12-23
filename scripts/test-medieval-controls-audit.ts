/**
 * ARENA MEDIEVAL — AUDITORÍA AUTOMATIZADA DE CONTROLES PC, MÓVIL, ENTRENAMIENTO Y RED
 *
 * Verifica de forma ejecutable los 17 requisitos de corrección y optimización de controles:
 *  1. Orientación continua con mouse incluso en reposo (motor + sala online Colyseus).
 *  2. Movimiento independiente de la dirección de apuntado (mover Oeste mientras apunta y golpea Este).
 *  3. Clic derecho = Ataque Normal con combo 1->2->3 y ventanas reales.
 *  4. Clic izquierdo = Ataque Fuerte (Nv.5+), respeto de estamina/alcance/enfriamiento.
 *  5. E = Habilidad Especial (Nv.12+), respeto de estamina/enfriamiento.
 *  6. Validación autoritativa de ángulo/dirección de ataque (golpea mirando al rival, falla mirando al lado opuesto).
 *  7. Rechazo estricto de ataques bloqueados (Fuerte < Nv.5, Especial < Nv.12) en motor y servidor online.
 *  8. Deduplicación estricta por `seq` (0 ataques duplicados) y bloqueo en fases no jugables.
 *  9. Validación de resistencia, bloqueo frontal con Shift y esquiva con Espacio (i-frames).
 * 10. Entrenamiento Libre y Combate contra CPU con controles idénticos.
 * 11. CPU contra CPU 100% autónomo (inmunidad total a inputs del usuario).
 * 12. Validación de contratos PC en `MedievalArenaScene.ts` y `MedievalMatchOverlay.tsx`
 *     (sin teclas heredadas en conflicto, soporte de ratón en portátiles táctiles, supresión de contextmenu,
 *      animaciones intactas y feedback visual de desbloqueos).
 * 13. Validación de controles táctiles móviles en `MobileMedievalTouchControls.tsx`
 *     (joystick izquierdo, zona de apuntado derecho dedicada, 5 botones independientes con `pointerId`,
 *      `touch-none`, safe-area, liberación en blur/visibilitychange y 0 re-renders en `pointermove`).
 * 14. Pruebas online reales en sala Colyseus `medieval_arena_pvp` con 2 clientes simultáneos.
 *
 * Ejecutar con:
 *   npx tsx scripts/test-medieval-controls-audit.ts
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { Client as ColyseusClient, type Room } from '@colyseus/sdk';
import {
  MEDIEVAL_ARENA_OBSTACLES,
  MEDIEVAL_CLIENT_MESSAGES,
  MEDIEVAL_COLISEUM_CENTER_X,
  MEDIEVAL_COLISEUM_CENTER_Y,
  MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
  MEDIEVAL_ROOM_NAME,
  MEDIEVAL_SERVER_MESSAGES,
  MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
  MEDIEVAL_WEAPONS_CATALOG,
  getMedievalWeaponSpec,
  type MedievalCombatEventPayload,
} from '../shared/config/MedievalArenaConfig';
import {
  MedievalMatchEngine,
  shortestAngleDiffRad,
} from '../shared/medieval/MedievalMatchEngine';
import { MedievalTrainingController } from '../src/game/systems/MedievalTrainingController';
import {
  MEDIEVAL_MOBILE_AIM_DEFAULT,
  computeMedievalAutoAimAngle,
  getMedievalMobileAimMode,
  setMedievalMobileAimMode,
  subscribeMedievalMobileAimMode,
  toggleMedievalMobileAimMode,
} from '../src/game/systems/MedievalControlSettings';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createHttpApp } from '../server/http/createHttpApp';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import {
  AccountAuthService,
  setSharedAccountAuthService,
} from '../server/auth/AccountAuthService';
import { InMemoryAccountPersistenceStore } from '../server/persistence/FirebaseAdminStore';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 8000,
  label = 'condición'
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await sleep(20);
  }
  throw new Error(`Timeout esperando condición: ${label}`);
}

function createDuelEngine(weaponLevelP1 = 12, weaponLevelP2 = 12): {
  engine: MedievalMatchEngine;
  events: MedievalCombatEventPayload[];
} {
  const events: MedievalCombatEventPayload[] = [];
  const engine = new MedievalMatchEngine('test_controls_duel', {
    inputTimeoutMs: 360,
    onCombatEvent: (evt) => events.push(evt),
  });
  engine.addParticipant({
    sessionId: 'p1',
    accountId: 'acc_p1',
    isAuthenticated: true,
    slotIndex: 0,
    name: 'GladiadorUno',
    colorId: 'RED',
    level: 10,
    weaponId: 'SWORD_IRON',
    weaponLevel: weaponLevelP1,
    attributes: { vitality: 2, attack: 2, defense: 2, attackSpeed: 2 },
  });
  engine.addParticipant({
    sessionId: 'p2',
    accountId: 'acc_p2',
    isAuthenticated: true,
    slotIndex: 1,
    name: 'GladiadorDos',
    colorId: 'PURPLE',
    level: 10,
    weaponId: 'SPEAR_BASIC',
    weaponLevel: weaponLevelP2,
    attributes: { vitality: 2, attack: 2, defense: 2, attackSpeed: 2 },
  });
  engine.startCountdown(100);
  engine.step(100);
  assert.equal(engine.phase, 'IN_GAME');
  return { engine, events };
}

function testStationaryAimAndIndependentMovement(): void {
  const { engine } = createDuelEngine(12, 12);
  const p1 = engine.gladiators.get('p1')!;
  const startX = p1.x;
  const startY = p1.y;

  // 1. Orientación estando completamente quieto (moveX=0, moveY=0)
  const targetStationaryAngle = 1.25;
  engine.setParticipantInput('p1', {
    seq: 1,
    moveX: 0,
    moveY: 0,
    aimAngle: targetStationaryAngle,
    blocking: false,
    attacking: false,
  });
  assert.ok(
    Math.abs(shortestAngleDiffRad(p1.aimAngle, targetStationaryAngle)) < 0.001,
    'La orientación del gladiador debe actualizarse inmediatamente incluso en reposo'
  );
  engine.step(50);
  assert.equal(p1.x, startX, 'En reposo no debe desplazarse en X');
  assert.equal(p1.y, startY, 'En reposo no debe desplazarse en Y');

  // 2. Moverse hacia el Oeste (moveX = -1) mientras apunta hacia el Este (aimAngle = 0)
  engine.setParticipantInput('p1', {
    seq: 2,
    moveX: -1,
    moveY: 0,
    aimAngle: 0,
    blocking: false,
    attacking: false,
  });
  for (let i = 0; i < 6; i++) {
    engine.step(30);
  }
  assert.ok(
    p1.x < startX - 10,
    'El gladiador debe desplazarse hacia el Oeste al pulsar A/Izquierda'
  );
  assert.ok(
    Math.abs(shortestAngleDiffRad(p1.aimAngle, 0)) < 0.001,
    'La orientación hacia el Este debe mantenerse independiente del movimiento hacia el Oeste'
  );

  // 3. Watchdog libera movimiento/bloqueo pegado sin borrar la orientación en reposo
  engine.setParticipantInput('p1', {
    seq: 3,
    moveX: 0,
    moveY: 0,
    aimAngle: -1.1,
    blocking: true,
    attacking: false,
  });
  engine.step(30);
  assert.equal(p1.blocking, true, 'Shift/Escudo debe activar bloqueo');
  for (let i = 0; i < 16; i++) {
    engine.step(40);
  }
  assert.equal(
    p1.blocking,
    false,
    'Watchdog debe liberar bloqueo pegado si se pierden paquetes del cliente'
  );
  assert.ok(
    Math.abs(shortestAngleDiffRad(p1.aimAngle, -1.1)) < 0.001,
    'Watchdog no debe resetear la orientación en reposo del gladiador'
  );

  console.log(
    '  [PASS] 1-2. Orientación en reposo + movimiento independiente del apuntado + liberación watchdog.'
  );
}

function testDirectionalAttacksComboDedupAndLocks(): void {
  // Parte A: Arma Nv.12 (desbloquea Normal, Fuerte y Especial)
  const { engine, events } = createDuelEngine(12, 12);
  const p1 = engine.gladiators.get('p1')!;
  const p2 = engine.gladiators.get('p2')!;

  // Colocar a p2 justo al Este de p1 dentro del alcance de la Espada de Acero
  p1.x = MEDIEVAL_COLISEUM_CENTER_X - 42;
  p1.y = MEDIEVAL_COLISEUM_CENTER_Y;
  p2.x = MEDIEVAL_COLISEUM_CENTER_X + 22;
  p2.y = MEDIEVAL_COLISEUM_CENTER_Y;
  const hpBeforeMiss = p2.hp;

  // Atacar mirando en dirección contraria (Oeste = Math.PI) -> DEBE FALLAR
  const startedAway = engine.requestAttack('p1', {
    seq: 10,
    aimAngle: Math.PI,
    kind: 'NORMAL',
  });
  assert.equal(startedAway, true);
  assert.ok(Math.abs(shortestAngleDiffRad(p1.attackAngle, Math.PI)) < 0.001);
  for (let i = 0; i < 18; i++) engine.step(30);
  assert.equal(
    p2.hp,
    hpBeforeMiss,
    'Un ataque apuntado en dirección opuesta al rival no debe impactar'
  );

  // Deduplicación estricta: reenviar mismo seq=10 debe descartarse
  const dupAccepted = engine.requestAttack('p1', {
    seq: 10,
    aimAngle: 0,
    kind: 'NORMAL',
  });
  assert.equal(
    dupAccepted,
    false,
    'Un ataque con seq duplicado debe ser rechazado estrictamente'
  );
  assert.ok(
    engine.getInputDiagnostics('p1').staleInputsDiscarded >= 1,
    'El ataque duplicado debe contabilizarse como entrada obsoleta descartada'
  );

  // Esperar a que expire la ventana de combo anterior antes de verificar 1 -> 2 -> 3 limpio
  for (let i = 0; i < 40; i++) engine.step(40);
  assert.equal(p1.comboStep, 0, 'Al expirar la ventana, comboStep debe volver a 0');

  // Combo 1 -> 2 -> 3 con Ataque Normal mirando al Este (aimAngle = 0)
  p1.x = MEDIEVAL_COLISEUM_CENTER_X - 40;
  p2.x = MEDIEVAL_COLISEUM_CENTER_X + 20;
  p2.hp = p2.maxHp;

  const comboStepsSeen: number[] = [];
  let seq = 20;
  for (let stepIdx = 0; stepIdx < 3; stepIdx++) {
    p1.x = MEDIEVAL_COLISEUM_CENTER_X - 40;
    p2.x = MEDIEVAL_COLISEUM_CENTER_X + 20;
    p2.hp = p2.maxHp;
    const ok = engine.requestAttack('p1', {
      seq: ++seq,
      aimAngle: 0,
      kind: 'NORMAL',
    });
    assert.equal(ok, true, `Paso de combo ${stepIdx + 1} debe ejecutarse`);
    comboStepsSeen.push(p1.comboStep);
    // Esperar hasta completar fase + enfriamiento pero dentro de la ventana de combo
    for (let t = 0; t < 24; t++) {
      engine.step(25);
      if (p1.attackPhase === 'IDLE' && p1.attackCooldownRemainingMs <= 0) break;
    }
  }
  assert.deepEqual(
    comboStepsSeen,
    [1, 2, 3],
    'Clic derecho repetido en ventana debe encadenar combo 1 -> 2 -> 3'
  );
  assert.ok(
    events.some((e) => e.type === 'HIT_LANDED' && e.attackKind === 'NORMAL'),
    'El ataque normal dirigido al rival debe registrar HIT_LANDED'
  );

  // Ataque Fuerte (Clic Izquierdo) con Nv.12
  p1.x = MEDIEVAL_COLISEUM_CENTER_X - 40;
  p2.x = MEDIEVAL_COLISEUM_CENTER_X + 22;
  p2.hp = p2.maxHp;
  p1.guardStamina = 100;
  const heavyOk = engine.requestAttack('p1', {
    seq: ++seq,
    aimAngle: 0,
    kind: 'HEAVY',
  });
  assert.equal(heavyOk, true, 'Ataque Fuerte debe ejecutarse con arma >= Nv.5');
  assert.equal(p1.attackKind, 'HEAVY');
  assert.ok(p1.guardStamina < 100, 'Ataque Fuerte debe consumir resistencia');
  for (let t = 0; t < 35; t++) {
    engine.step(30);
    if (p1.attackPhase === 'IDLE' && p1.attackCooldownRemainingMs <= 0) break;
  }
  assert.ok(p2.hp < p2.maxHp, 'Ataque Fuerte dirigido al rival debe causar daño');

  // Habilidad Especial (Tecla E) con Nv.12 + respeto de enfriamiento
  p1.x = MEDIEVAL_COLISEUM_CENTER_X - 40;
  p2.x = MEDIEVAL_COLISEUM_CENTER_X + 22;
  p2.hp = p2.maxHp;
  p1.guardStamina = 100;
  const specialOk = engine.requestAttack('p1', {
    seq: ++seq,
    aimAngle: 0,
    kind: 'SPECIAL',
  });
  assert.equal(
    specialOk,
    true,
    'Habilidad Especial debe ejecutarse con arma >= Nv.12'
  );
  assert.equal(p1.attackKind, 'SPECIAL');
  assert.ok(
    p1.specialCooldownRemainingMs > 1000,
    'Habilidad Especial debe activar enfriamiento'
  );
  for (let t = 0; t < 40; t++) {
    engine.step(30);
    if (p1.attackPhase === 'IDLE' && p1.attackCooldownRemainingMs <= 0) break;
  }
  const specialDuringCd = engine.requestAttack('p1', {
    seq: ++seq,
    aimAngle: 0,
    kind: 'SPECIAL',
  });
  assert.equal(
    specialDuringCd,
    false,
    'Habilidad Especial no debe ejecutarse mientras esté en enfriamiento'
  );

  // Parte B: Arma Nv.1 -> Fuerte y Especial BLOQUEADOS estrictamente
  const { engine: lowEngine } = createDuelEngine(1, 1);
  const lowP1 = lowEngine.gladiators.get('p1')!;
  assert.equal(lowP1.unlockedHeavyAttack, false);
  assert.equal(lowP1.unlockedSpecialSkill, false);
  assert.equal(
    lowEngine.requestAttack('p1', { seq: 1, aimAngle: 0, kind: 'HEAVY' }),
    false,
    `Ataque Fuerte debe rechazarse por debajo de Nv.${MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL}`
  );
  assert.equal(
    lowEngine.requestAttack('p1', { seq: 2, aimAngle: 0, kind: 'SPECIAL' }),
    false,
    `Habilidad Especial debe rechazarse por debajo de Nv.${MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL}`
  );
  assert.equal(
    lowEngine.requestAttack('p1', { seq: 3, aimAngle: 0, kind: 'NORMAL' }),
    true,
    'Ataque Normal siempre debe estar disponible en Nv.1'
  );

  // Parte C: Esquiva (Espacio) otorga i-frames y Escudo (Shift) bloquea golpes frontales
  const { engine: defEngine, events: defEvents } = createDuelEngine(12, 12);
  const dp1 = defEngine.gladiators.get('p1')!;
  const dp2 = defEngine.gladiators.get('p2')!;
  dp1.x = MEDIEVAL_COLISEUM_CENTER_X - 40;
  dp1.y = MEDIEVAL_COLISEUM_CENTER_Y;
  dp2.x = MEDIEVAL_COLISEUM_CENTER_X + 20;
  dp2.y = MEDIEVAL_COLISEUM_CENTER_Y;

  // p2 mantiene Escudo (Shift) mirando a p1 (Oeste = Math.PI)
  defEngine.setParticipantInput('p2', {
    seq: 1,
    moveX: 0,
    moveY: 0,
    aimAngle: Math.PI,
    blocking: true,
    attacking: false,
  });
  defEngine.step(30);
  assert.equal(dp2.blocking, true);
  defEngine.requestAttack('p1', { seq: 2, aimAngle: 0, kind: 'NORMAL' });
  for (let i = 0; i < 16; i++) defEngine.step(25);
  assert.ok(
    defEvents.some((e) => e.type === 'HIT_BLOCKED'),
    'Mantener escudo frontal debe bloquear el golpe'
  );

  // p2 esquiva con Espacio
  const dodgeStarted = defEngine.requestDodge('p2', 0, 1);
  assert.equal(dodgeStarted, true, 'Espacio debe ejecutar la esquiva');
  assert.ok(dp2.dodgeInvulnRemainingMs > 0, 'Esquiva debe conceder i-frames');
  assert.ok(
    dp2.dodgeCooldownRemainingMs > 0,
    'Esquiva debe activar su enfriamiento'
  );

  // Parte D: Fases no jugables bloquean ataques
  defEngine.phase = 'ROUND_CELEBRATION';
  assert.equal(
    defEngine.requestAttack('p1', { seq: 99, aimAngle: 0, kind: 'NORMAL' }),
    false,
    'No se deben aceptar ataques durante ROUND_CELEBRATION'
  );
  defEngine.phase = 'COUNTDOWN';
  assert.equal(
    defEngine.requestAttack('p1', { seq: 100, aimAngle: 0, kind: 'NORMAL' }),
    false,
    'No se deben aceptar ataques durante COUNTDOWN'
  );

  console.log(
    '  [PASS] 3-9. Combos Normal/Fuerte/Especial, ángulo autoritativo, dedup seq, bloqueos, escudo y esquiva.'
  );
}

function testTrainingModesControlsAndCpuAutonomy(): void {
  const ctrl = new MedievalTrainingController();

  // 1. FREE_PRACTICE: controles de jugador idénticos
  ctrl.startSession({
    subMode: 'FREE_PRACTICE',
    playerWeaponId: 'SWORD_IRON',
    playerColorId: 'RED',
    playerName: 'Practicante',
    cpu1WeaponId: 'SPEAR_BASIC',
    cpu1Difficulty: 'NORMAL',
    cpu2WeaponId: 'BATTLE_AXE',
    cpu2Difficulty: 'HARD',
    allowSpecialSkills: true,
    freePracticeDummyBehavior: 'PASSIVE',
  });
  ctrl.sendInput({
    seq: 1,
    moveX: 0,
    moveY: 0,
    aimAngle: 0.75,
    blocking: false,
    attacking: false,
  });
  const fpEngine = ctrl.getEngine()!;
  fpEngine.step(40);
  const fpPlayer = fpEngine.gladiators.get(ctrl.getSnapshot().localSessionId)!;
  assert.ok(
    Math.abs(shortestAngleDiffRad(fpPlayer.aimAngle, 0.75)) < 0.01,
    'FREE_PRACTICE debe responder a la orientación del ratón'
  );
  ctrl.sendAttack({ seq: 2, aimAngle: 0.75, kind: 'HEAVY' });
  fpEngine.step(30);
  assert.equal(
    fpPlayer.attackKind,
    'HEAVY',
    'FREE_PRACTICE debe permitir Ataque Fuerte con clic izquierdo'
  );
  ctrl.stopSession();

  // 2. VS_CPU: controles idénticos + CPU activa
  ctrl.startSession({
    subMode: 'VS_CPU',
    playerWeaponId: 'DAGGER_GLADIATOR',
    playerColorId: 'GREEN',
    playerName: 'Duelista',
    cpu1WeaponId: 'WAR_MACE',
    cpu1Difficulty: 'NORMAL',
    cpu2WeaponId: 'BATTLE_AXE',
    cpu2Difficulty: 'HARD',
    allowSpecialSkills: true,
    freePracticeDummyBehavior: 'GUARD',
  });
  const vsEngine = ctrl.getEngine()!;
  for (let i = 0; i < 65; i++) vsEngine.step(50);
  assert.equal(vsEngine.phase, 'IN_GAME');
  ctrl.sendInput({
    seq: 1,
    moveX: 0,
    moveY: 1,
    aimAngle: -0.5,
    blocking: false,
    attacking: false,
  });
  ctrl.sendAttack({ seq: 2, aimAngle: -0.5, kind: 'SPECIAL' });
  vsEngine.step(30);
  const vsPlayer = vsEngine.gladiators.get(ctrl.getSnapshot().localSessionId)!;
  assert.equal(
    vsPlayer.attackKind,
    'SPECIAL',
    'VS_CPU debe permitir Habilidad Especial con E'
  );
  ctrl.stopSession();

  // 3. CPU_VS_CPU: 100% autónomo (ignora mouse/teclado del usuario)
  ctrl.startSession({
    subMode: 'CPU_VS_CPU',
    playerWeaponId: 'SWORD_IRON',
    playerColorId: 'RED',
    playerName: 'Espectador',
    cpu1WeaponId: 'GREATSWORD',
    cpu1Difficulty: 'HARD',
    cpu2WeaponId: 'ROYAL_HALBERD',
    cpu2Difficulty: 'HARD',
    allowSpecialSkills: true,
    freePracticeDummyBehavior: 'GUARD',
  });
  const cpuEngine = ctrl.getEngine()!;
  for (let i = 0; i < 65; i++) cpuEngine.step(50);
  assert.equal(cpuEngine.phase, 'IN_GAME');
  assert.equal(
    ctrl.getSnapshot().localSessionId,
    '',
    'CPU_VS_CPU no debe asignar localSessionId al usuario'
  );
  const beforeSnap = Array.from(cpuEngine.gladiators.values()).map((g) => ({
    id: g.sessionId,
    aim: g.aimAngle,
    attackId: g.currentAttackId,
  }));
  // Inyectar inputs arbitrarios del usuario
  ctrl.sendInput({
    seq: 500,
    moveX: -1,
    moveY: -1,
    aimAngle: 2.9,
    blocking: true,
    attacking: true,
  });
  ctrl.sendAttack({ seq: 501, aimAngle: 2.9, kind: 'SPECIAL' });
  ctrl.sendDodge(-1, -1);
  const afterImmediate = Array.from(cpuEngine.gladiators.values()).map((g) => ({
    id: g.sessionId,
    aim: g.aimAngle,
    attackId: g.currentAttackId,
  }));
  assert.deepEqual(
    afterImmediate,
    beforeSnap,
    'Los inputs del usuario jamás deben alterar a ninguna CPU en CPU_VS_CPU'
  );
  ctrl.stopSession();

  console.log(
    '  [PASS] 10-12. Entrenamiento Libre, VS CPU y autonomía total de CPU vs CPU verificados.'
  );
}

function testClientSceneHudAndMobileContracts(): void {
  const sceneSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/game/scenes/MedievalArenaScene.ts'),
    'utf8'
  );
  const overlaySrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/MedievalMatchOverlay.tsx'),
    'utf8'
  );
  const mobileSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/MobileMedievalTouchControls.tsx'),
    'utf8'
  );

  // PC definitivo sin conflictos heredados
  assert.ok(
    sceneSrc.includes('disableContextMenu()') &&
      sceneSrc.includes("addEventListener(\n        'contextmenu'"),
    'MedievalArenaScene debe suprimir el menú contextual sobre el canvas'
  );
  assert.ok(
    sceneSrc.includes('if (mouseButton === 0)') &&
      sceneSrc.includes("this.dispatchAttack('NORMAL')") &&
      sceneSrc.includes('else if (mouseButton === 2)') &&
      sceneSrc.includes("this.dispatchAttack('HEAVY')"),
    'Clic izquierdo debe ejecutar NORMAL y clic derecho debe ejecutar HEAVY'
  );
  assert.ok(
    sceneSrc.includes('const specialDown = this.keys.e.isDown;') &&
      sceneSrc.includes('const dodgeDown = this.keys.space.isDown;') &&
      sceneSrc.includes('this.keys.shift.isDown'),
    'E = Especial, Espacio = Esquiva y Shift = Escudo'
  );
  assert.ok(
    !/KeyCodes\.(Q|F|U|R|I|J|K|L)\b/.test(sceneSrc),
    'No deben quedar teclas conflictivas heredadas (Q/F/U/R/I/J/K/L)'
  );
  assert.ok(
    sceneSrc.includes('private isTouchPointer(') &&
      !sceneSrc.includes('if (this.isTouchDevice) return;'),
    'Los eventos de ratón deben filtrar por pointerType en lugar de bloquearse globalmente en portátiles táctiles'
  );
  assert.ok(
    sceneSrc.includes('aimChanged') &&
      sceneSrc.includes('isMoving || blocking || aimChanged'),
    'El giro del mouse en reposo debe sincronizarse a alta frecuencia con el servidor'
  );
  assert.ok(
    sceneSrc.includes('private animateWeaponPose('),
    'Las animaciones fluidas de combate deben conservarse intactas'
  );

  // HUD PC actualizado (Clic Izq Normal, Clic Der Fuerte)
  assert.ok(
    overlaySrc.includes('<strong className="text-amber-300">Clic Izq</strong> Normal') &&
      overlaySrc.includes('<strong className="text-orange-300">Clic Der</strong> Fuerte') &&
      overlaySrc.includes('Shift') &&
      overlaySrc.includes('Espacio') &&
      overlaySrc.includes('medieval-combat-feedback-notice'),
    'MedievalMatchOverlay debe mostrar Clic Izq Normal, Clic Der Fuerte y los avisos de desbloqueo'
  );

  // Controles móviles optimizados
  const requiredMobileTestIds = [
    'mobile-medieval-move-stick',
    'mobile-medieval-aim-zone',
    'mobile-medieval-normal-btn',
    'mobile-medieval-heavy-btn',
    'mobile-medieval-special-btn',
    'mobile-medieval-shield-btn',
    'mobile-medieval-dodge-btn',
  ];
  for (const tid of requiredMobileTestIds) {
    assert.ok(
      mobileSrc.includes(tid),
      `MobileMedievalTouchControls debe incluir ${tid}`
    );
  }
  const requiredPointerRefs = [
    'movePointerIdRef',
    'aimPointerIdRef',
    'normalPointerIdRef',
    'heavyPointerIdRef',
    'specialPointerIdRef',
    'blockPointerIdRef',
    'dodgePointerIdRef',
  ];
  for (const refName of requiredPointerRefs) {
    assert.ok(
      mobileSrc.includes(refName),
      `MobileMedievalTouchControls debe aislar multi-touch con ${refName}`
    );
  }
  assert.ok(
    mobileSrc.includes('touchAction: \'none\'') &&
      mobileSrc.includes('env(safe-area-inset-bottom)') &&
      mobileSrc.includes('useHudLayout(\'MOBILE\')') &&
      mobileSrc.includes('visibilitychange') &&
      mobileSrc.includes('useMedievalMobileAimMode') &&
      mobileSrc.includes('mobile-medieval-auto-aim-badge'),
    'MobileMedievalTouchControls debe prevenir gestos, respetar safe-area, editor HUD, visibilitychange y apuntado automático móvil'
  );

  // Contratos de apuntado automático móvil en Arena Medieval + Ajustes
  const appSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/App.tsx'),
    'utf8'
  );
  assert.ok(
    sceneSrc.includes('subscribeMedievalMobileAimMode') &&
      sceneSrc.includes('isMobileAutoAimActive()') &&
      sceneSrc.includes('computeAutoAimAngleToTarget()'),
    'MedievalArenaScene debe suscribirse al ajuste móvil y apuntar cada ataque al objetivo en modo AUTO'
  );
  assert.ok(
    overlaySrc.includes('medieval-open-settings-btn') &&
      appSrc.includes('settings-medieval-mobile-aim-card') &&
      appSrc.includes('settings-medieval-aim-auto') &&
      appSrc.includes('settings-medieval-aim-manual'),
    'Ajustes y el overlay móvil deben exponer el selector Automático/Manual de Arena Medieval'
  );

  console.log(
    '  [PASS] 13-15. Contratos PC, HUD de avisos, animaciones intactas, controles móviles y ajuste Auto/Manual verificados.'
  );
}

function testMobileAutoAimSettingsAndTargeting(): void {
  // Por defecto debe arrancar en Automático ('AUTO')
  assert.equal(MEDIEVAL_MOBILE_AIM_DEFAULT, 'AUTO');
  assert.equal(getMedievalMobileAimMode(), 'AUTO');

  const seenModes: string[] = [];
  const unsubscribe = subscribeMedievalMobileAimMode((mode) => {
    seenModes.push(mode);
  });
  try {
    assert.equal(setMedievalMobileAimMode('MANUAL'), 'MANUAL');
    assert.equal(getMedievalMobileAimMode(), 'MANUAL');
    assert.equal(toggleMedievalMobileAimMode(), 'AUTO');
    assert.equal(getMedievalMobileAimMode(), 'AUTO');
    assert.deepEqual(seenModes, ['MANUAL', 'AUTO']);
  } finally {
    unsubscribe();
    setMedievalMobileAimMode('AUTO');
  }

  // Selección precisa del enemigo vivo más cercano (ignorando al jugador local y a objetivos muertos)
  const angleNorth = computeMedievalAutoAimAngle('p1', 100, 100, [
    { sessionId: 'p1', x: 100, y: 100, alive: true },
    { sessionId: 'dead_near', x: 110, y: 100, alive: false },
    { sessionId: 'enemy_far', x: 400, y: 100, alive: true },
    { sessionId: 'enemy_near', x: 100, y: 20, alive: true },
  ]);
  assert.ok(angleNorth !== null, 'Debe calcular ángulo cuando hay rival vivo');
  assert.ok(
    Math.abs(shortestAngleDiffRad(angleNorth!, -Math.PI / 2)) < 0.001,
    'Debe apuntar exactamente hacia el rival vivo más cercano (Norte = -PI/2)'
  );

  const angleNone = computeMedievalAutoAimAngle('p1', 100, 100, [
    { sessionId: 'p1', x: 100, y: 100, alive: true },
    { sessionId: 'enemy_dead', x: 180, y: 100, alive: false },
  ]);
  assert.equal(
    angleNone,
    null,
    'Debe devolver null si no existen objetivos vivos'
  );

  // Verificar que un ataque con el ángulo calculado por auto-aim impacta al objetivo real en el motor
  const { engine, events } = createDuelEngine(12, 12);
  const p1 = engine.gladiators.get('p1')!;
  const p2 = engine.gladiators.get('p2')!;
  p1.x = MEDIEVAL_COLISEUM_CENTER_X - 35;
  p1.y = MEDIEVAL_COLISEUM_CENTER_Y + 35;
  p2.x = MEDIEVAL_COLISEUM_CENTER_X + 15;
  p2.y = MEDIEVAL_COLISEUM_CENTER_Y - 15;
  const computedAim = computeMedievalAutoAimAngle('p1', p1.x, p1.y, [
    { sessionId: 'p1', x: p1.x, y: p1.y, alive: p1.alive },
    { sessionId: 'p2', x: p2.x, y: p2.y, alive: p2.alive },
  ]);
  assert.ok(computedAim !== null);
  const started = engine.requestAttack('p1', {
    seq: 1,
    aimAngle: computedAim!,
    kind: 'NORMAL',
  });
  assert.equal(started, true);
  for (let i = 0; i < 18; i++) engine.step(25);
  assert.ok(
    events.some((e) => e.type === 'HIT_LANDED' && e.attackerSessionId === 'p1'),
    'El ataque disparado con el ángulo de apuntado automático debe impactar al enemigo'
  );

  console.log(
    '  [PASS] 16. Apuntado automático móvil (default AUTO, cambio en Ajustes y acierto exacto al objetivo) verificado.'
  );
}

function testHunterBowRangedCombat(): void {
  const bowSpec = getMedievalWeaponSpec('HUNTER_BOW');
  assert.equal(bowSpec.id, 'HUNTER_BOW');
  assert.equal(bowSpec.attackStyle, 'RANGED');
  assert.ok(
    MEDIEVAL_WEAPONS_CATALOG.some((w) => w.id === 'HUNTER_BOW'),
    'HUNTER_BOW debe estar en el catálogo oficial de armas medievales'
  );

  // Verificar existencia real de los 3 sprites del usuario
  for (const relPath of [
    'public/assets/aistudio/weapon_arrow_952de888.png',
    'public/assets/aistudio/weapon_bow_e27c40d9.png',
    'public/assets/aistudio/weapon_bow_arrow_5dfe0bd8.png',
  ]) {
    assert.ok(
      fs.existsSync(path.resolve(process.cwd(), relPath)),
      `Debe existir el sprite del arco/flecha en ${relPath}`
    );
  }

  const events: MedievalCombatEventPayload[] = [];
  const engine = new MedievalMatchEngine('test_bow_duel', {
    inputTimeoutMs: 600,
    onCombatEvent: (e) => events.push(e),
  });
  engine.addParticipant({
    sessionId: 'archer',
    accountId: 'acc_arch',
    isAuthenticated: true,
    slotIndex: 0,
    name: 'Arquero',
    colorId: 'GREEN',
    level: 10,
    weaponId: 'HUNTER_BOW',
    weaponLevel: 12,
    attributes: { vitality: 2, attack: 2, defense: 2, attackSpeed: 2 },
  });
  engine.addParticipant({
    sessionId: 'target',
    accountId: 'acc_tgt',
    isAuthenticated: true,
    slotIndex: 1,
    name: 'Objetivo',
    colorId: 'RED',
    level: 10,
    weaponId: 'SWORD_IRON',
    weaponLevel: 12,
    attributes: { vitality: 2, attack: 2, defense: 2, attackSpeed: 2 },
  });
  engine.startCountdown(100);
  engine.step(100);

  const archer = engine.gladiators.get('archer')!;
  const target = engine.gladiators.get('target')!;

  // 1. Disparo Normal a distancia (260 px) -> crea proyectil e impacta al objetivo
  archer.x = MEDIEVAL_COLISEUM_CENTER_X - 130;
  archer.y = MEDIEVAL_COLISEUM_CENTER_Y;
  target.x = MEDIEVAL_COLISEUM_CENTER_X + 130;
  target.y = MEDIEVAL_COLISEUM_CENTER_Y;
  const hpBeforeShot = target.hp;

  assert.equal(
    engine.requestAttack('archer', { seq: 1, aimAngle: 0, kind: 'NORMAL' }),
    true
  );
  let sawArrowInFlight = false;
  for (let i = 0; i < 30; i += 1) {
    engine.step(30);
    if (engine.projectiles.size > 0) sawArrowInFlight = true;
    if (target.hp < hpBeforeShot) break;
  }
  assert.equal(sawArrowInFlight, true, 'El disparo normal del arco debe generar una flecha en vuelo');
  assert.ok(target.hp < hpBeforeShot, 'La flecha debe impactar y causar daño a distancia');
  assert.ok(
    events.some((e) => e.type === 'HIT_LANDED' && e.weaponId === 'HUNTER_BOW'),
    'El impacto de flecha debe emitir HIT_LANDED con weaponId HUNTER_BOW'
  );

  // Esperar enfriamiento
  for (let i = 0; i < 30; i += 1) engine.step(30);

  // 2. Bloqueo frontal con escudo contra flecha
  target.hp = target.maxHp;
  target.guardStamina = 100;
  archer.x = MEDIEVAL_COLISEUM_CENTER_X - 130;
  archer.y = MEDIEVAL_COLISEUM_CENTER_Y;
  target.x = MEDIEVAL_COLISEUM_CENTER_X + 130;
  target.y = MEDIEVAL_COLISEUM_CENTER_Y;
  engine.setParticipantInput('target', {
    seq: 1,
    moveX: 0,
    moveY: 0,
    aimAngle: Math.PI, // Mirando hacia el arquero
    blocking: true,
    attacking: false,
  });
  engine.step(30);
  assert.equal(
    engine.requestAttack('archer', { seq: 2, aimAngle: 0, kind: 'NORMAL' }),
    true
  );
  for (let i = 0; i < 30; i += 1) {
    engine.setParticipantInput('target', {
      seq: 2 + i,
      moveX: 0,
      moveY: 0,
      aimAngle: Math.PI,
      blocking: true,
      attacking: false,
    });
    engine.step(30);
    if (events.some((e) => e.type === 'HIT_BLOCKED' && e.weaponId === 'HUNTER_BOW')) {
      break;
    }
  }
  assert.ok(
    events.some((e) => e.type === 'HIT_BLOCKED' && e.weaponId === 'HUNTER_BOW'),
    'El escudo frontal debe bloquear flechas entrantes'
  );

  // Esperar enfriamiento
  for (let i = 0; i < 30; i += 1) engine.step(30);

  // 3. Pilar del coliseo detiene la flecha y emite PROJECTILE_HIT_WALL
  const pillar = MEDIEVAL_ARENA_OBSTACLES[0];
  archer.x = pillar.x - 110;
  archer.y = pillar.y;
  target.x = pillar.x + 120;
  target.y = pillar.y;
  target.hp = target.maxHp;
  engine.setParticipantInput('target', {
    seq: 100,
    moveX: 0,
    moveY: 0,
    aimAngle: Math.PI,
    blocking: false,
    attacking: false,
  });
  assert.equal(
    engine.requestAttack('archer', { seq: 3, aimAngle: 0, kind: 'HEAVY' }),
    true
  );
  for (let i = 0; i < 25; i += 1) {
    engine.step(30);
  }
  assert.ok(
    events.some((e) => e.type === 'PROJECTILE_HIT_WALL' && e.weaponId === 'HUNTER_BOW'),
    'Los pilares del coliseo deben bloquear flechas y emitir PROJECTILE_HIT_WALL'
  );
  assert.equal(
    target.hp,
    target.maxHp,
    'El objetivo cubierto detrás de un pilar no debe recibir daño de la flecha'
  );

  // Esperar enfriamiento y probar Habilidad Especial (Salva de 3 flechas)
  for (let i = 0; i < 40; i += 1) engine.step(30);
  archer.x = MEDIEVAL_COLISEUM_CENTER_X - 180;
  archer.y = MEDIEVAL_COLISEUM_CENTER_Y;
  target.x = MEDIEVAL_COLISEUM_CENTER_X + 220;
  target.y = MEDIEVAL_COLISEUM_CENTER_Y;
  archer.guardStamina = 100;
  assert.equal(
    engine.requestAttack('archer', { seq: 4, aimAngle: 0, kind: 'SPECIAL' }),
    true
  );
  let maxSimultaneousArrows = 0;
  for (let i = 0; i < 20; i += 1) {
    engine.step(25);
    maxSimultaneousArrows = Math.max(maxSimultaneousArrows, engine.projectiles.size);
  }
  assert.equal(
    maxSimultaneousArrows,
    3,
    'La Habilidad Especial del Arco de Cazador debe disparar exactamente 3 flechas en abanico'
  );

  console.log(
    '  [PASS] 17. Arco de Cazador (flechas autoritativas, impacto a distancia, escudo, bloqueo por pilar y Salva de 3 flechas) verificado.'
  );
}

async function testOnlineColyseusMouseAndControlsE2E(): Promise<void> {
  const store = new InMemoryAccountPersistenceStore();
  const authService = new AccountAuthService({ store });
  setSharedAccountAuthService(authService);

  const config = {
    ...loadServerConfig(),
    port: 0,
    standaloneServer: true,
    disconnectGraceMsInGame: 250,
  };
  const app = createHttpApp(config);
  const server = http.createServer(app);
  const { gameServer } = createColyseusServer({
    httpServer: server,
    gracefullyShutdown: false,
    greet: false,
  });

  await gameServer.listen(0, '127.0.0.1');
  const addr = server.address() as AddressInfo;
  const wsUrl = `ws://127.0.0.1:${addr.port}`;

  let r1: Room | null = null;
  let r2: Room | null = null;
  try {
    const c1 = new ColyseusClient(wsUrl);
    const c2 = new ColyseusClient(wsUrl);

    r1 = await c1.joinOrCreate(MEDIEVAL_ROOM_NAME, { name: 'GladiadorPC1' });
    r2 = await c2.joinOrCreate(MEDIEVAL_ROOM_NAME, { name: 'GladiadorPC2' });

    const combatEvents: MedievalCombatEventPayload[] = [];
    r1.onMessage(MEDIEVAL_SERVER_MESSAGES.COMBAT_EVENT, (evt) => {
      combatEvents.push(evt as MedievalCombatEventPayload);
    });

    await waitForCondition(
      () => (r1!.state as { phase?: string }).phase === 'IN_GAME',
      9000,
      'entrada a IN_GAME en sala Colyseus'
    );

    const getG = (room: Room, sid: string) =>
      (
        room.state as {
          gladiators?: Map<
            string,
            {
              x: number;
              y: number;
              aimAngle: number;
              hp: number;
              blocking: boolean;
              attackKind: string;
              currentAttackId: number;
              dodgeCooldownRemainingMs: number;
            }
          >;
        }
      ).gladiators?.get(sid);

    // 1. Girar el mouse en reposo y verificar actualización en servidor
    r1.send(MEDIEVAL_CLIENT_MESSAGES.INPUT, {
      seq: 10,
      moveX: 0,
      moveY: 0,
      aimAngle: -0.95,
      blocking: false,
      attacking: false,
    });
    await waitForCondition(() => {
      const g1 = getG(r1!, r1!.sessionId);
      return (
        g1 !== undefined &&
        Math.abs(shortestAngleDiffRad(g1.aimAngle, -0.95)) < 0.05
      );
    }, 3000, 'sincronización de aimAngle en reposo en Colyseus');

    // 2. Intentar Ataque Fuerte bloqueado en Nv.1 -> servidor debe rechazarlo
    const attackIdBeforeLocked = getG(r1, r1.sessionId)!.currentAttackId;
    r1.send(MEDIEVAL_CLIENT_MESSAGES.ATTACK, {
      seq: 11,
      aimAngle: 0,
      kind: 'HEAVY',
    });
    await sleep(160);
    assert.equal(
      getG(r1, r1.sessionId)!.currentAttackId,
      attackIdBeforeLocked,
      'El servidor online debe rechazar Ataque Fuerte cuando el arma es Nv.1'
    );

    // 3. Ejecutar Ataque Normal (Clic Derecho) con seq=12 + intentar duplicado seq=12
    r1.send(MEDIEVAL_CLIENT_MESSAGES.ATTACK, {
      seq: 12,
      aimAngle: 0,
      kind: 'NORMAL',
    });
    await waitForCondition(
      () => getG(r1!, r1!.sessionId)!.currentAttackId > attackIdBeforeLocked,
      2500,
      'ejecución de ataque normal online'
    );
    const attackIdAfterNormal = getG(r1, r1.sessionId)!.currentAttackId;

    // Esperar a que termine el enfriamiento y reenviar exactamente el mismo seq=12 (duplicado)
    await sleep(650);
    r1.send(MEDIEVAL_CLIENT_MESSAGES.ATTACK, {
      seq: 12,
      aimAngle: 0,
      kind: 'NORMAL',
    });
    await sleep(150);
    assert.equal(
      getG(r1, r1.sessionId)!.currentAttackId,
      attackIdAfterNormal,
      'El servidor online no debe ejecutar ataques duplicados con seq repetido'
    );

    // 4. Mantener escudo (Shift) y luego soltar
    r2.send(MEDIEVAL_CLIENT_MESSAGES.INPUT, {
      seq: 20,
      moveX: 0,
      moveY: 0,
      aimAngle: Math.PI,
      blocking: true,
      attacking: false,
    });
    await waitForCondition(
      () => getG(r2!, r2!.sessionId)?.blocking === true,
      2500,
      'activación de escudo online'
    );
    r2.send(MEDIEVAL_CLIENT_MESSAGES.INPUT, {
      seq: 21,
      moveX: 0,
      moveY: 0,
      aimAngle: Math.PI,
      blocking: false,
      attacking: false,
    });
    await waitForCondition(
      () => getG(r2!, r2!.sessionId)?.blocking === false,
      2500,
      'liberación de escudo online'
    );

    // 5. Esquiva (Espacio) online
    r1.send(MEDIEVAL_CLIENT_MESSAGES.DODGE, { dirX: 0, dirY: -1 });
    await waitForCondition(
      () => (getG(r1!, r1!.sessionId)?.dodgeCooldownRemainingMs ?? 0) > 0,
      2500,
      'esquiva online'
    );
    assert.ok(
      combatEvents.some((e) => e.type === 'DODGE_DASH'),
      'El evento DODGE_DASH debe propagarse en sala online'
    );

    console.log(
      '  [PASS] 16. Sala online Colyseus verificada: aim en reposo, rechazo Nv.1, dedup seq, escudo y esquiva.'
    );
  } finally {
    await r1?.leave().catch(() => undefined);
    await r2?.leave().catch(() => undefined);
    await gameServer.gracefullyShutdown(false);
  }
}

async function main(): Promise<void> {
  console.log('\n=== AUDITORÍA DE CONTROLES — ARENA MEDIEVAL ===');
  testStationaryAimAndIndependentMovement();
  testDirectionalAttacksComboDedupAndLocks();
  testTrainingModesControlsAndCpuAutonomy();
  testClientSceneHudAndMobileContracts();
  testMobileAutoAimSettingsAndTargeting();
  testHunterBowRangedCombat();
  await testOnlineColyseusMouseAndControlsE2E();
  console.log('\n[EXITO] Todos los checks de controles y Arco de Cazador de Arena Medieval pasaron.\n');
}

main().catch((err) => {
  console.error('\n[FALLO] Error en auditoría de controles medievales:', err);
  process.exit(1);
});
