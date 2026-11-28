# Shared state and locking for the local launch and stop commands.

set_local_runtime_port() {
  local requested="$1"
  if [[ ! "$requested" =~ ^[0-9]{1,5}$ ]] || (( 10#$requested < 1 || 10#$requested > 65535 )); then
    echo "Invalid local port: $requested" >&2
    return 2
  fi

  PORT=$((10#$requested))
  PID_FILE="/tmp/pvrm_local_${PORT}.pid"
  LOG_FILE="/tmp/pvrm_local_${PORT}.log"
  LOCK_FILE="/tmp/pvrm_local_${PORT}.lock"
}

lock_local_runtime() {
  exec 9>>"$LOCK_FILE"
  # flock stays on this open description after the child exits.
  python3 -c 'import fcntl; fcntl.flock(9, fcntl.LOCK_EX)'
}

local_port_has_listener() {
  lsof -iTCP:"${PORT}" -sTCP:LISTEN -n -P >/dev/null 2>&1
}

is_local_runtime_owner() {
  local pid="$1" command
  [[ "$pid" =~ ^[1-9][0-9]*$ ]] || return 1
  command="$(ps -ww -p "$pid" -o command=)" || return 1
  case " $command " in
    *"scripts/build_cloudflare_public.py --reuse -- node scripts/local_worker_dev.mjs "*" --port $PORT "*|\
    *"scripts/build_cloudflare_public.py --reuse -- npx wrangler dev "*" --port $PORT "*)
      return 0 ;;
    *) return 1 ;;
  esac
}
