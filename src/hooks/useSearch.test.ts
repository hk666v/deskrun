import { createRoot, createSignal } from "solid-js";
import { describe, expect, it } from "vitest";
import { useSearch } from "./useSearch";
import {
  DISCOVERY_VIEW_ID,
  FAVORITES_VIEW_ID,
  FREQUENT_VIEW_ID,
  RECENT_VIEW_ID,
} from "../lib/views";
import type { DiscoveryCandidate, Group, LaunchItem, Settings } from "../types";

function item(name: string, overrides: Partial<LaunchItem> = {}): LaunchItem {
  return {
    id: name,
    name,
    kind: "exe",
    target: `C:\\tools\\${name}.exe`,
    command: null,
    note: null,
    fixedArgs: null,
    runtimeArgs: null,
    workingDir: null,
    keepOpen: false,
    runAsAdmin: false,
    isFavorite: false,
    launchCount: 0,
    lastLaunchedAt: null,
    groupId: null,
    iconSource: "auto",
    iconPath: null,
    sortOrder: 0,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function group(id: string, parentId: string | null, sortOrder = 0): Group {
  return { id, name: id, sortOrder, parentId };
}

const settings: Settings = {
  hotkey: "Alt+Space",
  launchOnStartup: false,
  closeOnLaunch: true,
  themeMode: "system",
  displayMode: "grid",
  accent: "amber",
  density: "comfortable",
  theme: "instrument",
  followSystemTheme: false,
  windowWidth: 760,
  windowHeight: 560,
  followCursorMonitor: true,
  uiScale: 1,
  sidebarCollapsed: false,
  focusSearchKey: "Ctrl+S",
  toggleSidebarKey: "Ctrl+O",
  selectNextKey: "",
  selectPreviousKey: "",
};

interface HarnessOptions {
  items: LaunchItem[];
  groups?: Group[];
  settings?: Settings;
  candidates?: DiscoveryCandidate[];
}

/// The hook only reads accessors, so a root with plain signals is all it needs
/// — no DOM, no rendering. Every test drives it the way the app does: change a
/// signal, read the memos.
function harness(options: HarnessOptions) {
  return createRoot(() => {
    const [items, setItems] = createSignal(options.items);
    const [groups] = createSignal<Group[]>(options.groups ?? []);
    const [query, setQuery] = createSignal("");
    const [view, setView] = createSignal<string | null>(null);
    const [currentSettings] = createSignal<Settings>(options.settings ?? settings);
    const [candidates] = createSignal<DiscoveryCandidate[]>(
      options.candidates ?? [],
    );

    const search = useSearch({
      items,
      groups,
      query,
      currentGroupId: view,
      settings: currentSettings,
      discoveryCandidates: candidates,
    });

    return { search, setItems, setQuery, setView };
  });
}

const ids = (items: LaunchItem[]) => items.map((entry) => entry.id);

// a ── a1
// b
const groups = [group("a", null, 0), group("a1", "a", 0), group("b", null, 1)];
const library = [
  item("Alpha", { id: "alpha", groupId: "a", sortOrder: 0 }),
  item("Bravo", { id: "bravo", groupId: "a1", sortOrder: 0 }),
  item("Charlie", { id: "charlie", groupId: "b", sortOrder: 0 }),
];

describe("visibleItems", () => {
  it("shows a group and everything filed inside it while browsing", () => {
    const { search, setView } = harness({ items: library, groups });

    expect(ids(search.visibleItems())).toEqual(["alpha", "bravo", "charlie"]);

    setView("a");
    expect(ids(search.visibleItems())).toEqual(["alpha", "bravo"]);

    setView("a1");
    expect(ids(search.visibleItems())).toEqual(["bravo"]);
  });

  it("lets a query reach across every view, not just the one it was typed in", () => {
    const { search, setQuery, setView } = harness({ items: library, groups });

    setView("a");
    setQuery("charlie");
    expect(ids(search.visibleItems())).toEqual(["charlie"]);
  });

  it("shows nothing in the discovery view, which has its own panel", () => {
    const { search, setView } = harness({ items: library, groups });

    setView(DISCOVERY_VIEW_ID);
    expect(search.visibleItems()).toEqual([]);
  });

  it("leads with what is pinned, and notices when a pin is taken away", () => {
    const { search, setItems, setQuery } = harness({
      items: [
        item("Editor", { id: "plain" }),
        item("Editor", { id: "pinned", isFavorite: true }),
      ],
    });

    setQuery("editor");
    expect(ids(search.visibleItems())).toEqual(["pinned", "plain"]);

    // The index entry carries the preference bonus, so the cache has to notice
    // a usage change and rebuild it rather than keep the old order.
    setItems([item("Editor", { id: "plain" }), item("Editor", { id: "pinned" })]);
    expect(ids(search.visibleItems())).toEqual(["plain", "pinned"]);
  });

  it("matches an alias and a note, not only the name", () => {
    const { search, setQuery } = harness({
      items: [
        item("Alpha", { id: "alpha", alias: "browser web" }),
        item("Bravo", { id: "bravo", note: "the editor I use" }),
      ],
    });

    setQuery("browser");
    expect(ids(search.visibleItems())).toEqual(["alpha"]);

    setQuery("editor");
    expect(ids(search.visibleItems())).toEqual(["bravo"]);
  });
});

describe("queryActions", () => {
  it("is offered only when nothing matched", () => {
    const { search, setQuery } = harness({ items: library, groups });

    setQuery("alpha");
    expect(search.queryActions()).toEqual([]);

    setQuery("zzz-nothing-matches-this");
    expect(search.visibleItems()).toEqual([]);
    expect(search.queryActions().length).toBeGreaterThan(0);
  });

  it("stays out of the discovery view", () => {
    const { search, setQuery, setView } = harness({ items: library, groups });

    setView(DISCOVERY_VIEW_ID);
    setQuery("zzz-nothing-matches-this");
    expect(search.queryActions()).toEqual([]);
  });
});

describe("viewCounts", () => {
  it("counts a group with everything filed inside it", () => {
    const { search } = harness({
      items: [
        ...library,
        item("Delta", { id: "delta", groupId: "a", isFavorite: true }),
      ],
      groups,
    });

    const counts = search.viewCounts();
    expect(counts.get(null)).toBe(4);
    expect(counts.get("a")).toBe(3);
    expect(counts.get("a1")).toBe(1);
    expect(counts.get("b")).toBe(1);
    expect(counts.get(FAVORITES_VIEW_ID)).toBe(1);
    expect(counts.get(RECENT_VIEW_ID)).toBe(0);
    expect(counts.get(FREQUENT_VIEW_ID)).toBe(0);
  });

  it("counts the discovery candidates that are not in the library yet", () => {
    const { search } = harness({
      items: library,
      groups,
      candidates: [
        {
          id: "c1",
          name: "New App",
          kind: "exe",
          target: "C:\\new.exe",
          source: "start_menu",
          confidence: "high",
          alreadyExists: false,
        },
        {
          id: "c2",
          name: "Known App",
          kind: "exe",
          target: "C:\\known.exe",
          source: "desktop",
          confidence: "high",
          alreadyExists: true,
        },
      ],
    });

    expect(search.viewCounts().get(DISCOVERY_VIEW_ID)).toBe(1);
  });
});

describe("groupLabels", () => {
  it("names the branch each group sits in", () => {
    const { search } = harness({ items: library, groups });

    expect(search.groupLabels().get("a1")).toBe("a / a1");
    expect(search.groupLabels().get("b")).toBe("b");
  });
});

describe("shouldSectionListItems", () => {
  it("is only true for a list with an empty box in a real group", () => {
    const { search, setQuery, setView } = harness({
      items: library,
      groups,
      settings: { ...settings, displayMode: "list" },
    });

    expect(search.shouldSectionListItems()).toBe(true);

    setQuery("alpha");
    expect(search.shouldSectionListItems()).toBe(false);

    setQuery("");
    setView(FAVORITES_VIEW_ID);
    expect(search.shouldSectionListItems()).toBe(false);
  });
});

describe("tags", () => {
  it("matches a tag as an ordinary word, with no prefix to learn", () => {
    const { search, setQuery } = harness({
      items: [
        item("Alpha", { id: "alpha", tags: ["recon"] }),
        item("Bravo", { id: "bravo", tags: ["proxy"] }),
        item("Charlie", { id: "charlie" }),
      ],
    });

    setQuery("recon");
    expect(ids(search.visibleItems())).toEqual(["alpha"]);

    setQuery("proxy");
    expect(ids(search.visibleItems())).toEqual(["bravo"]);

    // `tag:` is not a filter: it is just text nobody has.
    setQuery("tag:recon");
    expect(search.visibleItems()).toEqual([]);
  });

  it("rebuilds an entry when a tag is added", () => {
    const { search, setItems, setQuery } = harness({
      items: [item("Alpha", { id: "alpha" })],
    });

    setQuery("recon");
    expect(search.visibleItems()).toEqual([]);

    // The cached index entry has to notice the new label, or the tag would
    // only start matching after a restart.
    setItems([item("Alpha", { id: "alpha", tags: ["recon"] })]);
    expect(ids(search.visibleItems())).toEqual(["alpha"]);
  });
});
