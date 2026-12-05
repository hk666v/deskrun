import { createSignal, onCleanup, onMount } from "solid-js";
import type { Accessor } from "solid-js";
import type { Group } from "../types";
import { childrenOf, descendantIds } from "../lib/group-tree";

/// Where a dragged group is about to land: beside another one, or inside it.
export type DropPlacement = "before" | "after" | "inside";

export interface GroupDropTarget {
  groupId: string;
  placement: DropPlacement;
}

interface GroupDragOptions {
  groups: Accessor<Group[]>;
  setExpanded: (groupId: string, expanded: boolean) => void;
  /// Files a group inside another, or beside it. `beforeId` of null means last
  /// among the new siblings.
  onMoveGroup: (
    groupId: string,
    parentId: string | null,
    beforeId: string | null,
  ) => void | Promise<void>;
}

/// The pointer side of the sidebar: press, drag past a small threshold, and drop
/// a group beside or inside another.
///
/// Rows are grabbed on mousedown but the drag only starts after the pointer has
/// moved a few pixels — otherwise every click on a group would count as a drag
/// and swallow the click that selects it.
export function useGroupDrag(options: GroupDragOptions) {
  const [dragGroupId, setDragGroupId] = createSignal<string | null>(null);
  const [dropTarget, setDropTarget] = createSignal<GroupDropTarget | null>(null);
  const [dragActive, setDragActive] = createSignal(false);
  /// Set when a drag finishes. The click that follows a drag lands on the common
  /// ancestor of the mousedown and mouseup targets, so it never reaches the
  /// button below — waiting for it to clear would swallow an unrelated click
  /// later on.
  let suppressClickUntil = 0;
  let pointerStart: { x: number; y: number } | null = null;
  const rowRefs = new Map<string, HTMLDivElement>();

  /// Where a drop at this point would file the group: above the row, below it,
  /// or inside it.
  ///
  /// The middle of a row means "inside", which is also the only way to file one
  /// group into another. A group cannot be dropped into itself or one of its own
  /// descendants.
  const placementAt = (group: Group, rect: DOMRect, y: number): DropPlacement => {
    const offset = (y - rect.top) / rect.height;
    const dragged = dragGroupId();
    const inside = dragged
      ? !descendantIds(options.groups(), dragged).includes(group.id) &&
        group.id !== dragged
      : false;

    if (!inside) {
      return offset < 0.5 ? "before" : "after";
    }
    if (offset < 0.3) {
      return "before";
    }
    return offset > 0.7 ? "after" : "inside";
  };

  const clearDragState = () => {
    setDragGroupId(null);
    setDropTarget(null);
    setDragActive(false);
    pointerStart = null;
  };

  const beginDrag = (groupId: string, x: number, y: number) => {
    pointerStart = { x, y };
    setDragGroupId(groupId);
    setDropTarget(null);
    setDragActive(false);
  };

  onMount(() => {
    const resolveDropTarget = (x: number, y: number): GroupDropTarget | null => {
      for (const group of options.groups()) {
        const element = rowRefs.get(group.id);
        // A group inside a collapsed branch has no row in the document, so a
        // drag cannot land somewhere the user cannot see.
        if (!element?.isConnected) {
          continue;
        }

        const rect = element.getBoundingClientRect();
        const inside =
          x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
        if (inside) {
          return {
            groupId: group.id,
            placement: placementAt(group, rect, y),
          };
        }
      }

      return null;
    };

    const handleMouseMove = (event: MouseEvent) => {
      if (!dragGroupId() || !pointerStart) {
        return;
      }

      const deltaX = Math.abs(event.clientX - pointerStart.x);
      const deltaY = Math.abs(event.clientY - pointerStart.y);
      if (!dragActive() && (deltaX > 4 || deltaY > 4)) {
        setDragActive(true);
      }

      if (!dragActive()) {
        return;
      }

      const target = resolveDropTarget(event.clientX, event.clientY);
      setDropTarget(target && target.groupId !== dragGroupId() ? target : null);
    };

    const handleMouseUp = async (event: MouseEvent) => {
      const sourceId = dragGroupId();
      const target = resolveDropTarget(event.clientX, event.clientY);

      if (dragActive() && sourceId && target && target.groupId !== sourceId) {
        const owner = options.groups().find((group) => group.id === target.groupId);
        if (owner) {
          suppressClickUntil = performance.now() + 250;
          if (target.placement === "inside") {
            await options.onMoveGroup(sourceId, owner.id, null);
            // Dropping into a closed group would file it somewhere invisible.
            options.setExpanded(owner.id, true);
          } else {
            const parentId = owner.parentId ?? null;
            const siblings = childrenOf(options.groups(), parentId);
            const index = siblings.findIndex((group) => group.id === owner.id);
            const beforeId =
              target.placement === "before"
                ? owner.id
                : siblings[index + 1]?.id ?? null;
            await options.onMoveGroup(sourceId, parentId, beforeId);
          }
        }
      }

      clearDragState();
    };

    window.addEventListener("mousemove", handleMouseMove, true);
    window.addEventListener("mouseup", handleMouseUp, true);

    onCleanup(() => {
      window.removeEventListener("mousemove", handleMouseMove, true);
      window.removeEventListener("mouseup", handleMouseUp, true);
    });
  });

  return {
    dragGroupId,
    dropTarget,
    dragActive,
    rowRefs,
    beginDrag,
    /// True for the instant after a drop, so the click that follows it can be
    /// swallowed without touching a normal click later on.
    isClickSuppressed: () => performance.now() < suppressClickUntil,
  };
}
