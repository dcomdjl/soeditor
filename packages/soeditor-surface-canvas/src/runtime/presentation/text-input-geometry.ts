import { $getSelection, $isRangeSelection } from "lexical";

import {
  getCanvasFlowLayout,
  blockForKey,
  caretOccurrenceForOffset,
  preferredVisualPlacementForSceneCaretOccurrence,
  visualPlacementsForSceneCaretOccurrence,
} from "@soeditor/render-kernel";
import type {
  LayoutRect,
  ParagraphFormattingContextAddress,
  CaretAffinity,
  CanvasSceneLogicalSourcePoint,
  CanvasScenePlacementAddress,
  CanvasInlineCaretStop,
} from "@soeditor/render-kernel";
import { compositionCaretOffset } from "../layout/draft-layout.js";
import {
  canComposeAtSelection,
  readCompositionTarget,
} from "../interaction/ime-composition.js";
import { canEditAtSelection } from "../editability.js";
import type { CanvasTextInputGeometrySnapshot } from "../interaction/native-text-input.js";
import { storyForSceneSelection } from "../scene/model.js";
import { readSelectionOffsets } from "../selection/selection-reader.js";
import { $resolveCanvasCaretSourcePoint } from "../selection/visual-point-resolver.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";
import type { CanvasImeDebugLog } from "../interaction/ime-debug.js";

const MAX_DEBUG_PLACEMENTS = 12;

export interface CanvasAcceptedTextInsertionAnchor {
  readonly authority: CanvasPresentationFrame;
  readonly source: "formal-selection" | "composition-draft";
  readonly blockKey: string;
  readonly offset: number;
  readonly affinity: CaretAffinity;
  readonly flowId: string;
  readonly placementAddress: CanvasScenePlacementAddress;
  /** Canonical Lexical endpoint used by the formal native insertion anchor. */
  readonly lexicalPoint?: CanvasSceneLogicalSourcePoint;
  /** Presentation-only visual occurrence; never a mutation point. */
  readonly inlineCaret?: CanvasInlineCaretStop;
  readonly formattingContext?: ParagraphFormattingContextAddress;
  /** Accepted Scene document coordinates before Surface zoom is applied. */
  readonly sceneCaretRect: LayoutRect;
}

interface CanvasTextInsertionPoint {
  readonly source: CanvasAcceptedTextInsertionAnchor["source"];
  readonly blockKey: string;
  readonly offset: number;
  readonly inlineCaret?: CanvasInlineCaretStop;
  readonly formattingContext?: ParagraphFormattingContextAddress;
}

/**
 * Resolve the native text-service anchor from current accepted authority.
 *
 * Composition draft takes precedence over the formal selection because a
 * replacement composition intentionally keeps its Lexical selection
 * non-collapsed until the frozen range is committed once at compositionend.
 */
export function resolveAcceptedTextInsertionAnchor(
  presentation: CanvasPresentationFrame,
  preferredStoryId: string | null,
  preferredVisualAddress: Pick<
    CanvasScenePlacementAddress,
    "targetId" | "placementId"
  > | null,
  affinityHint: {
    readonly blockKey: string;
    readonly offset: number;
    readonly affinity: CaretAffinity;
  } | null,
  imeDebug: CanvasImeDebugLog | null = null,
): CanvasAcceptedTextInsertionAnchor | null {
  const draft = presentation.draft;
  imeDebug?.("input.anchor-requested", {
    geometryRevision: presentation.geometryRevision,
    compositionSessionId: presentation.compositionAuthority.sessionId,
    compositionRevision: presentation.compositionAuthority.revision,
    lane: draft === null ? "formal" : "draft",
    draftBlockKey: draft?.blockKey ?? null,
    draftStartOffset: draft?.startOffset ?? null,
    draftEndOffset: draft?.endOffset ?? null,
    draftLength: draft?.preedit.length ?? null,
    preferredVisualAddress: preferredVisualAddress ?? null,
    affinityHint,
  });
  if (draft !== null) {
    return resolvePresentedTextInsertionPoint(
      presentation,
      {
        source: "composition-draft",
        blockKey: draft.blockKey,
        offset: compositionCaretOffset(draft),
        ...(draft.formattingContext === undefined ||
        (draft.preedit.length > 0 && draft.formattingContext.edge === "after")
          ? {}
          : { formattingContext: draft.formattingContext }),
      },
      preferredVisualAddress,
      affinityHint,
      undefined,
      imeDebug,
    );
  }
  return resolveFormalSelectionTextInsertionAnchor(
    presentation,
    preferredStoryId,
    preferredVisualAddress,
    affinityHint,
    imeDebug,
  );
}

