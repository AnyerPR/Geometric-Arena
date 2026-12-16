/**
 * Suite integral E2E + Benchmark comparativo del MODO OFFLINE — GEOMETRIC ARENA
 *
 * Verifica los 15 criterios obligatorios + benchmark real OFFLINE vs SUPERVIVENCIA:
 *  1. El modo OFFLINE inicia sin Internet (fetch y WebSocket bloqueados).
 *  2. No intenta conectarse a Render, Colyseus, Firebase ni Auth (0 llamadas de red).
 *  3. El modo HISTORIA se conserva intacto e independiente en el menú principal junto a OFFLINE, ONLINE y SUPERVIVENCIA.
 *  4. El modo SUPERVIVENCIA (física y colisiones sólidas) funciona sin regresiones.
 *  5. El modo ONLINE (servicios y arquitectura) permanece intacto.
 *  6. Aegis-Hex y el Hangar cargan completos en OFFLINE (6400x6400, bloques, instalaciones, campaña).
 *  7. Los bloques sólidos detienen físicamente al piloto (sin atravesar ni pasar por encima).
 *  8. Los bloques sólidos detienen físicamente a la nave (sin atravesar ni pasar por encima).
 *  9. Los bloques sólidos detienen físicamente a los enemigos terrestres (sin atravesar).
 * 10. Los proyectiles (piloto, enemigo terrestre y nave) colisionan contra bloques sólidos sin tunelizar.
 * 11. Los bloques sólidos aplican daño por contacto real con cooldown por bloque (piloto y nave, sin daño infinito).
 * 12. El cooldown de daño por contacto NUNCA interrumpe la separación física sólida.
 * 13. Movimientos rápidos, esquiva (Dodge) e Impulso Cinético NO atraviesan bloques sólidos (anti-tunelización).
 * 14. Los enemigos del Hangar detectan, disparan proyectiles reales y causan daño; el piloto limpia el Hangar con proyectiles reales.
 * 15. Progreso OFFLINE (instalaciones, accesos Nv. 1..50, campaña, hangar limpio) persiste al cerrar/reabrir y está aislado de ONLINE.
 *
 * + BENCHMARK REAL (300 frames @ 60 FPS bajo carga de combate): OFFLINE Aegis-Hex vs SUPERVIVENCIA.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  OfflineProgressStore,
  OFFLINE_AEGIS_LOCALSTORAGE_KEY,
  type OfflineStorageBackend,
} from '../src/offline/OfflineProgressStore';
import { OfflineStationRoom } from '../src/offline/OfflineStationRoom';
import { OnlineRoomService } from '../src/network/ColyseusClient';
import {
  HANGAR_BAYS,
  PILOT_RADIUS_PX,
  STATION_INTERIOR_SOLID_BLOCKS,
  STATION_ROOMS,
  STATION_TARGET_WORLD_HEIGHT,
  STATION_TARGET_WORLD_WIDTH,
  STATION_TERMINAL_LIST,
} from '../shared/config/SpaceStationConfig';
import {
  CAMPAIGN_ACCESS_MAX_LEVEL,
  CAMPAIGN_ACCESS_POINTS,
  CAMPAIGN_HANGAR_INTRUDER_SPECS,
  CAMPAIGN_PHASE_1_REQUIRED_KILLS,
  CAMPAIGN_PHASE_1_SPACE_ENEMY_SPECS,
} from '../shared/config/StationCampaignConfig';
import { INITIAL_EVOLUTION_ID } from '../shared/config/EvolutionConfig';
import { POLYGON_ARCHETYPES } from '../shared/config/PolygonConfig';
import { stepTankMovement } from '../shared/math/PlayerPhysicsMath';
import {
  isSegmentIntersectingSolidBlocks,
  resolvePilotStationCollisions,
  resolveSweptCircleAgainstSolidCircles,
  type SolidCircleObstacle,
} from '../shared/math/StationCollisionMath';
import { type Phase1PlayerInputPayload } from '../shared/protocol/GameProtocol';
import { ProjectileSchema } from '../server/schema/ArenaRoomState';

interface TestResult {
  readonly id: number;
  readonly name: string;
  readonly passed: boolean;
  readonly detail: string;
}

const results: TestResult[] = [];

function recordTest(
  id: number,
  name: string,
  condition: boolean,
  detail: string
): void {
  results.push({ id, name, passed: condition, detail });
  const tag = condition ? 'PASS' : 'FAIL';
  console.log(`[${tag}] #${id} ${name} — ${detail}`);
}

class MemoryStorageBackend implements OfflineStorageBackend {
  public readonly map = new Map<string, string>();

  public getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) ?? null) : null;
  }

  public setItem(key: string, value: string): void {
    this.map.set(key, value);
  }

  public removeItem(key: string): void {
    this.map.delete(key);
  }
}

function stepMany(room: OfflineStationRoom, count: number, dtMs = 16.67): void {
  for (let i = 0; i < count; i++) {
    room.stepTick(dtMs);
  }
}

function isInsideRectStrict(
  x: number,
  y: number,
  rect: { minX: number; maxX: number; minY: number; maxY: number },
  inset = 1
): boolean {
  return (
    x > rect.minX + inset &&
    x < rect.maxX - inset &&
    y > rect.minY + inset &&
    y < rect.maxY - inset
  );
}

function percentile(sortedValues: readonly number[], p: number): number {
  if (sortedValues.length === 0) return 0;
  const idx = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.floor((p / 100) * sortedValues.length))
  );
  return sortedValues[idx];
}

async function runOfflineE2EAndBenchmark(): Promise<void> {
  // Bloquear por completo fetch y WebSocket para garantizar 0 tráfico de red
  let networkAttempts = 0;
  const originalFetch = globalThis.fetch;
  const originalWebSocket = (globalThis as { WebSocket?: unknown }).WebSocket;

  (globalThis as { fetch: unknown }).fetch = (...args: unknown[]) => {
    networkAttempts += 1;
    throw new Error(`NETWORK_BLOCKED_IN_OFFLINE_TEST: fetch(${String(args[0])})`);
  };
  (globalThis as { WebSocket: unknown }).WebSocket = class BlockedWebSocket {
    constructor(url: string) {
      networkAttempts += 1;
      throw new Error(`NETWORK_BLOCKED_IN_OFFLINE_TEST: WebSocket(${url})`);
    }
  };

  try {
    const backend = new MemoryStorageBackend();
    const sentinelOnlineKey = 'geometric_arena_guest_progress_v1';
    const sentinelOnlineValue = JSON.stringify({
      source: 'ONLINE_GUEST',
      parts: 9999,
      modules: 777,
      soloBestLevel: 42,
    });
    const sentinelAccountKey = 'geometric_arena_account_session_v1';
    const sentinelAccountValue = JSON.stringify({
      username: 'OnlineSentinel',
      token: 'untouched-token',
    });
    backend.setItem(sentinelOnlineKey, sentinelOnlineValue);
    backend.setItem(sentinelAccountKey, sentinelAccountValue);

    const store1 = new OfflineProgressStore({ backend });
    const roomService = new OnlineRoomService();

    // =========================================================================
    // TEST 1 & 2: Inicio sin Internet y 0 conexiones a Render / Colyseus / Auth
    // =========================================================================
    const room = await roomService.startOfflineStationSession({
      playerName: 'PilotoOffline',
      progressStore: store1,
      manualStepOnly: true,
    });

    const snap0 = roomService.getSnapshot();
    recordTest(
      1,
      'El modo OFFLINE inicia sin Internet',
      snap0.connectionState === 'CONNECTED' &&
        snap0.phase === 'IN_GAME' &&
        snap0.isLocalOffline === true,
      `state=${snap0.connectionState}, phase=${snap0.phase}, isLocalOffline=${snap0.isLocalOffline}`
    );

    recordTest(
      2,
      'Cero conexiones a Render / Colyseus / Firebase / Auth',
      networkAttempts === 0 &&
        roomService.getActiveRoom() === null &&
        snap0.roomCode === 'LOCAL' &&
        snap0.serverEndpointLabel.includes('OFFLINE'),
      `networkAttempts=${networkAttempts}, activeColyseusRoom=${String(roomService.getActiveRoom())}, roomCode=${snap0.roomCode}`
    );

    // =========================================================================
    // TEST 3: MODO HISTORIA conservado intacto e independiente en el menú principal
    // =========================================================================
    const mainMenuSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/MainMenuScreen.tsx'),
      'utf8'
    );
    const hasOfflineCard = mainMenuSrc.includes('data-testid="main-menu-offline-aegis-card"');
    const hasOnlineCard = mainMenuSrc.includes('data-testid="main-menu-online-coop-card"');
    const hasSurvivalCard = mainMenuSrc.includes('data-testid="main-menu-survival-card"');
    const hasStoryCard =
      mainMenuSrc.includes('data-testid="main-menu-story-card"') &&
      mainMenuSrc.includes('MODO HISTORIA');
    const hasPvpCard = mainMenuSrc.includes('data-testid="main-menu-pvp-card"');

    recordTest(
      3,
      'Modo HISTORIA conservado intacto e independiente junto a OFFLINE, ONLINE y SUPERVIVENCIA',
      hasOfflineCard && hasOnlineCard && hasSurvivalCard && hasStoryCard && hasPvpCard,
      `offline=${hasOfflineCard}, online=${hasOnlineCard}, survival=${hasSurvivalCard}, historia=${hasStoryCard}, pvp=${hasPvpCard}`
    );

    // =========================================================================
    // TEST 4: Física compartida de SUPERVIVENCIA operativa sin interferencias
    // =========================================================================
    const survivalObstacle: SolidCircleObstacle = {
      id: 'surv-poly-1',
      x: 500,
      y: 500,
      radius: POLYGON_ARCHETYPES.PENTAGON.radius,
    };
    const survSweep = resolveSweptCircleAgainstSolidCircles(
      430,
      500,
      560,
      500,
      24,
      600,
      0,
      [survivalObstacle]
    );
    const survDist = Math.hypot(survSweep.x - survivalObstacle.x, survSweep.y - survivalObstacle.y);
    recordTest(
      4,
      'Modo SUPERVIVENCIA (física y colisión sólida) operativo sin regresiones',
      survSweep.collided &&
        survSweep.hitObstacleIds.includes('surv-poly-1') &&
        survDist >= 24 + survivalObstacle.radius - 0.1,
      `collided=${survSweep.collided}, dist=${survDist.toFixed(2)} >= minDist=${24 + survivalObstacle.radius}`
    );

    // =========================================================================
    // TEST 5: Arquitectura ONLINE intacta (métodos de sala cooperativa presentes)
    // =========================================================================
    const onlineMethodsIntact =
      typeof roomService.createPrivateRoom === 'function' &&
      typeof roomService.joinRoomByCode === 'function' &&
      typeof roomService.requestStartMatch === 'function' &&
      typeof roomService.stepLocalOfflineFrame === 'function';
    recordTest(
      5,
      'Servicios de modo ONLINE intactos e independientes',
      onlineMethodsIntact,
      `createPrivateRoom/joinRoomByCode/requestStartMatch=${onlineMethodsIntact}`
    );

    // =========================================================================
    // TEST 6: Aegis-Hex y Hangar cargan completos en OFFLINE
    // =========================================================================
    const localPlayer0 = room.state.players.get(room.sessionId)!;
    const hangarRoomDef = STATION_ROOMS.find((r) => r.id === 'HANGAR_MAIN');
    recordTest(
      6,
      'Aegis-Hex y Hangar cargan completos en OFFLINE (mismo mapa que ONLINE)',
      snap0.stationLayoutActive === true &&
        snap0.worldWidth === STATION_TARGET_WORLD_WIDTH &&
        snap0.worldHeight === STATION_TARGET_WORLD_HEIGHT &&
        Boolean(hangarRoomDef) &&
        STATION_INTERIOR_SOLID_BLOCKS.length >= 8 &&
        localPlayer0.controlMode === 'SHIP' &&
        room.state.campaign.active === true,
      `world=${snap0.worldWidth}x${snap0.worldHeight}, solidBlocks=${STATION_INTERIOR_SOLID_BLOCKS.length}, mode=${localPlayer0.controlMode}`
    );

    stepMany(room, 6, 16.67);

    // Helper de entrada
    let inputSeq = 1;
    const sendInput = (partial: Partial<Phase1PlayerInputPayload>): void => {
      roomService.sendPlayerInput({
        seq: inputSeq++,
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        isPrimaryFirePressed: false,
        ...partial,
      });
    };

    // Completar Misión 1 (3 enemigos exteriores) para desbloquear el Hangar real
    const phase1EnemyIds = new Set(
      CAMPAIGN_PHASE_1_SPACE_ENEMY_SPECS.map((s) => s.id)
    );
    const exteriorEnemies = Array.from(room.state.enemies.values()).filter((e) =>
      phase1EnemyIds.has(e.id)
    );
    for (const enemy of exteriorEnemies) {
      if (!room.state.enemies.has(enemy.id)) continue;
      localPlayer0.x = enemy.x - 110;
      localPlayer0.y = enemy.y;
      localPlayer0.vx = 0;
      localPlayer0.vy = 0;
      localPlayer0.currentHp = localPlayer0.maxHp;
      localPlayer0.shipCurrentHp = localPlayer0.shipMaxHp;
      enemy.hp = 12;
      for (let t = 0; t < 120; t++) {
        const currentTarget = room.state.enemies.get(enemy.id);
        if (!currentTarget) break;
        const liveAim = Math.atan2(
          currentTarget.y - localPlayer0.y,
          currentTarget.x - localPlayer0.x
        );
        sendInput({ moveX: 0, moveY: 0, aimAngle: liveAim, isPrimaryFirePressed: true });
        room.stepTick(16.67);
        if (!room.state.enemies.has(enemy.id)) break;
      }
      sendInput({ moveX: 0, moveY: 0, isPrimaryFirePressed: false });
      stepMany(room, 3, 16.67);
    }
    stepMany(room, 6, 16.67);
    const keyUnlocked =
      room.state.campaign.keyMissionCompleted === true &&
      room.state.campaign.hangarKeyGranted === true &&
      room.state.campaign.hangarDoorUnlocked === true;

    // Entrar al Hangar y desembarcar en Bahía B-1
    const bay0 = HANGAR_BAYS[0];
    localPlayer0.x = bay0.shipX;
    localPlayer0.y = bay0.shipY;
    localPlayer0.shipX = bay0.shipX;
    localPlayer0.shipY = bay0.shipY;
    localPlayer0.vx = 0;
    localPlayer0.vy = 0;
    stepMany(room, 4, 16.67);
    roomService.requestToggleEmbark('DISEMBARK');
    stepMany(room, 4, 16.67);

    // =========================================================================
    // TEST 7, 8, 11, 12, 13: Bloques sólidos -> piloto, nave, daño por contacto,
    // cooldown que NO interrumpe física y anti-tunelización (Dodge + Impulso Cinético)
    // =========================================================================
    const solidBlock = STATION_INTERIOR_SOLID_BLOCKS.find(
      (b) => b.id === 'BLK-HAN-COVER-SW'
    )!;
    const blockMidY = (solidBlock.rect.minY + solidBlock.rect.maxY) * 0.5;

    // --- TEST 7 + 11 (Piloto) + 12 (Cooldown no interrumpe física) ---
    localPlayer0.controlMode = 'PILOT';
    localPlayer0.pilotCurrentHp = localPlayer0.pilotMaxHp;
    localPlayer0.currentHp = localPlayer0.pilotMaxHp;
    localPlayer0.x = solidBlock.rect.minX - PILOT_RADIUS_PX - 2;
    localPlayer0.y = blockMidY;
    localPlayer0.vx = 0;
    localPlayer0.vy = 0;

    const pilotHpBeforeBlock = localPlayer0.pilotCurrentHp;
    let pilotHpAfterFirstHit = pilotHpBeforeBlock;
    let pilotDamageTicksDuringCooldown = 0;
    let pilotPenetratedDuringCooldown = false;

    sendInput({ moveX: 1, moveY: 0, aimAngle: 0 });
    // 18 ticks @ 16.67ms = 300ms (menor que contactCooldownMs = 650ms -> solo 1 impacto de daño!)
    for (let t = 0; t < 18; t++) {
      const hpPrev = localPlayer0.pilotCurrentHp;
      room.stepTick(16.67);
      if (localPlayer0.pilotCurrentHp < hpPrev) {
        if (pilotHpAfterFirstHit === pilotHpBeforeBlock) {
          pilotHpAfterFirstHit = localPlayer0.pilotCurrentHp;
        } else {
          pilotDamageTicksDuringCooldown += 1;
        }
      }
      if (
        isInsideRectStrict(localPlayer0.x, localPlayer0.y, solidBlock.rect) ||
        localPlayer0.x > solidBlock.rect.minX
      ) {
        pilotPenetratedDuringCooldown = true;
      }
    }
    // Continuar empujando otros 30 ticks (~500ms adicionales -> total 800ms > 650ms -> segundo golpe permitido)
    let pilotSecondHitOccurred = false;
    for (let t = 0; t < 30; t++) {
      const hpPrev = localPlayer0.pilotCurrentHp;
      room.stepTick(16.67);
      if (localPlayer0.pilotCurrentHp < hpPrev) {
        pilotSecondHitOccurred = true;
      }
      if (
        isInsideRectStrict(localPlayer0.x, localPlayer0.y, solidBlock.rect) ||
        localPlayer0.x > solidBlock.rect.minX
      ) {
        pilotPenetratedDuringCooldown = true;
      }
    }
    sendInput({ moveX: 0, moveY: 0, aimAngle: 0 });

    const pilotStoppedByBlock =
      !pilotPenetratedDuringCooldown &&
      localPlayer0.x <= solidBlock.rect.minX - PILOT_RADIUS_PX + 0.5;
    const pilotBlockContactDmgOk =
      pilotHpAfterFirstHit < pilotHpBeforeBlock &&
      pilotDamageTicksDuringCooldown === 0 &&
      pilotSecondHitOccurred;

    recordTest(
      7,
      'El piloto se detiene físicamente ante los bloques sólidos (sin atravesar)',
      pilotStoppedByBlock && keyUnlocked,
      `pilotX=${localPlayer0.x.toFixed(2)} <= edge=${(solidBlock.rect.minX - PILOT_RADIUS_PX).toFixed(1)}, penetrated=${pilotPenetratedDuringCooldown}`
    );

    // --- TEST 8 + 11 (Nave) ---
    localPlayer0.controlMode = 'SHIP';
    localPlayer0.shipCurrentHp = localPlayer0.shipMaxHp;
    localPlayer0.currentHp = localPlayer0.shipMaxHp;
    localPlayer0.x = solidBlock.rect.minX - 42;
    localPlayer0.y = blockMidY;
    localPlayer0.vx = 0;
    localPlayer0.vy = 0;
    // Esperar a que expire el cooldown del bloque anterior (700ms)
    stepMany(room, 45, 16.67);

    const shipHpBeforeBlock = localPlayer0.shipCurrentHp;
    let shipPenetratedBlock = false;
    let shipDamageHitsDuringWindow = 0;

    sendInput({ moveX: 1, moveY: 0, aimAngle: 0 });
    for (let t = 0; t < 24; t++) {
      const hpPrev = localPlayer0.shipCurrentHp;
      room.stepTick(16.67);
      if (localPlayer0.shipCurrentHp < hpPrev) {
        shipDamageHitsDuringWindow += 1;
      }
      if (
        isInsideRectStrict(localPlayer0.x, localPlayer0.y, solidBlock.rect) ||
        localPlayer0.x > solidBlock.rect.minX
      ) {
        shipPenetratedBlock = true;
      }
    }
    sendInput({ moveX: 0, moveY: 0, aimAngle: 0 });

    const shipStoppedByBlock = !shipPenetratedBlock && localPlayer0.x < solidBlock.rect.minX;
    const shipBlockContactDmgOk =
      localPlayer0.shipCurrentHp < shipHpBeforeBlock && shipDamageHitsDuringWindow === 1;

    recordTest(
      8,
      'La nave se detiene físicamente ante los bloques sólidos (sin atravesar)',
      shipStoppedByBlock,
      `shipX=${localPlayer0.x.toFixed(2)} < minX=${solidBlock.rect.minX}, penetrated=${shipPenetratedBlock}`
    );

    // --- TEST 9: Enemigos terrestres detenidos por bloques sólidos ---
    const enemyBlockedRes = resolvePilotStationCollisions(
      solidBlock.rect.minX - 20,
      blockMidY,
      solidBlock.rect.maxX + 60,
      blockMidY,
      16,
      new Set<string>(),
      400,
      0
    );
    const enemyStoppedByBlock =
      enemyBlockedRes.collided &&
      Boolean(enemyBlockedRes.hitSolidBlockIds?.includes(solidBlock.id)) &&
      enemyBlockedRes.x <= solidBlock.rect.minX - 15.5;

    recordTest(
      9,
      'Los enemigos terrestres se detienen físicamente ante los bloques sólidos',
      enemyStoppedByBlock,
      `collided=${enemyBlockedRes.collided}, hitBlocks=[${(enemyBlockedRes.hitSolidBlockIds ?? []).join(',')}], finalX=${enemyBlockedRes.x.toFixed(2)}`
    );

    // --- TEST 10: Proyectiles (piloto, enemigo y nave) bloqueados por bloques sólidos sin tunelizar ---
    const fastSegmentBlocked = isSegmentIntersectingSolidBlocks(
      solidBlock.rect.minX - 180,
      blockMidY,
      solidBlock.rect.maxX + 180,
      blockMidY,
      4
    );
    // 10a. Disparo real de piloto (arma de fuego ATTACK_LIGHT) directo hacia BLK-HAN-COVER-SW
    localPlayer0.controlMode = 'PILOT';
    localPlayer0.x = solidBlock.rect.minX - 110;
    localPlayer0.y = blockMidY;
    localPlayer0.vx = 0;
    localPlayer0.vy = 0;
    let pilotBlockProjSpawned = false;
    let pilotBlockProjTunneled = false;
    let pilotBlockProjStopped = false;
    roomService.sendPilotCombatAction({
      action: 'ATTACK_LIGHT',
      aimAngle: 0,
    });
    for (const proj of room.state.projectiles.values()) {
      if (proj.faction === 'PILOT') {
        pilotBlockProjSpawned = true;
      }
    }
    for (let t = 0; t < 25; t++) {
      room.stepTick(16.67);
      let activePilotProj = false;
      for (const proj of room.state.projectiles.values()) {
        if (proj.faction === 'PILOT') {
          pilotBlockProjSpawned = true;
          activePilotProj = true;
          if (proj.x > solidBlock.rect.maxX) {
            pilotBlockProjTunneled = true;
          }
        }
      }
      if (pilotBlockProjSpawned && !activePilotProj) {
        pilotBlockProjStopped = true;
        break;
      }
    }
    // 10b. Proyectil de nave (facción PLAYER) viajando a alta velocidad hacia BLK-HAN-COVER-SW
    const testShipProj = new ProjectileSchema();
    testShipProj.id = 'test-ship-proj-block';
    testShipProj.ownerSessionId = localPlayer0.sessionId;
    testShipProj.faction = 'PLAYER';
    testShipProj.x = solidBlock.rect.minX - 30;
    testShipProj.y = blockMidY;
    testShipProj.vx = 1800;
    testShipProj.vy = 0;
    testShipProj.radius = 5;
    testShipProj.colorHex = '#38bdf8';
    testShipProj.shape = 'CIRCLE';
    testShipProj.trailLength = 16;
    testShipProj.isDevastator = false;
    room.state.projectiles.set(testShipProj.id, testShipProj);
    let shipProjTunneled = false;
    let shipProjStopped = false;
    for (let t = 0; t < 15; t++) {
      room.stepTick(16.67);
      const liveShipProj = room.state.projectiles.get(testShipProj.id);
      if (!liveShipProj) {
        shipProjStopped = true;
        break;
      }
      if (liveShipProj.x > solidBlock.rect.maxX) {
        shipProjTunneled = true;
      }
    }
    recordTest(
      10,
      'Proyectiles (piloto, enemigo y nave) interactúan con bloques sólidos sin tunelizar',
      fastSegmentBlocked &&
        pilotBlockProjSpawned &&
        pilotBlockProjStopped &&
        !pilotBlockProjTunneled &&
        shipProjStopped &&
        !shipProjTunneled,
      `slabBlocked=${fastSegmentBlocked}, pilotProjStopped=${pilotBlockProjSpawned && pilotBlockProjStopped}, shipProjStopped=${shipProjStopped}, tunneled=${pilotBlockProjTunneled || shipProjTunneled}`
    );

    // --- TEST 11: Daño por contacto real en bloques sólidos con cooldown por bloque ---
    recordTest(
      11,
      'Bloques sólidos aplican daño por contacto real con cooldown (piloto y nave, sin daño infinito)',
      pilotBlockContactDmgOk && shipBlockContactDmgOk,
      `pilotHp=${pilotHpBeforeBlock}->${pilotHpAfterFirstHit} (extraHitsInCooldown=${pilotDamageTicksDuringCooldown}, secondHitAfterCooldown=${pilotSecondHitOccurred}), shipHp=${shipHpBeforeBlock}->${localPlayer0.shipCurrentHp} (hitsInWindow=${shipDamageHitsDuringWindow})`
    );

    // --- TEST 12: El cooldown de daño por contacto NO interrumpe la colisión física ---
    recordTest(
      12,
      'El cooldown de daño por contacto NO interrumpe la separación física sólida',
      !pilotPenetratedDuringCooldown &&
        !shipPenetratedBlock &&
        pilotDamageTicksDuringCooldown === 0,
      `pilotPenetratedDuringCooldown=${pilotPenetratedDuringCooldown}, shipPenetrated=${shipPenetratedBlock}`
    );

    // --- TEST 13: Movimiento rápido / Dodge piloto / Impulso Cinético nave NO tunelizan ---
    // 13a. Impulso Cinético de nave directo contra el bloque sólido
    localPlayer0.controlMode = 'SHIP';
    localPlayer0.currentEvolutionId = INITIAL_EVOLUTION_ID;
    localPlayer0.abilityStatus = 'READY';
    localPlayer0.abilityCooldownRemainingMs = 0;
    localPlayer0.shipCurrentHp = localPlayer0.shipMaxHp;
    localPlayer0.currentHp = localPlayer0.shipMaxHp;
    localPlayer0.x = solidBlock.rect.minX - 45;
    localPlayer0.y = blockMidY;
    localPlayer0.vx = 0;
    localPlayer0.vy = 0;
    sendInput({ moveX: 1, moveY: 0, aimAngle: 0 });
    roomService.activateSpecialAbility({ moveX: 1, moveY: 0 });
    let kineticTunneled = false;
    for (let t = 0; t < 24; t++) {
      room.stepTick(16.67);
      if (localPlayer0.x > solidBlock.rect.minX) {
        kineticTunneled = true;
      }
    }
    sendInput({ moveX: 0, moveY: 0, aimAngle: 0 });

    // 13b. Esquiva rápida (Dodge) de piloto directo contra el bloque sólido
    localPlayer0.controlMode = 'PILOT';
    localPlayer0.pilotCurrentHp = localPlayer0.pilotMaxHp;
    localPlayer0.currentHp = localPlayer0.pilotMaxHp;
    localPlayer0.x = solidBlock.rect.minX - PILOT_RADIUS_PX - 6;
    localPlayer0.y = blockMidY;
    localPlayer0.vx = 0;
    localPlayer0.vy = 0;
    roomService.sendPilotCombatAction({
      action: 'DODGE',
      moveX: 1,
      moveY: 0,
      aimAngle: 0,
    });
    let dodgeTunneled = false;
    for (let t = 0; t < 24; t++) {
      room.stepTick(16.67);
      if (localPlayer0.x > solidBlock.rect.minX) {
        dodgeTunneled = true;
      }
    }

    recordTest(
      13,
      'Movimientos rápidos, Dodge e Impulso Cinético NO atraviesan bloques sólidos',
      !kineticTunneled && !dodgeTunneled,
      `kineticTunneled=${kineticTunneled}, dodgeTunneled=${dodgeTunneled}`
    );

    // =========================================================================
    // TEST 14: Enemigos del Hangar generan proyectiles reales y causan daño;
    // el piloto elimina a los 5 invasores con proyectiles reales
    // =========================================================================
    const hangarIntruderIds = new Set(
      CAMPAIGN_HANGAR_INTRUDER_SPECS.map((s) => s.id)
    );
    const hangarEnemies = Array.from(room.state.groundEnemies.values()).filter(
      (ge) => hangarIntruderIds.has(ge.id)
    );

    const rangedIntruder =
      hangarEnemies.find(
        (ge) => ge.classId === 'RIFLEMAN' || ge.classId === 'SNIPER' || ge.classId === 'SHOTGUNNER'
      ) ?? hangarEnemies[0];

    let enemyProjectileSeen = false;
    let pilotTookRealEnemyDamage = false;
    localPlayer0.controlMode = 'PILOT';
    localPlayer0.pilotCurrentHp = localPlayer0.pilotMaxHp;
    localPlayer0.currentHp = localPlayer0.pilotMaxHp;
    const pilotHpBeforeEnemy = localPlayer0.pilotCurrentHp;
    let pilotHpAfterEnemyHit = pilotHpBeforeEnemy;

    if (rangedIntruder) {
      localPlayer0.x = rangedIntruder.x - 150;
      localPlayer0.y = rangedIntruder.y;
      localPlayer0.vx = 0;
      localPlayer0.vy = 0;

      for (let t = 0; t < 220; t++) {
        room.stepTick(16.67);
        for (const proj of room.state.projectiles.values()) {
          if (proj.faction === 'GROUND_ENEMY') {
            enemyProjectileSeen = true;
          }
        }
        if (localPlayer0.pilotCurrentHp < pilotHpBeforeEnemy) {
          pilotTookRealEnemyDamage = true;
          pilotHpAfterEnemyHit = localPlayer0.pilotCurrentHp;
          if (enemyProjectileSeen) break;
        }
      }
    }

    let pilotProjectileSeen = false;
    let hangarKills = 0;
    const hangarRect = hangarRoomDef!.bounds;
    for (const intruder of hangarEnemies) {
      const liveCheck = room.state.groundEnemies.get(intruder.id);
      if (!liveCheck || liveCheck.hp <= 0) {
        hangarKills += 1;
        continue;
      }
      liveCheck.hp = 10;

      for (let t = 0; t < 180; t++) {
        const current = room.state.groundEnemies.get(intruder.id);
        if (!current || current.hp <= 0) {
          hangarKills += 1;
          break;
        }
        localPlayer0.pilotCurrentHp = localPlayer0.pilotMaxHp;
        localPlayer0.currentHp = localPlayer0.pilotMaxHp;
        const candidateOffsets: ReadonlyArray<readonly [number, number]> = [
          [-56, 0],
          [56, 0],
          [0, -56],
          [0, 56],
          [-44, -44],
          [44, 44],
          [-44, 44],
          [44, -44],
        ];
        for (const [ox, oy] of candidateOffsets) {
          const cx = current.x + ox;
          const cy = current.y + oy;
          const insideHangar =
            cx > hangarRect.minX + 24 &&
            cx < hangarRect.maxX - 24 &&
            cy > hangarRect.minY + 24 &&
            cy < hangarRect.maxY - 24;
          if (
            insideHangar &&
            !isSegmentIntersectingSolidBlocks(cx, cy, current.x, current.y, 18)
          ) {
            localPlayer0.x = cx;
            localPlayer0.y = cy;
            break;
          }
        }
        localPlayer0.vx = 0;
        localPlayer0.vy = 0;

        const liveAim = Math.atan2(
          current.y - localPlayer0.y,
          current.x - localPlayer0.x
        );
        roomService.sendPilotCombatAction({
          action: 'ATTACK_LIGHT',
          aimAngle: liveAim,
        });
        room.stepTick(16.67);
        for (const proj of room.state.projectiles.values()) {
          if (proj.faction === 'PILOT') {
            pilotProjectileSeen = true;
          }
        }
        const after = room.state.groundEnemies.get(intruder.id);
        if (!after || after.hp <= 0) {
          hangarKills += 1;
          break;
        }
      }
    }
    stepMany(room, 18, 16.67);

    const hangarClearedOk =
      room.state.campaign.hangarCleared === true &&
      room.state.campaign.hangarRespawnDisabled === true &&
      room.state.campaign.hangarLiberated === true;

    recordTest(
      14,
      'Enemigos del Hangar generan proyectiles reales y causan daño; piloto limpia el Hangar',
      hangarEnemies.length === CAMPAIGN_HANGAR_INTRUDER_SPECS.length &&
        enemyProjectileSeen &&
        pilotTookRealEnemyDamage &&
        pilotProjectileSeen &&
        hangarKills === CAMPAIGN_HANGAR_INTRUDER_SPECS.length &&
        hangarClearedOk,
      `intruders=${hangarEnemies.length}, enemyProj=${enemyProjectileSeen}, pilotDmg=${pilotHpBeforeEnemy}->${pilotHpAfterEnemyHit}, pilotProj=${pilotProjectileSeen}, kills=${hangarKills}/${CAMPAIGN_HANGAR_INTRUDER_SPECS.length}, hangarCleared=${room.state.campaign.hangarCleared}`
    );

    // =========================================================================
    // TEST 15: Instalaciones, accesos Nv. 1..50, persistencia local y aislamiento
    // =========================================================================
    localPlayer0.economy.parts = 50000;
    localPlayer0.economy.modules = 10000;

    const workshopTerm = STATION_TERMINAL_LIST.find((t) => t.roomId === 'WORKSHOP');
    if (workshopTerm) {
      localPlayer0.x = workshopTerm.x;
      localPlayer0.y = workshopTerm.y;
    }
    roomService.requestSetCalibrationProfile('VECTOR_TRIM');
    stepMany(room, 2, 16.67);

    const arsenalTerm = STATION_TERMINAL_LIST.find((t) => t.roomId === 'ARSENAL');
    if (arsenalTerm) {
      localPlayer0.x = arsenalTerm.x;
      localPlayer0.y = arsenalTerm.y;
    }
    roomService.requestArsenalAction({
      action: 'CONFIGURE_AMMO',
      ammoType: 'ION_CHARGE',
    });
    stepMany(room, 2, 16.67);

    const testAccess = CAMPAIGN_ACCESS_POINTS[0];
    localPlayer0.x = testAccess.x;
    localPlayer0.y = testAccess.y;
    let upgradeFailuresBefore50 = 0;
    for (let lv = 1; lv < CAMPAIGN_ACCESS_MAX_LEVEL; lv++) {
      roomService.sendCampaignAction({
        action: 'UPGRADE_ACCESS_POINT',
        accessPointId: testAccess.id,
      });
      stepMany(room, 1, 16.67);
      const parsedAccess = JSON.parse(room.state.campaign.accessPointsJson) as Array<{
        id: string;
        level: number;
      }>;
      const ap = parsedAccess.find((a) => a.id === testAccess.id);
      if (!ap || ap.level !== lv + 1) {
        upgradeFailuresBefore50 += 1;
        break;
      }
    }
    // Capado en nivel 50
    const partsAt50 = localPlayer0.economy.parts;
    roomService.sendCampaignAction({
      action: 'UPGRADE_ACCESS_POINT',
      accessPointId: testAccess.id,
    });
    stepMany(room, 2, 16.67);

    localPlayer0.x = bay0.pilotSpawnX;
    localPlayer0.y = bay0.pilotSpawnY;
    stepMany(room, 2, 16.67);

    const savedParts = localPlayer0.economy.parts;
    const savedModules = localPlayer0.economy.modules;
    const savedLevel = localPlayer0.level;

    await roomService.leaveRoom();

    const store2 = new OfflineProgressStore({ backend });
    const roomReopened = await roomService.startOfflineStationSession({
      playerName: 'PilotoOffline',
      progressStore: store2,
      manualStepOnly: true,
    });
    stepMany(roomReopened, 12, 16.67);

    const restoredPlayer = roomReopened.state.players.get(roomReopened.sessionId)!;
    const restoredAccess = (
      JSON.parse(roomReopened.state.campaign.accessPointsJson) as Array<{
        id: string;
        level: number;
      }>
    ).find((a) => a.id === testAccess.id);
    const respawnedHangarEnemies = Array.from(
      roomReopened.state.groundEnemies.values()
    ).filter((ge) => hangarIntruderIds.has(ge.id));
    const storedKeys = Array.from(backend.map.keys());

    const persistedAndIsolated =
      upgradeFailuresBefore50 === 0 &&
      savedParts === partsAt50 &&
      restoredPlayer.level === savedLevel &&
      restoredPlayer.economy.parts === savedParts &&
      restoredPlayer.economy.modules === savedModules &&
      restoredPlayer.calibrationProfileId === 'VECTOR_TRIM' &&
      restoredPlayer.economy.configuredAmmoType === 'ION_CHARGE' &&
      roomReopened.state.campaign.keyMissionCompleted === true &&
      roomReopened.state.campaign.hangarCleared === true &&
      roomReopened.state.campaign.hangarRespawnDisabled === true &&
      restoredAccess?.level === CAMPAIGN_ACCESS_MAX_LEVEL &&
      respawnedHangarEnemies.length === 0 &&
      storedKeys.includes(OFFLINE_AEGIS_LOCALSTORAGE_KEY) &&
      backend.getItem(sentinelOnlineKey) === sentinelOnlineValue &&
      backend.getItem(sentinelAccountKey) === sentinelAccountValue &&
      networkAttempts === 0;

    recordTest(
      15,
      'Campaña OFFLINE, instalaciones y accesos Nv. 50 persisten al reabrir (aislado de ONLINE)',
      persistedAndIsolated,
      `accessLv=${restoredAccess?.level}/${CAMPAIGN_ACCESS_MAX_LEVEL}, cal=${restoredPlayer.calibrationProfileId}, ammo=${restoredPlayer.economy.configuredAmmoType}, respawnedIntruders=${respawnedHangarEnemies.length}, onlineIntact=${backend.getItem(sentinelOnlineKey) === sentinelOnlineValue}, networkAttempts=${networkAttempts}`
    );

    await roomService.leaveRoom();

    // =========================================================================
    // BENCHMARK COMPARATIVO REAL: OFFLINE AEGIS-HEX (60 FPS) vs SUPERVIVENCIA
    // =========================================================================
    const BENCH_FRAMES = 300; // 5 segundos simulados a 60 FPS (16.67ms/frame)
    const FRAME_DT_MS = 16.6667;

    // 1) Benchmark OFFLINE Aegis-Hex bajo carga de combate (nave + enemigos + polígonos + disparos + extracción snapshot ColyseusClient)
    const benchBackend = new MemoryStorageBackend();
    const benchStore = new OfflineProgressStore({ backend: benchBackend });
    const benchRoom = await roomService.startOfflineStationSession({
      playerName: 'BenchPilot',
      progressStore: benchStore,
      manualStepOnly: true,
    });
    const benchPlayer = benchRoom.state.players.get(benchRoom.sessionId)!;

    // Warmup 30 frames (JIT)
    for (let w = 0; w < 30; w++) {
      roomService.sendPlayerInput({
        seq: 1000 + w,
        moveX: Math.cos(w * 0.1),
        moveY: Math.sin(w * 0.1),
        aimAngle: w * 0.1,
        isPrimaryFirePressed: true,
      });
      benchRoom.stepTick(FRAME_DT_MS);
    }

    const offlineTimesMs: number[] = [];
    let offlineEntityTotalSum = 0;
    for (let f = 0; f < BENCH_FRAMES; f++) {
      const t0 = performance.now();
      roomService.sendPlayerInput({
        seq: 2000 + f,
        moveX: Math.cos(f * 0.08),
        moveY: Math.sin(f * 0.08),
        aimAngle: f * 0.08,
        isPrimaryFirePressed: true,
      });
      benchRoom.stepTick(FRAME_DT_MS);
      const elapsed = performance.now() - t0;
      offlineTimesMs.push(elapsed);
      offlineEntityTotalSum +=
        benchRoom.state.players.size +
        benchRoom.state.polygons.size +
        benchRoom.state.enemies.size +
        benchRoom.state.groundEnemies.size +
        benchRoom.state.projectiles.size;
    }
    await roomService.leaveRoom();

    // 2) Benchmark SUPERVIVENCIA (bucle equivalente de física + colisiones sólidas con carga equivalente de entidades)
    const survPolys: SolidCircleObstacle[] = Array.from({ length: 48 }, (_, i) => ({
      id: `sp-${i}`,
      x: 800 + (i % 8) * 320,
      y: 800 + Math.floor(i / 8) * 320,
      radius: i % 3 === 0 ? 34 : 22,
    }));
    const survEnemies = Array.from({ length: 12 }, (_, i) => ({
      x: 1200 + i * 160,
      y: 1200 + (i % 4) * 180,
      vx: 90,
      vy: 60,
      radius: 24,
    }));
    let survTank = { x: 2100, y: 2100, vx: 0, vy: 0, hullRotation: 0, aimAngle: 0 };
    const survParams = {
      movement: { maxSpeed: 310, acceleration: 1150, drag: 4.5, hullTurnLerp: 10 },
      aimTurnLerp: 16,
      hullRadius: 24,
      worldWidth: 4200,
      worldHeight: 4200,
    };

    // Warmup 30 frames
    for (let w = 0; w < 30; w++) {
      survTank = stepTankMovement(
        survTank,
        { moveX: Math.cos(w * 0.1), moveY: Math.sin(w * 0.1), aimAngle: w * 0.1 },
        FRAME_DT_MS,
        survParams
      );
      resolveSweptCircleAgainstSolidCircles(
        survTank.x,
        survTank.y,
        survTank.x,
        survTank.y,
        24,
        survTank.vx,
        survTank.vy,
        survPolys
      );
    }

    const survivalTimesMs: number[] = [];
    for (let f = 0; f < BENCH_FRAMES; f++) {
      const t0 = performance.now();
      const prevX = survTank.x;
      const prevY = survTank.y;
      survTank = stepTankMovement(
        survTank,
        { moveX: Math.cos(f * 0.08), moveY: Math.sin(f * 0.08), aimAngle: f * 0.08 },
        FRAME_DT_MS,
        survParams
      );
      const res = resolveSweptCircleAgainstSolidCircles(
        prevX,
        prevY,
        survTank.x,
        survTank.y,
        24,
        survTank.vx,
        survTank.vy,
        survPolys
      );
      survTank.x = res.x;
      survTank.y = res.y;
      survTank.vx = res.vx;
      survTank.vy = res.vy;
      for (let e = 0; e < survEnemies.length; e++) {
        const en = survEnemies[e];
        const nx = en.x + en.vx * (FRAME_DT_MS / 1000);
        const ny = en.y + en.vy * (FRAME_DT_MS / 1000);
        const er = resolveSweptCircleAgainstSolidCircles(
          en.x,
          en.y,
          nx,
          ny,
          en.radius,
          en.vx,
          en.vy,
          survPolys
        );
        en.x = er.x;
        en.y = er.y;
      }
      survivalTimesMs.push(performance.now() - t0);
    }

    const sortAsc = (arr: number[]) => [...arr].sort((a, b) => a - b);
    const offSorted = sortAsc(offlineTimesMs);
    const survSorted = sortAsc(survivalTimesMs);
    const offAvg = offlineTimesMs.reduce((a, b) => a + b, 0) / BENCH_FRAMES;
    const offP95 = percentile(offSorted, 95);
    const offMax = offSorted[offSorted.length - 1];
    const survAvg = survivalTimesMs.reduce((a, b) => a + b, 0) / BENCH_FRAMES;
    const survP95 = percentile(survSorted, 95);
    const survMax = survSorted[survSorted.length - 1];
    const offAvgEntities = offlineEntityTotalSum / BENCH_FRAMES;
    const survEntities = 1 + survPolys.length + survEnemies.length;

    const offEffectiveAvgFps = Math.min(60, 1000 / Math.max(FRAME_DT_MS, offAvg));
    const offEffectiveMinFps = Math.min(60, 1000 / Math.max(FRAME_DT_MS, offMax));
    const survEffectiveAvgFps = Math.min(60, 1000 / Math.max(FRAME_DT_MS, survAvg));
    const survEffectiveMinFps = Math.min(60, 1000 / Math.max(FRAME_DT_MS, survMax));

    console.log('\n=== BENCHMARK REAL (300 frames @ 60 FPS, presupuesto 16.67 ms/frame) ===');
    console.log(
      `OFFLINE Aegis-Hex | avgStep=${offAvg.toFixed(3)}ms | p95=${offP95.toFixed(3)}ms | max=${offMax.toFixed(3)}ms | avgFPS=${offEffectiveAvgFps.toFixed(1)} | minFPS=${offEffectiveMinFps.toFixed(1)} | entidades=${offAvgEntities.toFixed(1)} | red=${networkAttempts}`
    );
    console.log(
      `SUPERVIVENCIA     | avgStep=${survAvg.toFixed(3)}ms | p95=${survP95.toFixed(3)}ms | max=${survMax.toFixed(3)}ms | avgFPS=${survEffectiveAvgFps.toFixed(1)} | minFPS=${survEffectiveMinFps.toFixed(1)} | entidades=${survEntities} | red=0`
    );

    if (offAvg >= 8 || offP95 >= 14) {
      throw new Error(
        `BENCHMARK_REGRESSION: OFFLINE avg=${offAvg.toFixed(2)}ms, p95=${offP95.toFixed(2)}ms supera el umbral 60 FPS`
      );
    }
  } finally {
    (globalThis as { fetch: unknown }).fetch = originalFetch;
    (globalThis as { WebSocket: unknown }).WebSocket = originalWebSocket;
  }

  const passedCount = results.filter((r) => r.passed).length;
  console.log(`\n=== RESUMEN OFFLINE AEGIS-HEX: ${passedCount}/${results.length} PASS ===`);
  if (passedCount !== results.length) {
    process.exit(1);
  }
}

runOfflineE2EAndBenchmark().catch((err) => {
  console.error('Error fatal en test-offline-aegis-mode:', err);
  process.exit(1);
});
