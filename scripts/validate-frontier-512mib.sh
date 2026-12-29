#!/usr/bin/env bash
# GEOMETRIC ARENA: FRONTIER — Hardened 512 MiB Docker cgroup Validation Harness
#
# Security & Isolation Design (SEC-C1, SEC-A5, SEC-M3..M5, NEW-01, NEW-03, NEW-04, NEW-06, NEW-08):
#   1. STRICT TWO-CONTAINER SEPARATION:
#      - Container 1 (Local Emulated Suites): ALWAYS runs with `--network=none`,
#        ZERO cloud credentials, ZERO secret mounts, non-root user, read-only rootfs.
#      - Container 2 (Real Infrastructure Validation): ONLY runs when BOTH
#        `FRONTIER_RUN_REAL_INFRA=1` AND `FRONTIER_ALLOW_REAL_INFRA_VALIDATION=true`
#        plus unambiguous staging credentials & confirmations are explicitly provided.
#   2. INTERRUPTIBLE BACKGROUND EXECUTION + SIGNAL TRAPS (NEW-01):
#      Runs `docker run` in background + `wait` so SIGINT/SIGTERM traps execute immediately,
#      stop/kill the active container, reap the docker CLI child, and wipe ephemeral secrets.
#   3. UNAMBIGUOUS CREDENTIALS & EPHEMERAL /run/secrets MOUNTS (NEW-03, NEW-06):
#      - Rejects conflicting Firebase auth sources unless `FRONTIER_FIREBASE_AUTH_SOURCE` selects one.
#      - Verifies regular file, <= 256 KiB size, and POSIX readability for CONTAINER_UID:CONTAINER_GID
#        without ever changing file permissions to 0644.
#      - Never passes WAL/SA secret values via Docker `-e` args (avoids `docker inspect` exposure);
#        mounts ephemeral `0700`/`0600` files read-only under `/run/secrets/frontier` and deletes them on EXIT.
#   4. PRE-NETWORK CGROUP 512 MiB + SWAP=0 GATE IN BOTH CONTAINERS (NEW-04, NEW-08):
#      Resolves `/proc/self/cgroup` subpaths (with root fallbacks) and verifies exact 536870912 bytes
#      RAM cap and swap=0 BEFORE launching tests or making any Firebase/R2 calls.
#   5. NATIVE BINARY COMPATIBILITY & MULTIPROCESS RAM TELEMETRY (NEW-08):
#      Verifies Linux `tsx`/`esbuild` native binary compatibility and logs cgroup peak/events around
#      multi-process tests (`R41-D2`).
#
# How to obtain a verifiable digest on your Docker host:
#   docker pull node:22-slim
#   docker inspect --format='{{index .RepoDigests 0}}' node:22-slim
#
# Optional plan inspection (validates preflight & prints sanitized docker args without running):
#   bash scripts/validate-frontier-512mib.sh --print-plan-only

set -euo pipefail

PLAN_ONLY=0
for arg in "$@"; do
  case "${arg}" in
    --print-plan-only)
      PLAN_ONLY=1
      ;;
    *)
      echo "STATUS: FAIL — Unknown argument: ${arg}" >&2
      exit 1
      ;;
  esac
done

block_exit() {
  echo "STATUS: BLOCKED — $1" >&2
  exit 2
}

fail_exit() {
  echo "STATUS: FAIL — $1" >&2
  exit 1
}

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MAX_CRED_FILE_BYTES=262144   # 256 KiB (NEW-03, NEW-06)
MAX_WAL_FILE_BYTES=16384     # 16 KiB

# Portable stat helper returning "<uid> <gid> <octal_mode> <size_bytes>"
stat_file_meta() {
  local target="$1"
  if stat -c '%u %g %a %s' "${target}" 2>/dev/null; then
    return 0
  fi
  if stat -f '%u %g %Lp %z' "${target}" 2>/dev/null; then
    return 0
  fi
  return 1
}

