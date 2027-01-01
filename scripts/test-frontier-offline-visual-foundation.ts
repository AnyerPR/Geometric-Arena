/**
 * Stage 7.1 — Fundación Visual Unificada verification test
 *
 * Verifies deterministic 1:1 coverage and integrity of `FrontierVisualSpecs.ts` across:
 * - All 14 existing buildable/colony structures (+ 3 legacy Stage 1 fallbacks)
 * - All 5 base resources + 5 crafted components
 * - All 3 enemy archetypes
 * - Hex palette parsing, non-empty primitive geometry, and distinct silhouettes
 * - Zero unintended mutations to Stage 1–6 catalog counts
 */
import assert from 'node:assert/strict';
import {
  ENEMY_ARCHETYPE_SPECS,
  FRONTIER_ALL_BUILD_BLUEPRINTS,
  FRONTIER_BUILD_CATALOG,
  FRONTIER_CRAFTED_COMPONENTS,
  FRONTIER_ENEMY_VISUAL_SPECS,
  FRONTIER_PROGRESSION_BLUEPRINTS,
  FRONTIER_REQUIRED_ENEMY_ARCHETYPES,
  FRONTIER_REQUIRED_RESOURCE_VISUAL_KEYS,
  FRONTIER_REQUIRED_STRUCTURE_KINDS,
  FRONTIER_RESOURCE_VISUAL_SPECS,
  FRONTIER_STORABLE_RESOURCE_KEYS,
  FRONTIER_STRUCTURE_VISUAL_SPECS,
  FRONTIER_WORKSTATION_RECIPES,
  getEnemyVisualSpec,
  getResourceVisualSpec,
  getStructureVisualSpec,
  hexColorToNumber,
  type FrontierVisualPrimitive,
} from '../src/frontier';

let passed = 0;
function test(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`  [PASS] ${name}`);
}

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

function assertValidPrimitive(prim: FrontierVisualPrimitive, ctx: string): void {
  if (prim.kind === 'rect') {
    assert.ok(prim.w > 0 && prim.h > 0, `${ctx}: rect dimensions must be positive`);
    if (prim.fill) assert.match(prim.fill, HEX_RE, `${ctx}: invalid rect fill ${prim.fill}`);
    if (prim.stroke) assert.match(prim.stroke, HEX_RE, `${ctx}: invalid rect stroke ${prim.stroke}`);
  } else if (prim.kind === 'circle') {
    assert.ok(prim.r > 0, `${ctx}: circle radius must be positive`);
    if (prim.fill) assert.match(prim.fill, HEX_RE, `${ctx}: invalid circle fill ${prim.fill}`);
    if (prim.stroke) assert.match(prim.stroke, HEX_RE, `${ctx}: invalid circle stroke ${prim.stroke}`);
  } else if (prim.kind === 'polygon') {
    assert.ok(prim.points.length >= 3, `${ctx}: polygon must have >= 3 points`);
    if (prim.fill) assert.match(prim.fill, HEX_RE, `${ctx}: invalid polygon fill ${prim.fill}`);
    if (prim.stroke) assert.match(prim.stroke, HEX_RE, `${ctx}: invalid polygon stroke ${prim.stroke}`);
  } else if (prim.kind === 'line') {
    assert.match(prim.stroke, HEX_RE, `${ctx}: invalid line stroke ${prim.stroke}`);
    if (prim.strokeWidth !== undefined) {
      assert.ok(prim.strokeWidth > 0, `${ctx}: line strokeWidth must be positive`);
    }
  }
}

console.log('\n=== Frontier Stage 7.1 — Fundación Visual Unificada Tests ===');

test('Stage 1–6 catalog counts remain unchanged (Phase 7.1 adds no new gameplay items)', () => {
  assert.equal(FRONTIER_BUILD_CATALOG.length, 10);
  assert.equal(FRONTIER_PROGRESSION_BLUEPRINTS.length, 4);
  assert.equal(FRONTIER_ALL_BUILD_BLUEPRINTS.length, 14);
  assert.equal(FRONTIER_CRAFTED_COMPONENTS.length, 5);
  assert.equal(FRONTIER_WORKSTATION_RECIPES.length, 7);
});

