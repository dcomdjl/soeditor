import { validateCanvasContributionId } from "./contribution-id.js";

/**
 * Logical Canvas geometry for one accepted DOM overlay instance.
 *
 * Rectangles use unzoomed document-space CSS pixels. Core owns the actual DOM
 * positioning and clipping; renderers may use this snapshot for responsive
 * content but must not feed DOM measurements back into Canvas layout.
 */
export interface CanvasDomOverlayGeometry {
  readonly documentRect: CanvasDomOverlayRect;
  readonly visibleDocumentRect: CanvasDomOverlayRect;
  readonly zoom: number;
  readonly targetId: string;
  readonly placementId: string;
  readonly fragmentId: string;
  readonly flowId: string;
}

export interface CanvasDomOverlayRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Immutable accepted snapshot supplied to one renderer instance. */
export interface CanvasDomOverlaySnapshot<TState = unknown> {
  /** Stable while this exact visual placement remains mounted. */
  readonly instanceId: string;
  readonly sourceKey: string;
  readonly state: TState;
  readonly geometry: CanvasDomOverlayGeometry;
}

/** Initial Surface-owned mount scope. */
export interface CanvasDomOverlayMountContext<TState = unknown> {
  readonly ownerDocument: Document;
  /**
   * A Surface-owned element sized to the atom's complete accepted rectangle.
   * The renderer may own its children, but must not remove or replace it.
   */
  readonly container: HTMLElement;
  readonly snapshot: CanvasDomOverlaySnapshot<TState>;
}

/** Renderer-owned resources retained across accepted-frame updates. */
export interface CanvasDomOverlayHandle<TState = unknown> {
  update(snapshot: CanvasDomOverlaySnapshot<TState>): void;
  dispose(): void;
}

/**
 * Surface renderer for a product-neutral Canvas DOM overlay descriptor.
 *
 * This is the only public Canvas extension callback allowed to receive DOM
 * objects. Projection data remains DOM-free and immutable; the callback runs
 * only after geometry has been accepted by the Canvas Surface.
 */
export interface CanvasDomOverlayRenderer<TState = unknown> {
  readonly id: string;
  mount(
    context: CanvasDomOverlayMountContext<TState>,
  ): CanvasDomOverlayHandle<TState>;
}

export type AnyCanvasDomOverlayRenderer = CanvasDomOverlayRenderer<unknown>;

/** Define and shallow-freeze a renderer declaration without registering it. */
export function defineCanvasDomOverlayRenderer<TState>(
  renderer: CanvasDomOverlayRenderer<TState>,
): CanvasDomOverlayRenderer<TState> {
  if (typeof renderer !== "object" || renderer === null) {
    throw new TypeError("Canvas DOM overlay renderer must be an object");
  }
  const id = validateCanvasContributionId(
    renderer.id,
    "Canvas DOM overlay renderer id",
  );
  if (typeof renderer.mount !== "function") {
    throw new TypeError(
      `Canvas DOM overlay renderer ${renderer.id} mount must be a function`,
    );
  }
  return Object.freeze({ id, mount: renderer.mount });
}
