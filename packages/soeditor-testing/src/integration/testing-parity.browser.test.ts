import robotoFontUrl from "@fontsource/roboto/files/roboto-latin-400-normal.woff?url";
// Cross-Surface browser conformance is owned by @soeditor/testing.
import canvasKitWasmUrl from "canvaskit-wasm/bin/canvaskit.wasm?url";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  type LexicalEditor,
} from "lexical";

import { createEditor } from "@soeditor/core";
import { attachCanvasSurface } from "@soeditor/surface-canvas";
import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";
import { attachDomSurface } from "@soeditor/surface-dom";
import {
  CANVAS_PARITY_ENVIRONMENT,
  assertCanvasParityBrowserEnvironmentForTest,
  createCanvasKitParityGraphicsProviderForTest,
  createCanvasParityBrowserFixtureForTest,
  measureCanvasSurfaceRasterDiagnosticsForTest,
  type CanvasParityBrowserFixture,
} from "../index.js";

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
    throw new AggregateError(errors, "Parity browser fixture cleanup failed");
  }
});

describe("Render Kernel parity harness in real browsers", () => {
  it("enforces the fixed browser environment and restores its owned stage", async () => {
    assertCanvasParityBrowserEnvironmentForTest(window);
    const fixture = await createCanvasParityBrowserFixtureForTest({
      ownerDocument: document,
      kind: "dom",
      fontUrl: robotoFontUrl,
    });

    expect(window.devicePixelRatio).toBe(CANVAS_PARITY_ENVIRONMENT.dpr);
    expect([window.innerWidth, window.innerHeight]).toEqual([
      CANVAS_PARITY_ENVIRONMENT.viewport.width,
      CANVAS_PARITY_ENVIRONMENT.viewport.height,
    ]);
    expect(fixture.stage.getBoundingClientRect()).toMatchObject({
      width: CANVAS_PARITY_ENVIRONMENT.surface.width,
      height: CANVAS_PARITY_ENVIRONMENT.surface.height,
    });
    expect(getComputedStyle(fixture.stage).fontFamily).toContain(
      CANVAS_PARITY_ENVIRONMENT.font.family,
    );
    expect(document.fonts.check("16px 'Soeditor Roboto Fixture'")).toBe(true);

    fixture.dispose();
    expect(fixture.stage.isConnected).toBe(false);
  });

  it("captures fixed-font DOM and Canvas Surface baselines with one threshold policy", async () => {
    const [domFixture, canvasFixture] = await Promise.all([
      createFixture("dom"),
      createFixture("canvas"),
    ]);
    const domEditor = createSeededEditor();
    const canvasEditor = createSeededCanvasEditor();
    cleanups.push(
      () => domEditor.dispose(),
      () => canvasEditor.dispose(),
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
        width: CANVAS_PARITY_ENVIRONMENT.surface.width,
        height: CANVAS_PARITY_ENVIRONMENT.surface.height,
        padding: CANVAS_PARITY_ENVIRONMENT.surface.padding,
        zoom: CANVAS_PARITY_ENVIRONMENT.zoom,
        background: CANVAS_PARITY_ENVIRONMENT.theme.background,
        textStyle: {
          fontFamilies: [CANVAS_PARITY_ENVIRONMENT.font.family],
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
    await nextPaint();

    expect(domFixture.host.textContent).toBe(PARITY_TEXT);
    const target = canvasFixture.host.querySelector<HTMLCanvasElement>(
      "[data-soeditor-canvas-target]",
    );
    expect(target).not.toBeNull();
    expect(target!.width).toBe(CANVAS_PARITY_ENVIRONMENT.surface.width);
    expect(target!.height).toBeLessThanOrEqual(
      CANVAS_PARITY_ENVIRONMENT.surface.height,
    );
    expect(canvasSurface.getDiagnostics()).toEqual([]);

    const paragraph = domFixture.host.querySelector("p");
    expect(paragraph).not.toBeNull();
    const paragraphRect = relativeRect(
      paragraph!.getBoundingClientRect(),
      domFixture.stage.getBoundingClientRect(),
    );
    expect(paragraphRect).toEqual({
      x: CANVAS_PARITY_ENVIRONMENT.surface.padding,
      y: CANVAS_PARITY_ENVIRONMENT.surface.padding,
      width:
        CANVAS_PARITY_ENVIRONMENT.surface.width -
        CANVAS_PARITY_ENVIRONMENT.surface.padding * 2,
      height: CANVAS_PARITY_ENVIRONMENT.theme.lineHeight,
    });

    const [domPixels, canvasPixels] = await Promise.all([
      capturePixels(domFixture),
      capturePixels(canvasFixture),
    ]);
    const diagnostics = measureCanvasSurfaceRasterDiagnosticsForTest(
      domPixels,
      canvasPixels,
      CANVAS_PARITY_ENVIRONMENT,
    );
    expect(diagnostics.domInk).not.toBeNull();
    expect(diagnostics.canvasInk).not.toBeNull();
    expect(diagnostics).not.toHaveProperty("comparable");

    await expect
      .element(domFixture.stage)
      .toMatchScreenshot(
        "render-kernel-parity-dom",
        domFixture.screenshotOptions,
      );
    await expect
      .element(canvasFixture.stage)
      .toMatchScreenshot(
        "render-kernel-parity-canvas",
        canvasFixture.screenshotOptions,
      );
  });
});

const PARITY_TEXT = "office AV — Render Kernel parity";

function createSeededEditor(): LexicalEditor & { dispose(): void } {
  const editor = createEditor();
  seedEditor(editor);
  return editor;
}

function createSeededCanvasEditor(): LexicalEditor & { dispose(): void } {
  const editor = createEditor({ extensions: [CanvasSurfaceExtension] });
  seedEditor(editor);
  return editor;
}

function seedEditor(editor: LexicalEditor): void {
  editor.update(
    () => {
      $getRoot()
        .clear()
        .append($createParagraphNode().append($createTextNode(PARITY_TEXT)));
    },
    { discrete: true },
  );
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

async function nextPaint(): Promise<void> {
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
  });
}

interface CapturedPixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

async function capturePixels(
  fixture: CanvasParityBrowserFixture,
): Promise<CapturedPixels> {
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
    throw new Error("Parity screenshot comparison requires Canvas2D pixels");
  }
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  return {
    width: pixels.width,
    height: pixels.height,
    data: pixels.data,
  };
}

function relativeRect(
  child: DOMRect,
  parent: DOMRect,
): Readonly<{
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}> {
  return {
    x: child.x - parent.x,
    y: child.y - parent.y,
    width: child.width,
    height: child.height,
  };
}
