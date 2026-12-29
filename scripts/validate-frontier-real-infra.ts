/**
 * GEOMETRIC ARENA: FRONTIER — Hardened Real Infrastructure Validation Script
 *
 * Executes isolated end-to-end validation against:
 *   - Real Firebase Admin Firestore (composite indexes, single-attempt transactions, server readTime)
 *   - Real S3-compatible external WAL storage (Cloudflare R2 or GCS S3 Interop)
 *   - Real multi-process Node.js lease competition against the shared Firestore instance
 *   - Real Linux cgroup memory & swap verification (`ContainerMemoryMonitor`)
 *
 * Security & Safety Guarantees (SEC-C1, SEC-A1..A6, SEC-M1..M6, SEC-B1..B3, NEW-02..NEW-08):
 *   - Fail-closed production barrier: requires explicit opt-in, expected staging projectId,
 *     expected staging bucket match, isolated staging bucket confirmation, and hardened HTTPS WAL endpoint.
 *   - Rejects ambiguous/conflicting Firebase credential sources unless explicitly disambiguated
 *     via `FRONTIER_FIREBASE_AUTH_SOURCE`.
 *   - Eliminates TOCTOU on `GOOGLE_APPLICATION_CREDENTIALS` service-account files: validates
 *     regular file + <= 256 KiB size, reads once, verifies `project_id`, and initializes via `cert(parsed)`.
 *   - Supports read-only secret files (`/run/secrets/frontier/*`) via `*_FILE` env vars so Docker
 *     runs never expose WAL/SA secrets in `docker inspect` or process listings.
 *   - Verifies real cgroup 512 MiB & swap=0 limits BEFORE initializing Firebase/R2 or mutating cloud state.
 *   - Enforces full IPv4/IPv6/IPv4-mapped-IPv6/metadata SSRF protection + storage endpoint host allowlist.
 *   - Coordinates cooperative cancellation on SIGINT/SIGTERM, bounded in-flight settlement, immediate
 *     lease registration, paginated Firestore cleanup, `_health/` probe cleanup, and second-pass sweep.
 *   - Sanitizes all errors, diagnostics, headers (`:` and `=`), and global catch blocks with known secrets.
 *   - Reports explicit PASS / FAIL / BLOCKED / NOT RUN status per step (zero false positives).
 *
 * Required environment variables:
 *   FRONTIER_ALLOW_REAL_INFRA_VALIDATION=true
 *   FRONTIER_VALIDATION_EXPECTED_PROJECT_ID=<staging-firebase-project-id>
 *   FRONTIER_VALIDATION_EXPECTED_BUCKET=<staging-wal-bucket>
 *   FRONTIER_WAL_STAGING_BUCKET_ISOLATED=true
 *   One unambiguous Firebase auth source:
 *     GOOGLE_APPLICATION_CREDENTIALS=/path/to/staging-sa.json
 *     OR FIREBASE_SERVICE_ACCOUNT_JSON=<json> / FIREBASE_SERVICE_ACCOUNT_JSON_FILE=/path
 *     OR FRONTIER_ALLOW_EXPLICIT_ADC=true + FIREBASE_PROJECT_ID=<staging-project-id>
 *   FRONTIER_WAL_ENDPOINT=https://<account>.r2.cloudflarestorage.com
 *   FRONTIER_WAL_BUCKET=<staging-wal-bucket>
 *   FRONTIER_WAL_ACCESS_KEY_ID=<key> (or FRONTIER_WAL_ACCESS_KEY_ID_FILE=/path)
 *   FRONTIER_WAL_SECRET_ACCESS_KEY=<secret> (or FRONTIER_WAL_SECRET_ACCESS_KEY_FILE=/path)
 *
 * Optional environment variables:
 *   FRONTIER_FIREBASE_AUTH_SOURCE (CREDENTIALS_FILE | SERVICE_ACCOUNT_JSON | EXPLICIT_ADC)
 *   FRONTIER_WAL_ALLOWED_ENDPOINT_HOSTS (comma-separated extra public HTTPS hostnames or *.suffix)
 *   FRONTIER_WAL_REGION (default: 'auto')
 *   FRONTIER_WAL_FORCE_PATH_STYLE (default: 'true')
 *   FRONTIER_FIRESTORE_DATABASE_ID (optional non-default Firestore database ID)
 *   FRONTIER_VALIDATION_WORLD_PREFIX (must start with 'frontier_validation_')
 *   FRONTIER_EXPECT_CGROUP_LIMIT_MIB (strict positive integer, default: '512')
 *   FRONTIER_CHILD_TIMEOUT_MS (strict integer 5000..60000, default: '25000')
 *   FRONTIER_FIRESTORE_READ_WAIT_TIMEOUT_MS (strict integer 3000..30000, default: '15000')
 */

import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { isIP } from 'node:net';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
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
// Error & Diagnostic Sanitization (SEC-A4, NEW-08)
// ============================================================================

const MAX_DIAGNOSTIC_LENGTH = 800;
export const MAX_CREDENTIALS_FILE_BYTES = 256 * 1024; // 256 KiB (NEW-03, NEW-06)
const MAX_WAL_SECRET_FILE_BYTES = 16 * 1024; // 16 KiB

