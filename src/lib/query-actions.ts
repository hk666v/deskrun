import { openUrl } from "@tauri-apps/plugin-opener";
import { copyText } from "./clipboard";
import { t } from "./i18n";

/// What the launcher offers when the query matches no item. Typing something and
/// pressing Enter should never be a dead end.
export interface QueryAction {
  id: string;
  kind: "url" | "calc" | "web";
  label: string;
  detail: string;
  /// Shown once the action has run.
  done: string;
  run: () => Promise<void>;
}

/// Extensions that look like a top-level domain but are not one. Without this,
/// searching for `config.json` offers to open a website.
const NOT_A_TLD = new Set([
  "bat", "cfg", "dll", "exe", "gif", "go", "ini", "jpeg", "jpg", "js", "json",
  "lnk", "log", "md", "pdf", "png", "ps1", "py", "rs", "sh", "sql", "sys",
  "toml", "ts", "txt", "yaml", "yml", "zip",
]);

const DOMAIN_PATTERN = /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+([a-z]{2,24})(?::\d{1,5})?(?:\/\S*)?$/i;
const LOCALHOST_PATTERN = /^localhost(?::\d{1,5})?(?:\/\S*)?$/i;
const SCHEME_PATTERN = /^(?:https?|mailto|tel):\S+$/i;

/// Something worth handing to the browser: an explicit scheme, `localhost:port`,
/// or a bare domain.
export function resolveUrl(term: string): string | null {
  const text = term.trim();
  if (text.includes(" ")) {
    return null;
  }

  if (SCHEME_PATTERN.test(text)) {
    return text;
  }

  if (LOCALHOST_PATTERN.test(text)) {
    // Browsers treat a bare `localhost:8080` as a search, so be explicit.
    return `http://${text}`;
  }

  const domain = DOMAIN_PATTERN.exec(text);
  if (domain && !NOT_A_TLD.has(domain[2].toLowerCase())) {
    return `https://${text}`;
  }

  return null;
}

export function searchUrl(term: string) {
  return `https://www.bing.com/search?q=${encodeURIComponent(term.trim())}`;
}

/* ---------------------------------------------------------------------------
   Arithmetic
   ---------------------------------------------------------------------------
   A launcher has no business evaluating anything it was handed, so this is a
   small grammar rather than `eval`: numbers, the four operators, a power, a
   percentage and parentheses. Anything else is not an expression. */

const MAX_EXPRESSION_LENGTH = 64;

type Token =
  | { type: "number"; value: number }
  | { type: "operator"; value: "+" | "-" | "*" | "/" | "^" | "%" }
  | { type: "paren"; value: "(" | ")" };

function tokenize(text: string): Token[] | null {
  const tokens: Token[] = [];
  let index = 0;

  while (index < text.length) {
    const character = text[index];

    if (character === " ") {
      index += 1;
      continue;
    }

    if (character === "(" || character === ")") {
      tokens.push({ type: "paren", value: character });
      index += 1;
      continue;
    }

    if ("+-*/^%".includes(character)) {
      tokens.push({
        type: "operator",
        value: character as Extract<Token, { type: "operator" }>["value"],
      });
      index += 1;
      continue;
    }

    const number = /^\d+(?:\.\d+)?/.exec(text.slice(index));
    if (!number) {
      return null;
    }

    const value = Number(number[0]);
    if (!Number.isFinite(value)) {
      return null;
    }
    tokens.push({ type: "number", value });
    index += number[0].length;
  }

  return tokens.length > 0 ? tokens : null;
}

