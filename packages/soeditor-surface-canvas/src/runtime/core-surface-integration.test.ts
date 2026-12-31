import { afterEach, describe, expect, it } from "vitest";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
} from "lexical";

import { SurfaceDisposedError } from "@soeditor/core";
import {
  attachTestSurface,
  createCanvasTestEditor as createEditor,
} from "../testing.js";
import { hitTestLayout } from "@soeditor/render-kernel";
import { layoutEditorState } from "../testing/layout-editor-state.js";
import { createDeterministicLayoutOptions } from "./layout/layout.test-support.js";
import {
  createCompositionSession,
  commitCompositionToLexical,
  readCompositionBookmark,
} from "./interaction/ime-composition.js";
import { setRangeSelectionFromBlockOffsets } from "./selection/selection-writer.js";
import { readSelectionOffsets } from "./selection/selection-reader.js";
import { stubCanvas2d } from "./dom.test-support.js";

function connectedEmptyContainer(width = 400, height = 300): HTMLDivElement {
  const container = document.createElement("div");
  Object.defineProperty(container, "clientWidth", { value: width });
  Object.defineProperty(container, "clientHeight", { value: height });
  Object.defineProperty(container, "isConnected", { value: true });
  document.body.appendChild(container);
  return container;
}

const TEXT_CONTEXT = {
  measureText: (text: string) => ({ width: text.length * 8 }),
  fillText() {},
};

