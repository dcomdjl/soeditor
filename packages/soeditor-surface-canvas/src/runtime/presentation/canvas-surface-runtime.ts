import { getExtensionDependencyFromEditor } from "@lexical/extension";
import { type LexicalEditor } from "lexical";

import {
  CanvasSurfaceExtension,
  sealCanvasSurfaceRegistry,
} from "../../extension/canvas-surface-extension.js";
import { createParagraphArtifactStore } from "@soeditor/render-kernel";
import {
  createSurfaceLifecycle,
  type SurfaceCompositionPublisher,
} from "@soeditor/core/surface";
import type { CanvasAttachOptions, CanvasSurface } from "../../types.js";
import { createCompositionSession } from "../interaction/ime-composition.js";
import { createCanvasCompositionSession } from "../composition/composition-session.js";
import { createParagraphRasterHost } from "../graphics/paragraph-raster-host.js";
import { createCanvasAtomResizeOverlay } from "./atom-resize-overlay.js";
import { createCanvasHost } from "../host.js";
import { createCanvasImageCache } from "../image-cache.js";
import { createCanvasEditorInvalidationState } from "../invalidation/canvas-editor-invalidation.js";
import { createCanvasInteraction } from "../interaction/canvas-interaction.js";
import { attachCanvasImeDebug } from "../interaction/ime-debug.js";
import { createCanvasSurfaceGestureArbiter } from "../interaction/surface-gesture-arbiter.js";
import {
  createCaretBlinkController,
  createPaintScheduler,
} from "../paint-scheduler.js";
import { createCanvasDocumentFlowEngine } from "./flow-layout-engine.js";
import { registerInlinePresentationSubscriptions } from "./inline-presentation-subscriptions.js";
import { createCanvasTransientRangeOverlaySourceCoordinator } from "./transient-range-overlay-source-coordinator.js";
import { createCanvasAcceptedPresentationAuthority } from "./canvas-accepted-authority.js";
import { createCanvasViewportAuthority } from "./canvas-viewport-authority.js";
import {
  deriveCanvasSurfaceCapabilities,
  unavailableCanvasSurfaceCapabilities,
} from "./surface-capabilities.js";
import { createCanvasVisualTargetHost } from "./target-host.js";
import {
  canvasPaintFailure,
  failedCanvasSurfaceDiagnostics,
  managedCanvasSurfaceFailure,
  presentationCanvasSurfaceDiagnostics,
} from "./canvas-surface-failure.js";
import {
  normalizeCanvasSurfaceRuntimeOptions,
  normalizeZoom,
  validateCanvasSurfaceContainer,
} from "./canvas-surface-options.js";
import { attachCanvasCaretDebug } from "./caret-debug.js";
import { createCanvasInputPresentationController } from "../input/input-presentation-controller.js";
import { createCanvasCapture } from "./view-capture.js";
import { createCanvasInlineInteraction } from "./inline-interaction.js";
import { createCanvasSurfaceRuntimeState } from "./canvas-surface-runtime-state.js";
import { createCanvasSurfacePainter } from "./canvas-surface-paint.js";
import { renderCanvasAcceptedInputPresentation } from "./canvas-surface-input-presentation.js";
import { disposeCanvasAcceptedPresentation } from "./canvas-surface-frame-render.js";
import { createCanvasSurfaceRenderLoop } from "./canvas-surface-render-loop.js";
import { observeCanvasSurfaceSources } from "./canvas-surface-sources.js";
import {
  createCanvasSurfaceInputFocusHandoff,
  createCanvasSurfaceInteraction,
  publishCanvasSurfaceFocus,
} from "./canvas-surface-interaction.js";
import { createCanvasSurfaceOwnership } from "./canvas-surface-ownership.js";
import {
  createCanvasSurfaceOverlayCoordinator,
  selectCanvasGridCell,
} from "./canvas-surface-overlays.js";

/**
 * The unified Canvas Surface runtime. Product providers and Surface's continuous
 * fallback differ only in how disposable flows are arranged into targets.
 */
