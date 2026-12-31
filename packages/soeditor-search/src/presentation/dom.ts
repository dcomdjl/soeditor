import type { LexicalEditor } from "lexical";

import type {
  SearchLogicalPoint,
  SearchMatch,
  SearchOutput,
} from "../model/types.js";
import type { SearchVisualTheme } from "./visual-theme.js";

interface HighlightRegistryLike {
  set(name: string, highlight: object): void;
  delete(name: string): boolean;
}

interface RectEdges {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

type HighlightWindow = Window &
  typeof globalThis & {
    readonly Highlight?: new (...ranges: Range[]) => object;
  };

let nextPresentationId = 0;

/**
 * Register a root-scoped DOM projection of the same logical match snapshot.
 * Custom Highlight is preferred; a non-interactive rect layer is the fallback.
 */
export function registerDomSearchPresentation(
  editor: LexicalEditor,
  search: SearchOutput,
  theme: SearchVisualTheme,
): () => void {
  const presentationId = ++nextPresentationId;
  let releaseRoot = () => {};

  const unregisterRoot = editor.registerRootListener((root) => {
    releaseRoot();
    releaseRoot =
      root === null
        ? () => {}
        : attachRootPresentation(editor, root, search, theme, presentationId);
  });
  return () => {
    unregisterRoot();
    releaseRoot();
    releaseRoot = () => {};
  };
}

function attachRootPresentation(
  editor: LexicalEditor,
  root: HTMLElement,
  search: SearchOutput,
  theme: SearchVisualTheme,
  presentationId: number,
): () => void {
  const ownerDocument = root.ownerDocument;
  const ownerWindow = ownerDocument.defaultView as HighlightWindow | null;
  if (ownerWindow === null) {
    return () => {};
  }
  const treeRoot = root.getRootNode();
  const shadowRoot =
    treeRoot instanceof ownerWindow.ShadowRoot ? treeRoot : null;
  const portalHost =
    shadowRoot ?? ownerDocument.body ?? ownerDocument.documentElement;
  const styleHost =
    shadowRoot ?? ownerDocument.head ?? ownerDocument.documentElement;
  const allName = `soeditor-search-${presentationId}-matches`;
  const activeName = `soeditor-search-${presentationId}-active`;
  const highlightRegistry = getHighlightRegistry(ownerWindow);
  const Highlight = ownerWindow.Highlight;
  const useCustomHighlight =
    highlightRegistry !== null && typeof Highlight === "function";

  const style = useCustomHighlight
    ? createSearchHighlightStyle(
        ownerDocument,
        styleHost,
        allName,
        activeName,
        theme,
      )
    : null;

  const layer = useCustomHighlight
    ? null
    : createSearchOverlayLayer(ownerDocument, portalHost);

  let disposed = false;
  let frame: number | null = null;
  let microtaskRevision = 0;
  let previousMatches: readonly SearchMatch[] | null = null;
  let ranges: readonly (Range | null)[] = [];

  const clearCustomHighlights = (): void => {
    highlightRegistry?.delete(allName);
    highlightRegistry?.delete(activeName);
  };

  const render = (): void => {
    frame = null;
    if (disposed) {
      return;
    }
    layer?.replaceChildren();
    clearCustomHighlights();
    if (!root.isConnected || editor.getRootElement() !== root) {
      return;
    }

    const snapshot = search.getSnapshot();
    if (snapshot.matches !== previousMatches) {
      ranges = snapshot.matches.map((match) =>
        createDomRange(editor, root, match.anchor, match.focus),
      );
      previousMatches = snapshot.matches;
    }
    if (useCustomHighlight && Highlight !== undefined) {
      const ordinary: Range[] = [];
      const active: Range[] = [];
      ranges.forEach((range, index) => {
        if (range !== null)
          (index === snapshot.activeIndex ? active : ordinary).push(range);
      });
      if (ordinary.length > 0) {
        highlightRegistry.set(allName, new Highlight(...ordinary));
      }
      if (active.length > 0) {
        highlightRegistry.set(activeName, new Highlight(...active));
      }
      return;
    }

    if (layer === null) {
      return;
    }
    const clip = searchClipRect(root, ownerWindow);
    if (clip === null) {
      return;
    }
    const markers = ownerDocument.createDocumentFragment();
    for (const [index, range] of ranges.entries()) {
      if (range === null) continue;
      const active = index === snapshot.activeIndex;
      for (const rect of range.getClientRects()) {
        const visible = intersectRect(rect, clip);
        if (visible === null) {
          continue;
        }
        const marker = ownerDocument.createElement("span");
        marker.setAttribute("data-soeditor-search-match", "");
        if (active) {
          marker.setAttribute("data-soeditor-search-active-match", "");
        }
        Object.assign(marker.style, {
          backgroundColor: active
            ? theme.activeMatchBackground
            : theme.matchBackground,
          height: `${visible.bottom - visible.top}px`,
          left: `${visible.left}px`,
          position: "absolute",
          top: `${visible.top}px`,
          width: `${visible.right - visible.left}px`,
        });
        markers.append(marker);
      }
    }
    layer.append(markers);
  };

  const schedule = (): void => {
    if (disposed || frame !== null) {
      return;
    }
    if (typeof ownerWindow.requestAnimationFrame === "function") {
      frame = ownerWindow.requestAnimationFrame(render);
      return;
    }
    const revision = ++microtaskRevision;
    ownerWindow.queueMicrotask(() => {
      if (!disposed && revision === microtaskRevision) {
        render();
      }
    });
  };

  const unregisterSearch = search.subscribe(schedule);
  // Native highlights follow browser layout themselves; only the fallback
  // rectangles need layout observation. Query commits already notify Search.
  const resizeObserver =
    !useCustomHighlight && typeof ownerWindow.ResizeObserver === "function"
      ? new ownerWindow.ResizeObserver(schedule)
      : null;
  const fonts = ownerDocument.fonts;
  if (!useCustomHighlight) {
    ownerDocument.addEventListener("scroll", schedule, true);
    ownerWindow.addEventListener("resize", schedule);
    if (typeof fonts?.addEventListener === "function") {
      fonts.addEventListener("loadingdone", schedule);
    }
    for (
      let element: HTMLElement | null = root;
      element !== null;
      element = composedParentElement(element, ownerWindow)
    ) {
      resizeObserver?.observe(element);
    }
  }
  schedule();

  return () => {
    if (disposed) {
      return;
    }
    disposed = true;
    microtaskRevision += 1;
    if (frame !== null) {
      ownerWindow.cancelAnimationFrame(frame);
      frame = null;
    }
    ownerWindow.removeEventListener("resize", schedule);
    ownerDocument.removeEventListener("scroll", schedule, true);
    if (typeof fonts?.removeEventListener === "function") {
      fonts.removeEventListener("loadingdone", schedule);
    }
    resizeObserver?.disconnect();
    unregisterSearch();
    clearCustomHighlights();
    layer?.remove();
    style?.remove();
  };
}

function createDomRange(
  editor: LexicalEditor,
  root: HTMLElement,
  anchor: SearchLogicalPoint,
  focus: SearchLogicalPoint,
): Range | null {
  const start = resolveDomPoint(editor, root, anchor);
  const end = resolveDomPoint(editor, root, focus);
  if (start === null || end === null) {
    return null;
  }
  const range = root.ownerDocument.createRange();
  try {
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    return range;
  } catch {
    range.detach();
    return null;
  }
}

function resolveDomPoint(
  editor: LexicalEditor,
  root: HTMLElement,
  point: SearchLogicalPoint,
): { readonly node: Node; readonly offset: number } | null {
  const element = editor.getElementByKey(point.key);
  if (element === null || !root.contains(element)) {
    return null;
  }
  const walker = root.ownerDocument.createTreeWalker(
    element,
    root.ownerDocument.defaultView?.NodeFilter.SHOW_TEXT ?? 4,
  );
  let remaining = point.offset;
  let current = walker.nextNode();
  while (current !== null) {
    const length = current.textContent?.length ?? 0;
    if (remaining <= length) {
      return { node: current, offset: remaining };
    }
    remaining -= length;
    current = walker.nextNode();
  }
  return null;
}

function getHighlightRegistry(window: Window): HighlightRegistryLike | null {
  const css = (
    window as Window & {
      readonly CSS?: typeof CSS & {
        readonly highlights?: HighlightRegistryLike;
      };
    }
  ).CSS;
  return css?.highlights ?? null;
}

function createSearchOverlayLayer(
  ownerDocument: Document,
  portalHost: HTMLElement | ShadowRoot,
): HTMLDivElement {
  const layer = ownerDocument.createElement("div");
  layer.setAttribute("data-soeditor-search-overlay", "");
  layer.setAttribute("aria-hidden", "true");
  Object.assign(layer.style, {
    contain: "strict",
    height: "100vh",
    inset: "0",
    overflow: "hidden",
    pointerEvents: "none",
    position: "fixed",
    userSelect: "none",
    width: "100vw",
    zIndex: "2147483646",
  });
  portalHost.appendChild(layer);
  return layer;
}

function createSearchHighlightStyle(
  ownerDocument: Document,
  styleHost: HTMLElement | ShadowRoot,
  allName: string,
  activeName: string,
  theme: SearchVisualTheme,
): HTMLStyleElement {
  const style = ownerDocument.createElement("style");
  style.setAttribute("data-soeditor-search-highlight-style", "");
  style.textContent = `::highlight(${allName}) { background-color: ${theme.matchBackground}; }\n::highlight(${activeName}) { background-color: ${theme.activeMatchBackground}; }`;
  styleHost.appendChild(style);
  return style;
}

function searchClipRect(
  root: HTMLElement,
  ownerWindow: HighlightWindow,
): RectEdges | null {
  let clip: RectEdges | null = Object.freeze({
    left: 0,
    top: 0,
    right: ownerWindow.innerWidth,
    bottom: ownerWindow.innerHeight,
  });
  clip = intersectRect(clip, rectEdges(root.getBoundingClientRect()));
  for (
    let ancestor = composedParentElement(root, ownerWindow);
    clip !== null && ancestor !== null;
    ancestor = composedParentElement(ancestor, ownerWindow)
  ) {
    const style = ownerWindow.getComputedStyle(ancestor);
    const clipsInline = clipsOverflow(style.overflowX);
    const clipsBlock = clipsOverflow(style.overflowY);
    if (!clipsInline && !clipsBlock) {
      continue;
    }
    const rect = ancestor.getBoundingClientRect();
    clip = intersectRect(
      clip,
      Object.freeze({
        left: clipsInline ? rect.left : clip.left,
        top: clipsBlock ? rect.top : clip.top,
        right: clipsInline ? rect.right : clip.right,
        bottom: clipsBlock ? rect.bottom : clip.bottom,
      }),
    );
  }
  return clip;
}

function composedParentElement(
  element: HTMLElement,
  ownerWindow: HighlightWindow,
): HTMLElement | null {
  if (element.parentElement !== null) {
    return element.parentElement;
  }
  const treeRoot = element.getRootNode();
  return treeRoot instanceof ownerWindow.ShadowRoot &&
    treeRoot.host instanceof ownerWindow.HTMLElement
    ? treeRoot.host
    : null;
}

function clipsOverflow(value: string): boolean {
  return (
    value === "auto" ||
    value === "clip" ||
    value === "hidden" ||
    value === "overlay" ||
    value === "scroll"
  );
}

function rectEdges(rect: DOMRectReadOnly): RectEdges {
  return Object.freeze({
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
  });
}

function intersectRect(rect: RectEdges, clip: RectEdges): RectEdges | null {
  const left = Math.max(rect.left, clip.left);
  const top = Math.max(rect.top, clip.top);
  const right = Math.min(rect.right, clip.right);
  const bottom = Math.min(rect.bottom, clip.bottom);
  return right <= left || bottom <= top
    ? null
    : Object.freeze({ left, top, right, bottom });
}
