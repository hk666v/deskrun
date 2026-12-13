import type { LaunchItem } from "../types";

/// Where the key event came from, reduced to the few distinctions the launcher
/// actually cares about. The DOM lookup lives in the caller; this module stays
/// pure so the whole keyboard contract can be tested without a browser.
export type FocusKind =
  | "search"
  | "inline-editor"
  | "group-menu"
  | "search-menu"
  | "shortcut-recording"
  | "textarea"
  | "select"
  | "number-input"
  | "contenteditable"
  | "button"
  | "other";

export interface CaretFacts {
  length: number;
  start: number;
  end: number;
}

export interface KeyFacts {
  key: string;
  code: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  isComposing: boolean;
  keyCode: number;
  focus: FocusKind;
  /// Only present when the focus is a text field with a caret.
  caret: CaretFacts | null;
}

export type OverlayKind =
  | "confirm"
  | "prompt"
  | "context-menu"
  | "editor"
  | "settings";

export interface NavigationFacts {
  pane: "groups" | "results";
  overlay: OverlayKind | null;
  hasConfirmation: boolean;
  matchesToggleSidebar: boolean;
  matchesFocusSearch: boolean;
  /// The user's own extra keys for walking the selection. They are additions:
  /// the arrows and Tab always walk, whatever these say.
  matchesSelectNext: boolean;
  matchesSelectPrevious: boolean;
  /// Whether items are picked out for a bulk action. Escape gives that back
  /// before it hides the window, because losing a selection of twenty rows to
  /// a stray key is worse than one more keypress.
  hasSelection: boolean;
}

/// What the window should do with a key. The caller turns each action into the
/// matching state change, which is the half that needs Solid.
export type KeyAction =
  | { type: "ignore" }
  | { type: "hide" }
  | { type: "close-context-menu" }
  | { type: "close-editor" }
  | { type: "close-settings" }
  | { type: "close-confirm" }
  | { type: "confirm-pending" }
  | { type: "close-prompt" }
  | { type: "clear-selection" }
  | { type: "open-settings" }
  | { type: "toggle-sidebar" }
  | { type: "focus-search" }
  | { type: "set-pane"; pane: "groups" | "results" }
  | { type: "confirm" }
  | { type: "open-context-menu" }
  | { type: "step-vertical"; delta: number; focusSearch: boolean }
  | { type: "step-sideways"; delta: number };

/// Whether left or right belongs to a field's caret rather than to the panes.
/// The caret keeps the key while there is text on the side it would move
/// towards, or while a selection is up; only a caret already sitting at that end
/// hands it over.
export function caretOwnsKey(
  caret: CaretFacts | null,
  direction: "left" | "right",
): boolean {
  if (!caret) {
    return false;
  }
  if (caret.start !== caret.end) {
    return true;
  }
  return direction === "left" ? caret.start > 0 : caret.end < caret.length;
}

