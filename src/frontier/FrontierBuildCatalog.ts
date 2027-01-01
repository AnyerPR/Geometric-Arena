/**
 * GEOMETRIC ARENA: FRONTIER — Modular Colony Construction Catalog (Offline Stage 3)
 *
 * Pure, DOM-independent single source of truth shared by `OfflineFrontierRoom`,
 * `FrontierScene` (Phaser), `FrontierOfflineSessionView` (React HUD), and Node tests.
 *
 * Balanced directly against Stage 2 mining yields (+6 material / pulse, -4 energy / pulse,
 * asteroids yielding 18..48 units).
 */

import type {
  FrontierResourcesState,
  FrontierStructureBuildState,
  FrontierStructureCategory,
  FrontierStructureKind,
  FrontierStructureLayer,
  FrontierStructurePlacementMode,
  FrontierWallEdgeSide,
} from './FrontierOfflineTypes';

export type BuildRotationDeg = 0 | 90 | 180 | 270;

export type FrontierResourceCost = Readonly<
  Partial<Pick<FrontierResourcesState, 'alloy' | 'energy' | 'crystal' | 'minerals' | 'biomass'>>
>;

export type FrontierModularBlueprintId =
  | 'MODULAR_FLOOR'
  | 'REINFORCED_PLATFORM'
  | 'WALL_SEGMENT'
  | 'GATE_DOOR'
  | 'MODULAR_CORNER'
  | 'COLONY_CORE'
  | 'GENERATOR'
  | 'STORAGE_DEPOT'
  | 'WORKSTATION'
  | 'TURRET'
  // Stage 6 Tier 2-5 additive progression blueprints
  | 'SOLAR_CAPACITOR'
  | 'ARMORED_WALL'
  | 'HEAVY_TURRET'
  | 'CORE_SHIELD_PYLON';

export interface FrontierBuildBlueprint {
  readonly id: FrontierModularBlueprintId;
  readonly kind: FrontierStructureKind;
  readonly category: FrontierStructureCategory;
  readonly layer: FrontierStructureLayer;
  readonly placementMode: FrontierStructurePlacementMode;
  readonly name: string;
  readonly shortDescription: string;
  readonly cost: FrontierResourceCost;
  readonly footprintCells: { readonly width: number; readonly height: number };
  readonly rotatable: boolean;
  readonly maxHp: number;
  readonly powerCapacityDelta: number;
  readonly powerUsedDelta: number;
  readonly accentColorHex: string;
  /** True only for the unique Colony Core already anchored at (0,0). */
  readonly isUniqueCore?: boolean;
  /** True when this structure links to the Colony Core network when placed within link range. */
  readonly linksToColonyCore?: boolean;
  /** Optional Stage 6 unlock ID required (undefined = unlocked from Rank 1). */
  readonly requiredUnlockId?: string;
  readonly defaultBuildState: FrontierStructureBuildState;
}

export const FRONTIER_BUILD_CONFIG = {
  /** Snap grid cell size in world pixels (1600px chunk = 20x20 grid cells). */
  GRID_CELL_PX: 80,
  /** Visual & physical thickness of perimeter edge walls/gates in world px. */
  WALL_EDGE_THICKNESS_PX: 14,
  /** Visual & physical square size of corner bastion junctions in world px. */
  CORNER_BASTION_SIZE_PX: 20,
  /** Maximum magnetic snap search distance from pointer to nearest valid platform border/corner. */
  EDGE_SNAP_SEARCH_RADIUS_PX: 112,
  /** Maximum build reach from ship center to target module center in px. */
  MAX_BUILD_RANGE_FROM_SHIP_PX: 420,
  /** Colony Core protected exclusion radius around (0,0) in px. */
  COLONY_CORE_EXCLUSION_RADIUS_PX: 76,
  /** Distance from Colony Core (0,0) within which facilities/defense link to the core network. */
  COLONY_CORE_LINK_RADIUS_PX: 760,
  /** Minimum clearance from asteroid surface when placing non-overlapping modules. */
  ASTEROID_CLEARANCE_PADDING_PX: 10,
} as const;

