import { BLUR_COMMAND, FOCUS_COMMAND, type LexicalEditor } from "lexical";
import type {
  SurfaceCompositionPublisher,
  createSurfaceLifecycle,
} from "@soeditor/core/surface";
import { createCanvasInteraction } from "../interaction/canvas-interaction.js";
import type { CompositionSession } from "../interaction/ime-composition.js";
import type { CanvasImeDebugLog } from "../interaction/ime-debug.js";
import type { CanvasNativeTextInputBackend } from "../interaction/native-text-input.js";
import type { CanvasSurfaceGestureArbiter } from "../interaction/surface-gesture-arbiter.js";
import type { createCanvasEditorInvalidationState } from "../invalidation/canvas-editor-invalidation.js";
import { createCanvasInputFocusHandoff } from "../input/input-focus-handoff.js";
import type { createCanvasInputPresentationController } from "../input/input-presentation-controller.js";
import { ensureHeadlessRangeSelection } from "../selection/headless-selection.js";
import type {
  createCaretBlinkController,
  CanvasRenderInvalidation,
} from "../paint-scheduler.js";
import type { createCanvasAtomResizeOverlay } from "./atom-resize-overlay.js";
import type { createCanvasAcceptedPresentationAuthority } from "./canvas-accepted-authority.js";
import { managedCanvasSurfaceFailure } from "./canvas-surface-failure.js";
import type { CanvasSurfaceRuntimeState } from "./canvas-surface-runtime-state.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";
import type { createCanvasVisualTargetHost } from "./target-host.js";

/**
 * Create the Canvas pointer/keyboard/IME interaction owner and route its
 * notifications into runtime state, caret blink and paint scheduling.
 * The caller binds the returned interaction.
 */
export function createCanvasSurfaceInteraction(deps: {
  readonly state: CanvasSurfaceRuntimeState;
  readonly lifecycle: ReturnType<typeof createSurfaceLifecycle>;
  readonly editor: LexicalEditor;
  readonly host: HTMLDivElement;
  readonly textInput: CanvasNativeTextInputBackend;
  readonly imeDebug: CanvasImeDebugLog | null;
  readonly composition: CompositionSession;
  readonly surfaceComposition: SurfaceCompositionPublisher;
  readonly gestureArbiter: CanvasSurfaceGestureArbiter;
  readonly acceptedAuthority: ReturnType<
    typeof createCanvasAcceptedPresentationAuthority
  >;
  readonly targetHost: ReturnType<typeof createCanvasVisualTargetHost>;
  readonly editorInvalidation: ReturnType<
    typeof createCanvasEditorInvalidationState
  >;
  readonly inputFocusHandoff: ReturnType<typeof createCanvasInputFocusHandoff>;
  readonly blink: ReturnType<typeof createCaretBlinkController>;
  readonly getAtomResizeOverlay: () => ReturnType<
    typeof createCanvasAtomResizeOverlay
  > | null;
  readonly schedule: (invalidation?: CanvasRenderInvalidation) => void;
  readonly retainHostOwnership: () => boolean;
  readonly flushPendingFrame: () => void;
  readonly renderAcceptedInputPresentation: () => boolean;
  readonly publishSurfaceFocus: (next: boolean, event?: FocusEvent) => boolean;
}): ReturnType<typeof createCanvasInteraction> {
  const {
    state,
    lifecycle,
    editor,
    host,
    textInput,
    imeDebug,
    composition,
    surfaceComposition,
    gestureArbiter,
    acceptedAuthority,
    targetHost,
    editorInvalidation,
    inputFocusHandoff,
    blink,
    schedule,
  } = deps;
  return createCanvasInteraction({
    imeDebug,
    editor,
    pointerTarget: host,
    host,
    textInput,
    focusTextInput: () => inputFocusHandoff.focus(),
    acquireFrame: acceptedAuthority.acquireFrame,
    acquireSelectionFrame: acceptedAuthority.acquireSelectionFrame,
    isFrameCurrent: acceptedAuthority.isFrameCurrent,
    isSelectionFrameCurrent: acceptedAuthority.isSelectionFrameCurrent,
    gestureArbiter,
    canInteract: () => lifecycle.canInteract() && deps.retainHostOwnership(),
    onError(error) {
      lifecycle.fail(
        managedCanvasSurfaceFailure(error, {
          diagnosticCode: "SURFACE_INTERACTION_FAILED",
          stage: "interaction",
          safeMessage: "Canvas surface interaction failed",
          capability: "canvas-input",
        }),
      );
    },
    composition,
    ownsFocusTarget: (target) => targetHost.ownsNode(target),
    resolveResizeHandle: (event) =>
      deps.getAtomResizeOverlay()?.resolveHandle(event) ?? null,
    resolvePointer: (event, frame, phase) =>
      acceptedAuthority.resolvePointer(event, frame, phase),
    onSelectionTargetChange(target) {
      state.activeStoryId = target.storyId;
      state.activeVisualAddress = Object.freeze({
        targetId: target.targetId,
        placementId: target.placementId,
      });
    },
    onFocusChange(next, event) {
      const changed = deps.publishSurfaceFocus(next, event);
      if (!changed) {
        return;
      }
      if (next) {
        blink.restart();
      } else {
        blink.stop();
      }
    },
    onCompositionActivityChange(activity) {
      surfaceComposition.publish(activity);
    },
    onCaretAffinity(next) {
      state.visualAffinity = next === null ? null : Object.freeze({ ...next });
    },
    onCaretActivity() {
      if (state.focused) {
        blink.restart();
      }
    },
    onPointerStateChange(next) {
      state.pointerPaintState = Object.freeze({ ...next });
      schedule("paint");
    },
    onGridResizePreviewChange(next) {
      if (next !== null) {
        state.resizePreview = next;
      } else if (
        state.resizePreview !== null &&
        "gridKey" in state.resizePreview
      ) {
        state.resizePreview = null;
      }
      schedule("paint");
    },
    onAtomResizePreviewChange(next) {
      if (next !== null) {
        state.resizePreview = next;
      } else if (
        state.resizePreview !== null &&
        "targetKey" in state.resizePreview
      ) {
        state.resizePreview = null;
      }
      schedule("paint");
    },
    onCursorChange(cursor) {
      host.style.cursor = cursor;
      targetHost.setCursor(cursor);
    },
    schedulePaint: () =>
      schedule(
        editorInvalidation.hasPendingSelectionEditorState(
          editor.getEditorState(),
        )
          ? "paint"
          : "layout",
      ),
    flushInputPresentation() {
      if (!lifecycle.canInteract()) {
        return;
      }
      editor.read(() => undefined);
      deps.flushPendingFrame();
      // A rejected candidate can defer the next render, but native input
      // cannot retain its old authority until that animation frame. Check
      // the latest accepted presentation so a reentrant publication wins.
      if (
        state.accepted === null ||
        !acceptedAuthority.isPresentationCurrent(state.accepted)
      ) {
        deps.renderAcceptedInputPresentation();
      }
    },
  });
}

