#!/usr/bin/env bash
# Headless X11 smoke test for Linux CI.
#
# Usage:
#   xvfb-run -a -s "-screen 0 1280x800x24" \
#     dbus-run-session -- bash scripts/linux-smoke-test.sh src-tauri/target/debug/deskrun
#
# Verifies that `--toggle` shows the launcher window on first start and that a
# second invocation toggles it back to hidden through the single-instance IPC.

set -euo pipefail

BIN="${1:-src-tauri/target/debug/deskrun}"

if [ ! -x "$BIN" ]; then
  echo "deskrun binary not found or not executable: $BIN" >&2
  exit 1
fi
for tool in xwininfo; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "missing required test tool: $tool" >&2
    exit 1
  fi
done
if [ -z "${DISPLAY:-}" ]; then
  echo "DISPLAY is not set; run this under xvfb-run or a real X11 session" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/deskrun-smoke.XXXXXX" 2>/dev/null || mktemp -d)"
APP_PID=""
cleanup() {
  if [ -n "$APP_PID" ] && kill -0 "$APP_PID" 2>/dev/null; then
    kill "$APP_PID" 2>/dev/null || true
    sleep 1
    kill -9 "$APP_PID" 2>/dev/null || true
    wait "$APP_PID" 2>/dev/null || true
  fi
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

export GDK_BACKEND=x11
export WEBKIT_DISABLE_COMPOSITING_MODE=1
export WEBKIT_DISABLE_DMABUF_RENDERER=1
export LIBGL_ALWAYS_SOFTWARE=1

window_state() {
  xwininfo -name DeskRun 2>/dev/null | awk '/Map State:/ {print $3}' || true
}

wait_for_window() {
  local expected="$1"
  local attempt
  for attempt in $(seq 1 60); do
    if [ "$(window_state)" = "$expected" ]; then
      return 0
    fi
    if [ -n "$APP_PID" ] && ! kill -0 "$APP_PID" 2>/dev/null; then
      return 1
    fi
    sleep 0.5
  done
  return 1
}

"$BIN" --toggle >"$TMP_DIR/first.log" 2>&1 &
APP_PID=$!

if ! wait_for_window IsViewable; then
  echo "FAIL: DeskRun window did not become viewable after --toggle" >&2
  echo "--- app log ---" >&2
  cat "$TMP_DIR/first.log" >&2 || true
  exit 1
fi
echo "PASS: first instance --toggle -> IsViewable"

"$BIN" --toggle >"$TMP_DIR/second.log" 2>&1 || true

if ! wait_for_window IsUnMapped; then
  echo "FAIL: second --toggle did not hide the DeskRun window" >&2
  echo "--- app log ---" >&2
  cat "$TMP_DIR/first.log" >&2 || true
  echo "--- second log ---" >&2
  cat "$TMP_DIR/second.log" >&2 || true
  exit 1
fi
echo "PASS: second --toggle -> window hidden"

if ! kill -0 "$APP_PID" 2>/dev/null; then
  echo "FAIL: the first DeskRun process exited unexpectedly" >&2
  exit 1
fi
echo "PASS: single-instance hand-off kept the first process alive"