export const FRONTIER_BUILD_CATEGORIES: ReadonlyArray<{
  readonly id: FrontierStructureCategory;
  readonly label: string;
}> = Object.freeze([
  { id: 'PLATFORMS', label: 'Plataformas' },
  { id: 'STRUCTURES', label: 'Estructuras' },
  { id: 'FACILITIES', label: 'Instalaciones' },
  { id: 'DEFENSE', label: 'Defensa' },
]);

export const FRONTIER_BUILD_CATALOG: readonly FrontierBuildBlueprint[] = Object.freeze([
  // ==================== PLATAFORMAS ====================
  {
    id: 'MODULAR_FLOOR',
    kind: 'MODULAR_FLOOR',
    category: 'PLATFORMS',
    layer: 'PLATFORM',
    placementMode: 'CELL',
    name: 'Suelo modular',
    shortDescription: 'Base estructural ligera. Habilita bordes para muros e instalaciones encima.',
    cost: { minerals: 10, alloy: 4 },
    footprintCells: { width: 1, height: 1 },
    rotatable: false,
    maxHp: 220,
    powerCapacityDelta: 0,
    powerUsedDelta: 0,
    accentColorHex: '#64748b',
    linksToColonyCore: false,
    defaultBuildState: 'CONSTRUCTED',
  },
  {
    id: 'REINFORCED_PLATFORM',
    kind: 'REINFORCED_PLATFORM',
    category: 'PLATFORMS',
    layer: 'PLATFORM',
    placementMode: 'CELL',
    name: 'Plataforma reforzada',
    shortDescription: 'Cubierta blindada de alta resistencia para cimientos y perímetros.',
    cost: { minerals: 16, alloy: 12 },
    footprintCells: { width: 1, height: 1 },
    rotatable: false,
    maxHp: 460,
    powerCapacityDelta: 0,
    powerUsedDelta: 0,
    accentColorHex: '#94a3b8',
    linksToColonyCore: false,
    defaultBuildState: 'CONSTRUCTED',
  },

  // ==================== ESTRUCTURAS ====================
  {
    id: 'WALL_SEGMENT',
    kind: 'WALL_SEGMENT',
    category: 'STRUCTURES',
    layer: 'STRUCTURE',
    placementMode: 'EDGE',
    name: 'Pared',
    shortDescription: 'Muro sólido sobre borde de plataforma (Norte, Sur, Este u Oeste).',
    cost: { minerals: 12, alloy: 8 },
    footprintCells: { width: 1, height: 1 },
    rotatable: true,
    maxHp: 380,
    powerCapacityDelta: 0,
    powerUsedDelta: 0,
    accentColorHex: '#38bdf8',
    linksToColonyCore: false,
    defaultBuildState: 'CONSTRUCTED',
  },
  {
    id: 'GATE_DOOR',
    kind: 'GATE_DOOR',
    category: 'STRUCTURES',
    layer: 'STRUCTURE',
    placementMode: 'EDGE',
    name: 'Compuerta modular',
    shortDescription: 'Acceso de borde sustituible sobre muros. Se abre y cierra con [E].',
    cost: { minerals: 10, alloy: 14, crystal: 2 },
    footprintCells: { width: 1, height: 1 },
    rotatable: true,
    maxHp: 320,
    powerCapacityDelta: 0,
    powerUsedDelta: 2,
    accentColorHex: '#22d3ee',
    linksToColonyCore: true,
    defaultBuildState: 'OPERATIONAL',
  },
  {
    id: 'MODULAR_CORNER',
    kind: 'MODULAR_CORNER',
    category: 'STRUCTURES',
    layer: 'STRUCTURE',
    placementMode: 'CORNER',
    name: 'Esquina modular',
    shortDescription: 'Pilar blindado de vértice para sellar uniones entre bordes de plataforma.',
    cost: { minerals: 12, alloy: 10 },
    footprintCells: { width: 1, height: 1 },
    rotatable: true,
    maxHp: 390,
    powerCapacityDelta: 0,
    powerUsedDelta: 0,
    accentColorHex: '#0ea5e9',
    linksToColonyCore: false,
    defaultBuildState: 'CONSTRUCTED',
  },

  // ==================== INSTALACIONES ====================
  {
    id: 'COLONY_CORE',
    kind: 'COLONY_CORE',
    category: 'FACILITIES',
    layer: 'FACILITY',
    placementMode: 'CELL',
    name: 'Núcleo de colonia',
    shortDescription: 'Estructura única central ya operativa en (0,0). No admite duplicados.',
    cost: { alloy: 120, minerals: 100, crystal: 40 },
    footprintCells: { width: 2, height: 2 },
    rotatable: false,
    maxHp: 1000,
    powerCapacityDelta: 100,
    powerUsedDelta: 0,
    accentColorHex: '#34d399',
    isUniqueCore: true,
    linksToColonyCore: true,
    defaultBuildState: 'OPERATIONAL',
  },
  {
    id: 'GENERATOR',
    kind: 'GENERATOR',
    category: 'FACILITIES',
    layer: 'FACILITY',
    placementMode: 'CELL',
    name: 'Generador',
    shortDescription: 'Reactor modular que amplía la capacidad eléctrica de la colonia (+35 red).',
    cost: { alloy: 24, minerals: 18, crystal: 6 },
    footprintCells: { width: 1, height: 1 },
    rotatable: true,
    maxHp: 300,
    powerCapacityDelta: 35,
    powerUsedDelta: 0,
    accentColorHex: '#fbbf24',
    linksToColonyCore: true,
    defaultBuildState: 'OPERATIONAL',
  },
  {
    id: 'STORAGE_DEPOT',
    kind: 'STORAGE_DEPOT',
    category: 'FACILITIES',
    layer: 'FACILITY',
    placementMode: 'CELL',
    name: 'Almacenamiento',
    shortDescription: 'Módulo contenedor de carga conectado a la red logística de la colonia.',
    cost: { alloy: 20, minerals: 26 },
    footprintCells: { width: 1, height: 1 },
    rotatable: true,
    maxHp: 340,
    powerCapacityDelta: 0,
    powerUsedDelta: 5,
    accentColorHex: '#a78bfa',
    linksToColonyCore: true,
    defaultBuildState: 'OPERATIONAL',
  },
  {
    id: 'WORKSTATION',
    kind: 'WORKSTATION',
    category: 'FACILITIES',
    layer: 'FACILITY',
    placementMode: 'CELL',
    name: 'Estación de trabajo',
    shortDescription: 'Banco de ensamblaje e ingeniería modular vinculado al núcleo.',
    cost: { alloy: 28, minerals: 20, crystal: 8 },
    footprintCells: { width: 1, height: 1 },
    rotatable: true,
    maxHp: 280,
    powerCapacityDelta: 0,
    powerUsedDelta: 10,
    accentColorHex: '#2dd4bf',
    linksToColonyCore: true,
    defaultBuildState: 'OPERATIONAL',
  },

  // ==================== DEFENSA ====================
  {
    id: 'TURRET',
    kind: 'TURRET',
    category: 'DEFENSE',
    layer: 'DEFENSE',
    placementMode: 'CELL',
    name: 'Torreta básica',
    shortDescription: 'Plataforma defensiva automatizada de corto/medio alcance vinculada a la red.',
    cost: { alloy: 32, minerals: 22, crystal: 6 },
    footprintCells: { width: 1, height: 1 },
    rotatable: true,
    maxHp: 360,
    powerCapacityDelta: 0,
    powerUsedDelta: 12,
    accentColorHex: '#f43f5e',
    linksToColonyCore: true,
    defaultBuildState: 'OPERATIONAL',
  },
]);