# Validate regular file, size cap, and POSIX DAC readability by CONTAINER_UID:CONTAINER_GID
# WITHOUT modifying file permissions (NEW-03).
validate_secret_file_for_container() {
  local path="$1"
  local max_bytes="$2"
  local label="$3"

  if [[ ! -f "${path}" ]]; then
    block_exit "${label} does not point to an existing regular file."
  fi
  if [[ ! -r "${path}" ]]; then
    block_exit "${label} is not readable by the host process."
  fi

  local meta f_uid f_gid f_mode f_size
  if ! meta="$(stat_file_meta "${path}")"; then
    block_exit "Unable to inspect POSIX metadata for ${label}."
  fi
  read -r f_uid f_gid f_mode f_size <<< "${meta}"

  if [[ ! "${f_size}" =~ ^[0-9]+$ || "${f_size}" -le 0 ]]; then
    block_exit "${label} is empty or has invalid size."
  fi
  if [[ "${f_size}" -gt "${max_bytes}" ]]; then
    block_exit "${label} exceeds maximum allowed size (${max_bytes} bytes; got ${f_size})."
  fi

  local mode_dec=$((8#${f_mode}))
  local readable_by_container=0
  if [[ "${f_uid}" == "${CONTAINER_UID}" && $((mode_dec & 0400)) -ne 0 ]]; then
    readable_by_container=1
  elif [[ "${f_gid}" == "${CONTAINER_GID}" && $((mode_dec & 0040)) -ne 0 ]]; then
    readable_by_container=1
  elif [[ $((mode_dec & 0004)) -ne 0 ]]; then
    readable_by_container=1
  fi

  if [[ "${readable_by_container}" -ne 1 ]]; then
    block_exit "${label} (owner ${f_uid}:${f_gid}, mode ${f_mode}) is not readable by container UID:GID ${CONTAINER_UID}:${CONTAINER_GID}. Set non-root FRONTIER_CONTAINER_UID/FRONTIER_CONTAINER_GID to match the file owner (do NOT chmod 0644)."
  fi
}

# SEC-M4: Require verifiable SHA-256 digest-pinned Docker image (never invent a digest)
IMAGE="${FRONTIER_NODE_IMAGE:-}"
if [[ -z "${IMAGE}" ]]; then
  block_exit "FRONTIER_NODE_IMAGE is required and must be pinned by immutable SHA-256 digest (e.g. run 'docker pull node:22-slim && docker inspect --format=\"{{index .RepoDigests 0}}\" node:22-slim')."
fi
if [[ ! "${IMAGE}" =~ ^[a-zA-Z0-9._/-]+(:[a-zA-Z0-9._-]+)?@sha256:[a-f0-9]{64}$ ]]; then
  block_exit "FRONTIER_NODE_IMAGE must be pinned by verifiable @sha256:<64-hex> digest (got unpinned/invalid reference)."
fi

# Non-root UID/GID enforcement (SEC-A5)
CONTAINER_UID="${FRONTIER_CONTAINER_UID:-1000}"
CONTAINER_GID="${FRONTIER_CONTAINER_GID:-1000}"
if [[ ! "${CONTAINER_UID}" =~ ^[0-9]+$ || ! "${CONTAINER_GID}" =~ ^[0-9]+$ ]]; then
  block_exit "FRONTIER_CONTAINER_UID and FRONTIER_CONTAINER_GID must be numeric."
fi
if [[ "${CONTAINER_UID}" == "0" || "${CONTAINER_GID}" == "0" ]]; then
  block_exit "Refusing to run validation container as root (UID/GID 0 is prohibited)."
fi

# Verify docker binary & Linux native esbuild/tsx compatibility unless --print-plan-only (NEW-08)
if [[ "${PLAN_ONLY}" -eq 0 ]]; then
  if ! command -v docker >/dev/null 2>&1; then
    block_exit "docker is required to execute the 512 MiB cgroup validation harness."
  fi
  if ! compgen -G "${REPO_ROOT}/node_modules/@esbuild/linux-*" >/dev/null 2>&1; then
    block_exit "Host node_modules lacks Linux @esbuild native binaries required by tsx inside ${IMAGE} (detected host OS: $(uname -s)/$(uname -m)). Run on a Linux host or install Linux node_modules before mounting."
  fi
fi

# Dual opt-in & fail-closed preflight for Real Infrastructure container (SEC-C1, SEC-A1, SEC-M5, NEW-03, NEW-06)
RUN_REAL_INFRA=0
SELECTED_FIREBASE_AUTH=""
WAL_KEY_SOURCE=""
WAL_SECRET_SOURCE=""

if [[ "${FRONTIER_RUN_REAL_INFRA:-0}" == "1" ]]; then
  if [[ "${FRONTIER_ALLOW_REAL_INFRA_VALIDATION:-}" != "true" ]]; then
    block_exit "FRONTIER_RUN_REAL_INFRA=1 requires explicit FRONTIER_ALLOW_REAL_INFRA_VALIDATION=true."
  fi
  for req_var in \
    FRONTIER_VALIDATION_EXPECTED_PROJECT_ID \
    FRONTIER_VALIDATION_EXPECTED_BUCKET \
    FRONTIER_WAL_ENDPOINT \
    FRONTIER_WAL_BUCKET; do
    if [[ -z "${!req_var:-}" ]]; then
      block_exit "Missing required variable for real infrastructure validation: ${req_var}"
    fi
  done
  if [[ "${FRONTIER_WAL_STAGING_BUCKET_ISOLATED:-}" != "true" ]]; then
    block_exit "FRONTIER_WAL_STAGING_BUCKET_ISOLATED=true is required to confirm staging-only bucket isolation."
  fi
  if [[ "${FRONTIER_WAL_BUCKET}" != "${FRONTIER_VALIDATION_EXPECTED_BUCKET}" ]]; then
    block_exit "FRONTIER_WAL_BUCKET does not match FRONTIER_VALIDATION_EXPECTED_BUCKET."
  fi
  if [[ ! "${FRONTIER_WAL_ENDPOINT}" =~ ^https:// ]]; then
    block_exit "FRONTIER_WAL_ENDPOINT must use https://."
  fi

  # Validate WAL access key & secret access key (either env value OR file, never both)
  if [[ -n "${FRONTIER_WAL_ACCESS_KEY_ID:-}" && -n "${FRONTIER_WAL_ACCESS_KEY_ID_FILE:-}" ]]; then
    block_exit "Conflicting WAL config: both FRONTIER_WAL_ACCESS_KEY_ID and FRONTIER_WAL_ACCESS_KEY_ID_FILE are set."
  elif [[ -n "${FRONTIER_WAL_ACCESS_KEY_ID_FILE:-}" ]]; then
    validate_secret_file_for_container "${FRONTIER_WAL_ACCESS_KEY_ID_FILE}" "${MAX_WAL_FILE_BYTES}" "FRONTIER_WAL_ACCESS_KEY_ID_FILE"
    WAL_KEY_SOURCE="FILE"
  elif [[ -n "${FRONTIER_WAL_ACCESS_KEY_ID:-}" ]]; then
    WAL_KEY_SOURCE="ENV"
  else
    block_exit "Missing required variable for real infrastructure validation: FRONTIER_WAL_ACCESS_KEY_ID (or FRONTIER_WAL_ACCESS_KEY_ID_FILE)"
  fi

  if [[ -n "${FRONTIER_WAL_SECRET_ACCESS_KEY:-}" && -n "${FRONTIER_WAL_SECRET_ACCESS_KEY_FILE:-}" ]]; then
    block_exit "Conflicting WAL config: both FRONTIER_WAL_SECRET_ACCESS_KEY and FRONTIER_WAL_SECRET_ACCESS_KEY_FILE are set."
  elif [[ -n "${FRONTIER_WAL_SECRET_ACCESS_KEY_FILE:-}" ]]; then
    validate_secret_file_for_container "${FRONTIER_WAL_SECRET_ACCESS_KEY_FILE}" "${MAX_WAL_FILE_BYTES}" "FRONTIER_WAL_SECRET_ACCESS_KEY_FILE"
    WAL_SECRET_SOURCE="FILE"
  elif [[ -n "${FRONTIER_WAL_SECRET_ACCESS_KEY:-}" ]]; then
    WAL_SECRET_SOURCE="ENV"
  else
    block_exit "Missing required variable for real infrastructure validation: FRONTIER_WAL_SECRET_ACCESS_KEY (or FRONTIER_WAL_SECRET_ACCESS_KEY_FILE)"
  fi

  # NEW-03: Strict unambiguous Firebase auth source selection
  if [[ -n "${FIREBASE_SERVICE_ACCOUNT_JSON:-}" && -n "${FIREBASE_SERVICE_ACCOUNT_JSON_FILE:-}" ]]; then
    block_exit "Ambiguous Firebase config: both FIREBASE_SERVICE_ACCOUNT_JSON and FIREBASE_SERVICE_ACCOUNT_JSON_FILE are set."
  fi

  HAS_CRED_FILE=0
  HAS_SA_JSON=0
  HAS_EXPLICIT_ADC=0
  AUTH_SOURCES=()

  if [[ -n "${GOOGLE_APPLICATION_CREDENTIALS:-}" ]]; then
    HAS_CRED_FILE=1
    AUTH_SOURCES+=("CREDENTIALS_FILE")
  fi
  if [[ -n "${FIREBASE_SERVICE_ACCOUNT_JSON:-}" || -n "${FIREBASE_SERVICE_ACCOUNT_JSON_FILE:-}" ]]; then
    HAS_SA_JSON=1
    AUTH_SOURCES+=("SERVICE_ACCOUNT_JSON")
  fi
  if [[ "${FRONTIER_ALLOW_EXPLICIT_ADC:-}" == "true" ]]; then
    HAS_EXPLICIT_ADC=1
    AUTH_SOURCES+=("EXPLICIT_ADC")
  fi

  REQUESTED_AUTH="${FRONTIER_FIREBASE_AUTH_SOURCE:-}"
  if [[ -n "${REQUESTED_AUTH}" ]]; then
    case "${REQUESTED_AUTH}" in
      CREDENTIALS_FILE)
        [[ "${HAS_CRED_FILE}" -eq 1 ]] || block_exit "FRONTIER_FIREBASE_AUTH_SOURCE=CREDENTIALS_FILE requested, but GOOGLE_APPLICATION_CREDENTIALS is unset."
        SELECTED_FIREBASE_AUTH="CREDENTIALS_FILE"
        ;;
      SERVICE_ACCOUNT_JSON)
        [[ "${HAS_SA_JSON}" -eq 1 ]] || block_exit "FRONTIER_FIREBASE_AUTH_SOURCE=SERVICE_ACCOUNT_JSON requested, but FIREBASE_SERVICE_ACCOUNT_JSON(_FILE) is unset."
        SELECTED_FIREBASE_AUTH="SERVICE_ACCOUNT_JSON"
        ;;
      EXPLICIT_ADC)
        [[ "${HAS_EXPLICIT_ADC}" -eq 1 ]] || block_exit "FRONTIER_FIREBASE_AUTH_SOURCE=EXPLICIT_ADC requested, but FRONTIER_ALLOW_EXPLICIT_ADC!=true."
        SELECTED_FIREBASE_AUTH="EXPLICIT_ADC"
        ;;
      *)
        block_exit "Invalid FRONTIER_FIREBASE_AUTH_SOURCE=${REQUESTED_AUTH} (expected CREDENTIALS_FILE, SERVICE_ACCOUNT_JSON, or EXPLICIT_ADC)."
        ;;
    esac
  else
    if [[ "${#AUTH_SOURCES[@]}" -eq 0 ]]; then
      block_exit "No explicit Firebase credentials provided (GOOGLE_APPLICATION_CREDENTIALS, FIREBASE_SERVICE_ACCOUNT_JSON, or explicit ADC opt-in required)."
    elif [[ "${#AUTH_SOURCES[@]}" -gt 1 ]]; then
      block_exit "Ambiguous Firebase credentials: multiple sources configured (${AUTH_SOURCES[*]}). Unset extra sources or set FRONTIER_FIREBASE_AUTH_SOURCE explicitly."
    fi
    SELECTED_FIREBASE_AUTH="${AUTH_SOURCES[0]}"
  fi

  # Validate ONLY the selected Firebase auth source
  if [[ "${SELECTED_FIREBASE_AUTH}" == "CREDENTIALS_FILE" ]]; then
    validate_secret_file_for_container "${GOOGLE_APPLICATION_CREDENTIALS}" "${MAX_CRED_FILE_BYTES}" "GOOGLE_APPLICATION_CREDENTIALS"
  elif [[ "${SELECTED_FIREBASE_AUTH}" == "SERVICE_ACCOUNT_JSON" ]]; then
    if [[ -n "${FIREBASE_SERVICE_ACCOUNT_JSON_FILE:-}" ]]; then
      validate_secret_file_for_container "${FIREBASE_SERVICE_ACCOUNT_JSON_FILE}" "${MAX_CRED_FILE_BYTES}" "FIREBASE_SERVICE_ACCOUNT_JSON_FILE"
    elif [[ "${#FIREBASE_SERVICE_ACCOUNT_JSON}" -gt "${MAX_CRED_FILE_BYTES}" ]]; then
      block_exit "FIREBASE_SERVICE_ACCOUNT_JSON exceeds maximum allowed size (${MAX_CRED_FILE_BYTES} bytes)."
    fi
  elif [[ "${SELECTED_FIREBASE_AUTH}" == "EXPLICIT_ADC" ]]; then
    if [[ "${FIREBASE_PROJECT_ID:-}" != "${FRONTIER_VALIDATION_EXPECTED_PROJECT_ID}" ]]; then
      block_exit "FRONTIER_ALLOW_EXPLICIT_ADC=true requires FIREBASE_PROJECT_ID to match FRONTIER_VALIDATION_EXPECTED_PROJECT_ID."
    fi
  fi

  RUN_REAL_INFRA=1
