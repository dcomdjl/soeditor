import type {
  LayoutRect,
  CanvasInlineCaretStop,
  ParagraphFormattingContextAddress,
  CanvasSceneLogicalSourcePoint,
  CaretAffinity,
  CanvasScenePlacementAddress,
} from "@soeditor/render-kernel";

type CanvasAcceptedInputLane = "formal" | "draft";

/**
 * Data-only identity for the accepted presentation that owns native input.
 *
 * `presentationSequence` is monotonic for one Surface lifetime. A draft also
 * freezes the composition revision that produced it so an older native event
 * cannot move the text service after a newer preedit has been accepted.
 */
interface CanvasAcceptedInputAuthorityIdentity {
  readonly presentationSequence: number;
  readonly geometryRevision: number;
  readonly lane: CanvasAcceptedInputLane;
  readonly compositionRevision: number | null;
}

/**
 * One immutable, accepted position shared by Canvas caret presentation and
 * the native text-input backend.
 *
 * This DTO deliberately contains no EditorState, selection, scene, paragraph,
 * or DOM identity. Those authorities must already have been resolved before
 * the snapshot crosses into the materialization owner.
 */
export interface CanvasAcceptedInputPresentation {
  readonly authority: CanvasAcceptedInputAuthorityIdentity;
  readonly blockKey: string;
  readonly offset: number;
  readonly affinity: CaretAffinity;
  readonly flowId: string;
  readonly placementAddress: CanvasScenePlacementAddress;
  /** Diagnostic-only source lane; it never participates in mutation. */
  readonly source: "formal-selection" | "composition-draft";
  /** Canonical Lexical point when the formal selection owns this snapshot. */
  readonly lexicalPoint?: CanvasSceneLogicalSourcePoint;
  /** Presentation-only inline occurrence, never a mutation point. */
  readonly inlineCaret?: CanvasInlineCaretStop;
  readonly formattingContext?: ParagraphFormattingContextAddress;
  /** Accepted Scene document coordinates before Surface zoom. */
  readonly sceneCaretRect: LayoutRect;
  /** Zoomed CSS coordinates in the Canvas scroll document. */
  readonly hostCssRect: LayoutRect;
  /** Viewport-client CSS coordinates; DPR is never applied. */
  readonly clientCssRect: LayoutRect;
  /** Canvas scrollport content box in viewport-client CSS coordinates. */
  readonly controlClientRect: LayoutRect;
  /** Native text-service selection bounds in viewport-client CSS coordinates. */
  readonly selectionClientRect: LayoutRect;
  /** Formal selection policy; blink visibility is owned separately. */
  readonly visibleCaret: boolean;
}

export function createCanvasAcceptedInputPresentation(
  input: CanvasAcceptedInputPresentation,
): CanvasAcceptedInputPresentation {
  assertSafeSequence(
    input.authority.presentationSequence,
    "presentationSequence",
  );
  assertSafeSequence(input.authority.geometryRevision, "geometryRevision");
  if (
    input.authority.compositionRevision !== null &&
    !isSafeSequence(input.authority.compositionRevision)
  ) {
    throw new TypeError(
      "Canvas accepted input compositionRevision must be a non-negative safe integer or null",
    );
  }
  if (
    input.authority.lane === "formal" &&
    input.authority.compositionRevision !== null
  ) {
    throw new TypeError(
      "Canvas accepted formal input cannot carry a composition revision",
    );
  }
  if (
    input.authority.lane === "draft" &&
    input.authority.compositionRevision === null
  ) {
    throw new TypeError(
      "Canvas accepted draft input requires a composition revision",
    );
  }
  if (input.blockKey.length === 0 || input.flowId.length === 0) {
    throw new TypeError(
      "Canvas accepted input requires non-empty block and flow identities",
    );
  }
  if (!isSafeSequence(input.offset)) {
    throw new TypeError(
      "Canvas accepted input offset must be a non-negative safe integer",
    );
  }

  return Object.freeze({
    authority: Object.freeze({ ...input.authority }),
    blockKey: input.blockKey,
    offset: input.offset,
    affinity: input.affinity,
    flowId: input.flowId,
    placementAddress: Object.freeze({
      targetId: input.placementAddress.targetId,
      placementId: input.placementAddress.placementId,
      fragmentId: input.placementAddress.fragmentId,
      flowId: input.placementAddress.flowId,
      sourceRect: snapshotRect(
        input.placementAddress.sourceRect,
        "placementAddress.sourceRect",
      ),
    }),
    source: input.source,
    ...(input.lexicalPoint === undefined
      ? {}
      : { lexicalPoint: Object.freeze({ ...input.lexicalPoint }) }),
    ...(input.inlineCaret === undefined
      ? {}
      : { inlineCaret: Object.freeze({ ...input.inlineCaret }) }),
    ...(input.formattingContext === undefined
      ? {}
      : { formattingContext: Object.freeze({ ...input.formattingContext }) }),
    sceneCaretRect: snapshotRect(input.sceneCaretRect, "sceneCaretRect"),
    hostCssRect: snapshotRect(input.hostCssRect, "hostCssRect"),
    clientCssRect: snapshotRect(input.clientCssRect, "clientCssRect"),
    controlClientRect: snapshotRect(
      input.controlClientRect,
      "controlClientRect",
    ),
    selectionClientRect: snapshotRect(
      input.selectionClientRect,
      "selectionClientRect",
    ),
    visibleCaret: input.visibleCaret,
  });
}

function snapshotRect(rect: LayoutRect, label: string): LayoutRect {
  if (
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width < 0 ||
    rect.height < 0
  ) {
    throw new TypeError(
      `Canvas accepted input ${label} must contain finite, non-negative geometry`,
    );
  }
  return Object.freeze({
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
  });
}

function assertSafeSequence(value: number, label: string): void {
  if (!isSafeSequence(value)) {
    throw new TypeError(
      `Canvas accepted input ${label} must be a non-negative safe integer`,
    );
  }
}

function isSafeSequence(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}
