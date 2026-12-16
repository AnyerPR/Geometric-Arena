/**
 * Suite de integración REAL de física de bloques sólidos en TODOS los modos — GEOMETRIC ARENA
 *
 * Valida con los bucles reales de simulación (sin mocks ni aproximaciones):
 *   MODO 1: SUPERVIVENCIA (motor compartido SolidBlockPhysics + HealthSystem real)
 *   MODO 2: OFFLINE (OfflineStationRoom.stepTick real a 60 Hz)
 *   MODO 3: ONLINE Aegis-Hex (bucle real ArenaRoom: ServerPlayerSimulation + ServerWorldSimulation + ServerPlayerProgression, stationLayoutActive = true)
 *   MODO 4: ONLINE Clásico / PVP (bucle real con stationLayoutActive = false + paridad de predicción cliente)
 *
 * Pruebas obligatorias en cada modalidad:
 *   - Jugador / Piloto contra bloque
 *   - Nave contra bloque (cuadrado, triángulo, pentágono)
 *   - Enemigo contra bloque
 *   - Proyectiles del jugador y enemigos contra bloque (sin tunelización; proyectil enemigo no da XP)
 *   - Movimientos rápidos / Impulso Cinético real / Dodge real contra bloque (anti-tunelización)
 *   - Daño por contacto real + cooldown por bloque (sin daño infinito por frame)
 *   - La separación física sólida NUNCA se interrumpe durante el cooldown de daño
 *   - Colisión post-deriva cuando un bloque en movimiento choca contra una entidad quieta
 */

import {
  checkProjectileAgainstSpaceBlocks,
  resolveEntityAgainstSpaceBlocks,
  SPACE_BLOCK_PHYSICS_CONSTANTS,
  type SpaceBlockObstacle,
} from '../shared/math/SolidBlockPhysics';
import {
  isPointInsideStationHull,
  resolvePilotStationCollisions,
  resolveShipStationCollisions,
} from '../shared/math/StationCollisionMath';
import { distanceBetween } from '../shared/math/GeometryMath';
import {
  PILOT_RADIUS_PX,
  STATION_CENTER_X,
  STATION_CENTER_Y,
  STATION_INTERIOR_SOLID_BLOCKS,
  STATION_TARGET_WORLD_HEIGHT,
  STATION_TARGET_WORLD_WIDTH,
} from '../shared/config/SpaceStationConfig';
import { POLYGON_ARCHETYPES } from '../shared/config/PolygonConfig';
import { ENEMY_ARCHETYPES } from '../shared/config/EnemyConfig';
import { EVOLUTION_DEFINITIONS } from '../shared/config/EvolutionConfig';
import { getCampaignExteriorShipSpawn } from '../shared/config/StationCampaignConfig';
import { HealthSystem } from '../src/game/systems/HealthSystem';
import {
  OfflineProgressStore,
  type OfflineStorageBackend,
} from '../src/offline/OfflineProgressStore';
import { OfflineStationRoom } from '../src/offline/OfflineStationRoom';
import {
  ArenaRoomState,
  PlayerSchema,
  setInitialProtectionRemainingMs,
} from '../server/schema/ArenaRoomState';
import { ServerPlayerProgression } from '../server/entities/ServerPlayerProgression';
import { ServerPlayerSimulation } from '../server/entities/ServerPlayerSimulation';
import { ServerWorldSimulation } from '../server/entities/ServerWorldSimulation';
import {
  PHASE1_MESSAGE_TYPES,
  type Phase1PlayerInputPayload,
} from '../shared/protocol/GameProtocol';

interface ModeSummary {
  passed: number;
  failed: number;
}

const modeStats: Record<string, ModeSummary> = {
  SUPERVIVENCIA: { passed: 0, failed: 0 },
  OFFLINE: { passed: 0, failed: 0 },
  ONLINE_AEGIS: { passed: 0, failed: 0 },
  ONLINE_CLASSIC_PVP: { passed: 0, failed: 0 },
};

const failures: string[] = [];

function check(
  mode: keyof typeof modeStats,
  condition: boolean,
  title: string,
  detail: string
): void {
  if (condition) {
    modeStats[mode].passed += 1;
    console.log(`  [PASS][${mode}] ${title} — ${detail}`);
  } else {
    modeStats[mode].failed += 1;
    const msg = `[${mode}] ${title} — ${detail}`;
    failures.push(msg);
    console.error(`  [FAIL]${msg}`);
  }
}

class MemoryStorageBackend implements OfflineStorageBackend {
  private readonly map = new Map<string, string>();
  public getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  public setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  public removeItem(key: string): void {
    this.map.delete(key);
  }
}