/**
 * Whether the current formal Lexical selection permits a visible caret.
 *
 * Native text-service geometry deliberately has a broader policy: replacement
 * composition keeps a non-collapsed formal selection while its draft active
 * point still needs an accepted anchor. Keeping this gate geometry-free lets
 * the Surface derive both outputs from one authoritative anchor instead of
 * resolving a second physical placement for the visible caret.
 */
export function formalSelectionAllowsVisibleCaret(
  presentation: CanvasPresentationFrame,
): boolean {
  // The caller already proved an accepted anchor. Visibility only needs the
  // formal selection policy, not another story/source/layout mapping pass.
  return presentation.editorState.read(() => {
    const selection = $getSelection();
    return $isRangeSelection(selection) && selection.isCollapsed();
  });
}

/** Resolve native geometry without changing the current formal selection. */
function resolveFormalSelectionTextInsertionAnchor(
  presentation: CanvasPresentationFrame,
  preferredStoryId: string | null,
  preferredVisualAddress: Pick<
    CanvasScenePlacementAddress,
    "targetId" | "placementId"
  > | null,
  affinityHint: {
    readonly blockKey: string;
    readonly offset: number;
    readonly affinity: CaretAffinity;
  } | null,
  imeDebug: CanvasImeDebugLog | null,
): CanvasAcceptedTextInsertionAnchor | null {
  const selection = readCollapsedFormalSelection(
    presentation,
    preferredStoryId,
  );
  if (selection === null) {
    return resolveFormalReplacementTextInsertionAnchor(
      presentation,
      preferredStoryId,
      preferredVisualAddress,
      imeDebug,
    );
  }
  const logicalSourcePoint = presentation.editorState.read(() => {
    const current = $getSelection();
    if (!$isRangeSelection(current) || !current.isCollapsed()) {
      return undefined;
    }
    return Object.freeze({
      key: current.focus.key,
      type: current.focus.type,
      offset: current.focus.offset,
    }) satisfies CanvasSceneLogicalSourcePoint;
  });
  if (logicalSourcePoint === undefined) {
    return null;
  }
  return resolvePresentedTextInsertionPoint(
    presentation,
    {
      source: "formal-selection",
      blockKey: selection.focus.blockKey,
      offset: selection.focus.offset,
      ...(selection.focus.presentationCaret === undefined
        ? {}
        : { inlineCaret: selection.focus.presentationCaret }),
      ...(selection.focus.formattingContext === undefined
        ? {}
        : { formattingContext: selection.focus.formattingContext }),
    },
    preferredVisualAddress,
    affinityHint,
    logicalSourcePoint,
    imeDebug,
  );
}

/**
 * Native focus needs the same replacement origin before compositionstart that
 * an empty preedit will use afterwards. Only resolve its source target here;
 * compositionstart owns the text/style snapshot and commit lease.
 */
function resolveFormalReplacementTextInsertionAnchor(
  presentation: CanvasPresentationFrame,
  preferredStoryId: string | null,
  preferredVisualAddress: Pick<
    CanvasScenePlacementAddress,
    "targetId" | "placementId"
  > | null,
  imeDebug: CanvasImeDebugLog | null,
): CanvasAcceptedTextInsertionAnchor | null {
  const story = storyForSceneSelection(
    presentation.editorState,
    presentation.formal,
    preferredStoryId,
  );
  const frame =
    story === null ? undefined : presentation.framesByStoryId.get(story.id);
  if (
    frame === undefined ||
    frame.editorState !== presentation.editorState ||
    !canEditAtSelection(frame) ||
    !canComposeAtSelection(frame)
  ) {
    return null;
  }
  const target = readCompositionTarget(frame);
  if (target === null) {
    return null;
  }
  const logicalSourcePoint = presentation.editorState.read(() => {
    const selection = $getSelection();
    return $isRangeSelection(selection) && !selection.isCollapsed()
      ? selection.isBackward()
        ? target.focus
        : target.anchor
      : undefined;
  });
  if (logicalSourcePoint === undefined) {
    return null;
  }
  return resolvePresentedTextInsertionPoint(
    presentation,
    {
      source: "formal-selection",
      blockKey: target.blockKey,
      offset: target.startOffset,
      ...(target.formattingContext === undefined
        ? {}
        : { formattingContext: target.formattingContext }),
    },
    preferredVisualAddress,
    // Starting composition resets navigation affinity. The replacement origin
    // must already match that downstream occurrence before native focus.
    null,
    logicalSourcePoint,
    imeDebug,
  );
}

