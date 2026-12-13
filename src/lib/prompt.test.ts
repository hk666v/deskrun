import { describe, expect, it } from "vitest";
import { hasPlaceholder, needsLaunchPrompt } from "./prompt";
import type { LaunchItem } from "../types";

function item(overrides: Partial<LaunchItem> = {}): LaunchItem {
  return {
    id: "x",
    name: "x",
    kind: "exe",
    target: "C:\\tools\\x.exe",
    command: null,
    note: null,
    fixedArgs: null,
    runtimeArgs: null,
    workingDir: null,
    keepOpen: false,
    runAsAdmin: false,
    isFavorite: false,
    launchCount: 0,
    lastLaunchedAt: null,
    groupId: null,
    iconSource: "auto",
    iconPath: null,
    sortOrder: 0,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("hasPlaceholder", () => {
  it("reads both spellings, and nothing else", () => {
    expect(hasPlaceholder("https://x.test/?q={q}")).toBe(true);
    expect(hasPlaceholder("nuclei -u {query}")).toBe(true);
    expect(hasPlaceholder("https://x.test/")).toBe(false);
    expect(hasPlaceholder(null)).toBe(false);
    expect(hasPlaceholder(undefined)).toBe(false);
  });
});

describe("needsLaunchPrompt", () => {
  it("is true when the item says so", () => {
    expect(needsLaunchPrompt(item({ promptForArgs: true }))).toBe(true);
  });

  it("is true for a template in the target or the command", () => {
    expect(needsLaunchPrompt(item({ kind: "url", target: "https://x.test/?q={q}" }))).toBe(true);
    expect(
      needsLaunchPrompt(item({ kind: "command", command: "nuclei -u {q}", target: "nuclei" })),
    ).toBe(true);
  });

  it("is true for a template in a scenario step", () => {
    expect(
      needsLaunchPrompt(
        item({
          kind: "scenario",
          target: "",
          steps: [{ kind: "url", target: "https://x.test/?q={q}" }],
        }),
      ),
    ).toBe(true);
  });

  it("is false for an ordinary item", () => {
    expect(needsLaunchPrompt(item())).toBe(false);
    expect(needsLaunchPrompt(item({ kind: "command", command: "nuclei", target: "nuclei" }))).toBe(
      false,
    );
  });
});
