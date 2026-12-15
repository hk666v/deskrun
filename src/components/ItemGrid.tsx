import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import type { LaunchItem, PlatformInfo } from "../types";
import type { QueryAction } from "../lib/query-actions";
import { groupItems, type ItemSectionId } from "../lib/item-order";
import { t } from "../lib/i18n";
import { ItemCard } from "./ItemCard";

interface ItemGridProps {
  items: LaunchItem[];
  platform: PlatformInfo;
  viewMode: "grid" | "list";
  activeItemId: string | null;
  /// The items picked out for a bulk action.
  selectedIds: string[];
  onToggleSelect: (itemId: string) => void;
  sortable: boolean;
  sectioned: boolean;
  query: string;
  viewId: string | null;
  /// The branch path of each group, by id, for the chip on a row. An item has to
  /// say which group it is in.
  groupLabels: Map<string, string>;
  /// Whether the arrow keys are working here rather than in the column.
  live: boolean;
  /// Offered instead of a dead end when nothing matches the query.
  queryActions: QueryAction[];
  onLaunch: (item: LaunchItem) => void;
  onSelect: (item: LaunchItem) => void;
  onPreviewHover: (item: LaunchItem, x: number, y: number) => void;
  onPreviewLeave: () => void;
  onContextMenu: (item: LaunchItem, x: number, y: number) => void;
  onReorder: (fromId: string, toId: string) => void;
  onColumnsChange: (columns: number) => void;
  onRunQueryAction: (action: QueryAction) => void;
  /// The empty state's two ways out: add something, or change where things go.
  onAddApp: () => void;
  onOpenSettings: () => void;
}

const QUERY_ACTION_TAG: Record<QueryAction["kind"], string> = {
  url: "URL",
  calc: "CALC",
  web: "WEB",
};

