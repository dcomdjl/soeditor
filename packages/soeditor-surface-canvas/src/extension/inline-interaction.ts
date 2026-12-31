import { createCommand } from "lexical";
import { normalizeCanvasColorToken } from "@soeditor/render-kernel";

export interface CanvasInlineFocus {
  readonly nodeKey: string;
  /** Defaults to editable content. Owner includes the node's own decorations. */
  readonly scope?: "content" | "owner";
  /** With owner scope, adds a paint-only part cue beside the whole-owner outline. */
  readonly partId?: string;
  readonly kind?: "vector" | "text" | "image";
  readonly color: string;
  readonly outline?: Readonly<{
    readonly width: number;
    readonly offset: number;
    readonly radius: number;
  }>;
}

/** Product-owned transient focus. It never participates in document projection. */
export interface CanvasInlineFocusSource {
  getSnapshot(): CanvasInlineFocus | null;
  subscribe(listener: () => void): () => void;
}

/** Snapshot callbacks once; snapshot their transient data on every read. */
export function snapshotCanvasInlineFocusSource(
  source: CanvasInlineFocusSource,
): CanvasInlineFocusSource {
  if (
    source === null ||
    typeof source !== "object" ||
    typeof source.getSnapshot !== "function" ||
    typeof source.subscribe !== "function"
  )
    throw new TypeError(
      "Canvas inline focus requires getSnapshot and subscribe",
    );
  const read = source.getSnapshot.bind(source);
  const subscribe = source.subscribe.bind(source);
  return Object.freeze({
    getSnapshot(): CanvasInlineFocus | null {
      const value = read();
      if (value === null) return null;
      if (
        typeof value !== "object" ||
        typeof value.nodeKey !== "string" ||
        value.nodeKey.length === 0 ||
        (value.scope !== undefined &&
          value.scope !== "content" &&
          value.scope !== "owner") ||
        (value.partId !== undefined &&
          (typeof value.partId !== "string" || value.partId.length === 0)) ||
        (value.kind !== undefined &&
          value.kind !== "vector" &&
          value.kind !== "text" &&
          value.kind !== "image")
      )
        throw new TypeError("Invalid Canvas inline focus snapshot");
      if (
        value.outline !== undefined &&
        (value.outline === null ||
          ![
            value.outline.width,
            value.outline.offset,
            value.outline.radius,
          ].every(
            (number) =>
              typeof number === "number" &&
              Number.isFinite(number) &&
              number >= 0,
          ))
      )
        throw new TypeError("Invalid Canvas inline focus outline");
      return Object.freeze({
        nodeKey: value.nodeKey,
        ...(value.scope === undefined ? {} : { scope: value.scope }),
        color: normalizeCanvasColorToken(value.color),
        ...(value.outline === undefined
          ? {}
          : {
              outline: Object.freeze({
                width: value.outline.width,
                offset: value.outline.offset,
                radius: value.outline.radius,
              }),
            }),
        ...(value.partId === undefined ? {} : { partId: value.partId }),
        ...(value.kind === undefined ? {} : { kind: value.kind }),
      });
    },
    subscribe(listener: () => void): () => void {
      const cleanup = subscribe(listener);
      if (typeof cleanup !== "function")
        throw new TypeError(
          "Canvas inline focus subscription must return a cleanup",
        );
      let active = true;
      return () => {
        if (active) {
          active = false;
          cleanup();
        }
      };
    },
  });
}

export interface CanvasNodeViewportRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CanvasSelectionViewportRect extends CanvasNodeViewportRect {
  readonly targetId: string;
  readonly placementId: string;
}

export type CanvasSourceViewportRect = CanvasSelectionViewportRect;

/** All visible native range fragments of a source node, including repeated placements.
 * Read-only accepted geometry in client CSS pixels; does not change selection.
 * No callback when accepted geometry is unavailable; unmapped source returns []. */
export const RESOLVE_CANVAS_SOURCE_RECTS_COMMAND = createCommand<{
  readonly nodeKey: string;
  readonly resolve: (rects: readonly CanvasSourceViewportRect[]) => void;
}>("RESOLVE_CANVAS_SOURCE_RECTS_COMMAND");

/** Current visible text-selection fragments in client CSS pixels, in paint order.
 * No callback when accepted geometry is unavailable; never returns stale layout. */
export const RESOLVE_CANVAS_SELECTION_RECTS_COMMAND = createCommand<{
  readonly resolve: (rects: readonly CanvasSelectionViewportRect[]) => void;
}>("RESOLVE_CANVAS_SELECTION_RECTS_COMMAND");