describe("createEditor + surface attach", () => {
  const cleanups: Array<() => void | Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
    document.body.replaceChildren();
  });

  it("creates a Lexical-backed editor", () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    expect(editor).toBeTruthy();
    editor.update(() => {
      const root = $getRoot();
      root.clear();
      const p = $createParagraphNode();
      p.append($createTextNode("hello"));
      root.append(p);
    });
    const text = editor.read(() => $getRoot().getTextContent());
    expect(text).toBe("hello");
  });

  it("attaches a canvas surface through the standalone API", async () => {
    cleanups.push(stubCanvas2d(TEXT_CONTEXT));

    const editor = createEditor();
    cleanups.push(() => editor.dispose());

    editor.update(() => {
      const root = $getRoot();
      root.clear();
      const p = $createParagraphNode();
      p.append($createTextNode("canvas bridge"));
      root.append(p);
    });

    const container = connectedEmptyContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    expect(container.querySelector("canvas")).toBeTruthy();
    expect(container.querySelector("textarea")).toBeTruthy();
    expect(surface.kind).toBe("canvas");
    if (surface.kind === "canvas") {
      surface.refresh();
    }
  });

  it("attaches a Canvas surface without decorating the editor", async () => {
    cleanups.push(stubCanvas2d(TEXT_CONTEXT));

    const editor = createEditor();
    cleanups.push(() => editor.dispose());

    const container = connectedEmptyContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    expect(surface.kind).toBe("canvas");
    expect(container.querySelector("canvas")).toBeTruthy();
  });

  it("rejects a second surface until the first is disposed", async () => {
    cleanups.push(stubCanvas2d(TEXT_CONTEXT));

    const editor = createEditor();
    cleanups.push(() => editor.dispose());

    const first = connectedEmptyContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container: first,
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    const second = connectedEmptyContainer();
    expect(() =>
      attachTestSurface(editor, { mode: "canvas", container: second }),
    ).toThrow(/already attached/i);

    await surface.dispose();
    const surface2 = attachTestSurface(editor, {
      mode: "canvas",
      container: second,
    });
    cleanups.push(() => surface2.dispose());
    expect(surface2.kind).toBe("canvas");
  });

  it("releases surface ownership synchronously on dispose", async () => {
    cleanups.push(stubCanvas2d(TEXT_CONTEXT));
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const first = connectedEmptyContainer();
    const second = connectedEmptyContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container: first,
    });
    await surface.ready;

    surface.dispose();
    const replacement = attachTestSurface(editor, {
      mode: "canvas",
      container: second,
    });
    cleanups.push(() => replacement.dispose());

    await expect(replacement.ready).resolves.toBeUndefined();
  });

  it("keeps editor disposal terminal for future surface attachment", () => {
    cleanups.push(stubCanvas2d(TEXT_CONTEXT));
    const editor = createEditor();
    const container = connectedEmptyContainer();

    editor.dispose();

    expect(() =>
      attachTestSurface(editor, { mode: "canvas", container }),
    ).toThrow(SurfaceDisposedError);
    expect(container.childNodes).toHaveLength(0);
  });

  it("runs full layout→paint cycle for multi-line text without throw", async () => {
    cleanups.push(stubCanvas2d(TEXT_CONTEXT));
    const editor = createEditor();
    cleanups.push(() => editor.dispose());

    editor.update(() => {
      const root = $getRoot();
      root.clear();
      const p1 = $createParagraphNode();
      p1.append(
        $createTextNode(
          "Line one with enough characters to soft-wrap on a narrow canvas host.",
        ),
      );
      const p2 = $createParagraphNode();
      p2.append($createTextNode("Second\nparagraph with hard break."));
      root.append(p1, p2);
    });

    const container = connectedEmptyContainer(320, 240);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 240, padding: 12 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    expect(surface.kind).toBe("canvas");
    if (surface.kind !== "canvas") {
      throw new Error("expected canvas");
    }
    surface.refresh();
    surface.focus();
    surface.setZoom(1.1);
    surface.refresh();

    expect(container.querySelector("canvas")).toBeTruthy();
    expect(container.querySelector("textarea")).toBeTruthy();

    // Shipped layout path still projects multi-line content after attach.
    const layout = layoutEditorState(
      editor.getEditorState(),
      createDeterministicLayoutOptions({
        contentWidth: 280,
        padding: 12,
        lineHeight: 24,
        unitWidth: 8,
      }),
    );
    expect(layout.blocks.length).toBe(2);
    expect(layout.blocks[0]!.lines.length).toBeGreaterThanOrEqual(1);
    expect(layout.blocks[1]!.lines.some((l) => l.text.length > 0)).toBe(true);

    const hit = hitTestLayout(
      layout,
      layout.blocks[0]!.lines[0]!.x + 16,
      layout.blocks[0]!.lines[0]!.y + 4,
    );
    expect(hit).not.toBeNull();
  });

  it("pointer-style selection map stays in sync after Lexical range update", async () => {
    cleanups.push(stubCanvas2d(TEXT_CONTEXT));
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(() => {
      const root = $getRoot();
      root.clear();
      const p = $createParagraphNode();
      p.append($createTextNode("abcdefghij"));
      root.append(p);
    });
    const container = connectedEmptyContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    if (surface.kind !== "canvas") {
      throw new Error("expected canvas");
    }

    const layout = layoutEditorState(
      editor.getEditorState(),
      createDeterministicLayoutOptions({
        contentWidth: 200,
        padding: 24,
        lineHeight: 24,
        unitWidth: 8,
      }),
    );
    const block = layout.blocks[0]!;
    setRangeSelectionFromBlockOffsets(editor, block, 2, block, 6);
    surface.refresh();

    const visual = readSelectionOffsets(editor, layout.blocks);
    expect(visual?.collapsed).toBe(false);
    expect(visual?.anchor.offset).toBe(2);
    expect(visual?.focus.offset).toBe(6);
    editor.read(() => {
      const sel = $getSelection();
      expect($isRangeSelection(sel) && !sel.isCollapsed()).toBe(true);
    });
  });

  it("IME composition session commits once after preedit (ownership)", () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const root = $getRoot();
        root.clear();
        const p = $createParagraphNode();
        p.append($createTextNode("ab"));
        root.append(p);
        p.selectEnd();
      },
      { discrete: true },
    );

    const layout = layoutEditorState(
      editor.getEditorState(),
      createDeterministicLayoutOptions({
        contentWidth: 200,
        padding: 0,
        lineHeight: 20,
        unitWidth: 8,
      }),
    );
    const session = createCompositionSession();
    const bookmark = readCompositionBookmark({
      sequence: 1,
      editorState: editor.getEditorState(),
      geometryRevision: 0,
      adapterRevision: 0,
      geometry: {
        viewportWidth: layout.width,
        viewportHeight: layout.height,
        canvasWidth: layout.width,
        canvasHeight: layout.height,
        contentWidth: layout.contentWidth,
        zoom: 1,
        dpr: 1,
        padding: layout.padding,
        lineHeight: layout.lineHeight,
      },
      formalLayout: layout,
      presentedLayout: layout,
    });
    expect(bookmark).not.toBeNull();
    session.begin(bookmark!);
    session.updatePreedit("ni");
    expect(editor.read(() => $getRoot().getTextContent())).toBe("ab");
    session.updatePreedit("你");
    expect(editor.read(() => $getRoot().getTextContent())).toBe("ab");
    const ended = session.end("你");
    expect(ended?.finalText).toBe("你");
    expect(commitCompositionToLexical(editor, ended!)).toBe(true);
    expect(editor.read(() => $getRoot().getTextContent())).toBe("ab你");
  });
});
