#!/usr/bin/env bash
# GEOMETRIC ARENA: FRONTIER — Hardened 512 MiB Docker cgroup Validation Harness
#
# Security & Isolation Design (SEC-C1, SEC-A5, SEC-M3..M5, NEW-01..NEW-08, AUDIT2-H1..H4, M1, L1):
#   1. STRICT TWO-CONTAINER SEPARATION:
#      - Container 1 (Local Emulated Suites): ALWAYS runs with `--network=none`,
#        ZERO cloud credentials, ZERO secret mounts, non-root user, read-only rootfs.
#      - Container 2 (Real Infrastructure Validation): ONLY runs when
#        `FRONTIER_RUN_REAL_INFRA=1` (strictly 0/unset/1 only; invalid values fail closed)
#        AND `FRONTIER_ALLOW_REAL_INFRA_VALIDATION=true` plus verified service_account
#        staging credentials & confirmations are explicitly provided.
#   2. EARLY SIGNAL TRAPS + RACE-FREE CONTAINER LIFECYCLE (NEW-01, AUDIT2-M1):
#      - Installs INT/TERM/EXIT traps BEFORE any container or secret operation.
#      - Verifies Docker daemon readiness (`docker info`) before launching.
#      - Uses `docker create` + `docker inspect` registration confirmation + `docker start -a &` + `wait`
#        so SIGINT/SIGTERM traps stop/kill/remove the exact container even during startup.
#   3. SYMLINK-PROOF CREDENTIALS & LAZY TMPFS-ONLY SECRETS (AUDIT2-H2, AUDIT2-H4, AUDIT2-M1):
#      - Explicitly rejects symlinks and non-regular files (lstat without -L).
#      - Enforces strict POSIX DAC precedence (owner -> group -> other, no fallthrough on owner deny),
#        verifies parent directory traverse (+x), and fails closed if extended ACLs (`+`) are present
#        (does NOT claim ACL evaluation).
#      - Creates ephemeral 0700/0600 secrets ONLY immediately before Container 2 on a verified
#        `tmpfs`/`ramfs` mount (never on shared disk-backed `/tmp`, never before Container 1).
#      - Measures UTF-8 byte lengths (not character counts) for inline credential caps (AUDIT2-L1).
#   4. STRICT CGROUP v2 / v1 / HYBRID DETECTION & OOM CHECKS (AUDIT2-H1, AUDIT2-L1):
#      - Rejects ambiguous hybrid v1+v2 memory hierarchies fail-closed.
#      - v2 requires exact `memory.max == 536870912` AND `memory.swap.max == 0`.
#      - v1 requires exact `memory.limit_in_bytes == 536870912` AND `memory.memsw.limit_in_bytes == 536870912`
#        (never accepts `0` as swap disabled on v1) and checks `memory.oom_control` `oom_kill` when available.
#   5. ARCHITECTURE-MATCHED `@esbuild` NATIVE BINARY CHECK (AUDIT2-L1):
#      - Requires the exact `@esbuild/linux-<arch>/bin/esbuild` matching target architecture.
#
# Sourcing for offline unit testing (AUDIT2-M3):
#   FRONTIER_512MIB_LIB_ONLY=1 source scripts/validate-frontier-512mib.sh
#
# Optional plan inspection (validates preflight & prints sanitized docker args without running):
#   bash scripts/validate-frontier-512mib.sh --print-plan-only

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MAX_CRED_FILE_BYTES=262144   # 256 KiB (NEW-03, NEW-06, AUDIT2-H2)
MAX_WAL_FILE_BYTES=16384     # 16 KiB

PLAN_ONLY=0
RUN_REAL_INFRA=0
SELECTED_FIREBASE_AUTH=""
WAL_KEY_SOURCE=""
WAL_SECRET_SOURCE=""
CONTAINER_UID="${FRONTIER_CONTAINER_UID:-1000}"
CONTAINER_GID="${FRONTIER_CONTAINER_GID:-1000}"
IMAGE="${FRONTIER_NODE_IMAGE:-}"

ACTIVE_CONTAINER_NAME=""
ACTIVE_CONTAINER_PID=""
ACTIVE_CONTAINER_PHASE=""
SECRETS_TMPDIR=""
SIGNAL_CAUGHT=""

block_exit() {
  echo "STATUS: BLOCKED — $1" >&2
  exit 2
}

fail_exit() {
  echo "STATUS: FAIL — $1" >&2
  exit 1
}

# Exact UTF-8 byte length (AUDIT2-L1: bytes, never locale-dependent character count)
utf8_byte_length() {
  local val="$1"
  LC_ALL=C printf '%s' "${val}" | wc -c | tr -d '[:space:]'
}

# Strict FRONTIER_RUN_REAL_INFRA parser (AUDIT2-M1):
# Accepts ONLY unset/""/"0" (disabled) or "1" (enabled). Any other value fails closed.
parse_run_real_infra_flag() {
  local raw="${1-}"
  case "${raw}" in
    ""|"0")
      echo "0"
      return 0
      ;;
    "1")
      echo "1"
      return 0
      ;;
    *)
      fail_exit "Invalid FRONTIER_RUN_REAL_INFRA value '${raw}'; only unset, '0', or '1' are permitted."
      ;;
  esac
}

# Portable lstat helper (NO -L: never follows symlinks) returning:
# "<file_type>|<uid>|<gid>|<octal_mode>|<size_bytes>"
stat_lstat_meta() {
  local target="$1"
  if stat -c '%F|%u|%g|%a|%s' "${target}" 2>/dev/null; then
    return 0
  fi
  if stat -f '%HT|%u|%g|%Lp|%z' "${target}" 2>/dev/null; then
    return 0
  fi
  return 1
}

# Portable directory stat helper (follows directory symlinks only, e.g. /var -> /private/var)
# returning "<file_type>|<uid>|<gid>|<octal_mode>"
stat_follow_dir_meta() {
  local target="$1"
  if stat -L -c '%F|%u|%g|%a' "${target}" 2>/dev/null; then
    return 0
  fi
  if stat -L -f '%HT|%u|%g|%Lp' "${target}" 2>/dev/null; then
    return 0
  fi
  return 1
}

