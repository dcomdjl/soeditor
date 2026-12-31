import {
  createCanvasPointerController,
  type CanvasPointerController,
  type CanvasPointerInputDeps,
} from "./pointer-controller.js";
import { isEditableCanvasFrame } from "./pointer-gesture.js";
import { type LexicalCommand } from "lexical";
import type { CaretAffinity } from "@soeditor/render-kernel";

import type { CompositionSession } from "./ime-composition.js";
import { canComposeAtSelection } from "./ime-composition.js";
import type { SurfaceCompositionActivity } from "@soeditor/core/surface";
import { canEditAtSelection } from "../editability.js";
import type { AcceptedCanvasFrame } from "../frame.js";
import {
  dispatchCanvasDeletionFromAcceptedFrame,
  continueCanvasDeletionFromAcceptedFrame,
  readAcceptedCanvasDeletionIntent,
} from "./accepted-deletion.js";
import {
  createCanvasKeyboardController,
  type CanvasKeyboardController,
} from "./keyboard-controller.js";
import {
  createCanvasTextInputController,
  type CanvasTextInputController,
} from "./text-input-controller.js";
import type { CanvasNativeCompositionEvent } from "./native-text-input.js";
import type { CanvasImeDebugLog } from "./ime-debug.js";
import type { CanvasDeletionIntent } from "../selection/deletion-intent.js";
import {
  type CanvasDeleteDirection,
  type CanvasDeleteGranularity,
} from "../selection/navigation.js";
import {
  readCanvasSelectionMapping,
  isWholeOwnerNodeSelection,
} from "../selection/selection-reader.js";
import {
  selectionAllowsGridRangeMutation,
  visualSelectionHasPresentationCaret,
} from "../selection/selection-views.js";

interface CanvasInteractionDeps extends CanvasPointerInputDeps {
  readonly ownsFocusTarget: (target: EventTarget | null) => boolean;
  readonly onFocusChange: (focused: boolean, event?: FocusEvent) => void;
  readonly onCompositionActivityChange: (
    activity: SurfaceCompositionActivity | null,
  ) => void;
  readonly onCaretAffinity: (
    affinity: {
      readonly blockKey: string;
      readonly offset: number;
      readonly affinity: CaretAffinity;
    } | null,
  ) => void;
  /** Flush accepted input geometry synchronously at native IME boundaries. */
  readonly flushInputPresentation: () => void;
  readonly imeDebug: CanvasImeDebugLog | null;
  readonly composition: CompositionSession;
  /** Escalate a synchronous event-boundary failure into Surface terminal fail. */
  readonly onError: (error: unknown) => void;
}

interface CanvasInteractionBindings {
  bind(): void;
  unbind(): void;
  /** Whether text or structural IME input currently owns the Surface. */
  hasActiveCompositionLease(): boolean;
  invalidateComposition(): void;
  /** Retain only a live selection drag across a runtime-classified selection update. */
  acceptSelectionOnlyEditorState(
    editorState: AcceptedCanvasFrame["editorState"],
  ): void;
  /** Cancel any Surface-owned pointer gesture after accepted authority changes. */
  invalidatePointerGesture(): void;
  invalidateResizeGesture(): void;
}

/**
 * Pointer / keyboard / focus / IME listeners for the canvas surface.
 */