fi

# ============================================================================
# Signal-Safe Container Lifecycle & Ephemeral Secret Cleanup (NEW-01, NEW-06)
# ============================================================================
ACTIVE_CONTAINER_NAME=""
ACTIVE_CONTAINER_PID=""
SECRETS_TMPDIR=""
SIGNAL_CAUGHT=""

cleanup_ephemeral_secrets() {
  if [[ -n "${SECRETS_TMPDIR}" && -d "${SECRETS_TMPDIR}" ]]; then
    rm -rf "${SECRETS_TMPDIR}" >/dev/null 2>&1 || true
    SECRETS_TMPDIR=""
  fi
}

stop_active_container() {
  local cname="${ACTIVE_CONTAINER_NAME}"
  local cpid="${ACTIVE_CONTAINER_PID}"
  ACTIVE_CONTAINER_NAME=""
  ACTIVE_CONTAINER_PID=""

  if [[ -n "${cname}" && "${PLAN_ONLY}" -eq 0 ]]; then
    echo "Stopping active container ${cname} (grace 5s, then force kill)..." >&2
    docker stop --time=5 "${cname}" >/dev/null 2>&1 || true
    if docker inspect -f '{{.State.Running}}' "${cname}" 2>/dev/null | grep -q '^true$'; then
      docker kill "${cname}" >/dev/null 2>&1 || true
    fi
    docker rm -f "${cname}" >/dev/null 2>&1 || true
  fi

  if [[ -n "${cpid}" ]]; then
    kill -TERM "${cpid}" >/dev/null 2>&1 || true
    local waited=0
    while kill -0 "${cpid}" >/dev/null 2>&1 && [[ "${waited}" -lt 30 ]]; do
      sleep 0.1
      waited=$((waited + 1))
    done
    if kill -0 "${cpid}" >/dev/null 2>&1; then
      kill -KILL "${cpid}" >/dev/null 2>&1 || true
    fi
    wait "${cpid}" >/dev/null 2>&1 || true
  fi
}

