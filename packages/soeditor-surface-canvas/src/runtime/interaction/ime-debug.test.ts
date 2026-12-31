import { afterEach, describe, expect, it, vi } from "vitest";

import { attachCanvasImeDebug } from "./ime-debug.js";

const debugGlobal = globalThis as typeof globalThis & {
  __SOEDITOR_CANVAS_IME_DEBUG__?: boolean;
};

afterEach(() => {
  delete debugGlobal.__SOEDITOR_CANVAS_IME_DEBUG__;
  vi.restoreAllMocks();
});

describe("Canvas IME diagnostics", () => {
  it("is absent unless explicitly enabled at attach time", () => {
    expect(attachCanvasImeDebug()).toBeNull();
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    debugGlobal.__SOEDITOR_CANVAS_IME_DEBUG__ = true;
    const log = attachCanvasImeDebug()!;
    delete debugGlobal.__SOEDITOR_CANVAS_IME_DEBUG__;

    log("fixture", { textLength: 3 });
    expect(info).not.toHaveBeenCalled();
  });

  it("writes one JSON line without changing behavior when console fails", () => {
    debugGlobal.__SOEDITOR_CANVAS_IME_DEBUG__ = true;
    const log = attachCanvasImeDebug()!;
    const info = vi
      .spyOn(console, "info")
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {
        throw new Error("diagnostic sink failed");
      });

    log("fixture", { textLength: 3, blockKey: "block" });
    expect(info).toHaveBeenCalledOnce();
    const line = String(info.mock.calls[0]?.[0]);
    expect(line.startsWith("[soeditor:canvas-ime] ")).toBe(true);
    expect(JSON.parse(line.slice(line.indexOf("{")!))).toMatchObject({
      event: "fixture",
      textLength: 3,
      blockKey: "block",
    });

    expect(() => log("fixture-after-failure", { textLength: 0 })).not.toThrow();
  });
});
