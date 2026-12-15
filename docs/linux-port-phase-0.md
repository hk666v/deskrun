# DeskRun Linux Port — Phase 0 Decision Record

- Date: 2026-12-14
- Status: **Go with conditions**
- Scope: Linux desktop port (native X11 and Wayland sessions). Headless/server use is out of scope.
- Related probe: [`scripts/linux-phase0-probe.sh`](../scripts/linux-phase0-probe.sh)

## 1. Decision

DeskRun should be ported to Linux, but as a platform-integration port rather than a new build target.

The implementation proceeds under these conditions:

1. **X11 is the full-parity target.** It is accepted only on a real X11 session, not on Xwayland.
2. **Wayland is a core-launcher target.** Search, storage, launching, tray (where a StatusNotifier host exists), and `deskrun --toggle` via a desktop shortcut must work. Compositor-controlled placement and manual/desktop-level shortcut binding replace Windows-style global positioning and raw key grabs.
3. **XDG GlobalShortcuts portal integration is not part of the MVP.** The interface exists on the reference host, but end-to-end binding was not attempted in Phase 0 and is desktop-dependent. The reliable Wayland path is a desktop shortcut that invokes `deskrun --toggle`.
4. **Version and desktop gates remain open** until the checks in section 5 pass on real X11, Fedora/KDE, and a Chinese input method configuration.

No project source code is changed in Phase 0. This record fixes scope, decisions, and validation gates for Phases 1–4.

## 2. MVP contract

### Target matrix

| Target | Support level | What must work |
| --- | --- | --- |
| Ubuntu 24.04 LTS, real X11 session (Xorg session, Xfce, or KDE Plasma X11) | Full parity reference | Hotkey across applications, pointer-monitor placement, saved position, tray menu, elevation, autostart, all launch kinds |
| Ubuntu 24.04 / 26.04 GNOME Wayland | Core launcher | Window opens, search, launch, tray (AppIndicator host), autostart, desktop shortcut → `deskrun --toggle`; compositor placement |
| Fedora GNOME / KDE Wayland | Core launcher | Same Wayland contract; KDE tray host and portal behavior recorded separately |

Ubuntu 26.04 (the current host) ships GNOME Shell 50.1 with no Xorg session and no `/usr/share/xsessions`. It can be used for Wayland and Xwayland smoke tests, but it is not the X11 parity acceptance machine.

### In scope for the Linux MVP

- Reuse existing UI, search, groups, scenarios, settings, JSON storage, and config export/import.
- Add/drop `.desktop` entries, executable files (ELF/AppImage/scripts with executable bit), folders, URLs, commands, and scenarios.
- `.desktop` discovery through XDG application directories, Flatpak/Snap export directories when present, and desktop directories.
- Icons from `.desktop` `Icon=` via the XDG icon theme lookup, plus custom icons and text fallback.
- Command execution through the user's login shell; keep-open commands through the default terminal launcher.
- Elevation through `pkexec` only; explicit errors when unavailable or denied.
- Toast/tray menu only on Linux (Tauri does not emit tray mouse events on Linux).
- Platform info in bootstrap data so the frontend stops hardcoding `.exe`/`.lnk`, `cmd.exe /C`, Windows path formatting, and Windows built-in tools.

### Out of scope for the MVP

- Programmatic top-level window positioning on native Wayland.
- Guaranteed global hotkeys through the XDG portal.
- Running Windows `.exe` / `.lnk` entries (no Wine layer).
- Flatpak/Snap packaging.
- Exact parity on every compositor or desktop environment.
- Migrating existing Windows item libraries automatically.

## 3. Reference host evidence

Probe run on the current machine on 2026-12-14 (local time). Raw output is reproducible with `bash scripts/linux-phase0-probe.sh`.

