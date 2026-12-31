import { afterEach, describe, expect, it, vi } from "vitest";
import { getExtensionDependencyFromEditor } from "@lexical/extension";
import {
  $createParagraphNode,
  $createRangeSelection,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  BLUR_COMMAND,
  COMMAND_PRIORITY_LOW,
  FOCUS_COMMAND,
} from "lexical";

import { CanvasSurfaceExtension } from "../extension/canvas-surface-extension.js";
import {
  RESOLVE_CANVAS_SOURCE_RECTS_COMMAND,
  type CanvasSourceViewportRect,
} from "../extension/inline-interaction.js";
import type { CanvasTransientRangeOverlay } from "../extension/canvas-transient-range-overlay.js";
import {
  SurfaceDisposedError,
  getSurfaceCompositionSource,
} from "@soeditor/core";
import { createCanvasTestEditor as createEditor } from "../testing.js";
import type { CanvasGraphicsProvider } from "@soeditor/render-kernel";
import {
  attachTestSurface,
  createDeterministicCanvasGraphicsProvider,
} from "../testing.js";
import { connectedContainer, stubCanvas2d } from "./dom.test-support.js";

function stubAcceptedCanvas2d(
  options: {
    throwOnComposite?: () => boolean;
    onComposite?: () => void;
    onFillRect?: (rect: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly fillStyle: string;
    }) => void;
  } = {},
  canvasPrototype: HTMLCanvasElement = HTMLCanvasElement.prototype,
): () => void {
  return stubCanvas2d(
    {
      fillRect(
        this: { fillStyle: string },
        x: number,
        y: number,
        width: number,
        height: number,
      ) {
        options.onFillRect?.({
          x,
          y,
          width,
          height,
          fillStyle: this.fillStyle,
        });
      },
      drawImage() {
        options.onComposite?.();
        if (options.throwOnComposite?.()) {
          throw new Error("paint failed");
        }
      },
    },
    canvasPrototype,
  );
}

