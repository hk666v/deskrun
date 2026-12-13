import { pinyin } from "pinyin-pro";
import type { LaunchItem } from "../types";
import { hasBeenLaunched } from "./item-order";

export interface SearchIndexEntry {
  id: string;
  normalizedName: string;
  normalizedNote: string;
  normalizedAlias: string;
  normalizedTags: string;
  normalizedCombined: string;
  pinyinFullName: string;
  pinyinInitialsName: string;
  pinyinFullAlias: string;
  pinyinInitialsAlias: string;
  pinyinFullCombined: string;
  pinyinInitialsCombined: string;
  /**
   * What pinned, recent and frequent add to a match. Worked out when the
   * entry is built: it used to be recomputed for every match on every
   * keystroke, `new Date` and `Date.now()` included.
   */
  preferenceBonus: number;
}

const SEARCH_NOISE = /[\s`~!@#$%^&*()+=\[\]{}|\\:;"'<>,.?/\-]+/g;

export function normalizeSearchValue(value: string) {
  return value.toLowerCase().replace(SEARCH_NOISE, "");
}

export function buildSearchIndexEntry(item: LaunchItem): SearchIndexEntry {
  const note = item.note ?? "";
  const alias = item.alias ?? "";
  const tags = (item.tags ?? []).join(" ");
  const joined = [item.name, alias, note, tags].filter(Boolean).join(" ");

  return {
    id: item.id,
    normalizedName: normalizeSearchValue(item.name),
    normalizedNote: normalizeSearchValue(note),
    normalizedAlias: normalizeSearchValue(alias),
    normalizedTags: normalizeSearchValue(tags),
    normalizedCombined: normalizeSearchValue(joined),
    pinyinFullName: toFullPinyin(item.name),
    pinyinInitialsName: toInitialPinyin(item.name),
    pinyinFullAlias: alias ? toFullPinyin(alias) : "",
    pinyinInitialsAlias: alias ? toInitialPinyin(alias) : "",
    pinyinFullCombined: toFullPinyin(joined),
    pinyinInitialsCombined: toInitialPinyin(joined),
    preferenceBonus: preferenceBonus(item),
  };
}

export function matchesSearch(entry: SearchIndexEntry, query: string) {
  const normalizedQuery = normalizeSearchValue(query);
  if (!normalizedQuery) {
    return true;
  }

  return calculateNormalizedSearchScore(entry, null, normalizedQuery) > 0;
}

/// Which band a result belongs to: what the user pinned, then what they have
/// actually run, then everything else.
///
/// A search reaches across every view, so without this the items that are used
/// every day would be scattered among rows that happen to match on a note.
export function searchBand(item: LaunchItem) {
  if (item.isFavorite) {
    return 0;
  }
  if (hasBeenLaunched(item)) {
    return 1;
  }
  return 2;
}

/// Orders what a query matched, and hands each item back once.
///
/// The dedupe is not decoration: an item can be reached from more than one
/// place — it is pinned *and* it has been run, it lives in a group *and* it is
/// in the library — and the same row twice in a result list reads as a bug.
export function rankSearchResults<T extends { item: LaunchItem; score: number }>(
  entries: T[],
): T[] {
  const seen = new Set<string>();
  const unique: T[] = [];

  for (const entry of entries) {
    if (seen.has(entry.item.id)) {
      continue;
    }
    seen.add(entry.item.id);
    unique.push(entry);
  }

  return unique.sort(
    (left, right) =>
      searchBand(left.item) - searchBand(right.item) || right.score - left.score,
  );
}

export function calculateSearchScore(
  entry: SearchIndexEntry,
  item: LaunchItem | null,
  query: string,
) {
  return calculateNormalizedSearchScore(entry, item, normalizeSearchValue(query));
}

/// The same score, for callers that already normalized the query once for a
/// whole list. Normalizing per item was the expensive half of a keystroke.
export function calculateNormalizedSearchScore(
  entry: SearchIndexEntry,
  // Kept for the callers that still pass the live item; the bonus now comes
  // from the entry, which is what makes a keystroke cheap.
  _item: LaunchItem | null,
  normalizedQuery: string,
) {
  if (!normalizedQuery) {
    return 0;
  }

  let score = 0;

  score = Math.max(score, matchTier(entry.normalizedName, normalizedQuery, 1600, 1500, 1320));
  score = Math.max(score, matchTier(entry.pinyinFullName, normalizedQuery, 1220, 1160, 1080));
  // An alias is a keyword the user chose for this item, so it outranks the
  // free-form note but never the name itself.
  score = Math.max(score, matchTier(entry.normalizedAlias, normalizedQuery, 1480, 1400, 1330));
  // A tag is a label the user chose for this item, so it ranks just under the
  // alias and well above the free-form note.
  score = Math.max(score, matchTier(entry.normalizedTags, normalizedQuery, 1440, 1360, 1290));
  score = Math.max(score, matchTier(entry.pinyinFullAlias, normalizedQuery, 1120, 1060, 1000));
  score = Math.max(score, matchTier(entry.pinyinInitialsAlias, normalizedQuery, 720, 680, 640));
  score = Math.max(score, matchTier(entry.normalizedNote, normalizedQuery, 980, 920, 860));
  score = Math.max(score, matchTier(entry.pinyinFullCombined, normalizedQuery, 780, 740, 700));
  score = Math.max(score, matchTier(entry.pinyinInitialsName, normalizedQuery, 640, 600, 560));
  score = Math.max(score, matchTier(entry.pinyinInitialsCombined, normalizedQuery, 500, 470, 430));
  score = Math.max(score, matchTier(entry.normalizedCombined, normalizedQuery, 380, 340, 300));

  if (score === 0) {
    return score;
  }

  return score + entry.preferenceBonus;
}

function toFullPinyin(value: string) {
  return normalizeSearchValue(
    pinyin(value, {
      toneType: "none",
      type: "string",
      separator: "",
      nonZh: "consecutive",
      v: true,
    }),
  );
}

function toInitialPinyin(value: string) {
  return normalizeSearchValue(
    pinyin(value, {
      toneType: "none",
      pattern: "first",
      type: "string",
      separator: "",
      nonZh: "consecutive",
      v: true,
    }),
  );
}

function matchTier(
  haystack: string,
  needle: string,
  exactScore: number,
  prefixScore: number,
  containsScore: number,
) {
  if (!haystack) {
    return 0;
  }
  if (haystack === needle) {
    return exactScore;
  }
  if (haystack.startsWith(needle)) {
    return prefixScore;
  }
  if (haystack.includes(needle)) {
    return containsScore;
  }
  return 0;
}

function preferenceBonus(item: LaunchItem) {
  let bonus = 0;

  if (item.isFavorite) {
    bonus += 14;
  }

  if (item.lastLaunchedAt) {
    bonus += 6;
    const launchedAt = new Date(item.lastLaunchedAt);
    if (!Number.isNaN(launchedAt.getTime())) {
      const ageInDays = (Date.now() - launchedAt.getTime()) / (1000 * 60 * 60 * 24);
      if (ageInDays <= 7) {
        bonus += 12;
      } else if (ageInDays <= 30) {
        bonus += 8;
      } else {
        bonus += 4;
      }
    }
  }

  bonus += Math.min(item.launchCount, 12);
  return bonus;
}