function readCollapsedFormalSelection(
  presentation: CanvasPresentationFrame,
  preferredStoryId: string | null,
) {
  const story = storyForSceneSelection(
    presentation.editorState,
    presentation.formal,
    preferredStoryId,
  );
  if (story === null) {
    return null;
  }
  const selection = readSelectionOffsets(
    presentation.editorState,
    story.layout.blocks,
  );
  return selection?.collapsed === true ? selection : null;
}

/**
 * Convert one accepted scene caret into the native text-service geometry
 * published to the backend. This is a Surface/presentation coordinate
 * transform: zoom is applied once, scroll offsets are converted to client CSS
 * coordinates, and DPR never participates.
 */
export function createCanvasTextInputGeometrySnapshot(
  host: HTMLElement,
  anchor: Pick<CanvasAcceptedTextInsertionAnchor, "sceneCaretRect">,
  zoom: number,
): CanvasTextInputGeometrySnapshot {
  const caretHostCssRect = scaleRect(anchor.sceneCaretRect, zoom);
  const hostBounds = host.getBoundingClientRect();
  const controlClientRect = Object.freeze({
    x: hostBounds.left + host.clientLeft,
    y: hostBounds.top + host.clientTop,
    width: host.clientWidth,
    height: host.clientHeight,
  });
  const caretClientCssRect = Object.freeze({
    x: controlClientRect.x + caretHostCssRect.x - host.scrollLeft,
    y: controlClientRect.y + caretHostCssRect.y - host.scrollTop,
    width: caretHostCssRect.width,
    height: caretHostCssRect.height,
  });
  return Object.freeze({
    caretHostCssRect,
    caretClientCssRect,
    controlClientRect,
    selectionClientRect: caretClientCssRect,
  });
}

