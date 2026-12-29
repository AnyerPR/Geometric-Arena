/**
 * GEOMETRIC ARENA: FRONTIER — Hardened Real Infrastructure Validation Script
 *
 * Executes isolated end-to-end validation against:
 *   - Real Firebase Admin Firestore (composite indexes, single-attempt transactions, server readTime)
 *   - Real S3-compatible external WAL storage (Cloudflare R2 or GCS/AWS S3 API)
 *   - Real multi-process Node.js lease competition against the shared Firestore instance
 *   - Real Linux cgroup memory & swap verification (`ContainerMemoryMonitor` + strict v2/v1/hybrid checks)
 *
 * Security & Safety Guarantees (SEC-C1..B3, NEW-02..NEW-08, AUDIT2-H1..H5, M2, L1):
 *   - AUDIT2-H1: Strict cgroup v2 vs v1 separation & fail-closed hybrid rejection:
 *       * v2 requires exact `memory.max == expectedBytes` AND `memory.swap.max === '0'`.
 *       * v1 requires exact `memory.limit_in_bytes == expectedBytes` AND `memory.memsw.limit_in_bytes == expectedBytes`
 *         (explicitly rejecting `'0'` on v1) plus `memory.oom_control` `oom_kill` inspection when available.
 *       * Ambiguous hybrid v1+v2 hierarchies and missing/malformed files FAIL closed.
 *   - AUDIT2-H2: FD-based TOCTOU-free `readBoundedSecretFile`: opens once with `O_RDONLY | O_NOFOLLOW`,
 *       validates `fstatSync(fd)` (regular file, `0 < size <= maxBytes`), reads bounded chunks from
 *       the same descriptor, enforces `Buffer.byteLength`, and always closes `fd` in `finally`.
 *   - AUDIT2-H3: Strict SSRF defense for S3/R2 endpoints:
 *       * HTTPS only, port 443 exclusively, no userinfo, no path/query/fragment, strict R2/S3/GCS host rules.
 *       * Resolves all A/AAAA DNS records, rejects if ANY IP is disallowed (IPv4/IPv6/IPv4-mapped),
 *         pins connections via custom `https.Agent` `lookup` preserving TLS/SNI verification, and
 *         rejects HTTP 3xx redirects + cross-host requests in `PinnedNoRedirectS3HttpHandler`.
 *   - AUDIT2-H4: Strict Google/Firebase credential policy:
 *       * Accepts ONLY `type === 'service_account'` JSON read safely into memory and initialized via
 *         `cert(parsedServiceAccount)` (zero disk re-read, zero metadata fallback).
 *       * Explicitly rejects `authorized_user`, `external_account`, arbitrary `credential_source.url` /
 *         `token_url` / `token_uri`, and unverifiable `EXPLICIT_ADC` / ambient ADC.
 *   - AUDIT2-H5: Single unified termination & cleanup lifecycle:
 *       * `SIGINT`/`SIGTERM` handlers ONLY mark interrupted and stop child processes (never race `finally`).
 *       * `BoundedFirestoreAdapter` keeps underlying raw RPC promises tracked in `ValidationExecutionController`
 *         even after `ClientWaitDeadlineError` fires (never falsely reporting `allSettled === true`).
 *       * Idempotent, time-bounded cleanup with a REAL bounded delay before Pass 2 verification sweep.
 *       * Never emits `PASS` when interrupted, when any RPC remains unsettled, or when cleanup/lease fails.
 *   - AUDIT2-M2: Comprehensive redaction across inline + `*_FILE` secrets, `Authorization`,
 *       `Proxy-Authorization`, `Cookie`, `Set-Cookie`, escaped/multiline JSON, PEM blocks, and secret paths.
 *   - AUDIT2-L1: UTF-8 byte-length checks (`Buffer.byteLength`), v1 `oom_control` inspection, and
 *       resilient paginated cleanup that continues past failing pages without infinite loops.
 */

import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  type Stats,
} from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { dirname, parse as parsePath, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { S3Client } from '@aws-sdk/client-s3';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import type { HttpRequest, HttpResponse } from '@smithy/core/protocols';
import type { HttpHandlerOptions } from '@smithy/types';
import { cert, getApps, initializeApp, type App, type ServiceAccount } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import {
  ContainerMemoryMonitor,
  FRONTIER_WORLD_CONSTANTS,
  FirebaseAdminFrontierAdapter,
  FrontierCoopReadinessGuard,
  FrontierPaths,
  FrontierTransactionRunner,
  FrontierWorldEngine,
  LeaseLostError,
  LeaseManager,
  MIB_BYTES,
  MultipartRecoveryService,
  RecoveryBarrierService,
  S3WalStorageClient,
  WalIntentQueue,
  WalKeyBuilder,
  WalLedgerReconciler,
  assertSafeFrontierId,
  type ActiveLeaseHandle,
  type FrontierPartPayload,
  type FrontierWorldHeader,
  type IDocumentSnapshot,
  type IFirestoreDatabase,
  type IQueryFilter,
  type IQueryOrder,
  type ITransaction,
  type IWalStorageClient,
  type MemoryTelemetrySnapshot,
  type PersistentChunkOverlay,
} from '../server/frontier/index.ts';

// ============================================================================
// Explicit Result & Error Classification (Zero False Positives)
// ============================================================================

export type ValidationStepStatus = 'PASS' | 'FAIL' | 'BLOCKED' | 'NOT RUN';

export interface ValidationStepRecord {
  readonly id: string;
  readonly label: string;
  status: ValidationStepStatus;
  detail: string;
}

export class ValidationBlockedError extends Error {
  public readonly code = 'FRONTIER_VALIDATION_BLOCKED' as const;
  constructor(message: string) {
    super(message);
    this.name = 'ValidationBlockedError';
  }
}

export class ValidationInterruptedError extends Error {
  public readonly code = 'FRONTIER_VALIDATION_INTERRUPTED' as const;
  public readonly signal: NodeJS.Signals;
  constructor(signal: NodeJS.Signals, phase: string) {
    super(`Validation interrupted by ${signal} before ${phase}`);
    this.name = 'ValidationInterruptedError';
    this.signal = signal;
  }
}

export class ClientWaitDeadlineError extends Error {
  public readonly code = 'FRONTIER_CLIENT_WAIT_DEADLINE' as const;
  constructor(operation: string, waitMs: number) {
    super(
      `Client-side wait deadline exceeded (${waitMs}ms) while awaiting ${operation} ` +
        `(note: the client stopped waiting; underlying remote RPC cancellation is not guaranteed)`
    );
    this.name = 'ClientWaitDeadlineError';
  }
}

// ============================================================================
// Error & Diagnostic Sanitization (SEC-A4, NEW-08, AUDIT2-M2)
// ============================================================================

const MAX_DIAGNOSTIC_LENGTH = 900;
export const MAX_CREDENTIALS_FILE_BYTES = 256 * 1024; // 256 KiB (NEW-03, NEW-06, AUDIT2-H2)
export const MAX_WAL_SECRET_FILE_BYTES = 16 * 1024; // 16 KiB

const SECRET_FILE_ENV_KEYS = [
  'FRONTIER_WAL_ACCESS_KEY_ID_FILE',
  'FRONTIER_WAL_SECRET_ACCESS_KEY_FILE',
  'FIREBASE_SERVICE_ACCOUNT_JSON_FILE',
  'GOOGLE_APPLICATION_CREDENTIALS',
] as const;

function expandSecretVariants(rawSecrets: readonly (string | undefined)[]): string[] {
  const expanded = new Set<string>();
  for (const item of rawSecrets) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (trimmed.length < 6) continue;
    expanded.add(trimmed);
    // Also register JSON-escaped variant (handles \" and \n inside JSON error messages)
    const jsonEscaped = JSON.stringify(trimmed).slice(1, -1);
    if (jsonEscaped.length >= 6 && jsonEscaped !== trimmed) {
      expanded.add(jsonEscaped);
    }
    // For multiline secrets (e.g., PEM private keys, multiline JSON), also register non-trivial lines
    if (trimmed.includes('\n')) {
      for (const line of trimmed.split(/\r?\n/)) {
        const cleanLine = line.trim();
        if (
          cleanLine.length >= 10 &&
          !cleanLine.startsWith('-----BEGIN ') &&
          !cleanLine.startsWith('-----END ') &&
          cleanLine !== '{' &&
          cleanLine !== '}'
        ) {
          expanded.add(cleanLine);
        }
      }
    }
  }
  return [...expanded].sort((a, b) => b.length - a.length);
}

export function sanitizeDiagnosticText(
  input: string,
  extraSecrets: readonly (string | undefined)[] = [],
  maxLength: number = MAX_DIAGNOSTIC_LENGTH
): string {
  let out = String(input);

  // 1. Redact exact known runtime secrets (raw, JSON-escaped, and multiline fragments; longest first)
  for (const secret of expandSecretVariants(extraSecrets)) {
    out = out.split(secret).join('[REDACTED_SECRET]');
  }

  // 2. Redact PEM private key blocks (multiline, escaped \n, and truncated headers)
  out = out.replace(
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gi,
    '[REDACTED_PEM_KEY]'
  );
  out = out.replace(
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----(?:\\n|[^\r\n"])*/gi,
    '[REDACTED_PEM_KEY]'
  );

  // 3. Redact sensitive HTTP headers (Authorization, Proxy-Authorization, Cookie, Set-Cookie, API keys)
  //    NOTE: Match full header value up to line break or pipe separator so comma-delimited schemes
  //    (Digest, AWS4-HMAC-SHA256) cannot leak trailing parameters.
  out = out.replace(
    /\b((?:proxy-)?authorization\s*[:=]\s*)(bearer|basic|digest|aws4-hmac-sha256)\s+[^\r\n|]+/gi,
    '$1$2 [REDACTED_AUTH]'
  );
  out = out.replace(
    /\b((?:proxy-)?authorization\s*[:=]\s*)[^\r\n|]+/gi,
    '$1[REDACTED_AUTH]'
  );
  out = out.replace(
    /\b((?:set-)?cookie\s*[:=]\s*)[^\r\n|]+/gi,
    '$1[REDACTED_COOKIE]'
  );
  out = out.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi, '$1 [REDACTED_TOKEN]');

  // 4. Redact AWS SigV4 components, signed URL query params, and colon/equals security headers
  out = out.replace(/AWS4-HMAC-SHA256\s+[^\r\n|]+/gi, 'AWS4-HMAC-SHA256 [REDACTED_SIGV4]');
  out = out.replace(
    /([?&](?:X-Amz-Signature|X-Amz-Credential|X-Amz-Security-Token|X-Goog-Signature|X-Goog-Credential|Signature|AWSAccessKeyId|GoogleAccessId|access_token|refresh_token|id_token|token|sig|key|password|secret)=)[^&\s"']+/gi,
    '$1[REDACTED]'
  );
  out = out.replace(
    /\b(Credential|Signature|X-Amz-Security-Token|X-Amz-Credential|X-Amz-Signature|X-Goog-Api-Key|X-Goog-Signature|X-Api-Key|Api-Key|X-Auth-Token|X-Access-Token|X-Secret-Key)\s*([:=]\s*)[^\r\n,\s&"']+/gi,
    '$1$2[REDACTED]'
  );

  // 5. Redact sensitive JSON fields (supporting escaped quotes `\"` and multiline values — AUDIT2-M2)
  out = out.replace(
    /("(?:private_key|private_key_id|secretAccessKey|secret_access_key|accessKeyId|access_key_id|client_secret|refresh_token|access_token|id_token|token|api_key|password|authorization|proxy_authorization|cookie|set_cookie)"\s*:\s*")((?:\\[\s\S]|[^"\\])*)(")/gi,
    '$1[REDACTED]$3'
  );

  // 6. Redact embedded basic-auth credentials in URLs
  out = out.replace(/(https?:\/\/)([^/\s:@]+):([^/\s@]+)@/gi, '$1[REDACTED_USER]:[REDACTED_PASS]@');

  // 7. Redact sensitive secret filesystem paths (e.g. /run/secrets/*, frontier-val-secrets.*/*, *.pem/*.key/*.p12, *service-account*.json)
  out = out.replace(
    /(?:\/run\/secrets\/[^\s"'`,;)}\]]+|\/(?:dev\/shm|tmp|var\/tmp|run\/user\/\d+)\/frontier-val-secrets\.[^\s"'`,;)}\]]+|(?:[A-Za-z]:)?(?:\/[\w.-]+)+\/(?:[^/\s"'`,;)}\]]*(?:secret|credential|service[-_]?account|private[-_]?key|gcp[-_]?sa)[^/\s"'`,;)}\]]*|[^/\s"'`,;)}\]]+\.(?:pem|key|p12|pfx)))/gi,
    '[REDACTED_SECRET_PATH]'
  );

  // 8. Bound diagnostic length so raw payloads cannot flood logs
  if (out.length > maxLength) {
    out = `${out.slice(0, maxLength)}...[truncated]`;
  }
  return out;
}

export function sanitizeError(
  err: unknown,
  extraSecrets: readonly (string | undefined)[] = []
): string {
  const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return sanitizeDiagnosticText(raw, extraSecrets);
}

// ============================================================================
// FD-Based TOCTOU-Free Bounded Secret File Reader (AUDIT2-H2)
// ============================================================================

export interface SecretFileFsOps {
  readonly openSync: (path: string, flags: number) => number;
  readonly fstatSync: (fd: number) => Pick<Stats, 'isFile' | 'size'>;
  readonly lstatSync?: (path: string) => Pick<Stats, 'isSymbolicLink' | 'isDirectory' | 'dev' | 'ino'>;
  readonly readSync: (
    fd: number,
    buffer: Buffer,
    offset: number,
    length: number,
    position: number | null
  ) => number;
  readonly closeSync: (fd: number) => void;
  readonly O_RDONLY: number;
  readonly O_NOFOLLOW: number | undefined;
}

const DEFAULT_SECRET_FILE_FS_OPS: SecretFileFsOps = {
  openSync: (p, flags) => openSync(p, flags),
  fstatSync: (fd) => fstatSync(fd),
  lstatSync: (p) => lstatSync(p),
  readSync: (fd, buf, offset, length, pos) => readSync(fd, buf, offset, length, pos),
  closeSync: (fd) => closeSync(fd),
  O_RDONLY: fsConstants.O_RDONLY,
  O_NOFOLLOW: fsConstants.O_NOFOLLOW,
};

const DARWIN_TOP_LEVEL_SYSTEM_LINKS: ReadonlySet<string> = new Set(['/var', '/tmp', '/etc']);

function verifyNoSymlinkParentDirs(
  filePath: string,
  label: string,
  lstatFn: NonNullable<SecretFileFsOps['lstatSync']>
): { parentDir: string; dev: number | bigint; ino: number | bigint } {
  const absPath = resolve(filePath);
  const parentDir = dirname(absPath);
  const parsed = parsePath(parentDir);
  const root = parsed.root || '/';
  const relParts = parentDir.slice(root.length).split('/').filter(Boolean);

  let current = root;
  for (let i = 0; i < relParts.length; i++) {
    current = current === '/' ? `/${relParts[i]!}` : `${current}/${relParts[i]!}`;
    let st: Pick<Stats, 'isSymbolicLink' | 'isDirectory' | 'dev' | 'ino'>;
    try {
      st = lstatFn(current);
    } catch {
      throw new ValidationBlockedError(`${label} parent directory is inaccessible or does not exist`);
    }
    if (st.isSymbolicLink()) {
      const allowDarwinSystemRoot =
        process.platform === 'darwin' && i === 0 && DARWIN_TOP_LEVEL_SYSTEM_LINKS.has(current);
      if (!allowDarwinSystemRoot) {
        throw new ValidationBlockedError(
          `${label} has a symlink in a parent directory component (parent directory symlinks are prohibited to prevent path substitution)`
        );
      }
    } else if (!st.isDirectory()) {
      throw new ValidationBlockedError(`${label} parent path component is not a directory`);
    }
  }

  let parentStat: Pick<Stats, 'isSymbolicLink' | 'isDirectory' | 'dev' | 'ino'>;
  try {
    parentStat = lstatFn(parentDir);
  } catch {
    throw new ValidationBlockedError(`${label} parent directory could not be verified`);
  }
  return { parentDir, dev: parentStat.dev, ino: parentStat.ino };
}

/**
 * Verifies parent directory components contain zero symlinks, captures parent `(dev, ino)`,
 * opens the secret file ONCE using `O_RDONLY | O_NOFOLLOW`, re-verifies parent `(dev, ino)`
 * to detect concurrent parent directory substitution, inspects `fstatSync(fd)` (regular file,
 * `0 < size <= maxBytes`), reads bounded chunks from the SAME open descriptor, enforces byte
 * cap via `Buffer.byteLength`, and ALWAYS closes `fd` in `finally` (AUDIT2-H2, AUDIT2-L1).
 */
export function readBoundedSecretFile(
  filePath: string,
  maxBytes: number,
  label: string,
  fsOps: SecretFileFsOps = DEFAULT_SECRET_FILE_FS_OPS
): string {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new ValidationBlockedError(`${label}: invalid maxBytes cap (${String(maxBytes)})`);
  }
  if (typeof filePath !== 'string' || filePath.trim().length === 0 || filePath.includes('\0')) {
    throw new ValidationBlockedError(`${label} points to an invalid path`);
  }

  // Fail closed if platform does not provide O_NOFOLLOW (AUDIT2-H2)
  if (typeof fsOps.O_NOFOLLOW !== 'number' || fsOps.O_NOFOLLOW === 0) {
    throw new ValidationBlockedError(
      `${label}: platform lacks O_NOFOLLOW support required for symlink-safe secret file reading`
    );
  }

  // Reject symlinks in any parent directory component and snapshot parent inode before open
  const parentSnapshot = fsOps.lstatSync
    ? verifyNoSymlinkParentDirs(filePath, label, fsOps.lstatSync)
    : null;

  let fd: number | null = null;
  try {
    try {
      fd = fsOps.openSync(filePath, fsOps.O_RDONLY | fsOps.O_NOFOLLOW);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === 'ELOOP') {
        throw new ValidationBlockedError(
          `${label} must not be a symlink (rejected atomically via O_NOFOLLOW)`
        );
      }
      if (code === 'EACCES' || code === 'EPERM') {
        throw new ValidationBlockedError(`${label} file is not readable (permission denied)`);
      }
      throw new ValidationBlockedError(`${label} points to a non-existent or inaccessible path`);
    }

    // Re-verify parent directory (dev, ino) & non-symlink status after open to detect parent swap
    if (parentSnapshot && fsOps.lstatSync) {
      let postParentStat: Pick<Stats, 'isSymbolicLink' | 'isDirectory' | 'dev' | 'ino'>;
      try {
        postParentStat = fsOps.lstatSync(parentSnapshot.parentDir);
      } catch {
        throw new ValidationBlockedError(`${label} parent directory changed or disappeared during open`);
      }
      if (
        postParentStat.isSymbolicLink() ||
        postParentStat.dev !== parentSnapshot.dev ||
        postParentStat.ino !== parentSnapshot.ino
      ) {
        throw new ValidationBlockedError(
          `${label} parent directory was substituted concurrently during open (TOCTOU detected)`
        );
      }
    }

    let st: Pick<Stats, 'isFile' | 'size'>;
    try {
      st = fsOps.fstatSync(fd);
    } catch {
      throw new ValidationBlockedError(`${label} descriptor metadata could not be verified`);
    }

    if (!st.isFile()) {
      throw new ValidationBlockedError(`${label} must reference a regular file`);
    }
    if (!Number.isFinite(st.size) || st.size <= 0) {
      throw new ValidationBlockedError(`${label} file is empty`);
    }
    if (st.size > maxBytes) {
      throw new ValidationBlockedError(
        `${label} file exceeds maximum allowed size (${maxBytes} bytes)`
      );
    }

    // Read bounded chunks from the SAME open descriptor (never re-open by path; detects concurrent growth!)
    const chunks: Buffer[] = [];
    let totalRead = 0;
    const chunkSize = Math.min(16 * 1024, maxBytes + 1);
    while (true) {
      const remainingAllowance = maxBytes + 1 - totalRead;
      const toRead = Math.min(chunkSize, remainingAllowance);
      const buf = Buffer.allocUnsafe(toRead);
      let bytesRead: number;
      try {
        bytesRead = fsOps.readSync(fd, buf, 0, toRead, null);
      } catch {
        throw new ValidationBlockedError(`${label} file read failed`);
      }
      if (bytesRead <= 0) {
        break;
      }
      totalRead += bytesRead;
      if (totalRead > maxBytes) {
        throw new ValidationBlockedError(
          `${label} file grew beyond maximum allowed size (${maxBytes} bytes) during read`
        );
      }
      chunks.push(buf.subarray(0, bytesRead));
    }

    if (totalRead <= 0) {
      throw new ValidationBlockedError(`${label} file became empty during read`);
    }

    const combined = Buffer.concat(chunks, totalRead);
    const decoded = combined.toString('utf8');
    if (Buffer.byteLength(decoded, 'utf8') > maxBytes) {
      throw new ValidationBlockedError(
        `${label} UTF-8 content exceeds maximum allowed size (${maxBytes} bytes)`
      );
    }
    return decoded;
  } finally {
    if (fd !== null) {
      try {
        fsOps.closeSync(fd);
      } catch {
        // Best-effort close on descriptor
      }
    }
  }
}

