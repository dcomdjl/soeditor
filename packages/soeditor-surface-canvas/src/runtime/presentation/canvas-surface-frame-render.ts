import type { LexicalEditor } from "lexical";
import type { createParagraphArtifactStore } from "@soeditor/render-kernel";
import type { sealCanvasSurfaceRegistry } from "../../extension/canvas-surface-extension.js";
import type { CanvasCompositionSession } from "../composition/composition-session.js";
import type { createCanvasInputPresentationController } from "../input/input-presentation-controller.js";
import { finalizeCanvasInputPresentation } from "../input/derive-input-presentation.js";
import type { createCanvasInteraction } from "../interaction/canvas-interaction.js";
import type { CompositionSession } from "../interaction/ime-composition.js";
import type { CanvasImeDebugLog } from "../interaction/ime-debug.js";
import type { CanvasNativeTextInputBackend } from "../interaction/native-text-input.js";
import type { createCanvasEditorInvalidationState } from "../invalidation/canvas-editor-invalidation.js";
import type { CanvasRenderInvalidation } from "../paint-scheduler.js";
import { readSelectionOffsets } from "../selection/selection-reader.js";
import {
  readBlockGridSelectionView,
  readBlockGridControlsFocusView,
  resolveVisualGeometry,
} from "../selection/selection-views.js";
import { storyForSceneSelection } from "../scene/model.js";
import { createCanvasDomOverlaySpatialIndex } from "./canvas-dom-overlay.js";
import { createCanvasPresentationCandidateReceipt } from "./canvas-presentation-candidate.js";
import { deriveCanvasSurfaceCandidateScene } from "./canvas-surface-candidate-scene.js";
import {
  canvasPaintFailure,
  runSurfaceCleanupCallbacks,
} from "./canvas-surface-failure.js";
import type { CanvasSurfacePainter } from "./canvas-surface-paint.js";
import { canvasImeDebugAcceptedPresentation } from "./canvas-surface-runtime-debug.js";
import type { CanvasSurfaceRuntimeState } from "./canvas-surface-runtime-state.js";
import type { CanvasViewportAuthority } from "./canvas-viewport-authority.js";
import type { createCanvasDocumentFlowEngine } from "./flow-layout-engine.js";
import {
  derivePlacementTextOverlayFrame,
  type PlacementTextOverlayFrame,
} from "./placement-text-overlays.js";
import {
  continuousTargetHeight,
  createStoryFrames,
  refreshCanvasPresentationSelection,
  type CanvasPresentationFrame,
} from "./presentation-frame.js";
import {
  rollbackCanvasPresentationTransaction,
  type CanvasPresentationTransaction,
} from "./presentation-transaction.js";
import { createViewportRasterPlan } from "./raster-plan.js";
import type { createCanvasVisualTargetHost } from "./target-host.js";
import { deriveTargetPaintInvalidation } from "./target-paint-invalidation.js";
import { CONTINUOUS_DOCUMENT_COMPOSER } from "../composition/continuous-document-composer.js";
import { revealCanvasInlineScrollCaret } from "./inline-scroll-plan.js";

/**
 * Stage, paint and publish Canvas presentation frames: full layout candidates
 * and selection-only refreshes of the accepted layout. A candidate is
 * published only after every captured authority is rechecked post-paint.
 */
export interface CanvasSurfaceFrameRendererDeps {
  readonly state: CanvasSurfaceRuntimeState;
  readonly editor: LexicalEditor;
  readonly registry: ReturnType<typeof sealCanvasSurfaceRegistry>;
  readonly viewportAuthority: CanvasViewportAuthority;
  readonly editorInvalidation: ReturnType<
    typeof createCanvasEditorInvalidationState
  >;
  readonly composition: CompositionSession;
  readonly documentComposition: CanvasCompositionSession;
  readonly flowEngine: ReturnType<typeof createCanvasDocumentFlowEngine>;
  readonly placementTextStore: ReturnType<typeof createParagraphArtifactStore>;
  readonly graphicsProvider: Parameters<
    typeof deriveCanvasSurfaceCandidateScene
  >[0]["graphicsProvider"];
  readonly padding: number;
  readonly lineHeight: number;
  readonly maxActiveRasterBytes: number;
  readonly blockGap: number;
  readonly background: string;
  readonly host: HTMLDivElement;
  readonly textInput: CanvasNativeTextInputBackend;
  readonly imeDebug: CanvasImeDebugLog | null;
  readonly inputPresentationController: ReturnType<
    typeof createCanvasInputPresentationController
  >;
  readonly targetHost: ReturnType<typeof createCanvasVisualTargetHost>;
  readonly painter: CanvasSurfacePainter;
  readonly getInteraction: () => ReturnType<
    typeof createCanvasInteraction
  > | null;
  readonly schedule: (invalidation?: CanvasRenderInvalidation) => void;
  readonly surfaceIsTerminal: () => boolean;
  readonly retainHostOwnership: () => boolean;
  readonly isPresentationCurrent: (
    presentation: CanvasPresentationFrame,
  ) => boolean;
  readonly getOverlaySourceRevision: () => number;
  readonly syncSurfaceDomOverlays: () => void;
  readonly renderAcceptedInputPresentation: () => boolean;
  readonly markReady: () => void;
}

