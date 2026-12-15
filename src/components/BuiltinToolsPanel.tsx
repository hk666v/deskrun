import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import type { BuiltinTool, PlatformInfo } from "../types";
import {
  arrowStep,
  filterTools,
  gridColumnCount,
  steppedHighlight,
  toolLabel,
} from "../lib/builtin-tools";
import { t } from "../lib/i18n";

interface BuiltinToolsPanelProps {
  tools: BuiltinTool[];
  platform: PlatformInfo;
  loading: boolean;
  error: string;
  /// A counter the app bumps when the keyboard has to come back here: the window
  /// was summoned again, or an overlay closed over the panel.
  focusTick: number;
  onLaunch: (tool: BuiltinTool) => void;
  /// Puts the caret back in the launcher's own search field, which is where the
  /// keyboard goes when this panel is done with it.
  onFocusSearch: () => void;
}

/// The platform tools the launcher can open on its own.
///
/// Its own list, its own filter and its own keys: the launcher's search field
/// has nothing to search while this view is open, so the panel takes the
/// keyboard rather than leaving the arrows and Enter to a results pane that is
/// not on screen.
export function BuiltinToolsPanel(props: BuiltinToolsPanelProps) {
  const [filter, setFilter] = createSignal("");
  const [highlight, setHighlight] = createSignal(0);
  let filterInput: HTMLInputElement | undefined;
  let list: HTMLDivElement | undefined;

  const visible = createMemo(() => filterTools(props.tools, filter()));

  // A filter that changes the list puts the highlight back on the first row: the
  // one it was on may not be there any more, and Enter would otherwise open
  // whatever happened to slide into that position.
  createEffect(() => {
    visible();
    setHighlight(0);
  });

  // A tick after the view opens or the app asks for it, not during it: the
  // sidebar's click handler and the summon listener both move the focus, and
  // this panel has to be the one that keeps it.
  createEffect(() => {
    props.focusTick;
    window.setTimeout(() => filterInput?.focus(), 0);
  });

  // The arrows can walk past the fold of a list taller than the panel.
  createEffect(() => {
    const index = highlight();
    visible();
    list
      ?.querySelector(`[data-tool-index="${index}"]`)
      ?.scrollIntoView({ block: "nearest" });
  });

  const move = (delta: number) =>
    setHighlight((current) => steppedHighlight(current, visible().length, delta));

  const launchHighlighted = () => {
    const tool = visible()[highlight()];
    if (tool) {
      props.onLaunch(tool);
    }
  };

  const emptyMessage = () => {
    if (props.loading) {
      return t("tools.loading");
    }
    return t("tools.noMatch", { query: filter().trim() });
  };

  return (
    <div class="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-panel bg-surface p-3 inner-highlight">
      <div class="flex shrink-0 items-baseline justify-between gap-3 px-1">
        <h2 class="text-title font-semibold text-fg">{t("tools.title")}</h2>
        <p class="min-w-0 truncate text-meta text-fg-subtle">
          {props.platform.os === "linux"
            ? t("tools.subtitleLinux")
            : t("tools.subtitle")}
        </p>
      </div>

      <input
        ref={filterInput}
        // The app's key handler stands down for an inline editor, so the arrows
        // and Enter below belong to this panel alone.
        data-inline-editor
        value={filter()}
        onInput={(event) => setFilter(event.currentTarget.value)}
        onKeyDown={(event) => {
          // The columns are whatever the panel is wide enough for right now, so
          // up and down jump a rendered row rather than a guessed one.
          const step = arrowStep(
            event.key,
            list ? gridColumnCount(getComputedStyle(list).gridTemplateColumns) : 1,
          );
          if (step !== null) {
            event.preventDefault();
            move(step);
          } else if (event.key === "Enter") {
            event.preventDefault();
            launchHighlighted();
          } else if (event.key === "Escape") {
            event.preventDefault();
            // Escape gives the filter back first and the keyboard second, so a
            // mis-typed word costs one key rather than a whole view change.
            if (filter().length > 0) {
              setFilter("");
            } else {
              props.onFocusSearch();
            }
          }
        }}
        placeholder={t("tools.filterPlaceholder")}
        aria-label={t("tools.filterPlaceholder")}
        class="field-input mt-3 shrink-0"
      />

      <Show when={props.error}>
        <p class="mt-2 shrink-0 px-1 text-label text-danger">{props.error}</p>
      </Show>

      <div
        ref={list}
        class="mt-3 grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(210px,1fr))] content-start gap-2 overflow-y-auto overscroll-contain px-0.5 pb-1"
      >
        <For each={visible()}>
          {(tool, index) => (
            <button
              type="button"
              data-tool-index={index()}
              onClick={() => {
                props.onLaunch(tool);
                // The keyboard stays with the panel: a launch that leaves the
                // window open should not leave the arrows behind with it.
                filterInput?.focus();
              }}
              onMouseEnter={() => setHighlight(index())}
              class={`flex min-w-0 flex-col gap-1 rounded-sharp border px-3 py-2 text-left surface-transition ${
                index() === highlight()
                  ? "border-signal-line bg-signal-soft"
                  : "border-line bg-raised hover:bg-raised-hover"
              }`}
            >
              <span class="flex min-w-0 items-center gap-2">
                <span class="min-w-0 flex-1 truncate text-label text-fg">
                  {toolLabel(tool)}
                </span>
                <Show when={tool.runAsAdmin}>
                  <span class="shrink-0 rounded-full bg-fill px-1.5 text-meta text-fg-subtle">
                    {t("tools.admin")}
                  </span>
                </Show>
              </span>
              <span class="truncate font-mono text-meta text-fg-faint">{tool.command}</span>
            </button>
          )}
        </For>

        <Show when={visible().length === 0}>
          <p class="col-span-full px-1 py-6 text-center text-label text-fg-subtle">
            {emptyMessage()}
          </p>
        </Show>
      </div>

      <p class="mt-2 shrink-0 px-1 text-meta text-fg-faint">{t("tools.hint")}</p>
    </div>
  );
}
