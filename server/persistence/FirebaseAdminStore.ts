/**
 * ETAPA 6 — CAPA DE PERSISTENCIA AUTORITATIVA CON FIREBASE ADMIN SDK (FIRESTORE SPARK)
 *
 * - Accede a Firestore EXCLUSIVAMENTE desde el servidor mediante `firebase-admin`.
 * - Nunca usa Firebase Authentication ni credenciales en el frontend.
 * - Garantiza unicidad atómica de correos y nombres de usuario mediante transacciones
 *   sobre las colecciones índice `/emails/{emailHash}` y `/usernames/{usernameLower}`.
 * - Garantiza guardado seguro de progreso con revisión monotónica (`saveRevision`),
 *   prevención de sobrescritura con datos antiguos y detección de cuota gratuita (`RESOURCE_EXHAUSTED`).
 * - Si aún no hay credenciales de Firebase en variables de entorno, arranca con
 *   `InMemoryAccountPersistenceStore` declarando honestamente `MEMORY_FALLBACK`.
 */

import {
  cert,
  getApp,
  getApps,
  initializeApp,
  type App as FirebaseAdminApp,
  type ServiceAccount,
} from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import {
  createInitialAccountProgress,
  normalizeAccountProgressDocument,
  type AccountProgressDocument,
  type AccountStorageMode,
  type PublicAccountProfile,
} from '../../shared/config/AccountSchemaConfig';

export interface StoredAccountRecord {
  readonly accountId: string;
  readonly username: string;
  readonly usernameLower: string;
  readonly email: string;
  readonly emailHash: string;
  readonly passwordHash: string;
  readonly emailVerified: boolean;
  readonly createdAtMs: number;
  readonly lastLoginAtMs: number;
  readonly updatedAtMs: number;
  readonly failedLoginCount: number;
  readonly lockedUntilMs: number;
}

export interface StoredSessionRecord {
  readonly sessionId: string;
  readonly accountId: string;
  readonly refreshTokenHash: string;
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
  readonly revokedAtMs: number;
  readonly userAgent: string;
}

export type AuthActionTokenKind = 'EMAIL_VERIFY' | 'PASSWORD_RESET';

export interface StoredAuthActionToken {
  readonly tokenHash: string;
  readonly kind: AuthActionTokenKind;
  readonly accountId: string;
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
  readonly usedAtMs: number;
}

export class StoreError extends Error {
  public readonly code:
    | 'EMAIL_TAKEN'
    | 'USERNAME_TAKEN'
    | 'NOT_FOUND'
    | 'CONFLICT'
    | 'QUOTA_EXCEEDED'
    | 'INTERNAL_ERROR';

  constructor(
    code:
      | 'EMAIL_TAKEN'
      | 'USERNAME_TAKEN'
      | 'NOT_FOUND'
      | 'CONFLICT'
      | 'QUOTA_EXCEEDED'
      | 'INTERNAL_ERROR',
    message: string
  ) {
    super(message);
    this.name = 'StoreError';
    this.code = code;
  }
}

export function toPublicAccountProfile(
  record: StoredAccountRecord
): PublicAccountProfile {
  return {
    accountId: record.accountId,
    username: record.username,
    usernameLower: record.usernameLower,
    email: record.email,
    emailVerified: record.emailVerified,
    createdAtMs: record.createdAtMs,
    lastLoginAtMs: record.lastLoginAtMs,
    updatedAtMs: record.updatedAtMs,
  };
}

export function isFirestoreQuotaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: unknown; message?: unknown };
  if (err.code === 8 || err.code === 'resource-exhausted' || err.code === 'RESOURCE_EXHAUSTED') {
    return true;
  }
  const msg = typeof err.message === 'string' ? err.message.toLowerCase() : '';
  return (
    msg.includes('resource_exhausted') ||
    msg.includes('quota exceeded') ||
    msg.includes('free daily')
  );
}

export interface IAccountPersistenceStore {
  readonly storageMode: AccountStorageMode;
  readonly firestoreConfigured: boolean;
  readonly persistenceNote: string;

  isUsernameTaken(usernameLower: string): Promise<boolean>;
  getAccountById(accountId: string): Promise<StoredAccountRecord | null>;
  getAccountByEmailHash(emailHash: string): Promise<StoredAccountRecord | null>;
  getAccountByUsernameLower(
    usernameLower: string
  ): Promise<StoredAccountRecord | null>;

