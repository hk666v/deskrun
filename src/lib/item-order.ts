import type { LaunchItem } from "../types";
import { FAVORITES_VIEW_ID, FREQUENT_VIEW_ID, RECENT_VIEW_ID } from "./views";

export type ItemSectionId = "pinned" | "recent" | "unused";

export interface ItemSection {
  id: ItemSectionId;
  items: LaunchItem[];
}

/// Whether an item has ever been launched. The recent and frequent views, the
/// sidebar counts and the search bands all mean the same thing by "used", so
/// the answer lives here rather than being restated in each of them.
export function hasBeenLaunched(item: LaunchItem): boolean {
  return item.launchCount > 0 || item.lastLaunchedAt !== null;
}

/// Splits a list the way the launcher shows it: what the user pinned, then what
/// they have actually run, then what they have not. Within a section the order
/// is whatever the caller handed in, which is the user's own.
export function groupItems(items: LaunchItem[]): ItemSection[] {
  const pinned = items.filter((item) => item.isFavorite);
  const recent = items.filter((item) => !item.isFavorite && hasBeenLaunched(item));
  const unused = items.filter((item) => !item.isFavorite && !hasBeenLaunched(item));

  // The heading is translated where it is drawn: this module stays free of the
  // locale so it can be reasoned about (and tested) as pure ordering.
  return [
    { id: "pinned", items: pinned },
    { id: "recent", items: recent },
    { id: "unused", items: unused },
  ].filter((section) => section.items.length > 0) as ItemSection[];
}

/// The order the items are actually shown in: the sections, flattened.
///
/// Everything that walks the list — the arrow keys, and the reorder that follows
/// a drop — reads the order from here rather than from the list it was built
/// out of. The two are not the same: a favourite sitting halfway down the
/// unsectioned list is drawn at the top, so a walk over the raw list jumps up
/// and down the screen, and an item dropped between two neighbours lands
/// somewhere else entirely.
export function displayOrder(items: LaunchItem[], sectioned: boolean): LaunchItem[] {
  if (!sectioned) {
    return items;
  }

  return groupItems(items).flatMap((section) => section.items);
}

/// The order a view shows when the search box is empty.
///
/// Recent and Favorites answer "what did I use" rather than "what did I file",
/// so they lead with the last launch; a group keeps the user's own stored order.
/// This mirrors the backend's `order_items` contract — see
/// `ordering-contract.json` and the test of the same name in `storage.rs`.
export function compareItemsForView(
  left: LaunchItem,
  right: LaunchItem,
  view: string | null,
): number {
  if (view === RECENT_VIEW_ID) {
    return (
      (right.lastLaunchedAt ?? "").localeCompare(left.lastLaunchedAt ?? "") ||
      right.launchCount - left.launchCount ||
      left.name.localeCompare(right.name)
    );
  }
  if (view === FREQUENT_VIEW_ID) {
    return (
      right.launchCount - left.launchCount ||
      (right.lastLaunchedAt ?? "").localeCompare(left.lastLaunchedAt ?? "") ||
      left.name.localeCompare(right.name)
    );
  }
  if (view === FAVORITES_VIEW_ID) {
    return (
      (right.lastLaunchedAt ?? "").localeCompare(left.lastLaunchedAt ?? "") ||
      left.name.localeCompare(right.name)
    );
  }
  return left.sortOrder - right.sortOrder || left.name.localeCompare(right.name);
}

export function sortItemsForView(items: LaunchItem[], view: string | null): LaunchItem[] {
  return [...items].sort((left, right) => compareItemsForView(left, right, view));
}
