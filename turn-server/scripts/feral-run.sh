#!/bin/sh
# Supervisor / cron-safe launcher for shiru-turn on Feral Hosting (no root required).
#
# Config file: ~/.config/shiru-turn/env
#   TURN_SECRET="<shared-secret-matching-watch-worker>"
#   TURN_PORT="34780"
#   TURN_MIN_PORT="49152"
#   TURN_MAX_PORT="50152"
#   TURN_MAX_MBPS="40"
#   TURN_MAX_ALLOCS="64"
#   TURN_REALM="watch.anithing.moe"
#   TURN_PUBLIC_IP=""   # optional: auto-detected from hostname if empty
#
# Crontab example (keeps it alive across slot reboots):
#   @reboot $HOME/bin/feral-run.sh start
#   */5 * * * * $HOME/bin/feral-run.sh ensure

set -eu

BIN="${SHIRU_TURN_BIN:-$HOME/bin/shiru-turn}"
ENV_FILE="${SHIRU_TURN_ENV:-$HOME/.config/shiru-turn/env}"
PID_FILE="${SHIRU_TURN_PID:-$HOME/.config/shiru-turn/shiru-turn.pid}"
LOG_FILE="${SHIRU_TURN_LOG:-$HOME/shiru-turn.log}"

is_running() {
  if [ ! -f "$PID_FILE" ]; then
    return 1
  fi
  pid="$(cat "$PID_FILE" 2>/dev/null || true)"
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null
}

start_server() {
  if is_running; then
    echo "shiru-turn is already running (pid $(cat "$PID_FILE"))"
    return 0
  fi
  if [ ! -x "$BIN" ]; then
    echo "Missing executable binary: $BIN" >&2
    exit 1
  fi
  if [ -f "$ENV_FILE" ]; then
    set -a
    # shellcheck disable=SC1090
    . "$ENV_FILE"
    set +a
  fi
  if [ -z "${TURN_SECRET:-}" ]; then
    echo "TURN_SECRET is not set. Create $ENV_FILE with TURN_SECRET=..." >&2
    exit 1
  fi
  mkdir -p "$(dirname "$PID_FILE")"
  nohup "$BIN" >>"$LOG_FILE" 2>&1 </dev/null &
  pid="$!"
  echo "$pid" >"$PID_FILE"
  sleep 1
  if kill -0 "$pid" 2>/dev/null; then
    echo "shiru-turn started (pid $pid), logging to $LOG_FILE"
  else
    rm -f "$PID_FILE"
    echo "shiru-turn failed to start; check $LOG_FILE" >&2
    exit 1
  fi
}

stop_server() {
  if ! is_running; then
    rm -f "$PID_FILE"
    echo "shiru-turn is not running"
    return 0
  fi
  pid="$(cat "$PID_FILE")"
  kill "$pid" 2>/dev/null || true
  i=0
  while [ "$i" -lt 10 ]; do
    if ! kill -0 "$pid" 2>/dev/null; then
      break
    fi
    sleep 0.5
    i=$((i + 1))
  done
  kill -9 "$pid" 2>/dev/null || true
  rm -f "$PID_FILE"
  echo "shiru-turn stopped"
}

case "${1:-start}" in
  start) start_server ;;
  ensure) is_running || start_server ;;
  stop) stop_server ;;
  restart) stop_server; start_server ;;
  status)
    if is_running; then
      echo "shiru-turn running (pid $(cat "$PID_FILE"))"
    else
      echo "shiru-turn stopped"
      exit 1
    fi
    ;;
  *)
    echo "Usage: $0 {start|ensure|stop|restart|status}" >&2
    exit 2
    ;;
esac
