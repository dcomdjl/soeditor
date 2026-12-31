import { createCanvasActivationHint } from "./activation-hint.js";
import {
  CANVAS_POINTER_DOUBLE_CLICK_COMMAND,
  CANVAS_POINTER_TARGET_COMMAND,
  CANVAS_ATOM_RESIZE_ACTIVITY_COMMAND,
} from "../../extension/inline-interaction.js";
import type { LexicalCommand, LexicalEditor } from "lexical";
import {
  atomResizeCursor,
  isPresentationInlineCaretAction,
  blockForKey,
} from "@soeditor/render-kernel";
import type {
  LayoutHit,
  CaretAffinity,
  CanvasAtomResizePayload,
  CanvasBlockGridResizePayload,
} from "@soeditor/render-kernel";

import type { AcceptedCanvasFrame } from "../frame.js";
import type {
  CanvasSurfaceGestureArbiter,
  CanvasSurfaceGestureCancelReason,
  CanvasSurfaceGestureKind,
  CanvasSurfaceGestureReceipt,
} from "./surface-gesture-arbiter.js";
import type { CanvasNativeTextInputBackend } from "./native-text-input.js";
import { ensureHeadlessRangeSelection } from "../selection/headless-selection.js";
import {
  extendCanvasSelectionToPointerHit,
  setNormalizedRangeSelectionFromBlockOffsets,
  type NormalizedRangeSelectionOutcome,
} from "../selection/grid-selection-extension.js";
import {
  $resolveBlockOffsetEndpoint,
  setCollapsedSelectionFromBlockOffset,
  setNodeSelectionFromKey,
} from "../selection/selection-writer.js";
import type { CanvasResizeHandleReceipt } from "../presentation/atom-resize-overlay.js";
import {
  CANVAS_POINTER_SELECTION_UPDATE_TAG,
  gridResizeSourcePoint,
  isAtomResizeFrameEditable,
  isEditableCanvasFrame,
  isGridResizeFrameEditable,
  isInteractionTargetCurrent,
  resizeAtomForClientPoint,
  resizeTrackSizesForPoint,
  type CanvasPointerCursor,
  type CanvasPointerSelectionTarget,
  type PointerGesture,
  type SelectionIntent,
} from "./pointer-gesture.js";

/** Surface collaborators shared by pointer gestures and the interaction owner. */
export interface CanvasPointerInputDeps {
  readonly resolveResizeHandle?: (
    event: PointerEvent,
  ) => CanvasResizeHandleReceipt | null;
  readonly editor: LexicalEditor;
  /** Pointer delegation root owned by the accepted target host. */
  readonly pointerTarget: HTMLElement;
  /**
   * Accepted multi-target coordinate/hit router. It may return a story-local
   * frame sharing the same accepted EditorState/revisions as `frame`.
   */
  readonly resolvePointer: (
    event: PointerEvent | MouseEvent,
    frame: AcceptedCanvasFrame,
    phase: "down" | "move" | "up" | "hover",
  ) => {
    readonly frame: AcceptedCanvasFrame;
    readonly hit: LayoutHit;
    readonly sourcePoint: { readonly x: number; readonly y: number };
    readonly sourceUnitsPerClient?: {
      readonly x: number;
      readonly y: number;
    };
    readonly selectionTarget?: CanvasPointerSelectionTarget;
  } | null;
  /** Accept a resolved visual story only after its activation policy passes. */
  readonly onSelectionTargetChange: (
    target: CanvasPointerSelectionTarget,
  ) => void;
  readonly host: HTMLElement;
  readonly textInput: CanvasNativeTextInputBackend;
  /** Materialize the current selection's input geometry before native focus. */
  readonly focusTextInput: () => void;
  readonly acquireFrame: () => AcceptedCanvasFrame | null;
  /** Reuse accepted geometry while a pure selection update awaits rAF paint. */
  readonly acquireSelectionFrame: () => AcceptedCanvasFrame | null;
  readonly isFrameCurrent: (frame: AcceptedCanvasFrame) => boolean;
  readonly isSelectionFrameCurrent: (frame: AcceptedCanvasFrame) => boolean;
  /** Sole Surface-local authority for all persistent pointer gestures. */
  readonly gestureArbiter: CanvasSurfaceGestureArbiter;
  readonly canInteract: () => boolean;
  /**
   * Publish accepted local caret/input activity without taking ownership of
   * blink timing away from the Surface runtime.
   */
  readonly onCaretActivity: () => void;
  readonly onPointerStateChange: (state: {
    readonly hoveredKey: string | null;
    readonly pressedKey: string | null;
  }) => void;
  readonly onGridResizePreviewChange: (
    preview: CanvasBlockGridResizePayload | null,
  ) => void;
  readonly onAtomResizePreviewChange: (
    preview: CanvasAtomResizePayload | null,
  ) => void;
  readonly onCursorChange: (cursor: CanvasPointerCursor) => void;
  readonly schedulePaint: () => void;
}

