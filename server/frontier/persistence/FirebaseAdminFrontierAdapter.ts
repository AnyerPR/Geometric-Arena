import type { Firestore, Transaction } from 'firebase-admin/firestore';
import {
  TransactionTimeoutError,
  type IDocumentSnapshot,
  type IFirestoreDatabase,
  type IQueryFilter,
  type IQueryOrder,
  type ITransaction,
} from '../types.ts';

/**
 * Production adapter over firebase-admin Firestore.
 *
 * CRITICAL (Rev2.8 + Rev3.1 A3):
 * 1. Always enforces `{ maxAttempts: 1 }` on `db.runTransaction` so @google-cloud/firestore
 *    NEVER enters its internal 30-90s `backoff.resetToMax()` sleep on RESOURCE_EXHAUSTED / 409.
 * 2. Enforces `options?.timeoutMs` with clean timer disposal and zero unhandled rejections.
 *    SDK LIMITATION DOCUMENTED: `@google-cloud/firestore`'s `db.runTransaction()` does not expose
 *    an AbortSignal to cancel an already-dispatched gRPC Commit RPC on the wire.
 *    MITIGATION:
 *    - Before any write is staged (`hasStagedWrite === false`), if the timeout expires, every
 *      subsequent `tx.create/set/update/delete` throws `TransactionTimeoutError` immediately so
 *      NO writes can ever be staged after the deadline.
 *    - Once `hasStagedWrite === true`, if the timeout expires while the Commit RPC is in flight,
 *      we reject with `TransactionTimeoutError(timeoutMs, true)` (ambiguousAfterStageWrites).
 *      `FrontierTransactionRunner` treats this as an ambiguous post-commit outcome, freezes the
 *      lease if local fence was crossed, and reconciles strictly via `applied_ops` (never assuming
 *      NOT_APPLIED and never confirming without ledger verification). Meanwhile, Firestore's own
 *      read-set concurrency lock on `worldHeader` aborts any delayed commit if a new host acquired
 *      `leaseEpoch + 1`.
 */
export class FirebaseAdminFrontierAdapter implements IFirestoreDatabase {
  private readonly db: Firestore;

  constructor(db: Firestore) {
    this.db = db;
  }

  async getDoc<T = Record<string, unknown>>(docPath: string): Promise<IDocumentSnapshot<T>> {
    const snap = await this.db.doc(docPath).get();
    return {
      id: snap.id,
      path: snap.ref.path,
      exists: snap.exists,
      readTime: snap.readTime,
      data: () => snap.data() as T | undefined,
    };
  }

  async queryCollection<T = Record<string, unknown>>(
    collectionPath: string,
    filters: IQueryFilter[],
    orderBy: IQueryOrder[] = [],
    limit?: number
  ): Promise<IDocumentSnapshot<T>[]> {
    let query: FirebaseFirestore.Query = this.db.collection(collectionPath);
    for (const f of filters) {
      query = query.where(f.field, f.op, f.value);
    }
    for (const o of orderBy) {
      query = query.orderBy(o.field, o.direction ?? 'asc');
    }
    if (limit !== undefined) {
      query = query.limit(limit);
    }
    const snap = await query.get();
    return snap.docs.map((doc) => ({
      id: doc.id,
      path: doc.ref.path,
      exists: doc.exists,
      readTime: doc.readTime,
      data: () => doc.data() as T | undefined,
    }));
  }

  async setDoc<T extends Record<string, unknown>>(
    docPath: string,
    data: T,
    options?: { merge?: boolean }
  ): Promise<void> {
    if (options?.merge) {
      await this.db.doc(docPath).set(data, { merge: true });
    } else {
      await this.db.doc(docPath).set(data);
    }
  }

  async updateDoc(docPath: string, data: Record<string, unknown>): Promise<void> {
    await this.db.doc(docPath).update(data);
  }

  async deleteDoc(docPath: string): Promise<void> {
    await this.db.doc(docPath).delete();
  }

  async runSingleAttemptTransaction<TResult>(
    updateFunction: (tx: ITransaction) => Promise<TResult>,
    options?: { timeoutMs?: number }
  ): Promise<TResult> {
    const timeoutMs = options?.timeoutMs;
    let timedOut = false;
    let hasStagedWrite = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const assertNotTimedOut = (): void => {
      if (timedOut) {
        throw new TransactionTimeoutError(timeoutMs ?? 0, hasStagedWrite);
      }
    };

    const txPromise = this.db.runTransaction(
      async (adminTx: Transaction) => {
        const wrappedTx: ITransaction = {
          get: async <T = Record<string, unknown>>(docPath: string) => {
            assertNotTimedOut();
            const snap = await adminTx.get(this.db.doc(docPath));
            assertNotTimedOut();
            return {
              id: snap.id,
              path: snap.ref.path,
              exists: snap.exists,
              readTime: snap.readTime,
              data: () => snap.data() as T | undefined,
            };
          },
          getAll: async <T = Record<string, unknown>>(...docPaths: string[]) => {
            assertNotTimedOut();
            if (docPaths.length === 0) return [];
            const refs = docPaths.map((p) => this.db.doc(p));
            const snaps = await adminTx.getAll(...refs);
            assertNotTimedOut();
            return snaps.map((snap) => ({
              id: snap.id,
              path: snap.ref.path,
              exists: snap.exists,
              readTime: snap.readTime,
              data: () => snap.data() as T | undefined,
            }));
          },
          create: (docPath, data) => {
            assertNotTimedOut();
            hasStagedWrite = true;
            adminTx.create(this.db.doc(docPath), data);
          },
          set: (docPath, data, setOpts) => {
            assertNotTimedOut();
            hasStagedWrite = true;
            if (setOpts?.merge) {
              adminTx.set(this.db.doc(docPath), data, { merge: true });
            } else {
              adminTx.set(this.db.doc(docPath), data);
            }
          },
          update: (docPath, data) => {
            assertNotTimedOut();
            hasStagedWrite = true;
            adminTx.update(this.db.doc(docPath), data);
          },
          delete: (docPath) => {
            assertNotTimedOut();
            hasStagedWrite = true;
            adminTx.delete(this.db.doc(docPath));
          },
        };
        const out = await updateFunction(wrappedTx);
        assertNotTimedOut();
        return out;
      },
      { maxAttempts: 1 }
    );

    if (timeoutMs === undefined || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      return txPromise;
    }

    // Prevent unhandledRejection if the underlying SDK promise rejects AFTER timeout fired
    txPromise.catch(() => {
      // Intentionally absorbed after caller already received TransactionTimeoutError
    });

    try {
      return await new Promise<TResult>((resolve, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new TransactionTimeoutError(timeoutMs, hasStagedWrite));
        }, timeoutMs);
        // Unref not required during active tx, always cleared in finally below
        txPromise.then(
          (val) => {
            if (!timedOut) resolve(val);
          },
          (err) => {
            if (!timedOut) reject(err);
          }
        );
      });
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    }
  }
}
