import { For, Show, createEffect, createMemo, createSignal, type JSX } from "solid-js";
import type { LaunchItem } from "../types";
import { itemLocation } from "../lib/location";
import { t } from "../lib/i18n";

interface ItemContextMenuProps {
  item: LaunchItem | null;
  open: boolean;
  x: number;
  y: number;
  onLaunch: (item: LaunchItem) => void;
  onLaunchAsAdmin: (item: LaunchItem) => void;
  onToggleFavorite: (item: LaunchItem) => void;
  onDuplicate: (item: LaunchItem) => void;
  onCopyCommand: (item: LaunchItem) => void;
  onRevealLocation: (item: LaunchItem) => void;
  onEdit: (item: LaunchItem) => void;
  onDelete: (item: LaunchItem) => void;
  onClose: () => void;
}

interface MenuEntry {
  key: string;
  label: string;
  icon: JSX.Element;
  danger?: boolean;
  /// A shortcut that already does this, shown against the right edge.
  hint?: string;
  /// The heading this entry opens, so the menu reads as a few short groups.
  section?: string;
  /// Draws a rule above this entry, splitting the menu into groups.
  dividerBefore?: boolean;
  run: () => void;
}

/// One stroke width for every menu glyph, so the icons read as a set rather
/// than as eight drawings.
function MenuIcon(props: { children: JSX.Element }) {
  return (
    <svg
      viewBox="0 0 16 16"
      class="h-3.5 w-3.5"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {props.children}
    </svg>
  );
}

const menuItemId = (key: string) => `context-menu-${key}`;

