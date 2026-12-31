import type { CanvasSurfaceRegistry } from "../../extension/canvas-surface-extension.js";
import type {
  AnyCanvasDomOverlayRenderer,
  CanvasDomOverlayGeometry,
  CanvasDomOverlayHandle,
  CanvasDomOverlaySnapshot,
} from "../../extension/canvas-dom-overlay.js";
import {
  encodeStableIdentity,
  canvasScenePlacementAddressKey,
} from "@soeditor/render-kernel";
import type {
  LayoutRect,
  BlockLayout,
  CanvasDomOverlayDescriptor,
  CanvasTargetDecoration,
  CanvasSceneModel,
} from "@soeditor/render-kernel";
import type {
  CanvasSurfaceGestureArbiter,
  CanvasSurfaceGestureCancelReason,
  CanvasSurfaceGestureReceipt,
} from "../interaction/surface-gesture-arbiter.js";
import { intersectPresentationRects } from "./presentation-geometry.js";
import { createCanvasRectSpatialIndex } from "./target-spatial-index.js";

interface CanvasDomOverlayView {
  readonly foreground?: readonly CanvasTargetDecoration[];
  readonly instanceId: string;
  readonly sourceKey: string;
  readonly descriptor: CanvasDomOverlayDescriptor;
  readonly geometry: CanvasDomOverlayGeometry;
  readonly order: number;
}

/** Accepted-scene index reused by viewport-only overlay synchronization. */
export interface CanvasDomOverlaySpatialIndex {
  readonly views: readonly CanvasDomOverlayView[];
  readonly rendererIds: readonly string[];
}

interface CanvasDomOverlaySpatialQuery {
  readonly views: readonly CanvasDomOverlayView[];
  /** Number of y-overlapping candidates inspected before exact 2D filtering. */
  readonly inspectedViewCount: number;
}

const spatialRootByIndex = new WeakMap<
  CanvasDomOverlaySpatialIndex,
  ReturnType<typeof createCanvasRectSpatialIndex<CanvasDomOverlayView>>
>();

interface MountedCanvasDomOverlay {
  foreground?: HTMLDivElement;
  readonly renderer: AnyCanvasDomOverlayRenderer;
  readonly clip: HTMLDivElement;
  readonly container: HTMLDivElement;
  readonly handle: CanvasDomOverlayHandle<unknown>;
  readonly eventIsolation: CanvasDomOverlayEventIsolation;
  eventMode: CanvasDomOverlayDescriptor["eventMode"];
}

interface CanvasDomOverlayEventIsolation {
  cancel(reason: CanvasSurfaceGestureCancelReason): void;
  dispose(): void;
}

/**
 * Derive DOM overlay instances exclusively from accepted scene/layout data.
 * No DOM measurement participates in this mapping.
 */