cleanup_on_signal() {
  local sig="$1"
  if [[ -n "${SIGNAL_CAUGHT}" ]]; then
    return
  fi
  SIGNAL_CAUGHT="${sig}"
  echo "Received ${sig}: immediately stopping active container and wiping ephemeral secrets..." >&2
  stop_active_container
  cleanup_ephemeral_secrets
  if [[ "${sig}" == "INT" ]]; then
    exit 130
  fi
  exit 143
}

cleanup_on_exit() {
  if [[ -n "${ACTIVE_CONTAINER_NAME}" || -n "${ACTIVE_CONTAINER_PID}" ]]; then
    stop_active_container
  fi
  cleanup_ephemeral_secrets
}

trap 'cleanup_on_signal INT' INT
trap 'cleanup_on_signal TERM' TERM
trap 'cleanup_on_exit' EXIT

# Runs a container in background and waits on its PID so Bash traps fire immediately (NEW-01).
run_container_interruptible() {
  local cname="$1"
  shift
  ACTIVE_CONTAINER_NAME="${cname}"
  "$@" &
  ACTIVE_CONTAINER_PID="$!"
  local rc=0
  if wait "${ACTIVE_CONTAINER_PID}"; then
    rc=0
  else
    rc=$?
  fi
  ACTIVE_CONTAINER_PID=""
  ACTIVE_CONTAINER_NAME=""
  return "${rc}"
}

