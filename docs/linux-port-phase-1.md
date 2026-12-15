# DeskRun Linux Port — Phase 1 Completion Record

- Date: 2026-12-14
- Status: **Completed**
- Scope: Compile decoupling and platform abstraction (Phase 1 of the Linux plan).
- Predecessor: [`linux-port-phase-0.md`](./linux-port-phase-0.md)

## 1. What Phase 1 delivers

DeskRun now builds and runs on Linux without compiling any Windows-only crate, and its Windows
origins remain behind `cfg(windows)` implementations with the same behaviour.

- OS-specific Cargo dependencies are conditional.
- A shared `platform` module owns all OS integration behind one API.
- The Windows implementation contains the existing Win32/registry logic.
- The Linux implementation provides the minimum needed for a runnable Tauri launcher: window
  monitor geometry via Tauri, shell command launching, `pkexec` elevation, CSS theme fallback, path
  classification, and path deduplication. Features that belong to Phase 2/3 are explicit stubs so
  the app compiles and starts without exposing broken Windows commands.
- `BootstrapData` now includes `platform` information for the frontend.

Phase 1 intentionally does **not** implement `.desktop` parsing/discovery, XDG icon extraction,
Linux built-in tools, Wayland `deskrun --toggle`, or frontend consumption of the new platform fields.

## 2. Platform layer

```text
src-tauri/src/platform/
  mod.rs                 MonitorRect, PlatformInfo, OS dispatch
  windows/
    mod.rs               platform_info, default_hotkey, classify_file, target_key, startup failure
    discovery.rs         existing Start Menu / Desktop / registry scanner (moved)
    icons.rs             existing Win32 icon extraction (moved)
    launcher.rs          cmd.exe commands, UAC elevation, .exe detection (moved)
    monitor.rs           existing Win32 work-area queries (moved)
    theme.rs             registry Windows 11/theme detection and Mica backdrop (moved)
  linux/
    mod.rs               platform_info, Ctrl+Alt+Space default, file classification, POSIX target key
    discovery.rs         empty scan stub (Phase 2)
    icons.rs             unsupported icon extraction stub (Phase 2)
    launcher.rs          $SHELL -lc commands, xdg-terminal-exec, pkexec, executable-bit detection
    monitor.rs           Tauri monitor/work-area resolution with Wayland-safe fallback
    theme.rs             no Mica; CSS fallback
```

### Shared surface used by the rest of the backend

| Function | Purpose |
| --- | --- |
| `platform_info()` | `os`, `shell`, `appExtensions`, `supportsBackdrop`, `supportsPointerMonitor` |
| `default_hotkey()` | `Alt+Space` on Windows; `Ctrl+Alt+Space` on Linux |
| `classify_file(path)` | `.exe`/`.lnk` on Windows; `.desktop` → `link`, executable bit → `exe` on Linux |
| `target_key(target)` | Windows case/separator folding; Linux case-preserving canonicalisation |
| `monitor_for_anchor(window, anchor)` | Win32 work area on Windows; Tauri `Monitor::work_area` on Linux |
| `save_file_icon(source, output)` | Win32 extraction on Windows; explicit unsupported error on Linux |
| `launch_command_line(...)` | `cmd.exe /C|/K` on Windows; `$SHELL -lc` / `xdg-terminal-exec` on Linux |
| `elevate_target(...)` | `ShellExecuteW("runas")` on Windows; `pkexec` for executable files on Linux |
| `backdrop_supported`, `system_prefers_light`, `apply_fluent_backdrop` | Win32 registry/Mica on Windows; opaque fallback on Linux |
| `report_startup_failure(error)` | `MessageBoxW` on Windows; stderr on Linux |

### Linux Phase 1 behaviour

- **Commands:** user's `$SHELL -lc` (falling back to `/bin/sh -lc`), optional working directory.
  Keep-open commands launch through `xdg-terminal-exec`; elevated commands use `pkexec`.
- **Keeper caveat:** `keep_open` + `run_as_admin` returns an explicit error on Linux for now.
- **Monitor placement:** uses the saved anchor if it hits a monitor, then the pointer's monitor
  when the session exposes a cursor, then current/primary/first monitor. Wayland sessions set
  `supportsPointerMonitor = false`; the compositor can still override placement.
- **File classification:** `.desktop` files map to the existing `link` kind; regular files with an
  executable bit map to `exe`. The shared schema is unchanged.
- **Hotkey:** Linux default is `Ctrl+Alt+Space`; existing registration-failure handling is unchanged.
- **Discovery and auto icons:** succeed/return cleanly without results on Linux until Phase 2/3.

## 3. Other source changes