/**
 * Extracts known secret strings from inline env vars AND safely loads bounded secret contents
 * from `*_FILE` / `GOOGLE_APPLICATION_CREDENTIALS` env vars (without throwing or logging values)
 * so preflight and top-level catch blocks redact secrets even in Container 2 (AUDIT2-M2).
 */
export function extractKnownEnvSecrets(
  env: NodeJS.ProcessEnv,
  fsOps: SecretFileFsOps = DEFAULT_SECRET_FILE_FS_OPS
): string[] {
  const secrets: string[] = [];
  const push = (val: string | undefined) => {
    if (typeof val === 'string' && val.trim().length >= 6) {
      secrets.push(val.trim());
    }
  };
  const extractJsonFields = (raw: string) => {
    push(raw);
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (typeof parsed.private_key === 'string') push(parsed.private_key);
      if (typeof parsed.private_key_id === 'string') push(parsed.private_key_id);
      if (typeof parsed.client_email === 'string') push(parsed.client_email);
      if (typeof parsed.client_secret === 'string') push(parsed.client_secret);
      if (typeof parsed.refresh_token === 'string') push(parsed.refresh_token);
    } catch {
      // Ignore parse failure; raw content itself is already registered
    }
  };

  // Inline environment secrets
  push(env.FRONTIER_WAL_ACCESS_KEY_ID);
  push(env.FRONTIER_WAL_SECRET_ACCESS_KEY);
  const rawSa = env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawSa) {
    extractJsonFields(rawSa);
  }

  // *_FILE & credential file secrets + their file paths (bounded, symlink-safe, non-throwing)
  for (const key of SECRET_FILE_ENV_KEYS) {
    const filePath = env[key]?.trim();
    if (!filePath) continue;
    push(filePath);
    const cap =
      key === 'FRONTIER_WAL_ACCESS_KEY_ID_FILE' || key === 'FRONTIER_WAL_SECRET_ACCESS_KEY_FILE'
        ? MAX_WAL_SECRET_FILE_BYTES
        : MAX_CREDENTIALS_FILE_BYTES;
    try {
      const content = readBoundedSecretFile(filePath, cap, key, fsOps).trim();
      if (key === 'FIREBASE_SERVICE_ACCOUNT_JSON_FILE' || key === 'GOOGLE_APPLICATION_CREDENTIALS') {
        extractJsonFields(content);
      } else {
        push(content);
      }
    } catch {
      // Never throw during defensive secret collection; path itself is already registered
    }
  }

  return secrets;
}

// ============================================================================
// Strict Numeric Env Parsing (NEW-08)
// ============================================================================

export function parseStrictPositiveIntEnv(
  raw: string | undefined,
  defaultVal: number,
  min: number,
  max: number,
  envName: string
): number {
  if (raw === undefined || raw.trim() === '') {
    return defaultVal;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new ValidationBlockedError(
      `Invalid ${envName}: must be a base-10 integer between ${min} and ${max} (got "${trimmed}")`
    );
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < min || num > max) {
    throw new ValidationBlockedError(
      `Invalid ${envName}: value ${trimmed} is outside allowed range [${min}, ${max}]`
    );
  }
  return num;
}

// ============================================================================
// Strict SSRF, IPv4/IPv6, DNS Resolution Pinning & No-Redirect S3 Handler (AUDIT2-H3)
// ============================================================================

// Strict Cloudflare R2 account endpoint (single account label + optional .eu/.fedramp jurisdiction)
const R2_ENDPOINT_HOST_RE = /^[a-z0-9][a-z0-9-]{2,62}(\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com$/;
// Strict AWS S3 API endpoints ONLY (explicitly rejects evil.amazonaws.com, execute-api, ec2, etc.)
const AWS_S3_ENDPOINT_HOST_RE = /^s3(?:\.dualstack)?\.[a-z]{2}(?:-[a-z]+)+-\d+\.amazonaws\.com$/;
const EXACT_ALLOWED_WAL_HOSTS: ReadonlySet<string> = new Set([
  'storage.googleapis.com',
  's3.amazonaws.com',
]);

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const octets = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] as const;
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return [octets[0], octets[1], octets[2], octets[3]];
}

function isDisallowedIpv4Octets(octets: [number, number, number, number]): boolean {
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8 (this host)
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT / RFC6598)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + broadcast
  return false;
}

/**
 * Expands any valid IPv6 literal (including `::` shorthand and dotted-quad IPv4-embedded forms)
 * into eight 16-bit unsigned integers. Returns null if malformed.
 */
function parseIpv6Groups(rawIp: string): number[] | null {
  if (rawIp.includes('%')) return null; // Reject zone IDs outright
  let ip = rawIp.toLowerCase();

  // Handle dotted-quad IPv4 suffix (e.g. ::ffff:169.254.169.254 or ::127.0.0.1)
  const lastColon = ip.lastIndexOf(':');
  if (lastColon >= 0 && ip.slice(lastColon + 1).includes('.')) {
    const v4 = parseIpv4Octets(ip.slice(lastColon + 1));
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    ip = `${ip.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const parts = ip.split('::');
  if (parts.length > 2) return null;

  const parseSegmentList = (seg: string): number[] | null => {
    if (seg === '') return [];
    const items = seg.split(':');
    const out: number[] = [];
    for (const item of items) {
      if (!/^[0-9a-f]{1,4}$/.test(item)) return null;
      out.push(parseInt(item, 16));
    }
    return out;
  };

  if (parts.length === 1) {
    const groups = parseSegmentList(parts[0]!);
    return groups && groups.length === 8 ? groups : null;
  }

  const head = parseSegmentList(parts[0]!);
  const tail = parseSegmentList(parts[1]!);
  if (!head || !tail) return null;
  const missing = 8 - (head.length + tail.length);
  if (missing < 1) return null;
  return [...head, ...Array<number>(missing).fill(0), ...tail];
}

function isDisallowedIpv6Groups(g: number[]): boolean {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const allZero = g.every((x) => x === 0);
  if (allZero) return true; // :: (unspecified)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 1) {
    return true; // ::1 (loopback)
  }
  // IPv4-mapped IPv6 ::ffff:0:0/96 (always disallowed — includes ::ffff:169.254.169.254 / ::ffff:a9fe:a9fe)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return true;
  }
  // IPv4-compatible IPv6 ::/96 and IPv4-translated ::ffff:0:0:0/96
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return true;
  }
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) {
    return true;
  }
  // NAT64 well-known (64:ff9b::/96) and local-use (64:ff9b:1::/48)
  if (g0 === 0x0064 && g1 === 0xff9b && ((g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) || g2 === 1)) {
    return true;
  }
  // Discard prefix 100::/64
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true;
  // Teredo (2001::/32), Documentation (2001:db8::/32), 6to4 (2002::/16)
  if (g0 === 0x2001 && (g1 === 0x0000 || g1 === 0x0db8)) return true;
  if (g0 === 0x2002) return true;
  // ULA fc00::/7
  if ((g0 & 0xfe00) === 0xfc00) return true;
  // Link-local fe80::/10 and deprecated site-local fec0::/10
  if ((g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0) return true;
  // Multicast ff00::/8
  if ((g0 & 0xff00) === 0xff00) return true;

  return false;
}

/**
 * Validates any resolved IP address (IPv4 or IPv6, including IPv4-mapped IPv6).
 * Returns `true` (disallowed) for any non-public, special, or malformed IP address.
 */
export function isDisallowedIpAddress(rawIp: string): boolean {
  const cleaned = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!cleaned || cleaned.includes('%') || /[\s\0]/.test(cleaned)) {
    return true;
  }
  const kind = isIP(cleaned);
  if (kind === 4) {
    const octets = parseIpv4Octets(cleaned);
    return !octets || isDisallowedIpv4Octets(octets);
  }
  if (kind === 6 || cleaned.includes(':')) {
    const groups = parseIpv6Groups(cleaned);
    return !groups || isDisallowedIpv6Groups(groups);
  }
  return true; // Non-IP passed to IP validator fails closed
}

/**
 * Full structural IPv4, IPv6, IPv4-mapped IPv6, metadata, and internal hostname SSRF check.
 */
export function isDisallowedEndpointHost(hostname: string): boolean {
  const strippedBrackets = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!strippedBrackets) return true;

  if (strippedBrackets.includes('%') || /[\s\0]/.test(strippedBrackets)) {
    return true;
  }

  const host = strippedBrackets.replace(/\.+$/, '');
  if (!host) return true;

  const ipKind = isIP(host);
  if (ipKind === 4 || ipKind === 6 || host.includes(':')) {
    return isDisallowedIpAddress(host);
  }

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === 'metadata' ||
    host.endsWith('.metadata') ||
    host === 'metadata.google.internal' ||
    host.endsWith('.metadata.google.internal') ||
    host === 'metadata.goog' ||
    host === 'instance-data' ||
    host.endsWith('.local') ||
    host.endsWith('.localdomain') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa')
  ) {
    return true;
  }

  if (!host.includes('.')) {
    return true;
  }

  return false;
}

const VALID_DNS_HOSTNAME_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function resolveExplicitCustomAllowedHosts(extraHostsEnv: string | undefined): Set<string> {
  const extraHosts = new Set<string>();
  if (!extraHostsEnv || extraHostsEnv.trim().length === 0) {
    return extraHosts;
  }
  for (const raw of extraHostsEnv.split(',')) {
    const host = raw.trim().toLowerCase().replace(/\.+$/, '');
    if (!host) continue;
    // Prohibit wildcards and IP literals in custom host allowlist (fail closed)
    if (host.includes('*') || isIP(host) !== 0 || !VALID_DNS_HOSTNAME_RE.test(host)) {
      throw new ValidationBlockedError(
        `FRONTIER_WAL_ALLOWED_ENDPOINT_HOSTS must list exact public DNS hostnames without wildcards or IPs (invalid entry: ${host})`
      );
    }
    if (isDisallowedEndpointHost(host)) {
      throw new ValidationBlockedError(
        `FRONTIER_WAL_ALLOWED_ENDPOINT_HOSTS contains a disallowed local/private/metadata host (${host})`
      );
    }
    extraHosts.add(host);
  }
  return extraHosts;
}

function isAllowedStorageEndpointHost(cleanHost: string, customAllowedHosts: ReadonlySet<string>): boolean {
  if (EXACT_ALLOWED_WAL_HOSTS.has(cleanHost)) return true;
  if (R2_ENDPOINT_HOST_RE.test(cleanHost)) return true;
  if (AWS_S3_ENDPOINT_HOST_RE.test(cleanHost)) return true;
  if (customAllowedHosts.has(cleanHost)) return true;
  return false;
}

/**
 * Strictly validates external WAL storage endpoint URL (AUDIT2-H3):
 * - HTTPS only
 * - Port 443 exclusively (implicit or `:443`)
 * - Zero userinfo, zero query string, zero fragment, zero arbitrary path
 * - Rejects IP literals, private/metadata/internal hosts, and overly broad domains (`evil.amazonaws.com`)
 * - Enforces strict R2 account endpoint, strict AWS S3 regional API endpoint, `storage.googleapis.com`,
 *   or exact public custom hostnames explicitly listed in `FRONTIER_WAL_ALLOWED_ENDPOINT_HOSTS`.
 */
export function validateHttpsWalEndpoint(
  rawEndpoint: string | undefined,
  extraAllowedHostsEnv?: string
): string {
  const trimmed = rawEndpoint?.trim();
  if (!trimmed) {
    throw new ValidationBlockedError('Missing required environment variable: FRONTIER_WAL_ENDPOINT');
  }
  // Reject control characters, whitespace, backslashes, query/fragment markers before URL parsing
  if (/[\x00-\x20\x7f\\]/.test(trimmed)) {
    throw new ValidationBlockedError(
      'FRONTIER_WAL_ENDPOINT contains disallowed whitespace, control characters, or backslashes'
    );
  }
  if (trimmed.includes('?') || trimmed.includes('#')) {
    throw new ValidationBlockedError(
      'FRONTIER_WAL_ENDPOINT must not include query strings or fragments'
    );
  }
  if (!/^https:\/\//i.test(trimmed)) {
    throw new ValidationBlockedError('FRONTIER_WAL_ENDPOINT must start with https://');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ValidationBlockedError('FRONTIER_WAL_ENDPOINT is not a valid URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new ValidationBlockedError(
      `FRONTIER_WAL_ENDPOINT must use https:// (got ${parsed.protocol})`
    );
  }
  if (parsed.username || parsed.password || trimmed.includes('@')) {
    throw new ValidationBlockedError('FRONTIER_WAL_ENDPOINT must not embed credentials in URL');
  }
  // Port 443 exclusively (also reject non-canonical raw ports like `:0443` or empty `:`)
  if (parsed.port !== '' && parsed.port !== '443') {
    throw new ValidationBlockedError(
      `FRONTIER_WAL_ENDPOINT must use port 443 exclusively (got :${parsed.port})`
    );
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    throw new ValidationBlockedError(
      'FRONTIER_WAL_ENDPOINT must not include query strings or fragments'
    );
  }

  // Inspect raw authority & raw path after `https://` to catch `:0443`, `:`, `//`, `/./`, `/../`, `..`
  const afterScheme = trimmed.slice('https://'.length);
  const firstSlashIdx = afterScheme.indexOf('/');
  const rawAuthority = firstSlashIdx >= 0 ? afterScheme.slice(0, firstSlashIdx) : afterScheme;
  const rawPath = firstSlashIdx >= 0 ? afterScheme.slice(firstSlashIdx) : '';

  if (rawAuthority.includes(':')) {
    // Reject IPv6 brackets or non-canonical ports (only exact `<host>:443` is permitted)
    if (rawAuthority.includes('[') || rawAuthority.includes(']')) {
      throw new ValidationBlockedError(
        `FRONTIER_WAL_ENDPOINT must not use IPv6 literal hosts (${rawAuthority})`
      );
    }
    const colonIdx = rawAuthority.indexOf(':');
    const rawPort = rawAuthority.slice(colonIdx + 1);
    if (rawPort !== '443' || rawAuthority.indexOf(':', colonIdx + 1) >= 0) {
      throw new ValidationBlockedError(
        `FRONTIER_WAL_ENDPOINT must use canonical port 443 exclusively (got :${rawPort})`
      );
    }
  }

  if ((parsed.pathname !== '/' && parsed.pathname !== '') || (rawPath !== '' && rawPath !== '/')) {
    throw new ValidationBlockedError(
      `FRONTIER_WAL_ENDPOINT must not include an arbitrary path (got "${rawPath || parsed.pathname}")`
    );
  }

  // Reject multiple trailing dots (`host..`) while permitting single canonical FQDN trailing dot (`host.`)
  if (parsed.hostname.endsWith('..')) {
    throw new ValidationBlockedError(
      `FRONTIER_WAL_ENDPOINT host (${parsed.hostname}) contains invalid trailing dots`
    );
  }

  if (isDisallowedEndpointHost(parsed.hostname)) {
    throw new ValidationBlockedError(
      `FRONTIER_WAL_ENDPOINT targets a disallowed local/private/IPv6-reserved/metadata host (${parsed.hostname})`
    );
  }

  const cleanHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!VALID_DNS_HOSTNAME_RE.test(cleanHost)) {
    throw new ValidationBlockedError(
      `FRONTIER_WAL_ENDPOINT host (${cleanHost}) is not a valid public DNS hostname`
    );
  }

  const customHosts = resolveExplicitCustomAllowedHosts(extraAllowedHostsEnv);
  if (!isAllowedStorageEndpointHost(cleanHost, customHosts)) {
    throw new ValidationBlockedError(
      `FRONTIER_WAL_ENDPOINT host (${cleanHost}) is not allowed ` +
        `(permitted: <account>.r2.cloudflarestorage.com, storage.googleapis.com, ` +
        `s3.amazonaws.com, s3[.<dualstack>].<region>.amazonaws.com, or exact public hosts in FRONTIER_WAL_ALLOWED_ENDPOINT_HOSTS)`
    );
  }

  return `https://${cleanHost}`;
}

