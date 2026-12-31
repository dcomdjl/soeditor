import type {
  LayoutRect,
  CanvasPlacementPlan,
  CanvasVisualTarget,
  CanvasBoxShadow,
} from "@soeditor/render-kernel";
import type { CanvasHostElements } from "../host.js";
import { createCanvasTargetLabels } from "./target-labels.js";
import {
  CANVAS_TARGET_MAX_BACKING_PIXELS,
  scratchRasterBytes,
  estimateCanvasRasterBytes,
  normalizeCanvasActiveRasterBudget,
  type CanvasRasterPlan,
  type CanvasRasterTile,
} from "./raster-plan.js";
import {
  createCanvasRectSpatialIndex,
  createCanvasTargetSpatialIndex,
} from "./target-spatial-index.js";

export interface MountedCanvasRaster {
  readonly target: CanvasVisualTarget;
  readonly tile: CanvasRasterTile;
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
}

interface CanvasRasterPlacement {
  readonly target: CanvasVisualTarget;
  readonly tile: CanvasRasterTile;
  readonly documentRect: LayoutRect;
}

export interface CanvasTargetPointerPoint {
  readonly target: CanvasVisualTarget;
  readonly x: number;
  readonly y: number;
  /** Target-local logical units represented by one client CSS pixel. */
  readonly targetUnitsPerClientX: number;
  /** Target-local logical units represented by one client CSS pixel. */
  readonly targetUnitsPerClientY: number;
}

/**
 * Owns viewport-backed Canvas materialization for a semantic target plan and
 * its private raster plan. Logical target identity remains stable even when a
 * continuous target is carried by multiple lazily mounted Canvas elements.
 */
