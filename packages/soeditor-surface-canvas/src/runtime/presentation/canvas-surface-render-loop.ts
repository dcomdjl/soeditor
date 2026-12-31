import type { createSurfaceLifecycle } from "@soeditor/core/surface";
import {
  canvasRenderFailure,
  runSurfaceCleanupCallbacks,
} from "./canvas-surface-failure.js";
import {
  createCanvasSurfaceFrameRenderer,
  type CanvasSurfaceFrameRendererDeps,
} from "./canvas-surface-frame-render.js";
import type { createCanvasSurfaceOverlayCoordinator } from "./canvas-surface-overlays.js";
import type { CanvasSurfaceRenderVersion } from "./canvas-surface-runtime-state.js";
import {
  classifyCanvasPresentationTransactionFailure,
  createCanvasPresentationTransaction,
  isPublishedCanvasPresentationTransactionSuperseded,
} from "./presentation-transaction.js";

/**
 * Scheduler entry point for one Canvas Surface. Chooses overlay, paint-only,
 * selection-only or full layout work and owns candidate failure recovery:
 * a recoverable failure keeps the preceding accepted frame as visual fallback
 * and blocks retries until a render-relevant authority changes.
 */
export function createCanvasSurfaceRenderLoop(
  deps: Omit<CanvasSurfaceFrameRendererDeps, "markReady"> & {
    readonly lifecycle: ReturnType<typeof createSurfaceLifecycle>;
    readonly overlayCoordinator: ReturnType<
      typeof createCanvasSurfaceOverlayCoordinator
    >;
    readonly hasHostOwnership: () => boolean;
    readonly onError:
      ((error: ReturnType<typeof canvasRenderFailure>) => void) | undefined;
  },
) {
  const {
    state,
    lifecycle,
    editor,
    editorInvalidation,
    viewportAuthority,
    composition,
    inputPresentationController,
    targetHost,
    overlayCoordinator,
    painter,
  } = deps;
  const frames = createCanvasSurfaceFrameRenderer({
    ...deps,
    markReady: () => lifecycle.markReady(),
  });

  const captureRenderVersion = (): CanvasSurfaceRenderVersion =>
    Object.freeze({
      editorState: editor.getEditorState(),
      updateRevision: editorInvalidation.getUpdateRevision(),
      geometryRevision: viewportAuthority.getRevision(),
      imageRevision: state.imageRevision,
      fontRevision: deps.graphicsProvider.fontRevision,
      overlaySourceRevision: deps.getOverlaySourceRevision(),
      compositionAuthority: composition.getAuthority(),
    });
  const sameRenderVersion = (
    left: CanvasSurfaceRenderVersion,
    right: CanvasSurfaceRenderVersion,
  ): boolean =>
    left.editorState === right.editorState &&
    left.updateRevision === right.updateRevision &&
    left.geometryRevision === right.geometryRevision &&
    left.imageRevision === right.imageRevision &&
    left.fontRevision === right.fontRevision &&
    left.overlaySourceRevision === right.overlaySourceRevision &&
    left.compositionAuthority === right.compositionAuthority;

  const render = (
    invalidation: "overlay" | "paint" | "layout" = "layout",
  ): void => {
    if (deps.surfaceIsTerminal()) {
      return;
    }
    const version = captureRenderVersion();
    // Input queries and paint-only scheduling cannot retry a failed layout.
    // Document/resource/geometry changes or refresh() establish a new version.
    const retryBlocked =
      state.failedPresentation !== null &&
      sameRenderVersion(state.failedPresentation.version, version);
    const transaction = createCanvasPresentationTransaction(state.accepted);
    try {
      if (
        invalidation === "overlay" &&
        deps.renderAcceptedInputPresentation()
      ) {
        return;
      }
      if (invalidation === "paint" && !retryBlocked) {
        if (frames.renderSelectionOnlyFrame(transaction)) {
          return;
        }
        transaction.publication = { kind: "idle" };
      }
      if (
        invalidation === "paint" &&
        state.accepted !== null &&
        deps.isPresentationCurrent(state.accepted)
      ) {
        const authority = state.accepted;
        const nextTransientRangeOverlaySnapshot =
          state.acceptedTransientRangeOverlaySnapshot?.authority ===
            authority &&
          state.acceptedTransientRangeOverlaySnapshot.sourceRevision ===
            deps.getOverlaySourceRevision()
            ? state.acceptedTransientRangeOverlaySnapshot
            : painter.snapshotTransientRangeOverlays(authority);
        painter.withPaintContext(
          authority,
          nextTransientRangeOverlaySnapshot,
          null,
          () => targetHost.repaint(),
        );
        if (
          state.accepted !== authority ||
          !deps.isPresentationCurrent(authority)
        ) {
          return;
        }
        state.acceptedTransientRangeOverlaySnapshot =
          nextTransientRangeOverlaySnapshot;
        overlayCoordinator.syncTransientRangeLabels();
        deps.renderAcceptedInputPresentation();
        return;
      }
      if (!retryBlocked) frames.renderFrame(transaction);
    } catch (error) {
      if (deps.surfaceIsTerminal()) {
        runSurfaceCleanupCallbacks([
          () => transaction.discardCandidateResource?.(),
        ]);
        return;
      }
      if (
        isPublishedCanvasPresentationTransactionSuperseded(
          transaction,
          state.accepted,
          deps.isPresentationCurrent,
        )
      ) {
        // A product accepted-artifact hook may synchronously refresh and
        // publish a newer frame before the superseded outer hook throws.
        // The outer transaction no longer owns candidate or terminal
        // authority and must not invalidate the inner accepted resources.
        return;
      }
      const rollbackErrors =
        transaction.publication.kind !== "idle"
          ? runSurfaceCleanupCallbacks([
              () => frames.rollbackPresentationTransaction(transaction),
            ])
          : Object.freeze([]);
      if (rollbackErrors.length > 0) {
        error = new AggregateError(
          [error, ...rollbackErrors],
          "Canvas candidate rollback failed",
        );
      }
      const failureDisposition = classifyCanvasPresentationTransactionFailure(
        transaction,
        state.accepted,
      );
      if (failureDisposition === "superseded") {
        return;
      }
      const previousAccepted = transaction.previousAccepted;
      if (
        failureDisposition === "recoverable" &&
        previousAccepted !== null &&
        state.accepted === previousAccepted &&
        lifecycle.getState() !== "failed" &&
        lifecycle.getState() !== "disposed" &&
        deps.hasHostOwnership()
      ) {
        try {
          painter.restoreAcceptedTargets(previousAccepted);
          if (deps.isPresentationCurrent(previousAccepted)) {
            deps.syncSurfaceDomOverlays();
            deps.renderAcceptedInputPresentation();
          } else {
            // The old frame remains the visual fallback only. Its EditorState
            // or geometry no longer authorizes input or native controls.
            overlayCoordinator.clearInteractionOverlays();
            inputPresentationController.clear(
              ++state.inputPresentationSequence,
            );
            inputPresentationController.setCaretVisible(false);
          }
          if (sameRenderVersion(version, captureRenderVersion())) {
            const failure = canvasRenderFailure(error, invalidation);
            state.failedPresentation = { version, error: failure };
            try {
              deps.onError?.(failure);
            } catch {
              // Host diagnostics must not revoke an otherwise usable fallback.
            }
          }
          return;
        } catch (restoreError) {
          error = new AggregateError(
            [error, restoreError],
            "Canvas candidate failed and the preceding accepted frame could not be restored",
          );
        }
      }
      lifecycle.fail(canvasRenderFailure(error, invalidation));
    }
  };

  return { render };
}