/**
 * Stage 6 additive Tier 2–5 blueprints unlocked via Colony Rank progression.
 * Kept separate from `FRONTIER_BUILD_CATALOG` (the 10 base Rank 1 blueprints)
 * so existing Stage 3 catalog contracts remain 100% backward-compatible.
 */
export const FRONTIER_PROGRESSION_BLUEPRINTS: readonly FrontierBuildBlueprint[] = Object.freeze([
  {
    id: 'SOLAR_CAPACITOR',
    kind: 'SOLAR_CAPACITOR',
    category: 'FACILITIES',
    layer: 'FACILITY',
    placementMode: 'CELL',
    name: 'Condensador solar',
    shortDescription: 'Batería colectora Rango 2: +3.5/s energía y +140 reserva máxima de red.',
    cost: { alloy: 30, minerals: 24, crystal: 12 },
    footprintCells: { width: 1, height: 1 },
    rotatable: true,
    maxHp: 340,
    powerCapacityDelta: 25,
    powerUsedDelta: 0,
    accentColorHex: '#f59e0b',
    linksToColonyCore: true,
    requiredUnlockId: 'SOLAR_CAPACITOR',
    defaultBuildState: 'OPERATIONAL',
  },
  {
    id: 'ARMORED_WALL',
    kind: 'ARMORED_WALL',
    category: 'STRUCTURES',
    layer: 'STRUCTURE',
    placementMode: 'EDGE',
    name: 'Muro blindado',
    shortDescription: 'Barrera perimetral Rango 3 sobre borde de plataforma (640 HP, blindaje 5).',
    cost: { minerals: 18, alloy: 24, crystal: 4 },
    footprintCells: { width: 1, height: 1 },
    rotatable: true,
    maxHp: 640,
    powerCapacityDelta: 0,
    powerUsedDelta: 0,
    accentColorHex: '#6366f1',
    linksToColonyCore: false,
    requiredUnlockId: 'ARMORED_WALL',
    defaultBuildState: 'CONSTRUCTED',
  },
  {
    id: 'HEAVY_TURRET',
    kind: 'HEAVY_TURRET',
    category: 'DEFENSE',
    layer: 'DEFENSE',
    placementMode: 'CELL',
    name: 'Torreta pesada',
    shortDescription: 'Cañón defensivo Rango 4 de largo alcance (460 px, 46 daño, blindaje 3).',
    cost: { alloy: 56, minerals: 34, crystal: 18 },
    footprintCells: { width: 1, height: 1 },
    rotatable: true,
    maxHp: 520,
    powerCapacityDelta: 0,
    powerUsedDelta: 18,
    accentColorHex: '#fb7185',
    linksToColonyCore: true,
    requiredUnlockId: 'HEAVY_TURRET',
    defaultBuildState: 'OPERATIONAL',
  },
  {
    id: 'CORE_SHIELD_PYLON',
    kind: 'CORE_SHIELD_PYLON',
    category: 'DEFENSE',
    layer: 'DEFENSE',
    placementMode: 'CELL',
    name: 'Pilón de escudo',
    shortDescription: 'Emisor Rango 5 conectado a red que regenera el escudo del Núcleo (+4/s).',
    cost: { alloy: 68, minerals: 40, crystal: 28 },
    footprintCells: { width: 1, height: 1 },
    rotatable: false,
    maxHp: 460,
    powerCapacityDelta: 0,
    powerUsedDelta: 16,
    accentColorHex: '#38bdf8',
    linksToColonyCore: true,
    requiredUnlockId: 'CORE_SHIELD_PYLON',
    defaultBuildState: 'OPERATIONAL',
  },
]);