# Detect extended POSIX ACL indicator (`+`) from `ls -ld` (fail-closed: we do NOT claim ACL evaluation)
path_has_extended_acl() {
  local target="$1"
  local ls_out mode_field
  if ! ls_out="$(LC_ALL=C ls -ld "${target}" 2>/dev/null)"; then
    return 2
  fi
  mode_field="${ls_out%% *}"
  if [[ "${mode_field}" == *"+"* ]]; then
    return 0
  fi
  return 1
}

# Strict POSIX DAC precedence check (AUDIT2-H2):
#   - If f_uid == target_uid -> evaluate ONLY owner bit (never fall through to group/other!)
#   - Else if f_gid == target_gid -> evaluate ONLY group bit (never fall through to other!)
#   - Else -> evaluate other bit.
# bit_kind: "read" (4) or "exec" (1)
check_posix_dac_access() {
  local f_uid="$1"
  local f_gid="$2"
  local f_mode="$3"
  local target_uid="$4"
  local target_gid="$5"
  local bit_kind="$6"

  if [[ ! "${f_mode}" =~ ^[0-7]{3,4}$ ]]; then
    return 1
  fi
  local mode_dec=$((8#${f_mode}))
  local owner_mask group_mask other_mask
  if [[ "${bit_kind}" == "read" ]]; then
    owner_mask=$((0400))
    group_mask=$((0040))
    other_mask=$((0004))
  elif [[ "${bit_kind}" == "exec" ]]; then
    owner_mask=$((0100))
    group_mask=$((0010))
    other_mask=$((0001))
  else
    return 1
  fi

  if [[ "${f_uid}" == "${target_uid}" ]]; then
    [[ $((mode_dec & owner_mask)) -ne 0 ]]
    return $?
  elif [[ "${f_gid}" == "${target_gid}" ]]; then
    [[ $((mode_dec & group_mask)) -ne 0 ]]
    return $?
  else
    [[ $((mode_dec & other_mask)) -ne 0 ]]
    return $?
  fi
}

# Verify every parent directory up to `/` is a non-symlink directory, has no extended ACL (+) indicator,
# and permits traverse (+x) for CONTAINER_UID:CONTAINER_GID (AUDIT2-H2).
# NOTE: On Linux, ZERO parent symlinks are allowed (prevents parent directory substitution).
# On macOS (Darwin), only top-level OS system aliases (/var, /tmp, /etc) are allowed.
check_parent_dirs_traversable() {
  local file_path="$1"
  local target_uid="$2"
  local target_gid="$3"
  local label="$4"

  if [[ "${file_path}" == *"/../"* || "${file_path}" == "../"* || "${file_path}" == *"/.." || "${file_path}" == ".." ]]; then
    block_exit "${label} must not contain '..' path traversal components."
  fi

  local cur
  cur="$(dirname "${file_path}")"
  if [[ "${cur}" != /* ]]; then
    # Normalize relative path without resolving symlinks (`pwd -L`) so any parent symlink is still caught!
    local abs_base
    abs_base="$(pwd -L)"
    cur="${abs_base}/${cur#./}"
  fi
  # Collapse trailing slashes except root `/`
  while [[ "${cur}" != "/" && "${cur}" == */ ]]; do
    cur="${cur%/}"
  done

  local os_name
  os_name="$(uname -s 2>/dev/null || echo Linux)"

  local guard=0
  while [[ "${guard}" -lt 128 ]]; do
    guard=$((guard + 1))

    # Reject symlinks in parent directory components (prevents parent directory substitution)
    if [[ -L "${cur}" ]]; then
      if [[ "${os_name}" == "Darwin" && ( "${cur}" == "/var" || "${cur}" == "/tmp" || "${cur}" == "/etc" ) ]]; then
        : # Permitted macOS top-level OS alias only
      else
        block_exit "Parent directory '${cur}' of ${label} is a symlink; parent directory symlinks are prohibited to prevent path substitution."
      fi
    fi

    local meta d_type d_uid d_gid d_mode d_size
    if [[ -L "${cur}" ]]; then
      if ! meta="$(stat_follow_dir_meta "${cur}")"; then
        block_exit "Unable to inspect parent directory metadata for ${label}."
      fi
      IFS='|' read -r d_type d_uid d_gid d_mode <<< "${meta}"
    else
      if ! meta="$(stat_lstat_meta "${cur}")"; then
        block_exit "Unable to inspect parent directory metadata for ${label}."
      fi
      IFS='|' read -r d_type d_uid d_gid d_mode d_size <<< "${meta}"
    fi

    if [[ "${d_type}" != "directory" && "${d_type}" != "Directory" ]]; then
      block_exit "Parent path component '${cur}' of ${label} is not a directory (found: ${d_type})."
    fi

    # Fail closed if textual extended-ACL indicator (+) is present on parent directory
    local parent_acl_rc=0
    if path_has_extended_acl "${cur}"; then
      parent_acl_rc=0
    else
      parent_acl_rc=$?
    fi
    if [[ "${parent_acl_rc}" -eq 0 ]]; then
      block_exit "Parent directory '${cur}' of ${label} has an extended ACL indicator (+) from 'ls -ld'; this harness does not evaluate ACL rules and fails closed."
    elif [[ "${parent_acl_rc}" -eq 2 ]]; then
      block_exit "Unable to inspect extended ACL indicator on parent directory '${cur}' of ${label}."
    fi

    if ! check_posix_dac_access "${d_uid}" "${d_gid}" "${d_mode}" "${target_uid}" "${target_gid}" "exec"; then
      block_exit "Parent directory '${cur}' of ${label} (owner ${d_uid}:${d_gid}, mode ${d_mode}) lacks execute (+x) traverse permission for container UID:GID ${target_uid}:${target_gid}."
    fi
    if [[ "${cur}" == "/" ]]; then
      return 0
    fi
    local parent
    parent="$(dirname "${cur}")"
    if [[ "${parent}" == "${cur}" ]]; then
      return 0
    fi
    cur="${parent}"
  done

  block_exit "Parent directory traversal depth exceeded safe limit for ${label}."
}

# Validate regular non-symlink file, byte size cap, strict POSIX DAC readability,
# absence of unverified extended ACLs, and parent directory traverse (+x) WITHOUT chmod (AUDIT2-H2).
validate_secret_file_for_container() {
  local path="$1"
  local max_bytes="$2"
  local label="$3"

  if [[ -z "${path}" ]]; then
    block_exit "${label} path is empty."
  fi

  # Explicit symlink rejection BEFORE any -f test (AUDIT2-H2)
  if [[ -L "${path}" ]]; then
    block_exit "${label} must not be a symlink (symlinks are prohibited for secret files)."
  fi

  # Inspect real file metadata without following symlinks (lstat)
  local meta f_type f_uid f_gid f_mode f_size
  if ! meta="$(stat_lstat_meta "${path}")"; then
    block_exit "${label} does not exist or its POSIX metadata cannot be inspected."
  fi
  IFS='|' read -r f_type f_uid f_gid f_mode f_size <<< "${meta}"

  if [[ "${f_type}" != "regular file" && "${f_type}" != "Regular File" ]]; then
    block_exit "${label} must be a regular file (found type: ${f_type})."
  fi

  if [[ ! -r "${path}" ]]; then
    block_exit "${label} is not readable by the host process."
  fi

  # Fail closed if textual extended-ACL indicator (+) is detected by `ls -ld`
  # (NOTE: We do NOT claim full POSIX ACL evaluation — only indicator detection & fail-closed rejection)
  local acl_rc=0
  if path_has_extended_acl "${path}"; then
    acl_rc=0
  else
    acl_rc=$?
  fi
  if [[ "${acl_rc}" -eq 0 ]]; then
    block_exit "${label} displays an extended ACL indicator (+) in 'ls -ld'; this harness does not evaluate POSIX ACL rules and fails closed. Remove extended ACLs and use standard POSIX mode bits."
  elif [[ "${acl_rc}" -eq 2 ]]; then
    block_exit "Unable to inspect extended ACL indicator on ${label}."
  fi

  if [[ ! "${f_size}" =~ ^[0-9]+$ || "${f_size}" -le 0 ]]; then
    block_exit "${label} is empty or has invalid size."
  fi
  if [[ "${f_size}" -gt "${max_bytes}" ]]; then
    block_exit "${label} exceeds maximum allowed size (${max_bytes} bytes; got ${f_size})."
  fi

  if ! check_posix_dac_access "${f_uid}" "${f_gid}" "${f_mode}" "${CONTAINER_UID}" "${CONTAINER_GID}" "read"; then
    block_exit "${label} (owner ${f_uid}:${f_gid}, mode ${f_mode}) is not readable by container UID:GID ${CONTAINER_UID}:${CONTAINER_GID} under strict POSIX DAC precedence. Set non-root FRONTIER_CONTAINER_UID/FRONTIER_CONTAINER_GID to match the file owner (do NOT chmod 0644)."
  fi

  check_parent_dirs_traversable "${path}" "${CONTAINER_UID}" "${CONTAINER_GID}" "${label}"
}

# Architecture-matched `@esbuild` binary verification (AUDIT2-L1)
resolve_expected_esbuild_pkg() {
  local arch="${1:-$(uname -m)}"
  case "${arch}" in
    x86_64|amd64)
      echo "linux-x64"
      return 0
      ;;
    aarch64|arm64)
      echo "linux-arm64"
      return 0
      ;;
    *)
      block_exit "Unsupported CPU architecture '${arch}' for Linux @esbuild compatibility check (expected x86_64/amd64 or aarch64/arm64)."
      ;;
  esac
}

