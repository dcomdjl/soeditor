import { $getSelection, $isRangeSelection, type LexicalEditor } from "lexical";

import { SOEDITOR_INLINE_CARET_BOUNDARY_INDICATOR_ATTRIBUTE } from "./inline-caret-protocol.js";

const CARET_DEBUG_FLAG = "__SOEDITOR_CARET_DEBUG__";
const CARET_DEBUG_PREFIX = "[soeditor:caret]";

type CaretDebugGlobal = typeof globalThis & {
  readonly __SOEDITOR_CARET_DEBUG__?: boolean;
};

interface DomCaretDebugSnapshot {
  readonly focused: boolean;
  readonly source: "native-selection" | "boundary-indicator";
  readonly logical: Readonly<{
    readonly key: string;
    readonly offset: number;
    readonly type: "text" | "element";
  }>;
  readonly clientCssRect: Readonly<{
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }>;
  readonly rootClientRect: Readonly<{
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }>;
  readonly native: Readonly<{
    readonly anchorOffset: number | null;
    readonly focusOffset: number | null;
    readonly rangeCount: number;
  }>;
}

interface DomCaretDebugLease {
  dispose(): void;
}

let nextDomCaretDebugSequence = 0;

export function isDomCaretDebugEnabled(): boolean {
  return (globalThis as CaretDebugGlobal)[CARET_DEBUG_FLAG] === true;
}

const INACTIVE_DOM_CARET_DEBUG_LEASE: DomCaretDebugLease = Object.freeze({
  dispose(): void {},
});

/**
 * Observe DOM-native caret output without becoming a selection owner.
 *
 * The debug flag is sampled once at attach time: with diagnostics disabled no
 * editor/document/window listener is installed. Clearing the flag later only
 * silences an already attached tracker.
 */
export function attachDomCaretDebug(
  editor: LexicalEditor,
  root: HTMLElement,
): DomCaretDebugLease {
  const doc = root.ownerDocument;
  const ownerWindow = doc.defaultView;
  if (ownerWindow === null || !isDomCaretDebugEnabled()) {
    return INACTIVE_DOM_CARET_DEBUG_LEASE;
  }
  let disposed = false;
  let animationFrame: number | null = null;
  let previousSignature: string | null = null;

  const publish = (snapshot: DomCaretDebugSnapshot | null): void => {
    if (!isDomCaretDebugEnabled()) {
      previousSignature = null;
      return;
    }
    if (snapshot === null) {
      if (previousSignature !== null) {
        previousSignature = null;
        logDomCaretDebug("position-cleared");
      }
      return;
    }
    const safeSnapshot = snapshotDomCaretDebug(snapshot);
    const signature = JSON.stringify(safeSnapshot);
    if (signature === previousSignature) return;
    previousSignature = signature;
    logDomCaretDebug("position-changed", safeSnapshot);
  };

  const flush = (): void => {
    animationFrame = null;
    if (disposed) return;
    publish(captureDomCaretDebugSnapshot(editor, root));
  };
  const schedule = (): void => {
    if (disposed) return;
    if (!isDomCaretDebugEnabled()) {
      if (animationFrame !== null) {
        ownerWindow.cancelAnimationFrame(animationFrame);
        animationFrame = null;
      }
      previousSignature = null;
      return;
    }
    if (animationFrame === null) {
      animationFrame = ownerWindow.requestAnimationFrame(flush);
    }
  };

  const unregisterUpdate = editor.registerUpdateListener(schedule);
  doc.addEventListener("selectionchange", schedule);
  root.addEventListener("focusin", schedule);
  root.addEventListener("focusout", schedule);
  ownerWindow.addEventListener("resize", schedule);
  ownerWindow.addEventListener("scroll", schedule, true);
  schedule();

  return Object.freeze({
    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (animationFrame !== null) {
        ownerWindow.cancelAnimationFrame(animationFrame);
        animationFrame = null;
      }
      unregisterUpdate();
      doc.removeEventListener("selectionchange", schedule);
      root.removeEventListener("focusin", schedule);
      root.removeEventListener("focusout", schedule);
      ownerWindow.removeEventListener("resize", schedule);
      ownerWindow.removeEventListener("scroll", schedule, true);
      publish(null);
      previousSignature = null;
    },
  });
}

