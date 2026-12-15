#!/usr/bin/env bash
# DeskRun Linux port - Phase 0 environment probe.
#
# Non-destructive: this script inspects the current desktop session and prints a
# Markdown-friendly report. It does not install packages, change settings, or
# bind global shortcuts. Its only writes are a temporary .desktop file and
# marker under TMPDIR for the launcher smoke check.
#
# Run on every target desktop (X11 / Wayland, GNOME / KDE, Ubuntu / Fedora):
#   bash scripts/linux-phase0-probe.sh
#
# The report covers the checks required by docs/linux-port-phase-0.md:
#   1. session and display-server capabilities;
#   2. XDG .desktop corpus shape and parser requirements;
#   3. launcher / terminal / elevation tools;
#   4. tray host (StatusNotifierWatcher) and AppIndicator support;
#   5. XDG GlobalShortcuts portal availability;
#   6. input-method environment (manual CJK input still needs a human).

set -u

have() {
  command -v "$1" >/dev/null 2>&1
}

clean_env() {
  if have env; then
    env -u LD_LIBRARY_PATH -u LD_PRELOAD "$@"
  else
    "$@"
  fi
}

section() {
  printf '\n## %s\n' "$1"
}

kv() {
  printf -- '- %s: %s\n' "$1" "${2:-<unset>}"
}

printf '# DeskRun Linux Phase 0 Probe\n'
printf '\nGenerated: %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || echo unknown)"

