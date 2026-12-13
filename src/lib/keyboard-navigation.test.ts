import { describe, expect, it } from "vitest";
import {
  atGridEdge,
  decideKeyAction,
  moveSelection,
  type KeyFacts,
  type NavigationFacts,
} from "./keyboard-navigation";
import type { LaunchItem } from "../types";

function key(overrides: Partial<KeyFacts> = {}): KeyFacts {
  return {
    key: "",
    code: "",
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    isComposing: false,
    keyCode: 0,
    focus: "other",
    caret: null,
    ...overrides,
  };
}

function nav(overrides: Partial<NavigationFacts> = {}): NavigationFacts {
  return {
    pane: "results",
    overlay: null,
    hasConfirmation: false,
    matchesToggleSidebar: false,
    matchesFocusSearch: false,
    matchesSelectNext: false,
    matchesSelectPrevious: false,
    hasSelection: false,
    ...overrides,
  };
}

const items = ["a", "b", "c", "d", "e"].map((id) => ({ id }) as LaunchItem);
const ids = items.map((item) => item.id);

describe("decideKeyAction", () => {
  it("lets an IME composition own its keys", () => {
    expect(decideKeyAction(key({ key: "Enter", isComposing: true }), nav())).toEqual({
      type: "ignore",
    });
    expect(decideKeyAction(key({ key: "Enter", keyCode: 229 }), nav())).toEqual({
      type: "ignore",
    });
  });

  it("stands down for editors and menus that own their keyboard", () => {
    for (const focus of [
      "inline-editor",
      "group-menu",
      "search-menu",
      "shortcut-recording",
    ] as const) {
      expect(
        decideKeyAction(key({ key: "Escape", focus }), nav({ overlay: "editor" })),
      ).toEqual({ type: "ignore" });
      expect(
        decideKeyAction(key({ key: "Enter", focus }), nav({ hasConfirmation: true })),
      ).toEqual({ type: "ignore" });
    }
  });

  it("unwinds Escape one overlay at a time, then hides", () => {
    expect(
      decideKeyAction(key({ key: "Escape" }), nav({ overlay: "context-menu" })),
    ).toEqual({ type: "close-context-menu" });
    expect(decideKeyAction(key({ key: "Escape" }), nav({ overlay: "editor" }))).toEqual({
      type: "close-editor",
    });
    expect(decideKeyAction(key({ key: "Escape" }), nav({ overlay: "settings" }))).toEqual({
      type: "close-settings",
    });
    expect(decideKeyAction(key({ key: "Escape" }), nav())).toEqual({ type: "hide" });
  });

  it("hands back a bulk selection before it hides the window", () => {
    expect(decideKeyAction(key({ key: "Escape" }), nav({ hasSelection: true }))).toEqual({
      type: "clear-selection",
    });
    // An overlay still unwinds first: closing the thing on screen matters more
    // than the rows behind it.
    expect(
      decideKeyAction(key({ key: "Escape" }), nav({ overlay: "editor", hasSelection: true })),
    ).toEqual({ type: "close-editor" });
  });

  it("answers the confirm bar from the keyboard and stands down behind it", () => {
    expect(decideKeyAction(key({ key: "Escape" }), nav({ overlay: "confirm" }))).toEqual({
      type: "close-confirm",
    });
    expect(
      decideKeyAction(
        key({ key: "Enter", focus: "search" }),
        nav({ overlay: "confirm", hasConfirmation: true }),
      ),
    ).toEqual({ type: "confirm-pending" });
    // A focused button in the bar still activates natively.
    expect(
      decideKeyAction(key({ key: "Enter", focus: "button" }), nav({ overlay: "confirm" })),
    ).toEqual({ type: "ignore" });
    // Nothing behind the bar runs until it has been answered — not a launch,
    // not the arrow walk, not the window's own keys.
    expect(
      decideKeyAction(key({ key: "ArrowDown" }), nav({ overlay: "confirm" })),
    ).toEqual({ type: "ignore" });
    expect(
      decideKeyAction(
        key({ key: "o", ctrlKey: true }),
        nav({ overlay: "confirm", matchesToggleSidebar: true }),
      ),
    ).toEqual({ type: "ignore" });
  });

  it("turns Enter in the search box into the results pane or a launch", () => {
    expect(
      decideKeyAction(
        key({ key: "Enter", focus: "search" }),
        nav({ pane: "groups", hasConfirmation: true }),
      ),
    ).toEqual({ type: "set-pane", pane: "results" });
    expect(
      decideKeyAction(key({ key: "Enter", focus: "search" }), nav({ hasConfirmation: true })),
    ).toEqual({ type: "confirm" });
    expect(
      decideKeyAction(key({ key: "Enter", focus: "search" }), nav({ hasConfirmation: false })),
    ).toEqual({ type: "ignore" });
  });

  it("opens the context menu from the keyboard, even over an overlay", () => {
    expect(
      decideKeyAction(
        key({ key: "F10", shiftKey: true }),
        nav({ overlay: "editor" }),
      ),
    ).toEqual({ type: "open-context-menu" });
    expect(decideKeyAction(key({ key: "ContextMenu" }), nav())).toEqual({
      type: "open-context-menu",
    });
  });

  it("stands down while an overlay is open", () => {
    expect(
      decideKeyAction(key({ key: "ArrowDown" }), nav({ overlay: "settings" })),
    ).toEqual({ type: "ignore" });
    expect(
      decideKeyAction(
        key({ key: "ArrowDown" }),
        nav({ overlay: "settings", matchesToggleSidebar: true }),
      ),
    ).toEqual({ type: "ignore" });
  });

  it("answers the window's own two shortcuts", () => {
    expect(
      decideKeyAction(key({ key: "o", ctrlKey: true }), nav({ matchesToggleSidebar: true })),
    ).toEqual({ type: "toggle-sidebar" });
    expect(
      decideKeyAction(key({ key: "s", ctrlKey: true }), nav({ matchesFocusSearch: true })),
    ).toEqual({ type: "focus-search" });
  });

  it("opens settings on Ctrl+comma", () => {
    expect(
      decideKeyAction(key({ key: ",", code: "Comma", ctrlKey: true }), nav()),
    ).toEqual({ type: "open-settings" });
  });

  it("keeps left and right for a caret that still has somewhere to go", () => {
    const mid = { length: 5, start: 2, end: 2 };
    expect(decideKeyAction(key({ key: "ArrowLeft", caret: mid }), nav())).toEqual({
      type: "ignore",
    });
    expect(
      decideKeyAction(key({ key: "ArrowRight", caret: { ...mid, start: 5, end: 5 } }), nav()),
    ).toEqual({ type: "step-sideways", delta: 1 });
    expect(
      decideKeyAction(
        key({ key: "ArrowLeft", caret: { length: 5, start: 0, end: 0 } }),
        nav(),
      ),
    ).toEqual({ type: "step-sideways", delta: -1 });
    expect(
      decideKeyAction(
        key({ key: "ArrowRight", caret: { length: 5, start: 2, end: 2 } }),
        nav(),
      ),
    ).toEqual({ type: "ignore" });
    expect(
      decideKeyAction(
        key({ key: "ArrowLeft", caret: { length: 5, start: 1, end: 3 } }),
        nav(),
      ),
    ).toEqual({ type: "ignore" });
    expect(
      decideKeyAction(key({ key: "ArrowRight", focus: "contenteditable" }), nav()),
    ).toEqual({ type: "ignore" });
  });

  it("leaves vertical arrows to textareas, selects and number inputs", () => {
    for (const focus of ["textarea", "select", "number-input"] as const) {
      expect(decideKeyAction(key({ key: "ArrowDown", focus }), nav())).toEqual({
        type: "ignore",
      });
    }
    expect(decideKeyAction(key({ key: "ArrowUp" }), nav())).toEqual({
      type: "step-vertical",
      delta: -1,
      focusSearch: false,
    });
    expect(decideKeyAction(key({ key: "ArrowDown" }), nav())).toEqual({
      type: "step-vertical",
      delta: 1,
      focusSearch: false,
    });
  });

  it("walks on the user's own selection keys, caret back in the search box", () => {
    expect(
      decideKeyAction(key({ key: "j", ctrlKey: true }), nav({ matchesSelectNext: true })),
    ).toEqual({ type: "step-vertical", delta: 1, focusSearch: true });
    expect(
      decideKeyAction(key({ key: "k", ctrlKey: true }), nav({ matchesSelectPrevious: true })),
    ).toEqual({ type: "step-vertical", delta: -1, focusSearch: true });
  });

  it("stands down for the user's keys while an overlay is open", () => {
    expect(
      decideKeyAction(key({ key: "j", ctrlKey: true }), nav({
        overlay: "editor",
        matchesSelectNext: true,
      })),
    ).toEqual({ type: "ignore" });
  });

  it("keeps the arrows walking whatever extra key is bound", () => {
    expect(
      decideKeyAction(key({ key: "ArrowDown" }), nav({ matchesSelectNext: true })),
    ).toEqual({ type: "step-vertical", delta: 1, focusSearch: false });
    expect(
      decideKeyAction(key({ key: "ArrowUp" }), nav({ matchesSelectPrevious: true })),
    ).toEqual({ type: "step-vertical", delta: -1, focusSearch: false });
  });

  it("keeps an arrow for a textarea whatever is bound", () => {
    expect(
      decideKeyAction(key({ key: "ArrowDown", focus: "textarea" }), nav({
        matchesSelectNext: true,
      })),
    ).toEqual({ type: "ignore" });
  });

  it("turns Tab into the same walk as down, back in the search box", () => {
    expect(decideKeyAction(key({ key: "Tab" }), nav())).toEqual({
      type: "step-vertical",
      delta: 1,
      focusSearch: true,
    });
    expect(decideKeyAction(key({ key: "Tab", shiftKey: true }), nav())).toEqual({
      type: "step-vertical",
      delta: -1,
      focusSearch: true,
    });
    expect(decideKeyAction(key({ key: "Tab", ctrlKey: true }), nav())).toEqual({
      type: "ignore",
    });
  });

  it("lets a focused button activate natively", () => {
    expect(
      decideKeyAction(
        key({ key: "Enter", focus: "button" }),
        nav({ hasConfirmation: true }),
      ),
    ).toEqual({ type: "ignore" });
  });

  it("confirms on Enter anywhere else when a confirmation is showing", () => {
    expect(
      decideKeyAction(key({ key: "Enter" }), nav({ hasConfirmation: true })),
    ).toEqual({ type: "confirm" });
  });
});

