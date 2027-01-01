/**
 * GEOMETRIC ARENA: FRONTIER — Real IndexedDB Offline World Persistence Service
 *
 * Guarantees:
 * - Real W3C IndexedDB storage (`worlds` + normalized `world_chunks` + `meta` stores).
 * - Schema versioning & real lossless migration (`v1 -> v2`) inside `onupgradeneeded`.
 * - Single atomic `readwrite` transaction for world + modified chunk overlays.
 * - Transactional monotonic `worldRevision` CAS guard preventing stale/older writes from
 *   overwriting newer revisions.
 * - Never resolves a save until IndexedDB `tx.oncomplete` confirms durability.
 * - Strict validation on read & write; corrupt records are isolated so other worlds remain intact.
 * - Clean, sanitized user-facing error handling for unavailable, blocked, or quota-exceeded IDB.
 * - Zero Firebase, Firestore, WAL, R2, GCS, or network calls.
 */

import {
  FRONTIER_OFFLINE_DB_NAME,
  FRONTIER_OFFLINE_DB_VERSION,
  FRONTIER_OFFLINE_GENERATOR_VERSION,
  FRONTIER_OFFLINE_WORLD_SCHEMA_VERSION,
  FrontierOfflinePersistenceError,
  StaleWorldRevisionError,
  assertValidOfflineWorldId,
  cloneOfflineWorldBundle,
  cloneOfflineWorldDocument,
  clonePersistentChunkOverlay,
  createInitialOfflineWorldDocument,
  deriveOfflineSeedMaterial,
  formatChunkKey,
  getOfflineWorldBounds,
  hasPersistentOverlayModifications,
  isValidWorldPreset,
  toOfflineWorldSummary,
  validateOfflineWorldDocument,
  validatePersistedChunkOverlay,
  type CreateOfflineWorldInput,
  type FrontierCorruptWorldNotice,
  type FrontierOfflineChunkRecord,
  type FrontierOfflineWorldBundle,
  type FrontierOfflineWorldDocument,
  type FrontierOfflineWorldSummary,
  type FrontierWorldPreset,
  type ListOfflineWorldsResult,
  type PersistentChunkOverlay,
  type SaveOfflineWorldOptions,
  type SaveOfflineWorldResult,
} from './FrontierOfflineTypes';

export const FRONTIER_OFFLINE_STORES = {
  WORLDS: 'worlds',
  WORLD_CHUNKS: 'world_chunks',
  META: 'meta',
} as const;

export const FRONTIER_OFFLINE_INDEXES = {
  WORLDS_BY_UPDATED_AT: 'by_updatedAtMs',
  CHUNKS_BY_WORLD_ID: 'by_worldId',
} as const;

