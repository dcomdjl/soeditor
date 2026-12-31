import { describe, expect, it } from "vitest";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  createEditor,
} from "lexical";

import { layoutEditorState } from "../../testing/layout-editor-state.js";
import {
  caretRectForOffset,
  stackBlocks,
  compileCanvasPrimitiveDisplayList,
  markerVisualRect,
  selectionHighlightRects,
  textRangeChromeRects,
} from "@soeditor/render-kernel";
import type {
  BlockLayout,
  BlockTextRun,
  CanvasDisplayListInput,
} from "@soeditor/render-kernel";
import {
  createDeterministicBlockMarker,
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";
import { executeCanvasDisplayListForTest } from "../../testing.js";

const fixedMeasureText = (text: string): number => text.length * 10;

function paintLayoutOptions(contentWidth = 400, padding = 0, lineHeight = 20) {
  return createDeterministicLayoutOptions({
    contentWidth,
    padding,
    lineHeight,
    measureText: fixedMeasureText,
  });
}

function makeRecordingContext() {
  const fillTexts: { text: string; x: number; y: number }[] = [];
  const clearRects: { x: number; y: number; w: number; h: number }[] = [];
  const fillRects: {
    x: number;
    y: number;
    w: number;
    h: number;
    fillStyle: string;
  }[] = [];
  const operations: {
    kind: "fillRect" | "fillText";
    fillStyle: string;
    text?: string;
  }[] = [];
  const drawImages: Array<readonly number[]> = [];
  const transforms: Array<readonly number[]> = [];
  const roundedRects: Array<readonly number[]> = [];
  const clips: Array<readonly number[]> = [];
  const vectorCommands: string[] = [];
  const vectorStrokes: string[] = [];
  let fillStyle = "";
  let strokeStyle = "";
  let lineWidth = 1;
  const ctx = {
    font: "",
    textBaseline: "top" as CanvasTextBaseline,
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(value: string) {
      fillStyle = value;
    },
    get strokeStyle() {
      return strokeStyle;
    },
    set strokeStyle(value: string) {
      strokeStyle = value;
    },
    get lineWidth() {
      return lineWidth;
    },
    set lineWidth(value: number) {
      lineWidth = value;
    },
    setTransform(...values: number[]) {
      transforms.push(values);
    },
    clearRect(x: number, y: number, w: number, h: number) {
      clearRects.push({ x, y, w, h });
    },
    fillRect(x: number, y: number, w: number, h: number) {
      fillRects.push({ x, y, w, h, fillStyle });
      operations.push({ kind: "fillRect", fillStyle });
    },
    fillText(text: string, x: number, y: number) {
      fillTexts.push({ text, x, y });
      operations.push({ kind: "fillText", fillStyle, text });
    },
    measureText(text: string) {
      return { width: text.length * 10 };
    },
    beginPath() {},
    rect() {},
    moveTo() {
      vectorCommands.push("move-to");
    },
    lineTo() {
      vectorCommands.push("line-to");
    },
    quadraticCurveTo() {
      vectorCommands.push("quadratic-curve-to");
    },
    bezierCurveTo() {
      vectorCommands.push("cubic-curve-to");
    },
    closePath() {
      vectorCommands.push("close");
    },
    roundRect(...values: number[]) {
      roundedRects.push(values);
    },
    fill() {},
    stroke() {
      vectorStrokes.push(strokeStyle);
    },
    setLineDash() {},
    save() {},
    restore() {},
    clip() {
      const rect = roundedRects.at(-1);
      if (rect !== undefined) {
        clips.push(rect);
      }
    },
    drawImage(_image: CanvasImageSource, ...values: number[]) {
      drawImages.push(values);
    },
  };
  return {
    ctx,
    fillTexts,
    clearRects,
    fillRects,
    operations,
    transforms,
    drawImages,
    roundedRects,
    clips,
    vectorCommands,
    vectorStrokes,
  };
}

describe("authoritative display-list paint + selection geometry", () => {
  it("applies an affine scene transform and target-local clip", () => {
    const layoutOptions = paintLayoutOptions(100);
    const layout = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "affine",
          text: "abc",
          boxStyle: { background: { kind: "solid", color: "#0f766e" } },
          options: layoutOptions,
        }),
      ],
      layoutOptions,
    );
    const { ctx } = makeRecordingContext();
    type Clip = {
      readonly rect: readonly number[];
      readonly transform: readonly number[];
    };
    let currentTransform: readonly number[] = [1, 0, 0, 1, 0, 0];
    let currentPath: readonly number[] | null = null;
    let currentClips: readonly Clip[] = [];
    const states: Array<{
      readonly transform: readonly number[];
      readonly clips: readonly Clip[];
    }> = [];
    const paints: Array<{
      readonly rect: readonly number[];
      readonly transform: readonly number[];
      readonly clips: readonly Clip[];
    }> = [];
    ctx.setTransform = (...values: number[]) => {
      currentTransform = values;
    };
    ctx.save = () => {
      states.push({ transform: currentTransform, clips: currentClips });
    };
    ctx.restore = () => {
      const state = states.pop();
      if (state !== undefined) {
        currentTransform = state.transform;
        currentClips = state.clips;
      }
    };
    ctx.beginPath = () => {
      currentPath = null;
    };
    ctx.rect = (...values: number[]) => {
      currentPath = values;
    };
    ctx.roundRect = (...values: number[]) => {
      currentPath = values;
    };
    ctx.clip = () => {
      if (currentPath !== null)
        currentClips = [
          ...currentClips,
          { rect: currentPath, transform: currentTransform },
        ];
    };
    ctx.fillRect = (...rect: number[]) => {
      if (ctx.fillStyle === "#0f766e")
        paints.push({ rect, transform: currentTransform, clips: currentClips });
    };
    const canvas = { width: 0, height: 0 } as HTMLCanvasElement;

    executeCanvasDisplayListForTest(ctx, canvas, {
      layout,
      cssWidth: 200,
      cssHeight: 40,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: null,
      showCaret: false,
      sourceRect: { x: 0, y: 0, width: 100, height: 20 },
      sourceToTargetMatrix: { a: 2, b: 0, c: 0, d: 2, e: 10, f: 5 },
      targetClip: { x: 20, y: 5, width: 80, height: 40 },
    });

    // Assert geometry at a real paint operation. Empty following passes may
    // reset context state and do not own a transform or require a clip.
    expect(paints).toEqual([
      {
        rect: [0, 0, 100, 20],
        transform: [2, 0, 0, 2, 10, 5],
        clips: [{ rect: [20, 5, 80, 40, 0], transform: [1, 0, 0, 1, 0, 0] }],
      },
    ]);
    expect(states).toHaveLength(0);
  });

  it("uses an exact private raster backing instead of re-rounding CSS geometry", () => {
    const layoutOptions = paintLayoutOptions(512);
    const layout = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "exact-backing",
          text: "",
          options: layoutOptions,
        }),
      ],
      layoutOptions,
    );
    const { ctx } = makeRecordingContext();
    const canvas = { width: 0, height: 0 } as HTMLCanvasElement;

    executeCanvasDisplayListForTest(ctx, canvas, {
      layout,
      cssWidth: 512,
      cssHeight: 20,
      dpr: 8,
      zoom: 1,
      backingSize: { width: 4_095, height: 160 },
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: null,
      showCaret: false,
    });

    expect(canvas.width).toBe(4_095);
    expect(canvas.height).toBe(160);
  });

  it("computes selection highlight rects from layout advances", () => {
    const editor = createEditor({
      namespace: "paint-test",
      onError: (e) => {
        throw e;
      },
      nodes: [],
    });
    editor.update(
      () => {
        const root = $getRoot();
        root.clear();
        const p = $createParagraphNode();
        p.append($createTextNode("abcdefghij"));
        root.append(p);
      },
      { discrete: true },
    );
    const layout = layoutEditorState(
      editor.getEditorState(),
      paintLayoutOptions(50),
    );
    const block = layout.blocks[0]!;
    // select "bcd" → offsets 1..4 on first line "abcde"
    const rects = selectionHighlightRects(block, 1, 4);
    expect(rects.length).toBeGreaterThanOrEqual(1);
    expect(rects[0]!.x).toBe(block.lines[0]!.x + 10);
    expect(rects[0]!.width).toBe(30);
  });

  it("normalizes tight glyph selection rects to their shaped line boxes", () => {
    const layoutOptions = paintLayoutOptions(50);
    const layout = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "mixed-selection-heights",
          text: "abcdefghij",
          options: layoutOptions,
        }),
      ],
      layoutOptions,
    );
    const block = layout.blocks[0]!;
    const firstLine = block.lines[0]!;
    const secondLine = block.lines[1]!;
    const paragraph = block.paragraph!;
    const tightParagraph = Object.create(paragraph, {
      selectionRects: {
        value: () =>
          Object.freeze({
            sourceRange: Object.freeze({ start: 0, end: 10 }),
            paragraphRange: Object.freeze({ start: 0, end: 10 }),
            rects: Object.freeze([
              Object.freeze({
                x: 0,
                y: firstLine.y + 5,
                width: firstLine.width,
                height: 10,
                direction: "ltr" as const,
              }),
              Object.freeze({
                x: 0,
                y: secondLine.y + 2,
                width: secondLine.width,
                height: 16,
                direction: "ltr" as const,
              }),
            ]),
          }),
      },
    });
    const blockWithTightRects: BlockLayout = Object.freeze({
      ...block,
      paragraph: tightParagraph,
    });

    expect(selectionHighlightRects(blockWithTightRects, 0, 10)).toEqual([
      {
        x: firstLine.x,
        y: firstLine.y,
        width: firstLine.width,
        height: firstLine.height,
      },
      {
        x: secondLine.x,
        y: secondLine.y,
        width: secondLine.width,
        height: secondLine.height,
      },
    ]);
    expect(textRangeChromeRects(blockWithTightRects, 0, 10)).toEqual([
      {
        x: firstLine.x,
        y: firstLine.y + 5,
        width: firstLine.width,
        height: 10,
      },
      {
        x: secondLine.x,
        y: secondLine.y + 2,
        width: secondLine.width,
        height: 16,
      },
    ]);

    const tightChromeBlock: BlockLayout = Object.freeze({
      ...blockWithTightRects,
      textRuns: Object.freeze([
        Object.freeze({
          key: "marked-range",
          start: 0,
          end: 10,
          chromeStyle: Object.freeze({
            background: Object.freeze({ kind: "solid", color: "#fde68a" }),
          }),
          chromeGeometry: "tight" as const,
          transientKey: "marked-range",
          transientStyle: Object.freeze({
            hover: Object.freeze({
              background: Object.freeze({ kind: "solid", color: "#facc15" }),
            }),
          }),
        }),
      ]),
    });
    const tightChromeLayout = Object.freeze({
      ...layout,
      blocks: Object.freeze([tightChromeBlock]),
    });
    const background = compileCanvasPrimitiveDisplayList({
      layout: tightChromeLayout,
      cssWidth: tightChromeLayout.width,
      cssHeight: tightChromeLayout.height,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: null,
      showCaret: false,
      interactionState: {
        hoveredKey: "marked-range",
        pressedKey: null,
      },
      pass: "background",
    });
    expect(
      background.commands
        .filter((command) => command.kind === "chrome")
        .map(({ operation }) => ({
          rect: operation.rect,
          color:
            operation.kind === "fill" && operation.paint.kind === "solid"
              ? operation.paint.color
              : null,
        })),
    ).toEqual([
      {
        rect: {
          x: firstLine.x,
          y: firstLine.y + 5,
          width: firstLine.width,
          height: 10,
        },
        color: "#facc15",
      },
      {
        rect: {
          x: secondLine.x,
          y: secondLine.y + 2,
          width: secondLine.width,
          height: 16,
        },
        color: "#facc15",
      },
    ]);
  });

  it("unifies tight chrome heights of mixed-font runs on one line", () => {
    const layoutOptions = paintLayoutOptions(200);
    const layout = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "mixed-font-chrome",
          text: "abcdefghij",
          options: layoutOptions,
        }),
      ],
      layoutOptions,
    );
    const block = layout.blocks[0]!;
    const line = block.lines[0]!;
    const rect = (x: number, y: number, height: number) =>
      Object.freeze({
        x,
        y: line.y + y,
        width: 30,
        height,
        direction: "ltr" as const,
      });
    const mixedParagraph = Object.create(block.paragraph!, {
      selectionRects: {
        value: () =>
          Object.freeze({
            sourceRange: Object.freeze({ start: 0, end: 10 }),
            paragraphRange: Object.freeze({ start: 0, end: 10 }),
            // CJK-like run taller than the Latin runs beside it.
            rects: Object.freeze([
              rect(0, 3, 14),
              rect(30, 1, 18),
              rect(60, 3, 14),
            ]),
          }),
      },
    });
    const mixed: BlockLayout = Object.freeze({
      ...block,
      paragraph: mixedParagraph,
    });
    expect(textRangeChromeRects(mixed, 0, 10)).toEqual([
      { x: 0, y: line.y + 1, width: 30, height: 18 },
      { x: 30, y: line.y + 1, width: 30, height: 18 },
      { x: 60, y: line.y + 1, width: 30, height: 18 },
    ]);
  });

  it("unifies tight chrome heights across runs of one owner", () => {
    const layoutOptions = paintLayoutOptions(200);
    const layout = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "owner-chrome",
          text: "abcdefghij",
          options: layoutOptions,
        }),
      ],
      layoutOptions,
    );
    const block = layout.blocks[0]!;
    const line = block.lines[0]!;
    const paragraph = Object.create(block.paragraph!, {
      selectionRects: {
        value: (range: { start: number; end: number }) =>
          Object.freeze({
            sourceRange: range,
            paragraphRange: range,
            rects: Object.freeze([
              Object.freeze({
                x: range.start * 10,
                y: line.y + (range.start === 3 ? 4 : 1),
                width: (range.end - range.start) * 10,
                height: range.start === 3 ? 12 : 18,
                direction: "ltr" as const,
              }),
            ]),
          }),
      },
    });
    const style = Object.freeze({
      background: Object.freeze({ kind: "solid" as const, color: "#eef" }),
    });
    const run = (key: string, start: number, end: number) =>
      Object.freeze({
        key,
        start,
        end,
        chromeStyle: style,
        chromeGeometry: "tight" as const,
        chromeOwnerKey: "owner",
      });
    const owned: BlockLayout = Object.freeze({
      ...block,
      paragraph,
      textRuns: Object.freeze([
        run("a", 0, 3),
        run("b", 3, 7),
        run("c", 7, 10),
      ]),
    });
    const compiled = compileCanvasPrimitiveDisplayList({
      layout: Object.freeze({ ...layout, blocks: Object.freeze([owned]) }),
      cssWidth: layout.width,
      cssHeight: layout.height,
      dpr: 1,
      zoom: 1,
      color: "#111",
      background: "#fff",
      caret: null,
      selection: null,
      showCaret: false,
      pass: "background",
    });
    const heights = compiled.commands
      .filter((command) => command.kind === "chrome")
      .map(({ operation }) => [operation.rect.y, operation.rect.height]);
    expect(heights).toEqual([
      [line.y + 1, 18],
      [line.y + 1, 18],
      [line.y + 1, 18],
    ]);
  });

  it("paints a measured block-break marker for a selected empty paragraph", () => {
    const editor = createEditor({
      namespace: "empty-selection-paint-test",
      onError: (error) => {
        throw error;
      },
      nodes: [],
    });
    editor.update(
      () => {
        $getRoot().clear().append($createParagraphNode());
      },
      { discrete: true },
    );
    const layout = layoutEditorState(
      editor.getEditorState(),
      paintLayoutOptions(200, 8),
    );
    const block = layout.blocks[0]!;
    const line = block.lines[0]!;
    const { ctx, fillRects } = makeRecordingContext();
    const canvas = { width: 0, height: 0 } as HTMLCanvasElement;

    executeCanvasDisplayListForTest(ctx, canvas, {
      layout,
      cssWidth: layout.width,
      cssHeight: layout.height,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: {
        segments: [
          {
            blockKey: block.key,
            start: 0,
            end: 0,
            includesBlockBreak: true,
          },
        ],
      },
      showCaret: false,
    });

    expect(
      fillRects.find(
        (rect) =>
          rect.fillStyle === "rgba(37, 99, 235, 0.28)" &&
          rect.x === line.x &&
          rect.y === line.y,
      ),
    ).toEqual({
      x: line.x,
      y: line.y,
      w: line.height * 0.35,
      h: line.height,
      fillStyle: "rgba(37, 99, 235, 0.28)",
    });
  });

  it("shows selected hard breaks on consecutive empty visual lines", () => {
    const layoutOptions = paintLayoutOptions(200);
    const text = "a\n\nb";
    const layout = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "hard-break-block",
          text,
          options: layoutOptions,
        }),
      ],
      layoutOptions,
    );
    const block = layout.blocks[0]!;
    const emptyLine = block.lines[1]!;

    const rects = selectionHighlightRects(block, 0, 3);

    expect(rects).toContainEqual({
      x: emptyLine.x,
      y: emptyLine.y,
      width: emptyLine.height * 0.35,
      height: emptyLine.height,
    });
  });

  it("paints formal body text, selection, and caret", () => {
    const editor = createEditor({
      namespace: "paint-test",
      onError: (e) => {
        throw e;
      },
      nodes: [],
    });
    editor.update(
      () => {
        const root = $getRoot();
        root.clear();
        const p = $createParagraphNode();
        p.append($createTextNode("Hello Canvas"));
        root.append(p);
      },
      { discrete: true },
    );
    const layout = layoutEditorState(
      editor.getEditorState(),
      paintLayoutOptions(400, 8),
    );
    const block = layout.blocks[0]!;
    const caret = caretRectForOffset(block, 5, 20);
    const { ctx, fillTexts, fillRects } = makeRecordingContext();
    const canvas = {
      clientWidth: 400,
      clientHeight: 200,
      width: 0,
      height: 0,
    } as HTMLCanvasElement;

    const options: CanvasDisplayListInput = {
      layout,
      cssWidth: layout.width,
      cssHeight: layout.height,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret,
      selection: {
        segments: [{ blockKey: block.key, start: 0, end: 5 }],
      } as const,
      showCaret: true,
    };

    executeCanvasDisplayListForTest(ctx, canvas, options);

    expect(fillTexts.some((item) => item.text.includes("Hello"))).toBe(false);
    // background + selection + caret at minimum
    expect(fillRects.length).toBeGreaterThanOrEqual(2);
    const caretPaint = fillRects.find(
      (r) => r.x === caret.x && r.y === caret.y && r.h === caret.height,
    );
    expect(caretPaint).toBeTruthy();
    const selectionPaint = fillRects.find(
      (r) => r.fillStyle === "rgba(37, 99, 235, 0.28)",
    );
    expect(selectionPaint).toBeTruthy();
  });

  it("repaints only blocks intersecting stable damage bands", () => {
    const editor = createEditor({
      namespace: "damage-paint-test",
      onError: (error) => {
        throw error;
      },
      nodes: [],
    });
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append($createTextNode("first")),
            $createParagraphNode().append($createTextNode("second")),
          );
      },
      { discrete: true },
    );
    const layout = layoutEditorState(
      editor.getEditorState(),
      paintLayoutOptions(400, 8),
    );
    const first = layout.blocks[0]!;
    const second = layout.blocks[1]!;
    const { ctx, fillTexts, clearRects, fillRects, operations } =
      makeRecordingContext();
    const canvas = { width: 0, height: 0 } as HTMLCanvasElement;
    const options: CanvasDisplayListInput = {
      layout,
      cssWidth: layout.width,
      cssHeight: layout.height,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: null,
      showCaret: false,
    };

    executeCanvasDisplayListForTest(ctx, canvas, options);
    fillTexts.length = 0;
    clearRects.length = 0;
    fillRects.length = 0;
    operations.length = 0;
    executeCanvasDisplayListForTest(ctx, canvas, {
      ...options,
      damage: [second.box.marginBox],
    });

    expect(fillTexts).toEqual([]);
    expect(first.text).toBe("first");
    expect(clearRects).toHaveLength(1);
    expect(clearRects[0]!.y).toBeLessThanOrEqual(second.box.marginBox.y);
    expect(clearRects[0]!.h).toBeLessThan(layout.height);
  });

  it("repaints content touched by the expanded clear band", () => {
    const editor = createEditor({
      namespace: "expanded-damage-paint-test",
      onError: (error) => {
        throw error;
      },
      nodes: [],
    });
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("first")));
      },
      { discrete: true },
    );
    const layout = layoutEditorState(
      editor.getEditorState(),
      paintLayoutOptions(),
    );
    const block = layout.blocks[0]!;
    const { ctx, fillTexts } = makeRecordingContext();
    const canvas = { width: 0, height: 0 } as HTMLCanvasElement;
    const options: CanvasDisplayListInput = {
      layout,
      cssWidth: layout.width,
      cssHeight: layout.height,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: null,
      showCaret: false,
    };

    executeCanvasDisplayListForTest(ctx, canvas, options);
    fillTexts.length = 0;
    executeCanvasDisplayListForTest(ctx, canvas, {
      ...options,
      damage: [
        {
          x: 0,
          y: block.box.marginBox.y + block.box.marginBox.height,
          width: block.box.marginBox.width,
          height: 1,
        },
      ],
    });

    expect(fillTexts).toEqual([]);
  });

  it("paints a translated complete-line source slice without adjacent lines", () => {
    const editor = createEditor({
      namespace: "fragment-paint-test",
      onError: (error) => {
        throw error;
      },
      nodes: [],
    });
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append($createTextNode("abcdefghijklmno")),
          );
      },
      { discrete: true },
    );
    const layout = layoutEditorState(
      editor.getEditorState(),
      paintLayoutOptions(50),
    );
    const secondLine = layout.blocks[0]!.lines[1]!;
    const { ctx, fillTexts, fillRects, transforms } = makeRecordingContext();
    const canvas = { width: 0, height: 0 } as HTMLCanvasElement;

    executeCanvasDisplayListForTest(ctx, canvas, {
      layout,
      cssWidth: 100,
      cssHeight: 80,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: {
        segments: [
          {
            blockKey: layout.blocks[0]!.key,
            start: 0,
            end: layout.blocks[0]!.text.length,
            includesBlockBreak: true,
          },
        ],
      },
      showCaret: false,
      sourceRect: {
        x: 0,
        y: secondLine.y,
        width: 50,
        height: secondLine.height,
      },
      sourceToTargetMatrix: {
        a: 1,
        b: 0,
        c: 0,
        d: 1,
        e: 10,
        f: 30 - secondLine.y,
      },
    });

    expect(fillTexts).toEqual([]);
    expect(
      fillRects.filter(
        (record) => record.fillStyle === "rgba(37, 99, 235, 0.28)",
      ),
    ).toHaveLength(1);
    expect(transforms.at(-1)).toEqual([1, 0, 0, 1, 10, 30 - secondLine.y]);
  });

  it("maps stable flow-space damage into a translated target slice", () => {
    const editor = createEditor({
      namespace: "fragment-damage-paint-test",
      onError: (error) => {
        throw error;
      },
      nodes: [],
    });
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append($createTextNode("first")),
            $createParagraphNode().append($createTextNode("second")),
            $createParagraphNode().append($createTextNode("third")),
          );
      },
      { discrete: true },
    );
    const layout = layoutEditorState(
      editor.getEditorState(),
      paintLayoutOptions(200),
    );
    const second = layout.blocks[1]!;
    const third = layout.blocks[2]!;
    const sourceRect = {
      x: 0,
      y: second.box.marginBox.y,
      width: layout.width,
      height: layout.height - second.box.marginBox.y,
    };
    const { ctx, fillTexts, clearRects } = makeRecordingContext();
    const canvas = { width: 0, height: 0 } as HTMLCanvasElement;
    const options: CanvasDisplayListInput = {
      layout,
      cssWidth: layout.width,
      cssHeight: sourceRect.height,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: null,
      showCaret: false,
      sourceRect,
      sourceToTargetMatrix: {
        a: 1,
        b: 0,
        c: 0,
        d: 1,
        e: 0,
        f: -sourceRect.y,
      },
    };

    executeCanvasDisplayListForTest(ctx, canvas, options);
    fillTexts.length = 0;
    clearRects.length = 0;
    executeCanvasDisplayListForTest(ctx, canvas, {
      ...options,
      damage: [third.box.marginBox],
    });

    expect(fillTexts).toEqual([]);
    expect(clearRects).toHaveLength(1);
    expect(clearRects[0]!.y).toBeLessThanOrEqual(
      third.box.marginBox.y - sourceRect.y,
    );
    expect(clearRects[0]!.y + clearRects[0]!.h).toBeGreaterThanOrEqual(
      third.box.marginBox.y + third.box.marginBox.height - sourceRect.y,
    );
  });

  it("does not repeat a block marker when a later target starts at its bottom edge", () => {
    const text = "abcdefghij";
    const layoutOptions = paintLayoutOptions(50, 20);
    const layout = stackBlocks(
      [
        Object.freeze({
          ...createDeterministicUnpositionedBlock({
            key: "list-item",
            text,
            options: layoutOptions,
          }),
          key: "list-item",
          type: "list-item",
          marker: createDeterministicBlockMarker({
            blockKey: "list-item",
            text: "•",
            width: 10,
            gap: 4,
            options: layoutOptions,
          }),
        }),
      ],
      layoutOptions,
    );
    const secondLine = layout.blocks[0]!.lines[1]!;
    const { ctx, fillTexts } = makeRecordingContext();
    const canvas = { width: 0, height: 0 } as HTMLCanvasElement;

    executeCanvasDisplayListForTest(ctx, canvas, {
      layout,
      cssWidth: layout.width,
      cssHeight: secondLine.height,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: null,
      showCaret: false,
      sourceRect: {
        x: 0,
        y: secondLine.y,
        width: layout.width,
        height: secondLine.height,
      },
      sourceToTargetMatrix: {
        a: 1,
        b: 0,
        c: 0,
        d: 1,
        e: 0,
        f: -secondLine.y,
      },
    });

    expect(fillTexts).toEqual([]);
  });

  it("paints generic vector markers in stable first-line-centered geometry", () => {
    const layoutOptions = paintLayoutOptions(160);
    const markerVisual = (fallbackText: string, checked: boolean) =>
      Object.freeze({
        kind: "vector" as const,
        fallbackText,
        width: 12,
        height: 12,
        primitives: Object.freeze([
          Object.freeze({
            kind: "path" as const,
            commands: Object.freeze([
              Object.freeze({ kind: "move-to" as const, x: 0, y: 0 }),
              Object.freeze({ kind: "line-to" as const, x: 1, y: 0 }),
              Object.freeze({ kind: "line-to" as const, x: 1, y: 1 }),
              Object.freeze({ kind: "close" as const }),
            ]),
            stroke: Object.freeze({
              paint: Object.freeze({
                kind: "solid" as const,
                color: checked ? "#2563eb" : "#cbd5e1",
              }),
              width: 1,
            }),
          }),
        ]),
      });
    const layout = stackBlocks(
      [
        Object.freeze({
          ...createDeterministicUnpositionedBlock({
            key: "unchecked-item",
            text: "unchecked",
            options: layoutOptions,
          }),
          key: "unchecked-item",
          type: "list-item",
          marker: createDeterministicBlockMarker({
            blockKey: "unchecked-item",
            text: "☐",
            width: 16,
            gap: 8,
            visual: markerVisual("☐", false),
            options: layoutOptions,
          }),
        }),
        Object.freeze({
          ...createDeterministicUnpositionedBlock({
            key: "checked-item",
            text: "checked",
            options: layoutOptions,
          }),
          key: "checked-item",
          type: "list-item",
          marker: createDeterministicBlockMarker({
            blockKey: "checked-item",
            text: "☑",
            width: 16,
            gap: 8,
            visual: markerVisual("☑", true),
            options: layoutOptions,
          }),
        }),
      ],
      layoutOptions,
    );
    const { ctx, fillTexts, vectorCommands, vectorStrokes } =
      makeRecordingContext();
    const canvas = { width: 0, height: 0 } as HTMLCanvasElement;

    executeCanvasDisplayListForTest(ctx, canvas, {
      layout,
      cssWidth: layout.width,
      cssHeight: layout.height,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: null,
      showCaret: false,
    });

    expect(layout.blocks.map((block) => block.marker?.rect.width)).toEqual([
      16, 16,
    ]);
    expect(
      layout.blocks.map((block) => markerVisualRect(block)?.width),
    ).toEqual([12, 12]);
    expect(
      layout.blocks.map((block) => {
        const visual = markerVisualRect(block);
        const line = block.lines[0]!;
        return visual === null
          ? null
          : visual.y + visual.height / 2 - (line.y + line.height / 2);
      }),
    ).toEqual([0, 0]);
    const checkedBlock = layout.blocks[1]!;
    const checkedParagraph = checkedBlock.paragraph!;
    const tightTextTop = checkedBlock.lines[0]!.y + 5;
    const tightTextHeight = 10;
    const tightParagraph = Object.create(checkedParagraph, {
      selectionRects: {
        value: () =>
          Object.freeze({
            sourceRange: Object.freeze({ start: 0, end: 7 }),
            paragraphRange: Object.freeze({ start: 0, end: 7 }),
            rects: Object.freeze([
              Object.freeze({
                x: 0,
                y: tightTextTop - checkedBlock.paragraphOrigin!.y,
                width: checkedBlock.lines[0]!.width,
                height: tightTextHeight,
                direction: "ltr" as const,
              }),
            ]),
          }),
      },
    });
    const tightTextBlock: BlockLayout = Object.freeze({
      ...checkedBlock,
      paragraph: tightParagraph,
    });
    const tightVisual = markerVisualRect(tightTextBlock)!;
    expect(tightVisual.y + tightVisual.height / 2).toBe(
      tightTextTop + tightTextHeight / 2,
    );
    expect(fillTexts).toHaveLength(0);
    expect(vectorCommands).toContain("move-to");
    expect(vectorCommands).toContain("close");
    expect(vectorStrokes).toEqual(["#cbd5e1", "#2563eb"]);
  });

  it("keeps selection in background and preedit underline in overlay", () => {
    const layoutOptions = paintLayoutOptions(100);
    const textRuns: readonly BlockTextRun[] = [
      {
        key: "styled-text",
        start: 0,
        end: 1,
        textStyleLayers: Object.freeze([{ backgroundColor: "#fde68a" }]),
      },
    ];
    const layout = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "styled-block",
          text: "A",
          textRuns,
          options: layoutOptions,
        }),
      ],
      layoutOptions,
    );
    const block = layout.blocks[0]!;
    const options = {
      layout,
      cssWidth: layout.width,
      cssHeight: layout.height,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: {
        segments: [{ blockKey: block.key, start: 0, end: 1 }],
      },
      preedit: { blockKey: block.key, start: 0, end: 1 },
      showCaret: false,
    } satisfies CanvasDisplayListInput;
    const background = compileCanvasPrimitiveDisplayList({
      ...options,
      pass: "background",
    });
    const backgroundColors = background.commands
      .filter((command) => command.kind === "fill-rect")
      .map((command) => command.color);
    // Text-run background is part of the SkParagraph layer, never Canvas2D.
    expect(backgroundColors).not.toContain("#fde68a");
    expect(backgroundColors).toContain("rgba(37, 99, 235, 0.28)");
    expect(backgroundColors).not.toContain("rgba(17, 24, 39, 0.85)");

    const overlay = compileCanvasPrimitiveDisplayList({
      ...options,
      pass: "overlay",
    });
    const overlayColors = overlay.commands
      .filter((command) => command.kind === "fill-rect")
      .map((command) => command.color);
    expect(overlayColors).toContain("rgba(17, 24, 39, 0.85)");
    expect(overlayColors).not.toContain("rgba(37, 99, 235, 0.28)");
  });
});