check_esbuild_arch_compat() {
  local root_dir="$1"
  local target_arch="${2:-$(uname -m)}"
  local expected_pkg
  expected_pkg="$(resolve_expected_esbuild_pkg "${target_arch}")"
  local esbuild_bin="${root_dir}/node_modules/@esbuild/${expected_pkg}/bin/esbuild"
  if [[ ! -f "${esbuild_bin}" || ! -x "${esbuild_bin}" ]]; then
    block_exit "Host node_modules lacks architecture-matched executable ${expected_pkg} binary (${esbuild_bin}) required by tsx inside container (arch=${target_arch})."
  fi
}

# Wait explicitly for Docker daemon availability before starting containers (AUDIT2-M1)
wait_for_docker_daemon() {
  local max_wait_sec="${1:-${FRONTIER_DOCKER_WAIT_SECONDS:-5}}"
  if [[ ! "${max_wait_sec}" =~ ^[0-9]+$ || "${max_wait_sec}" -le 0 ]]; then
    block_exit "Invalid FRONTIER_DOCKER_WAIT_SECONDS value '${max_wait_sec}'."
  fi
  if ! command -v docker >/dev/null 2>&1; then
    block_exit "docker is required to execute the 512 MiB cgroup validation harness."
  fi
  local elapsed=0
  while [[ "${elapsed}" -lt "${max_wait_sec}" ]]; do
    if docker info >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
    elapsed=$((elapsed + 1))
  done
  if docker info >/dev/null 2>&1; then
    return 0
  fi
  block_exit "Docker daemon did not respond to 'docker info' within ${max_wait_sec}s."
}

# Verify that a directory resides on a memory-backed tmpfs/ramfs filesystem (AUDIT2-M1)
verify_tmpfs_filesystem() {
  local dir_path="$1"
  if [[ -z "${dir_path}" || ! -d "${dir_path}" || -L "${dir_path}" || ! -w "${dir_path}" ]]; then
    return 1
  fi
  local fs_type=""
  if fs_type="$(df -PT "${dir_path}" 2>/dev/null | awk 'NR==2 {print $2}')"; then
    if [[ "${fs_type}" == "tmpfs" || "${fs_type}" == "ramfs" ]]; then
      return 0
    fi
  fi
  return 1
}

# Locate a verified private tmpfs base directory for Container 2 ephemeral secrets (AUDIT2-M1).
# Never falls back silently to disk-backed shared /tmp.
resolve_private_tmpfs_base() {
  if [[ -n "${FRONTIER_SECRETS_TMPFS_BASE:-}" ]]; then
    if verify_tmpfs_filesystem "${FRONTIER_SECRETS_TMPFS_BASE}"; then
      echo "${FRONTIER_SECRETS_TMPFS_BASE}"
      return 0
    fi
    block_exit "FRONTIER_SECRETS_TMPFS_BASE (${FRONTIER_SECRETS_TMPFS_BASE}) is not a writable non-symlink tmpfs/ramfs directory; refusing to store ephemeral secrets on non-tmpfs storage."
  fi

  local candidate
  for candidate in "/dev/shm" "${XDG_RUNTIME_DIR:-}"; do
    if [[ -n "${candidate}" ]] && verify_tmpfs_filesystem "${candidate}"; then
      echo "${candidate}"
      return 0
    fi
  done

  block_exit "No verified private tmpfs/ramfs storage available (/dev/shm or XDG_RUNTIME_DIR on tmpfs required). Refusing to write ephemeral secrets to shared disk-backed /tmp."
}

