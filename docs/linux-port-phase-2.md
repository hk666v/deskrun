# DeskRun Linux Port — Phase 2 Completion Record

- Date: 2026-12-15
- Status: **Completed**
- Scope: freedesktop `.desktop` parsing, XDG discovery, `.desktop` launching, Linux icon lookup, and the related platform-aware frontend wiring.
- Predecessor: [`linux-port-phase-1.md`](./linux-port-phase-1.md)

## 1. Summary

DeskRun now reads real XDG `.desktop` entries, lists installed applications, imports them as
ordinary library items, launches them through their `Exec` or D-Bus definition, and resolves their
icons from the XDG icon theme directories.

The Windows implementations remain behind `cfg(windows)` and still compile in the cross-target
check.

## 2. Parser and Exec expansion

- Dependency: `freedesktop-desktop-entry = { version = "0.8.4", default-features = false }` under
  `[target.'cfg(target_os = "linux")'.dependencies]`.
- `src-tauri/src/platform/linux/desktop_entry.rs`:
  - decodes entries with `DesktopEntry::from_path` and the user's locale list;
  - implements discovery policy (Type=Application, Hidden/NoDisplay, TryExec, OnlyShowIn/NotShowIn
    compared case-insensitively against `XDG_CURRENT_DESKTOP`, localized names);
  - implements a project-owned Exec expansion because the crate's `parse_exec` omits `--icon` for
    `%i` and drops `%%` instead of emitting a literal percent sign.
- Exec expansion supports `%f %F %u %U %i %c %k %%`; deprecated `%d %D %n %N %v %m` expand to
  nothing. Quoted arguments keep field codes literal, quoted paths with spaces stay a single
  argument, and unmatched quotes produce an error instead of launching a malformed command.
- Field codes in test coverage include standalone and embedded forms, literal percent, icon
  arguments, localized `%c`, desktop-file path `%k`, missing URIs, empty Exec, and localised names.

## 3. Launching

- `LaunchItemKind::Link` targets ending in `.desktop` are intercepted in the platform layer
  (`platform::launch_link_override`); ordinary links keep the shared `tauri-plugin-opener` path.
- Launch path:
  1. decode the entry and validate Type=Application, Hidden, TryExec, and the presence of Exec or
     D-Bus activation;
  2. if `DBusActivatable=true`, try `gio launch <file>` and fall back to the parsed Exec line when
     `gio` is absent or unsuccessful;
  3. otherwise spawn the expanded argv directly with `Command::new`, applying `Path=` as the working
     directory (with `~/` expansion and a clear error if the directory is missing);
  4. `Terminal=true` uses `xdg-terminal-exec` first, then falls back to Ptyxis, GNOME Terminal,
     kgx, Konsole, kitty, Alacritty, WezTerm, foot, xfce4-terminal, or xterm with their respective
     separators.
- Windows `.lnk` files on Linux return an explicit "not supported" error. Elevating a `.desktop`
  entry is rejected explicitly (desktop entries are not run through `pkexec`).
- Scenarios reuse the same platform link dispatch for their Link steps.

## 4. Discovery

`src-tauri/src/platform/linux/discovery.rs` scans:

- XDG application roots: `$XDG_DATA_HOME/applications` (or `~/.local/share/applications`), every
  `$XDG_DATA_DIRS/applications` entry, plus Flatpak and Snap export application directories when
  present;
- the user's desktop directory from `~/.config/user-dirs.dirs` (with `~/Desktop` fallback) when the
  Desktop source is enabled.

Behaviour:

- desktop IDs are de-duplicated in root precedence order;
- a user override shadows a lower-priority entry even when it uses `NoDisplay`/`Hidden` — the lower
  copy must not reappear;
- visibility filters match the parser policy; desktop IDs seen in the application roots are not
  re-added from the Desktop directory;
- candidates use the existing `kind = "link"` item shape, `confidence = "high"`, stable hashed IDs,
  and the `already_exists` flag uses the same canonical target key as storage;
- results sort by existing status, source rank (applications before desktop), then name.

The Discovery UI hides the Windows "Registry" source on Linux, relabels "Start Menu" as
"Applications", and uses Linux-specific empty-state / confidence hints.

## 5. Icons

- `platform/linux/icons.rs` resolves `.desktop` `Icon=` values:
  - absolute icon paths are accepted directly;
  - named icons are searched in `pixmaps` directories and XDG icon themes, preferring a configured
    GTK theme, the desktop-derived theme (Yaru/Adwaita on GNOME/Ubuntu, breeze on KDE), `hicolor`,
    and falling back to other themes with an `index.theme`.
  - common PNG sizes (`@2x` variants, 128/256/512px, scalable SVG) and category folders are checked.
- `icons.rs` caches the resolved source image under the item's `icons/` directory using the existing
  cache-key scheme and stale-icon cleanup; SVG icons are preserved and announced as
  `image/svg+xml` by `read_icons`. Missing icons keep the text-label fallback.
- No rasterization of SVG/XPM is performed; XPM is not accepted.

## 6. Frontend platform wiring

- `App.tsx` stores `PlatformInfo` from bootstrap, uses `platform.appExtensions` for the app picker
  (`desktop`, `appimage` on Linux), and passes platform facts to discovery, cards, hover previews,
  and command copy.
- `buildCommandPreview` uses `cmd.exe /C|/K` on Windows and `<shell> -lc <payload>` on Linux.
- `compactPath` collapses long POSIX paths (`/.../tail/file`) without rewriting them as Windows
  paths.
- `DiscoveryPanel` labels and hints adapt to the Linux platform; i18n keys were added to both the
  English and Chinese dictionaries.

## 7. Verification

| Check | Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm run test:js` | Passed: 15 files, 174 tests |
| `npm run build` | Passed |
| `cargo test` (Linux) | Passed: 97 tests, 0 failed, 2 ignored host smoke tests |
| `cargo clippy --all-targets -- -D warnings` (Linux) | Passed |
| `cargo fmt --check` | Passed |
| `cargo check --target x86_64-pc-windows-gnu --all-targets` | Passed (compile-only) |
| Host XDG corpus smoke (ignored test, run manually) | 39 visible candidates discovered from this host; all 39 Exec lines expanded successfully |
| Host icon smoke (ignored test, run manually) | Ptyxis resolved to `/usr/share/icons/Yaru/256x256/apps/org.gnome.Ptyxis.png`; Chrome to hicolor PNG |
| Runtime smoke (Xwayland) | Window created at 760×560, `Map State: IsViewable`; no startup crash |

## 8. Deferred / known limits

- Desktop Actions (`[Desktop Action ...]`) are decoded by the crate but not surfaced in the UI or
  launcher yet.
- Launching with URIs (e.g. passing files to `%f`/`%U`) is implemented in the expander and tested,
  but the launcher currently passes an empty URI list.
- Icon lookup is heuristic theme/size search rather than a full icon cache; XPM and symbolic-only
  fallbacks are not converted.
- A `.desktop` item stores the original file path. Removing or uninstalling the package makes the
  target gone; config export/import carries the path, not a copy of the desktop file.
- Real Xorg/Fedora/KDE validation, Wayland `deskrun --toggle`, Linux built-in tools, packaging and
  CI matrix remain in Phases 3–4.
