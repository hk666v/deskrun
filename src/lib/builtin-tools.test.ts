import { describe, expect, it } from "vitest";
import {
  arrowStep,
  buildPanelRows,
  decidePanelKey,
  driveLabel,
  filterRows,
  formatBytes,
  gridColumnCount,
  isFirstColumn,
  steppedHighlight,
  type PanelKeyFacts,
} from "./builtin-tools";
import type { BuiltinTool, DriveInfo } from "../types";

function tool(id: string, name: string, command: string, runAsAdmin = false): BuiltinTool {
  return { id, name, command, keepOpen: false, runAsAdmin };
}

function drive(
  id: string,
  overrides: Partial<DriveInfo> = {},
): DriveInfo {
  return {
    id,
    path: `${id}\\`,
    label: "",
    kind: "fixed",
    freeBytes: null,
    totalBytes: null,
    ...overrides,
  };
}

const tools = [
  tool("taskmgr", "Task Manager", "taskmgr"),
  tool("devmgmt", "Device Manager", "mmc devmgmt.msc", true),
  tool("ipconfig", "IP Configuration", "ipconfig /all"),
];

describe("buildPanelRows", () => {
  it("puts the drives before the tools", () => {
    const rows = buildPanelRows([drive("D:")], tools);
    expect(rows.map((row) => row.kind)).toEqual(["drive", "tool", "tool", "tool"]);
    expect(rows[0].id).toBe("drive:D:");
    expect(rows[1].id).toBe("tool:taskmgr");
  });

  it("is only tools when there is no drive", () => {
    expect(buildPanelRows([], tools).every((row) => row.kind === "tool")).toBe(true);
  });

  it("names a drive by its letter and its volume label", () => {
    expect(driveLabel(drive("D:", { label: "数据" }))).toBe("D: 数据");
    expect(driveLabel(drive("D:"))).toBe("D:");
    // A label that is only spaces is no label.
    expect(driveLabel(drive("D:", { label: "   " }))).toBe("D:");
  });

  it("gives a drive its size, and a share no size at all", () => {
    const [withSize, share] = buildPanelRows(
      [
        drive("D:", { freeBytes: 120 * 1024 ** 3, totalBytes: 931 * 1024 ** 3 }),
        drive("Z:", { kind: "network", label: "share" }),
      ],
      [],
    );
    expect(withSize.detail).toBe("120 GB free of 931 GB");
    expect(withSize.badge).toBe("");
    expect(share.detail).toBe("");
    expect(share.badge).toBe("Network");
  });

  it("marks the drives that are not the machine's own", () => {
    const rows = buildPanelRows(
      [drive("E:", { kind: "removable" }), drive("F:", { kind: "optical" })],
      [],
    );
    expect(rows.map((row) => row.badge)).toEqual(["Removable", "Optical"]);
  });

  it("gives a tool its command and says when it needs an administrator", () => {
    const rows = buildPanelRows([], tools);
    expect(rows[0].detail).toBe("taskmgr");
    expect(rows[0].badge).toBe("");
    expect(rows[1].badge).toBe("Administrator");
  });
});

describe("filterRows", () => {
  const rows = buildPanelRows([drive("D:", { label: "数据" })], tools);

  it("keeps every row for an empty or blank filter", () => {
    expect(filterRows(rows, "")).toHaveLength(4);
    expect(filterRows(rows, "   ")).toHaveLength(4);
  });

  it("matches a tool's command as well as its name", () => {
    expect(filterRows(rows, "devmgmt").map((row) => row.id)).toEqual(["tool:devmgmt"]);
    expect(filterRows(rows, "mmc").map((row) => row.id)).toEqual(["tool:devmgmt"]);
  });

  it("matches a drive by its letter, its label or its path", () => {
    expect(filterRows(rows, "d:").map((row) => row.id)).toEqual(["drive:D:"]);
    expect(filterRows(rows, "数据").map((row) => row.id)).toEqual(["drive:D:"]);
    expect(filterRows(rows, "数据").map((row) => row.id)).not.toContain("tool:taskmgr");
  });

  it("ignores case and the spaces around what was typed", () => {
    // The spaces around a term are dropped; the ones inside it are part of it.
    expect(filterRows(rows, "  IP  ").map((row) => row.id)).toEqual(["tool:ipconfig"]);
    expect(filterRows(rows, "i p")).toEqual([]);
    expect(filterRows(rows, " ipconfig ").map((row) => row.id)).toEqual(["tool:ipconfig"]);
    expect(filterRows(rows, "TASKMGR").map((row) => row.id)).toEqual(["tool:taskmgr"]);
  });

  it("answers with nothing for a term nothing has", () => {
    expect(filterRows(rows, "shutdown")).toEqual([]);
  });

  it("is not a filter language: tag: is just text nobody has", () => {
    expect(filterRows(rows, "tag:recon")).toEqual([]);
  });
});

