import { randomBytes } from 'node:crypto';
import { SystemMonotonicClock, type MonotonicClock } from '../types.ts';
import {
  WalKeyBuilder,
  computeSha256Hex,
  type IWalStorageClient,
} from '../persistence/WalStorageClient.ts';

export type WalMode = 'EXTERNAL_OBJECT_STORAGE' | 'DISABLED';

export interface FrontierReadinessStatus {
  readonly ready: boolean;
  readonly statusCode: 200 | 503;
  readonly errorCode: null | 'FRONTIER_COOP_WAL_UNAVAILABLE';
  readonly lastProbeAtMs: number | null;
  readonly lastError: string | null;
  readonly walMode: WalMode;
}

/**
 * FrontierCoopReadinessGuard (Rev2.5 – Rev2.9).
 *
 * CRITICAL ISOLATION:
 * Completely independent from `server/config/ProductionStartupGuard.ts`.
 * If external WAL storage (Cloudflare R2 / GCS) fails its non-destructive probe
 * (`PUT -> GET -> SHA-256 -> DELETE` on `_health/`), ONLY new Frontier Coop rooms
 * are blocked (`503 FRONTIER_COOP_WAL_UNAVAILABLE`). The server boots normally and
 * MECA UNION, Space PVP 1v1, Medieval Arena, Aegis-Hex, Survival clásico, Auth,
 * and Frontier Offline remain 100% operational.
 */
export class FrontierCoopReadinessGuard {
  private readonly instanceId: string;
  private readonly walStorage: IWalStorageClient | null;
  private readonly walMode: WalMode;
  private readonly clock: MonotonicClock;

  private ready = false;
  private lastProbeAtMs: number | null = null;
  private lastError: string | null = 'Initial WAL health probe not yet executed';

  constructor(params: {
    instanceId: string;
    walStorage: IWalStorageClient | null;
    walMode: WalMode;
    clock?: MonotonicClock;
  }) {
    this.instanceId = params.instanceId;
    this.walStorage = params.walStorage;
    this.walMode = params.walMode;
    this.clock = params.clock ?? SystemMonotonicClock;
  }

  getStatus(): FrontierReadinessStatus {
    return {
      ready: this.ready,
      statusCode: this.ready ? 200 : 503,
      errorCode: this.ready ? null : 'FRONTIER_COOP_WAL_UNAVAILABLE',
      lastProbeAtMs: this.lastProbeAtMs,
      lastError: this.lastError,
      walMode: this.walMode,
    };
  }

  /**
   * Executes active non-destructive probe: PUT -> GET -> SHA-256 verify -> DELETE.
   * Never throws into server startup; updates readiness status safely.
   */
  async runHealthProbe(): Promise<FrontierReadinessStatus> {
    const nowMs = this.clock.nowWallMs();
    this.lastProbeAtMs = nowMs;

    if (this.walMode !== 'EXTERNAL_OBJECT_STORAGE' || !this.walStorage) {
      this.ready = false;
      this.lastError = 'External WAL storage is not configured (MEMORY_FALLBACK prohibited in production)';
      return this.getStatus();
    }

    const nonce = randomBytes(8).toString('hex');
    const key = WalKeyBuilder.healthProbe(this.instanceId, nonce);
    const payload = Buffer.from(
      JSON.stringify({
        probe: 'frontier_wal_readiness',
        instanceId: this.instanceId,
        nonce,
        ts: nowMs,
      }),
      'utf8'
    );
    const expectedSha = computeSha256Hex(payload);

    try {
      await this.walStorage.putObject(key, payload, 'application/json');
      const fetched = await this.walStorage.getObject(key);
      if (fetched.sha256 !== expectedSha || !fetched.body.equals(payload)) {
        throw new Error('WAL probe integrity mismatch (SHA-256 or bytes differed)');
      }
      await this.walStorage.deleteObject(key);
      const afterDelete = await this.walStorage.headObject(key);
      if (afterDelete.status === 'EXISTS') {
        throw new Error('WAL probe DELETE did not take effect under strong consistency');
      }
      if (afterDelete.status === 'ACCESS_OR_NETWORK_ERROR') {
        throw new Error('WAL probe post-DELETE HeadObject returned access/network error');
      }

      this.ready = true;
      this.lastError = null;
    } catch (err) {
      this.ready = false;
      this.lastError = err instanceof Error ? err.message : String(err);
      // Best-effort cleanup of probe key
      try {
        await this.walStorage.deleteObject(key);
      } catch {
        // Ignore cleanup failure
      }
    }

    return this.getStatus();
  }
}