export function deriveCanvasDomOverlayViews(
  scene: CanvasSceneModel,
  zoom: number,
): readonly CanvasDomOverlayView[] {
  if (!Number.isFinite(zoom) || zoom <= 0) {
    throw new RangeError("Canvas DOM overlay zoom must be positive and finite");
  }
  const views: CanvasDomOverlayView[] = [];
  let atomOrder = 0;
  for (const sceneTarget of scene.targets) {
    for (const scenePlacement of sceneTarget.placements) {
      const targetRect = sceneTarget.target.rect;
      visitLayoutBlocks(scenePlacement.layout.blocks, (block) => {
        for (const atom of block.atomRuns ?? []) {
          const descriptor = atom.domOverlay;
          if (
            descriptor === undefined ||
            intersectPresentationRects(
              atom.rect,
              scenePlacement.placement.sourceRect,
            ) === null
          ) {
            continue;
          }
          const targetLocalRect =
            scenePlacement.transform.sourceRectToTargetBounds(atom.rect);
          const visibleTargetLocalRect = intersectPresentationRects(
            targetLocalRect,
            scenePlacement.visibleRect,
          );
          if (visibleTargetLocalRect === null) {
            continue;
          }
          const documentRect = translateRect(
            targetLocalRect,
            targetRect.x,
            targetRect.y,
          );
          const visibleDocumentRect = translateRect(
            visibleTargetLocalRect,
            targetRect.x,
            targetRect.y,
          );
          const placementAddress = canvasScenePlacementAddressKey(
            scenePlacement.address,
          );
          const instanceId = encodeStableIdentity([
            "canvas-dom-overlay",
            placementAddress,
            atom.key,
          ]);
          const foreground = (
            sceneTarget.target.appearance?.decorations ?? []
          ).flatMap((item) => {
            if (item.layer !== "foreground") return [];
            const rect = intersectPresentationRects(
              item.rect,
              visibleTargetLocalRect,
            );
            return rect === null
              ? []
              : [
                  Object.freeze({
                    ...item,
                    rect: translateRect(
                      rect,
                      -visibleTargetLocalRect.x,
                      -visibleTargetLocalRect.y,
                    ),
                  }),
                ];
          });
          views.push(
            Object.freeze({
              instanceId,
              sourceKey: atom.key,
              descriptor:
                scenePlacement.placement.selectionActivation === "double-click"
                  ? Object.freeze({
                      ...descriptor,
                      eventMode: "pass-through" as const,
                    })
                  : descriptor,
              ...(foreground.length === 0
                ? {}
                : { foreground: Object.freeze(foreground) }),
              geometry: Object.freeze({
                documentRect,
                visibleDocumentRect,
                zoom,
                targetId: scenePlacement.address.targetId,
                placementId: scenePlacement.address.placementId,
                fragmentId: scenePlacement.address.fragmentId,
                flowId: scenePlacement.address.flowId,
              }),
              order: scenePlacement.order * 100_000 + atomOrder++,
            }),
          );
        }
      });
    }
  }
  return Object.freeze(views);
}

/** Build once for an accepted scene; no renderer or DOM state enters it. */
export function createCanvasDomOverlaySpatialIndex(
  scene: CanvasSceneModel,
  zoom: number,
): CanvasDomOverlaySpatialIndex {
  const views = deriveCanvasDomOverlayViews(scene, zoom);
  const index = Object.freeze({
    views,
    rendererIds: Object.freeze([
      ...new Set(views.map((view) => view.descriptor.rendererId)),
    ]),
  });
  spatialRootByIndex.set(
    index,
    createCanvasRectSpatialIndex(
      views,
      (view) => view.geometry.visibleDocumentRect,
    ),
  );
  return index;
}

/** Query only viewport/overscan candidates from an accepted spatial index. */
export function queryCanvasDomOverlaySpatialIndex(
  index: CanvasDomOverlaySpatialIndex,
  viewportRect: LayoutRect,
): CanvasDomOverlaySpatialQuery {
  const root = spatialRootByIndex.get(index);
  if (root === undefined) {
    throw new TypeError(
      "Canvas DOM overlay spatial index is not Surface-owned",
    );
  }
  const virtualizationRect = expandByViewport(viewportRect);
  // The index includes edge-touching candidates; keep strict overlap here.
  const candidates = root.itemsIntersecting(virtualizationRect);
  const visibleViews = candidates
    .filter(
      (view) =>
        intersectPresentationRects(
          view.geometry.visibleDocumentRect,
          virtualizationRect,
        ) !== null,
    )
    .sort((left, right) => left.order - right.order);
  return Object.freeze({
    views: Object.freeze(visibleViews),
    inspectedViewCount: candidates.length,
  });
}

