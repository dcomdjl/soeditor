import type { CanvasAcceptedInputPresentation } from "../input/accepted-input-presentation.js";
import { refreshCanvasAcceptedInputPresentationGeometry } from "../input/derive-input-presentation.js";
import type { createCanvasInputPresentationController } from "../input/input-presentation-controller.js";
import type { CanvasImeDebugLog } from "../interaction/ime-debug.js";
import type { CompositionAuthorityReceipt } from "../interaction/ime-composition.js";
import type { createCaretBlinkController } from "../paint-scheduler.js";
import type { createCanvasAtomResizeOverlay } from "./atom-resize-overlay.js";
import {
  canvasCaretDebugSnapshot,
  canvasImeDebugMaterializedInput,
} from "./canvas-surface-runtime-debug.js";
import type { CanvasSurfaceRuntimeState } from "./canvas-surface-runtime-state.js";
import type { attachCanvasCaretDebug } from "./caret-debug.js";
import type { createCanvasInlineInteraction } from "./inline-interaction.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";

/**
 * Rematerialize native input, caret and inline/atom chrome from the accepted
 * presentation. Scroll and zoom only move the already accepted scene rect.
 * Returns false when no current accepted input geometry could be applied.
 */
export function renderCanvasAcceptedInputPresentation(deps: {
  readonly state: CanvasSurfaceRuntimeState;
  readonly host: HTMLElement;
  readonly caretOverlay: HTMLElement;
  readonly textInputTarget: HTMLElement;
  readonly inputPresentationController: ReturnType<
    typeof createCanvasInputPresentationController
  >;
  readonly blink: ReturnType<typeof createCaretBlinkController>;
  readonly imeDebug: CanvasImeDebugLog | null;
  readonly caretDebug: ReturnType<typeof attachCanvasCaretDebug>;
  readonly atomResizeOverlay: ReturnType<
    typeof createCanvasAtomResizeOverlay
  > | null;
  readonly inlineInteraction: ReturnType<
    typeof createCanvasInlineInteraction
  > | null;
  readonly isPresentationCurrent: (
    presentation: CanvasPresentationFrame,
  ) => boolean;
  readonly repaintAccepted: (presentation: CanvasPresentationFrame) => void;
  readonly getZoom: () => number;
  readonly getCompositionAuthority: () => CompositionAuthorityReceipt;
}): boolean {
  const {
    state,
    inputPresentationController,
    imeDebug,
    caretDebug,
    blink,
    inlineInteraction,
  } = deps;
  const presentation = state.accepted;
  deps.atomResizeOverlay?.render(
    presentation !== null && deps.isPresentationCurrent(presentation)
      ? presentation
      : null,
  );
  inlineInteraction?.render(
    presentation !== null && deps.isPresentationCurrent(presentation)
      ? presentation
      : null,
  );
  if (
    presentation !== null &&
    deps.isPresentationCurrent(presentation) &&
    inlineInteraction?.takePaintChange()
  ) {
    deps.repaintAccepted(presentation);
  }
  const zoom = deps.getZoom();
  if (presentation === null || !deps.isPresentationCurrent(presentation)) {
    imeDebug?.("input.materialization-cleared", {
      reason:
        presentation === null
          ? "no-accepted-presentation"
          : "stale-accepted-presentation",
      nextPresentationSequence: state.inputPresentationSequence + 1,
      acceptedGeometryRevision: presentation?.geometryRevision ?? null,
      acceptedCompositionAuthority: presentation?.compositionAuthority ?? null,
      currentCompositionAuthority: deps.getCompositionAuthority(),
    });
    inputPresentationController.clear(++state.inputPresentationSequence);
    inputPresentationController.setCaretVisible(false);
    caretDebug?.publish(null);
    return false;
  }
  const acceptedInput = presentation.inputPresentation;
  if (acceptedInput === null) {
    imeDebug?.("input.materialization-cleared", {
      reason: "accepted-input-unavailable",
      nextPresentationSequence: state.inputPresentationSequence + 1,
      geometryRevision: presentation.geometryRevision,
      compositionAuthority: presentation.compositionAuthority,
      draftLength: presentation.draft?.preedit.length ?? null,
    });
    inputPresentationController.clear(++state.inputPresentationSequence);
    inputPresentationController.setCaretVisible(false);
    caretDebug?.publish(null);
    return true;
  }
  // Scroll and zoom only rematerialize the already accepted scene rect.
  // Source/selection/placement resolution is forbidden in this late path.
  const materialized: CanvasAcceptedInputPresentation =
    refreshCanvasAcceptedInputPresentationGeometry(
      acceptedInput,
      deps.host,
      zoom,
      ++state.inputPresentationSequence,
      imeDebug,
    );
  if (!inputPresentationController.apply(materialized)) {
    imeDebug?.("input.materialization-rejected", {
      reason: "controller-rejected",
      authority: materialized.authority,
      placementAddress: materialized.placementAddress,
      currentAuthority:
        inputPresentationController.getCurrent()?.authority ?? null,
    });
    inputPresentationController.setCaretVisible(false);
    caretDebug?.publish(null);
    return false;
  }
  inputPresentationController.setCaretVisible(
    state.focused && blink.isVisible(),
  );
  if (materialized.visibleCaret) {
    state.activeVisualAddress = Object.freeze({
      targetId: materialized.placementAddress.targetId,
      placementId: materialized.placementAddress.placementId,
    });
  }
  if (imeDebug !== null) {
    imeDebug(
      "input.materialized",
      canvasImeDebugMaterializedInput(materialized, {
        focused: state.focused,
        blinkVisible: blink.isVisible(),
        caretOverlay: deps.caretOverlay,
        textInputTarget: deps.textInputTarget,
      }),
    );
  }
  caretDebug?.publish(canvasCaretDebugSnapshot(materialized, state.focused));
  return true;
}
