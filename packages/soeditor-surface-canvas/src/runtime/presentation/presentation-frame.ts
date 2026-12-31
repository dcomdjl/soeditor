import type { AcceptedCanvasFrame, CanvasFrameGeometry } from "../frame.js";
import {
  createCanvasFlowArtifact,
  getCanvasFlowLayout,
  atomVisualParagraphs,
  blockForKey,
  canvasFlowPaintBounds,
} from "@soeditor/render-kernel";
import type {
  CanvasFlowArtifact,
  CanvasGraphicsProvider,
  ParagraphArtifactBuildContext,
  BlockLayout,
  CanvasDocumentComposeDiagnostic,
  CanvasSceneModel,
} from "@soeditor/render-kernel";
import {
  applyCompositionDraft,
  type CompositionDraftInput,
} from "../layout/draft-layout.js";
import { storyForSceneSelection } from "../scene/model.js";
import { CANVAS_RASTER_TILE_DEVICE_DIMENSION } from "./raster-plan.js";
import type { PlacementTextOverlayFrame } from "./placement-text-overlays.js";
import type { CanvasRasterPlan } from "./raster-plan.js";
import type { CanvasDomOverlaySpatialIndex } from "./canvas-dom-overlay.js";
import type { CompositionAuthorityReceipt } from "../interaction/ime-composition.js";
import type { CanvasInlineScrollViewport } from "./inline-scroll-plan.js";
import type { CanvasAcceptedInputPresentation } from "../input/accepted-input-presentation.js";
import type {
  BlockGridControlsFocusView,
  BlockGridSelectionView,
} from "../selection/selection-types.js";
import { readSelectionOffsets } from "../selection/selection-reader.js";
import {
  readBlockGridControlsFocusView,
  readBlockGridSelectionView,
  resolveVisualGeometry,
} from "../selection/selection-views.js";

const CONTINUOUS_TARGET_MIN_CSS_HEIGHT = 512;

export interface CanvasPresentationFrame {
  readonly inlineScrollViewports?: readonly CanvasInlineScrollViewport[];
  readonly editorState: AcceptedCanvasFrame["editorState"];
  /** Composition transition frozen into this accepted candidate. */
  readonly compositionAuthority: CompositionAuthorityReceipt;
  readonly composerId: string;
  readonly fontRevision: number;
  readonly geometryRevision: number;
  readonly geometry: CanvasFrameGeometry;
  readonly formal: CanvasSceneModel;
  readonly formalDiagnostics: readonly CanvasDocumentComposeDiagnostic[];
  readonly presented: CanvasSceneModel;
  readonly rasterPlan: CanvasRasterPlan;
  readonly framesByStoryId: ReadonlyMap<string, AcceptedCanvasFrame>;
  readonly usesContinuousArrangement: boolean;
  readonly draft: CompositionDraftInput | null;
  readonly selectionSegments: readonly {
    readonly blockKey: string;
    readonly start: number;
    readonly end: number;
    readonly includesBlockBreak: boolean;
  }[];
  readonly gridSelection: BlockGridSelectionView | null;
  /**
   * Visual-instance authority for the current caret. Pointer-down writes it
   * first; accepted-frame caret resolution re-pins it afterwards so typing
   * and keyboard navigation across placement seams keep following the visual
   * instance the caret actually occupies. Resolution failure keeps the
   * previous value (fail closed, an address is never fabricated).
   */
  readonly selectionAddress: {
    readonly targetId: string;
    readonly placementId: string;
  } | null;
  readonly gridControlsFocus: BlockGridControlsFocusView | null;
  readonly domOverlayIndex: CanvasDomOverlaySpatialIndex;
  readonly textOverlayFrame: PlacementTextOverlayFrame;
  /** The only accepted geometry consumed by caret and native text input. */
  readonly inputPresentation: CanvasAcceptedInputPresentation | null;
}

interface CanvasSelectionOnlyPresentationRefresh {
  readonly presentation: CanvasPresentationFrame;
  readonly activeStoryId: string | null;
}

/**
 * Rebase selection authority onto an unchanged accepted scene.
 *
 * This retains every layout/composition/raster resource and only rebuilds
 * EditorState-scoped frames plus selection views. The shared text overlay
 * frame remains owned by the returned presentation and must not be disposed
 * when the preceding wrapper is replaced.
 */