/// The single keyboard decision the launcher makes, in the order the original
/// handler applied its rules. Every branch here was moved over verbatim; the
/// comments call out the ones whose order matters.
export function decideKeyAction(key: KeyFacts, nav: NavigationFacts): KeyAction {
  // An in-flight IME composition owns Enter: for a Chinese user that key commits
  // a candidate, and treating it as "launch" fires off the selected item.
  if (key.isComposing || key.keyCode === 229) {
    return { type: "ignore" };
  }

  // An inline editor or a popup menu owns its own Enter, Escape and arrows.
  if (
    key.focus === "inline-editor" ||
    key.focus === "group-menu" ||
    key.focus === "search-menu" ||
    key.focus === "shortcut-recording"
  ) {
    return { type: "ignore" };
  }

  // Escape unwinds one layer at a time; the launcher only hides once there is
  // nothing left to close.
  if (key.key === "Escape" || key.code === "Escape") {
    // The confirm bar is the most recent thing asked of the user, so it is the
    // first thing Escape takes back.
    if (nav.overlay === "confirm") {
      return { type: "close-confirm" };
    }
    // The prompt is the newest thing asked of the user, so Escape takes it
    // back before anything behind it.
    if (nav.overlay === "prompt") {
      return { type: "close-prompt" };
    }
    if (nav.overlay === "context-menu") {
      return { type: "close-context-menu" };
    }
    if (nav.overlay === "editor") {
      return { type: "close-editor" };
    }
    if (nav.overlay === "settings") {
      return { type: "close-settings" };
    }
    if (nav.hasSelection) {
      return { type: "clear-selection" };
    }
    return { type: "hide" };
  }

  // The confirm bar owns the keyboard while it is up: Enter answers it, and
  // nothing behind it — a launch, the arrow walk, the window's own keys — runs
  // until it has been answered. Without this, Enter launched the highlighted
  // item and Escape hid the whole window, both behind the user's back. A
  // focused button still activates natively, so its own Enter is left alone.
  if (nav.overlay === "confirm") {
    if (key.key === "Enter" && key.focus !== "button") {
      return { type: "confirm-pending" };
    }
    return { type: "ignore" };
  }

  // Enter in the search box means "launch the highlighted result", or the first
  // offered action when nothing matched. In the column it opens the results.
  if (key.focus === "search" && key.key === "Enter") {
    if (nav.pane === "groups") {
      return { type: "set-pane", pane: "results" };
    }
    if (nav.hasConfirmation) {
      return { type: "confirm" };
    }
    return { type: "ignore" };
  }

  // Shift+F10 and the Menu key are Windows' shortcut for a context menu. This
  // sits before the overlay stand-down on purpose: the grid's actions have to
  // be reachable without a mouse wherever the keyboard happens to be.
  if ((key.shiftKey && key.key === "F10") || key.key === "ContextMenu") {
    return { type: "open-context-menu" };
  }

  // Everything below belongs to the launcher surface, so stand down while an
  // overlay is open: the dialog, drawer, or menu owns the keyboard.
  if (nav.overlay !== null) {
    return { type: "ignore" };
  }

  // The window's own two keys work from wherever the focus went, so they are
  // checked before anything else stands down.
  if (nav.matchesToggleSidebar) {
    return { type: "toggle-sidebar" };
  }
  if (nav.matchesFocusSearch) {
    return { type: "focus-search" };
  }

  if (key.ctrlKey && (key.key === "," || key.code === "Comma")) {
    return { type: "open-settings" };
  }

  if (key.key === "ArrowLeft" || key.key === "ArrowRight") {
    const forward = key.key === "ArrowRight" ? 1 : -1;
    const ownsCaret =
      key.focus === "contenteditable" ||
      caretOwnsKey(key.caret, forward > 0 ? "right" : "left");
    return ownsCaret ? { type: "ignore" } : { type: "step-sideways", delta: forward };
  }

  if (key.key === "ArrowUp" || key.key === "ArrowDown") {
    // A textarea moves between lines and a select or number input steps its
    // value, so those keep their vertical arrows.
    if (
      key.focus === "textarea" ||
      key.focus === "select" ||
      key.focus === "number-input"
    ) {
      return { type: "ignore" };
    }

    return {
      type: "step-vertical",
      delta: key.key === "ArrowDown" ? 1 : -1,
      focusSearch: false,
    };
  }

  // The user's own extra keys for walking the selection, on top of the arrows
  // and Tab. They behave like Tab — the caret comes back to the search box —
  // because a key chosen for "next item" is one the user expects to keep typing
  // after.
  if (nav.matchesSelectNext) {
    return { type: "step-vertical", delta: 1, focusSearch: true };
  }
  if (nav.matchesSelectPrevious) {
    return { type: "step-vertical", delta: -1, focusSearch: true };
  }

  // Tab is the same walk as down, and Shift+Tab as up, with the caret brought
  // back to the search box so the next thing typed is a search.
  if (key.key === "Tab" && !key.ctrlKey && !key.altKey && !key.metaKey) {
    return { type: "step-vertical", delta: key.shiftKey ? -1 : 1, focusSearch: true };
  }

  // A focused button activates natively on Enter and Space.
  if (key.focus === "button") {
    return { type: "ignore" };
  }

  if (key.key === "Enter" && nav.hasConfirmation) {
    return { type: "confirm" };
  }

  return { type: "ignore" };
}

/// The id the selection moves to, following the order the items are drawn in.
export function moveSelection(
  collection: LaunchItem[],
  selectedItemId: string | null,
  delta: number,
): string | null {
  if (collection.length === 0) {
    return null;
  }

  const currentIndex = collection.findIndex((item) => item.id === selectedItemId);
  const safeIndex = currentIndex < 0 ? 0 : currentIndex;
  const nextIndex = Math.min(
    collection.length - 1,
    Math.max(0, safeIndex + delta),
  );

  return collection[nextIndex].id;
}

/// Whether the selected card has nothing beside it in that direction. Every row
/// of a list is the whole width, so left and right leave for the column
/// straight away; a grid gives them a row to walk first.
export function atGridEdge(
  collection: LaunchItem[],
  selectedItemId: string | null,
  delta: number,
  displayMode: "grid" | "list",
  columns: number,
): boolean {
  if (displayMode === "list") {
    return true;
  }

  const index = collection.findIndex((item) => item.id === selectedItemId);
  if (index < 0) {
    return true;
  }

  const safeColumns = Math.max(1, columns);
  return delta > 0
    ? (index + 1) % safeColumns === 0 || index === collection.length - 1
    : index % safeColumns === 0;
}