export interface IndexedDBRequestLike<T = unknown> {
  readonly result: T;
  readonly error: { readonly name?: string; readonly message?: string } | null;
  onsuccess: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

export interface IndexedDBCursorLike {
  readonly key: unknown;
  readonly primaryKey: unknown;
  readonly value: unknown;
  update(value: unknown): IndexedDBRequestLike;
  continue(): void;
}

export interface IndexedDBIndexLike {
  getAll(query?: unknown): IndexedDBRequestLike<unknown[]>;
  getAllKeys(query?: unknown): IndexedDBRequestLike<unknown[]>;
  openKeyCursor(query?: unknown): IndexedDBRequestLike<IndexedDBCursorLike | null>;
}

export interface IndexedDBObjectStoreLike {
  readonly indexNames: { contains(name: string): boolean };
  createIndex(name: string, keyPath: string | string[], options?: { unique?: boolean }): IndexedDBIndexLike;
  index(name: string): IndexedDBIndexLike;
  add(value: unknown): IndexedDBRequestLike;
  put(value: unknown): IndexedDBRequestLike;
  get(key: unknown): IndexedDBRequestLike;
  getKey(key: unknown): IndexedDBRequestLike;
  delete(key: unknown): IndexedDBRequestLike;
  openCursor(query?: unknown): IndexedDBRequestLike<IndexedDBCursorLike | null>;
}

export interface IndexedDBTransactionLike {
  readonly error: { readonly name?: string; readonly message?: string } | null;
  objectStore(name: string): IndexedDBObjectStoreLike;
  abort(): void;
  oncomplete: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onabort: ((ev: unknown) => void) | null;
}

export interface IndexedDBDatabaseLike {
  readonly name: string;
  readonly version: number;
  readonly objectStoreNames: ArrayLike<string> & { contains(name: string): boolean };
  createObjectStore(name: string, options?: { keyPath?: string | string[] }): IndexedDBObjectStoreLike;
  transaction(storeNames: string | string[], mode?: 'readonly' | 'readwrite'): IndexedDBTransactionLike;
  close(): void;
  onversionchange: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
}

export interface IndexedDBVersionChangeEventLike {
  readonly oldVersion: number;
  readonly newVersion: number | null;
}

export interface IndexedDBOpenRequestLike extends IndexedDBRequestLike<IndexedDBDatabaseLike> {
  readonly transaction: IndexedDBTransactionLike | null;
  onblocked: ((ev: unknown) => void) | null;
  onupgradeneeded: ((ev: IndexedDBVersionChangeEventLike) => void) | null;
}

export interface IndexedDBFactoryLike {
  open(name: string, version?: number): IndexedDBOpenRequestLike;
}

export interface FrontierOfflinePersistenceOptions {
  /** Custom IndexedDB factory (defaults to globalThis.indexedDB; injectable for real IndexedDB tests). */
  readonly indexedDBFactory?: IndexedDBFactoryLike | null;
  readonly dbName?: string;
  readonly dbVersion?: number;
  readonly nowMs?: () => number;
  /** Optional open blocked timeout in ms (default 6000ms). */
  readonly blockedTimeoutMs?: number;
}

export interface FrontierOfflineSchemaInfo {
  readonly dbName: string;
  readonly dbVersion: number;
  readonly objectStores: string[];
  readonly metaRecord: Record<string, unknown> | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractDomErrorName(err: unknown): string {
  if (err && typeof err === 'object' && 'name' in err && typeof (err as { name: unknown }).name === 'string') {
    return (err as { name: string }).name;
  }
  return 'UnknownError';
}

function mapIdbTransactionError(
  err: unknown,
  context: string
): FrontierOfflinePersistenceError {
  if (err instanceof FrontierOfflinePersistenceError) {
    return err;
  }
  const errName = extractDomErrorName(err);
  if (errName === 'QuotaExceededError') {
    return new FrontierOfflinePersistenceError(
      'IDB_QUOTA_EXCEEDED',
      `IndexedDB quota exceeded during ${context}`,
      'Espacio de almacenamiento local insuficiente en el navegador. Libera espacio o elimina mundos antiguos.',
      true
    );
  }
  if (errName === 'SecurityError' || errName === 'InvalidStateError') {
    return new FrontierOfflinePersistenceError(
      'IDB_UNAVAILABLE',
      `IndexedDB unavailable or restricted during ${context} (${errName})`,
      'El almacenamiento local del navegador no está disponible en este contexto (por ejemplo, modo privado restringido).',
      false
    );
  }
  return new FrontierOfflinePersistenceError(
    'IDB_TX_FAILED',
    `IndexedDB transaction failed during ${context} (${errName})`,
    'No se pudo completar la operación en el almacenamiento local. Los cambios pendientes se conservan para reintentar.',
    true
  );
}

/**
 * Pure v1 -> v2 record migrator run inside IndexedDB `onupgradeneeded`.
 * Preserves seed, resources, structures, colony state, and extracts embedded modifiedChunks
 * into normalized `world_chunks` records.
 */
function upgradeLegacyV1WorldRecord(raw: unknown): {
  world: FrontierOfflineWorldDocument;
  extractedChunks: FrontierOfflineChunkRecord[];
} {
  if (!isRecord(raw) || typeof raw.worldId !== 'string') {
    throw new Error('Not a valid v1 world object');
  }
  const worldId = assertValidOfflineWorldId(raw.worldId);
  const name =
    typeof raw.name === 'string' && raw.name.trim().length > 0
      ? raw.name.trim().slice(0, 80)
      : `Mundo ${worldId.slice(0, 8)}`;

  const rawSeed =
    typeof raw.seed === 'string' || typeof raw.seed === 'number' ? raw.seed : '';
  const seedMaterial = deriveOfflineSeedMaterial(rawSeed);
  const preset: FrontierWorldPreset = isValidWorldPreset(raw.preset) ? raw.preset : 'STANDARD';
  const bounds = getOfflineWorldBounds(preset);

  const createdAtMs =
    typeof raw.createdAtMs === 'number' && Number.isFinite(raw.createdAtMs) && raw.createdAtMs >= 0
      ? raw.createdAtMs
      : Date.now();
  const updatedAtMs =
    typeof raw.updatedAtMs === 'number' && Number.isFinite(raw.updatedAtMs) && raw.updatedAtMs >= 0
      ? raw.updatedAtMs
      : createdAtMs;
  const lastPlayedAtMs =
    typeof raw.lastPlayedAtMs === 'number' &&
    Number.isFinite(raw.lastPlayedAtMs) &&
    raw.lastPlayedAtMs >= 0
      ? raw.lastPlayedAtMs
      : updatedAtMs;
  const worldRevision =
    typeof raw.worldRevision === 'number' &&
    Number.isInteger(raw.worldRevision) &&
    raw.worldRevision >= 1
      ? raw.worldRevision
      : 1;

  const rawColony = isRecord(raw.colony) ? raw.colony : {};
  const rawCorePos = isRecord(rawColony.corePosition) ? rawColony.corePosition : {};
  const coreX = typeof rawCorePos.x === 'number' && Number.isFinite(rawCorePos.x) ? rawCorePos.x : 0;
  const coreY = typeof rawCorePos.y === 'number' && Number.isFinite(rawCorePos.y) ? rawCorePos.y : 0;
  const coreChunkKey =
    typeof rawColony.coreChunkKey === 'string' ? rawColony.coreChunkKey : '0,0';
  const colonyStatus =
    rawColony.status === 'OPERATIONAL' ||
    rawColony.status === 'DAMAGED' ||
    rawColony.status === 'CRITICAL'
      ? rawColony.status
      : 'OPERATIONAL';

  const rawRes = isRecord(raw.resources) ? raw.resources : {};
  const numOr = (val: unknown, fallback: number) =>
    typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : fallback;

  const extractedChunks: FrontierOfflineChunkRecord[] = [];
  if (isRecord(raw.modifiedChunks)) {
    for (const [ck, ovRaw] of Object.entries(raw.modifiedChunks)) {
      const validated = validatePersistedChunkOverlay(ovRaw, ck, bounds, 'CHUNK_CORRUPT');
      if (hasPersistentOverlayModifications(validated)) {
        extractedChunks.push({
          worldId,
          chunkKey: ck,
          overlay: validated,
        });
      }
    }
  }

  const rawPlayer = isRecord(raw.playerState) ? raw.playerState : {};
  const playerX =
    typeof rawPlayer.x === 'number' && Number.isFinite(rawPlayer.x) ? rawPlayer.x : coreX;
  const playerY =
    typeof rawPlayer.y === 'number' && Number.isFinite(rawPlayer.y) ? rawPlayer.y : coreY;
  const playerChunkKey =
    typeof rawPlayer.currentChunkKey === 'string' ? rawPlayer.currentChunkKey : coreChunkKey;

  const candidate: FrontierOfflineWorldDocument = {
    worldId,
    name,
    seed: seedMaterial.canonicalSeed,
    seedHashHex: seedMaterial.seedHashHex,
    preset,
    generatorVersion: FRONTIER_OFFLINE_GENERATOR_VERSION,
    schemaVersion: FRONTIER_OFFLINE_WORLD_SCHEMA_VERSION,
    worldRevision,
    createdAtMs,
    updatedAtMs,
    lastPlayedAtMs,
    colony: {
      colonyName:
        typeof rawColony.colonyName === 'string' && rawColony.colonyName.trim().length > 0
          ? rawColony.colonyName.trim().slice(0, 64)
          : `Colonia ${name.slice(0, 40)}`,
      corePosition: { x: coreX, y: coreY },
      coreChunkKey,
      coreHp: numOr(rawColony.coreHp, 1000),
      coreMaxHp: Math.max(1, numOr(rawColony.coreMaxHp, 1000)),
      coreShield: numOr(rawColony.coreShield, 400),
      coreMaxShield: numOr(rawColony.coreMaxShield, 400),
      coreLevel: Math.max(1, Math.floor(numOr(rawColony.coreLevel, 1))),
      powerCapacity: numOr(rawColony.powerCapacity, 100),
      powerUsed: numOr(rawColony.powerUsed, 15),
      status: colonyStatus,
    },
    resources: {
      alloy: numOr(rawRes.alloy, 0),
      energy: numOr(rawRes.energy, 0),
      crystal: numOr(rawRes.crystal, 0),
      minerals: numOr(rawRes.minerals, 0),
      biomass: numOr(rawRes.biomass, 0),
      custom: isRecord(rawRes.custom)
        ? Object.fromEntries(
            Object.entries(rawRes.custom).filter(
              ([, v]) => typeof v === 'number' && Number.isFinite(v) && v >= 0
            ) as Array<[string, number]>
          )
        : undefined,
    },
    structures: isRecord(raw.structures)
      ? (raw.structures as FrontierOfflineWorldDocument['structures'])
      : {},
    discoveredChunkKeys: Array.isArray(raw.discoveredChunkKeys)
      ? (raw.discoveredChunkKeys as string[])
      : [coreChunkKey],
    modifiedChunkCount: extractedChunks.length,
    playerState: {
      x: playerX,
      y: playerY,
      currentChunkKey: playerChunkKey,
      hp: numOr(rawPlayer.hp, 100),
      maxHp: Math.max(1, numOr(rawPlayer.maxHp, 100)),
    },
  };

  const validatedWorld = validateOfflineWorldDocument(candidate, 'WORLD_CORRUPT');
  return { world: validatedWorld, extractedChunks };
}

export class FrontierOfflinePersistence {
  public readonly dbName: string;
  public readonly dbVersion: number;