section '1. System and session'
if [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  kv 'Distribution' "${PRETTY_NAME:-unknown}"
  kv 'Version ID' "${VERSION_ID:-unknown}"
fi
kv 'Kernel' "$(uname -srm 2>/dev/null || echo unknown)"
kv 'XDG_SESSION_TYPE' "${XDG_SESSION_TYPE:-<unset>}"
kv 'XDG_CURRENT_DESKTOP' "${XDG_CURRENT_DESKTOP:-<unset>}"
kv 'XDG_SESSION_DESKTOP' "${XDG_SESSION_DESKTOP:-<unset>}"
kv 'DESKTOP_SESSION' "${DESKTOP_SESSION:-<unset>}"
kv 'WAYLAND_DISPLAY' "${WAYLAND_DISPLAY:-<unset>}"
kv 'DISPLAY' "${DISPLAY:-<unset>}"
kv 'XDG_DATA_HOME' "${XDG_DATA_HOME:-<unset>}"
kv 'XDG_DATA_DIRS' "${XDG_DATA_DIRS:-<unset>}"
kv 'SHELL' "${SHELL:-<unset>}"

section '2. X11 / Xwayland availability'
for proc in Xorg Xwayland Xvfb Xephyr gnome-shell kwin_wayland; do
  if ps -eo comm= 2>/dev/null | grep -qx "$proc"; then
    kv "Process $proc" 'running'
  else
    kv "Process $proc" 'not running'
  fi
done
if [ -d /tmp/.X11-unix ]; then
  kv 'X11 sockets' "$(ls -1 /tmp/.X11-unix 2>/dev/null | tr '\n' ' ' || true)"
else
  kv 'X11 sockets' 'directory missing'
fi
if [ -d /usr/share/xsessions ]; then
  kv 'X11 sessions' "$(find /usr/share/xsessions -maxdepth 1 -name '*.desktop' -printf '%f ' 2>/dev/null || true)"
else
  kv 'X11 sessions' '/usr/share/xsessions missing'
fi
if [ -d /usr/share/wayland-sessions ]; then
  kv 'Wayland sessions' "$(find /usr/share/wayland-sessions -maxdepth 1 -name '*.desktop' -printf '%f ' 2>/dev/null || true)"
else
  kv 'Wayland sessions' '/usr/share/wayland-sessions missing'
fi
if [ -n "${DISPLAY:-}" ] && have xdpyinfo; then
  if xdpyinfo -display "$DISPLAY" >/dev/null 2>&1; then
    kv 'DISPLAY reachable' "yes ($DISPLAY)"
    kv 'Display dimensions' "$(xdpyinfo -display "$DISPLAY" 2>/dev/null | awk '/dimensions:/ {print $2; exit}')"
  else
    kv 'DISPLAY reachable' "no ($DISPLAY)"
  fi
else
  kv 'DISPLAY probe' 'skipped (no DISPLAY or xdpyinfo)'
fi
for tool in Xorg Xwayland Xvfb Xephyr xdpyinfo xrandr xdotool xwininfo xev; do
  if have "$tool"; then kv "Command $tool" "$(command -v "$tool")"; else kv "Command $tool" 'not found'; fi
done

section '3. Desktop-environment tools'
for tool in gio gtk-launch gtk4-launch desktop-file-validate update-desktop-database \
  xdg-open xdg-terminal-exec pkexec gsettings gnome-extensions busctl gdbus \
  ibus fcitx5 im-config dbus-run-session xdg-user-dir; do
  if have "$tool"; then kv "Command $tool" "$(command -v "$tool")"; else kv "Command $tool" 'not found'; fi
done
for term in x-terminal-emulator ptyxis gnome-terminal kgx konsole kitty alacritty \
  wezterm foot xfce4-terminal xterm; do
  if have "$term"; then kv "Terminal $term" "$(command -v "$term")"; fi
done
if have ptyxis; then
  kv 'Ptyxis version' "$(clean_env ptyxis --version 2>&1 | head -1)"
fi
if have gnome-shell; then
  kv 'GNOME Shell version' "$(clean_env gnome-shell --version 2>&1 | head -1)"
fi
if have pkexec; then
  kv 'pkexec version' "$(pkexec --version 2>&1 | head -1)"
fi

section '4. .desktop corpus and parser requirements'
if have python3; then
  python3 - <<'PY'
import collections
import os
import re
from pathlib import Path

home = Path.home()
data_home = Path(os.environ.get("XDG_DATA_HOME") or (home / ".local/share"))
data_dirs = [
    Path(p)
    for p in os.environ.get("XDG_DATA_DIRS", "/usr/local/share:/usr/share").split(":")
    if p
]
extras = [
    home / ".local/share/flatpak/exports/share/applications",
    Path("/var/lib/flatpak/exports/share/applications"),
    Path("/var/lib/snapd/desktop/applications"),
]

roots = [data_home / "applications"] + [p / "applications" for p in data_dirs] + extras
seen_roots = set()
ordered_roots = []
for root in roots:
    key = str(root)
    if key not in seen_roots:
        seen_roots.add(key)
        ordered_roots.append(root)

files_by_id = collections.defaultdict(list)
per_root = []
for root in ordered_roots:
    count = 0
    if root.is_dir():
        for path in root.rglob("*.desktop"):
            rel = path.relative_to(root).as_posix()
            desktop_id = rel[:-8].replace("/", "-")
            files_by_id[desktop_id].append(path)
            count += 1
    per_root.append((root, root.is_dir(), count))

for root, exists, count in per_root:
    print(f"- Root `{root}`: exists={str(exists).lower()}, files={count}")


def parse(path):
    groups = {}
    current = None
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("[") and line.endswith("]"):
            current = line[1:-1]
            groups.setdefault(current, {})
        elif "=" in line and current is not None:
            key, value = line.split("=", 1)
            groups[current][key.strip()] = value.strip()
    return groups


counts = collections.Counter()
for paths in files_by_id.values():
    counts["desktop_ids"] += 1
    if len(paths) > 1:
        counts["shadowed_ids"] += 1
    groups = parse(paths[0])
    if not groups or "Desktop Entry" not in groups:
        counts["missing_desktop_entry_group"] += 1
        continue
    entry = groups["Desktop Entry"]
    if entry.get("Type") != "Application":
        counts["non_application"] += 1
        continue
    counts["applications"] += 1
    if entry.get("NoDisplay", "").lower() == "true":
        counts["NoDisplay=true"] += 1
    if entry.get("Hidden", "").lower() == "true":
        counts["Hidden=true"] += 1
    if entry.get("Terminal", "").lower() == "true":
        counts["Terminal=true"] += 1
    if entry.get("DBusActivatable", "").lower() == "true":
        counts["DBusActivatable=true"] += 1
    if entry.get("Path"):
        counts["Path set"] += 1
    if entry.get("TryExec"):
        counts["TryExec set"] += 1
    if entry.get("OnlyShowIn"):
        counts["OnlyShowIn set"] += 1
    if entry.get("NotShowIn"):
        counts["NotShowIn set"] += 1
    if any(k.startswith("Name[") for k in entry):
        counts["localized Name"] += 1
    if entry.get("Actions"):
        counts["Desktop Actions"] += 1
    if entry.get("Icon", "").startswith("/"):
        counts["absolute Icon path"] += 1
    if re.search(r"%[fFuUdDnNickvm%]", entry.get("Exec", "")):
        counts["Exec field codes"] += 1

print(f"- desktop files: {sum(len(v) for v in files_by_id.values())}")
print(f"- unique desktop IDs (before shadow resolution): {counts['desktop_ids']}")
print(f"- shadowed IDs (XDG precedence required): {counts['shadowed_ids']}")
print(f"- Type=Application entries: {counts['applications']}")
for key in [
    "NoDisplay=true",
    "Hidden=true",
    "Terminal=true",
    "DBusActivatable=true",
    "Path set",
    "TryExec set",
    "OnlyShowIn set",
    "NotShowIn set",
    "localized Name",
    "Exec field codes",
    "Desktop Actions",
    "absolute Icon path",
    "missing_desktop_entry_group",
    "non_application",
]:
    print(f"- {key}: {counts[key]}")
print("- Note: NoDisplay and visibility filters are policy; gio launch does not enforce NoDisplay.")
PY
else
  echo '- python3 not found; skipped .desktop corpus summary.'
fi

section '5. Tray / AppIndicator host'
if have gdbus; then
  result="$(gdbus call --session --dest org.freedesktop.DBus \
    --object-path /org/freedesktop/DBus \
    --method org.freedesktop.DBus.NameHasOwner org.kde.StatusNotifierWatcher 2>&1 || true)"
  kv 'StatusNotifierWatcher owner present' "$result"
fi
if have busctl; then
  kv 'Matching session bus names' "$(busctl --user list --no-pager 2>/dev/null | grep -E 'StatusNotifier|AppIndicator' | awk '{print $1}' | tr '\n' ' ' || true)"
fi
if ldconfig -p >/dev/null 2>&1; then
  kv 'AppIndicator runtime libs' "$(ldconfig -p 2>/dev/null | grep -Ei 'libayatana-appindicator|libappindicator3' | head -3 | tr '\n' '; ' || true)"
fi
if have gnome-extensions; then
  info="$(gnome-extensions info ubuntu-appindicators@ubuntu.com 2>/dev/null || true)"
  if [ -n "$info" ]; then
    state="$(printf '%s\n' "$info" | grep -E '^  (Enabled|State):' | tr '\n' ' ')"
    kv 'ubuntu-appindicators extension' "${state:-installed, state unknown}"
  else
    kv 'ubuntu-appindicators extension' 'not installed'
  fi
fi
echo '- Note: Tauri tray mouse-click events are not emitted on Linux; the app must keep using menu events.'

section '6. Global shortcut portal and desktop shortcut fallback'
if [ -r /usr/share/xdg-desktop-portal/portals/gnome.portal ]; then
  kv 'GNOME portal GlobalShortcuts declared' "$(grep -q 'GlobalShortcuts' /usr/share/xdg-desktop-portal/portals/gnome.portal && echo yes || echo no)"
fi
if [ -d /usr/share/xdg-desktop-portal/portals ]; then
  kv 'Portal definitions' "$(ls -1 /usr/share/xdg-desktop-portal/portals 2>/dev/null | tr '\n' ' ')"
fi
if have busctl; then
  if busctl --user introspect org.freedesktop.portal.Desktop \
      /org/freedesktop/portal/desktop 2>/dev/null | grep -q 'org.freedesktop.portal.GlobalShortcuts'; then
    kv 'GlobalShortcuts D-Bus interface' 'present (introspection only; no bind attempted)'
  else
    kv 'GlobalShortcuts D-Bus interface' 'not present'
  fi
fi
echo '- Note: end-to-end portal binding requires an interactive desktop prompt and is not part of the default MVP path.'
echo '- Fallback: bind a desktop shortcut to `deskrun --toggle`; single-instance IPC toggles the running launcher.'

section '7. Input method environment'
for var in XMODIFIERS GTK_IM_MODULE QT_IM_MODULE INPUT_METHOD; do
  eval "value=\${$var:-}"
  kv "$var" "${value:-<unset>}"
done
if have gsettings; then
  kv 'GNOME input sources' "$(gsettings get org.gnome.desktop.input-sources sources 2>&1 || true)"
fi
if have ps; then
  kv 'IME processes' "$(ps -eo comm=,args= 2>/dev/null | grep -Ei 'ibus|fcitx' | grep -v grep | awk '{print $1}' | sort -u | tr '\n' ' ' || true)"
fi
if have ibus; then
  kv 'IBus non-XKB Pinyin/Rime/Mozc engines' "$(ibus list-engine 2>/dev/null | grep -E '^  [^ ]' | grep -v '^  xkb:' | grep -Eic 'pinyin|rime|mozc' || true)"
fi
echo '- Manual gate: enable a Chinese input source and test composition, candidates, Enter and arrow keys in WebKitGTK.'

section '8. Launcher smoke check (optional, non-destructive)'
if have gio && have desktop-file-validate; then
  tmpdir="$(mktemp -d "${TMPDIR:-/tmp}/deskrun-phase0.XXXXXX" 2>/dev/null || true)"
  if [ -n "$tmpdir" ]; then
    marker="$tmpdir/marker"
    desktop="$tmpdir/probe.desktop"
    cat > "$desktop" <<EOF
[Desktop Entry]
Type=Application
Name=DeskRun Phase 0 Probe
Exec=/bin/sh -c "printf launched > $marker"
Terminal=false
NoDisplay=true
EOF
    if desktop-file-validate "$desktop" >/dev/null 2>&1; then
      kv 'Temp .desktop validation' 'passed'
    else
      kv 'Temp .desktop validation' 'failed'
    fi
    if gio launch "$desktop" >/dev/null 2>&1; then
      sleep 1
      if [ -f "$marker" ] && [ "$(cat "$marker" 2>/dev/null)" = "launched" ]; then
        kv 'gio launch smoke test' 'passed (Exec ran)'
      else
        kv 'gio launch smoke test' 'launcher returned success, marker missing'
      fi
    else
      kv 'gio launch smoke test' 'failed to launch'
    fi
  fi
else
  echo '- skipped (gio or desktop-file-validate missing)'
fi

printf '\nProbe complete (non-destructive; temporary files only under TMPDIR).\n'
