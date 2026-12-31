import robotoFontUrl from "@fontsource/roboto/files/roboto-latin-400-normal.woff?url";
import listSymbolsFontUrl from "@fontsource/noto-sans-symbols-2/files/noto-sans-symbols-2-symbols-400-normal.woff2?url";
import canvasKitWasmUrl from "canvaskit-wasm/bin/canvaskit.wasm?url";
import {
  $createListItemNode,
  $createListNode,
  ListItemNode,
  type ListType,
} from "@lexical/list";
import {
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  configExtension,
  type LexicalEditor,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import { createCanvasKitGraphicsProvider } from "@soeditor/canvaskit";
import { createEditor } from "@soeditor/core";
import { attachCanvasSurface } from "@soeditor/surface-canvas";
import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";
import { attachDomSurface } from "@soeditor/surface-dom";
import {
  CANVAS_PARITY_ENVIRONMENT,
  CANVAS_PARITY_FONT_FAMILY,
  createCanvasParityBrowserFixtureForTest,
  layoutEditorStateForTest,
  measureCanvasSurfaceRasterDiagnosticsForTest,
  type CanvasParityBrowserFixture,
  type CanvasParityPixelData,
} from "@soeditor/testing";

import { ListExtension } from "../extension.js";
import { DEFAULT_LIST_VISUAL_THEME } from "../presentation/visual-theme.js";
import "../presentation/styles.css";

const SURFACE_WIDTH = 360;
const SURFACE_HEIGHT = 260;
const BLOCK_GAP = 8;
const LIST_SYMBOLS_FONT_FAMILY = "Soeditor List Symbols Fixture";
const REGION = Object.freeze({ x: 8, y: 8, width: 344, height: 244 });
const cleanups: Array<() => void> = [];

const ParityListExtension = configExtension(ListExtension, {
  visualTheme: Object.freeze({
    ...DEFAULT_LIST_VISUAL_THEME,
    // The fixed parity font domain intentionally contains one 400 face.
    orderedMarkerFontWeight: 400,
  }),
});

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
    throw new AggregateError(errors, "List browser parity cleanup failed");
  }
});

