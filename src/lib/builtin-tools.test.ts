import { describe, expect, it } from "vitest";
import { arrowStep, filterTools, gridColumnCount, steppedHighlight } from "./builtin-tools";
import type { BuiltinTool } from "../types";

function tool(id: string, name: string, command: string): BuiltinTool {
  return { id, name, command, keepOpen: false, runAsAdmin: false };
}

const tools = [
  tool("taskmgr", "Task Manager", "taskmgr"),
  tool("devmgmt", "Device Manager", "mmc devmgmt.msc"),
  tool("ipconfig", "IP Configuration", "ipconfig /all"),
];

describe("filterTools", () => {
  it("keeps every tool for an empty or blank filter", () => {
    expect(filterTools(tools, "")).toHaveLength(3);
    expect(filterTools(tools, "   ")).toHaveLength(3);
  });

  it("matches the command as well as the name", () => {
    expect(filterTools(tools, "devmgmt").map((entry) => entry.id)).toEqual(["devmgmt"]);
    expect(filterTools(tools, "mmc").map((entry) => entry.id)).toEqual(["devmgmt"]);
  });

  it("matches the localised name when one is given", () => {
    const label = (entry: BuiltinTool) => (entry.id === "taskmgr" ? "任务管理器" : entry.name);
    expect(filterTools(tools, "任务", label).map((entry) => entry.id)).toEqual(["taskmgr"]);
    // The backend's English name still finds it.
    expect(filterTools(tools, "task manager", label).map((entry) => entry.id)).toEqual(["taskmgr"]);
  });

  it("ignores case and the spaces around what was typed", () => {
    // The spaces around a term are dropped; the ones inside it are part of it.
    expect(filterTools(tools, "  IP  ").map((entry) => entry.id)).toEqual(["ipconfig"]);
    expect(filterTools(tools, "i p").map((entry) => entry.id)).toEqual([]);
    expect(filterTools(tools, " ipconfig ").map((entry) => entry.id)).toEqual(["ipconfig"]);
    expect(filterTools(tools, "TASKMGR").map((entry) => entry.id)).toEqual(["taskmgr"]);
  });

  it("answers with nothing for a term no tool has", () => {
    expect(filterTools(tools, "shutdown")).toEqual([]);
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