  createAccountAtomic(
    record: StoredAccountRecord,
    initialProgress: AccountProgressDocument
  ): Promise<{
    account: StoredAccountRecord;
    progress: AccountProgressDocument;
  }>;

  updateAccountFields(
    accountId: string,
    patch: Partial<
      Pick<
        StoredAccountRecord,
        | 'passwordHash'
        | 'emailVerified'
        | 'lastLoginAtMs'
        | 'updatedAtMs'
        | 'failedLoginCount'
        | 'lockedUntilMs'
      >
    >
  ): Promise<StoredAccountRecord>;

  changeUsernameAtomic(
    accountId: string,
    newUsername: string,
    newUsernameLower: string,
    nowMs: number
  ): Promise<StoredAccountRecord>;

  getProgress(accountId: string): Promise<AccountProgressDocument | null>;

  saveProgressTransactional(
    accountId: string,
    mutator: (current: AccountProgressDocument) => AccountProgressDocument
  ): Promise<AccountProgressDocument>;

  createSession(session: StoredSessionRecord): Promise<void>;
  getSession(sessionId: string): Promise<StoredSessionRecord | null>;
  updateSession(
    sessionId: string,
    patch: Partial<
      Pick<StoredSessionRecord, 'refreshTokenHash' | 'expiresAtMs' | 'revokedAtMs'>
    >
  ): Promise<void>;
  revokeAllSessionsForAccount(accountId: string, revokedAtMs: number): Promise<void>;

  createActionToken(token: StoredAuthActionToken): Promise<void>;
  consumeActionTokenAtomic(
    tokenHash: string,
    expectedKind: AuthActionTokenKind,
    nowMs: number
  ): Promise<StoredAuthActionToken | null>;

  listRankingCandidates(maxRecords?: number): Promise<
    Array<{
      readonly account: PublicAccountProfile;
      readonly progress: AccountProgressDocument;
    }>
  >;
}

const COLLECTIONS = {
  ACCOUNTS: 'accounts',
  USERNAMES: 'usernames',
  EMAILS: 'emails',
  PROGRESS: 'account_progress',
  SESSIONS: 'sessions',
  AUTH_TOKENS: 'auth_tokens',
} as const;

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Implementación en memoria con semántica transaccional equivalente a Firestore.
 * Se usa cuando no hay credenciales de Firebase configuradas todavía y para pruebas automatizadas.
 */
export class InMemoryAccountPersistenceStore implements IAccountPersistenceStore {
  public readonly storageMode: AccountStorageMode = 'MEMORY_FALLBACK';
  public readonly firestoreConfigured: boolean = false;
  public readonly persistenceNote: string =
    'Firebase Firestore aún no está configurado en el servidor (faltan credenciales de cuenta de servicio en variables de entorno). Las cuentas operan en memoria local de esta instancia.';

  private readonly accounts = new Map<string, StoredAccountRecord>();
  private readonly usernames = new Map<string, string>(); // usernameLower -> accountId
  private readonly emails = new Map<string, string>(); // emailHash -> accountId
  private readonly progressByAccountId = new Map<string, AccountProgressDocument>();
  private readonly sessions = new Map<string, StoredSessionRecord>();
  private readonly actionTokens = new Map<string, StoredAuthActionToken>();

  public simulateQuotaExceeded: boolean = false;

  private guardQuota(): void {
    if (this.simulateQuotaExceeded) {
      throw new StoreError(
        'QUOTA_EXCEEDED',
        'Se alcanzó el límite gratuito diario de Firestore (plan Spark). El progreso en sesión sigue protegido localmente.'
      );
    }
  }

  public async isUsernameTaken(usernameLower: string): Promise<boolean> {
    this.guardQuota();
    return this.usernames.has(usernameLower);
  }

  public async getAccountById(
    accountId: string
  ): Promise<StoredAccountRecord | null> {
    this.guardQuota();
    const rec = this.accounts.get(accountId);
    return rec ? { ...rec } : null;
  }

