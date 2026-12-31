import type { CanvasNativeTextInputBackend } from "./interaction/native-text-input.js";
import { createCanvasTextareaTextInput } from "./interaction/textarea-text-input.js";
import type { CanvasImeDebugLog } from "./interaction/ime-debug.js";

export interface CanvasHostElements {
  readonly host: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  /** Surface-owned native DOM overlay above raster targets. */
  readonly surfaceOverlay: HTMLDivElement;
  readonly caretOverlay: HTMLDivElement;
  readonly textInput: CanvasNativeTextInputBackend;
  readonly ctx: CanvasRenderingContext2D;
  /**
   * Make scrollbar visibility a consequence of accepted document geometry,
   * rather than letting transient overlays or sub-pixel rounding decide it.
   */
  setScrollableExtent(
    contentWidth: number,
    contentHeight: number,
    viewportWidth: number,
    viewportHeight: number,
  ): void;
  /** Remove host subtree from the container. */
  dispose(): void;
}

// Canvas plans and zoom arithmetic can differ from integer DOM client sizes by
// tiny floating-point residues. Such residues are not user-scrollable content.
const SCROLL_OVERFLOW_EPSILON = 0.01;

/**
 * Own the Canvas surface DOM shell: scroll host, seed Canvas/context, native
 * Surface overlay, caret overlay, and native text-input backend. The target
 * host later recycles the seed into the viewport-backed pool. This layer does
 * not attach listeners or layout logic.
 */
export function createCanvasHost(
  container: HTMLElement,
  doc: Document,
  imeDebug: CanvasImeDebugLog | null = null,
): CanvasHostElements {
  const host = doc.createElement("div");
  // Focusable for Canvas Surface's keyboard bridge, but intentionally not assigned an
  // ARIA textbox/editor role. Canvas does not expose document semantics to AT;
  // hosts must choose the DOM Surface when semantic accessibility is required.
  host.style.cssText =
    "position:relative;width:100%;height:100%;min-height:240px;outline:none;overflow-x:hidden;overflow-y:hidden;scrollbar-gutter:stable;";
  host.tabIndex = 0;

  const canvas = doc.createElement("canvas");
  canvas.style.cssText =
    "display:block;width:100%;min-height:100%;cursor:text;";

  const surfaceOverlay = doc.createElement("div");
  surfaceOverlay.dataset.soeditorCanvasSurfaceOverlay = "";
  surfaceOverlay.style.cssText =
    "position:absolute;left:0;top:0;width:1px;height:1px;overflow:visible;pointer-events:none;z-index:2;";

  const caretOverlay = doc.createElement("div");
  caretOverlay.setAttribute("aria-hidden", "true");
  caretOverlay.dataset.soeditorCaretOverlay = "";
  caretOverlay.style.cssText =
    "position:absolute;display:none;left:0;top:0;width:1px;height:1px;pointer-events:none;z-index:3;";

  const textInput = createCanvasTextareaTextInput(doc, imeDebug);

  host.append(canvas, surfaceOverlay, caretOverlay, ...textInput.ownedNodes);
  container.append(host);

  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    host.remove();
    throw new Error("Canvas2D is not available");
  }

  let disposed = false;
  return {
    host,
    canvas,
    surfaceOverlay,
    caretOverlay,
    textInput,
    ctx,
    setScrollableExtent(
      contentWidth,
      contentHeight,
      viewportWidth,
      viewportHeight,
    ): void {
      host.style.overflowX = overflowsViewport(contentWidth, viewportWidth)
        ? "auto"
        : "hidden";
      host.style.overflowY = overflowsViewport(contentHeight, viewportHeight)
        ? "auto"
        : "hidden";
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      textInput.dispose();
      host.remove();
    },
  };
}

function overflowsViewport(contentExtent: number, viewportExtent: number) {
  return contentExtent - viewportExtent > SCROLL_OVERFLOW_EPSILON;
}