# ============================================================================
# Shared Hardened Docker Runtime Flags & Pre-Execution Cgroup Gate (SEC-A5, NEW-04, NEW-08)
# ============================================================================
BASE_HARDENING_ARGS=(
  --rm
  --init
  --memory=512m
  --memory-swap=512m
  --cpus=1
  --pids-limit=128
  --user "${CONTAINER_UID}:${CONTAINER_GID}"
  --cap-drop=ALL
  --security-opt=no-new-privileges:true
  --read-only
  --tmpfs "/tmp:rw,noexec,nosuid,nodev,size=64m"
  -w /workspace
)

# Shared cgroup verifier supporting `/proc/self/cgroup` subpaths + root fallback (NEW-04, NEW-08)
read -r -d '' CGROUP_VERIFY_SNIPPET <<'EOF' || true
EXPECTED_BYTES=536870912
CGROUP_V2_DIR=""
CGROUP_V1_DIR=""

if [[ -r /proc/self/cgroup ]]; then
  while IFS= read -r cg_line; do
    IFS=':' read -r cg_hid cg_ctrl cg_path <<< "${cg_line}"
    cg_rel="${cg_path#/}"
    cg_rel="${cg_rel%/}"
    if [[ "${cg_hid}" == "0" && -z "${cg_ctrl}" && -n "${cg_rel}" && "${cg_rel}" != *".."* ]]; then
      if [[ -f "/sys/fs/cgroup/${cg_rel}/memory.max" ]]; then
        CGROUP_V2_DIR="/sys/fs/cgroup/${cg_rel}"
      fi
    elif [[ ",${cg_ctrl}," == *",memory,"* && -n "${cg_rel}" && "${cg_rel}" != *".."* ]]; then
      if [[ -f "/sys/fs/cgroup/memory/${cg_rel}/memory.limit_in_bytes" ]]; then
        CGROUP_V1_DIR="/sys/fs/cgroup/memory/${cg_rel}"
      fi
    fi
  done < /proc/self/cgroup
fi

if [[ -z "${CGROUP_V2_DIR}" && -f /sys/fs/cgroup/memory.max ]]; then
  CGROUP_V2_DIR="/sys/fs/cgroup"
fi
if [[ -z "${CGROUP_V1_DIR}" && -f /sys/fs/cgroup/memory/memory.limit_in_bytes ]]; then
  CGROUP_V1_DIR="/sys/fs/cgroup/memory"
fi

if [[ -n "${CGROUP_V2_DIR}" ]]; then
  MEM_MAX="$(cat "${CGROUP_V2_DIR}/memory.max")"
  MEM_CUR="$(cat "${CGROUP_V2_DIR}/memory.current")"
  echo "cgroup v2 dir=${CGROUP_V2_DIR} memory.max=${MEM_MAX} memory.current=${MEM_CUR}"
  if [[ "${MEM_MAX}" != "${EXPECTED_BYTES}" ]]; then
    echo "FAIL: cgroup v2 memory.max (${MEM_MAX}) != ${EXPECTED_BYTES}" >&2
    exit 1
  fi
  if [[ ! -f "${CGROUP_V2_DIR}/memory.swap.max" ]]; then
    echo "BLOCKED: ${CGROUP_V2_DIR}/memory.swap.max not readable; cannot confirm swap=0" >&2
    exit 2
  fi
  SWAP_MAX="$(cat "${CGROUP_V2_DIR}/memory.swap.max")"
  echo "cgroup v2 memory.swap.max=${SWAP_MAX}"
  if [[ "${SWAP_MAX}" != "0" ]]; then
    echo "FAIL: cgroup v2 swap is not disabled (memory.swap.max=${SWAP_MAX})" >&2
    exit 1
  fi
elif [[ -n "${CGROUP_V1_DIR}" ]]; then
  MEM_MAX="$(cat "${CGROUP_V1_DIR}/memory.limit_in_bytes")"
  MEM_CUR="$(cat "${CGROUP_V1_DIR}/memory.usage_in_bytes")"
  echo "cgroup v1 dir=${CGROUP_V1_DIR} limit=${MEM_MAX} usage=${MEM_CUR}"
  if [[ "${MEM_MAX}" != "${EXPECTED_BYTES}" ]]; then
    echo "FAIL: cgroup v1 memory.limit_in_bytes (${MEM_MAX}) != ${EXPECTED_BYTES}" >&2
    exit 1
  fi
  if [[ ! -f "${CGROUP_V1_DIR}/memory.memsw.limit_in_bytes" ]]; then
    echo "BLOCKED: ${CGROUP_V1_DIR}/memory.memsw.limit_in_bytes not readable; cannot confirm swap=0" >&2
    exit 2
  fi
  MEMSW_MAX="$(cat "${CGROUP_V1_DIR}/memory.memsw.limit_in_bytes")"
  echo "cgroup v1 memsw=${MEMSW_MAX}"
  if [[ "${MEMSW_MAX}" != "${EXPECTED_BYTES}" ]]; then
    echo "FAIL: cgroup v1 swap is not disabled (memsw=${MEMSW_MAX} != ${EXPECTED_BYTES})" >&2
    exit 1
  fi
else
  echo "BLOCKED: Linux cgroup memory limit files are unavailable; cannot verify 512 MiB cap" >&2
  exit 2
fi

if ! ./node_modules/.bin/tsx --version >/dev/null 2>&1; then
  echo "BLOCKED: tsx/esbuild native binary in mounted node_modules is incompatible with this container architecture" >&2
  exit 2
fi
EOF