function resolvePresentedTextInsertionPoint(
  presentation: CanvasPresentationFrame,
  point: CanvasTextInsertionPoint,
  preferredVisualAddress: Pick<
    CanvasScenePlacementAddress,
    "targetId" | "placementId"
  > | null,
  affinityHint: {
    readonly blockKey: string;
    readonly offset: number;
    readonly affinity: CaretAffinity;
  } | null,
  logicalSourcePoint: CanvasSceneLogicalSourcePoint | undefined,
  imeDebug: CanvasImeDebugLog | null,
): CanvasAcceptedTextInsertionAnchor | null {
  const flowId = presentation.formal.flowIdByBlockKey.get(point.blockKey);
  if (flowId === undefined) {
    imeDebug?.("input.anchor-rejected", {
      reason: "missing-flow",
      source: point.source,
      blockKey: point.blockKey,
      offset: point.offset,
    });
    return null;
  }
  const flow = presentation.presented.flowsById.get(flowId);
  const block =
    flow === undefined
      ? undefined
      : blockForKey(getCanvasFlowLayout(flow), point.blockKey);
  if (flow === undefined || block === undefined) {
    imeDebug?.("input.anchor-rejected", {
      reason: flow === undefined ? "missing-presented-flow" : "missing-block",
      source: point.source,
      blockKey: point.blockKey,
      offset: point.offset,
      flowId,
    });
    return null;
  }
  const affinity =
    affinityHint?.blockKey === block.key && affinityHint.offset === point.offset
      ? affinityHint.affinity
      : "downstream";
  const occurrence = caretOccurrenceForOffset(
    block,
    point.offset,
    affinity,
    point.formattingContext,
  );
  if (occurrence === null) {
    imeDebug?.("input.anchor-rejected", {
      reason: "missing-caret-occurrence",
      source: point.source,
      blockKey: point.blockKey,
      offset: point.offset,
      flowId,
    });
    return null;
  }
  const caret = occurrence.rect;
  const debugEnabled = imeDebug !== null;
  const geometricCandidates = debugEnabled
    ? visualPlacementsForSceneCaretOccurrence(
        presentation.presented,
        flow.id,
        occurrence,
      )
    : null;
  const visual = preferredVisualPlacementForSceneCaretOccurrence(
    presentation.presented,
    flow.id,
    occurrence,
    preferredVisualAddress ?? {},
    logicalSourcePoint === undefined
      ? undefined
      : presentation.editorState.read(
          () =>
            $resolveCanvasCaretSourcePoint(
              block,
              point.offset,
              logicalSourcePoint,
              affinity,
            ) ?? logicalSourcePoint,
        ),
  );
  if (visual === null) {
    if (debugEnabled) {
      const flowPlacements = presentation.presented.placementsByFlowId.get(
        flow.id,
      );
      imeDebug?.("input.anchor-rejected", {
        reason: "no-visible-placement",
        source: point.source,
        blockKey: point.blockKey,
        offset: point.offset,
        affinity,
        flowId,
        flowCaretRect: caret,
        logicalSourcePoint: logicalSourcePoint ?? null,
        preferredVisualAddress: preferredVisualAddress ?? null,
        geometricCandidates:
          geometricCandidates?.map((candidate) => candidate.address) ?? null,
        flowPlacementCount: flowPlacements?.length ?? 0,
        flowPlacements:
          flowPlacements === undefined
            ? Object.freeze([])
            : Object.freeze(
                flowPlacements.slice(0, MAX_DEBUG_PLACEMENTS).map((placement) =>
                  Object.freeze({
                    address: placement.address,
                    sourceRect: placement.placement.sourceRect,
                    visibleRect: placement.visibleRect,
                    ownershipCount:
                      placement.placement.sourceOwnership?.length ?? 0,
                  }),
                ),
              ),
        flowPlacementsTruncated:
          (flowPlacements?.length ?? 0) > MAX_DEBUG_PLACEMENTS,
      });
    }
    return null;
  }
  const visualCaret = visual.sourceRectToTargetBounds(caret);
  const sceneCaretRect = Object.freeze({
    x: visual.target.target.rect.x + visualCaret.x,
    y: visual.target.target.rect.y + visualCaret.y,
    width: visualCaret.width,
    height: visualCaret.height,
  });
  if (debugEnabled) {
    imeDebug?.("input.anchor-resolved", {
      source: point.source,
      blockKey: point.blockKey,
      offset: point.offset,
      affinity,
      flowId,
      logicalSourcePoint: logicalSourcePoint ?? null,
      preferredVisualAddress: preferredVisualAddress ?? null,
      geometricCandidates:
        geometricCandidates?.map((candidate) => candidate.address) ?? null,
      selectedAddress: visual.address,
      placementSourceRect: visual.placement.placement.sourceRect,
      placementVisibleRect: visual.placement.visibleRect,
      flowCaretRect: caret,
      lineIndex: occurrence.lineIndex,
      lineSourceStart: occurrence.line.startOffset,
      lineSourceEnd: occurrence.line.endOffset,
      targetCaretRect: visualCaret,
      sceneCaretRect,
    });
  }
  return Object.freeze({
    authority: presentation,
    source: point.source,
    blockKey: point.blockKey,
    offset: occurrence.sourceOffset,
    affinity: occurrence.affinity,
    flowId,
    placementAddress: visual.address,
    ...(logicalSourcePoint === undefined
      ? {}
      : { lexicalPoint: logicalSourcePoint }),
    ...(point.inlineCaret === undefined
      ? {}
      : { inlineCaret: point.inlineCaret }),
    ...(point.formattingContext === undefined
      ? {}
      : { formattingContext: point.formattingContext }),
    sceneCaretRect,
  });
}

function scaleRect(rect: LayoutRect, scale: number): LayoutRect {
  return Object.freeze({
    x: rect.x * scale,
    y: rect.y * scale,
    width: rect.width * scale,
    height: rect.height * scale,
  });
}
