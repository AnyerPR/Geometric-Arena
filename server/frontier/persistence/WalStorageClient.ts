import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  FRONTIER_WORLD_CONSTANTS,
  WalPayloadValidationError,
  WalTransientError,
  type ChunkMutation,
  type FrontierPartPayload,
  type PlayerMutation,
  type SectorMutation,
  type WorldPreset,
} from '../types.ts';
import {
  getWorldBoundsForPreset,
  isChunkCoordWithinBounds,
  parsePersistedChunkOverlay,
} from '../world/ProceduralWorldGenerator.ts';
import { assertNotInsideFirestoreTx } from './FrontierTransactionRunner.ts';

export interface WalObjectMetadata {
  readonly commitOpId?: string;
  readonly worldId?: string;
  readonly leaseEpoch?: string;
  readonly baseWorldRevision?: string;
  readonly payloadSha256?: string;
  readonly spillMode?: string;
  readonly [key: string]: string | undefined;
}

export interface WalListedObject {
  readonly key: string;
  readonly sizeBytes: number;
  readonly lastModifiedMs: number;
  readonly eTag?: string;
}

export interface WalGetResult {
  readonly key: string;
  readonly body: Buffer;
  readonly sha256: string;
  readonly metadata: WalObjectMetadata;
  readonly lastModifiedMs: number;
}

export type WalHeadResult =
  | { readonly status: 'EXISTS'; readonly sizeBytes: number; readonly metadata: WalObjectMetadata; readonly lastModifiedMs: number }
  | { readonly status: 'NOT_FOUND' }
  | { readonly status: 'ACCESS_OR_NETWORK_ERROR'; readonly error: unknown; readonly statusCode?: number };

export interface IWalStorageClient {
  putObject(key: string, body: Buffer, contentType: string, metadata?: WalObjectMetadata): Promise<{ eTag?: string; sha256: string }>;
  getObject(key: string): Promise<WalGetResult>;
  headObject(key: string): Promise<WalHeadResult>;
  listPrefix(prefix: string): Promise<WalListedObject[]>;
  deleteObject(key: string): Promise<void>;
  copyObject(sourceKey: string, destKey: string): Promise<void>;
}

const SAFE_FRONTIER_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

/**
 * B5: Validates identifiers interpolated into WAL keys / Firestore paths against
 * path traversal (`..`), slashes (`/` or `\`), whitespace, and empty values.
 */
export function assertSafeFrontierId(label: string, value: string): string {
  if (typeof value !== 'string' || !SAFE_FRONTIER_ID_REGEX.test(value)) {
    throw new WalPayloadValidationError(
      `Invalid ${label} identifier: must match ${SAFE_FRONTIER_ID_REGEX.source}`
    );
  }
  return value;
}

/**
 * A1: Builds an S3/R2/GCS-compliant `CopySource` header value by percent-encoding
 * each path segment individually while preserving `/` path separators.
 */
export function buildS3CopySource(bucket: string, sourceKey: string): string {
  const cleanBucket = bucket.replace(/^\/+|\/+$/g, '');
  const cleanKey = sourceKey.replace(/^\/+/, '');
  const encodedSegments = cleanKey
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `${encodeURIComponent(cleanBucket)}/${encodedSegments}`;
}

export function extractHttpStatusCode(err: unknown): number | undefined {
  if (typeof err === 'object' && err !== null) {
    if ('$metadata' in err) {
      const code = (err as { $metadata?: { httpStatusCode?: unknown } }).$metadata?.httpStatusCode;
      if (typeof code === 'number') return code;
    }
    if ('statusCode' in err) {
      const code = (err as { statusCode?: unknown }).statusCode;
      if (typeof code === 'number') return code;
    }
  }
  return undefined;
}

export function isWalNotFoundError(err: unknown): boolean {
  const status = extractHttpStatusCode(err);
  if (status === 404) return true;
  if (err instanceof Error && (err.name === 'NotFound' || err.name === 'NoSuchKey')) {
    return true;
  }
  return false;
}

export function computeSha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

