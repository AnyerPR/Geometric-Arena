import { readFileSync } from 'node:fs';
import v8 from 'node:v8';
import { MIB_BYTES, SystemMonotonicClock, type MonotonicClock } from '../types.ts';

export type CgroupVersion = 'v2' | 'v1' | 'partial_v2' | 'partial_v1' | 'unavailable';

export type MemoryPressureState = 'OK' | 'WARNING' | 'PRESSURE' | 'CRITICAL' | 'EMERGENCY';

export interface CgroupEventsSnapshot {
  readonly high: number;
  readonly max: number;
  readonly oom: number;
  readonly oomKill: number;
  readonly failcnt: number;
}

export interface MemoryTelemetrySnapshot {
  readonly timestampMs: number;
  readonly cgroupVersion: CgroupVersion;
  readonly telemetryVerified: boolean;
  readonly eventsAvailable: boolean;
  // Primary cgroup container metrics (exact bytes + binary MiB = bytes / 1,048,576)
  readonly cgroupCurrentBytes: number | null;
  readonly cgroupLimitBytes: number | null;
  readonly totalAccountedBytes: number;
  readonly totalAccountedMiB: number;
  readonly limitMiB: number | null;
  readonly usageRatio: number | null;
  // Secondary diagnostic metrics (NEVER replace cgroupCurrentBytes for OOM margin)
  readonly inactiveFileBytes: number;
  readonly pageCacheBytes: number;
  readonly anonBytes: number;
  readonly workingSetBytes: number;
  readonly workingSetMiB: number;
  readonly rssBytes: number;
  readonly rssMiB: number;
  readonly heapUsedBytes: number;
  readonly heapTotalBytes: number;
  readonly heapSizeLimitBytes: number;
  readonly externalBytes: number;
  readonly arrayBuffersBytes: number;
  // Cgroup events & deltas since previous sample
  readonly events: CgroupEventsSnapshot;
  readonly deltaEvents: CgroupEventsSnapshot;
  readonly pressureState: MemoryPressureState;
}

export interface FileSystemReader {
  readText(path: string): string | null;
}

export const NodeFileSystemReader: FileSystemReader = {
  readText(path: string): string | null {
    try {
      return readFileSync(path, 'utf8').trim();
    } catch {
      return null;
    }
  },
};

export interface ProcessMemoryProvider {
  memoryUsage(): NodeJS.MemoryUsage;
  heapSizeLimit(): number;
}

export const NodeProcessMemoryProvider: ProcessMemoryProvider = {
  memoryUsage: () => process.memoryUsage(),
  heapSizeLimit: () => v8.getHeapStatistics().heap_size_limit,
};

export interface ContainerMemoryMonitorOptions {
  readonly fsReader?: FileSystemReader;
  readonly procMem?: ProcessMemoryProvider;
  readonly clock?: MonotonicClock;
  readonly isProduction?: boolean;
  /** Dev-only fallback limit when cgroup is unavailable (ignored in production). */
  readonly devFallbackLimitMiB?: number;
  readonly hysteresisMs?: number;
  readonly emergencySustainMs?: number;
}

const UNBOUNDED_CGROUP_V1_THRESHOLD = 1n << 50n; // ~1 PiB sentinel used by Linux cgroup v1 for unlimited

function parsePositiveInt(raw: string | null): number | null {
  if (!raw || raw === 'max') return null;
  try {
    const big = BigInt(raw);
    if (big <= 0n || big >= UNBOUNDED_CGROUP_V1_THRESHOLD) return null;
    return Number(big);
  } catch {
    return null;
  }
}

function parseKeyValueFile(raw: string | null): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw) return out;
  for (const line of raw.split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length >= 2) {
      const val = Number(parts[1]);
      if (Number.isFinite(val)) {
        out[parts[0]] = val;
      }
    }
  }
  return out;
}

function normalizeCgroupSubpath(subpath: string): string | null {
  const trimmed = subpath.trim();
  if (!trimmed || trimmed === '/') return null;
  const cleaned = trimmed.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) return null;
  return cleaned;
}

