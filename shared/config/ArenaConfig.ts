export interface ArenaConfigSpec {
  readonly worldWidth: number;
  readonly worldHeight: number;
  readonly padding: number;
  readonly backgroundColor: number;
  readonly backgroundHex: string;
  readonly gridMajorSize: number;
  readonly gridMinorSize: number;
  readonly gridMajorColor: number;
  readonly gridMinorColor: number;
  readonly gridMajorAlpha: number;
  readonly gridMinorAlpha: number;
  readonly borderStrokeColor: number;
  readonly borderGlowColor: number;
  readonly borderStrokeWidth: number;
  readonly borderWarningZoneWidth: number;
  readonly cameraLerp: number;
  readonly cameraLookAheadFactor: number;
  readonly cameraMaxLookAheadPx: number;
  readonly cameraDefaultZoom: number;
  readonly cameraMinZoom: number;
  readonly cameraMaxZoom: number;
}

export const ARENA_CONFIG: ArenaConfigSpec = {
  worldWidth: 4200,
  worldHeight: 4200,
  padding: 200,
  backgroundColor: 0x070b14,
  backgroundHex: '#070b14',
  gridMajorSize: 280,
  gridMinorSize: 56,
  gridMajorColor: 0x1e293b,
  gridMinorColor: 0x0f172a,
  gridMajorAlpha: 0.75,
  gridMinorAlpha: 0.55,
  borderStrokeColor: 0x38bdf8,
  borderGlowColor: 0x0284c7,
  borderStrokeWidth: 4,
  borderWarningZoneWidth: 160,
  cameraLerp: 0.12,
  cameraLookAheadFactor: 0.16,
  cameraMaxLookAheadPx: 135,
  cameraDefaultZoom: 0.75,
  cameraMinZoom: 0.55,
  cameraMaxZoom: 1.35,
};
