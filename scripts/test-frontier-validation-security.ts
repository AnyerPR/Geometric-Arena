/**
 * GEOMETRIC ARENA: FRONTIER — Security Verification Suite for Real-Infra & 512 MiB Validation Scripts
 *
 * Runs 100% LOCALLY / OFFLINE with ZERO access to real Firebase, Cloudflare R2, GCS, or Docker daemon.
 * Verifies SEC-C1, SEC-A1..A6, SEC-M1..M6, SEC-B1..B3, and NEW-01..NEW-08.
 *
 * Explicitly classifies every test by verification tier:
 *   - UNIT              : Pure in-process logic/guard assertions
 *   - EMULATED          : In-memory Firestore / WAL emulator execution
 *   - STATIC / PLAN-ONLY: Script source inspection or `--print-plan-only` (NOT real Docker execution)
 *
 * Usage:
 *   npx tsx scripts/test-frontier-validation-security.ts
 */

import assert from 'node:assert/strict';
import { chmodSync, chownSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  ContainerMemoryMonitor,
  FrontierPaths,
  FrontierTransactionRunner,
  InMemoryWalStorageClient,
  LeaseManager,
  MIB_BYTES,
  WalIntentQueue,
  WalKeyBuilder,
  WalLedgerReconciler,
  type IFirestoreDatabase,
  type IWalStorageClient,
  type MemoryTelemetrySnapshot,
} from '../server/frontier/index.ts';
import { InMemoryFirestoreEmulator } from './frontier/InMemoryFirestoreEmulator.ts';
import {
  BoundedFirestoreAdapter,
  ClientWaitDeadlineError,
  MAX_CREDENTIALS_FILE_BYTES,
  ValidationBlockedError,
  ValidationExecutionController,
  ValidationInterruptedError,
  assertFirestoreDocWithinValidationWorld,
  assertHealthProbeKeyWithinRun,
  assertKeyWithinValidationPrefix,
  buildChildAllowedEnv,
  buildValidatedWorldId,
  cleanupValidationResources,
  extractKnownEnvSecrets,
  isDisallowedEndpointHost,
  maybeRunChildLeaseCheck,
  parseStrictPositiveIntEnv,
  readCgroupSwapLimitRaw,
  resolveCgroupCandidateDirsFromText,
  runBoundedChildProcess,
  sanitizeDiagnosticText,
  sanitizeError,
  validateHttpsWalEndpoint,
  validateRealInfraConfig,
  verifyContainerMemorySnapshot,
} from './validate-frontier-real-infra.ts';

type TestTier = 'UNIT' | 'EMULATED' | 'STATIC / PLAN-ONLY' | 'UNIT + EMULATED' | 'UNIT + CLI';

interface TestCase {
  id: string;
  tier: TestTier;
  description: string;
  run: () => Promise<void> | void;
}

const VALID_DIGEST_IMAGE = `node:22-slim@sha256:${'a'.repeat(64)}`;

