/**
 * GEOMETRIC ARENA: FRONTIER — Unified Visual Specifications (Stage 7.1)
 *
 * Single source of truth for visual geometry, palettes, functional roles, and
 * tactical metadata shared between:
 *  - React UI catalog/HUD/drawer SVG glyphs (`FrontierVisualGlyphs.tsx`)
 *  - Phaser 4 world rendering & texture baking (`FrontierScene.ts`)
 *  - Automated visual correspondence tests (Node, DOM-independent)
 *
 * Coordinate conventions:
 *  - Structures: canonical world-unit space centered at (0, 0) within [-40..+40]
 *    (matching `FRONTIER_BUILD_CONFIG.GRID_CELL_PX = 80`).
 *  - Resources & Crafted Components: centered at (0, 0) within [-24..+24] (`48×48`).
 *  - Enemies: centered at (0, 0) facing +X (0 rad) within [-28..+28] (`56×56`),
 *    matching the exact combat hull geometry rendered in `FrontierScene.ts`.
 */

import type { FrontierModularBlueprintId } from './FrontierBuildCatalog';
import type {
  FrontierBaseResourceKey,
  FrontierCraftedComponentKey,
} from './FrontierColonyEconomy';
import type {
  FrontierEnemyArchetype,
  FrontierStructureKind,
} from './FrontierOfflineTypes';
import type { FrontierPoiArchetype } from './FrontierPoiSystem';

export type FrontierResourceVisualKey =
  | FrontierBaseResourceKey
  | 'energy'
  | FrontierCraftedComponentKey;

export type FrontierVisualPoint = readonly [number, number];

export type FrontierVisualPrimitive =
  | {
      readonly kind: 'rect';
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
      readonly rx?: number;
      readonly fill?: string;
      readonly fillAlpha?: number;
      readonly stroke?: string;
      readonly strokeAlpha?: number;
      readonly strokeWidth?: number;
      readonly pulseAlphaMin?: number;
      readonly pulseAlphaMax?: number;
    }
  | {
      readonly kind: 'circle';
      readonly cx: number;
      readonly cy: number;
      readonly r: number;
      readonly fill?: string;
      readonly fillAlpha?: number;
      readonly stroke?: string;
      readonly strokeAlpha?: number;
      readonly strokeWidth?: number;
      readonly pulseAlphaMin?: number;
      readonly pulseAlphaMax?: number;
      readonly pulseRadiusDelta?: number;
    }
  | {
      readonly kind: 'polygon';
      readonly points: readonly FrontierVisualPoint[];
      readonly fill?: string;
      readonly fillAlpha?: number;
      readonly stroke?: string;
      readonly strokeAlpha?: number;
      readonly strokeWidth?: number;
      readonly pulseAlphaMin?: number;
      readonly pulseAlphaMax?: number;
    }
  | {
      readonly kind: 'line';
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
      readonly stroke: string;
      readonly strokeAlpha?: number;
      readonly strokeWidth?: number;
    };

export interface FrontierStructureVisualSpec {
  readonly kind: FrontierStructureKind;
  readonly roleLabel: string;
  readonly palette: {
    readonly base: string;
    readonly surface: string;
    readonly accent: string;
    readonly highlight: string;
  };
  /** Canonical SVG / texture viewBox half-extent in world pixels (default 44 -> 88x88). */
  readonly halfExtentPx: number;
  /** Optional functional radius shown during build preview & selection (e.g., turret range or relay link). */
  readonly functionalRadiusPx?: number;
  readonly functionalRadiusLabel?: string;
  /** Static structural geometry baked once into Phaser GPU textures and rendered in React SVG. */
  readonly staticPrimitives: readonly FrontierVisualPrimitive[];
  /** Dynamic animated overlays (pulsing cores, glow lenses, energy bars) layered over static base. */
  readonly dynamicPrimitives: readonly FrontierVisualPrimitive[];
  /** Additional static illustration-only cues for catalog cards (e.g., closed energy gate beam). */
  readonly catalogOnlyPrimitives?: readonly FrontierVisualPrimitive[];
}

export interface FrontierResourceVisualSpec {
  readonly id: FrontierResourceVisualKey;
  readonly label: string;
  readonly shortLabel: string;
  readonly group: 'BASE' | 'COMPONENT';
  readonly accentHex: string;
  readonly halfExtentPx: number;
  readonly primitives: readonly FrontierVisualPrimitive[];
}

export interface FrontierEnemyVisualSpec {
  readonly archetype: FrontierEnemyArchetype;
  readonly name: string;
  readonly roleLabel: string;
  readonly threatTier: 'LIGERO' | 'ASALTO' | 'ASEDIO';
  readonly palette: {
    readonly hullFill: string;
    readonly hullStroke: string;
    readonly coreGlow: string;
    readonly plumeColor: string;
  };
  readonly halfExtentPx: number;
  /** Exact canonical hull polygon (facing +X, world px) shared by Phaser and React SVG. */
  readonly hullPoints: readonly FrontierVisualPoint[];
  readonly detailPrimitives: readonly FrontierVisualPrimitive[];
  readonly coreRadiusPx: number;
  readonly auraRadiusPx: number;
  readonly plumeOriginX: number;
  readonly plumeBaseLen: number;
  readonly plumeHalfWidth: number;
}

// ============================================================================
// Geometry Helpers (Pure, Deterministic)
// ============================================================================

function regularPolygonPoints(
  sides: number,
  radius: number,
  startAngleRad: number
): readonly FrontierVisualPoint[] {
  const pts: FrontierVisualPoint[] = [];
  for (let i = 0; i < sides; i++) {
    const a = startAngleRad + (i * Math.PI * 2) / sides;
    pts.push([
      Math.round(Math.cos(a) * radius * 100) / 100,
      Math.round(Math.sin(a) * radius * 100) / 100,
    ]);
  }
  return Object.freeze(pts);
}

function chamferRectPoints(halfW: number, halfH: number, bevel: number): readonly FrontierVisualPoint[] {
  return Object.freeze([
    [-halfW + bevel, -halfH],
    [halfW - bevel, -halfH],
    [halfW, -halfH + bevel],
    [halfW, halfH - bevel],
    [halfW - bevel, halfH],
    [-halfW + bevel, halfH],
    [-halfW, halfH - bevel],
    [-halfW, -halfH + bevel],
  ]);
}

function freezePrimitives(
  items: readonly FrontierVisualPrimitive[]
): readonly FrontierVisualPrimitive[] {
  return Object.freeze(items);
}

function freezePoints(
  points: readonly FrontierVisualPoint[]
): readonly FrontierVisualPoint[] {
  return Object.freeze(points);
}

export function hexColorToNumber(hex: string, fallback: number = 0x38bdf8): number {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const parsed = Number.parseInt(clean, 16);
  return Number.isFinite(parsed) ? parsed : fallback;
}

// ============================================================================
// 1. ALL 14 PLAYABLE STRUCTURES (+ 3 Legacy Stage-1 Fallbacks)
// ============================================================================

export const FRONTIER_REQUIRED_STRUCTURE_KINDS: readonly FrontierModularBlueprintId[] = Object.freeze([
  'MODULAR_FLOOR',
  'REINFORCED_PLATFORM',
  'WALL_SEGMENT',
  'GATE_DOOR',
  'MODULAR_CORNER',
  'COLONY_CORE',
  'GENERATOR',
  'STORAGE_DEPOT',
  'WORKSTATION',
  'TURRET',
  'SOLAR_CAPACITOR',
  'ARMORED_WALL',
  'HEAVY_TURRET',
  'CORE_SHIELD_PYLON',
]);

export const FRONTIER_STRUCTURE_VISUAL_SPECS: Readonly<
  Record<FrontierStructureKind, FrontierStructureVisualSpec>