describe("formatBytes", () => {
  it("uses the largest unit that keeps the number readable", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(120 * 1024 ** 3)).toBe("120 GB");
    expect(formatBytes(1.5 * 1024 ** 4)).toBe("1.5 TB");
  });

  it("keeps two decimals only where they say something", () => {
    expect(formatBytes(1024 * 1.25)).toBe("1.25 KB");
    expect(formatBytes(1024 * 12.5)).toBe("12.5 KB");
    expect(formatBytes(1024 * 125.5)).toBe("126 KB");
  });
});

function facts(overrides: Partial<PanelKeyFacts> = {}): PanelKeyFacts {
  return {
    key: "",
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    caret: { start: 0, end: 0, length: 0 },
    columns: 3,
    highlight: 0,
    count: 7,
    hasFilter: false,
    ...overrides,
  };
}

describe("decidePanelKey", () => {
  it("opens the highlighted row on Enter", () => {
    expect(decidePanelKey(facts({ key: "Enter" }))).toEqual({ type: "open" });
  });

  it("gives the filter back before it gives the keyboard back", () => {
    expect(decidePanelKey(facts({ key: "Escape", hasFilter: true }))).toEqual({
      type: "clear-filter",
    });
    expect(decidePanelKey(facts({ key: "Escape" }))).toEqual({ type: "leave" });
  });

  it("walks with Tab and Shift+Tab, as the rest of the launcher does", () => {
    expect(decidePanelKey(facts({ key: "Tab" }))).toEqual({ type: "move", delta: 1 });
    expect(decidePanelKey(facts({ key: "Tab", shiftKey: true }))).toEqual({
      type: "move",
      delta: -1,
    });
    // A Tab with a modifier is the browser's, not the panel's.
    expect(decidePanelKey(facts({ key: "Tab", ctrlKey: true }))).toEqual({ type: "ignore" });
  });

  it("jumps a whole row with up and down", () => {
    expect(decidePanelKey(facts({ key: "ArrowDown" }))).toEqual({ type: "move", delta: 3 });
    expect(decidePanelKey(facts({ key: "ArrowUp" }))).toEqual({ type: "move", delta: -3 });
  });

  it("lets the caret keep an arrow while it has text to move over", () => {
    const middle = { start: 1, end: 1, length: 3 };
    expect(decidePanelKey(facts({ key: "ArrowLeft", caret: middle, highlight: 1 }))).toEqual({
      type: "ignore",
    });
    expect(decidePanelKey(facts({ key: "ArrowRight", caret: middle, highlight: 1 }))).toEqual({
      type: "ignore",
    });
    // A selection is up, so the key is the caret's either way.
    expect(
      decidePanelKey(facts({ key: "ArrowLeft", caret: { start: 1, end: 3, length: 3 } })),
    ).toEqual({ type: "ignore" });
  });

  it("walks along the row once the caret is at that end of the filter", () => {
    const atStart = { start: 0, end: 0, length: 3 };
    const atEnd = { start: 3, end: 3, length: 3 };
    // At the start there is nothing to the left of the caret, so left is the
    // panel's — and right is still the caret's.
    expect(decidePanelKey(facts({ key: "ArrowLeft", caret: atStart, highlight: 2 }))).toEqual({
      type: "move",
      delta: -1,
    });
    expect(decidePanelKey(facts({ key: "ArrowRight", caret: atStart, highlight: 2 }))).toEqual({
      type: "ignore",
    });
    // At the end it is the other way round.
    expect(decidePanelKey(facts({ key: "ArrowRight", caret: atEnd, highlight: 1 }))).toEqual({
      type: "move",
      delta: 1,
    });
    expect(decidePanelKey(facts({ key: "ArrowLeft", caret: atEnd, highlight: 1 }))).toEqual({
      type: "ignore",
    });
    // An empty filter owns neither.
    expect(decidePanelKey(facts({ key: "ArrowRight", highlight: 1 }))).toEqual({
      type: "move",
      delta: 1,
    });
  });

  it("leaves for the column on a left arrow from the first column", () => {
    expect(decidePanelKey(facts({ key: "ArrowLeft", highlight: 0 }))).toEqual({ type: "leave" });
    expect(decidePanelKey(facts({ key: "ArrowLeft", highlight: 3 }))).toEqual({ type: "leave" });
    // Not from anywhere else, whatever the filter holds.
    expect(decidePanelKey(facts({ key: "ArrowLeft", highlight: 1 }))).toEqual({
      type: "move",
      delta: -1,
    });
    expect(decidePanelKey(facts({ key: "ArrowLeft", highlight: 4, hasFilter: true }))).toEqual({
      type: "move",
      delta: -1,
    });
  });

  it("ignores a key that is not its own", () => {
    expect(decidePanelKey(facts({ key: "a" }))).toEqual({ type: "ignore" });
    expect(decidePanelKey(facts({ key: "F5" }))).toEqual({ type: "ignore" });
  });
});