test('All 14 existing structures have dedicated valid visual specs and distinct silhouettes', () => {
  assert.equal(FRONTIER_REQUIRED_STRUCTURE_KINDS.length, 14);
  const signatures = new Set<string>();

  for (const bp of FRONTIER_ALL_BUILD_BLUEPRINTS) {
    assert.ok(
      FRONTIER_REQUIRED_STRUCTURE_KINDS.includes(bp.id),
      `Blueprint ${bp.id} must be listed in FRONTIER_REQUIRED_STRUCTURE_KINDS`
    );
    const spec = FRONTIER_STRUCTURE_VISUAL_SPECS[bp.kind];
    assert.ok(spec, `Missing visual spec for structure ${bp.kind}`);
    assert.equal(spec.kind, bp.kind);
    assert.equal(getStructureVisualSpec(bp.kind), spec);
    assert.ok(spec.roleLabel.trim().length > 0, `${bp.kind}: empty roleLabel`);
    assert.ok(spec.halfExtentPx >= 20 && spec.halfExtentPx <= 60, `${bp.kind}: invalid halfExtentPx`);
    assert.ok(spec.staticPrimitives.length >= 2, `${bp.kind}: staticPrimitives too sparse`);

    for (const color of [
      spec.palette.base,
      spec.palette.surface,
      spec.palette.accent,
      spec.palette.highlight,
    ]) {
      assert.match(color, HEX_RE, `${bp.kind}: invalid palette color ${color}`);
      const num = hexColorToNumber(color);
      assert.ok(Number.isInteger(num) && num >= 0 && num <= 0xffffff);
    }

    for (const p of spec.staticPrimitives) assertValidPrimitive(p, `${bp.kind}:static`);
    for (const p of spec.dynamicPrimitives) assertValidPrimitive(p, `${bp.kind}:dynamic`);
    for (const p of spec.catalogOnlyPrimitives ?? []) assertValidPrimitive(p, `${bp.kind}:catalog`);

    const sig = JSON.stringify({
      s: spec.staticPrimitives,
      d: spec.dynamicPrimitives,
    });
    assert.ok(!signatures.has(sig), `${bp.kind}: duplicate silhouette geometry detected`);
    signatures.add(sig);
  }
});

test('Functional radius metadata matches core, relay & turret visual cues', () => {
  assert.equal(FRONTIER_STRUCTURE_VISUAL_SPECS.COLONY_CORE.functionalRadiusPx, 760);
  assert.equal(FRONTIER_STRUCTURE_VISUAL_SPECS.TURRET.functionalRadiusPx, 380);
  assert.equal(FRONTIER_STRUCTURE_VISUAL_SPECS.HEAVY_TURRET.functionalRadiusPx, 460);
  assert.equal(FRONTIER_STRUCTURE_VISUAL_SPECS.GENERATOR.functionalRadiusPx, 420);
  assert.equal(FRONTIER_STRUCTURE_VISUAL_SPECS.SOLAR_CAPACITOR.functionalRadiusPx, 420);
});

test('All 5 base resources and 5 crafted components have dedicated valid visual specs', () => {
  assert.equal(FRONTIER_REQUIRED_RESOURCE_VISUAL_KEYS.length, 10);
  const baseKeys = ['minerals', 'alloy', 'crystal', 'biomass', 'energy'] as const;
  const componentKeys = FRONTIER_CRAFTED_COMPONENTS.map((c) => c.id);

  for (const key of [...baseKeys, ...componentKeys, ...FRONTIER_STORABLE_RESOURCE_KEYS]) {
    const spec = getResourceVisualSpec(key);
    assert.equal(spec.id, key, `Resource visual spec mismatch for ${key}`);
    assert.ok(spec.primitives.length >= 2, `${key}: resource primitives too sparse`);
    assert.match(spec.accentHex, HEX_RE, `${key}: invalid accentHex`);
    for (const p of spec.primitives) assertValidPrimitive(p, `resource:${key}`);
  }

  const sigs = new Set<string>();
  for (const key of FRONTIER_REQUIRED_RESOURCE_VISUAL_KEYS) {
    const spec = FRONTIER_RESOURCE_VISUAL_SPECS[key];
    const sig = JSON.stringify(spec.primitives);
    assert.ok(!sigs.has(sig), `Duplicate resource visual geometry for ${key}`);
    sigs.add(sig);
  }
});

test('All 3 enemy archetypes have 1:1 shared visual specs matching ENEMY_ARCHETYPE_SPECS', () => {
  assert.equal(FRONTIER_REQUIRED_ENEMY_ARCHETYPES.length, 3);
  const hullSigs = new Set<string>();

  for (const arch of FRONTIER_REQUIRED_ENEMY_ARCHETYPES) {
    assert.ok(ENEMY_ARCHETYPE_SPECS[arch], `Missing combat spec for ${arch}`);
    const spec = FRONTIER_ENEMY_VISUAL_SPECS[arch];
    assert.ok(spec, `Missing visual spec for enemy ${arch}`);
    assert.equal(getEnemyVisualSpec(arch), spec);
    assert.ok(spec.hullPoints.length >= 4, `${arch}: hullPoints too small`);
    assert.ok(spec.detailPrimitives.length >= 1, `${arch}: missing detailPrimitives`);
    assert.ok(spec.coreRadiusPx > 0 && spec.auraRadiusPx > spec.coreRadiusPx);

    for (const c of [
      spec.palette.hullFill,
      spec.palette.hullStroke,
      spec.palette.coreGlow,
      spec.palette.plumeColor,
    ]) {
      assert.match(c, HEX_RE, `${arch}: invalid enemy palette hex ${c}`);
    }
    for (const p of spec.detailPrimitives) assertValidPrimitive(p, `enemy:${arch}`);

    const sig = JSON.stringify(spec.hullPoints);
    assert.ok(!hullSigs.has(sig), `Duplicate enemy hull silhouette for ${arch}`);
    hullSigs.add(sig);
  }
});

console.log(`\nFrontier Stage 7.1 Visual Foundation tests passed: ${passed}/${passed}\n`);
