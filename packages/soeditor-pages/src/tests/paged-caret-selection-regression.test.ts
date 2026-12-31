// @vitest-environment happy-dom

import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  defineExtension,
  type LexicalEditor,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import {
  attachTestSurface,
  createCanvasContextRecorder,
  createDeterministicCanvasGraphicsProvider,
  createTestEditor,
  type CanvasContextRecorder,
  type CanvasContextRecord,
} from "@soeditor/testing";

import { PagesExtension } from "../extension.js";
import { getPagesLayoutSummary } from "../headless/layout-summary.js";
import { $createPageSectionNode } from "../document/page-section-node.js";

const SURFACE_WIDTH = 520;
const SURFACE_HEIGHT = 480;
const PAGE_WIDTH = 208;
const PAGE_MARGIN = 24;
const PAGE_CONTENT_HEIGHT = 40;
const PAGE_HEIGHT = PAGE_CONTENT_HEIGHT + PAGE_MARGIN * 2;
const LINE_HEIGHT = 20;
const SELECTION_FILL = "rgba(37, 99, 235, 0.28)";

const PagedParagraphRegressionExtension = defineExtension({
  name: "@soeditor/pages/tests/PagedParagraphRegression",
  dependencies: [PagesExtension],
});

type TestEditor = ReturnType<typeof createTestEditor>;
type TestSurface = ReturnType<typeof attachTestSurface>;
type CanvasTestSurface = Extract<TestSurface, { readonly kind: "canvas" }>;

interface PagedRuntime {
  readonly surface: CanvasTestSurface;
  readonly host: HTMLElement;
  readonly container: HTMLDivElement;
  readonly recorderFor: (canvas: HTMLCanvasElement) => CanvasContextRecorder;
}