export interface ResolvedDnsAddress {
  readonly address: string;
  readonly family: 4 | 6;
}

export type DnsLookupAllFn = (hostname: string) => Promise<readonly ResolvedDnsAddress[]>;

export interface PinnedEndpointResolution {
  readonly endpoint: string;
  readonly hostname: string;
  readonly addresses: readonly ResolvedDnsAddress[];
}

const defaultDnsLookupAll: DnsLookupAllFn = async (hostname: string) => {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results.map((r) => ({
    address: r.address,
    family: r.family === 6 ? 6 : 4,
  }));
};

/**
 * Resolves ALL A and AAAA DNS records for an already-validated WAL endpoint and rejects
 * the endpoint fail-closed if resolution fails, returns zero records, or contains ANY
 * disallowed IPv4/IPv6 address (AUDIT2-H3).
 */
export async function resolveAndValidateEndpointDns(
  validatedEndpoint: string,
  dnsLookupAll: DnsLookupAllFn = defaultDnsLookupAll
): Promise<PinnedEndpointResolution> {
  const parsed = new URL(validatedEndpoint);
  const hostname = parsed.hostname.toLowerCase();

  let records: readonly ResolvedDnsAddress[];
  try {
    records = await dnsLookupAll(hostname);
  } catch (err) {
    throw new ValidationBlockedError(
      `DNS resolution failed for WAL endpoint (${hostname}): ${sanitizeError(err)}`
    );
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new ValidationBlockedError(
      `DNS resolution returned zero A/AAAA records for WAL endpoint (${hostname})`
    );
  }

  const validated: ResolvedDnsAddress[] = [];
  for (const rec of records) {
    if (!rec || typeof rec.address !== 'string' || isDisallowedIpAddress(rec.address)) {
      throw new ValidationBlockedError(
        `WAL endpoint (${hostname}) resolved to a disallowed IP address (${String(rec?.address ?? 'invalid')}); blocking to prevent SSRF`
      );
    }
    const family: 4 | 6 = isIP(rec.address) === 6 ? 6 : 4;
    validated.push({ address: rec.address, family });
  }

  return {
    endpoint: validatedEndpoint,
    hostname,
    addresses: validated,
  };
}

/**
 * Creates an `https.Agent` whose `lookup` function serves ONLY the pre-validated pinned IPs
 * (zero second DNS lookup at connect time -> mitigates DNS rebinding) while preserving Node.js
 * TLS SNI (`servername`) and X.509 certificate hostname verification against `expectedHostname` (AUDIT2-H3).
 */
export function createPinnedHttpsAgent(resolution: PinnedEndpointResolution): https.Agent {
  const expectedHost = resolution.hostname.toLowerCase();
  const pinnedAddresses = [...resolution.addresses];
  if (pinnedAddresses.length === 0) {
    throw new ValidationBlockedError('Cannot create pinned HTTPS agent with zero validated IPs');
  }

  type LookupCallback = (
    err: NodeJS.ErrnoException | null,
    address: string | Array<{ address: string; family: number }>,
    family?: number
  ) => void;

  const pinnedLookup = (
    hostname: string,
    options: { all?: boolean; family?: number },
    callback: LookupCallback
  ) => {
    const reqHost = hostname.trim().toLowerCase().replace(/\.+$/, '');
    if (reqHost !== expectedHost) {
      const err = new ValidationBlockedError(
        `Pinned HTTPS agent refused connection to unauthorized host (${reqHost} !== ${expectedHost})`
      ) as NodeJS.ErrnoException;
      callback(err, '');
      return;
    }

    const requestedFamily =
      options && (options.family === 4 || options.family === 6) ? options.family : null;
    const usable =
      requestedFamily !== null
        ? pinnedAddresses.filter((a) => a.family === requestedFamily)
        : pinnedAddresses;
    if (usable.length === 0) {
      const err = new ValidationBlockedError(
        `Pinned HTTPS agent has no validated IPv${String(requestedFamily)} address for ${expectedHost}`
      ) as NodeJS.ErrnoException;
      err.code = 'ENOTFOUND';
      callback(err, '');
      return;
    }

    if (options && options.all) {
      callback(
        null,
        usable.map((a) => ({ address: a.address, family: a.family }))
      );
      return;
    }
    const first = usable[0]!;
    callback(null, first.address, first.family);
  };

  return new https.Agent({
    keepAlive: false,
    maxFreeSockets: 0,
    maxSockets: 16,
    rejectUnauthorized: true,
    servername: expectedHost,
    lookup: pinnedLookup as unknown as https.AgentOptions['lookup'],
  });
}

function createBlockedPlainHttpAgent(): http.Agent {
  return new http.Agent({
    keepAlive: false,
    maxFreeSockets: 0,
    lookup: (_hostname, _options, callback) => {
      const err = new ValidationBlockedError(
        'Plaintext HTTP transport is strictly prohibited for WAL storage'
      ) as NodeJS.ErrnoException;
      callback(err, '', 4);
    },
  });
}

export type S3HandleDelegate = (
  request: HttpRequest,
  handlerOptions?: HttpHandlerOptions
) => Promise<{ response: HttpResponse }>;

/**
 * Hardened Smithy `NodeHttpHandler` subclass for the staging validator (AUDIT2-H3):
 *   1. Uses `createPinnedHttpsAgent` (IP-pinned lookup, TLS SNI/cert verification, no keepAlive)
 *      and blocks plaintext HTTP.
 *   2. Rejects any outbound request whose protocol, hostname, port, credentials, or `Host`
 *      header deviates from the pinned endpoint.
 *   3. Rejects ALL HTTP 3xx redirect responses (`300..399`) fail-closed so redirects cannot bypass
 *      endpoint validation or reach unauthorized hosts.
 *   4. Does NOT modify shared production `WalStorageClient.ts` — injected via `clientOverride`.
 */
export class PinnedNoRedirectS3HttpHandler extends NodeHttpHandler {
  private readonly expectedHostname: string;
  private readonly delegateHandle?: S3HandleDelegate;

  constructor(
    resolution: PinnedEndpointResolution,
    options?: {
      connectionTimeoutMs?: number;
      socketTimeoutMs?: number;
      delegateHandle?: S3HandleDelegate;
    }
  ) {
    super({
      httpsAgent: createPinnedHttpsAgent(resolution),
      httpAgent: createBlockedPlainHttpAgent(),
      connectionTimeout: options?.connectionTimeoutMs ?? 10_000,
      socketTimeout: options?.socketTimeoutMs ?? 15_000,
    });
    this.expectedHostname = resolution.hostname.toLowerCase();
    this.delegateHandle = options?.delegateHandle;
  }

  override async handle(
    request: HttpRequest,
    handlerOptions?: HttpHandlerOptions
  ): Promise<{ response: HttpResponse }> {
    const reqProto = (request.protocol ?? '').toLowerCase();
    if (reqProto !== 'https:') {
      throw new ValidationBlockedError(
        `Hardened S3 handler refused non-HTTPS request protocol (${reqProto || 'empty'})`
      );
    }

    if (request.username || request.password) {
      throw new ValidationBlockedError(
        'Hardened S3 handler refused request with embedded URL credentials'
      );
    }

    const reqHost = (request.hostname ?? '').trim().toLowerCase().replace(/\.$/, '');
    if (reqHost !== this.expectedHostname) {
      throw new ValidationBlockedError(
        `Hardened S3 handler refused request to unauthorized host (${reqHost} !== ${this.expectedHostname})`
      );
    }

    if (request.port !== undefined && request.port !== 443) {
      throw new ValidationBlockedError(
        `Hardened S3 handler refused request to non-443 port (${String(request.port)})`
      );
    }

    // Enforce Host header consistency (case-insensitive) to block HTTP/1.1 Host-header routing bypass
    const headers = request.headers ?? {};
    const hostEntries = Object.entries(headers).filter(([k]) => k.toLowerCase() === 'host');
    if (hostEntries.length > 1) {
      throw new ValidationBlockedError(
        'Hardened S3 handler refused request with duplicate Host headers'
      );
    }
    if (hostEntries.length === 1) {
      const rawHeaderHost = String(hostEntries[0]![1] ?? '').trim().toLowerCase();
      const allowedHostHeader =
        rawHeaderHost === this.expectedHostname || rawHeaderHost === `${this.expectedHostname}:443`;
      if (!allowedHostHeader) {
        throw new ValidationBlockedError(
          `Hardened S3 handler refused mismatched Host header (${rawHeaderHost} !== ${this.expectedHostname})`
        );
      }
    }

    const result = this.delegateHandle
      ? await this.delegateHandle(request, handlerOptions)
      : await super.handle(request, handlerOptions);

    const statusCode = result.response.statusCode;
    if (statusCode >= 300 && statusCode < 400) {
      const locationHeader =
        result.response.headers?.location ?? result.response.headers?.Location ?? '';
      const safeLocation = sanitizeDiagnosticText(String(locationHeader), [], 120);
      throw new ValidationBlockedError(
        `Hardened S3 handler blocked HTTP redirect (${statusCode}) to prevent endpoint validation bypass` +
          `${safeLocation ? ` (location=${safeLocation})` : ''}`
      );
    }

    return result;
  }
}

// ============================================================================
// Fail-Closed Production Barrier & Strict Service-Account-Only Credentials (AUDIT2-H4)
// ============================================================================

const SAFE_PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,62}$/;
const SAFE_BUCKET_NAME_RE = /^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$/;
const SAFE_DB_ID_RE = /^(\(default\)|[a-z][a-z0-9-]{3,62})$/;
const ALLOWED_GOOGLE_TOKEN_URIS: ReadonlySet<string> = new Set([
  'https://oauth2.googleapis.com/token',
  'https://accounts.google.com/o/oauth2/token',
]);
const VALID_SERVICE_ACCOUNT_EMAIL_RE =
  /^[a-z0-9][a-z0-9._-]{0,63}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:iam\.)?gserviceaccount\.com$/i;

export type FirebaseAuthSource = 'CREDENTIALS_FILE' | 'SERVICE_ACCOUNT_JSON' | 'EXPLICIT_ADC';

export interface ValidatedFirestoreConfig {
  readonly expectedProjectId: string;
  readonly databaseId?: string;
  readonly authMode: 'CREDENTIALS_FILE' | 'SERVICE_ACCOUNT_JSON';
  readonly parsedServiceAccount: ServiceAccount & {
    project_id: string;
    client_email: string;
    private_key: string;
  };
  readonly verifiedPrincipalEmail: string;
  readonly credentialsFilePath?: string;
  readonly knownSecrets: string[];
}

export interface ValidatedRealInfraConfig extends ValidatedFirestoreConfig {
  readonly walEndpoint: string;
  readonly walRegion: string;
  readonly walBucket: string;
  readonly walAccessKeyId: string;
  readonly walSecretAccessKey: string;
  readonly walForcePathStyle: boolean;
  readonly worldId: string;
  readonly probeInstanceId: string;
  readonly childTimeoutMs: number;
  readonly firestoreWaitTimeoutMs: number;
  readonly expectedCgroupLimitMiB: number;
}

function resolveEnvOrSecretFile(
  env: NodeJS.ProcessEnv,
  valueKey: string,
  fileKey: string,
  maxBytes: number,
  fsOps: SecretFileFsOps = DEFAULT_SECRET_FILE_FS_OPS
): string {
  const inlineVal = env[valueKey]?.trim();
  const filePath = env[fileKey]?.trim();
  if (inlineVal && filePath) {
    throw new ValidationBlockedError(
      `Conflicting secret configuration: both ${valueKey} and ${fileKey} are set; provide only one`
    );
  }
  if (filePath) {
    const content = readBoundedSecretFile(filePath, maxBytes, fileKey, fsOps).trim();
    if (!content) {
      throw new ValidationBlockedError(`${fileKey} file does not contain a non-empty value`);
    }
    return content;
  }
  if (inlineVal) {
    if (Buffer.byteLength(inlineVal, 'utf8') > maxBytes) {
      throw new ValidationBlockedError(
        `${valueKey} exceeds maximum allowed byte size (${maxBytes} bytes)`
      );
    }
    return inlineVal;
  }
  throw new ValidationBlockedError(
    `Missing required environment variable: ${valueKey} (or ${fileKey})`
  );
}

export function buildValidatedWorldId(prefixEnv: string | undefined): string {
  const prefix = prefixEnv?.trim() || 'frontier_validation_';
  if (!prefix.startsWith('frontier_validation_')) {
    throw new ValidationBlockedError(
      'Safety guard: FRONTIER_VALIDATION_WORLD_PREFIX must start with "frontier_validation_"'
    );
  }
  if (prefix.includes('/') || prefix.includes('\\') || prefix.includes('..')) {
    throw new ValidationBlockedError(
      'Safety guard: FRONTIER_VALIDATION_WORLD_PREFIX contains disallowed path characters'
    );
  }
  const worldId = `${prefix}${Date.now()}_${randomBytes(8).toString('hex')}`;
  assertSafeFrontierId('worldId', worldId);
  return worldId;
}

/**
 * Strictly parses and validates a Google `service_account` JSON payload in memory (AUDIT2-H4).
 * - Rejects `authorized_user`, `external_account`, and any non-`service_account` type.
 * - Rejects `credential_source`, `token_url`, or untrusted `token_uri` (anti-SSRF).
 * - Requires exact `project_id === expectedProjectId`, verified `client_email`, and PEM `private_key`.
 * - Enforces byte length via `Buffer.byteLength` (AUDIT2-L1).
 */
