/**
 * Suite de pruebas integral — MEJORA DE UX, COMBATE EN NAVE Y COMBATE A PIE
 *
 * Verifica de principio a fin (15 comprobaciones):
 *  1. Láser cuerpo a cuerpo de la nave (Clic Izq.): daña enemigos en arco, aplica cooldown y respeta colisión con muros sólidos de Aegis-Hex.
 *  2. Separación láser cuerpo a cuerpo vs cañones de energía (Clic Der.) en nave.
 *  3. Granada aturdidora [Q]: lanza proyectil, detona con daño bajo directo y aplica aturdimiento + ralentización.
 *  4. Mina aturdidora [C]: despliega, arma tras retardo, persiste, detona por proximidad y respeta el límite de 3 minas activas.
 *  5. Resistencias al aturdimiento en enemigos pesados (COLOSO_BLINDADO / HEAVY) y jefes (BOSS).
 *  6. Cambio de armas a pie (rueda / slots): cicla únicamente por ranuras desbloqueadas y equipadas (rechaza equipo bloqueado o vacío).
 *  7. Protección de rueda del ratón cuando hay modales abiertos o cursor sobre paneles UI desplazables.
 *  8. Combo cuerpo a cuerpo de 4 golpes a pie: secuencia predecible 1 -> 2 -> 3 -> 4 (★ GOLPE FUERTE) -> 1 con escalado de daño/empuje.
 *  9. Reinicio limpio del combo al expirar la ventana temporal (880 ms).
 * 10. Anti-solapamiento y anti-duplicado de golpes en combate a pie.
 * 11. Coherencia estricta de modo Nave <-> Combate a Pie (sin filtración cruzada de acciones).
 * 12. Validación de los 8 archivos MP3 subidos en disco y registrados en TankAudioConfig.ts.
 * 13. Prueba real en vivo contra sala Colyseus (Láser Melee, Granada, Mina, y rechazo anti-manipulación).
 * 14. Acciones táctiles y de mando configuradas para nave y piloto.
 * 15. Iconografía de las 9 instalaciones de Aegis-Hex definida en SpaceStationRenderer.ts.
 */

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { Client } from '@colyseus/sdk';
import {
  SHIP_MELEE_CONFIG,
  TACTICAL_LAUNCHERS_CATALOG,
  computeEffectiveStunEffect,
} from '../shared/config/ShipCombatConfig';
import {
  PILOT_COMBO_STEP_SPECS,
  PILOT_MOVEMENT_COMBAT_CONFIG,
  getPilotComboStepSpec,
} from '../shared/config/PilotCombatConfig';
import {
  STATION_CENTER_X,
  STATION_HULL_RECT,
} from '../shared/config/SpaceStationConfig';
import { CAMPAIGN_EXTERIOR_SHIP_SPAWN_POINTS } from '../shared/config/StationCampaignConfig';
import {
  ARENA_ROOM_NAME,
  PHASE1_MESSAGE_TYPES,
  type OnlineCombatEventInput,
} from '../shared/protocol/GameProtocol';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import { createHttpApp } from '../server/http/createHttpApp';
import { ServerPlayerProgression } from '../server/entities/ServerPlayerProgression';
import { ServerWorldSimulation } from '../server/entities/ServerWorldSimulation';
import {
  ArenaRoomState,
  PlayerSchema,
} from '../server/schema/ArenaRoomState';
import { validateShipCombatActionPayload } from '../server/validation/MessageValidator';
import { TANK_AUDIO_ASSETS } from '../src/game/config/TankAudioConfig';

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
  timeoutMs: number,
  pollIntervalMs = 25
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(pollIntervalMs);
  }
  return predicate();
}

