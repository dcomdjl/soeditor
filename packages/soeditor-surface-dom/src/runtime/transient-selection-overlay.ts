import {
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isRootOrShadowRoot,
  type EditorState,
  type LexicalEditor,
  type LexicalNode,
  type PointType,
} from "lexical";

const EMPTY_BLOCK_SELECTED_ATTRIBUTE = "data-soeditor-dom-empty-block-selected";

export const DOM_TRANSIENT_SELECTION_OVERLAY_ATTRIBUTE =
  "data-soeditor-dom-transient-selection-overlay";
export const DOM_EMPTY_BLOCK_SELECTION_MARKER_ATTRIBUTE =
  "data-soeditor-dom-empty-block-selection-marker";

interface RectEdges {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

type BrowserWindow = Window & typeof globalThis;

interface DomTransientSelectionOverlay {
  dispose(): void;
}

/**
 * Paint the structural selection of empty Lexical blocks that native DOM
 * selection cannot represent consistently. EditorState remains the only
 * selection truth; reconciled DOM content is read only for current visual
 * geometry, apart from one transient attribute that scopes WebKit's native
 * empty-line highlight suppression and is removed with the presentation.
 */
export function attachDomTransientSelectionOverlay(
  editor: LexicalEditor,
  root: HTMLElement,
): DomTransientSelectionOverlay {
  const doc = root.ownerDocument;
  const ownerWindow = doc.defaultView;
  if (ownerWindow === null) {
    throw new Error("DOM selection overlay requires an owning Window");
  }
  const rootTree = root.getRootNode();
  const owningShadowRoot =
    rootTree instanceof ownerWindow.ShadowRoot ? rootTree : null;
  const styleHost = owningShadowRoot ?? doc.head ?? doc.documentElement;
  const portalHost = owningShadowRoot ?? doc.body ?? doc.documentElement;

  const portal = doc.createElement("div");
  portal.setAttribute(DOM_TRANSIENT_SELECTION_OVERLAY_ATTRIBUTE, "");
  portal.setAttribute("aria-hidden", "true");
  Object.assign(portal.style, {
    contain: "strict",
    height: "100vh",
    inset: "0",
    overflow: "hidden",
    pointerEvents: "none",
    position: "fixed",
    userSelect: "none",
    width: "100vw",
    zIndex: "2147483647",
  });

  // WebKit paints the selected managed <br> as a full-width line while
  // Chromium and Firefox paint nothing. Scope the normalization to blocks for
  // which this Surface is publishing an authoritative marker.
  const selectionStyle = doc.createElement("style");
  selectionStyle.setAttribute(
    "data-soeditor-dom-empty-block-selection-style",
    "",
  );
  selectionStyle.textContent = `[${EMPTY_BLOCK_SELECTED_ATTRIBUTE}]::selection { background-color: transparent !important; }`;

  let disposed = false;
  let windowFocused = doc.hasFocus();
  let scheduledAnimationFrame: number | null = null;
  let microtaskGeneration = 0;
  let selectedEmptyBlockKeys = readSelectedEmptyBlockKeys(
    editor.getEditorState(),
  );
  const markedElements = new Set<HTMLElement>();
  const markers = new Map<string, HTMLDivElement>();

  const clearPresentation = (): void => {
    for (const element of markedElements) {
      element.removeAttribute(EMPTY_BLOCK_SELECTED_ATTRIBUTE);
    }
    markedElements.clear();
    for (const marker of markers.values()) {
      marker.remove();
    }
    markers.clear();
  };

  const render = (): void => {
    if (disposed) {
      return;
    }
    if (!windowFocused || !rootOwnsFocus(root)) {
      clearPresentation();
      return;
    }

    const clip = selectionClipRect(root, ownerWindow);
    if (clip === null) {
      clearPresentation();
      return;
    }

    const nextMarkedElements = new Set<HTMLElement>();
    const visibleMarkerKeys = new Set<string>();
    for (const key of selectedEmptyBlockKeys) {
      const element = editor.getElementByKey(key);
      if (element === null || !element.isConnected || !root.contains(element)) {
        continue;
      }
      const managedLineBreak = directManagedLineBreak(element);
      if (managedLineBreak === null) {
        continue;
      }
      const lineRect = managedLineBreak.getBoundingClientRect();
      if (
        !Number.isFinite(lineRect.left) ||
        !Number.isFinite(lineRect.top) ||
        !Number.isFinite(lineRect.height) ||
        lineRect.height <= 0
      ) {
        continue;
      }
      const markerRect = intersectRect(
        {
          left: lineRect.left,
          top: lineRect.top,
          right: lineRect.left + lineRect.height / 2,
          bottom: lineRect.bottom,
        },
        clip,
      );
      if (markerRect === null) {
        continue;
      }

      element.setAttribute(EMPTY_BLOCK_SELECTED_ATTRIBUTE, "");
      nextMarkedElements.add(element);
      visibleMarkerKeys.add(key);
      let marker = markers.get(key);
      if (marker === undefined) {
        marker = doc.createElement("div");
        marker.setAttribute(DOM_EMPTY_BLOCK_SELECTION_MARKER_ATTRIBUTE, "");
        marker.setAttribute("aria-hidden", "true");
        Object.assign(marker.style, {
          backgroundColor: "Highlight",
          pointerEvents: "none",
          position: "absolute",
          userSelect: "none",
        });
        markers.set(key, marker);
        portal.append(marker);
      }
      marker.style.left = `${markerRect.left}px`;
      marker.style.top = `${markerRect.top}px`;
      marker.style.width = `${markerRect.right - markerRect.left}px`;
      marker.style.height = `${markerRect.bottom - markerRect.top}px`;
    }

    for (const element of markedElements) {
      if (!nextMarkedElements.has(element)) {
        element.removeAttribute(EMPTY_BLOCK_SELECTED_ATTRIBUTE);
      }
    }
    markedElements.clear();
    for (const element of nextMarkedElements) {
      markedElements.add(element);
    }
    for (const [key, marker] of markers) {
      if (!visibleMarkerKeys.has(key)) {
        marker.remove();
        markers.delete(key);
      }
    }
  };

  const scheduleRender = (): void => {
    if (disposed || scheduledAnimationFrame !== null) {
      return;
    }
    if (typeof ownerWindow.requestAnimationFrame === "function") {
      scheduledAnimationFrame = ownerWindow.requestAnimationFrame(() => {
        scheduledAnimationFrame = null;
        render();
      });
      return;
    }
    const generation = ++microtaskGeneration;
    ownerWindow.queueMicrotask(() => {
      if (!disposed && generation === microtaskGeneration) {
        render();
      }
    });
  };

  const cancelScheduledRender = (): void => {
    microtaskGeneration += 1;
    if (scheduledAnimationFrame !== null) {
      ownerWindow.cancelAnimationFrame(scheduledAnimationFrame);
      scheduledAnimationFrame = null;
    }
  };

  const onWindowFocus = (): void => {
    windowFocused = true;
    scheduleRender();
  };
  const onWindowBlur = (): void => {
    windowFocused = false;
    cancelScheduledRender();
    clearPresentation();
  };
  const onRootFocusIn = (): void => {
    // `Document.hasFocus()` is only a momentary browser hint. Firefox can
    // report false while parallel headless contexts are starting. Acquiring
    // this Surface's root is the authoritative transition that makes the
    // presentation active; a later window blur still withdraws it eagerly.
    windowFocused = true;
    scheduleRender();
  };
  const onTransientGeometryChange = (): void => scheduleRender();

  let unregisterUpdate: (() => void) | null = null;
  let resizeObserver: ResizeObserver | null = null;

  const releaseResources = (): readonly unknown[] => {
    const errors: unknown[] = [];
    const cleanup = (release: () => void): void => {
      try {
        release();
      } catch (error) {
        errors.push(error);
      }
    };
    cleanup(cancelScheduledRender);
    if (resizeObserver !== null) {
      const observer = resizeObserver;
      resizeObserver = null;
      cleanup(() => observer.disconnect());
    }
    if (unregisterUpdate !== null) {
      const unregister = unregisterUpdate;
      unregisterUpdate = null;
      cleanup(unregister);
    }
    cleanup(() =>
      doc.removeEventListener("selectionchange", onTransientGeometryChange),
    );
    cleanup(() =>
      doc.removeEventListener("scroll", onTransientGeometryChange, true),
    );
    cleanup(() => root.removeEventListener("focusin", onRootFocusIn));
    cleanup(() =>
      root.removeEventListener("focusout", onTransientGeometryChange),
    );
    cleanup(() => ownerWindow.removeEventListener("focus", onWindowFocus));
    cleanup(() => ownerWindow.removeEventListener("blur", onWindowBlur));
    cleanup(() =>
      ownerWindow.removeEventListener("resize", onTransientGeometryChange),
    );
    cleanup(clearPresentation);
    cleanup(() => portal.remove());
    cleanup(() => selectionStyle.remove());
    return Object.freeze(errors);
  };

  try {
    unregisterUpdate = editor.registerUpdateListener(({ editorState }) => {
      selectedEmptyBlockKeys = readSelectedEmptyBlockKeys(editorState);
      scheduleRender();
    });
    const ResizeObserverConstructor = ownerWindow.ResizeObserver;
    resizeObserver =
      ResizeObserverConstructor === undefined
        ? null
        : new ResizeObserverConstructor(scheduleRender);
    styleHost.append(selectionStyle);
    portalHost.append(portal);
    doc.addEventListener("selectionchange", onTransientGeometryChange);
    doc.addEventListener("scroll", onTransientGeometryChange, true);
    root.addEventListener("focusin", onRootFocusIn);
    root.addEventListener("focusout", onTransientGeometryChange);
    ownerWindow.addEventListener("focus", onWindowFocus);
    ownerWindow.addEventListener("blur", onWindowBlur);
    ownerWindow.addEventListener("resize", onTransientGeometryChange);
    resizeObserver?.observe(root);
    scheduleRender();
  } catch (error) {
    disposed = true;
    const cleanupErrors = releaseResources();
    if (cleanupErrors.length > 0) {
      throw new AggregateError(
        [error, ...cleanupErrors],
        "DOM selection overlay attachment and cleanup failed",
        { cause: error },
      );
    }
    throw error;
  }

  return {
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      const cleanupErrors = releaseResources();
      if (cleanupErrors.length > 0) {
        throw new AggregateError(
          cleanupErrors,
          "DOM selection overlay cleanup failed",
        );
      }
    },
  };
}