  public async getAccountByEmailHash(
    emailHash: string
  ): Promise<StoredAccountRecord | null> {
    this.guardQuota();
    const accountId = this.emails.get(emailHash);
    if (!accountId) return null;
    const rec = this.accounts.get(accountId);
    return rec ? { ...rec } : null;
  }

  public async getAccountByUsernameLower(
    usernameLower: string
  ): Promise<StoredAccountRecord | null> {
    this.guardQuota();
    const accountId = this.usernames.get(usernameLower);
    if (!accountId) return null;
    const rec = this.accounts.get(accountId);
    return rec ? { ...rec } : null;
  }

  public async createAccountAtomic(
    record: StoredAccountRecord,
    initialProgress: AccountProgressDocument
  ): Promise<{
    account: StoredAccountRecord;
    progress: AccountProgressDocument;
  }> {
    this.guardQuota();
    if (this.emails.has(record.emailHash)) {
      throw new StoreError(
        'EMAIL_TAKEN',
        'Ya existe una cuenta registrada con ese correo electrónico.'
      );
    }
    if (this.usernames.has(record.usernameLower)) {
      throw new StoreError(
        'USERNAME_TAKEN',
        'Ese nombre de usuario ya está en uso.'
      );
    }

    const storedAccount = { ...record };
    const storedProgress = deepClone(initialProgress);
    this.emails.set(record.emailHash, record.accountId);
    this.usernames.set(record.usernameLower, record.accountId);
    this.accounts.set(record.accountId, storedAccount);
    this.progressByAccountId.set(record.accountId, storedProgress);

    return {
      account: { ...storedAccount },
      progress: deepClone(storedProgress),
    };
  }

  public async updateAccountFields(
    accountId: string,
    patch: Partial<
      Pick<
        StoredAccountRecord,
        | 'passwordHash'
        | 'emailVerified'
        | 'lastLoginAtMs'
        | 'updatedAtMs'
        | 'failedLoginCount'
        | 'lockedUntilMs'
      >
    >
  ): Promise<StoredAccountRecord> {
    this.guardQuota();
    const existing = this.accounts.get(accountId);
    if (!existing) {
      throw new StoreError('NOT_FOUND', 'Cuenta no encontrada.');
    }
    const next: StoredAccountRecord = {
      ...existing,
      ...patch,
    };
    this.accounts.set(accountId, next);
    return { ...next };
  }

  public async changeUsernameAtomic(
    accountId: string,
    newUsername: string,
    newUsernameLower: string,
    nowMs: number
  ): Promise<StoredAccountRecord> {
    this.guardQuota();
    const existing = this.accounts.get(accountId);
    if (!existing) {
      throw new StoreError('NOT_FOUND', 'Cuenta no encontrada.');
    }
    if (existing.usernameLower !== newUsernameLower) {
      const currentOwner = this.usernames.get(newUsernameLower);
      if (currentOwner && currentOwner !== accountId) {
        throw new StoreError(
          'USERNAME_TAKEN',
          'Ese nombre de usuario ya está ocupado.'
        );
      }
      this.usernames.delete(existing.usernameLower);
      this.usernames.set(newUsernameLower, accountId);
    }
    const next: StoredAccountRecord = {
      ...existing,
      username: newUsername,
      usernameLower: newUsernameLower,
      updatedAtMs: nowMs,
    };
    this.accounts.set(accountId, next);
    return { ...next };
  }

  public async getProgress(
    accountId: string
  ): Promise<AccountProgressDocument | null> {
    this.guardQuota();
    const existing = this.progressByAccountId.get(accountId);
    return existing
      ? normalizeAccountProgressDocument(deepClone(existing), accountId)
      : null;
  }

  public async saveProgressTransactional(
    accountId: string,
    mutator: (current: AccountProgressDocument) => AccountProgressDocument
  ): Promise<AccountProgressDocument> {
    this.guardQuota();
    if (!this.accounts.has(accountId)) {
      throw new StoreError('NOT_FOUND', 'Cuenta no encontrada.');
    }
    const rawCurrent = this.progressByAccountId.get(accountId);
    const current = rawCurrent
      ? normalizeAccountProgressDocument(deepClone(rawCurrent), accountId)
      : createInitialAccountProgress(accountId, Date.now());
    const next = mutator(deepClone(current));
    if (next.saveRevision < current.saveRevision) {
      throw new StoreError(
        'CONFLICT',
        'Se bloqueó la sobrescritura con una revisión de guardado más antigua.'
      );
    }
    const finalized: AccountProgressDocument = normalizeAccountProgressDocument(
      {
        ...deepClone(next),
        accountId,
        saveRevision: Math.max(current.saveRevision + 1, next.saveRevision),
        updatedAtMs: Math.max(current.updatedAtMs, next.updatedAtMs),
      },
      accountId
    );
    this.progressByAccountId.set(accountId, finalized);
    return deepClone(finalized);
  }