/** Own mounted renderer handles and their viewport-backed DOM containers. */
export function createCanvasDomOverlay(options: {
  readonly overlayRoot: HTMLElement;
  readonly registry: CanvasSurfaceRegistry;
  readonly isAuthorityCurrent: (authority: object) => boolean;
  readonly gestureArbiter: CanvasSurfaceGestureArbiter;
  readonly onIsolatedFocus: () => void;
  readonly onIsolatedPointerDown: () => void;
}): {
  render(
    view: Readonly<{
      readonly authority: object;
      readonly index: CanvasDomOverlaySpatialIndex;
      readonly viewportRect: LayoutRect;
    }> | null,
  ): boolean;
  dispose(): void;
} {
  const ownerDocument = options.overlayRoot.ownerDocument;
  const mounted = new Map<string, MountedCanvasDomOverlay>();
  let rendererIndex: CanvasDomOverlaySpatialIndex | null = null;
  let rendererById = new Map<string, AnyCanvasDomOverlayRenderer>();
  let disposed = false;

  const resolveRenderers = (
    index: CanvasDomOverlaySpatialIndex,
  ): ReadonlyMap<string, AnyCanvasDomOverlayRenderer> => {
    if (rendererIndex === index) {
      return rendererById;
    }
    const next = new Map<string, AnyCanvasDomOverlayRenderer>();
    for (const rendererId of index.rendererIds) {
      const renderer = options.registry.getDomOverlayRenderer(rendererId);
      if (renderer === undefined) {
        const sourceKey = index.views.find(
          (view) => view.descriptor.rendererId === rendererId,
        )?.sourceKey;
        throw new Error(
          `Canvas DOM overlay renderer ${rendererId} is not registered${sourceKey === undefined ? "" : ` for source ${sourceKey}`}`,
        );
      }
      next.set(rendererId, renderer);
    }
    rendererIndex = index;
    rendererById = next;
    return rendererById;
  };

  const unmount = (instanceId: string): void => {
    const instance = mounted.get(instanceId);
    if (instance === undefined) {
      return;
    }
    mounted.delete(instanceId);
    const errors: unknown[] = [];
    try {
      instance.eventIsolation.dispose();
    } catch (error) {
      errors.push(error);
    }
    try {
      instance.handle.dispose();
    } catch (error) {
      errors.push(error);
    } finally {
      instance.clip.remove();
    }
    if (errors.length > 0) {
      throw new AggregateError(
        errors,
        `Canvas DOM overlay ${instance.renderer.id} could not be fully disposed`,
      );
    }
  };

  const clear = (): void => {
    const errors: unknown[] = [];
    for (const instanceId of [...mounted.keys()]) {
      try {
        unmount(instanceId);
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) {
      throw new AggregateError(
        errors,
        "Canvas DOM overlay resources could not be fully disposed",
      );
    }
  };

  const mount = (
    renderer: AnyCanvasDomOverlayRenderer,
    view: CanvasDomOverlayView,
  ): MountedCanvasDomOverlay => {
    const clip = ownerDocument.createElement("div");
    clip.dataset.soeditorCanvasDomOverlay = "";
    clip.dataset.soeditorCanvasDomOverlayRenderer = renderer.id;
    clip.dataset.soeditorCanvasDomOverlaySource = view.sourceKey;
    clip.style.cssText =
      "position:absolute;box-sizing:border-box;overflow:hidden;margin:0;padding:0;border:0;";

    const container = ownerDocument.createElement("div");
    container.dataset.soeditorCanvasDomOverlayContent = "";
    container.style.cssText =
      "position:absolute;box-sizing:border-box;margin:0;padding:0;border:0;overflow:visible;";
    clip.append(container);
    options.overlayRoot.append(clip);

    const snapshot = snapshotForView(view);
    let handle: CanvasDomOverlayHandle<unknown> | undefined;
    let eventIsolation: CanvasDomOverlayEventIsolation | undefined;
    const instance = {
      renderer,
      clip,
      container,
      get handle(): CanvasDomOverlayHandle<unknown> {
        if (handle === undefined) {
          throw new Error(
            `Canvas DOM overlay renderer ${renderer.id} read its handle before mount completed`,
          );
        }
        return handle;
      },
      get eventIsolation(): CanvasDomOverlayEventIsolation {
        if (eventIsolation === undefined) {
          throw new Error(
            `Canvas DOM overlay renderer ${renderer.id} read event isolation before mount completed`,
          );
        }
        return eventIsolation;
      },
      eventMode: view.descriptor.eventMode ?? "isolated",
    } as MountedCanvasDomOverlay;
    eventIsolation = installEventIsolation(
      clip,
      () => instance.eventMode,
      options,
    );
    try {
      handle = renderer.mount({ ownerDocument, container, snapshot });
      assertRendererHandle(handle, renderer.id);
      assertRendererOwnership(instance);
      applyGeometry(instance, view);
      return instance;
    } catch (error) {
      const rollbackErrors: unknown[] = [];
      try {
        eventIsolation.dispose();
      } catch (disposeError) {
        rollbackErrors.push(disposeError);
      }
      try {
        handle?.dispose();
      } catch (disposeError) {
        rollbackErrors.push(disposeError);
      } finally {
        clip.remove();
      }
      if (rollbackErrors.length > 0) {
        throw new AggregateError(
          [error, ...rollbackErrors],
          `Canvas DOM overlay renderer ${renderer.id} mount and rollback both failed`,
        );
      }
      throw error;
    }
  };

  return {
    render(view): boolean {
      if (disposed) {
        return false;
      }
      if (view === null || !options.isAuthorityCurrent(view.authority)) {
        clear();
        return false;
      }
      const renderers = resolveRenderers(view.index);
      const visibleViews = queryCanvasDomOverlaySpatialIndex(
        view.index,
        view.viewportRect,
      ).views;
      const visibleIds = new Set(
        visibleViews.map((overlay) => overlay.instanceId),
      );
      for (const instanceId of [...mounted.keys()]) {
        if (!visibleIds.has(instanceId)) {
          unmount(instanceId);
        }
      }

      for (const overlay of visibleViews) {
        if (!options.isAuthorityCurrent(view.authority)) {
          clear();
          return false;
        }
        const renderer = renderers.get(overlay.descriptor.rendererId)!;
        let instance = mounted.get(overlay.instanceId);
        if (instance !== undefined && instance.renderer !== renderer) {
          unmount(overlay.instanceId);
          instance = undefined;
        }
        if (instance === undefined) {
          instance = mount(renderer, overlay);
          mounted.set(overlay.instanceId, instance);
        } else {
          const nextEventMode = overlay.descriptor.eventMode ?? "isolated";
          if (
            instance.eventMode === "isolated" &&
            nextEventMode !== "isolated"
          ) {
            instance.eventIsolation.cancel("authority-invalidated");
          }
          instance.eventMode = nextEventMode;
          applyGeometry(instance, overlay);
          instance.handle.update(snapshotForView(overlay));
          assertRendererOwnership(instance);
        }
      }
      if (!options.isAuthorityCurrent(view.authority)) {
        clear();
        return false;
      }
      return true;
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      clear();
      rendererIndex = null;
      rendererById = new Map();
    },
  };
}

function snapshotForView(
  view: CanvasDomOverlayView,
): CanvasDomOverlaySnapshot<unknown> {
  return Object.freeze({
    instanceId: view.instanceId,
    sourceKey: view.sourceKey,
    state: view.descriptor.state,
    geometry: view.geometry,
  });
}

function applyGeometry(
  instance: MountedCanvasDomOverlay,
  view: CanvasDomOverlayView,
): void {
  const { documentRect, visibleDocumentRect, zoom } = view.geometry;
  const { clip, container } = instance;
  clip.style.left = `${visibleDocumentRect.x * zoom}px`;
  clip.style.top = `${visibleDocumentRect.y * zoom}px`;
  clip.style.width = `${visibleDocumentRect.width * zoom}px`;
  clip.style.height = `${visibleDocumentRect.height * zoom}px`;
  clip.style.zIndex = String(view.order + 1);
  const passThrough = view.descriptor.eventMode === "pass-through";
  clip.style.pointerEvents = passThrough ? "none" : "auto";
  clip.toggleAttribute("inert", passThrough);
  container.style.left = `${(documentRect.x - visibleDocumentRect.x) * zoom}px`;
  container.style.top = `${(documentRect.y - visibleDocumentRect.y) * zoom}px`;
  container.style.width = `${documentRect.width * zoom}px`;
  container.style.height = `${documentRect.height * zoom}px`;
  if (view.foreground === undefined) {
    instance.foreground?.remove();
    delete instance.foreground;
  } else {
    const layer =
      instance.foreground ?? clip.ownerDocument.createElement("div");
    layer.style.cssText =
      "position:absolute;inset:0;pointer-events:none;overflow:hidden;";
    layer.setAttribute("aria-hidden", "true");
    layer.replaceChildren(
      ...view.foreground.map((item) => {
        const span = clip.ownerDocument.createElement("span");
        span.style.cssText = `position:absolute;left:${item.rect.x * zoom}px;top:${item.rect.y * zoom}px;width:${item.rect.width * zoom}px;height:${item.rect.height * zoom}px;`;
        span.style.backgroundColor = item.color;
        span.style.opacity = String(item.opacity ?? 1);
        return span;
      }),
    );
    if (instance.foreground === undefined) {
      clip.append(layer);
      instance.foreground = layer;
    }
  }
}

function installEventIsolation(
  element: HTMLElement,
  eventMode: () => CanvasDomOverlayDescriptor["eventMode"],
  options: {
    readonly gestureArbiter: CanvasSurfaceGestureArbiter;
    readonly onIsolatedFocus: () => void;
    readonly onIsolatedPointerDown: () => void;
  },
): CanvasDomOverlayEventIsolation {
  const ownerDocument = element.ownerDocument;
  let receipt: CanvasSurfaceGestureReceipt | null = null;
  let gestureTarget: EventTarget | null = null;
  let removeTerminalListeners = () => {};

  const resetGesture = (): void => {
    receipt = null;
    gestureTarget = null;
    removeTerminalListeners();
    removeTerminalListeners = () => {};
  };

  const completeGesture = (): void => {
    const current = receipt;
    resetGesture();
    current?.complete();
  };

  const dispatchSyntheticCancel = (
    target: EventTarget,
    pointerId: number,
  ): void => {
    const PointerEventConstructor =
      ownerDocument.defaultView?.PointerEvent ?? PointerEvent;
    target.dispatchEvent(
      new PointerEventConstructor("pointercancel", {
        bubbles: true,
        cancelable: false,
        pointerId,
      }),
    );
  };

  const cancelGesture = (reason: CanvasSurfaceGestureCancelReason): void => {
    const current = receipt;
    if (current?.isCurrent() === true) {
      current.cancel(reason);
      return;
    }
    resetGesture();
  };

  const stop = (event: Event): void => {
    if (eventMode() === "isolated") {
      event.stopPropagation();
    }
  };
  for (const type of [
    "pointermove",
    "pointerup",
    "pointercancel",
    "click",
    "dblclick",
    "contextmenu",
    "wheel",
    "keydown",
    "keyup",
    "beforeinput",
    "input",
    "compositionstart",
    "compositionupdate",
    "compositionend",
    "dragstart",
    "dragover",
    "drop",
  ]) {
    element.addEventListener(type, stop);
  }
  const onPointerDownCapture = (event: PointerEvent): void => {
    if (eventMode() !== "isolated" || event.button !== 0) {
      return;
    }
    if (receipt !== null) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    const target = event.target ?? element;
    const nextReceipt = options.gestureArbiter.tryBegin({
      kind: "isolated-dom-overlay",
      pointerId: event.pointerId,
      onCancel(reason) {
        const cancelledTarget = gestureTarget;
        const pointerId = event.pointerId;
        resetGesture();
        if (
          cancelledTarget !== null &&
          reason !== "pointer-cancel" &&
          reason !== "lost-pointer-capture"
        ) {
          dispatchSyntheticCancel(cancelledTarget, pointerId);
        }
      },
    });
    if (nextReceipt === null) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    receipt = nextReceipt;
    gestureTarget = target;
    const onPointerUp = (terminalEvent: PointerEvent): void => {
      if (terminalEvent.pointerId === nextReceipt.pointerId) {
        completeGesture();
      }
    };
    const onPointerCancel = (terminalEvent: PointerEvent): void => {
      if (terminalEvent.pointerId === nextReceipt.pointerId) {
        cancelGesture("pointer-cancel");
      }
    };
    const onLostPointerCapture = (terminalEvent: PointerEvent): void => {
      if (terminalEvent.pointerId === nextReceipt.pointerId) {
        cancelGesture("lost-pointer-capture");
      }
    };
    ownerDocument.addEventListener("pointerup", onPointerUp, true);
    ownerDocument.addEventListener("pointercancel", onPointerCancel, true);
    ownerDocument.addEventListener(
      "lostpointercapture",
      onLostPointerCapture,
      true,
    );
    removeTerminalListeners = () => {
      ownerDocument.removeEventListener("pointerup", onPointerUp, true);
      ownerDocument.removeEventListener("pointercancel", onPointerCancel, true);
      ownerDocument.removeEventListener(
        "lostpointercapture",
        onLostPointerCapture,
        true,
      );
    };
    options.onIsolatedPointerDown();
  };
  const onPointerDown = (event: PointerEvent): void => {
    if (eventMode() !== "isolated") {
      return;
    }
    event.stopPropagation();
  };
  const onFocusIn = (event: FocusEvent): void => {
    if (eventMode() !== "isolated") {
      return;
    }
    options.onIsolatedFocus();
    event.stopPropagation();
  };
  const onActivationCapture = (event: Event): void => {
    if (
      eventMode() === "isolated" &&
      receipt?.isCurrent() !== true &&
      options.gestureArbiter.hasActiveGesture()
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  element.addEventListener("pointerdown", onPointerDownCapture, true);
  element.addEventListener("pointerdown", onPointerDown);
  element.addEventListener("focusin", onFocusIn);
  element.addEventListener("focusout", stop);
  for (const type of ["click", "dblclick", "contextmenu"]) {
    element.addEventListener(type, onActivationCapture, true);
  }

  let disposed = false;
  return Object.freeze({
    cancel: cancelGesture,
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      cancelGesture("authority-invalidated");
      for (const type of [
        "pointermove",
        "pointerup",
        "pointercancel",
        "click",
        "dblclick",
        "contextmenu",
        "wheel",
        "keydown",
        "keyup",
        "beforeinput",
        "input",
        "compositionstart",
        "compositionupdate",
        "compositionend",
        "dragstart",
        "dragover",
        "drop",
      ]) {
        element.removeEventListener(type, stop);
      }
      element.removeEventListener("pointerdown", onPointerDownCapture, true);
      element.removeEventListener("pointerdown", onPointerDown);
      element.removeEventListener("focusin", onFocusIn);
      element.removeEventListener("focusout", stop);
      for (const type of ["click", "dblclick", "contextmenu"]) {
        element.removeEventListener(type, onActivationCapture, true);
      }
    },
  });
}

function assertRendererHandle(
  handle: CanvasDomOverlayHandle<unknown>,
  rendererId: string,
): void {
  if (
    typeof handle !== "object" ||
    handle === null ||
    typeof handle.update !== "function" ||
    typeof handle.dispose !== "function"
  ) {
    throw new TypeError(
      `Canvas DOM overlay renderer ${rendererId} must return update() and dispose()`,
    );
  }
}

function assertRendererOwnership(instance: MountedCanvasDomOverlay): void {
  if (
    instance.container.parentNode !== instance.clip ||
    instance.clip.parentNode === null
  ) {
    throw new Error(
      `Canvas DOM overlay renderer ${instance.renderer.id} removed its Surface-owned container`,
    );
  }
}

function visitLayoutBlocks(
  blocks: readonly BlockLayout[],
  visit: (block: BlockLayout) => void,
): void {
  const visitNested = (block: BlockLayout): void => {
    visit(block);
    for (const cell of block.grid?.cells ?? []) {
      cell.blocks.forEach(visitNested);
    }
  };
  blocks.forEach(visitNested);
}

function translateRect(rect: LayoutRect, dx: number, dy: number): LayoutRect {
  return Object.freeze({
    x: rect.x + dx,
    y: rect.y + dy,
    width: rect.width,
    height: rect.height,
  });
}

function expandByViewport(viewport: LayoutRect): LayoutRect {
  return Object.freeze({
    x: viewport.x - viewport.width,
    y: viewport.y - viewport.height,
    width: viewport.width * 3,
    height: viewport.height * 3,
  });
}
