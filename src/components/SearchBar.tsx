import { For, Show, createEffect, createSignal, type JSX } from "solid-js";
import { t } from "../lib/i18n";

interface SearchBarProps {
  query: string;
  /// The key that brings the caret back to this field, shown beside it.
  shortcut: string;
  inputRef?: (element: HTMLInputElement) => void;
  onInput: JSX.EventHandler<HTMLInputElement, InputEvent>;
  onClear: () => void;
  onAddApp: () => void;
  onAddFolder: () => void;
  onAddUrl: () => void;
  onAddCommand: () => void;
  onAddScenario: () => void;
  onOpenSettings: () => void;
}

interface AddAction {
  key: string;
  label: string;
  icon: JSX.Element;
  run: () => void;
}

export function SearchBar(props: SearchBarProps) {
  /// The rule under the field is the only thing on screen that changes while a
  /// query is being typed, and it is what makes the results below read as an
  /// answer to it rather than as a list that happens to be short.
  const searching = () => props.query.trim().length > 0;

  const [menuOpen, setMenuOpen] = createSignal(false);
  const [menuIndex, setMenuIndex] = createSignal(0);
  let inputEl: HTMLInputElement | undefined;
  let itemRefs: HTMLButtonElement[] = [];

  /// The four ways to add something live behind one button: as a row they took
  /// more width than the field they sit beside.
  const addActions: AddAction[] = [
    {
      key: "app",
      label: t("search.menuAddApp"),
      run: () => props.onAddApp(),
      icon: (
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
          <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" />
          <rect x="9" y="2.5" width="4.5" height="4.5" rx="1" />
          <rect x="2.5" y="9" width="4.5" height="4.5" rx="1" />
          <path d="M11.25 9v4.5M9 11.25h4.5" />
        </svg>
      ),
    },
    {
      key: "folder",
      label: t("search.menuAddFolder"),
      run: () => props.onAddFolder(),
      icon: (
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
          <path d="M2.5 5h4l1.3 1.6H13.5v6a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z" />
          <path d="M2.5 5V4a1 1 0 0 1 1-1h2.2L7 4.6" />
        </svg>
      ),
    },
    {
      key: "url",
      label: t("search.menuAddUrl"),
      run: () => props.onAddUrl(),
      icon: (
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
          <circle cx="8" cy="8" r="5.5" />
          <path d="M2.5 8h11M8 2.5c1.6 1.7 2.4 3.5 2.4 5.5S9.6 11.8 8 13.5C6.4 11.8 5.6 10 5.6 8S6.4 4.2 8 2.5z" />
        </svg>
      ),
    },
    {
      key: "command",
      label: t("search.menuAddCommand"),
      run: () => props.onAddCommand(),
      icon: (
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
          <rect x="2.5" y="3" width="11" height="10" rx="1.5" />
          <path d="M5 6.2 7 8l-2 1.8M8.6 10h2.4" />
        </svg>
      ),
    },
    {
      key: "scenario",
      label: t("search.menuAddScenario"),
      run: () => props.onAddScenario(),
      icon: (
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
          <path d="M4.5 2.5v3h7v3" />
          <path d="M8 8.5v5" />
          <path d="m5.8 11.7 2.2 2 2.2-2" />
        </svg>
      ),
    },
  ];

  const openMenu = () => {
    setMenuIndex(0);
    setMenuOpen(true);
  };

  createEffect(() => {
    if (menuOpen()) {
      // The menu takes focus so its keys stay its own; the first entry is where
      // the eye already is.
      queueMicrotask(() => itemRefs[0]?.focus());
    }
  });

  const closeMenu = (focusSearch: boolean) => {
    setMenuOpen(false);
    if (focusSearch) {
      inputEl?.focus();
    }
  };

  const runAction = (action: AddAction) => {
    closeMenu(false);
    action.run();
  };

  const moveMenu = (delta: number) => {
    const count = addActions.length;
    if (count === 0) {
      return;
    }
    const next = (menuIndex() + delta + count) % count;
    setMenuIndex(next);
    itemRefs[next]?.focus();
  };

  return (
    // A field, not a bare row: the query is typed into this box dozens of times
    // a day, and a rule under an invisible input left the top of the window
    // looking empty. Recessed surface, a hairline that lights up with the
    // accent, and a soft ring while the caret is in it.
    <div
      class={`flex h-11 items-center gap-3 rounded-panel border bg-inset/60 px-3 surface-transition focus-within:bg-inset focus-within:shadow-[0_0_0_3px_var(--color-signal-soft)] ${
        searching()
          ? "border-signal-line shadow-[0_8px_20px_-14px_var(--color-signal-glow)]"
          : "border-line-strong focus-within:border-signal-line"
      }`}
    >
      <svg
        viewBox="0 0 16 16"
        class="h-4 w-4 shrink-0 text-fg-faint"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <circle cx="7" cy="7" r="4.25" />
        <path d="m10.2 10.2 3.3 3.3" />
      </svg>

      <input
        ref={(element) => {
          inputEl = element;
          props.inputRef?.(element);
        }}
        value={props.query}
        onInput={props.onInput}
        aria-label={t("search.placeholder")}
        placeholder={t("search.placeholder")}
        class="min-w-0 flex-1 bg-transparent text-title text-fg caret-signal outline-none selection:bg-signal-soft placeholder:text-fg-faint"
      />

      <Show when={searching()}>
        <button
          type="button"
          onClick={props.onClear}
          aria-label={t("search.clear")}
          title={t("search.clear")}
          class="flex h-6 w-6 shrink-0 items-center justify-center rounded-sharp text-fg-faint surface-transition hover:bg-fill hover:text-fg-muted active:scale-95"
        >
          <svg
            viewBox="0 0 16 16"
            class="h-3.5 w-3.5"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="m4.5 4.5 7 7M11.5 4.5l-7 7" />
          </svg>
        </button>
      </Show>

      {/* The key that returns to this field, right where the user is looking
          when the question comes up. The window's own hotkey is not shown here:
          it is a way back to the launcher, not a way into this box. */}
      <div class="shrink-0 rounded-sharp border border-line bg-inset px-1.5 py-0.5 font-mono text-micro tabular-nums text-fg-subtle">
        {props.shortcut}
      </div>

      <div class="relative shrink-0">
        <button
          type="button"
          onClick={openMenu}
          aria-haspopup="menu"
          aria-expanded={menuOpen()}
          aria-label={t("search.add")}
          title={t("search.add")}
          class="flex h-7 w-7 items-center justify-center rounded-sharp text-fg-muted surface-transition hover:bg-fill hover:text-fg active:scale-95"
        >
          <svg
            viewBox="0 0 16 16"
            class="h-4 w-4"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M8 3v10M3 8h10" />
          </svg>
        </button>

        <Show when={menuOpen()}>
          <div class="fixed inset-0 z-scrim" onMouseDown={() => closeMenu(true)} />
          <div
            role="menu"
            tabIndex={-1}
            aria-label={t("search.add")}
            data-search-menu
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                closeMenu(true);
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                moveMenu(1);
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                moveMenu(-1);
              } else if (event.key === "Tab") {
                event.preventDefault();
                moveMenu(event.shiftKey ? -1 : 1);
              }
            }}
            class="overlay-glass absolute top-[calc(100%+10px)] right-0 z-menu w-44 animate-pop-in overflow-hidden rounded-panel p-1 outline-none"
          >
            <For each={addActions}>
              {(action, index) => (
                <button
                  ref={(element) => {
                    itemRefs[index()] = element;
                  }}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  onClick={() => runAction(action)}
                  onMouseEnter={() => setMenuIndex(index())}
                  class={`flex w-full items-center gap-2.5 rounded-sharp px-2.5 py-1.5 text-left text-label transition-colors duration-100 ${
                    index() === menuIndex()
                      ? "bg-signal-soft text-fg"
                      : "text-fg-muted hover:text-fg"
                  }`}
                >
                  <span class="shrink-0 text-fg-subtle">{action.icon}</span>
                  {action.label}
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>

      <button
        type="button"
        onClick={props.onOpenSettings}
        aria-label={t("search.settings")}
        title={t("search.settings")}
        class="flex h-7 w-7 shrink-0 items-center justify-center rounded-sharp text-fg-muted surface-transition hover:bg-fill hover:text-fg active:scale-95"
      >
        <svg
          viewBox="0 0 16 16"
          class="h-4 w-4"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="M2.5 5h11M2.5 11h11" />
          <circle cx="6" cy="5" r="1.6" fill="var(--color-canvas)" />
          <circle cx="10" cy="11" r="1.6" fill="var(--color-canvas)" />
        </svg>
      </button>
    </div>
  );
}
