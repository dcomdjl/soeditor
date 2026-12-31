import type {
  LayoutRect,
  CanvasInlineCaretStop,
} from "@soeditor/render-kernel";

const CARET_DEBUG_FLAG = "__SOEDITOR_CARET_DEBUG__";
const CARET_DEBUG_PREFIX = "[soeditor:caret]";

type CaretDebugGlobal = typeof globalThis & {
  readonly __SOEDITOR_CARET_DEBUG__?: boolean;
};

export interface CanvasCaretDebugSnapshot {
  readonly focused: boolean;
  readonly source: "formal-selection" | "composition-draft";
  readonly visualPoint: Readonly<{
    readonly blockKey: string;
    readonly offset: number;
    readonly affinity: "upstream" | "downstream";
  }>;
  readonly lexicalPoint: Readonly<{
    readonly key: string;
    readonly offset: number;
    readonly type: "text" | "element";
  }> | null;
  readonly inlineCaret: CanvasInlineCaretStop | null;
  readonly visual: Readonly<{
    readonly flowId: string;
    readonly targetId: string;
    readonly placementId: string;
  }>;
  readonly sceneRect: LayoutRect;
  readonly hostCssRect: LayoutRect;
  readonly clientCssRect: LayoutRect;
  readonly controlClientRect: LayoutRect;
}

interface CanvasCaretDebugTracker {
  publish(snapshot: CanvasCaretDebugSnapshot | null): void;
}

let nextCanvasCaretDebugSequence = 0;

function isCanvasCaretDebugEnabled(): boolean {
  return (globalThis as CaretDebugGlobal)[CARET_DEBUG_FLAG] === true;
}

/**
 * Track the final Accepted-Presentation caret without acquiring authority.
 * The flag is sampled once per Surface attach (null when off, so call sites
 * build no snapshot); clearing it later only silences the tracker. Repeated
 * blink/paint calls with identical snapshots are deliberately silent.
 */
export function attachCanvasCaretDebug(): CanvasCaretDebugTracker | null {
  if (!isCanvasCaretDebugEnabled()) return null;
  let previousSignature: string | null = null;
  return Object.freeze({
    publish(snapshot: CanvasCaretDebugSnapshot | null): void {
      if (!isCanvasCaretDebugEnabled()) {
        previousSignature = null;
        return;
      }
      if (snapshot === null) {
        if (previousSignature !== null) {
          previousSignature = null;
          logCanvasCaretDebug("position-cleared");
        }
        return;
      }
      const safeSnapshot = snapshotCanvasCaretDebug(snapshot);
      const signature = JSON.stringify(safeSnapshot);
      if (signature === previousSignature) return;
      previousSignature = signature;
      logCanvasCaretDebug("position-changed", safeSnapshot);
    },
  });
}

function logCanvasCaretDebug(
  event: "position-changed" | "position-cleared",
  details: Readonly<Record<string, unknown>> = Object.freeze({}),
): void {
  try {
    const now = globalThis.performance?.now?.();
    const payload = Object.freeze({
      sequence: ++nextCanvasCaretDebugSequence,
      ...(typeof now === "number" && Number.isFinite(now)
        ? { timeMs: debugNumber(now) }
        : {}),
      surface: "canvas" as const,
      event,
      ...details,
    });
    globalThis.console?.info(
      `${CARET_DEBUG_PREFIX} ${JSON.stringify(payload)}`,
    );
  } catch {
    // Diagnostics must never alter Surface presentation or input behavior.
  }
}

function snapshotCanvasCaretDebug(
  snapshot: CanvasCaretDebugSnapshot,
): Readonly<Record<string, unknown>> {
  return Object.freeze({
    focused: snapshot.focused,
    source: snapshot.source,
    visualPoint: Object.freeze({ ...snapshot.visualPoint }),
    lexicalPoint:
      snapshot.lexicalPoint === null
        ? null
        : Object.freeze({ ...snapshot.lexicalPoint }),
    inlineCaret:
      snapshot.inlineCaret === null
        ? null
        : Object.freeze({
            ownerKey: snapshot.inlineCaret.ownerKey,
            boundaryKey: snapshot.inlineCaret.boundaryKey,
            partId: snapshot.inlineCaret.partId,
            textLength: snapshot.inlineCaret.textLength,
            localOffset: snapshot.inlineCaret.localOffset,
            affinity: snapshot.inlineCaret.affinity,
            action: snapshot.inlineCaret.action,
          }),
    visual: Object.freeze({ ...snapshot.visual }),
    geometry: Object.freeze({
      scene: debugRect(snapshot.sceneRect),
      hostCss: debugRect(snapshot.hostCssRect),
      clientCss: debugRect(snapshot.clientCssRect),
      controlClient: debugRect(snapshot.controlClientRect),
    }),
  });
}

function debugRect(rect: LayoutRect): Readonly<Record<string, number | null>> {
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
