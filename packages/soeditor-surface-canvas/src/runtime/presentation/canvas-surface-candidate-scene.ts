import type { EditorState } from "lexical";
import {
  getCanvasFlowLayout,
  snapshotReadonlySet,
  fragmentCanvasLinearFlow,
  outerGridCellForBlockKey,
  createCanvasSceneModel,
} from "@soeditor/render-kernel";
import type {
  CanvasFlowArtifact,
  CanvasDocumentComposeContext,
} from "@soeditor/render-kernel";
import {
  deriveAnyCanvasCompositionCandidate,
  type CanvasCompositionSession,
} from "../composition/composition-session.js";
import { CONTINUOUS_DOCUMENT_COMPOSER } from "../composition/continuous-document-composer.js";
import type { AnyCanvasDocumentComposerContribution } from "../composition/types.js";
import {
  isCompositionBookmarkCurrent,
  type CompositionSession,
} from "../interaction/ime-composition.js";
import { type CompositionDraftInput } from "../layout/draft-layout.js";
import { readSelectionOffsets } from "../selection/selection-reader.js";
import { storyForSceneSelection } from "../scene/model.js";
import { canvasTextStyleFromLexical } from "../text-style.js";
import type { CanvasSurfaceRuntimeState } from "./canvas-surface-runtime-state.js";
import type { CanvasViewportAuthority } from "./canvas-viewport-authority.js";
import type {
  CanvasDocumentDraftCandidate,
  CanvasDocumentFlowCandidate,
  createCanvasDocumentFlowEngine,
} from "./flow-layout-engine.js";
import {
  compileCanvasInlineScrollScene,
  revealCanvasInlineScrollCaret,
} from "./inline-scroll-plan.js";
import {
  applyDraftToFlows,
  continuousTargetHeight,
  disposeDraftParagraphWrappers,
} from "./presentation-frame.js";

type InlineScrollScene = ReturnType<typeof compileCanvasInlineScrollScene>;

export interface CanvasSurfaceCandidateScene {
  readonly flowCandidate: CanvasDocumentFlowCandidate;
  readonly composer: AnyCanvasDocumentComposerContribution;
  readonly formalCompositionCandidate: ReturnType<
    typeof deriveAnyCanvasCompositionCandidate
  >;
  readonly formal: InlineScrollScene["scene"];
  readonly presented: InlineScrollScene["scene"];
  readonly inlineScrollViewports: InlineScrollScene["viewports"];
  readonly draft: CompositionDraftInput | null;
  readonly draftFlowCandidate: CanvasDocumentDraftCandidate<
    readonly CanvasFlowArtifact[]
  > | null;
  readonly presentedChangedBlockKeys: ReadonlySet<string>;
  readonly presentedIntrinsicChangedBlockKeys: ReadonlySet<string>;
}

/**
 * Derive the formal and presented (IME draft) scenes for one layout candidate:
 * flow layout, document composition, inline scroll and composition preedit.
 * Candidate resources stay staged in their stores until the caller accepts.
 */