describe("Pages caret and selection regression", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("follows the typed caret across a plain paragraph seam into the second page", async () => {
    const editor = createTestEditor(PagedParagraphRegressionExtension);
    cleanups.push(() => editor.dispose());
    let pageKey = "";
    let textKey = "";

    editor.update(
      () => {
        const page = createPage();
        pageKey = page.getKey();
        const text = $createTextNode("u".repeat(41));
        textKey = text.getKey();
        page.clear().append($createParagraphNode().append(text));
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );

    const runtime = await attachPagedRuntime(editor, cleanups);
    expect(runtime.surface.getDiagnostics()).toEqual([]);
    expect(getPagesLayoutSummary(editor)?.pageCount).toBe(2);
    expect(pageTargetIds(runtime.container)).toEqual([
      `page:${pageKey}:1`,
      `page:${pageKey}:2`,
    ]);

    const textarea = textareaOf(runtime.container);
    const caretOverlay = caretOverlayOf(runtime.container);
    const page1 = pageCanvas(runtime.container, pageKey, 1);
    const page2 = pageCanvas(runtime.container, pageKey, 2);

    clickCanvas(page1, { x: PAGE_MARGIN + 100, y: PAGE_MARGIN + 30 });
    runtime.surface.getCapabilities();
    await nextAnimationFrame();
    expectCollapsedTextPoint(editor, textKey, 32);
    expect(Number.parseFloat(textarea.style.top)).toBeLessThan(
      Number.parseFloat(page2.style.top),
    );
    expect(Number.parseFloat(caretOverlay.style.top)).toBeLessThan(
      Number.parseFloat(page2.style.top),
    );

    expect(
      beforeInput(textarea, "insertText", "XYZ".repeat(3)).defaultPrevented,
    ).toBe(true);
    runtime.surface.getCapabilities();
    await nextAnimationFrame();

    expect(runtime.surface.getDiagnostics()).toEqual([]);
    expect(getPagesLayoutSummary(editor)?.pageCount).toBe(2);
    expectCollapsedTextPoint(editor, textKey, 41);
    const caretTop = Number.parseFloat(textarea.style.top);
    const page2Top = Number.parseFloat(
      pageCanvas(runtime.container, pageKey, 2).style.top,
    );
    expect(caretTop).toBeGreaterThanOrEqual(page2Top);
    expect(caretTop).toBeLessThan(page2Top + PAGE_HEIGHT);
    const visibleCaretTop = Number.parseFloat(caretOverlay.style.top);
    expect(visibleCaretTop).toBeGreaterThanOrEqual(page2Top);
    expect(visibleCaretTop).toBeLessThan(page2Top + PAGE_HEIGHT);
  });

  it("paints a second-page paragraph selection only on the second page", async () => {
    const editor = createTestEditor(PagedParagraphRegressionExtension);
    cleanups.push(() => editor.dispose());
    let pageKey = "";
    let textKey = "";

    editor.update(
      () => {
        const page = createPage();
        pageKey = page.getKey();
        const text = $createTextNode("p".repeat(60));
        textKey = text.getKey();
        page.clear().append($createParagraphNode().append(text));
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );

    const runtime = await attachPagedRuntime(editor, cleanups);
    expect(runtime.surface.getDiagnostics()).toEqual([]);
    expect(getPagesLayoutSummary(editor)?.pageCount).toBe(2);

    const page1 = pageCanvas(runtime.container, pageKey, 1);
    const page2 = pageCanvas(runtime.container, pageKey, 2);

    dragCanvas(
      page2,
      { x: PAGE_MARGIN + 5, y: PAGE_MARGIN + 12 },
      { x: PAGE_MARGIN + 45, y: PAGE_MARGIN + 12 },
    );
    runtime.surface.getCapabilities();
    await nextAnimationFrame();

    expect(runtime.surface.getDiagnostics()).toEqual([]);
    expectRangeTextPoint(editor, textKey, 41, 46);

    expect(selectionFillRects(runtime.recorderFor(page1))).toHaveLength(0);
    expect(
      selectionFillRects(runtime.recorderFor(page2)).length,
    ).toBeGreaterThan(0);
  });
});

function createPage() {
  return $createPageSectionNode({
    format: {
      size: {
        width: PAGE_WIDTH,
        height: PAGE_CONTENT_HEIGHT + PAGE_MARGIN * 2,
      },
      margins: {
        top: PAGE_MARGIN,
        right: PAGE_MARGIN,
        bottom: PAGE_MARGIN,
        left: PAGE_MARGIN,
      },
      headerDistance: 0,
      footerDistance: 0,
    },
  });
}

async function attachPagedRuntime(
  editor: TestEditor,
  cleanups: Array<() => void>,
): Promise<PagedRuntime> {
  const recorders = new WeakMap<HTMLCanvasElement, CanvasContextRecorder>();
  const graphicsProvider = createDeterministicCanvasGraphicsProvider({
    measureText: (text) => text.length * 8,
  });
  cleanups.push(() => graphicsProvider.dispose());
  cleanups.push(stubCanvas2dPerCanvas(recorders));
  const container = connectedContainer();
  const surface = attachTestSurface(editor, {
    mode: "canvas",
    container,
    options: {
      width: SURFACE_WIDTH,
      height: SURFACE_HEIGHT,
      padding: 0,
      textStyle: { heightMultiplier: LINE_HEIGHT / 16 },
      blockGap: 0,
      graphicsProvider,
    },
  });
  if (surface.kind !== "canvas") {
    throw new Error("expected a Canvas Surface");
  }
  cleanups.push(() => surface.dispose());
  await surface.ready;
  const host = container.firstElementChild;
  if (!(host instanceof HTMLElement)) {
    throw new Error("expected a mounted Canvas Surface host");
  }
  return Object.freeze({
    surface,
    host,
    container,
    recorderFor(canvas: HTMLCanvasElement) {
      const recorder = recorders.get(canvas);
      if (recorder === undefined) {
        throw new Error("expected a recorded Canvas element");
      }
      return recorder;
    },
  });
}

function connectedContainer(): HTMLDivElement {
  const container = document.createElement("div");
  Object.defineProperties(container, {
    clientWidth: { value: SURFACE_WIDTH },
    clientHeight: { value: SURFACE_HEIGHT },
  });
  document.body.appendChild(container);
  return container;
}

function stubCanvas2dPerCanvas(
  recorders: WeakMap<HTMLCanvasElement, CanvasContextRecorder>,
): () => void {
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function getContext(
    this: HTMLCanvasElement,
    id: string,
  ) {
    if (id !== "2d") {
      return null;
    }
    const canvas = this;
    let recorder = recorders.get(canvas);
    if (recorder === undefined) {
      recorder = createCanvasContextRecorder();
      recorders.set(canvas, recorder);
    }
    return recorder.context as unknown as CanvasRenderingContext2D;
  } as typeof HTMLCanvasElement.prototype.getContext;
  return () => {
    HTMLCanvasElement.prototype.getContext = original;
  };
}

function pageTargetIds(container: HTMLElement): readonly string[] {
  return Array.from(container.querySelectorAll("canvas"))
    .map((canvas) => canvas.dataset.soeditorCanvasTarget)
    .filter((id): id is string => id !== undefined)
    .sort();
}

function pageCanvas(
  container: HTMLElement,
  pageKey: string,
  pageNumber: number,
): HTMLCanvasElement {
  const targetId = `page:${pageKey}:${pageNumber}`;
  const canvas = Array.from(container.querySelectorAll("canvas")).find(
    (candidate) => candidate.dataset.soeditorCanvasTarget === targetId,
  );
  if (canvas === undefined) {
    throw new Error(`expected mounted Canvas page target ${targetId}`);
  }
  return canvas;
}

function textareaOf(container: HTMLElement): HTMLTextAreaElement {
  const textarea = container.querySelector("textarea");
  if (textarea === null) {
    throw new Error("expected a mounted Canvas native text input");
  }
  return textarea;
}

function caretOverlayOf(container: HTMLElement): HTMLDivElement {
  const caret = container.querySelector<HTMLDivElement>(
    "[data-soeditor-caret-overlay]",
  );
  if (caret === null) {
    throw new Error("expected a mounted Canvas caret overlay");
  }
  return caret;
}

function clickCanvas(
  canvas: HTMLCanvasElement,
  point: Readonly<{ x: number; y: number }>,
): void {
  for (const type of ["pointerdown", "pointerup"] as const) {
    canvas.dispatchEvent(pointerEvent(type, point, 1));
  }
}

function dragCanvas(
  canvas: HTMLCanvasElement,
  from: Readonly<{ x: number; y: number }>,
  to: Readonly<{ x: number; y: number }>,
): void {
  canvas.dispatchEvent(pointerEvent("pointerdown", from, 3));
  canvas.dispatchEvent(pointerEvent("pointermove", to, 3));
  canvas.dispatchEvent(pointerEvent("pointerup", to, 3));
}

function pointerEvent(
  type: "pointerdown" | "pointermove" | "pointerup",
  point: Readonly<{ x: number; y: number }>,
  pointerId: number,
): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX: point.x,
    clientY: point.y,
    pointerId,
  });
}