function parseAndValidateServiceAccountJson(
  rawJson: string,
  expectedProjectId: string,
  sourceLabel: string,
  knownSecrets: string[]
): ServiceAccount & { project_id: string; client_email: string; private_key: string } {
  if (Buffer.byteLength(rawJson, 'utf8') > MAX_CREDENTIALS_FILE_BYTES) {
    throw new ValidationBlockedError(
      `${sourceLabel} exceeds maximum allowed byte size (${MAX_CREDENTIALS_FILE_BYTES} bytes)`
    );
  }
  knownSecrets.push(rawJson);

  let parsed: Record<string, unknown>;
  try {
    // SEC-A4: Never propagate raw V8 SyntaxError message (can contain raw JSON fragments)
    parsed = JSON.parse(rawJson) as Record<string, unknown>;
  } catch {
    throw new ValidationBlockedError(
      `Invalid ${sourceLabel} format (JSON parse failed; content redacted)`
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ValidationBlockedError(`Invalid ${sourceLabel}: JSON root must be an object`);
  }

  // Register any sensitive fields for redaction before any further validation
  if (typeof parsed.private_key === 'string') knownSecrets.push(parsed.private_key);
  if (typeof parsed.private_key_id === 'string') knownSecrets.push(parsed.private_key_id);
  if (typeof parsed.client_email === 'string') knownSecrets.push(parsed.client_email);
  if (typeof parsed.client_secret === 'string') knownSecrets.push(parsed.client_secret);
  if (typeof parsed.refresh_token === 'string') knownSecrets.push(parsed.refresh_token);

  // AUDIT2-H4: Reject arbitrary credential_source / token_url SSRF vectors regardless of type
  if ('credential_source' in parsed && parsed.credential_source !== undefined) {
    throw new ValidationBlockedError(
      `${sourceLabel} contains disallowed 'credential_source' field (external/WIF credential URLs are prohibited)`
    );
  }
  if ('token_url' in parsed && parsed.token_url !== undefined) {
    throw new ValidationBlockedError(
      `${sourceLabel} contains disallowed 'token_url' field (arbitrary token endpoints are prohibited)`
    );
  }

  const credType = typeof parsed.type === 'string' ? parsed.type.trim() : '';
  if (credType === 'authorized_user') {
    throw new ValidationBlockedError(
      `${sourceLabel} type 'authorized_user' is prohibited for staging validation; provide a dedicated service_account JSON`
    );
  }
  if (credType === 'external_account') {
    throw new ValidationBlockedError(
      `${sourceLabel} type 'external_account' (Workload Identity Federation) is prohibited without safe credential_source/token_url validation; provide a dedicated service_account JSON`
    );
  }
  if (credType !== 'service_account') {
    throw new ValidationBlockedError(
      `${sourceLabel} must have type === 'service_account' (got '${credType || 'missing'}')`
    );
  }

  if (parsed.token_uri !== undefined) {
    if (
      typeof parsed.token_uri !== 'string' ||
      !ALLOWED_GOOGLE_TOKEN_URIS.has(parsed.token_uri.trim())
    ) {
      throw new ValidationBlockedError(
        `${sourceLabel} contains an untrusted 'token_uri' (only official Google OAuth2 token URIs are allowed)`
      );
    }
  }

  const projectId = typeof parsed.project_id === 'string' ? parsed.project_id.trim() : '';
  if (!projectId || !SAFE_PROJECT_ID_RE.test(projectId)) {
    throw new ValidationBlockedError(
      `${sourceLabel} is missing a valid 'project_id' field`
    );
  }
  if (projectId !== expectedProjectId) {
    throw new ValidationBlockedError(
      `${sourceLabel} project_id (${projectId}) does not match FRONTIER_VALIDATION_EXPECTED_PROJECT_ID (${expectedProjectId})`
    );
  }

  const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email.trim() : '';
  if (!clientEmail || !VALID_SERVICE_ACCOUNT_EMAIL_RE.test(clientEmail)) {
    throw new ValidationBlockedError(
      `${sourceLabel} is missing a verifiable Google service account 'client_email'`
    );
  }

  const privateKey = typeof parsed.private_key === 'string' ? parsed.private_key : '';
  if (
    !privateKey.includes('-----BEGIN ') ||
    !privateKey.includes('PRIVATE KEY-----') ||
    !privateKey.includes('-----END ')
  ) {
    throw new ValidationBlockedError(
      `${sourceLabel} is missing a valid PEM 'private_key'`
    );
  }

  return {
    ...(parsed as ServiceAccount),
    project_id: projectId,
    projectId,
    client_email: clientEmail,
    clientEmail,
    private_key: privateKey,
    privateKey,
  };
}

export function validateFirestoreOnlyConfig(
  env: NodeJS.ProcessEnv,
  fsOps: SecretFileFsOps = DEFAULT_SECRET_FILE_FS_OPS
): ValidatedFirestoreConfig {
  if (env.FRONTIER_ALLOW_REAL_INFRA_VALIDATION !== 'true') {
    throw new ValidationBlockedError(
      'Real infrastructure validation is blocked: set FRONTIER_ALLOW_REAL_INFRA_VALIDATION=true explicitly'
    );
  }

  const expectedProjectId = env.FRONTIER_VALIDATION_EXPECTED_PROJECT_ID?.trim();
  if (!expectedProjectId || !SAFE_PROJECT_ID_RE.test(expectedProjectId)) {
    throw new ValidationBlockedError(
      'Missing or invalid FRONTIER_VALIDATION_EXPECTED_PROJECT_ID (must be an explicit staging Firebase project ID)'
    );
  }

  const envProjectId = env.FIREBASE_PROJECT_ID?.trim();
  if (envProjectId && envProjectId !== expectedProjectId) {
    throw new ValidationBlockedError(
      `Project ID mismatch: FIREBASE_PROJECT_ID (${envProjectId}) !== FRONTIER_VALIDATION_EXPECTED_PROJECT_ID (${expectedProjectId})`
    );
  }

  const databaseId = env.FRONTIER_FIRESTORE_DATABASE_ID?.trim() || undefined;
  if (databaseId && !SAFE_DB_ID_RE.test(databaseId)) {
    throw new ValidationBlockedError('Invalid FRONTIER_FIRESTORE_DATABASE_ID format');
  }

  // Detect and reject ambiguous/conflicting Firebase credential sources fail-closed
  const rawInlineSa = env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  const saJsonFile = env.FIREBASE_SERVICE_ACCOUNT_JSON_FILE?.trim();
  if (rawInlineSa && saJsonFile) {
    throw new ValidationBlockedError(
      'Ambiguous configuration: both FIREBASE_SERVICE_ACCOUNT_JSON and FIREBASE_SERVICE_ACCOUNT_JSON_FILE are set'
    );
  }
  const hasSaJson = Boolean(rawInlineSa || saJsonFile);
  const credFile = env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  const hasCredFile = Boolean(credFile);
  const hasExplicitAdc = env.FRONTIER_ALLOW_EXPLICIT_ADC === 'true';

  const configuredSources: FirebaseAuthSource[] = [];
  if (hasCredFile) configuredSources.push('CREDENTIALS_FILE');
  if (hasSaJson) configuredSources.push('SERVICE_ACCOUNT_JSON');
  if (hasExplicitAdc) configuredSources.push('EXPLICIT_ADC');

  const requestedSourceRaw = env.FRONTIER_FIREBASE_AUTH_SOURCE?.trim();
  let selectedSource: FirebaseAuthSource;

  if (requestedSourceRaw) {
    if (
      requestedSourceRaw !== 'CREDENTIALS_FILE' &&
      requestedSourceRaw !== 'SERVICE_ACCOUNT_JSON' &&
      requestedSourceRaw !== 'EXPLICIT_ADC'
    ) {
      throw new ValidationBlockedError(
        `Invalid FRONTIER_FIREBASE_AUTH_SOURCE (${requestedSourceRaw}); expected CREDENTIALS_FILE or SERVICE_ACCOUNT_JSON`
      );
    }
    if (requestedSourceRaw === 'EXPLICIT_ADC') {
      throw new ValidationBlockedError(
        'EXPLICIT_ADC is blocked for staging validation (AUDIT2-H4): ambient/metadata ADC cannot cryptographically verify effective principal and project prior to network access. Provide a verified service_account JSON.'
      );
    }
    if (!configuredSources.includes(requestedSourceRaw)) {
      throw new ValidationBlockedError(
        `FRONTIER_FIREBASE_AUTH_SOURCE=${requestedSourceRaw} was requested, but that credential source is not configured`
      );
    }
    selectedSource = requestedSourceRaw;
  } else if (configuredSources.length === 0) {
    throw new ValidationBlockedError(
      'No explicit Firebase service_account credentials provided (set GOOGLE_APPLICATION_CREDENTIALS or FIREBASE_SERVICE_ACCOUNT_JSON(_FILE); implicit/metadata ADC is prohibited)'
    );
  } else if (configuredSources.length > 1) {
    throw new ValidationBlockedError(
      `Ambiguous Firebase authentication configuration: multiple sources are set (${configuredSources.join(', ')}). ` +
        `Unset extra sources or set FRONTIER_FIREBASE_AUTH_SOURCE explicitly`
    );
  } else {
    selectedSource = configuredSources[0]!;
  }

  // AUDIT2-H4: Block EXPLICIT_ADC fail-closed because effective identity cannot be verified safely
  if (selectedSource === 'EXPLICIT_ADC') {
    throw new ValidationBlockedError(
      'EXPLICIT_ADC is blocked for staging validation (AUDIT2-H4): ambient/metadata ADC cannot verify effective identity safely before network access. Provide a verified service_account JSON.'
    );
  }

  const knownSecrets: string[] = [];

  if (selectedSource === 'SERVICE_ACCOUNT_JSON') {
    if (saJsonFile) knownSecrets.push(saJsonFile);
    const rawJson = saJsonFile
      ? readBoundedSecretFile(
          saJsonFile,
          MAX_CREDENTIALS_FILE_BYTES,
          'FIREBASE_SERVICE_ACCOUNT_JSON_FILE',
          fsOps
        )
      : rawInlineSa!;
    const parsed = parseAndValidateServiceAccountJson(
      rawJson,
      expectedProjectId,
      saJsonFile ? 'FIREBASE_SERVICE_ACCOUNT_JSON_FILE' : 'FIREBASE_SERVICE_ACCOUNT_JSON',
      knownSecrets
    );
    return {
      expectedProjectId,
      databaseId,
      authMode: 'SERVICE_ACCOUNT_JSON',
      parsedServiceAccount: parsed,
      verifiedPrincipalEmail: parsed.client_email,
      knownSecrets,
    };
  }

  // CREDENTIALS_FILE: FD-safe single read into memory, strictly service_account only (zero SDK disk re-read)
  knownSecrets.push(credFile!);
  const fileContent = readBoundedSecretFile(
    credFile!,
    MAX_CREDENTIALS_FILE_BYTES,
    'GOOGLE_APPLICATION_CREDENTIALS',
    fsOps
  );
  const parsedFile = parseAndValidateServiceAccountJson(
    fileContent,
    expectedProjectId,
    'GOOGLE_APPLICATION_CREDENTIALS',
    knownSecrets
  );
  return {
    expectedProjectId,
    databaseId,
    authMode: 'CREDENTIALS_FILE',
    parsedServiceAccount: parsedFile,
    verifiedPrincipalEmail: parsedFile.client_email,
    credentialsFilePath: credFile!,
    knownSecrets,
  };
}

export function validateRealInfraConfig(
  env: NodeJS.ProcessEnv,
  fsOps: SecretFileFsOps = DEFAULT_SECRET_FILE_FS_OPS
): ValidatedRealInfraConfig {
  const fsConfig = validateFirestoreOnlyConfig(env, fsOps);

  const expectedBucket = env.FRONTIER_VALIDATION_EXPECTED_BUCKET?.trim();
  if (!expectedBucket || !SAFE_BUCKET_NAME_RE.test(expectedBucket)) {
    throw new ValidationBlockedError(
      'Missing or invalid FRONTIER_VALIDATION_EXPECTED_BUCKET (must specify explicit staging bucket name)'
    );
  }

  const walBucket = env.FRONTIER_WAL_BUCKET?.trim();
  if (!walBucket) {
    throw new ValidationBlockedError('Missing required environment variable: FRONTIER_WAL_BUCKET');
  }
  if (walBucket !== expectedBucket) {
    throw new ValidationBlockedError(
      `Bucket mismatch: FRONTIER_WAL_BUCKET (${walBucket}) !== FRONTIER_VALIDATION_EXPECTED_BUCKET (${expectedBucket})`
    );
  }

  if (env.FRONTIER_WAL_STAGING_BUCKET_ISOLATED !== 'true') {
    throw new ValidationBlockedError(
      'Staging storage isolation not confirmed: set FRONTIER_WAL_STAGING_BUCKET_ISOLATED=true to confirm dedicated non-production bucket for health probes and WAL tests'
    );
  }

  const walEndpoint = validateHttpsWalEndpoint(
    env.FRONTIER_WAL_ENDPOINT,
    env.FRONTIER_WAL_ALLOWED_ENDPOINT_HOSTS
  );
  const walAccessKeyId = resolveEnvOrSecretFile(
    env,
    'FRONTIER_WAL_ACCESS_KEY_ID',
    'FRONTIER_WAL_ACCESS_KEY_ID_FILE',
    MAX_WAL_SECRET_FILE_BYTES,
    fsOps
  );
  const walSecretAccessKey = resolveEnvOrSecretFile(
    env,
    'FRONTIER_WAL_SECRET_ACCESS_KEY',
    'FRONTIER_WAL_SECRET_ACCESS_KEY_FILE',
    MAX_WAL_SECRET_FILE_BYTES,
    fsOps
  );

  const extraFilePaths = [
    env.FRONTIER_WAL_ACCESS_KEY_ID_FILE?.trim(),
    env.FRONTIER_WAL_SECRET_ACCESS_KEY_FILE?.trim(),
  ].filter((p): p is string => Boolean(p));

  const worldId = buildValidatedWorldId(env.FRONTIER_VALIDATION_WORLD_PREFIX);
  const probeInstanceId = `frontier_validation_probe_${randomBytes(8).toString('hex')}`;

  const childTimeoutMs = parseStrictPositiveIntEnv(
    env.FRONTIER_CHILD_TIMEOUT_MS,
    25_000,
    5_000,
    60_000,
    'FRONTIER_CHILD_TIMEOUT_MS'
  );
  const firestoreWaitTimeoutMs = parseStrictPositiveIntEnv(
    env.FRONTIER_FIRESTORE_READ_WAIT_TIMEOUT_MS,
    15_000,
    3_000,
    30_000,
    'FRONTIER_FIRESTORE_READ_WAIT_TIMEOUT_MS'
  );
  const expectedCgroupLimitMiB = parseStrictPositiveIntEnv(
    env.FRONTIER_EXPECT_CGROUP_LIMIT_MIB,
    512,
    64,
    65_536,
    'FRONTIER_EXPECT_CGROUP_LIMIT_MIB'
  );

  // Virtual-hosted-style URLs rewrite the hostname to `<bucket>.<endpoint>`, breaking DNS pinning!
  if (env.FRONTIER_WAL_FORCE_PATH_STYLE?.trim().toLowerCase() === 'false') {
    throw new ValidationBlockedError(
      'FRONTIER_WAL_FORCE_PATH_STYLE=false is prohibited for staging validation: virtual-hosted-style rewrites the hostname away from the DNS-pinned endpoint'
    );
  }

  return {
    ...fsConfig,
    knownSecrets: [...fsConfig.knownSecrets, walAccessKeyId, walSecretAccessKey, ...extraFilePaths],
    walEndpoint,
    walRegion: env.FRONTIER_WAL_REGION?.trim() || 'auto',
    walBucket,
    walAccessKeyId,
    walSecretAccessKey,
    walForcePathStyle: true,
    worldId,
    probeInstanceId,
    childTimeoutMs,
    firestoreWaitTimeoutMs,
    expectedCgroupLimitMiB,
  };
}

// ============================================================================
// Cooperative Cancellation, Raw RPC Tracking & Settlement Controller (AUDIT2-H5)
// ============================================================================

export interface SettlementResult {
  readonly allSettled: boolean;
  readonly unsettledCount: number;
  readonly pendingRawRpcCount: number;
  readonly timedOutUnsettledCount: number;
  readonly timedOutTotalCount: number;
  readonly lateSettledAfterTimeoutCount: number;
}

export interface PendingRawRpcMeta {
  readonly operation: string;
  readonly targetPath: string | null;
  readonly isWrite: boolean;
}

/**
 * Coordinates cooperative cancellation, immediate lease registration, raw non-cancellable
 * RPC tracking (including target resource paths across timeouts), cleanup-phase gating, and
 * bounded settlement before destructive cleanup (AUDIT2-H5).
 */
export class ValidationExecutionController {
  private interruptedSignal: NodeJS.Signals | null = null;
  private cleanupPhaseActive = false;
  private readonly inFlightOps = new Set<Promise<unknown>>();
  private readonly pendingRawRpcs = new Set<Promise<unknown>>();
  private readonly pendingRawRpcMeta = new Map<Promise<unknown>, PendingRawRpcMeta>();
  private readonly timedOutRawRpcs = new Set<Promise<unknown>>();
  private timedOutTotalCount = 0;
  private lateSettledAfterTimeoutCount = 0;
  private readonly registeredLeases: ActiveLeaseHandle[] = [];

  getSignal(): NodeJS.Signals | null {
    return this.interruptedSignal;
  }

  isInterrupted(): boolean {
    return this.interruptedSignal !== null;
  }

  enterCleanupPhase(): void {
    this.cleanupPhaseActive = true;
  }

  exitCleanupPhase(): void {
    this.cleanupPhaseActive = false;
  }

  isInCleanupPhase(): boolean {
    return this.cleanupPhaseActive;
  }

  markInterrupted(signal: NodeJS.Signals): boolean {
    if (this.interruptedSignal !== null) {
      return false;
    }
    this.interruptedSignal = signal;
    return true;
  }

  assertNotInterrupted(phase: string): void {
    if (this.interruptedSignal !== null) {
      throw new ValidationInterruptedError(this.interruptedSignal, phase);
    }
  }

  getActiveLeases(): readonly ActiveLeaseHandle[] {
    return this.registeredLeases;
  }

  registerLease(lease: ActiveLeaseHandle): ActiveLeaseHandle {
    if (!this.registeredLeases.includes(lease)) {
      this.registeredLeases.push(lease);
    }
    return lease;
  }

  trackInFlight<T>(op: Promise<T>): Promise<T> {
    this.inFlightOps.add(op);
    const untrack = () => {
      this.inFlightOps.delete(op);
    };
    op.then(untrack, untrack);
    return op;
  }

  /**
   * Registers an underlying non-cancellable RPC promise (e.g. Firestore gRPC call inside
   * `BoundedFirestoreAdapter`) together with its target resource path. Even if a `Promise.race`
   * client deadline rejects earlier, this raw promise remains accounted for in `pendingRawRpcs`
   * and `pendingRawRpcMeta` until it ACTUALLY settles!
   */
  trackRawRpc<T>(
    rawPromise: Promise<T>,
    meta?: { operation?: string; targetPath?: string | null; isWrite?: boolean }
  ): Promise<T> {
    this.pendingRawRpcs.add(rawPromise);
    this.pendingRawRpcMeta.set(rawPromise, {
      operation: meta?.operation ?? 'rpc',
      targetPath: meta?.targetPath ?? null,
      isWrite: meta?.isWrite ?? true,
    });
    const onRawSettled = () => {
      this.pendingRawRpcs.delete(rawPromise);
      this.pendingRawRpcMeta.delete(rawPromise);
      if (this.timedOutRawRpcs.delete(rawPromise)) {
        this.lateSettledAfterTimeoutCount += 1;
      }
    };
    rawPromise.then(onRawSettled, onRawSettled);
    return rawPromise;
  }

  markRawRpcTimedOut(rawPromise: Promise<unknown>): void {
    this.timedOutTotalCount += 1;
    if (this.pendingRawRpcs.has(rawPromise)) {
      this.timedOutRawRpcs.add(rawPromise);
    }
  }

  getPendingRawRpcDetails(): readonly PendingRawRpcMeta[] {
    return [...this.pendingRawRpcMeta.values()];
  }

  /**
   * Returns `true` if a Firestore document path (or world header) is currently targeted by
   * any pending unsettled RPC so cleanup refuses to delete in-use resources prematurely.
   */
  isFirestorePathInUseByPendingRpc(docPath: string, worldId: string): boolean {
    if (this.pendingRawRpcs.size === 0) {
      return false;
    }
    const worldRoot = FrontierPaths.worldHeader(worldId);
    for (const meta of this.pendingRawRpcMeta.values()) {
      // Unscoped transaction (`*`) or unknown target (`null`) fails closed for the world
      if (meta.targetPath === null || meta.targetPath === '*') {
        return true;
      }
      if (meta.targetPath === docPath) {
        return true;
      }
      // Protect collection queries targeting the doc's parent collection
      if (docPath.startsWith(`${meta.targetPath}/`)) {
        return true;
      }
      // Never delete the world header while ANY RPC on that world is still pending
      if (
        docPath === worldRoot &&
        (meta.targetPath === worldRoot || meta.targetPath.startsWith(`${worldRoot}/`))
      ) {
        return true;
      }
    }
    return false;
  }

  getUnsettledCount(): number {
    // Count distinct promises across both sets (a raw RPC may also be tracked directly)
    const combined = new Set<Promise<unknown>>([...this.inFlightOps, ...this.pendingRawRpcs]);
    return combined.size;
  }

  getPendingRawRpcCount(): number {
    return this.pendingRawRpcs.size;
  }

  getTimedOutUnsettledCount(): number {
    return this.timedOutRawRpcs.size;
  }

  getTimedOutTotalCount(): number {
    return this.timedOutTotalCount;
  }

  getLateSettledAfterTimeoutCount(): number {
    return this.lateSettledAfterTimeoutCount;
  }

  /**
   * Acquires a lease while tracking the in-flight RPC and registering the returned
   * lease handle IMMEDIATELY in the same microtask before yielding to callers.
   */
  async acquireAndRegisterLease(
    acquireFn: () => Promise<ActiveLeaseHandle>,
    phase: string
  ): Promise<ActiveLeaseHandle> {
    this.assertNotInterrupted(phase);
    const op = acquireFn().then((lease) => {
      this.registerLease(lease);
      return lease;
    });
    const lease = await this.trackInFlight(op);
    this.assertNotInterrupted(`${phase}:post-acquire`);
    return lease;
  }

  async waitForInFlightSettlement(maxWaitMs: number = 3_000): Promise<SettlementResult> {
    const combined = [...new Set<Promise<unknown>>([...this.inFlightOps, ...this.pendingRawRpcs])];
    if (combined.length > 0 && maxWaitMs > 0) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          Promise.allSettled(combined),
          new Promise<void>((resolveTimer) => {
            timer = setTimeout(resolveTimer, maxWaitMs);
          }),
        ]);
      } finally {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
      }
    }
    const unsettledCount = this.getUnsettledCount();
    return {
      allSettled: unsettledCount === 0,
      unsettledCount,
      pendingRawRpcCount: this.pendingRawRpcs.size,
      timedOutUnsettledCount: this.timedOutRawRpcs.size,
      timedOutTotalCount: this.timedOutTotalCount,
      lateSettledAfterTimeoutCount: this.lateSettledAfterTimeoutCount,
    };
  }
}

// ============================================================================
// Client-Side Wait Deadline Wrapper with Raw RPC Accounting (SEC-M6, AUDIT2-H5)
// ============================================================================

