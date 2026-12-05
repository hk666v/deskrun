import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import type { LaunchItem } from "../types";
import type { QueryAction } from "../lib/query-actions";
import { groupItems, type ItemSectionId } from "../lib/item-order";
import { t } from "../lib/i18n";
import { ItemCard } from "./ItemCard";

interface ItemGridProps {
  items: LaunchItem[];
  viewMode: "grid" | "list";
  activeItemId: string | null;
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
}

const QUERY_ACTION_TAG: Record<QueryAction["kind"], string> = {
  url: "URL",
  number: "NUM",
  web: "WEB",
};

export function ItemGrid(props: ItemGridProps) {
  const [draggedId, setDraggedId] = createSignal<string | null>(null);
  const [overId, setOverId] = createSignal<string | null>(null);
  let gridRef: HTMLDivElement | undefined;

  // The grouping lives in one place because the keyboard walk has to agree with
  // it: see `displayOrder`.
  const sections = createMemo(() => groupItems(props.items));

  // The keyboard's vertical step has to match whatever the CSS grid actually
  // resolved to, which depends on window width and on whether a scrollbar is
  // present. Measuring the used track list is the only reliable source.
  createEffect(() => {
    const element = gridRef;
    if (!element || props.viewMode !== "grid") {
      return;
    }

    const report = () => {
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
      index={index}
      layout={props.viewMode}
      active={item.id === props.activeItemId}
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
      onClick={() => props.onLaunch(item)}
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
    <div class="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-panel border border-line bg-surface p-3">
      <Show
        when={props.items.length > 0}
        fallback={
          <Show
            when={props.queryActions.length > 0}
            fallback={
              <div class="flex h-full min-h-[200px] flex-col items-center justify-center gap-2 rounded-panel border border-dashed border-line text-center">
                <p class="text-title font-medium text-fg-muted">{emptyState().title}</p>
                <p class="max-w-sm text-label text-fg-subtle">{emptyState().detail}</p>
              </div>
            }
          >
            <div class="flex h-full min-h-[200px] flex-col items-center justify-center gap-3">
              <p class="text-label text-fg-subtle">
                {t("grid.noLibraryMatch", { query: props.query.trim() })}
              </p>
              <div class="flex w-full max-w-md flex-col gap-1.5">
                <For each={props.queryActions}>
                  {(action, index) => (
                    <button
                      type="button"
                      onClick={() => props.onRunQueryAction(action)}
                      class={`grid grid-cols-[26px_minmax(0,1fr)_auto] items-center gap-3 rounded-sharp border px-3 py-2 text-left transition-colors duration-100 ${
                        index() === 0
                          ? "border-signal-line bg-fill-strong"
                          : "border-line hover:bg-fill"
                      }`}
                    >
                      <span class="flex h-6 w-6 items-center justify-center rounded-sharp border border-line bg-inset font-mono text-micro text-fg-subtle">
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
              ref={gridRef}
              class={
                props.viewMode === "list"
                  ? "flex min-h-0 flex-1 flex-col items-stretch overflow-y-auto overscroll-contain pr-2 [scrollbar-gutter:stable]"
                  : "grid min-h-0 flex-1 content-start items-stretch gap-2 overflow-y-auto overscroll-contain pr-2 [scrollbar-gutter:stable]"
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
          <div class="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain pr-2 [scrollbar-gutter:stable]">
            <For each={sections()}>
              {(section) => (
                <section class="flex flex-col gap-2">
                  {/* The dot carries the same accent a selected row does, so the
                      heading and what it heads read as one system. Only Pinned
                      gets the lit one — that section is the one the user built
                      by hand, and a light on every heading would be decoration.
                      The rule fades out rather than stopping, which keeps the
                      heading from looking like a table header. */}
                  <div class="flex items-center gap-2.5 px-1">
                    <div
                      class={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        section.id === "pinned"
                          ? "bg-gradient-to-br from-signal to-signal-hot shadow-[0_0_10px_var(--color-signal-glow)]"
                          : "bg-line-strong"
                      }`}
                    />
                    <div class="text-meta font-medium text-fg-muted">{sectionTitle(section.id)}</div>
                    <div class="h-px flex-1 bg-gradient-to-r from-line to-transparent" />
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