export function createCanvasSurfaceFrameRenderer(
  deps: CanvasSurfaceFrameRendererDeps,
) {
  const {
    state,
    editor,
    registry,
    viewportAuthority,
    editorInvalidation,
    composition,
    documentComposition,
    flowEngine,
    placementTextStore,
    graphicsProvider,
    background,
    host,
    textInput,
    imeDebug,
    inputPresentationController,
    targetHost,
    painter,
  } = deps;

  const rollbackPresentationTransaction = (
    transaction: CanvasPresentationTransaction,
  ): void => {
    rollbackCanvasPresentationTransaction(transaction, [
      () => flowEngine.invalidateCandidates(),
      () => documentComposition.invalidateCandidates(),
      () => transaction.discardCandidateResource?.(),
    ]);
  };

  const renderFrame = (transaction: CanvasPresentationTransaction): void => {
    transaction.publication = { kind: "candidate" };
    const currentZoom = viewportAuthority.getZoom();
    if (deps.surfaceIsTerminal()) {
      return;
    }
    if (!deps.retainHostOwnership()) {
      return;
    }
    inputPresentationController.setCaretVisible(false);
    const candidateReceipt = createCanvasPresentationCandidateReceipt({
      editorState: editor.getEditorState(),
      viewportAuthority,
      updateRevision: editorInvalidation.getUpdateRevision(),
      imageRevision: state.imageRevision,
      fontRevision: graphicsProvider.fontRevision,
      compositionAuthority: composition.getAuthority(),
      dirtyNodeKeys: editorInvalidation.getDirtyNodeKeys(),
      forceFullFlowLayout: editorInvalidation.isFullLayoutForced(),
    });
    const editorState = candidateReceipt.editorState;
    const {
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
    } = deriveCanvasSurfaceCandidateScene(
      {
        state,
        flowEngine,
        documentComposition,
        viewportAuthority,
        composition,
        graphicsProvider,
        padding: deps.padding,
        lineHeight: deps.lineHeight,
        blockGap: deps.blockGap,
        invalidateComposition: () =>
          deps.getInteraction()?.invalidateComposition(),
      },
      {
        editorState,
        currentZoom,
        dirtyNodeKeys: candidateReceipt.dirtyNodeKeys,
        forceFullFlowLayout: candidateReceipt.forceFullFlowLayout,
      },
    );
    const geometry = viewportAuthority.captureGeometry(presented.plan);
    const candidateAuthorityIsCurrent = (): boolean =>
      candidateReceipt.isCurrent({
        editorState: editor.getEditorState(),
        updateRevision: editorInvalidation.getUpdateRevision(),
        imageRevision: state.imageRevision,
        fontRevision: graphicsProvider.fontRevision,
        compositionAuthority: composition.getAuthority(),
        geometry,
        plan: presented.plan,
      });
    const discardIfCandidateStale = (): boolean => {
      if (candidateAuthorityIsCurrent()) return false;
      rollbackPresentationTransaction(transaction);
      deps.schedule();
      return true;
    };

    // Provider projection/arrangement may re-enter Surface configuration.
    // Discard that stale result before a candidate-specific raster budget
    // can turn an obsolete plan into a terminal failure.
    if (discardIfCandidateStale()) return;

    const usesContinuousArrangement =
      composer.id === CONTINUOUS_DOCUMENT_COMPOSER.id;
    const rasterPlan = createViewportRasterPlan(
      presented.plan,
      {
        ...geometry,
        viewportWidth: Math.max(geometry.viewportWidth, deps.host.clientWidth),
        viewportHeight: Math.max(
          geometry.viewportHeight,
          deps.host.clientHeight,
        ),
      },
      deps.maxActiveRasterBytes,
      usesContinuousArrangement ? continuousTargetHeight(geometry) : undefined,
    );
    const story = storyForSceneSelection(
      editorState,
      formal,
      state.activeStoryId,
    );
    if (story !== null) {
      state.activeStoryId = story.id;
    }
    const selection =
      story === null
        ? null
        : readSelectionOffsets(editorState, story.layout.blocks);
    const selectionSegments =
      story === null
        ? Object.freeze([])
        : (resolveVisualGeometry(story.layout.blocks, selection).selection
            ?.segments ?? Object.freeze([]));
    const gridSelection =
      story === null
        ? null
        : readBlockGridSelectionView(editorState, story.layout.blocks);
    const gridControlsFocus =
      story === null
        ? null
        : readBlockGridControlsFocusView(editorState, story.layout.blocks);
    const framesByStoryId = createStoryFrames({
      formal,
      presented,
      editorState,
      geometryRevision: candidateReceipt.geometryRevision,
      adapterRevision: 0,
      geometry,
      nextSequence: () => ++state.frameSequence,
    });
    let textOverlayFrame: PlacementTextOverlayFrame | undefined;
    const textOverlayCandidate = placementTextStore.derive(
      graphicsProvider.fontRevision,
      "formal",
      (paragraphArtifacts) => {
        textOverlayFrame = derivePlacementTextOverlayFrame(
          presented,
          graphicsProvider,
          paragraphArtifacts,
        );
      },
    );
    if (textOverlayFrame === undefined) {
      placementTextStore.discard(textOverlayCandidate);
      throw new Error(
        "Canvas placement text overlay derivation produced no frame",
      );
    }
    const discardTextOverlayCandidate = (): void => {
      if (
        transaction.discardCandidateResource !== discardTextOverlayCandidate
      ) {
        return;
      }
      // Consume ownership before cleanup so a failing dispose cannot make
      // the same staged resources eligible for a second rollback attempt.
      transaction.discardCandidateResource = null;
      const cleanupErrors = runSurfaceCleanupCallbacks([
        () => {
          if (!placementTextStore.disposed) {
            placementTextStore.discard(textOverlayCandidate);
          }
        },
        () => textOverlayFrame?.dispose(),
      ]);
      if (cleanupErrors.length > 0) {
        throw new AggregateError(
          cleanupErrors,
          "Canvas placement text candidate cleanup failed",
        );
      }
    };
    transaction.discardCandidateResource = discardTextOverlayCandidate;
    const candidateBase: CanvasPresentationFrame = Object.freeze({
      inlineScrollViewports,
      editorState,
      compositionAuthority: candidateReceipt.compositionAuthority,
      composerId: composer.id,
      fontRevision: candidateReceipt.fontRevision,
      geometryRevision: candidateReceipt.geometryRevision,
      geometry,
      formal,
      formalDiagnostics: formalCompositionCandidate.value.diagnostics,
      presented,
      rasterPlan,
      framesByStoryId,
      usesContinuousArrangement,
      draft,
      selectionSegments: Object.freeze(selectionSegments),
      gridSelection,
      selectionAddress: state.activeVisualAddress,
      gridControlsFocus,
      domOverlayIndex: createCanvasDomOverlaySpatialIndex(
        presented,
        geometry.zoom,
      ),
      textOverlayFrame,
      inputPresentation: null,
    });
    const candidate = finalizeCanvasInputPresentation(candidateBase, {
      imeDebug,
      host,
      zoom: geometry.zoom,
      presentationSequence: ++state.inputPresentationSequence,
      preferredStoryId: state.activeStoryId,
      preferredVisualAddress: state.activeVisualAddress,
      affinityHint: state.visualAffinity,
    });

    // Projection and product arrangement are extension callbacks. Refuse to
    // mutate the target host if a re-entrant callback changed the authority
    // captured for this candidate.
    if (discardIfCandidateStale()) return;

    const candidateTransientRangeOverlaySnapshot =
      painter.snapshotTransientRangeOverlays(candidate);

    const paintInvalidation =
      candidateReceipt.imageRevision !== state.paintedImageRevision ||
      candidateReceipt.fontRevision !== state.accepted?.fontRevision
        ? Object.freeze({
            repaintTargetIds: null,
            damageByTargetId: new Map(),
          })
        : deriveTargetPaintInvalidation(
            state.accepted,
            candidate,
            flowCandidate.changedBlockKeys,
          );

    // Transient overlay sources are extension callbacks and may synchronously
    // refresh the Surface after the earlier candidate check. Revalidate at
    // the actual target-mutation boundary so an obsolete plan never replaces
    // a newer re-entrant publication, even temporarily.
    if (discardIfCandidateStale()) return;

    // Every newly accepted layout invalidates a gesture's exact frame
    // lease. Clear its paint-only preview before publishing new geometry.
    deps.getInteraction()?.invalidatePointerGesture();

    try {
      painter.withPaintContext(
        candidate,
        candidateTransientRangeOverlaySnapshot,
        paintInvalidation.damageByTargetId,
        () => {
          host.style.background = candidate.usesContinuousArrangement
            ? background
            : "transparent";
          targetHost.setPlan(
            presented.plan,
            candidate.rasterPlan,
            currentZoom,
            paintInvalidation.repaintTargetIds ?? undefined,
          );
        },
      );
    } catch (error) {
      throw canvasPaintFailure(error, "Canvas candidate painting failed");
    }

    if (deps.surfaceIsTerminal()) {
      runSurfaceCleanupCallbacks([
        () => transaction.discardCandidateResource?.(),
      ]);
      return;
    }
    if (!candidateAuthorityIsCurrent()) {
      rollbackPresentationTransaction(transaction);
      if (state.accepted !== null) {
        painter.restoreAcceptedTargets(state.accepted);
      }
      deps.schedule();
      return;
    }

    // All authorities were synchronously rechecked after paint. Publish
    // product-owned accepted state only after every Core resource store and
    // the accepted frame have committed. Once resource acceptance begins the
    // preceding formal baseline may be retired, so later failures are
    // terminal and must remain invisible to the product lifecycle hook.
    transaction.publication = { kind: "publishing" };
    if (!flowEngine.accept(flowCandidate)) {
      throw new Error(
        "Current Canvas flow candidate was rejected before publication",
      );
    }
    if (draftFlowCandidate === null) {
      flowEngine.releaseDraft();
    } else if (!flowEngine.acquireDraft(draftFlowCandidate)) {
      throw new Error(
        "Accepted Canvas formal frame could not acquire its paragraph draft lease",
      );
    }
    if (!placementTextStore.accept(textOverlayCandidate)) {
      throw new Error(
        "Current Canvas placement text candidate was rejected before publication",
      );
    }
    transaction.discardCandidateResource = null;
    const previousTextOverlayFrame = state.accepted?.textOverlayFrame;
    state.accepted = candidate;
    const scrollKeys = new Set(
      inlineScrollViewports.map((view) => view.gridKey),
    );
    for (const view of inlineScrollViewports)
      state.inlineScrollOffsets.set(view.gridKey, view.offset);
    for (const key of state.inlineScrollOffsets.keys())
      if (!scrollKeys.has(key)) state.inlineScrollOffsets.delete(key);
    state.failedPresentation = null;
    transaction.publication = { kind: "published", presentation: candidate };
    state.acceptedTransientRangeOverlaySnapshot =
      candidateTransientRangeOverlaySnapshot;
    editorInvalidation.acceptCandidate(
      candidate.editorState,
      candidateReceipt.updateRevision,
    );
    previousTextOverlayFrame?.dispose();
    if (!documentComposition.accept(formalCompositionCandidate)) {
      throw new Error(
        "Current Canvas document composition candidate was rejected after internal publication",
      );
    }
    state.paintedImageRevision = candidateReceipt.imageRevision;
    deps.syncSurfaceDomOverlays();
    deps.renderAcceptedInputPresentation();
    if (imeDebug !== null && state.imeDebugTrackedBlockKey !== null) {
      imeDebug(
        "runtime.presentation-accepted",
        canvasImeDebugAcceptedPresentation(candidate, {
          updateRevision: candidateReceipt.updateRevision,
          geometryRevision: candidateReceipt.geometryRevision,
          trackedBlockKey: state.imeDebugTrackedBlockKey,
          formalChangedBlockKeys: flowCandidate.changedBlockKeys,
          formalIntrinsicChangedBlockKeys:
            flowCandidate.intrinsicChangedBlockKeys,
          presentedChangedBlockKeys,
          presentedIntrinsicChangedBlockKeys,
          host,
          nativeInputNodes: textInput.ownedNodes,
        }),
      );
    }
    deps.markReady();
  };

  const renderSelectionOnlyFrame = (
    transaction: CanvasPresentationTransaction,
  ): boolean => {
    const previous = state.accepted;
    const editorState = editorInvalidation.getPendingSelectionEditorState();
    if (
      previous === null ||
      previous.fontRevision !== graphicsProvider.fontRevision ||
      editorState === null ||
      editor.getEditorState() !== editorState ||
      editorInvalidation.isFullLayoutForced() ||
      editorInvalidation.hasDirtyNodes() ||
      previous.draft !== null ||
      composition.getSnapshot().status === "composing"
    ) {
      return false;
    }
    const selectionKey = registry
      .getDocumentComposers()
      .find((composer) => composer.id === previous.composerId)?.getSelectionKey;
    if (selectionKey !== undefined) {
      const before = editor.read(previous.editorState, selectionKey);
      const after = editor.read(editorState, selectionKey);
      if (typeof before !== "string" || typeof after !== "string")
        throw new TypeError("Canvas composer selection key must be a string");
      if (before !== after) return false;
    }
    const focusedStory = storyForSceneSelection(
      editorState,
      previous.formal,
      state.activeStoryId,
    );
    const selected =
      focusedStory === null
        ? null
        : readSelectionOffsets(editorState, focusedStory.layout.blocks);
    if (
      selected !== null &&
      revealCanvasInlineScrollCaret(
        previous.formal,
        state.inlineScrollOffsets,
        selected.focus,
      )
    ) {
      viewportAuthority.invalidate();
      return false;
    }
    transaction.publication = { kind: "candidate" };
    const refreshed = refreshCanvasPresentationSelection({
      previous,
      editorState,
      activeStoryId: state.activeStoryId,
      selectionAddress: state.activeVisualAddress,
      nextSequence: () => ++state.frameSequence,
    });
    const candidateBase: CanvasPresentationFrame = Object.freeze({
      ...refreshed.presentation,
      compositionAuthority: composition.getAuthority(),
      inputPresentation: null,
    });
    const candidate = finalizeCanvasInputPresentation(candidateBase, {
      imeDebug,
      host,
      zoom: candidateBase.geometry.zoom,
      presentationSequence: ++state.inputPresentationSequence,
      preferredStoryId: refreshed.activeStoryId,
      preferredVisualAddress: state.activeVisualAddress,
      affinityHint: state.visualAffinity,
    });
    if (!deps.isPresentationCurrent(candidate)) {
      return false;
    }
    const candidateTransientRangeOverlaySnapshot =
      painter.snapshotTransientRangeOverlays(candidate);
    const paintInvalidation = deriveTargetPaintInvalidation(
      previous,
      candidate,
      new Set(),
    );

    painter.withPaintContext(
      candidate,
      candidateTransientRangeOverlaySnapshot,
      paintInvalidation.damageByTargetId,
      () => targetHost.repaint(paintInvalidation.repaintTargetIds ?? undefined),
    );

    if (!deps.isPresentationCurrent(candidate)) {
      if (state.accepted === previous) {
        painter.restoreAcceptedTargets(previous);
      }
      deps.schedule("paint");
      return true;
    }
    state.accepted = candidate;
    state.failedPresentation = null;
    transaction.publication = { kind: "published", presentation: candidate };
    state.acceptedTransientRangeOverlaySnapshot =
      candidateTransientRangeOverlaySnapshot;
    editorInvalidation.acceptSelectionOnly(editorState);
    state.activeStoryId = refreshed.activeStoryId;
    deps.syncSurfaceDomOverlays();
    deps.renderAcceptedInputPresentation();
    return true;
  };

  return {
    renderFrame,
    renderSelectionOnlyFrame,
    rollbackPresentationTransaction,
  };
}

/** Surface cleanup: retire the accepted frame and its placement text store. */
export function disposeCanvasAcceptedPresentation(
  state: CanvasSurfaceRuntimeState,
  placementTextStore: ReturnType<typeof createParagraphArtifactStore>,
): void {
  const presentation = state.accepted;
  state.accepted = null;
  state.acceptedTransientRangeOverlaySnapshot = null;
  const cleanupErrors = runSurfaceCleanupCallbacks([
    () => presentation?.textOverlayFrame.dispose(),
    () => placementTextStore.dispose(),
  ]);
  if (cleanupErrors.length > 0) {
    throw new AggregateError(
      cleanupErrors,
      "Canvas accepted presentation cleanup failed",
    );
  }
}
