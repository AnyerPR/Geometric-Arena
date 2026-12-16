/**
 * Configuración geométrica compartida de la Estación Orbital «Aegis-Hex» (Paso 1 — vFinal++).
 *
 * Fuente única de verdad libre de Phaser para:
 *  - SpaceStationRenderer (cliente)
 *  - StationCollisionMath (cliente y servidor Colyseus)
 *  - Gestión de las 8 bahías del Hangar Principal y el piloto básico a pie.
 *
 * Dimensiones objetivo del mundo ampliado: 6400 × 6400 px (centro en 3200, 3200).
 * Dimensiones exactas del casco de la estación: 2400 × 2200 px (X: 2000..4400, Y: 2100..4300).
 */

export interface AxisAlignedRect {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

export type StationRoomId =
  | 'HANGAR_MAIN'
  | 'OPERATIONS_CENTER'
  | 'REACTOR'
  | 'ARSENAL'
  | 'INFIRMARY'
  | 'WORKSHOP'
  | 'LABORATORY'
  | 'COMMUNICATIONS'
  | 'SECURITY';

export type StationCorridorId =
  | 'PERIMETER_NW'
  | 'PERIMETER_NE'
  | 'PERIMETER_WEST'
  | 'PERIMETER_EAST'
  | 'NORTH_VESTIBULE'
  | 'CENTRAL_WEST_GALLERY'
  | 'CENTRAL_EAST_GALLERY'
  | 'CROSS_CORRIDOR_WEST'
  | 'CROSS_CORRIDOR_EAST'
  | 'CENTRAL_ROTUNDA'
  | 'CENTRAL_SOUTH_AVENUE';

export type StationSpaceId = StationRoomId | StationCorridorId | 'EXTERIOR';

export type StationDoorKind =
  | 'STANDARD'
  | 'AIRLOCK_RESTRICTED'
  | 'QUARANTINE'
  | 'HANGAR_GATE'
  | 'MAGNETIC_SHIELD';

export type StationOrientation = 'HORIZONTAL' | 'VERTICAL';

export type StationWallKind =
  | 'OUTER_HULL'
  | 'OUTER_VIEWPORT'
  | 'EXPANSION_BULKHEAD'
  | 'INTERIOR_PARTITION';

export interface StationRoomSpec {
  readonly id: StationRoomId;
  readonly index: number;
  readonly name: string;
  readonly shortLabel: string;
  readonly wing: 'SOUTH' | 'CENTER' | 'NORTH' | 'WEST' | 'EAST';
  readonly bounds: AxisAlignedRect;
  readonly centerX: number;
  readonly centerY: number;
  readonly width: number;
  readonly height: number;
  readonly floorColor: number;
  readonly accentColor: number;
  readonly isRestricted: boolean;
}

export interface StationCorridorSpec {
  readonly id: StationCorridorId;
  readonly name: string;
  readonly bounds: AxisAlignedRect;
  readonly width: number;
  readonly height: number;
  readonly floorColor: number;
}

export interface StationDoorSpec {
  readonly id: string;
  readonly kind: StationDoorKind;
  readonly orientation: StationOrientation;
  /** Coordenada fija del eje de la pared (Y si HORIZONTAL, X si VERTICAL). */
  readonly wallAxisCoord: number;
  /** Rango de la abertura a lo largo de la pared (X si HORIZONTAL, Y si VERTICAL). */
  readonly openingStart: number;
  readonly openingEnd: number;
  readonly widthPx: number;
  readonly centerX: number;
  readonly centerY: number;
  /** Rectángulo físico de la hoja de puerta cuando está cerrada o bloqueando paso. */
  readonly leafRect: AxisAlignedRect;
  readonly connects: readonly [StationSpaceId, StationSpaceId];
  readonly allowsShips: boolean;
  readonly allowsPilots: boolean;
  readonly allowsExteriorHostiles: boolean;
}

export interface StationWallSegmentSpec {
  readonly id: string;
  readonly kind: StationWallKind;
  readonly orientation: StationOrientation;
  readonly rect: AxisAlignedRect;
}

export interface HangarBaySpec {
  readonly index: number;
  readonly code: string;
  readonly wingSide: 'WEST' | 'EAST';
  readonly row: 'UPPER' | 'LOWER';
  readonly shipX: number;
  readonly shipY: number;
  readonly pilotSpawnX: number;
  readonly pilotSpawnY: number;
  readonly bayRadiusPx: number;
  readonly shipRotationRad: number;
}

export interface StationExpansionPortSpec {
  readonly id: 'EXP-NO' | 'EXP-NE' | 'EXP-SO' | 'EXP-SE';
  readonly label: string;
  readonly x: number;
  readonly y: number;
}

// ============================================================================
// CONSTANTES PRINCIPALES DE LA ESTACIÓN Y PILOTO (vFinal++)
// ============================================================================

export const STATION_TARGET_WORLD_WIDTH = 6400;
export const STATION_TARGET_WORLD_HEIGHT = 6400;
export const STATION_CENTER_X = STATION_TARGET_WORLD_WIDTH / 2; // 3200
export const STATION_CENTER_Y = STATION_TARGET_WORLD_HEIGHT / 2; // 3200

export const STATION_WIDTH_PX = 2400;
export const STATION_HEIGHT_PX = 2200;

export const STATION_OUTER_WALL_THICKNESS_PX = 24;
export const STATION_INTERIOR_WALL_THICKNESS_PX = 16;
export const STATION_INTERIOR_WALL_HALF_THICKNESS_PX =
  STATION_INTERIOR_WALL_THICKNESS_PX / 2; // 8 px

/** Perímetro físico rectangular exacto del casco de la estación (2400 × 2200 px). */
export const STATION_HULL_RECT: AxisAlignedRect = {
  minX: STATION_CENTER_X - STATION_WIDTH_PX / 2, // 2000
  maxX: STATION_CENTER_X + STATION_WIDTH_PX / 2, // 4400
  minY: STATION_CENTER_Y - STATION_HEIGHT_PX / 2, // 2100
  maxY: STATION_CENTER_Y + STATION_HEIGHT_PX / 2, // 4300
};

/** Parámetros aprobados del piloto básico a pie y reparación pasiva de bahía (v3.1 / vFinal++). */
export const STATION_PILOT_CONFIG = {
  walkSpeedPxPerSec: 210,
  radiusPx: 16,
  baseMaxHp: 100,
  doorProximityOpenRadiusPx: 95,
  bayEmbarkInteractionRadiusPx: 85,
  bayDisembarkInteractionRadiusPx: 110,
  passiveBayRepairPercentPerSec: 1.5,
  polygonSpawnExclusionBufferPx: 95,
  enemySpawnExclusionBufferPx: 180,
  enemyHullRepelMarginPx: 72,
} as const;

export const PILOT_WALK_SPEED_PX_PER_SEC =
  STATION_PILOT_CONFIG.walkSpeedPxPerSec;
export const PILOT_RADIUS_PX = STATION_PILOT_CONFIG.radiusPx;
export const PILOT_BASE_MAX_HP = STATION_PILOT_CONFIG.baseMaxHp;
export const PASSIVE_BAY_REPAIR_PERCENT_PER_SEC =
  STATION_PILOT_CONFIG.passiveBayRepairPercentPerSec;

/** Zona de maniobra permitida para naves dentro del Hangar (debajo de los bolardos en Y = 3890). */
export const HANGAR_SHIP_BOLLARD_Y = 3890;

export const HANGAR_SHIP_MANEUVER_RECT: AxisAlignedRect = {
  minX: 2228,
  maxX: 4172,
  minY: HANGAR_SHIP_BOLLARD_Y,
  maxY: 4276,
};

/** Carril central despejado de entrada y salida de naves hacia el Escudo Magnético Sur. */
export const HANGAR_CENTRAL_LAUNCH_LANE_RECT: AxisAlignedRect = {
  minX: 3020,
  maxX: 3380,
  minY: HANGAR_SHIP_BOLLARD_Y,
  maxY: 4300,
};

/** Pasarela peatonal superior segura dentro del Hangar Principal. */
export const HANGAR_UPPER_WALKWAY_RECT: AxisAlignedRect = {
  minX: 2228,
  maxX: 4172,
  minY: 3758,
  maxY: HANGAR_SHIP_BOLLARD_Y,
};

/**
 * Bloques sólidos que delimitan el casco y las zonas no navegables para naves (`SHIP`).
 * Su unión deja abierta únicamente la compuerta del Escudo Magnético Sur (X: 2850..3550, Y: 4276..4300)
 * conectando el espacio exterior con `HANGAR_SHIP_MANEUVER_RECT`.
 */
export const STATION_SHIP_SOLID_BLOCKS: readonly AxisAlignedRect[] = [
  // Toda la superestructura superior de la estación + pasarela peatonal superior del Hangar
  { minX: 2000, maxX: 4400, minY: 2100, maxY: HANGAR_SHIP_BOLLARD_Y },
  // Lateral oeste del Hangar + módulo sellado EXP-SO
  { minX: 2000, maxX: 2228, minY: HANGAR_SHIP_BOLLARD_Y, maxY: 4300 },
  // Lateral este del Hangar + módulo sellado EXP-SE
  { minX: 4172, maxX: 4400, minY: HANGAR_SHIP_BOLLARD_Y, maxY: 4300 },
  // Casco sur izquierdo del Escudo Magnético
  { minX: 2000, maxX: 2850, minY: 4276, maxY: 4300 },
  // Casco sur derecho del Escudo Magnético
  { minX: 3550, maxX: 4400, minY: 4276, maxY: 4300 },
];

// ============================================================================
// LAS 9 INSTALACIONES PRINCIPALES
// ============================================================================

function makeRoom(
  id: StationRoomId,
  index: number,
  name: string,
  shortLabel: string,
  wing: StationRoomSpec['wing'],
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  floorColor: number,
  accentColor: number,
  isRestricted: boolean = false
): StationRoomSpec {
  return {
    id,
    index,
    name,
    shortLabel,
    wing,
    bounds: { minX, maxX, minY, maxY },
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2,
    width: maxX - minX,
    height: maxY - minY,
    floorColor,
    accentColor,
    isRestricted,
  };
}

export const STATION_ROOMS: readonly StationRoomSpec[] = [
  makeRoom(
    'HANGAR_MAIN',
    1,
    'Hangar Principal',
    'HANGAR',
    'SOUTH',
    2220,
    4180,
    3750,
    4300,
    0x0d1b24,
    0xf59e0b
  ),
  makeRoom(
    'OPERATIONS_CENTER',
    2,
    'Centro de Operaciones',
    'OPERACIONES',
    'CENTER',
    2890,
    3510,
    2600,
    3080,
    0x0b1f2a,
    0x22d3ee
  ),
  makeRoom(
    'REACTOR',
    3,
    'Reactor',
    'REACTOR',
    'WEST',
    2220,
    2740,
    2260,
    2740,
    0x1d1610,
    0xf97316,
    true
  ),
  makeRoom(
    'ARSENAL',
    4,
    'Arsenal',
    'ARSENAL',
    'WEST',
    2220,
    2740,
    3360,
    3750,
    0x161726,
    0x38bdf8
  ),
  makeRoom(
    'INFIRMARY',
    5,
    'Enfermería',
    'ENFERMERÍA',
    'EAST',
    3660,
    4180,
    2740,
    3180,
    0x0a211f,
    0x34d399
  ),
  makeRoom(
    'WORKSHOP',
    6,
    'Taller',
    'TALLER',
    'EAST',
    3660,
    4180,
    3360,
    3750,
    0x1b1914,
    0xfbbf24
  ),
  makeRoom(
    'LABORATORY',
    7,
    'Laboratorio',
    'LABORATORIO',
    'EAST',
    3660,
    4180,
    2260,
    2740,
    0x151329,
    0xa78bfa
  ),
  makeRoom(
    'COMMUNICATIONS',
    8,
    'Sala de Comunicaciones',
    'COMUNICACIONES',
    'NORTH',
    2890,
    3510,
    2100,
    2500,
    0x0a1c29,
    0x38bdf8
  ),
  makeRoom(
    'SECURITY',
    9,
    'Sistema de Seguridad',
    'SEGURIDAD',
    'WEST',
    2220,
    2740,
    2740,
    3180,
    0x1e1319,
    0xf43f5e,
    true
  ),
];

export const STATION_ROOM_BY_ID: Readonly<Record<StationRoomId, StationRoomSpec>> =
  STATION_ROOMS.reduce(
    (acc, room) => {
      acc[room.id] = room;
      return acc;
    },
    {} as Record<StationRoomId, StationRoomSpec>
  );

// ============================================================================
// CORREDORES Y ESPACIOS DE CIRCULACIÓN (SIN SOLAPARSE CON LAS 9 SALAS)
// ============================================================================

function makeCorridor(
  id: StationCorridorId,
  name: string,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  floorColor: number = 0x09151c
): StationCorridorSpec {
  return {
    id,
    name,
    bounds: { minX, maxX, minY, maxY },
    width: maxX - minX,
    height: maxY - minY,
    floorColor,
  };
}

export const STATION_CORRIDORS: readonly StationCorridorSpec[] = [
  makeCorridor('PERIMETER_NW', 'Corredor Perimetral Noroeste', 2000, 2890, 2100, 2260),
  makeCorridor('PERIMETER_NE', 'Corredor Perimetral Noreste', 3510, 4400, 2100, 2260),
  makeCorridor('PERIMETER_WEST', 'Pasillo Perimetral Oeste', 2000, 2220, 2260, 4080),
  makeCorridor('PERIMETER_EAST', 'Pasillo Perimetral Este', 4180, 4400, 2260, 4080),
  makeCorridor('NORTH_VESTIBULE', 'Vestíbulo Norte', 2890, 3510, 2500, 2600),
  makeCorridor('CENTRAL_WEST_GALLERY', 'Galería Central-Oeste', 2740, 2890, 2260, 3080),
  makeCorridor('CENTRAL_EAST_GALLERY', 'Galería Central-Este', 3510, 3660, 2260, 3080),
  makeCorridor('CROSS_CORRIDOR_WEST', 'Corredor Transversal Oeste', 2220, 2740, 3180, 3360),
  makeCorridor('CROSS_CORRIDOR_EAST', 'Corredor Transversal Este', 3660, 4180, 3180, 3360),
  makeCorridor('CENTRAL_ROTUNDA', 'Rotonda Central', 2740, 3660, 3080, 3360, 0x0b1c24),
  makeCorridor('CENTRAL_SOUTH_AVENUE', 'Avenida Central-Sur', 2740, 3660, 3360, 3750),
];

// ============================================================================
// LAS 30 PUERTAS INTERIORES + 1 ESCUDO MAGNÉTICO SUR (31 ABERTURAS TOTALES)
// ============================================================================

function makeInteriorDoor(
  id: string,
  orientation: StationOrientation,
  wallAxisCoord: number,
  openingStart: number,
  openingEnd: number,
  connects: readonly [StationSpaceId, StationSpaceId],
  kind: Exclude<StationDoorKind, 'MAGNETIC_SHIELD'> = 'STANDARD'
): StationDoorSpec {
  const halfT = STATION_INTERIOR_WALL_HALF_THICKNESS_PX;
  const centerAlong = (openingStart + openingEnd) / 2;
  const isHorizontal = orientation === 'HORIZONTAL';
  return {
    id,
    kind,
    orientation,
    wallAxisCoord,
    openingStart,
    openingEnd,
    widthPx: openingEnd - openingStart,
    centerX: isHorizontal ? centerAlong : wallAxisCoord,
    centerY: isHorizontal ? wallAxisCoord : centerAlong,
    leafRect: isHorizontal
      ? {
          minX: openingStart,
          maxX: openingEnd,
          minY: wallAxisCoord - halfT,
          maxY: wallAxisCoord + halfT,
        }
      : {
          minX: wallAxisCoord - halfT,
          maxX: wallAxisCoord + halfT,
          minY: openingStart,
          maxY: openingEnd,
        },
    connects,
    allowsShips: false,
    allowsPilots: true,
    allowsExteriorHostiles: false,
  };
}

/** Lista maestra exacta de las 30 puertas interiores (14 horizontales + 16 verticales). */
export const STATION_INTERIOR_DOORS: readonly StationDoorSpec[] = [
  // --- A. 14 Puertas Interiores Horizontales ---
  makeInteriorDoor('D-REC-N', 'HORIZONTAL', 2260, 2410, 2550, ['PERIMETER_NW', 'REACTOR'], 'AIRLOCK_RESTRICTED'),
  makeInteriorDoor('D-LAB-N', 'HORIZONTAL', 2260, 3850, 3990, ['PERIMETER_NE', 'LABORATORY']),
  makeInteriorDoor('D-COM-S', 'HORIZONTAL', 2500, 3130, 3270, ['COMMUNICATIONS', 'NORTH_VESTIBULE']),
  makeInteriorDoor('D-OPS-N', 'HORIZONTAL', 2600, 3130, 3270, ['NORTH_VESTIBULE', 'OPERATIONS_CENTER']),
  makeInteriorDoor('D-REC-S', 'HORIZONTAL', 2740, 2410, 2550, ['REACTOR', 'SECURITY'], 'AIRLOCK_RESTRICTED'),
  makeInteriorDoor('D-LAB-S', 'HORIZONTAL', 2740, 3850, 3990, ['LABORATORY', 'INFIRMARY'], 'QUARANTINE'),
  makeInteriorDoor('D-OPS-S', 'HORIZONTAL', 3080, 3130, 3270, ['OPERATIONS_CENTER', 'CENTRAL_ROTUNDA']),
  makeInteriorDoor('D-SEG-S', 'HORIZONTAL', 3180, 2410, 2550, ['SECURITY', 'CROSS_CORRIDOR_WEST']),
  makeInteriorDoor('D-ENF-S', 'HORIZONTAL', 3180, 3850, 3990, ['INFIRMARY', 'CROSS_CORRIDOR_EAST']),
  makeInteriorDoor('D-ARS-N', 'HORIZONTAL', 3360, 2410, 2550, ['CROSS_CORRIDOR_WEST', 'ARSENAL']),
  makeInteriorDoor('D-TAL-N', 'HORIZONTAL', 3360, 3850, 3990, ['CROSS_CORRIDOR_EAST', 'WORKSHOP']),
  makeInteriorDoor('D-ARS-S', 'HORIZONTAL', 3750, 2410, 2550, ['ARSENAL', 'HANGAR_MAIN']),
  makeInteriorDoor('D-HAN-C', 'HORIZONTAL', 3750, 3090, 3310, ['CENTRAL_SOUTH_AVENUE', 'HANGAR_MAIN'], 'HANGAR_GATE'),
  makeInteriorDoor('D-TAL-S', 'HORIZONTAL', 3750, 3810, 4030, ['WORKSHOP', 'HANGAR_MAIN'], 'HANGAR_GATE'),

  // --- B. 16 Puertas Interiores Verticales ---
  makeInteriorDoor('D-SEG-O', 'VERTICAL', 2220, 2890, 3030, ['PERIMETER_WEST', 'SECURITY']),
  makeInteriorDoor('D-ARS-O', 'VERTICAL', 2220, 3485, 3625, ['PERIMETER_WEST', 'ARSENAL']),
  makeInteriorDoor('D-HAN-O', 'VERTICAL', 2220, 3810, 3950, ['PERIMETER_WEST', 'HANGAR_MAIN']),
  makeInteriorDoor('D-SEG-E', 'VERTICAL', 2740, 2810, 2950, ['SECURITY', 'CENTRAL_WEST_GALLERY']),
  makeInteriorDoor('D-ARS-E', 'VERTICAL', 2740, 3485, 3625, ['ARSENAL', 'CENTRAL_SOUTH_AVENUE']),
  makeInteriorDoor('D-COM-O', 'VERTICAL', 2890, 2130, 2250, ['PERIMETER_NW', 'COMMUNICATIONS']),
  makeInteriorDoor('D-OPS-O', 'VERTICAL', 2890, 2810, 2950, ['CENTRAL_WEST_GALLERY', 'OPERATIONS_CENTER']),
  makeInteriorDoor('D-COM-E', 'VERTICAL', 3510, 2130, 2250, ['COMMUNICATIONS', 'PERIMETER_NE']),
  makeInteriorDoor('D-OPS-E', 'VERTICAL', 3510, 2810, 2950, ['OPERATIONS_CENTER', 'CENTRAL_EAST_GALLERY']),
  makeInteriorDoor('D-LAB-O', 'VERTICAL', 3660, 2430, 2570, ['CENTRAL_EAST_GALLERY', 'LABORATORY']),
  makeInteriorDoor('D-ENF-O', 'VERTICAL', 3660, 2810, 2950, ['CENTRAL_EAST_GALLERY', 'INFIRMARY']),
  makeInteriorDoor('D-TAL-O', 'VERTICAL', 3660, 3485, 3625, ['CENTRAL_SOUTH_AVENUE', 'WORKSHOP']),
  makeInteriorDoor('D-LAB-E', 'VERTICAL', 4180, 2430, 2570, ['LABORATORY', 'PERIMETER_EAST']),
  makeInteriorDoor('D-ENF-E', 'VERTICAL', 4180, 2890, 3030, ['INFIRMARY', 'PERIMETER_EAST']),
  makeInteriorDoor('D-TAL-E', 'VERTICAL', 4180, 3485, 3625, ['WORKSHOP', 'PERIMETER_EAST']),
  makeInteriorDoor('D-HAN-E', 'VERTICAL', 4180, 3810, 3950, ['HANGAR_MAIN', 'PERIMETER_EAST']),
];

/** Abertura exterior #31: Escudo Magnético Sur (permite naves, bloquea pilotos y enemigos exteriores). */
export const STATION_SOUTH_MAGNETIC_SHIELD: StationDoorSpec = {
  id: 'D-SHIELD-SUR',
  kind: 'MAGNETIC_SHIELD',
  orientation: 'HORIZONTAL',
  wallAxisCoord: 4300,
  openingStart: 2850,
  openingEnd: 3550,
  widthPx: 700,
  centerX: 3200,
  centerY: 4288,
  leafRect: {
    minX: 2850,
    maxX: 3550,
    minY: 4276,
    maxY: 4300,
  },
  connects: ['HANGAR_MAIN', 'EXTERIOR'],
  allowsShips: true,
  allowsPilots: false,
  allowsExteriorHostiles: false,
};

/** Todas las 31 aberturas físicas de la estación (30 puertas interiores + 1 escudo sur). */
export const STATION_ALL_OPENINGS: readonly StationDoorSpec[] = [
  ...STATION_INTERIOR_DOORS,
  STATION_SOUTH_MAGNETIC_SHIELD,
];

// ============================================================================
// SEGMENTOS FÍSICOS DE PARED (CASCO EXTERIOR + MAMPAROS + TABIQUES CON ABERTURAS)
// ============================================================================

function makeHorizontalWall(
  id: string,
  y: number,
  minX: number,
  maxX: number,
  kind: StationWallKind = 'INTERIOR_PARTITION'
): StationWallSegmentSpec {
  const halfT = STATION_INTERIOR_WALL_HALF_THICKNESS_PX;
  return {
    id,
    kind,
    orientation: 'HORIZONTAL',
    rect: {
      minX,
      maxX,
      minY: y - halfT,
      maxY: y + halfT,
    },
  };
}

function makeVerticalWall(
  id: string,
  x: number,
  minY: number,
  maxY: number,
  kind: StationWallKind = 'INTERIOR_PARTITION'
): StationWallSegmentSpec {
  const halfT = STATION_INTERIOR_WALL_HALF_THICKNESS_PX;
  return {
    id,
    kind,
    orientation: 'VERTICAL',
    rect: {
      minX: x - halfT,
      maxX: x + halfT,
      minY,
      maxY,
    },
  };
}

/**
 * Segmentos sólidos del casco exterior (24 px insertados dentro de STATION_HULL_RECT)
 * y mamparos sellados de expansión.
 */
export const STATION_OUTER_WALLS: readonly StationWallSegmentSpec[] = [
  // Casco Norte (tramos laterales + ventanal blindado central de Comunicaciones)
  {
    id: 'W-HULL-N-W',
    kind: 'OUTER_HULL',
    orientation: 'HORIZONTAL',
    rect: { minX: 2000, maxX: 2890, minY: 2100, maxY: 2124 },
  },
  {
    id: 'W-HULL-N-VIEWPORT',
    kind: 'OUTER_VIEWPORT',
    orientation: 'HORIZONTAL',
    rect: { minX: 2890, maxX: 3510, minY: 2100, maxY: 2124 },
  },
  {
    id: 'W-HULL-N-E',
    kind: 'OUTER_HULL',
    orientation: 'HORIZONTAL',
    rect: { minX: 3510, maxX: 4400, minY: 2100, maxY: 2124 },
  },
  // Casco Oeste y Este completos
  {
    id: 'W-HULL-W',
    kind: 'OUTER_HULL',
    orientation: 'VERTICAL',
    rect: { minX: 2000, maxX: 2024, minY: 2100, maxY: 4300 },
  },
  {
    id: 'W-HULL-E',
    kind: 'OUTER_HULL',
    orientation: 'VERTICAL',
    rect: { minX: 4376, maxX: 4400, minY: 2100, maxY: 4300 },
  },
  // Casco Sur dividido por la abertura real de 700 px del Escudo Magnético (2850..3550)
  {
    id: 'W-HULL-S-W',
    kind: 'OUTER_HULL',
    orientation: 'HORIZONTAL',
    rect: { minX: 2000, maxX: 2850, minY: 4276, maxY: 4300 },
  },
  {
    id: 'W-HULL-S-E',
    kind: 'OUTER_HULL',
    orientation: 'HORIZONTAL',
    rect: { minX: 3550, maxX: 4400, minY: 4276, maxY: 4300 },
  },
  // Mamparos sellados de cierre sur de los pasillos perimetrales (EXP-SO y EXP-SE)
  makeHorizontalWall('W-EXP-SO', 4080, 2024, 2220, 'EXPANSION_BULKHEAD'),
  makeHorizontalWall('W-EXP-SE', 4080, 4180, 4376, 'EXPANSION_BULKHEAD'),
];

/**
 * Segmentos sólidos de tabiques interiores (grosor 16 px) recortados exactamente
 * alrededor de las 30 puertas interiores.
 */
export const STATION_INTERIOR_WALLS: readonly StationWallSegmentSpec[] = [
  // --- Tabiques Horizontales ---
  // Y = 2260 (Norte de Reactor y Laboratorio)
  makeHorizontalWall('W-H2260-1', 2260, 2220, 2410),
  makeHorizontalWall('W-H2260-2', 2260, 2550, 2740),
  makeHorizontalWall('W-H2260-3', 2260, 3660, 3850),
  makeHorizontalWall('W-H2260-4', 2260, 3990, 4180),

  // Y = 2500 (Sur de Comunicaciones)
  makeHorizontalWall('W-H2500-1', 2500, 2890, 3130),
  makeHorizontalWall('W-H2500-2', 2500, 3270, 3510),

  // Y = 2600 (Norte de Operaciones)
  makeHorizontalWall('W-H2600-1', 2600, 2890, 3130),
  makeHorizontalWall('W-H2600-2', 2600, 3270, 3510),

  // Y = 2740 (División Reactor/Seguridad y Laboratorio/Enfermería)
  makeHorizontalWall('W-H2740-1', 2740, 2220, 2410),
  makeHorizontalWall('W-H2740-2', 2740, 2550, 2740),
  makeHorizontalWall('W-H2740-3', 2740, 3660, 3850),
  makeHorizontalWall('W-H2740-4', 2740, 3990, 4180),

  // Y = 3080 (Sur de Operaciones)
  makeHorizontalWall('W-H3080-1', 3080, 2890, 3130),
  makeHorizontalWall('W-H3080-2', 3080, 3270, 3510),

  // Y = 3180 (Sur de Seguridad y Enfermería)
  makeHorizontalWall('W-H3180-1', 3180, 2220, 2410),
  makeHorizontalWall('W-H3180-2', 3180, 2550, 2740),
  makeHorizontalWall('W-H3180-3', 3180, 3660, 3850),
  makeHorizontalWall('W-H3180-4', 3180, 3990, 4180),

  // Y = 3360 (Norte de Arsenal y Taller)
  makeHorizontalWall('W-H3360-1', 3360, 2220, 2410),
  makeHorizontalWall('W-H3360-2', 3360, 2550, 2740),
  makeHorizontalWall('W-H3360-3', 3360, 3660, 3850),
  makeHorizontalWall('W-H3360-4', 3360, 3990, 4180),

  // Y = 3750 (Norte del Hangar Principal: Arsenal, Avenida Central y Taller)
  makeHorizontalWall('W-H3750-1', 3750, 2220, 2410),
  makeHorizontalWall('W-H3750-2', 3750, 2550, 3090),
  makeHorizontalWall('W-H3750-3', 3750, 3310, 3810),
  makeHorizontalWall('W-H3750-4', 3750, 4030, 4180),

  // --- Tabiques Verticales ---
  // X = 2220 (Borde interior del Pasillo Perimetral Oeste)
  makeVerticalWall('W-V2220-1', 2220, 2260, 2890),
  makeVerticalWall('W-V2220-2', 2220, 3030, 3180),
  makeVerticalWall('W-V2220-3', 2220, 3360, 3485),
  makeVerticalWall('W-V2220-4', 2220, 3625, 3810),
  makeVerticalWall('W-V2220-5', 2220, 3950, 4276),

  // X = 2740 (Borde este de Reactor, Seguridad y Arsenal)
  makeVerticalWall('W-V2740-1', 2740, 2260, 2810),
  makeVerticalWall('W-V2740-2', 2740, 2950, 3180),
  makeVerticalWall('W-V2740-3', 2740, 3360, 3485),
  makeVerticalWall('W-V2740-4', 2740, 3625, 3750),

  // X = 2890 (Borde oeste de Comunicaciones y Operaciones)
  makeVerticalWall('W-V2890-1', 2890, 2124, 2130),
  makeVerticalWall('W-V2890-2', 2890, 2250, 2500),
  makeVerticalWall('W-V2890-3', 2890, 2600, 2810),
  makeVerticalWall('W-V2890-4', 2890, 2950, 3080),

  // X = 3510 (Borde este de Comunicaciones y Operaciones)
  makeVerticalWall('W-V3510-1', 3510, 2124, 2130),
  makeVerticalWall('W-V3510-2', 3510, 2250, 2500),
  makeVerticalWall('W-V3510-3', 3510, 2600, 2810),
  makeVerticalWall('W-V3510-4', 3510, 2950, 3080),

  // X = 3660 (Borde oeste de Laboratorio, Enfermería y Taller)
  makeVerticalWall('W-V3660-1', 3660, 2260, 2430),
  makeVerticalWall('W-V3660-2', 3660, 2570, 2810),
  makeVerticalWall('W-V3660-3', 3660, 2950, 3180),
  makeVerticalWall('W-V3660-4', 3660, 3360, 3485),
  makeVerticalWall('W-V3660-5', 3660, 3625, 3750),

  // X = 4180 (Borde interior del Pasillo Perimetral Este)
  makeVerticalWall('W-V4180-1', 4180, 2260, 2430),
  makeVerticalWall('W-V4180-2', 4180, 2570, 2890),
  makeVerticalWall('W-V4180-3', 4180, 3030, 3180),
  makeVerticalWall('W-V4180-4', 4180, 3360, 3485),
  makeVerticalWall('W-V4180-5', 4180, 3625, 3810),
  makeVerticalWall('W-V4180-6', 4180, 3950, 4276),
];

/** Lista unificada de todos los segmentos físicos de pared para renderizado y colisión. */
export const STATION_WALLS: readonly StationWallSegmentSpec[] = [
  ...STATION_OUTER_WALLS,
  ...STATION_INTERIOR_WALLS,
];

export interface StationSolidBlockSpec {
  readonly id: string;
  readonly label: string;
  readonly roomId: StationSpaceId;
  readonly kind: 'COVER_CRATE' | 'STRUCTURAL_PILLAR' | 'ARMORED_BARRICADE';
  readonly rect: AxisAlignedRect;
  readonly blocksPilots: boolean;
  readonly blocksShips: boolean;
  readonly blocksProjectiles: boolean;
  readonly blocksEnemies: boolean;
  /** Daño por contacto físico (coherente con bloques sólidos de Supervivencia). */
  readonly contactDamage: number;
  /** Enfriamiento por bloque para evitar daño infinito por frame sin interrumpir la física sólida. */
  readonly contactCooldownMs: number;
}

/**
 * Bloques sólidos físicos dentro de la estación (coberturas blindadas, pilares estructurales
 * y barricadas tácticas). Impiden atravesarlos o pasar por encima a pilotos, naves, enemigos
 * y proyectiles, aplican daño por contacto con cooldown independiente (igual que Supervivencia),
 * y están colocados fuera de bahías, puertas, terminales y puntos de spawn.
 */
export const STATION_INTERIOR_SOLID_BLOCKS: readonly StationSolidBlockSpec[] = [
  {
    id: 'BLK-HAN-COVER-SW',
    label: 'Cobertura Blindada Sur-Oeste',
    roomId: 'HANGAR_MAIN',
    kind: 'COVER_CRATE',
    rect: { minX: 2920, maxX: 2990, minY: 4048, maxY: 4100 },
    blocksPilots: true,
    blocksShips: true,
    blocksProjectiles: true,
    blocksEnemies: true,
    contactDamage: 8,
    contactCooldownMs: 650,
  },
  {
    id: 'BLK-HAN-COVER-SE',
    label: 'Cobertura Blindada Sur-Este',
    roomId: 'HANGAR_MAIN',
    kind: 'COVER_CRATE',
    rect: { minX: 3410, maxX: 3480, minY: 4048, maxY: 4100 },
    blocksPilots: true,
    blocksShips: true,
    blocksProjectiles: true,
    blocksEnemies: true,
    contactDamage: 8,
    contactCooldownMs: 650,
  },
  {
    id: 'BLK-HAN-BULK-NW',
    label: 'Contenedor Blindado Norte-Oeste',
    roomId: 'HANGAR_MAIN',
    kind: 'COVER_CRATE',
    rect: { minX: 2570, maxX: 2635, minY: 3788, maxY: 3844 },
    blocksPilots: true,
    blocksShips: true,
    blocksProjectiles: true,
    blocksEnemies: true,
    contactDamage: 8,
    contactCooldownMs: 650,
  },
  {
    id: 'BLK-HAN-BULK-NE',
    label: 'Contenedor Blindado Norte-Este',
    roomId: 'HANGAR_MAIN',
    kind: 'COVER_CRATE',
    rect: { minX: 3695, maxX: 3760, minY: 3792, maxY: 3844 },
    blocksPilots: true,
    blocksShips: true,
    blocksProjectiles: true,
    blocksEnemies: true,
    contactDamage: 8,
    contactCooldownMs: 650,
  },
  {
    id: 'BLK-ROT-PILLAR-W',
    label: 'Pilar Estructural Rotonda Oeste',
    roomId: 'CENTRAL_ROTUNDA',
    kind: 'STRUCTURAL_PILLAR',
    rect: { minX: 2890, maxX: 2955, minY: 3110, maxY: 3166 },
    blocksPilots: true,
    blocksShips: true,
    blocksProjectiles: true,
    blocksEnemies: true,
    contactDamage: 10,
    contactCooldownMs: 650,
  },
  {
    id: 'BLK-ROT-PILLAR-E',
    label: 'Pilar Estructural Rotonda Este',
    roomId: 'CENTRAL_ROTUNDA',
    kind: 'STRUCTURAL_PILLAR',
    rect: { minX: 3445, maxX: 3510, minY: 3110, maxY: 3166 },
    blocksPilots: true,
    blocksShips: true,
    blocksProjectiles: true,
    blocksEnemies: true,
    contactDamage: 10,
    contactCooldownMs: 650,
  },
  {
    id: 'BLK-AVE-BARRICADE-W',
    label: 'Barricada Táctica Avenida Oeste',
    roomId: 'CENTRAL_SOUTH_AVENUE',
    kind: 'ARMORED_BARRICADE',
    rect: { minX: 2900, maxX: 2968, minY: 3610, maxY: 3666 },
    blocksPilots: true,
    blocksShips: true,
    blocksProjectiles: true,
    blocksEnemies: true,
    contactDamage: 12,
    contactCooldownMs: 600,
  },
  {
    id: 'BLK-AVE-BARRICADE-E',
    label: 'Barricada Táctica Avenida Este',
    roomId: 'CENTRAL_SOUTH_AVENUE',
    kind: 'ARMORED_BARRICADE',
    rect: { minX: 3432, maxX: 3500, minY: 3610, maxY: 3666 },
    blocksPilots: true,
    blocksShips: true,
    blocksProjectiles: true,
    blocksEnemies: true,
    contactDamage: 12,
    contactCooldownMs: 600,
  },
];

const STATION_SOLID_BLOCK_BY_ID = new Map<string, StationSolidBlockSpec>(
  STATION_INTERIOR_SOLID_BLOCKS.map((block) => [block.id, block])
);

export function getStationSolidBlockById(
  blockId: string
): StationSolidBlockSpec | undefined {
  return STATION_SOLID_BLOCK_BY_ID.get(blockId);
}

// ============================================================================
// LAS 8 BAHÍAS DEL HANGAR PRINCIPAL Y PUERTOS DE EXPANSIÓN
// ============================================================================

export const HANGAR_BAY_RADIUS_PX = 62;

export const HANGAR_BAYS: readonly HangarBaySpec[] = [
  // Ala Oeste del Hangar (B-1 a B-4)
  {
    index: 0,
    code: 'B-1',
    wingSide: 'WEST',
    row: 'UPPER',
    shipX: 2430,
    shipY: 3980,
    pilotSpawnX: 2430,
    pilotSpawnY: 3855,
    bayRadiusPx: HANGAR_BAY_RADIUS_PX,
    shipRotationRad: 0,
  },
  {
    index: 1,
    code: 'B-2',
    wingSide: 'WEST',
    row: 'UPPER',
    shipX: 2770,
    shipY: 3980,
    pilotSpawnX: 2770,
    pilotSpawnY: 3855,
    bayRadiusPx: HANGAR_BAY_RADIUS_PX,
    shipRotationRad: 0,
  },
  {
    index: 2,
    code: 'B-3',
    wingSide: 'WEST',
    row: 'LOWER',
    shipX: 2430,
    shipY: 4165,
    pilotSpawnX: 2430,
    pilotSpawnY: 4070,
    bayRadiusPx: HANGAR_BAY_RADIUS_PX,
    shipRotationRad: 0,
  },
  {
    index: 3,
    code: 'B-4',
    wingSide: 'WEST',
    row: 'LOWER',
    shipX: 2770,
    shipY: 4165,
    pilotSpawnX: 2770,
    pilotSpawnY: 4070,
    bayRadiusPx: HANGAR_BAY_RADIUS_PX,
    shipRotationRad: 0,
  },
  // Ala Este del Hangar (B-5 a B-8)
  {
    index: 4,
    code: 'B-5',
    wingSide: 'EAST',
    row: 'UPPER',
    shipX: 3630,
    shipY: 3980,
    pilotSpawnX: 3630,
    pilotSpawnY: 3855,
    bayRadiusPx: HANGAR_BAY_RADIUS_PX,
    shipRotationRad: Math.PI,
  },
  {
    index: 5,
    code: 'B-6',
    wingSide: 'EAST',
    row: 'UPPER',
    shipX: 3970,
    shipY: 3980,
    pilotSpawnX: 3970,
    pilotSpawnY: 3855,
    bayRadiusPx: HANGAR_BAY_RADIUS_PX,
    shipRotationRad: Math.PI,
  },
  {
    index: 6,
    code: 'B-7',
    wingSide: 'EAST',
    row: 'LOWER',
    shipX: 3630,
    shipY: 4165,
    pilotSpawnX: 3630,
    pilotSpawnY: 4070,
    bayRadiusPx: HANGAR_BAY_RADIUS_PX,
    shipRotationRad: Math.PI,
  },
  {
    index: 7,
    code: 'B-8',
    wingSide: 'EAST',
    row: 'LOWER',
    shipX: 3970,
    shipY: 4165,
    pilotSpawnX: 3970,
    pilotSpawnY: 4070,
    bayRadiusPx: HANGAR_BAY_RADIUS_PX,
    shipRotationRad: Math.PI,
  },
];

export function getHangarBayByIndex(bayIndex: number): HangarBaySpec {
  const safeIndex =
    Number.isInteger(bayIndex) && bayIndex >= 0 && bayIndex < HANGAR_BAYS.length
      ? bayIndex
      : 0;
  return HANGAR_BAYS[safeIndex];
}

/** 4 puertos modulares sellados para futuras expansiones de la estación. */
export const STATION_EXPANSION_PORTS: readonly StationExpansionPortSpec[] = [
  { id: 'EXP-NO', label: 'Batería de Artillería Orbital (Futuro)', x: 2024, y: 2180 },
  { id: 'EXP-NE', label: 'Biodomo de Síntesis (Futuro)', x: 4376, y: 2180 },
  { id: 'EXP-SO', label: 'Coliseo Táctico PvP (Futuro)', x: 2110, y: 4080 },
  { id: 'EXP-SE', label: 'Muelle de Cargueros Pesados (Futuro)', x: 4290, y: 4080 },
];

// ============================================================================
// ETAPA 4.1 — TERMINALES FUNCIONALES DE HANGAR Y TALLER + CALIBRACIÓN DE NAVE
// ============================================================================

export type StationTerminalId =
  | 'HANGAR_CONSOLE'
  | 'WORKSHOP_CONSOLE'
  | 'REACTOR_CONSOLE'
  | 'SECURITY_CONSOLE'
  | 'INFIRMARY_CONSOLE'
  | 'ARSENAL_CONSOLE'
  | 'LABORATORY_CONSOLE'
  | 'COMMUNICATIONS_CONSOLE'
  | 'OPERATIONS_CONSOLE';

export interface StationTerminalSpec {
  readonly id: StationTerminalId;
  readonly roomId:
    | 'HANGAR_MAIN'
    | 'WORKSHOP'
    | 'REACTOR'
    | 'SECURITY'
    | 'INFIRMARY'
    | 'ARSENAL'
    | 'LABORATORY'
    | 'COMMUNICATIONS'
    | 'OPERATIONS_CENTER';
  readonly displayName: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly x: number;
  readonly y: number;
  readonly structureRadiusPx: number;
  readonly interactionRadiusPx: number;
  readonly shipInteractionRadiusPx: number;
  readonly accentColor: number;
}

export const STATION_TERMINALS: Readonly<Record<StationTerminalId, StationTerminalSpec>> = {
  HANGAR_CONSOLE: {
    id: 'HANGAR_CONSOLE',
    roomId: 'HANGAR_MAIN',
    displayName: 'Terminal de Control del Hangar',
    shortLabel: 'TERMINAL HANGAR',
    description:
      'Supervisión de las 8 bahías B-1..B-8, estado del Escudo Magnético Sur, reparación rápida de nave y realineación segura en bahía.',
    x: 3200,
    y: 3824,
    structureRadiusPx: 30,
    interactionRadiusPx: 145,
    shipInteractionRadiusPx: 250,
    accentColor: 0xf59e0b,
  },
  WORKSHOP_CONSOLE: {
    id: 'WORKSHOP_CONSOLE',
    roomId: 'WORKSHOP',
    displayName: 'Terminal de Ingeniería del Taller',
    shortLabel: 'TERMINAL TALLER',
    description:
      'Mantenimiento estructural con recursos, módulos auxiliares [1]/[2], árbol de evolución y perfiles de calibración de nave.',
    x: 3920,
    y: 3555,
    structureRadiusPx: 34,
    interactionRadiusPx: 145,
    shipInteractionRadiusPx: 145,
    accentColor: 0xfbbf24,
  },
  REACTOR_CONSOLE: {
    id: 'REACTOR_CONSOLE',
    roomId: 'REACTOR',
    displayName: 'Terminal de Control del Reactor',
    shortLabel: 'TERMINAL REACTOR',
    description:
      'Distribución de energía en los 4 circuitos (Escudos, Comunicaciones, Soporte y Defensa), regulación térmica, estabilización y modo OVERDRIVE.',
    x: 2480,
    y: 2500,
    structureRadiusPx: 36,
    interactionRadiusPx: 145,
    shipInteractionRadiusPx: 145,
    accentColor: 0xf97316,
  },
  SECURITY_CONSOLE: {
    id: 'SECURITY_CONSOLE',
    roomId: 'SECURITY',
    displayName: 'Terminal Táctica de Seguridad',
    shortLabel: 'TERMINAL SEGURIDAD',
    description:
      'Control de las 30 puertas interiores con garantía de evacuación, 6 cámaras de vigilancia por sectores, 4 torretas interiores y registro de eventos.',
    x: 2480,
    y: 2960,
    structureRadiusPx: 34,
    interactionRadiusPx: 145,
    shipInteractionRadiusPx: 145,
    accentColor: 0xf43f5e,
  },
  INFIRMARY_CONSOLE: {
    id: 'INFIRMARY_CONSOLE',
    roomId: 'INFIRMARY',
    displayName: 'Terminal Clínica de Enfermería',
    shortLabel: 'TERMINAL ENFERMERÍA',
    description:
      'Gestión de las 4 cápsulas médicas de regeneración, curación pasiva ambiental, botiquines, suministros clínicos y protocolo de recuperación de emergencia.',
    x: 3920,
    y: 2960,
    structureRadiusPx: 34,
    interactionRadiusPx: 215,
    shipInteractionRadiusPx: 215,
    accentColor: 0x34d399,
  },
  ARSENAL_CONSOLE: {
    id: 'ARSENAL_CONSOLE',
    roomId: 'ARSENAL',
    displayName: 'Terminal de Armamento del Arsenal',
    shortLabel: 'TERMINAL ARSENAL',
    description:
      'Configuración de perfiles personales del piloto (Armas, Escudos y Utilidades), asignación de munición preparada y simulador holográfico de entrenamiento sin daño.',
    x: 2480,
    y: 3555,
    structureRadiusPx: 34,
    interactionRadiusPx: 145,
    shipInteractionRadiusPx: 145,
    accentColor: 0x38bdf8,
  },
  LABORATORY_CONSOLE: {
    id: 'LABORATORY_CONSOLE',
    roomId: 'LABORATORY',
    displayName: 'Terminal Científica del Laboratorio',
    shortLabel: 'TERMINAL LABORATORIO',
    description:
      'Catálogo y análisis único de muestras científicas, árbol de investigaciones en 5 categorías, proyectos cooperativos de sala e historial de descubrimientos.',
    x: 3920,
    y: 2500,
    structureRadiusPx: 34,
    interactionRadiusPx: 165,
    shipInteractionRadiusPx: 165,
    accentColor: 0xa78bfa,
  },
  COMMUNICATIONS_CONSOLE: {
    id: 'COMMUNICATIONS_CONSOLE',
    roomId: 'COMMUNICATIONS',
    displayName: 'Terminal de Enlace y Comunicaciones',
    shortLabel: 'TERMINAL COMUNICACIONES',
    description:
      'Radar con alcance autoritativo (amenazas confirmadas vs señales desconocidas), escaneo de sectores y anomalías, alertas de estación y avisos tácticos.',
    x: 3200,
    y: 2300,
    structureRadiusPx: 34,
    interactionRadiusPx: 165,
    shipInteractionRadiusPx: 165,
    accentColor: 0x38bdf8,
  },
  OPERATIONS_CONSOLE: {
    id: 'OPERATIONS_CONSOLE',
    roomId: 'OPERATIONS_CENTER',
    displayName: 'Terminal Central de Operaciones',
    shortLabel: 'TERMINAL OPERACIONES',
    description:
      'Mapa táctico de Aegis-Hex, supervisión en vivo de las 9 instalaciones, misiones individuales y cooperativas, coordinación de escuadrón y directivas de mando.',
    x: 3200,
    y: 2840,
    structureRadiusPx: 38,
    interactionRadiusPx: 175,
    shipInteractionRadiusPx: 175,
    accentColor: 0x22d3ee,
  },
};

export const STATION_TERMINAL_LIST: readonly StationTerminalSpec[] = [
  STATION_TERMINALS.HANGAR_CONSOLE,
  STATION_TERMINALS.WORKSHOP_CONSOLE,
  STATION_TERMINALS.REACTOR_CONSOLE,
  STATION_TERMINALS.SECURITY_CONSOLE,
  STATION_TERMINALS.INFIRMARY_CONSOLE,
  STATION_TERMINALS.ARSENAL_CONSOLE,
  STATION_TERMINALS.LABORATORY_CONSOLE,
  STATION_TERMINALS.COMMUNICATIONS_CONSOLE,
  STATION_TERMINALS.OPERATIONS_CONSOLE,
];

/**
 * Comprueba si una entidad (piloto o nave) se encuentra dentro del radio de interacción
 * autoritativo de una terminal funcional de Aegis-Hex.
 */
export function isEntityInStationTerminalRange(
  x: number,
  y: number,
  terminalId: StationTerminalId,
  controlMode: 'SHIP' | 'PILOT' = 'PILOT'
): boolean {
  const terminal = STATION_TERMINALS[terminalId];
  if (!terminal) {
    return false;
  }
  const maxRadius =
    controlMode === 'SHIP'
      ? terminal.shipInteractionRadiusPx
      : terminal.interactionRadiusPx;
  return Math.hypot(x - terminal.x, y - terminal.y) <= maxRadius;
}

export interface StationQuickRepairOptionSpec {
  readonly mode: 'PARTIAL' | 'FULL';
  readonly label: string;
  readonly description: string;
  readonly healPercentOfMaxHp: number;
  readonly cost: {
    readonly parts: number;
    readonly modules: number;
  };
}

/**
 * Costes configurables de reparación rápida con recursos en Hangar y Taller (Etapa 4.1).
 * Mantiene coherencia con la economía existente de Módulos y Piezas.
 */
export const STATION_QUICK_REPAIR_OPTIONS_CONFIG: Readonly<
  Record<'PARTIAL' | 'FULL', StationQuickRepairOptionSpec>
> = {
  PARTIAL: {
    mode: 'PARTIAL',
    label: 'Reparación Rápida Parcial (+35% HP)',
    description:
      'Restaura de inmediato hasta el 35% de la integridad estructural máxima de tu nave.',
    healPercentOfMaxHp: 0.35,
    cost: {
      parts: 12,
      modules: 2,
    },
  },
  FULL: {
    mode: 'FULL',
    label: 'Reparación Estructural Completa (100% HP)',
    description:
      'Restaura toda la integridad estructural de tu nave al 100% de su capacidad máxima.',
    healPercentOfMaxHp: 1.0,
    cost: {
      parts: 26,
      modules: 5,
    },
  },
};

export type ShipCalibrationProfileId =
  | 'STANDARD'
  | 'VECTOR_TRIM'
  | 'THERMAL_BALANCE'
  | 'DIAGNOSTIC_SYNC';

export interface ShipCalibrationProfileSpec {
  readonly id: ShipCalibrationProfileId;
  readonly code: string;
  readonly name: string;
  readonly subtitle: string;
  readonly description: string;
  readonly focusLabel: string;
  readonly telemetryTag: string;
  readonly accentColorHex: string;
}

/**
 * Perfiles de calibración de nave del Taller (Etapa 4.1).
 * Permiten consultar y configurar el perfil operativo de telemetría y diagnóstico en servidor
 * y cliente sin otorgar ventajas de combate no previstas sobre otros jugadores.
 */
export const SHIP_CALIBRATION_PROFILES: readonly ShipCalibrationProfileSpec[] = [
  {
    id: 'STANDARD',
    code: 'CAL-01',
    name: 'Calibración Estándar Aegis',
    subtitle: 'Equilibrio nominal de fábrica',
    description:
      'Configuración base homologada para el chasis actual. Mantiene telemetría nominal de propulsión, cadencia y disipación térmica sin alteraciones.',
    focusLabel: 'Balance General · Telemetría Nominal',
    telemetryTag: 'NOMINAL-SYNC',
    accentColorHex: '#38bdf8',
  },
  {
    id: 'VECTOR_TRIM',
    code: 'CAL-02',
    name: 'Alineación Vectorial de Inercia',
    subtitle: 'Monitorización prioritaria de propulsores',
    description:
      'Prioriza la lectura de vectores de empuje, velocidad punta y aceleración del chasis en los diagnósticos del Taller sin alterar el balance de combate.',
    focusLabel: 'Diagnóstico Cinético · Vectores de Empuje',
    telemetryTag: 'VEC-TRIM',
    accentColorHex: '#22d3ee',
  },
  {
    id: 'THERMAL_BALANCE',
    code: 'CAL-03',
    name: 'Regulación Térmica de Cañones',
    subtitle: 'Supervisión de ciclo térmico y enfriamiento',
    description:
      'Optimiza la instrumentación de temperatura del arma principal, umbrales de sobrecalentamiento y enfriamiento pasivo manteniendo las especificaciones del chasis.',
    focusLabel: 'Diagnóstico Térmico · Disipadores',
    telemetryTag: 'THERM-BAL',
    accentColorHex: '#f59e0b',
  },
  {
    id: 'DIAGNOSTIC_SYNC',
    code: 'CAL-04',
    name: 'Sincronía Estructural de Casco',
    subtitle: 'Telemetría de blindaje y bahía orbital',
    description:
      'Vincula los sensores de integridad del casco con la telemetría de la bahía asignada en el Hangar Principal para seguimiento detallado de reparaciones.',
    focusLabel: 'Diagnóstico de Casco · Enlace de Bahía',
    telemetryTag: 'HULL-DIAG',
    accentColorHex: '#34d399',
  },
];

export const SHIP_CALIBRATION_PROFILE_BY_ID: Readonly<
  Record<ShipCalibrationProfileId, ShipCalibrationProfileSpec>
> = SHIP_CALIBRATION_PROFILES.reduce(
  (acc, profile) => {
    acc[profile.id] = profile;
    return acc;
  },
  {} as Record<ShipCalibrationProfileId, ShipCalibrationProfileSpec>
);

export function isValidShipCalibrationProfileId(
  value: unknown
): value is ShipCalibrationProfileId {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(SHIP_CALIBRATION_PROFILE_BY_ID, value)
  );
}