  public async createSession(session: StoredSessionRecord): Promise<void> {
    this.guardQuota();
    this.sessions.set(session.sessionId, { ...session });
  }

  public async getSession(
    sessionId: string
  ): Promise<StoredSessionRecord | null> {
    this.guardQuota();
    const s = this.sessions.get(sessionId);
    return s ? { ...s } : null;
  }

  public async updateSession(
    sessionId: string,
    patch: Partial<
      Pick<StoredSessionRecord, 'refreshTokenHash' | 'expiresAtMs' | 'revokedAtMs'>
    >
  ): Promise<void> {
    this.guardQuota();
    const existing = this.sessions.get(sessionId);
    if (!existing) return;
    this.sessions.set(sessionId, { ...existing, ...patch });
  }

  public async revokeAllSessionsForAccount(
    accountId: string,
    revokedAtMs: number
  ): Promise<void> {
    this.guardQuota();
    this.sessions.forEach((sess, id) => {
      if (sess.accountId === accountId && sess.revokedAtMs === 0) {
        this.sessions.set(id, { ...sess, revokedAtMs });
      }
    });
  }

  public async createActionToken(token: StoredAuthActionToken): Promise<void> {
    this.guardQuota();
    this.actionTokens.set(token.tokenHash, { ...token });
  }

  public async consumeActionTokenAtomic(
    tokenHash: string,
    expectedKind: AuthActionTokenKind,
    nowMs: number
  ): Promise<StoredAuthActionToken | null> {
    this.guardQuota();
    const token = this.actionTokens.get(tokenHash);
    if (!token) return null;
    if (token.kind !== expectedKind) return null;
    if (token.usedAtMs > 0 || token.expiresAtMs < nowMs) return null;
    const consumed: StoredAuthActionToken = { ...token, usedAtMs: nowMs };
    this.actionTokens.set(tokenHash, consumed);
    return { ...consumed };
  }

  public async listRankingCandidates(maxRecords: number = 150): Promise<
    Array<{
      readonly account: PublicAccountProfile;
      readonly progress: AccountProgressDocument;
    }>
  > {
    this.guardQuota();
    const boundedMax = Math.max(1, Math.min(250, Math.floor(maxRecords)));
    const results: Array<{
      readonly account: PublicAccountProfile;
      readonly progress: AccountProgressDocument;
    }> = [];
    for (const record of this.accounts.values()) {
      const rawProgress = this.progressByAccountId.get(record.accountId);
      const progress = rawProgress
        ? normalizeAccountProgressDocument(deepClone(rawProgress), record.accountId)
        : createInitialAccountProgress(record.accountId, record.createdAtMs);
      results.push({
        account: toPublicAccountProfile(record),
        progress,
      });
      if (results.length >= boundedMax) break;
    }
    return results;
  }

  /** Utilidad para pruebas de reinicio de servidor / recuperación en otro dispositivo. */
  public exportSerializedSnapshot(): string {
    return JSON.stringify({
      accounts: Array.from(this.accounts.entries()),
      usernames: Array.from(this.usernames.entries()),
      emails: Array.from(this.emails.entries()),
      progress: Array.from(this.progressByAccountId.entries()),
      sessions: Array.from(this.sessions.entries()),
      actionTokens: Array.from(this.actionTokens.entries()),
    });
  }

