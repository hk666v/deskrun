import { createEffect, createMemo, createSignal } from "solid-js";
import type { Group } from "../types";

/// One entry of a group's context menu.
export interface GroupMenuEntry {
  key: string;
  label: string;
  danger?: boolean;
  run: () => void;
}

interface GroupMenuOptions {
  /// Builds the entries for one group. The set depends on the group (whether it
  /// is nested, for instance), so it is asked for when the menu opens.
  buildEntries: (group: Group) => GroupMenuEntry[];
  /// Puts the caret back in the search field once the menu is gone.
  onFocusSearch: () => void;
}

/// The right-click menu over a group row: ownership of the keyboard while it is
/// up, the placement that keeps it on screen, and the action dispatch.
export function useGroupMenu(options: GroupMenuOptions) {
  const [menu, setMenu] = createSignal<{ group: Group; x: number; y: number } | null>(
    null,
  );
  const [menuHighlight, setMenuHighlight] = createSignal(0);
  const [menuSize, setMenuSize] = createSignal({ width: 180, height: 160 });
  let menuRef: HTMLDivElement | undefined;

  const openMenu = (group: Group, x: number, y: number) => {
    setMenu({ group, x, y });
    setMenuHighlight(0);
  };

  const closeMenu = () => {
    setMenu(null);
    options.onFocusSearch();
  };

  const runMenuEntry = (entry: GroupMenuEntry | undefined) => {
    if (!entry) {
      return;
    }
    setMenu(null);
    // Hand the keyboard back first: an entry that opens a name field takes it
    // again itself, and everything else leaves the caret where typing expects it.
    options.onFocusSearch();
    entry.run();
  };

  const moveHighlight = (delta: number) => {
    const group = menu()?.group;
    if (!group) {
      return;
    }
    const count = options.buildEntries(group).length;
    if (count === 0) {
      return;
    }
    setMenuHighlight((current) => (current + delta + count) % count);
  };

  // The menu owns the keyboard while it is up, the way the item menu does.
  createEffect(() => {
    if (!menu() || !menuRef) {
      return;
    }

    setMenuSize({ width: menuRef.offsetWidth, height: menuRef.offsetHeight });
    menuRef.focus();
  });

  const menuPosition = createMemo(() => {
    const margin = 12;
    const { width, height } = menuSize();
    return {
      left: Math.min(
        Math.max(menu()?.x ?? margin, margin),
        Math.max(margin, window.innerWidth - width - margin),
      ),
      top: Math.min(
        Math.max(menu()?.y ?? margin, margin),
        Math.max(margin, window.innerHeight - height - margin),
      ),
    };
  });

  const setMenuRef = (element: HTMLDivElement) => {
    menuRef = element;
  };

  return {
    menu,
    menuHighlight,
    menuPosition,
    openMenu,
    closeMenu,
    runMenuEntry,
    moveHighlight,
    setMenuRef,
    setMenuHighlight,
  };
}