export function logDomCaretDebug(
  event: "position-changed" | "position-cleared",
  details: Readonly<Record<string, unknown>> = Object.freeze({}),
): void {
  if (!isDomCaretDebugEnabled()) return;
  try {
    const now = globalThis.performance?.now?.();
    const payload = Object.freeze({
      sequence: ++nextDomCaretDebugSequence,
      ...(typeof now === "number" && Number.isFinite(now)
        ? { timeMs: debugNumber(now) }
        : {}),
      surface: "dom" as const,
      event,
      ...details,
    });
    globalThis.console?.info(
      `${CARET_DEBUG_PREFIX} ${JSON.stringify(payload)}`,
    );
  } catch {
    // Diagnostics must never alter native selection or Surface behavior.
  }
}

function captureDomCaretDebugSnapshot(
  editor: LexicalEditor,
  root: HTMLElement,
): DomCaretDebugSnapshot | null {
  const logical = editor.read("latest", () => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection) || !selection.isCollapsed()) return null;
    return Object.freeze({
      key: selection.focus.key,
      offset: selection.focus.offset,
      type: selection.focus.type,
    });
  });
  if (logical === null) return null;

  const rootRect = root.getBoundingClientRect();
  const indicator = [
    ...root.ownerDocument.querySelectorAll<HTMLElement>(
      `[${SOEDITOR_INLINE_CARET_BOUNDARY_INDICATOR_ATTRIBUTE}]`,
    ),
  ].find((candidate) =>
    rectsOverlap(candidate.getBoundingClientRect(), rootRect),
  );
  const nativeSelection = root.ownerDocument.getSelection();
  const ownsNativeCaret =
    nativeSelection !== null &&
    nativeSelection.isCollapsed &&
    nativeSelection.rangeCount > 0 &&
    nodeBelongsToRoot(root, nativeSelection.focusNode);
  if (indicator === undefined && !ownsNativeCaret) return null;
  const rangeRect =
    indicator?.getBoundingClientRect() ??
    (ownsNativeCaret ? nativeRangeRect(nativeSelection) : null);
  if (rangeRect === null) return null;

  return Object.freeze({
    focused:
      root.ownerDocument.activeElement === root ||
      root.contains(root.ownerDocument.activeElement),
    source:
      indicator === undefined
        ? ("native-selection" as const)
        : ("boundary-indicator" as const),
    logical,
    clientCssRect: snapshotRect(rangeRect),
    rootClientRect: snapshotRect(rootRect),
    native: Object.freeze({
      anchorOffset: ownsNativeCaret ? nativeSelection.anchorOffset : null,
      focusOffset: ownsNativeCaret ? nativeSelection.focusOffset : null,
      rangeCount: nativeSelection?.rangeCount ?? 0,
    }),
  });
}

function nativeRangeRect(selection: Selection): DOMRect | null {
  try {
    const range = selection.getRangeAt(0);
    const bounds = range.getBoundingClientRect();
    if (finiteRect(bounds)) return bounds;
    const rect = range.getClientRects().item(0);
    return rect !== null && finiteRect(rect) ? rect : null;
  } catch {
    return null;
  }
}

function nodeBelongsToRoot(root: HTMLElement, node: Node | null): boolean {
  if (node === null) return false;
  return (
    node === root || root.contains(node.nodeType === 3 ? node.parentNode : node)
  );
}

function snapshotDomCaretDebug(
  snapshot: DomCaretDebugSnapshot,
): Readonly<Record<string, unknown>> {
  return Object.freeze({
    focused: snapshot.focused,
    source: snapshot.source,
    logical: snapshot.logical,
    native: snapshot.native,
    geometry: Object.freeze({
      clientCss: debugRect(snapshot.clientCssRect),
      rootClient: debugRect(snapshot.rootClientRect),
    }),
  });
}

function snapshotRect(rect: DOMRect): DomCaretDebugSnapshot["clientCssRect"] {
  return Object.freeze({
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
  });
}

function finiteRect(rect: DOMRect): boolean {
  return [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite);
}

function rectsOverlap(left: DOMRect, right: DOMRect): boolean {
  return (
    left.left <= right.right &&
    left.right >= right.left &&
    left.top <= right.bottom &&
    left.bottom >= right.top
  );
}

function debugRect(
  rect: DomCaretDebugSnapshot["clientCssRect"],
): Readonly<Record<string, number | null>> {
  return Object.freeze({
    x: debugNumber(rect.x),
    y: debugNumber(rect.y),
    width: debugNumber(rect.width),
    height: debugNumber(rect.height),
  });
}

function debugNumber(value: number): number | null {
  return Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null;
}