export function attachCanvasSurfaceRuntime(
  editor: LexicalEditor,
  container: HTMLElement,
  options: CanvasAttachOptions,
  surfaceComposition: SurfaceCompositionPublisher,
  reportTerminalFailure: (error: unknown) => void,
): CanvasSurface {
  validateCanvasSurfaceContainer(container);
  if (editor.getRootElement() !== null) {
    throw new Error(
      "Canvas surface requires an editor without a Lexical DOM root",
    );
  }
  const doc = container.ownerDocument;
  const ownerWindow = doc.defaultView!;
  // Attach options are a one-time presentation snapshot. In particular,
  // terminal/resource observers may run long after attach returns and must not
  // dynamically read a host-mutated options object after validation.
  const {
    configuredWidth,
    configuredHeight,
    padding,
    graphicsProvider,
    textStyle,
    paragraphStyle,
    imageLoader,
    onImageReleaseError,
    onError,
    initialZoom,
    lineHeight,
    blockGap,
    color,
    background,
    maxActiveRasterBytes,
  } = normalizeCanvasSurfaceRuntimeOptions(options);
  const canvasExtension = getExtensionDependencyFromEditor(
    editor,
    CanvasSurfaceExtension,
  );
  const registry = sealCanvasSurfaceRegistry(editor);
  const lifecycle = createSurfaceLifecycle({
    onFailure(error) {
      reportTerminalFailure(error);
      onError?.(error);
    },
  });
  const state = createCanvasSurfaceRuntimeState();
  const imeDebug = attachCanvasImeDebug();
  const editorInvalidation = createCanvasEditorInvalidationState();

  const publishSurfaceFocus = (next: boolean, event?: FocusEvent): boolean =>
    publishCanvasSurfaceFocus(state, editor, ownerWindow, next, event);

  const failWith =
    (failure: Parameters<typeof managedCanvasSurfaceFailure>[1]) =>
    (error: unknown): void => {
      lifecycle.fail(managedCanvasSurfaceFailure(error, failure));
    };

  try {
    lifecycle.addCleanup(() => surfaceComposition.dispose());
    const shell = createCanvasHost(container, doc, imeDebug);
    const { host, caretOverlay, textInput } = shell;
    lifecycle.addCleanup(() => shell.dispose());
    caretOverlay.style.background = color;
    const inputPresentationController = createCanvasInputPresentationController(
      {
        caretElement: caretOverlay,
        nativeTextInput: textInput,
      },
    );
    lifecycle.addCleanup(() => inputPresentationController.dispose());
    const viewportAuthority = createCanvasViewportAuthority({
      host,
      container,
      ownerWindow,
      ...(configuredWidth === undefined ? {} : { configuredWidth }),
      ...(configuredHeight === undefined ? {} : { configuredHeight }),
      initialZoom,
      padding,
      lineHeight,
    });
    const paragraphRasterHost = createParagraphRasterHost(
      doc,
      graphicsProvider,
    );
    lifecycle.addCleanup(() => paragraphRasterHost.dispose());
    const flowEngine = createCanvasDocumentFlowEngine({
      registry,
      unsupportedNodePolicy: canvasExtension.config.unsupportedNodePolicy,
      graphicsProvider,
      textStyle,
      ...(paragraphStyle === undefined ? {} : { paragraphStyle }),
    });
    lifecycle.addCleanup(() => flowEngine.dispose());
    const placementTextStore = createParagraphArtifactStore(
      graphicsProvider.fontRevision,
    );
    lifecycle.addCleanup(() =>
      disposeCanvasAcceptedPresentation(state, placementTextStore),
    );
    const documentComposition = createCanvasCompositionSession();
    lifecycle.addCleanup(() => documentComposition.reset());
    const composition = createCompositionSession();
    lifecycle.addCleanup(() => composition.cancel());
    const gestureArbiter = createCanvasSurfaceGestureArbiter({
      // Use the actual mounted host realm. A caller-provided container may be
      // proxied across realms while createElement resolves to the host realm.
      ownerDocument: host.ownerDocument,
      onError: failWith({
        diagnosticCode: "SURFACE_INTERACTION_FAILED",
        stage: "interaction",
        safeMessage: "Canvas surface gesture arbitration failed",
        capability: "canvas-gesture-arbiter",
      }),
    });
    lifecycle.addCleanup(() => gestureArbiter.dispose());
    let interaction: ReturnType<typeof createCanvasInteraction> | null = null;
    let transientRangeOverlaySourceCoordinator!: ReturnType<
      typeof createCanvasTransientRangeOverlaySourceCoordinator
    >;
    let scheduler!: ReturnType<typeof createPaintScheduler>;
    let inlineInteraction: ReturnType<
      typeof createCanvasInlineInteraction
    > | null = null;
    let atomResizeOverlay: ReturnType<
      typeof createCanvasAtomResizeOverlay
    > | null = null;
    const surfaceIsTerminal = (): boolean => {
      const lifecycleState = lifecycle.getState();
      return lifecycleState === "failed" || lifecycleState === "disposed";
    };
    const imageCache = createCanvasImageCache(
      doc,
      () => {
        state.imageRevision += 1;
        scheduler.schedule();
      },
      {
        ...(imageLoader === undefined ? {} : { loader: imageLoader }),
        onLoadError: failWith({
          diagnosticCode: "SURFACE_RESOURCE_FAILED",
          stage: "resource",
          safeMessage: "Canvas image resource publication failed",
          capability: "image-resource",
        }),
        onReleaseError(error) {
          try {
            onImageReleaseError?.(error);
          } catch {
            // Host diagnostics must not prevent the active Surface from failing
            // closed or reject a stale loader continuation after it has closed.
          }
          failWith({
            diagnosticCode: "SURFACE_RESOURCE_FAILED",
            stage: "resource",
            safeMessage: "Canvas image resource cleanup failed",
            capability: "image-resource",
          })(error);
        },
      },
    );
    lifecycle.addCleanup(() => imageCache.dispose());

    const painter = createCanvasSurfacePainter({
      state,
      host,
      color,
      background,
      paragraphRasterHost,
      imageResolver: imageCache.resolve,
      getTargetHost: () => targetHost,
      getTransientRangeOverlaySources: () =>
        registry.getTransientRangeOverlaySources(),
      getOverlaySourceRevision: () =>
        transientRangeOverlaySourceCoordinator.getRevision(),
      getInlineInteraction: () => inlineInteraction,
      isPresentationCurrent: (presentation) =>
        acceptedAuthority.isPresentationCurrent(presentation),
      schedule: () => scheduler.schedule(),
      onPaintFailure(error) {
        lifecycle.fail(
          canvasPaintFailure(error, "Canvas surface painting failed"),
        );
      },
    });
    let syncSurfaceDomOverlays = () => {};
    const targetHost = createCanvasVisualTargetHost({
      shell,
      fallbackViewportWidth: viewportAuthority.viewportWidth,
      fallbackViewportHeight: viewportAuthority.viewportHeight,
      maxActiveEstimatedBytes: maxActiveRasterBytes,
      retainOwnership: () => retainHostOwnership(),
      onRasterReleased(canvas) {
        paragraphRasterHost.release(canvas);
      },
      onViewportChange() {
        interaction?.invalidateResizeGesture();
        syncSurfaceDomOverlays();
        // The target host already painted new rasters. Scrolling only moves
        // input geometry; pending hover, resize or selection paints still win.
        scheduler.schedule("overlay");
      },
      onRasterBatch: paragraphRasterHost.prepareBatch,
      onTargetsMounted: painter.paintMountedTargets,
      onError(error) {
        lifecycle.fail(
          canvasPaintFailure(error, "Canvas raster target update failed"),
        );
      },
    });
    lifecycle.addCleanup(() => targetHost.dispose());
    const overlayCoordinator = createCanvasSurfaceOverlayCoordinator({
      editor,
      host,
      overlayRoot: shell.surfaceOverlay,
      registry,
      gestureArbiter,
      getAccepted: () => state.accepted,
      isPresentationCurrent: (presentation) =>
        acceptedAuthority.isPresentationCurrent(presentation),
      getViewportRect: () => targetHost.getViewportRect(),
      getActiveVisualAddress: () => state.activeVisualAddress,
      getZoom: () => viewportAuthority.getZoom(),
      getTransientRangeOverlays(presentation) {
        return state.acceptedTransientRangeOverlaySnapshot?.authority ===
          presentation
          ? state.acceptedTransientRangeOverlaySnapshot.overlays
          : Object.freeze([]);
      },
      canInteract: () => interaction?.hasActiveCompositionLease() !== true,
      onInlineScroll(key, offset) {
        if (
          !Number.isFinite(offset) ||
          state.inlineScrollOffsets.get(key) === offset
        )
          return;
        state.inlineScrollOffsets.set(key, offset);
        viewportAuthority.invalidate();
        scheduler.schedule();
      },
      focusCell(view, cellKey) {
        const blockKey = selectCanvasGridCell(
          editor,
          state.accepted,
          view,
          cellKey,
          acceptedAuthority.isFrameCurrent,
        );
        if (blockKey === null) {
          return false;
        }
        state.visualAffinity = Object.freeze({
          blockKey,
          offset: 0,
          affinity: "downstream",
        });
        return true;
      },
      focusSurface() {
        inputFocusHandoff.focus();
      },
      onOverlayError: failWith({
        diagnosticCode: "SURFACE_OVERLAY_FAILED",
        stage: "overlay",
        safeMessage: "Canvas control overlay failed",
        capability: "block-grid-controls",
      }),
      onIsolatedFocus() {
        interaction?.invalidateComposition();
        publishSurfaceFocus(false);
        inputPresentationController.clear(++state.inputPresentationSequence);
        inputPresentationController.setCaretVisible(false);
      },
      onIsolatedPointerDown() {
        interaction?.invalidateComposition();
      },
    });
    syncSurfaceDomOverlays = () => overlayCoordinator.sync();
    lifecycle.addCleanup(() => overlayCoordinator.dispose());

    const { hasHostOwnership, retainHostOwnership, assertOwnedAndUsable } =
      createCanvasSurfaceOwnership({ container, host, targetHost, lifecycle });

    const acceptedAuthority = createCanvasAcceptedPresentationAuthority({
      editor,
      getFontRevision: () => graphicsProvider.fontRevision,
      viewportAuthority,
      getAccepted: () => state.accepted,
      retainHostOwnership,
      canInteract: () => lifecycle.canInteract(),
      getPendingSelectionEditorState: () =>
        editorInvalidation.getPendingSelectionEditorState(),
      hasPendingDirtyNodes: () => editorInvalidation.hasDirtyNodes(),
      isFullFlowLayoutForced: () => editorInvalidation.isFullLayoutForced(),
      isComposing: () => composition.getSnapshot().status === "composing",
      getCompositionAuthority: () => composition.getAuthority(),
      flushPendingFrame: () => flushPendingFrame(),
      getActiveStoryId: () => state.activeStoryId,
      setActiveStoryId: (storyId) => {
        state.activeStoryId = storyId;
      },
      pointerPoint: (event, capturedContinuation) =>
        targetHost.pointerPoint(event, capturedContinuation),
    });

    const blink = createCaretBlinkController({
      onTick: (visible) =>
        inputPresentationController.setCaretVisible(state.focused && visible),
      ownerWindow,
    });
    lifecycle.addCleanup(() => blink.stop());
    const caretDebug = attachCanvasCaretDebug();
    lifecycle.addCleanup(() => caretDebug?.publish(null));

    const renderAcceptedInputPresentation = (): boolean =>
      renderCanvasAcceptedInputPresentation({
        state,
        host,
        caretOverlay,
        textInputTarget: textInput.focusTarget,
        inputPresentationController,
        blink,
        imeDebug,
        caretDebug,
        atomResizeOverlay,
        inlineInteraction,
        isPresentationCurrent: acceptedAuthority.isPresentationCurrent,
        repaintAccepted: (presentation) =>
          painter.withPaintContext(
            presentation,
            painter.snapshotTransientRangeOverlays(presentation),
            null,
            () => targetHost.repaint(),
          ),
        getZoom: () => viewportAuthority.getZoom(),
        getCompositionAuthority: () => composition.getAuthority(),
      });

    const renderSafely = createCanvasSurfaceRenderLoop({
      state,
      lifecycle,
      editor,
      registry,
      viewportAuthority,
      editorInvalidation,
      composition,
      documentComposition,
      flowEngine,
      placementTextStore,
      graphicsProvider,
      padding,
      lineHeight,
      blockGap,
      maxActiveRasterBytes,
      background,
      host,
      textInput,
      imeDebug,
      inputPresentationController,
      targetHost,
      overlayCoordinator,
      painter,
      getInteraction: () => interaction,
      schedule: (invalidation) => scheduler.schedule(invalidation),
      surfaceIsTerminal,
      retainHostOwnership,
      hasHostOwnership,
      isPresentationCurrent: acceptedAuthority.isPresentationCurrent,
      getOverlaySourceRevision: () =>
        transientRangeOverlaySourceCoordinator.getRevision(),
      syncSurfaceDomOverlays: () => syncSurfaceDomOverlays(),
      renderAcceptedInputPresentation,
      onError,
    }).render;

    scheduler = createPaintScheduler(renderSafely, ownerWindow);
    const getCurrentAccepted = () =>
      state.accepted !== null &&
      acceptedAuthority.isPresentationCurrent(state.accepted)
        ? state.accepted
        : null;
    lifecycle.addCleanup(() => scheduler.dispose());
    atomResizeOverlay = createCanvasAtomResizeOverlay({
      editor,
      registry,
      overlayRoot: shell.surfaceOverlay,
      getAccepted: getCurrentAccepted,
      getViewport: () => targetHost.getViewportRect(),
      getPreview: () =>
        state.resizePreview !== null && "targetKey" in state.resizePreview
          ? state.resizePreview
          : null,
    });
    lifecycle.addCleanup(() => atomResizeOverlay?.dispose());
    inlineInteraction = createCanvasInlineInteraction({
      editor,
      registry,
      host,
      overlayRoot: shell.surfaceOverlay,
      getAccepted: getCurrentAccepted,
      acquireAccepted: () =>
        acceptedAuthority.acquireFrame() === null ? null : getCurrentAccepted(),
      getViewport: () => targetHost.getViewportRect(),
      getResizeOverlayTarget: () => atomResizeOverlay?.getTargetKey() ?? null,
      schedule: () => scheduler.schedule("paint"),
    });
    lifecycle.addCleanup(() => inlineInteraction?.dispose());

    transientRangeOverlaySourceCoordinator =
      createCanvasTransientRangeOverlaySourceCoordinator({
        getSources: () => registry.getTransientRangeOverlaySources(),
        subscribeSources: (listener) =>
          registry.subscribeTransientRangeOverlaySources(listener),
        onChange: () => scheduler.schedule("paint"),
      });
    lifecycle.addCleanup(() =>
      transientRangeOverlaySourceCoordinator.dispose(),
    );

    const invalidateFullLayout = (): void => {
      interaction?.invalidatePointerGesture();
      viewportAuthority.invalidate();
      // A forced derive must not destroy the paragraph resources backing the
      // currently accepted fallback before its replacement has painted.
      flowEngine.invalidateCandidates();
      documentComposition.invalidateCandidates();
      editorInvalidation.forceFullRefresh();
    };
    lifecycle.addCleanup(
      registerInlinePresentationSubscriptions(
        registry.getInlinePresentationSources(),
        () => {
          if (surfaceIsTerminal()) return;
          invalidateFullLayout();
          scheduler.schedule("layout");
        },
      ),
    );

    const flushPendingFrame = (): void => {
      scheduler.flush(
        editorInvalidation.hasPendingSelectionEditorState(
          editor.getEditorState(),
        )
          ? "paint"
          : "layout",
      );
    };

    const inputFocusHandoff = createCanvasSurfaceInputFocusHandoff({
      state,
      lifecycle,
      editor,
      host,
      textInput,
      imeDebug,
      inputPresentationController,
      isPresentationCurrent: (presentation) =>
        acceptedAuthority.isPresentationCurrent(presentation),
      retainHostOwnership,
      flushPendingFrame,
      renderAcceptedInputPresentation,
    });

    const capture = createCanvasCapture({
      editor,
      doc,
      paragraphRasterHost,
      imageCache,
      color,
      background,
      getAccepted: () => {
        assertOwnedAndUsable();
        acceptedAuthority.acquireFrame();
        return getCurrentAccepted();
      },
      isCurrent: (frame) =>
        state.accepted === frame &&
        acceptedAuthority.isPresentationCurrent(frame),
      getRasters: () => targetHost.getMountedRasters(),
    });
    lifecycle.addCleanup(capture.dispose);

    interaction = createCanvasSurfaceInteraction({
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
      getAtomResizeOverlay: () => atomResizeOverlay,
      schedule: (invalidation) => scheduler.schedule(invalidation),
      retainHostOwnership,
      flushPendingFrame,
      renderAcceptedInputPresentation,
      publishSurfaceFocus,
    });
    interaction.bind();
    lifecycle.addCleanup(() => interaction?.unbind());
    lifecycle.addCleanup(() => {
      publishSurfaceFocus(false);
    });

    observeCanvasSurfaceSources({
      state,
      lifecycle,
      editor,
      editorInvalidation,
      composition,
      viewportAuthority,
      imeDebug,
      ownerWindow,
      container,
      host,
      getInteraction: () => interaction,
      schedule: (invalidation) => scheduler.schedule(invalidation),
      retainHostOwnership,
    });

    queueMicrotask(() => {
      if (lifecycle.getState() === "attaching") {
        renderSafely("layout");
      }
    });

    return {
      kind: "canvas",
      ready: lifecycle.ready,
      closed: lifecycle.closed,
      captureTargets: capture.captureTargets,
      renderTargets: capture.renderTargets,
      focus(): void {
        assertOwnedAndUsable();
        inputFocusHandoff.focus(true);
      },
      blur(): void {
        assertOwnedAndUsable();
        interaction?.invalidatePointerGesture();
        publishSurfaceFocus(false);
        blink.stop();
        if (interaction?.hasActiveCompositionLease() === true) {
          interaction?.invalidateComposition();
        }
        textInput.blur();
        host.blur();
        scheduler.schedule("overlay");
      },
      setZoom(next): void {
        assertOwnedAndUsable();
        const normalized = normalizeZoom(next);
        if (viewportAuthority.setZoom(normalized)) {
          interaction?.invalidatePointerGesture();
          scheduler.schedule();
        }
      },
      getZoom(): number {
        assertOwnedAndUsable();
        return viewportAuthority.getZoom();
      },
      getScrollOffset() {
        assertOwnedAndUsable();
        return Object.freeze({ x: host.scrollLeft, y: host.scrollTop });
      },
      setScrollOffset(offset): void {
        assertOwnedAndUsable();
        if (!Number.isFinite(offset.x) || !Number.isFinite(offset.y)) {
          throw new TypeError("Canvas surface scroll offset must be finite");
        }
        host.scrollLeft = offset.x;
        host.scrollTop = offset.y;
      },
      getCapabilities() {
        if (lifecycle.getState() === "disposed") {
          lifecycle.assertUsable();
        }
        if (lifecycle.getState() === "failed" || !retainHostOwnership()) {
          return unavailableCanvasSurfaceCapabilities();
        }
        const frame = acceptedAuthority.acquireFrame();
        if (frame === null) {
          return unavailableCanvasSurfaceCapabilities();
        }
        const presentation = state.accepted!;
        return deriveCanvasSurfaceCapabilities(
          presentation.formal.flows,
          editor.isEditable(),
        );
      },
      getDiagnostics() {
        if (lifecycle.getState() === "disposed") {
          lifecycle.assertUsable();
        }
        if (lifecycle.getState() === "failed") {
          return failedCanvasSurfaceDiagnostics(lifecycle.getPrimaryFailure());
        }
        if (!retainHostOwnership()) {
          return failedCanvasSurfaceDiagnostics(lifecycle.getPrimaryFailure());
        }
        const presentation = state.accepted;
        return presentationCanvasSurfaceDiagnostics(
          state.failedPresentation,
          presentation !== null &&
            acceptedAuthority.isPresentationCurrent(presentation)
            ? presentation
            : null,
        );
      },
      refresh(): void {
        assertOwnedAndUsable();
        invalidateFullLayout();
        scheduler.flush();
      },
      dispose(): void {
        lifecycle.dispose();
      },
    };
  } catch (error) {
    void lifecycle.ready.catch(() => {});
    lifecycle.fail(
      managedCanvasSurfaceFailure(error, {
        diagnosticCode: "SURFACE_ATTACH_FAILED",
        stage: "attach",
        safeMessage: "Canvas surface attachment failed",
        capability: "surface-attach",
      }),
    );
    throw error;
  }
}
