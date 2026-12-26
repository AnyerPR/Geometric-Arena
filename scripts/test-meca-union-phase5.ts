/**
 * SUITE AUTOMATIZADA — MECA UNION FASE 5 (Integración funcional en combate Supervivencia Offline)
 *
 * Verifica de forma determinista y sin depender de navegador:
 *  1. Modo Clásico vs comportamiento original (paridad 100 % en las 13 evoluciones).
 *  2. Los 4 chasis físicos: vida, escudo auxiliar, armadura, velocidad, aceleración, giro y radio 1:1.
 *  3. Todos los 18 componentes del catálogo (armas, propulsores, eléctricos, misiles, torretas, defensa, especial, universal).
 *  4. Armas multiproyectil (P = 1, 2, 3), dispersión simétrica y reparto entero determinista.
 *  5. Presupuesto compartido de armas <= 106 % de evoBaseDps (1 arma y 2 armas simultáneas en Vanguardia).
 *  6. Calor único por activación (no multiplicado por proyectiles) + acumulador de daño fraccionario
 *     con DAMAGE_CARRY_SCALE = 1_000_000 por (jugador, slotId) + cero daño gratuito al reiniciar.
 *  7. Torretas automáticas (Centinela=1, Drones Orbitales=2), Misiles teledirigidos (máx. 4 activos,
 *     guía, colisión única sin duplicados) y Sistemas Eléctricos (Tesla=1, Cadena<=3 objetivos distintos).
 *  8. Protección de Zona Segura, estado derrotado y pausa (cero disparos/impactos de subsistemas).
 *  9. Defensa en HealthSystem: armadura permanente, escudo auxiliar regenerable, topes DR (0.55 / 0.28)
 *     y compatibilidad sin interferencias con Escudo de Energía [ESPACIO] y Blindaje Temporal [1/2].
 * 10. Compatibilidad con las 13 evoluciones + [ESPACIO] + [1/2] + Orbes sin doble aplicación de multiplicadores.
 * 11. Cambio de diseño en vivo (Preset A -> Preset B -> Modo Clásico): sin residuos ni exploits de curación gratuita.
 * 12. Salida de partida, reinicio y aislamiento estricto de modos (PVP Clásico, PVP Online, Medieval, Online Coop intactos).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EVOLUTION_DEFINITIONS } from '../shared/config/EvolutionConfig';
import {
  MECA_CHASSIS_CATALOG,
  MECA_COMPONENT_CATALOG,
  MECA_GLOBAL_MAX_DR_NO_ENERGY_SHIELD,
  MECA_GLOBAL_MAX_DR_WITH_ENERGY_SHIELD,
  MECA_WEAPON_SHARED_DPS_CAP_RATIO,
} from '../shared/config/MecaCatalogConfig';
import {
  DAMAGE_CARRY_SCALE,
  computeEvolutionBaseDps,
} from '../shared/meca/MecaDamageMath';
import { NEUTRAL_COSMETIC_MODIFIERS } from '../shared/meca/MecaStatResolver';
import type { MecaPresetRecord } from '../shared/meca/MecaTypes';
import { HealthSystem } from '../src/game/systems/HealthSystem';
import {
  MecaOfflineCombatEngine,
  type MecaCombatTargetCandidate,
} from '../src/game/systems/MecaOfflineCombatEngine';
import { buildMecaRenderPlan } from '../src/game/rendering/MecaRenderer';

const ALL_CHASSIS_IDS = MECA_CHASSIS_CATALOG.map((c) => c.id);
const ALL_COMPONENT_IDS = MECA_COMPONENT_CATALOG.map((c) => c.id);

interface TestCase {
  readonly name: string;
  readonly run: () => void;
}

const tests: TestCase[] = [];
function registerTest(name: string, run: () => void): void {
  tests.push({ name, run });
}

function makePreset(
  id: string,
  chassisId: string,
  slots: { slotId: string; componentId: string }[]
): MecaPresetRecord {
  return {
    id,
    name: id,
    chassisId,
    slots,
    updatedAt: 1000,
  };
}

// =========================================================================
// 1. MODO CLÁSICO VS COMPORTAMIENTO ORIGINAL (13 EVOLUCIONES)
// =========================================================================
registerTest(
  '1. Modo Clásico preserva paridad 100 % en las 13 evoluciones (estadísticas, geometría y sin subsistemas)',
  () => {
    for (const evo of EVOLUTION_DEFINITIONS) {
      const engine = new MecaOfflineCombatEngine(evo, NEUTRAL_COSMETIC_MODIFIERS);
      const profile = engine.getProfile();
      assert.equal(profile.mecaActive, false);
      assert.equal(profile.renderMode, 'CLASSIC_EVOLUTION');
      assert.equal(profile.weaponMode, 'CLASSIC_EVOLUTION');
      assert.equal(profile.maxHealth, evo.maxHealth);
      assert.equal(profile.baseShield, 0);
      assert.equal(profile.armorDamageReduction, 0);
      assert.equal(profile.movement.maxSpeed, evo.movement.maxSpeed);
      assert.equal(profile.movement.acceleration, evo.movement.acceleration);
      assert.equal(profile.movement.hullTurnLerp, evo.movement.hullTurnLerp);
      assert.equal(profile.geometry.hullRadiusPx, evo.hull.radius);
      assert.equal(profile.geometry.collisionRadiusPx, evo.hull.radius);
      assert.equal(profile.mecaWeapons.length, 0);
      assert.equal(profile.activeSubsystems.length, 0);
      assert.equal(engine.isMecaWeaponOverrideActive(), false);
      assert.equal(engine.getActiveTurrets().length, 0);
      assert.equal(engine.getActiveMissiles().length, 0);
    }
  }
);

// =========================================================================
// 2. LOS 4 CHASIS FÍSICOS (ESTADÍSTICAS ESTRUCTURALES Y RADIO 1:1)
// =========================================================================
registerTest(
  '2. Los 4 chasis aplican sus estadísticas estructurales y mantienen radio visual === colisión 1:1',
  () => {
    const evo = EVOLUTION_DEFINITIONS[0]; // vanguard-hex-mk1 (100 HP, 240 speed, r=21)
    const radii = new Map<string, number>();

    for (const chassis of MECA_CHASSIS_CATALOG) {
      const engine = new MecaOfflineCombatEngine(evo, NEUTRAL_COSMETIC_MODIFIERS);
      const preset = makePreset(`preset-${chassis.id}`, chassis.id, []);
      const { profile } = engine.applyConfiguration({
        evolution: evo,
        preset,
        cosmetics: NEUTRAL_COSMETIC_MODIFIERS,
        temporal: {},
        ownedChassisIds: ALL_CHASSIS_IDS,
        ownedComponentIds: ALL_COMPONENT_IDS,
        enforceOwnership: true,
      });

      assert.equal(profile.mecaActive, true);
      assert.equal(profile.chassisId, chassis.id);
      assert.equal(profile.weaponMode, 'CLASSIC_EVOLUTION');
      assert.equal(
        profile.geometry.hullRadiusPx,
        profile.geometry.collisionRadiusPx
      );
      radii.set(chassis.id, profile.geometry.collisionRadiusPx);

      const renderPlan = buildMecaRenderPlan(profile, { evolution: evo });
      assert.equal(renderPlan.renderMode, 'MECA_MODULAR');
      assert.equal(renderPlan.hullRadiusPx, renderPlan.collisionRadiusPx);
      assert.equal(renderPlan.collisionRadiusPx, profile.geometry.collisionRadiusPx);
    }

    // Strider (19) < Vanguard (22) < Hex (23) < Bastion (26)
    assert.ok(
      radii.get('chassis-strider-light')! < radii.get('chassis-vanguard-core')!
    );
    assert.ok(
      radii.get('chassis-vanguard-core')! < radii.get('chassis-hex-engineer')!
    );
    assert.ok(
      radii.get('chassis-hex-engineer')! < radii.get('chassis-bastion-heavy')!
    );
  }
);

// =========================================================================
// 3. TODOS LOS 18 COMPONENTES DEL CATÁLOGO (EFECTO REAL VERIFICABLE)
// =========================================================================
registerTest(
  '3. Los 18 componentes del catálogo se instalan y producen efectos reales medibles en combate offline',
  () => {
    const evo = EVOLUTION_DEFINITIONS[0];
    const verifiedComponentIds = new Set<string>();

    // Helper para probar un componente en un chasis compatible
    for (const comp of MECA_COMPONENT_CATALOG) {
      const chassis = MECA_CHASSIS_CATALOG.find((c) =>
        c.slots.some(
          (s) =>
            s.slotType === comp.slotType ||
            (s.slotType === 'UNIVERSAL' && comp.allowedInUniversalSlot)
        )
      );
      assert.ok(chassis, `No se encontró chasis compatible para ${comp.id}`);
      const slot = chassis.slots.find(
        (s) =>
          s.slotType === comp.slotType ||
          (s.slotType === 'UNIVERSAL' && comp.allowedInUniversalSlot)
      )!;

      const engine = new MecaOfflineCombatEngine(evo, NEUTRAL_COSMETIC_MODIFIERS);
      const baseRes = engine.applyConfiguration({
        evolution: evo,
        preset: makePreset('base-empty', chassis.id, []),
        cosmetics: NEUTRAL_COSMETIC_MODIFIERS,
        temporal: {},
        ownedChassisIds: ALL_CHASSIS_IDS,
        ownedComponentIds: ALL_COMPONENT_IDS,
        enforceOwnership: true,
      });
      const withCompRes = engine.applyConfiguration({
        evolution: evo,
        preset: makePreset(`p-comp-${verifiedComponentIds.size + 1}`, chassis.id, [
          { slotId: slot.slotId, componentId: comp.id },
        ]),
        cosmetics: NEUTRAL_COSMETIC_MODIFIERS,
        temporal: {},
        ownedChassisIds: ALL_CHASSIS_IDS,
        ownedComponentIds: ALL_COMPONENT_IDS,
        enforceOwnership: true,
      });

      const baseP = baseRes.profile;
      const compP = withCompRes.profile;
      assert.equal(compP.mecaActive, true);

      if (comp.slotType === 'WEAPON') {
        assert.equal(compP.weaponMode, 'MECA_OVERRIDE');
        assert.equal(compP.mecaWeapons.length, 1);
        assert.equal(compP.mecaWeapons[0].componentId, comp.id);
      } else if (comp.slotType === 'THRUSTER') {
        assert.ok(compP.movement.maxSpeed > baseP.movement.maxSpeed);
        assert.ok(compP.movement.acceleration > baseP.movement.acceleration);
      } else if (
        comp.slotType === 'ELECTRIC' ||
        comp.slotType === 'MISSILE' ||
        comp.slotType === 'TURRET'
      ) {
        assert.ok(
          compP.activeSubsystems.some((s) => s.componentId === comp.id)
        );
      } else if (comp.id === 'comp-defense-reactive-plates') {
        assert.ok(compP.maxHealth > baseP.maxHealth);
        assert.ok(compP.armorDamageReduction > baseP.armorDamageReduction);
      } else if (comp.id === 'comp-defense-aux-shield') {
        assert.ok(compP.baseShield > baseP.baseShield);
      } else if (comp.id === 'comp-special-cryo-sink') {
        assert.ok(
          compP.thermal.coolingRatePerSecond >
            baseP.thermal.coolingRatePerSecond
        );
        assert.ok(compP.appliedDeltas.heatPct < 0);
      } else if (comp.id === 'comp-special-cadence-amp') {
        assert.ok(compP.appliedDeltas.damagePct > 0);
        assert.ok(compP.appliedDeltas.fireRatePct > 0);
      } else if (comp.id === 'comp-universal-capacitor-core') {
        assert.ok(compP.baseShield > baseP.baseShield);
        assert.ok(
          compP.thermal.coolingRatePerSecond >
            baseP.thermal.coolingRatePerSecond
        );
      } else if (comp.id === 'comp-universal-stabilizer-matrix') {
        assert.ok(compP.maxHealth > baseP.maxHealth);
        assert.ok(compP.movement.maxSpeed > baseP.movement.maxSpeed);
        assert.ok(compP.appliedDeltas.damagePct > 0);
      }

      verifiedComponentIds.add(comp.id);
    }

    assert.equal(verifiedComponentIds.size, 18);
  }
);

// =========================================================================
// 4 & 5. ARMAS MULTIPROYECTIL (P=1,2,3) Y PRESUPUESTO COMPARTIDO <= 106%
// =========================================================================
registerTest(
  '4-5. Armas multiproyectil (P=1,2,3), dispersión simétrica y presupuesto compartido <= 106 % con 1 y 2 armas',
  () => {
    const evo = EVOLUTION_DEFINITIONS[0];
    const evoBaseDps = computeEvolutionBaseDps(evo);

    // 4a. Dispersión 3 proyectiles (comp-weapon-kinetic-scatter)
    const engineScatter = new MecaOfflineCombatEngine(evo);
    engineScatter.applyConfiguration({
      evolution: evo,
      preset: makePreset('scatter-test', 'chassis-vanguard-core', [
        { slotId: 'vanguard-w1', componentId: 'comp-weapon-kinetic-scatter' },
      ]),
      cosmetics: NEUTRAL_COSMETIC_MODIFIERS,
      temporal: {},
      ownedChassisIds: ALL_CHASSIS_IDS,
      ownedComponentIds: ALL_COMPONENT_IDS,
      enforceOwnership: true,
    });
    const scatterActivations = engineScatter.stepPrimaryMecaWeapons({
      isFirePressed: true,
      canFireThermally: true,
      playerPosition: { x: 2100, y: 2100 },
      aimAngleRad: 0,
      currentTimeMs: 1000,
    });
    assert.equal(scatterActivations.length, 1);
    const scatterCmd = scatterActivations[0];
    assert.equal(scatterCmd.projectiles.length, 3);
    assert.equal(
      scatterCmd.projectiles.reduce((s, p) => s + p.damage, 0),
      scatterCmd.totalActivationDamage
    );
    // Simetría izquierda/derecha en ángulos y daños
    assert.ok(
      Math.abs(
        scatterCmd.projectiles[0].directionAngleRad +
          scatterCmd.projectiles[2].directionAngleRad
      ) < 1e-9
    );
    assert.equal(
      scatterCmd.projectiles[0].damage,
      scatterCmd.projectiles[2].damage
    );

    // 5. Doble arma simultánea en Vanguardia: suma DPS base teórico <= 1.06 * evoBaseDps
    const engineDual = new MecaOfflineCombatEngine(evo);
    const { profile: dualProfile } = engineDual.applyConfiguration({
      evolution: evo,
      preset: makePreset('dual-vanguard', 'chassis-vanguard-core', [
        { slotId: 'vanguard-w1', componentId: 'comp-weapon-twin-pulse' },
        { slotId: 'vanguard-w2', componentId: 'comp-weapon-heavy-rail' },
      ]),
      cosmetics: NEUTRAL_COSMETIC_MODIFIERS,
      temporal: {},
      ownedChassisIds: ALL_CHASSIS_IDS,
      ownedComponentIds: ALL_COMPONENT_IDS,
      enforceOwnership: true,
    });
    assert.equal(dualProfile.mecaWeapons.length, 2);
    assert.ok(dualProfile.sharedWeaponBudgetFactor < 1);
    assert.ok(
      dualProfile.totalTheoreticalMecaWeaponBaseDps <=
        evoBaseDps * MECA_WEAPON_SHARED_DPS_CAP_RATIO + 1e-9
    );

    // Verificar ambos disparos en el mismo tick producen 2 activaciones (2 + 1 = 3 proyectiles)
    const dualActs = engineDual.stepPrimaryMecaWeapons({
      isFirePressed: true,
      canFireThermally: true,
      playerPosition: { x: 2100, y: 2100 },
      aimAngleRad: 0,
      currentTimeMs: 2000,
    });
    assert.equal(dualActs.length, 2);
    assert.equal(dualActs[0].projectiles.length, 2); // Twin Pulse
    assert.equal(dualActs[1].projectiles.length, 1); // Heavy Rail
  }
);

// =========================================================================
// 6. CALOR ÚNICO POR ACTIVACIÓN Y ACUMULADOR DE DAÑO (SCALE = 1_000_000)
// =========================================================================
registerTest(
  '6. Calor único por activación y acumulador de daño fraccionario (DAMAGE_CARRY_SCALE = 1_000_000) sin ganancia al reiniciar',
  () => {
    const evo = EVOLUTION_DEFINITIONS[0];
    const engine = new MecaOfflineCombatEngine(evo);
    assert.equal(engine.getDamageCarryScale(), 1_000_000);
    assert.equal(DAMAGE_CARRY_SCALE, 1_000_000);

    const { profile } = engine.applyConfiguration({
      evolution: evo,
      preset: makePreset('carry-test', 'chassis-vanguard-core', [
        { slotId: 'vanguard-w1', componentId: 'comp-weapon-twin-pulse' },
      ]),
      cosmetics: NEUTRAL_COSMETIC_MODIFIERS,
      temporal: {},
      ownedChassisIds: ALL_CHASSIS_IDS,
      ownedComponentIds: ALL_COMPONENT_IDS,
      enforceOwnership: true,
    });

    const weapon = profile.mecaWeapons[0];
    const expectedHeatPerActivation = weapon.heatPerFireEvent;
    let totalApplied = 0;
    let totalRaw = 0;
    let totalHeatEvents = 0;
    const activationsTarget = 200;

    for (let i = 0; i < activationsTarget; i += 1) {
      const t = 1000 + i * (weapon.finalCooldownMs + 5);
      const acts = engine.stepPrimaryMecaWeapons({
        isFirePressed: true,
        canFireThermally: true,
        playerPosition: { x: 2100, y: 2100 },
        aimAngleRad: 0,
        currentTimeMs: t,
      });
      assert.equal(acts.length, 1);
      const cmd = acts[0];
      // Calor reportado una sola vez por activación (aunque P = 2)
      assert.equal(cmd.projectiles.length, 2);
      assert.equal(cmd.heatPerFireEvent, expectedHeatPerActivation);
      totalHeatEvents += 1;
      totalApplied += cmd.totalActivationDamage;
      totalRaw += cmd.rawActivationDamage;
    }

    assert.equal(totalHeatEvents, activationsTarget);
    const carryState = engine.getWeaponCarryState('vanguard-w1');
    assert.ok(carryState);
    assert.equal(carryState.shotIndex, activationsTarget);
    assert.ok(
      carryState.damageCarryScaled >= 0 &&
        carryState.damageCarryScaled < DAMAGE_CARRY_SCALE
    );
    const carryPts = carryState.damageCarryScaled / DAMAGE_CARRY_SCALE;
    // Conservación exacta: applied + carry ≈ sum(raw) dentro de cota rigurosa < 0.001
    assert.ok(Math.abs(totalApplied + carryPts - totalRaw) < 0.001);

    // Reinicio: descarta carry pendiente (< 1) y NO concede daño gratuito
    engine.resetForNewMatchOrCleanup();
    assert.equal(engine.getWeaponCarryState('vanguard-w1'), null);
    assert.equal(engine.getMecaShotsTriggeredCount(), 0);
  }
);

// =========================================================================
// 7. TORRETAS, DRONES ORBITALES, MISILES TELEDIRIGIDOS Y ARCOS ELÉCTRICOS
// =========================================================================
registerTest(
  '7. Subsistemas autónomos: Centinela (1), Drones Orbitales (2), Misiles (<=4, colisión única) y Arcos Eléctricos (1 y cadena <=3)',
  () => {
    const evo = EVOLUTION_DEFINITIONS[0];
    const engine = new MecaOfflineCombatEngine(evo);
    const preset = makePreset('hex-subsystems', 'chassis-hex-engineer', [
      { slotId: 'engineer-tur1', componentId: 'comp-turret-orbital-drone' },
      { slotId: 'engineer-u1', componentId: 'comp-missile-tactical-salvo' },
      { slotId: 'engineer-e1', componentId: 'comp-electric-chain-capacitor' },
    ]);

    engine.applyConfiguration(
      {
        evolution: evo,
        preset,
        cosmetics: NEUTRAL_COSMETIC_MODIFIERS,
        temporal: {},
        ownedChassisIds: ALL_CHASSIS_IDS,
        ownedComponentIds: ALL_COMPONENT_IDS,
        enforceOwnership: true,
      },
      { x: 1000, y: 1000 },
      0
    );

    // 2 drones orbitales exactos
    assert.equal(engine.getActiveTurrets().length, 2);
    assert.ok(engine.getActiveTurrets().every((t) => t.isOrbitalDrone));

    const targets: MecaCombatTargetCandidate[] = [
      { id: 'enemy-1', kind: 'ENEMY', x: 1120, y: 1000, radius: 22 },
      { id: 'enemy-2', kind: 'ENEMY', x: 1200, y: 1030, radius: 22 },
      { id: 'enemy-3', kind: 'ENEMY', x: 1270, y: 1010, radius: 22 },
      { id: 'enemy-4', kind: 'ENEMY', x: 1340, y: 1010, radius: 22 },
    ];

    // Tick inicial: dispara 1 dron (hitsPerActivation=1), lanza 4 misiles (cap=4), descarga arco a 3 objetivos distintos
    const firstStep = engine.stepAutonomousSubsystems({
      deltaMs: 16,
      currentTimeMs: 1000,
      playerPosition: { x: 1000, y: 1000 },
      hullRotationRad: 0,
      isPlayerDefeated: false,
      isPlayerInsideSafeZone: false,
      isPaused: false,
      targets,
      arenaWidth: 4200,
      arenaHeight: 4200,
    });

    const turretHits = firstStep.damageHits.filter(
      (h) => h.sourceKind === 'AUTO_TURRET'
    );
    const electricHits = firstStep.damageHits.filter(
      (h) => h.sourceKind === 'ELECTRIC_ARC'
    );
    assert.equal(turretHits.length, 1);
    assert.equal(electricHits.length, 3);
    // Los 3 objetivos alcanzados por la cadena eléctrica deben ser distintos
    assert.equal(new Set(electricHits.map((h) => h.targetId)).size, 3);
    assert.equal(firstStep.missilesLaunched, 4);
    assert.equal(engine.getActiveMissiles().length, 4);

    // Simular vuelo de misiles hasta que impacten y verificar consumo único (sin duplicar hits)
    const missileHitKeys = new Set<string>();
    let totalMissileHits = 0;
    for (let step = 1; step <= 80; step += 1) {
      const t = 1000 + step * 30;
      const out = engine.stepAutonomousSubsystems({
        deltaMs: 30,
        currentTimeMs: t,
        playerPosition: { x: 1000, y: 1000 },
        hullRotationRad: 0,
        isPlayerDefeated: false,
        isPlayerInsideSafeZone: false,
        isPaused: false,
        targets,
        arenaWidth: 4200,
        arenaHeight: 4200,
      });
      // Límite estricto de entidades activas de misiles <= 4 en todo instante
      assert.ok(engine.getActiveMissiles().length <= 4);
      for (const hit of out.damageHits) {
        if (hit.sourceKind === 'HOMING_MISSILE') {
          assert.equal(
            missileHitKeys.has(hit.hitKey),
            false,
            'Misil no debe impactar dos veces'
          );
          missileHitKeys.add(hit.hitKey);
          totalMissileHits += 1;
        }
      }
    }
    assert.ok(totalMissileHits >= 4, 'Los 4 misiles deben impactar objetivos');

    // Verificar Centinela Láser (1 entidad) y Arco Tesla (1 objetivo)
    engine.applyConfiguration(
      {
        evolution: evo,
        preset: makePreset('hex-sentinel-tesla', 'chassis-hex-engineer', [
          { slotId: 'engineer-tur1', componentId: 'comp-turret-laser-sentinel' },
          { slotId: 'engineer-e1', componentId: 'comp-electric-tesla-arc' },
        ]),
        cosmetics: NEUTRAL_COSMETIC_MODIFIERS,
        temporal: {},
        ownedChassisIds: ALL_CHASSIS_IDS,
        ownedComponentIds: ALL_COMPONENT_IDS,
        enforceOwnership: true,
      },
      { x: 1000, y: 1000 },
      5000
    );
    assert.equal(engine.getActiveTurrets().length, 1);
    assert.equal(engine.getActiveTurrets()[0].isOrbitalDrone, false);

    const teslaStep = engine.stepAutonomousSubsystems({
      deltaMs: 16,
      currentTimeMs: 5100,
      playerPosition: { x: 1000, y: 1000 },
      hullRotationRad: 0,
      isPlayerDefeated: false,
      isPlayerInsideSafeZone: false,
      isPaused: false,
      targets,
      arenaWidth: 4200,
      arenaHeight: 4200,
    });
    assert.equal(
      teslaStep.damageHits.filter((h) => h.sourceKind === 'ELECTRIC_ARC').length,
      1
    );
    assert.equal(
      teslaStep.damageHits.filter((h) => h.sourceKind === 'AUTO_TURRET').length,
      1
    );
  }
);

// =========================================================================
// 8. ZONA SEGURA, PAUSA Y DERROTA BLOQUEAN SUBSISTEMAS AUTÓNOMOS
// =========================================================================
registerTest(
  '8. Zona Segura, pausa y estado derrotado impiden ataques de subsistemas autónomos',
  () => {
    const evo = EVOLUTION_DEFINITIONS[0];
    const engine = new MecaOfflineCombatEngine(evo);
    engine.applyConfiguration(
      {
        evolution: evo,
        preset: makePreset('safezone-test', 'chassis-hex-engineer', [
          { slotId: 'engineer-tur1', componentId: 'comp-turret-laser-sentinel' },
          { slotId: 'engineer-u1', componentId: 'comp-missile-micro-homing' },
          { slotId: 'engineer-e1', componentId: 'comp-electric-tesla-arc' },
        ]),
        cosmetics: NEUTRAL_COSMETIC_MODIFIERS,
        temporal: {},
        ownedChassisIds: ALL_CHASSIS_IDS,
        ownedComponentIds: ALL_COMPONENT_IDS,
        enforceOwnership: true,
      },
      { x: 2100, y: 2100 },
      0
    );

    const targets: MecaCombatTargetCandidate[] = [
      { id: 'enemy-near', kind: 'ENEMY', x: 2220, y: 2100, radius: 22 },
    ];

    // Dentro de Zona Segura -> 0 disparos, 0 misiles
    const inSafe = engine.stepAutonomousSubsystems({
      deltaMs: 16,
      currentTimeMs: 1000,
      playerPosition: { x: 2100, y: 2100 },
      hullRotationRad: 0,
      isPlayerDefeated: false,
      isPlayerInsideSafeZone: true,
      isPaused: false,
      targets,
      arenaWidth: 4200,
      arenaHeight: 4200,
    });
    assert.equal(inSafe.damageHits.length, 0);
    assert.equal(inSafe.missilesLaunched, 0);

    // En pausa -> 0 disparos
    const paused = engine.stepAutonomousSubsystems({
      deltaMs: 16,
      currentTimeMs: 2000,
      playerPosition: { x: 1000, y: 1000 },
      hullRotationRad: 0,
      isPlayerDefeated: false,
      isPlayerInsideSafeZone: false,
      isPaused: true,
      targets: [{ id: 'e2', kind: 'ENEMY', x: 1120, y: 1000, radius: 22 }],
      arenaWidth: 4200,
      arenaHeight: 4200,
    });
    assert.equal(paused.damageHits.length, 0);

    // Derrotado -> 0 disparos
    const defeated = engine.stepAutonomousSubsystems({
      deltaMs: 16,
      currentTimeMs: 3000,
      playerPosition: { x: 1000, y: 1000 },
      hullRotationRad: 0,
      isPlayerDefeated: true,
      isPlayerInsideSafeZone: false,
      isPaused: false,
      targets: [{ id: 'e2', kind: 'ENEMY', x: 1120, y: 1000, radius: 22 }],
      arenaWidth: 4200,
      arenaHeight: 4200,
    });
    assert.equal(defeated.damageHits.length, 0);
  }
);

// =========================================================================
// 9. HEALTHSYSTEM: ARMADURA DR (TOPES 0.55 / 0.28), ESCUDO AUXILIAR Y REGENERACIÓN
// =========================================================================
registerTest(
  '9. HealthSystem aplica armadura MECA, tope DR 0.55/0.28, escudo auxiliar regenerable e independencia con Escudo [ESPACIO]',
  () => {
    const health = new HealthSystem(200);
    health.setArmorDamageReduction(0.18);
    health.setMecaAuxShieldMax(40, { fillToMax: true });
    assert.equal(health.getMecaAuxShieldCurrent(), 40);

    // Daño 100 con 18% armadura -> 82 -> 40 absorbido por escudo auxiliar MECA, 42 al HP (200 -> 158)
    const hit1 = health.applyExternalProjectileDamage('p1', 'Enemigo', 100);
    assert.equal(hit1.absorbedByShield, 40);
    assert.equal(hit1.damageApplied, 42);
    assert.equal(health.getCurrentHp(), 158);
    assert.equal(health.getMecaAuxShieldCurrent(), 0);

    // Regeneración del escudo auxiliar tras espera fuera de combate (> 4200 ms)
    for (let i = 0; i < 45; i += 1) {
      health.stepMecaAuxShieldRegen(100); // 4500 ms -> supera retardo 4200 ms
    }
    for (let i = 0; i < 60; i += 1) {
      health.stepMecaAuxShieldRegen(100); // +6000 ms de recarga
    }
    assert.equal(health.getMecaAuxShieldCurrent(), 40);

    // Verificar tope combinado DR <= 0.55 sin Escudo de Energía [ESPACIO]
    const hCapNoShield = new HealthSystem(1000);
    hCapNoShield.setArmorDamageReduction(0.18);
    hCapNoShield.setTemporalDamageReduction(0.5); // 0.18 + 0.50 = 0.68 -> debe acotarse a 0.55
    const hitNoShield = hCapNoShield.applyExternalProjectileDamage(
      'p2',
      'Jefe',
      100
    );
    assert.equal(
      hitNoShield.damageApplied,
      Math.round(100 * (1 - MECA_GLOBAL_MAX_DR_NO_ENERGY_SHIELD))
    );

    // Verificar tope combinado DR <= 0.28 cuando Escudo de Energía [ESPACIO] está activo
    const hCapWithShield = new HealthSystem(1000);
    hCapWithShield.setArmorDamageReduction(0.18);
    hCapWithShield.setTemporalDamageReduction(0.4); // 0.58 -> acotado a 0.28 sobre el desborde
    hCapWithShield.activateEnergyShield(20);
    const hitWithShield = hCapWithShield.applyExternalProjectileDamage(
      'p3',
      'Jefe',
      120
    );
    // 20 absorbido por Escudo [ESPACIO], 100 sobrante * (1 - 0.28) = 72
    assert.equal(hitWithShield.absorbedByShield, 20);
    assert.equal(
      hitWithShield.damageApplied,
      Math.round(100 * (1 - MECA_GLOBAL_MAX_DR_WITH_ENERGY_SHIELD))
    );
  }
);

// =========================================================================
// 10. EVOLUCIONES (13) + HABILIDADES + ORBES SIN DOBLE MULTIPLICACIÓN
// =========================================================================
registerTest(
  '10. Las 13 evoluciones escalan armas MECA y conservan habilidades originales sin duplicar multiplicadores',
  () => {
    const preset = makePreset('evo-scale', 'chassis-vanguard-core', [
      { slotId: 'vanguard-w1', componentId: 'comp-weapon-heavy-rail' },
      { slotId: 'vanguard-s1', componentId: 'comp-special-cadence-amp' },
    ]);
    const cosmetics = {
      bonusMaxHp: 15,
      damageMultiplier: 1.05,
      speedMultiplier: 1.04,
      heatMultiplier: 0.95,
      fireRateMultiplier: 1.05,
      projectileSpeedMultiplier: 1.06,
      bonusShield: 0,
    };
    const temporal = {
      damageMultiplier: 1.25, // ej. Orbe Potencia
      fireRateMultiplier: 1.35, // ej. Sobrecarga Cinética
      speedMultiplier: 1.3,
      heatMultiplier: 0.5,
      coolingMultiplier: 1,
    };

    let prevEvoBaseDps = 0;
    for (const evo of EVOLUTION_DEFINITIONS) {
      const engine = new MecaOfflineCombatEngine(evo, cosmetics);
      const { profile } = engine.applyConfiguration({
        evolution: evo,
        preset,
        cosmetics,
        temporal,
        ownedChassisIds: ALL_CHASSIS_IDS,
        ownedComponentIds: ALL_COMPONENT_IDS,
        enforceOwnership: true,
      });

      // Habilidades originales de evolución intactas
      assert.deepEqual(profile.specialAbilities, evo.specialAbilities);

      // Comprobar fórmula exacta sin doble multiplicación en rawActivationDamage
      const w = profile.mecaWeapons[0];
      const expectedRaw =
        w.weaponBaseDps *
        (w.baseCooldownMs / 1000) *
        (1 + profile.appliedDeltas.damagePct) *
        cosmetics.damageMultiplier *
        temporal.damageMultiplier;
      assert.ok(Math.abs(w.rawActivationDamage - expectedRaw) < 1e-9);
      assert.ok(profile.evoBaseDps >= prevEvoBaseDps || evo.requiredLevel <= 5);
      prevEvoBaseDps = profile.evoBaseDps;
    }
  }
);

// =========================================================================
// 11. CAMBIO DE DISEÑO EN VIVO (PRESET A -> PRESET B -> CLÁSICO) SIN RESIDUOS NI EXPLOIT HP
// =========================================================================
registerTest(
  '11. Cambio de diseño en vivo y regreso a Modo Clásico limpia entidades, stats y bloquea curación gratuita',
  () => {
    const evo = EVOLUTION_DEFINITIONS[0]; // 100 HP
    const engine = new MecaOfflineCombatEngine(evo);
    const health = new HealthSystem(evo.maxHealth);

    // Equipar Preset A (Bastión Pesado + Placas Reactivas + Escudo Auxiliar + Misiles + Torreta)
    const presetA = makePreset('bastion-tank', 'chassis-bastion-heavy', [
      { slotId: 'bastion-w1', componentId: 'comp-weapon-heavy-rail' },
      { slotId: 'bastion-d1', componentId: 'comp-defense-reactive-plates' },
      { slotId: 'bastion-m1', componentId: 'comp-missile-tactical-salvo' },
      { slotId: 'bastion-tur1', componentId: 'comp-turret-orbital-drone' },
      { slotId: 'bastion-u1', componentId: 'comp-universal-capacitor-core' },
    ]);

    const resA = engine.applyConfiguration(
      {
        evolution: evo,
        preset: presetA,
        cosmetics: NEUTRAL_COSMETIC_MODIFIERS,
        temporal: {},
        ownedChassisIds: ALL_CHASSIS_IDS,
        ownedComponentIds: ALL_COMPONENT_IDS,
        enforceOwnership: true,
      },
      { x: 1000, y: 1000 },
      0
    );
    health.applyResolvedMaxHealth(resA.profile.maxHealth, {
      grantIncreaseAsHeal: true,
    });
    health.setArmorDamageReduction(resA.profile.armorDamageReduction);
    health.setMecaAuxShieldMax(resA.profile.baseShield, { fillToMax: true });

    // Generar misiles en vuelo y daño sufrido
    engine.stepAutonomousSubsystems({
      deltaMs: 16,
      currentTimeMs: 1000,
      playerPosition: { x: 1000, y: 1000 },
      hullRotationRad: 0,
      isPlayerDefeated: false,
      isPlayerInsideSafeZone: false,
      isPaused: false,
      targets: [{ id: 'e1', kind: 'ENEMY', x: 1200, y: 1000, radius: 22 }],
      arenaWidth: 4200,
      arenaHeight: 4200,
    });
    assert.equal(engine.getActiveTurrets().length, 2);
    assert.equal(engine.getActiveMissiles().length, 4);

    health.applySelfInflictedDamage('Prueba', 60);
    const hpAfterDamage = health.getCurrentHp();

    // Cambiar a Preset B (Strider Ligero) en vivo: NO debe quedar ningún misil ni dron de Preset A
    const presetB = makePreset('strider-fast', 'chassis-strider-light', [
      { slotId: 'strider-w1', componentId: 'comp-weapon-plasma-stream' },
      { slotId: 'strider-t1', componentId: 'comp-thruster-overdrive' },
    ]);
    const resB = engine.applyConfiguration(
      {
        evolution: evo,
        preset: presetB,
        cosmetics: NEUTRAL_COSMETIC_MODIFIERS,
        temporal: {},
        ownedChassisIds: ALL_CHASSIS_IDS,
        ownedComponentIds: ALL_COMPONENT_IDS,
        enforceOwnership: true,
      },
      { x: 1000, y: 1000 },
      2000
    );
    assert.equal(resB.presetChanged, true);
    assert.equal(engine.getActiveTurrets().length, 0);
    assert.equal(engine.getActiveMissiles().length, 0);

    health.applyResolvedMaxHealth(resB.profile.maxHealth, {
      grantIncreaseAsHeal: false,
    });
    health.setArmorDamageReduction(resB.profile.armorDamageReduction);
    health.setMecaAuxShieldMax(resB.profile.baseShield, { fillToMax: false });
    const hpInStrider = health.getCurrentHp();
    assert.ok(hpInStrider <= resB.profile.maxHealth);
    assert.equal(health.getMecaAuxShieldMax(), 0);
    assert.equal(health.getMecaAuxShieldCurrent(), 0);

    // Volver a Preset A en vivo: NO debe curar al jugador (anti-exploit de alternancia de chasis)
    const resABack = engine.applyConfiguration(
      {
        evolution: evo,
        preset: presetA,
        cosmetics: NEUTRAL_COSMETIC_MODIFIERS,
        temporal: {},
        ownedChassisIds: ALL_CHASSIS_IDS,
        ownedComponentIds: ALL_COMPONENT_IDS,
        enforceOwnership: true,
      },
      { x: 1000, y: 1000 },
      3000
    );
    health.applyResolvedMaxHealth(resABack.profile.maxHealth, {
      grantIncreaseAsHeal: false,
    });
    assert.equal(
      health.getCurrentHp(),
      hpInStrider,
      'Cambiar de diseño en vivo nunca debe regalar curación'
    );
    assert.ok(health.getCurrentHp() <= hpAfterDamage);

    // Regresar a Modo Clásico (preset = null): 0 residuos
    const resClassic = engine.applyConfiguration(
      {
        evolution: evo,
        preset: null,
        cosmetics: NEUTRAL_COSMETIC_MODIFIERS,
        temporal: {},
      },
      { x: 1000, y: 1000 },
      4000
    );
    assert.equal(resClassic.profile.mecaActive, false);
    assert.equal(engine.getActiveTurrets().length, 0);
    assert.equal(engine.getActiveMissiles().length, 0);
    assert.equal(engine.getWeaponCarryState('bastion-w1'), null);
    assert.equal(resClassic.profile.maxHealth, evo.maxHealth);
    assert.equal(resClassic.profile.geometry.collisionRadiusPx, evo.hull.radius);
  }
);

// =========================================================================
// 12. AISLAMIENTO ESTRICTO DE MODOS PROTEGIDOS (PVP, MEDIEVAL, ONLINE COOP)
// =========================================================================
registerTest(
  '12. Aislamiento de modos: PVP Clásico, PVP Online, Medieval y Online Coop no importan el motor de combate offline MECA',
  () => {
    const protectedFiles = [
      'src/game/scenes/PvpArenaScene.ts',
      'src/game/scenes/MedievalArenaScene.ts',
      'src/game/scenes/OnlineArenaScene.ts',
      'shared/config/EvolutionConfig.ts',
      'shared/config/WeaponHeatConfig.ts',
      'server/schema/ArenaRoomState.ts',
      'server/schema/PvpRoomState.ts',
      'server/schema/MedievalRoomState.ts',
      'shared/protocol/GameProtocol.ts',
    ];

    const rootDir = process.cwd();
    for (const rel of protectedFiles) {
      const fullPath = path.join(rootDir, rel);
      assert.ok(fs.existsSync(fullPath), `Archivo protegido esperado: ${rel}`);
      const content = fs.readFileSync(fullPath, 'utf8');
      assert.equal(
        content.includes('MecaOfflineCombatEngine'),
        false,
        `${rel} no debe referenciar MecaOfflineCombatEngine`
      );
      assert.equal(
        content.includes('MecaOfflineSubsystemRenderer'),
        false,
        `${rel} no debe referenciar MecaOfflineSubsystemRenderer`
      );
    }
  }
);

let passed = 0;
let failed = 0;

for (const tc of tests) {
  try {
    tc.run();
    passed += 1;
    console.log(`PASS: ${tc.name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL: ${tc.name}`);
    console.error(err);
  }
}

console.log(
  `\nMECA UNION Fase 5 — Resumen: ${passed}/${tests.length} pruebas superadas (${failed} fallos).`
);

if (failed > 0) {
  process.exit(1);
}
