import type { Accessor, Setter } from "solid-js";
import {
  atGridEdge,
  decideKeyAction,
  moveSelection as nextSelectionId,
  type CaretFacts,
  type FocusKind,
  type OverlayKind,
} from "../lib/keyboard-navigation";
import { matchesBinding, matchesShortcut } from "../lib/shortcuts";
import { isPanelView, stepView } from "../lib/views";
import type { LaunchItem, Settings } from "../types";

type Pane = "groups" | "results";

/// Reduces the event target to the distinctions the keyboard decision needs.
function focusKindFor(
  target: HTMLElement | null,
  searchInput: HTMLInputElement | undefined,
): FocusKind {
  if (target === searchInput) {
    return "search";
  }
  if (target?.closest("[data-inline-editor]")) {
    return "inline-editor";
  }
  if (target?.closest("[data-group-menu]")) {
    return "group-menu";
  }
  if (target?.closest("[data-search-menu]")) {
    return "search-menu";
  }
  if (target?.closest("[data-shortcut-recording]")) {
    return "shortcut-recording";
  }
  if (target?.closest("textarea")) {
    return "textarea";
  }
  if (target?.closest("select")) {
    return "select";
  }
  if (target?.closest("input[type='number']")) {
    return "number-input";
  }
  if (target?.closest("[contenteditable='true']")) {
    return "contenteditable";
  }
  if (target?.closest("button")) {
    return "button";
  }
  return "other";
}

function caretFor(target: HTMLElement | null): CaretFacts | null {
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement
  ) {
    return {
      start: target.selectionStart ?? 0,
      end: target.selectionEnd ?? 0,
      length: target.value.length,
    };
  }
  return null;
}

interface KeyboardNavigationOptions {
  searchInput: Accessor<HTMLInputElement | undefined>;
  pane: Accessor<Pane>;
  setPane: Setter<Pane>;
  overlay: Accessor<OverlayKind | null>;
  settings: Accessor<Settings>;
  hasConfirmation: Accessor<boolean>;
  viewSteps: Accessor<Array<string | null>>;
  currentGroupId: Accessor<string | null>;
  setCurrentGroupId: Setter<string | null>;
  /// The list in the order it is drawn, which is the order the arrow keys walk.
  orderedItems: Accessor<LaunchItem[]>;
  selectedItemId: Accessor<string | null>;
  setSelectedItemId: Setter<string | null>;
  gridColumns: Accessor<number>;
  onCloseContextMenu: () => void;
  onCloseEditor: () => void;
  onCloseSettings: () => void;
  onCloseConfirm: () => void;
  onConfirmPending: () => Promise<void>;
  onClosePrompt: () => void;
  hasSelection: Accessor<boolean>;
  onClearSelection: () => void;
  onHide: () => Promise<void>;
  onFocusSearch: () => void;
  onConfirm: () => Promise<void>;
  onOpenContextMenu: () => void;
  onToggleSidebar: () => void;
  onOpenSettings: () => void;
}