/** Full 14-blueprint catalog (10 base Rank 1 blueprints + 4 Stage 6 Tier 2–5 additive blueprints). */
export const FRONTIER_ALL_BUILD_BLUEPRINTS: readonly FrontierBuildBlueprint[] = Object.freeze([
  ...FRONTIER_BUILD_CATALOG,
  ...FRONTIER_PROGRESSION_BLUEPRINTS,
]);

export const FRONTIER_BUILD_BLUEPRINT_BY_ID: Readonly<
  Record<FrontierModularBlueprintId, FrontierBuildBlueprint>
> = Object.freeze(
  Object.fromEntries(FRONTIER_ALL_BUILD_BLUEPRINTS.map((bp) => [bp.id, bp])) as Record<
    FrontierModularBlueprintId,
    FrontierBuildBlueprint
  >
);

export function getFrontierBuildBlueprint(
  blueprintId: string
): FrontierBuildBlueprint | null {
  return (
    (FRONTIER_BUILD_BLUEPRINT_BY_ID as Record<string, FrontierBuildBlueprint | undefined>)[
      blueprintId
    ] ?? null
  );
}

export function normalizeBuildRotation(rotationDeg: number | undefined): BuildRotationDeg {
  if (rotationDeg === undefined || !Number.isFinite(rotationDeg)) {
    return 0;
  }
  const snapped = ((Math.round(rotationDeg / 90) * 90) % 360 + 360) % 360;
  if (snapped === 90 || snapped === 180 || snapped === 270) {
    return snapped;
  }
  return 0;
}