export function getShipCalibrationProfileById(
  profileId: string | undefined | null
): ShipCalibrationProfileSpec {
  if (profileId && isValidShipCalibrationProfileId(profileId)) {
    return SHIP_CALIBRATION_PROFILE_BY_ID[profileId];
  }
  return SHIP_CALIBRATION_PROFILE_BY_ID.STANDARD;
}

// ============================================================================
// ETAPA 4.2 — REACTOR (4 CIRCUITOS, TEMPERATURA, SAFE_MODE, OVERDRIVE) Y SEGURIDAD
// ============================================================================

export type ReactorCircuitId =
  | 'SHIELDS'
  | 'COMMUNICATIONS'
  | 'SUPPORT'
  | 'DEFENSE';

export type ReactorCircuitLevel = 1 | 2 | 3 | 4;

export type ReactorOperationalMode =
  | 'NOMINAL'
  | 'ELEVATED'
  | 'CRITICAL'
  | 'SAFE_MODE'
  | 'OVERDRIVE';

export interface ReactorCircuitSpec {
  readonly id: ReactorCircuitId;
  readonly code: string;
  readonly name: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly accentColorHex: string;
  readonly levelLabels: Readonly<Record<ReactorCircuitLevel, string>>;
  readonly levelEffects: readonly [string, string, string, string];
}

