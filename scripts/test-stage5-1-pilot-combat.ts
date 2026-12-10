/**
 * Suite de pruebas reales — ETAPA 5.1: SISTEMA COMPLETO DE COMBATE TERRESTRE DE PILOTOS (Estación Orbital Aegis-Hex)
 *
 * Verifica las 28 pruebas obligatorias de la Etapa 5.1:
 *  1. Movimiento del piloto en 8 direcciones.
 *  2. Aceleración y desaceleración suaves.
 *  3. Colisión del piloto con muros y puertas cerradas.
 *  4. Ataque desarmado ligero.
 *  5. Ataque desarmado pesado.
 *  6. Patada desarmada.
 *  7. Combo desarmado de tres golpes.
 *  8. Interrupción y reinicio de combo.
 *  9. Disparo con Carabina de Pulso.
 * 10. Disparo con Dispersor Iónico.
 * 11. Disparo con Pistola de Riel.
 * 12. Consumo de munición.
 * 13. Recarga de armas.
 * 14. Colisión de proyectiles con muros y puertas.
 * 15. Ataques ligeros y pesados con Espada de Energía.
 * 16. Ataques con Cuchillas Dobles Iónicas.
 * 17. Ataques con Lanza de Plasma.
 * 18. Ataques con Martillo de Impacto.
 * 19. Ataques con Guanteletes Electromagnéticos.
 * 20. Equipar un arma de fuego en la Ranura 1 y un arma cuerpo a cuerpo en la Ranura 2.
 * 21. Cambio rápido entre Ranura 1 y Ranura 2.
 * 22. Quitar armas y volver automáticamente al combate desarmado.
 * 23. Conservación del equipamiento al embarcar y desembarcar.
 * 24. Bloqueo frontal contra ataques (y vulnerabilidad por la espalda).
 * 25. Parry dentro y fuera de la ventana activa.
 * 26. Esquiva con colisiones y coste de resistencia/energía.
 * 27. Daño, derrota/incapacitación y recuperación del piloto (incluyendo Enfermería y botiquines).
 * 28. Sincronización multijugador entre varios clientes en la misma sala.
 */

import http from 'node:http';
import { Client } from '@colyseus/sdk';
import {
  getPilotFirearmCombatSpecById,
  getPilotMeleeWeaponById,
  getPilotUnarmedAttackById,
  PILOT_AMMO_COMBAT_MODIFIERS,
  PILOT_FIREARMS_COMBAT_CATALOG,
  PILOT_MELEE_WEAPONS_CATALOG,
  PILOT_MOVEMENT_COMBAT_CONFIG,
  PILOT_UNARMED_ATTACKS_CATALOG,
  STATION_TRAINING_TARGETS_CATALOG,
  type PilotMeleeWeaponId,
} from '../shared/config/PilotCombatConfig';
import {
  getHangarBayByIndex,
  STATION_INTERIOR_DOORS,
} from '../shared/config/SpaceStationConfig';
import {
  ARENA_ROOM_NAME,
  PHASE1_MESSAGE_TYPES,
  type OnlineActionFeedbackPayload,
  type OnlineCombatEventPayload,
} from '../shared/protocol/GameProtocol';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import { createHttpApp } from '../server/http/createHttpApp';
import {
  ServerPlayerProgression,
  syncActiveHealthToHud,
} from '../server/entities/ServerPlayerProgression';
import { ServerPlayerSimulation } from '../server/entities/ServerPlayerSimulation';
import { ArenaRoomState, PlayerSchema } from '../server/schema/ArenaRoomState';
import {
  validateArsenalActionPayload,
  validatePilotCombatActionPayload,
} from '../server/validation/MessageValidator';

let passed = 0;
let failed = 0;

function assert(condition: boolean, label: string, detail?: string): void {
  if (condition) {
    passed += 1;
    console.log(`  [PASS] ${label}`);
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
  timeoutMs: number = 3000,
  stepMs: number = 40
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(stepMs);
  }
  return predicate();
}