  public importSerializedSnapshot(serialized: string): void {
    const parsed = JSON.parse(serialized) as {
      accounts: [string, StoredAccountRecord][];
      usernames: [string, string][];
      emails: [string, string][];
      progress: [string, AccountProgressDocument][];
      sessions: [string, StoredSessionRecord][];
      actionTokens: [string, StoredAuthActionToken][];
    };
    this.accounts.clear();
    this.usernames.clear();
    this.emails.clear();
    this.progressByAccountId.clear();
    this.sessions.clear();
    this.actionTokens.clear();
    for (const [k, v] of parsed.accounts ?? []) this.accounts.set(k, v);
    for (const [k, v] of parsed.usernames ?? []) this.usernames.set(k, v);
    for (const [k, v] of parsed.emails ?? []) this.emails.set(k, v);
    for (const [k, v] of parsed.progress ?? [])
      this.progressByAccountId.set(k, v);
    for (const [k, v] of parsed.sessions ?? []) this.sessions.set(k, v);
    for (const [k, v] of parsed.actionTokens ?? []) this.actionTokens.set(k, v);
  }
}

/**
 * Implementación real sobre Firebase Firestore (plan gratuito Spark) usando
 * Firebase Admin SDK exclusivamente en el servidor.
 */
export class FirestoreAdminPersistenceStore implements IAccountPersistenceStore {
  public readonly storageMode: AccountStorageMode = 'FIRESTORE_ACTIVE';
  public readonly firestoreConfigured: boolean = true;
  public readonly persistenceNote: string =
    'Conectado a Firebase Firestore (Admin SDK en servidor). Progreso permanente activo.';

  private readonly db: Firestore;

  constructor(db: Firestore) {
    this.db = db;
  }

  private wrapError(error: unknown): never {
    if (error instanceof StoreError) throw error;
    if (isFirestoreQuotaError(error)) {
      throw new StoreError(
        'QUOTA_EXCEEDED',
        'Se alcanzó temporalmente el límite gratuito diario de Firestore (plan Spark). Inténtalo de nuevo tras el reinicio diario.'
      );
    }
    throw new StoreError(
      'INTERNAL_ERROR',
      'Error de acceso al almacenamiento permanente de Firestore.'
    );
  }

  public async isUsernameTaken(usernameLower: string): Promise<boolean> {
    try {
      const snap = await this.db
        .collection(COLLECTIONS.USERNAMES)
        .doc(usernameLower)
        .get();
      return snap.exists;
    } catch (err) {
      this.wrapError(err);
    }
  }

  public async getAccountById(
    accountId: string
  ): Promise<StoredAccountRecord | null> {
    try {
      const snap = await this.db
        .collection(COLLECTIONS.ACCOUNTS)
        .doc(accountId)
        .get();
      if (!snap.exists) return null;
      return snap.data() as StoredAccountRecord;
    } catch (err) {
      this.wrapError(err);
    }
  }

  public async getAccountByEmailHash(
    emailHash: string
  ): Promise<StoredAccountRecord | null> {
    try {
      const idxSnap = await this.db
        .collection(COLLECTIONS.EMAILS)
        .doc(emailHash)
        .get();
      if (!idxSnap.exists) return null;
      const accountId = (idxSnap.data() as { accountId?: string })?.accountId;
      if (!accountId) return null;
      return this.getAccountById(accountId);
    } catch (err) {
      this.wrapError(err);
    }
  }

  public async getAccountByUsernameLower(
    usernameLower: string
  ): Promise<StoredAccountRecord | null> {
    try {
      const idxSnap = await this.db
        .collection(COLLECTIONS.USERNAMES)
        .doc(usernameLower)
        .get();
      if (!idxSnap.exists) return null;
      const accountId = (idxSnap.data() as { accountId?: string })?.accountId;
      if (!accountId) return null;
      return this.getAccountById(accountId);
    } catch (err) {
      this.wrapError(err);
    }
  }