/**
 * Wraps an IFirestoreDatabase with explicit client-side wait deadlines on
 * getDoc / queryCollection / setDoc / updateDoc / deleteDoc / runSingleAttemptTransaction.
 *
 * AUDIT2-H5:
 *   1. Blocks any new workload Firestore operation immediately once `SIGINT`/`SIGTERM`
 *      has interrupted the controller (while permitting authorized cleanup-phase calls).
 *   2. Registers EVERY underlying SDK promise (with target resource path) in
 *      `controller.trackRawRpc(...)` synchronously before awaiting, and marks timed-out RPCs
 *      via `controller.markRawRpcTimedOut(...)` so an expired `Promise.race` NEVER falsely
 *      marks an in-flight remote RPC as settled or lets cleanup delete in-use resources.
 */
export class BoundedFirestoreAdapter implements IFirestoreDatabase {
  private readonly inner: IFirestoreDatabase;
  private readonly waitTimeoutMs: number;
  private readonly controller?: ValidationExecutionController;

  constructor(
    inner: IFirestoreDatabase,
    waitTimeoutMs: number,
    controller?: ValidationExecutionController
  ) {
    this.inner = inner;
    this.waitTimeoutMs = waitTimeoutMs;
    this.controller = controller;
  }

  private assertWorkloadPermitted(operation: string): void {
    if (this.controller && this.controller.isInterrupted() && !this.controller.isInCleanupPhase()) {
      throw new ValidationInterruptedError(this.controller.getSignal()!, operation);
    }
  }

  private withWaitDeadline<T>(
    operation: string,
    rawPromise: Promise<T>,
    meta: PendingRawRpcMeta
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let timedOut = false;

    // Register synchronously before yielding so concurrent callers/cleanup see it immediately
    this.controller?.trackRawRpc(rawPromise, meta);
    rawPromise.catch(() => {
      // Absorb late rejection after client wait deadline fired to avoid UnhandledPromiseRejection
    });

    return new Promise<T>((resolvePromise, rejectPromise) => {
      timer = setTimeout(() => {
        timedOut = true;
        this.controller?.markRawRpcTimedOut(rawPromise);
        rejectPromise(new ClientWaitDeadlineError(operation, this.waitTimeoutMs));
      }, this.waitTimeoutMs);

      const clearTimer = () => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
      };

      rawPromise.then(
        (val) => {
          clearTimer();
          if (!timedOut) resolvePromise(val);
        },
        (err) => {
          clearTimer();
          if (!timedOut) rejectPromise(err);
        }
      );
    });
  }

  async getDoc<T = Record<string, unknown>>(docPath: string): Promise<IDocumentSnapshot<T>> {
    this.assertWorkloadPermitted(`getDoc(${docPath})`);
    return await this.withWaitDeadline(`getDoc(${docPath})`, this.inner.getDoc<T>(docPath), {
      operation: 'getDoc',
      targetPath: docPath,
      isWrite: false,
    });
  }

  async queryCollection<T = Record<string, unknown>>(
    collectionPath: string,
    filters: IQueryFilter[],
    orderBy?: IQueryOrder[],
    limit?: number
  ): Promise<IDocumentSnapshot<T>[]> {
    this.assertWorkloadPermitted(`queryCollection(${collectionPath})`);
    return await this.withWaitDeadline(
      `queryCollection(${collectionPath})`,
      this.inner.queryCollection<T>(collectionPath, filters, orderBy, limit),
      {
        operation: 'queryCollection',
        targetPath: collectionPath,
        isWrite: false,
      }
    );
  }

  async setDoc<T extends Record<string, unknown>>(
    docPath: string,
    data: T,
    options?: { merge?: boolean }
  ): Promise<void> {
    this.assertWorkloadPermitted(`setDoc(${docPath})`);
    return await this.withWaitDeadline(`setDoc(${docPath})`, this.inner.setDoc(docPath, data, options), {
      operation: 'setDoc',
      targetPath: docPath,
      isWrite: true,
    });
  }

  async updateDoc(docPath: string, data: Record<string, unknown>): Promise<void> {
    this.assertWorkloadPermitted(`updateDoc(${docPath})`);
    return await this.withWaitDeadline(`updateDoc(${docPath})`, this.inner.updateDoc(docPath, data), {
      operation: 'updateDoc',
      targetPath: docPath,
      isWrite: true,
    });
  }

  async deleteDoc(docPath: string): Promise<void> {
    this.assertWorkloadPermitted(`deleteDoc(${docPath})`);
    return await this.withWaitDeadline(`deleteDoc(${docPath})`, this.inner.deleteDoc(docPath), {
      operation: 'deleteDoc',
      targetPath: docPath,
      isWrite: true,
    });
  }

  async runSingleAttemptTransaction<TResult>(
    updateFunction: (tx: ITransaction) => Promise<TResult>,
    options?: { timeoutMs?: number }
  ): Promise<TResult> {
    this.assertWorkloadPermitted('runSingleAttemptTransaction');
    const rawTx = this.inner.runSingleAttemptTransaction(updateFunction, {
      timeoutMs: options?.timeoutMs ?? this.waitTimeoutMs,
    });
    return await this.withWaitDeadline('runSingleAttemptTransaction', rawTx, {
      operation: 'runSingleAttemptTransaction',
      targetPath: '*',
      isWrite: true,
    });
  }
}

// ============================================================================
// Strict Prefix & Path Revalidation Guards for Destructive Cleanup (SEC-A2, SEC-A3, AUDIT2-L1)
// ============================================================================

export function getAllowedValidationR2Prefixes(worldId: string): readonly string[] {
  if (!worldId.startsWith('frontier_validation_')) {
    throw new Error(`Refusing R2 prefix list: worldId "${worldId}" is not a frontier_validation_ world`);
  }
  assertSafeFrontierId('worldId', worldId);
  return [
    WalKeyBuilder.pendingPrefix(worldId),
    WalKeyBuilder.partsPrefix(worldId),
    `quarantine/${worldId}/`,
    `late_fenced/${worldId}/`,
  ];
}

export function getAllowedValidationHealthPrefix(probeInstanceId: string): string {
  if (!probeInstanceId.startsWith('frontier_validation_probe_')) {
    throw new Error(
      `Refusing _health/ prefix list: probeInstanceId "${probeInstanceId}" is not a dedicated validation probe ID`
    );
  }
  assertSafeFrontierId('probeInstanceId', probeInstanceId);
  return `_health/probe_${probeInstanceId}_`;
}

export function assertKeyWithinValidationPrefix(
  worldId: string,
  expectedPrefix: string,
  candidateKey: string
): void {
  if (!worldId.startsWith('frontier_validation_')) {
    throw new Error(`Refusing R2 delete: worldId "${worldId}" does not start with frontier_validation_`);
  }
  assertSafeFrontierId('worldId', worldId);

  const allowedPrefixes = getAllowedValidationR2Prefixes(worldId);
  if (!allowedPrefixes.includes(expectedPrefix)) {
    throw new Error(`Refusing R2 delete: unexpected prefix "${expectedPrefix}" for world "${worldId}"`);
  }
  if (
    typeof candidateKey !== 'string' ||
    candidateKey.length === 0 ||
    candidateKey.includes('..') ||
    candidateKey.includes('\\') ||
    candidateKey.includes('\0')
  ) {
    throw new Error(`Refusing R2 delete: unsafe object key "${String(candidateKey)}"`);
  }
  if (!candidateKey.startsWith(expectedPrefix)) {
    throw new Error(
      `Refusing R2 delete: object key "${candidateKey}" escapes expected validation prefix "${expectedPrefix}"`
    );
  }
  const suffix = candidateKey.slice(expectedPrefix.length);
  if (suffix.length === 0 || suffix.startsWith('/') || suffix.includes('//')) {
    throw new Error(`Refusing R2 delete: ambiguous relative key suffix in "${candidateKey}"`);
  }
}

export function assertHealthProbeKeyWithinRun(
  probeInstanceId: string,
  candidateKey: string
): void {
  const expectedPrefix = getAllowedValidationHealthPrefix(probeInstanceId);
  if (
    typeof candidateKey !== 'string' ||
    candidateKey.length === 0 ||
    candidateKey.includes('..') ||
    candidateKey.includes('\\') ||
    candidateKey.includes('\0') ||
    candidateKey.includes('//')
  ) {
    throw new Error(`Refusing _health/ delete: unsafe object key "${String(candidateKey)}"`);
  }
  if (!candidateKey.startsWith(expectedPrefix) || !candidateKey.endsWith('.json')) {
    throw new Error(
      `Refusing _health/ delete: key "${candidateKey}" does not belong to run prefix "${expectedPrefix}"`
    );
  }
  const suffix = candidateKey.slice(expectedPrefix.length);
  if (suffix.includes('/') || suffix.length <= '.json'.length) {
    throw new Error(`Refusing _health/ delete: unexpected nested/empty suffix in "${candidateKey}"`);
  }
}

export function assertFirestoreDocWithinValidationWorld(worldId: string, docPath: string): void {
  if (!worldId.startsWith('frontier_validation_')) {
    throw new Error(
      `Refusing Firestore delete: worldId "${worldId}" does not start with frontier_validation_`
    );
  }
  assertSafeFrontierId('worldId', worldId);

  if (
    typeof docPath !== 'string' ||
    docPath.length === 0 ||
    docPath.includes('..') ||
    docPath.includes('\\') ||
    docPath.includes('//') ||
    docPath.includes('\0')
  ) {
    throw new Error(`Refusing Firestore delete: unsafe document path "${String(docPath)}"`);
  }

  const worldRoot = FrontierPaths.worldHeader(worldId);
  const isHeader = docPath === worldRoot;
  const isSubdoc = docPath.startsWith(`${worldRoot}/`);
  if (!isHeader && !isSubdoc) {
    throw new Error(
      `Refusing Firestore delete: path "${docPath}" is outside "${worldRoot}"`
    );
  }

  const segments = docPath.split('/');
  if (segments.length % 2 !== 0 || segments[0] !== 'frontier_worlds' || segments[1] !== worldId) {
    throw new Error(
      `Refusing Firestore delete: path "${docPath}" is not a valid document path under frontier_worlds/${worldId}`
    );
  }
}

export interface CleanupResult {
  readonly ok: boolean;
  readonly deletedR2Keys: string[];
  readonly deletedFirestorePaths: string[];
  readonly skippedInUseItems?: string[];
  readonly failedItems: string[];
  readonly errors: string[];
}

const VALIDATION_WORLD_SUBCOLLECTIONS = [
  'chunks',
  'applied_ops',
  'wal_ops',
  'system',
  'sectors',
  'players',
  'promotion_tombstones',
] as const;

const FIRESTORE_CLEANUP_PAGE_SIZE = 250;
const FIRESTORE_CLEANUP_MAX_PAGES = 40; // Safety ceiling: up to 10,000 docs per subcollection
const FIRESTORE_CLEANUP_MAX_PAGE_SIZE = 1_000;

export async function cleanupValidationResources(params: {
  worldId: string;
  db: IFirestoreDatabase;
  wal: IWalStorageClient;
  leaseManager: Pick<LeaseManager, 'releaseWorldLease'>;
  activeLeases: readonly ActiveLeaseHandle[];
  controller?: ValidationExecutionController;
  probeInstanceId?: string;
  knownSecrets?: readonly (string | undefined)[];
  pageSize?: number;
  maxPages?: number;
}): Promise<CleanupResult> {
  const {
    worldId,
    db,
    wal,
    leaseManager,
    activeLeases,
    controller,
    probeInstanceId,
    knownSecrets = [],
    pageSize = FIRESTORE_CLEANUP_PAGE_SIZE,
    maxPages = FIRESTORE_CLEANUP_MAX_PAGES,
  } = params;
  const deletedR2Keys: string[] = [];
  const deletedFirestorePaths: string[] = [];
  const skippedInUseItems: string[] = [];
  const failedItems: string[] = [];
  const errors: string[] = [];

  // AUDIT2-L1: Strictly validate pagination parameters fail-closed
  if (!Number.isSafeInteger(pageSize) || pageSize <= 0 || pageSize > FIRESTORE_CLEANUP_MAX_PAGE_SIZE) {
    return {
      ok: false,
      deletedR2Keys,
      deletedFirestorePaths,
      skippedInUseItems,
      failedItems,
      errors: [
        `Refused cleanup: invalid pageSize (${String(pageSize)}; expected integer in [1, ${FIRESTORE_CLEANUP_MAX_PAGE_SIZE}])`,
      ],
    };
  }
  if (!Number.isSafeInteger(maxPages) || maxPages <= 0 || maxPages > 200) {
    return {
      ok: false,
      deletedR2Keys,
      deletedFirestorePaths,
      skippedInUseItems,
      failedItems,
      errors: [`Refused cleanup: invalid maxPages (${String(maxPages)}; expected integer in [1, 200])`],
    };
  }

  if (!worldId.startsWith('frontier_validation_')) {
    return {
      ok: false,
      deletedR2Keys,
      deletedFirestorePaths,
      skippedInUseItems,
      failedItems,
      errors: [`Refused cleanup: invalid worldId "${worldId}"`],
    };
  }
  try {
    assertSafeFrontierId('worldId', worldId);
  } catch (err) {
    return {
      ok: false,
      deletedR2Keys,
      deletedFirestorePaths,
      skippedInUseItems,
      failedItems,
      errors: [sanitizeError(err, knownSecrets)],
    };
  }

  const wasInCleanupPhase = controller?.isInCleanupPhase() ?? false;
  if (controller && !wasInCleanupPhase) {
    controller.enterCleanupPhase();
  }
  try {
  // 1. Release any still-active leases gracefully (NEVER swallow lease release errors — AUDIT2-H5)
  for (const lease of activeLeases) {
    if (!lease.isLost()) {
      try {
        await leaseManager.releaseWorldLease(lease);
      } catch (err) {
        if (!(err instanceof LeaseLostError)) {
          failedItems.push(`lease:${lease.roomId}`);
          errors.push(`Lease release failed (${lease.roomId}): ${sanitizeError(err, knownSecrets)}`);
        }
      }
    }
  }

  // 2. Clean all 4 R2 prefixes scoped strictly to THIS worldId (revalidating every key before delete)
  const prefixes = getAllowedValidationR2Prefixes(worldId);
  for (const prefix of prefixes) {
    let objs;
    try {
      objs = await wal.listPrefix(prefix);
    } catch (err) {
      failedItems.push(`r2_prefix:${prefix}`);
      errors.push(`R2 listPrefix(${prefix}) failed: ${sanitizeError(err, knownSecrets)}`);
      continue;
    }

    for (const obj of objs) {
      try {
        assertKeyWithinValidationPrefix(worldId, prefix, obj.key);
        await wal.deleteObject(obj.key);
        deletedR2Keys.push(obj.key);
      } catch (err) {
        failedItems.push(`r2:${obj.key}`);
        errors.push(`R2 deleteObject(${obj.key}) failed: ${sanitizeError(err, knownSecrets)}`);
      }
    }
  }

  // 2b. Clean any leftover `_health/probe_<probeInstanceId>_*.json` objects from THIS run only
  if (probeInstanceId) {
    try {
      const healthPrefix = getAllowedValidationHealthPrefix(probeInstanceId);
      const healthObjs = await wal.listPrefix(healthPrefix);
      for (const obj of healthObjs) {
        try {
          assertHealthProbeKeyWithinRun(probeInstanceId, obj.key);
          await wal.deleteObject(obj.key);
          deletedR2Keys.push(obj.key);
        } catch (err) {
          failedItems.push(`r2_health:${obj.key}`);
          errors.push(`R2 health deleteObject(${obj.key}) failed: ${sanitizeError(err, knownSecrets)}`);
        }
      }
    } catch (err) {
      failedItems.push(`r2_health_prefix:${probeInstanceId}`);
      errors.push(`R2 health listPrefix failed: ${sanitizeError(err, knownSecrets)}`);
    }
  }

  // 3. Clean subcollection documents with resilient bounded pagination (AUDIT2-L1):
  //    If every doc in a page fails deletion, expand `fetchLimit = pageSize + failedInCol.size`
  //    so subsequent pages are STILL attempted while skipping already-attempted docs and preventing infinite loops.
  const worldRoot = FrontierPaths.worldHeader(worldId);
  const maxTotalDocsPerCol = pageSize * maxPages;
  for (const subcol of VALIDATION_WORLD_SUBCOLLECTIONS) {
    const colPath = `${worldRoot}/${subcol}`;
    const attemptedInCol = new Set<string>();
    const failedInCol = new Set<string>();

    for (let page = 0; page < maxPages; page++) {
      const fetchLimit = Math.min(pageSize + failedInCol.size, maxTotalDocsPerCol);
      let docs: IDocumentSnapshot[];
      try {
        docs = await db.queryCollection(colPath, [], [], fetchLimit);
      } catch (err) {
        failedItems.push(`fs_col:${colPath}`);
        errors.push(`Firestore queryCollection(${colPath}) failed: ${sanitizeError(err, knownSecrets)}`);
        break;
      }

      if (docs.length === 0) {
        break;
      }

      let newlyAttempted = 0;
      for (const snap of docs) {
        const docPath = snap.path || `${colPath}/${snap.id}`;
        if (attemptedInCol.has(docPath)) {
          continue;
        }
        attemptedInCol.add(docPath);
        newlyAttempted += 1;
        // AUDIT2-H5: Refuse to delete a resource still targeted by a pending unsettled RPC!
        if (controller?.isFirestorePathInUseByPendingRpc(docPath, worldId)) {
          failedInCol.add(docPath);
          skippedInUseItems.push(docPath);
          failedItems.push(`fs_in_use:${docPath}`);
          errors.push(
            `Deferred Firestore deleteDoc(${docPath}): resource is still in use by a pending unsettled RPC`
          );
          continue;
        }
        try {
          assertFirestoreDocWithinValidationWorld(worldId, docPath);
          await db.deleteDoc(docPath);
          deletedFirestorePaths.push(docPath);
        } catch (err) {
          failedInCol.add(docPath);
          failedItems.push(`fs:${docPath}`);
          errors.push(`Firestore deleteDoc(${docPath}) failed: ${sanitizeError(err, knownSecrets)}`);
        }
      }

      // Collection exhausted or no unseen documents remained
      if (docs.length < fetchLimit || newlyAttempted === 0) {
        break;
      }

      if (page === maxPages - 1) {
        failedItems.push(`fs_cap:${colPath}`);
        errors.push(
          `Firestore cleanup pagination cap reached on ${colPath} (${maxPages} pages; remaining documents not confirmed deleted)`
        );
      }
    }
  }

  // Delete world header last, ONLY if no pending unsettled RPC is still active on this world
  if (skippedInUseItems.length > 0 || controller?.isFirestorePathInUseByPendingRpc(worldRoot, worldId)) {
    skippedInUseItems.push(worldRoot);
    failedItems.push(`fs_in_use:${worldRoot}`);
    errors.push(
      `Deferred Firestore header cleanup (${worldRoot}): world still has pending unsettled RPC(s)`
    );
  } else {
    try {
      const headerSnap = await db.getDoc<FrontierWorldHeader>(worldRoot);
      if (headerSnap.exists) {
        const headerData = headerSnap.data();
        if (headerData && headerData.worldId !== worldId) {
          failedItems.push(`fs:${worldRoot}`);
          errors.push(
            `Refused header delete: document ${worldRoot} worldId field (${String(headerData.worldId)}) !== ${worldId}`
          );
        } else {
          assertFirestoreDocWithinValidationWorld(worldId, worldRoot);
          await db.deleteDoc(worldRoot);
          deletedFirestorePaths.push(worldRoot);
        }
      }
    } catch (err) {
      failedItems.push(`fs:${worldRoot}`);
      errors.push(`Firestore header cleanup (${worldRoot}) failed: ${sanitizeError(err, knownSecrets)}`);
    }
  }

  return {
    ok: errors.length === 0 && failedItems.length === 0 && skippedInUseItems.length === 0,
    deletedR2Keys,
    deletedFirestorePaths,
    skippedInUseItems,
    failedItems,
    errors,
  };
  } finally {
    if (controller && !wasInCleanupPhase) {
      controller.exitCleanupPhase();
    }
  }
}