describe("@soeditor/list browser parity", () => {
  it("keeps mixed deep bullet glyphs in sync with Canvas after moving a nested list", async () => {
    const editor = createEditor({
      extensions: [CanvasSurfaceExtension, ListExtension],
    });
    cleanups.push(() => editor.dispose());
    const types: readonly ListType[] = [
      "number",
      "bullet",
      "check",
      "bullet",
      "number",
      "bullet",
      "bullet",
      "bullet",
    ];
    const listKeys: string[] = [];
    const itemKeys: string[] = [];
    editor.update(
      () => {
        const lists = types.map((type, depth) => {
          const item = $createListItemNode().append(
            $createTextNode(`depth ${depth + 1}`),
          );
          const list = $createListNode(type).append(item);
          listKeys.push(list.getKey());
          itemKeys.push(item.getKey());
          return list;
        });
        for (let depth = 1; depth < lists.length; depth++) {
          lists[depth - 1]!.append($createListItemNode().append(lists[depth]!));
        }
        $getRoot().clear().append(lists[0]!);
      },
      { discrete: true },
    );
    const root = document.createElement("div");
    document.body.append(root);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    const markers = layoutEditorStateForTest(editor).blocks.map(
      (block) => block.marker?.text,
    );
    for (const [depth, type] of types.entries()) {
      if (type === "bullet") {
        const item = editor.getElementByKey(itemKeys[depth]!)!;
        expect(getComputedStyle(item, "::before").content).toBe(
          JSON.stringify(markers[depth]),
        );
      }
    }

    editor.update(
      () => {
        $getRoot().append($getNodeByKey(listKeys[7]!)!);
      },
      { discrete: true },
    );
    const movedItem = editor.getElementByKey(itemKeys[7]!)!;
    expect(getComputedStyle(movedItem, "::before").content).toBe('"•"');
    expect(layoutEditorStateForTest(editor).blocks.at(-1)?.marker?.text).toBe(
      "•",
    );
  });

  it("renders shared marker geometry and preserves marker toggle interaction", async () => {
    const [domFixture, canvasFixture] = await Promise.all([
      createFixture("dom"),
      createFixture("canvas"),
    ]);
    prepareTightListStage(domFixture);
    prepareTightListStage(canvasFixture);

    const domDocument = createSeededEditor(false);
    const canvasDocument = createSeededEditor(true);
    cleanups.push(
      () => domDocument.editor.dispose(),
      () => canvasDocument.editor.dispose(),
    );

    const [fontResponse, symbolsResponse] = await Promise.all([
      fetch(robotoFontUrl),
      fetch(listSymbolsFontUrl),
    ]);
    expect(fontResponse.ok).toBe(true);
    expect(symbolsResponse.ok).toBe(true);
    const graphicsProvider = await createCanvasKitGraphicsProvider({
      locateFile(file) {
        return file.endsWith(".wasm") ? canvasKitWasmUrl : file;
      },
      fonts: Object.freeze([
        Object.freeze({
          id: CANVAS_PARITY_ENVIRONMENT.font.id,
          family: CANVAS_PARITY_FONT_FAMILY,
          bytes: await fontResponse.arrayBuffer(),
          style: Object.freeze({ weight: 400 }),
        }),
        Object.freeze({
          id: "fontsource-noto-sans-symbols-2-400",
          family: LIST_SYMBOLS_FONT_FAMILY,
          bytes: await symbolsResponse.arrayBuffer(),
          style: Object.freeze({ weight: 400 }),
        }),
      ]),
    });
    cleanups.push(() => graphicsProvider.dispose());

    const domSurface = attachDomSurface(domDocument.editor, {
      mode: "dom",
      root: domFixture.host,
    });
    const canvasSurface = attachCanvasSurface(canvasDocument.editor, {
      mode: "canvas",
      container: canvasFixture.host,
      options: {
        graphicsProvider,
        width: SURFACE_WIDTH,
        height: SURFACE_HEIGHT,
        padding: CANVAS_PARITY_ENVIRONMENT.surface.padding,
        blockGap: BLOCK_GAP,
        zoom: CANVAS_PARITY_ENVIRONMENT.zoom,
        background: CANVAS_PARITY_ENVIRONMENT.theme.background,
        textStyle: {
          fontFamilies: [CANVAS_PARITY_FONT_FAMILY, LIST_SYMBOLS_FONT_FAMILY],
          fontSize: CANVAS_PARITY_ENVIRONMENT.theme.fontSize,
          fontWeight: CANVAS_PARITY_ENVIRONMENT.font.weight,
          heightMultiplier:
            CANVAS_PARITY_ENVIRONMENT.theme.lineHeight /
            CANVAS_PARITY_ENVIRONMENT.theme.fontSize,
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

    const unorderedList = requiredElement<HTMLElement>(
      domFixture.host,
      ".soeditor-list-ul",
    );
    const bulletItems = unorderedList.querySelectorAll<HTMLElement>(
      ":scope > .soeditor-list-item",
    );
    expect(bulletItems).toHaveLength(3);
    const listStyle = getComputedStyle(unorderedList);
    const firstItemStyle = getComputedStyle(bulletItems[0]!);
    expect(listStyle.display).toBe("flex");
    expect(listStyle.paddingInlineStart).toBe("30px");
    expect(listStyle.rowGap).toBe(`${BLOCK_GAP.toString()}px`);
    expect(firstItemStyle.paddingInlineStart).toBe("32px");
    expect(getComputedStyle(bulletItems[0]!, "::before").width).toBe("24px");
    const nestedItem = requiredElement<HTMLElement>(
      unorderedList,
      ".soeditor-list-ol > .soeditor-list-item",
    );
    const initialDomUnchecked = requiredElement<HTMLElement>(
      domFixture.host,
      ".soeditor-list-item-unchecked[role='checkbox']",
    );
    expect(getComputedStyle(initialDomUnchecked).paddingInlineStart).toBe(
      "28px",
    );
    expect(getComputedStyle(initialDomUnchecked, "::before").width).toBe(
      "20px",
    );
    expect(
      getComputedStyle(initialDomUnchecked, "::before").borderTopWidth,
    ).toBe("1px");
    expect(
      getComputedStyle(initialDomUnchecked, "::before").borderTopLeftRadius,
    ).toBe("4px");

    const layout = layoutEditorStateForTest(canvasDocument.editor, {
      width: SURFACE_WIDTH,
      padding: CANVAS_PARITY_ENVIRONMENT.surface.padding,
      lineHeight: CANVAS_PARITY_ENVIRONMENT.theme.lineHeight,
      blockGap: BLOCK_GAP,
    });
    expect(layout.blocks.map(({ type }) => type)).toEqual([
      "list-item:bullet",
      "list-item:bullet",
      "list-item:number",
      "list-item:number",
      "list-item:number",
      "list-item:check",
      "list-item:check",
    ]);
    for (const blockIndex of [0, 2, 3, 4]) {
      const block = layout.blocks[blockIndex];
      if (block?.marker === undefined || block.lines[0] === undefined) {
        throw new Error(`expected marker geometry for block ${blockIndex}`);
      }
      expect(block.marker.rect.width).toBe(24);
      expect(
        block.lines[0].x - (block.marker.rect.x + block.marker.rect.width),
      ).toBe(8);
    }
    expect(layout.blocks[5]?.marker?.rect.width).toBe(20);
    expect(
      layout.blocks[5]!.lines[0]!.x -
        (layout.blocks[5]!.marker!.rect.x +
          layout.blocks[5]!.marker!.rect.width),
    ).toBe(8);
    expect(layout.blocks[5]?.marker?.visual).toMatchObject({
      width: 20,
      height: 20,
      primitives: [],
      paintStyle: {
        background: { kind: "solid", color: "#ffffff" },
        border: {
          paint: { kind: "solid", color: "#cbd5e1" },
          width: 1,
          rasterAlignment: "device-pixel",
        },
        borderRadius: 4,
      },
    });

    const stageRect = domFixture.stage.getBoundingClientRect();
    const firstTextRect = rangeRectForFirstText(bulletItems[0]!);
    expect(firstTextRect.x - stageRect.x).toBeCloseTo(
      layout.blocks[0]!.lines[0]!.x,
      4,
    );
    const nestedTextRect = rangeRectForFirstText(nestedItem);
    expect(nestedTextRect.x - stageRect.x).toBeCloseTo(
      layout.blocks[2]!.lines[0]!.x,
      4,
    );
    const domRowStep =
      bulletItems[1]!.getBoundingClientRect().y -
      bulletItems[0]!.getBoundingClientRect().y;
    const canvasRowStep =
      layout.blocks[1]!.box.marginBox.y - layout.blocks[0]!.box.marginBox.y;
    expect(domRowStep).toBeCloseTo(canvasRowStep, 1);

    expect(canvasSurface.getDiagnostics()).toEqual([]);
    const [domPixels, canvasPixels] = await Promise.all([
      capturePixels(domFixture),
      capturePixels(canvasFixture),
    ]);
    const diagnostics = measureCanvasSurfaceRasterDiagnosticsForTest(
      cropPixels(domPixels),
      cropPixels(canvasPixels),
    );
    expect(diagnostics.domInk).not.toBeNull();
    expect(diagnostics.canvasInk).not.toBeNull();
    // Compare the native counters with the same DOM font rendering Canvas's
    // marker strings. A missing digit is easy to miss in a full-page diff.
    const numberedItems = domFixture.host.querySelectorAll<HTMLElement>(
      ".soeditor-list-ol > .soeditor-list-item:not(.soeditor-list-nested-item)",
    );
    const ordered = layout.blocks.filter(
      (block) => block.type === "list-item:number",
    );
    expect(ordered.map((block) => block.marker?.text)).toEqual([
      "5.",
      "9.",
      "10.",
    ]);
    expect(numberedItems).toHaveLength(ordered.length);
    const reference = document.createElement("style");
    reference.textContent =
      "[data-expected-marker]::before { content: attr(data-expected-marker) }";
    try {
      numberedItems.forEach((item, index) => {
        item.dataset.expectedMarker = ordered[index]!.marker!.text;
      });
      document.head.append(reference);
      const expected = await capturePixels(domFixture);
      for (const { marker } of ordered) {
        const { x, y, width, height } = marker!.rect;
        const region = {
          x: Math.floor(x),
          y: Math.floor(y),
          width: Math.ceil(width),
          height: Math.ceil(height),
        };
        expect(cropPixelRegion(domPixels, region).data).toEqual(
          cropPixelRegion(expected, region).data,
        );
      }
    } finally {
      reference.remove();
      numberedItems.forEach((item) => delete item.dataset.expectedMarker);
    }
    for (const blockIndex of [5, 6]) {
      const marker = layout.blocks[blockIndex]?.marker;
      if (marker === undefined) {
        throw new Error(`expected checklist marker ${blockIndex}`);
      }
      const indicatorRegion = Object.freeze({
        x: Math.floor(marker.rect.x - 2),
        y: Math.floor(marker.rect.y),
        width: 24,
        height: 24,
      });
      const markerComparison = compareMarkerInk(
        cropPixelRegion(domPixels, indicatorRegion),
        cropPixelRegion(canvasPixels, indicatorRegion),
      );
      expect(
        markerComparison.shapeMismatch,
        JSON.stringify(markerComparison),
      ).toBeLessThanOrEqual(0.08);
      expect(
        markerComparison.weightedMassDelta,
        JSON.stringify(markerComparison),
      ).toBeLessThanOrEqual(0.12);
      expect(
        markerComparison.activeMismatch,
        JSON.stringify(markerComparison),
      ).toBeLessThanOrEqual(0.34);
    }

    await expect
      .element(domFixture.stage)
      .toMatchScreenshot("list-parity-dom", domFixture.screenshotOptions);
    await expect
      .element(canvasFixture.stage)
      .toMatchScreenshot("list-parity-canvas", canvasFixture.screenshotOptions);

    const domUnchecked = requiredElement<HTMLElement>(
      domFixture.host,
      ".soeditor-list-item-unchecked[role='checkbox']",
    );
    const domUncheckedRect = domUnchecked.getBoundingClientRect();
    domUnchecked.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        clientX: domUncheckedRect.left + 5,
        clientY: domUncheckedRect.top + domUncheckedRect.height / 2,
      }),
    );

    const canvasUncheckedBlock = layout.blocks.find(
      ({ type, text }) => type === "list-item:check" && text === "open task",
    );
    if (canvasUncheckedBlock?.marker === undefined) {
      throw new Error("expected Canvas unchecked checklist marker");
    }
    const canvasHostRect = canvasFixture.host.getBoundingClientRect();
    canvasFixture.host.querySelector("canvas")!.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        clientX: canvasHostRect.left + canvasUncheckedBlock.marker.rect.x + 5,
        clientY: canvasHostRect.top + canvasUncheckedBlock.marker.rect.y + 10,
        pointerId: 1,
      }),
    );
    await nextPaint();

    expect(readChecked(domDocument.editor, domDocument.uncheckedKey)).toBe(
      true,
    );
    expect(
      readChecked(canvasDocument.editor, canvasDocument.uncheckedKey),
    ).toBe(true);
  });
});

