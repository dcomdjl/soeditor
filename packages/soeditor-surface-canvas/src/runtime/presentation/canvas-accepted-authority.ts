import type { EditorState, LexicalEditor } from "lexical";
import {
  getCanvasFlowLayout,
  blockForKey,
  hitTestLayout,
  sourcePointForSceneTargetPoint,
} from "@soeditor/render-kernel";
import type {
  LayoutPoint,
  LayoutRect,
  LayoutHit,
} from "@soeditor/render-kernel";

import type { AcceptedCanvasFrame } from "../frame.js";
import { storyForSceneSelection } from "../scene/model.js";
import type { CanvasPointerSelectionTarget } from "../interaction/pointer-gesture.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";
import type { CanvasTargetPointerPoint } from "./target-host.js";
import type { CanvasViewportAuthority } from "./canvas-viewport-authority.js";
import type { CompositionAuthorityReceipt } from "../interaction/ime-composition.js";

type CanvasPointerResolvePhase = "down" | "move" | "up" | "hover";

interface CanvasAcceptedPointerResolution {
  readonly frame: AcceptedCanvasFrame;
  readonly hit: LayoutHit;
  readonly sourcePoint: { readonly x: number; readonly y: number };
  /**
   * Source-space delta represented by one client CSS pixel at the accepted
   * physical placement. Persistent gestures freeze this receipt on
   * pointerdown instead of reconstructing a scale from the whole Surface.
   */
  readonly sourceUnitsPerClient: {
    readonly x: number;
    readonly y: number;
  };
  readonly selectionTarget: CanvasPointerSelectionTarget;
}

interface CanvasAcceptedPresentationAuthority {
  isPresentationCurrent(presentation: CanvasPresentationFrame): boolean;
  isFrameCurrent(frame: AcceptedCanvasFrame): boolean;
  isSelectionFrameCurrent(frame: AcceptedCanvasFrame): boolean;
  acquireFrame(): AcceptedCanvasFrame | null;
  acquireSelectionFrame(): AcceptedCanvasFrame | null;
  resolvePointer(
    event: PointerEvent | MouseEvent,
    frame: AcceptedCanvasFrame,
    phase: CanvasPointerResolvePhase,
  ): CanvasAcceptedPointerResolution | null;
}

/**
 * Read-only authority router from the current Accepted Presentation to input.
 *
 * It owns no selection, gesture or document state. `createCanvasInteraction`
 * remains the sole input executor; this object only proves currentness and maps
 * accepted scene coordinates back to an already-existing source/hit geometry.
 */