export function createCanvasVisualTargetHost(options: {
  readonly shell: CanvasHostElements;
  readonly fallbackViewportWidth: () => number;
  readonly fallbackViewportHeight: () => number;
  readonly maxActiveEstimatedBytes?: number;
  readonly onRasterBatch?: (
    width: number,
    height: number,
    maxPixels: number,
  ) => void;
  readonly onTargetsMounted: (
    targets: readonly MountedCanvasRaster[],
    fullPaintRasterIds: ReadonlySet<string>,
  ) => void;
  /** Called before a visible raster Canvas enters the reusable DOM pool. */
  readonly onRasterReleased?: (canvas: HTMLCanvasElement) => void;
  /** Verify the mounted resources before a scroll changes the active set. */
  readonly retainOwnership?: () => boolean;
  /** Viewport movement changes viewport-sticky paint/hit chrome only. */
  readonly onViewportChange?: () => void;
  readonly onError: (error: unknown) => void;
}): {
  setPlan(
    plan: CanvasPlacementPlan,
    rasterPlan: CanvasRasterPlan,
    zoom: number,
    repaintTargetIds?: ReadonlySet<string>,
  ): void;
  /** Repaint matching visible rasters without recomputing layout/targets. */
  repaint(repaintTargetIds?: ReadonlySet<string>): void;
  /** Current host viewport in unzoomed scene/document coordinates. */
  getViewportRect(): LayoutRect;
  getMountedRasters(): readonly MountedCanvasRaster[];
  setCursor(
    cursor:
      | "default"
      | "text"
      | "pointer"
      | "grab"
      | "grabbing"
      | "col-resize"
      | "row-resize"
      | "nwse-resize"
      | "nesw-resize"
      | "ew-resize"
      | "ns-resize",
  ): void;
  pointerPoint(
    event: PointerEvent | MouseEvent,
    capturedContinuation?: boolean,
  ): CanvasTargetPointerPoint | null;
  hasOwnership(): boolean;
  ownsNode(node: EventTarget | null): boolean;
  dispose(): void;
} {
  const { shell } = options;
  const maxActiveEstimatedBytes = normalizeCanvasActiveRasterBudget(
    options.maxActiveEstimatedBytes,
  );
  const {
    host,
    canvas: seedCanvas,
    surfaceOverlay,
    caretOverlay,
    textInput,
  } = shell;
  const textInputNodes = textInput.ownedNodes;
  const doc = host.ownerDocument;
  const targetLabels = createCanvasTargetLabels(surfaceOverlay);
  const shadows = new Map<string, HTMLDivElement>();
  let visibleTargets = new Set<string>();
  let paintOrder: HTMLElement[] = [];
  const extent = doc.createElement("div");
  extent.setAttribute("aria-hidden", "true");
  extent.dataset.soeditorCanvasExtent = "";
  extent.style.cssText =
    "position:absolute;left:0;top:0;width:1px;height:1px;pointer-events:none;visibility:hidden;";
  seedCanvas.remove();
  host.insertBefore(extent, surfaceOverlay);

  const pool: HTMLCanvasElement[] = [seedCanvas];
  const mounted = new Map<string, MountedCanvasRaster>();
  const mountedByCanvas = new WeakMap<HTMLCanvasElement, MountedCanvasRaster>();
  let plan: CanvasPlacementPlan = Object.freeze({
    width: 1,
    height: 1,
    targets: Object.freeze([]),
  });
  let targetSpatialIndex = createCanvasTargetSpatialIndex(plan.targets);
  let rasterPlacements: readonly CanvasRasterPlacement[] = Object.freeze([]);
  let rasterSpatialIndex = createCanvasRectSpatialIndex(
    rasterPlacements,
    (placement) => placement.documentRect,
  );
  let rasterPlacementsByTargetId = new Map<
    string,
    readonly CanvasRasterPlacement[]
  >();
  let zoom = 1;
  let dpr = 1;
  let cursor:
    | "default"
    | "text"
    | "pointer"
    | "grab"
    | "grabbing"
    | "col-resize"
    | "row-resize"
    | "nwse-resize"
    | "nesw-resize"
    | "ew-resize"
    | "ns-resize" = "text";
  let disposed = false;

  const ownedTail = [extent, surfaceOverlay, caretOverlay, ...textInputNodes];
  // Compare identities and relative order, never adopt foreign siblings.
  const inOwnedOrder = (): boolean => {
    let node: ChildNode | null = host.firstChild;
    for (const expected of [...paintOrder, ...ownedTail]) {
      while (node !== null && node !== expected) node = node.nextSibling;
      if (node === null) return false;
      node = node.nextSibling;
    }
    return true;
  };
  const ownsNode = (node: EventTarget | null): boolean => {
    if (!(node instanceof doc.defaultView!.Node)) return false;
    if (node === host) return true;
    if (
      node instanceof doc.defaultView!.HTMLCanvasElement &&
      mountedByCanvas.has(node)
    )
      return node.parentNode === host;
    return ownedTail.some((root) => root.contains(node));
  };

  const configureCanvas = (
    canvas: HTMLCanvasElement,
    placement: CanvasRasterPlacement,
  ): void => {
    const { target, tile } = placement;
    const carriesTargetChrome = isIdentityRaster(target, tile);
    canvas.dataset.soeditorCanvasTarget = target.id;
    canvas.dataset.soeditorCanvasRaster = tile.id;
    if (target.kind === undefined) {
      delete canvas.dataset.soeditorCanvasTargetKind;
    } else {
      canvas.dataset.soeditorCanvasTargetKind = target.kind;
    }
    if (target.ariaLabel === undefined) {
      delete canvas.dataset.soeditorCanvasTargetLabel;
    } else {
      canvas.dataset.soeditorCanvasTargetLabel = target.ariaLabel;
    }
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.position = "absolute";
    canvas.style.display = "block";
    // Target geometry describes the raster content box. Keep host/global CSS
    // resets from shrinking it; typed outer shadows never change this box.
    canvas.style.boxSizing = "content-box";
    canvas.style.padding = "0";
    canvas.style.cursor = cursor;
    // The backing is a whole number of device pixels painted at exactly
    // zoom × DPR. Give the element that same device-pixel box and a
    // device-pixel origin; a fractional CSS box would make the compositor
    // resample every pixel row/column and blur hairlines and glyphs.
    const box = deviceAlignedRasterBox(placement, zoom, dpr);
    canvas.style.left = `${box.left}px`;
    canvas.style.top = `${box.top}px`;
    canvas.style.width = `${box.width}px`;
    canvas.style.height = `${box.height}px`;
    canvas.style.minHeight = "0";
    // Target background is painted exactly once by the authoritative display
    // list. The DOM canvas only materializes typed outer shell shadows that
    // intentionally live beyond the raster/content bounds.
    canvas.style.background = "transparent";
    canvas.style.boxShadow = carriesTargetChrome
      ? targetBoxShadowsToCss(target.appearance?.boxShadows)
      : "none";
    canvas.style.border = "0";
  };

  const release = (id: string): void => {
    const record = mounted.get(id);
    if (record === undefined) {
      return;
    }
    mounted.delete(id);
    mountedByCanvas.delete(record.canvas);
    record.canvas.remove();
    options.onRasterReleased?.(record.canvas);
    record.canvas.width = 1;
    record.canvas.height = 1;
    record.canvas.removeAttribute("data-soeditor-canvas-target");
    record.canvas.removeAttribute("data-soeditor-canvas-target-kind");
    record.canvas.removeAttribute("data-soeditor-canvas-target-label");
    pool.push(record.canvas);
  };

  const mount = (placement: CanvasRasterPlacement): MountedCanvasRaster => {
    const { target, tile } = placement;
    const existing = mounted.get(tile.id);
    if (existing !== undefined) {
      configureCanvas(existing.canvas, placement);
      const updated = Object.freeze({ ...existing, target, tile });
      mounted.set(tile.id, updated);
      mountedByCanvas.set(updated.canvas, updated);
      return updated;
    }
    const canvas = pool.pop() ?? doc.createElement("canvas");
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("Canvas2D is not available for a paint target");
    }
    configureCanvas(canvas, placement);
    host.insertBefore(canvas, extent);
    const record = Object.freeze({ target, tile, canvas, context });
    mounted.set(tile.id, record);
    mountedByCanvas.set(canvas, record);
    return record;
  };

  const visibleRasters = (): readonly CanvasRasterPlacement[] => {
    if (rasterPlacements.length === 0) {
      return Object.freeze([]);
    }
    const viewportWidth =
      host.clientWidth || options.fallbackViewportWidth() || 1;
    const viewportHeight =
      host.clientHeight || options.fallbackViewportHeight() || 1;
    const viewportRect = Object.freeze({
      x: host.scrollLeft / zoom,
      y: host.scrollTop / zoom,
      width: viewportWidth / zoom,
      height: viewportHeight / zoom,
    });
    const left = Math.max(0, host.scrollLeft - viewportWidth) / zoom;
    const top = Math.max(0, host.scrollTop - viewportHeight) / zoom;
    const right = (host.scrollLeft + viewportWidth * 2) / zoom;
    const bottom = (host.scrollTop + viewportHeight * 2) / zoom;
    const visible = rasterSpatialIndex.itemsIntersecting({
      x: left,
      y: top,
      width: Math.max(0, right - left),
      height: Math.max(0, bottom - top),
    });
    if (visible.length > 0) {
      return selectRastersWithinActiveBudget(
        visible,
        viewportRect,
        maxActiveEstimatedBytes,
      );
    }
    const nearestTarget = targetSpatialIndex.nearestTargetToVerticalCenter(
      (host.scrollTop + viewportHeight / 2) / zoom,
    );
    if (nearestTarget === null) {
      return Object.freeze([]);
    }
    const candidates =
      rasterPlacementsByTargetId.get(nearestTarget.id) ?? Object.freeze([]);
    const nearest = nearestPlacement(
      candidates,
      viewportRect.x + viewportRect.width / 2,
      viewportRect.y + viewportRect.height / 2,
    );
    return nearest === null
      ? Object.freeze([])
      : selectRastersWithinActiveBudget(
          Object.freeze([nearest]),
          viewportRect,
          maxActiveEstimatedBytes,
        );
  };

  const syncVisibility = (
    notify: boolean,
  ): {
    readonly records: readonly MountedCanvasRaster[];
    readonly newlyMounted: readonly MountedCanvasRaster[];
  } => {
    if (disposed) {
      return Object.freeze({
        records: Object.freeze([]),
        newlyMounted: Object.freeze([]),
      });
    }
    const visible = visibleRasters();
    const visibleIds = new Set(visible.map((placement) => placement.tile.id));
    for (const id of [...mounted.keys()]) {
      if (!visibleIds.has(id)) {
        release(id);
      }
    }
    let width = 0;
    let height = 0;
    let remaining = maxActiveEstimatedBytes;
    for (const { tile } of visible) {
      remaining -= estimateCanvasRasterBytes(
        tile.backingWidth,
        tile.backingHeight,
      );
      width = Math.max(width, tile.backingWidth);
      height = Math.max(height, tile.backingHeight);
    }
    options.onRasterBatch?.(
      width,
      height,
      Math.min(
        CANVAS_TARGET_MAX_BACKING_PIXELS,
        Math.floor(remaining / scratchRasterBytes(1, 1)),
      ),
    );
    const newlyMounted: MountedCanvasRaster[] = [];
    const records: MountedCanvasRaster[] = [];
    for (const placement of visible) {
      const stale = mounted.get(placement.tile.id);
      if (
        stale !== undefined &&
        (!sameRect(
          stale.tile.targetLocalRect,
          placement.tile.targetLocalRect,
        ) ||
          stale.tile.backingWidth !== placement.tile.backingWidth ||
          stale.tile.backingHeight !== placement.tile.backingHeight)
      ) {
        // A changed DPR/zoom may retain the row/column tile id while changing
        // its logical bounds. Recreate the backing so it receives a full
        // candidate-scoped paint instead of stale partial damage.
        release(placement.tile.id);
      }
      const wasMounted = mounted.has(placement.tile.id);
      const record = mount(placement);
      records.push(record);
      if (!wasMounted) {
        newlyMounted.push(record);
      }
    }
    // Target chrome is independent of which tiles currently cover the view.
    // Keep a split target's one shadow immediately below its raster group.
    const nextTargets = new Set<string>();
    paintOrder = [];
    for (const { target, tile, canvas } of records) {
      if (!nextTargets.has(target.id)) {
        nextTargets.add(target.id);
        targetLabels.update(target, zoom);
        if (
          !isIdentityRaster(target, tile) &&
          target.appearance?.boxShadows?.length
        ) {
          const shadow = shadows.get(target.id) ?? doc.createElement("div");
          shadows.set(target.id, shadow);
          shadow.dataset.soeditorCanvasTargetShadow = target.id;
          shadow.setAttribute("aria-hidden", "true");
          const rect = target.rect;
          shadow.style.cssText = `position:absolute;pointer-events:none;left:${Math.round(rect.x * zoom * dpr) / dpr}px;top:${Math.round(rect.y * zoom * dpr) / dpr}px;width:${Math.ceil(rect.width * zoom * dpr) / dpr}px;height:${Math.ceil(rect.height * zoom * dpr) / dpr}px;`;
          shadow.style.boxShadow = targetBoxShadowsToCss(
            target.appearance.boxShadows,
          );
          paintOrder.push(shadow);
        } else {
          shadows.get(target.id)?.remove();
          shadows.delete(target.id);
        }
      }
      paintOrder.push(canvas);
    }
    for (const id of visibleTargets) {
      if (nextTargets.has(id)) continue;
      targetLabels.remove(id);
      shadows.get(id)?.remove();
      shadows.delete(id);
    }
    visibleTargets = nextTargets;
    if (!inOwnedOrder()) {
      for (const node of paintOrder) host.insertBefore(node, extent);
    }
    if (notify && newlyMounted.length > 0) {
      options.onTargetsMounted(
        Object.freeze(newlyMounted),
        new Set(newlyMounted.map((record) => record.tile.id)),
      );
    }
    return Object.freeze({
      records: Object.freeze(records),
      newlyMounted: Object.freeze(newlyMounted),
    });
  };

  const refreshVisibility = (): void => {
    syncVisibility(true);
  };

  const onScroll = (): void => {
    try {
      // Do not let a visibility update repair or recycle tampered nodes
      // before the ownership observer receives its mutation records.
      if (options.retainOwnership?.() === false) return;
      refreshVisibility();
      options.onViewportChange?.();
    } catch (error) {
      options.onError(error);
    }
  };
  host.addEventListener("scroll", onScroll, { passive: true });

  return {
    setPlan(nextPlan, nextRasterPlan, nextZoom, repaintTargetIds): void {
      if (disposed) {
        return;
      }
      plan = nextPlan;
      targetSpatialIndex = createCanvasTargetSpatialIndex(plan.targets);
      rasterPlacements = createRasterPlacements(plan, nextRasterPlan);
      rasterSpatialIndex = createCanvasRectSpatialIndex(
        rasterPlacements,
        (placement) => placement.documentRect,
      );
      rasterPlacementsByTargetId =
        groupRasterPlacementsByTargetId(rasterPlacements);
      zoom = nextZoom;
      dpr = nextRasterPlan.dpr;
      const contentWidth = Math.max(1, plan.width * zoom);
      const contentHeight = Math.max(1, plan.height * zoom);
      // Scrollbar policy must compare accepted content against the same stable
      // viewport box that authorized layout. The live client box is only the
      // scrollport used by visibility and input; it can already be smaller
      // because scrollbar-gutter or the opposite-axis scrollbar reserved
      // space. Feeding that plan-controlled size back here turns an exact-fit
      // plan into synthetic cross-axis overflow.
      shell.setScrollableExtent(
        contentWidth,
        contentHeight,
        options.fallbackViewportWidth() || host.offsetWidth || 1,
        options.fallbackViewportHeight() || host.offsetHeight || 1,
      );
      extent.style.width = `${contentWidth}px`;
      extent.style.height = `${contentHeight}px`;
      for (const id of [...mounted.keys()]) {
        if (!rasterPlacements.some((placement) => placement.tile.id === id)) {
          release(id);
        }
      }
      const visibility = syncVisibility(false);
      const newlyMountedRasterIds = new Set(
        visibility.newlyMounted.map((record) => record.tile.id),
      );
      const records = visibility.records.filter(
        (record) =>
          repaintTargetIds === undefined ||
          repaintTargetIds.has(record.target.id) ||
          newlyMountedRasterIds.has(record.tile.id),
      );
      options.onTargetsMounted(Object.freeze(records), newlyMountedRasterIds);
    },

    repaint(repaintTargetIds): void {
      if (disposed) {
        return;
      }
      const visibility = syncVisibility(false);
      const newlyMountedRasterIds = new Set(
        visibility.newlyMounted.map((record) => record.tile.id),
      );
      const records = visibility.records.filter(
        (record) =>
          repaintTargetIds === undefined ||
          repaintTargetIds.has(record.target.id) ||
          newlyMountedRasterIds.has(record.tile.id),
      );
      options.onTargetsMounted(Object.freeze(records), newlyMountedRasterIds);
    },

    getMountedRasters() {
      return Object.freeze(
        rasterPlacements.flatMap((placement) => {
          const raster = mounted.get(placement.tile.id);
          return raster === undefined ? [] : [raster];
        }),
      );
    },
    getViewportRect(): LayoutRect {
      const width = host.clientWidth || options.fallbackViewportWidth() || 1;
      const height = host.clientHeight || options.fallbackViewportHeight() || 1;
      return Object.freeze({
        x: host.scrollLeft / zoom,
        y: host.scrollTop / zoom,
        width: width / zoom,
        height: height / zoom,
      });
    },

    setCursor(nextCursor): void {
      if (disposed || cursor === nextCursor) {
        return;
      }
      cursor = nextCursor;
      seedCanvas.style.cursor = cursor;
      for (const record of mounted.values()) {
        record.canvas.style.cursor = cursor;
      }
      for (const canvas of pool) {
        canvas.style.cursor = cursor;
      }
    },

    // Gesture ownership comes from interaction's current phase. A rejected
    // pointerdown must not leave later hover coordinates clamped to a target.
    pointerPoint(
      event,
      capturedContinuation = false,
    ): CanvasTargetPointerPoint | null {
      const eventTarget = event.target;
      if (eventTarget instanceof doc.defaultView!.HTMLCanvasElement) {
        const record = mountedByCanvas.get(eventTarget);
        if (record !== undefined && record.canvas === eventTarget) {
          const rect = eventTarget.getBoundingClientRect();
          const contentRect = canvasContentClientRect(
            rect,
            record.tile,
            zoom,
            dpr,
          );
          if (
            event.clientX < contentRect.left ||
            event.clientX > contentRect.right ||
            event.clientY < contentRect.top ||
            event.clientY > contentRect.bottom
          ) {
            if (!capturedContinuation) {
              return null;
            }
          }
          const clientX = capturedContinuation
            ? clamp(event.clientX, contentRect.left, contentRect.right)
            : event.clientX;
          const clientY = capturedContinuation
            ? clamp(event.clientY, contentRect.top, contentRect.bottom)
            : event.clientY;
          return Object.freeze({
            target: record.target,
            x:
              record.tile.targetLocalRect.x +
              (clientX - contentRect.left) * contentRect.unitsPerClientX,
            y:
              record.tile.targetLocalRect.y +
              (clientY - contentRect.top) * contentRect.unitsPerClientY,
            targetUnitsPerClientX: contentRect.unitsPerClientX,
            targetUnitsPerClientY: contentRect.unitsPerClientY,
          });
        }
      }

      // Pointer capture retargets drag events to the host. Recover a target
      // from scroll-document coordinates so cross-page selection keeps using
      // the same accepted plan through page gaps and Canvas boundaries.
      const hostRect = host.getBoundingClientRect();
      const documentX =
        (event.clientX - hostRect.left + host.scrollLeft) / zoom;
      const documentY = (event.clientY - hostRect.top + host.scrollTop) / zoom;
      const intersecting = targetSpatialIndex.targetsIntersecting({
        x: documentX,
        y: documentY,
        width: 0,
        height: 0,
      });
      // Direct DOM hit-testing chooses the last paint target (topmost in plan
      // order). Preserve that target while pointer capture retargets moves to
      // the host; only use nearest-distance ordering in actual visual gaps.
      const nearest =
        intersecting.at(-1) ??
        targetSpatialIndex.nearestTarget(documentX, documentY);
      return nearest === null
        ? null
        : Object.freeze({
            target: nearest,
            x: capturedContinuation
              ? clamp(documentX - nearest.rect.x, 0, nearest.rect.width)
              : documentX - nearest.rect.x,
            y: capturedContinuation
              ? clamp(documentY - nearest.rect.y, 0, nearest.rect.height)
              : documentY - nearest.rect.y,
            targetUnitsPerClientX: 1 / zoom,
            targetUnitsPerClientY: 1 / zoom,
          });
    },

    hasOwnership(): boolean {
      return !disposed && host.parentNode !== null && inOwnedOrder();
    },

    ownsNode,

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      host.removeEventListener("scroll", onScroll);
      for (const id of [...mounted.keys()]) {
        release(id);
      }
      targetLabels.dispose();
      for (const shadow of shadows.values()) shadow.remove();
      shadows.clear();
      visibleTargets.clear();
      paintOrder = [];
      extent.remove();
      pool.length = 0;
    },
  };
}