export function ItemGrid(props: ItemGridProps) {
  const [draggedId, setDraggedId] = createSignal<string | null>(null);
  const [overId, setOverId] = createSignal<string | null>(null);
  // A signal rather than a plain variable: the grid element is inside a `Show`,
  // so it appears and disappears with the item list, and an effect that read a
  // plain `let` would never learn that the element it measures had arrived.
  const [gridRef, setGridRef] = createSignal<HTMLDivElement>();

  // The grouping lives in one place because the keyboard walk has to agree with
  // it: see `displayOrder`.
  const sections = createMemo(() => groupItems(props.items));

  // The keyboard's vertical step has to match whatever the CSS grid actually
  // resolved to, which depends on window width and on whether a scrollbar is
  // present. Measuring the used track list is the only reliable source.
  createEffect(() => {
    const element = gridRef();
    if (!element || props.viewMode !== "grid") {
      return;
    }

    const report = () => {
      // An element that has left the document measures as nothing at all, and
      // reporting that would walk the selection one row at a time until the
      // grid came back.
      if (!element.isConnected) {
        return;
      }

      const tracks = getComputedStyle(element).gridTemplateColumns
        .split(" ")
        .filter((track) => track.length > 0).length;
      props.onColumnsChange(Math.max(1, tracks));
    };

    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    onCleanup(() => observer.disconnect());
  });

  const renderItem = (item: LaunchItem, index: number, subdued = false) => (
    <ItemCard
      item={item}
      platform={props.platform}
      index={index}
      layout={props.viewMode}
      active={item.id === props.activeItemId}
      selected={props.selectedIds.includes(item.id)}
      live={props.live}
      draggable={props.sortable}
      subdued={subdued}
      query={props.query}
      // In a group's own view every row would carry the same chip, so it is only
      // shown where it tells the user something they cannot already see.
      groupLabel={
        props.viewId === item.groupId
          ? undefined
          : props.groupLabels.get(item.groupId ?? "")
      }
      dragState={
        draggedId() === item.id ? "dragging" : overId() === item.id ? "over" : undefined
      }
      onSelect={() => props.onSelect(item)}
      onPreviewHover={(x, y) => props.onPreviewHover(item, x, y)}
      onPreviewLeave={props.onPreviewLeave}
      // Ctrl is the way into a bulk selection, as it is everywhere else;
      // a plain click still launches, which is what a launcher is for.
      onClick={(event) => {
        if (event.ctrlKey || event.metaKey) {
          event.preventDefault();
          props.onToggleSelect(item.id);
          return;
        }
        props.onLaunch(item);
      }}
      onContextMenu={(x, y) => props.onContextMenu(item, x, y)}
      onDragStart={(event) => {
        setDraggedId(item.id);
        event.dataTransfer?.setData("text/plain", item.id);
      }}
      onDragOver={(event) => {
        if (!props.sortable || draggedId() === null) {
          return;
        }
        event.preventDefault();
        setOverId(item.id);
      }}
      onDrop={(event) => {
        event.preventDefault();
        const from = draggedId();
        if (props.sortable && from && from !== item.id) {
          props.onReorder(from, item.id);
        }
        setDraggedId(null);
        setOverId(null);
      }}
    />
  );

  const emptyState = () => {
    if (props.query.trim().length > 0) {
      return {
        title: t("grid.noMatches"),
        detail: t("grid.noMatchesDetail", { query: props.query.trim() }),
      };
    }

    if (props.viewId === "__favorites__") {
      return {
        title: t("grid.nothingPinned"),
        detail: t("grid.nothingPinnedDetail"),
      };
    }

    if (props.viewId === "__recent__") {
      return {
        title: t("grid.nothingLaunched"),
        detail: t("grid.nothingLaunchedDetail"),
      };
    }

    return {
      title: t("grid.noItems"),
      detail: t("grid.noItemsDetail"),
    };
  };

  const sectionTitle = (id: ItemSectionId) =>
    id === "pinned"
      ? t("grid.sectionPinned")
      : id === "recent"
        ? t("grid.sectionRecent")
        : t("grid.sectionUnused");

  return (
    <div
      class="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-panel bg-surface p-3 inner-highlight"
      data-item-grid
    >
      <Show
        when={props.items.length > 0}
        fallback={
          <Show
            when={props.queryActions.length > 0}
            fallback={
              <div class="relative flex h-full min-h-[200px] flex-col items-center justify-center gap-2 rounded-panel text-center">
                <div class="pointer-events-none absolute inset-0 empty-halo" />
                <div class="relative flex h-11 w-11 items-center justify-center rounded-full border border-line bg-fill text-fg-subtle">
                  <Show
                    when={props.query.trim().length > 0}
                    fallback={
                      <svg
                        viewBox="0 0 24 24"
                        class="h-5 w-5"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.5"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true"
                      >
                        <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
                        <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
                        <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
                        <path d="M17 13.5v7M13.5 17h7" />
                      </svg>
                    }
                  >
                    <svg
                      viewBox="0 0 24 24"
                      class="h-5 w-5"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.5"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <circle cx="11" cy="11" r="6.5" />
                      <path d="m16 16 4.5 4.5" />
                    </svg>
                  </Show>
                </div>
                <p class="relative mt-1 text-title font-medium text-fg-muted">
                  {emptyState().title}
                </p>
                <p class="relative max-w-[360px] text-label text-fg-subtle">
                  {emptyState().detail}
                </p>
                <Show when={props.query.trim().length === 0}>
                  <div class="relative mt-2 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={props.onAddApp}
                      class="inline-flex items-center gap-1.5 rounded-sharp border border-signal-line bg-signal-soft px-3 py-1.5 text-label text-signal surface-transition hover:bg-fill active:scale-[0.98]"
                    >
                      <svg
                        viewBox="0 0 16 16"
                        class="h-3 w-3"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.8"
                        stroke-linecap="round"
                        aria-hidden="true"
                      >
                        <path d="M8 3v10M3 8h10" />
                      </svg>
                      {t("grid.emptyAddApp")}
                    </button>
                    <button
                      type="button"
                      onClick={props.onOpenSettings}
                      class="inline-flex items-center gap-1.5 rounded-sharp border border-line px-3 py-1.5 text-label text-fg-muted surface-transition hover:bg-fill hover:text-fg active:scale-[0.98]"
                    >
                      <svg
                        viewBox="0 0 16 16"
                        class="h-3 w-3"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.5"
                        stroke-linecap="round"
                        aria-hidden="true"
                      >
                        <path d="M2.5 5h11M2.5 11h11" />
                        <circle cx="6" cy="5" r="1.4" />
                        <circle cx="10" cy="11" r="1.4" />
                      </svg>
                      {t("grid.emptySettings")}
                    </button>
                  </div>
                </Show>
              </div>
            }
          >
            <div class="relative flex h-full min-h-[200px] flex-col items-center justify-center gap-3">
              <div class="pointer-events-none absolute inset-0 empty-halo" />
              <p class="relative text-label text-fg-subtle">
                {t("grid.noLibraryMatch", { query: props.query.trim() })}
              </p>
              <div class="relative flex w-full max-w-md flex-col gap-1.5">
                <For each={props.queryActions}>
                  {(action, index) => (
                    <button
                      type="button"
                      onClick={() => props.onRunQueryAction(action)}
                      class={`grid grid-cols-[26px_minmax(0,1fr)_auto] items-center gap-3 rounded-sharp border px-3 py-2 text-left surface-transition ${
                        index() === 0
                          ? "border-signal-line bg-fill shadow-[0_8px_24px_-16px_var(--color-signal-glow)]"
                          : "border-line hover:bg-fill"
                      }`}
                    >
                      <span class="flex h-6 w-6 items-center justify-center rounded-sharp border border-line bg-inset font-mono text-micro text-fg-subtle inner-highlight">
                        {QUERY_ACTION_TAG[action.kind]}
                      </span>
                      <span class="min-w-0">
                        <span class="block truncate text-label font-medium text-fg">
                          {action.label}
                        </span>
                        <span class="block truncate text-meta text-fg-subtle">
                          {action.detail}
                        </span>
                      </span>
                      <Show when={index() === 0}>
                        <span class="shrink-0 font-mono text-micro text-fg-faint">
                          {t("grid.enterTag")}
                        </span>
                      </Show>
                    </button>
                  )}
                </For>
              </div>
            </div>
          </Show>
        }
      >
        <Show
          when={props.viewMode === "list" && props.sectioned}
          fallback={
            <div
              ref={setGridRef}
              data-item-list
              class={
                props.viewMode === "list"
                  ? "flex min-h-0 flex-1 flex-col items-stretch overflow-y-auto overscroll-contain pr-2 [scrollbar-gutter:stable]"
                  : "grid min-h-0 flex-1 content-start items-stretch gap-3 overflow-y-auto overscroll-contain pr-2 [scrollbar-gutter:stable]"
              }
              style={
                props.viewMode === "grid"
                  ? {
                      "grid-template-columns": "repeat(auto-fill, minmax(200px, 1fr))",
                    }
                  : undefined
              }
            >
              <For each={props.items}>
                {(item, index) => renderItem(item, index())}
              </For>
            </div>
          }
        >
          <div class="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain pr-2 [scrollbar-gutter:stable]" data-item-list>
            <For each={sections()}>
              {(section) => (
                <section class="flex flex-col gap-2">
                  {/* The dot carries the same accent a selected row does, so the
                      heading and what it heads read as one system. Only Pinned
                      gets the lit one — that section is the one the user built
                      by hand, and a light on every heading would be decoration.
                      The rule fades out rather than stopping, which keeps the
                      heading from looking like a table header. */}
                  <div class="flex items-center gap-2 px-1">
                    <div
                      class={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        section.id === "pinned"
                          ? "bg-gradient-to-br from-signal to-signal-hot shadow-[0_0_10px_var(--color-signal-glow)]"
                          : "bg-line-strong"
                      }`}
                    />
                    <div class="text-meta font-semibold uppercase tracking-[0.12em] text-fg-muted">
                      {sectionTitle(section.id)}
                    </div>
                    <span class="font-mono text-micro tabular-nums text-fg-faint">
                      {section.items.length}
                    </span>
                    <div class="h-px flex-1 bg-gradient-to-r from-line-strong to-transparent" />
                  </div>
                  <div class="flex flex-col">
                    <For each={section.items}>
                      {(item, index) => renderItem(item, index(), section.id === "unused")}
                    </For>
                  </div>
                </section>
              )}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  );
}