export function createCanvasAcceptedPresentationAuthority(input: {
  readonly editor: LexicalEditor;
  readonly viewportAuthority: CanvasViewportAuthority;
  readonly getAccepted: () => CanvasPresentationFrame | null;
  readonly getFontRevision: () => number;
  readonly retainHostOwnership: () => boolean;
  readonly canInteract: () => boolean;
  readonly getPendingSelectionEditorState: () => EditorState | null;
  readonly hasPendingDirtyNodes: () => boolean;
  readonly isFullFlowLayoutForced: () => boolean;
  readonly isComposing: () => boolean;
  readonly getCompositionAuthority: () => CompositionAuthorityReceipt;
  readonly flushPendingFrame: () => void;
  readonly getActiveStoryId: () => string | null;
  readonly setActiveStoryId: (storyId: string) => void;
  readonly pointerPoint: (
    event: PointerEvent | MouseEvent,
    capturedContinuation: boolean,
  ) => CanvasTargetPointerPoint | null;
}): CanvasAcceptedPresentationAuthority {
  const isPresentationGeometryCurrent = (
    presentation: CanvasPresentationFrame,
  ): boolean =>
    input.retainHostOwnership() &&
    presentation.fontRevision === input.getFontRevision() &&
    input.viewportAuthority.isGeometryCurrent(
      presentation.geometryRevision,
      presentation.geometry,
      presentation.presented.plan,
    );

  const isPresentationCurrent = (
    presentation: CanvasPresentationFrame,
  ): boolean =>
    presentation.editorState === input.editor.getEditorState() &&
    presentation.compositionAuthority === input.getCompositionAuthority() &&
    isPresentationGeometryCurrent(presentation);

  const canReuseForPendingSelection = (
    presentation: CanvasPresentationFrame,
  ): boolean =>
    input.getPendingSelectionEditorState() === input.editor.getEditorState() &&
    !input.hasPendingDirtyNodes() &&
    !input.isFullFlowLayoutForced() &&
    presentation.draft === null &&
    !input.isComposing() &&
    presentation.compositionAuthority === input.getCompositionAuthority() &&
    isPresentationGeometryCurrent(presentation);

  const canUsePresentation = (
    presentation: CanvasPresentationFrame,
    allowPendingSelectionReuse: boolean,
  ): boolean =>
    isPresentationCurrent(presentation) ||
    (allowPendingSelectionReuse && canReuseForPendingSelection(presentation));

  const storyIdForAcceptedFrame = (
    frame: AcceptedCanvasFrame,
    presentation: CanvasPresentationFrame,
  ): string | null => {
    for (const [storyId, candidate] of presentation.framesByStoryId) {
      if (candidate === frame) return storyId;
    }
    return null;
  };

  const isFrameCurrent = (frame: AcceptedCanvasFrame): boolean => {
    const presentation = input.getAccepted();
    return (
      presentation !== null &&
      storyIdForAcceptedFrame(frame, presentation) !== null &&
      canUsePresentation(presentation, false)
    );
  };

  const isSelectionFrameCurrent = (frame: AcceptedCanvasFrame): boolean => {
    const presentation = input.getAccepted();
    return (
      presentation !== null &&
      storyIdForAcceptedFrame(frame, presentation) !== null &&
      canUsePresentation(presentation, true)
    );
  };

  const acquire = (
    allowPendingSelectionReuse: boolean,
  ): AcceptedCanvasFrame | null => {
    if (!input.canInteract()) {
      return null;
    }
    let presentation = input.getAccepted();
    if (
      presentation === null ||
      !canUsePresentation(presentation, allowPendingSelectionReuse)
    ) {
      input.flushPendingFrame();
      presentation = input.getAccepted();
    }
    if (
      presentation === null ||
      !canUsePresentation(presentation, allowPendingSelectionReuse)
    ) {
      return null;
    }
    const editorState = allowPendingSelectionReuse
      ? input.editor.getEditorState()
      : presentation.editorState;
    const story = storyForSceneSelection(
      editorState,
      presentation.formal,
      input.getActiveStoryId(),
    );
    if (story === null) {
      return null;
    }
    input.setActiveStoryId(story.id);
    return presentation.framesByStoryId.get(story.id) ?? null;
  };

  return Object.freeze({
    isPresentationCurrent,
    isFrameCurrent,
    isSelectionFrameCurrent,

    acquireFrame(): AcceptedCanvasFrame | null {
      return acquire(false);
    },

    acquireSelectionFrame(): AcceptedCanvasFrame | null {
      return acquire(true);
    },

    resolvePointer(
      event: PointerEvent | MouseEvent,
      frame: AcceptedCanvasFrame,
      phase: CanvasPointerResolvePhase,
    ): CanvasAcceptedPointerResolution | null {
      const presentation = input.getAccepted();
      const pointer = input.pointerPoint(
        event,
        phase === "move" || phase === "up",
      );
      if (
        presentation === null ||
        pointer === null ||
        !canUsePresentation(presentation, phase === "move" || phase === "up")
      ) {
        return null;
      }
      if (!presentation.formal.targetsById.has(pointer.target.id)) {
        return null;
      }
      const requiredStory =
        phase === "move" || phase === "up"
          ? storyIdForAcceptedFrame(frame, presentation)
          : null;
      if ((phase === "move" || phase === "up") && requiredStory === null) {
        return null;
      }
      const source = sourcePointForSceneTargetPoint(
        presentation.formal,
        pointer.target.id,
        pointer,
        requiredStory === null ? {} : { storyId: requiredStory },
      );
      if (source === null) {
        return null;
      }
      // Nearest-content mapping supports caret placement and drag continuation,
      // but cannot prove entry into an inactive story. Use the original pointer
      // before source mapping clamps it to the nearest visible content.
      if (
        requiredStory === null &&
        source.placement.placement.selectionActivation === "double-click" &&
        (!containsPoint({ ...pointer.target.rect, x: 0, y: 0 }, pointer) ||
          (!containsPoint(source.placement.visibleRect, pointer) &&
            !containsPoint(
              source.placement.placement.interactionRect,
              pointer,
            )))
      ) {
        return null;
      }
      const storyId = source.placement.flow.storyId;
      const resolvedFrame = presentation.framesByStoryId.get(storyId);
      if (resolvedFrame === undefined) {
        return null;
      }
      const localHit = hitTestLayout(
        source.placement.layout,
        source.sourcePoint.x,
        source.sourcePoint.y,
      );
      if (localHit === null) {
        return null;
      }
      // A continued row's visible height is only derived geometry. Resize
      // starts from the source track dimensions and commits a source index.
      let hit = localHit;
      if (
        source.placement.placement.fragment !== undefined &&
        localHit.gridResize !== undefined
      ) {
        const resize = localHit.gridResize;
        const original = blockForKey(
          getCanvasFlowLayout(source.placement.flow),
          resize.gridKey,
        )?.grid;
        if (original === undefined) return null;
        const offsets =
          resize.axis === "column"
            ? original.columnOffsets
            : original.rowOffsets;
        hit = Object.freeze({
          ...localHit,
          gridResize: Object.freeze({
            ...resize,
            trackSizes: Object.freeze(
              offsets.slice(1).map((offset, index) => offset - offsets[index]!),
            ),
          }),
        });
      }
      const sourceXPerClient =
        source.placement.transform.targetPointToSource({
          x: source.targetPoint.x + pointer.targetUnitsPerClientX,
          y: source.targetPoint.y,
        }).x - source.sourcePoint.x;
      const sourceYPerClient =
        source.placement.transform.targetPointToSource({
          x: source.targetPoint.x,
          y: source.targetPoint.y + pointer.targetUnitsPerClientY,
        }).y - source.sourcePoint.y;
      return Object.freeze({
        frame: resolvedFrame,
        hit,
        sourcePoint: source.sourcePoint,
        sourceUnitsPerClient: Object.freeze({
          x: sourceXPerClient,
          y: sourceYPerClient,
        }),
        selectionTarget: Object.freeze({
          storyId,
          targetId: source.address.targetId,
          placementId: source.address.placementId,
          ...(source.placement.placement.activationHint === undefined
            ? {}
            : { activationHint: source.placement.placement.activationHint }),
          ...(source.placement.placement.selectionActivation === undefined
            ? {}
            : { activation: source.placement.placement.selectionActivation }),
        }),
      });
    },
  });
}

function containsPoint(
  rect: LayoutRect | undefined,
  point: LayoutPoint,
): boolean {
  return (
    rect !== undefined &&
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}
