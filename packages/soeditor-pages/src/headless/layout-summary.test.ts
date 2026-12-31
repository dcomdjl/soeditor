// @vitest-environment happy-dom

import {
  $createTextNode,
  $getRoot,
  $isElementNode,
  type LexicalEditor,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createEditor } from "@soeditor/core";
import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";
import {
  attachTestSurface,
  createCanvasContextRecorder,
} from "@soeditor/testing";

import { PagesExtension } from "../extension.js";
import {
  createPagesLayoutSummaryLifecycle,
  getPagesLayoutSummary,
  getPagesSectionRegionMetrics,
  registerPagesLayoutSummaryListener,
  type PagesLayoutSummary,
} from "./layout-summary.js";
import { $createPageSectionNode } from "../document/page-section-node.js";
import {
  composePagesDocumentForTest,
  createFlow,
  formatWithBodyHeight,
} from "../tests/support/pages-composition-fixtures.js";

type TestEditor = ReturnType<typeof createEditor>;

describe("Pages accepted layout summary", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("publishes an immutable Pages-owned summary without exposing the Core artifact", async () => {
    installCanvas2d(cleanups);
    const editor = createPagedEditor(cleanups);
    const throwingListener = vi.fn(() => {
      throw new Error("consumer observer failed");
    });
    const observed: Array<PagesLayoutSummary | null> = [];
    cleanups.push(
      registerPagesLayoutSummaryListener(editor, throwingListener),
      registerPagesLayoutSummaryListener(editor, (summary) => {
        observed.push(summary);
      }),
    );

    expect(getPagesLayoutSummary(editor)).toBeNull();
    const surface = attachPagedCanvas(editor, cleanups);
    await surface.ready;
    await Promise.resolve();

    const summary = getPagesLayoutSummary(editor);
    expect(summary).not.toBeNull();
    expect(Object.keys(summary!).sort()).toEqual([
      "pageCount",
      "pages",
      "paginationStats",
      "sectionRegionMetrics",
      "visualPageStats",
    ]);
    expect(summary).toMatchObject({
      pageCount: 1,
      visualPageStats: {
        totalPages: 1,
        reusedPages: 0,
        rebuiltPages: 1,
        fieldIndexScannedPages: 0,
      },
    });
    expect(summary?.paginationStats).toHaveLength(1);
    expect(summary?.sectionRegionMetrics).toEqual([
      {
        sectionKey: expect.any(String),
        headerHeight: expect.any(Number),
        footerHeight: expect.any(Number),
        bodyTop: expect.any(Number),
        bodyBottom: expect.any(Number),
      },
    ]);
    const sectionKey = summary!.sectionRegionMetrics[0]!.sectionKey;
    expect(getPagesSectionRegionMetrics(editor, sectionKey)).toEqual(
      summary!.sectionRegionMetrics[0],
    );
    expect(getPagesSectionRegionMetrics(editor, "missing-section")).toBeNull();
    expect(Object.isFrozen(summary)).toBe(true);
    expect(Object.isFrozen(summary?.sectionRegionMetrics)).toBe(true);
    expect(Object.isFrozen(summary?.sectionRegionMetrics[0])).toBe(true);
    expect(Object.isFrozen(summary?.paginationStats)).toBe(true);
    expect(Object.isFrozen(summary?.paginationStats[0])).toBe(true);
    expect(Object.isFrozen(summary?.visualPageStats)).toBe(true);
    expect(throwingListener).toHaveBeenCalledTimes(1);
    expect(observed).toEqual([summary]);
    expect(surface.getDiagnostics()).toEqual([]);

    surface.dispose();
    await surface.closed;
    await Promise.resolve();

    expect(getPagesLayoutSummary(editor)).toBeNull();
    expect(observed).toEqual([summary, null]);
  });

  it("clears the accepted summary and subscribers when the extension disposes", async () => {
    installCanvas2d(cleanups);
    const editor = createPagedEditor(cleanups);
    const observed: Array<PagesLayoutSummary | null> = [];
    const unregister = registerPagesLayoutSummaryListener(editor, (summary) => {
      observed.push(summary);
    });
    const surface = attachPagedCanvas(editor, cleanups);
    await surface.ready;
    await Promise.resolve();
    expect(getPagesLayoutSummary(editor)?.pageCount).toBe(1);

    editor.dispose();
    await surface.closed;
    await Promise.resolve();

    expect(getPagesLayoutSummary(editor)).toBeNull();
    expect(observed.at(-1)).toBeNull();
    expect(() => unregister()).not.toThrow();
  });

  it("validates the public listener contract", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());

    expect(() =>
      registerPagesLayoutSummaryListener(editor, null as never),
    ).toThrow(/listener must be a function/i);
  });

  it("publishes section-wide maxima across every persisted page template", () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const lifecycle = createPagesLayoutSummaryLifecycle(editor);
    cleanups.push(() => lifecycle.dispose());
    const format = formatWithBodyHeight(120, 200);
    const artifact = composePagesDocumentForTest(
      [
        {
          key: "section",
          format,
          bodyFlowId: "body",
          templates: new Map([
            ["default", { headerFlowId: "header", footerFlowId: "footer" }],
            [
              "first-page",
              {
                headerFlowId: "first-header",
                footerFlowId: "first-footer",
              },
            ],
            [
              "even-page",
              {
                headerFlowId: "even-header",
                footerFlowId: "even-footer",
              },
            ],
          ]),
        },
      ],
      [
        createFlow("body", "body-story", ["body"], 160),
        createFlow("header", "header-story", ["default header"], 160),
        createFlow("footer", "footer-story", ["default footer"], 160),
        createFlow(
          "first-header",
          "first-header-story",
          ["first 1", "first 2", "first 3"],
          160,
        ),
        createFlow("first-footer", "first-footer-story", ["first footer"], 160),
        createFlow("even-header", "even-header-story", ["even header"], 160),
        createFlow(
          "even-footer",
          "even-footer-story",
          ["even 1", "even 2", "even 3", "even 4"],
          160,
        ),
      ],
      { viewportWidth: 240 },
    );
    const section = artifact.sectionArtifacts.get("section")!;
    const defaultTemplate = section.templateFlows.get("default")!;
    const expectedHeaderHeight = Math.max(
      ...[...section.templateFlows.values()].map(
        (template) => template.headerHeight,
      ),
    );
    const expectedFooterHeight = Math.max(
      ...[...section.templateFlows.values()].map(
        (template) => template.footerHeight,
      ),
    );
    expect(expectedHeaderHeight).toBeGreaterThan(defaultTemplate.headerHeight);
    expect(expectedFooterHeight).toBeGreaterThan(defaultTemplate.footerHeight);

    lifecycle.onAcceptedArtifact(artifact);

    expect(getPagesSectionRegionMetrics(editor, "section")).toEqual({
      sectionKey: "section",
      bodyTop: artifact.sectionArtifacts
        .get("section")!
        .regionLayouts.get("default")!.bodyTop,
      bodyBottom: artifact.sectionArtifacts
        .get("section")!
        .regionLayouts.get("default")!.bodyBottom,
      headerHeight: expectedHeaderHeight,
      footerHeight: expectedFooterHeight,
    });
  });
});