// =============================================================================
// MODO 1: SUPERVIVENCIA (referencia física compartida + HealthSystem real)
// =============================================================================
function testSurvivalMode(): void {
  console.log('\n=== MODO 1: SUPERVIVENCIA ===');
  const health = new HealthSystem(200);
  const shipRadius = 26;
  const squareSpec = POLYGON_ARCHETYPES.SQUARE;
  const block: { id: string; x: number; y: number; radius: number } = {
    id: 'surv-sq-1',
    x: 600,
    y: 400,
    radius: squareSpec.radius,
  };

  // 1.1 Nave colisiona contra cuadrado (separación + empuje al bloque + daño por contacto + cooldown)
  let px = 520;
  let py = 400;
  let vx = 340;
  let vy = 0;
  let damageEvents = 0;
  let minDistObserved = Infinity;
  const startBlockX = block.x;

  let nowMs = 1000;
  for (let frame = 0; frame < 35; frame++) {
    nowMs += 16.67;
    const nextX = px + vx * 0.01667;
    const nextY = py + vy * 0.01667;
    const res = resolveEntityAgainstSpaceBlocks(
      px,
      py,
      nextX,
      nextY,
      shipRadius,
      vx,
      vy,
      [block],
      SPACE_BLOCK_PHYSICS_CONSTANTS.PLAYER_TO_BLOCK_OBSTACLE_SHARE,
      SPACE_BLOCK_PHYSICS_CONSTANTS.BLOCK_CONTACT_KNOCKBACK_IMPULSE
    );
    px = res.x;
    py = res.y;
    vx = Math.max(res.vx, 340);
    vy = res.vy;

    for (const imp of res.impacts) {
      block.x += imp.blockDeltaX;
      block.y += imp.blockDeltaY;
      const dmgRes = health.tryApplyContactDamage(
        imp.blockId,
        squareSpec.displayName,
        squareSpec.contactDamage,
        squareSpec.contactCooldownMs,
        nowMs,
        false
      );
      if (dmgRes.applied) {
        damageEvents += 1;
      }
    }

    const dist = distanceBetween(px, py, block.x, block.y);
    if (dist < minDistObserved) minDistObserved = dist;
  }
  const blockMovedX = block.x - startBlockX;
  const requiredMinDist = shipRadius + block.radius - 0.1;
  check(
    'SUPERVIVENCIA',
    minDistObserved >= requiredMinDist && blockMovedX > 1,
    'Nave contra bloque espacial (separación sólida + empuje)',
    `minDist=${minDistObserved.toFixed(2)} >= ${requiredMinDist.toFixed(2)}, blockPushX=+${blockMovedX.toFixed(2)}px`
  );
  check(
    'SUPERVIVENCIA',
    damageEvents === 1 && health.getCurrentHp() === 200 - squareSpec.contactDamage,
    'Daño por contacto + cooldown evita daño infinito por frame',
    `hits=${damageEvents} en 35 frames (~583ms), hp=${health.getCurrentHp()}/200`
  );

  // Avanzar más allá del cooldown (650ms) y verificar 2º impacto + separación intacta
  nowMs += 800;
  const hitAfterCd = resolveEntityAgainstSpaceBlocks(
    px,
    py,
    px + 25,
    py,
    shipRadius,
    340,
    0,
    [block],
    SPACE_BLOCK_PHYSICS_CONSTANTS.PLAYER_TO_BLOCK_OBSTACLE_SHARE,
    SPACE_BLOCK_PHYSICS_CONSTANTS.BLOCK_CONTACT_KNOCKBACK_IMPULSE
  );
  const secondDmg =
    hitAfterCd.impacts.length > 0
      ? health.tryApplyContactDamage(
          block.id,
          squareSpec.displayName,
          squareSpec.contactDamage,
          squareSpec.contactCooldownMs,
          nowMs,
          false
        )
      : { applied: false };
  check(
    'SUPERVIVENCIA',
    secondDmg.applied &&
      distanceBetween(
        hitAfterCd.x,
        hitAfterCd.y,
        block.x + (hitAfterCd.impacts[0]?.blockDeltaX ?? 0),
        block.y
      ) >= requiredMinDist,
    'Segundo golpe tras expirar cooldown + separación mantenida',
    `secondApplied=${secondDmg.applied}, hp=${health.getCurrentHp()}/200`
  );

  // 1.2 Movimiento ultrarrápido (anti-tunelización 1800 px/s)
  const fastBlock: SpaceBlockObstacle = {
    id: 'surv-tri-fast',
    x: 1000,
    y: 400,
    radius: POLYGON_ARCHETYPES.TRIANGLE.radius,
  };
  const fastRes = resolveEntityAgainstSpaceBlocks(
    900,
    400,
    1200,
    400,
    shipRadius,
    1800,
    0,
    [fastBlock],
    SPACE_BLOCK_PHYSICS_CONSTANTS.PLAYER_TO_BLOCK_OBSTACLE_SHARE,
    SPACE_BLOCK_PHYSICS_CONSTANTS.BLOCK_CONTACT_KNOCKBACK_IMPULSE
  );
  check(
    'SUPERVIVENCIA',
    fastRes.collided && fastRes.x < fastBlock.x && fastRes.impacts.length === 1,
    'Movimiento ultrarrápido NO tuneliza a través del bloque',
    `xFinal=${fastRes.x.toFixed(1)} < blockX=${fastBlock.x}, impacts=${fastRes.impacts.length}`
  );

  // 1.3 Enemigo contra bloque + proyectil rápido contra bloque
  const enemyRes = resolveEntityAgainstSpaceBlocks(
    940,
    400,
    995,
    400,
    20,
    260,
    0,
    [fastBlock],
    SPACE_BLOCK_PHYSICS_CONSTANTS.ENEMY_TO_BLOCK_OBSTACLE_SHARE,
    SPACE_BLOCK_PHYSICS_CONSTANTS.BLOCK_CONTACT_KNOCKBACK_IMPULSE
  );
  const enemyDist = distanceBetween(
    enemyRes.x,
    enemyRes.y,
    fastBlock.x + (enemyRes.impacts[0]?.blockDeltaX ?? 0),
    fastBlock.y
  );
  check(
    'SUPERVIVENCIA',
    enemyRes.collided && enemyDist >= 20 + fastBlock.radius - 0.1,
    'Enemigo separado sólidamente contra bloque espacial',
    `enemyDist=${enemyDist.toFixed(2)} >= ${(20 + fastBlock.radius).toFixed(2)}`
  );

  const projHit = checkProjectileAgainstSpaceBlocks(
    920,
    400,
    1180,
    400,
    6,
    [fastBlock]
  );
  check(
    'SUPERVIVENCIA',
    projHit !== null && projHit.blockId === fastBlock.id && projHit.hitX < fastBlock.x,
    'Proyectil rápido detectado por barrido continuo contra bloque sin tunelización',
    `hit=${projHit?.blockId}, hitX=${projHit?.hitX.toFixed(1)}, t=${projHit?.t.toFixed(3)}`
  );
}

