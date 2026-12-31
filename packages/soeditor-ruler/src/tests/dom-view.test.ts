// @vitest-environment happy-dom

import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $isParagraphNode,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";

const pagesCanvasMetrics = vi.hoisted(() => ({
  available: false,
  headerHeight: 0,
  footerHeight: 0,
  listeners: new Set<() => void>(),
  emit() {
    for (const listener of [...this.listeners]) {
      listener();
    }
  },
}));

vi.mock("@soeditor/pages", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@soeditor/pages")>();
  return {
    ...actual,
    getPagesSectionRegionMetrics(_editor: unknown, sectionKey: string) {
      return pagesCanvasMetrics.available
        ? Object.freeze({
            sectionKey,
            headerHeight: pagesCanvasMetrics.headerHeight,
            footerHeight: pagesCanvasMetrics.footerHeight,
          })
        : null;
    },
    registerPagesLayoutSummaryListener(_editor: unknown, listener: () => void) {
      pagesCanvasMetrics.listeners.add(listener);
      return () => {
        pagesCanvasMetrics.listeners.delete(listener);
      };
    },
  };
});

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
import { mountRulerView } from "../ui/dom/view.js";

const roots: HTMLElement[] = [];

afterEach(() => {
  pagesCanvasMetrics.available = false;
  pagesCanvasMetrics.headerHeight = 0;
  pagesCanvasMetrics.footerHeight = 0;
  pagesCanvasMetrics.listeners.clear();
  for (const root of roots.splice(0)) {
    root.remove();
  }
});