function createPagedEditor(cleanups: Array<() => void>): TestEditor {
  const editor = createEditor({
    extensions: [CanvasSurfaceExtension, PagesExtension],
  });
  cleanups.push(() => editor.dispose());
  editor.update(
    () => {
      const page = $createPageSectionNode({
        format: {
          size: { width: 320, height: 320 },
          margins: { top: 60, right: 20, bottom: 60, left: 20 },
          headerDistance: 20,
          footerDistance: 20,
        },
      });
      const paragraph = page.getFirstChild();
      if (!$isElementNode(paragraph)) {
        throw new Error("expected canonical PageSectionNode body paragraph");
      }
      paragraph.append($createTextNode("accepted layout"));
      $getRoot().clear().append(page);
    },
    { discrete: true },
  );
  return editor;
}

function attachPagedCanvas(editor: LexicalEditor, cleanups: Array<() => void>) {
  const container = document.createElement("div");
  Object.defineProperty(container, "clientWidth", { value: 640 });
  Object.defineProperty(container, "clientHeight", { value: 480 });
  document.body.appendChild(container);
  const surface = attachTestSurface(editor, {
    mode: "canvas",
    container,
    options: {
      width: 640,
      height: 480,
    },
  });
  cleanups.push(() => surface.dispose());
  return surface;
}

function installCanvas2d(cleanups: Array<() => void>): void {
  const original = HTMLCanvasElement.prototype.getContext;
  const recorder = createCanvasContextRecorder();
  HTMLCanvasElement.prototype.getContext = function getContext(
    this: HTMLCanvasElement,
    id: string,
  ) {
    return id === "2d"
      ? (recorder.context as unknown as CanvasRenderingContext2D)
      : null;
  } as typeof HTMLCanvasElement.prototype.getContext;
  cleanups.push(() => {
    HTMLCanvasElement.prototype.getContext = original;
  });
}
