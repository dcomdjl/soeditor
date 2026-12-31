import type { LayoutRect } from "../shared/geometry.js";
import type { DocumentLayout } from "../layout/types.js";
import type { CanvasBlockGridResizePayload } from "../projection/types.js";
import type { CanvasSceneAffineMatrix } from "../scene/types.js";

export interface CanvasSelectionSegment {
  readonly blockKey: string;
  readonly start: number;
  readonly end: number;
  /** The structural separator after this block is part of the range. */
  readonly includesBlockBreak?: boolean;
}

export interface CanvasSelectionSnapshot {
  readonly segments: readonly CanvasSelectionSegment[];
}

export interface CanvasBlockGridSelectionSnapshot {
  readonly gridKey: string;
  readonly cellKeys: ReadonlySet<string>;
}

export interface CanvasPaintInteractionState {
  /** The accepted visual is hidden while a Surface-owned media preview is active. */
  readonly resizingAtomKey?: string;
  readonly hoveredKey: string | null;
  readonly pressedKey: string | null;
  /** Transient owner emphasis replaces this node's inner content stroke. */
  readonly suppressedChromeOwnerKey?: string;
}

/** Accepted-scene projection of one external transient logical range. */
export interface CanvasTransientRangeOverlaySnapshot {
  readonly id: string;
  readonly segments: readonly CanvasSelectionSegment[];
  /** The active logical edge; painted as a caret even for a non-collapsed range. */
  readonly focus: {
    readonly blockKey: string;
    readonly offset: number;
  };
  readonly selectionColor: string;
  readonly caretColor: string;
  readonly label?: string;
}

/**
 * Immutable scene inputs consumed while compiling the authoritative Canvas
 * display list. Browser resources and mutable backend objects deliberately do
 * not cross this boundary.
 */
export interface CanvasDisplayListInput {
  readonly layout: DocumentLayout;
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly dpr: number;
  readonly zoom: number;
  readonly color: string;
  readonly background: string;
  readonly caret: LayoutRect | null;
  readonly selection: CanvasSelectionSnapshot | null;
  /** Read-only external ranges resolved against this accepted layout. */
  readonly transientRangeOverlays?: readonly CanvasTransientRangeOverlaySnapshot[];
  /** Scoped direct cells derived from a non-Range Lexical grid selection. */
  readonly gridSelection?: CanvasBlockGridSelectionSnapshot | null;
  /** Surface-owned resize guide; it never changes layout geometry. */
  readonly gridResizePreview?: CanvasBlockGridResizePayload | null;
  readonly showCaret: boolean;
  /** Disposable pointer feedback; changing it never requires layout. */
  readonly interactionState?: CanvasPaintInteractionState;
  /** Flow-local source slice represented by this placement. */
  readonly sourceRect?: LayoutRect;
  /** Continuous raster slices may repaint bounded overflow from adjacent blocks. */
  readonly includePaintOverflow?: boolean;
  /** General flow-local source to raster-local target transform. */
  readonly sourceToTargetMatrix?: CanvasSceneAffineMatrix;
  /** Raster-local clip fixed before the scene transform is applied. */
  readonly targetClip?: LayoutRect;
  /** Flow-local damage from the accepted-frame invalidation authority. */
  readonly damage?: readonly LayoutRect[];
  /** Optional IME preedit underline range on the draft layout. */
  readonly preedit?: {
    readonly blockKey: string;
    readonly start: number;
    readonly end: number;
  } | null;
}

export type CanvasPrimitiveDisplayListPass =
  "background" | "foreground" | "overlay";

export type CanvasPrimitiveDisplayListInput = CanvasDisplayListInput & {
  readonly pass: CanvasPrimitiveDisplayListPass;
};
