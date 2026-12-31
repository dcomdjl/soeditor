import { afterEach, describe, expect, it, vi } from "vitest";

import {
  attachCanvasCaretDebug,
  type CanvasCaretDebugSnapshot,
} from "./caret-debug.js";

const debugGlobal = globalThis as typeof globalThis & {
  __SOEDITOR_CARET_DEBUG__?: boolean;
};

afterEach(() => {
  delete debugGlobal.__SOEDITOR_CARET_DEBUG__;
  vi.restoreAllMocks();
});

describe("Canvas caret diagnostics", () => {
  it("is absent unless explicitly enabled at attach time", () => {
    expect(attachCanvasCaretDebug()).toBeNull();
  });

  it("logs only changed accepted geometry and one clear event", () => {
    debugGlobal.__SOEDITOR_CARET_DEBUG__ = true;
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const tracker = attachCanvasCaretDebug()!;
    const first = snapshot();

    tracker.publish(first);
    tracker.publish(first);
    tracker.publish({
      ...first,
      lexicalPoint: Object.freeze({
        key: "paragraph",
        offset: 1,
        type: "element" as const,
      }),
      inlineCaret: Object.freeze({
        ownerKey: "metadata",
        boundaryKey: "metadata",
        partId: "prefix",
        textLength: 3,
        localOffset: 3,
        affinity: "upstream" as const,
        action: "presentation-before" as const,
      }),
      clientCssRect: Object.freeze({
        ...first.clientCssRect,
        y: first.clientCssRect.y + 0.493,
      }),
    });
    tracker.publish(null);
    tracker.publish(null);

    expect(info).toHaveBeenCalledTimes(3);
    const payloads = info.mock.calls.map(([line]) => parsePayload(line));
    expect(payloads.map((payload) => payload.event)).toEqual([
      "position-changed",
      "position-changed",
      "position-cleared",
    ]);
    expect(payloads[0]).toMatchObject({
      surface: "canvas",
      source: "formal-selection",
      visualPoint: { blockKey: "block", offset: 3, affinity: "downstream" },
      lexicalPoint: { key: "text", offset: 3, type: "text" },
      inlineCaret: null,
      geometry: {
        clientCss: { x: 12, y: 24, width: 0, height: 26.4 },
      },
    });
    expect(payloads[1]).toMatchObject({
      lexicalPoint: { key: "paragraph", offset: 1, type: "element" },
      inlineCaret: {
        partId: "prefix",
        localOffset: 3,
        action: "presentation-before",
      },
      geometry: { clientCss: { y: 24.493 } },
    });
  });

  it("does not change behavior when the diagnostic sink fails", () => {
    debugGlobal.__SOEDITOR_CARET_DEBUG__ = true;
    vi.spyOn(console, "info").mockImplementation(() => {
      throw new Error("diagnostic sink failed");
    });

    const tracker = attachCanvasCaretDebug()!;
    expect(() => tracker.publish(snapshot())).not.toThrow();
  });
});

function snapshot(): CanvasCaretDebugSnapshot {
  return Object.freeze({
    focused: true,
    source: "formal-selection" as const,
    visualPoint: Object.freeze({
      blockKey: "block",
      offset: 3,
      affinity: "downstream" as const,
    }),
    lexicalPoint: Object.freeze({ key: "text", offset: 3, type: "text" }),
    inlineCaret: null,
    visual: Object.freeze({
      flowId: "flow",
      targetId: "target",
      placementId: "placement",
    }),
    sceneRect: Object.freeze({ x: 10, y: 20, width: 0, height: 26.4 }),
    hostCssRect: Object.freeze({ x: 10, y: 20, width: 0, height: 26.4 }),
    clientCssRect: Object.freeze({ x: 12, y: 24, width: 0, height: 26.4 }),
    controlClientRect: Object.freeze({
      x: 2,
      y: 4,
      width: 320,
      height: 180,
    }),
  });
}

function parsePayload(value: unknown): Record<string, unknown> {
  const line = String(value);
  expect(line.startsWith("[soeditor:caret] ")).toBe(true);
  return JSON.parse(line.slice(line.indexOf("{")!)) as Record<string, unknown>;
}
