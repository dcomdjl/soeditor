import {
  $getNodeByKey,
  $getSelection,
  $isNodeSelection,
  type LexicalCommand,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";
import {
  resolveAtomResizeDimensions,
  blockForKey,
  editableBlocksInLayout,
} from "@soeditor/render-kernel";
import type {
  CanvasAtomResizeHandle,
  BlockGridCellPath,
  LayoutHit,
  CaretAffinity,
  CanvasAtomResizeConfig,
  CanvasAtomResizePayload,
  CanvasBlockGridResizeAxis,
  CanvasBlockGridResizePayload,
  CanvasInteraction,
} from "@soeditor/render-kernel";

import type { AcceptedCanvasFrame } from "../frame.js";

/** Surface-private receipt for selection updates authored by this pointer owner. */
export const CANVAS_POINTER_SELECTION_UPDATE_TAG =
  "soeditor:canvas-pointer-selection";

export interface CanvasPointerSelectionTarget {
  readonly storyId: string;
  readonly targetId: string;
  readonly placementId: string;
  readonly activation?: "double-click";
  readonly activationHint?: string;
}

export type CanvasPointerCursor =
  | "default"
  | "text"
  | "pointer"
  | "grab"
  | "grabbing"
  | "col-resize"
  | "row-resize"
  | "nwse-resize"
  | "nesw-resize"
  | "ew-resize"
  | "ns-resize";

export function isInteractionTargetCurrent(
  frame: AcceptedCanvasFrame,
  interaction: CanvasInteraction,
): boolean {
  return frame.editorState.read(() => {
    const node = $getNodeByKey(interaction.targetKey);
    if (node === null || node.getType() !== interaction.targetType) {
      return false;
    }
    const readonly = new Set(frame.formalLayout.readonlyNodeKeys ?? []);
    let current: LexicalNode | null = node;
    while (current !== null) {
      if (readonly.has(current.getKey())) {
        return false;
      }
      current = current.getParent();
    }
    return true;
  });
}

export type SelectionIntent =
  | { readonly type: "collapse"; readonly hit: LayoutHit }
  | {
      readonly type: "range";
      readonly anchor: {
        readonly blockKey: string;
        readonly offset: number;
        readonly affinity: CaretAffinity;
        readonly boundary?: LayoutHit["boundary"];
        readonly inlineCaret?: LayoutHit["inlineCaret"];
        readonly inlineOwnerPointerAction?: LayoutHit["inlineOwnerPointerAction"];
        readonly formattingContext?: LayoutHit["formattingContext"];
      };
      readonly focus: LayoutHit;
    };

interface DragSelectionAnchor {
  readonly blockKey: string;
  readonly offset: number;
  readonly affinity: CaretAffinity;
  readonly boundary?: LayoutHit["boundary"];
  readonly inlineCaret?: LayoutHit["inlineCaret"];
  readonly inlineOwnerPointerAction?: LayoutHit["inlineOwnerPointerAction"];
  readonly formattingContext?: LayoutHit["formattingContext"];
  readonly gridPath: BlockGridCellPath;
}

export type PointerGesture =
  | { readonly type: "idle" }
  | {
      readonly type: "selection";
      readonly pointerId: number;
      readonly editorState: AcceptedCanvasFrame["editorState"] | null;
      readonly anchor: DragSelectionAnchor | null;
      readonly gridSelectionActive: boolean;
    }
  | {
      readonly type: "grid-resize";
      readonly pointerId: number;
      readonly frame: AcceptedCanvasFrame;
      readonly gridKey: string;
      readonly axis: CanvasBlockGridResizeAxis;
      readonly trackIndex: number;
      readonly initialTrackSizes: readonly number[];
      readonly previewTrackSizes: readonly number[] | null;
      readonly minimumSize: number;
      readonly maximumTotalSize?: number;
      readonly startCoordinate: number;
      readonly startClientCoordinate: number;
      readonly sourceUnitsPerClient: number;
      readonly command: LexicalCommand<CanvasBlockGridResizePayload>;
    }
  | {
      readonly type: "atom-resize";
      readonly handle: CanvasAtomResizeHandle;
      readonly pointerId: number;
      readonly frame: AcceptedCanvasFrame;
      readonly targetKey: string;
      readonly initialWidth: number;
      readonly initialHeight: number;
      readonly preview: CanvasAtomResizePayload | null;
      readonly startClientPoint: Readonly<{
        readonly x: number;
        readonly y: number;
      }>;
      readonly sourceUnitsPerClient: Readonly<{
        readonly x: number;
        readonly y: number;
      }>;
      readonly config: CanvasAtomResizeConfig;
      readonly command: LexicalCommand<CanvasAtomResizePayload>;
    };

export function isEditableCanvasFrame(
  editor: LexicalEditor,
  frame: AcceptedCanvasFrame,
): boolean {
  return (
    editor.isEditable() &&
    frame.formalLayout.capabilities?.editing !== "readonly"
  );
}

export function gridResizeSourcePoint(
  event: PointerEvent,
  gesture: Extract<PointerGesture, { readonly type: "grid-resize" }>,
): Readonly<{ readonly x: number; readonly y: number }> {
  const currentClientCoordinate =
    gesture.axis === "column" ? event.clientX : event.clientY;
  const coordinate =
    gesture.startCoordinate +
    (currentClientCoordinate - gesture.startClientCoordinate) *
      gesture.sourceUnitsPerClient;
  return gesture.axis === "column"
    ? Object.freeze({ x: coordinate, y: 0 })
    : Object.freeze({ x: 0, y: coordinate });
}

export function isGridResizeFrameEditable(
  editor: LexicalEditor,
  frame: AcceptedCanvasFrame,
  gridKey: string,
  command: LexicalCommand<CanvasBlockGridResizePayload>,
): boolean {
  if (!isEditableCanvasFrame(editor, frame)) {
    return false;
  }
  const block = blockForKey(frame.formalLayout, gridKey);
  if (block?.grid?.resize?.command !== command) {
    return false;
  }
  const readonlyKeys = new Set(frame.formalLayout.readonlyNodeKeys ?? []);
  return (
    !readonlyKeys.has(gridKey) &&
    !(block.containerPath ?? []).some((item) => readonlyKeys.has(item.key))
  );
}

export function isAtomResizeFrameEditable(
  editor: LexicalEditor,
  frame: AcceptedCanvasFrame,
  targetKey: string,
  command: LexicalCommand<CanvasAtomResizePayload>,
): boolean {
  if (!isEditableCanvasFrame(editor, frame)) {
    return false;
  }
  const owner = editableBlocksInLayout(frame.formalLayout).find((block) =>
    (block.atomRuns ?? []).some(
      (atom) => atom.key === targetKey && atom.resize?.command === command,
    ),
  );
  if (owner === undefined) {
    return false;
  }
  const atom = owner.atomRuns?.find((atom) => atom.key === targetKey);
  if (
    atom?.resize?.activation === "selection" &&
    !editor.read(frame.editorState, () => {
      const selection = $getSelection();
      return (
        $isNodeSelection(selection) &&
        selection.getNodes().length === 1 &&
        (selection.has(targetKey) ||
          $getNodeByKey(targetKey)
            ?.getParents()
            .some((parent) => selection.has(parent.getKey())) === true)
      );
    })
  )
    return false;
  const readonlyKeys = new Set(frame.formalLayout.readonlyNodeKeys ?? []);
  return (
    !readonlyKeys.has(targetKey) &&
    !(owner.containerPath ?? []).some((item) => readonlyKeys.has(item.key))
  );
}

export function resizeTrackSizesForPoint(
  gesture: Extract<PointerGesture, { readonly type: "grid-resize" }>,
  point: { readonly x: number; readonly y: number },
): readonly number[] {
  const coordinate = gesture.axis === "column" ? point.x : point.y;
  const initialSize = gesture.initialTrackSizes[gesture.trackIndex]!;
  const delta = coordinate - gesture.startCoordinate;
  // Auto-fit products may legitimately start below the explicit gesture
  // minimum. A click or an outwardly shrinking drag must remain a no-op;
  // only positive growth materializes that track at the explicit floor.
  const requestedSize =
    initialSize < gesture.minimumSize && delta <= 0
      ? initialSize
      : Math.max(gesture.minimumSize, initialSize + delta);
  const otherTracksSize = gesture.initialTrackSizes.reduce(
    (total, value, index) =>
      index === gesture.trackIndex ? total : total + value,
    0,
  );
  // Never enlarge a grid that already exceeds a newly smaller page. The
  // gesture may shrink it, but a no-movement pointerup remains a no-op.
  const maximumSize =
    gesture.maximumTotalSize === undefined
      ? Number.POSITIVE_INFINITY
      : Math.max(initialSize, gesture.maximumTotalSize - otherTracksSize);
  const size = Math.min(requestedSize, maximumSize);
  return Object.freeze(
    gesture.initialTrackSizes.map((value, index) =>
      index === gesture.trackIndex ? size : value,
    ),
  );
}

export function resizeAtomForClientPoint(
  gesture: Extract<PointerGesture, { readonly type: "atom-resize" }>,
  point: { readonly x: number; readonly y: number },
  shiftKey = false,
): CanvasAtomResizePayload | null {
  // Caret mapping clamps to visible content; resize follows the captured client delta.
  const deltaX =
    (point.x - gesture.startClientPoint.x) * gesture.sourceUnitsPerClient.x;
  const deltaY =
    (point.y - gesture.startClientPoint.y) * gesture.sourceUnitsPerClient.y;
  const dimensions = resolveAtomResizeDimensions(
    gesture.initialWidth,
    gesture.initialHeight,
    deltaX,
    deltaY,
    gesture.config,
    gesture.handle,
    shiftKey,
  );
  if (dimensions === null) return null;
  return Object.freeze({
    targetKey: gesture.targetKey,
    initialWidth: gesture.initialWidth,
    initialHeight: gesture.initialHeight,
    ...(gesture.config.guard === undefined
      ? {}
      : { guard: gesture.config.guard }),
    ...dimensions,
  });
}
