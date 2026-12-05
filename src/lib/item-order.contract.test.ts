import { describe, expect, it } from "vitest";
import contract from "./ordering-contract.json";
import { flattenGroups } from "./group-tree";
import { sortItemsForView } from "./item-order";
import { FAVORITES_VIEW_ID, RECENT_VIEW_ID } from "./views";
import type { Group, LaunchItem } from "../types";

// The backend asserts the same fixture in `storage.rs` (ordering_contract_is_shared).
// Its `order_items` sorts group_id -> sort_order -> name; this side owns the
// within-group order and the view-specific orders, which is what these tests pin.
// Recent counts every launched item, favourites included — that is the view's
// rule, and the fixture spells the consequence out.
const groups = contract.groups as Group[];
const orderingItems = contract.orderingItems as LaunchItem[];
const viewItems = contract.viewItems as LaunchItem[];

const names = (items: LaunchItem[]) => items.map((item) => item.name);

describe("ordering contract", () => {
  it("flattens the group tree in the same order as the backend", () => {
    const rows = flattenGroups(groups, () => true);
    expect(rows.map((row) => row.group.id)).toEqual(contract.expectedGroupOrder);
  });

  it("keeps each group's own stored order, then the name", () => {
    for (const [groupId, expected] of Object.entries(contract.expectedWithinGroup)) {
      const inGroup = orderingItems.filter((item) => (item.groupId ?? "") === groupId);
      expect(names(sortItemsForView(inGroup, null))).toEqual(expected);
    }
  });

  it("orders Favorites and Recent by the last launch", () => {
    const favorites = viewItems.filter((item) => item.isFavorite);
    const recent = viewItems.filter((item) => item.lastLaunchedAt !== null);

    expect(names(sortItemsForView(favorites, FAVORITES_VIEW_ID))).toEqual(
      contract.viewExpectations.favorites,
    );
    expect(names(sortItemsForView(recent, RECENT_VIEW_ID))).toEqual(
      contract.viewExpectations.recent,
    );
  });
});
