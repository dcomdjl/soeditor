// @vitest-environment happy-dom

import { $createTextNode, $getRoot, $isParagraphNode } from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";

import { $createPageSectionNode, PagesExtension } from "@soeditor/pages";
import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";
import {
  attachTestSurface,
  createCanvasContextRecorder,
  createTestEditor,
} from "@soeditor/testing";

import { RulerExtension } from "../extension.js";
import { createRulerController } from "../plugins/ruler/controller.js";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("@soeditor/ruler Canvas composition safety", () => {
  it("cancels active drag and rejects ruler mutations while a Canvas IME draft is active", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      (() => createCanvasContextRecorder().context) as never,
    );
    const editor = createTestEditor(
      CanvasSurfaceExtension,
      PagesExtension,
      RulerExtension,
    );
    const container = document.createElement("div");
    Object.defineProperty(container, "clientWidth", { value: 600 });
    Object.defineProperty(container, "clientHeight", { value: 400 });
    document.body.append(container);

    editor.update(
      () => {
        const section = $createPageSectionNode();
        const paragraph = section.getFirstChild();
        if (!$isParagraphNode(paragraph)) throw new Error("expected block");
        paragraph.append($createTextNode("Composing safety"));
        $getRoot().clear().append(section);
        paragraph.selectStart();
      },
      { discrete: true },
    );

    const surface = attachTestSurface(editor, { mode: "canvas", container });
    const controller = createRulerController(editor, {
      surfaceMode: "canvas",
      unit: "point",
    });
    const unmount = controller.mount();
    try {
      await surface.ready;
      expect(controller.beginDrag("paragraph-start", 100, 600)).toEqual({
        status: "started",
        handle: "paragraph-start",
      });
      expect(controller.getState().activeGesture).not.toBeNull();

      const ime = container.querySelector("textarea")!;
      ime.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
      ime.dispatchEvent(
        new CompositionEvent("compositionupdate", { data: "ni" }),
      );

      expect(controller.getState().activeGesture).toBeNull();
      expect(controller.beginDrag("paragraph-start", 100, 600)).toEqual({
        status: "cancelled",
        handle: "paragraph-start",
        reason: "composing",
      });
      expect(controller.stepHandle("paragraph-start", "increase")).toEqual({
        status: "cancelled",
        handle: "paragraph-start",
        reason: "composing",
      });

      ime.dispatchEvent(new CompositionEvent("compositionend", { data: "" }));
      expect(controller.beginDrag("paragraph-start", 100, 600)).toEqual({
        status: "started",
        handle: "paragraph-start",
      });
    } finally {
      unmount();
      controller.dispose();
      surface.dispose();
      editor.dispose();
    }
  });
});