describe("@soeditor/ruler native DOM view", () => {
  it("renders Google Docs 5 horizontal handles, 3-tier ticks, and column gutters", () => {
    const editor = createTestEditor(RulerExtension, PagesExtension);
    const { stage, horizontalRoot, verticalRoot } = connectedRoots();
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
          const first = section.getFirstChild();
          if (!$isParagraphNode(first)) throw new Error("expected block");
          first.append($createTextNode("First"));
          $setRulerBlockFormat(first, {
            startIndent: 16,
            firstLineIndent: 12,
            endIndent: 8,
          });
          $getRoot().clear().append(section);
          first.selectStart();
        },
        { discrete: true },
      );

      const view = mountRulerView({
        editor,
        horizontalRoot,
        verticalRoot,
        layoutRoot: stage,
        surfaceMode: "dom",
        unit: "inch",
      });
      try {
        expect(
          [
            ...horizontalRoot.querySelectorAll<HTMLButtonElement>(
              "button[data-ruler-handle]",
            ),
          ].map((button) => button.dataset.rulerHandle),
        ).toEqual([
          "page-margin-left",
          "paragraph-first-line",
          "paragraph-start",
          "paragraph-end",
          "page-margin-right",
        ]);
        expect(
          horizontalRoot.querySelectorAll(".soeditor-ruler-segment-gutter"),
        ).toHaveLength(1);
        expect(
          horizontalRoot.querySelectorAll(".soeditor-ruler-segment-column"),
        ).toHaveLength(2);
        expect(
          horizontalRoot.querySelectorAll(
            '.soeditor-ruler-tick[data-level="half"]',
          ).length,
        ).toBeGreaterThan(0);
        expect(
          horizontalRoot.querySelectorAll(
            '.soeditor-ruler-tick[data-level="minor"]',
          ).length,
        ).toBeGreaterThan(0);
        expect(
          horizontalRoot.querySelector(
            '.soeditor-ruler-tick[data-ruler-origin="true"]',
          ),
        ).not.toBeNull();

        // Overlays mount inside layoutRoot (fullscreen-safe), never on document.body directly.
        expect(
          stage.querySelectorAll(".soeditor-ruler-drag-guide"),
        ).toHaveLength(2);
        expect(
          [...document.body.children].some((child) =>
            child.classList.contains("soeditor-ruler-drag-guide"),
          ),
        ).toBe(false);

        // DOM hides vertical ruler.
        expect(view.verticalElement?.hidden).toBe(true);

        // Switching to Canvas reveals vertical ruler and marks first-line unsupported.
        view.setViewOptions({ surfaceMode: "canvas" });
        expect(view.verticalElement?.hidden).toBe(false);
        const firstLine = handle(horizontalRoot, "paragraph-first-line");
        expect(firstLine.disabled).toBe(true);
        expect(firstLine.dataset.unsupported).toBe("true");
        expect(handle(horizontalRoot, "paragraph-end").disabled).toBe(false);
      } finally {
        view.dispose();
      }

      // Clean DOM teardown.
      expect(horizontalRoot.childNodes).toHaveLength(0);
      expect(verticalRoot.childNodes).toHaveLength(0);
      expect(stage.querySelector(".soeditor-ruler-drag-guide")).toBeNull();
    } finally {
      editor.dispose();
    }
  });

  it("composes with an externally owned controller without disposing it on view teardown", async () => {
    const editor = createTestEditor(RulerExtension, PagesExtension);
    const { stage, horizontalRoot } = connectedRoots();
    try {
      editor.update(
        () => {
          const section = $createPageSectionNode();
          const block = section.getFirstChild();
          if (!$isParagraphNode(block)) throw new Error("expected block");
          block.append($createTextNode("External controller"));
          $getRoot().clear().append(section);
          block.selectStart();
        },
        { discrete: true },
      );

      const controller = createRulerController(editor, {
        surfaceMode: "dom",
        unit: "point",
      });
      const unmountController = controller.mount();
      try {
        const view = mountRulerView({
          controller,
          horizontalRoot,
          layoutRoot: stage,
        });
        expect(view.controller).toBe(controller);

        // Keyboard edit on first-line indent bar commits through external controller.
        const firstLine = handle(horizontalRoot, "paragraph-first-line");
        firstLine.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
        );
        await flushMicrotasks();
        expect(controller.getState().snapshot.block?.firstLineIndent).toBe(8);

        // Disposing the view must NOT dispose or unmount the external controller.
        view.dispose();
        expect(controller.getState().disposed).toBe(false);
        expect(controller.getState().mounted).toBe(true);
      } finally {
        unmountController();
        controller.dispose();
      }
    } finally {
      editor.dispose();
    }
  });

  it("handles pointer drag preview/commit/cancel and header-distance visibility on Canvas", async () => {
    const editor = createTestEditor(RulerExtension, PagesExtension);
    const { stage, horizontalRoot, verticalRoot } = connectedRoots();
    pagesCanvasMetrics.available = true;
    pagesCanvasMetrics.headerHeight = 16;
    pagesCanvasMetrics.footerHeight = 16;
    try {
      editor.update(
        () => {
          const section = $createPageSectionNode({
            format: {
              size: { width: 400, height: 600 },
              margins: { top: 80, right: 40, bottom: 80, left: 40 },
              headerDistance: 20,
              footerDistance: 20,
            },
          });
          const block = section.getFirstChild();
          if (!$isParagraphNode(block)) throw new Error("expected block");
          block.append($createTextNode("Pointer drag"));
          $getRoot().clear().append(section);
          block.selectStart();
        },
        { discrete: true },
      );

      const view = mountRulerView({
        editor,
        horizontalRoot,
        verticalRoot,
        layoutRoot: stage,
        surfaceMode: "canvas",
        unit: "point",
      });
      try {
        const hTrack = horizontalRoot.querySelector<HTMLElement>(
          ".soeditor-ruler-horizontal-track",
        )!;
        vi.spyOn(hTrack, "getBoundingClientRect").mockReturnValue(
          new DOMRect(100, 0, 400, 24),
        );

        const endHandle = handle(horizontalRoot, "paragraph-end");
        const guide = stage.querySelector<HTMLElement>(
          ".soeditor-ruler-drag-guide-vertical",
        )!;

        // Drag paragraph-end left by 24px -> endIndent increases by 24px.
        endHandle.dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            cancelable: true,
            button: 0,
            isPrimary: true,
            pointerId: 1,
            clientX: 460,
          }),
        );
        expect(guide.hidden).toBe(false);
        window.dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            cancelable: true,
            pointerId: 1,
            clientX: 436,
            altKey: true,
          }),
        );
        expect(view.getState().snapshot.block?.endIndent).toBe(0);
        window.dispatchEvent(
          new PointerEvent("pointerup", {
            bubbles: true,
            cancelable: true,
            pointerId: 1,
            clientX: 436,
            altKey: true,
          }),
        );
        expect(guide.hidden).toBe(true);
        await flushMicrotasks();
        expect(view.getState().snapshot.block?.endIndent).toBe(24);

        // Escape cancels drag without committing.
        const startHandle = handle(horizontalRoot, "paragraph-start");
        startHandle.dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            cancelable: true,
            button: 0,
            isPrimary: true,
            pointerId: 2,
            clientX: 140,
          }),
        );
        window.dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            cancelable: true,
            pointerId: 2,
            clientX: 180,
            altKey: true,
          }),
        );
        window.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
        );
        expect(guide.hidden).toBe(true);
        expect(view.getState().snapshot.block?.startIndent).toBe(0);

        // Header-distance handle appears only when selection is in header.
        const headerHandle = handle(verticalRoot, "header-distance");
        expect(headerHandle.hidden).toBe(true);
        editor.update(
          () => {
            const section = $getRoot().getFirstChild();
            if (!$isPageSectionNode(section))
              throw new Error("expected section");
            const header = $getPageHeader(section)!;
            header.getFirstChild()?.selectStart();
          },
          { discrete: true },
        );
        expect(headerHandle.hidden).toBe(false);
        pagesCanvasMetrics.emit();
        headerHandle.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
        );
        await flushMicrotasks();
        expect(view.getState().snapshot.page?.format.headerDistance).toBe(28);
      } finally {
        view.dispose();
      }
    } finally {
      editor.dispose();
    }
  });

  it("validates mount roots and rolls back on duplicate or non-empty containers", () => {
    const editor = createTestEditor(RulerExtension, PagesExtension);
    const { stage, horizontalRoot } = connectedRoots();
    try {
      const disconnected = document.createElement("div");
      expect(() =>
        mountRulerView({ editor, horizontalRoot: disconnected }),
      ).toThrow(/connected/u);

      const nonEmpty = document.createElement("div");
      nonEmpty.append(document.createElement("span"));
      stage.append(nonEmpty);
      expect(() =>
        mountRulerView({ editor, horizontalRoot: nonEmpty }),
      ).toThrow(/empty/u);

      expect(() =>
        mountRulerView({
          editor,
          horizontalRoot,
          verticalRoot: horizontalRoot,
        }),
      ).toThrow(/distinct/u);
    } finally {
      editor.dispose();
    }
  });

  it("switches RTL physical positions cleanly", () => {
    const editor = createTestEditor(RulerExtension, PagesExtension);
    const { stage, horizontalRoot } = connectedRoots();
    try {
      editor.update(
        () => {
          const section = $createPageSectionNode({
            format: {
              size: { width: 400, height: 600 },
              margins: { top: 60, right: 40, bottom: 60, left: 40 },
              headerDistance: 20,
              footerDistance: 20,
            },
          });
          const block = $createParagraphNode().append($createTextNode("مرحبا"));
          block.setDirection("rtl");
          $setRulerBlockFormat(block, {
            startIndent: 40,
            firstLineIndent: 20,
            endIndent: 10,
          });
          section.clear().append(block);
          $getRoot().clear().append(section);
          block.selectStart();
        },
        { discrete: true },
      );

      const view = mountRulerView({
        editor,
        horizontalRoot,
        layoutRoot: stage,
        surfaceMode: "dom",
      });
      try {
        // RTL: start is on the right (360 - 40 = 320 -> 80%), first-line (360 - 60 = 300 -> 75%),
        // end is on the left (40 + 10 = 50 -> 12.5%).
        expect(handle(horizontalRoot, "paragraph-start").style.left).toBe(
          "80%",
        );
        expect(handle(horizontalRoot, "paragraph-first-line").style.left).toBe(
          "75%",
        );
        expect(handle(horizontalRoot, "paragraph-end").style.left).toBe(
          "12.5%",
        );
      } finally {
        view.dispose();
      }
    } finally {
      editor.dispose();
    }
  });
});

function connectedRoots() {
  const stage = document.createElement("div");
  const horizontalRoot = document.createElement("div");
  const verticalRoot = document.createElement("div");
  stage.append(horizontalRoot, verticalRoot);
  document.body.append(stage);
  roots.push(stage);
  return { stage, horizontalRoot, verticalRoot };
}

function handle(root: HTMLElement, id: string): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>(
    `button[data-ruler-handle="${id}"]`,
  );
  if (button === null) {
    throw new Error(`Missing ruler handle ${id}`);
  }
  return button;
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}