/**
 * CSS box of one raster element: a device-pixel origin and exactly the
 * backing's device-pixel extent. The painted tile origin therefore moves by
 * less than half a device pixel, while target-local content keeps one device
 * pixel per `1 / (zoom × DPR)` logical units with no compositor resampling.
 */
function deviceAlignedRasterBox(
  placement: CanvasRasterPlacement,
  zoom: number,
  dpr: number,
): Readonly<{ left: number; top: number; width: number; height: number }> {
  const scale = zoom * dpr;
  return Object.freeze({
    left: Math.round(placement.documentRect.x * scale) / dpr,
    top: Math.round(placement.documentRect.y * scale) / dpr,
    width: placement.tile.backingWidth / dpr,
    height: placement.tile.backingHeight / dpr,
  });
}

/**
 * Client-space bounds of the tile's logical content inside its Canvas
 * element. The element covers the whole backing (up to one device pixel more
 * than the logical tile), so client → logical scale is derived from the
 * backing extent and the element's live client box, which also absorbs any
 * ancestor CSS transform.
 */
function canvasContentClientRect(
  borderRect: DOMRect,
  tile: CanvasRasterTile,
  zoom: number,
  dpr: number,
): Readonly<{
  left: number;
  top: number;
  right: number;
  bottom: number;
  unitsPerClientX: number;
  unitsPerClientY: number;
}> {
  const scale = zoom * dpr;
  const logicalCanvasWidth = tile.backingWidth / scale;
  const logicalCanvasHeight = tile.backingHeight / scale;
  const clientWidth = Math.max(
    Number.EPSILON,
    borderRect.width || logicalCanvasWidth * zoom,
  );
  const clientHeight = Math.max(
    Number.EPSILON,
    borderRect.height || logicalCanvasHeight * zoom,
  );
  const unitsPerClientX = logicalCanvasWidth / clientWidth;
  const unitsPerClientY = logicalCanvasHeight / clientHeight;
  return Object.freeze({
    left: borderRect.left,
    top: borderRect.top,
    right: borderRect.left + tile.targetLocalRect.width / unitsPerClientX,
    bottom: borderRect.top + tile.targetLocalRect.height / unitsPerClientY,
    unitsPerClientX,
    unitsPerClientY,
  });
}