| Area | Observed |
| --- | --- |
| System | Ubuntu 26.04.1 LTS, kernel 7.0.0-48-generic |
| Session | `XDG_SESSION_TYPE=wayland`, `XDG_CURRENT_DESKTOP=ubuntu:GNOME`, GNOME Shell 50.1 |
| X11 runtime | No `Xorg` process or binary; `/usr/share/xsessions` missing. `Xwayland :2 -rootless` is running; `DISPLAY=:2` is reachable and reports 2560×1440. |
| X11 test tools | `xdpyinfo`, `xrandr`, `xwininfo`, `xprop`, `xev` present; `Xvfb`, `Xephyr`, `xdotool` absent. |
| `.desktop` corpus | 118 files under XDG application roots; 112 unique desktop IDs; 6 shadowed IDs; 112 `Type=Application` entries |
| `.desktop` features in the wild | 71 `NoDisplay=true`, 0 `Hidden=true`, 3 `Terminal=true`, 15 `DBusActivatable=true`, 9 `TryExec`, 33 `OnlyShowIn`, 4 `NotShowIn`, 13 localized `Name[...]`, 38 `Exec` field-code users, 10 with desktop actions, 14 absolute icon paths |
| Launcher smoke check | A temporary `.desktop` file passed `desktop-file-validate`; `gio launch` executed its `Exec=` command and wrote the marker. It also launched with `NoDisplay=true`, so display filtering is the launcher's responsibility. |
| Terminal support | `xdg-terminal-exec` present; `x-terminal-emulator` resolves to Ptyxis 50.1, which accepts `-- <command> [args]`. |
| Elevation | `pkexec` 127 present; `polkitd` running. |
| Tray host | `org.kde.StatusNotifierWatcher` is owned by `gnome-shell`; `StatusNotifierItem` clients are present; `libayatana-appindicator3.so.1` present; `ubuntu-appindicators` extension is enabled and active. |
| Global shortcuts | GNOME portal declares `GlobalShortcuts`; `org.freedesktop.portal.GlobalShortcuts` is present on the session bus; `org.gnome.Settings.GlobalShortcutsProvider` is running. No binding was attempted because it opens an interactive prompt. |
| Input method | `ibus-daemon` and helpers running; `XMODIFIERS=@im=ibus`; `QT_IM_MODULE=ibus`; GNOME input sources are only `[('xkb', 'us')]`; zero non-XKB Pinyin/Rime/Mozc engines in `ibus list-engine`; `GTK_IM_MODULE` unset. |
| Build readiness | `cargo`/`rustc` not on `PATH`; `node_modules` absent; no `pkg-config` entries for `x11`, `gtk+-3.0`, or `webkit2gtk-4.1` (runtime `libwebkit2gtk-4.1.so.0` exists). The app was not built in Phase 0. |

The corpus numbers are a snapshot of this host, not universal constants. They show which fields the parser and discovery policy must handle in practice.

## 4. Decisions

### D-01 — Item kinds stay schema-compatible