  public async createAccountAtomic(
    record: StoredAccountRecord,
    initialProgress: AccountProgressDocument
  ): Promise<{
    account: StoredAccountRecord;
    progress: AccountProgressDocument;
  }> {
    try {
      await this.db.runTransaction(async (tx) => {
        const emailRef = this.db
          .collection(COLLECTIONS.EMAILS)
          .doc(record.emailHash);
        const usernameRef = this.db
          .collection(COLLECTIONS.USERNAMES)
          .doc(record.usernameLower);
        const accountRef = this.db
          .collection(COLLECTIONS.ACCOUNTS)
          .doc(record.accountId);
        const progressRef = this.db
          .collection(COLLECTIONS.PROGRESS)
          .doc(record.accountId);

        const [emailSnap, usernameSnap] = await Promise.all([
          tx.get(emailRef),
          tx.get(usernameRef),
        ]);

        if (emailSnap.exists) {
          throw new StoreError(
            'EMAIL_TAKEN',
            'Ya existe una cuenta registrada con ese correo electrónico.'
          );
        }
        if (usernameSnap.exists) {
          throw new StoreError(
            'USERNAME_TAKEN',
            'Ese nombre de usuario ya está en uso.'
          );
        }

        tx.create(emailRef, {
          accountId: record.accountId,
          createdAtMs: record.createdAtMs,
        });
        tx.create(usernameRef, {
          accountId: record.accountId,
          username: record.username,
          createdAtMs: record.createdAtMs,
        });
        tx.create(accountRef, deepClone(record));
        tx.create(progressRef, deepClone(initialProgress));
      });

      return {
        account: { ...record },
        progress: deepClone(initialProgress),
      };
    } catch (err) {
      this.wrapError(err);
    }
  }

  public async updateAccountFields(
    accountId: string,
    patch: Partial<
      Pick<
        StoredAccountRecord,
        | 'passwordHash'
        | 'emailVerified'
        | 'lastLoginAtMs'
        | 'updatedAtMs'
        | 'failedLoginCount'
        | 'lockedUntilMs'
      >
    >
  ): Promise<StoredAccountRecord> {
    try {
      return await this.db.runTransaction(async (tx) => {
        const ref = this.db.collection(COLLECTIONS.ACCOUNTS).doc(accountId);
        const snap = await tx.get(ref);
        if (!snap.exists) {
          throw new StoreError('NOT_FOUND', 'Cuenta no encontrada.');
        }
        const current = snap.data() as StoredAccountRecord;
        const next: StoredAccountRecord = { ...current, ...patch };
        tx.update(ref, patch as Record<string, unknown>);
        return next;
      });
    } catch (err) {
      this.wrapError(err);
    }
  }

  public async changeUsernameAtomic(
    accountId: string,
    newUsername: string,
    newUsernameLower: string,
    nowMs: number
  ): Promise<StoredAccountRecord> {
    try {
      return await this.db.runTransaction(async (tx) => {
        const accountRef = this.db
          .collection(COLLECTIONS.ACCOUNTS)
          .doc(accountId);
        const accountSnap = await tx.get(accountRef);
        if (!accountSnap.exists) {
          throw new StoreError('NOT_FOUND', 'Cuenta no encontrada.');
        }
        const current = accountSnap.data() as StoredAccountRecord;

        if (current.usernameLower !== newUsernameLower) {
          const newUserRef = this.db
            .collection(COLLECTIONS.USERNAMES)
            .doc(newUsernameLower);
          const newUserSnap = await tx.get(newUserRef);
          if (newUserSnap.exists) {
            const owner = (newUserSnap.data() as { accountId?: string })
              ?.accountId;
            if (owner && owner !== accountId) {
              throw new StoreError(
                'USERNAME_TAKEN',
                'Ese nombre de usuario ya está ocupado.'
              );
            }
          }
          const oldUserRef = this.db
            .collection(COLLECTIONS.USERNAMES)
            .doc(current.usernameLower);
          tx.delete(oldUserRef);
          tx.set(newUserRef, {
            accountId,
            username: newUsername,
            createdAtMs: nowMs,
          });
        }

        const next: StoredAccountRecord = {
          ...current,
          username: newUsername,
          usernameLower: newUsernameLower,
          updatedAtMs: nowMs,
        };
        tx.update(accountRef, {
          username: newUsername,
          usernameLower: newUsernameLower,
          updatedAtMs: nowMs,
        });
        return next;
      });
    } catch (err) {
      this.wrapError(err);
    }
  }

  public async getProgress(
    accountId: string
  ): Promise<AccountProgressDocument | null> {
    try {
      const snap = await this.db
        .collection(COLLECTIONS.PROGRESS)
        .doc(accountId)
        .get();
      if (!snap.exists) return null;
      return normalizeAccountProgressDocument(
        snap.data() as Partial<AccountProgressDocument>,
        accountId
      );
    } catch (err) {
      this.wrapError(err);
    }
  }