function targetBoxShadowsToCss(
  shadows: readonly CanvasBoxShadow[] | undefined,
): string {
  if (shadows === undefined || shadows.length === 0) {
    return "none";
  }
  return shadows
    .map(
      (shadow) =>
        `${shadow.offsetX}px ${shadow.offsetY}px ${shadow.blurRadius}px ${shadow.spreadRadius ?? 0}px ${shadow.color}`,
    )
    .join(", ");
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function createRasterPlacements(
  plan: CanvasPlacementPlan,
  rasterPlan: CanvasRasterPlan,
): readonly CanvasRasterPlacement[] {
  const targetsById = new Map(
    plan.targets.map((target) => [target.id, target]),
  );
  const tileIds = new Set<string>();
  const placements = rasterPlan.tiles.map((tile) => {
    if (tileIds.has(tile.id)) {
      throw new Error(`Canvas raster tile id is duplicated: ${tile.id}`);
    }
    tileIds.add(tile.id);
    const target = targetsById.get(tile.targetId);
    if (target === undefined) {
      throw new Error(
        `Canvas raster tile references unknown target ${tile.targetId}`,
      );
    }
    if (
      ![
        tile.targetLocalRect.x,
        tile.targetLocalRect.y,
        tile.targetLocalRect.width,
        tile.targetLocalRect.height,
      ].every(Number.isFinite) ||
      tile.targetLocalRect.x < 0 ||
      tile.targetLocalRect.y < 0 ||
      tile.targetLocalRect.width <= 0 ||
      tile.targetLocalRect.height <= 0 ||
      tile.targetLocalRect.x + tile.targetLocalRect.width >
        target.rect.width + 0.001 ||
      tile.targetLocalRect.y + tile.targetLocalRect.height >
        target.rect.height + 0.001
    ) {
      throw new RangeError(
        `Canvas raster tile ${tile.id} escapes target ${target.id}`,
      );
    }
    return Object.freeze({
      target,
      tile,
      documentRect: Object.freeze({
        x: target.rect.x + tile.targetLocalRect.x,
        y: target.rect.y + tile.targetLocalRect.y,
        width: tile.targetLocalRect.width,
        height: tile.targetLocalRect.height,
      }),
    });
  });
  return Object.freeze(placements);
}

function groupRasterPlacementsByTargetId(
  placements: readonly CanvasRasterPlacement[],
): Map<string, readonly CanvasRasterPlacement[]> {
  const mutable = new Map<string, CanvasRasterPlacement[]>();
  for (const placement of placements) {
    const values = mutable.get(placement.target.id);
    if (values === undefined) {
      mutable.set(placement.target.id, [placement]);
    } else {
      values.push(placement);
    }
  }
  return new Map(
    [...mutable].map(([targetId, values]) => [targetId, Object.freeze(values)]),
  );
}

function selectRastersWithinActiveBudget(
  candidates: readonly CanvasRasterPlacement[],
  viewport: LayoutRect,
  maxActiveEstimatedBytes: number,
): readonly CanvasRasterPlacement[] {
  const required = new Set(
    candidates
      .filter((placement) =>
        rectsOverlapWithPositiveArea(placement.documentRect, viewport),
      )
      .map((placement) => placement.tile.id),
  );
  let visibleBytes = 0,
    width = 0,
    height = 0;
  const include = (tile: CanvasRasterTile, optional: boolean) => {
    const w = Math.max(width, tile.backingWidth);
    const h = Math.max(height, tile.backingHeight);
    const bytes =
      visibleBytes +
      estimateCanvasRasterBytes(tile.backingWidth, tile.backingHeight);
    if (optional && bytes + scratchRasterBytes(w, h) > maxActiveEstimatedBytes)
      return false;
    width = w;
    height = h;
    visibleBytes = bytes;
    return true;
  };
  for (const { tile } of candidates)
    if (required.has(tile.id)) include(tile, false);
  const activeBytes = visibleBytes + scratchRasterBytes(width, height);
  if (activeBytes > maxActiveEstimatedBytes) {
    throw new RangeError(
      `Canvas viewport requires ${activeBytes} estimated active raster bytes, exceeding the raster window budget`,
    );
  }

  const selected = new Set(required);
  const optional = candidates
    .map((placement, order) => ({
      placement,
      order,
      distance: rectDistanceSquared(placement.documentRect, viewport),
    }))
    .filter(({ placement }) => !required.has(placement.tile.id))
    .sort(
      (left, right) =>
        left.distance - right.distance || left.order - right.order,
    );
  for (const { placement } of optional) {
    if (include(placement.tile, true)) selected.add(placement.tile.id);
  }
  return Object.freeze(
    candidates.filter((placement) => selected.has(placement.tile.id)),
  );
}

function rectsOverlapWithPositiveArea(
  left: LayoutRect,
  right: LayoutRect,
): boolean {
  return (
    Math.min(left.x + left.width, right.x + right.width) >
      Math.max(left.x, right.x) &&
    Math.min(left.y + left.height, right.y + right.height) >
      Math.max(left.y, right.y)
  );
}

function rectDistanceSquared(left: LayoutRect, right: LayoutRect): number {
  const leftRight = left.x + left.width;
  const rightRight = right.x + right.width;
  const leftBottom = left.y + left.height;
  const rightBottom = right.y + right.height;
  const dx =
    leftRight < right.x
      ? right.x - leftRight
      : rightRight < left.x
        ? left.x - rightRight
        : 0;
  const dy =
    leftBottom < right.y
      ? right.y - leftBottom
      : rightBottom < left.y
        ? left.y - rightBottom
        : 0;
  return dx * dx + dy * dy;
}

function nearestPlacement(
  placements: readonly CanvasRasterPlacement[],
  x: number,
  y: number,
): CanvasRasterPlacement | null {
  let nearest: CanvasRasterPlacement | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const placement of placements) {
    const left = placement.documentRect.x;
    const top = placement.documentRect.y;
    const right = left + placement.documentRect.width;
    const bottom = top + placement.documentRect.height;
    const dx = x < left ? left - x : x > right ? x - right : 0;
    const dy = y < top ? top - y : y > bottom ? y - bottom : 0;
    const distance = dx * dx + dy * dy;
    if (distance < nearestDistance) {
      nearest = placement;
      nearestDistance = distance;
    }
  }
  return nearest;
}

function isIdentityRaster(
  target: CanvasVisualTarget,
  tile: CanvasRasterTile,
): boolean {
  return sameRect(tile.targetLocalRect, {
    x: 0,
    y: 0,
    width: target.rect.width,
    height: target.rect.height,
  });
}

function sameRect(
  left: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
  right: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
): boolean {
  return (
    left.x === right.x &&
    left.y === right.y &&
    left.width === right.width &&
    left.height === right.height
  );
}