# Selective read-only mounts ONLY (never mounts ${REPO_ROOT} directly -> excludes .env*, .git, host keys)
LOCAL_MOUNT_ARGS=(
  -v "${REPO_ROOT}/server/frontier:/workspace/server/frontier:ro"
  -v "${REPO_ROOT}/server/schema/ArenaRoomState.ts:/workspace/server/schema/ArenaRoomState.ts:ro"
  -v "${REPO_ROOT}/server/config/ProductionStartupGuard.ts:/workspace/server/config/ProductionStartupGuard.ts:ro"
  -v "${REPO_ROOT}/scripts:/workspace/scripts:ro"
  -v "${REPO_ROOT}/node_modules:/workspace/node_modules:ro"
  -v "${REPO_ROOT}/package.json:/workspace/package.json:ro"
  -v "${REPO_ROOT}/tsconfig.json:/workspace/tsconfig.json:ro"
  -v "${REPO_ROOT}/tsconfig.server.json:/workspace/tsconfig.server.json:ro"
  -v "${REPO_ROOT}/firestore.indexes.json:/workspace/firestore.indexes.json:ro"
  -v "${REPO_ROOT}/firestore.rules:/workspace/firestore.rules:ro"
)

# Container 1 (Local Emulated Suites): ZERO network, ZERO cloud credentials
LOCAL_CONTAINER_NAME="frontier-val-local-$$"
LOCAL_SCRIPT="${CGROUP_VERIFY_SNIPPET}"'
./node_modules/.bin/tsx scripts/test-frontier-phase1.ts
./node_modules/.bin/tsx scripts/test-frontier-phase2.ts

echo "--- pre-multiproc cgroup snapshot (before test-frontier-rev41.ts / R41-D2) ---"
if [[ -n "${CGROUP_V2_DIR}" ]]; then
  echo "memory.current=$(cat "${CGROUP_V2_DIR}/memory.current")"
  [[ -r "${CGROUP_V2_DIR}/memory.peak" ]] && echo "memory.peak=$(cat "${CGROUP_V2_DIR}/memory.peak")"
elif [[ -n "${CGROUP_V1_DIR}" ]]; then
  echo "memory.usage_in_bytes=$(cat "${CGROUP_V1_DIR}/memory.usage_in_bytes")"
fi

./node_modules/.bin/tsx scripts/test-frontier-rev41.ts
./node_modules/.bin/tsx scripts/test-frontier-validation-security.ts

echo "--- final cgroup memory pressure & events (local) ---"
if [[ -n "${CGROUP_V2_DIR}" ]]; then
  echo "memory.current=$(cat "${CGROUP_V2_DIR}/memory.current")"
  [[ -r "${CGROUP_V2_DIR}/memory.peak" ]] && echo "memory.peak=$(cat "${CGROUP_V2_DIR}/memory.peak")"
  if [[ -r "${CGROUP_V2_DIR}/memory.events" ]]; then
    cat "${CGROUP_V2_DIR}/memory.events"
    OOM_KILLS="$(awk '\''$1=="oom_kill"{print $2}'\'' "${CGROUP_V2_DIR}/memory.events" || echo 0)"
    if [[ "${OOM_KILLS:-0}" != "0" ]]; then
      echo "FAIL: Detected cgroup v2 oom_kill=${OOM_KILLS} during local suites" >&2
      exit 1
    fi
  fi
elif [[ -n "${CGROUP_V1_DIR}" ]]; then
  echo "memory.usage_in_bytes=$(cat "${CGROUP_V1_DIR}/memory.usage_in_bytes")"
  [[ -r "${CGROUP_V1_DIR}/memory.max_usage_in_bytes" ]] && echo "memory.max_usage_in_bytes=$(cat "${CGROUP_V1_DIR}/memory.max_usage_in_bytes")"
  [[ -r "${CGROUP_V1_DIR}/memory.failcnt" ]] && echo "memory.failcnt=$(cat "${CGROUP_V1_DIR}/memory.failcnt")"
fi
'

LOCAL_CMD=(
  docker run
  --name "${LOCAL_CONTAINER_NAME}"
  --network=none
  "${BASE_HARDENING_ARGS[@]}"
  "${LOCAL_MOUNT_ARGS[@]}"
  -e "HOME=/tmp"
  -e "TMPDIR=/tmp"
  -e "NODE_ENV=production"
  -e "NODE_OPTIONS=--expose-gc --max-old-space-size=256"
  -e "FRONTIER_EXPECT_CGROUP_LIMIT_MIB=512"
  "${IMAGE}"
  bash -lc "set -euo pipefail; ${LOCAL_SCRIPT}"
)

# Container 2 (Real Infrastructure Validation): ONLY built when RUN_REAL_INFRA=1
REAL_CONTAINER_NAME="frontier-val-real-$$"
REAL_MOUNT_ARGS=(
  -v "${REPO_ROOT}/server/frontier:/workspace/server/frontier:ro"
  -v "${REPO_ROOT}/scripts/validate-frontier-real-infra.ts:/workspace/scripts/validate-frontier-real-infra.ts:ro"
  -v "${REPO_ROOT}/node_modules:/workspace/node_modules:ro"
  -v "${REPO_ROOT}/package.json:/workspace/package.json:ro"
  -v "${REPO_ROOT}/tsconfig.json:/workspace/tsconfig.json:ro"
  -v "${REPO_ROOT}/tsconfig.server.json:/workspace/tsconfig.server.json:ro"
)