function beforeInput(
  target: HTMLTextAreaElement,
  inputType: string,
  data: string | null = null,
): InputEvent {
  const event = new InputEvent("beforeinput", {
    bubbles: true,
    cancelable: true,
    inputType,
    data,
  });
  target.dispatchEvent(event);
  return event;
}

function expectCollapsedTextPoint(
  editor: LexicalEditor,
  textKey: string,
  offset: number,
): void {
  editor.getEditorState().read(() => {
    const selection = $getSelection();
    expect($isRangeSelection(selection)).toBe(true);
    if (!$isRangeSelection(selection)) {
      throw new Error("expected a collapsed RangeSelection");
    }
    expect(selection.isCollapsed()).toBe(true);
    expect(selection.focus).toMatchObject({
      key: textKey,
      offset,
      type: "text",
    });
  });
}

function expectRangeTextPoint(
  editor: LexicalEditor,
  textKey: string,
  start: number,
  end: number,
): void {
  editor.getEditorState().read(() => {
    const selection = $getSelection();
    expect($isRangeSelection(selection)).toBe(true);
    if (!$isRangeSelection(selection)) {
      throw new Error("expected a RangeSelection");
    }
    expect(selection.isCollapsed()).toBe(false);
    expect(selection.anchor.key).toBe(textKey);
    expect(selection.focus.key).toBe(textKey);
    const lo = Math.min(selection.anchor.offset, selection.focus.offset);
    const hi = Math.max(selection.anchor.offset, selection.focus.offset);
    expect(lo).toBe(start);
    expect(hi).toBe(end);
  });
}

type SelectionFillRecord = Extract<
  CanvasContextRecord,
  { readonly kind: "fillRect" }
>;

function selectionFillRects(
  recorder: CanvasContextRecorder,
): readonly SelectionFillRecord[] {
  return recorder.records.filter(
    (record): record is SelectionFillRecord =>
      record.kind === "fillRect" && record.fillStyle === SELECTION_FILL,
  );
}

async function nextAnimationFrame(): Promise<void> {
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}
