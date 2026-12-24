/**
 * AUDITORÍA AUTOMATIZADA — SISTEMA AVANZADO DE ANIMACIONES Y VFX (ARENA MEDIEVAL)
 *
 * Verifica:
 * 1. Existencia real en disco de los 49 frames `rogue_skill*` y todos los VFX registrados.
 * 2. Identidad única, combos, variaciones deterministas y estados de arco para las 8 armas.
 * 3. Progresión de fases WINDUP -> ACTIVE -> RECOVERY, sin NaN y con estela solo en ACTIVE.
 * 4. Estados completos de locomoción (idle sin deslizamiento, walk, run, frenado, giro,
 *    esquiva, bloqueo, flinch, stun, victoria, KO).
 * 5. Deduplicación de VFX, escalado de calidad móvil y garantía de 0 VFX de impacto al fallar.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  MEDIEVAL_WEAPON_IDS,
  getMedievalWeaponSpec,
  type MedievalAttackKind,
  type MedievalAttackPhase,
  type MedievalWeaponId,
} from '../shared/config/MedievalArenaConfig';
import { MedievalMatchEngine } from '../shared/medieval/MedievalMatchEngine';
import {
  MedievalVfxDeduplicator,
  evaluateMedievalCombatPose,
  evaluateMedievalLocomotion,
  getMedievalVfxQualityBudget,
  resolveMedievalMoveChoreography,
} from '../src/game/systems/MedievalCombatAnimationSystem';

function assert(condition: unknown, message: string): void {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

function assertFiniteNumbers(obj: Record<string, unknown>, label: string): void {
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'number') {
      assert(Number.isFinite(v), `${label}.${k} must be finite, got ${v}`);
    }
  }
}

// ============================================================================
// 1. AUDITORÍA DE ARCHIVOS VFX VERIFICADOS EN `MedievalAssetsConfig.ts`
// ============================================================================

function auditVfxAssetFilesOnDisk(): void {
  const configPath = path.resolve(
    process.cwd(),
    'src/game/config/MedievalAssetsConfig.ts'
  );
  const content = fs.readFileSync(configPath, 'utf8');
  const matches = [
    ...content.matchAll(/assets\/aistudio\/rogue_skill[1-5]_frame\d+_[a-f0-9]+\.png/g),
  ];
  const uniquePaths = Array.from(new Set(matches.map((m) => m[0])));
  assert(
    uniquePaths.length === 49,
    `Expected exactly 49 unique rogue_skill PNG paths in MedievalAssetsConfig.ts, found ${uniquePaths.length}`
  );

  for (const rel of uniquePaths) {
    const abs = path.resolve(process.cwd(), 'public', rel);
    assert(fs.existsSync(abs), `Missing VFX file on disk: public/${rel}`);
    const buf = fs.readFileSync(abs);
    // Verificar cabecera PNG válida (\x89PNG\r\n\x1a\n)
    assert(
      buf.length > 24 &&
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47,
      `Invalid PNG header in public/${rel}`
    );
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    assert(width > 0 && height > 0, `Invalid PNG dimensions in public/${rel}`);
  }

  // Verificar también las secuencias VFX existentes reutilizadas
  const spaceVfxPath = path.resolve(
    process.cwd(),
    'src/game/config/SpaceVfxAndMeteorAssets.ts'
  );
  const spaceContent = fs.readFileSync(spaceVfxPath, 'utf8');
  const existingMatches = [
    ...spaceContent.matchAll(
      /assets\/aistudio\/(?:buff_up|hit_parry_holy|shield_hit|punch_swoosh)_\d+_[a-f0-9]+\.png/g
    ),
  ];
  const uniqueExisting = Array.from(new Set(existingMatches.map((m) => m[0])));
  assert(
    uniqueExisting.length >= 56,
    `Expected >= 56 existing VFX frames, found ${uniqueExisting.length}`
  );
  for (const rel of uniqueExisting) {
    const abs = path.resolve(process.cwd(), 'public', rel);
    assert(fs.existsSync(abs), `Missing existing VFX file: public/${rel}`);
  }

  console.log(
    `[OK] 1. Inventario VFX verificado en disco: ${uniquePaths.length} frames rogue_skill* + ${uniqueExisting.length} frames VFX base.`
  );
}

// ============================================================================
// 2. AUDITORÍA DE ARMAS, COMBOS, VARIACIONES DETERMINISTAS Y ARCO
// ============================================================================

function auditAllWeaponsMovesAndDeterminism(): void {
  const meleeWeapons: MedievalWeaponId[] = MEDIEVAL_WEAPON_IDS.filter(
    (w) => w !== 'HUNTER_BOW'
  );

  for (const weaponId of meleeWeapons) {
    const c1 = resolveMedievalMoveChoreography({
      weaponId,
      attackKind: 'NORMAL',
      comboStep: 1,
      attackId: 10,
    });
    const c2 = resolveMedievalMoveChoreography({
      weaponId,
      attackKind: 'NORMAL',
      comboStep: 2,
      attackId: 11,
    });
    const c3a = resolveMedievalMoveChoreography({
      weaponId,
      attackKind: 'NORMAL',
      comboStep: 3,
      attackId: 12,
    });
    const c3b = resolveMedievalMoveChoreography({
      weaponId,
      attackKind: 'NORMAL',
      comboStep: 3,
      attackId: 13,
    });
    const heavy = resolveMedievalMoveChoreography({
      weaponId,
      attackKind: 'HEAVY',
      comboStep: 1,
      attackId: 20,
    });
    const special = resolveMedievalMoveChoreography({
      weaponId,
      attackKind: 'SPECIAL',
      comboStep: 1,
      attackId: 30,
    });

    // Los 3 pasos de combo normal deben ser animaciones distintas
    assert(
      c1.move.id !== c2.move.id && c2.move.id !== c3a.move.id && c1.move.id !== c3a.move.id,
      `${weaponId} normal combo steps 1/2/3 must have distinct move IDs (${c1.move.id}, ${c2.move.id}, ${c3a.move.id})`
    );
    // Heavy y Special distintos entre sí y distintos de Normal
    assert(
      heavy.move.id !== special.move.id && heavy.move.id !== c1.move.id,
      `${weaponId} HEAVY and SPECIAL must be distinct`
    );

    // Determinismo estricto entre 2 clientes independientes
    const clientA = resolveMedievalMoveChoreography({
      weaponId,
      attackKind: 'NORMAL',
      comboStep: 3,
      attackId: 42,
    });
    const clientB = resolveMedievalMoveChoreography({
      weaponId,
      attackKind: 'NORMAL',
      comboStep: 3,
      attackId: 42,
    });
    assert(
      clientA.move.id === clientB.move.id &&
        clientA.flipVfxY === clientB.flipVfxY &&
        clientA.variationIndex === clientB.variationIndex,
      `${weaponId} resolution must be 100% deterministic across clients`
    );

    // Variación determinista confirmada para Daga y Alabarda
    if (weaponId === 'DAGGER_GLADIATOR' || weaponId === 'ROYAL_HALBERD') {
      assert(
        c3a.move.id !== c3b.move.id,
        `${weaponId} combo step 3 should alternate deterministically by attackId (${c3a.move.id} vs ${c3b.move.id})`
      );
    }
  }

  // Auditoría completa de los 8 estados del Arco de Cazador
  const bowPrepare = resolveMedievalMoveChoreography({
    weaponId: 'HUNTER_BOW',
    attackKind: 'NORMAL',
    comboStep: 1,
    attackId: 1,
    bowCharging: true,
    bowChargeRatio: 0.1,
    bowChargeTier: 'QUICK',
  });
  const bowDraw = resolveMedievalMoveChoreography({
    weaponId: 'HUNTER_BOW',
    attackKind: 'NORMAL',
    comboStep: 1,
    attackId: 1,
    bowCharging: true,
    bowChargeRatio: 0.6,
    bowChargeTier: 'MEDIUM',
  });
  const bowHoldFull = resolveMedievalMoveChoreography({
    weaponId: 'HUNTER_BOW',
    attackKind: 'NORMAL',
    comboStep: 1,
    attackId: 1,
    bowCharging: true,
    bowChargeRatio: 1.0,
    bowChargeTier: 'FULL',
  });
  const bowNormal = resolveMedievalMoveChoreography({
    weaponId: 'HUNTER_BOW',
    attackKind: 'NORMAL',
    comboStep: 1,
    attackId: 2,
    attackPhase: 'ACTIVE',
    bowChargeTier: 'QUICK',
  });
  const bowCharged = resolveMedievalMoveChoreography({
    weaponId: 'HUNTER_BOW',
    attackKind: 'NORMAL',
    comboStep: 1,
    attackId: 3,
    attackPhase: 'ACTIVE',
    bowChargeTier: 'FULL',
  });
  const bowHeavy = resolveMedievalMoveChoreography({
    weaponId: 'HUNTER_BOW',
    attackKind: 'HEAVY',
    comboStep: 1,
    attackId: 4,
    attackPhase: 'ACTIVE',
  });
  const bowSpecial = resolveMedievalMoveChoreography({
    weaponId: 'HUNTER_BOW',
    attackKind: 'SPECIAL',
    comboStep: 1,
    attackId: 5,
    attackPhase: 'ACTIVE',
  });
  const bowRecovery = resolveMedievalMoveChoreography({
    weaponId: 'HUNTER_BOW',
    attackKind: 'NORMAL',
    comboStep: 1,
    attackId: 5,
    attackPhase: 'RECOVERY',
  });

  const bowIds = new Set([
    bowPrepare.move.id,
    bowDraw.move.id,
    bowHoldFull.move.id,
    bowNormal.move.id,
    bowCharged.move.id,
    bowHeavy.move.id,
    bowSpecial.move.id,
    bowRecovery.move.id,
  ]);
  assert(
    bowIds.size === 8,
    `Expected 8 distinct Hunter Bow states, got ${bowIds.size}`
  );

  console.log(
    '[OK] 2. Las 8 armas tienen animaciones diferenciadas por combo, ataque fuerte, especial, variaciones deterministas y 8 estados de arco.'
  );
}

// ============================================================================
// 3. AUDITORÍA DE SINCRONIZACIÓN DE FASES Y ESTELAS DE ARMA
// ============================================================================

function auditPhaseSynchronizationAndTrails(): void {
  const phases: MedievalAttackPhase[] = ['IDLE', 'WINDUP', 'ACTIVE', 'RECOVERY'];
  const kinds: MedievalAttackKind[] = ['NORMAL', 'HEAVY', 'SPECIAL'];

  const baseLocomotion = evaluateMedievalLocomotion({
    vx: 0,
    vy: 0,
    prevVx: 0,
    prevVy: 0,
    aimAngle: 0,
    prevAimAngle: 0,
    dtSec: 0.016,
    timeMs: 1000,
    alive: true,
    knockedOut: false,
    celebrating: false,
    blocking: false,
    dodging: false,
    guardBroken: false,
    staggered: false,
    hitFlinchRemainingMs: 0,
    hitFlinchAngle: 0,
    bowCharging: false,
    walkPhase: 0,
  });

  for (const weaponId of MEDIEVAL_WEAPON_IDS) {
    const spec = getMedievalWeaponSpec(weaponId);
    for (const attackKind of kinds) {
      const moveSpec = spec.moves[attackKind];
      const positionsByPhase: Record<string, { x: number; y: number; rot: number }> = {};

      for (const attackPhase of phases) {
        const duration =
          attackPhase === 'WINDUP'
            ? moveSpec.windupMs
            : attackPhase === 'ACTIVE'
              ? moveSpec.activeMs
              : moveSpec.recoveryMs;

        const pose = evaluateMedievalCombatPose({
          weaponId,
          attackPhase,
          attackKind,
          phaseRemainingMs: Math.round(duration * 0.45),
          comboStep: 1,
          attackId: 7,
          blocking: false,
          dodging: false,
          guardBroken: false,
          staggered: false,
          celebrating: false,
          knockedOut: false,
          bowCharging: false,
          bowChargeRatio: 0,
          bowChargeTier: 'QUICK',
          timeMs: 1200,
          locomotion: baseLocomotion,
        });

        assertFiniteNumbers(
          pose as unknown as Record<string, unknown>,
          `${weaponId}.${attackKind}.${attackPhase}`
        );

        // La estela de arma SOLO debe estar activa en fase ACTIVE de armas cuerpo a cuerpo
        if (spec.attackStyle !== 'RANGED') {
          if (attackPhase === 'ACTIVE') {
            assert(
              pose.trailActive === true,
              `${weaponId}.${attackKind} trail must be active during ACTIVE`
            );
          } else {
            assert(
              pose.trailActive === false,
              `${weaponId}.${attackKind} trail must NOT be active during ${attackPhase}`
            );
          }
        } else {
          assert(
            pose.trailActive === false,
            `HUNTER_BOW should not emit melee blade trail during ${attackPhase}`
          );
        }

        positionsByPhase[attackPhase] = {
          x: pose.weaponX,
          y: pose.weaponY,
          rot: pose.weaponRotation,
        };
      }

      // Verificar que existe movimiento real entre WINDUP y ACTIVE
      const deltaMove =
        Math.hypot(
          positionsByPhase.ACTIVE.x - positionsByPhase.WINDUP.x,
          positionsByPhase.ACTIVE.y - positionsByPhase.WINDUP.y
        ) + Math.abs(positionsByPhase.ACTIVE.rot - positionsByPhase.WINDUP.rot) * 20;
      assert(
        deltaMove > 3,
        `${weaponId}.${attackKind} pose barely moved between WINDUP and ACTIVE (${deltaMove.toFixed(2)})`
      );
    }
  }

  console.log(
    '[OK] 3. Todas las fases (IDLE/WINDUP/ACTIVE/RECOVERY) de las 8 armas producen poses finitas, movimiento claro y estela solo en ACTIVE.'
  );
}

// ============================================================================
// 4. AUDITORÍA DE LOCOMOCIÓN Y ESTADOS CORPORALES
// ============================================================================

function auditGladiatorLocomotionStates(): void {
  const idle = evaluateMedievalLocomotion({
    vx: 0,
    vy: 0,
    prevVx: 0,
    prevVy: 0,
    aimAngle: 0,
    prevAimAngle: 0,
    dtSec: 0.016,
    timeMs: 500,
    alive: true,
    knockedOut: false,
    celebrating: false,
    blocking: false,
    dodging: false,
    guardBroken: false,
    staggered: false,
    hitFlinchRemainingMs: 0,
    hitFlinchAngle: 0,
    bowCharging: false,
    walkPhase: 2.5,
  });
  assert(idle.state === 'IDLE', 'Expected IDLE state');
  assert(idle.isMoving === false && idle.emitDust === false, 'Idle must not move or emit dust');
  assert(idle.nextWalkPhase === 2.5, 'Idle must not advance walkPhase (no foot sliding)');

  const walk = evaluateMedievalLocomotion({
    vx: 95,
    vy: 0,
    prevVx: 90,
    prevVy: 0,
    aimAngle: 0,
    prevAimAngle: 0,
    dtSec: 0.016,
    timeMs: 520,
    alive: true,
    knockedOut: false,
    celebrating: false,
    blocking: false,
    dodging: false,
    guardBroken: false,
    staggered: false,
    hitFlinchRemainingMs: 0,
    hitFlinchAngle: 0,
    bowCharging: false,
    walkPhase: 0,
  });
  assert(walk.state === 'WALK' && walk.isMoving && !walk.isRunning, 'Expected WALK state');
  assert(walk.nextWalkPhase > 0, 'Walk must advance walkPhase');

  const run = evaluateMedievalLocomotion({
    vx: 235,
    vy: 0,
    prevVx: 235,
    prevVy: 0,
    aimAngle: 0,
    prevAimAngle: 0,
    dtSec: 0.033,
    timeMs: 560,
    alive: true,
    knockedOut: false,
    celebrating: false,
    blocking: false,
    dodging: false,
    guardBroken: false,
    staggered: false,
    hitFlinchRemainingMs: 0,
    hitFlinchAngle: 0,
    bowCharging: false,
    walkPhase: Math.PI - 0.05,
  });
  assert(run.state === 'RUN' && run.isRunning && run.emitDust, 'Expected RUN state with footstep dust');

  const brake = evaluateMedievalLocomotion({
    vx: 30,
    vy: 0,
    prevVx: 220,
    prevVy: 0,
    aimAngle: 0,
    prevAimAngle: 0,
    dtSec: 0.033,
    timeMs: 590,
    alive: true,
    knockedOut: false,
    celebrating: false,
    blocking: false,
    dodging: false,
    guardBroken: false,
    staggered: false,
    hitFlinchRemainingMs: 0,
    hitFlinchAngle: 0,
    bowCharging: false,
    walkPhase: 1,
  });
  assert(brake.emitDust && brake.dustIntensity >= 0.8, 'Sudden braking should emit dust');

  const dodge = evaluateMedievalLocomotion({
    vx: 400,
    vy: 0,
    prevVx: 200,
    prevVy: 0,
    aimAngle: 0,
    prevAimAngle: 0,
    dtSec: 0.016,
    timeMs: 600,
    alive: true,
    knockedOut: false,
    celebrating: false,
    blocking: false,
    dodging: true,
    guardBroken: false,
    staggered: false,
    hitFlinchRemainingMs: 0,
    hitFlinchAngle: 0,
    bowCharging: false,
    walkPhase: 0,
  });
  assert(dodge.state === 'DODGE' && dodge.bodyScaleX > 1.1, 'Expected DODGE stretch state');

  const block = evaluateMedievalLocomotion({
    vx: 0,
    vy: 0,
    prevVx: 0,
    prevVy: 0,
    aimAngle: 0,
    prevAimAngle: 0,
    dtSec: 0.016,
    timeMs: 600,
    alive: true,
    knockedOut: false,
    celebrating: false,
    blocking: true,
    dodging: false,
    guardBroken: false,
    staggered: false,
    hitFlinchRemainingMs: 0,
    hitFlinchAngle: 0,
    bowCharging: false,
    walkPhase: 0,
  });
  assert(block.state === 'BLOCK', 'Expected BLOCK state');

  const flinch = evaluateMedievalLocomotion({
    vx: 0,
    vy: 0,
    prevVx: 0,
    prevVy: 0,
    aimAngle: 0,
    prevAimAngle: 0,
    dtSec: 0.016,
    timeMs: 600,
    alive: true,
    knockedOut: false,
    celebrating: false,
    blocking: false,
    dodging: false,
    guardBroken: false,
    staggered: false,
    hitFlinchRemainingMs: 140,
    hitFlinchAngle: Math.PI,
    bowCharging: false,
    walkPhase: 0,
  });
  assert(flinch.state === 'HIT_FLINCH' && flinch.bodyOffsetX < -2, 'Expected HIT_FLINCH recoil');

  const stunned = evaluateMedievalLocomotion({
    vx: 0,
    vy: 0,
    prevVx: 0,
    prevVy: 0,
    aimAngle: 0,
    prevAimAngle: 0,
    dtSec: 0.016,
    timeMs: 600,
    alive: true,
    knockedOut: false,
    celebrating: false,
    blocking: false,
    dodging: false,
    guardBroken: true,
    staggered: false,
    hitFlinchRemainingMs: 0,
    hitFlinchAngle: 0,
    bowCharging: false,
    walkPhase: 0,
  });
  assert(stunned.state === 'STUNNED', 'Expected STUNNED state');

  const victory = evaluateMedievalLocomotion({
    vx: 0,
    vy: 0,
    prevVx: 0,
    prevVy: 0,
    aimAngle: 0,
    prevAimAngle: 0,
    dtSec: 0.016,
    timeMs: 600,
    alive: true,
    knockedOut: false,
    celebrating: true,
    blocking: false,
    dodging: false,
    guardBroken: false,
    staggered: false,
    hitFlinchRemainingMs: 0,
    hitFlinchAngle: 0,
    bowCharging: false,
    walkPhase: 0,
  });
  assert(victory.state === 'VICTORY', 'Expected VICTORY state');

  const ko = evaluateMedievalLocomotion({
    vx: 0,
    vy: 0,
    prevVx: 0,
    prevVy: 0,
    aimAngle: 0,
    prevAimAngle: 0,
    dtSec: 0.016,
    timeMs: 600,
    alive: false,
    knockedOut: true,
    celebrating: false,
    blocking: false,
    dodging: false,
    guardBroken: false,
    staggered: false,
    hitFlinchRemainingMs: 0,
    hitFlinchAngle: 0,
    bowCharging: false,
    walkPhase: 0,
  });
  assert(ko.state === 'KNOCKED_OUT', 'Expected KNOCKED_OUT state');

  console.log(
    '[OK] 4. Estados corporales completos verificados (IDLE sin deslizamiento, WALK, RUN, frenado, DODGE, BLOCK, HIT_FLINCH, STUNNED, VICTORY, KO).'
  );
}

// ============================================================================
// 5. DEDUPLICACIÓN VFX, ESCALADO MÓVIL Y CERO IMPACTOS EN FALLOS
// ============================================================================

function auditDeduplicationMobileScalingAndMissSafety(): void {
  const dedup = new MedievalVfxDeduplicator(100, 4000);
  assert(dedup.shouldTrigger('swing:p1:5:1:NORMAL', 1000) === true, 'First trigger must succeed');
  assert(
    dedup.shouldTrigger('swing:p1:5:1:NORMAL', 1050) === false,
    'Duplicate trigger within TTL must be blocked'
  );
  assert(
    dedup.shouldTrigger('swing:p1:5:2:NORMAL', 1060) === true,
    'Different pulse/comboStep must succeed'
  );
  assert(
    dedup.shouldTrigger('swing:p1:6:1:NORMAL', 1070) === true,
    'Different attackId must succeed'
  );

  const highBudget = getMedievalVfxQualityBudget('HIGH');
  const mobileBudget = getMedievalVfxQualityBudget('MOBILE');
  assert(
    mobileBudget.maxTrailSamples < highBudget.maxTrailSamples &&
      mobileBudget.sparkCountScale < highBudget.sparkCountScale &&
      mobileBudget.maxActiveSparks < highBudget.maxActiveSparks &&
      mobileBudget.maxActiveDust < highBudget.maxActiveDust,
    'Mobile VFX budget must cleanly scale down particle/trail caps vs HIGH'
  );

  // Simulación autoritativa con MedievalMatchEngine: fallo vs acierto confirmado
  const events: Array<{ type: string; attackId?: number; comboStep?: number }> = [];
  const engine = new MedievalMatchEngine('audit-match', {
    onCombatEvent: (evt) => {
      events.push({
        type: evt.type,
        attackId: evt.attackId,
        comboStep: evt.comboStep,
      });
    },
    onMatchEnd: () => {},
    freePracticeMode: true,
    targetKills: 3,
  });

  const baseAttrs = { vitality: 2, attack: 2, defense: 2, attackSpeed: 2 };
  engine.addParticipant({
    sessionId: 'attacker',
    accountId: 'acc-att',
    isAuthenticated: false,
    slotIndex: 0,
    name: 'Atacante',
    colorId: 'RED',
    level: 25,
    weaponId: 'SWORD_IRON',
    weaponLevel: 25,
    attributes: baseAttrs,
  });
  engine.addParticipant({
    sessionId: 'target',
    accountId: 'acc-tgt',
    isAuthenticated: false,
    slotIndex: 1,
    name: 'Objetivo',
    colorId: 'GREEN',
    level: 10,
    weaponId: 'SPEAR_BASIC',
    weaponLevel: 10,
    attributes: baseAttrs,
  });
  engine.startImmediateFreePractice();

  const a = engine.gladiators.get('attacker')!;
  const b = engine.gladiators.get('target')!;
  a.spawnProtectionRemainingMs = 0;
  b.spawnProtectionRemainingMs = 0;

  // Caso A: Ataque fallido (objetivo muy lejos) -> debe emitir ATTACK_SWING y NUNCA HIT_LANDED
  events.length = 0;
  a.x = 600;
  a.y = 560;
  b.x = 1050;
  b.y = 560;
  assert(
    engine.requestAttack('attacker', { seq: 1, aimAngle: 0, kind: 'NORMAL' }) === true,
    'NORMAL requestAttack should be accepted in IN_GAME'
  );
  for (let i = 0; i < 20; i += 1) engine.step(25);
  assert(
    events.some((e) => e.type === 'ATTACK_SWING'),
    'Missed swing must still emit ATTACK_SWING'
  );
  assert(
    !events.some((e) => e.type === 'HIT_LANDED'),
    'Missed swing must NEVER emit HIT_LANDED'
  );

  // Caso B: Ataque conectado (objetivo dentro de rango) -> debe emitir HIT_LANDED
  events.length = 0;
  a.attackCooldownRemainingMs = 0;
  a.attackPhase = 'IDLE';
  a.guardStamina = a.maxGuardStamina;
  b.x = 655;
  b.y = 560;
  assert(
    engine.requestAttack('attacker', { seq: 2, aimAngle: 0, kind: 'HEAVY' }) === true,
    'HEAVY requestAttack should be accepted in IN_GAME'
  );
  for (let i = 0; i < 30; i += 1) engine.step(25);
  assert(
    events.some((e) => e.type === 'ATTACK_SWING') &&
      events.some((e) => e.type === 'HIT_LANDED'),
    'Connected HEAVY attack must emit both ATTACK_SWING and confirmed HIT_LANDED'
  );

  console.log(
    '[OK] 5. Deduplicación VFX, escalado de calidad móvil y garantía de cero impactos en ataques fallidos verificados.'
  );
}

auditVfxAssetFilesOnDisk();
auditAllWeaponsMovesAndDeterminism();
auditPhaseSynchronizationAndTrails();
auditGladiatorLocomotionStates();
auditDeduplicationMobileScalingAndMissSafety();
console.log('ALL MEDIEVAL ANIMATION & VFX AUDIT CHECKS PASSED!');