/**
 * Resolves candidate cgroup v2 and v1 memory mount directories from `/proc/self/cgroup`
 * (B4 hardening), falling back to standard container-namespaced roots (`/sys/fs/cgroup`
 * and `/sys/fs/cgroup/memory`).
 */
export function resolveCgroupCandidateDirs(procSelfCgroupRaw: string | null): {
  v2Dirs: string[];
  v1MemoryDirs: string[];
} {
  const v2Dirs: string[] = [];
  const v1MemoryDirs: string[] = [];

  if (procSelfCgroupRaw) {
    for (const rawLine of procSelfCgroupRaw.split('\n')) {
      const line = rawLine.trim();
      if (!line) continue;
      const firstColon = line.indexOf(':');
      const secondColon = firstColon >= 0 ? line.indexOf(':', firstColon + 1) : -1;
      if (firstColon < 0 || secondColon < 0) continue;

      const hierarchyId = line.slice(0, firstColon);
      const controllers = line.slice(firstColon + 1, secondColon);
      const relPath = normalizeCgroupSubpath(line.slice(secondColon + 1));

      if (hierarchyId === '0' && controllers === '' && relPath) {
        v2Dirs.push(`/sys/fs/cgroup/${relPath}`);
      } else if (controllers.split(',').includes('memory') && relPath) {
        v1MemoryDirs.push(`/sys/fs/cgroup/memory/${relPath}`);
      }
    }
  }

  v2Dirs.push('/sys/fs/cgroup');
  v1MemoryDirs.push('/sys/fs/cgroup/memory');
  return { v2Dirs, v1MemoryDirs };
}

/**
 * ContainerMemoryMonitor (Rev2.8 + Phase 1.1 M5/B4 Hardening).
 *
 * - Uses Linux cgroup `memory.current` (v2) or `memory.usage_in_bytes` (v1) as the PRIMARY
 *   metric against `memory.max` / `memory.limit_in_bytes`.
 * - Resolves non-namespaced cgroup paths via `/proc/self/cgroup` with automatic fallback (B4).
 * - Tracks `memory.events` (`high`, `max`, `oom`, `oom_kill`) and cgroup v1 `failcnt` + boolean `under_oom` (B4).
 * - Uses monotonic clock (`clock.nowNs()`) for all hysteresis & sustain timers so NTP/wall-clock jumps
 *   cannot stall or prematurely fire state transitions (M5).
 * - Retains `workingSet`, `rss`, `heapUsed`, `heapTotal`, `external`, `arrayBuffers`,
 *   and `inactive_file` strictly as secondary diagnostics / supplementary triggers.
 * - Clearly distinguishes exact bytes and binary MiB (1 MiB = 1,048,576 bytes).
 * - Implements Level 0 (v2) -> Level 1 (v1) -> Level 2 (partial -5% penalty) -> Level 3 (FAIL-CLOSED in prod).
 */
export class ContainerMemoryMonitor {
  private readonly fsReader: FileSystemReader;
  private readonly procMem: ProcessMemoryProvider;
  private readonly clock: MonotonicClock;
  private readonly isProduction: boolean;
  private readonly devFallbackLimitMiB: number | null;
  private readonly hysteresisMs: number;
  private readonly emergencySustainMs: number;

  private prevEvents: CgroupEventsSnapshot | null = null;
  private currentState: MemoryPressureState = 'OK';
  private downgradeCandidateSinceMonoMs: number | null = null;
  private emergencyRatioSinceMonoMs: number | null = null;
  private lastSnapshot: MemoryTelemetrySnapshot | null = null;

  constructor(options: ContainerMemoryMonitorOptions = {}) {
    this.fsReader = options.fsReader ?? NodeFileSystemReader;
    this.procMem = options.procMem ?? NodeProcessMemoryProvider;
    this.clock = options.clock ?? SystemMonotonicClock;
    this.isProduction = options.isProduction ?? process.env.NODE_ENV === 'production';
    this.devFallbackLimitMiB = options.devFallbackLimitMiB ?? null;
    this.hysteresisMs = options.hysteresisMs ?? 10_000;
    this.emergencySustainMs = options.emergencySustainMs ?? 3_000;
  }

