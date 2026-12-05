import { Show, createEffect } from "solid-js";

interface CheckBoxProps {
  checked: boolean;
  /// The half state a "select all" box takes when only some rows are chosen.
  indeterminate?: boolean;
  disabled?: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}

/// The native input stays in the document — it keeps the label, the keyboard and
/// the accessibility tree — but it is drawn by the launcher: a system square in
/// the discovery table read as a control from another application.
export function CheckBox(props: CheckBoxProps) {
  let input: HTMLInputElement | undefined;

  createEffect(() => {
    if (input) {
      input.indeterminate = !!props.indeterminate;
    }
  });

  return (
    <span class="relative inline-flex h-4 w-4 shrink-0 items-center justify-center">
      <input
        ref={input}
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        aria-label={props.label}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
        class="peer absolute inset-0 z-10 h-4 w-4 cursor-pointer opacity-0 disabled:cursor-not-allowed"
      />
      <span
        class={`flex h-4 w-4 items-center justify-center rounded-[4px] border transition-colors duration-100 ${
          props.checked || props.indeterminate
            ? "border-signal-line bg-signal-soft text-signal"
            : "border-line bg-inset text-transparent"
        } ${props.disabled ? "opacity-45" : ""} peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-signal`}
      >
        <Show
          when={props.indeterminate}
          fallback={
            <svg
              viewBox="0 0 12 12"
              class="h-2.5 w-2.5"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="m2.5 6.2 2.3 2.3L9.5 3.8" />
            </svg>
          }
        >
          <span class="h-0.5 w-2 rounded-full bg-signal" />
        </Show>
      </span>
    </span>
  );
}