export function sanitizeDiagnosticText(
  input: string,
  extraSecrets: readonly (string | undefined)[] = [],
  maxLength: number = MAX_DIAGNOSTIC_LENGTH
): string {
  let out = String(input);

  // 1. Redact exact known runtime secrets first (longest first to avoid partial remnants)
  const secrets = extraSecrets
    .filter((s): s is string => typeof s === 'string' && s.trim().length >= 6)
    .map((s) => s.trim())
    .sort((a, b) => b.length - a.length);
  for (const secret of secrets) {
    out = out.split(secret).join('[REDACTED_SECRET]');
  }

  // 2. Redact PEM private key blocks (multiline and escaped \n variants)
  out = out.replace(
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gi,
    '[REDACTED_PEM_KEY]'
  );
  out = out.replace(
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?(?=\\n"|["'\s]|$)/gi,
    '[REDACTED_PEM_KEY]'
  );

  // 3. Redact Bearer / Basic / Authorization headers
  out = out.replace(
    /(authorization\s*[:=]\s*)(bearer|basic|aws4-hmac-sha256)\s+[^\r\n,;]+/gi,
    '$1$2 [REDACTED_AUTH]'
  );
  out = out.replace(/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED_TOKEN]');

  // 4. Redact AWS SigV4 components, signed URL query params, and colon/equals security headers (NEW-08)
  out = out.replace(/AWS4-HMAC-SHA256\s+[^\r\n]+/gi, 'AWS4-HMAC-SHA256 [REDACTED_SIGV4]');
  out = out.replace(
    /([?&](?:X-Amz-Signature|X-Amz-Credential|X-Amz-Security-Token|X-Goog-Signature|X-Goog-Credential|Signature|AWSAccessKeyId|GoogleAccessId|access_token|token|sig|key)=)[^&\s"']+/gi,
    '$1[REDACTED]'
  );
  out = out.replace(
    /\b(Credential|Signature|X-Amz-Security-Token|X-Amz-Credential|X-Amz-Signature|X-Goog-Api-Key|X-Goog-Signature|X-Api-Key|Api-Key)\s*([:=]\s*)[^\r\n,\s&"']+/gi,
    '$1$2[REDACTED]'
  );

  // 5. Redact sensitive JSON fields
  out = out.replace(
    /("(?:private_key|private_key_id|secretAccessKey|secret_access_key|accessKeyId|access_key_id|client_secret|refresh_token|access_token|id_token|token|api_key)"\s*:\s*")[^"]*(")/gi,
    '$1[REDACTED]$2'
  );

  // 6. Redact embedded basic-auth credentials in URLs
  out = out.replace(/(https?:\/\/)([^/\s:@]+):([^/\s@]+)@/gi, '$1[REDACTED_USER]:[REDACTED_PASS]@');

  // 7. Bound diagnostic length so raw payloads cannot flood logs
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

/**
 * Extracts known secret strings from environment variables (without throwing)
 * so preflight & top-level catch blocks always pass extraSecrets (NEW-08).
 */
export function extractKnownEnvSecrets(env: NodeJS.ProcessEnv): string[] {
  const secrets: string[] = [];
  const push = (val: string | undefined) => {
    if (typeof val === 'string' && val.trim().length >= 6) {
      secrets.push(val.trim());
    }
  };
  push(env.FRONTIER_WAL_ACCESS_KEY_ID);
  push(env.FRONTIER_WAL_SECRET_ACCESS_KEY);
  const rawSa = env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawSa) {
    push(rawSa);
    try {
      const parsed = JSON.parse(rawSa) as Record<string, unknown>;
      if (typeof parsed.private_key === 'string') push(parsed.private_key);
      if (typeof parsed.private_key_id === 'string') push(parsed.private_key_id);
      if (typeof parsed.client_email === 'string') push(parsed.client_email);
    } catch {
      // Ignore parse failure; rawSa itself is already pushed for redaction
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
// IPv4 / IPv6 / SSRF & Endpoint Host Allowlist Protection (SEC-M2, NEW-05)
// ============================================================================

const DEFAULT_ALLOWED_WAL_ENDPOINT_PATTERNS: readonly string[] = [
  'r2.cloudflarestorage.com',
  '*.r2.cloudflarestorage.com',
  'storage.googleapis.com',
  's3.amazonaws.com',
  '*.amazonaws.com',
];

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
 * Full structural IPv4, IPv6, IPv4-mapped IPv6, metadata, and internal hostname SSRF check (NEW-05).
 */
export function isDisallowedEndpointHost(hostname: string): boolean {
  const strippedBrackets = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!strippedBrackets) return true;

  // Reject IPv6 zone IDs or whitespace/control chars immediately
  if (strippedBrackets.includes('%') || /[\s\0]/.test(strippedBrackets)) {
    return true;
  }

  // Strip trailing DNS root dot(s) so `localhost.` or `metadata.google.internal.` cannot bypass
  const host = strippedBrackets.replace(/\.+$/, '');
  if (!host) return true;

  // 1. Check IPv4 literals (note: WHATWG URL already normalizes octal/hex/integer IPv4 to dotted quad)
  const ipKind = isIP(host);
  if (ipKind === 4) {
    const octets = parseIpv4Octets(host);
    return !octets || isDisallowedIpv4Octets(octets);
  }

  // 2. Check IPv6 literals structurally (including ::ffff:a9fe:a9fe, fe80::/10, fc00::/7, ::, ff00::/8)
  if (ipKind === 6 || host.includes(':')) {
    const groups = parseIpv6Groups(host);
    // Any malformed colon-bearing host is disallowed fail-closed
    return !groups || isDisallowedIpv6Groups(groups);
  }

  // 3. Check reserved, local, single-label, and cloud metadata hostnames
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

  // Reject single-label hostnames (no public HTTPS storage endpoint lacks a dot)
  if (!host.includes('.')) {
    return true;
  }

  return false;
}

function matchesHostPattern(hostname: string, pattern: string): boolean {
  const normHost = hostname.toLowerCase().replace(/\.+$/, '');
  const normPat = pattern.trim().toLowerCase().replace(/\.+$/, '');
  if (!normPat) return false;
  if (normPat.startsWith('*.')) {
    const suffix = normPat.slice(1); // includes leading dot, e.g. '.r2.cloudflarestorage.com'
    return normHost.endsWith(suffix) && normHost.length > suffix.length;
  }
  return normHost === normPat;
}

function resolveAllowedEndpointPatterns(extraPatternsEnv: string | undefined): string[] {
  const patterns = [...DEFAULT_ALLOWED_WAL_ENDPOINT_PATTERNS];
  if (extraPatternsEnv && extraPatternsEnv.trim().length > 0) {
    for (const raw of extraPatternsEnv.split(',')) {
      const p = raw.trim().toLowerCase();
      if (!p) continue;
      const sampleHost = p.startsWith('*.') ? `probe${p.slice(1)}` : p;
      if (isDisallowedEndpointHost(sampleHost)) {
        throw new ValidationBlockedError(
          `FRONTIER_WAL_ALLOWED_ENDPOINT_HOSTS contains a disallowed local/private/metadata pattern (${p})`
        );
      }
      patterns.push(p);
    }
  }
  return patterns;
}

export function validateHttpsWalEndpoint(
  rawEndpoint: string | undefined,
  extraAllowedHostsEnv?: string
): string {
  const trimmed = rawEndpoint?.trim();
  if (!trimmed) {
    throw new ValidationBlockedError('Missing required environment variable: FRONTIER_WAL_ENDPOINT');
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
  if (parsed.username || parsed.password) {
    throw new ValidationBlockedError('FRONTIER_WAL_ENDPOINT must not embed credentials in URL');
  }
  if (isDisallowedEndpointHost(parsed.hostname)) {
    throw new ValidationBlockedError(
      `FRONTIER_WAL_ENDPOINT targets a disallowed local/private/IPv6-reserved/metadata host (${parsed.hostname})`
    );
  }

  // Enforce explicit storage host allowlist (Cloudflare R2, GCS, AWS S3, or explicitly configured hosts)
  const cleanHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  const allowedPatterns = resolveAllowedEndpointPatterns(extraAllowedHostsEnv);
  if (!allowedPatterns.some((pat) => matchesHostPattern(cleanHost, pat))) {
    throw new ValidationBlockedError(
      `FRONTIER_WAL_ENDPOINT host (${cleanHost}) is not in the allowed storage endpoint list ` +
        `(supported by default: *.r2.cloudflarestorage.com, storage.googleapis.com, *.amazonaws.com; ` +
        `set FRONTIER_WAL_ALLOWED_ENDPOINT_HOSTS to authorize an explicit custom staging host)`
    );
  }

  return parsed.toString().replace(/\/+$/, '');
}

// ============================================================================
// Fail-Closed Production Barrier, Precedence & No-TOCTOU Credentials (SEC-A1, NEW-03, NEW-06)
// ============================================================================

const SAFE_PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,62}$/;
const SAFE_BUCKET_NAME_RE = /^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$/;
const SAFE_DB_ID_RE = /^(\(default\)|[a-z][a-z0-9-]{3,62})$/;

export type FirebaseAuthSource = 'CREDENTIALS_FILE' | 'SERVICE_ACCOUNT_JSON' | 'EXPLICIT_ADC';

export interface ValidatedFirestoreConfig {
  readonly expectedProjectId: string;
  readonly databaseId?: string;
  readonly authMode: FirebaseAuthSource;
  readonly parsedServiceAccount?: ServiceAccount & { project_id?: string };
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

function readBoundedSecretFile(
  filePath: string,
  maxBytes: number,
  label: string
): string {
  let st;
  try {
    st = statSync(filePath);
  } catch {
    throw new ValidationBlockedError(`${label} points to a non-existent or inaccessible path`);
  }
  if (!st.isFile()) {
    throw new ValidationBlockedError(`${label} must reference a regular file`);
  }
  if (st.size <= 0) {
    throw new ValidationBlockedError(`${label} file is empty`);
  }
  if (st.size > maxBytes) {
    throw new ValidationBlockedError(
      `${label} file exceeds maximum allowed size (${maxBytes} bytes)`
    );
  }
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    throw new ValidationBlockedError(`${label} file is not readable`);
  }
}

function resolveEnvOrSecretFile(
  env: NodeJS.ProcessEnv,
  valueKey: string,
  fileKey: string,
  maxBytes: number
): string {
  const inlineVal = env[valueKey]?.trim();
  const filePath = env[fileKey]?.trim();
  if (inlineVal && filePath) {
    throw new ValidationBlockedError(
      `Conflicting secret configuration: both ${valueKey} and ${fileKey} are set; provide only one`
    );
  }
  if (filePath) {
    const content = readBoundedSecretFile(filePath, maxBytes, fileKey).trim();
    if (!content) {
      throw new ValidationBlockedError(`${fileKey} file does not contain a non-empty value`);
    }
    return content;
  }
  if (inlineVal) {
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
  // SEC-B1: >= 8 bytes (64 bits) of cryptographic randomness
  const worldId = `${prefix}${Date.now()}_${randomBytes(8).toString('hex')}`;
  // SEC-B2: Validate worldId strictly BEFORE any external network/probe operation
  assertSafeFrontierId('worldId', worldId);
  return worldId;
}

function parseAndValidateServiceAccountJson(
  rawJson: string,
  expectedProjectId: string,
  sourceLabel: string,
  knownSecrets: string[]
): Record<string, unknown> {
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
  if (typeof parsed.private_key === 'string') knownSecrets.push(parsed.private_key);
  if (typeof parsed.private_key_id === 'string') knownSecrets.push(parsed.private_key_id);
  if (typeof parsed.client_email === 'string') knownSecrets.push(parsed.client_email);

  const projectId =
    typeof parsed.project_id === 'string'
      ? parsed.project_id.trim()
      : typeof parsed.quota_project_id === 'string'
        ? parsed.quota_project_id.trim()
        : '';
  if (!projectId) {
    throw new ValidationBlockedError(
      `${sourceLabel} is missing a valid project_id/quota_project_id field`
    );
  }
  if (projectId !== expectedProjectId) {
    throw new ValidationBlockedError(
      `${sourceLabel} project (${projectId}) does not match FRONTIER_VALIDATION_EXPECTED_PROJECT_ID (${expectedProjectId})`
    );
  }
  return parsed;
}

export function validateFirestoreOnlyConfig(env: NodeJS.ProcessEnv): ValidatedFirestoreConfig {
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

  // NEW-03: Detect and reject ambiguous/conflicting Firebase credential sources fail-closed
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
        `Invalid FRONTIER_FIREBASE_AUTH_SOURCE (${requestedSourceRaw}); expected CREDENTIALS_FILE, SERVICE_ACCOUNT_JSON, or EXPLICIT_ADC`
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
      'No explicit Firebase credentials provided (set GOOGLE_APPLICATION_CREDENTIALS or FIREBASE_SERVICE_ACCOUNT_JSON; ambient ADC is forbidden unless FRONTIER_ALLOW_EXPLICIT_ADC=true)'
    );
  } else if (configuredSources.length > 1) {
    throw new ValidationBlockedError(
      `Ambiguous Firebase authentication configuration: multiple sources are set (${configuredSources.join(', ')}). ` +
        `Unset extra sources or set FRONTIER_FIREBASE_AUTH_SOURCE explicitly`
    );
  } else {
    selectedSource = configuredSources[0]!;
  }

  const knownSecrets: string[] = [];

  if (selectedSource === 'SERVICE_ACCOUNT_JSON') {
    const rawJson = saJsonFile
      ? readBoundedSecretFile(saJsonFile, MAX_CREDENTIALS_FILE_BYTES, 'FIREBASE_SERVICE_ACCOUNT_JSON_FILE')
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
      parsedServiceAccount: parsed as ServiceAccount & { project_id?: string },
      knownSecrets,
    };
  }

  if (selectedSource === 'CREDENTIALS_FILE') {
    // NEW-03 & NEW-06: Validate regular file & <= 256 KiB BEFORE reading, read ONCE, retain parsed SA object
    const fileContent = readBoundedSecretFile(
      credFile!,
      MAX_CREDENTIALS_FILE_BYTES,
      'GOOGLE_APPLICATION_CREDENTIALS'
    );
    const parsedFile = parseAndValidateServiceAccountJson(
      fileContent,
      expectedProjectId,
      'GOOGLE_APPLICATION_CREDENTIALS',
      knownSecrets
    );

    const isServiceAccount =
      parsedFile.type === 'service_account' ||
      (typeof parsedFile.private_key === 'string' && typeof parsedFile.client_email === 'string');

    if (isServiceAccount) {
      if (typeof parsedFile.private_key !== 'string' || typeof parsedFile.client_email !== 'string') {
        throw new ValidationBlockedError(
          'GOOGLE_APPLICATION_CREDENTIALS service_account JSON is missing private_key or client_email'
        );
      }
      return {
        expectedProjectId,
        databaseId,
        authMode: 'CREDENTIALS_FILE',
        parsedServiceAccount: parsedFile as ServiceAccount & { project_id?: string },
        credentialsFilePath: credFile!,
        knownSecrets,
      };
    }

    return {
      expectedProjectId,
      databaseId,
      authMode: 'CREDENTIALS_FILE',
      credentialsFilePath: credFile!,
      knownSecrets,
    };
  }

  // EXPLICIT_ADC
  if (!envProjectId || envProjectId !== expectedProjectId) {
    throw new ValidationBlockedError(
      'Explicit ADC mode requires FIREBASE_PROJECT_ID to match FRONTIER_VALIDATION_EXPECTED_PROJECT_ID'
    );
  }
  return {
    expectedProjectId,
    databaseId,
    authMode: 'EXPLICIT_ADC',
    knownSecrets,
  };
}

export function validateRealInfraConfig(env: NodeJS.ProcessEnv): ValidatedRealInfraConfig {
  const fsConfig = validateFirestoreOnlyConfig(env);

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

  // SEC-B3: Explicit confirmation that the WAL bucket is isolated to staging (safe for _health/ probe)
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
    MAX_WAL_SECRET_FILE_BYTES
  );
  const walSecretAccessKey = resolveEnvOrSecretFile(
    env,
    'FRONTIER_WAL_SECRET_ACCESS_KEY',
    'FRONTIER_WAL_SECRET_ACCESS_KEY_FILE',
    MAX_WAL_SECRET_FILE_BYTES
  );

  const worldId = buildValidatedWorldId(env.FRONTIER_VALIDATION_WORLD_PREFIX);
  const probeInstanceId = `frontier_validation_probe_${randomBytes(8).toString('hex')}`;

  // NEW-08: Strict numeric parsing (reject '0', negatives, NaN, out-of-range)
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

  return {
    ...fsConfig,
    knownSecrets: [...fsConfig.knownSecrets, walAccessKeyId, walSecretAccessKey],
    walEndpoint,
    walRegion: env.FRONTIER_WAL_REGION?.trim() || 'auto',
    walBucket,
    walAccessKeyId,
    walSecretAccessKey,
    walForcePathStyle: env.FRONTIER_WAL_FORCE_PATH_STYLE !== 'false',
    worldId,
    probeInstanceId,
    childTimeoutMs,
    firestoreWaitTimeoutMs,
    expectedCgroupLimitMiB,
  };
}

// ============================================================================
// Client-Side Wait Deadline Wrapper for Firestore Non-TX Calls (SEC-M6)
// ============================================================================

/**
 * Wraps an IFirestoreDatabase with explicit client-side wait deadlines on
 * getDoc / queryCollection / setDoc / updateDoc / deleteDoc.
 *
 * IMPORTANT HONESTY NOTE (SEC-M6):
 * Because `@google-cloud/firestore` does not accept an AbortSignal to cancel
 * an already-dispatched gRPC call on the wire, exceeding this deadline stops
 * the client from waiting indefinitely and rejects with `ClientWaitDeadlineError`
 * (absorbing any late rejection cleanly), WITHOUT claiming the remote RPC was
 * cancelled on the server.
 */
export class BoundedFirestoreAdapter implements IFirestoreDatabase {
  private readonly inner: IFirestoreDatabase;
  private readonly waitTimeoutMs: number;

  constructor(inner: IFirestoreDatabase, waitTimeoutMs: number) {
    this.inner = inner;
    this.waitTimeoutMs = waitTimeoutMs;
  }

  private async withWaitDeadline<T>(operation: string, promise: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let timedOut = false;

    promise.catch(() => {
      // Absorb late rejection after client wait deadline fired to avoid UnhandledPromiseRejection
    });

    try {
      return await new Promise<T>((resolvePromise, rejectPromise) => {
        timer = setTimeout(() => {
          timedOut = true;
          rejectPromise(new ClientWaitDeadlineError(operation, this.waitTimeoutMs));
        }, this.waitTimeoutMs);

        promise.then(
          (val) => {
            if (!timedOut) resolvePromise(val);
          },
          (err) => {
            if (!timedOut) rejectPromise(err);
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

  getDoc<T = Record<string, unknown>>(docPath: string): Promise<IDocumentSnapshot<T>> {
    return this.withWaitDeadline(`getDoc(${docPath})`, this.inner.getDoc<T>(docPath));
  }

  queryCollection<T = Record<string, unknown>>(
    collectionPath: string,
    filters: IQueryFilter[],
    orderBy?: IQueryOrder[],
    limit?: number
  ): Promise<IDocumentSnapshot<T>[]> {
    return this.withWaitDeadline(
      `queryCollection(${collectionPath})`,
      this.inner.queryCollection<T>(collectionPath, filters, orderBy, limit)
    );
  }

  setDoc<T extends Record<string, unknown>>(
    docPath: string,
    data: T,
    options?: { merge?: boolean }
  ): Promise<void> {
    return this.withWaitDeadline(`setDoc(${docPath})`, this.inner.setDoc(docPath, data, options));
  }

  updateDoc(docPath: string, data: Record<string, unknown>): Promise<void> {
    return this.withWaitDeadline(`updateDoc(${docPath})`, this.inner.updateDoc(docPath, data));
  }

  deleteDoc(docPath: string): Promise<void> {
    return this.withWaitDeadline(`deleteDoc(${docPath})`, this.inner.deleteDoc(docPath));
  }

  runSingleAttemptTransaction<TResult>(
    updateFunction: (tx: ITransaction) => Promise<TResult>,
    options?: { timeoutMs?: number }
  ): Promise<TResult> {
    return this.inner.runSingleAttemptTransaction(updateFunction, {
      timeoutMs: options?.timeoutMs ?? this.waitTimeoutMs,
    });
  }
}

// ============================================================================
// Cooperative Cancellation & In-Flight Coordination Controller (NEW-02)
// ============================================================================

export interface SettlementResult {
  readonly allSettled: boolean;
  readonly unsettledCount: number;
}

/**
 * Coordinates cooperative cancellation, immediate lease registration, and bounded
 * settlement of in-flight async operations before destructive cleanup runs (NEW-02).
 *
 * Honesty note: waiting for local Promises to settle does NOT cancel remote gRPC/HTTP
 * calls already dispatched on the wire; when `allSettled === false`, a second cleanup
 * verification sweep is executed and any residual remote-write uncertainty is reported.
 */
export class ValidationExecutionController {
  private interruptedSignal: NodeJS.Signals | null = null;
  private readonly inFlightOps = new Set<Promise<unknown>>();
  private readonly registeredLeases: ActiveLeaseHandle[] = [];

  getSignal(): NodeJS.Signals | null {
    return this.interruptedSignal;
  }

  isInterrupted(): boolean {
    return this.interruptedSignal !== null;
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
   * Acquires a lease while tracking the in-flight RPC and registering the returned
   * lease handle IMMEDIATELY in the same microtask before yielding to callers (zero window).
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
    if (this.inFlightOps.size === 0) {
      return { allSettled: true, unsettledCount: 0 };
    }
    const snapshot = [...this.inFlightOps];
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        Promise.allSettled(snapshot),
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
    const unsettledCount = this.inFlightOps.size;
    return { allSettled: unsettledCount === 0, unsettledCount };
  }
}

// ============================================================================
// Strict Prefix & Path Revalidation Guards for Destructive Cleanup (SEC-A2, SEC-A3, NEW-08)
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

export async function cleanupValidationResources(params: {
  worldId: string;
  db: IFirestoreDatabase;
  wal: IWalStorageClient;
  leaseManager: LeaseManager;
  activeLeases: readonly ActiveLeaseHandle[];
  probeInstanceId?: string;
  knownSecrets?: readonly (string | undefined)[];
  pageSize?: number;
}): Promise<CleanupResult> {
  const {
    worldId,
    db,
    wal,
    leaseManager,
    activeLeases,
    probeInstanceId,
    knownSecrets = [],
    pageSize = FIRESTORE_CLEANUP_PAGE_SIZE,
  } = params;
  const deletedR2Keys: string[] = [];
  const deletedFirestorePaths: string[] = [];
  const errors: string[] = [];

  if (!worldId.startsWith('frontier_validation_')) {
    return {
      ok: false,
      deletedR2Keys,
      deletedFirestorePaths,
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
      errors: [sanitizeError(err, knownSecrets)],
    };
  }

  // 1. Release any still-active leases gracefully (sanitizing any failure)
  for (const lease of activeLeases) {
    if (!lease.isLost()) {
      try {
        await leaseManager.releaseWorldLease(lease);
      } catch (err) {
        if (!(err instanceof LeaseLostError)) {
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
      errors.push(`R2 listPrefix(${prefix}) failed: ${sanitizeError(err, knownSecrets)}`);
      continue;
    }

    for (const obj of objs) {
      try {
        // SEC-A2: Mandatory strict prefix & traversal revalidation immediately before deleteObject
        assertKeyWithinValidationPrefix(worldId, prefix, obj.key);
        await wal.deleteObject(obj.key);
        deletedR2Keys.push(obj.key);
      } catch (err) {
        errors.push(`R2 deleteObject(${obj.key}) failed: ${sanitizeError(err, knownSecrets)}`);
      }
    }
  }

  // 2b. NEW-08: Clean any leftover `_health/probe_<probeInstanceId>_*.json` objects from THIS run only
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
          errors.push(`R2 health deleteObject(${obj.key}) failed: ${sanitizeError(err, knownSecrets)}`);
        }
      }
    } catch (err) {
      errors.push(`R2 health listPrefix failed: ${sanitizeError(err, knownSecrets)}`);
    }
  }

  // 3. Clean ONLY subcollection documents and header created under frontier_worlds/{worldId}
  //    using bounded pagination (NEW-08) so >250 docs are never left orphaned.
  const worldRoot = FrontierPaths.worldHeader(worldId);
  for (const subcol of VALIDATION_WORLD_SUBCOLLECTIONS) {
    const colPath = `${worldRoot}/${subcol}`;
    const attemptedInCol = new Set<string>();

    for (let page = 0; page < FIRESTORE_CLEANUP_MAX_PAGES; page++) {
      let docs: IDocumentSnapshot[];
      try {
        docs = await db.queryCollection(colPath, [], [], pageSize);
      } catch (err) {
        errors.push(`Firestore queryCollection(${colPath}) failed: ${sanitizeError(err, knownSecrets)}`);
        break;
      }

      if (docs.length === 0) {
        break;
      }

      let deletedThisPage = 0;
      for (const snap of docs) {
        const docPath = snap.path || `${colPath}/${snap.id}`;
        if (attemptedInCol.has(docPath)) {
          continue;
        }
        attemptedInCol.add(docPath);
        try {
          assertFirestoreDocWithinValidationWorld(worldId, docPath);
          await db.deleteDoc(docPath);
          deletedFirestorePaths.push(docPath);
          deletedThisPage += 1;
        } catch (err) {
          errors.push(`Firestore deleteDoc(${docPath}) failed: ${sanitizeError(err, knownSecrets)}`);
        }
      }

      // Stop if fewer than pageSize were returned or if no forward progress was possible (delete errors)
      if (docs.length < pageSize || deletedThisPage === 0) {
        break;
      }

      if (page === FIRESTORE_CLEANUP_MAX_PAGES - 1) {
        errors.push(
          `Firestore cleanup pagination cap reached on ${colPath} (${FIRESTORE_CLEANUP_MAX_PAGES} pages)`
        );
      }
    }
  }

  // Delete world header last, only after confirming it exists and its worldId matches exactly
  try {
    const headerSnap = await db.getDoc<FrontierWorldHeader>(worldRoot);
    if (headerSnap.exists) {
      const headerData = headerSnap.data();
      if (headerData && headerData.worldId !== worldId) {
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
    errors.push(`Firestore header cleanup (${worldRoot}) failed: ${sanitizeError(err, knownSecrets)}`);
  }

  return {
    ok: errors.length === 0,
    deletedR2Keys,
    deletedFirestorePaths,
    errors,
  };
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

/**
 * Builds a minimal allowlisted environment for the Firestore-only lease contention child.
 * Strips all WAL secrets/files and arbitrary host secrets, and forwards ONLY the selected
 * Firebase authentication source when `selectedAuthSource` is specified (NEW-03).
 */
export function buildChildAllowedEnv(
  parentEnv: NodeJS.ProcessEnv,
  selectedAuthSource?: FirebaseAuthSource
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
  if (!selectedAuthSource || selectedAuthSource === 'EXPLICIT_ADC') {
    forwardKey('FRONTIER_ALLOW_EXPLICIT_ADC');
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
// Real Container Memory & Swap Verification with /proc/self/cgroup Resolution (SEC-M3, NEW-04, NEW-08)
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

function normalizeCgroupSubpath(subpath: string): string | null {
  const trimmed = subpath.trim();
  if (!trimmed || trimmed === '/') return null;
  const cleaned = trimmed.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) return null;
  return cleaned;
}

/**
 * Resolves candidate cgroup v2 and v1 memory directories from `/proc/self/cgroup`,
 * falling back to standard container-namespaced roots (NEW-04, NEW-08).
 */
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

/**
 * Reads cgroup v2 `memory.swap.max` or cgroup v1 `memory.memsw.limit_in_bytes`,
 * resolving non-namespaced subpaths from `/proc/self/cgroup` before root fallbacks (NEW-04, NEW-08).
 */
export function readCgroupSwapLimitRaw(fsReader: TextFileReader = DefaultTextFileReader): string | null {
  const procSelfCgroup = fsReader.readText('/proc/self/cgroup');
  const { v2Dirs, v1MemoryDirs } = resolveCgroupCandidateDirsFromText(procSelfCgroup);

  for (const dir of v2Dirs) {
    const v2Swap = fsReader.readText(`${dir}/memory.swap.max`);
    if (v2Swap !== null && v2Swap.length > 0) {
      return v2Swap;
    }
  }

  for (const dir of v1MemoryDirs) {
    const v1Memsw = fsReader.readText(`${dir}/memory.memsw.limit_in_bytes`);
    if (v1Memsw !== null && v1Memsw.length > 0) {
      return v1Memsw;
    }
  }

  return null;
}

export function verifyContainerMemorySnapshot(
  memSnap: MemoryTelemetrySnapshot,
  options: {
    expectedLimitMiB: number;
    toleranceMiB?: number;
    swapMaxRaw: string | null;
    requireSwapDisabled?: boolean;
    requireExactBytes?: boolean;
  }
): MemoryVerificationResult {
  const toleranceMiB = options.toleranceMiB ?? 16;
  const requireSwapDisabled = options.requireSwapDisabled ?? true;
  const requireExactBytes = options.requireExactBytes ?? false;

  if (!memSnap.telemetryVerified || memSnap.limitMiB === null || memSnap.cgroupLimitBytes === null) {
    return {
      status: 'BLOCKED',
      reason:
        `Cannot verify real container memory limit (cgroupVersion=${memSnap.cgroupVersion}, ` +
        `telemetryVerified=${memSnap.telemetryVerified}, limitMiB=${String(memSnap.limitMiB)})`,
    };
  }

  const expectedBytes = options.expectedLimitMiB * MIB_BYTES;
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

  if (requireSwapDisabled) {
    if (options.swapMaxRaw === null) {
      return {
        status: 'BLOCKED',
        reason: 'Unable to confirm cgroup swap limit (neither memory.swap.max nor memory.memsw.limit_in_bytes readable)',
      };
    }
    const isV2Zero = options.swapMaxRaw === '0';
    const isV1EqualToRam =
      /^\d+$/.test(options.swapMaxRaw) &&
      Number(options.swapMaxRaw) === memSnap.cgroupLimitBytes;
    if (!isV2Zero && !isV1EqualToRam) {
      return {
        status: 'FAIL',
        reason:
          `Swap is not disabled in cgroup (swapLimitRaw=${options.swapMaxRaw}, ramLimitBytes=${memSnap.cgroupLimitBytes})`,
      };
    }
  }

  if (memSnap.events.oomKill > 0) {
    return {
      status: 'FAIL',
      reason: `Detected cgroup OOM kills during validation (oomKill=${memSnap.events.oomKill})`,
    };
  }

  if (memSnap.pressureState === 'EMERGENCY') {
    return {
      status: 'FAIL',
      reason: `Container memory monitor reported EMERGENCY pressure (${memSnap.totalAccountedMiB.toFixed(2)} MiB / ${memSnap.limitMiB.toFixed(2)} MiB)`,
    };
  }

  return {
    status: 'PASS',
    reason:
      `cgroup=${memSnap.cgroupVersion}, limit=${memSnap.cgroupLimitBytes}B (${memSnap.limitMiB.toFixed(2)} MiB), ` +
      `accounted=${memSnap.totalAccountedMiB.toFixed(2)} MiB, swapRaw=${options.swapMaxRaw ?? 'N/A'}, ` +
      `pressure=${memSnap.pressureState}, heapUsed=${(memSnap.heapUsedBytes / MIB_BYTES).toFixed(2)} MiB, ` +
      `rss=${memSnap.rssMiB.toFixed(2)} MiB`,
  };
}

// ============================================================================
// Adapter Initialization (Firestore-only for child vs Full for parent) — NEW-06 No-TOCTOU
// ============================================================================

function initFirebaseApp(config: ValidatedFirestoreConfig): App {
  if (getApps().length > 0) {
    return getApps()[0]!;
  }
  // NEW-06: For BOTH SERVICE_ACCOUNT_JSON and CREDENTIALS_FILE service accounts, pass the
  // already-validated parsed object directly to cert(...) so firebase-admin never re-reads disk.
  if (config.parsedServiceAccount) {
    return initializeApp({
      credential: cert(config.parsedServiceAccount),
      projectId: config.expectedProjectId,
    });
  }
  return initializeApp({
    projectId: config.expectedProjectId,
  });
}

function initFirestoreOnlyAdapters(config: ValidatedFirestoreConfig, waitTimeoutMs: number) {
  const app = initFirebaseApp(config);
  const rawFirestore = config.databaseId ? getFirestore(app, config.databaseId) : getFirestore(app);
  const db = new BoundedFirestoreAdapter(
    new FirebaseAdminFrontierAdapter(rawFirestore),
    waitTimeoutMs
  );
  const txRunner = new FrontierTransactionRunner(db);
  const leaseManager = new LeaseManager(db, txRunner);
  return { db, txRunner, leaseManager };
}

function initRealAdapters(config: ValidatedRealInfraConfig) {
  const { db, txRunner, leaseManager } = initFirestoreOnlyAdapters(
    config,
    config.firestoreWaitTimeoutMs
  );
  const wal = new S3WalStorageClient({
    endpoint: config.walEndpoint,
    region: config.walRegion,
    bucket: config.walBucket,
    accessKeyId: config.walAccessKeyId,
    secretAccessKey: config.walSecretAccessKey,
    forcePathStyle: config.walForcePathStyle,
  });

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
    // Unexpected: parent lease should have prevented acquisition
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
        // NEW-08: Never silently swallow lease release failures; emit sanitized diagnostic
        writeStderr(
          `CHILD_LEASE_RELEASE_ERROR:${sanitizeError(releaseErr, knownSecrets)}\n`
        );
      });
    }
  }
  return { handled: true, exitCode };
}

// ============================================================================
// Main Orchestrator with Pre-Network Cgroup Gate & Signal-Coordinated Cleanup
// ============================================================================

function printReportAndResolveExitCode(
  worldId: string | null,
  steps: readonly ValidationStepRecord[]
): number {
  console.log('\n--- FRONTIER REAL INFRASTRUCTURE VALIDATION REPORT ---');
  for (const s of steps) {
    console.log(`  [${s.status.padEnd(7)}] ${s.id} — ${s.label}${s.detail ? ` | ${s.detail}` : ''}`);
  }

  const hasFail = steps.some((s) => s.status === 'FAIL');
  const hasBlocked = steps.some((s) => s.status === 'BLOCKED');
  const hasNotRun = steps.some((s) => s.status === 'NOT RUN');

  let overall: ValidationStepStatus;
  let exitCode: number;
  if (hasFail) {
    overall = 'FAIL';
    exitCode = 1;
  } else if (hasBlocked || hasNotRun) {
    overall = 'BLOCKED';
    exitCode = 2;
  } else {
    overall = 'PASS';
    exitCode = 0;
  }

  console.log(
    `\n=== OVERALL REAL INFRASTRUCTURE VALIDATION: ${overall}` +
      `${worldId ? ` (worldId=${worldId})` : ''} ===\n`
  );
  return exitCode;
}

export async function main(): Promise<number> {
  const childCheck = await maybeRunChildLeaseCheck();
  if (childCheck.handled) {
    return childCheck.exitCode;
  }

  const steps: ValidationStepRecord[] = [
    { id: '1_preflight', label: 'Fail-closed staging config & worldId guard', status: 'NOT RUN', detail: '' },
    { id: '1b_memory_preflight', label: 'Pre-network cgroup 512 MiB exact & swap=0 gate', status: 'NOT RUN', detail: '' },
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
  try {
    config = validateRealInfraConfig(process.env);
    stepById('1_preflight').status = 'PASS';
    stepById('1_preflight').detail =
      `project=${config.expectedProjectId}, bucket=${config.walBucket}, auth=${config.authMode}, worldId=${config.worldId}`;
  } catch (err) {
    const isBlocked = err instanceof ValidationBlockedError;
    stepById('1_preflight').status = isBlocked ? 'BLOCKED' : 'FAIL';
    stepById('1_preflight').detail = sanitizeError(err, extractKnownEnvSecrets(process.env));
    return printReportAndResolveExitCode(null, steps);
  }

  // NEW-04: Verify exact 512 MiB cgroup limit & swap=0 BEFORE initializing Firebase/R2 or mutating cloud state
  const monitor = new ContainerMemoryMonitor({ isProduction: true });
  const preflightMemSnap = monitor.sample();
  const preflightMemCheck = verifyContainerMemorySnapshot(preflightMemSnap, {
    expectedLimitMiB: config.expectedCgroupLimitMiB,
    swapMaxRaw: readCgroupSwapLimitRaw(),
    requireSwapDisabled: true,
    requireExactBytes: true,
  });
  stepById('1b_memory_preflight').status = preflightMemCheck.status;
  stepById('1b_memory_preflight').detail = preflightMemCheck.reason;
  if (preflightMemCheck.status !== 'PASS') {
    return printReportAndResolveExitCode(null, steps);
  }

  console.log(
    `\n=== FRONTIER REAL INFRASTRUCTURE VALIDATION (worldId=${config.worldId}, project=${config.expectedProjectId}, bucket=${config.walBucket}) ===\n`
  );

  const adapters = initRealAdapters(config);
  const { db, wal, txRunner, leaseManager, intentQueue, mpService, barrier, reconciler } = adapters;
  const controller = new ValidationExecutionController();
  let activeChild: ChildProcess | null = null;
  let cleanupPromise: Promise<CleanupResult> | null = null;

  const executeCleanupSweep = (): Promise<CleanupResult> =>
    cleanupValidationResources({
      worldId: config.worldId,
      db,
      wal,
      leaseManager,
      activeLeases: controller.getActiveLeases(),
      probeInstanceId: config.probeInstanceId,
      knownSecrets: config.knownSecrets,
    });

  const runCleanupOnce = (options: { secondSweepIfNeeded?: boolean; unsettledCount?: number } = {}): Promise<CleanupResult> => {
    if (!cleanupPromise) {
      cleanupPromise = (async () => {
        const pass1 = await executeCleanupSweep();
        if (!options.secondSweepIfNeeded) {
          return pass1;
        }
        // NEW-02: Second verification sweep after interruption to catch any late-arriving writes
        const pass2 = await executeCleanupSweep();
        const combinedErrors = [...pass1.errors, ...pass2.errors];
        if ((options.unsettledCount ?? 0) > 0) {
          combinedErrors.push(
            `Signal cleanup ran with ${options.unsettledCount} unsettled local RPC(s); ` +
              `underlying SDK does not guarantee wire-level cancellation of remote writes`
          );
        }
        return {
          ok: combinedErrors.length === 0,
          deletedR2Keys: [...pass1.deletedR2Keys, ...pass2.deletedR2Keys],
          deletedFirestorePaths: [...pass1.deletedFirestorePaths, ...pass2.deletedFirestorePaths],
          errors: combinedErrors,
        };
      })();
    }
    return cleanupPromise;
  };

  const handleSignal = (signal: NodeJS.Signals) => {
    if (!controller.markInterrupted(signal)) return;
    console.error(`\n[SIGNAL] Received ${signal}: cancelling cooperatively, stopping child, and coordinating cleanup...`);
    if (activeChild && !activeChild.killed) {
      try {
        activeChild.kill('SIGTERM');
        setTimeout(() => {
          try {
            activeChild?.kill('SIGKILL');
          } catch {
            // Ignore
          }
        }, 1_000).unref();
      } catch {
        // Ignore
      }
    }

    void (async () => {
      const settlement = await controller.waitForInFlightSettlement(3_000);
      const res = await runCleanupOnce({
        secondSweepIfNeeded: true,
        unsettledCount: settlement.unsettledCount,
      });
      stepById('8_cleanup').status = res.ok ? 'PASS' : 'FAIL';
      stepById('8_cleanup').detail = res.ok
        ? `interrupted(${signal}) settled=${settlement.allSettled} cleaned r2=${res.deletedR2Keys.length}, fs=${res.deletedFirestorePaths.length}`
        : `interrupted(${signal}) cleanup errors: ${res.errors.join(' | ')}`;
    })()
      .catch((err) => {
        stepById('8_cleanup').status = 'FAIL';
        stepById('8_cleanup').detail = `interrupted(${signal}) unexpected cleanup failure: ${sanitizeError(
          err,
          config.knownSecrets
        )}`;
      })
      .finally(() => {
        printReportAndResolveExitCode(config.worldId, steps);
        process.exit(signal === 'SIGINT' ? 130 : 143);
      });
  };

  process.on('SIGINT', handleSignal);
  process.on('SIGTERM', handleSignal);

  let currentStepId = '2_wal_probe';
  try {
    // Step 2: Staging-isolated external WAL storage probe (SEC-B3)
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

    // Step 3: Real Firestore lease acquisition + recovery barrier + ALL 3 composite indexes (SEC-A6)
    currentStepId = '3_firestore_indexes';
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
    await controller.trackInFlight(barrier.completeRecoveryToReady(config.worldId, lease1));
    controller.assertNotInterrupted('3_firestore_indexes:indexes');

    // Index 1: wal_ops (status ASC, baseWorldRevision ASC, sequence ASC)
    await controller.trackInFlight(intentQueue.queryByStatus(config.worldId, 'WAL_READY'));
    // Index 2: applied_ops (walDeletedConfirmed ASC, appliedAtReadTimeMs ASC)
    await controller.trackInFlight(reconciler.reconcilePendingWalDeletions(config.worldId, lease1));
    // Index 3 (SEC-A6): applied_ops (walDeletedConfirmed ASC, worldRevisionAfter ASC)
    await controller.trackInFlight(
      db.queryCollection(
        FrontierPaths.appliedOpsCollection(config.worldId),
        [{ field: 'walDeletedConfirmed', op: '==', value: false }],
        [{ field: 'worldRevisionAfter', direction: 'asc' }],
        1
      )
    );
    await controller.trackInFlight(reconciler.advanceFloorAndPruneLedger(config.worldId, lease1));

    stepById('3_firestore_indexes').status = 'PASS';
    stepById('3_firestore_indexes').detail = 'All 3 composite indexes verified without FAILED_PRECONDITION';

    // Step 4: Cross-process lease contention with allowlisted env, bounded timeout & RAM pressure telemetry
    currentStepId = '4_cross_process_lease';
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
          activeChild = child;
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
    currentStepId = '5_live_and_multipart';
    controller.assertNotInterrupted('5_live_and_multipart:create');
    const engine1 = await controller.trackInFlight(
      FrontierWorldEngine.createWorld(
        { db, txRunner, walStorage: wal },
        lease1,
        { worldName: 'InfraValidation', seed: 'INFRA_VAL_SEED', preset: 'COMPACT' }
      )
    );
    await controller.trackInFlight(engine1.requestCleanChunkLoad(0, 0));
    controller.assertNotInterrupted('5_live_and_multipart:mutate');
    const mutRes = engine1.modifyChunkTerrain({ cx: 0, cy: 0 }, 'val_probe', {
      upsertMarkers: [{ markerId: 'm_val', kind: 'PROBE', localX: 256, localY: 512 }],
      setAttributes: { validated: true },
    });
    assert.equal(mutRes.accepted, true);
    const liveRes = await controller.trackInFlight(engine1.flushDirtyChunks(lease1));
    assert.equal(liveRes.flushedChunkKeys.length, 1);
    await controller.trackInFlight(leaseManager.releaseWorldLease(lease1));

    controller.assertNotInterrupted('5_live_and_multipart:multipart');
    const headerSnap = await controller.trackInFlight(
      db.getDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(config.worldId))
    );
    assert.ok(headerSnap.exists && headerSnap.data(), 'World header missing after LIVE flush');
    const headerAfterLive = headerSnap.data()!;
    // SEC-B1: >= 8 bytes randomness for manifestId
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

    const lease2 = await controller.acquireAndRegisterLease(
      () =>
        leaseManager.acquireWorldLease({
          worldId: config.worldId,
          hostInstanceId: `val_host2_${process.pid}_${randomBytes(4).toString('hex')}`,
          roomId: 'val_room_2',
        }),
      '5_live_and_multipart:acquire_lease2'
    );
    const rec = await controller.trackInFlight(barrier.completeRecoveryToReady(config.worldId, lease2));
    assert.equal(rec.status, 'READY');
    assert.equal(rec.appliedManifests, 1);

    const engine2 = await controller.trackInFlight(
      FrontierWorldEngine.openWorld({ db, txRunner, walStorage: wal }, config.worldId)
    );
    const c0 = await controller.trackInFlight(engine2.requestCleanChunkLoad(0, 0));
    const c1 = await controller.trackInFlight(engine2.requestCleanChunkLoad(1, 0));
    const c2 = await controller.trackInFlight(engine2.requestCleanChunkLoad(2, 0));
    assert.equal(c0?.overlay?.customAttributes.validated, true);
    assert.equal(c1?.overlay?.customAttributes.realMp, baseRev + 1);
    assert.equal(c2?.overlay?.customAttributes.realMp, baseRev + 2);

    stepById('5_live_and_multipart').status = 'PASS';
    stepById('5_live_and_multipart').detail = `manifest=${manifestId}, hardCap=${FRONTIER_WORLD_CONSTANTS.HARD_CAP_CHUNKS}`;

    // Step 6: Post-workload ContainerMemoryMonitor assertions (SEC-M3, NEW-04)
    currentStepId = '6_memory_cgroup';
    controller.assertNotInterrupted('6_memory_cgroup');
    const memSnap = monitor.sample();
    const memCheck = verifyContainerMemorySnapshot(memSnap, {
      expectedLimitMiB: config.expectedCgroupLimitMiB,
      swapMaxRaw: readCgroupSwapLimitRaw(),
      requireSwapDisabled: true,
      requireExactBytes: true,
    });
    stepById('6_memory_cgroup').status = memCheck.status;
    stepById('6_memory_cgroup').detail = memCheck.reason;

    // Step 7: Verify released lease cannot write
    currentStepId = '7_released_lease_fence';
    controller.assertNotInterrupted('7_released_lease_fence');
    await controller.trackInFlight(leaseManager.releaseWorldLease(lease2));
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
  } catch (err) {
    const step = stepById(currentStepId);
    if (step.status === 'NOT RUN') {
      step.status = err instanceof ValidationBlockedError ? 'BLOCKED' : 'FAIL';
      step.detail = sanitizeError(err, config.knownSecrets);
    }
  } finally {
    process.off('SIGINT', handleSignal);
    process.off('SIGTERM', handleSignal);

    // Step 8: Mandatory cleanup of R2, _health & Firestore validation resources; ANY error -> FAIL
    const settlement = await controller.waitForInFlightSettlement(2_000);
    const cleanup = await runCleanupOnce({
      secondSweepIfNeeded: controller.isInterrupted() || !settlement.allSettled,
      unsettledCount: settlement.unsettledCount,
    });
    stepById('8_cleanup').status = cleanup.ok ? 'PASS' : 'FAIL';
    stepById('8_cleanup').detail = cleanup.ok
      ? `deletedR2=${cleanup.deletedR2Keys.length}, deletedFirestore=${cleanup.deletedFirestorePaths.length}`
      : `CLEANUP FAILED (${cleanup.errors.length} error(s)): ${cleanup.errors.join(' | ')}`;
  }

  return printReportAndResolveExitCode(config.worldId, steps);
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