  private nowMonoMs(): number {
    return Number(this.clock.nowNs() / 1_000_000n);
  }

  getLastSnapshot(): MemoryTelemetrySnapshot | null {
    return this.lastSnapshot;
  }

  sample(): MemoryTelemetrySnapshot {
    const nowWallMs = this.clock.nowWallMs();
    const nowMonoMs = this.nowMonoMs();
    const mem = this.procMem.memoryUsage();
    const heapLimit = this.procMem.heapSizeLimit();

    const cgroup = this.readCgroupRaw();

    let limitBytes = cgroup.limitBytes;
    let telemetryVerified = cgroup.currentBytes !== null && limitBytes !== null;

    if (!telemetryVerified && !this.isProduction && this.devFallbackLimitMiB !== null) {
      limitBytes = Math.floor(this.devFallbackLimitMiB * MIB_BYTES);
      telemetryVerified = true;
    }

    const totalAccountedBytes =
      cgroup.currentBytes !== null ? Math.max(cgroup.currentBytes, mem.rss) : mem.rss;
    const totalAccountedMiB = totalAccountedBytes / MIB_BYTES;
    const limitMiB = limitBytes !== null ? limitBytes / MIB_BYTES : null;
    const usageRatio = limitBytes !== null && limitBytes > 0 ? totalAccountedBytes / limitBytes : null;

    const workingSetBytes = Math.max(0, totalAccountedBytes - cgroup.inactiveFileBytes);
    const workingSetMiB = workingSetBytes / MIB_BYTES;

    const deltaEvents: CgroupEventsSnapshot = this.prevEvents
      ? {
          high: Math.max(0, cgroup.events.high - this.prevEvents.high),
          max: Math.max(0, cgroup.events.max - this.prevEvents.max),
          oom: Math.max(0, cgroup.events.oom - this.prevEvents.oom),
          oomKill: Math.max(0, cgroup.events.oomKill - this.prevEvents.oomKill),
          failcnt: Math.max(0, cgroup.events.failcnt - this.prevEvents.failcnt),
        }
      : { high: 0, max: 0, oom: 0, oomKill: 0, failcnt: 0 };

    this.prevEvents = cgroup.events;

    const nextState = this.computePressureState({
      nowMonoMs,
      cgroupVersion: cgroup.version,
      telemetryVerified,
      eventsAvailable: cgroup.eventsAvailable,
      usageRatio,
      limitBytes,
      heapUsedBytes: mem.heapUsed,
      externalBytes: mem.external,
      arrayBuffersBytes: mem.arrayBuffers,
      currentEvents: cgroup.events,
      deltaEvents,
    });

    const snapshot: MemoryTelemetrySnapshot = {
      timestampMs: nowWallMs,
      cgroupVersion: cgroup.version,
      telemetryVerified,
      eventsAvailable: cgroup.eventsAvailable,
      cgroupCurrentBytes: cgroup.currentBytes,
      cgroupLimitBytes: limitBytes,
      totalAccountedBytes,
      totalAccountedMiB,
      limitMiB,
      usageRatio,
      inactiveFileBytes: cgroup.inactiveFileBytes,
      pageCacheBytes: cgroup.pageCacheBytes,
      anonBytes: cgroup.anonBytes,
      workingSetBytes,
      workingSetMiB,
      rssBytes: mem.rss,
      rssMiB: mem.rss / MIB_BYTES,
      heapUsedBytes: mem.heapUsed,
      heapTotalBytes: mem.heapTotal,
      heapSizeLimitBytes: heapLimit,
      externalBytes: mem.external,
      arrayBuffersBytes: mem.arrayBuffers,
      events: cgroup.events,
      deltaEvents,
      pressureState: nextState,
    };

    this.lastSnapshot = snapshot;
    return snapshot;
  }