/// Evaluates an arithmetic expression, or answers null when the text is not
/// one. `15%` is fifteen percent, and `15% of 200` is thirty.
export function evaluateExpression(term: string): number | null {
  const text = term.trim();
  if (text.length === 0 || text.length > MAX_EXPRESSION_LENGTH) {
    return null;
  }

  const of = /^(.+?)\s+of\s+(.+)$/i.exec(text);
  if (of) {
    const left = evaluateExpression(of[1]);
    const right = evaluateExpression(of[2]);
    return left === null || right === null ? null : left * right;
  }

  const tokens = tokenize(text);
  if (!tokens) {
    return null;
  }

  let position = 0;
  const peek = () => tokens[position];
  const take = () => tokens[position++];

  const parseExpression = (): number | null => {
    let value = parseTerm();
    if (value === null) {
      return null;
    }

    while (true) {
      const token = peek();
      if (!token || token.type !== "operator" || (token.value !== "+" && token.value !== "-")) {
        return value;
      }
      take();
      const right = parseTerm();
      if (right === null) {
        return null;
      }
      value = token.value === "+" ? value + right : value - right;
    }
  };

  const parseTerm = (): number | null => {
    let value = parsePower();
    if (value === null) {
      return null;
    }

    while (true) {
      const token = peek();
      if (
        !token ||
        token.type !== "operator" ||
        (token.value !== "*" && token.value !== "/" && token.value !== "%")
      ) {
        return value;
      }
      take();
      const right = parsePower();
      if (right === null || (token.value === "/" && right === 0) || (token.value === "%" && right === 0)) {
        return null;
      }
      value =
        token.value === "*" ? value * right : token.value === "/" ? value / right : value % right;
    }
  };

  const parsePower = (): number | null => {
    const base = parseUnary();
    if (base === null) {
      return null;
    }

    const token = peek();
    if (token && token.type === "operator" && token.value === "^") {
      take();
      const exponent = parsePower();
      return exponent === null ? null : base ** exponent;
    }

    return base;
  };

  const parseUnary = (): number | null => {
    const token = peek();
    if (token && token.type === "operator" && (token.value === "+" || token.value === "-")) {
      take();
      const value = parseUnary();
      return value === null ? null : token.value === "-" ? -value : value;
    }

    return parsePrimary();
  };

  const parsePrimary = (): number | null => {
    const token = take();
    if (!token) {
      return null;
    }

    let value: number;
    if (token.type === "number") {
      value = token.value;
    } else if (token.type === "paren" && token.value === "(") {
      const inner = parseExpression();
      if (inner === null) {
        return null;
      }
      const closing = take();
      if (!closing || closing.type !== "paren" || closing.value !== ")") {
        return null;
      }
      value = inner;
    } else {
      return null;
    }

    // A trailing percent is "of a hundred", which is what a person typing
    // `200*15%` means.
    const next = peek();
    if (next && next.type === "operator" && next.value === "%") {
      take();
      value /= 100;
    }

    return value;
  };

  const result = parseExpression();
  if (result === null || position !== tokens.length || !Number.isFinite(result)) {
    return null;
  }

  return result;
}

/* ---------------------------------------------------------------------------
   Units
   --------------------------------------------------------------------------- */

interface UnitFamily {
  /// How many base units one of this unit is worth.
  factors: Record<string, number>;
}

const LENGTH: UnitFamily = {
  factors: {
    mm: 0.001, cm: 0.01, m: 1, km: 1000,
    in: 0.0254, ft: 0.3048, yd: 0.9144, mi: 1609.344,
  },
};

const MASS: UnitFamily = {
  factors: { mg: 0.001, g: 1, kg: 1000, t: 1_000_000, oz: 28.349523125, lb: 453.59237 },
};

/// Decimal units, the ones storage vendors and file managers use.
const DATA: UnitFamily = {
  factors: {
    b: 1, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12, pb: 1e15,
  },
};

const TIME: UnitFamily = {
  factors: { ms: 0.001, s: 1, min: 60, h: 3600, d: 86400, w: 604800 },
};

const FAMILIES = [LENGTH, MASS, DATA, TIME];

const CONVERSION_PATTERN =
  /^([-+]?\d+(?:\.\d+)?)\s*([a-z]+)\s*(?:to|in|as)\s*([a-z]+)$/i;