# Notice: NO secret values are passed via `-e` (NEW-06); only non-secret config + `/run/secrets/*` paths.
REAL_ENV_ARGS=(
  -e "HOME=/tmp"
  -e "TMPDIR=/tmp"
  -e "NODE_ENV=production"
  -e "NODE_OPTIONS=--expose-gc --max-old-space-size=256"
  -e "FRONTIER_EXPECT_CGROUP_LIMIT_MIB=512"
  -e "FRONTIER_RUN_REAL_INFRA=1"
  -e "FRONTIER_ALLOW_REAL_INFRA_VALIDATION"
)

if [[ "${RUN_REAL_INFRA}" -eq 1 ]]; then
  for var in \
    FIREBASE_PROJECT_ID \
    FRONTIER_FIRESTORE_DATABASE_ID \
    FRONTIER_VALIDATION_EXPECTED_PROJECT_ID \
    FRONTIER_VALIDATION_EXPECTED_BUCKET \
    FRONTIER_VALIDATION_WORLD_PREFIX \
    FRONTIER_WAL_STAGING_BUCKET_ISOLATED \
    FRONTIER_WAL_ENDPOINT \
    FRONTIER_WAL_ALLOWED_ENDPOINT_HOSTS \
    FRONTIER_WAL_REGION \
    FRONTIER_WAL_BUCKET \
    FRONTIER_WAL_FORCE_PATH_STYLE \
    FRONTIER_CHILD_TIMEOUT_MS \
    FRONTIER_FIRESTORE_READ_WAIT_TIMEOUT_MS; do
    if [[ -n "${!var:-}" ]]; then
      REAL_ENV_ARGS+=(-e "${var}")
    fi
  done

  REAL_ENV_ARGS+=(-e "FRONTIER_FIREBASE_AUTH_SOURCE=${SELECTED_FIREBASE_AUTH}")

  # Determine whether we need an ephemeral 0700/0600 `/run/secrets/frontier` directory (NEW-06)
  NEED_EPHEMERAL_DIR=0
  if [[ "${WAL_KEY_SOURCE}" == "ENV" || "${WAL_SECRET_SOURCE}" == "ENV" ]]; then
    NEED_EPHEMERAL_DIR=1
  fi
  if [[ "${SELECTED_FIREBASE_AUTH}" == "SERVICE_ACCOUNT_JSON" && -n "${FIREBASE_SERVICE_ACCOUNT_JSON:-}" ]]; then
    NEED_EPHEMERAL_DIR=1
  fi

  if [[ "${NEED_EPHEMERAL_DIR}" -eq 1 ]]; then
    if [[ "${PLAN_ONLY}" -eq 1 ]]; then
      REAL_MOUNT_ARGS+=(-v "<ephemeral-0700-secrets-dir>:/run/secrets/frontier:ro")
    else
      HOST_UID="$(id -u)"
      if [[ "${HOST_UID}" != "${CONTAINER_UID}" ]]; then
        block_exit "Ephemeral 0600 secret files are owned by host UID ${HOST_UID}, which differs from CONTAINER_UID ${CONTAINER_UID}. Set FRONTIER_CONTAINER_UID=${HOST_UID} FRONTIER_CONTAINER_GID=$(id -g) (non-root) so secrets stay 0600."
      fi
      SECRETS_TMPDIR="$(mktemp -d "${TMPDIR:-/tmp}/frontier-val-secrets.XXXXXX")"
      chmod 0700 "${SECRETS_TMPDIR}"
      (
        umask 077
        if [[ "${WAL_KEY_SOURCE}" == "ENV" ]]; then
          printf '%s' "${FRONTIER_WAL_ACCESS_KEY_ID}" > "${SECRETS_TMPDIR}/wal_access_key_id"
          chmod 0600 "${SECRETS_TMPDIR}/wal_access_key_id"
        fi
        if [[ "${WAL_SECRET_SOURCE}" == "ENV" ]]; then
          printf '%s' "${FRONTIER_WAL_SECRET_ACCESS_KEY}" > "${SECRETS_TMPDIR}/wal_secret_access_key"
          chmod 0600 "${SECRETS_TMPDIR}/wal_secret_access_key"
        fi
        if [[ "${SELECTED_FIREBASE_AUTH}" == "SERVICE_ACCOUNT_JSON" && -n "${FIREBASE_SERVICE_ACCOUNT_JSON:-}" ]]; then
          printf '%s' "${FIREBASE_SERVICE_ACCOUNT_JSON}" > "${SECRETS_TMPDIR}/firebase_sa.json"
          chmod 0600 "${SECRETS_TMPDIR}/firebase_sa.json"
        fi
      )
      REAL_MOUNT_ARGS+=(-v "${SECRETS_TMPDIR}:/run/secrets/frontier:ro")
    fi
  fi

  # Wire WAL credentials exclusively via read-only mounted files
  if [[ "${WAL_KEY_SOURCE}" == "ENV" ]]; then
    REAL_ENV_ARGS+=(-e "FRONTIER_WAL_ACCESS_KEY_ID_FILE=/run/secrets/frontier/wal_access_key_id")
  else
    REAL_MOUNT_ARGS+=(-v "${FRONTIER_WAL_ACCESS_KEY_ID_FILE}:/run/secrets/wal_access_key_id:ro")
    REAL_ENV_ARGS+=(-e "FRONTIER_WAL_ACCESS_KEY_ID_FILE=/run/secrets/wal_access_key_id")
  fi

  if [[ "${WAL_SECRET_SOURCE}" == "ENV" ]]; then
    REAL_ENV_ARGS+=(-e "FRONTIER_WAL_SECRET_ACCESS_KEY_FILE=/run/secrets/frontier/wal_secret_access_key")
  else
    REAL_MOUNT_ARGS+=(-v "${FRONTIER_WAL_SECRET_ACCESS_KEY_FILE}:/run/secrets/wal_secret_access_key:ro")
    REAL_ENV_ARGS+=(-e "FRONTIER_WAL_SECRET_ACCESS_KEY_FILE=/run/secrets/wal_secret_access_key")
  fi

  # Wire ONLY the single selected Firebase authentication source (NEW-03)
  if [[ "${SELECTED_FIREBASE_AUTH}" == "CREDENTIALS_FILE" ]]; then
    REAL_MOUNT_ARGS+=(-v "${GOOGLE_APPLICATION_CREDENTIALS}:/run/secrets/gcp-sa.json:ro")
    REAL_ENV_ARGS+=(-e "GOOGLE_APPLICATION_CREDENTIALS=/run/secrets/gcp-sa.json")
  elif [[ "${SELECTED_FIREBASE_AUTH}" == "SERVICE_ACCOUNT_JSON" ]]; then
    if [[ -n "${FIREBASE_SERVICE_ACCOUNT_JSON_FILE:-}" ]]; then
      REAL_MOUNT_ARGS+=(-v "${FIREBASE_SERVICE_ACCOUNT_JSON_FILE}:/run/secrets/firebase_sa.json:ro")
      REAL_ENV_ARGS+=(-e "FIREBASE_SERVICE_ACCOUNT_JSON_FILE=/run/secrets/firebase_sa.json")
    else
      REAL_ENV_ARGS+=(-e "FIREBASE_SERVICE_ACCOUNT_JSON_FILE=/run/secrets/frontier/firebase_sa.json")
    fi
  elif [[ "${SELECTED_FIREBASE_AUTH}" == "EXPLICIT_ADC" ]]; then
    REAL_ENV_ARGS+=(-e "FRONTIER_ALLOW_EXPLICIT_ADC=true")
  fi
