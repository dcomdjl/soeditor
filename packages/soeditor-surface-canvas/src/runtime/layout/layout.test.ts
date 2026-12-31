import { describe, expect, it } from "vitest";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  createEditor,
} from "lexical";

import { createDeterministicCanvasGraphicsProvider } from "../../testing.js";
import {
  caretRectForOffset,
  blockForKey,
  blockIndexAtOrBeforeY,
  blocksInVerticalRange,
  hitTestLayout,
} from "@soeditor/render-kernel";
import type {
  CanvasGraphicsProvider,
  ParagraphArtifact,
  LayoutOptions,
} from "@soeditor/render-kernel";
import { layoutEditorState } from "../../testing/layout-editor-state.js";
import {
  createDeterministicLayoutOptions,
  type DeterministicLayoutOptions,
} from "./layout.test-support.js";

/** Fixed metrics: each UTF-16 unit is 10px wide. */
const fixedMeasureText = (text: string): number => text.length * 10;

function options(overrides: DeterministicLayoutOptions = {}): LayoutOptions {
  return createDeterministicLayoutOptions({
    contentWidth: 50,
    padding: 0,
    lineHeight: 20,
    measureText: fixedMeasureText,
    ...overrides,
  });
}

describe("layoutEditorState + hit-test + caret", () => {
  function seedEditor(text: string) {
    const editor = createEditor({
      namespace: "layout-test",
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
        p.append($createTextNode(text));
        root.append(p);
      },
      { discrete: true },
    );
    return editor;
  }

  it("projects EditorState into multi-line block layout", () => {
    const editor = seedEditor("abcdefghij");
    const layout = layoutEditorState(
      editor.getEditorState(),
      options({ contentWidth: 50, padding: 8 }),
    );
    expect(layout.blocks).toHaveLength(1);
    const block = layout.blocks[0]!;
    expect(block.text).toBe("abcdefghij");
    expect(block.lines.length).toBeGreaterThanOrEqual(2);
    expect(block.lines[0]!.x).toBe(8);
    expect(block.textNodeKeys).toHaveLength(1);
    expect(block.textNodeRanges[0]).toEqual({ start: 0, end: 10 });
  });

  it("normalizes a negative native line origin once for stable flow and caret", () => {
    const editor = seedEditor("typographic overhang");
    const baseProvider = createDeterministicCanvasGraphicsProvider({
      unitWidth: 10,
    });
    const graphicsProvider = graphicsProviderWithLineTopOffset(
      baseProvider,
      -0.4,
    );
    const layout = layoutEditorState(
      editor.getEditorState(),
      options({ contentWidth: 240, graphicsProvider }),
    );
    const block = layout.blocks[0]!;

    expect(block.box.marginBox.y).toBe(0);
    expect(block.paragraphOrigin?.y).toBe(0.4);
    expect(block.lines[0]?.y).toBeCloseTo(0);
    expect(block.lines[0]?.nativeRect.y).toBeCloseTo(0);
    expect(block.paragraph?.lines[0]?.rect.y).toBeCloseTo(-0.4);
    expect(caretRectForOffset(block, 0, 20).y).toBeCloseTo(0);
    expect(block.box.marginBox.height).toBeCloseTo(20);
    expect(block.lines.every((line) => line.y >= 0)).toBe(true);
  });

  it("hits the owning structural line after normalizing a negative native origin", () => {
    const editor = seedEditor("abcdefghij");
    const baseProvider = createDeterministicCanvasGraphicsProvider({
      unitWidth: 10,
    });
    const layout = layoutEditorState(
      editor.getEditorState(),
      options({
        contentWidth: 50,
        graphicsProvider: graphicsProviderWithLineTopOffset(baseProvider, -0.4),
      }),
    );
    try {
      const block = layout.blocks[0]!;
      const second = block.lines[1]!;
      const hit = hitTestLayout(layout, second.x + 1, second.y + 0.1);
      expect(hit?.lineIndex).toBe(1);
      expect(hit?.offset).toBe(second.startOffset);
      const caret = caretRectForOffset(block, second.startOffset, 20);
      expect(caret.y).toBeCloseTo(second.y, 5);
    } finally {
      for (const block of layout.blocks) block.paragraph?.dispose();
      baseProvider.dispose();
    }
  });

  it("indexes continuous blocks by key and document Y", () => {
    const editor = createEditor({
      namespace: "flow-index-test",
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
    const layout = layoutEditorState(editor.getEditorState(), options());
    const second = layout.blocks[1]!;

    expect(blockForKey(layout, second.key)).toBe(second);
    expect(blockIndexAtOrBeforeY(layout, second.box.marginBox.y + 1)).toBe(1);
    expect(
      blocksInVerticalRange(
        layout,
        second.box.marginBox.y,
        second.box.marginBox.y + second.box.marginBox.height,
      ).map((block) => block.key),
    ).toEqual([second.key]);
  });

  it("forwards Lexical run styles into the paragraph contract", () => {
    const editor = createEditor({
      namespace: "styled-layout-test",
      onError: (error) => {
        throw error;
      },
    });
    editor.update(
      () => {
        const bold = $createTextNode("aa").toggleFormat("bold");
        $getRoot()
          .clear()
          .append($createParagraphNode().append(bold, $createTextNode("bb")));
      },
      { discrete: true },
    );
    const layout = layoutEditorState(
      editor.getEditorState(),
      options({ contentWidth: 40 }),
    );

    expect(layout.blocks[0]!.paragraph?.textRuns[0]).toMatchObject({
      start: 0,
      end: 2,
      style: { fontWeight: 700 },
    });
  });

  it("hit-tests mid-line using paragraph geometry", () => {
    const editor = seedEditor("abcdefghij");
    const layout = layoutEditorState(
      editor.getEditorState(),
      options({ contentWidth: 50, padding: 0 }),
    );
    const block = layout.blocks[0]!;
    const line = block.lines[0]!;
    // advances are 0,10,20,30,40,50 for "abcde"
    // localX=25 → mid between c(20) and d(30) → after c → offset 3
    const hit = hitTestLayout(layout, line.x + 25, line.y + 5);
    expect(hit).not.toBeNull();
    expect(hit!.offset).toBe(2);
    expect(hit!.block.key).toBe(block.key);
  });

  it("maps top padding and inter-block gaps to the nearest boundary", () => {
    const editor = createEditor({
      namespace: "layout-gap-hit-test",
      onError: (error) => {
        throw error;
      },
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
      options({ contentWidth: 200, padding: 8, lineHeight: 20 }),
    );
    const first = layout.blocks[0]!;
    const second = layout.blocks[1]!;

    expect(hitTestLayout(layout, 8, 0)).toMatchObject({
      block: { key: first.key },
      offset: 0,
    });
    expect(
      hitTestLayout(
        layout,
        8,
        first.box.marginBox.y + first.box.marginBox.height + 1,
      ),
    ).toMatchObject({
      block: { key: first.key },
      offset: first.text.length,
    });
    expect(hitTestLayout(layout, 8, second.box.marginBox.y - 1)).toMatchObject({
      block: { key: second.key },
      offset: 0,
    });
  });

  it("never hit-tests into the middle of an extended grapheme", () => {
    const editor = seedEditor("e\u0301x");
    const layout = layoutEditorState(
      editor.getEditorState(),
      options({ contentWidth: 100, padding: 0 }),
    );
    const line = layout.blocks[0]!.lines[0]!;
    const offsets = new Set<number>();
    for (let x = 0; x <= line.width; x += 1) {
      offsets.add(hitTestLayout(layout, x, line.y + 2)!.offset);
    }
    expect(offsets.has(1)).toBe(false);
    expect(offsets).toEqual(new Set([0, 2, 3]));
  });

  it("caret rect shares paragraph geometry with hit-test", () => {
    const editor = seedEditor("abcdefghij");
    const layout = layoutEditorState(
      editor.getEditorState(),
      options({ contentWidth: 50, padding: 0, lineHeight: 20 }),
    );
    const block = layout.blocks[0]!;
    const caret = caretRectForOffset(block, 3, 20);
    expect(caret.x).toBe(30);
    expect(caret.y).toBe(block.lines[0]!.y);
    expect(caret.height).toBe(20);
  });

  it("derives caret vertical geometry from paragraph line metrics", () => {
    const editor = seedEditor("metric caret");
    const layout = layoutEditorState(
      editor.getEditorState(),
      options({ contentWidth: 200, lineHeight: 24 }),
    );
    const line = layout.blocks[0]!.lines[0]!;
    const caret = caretRectForOffset(layout.blocks[0]!, 0, 24);

    expect(line.height).toBeCloseTo(24);
    expect(line.baseline).toBeCloseTo(line.y + 19.2);
    expect(caret?.y).toBeCloseTo(line.y);
    expect(caret?.height).toBeCloseTo(24);
  });

  it("hard-break paragraphs produce separate visual lines", () => {
    const editor = seedEditor("hi\nthere");
    const layout = layoutEditorState(
      editor.getEditorState(),
      options({ contentWidth: 200, padding: 0 }),
    );
    const lines = layout.blocks[0]!.lines;
    expect(lines.map((l) => l.text)).toEqual(["hi", "there"]);
  });

  it("caret after hard \\n sits on the next line origin (shared with hit-test)", () => {
    // "hi\nthere" → offset 3 is start of "there" (after consumed '\n' at index 2).
    const editor = seedEditor("hi\nthere");
    const layout = layoutEditorState(
      editor.getEditorState(),
      options({ contentWidth: 200, padding: 8, lineHeight: 20 }),
    );
    const block = layout.blocks[0]!;
    expect(block.lines).toHaveLength(2);
    expect(block.lines[0]!.text).toBe("hi");
    expect(block.lines[0]!.endOffset).toBe(3); // consumes '\n'
    expect(block.lines[1]!.text).toBe("there");
    expect(block.lines[1]!.startOffset).toBe(3);

    const caret = caretRectForOffset(block, 3, 20);
    expect(caret.x).toBe(block.lines[1]!.x);
    expect(caret.y).toBe(block.lines[1]!.y);
    expect(caret.x).toBe(8); // padding
    expect(caret.y).toBe(block.lines[0]!.y + 20);

    // Hit-test at the second line origin must resolve the same offset.
    const hit = hitTestLayout(
      layout,
      block.lines[1]!.x + 1,
      block.lines[1]!.y + 2,
    );
    expect(hit).not.toBeNull();
    expect(hit!.offset).toBe(3);
    const caretFromHit = caretRectForOffset(block, hit!.offset, 20);
    expect(caretFromHit).toEqual(caret);
  });

  it("caret at end of hard-break line stays on that line (not next)", () => {
    const editor = seedEditor("hello\nworld");
    const layout = layoutEditorState(
      editor.getEditorState(),
      options({ contentWidth: 200, padding: 0, lineHeight: 20 }),
    );
    const block = layout.blocks[0]!;
    // offset 5 = after 'o' of "hello"; offset 6 = start of "world"
    const endOfHello = caretRectForOffset(block, 5, 20);
    expect(endOfHello.y).toBe(block.lines[0]!.y);
    expect(endOfHello.x).toBe(block.lines[0]!.x + block.lines[0]!.width);

    const startOfWorld = caretRectForOffset(block, 6, 20);
    expect(startOfWorld.y).toBe(block.lines[1]!.y);
    expect(startOfWorld.x).toBe(block.lines[1]!.x);
  });

  it("soft-wrap boundary caret matches hit-test on next line origin", () => {
    // 10 chars × 10px; contentWidth 50 → "abcde" | "fghij", shared offset 5.
    const editor = seedEditor("abcdefghij");
    const layout = layoutEditorState(
      editor.getEditorState(),
      options({ contentWidth: 50, padding: 0, lineHeight: 20 }),
    );
    const block = layout.blocks[0]!;
    expect(block.lines).toHaveLength(2);
    expect(block.lines[0]!.displayEnd).toBe(5);
    expect(block.lines[1]!.startOffset).toBe(5);

    const nextLine = block.lines[1]!;
    const hit = hitTestLayout(layout, nextLine.x + 1, nextLine.y + 2);
    expect(hit).not.toBeNull();
    expect(hit!.offset).toBe(5);
    expect(hit!.affinity).toBe("downstream");
    expect(hit!.lineIndex).toBe(1);

    const caret = caretRectForOffset(block, hit!.offset, 20, hit!.affinity);
    // Downstream affinity: paint on the next wrapped line, not previous line end.
    expect(caret.y).toBe(nextLine.y);
    expect(caret.x).toBe(nextLine.x);
    expect(caret.y).not.toBe(block.lines[0]!.y);
  });

  it("hit-test at end of soft-wrapped line uses upstream affinity with matching caret", () => {
    const editor = seedEditor("abcdefghij");
    const layout = layoutEditorState(
      editor.getEditorState(),
      options({ contentWidth: 50, padding: 0, lineHeight: 20 }),
    );
    const block = layout.blocks[0]!;
    const first = block.lines[0]!;
    // Click near the end of the first visual line.
    const hit = hitTestLayout(layout, first.x + first.width - 1, first.y + 2);
    expect(hit).not.toBeNull();
    expect(hit!.offset).toBe(5);
    expect(hit!.affinity).toBe("upstream");
    const caret = caretRectForOffset(block, hit!.offset, 20, hit!.affinity);
    expect(caret.y).toBe(first.y);
    expect(caret.x).toBe(first.x + first.width);
  });
});

function graphicsProviderWithLineTopOffset(
  base: CanvasGraphicsProvider,
  offset: number,
): CanvasGraphicsProvider {
  return {
    fontRevision: base.fontRevision,
    get disposed(): boolean {
      return base.disposed;
    },
    createParagraph(input): ParagraphArtifact {
      const artifact = base.createParagraph(input);
      return {
        id: artifact.id,
        text: artifact.text,
        width: artifact.width,
        height: artifact.height,
        intrinsicWidths: artifact.intrinsicWidths,
        fontRevision: artifact.fontRevision,
        lines: Object.freeze(
          artifact.lines.map((line) =>
            Object.freeze({
              ...line,
              y: line.y + offset,
              baseline: line.baseline + offset,
            }),
          ),
        ),
        unresolvedCodepoints: artifact.unresolvedCodepoints,
        lineMetricResolution: artifact.lineMetricResolution,
        get disposed(): boolean {
          return artifact.disposed;
        },
        hitTest(x, y) {
          return artifact.hitTest(x, y - offset);
        },
        visualCaretNeighbor(position, affinity, direction) {
          return artifact.visualCaretNeighbor(position, affinity, direction);
        },
        sourceLineRects(range) {
          return artifact.sourceLineRects(range).map((rect) => ({
            ...rect,
            y: rect.y + offset,
          }));
        },
        rangeRects(range) {
          return artifact.rangeRects(range).map((rect) => ({
            ...rect,
            y: rect.y + offset,
          }));
        },
        placeholderRects() {
          return artifact.placeholderRects().map((rect) => ({
            ...rect,
            y: rect.y + offset,
          }));
        },
        paint(surface, x, y) {
          artifact.paint(surface, x, y + offset);
        },
        dispose() {
          artifact.dispose();
        },
        [Symbol.dispose]() {
          artifact.dispose();
        },
      };
    },
    createRasterSurface(canvas, width, height) {
      return base.createRasterSurface(canvas, width, height);
    },
    dispose() {
      base.dispose();
    },
    [Symbol.dispose]() {
      base.dispose();
    },
  };
}