export function snapWorldToBuildGrid(worldX: number, worldY: number): {
  readonly gridX: number;
  readonly gridY: number;
  readonly worldX: number;
  readonly worldY: number;
} {
  const cell = FRONTIER_BUILD_CONFIG.GRID_CELL_PX;
  const gridX = Math.round(worldX / cell);
  const gridY = Math.round(worldY / cell);
  return {
    gridX,
    gridY,
    worldX: gridX * cell,
    worldY: gridY * cell,
  };
}

export function buildGridToWorldCenter(gridX: number, gridY: number): {
  readonly worldX: number;
  readonly worldY: number;
} {
  const cell = FRONTIER_BUILD_CONFIG.GRID_CELL_PX;
  return {
    worldX: Math.round(gridX) * cell,
    worldY: Math.round(gridY) * cell,
  };
}

export function hasEnoughResourcesForCost(
  resources: FrontierResourcesState,
  cost: FrontierResourceCost
): boolean {
  const keys = ['alloy', 'energy', 'crystal', 'minerals', 'biomass'] as const;
  for (const k of keys) {
    const needed = cost[k] ?? 0;
    if (needed > 0 && resources[k] < needed) {
      return false;
    }
  }
  return true;
}

export function canLayersOverlapOnSameCell(
  layerA: FrontierStructureLayer,
  layerB: FrontierStructureLayer
): boolean {
  // Platforms can coexist underneath Structures, Facilities, or Defense modules.
  // Two platforms CANNOT overlap each other, and two non-platform modules CANNOT overlap each other.
  return (layerA === 'PLATFORM') !== (layerB === 'PLATFORM');
}

// ============================================================================
// Platform Border (EDGE) & Vertex (CORNER) Canonical Geometry Helpers
// ============================================================================

export function isPlatformKind(kind: FrontierStructureKind): boolean {
  return kind === 'MODULAR_FLOOR' || kind === 'REINFORCED_PLATFORM';
}

export function formatGridCellKey(gridX: number, gridY: number): string {
  return `${Math.round(gridX)},${Math.round(gridY)}`;
}

export function edgeSideToRotationDeg(side: FrontierWallEdgeSide): BuildRotationDeg {
  switch (side) {
    case 'NORTH':
      return 0;
    case 'EAST':
      return 90;
    case 'SOUTH':
      return 180;
    case 'WEST':
      return 270;
  }
}

export function rotationDegToEdgeSide(rotationDeg: number | undefined): FrontierWallEdgeSide {
  const norm = normalizeBuildRotation(rotationDeg);
  switch (norm) {
    case 90:
      return 'EAST';
    case 180:
      return 'SOUTH';
    case 270:
      return 'WEST';
    default:
      return 'NORTH';
  }
}

export function edgeSideLabelEs(side: FrontierWallEdgeSide): string {
  switch (side) {
    case 'NORTH':
      return 'Norte';
    case 'SOUTH':
      return 'Sur';
    case 'EAST':
      return 'Este';
    case 'WEST':
      return 'Oeste';
  }
}

export interface CanonicalEdgeVertex {
  readonly x: number;
  readonly y: number;
  readonly vertexKey: string;
}

export interface CanonicalEdgeGeometry {
  readonly edgeKey: string;
  readonly orientation: 'H' | 'V';
  readonly anchorGridX: number;
  readonly anchorGridY: number;
  readonly side: FrontierWallEdgeSide;
  readonly worldX: number;
  readonly worldY: number;
  readonly rotationDeg: BuildRotationDeg;
  readonly endpoints: readonly [CanonicalEdgeVertex, CanonicalEdgeVertex];
  readonly adjacentCells: readonly [
    { readonly gridX: number; readonly gridY: number },
    { readonly gridX: number; readonly gridY: number },
  ];
}