function createSeededEditor(canvas: boolean): {
  readonly editor: LexicalEditor & { dispose(): void };
  readonly uncheckedKey: string;
} {
  const editor = createEditor({
    extensions: [
      ParityListExtension,
      ...(canvas ? [CanvasSurfaceExtension] : []),
    ],
  });
  let uncheckedKey = "";
  editor.update(
    () => {
      const unchecked = $createListItemNode(false).append(
        $createTextNode("open task"),
      );
      uncheckedKey = unchecked.getKey();
      $getRoot()
        .clear()
        .append(
          $createListNode("bullet").append(
            $createListItemNode().append($createTextNode("first bullet")),
            $createListItemNode().append($createTextNode("second bullet")),
            $createListItemNode().append(
              $createListNode("number", 5).append(
                $createListItemNode().append($createTextNode("nested item")),
              ),
            ),
          ),
          $createListNode("number", 9).append(
            $createListItemNode().append($createTextNode("numbered item")),
            $createListItemNode().append($createTextNode("tenth item")),
          ),
          $createListNode("check").append(
            unchecked,
            $createListItemNode(true).append($createTextNode("complete task")),
          ),
        );
    },
    { discrete: true },
  );
  return { editor, uncheckedKey };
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

function prepareTightListStage(fixture: CanvasParityBrowserFixture): void {
  fixture.stage.style.width = `${SURFACE_WIDTH.toString()}px`;
  fixture.stage.style.height = `${SURFACE_HEIGHT.toString()}px`;
  fixture.stage.style.setProperty(
    "--soeditor-flow-block-gap",
    `${BLOCK_GAP.toString()}px`,
  );
  if (fixture.kind === "dom") {
    fixture.host.style.display = "flex";
    fixture.host.style.flexDirection = "column";
    fixture.host.style.gap = "var(--soeditor-flow-block-gap)";
  }
}

async function nextPaint(): Promise<void> {
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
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
    throw new Error("List parity requires Canvas2D screenshot decoding");
  }
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  return { width: pixels.width, height: pixels.height, data: pixels.data };
}

