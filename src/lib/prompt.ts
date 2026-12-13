import type { LaunchItem } from "../types";

/// Whether a target asks for a value before it can be launched. The backend
/// refuses to launch a template it was not given a value for, so the interface
/// has to ask first rather than let the user watch it fail.
export function hasPlaceholder(target: string | null | undefined): boolean {
  if (!target) {
    return false;
  }

  return target.includes("{q}") || target.includes("{query}");
}

/// Whether launching this item has to ask for something first: either it says
/// so, or one of its targets is a template.
export function needsLaunchPrompt(item: LaunchItem): boolean {
  if (item.promptForArgs) {
    return true;
  }

  if (hasPlaceholder(item.target) || hasPlaceholder(item.command)) {
    return true;
  }

  return (item.steps ?? []).some((step) => hasPlaceholder(step.target));
}
