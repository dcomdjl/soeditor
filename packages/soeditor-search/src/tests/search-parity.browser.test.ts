import robotoFontUrl from "@fontsource/roboto/files/roboto-latin-400-normal.woff?url";
import canvasKitWasmUrl from "canvaskit-wasm/bin/canvaskit.wasm?url";
import { configExtension } from "@lexical/extension";
import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import { createEditor } from "@soeditor/core";
import { attachCanvasSurface } from "@soeditor/surface-canvas";
import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";
import { attachDomSurface } from "@soeditor/surface-dom";
import {
  CANVAS_PARITY_ENVIRONMENT,
  CANVAS_PARITY_FONT_FAMILY,
  createCanvasKitParityGraphicsProviderForTest,
  createCanvasParityBrowserFixtureForTest,
  type CanvasParityBrowserFixture,
  type CanvasParityPixelData,
} from "@soeditor/testing";

import { getSearchOutput, SearchExtension } from "../extension.js";

const SURFACE_WIDTH = 360;
const SURFACE_HEIGHT = 96;
const MATCH_COLOR = Object.freeze({ red: 239, green: 68, blue: 68 });
const ACTIVE_COLOR = Object.freeze({ red: 34, green: 197, blue: 94 });
const cleanups: Array<() => void> = [];

afterEach(() => {
  const errors: unknown[] = [];
  while (cleanups.length > 0) {
    try {
      cleanups.pop()?.();
    } catch (error) {
      errors.push(error);
    }
  }
  document.body.replaceChildren();
  if (errors.length > 0) {
    throw new AggregateError(errors, "Search browser parity cleanup failed");
  }
});

describe("@soeditor/search browser parity", () => {
  it("renders the same all/current source ranges in DOM and Canvas", async () => {
    expect(typeof CSS.highlights?.set).toBe("function");
    expect(typeof Highlight).toBe("function");
    const [domFixture, canvasFixture] = await Promise.all([
      createFixture("dom"),
      createFixture("canvas"),
    ]);
    prepareStage(domFixture);
    prepareStage(canvasFixture);

    const domEditor = createSeededEditor(false);
    const canvasEditor = createSeededEditor(true);
    cleanups.push(
      () => domEditor.dispose(),
      () => canvasEditor.dispose(),
    );
    expect(domEditor.getEditorState().toJSON()).toEqual(
      canvasEditor.getEditorState().toJSON(),
    );

    const fontResponse = await fetch(robotoFontUrl);
    expect(fontResponse.ok).toBe(true);
    const graphicsProvider = await createCanvasKitParityGraphicsProviderForTest(
      {
        fontBytes: await fontResponse.arrayBuffer(),
        canvasKitWasmUrl,
      },
    );
    cleanups.push(() => graphicsProvider.dispose());

    const domSurface = attachDomSurface(domEditor, {
      mode: "dom",
      root: domFixture.host,
    });
    const canvasSurface = attachCanvasSurface(canvasEditor, {
      mode: "canvas",
      container: canvasFixture.host,
      options: {
        graphicsProvider,
        width: SURFACE_WIDTH,
        height: SURFACE_HEIGHT,
        padding: CANVAS_PARITY_ENVIRONMENT.surface.padding,
        zoom: CANVAS_PARITY_ENVIRONMENT.zoom,
        background: CANVAS_PARITY_ENVIRONMENT.theme.background,
        textStyle: {
          fontFamilies: [CANVAS_PARITY_FONT_FAMILY],
          fontSize: CANVAS_PARITY_ENVIRONMENT.theme.fontSize,
          fontWeight: CANVAS_PARITY_ENVIRONMENT.font.weight,
          heightMultiplier:
            CANVAS_PARITY_ENVIRONMENT.theme.lineHeight /
            CANVAS_PARITY_ENVIRONMENT.theme.fontSize,
          halfLeading: true,
          color: {
            red: 17 / 255,
            green: 24 / 255,
            blue: 39 / 255,
            alpha: 1,
          },
        },
      },
    });
    cleanups.push(
      () => domSurface.dispose(),
      () => canvasSurface.dispose(),
    );
    await Promise.all([domSurface.ready, canvasSurface.ready]);

    const domSearch = getSearchOutput(domEditor);
    const canvasSearch = getSearchOutput(canvasEditor);
    expect(domSearch.setQuery("find").matches).toHaveLength(2);
    expect(canvasSearch.setQuery("find").matches).toHaveLength(2);
    await nextPaint();
    expect(canvasSurface.getDiagnostics()).toEqual([]);

    const [domPixels, canvasPixels] = await Promise.all([
      capturePixels(domFixture),
      capturePixels(canvasFixture),
    ]);
    for (const color of [MATCH_COLOR, ACTIVE_COLOR]) {
      const domColor = colorBounds(domPixels, color);
      const canvasColor = colorBounds(canvasPixels, color);
      expect(domColor).not.toBeNull();
      expect(canvasColor).not.toBeNull();
      expectBoundsClose(domColor!.bounds, canvasColor!.bounds, 3);
      // Text glyph raster covers a different amount of the otherwise solid
      // highlight in browser selection paint and SkParagraph. Geometry and
      // exact highlight color remain the structural gates; this aggregate is
      // only a broad missing-fill guard across all three engines.
      expect(relativeDelta(domColor!.count, canvasColor!.count)).toBeLessThan(
        0.4,
      );
    }

    expect(domSearch.next({ select: false })?.anchor.offset).toBe(9);
    expect(canvasSearch.next({ select: false })?.anchor.offset).toBe(9);
    expect(domSearch.getSnapshot().activeIndex).toBe(1);
    expect(canvasSearch.getSnapshot().activeIndex).toBe(1);
    await nextPaint();
    const [movedDomPixels, movedCanvasPixels] = await Promise.all([
      capturePixels(domFixture),
      capturePixels(canvasFixture),
    ]);
    const initialDomActive = colorBounds(domPixels, ACTIVE_COLOR);
    const initialCanvasActive = colorBounds(canvasPixels, ACTIVE_COLOR);
    const movedDomActive = colorBounds(movedDomPixels, ACTIVE_COLOR);
    const movedCanvasActive = colorBounds(movedCanvasPixels, ACTIVE_COLOR);
    expect(initialDomActive).not.toBeNull();
    expect(initialCanvasActive).not.toBeNull();
    expect(movedDomActive).not.toBeNull();
    expect(movedCanvasActive).not.toBeNull();
    expect(movedDomActive!.bounds.left).toBeGreaterThan(
      initialDomActive!.bounds.left,
    );
    expect(movedCanvasActive!.bounds.left).toBeGreaterThan(
      initialCanvasActive!.bounds.left,
    );
    expectBoundsClose(movedDomActive!.bounds, movedCanvasActive!.bounds, 3);
  });
});

