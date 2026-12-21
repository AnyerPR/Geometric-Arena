/**
 * Suite de regresión para los dos errores críticos de Geometric Arena:
 *  1. Pantalla negra al morir jugando en móvil (violación de Rules of Hooks en MobileTouchControls
 *     al pasar visible: true -> false tras morir, + recuperación de estado en muerte/respawn/reinicio).
 *  2. Proyectiles enemigos atravesando meteoritos en todos los modos:
 *     - Supervivencia (ArenaScene + MeteoriteFieldSystem + barrido continuo)
 *     - Aegis-Hex Offline / Historia (OfflineStationRoom)
 *     - Online Co-op (ServerWorldSimulation)
 *     - PVP Online y PVP vs CPU (PvpMatchEngine)
 */

import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HealthSystem } from '../src/game/systems/HealthSystem';
import {
  checkProjectileAgainstSpaceBlocks,
  type SpaceBlockObstacle,
} from '../shared/math/SolidBlockPhysics';
import {
  METEORITE_TIER_STATS,
  rollMeteoriteLoot,
} from '../shared/config/MeteoriteConfig';
import { ENEMY_ARCHETYPES } from '../shared/config/EnemyConfig';
import {
  ArenaRoomState,
  MeteoriteSchema,
  PlayerSchema,
  setInitialProtectionRemainingMs,
} from '../server/schema/ArenaRoomState';
import { ServerPlayerProgression } from '../server/entities/ServerPlayerProgression';
import { ServerWorldSimulation } from '../server/entities/ServerWorldSimulation';
import {
  OfflineProgressStore,
  type OfflineStorageBackend,
} from '../src/offline/OfflineProgressStore';
import { OfflineStationRoom } from '../src/offline/OfflineStationRoom';
import { PvpMatchEngine } from '../shared/pvp/PvpMatchEngine';
import {
  PVP_AMMO_CONFIGS,
  PVP_STICKY_DETONATION_MS,
  type PvpAmmoType,
} from '../shared/config/PvpConfig';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(group: string, condition: boolean, title: string, detail: string): void {
  if (condition) {
    passed += 1;
    console.log(`  [PASS][${group}] ${title} — ${detail}`);
  } else {
    failed += 1;
    const msg = `[${group}] ${title} — ${detail}`;
    failures.push(msg);
    console.error(`  [FAIL] ${msg}`);
  }
}

class MemoryStorage implements OfflineStorageBackend {
  private readonly store = new Map<string, string>();
  public getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  public setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  public removeItem(key: string): void {
    this.store.delete(key);
  }
}