// ============================================================================
// Child Process Allowlist & Bounded Execution (SEC-A4, SEC-M1, NEW-03)
// ============================================================================

const CHILD_BASE_ALLOWED_ENV_KEYS = [
  'PATH',
  'HOME',
  'TMPDIR',
  'TZ',
  'NODE_ENV',
  'NODE_OPTIONS',
  'FIREBASE_PROJECT_ID',
  'FRONTIER_FIRESTORE_DATABASE_ID',
  'FRONTIER_ALLOW_REAL_INFRA_VALIDATION',
  'FRONTIER_VALIDATION_EXPECTED_PROJECT_ID',
  'FRONTIER_FIREBASE_AUTH_SOURCE',
  'FRONTIER_FIRESTORE_READ_WAIT_TIMEOUT_MS',
] as const;

export function buildChildAllowedEnv(
  parentEnv: NodeJS.ProcessEnv,
  selectedAuthSource?: 'CREDENTIALS_FILE' | 'SERVICE_ACCOUNT_JSON'
): NodeJS.ProcessEnv {
  const allowed: NodeJS.ProcessEnv = {};
  for (const key of CHILD_BASE_ALLOWED_ENV_KEYS) {
    const val = parentEnv[key];
    if (val !== undefined) {
      allowed[key] = val;
    }
  }

  const forwardKey = (key: string) => {
    const val = parentEnv[key];
    if (val !== undefined) {
      allowed[key] = val;
    }
  };

  if (!selectedAuthSource || selectedAuthSource === 'CREDENTIALS_FILE') {
    forwardKey('GOOGLE_APPLICATION_CREDENTIALS');
  }
  if (!selectedAuthSource || selectedAuthSource === 'SERVICE_ACCOUNT_JSON') {
    forwardKey('FIREBASE_SERVICE_ACCOUNT_JSON');
    forwardKey('FIREBASE_SERVICE_ACCOUNT_JSON_FILE');
  }
  if (selectedAuthSource) {
    allowed.FRONTIER_FIREBASE_AUTH_SOURCE = selectedAuthSource;
  }

  return allowed;
}

export interface BoundedChildResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
}

export async function runBoundedChildProcess(params: {
  command: string;
  args: readonly string[];
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  killGraceMs?: number;
  cwd?: string;
  knownSecrets?: readonly (string | undefined)[];
  onChildSpawned?: (child: ChildProcess | null) => void;
}): Promise<BoundedChildResult> {
  const killGraceMs = params.killGraceMs ?? 1_500;
  const knownSecrets = params.knownSecrets ?? [];

  return await new Promise<BoundedChildResult>((resolvePromise, rejectPromise) => {
    const child = spawn(params.command, [...params.args], {
      cwd: params.cwd ?? process.cwd(),
      env: params.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    params.onChildSpawned?.(child);

    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    let killTimer: ReturnType<typeof setTimeout> | null = null;

    const clearTimers = () => {
      clearTimeout(timeoutTimer);
      if (killTimer !== null) {
        clearTimeout(killTimer);
        killTimer = null;
      }
      params.onChildSpawned?.(null);
    };

    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGTERM');
      } catch {
        // Process may already have exited
      }
      killTimer = setTimeout(() => {
        if (!settled) {
          try {
            child.kill('SIGKILL');
          } catch {
            // Process may already have exited
          }
        }
      }, killGraceMs);
    }, params.timeoutMs);

    child.stdout?.on('data', (chunk) => {
      if (stdout.length < 32_768) {
        stdout += chunk.toString('utf8');
      }
    });
    child.stderr?.on('data', (chunk) => {
      if (stderr.length < 32_768) {
        stderr += chunk.toString('utf8');
      }
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimers();
      rejectPromise(new Error(`Child process spawn error: ${sanitizeError(err, knownSecrets)}`));
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimers();
      resolvePromise({
        stdout: sanitizeDiagnosticText(stdout, knownSecrets, 16_384),
        stderr: sanitizeDiagnosticText(stderr, knownSecrets, 4_096),
        exitCode: code,
        timedOut,
      });
    });
  });
}

// ============================================================================
// Strict Cgroup v2 / v1 / Hybrid Memory, Swap & OOM Verification (AUDIT2-H1, AUDIT2-L1)
// ============================================================================

export interface MemoryVerificationResult {
  readonly status: 'PASS' | 'FAIL' | 'BLOCKED';
  readonly reason: string;
}

export interface TextFileReader {
  readText(path: string): string | null;
}

const DefaultTextFileReader: TextFileReader = {
  readText(path: string): string | null {
    try {
      return readFileSync(path, 'utf8').trim();
    } catch {
      return null;
    }
  },
};

export type DetectedCgroupControllerVersion = 'v2' | 'v1' | 'hybrid_ambiguous' | 'none';

export interface CgroupMemorySwapInspection {
  readonly version: DetectedCgroupControllerVersion;
  readonly dir: string | null;
  readonly ramLimitRaw: string | null;
  readonly swapLimitRaw: string | null;
  readonly oomKillCount: number | null;
  readonly oomMetricAvailable: boolean;
  readonly detail: string;
}

function normalizeCgroupSubpath(subpath: string): string | null {
  const trimmed = subpath.trim();
  if (!trimmed || trimmed === '/') return null;
  const cleaned = trimmed.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) return null;
  return cleaned;
}

export function resolveCgroupCandidateDirsFromText(procSelfCgroupRaw: string | null): {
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

function parseKeyedNonNegativeInt(rawText: string | null, key: string): number | null {
  if (!rawText) return null;
  for (const line of rawText.split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts[0] === key && parts.length >= 2 && /^\d+$/.test(parts[1]!)) {
      const val = Number(parts[1]);
      return Number.isSafeInteger(val) ? val : null;
    }
  }
  return null;
}

/**
 * Inspects Linux cgroup v2 and v1 memory/swap/OOM files strictly WITHOUT mixing v1 & v2.
 * Returns `version: 'hybrid_ambiguous'` if both v2 (`memory.max`) and v1 (`memory.limit_in_bytes`)
 * memory controllers appear active simultaneously (AUDIT2-H1, AUDIT2-L1).
 */
export function inspectCgroupMemoryAndSwap(
  fsReader: TextFileReader = DefaultTextFileReader
): CgroupMemorySwapInspection {
  const procSelfCgroup = fsReader.readText('/proc/self/cgroup');
  const { v2Dirs, v1MemoryDirs } = resolveCgroupCandidateDirsFromText(procSelfCgroup);

  let foundV2Dir: string | null = null;
  let foundV2RamRaw: string | null = null;
  for (const dir of v2Dirs) {
    const ramRaw = fsReader.readText(`${dir}/memory.max`);
    if (ramRaw !== null && ramRaw.length > 0) {
      foundV2Dir = dir;
      foundV2RamRaw = ramRaw;
      break;
    }
  }

  let foundV1Dir: string | null = null;
  let foundV1RamRaw: string | null = null;
  for (const dir of v1MemoryDirs) {
    const ramRaw = fsReader.readText(`${dir}/memory.limit_in_bytes`);
    if (ramRaw !== null && ramRaw.length > 0) {
      foundV1Dir = dir;
      foundV1RamRaw = ramRaw;
      break;
    }
  }

  // AUDIT2-H1: Fail closed on ambiguous hybrid v1+v2 hierarchies (never mix v1 & v2!)
  if (foundV2Dir !== null && foundV1Dir !== null) {
    return {
      version: 'hybrid_ambiguous',
      dir: null,
      ramLimitRaw: null,
      swapLimitRaw: null,
      oomKillCount: null,
      oomMetricAvailable: false,
      detail: `Ambiguous hybrid cgroup v1+v2 memory controllers detected (v2=${foundV2Dir}, v1=${foundV1Dir})`,
    };
  }

  if (foundV2Dir !== null) {
    const swapRaw = fsReader.readText(`${foundV2Dir}/memory.swap.max`);
    const eventsRaw = fsReader.readText(`${foundV2Dir}/memory.events`);
    const oomKill = parseKeyedNonNegativeInt(eventsRaw, 'oom_kill');
    return {
      version: 'v2',
      dir: foundV2Dir,
      ramLimitRaw: foundV2RamRaw,
      swapLimitRaw: swapRaw !== null && swapRaw.length > 0 ? swapRaw : null,
      oomKillCount: oomKill,
      oomMetricAvailable: oomKill !== null,
      detail: `v2(${foundV2Dir})`,
    };
  }

  if (foundV1Dir !== null) {
    const memswRaw = fsReader.readText(`${foundV1Dir}/memory.memsw.limit_in_bytes`);
    const oomControlRaw = fsReader.readText(`${foundV1Dir}/memory.oom_control`);
    const oomKill = parseKeyedNonNegativeInt(oomControlRaw, 'oom_kill');
    return {
      version: 'v1',
      dir: foundV1Dir,
      ramLimitRaw: foundV1RamRaw,
      swapLimitRaw: memswRaw !== null && memswRaw.length > 0 ? memswRaw : null,
      oomKillCount: oomKill,
      oomMetricAvailable: oomKill !== null,
      detail: `v1(${foundV1Dir})`,
    };
  }

  return {
    version: 'none',
    dir: null,
    ramLimitRaw: null,
    swapLimitRaw: null,
    oomKillCount: null,
    oomMetricAvailable: false,
    detail: 'No readable cgroup v2 memory.max or cgroup v1 memory.limit_in_bytes found',
  };
}

/**
 * Convenience accessor returning the unambiguous swap limit raw string for the active
 * cgroup controller, or `null` if unavailable or hybrid-ambiguous (AUDIT2-H1).
 */
export function readCgroupSwapLimitRaw(fsReader: TextFileReader = DefaultTextFileReader): string | null {
  const inspection = inspectCgroupMemoryAndSwap(fsReader);
  if (inspection.version !== 'v2' && inspection.version !== 'v1') {
    return null;
  }
  return inspection.swapLimitRaw;
}

export function verifyContainerMemorySnapshot(
  memSnap: MemoryTelemetrySnapshot,
  options: {
    expectedLimitMiB: number;
    toleranceMiB?: number;
    swapMaxRaw: string | null;
    cgroupInspection?: CgroupMemorySwapInspection;
    requireSwapDisabled?: boolean;
    requireExactBytes?: boolean;
  }
): MemoryVerificationResult {
  const toleranceMiB = options.toleranceMiB ?? 16;
  const requireSwapDisabled = options.requireSwapDisabled ?? true;
  const requireExactBytes = options.requireExactBytes ?? false;
  const inspection = options.cgroupInspection;

  // AUDIT2-H1: Reject hybrid/ambiguous cgroups immediately fail-closed
  if (inspection && inspection.version === 'hybrid_ambiguous') {
    return {
      status: 'FAIL',
      reason: `Ambiguous hybrid cgroup hierarchy rejected fail-closed: ${inspection.detail}`,
    };
  }
  if (inspection && inspection.version === 'none') {
    return {
      status: 'FAIL',
      reason: `Cgroup memory controller files unavailable: ${inspection.detail}`,
    };
  }

  if (memSnap.cgroupVersion !== 'v2' && memSnap.cgroupVersion !== 'v1') {
    return {
      status: 'FAIL',
      reason: `Unrecognized or unavailable cgroup controller version (cgroupVersion=${String(memSnap.cgroupVersion)})`,
    };
  }

  if (inspection && inspection.version !== memSnap.cgroupVersion) {
    return {
      status: 'FAIL',
      reason:
        `Cgroup controller version mismatch between monitor (${memSnap.cgroupVersion}) ` +
        `and filesystem inspection (${inspection.version}); refusing to mix v1 and v2 values`,
    };
  }

  if (!memSnap.telemetryVerified || memSnap.limitMiB === null || memSnap.cgroupLimitBytes === null) {
    return {
      status: 'FAIL',
      reason:
        `Cannot verify real container memory limit (cgroupVersion=${memSnap.cgroupVersion}, ` +
        `telemetryVerified=${memSnap.telemetryVerified}, limitMiB=${String(memSnap.limitMiB)})`,
    };
  }

  const expectedBytes = options.expectedLimitMiB * MIB_BYTES;

  // Validate raw RAM limit file format if provided by inspection
  if (inspection) {
    if (!inspection.ramLimitRaw || !/^\d+$/.test(inspection.ramLimitRaw)) {
      return {
        status: 'FAIL',
        reason: `Malformed or missing cgroup ${inspection.version} memory limit file (raw=${String(inspection.ramLimitRaw)})`,
      };
    }
    const rawRamBytes = BigInt(inspection.ramLimitRaw);
    if (rawRamBytes !== BigInt(memSnap.cgroupLimitBytes)) {
      return {
        status: 'FAIL',
        reason: `Cgroup ${inspection.version} RAM limit mismatch (${inspection.ramLimitRaw} !== ${memSnap.cgroupLimitBytes})`,
      };
    }
  }

  if (requireExactBytes) {
    if (memSnap.cgroupLimitBytes !== expectedBytes) {
      return {
        status: 'FAIL',
        reason:
          `Container memory limit ${memSnap.cgroupLimitBytes} bytes (${memSnap.limitMiB.toFixed(2)} MiB) ` +
          `!= exact required ${expectedBytes} bytes (${options.expectedLimitMiB} MiB)`,
      };
    }
  } else if (Math.abs(memSnap.limitMiB - options.expectedLimitMiB) > toleranceMiB) {
    return {
      status: 'FAIL',
      reason:
        `Container memory limit ${memSnap.limitMiB.toFixed(2)} MiB does not match expected ` +
        `${options.expectedLimitMiB} MiB (±${toleranceMiB} MiB)`,
    };
  }

  // AUDIT2-H1: Strictly version-bound swap validation (ZERO cross-version mixing!)
  const effectiveSwapRaw = inspection ? inspection.swapLimitRaw : options.swapMaxRaw;
  if (requireSwapDisabled) {
    if (effectiveSwapRaw === null || effectiveSwapRaw.trim() === '') {
      return {
        status: 'FAIL',
        reason:
          `Missing cgroup ${memSnap.cgroupVersion} swap limit file ` +
          `(${memSnap.cgroupVersion === 'v2' ? 'memory.swap.max' : 'memory.memsw.limit_in_bytes'} unreadable)`,
      };
    }
    const swapVal = effectiveSwapRaw.trim();
    if (memSnap.cgroupVersion === 'v2') {
      // On cgroup v2, swap disabled MUST be exact '0' — NEVER equal to RAM bytes (536870912) or 'max'!
      if (swapVal !== '0') {
        return {
          status: 'FAIL',
          reason:
            `cgroup v2 swap is not disabled (memory.swap.max=${swapVal}; exact '0' required, ` +
            `ramLimitBytes=${memSnap.cgroupLimitBytes})`,
        };
      }
    } else {
      // On cgroup v1, memsw.limit_in_bytes MUST be a positive base-10 integer EQUAL to RAM limit — NEVER '0'!
      if (!/^\d+$/.test(swapVal)) {
        return {
          status: 'FAIL',
          reason: `cgroup v1 memory.memsw.limit_in_bytes is malformed (raw=${swapVal})`,
        };
      }
      const memswBytes = BigInt(swapVal);
      if (memswBytes === 0n) {
        return {
          status: 'FAIL',
          reason:
            `cgroup v1 memory.memsw.limit_in_bytes is '0', which is NOT valid swap-disabled ` +
            `(must equal memory.limit_in_bytes=${memSnap.cgroupLimitBytes})`,
        };
      }
      if (memswBytes !== BigInt(memSnap.cgroupLimitBytes)) {
        return {
          status: 'FAIL',
          reason:
            `cgroup v1 swap is not disabled (memory.memsw.limit_in_bytes=${swapVal} != ` +
            `memory.limit_in_bytes=${memSnap.cgroupLimitBytes})`,
        };
      }
    }
  }

  // AUDIT2-L1: Check OOM kill count from both monitor snapshot and cgroup v1/v2 inspection
  const observedOomKills = Math.max(
    memSnap.events.oomKill,
    inspection?.oomKillCount ?? 0
  );
  if (observedOomKills > 0) {
    return {
      status: 'FAIL',
      reason: `Detected cgroup ${memSnap.cgroupVersion} OOM kills during validation (oomKill=${observedOomKills})`,
    };
  }

  if (memSnap.pressureState === 'EMERGENCY') {
    return {
      status: 'FAIL',
      reason: `Container memory monitor reported EMERGENCY pressure (${memSnap.totalAccountedMiB.toFixed(2)} MiB / ${memSnap.limitMiB.toFixed(2)} MiB)`,
    };
  }

  const oomNote =
    inspection && !inspection.oomMetricAvailable
      ? `, oomMetric=UNAVAILABLE(${memSnap.cgroupVersion})`
      : `, oomKill=${observedOomKills}`;

  return {
    status: 'PASS',
    reason:
      `cgroup=${memSnap.cgroupVersion}, limit=${memSnap.cgroupLimitBytes}B (${memSnap.limitMiB.toFixed(2)} MiB), ` +
      `accounted=${memSnap.totalAccountedMiB.toFixed(2)} MiB, swapRaw=${effectiveSwapRaw ?? 'N/A'}${oomNote}, ` +
      `pressure=${memSnap.pressureState}, heapUsed=${(memSnap.heapUsedBytes / MIB_BYTES).toFixed(2)} MiB, ` +
      `rss=${memSnap.rssMiB.toFixed(2)} MiB`,
  };
}