export const REACTOR_CIRCUITS: readonly ReactorCircuitSpec[] = [
  {
    id: 'SHIELDS',
    code: 'CIR-ESC',
    name: 'Circuito de Escudos',
    shortLabel: 'ESCUDOS',
    description:
      'Alimenta el Escudo Magnético Sur (D-SHIELD-SUR) y el blindaje de deflexión perimetral del casco exterior.',
    accentColorHex: '#38bdf8',
    levelLabels: {
      1: 'Contención Mínima Garantizada (15 MW)',
      2: 'Barrera Magnética Nominal (25 MW)',
      3: 'Refuerzo de Flujo Perimetral (38 MW)',
      4: 'Escudo de Alta Densidad (52 MW)',
    },
    levelEffects: [
      'Contención Mínima Garantizada (15 MW)',
      'Barrera Magnética Nominal (25 MW)',
      'Refuerzo de Flujo Perimetral (38 MW)',
      'Escudo de Alta Densidad (52 MW)',
    ],
  },
  {
    id: 'COMMUNICATIONS',
    code: 'CIR-COM',
    name: 'Circuito de Comunicaciones',
    shortLabel: 'COMUNICACIONES',
    description:
      'Sostiene la red de telemetría orbital, enlaces de escuadrón y ancho de banda de sensores de largo alcance.',
    accentColorHex: '#22d3ee',
    levelLabels: {
      1: 'Enlace Local de Emergencia (15 MW)',
      2: 'Telemetría Orbital Estándar (25 MW)',
      3: 'Barrido Multisectorial Activo (38 MW)',
      4: 'Matriz de Enlace Profundo (52 MW)',
    },
    levelEffects: [
      'Enlace Local de Emergencia (15 MW)',
      'Telemetría Orbital Estándar (25 MW)',
      'Barrido Multisectorial Activo (38 MW)',
      'Matriz de Enlace Profundo (52 MW)',
    ],
  },
  {
    id: 'SUPPORT',
    code: 'CIR-SOP',
    name: 'Circuito de Soporte',
    shortLabel: 'SOPORTE',
    description:
      'Suministra energía a las bahías de mantenimiento del Hangar, sistemas ambientales y bancos del Taller.',
    accentColorHex: '#34d399',
    levelLabels: {
      1: 'Soporte Vital Básico (15 MW)',
      2: 'Suministro de Bahías Nominal (25 MW)',
      3: 'Asistencia de Mantenimiento Activa (38 MW)',
      4: 'Suministro Industrial Completo (52 MW)',
    },
    levelEffects: [
      'Soporte Vital Básico (15 MW)',
      'Suministro de Bahías Nominal (25 MW)',
      'Asistencia de Mantenimiento Activa (38 MW)',
      'Suministro Industrial Completo (52 MW)',
    ],
  },
  {
    id: 'DEFENSE',
    code: 'CIR-DEF',
    name: 'Circuito de Defensa',
    shortLabel: 'DEFENSA',
    description:
      'Energiza las 6 cámaras de vigilancia, el control de mamparos interiores y la red de 4 torretas interiores.',
    accentColorHex: '#f43f5e',
    levelLabels: {
      1: 'Vigilancia Pasiva · Máx. 2 Torretas (15 MW)',
      2: 'Red Táctica Estándar · 4 Torretas (25 MW)',
      3: 'Respuesta Rápida de Seguridad (38 MW)',
      4: 'Cobertura Defensiva Máxima (52 MW)',
    },
    levelEffects: [
      'Vigilancia Pasiva · Máx. 2 Torretas (15 MW)',
      'Red Táctica Estándar · 4 Torretas (25 MW)',
      'Respuesta Rápida de Seguridad (38 MW)',
      'Cobertura Defensiva Máxima (52 MW)',
    ],
  },
];