export interface CanonicalCornerGeometry {
  readonly cornerKey: string;
  readonly vertexX: number;
  readonly vertexY: number;
  readonly worldX: number;
  readonly worldY: number;
  readonly anchorGridX: number;
  readonly anchorGridY: number;
  readonly adjacentCells: readonly [
    { readonly gridX: number; readonly gridY: number },
    { readonly gridX: number; readonly gridY: number },
    { readonly gridX: number; readonly gridY: number },
    { readonly gridX: number; readonly gridY: number },
  ];
}

/**
 * Computes canonical border geometry for one of the 4 cardinal sides of build cell `(gridX, gridY)`.
 * Shared edges between neighboring platforms map to the EXACT same `edgeKey`, world midpoint,
 * and endpoint vertices (e.g., EAST of (gx, gy) === WEST of (gx+1, gy); SOUTH of (gx, gy) === NORTH of (gx, gy+1)).
 */
export function computeCanonicalEdgeGeometry(
  gridX: number,
  gridY: number,
  side: FrontierWallEdgeSide
): CanonicalEdgeGeometry {
  const gx = Math.round(gridX);
  const gy = Math.round(gridY);
  const cell = FRONTIER_BUILD_CONFIG.GRID_CELL_PX;
  const half = cell / 2;
  const centerX = gx * cell;
  const centerY = gy * cell;

  if (side === 'NORTH') {
    const lineY = gy;
    const wy = centerY - half;
    return {
      edgeKey: `H:${gx}:${lineY}`,
      orientation: 'H',
      anchorGridX: gx,
      anchorGridY: gy,
      side,
      worldX: centerX,
      worldY: wy,
      rotationDeg: 0,
      endpoints: [
        { x: centerX - half, y: wy, vertexKey: `V:${gx}:${lineY}` },
        { x: centerX + half, y: wy, vertexKey: `V:${gx + 1}:${lineY}` },
      ],
      adjacentCells: [
        { gridX: gx, gridY: gy - 1 },
        { gridX: gx, gridY: gy },
      ],
    };
  }

  if (side === 'SOUTH') {
    const lineY = gy + 1;
    const wy = centerY + half;
    return {
      edgeKey: `H:${gx}:${lineY}`,
      orientation: 'H',
      anchorGridX: gx,
      anchorGridY: gy,
      side,
      worldX: centerX,
      worldY: wy,
      rotationDeg: 180,
      endpoints: [
        { x: centerX - half, y: wy, vertexKey: `V:${gx}:${lineY}` },
        { x: centerX + half, y: wy, vertexKey: `V:${gx + 1}:${lineY}` },
      ],
      adjacentCells: [
        { gridX: gx, gridY: gy },
        { gridX: gx, gridY: gy + 1 },
      ],
    };
  }

  if (side === 'EAST') {
    const lineX = gx + 1;
    const wx = centerX + half;
    return {
      edgeKey: `V:${lineX}:${gy}`,
      orientation: 'V',
      anchorGridX: gx,
      anchorGridY: gy,
      side,
      worldX: wx,
      worldY: centerY,
      rotationDeg: 90,
      endpoints: [
        { x: wx, y: centerY - half, vertexKey: `V:${lineX}:${gy}` },
        { x: wx, y: centerY + half, vertexKey: `V:${lineX}:${gy + 1}` },
      ],
      adjacentCells: [
        { gridX: gx, gridY: gy },
        { gridX: gx + 1, gridY: gy },
      ],
    };
  }

  // WEST
  const lineX = gx;
  const wx = centerX - half;
  return {
    edgeKey: `V:${lineX}:${gy}`,
    orientation: 'V',
    anchorGridX: gx,
    anchorGridY: gy,
    side: 'WEST',
    worldX: wx,
    worldY: centerY,
    rotationDeg: 270,
    endpoints: [
      { x: wx, y: centerY - half, vertexKey: `V:${lineX}:${gy}` },
      { x: wx, y: centerY + half, vertexKey: `V:${lineX}:${gy + 1}` },
    ],
    adjacentCells: [
      { gridX: gx - 1, gridY: gy },
      { gridX: gx, gridY: gy },
    ],
  };
}