fi

# NEW-04: Container 2 verifies exact 512 MiB cgroup & swap=0 BEFORE invoking real-infra script!
REAL_SCRIPT='
if [[ "${FRONTIER_RUN_REAL_INFRA:-0}" != "1" || "${FRONTIER_ALLOW_REAL_INFRA_VALIDATION:-}" != "true" ]]; then
  echo "BLOCKED: Real infrastructure authorization variables were not propagated into container" >&2
  exit 2
fi
'"${CGROUP_VERIFY_SNIPPET}"'
./node_modules/.bin/tsx scripts/validate-frontier-real-infra.ts
'

REAL_CMD=(
  docker run
  --name "${REAL_CONTAINER_NAME}"
  "${BASE_HARDENING_ARGS[@]}"
  "${REAL_MOUNT_ARGS[@]}"
  "${REAL_ENV_ARGS[@]}"
  "${IMAGE}"
  bash -lc "set -euo pipefail; ${REAL_SCRIPT}"
)

if [[ "${PLAN_ONLY}" -eq 1 ]]; then
  echo "=== PLAN PREFLIGHT (EXECUTION: NOT RUN — --print-plan-only) ==="
  echo "IMAGE=${IMAGE}"
  echo "LOCAL_CONTAINER_ARGS=${LOCAL_CMD[*]:0:$((${#LOCAL_CMD[@]} - 2))}"
  if [[ "${RUN_REAL_INFRA}" -eq 1 ]]; then
    echo "REAL_INFRA_ENABLED=1"
    echo "SELECTED_FIREBASE_AUTH=${SELECTED_FIREBASE_AUTH}"
    echo "REAL_CONTAINER_ARGS=${REAL_CMD[*]:0:$((${#REAL_CMD[@]} - 2))}"
  else
    echo "REAL_INFRA_ENABLED=0"
    echo "REAL_INFRA_STATUS=NOT RUN"
  fi
  exit 0
fi

echo "=== [1/2] Running OFFLINE Frontier local suites inside strict 512 MiB container (${IMAGE}) ==="
local_rc=0
if run_container_interruptible "${LOCAL_CONTAINER_NAME}" "${LOCAL_CMD[@]}"; then
  local_rc=0
else
  local_rc=$?
fi
if [[ "${local_rc}" -ne 0 ]]; then
  echo "LOCAL_512MIB_SUITES: FAILED_OR_BLOCKED (exit=${local_rc})" >&2
  exit "${local_rc}"
fi
echo "LOCAL_512MIB_SUITES: PASS"

if [[ "${RUN_REAL_INFRA}" -eq 1 ]]; then
  echo "=== [2/2] Running SEPARATE Real Infrastructure Validation container (${IMAGE}) ==="
  real_rc=0
  if run_container_interruptible "${REAL_CONTAINER_NAME}" "${REAL_CMD[@]}"; then
    real_rc=0
  else
    real_rc=$?
  fi
  cleanup_ephemeral_secrets
  if [[ "${real_rc}" -ne 0 ]]; then
    echo "REAL_INFRA_VALIDATION: FAILED_OR_BLOCKED (exit=${real_rc})" >&2
    exit "${real_rc}"
  fi
  echo "REAL_INFRA_VALIDATION: PASS"
else
  echo "REAL_INFRA_VALIDATION: NOT RUN (opt-in FRONTIER_RUN_REAL_INFRA=1 not requested)"
fi