- `src-tauri/Cargo.toml`: `windows` and `winreg` moved under `[target.'cfg(windows)'.dependencies]`.
- `src-tauri/src/lib.rs`: declares `platform`; startup failure reporting delegates to it.
- `src-tauri/src/hotkey.rs`: uses `MonitorRect` + `platform::monitor_for_anchor`; window-placement
  tests now run on both platforms.
- `src-tauri/src/icons.rs`: keeps cache/custom-icon logic; extraction delegates to the platform.
- `src-tauri/src/launcher.rs`: keeps templates/scenarios/URL/executable launch logic; command and
  elevation details delegate to the platform.
- `src-tauri/src/discovery.rs`: dispatcher to `platform::discovery::scan`; Windows scanner moved to
  `platform/windows/discovery.rs`.
- `src-tauri/src/theme.rs`: no registry/Mica imports; delegates capability/theme decisions.
- `src-tauri/src/models.rs`: `kind_for_extension` delegates to `platform::classify_file`;
  `Settings::default().hotkey` comes from `platform::default_hotkey`; `BootstrapData` gains
  `platform`.
- `src-tauri/src/storage.rs`: bootstrap fills `platform`; `item_target_key` delegates to the
  platform; tests cover platform-specific path rules and executable-bit classification.
- `src-tauri/src/builtin_tools.rs`: Windows table compiled only on Windows; Linux returns an empty
  list until Phase 3.
- `src/types.ts`, `src/dev-fixture.ts`: `PlatformInfo` added to `BootstrapData` and the browser
  fixture.

## 4. Verification performed

Host: Ubuntu 26.04.1, GNOME 50.1 Wayland with Xwayland `DISPLAY=:2`.
Toolchain: Rust 1.93.1 / Cargo 1.93.1, Node 24.15.0, Tauri Linux system dependencies installed.

| Check | Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm run test:js` | Passed: 15 files, 173 tests |
| `npm run build` | Passed (Vite production build) |
| `cargo check --locked --all-targets` (Linux) | Passed, no warnings |
| `cargo test --locked` (Linux) | Passed: 73 tests, 0 failed |
| `cargo clippy --locked --all-targets -- -D warnings` (Linux) | Passed |
| `cargo fmt --check` | Passed |
| `cargo check --target x86_64-pc-windows-gnu --locked --all-targets` | Passed (compile-only cross-check; no linking) |
| X11/Xwayland runtime smoke | First instance started; second invocation showed the `DeskRun` 760×560 window (`Map State: IsViewable`) with WebKit child processes running; logs showed only a libayatana-appindicator deprecation and a WebKit GTK `GLib-GIO-CRITICAL` check_unclosed warning, with no crash |

The Windows cross-check verifies that the Windows `cfg` modules, dependencies, and tests still
compile. It is not a Windows runtime test; Windows CI/VM verification remains on the existing
Windows workflow.

### Runtime smoke details

The binary was started for the smoke check with:

```bash
GDK_BACKEND=x11 DISPLAY=:2 WAYLAND_DISPLAY= WEBKIT_DISABLE_COMPOSITING_MODE=1 \
  src-tauri/target/debug/deskrun
```

The first process stays hidden as designed. A second invocation triggers the single-instance
callback, which calls `show_main_window`; `xwininfo -name DeskRun` reported `Map State: IsViewable`
with width `760` and height `560`, and `WebKitWebProcess` children were running. No crash or startup
error appeared in the application logs; the only messages were the libayatana-appindicator
deprecation warning and a WebKit GTK `GLib-GIO-CRITICAL` `check_unclosed` assertion warning.

## 5. Deferred to later phases

| Item | Phase |
| --- | --- |
| XDG `.desktop` parser, field-code expansion, discovery, and launcher | Phase 2 |
| XDG icon theme extraction and SVG MIME support | Phase 2 |
| Frontend consumption of `platform.appExtensions`, `platform.shell`, capability flags | Phase 2 |
| `Ctrl+Alt+Space` conflict hardening, Wayland `deskrun --toggle` CLI, first-instance handling | Phase 3 |
| X11 pointer-aware Xwayland vs. real Xorg placement verification | Phase 3 |
| Linux built-in tools list | Phase 3 |
| Packaging/CI matrix/docs | Phase 4 |

## 6. Linux development setup used

Debian/Ubuntu packages needed to build and run the Tauri app:

```bash
sudo apt-get install -y \
  build-essential curl wget file \
  libwebkit2gtk-4.1-dev libxdo-dev libssl-dev \
  libayatana-appindicator3-dev librsvg2-dev \
  rustc cargo rustfmt
```

Optional for clippy in this host: `rust-1.93-clippy`. On CI, installing the Rust toolchain through
`rustup` (or the distribution packages) and running the commands in section 4 is sufficient.
