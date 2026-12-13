import type { Settings } from "../types";

/// The one light theme the interface ships.
const LIGHT = "light";

/// The theme on screen, which is not always the chosen one. Following the system
/// puts the light theme up while Windows is light and goes back to the chosen
/// one when it is dark — and to the default when the chosen one was itself
/// light, because "light" is not an answer to "which dark theme".
///
/// The backend makes the same decision at startup, before the interface is
/// running, so the two have to agree; `theme::resolve_theme` in `src-tauri` is
/// the other half of this.
export function resolveTheme(
  chosen: Settings["theme"],
  followSystem: boolean,
  systemLight: boolean,
): Settings["theme"] {
  if (!followSystem) {
    return chosen;
  }
  if (systemLight) {
    return LIGHT;
  }
  return chosen === LIGHT ? "instrument" : chosen;
}