export function encodeGzipJson(payload: unknown): { compressed: Buffer; sha256: string } {
  const json = JSON.stringify(payload);
  const compressed = gzipSync(Buffer.from(json, 'utf8'));
  return { compressed, sha256: computeSha256Hex(compressed) };
}

/**
 * A4: Decompresses gzip JSON with explicit `maxOutputLength` cap (prevents gzip bombs
 * and memory spikes in 512 MiB containers) and strict SHA-256 verification.
 */
export function decodeGzipJson<T>(
  compressed: Buffer,
  expectedSha256?: string,
  maxOutputLength: number = FRONTIER_WORLD_CONSTANTS.MAX_TX_PAYLOAD_BYTES
): T {
  if (compressed.byteLength > maxOutputLength) {
    throw new WalPayloadValidationError(
      `WAL compressed payload exceeds max length (${compressed.byteLength} > ${maxOutputLength})`
    );
  }
  if (expectedSha256 !== undefined) {
    const actual = computeSha256Hex(compressed);
    if (actual !== expectedSha256) {
      throw new WalPayloadValidationError(
        `WAL gzip SHA-256 mismatch (expected=${expectedSha256}, actual=${actual})`
      );
    }
  }
  let raw: string;
  try {
    raw = gunzipSync(compressed, { maxOutputLength }).toString('utf8');
  } catch (err) {
    throw new WalPayloadValidationError(
      `WAL gunzip failed or exceeded maxOutputLength (${maxOutputLength}): ${err instanceof Error ? err.message : String(err)}`
    );
  }
  try {
    return JSON.parse(raw) as T;
  } catch (err) {
    throw new WalPayloadValidationError(
      `WAL JSON parse failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

export interface PayloadValidationExpectation {
  readonly worldId: string;
  readonly commitOpId?: string;
  readonly manifestId: string | null;
  readonly partIndex: number | null;
  readonly partCount: number | null;
  readonly baseWorldRevision: number;
  readonly maxDocs: number;
  readonly maxCompressedBytes?: number;
  readonly actualCompressedBytes?: number;
  /** REV4.1-F1: When provided, enforces world bounds & full parsePersistedChunkOverlay schema on every chunkMutation. */
  readonly worldPreset?: WorldPreset;
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

/**
 * A4: Validates deserialized WAL/multipart payload identity, cross-world isolation,
 * revision alignment, mutation array structure, and Firestore document/byte budgets.
 */
export function validateFrontierPartPayload(
  rawPayload: unknown,
  expected: PayloadValidationExpectation
): FrontierPartPayload {
  if (
    expected.maxCompressedBytes !== undefined &&
    expected.actualCompressedBytes !== undefined &&
    expected.actualCompressedBytes > expected.maxCompressedBytes
  ) {
    throw new WalPayloadValidationError(
      `WAL payload compressed size ${expected.actualCompressedBytes} exceeds limit ${expected.maxCompressedBytes}`
    );
  }
  if (!isPlainRecord(rawPayload)) {
    throw new WalPayloadValidationError('WAL payload must be a JSON object');
  }
  const p = rawPayload as Partial<FrontierPartPayload>;

  if (p.worldId !== expected.worldId) {
    throw new WalPayloadValidationError(
      `Cross-world WAL payload rejected (payload.worldId=${String(p.worldId)}, expected=${expected.worldId})`
    );
  }
  if (expected.commitOpId !== undefined && p.commitOpId !== expected.commitOpId) {
    throw new WalPayloadValidationError(
      `WAL payload commitOpId mismatch (payload=${String(p.commitOpId)}, expected=${expected.commitOpId})`
    );
  }
  if ((p.manifestId ?? null) !== expected.manifestId) {
    throw new WalPayloadValidationError(
      `WAL payload manifestId mismatch (payload=${String(p.manifestId)}, expected=${String(expected.manifestId)})`
    );
  }
  if ((p.partIndex ?? null) !== expected.partIndex) {
    throw new WalPayloadValidationError(
      `WAL payload partIndex mismatch (payload=${String(p.partIndex)}, expected=${String(expected.partIndex)})`
    );
  }
  if ((p.partCount ?? null) !== expected.partCount) {
    throw new WalPayloadValidationError(
      `WAL payload partCount mismatch (payload=${String(p.partCount)}, expected=${String(expected.partCount)})`
    );
  }
  if (typeof p.baseWorldRevision !== 'number' || p.baseWorldRevision !== expected.baseWorldRevision) {
    throw new WalPayloadValidationError(
      `WAL payload baseWorldRevision mismatch (payload=${String(p.baseWorldRevision)}, expected=${expected.baseWorldRevision})`
    );
  }
  if (!Array.isArray(p.sectorMutations) || !Array.isArray(p.playerMutations)) {
    throw new WalPayloadValidationError('WAL payload must contain sectorMutations[] and playerMutations[] arrays');
  }
  if (p.chunkMutations !== undefined && !Array.isArray(p.chunkMutations)) {
    throw new WalPayloadValidationError('WAL payload chunkMutations must be an array when present');
  }

  const chunkMuts = (p.chunkMutations ?? []) as ChunkMutation[];
  const totalDocs = p.sectorMutations.length + p.playerMutations.length + chunkMuts.length;
  if (totalDocs > expected.maxDocs) {
    throw new WalPayloadValidationError(
      `WAL payload exceeds max doc budget (${totalDocs} > ${expected.maxDocs})`
    );
  }

  const seenSectors = new Set<string>();
  for (const s of p.sectorMutations as SectorMutation[]) {
    if (
      !isPlainRecord(s) ||
      typeof s.sectorKey !== 'string' ||
      s.sectorKey.length === 0 ||
      s.sectorKey.includes('/') ||
      s.sectorKey.includes('..') ||
      !isPlainRecord(s.data)
    ) {
      throw new WalPayloadValidationError(`Invalid sectorMutation entry in WAL payload`);
    }
    if (seenSectors.has(s.sectorKey)) {
      throw new WalPayloadValidationError(
        `Duplicate sectorMutation key in WAL payload: ${s.sectorKey}`
      );
    }
    seenSectors.add(s.sectorKey);
    const sectorBytes = Buffer.byteLength(JSON.stringify(s.data), 'utf8');
    if (sectorBytes > FRONTIER_WORLD_CONSTANTS.MAX_SECTOR_DOC_BYTES) {
      throw new WalPayloadValidationError(
        `sectorMutation ${s.sectorKey} exceeds max doc size (${sectorBytes} > ${FRONTIER_WORLD_CONSTANTS.MAX_SECTOR_DOC_BYTES})`
      );
    }
  }

  const seenPlayers = new Set<string>();
  for (const pm of p.playerMutations as PlayerMutation[]) {
    if (
      !isPlainRecord(pm) ||
      typeof pm.uid !== 'string' ||
      pm.uid.length === 0 ||
      pm.uid.includes('/') ||
      pm.uid.includes('..') ||
      !isPlainRecord(pm.data)
    ) {
      throw new WalPayloadValidationError(`Invalid playerMutation entry in WAL payload`);
    }
    if (seenPlayers.has(pm.uid)) {
      throw new WalPayloadValidationError(
        `Duplicate playerMutation uid in WAL payload: ${pm.uid}`
      );
    }
    seenPlayers.add(pm.uid);
  }

  const worldBounds =
    expected.worldPreset !== undefined ? getWorldBoundsForPreset(expected.worldPreset) : null;
  const seenChunks = new Set<string>();
  const strictChunkKeyRegex = /^-?\d+,-?\d+$/;
  for (const cm of chunkMuts) {
    if (
      !isPlainRecord(cm) ||
      typeof cm.chunkKey !== 'string' ||
      !strictChunkKeyRegex.test(cm.chunkKey) ||
      !isPlainRecord(cm.data)
    ) {
      throw new WalPayloadValidationError(`Invalid chunkMutation entry in WAL payload`);
    }
    if (seenChunks.has(cm.chunkKey)) {
      throw new WalPayloadValidationError(
        `Duplicate chunkMutation key in WAL payload: ${cm.chunkKey}`
      );
    }
    seenChunks.add(cm.chunkKey);

    const [cxStr, cyStr] = cm.chunkKey.split(',');
    const expectedCx = Number(cxStr);
    const expectedCy = Number(cyStr);
    if (!Number.isSafeInteger(expectedCx) || !Number.isSafeInteger(expectedCy)) {
      throw new WalPayloadValidationError(`Invalid chunkMutation coordinates in WAL payload: ${cm.chunkKey}`);
    }
    if (cm.data.chunkKey !== undefined && cm.data.chunkKey !== cm.chunkKey) {
      throw new WalPayloadValidationError(
        `chunkMutation data.chunkKey mismatch (${String(cm.data.chunkKey)} !== ${cm.chunkKey})`
      );
    }
    if (cm.data.cx !== undefined && cm.data.cx !== expectedCx) {
      throw new WalPayloadValidationError(
        `chunkMutation data.cx mismatch (${String(cm.data.cx)} !== ${expectedCx})`
      );
    }
    if (cm.data.cy !== undefined && cm.data.cy !== expectedCy) {
      throw new WalPayloadValidationError(
        `chunkMutation data.cy mismatch (${String(cm.data.cy)} !== ${expectedCy})`
      );
    }
    const serializedBytes = Buffer.byteLength(JSON.stringify(cm.data), 'utf8');
    if (serializedBytes > FRONTIER_WORLD_CONSTANTS.MAX_CHUNK_OVERLAY_BYTES) {
      throw new WalPayloadValidationError(
        `chunkMutation ${cm.chunkKey} exceeds max overlay size (${serializedBytes} > ${FRONTIER_WORLD_CONSTANTS.MAX_CHUNK_OVERLAY_BYTES})`
      );
    }

    if (worldBounds !== null) {
      if (!isChunkCoordWithinBounds(expectedCx, expectedCy, worldBounds)) {
        throw new WalPayloadValidationError(
          `chunkMutation ${cm.chunkKey} is outside world bounds [${worldBounds.minChunkIndex}..${worldBounds.maxChunkIndex}]`
        );
      }
      try {
        parsePersistedChunkOverlay(cm.data, cm.chunkKey, expectedCx, expectedCy, worldBounds);
      } catch (overlayErr) {
        throw new WalPayloadValidationError(
          `chunkMutation ${cm.chunkKey} failed overlay schema validation: ${
            overlayErr instanceof Error ? overlayErr.message : String(overlayErr)
          }`
        );
      }
    }
  }

  return p as FrontierPartPayload;
}

/**
 * REV4.1-F2: Validates that a manifest part key strictly resides under
 * `parts/{worldId}/{manifestId}/` with no path traversal segments.
 */
export function isValidMultipartPartKey(
  worldId: string,
  manifestId: string,
  partKey: string
): boolean {
  if (typeof partKey !== 'string' || partKey.includes('..') || partKey.includes('\\')) {
    return false;
  }
  const safeWorld = assertSafeFrontierId('worldId', worldId);
  const safeManifest = assertSafeFrontierId('manifestId', manifestId);
  const requiredPrefix = `parts/${safeWorld}/${safeManifest}/`;
  if (!partKey.startsWith(requiredPrefix)) {
    return false;
  }
  const fileName = partKey.slice(requiredPrefix.length);
  return /^[a-zA-Z0-9._-]+$/.test(fileName) && !fileName.includes('/');
}

export const WalKeyBuilder = {
  singlePending: (worldId: string, leaseEpoch: number, baseWorldRevision: number, commitOpId: string) => {
    const safeWorld = assertSafeFrontierId('worldId', worldId);
    const safeOp = assertSafeFrontierId('commitOpId', commitOpId);
    return `pending/${safeWorld}/e${String(leaseEpoch).padStart(10, '0')}_r${String(baseWorldRevision).padStart(10, '0')}_${safeOp}.wal.json.gz`;
  },
  manifestPending: (worldId: string, leaseEpoch: number, baseWorldRevision: number, manifestId: string) => {
    const safeWorld = assertSafeFrontierId('worldId', worldId);
    const safeManifest = assertSafeFrontierId('manifestId', manifestId);
    return `pending/${safeWorld}/e${String(leaseEpoch).padStart(10, '0')}_r${String(baseWorldRevision).padStart(10, '0')}_${safeManifest}.manifest.json`;
  },
  manifestPart: (worldId: string, manifestId: string, partIndex: number) => {
    const safeWorld = assertSafeFrontierId('worldId', worldId);
    const safeManifest = assertSafeFrontierId('manifestId', manifestId);
    return `parts/${safeWorld}/${safeManifest}/part_${String(partIndex).padStart(4, '0')}.json.gz`;
  },
  pendingPrefix: (worldId: string) => {
    const safeWorld = assertSafeFrontierId('worldId', worldId);
    return `pending/${safeWorld}/`;
  },
  partsPrefix: (worldId: string) => {
    const safeWorld = assertSafeFrontierId('worldId', worldId);
    return `parts/${safeWorld}/`;
  },
  quarantine: (worldId: string, timestampMs: number, reason: string, fileName: string) => {
    const safeWorld = assertSafeFrontierId('worldId', worldId);
    const safeFile = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    return `quarantine/${safeWorld}/${timestampMs}_${reason.replace(/[^a-zA-Z0-9_-]/g, '_')}_${safeFile}`;
  },
  lateFenced: (worldId: string, timestampMs: number, leaseEpoch: number, fileName: string) => {
    const safeWorld = assertSafeFrontierId('worldId', worldId);
    const safeFile = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    return `late_fenced/${safeWorld}/${timestampMs}_e${String(leaseEpoch).padStart(10, '0')}_${safeFile}`;
  },
  healthProbe: (instanceId: string, nonce: string) =>
    `_health/probe_${instanceId.replace(/[^a-zA-Z0-9_-]/g, '_')}_${nonce.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`,
} as const;

export interface S3WalStorageConfig {
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly forcePathStyle?: boolean;
  /** M7: Explicit per-request timeout (default 15,000 ms) enforced via AbortSignal.timeout. */
  readonly requestTimeoutMs?: number;
  /** M7: Bounded SDK retry attempts (default 2). */
  readonly maxAttempts?: number;
}

function normalizeMetadataOut(meta?: WalObjectMetadata): Record<string, string> | undefined {
  if (!meta) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (v !== undefined) {
      out[k.toLowerCase()] = String(v);
    }
  }
  return out;
}

function normalizeMetadataIn(meta?: Record<string, string>): WalObjectMetadata {
  if (!meta) return {};
  return {
    ...meta,
    commitOpId: meta.commitopid ?? meta.commitOpId,
    worldId: meta.worldid ?? meta.worldId,
    leaseEpoch: meta.leaseepoch ?? meta.leaseEpoch,
    baseWorldRevision: meta.baseworldrevision ?? meta.baseWorldRevision,
    payloadSha256: meta.payloadsha256 ?? meta.payloadSha256,
    spillMode: meta.spillmode ?? meta.spillMode,
  };
}

const DEFAULT_S3_REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_S3_MAX_ATTEMPTS = 2;

async function readBoundedS3Body(
  body: unknown,
  key: string,
  maxBytes: number
): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);

  if (typeof (body as AsyncIterable<unknown>)[Symbol.asyncIterator] === 'function') {
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      for await (const rawChunk of body as AsyncIterable<Uint8Array | Buffer | string>) {
        const buf = Buffer.isBuffer(rawChunk)
          ? rawChunk
          : typeof rawChunk === 'string'
            ? Buffer.from(rawChunk)
            : Buffer.from(rawChunk.buffer, rawChunk.byteOffset, rawChunk.byteLength);
        total += buf.byteLength;
        if (total > maxBytes) {
          throw new WalPayloadValidationError(
            `WAL object ${key} streamed size exceeds safe cap (${total} > ${maxBytes} bytes)`
          );
        }
        chunks.push(buf);
      }
    } catch (err) {
      if (typeof (body as { destroy?: () => void }).destroy === 'function') {
        (body as { destroy: () => void }).destroy();
      }
      throw err;
    }
    return Buffer.concat(chunks, total);
  }

  if (
    typeof (body as { transformToWebStream?: () => ReadableStream<Uint8Array> })
      .transformToWebStream === 'function'
  ) {
    const reader = (body as { transformToWebStream: () => ReadableStream<Uint8Array> })
      .transformToWebStream()
      .getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new WalPayloadValidationError(
              `WAL object ${key} web stream size exceeds safe cap (${total} > ${maxBytes} bytes)`
            );
          }
          chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
        }
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, total);
  }

  if (
    typeof (body as { transformToByteArray?: () => Promise<Uint8Array> }).transformToByteArray ===
    'function'
  ) {
    const bytes = await (
      body as { transformToByteArray: () => Promise<Uint8Array> }
    ).transformToByteArray();
    if (bytes.byteLength > maxBytes) {
      throw new WalPayloadValidationError(
        `WAL object ${key} size (${bytes.byteLength} bytes) exceeds safe cap (${maxBytes} bytes)`
      );
    }
    return Buffer.from(bytes);
  }

  return Buffer.alloc(0);
}

/**
 * Production S3-compatible WAL Storage Client for Cloudflare R2 and Google Cloud Storage
 * (S3 Interoperability API).
 *
 * Enforces:
 * - `assertNotInsideFirestoreTx` on every call.
 * - Segment-encoded `CopySource` preserving `/` separators (A1).
 * - Per-request `AbortSignal.timeout` + bounded `maxAttempts` (M7).
 */
export class S3WalStorageClient implements IWalStorageClient {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly requestTimeoutMs: number;

  constructor(config: S3WalStorageConfig, clientOverride?: S3Client) {
    this.bucket = config.bucket;
    this.requestTimeoutMs = config.requestTimeoutMs ?? DEFAULT_S3_REQUEST_TIMEOUT_MS;
    this.client =
      clientOverride ??
      new S3Client({
        region: config.region,
        endpoint: config.endpoint,
        forcePathStyle: config.forcePathStyle ?? true,
        maxAttempts: config.maxAttempts ?? DEFAULT_S3_MAX_ATTEMPTS,
        credentials: {
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
        },
      });
  }

  private createRequestSignal(): AbortSignal {
    return AbortSignal.timeout(this.requestTimeoutMs);
  }

  async putObject(
    key: string,
    body: Buffer,
    contentType: string,
    metadata?: WalObjectMetadata
  ): Promise<{ eTag?: string; sha256: string }> {
    assertNotInsideFirestoreTx(`WalStorage.putObject(${key})`);
    const sha256 = computeSha256Hex(body);
    const res = await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        Metadata: normalizeMetadataOut({ ...metadata, payloadSha256: metadata?.payloadSha256 ?? sha256 }),
      }),
      { abortSignal: this.createRequestSignal() }
    );
    return { eTag: res.ETag, sha256 };
  }

  async getObject(
    key: string,
    maxBytes: number = FRONTIER_WORLD_CONSTANTS.MAX_TX_PAYLOAD_BYTES + 64 * 1024
  ): Promise<WalGetResult> {
    assertNotInsideFirestoreTx(`WalStorage.getObject(${key})`);
    const res = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
      { abortSignal: this.createRequestSignal() }
    );

    // REV4.1-F5: Enforce hard pre-read and streaming byte cap to prevent OOM on 512 MiB containers
    if (res.ContentLength !== undefined && res.ContentLength > maxBytes) {
      if (res.Body && 'destroy' in res.Body && typeof res.Body.destroy === 'function') {
        res.Body.destroy();
      }
      throw new WalPayloadValidationError(
        `WAL object ${key} Content-Length (${res.ContentLength} bytes) exceeds safe cap (${maxBytes} bytes)`
      );
    }

    const body = await readBoundedS3Body(res.Body, key, maxBytes);
    return {
      key,
      body,
      sha256: computeSha256Hex(body),
      metadata: normalizeMetadataIn(res.Metadata),
      lastModifiedMs: res.LastModified ? res.LastModified.getTime() : Date.now(),
    };
  }

  async headObject(key: string): Promise<WalHeadResult> {
    assertNotInsideFirestoreTx(`WalStorage.headObject(${key})`);
    try {
      const res = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
        { abortSignal: this.createRequestSignal() }
      );
      return {
        status: 'EXISTS',
        sizeBytes: res.ContentLength ?? 0,
        metadata: normalizeMetadataIn(res.Metadata),
        lastModifiedMs: res.LastModified ? res.LastModified.getTime() : Date.now(),
      };
    } catch (err: unknown) {
      if (isWalNotFoundError(err)) {
        return { status: 'NOT_FOUND' };
      }
      return {
        status: 'ACCESS_OR_NETWORK_ERROR',
        error: err,
        statusCode: extractHttpStatusCode(err),
      };
    }
  }

  async listPrefix(prefix: string): Promise<WalListedObject[]> {
    assertNotInsideFirestoreTx(`WalStorage.listPrefix(${prefix})`);
    const items: WalListedObject[] = [];
    let continuationToken: string | undefined;
    do {
      const res = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }),
        { abortSignal: this.createRequestSignal() }
      );
      for (const obj of res.Contents ?? []) {
        if (obj.Key) {
          items.push({
            key: obj.Key,
            sizeBytes: obj.Size ?? 0,
            lastModifiedMs: obj.LastModified ? obj.LastModified.getTime() : Date.now(),
            eTag: obj.ETag,
          });
        }
      }
      continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (continuationToken);

    return items.sort((a, b) => a.key.localeCompare(b.key));
  }

  async deleteObject(key: string): Promise<void> {
    assertNotInsideFirestoreTx(`WalStorage.deleteObject(${key})`);
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
      { abortSignal: this.createRequestSignal() }
    );
  }

  async copyObject(sourceKey: string, destKey: string): Promise<void> {
    assertNotInsideFirestoreTx(`WalStorage.copyObject(${sourceKey}->${destKey})`);
    await this.client.send(
      new CopyObjectCommand({
        Bucket: this.bucket,
        CopySource: buildS3CopySource(this.bucket, sourceKey),
        Key: destKey,
      }),
      { abortSignal: this.createRequestSignal() }
    );
  }
}

/**
 * Strongly-consistent in-memory WAL storage client for private unit/emulated testing ONLY.
 * NEVER used in production (prohibited by Rev2.8).
 */
export class InMemoryWalStorageClient implements IWalStorageClient {
  private readonly objects = new Map<
    string,
    { body: Buffer; contentType: string; metadata: WalObjectMetadata; lastModifiedMs: number; eTag: string }
  >();
  private nowMsFn: () => number;

  // Test fault injection & observability hooks
  public failHeadWithStatus: number | null = null;
  public failHeadWithTimeout = false;
  public failGetWithStatus: number | null = null;
  public failGetWithTimeout = false;
  public failDeleteAfterMutating = false;
  public failPut = false;
  public failGet = false;
  public getObjectCallCountByKey = new Map<string, number>();

  constructor(nowMsFn: () => number = () => Date.now()) {
    this.nowMsFn = nowMsFn;
  }

  setClock(nowMsFn: () => number): void {
    this.nowMsFn = nowMsFn;
  }

  setObjectLastModified(key: string, lastModifiedMs: number): void {
    const obj = this.objects.get(key);
    if (obj) obj.lastModifiedMs = lastModifiedMs;
  }

  hasRawKey(key: string): boolean {
    return this.objects.has(key);
  }

  async putObject(
    key: string,
    body: Buffer,
    contentType: string,
    metadata?: WalObjectMetadata
  ): Promise<{ eTag?: string; sha256: string }> {
    assertNotInsideFirestoreTx(`InMemoryWal.putObject(${key})`);
    if (this.failPut) {
      throw new WalTransientError('Injected WAL PUT failure', 503);
    }
    const copy = Buffer.from(body);
    const sha256 = computeSha256Hex(copy);
    const eTag = `"${sha256.slice(0, 32)}"`;
    this.objects.set(key, {
      body: copy,
      contentType,
      metadata: { ...metadata, payloadSha256: metadata?.payloadSha256 ?? sha256 },
      lastModifiedMs: this.nowMsFn(),
      eTag,
    });
    return { eTag, sha256 };
  }

  async getObject(key: string): Promise<WalGetResult> {
    assertNotInsideFirestoreTx(`InMemoryWal.getObject(${key})`);
    this.getObjectCallCountByKey.set(key, (this.getObjectCallCountByKey.get(key) ?? 0) + 1);
    if (this.failGetWithTimeout) {
      const err = new Error('Injected WAL GET timeout') as Error & { name: string };
      err.name = 'TimeoutError';
      throw err;
    }
    if (this.failGetWithStatus !== null) {
      const err = new Error(`Injected WAL GET HTTP ${this.failGetWithStatus}`) as Error & {
        $metadata?: { httpStatusCode: number };
      };
      err.$metadata = { httpStatusCode: this.failGetWithStatus };
      throw err;
    }
    if (this.failGet) {
      throw new WalTransientError('Injected WAL GET failure', 503);
    }
    const obj = this.objects.get(key);
    if (!obj) {
      const err = new Error(`NoSuchKey: ${key}`) as Error & { $metadata?: { httpStatusCode: number } };
      err.name = 'NoSuchKey';
      err.$metadata = { httpStatusCode: 404 };
      throw err;
    }
    const body = Buffer.from(obj.body);
    return {
      key,
      body,
      sha256: computeSha256Hex(body),
      metadata: { ...obj.metadata },
      lastModifiedMs: obj.lastModifiedMs,
    };
  }

  async headObject(key: string): Promise<WalHeadResult> {
    assertNotInsideFirestoreTx(`InMemoryWal.headObject(${key})`);
    if (this.failHeadWithTimeout) {
      const err = new Error('Injected WAL HEAD timeout');
      err.name = 'TimeoutError';
      return { status: 'ACCESS_OR_NETWORK_ERROR', error: err };
    }
    if (this.failHeadWithStatus !== null) {
      const err = new Error(`Injected WAL HEAD HTTP ${this.failHeadWithStatus}`);
      return {
        status: 'ACCESS_OR_NETWORK_ERROR',
        error: err,
        statusCode: this.failHeadWithStatus,
      };
    }
    const obj = this.objects.get(key);
    if (!obj) {
      return { status: 'NOT_FOUND' };
    }
    return {
      status: 'EXISTS',
      sizeBytes: obj.body.byteLength,
      metadata: { ...obj.metadata },
      lastModifiedMs: obj.lastModifiedMs,
    };
  }

  async listPrefix(prefix: string): Promise<WalListedObject[]> {
    assertNotInsideFirestoreTx(`InMemoryWal.listPrefix(${prefix})`);
    const result: WalListedObject[] = [];
    for (const [key, obj] of this.objects.entries()) {
      if (key.startsWith(prefix)) {
        result.push({
          key,
          sizeBytes: obj.body.byteLength,
          lastModifiedMs: obj.lastModifiedMs,
          eTag: obj.eTag,
        });
      }
    }
    return result.sort((a, b) => a.key.localeCompare(b.key));
  }

  async deleteObject(key: string): Promise<void> {
    assertNotInsideFirestoreTx(`InMemoryWal.deleteObject(${key})`);
    this.objects.delete(key);
    if (this.failDeleteAfterMutating) {
      throw new Error('Injected lost network response AFTER R2 DELETE succeeded');
    }
  }

  async copyObject(sourceKey: string, destKey: string): Promise<void> {
    assertNotInsideFirestoreTx(`InMemoryWal.copyObject(${sourceKey}->${destKey})`);
    const obj = this.objects.get(sourceKey);
    if (!obj) {
      throw new Error(`NoSuchKey for copy: ${sourceKey}`);
    }
    this.objects.set(destKey, {
      body: Buffer.from(obj.body),
      contentType: obj.contentType,
      metadata: { ...obj.metadata },
      lastModifiedMs: this.nowMsFn(),
      eTag: obj.eTag,
    });
  }
}