/**
 * Return empty block keys whose structural separator is part of the canonical
 * non-collapsed range. The final block does not own a selected separator.
 */
export function readSelectedEmptyBlockKeys(
  editorState: EditorState,
): readonly string[] {
  return editorState.read(() => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection) || selection.isCollapsed()) {
      return Object.freeze([]);
    }
    const orderedEnd = selection.isBackward()
      ? selection.anchor
      : selection.focus;
    const terminalBlockKey = blockKeyForOrderedEndPoint(orderedEnd);
    const keys: string[] = [];
    const seen = new Set<string>();
    for (const node of selection.getNodes()) {
      if (
        !$isElementNode(node) ||
        $isRootOrShadowRoot(node) ||
        node.isInline() ||
        node.getChildrenSize() !== 0
      ) {
        continue;
      }
      const key = node.getKey();
      if (key === terminalBlockKey || seen.has(key)) {
        continue;
      }
      seen.add(key);
      keys.push(key);
    }
    return Object.freeze(keys);
  });
}

function blockKeyForOrderedEndPoint(point: PointType): string | null {
  let node: LexicalNode = point.getNode();
  if ($isRootOrShadowRoot(node)) {
    if (point.type !== "element") {
      return null;
    }
    const boundaryChild =
      node.getChildAtIndex(point.offset) ??
      (point.offset > 0 ? node.getChildAtIndex(point.offset - 1) : null);
    if (boundaryChild === null) {
      return null;
    }
    node = boundaryChild;
  }
  return nearestBlockKey(node);
}