  private readonly explicitFactory: IndexedDBFactoryLike | null | undefined;
  private readonly nowMs: () => number;
  private readonly blockedTimeoutMs: number;

  private dbInstance: IndexedDBDatabaseLike | null = null;
  private openPromise: Promise<IndexedDBDatabaseLike> | null = null;

  constructor(options?: FrontierOfflinePersistenceOptions) {
    this.explicitFactory = options?.indexedDBFactory;
    this.dbName = options?.dbName ?? FRONTIER_OFFLINE_DB_NAME;
    this.dbVersion = options?.dbVersion ?? FRONTIER_OFFLINE_DB_VERSION;
    this.nowMs = options?.nowMs ?? (() => Date.now());
    this.blockedTimeoutMs = options?.blockedTimeoutMs ?? 6000;
  }

  private resolveFactory(): IndexedDBFactoryLike {
    const globalHolder =
      typeof globalThis !== 'undefined'
        ? (globalThis as unknown as { indexedDB?: IndexedDBFactoryLike })
        : undefined;
    const factory =
      this.explicitFactory !== undefined
        ? this.explicitFactory
        : globalHolder?.indexedDB ?? null;

    if (!factory || typeof factory.open !== 'function') {
      throw new FrontierOfflinePersistenceError(
        'IDB_UNAVAILABLE',
        'IndexedDB API is not available in this runtime',
        'IndexedDB no está disponible en este navegador o modo de navegación.',
        false
      );
    }
    return factory;
  }

