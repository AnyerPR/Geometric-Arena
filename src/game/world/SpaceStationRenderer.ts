import Phaser from 'phaser';
import {
  ARSENAL_HOLO_TARGETS,
  HANGAR_BAYS,
  HANGAR_CENTRAL_LAUNCH_LANE_RECT,
  HANGAR_SHIP_BOLLARD_Y,
  HANGAR_UPPER_WALKWAY_RECT,
  STATION_CORRIDORS,
  STATION_EXPANSION_PORTS,
  STATION_HULL_RECT,
  STATION_INTERIOR_DOORS,
  STATION_INTERIOR_SOLID_BLOCKS,
  STATION_INTERIOR_TURRETS,
  STATION_MEDICAL_PODS,
  STATION_ROOMS,
  STATION_SECURITY_CAMERAS,
  STATION_SOUTH_MAGNETIC_SHIELD,
  STATION_TERMINAL_LIST,
  STATION_WALLS,
  StationDoorKind,
  StationRoomId,
  StationSpaceId,
  StationTerminalId,
  type TrainingTargetRuntimeSnapshot,
} from '../../../shared/config/SpaceStationConfig';
import { type GroundBarrierRuntimeSnapshot } from '../../../shared/config/GroundEnemyConfig';
import {
  type InvasionBreachSnapshot,
  type InvasionDamagedSystemSnapshot,
  type InvasionPhase,
  type InvasionSabotageDeviceSnapshot,
} from '../../../shared/config/StationInvasionConfig';
import {
  CAMPAIGN_HANGAR_DOOR_IDS,
  type CampaignAccessPointSnapshot,
  type CampaignDropshipSnapshot,
} from '../../../shared/config/StationCampaignConfig';

export interface StationBayVisualStatus {
  readonly bayIndex: number;
  readonly occupiedByPlayerId?: string;
  readonly ownerName?: string;
  readonly ownerColorHex?: string;
  readonly isLocalBay: boolean;
  readonly isShipDocked: boolean;
  readonly isRepairing: boolean;
  readonly repairRatio: number;
}

export interface StationRenderUpdateState {
  readonly timeMs: number;
  readonly deltaMs: number;
  readonly openDoorIds: ReadonlySet<string>;
  readonly lockedDoorIds?: ReadonlySet<string>;
  readonly forcedOpenDoorIds?: ReadonlySet<string>;
  readonly activeCameraIds?: ReadonlySet<string>;
  readonly turretStatesById?: Readonly<Record<string, string>>;
  readonly medicalPodsById?: Readonly<
    Record<string, { id: string; status: string; occupantSessionId: string | null }>
  >;
  readonly reactorStatus?: string;
  readonly reactorTemperatureC?: number;
  readonly securityAlarmLevel?: string;
  readonly bayStatuses: readonly StationBayVisualStatus[];
  readonly localControlMode?: 'SHIP' | 'PILOT';
  readonly localCanToggleEmbark?: boolean;
  readonly localSpaceId?: StationSpaceId;
  readonly nearbyTerminalId?: StationTerminalId | null;
  readonly activeTerminalId?: StationTerminalId | null;
  readonly trainingTargets?: readonly TrainingTargetRuntimeSnapshot[];
  readonly groundBarriers?: readonly GroundBarrierRuntimeSnapshot[];
  readonly invasionPhase?: InvasionPhase;
  readonly breaches?: readonly InvasionBreachSnapshot[];
  readonly sabotageDevices?: readonly InvasionSabotageDeviceSnapshot[];
  readonly damagedSystems?: readonly InvasionDamagedSystemSnapshot[];
  readonly lightingBlackoutActive?: boolean;
  readonly campaignAccessPoints?: readonly CampaignAccessPointSnapshot[];
  readonly campaignDropships?: readonly CampaignDropshipSnapshot[];
  readonly campaignHangarUnlocked?: boolean;
}

export interface MinimapRectPercent {
  readonly leftPct: number;
  readonly topPct: number;
  readonly widthPct: number;
  readonly heightPct: number;
}

export interface StationMinimapRoomPercent extends MinimapRectPercent {
  readonly id: StationRoomId;
  readonly shortLabel: string;
  readonly accentColorHex: string;
}

export interface StationMinimapProjection {
  readonly hull: MinimapRectPercent;
  readonly rooms: readonly StationMinimapRoomPercent[];
  readonly shield: MinimapRectPercent;
}

function numberColorToCssHex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

