/**
 * SUITE DE VERIFICACIÓN — MERCADO MECA VISUAL (ETAPA 7)
 *
 * Comprueba:
 * 1. Cobertura visual completa de 22/22 elementos (4 chasis + 18 componentes) en miniaturas y MecaRenderer.
 * 2. Inmutabilidad estricta durante la previsualización (0 escrituras en storage, inventario, presets y Estelas intactos).
 * 3. Chasis y componentes compatibles, ranura Universal e incompatibles / descarte en cambio de chasis.
 * 4. Reemplazo temporal de componentes (ranura destino y pieza reemplazada identificados explícitamente).
 * 5. Sobrecarga energética (configuración marcada inválida, projectedProfile = null, sin aceptar fallback clásico).
 * 6. Comparación de estadísticas reales contra `resolveMecaCombatProfile` y `compareMecaProfiles`, incluyendo
 *    polaridad invertida del calor, subsistemas activos y desglose sin promedios con múltiples armas.
 * 7. Diferencias entre Modo Clásico y MECA con chasis de muestra y divulgación explícita + comparación marginal.
 * 8. Compra sin equipamiento automático (flujo invitado local y servidor autenticado real).
 * 9. Doble clic, confirmación explícita e idempotencia (`operationId`).
 * 10. Conservación de saldo e inventario ante cancelaciones y errores.
 * 11. Verificación estructural de UI (3 zonas, filtros de categoría/rareza, modal ampliado solo en MECA, data-testids).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { AccountProgressDocument } from '../shared/config/AccountSchemaConfig';
import { EVOLUTION_DEFINITIONS } from '../shared/config/EvolutionConfig';
import {
  MECA_CHASSIS_CATALOG,
  MECA_COMPONENT_CATALOG,
  getMecaChassis,
  getMecaComponent,
} from '../shared/config/MecaCatalogConfig';
import {
  compareMecaProfiles,
  resolveMecaCombatProfile,
} from '../shared/meca/MecaStatResolver';
import {
  buildMecaRenderPlan,
  verifyCompleteMecaVisualCoverage,
} from '../src/game/rendering/MecaRenderer';
import {
  buildMarginalShowcaseComparison,
  extractWeaponMetricsFromProfile,
  getMecaThumbnailDescriptor,
  simulateMecaMarketPreview,
  verifyThumbnailCatalogCoverage,
  type MecaMarketPlayerStateInput,
} from '../src/game/rendering/MecaMarketPreviewHelper';
import {
  getMecaItemAnimationDescriptor,
  verifyMecaAnimationCatalogCoverage,
} from '../src/game/rendering/MecaHangarAnimationCatalog';
import {
  PlayerMecaStore,
  type MecaStorageLike,
} from '../src/game/systems/PlayerMecaStore';
import {
  AccountAuthService,
  setSharedAccountAuthService,
} from '../server/auth/AccountAuthService';
import { EmailDispatchService } from '../server/auth/EmailDispatchService';
import { ServerTokenService } from '../server/auth/TokenService';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createHttpApp } from '../server/http/createHttpApp';
import { InMemoryAccountPersistenceStore } from '../server/persistence/FirebaseAdminStore';

interface TestResult {
  readonly name: string;
  readonly passed: boolean;
  readonly detail: string;
}

const results: TestResult[] = [];

async function runTest(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    results.push({ name, passed: true, detail: 'OK' });
    console.log(`[PASS] ${name}`);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    results.push({ name, passed: false, detail });
    console.error(`[FAIL] ${name}: ${detail}`);
  }
}

function createTrackingMemoryStorage(): {
  storage: MecaStorageLike;
  getWriteCount: () => number;
  resetWriteCount: () => void;
} {
  const map = new Map<string, string>();
  let writes = 0;
  return {
    storage: {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => {
        writes += 1;
        map.set(k, v);
      },
      removeItem: (k) => {
        writes += 1;
        map.delete(k);
      },
    },
    getWriteCount: () => writes,
    resetWriteCount: () => {
      writes = 0;
    },
  };
}

function readWorkspaceFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

async function httpJson<T = Record<string, unknown>>(
  baseUrl: string,
  method: string,
  route: string,
  body?: unknown,
  token?: string
): Promise<{ status: number; data: T }> {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = (text ? JSON.parse(text) : {}) as T;
  return { status: res.status, data };
}

async function main(): Promise<void> {
  const evoBasic = EVOLUTION_DEFINITIONS[0];
  assert.ok(evoBasic, 'Debe existir la evolución base');

  // -------------------------------------------------------------------------
  // 1. Cobertura visual 22/22 (4 chasis + 18 componentes)
  // -------------------------------------------------------------------------
  await runTest('1. Cobertura visual de 22/22 elementos (4 chasis + 18 componentes)', () => {
    const rendererCov = verifyCompleteMecaVisualCoverage();
    assert.equal(rendererCov.allChassisCovered, true);
    assert.equal(rendererCov.allComponentsCovered, true);

    const thumbCov = verifyThumbnailCatalogCoverage();
    assert.equal(thumbCov.totalItems, 22, 'El catálogo MECA debe tener 22 elementos');
    assert.equal(thumbCov.coveredItems, 22, 'Los 22 elementos deben tener miniatura dedicada');
    assert.deepEqual(thumbCov.missingItemIds, []);

    for (const chassis of MECA_CHASSIS_CATALOG) {
      const desc = getMecaThumbnailDescriptor('chassis', chassis.id);
      assert.ok(desc && desc.hasDedicatedVisual, `Falta descriptor de chasis ${chassis.id}`);
      const profile = resolveMecaCombatProfile({
        evolution: evoBasic,
        preset: {
          id: 'cov_chassis',
          name: chassis.name,
          chassisId: chassis.id,
          slots: [],
          updatedAt: 0,
        },
        gameMode: 'SURVIVAL_OFFLINE',
        ownership: { enforceOwnership: false },
      });
      const plan = buildMecaRenderPlan(profile, { evolution: evoBasic });
      assert.equal(plan.renderMode, 'MECA_MODULAR');
      assert.ok(plan.hullPolygonPx && plan.hullPolygonPx.length >= 3);
    }

    for (const comp of MECA_COMPONENT_CATALOG) {
      const desc = getMecaThumbnailDescriptor('component', comp.id);
      assert.ok(desc && desc.hasDedicatedVisual, `Falta descriptor de componente ${comp.id}`);
    }
  });

  // -------------------------------------------------------------------------
  // 2. Inmutabilidad estricta durante la previsualización
  // -------------------------------------------------------------------------
  await runTest(
    '2. Inmutabilidad estricta durante la previsualización de los 22 elementos',
    () => {
      const { storage, getWriteCount, resetWriteCount } = createTrackingMemoryStorage();
      let estelas = 9_500;
      const store = new PlayerMecaStore({
        storage,
        spendGuestEstelas: (amount) => {
          if (estelas < amount) {
            return { ok: false, remainingEstelas: estelas, message: 'Saldo insuficiente' };
          }
          estelas -= amount;
          return { ok: true, remainingEstelas: estelas };
        },
      });

      const buyChassis = store.purchaseLocalGuestItem('chassis', 'chassis-vanguard-core');
      assert.equal(buyChassis.ok, true);
      const buyWeapon = store.purchaseLocalGuestItem('component', 'comp-weapon-twin-pulse');
      assert.equal(buyWeapon.ok, true);
      const saveRes = store.saveLocalGuestPreset({
        id: 'preset_immut_1',
        name: 'Vanguardia Base',
        chassisId: 'chassis-vanguard-core',
        slots: [{ slotId: 'vanguard-w1', componentId: 'comp-weapon-twin-pulse' }],
        updatedAt: 1000,
      });
      assert.equal(saveRes.ok, true, saveRes.message);
      const equipRes = store.equipLocalGuestPreset('preset_immut_1');
      assert.equal(equipRes.ok, true);

      const snapshotBefore = JSON.stringify(store.getState());
      const estelasBefore = estelas;
      resetWriteCount();

      for (const c of MECA_CHASSIS_CATALOG) {
        const sim = simulateMecaMarketPreview({
          selection: { kind: 'chassis', id: c.id },
          playerState: store.getState(),
          evolution: evoBasic,
          skinId: null,
        });
        assert.ok(sim.visualPreviewProfile);
      }
      for (const comp of MECA_COMPONENT_CATALOG) {
        const sim = simulateMecaMarketPreview({
          selection: { kind: 'component', id: comp.id },
          playerState: store.getState(),
          evolution: evoBasic,
          skinId: null,
        });
        assert.ok(sim.visualPreviewProfile);
      }

      assert.equal(getWriteCount(), 0, 'Previsualizar jamás debe escribir en storage');
      assert.equal(estelas, estelasBefore, 'Previsualizar jamás debe alterar Estelas');
      assert.equal(
        JSON.stringify(store.getState()),
        snapshotBefore,
        'Previsualizar jamás debe mutar PlayerMecaStore'
      );
    }
  );

  // -------------------------------------------------------------------------
  // 3. Chasis y componentes compatibles, ranura universal e incompatibles
  // -------------------------------------------------------------------------
  await runTest(
    '3. Chasis y componentes compatibles, ranura Universal, descarte en cambio de chasis e ítem inválido',
    () => {
      // Strider: strider-w1 (WEAPON), strider-t1 (THRUSTER), strider-m1 (MISSILE), strider-e1 (ELECTRIC), strider-u1 (UNIVERSAL)
      const playerState: MecaMarketPlayerStateInput = {
        ownedChassisIds: ['chassis-strider-light'],
        ownedComponentIds: ['comp-weapon-twin-pulse', 'comp-electric-tesla-arc'],
        presets: [
          {
            id: 'p_strider',
            name: 'Interceptor',
            chassisId: 'chassis-strider-light',
            slots: [
              { slotId: 'strider-w1', componentId: 'comp-weapon-twin-pulse' },
              { slotId: 'strider-e1', componentId: 'comp-electric-tesla-arc' },
            ],
            updatedAt: 1,
          },
        ],
        equippedPresetId: 'p_strider',
      };

      // Compatible en ranura exacta libre: propulsor en strider-t1
      const compatibleSim = simulateMecaMarketPreview({
        selection: { kind: 'component', id: 'comp-thruster-vector' },
        playerState,
        evolution: evoBasic,
      });
      assert.equal(compatibleSim.status, 'VALID_DIRECT');
      assert.equal(compatibleSim.isValidProjection, true);
      assert.equal(compatibleSim.isCompatibleWithEquippedBuild, true);
      assert.equal(compatibleSim.targetSlot?.slotId, 'strider-t1');
      assert.equal(compatibleSim.replacedComponent, null);
      assert.ok(compatibleSim.projectedProfile && compatibleSim.projectedProfile.mecaActive);

      // Compatible vía ranura UNIVERSAL (Strider no tiene ranura TURRET, usa strider-u1)
      const universalSim = simulateMecaMarketPreview({
        selection: { kind: 'component', id: 'comp-turret-laser-sentinel' },
        playerState,
        evolution: evoBasic,
      });
      assert.equal(universalSim.status, 'VALID_DIRECT');
      assert.equal(universalSim.targetSlot?.slotId, 'strider-u1');
      assert.equal(universalSim.targetSlot?.slotType, 'UNIVERSAL');

      // Cambio de chasis con descarte explícito: Bastion (cap 135) con 6 módulos -> cambiar a Strider (cap 100)
      const heavyBastionState: MecaMarketPlayerStateInput = {
        ownedChassisIds: ['chassis-bastion-heavy'],
        ownedComponentIds: [
          'comp-weapon-heavy-rail',
          'comp-defense-aux-shield',
          'comp-turret-orbital-drone',
          'comp-missile-tactical-salvo',
          'comp-thruster-overdrive',
        ],
        presets: [
          {
            id: 'p_bastion_full',
            name: 'Bastion Pesado',
            chassisId: 'chassis-bastion-heavy',
            slots: [
              { slotId: 'bastion-w1', componentId: 'comp-weapon-heavy-rail' }, // 28
              { slotId: 'bastion-d1', componentId: 'comp-defense-aux-shield' }, // 20
              { slotId: 'bastion-tur1', componentId: 'comp-turret-orbital-drone' }, // 30
              { slotId: 'bastion-m1', componentId: 'comp-missile-tactical-salvo' }, // 28
              { slotId: 'bastion-t1', componentId: 'comp-thruster-overdrive' }, // 20 (total 126/135)
            ],
            updatedAt: 1,
          },
        ],
        equippedPresetId: 'p_bastion_full',
      };

      const swapToStrider = simulateMecaMarketPreview({
        selection: { kind: 'chassis', id: 'chassis-strider-light' },
        playerState: heavyBastionState,
        evolution: evoBasic,
      });
      assert.equal(swapToStrider.isValidProjection, true);
      assert.ok(
        swapToStrider.droppedComponentsOnChassisSwap.length >= 1,
        'Debe reportar explícitamente los módulos que quedarían fuera al cambiar a un chasis menor'
      );

      // Componente inexistente -> rechazado explícitamente
      const unknownSim = simulateMecaMarketPreview({
        selection: { kind: 'component', id: 'comp-nonexistent-xyz' },
        playerState,
        evolution: evoBasic,
      });
      assert.equal(unknownSim.status, 'INVALID_UNKNOWN_ITEM');
      assert.equal(unknownSim.isValidProjection, false);
      assert.equal(unknownSim.projectedProfile, null);
    }
  );

  // -------------------------------------------------------------------------
  // 4. Reemplazo temporal de componentes
  // -------------------------------------------------------------------------
  await runTest(
    '4. Reemplazo temporal de componentes identifica ranura y pieza reemplazada',
    () => {
      // Strider solo tiene 1 ranura WEAPON (strider-w1) y u1 ocupada -> seleccionar otra arma debe reemplazar strider-w1
      const playerState: MecaMarketPlayerStateInput = {
        ownedChassisIds: ['chassis-strider-light'],
        ownedComponentIds: ['comp-weapon-twin-pulse', 'comp-universal-capacitor-core'],
        presets: [
          {
            id: 'p_strider_rep',
            name: 'Strider Reemplazo',
            chassisId: 'chassis-strider-light',
            slots: [
              { slotId: 'strider-w1', componentId: 'comp-weapon-twin-pulse' },
              { slotId: 'strider-u1', componentId: 'comp-universal-capacitor-core' },
            ],
            updatedAt: 1,
          },
        ],
        equippedPresetId: 'p_strider_rep',
      };

      const sim = simulateMecaMarketPreview({
        selection: { kind: 'component', id: 'comp-weapon-heavy-rail' },
        playerState,
        evolution: evoBasic,
      });

      assert.equal(sim.status, 'VALID_DIRECT');
      assert.equal(sim.isValidProjection, true);
      assert.equal(sim.targetSlot?.slotId, 'strider-w1');
      assert.equal(sim.replacedComponent?.id, 'comp-weapon-twin-pulse');
      assert.ok(sim.projectedProfile);
      assert.equal(sim.projectedProfile.mecaWeapons[0]?.componentId, 'comp-weapon-heavy-rail');
    }
  );

  // -------------------------------------------------------------------------
  // 5. Sobrecarga energética (configuración inválida, nunca disfrazada de Clásico)
  // -------------------------------------------------------------------------
  await runTest(
    '5. Sobrecarga energética detectada y presentada como inválida (sin aceptar fallback clásico)',
    () => {
      // Strider tiene energyCapacity = 100.
      // Instalados: heavy-rail (28) + tactical-salvo (28) + chain-capacitor (28) = 84/100 EN.
      // Probar comp-thruster-overdrive (20 EN) en strider-t1 libre -> 104/100 EN (+4 EN exceso).
      const strider = getMecaChassis('chassis-strider-light')!;
      const rail = getMecaComponent('comp-weapon-heavy-rail')!;
      const salvo = getMecaComponent('comp-missile-tactical-salvo')!;
      const chain = getMecaComponent('comp-electric-chain-capacitor')!;
      const overdrive = getMecaComponent('comp-thruster-overdrive')!;

      const baseEnergy = rail.energyCost + salvo.energyCost + chain.energyCost;
      assert.ok(baseEnergy <= strider.energyCapacity, 'Base debe ser válida');
      assert.ok(
        baseEnergy + overdrive.energyCost > strider.energyCapacity,
        'Añadir overdrive debe superar la capacidad energética'
      );

      const playerState: MecaMarketPlayerStateInput = {
        ownedChassisIds: ['chassis-strider-light'],
        ownedComponentIds: [rail.id, salvo.id, chain.id],
        presets: [
          {
            id: 'p_strider_over',
            name: 'Strider Al Límite',
            chassisId: 'chassis-strider-light',
            slots: [
              { slotId: 'strider-w1', componentId: rail.id },
              { slotId: 'strider-m1', componentId: salvo.id },
              { slotId: 'strider-e1', componentId: chain.id },
            ],
            updatedAt: 1,
          },
        ],
        equippedPresetId: 'p_strider_over',
      };

      const sim = simulateMecaMarketPreview({
        selection: { kind: 'component', id: overdrive.id },
        playerState,
        evolution: evoBasic,
      });

      assert.equal(sim.status, 'INVALID_ENERGY_OVERLOAD');
      assert.equal(sim.isValidProjection, false);
      assert.equal(sim.isCompatibleWithEquippedBuild, false);
      assert.equal(
        sim.projectedProfile,
        null,
        'Una sobrecarga energética jamás debe devolver projectedProfile válido ni fallback clásico'
      );
      assert.equal(sim.projectedEnergyCapacity, strider.energyCapacity);
      assert.equal(sim.projectedEnergyUsed, baseEnergy + overdrive.energyCost);
      assert.equal(
        sim.energyOverflowAmount,
        sim.projectedEnergyUsed - strider.energyCapacity
      );
      assert.ok(
        sim.validationIssues.some((i) => i.code === 'ENERGY_CAPACITY_EXCEEDED'),
        'Debe reportar ENERGY_CAPACITY_EXCEEDED explícitamente'
      );
      assert.equal(sim.visualPreviewIsIsolatedSample, true);
      assert.ok(sim.visualPreviewSampleLabel?.includes('excede la energía'));
    }
  );

  // -------------------------------------------------------------------------
  // 6. Comparación de estadísticas reales + polaridad calor + desglose multi-arma
  // -------------------------------------------------------------------------
  await runTest(
    '6. Comparación de estadísticas coincide con MecaStatResolver y usa desglose real en multi-arma',
    () => {
      // 6A: Vanguard con 1 arma (vanguard-w1) + probar cryo-sink en vanguard-s1
      const playerStateSingle: MecaMarketPlayerStateInput = {
        ownedChassisIds: ['chassis-vanguard-core'],
        ownedComponentIds: ['comp-weapon-twin-pulse'],
        presets: [
          {
            id: 'p_v1',
            name: 'Vanguardia 1',
            chassisId: 'chassis-vanguard-core',
            slots: [{ slotId: 'vanguard-w1', componentId: 'comp-weapon-twin-pulse' }],
            updatedAt: 1,
          },
        ],
        equippedPresetId: 'p_v1',
      };

      const cryoSim = simulateMecaMarketPreview({
        selection: { kind: 'component', id: 'comp-special-cryo-sink' },
        playerState: playerStateSingle,
        evolution: evoBasic,
      });

      assert.equal(cryoSim.isValidProjection, true);
      assert.ok(cryoSim.projectedProfile && cryoSim.officialComparison);

      const directCompare = compareMecaProfiles(
        cryoSim.baselineProfile,
        cryoSim.projectedProfile
      );
      assert.deepEqual(cryoSim.officialComparison, directCompare);

      assert.equal(cryoSim.weaponComparison?.mode, 'DIRECT');
      const heatRow = cryoSim.weaponComparison?.directRows.find(
        (r) => r.key === 'heatPerActivation'
      );
      assert.ok(heatRow, 'Debe incluir fila de calor por activación');
      assert.equal(heatRow.higherIsBetter, false);
      if (heatRow.delta < 0) {
        assert.equal(heatRow.tone, 'IMPROVEMENT', 'Menor calor debe ser mejora');
      }

      const coolingRow = cryoSim.scalarRows.find((r) => r.key === 'coolingPerSecond');
      assert.ok(coolingRow && coolingRow.delta > 0 && coolingRow.tone === 'IMPROVEMENT');

      assert.ok(
        cryoSim.subsystemComparison.some(
          (s) => s.componentId === 'comp-special-cryo-sink' && s.change === 'ADDED'
        )
      );

      // 6B: Múltiples armas MECA (Vanguard tiene vanguard-w1 + vanguard-w2) -> mode === 'BREAKDOWN'
      const multiWeaponSim = simulateMecaMarketPreview({
        selection: { kind: 'component', id: 'comp-weapon-plasma-stream' },
        playerState: playerStateSingle,
        evolution: evoBasic,
      });

      assert.equal(multiWeaponSim.isValidProjection, true);
      assert.equal(multiWeaponSim.targetSlot?.slotId, 'vanguard-w2');
      assert.equal(multiWeaponSim.projectedProfile?.mecaWeapons.length, 2);
      assert.equal(
        multiWeaponSim.weaponComparison?.mode,
        'BREAKDOWN',
        'Con 2 armas distintas jamás se deben promediar daño/cadencia/calor; debe mostrarse desglose'
      );
      assert.equal(multiWeaponSim.weaponComparison?.afterWeapons.length, 2);
      assert.equal(multiWeaponSim.weaponComparison?.directRows.length, 0);

      const extracted = extractWeaponMetricsFromProfile(multiWeaponSim.projectedProfile!);
      assert.equal(extracted.length, 2);
    }
  );

  // -------------------------------------------------------------------------
  // 7. Diferencias Modo Clásico vs MECA (chasis de muestra + divulgación + marginal)
  // -------------------------------------------------------------------------
  await runTest(
    '7. Desde Modo Clásico usa chasis de muestra con divulgación explícita y comparación marginal',
    () => {
      const classicPlayerState: MecaMarketPlayerStateInput = {
        ownedChassisIds: [],
        ownedComponentIds: [],
        presets: [],
        equippedPresetId: null,
      };

      const sim = simulateMecaMarketPreview({
        selection: { kind: 'component', id: 'comp-missile-micro-homing' },
        playerState: classicPlayerState,
        evolution: evoBasic,
      });

      assert.equal(sim.baselineProfile.renderMode, 'CLASSIC_EVOLUTION');
      assert.equal(sim.status, 'VALID_SHOWCASE_FROM_CLASSIC');
      assert.equal(sim.isValidProjection, true);
      assert.equal(sim.usesShowcaseChassis, true);
      assert.equal(sim.comparisonIncludesShowcaseChassis, true);
      assert.ok(sim.showcaseChassis);
      assert.ok(
        sim.showcaseDisclosure?.includes('incluyen tanto el chasis de muestra como el componente')
      );
      assert.ok(sim.showcaseChassisOnlyProfile);

      const marginal = buildMarginalShowcaseComparison(sim);
      assert.ok(
        marginal,
        'Debe permitir aislar el efecto marginal del componente sobre el chasis de muestra'
      );
      assert.ok(
        marginal.subsystemComparison.some(
          (s) => s.componentId === 'comp-missile-micro-homing' && s.change === 'ADDED'
        )
      );
      const missileComp = getMecaComponent('comp-missile-micro-homing')!;
      assert.equal(
        marginal.officialComparison.energyUsed.delta,
        missileComp.energyCost
      );
    }
  );

  // -------------------------------------------------------------------------
  // 8. Compra sin equipamiento automático (Invitado local)
  // -------------------------------------------------------------------------
  await runTest(
    '8. Compra local en invitado añade a inventario sin equipar ni alterar diseño activo',
    () => {
      const { storage } = createTrackingMemoryStorage();
      let estelas = 5_000;
      const store = new PlayerMecaStore({
        storage,
        spendGuestEstelas: (amount) => {
          if (estelas < amount) {
            return { ok: false, remainingEstelas: estelas, message: 'Saldo insuficiente' };
          }
          estelas -= amount;
          return { ok: true, remainingEstelas: estelas };
        },
      });

      const chassisPrice = getMecaChassis('chassis-strider-light')!.priceEstelas;
      const r1 = store.purchaseLocalGuestItem('chassis', 'chassis-strider-light');
      assert.equal(r1.ok, true);
      assert.equal(estelas, 5_000 - chassisPrice);
      assert.equal(store.getState().equippedPresetId, null, 'Comprar chasis NO debe equiparlo');
      assert.ok(store.getState().ownedChassisIds.includes('chassis-strider-light'));

      store.saveLocalGuestPreset({
        id: 'p_keep',
        name: 'Diseño Activo',
        chassisId: 'chassis-strider-light',
        slots: [],
        updatedAt: 1,
      });
      store.equipLocalGuestPreset('p_keep');

      const compPrice = getMecaComponent('comp-thruster-vector')!.priceEstelas;
      const estelasBeforeComp = estelas;
      const r2 = store.purchaseLocalGuestItem('component', 'comp-thruster-vector');
      assert.equal(r2.ok, true);
      assert.equal(estelas, estelasBeforeComp - compPrice);
      assert.equal(store.getState().equippedPresetId, 'p_keep');
      assert.equal(
        store.getState().presets.find((p) => p.id === 'p_keep')?.slots.length,
        0,
        'Comprar un componente NO debe instalarlo automáticamente en el diseño equipado'
      );
    }
  );

  // -------------------------------------------------------------------------
  // 9. Compra autenticada en servidor real + idempotencia anti-doble clic + errores
  // -------------------------------------------------------------------------
  await runTest(
    '9. Compra autenticada en servidor real: sin auto-equipamiento, idempotente y segura ante errores',
    async () => {
      const persistence = new InMemoryAccountPersistenceStore();
      const authService = new AccountAuthService({
        store: persistence,
        tokens: new ServerTokenService('test-market-secret-2026-visual-audit'),
        emailDispatcher: new EmailDispatchService({}),
      });
      setSharedAccountAuthService(authService);

      const app = createHttpApp(loadServerConfig());
      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${port}`;

      try {
        const reg = await httpJson<{
          ok: true;
          account: { accountId: string; username: string };
          accessToken: string;
          progress: AccountProgressDocument;
        }>(baseUrl, 'POST', '/api/auth/register', {
          username: 'MecaMarketVis',
          email: 'mecamarketvis@example.test',
          password: 'Password123!',
        });
        assert.equal(reg.status, 201);
        const token = reg.data.accessToken;
        const accountId = reg.data.account.accountId;

        // Otorgar Estelas reales mediante 4 victorias PVP (200 Estelas exactas)
        for (let i = 1; i <= 4; i++) {
          await authService.recordPvpMatchRewardOnce(
            accountId,
            `vis-market-seed-${i}`,
            { outcome: 'WIN', kills: 4, deaths: 1 }
          );
        }

        const initialState = await httpJson<{
          ok: true;
          estelas: number;
          meca: { ownedChassisIds: string[]; equippedPresetId: string | null };
        }>(baseUrl, 'GET', '/api/account/meca', undefined, token);
        assert.equal(initialState.status, 200);
        const startingEstelas = initialState.data.estelas;
        const chassis = getMecaChassis('chassis-strider-light')!;
        const expensiveChassis = getMecaChassis('chassis-bastion-heavy')!;
        assert.ok(
          startingEstelas >= chassis.priceEstelas &&
            startingEstelas - chassis.priceEstelas < expensiveChassis.priceEstelas,
          `Saldo inicial inesperado: ${startingEstelas}`
        );

        const opId = 'op_vis_buy_strider_001';

        // Primera compra
        const firstBuy = await httpJson<{
          ok: true;
          estelas: number;
          meca: { ownedChassisIds: string[]; equippedPresetId: string | null };
        }>(
          baseUrl,
          'POST',
          '/api/account/meca/purchase',
          { itemKind: 'chassis', itemId: chassis.id, operationId: opId },
          token
        );
        assert.equal(firstBuy.status, 200);
        const balanceAfterFirst = firstBuy.data.estelas;
        assert.equal(balanceAfterFirst, startingEstelas - chassis.priceEstelas);
        assert.ok(firstBuy.data.meca.ownedChassisIds.includes(chassis.id));
        assert.equal(
          firstBuy.data.meca.equippedPresetId,
          null,
          'El servidor jamás debe auto-equipar al comprar'
        );

        // Reintento / doble clic con el mismo operationId -> idempotente, saldo intacto
        const dupBuy = await httpJson<{
          ok: true;
          alreadyApplied: boolean;
          estelas: number;
        }>(
          baseUrl,
          'POST',
          '/api/account/meca/purchase',
          { itemKind: 'chassis', itemId: chassis.id, operationId: opId },
          token
        );
        assert.equal(dupBuy.status, 200);
        assert.equal(dupBuy.data.alreadyApplied, true);
        assert.equal(
          dupBuy.data.estelas,
          balanceAfterFirst,
          'El reintento idempotente no puede descontar Estelas dos veces'
        );

        // Error: compra con saldo insuficiente (balanceAfterFirst < expensiveChassis.priceEstelas)
        const failBuy = await httpJson(
          baseUrl,
          'POST',
          '/api/account/meca/purchase',
          {
            itemKind: 'chassis',
            itemId: expensiveChassis.id,
            operationId: 'op_vis_insufficient_1',
          },
          token
        );
        assert.ok(failBuy.status >= 400, 'Debe rechazar compra sin Estelas suficientes');

        // Verificar conservación intacta de saldo e inventario
        const stateRes = await httpJson<{
          ok: true;
          estelas: number;
          meca: { ownedChassisIds: string[] };
        }>(baseUrl, 'GET', '/api/account/meca', undefined, token);
        assert.equal(stateRes.status, 200);
        assert.equal(stateRes.data.meca.ownedChassisIds.includes(expensiveChassis.id), false);
        assert.equal(stateRes.data.estelas, balanceAfterFirst);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }
  );

  // -------------------------------------------------------------------------
  // 10. Conservación de saldo e inventario ante errores en invitado
  // -------------------------------------------------------------------------
  await runTest(
    '10. Conservación de saldo e inventario ante errores de saldo insuficiente o duplicado en invitado',
    () => {
      const { storage } = createTrackingMemoryStorage();
      let estelas = 100;
      const store = new PlayerMecaStore({
        storage,
        spendGuestEstelas: (amount) => {
          if (estelas < amount) {
            return { ok: false, remainingEstelas: estelas, message: 'Saldo insuficiente' };
          }
          estelas -= amount;
          return { ok: true, remainingEstelas: estelas };
        },
      });

      const snapshotBefore = JSON.stringify(store.getState());
      const failLowBalance = store.purchaseLocalGuestItem('chassis', 'chassis-bastion-heavy');
      assert.equal(failLowBalance.ok, false);
      assert.equal(estelas, 100, 'El saldo no debe cambiar tras error');
      assert.equal(JSON.stringify(store.getState()), snapshotBefore);

      estelas = 2_000;
      const okBuy = store.purchaseLocalGuestItem('chassis', 'chassis-strider-light');
      assert.equal(okBuy.ok, true);
      const balanceAfter = estelas;
      const dupLocal = store.purchaseLocalGuestItem('chassis', 'chassis-strider-light');
      assert.equal(dupLocal.ok, false);
      assert.equal(estelas, balanceAfter, 'No se puede descontar dos veces por pieza ya poseída');
    }
  );

  // -------------------------------------------------------------------------
  // 11. Verificación estructural del nuevo taller UI y protección Etapa 6
  // -------------------------------------------------------------------------
  await runTest(
    '11. Integridad estructural de UI (3 zonas, confirmación, filtros, modal MECA ampliado y testids)',
    () => {
      const marketSrc = readWorkspaceFile('src/components/MecaMarketPanel.tsx');
      const modalSrc = readWorkspaceFile('src/components/MenuShopModal.tsx');

      assert.ok(modalSrc.includes("activeCategory === 'MECA' ? 'max-w-7xl' : 'max-w-5xl'"));
      assert.ok(modalSrc.includes('equippedSkinId={cosmetics.skinId}'));
      assert.ok(modalSrc.includes('equippedTrailId={cosmetics.trailId}'));

      const requiredTestIds = [
        'meca-market-panel',
        'meca-market-zone-catalog',
        'meca-market-zone-preview',
        'meca-market-zone-stats',
        'meca-market-purchase-btn',
        'meca-market-confirm-panel',
        'meca-market-confirm-cancel',
        'meca-market-confirm-submit',
        'meca-market-feedback',
        'meca-preview-evolution-select',
        'meca-preview-mode-projected',
        'meca-preview-mode-current',
        'meca-market-compatibility',
        'meca-market-stats-comparison',
      ];
      for (const tid of requiredTestIds) {
        assert.ok(
          marketSrc.includes(`data-testid="${tid}"`),
          `Falta data-testid obligatorio: ${tid}`
        );
      }

      assert.ok(marketSrc.includes('purchaseInFlightRef'));
      assert.equal(
        marketSrc.includes('equipLocalGuestPreset'),
        false,
        'MecaMarketPanel nunca debe llamar a equipLocalGuestPreset'
      );
      assert.equal(
        marketSrc.includes('equipMecaPreset'),
        false,
        'MecaMarketPanel nunca debe llamar a equipMecaPreset'
      );
      assert.equal(
        marketSrc.includes('saveLocalGuestPreset'),
        false,
        'MecaMarketPanel nunca debe guardar borradores en el store'
      );
    }
  );

  // -------------------------------------------------------------------------
  // 12. Cobertura animada del hangar (22/22), limpieza RAF y holografía
  // -------------------------------------------------------------------------
  await runTest(
    '12. Hangar animado: 22/22 ítems con animación, limpieza RAF/visibility/reduced-motion y proyección holográfica',
    () => {
      const animCoverage = verifyMecaAnimationCatalogCoverage();
      assert.equal(animCoverage.totalItems, 22);
      assert.equal(animCoverage.coveredItems, 22);
      assert.deepEqual(animCoverage.missingItemIds, []);

      for (const chassis of MECA_CHASSIS_CATALOG) {
        const desc = getMecaItemAnimationDescriptor('chassis', chassis.id);
        assert.ok(desc && desc.category === 'CHASSIS', `Falta animación para ${chassis.id}`);
      }
      for (const comp of MECA_COMPONENT_CATALOG) {
        const desc = getMecaItemAnimationDescriptor('component', comp.id);
        assert.ok(
          desc && desc.category === comp.slotType,
          `Falta animación de categoría ${comp.slotType} para ${comp.id}`
        );
      }

      const stageSrc = readWorkspaceFile('src/components/MecaHangarPreviewStage.tsx');
      const marketSrc = readWorkspaceFile('src/components/MecaMarketPanel.tsx');

      assert.ok(stageSrc.includes('cancelAnimationFrame'), 'Debe cancelar RAF al desmontar/pausar');
      assert.ok(stageSrc.includes('visibilitychange'), 'Debe pausar animación en pestaña oculta');
      assert.ok(
        stageSrc.includes('prefers-reduced-motion'),
        'Debe respetar prefers-reduced-motion'
      );
      assert.ok(
        marketSrc.includes('holographicSlotIds') && marketSrc.includes('isChassisHolographic'),
        'Debe distinguir holográficamente piezas y chasis no poseídos o no instalados'
      );
      assert.ok(
        marketSrc.includes('data-testid="meca-stage-mode-vehicle"') &&
          marketSrc.includes('data-testid="meca-stage-mode-part"'),
        'Debe ofrecer cambio entre vehículo completo y pieza aislada'
      );
    }
  );

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(
    `\n=== RESUMEN MERCADO MECA VISUAL: ${passed}/${results.length} PASS (${failed} FAIL) ===`
  );
  if (failed > 0) {
    process.exit(1);
  }
}

void main();
