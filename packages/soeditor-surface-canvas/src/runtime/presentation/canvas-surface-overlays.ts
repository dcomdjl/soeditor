import type { LexicalEditor } from "lexical";

import type {
  LayoutRect,
  CanvasTransientRangeOverlaySnapshot,
  CanvasScenePlacementAddress,
} from "@soeditor/render-kernel";
import {
  editableBlocksInBlocks,
  gridCellForSourceKey,
} from "@soeditor/render-kernel";
import type { CanvasSurfaceRegistry } from "../../extension/canvas-surface-extension.js";
import type { AcceptedCanvasFrame } from "../frame.js";
import type { CanvasSurfaceGestureArbiter } from "../interaction/surface-gesture-arbiter.js";
import { setCollapsedSelectionFromBlockOffset } from "../selection/selection-writer.js";
import {
  createBlockGridControlsDomOverlay,
  type BlockGridControlsDomOverlayView,
} from "./block-grid-controls-dom-overlay.js";
import { deriveBlockGridControlsDomOverlayView } from "./block-grid-controls-overlay-view.js";
import { createCanvasDomOverlay } from "./canvas-dom-overlay.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";
import { presentationRectsOverlap } from "./presentation-geometry.js";
import { resolveTransientRangePresentationCaret } from "./presentation-caret.js";
import {
  createTransientRangeLabelDomOverlay,
  type TransientRangeLabelDomOverlayItem,
} from "./transient-range-label-dom-overlay.js";
import { runSurfaceCleanupCallbacks } from "./canvas-surface-failure.js";
import { createCanvasInlineScrollOverlay } from "./inline-scroll-overlay.js";

interface CanvasSurfaceOverlayCoordinator {
  sync(): void;
  syncBlockGridControls(): void;
  syncDomEmbed(): void;
  syncTransientRangeLabels(): void;
  clearDomEmbed(): void;
  clearInteractionOverlays(): void;
  dispose(): void;
}

/**
 * Owns native DOM overlays derived from the current Accepted Presentation.
 *
 * The coordinator never owns document/selection state. Every sync reads the
 * runtime's accepted authority and viewport snapshot, then projects disposable
 * native DOM only. Durable grid mutations remain in the injected Lexical
 * focus/command callbacks.
 */
