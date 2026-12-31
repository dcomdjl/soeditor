import type { LexicalEditor } from "lexical";
import {
  resolveAtomResizeDimensions,
  atomResizeCursor,
  type AtomResizeDirection,
  type AtomResizeLimits,
} from "@soeditor/render-kernel";
export interface DomAtomResizeTarget {
  readonly key: string;
  readonly element: HTMLElement;
  readonly content: HTMLElement;
  readonly authoredWidth: number;
  readonly authoredHeight: number;
  readonly relative: boolean;
  readonly maximumInlineSize?: number;
  readonly guard: string;
  readonly limits: AtomResizeLimits;
  readonly anchor: "start" | "center" | "end";
  readonly image?: {
    readonly src: string;
    readonly fit: "contain" | "cover" | "fill";
  };
  readonly visual: {
    readonly outline: string;
    readonly handle: string;
    readonly handleSize: number;
  };
}
export interface DomAtomResizeContribution {
  resolve(root: HTMLElement): DomAtomResizeTarget | null;
  overlayRoot(root: HTMLElement): HTMLElement | null;
  onActivity(key: string | null): void;
  commit(payload: {
    targetKey: string;
    initialWidth: number;
    initialHeight: number;
    width: number;
    height: number;
    guard: string;
  }): boolean;
}
const directions: readonly AtomResizeDirection[] = [
  "se",
  "s",
  "sw",
  "w",
  "nw",
  "n",
  "ne",
  "e",
];
/** Own one optional atom gesture and its native overlay for this editor/root lease. */
export function registerDomAtomResizeInteraction(
  editor: LexicalEditor,
  contribution: DomAtomResizeContribution,
): () => void {
  let root: HTMLElement | null = null,
    overlay: HTMLDivElement | null = null,
    border: HTMLDivElement | null = null,
    preview: HTMLImageElement | null = null,
    hud: HTMLDivElement | null = null;
  let target: DomAtomResizeTarget | null = null,
    disposed = false;
  let active: {
    target: DomAtomResizeTarget;
    pointerId: number;
    handle: HTMLElement;
    direction: AtomResizeDirection;
    startX: number;
    startY: number;
    width: number;
    height: number;
    x: number;
    y: number;
    scaleX: number;
    scaleY: number;
    next: { width: number; height: number };
  } | null = null;
  const controls = new Map<AtomResizeDirection, HTMLButtonElement>();
  let removeSessionListeners = () => {};
  const finish = () => {
    const session = active;
    active = null;
    if (session === null) return;
    session.target.content.style.visibility = "";
    const errors: unknown[] = [];
    try {
      removeSessionListeners();
    } catch (error) {
      errors.push(error);
    }
    try {
      contribution.onActivity(null);
    } catch (error) {
      errors.push(error);
    }
    try {
      if (session.handle.hasPointerCapture(session.pointerId))
        session.handle.releasePointerCapture(session.pointerId);
    } catch {}
    if (preview !== null) preview.hidden = true;
    if (hud !== null) hud.hidden = true;
    if (errors.length)
      throw new AggregateError(errors, "DOM resize session cleanup failed");
  };
  const clearOverlay = () => {
    overlay?.remove();
    overlay = null;
    border = null;
    preview = null;
    hud = null;
    controls.clear();
    target = null;
  };
  const paint = (
    rect: { x: number; y: number; width: number; height: number },
    visual: DomAtomResizeTarget["visual"],
  ) => {
    if (border === null || overlay === null) return;
    Object.assign(border.style, {
      left: `${rect.x}px`,
      top: `${rect.y}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      borderColor: visual.outline,
    });
    for (const direction of directions) {
      const x = direction.includes("w")
        ? rect.x
        : direction.includes("e")
          ? rect.x + rect.width
          : rect.x + rect.width / 2;
      const y = direction.includes("n")
        ? rect.y
        : direction.includes("s")
          ? rect.y + rect.height
          : rect.y + rect.height / 2;
      const button = controls.get(direction)!;
      const size = Math.max(24, visual.handleSize);
      Object.assign(button.style, {
        left: `${x - size / 2}px`,
        top: `${y - size / 2}px`,
        width: `${size}px`,
        height: `${size}px`,
        cursor: atomResizeCursor(direction),
      });
      Object.assign((button.firstElementChild as HTMLElement).style, {
        width: `${visual.handleSize}px`,
        height: `${visual.handleSize}px`,
        borderColor: visual.outline,
        backgroundColor: visual.handle,
      });
    }
    if (active !== null && preview !== null) {
      preview.hidden = active.target.image === undefined;
      if (active.target.image !== undefined) {
        if (preview.getAttribute("src") !== active.target.image.src)
          preview.src = active.target.image.src;
        Object.assign(preview.style, {
          left: `${rect.x}px`,
          top: `${rect.y}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`,
          objectFit: active.target.image.fit,
        });
      }
    }
    if (hud !== null) {
      if (active === null) {
        hud.hidden = true;
      } else {
        hud.hidden = false;
        const w = Math.round(active.next.width);
        const h = Math.round(active.next.height);
        if (active.target.relative && active.width > 0) {
          const pct = Math.round(
            (active.target.authoredWidth * active.next.width) / active.width,
          );
          hud.textContent = `${pct}% · ${w} × ${h} px`;
        } else {
          hud.textContent = `${w} × ${h} px`;
        }
        const win = overlay.ownerDocument.defaultView;
        const maxLeft = win
          ? Math.max(8, win.innerWidth - 160)
          : rect.x + rect.width;
        const maxTop = win
          ? Math.max(8, win.innerHeight - 36)
          : rect.y + rect.height;
        Object.assign(hud.style, {
          left: `${Math.min(maxLeft, Math.max(8, rect.x + rect.width - 4))}px`,
          top: `${Math.min(maxTop, Math.max(8, rect.y + rect.height + 8))}px`,
        });
      }
    }
  };
  const dimensions = (event: PointerEvent) => {
    const s = active!;
    return resolveAtomResizeDimensions(
      s.width,
      s.height,
      (event.clientX - s.startX) / s.scaleX,
      (event.clientY - s.startY) / s.scaleY,
      {
        ...s.target.limits,
        ...(s.target.maximumInlineSize === undefined
          ? {}
          : {
              maximumWidth: Math.min(
                s.target.limits.maximumWidth ?? Infinity,
                s.target.maximumInlineSize,
              ),
            }),
      },
      s.direction,
      event.shiftKey,
    );
  };
  const pointerMove = (event: PointerEvent) => {
    const s = active;
    if (s === null || event.pointerId !== s.pointerId) return;
    const next = dimensions(event);
    if (next === null) {
      finish();
      sync();
      return;
    }
    event.preventDefault();
    s.next = next;
    const deltaX = (next.width - s.width) * s.scaleX;
    const deltaY = (next.height - s.height) * s.scaleY;
    const xShift =
      s.target.anchor === "center"
        ? deltaX * 0.5
        : s.target.anchor === "end"
          ? deltaX
          : s.direction.includes("w")
            ? deltaX
            : 0;
    const yShift = s.direction.includes("n") ? deltaY : 0;
    paint(
      {
        x: s.x - xShift,
        y: s.y - yShift,
        width: next.width * s.scaleX,
        height: next.height * s.scaleY,
      },
      s.target.visual,
    );
  };
  const pointerUp = (event: PointerEvent) => {
    const s = active;
    if (s === null || event.pointerId !== s.pointerId) return;
    event.preventDefault();
    const next = dimensions(event);
    finish();
    if (next !== null && (next.width !== s.width || next.height !== s.height))
      contribution.commit({
        targetKey: s.target.key,
        initialWidth: s.width,
        initialHeight: s.height,
        ...next,
        guard: s.target.guard,
      });
    sync();
  };
  const cancel = (event?: PointerEvent) => {
    if (event !== undefined && active?.pointerId !== event.pointerId) return;
    finish();
    sync();
  };
  const key = (event: KeyboardEvent) => {
    if (active !== null && event.key === "Escape") {
      event.preventDefault();
      cancel();
    }
  };
  const blur = () => cancel();
  const visibility = () => {
    if (root?.ownerDocument.visibilityState !== "visible") cancel();
  };
  const pointerDown = (event: PointerEvent) => {
    if (
      active !== null ||
      target === null ||
      !editor.isEditable() ||
      event.button !== 0 ||
      (event.isPrimary === false && event.pointerType !== "") ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return;
    const button = (event.target as Element).closest<HTMLButtonElement>(
      "[data-soeditor-dom-resize-handle]",
    );
    const direction = button?.dataset.soeditorDomResizeHandle as
      AtomResizeDirection | undefined;
    if (
      button === null ||
      button === undefined ||
      direction === undefined ||
      controls.get(direction) !== button ||
      root === null
    )
      return;
    const current = editor.read(() => contribution.resolve(root!));
    if (current === null || current.key !== target.key) return;
    const rect = current.content.getBoundingClientRect(),
      rootRect = root.getBoundingClientRect();
    const scaleX = current.relative
      ? rootRect.width / root.offsetWidth
      : rect.width / current.authoredWidth;
    const scaleY = current.relative
      ? scaleX
      : rect.height / current.authoredHeight;
    if (
      !Number.isFinite(scaleX) ||
      scaleX <= 0 ||
      !Number.isFinite(scaleY) ||
      scaleY <= 0
    )
      return;
    const width = rect.width / scaleX,
      height = rect.height / scaleY;
    if (
      resolveAtomResizeDimensions(
        width,
        height,
        0,
        0,
        current.limits,
        direction,
      ) === null
    )
      return;
    active = {
      target: current,
      pointerId: event.pointerId,
      handle: button,
      direction,
      startX: event.clientX,
      startY: event.clientY,
      width,
      height,
      x: rect.x,
      y: rect.y,
      scaleX,
      scaleY,
      next: { width, height },
    };
    current.content.style.visibility = "hidden";
    contribution.onActivity(current.key);
    event.preventDefault();
    event.stopPropagation();
    const doc = root.ownerDocument,
      win = doc.defaultView!;
    doc.addEventListener("pointermove", pointerMove, true);
    doc.addEventListener("pointerup", pointerUp, true);
    doc.addEventListener("pointercancel", cancel, true);
    doc.addEventListener("lostpointercapture", cancel, true);
    doc.addEventListener("keydown", key, true);
    doc.addEventListener("visibilitychange", visibility);
    win.addEventListener("blur", blur);
    removeSessionListeners = () => {
      doc.removeEventListener("pointermove", pointerMove, true);
      doc.removeEventListener("pointerup", pointerUp, true);
      doc.removeEventListener("pointercancel", cancel, true);
      doc.removeEventListener("lostpointercapture", cancel, true);
      doc.removeEventListener("keydown", key, true);
      doc.removeEventListener("visibilitychange", visibility);
      win.removeEventListener("blur", blur);
    };
    try {
      button.setPointerCapture(event.pointerId);
    } catch {}
    paint(rect, current.visual);
  };
  function sync(): void {
    if (disposed || root === null) return;
    const next = editor.read("latest", () => contribution.resolve(root!));
    if (next === null || !next.content.isConnected) {
      finish();
      clearOverlay();
      return;
    }
    target = next;
    const host = contribution.overlayRoot(root);
    if (host === null || root.contains(host))
      throw new Error(
        "DOM resize requires an overlay host outside the editing root",
      );
    if (overlay === null) {
      const doc = root.ownerDocument;
      overlay = doc.createElement("div");
      overlay.dataset.soeditorDomResizeOverlay = "";
      overlay.style.cssText =
        "position:fixed;inset:0;pointer-events:none;z-index:5;";
      border = doc.createElement("div");
      border.dataset.soeditorDomResizeOutline = "";
      border.style.cssText =
        "position:absolute;box-sizing:border-box;border:2px solid;pointer-events:none;";
      preview = doc.createElement("img");
      preview.hidden = true;
      preview.draggable = false;
      preview.setAttribute("aria-hidden", "true");
      preview.style.cssText =
        "position:absolute;box-sizing:border-box;pointer-events:none;border-radius:4px;";
      hud = doc.createElement("div");
      hud.hidden = true;
      hud.dataset.soeditorDomResizeHud = "";
      hud.setAttribute("aria-hidden", "true");
      hud.style.cssText =
        "position:absolute;transform:translateX(-100%);padding:2px 6px;border-radius:4px;background:rgba(15,23,42,0.86);color:#fff;font:600 11px/1.4 system-ui,sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:none;box-shadow:0 2px 6px rgba(15,23,42,0.2);";
      overlay.append(preview, border, hud);
      for (const direction of directions) {
        const button = doc.createElement("button");
        button.type = "button";
        button.tabIndex = -1;
        button.dataset.soeditorDomResizeHandle = direction;
        button.setAttribute("aria-label", `调整大小 ${direction}`);
        button.style.cssText =
          "position:absolute;pointer-events:auto;touch-action:none;background:transparent;border:0;padding:0;";
        const square = doc.createElement("span");
        square.style.cssText =
          "position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);border:2px solid;box-sizing:border-box;pointer-events:none;";
        button.append(square);
        button.addEventListener("pointerdown", pointerDown);
        controls.set(direction, button);
        overlay.append(button);
      }
    }
    if (overlay.parentElement !== host) host.append(overlay);
    const win = root.ownerDocument.defaultView!;
    let left = 0,
      top = 0,
      right = win.innerWidth,
      bottom = win.innerHeight;
    // Only Surface/host scrollports clip the overlay; table and content ancestors never do.
    for (
      let element: HTMLElement | null = root;
      element !== null;
      element = element.parentElement
    ) {
      const style = win.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      if (/^(auto|scroll|hidden|clip)$/.test(style.overflowX)) {
        left = Math.max(left, rect.left);
        right = Math.min(right, rect.right);
      }
      if (/^(auto|scroll|hidden|clip)$/.test(style.overflowY)) {
        top = Math.max(top, rect.top);
        bottom = Math.min(bottom, rect.bottom);
      }
    }
    overlay.style.clipPath = `inset(${top}px ${Math.max(0, win.innerWidth - right)}px ${Math.max(0, win.innerHeight - bottom)}px ${left}px)`;
    if (active === null)
      paint(next.content.getBoundingClientRect(), next.visual);
  }
  let observedGeometry = "";
  const viewportChange = () => {
    if (root === null) return;
    const rect = root.getBoundingClientRect();
    const geometry = `${rect.x}:${rect.y}:${rect.width}:${rect.height}`;
    if (geometry !== observedGeometry) {
      observedGeometry = geometry;
      if (active !== null) finish();
    }
    sync();
  };
  const scrollOrResize = () => {
    finish();
    viewportChange();
  };
  let releaseViewport = () => {};
  const releases: (() => void)[] = [];
  try {
    releases.push(
      editor.registerRootListener((next) => {
        finish();
        clearOverlay();
        releaseViewport();
        root = next;
        if (next === null) return;
        const doc = next.ownerDocument,
          win = doc.defaultView!;
        doc.addEventListener("scroll", scrollOrResize, true);
        win.addEventListener("resize", scrollOrResize);
        const rect = next.getBoundingClientRect();
        observedGeometry = `${rect.x}:${rect.y}:${rect.width}:${rect.height}`;
        const Observer = win.ResizeObserver;
        const observer =
          typeof Observer === "function" ? new Observer(viewportChange) : null;
        observer?.observe(next);
        releaseViewport = () => {
          doc.removeEventListener("scroll", scrollOrResize, true);
          win.removeEventListener("resize", scrollOrResize);
          observer?.disconnect();
        };
        sync();
      }),
    );
    releases.push(
      editor.registerUpdateListener(({ dirtyLeaves, dirtyElements }) => {
        if (active !== null && (dirtyLeaves.size > 0 || dirtyElements.size > 0))
          finish();
        sync();
      }),
    );
    releases.push(
      editor.registerEditableListener(() => {
        finish();
        sync();
      }),
    );
  } catch (error) {
    for (const release of releases.reverse()) release();
    finish();
    clearOverlay();
    releaseViewport();
    throw error;
  }
  return () => {
    if (disposed) return;
    disposed = true;
    const errors: unknown[] = [];
    for (const release of [
      finish,
      clearOverlay,
      releaseViewport,
      ...releases.reverse(),
    ])
      try {
        release();
      } catch (error) {
        errors.push(error);
      }
    root = null;
    if (errors.length)
      throw new AggregateError(errors, "DOM resize cleanup failed");
  };
}
