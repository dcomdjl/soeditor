import {
  arrow,
  computePosition,
  flip,
  hide,
  offset,
  shift,
} from "@floating-ui/dom";
import type { ToolbarRect } from "../../model/geometry.js";

export interface ToolbarMountOptions {
  readonly element: HTMLElement;
  readonly container: HTMLElement;
  readonly arrowElement?: HTMLElement;
  readonly gap?: number;
  readonly preferredSide?: "top" | "bottom";
  readonly preferredAlignment?: "start" | "end";
  readonly allowFlip?: boolean;
  getAnchorRect(): ToolbarRect | null;
  onClose(): void;
}

const focusRequests = new WeakMap<HTMLElement, (target: HTMLElement) => void>();

/** Preserve the current UI focus lease across a synchronous domain command. */
export function runToolbarAction<T>(
  element: HTMLElement,
  action: () => T,
  options: { readonly restoreFocus?: boolean } = {},
): T {
  const doc = element.ownerDocument;
  const focused = doc.activeElement;
  const ownsFocus =
    focused instanceof doc.defaultView!.HTMLElement &&
    element.contains(focused);
  const result = action();
  if (
    options.restoreFocus !== false &&
    ownsFocus &&
    focused.isConnected &&
    doc.activeElement !== focused
  ) {
    const request = focusRequests.get(element);
    if (request !== undefined) request(focused);
    else focused.focus({ preventScroll: true });
  }
  return result;
}

export function focusToolbarControl(
  toolbar: HTMLElement,
  target: HTMLElement,
): void {
  const request = focusRequests.get(toolbar);
  if (request === undefined) throw new Error("Toolbar is not mounted");
  if (!toolbar.contains(target))
    throw new Error("Focus target must belong to the toolbar");
  request(target);
}

