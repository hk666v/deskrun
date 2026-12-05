import { For, Show } from "solid-js";
import type { ConfigDirectoryInfo, Settings } from "../types";
import { t } from "../lib/i18n";
import { ShortcutInput } from "./ShortcutInput";

interface SettingsPanelProps {
  open: boolean;
  settings: Settings;
  configDirectory: ConfigDirectoryInfo;
  onClose: () => void;
  onSetHotkey: (value: string) => void;
  onSetFocusSearchKey: (value: string) => void;
  onSetToggleSidebarKey: (value: string) => void;
  onToggleStartup: (value: boolean) => void;
  onToggleCloseOnLaunch: (value: boolean) => void;
  onToggleFollowCursor: (value: boolean) => void;
  onSetDisplayMode: (value: "grid" | "list") => void;
  onSetUiScale: (value: number) => void;
  onChooseConfigDirectory: () => void;
  onOpenConfigDirectory: () => void;
  onResetConfigDirectory: () => void;
  onExportConfig: () => void | Promise<void>;
  onImportConfig: () => void | Promise<void>;
}

const ROW = "border-b border-line py-2.5 last:border-b-0";
/// The interface sizes on offer, as webview zoom factors.
const UI_SCALE_STEPS = [0.9, 1, 1.15, 1.3];
const GHOST_BUTTON =
  "rounded-sharp border border-line px-2 py-1 text-meta text-fg-muted transition-colors duration-100 hover:bg-fill hover:text-fg disabled:cursor-not-allowed disabled:opacity-45";