/** Publish a Surface focus transition to Lexical; false when unchanged. */
export function publishCanvasSurfaceFocus(
  state: CanvasSurfaceRuntimeState,
  editor: LexicalEditor,
  ownerWindow: Window & typeof globalThis,
  next: boolean,
  event?: FocusEvent,
): boolean {
  if (state.focused === next) {
    return false;
  }
  state.focused = next;
  const payload =
    event ??
    new ownerWindow.FocusEvent(next ? "focus" : "blur", {
      relatedTarget: null,
    });
  editor.dispatchCommand(next ? FOCUS_COMMAND : BLUR_COMMAND, payload);
  return true;
}

/**
 * Native input focus handoff: materialize accepted input geometry before the
 * shared text input becomes the first responder.
 */
export function createCanvasSurfaceInputFocusHandoff(deps: {
  readonly state: CanvasSurfaceRuntimeState;
  readonly lifecycle: ReturnType<typeof createSurfaceLifecycle>;
  readonly editor: LexicalEditor;
  readonly host: HTMLDivElement;
  readonly textInput: CanvasNativeTextInputBackend;
  readonly imeDebug: CanvasImeDebugLog | null;
  readonly inputPresentationController: ReturnType<
    typeof createCanvasInputPresentationController
  >;
  readonly isPresentationCurrent: (
    presentation: CanvasPresentationFrame,
  ) => boolean;
  readonly retainHostOwnership: () => boolean;
  readonly flushPendingFrame: () => void;
  readonly renderAcceptedInputPresentation: () => boolean;
}): ReturnType<typeof createCanvasInputFocusHandoff> {
  const { state, lifecycle, editor, imeDebug, retainHostOwnership } = deps;
  return createCanvasInputFocusHandoff({
    host: deps.host,
    textInput: deps.textInput,
    prepareSurface() {
      if (lifecycle.getState() === "attaching") {
        deps.flushPendingFrame();
      }
      return lifecycle.canInteract() && retainHostOwnership();
    },
    prepareInput(initializeSelection) {
      if (!lifecycle.canInteract() || !retainHostOwnership()) return false;
      // Flush focus-command updates before choosing any default insertion point.
      editor.read(() => undefined);
      if (initializeSelection) ensureHeadlessRangeSelection(editor);
      if (
        state.accepted === null ||
        !deps.isPresentationCurrent(state.accepted)
      ) {
        deps.flushPendingFrame();
      }
      if (!lifecycle.canInteract() || !deps.renderAcceptedInputPresentation())
        return false;
      const prepared = deps.inputPresentationController.getCurrent();
      imeDebug?.("input.focus-prepared", {
        authority: prepared?.authority ?? null,
        hostCssRect: prepared?.hostCssRect ?? null,
        clientCssRect: prepared?.clientCssRect ?? null,
      });
      return true;
    },
  });
}