// =============================================================================
// MODO 2: OFFLINE (OfflineStationRoom.stepTick real a 60 Hz)
// =============================================================================
async function testOfflineMode(): Promise<void> {
  console.log('\n=== MODO 2: OFFLINE (OfflineStationRoom real) ===');
  const backend = new MemoryStorageBackend();
  const store = new OfflineProgressStore({ backend });
  const room = new OfflineStationRoom({
    playerName: 'TesterOffline',
    progressStore: store,
    manualStepOnly: true,
  });
  await room.start();

  const state = room.state;
  const player = room.getLocalPlayer()!;
  setInitialProtectionRemainingMs(state, player.sessionId, 0);

  // Despejar entidades aleatorias para escenario determinista en espacio exterior
  state.enemies.clear();
  state.polygons.clear();
  state.projectiles.clear();

  const extX = 900;
  const extY = 900;
  player.controlMode = 'SHIP';
  player.isShipDocked = false;
  player.x = extX;
  player.y = extY;
  player.shipX = extX;
  player.shipY = extY;
  player.vx = 0;
  player.vy = 0;
  player.shipCurrentHp = 200;
  player.shipMaxHp = 200;
  player.currentHp = 200;
  player.maxHp = 200;

  const shipRadius =
    EVOLUTION_DEFINITIONS.find((e) => e.id === player.currentEvolutionId)?.hull
      .radius ?? 26;
  const pentSpec = POLYGON_ARCHETYPES.PENTAGON;

  // 2.1 Bloque Pentágono real (con polygonMotion) delante de la nave
  const pentagon = room.worldSimulation.spawnPolygonForSimulation(
    state,
    'PENTAGON',
    extX + shipRadius + pentSpec.radius + 32,
    extY,
    { id: 'off-pent-1', vx: 0, vy: 0 }
  );

  const initialHp = player.shipCurrentHp;
  const initialBlockX = pentagon.x;
  let seq = 1;
  let minSeparation = Infinity;
  let hpDrops = 0;
  let lastHp = initialHp;

  const makeInput = (
    overrides?: Partial<Phase1PlayerInputPayload>
  ): Phase1PlayerInputPayload => ({
    seq: seq++,
    moveX: 1,
    moveY: 0,
    aimAngle: 0,
    isPrimaryFirePressed: false,
    isSecondaryFirePressed: false,
    isDodgeJustPressed: false,
    isKickJustPressed: false,
    isHeavyAttackJustPressed: false,
    ...overrides,
  });

  // Avanzar 30 frames (~500ms < 650ms cooldown): separación sólida + empuje + 1 único daño
  for (let i = 0; i < 30; i++) {
    room.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, makeInput());
    room.stepTick(16.67);
    const d = distanceBetween(player.x, player.y, pentagon.x, pentagon.y);
    if (d < minSeparation) minSeparation = d;
    if (player.shipCurrentHp < lastHp) {
      hpDrops += 1;
      lastHp = player.shipCurrentHp;
    }
  }

  const requiredMin = shipRadius + pentSpec.radius - 0.15;
  check(
    'OFFLINE',
    minSeparation >= requiredMin && pentagon.x > initialBlockX + 2,
    'Nave contra bloque espacial (Pentágono): separación física sólida y empuje',
    `minDist=${minSeparation.toFixed(2)} >= ${requiredMin.toFixed(2)}, blockMovedX=+${(pentagon.x - initialBlockX).toFixed(2)}px`
  );
  check(
    'OFFLINE',
    hpDrops === 1 && player.shipCurrentHp === initialHp - pentSpec.contactDamage,
    'Daño por contacto real en nave + cooldown por bloque (sin daño infinito)',
    `hpDrops=${hpDrops}, hp=${player.shipCurrentHp}/${initialHp} (esperado ${initialHp - pentSpec.contactDamage})`
  );

  // 2.2 Seguir presionando 45 frames (~750ms): separación intacta durante cooldown y 2º daño tras expirar
  let minSepDuringCooldown = Infinity;
  for (let i = 0; i < 45; i++) {
    room.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, makeInput());
    room.stepTick(16.67);
    const d = distanceBetween(player.x, player.y, pentagon.x, pentagon.y);
    if (d < minSepDuringCooldown) minSepDuringCooldown = d;
    if (player.shipCurrentHp < lastHp) {
      hpDrops += 1;
      lastHp = player.shipCurrentHp;
    }
  }
  check(
    'OFFLINE',
    minSepDuringCooldown >= requiredMin && hpDrops >= 2,
    'Separación sólida intacta durante cooldown y segundo daño al expirar',
    `minSepCooldown=${minSepDuringCooldown.toFixed(2)} >= ${requiredMin.toFixed(2)}, totalHits=${hpDrops}, hp=${player.shipCurrentHp}`
  );

  // 2.3 Impulso Cinético REAL (ACTIVATE_ABILITY) contra Cuadrado pequeño (19px) — anti-tunelización
  state.polygons.clear();
  player.x = 1200;
  player.y = 900;
  player.shipX = 1200;
  player.shipY = 900;
  player.vx = 0;
  player.vy = 0;
  player.abilityCooldownRemainingMs = 0;
  player.abilityActiveRemainingMs = 0;
  player.abilityStatus = 'READY';
  player.shipCurrentHp = 200;
  player.currentHp = 200;
  const sqSpec = POLYGON_ARCHETYPES.SQUARE;
  const sqBlock = room.worldSimulation.spawnPolygonForSimulation(
    state,
    'SQUARE',
    1300,
    900,
    { id: 'off-sq-kinetic', vx: 0, vy: 0 }
  );

  room.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, makeInput({ moveX: 1, moveY: 0 }));
  room.send(PHASE1_MESSAGE_TYPES.ACTIVATE_ABILITY, { moveX: 1, moveY: 0 });
  let crossedBlockCenter = false;
  let minKineticDist = Infinity;
  let peakBurstActivated = false;
  for (let i = 0; i < 20; i++) {
    if (player.abilityActiveRemainingMs > 0) peakBurstActivated = true;
    room.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, makeInput({ moveX: 1, moveY: 0 }));
    room.stepTick(16.67);
    if (player.x > sqBlock.x) crossedBlockCenter = true;
    const d = distanceBetween(player.x, player.y, sqBlock.x, sqBlock.y);
    if (d < minKineticDist) minKineticDist = d;
  }
  check(
    'OFFLINE',
    peakBurstActivated &&
      !crossedBlockCenter &&
      minKineticDist >= shipRadius + sqSpec.radius - 0.2 &&
      sqBlock.x > 1301,
    'Impulso Cinético real a alta velocidad NO atraviesa bloque espacial',
    `burstActive=${peakBurstActivated}, crossed=${crossedBlockCenter}, minDist=${minKineticDist.toFixed(2)}, blockX=${sqBlock.x.toFixed(1)}`
  );

  // 2.4 Enemigo espacial real (spawnEnemyForSimulation) contra bloque espacial
  state.polygons.clear();
  state.enemies.clear();
  const triSpec = POLYGON_ARCHETYPES.TRIANGLE;
  const triBlock = room.worldSimulation.spawnPolygonForSimulation(
    state,
    'TRIANGLE',
    1500,
    1200,
    { id: 'off-tri-enemy', vx: 0, vy: 0 }
  );
  const spaceEnemy = room.worldSimulation.spawnEnemyForSimulation(
    state,
    'SENTINEL_SCOUT',
    1435,
    1200,
    0
  );
  const scoutRadius = ENEMY_ARCHETYPES.SENTINEL_SCOUT.radius;
  player.x = 1780;
  player.y = 1200;
  player.shipX = 1780;
  player.shipY = 1200;

  let minEnemyBlockDist = Infinity;
  for (let i = 0; i < 40; i++) {
    room.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, makeInput({ moveX: 0, moveY: 0 }));
    room.stepTick(16.67);
    const d = distanceBetween(spaceEnemy.x, spaceEnemy.y, triBlock.x, triBlock.y);
    if (d < minEnemyBlockDist) minEnemyBlockDist = d;
  }
  check(
    'OFFLINE',
    minEnemyBlockDist >= scoutRadius + triSpec.radius - 0.25,
    'Enemigo espacial NO atraviesa bloque espacial en IA real',
    `minEnemyDist=${minEnemyBlockDist.toFixed(2)} >= ${(scoutRadius + triSpec.radius).toFixed(2)}`
  );

  // 2.5 Proyectil REAL de jugador + proyectil REAL enemigo contra bloque espacial (enemigo no da XP)
  state.polygons.clear();
  state.enemies.clear();
  state.projectiles.clear();
  const targetBlock = room.worldSimulation.spawnPolygonForSimulation(
    state,
    'SQUARE',
    1600,
    1500,
    { id: 'off-proj-block', vx: 0, vy: 0, hp: 50 }
  );
  // 2.5a Proyectil de jugador disparado por el arma real hacia el bloque
  player.x = 1500;
  player.y = 1500;
  player.shipX = 1500;
  player.shipY = 1500;
  player.aimAngle = 0;
  player.weaponHeatTemp = 0;
  player.weaponHeatOverheated = false;
  room.send(
    PHASE1_MESSAGE_TYPES.PLAYER_INPUT,
    makeInput({ moveX: 0, moveY: 0, aimAngle: 0, isPrimaryFirePressed: true })
  );
  room.stepTick(16.67);
  const hpBeforePlayerShot = targetBlock.hp;
  for (let i = 0; i < 12; i++) {
    room.send(
      PHASE1_MESSAGE_TYPES.PLAYER_INPUT,
      makeInput({ moveX: 0, moveY: 0, aimAngle: 0, isPrimaryFirePressed: false })
    );
    room.stepTick(16.67);
  }
  const playerShotDamagedBlock =
    !state.polygons.has(targetBlock.id) || targetBlock.hp < hpBeforePlayerShot;

  // 2.5b Proyectil ENEMIGO real remata un bloque de 8 HP -> bloque se destruye y jugador gana 0 XP
  const enemyTargetBlock = room.worldSimulation.spawnPolygonForSimulation(
    state,
    'SQUARE',
    1700,
    1500,
    { id: 'off-eproj-block', vx: 0, vy: 0, hp: 8 }
  );
  const xpBeforeEnemyShot = player.totalXpAccumulated;
  const eProjId = room.progression.spawnEnemyProjectile(
    state,
    'off-scout-shooter',
    ENEMY_ARCHETYPES.SENTINEL_SCOUT,
    1780,
    1500,
    Math.PI // dispara hacia la izquierda directamente al bloque en x=1700
  );
  for (let i = 0; i < 16; i++) {
    room.send(
      PHASE1_MESSAGE_TYPES.PLAYER_INPUT,
      makeInput({ moveX: 0, moveY: 0, isPrimaryFirePressed: false })
    );
    room.stepTick(16.67);
  }
  const enemyProjConsumed = eProjId !== null && !state.projectiles.has(eProjId);
  const blockDestroyedByEnemy = !state.polygons.has(enemyTargetBlock.id);
  check(
    'OFFLINE',
    playerShotDamagedBlock &&
      enemyProjConsumed &&
      blockDestroyedByEnemy &&
      player.totalXpAccumulated === xpBeforeEnemyShot,
    'Proyectil de jugador y proyectil enemigo colisionan contra bloque (enemigo otorga 0 XP)',
    `pHit=${playerShotDamagedBlock}, eHit=${enemyProjConsumed}, eKilledBlock=${blockDestroyedByEnemy}, xpDelta=${player.totalXpAccumulated - xpBeforeEnemyShot}`
  );

  // 2.6 Colisión post-deriva: bloque en movimiento golpea a una nave completamente quieta
  state.polygons.clear();
  state.projectiles.clear();
  player.x = 1000;
  player.y = 1400;
  player.shipX = 1000;
  player.shipY = 1400;
  player.vx = 0;
  player.vy = 0;
  player.shipCurrentHp = 200;
  player.currentHp = 200;
  const driftingPoly = room.worldSimulation.spawnPolygonForSimulation(
    state,
    'SQUARE',
    1000 + shipRadius + sqSpec.radius + 8,
    1400,
    { id: 'off-drift-poly', vx: -220, vy: 0 }
  );

  let minDriftDist = Infinity;
  for (let i = 0; i < 20; i++) {
    room.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, makeInput({ moveX: 0, moveY: 0 }));
    room.stepTick(16.67);
    const d = distanceBetween(player.x, player.y, driftingPoly.x, driftingPoly.y);
    if (d < minDriftDist) minDriftDist = d;
  }
  check(
    'OFFLINE',
    minDriftDist >= shipRadius + sqSpec.radius - 0.2 &&
      player.shipCurrentHp < 200,
    'Bloque en deriva contra nave estacionaria: separación post-deriva y daño por contacto',
    `minDriftDist=${minDriftDist.toFixed(2)}, hp=${player.shipCurrentHp}/200`
  );

  // 2.7 Bloque sólido interior del Hangar contra piloto y esquiva (Dodge)
  const hangarBlock = STATION_INTERIOR_SOLID_BLOCKS.find(
    (b) => b.id === 'BLK-HAN-COVER-SW'
  )!;
  const hbRect = hangarBlock.rect;
  player.controlMode = 'PILOT';
  player.x = hbRect.minX - PILOT_RADIUS_PX - 12;
  player.y = (hbRect.minY + hbRect.maxY) / 2;
  player.vx = 0;
  player.vy = 0;
  player.pilotCurrentHp = 120;
  player.pilotMaxHp = 120;
  player.currentHp = 120;
  player.economy.pilotStamina = 100;
  player.economy.pilotDodgeCooldownRemainingMs = 0;
  player.economy.pilotDodgeRemainingMs = 0;

  let pilotEnteredRect = false;
  room.send(
    PHASE1_MESSAGE_TYPES.PLAYER_INPUT,
    makeInput({ moveX: 1, moveY: 0, isDodgeJustPressed: true })
  );
  for (let i = 0; i < 18; i++) {
    room.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, makeInput({ moveX: 1, moveY: 0 }));
    room.stepTick(16.67);
    if (
      player.x + PILOT_RADIUS_PX > hbRect.minX + 0.5 &&
      player.x - PILOT_RADIUS_PX < hbRect.maxX - 0.5 &&
      player.y + PILOT_RADIUS_PX > hbRect.minY + 0.5 &&
      player.y - PILOT_RADIUS_PX < hbRect.maxY - 0.5
    ) {
      pilotEnteredRect = true;
    }
  }
  check(
    'OFFLINE',
    !pilotEnteredRect && player.x <= hbRect.minX - PILOT_RADIUS_PX + 0.25,
    'Piloto + Dodge contra bloque sólido interior del Hangar sin atravesar',
    `entered=${pilotEnteredRect}, pilotX=${player.x.toFixed(2)} <= ${(hbRect.minX - PILOT_RADIUS_PX).toFixed(2)}`
  );

  await room.leave(true);
}

