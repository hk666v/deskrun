import { describe, expect, it } from "vitest";
import { resolveTheme } from "./theme";

describe("resolveTheme", () => {
  it("is the chosen theme when nothing follows the system", () => {
    expect(resolveTheme("swiss", false, true)).toBe("swiss");
    expect(resolveTheme("fluent", false, false)).toBe("fluent");
    expect(resolveTheme("light", false, false)).toBe("light");
  });

  it("swaps in the light theme while Windows is light", () => {
    expect(resolveTheme("fluent", true, true)).toBe("light");
    expect(resolveTheme("swiss", true, true)).toBe("light");
    expect(resolveTheme("light", true, true)).toBe("light");
  });

  it("goes back to the chosen theme when Windows is dark", () => {
    expect(resolveTheme("fluent", true, false)).toBe("fluent");
    expect(resolveTheme("swiss", true, false)).toBe("swiss");
    // A chosen light theme has no dark half to go back to.
    expect(resolveTheme("light", true, false)).toBe("instrument");
  });
});