  private readCgroupRaw(): {
    version: CgroupVersion;
    currentBytes: number | null;
    limitBytes: number | null;
    inactiveFileBytes: number;
    pageCacheBytes: number;
    anonBytes: number;
    events: CgroupEventsSnapshot;
    eventsAvailable: boolean;
  } {
    const procCgroup = this.fsReader.readText('/proc/self/cgroup');
    const { v2Dirs, v1MemoryDirs } = resolveCgroupCandidateDirs(procCgroup);

    // Try cgroup v2 first (resolved subpath -> namespaced root)
    for (const dir of v2Dirs) {
      const v2Current = parsePositiveInt(this.fsReader.readText(`${dir}/memory.current`));
      const v2Max = parsePositiveInt(this.fsReader.readText(`${dir}/memory.max`));
      if (v2Current !== null && v2Max !== null) {
        const stat = parseKeyValueFile(this.fsReader.readText(`${dir}/memory.stat`));
        const rawEvents =
          this.fsReader.readText(`${dir}/memory.events`) ??
          this.fsReader.readText(`${dir}/memory.events.local`);
        const eventsAvailable = rawEvents !== null;
        const ev = parseKeyValueFile(rawEvents);
        return {
          version: eventsAvailable ? 'v2' : 'partial_v2',
          currentBytes: v2Current,
          limitBytes: v2Max,
          inactiveFileBytes: stat.inactive_file ?? 0,
          pageCacheBytes: stat.file ?? 0,
          anonBytes: stat.anon ?? 0,
          events: {
            high: ev.high ?? 0,
            max: ev.max ?? 0,
            oom: ev.oom ?? 0,
            oomKill: ev.oom_kill ?? 0,
            failcnt: 0,
          },
          eventsAvailable,
        };
      }
    }

    // Fallback to cgroup v1 (resolved subpath -> namespaced root)
    for (const dir of v1MemoryDirs) {
      const v1Current = parsePositiveInt(this.fsReader.readText(`${dir}/memory.usage_in_bytes`));
      const v1Limit = parsePositiveInt(this.fsReader.readText(`${dir}/memory.limit_in_bytes`));
      if (v1Current !== null && v1Limit !== null) {
        const stat = parseKeyValueFile(this.fsReader.readText(`${dir}/memory.stat`));
        const failcntRaw = this.fsReader.readText(`${dir}/memory.failcnt`);
        const oomControlRaw = this.fsReader.readText(`${dir}/memory.oom_control`);
        const oomControl = parseKeyValueFile(oomControlRaw);
        const eventsAvailable = failcntRaw !== null || oomControlRaw !== null;
        return {
          version: eventsAvailable ? 'v1' : 'partial_v1',
          currentBytes: v1Current,
          limitBytes: v1Limit,
          inactiveFileBytes: stat.total_inactive_file ?? stat.inactive_file ?? 0,
          pageCacheBytes: stat.total_cache ?? stat.cache ?? 0,
          anonBytes: stat.total_rss ?? stat.rss ?? 0,
          events: {
            high: 0,
            max: 0,
            oom: oomControl.under_oom ?? 0,
            oomKill: oomControl.oom_kill ?? 0,
            failcnt: Number(failcntRaw ?? '0') || 0,
          },
          eventsAvailable,
        };
      }
    }

    return {
      version: 'unavailable',
      currentBytes: null,
      limitBytes: null,
      inactiveFileBytes: 0,
      pageCacheBytes: 0,
      anonBytes: 0,
      events: { high: 0, max: 0, oom: 0, oomKill: 0, failcnt: 0 },
      eventsAvailable: false,
    };
  }

