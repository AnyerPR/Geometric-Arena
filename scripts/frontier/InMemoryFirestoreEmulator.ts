import {
  TransactionTimeoutError,
  type IDocumentSnapshot,
  type IFirestoreDatabase,
  type IQueryFilter,
  type IQueryOrder,
  type ITransaction,
} from '../../server/frontier/types.ts';

interface PendingWrite {
  readonly kind: 'create' | 'set' | 'update' | 'delete';
  readonly path: string;
  readonly data?: Record<string, unknown>;
  readonly merge?: boolean;
}

export interface EmulatorCommitFault {
  /** Rejects BEFORE applying writes with numeric gRPC code (e.g., 8 = RESOURCE_EXHAUSTED, 10 = ABORTED). */
  readonly rejectBeforeCommitWithCode?: number;
  /** Applies writes to DB AND THEN throws an ambiguous network/timeout error (simulating lost TCP ACK). */
  readonly dropResponseAfterCommitWithCode?: number;
  /** Hook executed right before commit is finalized (allows simulating delayed commit past lease expiry / concurrent takeover). */
  readonly beforeCommitHook?: () => Promise<void> | void;
  /** Artificial real-time delay (ms) before applying commit (for A3 timeout + late-settling commit testing). */
  readonly delayBeforeCommitMs?: number;
}

