import { MAX_ROOM_PLAYERS } from '../../shared/protocol/GameProtocol';

export interface ServerConfigSpec {
  readonly port: number;
  readonly host: string;
  readonly isProduction: boolean;
  readonly standaloneServer: boolean;
  readonly maxPlayersPerRoom: number;
  readonly simulationTickMs: number;
  readonly patchRateMs: number;
  readonly disconnectGraceMsInGame: number;
  readonly spawnRingRadiusPx: number;
  readonly maxInputMessagesPerSecond: number;
  readonly allowedOrigins: readonly string[];
}

function parsePort(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 65535) {
    return fallback;
  }
  return parsed;
}

function parseAllowedOrigins(raw: string | undefined): readonly string[] {
  if (!raw || raw.trim().length === 0) {
    return [];
  }
  const normalizedSet = new Set<string>();
  for (const item of raw.split(',')) {
    const trimmed = item.trim().replace(/\/+$/, '');
    if (!trimmed) continue;
    if (trimmed === '*') {
      normalizedSet.add('*');
      continue;
    }
    normalizedSet.add(trimmed);
    try {
      const parsed = new URL(trimmed);
      if (parsed.origin && parsed.origin !== 'null') {
        normalizedSet.add(parsed.origin);
      }
    } catch {
      // Conservar valor original si no es una URL completa
    }
  }
  return Array.from(normalizedSet);
}

export function loadServerConfig(): ServerConfigSpec {
  const isProduction = process.env.NODE_ENV === 'production';
  return {
    port: parsePort(process.env.PORT, 3000),
    host: process.env.HOST || '0.0.0.0',
    isProduction,
    standaloneServer: process.env.STANDALONE_SERVER === 'true',
    maxPlayersPerRoom: MAX_ROOM_PLAYERS,
    simulationTickMs: 1000 / 30, // 30 Hz simulación autoritativa
    patchRateMs: 50, // 20 Hz envío diferencial de estado Colyseus
    disconnectGraceMsInGame: 2500, // Tiempo breve de limpieza tras caída abrupta en partida
    spawnRingRadiusPx: 72, // Anillo central libre dentro de la Zona Segura (sin solapar las 3 estaciones)
    maxInputMessagesPerSecond: 90,
    allowedOrigins: parseAllowedOrigins(process.env.ALLOWED_ORIGINS),
  };
}
