import type { Group } from "../types";

/// A group as the sidebar shows it: the group, and how far it is indented.
export interface GroupRow {
  group: Group;
  depth: number;
}

/// The groups filed directly inside `parentId`, in their own order. `null` is
/// the top level.
export function childrenOf(groups: Group[], parentId: string | null): Group[] {
  return groups
    .filter((group) => (group.parentId ?? null) === parentId)
    .sort((left, right) => left.sortOrder - right.sortOrder);
}

/// Every group inside `groupId` at any depth, itself excluded, in the order the
/// column draws them.
///
/// A visited set rather than a depth limit: the backend keeps the tree acyclic,
/// but this is called on every render and a cycle here would hang the window
/// rather than draw something wrong.
export function descendantIds(groups: Group[], groupId: string): string[] {
  const found: string[] = [];
  const seen = new Set([groupId]);
  // Each level goes on the stack in reverse, so the branch is walked in the
  // order the column draws it rather than backwards.
  const pending = childrenOf(groups, groupId).reverse();

  while (pending.length > 0) {
    const group = pending.pop() as Group;
    if (seen.has(group.id)) {
      continue;
    }
    seen.add(group.id);
    found.push(group.id);
    pending.push(...childrenOf(groups, group.id).reverse());
  }

  return found;
}

/// A group and everything filed under it — which is what selecting it shows, and
/// what its count counts.
export function subtreeIds(groups: Group[], groupId: string): string[] {
  return [groupId, ...descendantIds(groups, groupId)];
}

/// How many items each group shows, counting the groups filed inside it.
///
/// `directCounts` holds the items filed in each group itself. Building the
/// children map once and summing bottom-up is O(groups + items); asking
/// `subtreeIds` per group and filtering every item was O(groups × items).
export function subtreeSums(
  groups: Group[],
  directCounts: Map<string, number>,
): Map<string, number> {
  const children = new Map<string, string[]>();
  for (const group of groups) {
    const parentId = group.parentId ?? null;
    if (parentId === null) {
      continue;
    }
    const siblings = children.get(parentId);
    if (siblings) {
      siblings.push(group.id);
    } else {
      children.set(parentId, [group.id]);
    }
  }

  const sums = new Map<string, number>();
  const visiting = new Set<string>();

  const total = (groupId: string): number => {
    const known = sums.get(groupId);
    if (known !== undefined) {
      return known;
    }
    // The backend keeps the tree acyclic, but a cycle here would recurse
    // forever; the guard makes it terminate with a sane number instead.
    if (visiting.has(groupId)) {
      return 0;
    }
    visiting.add(groupId);

    let sum = directCounts.get(groupId) ?? 0;
    for (const childId of children.get(groupId) ?? []) {
      sum += total(childId);
    }

    visiting.delete(groupId);
    sums.set(groupId, sum);
    return sum;
  };

  for (const group of groups) {
    total(group.id);
  }

  return sums;
}

/// Where a group sits, from the top down: "代理 / 命令行工具".
///
/// A chip on an item has to say which group the item is in, and a nested group's
/// own name does not say where it is — two branches can each hold a "Tools".
export function groupPathLabel(groups: Group[], groupId: string): string {
  const names: string[] = [];
  const seen = new Set<string>();
  let current: string | null = groupId;

  while (current && !seen.has(current)) {
    seen.add(current);
    const group = groups.find((entry) => entry.id === current);
    if (!group) {
      break;
    }
    names.unshift(group.name);
    current = group.parentId ?? null;
  }

  return names.join(" / ");
}

/// Every group's path label, built in one pass.
///
/// `groupPathLabel` finds each parent with a scan of the whole list, so asking
/// it once per group was O(groups² · depth) — paid again on every change to the
/// library. This walks each branch once and reuses what it has already built.
export function groupPathLabels(groups: Group[]): Map<string, string> {
  const byId = new Map(groups.map((group) => [group.id, group]));
  const labels = new Map<string, string>();

  // `null` means the chain cannot be followed any further: an unknown parent,
  // or a loop. The backend keeps the tree acyclic, so a loop only reaches here
  // from a hand-edited config, and the guard is what stops it hanging.
  const labelOf = (groupId: string, seen: Set<string>): string | null => {
    const known = labels.get(groupId);
    if (known !== undefined) {
      return known;
    }

    const group = byId.get(groupId);
    if (!group || seen.has(groupId)) {
      return null;
    }

    seen.add(groupId);
    const parentId = group.parentId ?? null;
    const parentLabel = parentId ? labelOf(parentId, seen) : null;
    const label = parentLabel === null ? group.name : `${parentLabel} / ${group.name}`;
    labels.set(groupId, label);
    return label;
  };

  for (const group of groups) {
    labelOf(group.id, new Set());
  }

  return labels;
}

/// Walks the tree the way the column draws it, leaving out the branches that are
/// collapsed.
export function flattenGroups(
  groups: Group[],
  isExpanded: (groupId: string) => boolean,
): GroupRow[] {
  const rows: GroupRow[] = [];
  const seen = new Set<string>();

  const walk = (parentId: string | null, depth: number) => {
    for (const group of childrenOf(groups, parentId)) {
      if (seen.has(group.id)) {
        continue;
      }
      seen.add(group.id);
      rows.push({ group, depth });
      if (isExpanded(group.id)) {
        walk(group.id, depth + 1);
      }
    }
  };

  walk(null, 0);
  return rows;
}
