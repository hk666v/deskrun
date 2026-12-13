import { For, Show, type JSX } from "solid-js";
import type { ConfigDirectoryInfo, Settings } from "../types";
import { t, type I18nKey } from "../lib/i18n";
import { isUsableSelectKey } from "../lib/shortcuts";
import { ShortcutInput } from "./ShortcutInput";
import { Switch } from "./Switch";

interface SettingsPanelProps {
  open: boolean;
  settings: Settings;
  configDirectory: ConfigDirectoryInfo;
  onClose: () => void;
  onSetHotkey: (value: string) => void;
  onSetFocusSearchKey: (value: string) => void;
  onSetToggleSidebarKey: (value: string) => void;
  onSetSelectNextKey: (value: string) => void;
  onSetSelectPreviousKey: (value: string) => void;
  onToggleStartup: (value: boolean) => void;
  onToggleCloseOnLaunch: (value: boolean) => void;
  onToggleFollowCursor: (value: boolean) => void;
  onSetDisplayMode: (value: "grid" | "list") => void;
  onSetAccent: (value: Settings["accent"]) => void;
  onSetDensity: (value: Settings["density"]) => void;
  onSetTheme: (value: Settings["theme"]) => void;
  onToggleFollowSystemTheme: (value: boolean) => void;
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
/// Each swatch paints its own palette rather than the live `--color-signal`, or
/// choosing one would recolour the other three and leave nothing to compare.
/// The colour each swatch paints comes from `--swatch-*`, so the picker shows
/// the palette the current theme would actually use.
const ACCENTS: Array<{ id: Settings["accent"] }> = [
  { id: "amber" },
  { id: "blue" },
  { id: "green" },
  { id: "rose" },
];

/// The three looks the launcher ships. They are token sets in `index.css`,
/// so a theme is a preference rather than a layout.
const THEMES: Array<{ id: Settings["theme"]; label: I18nKey }> = [
  { id: "instrument", label: "settings.themeInstrument" },
  { id: "swiss", label: "settings.themeSwiss" },
  { id: "fluent", label: "settings.themeFluent" },
  { id: "light", label: "settings.themeLight" },
];

const ACCENT_LABEL_KEYS: Record<Settings["accent"], I18nKey> = {
  amber: "settings.accentAmber",
  blue: "settings.accentBlue",
  green: "settings.accentGreen",
  rose: "settings.accentRose",
};
const GHOST_BUTTON =
  "rounded-sharp border border-line px-2 py-1 text-meta text-fg-muted transition-colors duration-100 hover:bg-fill hover:text-fg disabled:cursor-not-allowed disabled:opacity-45";

export function SettingsPanel(props: SettingsPanelProps) {
  return (
    <Show when={props.open}>
      <div
        class="fixed inset-0 z-scrim flex animate-fade-in justify-end rounded-window bg-scrim backdrop-blur-[6px]"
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
          class="overlay-glass flex h-full min-h-0 w-[340px] animate-slide-in flex-col overflow-hidden border-l border-line"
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
            <section class="flex flex-col gap-2">
              <h3 class="px-1 text-micro font-medium uppercase tracking-[0.1em] text-fg-subtle">
                {t("settings.general")}
              </h3>

              <div class="rounded-panel bg-fill/40 px-3 inner-highlight">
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

              {/* Extra keys for walking the selection: the arrows and Tab always
                  work, and these are additions on top of them. They take a bare
                  key as well, because an arrow or a page key cannot be typed
                  into the search field and so needs no modifier to be safe. */}
              <div class={`flex flex-col gap-1 ${ROW}`}>
                <span class="text-meta text-fg-subtle">{t("settings.selectNext")}</span>
                <ShortcutInput
                  label={t("settings.selectNext")}
                  value={props.settings.selectNextKey}
                  accept={isUsableSelectKey}
                  refusal={t("shortcut.needsSelectKey")}
                  restingPlaceholder={t("settings.selectNone")}
                  clearable
                  onCommit={props.onSetSelectNextKey}
                />
              </div>

              <div class={`flex flex-col gap-1 ${ROW}`}>
                <span class="text-meta text-fg-subtle">{t("settings.selectPrevious")}</span>
                <ShortcutInput
                  label={t("settings.selectPrevious")}
                  value={props.settings.selectPreviousKey}
                  accept={isUsableSelectKey}
                  refusal={t("shortcut.needsSelectKey")}
                  restingPlaceholder={t("settings.selectNone")}
                  clearable
                  onCommit={props.onSetSelectPreviousKey}
                />
              </div>

              <p class={`text-meta text-fg-subtle ${ROW}`}>{t("settings.selectHint")}</p>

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

              <div class={`flex items-center justify-between gap-3 ${ROW}`}>
                <span class="min-w-0">
                  <span class="block text-label text-fg-muted">{t("settings.followPointer")}</span>
                  <span class="mt-0.5 block text-meta text-fg-subtle">
                    {t("settings.followPointerHint")}
                  </span>
                </span>
                <Switch
                  checked={props.settings.followCursorMonitor}
                  onChange={props.onToggleFollowCursor}
                  label={t("settings.followPointer")}
                />
              </div>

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
                    <GridIcon />
                    {t("settings.grid")}
                  </SegmentButton>
                  <SegmentButton
                    active={props.settings.displayMode === "list"}
                    onClick={() => props.onSetDisplayMode("list")}
                  >
                    <ListIcon />
                    {t("settings.list")}
                  </SegmentButton>
                </div>
              </div>

              {/* Stacked like the interface size: four segments are wider than
                  the label column, and squeezing the hint into what is left
                  turned it into a column of single words. */}
              <div class={`flex flex-col gap-2 ${ROW}`}>
                <div class="min-w-0">
                  <p class="text-label text-fg-muted">{t("settings.theme")}</p>
                  <p class="mt-0.5 text-meta text-fg-subtle">{t("settings.themeHint")}</p>
                </div>
                <div class="flex shrink-0 items-center gap-0.5 self-start rounded-sharp border border-line p-0.5">
                  <For each={THEMES}>
                    {(theme) => (
                      <SegmentButton
                        active={props.settings.theme === theme.id}
                        onClick={() => props.onSetTheme(theme.id)}
                      >
                        {t(theme.label)}
                      </SegmentButton>
                    )}
                  </For>
                </div>
              </div>

              <div class={`flex items-center justify-between gap-3 ${ROW}`}>
                <span class="min-w-0">
                  <span class="block text-label text-fg-muted">
                    {t("settings.followSystem")}
                  </span>
                  <span class="mt-0.5 block text-meta text-fg-subtle">
                    {t("settings.followSystemHint")}
                  </span>
                </span>
                <Switch
                  checked={props.settings.followSystemTheme}
                  onChange={props.onToggleFollowSystemTheme}
                  label={t("settings.followSystem")}
                />
              </div>

              <div class={`flex items-center justify-between gap-3 ${ROW}`}>
                <div class="min-w-0">
                  <p class="text-label text-fg-muted">{t("settings.accent")}</p>
                  <p class="mt-0.5 text-meta text-fg-subtle">{t("settings.accentHint")}</p>
                </div>
                <div class="flex shrink-0 items-center gap-2">
                  <For each={ACCENTS}>
                    {(accent) => (
                      <button
                        type="button"
                        onClick={() => props.onSetAccent(accent.id)}
                        aria-label={t(ACCENT_LABEL_KEYS[accent.id])}
                        aria-pressed={props.settings.accent === accent.id}
                        title={t(ACCENT_LABEL_KEYS[accent.id])}
                        class={`h-6 w-6 rounded-full border-2 surface-transition hover:scale-110 ${
                          props.settings.accent === accent.id
                            ? "border-fg"
                            : "border-transparent"
                        }`}
                        style={{ "background-color": `var(--swatch-${accent.id})` }}
                      />
                    )}
                  </For>
                </div>
              </div>

              <div class={`flex items-center justify-between gap-3 ${ROW}`}>
                <div class="min-w-0">
                  <p class="text-label text-fg-muted">{t("settings.density")}</p>
                  <p class="mt-0.5 text-meta text-fg-subtle">{t("settings.densityHint")}</p>
                </div>
                <div class="flex shrink-0 items-center gap-0.5 rounded-sharp border border-line p-0.5">
                  <SegmentButton
                    active={props.settings.density === "comfortable"}
                    onClick={() => props.onSetDensity("comfortable")}
                  >
                    {t("settings.comfortable")}
                  </SegmentButton>
                  <SegmentButton
                    active={props.settings.density === "compact"}
                    onClick={() => props.onSetDensity("compact")}
                  >
                    {t("settings.compact")}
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
              </div>
            </section>

            <section class="flex flex-col gap-2">
              <div class="flex items-center justify-between gap-3 px-1">
                <h3 class="text-micro font-medium uppercase tracking-[0.1em] text-fg-subtle">
                  {t("settings.configFolder")}
                </h3>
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

              <div class="flex flex-col rounded-panel bg-fill/40 px-3 inner-highlight">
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

                <div class="flex flex-col gap-2 py-2.5 last:border-b-0">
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
              </div>
            </section>

          </div>
        </aside>
      </div>
    </Show>
  );
}

interface ToggleRowProps {  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}

function ToggleRow(props: ToggleRowProps) {
  return (
    <div class={`flex items-center justify-between gap-3 ${ROW}`}>
      <span class="text-label text-fg-muted">{props.label}</span>
      <Switch checked={props.checked} onChange={props.onChange} label={props.label} />
    </div>
  );
}

interface SegmentButtonProps {
  active: boolean;
  children: JSX.Element;
  onClick: () => void;
}

function SegmentButton(props: SegmentButtonProps) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      class={`inline-flex items-center gap-1.5 rounded-sharp px-2 py-1 text-meta surface-transition active:scale-[0.97] ${
        props.active
          ? "bg-signal-soft font-semibold text-signal"
          : "text-fg-muted hover:bg-fill hover:text-fg"
      }`}
    >
      {props.children}
    </button>
  );
}

function GridIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      class="h-3 w-3"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      aria-hidden="true"
    >
      <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="9" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="2.5" y="9" width="4.5" height="4.5" rx="1" />
      <rect x="9" y="9" width="4.5" height="4.5" rx="1" />
    </svg>
  );
}

function ListIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      class="h-3 w-3"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      aria-hidden="true"
    >
      <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
    </svg>
  );
}
