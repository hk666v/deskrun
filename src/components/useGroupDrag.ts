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
  /// The row rectangles measured when the drag became a drag. Measuring every
  /// row on every pointer move was the expensive half of a drag, and the column
  /// cannot move under the pointer unless it scrolls — so a scroll or a resize
  /// during the drag drops the cache and the next move measures again.
  let rowRects: Map<string, DOMRect> | null = null;

  const measureRows = () => {
    const rects = new Map<string, DOMRect>();
    for (const [groupId, element] of rowRefs) {
      // A group inside a collapsed branch has no row in the document, so a drag
      // cannot land somewhere the user cannot see.
      if (element.isConnected) {
        rects.set(groupId, element.getBoundingClientRect());
      }
    }
    rowRects = rects;
  };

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
    rowRects = null;
  };

  const beginDrag = (groupId: string, x: number, y: number) => {
    pointerStart = { x, y };
    rowRects = null;
    setDragGroupId(groupId);
    setDropTarget(null);
    setDragActive(false);
  };

  onMount(() => {
    const resolveDropTarget = (x: number, y: number): GroupDropTarget | null => {
      if (!rowRects) {
        measureRows();
      }

      for (const group of options.groups()) {
        const rect = rowRects?.get(group.id);
        if (!rect) {
          continue;
        }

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
        measureRows();
      }

      if (!dragActive()) {
        return;
      }

      const target = resolveDropTarget(event.clientX, event.clientY);
      setDropTarget(target && target.groupId !== dragGroupId() ? target : null);
    };

    const handleMouseUp = async (event: MouseEvent) => {
      const sourceId = dragGroupId();
      // Every ordinary click in the window ends in a mouseup. Without a drag in
      // progress there is nothing to resolve and nothing to clear, and measuring
      // the whole column for each of them was pure cost.
      if (!sourceId) {
        return;
      }

      try {
        if (!dragActive()) {
          return;
        }

        const target = resolveDropTarget(event.clientX, event.clientY);
        if (!target || target.groupId === sourceId) {
          return;
        }

        const owner = options.groups().find((group) => group.id === target.groupId);
        if (!owner) {
          return;
        }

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
      } finally {
        // The drag is over whatever the move did — a rejected move must not
        // leave the row grabbed and the column in its dragging state.
        clearDragState();
      }
    };

    const invalidateRects = () => {
      rowRects = null;
    };

    window.addEventListener("mousemove", handleMouseMove, true);
    window.addEventListener("mouseup", handleMouseUp, true);
    window.addEventListener("scroll", invalidateRects, { capture: true, passive: true });
    window.addEventListener("resize", invalidateRects);

    onCleanup(() => {
      window.removeEventListener("mousemove", handleMouseMove, true);
      window.removeEventListener("mouseup", handleMouseUp, true);
      window.removeEventListener("scroll", invalidateRects, true);
      window.removeEventListener("resize", invalidateRects);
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