/**
 * Computes canonical corner bastion geometry for grid vertex `(vertexX, vertexY)` located at
 * `(vertexX * GRID_CELL_PX - GRID_CELL_PX / 2, vertexY * GRID_CELL_PX - GRID_CELL_PX / 2)`.
 */
export function computeCanonicalCornerGeometry(
  vertexX: number,
  vertexY: number
): CanonicalCornerGeometry {
  const vx = Math.round(vertexX);
  const vy = Math.round(vertexY);
  const cell = FRONTIER_BUILD_CONFIG.GRID_CELL_PX;
  const half = cell / 2;
  return {
    cornerKey: `V:${vx}:${vy}`,
    vertexX: vx,
    vertexY: vy,
    worldX: vx * cell - half,
    worldY: vy * cell - half,
    anchorGridX: vx,
    anchorGridY: vy,
    adjacentCells: [
      { gridX: vx - 1, gridY: vy - 1 },
      { gridX: vx, gridY: vy - 1 },
      { gridX: vx - 1, gridY: vy },
      { gridX: vx, gridY: vy },
    ],
  };
}

export function hasAdjacentPlatformForEdge(
  edge: CanonicalEdgeGeometry,
  platformCells: ReadonlySet<string>
): boolean {
  return (
    platformCells.has(formatGridCellKey(edge.adjacentCells[0].gridX, edge.adjacentCells[0].gridY)) ||
    platformCells.has(formatGridCellKey(edge.adjacentCells[1].gridX, edge.adjacentCells[1].gridY))
  );
}

export function hasAdjacentPlatformForCorner(
  corner: CanonicalCornerGeometry,
  platformCells: ReadonlySet<string>
): boolean {
  for (const c of corner.adjacentCells) {
    if (platformCells.has(formatGridCellKey(c.gridX, c.gridY))) {
      return true;
    }
  }
  return false;
}

/**
 * Resolves the target platform border edge for a pointer `(worldX, worldY)`:
 * - If explicit `edgeSide` or `preferManualRotation` is provided, uses the snapped cell + requested side.
 * - Otherwise magnetically snaps to the nearest valid constructed platform border within `EDGE_SNAP_SEARCH_RADIUS_PX`.
 * - If no constructed platform border is nearby, returns the closest geometric border (with `hasPlatformAnchor: false`)
 *   so preview visuals can still draw a clear red invalid ghost.
 */