export interface Conversion {
  amount: string;
  from: string;
  to: string;
  value: string;
}

function convertTemperature(amount: number, from: string, to: string): number | null {
  const toCelsius = (value: number, unit: string) =>
    unit === "c" ? value : unit === "f" ? ((value - 32) * 5) / 9 : value - 273.15;
  const fromCelsius = (value: number, unit: string) =>
    unit === "c" ? value : unit === "f" ? (value * 9) / 5 + 32 : value + 273.15;

  const celsius = toCelsius(amount, from);
  return Number.isFinite(celsius) ? fromCelsius(celsius, to) : null;
}

/// Reads `10 km to mi`, `100 f in c`, `2gb as mb`. Only units of the same
/// family convert; anything else is an ordinary search.
export function convertUnits(term: string): Conversion | null {
  const match = CONVERSION_PATTERN.exec(term.trim());
  if (!match) {
    return null;
  }

  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) {
    return null;
  }

  const from = match[2].toLowerCase();
  const to = match[3].toLowerCase();

  let value: number | null = null;
  if (["c", "f", "k"].includes(from) && ["c", "f", "k"].includes(to)) {
    value = convertTemperature(amount, from, to);
  } else {
    for (const family of FAMILIES) {
      const fromFactor = family.factors[from];
      const toFactor = family.factors[to];
      if (fromFactor !== undefined && toFactor !== undefined) {
        value = (amount * fromFactor) / toFactor;
        break;
      }
    }
  }

  if (value === null || !Number.isFinite(value)) {
    return null;
  }

  return { amount: match[1], from, to, value: formatNumber(value) };
}

/// A number a person would read: no exponent, no trailing zeros, and no more
/// precision than a double has to give.
export function formatNumber(value: number): string {
  if (Number.isInteger(value) && Math.abs(value) < 1e15) {
    return value.toString();
  }

  const rounded = Number(value.toPrecision(12));
  return rounded.toString();
}

export interface Calculation {
  value: string;
  /// What the row says under the result: the conversion it came from, or the
  /// plain "press Enter to copy".
  detail: string;
}

export function readCalculation(term: string): Calculation | null {
  const text = term.trim();
  if (text.length === 0) {
    return null;
  }

  const conversion = convertUnits(text);
  if (conversion) {
    return {
      value: conversion.value,
      detail: `${conversion.amount} ${conversion.from} → ${conversion.to}`,
    };
  }

  // A bare number is not a calculation: offering to copy back what was just
  // typed is noise, and the base conversion it used to sit next to is gone.
  if (/^[-+]?\d+(?:\.\d+)?$/.test(text)) {
    return null;
  }

  const result = evaluateExpression(text);
  if (result === null) {
    return null;
  }

  return { value: formatNumber(result), detail: t("query.calcDetail") };
}

export function buildQueryActions(term: string): QueryAction[] {
  const text = term.trim();
  if (text.length === 0) {
    return [];
  }

  const actions: QueryAction[] = [];

  const url = resolveUrl(text);
  if (url) {
    actions.push({
      id: "open-url",
      kind: "url",
      label: t("query.openUrl", { url }),
      detail: t("query.openUrlDetail"),
      done: t("query.openedUrl", { url }),
      run: () => openUrl(url),
    });
  }

  const calculation = readCalculation(text);
  if (calculation) {
    actions.push({
      id: "calculate",
      kind: "calc",
      label: t("query.copyResult", { value: calculation.value }),
      detail: calculation.detail,
      done: t("query.copiedResult", { value: calculation.value }),
      run: () => copyText(calculation.value),
    });
  }

  actions.push({
    id: "web-search",
    kind: "web",
    label: t("query.webSearch", { query: text }),
    detail: t("query.webSearchDetail"),
    done: t("query.webSearched", { query: text }),
    run: () => openUrl(searchUrl(text)),
  });

  return actions;
}