function cropPixels(pixels: CanvasParityPixelData): CanvasParityPixelData {
  return cropPixelRegion(pixels, REGION);
}

function cropPixelRegion(
  pixels: CanvasParityPixelData,
  region: Readonly<{
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }>,
): CanvasParityPixelData {
  const data = new Uint8ClampedArray(region.width * region.height * 4);
  for (let y = 0; y < region.height; y += 1) {
    const sourceStart = ((region.y + y) * pixels.width + region.x) * 4;
    const targetStart = y * region.width * 4;
    data.set(
      pixels.data.subarray(sourceStart, sourceStart + region.width * 4),
      targetStart,
    );
  }
  return { width: region.width, height: region.height, data };
}

function compareMarkerInk(
  dom: CanvasParityPixelData,
  canvas: CanvasParityPixelData,
): Readonly<{
  readonly shapeMismatch: number;
  readonly weightedMassDelta: number;
  readonly activeMismatch: number;
  readonly domActive: number;
  readonly canvasActive: number;
  readonly domMass: number;
  readonly canvasMass: number;
  readonly domBounds: Readonly<{
    x: number;
    y: number;
    width: number;
    height: number;
  }> | null;
  readonly canvasBounds: Readonly<{
    x: number;
    y: number;
    width: number;
    height: number;
  }> | null;
}> {
  const domMask = markerInkMask(dom);
  const canvasMask = markerInkMask(canvas);
  const unmatchedDom = unmatchedInk(dom, domMask, canvas, canvasMask, 1, false);
  const unmatchedCanvas = unmatchedInk(
    canvas,
    canvasMask,
    dom,
    domMask,
    1,
    false,
  );
  const colorUnmatchedDom = unmatchedInk(
    dom,
    domMask,
    canvas,
    canvasMask,
    2,
    true,
  );
  const colorUnmatchedCanvas = unmatchedInk(
    canvas,
    canvasMask,
    dom,
    domMask,
    2,
    true,
  );
  const active =
    domMask.reduce((total, value) => total + value, 0) +
    canvasMask.reduce((total, value) => total + value, 0);
  const domMass = weightedInkMass(dom);
  const canvasMass = weightedInkMass(canvas);
  return Object.freeze({
    shapeMismatch: active === 0 ? 0 : (unmatchedDom + unmatchedCanvas) / active,
    activeMismatch:
      active === 0 ? 0 : (colorUnmatchedDom + colorUnmatchedCanvas) / active,
    weightedMassDelta:
      Math.max(domMass, canvasMass) === 0
        ? 0
        : Math.abs(domMass - canvasMass) / Math.max(domMass, canvasMass),
    domActive: domMask.reduce((total, value) => total + value, 0),
    canvasActive: canvasMask.reduce((total, value) => total + value, 0),
    domMass,
    canvasMass,
    domBounds: markerMaskBounds(domMask, dom.width, dom.height),
    canvasBounds: markerMaskBounds(canvasMask, canvas.width, canvas.height),
  });
}

