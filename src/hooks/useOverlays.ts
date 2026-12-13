import { createMemo, createSignal } from "solid-js";
import type { LaunchItem } from "../types";

export type EditorState =
  | { mode: "create-url"; item: null }
  | { mode: "create-command"; item: null }
  | { mode: "create-scenario"; item: null }
  | { mode: "edit"; item: LaunchItem }
  | null;

export type ContextMenuState = {
  item: LaunchItem;
  x: number;
  y: number;
} | null;

type HoverPreviewState = {
  item: LaunchItem;
  x: number;
  y: number;
} | null;

/// Destructive actions queue here so they can be confirmed in the app rather
/// than through a native dialog, which would blur the window and hide it.
export type PendingAction = {
  message: string;
  confirm: string;
  action: () => Promise<void>;
} | null;

export interface HoverPreviewDisplay {
  item: LaunchItem;
  width: number;
  left: number;
  top: number;
  side: "right" | "left";
  arrowTop: number;
}

/// The things that float over the launcher: the item editor, the context menu,
/// the hover preview, the settings drawer, and the in-app confirm bar.
export function useOverlays() {
  const [editorState, setEditorState] = createSignal<EditorState>(null);
  const [contextMenu, setContextMenu] = createSignal<ContextMenuState>(null);
  const [hoverPreview, setHoverPreview] = createSignal<HoverPreviewState>(null);
  const [settingsOpen, setSettingsOpen] = createSignal(false);
  const [pendingAction, setPendingAction] = createSignal<PendingAction>(null);
  let hoverPreviewTimer: number | undefined;
  let pendingHoverPreview: HoverPreviewState = null;

  const hoverPreviewPosition = createMemo(() => {
    const state = hoverPreview();
    if (!state) {
      return null;
    }

    const margin = 16;
    // Proportional to the window so a 760px launcher does not get a preview
    // covering most of itself.
    const panelWidth = Math.min(
      420,
      Math.max(280, Math.round(window.innerWidth * 0.45)),
    );
    const panelHeight = 240;
    const gap = 18;
    const canPlaceRight = state.x + gap + panelWidth <= window.innerWidth - margin;
    const left = canPlaceRight
      ? state.x + gap
      : Math.max(margin, state.x - gap - panelWidth);
    const maxY = Math.max(margin, window.innerHeight - panelHeight - margin);
    const top = Math.min(Math.max(state.y - 18, margin), maxY);
    const arrowTop = Math.min(
      Math.max(state.y - top - 10, 18),
      panelHeight - 28,
    );

    return {
      width: panelWidth,
      left,
      top,
      side: canPlaceRight ? ("right" as const) : ("left" as const),
      arrowTop,
    };
  });

  const hoverPreviewDisplay = createMemo<HoverPreviewDisplay | null>(() => {
    const state = hoverPreview();
    const position = hoverPreviewPosition();
    if (!state || !position) {
      return null;
    }

    return {
      item: state.item,
      ...position,
    };
  });

  const clearHoverPreview = () => {
    window.clearTimeout(hoverPreviewTimer);
    hoverPreviewTimer = undefined;
    pendingHoverPreview = null;
    setHoverPreview(null);
  };

  const scheduleHoverPreview = (item: LaunchItem, x: number, y: number) => {
    const visible = hoverPreview();
    if (visible?.item.id === item.id) {
      // The panel is already describing this row. Moving the pointer a pixel
      // inside it used to replace the state and re-lay out the panel on every
      // single mousemove, so only a real move is worth a new position.
      if (Math.abs(visible.x - x) < 4 && Math.abs(visible.y - y) < 4) {
        return;
      }

      setHoverPreview({ item, x, y });
      return;
    }

    // The same holds while the panel is still waiting to appear: the pointer
    // moves a good deal in the 180ms before it does.
    if (
      pendingHoverPreview?.item.id === item.id &&
      Math.abs(pendingHoverPreview.x - x) < 4 &&
      Math.abs(pendingHoverPreview.y - y) < 4
    ) {
      return;
    }

    pendingHoverPreview = { item, x, y };
    if (hoverPreviewTimer !== undefined) {
      return;
    }

    hoverPreviewTimer = window.setTimeout(() => {
      hoverPreviewTimer = undefined;
      if (pendingHoverPreview) {
        setHoverPreview(pendingHoverPreview);
      }
    }, 180);
  };

  return {
    editorState,
    setEditorState,
    contextMenu,
    setContextMenu,
    settingsOpen,
    setSettingsOpen,
    pendingAction,
    setPendingAction,
    hoverPreviewDisplay,
    scheduleHoverPreview,
    clearHoverPreview,
  };
}
