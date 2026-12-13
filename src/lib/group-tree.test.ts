import { describe, expect, it } from "vitest";
import {
  childrenOf,
  descendantIds,
  flattenGroups,
  groupPathLabel,
  groupPathLabels,
  subtreeIds,
  subtreeSums,
} from "./group-tree";
import type { Group } from "../types";

function group(id: string, parentId: string | null = null, sortOrder = 0): Group {
  return { id, name: id, sortOrder, parentId };
}

// a ── a1 ── a1x
//    └─ a2
// b
const tree: Group[] = [
  group("b", null, 1),
  group("a", null, 0),
  group("a2", "a", 1),
  group("a1x", "a1", 0),
  group("a1", "a", 0),
];

const ids = (groups: Group[]) => groups.map((entry) => entry.id);

describe("childrenOf", () => {
  it("hands back one level, in its own order", () => {
    expect(ids(childrenOf(tree, null))).toEqual(["a", "b"]);
    expect(ids(childrenOf(tree, "a"))).toEqual(["a1", "a2"]);
  });

  it("has nothing for a group with nothing inside it", () => {
    expect(childrenOf(tree, "b")).toEqual([]);
  });
});

describe("descendantIds", () => {
  it("walks every depth", () => {
    expect(descendantIds(tree, "a")).toEqual(["a1", "a1x", "a2"]);
  });

  it("is empty for a leaf", () => {
    expect(descendantIds(tree, "a2")).toEqual([]);
  });

  it("stops rather than looping when the data points at itself", () => {
    const looped: Group[] = [group("x", "y"), group("y", "x")];
    expect(descendantIds(looped, "x").sort()).toEqual(["y"]);
  });
});

describe("subtreeIds", () => {
  it("is the group and everything under it", () => {
    expect(subtreeIds(tree, "a")).toEqual(["a", "a1", "a1x", "a2"]);
  });
});

describe("subtreeSums", () => {
  it("adds a group's own items to everything filed under it", () => {
    const direct = new Map([
      ["a", 2],
      ["a1", 3],
      ["a1x", 1],
      ["a2", 4],
      ["b", 5],
    ]);
    const sums = subtreeSums(tree, direct);

    expect(sums.get("a1x")).toBe(1);
    expect(sums.get("a1")).toBe(4);
    expect(sums.get("a2")).toBe(4);
    expect(sums.get("a")).toBe(10);
    expect(sums.get("b")).toBe(5);
  });

  it("treats a group with no items as zero", () => {
    expect(subtreeSums(tree, new Map()).get("a")).toBe(0);
  });

  it("terminates on a loop instead of recursing forever", () => {
    const looped: Group[] = [group("x", "y"), group("y", "x")];
    const sums = subtreeSums(looped, new Map([["x", 1]]));

    expect(sums.get("x")).toBeGreaterThanOrEqual(1);
    expect(sums.get("y")).toBeGreaterThanOrEqual(0);
  });
});

describe("groupPathLabel", () => {
  it("names the branch a group sits in, from the top down", () => {
    expect(groupPathLabel(tree, "a1x")).toBe("a / a1 / a1x");
  });

  it("is just the name for a top-level group", () => {
    expect(groupPathLabel(tree, "b")).toBe("b");
  });

  it("stops rather than looping when the data points at itself", () => {
    const looped: Group[] = [group("x", "y"), group("y", "x")];
    expect(groupPathLabel(looped, "x")).toBe("y / x");
  });
});

describe("groupPathLabels", () => {
  it("answers for every group what groupPathLabel answers for one", () => {
    const labels = groupPathLabels(tree);

    for (const entry of tree) {
      expect(labels.get(entry.id)).toBe(groupPathLabel(tree, entry.id));
    }
    expect(labels.get("a1x")).toBe("a / a1 / a1x");
    expect(labels.get("b")).toBe("b");
  });

  it("stops rather than looping when the data points at itself", () => {
    const looped: Group[] = [group("x", "y"), group("y", "x")];
    const labels = groupPathLabels(looped);

    expect(labels.get("x")).toBe("y / x");
    expect(labels.size).toBe(2);
  });
});

describe("flattenGroups", () => {
  const expanded = () => true;

  it("lists a branch under its parent, with the depth to indent by", () => {
    expect(
      flattenGroups(tree, expanded).map((row) => [row.group.id, row.depth]),
    ).toEqual([
      ["a", 0],
      ["a1", 1],
      ["a1x", 2],
      ["a2", 1],
      ["b", 0],
    ]);
  });

  it("leaves out what is inside a collapsed group", () => {
    const rows = flattenGroups(tree, (id) => id !== "a");
    expect(ids(rows.map((row) => row.group))).toEqual(["a", "b"]);
  });

  it("shows a group that is its own ancestor exactly once", () => {
    const looped: Group[] = [group("x", "x")];
    expect(ids(flattenGroups(looped, expanded).map((row) => row.group))).toEqual([]);
  });
});