describe("isFirstColumn", () => {
  it("is the leftmost column of each row", () => {
    expect(isFirstColumn(0, 3)).toBe(true);
    expect(isFirstColumn(3, 3)).toBe(true);
    expect(isFirstColumn(6, 3)).toBe(true);
    expect(isFirstColumn(1, 3)).toBe(false);
    expect(isFirstColumn(5, 3)).toBe(false);
  });

  it("reads a grid that is not laid out as a single column, where every row is the first", () => {
    expect(isFirstColumn(0, 0)).toBe(true);
    expect(isFirstColumn(2, Number.NaN)).toBe(true);
    expect(isFirstColumn(2, 1)).toBe(true);
  });
});

describe("arrowStep", () => {
  it("walks along the row with left and right", () => {
    expect(arrowStep("ArrowLeft", 3)).toBe(-1);
    expect(arrowStep("ArrowRight", 3)).toBe(1);
  });

  it("jumps a whole row with up and down", () => {
    expect(arrowStep("ArrowUp", 3)).toBe(-3);
    expect(arrowStep("ArrowDown", 3)).toBe(3);
  });

  it("never jumps zero rows, whatever the column count says", () => {
    expect(arrowStep("ArrowDown", 0)).toBe(1);
    expect(arrowStep("ArrowUp", -2)).toBe(-1);
    expect(arrowStep("ArrowDown", Number.NaN)).toBe(1);
    expect(arrowStep("ArrowDown", 2.7)).toBe(2);
  });

  it("answers null for a key the panel does not own", () => {
    expect(arrowStep("Enter", 3)).toBeNull();
    expect(arrowStep("a", 3)).toBeNull();
  });
});

describe("gridColumnCount", () => {
  it("counts the tracks of a resolved template", () => {
    expect(gridColumnCount("210px 210px 210px")).toBe(3);
    expect(gridColumnCount("  1fr  ")).toBe(1);
  });

  it("reads a grid that is not laid out as a single column", () => {
    expect(gridColumnCount("none")).toBe(1);
    expect(gridColumnCount("")).toBe(1);
    expect(gridColumnCount("   ")).toBe(1);
  });
});

describe("steppedHighlight", () => {
  it("stops at both ends instead of wrapping", () => {
    expect(steppedHighlight(0, 3, 1)).toBe(1);
    expect(steppedHighlight(2, 3, 1)).toBe(2);
    expect(steppedHighlight(0, 3, -1)).toBe(0);
  });

  it("stays on the first row when there is nothing to walk", () => {
    expect(steppedHighlight(0, 0, 1)).toBe(0);
    expect(steppedHighlight(4, 0, -1)).toBe(0);
  });

  it("pulls a highlight that points past the end back onto the list", () => {
    expect(steppedHighlight(9, 3, 0)).toBe(2);
  });
});