/** Current-selection UI lease; the caller owns eligibility, DOM and domain state. */
export function mountToolbar({
  element: toolbar,
  container,
  arrowElement,
  gap = 12,
  preferredSide = "top",
  preferredAlignment,
  allowFlip = true,
  getAnchorRect,
  onClose,
}: ToolbarMountOptions): () => void {
  if (
    !toolbar.isConnected ||
    !container.isConnected ||
    toolbar.ownerDocument !== container.ownerDocument ||
    (arrowElement !== undefined &&
      (!toolbar.contains(arrowElement) ||
        arrowElement.ownerDocument !== toolbar.ownerDocument))
  )
    throw new Error(
      "Toolbar requires connected same-document elements and an owned arrow",
    );
  if (focusRequests.has(toolbar)) throw new Error("Toolbar is already mounted");
  if (!Number.isFinite(gap) || gap < 0)
    throw new TypeError("Toolbar gap must be finite and non-negative");
  toolbar.style.position = "fixed";
  const view = container.ownerDocument.defaultView;
  if (view === null) throw new Error("Toolbar requires a document window");
  const doc = toolbar.ownerDocument;
  let active = true;
  let frame = 0;
  let revision = 0;
  let previous = "";
  let pendingFocus: {
    target: HTMLElement;
    previous: Element | null;
  } | null = null;
  focusRequests.set(toolbar, (target) => {
    pendingFocus = { target, previous: doc.activeElement };
    previous = "";
  });
  const hideToolbar = () => {
    if (
      pendingFocus === null &&
      doc.activeElement instanceof view.HTMLElement &&
      toolbar.contains(doc.activeElement)
    )
      pendingFocus = {
        target: doc.activeElement,
        previous: doc.activeElement,
      };
    toolbar.style.visibility = "hidden";
  };
  toolbar.style.visibility = "hidden";
  const tick = () => {
    frame = view.requestAnimationFrame(tick);
    const rect = getAnchorRect();
    if (rect === null) {
      revision++;
      previous = "";
      hideToolbar();
      return;
    }
    if (
      pendingFocus !== null &&
      toolbar.style.visibility === "visible" &&
      pendingFocus.target.getClientRects().length > 0
    ) {
      if (
        doc.activeElement === pendingFocus.previous ||
        doc.activeElement === doc.body
      )
        pendingFocus.target.focus({ preventScroll: true });
      pendingFocus = null;
    }
    const key = JSON.stringify([
      rect,
      toolbar.offsetWidth,
      toolbar.offsetHeight,
      view.innerWidth,
      view.innerHeight,
      gap,
    ]);
    if (key === previous) return;
    previous = key;
    const current = ++revision;
    void computePosition(
      {
        contextElement: container,
        getBoundingClientRect: () =>
          new view.DOMRect(rect.x, rect.y, rect.width, rect.height),
      },
      toolbar,
      {
        strategy: "fixed",
        placement:
          preferredAlignment === undefined
            ? preferredSide
            : `${preferredSide}-${preferredAlignment}`,
        middleware: [
          offset(gap),
          ...(allowFlip ? [flip({ padding: 8 })] : []),
          shift({ padding: 8, crossAxis: true }),
          ...(arrowElement === undefined
            ? []
            : [arrow({ element: arrowElement, padding: 10 })]),
          hide(),
        ],
      },
    ).then((position) => {
      if (!active || revision !== current) return;
      toolbar.style.left = `${position.x}px`;
      toolbar.style.top = `${position.y}px`;
      toolbar.dataset.placement = position.placement;
      if (arrowElement !== undefined) {
        const above = position.placement.startsWith("top");
        const pointer = arrowElement;
        pointer.style.left = `${position.middlewareData.arrow?.x ?? 0}px`;
        pointer.style.top = above ? "" : "-5px";
        pointer.style.bottom = above ? "-5px" : "";
        pointer.dataset.side = above ? "top" : "bottom";
      }
      if (position.middlewareData.hide?.referenceHidden) {
        hideToolbar();
        return;
      }
      toolbar.style.visibility = "visible";
      if (
        pendingFocus !== null &&
        pendingFocus.target.isConnected &&
        (doc.activeElement === pendingFocus.previous ||
          doc.activeElement === doc.body)
      )
        pendingFocus.target.focus({ preventScroll: true });
      pendingFocus = null;
    });
  };
  const buttons = () =>
    [
      ...toolbar.querySelectorAll<HTMLElement>(
        "button:not(:disabled), summary",
      ),
    ].filter((button) => {
      if (button.getClientRects().length === 0) return false;
      const details = button.closest("details");
      return (
        details === null ||
        details.open ||
        (button.matches("summary") && button.parentElement === details)
      );
    });
  const keydown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    if (
      event.key === "Escape" &&
      pendingFocus !== null &&
      !toolbar.contains(event.target as Node)
    ) {
      event.preventDefault();
      event.stopPropagation();
      pendingFocus = null;
      onClose();
      return;
    }
    if (
      event.altKey &&
      event.key === "F10" &&
      event.target instanceof view.Node &&
      container.contains(event.target)
    ) {
      const target = buttons()[0];
      if (target === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      if (toolbar.style.visibility === "visible" && getAnchorRect() !== null) {
        pendingFocus = null;
        target.focus({ preventScroll: true });
      } else {
        pendingFocus = { target, previous: doc.activeElement };
        previous = "";
      }
    }
  };
  const pointer = () => {
    pendingFocus = null;
  };
  doc.addEventListener("keydown", keydown, true);
  doc.addEventListener("pointerdown", pointer, true);
  const preserveFocus = (event: MouseEvent) => {
    if ((event.target as Element | null)?.closest("button"))
      event.preventDefault();
  };
  const navigate = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const controls = buttons();
    const index = controls.indexOf(
      toolbar.ownerDocument.activeElement as HTMLElement,
    );
    if (index < 0) return;
    event.preventDefault();
    const rtl =
      (toolbar.dir || view.getComputedStyle(toolbar).direction) === "rtl";
    const step = (event.key === "ArrowLeft" ? -1 : 1) * (rtl ? -1 : 1);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? controls.length - 1
          : (index + step + controls.length) % controls.length;
    controls.forEach((button, position) => {
      button.tabIndex = position === next ? 0 : -1;
    });
    controls[next]!.focus({ preventScroll: true });
  };
  toolbar.addEventListener("mousedown", preserveFocus);
  toolbar.addEventListener("keydown", navigate);
  const cleanup = () => {
    if (!active) return;
    active = false;
    revision++;
    view.cancelAnimationFrame(frame);
    focusRequests.delete(toolbar);
    toolbar.removeEventListener("mousedown", preserveFocus);
    toolbar.removeEventListener("keydown", navigate);
    doc.removeEventListener("keydown", keydown, true);
    doc.removeEventListener("pointerdown", pointer, true);
  };

  try {
    tick();
  } catch (error) {
    cleanup();
    throw error;
  }
  return cleanup;
}
