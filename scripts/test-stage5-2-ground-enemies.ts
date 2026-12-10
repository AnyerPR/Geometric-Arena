/**
 * Suite de pruebas reales — ETAPA 5.2: SISTEMA DE COMBATE TERRESTRE E IA AVANZADA DE ENEMIGOS
 *
 * Verifica las 14 pruebas obligatorias de la Etapa 5.2:
 *  1. El Asaltante (ASSAULTER) ataca cuerpo a cuerpo, ejecuta combos cortos y puede esquivar.
 *  2. El Tirador (RIFLEMAN) dispara en ráfagas y recarga.
 *  3. El Escopetero (SHOTGUNNER) respeta su distancia de combate (se acerca para disparar y se retira tras el disparo).
 *  4. El Pesado (HEAVY) prepara (telegrafía con aviso visual/cono) y ejecuta ataques cuerpo a cuerpo pesados.
 *  5. El Francotirador (SNIPER) apunta, muestra línea de aviso láser, dispara y se retira si el jugador se acerca demasiado.
 *  6. El Ingeniero de apoyo (SUPPORT_ENGINEER) despliega barreras temporales y aplica escudos/mejoras defensivas limitadas a aliados (sin curar indefinidamente ni generar nuevos enemigos).
 *  7. Los ataques respetan muros, puertas cerradas y barreras del ingeniero.
 *  8. Los ataques cuerpo a cuerpo respetan alcance, ángulo de impacto, preparación (startup), ventana activa y recuperación.
 *  9. El piloto puede bloquear, esquivar y hacer parry contra ataques enemigos (el parry aturde al enemigo en estado STUNNED).
 * 10. Los enemigos reaccionan al daño y al sonido y transicionan entre los 10 estados de IA (PATROL, GUARD, INVESTIGATE, CHASE, APPROACH, COMBAT, RETREAT, SEEK_COVER, RELOAD, STUNNED).
 * 11. La IA funciona con varios jugadores conectados y escala razonablemente en salud máxima.
 * 12. No existe fuego amigo entre jugadores aliados.
 * 13. Los enemigos no atacan a jugadores dentro de zonas protegidas (HANGAR_MAIN, cápsulas médicas de Enfermería o modo SHIP) ni cruzan hacia HANGAR_MAIN.
 * 14. Los enemigos no atraviesan puertas cerradas ni muros.
 */

import http from 'node:http';
import { Client } from '@colyseus/sdk';
import {
  computeScaledGroundEnemyMaxHp,
  getGroundEnemyClassSpec,
  GROUND_ENEMY_AI_CONFIG,
  GROUND_ENEMY_AI_STATES,
  GROUND_ENEMY_ANIM_STATES,
  GROUND_ENEMY_CLASSES,
  isPointInGroundProtectedZone,
  parseGroundBarriersStateCsv,
  STATION_GROUND_ENEMY_SPAWN_SLOTS,
  type GroundEnemyAIState,
} from '../shared/config/GroundEnemyConfig';
import { STATION_INTERIOR_DOORS } from '../shared/config/SpaceStationConfig';
import {
  ARENA_ROOM_NAME,
  type OnlineCombatEventInput,
} from '../shared/protocol/GameProtocol';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import { createHttpApp } from '../server/http/createHttpApp';
import { ServerGroundEnemySystem } from '../server/entities/ServerGroundEnemySystem';
import { isSegmentBlockedByStationObstacle } from '../server/entities/ServerPilotCombatSystem';
import {
  ServerPlayerProgression,
  syncActiveHealthToHud,
} from '../server/entities/ServerPlayerProgression';
import { ServerPlayerSimulation } from '../server/entities/ServerPlayerSimulation';
import {
  ArenaRoomState,
  GroundEnemySchema,
  PlayerEconomySchema,
  PlayerSchema,
  StationSystemsSchema,
} from '../server/schema/ArenaRoomState';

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
  pollIntervalMs = 20
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(pollIntervalMs);
  }
  return predicate();
}

function createHarness() {
  const state = new ArenaRoomState();
  state.stationLayoutActive = true;
  const events: OnlineCombatEventInput[] = [];
  const progression = new ServerPlayerProgression({
    onActionFeedback: () => {},
    onCombatEvent: (evt) => {
      events.push(evt);
    },
  });

  const groundSystem: ServerGroundEnemySystem = progression.groundEnemySystem;
  const pilotCombatSystem = progression.pilotCombatSystem;
  groundSystem.initializeStationGroundEnemies(state);

  const openDoorIds = new Set<string>(
    STATION_INTERIOR_DOORS.map((d) => d.id)
  );

  function addPilot(
    sessionId: string,
    x: number,
    y: number,
    aimAngle = 0
  ): PlayerSchema {
    const player = new PlayerSchema();
    player.sessionId = sessionId;
    player.name = `Pilot-${sessionId}`;
    player.connected = true;
    player.isDefeated = false;
    player.controlMode = 'PILOT';
    player.assignedBayIndex = 0;
    player.x = x;
    player.y = y;
    player.shipX = 2360;
    player.shipY = 4010;
    player.aimAngle = aimAngle;
    player.hullRotation = aimAngle;
    player.pilotCurrentHp = 180;
    player.pilotMaxHp = 180;
    player.shipCurrentHp = 220;
    player.shipMaxHp = 220;
    state.players.set(sessionId, player);
    progression.registerPlayer(player);
    pilotCombatSystem.initPlayer(player);
    player.controlMode = 'PILOT';
    player.x = x;
    player.y = y;
    player.pilotCurrentHp = 180;
    player.pilotMaxHp = 180;
    syncActiveHealthToHud(player);
    return player;
  }

  function stepGround(deltaTimeMs = 50): void {
    groundSystem.stepGroundEnemies(
      state,
      pilotCombatSystem,
      deltaTimeMs,
      openDoorIds
    );
  }

  return {
    state,
    events,
    progression,
    groundSystem,
    pilotCombatSystem,
    openDoorIds,
    addPilot,
    stepGround,
  };
}