export function createCanvasSurfaceOverlayCoordinator(input: {
  readonly editor: LexicalEditor;
  readonly host: HTMLElement;
  readonly overlayRoot: HTMLElement;
  readonly registry: CanvasSurfaceRegistry;
  readonly gestureArbiter: CanvasSurfaceGestureArbiter;
  readonly getAccepted: () => CanvasPresentationFrame | null;
  readonly isPresentationCurrent: (
    presentation: CanvasPresentationFrame,
  ) => boolean;
  readonly getViewportRect: () => LayoutRect;
  readonly getActiveVisualAddress: () => Pick<
    CanvasScenePlacementAddress,
    "targetId" | "placementId"
  > | null;
  readonly getZoom: () => number;
  readonly getTransientRangeOverlays: (
    presentation: CanvasPresentationFrame,
  ) => readonly CanvasTransientRangeOverlaySnapshot[];
  readonly canInteract: () => boolean;
  readonly focusCell: (
    view: BlockGridControlsDomOverlayView,
    cellKey: string,
  ) => boolean;
  readonly focusSurface: () => void;
  readonly onOverlayError: (error: unknown) => void;
  readonly onIsolatedFocus: () => void;
  readonly onIsolatedPointerDown: () => void;
  readonly onInlineScroll?: (gridKey: string, offset: number) => void;
}): CanvasSurfaceOverlayCoordinator {
  const authorityIsCurrent = (authority: object): boolean => {
    const accepted = input.getAccepted();
    return (
      accepted === authority &&
      input.isPresentationCurrent(authority as CanvasPresentationFrame)
    );
  };
  const inlineScrollOverlay = createCanvasInlineScrollOverlay({
    host: input.host,
    overlayRoot: input.overlayRoot,
    canScroll: input.canInteract,
    onScroll: (key, offset) => input.onInlineScroll?.(key, offset),
  });

  let domEmbedOverlay: ReturnType<typeof createCanvasDomOverlay> | null = null;
  const blockGridControlsOverlay = createBlockGridControlsDomOverlay({
    editor: input.editor,
    host: input.host,
    overlayRoot: input.overlayRoot,
    gestureArbiter: input.gestureArbiter,
    isAuthorityCurrent: authorityIsCurrent,
    canInteract: input.canInteract,
    focusCell: input.focusCell,
    focusSurface: input.focusSurface,
    onError(error) {
      blockGridControlsOverlay.render(null);
      domEmbedOverlay?.render(null);
      input.onOverlayError(error);
    },
  });

  domEmbedOverlay = createCanvasDomOverlay({
    overlayRoot: input.overlayRoot,
    registry: input.registry,
    gestureArbiter: input.gestureArbiter,
    isAuthorityCurrent: authorityIsCurrent,
    onIsolatedFocus: input.onIsolatedFocus,
    onIsolatedPointerDown: input.onIsolatedPointerDown,
  });

  const transientRangeLabelOverlay = createTransientRangeLabelDomOverlay({
    overlayRoot: input.overlayRoot,
  });

  const syncBlockGridControls = (): void => {
    const accepted = input.getAccepted();
    blockGridControlsOverlay.render(
      accepted === null
        ? null
        : deriveBlockGridControlsDomOverlayView(
            accepted,
            input.getViewportRect(),
            input.editor.isEditable(),
            input.getActiveVisualAddress(),
          ),
    );
  };

  const syncDomEmbed = (): void => {
    const accepted = input.getAccepted();
    domEmbedOverlay!.render(
      accepted === null
        ? null
        : Object.freeze({
            authority: accepted,
            index: accepted.domOverlayIndex,
            viewportRect: input.getViewportRect(),
          }),
    );
  };

  const syncTransientRangeLabels = (): void => {
    const presentation = input.getAccepted();
    const zoom = input.getZoom();
    if (presentation === null || !input.isPresentationCurrent(presentation)) {
      transientRangeLabelOverlay.render(Object.freeze([]), zoom);
      return;
    }
    const viewportRect = input.getViewportRect();
    const labels = input
      .getTransientRangeOverlays(presentation)
      .flatMap<TransientRangeLabelDomOverlayItem>((snapshot) => {
        if (snapshot.label === undefined || snapshot.label.length === 0) {
          return [];
        }
        const caret = resolveTransientRangePresentationCaret(
          presentation,
          snapshot.focus,
          viewportRect,
        );
        if (caret === null || !presentationRectsOverlap(caret, viewportRect)) {
          return [];
        }
        return [
          Object.freeze({
            id: snapshot.id,
            x: caret.x,
            y: caret.y,
            color: snapshot.caretColor,
            label: snapshot.label,
          }),
        ];
      });
    transientRangeLabelOverlay.render(Object.freeze(labels), zoom);
  };

  let disposed = false;
  return Object.freeze({
    sync(): void {
      const accepted = input.getAccepted();
      inlineScrollOverlay.render(
        accepted?.inlineScrollViewports ?? [],
        input.getZoom(),
        input.getViewportRect(),
      );
      syncBlockGridControls();
      syncDomEmbed();
      syncTransientRangeLabels();
    },
    syncBlockGridControls,
    syncDomEmbed,
    syncTransientRangeLabels,
    clearDomEmbed(): void {
      domEmbedOverlay!.render(null);
    },
    clearInteractionOverlays(): void {
      inlineScrollOverlay.render([], input.getZoom(), input.getViewportRect());
      blockGridControlsOverlay.render(null);
      domEmbedOverlay!.render(null);
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      const cleanupErrors = runSurfaceCleanupCallbacks([
        () => inlineScrollOverlay.dispose(),
        () => transientRangeLabelOverlay.dispose(),
        () => domEmbedOverlay?.dispose(),
        () => blockGridControlsOverlay.dispose(),
      ]);
      domEmbedOverlay = null;
      if (cleanupErrors.length > 0) {
        throw new AggregateError(
          cleanupErrors,
          "Canvas Surface overlay cleanup failed",
        );
      }
    },
  });
}

/**
 * Collapse the Lexical selection to the first editable block of a block-grid
 * cell in the current accepted presentation. Returns that block key, or null
 * when the overlay view, frame or cell no longer matches accepted authority.
 */
export function selectCanvasGridCell(
  editor: LexicalEditor,
  presentation: CanvasPresentationFrame | null,
  view: BlockGridControlsDomOverlayView,
  cellKey: string,
  isFrameCurrent: (frame: AcceptedCanvasFrame) => boolean,
): string | null {
  if (presentation === null || presentation !== view.authority) {
    return null;
  }
  const flowId = presentation.formal.flowIdByBlockKey.get(view.gridKey);
  const flow =
    flowId === undefined
      ? undefined
      : presentation.formal.flowsById.get(flowId);
  const frame =
    flow === undefined
      ? undefined
      : presentation.framesByStoryId.get(flow.storyId);
  if (frame === undefined || !isFrameCurrent(frame)) {
    return null;
  }
  const address = gridCellForSourceKey(frame.formalLayout, cellKey);
  if (address === null || address.gridBlock.key !== view.gridKey) {
    return null;
  }
  const block = editableBlocksInBlocks(address.cell.blocks)[0];
  if (block === undefined) {
    return null;
  }
  setCollapsedSelectionFromBlockOffset(editor, block, 0, "downstream");
  return block.key;
}
