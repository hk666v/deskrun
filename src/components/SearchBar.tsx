import type { JSX } from "solid-js";
import { t } from "../lib/i18n";

interface SearchBarProps {
  query: string;
  /// The key that brings the caret back to this field, shown beside it.
  shortcut: string;
  inputRef?: (element: HTMLInputElement) => void;
  onInput: JSX.EventHandler<HTMLInputElement, InputEvent>;
  onAddApp: () => void;
  onAddFolder: () => void;
  onAddUrl: () => void;
  onAddCommand: () => void;
  onOpenSettings: () => void;
}

export function SearchBar(props: SearchBarProps) {
  /// The rule under the field is the only thing on screen that changes while a
  /// query is being typed, and it is what makes the results below read as an
  /// answer to it rather than as a list that happens to be short.
  const searching = () => props.query.trim().length > 0;

  return (
    <div
      class={`flex items-center gap-4 border-b pb-3 surface-transition ${
        searching()
          ? "border-signal-line shadow-[0_8px_20px_-12px_var(--color-signal-glow)]"
          : "border-line"
      }`}
    >
      <input
        ref={props.inputRef}
        value={props.query}
        onInput={props.onInput}
        aria-label={t("search.placeholder")}
        placeholder={t("search.placeholder")}
        class="min-w-0 flex-1 bg-transparent text-title text-fg outline-none placeholder:text-fg-faint"
      />

      {/* The key that returns to this field, right where the user is looking
          when the question comes up. The window's own hotkey is not shown here:
          it is a way back to the launcher, not a way into this box. */}
      <div class="shrink-0 rounded-sharp border border-line bg-inset px-2 py-1 font-mono text-data text-fg-subtle">
        {props.shortcut}
      </div>

      <div class="flex shrink-0 items-center gap-1.5">
        <ActionButton onClick={props.onAddApp}>{t("search.addApp")}</ActionButton>
        <ActionButton onClick={props.onAddFolder}>{t("search.addFolder")}</ActionButton>
        <ActionButton onClick={props.onAddUrl}>{t("search.addUrl")}</ActionButton>
        <ActionButton onClick={props.onAddCommand}>{t("search.addCommand")}</ActionButton>

        <div class="mx-2 h-4 w-px bg-line" />

        <ActionButton onClick={props.onOpenSettings}>{t("search.settings")}</ActionButton>
      </div>
    </div>
  );
}

interface ActionButtonProps {
  children: JSX.Element;
  onClick: () => void;
}

function ActionButton(props: ActionButtonProps) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      class="rounded-sharp px-2.5 py-1 text-label text-fg-muted transition-colors duration-100 hover:bg-fill hover:text-fg"
    >
      {props.children}
    </button>
  );
}
