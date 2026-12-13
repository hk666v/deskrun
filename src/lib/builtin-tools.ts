import type { BuiltinTool } from "../types";
import { tOr } from "./i18n";

/// The name a tool is drawn with: the interface's own line for it when it has
/// one, and the backend's English name for a tool it has never heard of.
export function toolLabel(tool: BuiltinTool): string {
  return tOr(`tools.${tool.id}`, tool.name);
}

/// The tools a filter leaves, in their own order. A tool matches on its name in
/// either language and on the command it runs, so "设备", "device" and
/// "devmgmt" all find the same row.
export function filterTools(
  tools: BuiltinTool[],
  query: string,
  label: (tool: BuiltinTool) => string = toolLabel,
): BuiltinTool[] {
  const term = query.trim().toLowerCase();
  if (term.length === 0) {
    return [...tools];
  }

  return tools.filter((tool) =>
    [label(tool), tool.name, tool.command].some((value) =>
      value.toLowerCase().includes(term),
    ),
  );
}

/// How far an arrow key moves through a grid of `columns` columns: left and
/// right walk along the row, up and down jump a whole row. `null` is a key the
/// panel does not answer.
export function arrowStep(key: string, columns: number): number | null {
  const row = Math.max(1, Math.trunc(columns) || 1);
  switch (key) {
    case "ArrowLeft":
      return -1;
    case "ArrowRight":
      return 1;
    case "ArrowUp":
      return -row;
    case "ArrowDown":
      return row;
    default:
      return null;
  }
}

/// How many columns a resolved `grid-template-columns` has. A grid that is not
/// laid out yet answers `none`, which is one column: a list of rows.
export function gridColumnCount(template: string): number {
  const tracks = template
    .trim()
    .split(/\s+/)
    .filter((track) => track.length > 0);
  return tracks.length > 0 ? tracks.length : 1;
}

/// Where the highlight goes when the arrows move it, or when the list under it
/// changed. Never past either end: a list that cannot scroll has no "next row"
/// to wrap to, and wrapping would move the cursor without moving it.
export function steppedHighlight(current: number, count: number, delta: number): number {
  if (count <= 0) {
    return 0;
  }
  return Math.min(count - 1, Math.max(0, current + delta));
}