/// Turns the pure keyboard contract in `keyboard-navigation.ts` into the state
/// changes the app actually makes. Collect the facts, decide, execute — the
/// decision itself is tested without a browser.
export function useKeyboardNavigation(options: KeyboardNavigationOptions) {
  const moveSelection = (delta: number) => {
    // A panel view draws its own panel, so there is no item to select and
    // nothing on screen for a moved selection to highlight.
    if (isPanelView(options.currentGroupId())) {
      return;
    }

    // The walk follows the order the items are drawn in, not the order they are
    // stored in. See `displayOrder`.
    const nextId = nextSelectionId(
      options.orderedItems(),
      options.selectedItemId(),
      delta,
    );
    if (nextId !== null) {
      options.setSelectedItemId(nextId);
    }
  };

  /// A vertical move has to jump exactly one rendered row, which is however many
  /// columns the grid actually has at the current window width.
  const verticalStep = (delta: number) =>
    options.settings().displayMode === "list" ? delta : delta * options.gridColumns();

  /// Up and down walk whichever column the cursor is in: in the group column
  /// they switch the view, in the results they move the selection one rendered
  /// row. Tab is the same walk, so it lives here beside the arrows.
  const stepVertical = (delta: number) => {
    if (options.pane() === "groups") {
      options.setCurrentGroupId(
        stepView(options.viewSteps(), options.currentGroupId(), delta),
      );
      return;
    }

    moveSelection(verticalStep(delta));
  };

  /// Left and right move between the two columns. Inside the results they first
  /// walk along the row of cards, and only leave for the sidebar once there is
  /// nothing beside the selected one — the same way the eye reads the layout.
  const stepSideways = (delta: number) => {
    if (options.pane() === "groups") {
      // The column is on the left, so the way out of it is to the right.
      if (delta > 0) {
        options.setPane("results");
      }
      return;
    }

    const onEdge = atGridEdge(
      options.orderedItems(),
      options.selectedItemId(),
      delta,
      options.settings().displayMode,
      options.gridColumns(),
    );
    if (!onEdge) {
      moveSelection(delta);
      return;
    }

    if (delta < 0) {
      options.setPane("groups");
    }
  };

  const handleAppKeyDown = async (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;

    // The rules themselves live in `keyboard-navigation.ts` so the whole
    // contract — Escape layering, caret ownership, pane switching — is tested
    // without a browser. This side only turns the decision into state changes.
    const action = decideKeyAction(
      {
        key: event.key,
        code: event.code,
        shiftKey: event.shiftKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
        isComposing: event.isComposing,
        keyCode: event.keyCode,
        focus: focusKindFor(target, options.searchInput()),
        caret: caretFor(target),
      },
      {
        pane: options.pane(),
        overlay: options.overlay(),
        hasConfirmation: options.hasConfirmation(),
        matchesToggleSidebar: matchesShortcut(
          event,
          options.settings().toggleSidebarKey,
        ),
        matchesFocusSearch: matchesShortcut(
          event,
          options.settings().focusSearchKey,
        ),
        matchesSelectNext: matchesBinding(event, options.settings().selectNextKey),
        matchesSelectPrevious: matchesBinding(
          event,
          options.settings().selectPreviousKey,
        ),
        hasSelection: options.hasSelection(),
      },
    );

    switch (action.type) {
      case "ignore":
        return;
      case "hide":
        event.preventDefault();
        await options.onHide();
        return;
      case "close-context-menu":
        event.preventDefault();
        options.onCloseContextMenu();
        return;
      case "close-editor":
        event.preventDefault();
        options.onCloseEditor();
        return;
      case "close-settings":
        event.preventDefault();
        options.onCloseSettings();
        return;
      case "close-confirm":
        event.preventDefault();
        options.onCloseConfirm();
        return;
      case "confirm-pending":
        event.preventDefault();
        await options.onConfirmPending();
        return;
      case "close-prompt":
        event.preventDefault();
        options.onClosePrompt();
        return;
      case "clear-selection":
        event.preventDefault();
        options.onClearSelection();
        return;
      case "set-pane":
        event.preventDefault();
        options.setPane(action.pane);
        return;
      case "confirm":
        event.preventDefault();
        await options.onConfirm();
        return;
      case "open-context-menu":
        event.preventDefault();
        options.onOpenContextMenu();
        return;
      case "toggle-sidebar":
        event.preventDefault();
        options.onToggleSidebar();
        return;
      case "focus-search":
        event.preventDefault();
        options.onFocusSearch();
        return;
      case "open-settings":
        event.preventDefault();
        options.onOpenSettings();
        return;
      case "step-vertical":
        event.preventDefault();
        if (action.focusSearch) {
          options.onFocusSearch();
        }
        stepVertical(action.delta);
        return;
      case "step-sideways":
        event.preventDefault();
        stepSideways(action.delta);
        return;
    }
  };

  return { handleAppKeyDown };
}