function makeValidSaJson(projectId = 'geometric-arena-staging'): string {
  return JSON.stringify({
    type: 'service_account',
    project_id: projectId,
    private_key_id: 'fake_key_id_123456',
    private_key: '-----BEGIN PRIVATE KEY-----\nFAKE_KEY_BODY_ABC123\n-----END PRIVATE KEY-----\n',
    client_email: `staging-validator@${projectId}.iam.gserviceaccount.com`,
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
    externalBytes: 8 * MIB_BYTES,
    arrayBuffersBytes: 4 * MIB_BYTES,
    events: { high: 0, max: 0, oom: 0, oomKill: 0, failcnt: 0 },
    deltaEvents: { high: 0, max: 0, oom: 0, oomKill: 0, failcnt: 0 },
    pressureState: 'OK',
    ...overrides,
  };
}

const tests: TestCase[] = [
  {
    id: 'SEC-T01',
    tier: 'STATIC / PLAN-ONLY',
    description:
      'Docker harness local plan (--print-plan-only, NOT real Docker): offline (--network=none), zero secrets, non-root, hardened, digest-pinned, interruptible background wait & pre-network cgroup gate (SEC-C1, SEC-A5, SEC-M4, NEW-01, NEW-04)',
    run: async () => {
      // 1. Unpinned image MUST be blocked (exit 2)
      const unpinned = await runBoundedChildProcess({
        command: 'bash',
        args: ['scripts/validate-frontier-512mib.sh', '--print-plan-only'],
        env: { PATH: process.env.PATH, FRONTIER_NODE_IMAGE: 'node:22-slim' },
        timeoutMs: 10_000,
      });
      assert.equal(unpinned.exitCode, 2);
      assert.match(unpinned.stderr, /STATUS: BLOCKED/);

      // 2. Root UID 0 MUST be blocked
      const rootRun = await runBoundedChildProcess({
        command: 'bash',
        args: ['scripts/validate-frontier-512mib.sh', '--print-plan-only'],
        env: {
          PATH: process.env.PATH,
          FRONTIER_NODE_IMAGE: VALID_DIGEST_IMAGE,
          FRONTIER_CONTAINER_UID: '0',
        },
        timeoutMs: 10_000,
      });
      assert.equal(rootRun.exitCode, 2);
      assert.match(rootRun.stderr, /root/i);

      // 3. Local mode MUST isolate network & MUST NOT receive host cloud credentials
      const localPlan = await runBoundedChildProcess({
        command: 'bash',
        args: ['scripts/validate-frontier-512mib.sh', '--print-plan-only'],
        env: {
          PATH: process.env.PATH,
          FRONTIER_NODE_IMAGE: VALID_DIGEST_IMAGE,
          FIREBASE_SERVICE_ACCOUNT_JSON: '{"project_id":"prod-secret"}',
          FRONTIER_WAL_SECRET_ACCESS_KEY: 'HOST_SECRET_SHOULD_NOT_ENTER_LOCAL',
          FRONTIER_WAL_ACCESS_KEY_ID: 'HOST_KEY_SHOULD_NOT_ENTER_LOCAL',
        },
        timeoutMs: 10_000,
      });
      assert.equal(localPlan.exitCode, 0, localPlan.stderr);
      assert.match(localPlan.stdout, /EXECUTION: NOT RUN/);
      assert.match(localPlan.stdout, /REAL_INFRA_ENABLED=0/);
      assert.match(localPlan.stdout, /REAL_INFRA_STATUS=NOT RUN/);
      const localLine = localPlan.stdout
        .split('\n')
        .find((l) => l.startsWith('LOCAL_CONTAINER_ARGS='))!;
      assert.ok(localLine, 'Missing LOCAL_CONTAINER_ARGS line');
      assert.ok(localLine.includes('--network=none'));
      assert.ok(localLine.includes('--memory=512m'));
      assert.ok(localLine.includes('--memory-swap=512m'));
      assert.ok(localLine.includes('--init'));
      assert.ok(localLine.includes('--cap-drop=ALL'));
      assert.ok(localLine.includes('--security-opt=no-new-privileges:true'));
      assert.ok(localLine.includes('--read-only'));
      assert.ok(localLine.includes('--pids-limit=128'));
      assert.ok(localLine.includes('--user 1000:1000'));
      assert.ok(!localLine.includes(`${process.cwd()}:/workspace:ro`));
      assert.ok(!localLine.includes('FIREBASE_SERVICE_ACCOUNT_JSON'));
      assert.ok(!localLine.includes('FRONTIER_WAL_SECRET_ACCESS_KEY'));
      assert.ok(!localLine.includes('FRONTIER_WAL_ACCESS_KEY_ID'));
      assert.ok(!localLine.includes('GOOGLE_APPLICATION_CREDENTIALS'));
      assert.ok(!localLine.includes('HOST_SECRET_SHOULD_NOT_ENTER_LOCAL'));

      // 4. Static verification of NEW-01 (background+wait), NEW-04 (Container 2 cgroup gate), NEW-08 (native binary check)
      const harnessSrc = readFileSync(
        resolve(process.cwd(), 'scripts/validate-frontier-512mib.sh'),
        'utf8'
      );
      assert.ok(harnessSrc.includes('run_container_interruptible'));
      assert.ok(harnessSrc.includes('wait "${ACTIVE_CONTAINER_PID}"'));
      assert.ok(harnessSrc.includes("trap 'cleanup_on_exit' EXIT"));
      assert.ok(harnessSrc.includes('REAL_SCRIPT='));
      assert.ok(harnessSrc.includes('${CGROUP_VERIFY_SNIPPET}'));
      assert.ok(harnessSrc.includes('@esbuild/linux-*'));
    },
  },
  {
    id: 'SEC-T02',
    tier: 'STATIC / PLAN-ONLY',
    description:
      'Docker harness real plan (--print-plan-only, NOT real Docker): dual opt-in, conflicting creds blocked, single selected auth forwarded, /run/secrets file mounts instead of -e secrets (SEC-C1, SEC-M5, NEW-03, NEW-06)',
    run: async () => {
      const tmpDir = mkdtempSync(join(tmpdir(), 'frontier-sec-t02-'));
      try {
        const uid = process.getuid ? process.getuid() : 1000;
        const gid = process.getgid ? process.getgid() : 1000;
        const safeUid = uid === 0 ? 1000 : uid;
        const safeGid = gid === 0 ? 1000 : gid;

        const validSaFile = join(tmpDir, 'staging-sa.json');
        writeFileSync(validSaFile, makeValidSaJson('geometric-arena-staging'), 'utf8');
        chmodSync(validSaFile, 0o600);
        if (uid === 0) {
          chownSync(validSaFile, safeUid, safeGid);
        }

        const hugeSaFile = join(tmpDir, 'huge-sa.json');
        writeFileSync(hugeSaFile, 'x'.repeat(MAX_CREDENTIALS_FILE_BYTES + 128), 'utf8');
        chmodSync(hugeSaFile, 0o600);
        if (uid === 0) {
          chownSync(hugeSaFile, safeUid, safeGid);
        }

        // 1. Missing dual opt-in -> BLOCKED (exit 2)
        const missingDualOptIn = await runBoundedChildProcess({
          command: 'bash',
          args: ['scripts/validate-frontier-512mib.sh', '--print-plan-only'],
          env: {
            ...buildValidStagingEnv(),
            PATH: process.env.PATH,
            FRONTIER_NODE_IMAGE: VALID_DIGEST_IMAGE,
            FRONTIER_RUN_REAL_INFRA: '1',
            FRONTIER_ALLOW_REAL_INFRA_VALIDATION: '',
          },
          timeoutMs: 10_000,
        });
        assert.equal(missingDualOptIn.exitCode, 2);
        assert.match(missingDualOptIn.stderr, /STATUS: BLOCKED/);

        // 2. Non-existent GOOGLE_APPLICATION_CREDENTIALS -> BLOCKED (exit 2, SEC-M5)
        const badSaFile = await runBoundedChildProcess({
          command: 'bash',
          args: ['scripts/validate-frontier-512mib.sh', '--print-plan-only'],
          env: {
            ...buildValidStagingEnv({
              FIREBASE_SERVICE_ACCOUNT_JSON: '',
              GOOGLE_APPLICATION_CREDENTIALS: '/nonexistent/path/sa.json',
            }),
            PATH: process.env.PATH,
            FRONTIER_NODE_IMAGE: VALID_DIGEST_IMAGE,
            FRONTIER_RUN_REAL_INFRA: '1',
          },
          timeoutMs: 10_000,
        });
        assert.equal(badSaFile.exitCode, 2);
        assert.match(badSaFile.stderr, /GOOGLE_APPLICATION_CREDENTIALS/);

        // 3. Conflicting Firebase auth sources WITHOUT explicit selector -> BLOCKED (NEW-03)
        const conflictingCreds = await runBoundedChildProcess({
          command: 'bash',
          args: ['scripts/validate-frontier-512mib.sh', '--print-plan-only'],
          env: {
            ...buildValidStagingEnv({
              GOOGLE_APPLICATION_CREDENTIALS: validSaFile,
            }),
            PATH: process.env.PATH,
            FRONTIER_NODE_IMAGE: VALID_DIGEST_IMAGE,
            FRONTIER_CONTAINER_UID: String(safeUid),
            FRONTIER_CONTAINER_GID: String(safeGid),
            FRONTIER_RUN_REAL_INFRA: '1',
          },
          timeoutMs: 10_000,
        });
        assert.equal(conflictingCreds.exitCode, 2);
        assert.match(conflictingCreds.stderr, /Ambiguous Firebase credentials/i);

        // 4. Oversized (> 256 KiB) GOOGLE_APPLICATION_CREDENTIALS -> BLOCKED (NEW-03, NEW-06)
        const oversizedSa = await runBoundedChildProcess({
          command: 'bash',
          args: ['scripts/validate-frontier-512mib.sh', '--print-plan-only'],
          env: {
            ...buildValidStagingEnv({
              FIREBASE_SERVICE_ACCOUNT_JSON: '',
              GOOGLE_APPLICATION_CREDENTIALS: hugeSaFile,
            }),
            PATH: process.env.PATH,
            FRONTIER_NODE_IMAGE: VALID_DIGEST_IMAGE,
            FRONTIER_CONTAINER_UID: String(safeUid),
            FRONTIER_CONTAINER_GID: String(safeGid),
            FRONTIER_RUN_REAL_INFRA: '1',
          },
          timeoutMs: 10_000,
        });
        assert.equal(oversizedSa.exitCode, 2);
        assert.match(oversizedSa.stderr, /exceeds maximum allowed size/i);

        // 4b. 0600 file owned by safeUid:safeGid MUST be BLOCKED for a different container UID (NEW-03)
        const unreadableByContainerUid = await runBoundedChildProcess({
          command: 'bash',
          args: ['scripts/validate-frontier-512mib.sh', '--print-plan-only'],
          env: {
            ...buildValidStagingEnv({
              FIREBASE_SERVICE_ACCOUNT_JSON: '',
              GOOGLE_APPLICATION_CREDENTIALS: validSaFile,
            }),
            PATH: process.env.PATH,
            FRONTIER_NODE_IMAGE: VALID_DIGEST_IMAGE,
            FRONTIER_CONTAINER_UID: String(safeUid + 1),
            FRONTIER_CONTAINER_GID: String(safeGid + 1),
            FRONTIER_RUN_REAL_INFRA: '1',
          },
          timeoutMs: 10_000,
        });
        assert.equal(unreadableByContainerUid.exitCode, 2);
        assert.match(unreadableByContainerUid.stderr, /not readable by container UID:GID/i);

        // 5. Explicit disambiguation forwards ONLY chosen source & mounts secrets via /run/secrets (NEW-03, NEW-06)
        const validRealPlan = await runBoundedChildProcess({
          command: 'bash',
          args: ['scripts/validate-frontier-512mib.sh', '--print-plan-only'],
          env: {
            ...buildValidStagingEnv({
              GOOGLE_APPLICATION_CREDENTIALS: validSaFile,
              FRONTIER_FIREBASE_AUTH_SOURCE: 'CREDENTIALS_FILE',
            }),
            PATH: process.env.PATH,
            FRONTIER_NODE_IMAGE: VALID_DIGEST_IMAGE,
            FRONTIER_CONTAINER_UID: String(safeUid),
            FRONTIER_CONTAINER_GID: String(safeGid),
            FRONTIER_RUN_REAL_INFRA: '1',
          },
          timeoutMs: 10_000,
        });
        assert.equal(validRealPlan.exitCode, 0, validRealPlan.stderr);
        assert.match(validRealPlan.stdout, /REAL_INFRA_ENABLED=1/);
        assert.match(validRealPlan.stdout, /SELECTED_FIREBASE_AUTH=CREDENTIALS_FILE/);
        const localLine = validRealPlan.stdout
          .split('\n')
          .find((l) => l.startsWith('LOCAL_CONTAINER_ARGS='))!;
        const realLine = validRealPlan.stdout
          .split('\n')
          .find((l) => l.startsWith('REAL_CONTAINER_ARGS='))!;

        assert.ok(localLine.includes('--network=none'));
        assert.ok(!localLine.includes('FRONTIER_RUN_REAL_INFRA'));
        assert.ok(realLine.includes('-e FRONTIER_RUN_REAL_INFRA=1'));
        assert.ok(realLine.includes('-e FRONTIER_FIREBASE_AUTH_SOURCE=CREDENTIALS_FILE'));
        assert.ok(realLine.includes('-e GOOGLE_APPLICATION_CREDENTIALS=/run/secrets/gcp-sa.json'));
        // Chosen source is CREDENTIALS_FILE -> must NOT forward FIREBASE_SERVICE_ACCOUNT_JSON*
        assert.ok(!realLine.includes('FIREBASE_SERVICE_ACCOUNT_JSON'));
        // WAL secrets must be passed via *_FILE under /run/secrets/frontier, NEVER raw -e values (NEW-06)
        assert.ok(realLine.includes('FRONTIER_WAL_ACCESS_KEY_ID_FILE=/run/secrets/frontier/wal_access_key_id'));
        assert.ok(realLine.includes('FRONTIER_WAL_SECRET_ACCESS_KEY_FILE=/run/secrets/frontier/wal_secret_access_key'));
        assert.ok(!realLine.includes('-e FRONTIER_WAL_ACCESS_KEY_ID '));
        assert.ok(!realLine.includes('-e FRONTIER_WAL_SECRET_ACCESS_KEY '));
        assert.ok(!validRealPlan.stdout.includes('SuperSecretStagingWalKey_987654321'));
        assert.ok(!validRealPlan.stdout.includes('FAKE_KEY_BODY_ABC123'));
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  },
  {
    id: 'SEC-T03',
    tier: 'UNIT + CLI',
    description:
      'Fail-closed config, credential file validation (valid/wrong-project/corrupt/dir/>256KiB/no-TOCTOU), conflicting auth rejection, WAL *_FILE, strict int parsing, and CLI exit 2 (SEC-A1, NEW-03, NEW-06, NEW-07, NEW-08)',
    run: async () => {
      const tmpDir = mkdtempSync(join(tmpdir(), 'frontier-sec-t03-'));
      try {
        const validSaFile = join(tmpDir, 'valid-sa.json');
        const wrongProjFile = join(tmpDir, 'wrong-proj-sa.json');
        const corruptJsonFile = join(tmpDir, 'corrupt-sa.json');
        const oversizedFile = join(tmpDir, 'oversized-sa.json');
        const subDirPath = join(tmpDir, 'subdir-not-a-file');
        const walKeyFile = join(tmpDir, 'wal-key');
        const walSecretFile = join(tmpDir, 'wal-secret');

        writeFileSync(validSaFile, makeValidSaJson('geometric-arena-staging'), 'utf8');
        writeFileSync(wrongProjFile, makeValidSaJson('geometric-arena-prod'), 'utf8');
        writeFileSync(corruptJsonFile, '{"private_key":"SECRET_CORRUPT_FILE_LEAK_777"', 'utf8');
        writeFileSync(oversizedFile, 'a'.repeat(MAX_CREDENTIALS_FILE_BYTES + 10), 'utf8');
        mkdtempSync(join(tmpDir, 'nested-'));
        writeFileSync(walKeyFile, 'AKIA_FROM_FILE_123456\n', 'utf8');
        writeFileSync(walSecretFile, 'SECRET_FROM_FILE_987654321\n', 'utf8');

        // 1. Valid inline SA baseline
        const okCfg = validateRealInfraConfig(buildValidStagingEnv());
        assert.equal(okCfg.expectedProjectId, 'geometric-arena-staging');
        assert.equal(okCfg.walBucket, 'frontier-wal-staging');
        assert.match(okCfg.worldId, /^frontier_validation_\d+_[a-f0-9]{16}$/);

        // 2. Valid GOOGLE_APPLICATION_CREDENTIALS file -> PASS & retains parsedServiceAccount (NEW-06 no-TOCTOU)
        const fileCfg = validateRealInfraConfig(
          buildValidStagingEnv({
            FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
            GOOGLE_APPLICATION_CREDENTIALS: validSaFile,
          })
        );
        assert.equal(fileCfg.authMode, 'CREDENTIALS_FILE');
        assert.ok(fileCfg.parsedServiceAccount, 'Service account file MUST be retained for cert(parsedFile)');
        assert.equal(fileCfg.parsedServiceAccount?.project_id, 'geometric-arena-staging');

        // 3. GOOGLE_APPLICATION_CREDENTIALS with wrong project_id -> BLOCKED
        assert.throws(
          () =>
            validateRealInfraConfig(
              buildValidStagingEnv({
                FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
                GOOGLE_APPLICATION_CREDENTIALS: wrongProjFile,
              })
            ),
          ValidationBlockedError
        );

        // 4. GOOGLE_APPLICATION_CREDENTIALS with corrupt JSON -> BLOCKED & ZERO secret leakage
        let corruptErr = '';
        try {
          validateRealInfraConfig(
            buildValidStagingEnv({
              FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
              GOOGLE_APPLICATION_CREDENTIALS: corruptJsonFile,
            })
          );
        } catch (err) {
          assert.ok(err instanceof ValidationBlockedError);
          corruptErr = sanitizeError(err);
        }
        assert.ok(corruptErr.length > 0);
        assert.ok(!corruptErr.includes('SECRET_CORRUPT_FILE_LEAK_777'));

        // 5. GOOGLE_APPLICATION_CREDENTIALS pointing to a directory -> BLOCKED
        assert.throws(
          () =>
            validateRealInfraConfig(
              buildValidStagingEnv({
                FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
                GOOGLE_APPLICATION_CREDENTIALS: tmpDir,
              })
            ),
          ValidationBlockedError
        );
        assert.throws(
          () =>
            validateRealInfraConfig(
              buildValidStagingEnv({
                FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
                GOOGLE_APPLICATION_CREDENTIALS: subDirPath, // non-existent
              })
            ),
          ValidationBlockedError
        );

        // 6. GOOGLE_APPLICATION_CREDENTIALS exceeding 256 KiB -> BLOCKED
        assert.throws(
          () =>
            validateRealInfraConfig(
              buildValidStagingEnv({
                FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
                GOOGLE_APPLICATION_CREDENTIALS: oversizedFile,
              })
            ),
          ValidationBlockedError
        );

        // 7. Conflicting auth sources (both GOOGLE_APPLICATION_CREDENTIALS and FIREBASE_SERVICE_ACCOUNT_JSON) -> BLOCKED (NEW-03)
        assert.throws(
          () =>
            validateRealInfraConfig(
              buildValidStagingEnv({
                GOOGLE_APPLICATION_CREDENTIALS: validSaFile,
              })
            ),
          ValidationBlockedError
        );

        // 8. Explicit disambiguation via FRONTIER_FIREBASE_AUTH_SOURCE -> PASS
        const disambigCfg = validateRealInfraConfig(
          buildValidStagingEnv({
            GOOGLE_APPLICATION_CREDENTIALS: validSaFile,
            FRONTIER_FIREBASE_AUTH_SOURCE: 'CREDENTIALS_FILE',
          })
        );
        assert.equal(disambigCfg.authMode, 'CREDENTIALS_FILE');

        // 9. WAL credentials via *_FILE (NEW-06) + conflict rejection
        const walFileCfg = validateRealInfraConfig(
          buildValidStagingEnv({
            FRONTIER_WAL_ACCESS_KEY_ID: undefined,
            FRONTIER_WAL_SECRET_ACCESS_KEY: undefined,
            FRONTIER_WAL_ACCESS_KEY_ID_FILE: walKeyFile,
            FRONTIER_WAL_SECRET_ACCESS_KEY_FILE: walSecretFile,
          })
        );
        assert.equal(walFileCfg.walAccessKeyId, 'AKIA_FROM_FILE_123456');
        assert.equal(walFileCfg.walSecretAccessKey, 'SECRET_FROM_FILE_987654321');
        assert.throws(
          () =>
            validateRealInfraConfig(
              buildValidStagingEnv({
                FRONTIER_WAL_ACCESS_KEY_ID_FILE: walKeyFile,
              })
            ),
          ValidationBlockedError
        );

        // 10. Missing opt-in, silent ADC, mismatched bucket/isolation, bad prefix -> BLOCKED
        assert.throws(
          () => validateRealInfraConfig(buildValidStagingEnv({ FRONTIER_ALLOW_REAL_INFRA_VALIDATION: 'false' })),
          ValidationBlockedError
        );
        assert.throws(
          () =>
            validateRealInfraConfig(
              buildValidStagingEnv({
                FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
                GOOGLE_APPLICATION_CREDENTIALS: undefined,
              })
            ),
          ValidationBlockedError
        );
        const adcCfg = validateRealInfraConfig(
          buildValidStagingEnv({
            FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
            GOOGLE_APPLICATION_CREDENTIALS: undefined,
            FRONTIER_ALLOW_EXPLICIT_ADC: 'true',
            FIREBASE_PROJECT_ID: 'geometric-arena-staging',
          })
        );
        assert.equal(adcCfg.authMode, 'EXPLICIT_ADC');
        assert.throws(
          () =>
            validateRealInfraConfig(
              buildValidStagingEnv({
                FIREBASE_SERVICE_ACCOUNT_JSON: undefined,
                GOOGLE_APPLICATION_CREDENTIALS: undefined,
                FRONTIER_ALLOW_EXPLICIT_ADC: 'true',
                FIREBASE_PROJECT_ID: 'geometric-arena-prod',
              })
            ),
          ValidationBlockedError
        );
        assert.throws(
          () => validateRealInfraConfig(buildValidStagingEnv({ FRONTIER_WAL_BUCKET: 'frontier-wal-production' })),
          ValidationBlockedError
        );
        assert.throws(
          () => validateRealInfraConfig(buildValidStagingEnv({ FRONTIER_WAL_STAGING_BUCKET_ISOLATED: 'false' })),
          ValidationBlockedError
        );
        assert.throws(() => buildValidatedWorldId('prod_world_'), ValidationBlockedError);
        assert.throws(() => buildValidatedWorldId('frontier_validation_/../accounts'), ValidationBlockedError);

        // 11. Strict numeric env validation (NEW-08)
        assert.equal(parseStrictPositiveIntEnv('512', 512, 64, 65536, 'FRONTIER_EXPECT_CGROUP_LIMIT_MIB'), 512);
        assert.throws(
          () => parseStrictPositiveIntEnv('0', 512, 64, 65536, 'FRONTIER_EXPECT_CGROUP_LIMIT_MIB'),
          ValidationBlockedError
        );
        assert.throws(
          () => parseStrictPositiveIntEnv('abc', 512, 64, 65536, 'FRONTIER_EXPECT_CGROUP_LIMIT_MIB'),
          ValidationBlockedError
        );
        assert.throws(
          () => validateRealInfraConfig(buildValidStagingEnv({ FRONTIER_EXPECT_CGROUP_LIMIT_MIB: '0' })),
          ValidationBlockedError
        );

        // 12. CLI invocation without opt-in exits 2 (BLOCKED), NEVER 0 (PASS)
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
  {
    id: 'SEC-T04',
    tier: 'UNIT',
    description:
      'SSRF protection blocks IPv4 private/metadata/octal/integer, IPv4-mapped IPv6, IPv6 link-local/ULA/::/::1/multicast, metadata hostnames, and enforces storage host allowlist (SEC-M2, NEW-05)',
    run: () => {
      // Disallowed URLs (scheme, credentials, IPv4, IPv6, metadata, non-allowlisted public hosts)
      const disallowedEndpoints = [
        'http://staging.r2.cloudflarestorage.com',
        'https://user:pass@staging.r2.cloudflarestorage.com',
        'https://127.0.0.1:9000',
        'https://0177.0.0.1/',
        'https://2130706433/',
        'https://169.254.169.254/latest/meta-data',
        'https://10.0.0.5/',
        'https://172.16.0.1/',
        'https://192.168.1.1/',
        'https://100.64.0.1/',
        'https://0.0.0.0/',
        'https://[::1]/',
        'https://[::]/',
        'https://[::ffff:169.254.169.254]/',
        'https://[::ffff:127.0.0.1]/',
        'https://[::ffff:a9fe:a9fe]/',
        'https://[fe80::1]/',
        'https://[febf::abcd]/',
        'https://[fc00::1]/',
        'https://[fd12:3456:789a::1]/',
        'https://[ff02::1]/',
        'https://[64:ff9b::169.254.169.254]/',
        'https://localhost/',
        'https://localhost./',
        'https://metadata/',
        'https://metadata./',
        'https://metadata.google.internal/',
        'https://metadata.google.internal./',
        'https://storage.internal/',
        'https://singlelabel/',
        'https://unlisted-public-host.example.com/',
      ];
      for (const bad of disallowedEndpoints) {
        assert.throws(
          () => validateHttpsWalEndpoint(bad),
          ValidationBlockedError,
          `Expected endpoint to be blocked: ${bad}`
        );
      }

      // Direct structural host checks
      assert.equal(isDisallowedEndpointHost('[::ffff:a9fe:a9fe]'), true);
      assert.equal(isDisallowedEndpointHost('fe80::1%eth0'), true);
      assert.equal(isDisallowedEndpointHost('metadata.google.internal.'), true);
      assert.equal(isDisallowedEndpointHost('staging.r2.cloudflarestorage.com'), false);

      // Default supported storage providers PASS
      assert.equal(
        validateHttpsWalEndpoint('https://acct123.r2.cloudflarestorage.com/'),
        'https://acct123.r2.cloudflarestorage.com'
      );
      assert.equal(
        validateHttpsWalEndpoint('https://storage.googleapis.com'),
        'https://storage.googleapis.com'
      );
      assert.equal(
        validateHttpsWalEndpoint('https://s3.us-east-1.amazonaws.com'),
        'https://s3.us-east-1.amazonaws.com'
      );

      // Explicit custom staging storage allowlist works ONLY for public hosts, NEVER private/metadata
      assert.equal(
        validateHttpsWalEndpoint('https://s3.staging.example.com', 's3.staging.example.com'),
        'https://s3.staging.example.com'
      );
      assert.throws(
        () => validateHttpsWalEndpoint('https://metadata.google.internal', 'metadata.google.internal'),
        ValidationBlockedError
      );
      assert.throws(
        () => validateHttpsWalEndpoint('https://[fe80::1]', '[fe80::1]'),
        ValidationBlockedError
      );
    },
  },
  {
    id: 'SEC-T05',
    tier: 'EMULATED',
    description:
      'Prefix-revalidated R2 cleanup, run-scoped _health/ cleanup, paginated Firestore cleanup (>1 page), and concurrent-run & legacy isolation (SEC-A2, SEC-A3, NEW-08)',
    run: async () => {
      const worldA = 'frontier_validation_1700000000000_0123456789abcdef';
      const worldB = 'frontier_validation_1700000000001_fedcba9876543210';
      const probeA = 'frontier_validation_probe_0123456789abcdef';
      const probeB = 'frontier_validation_probe_fedcba9876543210';

      // Unit guard assertions
      assert.doesNotThrow(() =>
        assertKeyWithinValidationPrefix(worldA, `pending/${worldA}/`, `pending/${worldA}/op1.wal.json.gz`)
      );
      assert.throws(() =>
        assertKeyWithinValidationPrefix(worldA, `pending/${worldA}/`, `pending/prod_world/op1.wal.json.gz`)
      );
      assert.throws(() =>
        assertKeyWithinValidationPrefix(worldA, `pending/${worldA}/`, `pending/${worldB}/op1.wal.json.gz`)
      );
      assert.throws(() =>
        assertKeyWithinValidationPrefix(worldA, `pending/${worldA}/`, `pending/${worldA}/../prod/x`)
      );
      assert.throws(() => assertKeyWithinValidationPrefix(worldA, `_health/`, `_health/probe_1.json`));

      assert.doesNotThrow(() =>
        assertHealthProbeKeyWithinRun(probeA, WalKeyBuilder.healthProbe(probeA, 'deadbeef'))
      );
      assert.throws(() =>
        assertHealthProbeKeyWithinRun(probeA, WalKeyBuilder.healthProbe(probeB, 'deadbeef'))
      );

      assert.doesNotThrow(() => assertFirestoreDocWithinValidationWorld(worldA, `frontier_worlds/${worldA}`));
      assert.doesNotThrow(() =>
        assertFirestoreDocWithinValidationWorld(worldA, `frontier_worlds/${worldA}/chunks/0,0`)
      );
      assert.throws(() => assertFirestoreDocWithinValidationWorld(worldA, `accounts/user_1`));
      assert.throws(() => assertFirestoreDocWithinValidationWorld(worldA, `frontier_worlds/prod_world`));
      assert.throws(() =>
        assertFirestoreDocWithinValidationWorld(worldA, `frontier_worlds/${worldB}/chunks/0,0`)
      );
      assert.throws(() => assertFirestoreDocWithinValidationWorld(worldA, `frontier_worlds/${worldA}/chunks`));

      // End-to-end cleanup isolation & pagination test with emulated DB + adversarial WAL client
      const db = new InMemoryFirestoreEmulator();
      const baseWal = new InMemoryWalStorageClient();
      const txRunner = new FrontierTransactionRunner(db);
      const leaseManager = new LeaseManager(db, txRunner);

      db.seedDoc('accounts/real_player_1', { username: 'alice' });
      db.seedDoc('frontier_worlds/real_prod_world', { worldId: 'real_prod_world', worldState: 'READY' });
      db.seedDoc(`frontier_worlds/${worldB}`, { worldId: worldB, worldState: 'READY' });
      db.seedDoc(`frontier_worlds/${worldB}/chunks/0,0`, { chunkKey: '0,0' });

      const leaseA = await leaseManager.acquireWorldLease({
        worldId: worldA,
        hostInstanceId: 'host_a',
        roomId: 'room_a',
        createIfMissingPreset: 'COMPACT',
      });
      // Seed 12 chunks so pageSize=5 exercises 3 pagination rounds (NEW-08)
      for (let i = 0; i < 12; i++) {
        db.seedDoc(`frontier_worlds/${worldA}/chunks/${i},0`, { chunkKey: `${i},0` });
      }
      db.seedDoc(`frontier_worlds/${worldA}/system/world_meta`, { seed: 's' });
      db.seedDoc(`frontier_worlds/${worldA}/applied_ops/op1`, { commitOpId: 'op1' });

      // Seed R2 objects across all 4 prefixes + run-scoped _health + concurrent run _health + prod
      const probeAKey = WalKeyBuilder.healthProbe(probeA, 'nonce1234');
      const probeBKey = WalKeyBuilder.healthProbe(probeB, 'nonce9999');
      await baseWal.putObject(probeAKey, Buffer.from('{}'), 'application/json');
      await baseWal.putObject(probeBKey, Buffer.from('{}'), 'application/json');
      await baseWal.putObject(`pending/${worldA}/op1.wal.json.gz`, Buffer.from('a'), 'application/gzip');
      await baseWal.putObject(`parts/${worldA}/mf1/part_0000.json.gz`, Buffer.from('b'), 'application/gzip');
      await baseWal.putObject(`quarantine/${worldA}/q1.wal.json.gz`, Buffer.from('c'), 'application/gzip');
      await baseWal.putObject(`late_fenced/${worldA}/lf1.wal.json.gz`, Buffer.from('d'), 'application/gzip');
      await baseWal.putObject(`pending/${worldB}/opB.wal.json.gz`, Buffer.from('e'), 'application/gzip');
      await baseWal.putObject(`pending/prod_world/real.wal.json.gz`, Buffer.from('f'), 'application/gzip');

      const adversarialWal: IWalStorageClient = {
        putObject: (...a) => baseWal.putObject(...a),
        getObject: (...a) => baseWal.getObject(...a),
        headObject: (...a) => baseWal.headObject(...a),
        deleteObject: (...a) => baseWal.deleteObject(...a),
        copyObject: (...a) => baseWal.copyObject(...a),
        listPrefix: async (prefix) => {
          const legit = await baseWal.listPrefix(prefix);
          if (prefix === `pending/${worldA}/`) {
            return [
              ...legit,
              { key: 'pending/prod_world/real.wal.json.gz', sizeBytes: 1, lastModifiedMs: Date.now() },
            ];
          }
          return legit;
        },
      };

      const res = await cleanupValidationResources({
        worldId: worldA,
        db,
        wal: adversarialWal,
        leaseManager,
        activeLeases: [leaseA],
        probeInstanceId: probeA,
        pageSize: 5,
      });

      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => e.includes('escapes expected validation prefix')));
      assert.equal(baseWal.hasRawKey('pending/prod_world/real.wal.json.gz'), true);
      assert.equal(baseWal.hasRawKey(`pending/${worldB}/opB.wal.json.gz`), true);
      assert.equal(baseWal.hasRawKey(probeBKey), true, 'Other run _health probe MUST survive');
      assert.equal(baseWal.hasRawKey(probeAKey), false, 'Current run _health probe MUST be cleaned');

      assert.equal(baseWal.hasRawKey(`pending/${worldA}/op1.wal.json.gz`), false);
      assert.equal(baseWal.hasRawKey(`parts/${worldA}/mf1/part_0000.json.gz`), false);
      assert.equal(baseWal.hasRawKey(`quarantine/${worldA}/q1.wal.json.gz`), false);
      assert.equal(baseWal.hasRawKey(`late_fenced/${worldA}/lf1.wal.json.gz`), false);

      // All 12 paginated chunks + metadata + header cleaned; legacy & worldB preserved
      for (let i = 0; i < 12; i++) {
        assert.equal((await db.getDoc(`frontier_worlds/${worldA}/chunks/${i},0`)).exists, false);
      }
      assert.equal((await db.getDoc(`frontier_worlds/${worldA}`)).exists, false);
      assert.equal((await db.getDoc('accounts/real_player_1')).exists, true);
      assert.equal((await db.getDoc('frontier_worlds/real_prod_world')).exists, true);
      assert.equal((await db.getDoc(`frontier_worlds/${worldB}`)).exists, true);
    },
  },
  {
    id: 'SEC-T06',
    tier: 'UNIT',
    description:
      'Sanitization redacts PEM, Bearer, SigV4, colon/equals headers (X-Amz-Security-Token:, x-goog-api-key:), JSON keys, extractKnownEnvSecrets, and child allowlist forwards only selected Firebase auth (SEC-A4, NEW-03, NEW-08)',
    run: () => {
      const secretKey = 'MySuperSecretR2Key_XYZ987654';
      const dirtyMessage = [
        'Failed request Authorization: Bearer eyJhbGciOiJSUzI1NiJ9.secretpayload.sig',
        'Header: AWS4-HMAC-SHA256 Credential=AKIA12345/20261228/auto/s3/aws4_request, Signature=deadbeef1234',
        'ColonHeader1: X-Amz-Security-Token: FwoGZXIvYXdzEBYaD_COLON_SECRET_12345',
        'ColonHeader2: x-goog-api-key: AIzaSyColonSecretApiKey987654',
        'Signed URL: https://bucket.r2.dev/obj?X-Amz-Signature=cafebabe&X-Amz-Credential=AKIA12345&X-Goog-Signature=abcd',
        'Basic URL: https://admin:topsecretpass@example.com/path',
        'PEM: -----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEF\n-----END PRIVATE KEY-----',
        `JSON: {"private_key":"secret_pem","secretAccessKey":"${secretKey}"}`,
      ].join(' | ');

      const cleaned = sanitizeDiagnosticText(dirtyMessage, [secretKey]);
      assert.ok(!cleaned.includes('secretpayload'));
      assert.ok(!cleaned.includes('deadbeef1234'));
      assert.ok(!cleaned.includes('FwoGZXIvYXdzEBYaD_COLON_SECRET_12345'));
      assert.ok(!cleaned.includes('AIzaSyColonSecretApiKey987654'));
      assert.ok(!cleaned.includes('cafebabe'));
      assert.ok(!cleaned.includes('topsecretpass'));
      assert.ok(!cleaned.includes('MIIEvQIBADANBgkqhkiG9w0BAQEF'));
      assert.ok(!cleaned.includes(secretKey));
      assert.ok(!cleaned.includes('AKIA12345'));

      // extractKnownEnvSecrets captures WAL + SA secrets safely even on malformed JSON
      const envSecrets = extractKnownEnvSecrets({
        FRONTIER_WAL_SECRET_ACCESS_KEY: 'ENV_SECRET_TO_REDACT_123',
        FIREBASE_SERVICE_ACCOUNT_JSON: '{"private_key":"BROKEN_JSON_SECRET_456',
      });
      const redactedGlobal = sanitizeError(
        new Error('Crash with ENV_SECRET_TO_REDACT_123 and {"private_key":"BROKEN_JSON_SECRET_456'),
        envSecrets
      );
      assert.ok(!redactedGlobal.includes('ENV_SECRET_TO_REDACT_123'));
      assert.ok(!redactedGlobal.includes('BROKEN_JSON_SECRET_456'));

      // Child allowlist strips WAL secrets/files & forwards ONLY selected Firebase auth source
      const childEnv = buildChildAllowedEnv(
        {
          ...buildValidStagingEnv(),
          GOOGLE_APPLICATION_CREDENTIALS: '/run/secrets/gcp-sa.json',
          FRONTIER_WAL_ACCESS_KEY_ID_FILE: '/run/secrets/frontier/wal_access_key_id',
          FRONTIER_WAL_SECRET_ACCESS_KEY_FILE: '/run/secrets/frontier/wal_secret_access_key',
          PATH: '/usr/bin',
          STRIPE_SECRET_KEY: 'sk_live_must_not_leak',
        },
        'CREDENTIALS_FILE'
      );
      assert.equal(childEnv.GOOGLE_APPLICATION_CREDENTIALS, '/run/secrets/gcp-sa.json');
      assert.equal(childEnv.FIREBASE_SERVICE_ACCOUNT_JSON, undefined);
      assert.equal(childEnv.FRONTIER_WAL_ACCESS_KEY_ID, undefined);
      assert.equal(childEnv.FRONTIER_WAL_SECRET_ACCESS_KEY, undefined);
      assert.equal(childEnv.FRONTIER_WAL_ACCESS_KEY_ID_FILE, undefined);
      assert.equal(childEnv.FRONTIER_WAL_SECRET_ACCESS_KEY_FILE, undefined);
      assert.equal(childEnv.STRIPE_SECRET_KEY, undefined);
      assert.equal(childEnv.FRONTIER_FIREBASE_AUTH_SOURCE, 'CREDENTIALS_FILE');
    },
  },
  {
    id: 'SEC-T07',
    tier: 'EMULATED',
    description:
      'Every cleanup failure path (R2 deleteObject, R2 listPrefix, AND Firestore deleteDoc) marks cleanup FAIL (ok=false) without infinite pagination loops (SEC-A3, NEW-07, NEW-08)',
    run: async () => {
      const worldId = 'frontier_validation_1700000000002_aabbccddeeff0011';
      const db = new InMemoryFirestoreEmulator();
      const baseWal = new InMemoryWalStorageClient();
      const txRunner = new FrontierTransactionRunner(db);
      const leaseManager = new LeaseManager(db, txRunner);

      const lease = await leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'h1',
        roomId: 'r1',
        createIfMissingPreset: 'COMPACT',
      });
      await baseWal.putObject(
        WalKeyBuilder.pendingPrefix(worldId) + 'op1.wal.json.gz',
        Buffer.from('x'),
        'application/gzip'
      );

      // Case A: R2 deleteObject throws -> ok MUST be false
      const failingDeleteWal: IWalStorageClient = {
        putObject: (...a) => baseWal.putObject(...a),
        getObject: (...a) => baseWal.getObject(...a),
        headObject: (...a) => baseWal.headObject(...a),
        listPrefix: (...a) => baseWal.listPrefix(...a),
        copyObject: (...a) => baseWal.copyObject(...a),
        deleteObject: async () => {
          throw new Error('Injected R2 503 during cleanup delete');
        },
      };
      const resA = await cleanupValidationResources({
        worldId,
        db,
        wal: failingDeleteWal,
        leaseManager,
        activeLeases: [lease],
      });
      assert.equal(resA.ok, false);
      assert.ok(resA.errors.some((e) => e.includes('Injected R2 503')));

      // Case B: R2 listPrefix throws -> ok MUST be false (NEW-07)
      const failingListWal: IWalStorageClient = {
        putObject: (...a) => baseWal.putObject(...a),
        getObject: (...a) => baseWal.getObject(...a),
        headObject: (...a) => baseWal.headObject(...a),
        copyObject: (...a) => baseWal.copyObject(...a),
        deleteObject: (...a) => baseWal.deleteObject(...a),
        listPrefix: async () => {
          throw new Error('Injected R2 403 AccessDenied on listPrefix');
        },
      };
      const resB = await cleanupValidationResources({
        worldId,
        db,
        wal: failingListWal,
        leaseManager,
        activeLeases: [],
      });
      assert.equal(resB.ok, false);
      assert.ok(resB.errors.some((e) => e.includes('Injected R2 403 AccessDenied on listPrefix')));

      // Case C: Firestore deleteDoc throws -> ok MUST be false & terminate without infinite pagination
      db.seedDoc(`frontier_worlds/${worldId}`, { worldId, worldState: 'READY' });
      db.seedDoc(`frontier_worlds/${worldId}/chunks/0,0`, { chunkKey: '0,0' });
      const failingDb: IFirestoreDatabase = {
        getDoc: (p) => db.getDoc(p),
        queryCollection: (c, f, o, l) => db.queryCollection(c, f, o, l),
        setDoc: (p, d, o) => db.setDoc(p, d, o),
        updateDoc: (p, d) => db.updateDoc(p, d),
        runSingleAttemptTransaction: (fn, o) => db.runSingleAttemptTransaction(fn, o),
        deleteDoc: async () => {
          throw new Error('Injected Firestore PERMISSION_DENIED on cleanup');
        },
      };
      const resC = await cleanupValidationResources({
        worldId,
        db: failingDb,
        wal: new InMemoryWalStorageClient(),
        leaseManager,
        activeLeases: [],
        pageSize: 1,
      });
      assert.equal(resC.ok, false);
      assert.ok(resC.errors.some((e) => e.includes('PERMISSION_DENIED')));
    },
  },
  {
    id: 'SEC-T08',
    tier: 'UNIT + EMULATED',
    description:
      'Child timeout, BoundedFirestoreAdapter, --child-lease-try (denied + unexpected acquire/release), ValidationExecutionController cooperative cancellation, and SIGINT/SIGTERM process handling (SEC-M1, SEC-M6, NEW-01, NEW-02, NEW-07, NEW-08)',
    run: async () => {
      // 1. Child process timeout -> killed cleanly, zero orphan
      let spawnedPid: number | undefined;
      const startMs = Date.now();
      const timedOutRes = await runBoundedChildProcess({
        command: process.execPath,
        args: ['-e', 'setInterval(() => {}, 1000);'],
        env: { PATH: process.env.PATH },
        timeoutMs: 250,
        killGraceMs: 200,
        onChildSpawned: (c) => {
          if (c?.pid) spawnedPid = c.pid;
        },
      });
      assert.equal(timedOutRes.timedOut, true);
      assert.ok(Date.now() - startMs < 3000);
      assert.ok(spawnedPid !== undefined);
      assert.throws(() => process.kill(spawnedPid!, 0), /ESRCH/);

      // 2. Invalid binary -> rejected cleanly via error event
      await assert.rejects(
        () =>
          runBoundedChildProcess({
            command: '/nonexistent_frontier_binary_xyz',
            args: [],
            env: {},
            timeoutMs: 2000,
          }),
        /Child process spawn error/
      );

      // 3. BoundedFirestoreAdapter honest client wait deadline (SEC-M6)
      const neverEndingDb: IFirestoreDatabase = {
        getDoc: () => new Promise(() => {}),
        queryCollection: () => new Promise(() => {}),
        setDoc: () => new Promise(() => {}),
        updateDoc: () => new Promise(() => {}),
        deleteDoc: () => new Promise(() => {}),
        runSingleAttemptTransaction: () => new Promise(() => {}),
      };
      const bounded = new BoundedFirestoreAdapter(neverEndingDb, 80);
      await assert.rejects(
        () => bounded.getDoc('frontier_worlds/frontier_validation_test'),
        (err: unknown) => {
          assert.ok(err instanceof ClientWaitDeadlineError);
          assert.match(err.message, /stopped waiting/i);
          assert.match(err.message, /not guaranteed/i);
          return true;
        }
      );

      // 4. --child-lease-try emulated execution (NEW-07 & NEW-08)
      const db = new InMemoryFirestoreEmulator();
      const txRunner = new FrontierTransactionRunner(db);
      const leaseManager = new LeaseManager(db, txRunner);
      const worldId = buildValidatedWorldId(undefined);
      const parentLease = await leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'parent_host',
        roomId: 'parent_room',
        createIfMissingPreset: 'COMPACT',
      });

      // 4a. Parent holds lease -> child MUST receive DENIED_EXPECTED (exit 0)
      let childOut = '';
      const deniedRes = await maybeRunChildLeaseCheck({
        argv: ['node', 'script.ts', '--child-lease-try', '--world-id', worldId],
        env: buildValidStagingEnv(),
        createLeaseManager: () => leaseManager,
        writeStdout: (s) => {
          childOut += s;
        },
      });
      assert.equal(deniedRes.handled, true);
      assert.equal(deniedRes.exitCode, 0);
      assert.match(childOut, /CHILD_RESULT:DENIED_EXPECTED/);

      // 4b. Parent releases lease -> child acquires unexpectedly (exit 1) AND releases cleanly
      await leaseManager.releaseWorldLease(parentLease);
      let unexpOut = '';
      const unexpRes = await maybeRunChildLeaseCheck({
        argv: ['node', 'script.ts', '--child-lease-try', '--world-id', worldId],
        env: buildValidStagingEnv(),
        createLeaseManager: () => leaseManager,
        writeStdout: (s) => {
          unexpOut += s;
        },
      });
      assert.equal(unexpRes.handled, true);
      assert.equal(unexpRes.exitCode, 1);
      assert.match(unexpOut, /CHILD_RESULT:ACQUIRED_UNEXPECTEDLY/);
      // Confirm child released its unexpected lease so another host can acquire immediately
      const reacquired = await leaseManager.acquireWorldLease({
        worldId,
        hostInstanceId: 'post_child_host',
        roomId: 'post_child_room',
      });
      await leaseManager.releaseWorldLease(reacquired);

      // 5. ValidationExecutionController cooperative cancellation & lease registration (NEW-02)
      const controller = new ValidationExecutionController();
      assert.equal(controller.markInterrupted('SIGTERM'), true);
      assert.equal(controller.markInterrupted('SIGINT'), false); // idempotent
      assert.throws(() => controller.assertNotInterrupted('step_5'), ValidationInterruptedError);

      // In-flight lease acquisition registers handle immediately even when interrupted mid-flight
      const controller2 = new ValidationExecutionController();
      let resolveAcquire!: (val: typeof parentLease) => void;
      const acquirePromise = controller2.acquireAndRegisterLease(
        () =>
          new Promise((res) => {
            resolveAcquire = res;
          }),
        'acquire_mid_signal'
      );
      controller2.markInterrupted('SIGINT');
      resolveAcquire(parentLease);
      await assert.rejects(() => acquirePromise, ValidationInterruptedError);
      assert.equal(controller2.getActiveLeases().length, 1);
      assert.equal(controller2.getActiveLeases()[0], parentLease);

      // Settlement waits for fast op and bounds stalled op
      const settleClean = await controller2.waitForInFlightSettlement(200);
      assert.equal(settleClean.allSettled, true);
      controller2.trackInFlight(new Promise(() => {})); // intentionally hung op
      const settleHung = await controller2.waitForInFlightSettlement(80);
      assert.equal(settleHung.allSettled, false);
      assert.equal(settleHung.unsettledCount, 1);

      // 6. Real OS SIGTERM & SIGINT responsiveness of background+wait pattern (NEW-01 / NEW-07 offline)
      for (const sig of ['TERM', 'INT'] as const) {
        const expectedCode = sig === 'INT' ? 130 : 143;
        const bashTrapScript = `
          set -euo pipefail
          PID=""
          on_sig() {
            [[ -n "\${PID}" ]] && kill -TERM "\${PID}" 2>/dev/null || true
            wait "\${PID}" 2>/dev/null || true
            echo "TRAPPED_${sig}"
            exit ${expectedCode}
          }
          trap 'on_sig' ${sig}
          sleep 30 &
          PID=$!
          echo "READY"
          wait "\${PID}"
        `;
        const sigRes = await new Promise<{ exitCode: number | null; stdout: string; elapsedMs: number }>(
          (resolvePromise, rejectPromise) => {
            const t0 = Date.now();
            let out = '';
            let signaled = false;
            runBoundedChildProcess({
              command: 'bash',
              args: ['-c', bashTrapScript],
              env: { PATH: process.env.PATH },
              timeoutMs: 5_000,
              onChildSpawned: (child) => {
                if (!child) return;
                child.stdout?.on('data', (chunk) => {
                  out += chunk.toString('utf8');
                  if (!signaled && out.includes('READY')) {
                    signaled = true;
                    child.kill(sig === 'INT' ? 'SIGINT' : 'SIGTERM');
                  }
                });
              },
            })
              .then((r) => resolvePromise({ exitCode: r.exitCode, stdout: r.stdout, elapsedMs: Date.now() - t0 }))
              .catch(rejectPromise);
          }
        );
        assert.equal(sigRes.exitCode, expectedCode, `Expected immediate exit ${expectedCode} on SIG${sig}`);
        assert.match(sigRes.stdout, new RegExp(`TRAPPED_${sig}`));
        assert.ok(sigRes.elapsedMs < 2500, `Trap took too long (${sigRes.elapsedMs}ms)`);
      }
    },
  },
  {
    id: 'SEC-T09',
    tier: 'UNIT + EMULATED',
    description:
      'Memory monitor exact-byte 512 MiB & swap=0 assertions, alternative /proc/self/cgroup subpath resolution, and all 3 Firestore composite index queries (SEC-M3, SEC-A6, NEW-04, NEW-07, NEW-08)',
    run: async () => {
      // 1. Alternative /proc/self/cgroup subpath resolution (NEW-04, NEW-08)
      const parsedDirs = resolveCgroupCandidateDirsFromText(
        '0::/docker/abcdef123456\n5:memory:/kubepods/pod123\n'
      );
      assert.equal(parsedDirs.v2Dirs[0], '/sys/fs/cgroup/docker/abcdef123456');
      assert.equal(parsedDirs.v2Dirs[1], '/sys/fs/cgroup');
      assert.equal(parsedDirs.v1MemoryDirs[0], '/sys/fs/cgroup/memory/kubepods/pod123');
      assert.equal(parsedDirs.v1MemoryDirs[1], '/sys/fs/cgroup/memory');

      // Injection test: cgroup v2 swap only exists at subpath, NOT root
      const v2SubpathSwap = readCgroupSwapLimitRaw({
        readText: (p) => {
          if (p === '/proc/self/cgroup') return '0::/system.slice/docker-abc.scope\n';
          if (p === '/sys/fs/cgroup/system.slice/docker-abc.scope/memory.swap.max') return '0';
          return null;
        },
      });
      assert.equal(v2SubpathSwap, '0');

      // Injection test: cgroup v1 memsw only exists at subpath, NOT root
      const v1SubpathSwap = readCgroupSwapLimitRaw({
        readText: (p) => {
          if (p === '/proc/self/cgroup') return '4:memory:/docker/xyz789\n';
          if (p === '/sys/fs/cgroup/memory/docker/xyz789/memory.memsw.limit_in_bytes') return '536870912';
          return null;
        },
      });
      assert.equal(v1SubpathSwap, '536870912');

      // Traversal attempt in /proc/self/cgroup is rejected and falls back safely to root
      const safeFallbackSwap = readCgroupSwapLimitRaw({
        readText: (p) => {
          if (p === '/proc/self/cgroup') return '0::/../../etc/passwd\n';
          if (p === '/sys/fs/cgroup/memory.swap.max') return '0';
          return null;
        },
      });
      assert.equal(safeFallbackSwap, '0');

      // 2. Exact-byte memory verification matrix (NEW-04, SEC-M3)
      const exactPass = verifyContainerMemorySnapshot(makeMemorySnapshot(), {
        expectedLimitMiB: 512,
        swapMaxRaw: '0',
        requireExactBytes: true,
      });
      assert.equal(exactPass.status, 'PASS');

      const offByOneByte = verifyContainerMemorySnapshot(
        makeMemorySnapshot({ cgroupLimitBytes: 512 * MIB_BYTES + 4096, limitMiB: (512 * MIB_BYTES + 4096) / MIB_BYTES }),
        { expectedLimitMiB: 512, swapMaxRaw: '0', requireExactBytes: true }
      );
      assert.equal(offByOneByte.status, 'FAIL');

      assert.equal(
        verifyContainerMemorySnapshot(
          makeMemorySnapshot({ telemetryVerified: false, limitMiB: null, cgroupLimitBytes: null }),
          { expectedLimitMiB: 512, swapMaxRaw: '0', requireExactBytes: true }
        ).status,
        'BLOCKED'
      );
      assert.equal(
        verifyContainerMemorySnapshot(makeMemorySnapshot(), {
          expectedLimitMiB: 512,
          swapMaxRaw: 'max',
          requireExactBytes: true,
        }).status,
        'FAIL'
      );
      assert.equal(
        verifyContainerMemorySnapshot(makeMemorySnapshot(), {
          expectedLimitMiB: 512,
          swapMaxRaw: null,
          requireExactBytes: true,
        }).status,
        'BLOCKED'
      );
      assert.equal(
        verifyContainerMemorySnapshot(makeMemorySnapshot({ pressureState: 'EMERGENCY' }), {
          expectedLimitMiB: 512,
          swapMaxRaw: '0',
          requireExactBytes: true,
        }).status,
        'FAIL'
      );
      assert.equal(
        verifyContainerMemorySnapshot(
          makeMemorySnapshot({ events: { high: 0, max: 1, oom: 1, oomKill: 1, failcnt: 0 } }),
          { expectedLimitMiB: 512, swapMaxRaw: '0', requireExactBytes: true }
        ).status,
        'FAIL'
      );

      // Real ContainerMemoryMonitor smoke check
      const realMonitor = new ContainerMemoryMonitor({ isProduction: true });
      const liveSnap = realMonitor.sample();
      assert.ok(liveSnap.rssMiB > 0);

      // 3. Emulated composite index query coverage (NOTE: real Firestore index enforcement requires staging)
      const indexesJson = JSON.parse(
        readFileSync(resolve(process.cwd(), 'firestore.indexes.json'), 'utf8')
      ) as { indexes: Array<{ collectionGroup: string; fields: Array<{ fieldPath: string }> }> };
      assert.equal(indexesJson.indexes.length, 3);

      const validatorSrc = readFileSync(
        resolve(process.cwd(), 'scripts/validate-frontier-real-infra.ts'),
        'utf8'
      );
      assert.ok(validatorSrc.includes('intentQueue.queryByStatus'));
      assert.ok(validatorSrc.includes('reconciler.reconcilePendingWalDeletions'));
      assert.ok(validatorSrc.includes('worldRevisionAfter'));
      assert.ok(validatorSrc.includes('reconciler.advanceFloorAndPruneLedger'));

      const db = new InMemoryFirestoreEmulator();
      const wal = new InMemoryWalStorageClient();
      const txRunner = new FrontierTransactionRunner(db);
      const leaseManager = new LeaseManager(db, txRunner);
      const intentQueue = new WalIntentQueue(db, txRunner);
      const reconciler = new WalLedgerReconciler(db, txRunner, wal);
      const wId = buildValidatedWorldId(undefined);
      const lease = await leaseManager.acquireWorldLease({
        worldId: wId,
        hostInstanceId: 'idx_test',
        roomId: 'idx_room',
        createIfMissingPreset: 'COMPACT',
      });
      await intentQueue.queryByStatus(wId, 'WAL_READY');
      await reconciler.reconcilePendingWalDeletions(wId, lease);
      await db.queryCollection(
        FrontierPaths.appliedOpsCollection(wId),
        [{ field: 'walDeletedConfirmed', op: '==', value: false }],
        [{ field: 'worldRevisionAfter', direction: 'asc' }],
        1
      );
      await reconciler.advanceFloorAndPruneLedger(wId, lease);
    },
  },
];