export function createCanvasInteraction(
  deps: CanvasInteractionDeps,
): CanvasInteractionBindings {
  const pointerTarget = deps.pointerTarget;
  let keyboardController: CanvasKeyboardController;
  let textInputController: CanvasTextInputController;
  let caretAffinity: {
    readonly blockKey: string;
    readonly offset: number;
    readonly affinity: CaretAffinity;
  } | null = null;
  let pointer: CanvasPointerController;
  let terminalFailureReported = false;

  const dispatch = <TPayload>(
    command: LexicalCommand<TPayload>,
    payload: TPayload,
    updateTag?: string,
  ): boolean => {
    let handled = false;
    if (updateTag === undefined) {
      handled = deps.editor.dispatchCommand(command, payload);
    } else {
      deps.editor.update(
        () => {
          handled = deps.editor.dispatchCommand(command, payload);
        },
        { discrete: true, tag: updateTag },
      );
    }
    if (handled) {
      // Command dispatches create a normal Lexical update. Canvas has no DOM
      // reconciliation tick to hide that pending state, so commit before the
      // next accepted-frame lookup or native input event can observe it.
      deps.editor.read(() => undefined);
    }
    return handled;
  };

  const isEditableFrame = (frame: AcceptedCanvasFrame): boolean =>
    isEditableCanvasFrame(deps.editor, frame);

  const canEditFrameSelection = (frame: AcceptedCanvasFrame): boolean =>
    isEditableFrame(frame) && canEditAtSelection(frame);

  const canComposeFrame = (frame: AcceptedCanvasFrame): boolean =>
    canEditFrameSelection(frame) && canComposeAtSelection(frame);

  const canMutateFrameSelection = (frame: AcceptedCanvasFrame): boolean => {
    const mapping = readCanvasSelectionMapping(
      frame.editorState,
      frame.formalLayout.blocks,
    );
    if (mapping.kind === "mapped-standard") {
      return (
        !visualSelectionHasPresentationCaret(mapping.visual) &&
        selectionAllowsGridRangeMutation(
          frame.editorState,
          frame.formalLayout.blocks,
          mapping.visual,
        )
      );
    }
    // Product-owned custom selections retain their command semantics. An empty
    // root may accept its first real edit. Unmapped standard selections and a
    // missing selection in non-empty content always fail closed.
    return mapping.kind === "custom" || mapping.kind === "empty-root";
  };
  const isWholeOwnerSelection = (frame: AcceptedCanvasFrame): boolean =>
    isWholeOwnerNodeSelection(frame.editorState, frame.formalLayout.blocks);

  const publishCaretAffinity = (
    next: {
      readonly blockKey: string;
      readonly offset: number;
      readonly affinity: CaretAffinity;
    } | null,
  ): void => {
    caretAffinity = next;
    deps.onCaretAffinity(next);
  };

  const deletionKernel = {
    editor: deps.editor,
    acquireFrame: deps.acquireFrame,
    isFrameCurrent: deps.isFrameCurrent,
    canMutateFrameSelection,
    onHandled() {
      publishCaretAffinity(null);
      keyboardController.resetNavigation();
    },
  };
  const dispatchCanvasDeletion = (
    frame: AcceptedCanvasFrame,
    direction: CanvasDeleteDirection,
    granularity: CanvasDeleteGranularity,
    updateTag?: string,
  ): boolean =>
    dispatchCanvasDeletionFromAcceptedFrame(
      deletionKernel,
      frame,
      direction,
      granularity,
      updateTag,
    );
  const continueCanvasDeletion = (
    frame: AcceptedCanvasFrame,
    direction: CanvasDeleteDirection,
    granularity: CanvasDeleteGranularity,
    updateTag?: string,
    precomputedIntent?: CanvasDeletionIntent | null,
  ): boolean =>
    continueCanvasDeletionFromAcceptedFrame(
      deletionKernel,
      frame,
      direction,
      granularity,
      updateTag,
      precomputedIntent,
    );

  keyboardController = createCanvasKeyboardController({
    editor: deps.editor,
    acquireFrame: deps.acquireFrame,
    canInteract: deps.canInteract,
    isFrameCurrent: deps.isFrameCurrent,
    isEditableFrame,
    canEditFrameSelection,
    canMutateFrameSelection,
    dispatch,
    continueCanvasDeletion,
    readCanvasDeletionIntent(frame, direction, granularity) {
      return readAcceptedCanvasDeletionIntent(frame, direction, granularity);
    },
    getCaretAffinity: () => caretAffinity,
    publishCaretAffinity,
    beginKeyInteraction: () => textInputController.clearInputReceipt(),
    hasStructuralCompositionLease: () =>
      textInputController.hasStructuralCompositionLease(),
    invalidateComposition: () => textInputController.invalidateComposition(),
    hasActiveResizeGesture: () => pointer.hasActiveResizeGesture(),
    cancelResizeGesture: () =>
      pointer.cancelPointerGesture("authority-invalidated"),
    onCaretActivity: deps.onCaretActivity,
    blurInput() {
      // Focus loss is published by the resulting focusout (loseSurfaceFocus).
      deps.textInput.blur();
      deps.host.blur();
    },
    schedulePaint: deps.schedulePaint,
    flushInputPresentation: deps.flushInputPresentation,
  });

  textInputController = createCanvasTextInputController({
    editor: deps.editor,
    resetTransientText: () => deps.textInput.resetTransientText(),
    composition: deps.composition,
    acquireFrame: deps.acquireFrame,
    canInteract: deps.canInteract,
    canEditFrameSelection,
    canComposeFrame,
    canMutateFrameSelection,
    isWholeOwnerSelection,
    isFrameCurrent: deps.isFrameCurrent,
    dispatch,
    dispatchCanvasDeletion,
    continueCanvasDeletion,
    publishCaretAffinity,
    resetKeyboardNavigation: keyboardController.resetNavigation,
    onCompositionActivityChange: deps.onCompositionActivityChange,
    onCaretActivity: deps.onCaretActivity,
    schedulePaint: deps.schedulePaint,
    flushInputPresentation: deps.flushInputPresentation,
    imeDebug: deps.imeDebug,
  });

  pointer = createCanvasPointerController({
    ...deps,
    dispatch,
    publishCaretAffinity,
    clearInputReceipt: () => textInputController.clearInputReceipt(),
    resetKeyboardNavigation: () => keyboardController.resetNavigation(),
    hasActiveCompositionLease: () =>
      textInputController.hasActiveCompositionLease(),
    invalidateComposition: () => textInputController.invalidateComposition(),
  });
  const activationHint = pointer.activationHint;

  const loseSurfaceFocus = (event?: FocusEvent): void => {
    pointer.invalidatePointerGesture();
    if (textInputController.hasActiveCompositionLease()) {
      textInputController.invalidateComposition();
    } else {
      textInputController.clearInputReceipt();
    }
    keyboardController.resetNavigation();
    deps.onFocusChange(false, event);
    deps.schedulePaint();
  };

  const onFocusIn = (event: FocusEvent): void => {
    if (!deps.canInteract()) {
      return;
    }
    // Focus notification owns blink only. The explicit focus handoff prepares
    // input geometry after the pointer-authored selection is complete; a
    // generic render request here could replace its accepted gesture frame.
    deps.onFocusChange(true, event);
  };

  const onFocusOut = (event: FocusEvent): void => {
    activationHint.hide();
    if (!deps.canInteract()) {
      return;
    }
    const next = event.relatedTarget;
    if (deps.ownsFocusTarget(next)) {
      return;
    }
    loseSurfaceFocus(event);
  };

  const failInteraction = (
    event: { preventDefault(): void },
    cause: unknown,
  ): void => {
    event.preventDefault();
    if (terminalFailureReported) {
      return;
    }
    terminalFailureReported = true;
    const cleanupErrors: unknown[] = [];
    const attempt = (cleanup: () => void): void => {
      try {
        cleanup();
      } catch (error) {
        cleanupErrors.push(error);
      }
    };
    attempt(() => pointer.cancelPointerGesture("authority-invalidated"));
    try {
      cleanupErrors.push(...textInputController.cleanupAfterFailure());
    } catch (error) {
      cleanupErrors.push(error);
    }
    caretAffinity = null;
    keyboardController.resetNavigation();
    pointer.resetTransientPointerState();
    deps.onError(
      cleanupErrors.length === 0
        ? cause
        : new AggregateError(
            [cause, ...cleanupErrors],
            "Canvas interaction failed and transient cleanup also failed",
          ),
    );
  };

  const guardEvent = <TEvent extends { preventDefault(): void }>(
    handler: (event: TEvent) => void,
  ): ((event: TEvent) => void) => {
    return (event): void => {
      if (terminalFailureReported) {
        event.preventDefault();
        return;
      }
      try {
        handler(event);
      } catch (error) {
        failInteraction(event, error);
      }
    };
  };

  // External helpers can bubble events through the scroll host. Only the
  // editor's own nodes participate in input, focus and gesture routing.
  const guardHostEvent = <T extends Event>(handler: (event: T) => void) =>
    guardEvent<T>((event) => {
      if (deps.ownsFocusTarget(event.target)) handler(event);
    });
  const guardedDoubleClick = guardHostEvent(pointer.onDoubleClick);
  const guardedPointerDown = guardHostEvent(pointer.onPointerDown);
  const guardedPointerMove = guardHostEvent(pointer.onPointerMove);
  const guardedPointerUp = guardHostEvent(pointer.onPointerUp);
  const guardedPointerCancel = guardHostEvent<PointerEvent>(
    pointer.onPointerCancel,
  );
  const guardedLostPointerCapture = guardHostEvent(
    pointer.onLostPointerCapture,
  );
  const guardedPointerLeave = guardHostEvent<PointerEvent>(
    pointer.onPointerLeave,
  );
  const guardedBeforeInput = guardEvent(textInputController.onBeforeInput);
  const guardedImeInput = guardEvent(textInputController.onImeInput);
  const guardedCompositionStart = guardEvent<CanvasNativeCompositionEvent>(
    () => {
      // Native composition takes the Surface input lease before any bookmark
      // is read. The shared arbiter also cancels controls/isolated overlays,
      // so no second persistent owner survives beside the IME session.
      deps.gestureArbiter.cancelActive("composition-start");
      textInputController.onCompositionStart();
    },
  );
  const guardedCompositionUpdate = guardEvent(
    textInputController.onCompositionUpdate,
  );
  const guardedCompositionEnd = guardEvent(
    textInputController.onCompositionEnd,
  );
  const guardedCopy = guardEvent(textInputController.onCopy);
  const guardedCut = guardEvent(textInputController.onCut);
  const guardedPaste = guardEvent(textInputController.onPaste);
  const guardedKeyDown = guardHostEvent(keyboardController.onKeyDown);
  const guardedFocusIn = guardHostEvent<FocusEvent>(onFocusIn);
  const guardedFocusOut = guardHostEvent(onFocusOut);
  let unbindTextInput: (() => void) | null = null;
  let unbindClipboardCommands: (() => void) | null = null;

  return {
    bind(): void {
      activationHint.bind();
      pointerTarget.addEventListener("dblclick", guardedDoubleClick);
      pointerTarget.addEventListener("pointerdown", guardedPointerDown);
      pointerTarget.addEventListener("pointermove", guardedPointerMove);
      pointerTarget.addEventListener("pointerup", guardedPointerUp);
      pointerTarget.addEventListener("pointercancel", guardedPointerCancel);
      pointerTarget.addEventListener(
        "lostpointercapture",
        guardedLostPointerCapture,
      );
      pointerTarget.addEventListener("pointerleave", guardedPointerLeave);
      unbindTextInput = deps.textInput.bind({
        beforeInput: guardedBeforeInput,
        input: guardedImeInput,
        compositionStart: guardedCompositionStart,
        compositionUpdate: guardedCompositionUpdate,
        compositionEnd: guardedCompositionEnd,
        copy: guardedCopy,
        cut: guardedCut,
        paste: guardedPaste,
      });
      const ownerWindow = deps.host.ownerDocument.defaultView;
      if (ownerWindow !== null) {
        unbindClipboardCommands = textInputController.bindClipboardCommands(
          ownerWindow as Window & typeof globalThis,
        );
      }
      deps.host.addEventListener("keydown", guardedKeyDown);
      deps.host.addEventListener("focusin", guardedFocusIn);
      deps.host.addEventListener("focusout", guardedFocusOut);
    },
    unbind(): void {
      activationHint.unbind();
      pointerTarget.removeEventListener("dblclick", guardedDoubleClick);
      pointer.cancelPointerGesture("surface-disposed");
      textInputController.clearInputReceipt();
      caretAffinity = null;
      keyboardController.resetNavigation();
      pointer.publishPointerState(null, null);
      pointerTarget.removeEventListener("pointerdown", guardedPointerDown);
      pointerTarget.removeEventListener("pointermove", guardedPointerMove);
      pointerTarget.removeEventListener("pointerup", guardedPointerUp);
      pointerTarget.removeEventListener("pointercancel", guardedPointerCancel);
      pointerTarget.removeEventListener(
        "lostpointercapture",
        guardedLostPointerCapture,
      );
      pointerTarget.removeEventListener("pointerleave", guardedPointerLeave);
      unbindClipboardCommands?.();
      unbindClipboardCommands = null;
      unbindTextInput?.();
      unbindTextInput = null;
      deps.host.removeEventListener("keydown", guardedKeyDown);
      deps.host.removeEventListener("focusin", guardedFocusIn);
      deps.host.removeEventListener("focusout", guardedFocusOut);
    },
    hasActiveCompositionLease(): boolean {
      return textInputController.hasActiveCompositionLease();
    },
    invalidateComposition: textInputController.invalidateComposition,
    acceptSelectionOnlyEditorState: pointer.acceptSelectionOnlyEditorState,
    invalidatePointerGesture: pointer.invalidatePointerGesture,
    invalidateResizeGesture: pointer.invalidateResizeGesture,
  };
}