export const REACTOR_CIRCUIT_BY_ID: Readonly<
  Record<ReactorCircuitId, ReactorCircuitSpec>
> = REACTOR_CIRCUITS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<ReactorCircuitId, ReactorCircuitSpec>
);

export function isValidReactorCircuitId(
  value: unknown
): value is ReactorCircuitId {
  return (
    value === 'SHIELDS' ||
    value === 'COMMUNICATIONS' ||
    value === 'SUPPORT' ||
    value === 'DEFENSE'
  );
}

export function isValidReactorCircuitLevel(
  value: unknown
): value is ReactorCircuitLevel {
  return value === 1 || value === 2 || value === 3 || value === 4;
}

const POWER_BY_LEVEL_MW: Readonly<Record<ReactorCircuitLevel, number>> = {
  1: 15,
  2: 25,
  3: 38,
  4: 52,
};

const HEAT_PER_SEC_BY_LEVEL_C: Readonly<Record<ReactorCircuitLevel, number>> = {
  1: 0.4,
  2: 0.9,
  3: 2.1,
  4: 3.8,
};

export const STATION_REACTOR_CONFIG = {
  baseCapacityMw: 160,
  overdriveBonusMw: 48,
  overdriveCapacityMw: 208,
  minPowerReserveMw: 20,
  minReserveMw: 20,
  defaultCircuitLevel: 2 as ReactorCircuitLevel,
  consumptionMwByLevel: POWER_BY_LEVEL_MW,
  powerByLevelMw: POWER_BY_LEVEL_MW,
  heatGenPerSecByLevel: HEAT_PER_SEC_BY_LEVEL_C,
  heatPerSecByLevelC: HEAT_PER_SEC_BY_LEVEL_C,
  baselineTempC: 28,
  minTemperatureC: 28,
  ambientTemperatureC: 32,
  warningTempC: 65,
  elevatedThresholdC: 65,
  criticalTempC: 85,
  criticalThresholdC: 85,
  maxTempC: 100,
  maxTemperatureC: 100,
  passiveCoolingPerSecC: 4.2,
  safeModeCoolingPerSecC: 9.5,
  overdriveExtraHeatPerSecC: 4.5,
  overdriveDurationMs: 15000,
  overdriveCooldownMs: 20000,
  safeModeAutoDurationMs: 6000,
  safeModeLockoutMs: 6000,
  safeModeRecoveryTempC: 48,
  safeModeAutoRecoverTempC: 48,
  freeStabilizeCooldownMs: 4000,
  freeStabilizeCoolingC: 28,
  freeStabilizeTempDropC: 28,
  coolantFlushCoolingC: 55,
  coolantFlushTempDropC: 55,
  coolantFlushCost: {
    parts: 4,
    modules: 1,
  },
} as const;