  public isAvailable(): boolean {
    try {
      this.resolveFactory();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Opens (or returns cached) IndexedDB database, running versioned schema migrations
   * safely inside `onupgradeneeded`.
   */
  public async open(): Promise<IndexedDBDatabaseLike> {
    if (this.dbInstance) {
      return this.dbInstance;
    }
    if (this.openPromise) {
      return this.openPromise;
    }

    const factory = this.resolveFactory();

    const promise = new Promise<IndexedDBDatabaseLike>((resolve, reject) => {
      let settled = false;
      let blockedTimer: ReturnType<typeof setTimeout> | null = null;

      const clearBlockedTimer = () => {
        if (blockedTimer !== null) {
          clearTimeout(blockedTimer);
          blockedTimer = null;
        }
      };

      const failOnce = (error: FrontierOfflinePersistenceError) => {
        if (settled) return;
        settled = true;
        clearBlockedTimer();
        this.openPromise = null;
        reject(error);
      };

      let openRequest: IndexedDBOpenRequestLike;
      try {
        openRequest = factory.open(this.dbName, this.dbVersion);
      } catch (err) {
        failOnce(mapIdbTransactionError(err, 'database open'));
        return;
      }

      openRequest.onblocked = () => {
        if (blockedTimer === null) {
          blockedTimer = setTimeout(() => {
            failOnce(
              new FrontierOfflinePersistenceError(
                'IDB_BLOCKED',
                `IndexedDB open blocked for "${this.dbName}"`,
                'La base de datos local está bloqueada por otra pestaña abierta. Cierra otras pestañas del juego e inténtalo de nuevo.',
                true
              )
            );
          }, this.blockedTimeoutMs);
        }
      };

      openRequest.onupgradeneeded = (event: IndexedDBVersionChangeEventLike) => {
        const db = openRequest.result;
        const tx = openRequest.transaction;
        if (!tx) {
          failOnce(
            new FrontierOfflinePersistenceError(
              'SCHEMA_MIGRATION_ERROR',
              'Missing upgrade transaction during IndexedDB migration',
              'Error interno al actualizar el esquema de almacenamiento local.'
            )
          );
          return;
        }

        const oldVersion = event.oldVersion;
        try {
          // Ensure `worlds` store (v1+)
          let worldsStore: IndexedDBObjectStoreLike;
          if (!db.objectStoreNames.contains(FRONTIER_OFFLINE_STORES.WORLDS)) {
            worldsStore = db.createObjectStore(FRONTIER_OFFLINE_STORES.WORLDS, {
              keyPath: 'worldId',
            });
          } else {
            worldsStore = tx.objectStore(FRONTIER_OFFLINE_STORES.WORLDS);
          }
          if (!worldsStore.indexNames.contains(FRONTIER_OFFLINE_INDEXES.WORLDS_BY_UPDATED_AT)) {
            worldsStore.createIndex(FRONTIER_OFFLINE_INDEXES.WORLDS_BY_UPDATED_AT, 'updatedAtMs', {
              unique: false,
            });
          }

          // Ensure `world_chunks` store (v2)
          let chunksStore: IndexedDBObjectStoreLike;
          if (!db.objectStoreNames.contains(FRONTIER_OFFLINE_STORES.WORLD_CHUNKS)) {
            chunksStore = db.createObjectStore(FRONTIER_OFFLINE_STORES.WORLD_CHUNKS, {
              keyPath: ['worldId', 'chunkKey'],
            });
          } else {
            chunksStore = tx.objectStore(FRONTIER_OFFLINE_STORES.WORLD_CHUNKS);
          }
          if (!chunksStore.indexNames.contains(FRONTIER_OFFLINE_INDEXES.CHUNKS_BY_WORLD_ID)) {
            chunksStore.createIndex(FRONTIER_OFFLINE_INDEXES.CHUNKS_BY_WORLD_ID, 'worldId', {
              unique: false,
            });
          }

          // Ensure `meta` store (v2)
          let metaStore: IndexedDBObjectStoreLike;
          if (!db.objectStoreNames.contains(FRONTIER_OFFLINE_STORES.META)) {
            metaStore = db.createObjectStore(FRONTIER_OFFLINE_STORES.META, {
              keyPath: 'key',
            });
          } else {
            metaStore = tx.objectStore(FRONTIER_OFFLINE_STORES.META);
          }

          // Real v1 -> v2 migration: normalize embedded modifiedChunks into `world_chunks` & backfill v2 fields
          if (oldVersion > 0 && oldVersion < 2) {
            const cursorReq = worldsStore.openCursor();
            cursorReq.onsuccess = () => {
              const cursor = cursorReq.result;
              if (!cursor) return;
              try {
                const { world, extractedChunks } = upgradeLegacyV1WorldRecord(cursor.value);
                for (const chunkRec of extractedChunks) {
                  chunksStore.put(chunkRec);
                }
                cursor.update(world);
              } catch {
                // Leave corrupt v1 records intact so healthy worlds still migrate cleanly
              }
              cursor.continue();
            };
          }

          metaStore.put({
            key: 'schema',
            dbVersion: this.dbVersion,
            upgradedFromVersion: oldVersion,
            upgradedAtMs: this.nowMs(),
          });
        } catch (err) {
          tx.abort();
          failOnce(
            new FrontierOfflinePersistenceError(
              'SCHEMA_MIGRATION_ERROR',
              `IndexedDB migration failed from v${oldVersion} to v${this.dbVersion}: ${err instanceof Error ? err.message : String(err)}`,
              'Error al migrar la base de datos local de mundos Frontier.',
              false
            )
          );
        }
      };

      openRequest.onerror = () => {
        failOnce(mapIdbTransactionError(openRequest.error, 'database open'));
      };

      openRequest.onsuccess = () => {
        if (settled) {
          openRequest.result.close();
          return;
        }
        settled = true;
        clearBlockedTimer();
        const db = openRequest.result;
        db.onversionchange = () => {
          db.close();
          if (this.dbInstance === db) {
            this.dbInstance = null;
          }
        };
        db.onclose = () => {
          if (this.dbInstance === db) {
            this.dbInstance = null;
          }
        };
        this.dbInstance = db;
        this.openPromise = null;
        resolve(db);
      };
    });

    this.openPromise = promise;
    return promise;
  }

  public close(): void {
    if (this.dbInstance) {
      this.dbInstance.close();
      this.dbInstance = null;
    }
    this.openPromise = null;
  }

  public async getSchemaInfo(): Promise<FrontierOfflineSchemaInfo> {
    const db = await this.open();
    const objectStores = Array.from(db.objectStoreNames).map(String).sort();

    let metaRecord: Record<string, unknown> | null = null;
    if (db.objectStoreNames.contains(FRONTIER_OFFLINE_STORES.META)) {
      metaRecord = await new Promise<Record<string, unknown> | null>((resolve, reject) => {
        const tx = db.transaction([FRONTIER_OFFLINE_STORES.META], 'readonly');
        const req = tx.objectStore(FRONTIER_OFFLINE_STORES.META).get('schema');
        let result: Record<string, unknown> | null = null;
        req.onsuccess = () => {
          result = isRecord(req.result) ? { ...req.result } : null;
        };
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(mapIdbTransactionError(tx.error ?? req.error, 'read schema meta'));
        tx.onabort = () => reject(mapIdbTransactionError(tx.error, 'read schema meta'));
      });
    }

    return {
      dbName: db.name,
      dbVersion: db.version,
      objectStores,
      metaRecord,
    };
  }

  /**
   * Creates a brand-new independent Frontier Offline world and persists it durably in IndexedDB.
   */
  public async createWorld(
    input: CreateOfflineWorldInput
  ): Promise<FrontierOfflineWorldBundle> {
    const now = this.nowMs();
    const initialDoc = createInitialOfflineWorldDocument(input, now);
    const db = await this.open();

    await new Promise<void>((resolve, reject) => {
      let txError: FrontierOfflinePersistenceError | null = null;
      let tx: IndexedDBTransactionLike;
      try {
        tx = db.transaction([FRONTIER_OFFLINE_STORES.WORLDS], 'readwrite');
      } catch (err) {
        reject(mapIdbTransactionError(err, 'createWorld'));
        return;
      }

      const worldsStore = tx.objectStore(FRONTIER_OFFLINE_STORES.WORLDS);
      const addReq = worldsStore.add(initialDoc);
      addReq.onerror = () => {
        const name = extractDomErrorName(addReq.error);
        if (name === 'ConstraintError') {
          txError = new FrontierOfflinePersistenceError(
            'VALIDATION_ERROR',
            `World "${initialDoc.worldId}" already exists`,
            'Ya existe un mundo con ese identificador.',
            true
          );
        } else {
          txError = mapIdbTransactionError(addReq.error, 'createWorld');
        }
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(txError ?? mapIdbTransactionError(tx.error ?? addReq.error, 'createWorld'));
      tx.onabort = () =>
        reject(txError ?? mapIdbTransactionError(tx.error ?? addReq.error, 'createWorld'));
    });

    return {
      world: cloneOfflineWorldDocument(initialDoc),
      modifiedChunks: {},
    };
  }

  /**
   * Atomically persists a world document and ONLY its modified chunk overlays inside a single
   * `readwrite` IndexedDB transaction.
   *
   * - Rejects stale/older revisions (`incoming.worldRevision <= stored.worldRevision`) via
   *   in-transaction CAS check before staging any write.
   * - Resolves ONLY after `tx.oncomplete` confirms durability.
   * - Never writes unmodified clean chunks to `world_chunks`.
   */
  public async saveWorld(
    bundle: FrontierOfflineWorldBundle,
    options?: SaveOfflineWorldOptions
  ): Promise<SaveOfflineWorldResult> {
    const validatedWorld = validateOfflineWorldDocument(bundle.world, 'VALIDATION_ERROR');
    const bounds = getOfflineWorldBounds(validatedWorld.preset);

    // Validate all supplied overlays & discard any empty/clean overlays
    const cleanModifiedChunks: Record<string, PersistentChunkOverlay> = {};
    const autoRemovedKeys = new Set<string>();
    for (const [ck, ov] of Object.entries(bundle.modifiedChunks)) {
      const validatedOverlay = validatePersistedChunkOverlay(ov, ck, bounds, 'VALIDATION_ERROR');
      if (hasPersistentOverlayModifications(validatedOverlay)) {
        cleanModifiedChunks[ck] = validatedOverlay;
      } else {
        autoRemovedKeys.add(ck);
      }
    }

    const updatedAtMs = Math.max(validatedWorld.updatedAtMs, this.nowMs());
    const worldToPersist: FrontierOfflineWorldDocument = {
      ...validatedWorld,
      updatedAtMs,
      lastPlayedAtMs: Math.max(validatedWorld.lastPlayedAtMs, updatedAtMs),
      modifiedChunkCount: Object.keys(cleanModifiedChunks).length,
    };

    const hasIncrementalHints =
      options?.syncAllModifiedChunks !== true &&
      (options?.dirtyChunkKeys !== undefined || options?.deletedChunkKeys !== undefined);

    const dirtyKeyList = hasIncrementalHints
      ? Array.from(new Set(options?.dirtyChunkKeys ?? []))
      : Object.keys(cleanModifiedChunks);
    const deletedKeySet = new Set<string>(options?.deletedChunkKeys ?? []);
    for (const k of autoRemovedKeys) {
      deletedKeySet.add(k);
    }

    const db = await this.open();

    return await new Promise<SaveOfflineWorldResult>((resolve, reject) => {
      let abortReason: FrontierOfflinePersistenceError | null = null;
      const writtenChunkKeys: string[] = [];
      const deletedChunkKeys: string[] = [];

      let tx: IndexedDBTransactionLike;
      try {
        tx = db.transaction(
          [FRONTIER_OFFLINE_STORES.WORLDS, FRONTIER_OFFLINE_STORES.WORLD_CHUNKS],
          'readwrite'
        );
      } catch (err) {
        reject(mapIdbTransactionError(err, 'saveWorld'));
        return;
      }

      const worldsStore = tx.objectStore(FRONTIER_OFFLINE_STORES.WORLDS);
      const chunksStore = tx.objectStore(FRONTIER_OFFLINE_STORES.WORLD_CHUNKS);

      const stageWorldAndChunks = (existingChunkKeysToSync?: string[]) => {
        if (existingChunkKeysToSync) {
          for (const existingKey of existingChunkKeysToSync) {
            if (!(existingKey in cleanModifiedChunks)) {
              chunksStore.delete([worldToPersist.worldId, existingKey]);
              deletedChunkKeys.push(existingKey);
            }
          }
          for (const [ck, overlay] of Object.entries(cleanModifiedChunks)) {
            const record: FrontierOfflineChunkRecord = {
              worldId: worldToPersist.worldId,
              chunkKey: ck,
              overlay: clonePersistentChunkOverlay(overlay),
            };
            chunksStore.put(record);
            writtenChunkKeys.push(ck);
          }
        } else {
          for (const dk of deletedKeySet) {
            if (!(dk in cleanModifiedChunks)) {
              chunksStore.delete([worldToPersist.worldId, dk]);
              deletedChunkKeys.push(dk);
            }
          }
          for (const ck of dirtyKeyList) {
            const overlay = cleanModifiedChunks[ck];
            if (overlay) {
              const record: FrontierOfflineChunkRecord = {
                worldId: worldToPersist.worldId,
                chunkKey: ck,
                overlay: clonePersistentChunkOverlay(overlay),
              };
              chunksStore.put(record);
              writtenChunkKeys.push(ck);
            } else {
              chunksStore.delete([worldToPersist.worldId, ck]);
              deletedChunkKeys.push(ck);
            }
          }
        }

        worldsStore.put(worldToPersist);
      };

      // Step 1 inside atomic tx: CAS check on stored worldRevision
      const getExistingReq = worldsStore.get(worldToPersist.worldId);
      getExistingReq.onerror = () => {
        abortReason = mapIdbTransactionError(getExistingReq.error, 'saveWorld read');
      };

      getExistingReq.onsuccess = () => {
        const existing = getExistingReq.result;
        if (existing !== undefined && isRecord(existing)) {
          const storedRev = existing.worldRevision;
          if (typeof storedRev === 'number' && Number.isInteger(storedRev) && storedRev >= 1) {
            if (worldToPersist.worldRevision <= storedRev) {
              abortReason = new StaleWorldRevisionError(
                worldToPersist.worldId,
                storedRev,
                worldToPersist.worldRevision
              );
              tx.abort();
              return;
            }
            if (
              options?.expectedPreviousRevision !== undefined &&
              storedRev !== options.expectedPreviousRevision
            ) {
              abortReason = new StaleWorldRevisionError(
                worldToPersist.worldId,
                storedRev,
                worldToPersist.worldRevision
              );
              tx.abort();
              return;
            }
          }
        }

        if (!hasIncrementalHints) {
          const byWorldIdx = chunksStore.index(FRONTIER_OFFLINE_INDEXES.CHUNKS_BY_WORLD_ID);
          const keysReq = byWorldIdx.getAllKeys(worldToPersist.worldId);
          keysReq.onerror = () => {
            abortReason = mapIdbTransactionError(keysReq.error, 'saveWorld list chunk keys');
          };
          keysReq.onsuccess = () => {
            const rawKeys = keysReq.result as Array<[string, string]>;
            const existingKeys = rawKeys
              .filter((k) => Array.isArray(k) && typeof k[1] === 'string')
              .map((k) => k[1]);
            stageWorldAndChunks(existingKeys);
          };
        } else {
          stageWorldAndChunks();
        }
      };

      tx.oncomplete = () => {
        resolve({
          worldId: worldToPersist.worldId,
          savedRevision: worldToPersist.worldRevision,
          updatedAtMs: worldToPersist.updatedAtMs,
          writtenChunkKeys,
          deletedChunkKeys,
          modifiedChunkCount: worldToPersist.modifiedChunkCount,
        });
      };

      tx.onerror = () => {
        reject(abortReason ?? mapIdbTransactionError(tx.error, 'saveWorld'));
      };

      tx.onabort = () => {
        reject(abortReason ?? mapIdbTransactionError(tx.error, 'saveWorld abort'));
      };
    });
  }

  /**
   * Loads a single world and all its persistent modified chunk overlays inside a single
   * `readonly` transaction, performing strict structural validation.
   */
  public async loadWorld(worldId: string): Promise<FrontierOfflineWorldBundle> {
    const safeId = assertValidOfflineWorldId(worldId);
    const db = await this.open();

    const { rawWorld, rawChunks } = await new Promise<{
      rawWorld: unknown;
      rawChunks: unknown[];
    }>((resolve, reject) => {
      let tx: IndexedDBTransactionLike;
      try {
        tx = db.transaction(
          [FRONTIER_OFFLINE_STORES.WORLDS, FRONTIER_OFFLINE_STORES.WORLD_CHUNKS],
          'readonly'
        );
      } catch (err) {
        reject(mapIdbTransactionError(err, 'loadWorld'));
        return;
      }

      const worldsStore = tx.objectStore(FRONTIER_OFFLINE_STORES.WORLDS);
      const chunksIdx = tx
        .objectStore(FRONTIER_OFFLINE_STORES.WORLD_CHUNKS)
        .index(FRONTIER_OFFLINE_INDEXES.CHUNKS_BY_WORLD_ID);

      let worldResult: unknown = undefined;
      let chunksResult: unknown[] = [];

      const worldReq = worldsStore.get(safeId);
      worldReq.onsuccess = () => {
        worldResult = worldReq.result;
      };

      const chunksReq = chunksIdx.getAll(safeId);
      chunksReq.onsuccess = () => {
        chunksResult = Array.isArray(chunksReq.result) ? chunksReq.result : [];
      };

      tx.oncomplete = () => resolve({ rawWorld: worldResult, rawChunks: chunksResult });
      tx.onerror = () => reject(mapIdbTransactionError(tx.error, 'loadWorld'));
      tx.onabort = () => reject(mapIdbTransactionError(tx.error, 'loadWorld'));
    });

    if (rawWorld === undefined) {
      throw new FrontierOfflinePersistenceError(
        'WORLD_NOT_FOUND',
        `Offline Frontier world "${safeId}" not found`,
        'No se encontró el mundo solicitado en el almacenamiento local.',
        true
      );
    }

    const validatedWorld = validateOfflineWorldDocument(rawWorld, 'WORLD_CORRUPT');
    if (validatedWorld.worldId !== safeId) {
      throw new FrontierOfflinePersistenceError(
        'WORLD_CORRUPT',
        `Loaded worldId "${validatedWorld.worldId}" does not match requested "${safeId}"`,
        'Los datos del mundo guardado están corruptos.',
        true
      );
    }

    const bounds = getOfflineWorldBounds(validatedWorld.preset);
    const modifiedChunks: Record<string, PersistentChunkOverlay> = {};

    for (const rawRec of rawChunks) {
      if (!isRecord(rawRec) || rawRec.worldId !== safeId || typeof rawRec.chunkKey !== 'string') {
        throw new FrontierOfflinePersistenceError(
          'CHUNK_CORRUPT',
          `Corrupt chunk record envelope in world "${safeId}"`,
          'Uno de los chunks guardados de este mundo está corrupto.',
          true
        );
      }
      const validatedOverlay = validatePersistedChunkOverlay(
        rawRec.overlay,
        rawRec.chunkKey,
        bounds,
        'CHUNK_CORRUPT'
      );
      if (hasPersistentOverlayModifications(validatedOverlay)) {
        modifiedChunks[formatChunkKey(validatedOverlay.cx, validatedOverlay.cy)] = validatedOverlay;
      }
    }

    validatedWorld.modifiedChunkCount = Object.keys(modifiedChunks).length;

    return cloneOfflineWorldBundle({
      world: validatedWorld,
      modifiedChunks,
    });
  }

  /**
   * Lists all saved Offline worlds sorted by `updatedAtMs` descending.
   * Isolates any corrupt world records into `corruptWorlds` so healthy worlds remain accessible.
   */
  public async listWorlds(): Promise<ListOfflineWorldsResult> {
    const db = await this.open();

    const rawEntries = await new Promise<Array<{ key: unknown; value: unknown }>>(
      (resolve, reject) => {
        let tx: IndexedDBTransactionLike;
        try {
          tx = db.transaction([FRONTIER_OFFLINE_STORES.WORLDS], 'readonly');
        } catch (err) {
          reject(mapIdbTransactionError(err, 'listWorlds'));
          return;
        }

        const results: Array<{ key: unknown; value: unknown }> = [];
        const cursorReq = tx.objectStore(FRONTIER_OFFLINE_STORES.WORLDS).openCursor();

        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) return;
          results.push({ key: cursor.key, value: cursor.value });
          cursor.continue();
        };

        tx.oncomplete = () => resolve(results);
        tx.onerror = () => reject(mapIdbTransactionError(tx.error, 'listWorlds'));
        tx.onabort = () => reject(mapIdbTransactionError(tx.error, 'listWorlds'));
      }
    );

    const worlds: FrontierOfflineWorldSummary[] = [];
    const corruptWorlds: FrontierCorruptWorldNotice[] = [];

    for (const entry of rawEntries) {
      const fallbackId =
        typeof entry.key === 'string'
          ? entry.key
          : isRecord(entry.value) && typeof entry.value.worldId === 'string'
            ? entry.value.worldId
            : 'desconocido';
      try {
        const validated = validateOfflineWorldDocument(entry.value, 'WORLD_CORRUPT');
        worlds.push(toOfflineWorldSummary(validated));
      } catch (err) {
        const reason =
          err instanceof FrontierOfflinePersistenceError
            ? err.userMessage
            : 'Registro de mundo dañado o incompatible.';
        corruptWorlds.push({ worldId: fallbackId, reason });
      }
    }

    worlds.sort((a, b) => b.updatedAtMs - a.updatedAtMs || a.worldId.localeCompare(b.worldId));
    return { worlds, corruptWorlds };
  }

  /**
   * Atomically deletes a world AND all of its `world_chunks` records without touching any other world.
   * Also supports deleting a corrupt world entry by its raw ID key.
   */
  public async deleteWorld(worldId: string): Promise<boolean> {
    if (typeof worldId !== 'string' || worldId.trim().length === 0) {
      throw new FrontierOfflinePersistenceError(
        'VALIDATION_ERROR',
        'worldId must be a non-empty string',
        'Identificador de mundo no válido.'
      );
    }

    const db = await this.open();

    return await new Promise<boolean>((resolve, reject) => {
      let existed = false;
      let tx: IndexedDBTransactionLike;
      try {
        tx = db.transaction(
          [FRONTIER_OFFLINE_STORES.WORLDS, FRONTIER_OFFLINE_STORES.WORLD_CHUNKS],
          'readwrite'
        );
      } catch (err) {
        reject(mapIdbTransactionError(err, 'deleteWorld'));
        return;
      }

      const worldsStore = tx.objectStore(FRONTIER_OFFLINE_STORES.WORLDS);
      const chunksStore = tx.objectStore(FRONTIER_OFFLINE_STORES.WORLD_CHUNKS);
      const chunksByWorldIdx = chunksStore.index(FRONTIER_OFFLINE_INDEXES.CHUNKS_BY_WORLD_ID);

      const checkReq = worldsStore.getKey(worldId);
      checkReq.onsuccess = () => {
        existed = checkReq.result !== undefined;
        worldsStore.delete(worldId);

        const chunkCursorReq = chunksByWorldIdx.openKeyCursor(worldId);
        chunkCursorReq.onsuccess = () => {
          const cursor = chunkCursorReq.result;
          if (!cursor) return;
          chunksStore.delete(cursor.primaryKey);
          cursor.continue();
        };
      };

      tx.oncomplete = () => resolve(existed);
      tx.onerror = () => reject(mapIdbTransactionError(tx.error, 'deleteWorld'));
      tx.onabort = () => reject(mapIdbTransactionError(tx.error, 'deleteWorld'));
    });
  }
}

export const defaultFrontierOfflinePersistence = new FrontierOfflinePersistence();
