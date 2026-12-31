import { afterEach, describe, expect, it, vi } from "vitest";
import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";

import { createEditor } from "@soeditor/core";
import {
  attachDomCaretDebug,
  isDomCaretDebugEnabled,
  logDomCaretDebug,
} from "./caret-debug.js";
import { SOEDITOR_INLINE_CARET_BOUNDARY_INDICATOR_ATTRIBUTE } from "./inline-caret-protocol.js";

const debugGlobal = globalThis as typeof globalThis & {
  __SOEDITOR_CARET_DEBUG__?: boolean;
};

afterEach(() => {
  delete debugGlobal.__SOEDITOR_CARET_DEBUG__;
  document.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("DOM caret diagnostics", () => {
  it("is silent until explicitly enabled", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});

    expect(isDomCaretDebugEnabled()).toBe(false);
    logDomCaretDebug("position-changed", { logical: { offset: 1 } });

    expect(info).not.toHaveBeenCalled();
  });

  it("installs no listeners when diagnostics are disabled at attach time", () => {
    const editor = createEditor();
    const root = document.createElement("div");
    document.body.append(root);
    const documentListener = vi.spyOn(document, "addEventListener");
    const windowListener = vi.spyOn(window, "addEventListener");
    const rootListener = vi.spyOn(root, "addEventListener");
    const updateListener = vi.spyOn(editor, "registerUpdateListener");

    const lease = attachDomCaretDebug(editor, root);

    expect(documentListener).not.toHaveBeenCalled();
    expect(windowListener).not.toHaveBeenCalled();
    expect(rootListener).not.toHaveBeenCalled();
    expect(updateListener).not.toHaveBeenCalled();
    expect(() => lease.dispose()).not.toThrow();
    editor.dispose();
  });

  it("logs changed native caret geometry, deduplicates, and clears on dispose", async () => {
    debugGlobal.__SOEDITOR_CARET_DEBUG__ = true;
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const editor = createEditor();
    let textKey = "";
    editor.update(
      () => {
        const text = $createTextNode("abc");
        textKey = text.getKey();
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(1, 1);
      },
      { discrete: true },
    );

    const root = document.createElement("div");
    root.tabIndex = 0;
    const paragraph = document.createElement("p");
    const nativeText = document.createTextNode("abc");
    paragraph.append(nativeText);
    root.append(paragraph);
    document.body.append(root);
    root.focus();
    vi.spyOn(root, "getBoundingClientRect").mockReturnValue(
      domRect(0, 0, 320, 180),
    );
    let caretY = 24;
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockImplementation(() =>
      domRect(12, caretY, 0, 26.4),
    );
    const range = document.createRange();
    range.setStart(nativeText, 1);
    range.collapse(true);
    const nativeSelection = document.getSelection();
    nativeSelection?.removeAllRanges();
    nativeSelection?.addRange(range);

    const lease = attachDomCaretDebug(editor, root);
    await nextFrame();
    document.dispatchEvent(new Event("selectionchange"));
    await nextFrame();
    caretY = 24.493;
    document.dispatchEvent(new Event("selectionchange"));
    await nextFrame();
    document.dispatchEvent(new Event("selectionchange"));
    await nextFrame();
    lease.dispose();

    expect(info).toHaveBeenCalledTimes(3);
    const payloads = info.mock.calls.map(([line]) => parsePayload(line));
    expect(payloads[0]).toMatchObject({
      surface: "dom",
      event: "position-changed",
      source: "native-selection",
      logical: { key: textKey, offset: 1, type: "text" },
      geometry: {
        clientCss: { x: 12, y: 24, width: 0, height: 26.4 },
      },
    });
    expect(payloads[1]).toMatchObject({
      event: "position-changed",
      geometry: { clientCss: { y: 24.493 } },
    });
    expect(payloads[2]).toMatchObject({
      surface: "dom",
      event: "position-cleared",
    });

    editor.dispose();
  });

  it("does not change behavior when the diagnostic sink fails", () => {
    debugGlobal.__SOEDITOR_CARET_DEBUG__ = true;
    vi.spyOn(console, "info").mockImplementation(() => {
      throw new Error("diagnostic sink failed");
    });

    expect(() => logDomCaretDebug("position-cleared")).not.toThrow();
  });

  it("uses the Surface boundary indicator when native Range cannot represent the point", async () => {
    debugGlobal.__SOEDITOR_CARET_DEBUG__ = true;
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const editor = createEditor();
    editor.update(
      () => {
        const paragraph = $createParagraphNode();
        $getRoot().clear().append(paragraph);
        paragraph.select(0, 0);
      },
      { discrete: true },
    );
    const root = document.createElement("div");
    document.body.append(root);
    vi.spyOn(root, "getBoundingClientRect").mockReturnValue(
      domRect(0, 0, 320, 180),
    );
    const indicator = document.createElement("div");
    indicator.setAttribute(
      SOEDITOR_INLINE_CARET_BOUNDARY_INDICATOR_ATTRIBUTE,
      "",
    );
    document.body.append(indicator);
    vi.spyOn(indicator, "getBoundingClientRect").mockReturnValue(
      domRect(32, 48, 1, 26.4),
    );
    document.getSelection()?.removeAllRanges();

    const lease = attachDomCaretDebug(editor, root);
    await nextFrame();

    expect(parsePayload(info.mock.calls[0]?.[0])).toMatchObject({
      surface: "dom",
      event: "position-changed",
      source: "boundary-indicator",
      geometry: { clientCss: { x: 32, y: 48, width: 1, height: 26.4 } },
    });
    lease.dispose();
    editor.dispose();
  });
});

function domRect(x: number, y: number, width: number, height: number): DOMRect {
  return Object.freeze({
    x,
    y,
    width,
    height,
    top: y,
    right: x + width,
    bottom: y + height,
    left: x,
    toJSON: () => ({}),
  }) as DOMRect;
}

async function nextFrame(): Promise<void> {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

function parsePayload(value: unknown): Record<string, unknown> {
  const line = String(value);
  expect(line.startsWith("[soeditor:caret] ")).toBe(true);
  return JSON.parse(line.slice(line.indexOf("{")!)) as Record<string, unknown>;
}
