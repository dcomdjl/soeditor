import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $isParagraphNode,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createTestEditor } from "@soeditor/testing";
import {
  $createPageSectionNode,
  $getPageHeader,
  $isPageSectionNode,
  PagesExtension,
} from "@soeditor/pages";

import { RulerExtension } from "../extension.js";
import { $setRulerBlockFormat } from "../model/block-format.js";
import { createRulerController } from "../plugins/ruler/controller.js";

afterEach(() => vi.restoreAllMocks());

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("@soeditor/ruler framework-agnostic controller", () => {
  it("supports create -> mount -> unmount -> remount -> dispose lifecycle without DOM", () => {
    const editor = createTestEditor(RulerExtension, PagesExtension);
    try {
      const registerSpy = vi.spyOn(editor, "registerUpdateListener");
      const controller = createRulerController(editor, {
        surfaceMode: "dom",
        unit: "point",
      });

      // Creating the controller must not attach editor listeners.
      expect(registerSpy).not.toHaveBeenCalled();
      expect(controller.getState().mounted).toBe(false);
      expect(controller.getState().disposed).toBe(false);

      const initialRef = controller.getState();
      expect(controller.getState()).toBe(initialRef);

      const listener = vi.fn();
      const unsubscribe = controller.subscribe(listener);

      const unmountFirst = controller.mount();
      expect(controller.getState().mounted).toBe(true);
      expect(listener).toHaveBeenCalledTimes(1);

      // Duplicate mount while mounted must throw.
      expect(() => controller.mount()).toThrow(/already mounted/u);

      // Unmount and verify remount works cleanly (StrictMode safe).
      unmountFirst();
      expect(controller.getState().mounted).toBe(false);
      expect(listener).toHaveBeenCalledTimes(2);

      const unmountSecond = controller.mount();
      expect(controller.getState().mounted).toBe(true);

      // Stale cleanup from an earlier mount must not unmount the new mount.
      unmountFirst();
      expect(controller.getState().mounted).toBe(true);

      // Idempotent terminal dispose.
      controller.dispose();
      expect(controller.getState().disposed).toBe(true);
      expect(controller.getState().mounted).toBe(false);
      const notifyCountAtDispose = listener.mock.calls.length;
      controller.dispose();
      expect(listener).toHaveBeenCalledTimes(notifyCountAtDispose);

      // Stale cleanup after dispose is a no-op; subsequent mount/setViewOptions fail.
      unmountSecond();
      expect(() => controller.mount()).toThrow(/disposed/u);
      expect(() => controller.setViewOptions({ zoom: 125 })).toThrow(
        /disposed/u,
      );
      expect(controller.beginDrag("paragraph-start", 0, 400)).toEqual({
        status: "cancelled",
        handle: "paragraph-start",
        reason: "disposed",
      });
      unsubscribe();
    } finally {
      editor.dispose();
    }
  });

  it("rolls back partial subscriptions when editable registration fails during mount", () => {
    const editor = createTestEditor(RulerExtension, PagesExtension);
    try {
      const unregisterUpdate = vi.fn();
      vi.spyOn(editor, "registerUpdateListener").mockReturnValueOnce(
        unregisterUpdate,
      );
      vi.spyOn(editor, "registerEditableListener").mockImplementationOnce(
        () => {
          throw new Error("editable listener unavailable");
        },
      );
      const controller = createRulerController(editor);
      expect(() => controller.mount()).toThrow("editable listener unavailable");
      expect(unregisterUpdate).toHaveBeenCalledOnce();
      expect(controller.getState().mounted).toBe(false);

      // Controller remains reusable after rollback.
      const unmount = controller.mount();
      expect(controller.getState().mounted).toBe(true);
      unmount();
      controller.dispose();
    } finally {
      editor.dispose();
    }
  });

  it("implements Google Docs paragraph indents on DOM and gates first-line on Canvas", async () => {
    const editor = createTestEditor(RulerExtension, PagesExtension);
    try {
      editor.update(
        () => {
          const section = $createPageSectionNode({
            format: {
              size: { width: 500, height: 700 },
              margins: { top: 60, right: 50, bottom: 60, left: 50 },
              headerDistance: 20,
              footerDistance: 20,
            },
            columns: { count: 2, gap: 20 },
          });
          const paragraph = section.getFirstChild();
          if (!$isParagraphNode(paragraph)) {
            throw new Error("expected body paragraph");
          }
          paragraph.append($createTextNode("Google Docs ruler"));
          $getRoot().clear().append(section);
          paragraph.selectStart();
        },
        { discrete: true },
      );

      const controller = createRulerController(editor, {
        surfaceMode: "dom",
        unit: "point",
      });
      const unmount = controller.mount();
      try {
        const vm = controller.getState().viewModel;
        // 5 Google Docs horizontal controls
        expect(vm.horizontal.handles.map((h) => h.id)).toEqual([
          "page-margin-left",
          "paragraph-first-line",
          "paragraph-start",
          "paragraph-end",
          "page-margin-right",
        ]);
        // Multi-column gutter segments derived directly from Pages columns
        expect(vm.horizontal.segments.map((s) => s.kind)).toEqual([
          "margin-start",
          "column",
          "gutter",
          "column",
          "margin-end",
        ]);
        // DOM vertical ruler is hidden
        expect(vm.vertical.visible).toBe(false);

        // Drag first-line indent bar right (+24px) on DOM
        expect(controller.beginDrag("paragraph-first-line", 100, 500)).toEqual({
          status: "started",
          handle: "paragraph-first-line",
        });
        controller.updateDrag(124, { fine: true });
        expect(controller.getState().viewModel.guide).toMatchObject({
          axis: "horizontal",
          handle: "paragraph-first-line",
        });
        expect(controller.commitDrag(124, { fine: true })).toEqual({
          status: "committed",
          handle: "paragraph-first-line",
        });
        await flushMicrotasks();
        expect(controller.getState().snapshot.block?.firstLineIndent).toBe(24);
        expect(controller.getState().snapshot.block?.startIndent).toBe(0);

        // Drag left-indent triangle right (+16px): moves startIndent AND keeps
        // firstLineIndent relative offset intact (Google Docs coupled move).
        expect(controller.beginDrag("paragraph-start", 100, 500)).toEqual({
          status: "started",
          handle: "paragraph-start",
        });
        expect(controller.commitDrag(116, { fine: true })).toEqual({
          status: "committed",
          handle: "paragraph-start",
        });
        await flushMicrotasks();
        expect(controller.getState().snapshot.block?.startIndent).toBe(16);
        expect(controller.getState().snapshot.block?.firstLineIndent).toBe(24);

        // Drag first-line bar left of startIndent -> hanging indent (-16px)
        expect(controller.beginDrag("paragraph-first-line", 140, 500)).toEqual({
          status: "started",
          handle: "paragraph-first-line",
        });
        expect(controller.commitDrag(100, { fine: true })).toEqual({
          status: "committed",
          handle: "paragraph-first-line",
        });
        await flushMicrotasks();
        expect(controller.getState().snapshot.block?.startIndent).toBe(16);
        expect(controller.getState().snapshot.block?.firstLineIndent).toBe(-16);

        // Step right-indent triangle left (increase endIndent)
        expect(
          controller.stepHandle("paragraph-end", "decrease", { fine: false }),
        ).toEqual({ status: "committed", handle: "paragraph-end" });
        await flushMicrotasks();
        expect(controller.getState().snapshot.block?.endIndent).toBe(8);

        // Switch to Canvas: first-line is honestly marked unsupported, while
        // startIndent, endIndent and vertical ruler are active.
        controller.setViewOptions({ surfaceMode: "canvas" });
        const canvasVm = controller.getState().viewModel;
        expect(canvasVm.vertical.visible).toBe(true);
        const firstLine = canvasVm.horizontal.handles.find(
          (h) => h.id === "paragraph-first-line",
        )!;
        const endHandle = canvasVm.horizontal.handles.find(
          (h) => h.id === "paragraph-end",
        )!;
        expect(firstLine.unsupported).toBe(true);
        expect(firstLine.disabled).toBe(true);
        expect(endHandle.unsupported).toBe(false);
        expect(endHandle.disabled).toBe(false);

        expect(controller.beginDrag("paragraph-first-line", 100, 500)).toEqual({
          status: "unsupported",
          handle: "paragraph-first-line",
          reason: "surface-unsupported",
        });
        expect(
          controller.stepHandle("paragraph-end", "decrease", { fine: false }),
        ).toEqual({ status: "committed", handle: "paragraph-end" });
        await flushMicrotasks();
        expect(controller.getState().snapshot.block?.endIndent).toBe(16);
      } finally {
        unmount();
        controller.dispose();
      }
    } finally {
      editor.dispose();
    }
  });

  it("cancels active drag on external snapshot mutation, click-noop, and readonly transitions", () => {
    const editor = createTestEditor(RulerExtension, PagesExtension);
    try {
      editor.update(
        () => {
          const section = $createPageSectionNode();
          const paragraph = section.getFirstChild();
          if (!$isParagraphNode(paragraph)) throw new Error("expected block");
          paragraph.append($createTextNode("Concurrent safety"));
          $setRulerBlockFormat(paragraph, { startIndent: 13 });
          $getRoot().clear().append(section);
          paragraph.selectStart();
        },
        { discrete: true },
      );

      const controller = createRulerController(editor, {
        surfaceMode: "dom",
        unit: "centimeter",
      });
      const unmount = controller.mount();
      try {
        // Click without moving must be noop and preserve off-grid value 13.
        expect(controller.beginDrag("paragraph-start", 120, 600)).toEqual({
          status: "started",
          handle: "paragraph-start",
        });
        expect(controller.commitDrag(120)).toEqual({
          status: "noop",
          handle: "paragraph-start",
        });
        expect(controller.getState().snapshot.block?.startIndent).toBe(13);

        // Concurrent external update during drag cancels gesture cleanly.
        expect(controller.beginDrag("paragraph-start", 120, 600)).toEqual({
          status: "started",
          handle: "paragraph-start",
        });
        controller.updateDrag(180);
        expect(controller.getState().activeGesture).not.toBeNull();

        editor.update(
          () => {
            const section = $getRoot().getFirstChild();
            if (!$isPageSectionNode(section))
              throw new Error("expected section");
            const second = $createParagraphNode().append(
              $createTextNode("Second"),
            );
            section.append(second);
            second.selectStart();
          },
          { discrete: true },
        );
        expect(controller.getState().activeGesture).toBeNull();
        expect(controller.commitDrag(200)).toEqual({ status: "noop" });

        // Readonly rejects drag and keyboard step with explicit status.
        editor.setEditable(false);
        expect(controller.beginDrag("paragraph-start", 100, 600)).toEqual({
          status: "readonly",
          handle: "paragraph-start",
          reason: "editor-readonly",
        });
        expect(controller.stepHandle("paragraph-start", "increase")).toEqual({
          status: "readonly",
          handle: "paragraph-start",
          reason: "editor-readonly",
        });
        editor.setEditable(true);

        // Header region reveals header-distance handle on vertical ruler.
        controller.setViewOptions({ surfaceMode: "canvas" });
        editor.update(
          () => {
            const section = $getRoot().getFirstChild();
            if (!$isPageSectionNode(section))
              throw new Error("expected section");
            $getPageHeader(section)?.getFirstChild()?.selectStart();
          },
          { discrete: true },
        );
        const headerHandle = controller
          .getState()
          .viewModel.vertical.handles.find((h) => h.id === "header-distance")!;
        expect(headerHandle.hidden).toBe(false);
      } finally {
        unmount();
        controller.dispose();
      }
    } finally {
      editor.dispose();
    }
  });
});
