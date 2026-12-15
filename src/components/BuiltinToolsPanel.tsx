import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import type { BuiltinTool, DriveInfo, PlatformInfo } from "../types";
import {
  buildPanelRows,
  decidePanelKey,
  filterRows,
  gridColumnCount,
  steppedHighlight,
  type PanelRow,
} from "../lib/builtin-tools";
import type { CaretFacts } from "../lib/keyboard-navigation";
import { t } from "../lib/i18n";

interface BuiltinToolsPanelProps {
  tools: BuiltinTool[];
  /// The drives that are ready right now. The app reads them again every time
  /// this view is opened, so a drive plugged in since the last visit is here.
  drives: DriveInfo[];
  platform: PlatformInfo;
  loading: boolean;
  error: string;
  /// Whether the panel has the keyboard. Walking the views onto it does not
  /// hand it over: the arrows stay with the column until the user goes in.
  active: boolean;
  /// A counter the app bumps when the keyboard has to come back here: the window
  /// was summoned again, or an overlay closed over the panel.
  focusTick: number;
  onLaunch: (tool: BuiltinTool) => void;
  onOpenDrive: (drive: DriveInfo) => void;
  /// The user went into the panel: a click on it, or the key that enters the
  /// results pane.
  onEnter: () => void;
  /// The user left the panel. The column takes the keyboard back, and with it
  /// the caret in the launcher's own search field.
  onLeave: () => void;
}