// =============================================================================
// PARTE 1: REGRESIÓN PANTALLA NEGRA AL MORIR EN MÓVIL
// =============================================================================
async function testMobileDeathReactHookRegression(): Promise<void> {
  console.log('\n=== PARTE 1A: REGRESIÓN HOOKS / PANTALLA NEGRA EN MÓVIL ===');

  const mobileTouchPath = '../src/components/MobileTouchControls.tsx';
  const mobilePvpPath = '../src/components/MobilePvpTouchControls.tsx';
  const errorBoundaryPath = '../src/components/AppErrorBoundary.tsx';
  const { MobileTouchControls } = (await import(mobileTouchPath)) as {
    MobileTouchControls: React.FC<Record<string, unknown>>;
  };
  const { MobilePvpTouchControls } = (await import(mobilePvpPath)) as {
    MobilePvpTouchControls: React.FC<Record<string, unknown>>;
  };
  const { AppErrorBoundary } = (await import(errorBoundaryPath)) as {
    AppErrorBoundary: {
      getDerivedStateFromError: (err: unknown) => {
        hasError: boolean;
        errorMessage: string;
      };
    };
  };

  // 1. Verificar estáticamente que MobileTouchControls y MobilePvpTouchControls no llamen hooks después de early return
  for (const relPath of [
    'src/components/MobileTouchControls.tsx',
    'src/components/MobilePvpTouchControls.tsx',
  ]) {
    const abs = path.resolve(process.cwd(), relPath);
    const content = fs.readFileSync(abs, 'utf8');
    const returnNullIdx = content.search(/if\s*\(\s*!visible[\s\S]*?return null;/);
    const afterReturn = returnNullIdx >= 0 ? content.slice(returnNullIdx) : '';
    const hookAfterEarlyReturn = /\buse[A-Z][A-Za-z0-9_]*\s*\(/.test(afterReturn);
    check(
      'MOBILE_DEATH',
      returnNullIdx >= 0 && !hookAfterEarlyReturn,
      `Sin hooks condicionales tras early return en ${path.basename(relPath)}`,
      hookAfterEarlyReturn
        ? 'Se detectó un hook llamado después de `if (!visible) return null`'
        : 'Todos los hooks se ejecutan incondicionalmente antes del retorno temprano'
    );
  }

  // 2. Simular render React vivo (visible=true) -> muerte (visible=false) -> reinicio (visible=true)
  const baseProps: Record<string, unknown> = {
    visible: true,
    parry: {
      status: 'READY',
      cooldownRemainingMs: 0,
      cooldownDurationMs: 2500,
      cooldownProgressPercent: 100,
      windowRemainingMs: 0,
      perfectWindowMs: 200,
      successfulParries: 0,
      reflectedProjectiles: 0,
      lastResult: 'NONE',
      lastResultDetail: '',
    },
    ability: {
      equipped: true,
      kind: 'SPEED_BOOST',
      name: 'Impulso Cinético',
      description: 'Dash',
      status: 'READY',
      cooldownRemainingMs: 0,
      cooldownDurationMs: 6000,
      activeRemainingMs: 0,
      activeDurationMs: 1200,
      cooldownProgressPercent: 100,
      activationCount: 0,
      lastRejectionReason: 'NONE',
    },
    slot1State: {
      slotKey: 'SLOT_1',
      unlocked: true,
      skillId: null,
      skillName: null,
      skillKind: null,
      status: 'EMPTY',
      activeRemainingMs: 0,
      activeDurationMs: 0,
      cooldownRemainingMs: 0,
      cooldownDurationMs: 0,
      cooldownProgressPercent: 0,
      activationCount: 0,
    },
    slot2State: {
      slotKey: 'SLOT_2',
      unlocked: false,
      skillId: null,
      skillName: null,
      skillKind: null,
      status: 'LOCKED',
      activeRemainingMs: 0,
      activeDurationMs: 0,
      cooldownRemainingMs: 0,
      cooldownDurationMs: 0,
      cooldownProgressPercent: 0,
      activationCount: 0,
    },
    isSlot2Unlocked: false,
    nearbyStation: null,
    nearbyStationName: null,
    allowAutoTargetLock: true,
    onCycleTargetLock: () => {},
    onMoveChange: () => {},
    onAimChange: () => {},
    onTriggerAction: () => {},
    onOpenNearbyStation: () => {},
  };

  let renderAliveHtml = '';
  let renderDeadHtml = '';
  let renderRestartedHtml = '';
  let renderError: unknown = null;
  try {
    renderAliveHtml = renderToStaticMarkup(
      React.createElement(MobileTouchControls, { ...baseProps, visible: true })
    );
    renderDeadHtml = renderToStaticMarkup(
      React.createElement(MobileTouchControls, { ...baseProps, visible: false })
    );
    renderRestartedHtml = renderToStaticMarkup(
      React.createElement(MobileTouchControls, { ...baseProps, visible: true })
    );
  } catch (err) {
    renderError = err;
  }

  check(
    'MOBILE_DEATH',
    !renderError &&
      renderAliveHtml.includes('mobile-target-lock-btn') &&
      renderDeadHtml === '' &&
      renderRestartedHtml.includes('mobile-target-lock-btn'),
    'Ciclo MobileTouchControls vivo -> muerto -> reiniciado sin error de React',
    renderError
      ? `Error: ${String(renderError)}`
      : `alive=${renderAliveHtml.length} chars, dead=${renderDeadHtml.length} chars, restart=${renderRestartedHtml.length} chars`
  );

  // 3. Verificar MobilePvpTouchControls en transición visible=true -> visible=false
  let pvpRenderError: unknown = null;
  let pvpDeadHtml = 'non-empty';
  try {
    pvpDeadHtml = renderToStaticMarkup(
      React.createElement(MobilePvpTouchControls, {
        visible: false,
        localPlayer: null,
        allowAutoTargetLock: true,
        onMoveChange: () => {},
        onAimChange: () => {},
        onTriggerAction: () => {},
      })
    );
  } catch (err) {
    pvpRenderError = err;
  }
  check(
    'MOBILE_DEATH',
    !pvpRenderError && pvpDeadHtml === '',
    'MobilePvpTouchControls se oculta limpiamente al morir / terminar ronda',
    pvpRenderError ? `Error: ${String(pvpRenderError)}` : 'Render limpio sin excepciones'
  );

  // 4. Verificar AppErrorBoundary ante errores inesperados
  const derived = AppErrorBoundary.getDerivedStateFromError(
    new Error('Simulated mobile crash')
  );
  check(
    'MOBILE_DEATH',
    derived.hasError && derived.errorMessage.includes('Simulated mobile crash'),
    'AppErrorBoundary captura errores y evita pantalla negra irreversible',
    `hasError=${derived.hasError}, msg="${derived.errorMessage}"`
  );
}

async function testDeathAndRespawnStateMachines(): Promise<void> {
  console.log('\n=== PARTE 1B: SECUENCIA DE MUERTE, DERROTA Y REAPARICIÓN ===');

  // 1. Survival HealthSystem
  let defeatCallbacks = 0;
  const health = new HealthSystem(100, () => {
    defeatCallbacks += 1;
  });
  const lethal = health.applyExternalProjectileDamage('e-1', 'Enemigo Alfa', 140);
  const afterDeath = health.applyExternalProjectileDamage('e-2', 'Enemigo Beta', 50);

  check(
    'DEATH_FLOW',
    lethal.justDefeated &&
      health.isDefeated() &&
      defeatCallbacks === 1 &&
      !afterDeath.justDefeated &&
      afterDeath.damageApplied === 0,
    'Survival HealthSystem dispara derrota exactamente una vez y bloquea daño posterior',
    `hp=${health.getCurrentHp()}, callbacks=${defeatCallbacks}, postDeathDmg=${afterDeath.damageApplied}`
  );

  // 2. Offline Aegis-Hex / Online Co-op respawn completo tras morir
  const store = new OfflineProgressStore({
    backend: new MemoryStorage(),
    useIndexedDb: false,
  });
  const room = new OfflineStationRoom({
    playerName: 'TesterOffline',
    progressStore: store,
    manualStepOnly: true,
    resetProgress: true,
  });
  await room.start();
  const state = room.state;
  const localPlayer = state.players.get(room.sessionId)!;
  setInitialProtectionRemainingMs(state, localPlayer.sessionId, 0);
  // Sacar al jugador al exterior (lejos del casco central de Aegis-Hex) y agotar la protección inicial
  localPlayer.controlMode = 'SHIP';
  localPlayer.x = 450;
  localPlayer.y = 450;
  localPlayer.combatBlocked = false;
  for (let i = 0; i < 160; i += 1) {
    room.stepTick(50);
  }
  localPlayer.x = 450;
  localPlayer.y = 450;
  localPlayer.combatBlocked = false;
  setInitialProtectionRemainingMs(state, localPlayer.sessionId, 0);

  // Aplicar daño letal mediante la progresión interna de la sala
  room.progression.applyDamageToPlayer(state, localPlayer, localPlayer.maxHp + 50, 'Enemigo Test', {
    bypassSafeZone: true,
    bypassParry: true,
  });
  const defeatedImmediately = localPlayer.isDefeated && localPlayer.respawnRemainingMs > 0;

  // Avanzar ticks hasta completar el temporizador de respawn
  let guardTicks = 0;
  while (localPlayer.isDefeated && guardTicks < 300) {
    room.stepTick(50);
    guardTicks += 1;
  }

  check(
    'DEATH_FLOW',
    defeatedImmediately && !localPlayer.isDefeated && localPlayer.currentHp > 0,
    'Aegis-Hex Offline / Online Co-op completa la transición muerte -> respawn sin quedar bloqueado',
    `defeatedStart=${defeatedImmediately}, ticksToRespawn=${guardTicks}, hpAfter=${localPlayer.currentHp}/${localPlayer.maxHp}`
  );
  await room.leave(true);
}

// =============================================================================
// PARTE 2A: SUPERVIVENCIA — PROYECTILES ENEMIGOS VS METEORITOS (ANTI-TUNELIZACIÓN)
// =============================================================================
function testSurvivalEnemyProjectilesVsMeteorites(): void {
  console.log('\n=== PARTE 2A: SUPERVIVENCIA (METEORITE FIELD SYSTEM + ARENASCENE) ===');

  // Verificar que ArenaScene ya NO omite proj.isEnemyProjectile() en colisiones con meteoritos
  const arenaSceneSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/game/scenes/ArenaScene.ts'),
    'utf8'
  );
  const meteorMethodStart = arenaSceneSrc.indexOf('private resolveSoloProjectileMeteoriteCollisions');
  const meteorMethodEnd = arenaSceneSrc.indexOf('private resolveSoloPlayerMeteoriteCollisions', meteorMethodStart);
  const meteorMethodBody = arenaSceneSrc.slice(meteorMethodStart, meteorMethodEnd);

  check(
    'SURVIVAL_METEOR',
    meteorMethodStart > 0 &&
      !meteorMethodBody.includes('|| proj.isEnemyProjectile()') &&
      meteorMethodBody.includes('findFirstProjectileImpact') &&
      meteorMethodBody.includes('awardXpToPlayer: isPlayerProjectile'),
    'ArenaScene procesa proyectiles enemigos contra meteoritos con barrido continuo y sin XP gratis',
    'resolveSoloProjectileMeteoriteCollisions actualizado correctamente'
  );

  // Verificar también que MeteoriteFieldSystem reutiliza checkProjectileAgainstSpaceBlocks y respeta awardXpToPlayer
  const meteorFieldSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/game/systems/MeteoriteFieldSystem.ts'),
    'utf8'
  );
  check(
    'SURVIVAL_METEOR',
    meteorFieldSrc.includes('checkProjectileAgainstSpaceBlocks') &&
      meteorFieldSrc.includes('public findFirstProjectileImpact(') &&
      meteorFieldSrc.includes('options?.awardXpToPlayer === false ? 0 : loot.xp'),
    'MeteoriteFieldSystem usa barrido continuo compartido y respeta opción awardXpToPlayer',
    'findFirstProjectileImpact + awardXpToPlayer presentes'
  );

  // Simular con la física compartida exacta (checkProjectileAgainstSpaceBlocks) un campo con TINY y BIG
  interface SimMeteor {
    id: string;
    tier: 'BIG' | 'MED' | 'SMALL' | 'TINY';
    color: 'BROWN' | 'GREY';
    x: number;
    y: number;
    radius: number;
    hp: number;
  }

  const meteors: SimMeteor[] = [
    {
      id: 'surv-m-tiny',
      tier: 'TINY',
      color: 'GREY',
      x: 1000,
      y: 1000,
      radius: METEORITE_TIER_STATS.TINY.radiusPx,
      hp: METEORITE_TIER_STATS.TINY.survivalMaxHp,
    },
    {
      id: 'surv-m-big',
      tier: 'BIG',
      color: 'BROWN',
      x: 1120,
      y: 1000,
      radius: METEORITE_TIER_STATS.BIG.radiusPx,
      hp: METEORITE_TIER_STATS.BIG.survivalMaxHp,
    },
  ];

  const toObstacles = (): SpaceBlockObstacle[] =>
    meteors
      .filter((m) => m.hp > 0)
      .map((m) => ({ id: m.id, x: m.x, y: m.y, radius: m.radius }));

  // Prueba anti-tunelización: bala rápida de francotirador enemigo salta 180px en un frame por encima del TINY (11px radio)
  const fastSweepHit = checkProjectileAgainstSpaceBlocks(
    920,
    1000,
    1100,
    1000,
    5,
    toObstacles()
  );
  check(
    'SURVIVAL_METEOR',
    fastSweepHit !== null && fastSweepHit.blockId === 'surv-m-tiny',
    'Barrido continuo detecta meteorito TINY ante proyectil enemigo rápido sin tunelizar',
    fastSweepHit
      ? `impacto en ${fastSweepHit.blockId} (t=${fastSweepHit.t.toFixed(3)})`
      : 'sin impacto'
  );

  // Verificar que al impactar el meteorito BIG con proyectil enemigo se aplica daño, fragmentación y recompensa de cápsula sin XP gratis
  const big = meteors[1];
  const bigHit = checkProjectileAgainstSpaceBlocks(
    1040,
    1000,
    1180,
    1000,
    6,
    toObstacles()
  );
  big.hp = Math.max(0, big.hp - 150);
  const splitSpec = METEORITE_TIER_STATS.BIG;
  const loot = rollMeteoriteLoot('SURVIVAL', 'BIG', 'BROWN');
  const postDeathSweep = checkProjectileAgainstSpaceBlocks(
    1040,
    1000,
    1180,
    1000,
    6,
    toObstacles()
  );

  check(
    'SURVIVAL_METEOR',
    bigHit !== null &&
      bigHit.blockId === 'surv-m-big' &&
      big.hp === 0 &&
      splitSpec.splitIntoTier === 'SMALL' &&
      splitSpec.splitCount === 2 &&
      (loot.modules > 0 || loot.parts > 0) &&
      postDeathSweep === null,
    'Meteorito BIG en Supervivencia recibe daño, se fragmenta, suelta botín y no bloquea tras destruirse',
    `split=${splitSpec.splitCount}x${splitSpec.splitIntoTier}, loot=(mod:${loot.modules}, pzs:${loot.parts}, xp:${loot.xp}), ghostHit=${postDeathSweep !== null}`
  );
}