// ============================================================================
// Adapter Initialization (In-Memory Service Account Cert + Hardened Pinned S3)
// ============================================================================

/**
 * Initializes Firebase Admin strictly from the already-validated in-memory `service_account`
 * object via `cert(...)` — NEVER delegates to disk re-read or ambient metadata ADC (AUDIT2-H4).
 */
export function initFirebaseApp(config: ValidatedFirestoreConfig): App {
  if (getApps().length > 0) {
    const existing = getApps()[0]!;
    if (existing.options.projectId !== config.expectedProjectId) {
      throw new ValidationBlockedError(
        `Existing Firebase Admin app projectId (${String(existing.options.projectId ?? 'unset')}) ` +
          `does not match FRONTIER_VALIDATION_EXPECTED_PROJECT_ID (${config.expectedProjectId})`
      );
    }
    return existing;
  }
  if (!config.parsedServiceAccount) {
    throw new ValidationBlockedError(
      'Refusing Firebase initialization without a verified in-memory service_account object'
    );
  }
  return initializeApp({
    credential: cert(config.parsedServiceAccount),
    projectId: config.expectedProjectId,
  });
}

function initFirestoreOnlyAdapters(
  config: ValidatedFirestoreConfig,
  waitTimeoutMs: number,
  controller?: ValidationExecutionController
) {
  const app = initFirebaseApp(config);
  const rawFirestore = config.databaseId ? getFirestore(app, config.databaseId) : getFirestore(app);
  const db = new BoundedFirestoreAdapter(
    new FirebaseAdminFrontierAdapter(rawFirestore),
    waitTimeoutMs,
    controller
  );
  const txRunner = new FrontierTransactionRunner(db);
  const leaseManager = new LeaseManager(db, txRunner);
  return { db, txRunner, leaseManager };
}

/**
 * Creates a hardened `S3Client` using DNS-pinned IP resolution + no-redirect request handler
 * and disables ALL AWS SDK endpoint/region rewrite features, injecting it into
 * `S3WalStorageClient` via `clientOverride` without modifying shared code (AUDIT2-H3).
 */
export function createHardenedS3Client(
  config: Pick<
    ValidatedRealInfraConfig,
    'walEndpoint' | 'walRegion' | 'walAccessKeyId' | 'walSecretAccessKey' | 'walForcePathStyle'
  >,
  pinnedResolution: PinnedEndpointResolution
): S3Client {
  const requestHandler = new PinnedNoRedirectS3HttpHandler(pinnedResolution);
  return new S3Client({
    region: config.walRegion,
    endpoint: config.walEndpoint,
    forcePathStyle: true,
    maxAttempts: 2,
    followRegionRedirects: false,
    useArnRegion: false,
    disableMultiregionAccessPoints: true,
    useAccelerateEndpoint: false,
    useGlobalEndpoint: false,
    credentials: {
      accessKeyId: config.walAccessKeyId,
      secretAccessKey: config.walSecretAccessKey,
    },
    requestHandler,
  });
}

function initRealAdapters(
  config: ValidatedRealInfraConfig,
  pinnedResolution: PinnedEndpointResolution,
  controller: ValidationExecutionController
) {
  const { db, txRunner, leaseManager } = initFirestoreOnlyAdapters(
    config,
    config.firestoreWaitTimeoutMs,
    controller
  );
  const hardenedS3 = createHardenedS3Client(config, pinnedResolution);
  const wal = new S3WalStorageClient(
    {
      endpoint: config.walEndpoint,
      region: config.walRegion,
      bucket: config.walBucket,
      accessKeyId: config.walAccessKeyId,
      secretAccessKey: config.walSecretAccessKey,
      forcePathStyle: config.walForcePathStyle,
    },
    hardenedS3
  );

  const intentQueue = new WalIntentQueue(db, txRunner);
  const mpService = new MultipartRecoveryService(db, txRunner, wal);
  const barrier = new RecoveryBarrierService(db, txRunner, wal, intentQueue, mpService);
  const reconciler = new WalLedgerReconciler(db, txRunner, wal);

  return { db, wal, txRunner, leaseManager, intentQueue, mpService, barrier, reconciler };
}

// ============================================================================
// Child Mode: Firestore-Only Lease Contention Probe (SEC-M1, NEW-07, NEW-08)
// ============================================================================

export interface ChildLeaseCheckDeps {
  readonly argv?: readonly string[];
  readonly env?: NodeJS.ProcessEnv;
  readonly createLeaseManager?: (
    config: ValidatedFirestoreConfig,
    waitMs: number
  ) => LeaseManager;
  readonly writeStdout?: (text: string) => void;
  readonly writeStderr?: (text: string) => void;
}

export async function maybeRunChildLeaseCheck(
  deps: ChildLeaseCheckDeps = {}
): Promise<{ handled: boolean; exitCode: number }> {
  const argv = deps.argv ?? process.argv;
  const env = deps.env ?? process.env;
  const writeStdout = deps.writeStdout ?? ((s: string) => process.stdout.write(s));
  const writeStderr = deps.writeStderr ?? ((s: string) => process.stderr.write(s));

  if (!argv.includes('--child-lease-try')) {
    return { handled: false, exitCode: 0 };
  }
  const idx = argv.indexOf('--world-id');
  const worldId = idx >= 0 ? argv[idx + 1] : undefined;

  if (!worldId || !worldId.startsWith('frontier_validation_')) {
    writeStdout('CHILD_RESULT:ERROR:Invalid or missing frontier_validation_ worldId\n');
    return { handled: true, exitCode: 1 };
  }

  let knownSecrets: string[] = extractKnownEnvSecrets(env);
  let acquiredLease: ActiveLeaseHandle | null = null;
  let leaseManager: LeaseManager | null = null;
  let exitCode = 0;

  try {
    assertSafeFrontierId('worldId', worldId);
    const fsConfig = validateFirestoreOnlyConfig(env);
    knownSecrets = [...knownSecrets, ...fsConfig.knownSecrets];
    const waitMs = parseStrictPositiveIntEnv(
      env.FRONTIER_FIRESTORE_READ_WAIT_TIMEOUT_MS,
      15_000,
      3_000,
      30_000,
      'FRONTIER_FIRESTORE_READ_WAIT_TIMEOUT_MS'
    );
    leaseManager = deps.createLeaseManager
      ? deps.createLeaseManager(fsConfig, waitMs)
      : initFirestoreOnlyAdapters(fsConfig, waitMs).leaseManager;

    acquiredLease = await leaseManager.acquireWorldLease({
      worldId,
      hostInstanceId: `val_child_${process.pid}_${randomBytes(4).toString('hex')}`,
      roomId: 'val_room_child',
    });
    writeStdout('CHILD_RESULT:ACQUIRED_UNEXPECTEDLY\n');
    exitCode = 1;
  } catch (err) {
    if (err instanceof Error && err.name === 'LeaseAcquisitionDeniedError') {
      writeStdout('CHILD_RESULT:DENIED_EXPECTED\n');
      exitCode = 0;
    } else {
      writeStdout(`CHILD_RESULT:ERROR:${sanitizeError(err, knownSecrets)}\n`);
      exitCode = 1;
    }
  } finally {
    if (acquiredLease && leaseManager && !acquiredLease.isLost()) {
      await leaseManager.releaseWorldLease(acquiredLease).catch((releaseErr) => {
        writeStderr(
          `CHILD_LEASE_RELEASE_ERROR:${sanitizeError(releaseErr, knownSecrets)}\n`
        );
      });
    }
  }
  return { handled: true, exitCode };
}

// ============================================================================
// Unified Single-Flow Lifecycle, Signal Coordination & Report Resolution (AUDIT2-H5)
// ============================================================================

export interface ReportResolutionOptions {
  readonly interruptedSignal?: NodeJS.Signals | null;
  readonly unsettledRpcCount?: number;
  readonly log?: (line: string) => void;
}

export interface ReportResolutionResult {
  readonly overall: ValidationStepStatus;
  readonly exitCode: number;
}

export function printReportAndResolveExitCode(
  worldId: string | null,
  steps: readonly ValidationStepRecord[],
  options: ReportResolutionOptions = {}
): ReportResolutionResult {
  const log = options.log ?? ((line: string) => console.log(line));
  const interruptedSignal = options.interruptedSignal ?? null;
  const unsettledRpcCount = options.unsettledRpcCount ?? 0;

  log('\n--- FRONTIER REAL INFRASTRUCTURE VALIDATION REPORT ---');
  for (const s of steps) {
    log(`  [${s.status.padEnd(7)}] ${s.id} — ${s.label}${s.detail ? ` | ${s.detail}` : ''}`);
  }

  const hasFail = steps.some((s) => s.status === 'FAIL');
  const hasBlocked = steps.some((s) => s.status === 'BLOCKED');
  const hasNotRun = steps.some((s) => s.status === 'NOT RUN');

  let overall: ValidationStepStatus;
  let exitCode: number;

  // AUDIT2-H5: NEVER emit PASS if interrupted or if any remote RPC remains unsettled!
  if (interruptedSignal !== null) {
    overall = 'FAIL';
    exitCode = interruptedSignal === 'SIGINT' ? 130 : 143;
  } else if (hasFail || unsettledRpcCount > 0) {
    overall = 'FAIL';
    exitCode = 1;
  } else if (hasBlocked || hasNotRun) {
    overall = 'BLOCKED';
    exitCode = 2;
  } else {
    overall = 'PASS';
    exitCode = 0;
  }

  log(
    `\n=== OVERALL REAL INFRASTRUCTURE VALIDATION: ${overall}` +
      `${worldId ? ` (worldId=${worldId})` : ''}` +
      `${interruptedSignal ? ` [interrupted=${interruptedSignal}]` : ''}` +
      `${unsettledRpcCount > 0 ? ` [unsettledRpcs=${unsettledRpcCount}]` : ''} ===\n`
  );
  return { overall, exitCode };
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms);
  });
}

async function terminateChildBounded(
  child: ChildProcess | null,
  graceMs: number = 1_000
): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  await new Promise<void>((resolveDone) => {
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      clearTimeout(killTimer);
      clearTimeout(hardTimer);
      resolveDone();
    };
    child.once('close', done);
    child.once('exit', done);

    try {
      child.kill('SIGTERM');
    } catch {
      done();
      return;
    }

    const killTimer = setTimeout(() => {
      if (!finished) {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore
        }
      }
    }, graceMs);
    const hardTimer = setTimeout(done, graceMs + 500);
  });
}

export interface LifecycleOrchestratorParams {
  readonly worldId: string;
  readonly steps: ValidationStepRecord[];
  readonly controller: ValidationExecutionController;
  readonly knownSecrets: readonly (string | undefined)[];
  readonly executeWorkload: (ctx: {
    setCurrentStepId: (stepId: string) => void;
    setActiveChild: (child: ChildProcess | null) => void;
  }) => Promise<void>;
  readonly executeCleanupSweep: () => Promise<CleanupResult>;
  readonly settlementWaitMs?: number;
  readonly secondSweepDelayMs?: number;
  readonly cleanupTimeoutMs?: number;
  readonly childKillGraceMs?: number;
  readonly registerSignals?: (handler: (sig: NodeJS.Signals) => void) => () => void;
  readonly log?: (line: string) => void;
  readonly logError?: (line: string) => void;
}

export interface LifecycleOrchestratorResult {
  readonly overall: ValidationStepStatus;
  readonly exitCode: number;
  readonly cleanup: CleanupResult;
  readonly cleanupSweepCount: number;
  readonly interruptedSignal: NodeJS.Signals | null;
  readonly finalUnsettledCount: number;
}

/**
 * Single unified lifecycle orchestrator (AUDIT2-H5):
 *   - Signal handlers ONLY mark `controller.markInterrupted(sig)` and signal `activeChild`;
 *     they NEVER run cleanup, NEVER print reports, and NEVER call `process.exit`.
 *   - Cleanup runs strictly ONCE (idempotent), bounded by `cleanupTimeoutMs`, with a REAL
 *     bounded delay (`secondSweepDelayMs`) before Pass 2 whenever interrupted or any RPC
 *     remained unsettled / timed out.
 *   - Produces a single coherent report and guarantees non-zero exit & non-PASS status if
 *     interrupted, if any RPC remains unsettled, or if any cleanup/lease error occurred.
 */
export async function runValidationLifecycle(
  params: LifecycleOrchestratorParams
): Promise<LifecycleOrchestratorResult> {
  const {
    worldId,
    steps,
    controller,
    knownSecrets,
    executeWorkload,
    executeCleanupSweep,
    settlementWaitMs = 3_000,
    secondSweepDelayMs = 1_000,
    cleanupTimeoutMs = 20_000,
    childKillGraceMs = 1_000,
    log = (line: string) => console.log(line),
    logError = (line: string) => console.error(line),
  } = params;

  const stepById = (id: string) => steps.find((s) => s.id === id)!;
  let activeChild: ChildProcess | null = null;
  let currentStepId = '2_wal_probe';
  let cleanupPromise: Promise<CleanupResult> | null = null;
  let cleanupSweepCount = 0;

  const runCleanupOnce = (options: {
    secondSweepIfNeeded: boolean;
    initialUnsettledCount: number;
    timedOutTotalCount: number;
  }): Promise<CleanupResult> => {
    if (!cleanupPromise) {
      cleanupPromise = (async () => {
        let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
        const boundedRun = (async (): Promise<CleanupResult> => {
          try {
            cleanupSweepCount += 1;
            const pass1 = await executeCleanupSweep();
            if (!options.secondSweepIfNeeded) {
              return pass1;
            }

            // AUDIT2-H5: Real bounded wait before Pass 2 (NEVER 0 ms!) so late remote RPCs can surface
            if (secondSweepDelayMs > 0) {
              await sleepMs(secondSweepDelayMs);
            }

            cleanupSweepCount += 1;
            const pass2 = await executeCleanupSweep();
            const postSweepUnsettled = controller.getUnsettledCount();
            const combinedErrors = [...pass1.errors, ...pass2.errors];
            const combinedFailed = [...pass1.failedItems, ...pass2.failedItems];
            const combinedSkipped = [
              ...(pass1.skippedInUseItems ?? []),
              ...(pass2.skippedInUseItems ?? []),
            ];

            if (postSweepUnsettled > 0) {
              combinedErrors.push(
                `Cleanup completed with ${postSweepUnsettled} still-unsettled remote RPC(s); ` +
                  `remote writes may still land after cleanup`
              );
            } else if (options.initialUnsettledCount > 0 || options.timedOutTotalCount > 0) {
              combinedErrors.push(
                `Cleanup ran after ${Math.max(options.initialUnsettledCount, options.timedOutTotalCount)} timed-out/unsettled RPC(s); ` +
                  `underlying SDK does not guarantee wire-level cancellation`
              );
            }

            return {
              ok: combinedErrors.length === 0 && combinedFailed.length === 0 && combinedSkipped.length === 0,
              deletedR2Keys: [...pass1.deletedR2Keys, ...pass2.deletedR2Keys],
              deletedFirestorePaths: [...pass1.deletedFirestorePaths, ...pass2.deletedFirestorePaths],
              skippedInUseItems: combinedSkipped,
              failedItems: combinedFailed,
              errors: combinedErrors,
            };
          } catch (sweepErr) {
            return {
              ok: false,
              deletedR2Keys: [],
              deletedFirestorePaths: [],
              skippedInUseItems: [],
              failedItems: ['cleanup:sweep_exception'],
              errors: [`Cleanup sweep threw: ${sanitizeError(sweepErr, knownSecrets)}`],
            };
          }
        })();
        // Defensively attach rejection handler so late errors after timeout never become unhandled
        boundedRun.catch(() => {});

        try {
          return await Promise.race([
            boundedRun,
            new Promise<CleanupResult>((resolveTimeout) => {
              timeoutHandle = setTimeout(() => {
                resolveTimeout({
                  ok: false,
                  deletedR2Keys: [],
                  deletedFirestorePaths: [],
                  skippedInUseItems: [],
                  failedItems: ['cleanup:timeout'],
                  errors: [`Cleanup exceeded bounded timeout (${cleanupTimeoutMs}ms)`],
                });
              }, cleanupTimeoutMs);
            }),
          ]);
        } finally {
          if (timeoutHandle !== null) {
            clearTimeout(timeoutHandle);
            timeoutHandle = null;
          }
        }
      })();
    }
    return cleanupPromise;
  };

  // Signal handler ONLY marks interrupted and initiates child termination — ZERO race with `finally`!
  const handleSignal = (signal: NodeJS.Signals) => {
    if (!controller.markInterrupted(signal)) {
      return;
    }
    logError(`\n[SIGNAL] Received ${signal}: halting new operations and stopping active child...`);
    if (activeChild && activeChild.exitCode === null && activeChild.signalCode === null) {
      try {
        activeChild.kill('SIGTERM');
      } catch {
        // Ignore
      }
    }
  };

  const unregisterSignals = params.registerSignals
    ? params.registerSignals(handleSignal)
    : (() => {
        process.on('SIGINT', handleSignal);
        process.on('SIGTERM', handleSignal);
        return () => {
          process.off('SIGINT', handleSignal);
          process.off('SIGTERM', handleSignal);
        };
      })();

  let cleanupResult: CleanupResult = {
    ok: false,
    deletedR2Keys: [],
    deletedFirestorePaths: [],
    skippedInUseItems: [],
    failedItems: ['cleanup:not_executed'],
    errors: ['Cleanup did not execute'],
  };

  try {
    await executeWorkload({
      setCurrentStepId: (id) => {
        currentStepId = id;
      },
      setActiveChild: (child) => {
        activeChild = child;
      },
    });
  } catch (err) {
    const step = stepById(currentStepId);
    if (step && step.status === 'NOT RUN') {
      step.status = err instanceof ValidationBlockedError ? 'BLOCKED' : 'FAIL';
      step.detail = sanitizeError(err, knownSecrets);
    }
  } finally {
    unregisterSignals();

    // Ensure any active child process is terminated and reaped before cleanup
    await terminateChildBounded(activeChild, childKillGraceMs);
    activeChild = null;

    // Wait for all tracked ops AND raw non-cancellable RPCs (bounded)
    const settlement = await controller.waitForInFlightSettlement(settlementWaitMs);
    const needsSecondSweep =
      controller.isInterrupted() ||
      !settlement.allSettled ||
      settlement.timedOutTotalCount > 0;

    controller.enterCleanupPhase();
    try {
      cleanupResult = await runCleanupOnce({
        secondSweepIfNeeded: needsSecondSweep,
        initialUnsettledCount: settlement.unsettledCount,
        timedOutTotalCount: settlement.timedOutTotalCount,
      });
    } catch (cleanupErr) {
      cleanupResult = {
        ok: false,
        deletedR2Keys: [],
        deletedFirestorePaths: [],
        skippedInUseItems: [],
        failedItems: ['cleanup:exception'],
        errors: [`Unexpected cleanup failure: ${sanitizeError(cleanupErr, knownSecrets)}`],
      };
    } finally {
      controller.exitCleanupPhase();
    }

    const cleanupStep = stepById('8_cleanup');
    if (cleanupStep) {
      const postUnsettled = controller.getUnsettledCount();
      const cleanupClean = cleanupResult.ok && postUnsettled === 0;
      cleanupStep.status = cleanupClean ? 'PASS' : 'FAIL';
      cleanupStep.detail = cleanupClean
        ? `deletedR2=${cleanupResult.deletedR2Keys.length}, deletedFirestore=${cleanupResult.deletedFirestorePaths.length}, sweeps=${cleanupSweepCount}`
        : `CLEANUP INCOMPLETE/FAILED (errors=${cleanupResult.errors.length}, unsettled=${postUnsettled}): ${cleanupResult.errors.join(' | ')}`;
    }
  }

  const finalUnsettledCount = controller.getUnsettledCount();
  const interruptedSignal = controller.getSignal();
  const report = printReportAndResolveExitCode(worldId, steps, {
    interruptedSignal,
    unsettledRpcCount: finalUnsettledCount,
    log,
  });

  return {
    overall: report.overall,
    exitCode: report.exitCode,
    cleanup: cleanupResult,
    cleanupSweepCount,
    interruptedSignal,
    finalUnsettledCount,
  };
}

