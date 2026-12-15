import type { BuiltinTool, DriveInfo } from "../types";
import { t, tOr } from "./i18n";

/// The name a tool is drawn with: the interface's own line for it when it has
/// one, and the backend's English name for a tool it has never heard of.
export function toolLabel(tool: BuiltinTool): string {
  return tOr(`tools.${tool.id}`, tool.name);
}

/// The name a drive is drawn with: its letter or mount point, and the volume
/// label after it when the volume has one.
export function driveLabel(drive: DriveInfo): string {
  const label = drive.label.trim();
  return label.length > 0 ? `${drive.id} ${label}` : drive.id;
}

/// One thing the System panel can open. A drive is a place and a tool is a
/// program; the panel draws them in two groups but walks them as one list, so
/// the arrows and the filter only ever deal with rows.
export type PanelRow =
  | {
      kind: "drive";
      id: string;
      title: string;
      detail: string;
      badge: string;
      drive: DriveInfo;
    }
  | {
      kind: "tool";
      id: string;
      title: string;
      detail: string;
      badge: string;
      tool: BuiltinTool;
    };

/// The rows the panel shows, drives first: a drive is a place, and the few
/// places there are belong above the list of programs.
export function buildPanelRows(drives: DriveInfo[], tools: BuiltinTool[]): PanelRow[] {
  return [...drives.map(driveRow), ...tools.map(toolRow)];
}

function driveRow(drive: DriveInfo): PanelRow {
  return {
    kind: "drive",
    id: `drive:${drive.id}`,
    title: driveLabel(drive),
    detail: driveCapacity(drive),
    badge: driveBadge(drive.kind),
    drive,
  };
}

function toolRow(tool: BuiltinTool): PanelRow {
  return {
    kind: "tool",
    id: `tool:${tool.id}`,
    title: toolLabel(tool),
    detail: tool.command,
    badge: tool.runAsAdmin ? t("tools.admin") : "",
    tool,
  };
}

/// The rows a filter leaves, in their own order. A tool matches on its name in
/// either language and on the command it runs; a drive on its name and its
/// path, so "d:", "数据" and "data" all find the same row.
export function filterRows(rows: PanelRow[], query: string): PanelRow[] {
  const term = query.trim().toLowerCase();
  if (term.length === 0) {
    return [...rows];
  }

  return rows.filter((row) =>
    (row.kind === "tool"
      ? [row.title, row.tool.name, row.tool.command]
      : [row.title, row.drive.path]
    ).some((value) => value.toLowerCase().includes(term)),
  );
}

function driveCapacity(drive: DriveInfo): string {
  if (drive.freeBytes === null || drive.totalBytes === null) {
    return "";
  }

  return t("drives.freeOfTotal", {
    free: formatBytes(drive.freeBytes),
    total: formatBytes(drive.totalBytes),
  });
}

function driveBadge(kind: string): string {
  switch (kind) {
    case "network":
      return t("drives.network");
    case "removable":
      return t("drives.removable");
    case "optical":
      return t("drives.optical");
    default:
      return "";
  }
}

/// A size the way a file manager writes it: the largest unit that keeps the
/// number readable, and at most two decimals.
export function formatBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }

  const decimals = unit === 0 || value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${Number(value.toFixed(decimals))} ${units[unit]}`;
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
