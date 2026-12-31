const CANVAS_IME_DEBUG_PREFIX = "[soeditor:canvas-ime]";

let nextCanvasImeDebugSequence = 0;

type CanvasImeDebugGlobal = typeof globalThis & {
  readonly __SOEDITOR_CANVAS_IME_DEBUG__?: boolean;
};

export type CanvasImeDebugLog = (
  event: string,
  details?: Readonly<Record<string, unknown>>,
) => void;

function isCanvasImeDebugEnabled(): boolean {
  return (
    (globalThis as CanvasImeDebugGlobal).__SOEDITOR_CANVAS_IME_DEBUG__ === true
  );
}

/**
 * Explicitly enabled Canvas IME transaction diagnostics.
 *
 * The flag is sampled once per Surface attach: when it is off this returns
 * null and call sites (`imeDebug?.(...)`) build no payload at all. Clearing
 * the flag later only silences an already attached logger. Keep payloads
 * content-free: lengths, identities, decisions and geometry only.
 */
export function attachCanvasImeDebug(): CanvasImeDebugLog | null {
  return isCanvasImeDebugEnabled() ? logCanvasImeDebug : null;
}

function logCanvasImeDebug(
  event: string,
  details: Readonly<Record<string, unknown>> = {},
): void {
  if (!isCanvasImeDebugEnabled()) return;
  try {
    const now = globalThis.performance?.now?.();
    const payload = Object.freeze({
      sequence: ++nextCanvasImeDebugSequence,
      ...(typeof now === "number" && Number.isFinite(now)
        ? { timeMs: Math.round(now * 1000) / 1000 }
        : {}),
      surface: "canvas" as const,
      event,
      ...details,
    });
    globalThis.console?.info(
      `${CANVAS_IME_DEBUG_PREFIX} ${JSON.stringify(payload)}`,
    );
  } catch {
    // Diagnostics must never change editor, input or Surface behavior.
  }
}
