import { describe, expect, it } from "vitest";
import {
  buildQueryActions,
  convertUnits,
  evaluateExpression,
  formatNumber,
  readCalculation,
  resolveUrl,
  searchUrl,
} from "./query-actions";

describe("evaluateExpression", () => {
  it("applies precedence and parentheses", () => {
    expect(evaluateExpression("2+2*3")).toBe(8);
    expect(evaluateExpression("(2+2)*3")).toBe(12);
    expect(evaluateExpression("2^10")).toBe(1024);
    expect(evaluateExpression("2^3^2")).toBe(512);
  });

  it("reads a unary minus and a decimal point", () => {
    expect(evaluateExpression("-3+5")).toBe(2);
    expect(evaluateExpression("1.5*2")).toBe(3);
    expect(evaluateExpression("-(2+3)")).toBe(-5);
  });

  it("reads a trailing percent as a hundredth", () => {
    expect(evaluateExpression("15%")).toBe(0.15);
    expect(evaluateExpression("200*15%")).toBe(30);
    expect(evaluateExpression("15% of 200")).toBe(30);
  });

  it("refuses anything that is not arithmetic", () => {
    for (const term of ["nuclei", "2 +", "(2+3", "2 3", "2**3", "alert(1)", "", "0x1f"]) {
      expect(evaluateExpression(term)).toBeNull();
    }
  });

  it("refuses division by zero rather than answering Infinity", () => {
    expect(evaluateExpression("1/0")).toBeNull();
    expect(evaluateExpression("1%0")).toBeNull();
  });

  it("refuses input too long to be a sum somebody typed", () => {
    expect(evaluateExpression("1+".repeat(40) + "1")).toBeNull();
  });
});

describe("convertUnits", () => {
  it("converts within a family", () => {
    expect(convertUnits("10 km to mi")?.value).toBe("6.21371192237");
    expect(convertUnits("1 kg in g")?.value).toBe("1000");
    expect(convertUnits("2gb as mb")?.value).toBe("2000");
    expect(convertUnits("90 min to h")?.value).toBe("1.5");
  });

  it("converts temperatures through Celsius", () => {
    expect(convertUnits("100 f to c")?.value).toBe("37.7777777778");
    expect(convertUnits("0 c to f")?.value).toBe("32");
    expect(convertUnits("300 k to c")?.value).toBe("26.85");
  });

  it("refuses units that do not belong together", () => {
    expect(convertUnits("10 km to kg")).toBeNull();
    expect(convertUnits("10 km")).toBeNull();
    expect(convertUnits("km to mi")).toBeNull();
  });
});

describe("formatNumber", () => {
  it("drops the noise a double carries", () => {
    expect(formatNumber(0.1 + 0.2)).toBe("0.3");
    expect(formatNumber(1024)).toBe("1024");
  });
});

describe("readCalculation", () => {
  it("answers a sum", () => {
    expect(readCalculation("2+2")?.value).toBe("4");
  });

  it("answers a conversion and says what it converted", () => {
    const calculation = readCalculation("10 km to mi");
    expect(calculation?.value).toBe("6.21371192237");
    expect(calculation?.detail).toBe("10 km → mi");
  });

  it("is not a number reader any more", () => {
    // The base conversion is gone on purpose: a bare number is just a search.
    expect(readCalculation("0x1f")).toBeNull();
    expect(readCalculation("255")).toBeNull();
  });
});

describe("resolveUrl", () => {
  it("keeps an explicit scheme", () => {
    expect(resolveUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(resolveUrl("mailto:me@example.com")).toBe("mailto:me@example.com");
  });

  it("assumes https for a bare domain", () => {
    expect(resolveUrl("docs.projectdiscovery.io")).toBe("https://docs.projectdiscovery.io");
    expect(resolveUrl("example.com:8443")).toBe("https://example.com:8443");
  });

  /// Every browser treats a bare `localhost:8080` as a search term, so the
  /// scheme has to be spelled out.
  it("assumes http for localhost", () => {
    expect(resolveUrl("localhost")).toBe("http://localhost");
    expect(resolveUrl("localhost:1420")).toBe("http://localhost:1420");
  });

  /// Searching for a file must not offer to open a website.
  it("does not mistake a filename for a domain", () => {
    expect(resolveUrl("nuclei.json")).toBeNull();
    expect(resolveUrl("app.exe")).toBeNull();
    expect(resolveUrl("notes.md")).toBeNull();
  });

  it("does not treat a phrase or a bare word as a domain", () => {
    expect(resolveUrl("how to scan")).toBeNull();
    expect(resolveUrl("httpx")).toBeNull();
  });
});

describe("searchUrl", () => {
  it("percent-encodes the term so `&` does not split the query", () => {
    expect(searchUrl("a&b=c")).toContain("q=a%26b%3Dc");
  });
});

describe("buildQueryActions", () => {
  it("offers nothing for an empty query", () => {
    expect(buildQueryActions("   ")).toEqual([]);
  });

  it("always offers a web search last", () => {
    const actions = buildQueryActions("nuclei poc");
    expect(actions).toHaveLength(1);
    expect(actions[0].kind).toBe("web");
  });

  /// The first row is what Enter runs, so the most specific offer has to be on
  /// top.
  it("puts the URL above the web search", () => {
    expect(buildQueryActions("example.com").map((action) => action.kind)).toEqual([
      "url",
      "web",
    ]);
  });

  it("offers a calculation alongside the web search", () => {
    const actions = buildQueryActions("2+2");
    expect(actions.map((action) => action.kind)).toEqual(["calc", "web"]);
    expect(actions[0].label).toBe("Copy 4");
  });

  it("no longer offers a base conversion", () => {
    expect(buildQueryActions("0x1f").map((action) => action.kind)).toEqual(["web"]);
  });
});
