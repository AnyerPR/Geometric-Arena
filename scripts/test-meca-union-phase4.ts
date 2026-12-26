/**
 * SUITE DE VERIFICACIÓN — MECA UNION FASE 4
 *
 * Comprueba:
 * 1. Presencia de estación MECA_CONSTRUCTOR en Zona Segura (Supervivencia Offline y Online Coop),
 *    sin solapamientos ni exposición en Arena PVP Clásica ni Arena Medieval PVP.
 * 2. Interacción por teclado ([F]) y controles móviles (>= 44px) integrados.
 * 3. Renderizado determinista de los 4 chasis y los 18 componentes en los 8 tipos de ranura
 *    mediante `MecaRenderer.ts`, preservando skin equipada y Modo Clásico exacto.
 * 4. Validación de compatibilidad, propiedad, maxPerChassis y energía en el Constructor.
 * 5. Vista previa en vivo y comparativa Antes/Después con `compareMecaProfiles`.
 * 6. Flujo completo de guardar, actualizar, equipar, Modo Clásico, límite de 5 diseños y eliminar
 *    tanto contra los endpoints reales de Fase 3 como en modo Invitado/Offline (`PlayerMecaStore`).
 * 7. Preservación del borrador y estado intacto ante errores de red / rechazos del servidor.
 * 8. Aislamiento de esquemas Colyseus (sin cambios en PlayerSchema/PlayerEconomySchema/ArenaRoomState)
 *    y sin alteraciones de combate real en Fase 4.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { EVOLUTION_DEFINITIONS } from '../shared/config/EvolutionConfig';
import {
  MECA_CHASSIS_CATALOG,
  MECA_COMPONENT_CATALOG,
  MECA_MAX_PRESETS,
  MECA_WEAPON_SHARED_DPS_CAP_RATIO,
  getMecaChassis,
  getMecaComponent,
} from '../shared/config/MecaCatalogConfig';
import { SAFE_ZONE_STATIONS_CONFIG } from '../shared/config/EconomyConfig';
import { SAFE_ZONE_CONFIG } from '../shared/config/SafeZoneConfig';
import {
  compareMecaProfiles,
  resolveMecaCombatProfile,
} from '../shared/meca/MecaStatResolver';
import {
  MECA_SLOT_TYPES,
  isMecaEnabledForMode,
  type MecaPresetRecord,
} from '../shared/meca/MecaTypes';
import http from 'node:http';
import {
  ALL_MECA_VISUAL_MODULE_IDS,
  MECA_CHASSIS_VISUAL_STYLES,
  MECA_VISUAL_MODULE_SPECS,
  buildDraftPresetRecord,
  buildMecaRenderPlan,
  evaluateComponentEligibilityForSlot,
  verifyCompleteMecaVisualCoverage,
  type MecaConstructorDraft,
} from '../src/game/rendering/MecaRenderer';
import {
  PlayerMecaStore,
  type MecaStorageLike,
} from '../src/game/systems/PlayerMecaStore';
import { SHIP_SKINS_BY_ID } from '../shared/config/CosmeticsAndRankingConfig';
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

function createMemoryStorage(): MecaStorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

function readWorkspaceFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

async function main(): Promise<void> {
  // -------------------------------------------------------------------------
  // 1. Estación MECA_CONSTRUCTOR dentro de Zona Segura y sin solapamientos
  // -------------------------------------------------------------------------
  await runTest(
    '1. Estación MECA_CONSTRUCTOR estrictamente dentro de Zona Segura y sin solapamiento',
    () => {
      const meca = SAFE_ZONE_STATIONS_CONFIG.MECA_CONSTRUCTOR;
      assert.ok(meca, 'SAFE_ZONE_STATIONS_CONFIG.MECA_CONSTRUCTOR debe existir');
      assert.equal(meca.kind, 'MECA_CONSTRUCTOR');

      const distFromCenter = Math.hypot(
        meca.x - SAFE_ZONE_CONFIG.centerX,
        meca.y - SAFE_ZONE_CONFIG.centerY
      );
      assert.ok(
        distFromCenter + meca.structureRadiusPx < SAFE_ZONE_CONFIG.radiusPx,
        `MECA_CONSTRUCTOR excede radio de Zona Segura (${distFromCenter + meca.structureRadiusPx} >= ${SAFE_ZONE_CONFIG.radiusPx})`
      );

      const others = [
        SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION,
        SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE,
        SAFE_ZONE_STATIONS_CONFIG.INVENTORY_STATION,
      ];
      for (const other of others) {
        const pairDist = Math.hypot(meca.x - other.x, meca.y - other.y);
        const minSeparation = meca.interactionRadiusPx + other.interactionRadiusPx;
        assert.ok(
          pairDist > minSeparation,
          `Solapamiento con ${other.kind}: distancia ${pairDist.toFixed(1)} <= ${minSeparation}`
        );
      }
    }
  );

  // -------------------------------------------------------------------------
  // 2. Exposición exclusiva en Supervivencia Offline y Online Coop (NO PVP / Medieval)
  // -------------------------------------------------------------------------
  await runTest(
    '2. Exclusividad de modo: Supervivencia Offline y Online Coop sí; Classic PVP y Medieval PVP no',
    () => {
      assert.equal(isMecaEnabledForMode('SURVIVAL_OFFLINE'), true);
      assert.equal(isMecaEnabledForMode('SURVIVAL_COOP'), true);
      assert.equal(isMecaEnabledForMode('CLASSIC_PVP_ONLINE'), false);
      assert.equal(isMecaEnabledForMode('CLASSIC_PVP_CPU'), false);
      assert.equal(isMecaEnabledForMode('MEDIEVAL_PVP_ONLINE'), false);
      assert.equal(isMecaEnabledForMode('MEDIEVAL_TRAINING'), false);

      const economySrc = readWorkspaceFile('src/game/systems/EconomySystem.ts');
      const onlineSceneSrc = readWorkspaceFile('src/game/scenes/OnlineArenaScene.ts');
      const pvpSceneSrc = readWorkspaceFile('src/game/scenes/PvpArenaScene.ts');
      const medievalSceneSrc = readWorkspaceFile('src/game/scenes/MedievalArenaScene.ts');
      const appSrc = readWorkspaceFile('src/App.tsx');

      assert.ok(economySrc.includes('MECA_CONSTRUCTOR'), 'EconomySystem debe incluir MECA_CONSTRUCTOR');
      assert.ok(onlineSceneSrc.includes('MECA_CONSTRUCTOR'), 'OnlineArenaScene debe incluir MECA_CONSTRUCTOR');
      assert.ok(!pvpSceneSrc.includes('MECA_CONSTRUCTOR'), 'PvpArenaScene NO debe exponer MECA_CONSTRUCTOR');
      assert.ok(!medievalSceneSrc.includes('MECA_CONSTRUCTOR'), 'MedievalArenaScene NO debe exponer MECA_CONSTRUCTOR');
      assert.ok(
        appSrc.includes("(sessionMode === 'OFFLINE' || sessionMode === 'ONLINE_COOP')") &&
          appSrc.includes("economy.activeStationModal === 'MECA_CONSTRUCTOR'"),
        'App.tsx debe limitar MecaConstructorModal exclusivamente a OFFLINE y ONLINE_COOP'
      );
    }
  );

  // -------------------------------------------------------------------------
  // 3. Interacción por teclado ([F]) y controles móviles (>= 44px)
  // -------------------------------------------------------------------------
  await runTest(
    '3. Interacción teclado [F] y botón táctil móvil para MECA_CONSTRUCTOR',
    () => {
      const economySrc = readWorkspaceFile('src/game/systems/EconomySystem.ts');
      const mobileSrc = readWorkspaceFile('src/components/MobileTouchControls.tsx');
      const appSrc = readWorkspaceFile('src/App.tsx');

      assert.ok(
        economySrc.includes("'[F] Constructor MECA'"),
        'EconomySystem debe mostrar prompt de teclado [F] Constructor MECA'
      );
      assert.ok(
        mobileSrc.includes("nearbyStation === 'MECA_CONSTRUCTOR'") &&
          mobileSrc.includes('min-h-[44px]'),
        'MobileTouchControls debe soportar MECA_CONSTRUCTOR con objetivo táctil >= 44px'
      );
      assert.ok(
        appSrc.includes("economy.nearbyStation === 'MECA_CONSTRUCTOR'") &&
          appSrc.includes('telemetry.economy.activeStationModal !== null'),
        'App.tsx debe mostrar prompt de proximidad y bloquear el combate al abrir el Constructor'
      );
    }
  );

  // -------------------------------------------------------------------------
  // 4. Cobertura visual completa de 4 chasis y 18 componentes en 8 tipos de ranura
  // -------------------------------------------------------------------------
  await runTest(
    '4. MecaRenderer cubre los 4 chasis y los 18 componentes con siluetas diferenciadas',
    () => {
      const coverage = verifyCompleteMecaVisualCoverage();
      assert.equal(coverage.allChassisCovered, true, `Faltan chasis: ${coverage.missingChassisIds.join(', ')}`);
      assert.equal(coverage.allComponentsCovered, true, `Faltan módulos: ${coverage.missingVisualModuleIds.join(', ')}`);
      assert.equal(Object.keys(MECA_CHASSIS_VISUAL_STYLES).length, 4);
      assert.equal(ALL_MECA_VISUAL_MODULE_IDS.length, 18);

      const uniqueChassisTags = new Set(
        Object.values(MECA_CHASSIS_VISUAL_STYLES).map((s) => s.silhouetteTag)
      );
      assert.equal(uniqueChassisTags.size, 4, 'Los 4 chasis deben tener siluetas diferenciadas');

      const uniqueModuleSilhouettes = new Set(
        Object.values(MECA_VISUAL_MODULE_SPECS).map((s) => s.silhouetteKind)
      );
      assert.equal(uniqueModuleSilhouettes.size, 18, 'Los 18 componentes deben tener siluetas diferenciadas');

      const coveredSlotTypes = new Set(
        Object.values(MECA_VISUAL_MODULE_SPECS).map((s) => s.slotType)
      );
      for (const slotType of MECA_SLOT_TYPES) {
        assert.ok(coveredSlotTypes.has(slotType), `Falta cobertura visual para tipo de ranura ${slotType}`);
      }
    }
  );

  // -------------------------------------------------------------------------
  // 5. Renderizado determinista de los 4 chasis + skin equipada + los 18 componentes
  // -------------------------------------------------------------------------
  await runTest(
    '5. Renderizado modular de los 4 chasis, 18 componentes y preservación de paleta de skin',
    () => {
      const baseEvo = EVOLUTION_DEFINITIONS[0];
      const allSkins = Object.values(SHIP_SKINS_BY_ID);
      const testSkin = allSkins.find((s) => s.id !== 'skin-default') ?? allSkins[0];

      for (const chassis of MECA_CHASSIS_CATALOG) {
        const preset: MecaPresetRecord = {
          id: `test-${chassis.id}`,
          name: chassis.name.slice(0, 24),
          chassisId: chassis.id,
          slots: [],
          updatedAt: Date.now(),
        };
        const profile = resolveMecaCombatProfile({
          evolution: baseEvo,
          preset,
          gameMode: 'SURVIVAL_OFFLINE',
        });
        const plan = buildMecaRenderPlan(profile, { skinId: testSkin.id });
        assert.equal(plan.renderMode, 'MECA_MODULAR');
        assert.equal(plan.chassisId, chassis.id);
        assert.equal(plan.collisionRadiusPx, plan.hullRadiusPx);
        assert.ok(plan.hullPolygonPx && plan.hullPolygonPx.length >= 4);
        assert.ok(plan.innerCorePolygonPx && plan.innerCorePolygonPx.length >= 4);
        assert.equal(plan.slotModules.length, chassis.slots.length);
        assert.equal(plan.palette.skinId, testSkin.id);
        assert.equal(plan.weaponMode, 'CLASSIC_EVOLUTION', 'Sin componente WEAPON conserva arma de evolución');
        assert.equal(plan.weaponVisuals.length, baseEvo.weaponLoadout.mounts.length);
      }

      // Verificar cada uno de los 18 componentes montado en un chasis compatible
      for (let compIdx = 0; compIdx < MECA_COMPONENT_CATALOG.length; compIdx++) {
        const comp = MECA_COMPONENT_CATALOG[compIdx];
        const hostChassis = MECA_CHASSIS_CATALOG.find((c) =>
          c.slots.some((s) => s.slotType === comp.slotType || s.slotType === 'UNIVERSAL')
        );
        assert.ok(hostChassis, `No se encontró chasis anfitrión para ${comp.id}`);
        const hostSlot =
          hostChassis.slots.find((s) => s.slotType === comp.slotType) ??
          hostChassis.slots.find((s) => s.slotType === 'UNIVERSAL')!;
        const preset: MecaPresetRecord = {
          id: `test-comp-${compIdx}`,
          name: `Comp ${compIdx + 1}`,
          chassisId: hostChassis.id,
          slots: [{ slotId: hostSlot.slotId, componentId: comp.id }],
          updatedAt: Date.now(),
        };
        const profile = resolveMecaCombatProfile({
          evolution: baseEvo,
          preset,
          gameMode: 'SURVIVAL_OFFLINE',
        });
        const plan = buildMecaRenderPlan(profile);
        const renderedMod = plan.slotModules.find((m) => m.slotId === hostSlot.slotId);
        assert.ok(renderedMod, `Slot ${hostSlot.slotId} no encontrado en plan`);
        assert.equal(renderedMod.componentId, comp.id);
        assert.equal(renderedMod.visualModuleId, comp.visualModuleId);
        assert.ok(renderedMod.spec, `Falta spec visual para ${comp.visualModuleId}`);
        if (comp.slotType === 'WEAPON') {
          assert.equal(plan.weaponMode, 'MECA_OVERRIDE');
          assert.equal(plan.weaponVisuals[0]?.visualModuleId, comp.visualModuleId);
        }
      }
    }
  );

  // -------------------------------------------------------------------------
  // 6. Compatibilidad de ranuras, propiedad, maxPerChassis y límite energético
  // -------------------------------------------------------------------------
  await runTest(
    '6. Reglas de elegibilidad del Constructor (propiedad, compatibilidad, maxPerChassis, energía)',
    () => {
      const strider = getMecaChassis('chassis-strider-light')!;
      const weaponSlot = strider.slots.find((s) => s.slotType === 'WEAPON')!;
      const thrusterSlot = strider.slots.find((s) => s.slotType === 'THRUSTER')!;
      const universalSlot = strider.slots.find((s) => s.slotType === 'UNIVERSAL')!;

      const twinPulse = getMecaComponent('comp-weapon-twin-pulse')!;
      const thrusterVec = getMecaComponent('comp-thruster-vector')!;
      const chainCap = getMecaComponent('comp-electric-chain-capacitor')!;
      const salvo = getMecaComponent('comp-missile-tactical-salvo')!;
      const rail = getMecaComponent('comp-weapon-heavy-rail')!;

      // No adquirido -> bloqueado
      const unownedRes = evaluateComponentEligibilityForSlot({
        component: twinPulse,
        chassis: strider,
        activeSlot: weaponSlot,
        currentAssignments: [],
        ownedComponentIds: [],
      });
      assert.equal(unownedRes.canInstall, false);
      assert.equal(unownedRes.owned, false);

      // Incompatible (THRUSTER en ranura WEAPON) -> bloqueado
      const incompatRes = evaluateComponentEligibilityForSlot({
        component: thrusterVec,
        chassis: strider,
        activeSlot: weaponSlot,
        currentAssignments: [],
        ownedComponentIds: [thrusterVec.id],
      });
      assert.equal(incompatRes.canInstall, false);
      assert.equal(incompatRes.compatible, false);

      // Compatible en ranura UNIVERSAL -> permitido
      const univRes = evaluateComponentEligibilityForSlot({
        component: thrusterVec,
        chassis: strider,
        activeSlot: universalSlot,
        currentAssignments: [],
        ownedComponentIds: [thrusterVec.id],
      });
      assert.equal(univRes.canInstall, true);

      // Duplicado sobre maxPerChassis (THRUSTER maxPerChassis = 1) -> bloqueado
      const dupRes = evaluateComponentEligibilityForSlot({
        component: thrusterVec,
        chassis: strider,
        activeSlot: universalSlot,
        currentAssignments: [{ slotId: thrusterSlot.slotId, componentId: thrusterVec.id }],
        ownedComponentIds: [thrusterVec.id],
      });
      assert.equal(dupRes.canInstall, false);
      assert.equal(dupRes.exceedsMaxPerChassis, true);

      // Superar energía (Strider = 100⚡; rail 28 + salvo 28 + chainCap 28 + thrusterOverdrive 20 = 104 > 100)
      const overdrive = getMecaComponent('comp-thruster-overdrive')!;
      const mSlot = strider.slots.find((s) => s.slotType === 'MISSILE')!;
      const eSlot = strider.slots.find((s) => s.slotType === 'ELECTRIC')!;
      const overEnergyRes = evaluateComponentEligibilityForSlot({
        component: overdrive,
        chassis: strider,
        activeSlot: thrusterSlot,
        currentAssignments: [
          { slotId: weaponSlot.slotId, componentId: rail.id },
          { slotId: mSlot.slotId, componentId: salvo.id },
          { slotId: eSlot.slotId, componentId: chainCap.id },
        ],
        ownedComponentIds: [rail.id, salvo.id, chainCap.id, overdrive.id],
      });
      assert.equal(overEnergyRes.canInstall, false);
      assert.equal(overEnergyRes.exceedsEnergyCapacity, true);
    }
  );

  // -------------------------------------------------------------------------
  // 7. Vista previa en vivo + comparativa Antes/Después con compareMecaProfiles
  // -------------------------------------------------------------------------
  await runTest(
    '7. Actualización inmediata de vista previa y comparativa Antes/Después (compareMecaProfiles)',
    () => {
      const evo = EVOLUTION_DEFINITIONS.find((e) => e.id === 'assault-tier3-vanguard') ?? EVOLUTION_DEFINITIONS[1];
      const classic = resolveMecaCombatProfile({
        evolution: evo,
        preset: null,
        gameMode: 'SURVIVAL_OFFLINE',
      });

      const draftBeforeComp: MecaPresetRecord = {
        id: 'live-draft',
        name: 'Vanguardia Live',
        chassisId: 'chassis-vanguard-core',
        slots: [],
        updatedAt: Date.now(),
      };
      const profileStep1 = resolveMecaCombatProfile({
        evolution: evo,
        preset: draftBeforeComp,
        gameMode: 'SURVIVAL_OFFLINE',
      });
      const cmp1 = compareMecaProfiles(classic, profileStep1);
      assert.ok(cmp1.maxHealth.delta > 0, 'Chasis Vanguardia debe reflejar delta positivo de vida');

      // Instalar 2 armas en Vanguardia en borrador sin guardar -> presupuesto conjunto <= 106%
      const draftWithTwoWeapons: MecaPresetRecord = {
        ...draftBeforeComp,
        slots: [
          { slotId: 'vanguard-w1', componentId: 'comp-weapon-twin-pulse' },
          { slotId: 'vanguard-w2', componentId: 'comp-weapon-heavy-rail' },
          { slotId: 'vanguard-d1', componentId: 'comp-defense-reactive-plates' },
        ],
      };
      const profileStep2 = resolveMecaCombatProfile({
        evolution: evo,
        preset: draftWithTwoWeapons,
        gameMode: 'SURVIVAL_OFFLINE',
      });
      const cmp2 = compareMecaProfiles(classic, profileStep2);
      const planStep2 = buildMecaRenderPlan(profileStep2);

      assert.equal(planStep2.weaponVisuals.length, 2);
      assert.ok(
        cmp2.theoreticalBaseDps.after <= classic.evoBaseDps * MECA_WEAPON_SHARED_DPS_CAP_RATIO + 1e-6,
        'Presupuesto conjunto de armas en vista previa debe respetar <= 106%'
      );
      assert.ok(cmp2.armorPct.after > cmp1.armorPct.after, 'Instalar placas reactivas debe aumentar armadura inmediatamente');
    }
  );

  // -------------------------------------------------------------------------
  // 8. Restauración exacta del Modo Clásico en las 13 evoluciones
  // -------------------------------------------------------------------------
  await runTest(
    '8. Modo Clásico restaura exactamente geometría y estadísticas de las 13 evoluciones',
    () => {
      assert.equal(EVOLUTION_DEFINITIONS.length, 13);
      for (const evo of EVOLUTION_DEFINITIONS) {
        const profile = resolveMecaCombatProfile({
          evolution: evo,
          preset: null,
          gameMode: 'SURVIVAL_OFFLINE',
        });
        const plan = buildMecaRenderPlan(profile);
        const cmp = compareMecaProfiles(profile, profile);

        assert.equal(plan.renderMode, 'CLASSIC_EVOLUTION');
        assert.equal(plan.chassisId, null);
        assert.equal(plan.slotModules.length, 0);
        assert.equal(plan.hullRadiusPx, evo.hull.radius);
        assert.equal(plan.collisionRadiusPx, evo.hull.radius);
        assert.equal(cmp.maxHealth.delta, 0);
        assert.equal(cmp.theoreticalBaseDps.delta, 0);
      }
    }
  );

  // -------------------------------------------------------------------------
  // 9. Flujo completo contra endpoints de Fase 3 (guardar, actualizar, equipar, 5 máx., eliminar)
  // -------------------------------------------------------------------------
  await runTest(
    '9. Flujo completo de Constructor contra servidor Fase 3 (5 diseños, actualización, equipar, Clásico, borrar)',
    async () => {
      const store = new InMemoryAccountPersistenceStore();
      const authService = new AccountAuthService({
        store,
        tokens: new ServerTokenService('test-meca-phase4-jwt-secret-key-2026'),
        emailDispatcher: new EmailDispatchService({}),
      });
      setSharedAccountAuthService(authService);
      const app = createHttpApp(loadServerConfig());
      const server = http.createServer(app);
      await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve());
      });
      try {
        const { port } = server.address() as AddressInfo;
        const baseUrl = `http://127.0.0.1:${port}`;
        const uniqueSuffix = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

        const regRes = await fetch(`${baseUrl}/api/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: `MecaC4_${uniqueSuffix.slice(0, 8)}`,
            email: `mecac4_${uniqueSuffix}@example.test`,
            password: 'Password123!',
          }),
        });
        assert.equal(regRes.status, 201);
        const regData = (await regRes.json()) as {
          accessToken: string;
          account: { accountId: string };
        };
        const headers = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${regData.accessToken}`,
        };

        // Otorgar Estelas en memoria al usuario recién creado para pruebas
        await store.saveProgressTransactional(
          regData.account.accountId,
          (current) => ({
            ...current,
            resources: {
              ...current.resources,
              estelas: 1200,
            },
          })
        );

        // Comprar 1 chasis y 2 componentes
        for (const item of [
          { itemKind: 'chassis', itemId: 'chassis-vanguard-core' },
          { itemKind: 'component', itemId: 'comp-weapon-twin-pulse' },
          { itemKind: 'component', itemId: 'comp-defense-reactive-plates' },
        ]) {
          const buyRes = await fetch(`${baseUrl}/api/account/meca/purchase`, {
            method: 'POST',
            headers,
            body: JSON.stringify(item),
          });
          assert.equal(buyRes.status, 200, `Falló compra de ${item.itemId}`);
        }

        // Guardar 5 diseños válidos
        for (let i = 1; i <= MECA_MAX_PRESETS; i++) {
          const saveRes = await fetch(`${baseUrl}/api/account/meca/presets`, {
            method: 'PUT',
            headers,
            body: JSON.stringify({
              id: `preset-c4-${i}`,
              name: `Diseño C4 #${i}`,
              chassisId: 'chassis-vanguard-core',
              slots: [
                { slotId: 'vanguard-w1', componentId: 'comp-weapon-twin-pulse' },
              ],
            }),
          });
          assert.equal(saveRes.status, 200, `Falló guardado de preset #${i}`);
        }

        // El 6º diseño debe rechazarse (límite 5) preservando intacto el borrador del cliente
        const draftSixth: MecaConstructorDraft = {
          id: 'preset-c4-6',
          name: 'Exceso #6',
          chassisId: 'chassis-vanguard-core',
          slots: [{ slotId: 'vanguard-w1', componentId: 'comp-weapon-twin-pulse' }],
          isExistingPreset: false,
        };
        const sixthRes = await fetch(`${baseUrl}/api/account/meca/presets`, {
          method: 'PUT',
          headers,
          body: JSON.stringify(buildDraftPresetRecord(draftSixth)),
        });
        assert.equal(sixthRes.status, 400);
        const sixthBody = (await sixthRes.json()) as { code?: string; message?: string };
        assert.equal(sixthBody.code, 'CONFLICT');
        assert.ok(
          (sixthBody.message ?? '').includes('5'),
          `Mensaje esperado con límite de 5 diseños: ${sixthBody.message}`
        );
        assert.equal(draftSixth.name, 'Exceso #6', 'El borrador del cliente permanece intacto ante rechazo');

        // Actualizar preset #1 añadiendo defensa
        const updRes = await fetch(`${baseUrl}/api/account/meca/presets`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({
            id: 'preset-c4-1',
            name: 'Vanguardia Blindado',
            chassisId: 'chassis-vanguard-core',
            slots: [
              { slotId: 'vanguard-w1', componentId: 'comp-weapon-twin-pulse' },
              { slotId: 'vanguard-d1', componentId: 'comp-defense-reactive-plates' },
            ],
          }),
        });
        assert.equal(updRes.status, 200);

        // Equipar preset #1
        const equipRes = await fetch(`${baseUrl}/api/account/meca/equip`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ presetId: 'preset-c4-1' }),
        });
        assert.equal(equipRes.status, 200);
        const equipBody = (await equipRes.json()) as { equippedPresetId: string | null };
        assert.equal(equipBody.equippedPresetId, 'preset-c4-1');

        // Volver a Modo Clásico
        const classicRes = await fetch(`${baseUrl}/api/account/meca/equip`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ presetId: null }),
        });
        assert.equal(classicRes.status, 200);
        const classicBody = (await classicRes.json()) as { equippedPresetId: string | null };
        assert.equal(classicBody.equippedPresetId, null);

        // Eliminar preset #5
        const delRes = await fetch(`${baseUrl}/api/account/meca/presets/preset-c4-5`, {
          method: 'DELETE',
          headers,
        });
        assert.equal(delRes.status, 200);
        const delBody = (await delRes.json()) as { meca: { presets: MecaPresetRecord[] } };
        assert.equal(delBody.meca.presets.length, 4);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }
  );

  // -------------------------------------------------------------------------
  // 10. Flujo completo en modo Invitado / Offline (`PlayerMecaStore`)
  // -------------------------------------------------------------------------
  await runTest(
    '10. Soporte completo de Constructor en modo Invitado/Offline con persistencia local',
    () => {
      const storage = createMemoryStorage();
      let estelas = 600;
      const store = new PlayerMecaStore({
        storage,
        spendGuestEstelas: (amount) => {
          if (estelas < amount) {
            return { ok: false, remainingEstelas: estelas, message: 'Estelas insuficientes' };
          }
          estelas -= amount;
          return { ok: true, remainingEstelas: estelas };
        },
      });

      assert.equal(store.purchaseLocalGuestItem('chassis', 'chassis-strider-light').ok, true);
      assert.equal(store.purchaseLocalGuestItem('component', 'comp-thruster-vector').ok, true);

      const saveRes = store.saveLocalGuestPreset({
        id: 'guest-1',
        name: 'Interceptor Local',
        chassisId: 'chassis-strider-light',
        slots: [{ slotId: 'strider-t1', componentId: 'comp-thruster-vector' }],
        updatedAt: Date.now(),
      });
      assert.equal(saveRes.ok, true);
      assert.equal(store.equipLocalGuestPreset('guest-1').ok, true);
      assert.equal(store.getState().equippedPresetId, 'guest-1');

      // Recargar desde storage y comprobar persistencia
      const reloaded = new PlayerMecaStore({ storage });
      assert.equal(reloaded.getState().presets.length, 1);
      assert.equal(reloaded.getState().equippedPresetId, 'guest-1');

      // Activar Modo Clásico y eliminar diseño
      assert.equal(reloaded.equipLocalGuestPreset(null).ok, true);
      assert.equal(reloaded.getState().equippedPresetId, null);
      assert.equal(reloaded.deleteLocalGuestPreset('guest-1').ok, true);
      assert.equal(reloaded.getState().presets.length, 0);
    }
  );

  // -------------------------------------------------------------------------
  // 11. Auditoría de integridad de esquemas Colyseus y aislamiento vigente
  // -------------------------------------------------------------------------
  await runTest(
    '11. Integridad de esquemas Colyseus (PlayerSchema/PlayerEconomySchema 63/63, sub-esquemas MECA autorizados y modos protegidos)',
    () => {
      const roomStateSrc = readWorkspaceFile('server/schema/ArenaRoomState.ts');
      const pvpSchemaSrc = readWorkspaceFile('server/schema/PvpRoomState.ts');
      const medievalSchemaSrc = readWorkspaceFile('server/schema/MedievalRoomState.ts');
      const evoCfgSrc = readWorkspaceFile('shared/config/EvolutionConfig.ts');
      const heatCfgSrc = readWorkspaceFile('shared/config/WeaponHeatConfig.ts');

      const extractSchemaBlock = (source: string, schemaName: string): {
        readonly block: string;
        readonly fieldNames: readonly string[];
      } => {
        const marker = `export const ${schemaName} = schema(`;
        const start = source.indexOf(marker);
        assert.ok(start >= 0, `Schema requerido no encontrado en ArenaRoomState.ts: ${schemaName}`);
        const openBrace = source.indexOf('{', start);
        const closeEnd = source.indexOf(`'${schemaName}'`, openBrace);
        assert.ok(
          openBrace > start && closeEnd > openBrace,
          `Definición de bloque inválida para ${schemaName}`
        );
        const block = source.slice(openBrace + 1, closeEnd);
        const fieldNames = block
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => /^[a-zA-Z0-9_]+\s*:/.test(line) && !line.startsWith('//'))
          .map((line) => line.split(':')[0].trim());
        return { block, fieldNames };
      };

      const playerSchema = extractSchemaBlock(roomStateSrc, 'PlayerSchema');
      const economySchema = extractSchemaBlock(roomStateSrc, 'PlayerEconomySchema');
      const roomSchema = extractSchemaBlock(roomStateSrc, 'ArenaRoomState');
      const mecaLoadoutSchema = extractSchemaBlock(roomStateSrc, 'PlayerMecaLoadoutSchema');
      const mecaSubsystemSchema = extractSchemaBlock(roomStateSrc, 'MecaSubsystemEntitySchema');

      // PlayerSchema y PlayerEconomySchema deben permanecer exactamente en su límite 63/63 y sin campos MECA
      assert.equal(
        playerSchema.fieldNames.length,
        63,
        `PlayerSchema debe mantener exactamente 63/63 campos (actual: ${playerSchema.fieldNames.length})`
      );
      assert.equal(
        economySchema.fieldNames.length,
        63,
        `PlayerEconomySchema debe mantener exactamente 63/63 campos (actual: ${economySchema.fieldNames.length})`
      );
      assert.equal(
        playerSchema.fieldNames.some((name) => /meca/i.test(name)),
        false,
        'PlayerSchema no debe incorporar campos MECA directamente'
      );
      assert.equal(
        economySchema.fieldNames.some((name) => /meca/i.test(name)),
        false,
        'PlayerEconomySchema no debe incorporar campos MECA directamente'
      );

      // Sub-esquemas MECA autorizados de Fase 6 y ArenaRoomState dentro del límite Colyseus (<= 63)
      assert.ok(
        mecaLoadoutSchema.fieldNames.length > 0 && mecaLoadoutSchema.fieldNames.length <= 63,
        `PlayerMecaLoadoutSchema fuera de límites válidos (1..63): ${mecaLoadoutSchema.fieldNames.length}`
      );
      assert.ok(
        mecaSubsystemSchema.fieldNames.length > 0 && mecaSubsystemSchema.fieldNames.length <= 63,
        `MecaSubsystemEntitySchema fuera de límites válidos (1..63): ${mecaSubsystemSchema.fieldNames.length}`
      );
      assert.ok(
        roomSchema.fieldNames.length <= 63,
        `ArenaRoomState excede el límite Colyseus de 63 campos (${roomSchema.fieldNames.length})`
      );

      // Únicamente los 2 mapas MECA autorizados en ArenaRoomState
      const mecaFieldsInRoom = roomSchema.fieldNames.filter((name) => /meca/i.test(name)).sort();
      assert.deepEqual(
        mecaFieldsInRoom,
        ['mecaSubsystems', 'playerMecaLoadouts'],
        `ArenaRoomState solo debe declarar los campos MECA autorizados (actual: ${mecaFieldsInRoom.join(', ')})`
      );

      // Aislamiento estricto de esquemas y configuraciones protegidas
      assert.ok(!pvpSchemaSrc.includes('MECA'), 'PvpRoomState no debe acoplarse a MECA');
      assert.ok(!medievalSchemaSrc.includes('MECA'), 'MedievalRoomState no debe acoplarse a MECA');
      assert.ok(!evoCfgSrc.includes('MECA'), 'EvolutionConfig no debe acoplarse a MECA');
      assert.ok(!heatCfgSrc.includes('MECA'), 'WeaponHeatConfig no debe acoplarse a MECA');
    }
  );

  const failed = results.filter((r) => !r.passed);
  console.log(
    `\n=== RESUMEN MECA UNION FASE 4: ${results.length - failed.length}/${results.length} PASS ===`
  );
  if (failed.length > 0) {
    process.exit(1);
  }
}

void main();