export function deriveCanvasSurfaceCandidateScene(
  deps: {
    readonly state: CanvasSurfaceRuntimeState;
    readonly flowEngine: ReturnType<typeof createCanvasDocumentFlowEngine>;
    readonly documentComposition: CanvasCompositionSession;
    readonly viewportAuthority: CanvasViewportAuthority;
    readonly composition: CompositionSession;
    readonly graphicsProvider: Parameters<
      typeof applyDraftToFlows
    >[2]["graphicsProvider"];
    readonly padding: number;
    readonly lineHeight: number;
    readonly blockGap: number;
    readonly invalidateComposition: () => void;
  },
  candidate: {
    readonly editorState: EditorState;
    readonly currentZoom: number;
    readonly dirtyNodeKeys: ReadonlySet<string>;
    readonly forceFullFlowLayout: boolean;
  },
): CanvasSurfaceCandidateScene {
  const {
    state,
    flowEngine,
    documentComposition,
    viewportAuthority,
    composition,
    graphicsProvider,
  } = deps;
  const { editorState, currentZoom } = candidate;
  const inlineScrollOffsets = state.inlineScrollOffsets;
  const baseGeometry = viewportAuthority.captureGeometry();
  const flowCandidate = flowEngine.derive({
    editorState,
    contentWidth: baseGeometry.contentWidth,
    padding: deps.padding,
    lineHeight: deps.lineHeight,
    blockGap: deps.blockGap,
    dirtyNodeKeys: candidate.dirtyNodeKeys,
    forceFull: candidate.forceFullFlowLayout,
  });
  const composer = (flowCandidate.composer ??
    CONTINUOUS_DOCUMENT_COMPOSER) as AnyCanvasDocumentComposerContribution;
  const formalComposeContext: CanvasDocumentComposeContext = Object.freeze({
    viewportWidth: baseGeometry.viewportWidth / currentZoom,
    viewportHeight: baseGeometry.viewportHeight / currentZoom,
    preferredTargetBlockSize: continuousTargetHeight(baseGeometry),
    changedObjectKeys: snapshotReadonlySet(flowCandidate.changedBlockKeys),
    intrinsicChangedObjectKeys: snapshotReadonlySet(
      flowCandidate.intrinsicChangedBlockKeys,
    ),
    fragmentLinearFlow: fragmentCanvasLinearFlow,
  });
  const formalCompositionCandidate = deriveAnyCanvasCompositionCandidate(
    documentComposition,
    composer,
    flowCandidate.source,
    formalComposeContext,
    "formal",
  );
  const formalScene = createCanvasSceneModel(
    flowCandidate.source.flows,
    formalCompositionCandidate.value.placement,
  );
  if (state.accepted?.editorState !== editorState) {
    const focusedStory = storyForSceneSelection(
      editorState,
      formalScene,
      state.activeStoryId,
    );
    const selected =
      focusedStory === null
        ? null
        : readSelectionOffsets(editorState, focusedStory.layout.blocks);
    if (selected !== null)
      revealCanvasInlineScrollCaret(
        formalScene,
        inlineScrollOffsets,
        selected.focus,
      );
  }
  const formalScroll = compileCanvasInlineScrollScene(
    formalScene,
    inlineScrollOffsets,
    composer.id === CONTINUOUS_DOCUMENT_COMPOSER.id,
  );
  const formal = formalScroll.scene;

  let snapshot = composition.getSnapshot();
  if (
    snapshot.status === "composing" &&
    !isCompositionBookmarkCurrent(editorState, snapshot.bookmark)
  ) {
    deps.invalidateComposition();
    snapshot = composition.getSnapshot();
  }
  const draft: CompositionDraftInput | null =
    snapshot.status === "composing"
      ? (() => {
          // A recovered source stays editable during preedit. Apply exactly
          // the same omission policy, using this candidate's formal evidence.
          const sourceKey = snapshot.bookmark.anchor.key;
          const recovered = formal.flows.some((flow) =>
            getCanvasFlowLayout(flow).unsupportedNodes?.some(
              (item) =>
                item.nodeKey === sourceKey && item.recovery === "editable-text",
            ),
          );
          const paintStyle = canvasTextStyleFromLexical(
            snapshot.bookmark.format,
            snapshot.bookmark.style,
            recovered ? () => {} : undefined,
          );
          return {
            blockKey: snapshot.bookmark.blockKey,
            startOffset: snapshot.bookmark.startOffset,
            endOffset: snapshot.bookmark.endOffset,
            preedit: snapshot.preedit,
            sourceKey: snapshot.bookmark.anchor.key,
            ...(snapshot.bookmark.formattingContext === undefined
              ? {}
              : { formattingContext: snapshot.bookmark.formattingContext }),
            ...(paintStyle === undefined ? {} : { paintStyle }),
          };
        })()
      : null;
  let presented = formal;
  let inlineScrollViewports = formalScroll.viewports;
  const presentedChangedBlockKeys = new Set(flowCandidate.changedBlockKeys);
  const presentedIntrinsicChangedBlockKeys = new Set(
    flowCandidate.intrinsicChangedBlockKeys,
  );
  let draftFlowCandidate: CanvasDocumentDraftCandidate<
    readonly CanvasFlowArtifact[]
  > | null = null;
  if (draft !== null) {
    state.imeDebugTrackedBlockKey = draft.blockKey;
    draftFlowCandidate = flowEngine.deriveDraft(
      (paragraphArtifacts) =>
        applyDraftToFlows(flowCandidate.source.flows, draft, {
          graphicsProvider,
          paragraphArtifacts,
        }),
      (draftFlows) =>
        disposeDraftParagraphWrappers(flowCandidate.source.flows, draftFlows),
    );
    const presentedFlows = draftFlowCandidate.value;
    presentedChangedBlockKeys.add(draft.blockKey);
    presentedIntrinsicChangedBlockKeys.add(draft.blockKey);
    for (const flow of flowCandidate.source.flows) {
      const gridOwner = outerGridCellForBlockKey(
        getCanvasFlowLayout(flow),
        draft.blockKey,
      );
      if (gridOwner !== null) {
        presentedChangedBlockKeys.add(gridOwner.gridBlock.key);
        presentedIntrinsicChangedBlockKeys.add(gridOwner.gridBlock.key);
        break;
      }
    }
    const presentedCompositionCandidate = deriveAnyCanvasCompositionCandidate(
      documentComposition,
      composer,
      Object.freeze({
        spec: flowCandidate.source.spec,
        flows: presentedFlows,
      }),
      Object.freeze({
        ...formalComposeContext,
        changedObjectKeys: snapshotReadonlySet(presentedChangedBlockKeys),
        intrinsicChangedObjectKeys: snapshotReadonlySet(
          presentedIntrinsicChangedBlockKeys,
        ),
      }),
      "draft",
    );
    const draftScroll = compileCanvasInlineScrollScene(
      createCanvasSceneModel(
        presentedFlows,
        presentedCompositionCandidate.value.placement,
      ),
      inlineScrollOffsets,
      composer.id === CONTINUOUS_DOCUMENT_COMPOSER.id,
    );
    presented = draftScroll.scene;
    inlineScrollViewports = draftScroll.viewports;
  }
  return {
    flowCandidate,
    composer,
    formalCompositionCandidate,
    formal,
    presented,
    inlineScrollViewports,
    draft,
    draftFlowCandidate,
    presentedChangedBlockKeys,
    presentedIntrinsicChangedBlockKeys,
  };
}