export function refreshCanvasPresentationSelection(input: {
  readonly previous: CanvasPresentationFrame;
  readonly editorState: AcceptedCanvasFrame["editorState"];
  readonly activeStoryId: string | null;
  readonly selectionAddress: CanvasPresentationFrame["selectionAddress"];
  readonly nextSequence: () => number;
}): CanvasSelectionOnlyPresentationRefresh {
  const { previous, editorState } = input;
  const story = storyForSceneSelection(
    editorState,
    previous.formal,
    input.activeStoryId,
  );
  const selection =
    story === null
      ? null
      : readSelectionOffsets(editorState, story.layout.blocks);
  const selectionSegments =
    story === null
      ? Object.freeze([])
      : (resolveVisualGeometry(story.layout.blocks, selection).selection
          ?.segments ?? Object.freeze([]));
  const adapterRevision =
    previous.framesByStoryId.values().next().value?.adapterRevision ?? 0;
  const presentation = Object.freeze({
    ...previous,
    editorState,
    framesByStoryId: createStoryFrames({
      formal: previous.formal,
      presented: previous.presented,
      editorState,
      geometryRevision: previous.geometryRevision,
      adapterRevision,
      geometry: previous.geometry,
      nextSequence: input.nextSequence,
    }),
    selectionSegments: Object.freeze(selectionSegments),
    gridSelection:
      story === null
        ? null
        : readBlockGridSelectionView(editorState, story.layout.blocks),
    selectionAddress:
      input.selectionAddress === null
        ? null
        : Object.freeze({
            targetId: input.selectionAddress.targetId,
            placementId: input.selectionAddress.placementId,
          }),
    gridControlsFocus:
      story === null
        ? null
        : readBlockGridControlsFocusView(editorState, story.layout.blocks),
  });
  return Object.freeze({
    presentation,
    activeStoryId: story?.id ?? input.activeStoryId,
  });
}

export function continuousTargetHeight(geometry: CanvasFrameGeometry): number {
  const maximumCssHeight = CANVAS_RASTER_TILE_DEVICE_DIMENSION / geometry.dpr;
  const desiredCssHeight = Math.max(
    geometry.viewportHeight,
    CONTINUOUS_TARGET_MIN_CSS_HEIGHT,
  );
  return Math.max(
    geometry.lineHeight,
    Math.min(desiredCssHeight, maximumCssHeight) / geometry.zoom,
  );
}

export function applyDraftToFlows(
  flows: readonly CanvasFlowArtifact[],
  draft: CompositionDraftInput | null,
  paragraphOptions: {
    readonly graphicsProvider: CanvasGraphicsProvider;
    readonly paragraphArtifacts: ParagraphArtifactBuildContext;
  },
): readonly CanvasFlowArtifact[] {
  if (draft === null) {
    return flows;
  }
  let applied = false;
  const result = flows.map((flow) => {
    const layout = getCanvasFlowLayout(flow);
    if (blockForKey(layout, draft.blockKey) === undefined) {
      return flow;
    }
    applied = true;
    const draftLayout = applyCompositionDraft(layout, draft, paragraphOptions);
    return createCanvasFlowArtifact({
      id: flow.id,
      storyId: flow.storyId,
      source: flow.source,
      dependencies: flow.dependencies,
      layout: draftLayout,
      visualExtents: Object.freeze({
        bounds: canvasFlowPaintBounds(draftLayout),
      }),
    });
  });
  return applied ? Object.freeze(result) : flows;
}

export function disposeDraftParagraphWrappers(
  formalFlows: readonly CanvasFlowArtifact[],
  draftFlows: readonly CanvasFlowArtifact[],
): void {
  const formal = collectFlowParagraphWrappers(formalFlows);
  for (const paragraph of collectFlowParagraphWrappers(draftFlows)) {
    if (!formal.has(paragraph)) {
      paragraph.dispose();
    }
  }
}

function collectFlowParagraphWrappers(
  flows: readonly CanvasFlowArtifact[],
): ReadonlySet<NonNullable<BlockLayout["paragraph"]>> {
  const paragraphs = new Set<NonNullable<BlockLayout["paragraph"]>>();
  const addParagraph = (
    paragraph: NonNullable<BlockLayout["paragraph"]>,
  ): void => {
    paragraphs.add(paragraph);
    for (const band of paragraph.bands ?? []) addParagraph(band.paragraph);
    for (const context of paragraph.inlineContexts ?? [])
      addParagraph(context.paragraph);
  };
  const visit = (block: BlockLayout): void => {
    if (block.paragraph !== undefined) {
      addParagraph(block.paragraph);
    }
    if (block.marker !== undefined) {
      paragraphs.add(block.marker.paragraph);
    }
    for (const atom of block.atomRuns ?? []) {
      for (const paragraph of atomVisualParagraphs(atom.visualLayout)) {
        paragraphs.add(paragraph.paragraph);
      }
    }
    for (const cell of block.grid?.cells ?? []) {
      cell.blocks.forEach(visit);
    }
  };
  for (const flow of flows) {
    getCanvasFlowLayout(flow).blocks.forEach(visit);
  }
  return paragraphs;
}

export function createStoryFrames(input: {
  readonly formal: CanvasSceneModel;
  readonly presented: CanvasSceneModel;
  readonly editorState: AcceptedCanvasFrame["editorState"];
  readonly geometryRevision: number;
  readonly adapterRevision: number;
  readonly geometry: CanvasFrameGeometry;
  readonly nextSequence: () => number;
}): ReadonlyMap<string, AcceptedCanvasFrame> {
  const frames = new Map<string, AcceptedCanvasFrame>();
  for (const story of input.formal.stories) {
    const presented = input.presented.storiesById.get(story.id) ?? story;
    frames.set(
      story.id,
      Object.freeze({
        sequence: input.nextSequence(),
        editorState: input.editorState,
        geometryRevision: input.geometryRevision,
        adapterRevision: input.adapterRevision,
        geometry: input.geometry,
        formalLayout: story.layout,
        presentedLayout: presented.layout,
      }),
    );
  }
  return frames;
}