  public async saveProgressTransactional(
    accountId: string,
    mutator: (current: AccountProgressDocument) => AccountProgressDocument
  ): Promise<AccountProgressDocument> {
    try {
      return await this.db.runTransaction(async (tx) => {
        const ref = this.db.collection(COLLECTIONS.PROGRESS).doc(accountId);
        const snap = await tx.get(ref);
        const current: AccountProgressDocument = snap.exists
          ? normalizeAccountProgressDocument(
              snap.data() as Partial<AccountProgressDocument>,
              accountId
            )
          : createInitialAccountProgress(accountId, Date.now());
        const next = mutator(deepClone(current));
        if (next.saveRevision < current.saveRevision) {
          throw new StoreError(
            'CONFLICT',
            'Se bloqueó la sobrescritura con una revisión de guardado más antigua.'
          );
        }
        const finalized: AccountProgressDocument =
          normalizeAccountProgressDocument(
            {
              ...deepClone(next),
              accountId,
              saveRevision: Math.max(current.saveRevision + 1, next.saveRevision),
              updatedAtMs: Math.max(current.updatedAtMs, next.updatedAtMs),
            },
            accountId
          );
        tx.set(ref, finalized);
        return finalized;
      });
    } catch (err) {
      this.wrapError(err);
    }
  }

  public async createSession(session: StoredSessionRecord): Promise<void> {
    try {
      await this.db
        .collection(COLLECTIONS.SESSIONS)
        .doc(session.sessionId)
        .set(deepClone(session));
    } catch (err) {
      this.wrapError(err);
    }
  }

  public async getSession(
    sessionId: string
  ): Promise<StoredSessionRecord | null> {
    try {
      const snap = await this.db
        .collection(COLLECTIONS.SESSIONS)
        .doc(sessionId)
        .get();
      if (!snap.exists) return null;
      return snap.data() as StoredSessionRecord;
    } catch (err) {
      this.wrapError(err);
    }
  }

  public async updateSession(
    sessionId: string,
    patch: Partial<
      Pick<StoredSessionRecord, 'refreshTokenHash' | 'expiresAtMs' | 'revokedAtMs'>
    >
  ): Promise<void> {
    try {
      await this.db
        .collection(COLLECTIONS.SESSIONS)
        .doc(sessionId)
        .update(patch as Record<string, unknown>);
    } catch (err) {
      this.wrapError(err);
    }
  }

  public async revokeAllSessionsForAccount(
    accountId: string,
    revokedAtMs: number
  ): Promise<void> {
    try {
      const snap = await this.db
        .collection(COLLECTIONS.SESSIONS)
        .where('accountId', '==', accountId)
        .limit(50)
        .get();
      if (snap.empty) return;
      const batch = this.db.batch();
      snap.docs.forEach((doc) => {
        const data = doc.data() as StoredSessionRecord;
        if (data.revokedAtMs === 0) {
          batch.update(doc.ref, { revokedAtMs });
        }
      });
      await batch.commit();
    } catch (err) {
      this.wrapError(err);
    }
  }

  public async createActionToken(token: StoredAuthActionToken): Promise<void> {
    try {
      await this.db
        .collection(COLLECTIONS.AUTH_TOKENS)
        .doc(token.tokenHash)
        .set(deepClone(token));
    } catch (err) {
      this.wrapError(err);
    }
  }

  public async consumeActionTokenAtomic(
    tokenHash: string,
    expectedKind: AuthActionTokenKind,
    nowMs: number
  ): Promise<StoredAuthActionToken | null> {
    try {
      return await this.db.runTransaction(async (tx) => {
        const ref = this.db.collection(COLLECTIONS.AUTH_TOKENS).doc(tokenHash);
        const snap = await tx.get(ref);
        if (!snap.exists) return null;
        const token = snap.data() as StoredAuthActionToken;
        if (token.kind !== expectedKind) return null;
        if (token.usedAtMs > 0 || token.expiresAtMs < nowMs) return null;
        tx.update(ref, { usedAtMs: nowMs });
        return { ...token, usedAtMs: nowMs };
      });
    } catch (err) {
      this.wrapError(err);
    }
  }