function markerMaskBounds(
  mask: Uint8Array,
  width: number,
  height: number,
): Readonly<{ x: number; y: number; width: number; height: number }> | null {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (mask[y * width + x] === 0) {
        continue;
      }
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  return right < left
    ? null
    : Object.freeze({
        x: left,
        y: top,
        width: right - left + 1,
        height: bottom - top + 1,
      });
}

function markerInkMask(pixels: CanvasParityPixelData): Uint8Array {
  const mask = new Uint8Array(pixels.width * pixels.height);
  for (let index = 0; index < mask.length; index += 1) {
    const offset = index * 4;
    const contrast = Math.max(
      255 - pixels.data[offset]!,
      255 - pixels.data[offset + 1]!,
      255 - pixels.data[offset + 2]!,
    );
    if (contrast >= 20) {
      mask[index] = 1;
    }
  }
  return mask;
}

function unmatchedInk(
  source: CanvasParityPixelData,
  sourceMask: Uint8Array,
  target: CanvasParityPixelData,
  targetMask: Uint8Array,
  radius: number,
  requireColorMatch: boolean,
): number {
  let unmatched = 0;
  for (let y = 0; y < source.height; y += 1) {
    for (let x = 0; x < source.width; x += 1) {
      if (sourceMask[y * source.width + x] === 0) {
        continue;
      }
      let matched = false;
      for (let dy = -radius; dy <= radius && !matched; dy += 1) {
        for (let dx = -radius; dx <= radius; dx += 1) {
          const targetX = x + dx;
          const targetY = y + dy;
          if (
            targetX < 0 ||
            targetY < 0 ||
            targetX >= target.width ||
            targetY >= target.height ||
            targetMask[targetY * target.width + targetX] === 0
          ) {
            continue;
          }
          if (
            !requireColorMatch ||
            markerColorsMatch(source, x, y, target, targetX, targetY)
          ) {
            matched = true;
            break;
          }
        }
      }
      if (!matched) {
        unmatched += 1;
      }
    }
  }
  return unmatched;
}

