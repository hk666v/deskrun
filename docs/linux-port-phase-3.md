# DeskRun Linux Port — Phase 3 Completion Record

- Date: 2026-12-15
- Status: **Completed (scoped slice)**
- Scope: Linux built-in tools and the `deskrun --toggle` CLI / single-instance toggle path for Wayland.
- Predecessor: [`linux-port-phase-2.md`](./linux-port-phase-2.md)

## 1. Linux built-in tools

The Linux Tools view now lists tools that are actually available on the current machine instead
of exposing the empty Windows-derived table.

`src-tauri/src/builtin_tools.rs` probes `PATH` for each candidate and builds the list in the same
order:

| Tool id | Name | Probe / command |
| --- | --- | --- |
| `terminal` | Terminal | First available of `xdg-terminal-exec`, `ptyxis`, `gnome-terminal`, `kgx`, `konsole`, `kitty`, `alacritty`, `wezterm`, `foot`, `xfce4-terminal`, `xterm` |
| `files` | Files | `xdg-open "$HOME"` (requires `xdg-open`) |
| `systemSettings` | Settings | First available of `gnome-control-center`, `systemsettings`, `mate-control-center`, `xfce4-settings-manager`, `cinnamon-settings` |
| `monitor` | System Monitor | First available GUI monitor, then `htop` / `top` in a kept-open terminal |
| `lockScreen` | Lock Screen | First available of `loginctl lock-session`, `xdg-screensaver lock`, `gnome-screensaver-command -l` |

- Missing programs are omitted instead of leaving dead buttons; a minimal system still gets
  Files and System Monitor when `xdg-open`/`top` exist.
- Linux tools never request elevation (`run_as_admin = false`).
- `builtin_tools::available_tools()` is used by `list_builtin_tools`; `find()` returns the owned
  tool from the same available list so stale ids cannot launch unavailable tools.
- The frontend Tools panel now receives `PlatformInfo`, shows the Linux subtitle, and has English /
  Chinese labels for the new tool ids.

On this host the probe reports:

```text
terminal=xdg-terminal-exec
files=xdg-open "$HOME"
systemSettings=gnome-control-center
monitor=top
lockScreen=loginctl lock-session
```

## 2. `deskrun --toggle`

`src-tauri/src/lib.rs` now recognizes the exact `--toggle` flag:

- **First instance (`deskrun --toggle`)**: after state, hotkey, theme, and tray setup, the main
  window is shown immediately instead of staying hidden. The frontend still focuses the search box
  once it finishes mounting.
- **Already-running instance**: the single-instance plugin inspects the hand-off arguments. With
  `--toggle` it calls `toggle_main_window` (show when hidden, hide when visible); without the flag it
  keeps the existing "show the launcher" behavior.
- **No flag**: startup remains hidden, so autostart/login behavior is unchanged.
- `--toggle-extra` or other arguments do not accidentally match; matching is exact.

### Wayland desktop-shortcut setup

Native Wayland does not allow an unprivileged app to grab global keys reliably. The supported
fallback is a desktop shortcut that runs the installed binary with `--toggle`, for example:

```ini
[Desktop Entry]
Type=Application
Name=Toggle DeskRun
Exec=/absolute/path/to/deskrun --toggle
Terminal=false
NoDisplay=true
```

In GNOME Settings → Keyboard → Custom Shortcuts (or the KDE custom shortcut editor), assign the
shortcut to that command. Running it while DeskRun is hidden shows the window; running it again
hides it. The XDG GlobalShortcuts portal remains a deferred optional experiment (see Phase 0).

## 3. Verification

| Check | Result |
| --- | --- |
| Frontend `npm run typecheck` | Passed |
| Frontend `npm run test:js` | Passed: 15 files, 174 tests |
| Frontend `npm run build` | Passed |
| Linux `cargo test` | Passed: 99 tests, 0 failed, 3 ignored host-specific smoke tests |
| Linux `cargo clippy --all-targets -- -D warnings` | Passed |
| `cargo fmt --check` | Passed |
| Windows cross-target `cargo check --all-targets` | Passed (compile-only) |
| Host built-in tools smoke (ignored test) | Reported terminal, files, systemSettings, monitor, lockScreen on this host |
| `deskrun --toggle` runtime smoke (Xwayland) | First invocation → window `IsViewable`; second invocation → `IsUnMapped`; third invocation → `IsViewable` |
| Native GNOME Wayland smoke | First `--toggle` and a second `--toggle` both exited cleanly/handed off with the launcher process still alive and no error logs |

The toggle smoke started the debug binary with `GDK_BACKEND=x11 DISPLAY=:2`; a second invocation
returned through the single-instance channel, and `xwininfo -name DeskRun` reported the states
above. The process was cleaned up afterwards.

## 4. Remaining Phase 3 / later items

- The Wayland GlobalShortcuts portal is still intentionally deferred.
- Settings does not yet disable or annotate "Follow the pointer" on Wayland using
  `PlatformInfo.supportsPointerMonitor`; the monitor fallback already avoids pointer assumptions.
- Real Xorg and Fedora/KDE validation, packaging, and CI matrix remain Phase 4 (or follow-up
  desktop QA).