function deepClone<T>(val: T): T {
  return structuredClone(val);
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

/**
 * C2: Mirrors real Firebase Firestore `set(data, { merge: true })` recursive map-merge semantics.
 * Nested plain objects are merged recursively (preserving untouched nested keys, which would
 * resurrect deleted map entries if a caller erroneously used merge: true on full snapshots);
 * arrays, primitives, and null overwrite directly.
 */
function deepMergeFirestoreDoc(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>
): Record<string, unknown> {
  const result = deepClone(existing);
  for (const [k, v] of Object.entries(incoming)) {
    const prev = result[k];
    if (isPlainObject(prev) && isPlainObject(v)) {
      result[k] = deepMergeFirestoreDoc(prev, v);
    } else {
      result[k] = deepClone(v);
    }
  }
  return result;
}

/**
 * Deterministic in-memory Firestore emulator for private Phase 1 testing.
 *
 * Models real Firestore semantics:
 * - Strict read-before-write enforcement inside transactions.
 * - Controllable server clock (`serverNowMs`) exposed via `DocumentSnapshot.readTime`.
 * - Pessimistic document locking per transaction (concurrent tx waits or receives ABORTED).
 * - Fault injection for RESOURCE_EXHAUSTED (8), ABORTED (10), lost TCP response after commit (4/14),
 *   and delayed commit RPCs past lease expiration.
 */
export class InMemoryFirestoreEmulator implements IFirestoreDatabase {
  private readonly docs = new Map<string, Record<string, unknown>>();
  private readonly lockedPaths = new Set<string>();
  private serverNowMs: number;
  private commitCount = 0;

  public nextTxFaultQueue: EmulatorCommitFault[] = [];
  public failNextGetDocWithError: Error | null = null;
  public onCommitAttempt?: (writes: PendingWrite[]) => void;

  constructor(initialServerNowMs = 1_700_000_000_000) {
    this.serverNowMs = initialServerNowMs;
  }

  getServerNowMs(): number {
    return this.serverNowMs;
  }

  advanceServerClockMs(deltaMs: number): void {
    this.serverNowMs += deltaMs;
  }

  setServerClockMs(ms: number): void {
    this.serverNowMs = ms;
  }

  getCommitCount(): number {
    return this.commitCount;
  }

  getRawDoc<T = Record<string, unknown>>(docPath: string): T | undefined {
    const d = this.docs.get(docPath);
    return d ? (deepClone(d) as T) : undefined;
  }

  seedDoc(docPath: string, data: Record<string, unknown>): void {
    this.docs.set(docPath, deepClone(data));
  }

  async getDoc<T = Record<string, unknown>>(docPath: string): Promise<IDocumentSnapshot<T>> {
    if (this.failNextGetDocWithError) {
      const err = this.failNextGetDocWithError;
      this.failNextGetDocWithError = null;
      throw err;
    }
    const readMs = this.serverNowMs;
    const raw = this.docs.get(docPath);
    return this.makeSnapshot<T>(docPath, raw, readMs);
  }

  async queryCollection<T = Record<string, unknown>>(
    collectionPath: string,
    filters: IQueryFilter[],
    orderBy: IQueryOrder[] = [],
    limit?: number
  ): Promise<IDocumentSnapshot<T>[]> {
    const readMs = this.serverNowMs;
    const prefix = `${collectionPath}/`;
    const matched: Array<{ path: string; data: Record<string, unknown> }> = [];

    for (const [path, data] of this.docs.entries()) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      if (rest.includes('/')) continue; // Direct children only

      let passes = true;
      for (const f of filters) {
        const v = data[f.field];
        if (f.op === '==' && v !== f.value) passes = false;
        else if (f.op === '<=' && !(Number(v) <= Number(f.value))) passes = false;
        else if (f.op === '<' && !(Number(v) < Number(f.value))) passes = false;
        else if (f.op === '>=' && !(Number(v) >= Number(f.value))) passes = false;
        else if (f.op === '>' && !(Number(v) > Number(f.value))) passes = false;
        if (!passes) break;
      }
      if (passes) {
        matched.push({ path, data });
      }
    }

    if (orderBy.length > 0) {
      matched.sort((a, b) => {
        for (const o of orderBy) {
          const av = a.data[o.field];
          const bv = b.data[o.field];
          let cmp = 0;
          if (typeof av === 'number' && typeof bv === 'number') cmp = av - bv;
          else cmp = String(av ?? '').localeCompare(String(bv ?? ''));
          if (cmp !== 0) return o.direction === 'desc' ? -cmp : cmp;
        }
        return a.path.localeCompare(b.path);
      });
    }

    const sliced = limit !== undefined ? matched.slice(0, limit) : matched;
    return sliced.map((m) => this.makeSnapshot<T>(m.path, m.data, readMs));
  }

  async setDoc<T extends Record<string, unknown>>(
    docPath: string,
    data: T,
    options?: { merge?: boolean }
  ): Promise<void> {
    if (options?.merge && this.docs.has(docPath)) {
      this.docs.set(docPath, deepMergeFirestoreDoc(this.docs.get(docPath)!, data));
    } else {
      this.docs.set(docPath, deepClone(data));
    }
  }

  async updateDoc(docPath: string, data: Record<string, unknown>): Promise<void> {
    const existing = this.docs.get(docPath);
    if (!existing) throw new Error(`NOT_FOUND: ${docPath}`);
    this.docs.set(docPath, { ...existing, ...deepClone(data) });
  }

  async deleteDoc(docPath: string): Promise<void> {
    this.docs.delete(docPath);
  }

  async runSingleAttemptTransaction<TResult>(
    updateFunction: (tx: ITransaction) => Promise<TResult>,
    options?: { timeoutMs?: number }
  ): Promise<TResult> {
    const fault = this.nextTxFaultQueue.shift();
    const myLocks = new Set<string>();
    const readVersions = new Map<string, string>();
    const pendingWrites: PendingWrite[] = [];
    let hasStagedWrite = false;
    let timedOut = false;
    const timeoutMs =
      options?.timeoutMs !== undefined && options.timeoutMs > 0 ? options.timeoutMs : undefined;

    const assertNotTimedOut = (): void => {
      if (timedOut) {
        throw new TransactionTimeoutError(timeoutMs ?? 0, hasStagedWrite);
      }
    };

    const acquireLock = (docPath: string): void => {
      if (myLocks.has(docPath)) return;
      if (this.lockedPaths.has(docPath)) {
        const err = new Error(`ABORTED: Contention lock on ${docPath}`) as Error & { code: number };
        err.code = 10; // gRPC ABORTED
        throw err;
      }
      this.lockedPaths.add(docPath);
      myLocks.add(docPath);
    };

    const tx: ITransaction = {
      get: async <T = Record<string, unknown>>(docPath: string) => {
        assertNotTimedOut();
        if (hasStagedWrite) {
          throw new Error('Firestore transactions require all reads to be executed before all writes.');
        }
        acquireLock(docPath);
        const readMs = this.serverNowMs;
        const raw = this.docs.get(docPath);
        readVersions.set(docPath, raw ? JSON.stringify(raw) : '__MISSING__');
        return this.makeSnapshot<T>(docPath, raw, readMs);
      },
      getAll: async <T = Record<string, unknown>>(...docPaths: string[]) => {
        assertNotTimedOut();
        if (hasStagedWrite) {
          throw new Error('Firestore transactions require all reads to be executed before all writes.');
        }
        const snaps: IDocumentSnapshot<T>[] = [];
        for (const p of docPaths) {
          snaps.push(await tx.get<T>(p));
        }
        return snaps;
      },
      create: (docPath, data) => {
        assertNotTimedOut();
        hasStagedWrite = true;
        pendingWrites.push({ kind: 'create', path: docPath, data: deepClone(data) });
      },
      set: (docPath, data, options) => {
        assertNotTimedOut();
        hasStagedWrite = true;
        pendingWrites.push({ kind: 'set', path: docPath, data: deepClone(data), merge: options?.merge });
      },
      update: (docPath, data) => {
        assertNotTimedOut();
        hasStagedWrite = true;
        pendingWrites.push({ kind: 'update', path: docPath, data: deepClone(data) });
      },
      delete: (docPath) => {
        assertNotTimedOut();
        hasStagedWrite = true;
        pendingWrites.push({ kind: 'delete', path: docPath });
      },
    };

    const executeTx = async (): Promise<TResult> => {
      try {
        const result = await updateFunction(tx);

        if (fault?.delayBeforeCommitMs && fault.delayBeforeCommitMs > 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, fault.delayBeforeCommitMs));
        }

        if (fault?.rejectBeforeCommitWithCode !== undefined) {
          const err = new Error(
            `Injected Firestore gRPC error ${fault.rejectBeforeCommitWithCode}`
          ) as Error & { code: number };
          err.code = fault.rejectBeforeCommitWithCode;
          throw err;
        }

        if (fault?.beforeCommitHook) {
          // Release locks temporarily ONLY if hook explicitly simulates expired lock + concurrent takeover
          await fault.beforeCommitHook();
        }

        // Optimistic/lock consistency verification: if another tx mutated a read doc while delayed, abort!
        for (const [path, snapJson] of readVersions.entries()) {
          const curRaw = this.docs.get(path);
          const curJson = curRaw ? JSON.stringify(curRaw) : '__MISSING__';
          if (curJson !== snapJson) {
            const err = new Error(`ABORTED: Document ${path} modified concurrently before commit`) as Error & {
              code: number;
            };
            err.code = 10;
            throw err;
          }
        }

        this.onCommitAttempt?.(pendingWrites);

        // Apply atomic writes
        if (pendingWrites.length > 0) {
          const stagedSnapshot = new Map(this.docs);
          for (const w of pendingWrites) {
            if (w.kind === 'create') {
              if (stagedSnapshot.has(w.path)) {
                const err = new Error(`ALREADY_EXISTS: ${w.path}`) as Error & { code: number };
                err.code = 6;
                throw err;
              }
              stagedSnapshot.set(w.path, deepClone(w.data!));
            } else if (w.kind === 'set') {
              if (w.merge && stagedSnapshot.has(w.path)) {
                stagedSnapshot.set(w.path, deepMergeFirestoreDoc(stagedSnapshot.get(w.path)!, w.data!));
              } else {
                stagedSnapshot.set(w.path, deepClone(w.data!));
              }
            } else if (w.kind === 'update') {
              const cur = stagedSnapshot.get(w.path);
              if (!cur) {
                const err = new Error(`NOT_FOUND: ${w.path}`) as Error & { code: number };
                err.code = 5;
                throw err;
              }
              stagedSnapshot.set(w.path, { ...cur, ...deepClone(w.data!) });
            } else if (w.kind === 'delete') {
              stagedSnapshot.delete(w.path);
            }
          }
          this.docs.clear();
          for (const [k, v] of stagedSnapshot.entries()) {
            this.docs.set(k, v);
          }
          this.commitCount += 1;
        }

        if (fault?.dropResponseAfterCommitWithCode !== undefined) {
          const err = new Error(
            `Injected lost network response AFTER commit (code=${fault.dropResponseAfterCommitWithCode})`
          ) as Error & { code: number };
          err.code = fault.dropResponseAfterCommitWithCode;
          throw err;
        }

        return result;
      } finally {
        for (const p of myLocks) {
          this.lockedPaths.delete(p);
        }
      }
    };

    if (timeoutMs === undefined) {
      return executeTx();
    }

    const txPromise = executeTx();
    txPromise.catch(() => {});

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new TransactionTimeoutError(timeoutMs, hasStagedWrite));
      }, timeoutMs);
    });

    try {
      return await Promise.race([txPromise, timeoutPromise]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  /**
   * Simulates Firestore server expiring a stalled transaction's locks after lock/idle timeout
   * so another instance can acquire the lease while the stalled RPC is still in flight.
   */
  forceReleaseLocksForSimulation(docPaths: string[]): void {
    for (const p of docPaths) {
      this.lockedPaths.delete(p);
    }
  }

  private makeSnapshot<T>(
    docPath: string,
    raw: Record<string, unknown> | undefined,
    readMs: number
  ): IDocumentSnapshot<T> {
    const id = docPath.split('/').pop() ?? docPath;
    const cloned = raw ? deepClone(raw) : undefined;
    return {
      id,
      path: docPath,
      exists: cloned !== undefined,
      readTime: { toMillis: () => readMs },
      data: () => cloned as T | undefined,
    };
  }
}