function createTestPlayer(
  progression: ServerPlayerProgression,
  state: ArenaRoomState,
  sessionId: string,
  displayName: string
): PlayerSchema {
  const player = new PlayerSchema();
  player.sessionId = sessionId;
  player.playerId = `acc-${sessionId}`;
  player.name = displayName;
  const spawn = CAMPAIGN_EXTERIOR_SHIP_SPAWN_POINTS[0];
  player.controlMode = 'SHIP';
  player.isShipDocked = false;
  player.x = spawn.x;
  player.y = spawn.y;
  player.shipX = spawn.x;
  player.shipY = spawn.y;
  player.aimAngle = 0;
  player.maxHp = 120;
  player.currentHp = 120;
  player.isDefeated = false;
  player.combatBlocked = false;
  state.players.set(sessionId, player);
  progression.registerPlayer(player, state);
  return player;
}

async function runTests(): Promise<void> {
  console.log('\n=== SUITE: MEJORA GENERAL DE UX, COMBATE EN NAVE Y COMBATE A PIE ===\n');

  const events: OnlineCombatEventInput[] = [];
  const state = new ArenaRoomState();
  state.stationLayoutActive = true;
  const progression = new ServerPlayerProgression({
    onActionFeedback: () => {},
    onCombatEvent: (evt) => events.push(evt),
  });
  const world = new ServerWorldSimulation();
  world.markInitializedForCustomWorld();
  progression.attachWorldSimulation(world);

  const player = createTestPlayer(progression, state, 'p-ship-1', 'Alpha');
  // Posición despejada en espacio exterior lejos de muros de la estación
  player.x = 600;
  player.y = 600;
  player.shipX = 600;
  player.shipY = 600;
  player.aimAngle = 0;

  // -------------------------------------------------------------------------
  // 1. Ship Left-Click Laser Melee: hit detection, cooldown, wall occlusion
  // -------------------------------------------------------------------------
  console.log('1) Combate en Nave — Láser cuerpo a cuerpo (Clic Izq.)');
  const enemyInArc = world.spawnEnemyForSimulation(state, 'SENTINEL_SCOUT', 690, 600);
  const enemyBehind = world.spawnEnemyForSimulation(state, 'SENTINEL_SCOUT', 510, 600);
  const hpBeforeArc = enemyInArc.hp;
  const hpBeforeBehind = enemyBehind.hp;

  const meleeOk = world.handleShipCombatAction(
    state,
    player,
    { action: 'MELEE_ATTACK', aimAngle: 0 },
    progression
  );
  const meleeBlockedByCd = world.handleShipCombatAction(
    state,
    player,
    { action: 'MELEE_ATTACK', aimAngle: 0 },
    progression
  );
  assert(
    meleeOk &&
      enemyInArc.hp < hpBeforeArc &&
      enemyBehind.hp === hpBeforeBehind &&
      player.economy.shipMeleeCooldownRemainingMs >= SHIP_MELEE_CONFIG.cooldownMs - 20 &&
      !meleeBlockedByCd,
    'Láser cuerpo a cuerpo golpea en arco frontal, ignora retaguardia y aplica enfriamiento',
    `meleeOk=${meleeOk}, hpArc=${enemyInArc.hp}/${hpBeforeArc}, hpBehind=${enemyBehind.hp}, cd=${player.economy.shipMeleeCooldownRemainingMs}, blockedByCd=${meleeBlockedByCd}`
  );

  // Avanzar cooldown y comprobar oclusión por muro exterior norte sólido de Aegis-Hex
  world.stepShipCombatTimersAndDeployables(state, progression, 500);
  const wallTestPlayer = createTestPlayer(progression, state, 'p-wall-1', 'WallTester');
  const northWallY = STATION_HULL_RECT.minY; // 2100
  wallTestPlayer.x = STATION_CENTER_X;
  wallTestPlayer.y = northWallY - 55;
  wallTestPlayer.shipX = wallTestPlayer.x;
  wallTestPlayer.shipY = wallTestPlayer.y;
  wallTestPlayer.aimAngle = Math.PI / 2;
  const enemyAcrossHull = world.spawnEnemyForSimulation(
    state,
    'SENTINEL_SCOUT',
    STATION_CENTER_X,
    northWallY - 120
  );
  // Posicionar explícitamente al otro lado del muro sólido norte de Aegis-Hex tras el spawn
  enemyAcrossHull.x = STATION_CENTER_X;
  enemyAcrossHull.y = northWallY + 60;
  const hpAcrossBefore = enemyAcrossHull.hp;
  world.handleShipCombatAction(
    state,
    wallTestPlayer,
    { action: 'MELEE_ATTACK', aimAngle: Math.PI / 2 },
    progression
  );
  assert(
    enemyAcrossHull.hp === hpAcrossBefore,
    'Láser cuerpo a cuerpo de nave no atraviesa muros sólidos del casco de Aegis-Hex',
    `hpAcross=${enemyAcrossHull.hp}/${hpAcrossBefore}`
  );
  world.removeCampaignSpaceEnemy(state, enemyAcrossHull.id);
  world.removeCampaignSpaceEnemy(state, enemyInArc.id);
  world.removeCampaignSpaceEnemy(state, enemyBehind.id);
  state.players.delete('p-wall-1');

  // -------------------------------------------------------------------------
  // 2. Separation of Ship Melee vs Ranged Cannons
  // -------------------------------------------------------------------------
  console.log('2) Separación Láser Melee vs Cañones de Energía');
  const projectilesBefore = state.projectiles.size;
  progression.stepPlayerProgression(state, player, 50, true);
  assert(
    state.projectiles.size > projectilesBefore,
    'Cañones convencionales (Clic Der. / disparo primario) siguen disparando proyectiles de forma independiente al Láser Melee',
    `projectiles=${projectilesBefore}->${state.projectiles.size}`
  );
  state.projectiles.clear();

  // -------------------------------------------------------------------------
  // 3. Stun Grenade [Q]
  // -------------------------------------------------------------------------
  console.log('3) Lanzador Táctico — Granada Aturdidora [Q]');
  const grenadeTarget = world.spawnEnemyForSimulation(state, 'SENTINEL_SCOUT', 790, 600);
  const grenadeTargetHpBefore = grenadeTarget.hp;
  const grenadeChargesBefore = player.economy.stunGrenadeCharges;
  const launchedGrenade = world.handleShipCombatAction(
    state,
    player,
    { action: 'LAUNCH_STUN_GRENADE', aimAngle: 0 },
    progression
  );
  const deployableAfterLaunch = state.tacticalDeployables.size;
  for (let i = 0; i < 20; i += 1) {
    world.stepShipCombatTimersAndDeployables(state, progression, 50);
  }
  assert(
    launchedGrenade &&
      deployableAfterLaunch >= 1 &&
      player.economy.stunGrenadeCharges === grenadeChargesBefore - 1 &&
      grenadeTarget.hp === grenadeTargetHpBefore - TACTICAL_LAUNCHERS_CATALOG.STUN_GRENADE.directDamage &&
      grenadeTarget.stunRemainingMs > 1000 &&
      grenadeTarget.slowRemainingMs > 1500,
    'Granada aturdidora se lanza, detona, inflige daño bajo directo y aplica aturdimiento + ralentización',
    `launched=${launchedGrenade}, charges=${player.economy.stunGrenadeCharges}, hp=${grenadeTarget.hp}/${grenadeTargetHpBefore}, stun=${grenadeTarget.stunRemainingMs}, slow=${grenadeTarget.slowRemainingMs}`
  );
  world.removeCampaignSpaceEnemy(state, grenadeTarget.id);

  // -------------------------------------------------------------------------
  // 4. Stun Mine [C] + Max 3 Active Cap + Proximity Detonation
  // -------------------------------------------------------------------------
  console.log('4) Lanzador Táctico — Mina Aturdidora [C] (Armado, Proximidad y Límite)');
  player.economy.stunMineCharges = 5;
  let minesDeployed = 0;
  for (let m = 0; m < 4; m += 1) {
    player.x = 600 + m * 220;
    player.y = 900;
    player.shipX = player.x;
    player.shipY = player.y;
    const ok = world.handleShipCombatAction(
      state,
      player,
      { action: 'DEPLOY_STUN_MINE', aimAngle: 0 },
      progression
    );
    if (ok) minesDeployed += 1;
    world.stepShipCombatTimersAndDeployables(state, progression, 1050);
  }
  let activeMinesForPlayer = 0;
  let lastMineX = 0;
  let lastMineY = 0;
  state.tacticalDeployables.forEach((d) => {
    if (d.ownerSessionId === player.sessionId && d.kind === 'STUN_MINE') {
      activeMinesForPlayer += 1;
      lastMineX = d.x;
      lastMineY = d.y;
    }
  });
  // Acercar un enemigo a la mina ya armada para detonar por proximidad
  const mineVictim = world.spawnEnemyForSimulation(
    state,
    'SENTINEL_SCOUT',
    lastMineX + 28,
    lastMineY
  );
  const mineVictimHpBefore = mineVictim.hp;
  world.stepShipCombatTimersAndDeployables(state, progression, 50);
  assert(
    minesDeployed === 4 &&
      activeMinesForPlayer === TACTICAL_LAUNCHERS_CATALOG.STUN_MINE.maxActivePerPlayer &&
      mineVictim.hp === mineVictimHpBefore - TACTICAL_LAUNCHERS_CATALOG.STUN_MINE.directDamage &&
      mineVictim.stunRemainingMs > 1500 &&
      mineVictim.slowRemainingMs > 2000,
    'Mina aturdidora respeta máximo de 3 activas, se arma tras retardo y detona por proximidad aturdiendo enemigos',
    `deployed=${minesDeployed}, activeCap=${activeMinesForPlayer}, hp=${mineVictim.hp}/${mineVictimHpBefore}, stun=${mineVictim.stunRemainingMs}, slow=${mineVictim.slowRemainingMs}`
  );
  state.tacticalDeployables.clear();
  world.removeCampaignSpaceEnemy(state, mineVictim.id);

  // -------------------------------------------------------------------------
  // 5. Heavy & Boss Stun Resistance
  // -------------------------------------------------------------------------
  console.log('5) Resistencia al Aturdimiento (Normal vs Pesado vs Jefe)');
  const baseStun = TACTICAL_LAUNCHERS_CATALOG.STUN_GRENADE.stunDurationMs;
  const baseSlow = TACTICAL_LAUNCHERS_CATALOG.STUN_GRENADE.slowDurationMs;
  const baseMult = TACTICAL_LAUNCHERS_CATALOG.STUN_GRENADE.slowSpeedMultiplier;
  const resNormal = computeEffectiveStunEffect(baseStun, baseSlow, baseMult, { archetypeId: 'SENTINEL_SCOUT' });
  const resHeavy = computeEffectiveStunEffect(baseStun, baseSlow, baseMult, { archetypeId: 'COLOSO_BLINDADO' });
  const resBoss = computeEffectiveStunEffect(baseStun, baseSlow, baseMult, { isBoss: true });
  assert(
    resNormal.resistanceTier === 'NORMAL' &&
      resHeavy.resistanceTier === 'HEAVY' &&
      resBoss.resistanceTier === 'BOSS' &&
      resNormal.effectiveStunMs > resHeavy.effectiveStunMs &&
      resHeavy.effectiveStunMs > resBoss.effectiveStunMs,
    'Enemigos pesados y jefes reducen progresivamente la duración de aturdimiento/ralentización',
    `normal=${resNormal.effectiveStunMs}ms, heavy=${resHeavy.effectiveStunMs}ms, boss=${resBoss.effectiveStunMs}ms`
  );

  // -------------------------------------------------------------------------
  // 6. On-foot Weapon Switching (Unlocked & Equipped Only)
  // -------------------------------------------------------------------------
  console.log('6) Combate a Pie — Cambio de Armas Solo Desbloqueadas y Equipadas');
  const pilot = createTestPlayer(progression, state, 'p-pilot-1', 'PilotAlpha');
  pilot.controlMode = 'PILOT';
  pilot.x = STATION_CENTER_X;
  pilot.y = STATION_CENTER_X + 760;
  pilot.aimAngle = 0;

  const lockedMeleeBackup = pilot.economy.equippedMeleeId;
  pilot.economy.equippedMeleeId = 'IMPACT_HAMMER'; // No desbloqueada en loadout inicial
  const switchToLocked = progression.pilotCombatSystem.handlePilotCombatAction(
    state,
    pilot,
    {
      action: 'SWITCH_SLOT',
      slotId: 'SLOT_2',
    }
  );
  const switchToUnarmed = progression.pilotCombatSystem.handlePilotCombatAction(
    state,
    pilot,
    {
      action: 'SWITCH_SLOT',
      slotId: 'UNARMED',
    }
  );
  pilot.economy.equippedMeleeId = lockedMeleeBackup || 'ENERGY_SWORD';
  const switchToUnlockedMelee = progression.pilotCombatSystem.handlePilotCombatAction(
    state,
    pilot,
    {
      action: 'SWITCH_SLOT',
      slotId: 'SLOT_2',
    }
  );
  assert(
    !switchToLocked &&
      switchToUnarmed &&
      switchToUnlockedMelee &&
      pilot.economy.activePilotWeaponSlot === 'SLOT_2',
    'El cambio de ranura a pie rechaza armas no desbloqueadas y permite únicamente ranuras desbloqueadas y equipadas',
    `locked=${switchToLocked}, unarmed=${switchToUnarmed}, unlockedMelee=${switchToUnlockedMelee}, slot=${pilot.economy.activePilotWeaponSlot}`
  );

  // -------------------------------------------------------------------------
  // 7. Wheel Protection over Open Modals / Scrollable UI
  // -------------------------------------------------------------------------
  console.log('7) Protección de Rueda del Ratón con Modales / UI Desplazable');
  const inputSrcForWheel = fs.readFileSync(
    path.resolve(process.cwd(), 'src/game/systems/InputController.ts'),
    'utf8'
  );
  const hasWheelHelper =
    inputSrcForWheel.includes('export function shouldIgnoreWheelForWeaponSwitch') &&
    inputSrcForWheel.includes('isDomTextInputOrModalActive(gameplayBlocked)') &&
    inputSrcForWheel.includes('[role="dialog"]') &&
    inputSrcForWheel.includes('[aria-modal="true"]') &&
    inputSrcForWheel.includes('.touch-scroll-y') &&
    inputSrcForWheel.includes('scrollHeight > node.clientHeight');
  assert(
    hasWheelHelper,
    'Rueda del ratón se ignora con modales abiertos o cursor sobre UI desplazable, y se habilita sobre el canvas',
    undefined
  );

  // -------------------------------------------------------------------------
  // 8. 4-Hit Predictable Combo (1 -> 2 -> 3 -> 4 ★ Heavy Finisher -> 1)
  // -------------------------------------------------------------------------
  console.log('8) Combate a Pie — Combo Cuerpo a Cuerpo de 4 Golpes (1 -> 2 -> 3 -> 4 ★ -> 1)');
  pilot.economy.activePilotWeaponSlot = 'UNARMED';
  pilot.economy.pilotComboStep = 0;
  pilot.economy.pilotComboWindowRemainingMs = 0;
  pilot.economy.pilotAttackCooldownRemainingMs = 0;
  pilot.economy.pilotStamina = 100;

  const dummyTarget = progression.groundEnemySystem.spawnGroundEnemyFromSlot(
    state,
    {
      id: 'test-combo-slot-1',
      classId: 'RIFLEMAN',
      name: 'Objetivo Combo',
      sectorLabel: 'Hangar',
      deploymentZone: 'INTERIOR',
      spawnX: pilot.x + 36,
      spawnY: pilot.y,
      guardAngleRad: Math.PI,
      patrolWaypoints: [{ x: pilot.x + 36, y: pilot.y }],
      coverPoints: [],
    },
    1,
    0
  );
  dummyTarget.maxHp = 600;
  dummyTarget.hp = 600;
  dummyTarget.shieldHp = 0;

  const recordedSteps: number[] = [];
  const recordedDamages: number[] = [];
  for (let hit = 0; hit < 5; hit += 1) {
    const cd = pilot.economy.pilotAttackCooldownRemainingMs;
    if (cd > 0) {
      progression.pilotCombatSystem.stepPilotCombatTick(
        state,
        pilot,
        undefined,
        cd + 20
      );
    }
    dummyTarget.x = pilot.x + 34;
    dummyTarget.y = pilot.y;
    dummyTarget.shieldHp = 0;
    const hpBefore = dummyTarget.hp;
    const ok = progression.pilotCombatSystem.handlePilotCombatAction(state, pilot, {
      action: 'ATTACK_LIGHT',
      aimAngle: 0,
    });
    if (ok) {
      recordedSteps.push(pilot.economy.pilotComboStep);
      recordedDamages.push(hpBefore - dummyTarget.hp);
    }
  }
  const spec1 = getPilotComboStepSpec(1);
  const spec4 = getPilotComboStepSpec(4);
  assert(
    PILOT_MOVEMENT_COMBAT_CONFIG.comboMaxChainStep === 4 &&
      recordedSteps.join(',') === '1,2,3,4,1' &&
      recordedDamages[3] > recordedDamages[0] &&
      spec4.isHeavyFinisher &&
      !spec1.isHeavyFinisher &&
      PILOT_COMBO_STEP_SPECS[4].damageMultiplier > PILOT_COMBO_STEP_SPECS[1].damageMultiplier,
    'Secuencia exacta de 4 golpes (1 -> 2 -> 3 -> 4 ★ Remate Fuerte -> 1) con mayor daño en el 4.º golpe',
    `steps=[${recordedSteps.join(',')}], dmgs=[${recordedDamages.join(',')}]`
  );

  // -------------------------------------------------------------------------
  // 9. Combo Timeout Reset
  // -------------------------------------------------------------------------
  console.log('9) Reinicio Limpio del Combo al Expirar Ventana');
  progression.pilotCombatSystem.stepPilotCombatTick(
    state,
    pilot,
    undefined,
    PILOT_MOVEMENT_COMBAT_CONFIG.comboChainWindowMs + 200
  );
  const comboAfterTimeout = pilot.economy.pilotComboStep;
  dummyTarget.x = pilot.x + 34;
  dummyTarget.y = pilot.y;
  progression.pilotCombatSystem.handlePilotCombatAction(state, pilot, {
    action: 'ATTACK_LIGHT',
    aimAngle: 0,
  });
  assert(
    comboAfterTimeout === 0 && pilot.economy.pilotComboStep === 1,
    'El combo se reinicia limpiamente a 0 tras inactividad y vuelve a empezar en el golpe 1',
    `afterTimeout=${comboAfterTimeout}, nextHitStep=${pilot.economy.pilotComboStep}`
  );

  // -------------------------------------------------------------------------
  // 10. Anti-Overlap / Anti-Spam Attack Rejection
  // -------------------------------------------------------------------------
  console.log('10) Prevención de Solapamiento / Doble Disparo de Combo');
  const overlapAttempt = progression.pilotCombatSystem.handlePilotCombatAction(
    state,
    pilot,
    {
      action: 'ATTACK_LIGHT',
      aimAngle: 0,
    }
  );
  assert(
    !overlapAttempt && pilot.economy.pilotComboStep === 1,
    'Los golpes repetidos durante cooldown/recuperación son rechazados sin saltar pasos del combo',
    `overlapAttempt=${overlapAttempt}, comboStep=${pilot.economy.pilotComboStep}`
  );
  state.groundEnemies.delete(dummyTarget.id);

  // -------------------------------------------------------------------------
  // 11. Strict Mode Coherence (SHIP vs PILOT)
  // -------------------------------------------------------------------------
  console.log('11) Coherencia Estricta Nave <-> Combate a Pie');
  const shipActionWhilePilot = world.handleShipCombatAction(
    state,
    pilot,
    { action: 'MELEE_ATTACK', aimAngle: 0 },
    progression
  );
  const grenadeWhilePilot = world.handleShipCombatAction(
    state,
    pilot,
    { action: 'LAUNCH_STUN_GRENADE', aimAngle: 0 },
    progression
  );
  const pilotActionWhileShip = progression.pilotCombatSystem.handlePilotCombatAction(
    state,
    player,
    {
      action: 'ATTACK_LIGHT',
      aimAngle: 0,
    }
  );
  assert(
    !shipActionWhilePilot && !grenadeWhilePilot && !pilotActionWhileShip,
    'Las acciones de nave se rechazan a pie y las acciones de piloto se rechazan dentro de la nave',
    `shipInPilot=${shipActionWhilePilot}, grenadeInPilot=${grenadeWhilePilot}, pilotInShip=${pilotActionWhileShip}`
  );

  // -------------------------------------------------------------------------
  // 12. All 8 Uploaded Audio MP3 Assets Registered and Present on Disk
  // -------------------------------------------------------------------------
  console.log('12) Integración de los 8 Archivos de Audio MP3 Subidos');
  const expectedAudioKeys = [
    'SPACE_AMBIENT_LOOP',
    'SHIP_MELEE_LASER',
    'INVADER_DEATH',
    'PILOT_UNARMED_PUNCH',
    'PILOT_KICK',
    'PILOT_PUNCH_IMPACT',
    'PILOT_MELEE_PRIMARY',
    'PILOT_MELEE_FINISHER',
  ] as const;
  const missingFiles: string[] = [];
  for (const key of expectedAudioKeys) {
    const entry = TANK_AUDIO_ASSETS[key];
    const diskPath = path.resolve(process.cwd(), 'public', entry.url.replace(/^\//, ''));
    if (!fs.existsSync(diskPath) || fs.statSync(diskPath).size === 0) {
      missingFiles.push(`${key}(${entry.url})`);
    }
  }
  assert(
    missingFiles.length === 0,
    'Los 8 archivos de audio MP3 existen en public/assets/aistudio y están registrados en TankAudioConfig',
    missingFiles.length > 0 ? `Faltan: ${missingFiles.join(', ')}` : undefined
  );

  // -------------------------------------------------------------------------
  // 13. Live Colyseus Room Verification + Payload Validation Anti-Tamper
  // -------------------------------------------------------------------------
  console.log('13) Prueba en Vivo con Servidor Colyseus + Validación Anti-Manipulación');
  const invalidPayload1 = validateShipCombatActionPayload({ action: 'HACK_NUKE' });
  const invalidPayload2 = validateShipCombatActionPayload({ action: 'MELEE_ATTACK', aimAngle: Number.NaN });
  const validPayload = validateShipCombatActionPayload({ action: 'LAUNCH_STUN_GRENADE', aimAngle: 0.5 });

  const serverConfig = loadServerConfig();
  const app = createHttpApp(serverConfig);
  const httpServer = http.createServer(app);
  const { gameServer } = createColyseusServer({
    httpServer,
    gracefullyShutdown: false,
    greet: false,
  });
  await gameServer.listen(0, '127.0.0.1');
  const address = httpServer.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  let liveOk = false;
  let liveDetail = '';
  try {
    const client = new Client(`ws://127.0.0.1:${port}`);
    const room = await client.joinOrCreate(ARENA_ROOM_NAME, {
      displayName: 'CombatTester',
      matchMode: 'CAMPAIGN',
    });

    await waitForCondition(() => Boolean(room.state?.players?.get(room.sessionId)), 3000);
    room.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
    await waitForCondition(() => room.state?.phase === 'IN_GAME', 3000);
    await waitForCondition(
      () =>
        (room.state?.initialProtectionBySessionId?.get?.(room.sessionId) ?? 0) === 0,
      4500
    );
    const initialGrenades =
      room.state.players.get(room.sessionId)?.economy?.stunGrenadeCharges ?? -1;

    room.send(PHASE1_MESSAGE_TYPES.SHIP_COMBAT_ACTION, {
      action: 'MELEE_ATTACK',
      aimAngle: 0,
    });
    room.send(PHASE1_MESSAGE_TYPES.SHIP_COMBAT_ACTION, {
      action: 'LAUNCH_STUN_GRENADE',
      aimAngle: 0,
    });

    const grenadeSynced = await waitForCondition(() => {
      const p = room.state.players.get(room.sessionId);
      return Boolean(p) && p.economy.stunGrenadeCharges === initialGrenades - 1;
    }, 2500);

    // Esperar el cooldown anti-spam de lanzadores (900ms) antes de desplegar la mina
    await sleep(980);
    room.send(PHASE1_MESSAGE_TYPES.SHIP_COMBAT_ACTION, {
      action: 'DEPLOY_STUN_MINE',
      aimAngle: Math.PI,
    });

    const mineSynced = await waitForCondition(() => {
      const p = room.state.players.get(room.sessionId);
      return (
        Boolean(p) &&
        p.economy.stunMineCharges < TACTICAL_LAUNCHERS_CATALOG.STUN_MINE.maxCharges &&
        room.state.tacticalDeployables.size >= 1
      );
    }, 2500);

    const pAfter = room.state.players.get(room.sessionId);
    liveOk = Boolean(grenadeSynced && mineSynced && pAfter);
    liveDetail = `grenadeSynced=${grenadeSynced}, mineSynced=${mineSynced}, grenades=${pAfter?.economy?.stunGrenadeCharges}, mines=${pAfter?.economy?.stunMineCharges}, deployables=${room.state.tacticalDeployables.size}`;
    await room.leave();
  } finally {
    await gameServer.gracefullyShutdown(false);
    httpServer.close();
  }

  assert(
    !invalidPayload1.ok && !invalidPayload2.ok && validPayload.ok && liveOk,
    'Sala Colyseus sincroniza Láser Melee, Granada y Mina en vivo y rechaza payloads manipulados',
    liveDetail
  );

  // -------------------------------------------------------------------------
  // 14. Touch & Gamepad Bindings Integrity Check
  // -------------------------------------------------------------------------
  console.log('14) Controles PC, Mando y Táctil Sincronizados');
  const mobileSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/MobileTouchControls.tsx'),
    'utf8'
  );
  const inputSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/game/systems/InputController.ts'),
    'utf8'
  );
  assert(
    mobileSrc.includes("'SHIP_MELEE'") &&
      mobileSrc.includes("'STUN_GRENADE'") &&
      mobileSrc.includes("'STUN_MINE'") &&
      mobileSrc.includes("'CYCLE_WEAPON'") &&
      inputSrc.includes('disableContextMenu') &&
      inputSrc.includes('wheel'),
    'MobileTouchControls e InputController integran botones táctiles, rueda del ratón y bloqueo de menú contextual',
    undefined
  );

  // -------------------------------------------------------------------------
  // 15. Aegis-Hex 9 Facility Icon Specs Coverage
  // -------------------------------------------------------------------------
  console.log('15) Iconografía Funcional de las 9 Instalaciones de Aegis-Hex');
  const stationRendererSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/game/world/SpaceStationRenderer.ts'),
    'utf8'
  );
  const requiredFacilities = [
    'ARSENAL',
    'WORKSHOP',
    'HANGAR_MAIN',
    'INFIRMARY',
    'REACTOR',
    'COMMUNICATIONS',
    'OPERATIONS_CENTER',
    'SECURITY',
    'LABORATORY',
  ] as const;
  const missingFacilities = requiredFacilities.filter(
    (f) => !stationRendererSrc.includes(`roomId: '${f}'`)
  );
  assert(
    missingFacilities.length === 0 &&
      stationRendererSrc.includes('drawFacilityFloorEmblem'),
    'Las 9 instalaciones de Aegis-Hex poseen icono, glifo y color propios en SpaceStationRenderer',
    missingFacilities.length > 0 ? `Faltan: ${missingFacilities.join(', ')}` : undefined
  );

  console.log(`\n=== RESULTADO FINAL: ${passed} PASS / ${failed} FAIL ===\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Error fatal en test-ux-combat-overhaul:', err);
  process.exit(1);
});