- `.desktop` entries map to the existing `link` kind; executable files map to `exe`; folders, URLs, commands, and scenarios keep their existing kinds.
- `settings.json` / `items.json` schema remains unchanged. A Windows-written item on Linux fails with an explicit unsupported/missing-target message instead of being migrated.
- Linux `item_target_key` must preserve case and POSIX separators; only the Windows implementation folds case and converts `/` to `\`.

### D-02 — `.desktop` parsing uses a maintained decoder plus a project-owned policy layer

**Selected dependency:** `freedesktop-desktop-entry` 0.8.4 (crate API inspected during Phase 0; MPL-2.0).

Why it wins over alternatives:

- It already provides spec decoding, `default_paths()`, locale helpers, `DesktopEntry` field accessors, desktop actions, and an `exec` module.
- `freedesktop_entry_parser` is a generic INI-like parser with no Exec expansion and no recent release.
- `freedesktop-file-parser` 0.3.1 stores `Exec` as a raw string (no Exec argument expansion API in the inspected source).
- A project-owned parser would duplicate a subtle spec for little benefit.

The crate is a decoder, not a discovery policy. DeskRun must implement:

- Group files by desktop ID and resolve shadowed IDs by XDG precedence (user directory overrides system directories).
- Keep only `Type=Application`; hide `NoDisplay=true`, `Hidden=true`, malformed entries, and missing `TryExec` targets from automatic discovery. Manual import of an explicit file may still be allowed.
- Evaluate `OnlyShowIn` / `NotShowIn` case-insensitively against `XDG_CURRENT_DESKTOP`; do not assume the crate's normalized desktop list matches the raw entry tokens.
- Append explicit Flatpak and Snap export application directories after the XDG roots, since not every session exports them in `XDG_DATA_DIRS`.
- **Do not ship the crate's `parse_exec` unchanged.** The inspected 0.8.4 source treats `%%` as an unknown field code and drops that argument, while the Desktop Entry specification requires `%%` to produce a literal `%`. Build a project-owned Exec expansion adapter (or pin a patched fork) and test `%%`, quoting, escapes, `%f`/`%F`, `%u`/`%U`, `%i`, `%c`, `%k`, empty arguments, and paths with spaces. Keep field codes inside quoted arguments literal, per spec.

### D-03 — Launch paths

- Prefer direct `Command::new(program).args(args)` from parsed Exec arguments with `Path=` as working directory; this avoids re-parsing user data through a shell.
- For `DBusActivatable=true` entries, call `gio launch <desktop-file>` so D-Bus activation is preserved. `gio launch` is verified on this host with a temporary entry.
- For `Terminal=true`, launch through `xdg-terminal-exec --dir <path> -- <argv...>` first; fall back to `$TERMINAL` and an explicit terminal adapter table (Ptyxis uses `--`, gnome-terminal/kgx/ptyxis, konsole, kitty, alacritty, wezterm, foot, xfce4-terminal, xterm). Do not hardcode one terminal.
- `.desktop` files must be parsed by DeskRun before launch, so discovery/search can use localized names and icons instead of showing file names.
- `target_is_gone` stays path-based for `exe`/`link`/`folder`. A missing `.desktop` file is genuinely gone; a `.desktop` file whose program is missing returns a launch error naming the program.

### D-04 — Shell, terminal, and elevation

- Command items execute via the user's login shell: `$SHELL -lc <line>`, falling back to `/bin/sh -lc` when `$SHELL` is unset or unusable. This matches the existing free-form command model and preserves PATH setup from login profiles.
- `keep_open` wraps the command in `xdg-terminal-exec` first, then the terminal fallback table. The terminal must stay interactive after the command finishes.
- Elevation uses `pkexec` only, with an explicit environment pass-through allowlist for GUI sessions (`DISPLAY`, `WAYLAND_DISPLAY`, `XAUTHORITY`, `XDG_RUNTIME_DIR`, `DBUS_SESSION_BUS_ADDRESS`, plus locale). There is no `sudo` fallback. Missing polkit, unavailable agent, and denied elevation produce distinct errors.
- URL/folder launching continues through `tauri-plugin-opener` / `xdg-open`; elevation is ignored for URL items, as on Windows.

### D-05 — Hotkeys and the Wayland toggle path

- X11: keep `tauri-plugin-global-shortcut`; Linux default becomes `Ctrl+Alt+Space` because `Alt+Space` is commonly a window-manager shortcut and KRunner uses it. Existing registration-failure warnings stay.
- Native Wayland: the MVP contract is a desktop shortcut bound by the user's desktop to `deskrun --toggle`.
- CLI semantics: `deskrun --toggle` as the first instance must show the window after initialization; when an instance is already running, the single-instance callback must toggle show/hide. This needs explicit argument handling in `run_app`/setup, not only the existing callback that ignores args.
- XDG GlobalShortcuts portal: keep out of the MVP default path. Evidence: interface present here, but end-to-end binding not validated, desktop behavior varies, and public GNOME 50.x reports describe the consent dialog failing to appear. Revisit after the MVP as an experimental opt-in.

### D-06 — Window placement and display handling

- X11 backend uses Tauri's monitor list plus an X11 pointer query, preserving the existing center-on-pointer-monitor, clamp, and saved-position behavior.
- Native Wayland lets the compositor place top-level windows. Disable "Follow the pointer" and saved-position restoration on Wayland and explain the reason in Settings.
- Force `GDK_BACKEND=x11` only for Xwayland smoke tests, never as the shipping default on Wayland. Xwayland results do not close the X11 acceptance gate.
- Keep the existing blur-to-hide behavior, but test focus transitions around dialogs and tray menus on both GNOME and KDE before locking it.

### D-07 — Theme, tray, and built-in tools

- Linux has no Mica. `backdrop_supported()` returns false and the existing Fluent opaque CSS fallback remains.
- System light/dark continues through the webview `prefers-color-scheme`; backend startup theme detection must not depend on Windows Registry.
- Tray uses menu events only. On Ubuntu GNOME the AppIndicator host is active here; on upstream GNOME the user needs an AppIndicator extension, which must be documented.
- Built-in tools become a per-OS table checked for executable availability at runtime; Windows-only tools and registry commands are hidden on Linux.

### D-08 — Launcher smoke result

The `.desktop` launch path was verified end to end for a non-GUI entry: `desktop-file-validate` accepted the file, `gio launch` ran the `Exec` line, and the marker file was written. `NoDisplay=true` did not block direct launch, confirming that discovery must apply visibility rules itself.

## 5. Open validation gates

These items are intentionally **not** claimed as passed by Phase 0:

| Gate | What must be verified | When | Blocking? |
| --- | --- | --- | --- |
| G1 — Real Xorg | On Ubuntu 24.04 + Xorg/Xfce/KDE X11: global hotkey while another app has focus, pointer-monitor placement, multi-monitor negative coordinates, always-on-top/decorations/skip-taskbar, tray menu | Phase 1 / Phase 3 | Yes, for X11 full-parity sign-off |
| G2 — Fedora / KDE | Run `scripts/linux-phase0-probe.sh`; check `.desktop` import, tray host, desktop shortcut toggle, `xdg-terminal-exec`, portal presence on Fedora GNOME and KDE Wayland | Phase 1 | Yes, for supported-matrix sign-off |
| G3 — Chinese IME | Enable a Chinese input source; test WebKitGTK composition, candidate window, Enter/arrow keys, and commit behavior with the built app | Phase 3 / Phase 4 | Yes, for release |
| G4 — Buildable spike | Install toolchain and Tauri Linux dev packages; verify window, tray, single-instance `--toggle` first launch and second launch | Phase 1 | Yes, for Phase 2 start |
| G5 — GNOME without Ubuntu extension | Document and verify tray requirement on upstream GNOME; record behavior when no StatusNotifier host exists | Phase 4 | No, documentation/support scope |
| G6 — Portal hotkey spike | Optional opt-in experiment after MVP; verify bind, rebind, and denial behavior on GNOME/KDE | Post-MVP | No |

Phase 0 exit condition met in the decision sense: the MVP boundary is fixed, a parser approach is chosen, and a reliable fallback path exists for Wayland (`deskrun --toggle` via a desktop shortcut, with tray as a secondary path). Full target validation remains gated above.

## 6. Re-running the probe

Run this on each target desktop (non-destructive; only temporary files under `TMPDIR`, no package installs or settings changes):

```bash
bash scripts/linux-phase0-probe.sh
```

The script reports the session/display stack, `.desktop` corpus shape, launcher/terminal/elevation tools, tray host, GlobalShortcuts interface presence, input-method environment, and a temporary non-GUI `.desktop` launch smoke test. Attach its output to the relevant gate issue.

## 7. References

- freedesktop.org Desktop Entry Specification: <https://specifications.freedesktop.org/desktop-entry-spec/latest/>
- freedesktop.org Desktop Entry `Exec` variables: <https://specifications.freedesktop.org/desktop-entry-spec/latest/exec-variables.html>
- `freedesktop-desktop-entry` crate: <https://crates.io/crates/freedesktop-desktop-entry>
- XDG Base Directory Specification: <https://specifications.freedesktop.org/basedir-spec/latest/>
- Tauri v2 Linux prerequisites: <https://v2.tauri.app/start/prerequisites/>
- Tauri v2 system tray (Linux mouse events unsupported): <https://v2.tauri.app/learn/system-tray/>
- Desktop Entry `%%` literal-percent requirement and GLib edge case: <https://gitlab.gnome.org/GNOME/glib/-/work_items/4111>
- Wayland client-side window positioning limitation: <https://lists.freedesktop.org/archives/wayland-devel/2021-May/041838.html>
- GNOME portal GlobalShortcuts reliability report on Ubuntu 26.04 / GNOME 50.1: <https://gitlab.gnome.org/GNOME/gnome-control-center/-/work_items/3833>
