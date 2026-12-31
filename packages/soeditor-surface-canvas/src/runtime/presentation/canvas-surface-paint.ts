import type { TargetPaintDamage } from "./target-paint-invalidation.js";
import type { ParagraphRasterHost } from "../graphics/paragraph-raster-host.js";
import type {
  CanvasSurfaceRuntimeState,
  TransientRangeOverlayPaintSnapshot,
} from "./canvas-surface-runtime-state.js";
import type { createCanvasInlineInteraction } from "./inline-interaction.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";
import type {
  createCanvasVisualTargetHost,
  MountedCanvasRaster,
} from "./target-host.js";
import { paintTargets } from "./target-paint.js";
import { deriveTransientRangeOverlaySnapshots } from "./transient-range-overlays.js";

type CanvasVisualTargetHost = ReturnType<typeof createCanvasVisualTargetHost>;

/**
 * Paint-context owner for one Canvas Surface: stages the presentation that
 * synchronous target paints must use and paints mounted raster targets.
 */
export function createCanvasSurfacePainter(deps: {
  readonly state: CanvasSurfaceRuntimeState;
  readonly host: HTMLElement;
  readonly color: string;
  readonly background: string;
  readonly paragraphRasterHost: ParagraphRasterHost;
  readonly imageResolver: Parameters<typeof paintTargets>[2]["imageResolver"];
  readonly getTargetHost: () => CanvasVisualTargetHost;
  readonly getTransientRangeOverlaySources: () => Parameters<
    typeof deriveTransientRangeOverlaySnapshots
  >[2];
  readonly getOverlaySourceRevision: () => number;
  readonly getInlineInteraction: () => ReturnType<
    typeof createCanvasInlineInteraction
  > | null;
  readonly isPresentationCurrent: (
    presentation: CanvasPresentationFrame,
  ) => boolean;
  readonly schedule: () => void;
  readonly onPaintFailure: (error: unknown) => void;
}) {
  const { state } = deps;

  const snapshotTransientRangeOverlays = (
    authority: CanvasPresentationFrame,
  ): TransientRangeOverlayPaintSnapshot =>
    Object.freeze({
      authority,
      sourceRevision: deps.getOverlaySourceRevision(),
      overlays: deriveTransientRangeOverlaySnapshots(
        authority.editorState,
        authority.formal,
        deps.getTransientRangeOverlaySources(),
      ),
    });

  const withPaintContext = <T>(
    presentation: CanvasPresentationFrame,
    overlaySnapshot: TransientRangeOverlayPaintSnapshot,
    damageByTargetId: ReadonlyMap<string, TargetPaintDamage> | null,
    paint: () => T,
    allowStale = false,
  ): T => {
    const previous = state.paintContext;
    state.paintContext = Object.freeze({
      presentation,
      overlaySnapshot,
      damageByTargetId,
      allowStale,
    });
    try {
      return paint();
    } finally {
      state.paintContext = previous;
    }
  };

  const paintMountedTargets = (
    targets: readonly MountedCanvasRaster[],
    fullPaintRasterIds: Parameters<
      typeof paintTargets
    >[2]["fullPaintRasterIds"],
  ): void => {
    try {
      const activePaintContext = state.paintContext;
      const presentation = activePaintContext?.presentation ?? state.accepted;
      if (presentation === null) {
        return;
      }
      const inlineInteraction = deps.getInlineInteraction();
      const ownerFocusKey = inlineInteraction?.getOwnerFocusKey();
      const completed = paintTargets(targets, presentation, {
        suppressSelection:
          inlineInteraction?.suppressSelection(presentation.editorState) ??
          false,
        paragraphRasterHost: deps.paragraphRasterHost,
        zoom: presentation.geometry.zoom,
        dpr: presentation.rasterPlan.dpr,
        color: deps.color,
        background: deps.background,
        imageResolver: deps.imageResolver,
        interactionState: {
          ...state.pointerPaintState,
          ...(state.resizePreview !== null && "targetKey" in state.resizePreview
            ? { resizingAtomKey: state.resizePreview.targetKey }
            : {}),
          ...(ownerFocusKey == null
            ? {}
            : { suppressedChromeOwnerKey: ownerFocusKey }),
        },
        gridResizePreview:
          state.resizePreview !== null && "gridKey" in state.resizePreview
            ? state.resizePreview
            : null,
        selectionAddress: presentation.selectionAddress,
        transientRangeOverlays:
          activePaintContext?.overlaySnapshot.authority === presentation
            ? activePaintContext.overlaySnapshot.overlays
            : state.acceptedTransientRangeOverlaySnapshot?.authority ===
                presentation
              ? state.acceptedTransientRangeOverlaySnapshot.overlays
              : Object.freeze([]),
        fullPaintRasterIds,
        ...(activePaintContext?.damageByTargetId == null
          ? {}
          : { damageByTargetId: activePaintContext.damageByTargetId }),
        isPresentationAuthorityCurrent: () =>
          (state.paintContext?.presentation ?? state.accepted) ===
            presentation &&
          (state.paintContext?.allowStale === true &&
          state.paintContext.presentation === presentation
            ? true
            : deps.isPresentationCurrent(presentation)),
      });
      if (!completed) {
        deps.schedule();
      }
    } catch (error) {
      // Candidate and rollback paints run synchronously inside setPlan().
      // Let their transaction owner decide whether the preceding accepted
      // frame can be restored. Lazy paints of an already accepted target
      // have no such staging boundary and remain terminal backend errors.
      if (state.paintContext !== null) {
        throw error;
      }
      deps.onPaintFailure(error);
    }
  };

  const restoreAcceptedTargets = (
    presentation: CanvasPresentationFrame,
  ): void => {
    const acceptedOverlaySnapshot = state.acceptedTransientRangeOverlaySnapshot;
    const overlaySnapshot =
      acceptedOverlaySnapshot?.authority === presentation
        ? acceptedOverlaySnapshot
        : Object.freeze({
            authority: presentation,
            sourceRevision: deps.getOverlaySourceRevision(),
            overlays: Object.freeze([]),
          });
    withPaintContext(
      presentation,
      overlaySnapshot,
      null,
      () => {
        deps.host.style.background = presentation.usesContinuousArrangement
          ? deps.background
          : "transparent";
        deps
          .getTargetHost()
          .setPlan(
            presentation.presented.plan,
            presentation.rasterPlan,
            presentation.geometry.zoom,
          );
      },
      true,
    );
  };

  return {
    snapshotTransientRangeOverlays,
    withPaintContext,
    paintMountedTargets,
    restoreAcceptedTargets,
  };
}

export type CanvasSurfacePainter = ReturnType<
  typeof createCanvasSurfacePainter
>;