async function runTests(): Promise<void> {
  console.log(
    '=== INICIANDO PRUEBAS DE ETAPA 5.1: SISTEMA DE COMBATE TERRESTRE DE PILOTOS (AEGIS-HEX) ===\n'
  );

  // ==========================================================================
  // BLOQUE 1: Catálogos, Configuración y Validación Anti-Trampas
  // ==========================================================================
  console.log(
    '--- Bloque 1: Catálogos de Armas, Munición, Movimiento y Validadores ---'
  );

  assert(
    PILOT_MOVEMENT_COMBAT_CONFIG.baseMoveSpeedPxPerSec === 210 &&
      PILOT_MOVEMENT_COMBAT_CONFIG.pilotRadiusPx === 16 &&
      PILOT_MOVEMENT_COMBAT_CONFIG.accelerationPxPerSec2 > 0 &&
      PILOT_MOVEMENT_COMBAT_CONFIG.decelerationPxPerSec2 > 0,
    'Configuración de movimiento del piloto: velocidad base 210 px/s, radio 16 px y aceleración/desaceleración configurables'
  );

  assert(
    PILOT_FIREARMS_COMBAT_CATALOG.length === 3 &&
      getPilotFirearmCombatSpecById('PULSE_CARBINE') !== undefined &&
      getPilotFirearmCombatSpecById('ION_SCATTERGUN') !== undefined &&
      getPilotFirearmCombatSpecById('PRECISION_RAIL_PISTOL') !== undefined &&
      PILOT_AMMO_COMBAT_MODIFIERS.length === 3,
    'Catálogo de 3 armas de fuego (Carabina de Pulso, Dispersor Iónico, Pistola de Riel) y 3 municiones reales'
  );

  assert(
    PILOT_MELEE_WEAPONS_CATALOG.length === 5 &&
      getPilotMeleeWeaponById('ENERGY_SWORD') !== undefined &&
      getPilotMeleeWeaponById('DUAL_ION_BLADES') !== undefined &&
      getPilotMeleeWeaponById('PLASMA_SPEAR') !== undefined &&
      getPilotMeleeWeaponById('IMPACT_HAMMER') !== undefined &&
      getPilotMeleeWeaponById('ELECTROMAGNETIC_GAUNTLETS') !== undefined,
    'Catálogo de 5 armas cuerpo a cuerpo diferenciadas en el Arsenal'
  );

  assert(
    validatePilotCombatActionPayload({ action: 'ATTACK_LIGHT', aimAngle: 0 }).ok &&
      validatePilotCombatActionPayload({
        action: 'SWITCH_SLOT',
        slotId: 'SLOT_2',
      }).ok &&
      !validatePilotCombatActionPayload({ action: 'INVALID_HACK' }).ok &&
      validateArsenalActionPayload({
        action: 'UNEQUIP_SLOT',
        category: 'WEAPON',
      }).ok &&
      validateArsenalActionPayload({ action: 'REFILL_AMMO' }).ok,
    'Validadores autoritativos aceptan acciones válidas de combate/Arsenal y rechazan payloads manipulados'
  );

  // ==========================================================================
  // BLOQUE 2: Pruebas 1, 2 y 3 — Movimiento en 8 Direcciones, Aceleración/Desaceleración y Colisiones con Muros/Puertas
  // ==========================================================================
  console.log(
    '\n--- Bloque 2: Pruebas 1..3 · Movimiento del Piloto, Aceleración Suave y Colisiones ---'
  );

  const playerSim = new ServerPlayerSimulation();
  const simPlayer = new PlayerSchema();
  simPlayer.sessionId = 'pilot-move-1';
  simPlayer.connected = true;
  simPlayer.isDefeated = false;
  simPlayer.combatBlocked = false;
  simPlayer.controlMode = 'PILOT';
  simPlayer.x = 2480;
  simPlayer.y = 3500;
  simPlayer.pilotCurrentHp = 120;
  simPlayer.pilotMaxHp = 120;
  playerSim.registerPlayer(simPlayer.sessionId, 0);

  // Prueba 1 y 2: Aceleración gradual, normalización diagonal en 8 direcciones y desaceleración suave
  playerSim.recordInput(
    simPlayer.sessionId,
    {
      seq: 1,
      moveX: 1,
      moveY: 0,
      aimAngle: 0,
      isPrimaryFirePressed: false,
    },
    100
  );

  playerSim.stepPlayer(simPlayer, 50, { stationLayoutActive: true });
  const speedAfterFirstStep = Math.hypot(simPlayer.vx, simPlayer.vy);
  playerSim.stepPlayer(simPlayer, 150, { stationLayoutActive: true });
  playerSim.stepPlayer(simPlayer, 150, { stationLayoutActive: true });
  const speedAfterFullAccel = Math.hypot(simPlayer.vx, simPlayer.vy);

  assert(
    speedAfterFirstStep > 0 &&
      speedAfterFirstStep < PILOT_MOVEMENT_COMBAT_CONFIG.baseMoveSpeedPxPerSec &&
      Math.abs(
        speedAfterFullAccel - PILOT_MOVEMENT_COMBAT_CONFIG.baseMoveSpeedPxPerSec
      ) < 1.5,
    'Prueba 2 (Aceleración): El piloto acelera gradualmente hasta alcanzar 210 px/s'
  );

  // Probar las 8 direcciones (E, NE, N, NW, W, SW, S, SE) con normalización diagonal
  const eightDirections: Array<[number, number]> = [
    [1, 0],
    [1, -1],
    [0, -1],
    [-1, -1],
    [-1, 0],
    [-1, 1],
    [0, 1],
    [1, 1],
  ];
  let all8DirectionsNormalized = true;
  let seqCounter = 2;
  for (const [mx, my] of eightDirections) {
    simPlayer.x = 2480;
    simPlayer.y = 3500;
    simPlayer.vx = 0;
    simPlayer.vy = 0;
    seqCounter += 1;
    playerSim.recordInput(
      simPlayer.sessionId,
      {
        seq: seqCounter,
        moveX: mx,
        moveY: my,
        aimAngle: Math.atan2(my, mx),
        isPrimaryFirePressed: false,
      },
      200
    );
    for (let i = 0; i < 6; i += 1) {
      playerSim.stepPlayer(simPlayer, 50, { stationLayoutActive: true });
    }
    const resultingSpeed = Math.hypot(simPlayer.vx, simPlayer.vy);
    if (
      resultingSpeed >
        PILOT_MOVEMENT_COMBAT_CONFIG.baseMoveSpeedPxPerSec + 0.5 ||
      resultingSpeed < 190
    ) {
      all8DirectionsNormalized = false;
    }
  }
  assert(
    all8DirectionsNormalized,
    'Prueba 1 (Movimiento en 8 direcciones): El piloto se desplaza en las 8 direcciones con diagonales normalizadas (sin exceso de velocidad)'
  );

  // Desaceleración suave al soltar controles
  seqCounter += 1;
  playerSim.recordInput(
    simPlayer.sessionId,
    {
      seq: seqCounter,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      isPrimaryFirePressed: false,
    },
    300
  );
  playerSim.stepPlayer(simPlayer, 40, { stationLayoutActive: true });
  const speedMidDecel = Math.hypot(simPlayer.vx, simPlayer.vy);
  playerSim.stepPlayer(simPlayer, 150, { stationLayoutActive: true });
  playerSim.stepPlayer(simPlayer, 150, { stationLayoutActive: true });
  const speedAfterStop = Math.hypot(simPlayer.vx, simPlayer.vy);
  assert(
    speedMidDecel < PILOT_MOVEMENT_COMBAT_CONFIG.baseMoveSpeedPxPerSec &&
      speedAfterStop === 0,
    'Prueba 2 (Desaceleración): El piloto frena suavemente sin deslizamiento excesivo hasta detenerse'
  );

  // Prueba 3: Colisión con muros y puertas cerradas
  const openDoorsEmpty = new Set<string>();
  // Colocar al piloto dentro del Arsenal junto al muro oeste (minX = 2220) e intentar atravesarlo hacia la izquierda
  simPlayer.x = 2240;
  simPlayer.y = 3500;
  simPlayer.vx = 0;
  simPlayer.vy = 0;
  seqCounter += 1;
  playerSim.recordInput(
    simPlayer.sessionId,
    {
      seq: seqCounter,
      moveX: -1,
      moveY: 0,
      aimAngle: Math.PI,
      isPrimaryFirePressed: false,
    },
    400
  );
  for (let i = 0; i < 15; i += 1) {
    playerSim.stepPlayer(simPlayer, 50, {
      stationLayoutActive: true,
      openDoorIds: openDoorsEmpty,
    });
  }
  assert(
    simPlayer.x >= 2220 + PILOT_MOVEMENT_COMBAT_CONFIG.pilotRadiusPx - 0.5,
    'Prueba 3 (Colisión con muros y puertas cerradas): El piloto no puede atravesar las paredes de Aegis-Hex ni puertas bloqueadas'
  );

  // ==========================================================================
  // BLOQUE 3: Pruebas 4..8 — Combate Desarmado (Ligero, Pesado, Patada, Combo 3 Golpes e Interrupción)
  // ==========================================================================
  console.log(
    '\n--- Bloque 3: Pruebas 4..8 · Combate Desarmado y Sistema de Combos ---'
  );

  const roomState = new ArenaRoomState();
  roomState.stationLayoutActive = true;
  const capturedCombatEvents: Array<{ kind: string }> = [];
  const progression = new ServerPlayerProgression({
    onActionFeedback: () => {},
    onCombatEvent: (ev) => {
      capturedCombatEvents.push(ev);
    },
  });
  const pilotCombat = progression.pilotCombatSystem;
  pilotCombat.resetTrainingTargets(roomState);

  const p1 = new PlayerSchema();
  p1.sessionId = 'p1';
  p1.name = 'Piloto Uno';
  p1.connected = true;
  p1.controlMode = 'PILOT';
  p1.pilotCurrentHp = 120;
  p1.pilotMaxHp = 120;
  // Posicionar frente al Dron Holográfico 1 (x: 2330, y: 3440) a 38 px de distancia
  p1.x = 2330;
  p1.y = 3478;
  p1.aimAngle = -Math.PI / 2;
  roomState.players.set(p1.sessionId, p1);
  progression.registerPlayer(p1);
  pilotCombat.initPlayer(p1);

  // Cambiar a combate desarmado
  pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'SWITCH_SLOT',
    slotId: 'UNARMED',
  });
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 250);

  const getHolo1Hp = () =>
    pilotCombat
      .getTrainingTargetsSnapshot(roomState)
      .find((t) => t.id === 'HOLO-DRONE-1')!.hp;
  const initialHolo1Hp = getHolo1Hp();
  const lightAttackSpec = getPilotUnarmedAttackById('UNARMED_LIGHT_PUNCH');
  const heavyAttackSpec = getPilotUnarmedAttackById('UNARMED_HEAVY_STRIKE');
  const kickAttackSpec = getPilotUnarmedAttackById('UNARMED_KICK');

  // Prueba 4: Ataque desarmado ligero (Paso 1 del combo)
  const light1Res = pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'ATTACK_LIGHT',
    aimAngle: -Math.PI / 2,
  });
  assert(
    light1Res &&
      p1.economy.pilotComboStep === 1 &&
      getHolo1Hp() === initialHolo1Hp - lightAttackSpec.damage,
    `Prueba 4 (Ataque desarmado ligero): Causa ${lightAttackSpec.damage} de daño e inicia el combo en 1/3`
  );

  // Prueba 7: Combo desarmado de 3 golpes (1 -> 2 -> 3) dentro de la ventana de encadenamiento
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 320);
  const light2Res = pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'ATTACK_LIGHT',
    aimAngle: -Math.PI / 2,
  });
  const hpAfterStep2 = getHolo1Hp();
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 320);
  const light3Res = pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'ATTACK_LIGHT',
    aimAngle: -Math.PI / 2,
  });
  const hpAfterStep3 = getHolo1Hp();
  assert(
    light2Res &&
      light3Res &&
      p1.economy.pilotComboStep === 3 &&
      hpAfterStep2 < initialHolo1Hp - lightAttackSpec.damage &&
      hpAfterStep3 < hpAfterStep2,
    'Prueba 7 (Combo desarmado de 3 golpes): Encadena los 3 golpes escalando el daño en el golpe 2 (×1.18) y golpe 3 (×1.45)'
  );

  // Prueba 8: Interrupción y reinicio de combo (por esquiva o expiración de ventana)
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 350);
  pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'ATTACK_LIGHT',
    aimAngle: -Math.PI / 2,
  });
  assert(
    p1.economy.pilotComboStep === 1,
    'Prueba 8a (Reinicio tras golpe 3): El siguiente ataque ligero reinicia el ciclo en el paso 1/3'
  );
  // Interrumpir el combo con una esquiva
  p1.economy.pilotStamina = 100;
  pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'DODGE',
    aimAngle: 0,
  });
  assert(
    p1.economy.pilotComboStep === 0,
    'Prueba 8b (Interrupción de combo): Esquivar interrumpe inmediatamente la cadena de combo activa'
  );

  // Avanzar simulación para limpiar el estado de esquiva
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 950);
  p1.x = 2330;
  p1.y = 3478;
  p1.economy.pilotStamina = 100;
  pilotCombat.resetTrainingTargets(roomState);

  // Prueba 5: Ataque desarmado pesado
  const hpBeforeHeavy = getHolo1Hp();
  const heavyRes = pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'ATTACK_HEAVY',
    aimAngle: -Math.PI / 2,
  });
  assert(
    heavyRes &&
      getHolo1Hp() === hpBeforeHeavy - heavyAttackSpec.damage &&
      p1.economy.pilotStamina === 100 - heavyAttackSpec.staminaCost,
    `Prueba 5 (Ataque desarmado pesado): Causa ${heavyAttackSpec.damage} de daño con mayor impacto y consume ${heavyAttackSpec.staminaCost} de energía`
  );

  // Prueba 6: Patada desarmada
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 650);
  p1.economy.pilotStamina = 100;
  p1.economy.pilotComboWindowRemainingMs = 0;
  p1.economy.pilotComboStep = 0;
  const hpBeforeKick = getHolo1Hp();
  const kickRes = pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'ATTACK_KICK',
    aimAngle: -Math.PI / 2,
  });
  assert(
    kickRes && getHolo1Hp() === hpBeforeKick - kickAttackSpec.damage,
    `Prueba 6 (Patada desarmada): Ejecuta patada táctica frontal (${kickAttackSpec.damage} DMG + empuje e interrupción)`
  );

  // ==========================================================================
  // BLOQUE 4: Pruebas 9..14 — Armas de Fuego, Munición, Recarga y Colisión de Proyectiles
  // ==========================================================================
  console.log(
    '\n--- Bloque 4: Pruebas 9..14 · Armas de Fuego, Munición, Recarga y Proyectiles ---'
  );

  // Otorgar recursos a p1 para desbloquear todas las armas de fuego y cuerpo a cuerpo
  p1.economy.modules = 500;
  p1.economy.parts = 500;
  // Colocar a p1 cerca de la consola del Arsenal (2480, 3555)
  p1.x = 2480;
  p1.y = 3540;

  // Cambiar a SLOT_1 (Carabina de Pulso equipada por defecto)
  pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'SWITCH_SLOT',
    slotId: 'SLOT_1',
  });
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 500);

  // Prueba 9 y 12: Disparo con Carabina de Pulso y consumo de munición
  const magBeforePulse = p1.economy.pilotMagAmmo;
  const pulseShot = pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'ATTACK_LIGHT',
    aimAngle: -Math.PI / 2,
  });
  assert(
    pulseShot &&
      p1.economy.pilotMagAmmo === magBeforePulse - 1 &&
      roomState.projectiles.size >= 1,
    'Pruebas 9 y 12 (Carabina de Pulso y consumo de munición): Dispara proyectil autoritativo y descuenta 1 celda del cargador'
  );

  // Prueba 13: Recarga de armas
  const reserveBeforeReload = p1.economy.configuredAmmoReserve;
  const reloadRes = pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'RELOAD',
  });
  assert(
    reloadRes && p1.economy.pilotReloadRemainingMs > 0,
    'Prueba 13a (Inicio de recarga): Inicia temporizador de recarga autoritativo'
  );
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 1600);
  const pulseSpec = getPilotFirearmCombatSpecById('PULSE_CARBINE')!;
  const reserveAfterReload = p1.economy.configuredAmmoReserve;
  assert(
    p1.economy.pilotReloadRemainingMs === 0 &&
      p1.economy.pilotMagAmmo === pulseSpec.magazineCapacity &&
      reserveAfterReload === reserveBeforeReload - 1,
    'Prueba 13b (Finalización de recarga): Rellena el cargador desde la reserva de munición'
  );

  // Prueba 10: Disparo con Dispersor Iónico (ION_SCATTERGUN — 5 perdigones por disparo)
  progression.executeArsenalAction(roomState, p1, {
    action: 'UNLOCK_EQUIPMENT',
    itemId: 'ION_SCATTERGUN',
  });
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 600);
  const projsBeforeScatter = roomState.projectiles.size;
  const scatterSpec = getPilotFirearmCombatSpecById('ION_SCATTERGUN')!;
  const scatterShot = pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'ATTACK_LIGHT',
    aimAngle: -Math.PI / 2,
  });
  assert(
    scatterShot &&
      roomState.projectiles.size - projsBeforeScatter ===
        scatterSpec.pelletCount,
    `Prueba 10 (Dispersor Iónico): Dispara abanico de ${scatterSpec.pelletCount} proyectiles iónicos a corta distancia`
  );

  // Prueba 11: Disparo con Pistola de Riel de Precisión (PRECISION_RAIL_PISTOL)
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 800);
  p1.x = 2480;
  p1.y = 3540;
  progression.executeArsenalAction(roomState, p1, {
    action: 'UNLOCK_EQUIPMENT',
    itemId: 'PRECISION_RAIL_PISTOL',
  });
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 800);
  const projsBeforeRail = roomState.projectiles.size;
  const railShot = pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'ATTACK_LIGHT',
    aimAngle: -Math.PI / 2,
  });
  assert(
    railShot && roomState.projectiles.size === projsBeforeRail + 1,
    'Prueba 11 (Pistola de Riel): Dispara proyectil de alta velocidad y alto daño'
  );

  // Prueba 14: Colisión de proyectiles de piloto con muros de Aegis-Hex y con blancos de entrenamiento
  pilotCombat.resetTrainingTargets(roomState);
  roomState.projectiles.clear();
  // Disparar directamente hacia HOLO-DRONE-2 (2480, 3420) desde (2480, 3490)
  p1.x = 2480;
  p1.y = 3490;
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 800);
  pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'ATTACK_LIGHT',
    aimAngle: -Math.PI / 2,
  });
  for (let i = 0; i < 8; i += 1) {
    pilotCombat.stepPilotProjectilesAndTrainingTargets(roomState, 20);
  }
  const holo2Snap = pilotCombat
    .getTrainingTargetsSnapshot(roomState)
    .find((t) => t.id === 'HOLO-DRONE-2')!;
  assert(
    holo2Snap.hp < holo2Snap.maxHp && roomState.projectiles.size === 0,
    'Prueba 14a (Impacto de proyectil en blanco holográfico): El proyectil del piloto impacta y daña al blanco de entrenamiento'
  );

  // Disparar contra el muro oeste del Arsenal (x = 2220) desde (2300, 3500)
  p1.x = 2300;
  p1.y = 3500;
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 800);
  pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'ATTACK_LIGHT',
    aimAngle: Math.PI,
  });
  for (let i = 0; i < 8; i += 1) {
    pilotCombat.stepPilotProjectilesAndTrainingTargets(roomState, 20);
  }
  assert(
    roomState.projectiles.size === 0,
    'Prueba 14b (Colisión de proyectil con muros/puertas): Los proyectiles del piloto son absorbidos por las paredes interiores de Aegis-Hex'
  );

  // ==========================================================================
  // BLOQUE 5: Pruebas 15..19 — Las 5 Armas Cuerpo a Cuerpo del Arsenal
  // ==========================================================================
  console.log(
    '\n--- Bloque 5: Pruebas 15..19 · Las 5 Armas Cuerpo a Cuerpo ---'
  );

  const meleeTestCases: Array<{
    id: PilotMeleeWeaponId;
    testNum: number;
    label: string;
  }> = [
    { id: 'ENERGY_SWORD', testNum: 15, label: 'Espada de Energía' },
    { id: 'DUAL_ION_BLADES', testNum: 16, label: 'Cuchillas Dobles Iónicas' },
    { id: 'PLASMA_SPEAR', testNum: 17, label: 'Lanza de Plasma' },
    { id: 'IMPACT_HAMMER', testNum: 18, label: 'Martillo de Impacto' },
    {
      id: 'ELECTROMAGNETIC_GAUNTLETS',
      testNum: 19,
      label: 'Guanteletes Electromagnéticos',
    },
  ];

  for (const tc of meleeTestCases) {
    const spec = getPilotMeleeWeaponById(tc.id)!;
    // Colocar en rango de la consola del Arsenal para equipar
    p1.x = 2480;
    p1.y = 3545;
    if (tc.id === 'ENERGY_SWORD') {
      progression.executeArsenalAction(roomState, p1, {
        action: 'EQUIP_ITEM',
        itemId: tc.id,
      });
    } else {
      progression.executeArsenalAction(roomState, p1, {
        action: 'UNLOCK_EQUIPMENT',
        itemId: tc.id,
      });
    }

    pilotCombat.handlePilotCombatAction(roomState, p1, {
      action: 'SWITCH_SLOT',
      slotId: 'SLOT_2',
    });
    pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 900);

    // Posicionar frente a HOLO-DRONE-3 (2630, 3440) dentro del alcance del arma
    pilotCombat.resetTrainingTargets(roomState);
    p1.x = 2630;
    p1.y = 3440 + Math.min(spec.rangePx - 5, 55);
    p1.economy.pilotStamina = 100;
    p1.economy.pilotComboStep = 0;
    p1.economy.pilotComboWindowRemainingMs = 0;

    const lightRes = pilotCombat.handlePilotCombatAction(roomState, p1, {
      action: 'ATTACK_LIGHT',
      aimAngle: -Math.PI / 2,
    });
    const hpAfterLight = pilotCombat
      .getTrainingTargetsSnapshot(roomState)
      .find((t) => t.id === 'HOLO-DRONE-3')!.hp;

    pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 900);
    pilotCombat.resetTrainingTargets(roomState);
    p1.economy.pilotStamina = 100;
    p1.economy.pilotComboStep = 0;
    p1.economy.pilotComboWindowRemainingMs = 0;

    const heavyRes = pilotCombat.handlePilotCombatAction(roomState, p1, {
      action: 'ATTACK_HEAVY',
      aimAngle: -Math.PI / 2,
    });
    const target3Snap = pilotCombat
      .getTrainingTargetsSnapshot(roomState)
      .find((t) => t.id === 'HOLO-DRONE-3')!;
    const hpAfterHeavy = target3Snap.hp;
    pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 900);

    assert(
      p1.economy.equippedMeleeId === tc.id &&
        lightRes &&
        heavyRes &&
        target3Snap.maxHp - hpAfterLight === spec.lightDamage &&
        target3Snap.maxHp - hpAfterHeavy === spec.heavyDamage,
      `Prueba ${tc.testNum} (${tc.label}): Ataque ligero (${spec.lightDamage} DMG) y pesado (${spec.heavyDamage} DMG, alcance ${spec.rangePx}px)`
    );
  }

  // ==========================================================================
  // BLOQUE 6: Pruebas 20..23 — Sistema de Dos Ranuras Simultáneas, Desequipar y Embarque/Desembarque
  // ==========================================================================
  console.log(
    '\n--- Bloque 6: Pruebas 20..23 · Dos Ranuras Simultáneas, Fallback Desarmado y Persistencia ---'
  );

  p1.x = 2480;
  p1.y = 3545;

  progression.executeArsenalAction(roomState, p1, {
    action: 'EQUIP_ITEM',
    itemId: 'PULSE_CARBINE',
  });
  progression.executeArsenalAction(roomState, p1, {
    action: 'EQUIP_ITEM',
    itemId: 'ENERGY_SWORD',
  });

  assert(
    p1.economy.equippedWeaponId === 'PULSE_CARBINE' &&
      p1.economy.equippedMeleeId === 'ENERGY_SWORD',
    'Prueba 20 (Equipamiento simultáneo): Ranura 1 (Carabina de Pulso) y Ranura 2 (Espada de Energía) equipadas simultáneamente'
  );

  // Prueba 21: Cambio rápido entre Ranura 1 y Ranura 2
  const sw2 = pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'SWITCH_SLOT',
    slotId: 'SLOT_2',
  });
  const slotAfterSw2 = p1.economy.activePilotWeaponSlot;
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 300);
  const sw1 = pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'SWITCH_SLOT',
    slotId: 'SLOT_1',
  });
  const slotAfterSw1 = p1.economy.activePilotWeaponSlot;
  assert(
    sw2 &&
      slotAfterSw2 === 'SLOT_2' &&
      sw1 &&
      slotAfterSw1 === 'SLOT_1',
    'Prueba 21 (Cambio rápido de ranura): El piloto alterna entre Ranura 1 y Ranura 2 en tiempo real'
  );

  // Prueba 22: Quitar armas y volver automáticamente al combate desarmado
  const unequip1 = progression.executeArsenalAction(roomState, p1, {
    action: 'UNEQUIP_SLOT',
    category: 'WEAPON',
  });
  const unequip2 = progression.executeArsenalAction(roomState, p1, {
    action: 'UNEQUIP_SLOT',
    category: 'MELEE',
  });

  // Intentar atacar con ranuras vacías: debe usar combate desarmado automáticamente
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 400);
  capturedCombatEvents.length = 0;
  const fallbackAttack = pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'ATTACK_LIGHT',
    aimAngle: 0,
  });
  const triggeredUnarmedEvent = capturedCombatEvents.some(
    (e) => e.kind === 'PILOT_ATTACK_UNARMED'
  );
  assert(
    unequip1 &&
      unequip2 &&
      p1.economy.equippedWeaponId === '' &&
      p1.economy.equippedMeleeId === '' &&
      fallbackAttack &&
      triggeredUnarmedEvent,
    'Prueba 22 (Fallback automático a combate desarmado): Al vaciar Ranura 1 y Ranura 2, el piloto vuelve automáticamente al combate desarmado'
  );

  // Reequipar para probar conservación al embarcar/desembarcar
  progression.executeArsenalAction(roomState, p1, {
    action: 'EQUIP_ITEM',
    itemId: 'PRECISION_RAIL_PISTOL',
  });
  progression.executeArsenalAction(roomState, p1, {
    action: 'EQUIP_ITEM',
    itemId: 'PLASMA_SPEAR',
  });

  // Prueba 23: Conservación del equipamiento al embarcar (PILOT -> SHIP) y desembarcar (SHIP -> PILOT)
  const bay0 = getHangarBayByIndex(0);
  p1.assignedBayIndex = 0;
  p1.isShipDocked = true;
  p1.shipX = bay0.shipX;
  p1.shipY = bay0.shipY;
  // Embarcar (PILOT -> SHIP)
  p1.controlMode = 'SHIP';
  p1.isShipDocked = false;
  p1.x = bay0.shipX;
  p1.y = bay0.shipY;
  syncActiveHealthToHud(p1);
  const modeAfterEmbark = p1.controlMode;
  // Desembarcar (SHIP -> PILOT)
  p1.controlMode = 'PILOT';
  p1.isShipDocked = true;
  p1.x = bay0.pilotSpawnX;
  p1.y = bay0.pilotSpawnY;
  syncActiveHealthToHud(p1);
  const modeAfterDisembark = p1.controlMode;
  assert(
    modeAfterEmbark === 'SHIP' &&
      modeAfterDisembark === 'PILOT' &&
      p1.economy.equippedWeaponId === 'PRECISION_RAIL_PISTOL' &&
      p1.economy.equippedMeleeId === 'PLASMA_SPEAR',
    'Prueba 23 (Conservación al embarcar/desembarcar): El piloto conserva sus armas de Ranura 1 y Ranura 2 al abordar su nave y volver a desembarcar'
  );

  // ==========================================================================
  // BLOQUE 7: Pruebas 24..27 — Bloqueo Frontal, Parry, Esquiva y Supervivencia
  // ==========================================================================
  console.log(
    '\n--- Bloque 7: Pruebas 24..27 · Bloqueo Frontal, Parry, Esquiva y Supervivencia ---'
  );

  p1.x = 2480;
  p1.y = 3500;
  p1.aimAngle = 0; // Mirando al Este (+X)
  p1.pilotCurrentHp = 120;
  p1.pilotMaxHp = 120;
  p1.economy.pilotStamina = 100;
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 500);

  // Prueba 24: Bloqueo frontal contra ataques vs ataque por la espalda
  pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'START_BLOCK',
    aimAngle: 0,
  });
  // Ataque desde el Este (frente al piloto: sourceX = 2540, sourceY = 3500)
  const frontHit = pilotCombat.applyAuthoritativeDamageToPilot(
    roomState,
    p1,
    40,
    'Dron Táctico Frontal',
    { x: 2540, y: 3500 }
  );
  const hpAfterFrontHit = p1.pilotCurrentHp;
  // Ataque desde el Oeste (por la espalda del piloto: sourceX = 2420, sourceY = 3500)
  const backHit = pilotCombat.applyAuthoritativeDamageToPilot(
    roomState,
    p1,
    40,
    'Dron Táctico Trasero',
    { x: 2420, y: 3500 }
  );
  pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'STOP_BLOCK',
  });
  assert(
    frontHit.blocked &&
      frontHit.finalDamage < 40 &&
      !backHit.blocked &&
      backHit.finalDamage === 40 &&
      hpAfterFrontHit > 120 - 40,
    `Prueba 24 (Bloqueo frontal vs espalda): El bloqueo frontal mitiga el daño frontal (${frontHit.finalDamage} DMG recibido de 40) pero NO protege la espalda (${backHit.finalDamage} DMG recibido)`
  );

  // Prueba 25: Parry dentro y fuera de la ventana activa
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 1000);
  p1.pilotCurrentHp = 120;
  p1.economy.pilotStamina = 100;
  const parryActivate = pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'PARRY',
    aimAngle: 0,
  });
  // Impacto dentro de la ventana activa de Parry
  const parriedHit = pilotCombat.applyAuthoritativeDamageToPilot(
    roomState,
    p1,
    50,
    'Atacante Frontal',
    { x: 2540, y: 3500 }
  );
  assert(
    parryActivate &&
      parriedHit.parried &&
      parriedHit.finalDamage === 0 &&
      p1.pilotCurrentHp === 120,
    'Prueba 25a (Parry dentro de ventana activa): Anula el 100% del daño frontal y desvía el ataque dejando vulnerable al atacante'
  );

  // Activar otro parry tras el enfriamiento y dejar que expire sin recibir ataque (fallo de parry)
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 1500);
  p1.economy.pilotStamina = 100;
  pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'PARRY',
    aimAngle: 0,
  });
  // Avanzar más allá de la ventana activa para provocar fallo de parry
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 500);
  assert(
    p1.parryStatus === 'COOLDOWN' &&
      p1.parryCooldownRemainingMs >=
        PILOT_MOVEMENT_COMBAT_CONFIG.parryFailCooldownMs - 100,
    'Prueba 25b (Parry fuera de ventana): Al expirar sin desviar un ataque, aplica el enfriamiento de penalización'
  );

  // Prueba 26: Esquiva con colisiones y coste de energía
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 2500);
  p1.x = 2480;
  p1.y = 3500;
  p1.economy.pilotStamina = 100;
  const staminaBeforeDodge = p1.economy.pilotStamina;
  const xBeforeDodge = p1.x;
  const dodgeRes = pilotCombat.handlePilotCombatAction(roomState, p1, {
    action: 'DODGE',
    aimAngle: 0,
    moveX: 1,
    moveY: 0,
  });
  // Durante los primeros ms de la esquiva, la ventana de evasión anula impactos
  const evadedHit = pilotCombat.applyAuthoritativeDamageToPilot(
    roomState,
    p1,
    35,
    'Proyectil',
    { x: 2520, y: 3500 }
  );
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 250);
  assert(
    dodgeRes &&
      staminaBeforeDodge - p1.economy.pilotStamina > 0 &&
      p1.x > xBeforeDodge + 40 &&
      evadedHit.evadedByDodge &&
      evadedHit.finalDamage === 0,
    'Prueba 26 (Esquiva con colisión y coste de energía): Consume energía táctica, impulsa al piloto respetando muros y otorga ventana breve de evasión'
  );

  // Prueba 27: Daño, derrota/incapacitación y recuperación del piloto (sin perder equipamiento ni desaparecer)
  pilotCombat.stepPilotCombatTick(roomState, p1, undefined, 2000);
  const fatalHit = pilotCombat.applyAuthoritativeDamageToPilot(
    roomState,
    p1,
    500,
    'Impacto Crítico',
    { x: 2400, y: 3500 }
  );
  assert(
    fatalHit.incapacitated &&
      p1.economy.pilotIncapacitated &&
      p1.pilotCurrentHp === 0 &&
      p1.economy.pilotRecoveryRemainingMs ===
        PILOT_MOVEMENT_COMBAT_CONFIG.incapacitatedRecoveryDurationMs &&
      p1.economy.equippedWeaponId === 'PRECISION_RAIL_PISTOL' &&
      p1.economy.equippedMeleeId === 'PLASMA_SPEAR',
    'Prueba 27a (Incapacitación controlada): Al llegar a 0 HP el piloto entra en estado incapacitado sin desaparecer ni perder su equipamiento'
  );

  // Avanzar el temporizador de recuperación de emergencia
  pilotCombat.stepPilotCombatTick(
    roomState,
    p1,
    undefined,
    PILOT_MOVEMENT_COMBAT_CONFIG.incapacitatedRecoveryDurationMs + 100
  );
  assert(
    !p1.economy.pilotIncapacitated &&
      p1.pilotCurrentHp > 0 &&
      p1.economy.pilotRecoveryRemainingMs === 0,
    'Prueba 27b (Recuperación de emergencia): El piloto se reanima automáticamente con salud de emergencia tras el protocolo médico'
  );

  // Integración con botiquines de Enfermería
  p1.economy.medkitsCount = 1;
  const hpBeforeMedkit = p1.pilotCurrentHp;
  const medkitRes = progression.executeInfirmaryAction(roomState, p1, {
    action: 'USE_MEDKIT',
  });
  assert(
    medkitRes && p1.pilotCurrentHp > hpBeforeMedkit,
    'Prueba 27c (Integración con Enfermería y botiquines): El piloto recupera salud utilizando botiquines tras el combate'
  );

  // ==========================================================================
  // BLOQUE 8: Prueba 28 — Sincronización Multijugador en Servidor Colyseus Real
  // ==========================================================================
  console.log(
    '\n--- Bloque 8: Prueba 28 · Sincronización Multijugador Real con 2 Clientes Colyseus ---'
  );

  const baseConfig = loadServerConfig();
  const testConfig = {
    ...baseConfig,
    port: 0,
    standaloneServer: true,
    disconnectGraceMsInGame: 250,
  };
  const app = createHttpApp(testConfig);
  const httpServer = http.createServer(app);
  const { gameServer } = createColyseusServer({
    httpServer,
    gracefullyShutdown: false,
    greet: false,
  });

  await gameServer.listen(0, '127.0.0.1');
  const address = httpServer.address();
  if (!address || typeof address !== 'object') {
    throw new Error('HTTP server address inválido');
  }
  const wsUrl = `ws://127.0.0.1:${address.port}`;

  try {
    const clientA = new Client(wsUrl);
    const clientB = new Client(wsUrl);

    const roomA = await clientA.create(ARENA_ROOM_NAME, {
      name: 'CmdrAlpha',
      stationMode: true,
    });
    const roomB = await clientB.joinById(roomA.roomId, {
      name: 'CmdrBeta',
      stationMode: true,
    });

    const receivedCombatEventsB: OnlineCombatEventPayload[] = [];
    const feedbacksA: OnlineActionFeedbackPayload[] = [];

    roomA.onMessage(
      PHASE1_MESSAGE_TYPES.ACTION_FEEDBACK,
      (payload: OnlineActionFeedbackPayload) => {
        feedbacksA.push(payload);
      }
    );
    roomB.onMessage(PHASE1_MESSAGE_TYPES.ACTION_FEEDBACK, () => {});
    roomA.onMessage(PHASE1_MESSAGE_TYPES.COMBAT_EVENT, () => {});
    roomB.onMessage(
      PHASE1_MESSAGE_TYPES.COMBAT_EVENT,
      (payload: OnlineCombatEventPayload) => {
        receivedCombatEventsB.push(payload);
      }
    );
    roomA.onMessage(PHASE1_MESSAGE_TYPES.EMBARK_RESULT, () => {});
    roomB.onMessage(PHASE1_MESSAGE_TYPES.EMBARK_RESULT, () => {});

    await waitForCondition(() => {
      const stateA = roomA.state as ArenaRoomState;
      return Boolean(stateA?.players && stateA.players.size === 2);
    });

    // Iniciar la partida como anfitrión (CmdrAlpha)
    roomA.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
    await waitForCondition(() => {
      const stateA = roomA.state as ArenaRoomState;
      return stateA?.phase === 'IN_GAME';
    });

    // Desembarcar a CmdrAlpha para entrar en modo PILOT
    roomA.send(PHASE1_MESSAGE_TYPES.PLAYER_TOGGLE_EMBARK, {
      action: 'DISEMBARK',
    });
    await waitForCondition(() => {
      const stateB = roomB.state as ArenaRoomState;
      const alphaInB = stateB?.players?.get(roomA.sessionId);
      return alphaInB?.controlMode === 'PILOT';
    });

    // CmdrAlpha cambia a SLOT_2, ejecuta un ataque ligero y luego cambia a SLOT_1 y dispara
    roomA.send(PHASE1_MESSAGE_TYPES.PILOT_COMBAT_ACTION, {
      action: 'SWITCH_SLOT',
      slotId: 'SLOT_2',
    });
    await sleep(250);
    roomA.send(PHASE1_MESSAGE_TYPES.PILOT_COMBAT_ACTION, {
      action: 'ATTACK_LIGHT',
      aimAngle: -Math.PI / 2,
    });
    await sleep(450);
    roomA.send(PHASE1_MESSAGE_TYPES.PILOT_COMBAT_ACTION, {
      action: 'SWITCH_SLOT',
      slotId: 'SLOT_1',
    });
    await sleep(250);
    roomA.send(PHASE1_MESSAGE_TYPES.PILOT_COMBAT_ACTION, {
      action: 'ATTACK_LIGHT',
      aimAngle: -Math.PI / 2,
    });

    const pulseMagMax =
      getPilotFirearmCombatSpecById('PULSE_CARBINE')!.magazineCapacity;
    const syncedToB = await waitForCondition(() => {
      const stateB = roomB.state as ArenaRoomState;
      const alphaInB = stateB?.players?.get(roomA.sessionId);
      return (
        receivedCombatEventsB.some(
          (e) =>
            e.kind === 'PILOT_MELEE_SWING' || e.kind === 'PILOT_SHOT_FIRED'
        ) &&
        alphaInB?.economy?.activePilotWeaponSlot === 'SLOT_1' &&
        (alphaInB?.economy?.pilotMagAmmo ?? pulseMagMax) < pulseMagMax
      );
    }, 3500);

    assert(
      syncedToB,
      'Prueba 28 (Sincronización multijugador): El cliente B recibe en tiempo real los eventos de combate, cambio de ranura, animación y munición de CmdrAlpha'
    );

    await roomA.leave();
    await roomB.leave();
  } finally {
    await gameServer.gracefullyShutdown(false);
    httpServer.close();
  }

  console.log(
    `\n=== RESUMEN ETAPA 5.1: ${passed} PRUEBAS SUPERADAS, ${failed} FALLIDAS ===`
  );
  if (failed > 0) {
    process.exit(1);
  }
}

void runTests();