function cssHexToNumberColor(hex: string | undefined, fallback: number): number {
  if (!hex) return fallback;
  const cleaned = hex.replace('#', '');
  const parsed = Number.parseInt(cleaned, 16);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Proyecta la geometría real de Aegis-Hex (`STATION_HULL_RECT`, las 9 instalaciones
 * y el Escudo Magnético Sur) a porcentajes `[0..100]` del minimapa del mundo actual.
 */
export function computeStationMinimapRectPercents(
  worldWidth: number,
  worldHeight: number
): StationMinimapProjection {
  const safeW = Math.max(1, worldWidth);
  const safeH = Math.max(1, worldHeight);

  const projectRect = (minX: number, maxX: number, minY: number, maxY: number): MinimapRectPercent => ({
    leftPct: (minX / safeW) * 100,
    topPct: (minY / safeH) * 100,
    widthPct: ((maxX - minX) / safeW) * 100,
    heightPct: ((maxY - minY) / safeH) * 100,
  });

  const hull = projectRect(
    STATION_HULL_RECT.minX,
    STATION_HULL_RECT.maxX,
    STATION_HULL_RECT.minY,
    STATION_HULL_RECT.maxY
  );

  const rooms: StationMinimapRoomPercent[] = STATION_ROOMS.map((room) => ({
    id: room.id,
    shortLabel: room.shortLabel,
    accentColorHex: numberColorToCssHex(room.accentColor),
    ...projectRect(
      room.bounds.minX,
      room.bounds.maxX,
      room.bounds.minY,
      room.bounds.maxY
    ),
  }));

  const shield = projectRect(
    STATION_SOUTH_MAGNETIC_SHIELD.leafRect.minX,
    STATION_SOUTH_MAGNETIC_SHIELD.leafRect.maxX,
    STATION_SOUTH_MAGNETIC_SHIELD.leafRect.minY,
    STATION_SOUTH_MAGNETIC_SHIELD.leafRect.maxY
  );

  return { hull, rooms, shield };
}

/**
 * Traduce cualquier `StationSpaceId` a un nombre legible para el HUD.
 */
export function getStationSpaceDisplayName(spaceId: StationSpaceId): string {
  if (spaceId === 'EXTERIOR') {
    return 'Espacio Exterior';
  }
  const room = STATION_ROOMS.find((r) => r.id === spaceId);
  if (room) {
    return room.name;
  }
  const corridor = STATION_CORRIDORS.find((c) => c.id === spaceId);
  if (corridor) {
    return corridor.name;
  }
  return 'Estación Aegis-Hex';
}

export interface StationFacilityIconSpec {
  readonly roomId: StationRoomId;
  readonly symbol: string;
  readonly shortLabel: string;
  readonly accentHex: string;
}

export const STATION_FACILITY_ICON_SPECS: Readonly<
  Record<StationRoomId, StationFacilityIconSpec>
> = {
  ARSENAL: {
    roomId: 'ARSENAL',
    symbol: '⚔',
    shortLabel: 'Arsenal',
    accentHex: '#f59e0b',
  },
  WORKSHOP: {
    roomId: 'WORKSHOP',
    symbol: '⚙',
    shortLabel: 'Taller',
    accentHex: '#38bdf8',
  },
  HANGAR_MAIN: {
    roomId: 'HANGAR_MAIN',
    symbol: '▲',
    shortLabel: 'Hangar',
    accentHex: '#22d3ee',
  },
  INFIRMARY: {
    roomId: 'INFIRMARY',
    symbol: '✚',
    shortLabel: 'Enfermería',
    accentHex: '#34d399',
  },
  REACTOR: {
    roomId: 'REACTOR',
    symbol: '⚡',
    shortLabel: 'Reactor',
    accentHex: '#fb923c',
  },
  COMMUNICATIONS: {
    roomId: 'COMMUNICATIONS',
    symbol: '◎',
    shortLabel: 'Comunicaciones',
    accentHex: '#a78bfa',
  },
  OPERATIONS_CENTER: {
    roomId: 'OPERATIONS_CENTER',
    symbol: '✦',
    shortLabel: 'Operaciones',
    accentHex: '#fde047',
  },
  SECURITY: {
    roomId: 'SECURITY',
    symbol: '⛨',
    shortLabel: 'Seguridad',
    accentHex: '#f43f5e',
  },
  LABORATORY: {
    roomId: 'LABORATORY',
    symbol: '⬡',
    shortLabel: 'Laboratorio',
    accentHex: '#2dd4bf',
  },
};

function getDoorAccentColor(kind: StationDoorKind): number {
  switch (kind) {
    case 'AIRLOCK_RESTRICTED':
      return 0xf97316;
    case 'QUARANTINE':
      return 0x34d399;
    case 'HANGAR_GATE':
      return 0xf59e0b;
    case 'MAGNETIC_SHIELD':
      return 0x38bdf8;
    case 'STANDARD':
    default:
      return 0x22d3ee;
  }
}

/**
 * Renderizador geométrico de la Estación Orbital «Aegis-Hex» (2400 × 2200 px)
 * dentro del mundo online de 6400 × 6400 px.
 *
 * Consume exclusivamente la configuración compartida de `SpaceStationConfig.ts`
 * para garantizar coincidencia exacta entre colisiones, puertas y visualización.
 */
export class SpaceStationRenderer {
  private readonly scene: Phaser.Scene;
  private readonly staticFloorGraphics: Phaser.GameObjects.Graphics;
  private readonly dynamicBayGraphics: Phaser.GameObjects.Graphics;
  private readonly staticWallGraphics: Phaser.GameObjects.Graphics;
  private readonly dynamicDoorShieldGraphics: Phaser.GameObjects.Graphics;
  private readonly invasionOverlayGraphics: Phaser.GameObjects.Graphics;
  private readonly blackoutOverlayGraphics: Phaser.GameObjects.Graphics;
  private readonly labels: Phaser.GameObjects.Text[] = [];
  private readonly bayOwnerLabels = new Map<number, Phaser.GameObjects.Text>();
  private readonly bayOwnerLabelCache = new Map<
    number,
    { text: string; color: string; visible: boolean }
  >();
  private readonly statusByBayBuf = new Map<number, StationBayVisualStatus>();
  private readonly trainingTargetMapBuf = new Map<
    string,
    TrainingTargetRuntimeSnapshot
  >();
  private readonly quadPts: Phaser.Math.Vector2[] = [
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
  ];
  private readonly triPts: Phaser.Math.Vector2[] = [
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
  ];
  private readonly doorOpenProgress = new Map<string, number>();
  private invasionOverlayHasContent = false;
  private blackoutRenderedActive = false;
  private destroyed = false;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;

    // Capas de profundidad ordenadas sobre el fondo base del mapa (0) y bajo muros (4), piloto (11) y enemigos terrestres (18.5)
    this.staticFloorGraphics = scene.add.graphics().setDepth(1);
    this.dynamicBayGraphics = scene.add.graphics().setDepth(2);
    this.staticWallGraphics = scene.add.graphics().setDepth(4);
    this.dynamicDoorShieldGraphics = scene.add.graphics().setDepth(6);
    this.invasionOverlayGraphics = scene.add.graphics().setDepth(7);
    this.blackoutOverlayGraphics = scene.add.graphics().setDepth(34);

    for (const door of STATION_INTERIOR_DOORS) {
      this.doorOpenProgress.set(door.id, 0);
    }

    this.drawStaticFloorAndMarkings();
    this.drawStaticWalls();
    this.createStaticLabels();
  }

  private drawStaticFloorAndMarkings(): void {
    const g = this.staticFloorGraphics;
    g.clear();

    const hullX = STATION_HULL_RECT.minX;
    const hullY = STATION_HULL_RECT.minY;
    const hullW = STATION_HULL_RECT.maxX - STATION_HULL_RECT.minX;
    const hullH = STATION_HULL_RECT.maxY - STATION_HULL_RECT.minY;

    // 1. Halo exterior estructural alrededor del casco (visualización clara del límite físico)
    g.fillStyle(0x050b12, 0.72);
    g.fillRect(hullX - 18, hullY - 18, hullW + 36, hullH + 36);
    g.lineStyle(2, 0x1e3a5f, 0.55);
    g.strokeRect(hullX - 18, hullY - 18, hullW + 36, hullH + 36);

    // Base general interior de la estación
    g.fillStyle(0x071119, 0.96);
    g.fillRect(hullX, hullY, hullW, hullH);

    // 2. Corredores de circulación
    for (const corridor of STATION_CORRIDORS) {
      const { minX, minY } = corridor.bounds;
      g.fillStyle(corridor.floorColor, 0.96);
      g.fillRect(minX, minY, corridor.width, corridor.height);

      // Guías centrales sutiles de tránsito en pasillos
      g.lineStyle(1, 0x1e3a4c, 0.32);
      if (corridor.width >= corridor.height) {
        const midY = minY + corridor.height / 2;
        g.beginPath();
        g.moveTo(minX + 18, midY);
        g.lineTo(minX + corridor.width - 18, midY);
        g.strokePath();
      } else {
        const midX = minX + corridor.width / 2;
        g.beginPath();
        g.moveTo(midX, minY + 18);
        g.lineTo(midX, minY + corridor.height - 18);
        g.strokePath();
      }
    }

    // 3. Las 9 instalaciones principales
    for (const room of STATION_ROOMS) {
      const { minX, maxX, minY, maxY } = room.bounds;
      g.fillStyle(room.floorColor, 0.98);
      g.fillRect(minX, minY, room.width, room.height);

      // Cuadrícula arquitectónica fina interior (80 px)
      g.lineStyle(1, room.accentColor, 0.08);
      for (let gx = minX + 80; gx < maxX; gx += 80) {
        g.beginPath();
        g.moveTo(gx, minY + 12);
        g.lineTo(gx, maxY - 12);
        g.strokePath();
      }
      for (let gy = minY + 80; gy < maxY; gy += 80) {
        g.beginPath();
        g.moveTo(minX + 12, gy);
        g.lineTo(maxX - 12, gy);
        g.strokePath();
      }

      // Marco interior de acento + escuadras en las 4 esquinas
      g.lineStyle(1.5, room.accentColor, 0.28);
      g.strokeRect(minX + 12, minY + 12, room.width - 24, room.height - 24);

      const bracket = 26;
      g.lineStyle(2.5, room.accentColor, 0.7);
      // NW
      g.beginPath();
      g.moveTo(minX + 12, minY + 12 + bracket);
      g.lineTo(minX + 12, minY + 12);
      g.lineTo(minX + 12 + bracket, minY + 12);
      // NE
      g.moveTo(maxX - 12 - bracket, minY + 12);
      g.lineTo(maxX - 12, minY + 12);
      g.lineTo(maxX - 12, minY + 12 + bracket);
      // SW
      g.moveTo(minX + 12, maxY - 12 - bracket);
      g.lineTo(minX + 12, maxY - 12);
      g.lineTo(minX + 12 + bracket, maxY - 12);
      // SE
      g.moveTo(maxX - 12 - bracket, maxY - 12);
      g.lineTo(maxX - 12, maxY - 12);
      g.lineTo(maxX - 12, maxY - 12 - bracket);
      g.strokePath();

      // Señalización diagonal en zonas restringidas (Reactor y Seguridad)
      if (room.isRestricted) {
        g.lineStyle(2, room.accentColor, 0.22);
        for (let sx = minX + 24; sx < maxX - 24; sx += 44) {
          g.beginPath();
          g.moveTo(sx, minY + 14);
          g.lineTo(sx + 16, minY + 30);
          g.strokePath();
        }
      }

      // Emblema geométrico icónico de cada instalación (reconocible sin leer texto)
      if (room.id !== 'HANGAR_MAIN') {
        g.lineStyle(1.5, room.accentColor, 0.24);
        g.strokeCircle(room.centerX, room.centerY, 48);
        g.lineStyle(1, room.accentColor, 0.14);
        g.strokeCircle(room.centerX, room.centerY, 68);
        this.drawFacilityFloorEmblem(
          g,
          room.id,
          room.centerX,
          room.centerY,
          room.accentColor
        );
      } else {
        // Emblema de nave en la zona central del Hangar
        this.drawFacilityFloorEmblem(
          g,
          'HANGAR_MAIN',
          room.centerX,
          room.centerY + 42,
          room.accentColor
        );
      }
    }

    // 4. Detalles específicos del Hangar Principal
    // Pasarela peatonal superior segura (Y: 3758..3890)
    const walkW = HANGAR_UPPER_WALKWAY_RECT.maxX - HANGAR_UPPER_WALKWAY_RECT.minX;
    const walkH = HANGAR_UPPER_WALKWAY_RECT.maxY - HANGAR_UPPER_WALKWAY_RECT.minY;
    g.fillStyle(0x132634, 0.85);
    g.fillRect(
      HANGAR_UPPER_WALKWAY_RECT.minX,
      HANGAR_UPPER_WALKWAY_RECT.minY,
      walkW,
      walkH
    );

    // Carril central de despegue y aterrizaje (X: 3020..3380, Y: 3890..4300)
    const laneX = HANGAR_CENTRAL_LAUNCH_LANE_RECT.minX;
    const laneY = HANGAR_CENTRAL_LAUNCH_LANE_RECT.minY;
    const laneW = HANGAR_CENTRAL_LAUNCH_LANE_RECT.maxX - laneX;
    const laneH = HANGAR_CENTRAL_LAUNCH_LANE_RECT.maxY - laneY;
    g.fillStyle(0x0b1822, 0.9);
    g.fillRect(laneX, laneY, laneW, laneH);
    g.lineStyle(2, 0x38bdf8, 0.26);
    g.strokeRect(laneX, laneY, laneW, laneH - 24);

    // Galones direccionales del carril de lanzamiento hacia el Escudo Sur
    const laneCenterX = (laneX + HANGAR_CENTRAL_LAUNCH_LANE_RECT.maxX) / 2;
    g.lineStyle(2.5, 0x38bdf8, 0.32);
    for (let cy = laneY + 46; cy <= 4230; cy += 68) {
      g.beginPath();
      g.moveTo(laneCenterX - 54, cy - 16);
      g.lineTo(laneCenterX, cy + 12);
      g.lineTo(laneCenterX + 54, cy - 16);
      g.strokePath();
    }

    // Línea física de bolardos peatonales del Hangar (Y = 3890)
    g.lineStyle(3, 0xf59e0b, 0.72);
    g.beginPath();
    g.moveTo(HANGAR_UPPER_WALKWAY_RECT.minX, HANGAR_SHIP_BOLLARD_Y);
    g.lineTo(HANGAR_UPPER_WALKWAY_RECT.maxX, HANGAR_SHIP_BOLLARD_Y);
    g.strokePath();

    for (let bx = HANGAR_UPPER_WALKWAY_RECT.minX + 26; bx < HANGAR_UPPER_WALKWAY_RECT.maxX; bx += 64) {
      g.fillStyle(0xf59e0b, 0.85);
      g.fillRect(bx - 5, HANGAR_SHIP_BOLLARD_Y - 5, 10, 10);
      g.lineStyle(1, 0x111827, 0.9);
      g.strokeRect(bx - 5, HANGAR_SHIP_BOLLARD_Y - 5, 10, 10);
    }

    // 5. Plataformas base de las 8 bahías (B-1..B-8)
    for (const bay of HANGAR_BAYS) {
      // Base de atraque
      g.fillStyle(0x10202b, 0.95);
      g.fillCircle(bay.shipX, bay.shipY, bay.bayRadiusPx + 6);
      g.lineStyle(2, 0x334155, 0.85);
      g.strokeCircle(bay.shipX, bay.shipY, bay.bayRadiusPx + 6);
      g.lineStyle(1.5, 0xf59e0b, 0.42);
      g.strokeCircle(bay.shipX, bay.shipY, bay.bayRadiusPx - 6);

      // Punto de embarque/desembarque del piloto
      g.fillStyle(0x0f2a33, 0.9);
      g.fillCircle(bay.pilotSpawnX, bay.pilotSpawnY, 16);
      g.lineStyle(1.5, 0x22d3ee, 0.55);
      g.strokeCircle(bay.pilotSpawnX, bay.pilotSpawnY, 16);

      // Línea conectora entre la plataforma de nave y el acceso peatonal
      g.lineStyle(1.5, 0x22d3ee, 0.25);
      g.beginPath();
      g.moveTo(bay.shipX, bay.shipY - bay.bayRadiusPx - 6);
      g.lineTo(bay.pilotSpawnX, bay.pilotSpawnY + 16);
      g.strokePath();
    }

    // 6. Marcadores de los 4 puertos de expansión sellados
    for (const port of STATION_EXPANSION_PORTS) {
      g.fillStyle(0x1e293b, 0.9);
      g.fillRect(port.x - 18, port.y - 12, 36, 24);
      g.lineStyle(1.5, 0x94a3b8, 0.65);
      g.strokeRect(port.x - 18, port.y - 12, 36, 24);
    }

    // 7. Terminales interactivas funcionales (Etapa 4.1..4.3: Hangar, Taller, Reactor, Seguridad, Enfermería, Arsenal)
    for (const term of STATION_TERMINAL_LIST) {
      // Anillo de alcance de interacción peatonal en suelo
      g.lineStyle(1.5, term.accentColor, 0.22);
      g.strokeCircle(term.x, term.y, term.interactionRadiusPx);

      // Plataforma octogonal de la terminal
      const r = term.structureRadiusPx;
      g.fillStyle(0x0b1d28, 0.96);
      g.fillCircle(term.x, term.y, r + 6);
      g.lineStyle(2.5, term.accentColor, 0.85);
      g.strokeCircle(term.x, term.y, r + 6);

      // Núcleo geométrico holográfico
      g.fillStyle(term.accentColor, 0.24);
      g.fillCircle(term.x, term.y, r - 6);
      g.lineStyle(2, 0xe0f2fe, 0.78);
      if (term.id === 'INFIRMARY_CONSOLE') {
        // Símbolo de cruz médica clínica
        g.fillStyle(0x34d399, 0.88);
        g.fillRect(term.x - 10, term.y - 3, 20, 6);
        g.fillRect(term.x - 3, term.y - 10, 6, 20);
      } else if (term.id === 'ARSENAL_CONSOLE') {
        // Símbolo de retícula táctica
        g.strokeCircle(term.x, term.y, 10);
        g.beginPath();
        g.moveTo(term.x - 14, term.y);
        g.lineTo(term.x + 14, term.y);
        g.moveTo(term.x, term.y - 14);
        g.lineTo(term.x, term.y + 14);
        g.strokePath();
      } else if (term.id === 'LABORATORY_CONSOLE') {
        // Símbolo hexagonal molecular científico
        g.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (i * Math.PI) / 3 - Math.PI / 2;
          const px = term.x + Math.cos(a) * 12;
          const py = term.y + Math.sin(a) * 12;
          if (i === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        }
        g.closePath();
        g.strokePath();
        g.fillStyle(0xc084fc, 0.9);
        g.fillCircle(term.x, term.y, 4);
      } else if (term.id === 'COMMUNICATIONS_CONSOLE') {
        // Símbolo de matriz de radar y ondas concéntricas
        g.strokeCircle(term.x, term.y, 11);
        g.strokeCircle(term.x, term.y, 6);
        g.fillStyle(0x38bdf8, 0.92);
        g.fillCircle(term.x, term.y, 2.5);
      } else if (term.id === 'OPERATIONS_CONSOLE') {
        // Símbolo de mesa táctica de mando central (rombo + brújula)
        g.beginPath();
        g.moveTo(term.x, term.y - 13);
        g.lineTo(term.x + 13, term.y);
        g.lineTo(term.x, term.y + 13);
        g.lineTo(term.x - 13, term.y);
        g.closePath();
        g.strokePath();
        g.strokeCircle(term.x, term.y, 5);
      } else {
        g.strokeRect(term.x - 12, term.y - 8, 24, 16);
      }
    }

    // 8. Plataformas base de las 4 Cápsulas Médicas en Enfermería (MED-1..MED-4)
    for (const pod of STATION_MEDICAL_PODS) {
      g.fillStyle(0x06241d, 0.94);
      g.fillCircle(pod.x, pod.y, pod.radiusPx + 4);
      g.lineStyle(2, 0x10b981, 0.65);
      g.strokeCircle(pod.x, pod.y, pod.radiusPx + 4);
      g.lineStyle(1, 0x34d399, 0.3);
      g.strokeCircle(pod.x, pod.y, pod.radiusPx + 18);
    }

    // 9. Pedestales del Simulador Holográfico de Entrenamiento en Arsenal (HOLO-DRONE-1..3)
    for (const holo of ARSENAL_HOLO_TARGETS) {
      g.fillStyle(0x231510, 0.92);
      g.fillCircle(holo.worldX, holo.worldY, 24);
      g.lineStyle(1.8, 0xf97316, 0.65);
      g.strokeCircle(holo.worldX, holo.worldY, 24);
      g.lineStyle(1, 0xfb923c, 0.35);
      g.strokeCircle(holo.worldX, holo.worldY, 34);
    }
  }

  private drawStaticWalls(): void {
    const g = this.staticWallGraphics;
    g.clear();

    for (const wall of STATION_WALLS) {
      const { minX, maxX, minY, maxY } = wall.rect;
      const w = maxX - minX;
      const h = maxY - minY;

      switch (wall.kind) {
        case 'OUTER_HULL': {
          g.fillStyle(0x1e293b, 1);
          g.fillRect(minX, minY, w, h);
          g.lineStyle(2, 0x38bdf8, 0.72);
          g.strokeRect(minX, minY, w, h);
          break;
        }
        case 'OUTER_VIEWPORT': {
          g.fillStyle(0x0c4a6e, 0.78);
          g.fillRect(minX, minY, w, h);
          g.lineStyle(2, 0x7dd3fc, 0.92);
          g.strokeRect(minX, minY, w, h);
          // Divisiones de cristal blindado
          g.lineStyle(1.5, 0xbae6fd, 0.48);
          for (let vx = minX + 62; vx < maxX; vx += 62) {
            g.beginPath();
            g.moveTo(vx, minY + 2);
            g.lineTo(vx, maxY - 2);
            g.strokePath();
          }
          break;
        }
        case 'EXPANSION_BULKHEAD': {
          g.fillStyle(0x27272a, 1);
          g.fillRect(minX, minY, w, h);
          g.lineStyle(2, 0xf59e0b, 0.78);
          g.strokeRect(minX, minY, w, h);
          break;
        }
        case 'INTERIOR_PARTITION':
        default: {
          g.fillStyle(0x162431, 1);
          g.fillRect(minX, minY, w, h);
          g.lineStyle(1.5, 0x475569, 0.85);
          g.strokeRect(minX, minY, w, h);
          break;
        }
      }
    }

    // Bloques sólidos interiores (coberturas blindadas, pilares estructurales y barricadas tácticas)
    for (const block of STATION_INTERIOR_SOLID_BLOCKS) {
      const { minX, maxX, minY, maxY } = block.rect;
      const w = maxX - minX;
      const h = maxY - minY;
      const fillCol =
        block.kind === 'STRUCTURAL_PILLAR'
          ? 0x1e293b
          : block.kind === 'ARMORED_BARRICADE'
            ? 0x262f3f
            : 0x1c2836;
      const strokeCol =
        block.kind === 'STRUCTURAL_PILLAR'
          ? 0x64748b
          : block.kind === 'ARMORED_BARRICADE'
            ? 0xf59e0b
            : 0x38bdf8;
      g.fillStyle(fillCol, 0.98);
      g.fillRect(minX, minY, w, h);
      g.lineStyle(2, strokeCol, 0.82);
      g.strokeRect(minX, minY, w, h);
      g.lineStyle(1, strokeCol, 0.28);
      g.beginPath();
      g.moveTo(minX + 6, minY + 6);
      g.lineTo(maxX - 6, maxY - 6);
      g.moveTo(maxX - 6, minY + 6);
      g.lineTo(minX + 6, maxY - 6);
      g.strokePath();
    }

    // Marcos fijos en los extremos de cada abertura de las 30 puertas interiores
    for (const door of STATION_INTERIOR_DOORS) {
      const accent = getDoorAccentColor(door.kind);
      const { minX, maxX, minY, maxY } = door.leafRect;
      g.fillStyle(accent, 0.85);
      if (door.orientation === 'HORIZONTAL') {
        g.fillRect(minX - 4, minY - 2, 6, maxY - minY + 4);
        g.fillRect(maxX - 2, minY - 2, 6, maxY - minY + 4);
      } else {
        g.fillRect(minX - 2, minY - 4, maxX - minX + 4, 6);
        g.fillRect(minX - 2, maxY - 2, maxX - minX + 4, 6);
      }
    }

    // Emisores del Escudo Magnético Sur
    const shieldRect = STATION_SOUTH_MAGNETIC_SHIELD.leafRect;
    g.fillStyle(0x0ea5e9, 1);
    g.fillRect(shieldRect.minX - 10, shieldRect.minY - 4, 14, 32);
    g.fillRect(shieldRect.maxX - 4, shieldRect.minY - 4, 14, 32);
    g.lineStyle(2, 0xe0f2fe, 0.9);
    g.strokeRect(shieldRect.minX - 10, shieldRect.minY - 4, 14, 32);
    g.strokeRect(shieldRect.maxX - 4, shieldRect.minY - 4, 14, 32);
  }

  private createStaticLabels(): void {
    // Títulos de las 9 instalaciones
    for (const room of STATION_ROOMS) {
      const accentCss = numberColorToCssHex(room.accentColor);
      const labelY =
        room.id === 'HANGAR_MAIN'
          ? HANGAR_UPPER_WALKWAY_RECT.minY + 24
          : room.id === 'WORKSHOP' ||
              room.id === 'REACTOR' ||
              room.id === 'SECURITY' ||
              room.id === 'INFIRMARY' ||
              room.id === 'ARSENAL' ||
              room.id === 'LABORATORY' ||
              room.id === 'COMMUNICATIONS' ||
              room.id === 'OPERATIONS_CENTER'
            ? room.bounds.minY + 38
            : room.centerY;

      const title = this.scene.add
        .text(room.centerX, labelY, room.name.toUpperCase(), {
          fontFamily: 'monospace',
          fontSize: room.id === 'HANGAR_MAIN' ? '20px' : '16px',
          fontStyle: 'bold',
          color: accentCss,
          stroke: '#020617',
          strokeThickness: 4,
        })
        .setOrigin(0.5)
        .setAlpha(0.76)
        .setDepth(2.5);
      this.labels.push(title);

      if (room.isRestricted) {
        const sub = this.scene.add
          .text(room.centerX, labelY + 22, 'ZONA RESTRINGIDA', {
            fontFamily: 'monospace',
            fontSize: '10px',
            color: '#fca5a5',
            stroke: '#020617',
            strokeThickness: 3,
          })
          .setOrigin(0.5)
          .setAlpha(0.72)
          .setDepth(2.5);
        this.labels.push(sub);
      }
    }

    // Etiquetas de las 8 bahías (B-1..B-8) + espacio para nombre del dueño
    for (const bay of HANGAR_BAYS) {
      const bayCode = this.scene.add
        .text(bay.shipX, bay.shipY + bay.bayRadiusPx + 18, bay.code, {
          fontFamily: 'monospace',
          fontSize: '13px',
          fontStyle: 'bold',
          color: '#fbbf24',
          stroke: '#020617',
          strokeThickness: 3,
        })
        .setOrigin(0.5)
        .setAlpha(0.88)
        .setDepth(2.5);
      this.labels.push(bayCode);

      const ownerLabel = this.scene.add
        .text(bay.pilotSpawnX, bay.pilotSpawnY - 24, '', {
          fontFamily: 'monospace',
          fontSize: '10px',
          color: '#94a3b8',
          stroke: '#020617',
          strokeThickness: 3,
        })
        .setOrigin(0.5)
        .setDepth(2.5)
        .setVisible(false);
      this.labels.push(ownerLabel);
      this.bayOwnerLabels.set(bay.index, ownerLabel);
    }

    // Etiqueta del Escudo Magnético Sur
    const shieldLabel = this.scene.add
      .text(
        STATION_SOUTH_MAGNETIC_SHIELD.centerX,
        STATION_SOUTH_MAGNETIC_SHIELD.leafRect.maxY + 20,
        'ESCUDO MAGNÉTICO SUR · SOLO NAVES',
        {
          fontFamily: 'monospace',
          fontSize: '12px',
          fontStyle: 'bold',
          color: '#7dd3fc',
          stroke: '#020617',
          strokeThickness: 3,
        }
      )
      .setOrigin(0.5)
      .setAlpha(0.85)
      .setDepth(7);
    this.labels.push(shieldLabel);

    // Etiquetas de los 4 puertos de expansión sellados
    for (const port of STATION_EXPANSION_PORTS) {
      const portText = this.scene.add
        .text(port.x, port.y, port.id, {
          fontFamily: 'monospace',
          fontSize: '9px',
          fontStyle: 'bold',
          color: '#cbd5e1',
          stroke: '#020617',
          strokeThickness: 2,
        })
        .setOrigin(0.5)
        .setAlpha(0.72)
        .setDepth(5);
      this.labels.push(portText);
    }

    // Etiquetas de las Terminales Interactivas de Hangar y Taller (Etapa 4.1)
    for (const term of STATION_TERMINAL_LIST) {
      const termColor = numberColorToCssHex(term.accentColor);
      const termLabel = this.scene.add
        .text(
          term.x,
          term.y + term.structureRadiusPx + 18,
          `${term.shortLabel} [F]`,
          {
            fontFamily: 'monospace',
            fontSize: '11px',
            fontStyle: 'bold',
            color: termColor,
            stroke: '#020617',
            strokeThickness: 3,
          }
        )
        .setOrigin(0.5)
        .setAlpha(0.92)
        .setDepth(5);
      this.labels.push(termLabel);
    }

    // Etiquetas de las 6 Cámaras de Vigilancia y 4 Torretas Interiores (Etapa 4.2)
    for (const cam of STATION_SECURITY_CAMERAS) {
      const camLabel = this.scene.add
        .text(cam.x, cam.y - 16, cam.code, {
          fontFamily: 'monospace',
          fontSize: '9px',
          fontStyle: 'bold',
          color: '#38bdf8',
          stroke: '#020617',
          strokeThickness: 2,
        })
        .setOrigin(0.5)
        .setAlpha(0.8)
        .setDepth(5);
      this.labels.push(camLabel);
    }

    for (const turret of STATION_INTERIOR_TURRETS) {
      const turLabel = this.scene.add
        .text(turret.x, turret.y + 22, turret.code, {
          fontFamily: 'monospace',
          fontSize: '9px',
          fontStyle: 'bold',
          color: '#fbbf24',
          stroke: '#020617',
          strokeThickness: 2,
        })
        .setOrigin(0.5)
        .setAlpha(0.85)
        .setDepth(5);
      this.labels.push(turLabel);
    }

    // Etiquetas de las 4 Cápsulas Médicas en Enfermería (Etapa 4.3)
    for (const pod of STATION_MEDICAL_PODS) {
      const podLabel = this.scene.add
        .text(pod.x, pod.y + pod.radiusPx + 16, pod.code, {
          fontFamily: 'monospace',
          fontSize: '10px',
          fontStyle: 'bold',
          color: '#34d399',
          stroke: '#020617',
          strokeThickness: 3,
        })
        .setOrigin(0.5)
        .setAlpha(0.9)
        .setDepth(5);
      this.labels.push(podLabel);
    }

    // Etiquetas de los 3 Drones Holográficos del Arsenal (Etapa 4.3)
    for (const holo of ARSENAL_HOLO_TARGETS) {
      const holoLabel = this.scene.add
        .text(holo.worldX, holo.worldY + 32, holo.name, {
          fontFamily: 'monospace',
          fontSize: '9px',
          fontStyle: 'bold',
          color: '#fdba74',
          stroke: '#020617',
          strokeThickness: 2,
        })
        .setOrigin(0.5)
        .setAlpha(0.84)
        .setDepth(5);
      this.labels.push(holoLabel);
    }
  }

  public update(state: StationRenderUpdateState): void {
    if (this.destroyed) return;

    const dtSec = Math.max(0.001, Math.min(0.1, state.deltaMs / 1000));
    const pulse = 0.5 + 0.5 * Math.sin(state.timeMs * 0.006);

    // Frustum culling basado en la cámara principal (con margen generoso para anillos/conos)
    const camView = this.scene.cameras?.main?.worldView;
    const hasCullRect =
      Boolean(camView) &&
      Number.isFinite(camView.width) &&
      Number.isFinite(camView.height) &&
      camView.width > 0 &&
      camView.height > 0;
    const viewLeft = hasCullRect ? camView.left : -1e9;
    const viewRight = hasCullRect ? camView.right : 1e9;
    const viewTop = hasCullRect ? camView.top : -1e9;
    const viewBottom = hasCullRect ? camView.bottom : 1e9;

    const isCircleVisible = (x: number, y: number, pad: number): boolean =>
      !hasCullRect ||
      (x + pad >= viewLeft &&
        x - pad <= viewRight &&
        y + pad >= viewTop &&
        y - pad <= viewBottom);

    const isRectVisible = (
      minX: number,
      maxX: number,
      minY: number,
      maxY: number,
      pad: number
    ): boolean =>
      !hasCullRect ||
      (maxX + pad >= viewLeft &&
        minX - pad <= viewRight &&
        maxY + pad >= viewTop &&
        minY - pad <= viewBottom);

    // 1. Bahías dinámicas (dueños, resaltado local, arco de reparación pasiva)
    const bayG = this.dynamicBayGraphics;
    bayG.clear();

    const statusByBay = this.statusByBayBuf;
    statusByBay.clear();
    for (let i = 0; i < state.bayStatuses.length; i += 1) {
      const status = state.bayStatuses[i];
      statusByBay.set(status.bayIndex, status);
    }

    for (const bay of HANGAR_BAYS) {
      const status = statusByBay.get(bay.index);
      const ownerLabel = this.bayOwnerLabels.get(bay.index);

      if (!status) {
        if (ownerLabel) {
          const cached = this.bayOwnerLabelCache.get(bay.index);
          if (!cached || cached.visible) {
            ownerLabel.setVisible(false);
            this.bayOwnerLabelCache.set(bay.index, {
              text: cached?.text ?? '',
              color: cached?.color ?? '#cbd5e1',
              visible: false,
            });
          }
        }
        continue;
      }

      if (ownerLabel) {
        const suffix = status.isShipDocked
          ? status.isRepairing
            ? ' · REP'
            : ' · ATRACADA'
          : '';
        const nextText = `${status.ownerName ?? bay.code}${suffix}`;
        const nextColor = status.isLocalBay ? '#34d399' : '#cbd5e1';
        const cached = this.bayOwnerLabelCache.get(bay.index);
        if (!cached || cached.text !== nextText) {
          ownerLabel.setText(nextText);
        }
        if (!cached || cached.color !== nextColor) {
          ownerLabel.setColor(nextColor);
        }
        if (!cached || !cached.visible) {
          ownerLabel.setVisible(true);
        }
        if (
          !cached ||
          cached.text !== nextText ||
          cached.color !== nextColor ||
          !cached.visible
        ) {
          this.bayOwnerLabelCache.set(bay.index, {
            text: nextText,
            color: nextColor,
            visible: true,
          });
        }
      }

      if (!isCircleVisible(bay.shipX, bay.shipY, bay.bayRadiusPx + 90)) {
        continue;
      }

      const ownerColor = cssHexToNumberColor(status.ownerColorHex, 0x38bdf8);

      // Anillo de asignación de bahía
      bayG.lineStyle(
        status.isLocalBay ? 3 : 2,
        ownerColor,
        status.isLocalBay ? 0.65 + pulse * 0.3 : 0.45
      );
      bayG.strokeCircle(bay.shipX, bay.shipY, bay.bayRadiusPx + 6);

      // Baliza de embarque/desembarque en la bahía del jugador local
      if (status.isLocalBay) {
        const beaconAlpha = state.localCanToggleEmbark ? 0.42 + pulse * 0.45 : 0.22;
        const beaconRadius =
          state.localControlMode === 'PILOT'
            ? 20 + pulse * 5
            : bay.bayRadiusPx + 14 + pulse * 4;
        const beaconX =
          state.localControlMode === 'PILOT' ? bay.pilotSpawnX : bay.shipX;
        const beaconY =
          state.localControlMode === 'PILOT' ? bay.pilotSpawnY : bay.shipY;

        bayG.lineStyle(2.5, state.localCanToggleEmbark ? 0x34d399 : 0x38bdf8, beaconAlpha);
        bayG.strokeCircle(beaconX, beaconY, beaconRadius);
      }

      // Anillo de reparación pasiva (+1.5%/s) cuando la nave está estacionada y reparándose
      if (status.isShipDocked && status.isRepairing) {
        const ratio = Math.max(0.02, Math.min(1, status.repairRatio));
        const startAngle = -Math.PI / 2;
        const endAngle = startAngle + Math.PI * 2 * ratio;

        bayG.lineStyle(4, 0x10b981, 0.28 + pulse * 0.22);
        bayG.strokeCircle(bay.shipX, bay.shipY, bay.bayRadiusPx + 12);

        bayG.lineStyle(4, 0x34d399, 0.92);
        bayG.beginPath();
        bayG.arc(
          bay.shipX,
          bay.shipY,
          bay.bayRadiusPx + 12,
          startAngle,
          endAngle,
          false
        );
        bayG.strokePath();
      }
    }

    // 1b. Resaltado dinámico de las terminales visibles en cámara
    for (const term of STATION_TERMINAL_LIST) {
      if (!isCircleVisible(term.x, term.y, term.shipInteractionRadiusPx + 30)) {
        continue;
      }
      const isNearby = state.nearbyTerminalId === term.id;
      const isActive = state.activeTerminalId === term.id;
      const ringRadius =
        term.structureRadiusPx + 12 + (isNearby ? pulse * 5 : pulse * 2);
      const ringColor = isActive
        ? 0x34d399
        : isNearby
          ? 0x22d3ee
          : term.accentColor;
      const ringAlpha = isActive
        ? 0.92
        : isNearby
          ? 0.55 + pulse * 0.4
          : 0.25 + pulse * 0.15;

      bayG.lineStyle(isNearby || isActive ? 3 : 1.5, ringColor, ringAlpha);
      bayG.strokeCircle(term.x, term.y, ringRadius);

      if (isNearby || isActive) {
        const activeInteractRadius =
          state.localControlMode === 'SHIP'
            ? term.shipInteractionRadiusPx
            : term.interactionRadiusPx;
        bayG.lineStyle(2, ringColor, 0.28 + pulse * 0.2);
        bayG.strokeCircle(term.x, term.y, activeInteractRadius);
      }
    }

    // 1c. Anillo térmico del Reactor Central (2480, 2500) solo si está en cámara
    if (isCircleVisible(2480, 2500, 140)) {
      const reactorColor =
        state.reactorStatus === 'CRITICAL'
          ? 0xef4444
          : state.reactorStatus === 'OVERDRIVE'
            ? 0xf59e0b
            : state.reactorStatus === 'SAFE_MODE'
              ? 0x38bdf8
              : state.reactorStatus === 'ELEVATED'
                ? 0xfbbf24
                : 0x10b981;
      bayG.lineStyle(2.5, reactorColor, 0.35 + pulse * 0.35);
      bayG.strokeCircle(2480, 2500, 74 + pulse * 6);
      bayG.lineStyle(1.5, reactorColor, 0.2 + pulse * 0.18);
      bayG.strokeCircle(2480, 2500, 108);
    }

    // Conos de visión geométricos de las 6 Cámaras de Vigilancia visibles en cámara
    for (const cam of STATION_SECURITY_CAMERAS) {
      const coneRange = cam.rangePx * 0.65;
      if (!isCircleVisible(cam.x, cam.y, coneRange + 24)) {
        continue;
      }
      const isCamActive = state.activeCameraIds
        ? state.activeCameraIds.has(cam.id)
        : true;
      if (isCamActive) {
        const startA = cam.facingAngleRad - cam.fovAngleRad / 2;
        const endA = cam.facingAngleRad + cam.fovAngleRad / 2;
        const coneColor =
          state.securityAlarmLevel === 'RED_ALERT'
            ? 0xef4444
            : state.securityAlarmLevel === 'ADVISORY'
              ? 0xf59e0b
              : 0x38bdf8;

        bayG.fillStyle(coneColor, 0.06 + pulse * 0.03);
        bayG.beginPath();
        bayG.moveTo(cam.x, cam.y);
        bayG.arc(cam.x, cam.y, coneRange, startA, endA, false);
        bayG.closePath();
        bayG.fillPath();

        bayG.lineStyle(1.2, coneColor, 0.28);
        bayG.beginPath();
        bayG.moveTo(cam.x, cam.y);
        bayG.arc(cam.x, cam.y, coneRange, startA, endA, false);
        bayG.closePath();
        bayG.strokePath();
      }

      bayG.fillStyle(isCamActive ? 0x0ea5e9 : 0x475569, 0.95);
      bayG.fillCircle(cam.x, cam.y, 7);
      bayG.lineStyle(1.5, isCamActive ? 0xe0f2fe : 0x64748b, 0.9);
      bayG.strokeCircle(cam.x, cam.y, 7);
    }

    // 4 Torretas Interiores de Defensa (TUR-1..TUR-4) visibles en cámara
    for (const turret of STATION_INTERIOR_TURRETS) {
      if (!isCircleVisible(turret.x, turret.y, 72)) {
        continue;
      }
      const tState =
        state.turretStatesById?.[turret.id] ?? turret.defaultState;
      const tColor =
        tState === 'ARMED'
          ? 0xef4444
          : tState === 'STANDBY'
            ? 0xf59e0b
            : 0x475569;

      bayG.fillStyle(0x0f172a, 0.95);
      bayG.fillCircle(turret.x, turret.y, 15);
      bayG.lineStyle(2, tColor, tState === 'ARMED' ? 0.95 : 0.72);
      bayG.strokeCircle(turret.x, turret.y, 15);

      if (tState === 'ARMED') {
        bayG.lineStyle(1, 0xef4444, 0.18 + pulse * 0.14);
        bayG.strokeCircle(turret.x, turret.y, 52);
      }

      const sweepAngle =
        tState === 'ARMED'
          ? turret.defaultFacingAngleRad +
            Math.sin(state.timeMs * 0.0025 + turret.x) * 0.45
          : turret.defaultFacingAngleRad;
      bayG.lineStyle(3, tColor, 0.95);
      bayG.beginPath();
      bayG.moveTo(turret.x, turret.y);
      bayG.lineTo(
        turret.x + Math.cos(sweepAngle) * 19,
        turret.y + Math.sin(sweepAngle) * 19
      );
      bayG.strokePath();
    }

    // 1d. 4 Cápsulas Médicas en Enfermería (MED-1..MED-4) visibles en cámara
    for (const pod of STATION_MEDICAL_PODS) {
      if (!isCircleVisible(pod.x, pod.y, pod.radiusPx + 32)) {
        continue;
      }
      const podSnap = state.medicalPodsById?.[pod.id];
      const podStatus = podSnap?.status ?? 'AVAILABLE';
      const podColor =
        podStatus === 'OCCUPIED'
          ? 0x22d3ee
          : podStatus === 'OUT_OF_SERVICE'
            ? 0xef4444
            : 0x10b981;

      bayG.fillStyle(
        podStatus === 'OCCUPIED'
          ? 0x083344
          : podStatus === 'OUT_OF_SERVICE'
            ? 0x450a0a
            : 0x064e3b,
        0.55 + pulse * 0.25
      );
      bayG.fillCircle(pod.x, pod.y, pod.radiusPx);
      bayG.lineStyle(2.5, podColor, 0.85 + pulse * 0.15);
      bayG.strokeCircle(pod.x, pod.y, pod.radiusPx);

      bayG.fillStyle(podColor, 0.9);
      bayG.fillRect(pod.x - 8, pod.y - 2.5, 16, 5);
      bayG.fillRect(pod.x - 2.5, pod.y - 8, 5, 16);

      if (podStatus === 'OCCUPIED') {
        bayG.lineStyle(2, 0x38bdf8, 0.45 + pulse * 0.4);
        bayG.strokeCircle(pod.x, pod.y, pod.radiusPx + 8 + pulse * 5);
      }
    }

    // 1e. 3 Drones Holográficos del Simulador del Arsenal (reutilizando Map)
    const trainingTargetMap = this.trainingTargetMapBuf;
    trainingTargetMap.clear();
    if (state.trainingTargets) {
      for (let i = 0; i < state.trainingTargets.length; i += 1) {
        const target = state.trainingTargets[i];
        trainingTargetMap.set(target.id, target);
      }
    }

    for (const holo of ARSENAL_HOLO_TARGETS) {
      if (!isCircleVisible(holo.worldX, holo.worldY, 48)) {
        continue;
      }
      const targetSnap = trainingTargetMap.get(holo.id);
      const isReconstructing = targetSnap?.status === 'RECONSTRUCTING';
      const isStunned = targetSnap?.status === 'STUNNED';
      const currentHp = targetSnap ? targetSnap.currentHp : holo.maxHp;
      const maxHp = targetSnap ? targetSnap.maxHp : holo.maxHp;
      const hpRatio = Math.max(0, Math.min(1, currentHp / Math.max(1, maxHp)));

      const holoAngle =
        state.timeMs * (isStunned || isReconstructing ? 0.0004 : 0.002) +
        holo.worldX * 0.01;
      const ringColor = isReconstructing
        ? 0x64748b
        : isStunned
          ? 0x38bdf8
          : 0xf97316;
      const droneFillColor = isReconstructing
        ? 0x475569
        : isStunned
          ? 0x7dd3fc
          : 0xfdba74;

      bayG.lineStyle(
        isStunned ? 2.6 : 1.8,
        ringColor,
        isReconstructing ? 0.25 : 0.5 + pulse * 0.35
      );
      bayG.strokeCircle(holo.worldX, holo.worldY, 15 + pulse * 3);

      bayG.lineStyle(2, droneFillColor, isReconstructing ? 0.32 : 0.9);
      bayG.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = holoAngle + (i * Math.PI) / 2;
        const px = holo.worldX + Math.cos(a) * 12;
        const py = holo.worldY + Math.sin(a) * 12;
        if (i === 0) {
          bayG.moveTo(px, py);
        } else {
          bayG.lineTo(px, py);
        }
      }
      bayG.closePath();
      bayG.strokePath();

      const barW = 34;
      const barH = 4;
      const barX = holo.worldX - barW / 2;
      const barY = holo.worldY - 26;
      bayG.fillStyle(0x020617, 0.85);
      bayG.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);
      if (isReconstructing) {
        const respawnProgress = targetSnap
          ? Math.max(0.05, Math.min(1, 1 - targetSnap.respawnRemainingMs / 3500))
          : 0.5;
        bayG.fillStyle(0x38bdf8, 0.75);
        bayG.fillRect(barX, barY, barW * respawnProgress, barH);
      } else {
        const hpBarColor =
          hpRatio > 0.5 ? 0x10b981 : hpRatio > 0.25 ? 0xf59e0b : 0xef4444;
        bayG.fillStyle(hpBarColor, 0.92);
        bayG.fillRect(barX, barY, barW * hpRatio, barH);
      }
    }

    // 2. Animación de las 30 puertas interiores + Escudo Magnético Sur (avanza estado siempre; solo dibuja las visibles)
    const dsG = this.dynamicDoorShieldGraphics;
    dsG.clear();

    const doorAnimRate = 6.5;
    for (const door of STATION_INTERIOR_DOORS) {
      const isLocked = state.lockedDoorIds?.has(door.id) ?? false;
      const isForcedOpen = state.forcedOpenDoorIds?.has(door.id) ?? false;
      const targetOpen =
        !isLocked && (isForcedOpen || state.openDoorIds.has(door.id)) ? 1 : 0;
      const prevOpen = this.doorOpenProgress.get(door.id) ?? 0;
      const nextOpen =
        prevOpen + (targetOpen - prevOpen) * Math.min(1, dtSec * doorAnimRate);
      const clampedOpen = Math.abs(targetOpen - nextOpen) < 0.01 ? targetOpen : nextOpen;
      if (clampedOpen !== prevOpen) {
        this.doorOpenProgress.set(door.id, clampedOpen);
      }

      const { minX, maxX, minY, maxY } = door.leafRect;
      if (!isRectVisible(minX, maxX, minY, maxY, 32)) {
        continue;
      }

      const accent = isLocked
        ? 0xef4444
        : isForcedOpen
          ? 0x10b981
          : getDoorAccentColor(door.kind);

      if (clampedOpen > 0.15) {
        dsG.lineStyle(1.5, accent, 0.25 * clampedOpen);
        if (door.orientation === 'HORIZONTAL') {
          dsG.beginPath();
          dsG.moveTo(minX, door.centerY);
          dsG.lineTo(maxX, door.centerY);
          dsG.strokePath();
        } else {
          dsG.beginPath();
          dsG.moveTo(door.centerX, minY);
          dsG.lineTo(door.centerX, maxY);
          dsG.strokePath();
        }
      }

      const closedFraction = 1 - clampedOpen;
      if (closedFraction > 0.04) {
        const halfSpan = (door.widthPx / 2) * closedFraction;
        dsG.fillStyle(isLocked ? 0x450a0a : 0x0f172a, 0.94);
        dsG.lineStyle(isLocked ? 2.2 : 1.5, accent, 0.9);

        if (door.orientation === 'HORIZONTAL') {
          const leafH = maxY - minY - 4;
          const leafY = minY + 2;
          dsG.fillRect(minX, leafY, halfSpan, leafH);
          dsG.strokeRect(minX, leafY, halfSpan, leafH);
          dsG.fillRect(maxX - halfSpan, leafY, halfSpan, leafH);
          dsG.strokeRect(maxX - halfSpan, leafY, halfSpan, leafH);
        } else {
          const leafW = maxX - minX - 4;
          const leafX = minX + 2;
          dsG.fillRect(leafX, minY, leafW, halfSpan);
          dsG.strokeRect(leafX, minY, leafW, halfSpan);
          dsG.fillRect(leafX, maxY - halfSpan, leafW, halfSpan);
          dsG.strokeRect(leafX, maxY - halfSpan, leafW, halfSpan);
        }
      }
    }

    // 3. Campo energético animado del Escudo Magnético Sur (`D-SHIELD-SUR`) si está en cámara
    const sr = STATION_SOUTH_MAGNETIC_SHIELD.leafRect;
    const southShieldLockedByCampaign = state.campaignHangarUnlocked === false;
    if (isRectVisible(sr.minX, sr.maxX, sr.minY, sr.maxY, 48)) {
      const sw = sr.maxX - sr.minX;
      const sh = sr.maxY - sr.minY;

      if (southShieldLockedByCampaign) {
        // Barrera sellada ámbar-carmesí: bloquea físicamente el paso de naves hasta conseguir la llave
        dsG.fillStyle(0xdc2626, 0.28 + pulse * 0.16);
        dsG.fillRect(sr.minX, sr.minY, sw, sh);

        dsG.lineStyle(3, 0xf59e0b, 0.85 + pulse * 0.15);
        dsG.strokeRect(sr.minX, sr.minY + 2, sw, sh - 4);

        dsG.lineStyle(2.2, 0xfef08a, 0.8);
        dsG.beginPath();
        for (let x = sr.minX + 12; x < sr.maxX - 12; x += 36) {
          dsG.moveTo(x, sr.minY + 3);
          dsG.lineTo(x + 14, sr.maxY - 3);
        }
        dsG.strokePath();
      } else {
        dsG.fillStyle(0x0ea5e9, 0.16 + pulse * 0.14);
        dsG.fillRect(sr.minX, sr.minY, sw, sh);

        dsG.lineStyle(2.5, 0x38bdf8, 0.65 + pulse * 0.3);
        dsG.beginPath();
        dsG.moveTo(sr.minX, sr.minY + 4);
        dsG.lineTo(sr.maxX, sr.minY + 4);
        dsG.moveTo(sr.minX, sr.maxY - 4);
        dsG.lineTo(sr.maxX, sr.maxY - 4);
        dsG.strokePath();

        dsG.lineStyle(2, 0xbae6fd, 0.72);
        dsG.beginPath();
        const waveMidY = (sr.minY + sr.maxY) / 2;
        const phase = state.timeMs * 0.008;
        for (let x = sr.minX; x <= sr.maxX; x += 20) {
          const y = waveMidY + Math.sin((x - sr.minX) * 0.035 + phase) * 5;
          if (x === sr.minX) {
            dsG.moveTo(x, y);
          } else {
            dsG.lineTo(x, y);
          }
        }
        dsG.strokePath();
      }
    }

    // 4. Etapa 5.2 — Barreras energéticas temporales desplegadas por Ingenieros de Apoyo (sin asignaciones)
    if (state.groundBarriers && state.groundBarriers.length > 0) {
      const q = this.quadPts;
      for (let i = 0; i < state.groundBarriers.length; i += 1) {
        const barrier = state.groundBarriers[i];
        if (barrier.hp <= 0 || barrier.remainingMs <= 0) continue;
        const halfW = barrier.widthPx * 0.5;
        if (!isCircleVisible(barrier.x, barrier.y, halfW + 24)) continue;

        const cosA = Math.cos(barrier.angleRad);
        const sinA = Math.sin(barrier.angleRad);
        const perpX = -sinA;
        const perpY = cosA;
        const halfT = barrier.thicknessPx * 0.5;
        const hpRatio = Phaser.Math.Clamp(
          barrier.hp / Math.max(1, barrier.maxHp),
          0.15,
          1
        );

        q[0].set(
          barrier.x - cosA * halfT - perpX * halfW,
          barrier.y - sinA * halfT - perpY * halfW
        );
        q[1].set(
          barrier.x + cosA * halfT - perpX * halfW,
          barrier.y + sinA * halfT - perpY * halfW
        );
        q[2].set(
          barrier.x + cosA * halfT + perpX * halfW,
          barrier.y + sinA * halfT + perpY * halfW
        );
        q[3].set(
          barrier.x - cosA * halfT + perpX * halfW,
          barrier.y - sinA * halfT + perpY * halfW
        );

        dsG.fillStyle(0x14b8a6, (0.28 + pulse * 0.18) * hpRatio);
        dsG.fillPoints(q, true);
        dsG.lineStyle(2.4, 0x2dd4bf, 0.88);
        dsG.strokePoints(q, true);

        dsG.fillStyle(0x99f6e4, 0.95);
        dsG.fillCircle(
          barrier.x - perpX * halfW,
          barrier.y - perpY * halfW,
          4
        );
        dsG.fillCircle(
          barrier.x + perpX * halfW,
          barrier.y + perpY * halfW,
          4
        );
      }
    }

    // 5. Etapa 5.3 + Campaña Fase 3 — Brechas, sabotajes, sistemas dañados y puntos de acceso
    const hasBreaches = Boolean(state.breaches && state.breaches.length > 0);
    const hasSabotage = Boolean(
      state.sabotageDevices && state.sabotageDevices.length > 0
    );
    const hasDamaged = Boolean(
      state.damagedSystems && state.damagedSystems.length > 0
    );
    const hasCampaignAccessPoints = Boolean(
      state.campaignAccessPoints && state.campaignAccessPoints.length > 0
    );
    const hasCampaignDropships = Boolean(
      state.campaignDropships && state.campaignDropships.length > 0
    );
    const hasCampaignHangarLock = state.campaignHangarUnlocked === false;
    const invG = this.invasionOverlayGraphics;

    if (
      hasBreaches ||
      hasSabotage ||
      hasDamaged ||
      hasCampaignAccessPoints ||
      hasCampaignDropships ||
      hasCampaignHangarLock
    ) {
      invG.clear();
      let drewAnyInvasion = false;

      // Naves enemigas de transporte / desembarque (Fase 3) llegando desde el espacio exterior
      if (hasCampaignDropships && state.campaignDropships) {
        for (let i = 0; i < state.campaignDropships.length; i += 1) {
          const ds = state.campaignDropships[i];
          if (ds.state === 'DESTROYED') continue;
          if (!isCircleVisible(ds.x, ds.y, 120) && !isCircleVisible(ds.dockX, ds.dockY, 120)) {
            continue;
          }
          drewAnyInvasion = true;

          // Línea guía de aproximación hacia el punto de desembarque
          if (ds.state === 'APPROACHING') {
            invG.lineStyle(2, 0xf97316, 0.45 + pulse * 0.25);
            invG.beginPath();
            invG.moveTo(ds.x, ds.y);
            invG.lineTo(ds.dockX, ds.dockY);
            invG.strokePath();
            invG.lineStyle(2, 0xf97316, 0.7);
            invG.strokeCircle(ds.dockX, ds.dockY, 16 + pulse * 6);
          }

          const cosA = Math.cos(ds.hullRotation);
          const sinA = Math.sin(ds.hullRotation);
          const toWorld = (lx: number, ly: number) => ({
            x: ds.x + lx * cosA - ly * sinA,
            y: ds.y + lx * sinA + ly * cosA,
          });

          // Motores traseros encendidos
          const thrusterA = toWorld(-46, -18);
          const thrusterB = toWorld(-46, 18);
          const thrusterFlame = ds.state === 'APPROACHING' || ds.state === 'RETREATING' ? 12 + pulse * 6 : 6;
          invG.fillStyle(0xf97316, 0.85);
          invG.fillCircle(thrusterA.x, thrusterA.y, thrusterFlame * 0.65);
          invG.fillCircle(thrusterB.x, thrusterB.y, thrusterFlame * 0.65);
          invG.fillStyle(0xfef08a, 0.9);
          invG.fillCircle(thrusterA.x, thrusterA.y, thrusterFlame * 0.35);
          invG.fillCircle(thrusterB.x, thrusterB.y, thrusterFlame * 0.35);

          // Casco blindado de nave de desembarque (silueta distintiva hexagonal alargada)
          const p0 = toWorld(44, -14);
          const p1 = toWorld(44, 14);
          const p2 = toWorld(18, 30);
          const p3 = toWorld(-38, 28);
          const p4 = toWorld(-46, 16);
          const p5 = toWorld(-46, -16);
          const p6 = toWorld(-38, -28);
          const p7 = toWorld(18, -30);

          invG.fillStyle(0x27131d, 0.96);
          invG.beginPath();
          invG.moveTo(p0.x, p0.y);
          invG.lineTo(p1.x, p1.y);
          invG.lineTo(p2.x, p2.y);
          invG.lineTo(p3.x, p3.y);
          invG.lineTo(p4.x, p4.y);
          invG.lineTo(p5.x, p5.y);
          invG.lineTo(p6.x, p6.y);
          invG.lineTo(p7.x, p7.y);
          invG.closePath();
          invG.fillPath();

          const strokeColor =
            ds.state === 'DEPLOYING'
              ? 0xf43f5e
              : ds.state === 'OPENING_HATCH'
                ? 0xf59e0b
                : 0xfb7185;
          invG.lineStyle(2.8, strokeColor, 0.95);
          invG.strokePath();

          // Rampa / compuerta frontal animada durante OPENING_HATCH y DEPLOYING
          if (ds.hatchOpenProgress > 0.02) {
            const rampLen = 28 * ds.hatchOpenProgress;
            const r0 = toWorld(40, -13);
            const r1 = toWorld(40 + rampLen, -16);
            const r2 = toWorld(40 + rampLen, 16);
            const r3 = toWorld(40, 13);
            invG.fillStyle(0xf43f5e, 0.35 + ds.hatchOpenProgress * 0.35);
            invG.beginPath();
            invG.moveTo(r0.x, r0.y);
            invG.lineTo(r1.x, r1.y);
            invG.lineTo(r2.x, r2.y);
            invG.lineTo(r3.x, r3.y);
            invG.closePath();
            invG.fillPath();
            invG.lineStyle(2, 0xfef08a, 0.9);
            invG.strokePath();
          }

          // Núcleo central de reactor de transporte
          const corePos = toWorld(-4, 0);
          invG.fillStyle(strokeColor, 0.7 + pulse * 0.25);
          invG.fillCircle(corePos.x, corePos.y, 10);

          // Barra de vida compacta y legible sobre la nave
          const hpRatio = Phaser.Math.Clamp(ds.hp / Math.max(1, ds.maxHp), 0, 1);
          const barW = 76;
          const barH = 7;
          const barX = ds.x - barW * 0.5;
          const barY = ds.y - 52;
          invG.fillStyle(0x020617, 0.88);
          invG.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);
          const hpColor =
            hpRatio > 0.55 ? 0xf97316 : hpRatio > 0.25 ? 0xf59e0b : 0xf43f5e;
          invG.fillStyle(hpColor, 0.95);
          invG.fillRect(barX, barY, Math.max(2, barW * hpRatio), barH);
          invG.lineStyle(1, 0xfda4af, 0.75);
          invG.strokeRect(barX - 1, barY - 1, barW + 2, barH + 2);
        }
      }

      // Sello táctico visible sobre las compuertas del Hangar mientras la llave no haya sido obtenida
      if (hasCampaignHangarLock) {
        for (let i = 0; i < STATION_INTERIOR_DOORS.length; i += 1) {
          const door = STATION_INTERIOR_DOORS[i];
          if (!CAMPAIGN_HANGAR_DOOR_IDS.includes(door.id)) continue;
          const r = door.leafRect;
          if (!isRectVisible(r.minX, r.maxX, r.minY, r.maxY, 42)) continue;
          drewAnyInvasion = true;
          const cx = (r.minX + r.maxX) * 0.5;
          const cy = (r.minY + r.maxY) * 0.5;
          invG.fillStyle(0xf59e0b, 0.16 + pulse * 0.14);
          invG.fillRect(r.minX - 4, r.minY - 4, r.maxX - r.minX + 8, r.maxY - r.minY + 8);
          invG.lineStyle(2.2, 0xf59e0b, 0.8 + pulse * 0.2);
          invG.strokeRect(r.minX - 4, r.minY - 4, r.maxX - r.minX + 8, r.maxY - r.minY + 8);
          invG.lineStyle(2, 0xfef08a, 0.9);
          invG.beginPath();
          invG.moveTo(cx - 10, cy - 8);
          invG.lineTo(cx + 10, cy + 8);
          invG.moveTo(cx + 10, cy - 8);
          invG.lineTo(cx - 10, cy + 8);
          invG.strokePath();
        }
      }

      // Puntos de acceso e infiltración de Campaña (Fase 3)
      if (hasCampaignAccessPoints && state.campaignAccessPoints) {
        for (let i = 0; i < state.campaignAccessPoints.length; i += 1) {
          const ap = state.campaignAccessPoints[i];
          if (!isCircleVisible(ap.x, ap.y, 88)) continue;
          drewAnyInvasion = true;

          const isBroken = ap.state === 'BROKEN';
          const isRepairing = ap.state === 'REPAIRING';
          const isUpgraded = ap.state === 'UPGRADED';
          const isDamaged = ap.state === 'DAMAGED';

          const accentColor = isBroken
            ? 0xef4444
            : ap.underAttack
              ? 0xf97316
              : isRepairing
                ? 0x38bdf8
                : isUpgraded
                  ? 0x22d3ee
                  : isDamaged
                    ? 0xf59e0b
                    : 0x34d399;

          if (isBroken && ap.kind !== 'SECURITY_DOOR') {
            // Apertura física visible de brecha/conducto roto
            const r = 38 + pulse * 8;
            invG.fillStyle(0xef4444, 0.22 + pulse * 0.12);
            invG.fillCircle(ap.x, ap.y, r);
            invG.lineStyle(2.6, 0xfb7185, 0.85 + pulse * 0.15);
            invG.strokeCircle(ap.x, ap.y, r);
            invG.lineStyle(2, 0xfef08a, 0.9);
            invG.beginPath();
            invG.moveTo(ap.x - 16, ap.y - 12);
            invG.lineTo(ap.x + 16, ap.y + 12);
            invG.moveTo(ap.x + 16, ap.y - 12);
            invG.lineTo(ap.x - 16, ap.y + 12);
            invG.strokePath();
          } else if (ap.underAttack || isBroken || isRepairing || isUpgraded) {
            const ringR = isBroken || ap.underAttack ? 34 + pulse * 8 : 26 + pulse * 4;
            invG.lineStyle(
              ap.underAttack || isBroken ? 2.6 : 1.8,
              accentColor,
              ap.underAttack || isBroken ? 0.78 + pulse * 0.2 : 0.55 + pulse * 0.2
            );
            invG.strokeCircle(ap.x, ap.y, ringR);
          }

          // Barra compacta de integridad del punto de acceso sobre la posición
          const barW = 46;
          const barH = 5;
          const bx = ap.x - barW * 0.5;
          const by = ap.y - 44;
          const ratio = Phaser.Math.Clamp(
            isRepairing ? ap.repairProgressPct / 100 : ap.integrityPct / 100,
            0,
            1
          );
          invG.fillStyle(0x020617, 0.82);
          invG.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
          invG.fillStyle(accentColor, 0.92);
          invG.fillRect(bx, by, Math.max(0, barW * ratio), barH);
          invG.lineStyle(1, 0x94a3b8, 0.45);
          invG.strokeRect(bx - 1, by - 1, barW + 2, barH + 2);
        }
      }

      if (hasBreaches && state.breaches) {
        const tri = this.triPts;
        for (let i = 0; i < state.breaches.length; i += 1) {
          const breach = state.breaches[i];
          if (breach.status === 'SEALED') continue;
          if (!isCircleVisible(breach.x, breach.y, 75)) continue;
          drewAnyInvasion = true;
          const isOpen = breach.status === 'OPEN';
          const baseColor = isOpen ? 0xef4444 : 0xf59e0b;
          const accentColor = isOpen ? 0xfb923c : 0xfde047;
          const radius = isOpen ? 52 + pulse * 10 : 40 + pulse * 8;

          invG.fillStyle(baseColor, isOpen ? 0.22 + pulse * 0.14 : 0.14 + pulse * 0.1);
          invG.fillCircle(breach.x, breach.y, radius);
          invG.lineStyle(isOpen ? 3 : 2.2, accentColor, 0.75 + pulse * 0.25);
          invG.strokeCircle(breach.x, breach.y, radius);

          if (isOpen) {
            invG.lineStyle(2.5, 0xfef08a, 0.9);
            invG.beginPath();
            invG.moveTo(breach.x - 24, breach.y - 18);
            invG.lineTo(breach.x + 24, breach.y + 18);
            invG.moveTo(breach.x + 22, breach.y - 20);
            invG.lineTo(breach.x - 22, breach.y + 20);
            invG.strokePath();
            invG.fillStyle(0xfef08a, 0.85);
            invG.fillCircle(breach.x, breach.y, 8 + pulse * 3);
          } else {
            const triR = 22;
            tri[0].set(breach.x, breach.y - triR);
            tri[1].set(breach.x - triR * 0.9, breach.y + triR * 0.75);
            tri[2].set(breach.x + triR * 0.9, breach.y + triR * 0.75);
            invG.lineStyle(2.4, 0xfde047, 0.92);
            invG.strokePoints(tri, true);
          }
        }
      }

      if (hasSabotage && state.sabotageDevices) {
        const q = this.quadPts;
        for (let i = 0; i < state.sabotageDevices.length; i += 1) {
          const dev = state.sabotageDevices[i];
          if (!dev.active) continue;
          if (!isCircleVisible(dev.x, dev.y, 130)) continue;
          drewAnyInvasion = true;
          invG.lineStyle(1.6, 0xfacc15, 0.35 + pulse * 0.3);
          invG.strokeCircle(dev.x, dev.y, 115);

          const dR = 16 + pulse * 3;
          q[0].set(dev.x, dev.y - dR);
          q[1].set(dev.x + dR, dev.y);
          q[2].set(dev.x, dev.y + dR);
          q[3].set(dev.x - dR, dev.y);
          invG.fillStyle(0x7f1d1d, 0.92);
          invG.fillPoints(q, true);
          invG.lineStyle(2.5, 0xfacc15, 0.95);
          invG.strokePoints(q, true);
          invG.fillStyle(0xef4444, 0.7 + pulse * 0.3);
          invG.fillCircle(dev.x, dev.y, 5);
        }
      }

      if (hasDamaged && state.damagedSystems) {
        const sparkPhase = Math.sin(state.timeMs * 0.025);
        for (let i = 0; i < state.damagedSystems.length; i += 1) {
          const dmg = state.damagedSystems[i];
          if (dmg.integrityPct >= 100) continue;
          if (!isCircleVisible(dmg.x, dmg.y, 48)) continue;
          drewAnyInvasion = true;
          invG.lineStyle(2, 0xf97316, 0.65 + Math.abs(sparkPhase) * 0.3);
          invG.strokeCircle(dmg.x, dmg.y, 26 + pulse * 6);
          invG.lineStyle(1.8, 0xfef08a, 0.85);
          invG.beginPath();
          invG.moveTo(dmg.x - 10, dmg.y - 10);
          invG.lineTo(dmg.x + 10, dmg.y + 10);
          invG.moveTo(dmg.x + 10, dmg.y - 10);
          invG.lineTo(dmg.x - 10, dmg.y + 10);
          invG.strokePath();
        }
      }

      this.invasionOverlayHasContent = drewAnyInvasion;
    } else if (this.invasionOverlayHasContent) {
      invG.clear();
      this.invasionOverlayHasContent = false;
    }

    // 6. Iluminación de emergencia por apagón parcial (`LIGHTING_BLACKOUT`)
    const blkG = this.blackoutOverlayGraphics;
    if (state.lightingBlackoutActive) {
      blkG.clear();
      const hullW = STATION_HULL_RECT.maxX - STATION_HULL_RECT.minX;
      const hullH = STATION_HULL_RECT.maxY - STATION_HULL_RECT.minY;
      blkG.fillStyle(0x02040a, 0.36);
      blkG.fillRect(
        STATION_HULL_RECT.minX,
        STATION_HULL_RECT.minY,
        hullW,
        hullH
      );
      blkG.lineStyle(6, 0xef4444, 0.22 + pulse * 0.2);
      blkG.strokeRect(
        STATION_HULL_RECT.minX + 6,
        STATION_HULL_RECT.minY + 6,
        hullW - 12,
        hullH - 12
      );
      this.blackoutRenderedActive = true;
    } else if (this.blackoutRenderedActive) {
      blkG.clear();
      this.blackoutRenderedActive = false;
    }
  }

  public setVisible(visible: boolean): void {
    if (this.destroyed) return;
    this.staticFloorGraphics.setVisible(visible);
    this.dynamicBayGraphics.setVisible(visible);
    this.staticWallGraphics.setVisible(visible);
    this.dynamicDoorShieldGraphics.setVisible(visible);
    this.invasionOverlayGraphics.setVisible(visible);
    this.blackoutOverlayGraphics.setVisible(visible);
    for (const label of this.labels) {
      label.setVisible(visible);
    }
  }

  private drawFacilityFloorEmblem(
    g: Phaser.GameObjects.Graphics,
    roomId: StationRoomId,
    cx: number,
    cy: number,
    color: number
  ): void {
    g.lineStyle(2.4, color, 0.36);
    g.fillStyle(color, 0.14);

    switch (roomId) {
      case 'ARSENAL': {
        // Espadas cruzadas + retícula de armas
        g.beginPath();
        g.moveTo(cx - 22, cy - 22);
        g.lineTo(cx + 22, cy + 22);
        g.moveTo(cx + 22, cy - 22);
        g.lineTo(cx - 22, cy + 22);
        g.strokePath();
        g.strokeCircle(cx, cy, 15);
        return;
      }
      case 'WORKSHOP': {
        // Engranaje hexagonal de taller
        const pts: Phaser.Math.Vector2[] = [];
        for (let i = 0; i < 6; i += 1) {
          const a = (i * Math.PI) / 3;
          pts.push(
            new Phaser.Math.Vector2(cx + Math.cos(a) * 24, cy + Math.sin(a) * 24)
          );
        }
        g.fillPoints(pts, true);
        g.strokePoints(pts, true);
        g.strokeCircle(cx, cy, 10);
        return;
      }
      case 'HANGAR_MAIN': {
        // Silueta de nave / chevrón de despegue
        g.fillTriangle(cx, cy - 28, cx + 22, cy + 16, cx - 22, cy + 16);
        g.strokeTriangle(cx, cy - 28, cx + 22, cy + 16, cx - 22, cy + 16);
        g.beginPath();
        g.moveTo(cx - 12, cy + 22);
        g.lineTo(cx + 12, cy + 22);
        g.strokePath();
        return;
      }
      case 'INFIRMARY': {
        // Cruz médica limpia
        g.fillRect(cx - 22, cy - 7, 44, 14);
        g.fillRect(cx - 7, cy - 22, 14, 44);
        g.strokeRect(cx - 22, cy - 7, 44, 14);
        g.strokeRect(cx - 7, cy - 22, 14, 44);
        return;
      }
      case 'REACTOR': {
        // Rayo de energía + núcleo
        g.beginPath();
        g.moveTo(cx + 4, cy - 24);
        g.lineTo(cx - 12, cy + 2);
        g.lineTo(cx + 2, cy + 2);
        g.lineTo(cx - 4, cy + 24);
        g.lineTo(cx + 12, cy - 2);
        g.lineTo(cx - 2, cy - 2);
        g.closePath();
        g.fillPath();
        g.strokePath();
        return;
      }
      case 'COMMUNICATIONS': {
        // Ondas concéntricas de señal + antena central
        g.fillCircle(cx, cy, 6);
        g.beginPath();
        g.arc(cx, cy, 16, -Math.PI * 0.72, -Math.PI * 0.28, false);
        g.strokePath();
        g.beginPath();
        g.arc(cx, cy, 26, -Math.PI * 0.72, -Math.PI * 0.28, false);
        g.strokePath();
        g.beginPath();
        g.arc(cx, cy, 16, Math.PI * 0.28, Math.PI * 0.72, false);
        g.strokePath();
        g.beginPath();
        g.arc(cx, cy, 26, Math.PI * 0.28, Math.PI * 0.72, false);
        g.strokePath();
        return;
      }
      case 'OPERATIONS_CENTER': {
        // Estrella táctica de mando / objetivos
        g.fillPoints(
          [
            new Phaser.Math.Vector2(cx, cy - 26),
            new Phaser.Math.Vector2(cx + 8, cy - 8),
            new Phaser.Math.Vector2(cx + 26, cy),
            new Phaser.Math.Vector2(cx + 8, cy + 8),
            new Phaser.Math.Vector2(cx, cy + 26),
            new Phaser.Math.Vector2(cx - 8, cy + 8),
            new Phaser.Math.Vector2(cx - 26, cy),
            new Phaser.Math.Vector2(cx - 8, cy - 8),
          ],
          true
        );
        g.strokeCircle(cx, cy, 11);
        return;
      }
      case 'SECURITY': {
        // Escudo táctico pentagonal
        const shieldPts = [
          new Phaser.Math.Vector2(cx, cy - 24),
          new Phaser.Math.Vector2(cx + 20, cy - 12),
          new Phaser.Math.Vector2(cx + 15, cy + 12),
          new Phaser.Math.Vector2(cx, cy + 25),
          new Phaser.Math.Vector2(cx - 15, cy + 12),
          new Phaser.Math.Vector2(cx - 20, cy - 12),
        ];
        g.fillPoints(shieldPts, true);
        g.strokePoints(shieldPts, true);
        return;
      }
      case 'LABORATORY': {
        // Hexágono bio-científico con nodos
        const hexPts: Phaser.Math.Vector2[] = [];
        for (let i = 0; i < 6; i += 1) {
          const a = (i * Math.PI) / 3 - Math.PI / 6;
          hexPts.push(
            new Phaser.Math.Vector2(cx + Math.cos(a) * 22, cy + Math.sin(a) * 22)
          );
        }
        g.strokePoints(hexPts, true);
        g.fillCircle(cx, cy - 9, 4);
        g.fillCircle(cx - 8, cy + 6, 4);
        g.fillCircle(cx + 8, cy + 6, 4);
        return;
      }
    }
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.staticFloorGraphics.destroy();
    this.dynamicBayGraphics.destroy();
    this.staticWallGraphics.destroy();
    this.dynamicDoorShieldGraphics.destroy();
    this.invasionOverlayGraphics.destroy();
    this.blackoutOverlayGraphics.destroy();
    for (const label of this.labels) {
      label.destroy();
    }
    this.labels.length = 0;
    this.bayOwnerLabels.clear();
  }
}