# ============================================================================
# Signal-Safe Container Lifecycle & Ephemeral Secret Cleanup (NEW-01, AUDIT2-M1)
# ============================================================================

cleanup_ephemeral_secrets() {
  if [[ -n "${SECRETS_TMPDIR}" && -d "${SECRETS_TMPDIR}" ]]; then
    # Best-effort zero-size truncate before removal, then remove recursively
    local f
    for f in "${SECRETS_TMPDIR}"/*; do
      if [[ -f "${f}" && ! -L "${f}" ]]; then
        : > "${f}" 2>/dev/null || true
      fi
    done
    rm -rf "${SECRETS_TMPDIR}" >/dev/null 2>&1 || true
    SECRETS_TMPDIR=""
  fi
}

stop_active_container() {
  local cname="${ACTIVE_CONTAINER_NAME}"
  local cpid="${ACTIVE_CONTAINER_PID}"
  local cphase="${ACTIVE_CONTAINER_PHASE}"
  ACTIVE_CONTAINER_NAME=""
  ACTIVE_CONTAINER_PID=""
  ACTIVE_CONTAINER_PHASE=""

  # 1. Reap docker CLI child process first if still running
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

  # 2. Stop/kill/remove container even if signal arrived mid-`docker create` startup (AUDIT2-M1)
  if [[ -n "${cname}" && "${PLAN_ONLY}" -eq 0 ]]; then
    echo "Stopping active container ${cname} (phase=${cphase:-unknown}, grace 5s, then force kill)..." >&2
    local poll=0
    local max_polls=1
    if [[ "${cphase}" == "creating" ]]; then
      max_polls=10
    fi
    while [[ "${poll}" -lt "${max_polls}" ]]; do
      if docker inspect -f '{{.State.Status}}' "${cname}" >/dev/null 2>&1; then
        docker stop --time=5 "${cname}" >/dev/null 2>&1 || true
        if docker inspect -f '{{.State.Running}}' "${cname}" 2>/dev/null | grep -q '^true$'; then
          docker kill "${cname}" >/dev/null 2>&1 || true
        fi
        docker rm -f "${cname}" >/dev/null 2>&1 || true
        break
      fi
      poll=$((poll + 1))
      if [[ "${poll}" -lt "${max_polls}" ]]; then
        sleep 0.1
      fi
    done
    # Final defensive removal attempt in case daemon finished registration at the boundary
    docker rm -f "${cname}" >/dev/null 2>&1 || true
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

install_lifecycle_traps() {
  trap 'cleanup_on_signal INT' INT
  trap 'cleanup_on_signal TERM' TERM
  trap 'cleanup_on_exit' EXIT
}

# Race-free interruptible container runner (NEW-01, AUDIT2-M1):
#   1. Registers ACTIVE_CONTAINER_NAME BEFORE spawning `docker create`.
#   2. Runs `docker create --name <cname> ... &` + `wait` (immediately interruptible).
#   3. Verifies container registration via `docker inspect` before starting.
#   4. Runs `docker start -a <cname> &` + `wait`, propagating exact exit status.
#   5. Guarantees `docker rm -f <cname>` cleanup afterwards.
run_container_interruptible() {
  local cname="$1"
  shift

  ACTIVE_CONTAINER_NAME="${cname}"
  ACTIVE_CONTAINER_PHASE="creating"
  docker create --name "${cname}" "$@" >/dev/null &
  ACTIVE_CONTAINER_PID="$!"

  local create_rc=0
  if wait "${ACTIVE_CONTAINER_PID}"; then
    create_rc=0
  else
    create_rc=$?
  fi
  ACTIVE_CONTAINER_PID=""

  if [[ "${create_rc}" -ne 0 ]]; then
    docker rm -f "${cname}" >/dev/null 2>&1 || true
    ACTIVE_CONTAINER_NAME=""
    ACTIVE_CONTAINER_PHASE=""
    return "${create_rc}"
  fi

  # Explicitly confirm container registration in dockerd before starting (AUDIT2-M1)
  if ! docker inspect -f '{{.Id}}' "${cname}" >/dev/null 2>&1; then
    docker rm -f "${cname}" >/dev/null 2>&1 || true
    ACTIVE_CONTAINER_NAME=""
    ACTIVE_CONTAINER_PHASE=""
    fail_exit "Container ${cname} was not registered in dockerd after docker create."
  fi

  ACTIVE_CONTAINER_PHASE="running"
  docker start -a "${cname}" &
  ACTIVE_CONTAINER_PID="$!"
  local start_rc=0
  if wait "${ACTIVE_CONTAINER_PID}"; then
    start_rc=0
  else
    start_rc=$?
  fi
  ACTIVE_CONTAINER_PID=""
  ACTIVE_CONTAINER_PHASE=""
  docker rm -f "${cname}" >/dev/null 2>&1 || true
  ACTIVE_CONTAINER_NAME=""
  return "${start_rc}"
}

# Materialize ephemeral 0700/0600 secrets ONLY immediately before Container 2 on verified tmpfs (AUDIT2-M1).
# Rolls back and wipes SECRETS_TMPDIR + restores umask on ANY partial failure (never prints secret values).
prepare_ephemeral_secrets_dir() {
  local host_uid
  host_uid="$(id -u)"
  if [[ "${host_uid}" != "${CONTAINER_UID}" ]]; then
    block_exit "Ephemeral 0600 secret files are owned by host UID ${host_uid}, which differs from CONTAINER_UID ${CONTAINER_UID}. Set FRONTIER_CONTAINER_UID=${host_uid} FRONTIER_CONTAINER_GID=$(id -g) (non-root) so secrets stay 0600."
  fi

  local tmpfs_base
  tmpfs_base="$(resolve_private_tmpfs_base)"
  local old_umask
  old_umask="$(umask)"
  umask 077

  local created_dir=""
  if ! created_dir="$(mktemp -d "${tmpfs_base}/frontier-val-secrets.XXXXXX" 2>/dev/null)"; then
    umask "${old_umask}"
    block_exit "Failed to create ephemeral tmpfs secrets directory under '${tmpfs_base}'."
  fi
  SECRETS_TMPDIR="${created_dir}"

  if [[ -L "${SECRETS_TMPDIR}" || ! -d "${SECRETS_TMPDIR}" ]] || ! chmod 0700 "${SECRETS_TMPDIR}" 2>/dev/null || ! verify_tmpfs_filesystem "${SECRETS_TMPDIR}"; then
    cleanup_ephemeral_secrets
    umask "${old_umask}"
    block_exit "Failed to secure ephemeral tmpfs secrets directory with mode 0700 on verified tmpfs."
  fi

  if [[ "${WAL_KEY_SOURCE}" == "ENV" ]]; then
    if ! printf '%s' "${FRONTIER_WAL_ACCESS_KEY_ID}" > "${SECRETS_TMPDIR}/wal_access_key_id" 2>/dev/null || ! chmod 0600 "${SECRETS_TMPDIR}/wal_access_key_id" 2>/dev/null; then
      cleanup_ephemeral_secrets
      umask "${old_umask}"
      block_exit "Failed to write ephemeral WAL access key file on tmpfs (value redacted)."
    fi
  fi
  if [[ "${WAL_SECRET_SOURCE}" == "ENV" ]]; then
    if ! printf '%s' "${FRONTIER_WAL_SECRET_ACCESS_KEY}" > "${SECRETS_TMPDIR}/wal_secret_access_key" 2>/dev/null || ! chmod 0600 "${SECRETS_TMPDIR}/wal_secret_access_key" 2>/dev/null; then
      cleanup_ephemeral_secrets
      umask "${old_umask}"
      block_exit "Failed to write ephemeral WAL secret key file on tmpfs (value redacted)."
    fi
  fi
  if [[ "${SELECTED_FIREBASE_AUTH}" == "SERVICE_ACCOUNT_JSON" && -n "${FIREBASE_SERVICE_ACCOUNT_JSON:-}" ]]; then
    if ! printf '%s' "${FIREBASE_SERVICE_ACCOUNT_JSON}" > "${SECRETS_TMPDIR}/firebase_sa.json" 2>/dev/null || ! chmod 0600 "${SECRETS_TMPDIR}/firebase_sa.json" 2>/dev/null; then
      cleanup_ephemeral_secrets
      umask "${old_umask}"
      block_exit "Failed to write ephemeral Firebase service_account file on tmpfs (value redacted)."
    fi
  fi
  umask "${old_umask}"
}

# Strict cgroup verifier snippet supporting `/proc/self/cgroup` subpaths, hybrid rejection (AUDIT2-H1),
# exact v2 swap=0, exact v1 memsw==ram (rejecting 0), and v1 oom_control reporting (AUDIT2-L1).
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

# AUDIT2-H1: Fail closed on ambiguous hybrid v1+v2 memory hierarchy (never mix v1 & v2!)
if [[ -n "${CGROUP_V2_DIR}" && -n "${CGROUP_V1_DIR}" ]]; then
  echo "FAIL: Ambiguous hybrid cgroup v1+v2 memory hierarchy detected (v2=${CGROUP_V2_DIR}, v1=${CGROUP_V1_DIR})" >&2
  exit 1
fi

if [[ -n "${CGROUP_V2_DIR}" ]]; then
  MEM_MAX="$(tr -d '[:space:]' < "${CGROUP_V2_DIR}/memory.max")"
  MEM_CUR="$(tr -d '[:space:]' < "${CGROUP_V2_DIR}/memory.current")"
  echo "cgroup v2 dir=${CGROUP_V2_DIR} memory.max=${MEM_MAX} memory.current=${MEM_CUR}"
  if [[ ! "${MEM_MAX}" =~ ^[0-9]+$ || "${MEM_MAX}" != "${EXPECTED_BYTES}" ]]; then
    echo "FAIL: cgroup v2 memory.max (${MEM_MAX}) != ${EXPECTED_BYTES}" >&2
    exit 1
  fi
  if [[ ! -r "${CGROUP_V2_DIR}/memory.swap.max" ]]; then
    echo "FAIL: ${CGROUP_V2_DIR}/memory.swap.max not readable; cannot confirm swap=0" >&2
    exit 1
  fi
  SWAP_MAX="$(tr -d '[:space:]' < "${CGROUP_V2_DIR}/memory.swap.max")"
  echo "cgroup v2 memory.swap.max=${SWAP_MAX}"
  if [[ "${SWAP_MAX}" != "0" ]]; then
    echo "FAIL: cgroup v2 swap is not disabled (memory.swap.max=${SWAP_MAX}; exact '0' required)" >&2
    exit 1
  fi
elif [[ -n "${CGROUP_V1_DIR}" ]]; then
  MEM_MAX="$(tr -d '[:space:]' < "${CGROUP_V1_DIR}/memory.limit_in_bytes")"
  MEM_CUR="$(tr -d '[:space:]' < "${CGROUP_V1_DIR}/memory.usage_in_bytes")"
  echo "cgroup v1 dir=${CGROUP_V1_DIR} limit=${MEM_MAX} usage=${MEM_CUR}"
  if [[ ! "${MEM_MAX}" =~ ^[0-9]+$ || "${MEM_MAX}" != "${EXPECTED_BYTES}" ]]; then
    echo "FAIL: cgroup v1 memory.limit_in_bytes (${MEM_MAX}) != ${EXPECTED_BYTES}" >&2
    exit 1
  fi
  if [[ ! -r "${CGROUP_V1_DIR}/memory.memsw.limit_in_bytes" ]]; then
    echo "FAIL: ${CGROUP_V1_DIR}/memory.memsw.limit_in_bytes not readable; cannot confirm swap=0" >&2
    exit 1
  fi
  MEMSW_MAX="$(tr -d '[:space:]' < "${CGROUP_V1_DIR}/memory.memsw.limit_in_bytes")"
  echo "cgroup v1 memsw=${MEMSW_MAX}"
  if [[ ! "${MEMSW_MAX}" =~ ^[0-9]+$ || "${MEMSW_MAX}" == "0" || "${MEMSW_MAX}" != "${EXPECTED_BYTES}" ]]; then
    echo "FAIL: cgroup v1 swap is not disabled (memsw=${MEMSW_MAX}; exact ${EXPECTED_BYTES} required)" >&2
    exit 1
  fi
else
  echo "FAIL: Linux cgroup memory limit files are unavailable; cannot verify 512 MiB cap" >&2
  exit 1
fi

if ! ./node_modules/.bin/tsx --version >/dev/null 2>&1; then
  echo "BLOCKED: tsx/esbuild native binary in mounted node_modules is incompatible with this container architecture" >&2
  exit 2
fi
EOF

main() {
  # Install traps BEFORE any container or temporary-secret operation (AUDIT2-M1)
  install_lifecycle_traps

  for arg in "$@"; do
    case "${arg}" in
      --print-plan-only)
        PLAN_ONLY=1
        ;;
      *)
        fail_exit "Unknown argument: ${arg}"
        ;;
    esac
  done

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

  # AUDIT2-M1: Strict FRONTIER_RUN_REAL_INFRA validation (only unset, 0, or 1 allowed)
  local parsed_real_flag
  parsed_real_flag="$(parse_run_real_infra_flag "${FRONTIER_RUN_REAL_INFRA-}")"

  # Verify Docker daemon readiness & architecture-matched @esbuild native binary unless --print-plan-only
  if [[ "${PLAN_ONLY}" -eq 0 ]]; then
    wait_for_docker_daemon
    check_esbuild_arch_compat "${REPO_ROOT}" "${FRONTIER_TARGET_ARCH:-$(uname -m)}"
  fi

  # Dual opt-in & fail-closed preflight for Real Infrastructure container
  RUN_REAL_INFRA=0
  SELECTED_FIREBASE_AUTH=""
  WAL_KEY_SOURCE=""
  WAL_SECRET_SOURCE=""

  if [[ "${parsed_real_flag}" == "1" ]]; then
    if [[ "${FRONTIER_ALLOW_REAL_INFRA_VALIDATION:-}" != "true" ]]; then
      block_exit "FRONTIER_RUN_REAL_INFRA=1 requires explicit FRONTIER_ALLOW_REAL_INFRA_VALIDATION=true."
    fi
    local req_var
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
    if [[ "${FRONTIER_WAL_ENDPOINT}" == *"@"* || "${FRONTIER_WAL_ENDPOINT}" == *"?"* || "${FRONTIER_WAL_ENDPOINT}" == *"#"* || "${FRONTIER_WAL_ENDPOINT}" == *"\\"* || "${FRONTIER_WAL_ENDPOINT}" =~ [[:space:]] ]]; then
      block_exit "FRONTIER_WAL_ENDPOINT must not include userinfo, query strings, fragments, backslashes, or whitespace."
    fi
    if [[ "${FRONTIER_WAL_FORCE_PATH_STYLE:-}" == "false" ]]; then
      block_exit "FRONTIER_WAL_FORCE_PATH_STYLE=false is prohibited for staging validation (virtual-hosted-style rewrites hostname away from pinned endpoint)."
    fi

    # Validate WAL access key & secret access key (either env value OR file, never both)
    if [[ -n "${FRONTIER_WAL_ACCESS_KEY_ID:-}" && -n "${FRONTIER_WAL_ACCESS_KEY_ID_FILE:-}" ]]; then
      block_exit "Conflicting WAL config: both FRONTIER_WAL_ACCESS_KEY_ID and FRONTIER_WAL_ACCESS_KEY_ID_FILE are set."
    elif [[ -n "${FRONTIER_WAL_ACCESS_KEY_ID_FILE:-}" ]]; then
      validate_secret_file_for_container "${FRONTIER_WAL_ACCESS_KEY_ID_FILE}" "${MAX_WAL_FILE_BYTES}" "FRONTIER_WAL_ACCESS_KEY_ID_FILE"
      WAL_KEY_SOURCE="FILE"
    elif [[ -n "${FRONTIER_WAL_ACCESS_KEY_ID:-}" ]]; then
      local key_bytes
      key_bytes="$(utf8_byte_length "${FRONTIER_WAL_ACCESS_KEY_ID}")"
      if [[ "${key_bytes}" -gt "${MAX_WAL_FILE_BYTES}" ]]; then
        block_exit "FRONTIER_WAL_ACCESS_KEY_ID exceeds maximum allowed size (${MAX_WAL_FILE_BYTES} bytes)."
      fi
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
      local secret_bytes
      secret_bytes="$(utf8_byte_length "${FRONTIER_WAL_SECRET_ACCESS_KEY}")"
      if [[ "${secret_bytes}" -gt "${MAX_WAL_FILE_BYTES}" ]]; then
        block_exit "FRONTIER_WAL_SECRET_ACCESS_KEY exceeds maximum allowed size (${MAX_WAL_FILE_BYTES} bytes)."
      fi
      WAL_SECRET_SOURCE="ENV"
    else
      block_exit "Missing required variable for real infrastructure validation: FRONTIER_WAL_SECRET_ACCESS_KEY (or FRONTIER_WAL_SECRET_ACCESS_KEY_FILE)"
    fi

    # Strict unambiguous Firebase auth source selection (NEW-03, AUDIT2-H4)
    if [[ -n "${FIREBASE_SERVICE_ACCOUNT_JSON:-}" && -n "${FIREBASE_SERVICE_ACCOUNT_JSON_FILE:-}" ]]; then
      block_exit "Ambiguous Firebase config: both FIREBASE_SERVICE_ACCOUNT_JSON and FIREBASE_SERVICE_ACCOUNT_JSON_FILE are set."
    fi

    local has_cred_file=0 has_sa_json=0 has_explicit_adc=0
    local -a auth_sources=()

    if [[ -n "${GOOGLE_APPLICATION_CREDENTIALS:-}" ]]; then
      has_cred_file=1
      auth_sources+=("CREDENTIALS_FILE")
    fi
    if [[ -n "${FIREBASE_SERVICE_ACCOUNT_JSON:-}" || -n "${FIREBASE_SERVICE_ACCOUNT_JSON_FILE:-}" ]]; then
      has_sa_json=1
      auth_sources+=("SERVICE_ACCOUNT_JSON")
    fi
    if [[ "${FRONTIER_ALLOW_EXPLICIT_ADC:-}" == "true" ]]; then
      has_explicit_adc=1
      auth_sources+=("EXPLICIT_ADC")
    fi

    local requested_auth="${FRONTIER_FIREBASE_AUTH_SOURCE:-}"
    if [[ -n "${requested_auth}" ]]; then
      case "${requested_auth}" in
        CREDENTIALS_FILE)
          [[ "${has_cred_file}" -eq 1 ]] || block_exit "FRONTIER_FIREBASE_AUTH_SOURCE=CREDENTIALS_FILE requested, but GOOGLE_APPLICATION_CREDENTIALS is unset."
          SELECTED_FIREBASE_AUTH="CREDENTIALS_FILE"
          ;;
        SERVICE_ACCOUNT_JSON)
          [[ "${has_sa_json}" -eq 1 ]] || block_exit "FRONTIER_FIREBASE_AUTH_SOURCE=SERVICE_ACCOUNT_JSON requested, but FIREBASE_SERVICE_ACCOUNT_JSON(_FILE) is unset."
          SELECTED_FIREBASE_AUTH="SERVICE_ACCOUNT_JSON"
          ;;
        EXPLICIT_ADC)
          block_exit "EXPLICIT_ADC is prohibited for staging validation (AUDIT2-H4): effective principal and project cannot be cryptographically verified prior to network access. Provide a verified service_account JSON via GOOGLE_APPLICATION_CREDENTIALS or FIREBASE_SERVICE_ACCOUNT_JSON(_FILE)."
          ;;
        *)
          block_exit "Invalid FRONTIER_FIREBASE_AUTH_SOURCE=${requested_auth} (expected CREDENTIALS_FILE or SERVICE_ACCOUNT_JSON)."
          ;;
      esac
    else
      if [[ "${#auth_sources[@]}" -eq 0 ]]; then
        block_exit "No explicit Firebase service_account credentials provided (GOOGLE_APPLICATION_CREDENTIALS or FIREBASE_SERVICE_ACCOUNT_JSON(_FILE) required)."
      elif [[ "${#auth_sources[@]}" -gt 1 ]]; then
        block_exit "Ambiguous Firebase credentials: multiple sources configured (${auth_sources[*]}). Unset extra sources or set FRONTIER_FIREBASE_AUTH_SOURCE explicitly."
      fi
      SELECTED_FIREBASE_AUTH="${auth_sources[0]}"
    fi

    if [[ "${SELECTED_FIREBASE_AUTH}" == "EXPLICIT_ADC" ]]; then
      block_exit "EXPLICIT_ADC is prohibited for staging validation (AUDIT2-H4): effective principal and project cannot be cryptographically verified prior to network access. Provide a verified service_account JSON via GOOGLE_APPLICATION_CREDENTIALS or FIREBASE_SERVICE_ACCOUNT_JSON(_FILE)."
    fi

    # Validate ONLY the selected Firebase auth source
    if [[ "${SELECTED_FIREBASE_AUTH}" == "CREDENTIALS_FILE" ]]; then
      validate_secret_file_for_container "${GOOGLE_APPLICATION_CREDENTIALS}" "${MAX_CRED_FILE_BYTES}" "GOOGLE_APPLICATION_CREDENTIALS"
    elif [[ "${SELECTED_FIREBASE_AUTH}" == "SERVICE_ACCOUNT_JSON" ]]; then
      if [[ -n "${FIREBASE_SERVICE_ACCOUNT_JSON_FILE:-}" ]]; then
        validate_secret_file_for_container "${FIREBASE_SERVICE_ACCOUNT_JSON_FILE}" "${MAX_CRED_FILE_BYTES}" "FIREBASE_SERVICE_ACCOUNT_JSON_FILE"
      else
        local sa_bytes
        sa_bytes="$(utf8_byte_length "${FIREBASE_SERVICE_ACCOUNT_JSON}")"
        if [[ "${sa_bytes}" -gt "${MAX_CRED_FILE_BYTES}" ]]; then
          block_exit "FIREBASE_SERVICE_ACCOUNT_JSON exceeds maximum allowed size (${MAX_CRED_FILE_BYTES} bytes; got ${sa_bytes} bytes)."
        fi
      fi
    fi

    RUN_REAL_INFRA=1
  fi

  # Shared Hardened Docker Runtime Flags
  local -a BASE_HARDENING_ARGS=(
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

  # Selective read-only mounts ONLY (never mounts ${REPO_ROOT} directly -> excludes .env*, .git, host keys)
  local -a LOCAL_MOUNT_ARGS=(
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

  local LOCAL_CONTAINER_NAME="frontier-val-local-$$"
  local LOCAL_SCRIPT="${CGROUP_VERIFY_SNIPPET}"'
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
  else
    echo "LIMITATION: cgroup v2 memory.events is not readable; oom_kill metric could not be verified" >&2
  fi
elif [[ -n "${CGROUP_V1_DIR}" ]]; then
  echo "memory.usage_in_bytes=$(cat "${CGROUP_V1_DIR}/memory.usage_in_bytes")"
  [[ -r "${CGROUP_V1_DIR}/memory.max_usage_in_bytes" ]] && echo "memory.max_usage_in_bytes=$(cat "${CGROUP_V1_DIR}/memory.max_usage_in_bytes")"
  [[ -r "${CGROUP_V1_DIR}/memory.failcnt" ]] && echo "memory.failcnt=$(cat "${CGROUP_V1_DIR}/memory.failcnt")"
  if [[ -r "${CGROUP_V1_DIR}/memory.oom_control" ]]; then
    cat "${CGROUP_V1_DIR}/memory.oom_control"
    V1_OOM_KILLS="$(awk '\''$1=="oom_kill"{print $2}'\'' "${CGROUP_V1_DIR}/memory.oom_control" || true)"
    if [[ -n "${V1_OOM_KILLS}" ]]; then
      if [[ "${V1_OOM_KILLS}" != "0" ]]; then
        echo "FAIL: Detected cgroup v1 oom_kill=${V1_OOM_KILLS} during local suites" >&2
        exit 1
      fi
    else
      echo "LIMITATION: cgroup v1 memory.oom_control does not expose oom_kill field on this kernel" >&2
    fi
  else
    echo "LIMITATION: cgroup v1 memory.oom_control is not readable; oom_kill metric unavailable" >&2
  fi
fi
'

  local -a LOCAL_CREATE_ARGS=(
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

  # Container 2 (Real Infrastructure Validation): args prepared without writing ephemeral secrets yet (AUDIT2-M1)
  local REAL_CONTAINER_NAME="frontier-val-real-$$"
  local -a REAL_MOUNT_ARGS=(
    -v "${REPO_ROOT}/server/frontier:/workspace/server/frontier:ro"
    -v "${REPO_ROOT}/scripts/validate-frontier-real-infra.ts:/workspace/scripts/validate-frontier-real-infra.ts:ro"
    -v "${REPO_ROOT}/node_modules:/workspace/node_modules:ro"
    -v "${REPO_ROOT}/package.json:/workspace/package.json:ro"
    -v "${REPO_ROOT}/tsconfig.json:/workspace/tsconfig.json:ro"
    -v "${REPO_ROOT}/tsconfig.server.json:/workspace/tsconfig.server.json:ro"
  )

  local -a REAL_ENV_ARGS=(
    -e "HOME=/tmp"
    -e "TMPDIR=/tmp"
    -e "NODE_ENV=production"
    -e "NODE_OPTIONS=--expose-gc --max-old-space-size=256"
    -e "FRONTIER_EXPECT_CGROUP_LIMIT_MIB=512"
    -e "FRONTIER_RUN_REAL_INFRA=1"
    -e "FRONTIER_ALLOW_REAL_INFRA_VALIDATION"
  )

  local NEED_EPHEMERAL_DIR=0
  if [[ "${RUN_REAL_INFRA}" -eq 1 ]]; then
    local var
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

    if [[ "${WAL_KEY_SOURCE}" == "ENV" || "${WAL_SECRET_SOURCE}" == "ENV" ]]; then
      NEED_EPHEMERAL_DIR=1
    fi
    if [[ "${SELECTED_FIREBASE_AUTH}" == "SERVICE_ACCOUNT_JSON" && -n "${FIREBASE_SERVICE_ACCOUNT_JSON:-}" ]]; then
      NEED_EPHEMERAL_DIR=1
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

    # Wire ONLY the single selected Firebase authentication source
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
    fi
  fi

  local REAL_SCRIPT='
if [[ "${FRONTIER_RUN_REAL_INFRA:-0}" != "1" || "${FRONTIER_ALLOW_REAL_INFRA_VALIDATION:-}" != "true" ]]; then
  echo "BLOCKED: Real infrastructure authorization variables were not propagated into container" >&2
  exit 2
fi
'"${CGROUP_VERIFY_SNIPPET}"'
./node_modules/.bin/tsx scripts/validate-frontier-real-infra.ts
'

  if [[ "${PLAN_ONLY}" -eq 1 ]]; then
    local -a PLAN_REAL_MOUNTS=()
    local m_arg
    for m_arg in "${REAL_MOUNT_ARGS[@]}"; do
      if [[ "${m_arg}" == *":/run/secrets/"* ]]; then
        PLAN_REAL_MOUNTS+=("<validated-secret-file>:${m_arg#*:}")
      else
        PLAN_REAL_MOUNTS+=("${m_arg}")
      fi
    done
    if [[ "${NEED_EPHEMERAL_DIR}" -eq 1 ]]; then
      PLAN_REAL_MOUNTS+=(-v "<ephemeral-0700-tmpfs-secrets-dir>:/run/secrets/frontier:ro")
    fi
    echo "=== PLAN PREFLIGHT (EXECUTION: NOT RUN — --print-plan-only) ==="
    echo "IMAGE=${IMAGE}"
    echo "LOCAL_CONTAINER_ARGS=docker create --name ${LOCAL_CONTAINER_NAME} ${LOCAL_CREATE_ARGS[*]:0:$((${#LOCAL_CREATE_ARGS[@]} - 2))}"
    if [[ "${RUN_REAL_INFRA}" -eq 1 ]]; then
      echo "REAL_INFRA_ENABLED=1"
      echo "SELECTED_FIREBASE_AUTH=${SELECTED_FIREBASE_AUTH}"
      echo "REAL_CONTAINER_ARGS=docker create --name ${REAL_CONTAINER_NAME} ${BASE_HARDENING_ARGS[*]} ${PLAN_REAL_MOUNTS[*]} ${REAL_ENV_ARGS[*]} ${IMAGE}"
    else
      echo "REAL_INFRA_ENABLED=0"
      echo "REAL_INFRA_STATUS=NOT RUN"
    fi
    exit 0
  fi

  echo "=== [1/2] Running OFFLINE Frontier local suites inside strict 512 MiB container (${IMAGE}) ==="
  local local_rc=0
  if run_container_interruptible "${LOCAL_CONTAINER_NAME}" "${LOCAL_CREATE_ARGS[@]}"; then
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
    # AUDIT2-M1: Create ephemeral tmpfs secrets ONLY right before Container 2 (never before Container 1!)
    if [[ "${NEED_EPHEMERAL_DIR}" -eq 1 ]]; then
      prepare_ephemeral_secrets_dir
      REAL_MOUNT_ARGS+=(-v "${SECRETS_TMPDIR}:/run/secrets/frontier:ro")
    fi

    local -a REAL_CREATE_ARGS=(
      "${BASE_HARDENING_ARGS[@]}"
      "${REAL_MOUNT_ARGS[@]}"
      "${REAL_ENV_ARGS[@]}"
      "${IMAGE}"
      bash -lc "set -euo pipefail; ${REAL_SCRIPT}"
    )

    echo "=== [2/2] Running SEPARATE Real Infrastructure Validation container (${IMAGE}) ==="
    local real_rc=0
    if run_container_interruptible "${REAL_CONTAINER_NAME}" "${REAL_CREATE_ARGS[@]}"; then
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
}

if [[ "${FRONTIER_512MIB_LIB_ONLY:-0}" != "1" && "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