function createSeededEditor(canvas: boolean) {
  const editor = createEditor({
    extensions: [
      ...(canvas ? [CanvasSurfaceExtension] : []),
      configExtension(SearchExtension, {
        visualTheme: {
          matchBackground: "#ef4444",
          activeMatchBackground: "#22c55e",
        },
      }),
    ],
  });
  editor.update(
    () => {
      $getRoot()
        .clear()
        .append(
          $createParagraphNode().append($createTextNode("find and find")),
        );
    },
    { discrete: true },
  );
  return editor;
}

async function createFixture(
  kind: CanvasParityBrowserFixture["kind"],
): Promise<CanvasParityBrowserFixture> {
  const fixture = await createCanvasParityBrowserFixtureForTest({
    ownerDocument: document,
    kind,
    fontUrl: robotoFontUrl,
  });
  cleanups.push(() => fixture.dispose());
  return fixture;
}

function prepareStage(fixture: CanvasParityBrowserFixture): void {
  fixture.stage.style.width = `${SURFACE_WIDTH.toString()}px`;
  fixture.stage.style.height = `${SURFACE_HEIGHT.toString()}px`;
}

async function nextPaint(): Promise<void> {
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

async function capturePixels(
  fixture: CanvasParityBrowserFixture,
): Promise<CanvasParityPixelData> {
  const capture = await page.screenshot({
    element: fixture.stage,
    base64: true,
    save: false,
    ...fixture.screenshotOptions.screenshotOptions,
  });
  const image = document.createElement("img");
  image.src = `data:image/png;base64,${capture}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context === null) {
    throw new Error("Search parity requires Canvas2D screenshot decoding");
  }
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  return { width: pixels.width, height: pixels.height, data: pixels.data };
}

function colorBounds(
  pixels: CanvasParityPixelData,
  color: Readonly<{ red: number; green: number; blue: number }>,
): Readonly<{
  bounds: Readonly<{
    left: number;
    top: number;
    right: number;
    bottom: number;
  }>;
  count: number;
}> | null {
  let left = pixels.width;
  let top = pixels.height;
  let right = -1;
  let bottom = -1;
  let count = 0;
  for (let y = 0; y < pixels.height; y += 1) {
    for (let x = 0; x < pixels.width; x += 1) {
      const offset = (y * pixels.width + x) * 4;
      if (
        Math.abs(pixels.data[offset]! - color.red) > 4 ||
        Math.abs(pixels.data[offset + 1]! - color.green) > 4 ||
        Math.abs(pixels.data[offset + 2]! - color.blue) > 4 ||
        pixels.data[offset + 3]! < 250
      ) {
        continue;
      }
      count += 1;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  return count === 0
    ? null
    : Object.freeze({
        bounds: Object.freeze({ left, top, right, bottom }),
        count,
      });
}

function expectBoundsClose(
  left: Readonly<{ left: number; top: number; right: number; bottom: number }>,
  right: Readonly<{ left: number; top: number; right: number; bottom: number }>,
  tolerance: number,
): void {
  expect(Math.abs(left.left - right.left)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(left.top - right.top)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(left.right - right.right)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(left.bottom - right.bottom)).toBeLessThanOrEqual(tolerance);
}

function relativeDelta(left: number, right: number): number {
  return Math.abs(left - right) / Math.max(left, right, 1);
}