export interface ReactorCircuitLevelsMap {
  readonly SHIELDS: ReactorCircuitLevel;
  readonly COMMUNICATIONS: ReactorCircuitLevel;
  readonly SUPPORT: ReactorCircuitLevel;
  readonly DEFENSE: ReactorCircuitLevel;
}

export function computeReactorTotalConsumptionMw(
  levels: ReactorCircuitLevelsMap
): number {
  const table = STATION_REACTOR_CONFIG.consumptionMwByLevel;
  return (
    table[levels.SHIELDS] +
    table[levels.COMMUNICATIONS] +
    table[levels.SUPPORT] +
    table[levels.DEFENSE]
  );
}

export function computeReactorHeatGenerationPerSecC(
  levels: ReactorCircuitLevelsMap,
  isOverdriveActive: boolean
): number {
  const table = STATION_REACTOR_CONFIG.heatGenPerSecByLevel;
  const circuitsHeat =
    table[levels.SHIELDS] +
    table[levels.COMMUNICATIONS] +
    table[levels.SUPPORT] +
    table[levels.DEFENSE];
  const overdriveHeat = isOverdriveActive
    ? STATION_REACTOR_CONFIG.overdriveExtraHeatPerSecC
    : 0;
  return Math.round((circuitsHeat + overdriveHeat) * 100) / 100;
}