describe("moveSelection", () => {
  it("moves one step and clamps at both ends", () => {
    expect(moveSelection(items, "c", 1)).toBe("d");
    expect(moveSelection(items, "c", -1)).toBe("b");
    expect(moveSelection(items, "a", -1)).toBe("a");
    expect(moveSelection(items, "e", 1)).toBe("e");
  });

  it("starts from the first row when nothing is selected", () => {
    // The old handler treated a missing selection as index 0 before stepping,
    // so a forward move lands on the second row.
    expect(moveSelection(items, null, 1)).toBe("b");
    expect(moveSelection(items, null, -1)).toBe("a");
  });

  it("has nowhere to go in an empty list", () => {
    expect(moveSelection([], "a", 1)).toBeNull();
  });
});

describe("atGridEdge", () => {
  it("is always an edge in list mode", () => {
    expect(atGridEdge(items, "b", 1, "list", 3)).toBe(true);
  });

  it("stops at the end of a row and at the last card", () => {
    expect(ids).toHaveLength(5);
    expect(atGridEdge(items, "c", 1, "grid", 3)).toBe(true);
    expect(atGridEdge(items, "b", 1, "grid", 3)).toBe(false);
    expect(atGridEdge(items, "e", 1, "grid", 3)).toBe(true);
  });

  it("stops at the start of a row going back", () => {
    expect(atGridEdge(items, "d", -1, "grid", 3)).toBe(true);
    expect(atGridEdge(items, "e", -1, "grid", 3)).toBe(false);
  });

  it("treats a missing selection as an edge", () => {
    expect(atGridEdge(items, "missing", -1, "grid", 3)).toBe(true);
  });
});