> = Object.freeze({
  MODULAR_FLOOR: Object.freeze({
    kind: 'MODULAR_FLOOR',
    roleLabel: 'Cimiento modular',
    palette: {
      base: '#162231',
      surface: '#1e293b',
      accent: '#64748b',
      highlight: '#94a3b8',
    },
    halfExtentPx: 44,
    staticPrimitives: freezePrimitives([
      {
        kind: 'rect',
        x: -38,
        y: -38,
        w: 76,
        h: 76,
        rx: 4,
        fill: '#1e293b',
        fillAlpha: 0.84,
        stroke: '#64748b',
        strokeAlpha: 0.92,
        strokeWidth: 2,
      },
      {
        kind: 'rect',
        x: -30,
        y: -30,
        w: 60,
        h: 60,
        rx: 2,
        fill: '#14202e',
        fillAlpha: 0.72,
        stroke: '#475569',
        strokeAlpha: 0.65,
        strokeWidth: 1.2,
      },
      // Structural floor cross-seams
      { kind: 'line', x1: -30, y1: 0, x2: 30, y2: 0, stroke: '#475569', strokeAlpha: 0.55, strokeWidth: 1.1 },
      { kind: 'line', x1: 0, y1: -30, x2: 0, y2: 30, stroke: '#475569', strokeAlpha: 0.55, strokeWidth: 1.1 },
      // 4 deck alignment rivets
      { kind: 'circle', cx: -33, cy: -33, r: 2, fill: '#94a3b8', fillAlpha: 0.8 },
      { kind: 'circle', cx: 33, cy: -33, r: 2, fill: '#94a3b8', fillAlpha: 0.8 },
      { kind: 'circle', cx: -33, cy: 33, r: 2, fill: '#94a3b8', fillAlpha: 0.8 },
      { kind: 'circle', cx: 33, cy: 33, r: 2, fill: '#94a3b8', fillAlpha: 0.8 },
    ]),
    dynamicPrimitives: freezePrimitives([]),
  }),

  REINFORCED_PLATFORM: Object.freeze({
    kind: 'REINFORCED_PLATFORM',
    roleLabel: 'Base blindada',
    palette: {
      base: '#0f172a',
      surface: '#1b2a41',
      accent: '#94a3b8',
      highlight: '#38bdf8',
    },
    halfExtentPx: 44,
    staticPrimitives: freezePrimitives([
      {
        kind: 'polygon',
        points: chamferRectPoints(38, 38, 7),
        fill: '#0f172a',
        fillAlpha: 0.92,
        stroke: '#94a3b8',
        strokeAlpha: 0.96,
        strokeWidth: 2.6,
      },
      {
        kind: 'rect',
        x: -30,
        y: -30,
        w: 60,
        h: 60,
        rx: 3,
        fill: '#16253b',
        fillAlpha: 0.8,
        stroke: '#38bdf8',
        strokeAlpha: 0.52,
        strokeWidth: 1.5,
      },
      // Diagonal armor truss ribs
      { kind: 'line', x1: -28, y1: -28, x2: -14, y2: -14, stroke: '#64748b', strokeAlpha: 0.75, strokeWidth: 1.8 },
      { kind: 'line', x1: 28, y1: -28, x2: 14, y2: -14, stroke: '#64748b', strokeAlpha: 0.75, strokeWidth: 1.8 },
      { kind: 'line', x1: -28, y1: 28, x2: -14, y2: 14, stroke: '#64748b', strokeAlpha: 0.75, strokeWidth: 1.8 },
      { kind: 'line', x1: 28, y1: 28, x2: 14, y2: 14, stroke: '#64748b', strokeAlpha: 0.75, strokeWidth: 1.8 },
      // Central heavy mounting ring
      {
        kind: 'polygon',
        points: regularPolygonPoints(8, 13, Math.PI / 8),
        fill: '#0f1c2e',
        fillAlpha: 0.9,
        stroke: '#38bdf8',
        strokeAlpha: 0.65,
        strokeWidth: 1.4,
      },
      // 4 reinforced bulkhead bolts
      { kind: 'circle', cx: -32, cy: -32, r: 2.6, fill: '#cbd5e1', fillAlpha: 0.9 },
      { kind: 'circle', cx: 32, cy: -32, r: 2.6, fill: '#cbd5e1', fillAlpha: 0.9 },
      { kind: 'circle', cx: -32, cy: 32, r: 2.6, fill: '#cbd5e1', fillAlpha: 0.9 },
      { kind: 'circle', cx: 32, cy: 32, r: 2.6, fill: '#cbd5e1', fillAlpha: 0.9 },
    ]),
    dynamicPrimitives: freezePrimitives([]),
  }),

  WALL_SEGMENT: Object.freeze({
    kind: 'WALL_SEGMENT',
    roleLabel: 'Barrera perimetral',
    palette: {
      base: '#081b2b',
      surface: '#0c2438',
      accent: '#38bdf8',
      highlight: '#7dd3fc',
    },
    halfExtentPx: 48,
    staticPrimitives: freezePrimitives([
      // Main perimeter bulkhead (94px spans 80px cell + 14px joint overlap)
      {
        kind: 'rect',
        x: -46,
        y: -7.5,
        w: 92,
        h: 15,
        rx: 2,
        fill: '#0c2438',
        fillAlpha: 0.96,
        stroke: '#38bdf8',
        strokeAlpha: 0.96,
        strokeWidth: 2.2,
      },
      // Inner armored spine
      {
        kind: 'rect',
        x: -38,
        y: -2.6,
        w: 76,
        h: 5.2,
        fill: '#7dd3fc',
        fillAlpha: 0.58,
      },
      // End coupling clamps
      {
        kind: 'rect',
        x: -45,
        y: -9,
        w: 8,
        h: 18,
        fill: '#0f2d45',
        fillAlpha: 0.98,
        stroke: '#38bdf8',
        strokeAlpha: 0.92,
        strokeWidth: 1.4,
      },
      {
        kind: 'rect',
        x: 37,
        y: -9,
        w: 8,
        h: 18,
        fill: '#0f2d45',
        fillAlpha: 0.98,
        stroke: '#38bdf8',
        strokeAlpha: 0.92,
        strokeWidth: 1.4,
      },
      // Center seam rib
      { kind: 'line', x1: 0, y1: -7.5, x2: 0, y2: 7.5, stroke: '#0284c7', strokeAlpha: 0.85, strokeWidth: 2 },
    ]),
    dynamicPrimitives: freezePrimitives([]),
  }),

  ARMORED_WALL: Object.freeze({
    kind: 'ARMORED_WALL',
    roleLabel: 'Fortificación pesada',
    palette: {
      base: '#17143a',
      surface: '#1e1b4b',
      accent: '#818cf8',
      highlight: '#c7d2fe',
    },
    halfExtentPx: 48,
    staticPrimitives: freezePrimitives([
      // Heavy composite outer barrier
      {
        kind: 'polygon',
        points: chamferRectPoints(47, 9.5, 3),
        fill: '#1e1b4b',
        fillAlpha: 0.98,
        stroke: '#818cf8',
        strokeAlpha: 0.98,
        strokeWidth: 2.6,
      },
      // Twin armored horizontal ridges
      { kind: 'rect', x: -37, y: -5.5, w: 74, h: 3.2, fill: '#c7d2fe', fillAlpha: 0.62 },
      { kind: 'rect', x: -37, y: 2.3, w: 74, h: 3.2, fill: '#c7d2fe', fillAlpha: 0.62 },
      // Central heavy bastion lock
      {
        kind: 'polygon',
        points: chamferRectPoints(11, 11, 3),
        fill: '#312e81',
        fillAlpha: 0.98,
        stroke: '#a5b4fc',
        strokeAlpha: 0.95,
        strokeWidth: 1.8,
      },
      { kind: 'circle', cx: 0, cy: 0, r: 3.4, fill: '#e0e7ff', fillAlpha: 0.92 },
      // End reinforced clamps
      { kind: 'rect', x: -46, y: -10.5, w: 9, h: 21, fill: '#312e81', fillAlpha: 0.98, stroke: '#818cf8', strokeAlpha: 0.95, strokeWidth: 1.5 },
      { kind: 'rect', x: 37, y: -10.5, w: 9, h: 21, fill: '#312e81', fillAlpha: 0.98, stroke: '#818cf8', strokeAlpha: 0.95, strokeWidth: 1.5 },
    ]),
    dynamicPrimitives: freezePrimitives([]),
  }),

  GATE_DOOR: Object.freeze({
    kind: 'GATE_DOOR',
    roleLabel: 'Acceso eléctrico [E]',
    palette: {
      base: '#0a2030',
      surface: '#0f293b',
      accent: '#22d3ee',
      highlight: '#a5f3fc',
    },
    halfExtentPx: 48,
    staticPrimitives: freezePrimitives([
      // Left & right armored edge gate pylons
      {
        kind: 'rect',
        x: -42,
        y: -9.5,
        w: 15,
        h: 19,
        rx: 2,
        fill: '#0f293b',
        fillAlpha: 0.98,
        stroke: '#22d3ee',
        strokeAlpha: 0.96,
        strokeWidth: 2,
      },
      {
        kind: 'rect',
        x: 27,
        y: -9.5,
        w: 15,
        h: 19,
        rx: 2,
        fill: '#0f293b',
        fillAlpha: 0.98,
        stroke: '#22d3ee',
        strokeAlpha: 0.96,
        strokeWidth: 2,
      },
      // Inner emitter nozzles
      { kind: 'rect', x: -27, y: -4.5, w: 4, h: 9, fill: '#67e8f9', fillAlpha: 0.9 },
      { kind: 'rect', x: 23, y: -4.5, w: 4, h: 9, fill: '#67e8f9', fillAlpha: 0.9 },
    ]),
    // Note: in Phaser, live sliding energy doors animate smoothly from doorOpenProgress;
    // catalogOnlyPrimitives show the iconic closed energy laser barrier in UI cards.
    dynamicPrimitives: freezePrimitives([]),
    catalogOnlyPrimitives: freezePrimitives([
      {
        kind: 'rect',
        x: -23,
        y: -5,
        w: 46,
        h: 10,
        fill: '#22d3ee',
        fillAlpha: 0.55,
        stroke: '#a5f3fc',
        strokeAlpha: 0.95,
        strokeWidth: 1.6,
      },
      { kind: 'line', x1: -22, y1: 0, x2: 22, y2: 0, stroke: '#ecfeff', strokeAlpha: 0.92, strokeWidth: 2 },
    ]),
  }),

  MODULAR_CORNER: Object.freeze({
    kind: 'MODULAR_CORNER',
    roleLabel: 'Pilar de unión',
    palette: {
      base: '#081b2b',
      surface: '#0c2438',
      accent: '#0ea5e9',
      highlight: '#7dd3fc',
    },
    halfExtentPx: 32,
    staticPrimitives: freezePrimitives([
      // Armored corner bastion junction
      {
        kind: 'polygon',
        points: chamferRectPoints(12, 12, 3),
        fill: '#0c2438',
        fillAlpha: 0.98,
        stroke: '#38bdf8',
        strokeAlpha: 0.98,
        strokeWidth: 2.2,
      },
      // Diagonal structural brackets
      { kind: 'line', x1: -9, y1: -9, x2: 9, y2: 9, stroke: '#0284c7', strokeAlpha: 0.65, strokeWidth: 1.4 },
      { kind: 'line', x1: 9, y1: -9, x2: -9, y2: 9, stroke: '#0284c7', strokeAlpha: 0.65, strokeWidth: 1.4 },
      // Central lock node
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 4.5,
        fill: '#7dd3fc',
        fillAlpha: 0.94,
        stroke: '#e0f2fe',
        strokeAlpha: 0.9,
        strokeWidth: 1.1,
      },
    ]),
    dynamicPrimitives: freezePrimitives([]),
    catalogOnlyPrimitives: freezePrimitives([
      // Subtle L-edge alignment arms in catalog so corner function is immediately obvious
      { kind: 'rect', x: 11, y: -4.5, w: 14, h: 9, fill: '#0c2438', fillAlpha: 0.72, stroke: '#38bdf8', strokeAlpha: 0.65, strokeWidth: 1.2 },
      { kind: 'rect', x: -4.5, y: 11, w: 9, h: 14, fill: '#0c2438', fillAlpha: 0.72, stroke: '#38bdf8', strokeAlpha: 0.65, strokeWidth: 1.2 },
    ]),
  }),

  COLONY_CORE: Object.freeze({
    kind: 'COLONY_CORE',
    roleLabel: 'Centro de mando',
    palette: {
      base: '#042322',
      surface: '#052e2b',
      accent: '#34d399',
      highlight: '#a7f3d0',
    },
    halfExtentPx: 50,
    functionalRadiusPx: 760,
    functionalRadiusLabel: 'Red directa 760 px',
    staticPrimitives: freezePrimitives([
      // Outer hexagonal citadel chassis
      {
        kind: 'polygon',
        points: regularPolygonPoints(6, 44, -Math.PI / 6),
        fill: '#052e2b',
        fillAlpha: 0.96,
        stroke: '#34d399',
        strokeAlpha: 0.96,
        strokeWidth: 3,
      },
      // 6 radial energy bus spokes
      { kind: 'line', x1: 0, y1: -42, x2: 0, y2: -24, stroke: '#2dd4bf', strokeAlpha: 0.75, strokeWidth: 2.2 },
      { kind: 'line', x1: 0, y1: 42, x2: 0, y2: 24, stroke: '#2dd4bf', strokeAlpha: 0.75, strokeWidth: 2.2 },
      { kind: 'line', x1: -36, y1: -21, x2: -21, y2: -12, stroke: '#2dd4bf', strokeAlpha: 0.75, strokeWidth: 2.2 },
      { kind: 'line', x1: 36, y1: -21, x2: 21, y2: -12, stroke: '#2dd4bf', strokeAlpha: 0.75, strokeWidth: 2.2 },
      { kind: 'line', x1: -36, y1: 21, x2: -21, y2: 12, stroke: '#2dd4bf', strokeAlpha: 0.75, strokeWidth: 2.2 },
      { kind: 'line', x1: 36, y1: 21, x2: 21, y2: 12, stroke: '#2dd4bf', strokeAlpha: 0.75, strokeWidth: 2.2 },
      // Inner armored containment ring
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 25,
        fill: '#042022',
        fillAlpha: 0.92,
        stroke: '#a7f3d0',
        strokeAlpha: 0.9,
        strokeWidth: 2,
      },
    ]),
    dynamicPrimitives: freezePrimitives([
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 17,
        fill: '#2dd4bf',
        pulseAlphaMin: 0.32,
        pulseAlphaMax: 0.62,
        pulseRadiusDelta: 3,
      },
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 8,
        fill: '#ccfbf1',
        fillAlpha: 0.95,
      },
    ]),
  }),

  GENERATOR: Object.freeze({
    kind: 'GENERATOR',
    roleLabel: 'Reactor +6 E/s',
    palette: {
      base: '#191206',
      surface: '#1f1708',
      accent: '#fbbf24',
      highlight: '#fef08a',
    },
    halfExtentPx: 44,
    functionalRadiusPx: 420,
    functionalRadiusLabel: 'Relé de red 420 px',
    staticPrimitives: freezePrimitives([
      // Chamfered reactor housing
      {
        kind: 'polygon',
        points: chamferRectPoints(29, 29, 6),
        fill: '#1f1708',
        fillAlpha: 0.96,
        stroke: '#fbbf24',
        strokeAlpha: 0.95,
        strokeWidth: 2.2,
      },
      // 4 corner radiator heat-sink fins
      { kind: 'rect', x: -26, y: -26, w: 10, h: 6, fill: '#78350f', fillAlpha: 0.9, stroke: '#f59e0b', strokeAlpha: 0.75, strokeWidth: 1.1 },
      { kind: 'rect', x: 16, y: -26, w: 10, h: 6, fill: '#78350f', fillAlpha: 0.9, stroke: '#f59e0b', strokeAlpha: 0.75, strokeWidth: 1.1 },
      { kind: 'rect', x: -26, y: 20, w: 10, h: 6, fill: '#78350f', fillAlpha: 0.9, stroke: '#f59e0b', strokeAlpha: 0.75, strokeWidth: 1.1 },
      { kind: 'rect', x: 16, y: 20, w: 10, h: 6, fill: '#78350f', fillAlpha: 0.9, stroke: '#f59e0b', strokeAlpha: 0.75, strokeWidth: 1.1 },
      // Turbine stator spokes
      { kind: 'line', x1: -20, y1: 0, x2: 20, y2: 0, stroke: '#b45309', strokeAlpha: 0.85, strokeWidth: 2.2 },
      { kind: 'line', x1: 0, y1: -20, x2: 0, y2: 20, stroke: '#b45309', strokeAlpha: 0.85, strokeWidth: 2.2 },
      // Outer turbine ring
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 17,
        fill: '#2b1b06',
        fillAlpha: 0.92,
        stroke: '#f59e0b',
        strokeAlpha: 0.9,
        strokeWidth: 1.8,
      },
      // Forward power bus coupler (+X orientation indicator)
      { kind: 'circle', cx: 23, cy: 0, r: 3.4, fill: '#fef08a', fillAlpha: 0.94 },
    ]),
    dynamicPrimitives: freezePrimitives([
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 12.5,
        fill: '#f59e0b',
        stroke: '#fef08a',
        strokeWidth: 1.8,
        strokeAlpha: 0.95,
        pulseAlphaMin: 0.42,
        pulseAlphaMax: 0.82,
        pulseRadiusDelta: 1.4,
      },
      { kind: 'circle', cx: 0, cy: 0, r: 5.2, fill: '#fef9c3', fillAlpha: 0.96 },
    ]),
  }),

  SOLAR_CAPACITOR: Object.freeze({
    kind: 'SOLAR_CAPACITOR',
    roleLabel: 'Colector +3.5 E/s',
    palette: {
      base: '#211504',
      surface: '#271904',
      accent: '#f59e0b',
      highlight: '#38bdf8',
    },
    halfExtentPx: 44,
    functionalRadiusPx: 420,
    functionalRadiusLabel: 'Relé de red 420 px',
    staticPrimitives: freezePrimitives([
      // Main capacitor frame
      {
        kind: 'polygon',
        points: chamferRectPoints(29, 28, 5),
        fill: '#271904',
        fillAlpha: 0.96,
        stroke: '#f59e0b',
        strokeAlpha: 0.95,
        strokeWidth: 2.2,
      },
      // Left photovoltaic wing with cell lines
      {
        kind: 'rect',
        x: -24,
        y: -20,
        w: 19,
        h: 40,
        rx: 2,
        fill: '#0c4a6e',
        fillAlpha: 0.94,
        stroke: '#38bdf8',
        strokeAlpha: 0.9,
        strokeWidth: 1.5,
      },
      { kind: 'line', x1: -24, y1: -7, x2: -5, y2: -7, stroke: '#7dd3fc', strokeAlpha: 0.55, strokeWidth: 1.1 },
      { kind: 'line', x1: -24, y1: 7, x2: -5, y2: 7, stroke: '#7dd3fc', strokeAlpha: 0.55, strokeWidth: 1.1 },
      { kind: 'line', x1: -14.5, y1: -20, x2: -14.5, y2: 20, stroke: '#7dd3fc', strokeAlpha: 0.55, strokeWidth: 1.1 },
      // Right photovoltaic wing with cell lines
      {
        kind: 'rect',
        x: 5,
        y: -20,
        w: 19,
        h: 40,
        rx: 2,
        fill: '#0c4a6e',
        fillAlpha: 0.94,
        stroke: '#38bdf8',
        strokeAlpha: 0.9,
        strokeWidth: 1.5,
      },
      { kind: 'line', x1: 5, y1: -7, x2: 24, y2: -7, stroke: '#7dd3fc', strokeAlpha: 0.55, strokeWidth: 1.1 },
      { kind: 'line', x1: 5, y1: 7, x2: 24, y2: 7, stroke: '#7dd3fc', strokeAlpha: 0.55, strokeWidth: 1.1 },
      { kind: 'line', x1: 14.5, y1: -20, x2: 14.5, y2: 20, stroke: '#7dd3fc', strokeAlpha: 0.55, strokeWidth: 1.1 },
      // Center golden capacitor spine
      { kind: 'rect', x: -3.5, y: -23, w: 7, h: 46, fill: '#451a03', fillAlpha: 0.96, stroke: '#fbbf24', strokeAlpha: 0.85, strokeWidth: 1.2 },
    ]),
    dynamicPrimitives: freezePrimitives([
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 6.5,
        fill: '#fbbf24',
        stroke: '#fef3c7',
        strokeWidth: 1.4,
        pulseAlphaMin: 0.6,
        pulseAlphaMax: 0.98,
      },
    ]),
  }),

  STORAGE_DEPOT: Object.freeze({
    kind: 'STORAGE_DEPOT',
    roleLabel: 'Almacén 200 u',
    palette: {
      base: '#150f27',
      surface: '#1a1330',
      accent: '#a78bfa',
      highlight: '#ddd6fe',
    },
    halfExtentPx: 44,
    staticPrimitives: freezePrimitives([
      // Outer cargo vault frame
      {
        kind: 'polygon',
        points: chamferRectPoints(30, 27, 5),
        fill: '#1a1330',
        fillAlpha: 0.96,
        stroke: '#a78bfa',
        strokeAlpha: 0.96,
        strokeWidth: 2.2,
      },
      // Twin pressurized cargo canisters
      {
        kind: 'rect',
        x: -22,
        y: -19,
        w: 19,
        h: 38,
        rx: 3,
        fill: '#4c1d95',
        fillAlpha: 0.9,
        stroke: '#c4b5fd',
        strokeAlpha: 0.86,
        strokeWidth: 1.5,
      },
      {
        kind: 'rect',
        x: 3,
        y: -19,
        w: 19,
        h: 38,
        rx: 3,
        fill: '#4c1d95',
        fillAlpha: 0.9,
        stroke: '#c4b5fd',
        strokeAlpha: 0.86,
        strokeWidth: 1.5,
      },
      // Locking cargo straps across pods
      { kind: 'line', x1: -22, y1: -6, x2: -3, y2: -6, stroke: '#ddd6fe', strokeAlpha: 0.65, strokeWidth: 1.5 },
      { kind: 'line', x1: -22, y1: 6, x2: -3, y2: 6, stroke: '#ddd6fe', strokeAlpha: 0.65, strokeWidth: 1.5 },
      { kind: 'line', x1: 3, y1: -6, x2: 22, y2: -6, stroke: '#ddd6fe', strokeAlpha: 0.65, strokeWidth: 1.5 },
      { kind: 'line', x1: 3, y1: 6, x2: 22, y2: 6, stroke: '#ddd6fe', strokeAlpha: 0.65, strokeWidth: 1.5 },
      // Center logistics rail
      { kind: 'rect', x: -2, y: -14, w: 4, h: 28, fill: '#2e1065', fillAlpha: 0.95 },
    ]),
    dynamicPrimitives: freezePrimitives([
      {
        kind: 'rect',
        x: -1.5,
        y: -8,
        w: 3,
        h: 16,
        fill: '#c4b5fd',
        pulseAlphaMin: 0.45,
        pulseAlphaMax: 0.92,
      },
    ]),
  }),

  WORKSTATION: Object.freeze({
    kind: 'WORKSTATION',
    roleLabel: 'Taller modular',
    palette: {
      base: '#041c1e',
      surface: '#062426',
      accent: '#2dd4bf',
      highlight: '#99f6e4',
    },
    halfExtentPx: 44,
    staticPrimitives: freezePrimitives([
      // Fabrication bay chassis
      {
        kind: 'polygon',
        points: chamferRectPoints(30, 26, 6),
        fill: '#062426',
        fillAlpha: 0.96,
        stroke: '#2dd4bf',
        strokeAlpha: 0.96,
        strokeWidth: 2.2,
      },
      // Left gantry rail & articulated assembler arms
      { kind: 'rect', x: -25, y: -19, w: 8, h: 38, rx: 2, fill: '#115e59', fillAlpha: 0.92, stroke: '#5eead4', strokeAlpha: 0.8, strokeWidth: 1.2 },
      { kind: 'line', x1: -17, y1: -10, x2: -6, y2: -6, stroke: '#99f6e4', strokeAlpha: 0.9, strokeWidth: 2.4 },
      { kind: 'line', x1: -17, y1: 10, x2: -6, y2: 6, stroke: '#99f6e4', strokeAlpha: 0.9, strokeWidth: 2.4 },
      // Holographic blueprint assembly table
      {
        kind: 'rect',
        x: -10,
        y: -15,
        w: 33,
        h: 30,
        rx: 2,
        fill: '#0b3b3c',
        fillAlpha: 0.9,
        stroke: '#5eead4',
        strokeAlpha: 0.9,
        strokeWidth: 1.5,
      },
      // Precision calibration crosshairs on table
      { kind: 'line', x1: -6, y1: 0, x2: 19, y2: 0, stroke: '#99f6e4', strokeAlpha: 0.45, strokeWidth: 1.1 },
      { kind: 'line', x1: 6.5, y1: -11, x2: 6.5, y2: 11, stroke: '#99f6e4', strokeAlpha: 0.45, strokeWidth: 1.1 },
    ]),
    dynamicPrimitives: freezePrimitives([
      {
        kind: 'rect',
        x: -4,
        y: -9,
        w: 21,
        h: 18,
        rx: 2,
        fill: '#14b8a6',
        stroke: '#ccfbf1',
        strokeWidth: 1.3,
        pulseAlphaMin: 0.28,
        pulseAlphaMax: 0.62,
      },
      { kind: 'circle', cx: 6.5, cy: 0, r: 3.2, fill: '#ccfbf1', fillAlpha: 0.94 },
    ]),
  }),

  TURRET: Object.freeze({
    kind: 'TURRET',
    roleLabel: 'Defensa 380 px',
    palette: {
      base: '#1e0812',
      surface: '#270c18',
      accent: '#f43f5e',
      highlight: '#fda4af',
    },
    halfExtentPx: 44,
    functionalRadiusPx: 380,
    functionalRadiusLabel: 'Alcance 380 px',
    staticPrimitives: freezePrimitives([
      // Armored octagonal gun pedestal
      {
        kind: 'polygon',
        points: regularPolygonPoints(8, 26, Math.PI / 8),
        fill: '#270c18',
        fillAlpha: 0.96,
        stroke: '#f43f5e',
        strokeAlpha: 0.96,
        strokeWidth: 2.2,
      },
      // Inner armored turret ring
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 16,
        fill: '#3b0a1d',
        fillAlpha: 0.92,
        stroke: '#fb7185',
        strokeAlpha: 0.72,
        strokeWidth: 1.4,
      },
      // Single forward pulse cannon barrel (+X)
      {
        kind: 'rect',
        x: 2,
        y: -5,
        w: 28,
        h: 10,
        rx: 2,
        fill: '#4c0519',
        fillAlpha: 0.98,
        stroke: '#fda4af',
        strokeAlpha: 0.95,
        strokeWidth: 1.8,
      },
      // Muzzle accelerator tip
      { kind: 'rect', x: 26, y: -3.5, w: 5, h: 7, fill: '#38bdf8', fillAlpha: 0.92 },
      // Central cupola dome
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 9.5,
        fill: '#881337',
        fillAlpha: 0.96,
        stroke: '#fda4af',
        strokeAlpha: 0.92,
        strokeWidth: 1.5,
      },
    ]),
    dynamicPrimitives: freezePrimitives([
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 4.4,
        fill: '#fb7185',
        pulseAlphaMin: 0.65,
        pulseAlphaMax: 0.98,
      },
    ]),
  }),

  HEAVY_TURRET: Object.freeze({
    kind: 'HEAVY_TURRET',
    roleLabel: 'Artillería 460 px',
    palette: {
      base: '#2b0517',
      surface: '#3b0720',
      accent: '#fb7185',
      highlight: '#fecdd3',
    },
    halfExtentPx: 44,
    functionalRadiusPx: 460,
    functionalRadiusLabel: 'Alcance 460 px',
    staticPrimitives: freezePrimitives([
      // Fortified heavy octagonal bastion base
      {
        kind: 'polygon',
        points: regularPolygonPoints(8, 29, Math.PI / 8),
        fill: '#3b0720',
        fillAlpha: 0.98,
        stroke: '#fb7185',
        strokeAlpha: 0.98,
        strokeWidth: 2.6,
      },
      // Rear counterweight & cheek armor plates
      {
        kind: 'rect',
        x: -21,
        y: -14,
        w: 16,
        h: 28,
        rx: 3,
        fill: '#500724',
        fillAlpha: 0.96,
        stroke: '#fda4af',
        strokeAlpha: 0.85,
        strokeWidth: 1.5,
      },
      // Twin parallel rail barrels (+X)
      {
        kind: 'rect',
        x: 2,
        y: -9.5,
        w: 32,
        h: 6.5,
        rx: 1.5,
        fill: '#4c0519',
        fillAlpha: 0.98,
        stroke: '#fecdd3',
        strokeAlpha: 0.96,
        strokeWidth: 1.6,
      },
      {
        kind: 'rect',
        x: 2,
        y: 3,
        w: 32,
        h: 6.5,
        rx: 1.5,
        fill: '#4c0519',
        fillAlpha: 0.98,
        stroke: '#fecdd3',
        strokeAlpha: 0.96,
        strokeWidth: 1.6,
      },
      // Barrel stabilizer bridge & dual plasma muzzles
      { kind: 'rect', x: 16, y: -3.5, w: 5, h: 7, fill: '#fb7185', fillAlpha: 0.9 },
      { kind: 'rect', x: 31, y: -8.5, w: 4, h: 4.5, fill: '#7dd3fc', fillAlpha: 0.95 },
      { kind: 'rect', x: 31, y: 4, w: 4, h: 4.5, fill: '#7dd3fc', fillAlpha: 0.95 },
      // Heavy turret housing cupola
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 12,
        fill: '#9f1239',
        fillAlpha: 0.98,
        stroke: '#fecdd3',
        strokeAlpha: 0.95,
        strokeWidth: 1.8,
      },
    ]),
    dynamicPrimitives: freezePrimitives([
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 5.5,
        fill: '#fda4af',
        pulseAlphaMin: 0.65,
        pulseAlphaMax: 1.0,
      },
    ]),
  }),

  CORE_SHIELD_PYLON: Object.freeze({
    kind: 'CORE_SHIELD_PYLON',
    roleLabel: 'Escudo +4/s',
    palette: {
      base: '#062033',
      surface: '#082f49',
      accent: '#38bdf8',
      highlight: '#bae6fd',
    },
    halfExtentPx: 44,
    staticPrimitives: freezePrimitives([
      // Hexagonal emitter chassis
      {
        kind: 'polygon',
        points: regularPolygonPoints(6, 27, -Math.PI / 6),
        fill: '#082f49',
        fillAlpha: 0.96,
        stroke: '#38bdf8',
        strokeAlpha: 0.96,
        strokeWidth: 2.4,
      },
      // 3 outer crystal field projectors (120 deg intervals)
      { kind: 'line', x1: 0, y1: -26, x2: 0, y2: -14, stroke: '#bae6fd', strokeAlpha: 0.9, strokeWidth: 2.4 },
      { kind: 'line', x1: 22.5, y1: 13, x2: 12, y2: 7, stroke: '#bae6fd', strokeAlpha: 0.9, strokeWidth: 2.4 },
      { kind: 'line', x1: -22.5, y1: 13, x2: -12, y2: 7, stroke: '#bae6fd', strokeAlpha: 0.9, strokeWidth: 2.4 },
      // Concentric emitter coil ring
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 15,
        fill: '#0c4a6e',
        fillAlpha: 0.72,
        stroke: '#7dd3fc',
        strokeAlpha: 0.88,
        strokeWidth: 1.8,
      },
    ]),
    dynamicPrimitives: freezePrimitives([
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 9,
        fill: '#38bdf8',
        pulseAlphaMin: 0.38,
        pulseAlphaMax: 0.78,
        pulseRadiusDelta: 2.2,
      },
      { kind: 'circle', cx: 0, cy: 0, r: 5.5, fill: '#e0f2fe', fillAlpha: 0.96 },
    ]),
  }),

  // Legacy Stage 1 fallback specs (kept for 100% compatibility with older saves)
  EXTRACTOR: Object.freeze({
    kind: 'EXTRACTOR',
    roleLabel: 'Extractor',
    palette: { base: '#1a1206', surface: '#261a08', accent: '#f59e0b', highlight: '#fde68a' },
    halfExtentPx: 44,
    staticPrimitives: freezePrimitives([
      { kind: 'rect', x: -22, y: -22, w: 44, h: 44, rx: 4, fill: '#261a08', fillAlpha: 0.92, stroke: '#f59e0b', strokeAlpha: 0.92, strokeWidth: 2 },
      { kind: 'circle', cx: 0, cy: 0, r: 9, fill: '#f59e0b', fillAlpha: 0.85 },
    ]),
    dynamicPrimitives: freezePrimitives([]),
  }),

  SOLAR_ARRAY: Object.freeze({
    kind: 'SOLAR_ARRAY',
    roleLabel: 'Panel solar',
    palette: { base: '#061a29', surface: '#082032', accent: '#38bdf8', highlight: '#bae6fd' },
    halfExtentPx: 44,
    staticPrimitives: freezePrimitives([
      { kind: 'rect', x: -22, y: -22, w: 44, h: 44, rx: 4, fill: '#082032', fillAlpha: 0.92, stroke: '#38bdf8', strokeAlpha: 0.92, strokeWidth: 2 },
      { kind: 'circle', cx: 0, cy: 0, r: 8, fill: '#38bdf8', fillAlpha: 0.85 },
    ]),
    dynamicPrimitives: freezePrimitives([]),
  }),

  RELAY_BEACON: Object.freeze({
    kind: 'RELAY_BEACON',
    roleLabel: 'Baliza relé',
    palette: { base: '#041f1b', surface: '#062c26', accent: '#34d399', highlight: '#a7f3d0' },
    halfExtentPx: 44,
    staticPrimitives: freezePrimitives([
      { kind: 'rect', x: -22, y: -22, w: 44, h: 44, rx: 4, fill: '#062c26', fillAlpha: 0.92, stroke: '#34d399', strokeAlpha: 0.92, strokeWidth: 2 },
      { kind: 'circle', cx: 0, cy: 0, r: 8, fill: '#34d399', fillAlpha: 0.85 },
    ]),
    dynamicPrimitives: freezePrimitives([]),
  }),
});