// =============================================================================
// MODO 3 y MODO 4: ONLINE Aegis-Hex (stationLayoutActive=true) y ONLINE Clásico / PVP (stationLayoutActive=false)
// =============================================================================
function testOnlineRoomSimulation(
  mode: 'ONLINE_AEGIS' | 'ONLINE_CLASSIC_PVP',
  stationLayoutActive: boolean
): void {
  console.log(
    `\n=== ${mode === 'ONLINE_AEGIS' ? 'MODO 3: ONLINE Aegis-Hex' : 'MODO 4: ONLINE Clásico / PVP'} (stationLayoutActive=${stationLayoutActive}) ===`
  );

  const state = new ArenaRoomState();
  state.phase = 'IN_GAME';
  state.stationLayoutActive = stationLayoutActive;
  state.worldWidth = stationLayoutActive ? STATION_TARGET_WORLD_WIDTH : 4200;
  state.worldHeight = stationLayoutActive ? STATION_TARGET_WORLD_HEIGHT : 4200;
  state.safeZoneCenterX = stationLayoutActive ? STATION_CENTER_X : 2100;
  state.safeZoneCenterY = stationLayoutActive ? STATION_CENTER_Y : 2100;

  const worldSim = new ServerWorldSimulation();
  worldSim.markInitializedForCustomWorld();
  const playerSim = new ServerPlayerSimulation();
  const progression = new ServerPlayerProgression({
    onCombatEvent: () => {},
    onActionFeedback: () => {},
  });
  progression.attachWorldSimulation(worldSim);

  const player = new PlayerSchema();
  player.sessionId = `sess-${mode}`;
  player.name = `Tester_${mode}`;
  player.connected = true;
  player.isHost = true;
  player.controlMode = 'SHIP';
  player.isShipDocked = false;
  const sp = stationLayoutActive
    ? getCampaignExteriorShipSpawn(0)
    : { x: 1000, y: 1000, initialAngle: 0 };
  player.x = sp.x;
  player.y = sp.y;
  player.shipX = sp.x;
  player.shipY = sp.y;
  player.hullRotation = 0;
  player.aimAngle = 0;
  player.currentHp = 200;
  player.maxHp = 200;
  player.shipCurrentHp = 200;
  player.shipMaxHp = 200;
  player.pilotCurrentHp = 120;
  player.pilotMaxHp = 120;
  state.players.set(player.sessionId, player);
  progression.registerPlayer(player);
  playerSim.registerPlayer(player.sessionId, 0);
  setInitialProtectionRemainingMs(state, player.sessionId, 0);

  const shipRadius =
    EVOLUTION_DEFINITIONS.find((e) => e.id === player.currentEvolutionId)?.hull
      .radius ?? 26;

  // Ejecuta EXACTAMENTE la misma secuencia de tick que ArenaRoom.stepSimulation
  const stepArenaTick = (
    input: Phase1PlayerInputPayload,
    dtMs = 16.67
  ): void => {
    playerSim.recordInput(player.sessionId, input);
    const solidPolygonObstacles =
      state.polygons.size > 0 &&
      (!state.stationLayoutActive || !isPointInsideStationHull(player.x, player.y))
        ? worldSim.buildSolidPolygonObstacles(state)
        : undefined;

    const activeKinetic = progression.getActiveKineticImpulse(player.sessionId);
    const simResult = playerSim.stepPlayer(player, dtMs, {
      worldWidth: state.worldWidth,
      worldHeight: state.worldHeight,
      stationLayoutActive: state.stationLayoutActive,
      openDoorIds: new Set<string>(),
      solidPolygons: solidPolygonObstacles,
      kineticBurst: activeKinetic
        ? {
            dirX: activeKinetic.dirX,
            dirY: activeKinetic.dirY,
            speedPxPerSec: activeKinetic.speedPxPerSec,
          }
        : null,
    });

    if (simResult.hitSpaceBlockImpacts.length > 0) {
      worldSim.applyPlayerSpaceBlockImpacts(
        state,
        player,
        simResult.hitSpaceBlockImpacts,
        progression
      );
    }

    if (player.controlMode === 'PILOT') {
      progression.pilotCombatSystem.stepPilotCombatTick(
        state,
        player,
        input,
        dtMs,
        new Set<string>()
      );
    }

    progression.stepPlayerProgression(
      state,
      player,
      dtMs,
      Boolean(input.isPrimaryFirePressed)
    );
    worldSim.stepWorld(state, dtMs);
    worldSim.resolvePostDriftSolidBlockContacts(state, progression);
    worldSim.stepEnemiesAI(state, progression, dtMs);
    worldSim.stepProjectilesAndCombat(state, progression, dtMs);
  };

  let seq = 1;
  const makeInput = (
    overrides?: Partial<Phase1PlayerInputPayload>
  ): Phase1PlayerInputPayload => ({
    seq: seq++,
    moveX: 1,
    moveY: 0,
    aimAngle: 0,
    isPrimaryFirePressed: false,
    isSecondaryFirePressed: false,
    isDodgeJustPressed: false,
    isKickJustPressed: false,
    isHeavyAttackJustPressed: false,
    ...overrides,
  });

  // 1. Nave contra bloque espacial + daño por contacto + cooldown + separación durante cooldown
  player.x = 800;
  player.y = 800;
  player.shipX = 800;
  player.shipY = 800;
  player.vx = 0;
  player.vy = 0;
  player.shipCurrentHp = 200;
  player.currentHp = 200;

  const triSpec = POLYGON_ARCHETYPES.TRIANGLE;
  const block = worldSim.spawnPolygonForSimulation(
    state,
    'TRIANGLE',
    800 + shipRadius + triSpec.radius + 32,
    800,
    { id: `${mode}-block-tri`, vx: 0, vy: 0 }
  );

  const startBlockX = block.x;
  let minDist = Infinity;
  let dmgCount = 0;
  let lastHp = player.shipCurrentHp;

  for (let i = 0; i < 30; i++) {
    stepArenaTick(makeInput({ moveX: 1, moveY: 0 }));
    const d = distanceBetween(player.x, player.y, block.x, block.y);
    if (d < minDist) minDist = d;
    if (player.shipCurrentHp < lastHp) {
      dmgCount += 1;
      lastHp = player.shipCurrentHp;
    }
  }
  const minAllowed = shipRadius + triSpec.radius - 0.15;
  check(
    mode,
    minDist >= minAllowed && block.x > startBlockX + 2,
    'Nave contra bloque espacial (Triángulo): separación física sólida y empuje',
    `minDist=${minDist.toFixed(2)} >= ${minAllowed.toFixed(2)}, pushX=+${(block.x - startBlockX).toFixed(2)}px`
  );
  check(
    mode,
    dmgCount === 1 && player.shipCurrentHp === 200 - triSpec.contactDamage,
    'Daño por contacto real + cooldown por bloque en servidor autoritativo',
    `dmgCount=${dmgCount}, hp=${player.shipCurrentHp}/200 (esperado ${200 - triSpec.contactDamage})`
  );

  // Continuar 45 frames (~750ms): separación sólida intacta durante cooldown y 2º daño tras expirar
  let minDistDuringCd = Infinity;
  for (let i = 0; i < 45; i++) {
    stepArenaTick(makeInput({ moveX: 1, moveY: 0 }));
    const d = distanceBetween(player.x, player.y, block.x, block.y);
    if (d < minDistDuringCd) minDistDuringCd = d;
    if (player.shipCurrentHp < lastHp) {
      dmgCount += 1;
      lastHp = player.shipCurrentHp;
    }
  }
  check(
    mode,
    minDistDuringCd >= minAllowed && dmgCount >= 2,
    'Separación sólida nunca se interrumpe durante cooldown + segundo daño al expirar',
    `minDistCd=${minDistDuringCd.toFixed(2)}, totalDmgEvents=${dmgCount}, hp=${player.shipCurrentHp}`
  );

  // 2. Impulso Cinético REAL contra Cuadrado (19px) — anti-tunelización
  state.polygons.clear();
  player.x = 1100;
  player.y = 800;
  player.shipX = 1100;
  player.shipY = 800;
  player.vx = 0;
  player.vy = 0;
  player.abilityCooldownRemainingMs = 0;
  player.abilityActiveRemainingMs = 0;
  player.abilityStatus = 'READY';
  const sqSpec = POLYGON_ARCHETYPES.SQUARE;
  const sq = worldSim.spawnPolygonForSimulation(state, 'SQUARE', 1200, 800, {
    id: `${mode}-sq-fast`,
    vx: 0,
    vy: 0,
  });

  progression.activateSpecialAbility(state, player, { moveX: 1, moveY: 0 });
  let tunneled = false;
  let minKineticDist = Infinity;
  let burstWasActive = false;
  for (let i = 0; i < 20; i++) {
    if (player.abilityActiveRemainingMs > 0) burstWasActive = true;
    stepArenaTick(makeInput({ moveX: 1, moveY: 0 }));
    if (player.x > sq.x) tunneled = true;
    const d = distanceBetween(player.x, player.y, sq.x, sq.y);
    if (d < minKineticDist) minKineticDist = d;
  }
  check(
    mode,
    burstWasActive &&
      !tunneled &&
      minKineticDist >= shipRadius + sqSpec.radius - 0.2 &&
      sq.x > 1201,
    'Impulso Cinético real contra bloque espacial NO tuneliza',
    `burst=${burstWasActive}, tunneled=${tunneled}, minDist=${minKineticDist.toFixed(2)}, blockX=${sq.x.toFixed(1)}`
  );

  // 3. Piloto a pie + Dodge contra bloque espacial en espacio abierto
  state.polygons.clear();
  player.controlMode = 'PILOT';
  player.x = 1000;
  player.y = 1200;
  player.vx = 0;
  player.vy = 0;
  player.pilotCurrentHp = 120;
  player.currentHp = 120;
  player.economy.pilotStamina = 100;
  player.economy.pilotDodgeCooldownRemainingMs = 0;
  player.economy.pilotDodgeRemainingMs = 0;
  const pilotBlock = worldSim.spawnPolygonForSimulation(
    state,
    'SQUARE',
    1070,
    1200,
    { id: `${mode}-pilot-sq`, vx: 0, vy: 0 }
  );

  stepArenaTick(makeInput({ moveX: 1, moveY: 0, isDodgeJustPressed: true }));
  let pilotMinDist = Infinity;
  let pilotCrossed = false;
  for (let i = 0; i < 20; i++) {
    stepArenaTick(makeInput({ moveX: 1, moveY: 0 }));
    if (player.x > pilotBlock.x) pilotCrossed = true;
    const d = distanceBetween(player.x, player.y, pilotBlock.x, pilotBlock.y);
    if (d < pilotMinDist) pilotMinDist = d;
  }
  check(
    mode,
    !pilotCrossed && pilotMinDist >= PILOT_RADIUS_PX + sqSpec.radius - 0.2,
    'Piloto a pie + Dodge contra bloque espacial sin atravesar',
    `crossed=${pilotCrossed}, minDist=${pilotMinDist.toFixed(2)} >= ${(PILOT_RADIUS_PX + sqSpec.radius).toFixed(2)}`
  );

  // 4. Enemigo espacial real contra bloque espacial
  player.controlMode = 'SHIP';
  state.polygons.clear();
  state.enemies.clear();
  const pentSpec = POLYGON_ARCHETYPES.PENTAGON;
  const enemyBlock = worldSim.spawnPolygonForSimulation(
    state,
    'PENTAGON',
    1400,
    1400,
    { id: `${mode}-enemy-pent`, vx: 0, vy: 0 }
  );
  const enemy = worldSim.spawnEnemyForSimulation(
    state,
    'SENTINEL_SCOUT',
    1320,
    1400,
    0
  );
  const scoutRadius = ENEMY_ARCHETYPES.SENTINEL_SCOUT.radius;
  player.x = 1680;
  player.y = 1400;
  player.shipX = 1680;
  player.shipY = 1400;

  let minEnemyDist = Infinity;
  for (let i = 0; i < 35; i++) {
    stepArenaTick(makeInput({ moveX: 0, moveY: 0 }));
    const d = distanceBetween(enemy.x, enemy.y, enemyBlock.x, enemyBlock.y);
    if (d < minEnemyDist) minEnemyDist = d;
  }
  check(
    mode,
    minEnemyDist >= scoutRadius + pentSpec.radius - 0.25,
    'Enemigo espacial colisiona sólidamente contra bloque',
    `minEnemyDist=${minEnemyDist.toFixed(2)} >= ${(scoutRadius + pentSpec.radius).toFixed(2)}`
  );

  // 5. Proyectiles REALES de jugador y enemigo contra bloque (sin tunelizar; enemigo sin XP)
  state.polygons.clear();
  state.enemies.clear();
  state.projectiles.clear();
  const pBlock = worldSim.spawnPolygonForSimulation(
    state,
    'SQUARE',
    1600,
    1600,
    { id: `${mode}-proj-block`, vx: 0, vy: 0, hp: 50 }
  );
  player.x = 1500;
  player.y = 1600;
  player.shipX = 1500;
  player.shipY = 1600;
  player.aimAngle = 0;
  player.weaponHeatTemp = 0;
  player.weaponHeatOverheated = false;
  stepArenaTick(makeInput({ moveX: 0, moveY: 0, aimAngle: 0, isPrimaryFirePressed: true }));
  for (let i = 0; i < 12; i++) {
    stepArenaTick(makeInput({ moveX: 0, moveY: 0, aimAngle: 0, isPrimaryFirePressed: false }));
  }
  const pShotHit = !state.polygons.has(pBlock.id) || pBlock.hp < 50;

  const eBlock = worldSim.spawnPolygonForSimulation(
    state,
    'SQUARE',
    1700,
    1600,
    { id: `${mode}-eproj-block`, vx: 0, vy: 0, hp: 8 }
  );
  const xpBefore = player.totalXpAccumulated;
  const eProjId = progression.spawnEnemyProjectile(
    state,
    `${mode}-scout`,
    ENEMY_ARCHETYPES.SENTINEL_SCOUT,
    1780,
    1600,
    Math.PI
  );
  for (let i = 0; i < 16; i++) {
    stepArenaTick(makeInput({ moveX: 0, moveY: 0, isPrimaryFirePressed: false }));
  }
  check(
    mode,
    pShotHit &&
      eProjId !== null &&
      !state.projectiles.has(eProjId) &&
      !state.polygons.has(eBlock.id) &&
      player.totalXpAccumulated === xpBefore,
    'Proyectil jugador y enemigo impactan bloque sin tunelizar (enemigo sin XP)',
    `pHit=${pShotHit}, eGone=${eProjId !== null && !state.projectiles.has(eProjId)}, eBlockDead=${!state.polygons.has(eBlock.id)}, xpDelta=${player.totalXpAccumulated - xpBefore}`
  );

  // 6. Paridad de predicción cliente (OnlineArenaScene.stepLocalPrediction usa obstacleShare=0)
  const predBlock: SpaceBlockObstacle = {
    id: `${mode}-pred-sq`,
    x: 2000,
    y: 2000,
    radius: sqSpec.radius,
  };
  const predRes = resolveEntityAgainstSpaceBlocks(
    1940,
    2000,
    2080,
    2000,
    shipRadius,
    800,
    0,
    [predBlock],
    0,
    0
  );
  const predDist = distanceBetween(predRes.x, predRes.y, predBlock.x, predBlock.y);
  check(
    mode,
    predRes.collided &&
      predRes.x < predBlock.x &&
      predDist >= shipRadius + predBlock.radius - 0.1,
    'Predicción cliente (OnlineArenaScene) coincide con barrera física sólida',
    `predX=${predRes.x.toFixed(2)} < ${predBlock.x}, dist=${predDist.toFixed(2)} >= ${(shipRadius + predBlock.radius).toFixed(2)}`
  );

  // 7. En ONLINE Aegis-Hex verificar también bloques sólidos interiores
  if (stationLayoutActive) {
    const cover = STATION_INTERIOR_SOLID_BLOCKS[0].rect;
    const shipCol = resolveShipStationCollisions(
      cover.minX - shipRadius - 10,
      (cover.minY + cover.maxY) / 2,
      cover.maxX + 40,
      (cover.minY + cover.maxY) / 2,
      shipRadius,
      600,
      0
    );
    const pilotCol = resolvePilotStationCollisions(
      cover.minX - PILOT_RADIUS_PX - 10,
      (cover.minY + cover.maxY) / 2,
      cover.maxX + 40,
      (cover.minY + cover.maxY) / 2,
      PILOT_RADIUS_PX,
      new Set<string>(),
      400,
      0
    );
    check(
      mode,
      shipCol.collided &&
        shipCol.x <= cover.minX - shipRadius + 0.1 &&
        pilotCol.collided &&
        pilotCol.x <= cover.minX - PILOT_RADIUS_PX + 0.1,
      'Bloques sólidos interiores de Aegis-Hex detienen nave y piloto sin atravesar',
      `shipX=${shipCol.x.toFixed(1)}, pilotX=${pilotCol.x.toFixed(1)}, blockMinX=${cover.minX}`
    );
  }
}

async function main(): Promise<void> {
  testSurvivalMode();
  await testOfflineMode();
  testOnlineRoomSimulation('ONLINE_AEGIS', true);
  testOnlineRoomSimulation('ONLINE_CLASSIC_PVP', false);

  console.log('\n================ RESUMEN POR MODALIDAD ================');
  let totalPassed = 0;
  let totalFailed = 0;
  for (const [mode, stat] of Object.entries(modeStats)) {
    totalPassed += stat.passed;
    totalFailed += stat.failed;
    console.log(`  ${mode}: ${stat.passed} PASS / ${stat.failed} FAIL`);
  }
  console.log(`  TOTAL: ${totalPassed} PASS / ${totalFailed} FAIL`);

  if (totalFailed > 0) {
    console.error('\nFALLOS DETECTADOS:');
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(
    '\nTODAS LAS PRUEBAS DE FÍSICA DE BLOQUES SÓLIDOS EN TODOS LOS MODOS PASARON.'
  );
}

void main();