// ============================================================================
// Main Orchestrator with Pre-Network Cgroup Gate, DNS Pinning & Unified Lifecycle
// ============================================================================

export async function main(): Promise<number> {
  const childCheck = await maybeRunChildLeaseCheck();
  if (childCheck.handled) {
    return childCheck.exitCode;
  }

  const steps: ValidationStepRecord[] = [
    { id: '1_preflight', label: 'Fail-closed staging config, service_account & DNS pinning', status: 'NOT RUN', detail: '' },
    { id: '1b_memory_preflight', label: 'Pre-network strict cgroup 512 MiB exact & swap=0 gate', status: 'NOT RUN', detail: '' },
    { id: '2_wal_probe', label: 'Staging-isolated external WAL storage probe', status: 'NOT RUN', detail: '' },
    { id: '3_firestore_indexes', label: 'Real Firestore lease, barrier & all 3 composite indexes', status: 'NOT RUN', detail: '' },
    { id: '4_cross_process_lease', label: 'Cross-process Node.js lease exclusion (allowlisted env)', status: 'NOT RUN', detail: '' },
    { id: '5_live_and_multipart', label: 'Real LIVE commit + 2-part WAL_MULTIPART recovery', status: 'NOT RUN', detail: '' },
    { id: '6_memory_cgroup', label: 'Post-workload ContainerMemoryMonitor pressure & OOM check', status: 'NOT RUN', detail: '' },
    { id: '7_released_lease_fence', label: 'Released lease rejected with LeaseLostError', status: 'NOT RUN', detail: '' },
    { id: '8_cleanup', label: 'Prefix-revalidated R2 + _health + paginated Firestore cleanup', status: 'NOT RUN', detail: '' },
  ];
  const stepById = (id: string) => steps.find((s) => s.id === id)!;

  let config: ValidatedRealInfraConfig;
  let pinnedEndpoint: PinnedEndpointResolution;
  try {
    config = validateRealInfraConfig(process.env);
    // Verify cgroup BEFORE resolving DNS or opening any network socket (NEW-04, AUDIT2-H1)
  } catch (err) {
    const isBlocked = err instanceof ValidationBlockedError;
    stepById('1_preflight').status = isBlocked ? 'BLOCKED' : 'FAIL';
    stepById('1_preflight').detail = sanitizeError(err, extractKnownEnvSecrets(process.env));
    return printReportAndResolveExitCode(null, steps).exitCode;
  }

  // Pre-network strict cgroup 512 MiB & swap=0 gate (AUDIT2-H1)
  const monitor = new ContainerMemoryMonitor({ isProduction: true });
  const preflightMemSnap = monitor.sample();
  const preflightCgroupInfo = inspectCgroupMemoryAndSwap();
  const preflightMemCheck = verifyContainerMemorySnapshot(preflightMemSnap, {
    expectedLimitMiB: config.expectedCgroupLimitMiB,
    swapMaxRaw: preflightCgroupInfo.swapLimitRaw,
    cgroupInspection: preflightCgroupInfo,
    requireSwapDisabled: true,
    requireExactBytes: true,
  });
  stepById('1b_memory_preflight').status = preflightMemCheck.status;
  stepById('1b_memory_preflight').detail = preflightMemCheck.reason;
  if (preflightMemCheck.status !== 'PASS') {
    stepById('1_preflight').status = 'PASS';
    stepById('1_preflight').detail =
      `project=${config.expectedProjectId}, principal=${config.verifiedPrincipalEmail}, bucket=${config.walBucket}, auth=${config.authMode}`;
    return printReportAndResolveExitCode(null, steps).exitCode;
  }

  // AUDIT2-H3: Resolve & pin DNS A/AAAA addresses before initializing S3 client
  try {
    pinnedEndpoint = await resolveAndValidateEndpointDns(config.walEndpoint);
    stepById('1_preflight').status = 'PASS';
    stepById('1_preflight').detail =
      `project=${config.expectedProjectId}, principal=${config.verifiedPrincipalEmail}, ` +
      `bucket=${config.walBucket}, auth=${config.authMode}, pinnedIps=${pinnedEndpoint.addresses.length}, worldId=${config.worldId}`;
  } catch (err) {
    const isBlocked = err instanceof ValidationBlockedError;
    stepById('1_preflight').status = isBlocked ? 'BLOCKED' : 'FAIL';
    stepById('1_preflight').detail = sanitizeError(err, config.knownSecrets);
    return printReportAndResolveExitCode(null, steps).exitCode;
  }

  console.log(
    `\n=== FRONTIER REAL INFRASTRUCTURE VALIDATION (worldId=${config.worldId}, project=${config.expectedProjectId}, bucket=${config.walBucket}) ===\n`
  );

  const controller = new ValidationExecutionController();
  const adapters = initRealAdapters(config, pinnedEndpoint, controller);
  const { db, wal, txRunner, leaseManager, intentQueue, mpService, barrier, reconciler } = adapters;

  const lifecycle = await runValidationLifecycle({
    worldId: config.worldId,
    steps,
    controller,
    knownSecrets: config.knownSecrets,
    executeCleanupSweep: () =>
      cleanupValidationResources({
        worldId: config.worldId,
        db,
        wal,
        leaseManager,
        activeLeases: controller.getActiveLeases(),
        controller,
        probeInstanceId: config.probeInstanceId,
        knownSecrets: config.knownSecrets,
      }),
    executeWorkload: async ({ setCurrentStepId, setActiveChild }) => {
      // Step 2: Staging-isolated external WAL storage probe
      setCurrentStepId('2_wal_probe');
      controller.assertNotInterrupted('2_wal_probe');
      const readiness = new FrontierCoopReadinessGuard({
        instanceId: config.probeInstanceId,
        walStorage: wal,
        walMode: 'EXTERNAL_OBJECT_STORAGE',
      });
      const probeStatus = await controller.trackInFlight(readiness.runHealthProbe());
      controller.assertNotInterrupted('2_wal_probe:post');
      if (!probeStatus.ready) {
        throw new Error(
          `WAL readiness probe failed: ${sanitizeDiagnosticText(
            probeStatus.lastError ?? 'unknown error',
            config.knownSecrets
          )}`
        );
      }
      stepById('2_wal_probe').status = 'PASS';
      stepById('2_wal_probe').detail = `probeInstance=${config.probeInstanceId}`;

      // Step 3: Real Firestore lease acquisition + recovery barrier + ALL 3 composite indexes
      setCurrentStepId('3_firestore_indexes');
      controller.assertNotInterrupted('3_firestore_indexes:pre');
      const lease1 = await controller.acquireAndRegisterLease(
        () =>
          leaseManager.acquireWorldLease({
            worldId: config.worldId,
            hostInstanceId: `val_host1_${process.pid}_${randomBytes(4).toString('hex')}`,
            roomId: 'val_room_1',
            createIfMissingPreset: 'COMPACT',
          }),
        '3_firestore_indexes:acquire_lease1'
      );
      controller.assertNotInterrupted('3_firestore_indexes:barrier');
      await controller.trackInFlight(barrier.completeRecoveryToReady(config.worldId, lease1));
      controller.assertNotInterrupted('3_firestore_indexes:index1');

      await controller.trackInFlight(intentQueue.queryByStatus(config.worldId, 'WAL_READY'));
      controller.assertNotInterrupted('3_firestore_indexes:index2');
      await controller.trackInFlight(reconciler.reconcilePendingWalDeletions(config.worldId, lease1));
      controller.assertNotInterrupted('3_firestore_indexes:index3');
      await controller.trackInFlight(
        db.queryCollection(
          FrontierPaths.appliedOpsCollection(config.worldId),
          [{ field: 'walDeletedConfirmed', op: '==', value: false }],
          [{ field: 'worldRevisionAfter', direction: 'asc' }],
          1
        )
      );
      controller.assertNotInterrupted('3_firestore_indexes:prune');
      await controller.trackInFlight(reconciler.advanceFloorAndPruneLedger(config.worldId, lease1));
      controller.assertNotInterrupted('3_firestore_indexes:post');

      stepById('3_firestore_indexes').status = 'PASS';
      stepById('3_firestore_indexes').detail = 'All 3 composite indexes verified without FAILED_PRECONDITION';

      // Step 4: Cross-process lease contention with allowlisted env & bounded timeout
      setCurrentStepId('4_cross_process_lease');
      controller.assertNotInterrupted('4_cross_process_lease');
      const memBeforeChild = monitor.sample();
      const childResult = await controller.trackInFlight(
        runBoundedChildProcess({
          command: process.execPath,
          args: [
            '--import',
            'tsx',
            'scripts/validate-frontier-real-infra.ts',
            '--child-lease-try',
            '--world-id',
            config.worldId,
          ],
          env: buildChildAllowedEnv(process.env, config.authMode),
          timeoutMs: config.childTimeoutMs,
          knownSecrets: config.knownSecrets,
          onChildSpawned: (child) => {
            setActiveChild(child);
          },
        })
      );
      const memAfterChild = monitor.sample();
      controller.assertNotInterrupted('4_cross_process_lease:post');
      if (childResult.timedOut) {
        throw new Error(`Child lease check timed out after ${config.childTimeoutMs}ms`);
      }
      if (childResult.exitCode !== 0 || !childResult.stdout.includes('CHILD_RESULT:DENIED_EXPECTED')) {
        throw new Error(
          `Unexpected child lease result (code=${String(childResult.exitCode)}, ` +
            `stdout=${childResult.stdout.trim() || 'empty'}, stderr=${childResult.stderr.trim() || 'empty'})`
        );
      }
      stepById('4_cross_process_lease').status = 'PASS';
      stepById('4_cross_process_lease').detail =
        `Child denied without R2 creds | mem before=${memBeforeChild.totalAccountedMiB.toFixed(1)}MiB ` +
        `after=${memAfterChild.totalAccountedMiB.toFixed(1)}MiB pressure=${memAfterChild.pressureState} ` +
        `oomKill=${memAfterChild.events.oomKill}`;

      // Step 5: Create world -> mutate -> LIVE flush -> release -> 2-part WAL_MULTIPART recovery
      setCurrentStepId('5_live_and_multipart');
      controller.assertNotInterrupted('5_live_and_multipart:create');
      const engine1 = await controller.trackInFlight(
        FrontierWorldEngine.createWorld(
          { db, txRunner, walStorage: wal },
          lease1,
          { worldName: 'InfraValidation', seed: 'INFRA_VAL_SEED', preset: 'COMPACT' }
        )
      );
      controller.assertNotInterrupted('5_live_and_multipart:load_chunk');
      await controller.trackInFlight(engine1.requestCleanChunkLoad(0, 0));
      controller.assertNotInterrupted('5_live_and_multipart:mutate');
      const mutRes = engine1.modifyChunkTerrain({ cx: 0, cy: 0 }, 'val_probe', {
        upsertMarkers: [{ markerId: 'm_val', kind: 'PROBE', localX: 256, localY: 512 }],
        setAttributes: { validated: true },
      });
      assert.equal(mutRes.accepted, true);
      controller.assertNotInterrupted('5_live_and_multipart:flush');
      const liveRes = await controller.trackInFlight(engine1.flushDirtyChunks(lease1));
      assert.equal(liveRes.flushedChunkKeys.length, 1);
      controller.assertNotInterrupted('5_live_and_multipart:release_lease1');
      await controller.trackInFlight(leaseManager.releaseWorldLease(lease1));

      controller.assertNotInterrupted('5_live_and_multipart:read_header');
      const headerSnap = await controller.trackInFlight(
        db.getDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(config.worldId))
      );
      assert.ok(headerSnap.exists && headerSnap.data(), 'World header missing after LIVE flush');
      const headerAfterLive = headerSnap.data()!;
      const manifestId = `mf_val_${randomBytes(8).toString('hex')}`;
      const baseRev = headerAfterLive.worldRevision;

      const makeOverlay = (cx: number, cy: number, rev: number): Record<string, unknown> =>
        ({
          chunkKey: `${cx},${cy}`,
          cx,
          cy,
          overlayVersion: 1,
          lastModifiedAtMs: Date.now(),
          lastModifiedWorldRevision: rev,
          featureOverrides: {},
          removedFeatureIds: [],
          persistentMarkers: {},
          customAttributes: { realMp: rev },
        }) satisfies PersistentChunkOverlay as unknown as Record<string, unknown>;

      const parts: FrontierPartPayload[] = [0, 1].map((idx) => ({
        commitOpId: FrontierPaths.multipartPartOpId(manifestId, idx),
        manifestId,
        partIndex: idx,
        partCount: 2,
        worldId: config.worldId,
        leaseEpoch: lease1.epoch,
        baseWorldRevision: baseRev + idx,
        spillMode: 'EMERGENCY_QUOTA_SPILL',
        sectorMutations: [],
        playerMutations: [],
        chunkMutations: [{ chunkKey: `${idx + 1},0`, data: makeOverlay(idx + 1, 0, baseRev + idx + 1) }],
      }));

      controller.assertNotInterrupted('5_live_and_multipart:upload');
      await controller.trackInFlight(
        mpService.uploadMultipartManifest({
          worldId: config.worldId,
          manifestId,
          leaseEpoch: lease1.epoch,
          baseWorldRevision: baseRev,
          spillMode: 'EMERGENCY_QUOTA_SPILL',
          parts,
        })
      );

      controller.assertNotInterrupted('5_live_and_multipart:acquire_lease2');
      const lease2 = await controller.acquireAndRegisterLease(
        () =>
          leaseManager.acquireWorldLease({
            worldId: config.worldId,
            hostInstanceId: `val_host2_${process.pid}_${randomBytes(4).toString('hex')}`,
            roomId: 'val_room_2',
          }),
        '5_live_and_multipart:acquire_lease2'
      );
      controller.assertNotInterrupted('5_live_and_multipart:recover');
      const rec = await controller.trackInFlight(barrier.completeRecoveryToReady(config.worldId, lease2));
      assert.equal(rec.status, 'READY');
      assert.equal(rec.appliedManifests, 1);

      controller.assertNotInterrupted('5_live_and_multipart:reopen');
      const engine2 = await controller.trackInFlight(
        FrontierWorldEngine.openWorld({ db, txRunner, walStorage: wal }, config.worldId)
      );
      controller.assertNotInterrupted('5_live_and_multipart:verify_chunks');
      const c0 = await controller.trackInFlight(engine2.requestCleanChunkLoad(0, 0));
      const c1 = await controller.trackInFlight(engine2.requestCleanChunkLoad(1, 0));
      const c2 = await controller.trackInFlight(engine2.requestCleanChunkLoad(2, 0));
      assert.equal(c0?.overlay?.customAttributes.validated, true);
      assert.equal(c1?.overlay?.customAttributes.realMp, baseRev + 1);
      assert.equal(c2?.overlay?.customAttributes.realMp, baseRev + 2);

      stepById('5_live_and_multipart').status = 'PASS';
      stepById('5_live_and_multipart').detail = `manifest=${manifestId}, hardCap=${FRONTIER_WORLD_CONSTANTS.HARD_CAP_CHUNKS}`;

      // Step 6: Post-workload strict cgroup verification (AUDIT2-H1, AUDIT2-L1)
      setCurrentStepId('6_memory_cgroup');
      controller.assertNotInterrupted('6_memory_cgroup');
      const memSnap = monitor.sample();
      const postCgroupInfo = inspectCgroupMemoryAndSwap();
      const memCheck = verifyContainerMemorySnapshot(memSnap, {
        expectedLimitMiB: config.expectedCgroupLimitMiB,
        swapMaxRaw: postCgroupInfo.swapLimitRaw,
        cgroupInspection: postCgroupInfo,
        requireSwapDisabled: true,
        requireExactBytes: true,
      });
      stepById('6_memory_cgroup').status = memCheck.status;
      stepById('6_memory_cgroup').detail = memCheck.reason;

      // Step 7: Verify released lease cannot write
      setCurrentStepId('7_released_lease_fence');
      controller.assertNotInterrupted('7_released_lease_fence:release');
      await controller.trackInFlight(leaseManager.releaseWorldLease(lease2));
      controller.assertNotInterrupted('7_released_lease_fence:fence_tx');
      await assert.rejects(
        () =>
          controller.trackInFlight(
            txRunner.runProtectedTx(
              lease2,
              { allowedWorldStates: ['READY'], requireRecoveryGen: false },
              { readAndValidate: async () => ({}), stageWrites: () => ({}) }
            )
          ),
        LeaseLostError
      );
      stepById('7_released_lease_fence').status = 'PASS';
      stepById('7_released_lease_fence').detail = 'LeaseLostError enforced after release';
    },
  });

  return lifecycle.exitCode;
}

// Execute only when run directly as CLI script (not when imported by unit tests)
const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isDirectEntry) {
  main()
    .then((exitCode) => {
      process.exit(exitCode);
    })
    .catch((err) => {
      console.error(
        'REAL INFRASTRUCTURE VALIDATION FAILED:',
        sanitizeError(err, extractKnownEnvSecrets(process.env))
      );
      process.exit(1);
    });
}