function markerColorsMatch(
  left: CanvasParityPixelData,
  leftX: number,
  leftY: number,
  right: CanvasParityPixelData,
  rightX: number,
  rightY: number,
): boolean {
  const leftOffset = (leftY * left.width + leftX) * 4;
  const rightOffset = (rightY * right.width + rightX) * 4;
  return [0, 1, 2].every(
    (channel) =>
      Math.abs(
        left.data[leftOffset + channel]! - right.data[rightOffset + channel]!,
      ) <= 45,
  );
}

function weightedInkMass(pixels: CanvasParityPixelData): number {
  let mass = 0;
  for (let offset = 0; offset < pixels.data.length; offset += 4) {
    const contrast = Math.max(
      255 - pixels.data[offset]!,
      255 - pixels.data[offset + 1]!,
      255 - pixels.data[offset + 2]!,
    );
    mass += Math.sqrt(contrast / 255);
  }
  return mass;
}

function rangeRectForFirstText(element: HTMLElement): DOMRect {
  const text = element.querySelector("[data-lexical-text]")?.firstChild;
  if (!(text instanceof Text)) {
    throw new Error("expected list item to contain a Lexical Text node");
  }
  const range = document.createRange();
  range.selectNodeContents(text);
  return range.getBoundingClientRect();
}

function requiredElement<TElement extends Element>(
  parent: ParentNode,
  selector: string,
): TElement {
  const element = parent.querySelector<TElement>(selector);
  if (element === null) {
    throw new Error(`expected element ${selector}`);
  }
  return element;
}

function readChecked(editor: LexicalEditor, nodeKey: string): boolean {
  return editor.getEditorState().read(() => {
    const node = $getNodeByKey(nodeKey);
    if (!(node instanceof ListItemNode)) {
      throw new Error(`expected ListItemNode ${nodeKey}`);
    }
    return Boolean(node.getChecked());
  });
}
