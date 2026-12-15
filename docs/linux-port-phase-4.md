# DeskRun Linux Port — Phase 4 Completion Record

- Date: 2026-12-15
- Status: **Completed**
- Scope: Linux packaging, cross-platform helper scripts, CI matrix, release matrix, and headless X11 smoke test.
- Predecessor: [`linux-port-phase-3.md`](./linux-port-phase-3.md)

## 1. Linux bundle configuration

`src-tauri/tauri.conf.json` now carries package metadata and Linux-specific bundle settings:

- `bundle.category = "Utility"`
- `bundle.shortDescription` / `bundle.longDescription` / `bundle.publisher`
- `bundle.icon` includes the 512×512 `icons/icon.png` alongside the existing PNG/ICO/ICNS icons
- `bundle.linux.deb.desktopTemplate = "linux/deskrun.desktop"` and `section = "utils"`
- `bundle.linux.rpm.desktopTemplate = "linux/deskrun.desktop"`
- `bundle.linux.appimage = {}`

The custom Handlebars template is `src-tauri/linux/deskrun.desktop`. Tauri's default desktop file
starts the executable without arguments, which would start DeskRun hidden on a fresh launch. The
template instead uses:

```ini
Exec={{exec}} --toggle
StartupWMClass=deskrun
Icon={{icon}}
Name={{name}}
```

Tauri uses the debian data staging path for both `.deb` and AppImage and reads the deb template, so
all three Linux formats ship an entry that shows the launcher when clicked.

Build command:

```bash
npm run tauri build -- --bundles deb,rpm,appimage
```

Outputs are placed under `src-tauri/target/release/bundle/{deb,rpm,appimage}`.

## 2. Cross-platform scripts

- `scripts/check-versions.mjs`: reads and compares the version in `src-tauri/Cargo.toml`,
  `src-tauri/tauri.conf.json`, and `package.json`. Replaces the PowerShell-only CI step.
- `scripts/clean.mjs`: cross-platform replacement for the old PowerShell `clean` script; removes
  `src-tauri/target`, `dist`, and `node_modules/.vite`, with a `--dry-run` option and a
  repository-root safety check.
- `scripts/linux-smoke-test.sh`: headless X11 smoke test. It launches the binary with `--toggle`,
  waits for the window to become `IsViewable`, invokes `--toggle` again, and checks the window
  becomes `IsUnMapped` while the first process stays alive.
- `package.json`: `clean` now runs `node scripts/clean.mjs`; `check:versions` runs the version
  checker.

## 3. CI and release workflows

### `.github/workflows/ci.yml`

Matrix: `windows-latest` and `ubuntu-22.04` (older LTS for glibc compatibility).

- Installs Tauri Linux build dependencies on Ubuntu: `build-essential`, `curl`, `dbus`, `file`,
  `libayatana-appindicator3-dev`, `librsvg2-dev`, `libssl-dev`, `libwebkit2gtk-4.1-dev`,
  `libxdo-dev`, `patchelf`, `wget`, `x11-utils`, `xvfb`.
- Runs `npm ci`, type check, frontend build, frontend tests, Rust tests, Rust clippy, Rust fmt,
  and the cross-platform version check on both OSes.
- Linux-only: builds the debug binary with `cargo build --locked` and runs
  `dbus-run-session -- xvfb-run -a ... bash scripts/linux-smoke-test.sh`.

### `.github/workflows/release.yml`

Matrix: Windows (`windows-latest`, default MSI/NSIS bundles) and Linux
(`ubuntu-22.04`, `--bundles deb,rpm,appimage`).

- Installs Linux bundle dependencies including `rpm`, `patchelf`, and `desktop-file-utils`.
- Runs the version consistency check before `tauri-apps/tauri-action@v0`.
- Publishes `.msi`/NSIS `.exe` on Windows and `.deb`, `.rpm`, `.AppImage` on Linux to the tagged
  release.

## 4. Verification performed locally

Host: Ubuntu 26.04.1, Rust 1.93.1, Tauri CLI 2.10.1.

| Check | Result |
| --- | --- |
| `node scripts/check-versions.mjs` | `All three report 0.3.0` |
| Workflow YAML parse (Python `yaml.safe_load`) | Both workflows parsed; job keys present |
| `bash -n scripts/linux-smoke-test.sh` | Passed |
| Xvfb + dbus smoke (debug binary) | Passed: first `--toggle` viewable, second hidden, first process alive |
| Xvfb + dbus smoke (release binary) | Passed |
| `.deb` build | `DeskRun_0.3.0_amd64.deb` produced (5.4 MB) |
| `.rpm` build | `DeskRun-0.3.0-1.x86_64.rpm` produced (5.4 MB) |
| `.AppImage` build | `DeskRun_0.3.0_amd64.AppImage` produced (83 MB) |
| AppImage Xvfb smoke (`APPIMAGE_EXTRACT_AND_RUN=1`) | Passed: show / hide / first process alive |

### Generated `.deb` inspection

- Package: `desk-run`, Version `0.3.0`, Architecture `amd64`, Section `utils`,
  Maintainer `OpenAI`.
- Depends: `libayatana-appindicator3-1, libwebkit2gtk-4.1-0, libgtk-3-0`.
- Files: `/usr/bin/deskrun` (17.4 MB), `/usr/share/applications/DeskRun.desktop`,
  hicolor icons at 32×32, 128×128, 512×512 (plus Tauri's generated `256x256@2` variant).
- Extracted desktop file:
  ```ini
  [Desktop Entry]
  Categories=Utility;
  Comment=Keyboard-first desktop launcher
  Exec=deskrun --toggle
  StartupWMClass=deskrun
  Icon=deskrun
  Name=DeskRun
  Terminal=false
  Type=Application
  ```
- `desktop-file-validate` passed on the extracted desktop file.

### Generated `.rpm` inspection

- Package: `desk-run`, Version `0.3.0`, Release `1`, Architecture `x86_64`.
- Files match the deb layout: `/usr/bin/deskrun`, `/usr/share/applications/DeskRun.desktop`,
  and hicolor icons.
- Requires include `libayatana-appindicator3.so.1()(64bit)`, `libwebkit2gtk-4.1.so.0()(64bit)`,
  and `libgtk-3.so.0()(64bit)`.

### AppImage inspection

- `DeskRun.AppDir/DeskRun.desktop` and `DeskRun.AppDir/usr/share/applications/DeskRun.desktop`
  both contain `Exec=deskrun --toggle`.
- AppImage runtime smoke passed under Xvfb with `APPIMAGE_EXTRACT_AND_RUN=1`.

## 5. Runtime requirements and caveats

- The `.deb`/`.rpm` declare WebKitGTK 4.1, GTK 3, and AppIndicator dependencies; the AppImage still
  relies on the host for WebKitGTK 4.1 (`libwebkit2gtk-4.1.so.0` is not fully self-contained).
- On GNOME, the tray icon needs the AppIndicator extension (enabled by default on Ubuntu).
- Packages are unsigned; signing/notarization is not part of this phase.
- The GitHub workflows were validated structurally and through the same commands locally, but the
  workflows themselves have not been executed on GitHub Actions from this environment.
- `scripts/clean.mjs` was not executed locally to avoid deleting build artifacts; its logic is a
  direct removal of the same three build directories as the previous PowerShell script, with a
  `--dry-run` flag for safe inspection.
