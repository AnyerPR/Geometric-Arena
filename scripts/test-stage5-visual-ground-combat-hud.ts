/**
 * Verificación integral de la Auditoría y Mejora Visual del Combate a Pie (Aegis-Hex):
 *  1. Clases de enemigos terrestres (las 8 clases), proporciones, siluetas, orientación dual,
 *     animaciones (desplazamiento, ataque, recarga, daño, aturdimiento, muerte 360ms),
 *     efectos visuales y jerarquía de profundidades.
 *  2. Reorganización del HUD terrestre (PilotCombatHud) en escritorio (3 zonas periféricas,
 *     centro despejado) y móvil (tarjeta compacta superior izquierda sin solapamiento táctil).
 *  3. Separación estricta entre modo NAVE (SHIP) y modo PIE (PILOT) en App.tsx y PilotCombatHud.
 *  4. Cableado completo de los 8 eventos GROUND_ENEMY_* y contraste de proyectiles hostiles
 *     en OnlineArenaScene.ts.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { type GroundEnemyAnimState } from '../shared/config/GroundEnemyConfig';
import {
  getAnyGroundEnemyClassSpec,
  type AnyGroundEnemyClassId,
  type ExtendedGroundEnemyTelegraphKind,
} from '../shared/config/StationInvasionConfig';
import type {
  OnlineGroundEnemySnapshot,
  OnlinePlayerSnapshot,
} from '../src/network/ColyseusClient';

// Shim mínimo de navegador para inicializar el módulo ESM de Phaser en pruebas Node headless
if (typeof (globalThis as Record<string, unknown>).window === 'undefined') {
  const g = globalThis as Record<string, unknown>;
  const noopCtx2d = {
    fillStyle: '',
    globalCompositeOperation: '',
    fillRect: () => {},
    clearRect: () => {},
    save: () => {},
    restore: () => {},
    getImageData: () => ({ data: new Uint8ClampedArray(16) }),
    putImageData: () => {},
  };
  const noopCanvas = {
    getContext: (kind: string) => (kind === '2d' ? noopCtx2d : null),
    style: {},
    width: 0,
    height: 0,
  };
  g.window = {
    addEventListener: () => {},
    removeEventListener: () => {},
    devicePixelRatio: 1,
    location: { protocol: 'http:', hostname: 'localhost', href: 'http://localhost/' },
    document: {
      createElement: () => noopCanvas,
      documentElement: { style: {} },
    },
    navigator: { userAgent: 'node-headless-test', maxTouchPoints: 0 },
  };
  g.document = (g.window as Record<string, unknown>).document;
  if (typeof g.navigator === 'undefined') {
    g.navigator = (g.window as Record<string, unknown>).navigator;
  }
  g.Image = class {};
  g.HTMLCanvasElement = class {};
  g.HTMLVideoElement = class {};
  g.Element = class {};
  g.HTMLElement = class {};
}

const { GroundEnemyEntity } = await import(
  '../src/game/entities/GroundEnemyEntity'
);
const pilotHudModulePath = '../src/components/PilotCombatHud.tsx';
const { PilotCombatHud } = (await import(pilotHudModulePath)) as {
  PilotCombatHud: React.FC<{
    localPlayer: OnlinePlayerSnapshot | null;
    assignedBayCode?: string;
    currentSpaceLabel?: string;
    isShipPassivelyRepairing?: boolean;
    isCompactViewport?: boolean;
    isTouchControlsVisible?: boolean;
    onCombatAction: (action: string, targetSlot?: string) => void;
    onOpenArsenal?: () => void;
    onHideHud?: () => void;
  }>;
};

const ALL_EIGHT_GROUND_ENEMY_CLASSES: readonly AnyGroundEnemyClassId[] = [
  'ASSAULTER',
  'RIFLEMAN',
  'SHOTGUNNER',
  'HEAVY',
  'SNIPER',
  'SUPPORT_ENGINEER',
  'SABOTEUR',
  'DEMOLITION',
];

let passed = 0;
let failed = 0;

function runTest(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  [FAIL] ${name}`);
    console.error('        ', err instanceof Error ? err.message : err);
  }
}

// =============================================================================
// Mock ligero de Phaser.Scene para ejercitar GroundEnemyEntity en Node
// =============================================================================
interface MockGraphicsCallCounts {
  clear: number;
  fillCircle: number;
  fillEllipse: number;
  fillRect: number;
  fillRoundedRect: number;
  fillPoints: number;
  strokeCircle: number;
  strokePoints: number;
  lineBetween: number;
  strokePath: number;
  fillPath: number;
  destroyed: boolean;
}

function createMockGraphics() {
  const counts: MockGraphicsCallCounts = {
    clear: 0,
    fillCircle: 0,
    fillEllipse: 0,
    fillRect: 0,
    fillRoundedRect: 0,
    fillPoints: 0,
    strokeCircle: 0,
    strokePoints: 0,
    lineBetween: 0,
    strokePath: 0,
    fillPath: 0,
    destroyed: false,
  };
  let depth = 0;
  let visible = true;
  const g = {
    counts,
    setDepth(d: number) {
      depth = d;
      return g;
    },
    getDepth: () => depth,
    setVisible(v: boolean) {
      visible = v;
      return g;
    },
    getVisible: () => visible,
    clear() {
      counts.clear += 1;
      return g;
    },
    fillStyle() {
      return g;
    },
    lineStyle() {
      return g;
    },
    fillCircle() {
      counts.fillCircle += 1;
      return g;
    },
    fillEllipse() {
      counts.fillEllipse += 1;
      return g;
    },
    fillRect() {
      counts.fillRect += 1;
      return g;
    },
    fillRoundedRect() {
      counts.fillRoundedRect += 1;
      return g;
    },
    fillPoints() {
      counts.fillPoints += 1;
      return g;
    },
    strokeCircle() {
      counts.strokeCircle += 1;
      return g;
    },
    strokePoints() {
      counts.strokePoints += 1;
      return g;
    },
    strokeRoundedRect() {
      return g;
    },
    lineBetween() {
      counts.lineBetween += 1;
      return g;
    },
    beginPath() {
      return g;
    },
    arc() {
      return g;
    },
    moveTo() {
      return g;
    },
    lineTo() {
      return g;
    },
    closePath() {
      return g;
    },
    strokePath() {
      counts.strokePath += 1;
      return g;
    },
    fillPath() {
      counts.fillPath += 1;
      return g;
    },
    destroy() {
      counts.destroyed = true;
    },
  };
  return g;
}

function createMockText() {
  const state = {
    text: '',
    x: 0,
    y: 0,
    depth: 0,
    visible: true,
    color: '#ffffff',
    destroyed: false,
  };
  const t = {
    state,
    setOrigin() {
      return t;
    },
    setDepth(d: number) {
      state.depth = d;
      return t;
    },
    setPosition(x: number, y: number) {
      state.x = x;
      state.y = y;
      return t;
    },
    setText(text: string) {
      state.text = text;
      return t;
    },
    setColor(color: string) {
      state.color = color;
      return t;
    },
    setVisible(v: boolean) {
      state.visible = v;
      return t;
    },
    setAlpha() {
      return t;
    },
    destroy() {
      state.destroyed = true;
    },
  };
  return t;
}

function createMockScene() {
  const graphicsList: ReturnType<typeof createMockGraphics>[] = [];
  const textList: ReturnType<typeof createMockText>[] = [];
  const scene = {
    add: {
      graphics() {
        const g = createMockGraphics();
        graphicsList.push(g);
        return g;
      },
      text() {
        const t = createMockText();
        textList.push(t);
        return t;
      },
    },
  };
  return {
    scene: scene as unknown as Phaser.Scene,
    graphicsList,
    textList,
  };
}

function createEnemySnapshot(
  classId: AnyGroundEnemyClassId,
  overrides: Partial<OnlineGroundEnemySnapshot> = {}
): OnlineGroundEnemySnapshot {
  const spec = getAnyGroundEnemyClassSpec(classId);
  return {
    id: `ge-${classId.toLowerCase()}`,
    classId,
    name: spec.name,
    x: 2400,
    y: 2300,
    vx: 110,
    vy: 25,
    facingAngle: 0.22,
    aimAngle: -0.45,
    hp: spec.baseMaxHp,
    maxHp: spec.baseMaxHp,
    shieldHp: classId === 'SUPPORT_ENGINEER' ? 32 : 0,
    aiState: 'COMBAT',
    animState: 'WALK',
    weaponId: spec.weapon.id,
    magAmmo: spec.weapon.magSize,
    maxMagAmmo: spec.weapon.magSize,
    telegraphActive: false,
    telegraphKind: 'NONE',
    telegraphProgress: 0,
    telegraphAngle: -0.45,
    telegraphRangePx: spec.weapon.rangePx,
    hasDefensiveBuff: false,
    isInvasionUnit: classId === 'SABOTEUR' || classId === 'DEMOLITION',
    ...overrides,
  };
}

function createLocalPlayerSnapshot(
  overrides: Partial<OnlinePlayerSnapshot> = {}
): OnlinePlayerSnapshot {
  return {
    sessionId: 'pilot-local-1',
    playerId: 'player-local-1',
    name: 'Comandante',
    colorHex: '#22d3ee',
    x: 2400,
    y: 2400,
    vx: 0,
    vy: 0,
    aimAngle: 0,
    currentHp: 100,
    maxHp: 100,
    level: 5,
    currentLevelXp: 120,
    xpRequiredForNextLevel: 300,
    totalXpAccumulated: 840,
    isDefeated: false,
    respawnRemainingMs: 0,
    connected: true,
    modulesBalance: 500,
    partsBalance: 120,
    scrapMetalBalance: 60,
    energyCoresBalance: 12,
    controlMode: 'PILOT',
    isShipDocked: true,
    assignedBayId: 'BAY_1',
    assignedBayCode: 'B-1',
    shipX: 2200,
    shipY: 2200,
    shipAimAngle: 0,
    shipCurrentHp: 180,
    shipMaxHp: 200,
    pilotAnimState: 'IDLE',
    pilotCurrentHp: 110,
    pilotMaxHp: 120,
    pilotStamina: 85,
    pilotMaxStamina: 100,
    pilotIncapacitated: false,
    pilotRecoveryRemainingMs: 0,
    activePilotWeaponSlot: 'SLOT_1',
    pilotMagAmmo: 18,
    configuredAmmoReserve: 60,
    medkitsCount: 2,
    pilotReloadRemainingMs: 0,
    pilotIsBlocking: false,
    pilotDodgeRemainingMs: 0,
    pilotDodgeCooldownRemainingMs: 0,
    pilotComboStep: 0,
    pilotAttackAnimTimerMs: 0,
    pilotAttackAnimKind: '',
    pilotHitFlashMs: 0,
    equippedWeaponId: 'PULSE_CARBINE',
    equippedMeleeId: 'ENERGY_SWORD',
    equippedShieldId: 'AEGIS_KINETIC_VEST',
    configuredAmmoType: 'STANDARD_CELL',
    ownedPilotItemIds: [
      'PULSE_CARBINE',
      'ENERGY_SWORD',
      'AEGIS_KINETIC_VEST',
    ],
    parryStatus: 'READY',
    parryCooldownRemainingMs: 0,
    ...overrides,
  } as unknown as OnlinePlayerSnapshot;
}

console.log(
  '\n=== AUDITORÍA VISUAL DE COMBATE TERRESTRE Y HUD DE AEGIS-HEX ===\n'
);

// -----------------------------------------------------------------------------
// 1. Enemigos terrestres: 8 clases, siluetas, profundidades, animaciones y VFX
// -----------------------------------------------------------------------------
runTest(
  '1. Profundidades de GroundEnemyEntity respetan balas (26), efectos (28) y apagón (34)',
  () => {
    const { scene, graphicsList } = createMockScene();
    const entity = new GroundEnemyEntity(scene, createEnemySnapshot('RIFLEMAN'));
    const telegraphDepth = graphicsList[0].getDepth();
    const bodyDepth = graphicsList[1].getDepth();
    const hudDepth = graphicsList[2].getDepth();

    assert.ok(
      telegraphDepth < bodyDepth,
      `Telégrafos (${telegraphDepth}) deben dibujarse debajo del cuerpo (${bodyDepth})`
    );
    assert.ok(
      bodyDepth < 26,
      `El cuerpo del enemigo (${bodyDepth}) debe estar por debajo de proyectiles (26) y efectos (28)`
    );
    assert.ok(
      hudDepth > 34,
      `Las barras de vida sobre enemigos (${hudDepth}) deben quedar legibles por encima del apagón (34)`
    );
    entity.destroy();
  }
);

runTest(
  '2. Todas las 8 clases de enemigos terrestres se renderizan sin errores con siluetas y proporciones distintas',
  () => {
    assert.equal(ALL_EIGHT_GROUND_ENEMY_CLASSES.length, 8);
    const drawSignatures = new Map<AnyGroundEnemyClassId, string>();

    for (const classId of ALL_EIGHT_GROUND_ENEMY_CLASSES) {
      const { scene, graphicsList } = createMockScene();
      const snap = createEnemySnapshot(classId);
      const entity = new GroundEnemyEntity(scene, snap);
      entity.updateVisual(16, true);

      const bodyG = graphicsList[1];
      const hudG = graphicsList[2];
      assert.ok(
        bodyG.counts.fillCircle +
          bodyG.counts.fillPoints +
          bodyG.counts.fillRoundedRect +
          bodyG.counts.fillRect >=
          6,
        `${classId} debe renderizar una silueta articulada multi-pieza`
      );
      assert.ok(
        hudG.counts.fillRoundedRect + hudG.counts.fillRect >= 2,
        `${classId} debe renderizar su barra de vida discreta`
      );

      // Firma geométrica para confirmar diferenciación real entre clases
      const spec = getAnyGroundEnemyClassSpec(classId);
      const sig = `${spec.radiusPx}:${bodyG.counts.fillCircle}:${bodyG.counts.fillPoints}:${bodyG.counts.fillRoundedRect}:${bodyG.counts.lineBetween}`;
      drawSignatures.set(classId, sig);
      entity.destroy();
    }

    // Al menos 7 firmas geométricas distintas entre las 8 clases (siluetas realmente diferenciadas)
    const uniqueSignatures = new Set(drawSignatures.values());
    assert.ok(
      uniqueSignatures.size >= 7,
      `Se esperaban siluetas diferenciadas, solo hubo ${uniqueSignatures.size} firmas únicas`
    );
  }
);

runTest(
  '3. Animaciones completas (IDLE, WALK, RUN, AIM, PREPARE, ATTACK, RELOAD, HIT, STUNNED, DEATH) y todos los telégrafos',
  () => {
    const animStates: GroundEnemyAnimState[] = [
      'IDLE',
      'WALK',
      'RUN',
      'AIM',
      'PREPARE',
      'ATTACK',
      'RELOAD',
      'HIT',
      'STUNNED',
      'DEATH',
    ];
    const telegraphs: ExtendedGroundEnemyTelegraphKind[] = [
      'NONE',
      'MELEE_SLASH',
      'HEAVY_SLAM',
      'SNIPER_LASER',
      'BARRIER_DEPLOY',
      'SABOTAGE_CHANNEL',
      'DEMOLITION_CHARGE',
    ];

    for (const classId of ALL_EIGHT_GROUND_ENEMY_CLASSES) {
      const { scene } = createMockScene();
      const entity = new GroundEnemyEntity(scene, createEnemySnapshot(classId));

      for (const animState of animStates) {
        entity.applySnapshot(
          createEnemySnapshot(classId, {
            animState,
            aiState:
              animState === 'RELOAD'
                ? 'RELOAD'
                : animState === 'STUNNED'
                  ? 'STUNNED'
                  : 'COMBAT',
            hp:
              animState === 'DEATH'
                ? 0
                : Math.round(getAnyGroundEnemyClassSpec(classId).baseMaxHp * 0.45),
          })
        );
        entity.updateVisual(32, true);
      }

      for (const telegraphKind of telegraphs) {
        entity.applySnapshot(
          createEnemySnapshot(classId, {
            animState: 'PREPARE',
            telegraphActive: telegraphKind !== 'NONE',
            telegraphKind,
            telegraphProgress: 0.72,
          })
        );
        entity.updateVisual(32, true);
      }

      entity.triggerFireVisual();
      entity.triggerSwingVisual();
      entity.triggerHitFlashVisual(0.4);
      entity.updateVisual(16, true);

      const muzzle = entity.getMuzzleWorldPosition();
      assert.ok(Number.isFinite(muzzle.x) && Number.isFinite(muzzle.y));
      entity.destroy();
    }
  }
);

runTest(
  '4. Animación de muerte (360ms) y ciclo de vida limpio sin desaparición abrupta',
  () => {
    const { scene, textList } = createMockScene();
    const entity = new GroundEnemyEntity(scene, createEnemySnapshot('HEAVY'));
    assert.equal(entity.isInDeathAnimation(), false);
    assert.equal(entity.isDeathAnimationFinished(), false);

    entity.startDeathAnimation();
    assert.equal(entity.isInDeathAnimation(), true);
    assert.equal(entity.isDeathAnimationFinished(), false);

    // A mitad de la animación (180ms): aún en curso, etiquetas ocultas
    entity.updateVisual(180, true);
    assert.equal(entity.isDeathAnimationFinished(), false);
    assert.equal(textList[0].state.visible, false);
    assert.equal(textList[1].state.visible, false);

    // Completar animación (>360ms)
    entity.updateVisual(220, true);
    assert.equal(entity.isDeathAnimationFinished(), true);

    entity.destroy();
  }
);

runTest(
  '5. Etiquetas sobre enemigos son discretas (sin spam de PATRULLA/APROXIMACIÓN; solo estados tácticos accionables)',
  () => {
    const { scene, textList } = createMockScene();
    const entity = new GroundEnemyEntity(
      scene,
      createEnemySnapshot('RIFLEMAN', { aiState: 'PATROL', animState: 'WALK' })
    );
    entity.updateVisual(16, true);
    assert.equal(
      textList[1].state.visible,
      false,
      'El estado rutinario PATROL no debe mostrar texto ruidoso debajo de la barra'
    );

    // Estado accionable: RECARGA
    entity.applySnapshot(
      createEnemySnapshot('RIFLEMAN', {
        aiState: 'RELOAD',
        animState: 'RELOAD',
      })
    );
    entity.updateVisual(16, true);
    assert.equal(textList[1].state.visible, true);
    assert.equal(textList[1].state.text, 'RECARGA');

    // Estado accionable: ATURDIDO
    entity.applySnapshot(
      createEnemySnapshot('RIFLEMAN', {
        aiState: 'STUNNED',
        animState: 'STUNNED',
      })
    );
    entity.updateVisual(16, true);
    assert.equal(textList[1].state.visible, true);
    assert.equal(textList[1].state.text, 'ATURDIDO');

    entity.destroy();
  }
);

// -----------------------------------------------------------------------------
// 2. HUD Terrestre (PilotCombatHud) — Escritorio, Móvil y Estados Dinámicos
// -----------------------------------------------------------------------------
runTest(
  '6. PilotCombatHud NO renderiza nada cuando controlMode === SHIP o localPlayer es null',
  () => {
    const htmlNull = renderToStaticMarkup(
      React.createElement(PilotCombatHud, {
        localPlayer: null,
        onCombatAction: () => {},
      })
    );
    assert.equal(htmlNull, '');

    const htmlShip = renderToStaticMarkup(
      React.createElement(PilotCombatHud, {
        localPlayer: createLocalPlayerSnapshot({ controlMode: 'SHIP' }),
        onCombatAction: () => {},
      })
    );
    assert.equal(
      htmlShip,
      '',
      'El HUD a pie NUNCA debe aparecer mientras el jugador pilotea su nave'
    );
  }
);

runTest(
  '7. PilotCombatHud Escritorio organiza 3 zonas periféricas limpias (top-left, bottom-left, bottom-center) sin ocupar el centro',
  () => {
    const html = renderToStaticMarkup(
      React.createElement(PilotCombatHud, {
        localPlayer: createLocalPlayerSnapshot({
          pilotAnimState: 'RUN',
          pilotCurrentHp: 92,
          pilotMaxHp: 120,
          pilotStamina: 64,
          pilotMaxStamina: 100,
          pilotMagAmmo: 14,
          configuredAmmoReserve: 60,
        }),
        assignedBayCode: 'B-2',
        currentSpaceLabel: 'Nexo Central',
        isShipPassivelyRepairing: true,
        isCompactViewport: false,
        isTouchControlsVisible: false,
        onCombatAction: () => {},
        onHideHud: () => {},
      })
    );

    // Zona 1: Superior izquierda (Vida, Escudo, Energía, estado)
    assert.ok(html.includes('top-12 left-3'), 'Falta zona superior izquierda');
    assert.ok(html.includes('Salud') && html.includes('92/120'));
    assert.ok(html.includes('pts') && html.includes('Energía táctica'));
    assert.ok(html.includes('Corriendo'), 'Debe reflejar estado dinámico de carrera');
    assert.ok(html.includes('B-2') && html.includes('(+)'));

    // Zona 2: Inferior izquierda (Arma, munición, recarga, ranuras)
    assert.ok(html.includes('bottom-3 left-3'), 'Falta zona inferior izquierda');
    assert.ok(html.includes('14') && html.includes('Res. 60'));
    assert.ok(html.includes('[R] Recargar'));

    // Zona 3: Inferior central (Habilidades y enfriamientos)
    assert.ok(
      html.includes('bottom-3 left-1/2 -translate-x-1/2'),
      'Falta dock inferior de habilidades y enfriamientos'
    );
    assert.ok(
      html.includes('Parry') &&
        html.includes('Esquiva') &&
        html.includes('Bloqueo') &&
        html.includes('Pesado') &&
        html.includes('Patada')
    );

    // Verificación de centro despejado
    assert.ok(
      !html.includes('top-1/2'),
      'Ningún panel del HUD terrestre debe anclarse al centro vertical'
    );
  }
);

runTest(
  '8. PilotCombatHud refleja dinámicamente ataque, recarga, daño crítico, bloqueo/parry e incapacitación',
  () => {
    const htmlReloadAndDamage = renderToStaticMarkup(
      React.createElement(PilotCombatHud, {
        localPlayer: createLocalPlayerSnapshot({
          pilotAnimState: 'ATTACK',
          pilotCurrentHp: 24,
          pilotMaxHp: 120,
          pilotReloadRemainingMs: 900,
          pilotIsBlocking: true,
          pilotComboStep: 2,
          pilotDodgeCooldownRemainingMs: 1200,
          parryStatus: 'COOLDOWN',
          parryCooldownRemainingMs: 2400,
        }),
        isCompactViewport: false,
        onCombatAction: () => {},
      })
    );
    assert.ok(htmlReloadAndDamage.includes('Crítico'));
    assert.ok(htmlReloadAndDamage.includes('Recargando'));
    assert.ok(htmlReloadAndDamage.includes('Bloqueo activo'));
    assert.ok(htmlReloadAndDamage.includes('Combo 2/3'));
    assert.ok(htmlReloadAndDamage.includes('1.2s'));
    assert.ok(htmlReloadAndDamage.includes('2.4s'));

    const htmlIncap = renderToStaticMarkup(
      React.createElement(PilotCombatHud, {
        localPlayer: createLocalPlayerSnapshot({
          pilotAnimState: 'INCAPACITATED',
          pilotCurrentHp: 0,
          pilotIncapacitated: true,
          pilotRecoveryRemainingMs: 4200,
        }),
        isCompactViewport: false,
        onCombatAction: () => {},
      })
    );
    assert.ok(htmlIncap.includes('Reanimando 5s'));
  }
);

runTest(
  '9. PilotCombatHud en móvil táctil (isCompactViewport + isTouchControlsVisible) usa tarjeta compacta superior izquierda sin invadir la zona inferior táctil',
  () => {
    const htmlMobileTouch = renderToStaticMarkup(
      React.createElement(PilotCombatHud, {
        localPlayer: createLocalPlayerSnapshot({
          pilotCurrentHp: 88,
          pilotMaxHp: 120,
          pilotMagAmmo: 11,
        }),
        isCompactViewport: true,
        isTouchControlsVisible: true,
        onCombatAction: () => {},
      })
    );

    assert.ok(
      htmlMobileTouch.includes('top-11 left-2'),
      'El micro-HUD móvil debe anclarse en superior izquierda'
    );
    assert.ok(htmlMobileTouch.includes('88/120'));
    assert.ok(htmlMobileTouch.includes('Escudo') && htmlMobileTouch.includes('Energía'));
    assert.ok(
      !htmlMobileTouch.includes('bottom-3') && !htmlMobileTouch.includes('bottom-2'),
      'En modo táctil móvil el PilotCombatHud no debe pintar ningún dock inferior que choque con MobileTouchControls'
    );
  }
);

// -----------------------------------------------------------------------------
// 3. Separación estricta de HUDs en App.tsx y cableado VFX en OnlineArenaScene.ts
// -----------------------------------------------------------------------------
runTest(
  '10. App.tsx garantiza separación estricta SHIP vs PILOT y reubica el rastreador de misiones fuera del centro',
  () => {
    const appSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/App.tsx'),
      'utf8'
    );

    // Todos los bloques de HUD de Nave deben exigir !isOnlinePilotMode
    assert.ok(
      appSrc.includes('{!isOnlinePilotMode && evolution.hasAvailableEvolution && ('),
      'El aviso de evolución de nave debe estar bloqueado en modo piloto'
    );
    assert.ok(
      appSrc.includes('{!isOnlinePilotMode && weaponHeat.isOverheated && ('),
      'El aviso de sobrecalentamiento de cañón debe estar bloqueado en modo piloto'
    );
    assert.ok(
      appSrc.includes(
        'showCombatHud &&\n        isCompactViewport &&\n        !isOnlinePilotMode &&\n        !isAnyOverlayModalOpen'
      ),
      'El Micro-HUD de nave móvil debe estar bloqueado en modo piloto'
    );
    assert.ok(
      appSrc.includes(
        'showCombatHud &&\n        isCompactViewport &&\n        !isOnlinePilotMode &&\n        !isTouchControlsVisible'
      ),
      'La tira gamepad de nave móvil debe estar bloqueada en modo piloto'
    );
    assert.ok(
      appSrc.includes('{showCombatHud && !isCompactViewport && !isOnlinePilotMode && ('),
      'El HUD de nave de escritorio debe estar bloqueado en modo piloto'
    );
    // PilotCombatHud recibe contexto responsivo completo
    assert.ok(
      appSrc.includes('isCompactViewport={isCompactViewport}') &&
        appSrc.includes('isTouchControlsVisible={isTouchControlsVisible}') &&
        appSrc.includes('onHideHud={() => setShowCombatHud(false)}'),
      'App.tsx debe pasar las props responsivas completas a PilotCombatHud'
    );
    // Rastreador de misiones ubicado en esquina superior derecha
    assert.ok(
      appSrc.includes('aria-label="Misión activa y rango Aegis-Hex"') &&
        appSrc.includes("top-12 right-3 w-60"),
      'El rastreador de misiones debe estar en la esquina superior derecha fuera del centro'
    );
  }
);

runTest(
  '11. OnlineArenaScene.ts procesa los 8 eventos GROUND_ENEMY_*, animación de muerte y contraste de proyectiles hostiles',
  () => {
    const sceneSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/game/scenes/OnlineArenaScene.ts'),
      'utf8'
    );

    const requiredEvents = [
      'GROUND_ENEMY_ATTACK_TELEGRAPH',
      'GROUND_ENEMY_SHOT_FIRED',
      'GROUND_ENEMY_MELEE_SWING',
      'GROUND_ENEMY_HIT',
      'GROUND_ENEMY_DEFEATED',
      'GROUND_ENEMY_STUNNED',
      'GROUND_ENEMY_BARRIER_DEPLOYED',
      'GROUND_ENEMY_BUFF_APPLIED',
    ];
    for (const ev of requiredEvents) {
      assert.ok(
        sceneSrc.includes(`'${ev}'`),
        `OnlineArenaScene.ts debe manejar el evento ${ev}`
      );
    }

    assert.ok(
      sceneSrc.includes('dyingGroundEnemyIds') &&
        sceneSrc.includes('startDeathAnimation') &&
        sceneSrc.includes('isDeathAnimationFinished'),
      'OnlineArenaScene.ts debe gestionar el ciclo de vida de la animación de muerte'
    );
    assert.ok(
      sceneSrc.includes("proj.faction === 'GROUND_ENEMY'"),
      'OnlineArenaScene.ts debe distinguir proyectiles de enemigos terrestres con alto contraste hostil'
    );
  }
);

console.log(
  `\nResumen auditoría visual: ${passed} pruebas superadas, ${failed} fallidas.\n`
);
if (failed > 0) {
  process.exit(1);
}