type CanvasCaretAffinityHint = {
  readonly blockKey: string;
  readonly offset: number;
  readonly affinity: CaretAffinity;
};

interface CanvasPointerControllerDeps extends CanvasPointerInputDeps {
  readonly dispatch: <TPayload>(
    command: LexicalCommand<TPayload>,
    payload: TPayload,
    updateTag?: string,
  ) => boolean;
  readonly publishCaretAffinity: (next: CanvasCaretAffinityHint | null) => void;
  readonly clearInputReceipt: () => void;
  readonly resetKeyboardNavigation: () => void;
  readonly hasActiveCompositionLease: () => boolean;
  readonly invalidateComposition: () => void;
}

export type CanvasPointerController = ReturnType<
  typeof createCanvasPointerController
>;

/**
 * Pointer gesture owner (selection drag, grid/atom resize, activation) for the
 * Canvas surface. Keyboard and IME input stay with their own controllers.
 */
export function createCanvasPointerController(
  deps: CanvasPointerControllerDeps,
) {
  const pointerTarget = deps.pointerTarget;
  let pointerGesture: PointerGesture = Object.freeze({ type: "idle" });
  let gestureReceipt: CanvasSurfaceGestureReceipt | null = null;
  let hoveredTransientKey: string | null = null;
  let pressedTransientKey: string | null = null;
  let pointerCursor: CanvasPointerCursor = "text";

  const publishPointerState = (
    hoveredKey: string | null,
    pressedKey: string | null,
  ): void => {
    if (
      hoveredTransientKey === hoveredKey &&
      pressedTransientKey === pressedKey
    ) {
      return;
    }
    hoveredTransientKey = hoveredKey;
    pressedTransientKey = pressedKey;
    deps.onPointerStateChange(
      Object.freeze({
        hoveredKey,
        pressedKey,
      }),
    );
  };

  const publishCursor = (cursor: CanvasPointerCursor): void => {
    if (pointerCursor === cursor) {
      return;
    }
    pointerCursor = cursor;
    deps.onCursorChange(cursor);
  };

  const resetPointerGestureState = (): void => {
    const gesture = pointerGesture;
    pointerGesture = Object.freeze({ type: "idle" });
    gestureReceipt = null;
    if (gesture.type === "grid-resize") {
      deps.onGridResizePreviewChange(null);
      publishPointerState(hoveredTransientKey, null);
      publishCursor("text");
    }
    if (gesture.type === "atom-resize") {
      deps.onAtomResizePreviewChange(null);
      deps.editor.dispatchCommand(CANVAS_ATOM_RESIZE_ACTIVITY_COMMAND, {
        targetKey: gesture.targetKey,
        active: false,
      });
      publishPointerState(hoveredTransientKey, null);
      publishCursor("text");
    }
    if (gesture.type !== "idle") {
      try {
        if (pointerTarget.hasPointerCapture(gesture.pointerId)) {
          pointerTarget.releasePointerCapture(gesture.pointerId);
        }
      } catch {
        // ignore missing pointer capture support
      }
    }
  };

  const completePointerGesture = (): void => {
    const receipt = gestureReceipt;
    receipt?.complete();
    // Complete arbiter authority before releasing native capture so the
    // resulting lostpointercapture cannot reclassify a normal terminal path.
    resetPointerGestureState();
  };

  const cancelPointerGesture = (
    reason: CanvasSurfaceGestureCancelReason,
  ): void => {
    const receipt = gestureReceipt;
    if (receipt?.isCurrent() === true) {
      // The arbiter invokes this owner's onCancel callback, which performs the
      // local reset. This keeps every cancellation source on one lifecycle.
      receipt.cancel(reason);
      return;
    }
    resetPointerGestureState();
  };

  const invalidateResizeGesture = (): void => {
    if (
      pointerGesture.type === "grid-resize" ||
      pointerGesture.type === "atom-resize"
    ) {
      cancelPointerGesture("authority-invalidated");
    }
  };

  const invalidatePointerGesture = (): void => {
    if (pointerGesture.type !== "idle") {
      cancelPointerGesture("authority-invalidated");
    }
  };

  const acceptSelectionOnlyEditorState = (
    editorState: AcceptedCanvasFrame["editorState"],
  ): void => {
    if (
      pointerGesture.type === "selection" &&
      pointerGesture.anchor !== null &&
      gestureReceipt?.isCurrent() === true
    ) {
      pointerGesture = Object.freeze({ ...pointerGesture, editorState });
    }
  };

  const capturePointer = (pointerId: number): void => {
    try {
      pointerTarget.setPointerCapture(pointerId);
    } catch {
      // happy-dom may not implement pointer capture.
    }
  };

  const beginPointerGesture = (
    gesture: Exclude<PointerGesture, { readonly type: "idle" }>,
  ): boolean => {
    const kind: CanvasSurfaceGestureKind =
      gesture.type === "selection"
        ? "selection"
        : gesture.type === "grid-resize"
          ? "grid-resize"
          : "atom-resize";
    const receipt = deps.gestureArbiter.tryBegin({
      kind,
      pointerId: gesture.pointerId,
      onCancel: resetPointerGestureState,
    });
    if (receipt === null) {
      return false;
    }
    gestureReceipt = receipt;
    pointerGesture = Object.freeze(gesture);
    capturePointer(gesture.pointerId);
    return true;
  };

  const applyDragRange = (
    frame: AcceptedCanvasFrame,
    intent: Extract<SelectionIntent, { readonly type: "range" }>,
  ): NormalizedRangeSelectionOutcome => {
    if (!deps.isSelectionFrameCurrent(frame)) {
      return "failed";
    }
    if (
      (intent.anchor.inlineCaret !== undefined &&
        isPresentationInlineCaretAction(
          intent.anchor.inlineOwnerPointerAction ??
            intent.anchor.inlineCaret.action,
        )) ||
      (intent.focus.inlineCaret !== undefined &&
        isPresentationInlineCaretAction(
          intent.focus.inlineOwnerPointerAction ??
            intent.focus.inlineCaret.action,
        ))
    ) {
      // Presentation text is caret-addressable but never range-selectable as
      // document content. Keep the existing collapsed caret while a drag
      // crosses read-only presentation glyphs.
      return "failed";
    }
    const layout = frame.formalLayout;
    const anchorBlock = blockForKey(layout, intent.anchor.blockKey);
    if (anchorBlock === undefined) {
      return "failed";
    }
    const outcome = setNormalizedRangeSelectionFromBlockOffsets(
      deps.editor,
      layout,
      anchorBlock,
      intent.anchor.offset,
      intent.focus.block,
      intent.focus.offset,
      deps.dispatch,
      {
        anchorAffinity: intent.anchor.affinity,
        focusAffinity: intent.focus.affinity,
        updateTag: CANVAS_POINTER_SELECTION_UPDATE_TAG,
        ...(intent.anchor.boundary === undefined
          ? {}
          : { anchorBoundary: intent.anchor.boundary }),
        ...(intent.focus.boundary === undefined
          ? {}
          : { focusBoundary: intent.focus.boundary }),
        ...(intent.anchor.inlineCaret === undefined
          ? {}
          : { anchorInlineCaret: intent.anchor.inlineCaret }),
        ...(intent.focus.inlineCaret === undefined
          ? {}
          : { focusInlineCaret: intent.focus.inlineCaret }),
        ...(intent.anchor.inlineOwnerPointerAction === undefined
          ? {}
          : {
              anchorInlineOwnerPointerAction:
                intent.anchor.inlineOwnerPointerAction,
            }),
        ...(intent.focus.inlineOwnerPointerAction === undefined
          ? {}
          : {
              focusInlineOwnerPointerAction:
                intent.focus.inlineOwnerPointerAction,
            }),
        ...(intent.anchor.formattingContext === undefined
          ? {}
          : { anchorFormattingContext: intent.anchor.formattingContext }),
        ...(intent.focus.formattingContext === undefined
          ? {}
          : { focusFormattingContext: intent.focus.formattingContext }),
      },
    );
    if (outcome === "range") {
      deps.publishCaretAffinity({
        blockKey: intent.focus.block.key,
        offset: intent.focus.offset,
        affinity: intent.focus.affinity,
      });
      deps.onCaretActivity();
    } else if (outcome === "grid") {
      deps.publishCaretAffinity(null);
      deps.onCaretActivity();
    }
    return outcome;
  };

  const applyIntent = (
    frame: AcceptedCanvasFrame,
    intent: SelectionIntent,
  ): boolean => {
    if (!deps.isSelectionFrameCurrent(frame)) {
      return false;
    }

    if (intent.type === "collapse") {
      const { hit } = intent;
      setCollapsedSelectionFromBlockOffset(
        deps.editor,
        hit.block,
        hit.offset,
        hit.affinity,
        hit.boundary,
        CANVAS_POINTER_SELECTION_UPDATE_TAG,
        hit.inlineCaret,
        hit.inlineOwnerPointerAction,
        hit.formattingContext,
      );
      deps.publishCaretAffinity({
        blockKey: hit.block.key,
        offset: hit.offset,
        affinity: hit.affinity,
      });
      deps.onCaretActivity();
      return true;
    }

    const outcome = applyDragRange(frame, intent);
    return outcome === "range" || outcome === "grid";
  };

  const focusForPointer = (): void => {
    deps.focusTextInput();
  };

  const activationHint = createCanvasActivationHint(deps.host, deps.editor);
  // PointerEvent.detail is not a portable click count. The browser's dblclick
  // event owns activation and text double-click commands; pointerdown continues
  // to own drag/resize gestures.
  const onDoubleClick = (event: MouseEvent): void => {
    activationHint.hide();
    if (
      !deps.canInteract() ||
      event.button !== 0 ||
      pointerGesture.type !== "idle" ||
      deps.gestureArbiter.hasActiveGesture()
    )
      return;
    const frame = deps.acquireFrame();
    if (frame === null) return;
    const resolved = deps.resolvePointer(event, frame, "down");
    if (resolved === null) return;
    if (resolved.selectionTarget?.activation === "double-click") {
      if (!deps.editor.isEditable()) return;
      event.preventDefault();
      event.stopPropagation();
      deps.clearInputReceipt();
      deps.resetKeyboardNavigation();
      deps.onSelectionTargetChange(resolved.selectionTarget);
      applyIntent(resolved.frame, { type: "collapse", hit: resolved.hit });
      deps.textInput.resetTransientText();
      focusForPointer();
      return;
    }
    const { hit } = resolved;
    if (
      hit.ownerSelectionKey !== undefined ||
      hit.selectionBehavior === "preserve" ||
      hit.interaction !== undefined ||
      hit.atomResize !== undefined ||
      hit.gridResize !== undefined ||
      (hit.inlineCaret !== undefined &&
        isPresentationInlineCaretAction(
          hit.inlineOwnerPointerAction ?? hit.inlineCaret.action,
        ))
    ) {
      return;
    }
    if (!deps.isSelectionFrameCurrent(resolved.frame)) {
      return;
    }
    const resolvedPoint = resolved.frame.editorState.read(() =>
      $resolveBlockOffsetEndpoint(
        hit.block,
        hit.offset,
        hit.affinity,
        hit.boundary,
        hit.inlineCaret,
        hit.inlineOwnerPointerAction,
        hit.formattingContext,
      ),
    );
    if (resolvedPoint === null) {
      return;
    }
    if (resolved.selectionTarget !== undefined) {
      deps.onSelectionTargetChange(resolved.selectionTarget);
    }
    const locale = resolved.frame.formalLayout.textStyle.locale;
    const handled = deps.dispatch(
      CANVAS_POINTER_DOUBLE_CLICK_COMMAND,
      Object.freeze({
        blockKey: hit.block.key,
        point: Object.freeze({
          key: resolvedPoint.point.key,
          offset: resolvedPoint.point.offset,
          type: resolvedPoint.point.type,
        }),
        affinity: hit.affinity,
        ...(locale === undefined ? {} : { locale }),
        event,
      }),
      CANVAS_POINTER_SELECTION_UPDATE_TAG,
    );
    if (!handled) {
      return;
    }
    event.preventDefault();
    deps.clearInputReceipt();
    deps.resetKeyboardNavigation();
    deps.publishCaretAffinity(null);
    deps.onCaretActivity();
    deps.textInput.resetTransientText();
    focusForPointer();
    deps.schedulePaint();
  };

  const onPointerDown = (event: PointerEvent): void => {
    activationHint.hide();
    if (!deps.canInteract()) {
      return;
    }
    if (pointerGesture.type !== "idle") {
      if (pointerGesture.pointerId === event.pointerId) {
        // A repeated down for the same pointer starts a new browser gesture.
        // Recover from a missed terminal event without allowing a second
        // pointer (for example a plugin control) to steal the active receipt.
        cancelPointerGesture("superseded");
      } else {
        event.preventDefault();
        return;
      }
    }
    if (deps.gestureArbiter.hasActiveGesture()) {
      event.preventDefault();
      return;
    }
    let acquiredFrame = deps.acquireFrame();
    if (acquiredFrame === null) {
      return;
    }
    event.preventDefault();
    deps.clearInputReceipt();
    deps.resetKeyboardNavigation();

    // Drop in-flight preedit on re-target (no silent Lexical commit).
    if (deps.hasActiveCompositionLease()) {
      deps.invalidateComposition();
      // The pointer coordinates describe pixels from the draft presentation.
      // Remove that draft synchronously before resolving the hit so selection
      // never consumes formal geometry while stale preedit pixels remain.
      deps.schedulePaint();
      const refreshedFrame = deps.acquireFrame();
      if (refreshedFrame === null) {
        return;
      }
      acquiredFrame = refreshedFrame;
    }

    let resolved =
      deps.resolveResizeHandle?.(event) ??
      deps.resolvePointer(event, acquiredFrame, "down");
    if (resolved === null) {
      return;
    }
    let { frame, hit } = resolved;
    let selectionTarget = resolved.selectionTarget;
    if (selectionTarget?.activation === "double-click") {
      // Preserve the current Lexical selection until the composer-owned story
      // explicitly accepts entry. Focus remains on the shared input host so a
      // rejected single click cannot leak focus to the Canvas DOM.
      focusForPointer();
      publishPointerState(null, null);
      deps.schedulePaint();
      return;
    }
    if (selectionTarget !== undefined) {
      deps.onSelectionTargetChange(selectionTarget);
    }
    const sourceRange =
      hit.block.sourceRanges?.find(
        (range) => range.start <= hit.offset && hit.offset < range.end,
      ) ??
      hit.block.sourceRanges?.find(
        (range) => range.end === hit.offset && range.start < range.end,
      );
    deps.editor.dispatchCommand(
      CANVAS_POINTER_TARGET_COMMAND,
      Object.freeze({
        nodeKey:
          hit.inlineCaret?.ownerKey ??
          hit.ownerSelectionKey ??
          sourceRange?.key ??
          hit.formattingContext?.key ??
          hit.block.key,
      }),
    );
    const atomResize = hit.atomResize;
    if (
      atomResize !== undefined &&
      deps.isFrameCurrent(frame) &&
      isAtomResizeFrameEditable(
        deps.editor,
        frame,
        atomResize.targetKey,
        atomResize.command,
      )
    ) {
      focusForPointer();
      if (
        !beginPointerGesture({
          type: "atom-resize",
          handle: atomResize.handle,
          pointerId: event.pointerId,
          frame,
          targetKey: atomResize.targetKey,
          initialWidth: atomResize.initialWidth,
          initialHeight: atomResize.initialHeight,
          preview: null,
          startClientPoint: Object.freeze({
            x: event.clientX,
            y: event.clientY,
          }),
          sourceUnitsPerClient: Object.freeze({
            x: resolved.sourceUnitsPerClient?.x ?? 1 / frame.geometry.zoom,
            y: resolved.sourceUnitsPerClient?.y ?? 1 / frame.geometry.zoom,
          }),
          config: atomResize.config,
          command: atomResize.command,
        })
      ) {
        return;
      }
      deps.editor.dispatchCommand(CANVAS_ATOM_RESIZE_ACTIVITY_COMMAND, {
        targetKey: atomResize.targetKey,
        active: true,
      });
      publishPointerState(atomResize.targetKey, atomResize.targetKey);
      publishCursor(atomResizeCursor(atomResize.handle));
      return;
    }
    const resize = hit.gridResize;
    if (
      resize !== undefined &&
      deps.isFrameCurrent(frame) &&
      isGridResizeFrameEditable(
        deps.editor,
        frame,
        resize.gridKey,
        resize.command,
      )
    ) {
      focusForPointer();
      if (
        !beginPointerGesture({
          type: "grid-resize",
          pointerId: event.pointerId,
          frame,
          gridKey: resize.gridKey,
          axis: resize.axis,
          trackIndex: resize.trackIndex,
          initialTrackSizes: resize.trackSizes,
          previewTrackSizes: null,
          minimumSize: resize.minimumSize,
          ...(resize.maximumTotalSize === undefined
            ? {}
            : { maximumTotalSize: resize.maximumTotalSize }),
          startCoordinate:
            resize.axis === "column"
              ? resolved.sourcePoint.x
              : resolved.sourcePoint.y,
          startClientCoordinate:
            resize.axis === "column" ? event.clientX : event.clientY,
          sourceUnitsPerClient:
            resize.axis === "column"
              ? (resolved.sourceUnitsPerClient?.x ?? 1 / frame.geometry.zoom)
              : (resolved.sourceUnitsPerClient?.y ?? 1 / frame.geometry.zoom),
          command: resize.command,
        })
      ) {
        return;
      }
      publishPointerState(null, null);
      publishCursor(resize.axis === "column" ? "col-resize" : "row-resize");
      return;
    }

    if (deps.editor.isEditable()) {
      const beforeSelection = deps.editor.getEditorState();
      ensureHeadlessRangeSelection(deps.editor);
      if (deps.editor.getEditorState() !== beforeSelection) {
        const refreshed = deps.acquireFrame();
        if (refreshed === null) {
          return;
        }
        acquiredFrame = refreshed;
        resolved = deps.resolvePointer(event, acquiredFrame, "down");
        if (resolved === null) {
          return;
        }
        ({ frame, hit } = resolved);
        selectionTarget = resolved.selectionTarget;
        if (selectionTarget?.activation === "double-click") {
          focusForPointer();
          publishPointerState(null, null);
          deps.schedulePaint();
          return;
        }
        if (selectionTarget !== undefined) {
          deps.onSelectionTargetChange(selectionTarget);
        }
      }
    }
    publishPointerState(hit.transientKey ?? null, hit.transientKey ?? null);
    if (hit.ownerSelectionKey !== undefined && hit.interaction === undefined) {
      if (
        deps.isFrameCurrent(frame) &&
        setNodeSelectionFromKey(
          deps.editor,
          hit.ownerSelectionKey,
          CANVAS_POINTER_SELECTION_UPDATE_TAG,
        )
      ) {
        deps.publishCaretAffinity(null);
        deps.onCaretActivity();
        deps.schedulePaint();
      }
      focusForPointer();
      return;
    }
    if (hit.selectionBehavior === "preserve") {
      // Source-free decoration interiors are deliberately inert. Canvas has no
      // native caret fallback, so preserving the current Lexical selection is
      // the cross-Surface equivalent of an uneditable DOM presentation span.
      focusForPointer();
      deps.schedulePaint();
      return;
    }
    // A control's shaped placeholder is a text decoration, but its accepted
    // hit carries the same product activation intent as an atomic visual.
    if (hit.interaction !== undefined) {
      // Activation can hand focus to a host popup. Prepare native focus before
      // dispatch, and let the product's focus decision remain authoritative.
      focusForPointer();
      const interaction = hit.interaction;
      if (!isEditableCanvasFrame(deps.editor, frame)) {
        return;
      }
      if (
        isInteractionTargetCurrent(frame, interaction) &&
        deps.isFrameCurrent(frame)
      ) {
        if (interaction.type === "dispatch-command") {
          deps.dispatch(interaction.command, interaction.payload);
        } else if (interaction.type === "activate-command") {
          deps.dispatch(
            interaction.command,
            Object.freeze({
              targetKey: interaction.targetKey,
              targetType: interaction.targetType,
              point: Object.freeze({ x: event.clientX, y: event.clientY }),
              context: interaction.context,
            }),
          );
        }
        if (hit.ownerSelectionKey !== undefined) {
          setNodeSelectionFromKey(
            deps.editor,
            hit.ownerSelectionKey,
            CANVAS_POINTER_SELECTION_UPDATE_TAG,
          );
          deps.publishCaretAffinity(null);
          deps.onCaretActivity();
        }
        deps.schedulePaint();
      }
      return;
    }
    if (
      event.shiftKey &&
      deps.isSelectionFrameCurrent(frame) &&
      !(
        hit.inlineCaret !== undefined &&
        isPresentationInlineCaretAction(
          hit.inlineOwnerPointerAction ?? hit.inlineCaret.action,
        )
      ) &&
      extendCanvasSelectionToPointerHit(
        deps.editor,
        frame,
        hit,
        deps.dispatch,
        CANVAS_POINTER_SELECTION_UPDATE_TAG,
      )
    ) {
      // Shift+click extends the existing range (DOM native semantics, then
      // the shared grid rules); it never starts a new drag anchor.
      deps.publishCaretAffinity(null);
      deps.onCaretActivity();
      deps.textInput.resetTransientText();
      focusForPointer();
      deps.schedulePaint();
      return;
    }
    if (
      !beginPointerGesture({
        type: "selection",
        pointerId: event.pointerId,
        editorState: null,
        anchor: null,
        gridSelectionActive: false,
      })
    ) {
      return;
    }
    if (applyIntent(frame, { type: "collapse", hit })) {
      pointerGesture = Object.freeze({
        type: "selection",
        pointerId: event.pointerId,
        editorState: deps.editor.getEditorState(),
        anchor: Object.freeze({
          blockKey: hit.block.key,
          offset: hit.offset,
          affinity: hit.affinity,
          ...(hit.boundary === undefined ? {} : { boundary: hit.boundary }),
          ...(hit.inlineCaret === undefined
            ? {}
            : { inlineCaret: hit.inlineCaret }),
          ...(hit.inlineOwnerPointerAction === undefined
            ? {}
            : { inlineOwnerPointerAction: hit.inlineOwnerPointerAction }),
          ...(hit.formattingContext === undefined
            ? {}
            : { formattingContext: hit.formattingContext }),
          gridPath: hit.gridPath,
        }),
        gridSelectionActive: false,
      });
    } else {
      cancelPointerGesture("authority-invalidated");
    }
    deps.textInput.resetTransientText();
    // The complete pointer selection and its gesture anchor must exist before
    // focus can flush the selection-only presentation. Native IME may consult
    // the text service as soon as the textarea becomes the first responder.
    focusForPointer();
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (
      pointerGesture.type !== "idle" &&
      event.pointerId !== pointerGesture.pointerId
    ) {
      return;
    }
    if (!deps.canInteract()) {
      activationHint.hide();
      publishPointerState(null, null);
      invalidatePointerGesture();
      publishCursor("text");
      return;
    }
    const gesture = pointerGesture;
    if (gesture.type !== "idle" && gestureReceipt?.isCurrent() !== true) {
      resetPointerGestureState();
      return;
    }
    if (gesture.type === "atom-resize") {
      if (
        !deps.isFrameCurrent(gesture.frame) ||
        !isAtomResizeFrameEditable(
          deps.editor,
          gesture.frame,
          gesture.targetKey,
          gesture.command,
        )
      ) {
        cancelPointerGesture("authority-invalidated");
        return;
      }
      const resolved = deps.resolvePointer(event, gesture.frame, "move");
      if (resolved === null || resolved.frame !== gesture.frame) {
        cancelPointerGesture("authority-invalidated");
        return;
      }
      const preview = resizeAtomForClientPoint(
        gesture,
        {
          x: event.clientX,
          y: event.clientY,
        },
        event.shiftKey,
      );
      if (preview === null) {
        cancelPointerGesture("authority-invalidated");
        return;
      }
      const unchangedPreview =
        gesture.preview?.width === preview.width &&
        gesture.preview.height === preview.height;
      pointerGesture = Object.freeze({ ...gesture, preview });
      publishCursor(atomResizeCursor(gesture.handle));
      if (!unchangedPreview) {
        deps.onAtomResizePreviewChange(preview);
      }
      return;
    }
    if (gesture.type === "grid-resize") {
      if (
        !deps.isFrameCurrent(gesture.frame) ||
        !isGridResizeFrameEditable(
          deps.editor,
          gesture.frame,
          gesture.gridKey,
          gesture.command,
        )
      ) {
        cancelPointerGesture("authority-invalidated");
        return;
      }
      const trackSizes = resizeTrackSizesForPoint(
        gesture,
        gridResizeSourcePoint(event, gesture),
      );
      const size = trackSizes[gesture.trackIndex]!;
      const unchangedPreview =
        gesture.previewTrackSizes !== null &&
        gesture.previewTrackSizes[gesture.trackIndex] === size;
      pointerGesture = Object.freeze({
        ...gesture,
        previewTrackSizes: trackSizes,
      });
      publishCursor(gesture.axis === "column" ? "col-resize" : "row-resize");
      if (!unchangedPreview) {
        deps.onGridResizePreviewChange(
          Object.freeze({
            gridKey: gesture.gridKey,
            axis: gesture.axis,
            trackIndex: gesture.trackIndex,
            trackSizes,
          }),
        );
      }
      return;
    }
    const acquiredFrame =
      gesture.type === "selection"
        ? deps.acquireSelectionFrame()
        : deps.acquireFrame();
    if (acquiredFrame === null) {
      activationHint.hide();
      publishPointerState(null, pressedTransientKey);
      return;
    }
    const resolved = deps.resolvePointer(
      event,
      acquiredFrame,
      gesture.type === "selection" ? "move" : "hover",
    );
    if (
      gesture.type === "idle" &&
      resolved?.selectionTarget?.activation === "double-click"
    ) {
      publishPointerState(null, null);
      publishCursor("default");
      const hint = resolved.selectionTarget.activationHint;
      if (hint !== undefined && deps.editor.isEditable())
        activationHint.show(hint, event.clientX, event.clientY);
      else activationHint.hide();
      return;
    }
    activationHint.hide();
    publishPointerState(
      resolved?.hit.transientKey ?? null,
      pressedTransientKey,
    );
    if (gesture.type === "idle") {
      const atomResize = resolved?.hit.atomResize;
      if (
        resolved !== null &&
        atomResize !== undefined &&
        deps.isFrameCurrent(resolved.frame) &&
        isAtomResizeFrameEditable(
          deps.editor,
          resolved.frame,
          atomResize.targetKey,
          atomResize.command,
        )
      ) {
        publishCursor(atomResizeCursor(atomResize.handle));
        return;
      }
      const resize = resolved?.hit.gridResize;
      publishCursor(
        resolved !== null &&
          resize !== undefined &&
          deps.isFrameCurrent(resolved.frame) &&
          isGridResizeFrameEditable(
            deps.editor,
            resolved.frame,
            resize.gridKey,
            resize.command,
          )
          ? resize.axis === "column"
            ? "col-resize"
            : "row-resize"
          : "text",
      );
      return;
    }
    if (
      gesture.editorState === null ||
      gesture.anchor === null ||
      deps.editor.getEditorState() !== gesture.editorState
    ) {
      cancelPointerGesture("authority-invalidated");
      return;
    }
    if (resolved === null) {
      return;
    }
    const { frame, hit } = resolved;
    if (hit.selectionBehavior === "preserve") {
      // Crossing source-free decoration chrome suspends a text drag without
      // manufacturing a caret inside that presentation-only range.
      return;
    }
    const anchor = gesture.anchor;
    const anchorScope = anchor.gridPath.at(-1);
    if (anchorScope !== undefined) {
      const focusScope = hit.gridPath.find(
        (address) => address.gridBlock.key === anchorScope.gridBlock.key,
      );
      if (focusScope === undefined) {
        // Once a table drag has promoted into a TableSelection, or when an
        // inner-table drag moves into an enclosing grid cell, keep the active
        // gesture scope without jumping grids (matches DOM TableObserver).
        // Leaving a single-cell text drag to top-level flow falls through so
        // grid normalization covers the anchor table and extends outside it.
        if (gesture.gridSelectionActive || hit.gridPath.length > 0) {
          return;
        }
      } else if (
        focusScope.cell.source.key !== anchorScope.cell.source.key ||
        gesture.gridSelectionActive
      ) {
        const selectionCommand = focusScope.grid.selectionCommand;
        if (
          selectionCommand === undefined ||
          !deps.isSelectionFrameCurrent(frame) ||
          !deps.dispatch(
            selectionCommand,
            {
              gridKey: anchorScope.gridBlock.key,
              anchorCellKey: anchorScope.cell.source.key,
              focusCellKey: focusScope.cell.source.key,
            },
            CANVAS_POINTER_SELECTION_UPDATE_TAG,
          )
        ) {
          return;
        }
        pointerGesture = Object.freeze({
          ...gesture,
          editorState: deps.editor.getEditorState(),
          gridSelectionActive: true,
        });
        deps.publishCaretAffinity(null);
        return;
      }
    }
    const outcome = applyDragRange(frame, {
      type: "range",
      anchor,
      focus: hit,
    });
    if (outcome === "range" || outcome === "grid") {
      pointerGesture = Object.freeze({
        ...gesture,
        editorState: deps.editor.getEditorState(),
        ...(outcome === "grid" ? { gridSelectionActive: true } : {}),
      });
    } else {
      return;
    }
  };

  const onPointerUp = (event: PointerEvent): void => {
    const gesture = pointerGesture;
    if (gesture.type !== "idle" && event.pointerId !== gesture.pointerId) {
      return;
    }
    publishPointerState(hoveredTransientKey, null);
    if (gesture.type === "idle") return;
    if (gesture.type === "selection") {
      completePointerGesture();
      return;
    }
    if (gesture.type === "atom-resize") {
      const finalPointer = deps.resolvePointer(event, gesture.frame, "up");
      const preview =
        finalPointer === null || finalPointer.frame !== gesture.frame
          ? null
          : resizeAtomForClientPoint(
              gesture,
              {
                x: event.clientX,
                y: event.clientY,
              },
              event.shiftKey,
            );
      const changed =
        preview !== null &&
        (preview.width !== gesture.initialWidth ||
          preview.height !== gesture.initialHeight);
      const current =
        deps.canInteract() &&
        deps.isFrameCurrent(gesture.frame) &&
        isAtomResizeFrameEditable(
          deps.editor,
          gesture.frame,
          gesture.targetKey,
          gesture.command,
        );
      completePointerGesture();
      if (current && changed && preview !== null) {
        deps.dispatch(gesture.command, preview);
        deps.schedulePaint();
      }
      return;
    }
    const preview = resizeTrackSizesForPoint(
      gesture,
      gridResizeSourcePoint(event, gesture),
    );
    const changed =
      preview[gesture.trackIndex] !==
      gesture.initialTrackSizes[gesture.trackIndex];
    const current =
      deps.canInteract() &&
      deps.isFrameCurrent(gesture.frame) &&
      isGridResizeFrameEditable(
        deps.editor,
        gesture.frame,
        gesture.gridKey,
        gesture.command,
      );
    completePointerGesture();
    if (current && changed) {
      deps.dispatch(
        gesture.command,
        Object.freeze({
          gridKey: gesture.gridKey,
          axis: gesture.axis,
          trackIndex: gesture.trackIndex,
          trackSizes: preview,
        }),
      );
      deps.schedulePaint();
    }
  };

  const onPointerCancel = (event: PointerEvent): void => {
    if (
      pointerGesture.type !== "idle" &&
      event.pointerId !== pointerGesture.pointerId
    ) {
      return;
    }
    publishPointerState(null, null);
    if (
      pointerGesture.type !== "idle" &&
      pointerGesture.pointerId === event.pointerId
    ) {
      cancelPointerGesture("pointer-cancel");
    }
  };

  const onLostPointerCapture = (event: PointerEvent): void => {
    if (
      pointerGesture.type !== "idle" &&
      pointerGesture.pointerId === event.pointerId
    ) {
      publishPointerState(null, null);
      cancelPointerGesture("lost-pointer-capture");
    }
  };

  const onPointerLeave = (event: PointerEvent): void => {
    activationHint.hide();
    if (
      pointerGesture.type !== "idle" &&
      event.pointerId !== pointerGesture.pointerId
    ) {
      return;
    }
    publishPointerState(null, null);
    if (pointerGesture.type === "idle") {
      publishCursor("text");
    }
  };

  return {
    activationHint,
    onDoubleClick,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture,
    onPointerLeave,
    publishPointerState,
    cancelPointerGesture,
    invalidatePointerGesture,
    invalidateResizeGesture,
    acceptSelectionOnlyEditorState,
    hasActiveResizeGesture: (): boolean =>
      pointerGesture.type === "grid-resize" ||
      pointerGesture.type === "atom-resize",
    resetTransientPointerState(): void {
      hoveredTransientKey = null;
      pressedTransientKey = null;
      pointerCursor = "text";
    },
  };
}