async function runAll(): Promise<void> {
  console.log('\n=== FRONTIER VALIDATION SCRIPTS SECURITY TEST SUITE (LOCAL / OFFLINE) ===\n');
  let passed = 0;
  let failed = 0;

  for (const t of tests) {
    const t0 = performance.now();
    try {
      await t.run();
      passed += 1;
      console.log(
        `  [PASS] ${t.id} [${t.tier}] (${(performance.now() - t0).toFixed(1)} ms) — ${t.description}`
      );
    } catch (err) {
      failed += 1;
      console.error(`  [FAIL] ${t.id} [${t.tier}] — ${t.description}`);
      console.error(`         ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
    }
  }

  console.log(`\n=== VALIDATION SECURITY SUITE SUMMARY: ${passed}/${tests.length} PASSED, ${failed} FAILED ===`);
  console.log('--- HONEST VERIFICATION BOUNDARY ---');
  console.log('  * Executed above : UNIT, EMULATED, and STATIC / PLAN-ONLY checks (ZERO Docker, ZERO cloud calls).');
  console.log('  * PENDING DOCKER : Real 512 MiB cgroup enforcement, --read-only, --network=none, /run/secrets mounts, and R41-D2 multi-process RAM pressure.');
  console.log('  * PENDING STAGING: Real Firestore 3 composite indexes, live cross-process lease exclusion, and R2/GCS WAL multipart + cleanup.\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runAll().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