export function getStructureVisualSpec(kind: FrontierStructureKind): FrontierStructureVisualSpec {
  return FRONTIER_STRUCTURE_VISUAL_SPECS[kind] ?? FRONTIER_STRUCTURE_VISUAL_SPECS.MODULAR_FLOOR;
}

// ============================================================================
// 2. ALL 5 BASE RESOURCES + 5 CRAFTED COMPONENTS (10 Dedicated Emblems)
// ============================================================================

export const FRONTIER_REQUIRED_RESOURCE_VISUAL_KEYS: readonly FrontierResourceVisualKey[] =
  Object.freeze([
    'minerals',
    'alloy',
    'crystal',
    'biomass',
    'energy',
    'structural_frame',
    'refined_alloy_plate',
    'power_conduit_core',
    'repair_kit_cell',
    'shield_matrix_cell',
  ]);

export const FRONTIER_RESOURCE_VISUAL_SPECS: Readonly<
  Record<FrontierResourceVisualKey, FrontierResourceVisualSpec>
> = Object.freeze({
  // 5 Base Resources
  minerals: Object.freeze({
    id: 'minerals',
    label: 'Minerales',
    shortLabel: 'Min',
    group: 'BASE',
    accentHex: '#f59e0b',
    halfExtentPx: 24,
    primitives: freezePrimitives([
      // Faceted raw amber mineral ore rock
      {
        kind: 'polygon',
        points: [
          [-16, 12],
          [-18, -3],
          [-6, -17],
          [11, -13],
          [18, 2],
          [9, 16],
          [-7, 17],
        ],
        fill: '#78350f',
        fillAlpha: 0.96,
        stroke: '#fbbf24',
        strokeAlpha: 0.96,
        strokeWidth: 2.2,
      },
      // Upper illuminated amber ore facet
      {
        kind: 'polygon',
        points: [
          [-14, -2],
          [-5, -14],
          [9, -10],
          [2, 2],
        ],
        fill: '#f59e0b',
        fillAlpha: 0.92,
      },
      // Bright crystal vein gleam
      {
        kind: 'polygon',
        points: [
          [-4, -12],
          [6, -9],
          [1, -1],
        ],
        fill: '#fde68a',
        fillAlpha: 0.95,
      },
      // Metallic ore vein fracture line
      { kind: 'line', x1: -12, y1: 6, x2: 12, y2: 3, stroke: '#fbbf24', strokeAlpha: 0.8, strokeWidth: 1.6 },
    ]),
  }),

  alloy: Object.freeze({
    id: 'alloy',
    label: 'Aleación',
    shortLabel: 'Ale',
    group: 'BASE',
    accentHex: '#38bdf8',
    halfExtentPx: 24,
    primitives: freezePrimitives([
      // Stacked precision aerospace alloy ingots
      {
        kind: 'polygon',
        points: [
          [-18, 12],
          [-12, -2],
          [14, -2],
          [18, 12],
        ],
        fill: '#0c4a6e',
        fillAlpha: 0.96,
        stroke: '#38bdf8',
        strokeAlpha: 0.96,
        strokeWidth: 2,
      },
      {
        kind: 'polygon',
        points: [
          [-13, 0],
          [-8, -13],
          [11, -13],
          [15, 0],
        ],
        fill: '#0284c7',
        fillAlpha: 0.96,
        stroke: '#7dd3fc',
        strokeAlpha: 0.96,
        strokeWidth: 2,
      },
      // Specular metallic sheen strip
      { kind: 'line', x1: -6, y1: -9, x2: 9, y2: -9, stroke: '#e0f2fe', strokeAlpha: 0.92, strokeWidth: 2.2 },
      { kind: 'line', x1: -10, y1: 6, x2: 11, y2: 6, stroke: '#7dd3fc', strokeAlpha: 0.72, strokeWidth: 1.8 },
    ]),
  }),

  crystal: Object.freeze({
    id: 'crystal',
    label: 'Cristal',
    shortLabel: 'Cri',
    group: 'BASE',
    accentHex: '#e879f9',
    halfExtentPx: 24,
    primitives: freezePrimitives([
      // Secondary side crystal shard
      {
        kind: 'polygon',
        points: [
          [4, 15],
          [7, -4],
          [16, -9],
          [18, 6],
          [12, 16],
        ],
        fill: '#701a75',
        fillAlpha: 0.92,
        stroke: '#e879f9',
        strokeAlpha: 0.9,
        strokeWidth: 1.8,
      },
      // Primary faceted magenta prism
      {
        kind: 'polygon',
        points: [
          [-13, 14],
          [-14, -4],
          [-2, -19],
          [9, -5],
          [6, 15],
        ],
        fill: '#a21caf',
        fillAlpha: 0.95,
        stroke: '#f0abfc',
        strokeAlpha: 0.96,
        strokeWidth: 2.1,
      },
      // Inner refraction facet
      {
        kind: 'polygon',
        points: [
          [-2, -16],
          [6, -5],
          [-2, 11],
          [-9, -3],
        ],
        fill: '#e879f9',
        fillAlpha: 0.52,
      },
      { kind: 'line', x1: -2, y1: -16, x2: -2, y2: 12, stroke: '#fae8ff', strokeAlpha: 0.9, strokeWidth: 1.6 },
    ]),
  }),

  biomass: Object.freeze({
    id: 'biomass',
    label: 'Biomasa',
    shortLabel: 'Bio',
    group: 'BASE',
    accentHex: '#34d399',
    halfExtentPx: 24,
    primitives: freezePrimitives([
      // Bioluminescent organic spore pod
      {
        kind: 'polygon',
        points: [
          [0, -18],
          [14, -6],
          [15, 8],
          [0, 18],
          [-15, 8],
          [-14, -6],
        ],
        fill: '#064e3b',
        fillAlpha: 0.96,
        stroke: '#34d399',
        strokeAlpha: 0.96,
        strokeWidth: 2.1,
      },
      // Inner cellular membrane
      {
        kind: 'circle',
        cx: 0,
        cy: 1,
        r: 9,
        fill: '#10b981',
        fillAlpha: 0.55,
        stroke: '#6ee7b7',
        strokeAlpha: 0.9,
        strokeWidth: 1.5,
      },
      // Glowing nucleus spores
      { kind: 'circle', cx: -2.5, cy: -1, r: 3.2, fill: '#a7f3d0', fillAlpha: 0.96 },
      { kind: 'circle', cx: 3.5, cy: 3.5, r: 2.2, fill: '#d1fae5', fillAlpha: 0.9 },
    ]),
  }),

  energy: Object.freeze({
    id: 'energy',
    label: 'Energía',
    shortLabel: 'E',
    group: 'BASE',
    accentHex: '#22d3ee',
    halfExtentPx: 24,
    primitives: freezePrimitives([
      // Circular plasma containment ring
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 17,
        fill: '#083344',
        fillAlpha: 0.92,
        stroke: '#22d3ee',
        strokeAlpha: 0.95,
        strokeWidth: 2,
      },
      // High-voltage lightning bolt
      {
        kind: 'polygon',
        points: [
          [3, -14],
          [-9, 1],
          [-1, 1],
          [-4, 14],
          [9, -1],
          [1, -1],
        ],
        fill: '#67e8f9',
        fillAlpha: 0.98,
        stroke: '#ecfeff',
        strokeAlpha: 0.95,
        strokeWidth: 1.2,
      },
    ]),
  }),

  // 5 Crafted Components
  structural_frame: Object.freeze({
    id: 'structural_frame',
    label: 'Marco estructural',
    shortLabel: 'Marco',
    group: 'COMPONENT',
    accentHex: '#38bdf8',
    halfExtentPx: 24,
    primitives: freezePrimitives([
      // Outer structural square beam frame
      {
        kind: 'rect',
        x: -16,
        y: -16,
        w: 32,
        h: 32,
        rx: 2,
        fill: '#0c2438',
        fillAlpha: 0.92,
        stroke: '#38bdf8',
        strokeAlpha: 0.96,
        strokeWidth: 3.2,
      },
      // Inner cutout cavity
      {
        kind: 'rect',
        x: -9,
        y: -9,
        w: 18,
        h: 18,
        fill: '#030d16',
        fillAlpha: 0.95,
        stroke: '#0284c7',
        strokeAlpha: 0.85,
        strokeWidth: 1.2,
      },
      // Diagonal girder truss cross
      { kind: 'line', x1: -11, y1: -11, x2: 11, y2: 11, stroke: '#7dd3fc', strokeAlpha: 0.9, strokeWidth: 2.2 },
      { kind: 'line', x1: 11, y1: -11, x2: -11, y2: 11, stroke: '#7dd3fc', strokeAlpha: 0.9, strokeWidth: 2.2 },
      // 4 bolted corner plates
      { kind: 'circle', cx: -14, cy: -14, r: 2.2, fill: '#e0f2fe', fillAlpha: 0.95 },
      { kind: 'circle', cx: 14, cy: -14, r: 2.2, fill: '#e0f2fe', fillAlpha: 0.95 },
      { kind: 'circle', cx: -14, cy: 14, r: 2.2, fill: '#e0f2fe', fillAlpha: 0.95 },
      { kind: 'circle', cx: 14, cy: 14, r: 2.2, fill: '#e0f2fe', fillAlpha: 0.95 },
    ]),
  }),

  refined_alloy_plate: Object.freeze({
    id: 'refined_alloy_plate',
    label: 'Placa refinada',
    shortLabel: 'Placa',
    group: 'COMPONENT',
    accentHex: '#94a3b8',
    halfExtentPx: 24,
    primitives: freezePrimitives([
      // Beveled high-density armor plate
      {
        kind: 'polygon',
        points: chamferRectPoints(17, 15, 5),
        fill: '#1e293b',
        fillAlpha: 0.96,
        stroke: '#cbd5e1',
        strokeAlpha: 0.96,
        strokeWidth: 2.2,
      },
      {
        kind: 'polygon',
        points: chamferRectPoints(12, 10, 3),
        fill: '#334155',
        fillAlpha: 0.92,
        stroke: '#94a3b8',
        strokeAlpha: 0.85,
        strokeWidth: 1.2,
      },
      // Polished diagonal sheen bands
      { kind: 'line', x1: -8, y1: -8, x2: 5, y2: 8, stroke: '#e2e8f0', strokeAlpha: 0.72, strokeWidth: 2.4 },
      { kind: 'line', x1: 0, y1: -8, x2: 10, y2: 4, stroke: '#f8fafc', strokeAlpha: 0.55, strokeWidth: 1.6 },
      // Armor rivets
      { kind: 'circle', cx: -12, cy: -10, r: 1.8, fill: '#e2e8f0', fillAlpha: 0.9 },
      { kind: 'circle', cx: 12, cy: -10, r: 1.8, fill: '#e2e8f0', fillAlpha: 0.9 },
      { kind: 'circle', cx: -12, cy: 10, r: 1.8, fill: '#e2e8f0', fillAlpha: 0.9 },
      { kind: 'circle', cx: 12, cy: 10, r: 1.8, fill: '#e2e8f0', fillAlpha: 0.9 },
    ]),
  }),

  power_conduit_core: Object.freeze({
    id: 'power_conduit_core',
    label: 'Núcleo conductor',
    shortLabel: 'Conduc.',
    group: 'COMPONENT',
    accentHex: '#c084fc',
    halfExtentPx: 24,
    primitives: freezePrimitives([
      // Left & right electrode end-caps
      { kind: 'rect', x: -18, y: -9, w: 7, h: 18, rx: 2, fill: '#3b0764', fillAlpha: 0.96, stroke: '#c084fc', strokeAlpha: 0.95, strokeWidth: 1.8 },
      { kind: 'rect', x: 11, y: -9, w: 7, h: 18, rx: 2, fill: '#3b0764', fillAlpha: 0.96, stroke: '#c084fc', strokeAlpha: 0.95, strokeWidth: 1.8 },
      // Central plasma conduit tube
      { kind: 'rect', x: -11, y: -6, w: 22, h: 12, fill: '#581c87', fillAlpha: 0.92, stroke: '#d8b4fe', strokeAlpha: 0.9, strokeWidth: 1.5 },
      // Glowing coil rings
      { kind: 'line', x1: -5, y1: -6, x2: -5, y2: 6, stroke: '#38bdf8', strokeAlpha: 0.95, strokeWidth: 2 },
      { kind: 'line', x1: 0, y1: -6, x2: 0, y2: 6, stroke: '#e0f2fe', strokeAlpha: 0.95, strokeWidth: 2 },
      { kind: 'line', x1: 5, y1: -6, x2: 5, y2: 6, stroke: '#38bdf8', strokeAlpha: 0.95, strokeWidth: 2 },
    ]),
  }),

  repair_kit_cell: Object.freeze({
    id: 'repair_kit_cell',
    label: 'Célula de reparación',
    shortLabel: 'Repar.',
    group: 'COMPONENT',
    accentHex: '#34d399',
    halfExtentPx: 24,
    primitives: freezePrimitives([
      // Industrial nanite repair canister
      {
        kind: 'polygon',
        points: chamferRectPoints(16, 16, 5),
        fill: '#064e3b',
        fillAlpha: 0.96,
        stroke: '#34d399',
        strokeAlpha: 0.96,
        strokeWidth: 2.2,
      },
      // Crisp emerald repair cross
      { kind: 'rect', x: -3.5, y: -10.5, w: 7, h: 21, rx: 1.2, fill: '#6ee7b7', fillAlpha: 0.96 },
      { kind: 'rect', x: -10.5, y: -3.5, w: 21, h: 7, rx: 1.2, fill: '#6ee7b7', fillAlpha: 0.96 },
      { kind: 'circle', cx: 0, cy: 0, r: 2.2, fill: '#ecfdf5', fillAlpha: 0.95 },
    ]),
  }),

  shield_matrix_cell: Object.freeze({
    id: 'shield_matrix_cell',
    label: 'Matriz de escudo',
    shortLabel: 'Escudo',
    group: 'COMPONENT',
    accentHex: '#38bdf8',
    halfExtentPx: 24,
    primitives: freezePrimitives([
      // Hexagonal quantum barrier cell
      {
        kind: 'polygon',
        points: regularPolygonPoints(6, 17, -Math.PI / 6),
        fill: '#082f49',
        fillAlpha: 0.96,
        stroke: '#38bdf8',
        strokeAlpha: 0.98,
        strokeWidth: 2.2,
      },
      // Concentric quantum field ring
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 10,
        fill: '#0284c7',
        fillAlpha: 0.45,
        stroke: '#7dd3fc',
        strokeAlpha: 0.95,
        strokeWidth: 1.8,
      },
      // Core crystal prism
      {
        kind: 'polygon',
        points: [
          [0, -6],
          [5, 0],
          [0, 6],
          [-5, 0],
        ],
        fill: '#e0f2fe',
        fillAlpha: 0.96,
      },
    ]),
  }),
});