export function computeReactorCoolingRatePerSecC(
  supportLevelOrSafeMode: ReactorCircuitLevel | boolean,
  isSafeModeActive?: boolean
): number {
  const safeMode =
    typeof supportLevelOrSafeMode === 'boolean'
      ? supportLevelOrSafeMode
      : Boolean(isSafeModeActive);
  if (safeMode) {
    return STATION_REACTOR_CONFIG.safeModeCoolingPerSecC;
  }
  const supportLevel: ReactorCircuitLevel =
    typeof supportLevelOrSafeMode === 'number' ? supportLevelOrSafeMode : 2;
  const supportBonus = (supportLevel - 1) * 0.45;
  return (
    Math.round(
      (STATION_REACTOR_CONFIG.passiveCoolingPerSecC + supportBonus) * 100
    ) / 100
  );
}

// --- SEGURIDAD: PUERTAS, 6 CÁMARAS CON SECTORES GEOMÉTRICOS, 4 TORRETAS Y ALARMAS ---

export type SecurityDoorControlMode = 'AUTO' | 'OPEN' | 'LOCKED';
export type SecurityCameraId =
  | 'CAM-1'
  | 'CAM-2'
  | 'CAM-3'
  | 'CAM-4'
  | 'CAM-5'
  | 'CAM-6';
export type SecurityTurretId = 'TUR-1' | 'TUR-2' | 'TUR-3' | 'TUR-4';
export type SecurityTurretState = 'STANDBY' | 'ARMED' | 'OFFLINE';
export type SecurityAlarmLevel = 'NORMAL' | 'ADVISORY' | 'RED_ALERT';

export interface SecurityCameraSpec {
  readonly id: SecurityCameraId;
  readonly code: SecurityCameraId;
  readonly name: string;
  readonly sectorLabel: string;
  readonly coverageSummary: string;
  readonly spaceId: StationSpaceId;
  readonly x: number;
  readonly y: number;
  readonly directionRad: number;
  readonly facingAngleRad: number;
  readonly fovRad: number;
  readonly fovAngleRad: number;
  readonly rangePx: number;
  readonly accentColorHex: string;
}

export const STATION_SECURITY_CAMERAS: readonly SecurityCameraSpec[] = [
  {
    id: 'CAM-1',
    code: 'CAM-1',
    name: 'Cámara Sur · Hangar Principal',
    sectorLabel: 'Bahías B-1..B-8 y Escudo Sur',
    coverageSummary: 'Bahías B-1..B-8 y Escudo Magnético Sur',
    spaceId: 'HANGAR_MAIN',
    x: 3200,
    y: 3768,
    directionRad: Math.PI / 2,
    facingAngleRad: Math.PI / 2,
    fovRad: (110 * Math.PI) / 180,
    fovAngleRad: (110 * Math.PI) / 180,
    rangePx: 460,
    accentColorHex: '#f59e0b',
  },
  {
    id: 'CAM-2',
    code: 'CAM-2',
    name: 'Cámara Central · Rotonda y Operaciones',
    sectorLabel: 'Rotonda Central y Accesos Sur de Operaciones',
    coverageSummary: 'Rotonda Central y Accesos Sur de Operaciones',
    spaceId: 'CENTRAL_ROTUNDA',
    x: 3200,
    y: 3330,
    directionRad: -Math.PI / 2,
    facingAngleRad: -Math.PI / 2,
    fovRad: (115 * Math.PI) / 180,
    fovAngleRad: (115 * Math.PI) / 180,
    rangePx: 390,
    accentColorHex: '#22d3ee',
  },
  {
    id: 'CAM-3',
    code: 'CAM-3',
    name: 'Cámara Oeste · Reactor y Seguridad',
    sectorLabel: 'Galería Central-Oeste y Accesos a Reactor/Seguridad',
    coverageSummary: 'Galería Central-Oeste y Accesos a Reactor/Seguridad',
    spaceId: 'CENTRAL_WEST_GALLERY',
    x: 2870,
    y: 2740,
    directionRad: Math.PI,
    facingAngleRad: Math.PI,
    fovRad: (100 * Math.PI) / 180,
    fovAngleRad: (100 * Math.PI) / 180,
    rangePx: 360,
    accentColorHex: '#f97316',
  },
  {
    id: 'CAM-4',
    code: 'CAM-4',
    name: 'Cámara Este · Laboratorio y Enfermería',
    sectorLabel: 'Galería Central-Este y Accesos a Laboratorio/Enfermería',
    coverageSummary: 'Galería Central-Este y Accesos a Laboratorio/Enfermería',
    spaceId: 'CENTRAL_EAST_GALLERY',
    x: 3530,
    y: 2740,
    directionRad: 0,
    facingAngleRad: 0,
    fovRad: (100 * Math.PI) / 180,
    fovAngleRad: (100 * Math.PI) / 180,
    rangePx: 360,
    accentColorHex: '#a78bfa',
  },
  {
    id: 'CAM-5',
    code: 'CAM-5',
    name: 'Cámara Norte · Comunicaciones y Vestíbulo',
    sectorLabel: 'Vestíbulo Norte y Accesos a Comunicaciones',
    coverageSummary: 'Vestíbulo Norte y Accesos a Comunicaciones',
    spaceId: 'NORTH_VESTIBULE',
    x: 3200,
    y: 2585,
    directionRad: -Math.PI / 2,
    facingAngleRad: -Math.PI / 2,
    fovRad: (110 * Math.PI) / 180,
    fovAngleRad: (110 * Math.PI) / 180,
    rangePx: 350,
    accentColorHex: '#38bdf8',
  },
  {
    id: 'CAM-6',
    code: 'CAM-6',
    name: 'Cámara Avenida Sur · Arsenal y Taller',
    sectorLabel: 'Avenida Central-Sur entre Arsenal y Taller',
    coverageSummary: 'Avenida Central-Sur entre Arsenal y Taller',
    spaceId: 'CENTRAL_SOUTH_AVENUE',
    x: 3200,
    y: 3420,
    directionRad: Math.PI / 2,
    facingAngleRad: Math.PI / 2,
    fovRad: (115 * Math.PI) / 180,
    fovAngleRad: (115 * Math.PI) / 180,
    rangePx: 380,
    accentColorHex: '#34d399',
  },
];

export interface SecurityTurretSpec {
  readonly id: SecurityTurretId;
  readonly code: SecurityTurretId;
  readonly name: string;
  readonly sectorLabel: string;
  readonly sectorSummary: string;
  readonly spaceId: StationSpaceId;
  readonly x: number;
  readonly y: number;
  readonly defaultAngleRad: number;
  readonly defaultFacingAngleRad: number;
  readonly coverageRadiusPx: number;
  readonly rangePx: number;
  readonly defaultState: SecurityTurretState;
  readonly minDefenseCircuitLevel: ReactorCircuitLevel;
  readonly requiresReactorDefenseLevel2: boolean;
}

/**
 * 4 torretas defensivas interiores desplegadas como infraestructura preparada
 * para futuras invasiones (no disparan a pilotos ni implementan invasores en Etapa 4.2).
 */
export const STATION_INTERIOR_TURRETS: readonly SecurityTurretSpec[] = [
  {
    id: 'TUR-1',
    code: 'TUR-1',
    name: 'Torreta Interior 01 · Hangar Oeste',
    sectorLabel: 'Acceso Occidental de Bahías B-1..B-4',
    sectorSummary: 'Acceso Occidental de Bahías B-1..B-4',
    spaceId: 'HANGAR_MAIN',
    x: 2830,
    y: 3815,
    defaultAngleRad: Math.PI / 2,
    defaultFacingAngleRad: Math.PI / 2,
    coverageRadiusPx: 340,
    rangePx: 340,
    defaultState: 'STANDBY',
    minDefenseCircuitLevel: 1,
    requiresReactorDefenseLevel2: false,
  },
  {
    id: 'TUR-2',
    code: 'TUR-2',
    name: 'Torreta Interior 02 · Hangar Este',
    sectorLabel: 'Acceso Oriental de Bahías B-5..B-8',
    sectorSummary: 'Acceso Oriental de Bahías B-5..B-8',
    spaceId: 'HANGAR_MAIN',
    x: 3570,
    y: 3815,
    defaultAngleRad: Math.PI / 2,
    defaultFacingAngleRad: Math.PI / 2,
    coverageRadiusPx: 340,
    rangePx: 340,
    defaultState: 'STANDBY',
    minDefenseCircuitLevel: 1,
    requiresReactorDefenseLevel2: false,
  },
  {
    id: 'TUR-3',
    code: 'TUR-3',
    name: 'Torreta Interior 03 · Rotonda Oeste',
    sectorLabel: 'Cruce Oeste hacia Seguridad y Reactor',
    sectorSummary: 'Cruce Oeste hacia Seguridad y Reactor',
    spaceId: 'CENTRAL_ROTUNDA',
    x: 2835,
    y: 3220,
    defaultAngleRad: 0,
    defaultFacingAngleRad: 0,
    coverageRadiusPx: 300,
    rangePx: 300,
    defaultState: 'STANDBY',
    minDefenseCircuitLevel: 2,
    requiresReactorDefenseLevel2: true,
  },
  {
    id: 'TUR-4',
    code: 'TUR-4',
    name: 'Torreta Interior 04 · Rotonda Este',
    sectorLabel: 'Cruce Este hacia Enfermería y Taller',
    sectorSummary: 'Cruce Este hacia Enfermería y Taller',
    spaceId: 'CENTRAL_ROTUNDA',
    x: 3565,
    y: 3220,
    defaultAngleRad: Math.PI,
    defaultFacingAngleRad: Math.PI,
    coverageRadiusPx: 300,
    rangePx: 300,
    defaultState: 'STANDBY',
    minDefenseCircuitLevel: 2,
    requiresReactorDefenseLevel2: true,
  },
];

export const STATION_SECURITY_CONFIG = {
  maxSimultaneousLockedDoors: 6,
  maxLockedDoorsSimultaneous: 6,
  doorLockAutoExpiryMs: 45000,
  maxDoorLockDurationMs: 45000,
  maxSecurityLogEntries: 12,
  minUnlockedHangarExitDoors: 2,
} as const;

export interface SecurityEventLogEntry {
  readonly id: string;
  readonly timestampMs: number;
  readonly actorName: string;
  readonly category: 'REACTOR' | 'DOOR' | 'CAMERA' | 'TURRET' | 'ALARM';
  readonly targetId: string;
  readonly summary: string;
}

export function isValidSecurityCameraId(
  value: unknown
): value is SecurityCameraId {
  return STATION_SECURITY_CAMERAS.some((c) => c.id === value);
}

export function isValidSecurityTurretId(
  value: unknown
): value is SecurityTurretId {
  return STATION_INTERIOR_TURRETS.some((t) => t.id === value);
}

export function isValidSecurityAlarmLevel(
  value: unknown
): value is SecurityAlarmLevel {
  return value === 'NORMAL' || value === 'ADVISORY' || value === 'RED_ALERT';
}

// ============================================================================
// ETAPA 4.3 — ENFERMERÍA (4 CÁPSULAS MÉDICAS, CURACIÓN, BOTIQUINES, PROTOCOLO)
// ============================================================================

export type MedicalPodId = 'MED-1' | 'MED-2' | 'MED-3' | 'MED-4';
export type MedicalPodStatus = 'AVAILABLE' | 'OCCUPIED' | 'OUT_OF_SERVICE';

export interface MedicalPodSpec {
  readonly id: MedicalPodId;
  readonly code: string;
  readonly name: string;
  readonly sectorLabel: string;
  readonly x: number;
  readonly y: number;
  readonly radiusPx: number;
  readonly requiresReactorSupportLevel2: boolean;
}

/**
 * Las 4 cápsulas médicas ubicadas dentro de la sala INFIRMARY (X: 3660..4180, Y: 2740..3180).
 */
export const STATION_MEDICAL_PODS: readonly MedicalPodSpec[] = [
  {
    id: 'MED-1',
    code: 'MED-01',
    name: 'Cápsula de Regeneración Alfa',
    sectorLabel: 'Ala Clínica Noroeste',
    x: 3770,
    y: 2835,
    radiusPx: 28,
    requiresReactorSupportLevel2: false,
  },
  {
    id: 'MED-2',
    code: 'MED-02',
    name: 'Cápsula de Regeneración Beta',
    sectorLabel: 'Ala Clínica Noreste',
    x: 4070,
    y: 2835,
    radiusPx: 28,
    requiresReactorSupportLevel2: false,
  },
  {
    id: 'MED-3',
    code: 'MED-03',
    name: 'Cápsula de Regeneración Gamma',
    sectorLabel: 'Ala Clínica Suroeste',
    x: 3770,
    y: 3085,
    radiusPx: 28,
    requiresReactorSupportLevel2: false,
  },
  {
    id: 'MED-4',
    code: 'MED-04',
    name: 'Cápsula de Regeneración Delta',
    sectorLabel: 'Ala Clínica Sureste (Soporte Nv. ≥ 2)',
    x: 4070,
    y: 3085,
    radiusPx: 28,
    requiresReactorSupportLevel2: true,
  },
];