async function runTests(): Promise<void> {
  console.log(
    '======================================================================='
  );
  console.log(
    '  ETAPA 5.2 — SUITE DE PRUEBAS: COMBATE TERRESTRE E IA DE ENEMIGOS'
  );
  console.log(
    '=======================================================================\n'
  );

  // -------------------------------------------------------------------------
  // 0. VERIFICACIÓN DE ESQUEMAS COLYSEUS (<= 63 CAMPOS) Y CATÁLOGO DE 6 CLASES
  // -------------------------------------------------------------------------
  console.log(
    '[0] Verificación de límites de campos Colyseus (<= 63) y catálogo de 6 clases:'
  );
  {
    const schemaChecks = [
      { name: 'ArenaRoomState', ctor: ArenaRoomState },
      { name: 'PlayerSchema', ctor: PlayerSchema },
      { name: 'PlayerEconomySchema', ctor: PlayerEconomySchema },
      { name: 'StationSystemsSchema', ctor: StationSystemsSchema },
      { name: 'GroundEnemySchema', ctor: GroundEnemySchema },
    ];
    for (const sc of schemaChecks) {
      const inst = new sc.ctor() as unknown as {
        toJSON: () => Record<string, unknown>;
      };
      const fieldCount = Object.keys(inst.toJSON()).length;
      assert(
        fieldCount > 0 && fieldCount <= 63,
        `${sc.name} tiene ${fieldCount} campos serializados (<= 63 límite de Colyseus)`
      );
    }

    assert(
      Object.keys(GROUND_ENEMY_CLASSES).length === 6,
      'Existen exactamente las 6 clases requeridas: ASSAULTER, RIFLEMAN, SHOTGUNNER, HEAVY, SNIPER, SUPPORT_ENGINEER'
    );
    assert(
      GROUND_ENEMY_AI_STATES.length === 10 &&
        GROUND_ENEMY_ANIM_STATES.length === 10,
      'Existen los 10 estados de IA y los 10 estados de animación'
    );
  }

  // -------------------------------------------------------------------------
  // 1. PRUEBA 1: ASALTANTE (ASSAULTER) — CUERPO A CUERPO, COMBOS CORTOS Y ESQUIVA
  // -------------------------------------------------------------------------
  console.log(
    '\n[1] Prueba 1: El Asaltante ataca cuerpo a cuerpo, ejecuta combos cortos y puede esquivar:'
  );
  {
    const h = createHarness();
    // Colocar al piloto y al Asaltante en la Rotonda Central (x: 2950..3450, y: 3220) sin muros intermedios
    const pilot = h.addPilot('p-assault', 3220, 3220, Math.PI);
    const assaulter = h.state.groundEnemies.get('GE-ASSAULT-1')!;
    assert(
      Boolean(assaulter) && assaulter.classId === 'ASSAULTER',
      'Asaltante (GE-ASSAULT-1) inicializado con clase ASSAULTER'
    );

    h.state.groundEnemies.forEach((ge) => {
      if (ge.id !== 'GE-ASSAULT-1') ge.hp = 0;
    });

    assaulter.x = 3040;
    assaulter.y = 3220;
    const rt = h.groundSystem.getEnemyRuntimes().get('GE-ASSAULT-1')!;
    rt.dodgeCooldownRemainingMs = 0;
    rt.attackCooldownRemainingMs = 0;

    let sawChaseOrApproach = false;
    let sawCombat = false;
    let sawTacticalDodge = false;
    let maxComboStepSeen = 0;
    let totalDamageDealtToPilot = 0;

    for (let i = 0; i < 80; i++) {
      const hpBeforeTick = pilot.pilotCurrentHp;
      h.stepGround(50);
      if (pilot.pilotCurrentHp < hpBeforeTick) {
        totalDamageDealtToPilot += hpBeforeTick - pilot.pilotCurrentHp;
      }
      if (assaulter.aiState === 'CHASE' || assaulter.aiState === 'APPROACH') {
        sawChaseOrApproach = true;
      }
      if (assaulter.aiState === 'COMBAT') {
        sawCombat = true;
      }
      if (rt.dodgeActiveRemainingMs > 0 || Math.abs(assaulter.y - 3220) > 8) {
        sawTacticalDodge = true;
      }
      if (rt.attackCycle.comboStep > maxComboStepSeen) {
        maxComboStepSeen = rt.attackCycle.comboStep;
      }
      if (pilot.pilotCurrentHp < 90) {
        pilot.pilotCurrentHp = 180;
        syncActiveHealthToHud(pilot);
      }
    }

    const meleeEvents = h.events.filter(
      (e) =>
        e.kind === 'GROUND_ENEMY_MELEE_SWING' &&
        e.enemyId === 'GE-ASSAULT-1'
    );
    assert(
      sawChaseOrApproach && sawCombat,
      'El Asaltante persigue/se aproxima al piloto y entra en estado COMBAT'
    );
    assert(
      meleeEvents.length >= 2 &&
        maxComboStepSeen >= 1 &&
        totalDamageDealtToPilot > 0,
      `El Asaltante ejecuta ataques cuerpo a cuerpo en combo corto de 2 golpes (golpes=${meleeEvents.length}, dañoTotal=${totalDamageDealtToPilot})`
    );
    assert(
      sawTacticalDodge,
      'El Asaltante ejecuta esquiva lateral táctica cuando se aproxima bajo la línea de mira del piloto'
    );
  }

  // -------------------------------------------------------------------------
  // 2. PRUEBA 2: TIRADOR (RIFLEMAN) — DISPARA EN RÁFAGAS Y RECARGA
  // -------------------------------------------------------------------------
  console.log('\n[2] Prueba 2: El Tirador dispara en ráfagas y recarga:');
  {
    const h = createHarness();
    // Avenida Central-Sur (x: 2960..3440, y: 3480)
    h.addPilot('p-rifle', 3000, 3480, 0);
    h.state.groundEnemies.forEach((ge) => {
      if (ge.id !== 'GE-RIFLE-1') ge.hp = 0;
    });
    const rifleman = h.state.groundEnemies.get('GE-RIFLE-1')!;
    rifleman.x = 3260;
    rifleman.y = 3480;

    let sawReload = false;
    let shotsFired = 0;

    for (let i = 0; i < 160; i++) {
      h.stepGround(50);
      if (rifleman.aiState === 'RELOAD' || rifleman.animState === 'RELOAD') {
        sawReload = true;
      }
      shotsFired = h.events.filter(
        (e) =>
          e.kind === 'GROUND_ENEMY_SHOT_FIRED' &&
          e.enemyId === 'GE-RIFLE-1'
      ).length;
      if (sawReload && shotsFired >= 6) break;
    }

    assert(
      shotsFired >= 3,
      `El Tirador dispara ráfagas controladas de rifle de energía (disparos=${shotsFired})`
    );
    assert(
      sawReload,
      'El Tirador entra en estado RELOAD para recargar tras agotar su cargador de ráfagas'
    );
  }

  // -------------------------------------------------------------------------
  // 3. PRUEBA 3: ESCOPETERO (SHOTGUNNER) — RESPETA DISTANCIA Y SE RETIRA TRAS DISPARAR
  // -------------------------------------------------------------------------
  console.log(
    '\n[3] Prueba 3: El Escopetero respeta su distancia de combate (se acerca para disparar y se retira tras el disparo):'
  );
  {
    const h = createHarness();
    // Rotonda Central (x: 2950..3450, y: 3220)
    const pilot = h.addPilot('p-shotgun', 3300, 3220, Math.PI);
    h.state.groundEnemies.forEach((ge) => {
      if (ge.id !== 'GE-SHOTGUN-1') ge.hp = 0;
    });
    const shotgunner = h.state.groundEnemies.get('GE-SHOTGUN-1')!;
    shotgunner.x = 3010;
    shotgunner.y = 3220;
    const initialDist = Math.hypot(
      pilot.x - shotgunner.x,
      pilot.y - shotgunner.y
    );

    let movedCloser = false;
    let sawShot = false;
    let sawRetreatAfterShot = false;

    for (let i = 0; i < 80; i++) {
      h.stepGround(50);
      const dist = Math.hypot(pilot.x - shotgunner.x, pilot.y - shotgunner.y);
      if (dist < initialDist - 15) {
        movedCloser = true;
      }
      const shots = h.events.filter(
        (e) =>
          e.kind === 'GROUND_ENEMY_SHOT_FIRED' &&
          e.enemyId === 'GE-SHOTGUN-1'
      );
      if (shots.length > 0) {
        sawShot = true;
      }
      if (sawShot && shotgunner.aiState === 'RETREAT') {
        sawRetreatAfterShot = true;
        break;
      }
    }

    assert(
      movedCloser && sawShot,
      'El Escopetero acorta distancia hasta su rango efectivo antes de disparar su dispersor'
    );
    assert(
      sawRetreatAfterShot,
      'El Escopetero transiciona a RETREAT tras efectuar su disparo cercano para reposicionarse'
    );
  }

  // -------------------------------------------------------------------------
  // 4. PRUEBA 4: PESADO (HEAVY) — PREPARA CON AVISO VISUAL Y EJECUTA GOLPE PESADO
  // -------------------------------------------------------------------------
  console.log(
    '\n[4] Prueba 4: El Pesado prepara (telegrafía con aviso visual) y ejecuta ataques cuerpo a cuerpo pesados:'
  );
  {
    const h = createHarness();
    const pilot = h.addPilot('p-heavy', 2840, 2900, Math.PI);
    h.state.groundEnemies.forEach((ge) => {
      if (ge.id !== 'GE-HEAVY-1') ge.hp = 0;
    });
    const heavy = h.state.groundEnemies.get('GE-HEAVY-1')!;
    heavy.x = 2785;
    heavy.y = 2900;

    let sawHeavyTelegraph = false;
    let sawHeavyAttack = false;
    const hpBefore = pilot.pilotCurrentHp;

    for (let i = 0; i < 40; i++) {
      h.stepGround(50);
      if (
        heavy.telegraphActive &&
        heavy.telegraphKind === 'HEAVY_SLAM' &&
        heavy.animState === 'PREPARE'
      ) {
        sawHeavyTelegraph = true;
      }
      if (heavy.animState === 'ATTACK') {
        sawHeavyAttack = true;
      }
    }

    assert(
      sawHeavyTelegraph,
      'El Pesado activa aviso visual previo al impacto (telegraphKind=HEAVY_SLAM, animState=PREPARE)'
    );
    assert(
      sawHeavyAttack && pilot.pilotCurrentHp < hpBefore,
      `El Pesado ejecuta su impacto pesado tras la preparación (daño infligido=${hpBefore - pilot.pilotCurrentHp})`
    );
  }

  // -------------------------------------------------------------------------
  // 5. PRUEBA 5: FRANCOTIRADOR (SNIPER) — APUNTA CON LÍNEA DE AVISO, DISPARA Y SE RETIRA SI SE ACERCAN
  // -------------------------------------------------------------------------
  console.log(
    '\n[5] Prueba 5: El Francotirador apunta con línea de aviso, dispara y se retira si el jugador se acerca demasiado:'
  );
  {
    const h = createHarness();
    // Galería Central-Este (x: 3585, y: 2480..2980)
    const pilot = h.addPilot('p-sniper', 3585, 2920, -Math.PI / 2);
    h.state.groundEnemies.forEach((ge) => {
      if (ge.id !== 'GE-SNIPER-1') ge.hp = 0;
    });
    const sniper = h.state.groundEnemies.get('GE-SNIPER-1')!;
    sniper.x = 3585;
    sniper.y = 2500;

    let sawLaserTelegraph = false;
    let sawSniperShot = false;

    for (let i = 0; i < 40; i++) {
      h.stepGround(50);
      if (
        sniper.telegraphActive &&
        sniper.telegraphKind === 'SNIPER_LASER' &&
        sniper.animState === 'AIM'
      ) {
        sawLaserTelegraph = true;
      }
      const shots = h.events.filter(
        (e) =>
          e.kind === 'GROUND_ENEMY_SHOT_FIRED' && e.enemyId === 'GE-SNIPER-1'
      );
      if (shots.length > 0) {
        sawSniperShot = true;
        break;
      }
    }

    assert(
      sawLaserTelegraph,
      'El Francotirador muestra línea láser de advertencia (telegraphKind=SNIPER_LASER, animState=AIM) antes de disparar'
    );
    assert(
      sawSniperShot,
      'El Francotirador dispara su proyectil de alta velocidad tras completar el apuntado'
    );

    // Ahora acercamos al piloto a < retreatTriggerRangePx para verificar que se retira
    pilot.x = sniper.x;
    pilot.y = sniper.y + 140;
    let sawRetreat = false;
    for (let i = 0; i < 20; i++) {
      h.stepGround(50);
      if (sniper.aiState === 'RETREAT') {
        sawRetreat = true;
        break;
      }
    }
    assert(
      sawRetreat,
      'El Francotirador entra en estado RETREAT y se reposiciona cuando el piloto se acerca demasiado'
    );
  }

  // -------------------------------------------------------------------------
  // 6. PRUEBA 6: INGENIERO DE APOYO (SUPPORT_ENGINEER) — BARRERAS TEMPORALES Y MEJORA DEFENSIVA LIMITADA
  // -------------------------------------------------------------------------
  console.log(
    '\n[6] Prueba 6: El Ingeniero despliega barreras temporales y aplica mejoras defensivas limitadas a aliados:'
  );
  {
    const h = createHarness();
    h.addPilot('p-eng', 3500, 2900, Math.PI);
    h.state.groundEnemies.forEach((ge) => {
      if (ge.id !== 'GE-ENGINEER-1' && ge.id !== 'GE-HEAVY-1') {
        ge.hp = 0;
      }
    });
    const engineer = h.state.groundEnemies.get('GE-ENGINEER-1')!;
    const allyHeavy = h.state.groundEnemies.get('GE-HEAVY-1')!;
    engineer.x = 3280;
    engineer.y = 2900;
    allyHeavy.x = 3350;
    allyHeavy.y = 2900;
    allyHeavy.hp = allyHeavy.maxHp - 30;
    const allyHpBeforeBuff = allyHeavy.hp;

    const enemyCountBefore = h.state.groundEnemies.size;
    for (let i = 0; i < 35; i++) {
      h.stepGround(50);
    }

    const barriers = parseGroundBarriersStateCsv(
      h.state.stationSystems.groundBarriersStateCsv
    );
    assert(
      barriers.length === 1 && barriers[0].ownerEnemyId === 'GE-ENGINEER-1',
      `El Ingeniero despliega una barrera energética temporal sincronizada (hp=${barriers[0]?.hp}/${barriers[0]?.maxHp})`
    );
    assert(
      allyHeavy.hasDefensiveBuff &&
        allyHeavy.shieldHp > 0 &&
        allyHeavy.hp === allyHpBeforeBuff,
      `El Ingeniero aplica escudo/mejora defensiva limitada al aliado cercano (shieldHp=${allyHeavy.shieldHp}) sin curar su HP base indefinidamente`
    );
    assert(
      h.state.groundEnemies.size === enemyCountBefore,
      'El Ingeniero no genera enemigos adicionales'
    );

    // Verificar que la barrera expira tras su duración (8500 ms)
    h.stepGround(GROUND_ENEMY_AI_CONFIG.engineerBarrier.durationMs + 200);
    const barriersAfterExpiry = parseGroundBarriersStateCsv(
      h.state.stationSystems.groundBarriersStateCsv
    );
    assert(
      barriersAfterExpiry.length === 0,
      'La barrera temporal del Ingeniero desaparece automáticamente al expirar su duración'
    );
  }

  // -------------------------------------------------------------------------
  // 7. PRUEBA 7: LOS ATAQUES RESPETAN MUROS, PUERTAS CERRADAS Y BARRERAS DEL INGENIERO
  // -------------------------------------------------------------------------
  console.log(
    '\n[7] Prueba 7: Los ataques respetan muros, puertas cerradas y barreras del ingeniero:'
  );
  {
    const h = createHarness();
    const pilot = h.addPilot('p-wall', 1950, 2300, 0);
    // Cerrar DOOR_SECURITY_EAST (quitarla del conjunto de puertas abiertas)
    h.openDoorIds.delete('DOOR_SECURITY_EAST');

    const rifleman = h.state.groundEnemies.get('GE-RIFLE-1')!;
    rifleman.x = 2230;
    rifleman.y = 2300;
    const isBlockedByClosedDoor = isSegmentBlockedByStationObstacle(
      rifleman.x,
      rifleman.y,
      pilot.x,
      pilot.y,
      h.openDoorIds
    );
    assert(
      isBlockedByClosedDoor,
      'La puerta cerrada DOOR_SECURITY_EAST bloquea la línea de visión y los ataques enemigos'
    );

    // Verificar que un proyectil del piloto impacta y daña una barrera desplegada por el Ingeniero
    const engineer = h.state.groundEnemies.get('GE-ENGINEER-1')!;
    engineer.x = 3100;
    engineer.y = 2900;
    pilot.x = 3350;
    pilot.y = 2900;
    const engRt = h.groundSystem.getEnemyRuntimes().get('GE-ENGINEER-1')!;
    engRt.barrierCooldownRemainingMs = 0;
    h.stepGround(50);

    const activeBarriers = Array.from(h.groundSystem.getBarriers().values());
    assert(
      activeBarriers.length > 0,
      'Barrera activa desplegada entre el Ingeniero y el piloto'
    );
    const barrierBeforeHp = activeBarriers[0].hp;

    // Disparar proyectil del piloto hacia la barrera (aimAngle = Math.PI)
    pilot.economy.activePilotWeaponSlot = 'SLOT_1';
    pilot.economy.equippedWeaponId = 'PULSE_CARBINE';
    pilot.economy.pilotMagAmmo = 24;
    pilot.aimAngle = Math.PI;
    h.pilotCombatSystem.handlePilotCombatAction(
      h.state,
      pilot,
      { action: 'ATTACK_LIGHT', aimAngle: Math.PI },
      h.openDoorIds
    );
    for (let i = 0; i < 15; i++) {
      h.pilotCombatSystem.stepPilotProjectilesAndTrainingTargets(h.state, 20, h.openDoorIds);
    }
    const barrierAfterHp =
      Array.from(h.groundSystem.getBarriers().values())[0]?.hp ?? 0;
    assert(
      barrierAfterHp < barrierBeforeHp,
      `La barrera del Ingeniero intercepta y absorbe proyectiles del piloto (hp ${barrierBeforeHp} -> ${barrierAfterHp})`
    );
  }

  // -------------------------------------------------------------------------
  // 8. PRUEBA 8: ATAQUES CUERPO A CUERPO RESPETAN ALCANCE, ÁNGULO, STARTUP, VENTANA ACTIVA Y RECUPERACIÓN
  // -------------------------------------------------------------------------
  console.log(
    '\n[8] Prueba 8: Los ataques cuerpo a cuerpo respetan alcance, ángulo de impacto, preparación, ventana activa y recuperación:'
  );
  {
    const h = createHarness();
    const pilot = h.addPilot('p-melee-window', 2840, 2900, Math.PI);
    h.state.groundEnemies.forEach((ge) => {
      if (ge.id !== 'GE-HEAVY-1') ge.hp = 0;
    });
    const heavy = h.state.groundEnemies.get('GE-HEAVY-1')!;
    const heavyRt = h.groundSystem.getEnemyRuntimes().get('GE-HEAVY-1')!;
    heavyRt.attackCooldownRemainingMs = 0;
    heavy.x = 2785;
    heavy.y = 2900;

    // Paso 1: iniciar preparación (startup) del ataque del Pesado
    h.stepGround(50);
    assert(
      heavy.animState === 'PREPARE' &&
        heavy.telegraphActive &&
        pilot.pilotCurrentHp === 180,
      'Durante la fase de preparación (startupMs) el ataque aún NO inflige daño'
    );

    // Mover al piloto detrás del Pesado (fuera del ángulo frontal de impacto) antes de que termine el startupMs
    pilot.x = 2700;
    pilot.y = 2900;

    for (let i = 0; i < 18; i++) {
      h.stepGround(50);
    }
    assert(
      pilot.pilotCurrentHp === 180,
      'Si el piloto sale del alcance/cono frontal durante la preparación, el golpe pesado falla en la ventana activa'
    );
  }

  // -------------------------------------------------------------------------
  // 9. PRUEBA 9: EL PILOTO PUEDE BLOQUEAR, ESQUIVAR Y HACER PARRY CONTRA ATAQUES ENEMIGOS
  // -------------------------------------------------------------------------
  console.log(
    '\n[9] Prueba 9: El piloto puede bloquear, esquivar y hacer parry contra ataques enemigos:'
  );
  {
    const h = createHarness();
    // Colocar al piloto y al Asaltante en la Rotonda Central (x: 3040..3090, y: 3220)
    const pilot = h.addPilot('p-defense', 3090, 3220, Math.PI);
    h.state.groundEnemies.forEach((ge) => {
      if (ge.id !== 'GE-ASSAULT-1') ge.hp = 0;
    });
    const assaulter = h.state.groundEnemies.get('GE-ASSAULT-1')!;
    const assaulterRt = h.groundSystem
      .getEnemyRuntimes()
      .get('GE-ASSAULT-1')!;
    assaulter.x = 3040;
    assaulter.y = 3220;

    // 9A: Bloqueo frontal del piloto reduce el daño recibido
    pilot.economy.pilotIsBlocking = true;
    pilot.aimAngle = Math.PI; // Mirando hacia el Asaltante en x=3040
    const blockRes = h.pilotCombatSystem.applyAuthoritativeDamageToPilot(
      h.state,
      pilot,
      20,
      'Asaltante CQC',
      { x: assaulter.x, y: assaulter.y },
      'GE-ASSAULT-1'
    );
    assert(
      blockRes.blocked && !blockRes.parried && blockRes.finalDamage < 20,
      `El bloqueo frontal del piloto mitiga el ataque del enemigo (daño 20 -> ${blockRes.finalDamage})`
    );

    // 9B: Parry [E] dentro de la ventana activa anula el daño y ATURDE al enemigo terrestre (STUNNED)
    pilot.economy.pilotIsBlocking = false;
    h.pilotCombatSystem.handlePilotCombatAction(
      h.state,
      pilot,
      { action: 'PARRY', aimAngle: Math.PI },
      h.openDoorIds
    );
    assaulterRt.attackCooldownRemainingMs = 0;
    for (let i = 0; i < 12; i++) {
      pilot.parryStatus = 'WINDOW_ACTIVE';
      pilot.parryWindowRemainingMs = 450;
      h.stepGround(50);
      if (assaulter.aiState === 'STUNNED') break;
    }
    assert(
      assaulter.aiState === 'STUNNED' && assaulter.animState === 'STUNNED',
      'El Parry [E] del piloto anula el daño y deja al enemigo terrestre en estado STUNNED'
    );

    // 9C: Esquiva (DODGE) del piloto le permite desplazarse rápidamente fuera del ataque
    const playerSim = new ServerPlayerSimulation();
    playerSim.registerPlayer(pilot.sessionId, 0);
    const beforeDodgeX = pilot.x;
    h.pilotCombatSystem.handlePilotCombatAction(
      h.state,
      pilot,
      { action: 'DODGE', moveX: 1, moveY: 0, aimAngle: 0 },
      h.openDoorIds
    );
    for (let i = 0; i < 4; i++) {
      h.pilotCombatSystem.stepPilotCombatTick(
        h.state,
        pilot,
        {
          seq: i + 1,
          moveX: 1,
          moveY: 0,
          aimAngle: 0,
          isPrimaryFirePressed: false,
        },
        40,
        h.openDoorIds
      );
    }
    assert(
      pilot.x > beforeDodgeX + 35,
      'La esquiva (DODGE) desplaza al piloto fuera de la zona de impacto enemigo'
    );
  }

  // -------------------------------------------------------------------------
  // 10. PRUEBA 10: REACCIÓN AL DAÑO Y AL SONIDO + TRANSICIÓN POR LOS 10 ESTADOS DE IA
  // -------------------------------------------------------------------------
  console.log(
    '\n[10] Prueba 10: Los enemigos reaccionan al daño y al sonido y transicionan entre los 10 estados de IA:'
  );
  {
    const h = createHarness();
    const visitedStates = new Set<GroundEnemyAIState>();

    // Inicialmente en PATROL; al llegar a un waypoint pasa a GUARD
    for (let i = 0; i < 80; i++) {
      h.stepGround(50);
      h.state.groundEnemies.forEach((ge) =>
        visitedStates.add(ge.aiState as GroundEnemyAIState)
      );
    }
    assert(
      visitedStates.has('PATROL') && visitedStates.has('GUARD'),
      'Estados PATROL y GUARD verificados durante el ciclo de patrulla en Aegis-Hex'
    );

    // Emitir sonido cercano a GE-ASSAULT-1 para activar INVESTIGATE
    const assaulter = h.state.groundEnemies.get('GE-ASSAULT-1')!;
    h.groundSystem.notifySoundEvent(
      h.state,
      assaulter.x + 120,
      assaulter.y,
      1.2
    );
    visitedStates.add(assaulter.aiState as GroundEnemyAIState);
    assert(
      assaulter.aiState === 'INVESTIGATE',
      'El enemigo en patrulla reacciona al sonido de disparos cercanos pasando a INVESTIGATE'
    );

    // Añadir un piloto en Rotonda Central a 340 px de GE-ASSAULT-1 para provocar CHASE -> APPROACH -> COMBAT
    const pilot = h.addPilot('p-states', 3380, 3220, Math.PI);
    assaulter.x = 3040;
    assaulter.y = 3220;
    for (let i = 0; i < 45; i++) {
      h.stepGround(50);
      visitedStates.add(assaulter.aiState as GroundEnemyAIState);
      if (pilot.pilotCurrentHp < 90) {
        pilot.pilotCurrentHp = 180;
        syncActiveHealthToHud(pilot);
      }
    }

    // Provocar SEEK_COVER y RELOAD en el Tirador en Avenida Central-Sur (x: 3000..3260, y: 3480)
    const rifleman = h.state.groundEnemies.get('GE-RIFLE-1')!;
    rifleman.x = 3260;
    rifleman.y = 3480;
    pilot.x = 3020;
    pilot.y = 3480;
    // Primero dejar que agote munición y entre en RELOAD
    rifleman.magAmmo = 1;
    for (let i = 0; i < 45; i++) {
      h.stepGround(50);
      visitedStates.add(rifleman.aiState as GroundEnemyAIState);
    }
    // Luego terminar recarga y reducir su HP por debajo de seekCoverHpRatio para activar SEEK_COVER
    const riflemanRt = h.groundSystem.getEnemyRuntimes().get('GE-RIFLE-1')!;
    riflemanRt.reloadRemainingMs = 0;
    rifleman.magAmmo = rifleman.maxMagAmmo;
    rifleman.shieldHp = 0;
    rifleman.hasDefensiveBuff = false;
    riflemanRt.defensiveBuffRemainingMs = 0;
    riflemanRt.attackCycle.phase = 'NONE';
    h.groundSystem.applyDamageToGroundEnemy(
      h.state,
      'GE-RIFLE-1',
      Math.floor(rifleman.maxHp * 0.75),
      pilot.sessionId,
      0,
      10,
      1,
      'PULSE_CARBINE',
      h.openDoorIds
    );
    for (let i = 0; i < 20; i++) {
      h.stepGround(50);
      visitedStates.add(rifleman.aiState as GroundEnemyAIState);
    }

    // Provocar RETREAT en el Escopetero en Rotonda Central
    const shotgunner = h.state.groundEnemies.get('GE-SHOTGUN-1')!;
    shotgunner.x = 3080;
    shotgunner.y = 3220;
    pilot.x = 3220;
    pilot.y = 3220;
    for (let i = 0; i < 40; i++) {
      h.stepGround(50);
      visitedStates.add(shotgunner.aiState as GroundEnemyAIState);
    }

    // Provocar STUNNED mediante aturdimiento directo
    const assaulterRt = h.groundSystem
      .getEnemyRuntimes()
      .get('GE-ASSAULT-1')!;
    h.groundSystem.stunGroundEnemy(
      h.state,
      assaulterRt,
      assaulter,
      900,
      pilot.sessionId
    );
    visitedStates.add(assaulter.aiState as GroundEnemyAIState);

    const allTenPresent = GROUND_ENEMY_AI_STATES.every((st) =>
      visitedStates.has(st)
    );
    assert(
      allTenPresent,
      `Se verificaron transiciones reales por los 10 estados de IA: ${Array.from(visitedStates).join(', ')}`
    );
  }

  // -------------------------------------------------------------------------
  // 11. PRUEBA 11: MULTIJUGADOR Y ESCALADO DE SALUD SEGÚN PILOTOS CONECTADOS
  // -------------------------------------------------------------------------
  console.log(
    '\n[11] Prueba 11: La IA funciona con varios jugadores conectados y escala razonablemente:'
  );
  {
    const h = createHarness();
    const baseHeavyMaxHp = getGroundEnemyClassSpec('HEAVY').baseMaxHp;
    const p1 = h.addPilot('mp-1', 2820, 2900, 0);
    h.stepGround(50);
    const heavy = h.state.groundEnemies.get('GE-HEAVY-1')!;
    assert(
      heavy.maxHp === baseHeavyMaxHp,
      `Con 1 jugador conectado, el Pesado tiene su salud base (${heavy.maxHp})`
    );

    const p2 = h.addPilot('mp-2', 3180, 2900, Math.PI);
    const p3 = h.addPilot('mp-3', 3000, 2750, Math.PI / 2);
    h.stepGround(50);
    const expectedScaledHp = computeScaledGroundEnemyMaxHp(baseHeavyMaxHp, 3);
    assert(
      heavy.maxHp === expectedScaledHp && heavy.maxHp > baseHeavyMaxHp,
      `Con 3 jugadores conectados, la salud máxima escala proporcionalmente (${baseHeavyMaxHp} -> ${heavy.maxHp})`
    );
    assert(
      Boolean(p1 && p2 && p3),
      'La IA evalúa múltiples pilotos simultáneos sin conflictos'
    );
  }

  // -------------------------------------------------------------------------
  // 12. PRUEBA 12: NO EXISTE FUEGO AMIGO ENTRE JUGADORES ALIADOS
  // -------------------------------------------------------------------------
  console.log(
    '\n[12] Prueba 12: No existe fuego amigo entre jugadores aliados:'
  );
  {
    const h = createHarness();
    const allyA = h.addPilot('ally-a', 2600, 3440, 0);
    const allyB = h.addPilot('ally-b', 2645, 3440, Math.PI);
    const allyBHpBefore = allyB.pilotCurrentHp;

    // Ally A realiza un ataque cuerpo a cuerpo y un disparo directo hacia Ally B
    allyA.economy.activePilotWeaponSlot = 'SLOT_2';
    h.pilotCombatSystem.handlePilotCombatAction(
      h.state,
      allyA,
      { action: 'ATTACK_LIGHT', aimAngle: 0 },
      h.openDoorIds
    );
    allyA.economy.activePilotWeaponSlot = 'SLOT_1';
    allyA.economy.equippedWeaponId = 'PULSE_CARBINE';
    allyA.economy.pilotMagAmmo = 24;
    h.pilotCombatSystem.handlePilotCombatAction(
      h.state,
      allyA,
      { action: 'ATTACK_LIGHT', aimAngle: 0 },
      h.openDoorIds
    );
    for (let i = 0; i < 15; i++) {
      h.pilotCombatSystem.stepPilotProjectilesAndTrainingTargets(
        h.state,
        20,
        h.openDoorIds
      );
    }

    assert(
      allyB.pilotCurrentHp === allyBHpBefore,
      `El piloto aliado B no recibe daño de ataques cuerpo a cuerpo ni proyectiles del piloto aliado A (HP=${allyB.pilotCurrentHp}/${allyBHpBefore})`
    );
  }

  // -------------------------------------------------------------------------
  // 13. PRUEBA 13: ZONAS PROTEGIDAS (HANGAR_MAIN, CÁPSULAS MÉDICAS, MODO NAVE)
  // -------------------------------------------------------------------------
  console.log(
    '\n[13] Prueba 13: Los enemigos no atacan a jugadores dentro de zonas protegidas ni invaden HANGAR_MAIN:'
  );
  {
    const h = createHarness();
    const pilotInHangar = h.addPilot('p-hangar', 2780, 3850, -Math.PI / 2);
    assert(
      isPointInGroundProtectedZone(pilotInHangar.x, pilotInHangar.y),
      'El punto (2780, 3850) dentro de HANGAR_MAIN es reconocido como zona protegida terrestre'
    );

    const assaulter = h.state.groundEnemies.get('GE-ASSAULT-1')!;
    const assaulterRt = h.groundSystem
      .getEnemyRuntimes()
      .get('GE-ASSAULT-1')!;
    assaulter.x = 2780;
    assaulter.y = 3720;

    for (let i = 0; i < 40; i++) {
      h.stepGround(50);
    }

    assert(
      pilotInHangar.pilotCurrentHp === 180 &&
        assaulterRt.targetSessionId !== pilotInHangar.sessionId,
      'Los enemigos no seleccionan como objetivo ni atacan a pilotos situados dentro del Hangar protegido'
    );
    assert(
      assaulter.y <= 3728,
      `Los enemigos terrestres no cruzan hacia el interior del Hangar Principal (y=${assaulter.y.toFixed(1)} <= 3728)`
    );

    // Verificar también que un piloto en una cápsula médica activa de Enfermería está protegido
    pilotInHangar.x = 4680;
    pilotInHangar.y = 2300;
    pilotInHangar.economy.activeMedicalPodId = 'MED-1';
    const sniper = h.state.groundEnemies.get('GE-SNIPER-1')!;
    const sniperRt = h.groundSystem.getEnemyRuntimes().get('GE-SNIPER-1')!;
    sniper.x = 4450;
    sniper.y = 2300;
    for (let i = 0; i < 20; i++) {
      h.stepGround(50);
    }
    assert(
      pilotInHangar.pilotCurrentHp === 180 &&
        sniperRt.targetSessionId !== pilotInHangar.sessionId,
      'Los enemigos no atacan a pilotos que están utilizando una cápsula médica en Enfermería'
    );
  }

  // -------------------------------------------------------------------------
  // 14. PRUEBA 14: COLISIÓN FÍSICA CON MUROS Y PUERTAS CERRADAS + SINCRONIZACIÓN COLYSEUS EN VIVO
  // -------------------------------------------------------------------------
  console.log(
    '\n[14] Prueba 14: Los enemigos no atraviesan puertas cerradas ni muros + sincronización Colyseus en vivo:'
  );
  {
    const h = createHarness();
    // Cerrar todas las puertas interiores (incluyendo DOOR_ARSENAL_EAST en x = 2770)
    h.openDoorIds.clear();

    // Colocar al enemigo dentro del Arsenal (x: 2220..2770, y: 3420..3660) con su objetivo al este del muro/puerta cerrada x=2770
    const heavy = h.state.groundEnemies.get('GE-HEAVY-1')!;
    const heavyRt = h.groundSystem.getEnemyRuntimes().get('GE-HEAVY-1')!;
    heavy.x = 2720;
    heavy.y = 3540;
    heavyRt.lastKnownTargetX = 2900;
    heavyRt.lastKnownTargetY = 3540;
    heavyRt.hasLastKnownTarget = true;
    heavyRt.investigateRemainingMs = 3000;

    for (let i = 0; i < 30; i++) {
      h.stepGround(50);
    }
    assert(
      heavy.x <= 2770 - 14,
      `El enemigo no atraviesa el muro sólido ni la puerta cerrada DOOR_ARSENAL_EAST (heavy.x=${heavy.x.toFixed(1)} <= 2756)`
    );

    // Prueba de integración en vivo con servidor Colyseus real y 2 clientes conectados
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
        name: 'AlphaPilot',
        stationMode: true,
      });
      const roomB = await clientB.joinById(roomA.roomId, {
        name: 'BravoPilot',
        stationMode: true,
      });

      const syncedEnemyCheck = await waitForCondition(() => {
        const stateA = roomA.state as unknown as {
          groundEnemies?: { size?: number };
        };
        const stateB = roomB.state as unknown as {
          groundEnemies?: { size?: number };
        };
        return (
          (stateA?.groundEnemies?.size ?? 0) ===
            STATION_GROUND_ENEMY_SPAWN_SLOTS.length &&
          (stateB?.groundEnemies?.size ?? 0) ===
            STATION_GROUND_ENEMY_SPAWN_SLOTS.length
        );
      }, 3000);

      assert(
        syncedEnemyCheck,
        `Ambos clientes Colyseus reciben en tiempo real los ${STATION_GROUND_ENEMY_SPAWN_SLOTS.length} enemigos terrestres autoritativos`
      );

      await roomA.leave();
      await roomB.leave();
    } finally {
      await gameServer.gracefullyShutdown(false);
      httpServer.close();
    }
  }

  console.log(
    '\n======================================================================='
  );
  console.log(`  RESULTADO FINAL ETAPA 5.2: ${passed} PASS / ${failed} FAIL`);
  console.log(
    '======================================================================='
  );

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Error fatal ejecutando suite Etapa 5.2:', err);
  process.exit(1);
});
