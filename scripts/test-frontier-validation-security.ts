/**
 * GEOMETRIC ARENA: FRONTIER — Security Verification Suite for Real-Infra & 512 MiB Validation Scripts
 *
 * Runs 100% LOCALLY / OFFLINE with ZERO access to real Firebase, Cloudflare R2, S3, GCS, DNS, or Docker daemon.
 * Verifies SEC-C1..B3, NEW-01..NEW-08, and AUDIT2-H1..H5, M1..M3, L1 against the REAL exported
 * TypeScript functions and REAL sourced Bash functions (no toy re-implementations).
 *
 * Explicitly classifies every test by verification tier:
 *   - UNIT              : Pure in-process logic/guard assertions against real exports
 *   - EMULATED          : In-memory Firestore / WAL emulator execution
 *   - REAL BASH (MOCKED): Sources real `scripts/validate-frontier-512mib.sh` functions with mock CLI tools
 *   - CLI PLAN-ONLY     : Runs `validate-frontier-512mib.sh --print-plan-only` / real-infra CLI preflight
 *
 * Usage:
 *   npx tsx scripts/test-frontier-validation-security.ts
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  chmodSync,
  closeSync,
  constants as fsConstants,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HttpRequest, HttpResponse } from '@smithy/core/protocols';
import {
  FrontierPaths,
  FrontierTransactionRunner,
  InMemoryWalStorageClient,
  LeaseManager,
  MIB_BYTES,
  WalKeyBuilder,
  type ActiveLeaseHandle,
  type IFirestoreDatabase,
  type IWalStorageClient,
  type MemoryTelemetrySnapshot,
} from '../server/frontier/index.ts';
import { InMemoryFirestoreEmulator } from './frontier/InMemoryFirestoreEmulator.ts';
import {
  BoundedFirestoreAdapter,
  ClientWaitDeadlineError,
  MAX_CREDENTIALS_FILE_BYTES,
  PinnedNoRedirectS3HttpHandler,
  ValidationBlockedError,
  ValidationExecutionController,
  ValidationInterruptedError,
  assertFirestoreDocWithinValidationWorld,
  assertHealthProbeKeyWithinRun,
  assertKeyWithinValidationPrefix,
  buildChildAllowedEnv,
  buildValidatedWorldId,
  cleanupValidationResources,
  createHardenedS3Client,
  createPinnedHttpsAgent,
  extractKnownEnvSecrets,
  inspectCgroupMemoryAndSwap,
  isDisallowedEndpointHost,
  isDisallowedIpAddress,
  maybeRunChildLeaseCheck,
  parseStrictPositiveIntEnv,
  printReportAndResolveExitCode,
  readBoundedSecretFile,
  readCgroupSwapLimitRaw,
  resolveAndValidateEndpointDns,
  resolveCgroupCandidateDirsFromText,
  runBoundedChildProcess,
  runValidationLifecycle,
  sanitizeDiagnosticText,
  sanitizeError,
  validateFirestoreOnlyConfig,
  validateHttpsWalEndpoint,
  validateRealInfraConfig,
  verifyContainerMemorySnapshot,
  type SecretFileFsOps,
  type TextFileReader,
  type ValidationStepRecord,
} from './validate-frontier-real-infra.ts';

type TestTier =
  | 'UNIT'
  | 'EMULATED'
  | 'REAL BASH (MOCKED)'
  | 'CLI PLAN-ONLY'
  | 'UNIT + REAL BASH (MOCKED)'
  | 'UNIT + EMULATED';

interface TestCase {
  id: string;
  tier: TestTier;
  description: string;
  run: () => Promise<void> | void;
}

const VALID_DIGEST_IMAGE = `node:22-slim@sha256:${'a'.repeat(64)}`;

function makeValidSaJson(
  projectId = 'geometric-arena-staging',
  extra: Record<string, unknown> = {}
): string {
  return JSON.stringify({
    type: 'service_account',
    project_id: projectId,
    private_key_id: 'fake_key_id_123456',
    private_key: '-----BEGIN PRIVATE KEY-----\nFAKE_KEY_BODY_ABC123\n-----END PRIVATE KEY-----\n',
    client_email: `staging-validator@${projectId}.iam.gserviceaccount.com`,
    token_uri: 'https://oauth2.googleapis.com/token',
    ...extra,
  });
}

function buildValidStagingEnv(overrides: Partial<NodeJS.ProcessEnv> = {}): NodeJS.ProcessEnv {
  return {
    FRONTIER_ALLOW_REAL_INFRA_VALIDATION: 'true',
    FRONTIER_VALIDATION_EXPECTED_PROJECT_ID: 'geometric-arena-staging',
    FRONTIER_VALIDATION_EXPECTED_BUCKET: 'frontier-wal-staging',
    FRONTIER_WAL_STAGING_BUCKET_ISOLATED: 'true',
    FIREBASE_SERVICE_ACCOUNT_JSON: makeValidSaJson('geometric-arena-staging'),
    FIREBASE_PROJECT_ID: 'geometric-arena-staging',
    FRONTIER_WAL_ENDPOINT: 'https://staging-account.r2.cloudflarestorage.com',
    FRONTIER_WAL_BUCKET: 'frontier-wal-staging',
    FRONTIER_WAL_ACCESS_KEY_ID: 'AKIASTAGINGTESTKEY123',
    FRONTIER_WAL_SECRET_ACCESS_KEY: 'SuperSecretStagingWalKey_987654321',
    ...overrides,
  };
}

function makeMemorySnapshot(overrides: Partial<MemoryTelemetrySnapshot> = {}): MemoryTelemetrySnapshot {
  return {
    timestampMs: Date.now(),
    cgroupVersion: 'v2',
    telemetryVerified: true,
    eventsAvailable: true,
    cgroupCurrentBytes: 180 * MIB_BYTES,
    cgroupLimitBytes: 512 * MIB_BYTES,
    totalAccountedBytes: 180 * MIB_BYTES,
    totalAccountedMiB: 180,
    limitMiB: 512,
    usageRatio: 180 / 512,
    inactiveFileBytes: 10 * MIB_BYTES,
    pageCacheBytes: 12 * MIB_BYTES,
    anonBytes: 160 * MIB_BYTES,
    workingSetBytes: 170 * MIB_BYTES,
    workingSetMiB: 170,
    rssBytes: 175 * MIB_BYTES,
    rssMiB: 175,
    heapUsedBytes: 25 * MIB_BYTES,
    heapTotalBytes: 40 * MIB_BYTES,
    heapSizeLimitBytes: 256 * MIB_BYTES,
    externalBytes: 2 * MIB_BYTES,
    arrayBuffersBytes: 1 * MIB_BYTES,
    pressureState: 'OK',
    events: { high: 0, max: 0, oom: 0, oomKill: 0, failcnt: 0 },
    deltaEvents: { high: 0, max: 0, oom: 0, oomKill: 0, failcnt: 0 },
    ...overrides,
  };
}

function makeFakeReader(files: Record<string, string>): TextFileReader {
  return {
    readText(path: string): string | null {
      return Object.prototype.hasOwnProperty.call(files, path) ? files[path]!.trim() : null;
    },
  };
}

function makeStepsTemplate(): ValidationStepRecord[] {
  return [
    { id: '1_preflight', label: 'Preflight', status: 'PASS', detail: 'ok' },
    { id: '1b_memory_preflight', label: 'Mem preflight', status: 'PASS', detail: 'ok' },
    { id: '2_wal_probe', label: 'WAL probe', status: 'NOT RUN', detail: '' },
    { id: '3_firestore_indexes', label: 'Indexes', status: 'NOT RUN', detail: '' },
    { id: '8_cleanup', label: 'Cleanup', status: 'NOT RUN', detail: '' },
  ];
}

function runSourcedBash(
  scriptBody: string,
  env: NodeJS.ProcessEnv = {},
  timeoutMs: number = 10_000
) {
  return runBoundedChildProcess({
    command: 'bash',
    args: [
      '-c',
      `set -euo pipefail; FRONTIER_512MIB_LIB_ONLY=1 source scripts/validate-frontier-512mib.sh; ${scriptBody}`,
    ],
    env: {
      PATH: process.env.PATH,
      ...env,
    },
    timeoutMs,
  });
}

const TESTS: TestCase[] = [
  // ==========================================================================
  // SEC-T01 — AUDIT2-H1 & AUDIT2-L1: Strict Cgroup v2 / v1 / Hybrid & OOM Checks
  // ==========================================================================
  {
    id: 'SEC-T01',
    tier: 'UNIT',
    description:
      'AUDIT2-H1 & L1: Strict cgroup v2/v1 swap verification (8 mandatory cases + v1 oom_control + /proc/self/cgroup subpaths)',
    run: () => {
      const lim512 = 512 * MIB_BYTES; // 536870912

      // 1. v2 with memory.swap.max=0 -> PASS
      const v2ReaderOk = makeFakeReader({
        '/proc/self/cgroup': '0::/docker/abc123\n',
        '/sys/fs/cgroup/docker/abc123/memory.max': String(lim512),
        '/sys/fs/cgroup/docker/abc123/memory.swap.max': '0',
        '/sys/fs/cgroup/docker/abc123/memory.events': 'low 0\nhigh 0\nmax 0\noom 0\noom_kill 0\n',
      });
      const v2InfoOk = inspectCgroupMemoryAndSwap(v2ReaderOk);
      assert.equal(v2InfoOk.version, 'v2');
      assert.equal(v2InfoOk.swapLimitRaw, '0');
      assert.equal(readCgroupSwapLimitRaw(v2ReaderOk), '0');
      const r1 = verifyContainerMemorySnapshot(makeMemorySnapshot({ cgroupVersion: 'v2' }), {
        expectedLimitMiB: 512,
        swapMaxRaw: v2InfoOk.swapLimitRaw,
        cgroupInspection: v2InfoOk,
        requireSwapDisabled: true,
        requireExactBytes: true,
      });
      assert.equal(r1.status, 'PASS', r1.reason);

      // 2. v2 with memory.swap.max=536870912 and limit 536870912 -> FAIL (AUDIT2-H1 regression!)
      const v2Swap512Info = inspectCgroupMemoryAndSwap(
        makeFakeReader({
          '/proc/self/cgroup': '0::/\n',
          '/sys/fs/cgroup/memory.max': String(lim512),
          '/sys/fs/cgroup/memory.swap.max': String(lim512),
        })
      );
      const r2 = verifyContainerMemorySnapshot(makeMemorySnapshot({ cgroupVersion: 'v2' }), {
        expectedLimitMiB: 512,
        swapMaxRaw: String(lim512),
        cgroupInspection: v2Swap512Info,
        requireSwapDisabled: true,
        requireExactBytes: true,
      });
      assert.equal(r2.status, 'FAIL', 'v2 swap=536870912 MUST FAIL');
      assert.match(r2.reason, /cgroup v2 swap is not disabled/i);
      // Also verify directly without cgroupInspection
      const r2Direct = verifyContainerMemorySnapshot(makeMemorySnapshot({ cgroupVersion: 'v2' }), {
        expectedLimitMiB: 512,
        swapMaxRaw: String(lim512),
        requireSwapDisabled: true,
        requireExactBytes: true,
      });
      assert.equal(r2Direct.status, 'FAIL', 'Direct v2 swap=536870912 MUST FAIL');

      // 3. v2 with swap='max' -> FAIL
      const r3 = verifyContainerMemorySnapshot(makeMemorySnapshot({ cgroupVersion: 'v2' }), {
        expectedLimitMiB: 512,
        swapMaxRaw: 'max',
        requireSwapDisabled: true,
        requireExactBytes: true,
      });
      assert.equal(r3.status, 'FAIL');

      // 4. v1 with memory.limit_in_bytes and memory.memsw.limit_in_bytes equal -> PASS
      const v1OkReader = makeFakeReader({
        '/proc/self/cgroup': '4:memory:/docker/v1cid\n',
        '/sys/fs/cgroup/memory/docker/v1cid/memory.limit_in_bytes': String(lim512),
        '/sys/fs/cgroup/memory/docker/v1cid/memory.memsw.limit_in_bytes': String(lim512),
        '/sys/fs/cgroup/memory/docker/v1cid/memory.oom_control': 'oom_kill_disable 0\nunder_oom 0\noom_kill 0\n',
      });
      const v1OkInfo = inspectCgroupMemoryAndSwap(v1OkReader);
      assert.equal(v1OkInfo.version, 'v1');
      assert.equal(v1OkInfo.oomMetricAvailable, true);
      assert.equal(v1OkInfo.oomKillCount, 0);
      const r4 = verifyContainerMemorySnapshot(makeMemorySnapshot({ cgroupVersion: 'v1' }), {
        expectedLimitMiB: 512,
        swapMaxRaw: v1OkInfo.swapLimitRaw,
        cgroupInspection: v1OkInfo,
        requireSwapDisabled: true,
        requireExactBytes: true,
      });
      assert.equal(r4.status, 'PASS', r4.reason);

      // 5. v1 with memsw === '0' -> FAIL (AUDIT2-H1 regression!)
      const r5 = verifyContainerMemorySnapshot(makeMemorySnapshot({ cgroupVersion: 'v1' }), {
        expectedLimitMiB: 512,
        swapMaxRaw: '0',
        requireSwapDisabled: true,
        requireExactBytes: true,
      });
      assert.equal(r5.status, 'FAIL', 'v1 memsw=0 MUST FAIL');
      assert.match(r5.reason, /NOT valid swap-disabled/i);

      // 6. v1 with memsw > limit -> FAIL
      const r6 = verifyContainerMemorySnapshot(makeMemorySnapshot({ cgroupVersion: 'v1' }), {
        expectedLimitMiB: 512,
        swapMaxRaw: String(1024 * MIB_BYTES),
        requireSwapDisabled: true,
        requireExactBytes: true,
      });
      assert.equal(r6.status, 'FAIL');

      // 7. Ambiguous hybrid hierarchy (both v2 memory.max and v1 memory.limit_in_bytes) -> FAIL
      const hybridReader = makeFakeReader({
        '/proc/self/cgroup': '0::/\n4:memory:/\n',
        '/sys/fs/cgroup/memory.max': String(lim512),
        '/sys/fs/cgroup/memory.swap.max': '0',
        '/sys/fs/cgroup/memory/memory.limit_in_bytes': String(lim512),
        '/sys/fs/cgroup/memory/memory.memsw.limit_in_bytes': String(lim512),
      });
      const hybridInfo = inspectCgroupMemoryAndSwap(hybridReader);
      assert.equal(hybridInfo.version, 'hybrid_ambiguous');
      assert.equal(readCgroupSwapLimitRaw(hybridReader), null);
      const r7 = verifyContainerMemorySnapshot(makeMemorySnapshot({ cgroupVersion: 'v2' }), {
        expectedLimitMiB: 512,
        swapMaxRaw: '0',
        cgroupInspection: hybridInfo,
        requireSwapDisabled: true,
        requireExactBytes: true,
      });
      assert.equal(r7.status, 'FAIL');
      assert.match(r7.reason, /hybrid/i);

      // 8. Missing or malformed cgroup files -> FAIL (never PASS)
      const emptyInfo = inspectCgroupMemoryAndSwap(makeFakeReader({}));
      assert.equal(emptyInfo.version, 'none');
      const r8Missing = verifyContainerMemorySnapshot(makeMemorySnapshot({ cgroupVersion: 'v2' }), {
        expectedLimitMiB: 512,
        swapMaxRaw: null,
        cgroupInspection: emptyInfo,
        requireSwapDisabled: true,
        requireExactBytes: true,
      });
      assert.equal(r8Missing.status, 'FAIL');

      const malformedV2 = inspectCgroupMemoryAndSwap(
        makeFakeReader({
          '/sys/fs/cgroup/memory.max': 'not-a-number',
          '/sys/fs/cgroup/memory.swap.max': '0',
        })
      );
      const r8Malformed = verifyContainerMemorySnapshot(makeMemorySnapshot({ cgroupVersion: 'v2' }), {
        expectedLimitMiB: 512,
        swapMaxRaw: malformedV2.swapLimitRaw,
        cgroupInspection: malformedV2,
        requireSwapDisabled: true,
        requireExactBytes: true,
      });
      assert.equal(r8Malformed.status, 'FAIL');

      const r8UnknownVersion = verifyContainerMemorySnapshot(
        makeMemorySnapshot({ cgroupVersion: 'unavailable', telemetryVerified: false }),
        { expectedLimitMiB: 512, swapMaxRaw: '0', requireSwapDisabled: true, requireExactBytes: true }
      );
      assert.equal(r8UnknownVersion.status, 'FAIL');

      // AUDIT2-L1: cgroup v1 oom_kill > 0 -> FAIL; unavailable memory.oom_control -> explicit limitation
      const v1OomInfo = inspectCgroupMemoryAndSwap(
        makeFakeReader({
          '/sys/fs/cgroup/memory/memory.limit_in_bytes': String(lim512),
          '/sys/fs/cgroup/memory/memory.memsw.limit_in_bytes': String(lim512),
          '/sys/fs/cgroup/memory/memory.oom_control': 'oom_kill_disable 0\nunder_oom 0\noom_kill 2\n',
        })
      );
      const rV1Oom = verifyContainerMemorySnapshot(makeMemorySnapshot({ cgroupVersion: 'v1' }), {
        expectedLimitMiB: 512,
        swapMaxRaw: v1OomInfo.swapLimitRaw,
        cgroupInspection: v1OomInfo,
        requireSwapDisabled: true,
        requireExactBytes: true,
      });
      assert.equal(rV1Oom.status, 'FAIL');
      assert.match(rV1Oom.reason, /OOM kills/i);

      const v1NoOomCtrl = inspectCgroupMemoryAndSwap(
        makeFakeReader({
          '/sys/fs/cgroup/memory/memory.limit_in_bytes': String(lim512),
          '/sys/fs/cgroup/memory/memory.memsw.limit_in_bytes': String(lim512),
        })
      );
      const rV1NoOom = verifyContainerMemorySnapshot(makeMemorySnapshot({ cgroupVersion: 'v1' }), {
        expectedLimitMiB: 512,
        swapMaxRaw: v1NoOomCtrl.swapLimitRaw,
        cgroupInspection: v1NoOomCtrl,
        requireSwapDisabled: true,
        requireExactBytes: true,
      });
      assert.equal(rV1NoOom.status, 'PASS');
      assert.match(rV1NoOom.reason, /oomMetric=UNAVAILABLE\(v1\)/);

      // Subpath resolution traversal rejection
      const dirs = resolveCgroupCandidateDirsFromText('0::/../../etc\n4:memory:/../escape\n');
      assert.deepEqual(dirs.v2Dirs, ['/sys/fs/cgroup']);
      assert.deepEqual(dirs.v1MemoryDirs, ['/sys/fs/cgroup/memory']);
    },
  },

  // ==========================================================================
  // SEC-T02 — AUDIT2-H2 & AUDIT2-L1: Safe Credential File Reading (TS FD + Real Bash)
  // ==========================================================================
  {
    id: 'SEC-T02',
    tier: 'UNIT + REAL BASH (MOCKED)',
    description:
      'AUDIT2-H2 & L1: Symlink rejection, non-regular file rejection, TOCTOU growth detection, POSIX DAC owner-precedence, parent +x check, FD close in finally, and UTF-8 byte cap',
    run: async () => {
      const tmpDir = mkdtempSync(join(tmpdir(), 'frontier-sec-h2-'));
      const outsideDir = mkdtempSync(join(tmpdir(), 'frontier-sec-h2-out-'));
      try {
        const uid = process.getuid ? process.getuid() : 1000;
        const gid = process.getgid ? process.getgid() : 1000;
        const safeUid = uid === 0 ? 1000 : uid;
        const safeGid = gid === 0 ? 1000 : gid;

        const validFile = join(tmpDir, 'valid-sa.json');
        const symlinkToValid = join(tmpDir, 'link-to-valid.json');
        const outsideFile = join(outsideDir, 'outside-sa.json');
        const symlinkOutside = join(tmpDir, 'link-outside.json');
        const oversizedFile = join(tmpDir, 'oversized.json');
        const utf8OversizedFile = join(tmpDir, 'utf8-oversized.txt');
        const subDir = join(tmpDir, 'not-regular-dir');
        const ownerDeniedGroupReadFile = join(tmpDir, 'owner-denied-group-read.json');
        const noExecParentDir = join(tmpDir, 'no-exec-parent');
        const fileInNoExecParent = join(noExecParentDir, 'secret.json');

        writeFileSync(validFile, makeValidSaJson('geometric-arena-staging'), 'utf8');
        chmodSync(validFile, 0o600);
        symlinkSync(validFile, symlinkToValid);

        writeFileSync(outsideFile, makeValidSaJson('geometric-arena-staging'), 'utf8');
        chmodSync(outsideFile, 0o600);
        symlinkSync(outsideFile, symlinkOutside);

        writeFileSync(oversizedFile, 'x'.repeat(MAX_CREDENTIALS_FILE_BYTES + 16), 'utf8');
        chmodSync(oversizedFile, 0o600);

        // 10 multi-byte UTF-8 chars (€ = 3 bytes each -> 30 bytes > 20 bytes cap, even though .length === 10!)
        writeFileSync(utf8OversizedFile, '€'.repeat(10), 'utf8');
        chmodSync(utf8OversizedFile, 0o600);

        mkdirSync(subDir, { mode: 0o700 });

        // Owner lacks read (0), group HAS read (4) -> POSIX DAC MUST DENY owner!
        writeFileSync(ownerDeniedGroupReadFile, makeValidSaJson('geometric-arena-staging'), 'utf8');
        chmodSync(ownerDeniedGroupReadFile, 0o040);

        mkdirSync(noExecParentDir, { mode: 0o700 });
        writeFileSync(fileInNoExecParent, makeValidSaJson('geometric-arena-staging'), 'utf8');
        chmodSync(fileInNoExecParent, 0o600);

        // --- TypeScript FD-safe readBoundedSecretFile tests ---
        // 1. Regular file with proper permissions -> PASS
        const content = readBoundedSecretFile(validFile, MAX_CREDENTIALS_FILE_BYTES, 'TEST_VALID');
        assert.ok(content.includes('geometric-arena-staging'));

        // 2. Symlink to valid file -> REJECTED atomically via O_NOFOLLOW
        assert.throws(
          () => readBoundedSecretFile(symlinkToValid, MAX_CREDENTIALS_FILE_BYTES, 'TEST_SYMLINK_VALID'),
          (err: unknown) => err instanceof ValidationBlockedError && /symlink|O_NOFOLLOW/i.test(err.message)
        );

        // 3. Symlink to outside file -> REJECTED atomically via O_NOFOLLOW
        assert.throws(
          () => readBoundedSecretFile(symlinkOutside, MAX_CREDENTIALS_FILE_BYTES, 'TEST_SYMLINK_OUT'),
          ValidationBlockedError
        );

        // 4. Oversized file -> REJECTED (including UTF-8 byte cap < JS char length!)
        assert.throws(
          () => readBoundedSecretFile(oversizedFile, MAX_CREDENTIALS_FILE_BYTES, 'TEST_OVERSIZE'),
          ValidationBlockedError
        );
        assert.throws(
          () => readBoundedSecretFile(utf8OversizedFile, 20, 'TEST_UTF8_BYTES'),
          ValidationBlockedError
        );

        // 5. Non-regular file (directory, and mocked FIFO/socket) -> REJECTED
        assert.throws(
          () => readBoundedSecretFile(subDir, MAX_CREDENTIALS_FILE_BYTES, 'TEST_DIR'),
          ValidationBlockedError
        );
        let closedOnNonRegular = false;
        const nonRegularFsOps: SecretFileFsOps = {
          openSync: () => 99,
          fstatSync: () => ({ isFile: () => false, size: 128 }),
          readSync: () => 0,
          closeSync: (fd) => {
            if (fd === 99) closedOnNonRegular = true;
          },
          O_RDONLY: fsConstants.O_RDONLY,
          O_NOFOLLOW: fsConstants.O_NOFOLLOW,
        };
        assert.throws(
          () => readBoundedSecretFile('/fake/fifo', 1024, 'TEST_FIFO', nonRegularFsOps),
          ValidationBlockedError
        );
        assert.equal(closedOnNonRegular, true, 'FD MUST be closed when file is non-regular');

        // 6. File that grows past maxBytes DURING read (TOCTOU growth) + FD closed in finally!
        let closedOnGrowth = false;
        let readCalls = 0;
        const growingFsOps: SecretFileFsOps = {
          openSync: () => 77,
          fstatSync: () => ({ isFile: () => true, size: 10 }), // Initial stat says 10 bytes
          readSync: (_fd, buf, offset, length) => {
            readCalls += 1;
            const payload = Buffer.from('A'.repeat(Math.min(length, 15)));
            payload.copy(buf, offset);
            return payload.length;
          },
          closeSync: (fd) => {
            if (fd === 77) closedOnGrowth = true;
          },
          O_RDONLY: fsConstants.O_RDONLY,
          O_NOFOLLOW: fsConstants.O_NOFOLLOW,
        };
        assert.throws(
          () => readBoundedSecretFile('/fake/growing', 12, 'TEST_GROW', growingFsOps),
          (err: unknown) => err instanceof ValidationBlockedError && /grew beyond/i.test(err.message)
        );
        assert.ok(readCalls >= 1);
        assert.equal(closedOnGrowth, true, 'FD MUST be closed when file grows during read');

        // 9. FD closed on readSync error + fail closed when O_NOFOLLOW unavailable
        let closedOnReadErr = false;
        const readErrFsOps: SecretFileFsOps = {
          openSync: () => 88,
          fstatSync: () => ({ isFile: () => true, size: 10 }),
          readSync: () => {
            throw new Error('EIO simulated');
          },
          closeSync: (fd) => {
            if (fd === 88) closedOnReadErr = true;
          },
          O_RDONLY: fsConstants.O_RDONLY,
          O_NOFOLLOW: fsConstants.O_NOFOLLOW,
        };
        assert.throws(
          () => readBoundedSecretFile('/fake/eio', 1024, 'TEST_EIO', readErrFsOps),
          ValidationBlockedError
        );
        assert.equal(closedOnReadErr, true, 'FD MUST be closed on readSync exception');

        const noNofollowOps: SecretFileFsOps = {
          openSync,
          fstatSync,
          readSync,
          closeSync,
          O_RDONLY: fsConstants.O_RDONLY,
          O_NOFOLLOW: undefined,
        };
        assert.throws(
          () => readBoundedSecretFile(validFile, 1024, 'TEST_NO_NOFOLLOW', noNofollowOps),
          ValidationBlockedError
        );

        // --- REAL Bash sourced `validate_secret_file_for_container` & `check_posix_dac_access` tests ---
        const bashUidEnv = {
          CONTAINER_UID: String(safeUid),
          CONTAINER_GID: String(safeGid),
          FRONTIER_CONTAINER_UID: String(safeUid),
          FRONTIER_CONTAINER_GID: String(safeGid),
        };

        // Bash 1: Valid regular file -> PASS (only if current user matches safeUid)
        if (uid === safeUid) {
          const bashValid = await runSourcedBash(
            `validate_secret_file_for_container "${validFile}" 262144 "VALID_SA"`,
            bashUidEnv
          );
          assert.equal(bashValid.exitCode, 0, bashValid.stderr);
        }

        // Bash 2 & 3: Symlinks (valid target & outside target) -> BLOCKED (exit 2)
        for (const symPath of [symlinkToValid, symlinkOutside]) {
          const bashSym = await runSourcedBash(
            `validate_secret_file_for_container "${symPath}" 262144 "SYMLINK_SA"`,
            bashUidEnv
          );
          assert.equal(bashSym.exitCode, 2, `Expected symlink rejected: ${symPath}`);
          assert.match(bashSym.stderr, /must not be a symlink/i);
        }

        // Bash 4: Oversized file -> BLOCKED (exit 2)
        const bashOver = await runSourcedBash(
          `validate_secret_file_for_container "${oversizedFile}" 262144 "OVER_SA"`,
          bashUidEnv
        );
        assert.equal(bashOver.exitCode, 2);
        assert.match(bashOver.stderr, /exceeds maximum allowed size/i);

        // Bash 5: Non-regular file (directory) -> BLOCKED (exit 2)
        const bashDir = await runSourcedBash(
          `validate_secret_file_for_container "${subDir}" 262144 "DIR_SA"`,
          bashUidEnv
        );
        assert.equal(bashDir.exitCode, 2);
        assert.match(bashDir.stderr, /must be a regular file/i);

        // Bash 7: POSIX DAC owner precedence — owner=1000, group=1000, mode=0040 (owner denied, group allowed!)
        // Kernel MUST DENY UID 1000 (never fall through to group bit!)
        const bashOwnerPrecedence = await runSourcedBash(
          `if check_posix_dac_access 1000 1000 0040 1000 1000 read; then echo "WRONGLY_ALLOWED"; exit 1; else echo "CORRECTLY_DENIED"; fi`
        );
        assert.equal(bashOwnerPrecedence.exitCode, 0, bashOwnerPrecedence.stderr);
        assert.match(bashOwnerPrecedence.stdout, /CORRECTLY_DENIED/);

        // Also test on real file with mode 0040 (owner has no read, group has read) via validate_secret_file_for_container
        const bashRealOwnerDenied = await runSourcedBash(
          `validate_secret_file_for_container "${ownerDeniedGroupReadFile}" 262144 "OWNER_DENIED"`,
          {
            CONTAINER_UID: String(uid),
            CONTAINER_GID: String(gid),
            FRONTIER_CONTAINER_UID: String(uid),
            FRONTIER_CONTAINER_GID: String(gid),
          }
        );
        assert.equal(bashRealOwnerDenied.exitCode, 2, 'Owner with mode 0040 MUST be denied');

        // Bash 8: Parent directory without execute (+x) permission -> BLOCKED (exit 2)
        chmodSync(noExecParentDir, 0o600); // rw- only, NO +x traverse!
        try {
          const bashNoExecParent = await runSourcedBash(
            `check_parent_dirs_traversable "${fileInNoExecParent}" ${uid} ${gid} "NO_EXEC_PARENT"`
          );
          assert.equal(bashNoExecParent.exitCode, 2, 'Parent without +x MUST be blocked');
          assert.match(bashNoExecParent.stderr, /lacks execute \(\+x\) traverse permission/i);
        } finally {
          chmodSync(noExecParentDir, 0o700);
        }

        // Bash UTF-8 byte length check (AUDIT2-L1): 10 '€' chars = 30 bytes
        const bashBytes = await runSourcedBash(`utf8_byte_length '€€€€€€€€€€'`);
        assert.equal(bashBytes.exitCode, 0);
        assert.equal(bashBytes.stdout.trim(), '30');
      } finally {
        chmodSync(join(tmpDir, 'owner-denied-group-read.json'), 0o600);
        rmSync(tmpDir, { recursive: true, force: true });
        rmSync(outsideDir, { recursive: true, force: true });
      }
    },
  },

  // ==========================================================================
  // SEC-T03 — AUDIT2-H3: Strict SSRF, DNS Resolution Pinning & No-Redirect S3 Handler (20+ cases)
  // ==========================================================================
  {
    id: 'SEC-T03',
    tier: 'UNIT',
    description:
      'AUDIT2-H3: Strict HTTPS/port-443/path/query/fragment/R2/S3 endpoint validation, IPv4/IPv6/mapped-IPv6, mocked DNS pinning & 3xx redirect blocking (20 mandatory cases)',
    run: async () => {
      // 1. Valid R2 endpoint -> PASS
      assert.equal(
        validateHttpsWalEndpoint('https://acct123.r2.cloudflarestorage.com/'),
        'https://acct123.r2.cloudflarestorage.com'
      );
      assert.equal(
        validateHttpsWalEndpoint('https://a1b2c3d4e5f60718293a4b5c6d7e8f90.eu.r2.cloudflarestorage.com'),
        'https://a1b2c3d4e5f60718293a4b5c6d7e8f90.eu.r2.cloudflarestorage.com'
      );

      // 2. Valid strict AWS S3 & GCS endpoints -> PASS
      assert.equal(
        validateHttpsWalEndpoint('https://s3.us-east-1.amazonaws.com'),
        'https://s3.us-east-1.amazonaws.com'
      );
      assert.equal(
        validateHttpsWalEndpoint('https://s3.dualstack.eu-west-1.amazonaws.com:443'),
        'https://s3.dualstack.eu-west-1.amazonaws.com'
      );
      assert.equal(
        validateHttpsWalEndpoint('https://s3.amazonaws.com'),
        'https://s3.amazonaws.com'
      );
      assert.equal(
        validateHttpsWalEndpoint('https://storage.googleapis.com'),
        'https://storage.googleapis.com'
      );

      // Cases 3..16: All disallowed endpoints MUST throw ValidationBlockedError
      const disallowedEndpoints: Array<[string, string]> = [
        ['3: evil.amazonaws.com', 'https://evil.amazonaws.com'],
        ['3b: execute-api aws', 'https://abc.execute-api.us-east-1.amazonaws.com'],
        ['3c: fake R2 multi-dot', 'https://169.254.169.254.r2.cloudflarestorage.com'],
        ['3d: bare r2 domain', 'https://r2.cloudflarestorage.com'],
        ['3e: R2 lookalike', 'https://acct123.r2.cloudflarestorage.com.evil.com'],
        ['4: port 22', 'https://acct123.r2.cloudflarestorage.com:22'],
        ['5: port != 443', 'https://s3.us-east-1.amazonaws.com:8443'],
        ['6: userinfo', 'https://user:pass@acct123.r2.cloudflarestorage.com'],
        ['7a: unexpected path', 'https://acct123.r2.cloudflarestorage.com/mybucket'],
        ['7b: traversal path', 'https://acct123.r2.cloudflarestorage.com/../../bar'],
        ['8: query string', 'https://acct123.r2.cloudflarestorage.com/?x=1'],
        ['9: fragment', 'https://acct123.r2.cloudflarestorage.com/#frag'],
        ['10a: IPv4 loopback', 'https://127.0.0.1/'],
        ['10b: IPv4 integer loopback', 'https://2130706433/'],
        ['11a: IPv4 private 10/8', 'https://10.0.0.5/'],
        ['11b: IPv4 private 172.16/12', 'https://172.16.0.1/'],
        ['11c: IPv4 private 192.168/16', 'https://192.168.1.1/'],
        ['12: IPv4 link-local / IMDS', 'https://169.254.169.254/'],
        ['13: IPv6 loopback', 'https://[::1]/'],
        ['14a: IPv6 ULA fc00', 'https://[fc00::1]/'],
        ['14b: IPv6 ULA fd00', 'https://[fd12:3456:789a::1]/'],
        ['15: IPv6 link-local', 'https://[fe80::1]/'],
        ['16a: IPv4-mapped IPv6 IMDS', 'https://[::ffff:169.254.169.254]/'],
        ['16b: IPv4-mapped IPv6 hex', 'https://[::ffff:a9fe:a9fe]/'],
        ['HTTP scheme', 'http://acct123.r2.cloudflarestorage.com'],
        ['metadata.google.internal', 'https://metadata.google.internal/'],
        ['localhost.', 'https://localhost./'],
      ];
      for (const [label, badUrl] of disallowedEndpoints) {
        assert.throws(
          () => validateHttpsWalEndpoint(badUrl),
          ValidationBlockedError,
          `Expected BLOCKED for case [${label}]: ${badUrl}`
        );
      }

      // Custom host allowlist rejects wildcards & IPs, accepts exact public DNS host
      assert.equal(
        validateHttpsWalEndpoint('https://s3.staging.example.com', 's3.staging.example.com'),
        'https://s3.staging.example.com'
      );
      assert.throws(
        () => validateHttpsWalEndpoint('https://evil.example.com', '*.example.com'),
        ValidationBlockedError
      );
      assert.equal(isDisallowedIpAddress('104.18.1.1'), false);
      assert.equal(isDisallowedIpAddress('2606:4700:4700::1111'), false);
      assert.equal(isDisallowedIpAddress('::ffff:169.254.169.254'), true);
      assert.equal(isDisallowedEndpointHost('fe80::1%eth0'), true);

      // --- Mocked DNS Resolution & Pinning tests (ZERO real DNS queries!) ---
      // Valid public A + AAAA records -> PASS
      const okPinned = await resolveAndValidateEndpointDns(
        'https://acct123.r2.cloudflarestorage.com',
        async () => [
          { address: '104.18.1.1', family: 4 },
          { address: '2606:4700:4700::1111', family: 6 },
        ]
      );
      assert.equal(okPinned.hostname, 'acct123.r2.cloudflarestorage.com');
      assert.equal(okPinned.addresses.length, 2);

      // 17. DNS returning 1 public IP + 1 private/disallowed IP -> BLOCKED!
      await assert.rejects(
        () =>
          resolveAndValidateEndpointDns('https://acct123.r2.cloudflarestorage.com', async () => [
            { address: '104.18.1.1', family: 4 },
            { address: '10.0.0.42', family: 4 },
          ]),
        ValidationBlockedError
      );
      await assert.rejects(
        () =>
          resolveAndValidateEndpointDns('https://acct123.r2.cloudflarestorage.com', async () => [
            { address: '2606:4700:4700::1111', family: 6 },
            { address: '::ffff:169.254.169.254', family: 6 },
          ]),
        ValidationBlockedError
      );

      // 18. DNS returning zero records -> BLOCKED!
      await assert.rejects(
        () => resolveAndValidateEndpointDns('https://acct123.r2.cloudflarestorage.com', async () => []),
        ValidationBlockedError
      );

      // 19. DNS lookup error -> BLOCKED!
      await assert.rejects(
        () =>
          resolveAndValidateEndpointDns('https://acct123.r2.cloudflarestorage.com', async () => {
            throw new Error('ENOTFOUND simulated');
          }),
        ValidationBlockedError
      );

      // Verify createPinnedHttpsAgent pins ONLY validated IP and rejects mismatched hostnames
      const agent = createPinnedHttpsAgent(okPinned);
      const customLookup = agent.options.lookup as unknown as (
        host: string,
        opts: { all?: boolean; family?: number },
        cb: (err: Error | null, addr: unknown, fam?: number) => void
      ) => void;
      assert.equal(typeof customLookup, 'function');

      await new Promise<void>((res, rej) => {
        customLookup('acct123.r2.cloudflarestorage.com', { all: false }, (err, addr, fam) => {
          if (err) return rej(err);
          assert.equal(addr, '104.18.1.1');
          assert.equal(fam, 4);
          res();
        });
      });
      await new Promise<void>((res, rej) => {
        customLookup('evil.amazonaws.com', { all: false }, (err) => {
          if (!err) return rej(new Error('Expected pinned lookup to reject unauthorized host'));
          assert.ok(err instanceof ValidationBlockedError);
          res();
        });
      });

      // 20. HTTP Redirect (301/302/307) & unauthorized host request -> BLOCKED in PinnedNoRedirectS3HttpHandler!
      const redirectHandler = new PinnedNoRedirectS3HttpHandler(okPinned, {
        delegateHandle: async () => ({
          response: {
            statusCode: 307,
            headers: { location: 'https://169.254.169.254/latest/meta-data/' },
          } as unknown as HttpResponse,
        }),
      });
      const validReq = {
        protocol: 'https:',
        hostname: 'acct123.r2.cloudflarestorage.com',
        port: 443,
        method: 'GET',
        path: '/bucket/key',
        headers: {},
      } as unknown as HttpRequest;

      await assert.rejects(
        () => redirectHandler.handle(validReq),
        (err: unknown) => err instanceof ValidationBlockedError && /blocked HTTP redirect \(307\)/i.test(err.message)
      );

      // Cross-host request before transport -> BLOCKED immediately
      const crossHostReq = {
        ...validReq,
        hostname: 'evil.amazonaws.com',
      } as unknown as HttpRequest;
      await assert.rejects(
        () => redirectHandler.handle(crossHostReq),
        (err: unknown) => err instanceof ValidationBlockedError && /unauthorized host/i.test(err.message)
      );

      // Non-443 port request -> BLOCKED immediately
      const badPortReq = {
        ...validReq,
        port: 8443,
      } as unknown as HttpRequest;
      await assert.rejects(() => redirectHandler.handle(badPortReq), ValidationBlockedError);

      // 200 OK to pinned host -> PASS
      const okHandler = new PinnedNoRedirectS3HttpHandler(okPinned, {
        delegateHandle: async () => ({
          response: { statusCode: 200, headers: {} } as unknown as HttpResponse,
        }),
      });
      const okRes = await okHandler.handle(validReq);
      assert.equal(okRes.response.statusCode, 200);
    },
  },

  // ==========================================================================
  // SEC-T04 — AUDIT2-H4: Strict Google/Firebase Service-Account-Only Policy (10 mandatory cases)
  // ==========================================================================
  {
    id: 'SEC-T04',
    tier: 'UNIT',
    description:
      'AUDIT2-H4: Strict service_account in-memory validation; rejects authorized_user, external_account, credential_source.url, token_url, untrusted token_uri, and unverifiable ADC (10 mandatory cases)',
    run: () => {
      const tmpDir = mkdtempSync(join(tmpdir(), 'frontier-sec-h4-'));
      try {
        const writeCred = (name: string, content: string): string => {
          const p = join(tmpDir, name);
          writeFileSync(p, content, 'utf8');
          chmodSync(p, 0o600);
          return p;
        };

        const validSaPath = writeCred('valid-sa.json', makeValidSaJson('geometric-arena-staging'));
        const malformedPath = writeCred('malformed.json', '{"private_key":"SECRET_SHOULD_NOT_LEAK_999"');
        const authorizedUserPath = writeCred(
          'authorized-user.json',
          JSON.stringify({
            type: 'authorized_user',
            client_id: '1234.apps.googleusercontent.com',
            client_secret: 'USER_CLIENT_SECRET_XYZ',
            refresh_token: 'USER_REFRESH_TOKEN_XYZ',
            quota_project_id: 'geometric-arena-staging',
          })
        );
        const externalAccountPath = writeCred(
          'external-account.json',
          JSON.stringify({
            type: 'external_account',
            audience: '//iam.googleapis.com/projects/123/locations/global/workloadIdentityPools/p/providers/pr',
            subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
            token_url: 'https://sts.googleapis.com/v1/token',
            credential_source: { url: 'http://169.254.169.254/latest/meta-data/' },
            quota_project_id: 'geometric-arena-staging',
          })
        );
        const badCredSourcePath = writeCred(
          'bad-cred-source.json',
          makeValidSaJson('geometric-arena-staging', {
            credential_source: { url: 'https://attacker.example/steal-token' },
          })
        );
        const badTokenUrlPath = writeCred(
          'bad-token-url.json',
          makeValidSaJson('geometric-arena-staging', {
            token_url: 'https://attacker.example/oauth/token',
          })
        );
        const badTokenUriPath = writeCred(
          'bad-token-uri.json',
          makeValidSaJson('geometric-arena-staging', {
            token_uri: 'https://attacker.example/oauth/token',
          })
        );
        const wrongProjectPath = writeCred('wrong-project.json', makeValidSaJson('geometric-arena-prod'));
        const unverifiableIdentityPath = writeCred(
          'bad-identity.json',
          makeValidSaJson('geometric-arena-staging', {
            client_email: 'personal-user@gmail.com',
          })
        );

        // 1. Valid service_account JSON in memory (inline & via FD-safe file) -> PASS
        const inlineCfg = validateFirestoreOnlyConfig(buildValidStagingEnv());
        assert.equal(inlineCfg.authMode, 'SERVICE_ACCOUNT_JSON');
        assert.equal(inlineCfg.parsedServiceAccount.project_id, 'geometric-arena-staging');
        assert.equal(
          inlineCfg.verifiedPrincipalEmail,
          'staging-validator@geometric-arena-staging.iam.gserviceaccount.com'
        );

        const fileCfg = validateFirestoreOnlyConfig(
          buildValidStagingEnv({
            FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
            GOOGLE_APPLICATION_CREDENTIALS: validSaPath,
          })
        );
        assert.equal(fileCfg.authMode, 'CREDENTIALS_FILE');
        assert.equal(fileCfg.parsedServiceAccount.project_id, 'geometric-arena-staging');

        // 2. Malformed service_account JSON -> BLOCKED & zero secret leakage
        let errMsg = '';
        try {
          validateFirestoreOnlyConfig(
            buildValidStagingEnv({
              FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
              GOOGLE_APPLICATION_CREDENTIALS: malformedPath,
            })
          );
          assert.fail('Expected malformed JSON to throw');
        } catch (err) {
          assert.ok(err instanceof ValidationBlockedError);
          errMsg = sanitizeError(err);
        }
        assert.ok(!errMsg.includes('SECRET_SHOULD_NOT_LEAK_999'));

        // 3. authorized_user -> REJECTED
        assert.throws(
          () =>
            validateFirestoreOnlyConfig(
              buildValidStagingEnv({
                FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
                GOOGLE_APPLICATION_CREDENTIALS: authorizedUserPath,
              })
            ),
          (err: unknown) => err instanceof ValidationBlockedError && /authorized_user/i.test(err.message)
        );

        // 4. external_account -> REJECTED
        assert.throws(
          () =>
            validateFirestoreOnlyConfig(
              buildValidStagingEnv({
                FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
                GOOGLE_APPLICATION_CREDENTIALS: externalAccountPath,
              })
            ),
          ValidationBlockedError
        );

        // 5. Malicious credential_source.url -> REJECTED
        assert.throws(
          () =>
            validateFirestoreOnlyConfig(
              buildValidStagingEnv({
                FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
                GOOGLE_APPLICATION_CREDENTIALS: badCredSourcePath,
              })
            ),
          (err: unknown) => err instanceof ValidationBlockedError && /credential_source/i.test(err.message)
        );

        // 6. Malicious token_url & untrusted token_uri -> REJECTED
        assert.throws(
          () =>
            validateFirestoreOnlyConfig(
              buildValidStagingEnv({
                FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
                GOOGLE_APPLICATION_CREDENTIALS: badTokenUrlPath,
              })
            ),
          (err: unknown) => err instanceof ValidationBlockedError && /token_url/i.test(err.message)
        );
        assert.throws(
          () =>
            validateFirestoreOnlyConfig(
              buildValidStagingEnv({
                FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
                GOOGLE_APPLICATION_CREDENTIALS: badTokenUriPath,
              })
            ),
          (err: unknown) => err instanceof ValidationBlockedError && /token_uri/i.test(err.message)
        );

        // 7. Implicit ADC & EXPLICIT_ADC (unverifiable identity) -> BLOCKED!
        assert.throws(
          () =>
            validateFirestoreOnlyConfig(
              buildValidStagingEnv({
                FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
                GOOGLE_APPLICATION_CREDENTIALS: undefined,
                FRONTIER_ALLOW_EXPLICIT_ADC: 'true',
                FIREBASE_PROJECT_ID: 'geometric-arena-staging',
              })
            ),
          (err: unknown) => err instanceof ValidationBlockedError && /EXPLICIT_ADC/i.test(err.message)
        );
        assert.throws(
          () =>
            validateFirestoreOnlyConfig(
              buildValidStagingEnv({
                FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
                GOOGLE_APPLICATION_CREDENTIALS: undefined,
                FRONTIER_ALLOW_EXPLICIT_ADC: 'true',
                FRONTIER_FIREBASE_AUTH_SOURCE: 'EXPLICIT_ADC',
                FIREBASE_PROJECT_ID: 'geometric-arena-staging',
              })
            ),
          ValidationBlockedError
        );

        // 8. Project different from expected -> BLOCKED
        assert.throws(
          () =>
            validateFirestoreOnlyConfig(
              buildValidStagingEnv({
                FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
                GOOGLE_APPLICATION_CREDENTIALS: wrongProjectPath,
              })
            ),
          ValidationBlockedError
        );

        // 9. Unverifiable identity (non-service-account email / invalid private_key) -> BLOCKED
        assert.throws(
          () =>
            validateFirestoreOnlyConfig(
              buildValidStagingEnv({
                FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
                GOOGLE_APPLICATION_CREDENTIALS: unverifiableIdentityPath,
              })
            ),
          ValidationBlockedError
        );
        assert.throws(
          () =>
            validateFirestoreOnlyConfig(
              buildValidStagingEnv({
                FIREBASE_SERVICE_ACCOUNT_JSON: makeValidSaJson('geometric-arena-staging', {
                  private_key: 'not-a-pem-key',
                }),
              })
            ),
          ValidationBlockedError
        );

        // 10. Absence of credentials -> BLOCKED
        assert.throws(
          () =>
            validateFirestoreOnlyConfig(
              buildValidStagingEnv({
                FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
                GOOGLE_APPLICATION_CREDENTIALS: undefined,
              })
            ),
          ValidationBlockedError
        );
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  },

  // ==========================================================================
  // SEC-T05 — AUDIT2-H5: Signals, Raw RPC Timeout Accounting, Single-Flow Lifecycle & Cleanup (13 cases)
  // ==========================================================================
  {
    id: 'SEC-T05',
    tier: 'UNIT + EMULATED',
    description:
      'AUDIT2-H5: Unified lifecycle for SIGINT/SIGTERM/double-signal, orphan RPC tracking in BoundedFirestoreAdapter, real-delay Pass 2 cleanup, lease release errors, slow child termination, and zero false PASS (13 mandatory cases)',
    run: async () => {
      const worldId = 'frontier_validation_1700000000005_aabbccddeeff0011';
      const noopCleanup = async () => ({
        ok: true,
        deletedR2Keys: [] as string[],
        deletedFirestorePaths: [] as string[],
        failedItems: [] as string[],
        errors: [] as string[],
      });

      // 1. SIGINT during an operation -> single flow, Pass 2 with real delay, exitCode=130, NEVER PASS
      {
        const controller = new ValidationExecutionController();
        const steps = makeStepsTemplate();
        let emitSignal: ((sig: NodeJS.Signals) => void) | null = null;
        const sweepTimestamps: number[] = [];
        let secondMutationRan = false;

        const res = await runValidationLifecycle({
          worldId,
          steps,
          controller,
          knownSecrets: [],
          settlementWaitMs: 200,
          secondSweepDelayMs: 60,
          log: () => {},
          logError: () => {},
          registerSignals: (handler) => {
            emitSignal = handler;
            return () => {
              emitSignal = null;
            };
          },
          executeCleanupSweep: async () => {
            sweepTimestamps.push(Date.now());
            return noopCleanup();
          },
          executeWorkload: async ({ setCurrentStepId }) => {
            setCurrentStepId('2_wal_probe');
            controller.assertNotInterrupted('mutation_1');
            emitSignal?.('SIGINT');
            // 9. Interruption between two sequential mutations -> second mutation MUST NOT run!
            controller.assertNotInterrupted('mutation_2');
            secondMutationRan = true;
          },
        });

        assert.equal(secondMutationRan, false, 'Second mutation must NOT run after SIGINT');
        assert.equal(res.interruptedSignal, 'SIGINT');
        assert.equal(res.exitCode, 130);
        assert.notEqual(res.overall, 'PASS');
        assert.equal(res.cleanupSweepCount, 2, 'Interrupted lifecycle must perform 2 cleanup sweeps');
        assert.ok(
          sweepTimestamps[1]! - sweepTimestamps[0]! >= 45,
          `Expected real delay before Pass 2 (got ${sweepTimestamps[1]! - sweepTimestamps[0]!}ms)`
        );
      }

      // 2 & 3. SIGTERM + consecutive second signal (SIGINT) -> idempotent, exitCode=143, NEVER PASS
      {
        const controller = new ValidationExecutionController();
        const steps = makeStepsTemplate();
        let emitSignal: ((sig: NodeJS.Signals) => void) | null = null;
        let sweepCalls = 0;

        const res = await runValidationLifecycle({
          worldId,
          steps,
          controller,
          knownSecrets: [],
          settlementWaitMs: 100,
          secondSweepDelayMs: 30,
          log: () => {},
          logError: () => {},
          registerSignals: (handler) => {
            emitSignal = handler;
            return () => {};
          },
          executeCleanupSweep: async () => {
            sweepCalls += 1;
            return noopCleanup();
          },
          executeWorkload: async () => {
            emitSignal?.('SIGTERM');
            emitSignal?.('SIGINT'); // Second consecutive signal MUST be ignored
            controller.assertNotInterrupted('post_double_sig');
          },
        });

        assert.equal(res.interruptedSignal, 'SIGTERM');
        assert.equal(res.exitCode, 143);
        assert.notEqual(res.overall, 'PASS');
        assert.equal(sweepCalls, 2);
      }

      // 5 & 12. RPC exceeding BoundedFirestoreAdapter timeout and STILL pending -> stays in pendingRawRpcs, NEVER PASS!
      {
        const controller = new ValidationExecutionController();
        const steps = makeStepsTemplate();
        let resolveStuckRpc!: () => void;
        const stuckRawPromise = new Promise<void>((resolve) => {
          resolveStuckRpc = resolve;
        });

        const fakeInnerDb = {
          setDoc: () => stuckRawPromise,
        } as unknown as IFirestoreDatabase;
        const boundedDb = new BoundedFirestoreAdapter(fakeInnerDb, 40, controller);

        const res = await runValidationLifecycle({
          worldId,
          steps,
          controller,
          knownSecrets: [],
          settlementWaitMs: 60,
          secondSweepDelayMs: 40,
          log: () => {},
          logError: () => {},
          registerSignals: () => () => {},
          executeCleanupSweep: noopCleanup,
          executeWorkload: async ({ setCurrentStepId }) => {
            setCurrentStepId('2_wal_probe');
            await assert.rejects(
              () => controller.trackInFlight(boundedDb.setDoc('frontier_worlds/x', { a: 1 })),
              ClientWaitDeadlineError
            );
            // Even after ClientWaitDeadlineError, raw RPC MUST still be accounted for!
            assert.equal(controller.getPendingRawRpcCount(), 1);
            assert.equal(controller.getTimedOutUnsettledCount(), 1);
          },
        });

        assert.equal(res.finalUnsettledCount, 1);
        assert.equal(res.overall, 'FAIL', 'Pending raw RPC MUST prevent PASS');
        assert.equal(res.exitCode, 1);
        assert.equal(steps.find((s) => s.id === '8_cleanup')?.status, 'FAIL');
        assert.equal(res.cleanup.ok, false);

        // Clean up the hanging promise so event loop exits cleanly
        resolveStuckRpc();
        await Promise.resolve();
      }

      // 6. RPC that finishes AFTER timeout -> counted as late-settled, triggers Pass 2, NEVER PASS!
      {
        const controller = new ValidationExecutionController();
        const steps = makeStepsTemplate();
        const lateRawPromise = new Promise<void>((resolve) => {
          setTimeout(resolve, 90);
        });
        const fakeInnerDb = {
          setDoc: () => lateRawPromise,
        } as unknown as IFirestoreDatabase;
        const boundedDb = new BoundedFirestoreAdapter(fakeInnerDb, 30, controller);

        const res = await runValidationLifecycle({
          worldId,
          steps,
          controller,
          knownSecrets: [],
          settlementWaitMs: 250,
          secondSweepDelayMs: 40,
          log: () => {},
          logError: () => {},
          registerSignals: () => () => {},
          executeCleanupSweep: noopCleanup,
          executeWorkload: async () => {
            await assert.rejects(
              () => boundedDb.setDoc('frontier_worlds/x', { late: true }),
              ClientWaitDeadlineError
            );
          },
        });

        assert.equal(controller.getLateSettledAfterTimeoutCount(), 1);
        assert.equal(res.cleanupSweepCount, 2);
        assert.equal(res.cleanup.ok, false, 'Post-timeout cleanup must record non-cancellation uncertainty');
        assert.notEqual(res.overall, 'PASS');
      }

      // 7. Operation failing during cleanup -> cleanup.ok=false, 8_cleanup=FAIL, overall=FAIL
      {
        const controller = new ValidationExecutionController();
        const steps = makeStepsTemplate();
        const res = await runValidationLifecycle({
          worldId,
          steps,
          controller,
          knownSecrets: [],
          settlementWaitMs: 50,
          secondSweepDelayMs: 20,
          log: () => {},
          logError: () => {},
          registerSignals: () => () => {},
          executeCleanupSweep: async () => ({
            ok: false,
            deletedR2Keys: [],
            deletedFirestorePaths: [],
            failedItems: ['r2:pending/x'],
            errors: ['Simulated R2 delete error'],
          }),
          executeWorkload: async () => {
            steps.find((s) => s.id === '2_wal_probe')!.status = 'PASS';
            steps.find((s) => s.id === '3_firestore_indexes')!.status = 'PASS';
          },
        });

        assert.equal(res.overall, 'FAIL');
        assert.equal(res.exitCode, 1);
        assert.equal(steps.find((s) => s.id === '8_cleanup')?.status, 'FAIL');
      }

      // 8. Lease release failure in cleanupValidationResources AND CHILD_LEASE_RELEASE_ERROR in maybeRunChildLeaseCheck
      {
        const emu = new InMemoryFirestoreEmulator();
        const wal = new InMemoryWalStorageClient();
        const failingLease = {
          roomId: 'room_stuck',
          worldId,
          epoch: 1,
          isLost: () => false,
        } as unknown as ActiveLeaseHandle;
        const failingLeaseManager = {
          releaseWorldLease: async () => {
            throw new Error('Firestore UNAVAILABLE during release');
          },
        };

        // 4. Cleanup idempotency: invoking cleanupValidationResources twice stays safe & always reports failure
        const c1 = await cleanupValidationResources({
          worldId,
          db: emu,
          wal,
          leaseManager: failingLeaseManager,
          activeLeases: [failingLease],
        });
        const c2 = await cleanupValidationResources({
          worldId,
          db: emu,
          wal,
          leaseManager: failingLeaseManager,
          activeLeases: [failingLease],
        });
        assert.equal(c1.ok, false);
        assert.equal(c2.ok, false);
        assert.ok(c1.failedItems.includes('lease:room_stuck'));
        assert.ok(c1.errors.some((e) => /Lease release failed/i.test(e)));

        // Also exercise real CHILD_LEASE_RELEASE_ERROR stderr path in maybeRunChildLeaseCheck
        let childOut = '';
        let childErr = '';
        const childRes = await maybeRunChildLeaseCheck({
          argv: ['node', 'script', '--child-lease-try', '--world-id', worldId],
          env: buildValidStagingEnv(),
          createLeaseManager: () =>
            ({
              acquireWorldLease: async () => failingLease,
              releaseWorldLease: async () => {
                throw new Error('Release boom Secret=SuperSecretStagingWalKey_987654321');
              },
            }) as unknown as LeaseManager,
          writeStdout: (s) => {
            childOut += s;
          },
          writeStderr: (s) => {
            childErr += s;
          },
        });
        assert.equal(childRes.handled, true);
        assert.equal(childRes.exitCode, 1);
        assert.match(childOut, /CHILD_RESULT:ACQUIRED_UNEXPECTEDLY/);
        assert.match(childErr, /CHILD_LEASE_RELEASE_ERROR:/);
        assert.ok(!childErr.includes('SuperSecretStagingWalKey_987654321'));
      }

      // 10. Slow-exiting child process that ignores SIGTERM -> force-killed on grace timeout during SIGINT
      {
        const controller = new ValidationExecutionController();
        const steps = makeStepsTemplate();
        let emitSignal: ((sig: NodeJS.Signals) => void) | null = null;
        const startTs = Date.now();

        const res = await runValidationLifecycle({
          worldId,
          steps,
          controller,
          knownSecrets: [],
          settlementWaitMs: 100,
          secondSweepDelayMs: 20,
          childKillGraceMs: 200,
          log: () => {},
          logError: () => {},
          registerSignals: (handler) => {
            emitSignal = handler;
            return () => {};
          },
          executeCleanupSweep: noopCleanup,
          executeWorkload: async ({ setActiveChild }) => {
            // Spawn a real Node child that traps SIGTERM and sleeps, proving SIGKILL reaping works!
            const stubborn = spawn(
              process.execPath,
              ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);"],
              { stdio: 'ignore' }
            );
            setActiveChild(stubborn);
            emitSignal?.('SIGINT');
            controller.assertNotInterrupted('after_spawn');
          },
        });

        const elapsed = Date.now() - startTs;
        assert.equal(res.exitCode, 130);
        assert.notEqual(res.overall, 'PASS');
        assert.ok(elapsed < 4_000, `Stubborn child should be SIGKILL-reaped quickly (took ${elapsed}ms)`);
      }

      // 11, 12, 13. Report generator NEVER emits PASS when interrupted or unsettled > 0
      const allPassSteps: ValidationStepRecord[] = [
        { id: '1', label: 'A', status: 'PASS', detail: '' },
      ];
      const repInterrupted = printReportAndResolveExitCode(worldId, allPassSteps, {
        interruptedSignal: 'SIGINT',
        unsettledRpcCount: 0,
        log: () => {},
      });
      assert.equal(repInterrupted.overall, 'FAIL');
      assert.equal(repInterrupted.exitCode, 130);

      const repPending = printReportAndResolveExitCode(worldId, allPassSteps, {
        interruptedSignal: null,
        unsettledRpcCount: 2,
        log: () => {},
      });
      assert.equal(repPending.overall, 'FAIL');
      assert.equal(repPending.exitCode, 1);
    },
  },

  // ==========================================================================
  // SEC-T06 — AUDIT2-M1, M3 & L1: Real Sourced Bash Tests (FRONTIER_RUN_REAL_INFRA, tmpfs, traps, docker mocks, @esbuild arch)
  // ==========================================================================
  {
    id: 'SEC-T06',
    tier: 'REAL BASH (MOCKED)',
    description:
      'AUDIT2-M1, M3 & L1: Real sourced Bash functions with mock docker/df binaries — FRONTIER_RUN_REAL_INFRA strictness, tmpfs-only secrets, docker create/inspect/start/signal trap cleanup, and @esbuild arch matching',
    run: async () => {
      const tmpDir = mkdtempSync(join(tmpdir(), 'frontier-sec-m1-'));
      try {
        const mockLogFile = join(tmpDir, 'docker.log');
        const fakeTmpfsBase = join(tmpDir, 'fake-tmpfs');
        const fakeExt4Base = join(tmpDir, 'fake-ext4');
        const fakeRepo = join(tmpDir, 'fake-repo');
        mkdirSync(fakeTmpfsBase, { mode: 0o700 });
        mkdirSync(fakeExt4Base, { mode: 0o700 });
        mkdirSync(join(fakeRepo, 'node_modules/@esbuild/linux-x64/bin'), { recursive: true });
        writeFileSync(join(fakeRepo, 'node_modules/@esbuild/linux-x64/bin/esbuild'), '#!/bin/sh\nexit 0\n');
        chmodSync(join(fakeRepo, 'node_modules/@esbuild/linux-x64/bin/esbuild'), 0o755);

        // 1. Strict FRONTIER_RUN_REAL_INFRA states (unset, "", "0", "1", invalid "true"/"yes"/"2")
        for (const [val, expected] of [
          ['', '0'],
          ['0', '0'],
          ['1', '1'],
        ] as const) {
          const ok = await runSourcedBash(`parse_run_real_infra_flag "${val}"`);
          assert.equal(ok.exitCode, 0, ok.stderr);
          assert.equal(ok.stdout.trim(), expected);
        }
        for (const badVal of ['true', 'false', 'yes', '2', 'on']) {
          const bad = await runSourcedBash(`parse_run_real_infra_flag "${badVal}"`);
          assert.equal(bad.exitCode, 1, `Expected invalid FRONTIER_RUN_REAL_INFRA='${badVal}' to FAIL`);
          assert.match(bad.stderr, /Invalid FRONTIER_RUN_REAL_INFRA/i);
        }

        // Also verify full CLI `--print-plan-only` fails on FRONTIER_RUN_REAL_INFRA=true
        const badPlan = await runBoundedChildProcess({
          command: 'bash',
          args: ['scripts/validate-frontier-512mib.sh', '--print-plan-only'],
          env: {
            PATH: process.env.PATH,
            FRONTIER_NODE_IMAGE: VALID_DIGEST_IMAGE,
            FRONTIER_RUN_REAL_INFRA: 'true',
          },
          timeoutMs: 10_000,
        });
        assert.equal(badPlan.exitCode, 1);
        assert.match(badPlan.stderr, /Invalid FRONTIER_RUN_REAL_INFRA/i);

        // 2. Mock `df` via sourced Bash function (works even when /tmp is mounted `noexec` inside hardened Docker!)
        const mockDfFnFile = join(tmpDir, 'mock-df.sh');
        writeFileSync(
          mockDfFnFile,
          `df() {
  if [[ "$2" == *"fake-tmpfs"* ]]; then
    echo "Filesystem Type 1024-blocks Used Available Capacity Mounted on"
    echo "tmpfs tmpfs 65536 0 65536 0% $2"
  else
    echo "Filesystem Type 1024-blocks Used Available Capacity Mounted on"
    echo "/dev/sda1 ext4 65536 0 65536 0% $2"
  fi
}
`,
          'utf8'
        );

        const uid = process.getuid ? process.getuid() : 1000;
        const gid = process.getgid ? process.getgid() : 1000;

        // Non-tmpfs base MUST block fail-closed!
        const nonTmpfsRes = await runSourcedBash(
          `source "${mockDfFnFile}"; resolve_private_tmpfs_base`,
          {
            PATH: process.env.PATH,
            FRONTIER_SECRETS_TMPFS_BASE: fakeExt4Base,
          }
        );
        assert.equal(nonTmpfsRes.exitCode, 2, 'Non-tmpfs secrets base MUST BLOCK');
        assert.match(nonTmpfsRes.stderr, /not a writable non-symlink tmpfs\/ramfs/i);

        // Verified tmpfs base -> creates 0700 dir + 0600 files, then cleanup_ephemeral_secrets wipes them!
        const tmpfsSecretsRes = await runSourcedBash(
          `source "${mockDfFnFile}"; CONTAINER_UID="${uid}"; CONTAINER_GID="${gid}"; WAL_KEY_SOURCE="ENV"; WAL_SECRET_SOURCE="ENV"; SELECTED_FIREBASE_AUTH="SERVICE_ACCOUNT_JSON"; prepare_ephemeral_secrets_dir; d="\${SECRETS_TMPDIR}"; echo "DIR=\${d}"; stat -c '%a' "\${d}"; stat -c '%a' "\${d}/wal_access_key_id"; cleanup_ephemeral_secrets; if [[ -e "\${d}" ]]; then echo "STILL_EXISTS"; exit 1; else echo "WIPED_OK"; fi`,
          {
            PATH: process.env.PATH,
            FRONTIER_SECRETS_TMPFS_BASE: fakeTmpfsBase,
            FRONTIER_WAL_ACCESS_KEY_ID: 'FAKE_KEY_TMPFS_1234',
            FRONTIER_WAL_SECRET_ACCESS_KEY: 'FAKE_SECRET_TMPFS_9999',
            FIREBASE_SERVICE_ACCOUNT_JSON: makeValidSaJson('geometric-arena-staging'),
          }
        );
        assert.equal(tmpfsSecretsRes.exitCode, 0, tmpfsSecretsRes.stderr);
        assert.match(tmpfsSecretsRes.stdout, /700/);
        assert.match(tmpfsSecretsRes.stdout, /600/);
        assert.match(tmpfsSecretsRes.stdout, /WIPED_OK/);

        // 3. Mock `docker` CLI via sourced Bash function: test REAL wait_for_docker_daemon, run_container_interruptible & real SIGTERM trap!
        const mockDockerFnFile = join(tmpDir, 'mock-docker.sh');
        writeFileSync(
          mockDockerFnFile,
          `docker() {
  local cmd="$1"; shift || true
  echo "DOCKER:\${cmd}:$*" >> "${mockLogFile}"
  case "\${cmd}" in
    info)
      if [[ "\${MOCK_DOCKER_DOWN:-0}" == "1" ]]; then return 1; fi
      return 0
      ;;
    create)
      if [[ "\${MOCK_SLOW_CREATE:-0}" == "1" ]]; then exec sleep 15; fi
      echo "mock-container-id-123"
      return 0
      ;;
    inspect)
      if [[ "$*" == *"State.Running"* ]]; then echo "false"; else echo "running"; fi
      return 0
      ;;
    start)
      if [[ "\${MOCK_SLOW_START:-0}" == "1" ]]; then exec sleep 20; fi
      return "\${MOCK_CONTAINER_RC:-0}"
      ;;
    stop|kill|rm)
      return 0
      ;;
    *)
      return 0
      ;;
  esac
}
`,
          'utf8'
        );

        // 3a. wait_for_docker_daemon fails when daemon is down
        const downRes = await runSourcedBash(
          `source "${mockDockerFnFile}"; wait_for_docker_daemon 1`,
          {
            PATH: process.env.PATH,
            MOCK_DOCKER_DOWN: '1',
          }
        );
        assert.equal(downRes.exitCode, 2);
        assert.match(downRes.stderr, /Docker daemon did not respond/i);

        // 3b. Normal run_container_interruptible executes create -> inspect -> start -> rm and propagates rc
        writeFileSync(mockLogFile, '', 'utf8');
        const normalRun = await runSourcedBash(
          `source "${mockDockerFnFile}"; install_lifecycle_traps; run_container_interruptible "test-c1" --memory=512m img`,
          {
            PATH: process.env.PATH,
            MOCK_CONTAINER_RC: '0',
          }
        );
        assert.equal(normalRun.exitCode, 0, normalRun.stderr);
        const log1 = readFileSync(mockLogFile, 'utf8');
        assert.match(log1, /DOCKER:create:--name test-c1/);
        assert.match(log1, /DOCKER:inspect:-f \{\{\.Id\}\} test-c1/);
        assert.match(log1, /DOCKER:start:-a test-c1/);
        assert.match(log1, /DOCKER:rm:-f test-c1/);

        // 3c. REAL SIGTERM sent to REAL sourced `run_container_interruptible` + `cleanup_on_signal` trap!
        writeFileSync(mockLogFile, '', 'utf8');
        const sigStart = Date.now();
        const sigExit = await new Promise<{ code: number | null; stderr: string; secretsDir: string }>((res) => {
          const child = spawn(
            'bash',
            [
              '-c',
              `set -euo pipefail; FRONTIER_512MIB_LIB_ONLY=1 source scripts/validate-frontier-512mib.sh; source "${mockDfFnFile}"; source "${mockDockerFnFile}"; install_lifecycle_traps; CONTAINER_UID="${uid}"; CONTAINER_GID="${gid}"; WAL_KEY_SOURCE="ENV"; WAL_SECRET_SOURCE="FILE"; prepare_ephemeral_secrets_dir; echo "READY:\${SECRETS_TMPDIR}"; run_container_interruptible "test-c-sig" --memory=512m img`,
            ],
            {
              env: {
                PATH: process.env.PATH,
                FRONTIER_SECRETS_TMPFS_BASE: fakeTmpfsBase,
                FRONTIER_WAL_ACCESS_KEY_ID: 'FAKE_SIG_KEY_1234',
                MOCK_SLOW_START: '1',
              },
              stdio: ['ignore', 'pipe', 'pipe'],
            }
          );
          let stderr = '';
          let secretsDir = '';
          let sent = false;
          child.stdout?.on('data', (chunk) => {
            const text = chunk.toString('utf8');
            const m = /READY:([^\r\n]+)/.exec(text);
            if (m && !sent) {
              secretsDir = m[1]!.trim();
              sent = true;
              setTimeout(() => child.kill('SIGTERM'), 120);
            }
          });
          child.stderr?.on('data', (c) => {
            stderr += c.toString('utf8');
          });
          child.on('close', (code) => res({ code, stderr, secretsDir }));
        });
        const sigElapsed = Date.now() - sigStart;
        assert.equal(sigExit.code, 143, `Expected SIGTERM exit 143, got ${sigExit.code} (${sigExit.stderr})`);
        assert.ok(sigElapsed < 6_000, `Trap must fire immediately (took ${sigElapsed}ms)`);
        const sigLog = readFileSync(mockLogFile, 'utf8');
        assert.match(sigLog, /DOCKER:stop:--time=5 test-c-sig/);
        assert.match(sigLog, /DOCKER:rm:-f test-c-sig/);
        assert.ok(sigExit.secretsDir.length > 0);
        assert.throws(() => readFileSync(join(sigExit.secretsDir, 'wal_access_key_id')));

        // 3d. REAL SIGTERM arriving during `docker create` startup phase -> still reaps & runs `docker rm -f`!
        writeFileSync(mockLogFile, '', 'utf8');
        const midCreateExit = await new Promise<{ code: number | null; stderr: string }>((res) => {
          const child = spawn(
            'bash',
            [
              '-c',
              `set -euo pipefail; FRONTIER_512MIB_LIB_ONLY=1 source scripts/validate-frontier-512mib.sh; source "${mockDockerFnFile}"; install_lifecycle_traps; echo "CREATING"; run_container_interruptible "test-c-midcreate" --memory=512m img`,
            ],
            {
              env: {
                PATH: process.env.PATH,
                MOCK_SLOW_CREATE: '1',
              },
              stdio: ['ignore', 'pipe', 'pipe'],
            }
          );
          let stderr = '';
          let sent = false;
          child.stdout?.on('data', (chunk) => {
            if (!sent && chunk.toString('utf8').includes('CREATING')) {
              sent = true;
              setTimeout(() => child.kill('SIGTERM'), 150);
            }
          });
          child.stderr?.on('data', (c) => {
            stderr += c.toString('utf8');
          });
          child.on('close', (code) => res({ code, stderr }));
        });
        assert.equal(midCreateExit.code, 143, midCreateExit.stderr);
        const midCreateLog = readFileSync(mockLogFile, 'utf8');
        assert.match(midCreateLog, /DOCKER:rm:-f test-c-midcreate/);

        // 4. AUDIT2-L1: Architecture-matched `@esbuild` binary verification
        // Check against workspace root when /tmp is mounted `noexec` (on `noexec` mounts, `[[ -x ]]` returns false even for 0755 files!)
        const hostArch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
        const archOk = await runSourcedBash(
          `if [[ -x "${fakeRepo}/node_modules/@esbuild/linux-x64/bin/esbuild" ]]; then check_esbuild_arch_compat "${fakeRepo}" "x86_64"; else check_esbuild_arch_compat "${process.cwd()}" "${hostArch}"; fi`
        );
        assert.equal(archOk.exitCode, 0, archOk.stderr);

        const archMismatch = await runSourcedBash(`check_esbuild_arch_compat "${fakeRepo}" "aarch64"`);
        assert.equal(archMismatch.exitCode, 2, 'Mismatched arm64 vs linux-x64 MUST BLOCK');
        assert.match(archMismatch.stderr, /linux-arm64/i);

        const archUnsupported = await runSourcedBash(`check_esbuild_arch_compat "${fakeRepo}" "mips64"`);
        assert.equal(archUnsupported.exitCode, 2);

        // 5. Full CLI `--print-plan-only` verifies Container 1 vs Container 2 separation & EXPLICIT_ADC rejection
        const validSa = join(tmpDir, 'plan-sa.json');
        writeFileSync(validSa, makeValidSaJson('geometric-arena-staging'), 'utf8');
        chmodSync(validSa, 0o600);

        const adcBlockedPlan = await runBoundedChildProcess({
          command: 'bash',
          args: ['scripts/validate-frontier-512mib.sh', '--print-plan-only'],
          env: {
            ...buildValidStagingEnv({
              FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
              FRONTIER_ALLOW_EXPLICIT_ADC: 'true',
            }),
            PATH: process.env.PATH,
            FRONTIER_NODE_IMAGE: VALID_DIGEST_IMAGE,
            FRONTIER_CONTAINER_UID: String(uid === 0 ? 1000 : uid),
            FRONTIER_CONTAINER_GID: String(gid === 0 ? 1000 : gid),
            FRONTIER_RUN_REAL_INFRA: '1',
          },
          timeoutMs: 10_000,
        });
        assert.equal(adcBlockedPlan.exitCode, 2, 'EXPLICIT_ADC MUST be blocked in Bash preflight');
        assert.match(adcBlockedPlan.stderr, /EXPLICIT_ADC is prohibited/i);

        if (uid !== 0) {
          // Read raw CLI output directly (runBoundedChildProcess runs sanitizeDiagnosticText, which redacts /run/secrets/*)
          const validPlan = await new Promise<{ exitCode: number | null; stdout: string; stderr: string }>(
            (res, rej) => {
              const child = spawn('bash', ['scripts/validate-frontier-512mib.sh', '--print-plan-only'], {
                env: {
                  ...buildValidStagingEnv({
                    FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
                    GOOGLE_APPLICATION_CREDENTIALS: validSa,
                  }),
                  PATH: process.env.PATH,
                  FRONTIER_NODE_IMAGE: VALID_DIGEST_IMAGE,
                  FRONTIER_CONTAINER_UID: String(uid),
                  FRONTIER_CONTAINER_GID: String(gid),
                  FRONTIER_RUN_REAL_INFRA: '1',
                },
                stdio: ['ignore', 'pipe', 'pipe'],
              });
              let stdout = '';
              let stderr = '';
              const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
              child.stdout?.on('data', (c) => {
                stdout += c.toString('utf8');
              });
              child.stderr?.on('data', (c) => {
                stderr += c.toString('utf8');
              });
              child.on('error', (err) => {
                clearTimeout(timer);
                rej(err);
              });
              child.on('close', (exitCode) => {
                clearTimeout(timer);
                res({ exitCode, stdout, stderr });
              });
            }
          );
          assert.equal(validPlan.exitCode, 0, validPlan.stderr);
          assert.match(validPlan.stdout, /REAL_INFRA_ENABLED=1/);
          assert.match(validPlan.stdout, /<ephemeral-0700-tmpfs-secrets-dir>:\/run\/secrets\/frontier:ro/);
          assert.ok(!validPlan.stdout.includes('SuperSecretStagingWalKey_987654321'));
        }
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  },

  // ==========================================================================
  // SEC-T07 — AUDIT2-M2: Comprehensive Secret Redaction (12 mandatory cases)
  // ==========================================================================
  {
    id: 'SEC-T07',
    tier: 'UNIT',
    description:
      'AUDIT2-M2: Redacts Bearer, Authorization, Proxy-Authorization, Cookie, Set-Cookie, escaped/multiline JSON, PEM, *_FILE secrets, sensitive paths, and multi-secret errors without destroying diagnostics (12 mandatory cases)',
    run: () => {
      const tmpDir = mkdtempSync(join(tmpdir(), 'frontier-sec-m2-'));
      try {
        const walSecretFile = join(tmpDir, 'wal-secret-file');
        const saSecretFile = join(tmpDir, 'service-account-staging.json');
        writeFileSync(walSecretFile, 'FILE_LOADED_WAL_SECRET_XYZ987654\n', 'utf8');
        chmodSync(walSecretFile, 0o600);
        writeFileSync(
          saSecretFile,
          makeValidSaJson('geometric-arena-staging', {
            private_key:
              '-----BEGIN PRIVATE KEY-----\nMIIEvAIBADANBgkqhkiG9w0BAQEFAASCBKYwggSi\nSECOND_LINE_OF_PEM_KEY_12345\n-----END PRIVATE KEY-----\n',
          }),
          'utf8'
        );
        chmodSync(saSecretFile, 0o600);

        // 1. Bearer token
        const r1 = sanitizeDiagnosticText('HTTP 401 Bearer eyJhbGciOiJSUzI1NiJ9.SECRET_JWT_PAYLOAD.SIG');
        assert.ok(!r1.includes('SECRET_JWT_PAYLOAD'));
        assert.ok(r1.includes('HTTP 401'));

        // 2. Authorization header
        const r2 = sanitizeDiagnosticText('Authorization: Basic dXNlcjpzdXBlcnNlY3JldA==\nstatus=403');
        assert.ok(!r2.includes('dXNlcjpzdXBlcnNlY3JldA=='));
        assert.ok(r2.includes('status=403'));

        // 3. Proxy-Authorization header
        const r3 = sanitizeDiagnosticText('Proxy-Authorization: Basic cHJveHk6c2VjcmV0MTIz\nupstream=502');
        assert.ok(!r3.includes('cHJveHk6c2VjcmV0MTIz'));
        assert.ok(r3.includes('upstream=502'));

        // 4. Cookie header
        const r4 = sanitizeDiagnosticText('Cookie: session_id=SECRET_COOKIE_VAL_777; theme=dark\nstep=probe');
        assert.ok(!r4.includes('SECRET_COOKIE_VAL_777'));
        assert.ok(r4.includes('step=probe'));

        // 5. Set-Cookie header
        const r5 = sanitizeDiagnosticText('Set-Cookie: auth_tok=TOP_SECRET_SET_COOKIE_888; HttpOnly; Secure\n');
        assert.ok(!r5.includes('TOP_SECRET_SET_COOKIE_888'));

        // 6. JSON with escaped quotes (`\"`)
        const r6 = sanitizeDiagnosticText('{"client_secret":"abc\\"ESCAPED_SECRET_VALUE_444\\"xyz","ok":false}');
        assert.ok(!r6.includes('ESCAPED_SECRET_VALUE_444'));
        assert.ok(r6.includes('"ok":false'));

        // 7. Multiline JSON value
        const r7 = sanitizeDiagnosticText('{\n  "private_key": "LINE1_MULTI_SECRET\nLINE2_MULTI_SECRET",\n  "code": 500\n}');
        assert.ok(!r7.includes('LINE1_MULTI_SECRET'));
        assert.ok(!r7.includes('LINE2_MULTI_SECRET'));
        assert.ok(r7.includes('"code": 500'));

        // 8. PEM private key (multiline and escaped \n)
        const r8a = sanitizeDiagnosticText(
          'key=-----BEGIN RSA PRIVATE KEY-----\nRAW_PEM_BODY_111\n-----END RSA PRIVATE KEY----- done'
        );
        assert.ok(!r8a.includes('RAW_PEM_BODY_111'));
        assert.ok(r8a.includes('done'));

        const r8b = sanitizeDiagnosticText(
          'err: -----BEGIN PRIVATE KEY-----\\nTRUNCATED_ESCAPED_PEM_222\\n'
        );
        assert.ok(!r8b.includes('TRUNCATED_ESCAPED_PEM_222'));

        // 9. Variable *_FILE loaded via extractKnownEnvSecrets -> redacted even when Container 2 uses *_FILE!
        const fileSecrets = extractKnownEnvSecrets({
          FRONTIER_WAL_SECRET_ACCESS_KEY_FILE: walSecretFile,
          GOOGLE_APPLICATION_CREDENTIALS: saSecretFile,
        });
        const r9 = sanitizeError(
          new Error(
            `S3 failure with FILE_LOADED_WAL_SECRET_XYZ987654 and SECOND_LINE_OF_PEM_KEY_12345 from ${saSecretFile}`
          ),
          fileSecrets
        );
        assert.ok(!r9.includes('FILE_LOADED_WAL_SECRET_XYZ987654'));
        assert.ok(!r9.includes('SECOND_LINE_OF_PEM_KEY_12345'));
        assert.ok(!r9.includes(saSecretFile));
        assert.ok(r9.includes('S3 failure'));

        // 10. Sensitive filesystem path
        const r10 = sanitizeDiagnosticText(
          'EACCES reading /run/secrets/frontier/wal_secret_access_key and /dev/shm/frontier-val-secrets.abc123/firebase_sa.json'
        );
        assert.ok(!r10.includes('/run/secrets/frontier/wal_secret_access_key'));
        assert.ok(!r10.includes('frontier-val-secrets.abc123'));
        assert.ok(r10.includes('[REDACTED_SECRET_PATH]'));

        // 11. Error message containing a known runtime secret
        const r11 = sanitizeError(
          new Error('Handshake rejected for token MY_RUNTIME_SECRET_TOKEN_9999'),
          ['MY_RUNTIME_SECRET_TOKEN_9999']
        );
        assert.ok(!r11.includes('MY_RUNTIME_SECRET_TOKEN_9999'));
        assert.ok(r11.includes('Handshake rejected'));

        // 12. Multiple credentials in the same message (all redacted, technical error preserved)
        const r12 = sanitizeDiagnosticText(
          'Timeout 15000ms | Authorization: Bearer MULTI_TOK_1 | Proxy-Authorization: Basic MULTI_PROXY_2 | Cookie: s=MULTI_COOK_3 | X-Amz-Signature: MULTI_SIG_4 | https://u:MULTI_PASS_5@host',
          ['MULTI_KNOWN_6']
        );
        for (const leaked of ['MULTI_TOK_1', 'MULTI_PROXY_2', 'MULTI_COOK_3', 'MULTI_SIG_4', 'MULTI_PASS_5']) {
          assert.ok(!r12.includes(leaked), `Secret leaked: ${leaked}`);
        }
        assert.ok(r12.includes('Timeout 15000ms'), 'Useful diagnostic context must remain intact');
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  },

  // ==========================================================================
  // SEC-T08 — AUDIT2-L1 & SEC-A2/A3: Resilient Paginated Cleanup, R2 Prefix & Legacy Isolation
  // ==========================================================================
  {
    id: 'SEC-T08',
    tier: 'EMULATED',
    description:
      'AUDIT2-L1 & SEC-A2/A3: Paginated cleanup continues past full failing page without infinite loop, validates pageSize, cleans _health/ & R2 prefixes, and isolates non-validation worlds',
    run: async () => {
      const worldA = 'frontier_validation_1700000000008_0123456789abcdef';
      const worldB = 'frontier_validation_1700000000009_fedcba9876543210';
      const probeA = 'frontier_validation_probe_0123456789abcdef';
      const probeB = 'frontier_validation_probe_fedcba9876543210';

      // Guard unit checks
      assert.doesNotThrow(() =>
        assertKeyWithinValidationPrefix(worldA, `pending/${worldA}/`, `pending/${worldA}/op1.wal.json.gz`)
      );
      assert.throws(() =>
        assertKeyWithinValidationPrefix(worldA, `pending/${worldA}/`, `pending/prod_world/op1.wal.json.gz`)
      );
      assert.doesNotThrow(() =>
        assertHealthProbeKeyWithinRun(probeA, `_health/probe_${probeA}_12345.json`)
      );
      assert.throws(() =>
        assertHealthProbeKeyWithinRun(probeA, `_health/probe_${probeB}_12345.json`)
      );
      assert.doesNotThrow(() =>
        assertFirestoreDocWithinValidationWorld(worldA, `frontier_worlds/${worldA}/chunks/0,0`)
      );
      assert.throws(() => assertFirestoreDocWithinValidationWorld(worldA, 'accounts/user_1'));
      assert.throws(() => buildValidatedWorldId('prod_world_'), ValidationBlockedError);
      assert.throws(() => parseStrictPositiveIntEnv('0', 512, 64, 65536, 'TEST_INT'), ValidationBlockedError);

      // 1. Invalid pageSize & maxPages -> fail closed
      const emu = new InMemoryFirestoreEmulator();
      const wal = new InMemoryWalStorageClient();
      const txRunner = new FrontierTransactionRunner(emu);
      const leaseManager = new LeaseManager(emu, txRunner);

      const badPage = await cleanupValidationResources({
        worldId: worldA,
        db: emu,
        wal,
        leaseManager,
        activeLeases: [],
        pageSize: 0,
      });
      assert.equal(badPage.ok, false);

      // 2. Resilient pagination: 5 docs in chunks/, pageSize=2, docs 0 & 1 FAIL deleteDoc -> docs 2, 3, 4 MUST still be deleted!
      await emu.setDoc('accounts/player_prod', { uid: 'player_prod' });
      await emu.setDoc(`frontier_worlds/${worldB}`, { worldId: worldB });
      await emu.setDoc(`frontier_worlds/${worldA}`, { worldId: worldA });
      for (let i = 0; i < 5; i++) {
        await emu.setDoc(`frontier_worlds/${worldA}/chunks/chunk_${i}`, { i });
      }
      await wal.putObject(`${WalKeyBuilder.pendingPrefix(worldA)}op1.json`, Buffer.from('{}'), 'application/json');
      await wal.putObject(`_health/probe_${probeA}_1.json`, Buffer.from('{}'), 'application/json');
      await wal.putObject(`_health/probe_${probeB}_1.json`, Buffer.from('{}'), 'application/json');

      const failingDocPaths = new Set([
        `frontier_worlds/${worldA}/chunks/chunk_0`,
        `frontier_worlds/${worldA}/chunks/chunk_1`,
      ]);
      const flakyDb: IFirestoreDatabase = {
        getDoc: (p) => emu.getDoc(p),
        queryCollection: (c, f, o, lim) => emu.queryCollection(c, f, o, lim),
        setDoc: (p, d, opts) => emu.setDoc(p, d, opts),
        updateDoc: (p, d) => emu.updateDoc(p, d),
        runSingleAttemptTransaction: (fn, opts) => emu.runSingleAttemptTransaction(fn, opts),
        deleteDoc: async (docPath) => {
          if (failingDocPaths.has(docPath)) {
            throw new Error(`Simulated deleteDoc error on ${docPath}`);
          }
          await emu.deleteDoc(docPath);
        },
      };

      const res = await cleanupValidationResources({
        worldId: worldA,
        db: flakyDb,
        wal,
        leaseManager,
        activeLeases: [],
        probeInstanceId: probeA,
        pageSize: 2,
        maxPages: 10,
      });

      // Must NOT declare PASS because 2 docs failed!
      assert.equal(res.ok, false);
      assert.equal(res.failedItems.length, 2);
      // Must STILL have deleted chunk_2, chunk_3, chunk_4 past the completely-failing first page!
      assert.equal((await emu.getDoc(`frontier_worlds/${worldA}/chunks/chunk_2`)).exists, false);
      assert.equal((await emu.getDoc(`frontier_worlds/${worldA}/chunks/chunk_3`)).exists, false);
      assert.equal((await emu.getDoc(`frontier_worlds/${worldA}/chunks/chunk_4`)).exists, false);
      // Production accounts & concurrent worldB & probeB MUST remain completely untouched!
      assert.equal((await emu.getDoc('accounts/player_prod')).exists, true);
      assert.equal((await emu.getDoc(`frontier_worlds/${worldB}`)).exists, true);
      assert.equal((await wal.listPrefix(`_health/probe_${probeB}_`)).length, 1);
      assert.equal((await wal.listPrefix(`_health/probe_${probeA}_`)).length, 0);
    },
  },

  // ==========================================================================
  // SEC-T09 — Child Env Allowlist, CLI Blocked Exit & Full Config Integration
  // ==========================================================================
  {
    id: 'SEC-T09',
    tier: 'CLI PLAN-ONLY',
    description:
      'Child env allowlist strips WAL secrets, validates WAL *_FILE + byte limits, and CLI invocation without opt-in exits 2 (BLOCKED)',
    run: async () => {
      const tmpDir = mkdtempSync(join(tmpdir(), 'frontier-sec-t09-'));
      try {
        const walKeyFile = join(tmpDir, 'wal-key');
        const walSecretFile = join(tmpDir, 'wal-secret');
        writeFileSync(walKeyFile, 'AKIA_FILE_KEY_12345\n', 'utf8');
        writeFileSync(walSecretFile, 'WAL_FILE_SECRET_987654321\n', 'utf8');
        chmodSync(walKeyFile, 0o600);
        chmodSync(walSecretFile, 0o600);

        const cfg = validateRealInfraConfig(
          buildValidStagingEnv({
            FRONTIER_WAL_ACCESS_KEY_ID: undefined,
            FRONTIER_WAL_SECRET_ACCESS_KEY: undefined,
            FRONTIER_WAL_ACCESS_KEY_ID_FILE: walKeyFile,
            FRONTIER_WAL_SECRET_ACCESS_KEY_FILE: walSecretFile,
          })
        );
        assert.equal(cfg.walAccessKeyId, 'AKIA_FILE_KEY_12345');
        assert.equal(cfg.walSecretAccessKey, 'WAL_FILE_SECRET_987654321');
        assert.ok(cfg.knownSecrets.includes('WAL_FILE_SECRET_987654321'));

        // Child env strips all WAL secrets & unrelated host secrets
        const childEnv = buildChildAllowedEnv(
          {
            ...buildValidStagingEnv(),
            STRIPE_SECRET_KEY: 'sk_live_must_not_pass',
            GOOGLE_APPLICATION_CREDENTIALS: '/run/secrets/gcp-sa.json',
          },
          'CREDENTIALS_FILE'
        );
        assert.equal(childEnv.FRONTIER_WAL_ACCESS_KEY_ID, undefined);
        assert.equal(childEnv.FRONTIER_WAL_SECRET_ACCESS_KEY, undefined);
        assert.equal(childEnv.STRIPE_SECRET_KEY, undefined);
        assert.equal(childEnv.FIREBASE_SERVICE_ACCOUNT_JSON, undefined);
        assert.equal(childEnv.GOOGLE_APPLICATION_CREDENTIALS, '/run/secrets/gcp-sa.json');

        // CLI invocation without opt-in exits 2 (BLOCKED), NEVER 0 (PASS)
        const cliBlocked = await runBoundedChildProcess({
          command: process.execPath,
          args: ['--import', 'tsx', 'scripts/validate-frontier-real-infra.ts'],
          env: { PATH: process.env.PATH },
          timeoutMs: 15_000,
        });
        assert.equal(cliBlocked.exitCode, 2);
        assert.match(cliBlocked.stdout, /OVERALL REAL INFRASTRUCTURE VALIDATION: BLOCKED/);
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  },

  // ==========================================================================
  // SEC-T10 — P0 SSRF Edge Cases: URL Normalization, Canonical IPv6, DNS Rebinding, 3xx, Host-Header & S3 Client
  // ==========================================================================
  {
    id: 'SEC-T10',
    tier: 'UNIT',
    description:
      'P0 SSRF hardening: uppercase+trailing-dot normalization, backslash/:0443/path-style bypass blocks, canonical IPv6, DNS rebinding across repeated calls, TLS error/SNI, 301/302/303/307/308, and Host-header enforcement',
    run: async () => {
      // 1. Uppercase + single trailing dot normalizes cleanly
      assert.equal(
        validateHttpsWalEndpoint('HTTPS://ACCT123.R2.CLOUDFLARESTORAGE.COM./'),
        'https://acct123.r2.cloudflarestorage.com'
      );

      // 2. Backslashes, non-canonical ports, double dots, //, /./, and @ MUST fail closed
      const edgeBadUrls: Array<[string, string]> = [
        ['backslash suffix', 'https://acct123.r2.cloudflarestorage.com\\'],
        ['backslash authority', 'https://acct123.r2.cloudflarestorage.com\\@evil.com'],
        ['non-canonical port :0443', 'https://acct123.r2.cloudflarestorage.com:0443/'],
        ['empty port :', 'https://acct123.r2.cloudflarestorage.com:/'],
        ['double trailing dot', 'https://acct123.r2.cloudflarestorage.com../'],
        ['double slash path', 'https://acct123.r2.cloudflarestorage.com//'],
        ['dot-segment path', 'https://acct123.r2.cloudflarestorage.com/./'],
        ['embedded whitespace', 'https://acct123.r2.cloudflarestorage.com /'],
      ];
      for (const [label, url] of edgeBadUrls) {
        assert.throws(
          () => validateHttpsWalEndpoint(url),
          ValidationBlockedError,
          `Expected BLOCKED for [${label}]: ${url}`
        );
      }

      // 3. Expanded/canonical IPv6 representations
      assert.equal(isDisallowedIpAddress('2606:4700:4700:0000:0000:0000:0000:1111'), false);
      for (const badIpv6 of [
        '0000:0000:0000:0000:0000:ffff:a9fe:a9fe',
        '0:0:0:0:0:ffff:169.254.169.254',
        '::ffff:0:169.254.169.254',
        '64:ff9b::10.0.0.1',
        '2001:0db8::1',
        '2002:7f00:0001::1',
        'ff02::1',
        'fec0::1',
        '100::1',
      ]) {
        assert.equal(isDisallowedIpAddress(badIpv6), true, `Expected IPv6 ${badIpv6} disallowed`);
      }

      // 4. FRONTIER_WAL_FORCE_PATH_STYLE=false MUST be rejected (prevents virtual-host hostname rewrite)
      assert.throws(
        () =>
          validateRealInfraConfig(
            buildValidStagingEnv({
              FRONTIER_WAL_FORCE_PATH_STYLE: 'false',
            })
          ),
        (err: unknown) => err instanceof ValidationBlockedError && /FORCE_PATH_STYLE/i.test(err.message)
      );

      // 5. DNS rebinding simulation: DNS changes between initial resolution and subsequent lookups!
      let dnsPhase = 1;
      const rebindingDns = async () => {
        if (dnsPhase === 1) {
          dnsPhase = 2;
          return [{ address: '104.18.1.1', family: 4 as const }];
        }
        return [{ address: '169.254.169.254', family: 4 as const }];
      };
      const pinned = await resolveAndValidateEndpointDns(
        'https://acct123.r2.cloudflarestorage.com',
        rebindingDns
      );
      const agent = createPinnedHttpsAgent(pinned);
      assert.equal(agent.options.keepAlive, false, 'Agent must disable keepAlive');
      assert.equal(agent.options.maxFreeSockets, 0, 'Agent must allow zero free pooled sockets');
      assert.equal(agent.options.rejectUnauthorized, true, 'Agent must enforce TLS cert verification');
      assert.equal(
        (agent.options as { servername?: string }).servername,
        'acct123.r2.cloudflarestorage.com',
        'Agent must preserve TLS SNI servername'
      );

      const lookupFn = agent.options.lookup as unknown as (
        host: string,
        opts: { all?: boolean; family?: number },
        cb: (err: Error | null, addr: unknown, fam?: number) => void
      ) => void;

      // Repeated lookups MUST continue returning ONLY the originally pinned IP (never re-querying mutated DNS!)
      for (let i = 0; i < 3; i++) {
        await new Promise<void>((res, rej) => {
          lookupFn('acct123.r2.cloudflarestorage.com', { all: false }, (err, addr, fam) => {
            if (err) return rej(err);
            assert.equal(addr, '104.18.1.1');
            assert.equal(fam, 4);
            res();
          });
        });
      }
      // Requesting IPv6 when only IPv4 was pinned MUST fail closed (never return wrong family!)
      await new Promise<void>((res, rej) => {
        lookupFn('acct123.r2.cloudflarestorage.com', { all: false, family: 6 }, (err) => {
          if (!err) return rej(new Error('Expected ENOTFOUND when requested family is absent from pinned IPs'));
          assert.ok(err instanceof ValidationBlockedError);
          res();
        });
      });

      // 6. ALL HTTP 3xx redirect status codes (301, 302, 303, 307, 308) MUST be blocked
      const baseReq = {
        protocol: 'https:',
        hostname: 'acct123.r2.cloudflarestorage.com',
        port: 443,
        method: 'GET',
        path: '/bucket/key',
        headers: { Host: 'acct123.r2.cloudflarestorage.com' },
      } as unknown as HttpRequest;

      for (const statusCode of [301, 302, 303, 307, 308]) {
        const redirHandler = new PinnedNoRedirectS3HttpHandler(pinned, {
          delegateHandle: async () => ({
            response: {
              statusCode,
              headers: { Location: 'https://169.254.169.254/latest/meta-data/' },
            } as unknown as HttpResponse,
          }),
        });
        await assert.rejects(
          () => redirHandler.handle(baseReq),
          (err: unknown) =>
            err instanceof ValidationBlockedError &&
            new RegExp(`blocked HTTP redirect \\(${statusCode}\\)`, 'i').test(err.message)
        );
      }

      // 7. Host-header spoofing, duplicate Host headers, and embedded URL credentials MUST be blocked
      const okHandler = new PinnedNoRedirectS3HttpHandler(pinned, {
        delegateHandle: async () => ({
          response: { statusCode: 200, headers: {} } as unknown as HttpResponse,
        }),
      });
      await assert.rejects(
        () =>
          okHandler.handle({
            ...baseReq,
            headers: { Host: '169.254.169.254' },
          } as unknown as HttpRequest),
        (err: unknown) => err instanceof ValidationBlockedError && /mismatched Host header/i.test(err.message)
      );
      await assert.rejects(
        () =>
          okHandler.handle({
            ...baseReq,
            headers: {
              Host: 'acct123.r2.cloudflarestorage.com',
              host: 'evil.amazonaws.com',
            },
          } as unknown as HttpRequest),
        (err: unknown) => err instanceof ValidationBlockedError && /duplicate Host/i.test(err.message)
      );
      await assert.rejects(
        () =>
          okHandler.handle({
            ...baseReq,
            username: 'attacker',
          } as unknown as HttpRequest),
        ValidationBlockedError
      );
      // Valid Host header with explicit :443 -> PASS
      const ok443 = await okHandler.handle({
        ...baseReq,
        headers: { host: 'acct123.r2.cloudflarestorage.com:443' },
      } as unknown as HttpRequest);
      assert.equal(ok443.response.statusCode, 200);

      // 8. Simulated TLS handshake / certificate error fails closed through handler
      const tlsErrHandler = new PinnedNoRedirectS3HttpHandler(pinned, {
        delegateHandle: async () => {
          const e = new Error('Hostname/IP does not match certificate altnames') as NodeJS.ErrnoException;
          e.code = 'ERR_TLS_CERT_ALTNAME_INVALID';
          throw e;
        },
      });
      await assert.rejects(() => tlsErrHandler.handle(baseReq), /ERR_TLS_CERT_ALTNAME_INVALID|certificate altnames/i);

      // 9. Hardened S3Client enforces path-style & disables AWS SDK endpoint/region rewrites
      const s3 = createHardenedS3Client(
        {
          walEndpoint: 'https://acct123.r2.cloudflarestorage.com',
          walRegion: 'auto',
          walAccessKeyId: 'AKIA_TEST_1234',
          walSecretAccessKey: 'SECRET_TEST_1234',
          walForcePathStyle: true,
        },
        pinned
      );
      assert.equal(s3.config.forcePathStyle, true);
      assert.equal(s3.config.followRegionRedirects, false);
      assert.equal(s3.config.useAccelerateEndpoint, false);
      assert.equal(s3.config.disableMultiregionAccessPoints, true);
      s3.destroy();
    },
  },

  // ==========================================================================
  // SEC-T11 — P0 Mandatory Concurrency Scenario: Pending RPC Resource Protection, Late Resolution & Post-SIGINT Write Block
  // ==========================================================================
  {
    id: 'SEC-T11',
    tier: 'UNIT + EMULATED',
    description:
      'P0 concurrency: pending timed-out write prevents premature deletion of in-use doc & world header, never returns PASS, tracks late resolution coherently without unhandled rejections, and blocks new workload writes after SIGINT',
    run: async () => {
      const worldId = 'frontier_validation_1700000000011_0011223344556677';
      const worldRoot = FrontierPaths.worldHeader(worldId);
      const inUseDocPath = `${worldRoot}/chunks/0,0`;
      const idleDocPath = `${worldRoot}/chunks/1,0`;

      // Track any UnhandledPromiseRejection during this concurrency scenario
      let unhandledRejectionCount = 0;
      const onUnhandled = () => {
        unhandledRejectionCount += 1;
      };
      process.on('unhandledRejection', onUnhandled);

      try {
        // --- Mandatory scenario: Start write -> Timeout -> Request cleanup -> Keep RPC pending -> Verify NOT PASS & in-use protected -> Resolve late -> Verify coherent tracking ---
        const emu = new InMemoryFirestoreEmulator();
        const wal = new InMemoryWalStorageClient();
        const txRunner = new FrontierTransactionRunner(emu);
        const leaseManager = new LeaseManager(emu, txRunner);

        await emu.setDoc(worldRoot, { worldId });
        await emu.setDoc(inUseDocPath, { state: 'before_write' });
        await emu.setDoc(idleDocPath, { state: 'idle_can_be_cleaned' });

        let resolvePendingWrite!: () => void;
        const pendingWritePromise = new Promise<void>((resolve) => {
          resolvePendingWrite = () => {
            // Simulate remote server eventually committing the write after timeout!
            void emu.setDoc(inUseDocPath, { state: 'committed_late' }).then(resolve);
          };
        });

        const slowInnerDb: IFirestoreDatabase = {
          getDoc: (p) => emu.getDoc(p),
          queryCollection: (c, f, o, l) => emu.queryCollection(c, f, o, l),
          setDoc: (p, d, opts) => {
            if (p === inUseDocPath) {
              return pendingWritePromise;
            }
            return emu.setDoc(p, d, opts);
          },
          updateDoc: (p, d) => emu.updateDoc(p, d),
          deleteDoc: (p) => emu.deleteDoc(p),
          runSingleAttemptTransaction: (fn, opts) => emu.runSingleAttemptTransaction(fn, opts),
        };

        const controller = new ValidationExecutionController();
        const boundedDb = new BoundedFirestoreAdapter(slowInnerDb, 30, controller);
        const steps = makeStepsTemplate();

        const lifecycleRes = await runValidationLifecycle({
          worldId,
          steps,
          controller,
          knownSecrets: [],
          settlementWaitMs: 40,
          secondSweepDelayMs: 30,
          log: () => {},
          logError: () => {},
          registerSignals: () => () => {},
          executeCleanupSweep: () =>
            cleanupValidationResources({
              worldId,
              db: boundedDb,
              wal,
              leaseManager,
              activeLeases: [],
              controller,
            }),
          executeWorkload: async ({ setCurrentStepId }) => {
            setCurrentStepId('3_firestore_indexes');
            // 1. Start write & trigger client wait deadline
            await assert.rejects(
              () => boundedDb.setDoc(inUseDocPath, { state: 'in_flight' }),
              ClientWaitDeadlineError
            );
            assert.equal(controller.getPendingRawRpcCount(), 1);
            assert.equal(controller.isFirestorePathInUseByPendingRpc(inUseDocPath, worldId), true);
            assert.equal(controller.isFirestorePathInUseByPendingRpc(worldRoot, worldId), true);
            assert.equal(controller.isFirestorePathInUseByPendingRpc(idleDocPath, worldId), false);
          },
        });

        // 2. While RPC is STILL pending: NEVER PASS, in-use doc & world header NOT deleted, idle doc WAS deleted!
        assert.equal(lifecycleRes.overall, 'FAIL');
        assert.notEqual(lifecycleRes.exitCode, 0);
        assert.equal(lifecycleRes.finalUnsettledCount, 1);
        assert.equal(lifecycleRes.cleanup.ok, false);
        assert.ok(
          lifecycleRes.cleanup.skippedInUseItems?.includes(inUseDocPath),
          'In-use doc must be explicitly recorded in skippedInUseItems'
        );
        assert.ok(
          lifecycleRes.cleanup.skippedInUseItems?.includes(worldRoot),
          'World header must be explicitly protected while subdoc RPC is pending'
        );
        assert.equal((await emu.getDoc(inUseDocPath)).exists, true, 'In-use doc MUST NOT be deleted while RPC is pending');
        assert.equal((await emu.getDoc(worldRoot)).exists, true, 'World header MUST NOT be deleted while RPC is pending');
        assert.equal((await emu.getDoc(idleDocPath)).exists, false, 'Unrelated idle doc should still be cleaned');

        // 3. Resolve pending RPC LATER -> verify coherent state & zero lost tracking
        resolvePendingWrite();
        await pendingWritePromise;
        await Promise.resolve();

        assert.equal(controller.getPendingRawRpcCount(), 0, 'Pending RPC count must drop to 0 after late resolution');
        assert.equal(controller.getUnsettledCount(), 0);
        assert.equal(controller.getTimedOutUnsettledCount(), 0);
        assert.equal(controller.getLateSettledAfterTimeoutCount(), 1, 'Late resolution after timeout must be counted');
        assert.equal(controller.isFirestorePathInUseByPendingRpc(inUseDocPath, worldId), false);

        // 4. Follow-up cleanup now that RPC settled deletes the previously protected doc & header cleanly!
        const postResolveCleanup = await cleanupValidationResources({
          worldId,
          db: boundedDb,
          wal,
          leaseManager,
          activeLeases: [],
          controller,
        });
        assert.equal(postResolveCleanup.ok, true, postResolveCleanup.errors.join(' | '));
        assert.equal((await emu.getDoc(inUseDocPath)).exists, false);
        assert.equal((await emu.getDoc(worldRoot)).exists, false);

        // --- Post-SIGINT write blocking inside BoundedFirestoreAdapter ---
        const ctrlSig = new ValidationExecutionController();
        const emuSig = new InMemoryFirestoreEmulator();
        const walSig = new InMemoryWalStorageClient();
        const txSig = new FrontierTransactionRunner(emuSig);
        const lmSig = new LeaseManager(emuSig, txSig);
        const boundedSigDb = new BoundedFirestoreAdapter(emuSig, 500, ctrlSig);

        await emuSig.setDoc(worldRoot, { worldId });
        await emuSig.setDoc(idleDocPath, { before: true });
        ctrlSig.markInterrupted('SIGINT');

        // Every new workload write MUST be blocked immediately without mutating Firestore!
        await assert.rejects(
          () => boundedSigDb.setDoc(`${worldRoot}/chunks/9,9`, { afterSigint: true }),
          ValidationInterruptedError
        );
        await assert.rejects(
          () => boundedSigDb.updateDoc(idleDocPath, { mutated: true }),
          ValidationInterruptedError
        );
        await assert.rejects(
          () => boundedSigDb.deleteDoc(idleDocPath),
          ValidationInterruptedError
        );
        await assert.rejects(
          () => boundedSigDb.runSingleAttemptTransaction(async () => 'nope'),
          ValidationInterruptedError
        );
        assert.equal((await emuSig.getDoc(`${worldRoot}/chunks/9,9`)).exists, false);

        // Authorized cleanup via cleanupValidationResources MUST still succeed cleanly after interruption!
        const sigCleanup = await cleanupValidationResources({
          worldId,
          db: boundedSigDb,
          wal: walSig,
          leaseManager: lmSig,
          activeLeases: [],
          controller: ctrlSig,
        });
        assert.equal(sigCleanup.ok, true, sigCleanup.errors.join(' | '));
        assert.equal((await emuSig.getDoc(idleDocPath)).exists, false);
        assert.equal((await emuSig.getDoc(worldRoot)).exists, false);

        // --- Late rejection after cleanupTimeoutMs MUST NOT emit UnhandledPromiseRejection ---
        const ctrlTimeout = new ValidationExecutionController();
        const resTimeout = await runValidationLifecycle({
          worldId,
          steps: makeStepsTemplate(),
          controller: ctrlTimeout,
          knownSecrets: [],
          settlementWaitMs: 10,
          secondSweepDelayMs: 10,
          cleanupTimeoutMs: 25,
          log: () => {},
          logError: () => {},
          registerSignals: () => () => {},
          executeWorkload: async () => {},
          executeCleanupSweep: () =>
            new Promise((_, reject) => {
              setTimeout(() => reject(new Error('LATE_CLEANUP_BOOM')), 60);
            }),
        });
        await new Promise((r) => setTimeout(r, 90));
        assert.equal(resTimeout.overall, 'FAIL');
        assert.equal(unhandledRejectionCount, 0, 'Zero UnhandledPromiseRejection allowed');
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
    },
  },

  // ==========================================================================
  // SEC-T12 — P0/P1 Secret Parent-Dir Symlink Substitution, TOCTOU Swap, Tmpfs Failure Rollback & Digest Redaction
  // ==========================================================================
  {
    id: 'SEC-T12',
    tier: 'UNIT + REAL BASH (MOCKED)',
    description:
      'P0/P1: Rejects parent-directory symlink substitution in TS & Bash, detects concurrent parent swap (dev/ino), rolls back partial tmpfs secret creation on error, redacts Digest auth & key paths',
    run: async () => {
      const tmpDir = mkdtempSync(join(tmpdir(), 'frontier-sec-t12-'));
      try {
        const uid = process.getuid ? process.getuid() : 1000;
        const gid = process.getgid ? process.getgid() : 1000;
        const realParent = join(tmpDir, 'real-parent');
        mkdirSync(realParent, { mode: 0o700 });
        const realSecret = join(realParent, 'sa.json');
        writeFileSync(realSecret, makeValidSaJson('geometric-arena-staging'), 'utf8');
        chmodSync(realSecret, 0o600);

        const symlinkParent = join(tmpDir, 'symlink-parent');
        symlinkSync(realParent, symlinkParent);
        const pathViaParentSymlink = join(symlinkParent, 'sa.json');

        // 1. TypeScript readBoundedSecretFile rejects parent directory symlink!
        assert.throws(
          () => readBoundedSecretFile(pathViaParentSymlink, MAX_CREDENTIALS_FILE_BYTES, 'TS_PARENT_SYM'),
          (err: unknown) =>
            err instanceof ValidationBlockedError && /symlink in a parent directory/i.test(err.message)
        );

        // 2. TypeScript readBoundedSecretFile detects concurrent parent directory swap (dev/ino TOCTOU) and closes FD!
        let swappedFdClosed = false;
        let parentCheckCount = 0;
        const swapFsOps: SecretFileFsOps = {
          openSync: () => 55,
          fstatSync: () => ({ isFile: () => true, size: 16 }),
          lstatSync: (p: string) => {
            if (p === '/fake/parent') {
              parentCheckCount += 1;
              // Pre-open checks see ino=100; post-open check sees ino=999 (directory substituted!)
              const ino = parentCheckCount >= 3 ? 999 : 100;
              return { isSymbolicLink: () => false, isDirectory: () => true, dev: 1, ino };
            }
            return { isSymbolicLink: () => false, isDirectory: () => true, dev: 1, ino: 50 };
          },
          readSync: () => 0,
          closeSync: (fd) => {
            if (fd === 55) swappedFdClosed = true;
          },
          O_RDONLY: fsConstants.O_RDONLY,
          O_NOFOLLOW: fsConstants.O_NOFOLLOW,
        };
        assert.throws(
          () => readBoundedSecretFile('/fake/parent/sa.json', 1024, 'TS_PARENT_SWAP', swapFsOps),
          (err: unknown) =>
            err instanceof ValidationBlockedError && /substituted concurrently/i.test(err.message)
        );
        assert.equal(swappedFdClosed, true, 'FD MUST be closed when parent substitution is detected');

        // 3. Real Bash validate_secret_file_for_container rejects parent directory symlink!
        const bashParentSym = await runSourcedBash(
          `CONTAINER_UID="${uid}"; CONTAINER_GID="${gid}"; validate_secret_file_for_container "${pathViaParentSymlink}" 262144 "BASH_PARENT_SYM"`
        );
        assert.equal(bashParentSym.exitCode, 2, 'Bash MUST reject parent directory symlink');
        assert.match(bashParentSym.stderr, /parent directory symlinks are prohibited/i);

        // 4. Real Bash rejects `..` traversal in secret file path
        const bashDotDot = await runSourcedBash(
          `CONTAINER_UID="${uid}"; CONTAINER_GID="${gid}"; check_parent_dirs_traversable "${realParent}/../real-parent/sa.json" ${uid} ${gid} "BASH_DOTDOT"`
        );
        assert.equal(bashDotDot.exitCode, 2);
        assert.match(bashDotDot.stderr, /\.\./);

        // 5. Real Bash prepare_ephemeral_secrets_dir rollback when mktemp/write fails on unwritable tmpfs
        // Use sourced Bash functions so the mocks work identically when /tmp is mounted `noexec` inside Docker!
        const roTmpfs = join(tmpDir, 'ro-tmpfs');
        mkdirSync(roTmpfs, { mode: 0o700 });
        const mockRollbackFns = join(tmpDir, 'mock-rollback.sh');
        writeFileSync(
          mockRollbackFns,
          `df() {
  echo "Filesystem Type 1024-blocks Used Available Capacity Mounted on"
  echo "tmpfs tmpfs 65536 0 65536 0% $2"
}
chmod() {
  if [[ "$*" == *"wal_secret_access_key"* ]]; then return 1; fi
  command chmod "$@"
}
`,
          'utf8'
        );

        const failWriteRes = await runSourcedBash(
          `source "${mockRollbackFns}"; CONTAINER_UID="${uid}"; CONTAINER_GID="${gid}"; WAL_KEY_SOURCE="ENV"; WAL_SECRET_SOURCE="ENV"; prepare_ephemeral_secrets_dir`,
          {
            PATH: process.env.PATH,
            FRONTIER_SECRETS_TMPFS_BASE: roTmpfs,
            FRONTIER_WAL_ACCESS_KEY_ID: 'SECRET_KEY_MUST_NOT_PRINT_111',
            FRONTIER_WAL_SECRET_ACCESS_KEY: 'SECRET_VAL_MUST_NOT_PRINT_222',
          }
        );
        assert.equal(failWriteRes.exitCode, 2, 'Partial secret write failure MUST exit 2 (BLOCKED)');
        assert.ok(!failWriteRes.stderr.includes('SECRET_KEY_MUST_NOT_PRINT_111'));
        assert.ok(!failWriteRes.stderr.includes('SECRET_VAL_MUST_NOT_PRINT_222'));
        // Confirm rollback wiped any partially created frontier-val-secrets.* directory!
        const remainingCheck = await runSourcedBash(`ls -A "${roTmpfs}"`);
        assert.equal(remainingCheck.stdout.trim(), '', 'Rollback must remove partial tmpfs secrets dir');

        // 6. Real Bash preflight rejects FRONTIER_WAL_FORCE_PATH_STYLE=false & endpoint with userinfo
        const badPathStylePlan = await runBoundedChildProcess({
          command: 'bash',
          args: ['scripts/validate-frontier-512mib.sh', '--print-plan-only'],
          env: {
            ...buildValidStagingEnv({ FRONTIER_WAL_FORCE_PATH_STYLE: 'false' }),
            PATH: process.env.PATH,
            FRONTIER_NODE_IMAGE: VALID_DIGEST_IMAGE,
            FRONTIER_CONTAINER_UID: String(uid === 0 ? 1000 : uid),
            FRONTIER_CONTAINER_GID: String(gid === 0 ? 1000 : gid),
            FRONTIER_RUN_REAL_INFRA: '1',
          },
          timeoutMs: 10_000,
        });
        assert.equal(badPathStylePlan.exitCode, 2);
        assert.match(badPathStylePlan.stderr, /FORCE_PATH_STYLE/i);

        // 7. Redaction of comma-delimited Authorization: Digest & *.pem/*.key paths
        const digestRedacted = sanitizeDiagnosticText(
          'HTTP 401 | Authorization: Digest username="admin", realm="r2", response="DIGEST_SECRET_HASH_999" | retry=1'
        );
        assert.ok(!digestRedacted.includes('DIGEST_SECRET_HASH_999'));
        assert.ok(digestRedacted.includes('HTTP 401'));
        assert.ok(digestRedacted.includes('retry=1'));

        const keyPathRedacted = sanitizeDiagnosticText('ENOENT /home/ops/tls/client.pem and /var/keys/signing.key');
        assert.ok(!keyPathRedacted.includes('/home/ops/tls/client.pem'));
        assert.ok(!keyPathRedacted.includes('/var/keys/signing.key'));
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  },
];

async function runSuite(): Promise<void> {
  console.log('\n=== FRONTIER VALIDATION SECURITY SUITE (OFFLINE — AUDIT2 HARDENED) ===\n');
  let passed = 0;
  let failed = 0;

  for (const tc of TESTS) {
    const start = Date.now();
    try {
      await tc.run();
      const ms = Date.now() - start;
      console.log(`  [PASS] ${tc.id} (${tc.tier}, ${ms}ms) — ${tc.description}`);
      passed += 1;
    } catch (err) {
      const ms = Date.now() - start;
      console.error(`  [FAIL] ${tc.id} (${tc.tier}, ${ms}ms) — ${tc.description}`);
      console.error(`         ${sanitizeError(err)}`);
      failed += 1;
    }
  }

  console.log(`\n=== SECURITY SUITE SUMMARY: ${passed}/${TESTS.length} PASSED, ${failed} FAILED ===\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

runSuite().catch((err) => {
  console.error('SECURITY SUITE FATAL ERROR:', sanitizeError(err));
  process.exit(1);
});
