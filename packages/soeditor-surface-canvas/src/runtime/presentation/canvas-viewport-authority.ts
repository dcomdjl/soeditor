import type { CanvasFrameGeometry } from "../frame.js";
import type { CanvasPlacementPlan } from "@soeditor/render-kernel";

export interface CanvasViewportAuthority {
  viewportWidth(): number;
  viewportHeight(): number;
  getZoom(): number;
  getRevision(): number;
  /** Set an already-normalized positive zoom and advance geometry if changed. */
  setZoom(zoom: number): boolean;
  /** Advance authority for non-size geometry changes such as DPR or refresh. */
  invalidate(): void;
  /** Re-read the stable layout viewport and advance only when it truly changed. */
  refreshMeasuredViewport(): boolean;
  captureGeometry(plan?: CanvasPlacementPlan): CanvasFrameGeometry;
  isGeometryCurrent(
    revision: number,
    geometry: CanvasFrameGeometry,
    plan?: CanvasPlacementPlan,
  ): boolean;
}

/**
 * Owns Canvas layout-viewport authority independently from target scrollbars.
 *
 * The stable host/container box determines layout width/height. Scrollport
 * client dimensions remain free to change when target materialization toggles
 * scrollbars and therefore never advance geometry revision on their own.
 */
export function createCanvasViewportAuthority(input: {
  readonly host: HTMLElement;
  readonly container: HTMLElement;
  readonly ownerWindow: Window;
  readonly configuredWidth?: number;
  readonly configuredHeight?: number;
  readonly initialZoom: number;
  readonly padding: number;
  readonly lineHeight: number;
}): CanvasViewportAuthority {
  let zoom = input.initialZoom;
  let revision = 0;

  const viewportWidth = (): number =>
    input.configuredWidth ??
    (input.host.offsetWidth ||
      input.container.clientWidth ||
      input.host.clientWidth ||
      640);
  const viewportHeight = (): number =>
    input.configuredHeight ??
    (input.host.offsetHeight ||
      input.container.clientHeight ||
      input.host.clientHeight ||
      360);

  let observedViewportWidth = viewportWidth();
  let observedViewportHeight = viewportHeight();

  const captureGeometry = (plan?: CanvasPlacementPlan): CanvasFrameGeometry => {
    const width = viewportWidth();
    const height = viewportHeight();
    const rawDpr = input.ownerWindow.devicePixelRatio;
    return Object.freeze({
      viewportWidth: width,
      viewportHeight: height,
      canvasWidth: Math.max(width, (plan?.width ?? width) * zoom),
      canvasHeight: Math.max(height, (plan?.height ?? height) * zoom),
      contentWidth: Math.max(80, width / zoom - input.padding * 2),
      zoom,
      dpr: Number.isFinite(rawDpr) && rawDpr > 0 ? rawDpr : 1,
      padding: input.padding,
      lineHeight: input.lineHeight,
    });
  };

  return Object.freeze({
    viewportWidth,
    viewportHeight,

    getZoom(): number {
      return zoom;
    },

    getRevision(): number {
      return revision;
    },

    setZoom(nextZoom: number): boolean {
      if (nextZoom === zoom) {
        return false;
      }
      zoom = nextZoom;
      revision += 1;
      return true;
    },

    invalidate(): void {
      revision += 1;
    },

    refreshMeasuredViewport(): boolean {
      const width = viewportWidth();
      const height = viewportHeight();
      if (
        width === observedViewportWidth &&
        height === observedViewportHeight
      ) {
        return false;
      }
      observedViewportWidth = width;
      observedViewportHeight = height;
      revision += 1;
      return true;
    },

    captureGeometry,

    isGeometryCurrent(
      candidateRevision: number,
      geometry: CanvasFrameGeometry,
      plan?: CanvasPlacementPlan,
    ): boolean {
      if (candidateRevision !== revision) {
        return false;
      }
      const live = captureGeometry(plan);
      return (
        geometry.viewportWidth === live.viewportWidth &&
        geometry.viewportHeight === live.viewportHeight &&
        geometry.zoom === live.zoom &&
        geometry.dpr === live.dpr
      );
    },
  });
}