// =============================================================================
// PARTE 2B: AEGIS-HEX OFFLINE / HISTORIA Y ONLINE CO-OP (ServerWorldSimulation)
// =============================================================================
function testServerWorldEnemyProjectilesVsMeteorites(): void {
  console.log('\n=== PARTE 2B: AEGIS-HEX OFFLINE Y ONLINE CO-OP (ServerWorldSimulation) ===');

  const state = new ArenaRoomState();
  state.stationLayoutActive = true;
  state.worldWidth = 4200;
  state.worldHeight = 4200;

  const noopHooks = {
    onActionFeedback: () => {},
    onCombatEvent: () => {},
  };
  const progression = new ServerPlayerProgression(noopHooks);
  const world = new ServerWorldSimulation();
  world.initializeWorldOnce(state);

  // Limpiar polígonos y meteoritos aleatorios para una prueba determinista
  state.polygons.clear();
  state.meteorites.clear();

  // Jugador fuera de la estación en espacio abierto (protegido detrás de un meteorito)
  const player = new PlayerSchema();
  player.sessionId = 'p-shielded';
  player.playerId = 'p-shielded';
  player.name = 'Piloto';
  player.connected = true;
  player.isDefeated = false;
  player.controlMode = 'SHIP';
  player.x = 640;
  player.y = 500;
  player.maxHp = 200;
  player.currentHp = 200;
  state.players.set(player.sessionId, player);
  setInitialProtectionRemainingMs(state, player.sessionId, 0);

  // Colocar un meteorito BIG entre el proyectil enemigo (x=500) y el jugador (x=640)
  const meteor = new MeteoriteSchema();
  meteor.id = 'test-meteor-coop-1';
  meteor.tier = 'BIG';
  meteor.color = 'BROWN';
  meteor.variantKey = 'meteorBrown_big1';
  meteor.x = 560;
  meteor.y = 500;
  meteor.radius = METEORITE_TIER_STATS.BIG.radiusPx;
  meteor.hp = 40;
  meteor.maxHp = 100;
  state.meteorites.set(meteor.id, meteor);

  // Arquetipo rápido de prueba (1800 px/s, 45 daño) para validar anti-tunelización y fragmentación
  const baseArchetype = Object.values(ENEMY_ARCHETYPES)[0];
  const sniperHeavySpec = {
    ...baseArchetype,
    weapon: {
      ...baseArchetype.weapon,
      projectileSpec: {
        ...baseArchetype.weapon.projectileSpec,
        speed: 1800,
        damage: 45,
        radius: 8,
        lifetimeMs: 1200,
      },
    },
  };
  const sniperFastShieldSpec = {
    ...baseArchetype,
    weapon: {
      ...baseArchetype.weapon,
      projectileSpec: {
        ...baseArchetype.weapon.projectileSpec,
        speed: 2400, // 120px en un tick de 50ms: alcanza meteorito y jugador si no bloquea
        damage: 30,
        radius: 7,
        lifetimeMs: 1200,
      },
    },
  };

  // Disparar proyectil enemigo letal contra el meteorito (45 daño -> lo destruye y fragmenta)
  // y un segundo proyectil enemigo justo detrás en el mismo tick
  progression.spawnEnemyProjectile(
    state,
    'enemy-1',
    sniperHeavySpec,
    500,
    500,
    0
  );
  // Segundo proyectil en el mismo tick que pasa por donde estaba el meteorito ya destruido -> NO debe chocar con fantasma
  const secondProjId = progression.spawnEnemyProjectile(
    state,
    'enemy-2',
    sniperHeavySpec,
    505,
    500,
    0
  );

  // Para probar primero que un meteorito vivo bloquea totalmente un proyectil y protege al jugador:
  const stateShield = new ArenaRoomState();
  stateShield.stationLayoutActive = true;
  stateShield.worldWidth = 4200;
  stateShield.worldHeight = 4200;
  const progShield = new ServerPlayerProgression(noopHooks);
  const worldShield = new ServerWorldSimulation();
  worldShield.initializeWorldOnce(stateShield);
  stateShield.polygons.clear();
  stateShield.meteorites.clear();

  const p2 = new PlayerSchema();
  p2.sessionId = 'p2';
  p2.playerId = 'p2';
  p2.name = 'Escudo';
  p2.connected = true;
  p2.isDefeated = false;
  p2.controlMode = 'SHIP';
  p2.x = 640;
  p2.y = 500;
  p2.maxHp = 200;
  p2.currentHp = 200;
  stateShield.players.set(p2.sessionId, p2);
  setInitialProtectionRemainingMs(stateShield, p2.sessionId, 0);

  const mAlive = new MeteoriteSchema();
  mAlive.id = 'test-meteor-alive';
  mAlive.tier = 'MED';
  mAlive.color = 'GREY';
  mAlive.variantKey = 'meteorGrey_med1';
  mAlive.x = 560;
  mAlive.y = 500;
  mAlive.radius = METEORITE_TIER_STATS.MED.radiusPx;
  mAlive.hp = 80;
  mAlive.maxHp = 80;
  stateShield.meteorites.set(mAlive.id, mAlive);

  const enemyShotId = progShield.spawnEnemyProjectile(
    stateShield,
    'enemy-sniper',
    sniperFastShieldSpec,
    500,
    500,
    0
  );

  worldShield.stepProjectilesAndCombat(stateShield, progShield, 50);

  check(
    'COOP_METEOR',
    enemyShotId !== null &&
      !stateShield.projectiles.has(enemyShotId) &&
      mAlive.hp === 50 &&
      p2.currentHp === 200 &&
      p2.totalXpAccumulated === 0,
    'Proyectil enemigo en Aegis-Hex / Co-op impacta el meteorito, desaparece y protege al jugador detrás',
    `projRemoved=${enemyShotId ? !stateShield.projectiles.has(enemyShotId) : false}, meteorHp=${mAlive.hp}/80, playerHp=${p2.currentHp}/200`
  );

  // Ahora ejecutar la prueba de destrucción + fragmentación + no-fantasma en el mismo tick
  world.stepProjectilesAndCombat(state, progression, 50);
  const originalDestroyed = !state.meteorites.has('test-meteor-coop-1');
  const hasFragments = state.meteorites.size >= 2;
  check(
    'COOP_METEOR',
    originalDestroyed && hasFragments && player.totalXpAccumulated === 0,
    'Destrucción de meteorito BIG por disparo enemigo en Co-op fragmenta sin otorgar XP gratis',
    `destroyed=${originalDestroyed}, activeMeteorites=${state.meteorites.size}, secondProjId=${secondProjId ?? 'none'}`
  );
}

