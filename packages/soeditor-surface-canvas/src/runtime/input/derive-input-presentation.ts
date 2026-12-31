import type {
  CaretAffinity,
  CanvasScenePlacementAddress,
} from "@soeditor/render-kernel";
import type { CanvasPresentationFrame } from "../presentation/presentation-frame.js";
import type { CanvasImeDebugLog } from "../interaction/ime-debug.js";
import {
  createCanvasTextInputGeometrySnapshot,
  formalSelectionAllowsVisibleCaret,
  resolveAcceptedTextInsertionAnchor,
} from "../presentation/text-input-geometry.js";
import {
  createCanvasAcceptedInputPresentation,
  type CanvasAcceptedInputPresentation,
} from "./accepted-input-presentation.js";

interface DeriveCanvasAcceptedInputPresentationOptions {
  readonly host: HTMLElement;
  readonly zoom: number;
  readonly presentationSequence: number;
  readonly preferredStoryId: string | null;
  readonly preferredVisualAddress: Pick<
    CanvasScenePlacementAddress,
    "targetId" | "placementId"
  > | null;
  readonly affinityHint: {
    readonly blockKey: string;
    readonly offset: number;
    readonly affinity: CaretAffinity;
  } | null;
  readonly imeDebug?: CanvasImeDebugLog | null;
}

/**
 * Resolve one accepted source/placement and freeze the only snapshot consumed
 * by the visible caret and native text service for this presentation.
 */
export function deriveCanvasAcceptedInputPresentation(
  presentation: CanvasPresentationFrame,
  options: DeriveCanvasAcceptedInputPresentationOptions,
): CanvasAcceptedInputPresentation | null {
  const imeDebug = options.imeDebug ?? null;
  const anchor = resolveAcceptedTextInsertionAnchor(
    presentation,
    options.preferredStoryId,
    options.preferredVisualAddress,
    options.affinityHint,
    imeDebug,
  );
  if (anchor === null) {
    imeDebug?.("input.presentation-rejected", {
      reason: "anchor-unavailable",
      presentationSequence: options.presentationSequence,
      geometryRevision: presentation.geometryRevision,
      compositionSessionId: presentation.compositionAuthority.sessionId,
      compositionRevision: presentation.compositionAuthority.revision,
      draftLength: presentation.draft?.preedit.length ?? null,
    });
    return null;
  }
  const nativeGeometry = createCanvasTextInputGeometrySnapshot(
    options.host,
    anchor,
    options.zoom,
  );
  const lane = anchor.source === "composition-draft" ? "draft" : "formal";
  const inputPresentation = createCanvasAcceptedInputPresentation({
    authority: {
      presentationSequence: options.presentationSequence,
      geometryRevision: presentation.geometryRevision,
      lane,
      compositionRevision:
        lane === "draft" ? presentation.compositionAuthority.revision : null,
    },
    blockKey: anchor.blockKey,
    offset: anchor.offset,
    affinity: anchor.affinity,
    flowId: anchor.flowId,
    placementAddress: anchor.placementAddress,
    source: anchor.source,
    ...(anchor.lexicalPoint === undefined
      ? {}
      : { lexicalPoint: anchor.lexicalPoint }),
    ...(anchor.inlineCaret === undefined
      ? {}
      : { inlineCaret: anchor.inlineCaret }),
    ...(anchor.formattingContext === undefined
      ? {}
      : { formattingContext: anchor.formattingContext }),
    sceneCaretRect: anchor.sceneCaretRect,
    hostCssRect: nativeGeometry.caretHostCssRect,
    clientCssRect: nativeGeometry.caretClientCssRect,
    controlClientRect: nativeGeometry.controlClientRect,
    selectionClientRect: nativeGeometry.selectionClientRect,
    visibleCaret: formalSelectionAllowsVisibleCaret(presentation),
  });
  if (imeDebug !== null) {
    imeDebug("input.presentation-derived", {
      authority: inputPresentation.authority,
      source: inputPresentation.source,
      blockKey: inputPresentation.blockKey,
      offset: inputPresentation.offset,
      affinity: inputPresentation.affinity,
      flowId: inputPresentation.flowId,
      placementAddress: inputPresentation.placementAddress,
      sceneCaretRect: inputPresentation.sceneCaretRect,
      hostCssRect: inputPresentation.hostCssRect,
      clientCssRect: inputPresentation.clientCssRect,
      controlClientRect: inputPresentation.controlClientRect,
      selectionClientRect: inputPresentation.selectionClientRect,
      visibleCaret: inputPresentation.visibleCaret,
    });
  }
  return inputPresentation;
}

/** Finalize one frame so paint, visible caret and native input share authority. */
export function finalizeCanvasInputPresentation(
  presentation: CanvasPresentationFrame,
  options: DeriveCanvasAcceptedInputPresentationOptions,
): CanvasPresentationFrame {
  const inputPresentation = deriveCanvasAcceptedInputPresentation(
    presentation,
    options,
  );
  return Object.freeze({
    ...presentation,
    inputPresentation,
    // A replacement anchor serves native IME at the range start; it does not
    // own the pointer gesture's selection instance or its focused endpoint.
    selectionAddress:
      inputPresentation?.visibleCaret !== true
        ? presentation.selectionAddress
        : Object.freeze({
            targetId: inputPresentation.placementAddress.targetId,
            placementId: inputPresentation.placementAddress.placementId,
          }),
  });
}

/** Re-materialize viewport CSS geometry without resolving source or placement. */
export function refreshCanvasAcceptedInputPresentationGeometry(
  snapshot: CanvasAcceptedInputPresentation,
  host: HTMLElement,
  zoom: number,
  presentationSequence: number,
  imeDebug: CanvasImeDebugLog | null = null,
): CanvasAcceptedInputPresentation {
  const geometry = createCanvasTextInputGeometrySnapshot(host, snapshot, zoom);
  const refreshed = createCanvasAcceptedInputPresentation({
    ...snapshot,
    authority: {
      ...snapshot.authority,
      presentationSequence,
    },
    hostCssRect: geometry.caretHostCssRect,
    clientCssRect: geometry.caretClientCssRect,
    controlClientRect: geometry.controlClientRect,
    selectionClientRect: geometry.selectionClientRect,
  });
  if (imeDebug !== null) {
    imeDebug("input.presentation-refreshed", {
      previousAuthority: snapshot.authority,
      authority: refreshed.authority,
      placementAddress: refreshed.placementAddress,
      sceneCaretRect: refreshed.sceneCaretRect,
      hostCssRect: refreshed.hostCssRect,
      clientCssRect: refreshed.clientCssRect,
      controlClientRect: refreshed.controlClientRect,
      hostScrollLeft: host.scrollLeft,
      hostScrollTop: host.scrollTop,
      zoom,
    });
  }
  return refreshed;
}