export const STATION_INFIRMARY_CONFIG = {
  /** Curación pasiva ambiental mientras el piloto permanece dentro de INFIRMARY (HP/s). */
  roomPassiveHealHpPerSec: 4,
  /** Curación activa base dentro de una cápsula médica ocupada (HP/s). */
  podActiveHealHpPerSec: 18,
  /** Bonificación adicional de curación en cápsula cuando el circuito SUPPORT del Reactor está en Nv. 3 o 4 (HP/s). */
  podSupportBoostHealHpPerSec: 6,
  /** Máximo de botiquines portátiles que un piloto puede almacenar en su inventario personal. */
  maxPersonalMedkits: 3,
  /** Salud restaurada al consumir un botiquín portátil. */
  medkitHealAmountHp: 45,
  /** Coste de compra de un botiquín portátil con la economía existente. */
  medkitPurchaseCost: {
    parts: 6,
    modules: 1,
  },
  /** Coste del suministro clínico inmediato (restaura el 100% de la salud del piloto en la terminal). */
  clinicalSupplyFullHealCost: {
    parts: 10,
    modules: 2,
  },
} as const;

export type MedicalEmergencyProtocolId =
  | 'STANDARD_TRIAGE'
  | 'CRYO_STASIS_LINK'
  | 'RAPID_CLONE_BUFFER';

export interface MedicalEmergencyProtocolSpec {
  readonly id: MedicalEmergencyProtocolId;
  readonly code: string;
  readonly name: string;
  readonly subtitle: string;
  readonly description: string;
  readonly operationalStatus: 'PREPARED_INFRASTRUCTURE';
  readonly accentColorHex: string;
}

/**
 * Protocolos de recuperación médica de emergencia preparados para futuras situaciones
 * de derrota del piloto a pie, sin alterar el sistema actual de respawn de naves.
 */
export const MEDICAL_EMERGENCY_PROTOCOLS: readonly MedicalEmergencyProtocolSpec[] = [
  {
    id: 'STANDARD_TRIAGE',
    code: 'EMG-01',
    name: 'Triaje Orbital Estándar',
    subtitle: 'Extracción automática a Enfermería',
    description:
      'Protocolo base preparado para trasladar al piloto abatido hacia una cápsula libre de Enfermería en futuras fases de combate interior. No modifica el respawn actual de naves.',
    operationalStatus: 'PREPARED_INFRASTRUCTURE',
    accentColorHex: '#34d399',
  },
  {
    id: 'CRYO_STASIS_LINK',
    code: 'EMG-02',
    name: 'Enlace de Crio-Estasis',
    subtitle: 'Preservación térmica prioritaria',
    description:
      'Configuración preparada para estabilizar constantes vitales del piloto antes de la reanimación clínica cuando se habiliten incursiones hostiles dentro de Aegis-Hex.',
    operationalStatus: 'PREPARED_INFRASTRUCTURE',
    accentColorHex: '#38bdf8',
  },
  {
    id: 'RAPID_CLONE_BUFFER',
    code: 'EMG-03',
    name: 'Búfer Biométrico Rápido',
    subtitle: 'Sincronización con Bahía Asignada',
    description:
      'Vincula la telemetría biométrica del piloto entre la Enfermería y su bahía asignada (B-1..B-8) como infraestructura preparada para futuras etapas.',
    operationalStatus: 'PREPARED_INFRASTRUCTURE',
    accentColorHex: '#a78bfa',
  },
];

export function isValidMedicalPodId(value: unknown): value is MedicalPodId {
  return STATION_MEDICAL_PODS.some((pod) => pod.id === value);
}

export function isValidMedicalEmergencyProtocolId(
  value: unknown
): value is MedicalEmergencyProtocolId {
  return MEDICAL_EMERGENCY_PROTOCOLS.some((p) => p.id === value);
}

export function isPointInsideInfirmaryRoom(x: number, y: number): boolean {
  const room = STATION_ROOM_BY_ID.INFIRMARY;
  return (
    x >= room.bounds.minX &&
    x <= room.bounds.maxX &&
    y >= room.bounds.minY &&
    y <= room.bounds.maxY
  );
}

// ============================================================================
// ETAPA 4.3 — ARSENAL (EQUIPAMIENTO PERSONAL, MUNICIÓN PREPARADA Y SIMULADOR)
// ============================================================================

export type PilotEquipmentCategory = 'WEAPON' | 'MELEE' | 'SHIELD' | 'UTILITY';

export type PilotWeaponId =
  | 'PULSE_CARBINE'
  | 'ION_SCATTERGUN'
  | 'PRECISION_RAIL_PISTOL';

export type PilotMeleeId =
  | 'ENERGY_SWORD'
  | 'DUAL_ION_BLADES'
  | 'PLASMA_SPEAR'
  | 'IMPACT_HAMMER'
  | 'ELECTROMAGNETIC_GAUNTLETS';

export type PilotShieldId =
  | 'AEGIS_KINETIC_VEST'
  | 'HARMONIC_DEFLECTOR'
  | 'REACTIVE_BULWARK_SUIT';

export type PilotUtilityId =
  | 'TACTICAL_SCANNER'
  | 'MAG_GRAPPLE_HARNESS'
  | 'PORTABLE_BARRIER_NODE';

export type PilotEquipmentItemId =
  | PilotWeaponId
  | PilotMeleeId
  | PilotShieldId
  | PilotUtilityId;

export interface PilotEquipmentItemSpec {
  readonly id: PilotEquipmentItemId;
  readonly category: PilotEquipmentCategory;
  readonly code: string;
  readonly name: string;
  readonly subtitle: string;
  readonly description: string;
  readonly unlockedByDefault: boolean;
  readonly unlockCost: {
    readonly parts: number;
    readonly modules: number;
  };
  /** Parámetros de combate y simulador holográfico. */
  readonly holoSimStats: {
    readonly theoreticalDamage: number;
    readonly cadenceShotsPerSec: number;
    readonly accuracyPct: number;
    readonly shieldRatingPts: number;
    readonly utilityMetricLabel: string;
  };
  readonly operationalBadge: 'CONFIG_READY_SIM_ACTIVE';
  readonly accentColorHex: string;
}

export const PILOT_WEAPONS_CATALOG: readonly PilotEquipmentItemSpec[] = [
  {
    id: 'PULSE_CARBINE',
    category: 'WEAPON',
    code: 'WPN-01',
    name: 'Carabina de Pulso Aegis Mk-I',
    subtitle: 'Cadencia equilibrada · Equipo estándar',
    description:
      'Rifle compacto reglamentario para tripulación orbital. Cadencia rápida (5.5 disp/s), cargador de 24 pulsos y precisión versátil.',
    unlockedByDefault: true,
    unlockCost: { parts: 0, modules: 0 },
    holoSimStats: {
      theoreticalDamage: 18,
      cadenceShotsPerSec: 5.5,
      accuracyPct: 88,
      shieldRatingPts: 0,
      utilityMetricLabel: 'Alcance Óptimo: 520 px · Cargador: 24',
    },
    operationalBadge: 'CONFIG_READY_SIM_ACTIVE',
    accentColorHex: '#38bdf8',
  },
  {
    id: 'ION_SCATTERGUN',
    category: 'WEAPON',
    code: 'WPN-02',
    name: 'Dispersor Iónico de Asalto',
    subtitle: 'Cono corto · 5 proyectiles por disparo',
    description:
      'Arma personal de corto alcance diseñada para contención de pasillos estrechos. Dispara 5 haces iónicos por descarga (55 daño total a quemarropa).',
    unlockedByDefault: false,
    unlockCost: { parts: 14, modules: 2 },
    holoSimStats: {
      theoreticalDamage: 55,
      cadenceShotsPerSec: 1.5,
      accuracyPct: 72,
      shieldRatingPts: 0,
      utilityMetricLabel: 'Dispersión Multi-Haz: 5 vectores · Cargador: 8',
    },
    operationalBadge: 'CONFIG_READY_SIM_ACTIVE',
    accentColorHex: '#22d3ee',
  },
  {
    id: 'PRECISION_RAIL_PISTOL',
    category: 'WEAPON',
    code: 'WPN-03',
    name: 'Pistola Gauss de Precisión',
    subtitle: 'Pulso magnético focalizado de alto impacto',
    description:
      'Arma lateral de alta velocidad de salida para blancos puntuales a larga distancia. Alto daño por impacto y mínima dispersión.',
    unlockedByDefault: false,
    unlockCost: { parts: 18, modules: 3 },
    holoSimStats: {
      theoreticalDamage: 42,
      cadenceShotsPerSec: 1.9,
      accuracyPct: 97,
      shieldRatingPts: 0,
      utilityMetricLabel: 'Alcance: 680 px · Cargador: 10',
    },
    operationalBadge: 'CONFIG_READY_SIM_ACTIVE',
    accentColorHex: '#a78bfa',
  },
];

export const PILOT_MELEE_EQUIPMENT_CATALOG: readonly PilotEquipmentItemSpec[] = [
  {
    id: 'ENERGY_SWORD',
    category: 'MELEE',
    code: 'MEL-01',
    name: 'Espada de Energía Aegis',
    subtitle: 'Hoja equilibrada · Guardia y parada',
    description:
      'Arma cuerpo a cuerpo equilibrada con velocidad media, daño constante (26 ligero / 46 pesado) y excelente eficiencia de bloqueo y parada.',
    unlockedByDefault: true,
    unlockCost: { parts: 0, modules: 0 },
    holoSimStats: {
      theoreticalDamage: 26,
      cadenceShotsPerSec: 3.5,
      accuracyPct: 100,
      shieldRatingPts: 18,
      utilityMetricLabel: 'Alcance: 74 px · Pesado: 46 dmg',
    },
    operationalBadge: 'CONFIG_READY_SIM_ACTIVE',
    accentColorHex: '#22d3ee',
  },
  {
    id: 'DUAL_ION_BLADES',
    category: 'MELEE',
    code: 'MEL-02',
    name: 'Hojas Dobles Iónicas',
    subtitle: 'Ataques rápidos · Combos encadenados',
    description:
      'Cuchillas gemelas de altísima cadencia para ataques rápidos y combos encadenados de bajo coste energético (20 ligero / 36 pesado).',
    unlockedByDefault: false,
    unlockCost: { parts: 20, modules: 1 },
    holoSimStats: {
      theoreticalDamage: 20,
      cadenceShotsPerSec: 5.1,
      accuracyPct: 100,
      shieldRatingPts: 8,
      utilityMetricLabel: 'Alcance: 62 px · Ráfaga rápida',
    },
    operationalBadge: 'CONFIG_READY_SIM_ACTIVE',
    accentColorHex: '#a855f7',
  },
  {
    id: 'PLASMA_SPEAR',
    category: 'MELEE',
    code: 'MEL-03',
    name: 'Lanza de Plasma Direccional',
    subtitle: 'Largo alcance · Estocada frontal',
    description:
      'Mayor alcance longitudinal (108 px) para mantener distancia táctica mediante ataques frontales precisos (30 ligero / 54 pesado).',
    unlockedByDefault: false,
    unlockCost: { parts: 26, modules: 1 },
    holoSimStats: {
      theoreticalDamage: 30,
      cadenceShotsPerSec: 2.9,
      accuracyPct: 100,
      shieldRatingPts: 12,
      utilityMetricLabel: 'Alcance: 108 px · Pesado: 54 dmg',
    },
    operationalBadge: 'CONFIG_READY_SIM_ACTIVE',
    accentColorHex: '#10b981',
  },
  {
    id: 'IMPACT_HAMMER',
    category: 'MELEE',
    code: 'MEL-04',
    name: 'Martillo de Impacto Gravitacional',
    subtitle: 'Alto daño · Empuje e interrupción masiva',
    description:
      'Ataques lentos pero devastadores con gran daño (40 ligero / 72 pesado), alto poder de interrupción y fuerte empuje cinético.',
    unlockedByDefault: false,
    unlockCost: { parts: 32, modules: 2 },
    holoSimStats: {
      theoreticalDamage: 40,
      cadenceShotsPerSec: 2.0,
      accuracyPct: 100,
      shieldRatingPts: 24,
      utilityMetricLabel: 'Alcance: 78 px · Pesado: 72 dmg',
    },
    operationalBadge: 'CONFIG_READY_SIM_ACTIVE',
    accentColorHex: '#f59e0b',
  },
  {
    id: 'ELECTROMAGNETIC_GAUNTLETS',
    category: 'MELEE',
    code: 'MEL-05',
    name: 'Guanteletes Electromagnéticos',
    subtitle: 'Combate cercano · Pulso de choque EMP',
    description:
      'Especializados en combate cercano con pulsos electromagnéticos de alta capacidad de aturdimiento e interrupción (24 ligero / 44 pesado).',
    unlockedByDefault: false,
    unlockCost: { parts: 24, modules: 1 },
    holoSimStats: {
      theoreticalDamage: 24,
      cadenceShotsPerSec: 4.3,
      accuracyPct: 100,
      shieldRatingPts: 16,
      utilityMetricLabel: 'Alcance: 58 px · Pulso EMP',
    },
    operationalBadge: 'CONFIG_READY_SIM_ACTIVE',
    accentColorHex: '#38bdf8',
  },
];