export function SettingsPanel(props: SettingsPanelProps) {
  return (
    <Show when={props.open}>
      <div
        class="fixed inset-0 z-scrim flex animate-fade-in justify-end rounded-window bg-scrim"
        onClick={(event) => {
          // Clicking the scrim dismisses, matching the editor dialog and the
          // context menu. Only the scrim itself counts, not a click that
          // bubbled up from inside the drawer.
          if (event.target === event.currentTarget) {
            props.onClose();
          }
        }}
      >
        <aside
          role="dialog"
          aria-modal="true"
          aria-label={t("settings.title")}
          class="flex h-full min-h-0 w-[340px] animate-slide-in flex-col overflow-hidden border-l border-line bg-raised shadow-overlay"
        >
          <div class="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <h2 class="text-title font-semibold text-fg">{t("settings.title")}</h2>
            <button
              type="button"
              onClick={props.onClose}
              class="rounded-sharp px-2 py-1 text-label text-fg-subtle transition-colors duration-100 hover:bg-fill hover:text-fg"
            >
              {t("common.done")}
            </button>
          </div>

          <div class="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
            <section class="flex flex-col">
              <h3 class="mb-1 text-label font-medium text-fg">{t("settings.general")}</h3>

              {/* Every one of these is filled by pressing the combination, not
                  by typing it: see ShortcutInput. */}
              <div class={`flex flex-col gap-1 ${ROW}`}>
                <span class="text-meta text-fg-subtle">{t("settings.globalHotkey")}</span>
                <ShortcutInput
                  label={t("settings.globalHotkey")}
                  value={props.settings.hotkey}
                  onCommit={props.onSetHotkey}
                />
              </div>

              {/* The window's own two keys. They are written the same way the
                  global hotkey is, and anything without Ctrl or Alt is refused:
                  a bare letter would be eaten before it reached the search box. */}
              <div class={`flex flex-col gap-1 ${ROW}`}>
                <span class="text-meta text-fg-subtle">{t("settings.focusSearch")}</span>
                <ShortcutInput
                  label={t("settings.focusSearch")}
                  value={props.settings.focusSearchKey}
                  onCommit={props.onSetFocusSearchKey}
                />
              </div>

              <div class={`flex flex-col gap-1 ${ROW}`}>
                <span class="text-meta text-fg-subtle">{t("settings.toggleSidebar")}</span>
                <ShortcutInput
                  label={t("settings.toggleSidebar")}
                  value={props.settings.toggleSidebarKey}
                  onCommit={props.onSetToggleSidebarKey}
                />
              </div>

              <ToggleRow
                label={t("settings.launchAtLogin")}
                checked={props.settings.launchOnStartup}
                onChange={props.onToggleStartup}
              />
              <ToggleRow
                label={t("settings.hideAfterLaunch")}
                checked={props.settings.closeOnLaunch}
                onChange={props.onToggleCloseOnLaunch}
              />

              <label class={`flex items-center justify-between gap-3 ${ROW}`}>
                <span class="min-w-0">
                  <span class="block text-label text-fg-muted">{t("settings.followPointer")}</span>
                  <span class="mt-0.5 block text-meta text-fg-subtle">
                    {t("settings.followPointerHint")}
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={props.settings.followCursorMonitor}
                  onChange={(event) => props.onToggleFollowCursor(event.currentTarget.checked)}
                  class="h-3.5 w-3.5 shrink-0 accent-signal"
                />
              </label>

              <div class={`flex items-center justify-between gap-3 ${ROW}`}>
                <div class="min-w-0">
                  <p class="text-label text-fg-muted">{t("settings.displayMode")}</p>
                  <p class="mt-0.5 text-meta text-fg-subtle">
                    {t("settings.displayModeHint")}
                  </p>
                </div>
                <div class="flex shrink-0 items-center gap-0.5 rounded-sharp border border-line p-0.5">
                  <SegmentButton
                    active={props.settings.displayMode === "grid"}
                    onClick={() => props.onSetDisplayMode("grid")}
                  >
                    {t("settings.grid")}
                  </SegmentButton>
                  <SegmentButton
                    active={props.settings.displayMode === "list"}
                    onClick={() => props.onSetDisplayMode("list")}
                  >
                    {t("settings.list")}
                  </SegmentButton>
                </div>
              </div>

              {/* Steps rather than a slider: each one is a size the launcher was
                  looked at, and the endpoints are as far as the layout still
                  holds together in the default window. */}
              <div class={`flex flex-col gap-2 ${ROW}`}>
                <div class="min-w-0">
                  <p class="text-label text-fg-muted">{t("settings.interfaceSize")}</p>
                  <p class="mt-0.5 text-meta text-fg-subtle">
                    {t("settings.interfaceSizeHint")}
                  </p>
                </div>
                <div class="flex shrink-0 items-center gap-0.5 self-start rounded-sharp border border-line p-0.5">
                  <For each={UI_SCALE_STEPS}>
                    {(step) => (
                      <SegmentButton
                        active={Math.abs(props.settings.uiScale - step) < 0.001}
                        onClick={() => props.onSetUiScale(step)}
                      >
                        {`${Math.round(step * 100)}%`}
                      </SegmentButton>
                    )}
                  </For>
                </div>
              </div>

            </section>

            <section class="flex flex-col">
              <div class="mb-1 flex items-center justify-between gap-3">
                <h3 class="text-label font-medium text-fg">{t("settings.configFolder")}</h3>
                <span
                  class={`shrink-0 rounded-sharp border px-1.5 py-0.5 text-micro ${
                    props.configDirectory.usingCustomPath
                      ? "border-signal-line bg-signal-soft text-signal"
                      : "border-line text-fg-faint"
                  }`}
                >
                  {props.configDirectory.usingCustomPath
                    ? t("settings.custom")
                    : t("settings.default")}
                </span>
              </div>

              <div class="flex flex-col gap-2 border-b border-line py-2.5">
                <p class="text-meta break-all text-fg-muted">
                  {props.configDirectory.currentPath}
                </p>
                <div class="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={props.onChooseConfigDirectory}
                    class={GHOST_BUTTON}
                  >
                    {t("settings.chooseFolder")}
                  </button>
                  <button
                    type="button"
                    onClick={props.onOpenConfigDirectory}
                    class={GHOST_BUTTON}
                  >
                    {t("settings.openFolder")}
                  </button>
                  <button
                    type="button"
                    disabled={!props.configDirectory.usingCustomPath}
                    onClick={props.onResetConfigDirectory}
                    class={GHOST_BUTTON}
                  >
                    {t("settings.useDefault")}
                  </button>
                </div>
              </div>

              <div class="flex flex-col gap-2 border-b border-line py-2.5 last:border-b-0">
                <p class="text-meta text-fg-subtle">
                  {t("settings.exportHint")}
                </p>
                <div class="flex flex-wrap gap-1.5">
                  <button type="button" onClick={props.onExportConfig} class={GHOST_BUTTON}>
                    {t("settings.exportConfig")}
                  </button>
                  <button type="button" onClick={props.onImportConfig} class={GHOST_BUTTON}>
                    {t("settings.importConfig")}
                  </button>
                </div>
                <Show when={props.configDirectory.usingCustomPath}>
                  <p class="text-meta break-all text-fg-faint">
                    {t("settings.defaultPath", { path: props.configDirectory.defaultPath })}
                  </p>
                </Show>
              </div>
            </section>

          </div>
        </aside>
      </div>
    </Show>
  );
}

interface ToggleRowProps {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}

function ToggleRow(props: ToggleRowProps) {
  return (
    <label class={`flex items-center justify-between gap-3 ${ROW}`}>
      <span class="text-label text-fg-muted">{props.label}</span>
      <input
        type="checkbox"
        checked={props.checked}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
        class="h-3.5 w-3.5 accent-signal"
      />
    </label>
  );
}

interface SegmentButtonProps {
  active: boolean;
  children: string;
  onClick: () => void;
}

function SegmentButton(props: SegmentButtonProps) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      class={`rounded-sharp px-2 py-1 text-meta transition-colors duration-100 ${
        props.active
          ? "bg-signal font-semibold text-canvas"
          : "text-fg-muted hover:bg-fill hover:text-fg"
      }`}
    >
      {props.children}
    </button>
  );
}
