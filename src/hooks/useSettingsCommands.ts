import { open } from "@tauri-apps/plugin-dialog";
import {
  exportConfig,
  importConfig,
  openConfigDirectory,
  setAccent,
  setCloseOnLaunch,
  setConfigDirectory,
  setDensity,
  setDisplayMode,
  setFocusSearchKey,
  setFollowCursorMonitor,
  setFollowSystemTheme,
  setHotkey,
  setLaunchOnStartup,
  setSelectNextKey,
  setSelectPreviousKey,
  setTheme,
  setToggleSidebarKey,
  setUiScale,
} from "../lib/commands";
import { t } from "../lib/i18n";
import type { BootstrapData, Settings } from "../types";

interface SettingsCommandsOptions {
  setSettings: (settings: Settings) => void;
  /// `set_config_directory` answers with the whole bootstrap payload, because
  /// the data folder itself changed.
  applySettingsResponse: (data: BootstrapData) => void;
  applyBootstrapData: (data: BootstrapData) => void;
  setStartupWarning: (message: string) => void;
  notify: (message: string) => void;
  run: (action: () => Promise<void>, failureMessage: string) => Promise<void>;
  withNativeDialog: <T>(action: () => Promise<T>) => Promise<T>;
}

/// Everything the settings drawer can do, in one place.
///
/// Each handler used to be written out inline in `App.tsx`, and all thirteen had
/// the same shape: call a command, store what came back, say so in a toast, and
/// report a failure the same way. The drawer stays a pure view; this owns what
/// its controls do.
export function useSettingsCommands(options: SettingsCommandsOptions) {
  const { setSettings, notify, run, withNativeDialog } = options;

  /// One field changed, and optionally a line of toast says so.
  const change = (
    apply: () => Promise<Settings>,
    failure: string,
    done?: () => string,
  ) =>
    run(async () => {
      setSettings(await apply());
      if (done) {
        notify(done());
      }
    }, failure);

  /// A cancelled folder picker answers with null, and nothing should happen.
  const pickDirectory = async () => {
    const result = await withNativeDialog(() =>
      open({ directory: true, multiple: false }),
    );
    return typeof result === "string" ? result : null;
  };

  return {
    onSetHotkey: (value: string) =>
      change(
        () => setHotkey(value),
        t("app.hotkeyError"),
        () => t("app.hotkeyUpdated"),
      ),
    onSetFocusSearchKey: (value: string) =>
      change(() => setFocusSearchKey(value), t("app.shortcutError")),
    onSetToggleSidebarKey: (value: string) =>
      change(() => setToggleSidebarKey(value), t("app.shortcutError")),
    onSetSelectNextKey: (value: string) =>
      change(() => setSelectNextKey(value), t("app.shortcutError")),
    onSetSelectPreviousKey: (value: string) =>
      change(() => setSelectPreviousKey(value), t("app.shortcutError")),
    onToggleStartup: (value: boolean) =>
      change(
        () => setLaunchOnStartup(value),
        t("app.startupError"),
        () => (value ? t("app.startupOn") : t("app.startupOff")),
      ),
    onToggleCloseOnLaunch: (value: boolean) =>
      change(
        () => setCloseOnLaunch(value),
        t("app.settingError"),
        () => (value ? t("app.closeOnLaunchOn") : t("app.closeOnLaunchOff")),
      ),
    onToggleFollowCursor: (value: boolean) =>
      change(
        () => setFollowCursorMonitor(value),
        t("app.settingError"),
        () => (value ? t("app.followCursorOn") : t("app.followCursorOff")),
      ),
    onSetDisplayMode: (value: "grid" | "list") =>
      change(
        () => setDisplayMode(value),
        t("app.displayModeError"),
        () => (value === "list" ? t("app.listEnabled") : t("app.gridEnabled")),
      ),
    onSetAccent: (value: Settings["accent"]) =>
      change(() => setAccent(value), t("app.settingError")),
    onSetDensity: (value: Settings["density"]) =>
      change(() => setDensity(value), t("app.settingError")),
    onSetTheme: (value: Settings["theme"]) =>
      change(() => setTheme(value), t("app.themeError")),
    onToggleFollowSystemTheme: (value: boolean) =>
      change(() => setFollowSystemTheme(value), t("app.themeError")),
    onSetUiScale: (value: number) =>
      change(
        () => setUiScale(value),
        t("app.uiScaleError"),
        () => t("app.uiScale", { percent: Math.round(value * 100) }),
      ),
    onChooseConfigDirectory: () =>
      run(async () => {
        const result = await pickDirectory();
        if (!result) {
          return;
        }

        options.applySettingsResponse(await setConfigDirectory(result));
        notify(t("app.configDirUpdated"));
      }, t("app.configDirError")),
    onOpenConfigDirectory: () =>
      run(async () => {
        await withNativeDialog(() => openConfigDirectory());
        notify(t("app.configDirOpened"));
      }, t("app.configDirOpenError")),
    onResetConfigDirectory: () =>
      run(async () => {
        options.applySettingsResponse(await setConfigDirectory(null));
        notify(t("app.configDirReset"));
      }, t("app.configDirResetError")),
    onExportConfig: () =>
      run(async () => {
        const result = await pickDirectory();
        if (!result) {
          return;
        }

        notify(t("app.exported", { path: await exportConfig(result) }));
      }, t("app.exportError")),
    onImportConfig: () =>
      run(async () => {
        const result = await pickDirectory();
        if (!result) {
          return;
        }

        const data = await importConfig(result);
        options.applyBootstrapData(data);
        // A config is a file somebody else can hand over, and this one may
        // carry things that run commands. Say so where it cannot be missed.
        if (data.untrustedItemIds.length > 0) {
          options.setStartupWarning(
            t("app.importedUntrustedNotice", {
              count: data.untrustedItemIds.length,
            }),
          );
        }
        notify(t("app.configImported"));
      }, t("app.importConfigError")),
  };
}
