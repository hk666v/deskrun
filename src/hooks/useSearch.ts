import { createMemo } from "solid-js";
import type { Accessor } from "solid-js";
import { groupPathLabels, subtreeIds, subtreeSums } from "../lib/group-tree";
import { hasBeenLaunched, sortItemsForView } from "../lib/item-order";
import { buildQueryActions } from "../lib/query-actions";
import {
  buildSearchIndexEntry,
  calculateNormalizedSearchScore,
  normalizeSearchValue,
  rankSearchResults,
  type SearchIndexEntry,
} from "../lib/search";
import {
  DISCOVERY_VIEW_ID,
  FAVORITES_VIEW_ID,
  FREQUENT_VIEW_ID,
  RECENT_VIEW_ID,
  isComputedView,
  isPanelView,
} from "../lib/views";
import type {
  DiscoveryCandidate,
  Group,
  LaunchItem,
  Settings,
} from "../types";

interface SearchOptions {
  items: Accessor<LaunchItem[]>;
  groups: Accessor<Group[]>;
  query: Accessor<string>;
  currentGroupId: Accessor<string | null>;
  settings: Accessor<Settings>;
  discoveryCandidates: Accessor<DiscoveryCandidate[]>;
}

/// Everything the results pane asks of the library: the search index, the
/// filtered and ranked list, the counts in the sidebar, and the read-only
/// questions the grid asks about how it will be drawn.
export function useSearch(options: SearchOptions) {
  /// Pinyin conversion is the expensive part of indexing, and most item changes
  /// — a launch, a pin — replace one object while the rest are untouched. The
  /// cache keeps each entry alongside the fields it was built from, so a new
  /// list only pays for what actually changed.
  ///
  /// The fields are compared one by one rather than through a key string:
  /// building that string for every item on every change to the library was an
  /// allocation per item, and almost none of them had changed. The usage
  /// fields are part of it because the preference bonus is worked out when
  /// the entry is built, so a pin or a launch has to rebuild it.
  interface CachedEntry {
    name: string;
    alias: string;
    note: string;
    isFavorite: boolean;
    launchCount: number;
    lastLaunchedAt: string | null;
    tags: string[];
    entry: SearchIndexEntry;
  }

  const searchIndexCache = new Map<string, CachedEntry>();

  const searchIndex = createMemo(() => {
    const current = options.items();
    const present = new Set(current.map((item) => item.id));
    for (const id of searchIndexCache.keys()) {
      if (!present.has(id)) {
        searchIndexCache.delete(id);
      }
    }

    return current.map((item) => {
      const alias = item.alias ?? "";
      const note = item.note ?? "";
      const tags = item.tags ?? [];
      const cached = searchIndexCache.get(item.id);
      if (
        cached &&
        cached.name === item.name &&
        cached.alias === alias &&
        cached.note === note &&
        cached.isFavorite === item.isFavorite &&
        cached.launchCount === item.launchCount &&
        cached.lastLaunchedAt === item.lastLaunchedAt &&
        cached.tags.length === tags.length &&
        cached.tags.every((tag, index) => tag === tags[index])
      ) {
        return { item, search: cached.entry };
      }

      const entry = buildSearchIndexEntry(item);
      searchIndexCache.set(item.id, {
        name: item.name,
        alias,
        note,
        isFavorite: item.isFavorite,
        launchCount: item.launchCount,
        lastLaunchedAt: item.lastLaunchedAt,
        tags: [...tags],
        entry,
      });
      return { item, search: entry };
    });
  });

  /// The groups the current view shows. Selecting a group shows what is filed
  /// in it *and* in the groups inside it, the way a folder shows what is in its
  /// subfolders — which is the point of putting one group inside another.
  const visibleGroupIds = createMemo(() => {
    const view = options.currentGroupId();
    if (!view || isComputedView(view)) {
      return null;
    }
    return new Set(subtreeIds(options.groups(), view));
  });

  /// What was typed, without the spaces around it. Tags are matched the way
  /// every other word is: there is no prefix that changes what the box means.
  const searchTerm = createMemo(() => options.query().trim());

  const visibleItems = createMemo(() => {
    const term = searchTerm();
    const view = options.currentGroupId();

    // A query is not confined to the view it was typed in. Typing is how the
    // user says what they want, and what they want is usually something pinned
    // or something they have run — the two bands `rankSearchResults` leads with.
    // Browsing is the opposite question: with an empty box, "which view is this
    // item in" is exactly what the user is asking, so the filter only applies
    // then. Discovery keeps its own panel either way.
    const browsing = term.length === 0;
    // Normalized once for the whole list instead of once per item per field.
    const normalizedTerm = browsing ? "" : normalizeSearchValue(term);

    const entries = searchIndex()
      .filter(({ item }) => {
        if (!browsing) {
          return !isPanelView(view);
        }
        if (view === FAVORITES_VIEW_ID) {
          return item.isFavorite;
        }
        if (view === RECENT_VIEW_ID) {
          return item.lastLaunchedAt !== null;
        }
        if (view === FREQUENT_VIEW_ID) {
          return hasBeenLaunched(item);
        }
        if (isPanelView(view)) {
          return false;
        }
        const scoped = visibleGroupIds();
        return scoped ? item.groupId !== null && scoped.has(item.groupId) : true;
      })
      .map(({ item, search }) => ({
        item,
        score: browsing
          ? 0
          : calculateNormalizedSearchScore(search, item, normalizedTerm),
      }))
      // One scoring pass decides both the score and whether the row shows: a
      // match is exactly a score above zero.
      .filter(({ score }) => browsing || score > 0);

    if (browsing) {
      return sortItemsForView(
        entries.map(({ item }) => item),
        view,
      );
    }

    return rankSearchResults(entries).map(({ item }) => item);
  });

  /// Offered only when nothing matched, so a real item always wins over a guess
  /// at what the query might mean.
  const queryActions = createMemo(() =>
    visibleItems().length === 0 && !isPanelView(options.currentGroupId())
      ? buildQueryActions(searchTerm())
      : [],
  );

  /// What each view holds, for the counts beside them in the sidebar. The same
  /// conditions the view filters on, counted over everything rather than over
  /// whatever the current query happens to match.
  const viewCounts = createMemo(() => {
    const all = options.items();
    const counts = new Map<string | null, number>();
    counts.set(null, all.length);
    counts.set(FAVORITES_VIEW_ID, all.filter((item) => item.isFavorite).length);
    counts.set(
      RECENT_VIEW_ID,
      all.filter((item) => item.lastLaunchedAt !== null).length,
    );
    counts.set(
      FREQUENT_VIEW_ID,
      all.filter(hasBeenLaunched).length,
    );
    counts.set(
      DISCOVERY_VIEW_ID,
      options
        .discoveryCandidates()
        .filter((candidate) => !candidate.alreadyExists).length,
    );
    const currentGroups = options.groups();
    const directCounts = new Map<string, number>();
    for (const item of all) {
      if (item.groupId !== null) {
        directCounts.set(item.groupId, (directCounts.get(item.groupId) ?? 0) + 1);
      }
    }
    // A group counts what selecting it shows: its own items and everything
    // filed in the groups inside it.
    const sums = subtreeSums(currentGroups, directCounts);
    for (const group of currentGroups) {
      counts.set(group.id, sums.get(group.id) ?? 0);
    }
    return counts;
  });

  /// The branch path of each group, for the chip an item row carries: an item
  /// has to say which group it is in, and in a nested column the group's own
  /// name does not say where it is.
  const groupLabels = createMemo(() => groupPathLabels(options.groups()));

  const shouldSectionListItems = createMemo(
    () =>
      options.settings().displayMode === "list" &&
      searchTerm().length === 0 &&
      !isComputedView(options.currentGroupId()),
  );

  return {
    visibleItems,
    queryActions,
    viewCounts,
    groupLabels,
    shouldSectionListItems,
  };
}