export const PILOT_SHIELDS_CATALOG: readonly PilotEquipmentItemSpec[] = [
  {
    id: 'AEGIS_KINETIC_VEST',
    category: 'SHIELD',
    code: 'SHD-01',
    name: 'Chaleco Cinético Estándar',
    subtitle: 'Protección EVA base homologada',
    description:
      'Revestimiento ligero de dotación inicial para tránsito interior. Otorga absorción cinética base y bonificación a bloqueo frontal.',
    unlockedByDefault: true,
    unlockCost: { parts: 0, modules: 0 },
    holoSimStats: {
      theoreticalDamage: 0,
      cadenceShotsPerSec: 0,
      accuracyPct: 100,
      shieldRatingPts: 50,
      utilityMetricLabel: 'Absorción Base: 50 pts · Bloqueo +10%',
    },
    operationalBadge: 'CONFIG_READY_SIM_ACTIVE',
    accentColorHex: '#34d399',
  },
  {
    id: 'HARMONIC_DEFLECTOR',
    category: 'SHIELD',
    code: 'SHD-02',
    name: 'Deflector Armónico Personal',
    subtitle: 'Matriz de parada y recarga rápida',
    description:
      'Emisor de campo personal orientado a recuperación ágil de energía y ventana ampliada de parada (Parry).',
    unlockedByDefault: false,
    unlockCost: { parts: 12, modules: 2 },
    holoSimStats: {
      theoreticalDamage: 0,
      cadenceShotsPerSec: 0,
      accuracyPct: 100,
      shieldRatingPts: 75,
      utilityMetricLabel: 'Recarga Energía: +15% · Parada +30 ms',
    },
    operationalBadge: 'CONFIG_READY_SIM_ACTIVE',
    accentColorHex: '#38bdf8',
  },
  {
    id: 'REACTIVE_BULWARK_SUIT',
    category: 'SHIELD',
    code: 'SHD-03',
    name: 'Exotraje Baluarte Reactivo',
    subtitle: 'Blindaje pesado de contención frontal',
    description:
      'Configuración de alta densidad estructural para el perfil personal del piloto. Incrementa la reducción de daño al bloquear frontalmente.',
    unlockedByDefault: false,
    unlockCost: { parts: 16, modules: 3 },
    holoSimStats: {
      theoreticalDamage: 0,
      cadenceShotsPerSec: 0,
      accuracyPct: 100,
      shieldRatingPts: 110,
      utilityMetricLabel: 'Integridad: 110 pts · Bloqueo +22%',
    },
    operationalBadge: 'CONFIG_READY_SIM_ACTIVE',
    accentColorHex: '#f59e0b',
  },
];

export const PILOT_UTILITIES_CATALOG: readonly PilotEquipmentItemSpec[] = [
  {
    id: 'TACTICAL_SCANNER',
    category: 'UTILITY',
    code: 'UTL-01',
    name: 'Escáner Táctico de Proximidad',
    subtitle: 'Telemetría interior estándar',
    description:
      'Módulo auxiliar de muñeca para lectura de compuertas y balizas de sala. Equipado por defecto en el perfil personal del piloto.',
    unlockedByDefault: true,
    unlockCost: { parts: 0, modules: 0 },
    holoSimStats: {
      theoreticalDamage: 0,
      cadenceShotsPerSec: 0,
      accuracyPct: 100,
      shieldRatingPts: 0,
      utilityMetricLabel: 'Barrido Sensorial: 320 px',
    },
    operationalBadge: 'CONFIG_READY_SIM_ACTIVE',
    accentColorHex: '#22d3ee',
  },
  {
    id: 'MAG_GRAPPLE_HARNESS',
    category: 'UTILITY',
    code: 'UTL-02',
    name: 'Arnés Magnético de Tracción',
    subtitle: 'Impulso táctico en esquiva EVA',
    description:
      'Utilidad personal preparada para estabilización rápida en maniobras interiores. Reduce ligeramente el coste energético de esquiva.',
    unlockedByDefault: false,
    unlockCost: { parts: 10, modules: 1 },
    holoSimStats: {
      theoreticalDamage: 0,
      cadenceShotsPerSec: 0,
      accuracyPct: 100,
      shieldRatingPts: 0,
      utilityMetricLabel: 'Tracción Táctica: +25%',
    },
    operationalBadge: 'CONFIG_READY_SIM_ACTIVE',
    accentColorHex: '#34d399',
  },
  {
    id: 'PORTABLE_BARRIER_NODE',
    category: 'UTILITY',
    code: 'UTL-03',
    name: 'Nodo de Barrera Portátil',
    subtitle: 'Cobertura desplegable de pasillo',
    description:
      'Proyector táctico preparado para operaciones defensivas dentro de Aegis-Hex. Refuerza la estabilidad durante bloqueo.',
    unlockedByDefault: false,
    unlockCost: { parts: 15, modules: 2 },
    holoSimStats: {
      theoreticalDamage: 0,
      cadenceShotsPerSec: 0,
      accuracyPct: 100,
      shieldRatingPts: 40,
      utilityMetricLabel: 'Cobertura Táctica: 120 px',
    },
    operationalBadge: 'CONFIG_READY_SIM_ACTIVE',
    accentColorHex: '#f43f5e',
  },
];

export const PILOT_EQUIPMENT_CATALOG: readonly PilotEquipmentItemSpec[] = [
  ...PILOT_WEAPONS_CATALOG,
  ...PILOT_MELEE_EQUIPMENT_CATALOG,
  ...PILOT_SHIELDS_CATALOG,
  ...PILOT_UTILITIES_CATALOG,
];

export const DEFAULT_UNLOCKED_PILOT_EQUIPMENT_IDS: readonly PilotEquipmentItemId[] =
  PILOT_EQUIPMENT_CATALOG.filter((item) => item.unlockedByDefault).map(
    (item) => item.id
  );

export type PilotAmmoTypeId =
  | 'STANDARD_CELL'
  | 'ION_CHARGE'
  | 'HIGH_DENSITY_SLUG';

export interface PilotAmmoTypeSpec {
  readonly id: PilotAmmoTypeId;
  readonly code: string;
  readonly name: string;
  readonly defaultReserveCount: number;
  readonly maxReserveCount: number;
  readonly description: string;
  readonly holoVelocityFactor: number;
  readonly accentColorHex: string;
}

/**
 * Configuración de munición personal para armas de fuego de pilotos.
 */
export const PILOT_AMMO_TYPES_CATALOG: readonly PilotAmmoTypeSpec[] = [
  {
    id: 'STANDARD_CELL',
    code: 'AMO-01',
    name: 'Célula Energética Estándar',
    defaultReserveCount: 120,
    maxReserveCount: 180,
    description:
      'Célula de energía estándar para armamento personal. Daño base equilibrado (x1.0) y alta capacidad de reserva.',
    holoVelocityFactor: 1.0,
    accentColorHex: '#38bdf8',
  },
  {
    id: 'ION_CHARGE',
    code: 'AMO-02',
    name: 'Carga Iónica Condensada',
    defaultReserveCount: 90,
    maxReserveCount: 150,
    description:
      'Munición sobrecargada que incrementa el daño (+15%) y la velocidad del proyectil (+8%), con empuje adicional.',
    holoVelocityFactor: 1.15,
    accentColorHex: '#22d3ee',
  },
  {
    id: 'HIGH_DENSITY_SLUG',
    code: 'AMO-03',
    name: 'Núcleo Magnético de Alta Densidad',
    defaultReserveCount: 60,
    maxReserveCount: 120,
    description:
      'Núcleo denso de alto impacto (+25% daño) y menor dispersión, ideal para disparos precisos y alto poder de parada.',
    holoVelocityFactor: 1.3,
    accentColorHex: '#a78bfa',
  },
];

export type PilotLoadoutProfileSlotId = 'ALPHA' | 'BETA' | 'GAMMA';

export interface PilotSavedLoadoutProfile {
  readonly slotId: PilotLoadoutProfileSlotId;
  readonly label: string;
  readonly weaponId: PilotWeaponId;
  readonly meleeId?: PilotMeleeId;
  readonly shieldId: PilotShieldId;
  readonly utilityId: PilotUtilityId;
  readonly ammoType: PilotAmmoTypeId;
  readonly ammoReserve: number;
}

export const PILOT_LOADOUT_PROFILE_SLOTS: readonly {
  readonly id: PilotLoadoutProfileSlotId;
  readonly name: string;
}[] = [
  { id: 'ALPHA', name: 'Perfil Alfa (Estándar)' },
  { id: 'BETA', name: 'Perfil Beta (Asalto)' },
  { id: 'GAMMA', name: 'Perfil Gamma (Defensa)' },
];

export interface ArsenalHoloTargetSpec {
  readonly id: 'HOLO-DRONE-1' | 'HOLO-DRONE-2' | 'HOLO-DRONE-3';
  readonly name: string;
  readonly distanceLabel: string;
  readonly virtualHp: number;
  readonly maxHp: number;
  readonly worldX: number;
  readonly worldY: number;
}

export const ARSENAL_HOLO_TARGETS: readonly ArsenalHoloTargetSpec[] = [
  {
    id: 'HOLO-DRONE-1',
    name: 'Dron Holográfico Corto Alcance',
    distanceLabel: '80 px · Blanco Táctico α [PRUEBA]',
    virtualHp: 180,
    maxHp: 180,
    worldX: 2335,
    worldY: 3440,
  },
  {
    id: 'HOLO-DRONE-2',
    name: 'Dron Holográfico Medio Alcance',
    distanceLabel: '160 px · Blanco Blindado β [PRUEBA]',
    virtualHp: 260,
    maxHp: 260,
    worldX: 2480,
    worldY: 3425,
  },
  {
    id: 'HOLO-DRONE-3',
    name: 'Dron Holográfico Blindaje Simulado',
    distanceLabel: '240 px · Blanco Reactivo γ [PRUEBA]',
    virtualHp: 200,
    maxHp: 200,
    worldX: 2625,
    worldY: 3440,
  },
];

export function findPilotEquipmentById(
  itemId: string | undefined | null
): PilotEquipmentItemSpec | undefined {
  if (!itemId) return undefined;
  return PILOT_EQUIPMENT_CATALOG.find((item) => item.id === itemId);
}

export const getPilotEquipmentItemById = findPilotEquipmentById;

export function isValidPilotEquipmentItemId(
  value: unknown
): value is PilotEquipmentItemId {
  return PILOT_EQUIPMENT_CATALOG.some((item) => item.id === value);
}

export function isValidPilotWeaponId(value: unknown): value is PilotWeaponId {
  return PILOT_WEAPONS_CATALOG.some((item) => item.id === value);
}

export function isValidPilotMeleeId(value: unknown): value is PilotMeleeId {
  return PILOT_MELEE_EQUIPMENT_CATALOG.some((item) => item.id === value);
}

export function isValidPilotShieldId(value: unknown): value is PilotShieldId {
  return PILOT_SHIELDS_CATALOG.some((item) => item.id === value);
}

export function isValidPilotUtilityId(value: unknown): value is PilotUtilityId {
  return PILOT_UTILITIES_CATALOG.some((item) => item.id === value);
}

export function isValidPilotAmmoTypeId(value: unknown): value is PilotAmmoTypeId {
  return PILOT_AMMO_TYPES_CATALOG.some((item) => item.id === value);
}

export function findPilotAmmoTypeById(
  ammoId: string | undefined | null
): PilotAmmoTypeSpec | undefined {
  if (!ammoId) return undefined;
  return PILOT_AMMO_TYPES_CATALOG.find((item) => item.id === ammoId);
}

export function isValidPilotLoadoutProfileSlotId(
  value: unknown
): value is PilotLoadoutProfileSlotId {
  return value === 'ALPHA' || value === 'BETA' || value === 'GAMMA';
}

export * from './StationStage44Config';
export * from './PilotCombatConfig';