  private computePressureState(params: {
    nowMonoMs: number;
    cgroupVersion: CgroupVersion;
    telemetryVerified: boolean;
    eventsAvailable: boolean;
    usageRatio: number | null;
    limitBytes: number | null;
    heapUsedBytes: number;
    externalBytes: number;
    arrayBuffersBytes: number;
    currentEvents: CgroupEventsSnapshot;
    deltaEvents: CgroupEventsSnapshot;
  }): MemoryPressureState {
    // Level 3 FAIL-CLOSED if container memory limit cannot be verified
    if (!params.telemetryVerified || params.usageRatio === null || params.limitBytes === null) {
      this.currentState = 'WARNING';
      return this.currentState;
    }

    // Level 2 partial penalty: -5% stricter thresholds if memory.events/failcnt unavailable
    const penalty = params.eventsAvailable ? 0 : 0.05;
    const warnThr = 0.65 - penalty;
    const pressThr = 0.75 - penalty;
    const critThr = 0.82 - penalty;
    const emergThr = 0.87 - penalty;

    const abMiB = params.arrayBuffersBytes / MIB_BYTES;
    const heapPlusExtRatio = (params.heapUsedBytes + params.externalBytes) / params.limitBytes;

    // B4: In cgroup v1, `memory.oom_control` reports `under_oom` as a live boolean (0/1), not a
    // monotonic counter. An already-active `under_oom > 0` MUST escalate immediately on sample #1.
    const isCgroupV1 = params.cgroupVersion === 'v1' || params.cgroupVersion === 'partial_v1';
    const v1UnderOomActive = isCgroupV1 && params.currentEvents.oom > 0;

    // Immediate escalation check (no hysteresis delay on escalation!)
    const immediateOomEvent =
      params.deltaEvents.oom > 0 || params.deltaEvents.oomKill > 0 || v1UnderOomActive;
    let emergencySustained = false;
    if (params.usageRatio >= emergThr) {
      if (this.emergencyRatioSinceMonoMs === null) {
        this.emergencyRatioSinceMonoMs = params.nowMonoMs;
      }
      emergencySustained =
        params.nowMonoMs - this.emergencyRatioSinceMonoMs >= this.emergencySustainMs;
    } else {
      this.emergencyRatioSinceMonoMs = null;
    }

    let target: MemoryPressureState = 'OK';
    if (immediateOomEvent || emergencySustained) {
      target = 'EMERGENCY';
    } else if (
      params.usageRatio >= critThr ||
      params.deltaEvents.max > 0 ||
      params.deltaEvents.failcnt > 0
    ) {
      target = 'CRITICAL';
    } else if (
      params.usageRatio >= pressThr ||
      params.deltaEvents.high >= 2 ||
      abMiB >= 48 ||
      heapPlusExtRatio >= 0.58 - penalty
    ) {
      target = 'PRESSURE';
    } else if (
      params.usageRatio >= warnThr ||
      params.deltaEvents.high === 1 ||
      abMiB >= 32
    ) {
      target = 'WARNING';
    }

    const rank: Record<MemoryPressureState, number> = {
      OK: 0,
      WARNING: 1,
      PRESSURE: 2,
      CRITICAL: 3,
      EMERGENCY: 4,
    };

    // Escalate immediately
    if (rank[target] > rank[this.currentState]) {
      this.currentState = target;
      this.downgradeCandidateSinceMonoMs = null;
      return this.currentState;
    }

    // Downgrade requires stricter exit threshold (-5% hysteresis) sustained for >= hysteresisMs (monotonic)
    if (rank[target] < rank[this.currentState]) {
      const exitRatioOk =
        (this.currentState === 'EMERGENCY' && params.usageRatio < emergThr - 0.11) ||
        (this.currentState === 'CRITICAL' && params.usageRatio < critThr - 0.07) ||
        (this.currentState === 'PRESSURE' && params.usageRatio < pressThr - 0.05 && abMiB < 36) ||
        (this.currentState === 'WARNING' && params.usageRatio < warnThr - 0.05 && abMiB < 24);

      const noNewEvents =
        !v1UnderOomActive &&
        params.deltaEvents.high === 0 &&
        params.deltaEvents.max === 0 &&
        params.deltaEvents.oom === 0 &&
        params.deltaEvents.oomKill === 0 &&
        params.deltaEvents.failcnt === 0;

      if (exitRatioOk && noNewEvents) {
        if (this.downgradeCandidateSinceMonoMs === null) {
          this.downgradeCandidateSinceMonoMs = params.nowMonoMs;
        } else if (params.nowMonoMs - this.downgradeCandidateSinceMonoMs >= this.hysteresisMs) {
          this.currentState = target;
          this.downgradeCandidateSinceMonoMs = null;
        }
      } else {
        this.downgradeCandidateSinceMonoMs = null;
      }
    } else {
      this.downgradeCandidateSinceMonoMs = null;
    }

    return this.currentState;
  }
}