export function getResourceVisualSpec(key: string): FrontierResourceVisualSpec {
  return (
    (FRONTIER_RESOURCE_VISUAL_SPECS as Record<string, FrontierResourceVisualSpec | undefined>)[
      key
    ] ?? FRONTIER_RESOURCE_VISUAL_SPECS.minerals
  );
}

// ============================================================================
// 3. ALL 3 ENEMY ARCHETYPES (Exact 1:1 Hull Match with FrontierScene)
// ============================================================================

export const FRONTIER_REQUIRED_ENEMY_ARCHETYPES: readonly FrontierEnemyArchetype[] = Object.freeze([
  'SCOUT_DRONE',
  'RAIDER_CORVETTE',
  'SIEGE_CRUISER',
]);

export const FRONTIER_ENEMY_VISUAL_SPECS: Readonly<
  Record<FrontierEnemyArchetype, FrontierEnemyVisualSpec>
> = Object.freeze({
  SCOUT_DRONE: Object.freeze({
    archetype: 'SCOUT_DRONE',
    name: 'Dron Explorador',
    roleLabel: 'Hostil rápido',
    threatTier: 'LIGERO',
    palette: {
      hullFill: '#3b0714',
      hullStroke: '#fda4af',
      coreGlow: '#fb7185',
      plumeColor: '#f43f5e',
    },
    halfExtentPx: 22,
    hullPoints: freezePoints([
      [15, 0],
      [-11, -10],
      [-7, 0],
      [-11, 10],
    ]),
    detailPrimitives: freezePrimitives([
      { kind: 'line', x1: -5, y1: -5, x2: 7, y2: 0, stroke: '#fb7185', strokeAlpha: 0.72, strokeWidth: 1.2 },
      { kind: 'line', x1: -5, y1: 5, x2: 7, y2: 0, stroke: '#fb7185', strokeAlpha: 0.72, strokeWidth: 1.2 },
    ]),
    coreRadiusPx: 3.4,
    auraRadiusPx: 16,
    plumeOriginX: -9,
    plumeBaseLen: 12,
    plumeHalfWidth: 4.2,
  }),

  RAIDER_CORVETTE: Object.freeze({
    archetype: 'RAIDER_CORVETTE',
    name: 'Corbeta Incursora',
    roleLabel: 'Asalto medio',
    threatTier: 'ASALTO',
    palette: {
      hullFill: '#431407',
      hullStroke: '#fb923c',
      coreGlow: '#f97316',
      plumeColor: '#fb923c',
    },
    halfExtentPx: 26,
    hullPoints: freezePoints([
      [20, 0],
      [-6, -15],
      [-16, -10],
      [-12, 0],
      [-16, 10],
      [-6, 15],
    ]),
    detailPrimitives: freezePrimitives([
      // Wing strakes & twin forward mandible ribs
      { kind: 'line', x1: -10, y1: -9, x2: 10, y2: -3, stroke: '#fdba74', strokeAlpha: 0.7, strokeWidth: 1.4 },
      { kind: 'line', x1: -10, y1: 9, x2: 10, y2: 3, stroke: '#fdba74', strokeAlpha: 0.7, strokeWidth: 1.4 },
      { kind: 'circle', cx: 8, cy: 0, r: 2, fill: '#ffedd5', fillAlpha: 0.9 },
    ]),
    coreRadiusPx: 4.6,
    auraRadiusPx: 22,
    plumeOriginX: -14,
    plumeBaseLen: 15,
    plumeHalfWidth: 4.4,
  }),

  SIEGE_CRUISER: Object.freeze({
    archetype: 'SIEGE_CRUISER',
    name: 'Crucero de Asedio',
    roleLabel: 'Rompe-perímetros',
    threatTier: 'ASEDIO',
    palette: {
      hullFill: '#4c0519',
      hullStroke: '#fb7185',
      coreGlow: '#f43f5e',
      plumeColor: '#f43f5e',
    },
    halfExtentPx: 32,
    hullPoints: freezePoints([
      [26, 0],
      [12, -18],
      [-16, -20],
      [-24, -10],
      [-24, 10],
      [-16, 20],
      [12, 18],
    ]),
    detailPrimitives: freezePrimitives([
      // Heavy bow armor plates & reactor ribs
      { kind: 'line', x1: 11, y1: -14, x2: -13, y2: -14, stroke: '#fda4af', strokeAlpha: 0.72, strokeWidth: 2 },
      { kind: 'line', x1: 11, y1: 14, x2: -13, y2: 14, stroke: '#fda4af', strokeAlpha: 0.72, strokeWidth: 2 },
      { kind: 'rect', x: -18, y: -6, w: 10, h: 12, rx: 2, fill: '#881337', fillAlpha: 0.9, stroke: '#fda4af', strokeAlpha: 0.7, strokeWidth: 1.2 },
      { kind: 'circle', cx: 14, cy: 0, r: 2.8, fill: '#ffe4e6', fillAlpha: 0.92 },
    ]),
    coreRadiusPx: 7.2,
    auraRadiusPx: 33,
    plumeOriginX: -23,
    plumeBaseLen: 18,
    plumeHalfWidth: 6.5,
  }),
});

