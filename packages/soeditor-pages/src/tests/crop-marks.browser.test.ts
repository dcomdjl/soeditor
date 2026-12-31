import { $generateHtmlFromNodes } from "@lexical/html";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  configExtension,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";
import { createEditor } from "@soeditor/core";
import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";
import { attachDomSurface } from "@soeditor/surface-dom";
import {
  attachTestSurface,
  createDeterministicCanvasGraphicsProvider,
} from "@soeditor/testing";

import {
  $createPageSectionNode,
  $isPageSectionNode,
  DEFAULT_PAGES_VISUAL_THEME,
  PagesExtension,
} from "../index.js";
import { $createPageBreakNode } from "../pagination/page-break-node.js";
import "../styles.css";

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  document.body.replaceChildren();
});

function createFixture(enabled: boolean | undefined, canvas: boolean) {
  const editor = createEditor({
    extensions: [
      ...(canvas ? [CanvasSurfaceExtension] : []),
      configExtension(PagesExtension, {
        ...(enabled === undefined ? {} : { showCropMarks: enabled }),
        visualTheme: {
          ...DEFAULT_PAGES_VISUAL_THEME,
          pageShadow: null,
          cropMarks: { color: "#ff0000", width: 2, length: 12 },
        },
      }),
    ],
  });
  cleanups.push(() => editor.dispose());
  editor.update(
    () => {
      const section = $createPageSectionNode({
        format: {
          size: { width: 200, height: 200 },
          margins: { left: 40, right: 40, top: 40, bottom: 40 },
          headerDistance: 8,
          footerDistance: 8,
        },
      });
      section
        .clear()
        .append(
          $createParagraphNode().append($createTextNode("one")),
          $createPageBreakNode(),
          $createParagraphNode().append($createTextNode("two")),
        );
      $getRoot().clear().append(section);
    },
    { discrete: true },
  );
  return editor;
}

describe("Pages crop marks browser conformance", () => {
  it("renders pure-CSS unmanaged crop marks on DOM view when enabled and keeps HTML export clean", async () => {
    const editor = createFixture(true, false);
    const root = document.createElement("div");
    document.body.append(root);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(async () => {
      surface.dispose();
      await surface.closed;
    });
    await surface.ready;
    expect(root.querySelector("[data-soeditor-page]")).not.toBeNull();
    const cropMarks = root.querySelectorAll<HTMLElement>(
      ".soeditor-page-crop-mark",
    );
    expect(cropMarks).toHaveLength(4);
    expect(getComputedStyle(cropMarks[0]!).display).not.toBe("none");
    editor.getEditorState().read(() => {
      expect($generateHtmlFromNodes(editor)).not.toContain("crop-mark");
    });

    const hiddenEditor = createFixture(false, false);
    const hiddenRoot = document.createElement("div");
    document.body.append(hiddenRoot);
    const hiddenSurface = attachDomSurface(hiddenEditor, {
      mode: "dom",
      root: hiddenRoot,
    });
    cleanups.push(async () => {
      hiddenSurface.dispose();
      await hiddenSurface.closed;
    });
    await hiddenSurface.ready;
    const hiddenCropMarks = hiddenRoot.querySelectorAll<HTMLElement>(
      ".soeditor-page-crop-mark",
    );
    expect(hiddenCropMarks).toHaveLength(4);
    expect(getComputedStyle(hiddenCropMarks[0]!).display).toBe("none");
  });

  it.each([
    [undefined, 1],
    [false, 1],
    [true, 1],
    [true, 1.5],
  ] as const)(
    "paints every physical Canvas page with enabled=%s zoom=%s and clears old guides on margin updates",
    async (enabled, zoom) => {
      const editor = createFixture(enabled, true);
      const container = document.createElement("div");
      container.style.cssText = "width:400px;height:600px";
      document.body.append(container);
      const graphicsProvider = createDeterministicCanvasGraphicsProvider();
      cleanups.push(() => graphicsProvider.dispose());
      const surface = attachTestSurface(editor, {
        mode: "canvas",
        container,
        options: {
          width: 400,
          height: 600,
          zoom,
          padding: 0,
          graphicsProvider,
        },
      });
      cleanups.push(async () => {
        surface.dispose();
        await surface.closed;
      });
      await surface.ready;
      const targets = () => [
        ...container.querySelectorAll<HTMLCanvasElement>(
          '[data-soeditor-canvas-target-kind="page"]',
        ),
      ];
      await expect.poll(() => targets().length).toBe(2);
      for (const canvas of targets()) {
        await expect
          .poll(() => pixel(canvas, 30, 40))
          .toEqual(enabled !== false ? [255, 0, 0, 255] : [255, 255, 255, 255]);
        for (const [x, y] of [
          [40, 30],
          [30, 160],
          [40, 170],
          [170, 40],
          [160, 30],
          [170, 160],
          [160, 170],
        ]) {
          expect(pixel(canvas, x!, y!)).toEqual(
            enabled !== false ? [255, 0, 0, 255] : [255, 255, 255, 255],
          );
        }
      }
      editor.update(
        () => {
          const section = $getRoot().getFirstChild();
          if (!$isPageSectionNode(section)) throw new Error("missing section");
          section.setPageFormat({
            ...section.getPageFormat(),
            margins: { left: 60, right: 40, top: 40, bottom: 40 },
          });
        },
        { discrete: true },
      );
      for (const canvas of targets()) {
        await expect
          .poll(() => pixel(canvas, 30, 40))
          .toEqual([255, 255, 255, 255]);
        await expect
          .poll(() => pixel(canvas, 50, 40))
          .toEqual(enabled !== false ? [255, 0, 0, 255] : [255, 255, 255, 255]);
      }
      expect(surface.getDiagnostics()).toEqual([]);
    },
  );
});

function pixel(canvas: HTMLCanvasElement, x: number, y: number): number[] {
  return [
    ...canvas
      .getContext("2d")!
      .getImageData(
        Math.floor((x * canvas.width) / 200),
        Math.floor((y * canvas.height) / 200),
        1,
        1,
      ).data,
  ];
}