/** Observation of the accepted pointer owner, independent of the resulting caret.
 * Listeners must not mutate the document or consume the pointer interaction. */
export const CANVAS_POINTER_TARGET_COMMAND = createCommand<
  Readonly<{
    nodeKey: string;
  }>
>("CANVAS_POINTER_TARGET_COMMAND");

export interface CanvasPointerDoubleClickPayload {
  readonly blockKey: string;
  readonly point: Readonly<{
    readonly key: string;
    readonly offset: number;
    readonly type: "text" | "element";
  }>;
  readonly affinity: "upstream" | "downstream";
  readonly locale?: string;
  readonly event: MouseEvent;
}

/** Product-neutral double-click hit on selectable Canvas text geometry.
 * Listeners return true when they consume the gesture (e.g. word selection). */
export const CANVAS_POINTER_DOUBLE_CLICK_COMMAND =
  createCommand<CanvasPointerDoubleClickPayload>(
    "CANVAS_POINTER_DOUBLE_CLICK_COMMAND",
  );

/** Current geometry (content by default). Owner includes all node decorations.
 * A pointer hint disambiguates repeated placements; returns one visible fragment. */
export const RESOLVE_CANVAS_NODE_RECT_COMMAND = createCommand<{
  readonly nodeKey: string;
  readonly scope?: "content" | "owner";
  readonly point?: Readonly<{ x: number; y: number }>;
  readonly resolve: (rect: CanvasNodeViewportRect) => void;
}>("RESOLVE_CANVAS_NODE_RECT_COMMAND");

export interface CanvasTargetViewportRect extends CanvasNodeViewportRect {
  readonly zoom: number;
}

/** Resolve the current accepted client-viewport rectangle of one visual target. */
export const RESOLVE_CANVAS_TARGET_RECT_COMMAND = createCommand<{
  readonly targetId: string;
  readonly resolve: (rect: CanvasTargetViewportRect) => void;
}>("RESOLVE_CANVAS_TARGET_RECT_COMMAND");

/** Resolve the current accepted visual occurrence of the logical selection. */
export const RESOLVE_CANVAS_SELECTION_TARGET_COMMAND = createCommand<{
  readonly resolve: (
    target: Readonly<{ targetId: string; placementId: string }>,
  ) => void;
}>("RESOLVE_CANVAS_SELECTION_TARGET_COMMAND");

export interface CanvasViewRaster {
  readonly dataUrl: string;
  readonly width: number;
  readonly height: number;
}

/** Clean copies of the currently mounted view, excluding editing decorations. */
export const CAPTURE_CANVAS_VIEW_COMMAND = createCommand<{
  readonly resolve: (rasters: readonly CanvasViewRaster[]) => void;
}>("CAPTURE_CANVAS_VIEW_COMMAND");

/** Observe gesture lifetime without taking ownership of preview geometry. */
export const CANVAS_ATOM_RESIZE_ACTIVITY_COMMAND = createCommand<
  Readonly<{ targetKey: string; active: boolean }>
>("CANVAS_ATOM_RESIZE_ACTIVITY_COMMAND");

export type CanvasScrollAlignment = "start" | "center" | "end" | "nearest";

export interface ScrollCanvasSourceIntoViewPayload {
  /**
   * Optional Lexical node to scroll into view. Unlike `RESOLVE_CANVAS_NODE_RECT_COMMAND`,
   * offscreen targets on any page or virtualized tile are resolved directly from
   * Accepted Scene coordinates without viewport culling.
   */
  readonly nodeKey?: string;
  readonly scope?: "content" | "owner";
  /**
   * Optional logical text/element range to scroll into view without mutating
   * Lexical selection (e.g. non-selecting search match or comment anchor).
   * When both `nodeKey` and `range` are omitted, scrolls the current accepted
   * selection into view.
   */
  readonly range?: Readonly<{
    readonly anchor: Readonly<{
      readonly key: string;
      readonly offset: number;
      readonly type: "text" | "element";
    }>;
    readonly focus: Readonly<{
      readonly key: string;
      readonly offset: number;
      readonly type: "text" | "element";
    }>;
  }>;
  readonly block?: CanvasScrollAlignment;
  readonly inline?: CanvasScrollAlignment;
}

/**
 * Scroll an accepted Canvas node, logical range, or current selection into the
 * Surface scrollport without viewport-culling offscreen pages or tiles.
 */
export const SCROLL_CANVAS_SOURCE_INTO_VIEW_COMMAND =
  createCommand<ScrollCanvasSourceIntoViewPayload>(
    "SCROLL_CANVAS_SOURCE_INTO_VIEW_COMMAND",
  );