describe("Canvas accepted frame and lifecycle", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("observes source ranges without selection changes and refuses them between accepted frames", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let nodeKey = "";
    editor.update(
      () => {
        const text = $createTextNode("source range");
        nodeKey = text.getKey();
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(1, 3);
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const before = editor.getEditorState();
    const rects: CanvasSourceViewportRect[] = [];
    expect(
      editor.dispatchCommand(RESOLVE_CANVAS_SOURCE_RECTS_COMMAND, {
        nodeKey,
        resolve: (value) => {
          rects.push(...value);
        },
      }),
    ).toBe(true);
    expect(rects.length).toBeGreaterThan(0);
    expect(rects[0]).toMatchObject({
      width: expect.any(Number),
      height: expect.any(Number),
      targetId: expect.any(String),
      placementId: expect.any(String),
    });
    expect(editor.getEditorState()).toBe(before);
    editor.update(
      () => {
        const paragraph = $getRoot().getFirstChildOrThrow();
        if (!$isElementNode(paragraph)) throw new Error("expected paragraph");
        const text = paragraph.getFirstChildOrThrow();
        if ($isTextNode(text)) text.setTextContent("updated source range");
      },
      { discrete: true },
    );
    const staleResolve = vi.fn();
    expect(
      editor.dispatchCommand(RESOLVE_CANVAS_SOURCE_RECTS_COMMAND, {
        nodeKey,
        resolve: staleResolve,
      }),
    ).toBe(false);
    expect(staleResolve).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(
        editor.dispatchCommand(RESOLVE_CANVAS_SOURCE_RECTS_COMMAND, {
          nodeKey,
          resolve: (value) => {
            expect(value.length).toBeGreaterThan(0);
          },
        }),
      ).toBe(true);
    });
  });

  it("rejects ready and rolls back DOM when disposed before the first frame", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });

    surface.dispose();

    await expect(surface.ready).rejects.toBeInstanceOf(SurfaceDisposedError);
    expect(container.childNodes).toHaveLength(0);
  });

  it("accepts an HTMLElement owned by another Window realm", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const container = document.createElement("div");
    Object.defineProperty(container, "clientWidth", { value: 320 });
    Object.defineProperty(container, "clientHeight", { value: 240 });
    document.body.appendChild(container);
    const realmHTMLElement = HTMLElement;
    const ownerWindow = Object.create(window) as Window & typeof globalThis;
    Object.defineProperties(ownerWindow, {
      HTMLElement: { value: realmHTMLElement },
      requestAnimationFrame: {
        value: window.requestAnimationFrame.bind(window),
      },
      cancelAnimationFrame: {
        value: window.cancelAnimationFrame.bind(window),
      },
      ResizeObserver: { value: window.ResizeObserver },
      devicePixelRatio: { value: window.devicePixelRatio },
    });
    const ownerDocument = {
      defaultView: ownerWindow,
      createElement: document.createElement.bind(document),
    } as unknown as Document;
    Object.defineProperty(container, "ownerDocument", {
      value: ownerDocument,
    });
    const editor = createEditor();
    cleanups.push(() => editor.dispose());

    const globalDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      "HTMLElement",
    );
    Object.defineProperty(globalThis, "HTMLElement", {
      configurable: true,
      value: class WrongRealmHTMLElement {},
    });
    let surface: ReturnType<typeof attachTestSurface>;
    try {
      surface = attachTestSurface(editor, { mode: "canvas", container });
    } finally {
      if (globalDescriptor !== undefined) {
        Object.defineProperty(globalThis, "HTMLElement", globalDescriptor);
      }
    }
    cleanups.push(() => surface.dispose());

    await expect(surface.ready).resolves.toBeUndefined();
    expect(container.querySelector("canvas")).not.toBeNull();
  });

  it("rejects a failed first paint, releases resources, and allows reattach", async () => {
    let failPaint = true;
    cleanups.push(stubAcceptedCanvas2d({ throwOnComposite: () => failPaint }));
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const paragraph = $getRoot().getFirstChild();
        if ($isElementNode(paragraph)) {
          paragraph.append($createTextNode("visible"));
        }
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const failed = attachTestSurface(editor, { mode: "canvas", container });

    await expect(failed.ready).rejects.toMatchObject({
      message: "Canvas candidate painting failed",
      diagnosticCode: "SURFACE_RENDER_FAILED",
      stage: "paint",
      capability: "canvas-raster-paint",
    });
    expect(container.childNodes).toHaveLength(0);

    failPaint = false;
    const recovered = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => recovered.dispose());
    await expect(recovered.ready).resolves.toBeUndefined();
  });

  it("reports unsupported persisted text style without exposing its value", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("private document text");
        text.setStyle(
          "background-image: url(https://example.test/private?token=secret)",
        );
        $getRoot().clear().append($createParagraphNode().append(text));
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });

    await expect(surface.ready).rejects.toMatchObject({
      message: "Canvas does not support persisted text semantics",
      diagnosticCode: "UNSUPPORTED_CANVAS_TEXT_STYLE",
      stage: "projection",
      property: "background-image",
      capability: "lexical-text-style",
    });
    expect(surface.getDiagnostics()).toEqual([
      {
        code: "SURFACE_FAILED",
        message: "Canvas does not support persisted text semantics",
        diagnosticCode: "UNSUPPORTED_CANVAS_TEXT_STYLE",
        stage: "projection",
        property: "background-image",
        capability: "lexical-text-style",
      },
    ]);
    expect(JSON.stringify(surface.getDiagnostics())).not.toContain("secret");
  });

  it("restores the preceding accepted frame after a candidate paint failure", async () => {
    let failNextPaint = false;
    cleanups.push(
      stubAcceptedCanvas2d({
        throwOnComposite() {
          if (!failNextPaint) {
            return false;
          }
          failNextPaint = false;
          return true;
        },
      }),
    );
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const paragraph = $getRoot().getFirstChild();
        if ($isElementNode(paragraph)) {
          paragraph.append($createTextNode("visible"));
        }
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const acceptedHeight = container.querySelector("canvas")!.style.height;

    failNextPaint = true;
    editor.update(
      () => {
        const text = $getRoot().getFirstDescendant();
        if (!$isTextNode(text)) {
          throw new Error("expected TextNode fixture");
        }
        text.setTextContent("candidate content ".repeat(100));
        text.selectStart();
      },
      { discrete: true },
    );

    // Reading diagnostics synchronously flushes the failed candidate once. The
    // old visual frame stays mounted, but its stale EditorState grants no input.
    expect(surface.getDiagnostics()).toEqual([]);
    expect(container.childNodes).toHaveLength(1);
    expect(container.querySelector("canvas")!.style.height).toBe(
      acceptedHeight,
    );

    failNextPaint = true;
    container.querySelector("canvas")!.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 200,
        clientY: 10,
        pointerId: 19,
      }),
    );
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.focus.offset).toBe(0);
      }
    });

    surface.refresh();
    expect(surface.getCapabilities().editing).toBe("editable");
    expect(
      Number.parseFloat(container.querySelector("canvas")!.style.height),
    ).toBeGreaterThan(Number.parseFloat(acceptedHeight));
  });

  it("keeps the preceding accepted frame when paragraph derivation fails", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const baseGraphicsProvider = createDeterministicCanvasGraphicsProvider();
    let rejectCandidateParagraph = false;
    const graphicsProvider: CanvasGraphicsProvider = Object.freeze({
      get fontRevision(): number {
        return baseGraphicsProvider.fontRevision;
      },
      get disposed(): boolean {
        return baseGraphicsProvider.disposed;
      },
      createParagraph(
        input: Parameters<CanvasGraphicsProvider["createParagraph"]>[0],
      ) {
        if (rejectCandidateParagraph && input.text.includes("broken")) {
          throw new Error("candidate paragraph failed");
        }
        return baseGraphicsProvider.createParagraph(input);
      },
      createRasterSurface(
        canvas: Parameters<CanvasGraphicsProvider["createRasterSurface"]>[0],
        width: number,
        height: number,
      ) {
        return baseGraphicsProvider.createRasterSurface(canvas, width, height);
      },
      dispose(): void {
        baseGraphicsProvider.dispose();
      },
      [Symbol.dispose](): void {
        baseGraphicsProvider.dispose();
      },
    });
    cleanups.push(() => graphicsProvider.dispose());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("accepted");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { graphicsProvider },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const acceptedHeight = container.querySelector("canvas")!.style.height;

    rejectCandidateParagraph = true;
    editor.update(
      () => {
        const text = $getRoot().getFirstDescendant();
        if (!$isTextNode(text)) {
          throw new Error("expected TextNode fixture");
        }
        text.setTextContent("broken content ".repeat(100));
        text.selectStart();
      },
      { discrete: true },
    );

    expect(surface.getDiagnostics()).toEqual([]);
    expect(container.childNodes).toHaveLength(1);
    expect(container.querySelector("canvas")!.style.height).toBe(
      acceptedHeight,
    );

    container.querySelector("canvas")!.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 200,
        clientY: 10,
        pointerId: 23,
      }),
    );
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.focus.offset).toBe(0);
      }
    });

    rejectCandidateParagraph = false;
    surface.refresh();
    expect(surface.getCapabilities().editing).toBe("editable");
    expect(
      Number.parseFloat(container.querySelector("canvas")!.style.height),
    ).toBeGreaterThan(Number.parseFloat(acceptedHeight));
  });

  it("fails terminally when candidate and rollback paints both fail", async () => {
    let editor: ReturnType<typeof createEditor>;
    let failPaint = false;
    let queuedDuringFailure = false;
    let compositeCount = 0;
    cleanups.push(
      stubAcceptedCanvas2d({
        onComposite() {
          compositeCount += 1;
          if (!failPaint || queuedDuringFailure) {
            return;
          }
          queuedDuringFailure = true;
          editor.update(
            () => {
              const text = $getRoot().getFirstDescendant();
              if ($isTextNode(text)) {
                text.setTextContent("queued while paint fails");
              }
            },
            { discrete: true },
          );
        },
        throwOnComposite: () => failPaint,
      }),
    );
    editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("visible")));
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
    });
    await surface.ready;
    compositeCount = 0;

    failPaint = true;
    surface.refresh();
    await surface.closed;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(queuedDuringFailure).toBe(true);
    expect(compositeCount).toBe(2);
    expect(surface.getDiagnostics()).toMatchObject([
      {
        code: "SURFACE_FAILED",
        message: expect.stringMatching(/preceding accepted frame/i),
        diagnosticCode: "SURFACE_RENDER_FAILED",
        stage: "paint",
        capability: "accepted-frame-recovery",
      },
    ]);
  });

  it("ignores foreign siblings and their input, but detects replacement of an owned input", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const t = $createTextNode("keep");
        $getRoot().clear().append($createParagraphNode().append(t));
        t.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    await surface.ready;
    const host = container.firstElementChild!;
    const input = host.querySelector("textarea")!;
    const extra = document.createElement("input");
    const sibling = document.createElement("span");
    container.prepend(sibling);
    host.insertBefore(extra, input);
    host.prepend(document.createElement("div"));
    surface.refresh();
    expect(surface.getDiagnostics()).toEqual([]);
    const before = editor.getEditorState();
    for (const event of [
      new KeyboardEvent("keydown", {
        key: "Backspace",
        bubbles: true,
        cancelable: true,
      }),
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 10,
        clientY: 10,
        button: 0,
      }),
    ]) {
      expect(extra.dispatchEvent(event)).toBe(true);
    }
    expect(editor.getEditorState()).toBe(before);
    input.replaceWith(input.cloneNode());
    await surface.closed;
    expect(surface.getDiagnostics()).toMatchObject([
      { diagnosticCode: "SURFACE_OWNERSHIP_LOST" },
    ]);
    expect(container.firstChild).toBe(sibling);
  });

  it("rejects reordering of owned canvases before a synchronous scroll can repair it", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("test")));
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    await surface.ready;
    const host = container.firstElementChild!;
    host.append(host.querySelector("canvas")!);
    host.dispatchEvent(new Event("scroll"));
    expect(surface.getDiagnostics()).toMatchObject([
      { diagnosticCode: "SURFACE_OWNERSHIP_LOST" },
    ]);
    await surface.closed;
  });

  it("fails terminally when the framework removes the owned host subtree", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const container = connectedContainer();
    const failed = attachTestSurface(editor, { mode: "canvas", container });
    await failed.ready;

    container.firstChild!.remove();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await failed.closed;
    expect(failed.getCapabilities()).toMatchObject({
      editing: "readonly",
      ime: "unsupported",
    });
    expect(failed.getDiagnostics()).toMatchObject([
      {
        code: "SURFACE_FAILED",
        message: expect.stringMatching(/lost ownership/i),
      },
    ]);

    const recovered = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => recovered.dispose());
    await expect(recovered.ready).resolves.toBeUndefined();
  });

  it("tracks ownership after the Canvas container is reparented", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const initialParent = document.createElement("section");
    const nextParent = document.createElement("section");
    const container = connectedContainer();
    initialParent.append(container);
    document.body.append(initialParent, nextParent);
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    await surface.ready;

    nextParent.append(container);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(surface.getDiagnostics()).toEqual([]);

    container.remove();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await surface.closed;

    expect(surface.getDiagnostics()).toMatchObject([
      {
        code: "SURFACE_FAILED",
        message: expect.stringMatching(/lost ownership/i),
      },
    ]);
  });

  it("keeps Canvas input ownership exclusive from Lexical DOM roots", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const foreignRoot = document.createElement("div");
    document.body.appendChild(foreignRoot);
    editor.setRootElement(foreignRoot);
    const rejectedContainer = connectedContainer();

    expect(() =>
      attachTestSurface(editor, {
        mode: "canvas",
        container: rejectedContainer,
      }),
    ).toThrow(/without a Lexical DOM root/i);

    editor.setRootElement(null);
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    await surface.ready;
    editor.setRootElement(foreignRoot);
    await surface.closed;

    expect(surface.getDiagnostics()).toMatchObject([
      {
        code: "SURFACE_FAILED",
        message: expect.stringMatching(/exclusive input ownership/i),
      },
    ]);
    expect(editor.getRootElement()).toBe(foreignRoot);
    editor.setRootElement(null);
  });

  it("publishes only a frame whose EditorState stayed exact through paint", async () => {
    let compositeCount = 0;
    let editor: ReturnType<typeof createEditor>;
    let changedDuringPaint = false;
    cleanups.push(
      stubAcceptedCanvas2d({
        onComposite() {
          compositeCount += 1;
          if (!changedDuringPaint) {
            changedDuringPaint = true;
            editor.update(
              () => {
                const node = $getRoot().getFirstDescendant();
                if ($isTextNode(node)) {
                  node.setTextContent("B");
                }
              },
              { discrete: true },
            );
          }
        },
      }),
    );
    editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const root = $getRoot();
        root.clear();
        root.append($createParagraphNode().append($createTextNode("A")));
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());

    await surface.ready;

    expect(compositeCount).toBeGreaterThanOrEqual(2);
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("B");
  });

  it("retries when painting changes the stable scroll-host viewport", async () => {
    let changedViewport = false;
    const container = connectedContainer();
    cleanups.push(
      stubAcceptedCanvas2d({
        onComposite() {
          if (!changedViewport) {
            changedViewport = true;
            const host = container.firstElementChild;
            if (!(host instanceof HTMLDivElement)) {
              throw new Error("expected Canvas scroll host");
            }
            Object.defineProperty(host, "offsetWidth", {
              configurable: true,
              value: 300,
            });
          }
        },
      }),
    );
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("visible")));
      },
      { discrete: true },
    );
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());

    await surface.ready;

    expect(changedViewport).toBe(true);
    expect(container.querySelector("canvas")?.style.width).toBe("300px");
  });

  it("synchronously catches up stale EditorState before pointer hit-test", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const root = $getRoot();
        root.clear();
        const paragraph = $createParagraphNode();
        paragraph.append($createTextNode("abcdefghij"));
        root.append(paragraph);
        paragraph.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    editor.update(
      () => {
        const text = $getRoot().getFirstDescendant();
        if ($isTextNode(text)) {
          text.setTextContent("a");
        }
      },
      { discrete: true },
    );

    const canvas = container.querySelector("canvas")!;
    canvas.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 300,
        clientY: 30,
        pointerId: 1,
      }),
    );

    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.focus.offset).toBeLessThanOrEqual(1);
      }
    });
  });

  it("maps pointer coordinates through the rendered Canvas CSS scale", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("abcdefghij");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 240 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const canvas = container.querySelector("canvas")!;
    const renderedHeight = Number.parseFloat(canvas.style.height);
    canvas.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 640,
        bottom: renderedHeight,
        width: 640,
        height: renderedHeight,
        toJSON: () => ({}),
      }) as DOMRect;

    // Formal x=40 (padding 24 + two 8px glyphs) is displayed at client x=80.
    canvas.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 80,
        clientY: 30,
        pointerId: 1,
      }),
    );

    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.focus.offset).toBe(2);
      }
    });
  });

  it("expands the scrollable canvas and backing store when zoomed content is wider", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 240, padding: 24 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const canvas = container.querySelector("canvas")!;

    surface.setZoom(4);
    surface.refresh();

    // At max zoom the minimum 80px content column plus padding is 128px in
    // document space, so the painted surface must scroll to at least 512px.
    expect(Number.parseFloat(canvas.style.width)).toBeGreaterThanOrEqual(512);
    expect(canvas.width).toBeGreaterThanOrEqual(
      Math.floor(512 * window.devicePixelRatio),
    );
  });

  it("blinks the caret overlay without re-running document layout or paint", async () => {
    vi.useFakeTimers();
    cleanups.push(() => vi.useRealTimers());
    let measured = 0;
    cleanups.push(stubAcceptedCanvas2d());
    const graphicsProvider = createDeterministicCanvasGraphicsProvider({
      measureText(text): number {
        measured += 1;
        return text.length * 8;
      },
    });
    cleanups.push(() => graphicsProvider.dispose());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("blink");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { graphicsProvider },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    surface.focus();
    surface.refresh();
    const host = container.firstElementChild!;
    const caretOverlay = host.querySelector<HTMLDivElement>(
      "[data-soeditor-caret-overlay]",
    )!;
    expect(caretOverlay.getAttribute("aria-hidden")).toBe("true");
    expect(caretOverlay.style.display).toBe("block");
    expect(measured).toBeGreaterThan(0);

    measured = 0;
    await vi.advanceTimersByTimeAsync(600);

    expect(caretOverlay.style.display).toBe("none");
    expect(measured).toBe(0);
  });

  it("keeps structural selection markers for empty blocks through the accepted scene", async () => {
    const fillRects: Array<{
      readonly width: number;
      readonly height: number;
      readonly fillStyle: string;
    }> = [];
    cleanups.push(
      stubAcceptedCanvas2d({
        onFillRect: (rect) => fillRects.push(rect),
      }),
    );
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const firstText = $createTextNode("alpha");
        const lastText = $createTextNode("omega");
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append(firstText),
            $createParagraphNode(),
            $createParagraphNode().append(lastText),
          );
        const selection = $createRangeSelection();
        selection.anchor.set(firstText.getKey(), 1, "text");
        selection.focus.set(lastText.getKey(), 2, "text");
        $setSelection(selection);
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
    });
    cleanups.push(() => surface.dispose());

    await surface.ready;

    const structuralMarkers = fillRects.filter(
      (rect) =>
        rect.fillStyle === "rgba(37, 99, 235, 0.28)" &&
        Math.abs(rect.width - rect.height * 0.35) < 0.001,
    );
    // The first paragraph separator and the selected empty paragraph each
    // survive projection, continuous composition, source clipping and paint.
    expect(structuralMarkers).toHaveLength(2);
  });

  it("keeps the caret visible while accepted local input remains active", async () => {
    vi.useFakeTimers();
    cleanups.push(() => vi.useRealTimers());
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("typing");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    surface.focus();
    surface.refresh();
    const host = container.firstElementChild!;
    const ime = host.querySelector<HTMLTextAreaElement>("textarea")!;
    const caretOverlay = host.querySelector<HTMLDivElement>(
      "[data-soeditor-caret-overlay]",
    )!;

    await vi.advanceTimersByTimeAsync(600);
    expect(caretOverlay.style.display).toBe("none");

    ime.dispatchEvent(
      new InputEvent("beforeinput", {
        bubbles: true,
        cancelable: true,
        inputType: "insertText",
        data: "1",
      }),
    );
    surface.refresh();
    expect(caretOverlay.style.display).toBe("block");

    await vi.advanceTimersByTimeAsync(400);
    ime.dispatchEvent(
      new InputEvent("beforeinput", {
        bubbles: true,
        cancelable: true,
        inputType: "insertText",
        data: "2",
      }),
    );
    surface.refresh();

    await vi.advanceTimersByTimeAsync(400);
    expect(caretOverlay.style.display).toBe("block");
    await vi.advanceTimersByTimeAsync(150);
    expect(caretOverlay.style.display).toBe("none");
  });

  it("dispatches standard Lexical focus commands once per Canvas focus transition", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const transitions: string[] = [];
    cleanups.push(
      editor.registerCommand(
        FOCUS_COMMAND,
        (event) => {
          expect(event).toBeInstanceOf(FocusEvent);
          transitions.push("focus");
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
    );
    cleanups.push(
      editor.registerCommand(
        BLUR_COMMAND,
        (event) => {
          expect(event).toBeInstanceOf(FocusEvent);
          transitions.push("blur");
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    surface.focus();
    surface.focus();
    surface.blur();
    surface.blur();

    expect(transitions).toEqual(["focus", "blur"]);
  });

  it("mounts one viewport-backed native label for a current transient range", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let textKey = "";
    editor.update(
      () => {
        const text = $createTextNode("presence");
        textKey = text.getKey();
        $getRoot().clear().append($createParagraphNode().append(text));
      },
      { discrete: true },
    );
    let snapshot: readonly CanvasTransientRangeOverlay[] = [
      {
        id: "remote-1",
        anchor: { key: textKey, offset: 2, type: "text" },
        focus: { key: textKey, offset: 2, type: "text" },
        style: {
          selectionColor: "rgba(255, 0, 0, 0.2)",
          caretColor: "#ff0000",
        },
        label: "Ada",
      },
    ];
    let publish = () => {};
    let snapshotReads = 0;
    const unregister = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output.registerTransientRangeOverlaySource({
      id: "fixture/presence",
      getSnapshot: () => {
        snapshotReads += 1;
        return snapshot;
      },
      subscribe(listener) {
        publish = listener;
        return () => {
          publish = () => {};
        };
      },
    });
    cleanups.push(unregister);
    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    const label = container.querySelector<HTMLElement>(
      "[data-soeditor-transient-range-label]",
    );
    expect(label?.textContent).toBe("Ada");
    expect(label?.style.background).toBe("#ff0000");

    const readsAfterAcceptedFrame = snapshotReads;
    container.firstElementChild!.dispatchEvent(new Event("scroll"));
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    expect(snapshotReads).toBe(readsAfterAcceptedFrame);

    snapshot = [
      {
        ...snapshot[0]!,
        anchor: { key: "stale-key", offset: 0, type: "text" },
        focus: { key: "stale-key", offset: 0, type: "text" },
      },
    ];
    const readsBeforePublish = snapshotReads;
    publish();
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    expect(
      container.querySelector("[data-soeditor-transient-range-label]"),
    ).toBeNull();
    expect(snapshotReads).toBe(readsBeforePublish + 1);

    unregister();
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    expect(
      container.querySelector("[data-soeditor-transient-range-label]"),
    ).toBeNull();
  });

  it("reprojects, measures, and paints only a same-height dirty flow unit", async () => {
    let compositeCount = 0;
    const builtParagraphTexts: string[] = [];
    cleanups.push(
      stubAcceptedCanvas2d({ onComposite: () => (compositeCount += 1) }),
    );
    const baseGraphicsProvider = createDeterministicCanvasGraphicsProvider();
    const graphicsProvider: CanvasGraphicsProvider = Object.freeze({
      get fontRevision(): number {
        return baseGraphicsProvider.fontRevision;
      },
      get disposed(): boolean {
        return baseGraphicsProvider.disposed;
      },
      createParagraph(
        input: Parameters<CanvasGraphicsProvider["createParagraph"]>[0],
      ) {
        builtParagraphTexts.push(input.text);
        return baseGraphicsProvider.createParagraph(input);
      },
      createRasterSurface(
        canvas: Parameters<CanvasGraphicsProvider["createRasterSurface"]>[0],
        width: number,
        height: number,
      ) {
        return baseGraphicsProvider.createRasterSurface(canvas, width, height);
      },
      dispose(): void {
        baseGraphicsProvider.dispose();
      },
      [Symbol.dispose](): void {
        baseGraphicsProvider.dispose();
      },
    });
    cleanups.push(() => graphicsProvider.dispose());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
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
    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { graphicsProvider },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    compositeCount = 0;
    builtParagraphTexts.length = 0;

    editor.update(
      () => {
        const second = $getRoot().getChildAtIndex(1);
        if ($isElementNode(second)) {
          const text = second.getFirstDescendant();
          if ($isTextNode(text)) {
            text.setTextContent("second!");
          }
        }
      },
      { discrete: true },
    );
    // A synchronous frame acquisition must consume the queued incremental
    // candidate without changing refresh() into an implicit full-layout test.
    surface.getCapabilities();

    expect(compositeCount).toBeGreaterThan(0);
    expect(builtParagraphTexts).toContain("second!");
    expect(builtParagraphTexts).not.toContain("first");
    expect(builtParagraphTexts).not.toContain("third");
  });

  it("publishes a collapsed selection-only frame without body layout or paint", async () => {
    let compositeCount = 0;
    let measured = 0;
    cleanups.push(
      stubAcceptedCanvas2d({ onComposite: () => (compositeCount += 1) }),
    );
    const graphicsProvider = createDeterministicCanvasGraphicsProvider({
      measureText(text): number {
        measured += 1;
        return text.length * 8;
      },
    });
    cleanups.push(() => graphicsProvider.dispose());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("selection only");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(0, 0);
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { graphicsProvider },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    compositeCount = 0;
    measured = 0;

    editor.update(
      () => {
        const text = $getRoot().getFirstDescendant();
        if ($isTextNode(text)) {
          text.select(5, 5);
        }
      },
      { discrete: true },
    );
    surface.getCapabilities();

    expect(measured).toBe(0);
    expect(compositeCount).toBe(0);
    const caret = container.querySelector<HTMLDivElement>(
      "[data-soeditor-caret-overlay]",
    );
    expect(caret?.style.display).toBe("none");
  });

  it("rejects invalid Canvas geometry without taking container ownership", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const container = connectedContainer();

    for (const options of [
      { zoom: Number.NaN },
      { width: Number.POSITIVE_INFINITY },
      { height: 0 },
      { padding: -1 },
      { blockGap: Number.POSITIVE_INFINITY },
      { textStyle: { heightMultiplier: Number.NaN } },
    ]) {
      expect(() =>
        attachTestSurface(editor, { mode: "canvas", container, options }),
      ).toThrow(
        /Canvas (?:zoom|width|height|padding|blockGap|textStyle\.heightMultiplier)/u,
      );
      expect(container.childNodes).toHaveLength(0);
    }

    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    expect(() => surface.setZoom(Number.NaN)).toThrow(/positive finite/u);
    expect(surface.getZoom()).toBe(1);
  });

  it("routes beforeinput through Lexical commands and guards disposed methods", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const paragraph = $getRoot().getFirstChild();
        paragraph?.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    await surface.ready;
    if (surface.kind !== "canvas") {
      throw new Error("expected canvas surface");
    }

    const ime = container.querySelector("textarea")!;
    ime.dispatchEvent(
      new InputEvent("beforeinput", {
        bubbles: true,
        cancelable: true,
        inputType: "insertText",
        data: "!",
      }),
    );
    await Promise.resolve();

    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("!");

    ime.value = "!";
    ime.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertText",
        data: "!",
      }),
    );
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("!");

    ime.value = "?";
    ime.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertText",
        data: "?",
      }),
    );
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("!?");

    surface.dispose();
    expect(() => surface.setZoom(2)).toThrow(SurfaceDisposedError);
  });

  it("merges Lexical editor editable state into Canvas input authority", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("A");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const ime = container.querySelector("textarea")!;

    editor.setEditable(false);
    expect(surface.getCapabilities()).toMatchObject({
      editing: "readonly",
      ime: "unsupported",
    });
    const blocked = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "insertText",
      data: "!",
    });
    ime.dispatchEvent(blocked);
    ime.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "Backspace",
      }),
    );
    const compositionStart = new CompositionEvent("compositionstart");
    ime.dispatchEvent(compositionStart);
    const compositionEnd = new CompositionEvent("compositionend");
    Object.defineProperty(compositionEnd, "data", { value: "中" });
    ime.dispatchEvent(compositionEnd);
    await Promise.resolve();
    expect(blocked.defaultPrevented).toBe(true);
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("A");

    editor.setEditable(true);
    expect(surface.getCapabilities().editing).toBe("editable");
    const allowed = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "insertText",
      data: "!",
    });
    ime.dispatchEvent(allowed);
    await Promise.resolve();
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("A!");
  });

  it("commits composition once and consumes a matching trailing input", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const root = $getRoot();
        root.clear();
        const paragraph = $createParagraphNode();
        const text = $createTextNode("A");
        paragraph.append(text);
        root.append(paragraph);
        text.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const composition = getSurfaceCompositionSource(editor);
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    const ime = container.querySelector("textarea")!;
    const compositionEvent = (type: string, data: string): CompositionEvent => {
      const event = new CompositionEvent(type);
      Object.defineProperty(event, "data", { value: data });
      return event;
    };
    ime.dispatchEvent(compositionEvent("compositionstart", ""));
    expect(composition.getSnapshot()).toMatchObject({
      status: "composing",
      surface: "canvas",
      storage: "surface-draft",
      preedit: "",
    });
    const updateEvent = compositionEvent("compositionupdate", "你");
    const endEvent = compositionEvent("compositionend", "你");
    ime.dispatchEvent(updateEvent);
    expect(composition.getSnapshot()).toMatchObject({
      status: "composing",
      preedit: "你",
    });
    ime.dispatchEvent(endEvent);
    expect(composition.getSnapshot()).toMatchObject({ status: "idle" });
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("A你");

    await Promise.resolve();
    ime.value = "你";
    ime.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertCompositionText",
        data: "你",
      }),
    );
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("A你");
  });

  it("publishes idle only after the current Canvas composition commit", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("A");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const composition = getSurfaceCompositionSource(editor);
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    let textSeenAtIdle: string | null = null;
    cleanups.push(
      composition.subscribe(() => {
        if (composition.getSnapshot().status !== "idle") {
          return;
        }
        textSeenAtIdle = editor
          .getEditorState()
          .read(() => $getRoot().getTextContent());
        surface.dispose();
      }),
    );

    const ime = container.querySelector("textarea")!;
    const compositionEvent = (type: string, data: string): CompositionEvent => {
      const event = new CompositionEvent(type);
      Object.defineProperty(event, "data", { value: data });
      return event;
    };
    ime.dispatchEvent(compositionEvent("compositionstart", ""));
    ime.dispatchEvent(compositionEvent("compositionupdate", "你"));
    ime.dispatchEvent(compositionEvent("compositionend", "你"));

    expect(textSeenAtIdle).toBe("A你");
    await expect(surface.closed).resolves.toBeUndefined();
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("A你");

    // A detached old input backend cannot write a second trailing commit.
    ime.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertCompositionText",
        data: "你",
      }),
    );
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("A你");
  });

  it("finishes cancellation cleanup before an idle observer starts a new composition", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("A");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const composition = getSurfaceCompositionSource(editor);
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const ime = container.querySelector("textarea")!;
    const compositionEvent = (type: string, data: string): CompositionEvent => {
      const event = new CompositionEvent(type);
      Object.defineProperty(event, "data", { value: data });
      return event;
    };
    ime.dispatchEvent(compositionEvent("compositionstart", ""));
    ime.dispatchEvent(compositionEvent("compositionupdate", "old"));
    let restarted = false;
    cleanups.push(
      composition.subscribe(() => {
        if (restarted || composition.getSnapshot().status !== "idle") {
          return;
        }
        restarted = true;
        editor.setEditable(true);
        ime.dispatchEvent(compositionEvent("compositionstart", ""));
        ime.value = "new";
        ime.dispatchEvent(compositionEvent("compositionupdate", "new"));
      }),
    );

    editor.setEditable(false);

    expect(restarted).toBe(true);
    expect(composition.getSnapshot()).toMatchObject({
      status: "composing",
      preedit: "new",
    });
    expect(ime.value).toBe("new");

    // The old session's cancellation receipt must not consume the new
    // session's first native input or erase its complete composition buffer.
    ime.value = "newer";
    ime.dispatchEvent(
      new InputEvent("input", {
        inputType: "insertCompositionText",
        isComposing: true,
        data: "er",
      }),
    );
    expect(composition.getSnapshot()).toMatchObject({
      status: "composing",
      preedit: "newer",
    });
    expect(ime.value).toBe("newer");
    ime.dispatchEvent(compositionEvent("compositionend", "新"));
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("A新");
  });

  it("consumes stale composition tails without writing at the new selection", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const root = $getRoot();
        root.clear();
        const paragraph = $createParagraphNode();
        const text = $createTextNode("A");
        paragraph.append(text);
        root.append(paragraph);
        text.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    const compositionEvent = (type: string, data: string): CompositionEvent => {
      const event = new CompositionEvent(type);
      Object.defineProperty(event, "data", { value: data });
      return event;
    };
    const ime = container.querySelector("textarea")!;
    ime.dispatchEvent(compositionEvent("compositionstart", ""));
    ime.dispatchEvent(compositionEvent("compositionupdate", "你"));

    editor.update(
      () => {
        const text = $getRoot().getFirstDescendant();
        if ($isTextNode(text)) {
          text.select(0, 0);
        }
      },
      { discrete: true },
    );
    ime.dispatchEvent(compositionEvent("compositionend", "你"));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    const tailBeforeInput = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "insertText",
      data: "你",
    });
    ime.dispatchEvent(tailBeforeInput);
    expect(tailBeforeInput.defaultPrevented).toBe(true);
    ime.value = "你";
    ime.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertCompositionText",
        data: "你",
      }),
    );
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("A");

    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.anchor.offset).toBe(0);
      }
    });

    const nextBeforeInput = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "insertText",
      data: "你",
    });
    ime.dispatchEvent(nextBeforeInput);
    expect(nextBeforeInput.defaultPrevented).toBe(true);
    await Promise.resolve();
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("你A");
  });

  it("commits Canvas composition after an unrelated editor update", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let secondKey = "";
    editor.update(
      () => {
        const first = $createTextNode("A");
        const second = $createTextNode("B");
        secondKey = second.getKey();
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append(first),
            $createParagraphNode().append(second),
          );
        first.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const ime = container.querySelector("textarea")!;
    const compositionEvent = (type: string, data: string): CompositionEvent => {
      const event = new CompositionEvent(type);
      Object.defineProperty(event, "data", { value: data });
      return event;
    };

    ime.dispatchEvent(compositionEvent("compositionstart", ""));
    ime.dispatchEvent(compositionEvent("compositionupdate", "你"));
    editor.update(
      () => {
        const second = $getRoot()
          .getAllTextNodes()
          .find((node) => node.getKey() === secondKey);
        second?.setTextContent("B remote");
      },
      { discrete: true },
    );
    ime.dispatchEvent(compositionEvent("compositionend", "你"));

    expect(
      editor.getEditorState().read(() =>
        $getRoot()
          .getChildren()
          .map((node) => node.getTextContent()),
      ),
    ).toEqual(["A你", "B remote"]);
  });

  it("fails Canvas composition closed after a same-range text conflict", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("A");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const composition = getSurfaceCompositionSource(editor);
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const ime = container.querySelector("textarea")!;
    const compositionEvent = (type: string, data: string): CompositionEvent => {
      const event = new CompositionEvent(type);
      Object.defineProperty(event, "data", { value: data });
      return event;
    };

    ime.dispatchEvent(compositionEvent("compositionstart", ""));
    ime.dispatchEvent(compositionEvent("compositionupdate", "你"));
    editor.update(
      () => {
        const text = $getRoot().getFirstDescendant();
        if ($isTextNode(text)) {
          text.setTextContent("A!");
          text.selectEnd();
        }
      },
      { discrete: true },
    );
    ime.dispatchEvent(compositionEvent("compositionend", "你"));

    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("A!");
    expect(composition.getSnapshot()).toMatchObject({ status: "idle" });
  });

  it("clears an unmatched composition receipt on an explicit new key interaction", async () => {
    cleanups.push(stubAcceptedCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("A");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const ime = container.querySelector("textarea")!;
    const compositionEvent = (type: string, data: string): CompositionEvent => {
      const event = new CompositionEvent(type);
      Object.defineProperty(event, "data", { value: data });
      return event;
    };
    ime.dispatchEvent(compositionEvent("compositionstart", ""));
    ime.dispatchEvent(compositionEvent("compositionend", "你"));
    ime.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Unidentified" }),
    );

    const plainInput = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "insertText",
      data: "你",
    });
    ime.dispatchEvent(plainInput);
    await Promise.resolve();

    expect(plainInput.defaultPrevented).toBe(true);
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("A你你");
  });
});