export function resolveTargetPlatformEdge(input: {
  readonly worldX: number;
  readonly worldY: number;
  readonly platformCells: ReadonlySet<string>;
  readonly explicitEdgeSide?: FrontierWallEdgeSide;
  readonly rotationDeg?: number;
  readonly preferManualRotation?: boolean;
}): {
  readonly edge: CanonicalEdgeGeometry;
  readonly hasPlatformAnchor: boolean;
} {
  const snapped = snapWorldToBuildGrid(input.worldX, input.worldY);

  if (input.explicitEdgeSide) {
    const edge = computeCanonicalEdgeGeometry(snapped.gridX, snapped.gridY, input.explicitEdgeSide);
    return {
      edge,
      hasPlatformAnchor: hasAdjacentPlatformForEdge(edge, input.platformCells),
    };
  }

  if (input.preferManualRotation && input.rotationDeg !== undefined) {
    const manualSide = rotationDegToEdgeSide(input.rotationDeg);
    const edge = computeCanonicalEdgeGeometry(snapped.gridX, snapped.gridY, manualSide);
    return {
      edge,
      hasPlatformAnchor: hasAdjacentPlatformForEdge(edge, input.platformCells),
    };
  }

  // Magnetic auto-snap to nearest valid edge belonging to any constructed platform in the 3x3 cell neighborhood
  const sides: readonly FrontierWallEdgeSide[] = ['NORTH', 'EAST', 'SOUTH', 'WEST'];
  let bestValidEdge: CanonicalEdgeGeometry | null = null;
  let bestValidDist: number = FRONTIER_BUILD_CONFIG.EDGE_SNAP_SEARCH_RADIUS_PX;

  const seenEdgeKeys = new Set<string>();
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const gx = snapped.gridX + dx;
      const gy = snapped.gridY + dy;
      if (!input.platformCells.has(formatGridCellKey(gx, gy))) {
        continue;
      }
      for (const side of sides) {
        const cand = computeCanonicalEdgeGeometry(gx, gy, side);
        if (seenEdgeKeys.has(cand.edgeKey)) continue;
        seenEdgeKeys.add(cand.edgeKey);

        // Compute distance from pointer to the edge segment (not just midpoint) for crisp magnetic feel
        const [p0, p1] = cand.endpoints;
        const clampedX = Math.max(Math.min(p0.x, p1.x), Math.min(Math.max(p0.x, p1.x), input.worldX));
        const clampedY = Math.max(Math.min(p0.y, p1.y), Math.min(Math.max(p0.y, p1.y), input.worldY));
        const segDist = Math.hypot(input.worldX - clampedX, input.worldY - clampedY);
        const midTieBreak = Math.hypot(input.worldX - cand.worldX, input.worldY - cand.worldY) * 0.05;
        const score = segDist + midTieBreak;
        if (score < bestValidDist) {
          bestValidDist = score;
          bestValidEdge = cand;
        }
      }
    }
  }

  if (bestValidEdge) {
    return { edge: bestValidEdge, hasPlatformAnchor: true };
  }

  // Fallback ghost edge on the hovered cell so user gets immediate red feedback where pointer is
  const fallbackSide: FrontierWallEdgeSide =
    input.rotationDeg !== undefined
      ? rotationDegToEdgeSide(input.rotationDeg)
      : (() => {
          const ox = input.worldX - snapped.worldX;
          const oy = input.worldY - snapped.worldY;
          if (Math.abs(ox) >= Math.abs(oy)) {
            return ox >= 0 ? 'EAST' : 'WEST';
          }
          return oy >= 0 ? 'SOUTH' : 'NORTH';
        })();

  const fallbackEdge = computeCanonicalEdgeGeometry(snapped.gridX, snapped.gridY, fallbackSide);
  return {
    edge: fallbackEdge,
    hasPlatformAnchor: hasAdjacentPlatformForEdge(fallbackEdge, input.platformCells),
  };
}

/**
 * Resolves the target platform corner vertex for `MODULAR_CORNER`.
 * Snaps magnetically to the nearest valid constructed platform vertex within `EDGE_SNAP_SEARCH_RADIUS_PX`.
 */
export function resolveTargetPlatformCorner(input: {
  readonly worldX: number;
  readonly worldY: number;
  readonly platformCells: ReadonlySet<string>;
}): {
  readonly corner: CanonicalCornerGeometry;
  readonly hasPlatformAnchor: boolean;
} {
  const cell = FRONTIER_BUILD_CONFIG.GRID_CELL_PX;
  const half = cell / 2;
  const nearestVx = Math.round((input.worldX + half) / cell);
  const nearestVy = Math.round((input.worldY + half) / cell);

  let bestValidCorner: CanonicalCornerGeometry | null = null;
  let bestValidDist: number = FRONTIER_BUILD_CONFIG.EDGE_SNAP_SEARCH_RADIUS_PX;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cand = computeCanonicalCornerGeometry(nearestVx + dx, nearestVy + dy);
      if (!hasAdjacentPlatformForCorner(cand, input.platformCells)) {
        continue;
      }
      const dist = Math.hypot(input.worldX - cand.worldX, input.worldY - cand.worldY);
      if (dist < bestValidDist) {
        bestValidDist = dist;
        bestValidCorner = cand;
      }
    }
  }

  if (bestValidCorner) {
    return { corner: bestValidCorner, hasPlatformAnchor: true };
  }

  const fallback = computeCanonicalCornerGeometry(nearestVx, nearestVy);
  return {
    corner: fallback,
    hasPlatformAnchor: hasAdjacentPlatformForCorner(fallback, input.platformCells),
  };
}

