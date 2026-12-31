import { afterEach, describe, expect, it, vi } from "vitest";

import type { CanvasScenePlacementAddress } from "@soeditor/render-kernel";
import type { CanvasPresentationFrame } from "../presentation/presentation-frame.js";
import {
  createCanvasTextInputGeometrySnapshot,
  type CanvasAcceptedTextInsertionAnchor,
} from "../presentation/text-input-geometry.js";
import { attachCanvasImeDebug } from "./ime-debug.js";
import { createCanvasTextareaTextInput } from "./textarea-text-input.js";

const debugGlobal = globalThis as typeof globalThis & {
  __SOEDITOR_CANVAS_IME_DEBUG__?: boolean;
};

afterEach(() => {
  delete debugGlobal.__SOEDITOR_CANVAS_IME_DEBUG__;
  vi.restoreAllMocks();
});

describe("Canvas textarea text-input backend", () => {
  it("publishes the complete zoomed SkParagraph caret line box", () => {
    const host = document.createElement("div");
    const backend = createCanvasTextareaTextInput(document);
    host.append(...backend.ownedNodes);
    document.body.append(host);

    const anchor = Object.freeze({
      authority: Object.freeze({}) as CanvasPresentationFrame,
      source: "formal-selection",
      blockKey: "text",
      offset: 2,
      affinity: "downstream",
      flowId: "flow",
      placementAddress: Object.freeze({}) as CanvasScenePlacementAddress,
      sceneCaretRect: Object.freeze({
        x: 12,
        y: 34,
        width: 1,
        height: 24,
      }),
    }) satisfies CanvasAcceptedTextInsertionAnchor;

    backend.updateGeometry(
      createCanvasTextInputGeometrySnapshot(host, anchor, 1.5),
    );

    const textarea = backend.focusTarget as HTMLTextAreaElement;
    expect(textarea.style.left).toBe("18px");
    expect(textarea.style.top).toBe("51px");
    expect(textarea.style.width).toBe("1.5px");
    expect(textarea.style.height).toBe("36px");
    expect(textarea.style.lineHeight).toBe("36px");
    expect(textarea.style.boxSizing).toBe("border-box");
    expect(textarea.style.padding).toBe("0px");
    expect(textarea.style.borderWidth).toBe("0px");
    expect(textarea.style.margin).toBe("0px");
    expect(textarea.style.overflow).toBe("hidden");
    expect(textarea.dataset.soeditorTextInputGeometry).toBe("accepted");

    backend.updateGeometry(null);
    expect(textarea.style.left).toBe("0px");
    expect(textarea.style.top).toBe("0px");
    expect(textarea.style.width).toBe("1px");
    expect(textarea.style.height).toBe("1px");
    expect(textarea.dataset.soeditorTextInputGeometry).toBeUndefined();

    backend.dispose();
    host.remove();
  });

  it("logs native event shape and lengths without logging composition text", () => {
    debugGlobal.__SOEDITOR_CANVAS_IME_DEBUG__ = true;
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const backend = createCanvasTextareaTextInput(
      document,
      attachCanvasImeDebug(),
    );
    document.body.append(...backend.ownedNodes);
    const handlers = {
      beforeInput: vi.fn(),
      input: vi.fn(),
      compositionStart: vi.fn(),
      compositionUpdate: vi.fn(),
      compositionEnd: vi.fn(),
      copy: vi.fn(),
      cut: vi.fn(),
      paste: vi.fn(),
    };
    backend.bind(handlers);
    const textarea = backend.focusTarget as HTMLTextAreaElement;
    const privatePreedit = "private-preedit";
    textarea.value = privatePreedit;
    const event = new CompositionEvent("compositionupdate");
    Object.defineProperty(event, "data", { value: privatePreedit });

    textarea.dispatchEvent(event);

    expect(handlers.compositionUpdate).toHaveBeenCalledOnce();
    expect(info).toHaveBeenCalledTimes(2);
    const lines = info.mock.calls.map((call) => String(call[0]));
    expect(lines.join("\n")).not.toContain(privatePreedit);
    expect(JSON.parse(lines[0]!.slice(lines[0]!.indexOf("{")))).toMatchObject({
      event: "native.compositionupdate",
      dataKind: "string",
      dataLength: privatePreedit.length,
      bufferLengthBefore: privatePreedit.length,
      usedBufferFallback: false,
    });
    expect(JSON.parse(lines[1]!.slice(lines[1]!.indexOf("{")))).toMatchObject({
      event: "native.compositionupdate-handled",
      bufferLengthAfter: privatePreedit.length,
    });

    backend.dispose();
  });

  it("uses the complete native buffer for composing input data", () => {
    debugGlobal.__SOEDITOR_CANVAS_IME_DEBUG__ = true;
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const backend = createCanvasTextareaTextInput(
      document,
      attachCanvasImeDebug(),
    );
    document.body.append(...backend.ownedNodes);
    const handlers = {
      beforeInput: vi.fn(),
      input: vi.fn(),
      compositionStart: vi.fn(),
      compositionUpdate: vi.fn(),
      compositionEnd: vi.fn(),
      copy: vi.fn(),
      cut: vi.fn(),
      paste: vi.fn(),
    };
    backend.bind(handlers);
    const textarea = backend.focusTarget as HTMLTextAreaElement;
    textarea.value = "complete-preedit";

    textarea.dispatchEvent(
      new InputEvent("beforeinput", {
        inputType: "insertCompositionText",
        data: "",
        isComposing: true,
      }),
    );
    textarea.dispatchEvent(
      new InputEvent("input", {
        inputType: "insertCompositionText",
        data: "",
        isComposing: true,
      }),
    );

    expect(handlers.beforeInput).toHaveBeenCalledWith(
      expect.objectContaining({ data: "", text: "" }),
    );
    expect(handlers.input).toHaveBeenCalledWith(
      expect.objectContaining({ data: "", text: "complete-preedit" }),
    );
    const lines = info.mock.calls.map((call) => String(call[0]));
    expect(lines.join("\n")).not.toContain("complete-preedit");
    const inputLine = lines.find((line) =>
      line.includes('"event":"native.input"'),
    );
    expect(inputLine).toBeDefined();
    expect(JSON.parse(inputLine!.slice(inputLine!.indexOf("{")))).toMatchObject(
      {
        normalizedTextSource: "native-buffer",
        normalizedTextLength: "complete-preedit".length,
        dataLength: 0,
        bufferLengthBefore: "complete-preedit".length,
      },
    );

    backend.dispose();
  });

  it("keeps normal input event data authoritative over the proxy buffer", () => {
    const backend = createCanvasTextareaTextInput(document);
    document.body.append(...backend.ownedNodes);
    const input = vi.fn();
    backend.bind({
      beforeInput: vi.fn(),
      input,
      compositionStart: vi.fn(),
      compositionUpdate: vi.fn(),
      compositionEnd: vi.fn(),
      copy: vi.fn(),
      cut: vi.fn(),
      paste: vi.fn(),
    });
    const textarea = backend.focusTarget as HTMLTextAreaElement;
    textarea.value = "stale-proxy-value";

    textarea.dispatchEvent(
      new InputEvent("input", {
        inputType: "insertText",
        data: "x",
        isComposing: false,
      }),
    );

    expect(input).toHaveBeenCalledWith(
      expect.objectContaining({ data: "x", text: "x" }),
    );

    backend.dispose();
  });
});