/// The drives and the platform tools the launcher can open on its own.
///
/// Its own list, its own filter and its own keys — but only while it has the
/// keyboard. The launcher's search field has nothing to search while this view
/// is open, and a results pane is not on screen, so there is nothing for the
/// arrows to do here until the user goes in.
export function BuiltinToolsPanel(props: BuiltinToolsPanelProps) {
  const [filter, setFilter] = createSignal("");
  const [highlight, setHighlight] = createSignal(0);
  let filterInput: HTMLInputElement | undefined;
  let list: HTMLDivElement | undefined;

  // One list of rows, drives first. The groups are drawn from the kind of each
  // row, so the arrows walk straight across the boundary between them.
  const rows = createMemo(() => filterRows(buildPanelRows(props.drives, props.tools), filter()));
  const hasDrives = createMemo(() => rows().some((row) => row.kind === "drive"));

  // A filter that changes the list puts the highlight back on the first row: the
  // one it was on may not be there any more, and Enter would otherwise open
  // whatever happened to slide into that position.
  createEffect(() => {
    rows();
    setHighlight(0);
  });

  // The filter takes the caret when the panel is entered, and again whenever
  // the app says the keyboard has come back. Merely being walked onto is not
  // entering: the arrows are still walking the views then.
  let wasActive = false;
  let lastTick = props.focusTick;

  createEffect(() => {
    const isActive = props.active;
    const tick = props.focusTick;
    const entered = isActive && !wasActive;
    const asked = tick !== lastTick;
    wasActive = isActive;
    lastTick = tick;

    if (entered || (isActive && asked)) {
      // A tick later, not now: whatever else has just moved the focus — the
      // sidebar's click handler, the summon listener — has to be done first.
      window.setTimeout(() => filterInput?.focus(), 0);
    }
  });

  // The arrows can walk past the fold of a list taller than the panel.
  createEffect(() => {
    const index = highlight();
    rows();
    list
      ?.querySelector(`[data-panel-index="${index}"]`)
      ?.scrollIntoView({ block: "nearest" });
  });

  const move = (delta: number) =>
    setHighlight((current) => steppedHighlight(current, rows().length, delta));

  const caret = (): CaretFacts | null =>
    filterInput
      ? {
          start: filterInput.selectionStart ?? 0,
          end: filterInput.selectionEnd ?? 0,
          length: filterInput.value.length,
        }
      : null;

  const columns = () =>
    list ? gridColumnCount(getComputedStyle(list).gridTemplateColumns) : 1;

  const open = (row: PanelRow) => {
    if (row.kind === "drive") {
      props.onOpenDrive(row.drive);
    } else {
      props.onLaunch(row.tool);
    }
  };

  const openHighlighted = () => {
    const row = rows()[highlight()];
    if (row) {
      open(row);
    }
  };

  /// Whether this row is the first of its group, which is where a heading goes.
  const startsGroup = (index: number, kind: PanelRow["kind"]) =>
    index === 0 || rows()[index - 1].kind !== kind;

  const emptyMessage = () => {
    if (props.loading) {
      return t("tools.loading");
    }
    return t("tools.noMatch", { query: filter().trim() });
  };

  return (
    <div
      // A click anywhere in the panel is a decision to work here, so it takes
      // the keyboard even when the column had it.
      onMouseDown={() => {
        if (!props.active) {
          props.onEnter();
        }
      }}
      class="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-panel bg-surface p-3 inner-highlight"
    >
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
          // The decision is made without the DOM in `decidePanelKey`; this only
          // turns it into state. The columns are whatever the panel is wide
          // enough for right now, so up and down jump a rendered row.
          const action = decidePanelKey({
            key: event.key,
            shiftKey: event.shiftKey,
            ctrlKey: event.ctrlKey,
            altKey: event.altKey,
            metaKey: event.metaKey,
            caret: caret(),
            columns: columns(),
            highlight: highlight(),
            count: rows().length,
            hasFilter: filter().length > 0,
          });

          if (action.type === "ignore") {
            return;
          }

          event.preventDefault();
          if (action.type === "move") {
            move(action.delta);
          } else if (action.type === "open") {
            openHighlighted();
          } else if (action.type === "clear-filter") {
            setFilter("");
          } else {
            props.onLeave();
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
        <For each={rows()}>
          {(row, index) => (
            <>
              {/* A heading where a group starts. It is not a row: the arrows
                  walk past it, and the tools only get one when there are
                  drives above them to be told apart from. */}
              <Show when={startsGroup(index(), row.kind) && (row.kind === "drive" || hasDrives())}>
                <p class="col-span-full px-1 pt-1 text-meta font-semibold tracking-[0.12em] text-fg-muted uppercase">
                  {row.kind === "drive" ? t("drives.title") : t("tools.group")}
                </p>
              </Show>

              <button
                type="button"
                data-panel-index={index()}
                onClick={() => {
                  open(row);
                  // The keyboard stays with the panel: a launch that leaves the
                  // window open should not leave the arrows behind with it.
                  filterInput?.focus();
                }}
                onMouseEnter={() => setHighlight(index())}
                class={`flex min-w-0 flex-col gap-1 rounded-sharp border px-3 py-2 text-left surface-transition ${
                  // No highlight while the column has the keyboard: nothing here
                  // is selected then, and a lit row would say otherwise.
                  props.active && index() === highlight()
                    ? "border-signal-line bg-signal-soft"
                    : "border-line bg-raised hover:bg-raised-hover"
                }`}
              >
                <span class="flex min-w-0 items-center gap-2">
                  <span class="min-w-0 flex-1 truncate text-label text-fg">{row.title}</span>
                  <Show when={row.badge}>
                    <span class="shrink-0 rounded-full bg-fill px-1.5 text-meta text-fg-subtle">
                      {row.badge}
                    </span>
                  </Show>
                </span>
                <Show when={row.detail}>
                  <span
                    class={`truncate text-meta text-fg-faint ${
                      row.kind === "tool" ? "font-mono" : ""
                    }`}
                  >
                    {row.detail}
                  </span>
                </Show>
              </button>
            </>
          )}
        </For>

        <Show when={rows().length === 0}>
          <p class="col-span-full px-1 py-6 text-center text-label text-fg-subtle">
            {emptyMessage()}
          </p>
        </Show>
      </div>

      <p class="mt-2 shrink-0 px-1 text-meta text-fg-faint">
        {props.active ? t("tools.hint") : t("tools.enterHint")}
      </p>
    </div>
  );
}