export function ItemContextMenu(props: ItemContextMenuProps) {
  const [menuSize, setMenuSize] = createSignal({ width: 200, height: 300 });
  const [highlight, setHighlight] = createSignal(0);
  let menuRef: HTMLDivElement | undefined;

  /// The menu is described as data rather than written out as markup so the
  /// arrow keys have an ordered list to walk. Only the entry set depends on the
  /// item, so it is built once per item rather than per render.
  const entries = createMemo<MenuEntry[]>(() => {
    const target = props.item;
    if (!target) {
      return [];
    }

    const list: MenuEntry[] = [];
    const add = (entry: MenuEntry, dividerBefore = false) =>
      list.push({ ...entry, dividerBefore });

    // Use it, organize it, work with what it points at, change it, destroy it.
    add({
      key: "launch",
      label: t("menu.launch"),
      icon: (
        <MenuIcon>
          <path d="M5.5 3.5 12 8l-6.5 4.5z" />
        </MenuIcon>
      ),
      hint: t("menu.enter"),
      section: t("menu.sectionRun"),
      run: () => props.onLaunch(target),
    });
    // Elevating a browser is meaningless, so it is not offered.
    if (target.kind !== "url") {
      add({
        key: "admin",
        label: t("menu.runAsAdmin"),
        icon: (
          <MenuIcon>
            <path d="M8 2.5 3.5 4.5v3.2c0 2.6 1.8 4.4 4.5 5.3 2.7-.9 4.5-2.7 4.5-5.3V4.5z" />
          </MenuIcon>
        ),
        run: () => props.onLaunchAsAdmin(target),
      });
    }

    add({
      key: "pin",
      label: target.isFavorite ? t("menu.unpin") : t("menu.pin"),
      icon: (
        <MenuIcon>
          <path d="M4.5 2.5h7v11L8 11l-3.5 2.5z" />
        </MenuIcon>
      ),
      section: t("menu.sectionOrganize"),
      run: () => props.onToggleFavorite(target),
    });
    add({
      key: "duplicate",
      label: t("menu.duplicate"),
      icon: (
        <MenuIcon>
          <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
          <path d="M10.5 5.5v-1A1.5 1.5 0 0 0 9 3H4a1.5 1.5 0 0 0-1.5 1.5v5A1.5 1.5 0 0 0 4 11h1.5" />
        </MenuIcon>
      ),
      run: () => props.onDuplicate(target),
    });

    const work: MenuEntry[] = [];
    if (target.kind === "command") {
      work.push({
        key: "copy",
        label: t("menu.copyCommand"),
        icon: (
          <MenuIcon>
            <rect x="2.5" y="3" width="11" height="10" rx="1.5" />
            <path d="M5 6.2 7 8l-2 1.8M8.6 10h2.4" />
          </MenuIcon>
        ),
        run: () => props.onCopyCommand(target),
      });
    }
    // Offered only when there is somewhere to go: a URL has no location, and a
    // command on PATH has none unless a working directory is set.
    if (itemLocation(target) !== null) {
      work.push({
        key: "reveal",
        label: t("menu.openLocation"),
        icon: (
          <MenuIcon>
            <path d="M2.5 5h4l1.3 1.6h5.7v6a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z" />
          </MenuIcon>
        ),
        run: () => props.onRevealLocation(target),
      });
    }
    work.push({
      key: "edit",
      label: t("menu.edit"),
      icon: (
        <MenuIcon>
          <path d="M3 13l1-3.5 7.5-7.5a1.4 1.4 0 0 1 2 2L6 11.5z" />
          <path d="m9.5 3.5 2.5 2.5" />
        </MenuIcon>
      ),
      run: () => props.onEdit(target),
    });
    if (work.length > 0) {
      work[0] = { ...work[0], section: t("menu.sectionTools") };
    }
    work.forEach((entry) => add(entry));

    add({
      key: "delete",
      label: t("menu.delete"),
      icon: (
        <MenuIcon>
          <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 8a1 1 0 0 0 1 1h4a1 1 0 0 0 1-1l.5-8" />
        </MenuIcon>
      ),
      danger: true,
      dividerBefore: true,
      run: () => props.onDelete(target),
    });

    return list;
  });

  createEffect(() => {
    if (!props.open || !menuRef) {
      return;
    }

    setMenuSize({ width: menuRef.offsetWidth, height: menuRef.offsetHeight });

    // Take focus so the arrow keys arrive here rather than at the grid behind
    // the menu, and start on the first entry.
    setHighlight(0);
    menuRef.focus();
  });

  const menuPosition = createMemo(() => {
    const margin = 12;
    const { width, height } = menuSize();
    const maxLeft = Math.max(margin, window.innerWidth - width - margin);
    const maxTop = Math.max(margin, window.innerHeight - height - margin);

    return {
      left: Math.min(Math.max(props.x, margin), maxLeft),
      top: Math.min(Math.max(props.y, margin), maxTop),
    };
  });

  const moveHighlight = (delta: number) => {
    const count = entries().length;
    if (count === 0) {
      return;
    }
    setHighlight((index) => (index + delta + count) % count);
  };

  const activeEntry = () => entries()[highlight()];

  return (
    <Show when={props.open && props.item}>
      <div
        class="fixed inset-0 z-scrim bg-[rgb(4_6_10/0.28)] backdrop-blur-[2px]"
        onMouseDown={props.onClose}
      />
      <div
        ref={menuRef}
        role="menu"
        tabIndex={-1}
        aria-label={t("menu.itemActions")}
        aria-activedescendant={activeEntry() ? menuItemId(activeEntry().key) : undefined}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            moveHighlight(1);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            moveHighlight(-1);
          } else if (event.key === "Enter") {
            event.preventDefault();
            activeEntry()?.run();
          }
        }}
        class="overlay-glass fixed z-menu min-w-[200px] animate-pop-in overflow-hidden rounded-panel p-1 outline-none"
        style={{
          left: `${menuPosition().left}px`,
          top: `${menuPosition().top}px`,
        }}
      >
        <For each={entries()}>
          {(entry, index) => (
            <>
              <Show when={entry.section}>
                <div
                  class={`px-2.5 pb-1 text-micro font-medium tracking-[0.08em] text-fg-faint uppercase ${
                    index() === 0 ? "pt-1" : "pt-2"
                  }`}
                >
                  {entry.section}
                </div>
              </Show>
              <Show when={entry.dividerBefore}>
                <div class="mx-1 my-1 h-px bg-line" />
              </Show>
              <button
                type="button"
                id={menuItemId(entry.key)}
                role="menuitem"
                tabIndex={-1}
                onClick={entry.run}
                onMouseEnter={() => setHighlight(index())}
                class={`flex w-full items-center gap-2.5 rounded-sharp px-2.5 py-1.5 text-left text-label transition-colors duration-100 ${
                  entry.danger
                    ? "text-danger hover:bg-danger-soft"
                    : "text-fg-muted hover:text-fg"
                } ${index() === highlight() ? (entry.danger ? "bg-danger-soft" : "bg-signal-soft text-fg") : ""}`}
              >
                <span
                  class={`shrink-0 ${
                    entry.danger
                      ? "text-danger"
                      : index() === highlight()
                        ? "text-signal"
                        : "text-fg-faint"
                  }`}
                >
                  {entry.icon}
                </span>
                <span class="flex-1 truncate">{entry.label}</span>
                <Show when={entry.hint}>
                  <span class="shrink-0 font-mono text-micro text-fg-faint">{entry.hint}</span>
                </Show>
              </button>
            </>
          )}
        </For>
      </div>
    </Show>
  );
}