function nearestBlockKey(node: LexicalNode): string | null {
  let current: LexicalNode | null = node;
  while (current !== null && !$isRootOrShadowRoot(current)) {
    if ($isElementNode(current) && !current.isInline()) {
      return current.getKey();
    }
    current = current.getParent();
  }
  return null;
}

function rootOwnsFocus(root: HTMLElement): boolean {
  const treeRoot = root.getRootNode();
  const activeElement =
    treeRoot instanceof root.ownerDocument.defaultView!.ShadowRoot
      ? treeRoot.activeElement
      : root.ownerDocument.activeElement;
  return activeElement !== null && root.contains(activeElement);
}

function directManagedLineBreak(element: HTMLElement): HTMLElement | null {
  if (element.children.length !== 1 || element.textContent !== "") {
    return null;
  }
  const child = element.firstElementChild;
  return child instanceof element.ownerDocument.defaultView!.HTMLElement &&
    child.hasAttribute("data-lexical-managed-linebreak")
    ? child
    : null;
}

function selectionClipRect(
  root: HTMLElement,
  ownerWindow: BrowserWindow,
): RectEdges | null {
  let clip: RectEdges | null = {
    left: 0,
    top: 0,
    right: ownerWindow.innerWidth,
    bottom: ownerWindow.innerHeight,
  };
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
    clip = intersectRect(clip, {
      left: clipsInline ? rect.left : clip.left,
      top: clipsBlock ? rect.top : clip.top,
      right: clipsInline ? rect.right : clip.right,
      bottom: clipsBlock ? rect.bottom : clip.bottom,
    });
  }
  return clip;
}

function composedParentElement(
  element: HTMLElement,
  ownerWindow: BrowserWindow,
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

function rectEdges(rect: DOMRect): RectEdges {
  return {
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
  };
}

function intersectRect(a: RectEdges, b: RectEdges): RectEdges | null {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.right, b.right);
  const bottom = Math.min(a.bottom, b.bottom);
  return right > left && bottom > top ? { left, top, right, bottom } : null;
}
