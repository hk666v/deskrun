interface SwitchProps {
  checked: boolean;
  onChange: (value: boolean) => void;
  /// The control has no visible text of its own, so the row's label travels with
  /// it for screen readers.
  label: string;
  disabled?: boolean;
}

/// A switch drawn in the launcher's own palette. The native checkbox is kept
/// nowhere: at this size a system square is the one control that never matches
/// the surface around it.
export function Switch(props: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={() => props.onChange(!props.checked)}
      class={`relative h-5 w-9 shrink-0 rounded-full border transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45 ${
        props.checked
          ? "border-signal-line bg-signal-soft"
          : "border-line bg-inset hover:border-line-strong"
      }`}
    >
      <span
        class={`absolute top-0.5 left-0.5 h-3.5 w-3.5 rounded-full transition-transform duration-150 ${
          props.checked
            ? "translate-x-[18px] bg-signal shadow-[0_0_8px_var(--color-signal-glow)]"
            : "translate-x-0 bg-fg-subtle"
        }`}
      />
    </button>
  );
}