  public async listRankingCandidates(maxRecords: number = 120): Promise<
    Array<{
      readonly account: PublicAccountProfile;
      readonly progress: AccountProgressDocument;
    }>
  > {
    try {
      const boundedMax = Math.max(1, Math.min(150, Math.floor(maxRecords)));
      const [accountsSnap, progressSnap] = await Promise.all([
        this.db.collection(COLLECTIONS.ACCOUNTS).limit(boundedMax).get(),
        this.db.collection(COLLECTIONS.PROGRESS).limit(boundedMax).get(),
      ]);

      const progressMap = new Map<string, AccountProgressDocument>();
      progressSnap.docs.forEach((doc) => {
        progressMap.set(
          doc.id,
          normalizeAccountProgressDocument(
            doc.data() as Partial<AccountProgressDocument>,
            doc.id
          )
        );
      });

      const results: Array<{
        readonly account: PublicAccountProfile;
        readonly progress: AccountProgressDocument;
      }> = [];
      accountsSnap.docs.forEach((doc) => {
        const rec = doc.data() as StoredAccountRecord;
        if (!rec || !rec.accountId || !rec.username) return;
        const progress =
          progressMap.get(rec.accountId) ??
          createInitialAccountProgress(rec.accountId, rec.createdAtMs || Date.now());
        results.push({
          account: toPublicAccountProfile(rec),
          progress,
        });
      });

      return results;
    } catch (err) {
      this.wrapError(err);
    }
  }
}

function parseServiceAccountFromEnv(): {
  serviceAccount: ServiceAccount;
  projectId: string;
} | null {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as {
        project_id?: string;
        projectId?: string;
        client_email?: string;
        clientEmail?: string;
        private_key?: string;
        privateKey?: string;
      };
      const projectId = (parsed.project_id ?? parsed.projectId ?? '').trim();
      const clientEmail = (parsed.client_email ?? parsed.clientEmail ?? '').trim();
      const privateKey = (parsed.private_key ?? parsed.privateKey ?? '')
        .replace(/\\n/g, '\n')
        .trim();
      if (projectId && clientEmail && privateKey) {
        return {
          projectId,
          serviceAccount: { projectId, clientEmail, privateKey },
        };
      }
    } catch {
      console.warn(
        '[Stage6 Firebase] FIREBASE_SERVICE_ACCOUNT_JSON no es un JSON válido.'
      );
    }
  }

  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() ?? '';
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim() ?? '';
  const rawKey = process.env.FIREBASE_PRIVATE_KEY?.trim() ?? '';
  if (projectId && clientEmail && rawKey) {
    const privateKey = rawKey.replace(/\\n/g, '\n');
    return {
      projectId,
      serviceAccount: { projectId, clientEmail, privateKey },
    };
  }

  return null;
}

/**
 * Inicializa el almacén de persistencia de cuentas a partir de las variables de entorno del servidor.
 * Nunca requiere Firebase Authentication ni credenciales en el frontend.
 */
export function createAccountPersistenceStoreFromEnv(): IAccountPersistenceStore {
  const parsed = parseServiceAccountFromEnv();
  if (!parsed) {
    console.log(
      '[Stage6 Accounts] Credenciales de Firebase Admin no configuradas; iniciando en modo MEMORY_FALLBACK.'
    );
    return new InMemoryAccountPersistenceStore();
  }

  try {
    const appName = 'geometric-arena-stage6-admin';
    const existing = getApps().find((a) => a.name === appName);
    const app: FirebaseAdminApp = existing
      ? getApp(appName)
      : initializeApp(
          {
            credential: cert(parsed.serviceAccount),
            projectId: parsed.projectId,
          },
          appName
        );

    const databaseId = process.env.FIREBASE_DATABASE_ID?.trim();
    const db: Firestore =
      databaseId && databaseId !== '(default)'
        ? getFirestore(app, databaseId)
        : getFirestore(app);

    db.settings({ ignoreUndefinedProperties: true });
    console.log(
      `[Stage6 Accounts] Firebase Admin Firestore inicializado para proyecto "${parsed.projectId}"${databaseId ? ` (DB: ${databaseId})` : ''}.`
    );
    return new FirestoreAdminPersistenceStore(db);
  } catch (err) {
    console.error(
      '[Stage6 Accounts] Error al inicializar Firebase Admin SDK; usando MEMORY_FALLBACK:',
      err instanceof Error ? err.message : String(err)
    );
    return new InMemoryAccountPersistenceStore();
  }
}