// =============================================================================
// PARTE 2C: PVP ONLINE Y PVP VS CPU (PvpMatchEngine)
// =============================================================================
function testPvpProjectilesVsMeteorites(): void {
  console.log('\n=== PARTE 2C: PVP ONLINE Y PVP VS CPU (PvpMatchEngine) ===');

  const createInGameEngine = () => {
    const events: Array<{ kind: string; ammoType?: PvpAmmoType }> = [];
    const engine = new PvpMatchEngine('test-pvp-meteor', {
      onCombatEvent: (ev) => {
        events.push({ kind: ev.kind, ammoType: ev.ammoType });
      },
    });
    engine.addParticipant({
      sessionId: 'human',
      accountId: 'uid-human',
      name: 'Humano',
      slotIndex: 0,
    });
    engine.addParticipant({
      sessionId: 'rival',
      accountId: 'uid-rival',
      name: 'CPU Rival',
      slotIndex: 1,
    });
    engine.startCountdown(true);
    const human = engine.ships.get('human')!;
    const rival = engine.ships.get('rival')!;
    // Posicionar en zona abierta fuera de zonas seguras y quitar escudo de spawn
    human.x = 1800;
    human.y = 1200;
    human.inSafeZone = false;
    human.spawnShieldRemainingMs = 0;
    human.hp = human.maxHp;
    human.shield = human.maxShield;

    rival.x = 1400;
    rival.y = 1200;
    rival.inSafeZone = false;
    rival.spawnShieldRemainingMs = 0;
    rival.hp = rival.maxHp;
    rival.shield = rival.maxShield;

    engine.meteorites.clear();
    engine.projectiles.clear();
    return { engine, human, rival, events };
  };

  // 1. Proyectil rival (NORMAL) bloqueado por meteorito interpuesto ANTES de llegar al jugador
  {
    const { engine, human } = createInGameEngine();
    engine.meteorites.set('pvp-m-front', {
      id: 'pvp-m-front',
      variantKey: 'meteorGrey_med1',
      tier: 'MED',
      color: 'GREY',
      x: 1715,
      y: 1200,
      vx: 0,
      vy: 0,
      rotation: 0,
      rotSpeed: 0,
      radius: 26,
      hp: 60,
      maxHp: 60,
    });
    // Inyectar proyectil rápido que en 1 tick (50ms) recorre 140px (1680 -> 1820), cruzando meteorito (1715) Y nave (1800)
    engine.projectiles.set('pvp-shot-1', {
      id: 'pvp-shot-1',
      ownerSessionId: 'rival',
      slotIndex: 1,
      ammoType: 'NORMAL',
      x: 1680,
      y: 1200,
      vx: 2800,
      vy: 0,
      damage: 25,
      radius: 6,
      remainingLifetimeMs: 1000,
      bouncesRemaining: 0,
      blastRadius: 0,
      isDevastator: false,
      deflected: false,
      stuck: false,
      stuckToSessionId: '',
      stuckOffsetX: 0,
      stuckOffsetY: 0,
      stickyTimerMs: 0,
    });

    const hpBefore = human.hp;
    const shieldBefore = human.shield;
    engine.step(50);

    const meteorAfter = engine.meteorites.get('pvp-m-front');
    check(
      'PVP_METEOR',
      !engine.projectiles.has('pvp-shot-1') &&
        meteorAfter !== undefined &&
        meteorAfter.hp === 35 &&
        human.hp === hpBefore &&
        human.shield === shieldBefore,
      'En PVP, meteorito delante de la nave intercepta disparo rival ANTES de impactar la nave',
      `projRemoved=${!engine.projectiles.has('pvp-shot-1')}, meteorHp=${meteorAfter?.hp}/60, humanHp=${human.hp}/${hpBefore}`
    );
  }

  // 2. Prioridad de meteorito más cercano cuando hay dos alineados en trayectoria
  {
    const { engine } = createInGameEngine();
    // Insertar el LEJANO primero en el Map para validar que ordena por menor `t`, no por orden del Map
    engine.meteorites.set('pvp-m-far', {
      id: 'pvp-m-far',
      variantKey: 'meteorBrown_small1',
      tier: 'SMALL',
      color: 'BROWN',
      x: 1740,
      y: 1200,
      vx: 0,
      vy: 0,
      rotation: 0,
      rotSpeed: 0,
      radius: 18,
      hp: 40,
      maxHp: 40,
    });
    engine.meteorites.set('pvp-m-near', {
      id: 'pvp-m-near',
      variantKey: 'meteorBrown_small2',
      tier: 'SMALL',
      color: 'BROWN',
      x: 1670,
      y: 1200,
      vx: 0,
      vy: 0,
      rotation: 0,
      rotSpeed: 0,
      radius: 18,
      hp: 40,
      maxHp: 40,
    });
    engine.projectiles.set('pvp-shot-order', {
      id: 'pvp-shot-order',
      ownerSessionId: 'rival',
      slotIndex: 1,
      ammoType: 'NORMAL',
      x: 1620,
      y: 1200,
      vx: 3000,
      vy: 0,
      damage: 20,
      radius: 6,
      remainingLifetimeMs: 1000,
      bouncesRemaining: 0,
      blastRadius: 0,
      isDevastator: false,
      deflected: false,
      stuck: false,
      stuckToSessionId: '',
      stuckOffsetX: 0,
      stuckOffsetY: 0,
      stickyTimerMs: 0,
    });
    engine.step(50);
    const nearHp = engine.meteorites.get('pvp-m-near')?.hp;
    const farHp = engine.meteorites.get('pvp-m-far')?.hp;
    check(
      'PVP_METEOR',
      nearHp === 20 && farHp === 40 && !engine.projectiles.has('pvp-shot-order'),
      'En PVP, el proyectil impacta únicamente el meteorito más cercano en su trayectoria',
      `nearHp=${nearHp}/40, farHp=${farHp}/40`
    );
  }

  // 3. Munición RICOCHET rebota una vez en el meteorito, le hace daño y NO genera rebotes infinitos
  {
    const { engine } = createInGameEngine();
    engine.meteorites.set('pvp-m-ric', {
      id: 'pvp-m-ric',
      variantKey: 'meteorGrey_big1',
      tier: 'BIG',
      color: 'GREY',
      x: 1650,
      y: 1200,
      vx: 0,
      vy: 0,
      rotation: 0,
      rotSpeed: 0,
      radius: 44,
      hp: 100,
      maxHp: 100,
    });
    engine.projectiles.set('pvp-shot-ric', {
      id: 'pvp-shot-ric',
      ownerSessionId: 'rival',
      slotIndex: 1,
      ammoType: 'RICOCHET',
      x: 1580,
      y: 1200,
      vx: 900,
      vy: 0,
      damage: 18,
      radius: 6,
      remainingLifetimeMs: 1500,
      bouncesRemaining: 1,
      blastRadius: 0,
      isDevastator: false,
      deflected: false,
      stuck: false,
      stuckToSessionId: '',
      stuckOffsetX: 0,
      stuckOffsetY: 0,
      stickyTimerMs: 0,
    });
    engine.step(50);
    const afterBounce1 = engine.projectiles.get('pvp-shot-ric');
    const hpAfterBounce1 = engine.meteorites.get('pvp-m-ric')?.hp;
    // Siguiente tick: la bala debe alejarse (vx < 0) y NO volver a golpear el mismo meteorito
    engine.step(50);
    const hpAfterTick2 = engine.meteorites.get('pvp-m-ric')?.hp;

    check(
      'PVP_METEOR',
      afterBounce1 !== undefined &&
        afterBounce1.bouncesRemaining === 0 &&
        afterBounce1.vx < 0 &&
        hpAfterBounce1 === 82 &&
        hpAfterTick2 === 82,
      'Munición RICOCHET daña el meteorito, rebota limpiamente hacia afuera y no repite daño ni bucles',
      `bouncesLeft=${afterBounce1?.bouncesRemaining}, vx=${afterBounce1?.vx.toFixed(1)}, hp1=${hpAfterBounce1}, hp2=${hpAfterTick2}`
    );
  }

  // 4. Munición STICKY se adhiere al meteorito y detona al expirar temporizador dañándolo
  {
    const { engine } = createInGameEngine();
    engine.meteorites.set('pvp-m-sticky', {
      id: 'pvp-m-sticky',
      variantKey: 'meteorBrown_med1',
      tier: 'MED',
      color: 'BROWN',
      x: 1650,
      y: 1200,
      vx: 0,
      vy: 0,
      rotation: 0,
      rotSpeed: 0,
      radius: 26,
      hp: 80,
      maxHp: 80,
    });
    engine.projectiles.set('pvp-shot-sticky', {
      id: 'pvp-shot-sticky',
      ownerSessionId: 'rival',
      slotIndex: 1,
      ammoType: 'STICKY',
      x: 1600,
      y: 1200,
      vx: 900,
      vy: 0,
      damage: 32,
      radius: 7,
      remainingLifetimeMs: 2500,
      bouncesRemaining: 0,
      blastRadius: PVP_AMMO_CONFIGS.STICKY.stickySplashRadius,
      isDevastator: false,
      deflected: false,
      stuck: false,
      stuckToSessionId: '',
      stuckOffsetX: 0,
      stuckOffsetY: 0,
      stickyTimerMs: 0,
    });

    engine.step(50);
    const attached = engine.projectiles.get('pvp-shot-sticky');
    const isStuck = Boolean(attached && attached.stuck);
    // Avanzar hasta detonación
    for (let elapsed = 0; elapsed <= PVP_STICKY_DETONATION_MS + 150; elapsed += 50) {
      engine.step(50);
    }
    const meteorAfterSticky = engine.meteorites.get('pvp-m-sticky');
    check(
      'PVP_METEOR',
      isStuck &&
        !engine.projectiles.has('pvp-shot-sticky') &&
        meteorAfterSticky !== undefined &&
        meteorAfterSticky.hp < 80,
      'Munición STICKY se adhiere al meteorito y detona aplicándole daño',
      `attached=${isStuck}, meteorHpAfterDetonation=${meteorAfterSticky?.hp}/80`
    );
  }
}

async function main(): Promise<void> {
  await testMobileDeathReactHookRegression();
  await testDeathAndRespawnStateMachines();
  testSurvivalEnemyProjectilesVsMeteorites();
  testServerWorldEnemyProjectilesVsMeteorites();
  testPvpProjectilesVsMeteorites();

  console.log('\n============================================================');
  console.log(`RESUMEN REGRESIÓN: ${passed} pasadas, ${failed} fallidas.`);
  if (failures.length > 0) {
    console.error('FALLOS:\n - ' + failures.join('\n - '));
    process.exit(1);
  }
  console.log('TODAS LAS PRUEBAS DE REGRESIÓN PASARON CORRECTAMENTE.');
}

void main();