export function getEnemyVisualSpec(archetype: FrontierEnemyArchetype): FrontierEnemyVisualSpec {
  return FRONTIER_ENEMY_VISUAL_SPECS[archetype] ?? FRONTIER_ENEMY_VISUAL_SPECS.SCOUT_DRONE;
}

// ============================================================================
// Stage 7.2 — Point of Interest (POI) Visual Specifications (1:1 SVG + Phaser)
// ============================================================================

export interface FrontierPoiVisualSpec {
  readonly archetype: FrontierPoiArchetype;
  readonly name: string;
  readonly roleLabel: string;
  readonly palette: {
    readonly base: string;
    readonly surface: string;
    readonly accent: string;
    readonly highlight: string;
  };
  readonly halfExtentPx: number;
  readonly staticPrimitives: readonly FrontierVisualPrimitive[];
  readonly dynamicPrimitives: readonly FrontierVisualPrimitive[];
}

export const FRONTIER_POI_VISUAL_SPECS: Readonly<
  Record<FrontierPoiArchetype, FrontierPoiVisualSpec>
> = Object.freeze({
  DERELICT_HULL: Object.freeze({
    archetype: 'DERELICT_HULL',
    name: 'Pecio Espacial',
    roleLabel: 'Chatarra recuperable',
    palette: {
      base: '#1f1006',
      surface: '#3b1c0a',
      accent: '#fb923c',
      highlight: '#fed7aa',
    },
    halfExtentPx: 44,
    staticPrimitives: freezePrimitives([
      // Main fractured bow hull section
      {
        kind: 'polygon',
        points: freezePoints([
          [26, -4],
          [12, -16],
          [-10, -14],
          [-4, -2],
          [-12, 11],
          [10, 14],
        ]),
        fill: '#3b1c0a',
        fillAlpha: 0.96,
        stroke: '#fb923c',
        strokeAlpha: 0.92,
        strokeWidth: 2.2,
      },
      // Detached aft stern section drifting at an angle
      {
        kind: 'polygon',
        points: freezePoints([
          [-12, -11],
          [-26, -15],
          [-30, -3],
          [-25, 13],
          [-14, 15],
          [-18, 2],
        ]),
        fill: '#291307',
        fillAlpha: 0.94,
        stroke: '#fdba74',
        strokeAlpha: 0.78,
        strokeWidth: 1.8,
      },
      // Drifting armor wing shard
      {
        kind: 'polygon',
        points: freezePoints([
          [4, -27],
          [19, -22],
          [14, -15],
          [1, -20],
        ]),
        fill: '#431407',
        fillAlpha: 0.9,
        stroke: '#fb923c',
        strokeAlpha: 0.7,
        strokeWidth: 1.4,
      },
      // Exposed internal bulkhead ribs & hull fracture lines
      { kind: 'line', x1: -2, y1: -9, x2: 14, y2: -8, stroke: '#fed7aa', strokeAlpha: 0.72, strokeWidth: 1.6 },
      { kind: 'line', x1: -1, y1: 6, x2: 13, y2: 7, stroke: '#fed7aa', strokeAlpha: 0.65, strokeWidth: 1.5 },
      { kind: 'line', x1: -12, y1: -4, x2: -4, y2: -2, stroke: '#fb923c', strokeAlpha: 0.65, strokeWidth: 1.4 },
      { kind: 'rect', x: -24, y: -5, w: 7, h: 10, rx: 1.5, fill: '#7c2d12', fillAlpha: 0.85, stroke: '#fdba74', strokeAlpha: 0.6, strokeWidth: 1 },
    ]),
    dynamicPrimitives: freezePrimitives([
      // Flickering distress transponder beacon on bow
      {
        kind: 'circle',
        cx: 13,
        cy: 0,
        r: 7.5,
        fill: '#fb923c',
        pulseAlphaMin: 0.16,
        pulseAlphaMax: 0.52,
        pulseRadiusDelta: 3,
      },
      {
        kind: 'circle',
        cx: 13,
        cy: 0,
        r: 3.4,
        fill: '#ffedd5',
        pulseAlphaMin: 0.65,
        pulseAlphaMax: 1.0,
      },
    ]),
  }),

  ANCIENT_BEACON: Object.freeze({
    archetype: 'ANCIENT_BEACON',
    name: 'Baliza Antigua',
    roleLabel: 'Cartografía 3×3',
    palette: {
      base: '#041827',
      surface: '#082f49',
      accent: '#38bdf8',
      highlight: '#e0f2fe',
    },
    halfExtentPx: 44,
    staticPrimitives: freezePrimitives([
      // Four long-range cardinal telemetry dish masts
      { kind: 'line', x1: 0, y1: -32, x2: 0, y2: -14, stroke: '#7dd3fc', strokeAlpha: 0.92, strokeWidth: 2.6 },
      { kind: 'line', x1: 0, y1: 14, x2: 0, y2: 32, stroke: '#7dd3fc', strokeAlpha: 0.92, strokeWidth: 2.6 },
      { kind: 'line', x1: -32, y1: 0, x2: -14, y2: 0, stroke: '#7dd3fc', strokeAlpha: 0.92, strokeWidth: 2.6 },
      { kind: 'line', x1: 14, y1: 0, x2: 32, y2: 0, stroke: '#7dd3fc', strokeAlpha: 0.92, strokeWidth: 2.6 },
      // Dish tip receiver prongs
      { kind: 'circle', cx: 0, cy: -31, r: 3, fill: '#38bdf8', fillAlpha: 0.95 },
      { kind: 'circle', cx: 0, cy: 31, r: 3, fill: '#38bdf8', fillAlpha: 0.95 },
      { kind: 'circle', cx: -31, cy: 0, r: 3, fill: '#38bdf8', fillAlpha: 0.95 },
      { kind: 'circle', cx: 31, cy: 0, r: 3, fill: '#38bdf8', fillAlpha: 0.95 },
      // Outer diamond relay chassis
      {
        kind: 'polygon',
        points: freezePoints([
          [0, -21],
          [21, 0],
          [0, 21],
          [-21, 0],
        ]),
        fill: '#082f49',
        fillAlpha: 0.96,
        stroke: '#38bdf8',
        strokeAlpha: 0.98,
        strokeWidth: 2.2,
      },
      // Inner telemetry ring
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 11,
        fill: '#0c4a6e',
        fillAlpha: 0.88,
        stroke: '#bae6fd',
        strokeAlpha: 0.92,
        strokeWidth: 1.6,
      },
    ]),
    dynamicPrimitives: freezePrimitives([
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 18,
        stroke: '#38bdf8',
        strokeWidth: 1.6,
        strokeAlpha: 0.6,
        pulseAlphaMin: 0.14,
        pulseAlphaMax: 0.55,
        pulseRadiusDelta: 6,
      },
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 5.5,
        fill: '#e0f2fe',
        pulseAlphaMin: 0.72,
        pulseAlphaMax: 1.0,
      },
    ]),
  }),

  RESOURCE_CACHE: Object.freeze({
    archetype: 'RESOURCE_CACHE',
    name: 'Cápsula de Suministros',
    roleLabel: 'Alijo sellado',
    palette: {
      base: '#041d17',
      surface: '#064e3b',
      accent: '#34d399',
      highlight: '#d1fae5',
    },
    halfExtentPx: 44,
    staticPrimitives: freezePrimitives([
      // Four diagonal drop-pod braking fins
      { kind: 'line', x1: -24, y1: -24, x2: -13, y2: -13, stroke: '#6ee7b7', strokeAlpha: 0.85, strokeWidth: 3 },
      { kind: 'line', x1: 24, y1: -24, x2: 13, y2: -13, stroke: '#6ee7b7', strokeAlpha: 0.85, strokeWidth: 3 },
      { kind: 'line', x1: -24, y1: 24, x2: -13, y2: 13, stroke: '#6ee7b7', strokeAlpha: 0.85, strokeWidth: 3 },
      { kind: 'line', x1: 24, y1: 24, x2: 13, y2: 13, stroke: '#6ee7b7', strokeAlpha: 0.85, strokeWidth: 3 },
      // Armored octagonal cargo pod body
      {
        kind: 'polygon',
        points: regularPolygonPoints(8, 22, Math.PI / 8),
        fill: '#064e3b',
        fillAlpha: 0.96,
        stroke: '#34d399',
        strokeAlpha: 0.96,
        strokeWidth: 2.3,
      },
      // Reinforced hatch plates & lock bands
      {
        kind: 'rect',
        x: -13,
        y: -13,
        w: 26,
        h: 26,
        rx: 4,
        fill: '#022c22',
        fillAlpha: 0.9,
        stroke: '#6ee7b7',
        strokeAlpha: 0.78,
        strokeWidth: 1.4,
      },
      { kind: 'line', x1: -12, y1: 0, x2: 12, y2: 0, stroke: '#34d399', strokeAlpha: 0.7, strokeWidth: 1.6 },
      { kind: 'line', x1: 0, y1: -12, x2: 0, y2: 12, stroke: '#34d399', strokeAlpha: 0.7, strokeWidth: 1.6 },
    ]),
    dynamicPrimitives: freezePrimitives([
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 7,
        fill: '#34d399',
        pulseAlphaMin: 0.25,
        pulseAlphaMax: 0.65,
        pulseRadiusDelta: 2.4,
      },
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 3.6,
        fill: '#d1fae5',
        pulseAlphaMin: 0.7,
        pulseAlphaMax: 1.0,
      },
    ]),
  }),

  ENERGY_ANOMALY: Object.freeze({
    archetype: 'ENERGY_ANOMALY',
    name: 'Anomalía Energética',
    roleLabel: 'Vórtice cuántico',
    palette: {
      base: '#170726',
      surface: '#3b0764',
      accent: '#c084fc',
      highlight: '#f3e8ff',
    },
    halfExtentPx: 44,
    staticPrimitives: freezePrimitives([
      // Outer hexagonal energy rift halo
      {
        kind: 'polygon',
        points: regularPolygonPoints(6, 30, 0),
        fill: '#3b0764',
        fillAlpha: 0.45,
        stroke: '#c084fc',
        strokeAlpha: 0.86,
        strokeWidth: 1.8,
      },
      // Counter-rotated inner star-polygon containment rift
      {
        kind: 'polygon',
        points: regularPolygonPoints(6, 22, Math.PI / 6),
        fill: '#581c87',
        fillAlpha: 0.68,
        stroke: '#e879f9',
        strokeAlpha: 0.92,
        strokeWidth: 1.9,
      },
      // Plasma arcs radiating across the vortex
      { kind: 'line', x1: -22, y1: -10, x2: 22, y2: 10, stroke: '#f0abfc', strokeAlpha: 0.58, strokeWidth: 1.4 },
      { kind: 'line', x1: -10, y1: 22, x2: 10, y2: -22, stroke: '#f0abfc', strokeAlpha: 0.58, strokeWidth: 1.4 },
      // Inner singularity ring
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 12,
        fill: '#2e1065',
        fillAlpha: 0.92,
        stroke: '#d8b4fe',
        strokeAlpha: 0.95,
        strokeWidth: 1.8,
      },
    ]),
    dynamicPrimitives: freezePrimitives([
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 16,
        fill: '#c084fc',
        pulseAlphaMin: 0.16,
        pulseAlphaMax: 0.48,
        pulseRadiusDelta: 5,
      },
      {
        kind: 'circle',
        cx: 0,
        cy: 0,
        r: 6.2,
        fill: '#f5d0fe',
        pulseAlphaMin: 0.72,
        pulseAlphaMax: 1.0,
        pulseRadiusDelta: 1.4,
      },
    ]),
  }),
});

export function getPoiVisualSpec(archetype: FrontierPoiArchetype): FrontierPoiVisualSpec {
  return FRONTIER_POI_VISUAL_SPECS[archetype] ?? FRONTIER_POI_VISUAL_SPECS.RESOURCE_CACHE;
}
