import type { LayoutRect } from "@soeditor/render-kernel";
import type { CanvasInlineScrollViewport } from "./inline-scroll-plan.js";

/** Native scrollbars own only disposable view offsets, including readonly views. */
export function createCanvasInlineScrollOverlay(input: {
  readonly host: HTMLElement;
  readonly overlayRoot: HTMLElement;
  readonly canScroll: () => boolean;
  readonly onScroll: (gridKey: string, offset: number) => void;
}) {
  const doc = input.host.ownerDocument;
  const style = doc.createElement("style");
  style.textContent = `.soeditor-canvas-inline-scroll{scrollbar-width:thin;scrollbar-color:#94a3b8 #f1f5f9}.soeditor-canvas-inline-scroll::-webkit-scrollbar{height:var(--soeditor-inline-scrollbar-size,8px)}.soeditor-canvas-inline-scroll::-webkit-scrollbar-thumb{background:#94a3b8;border-radius:4px}.soeditor-canvas-inline-scroll::-webkit-scrollbar-track{background:#f1f5f9}`;
  input.overlayRoot.append(style);
  const mounted = new Map<
    string,
    { element: HTMLDivElement; spacer: HTMLDivElement; release: () => void }
  >();
  let views: readonly CanvasInlineScrollViewport[] = [];
  let zoom = 1;
  let disposed = false;

  const wheel = (event: WheelEvent) => {
    if (!input.canScroll() || (!event.shiftKey && event.deltaX === 0)) return;
    const rect = input.host.getBoundingClientRect();
    const x =
      (event.clientX - rect.x - input.host.clientLeft + input.host.scrollLeft) /
      zoom;
    const y =
      (event.clientY - rect.y - input.host.clientTop + input.host.scrollTop) /
      zoom;
    const view = [...views]
      .reverse()
      .find(
        ({ rect }) =>
          x >= rect.x &&
          x <= rect.x + rect.width &&
          y >= rect.y &&
          y <= rect.y + rect.height,
      );
    if (view === undefined) return;
    const unit =
      event.deltaMode === 1
        ? 20
        : event.deltaMode === 2
          ? view.viewportWidth * zoom
          : 1;
    const delta =
      ((event.deltaX || event.deltaY) * unit) / zoom / view.inlineScale;
    const next = Math.max(
      0,
      Math.min(view.contentWidth - view.viewportWidth, view.offset + delta),
    );
    if (next === view.offset) return;
    event.preventDefault();
    event.stopPropagation();
    input.onScroll(view.gridKey, next);
  };
  input.host.addEventListener("wheel", wheel, {
    passive: false,
    capture: true,
  });

  return {
    render(
      next: readonly CanvasInlineScrollViewport[],
      scale: number,
      viewport: LayoutRect,
    ) {
      if (disposed) return;
      views = next;
      zoom = scale;
      const retained = new Set<string>();
      for (const view of next) {
        const rect = view.rect;
        if (
          rect.x + rect.width <= viewport.x ||
          rect.x >= viewport.x + viewport.width ||
          rect.y + rect.height <= viewport.y ||
          rect.y >= viewport.y + viewport.height
        )
          continue;
        retained.add(view.id);
        let item = mounted.get(view.id);
        if (item === undefined) {
          const element = doc.createElement("div");
          const spacer = doc.createElement("div");
          element.className = "soeditor-canvas-inline-scroll";
          element.dataset.soeditorGridScroll = view.gridKey;
          element.setAttribute("role", "scrollbar");
          element.setAttribute("aria-label", "网格横向滚动");
          element.setAttribute("aria-orientation", "horizontal");
          element.tabIndex = 0;
          element.style.cssText =
            "position:absolute;height:12px;overflow-x:scroll;overflow-y:hidden;pointer-events:auto;overscroll-behavior-x:contain;z-index:1";
          spacer.style.height = "1px";
          element.append(spacer);
          const current = () =>
            views.find((candidate) => candidate.id === view.id);
          const scroll = () => {
            const latest = current();
            if (latest === undefined) return;
            if (!input.canScroll()) {
              element.scrollLeft = latest.offset * zoom * latest.inlineScale;
              return;
            }
            const offset = element.scrollLeft / zoom / latest.inlineScale;
            if (
              Math.abs(offset - latest.offset) >
              0.5 / zoom / latest.inlineScale
            )
              input.onScroll(latest.gridKey, offset);
          };
          const stopPointer = (event: PointerEvent) => event.stopPropagation();
          const key = (event: KeyboardEvent) => {
            const latest = current();
            if (latest === undefined) return;
            const maximum = latest.contentWidth - latest.viewportWidth;
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? maximum
                  : event.key === "ArrowLeft"
                    ? latest.offset - 40 / zoom / latest.inlineScale
                    : event.key === "ArrowRight"
                      ? latest.offset + 40 / zoom / latest.inlineScale
                      : event.key === "PageUp"
                        ? latest.offset - latest.viewportWidth
                        : event.key === "PageDown"
                          ? latest.offset + latest.viewportWidth
                          : null;
            if (next === null) return;
            event.preventDefault();
            event.stopPropagation();
            if (input.canScroll())
              input.onScroll(
                latest.gridKey,
                Math.max(0, Math.min(maximum, next)),
              );
          };
          element.addEventListener("scroll", scroll);
          element.addEventListener("pointerdown", stopPointer);
          element.addEventListener("keydown", key);
          input.overlayRoot.append(element);
          item = {
            element,
            spacer,
            release: () => {
              element.removeEventListener("scroll", scroll);
              element.removeEventListener("pointerdown", stopPointer);
              element.removeEventListener("keydown", key);
              element.remove();
            },
          };
          mounted.set(view.id, item);
        }
        item.element.style.left = `${rect.x * zoom}px`;
        item.element.style.top = `${view.scrollbarRect.y * zoom}px`;
        item.element.style.height = `${view.scrollbarRect.height * zoom}px`;
        item.element.style.setProperty(
          "--soeditor-inline-scrollbar-size",
          `${view.scrollbarRect.height * zoom}px`,
        );
        item.element.style.width = `${rect.width * zoom}px`;
        item.spacer.style.width = `${((view.contentWidth - view.viewportWidth) * view.inlineScale + rect.width) * zoom}px`;
        item.element.setAttribute("aria-valuemin", "0");
        item.element.setAttribute(
          "aria-valuemax",
          String(view.contentWidth - view.viewportWidth),
        );
        item.element.setAttribute("aria-valuenow", String(view.offset));
        item.element.scrollLeft = view.offset * zoom * view.inlineScale;
      }
      for (const [id, item] of mounted)
        if (!retained.has(id)) {
          item.release();
          mounted.delete(id);
        }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      input.host.removeEventListener("wheel", wheel, true);
      for (const item of mounted.values()) item.release();
      mounted.clear();
      views = [];
      style.remove();
    },
  };
}
