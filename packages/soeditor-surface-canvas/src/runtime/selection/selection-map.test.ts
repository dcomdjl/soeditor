import { describe, expect, it } from "vitest";
import {
  $createLineBreakNode,
  $createNodeSelection,
  $createParagraphNode,
  $createRangeSelection,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $setSelection,
  createEditor,
  $create,
  $getNodeByKey,
  ElementNode,
  TextNode,
} from "lexical";

import { layoutEditorState } from "../../testing/layout-editor-state.js";
import { hitTestLayout } from "@soeditor/render-kernel";
import { createDeterministicLayoutOptions } from "../layout/layout.test-support.js";
import {
  setCollapsedSelectionFromBlockOffset,
  setRangeSelectionFromBlockOffsets,
} from "./selection-writer.js";
import {
  readCanvasSelectionMapping,
  readSelectionOffsets,
} from "./selection-reader.js";
import {
  $resolveCanvasCaretSourcePoint,
  resolvePoint,
} from "./visual-point-resolver.js";
import {
  readTypingAttributesForPoint,
  resolveInputSelectionPoints,
  resolveVisualGeometry,
} from "./selection-views.js";

class EmptyContextOwner extends ElementNode {
  $config() {
    return this.config("empty-context-owner", { extends: ElementNode });
  }
  isInline() {
    return true;
  }
}
class EmptyContextValue extends TextNode {
  $config() {
    return this.config("empty-context-value", { extends: TextNode });
  }
  isSimpleText() {
    return false;
  }
}

const fixedMeasureText = (text: string): number => text.length * 10;

function options(contentWidth = 200) {
  return createDeterministicLayoutOptions({
    contentWidth,
    padding: 0,
    lineHeight: 20,
    measureText: fixedMeasureText,
  });
}

function makeEditor(paragraphs: string[]) {
  const editor = createEditor({
    namespace: "selection-test",
    onError: (e) => {
      throw e;
    },
    nodes: [],
  });
  editor.update(
    () => {
      const root = $getRoot();
      root.clear();
      for (const text of paragraphs) {
        const p = $createParagraphNode();
        p.append($createTextNode(text));
        root.append(p);
      }
    },
    { discrete: true },
  );
  return editor;
}

describe("selection-map + hit-test", () => {
  it("retains distinct zero-length source owners and rejects invalid addressed endpoints", () => {
    const editor = createEditor({
      nodes: [EmptyContextOwner, EmptyContextValue],
      onError(error) {
        throw error;
      },
    });
    const keys: string[] = [];
    const textKeys: string[] = [];
    let paragraphKey = "";
    editor.update(
      () => {
        const paragraph = $createParagraphNode();
        paragraphKey = paragraph.getKey();
        for (let index = 0; index < 2; index++) {
          const owner = $create(EmptyContextOwner);
          const value = $create(EmptyContextValue);
          keys.push(owner.getKey());
          textKeys.push(value.getKey());
          paragraph.append(owner.append(value));
        }
        $getRoot().append(paragraph);
      },
      { discrete: true },
    );
    const layoutOptions = options();
    try {
      const base = layoutEditorState(
        makeEditor([""]).getEditorState(),
        layoutOptions,
      ).blocks[0]!;
      const block = {
        ...base,
        key: paragraphKey,
        inlineFormattingRuns: keys.map((key) => ({
          key,
          start: 0,
          end: 0,
          width: 40,
        })),
        sourceRanges: textKeys.map((key, index) => ({
          key,
          type: "text" as const,
          start: 0,
          end: 0,
          formattingContextKey: keys[index]!,

          sourceStart: 0,
          sourceEnd: 0,
          mapping: "identity" as const,
        })),
      };
      setRangeSelectionFromBlockOffsets(
        editor,
        block,
        0,
        block,
        0,
        "downstream",
        "downstream",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { key: keys[0]! },
        { key: keys[1]! },
      );
      const selection = readSelectionOffsets(editor, [block]);
      expect(selection?.collapsed).toBe(false);
      expect(selection?.anchor.formattingContext?.key).toBe(keys[0]);
      expect(selection?.focus.formattingContext?.key).toBe(keys[1]);
      editor.getEditorState().read(() => {
        expect(resolvePoint(block, 0, "downstream", { key: keys[1]! })).toEqual(
          { key: keys[1], offset: 0, type: "element" },
        );
        expect(
          resolvePoint(block, 1, "downstream", { key: keys[1]! }),
        ).toBeNull();
        expect(
          resolvePoint(block, 0, "downstream", { key: "unknown" }),
        ).toBeNull();
        expect(
          resolvePoint(
            {
              ...block,
              inlineFormattingRuns: block.inlineFormattingRuns.slice(1),
            },
            0,
            "downstream",
            { key: keys[0]! },
          ),
        ).toBeNull();
      });
      editor.getEditorState().read(() => {
        for (const [childOffset, sourceKey] of [
          [0, textKeys[0]],
          [1, textKeys[1]],
          [2, textKeys[1]],
        ] as const) {
          expect(
            $resolveCanvasCaretSourcePoint(block, 0, {
              key: paragraphKey,
              type: "element",
              offset: childOffset,
            }),
          ).toEqual({ key: sourceKey, type: "text", offset: 0 });
        }
      });
      editor.update(
        () => {
          $getNodeByKey(keys[0]!)!.remove();
          expect(
            resolvePoint(block, 0, "downstream", { key: keys[0]! }),
          ).toBeNull();
        },
        { discrete: true },
      );
      editor
        .getEditorState()
        .read(() => expect($getNodeByKey(keys[1]!)!.getTextContent()).toBe(""));
    } finally {
      layoutOptions.graphicsProvider.dispose();
    }
  });
  it("maps collapsed hit-test into Lexical selection and reads it back", () => {
    const editor = makeEditor(["abcdefghij"]);
    const layout = layoutEditorState(editor.getEditorState(), options(50));
    const block = layout.blocks[0]!;
    const hit = hitTestLayout(layout, 25, 5);
    expect(hit).not.toBeNull();
    setCollapsedSelectionFromBlockOffset(editor, hit!.block, hit!.offset);

    const visual = readSelectionOffsets(editor, layout.blocks);
    expect(visual).not.toBeNull();
    expect(visual!.collapsed).toBe(true);
    expect(visual!.focus.offset).toBe(hit!.offset);
    expect(visual!.focus.blockKey).toBe(block.key);

    editor.getEditorState().read(() => {
      const sel = $getSelection();
      expect($isRangeSelection(sel)).toBe(true);
      if ($isRangeSelection(sel)) {
        expect(sel.isCollapsed()).toBe(true);
        expect(sel.anchor.offset).toBe(hit!.offset);
      }
    });
  });

  it("maps drag range within a block to Lexical RangeSelection", () => {
    const editor = makeEditor(["abcdefghij"]);
    const layout = layoutEditorState(editor.getEditorState(), options());
    const block = layout.blocks[0]!;
    setRangeSelectionFromBlockOffsets(editor, block, 2, block, 7);

    const visual = readSelectionOffsets(editor, layout.blocks);
    expect(visual).not.toBeNull();
    expect(visual!.collapsed).toBe(false);
    expect(visual!.anchor.offset).toBe(2);
    expect(visual!.focus.offset).toBe(7);

    const geometry = resolveVisualGeometry(layout.blocks, visual);
    expect(geometry.selection).not.toBeNull();
    expect(geometry.selection!.segments).toEqual([
      {
        blockKey: block.key,
        start: 2,
        end: 7,
        includesBlockBreak: false,
      },
    ]);
  });

  it("maps cross-block range into multi-segment paint geometry", () => {
    const editor = makeEditor(["alpha", "beta"]);
    const layout = layoutEditorState(editor.getEditorState(), options());
    expect(layout.blocks).toHaveLength(2);
    const a = layout.blocks[0]!;
    const b = layout.blocks[1]!;
    setRangeSelectionFromBlockOffsets(editor, a, 1, b, 3);

    const visual = readSelectionOffsets(editor, layout.blocks);
    expect(visual).not.toBeNull();
    expect(visual!.collapsed).toBe(false);
    const geometry = resolveVisualGeometry(layout.blocks, visual);
    expect(geometry.selection!.segments.length).toBe(2);
    expect(geometry.selection!.segments[0]).toEqual({
      blockKey: a.key,
      start: 1,
      end: a.text.length,
      includesBlockBreak: true,
    });
    expect(geometry.selection!.segments[1]).toEqual({
      blockKey: b.key,
      start: 0,
      end: 3,
      includesBlockBreak: false,
    });
  });

  it("preserves selected block breaks for empty blocks in a cross-block range", () => {
    const editor = makeEditor(["alpha", "", "omega"]);
    const layout = layoutEditorState(editor.getEditorState(), options());
    const first = layout.blocks[0]!;
    const empty = layout.blocks[1]!;
    const last = layout.blocks[2]!;
    setRangeSelectionFromBlockOffsets(editor, first, 1, last, 2);

    const visual = readSelectionOffsets(editor, layout.blocks);
    const geometry = resolveVisualGeometry(layout.blocks, visual);

    expect(geometry.selection?.segments).toEqual([
      {
        blockKey: first.key,
        start: 1,
        end: first.text.length,
        includesBlockBreak: true,
      },
      {
        blockKey: empty.key,
        start: 0,
        end: 0,
        includesBlockBreak: true,
      },
      {
        blockKey: last.key,
        start: 0,
        end: 2,
        includesBlockBreak: false,
      },
    ]);

    setRangeSelectionFromBlockOffsets(editor, last, 2, first, 1);
    const backwardVisual = readSelectionOffsets(editor, layout.blocks);
    expect(
      resolveVisualGeometry(layout.blocks, backwardVisual).selection?.segments,
    ).toEqual(geometry.selection?.segments);
  });

  it("maps a root sibling boundary to the next direct block start", () => {
    const editor = makeEditor(["A", "B"]);
    const layout = layoutEditorState(editor.getEditorState(), options());
    editor.update(
      () => {
        $getRoot().select(1, 1);
      },
      { discrete: true },
    );

    expect(readSelectionOffsets(editor, layout.blocks)).toEqual({
      anchor: { blockKey: layout.blocks[1]!.key, offset: 0 },
      focus: { blockKey: layout.blocks[1]!.key, offset: 0 },
      collapsed: true,
    });
  });

  it("round-trips split decorations through one canonical structural edge", () => {
    const editor = createEditor({
      namespace: "canonical-boundary-selection-test",
      onError: (error) => {
        throw error;
      },
    });
    let paragraphKey = "";
    let beforeKey = "";
    let valueKey = "";
    let afterKey = "";
    editor.update(
      () => {
        const before = $createTextNode("A");
        const value = $createTextNode("20");
        const after = $createTextNode("B");
        before.setFormat("bold");
        value.setFormat("italic");
        after.setFormat("underline");
        const paragraph = $createParagraphNode().append(before, value, after);
        paragraphKey = paragraph.getKey();
        beforeKey = before.getKey();
        valueKey = value.getKey();
        afterKey = after.getKey();
        $getRoot().clear().append(paragraph);
      },
      { discrete: true },
    );
    const actual = layoutEditorState(editor.getEditorState(), options())
      .blocks[0]!;
    const block = Object.freeze({
      ...actual,
      text: "A商品数量:[20]件后缀B",
      textNodeKeys: Object.freeze([beforeKey, valueKey, afterKey]),
      textNodeRanges: Object.freeze([
        Object.freeze({ start: 0, end: 1 }),
        Object.freeze({ start: 7, end: 9 }),
        Object.freeze({ start: 13, end: 14 }),
      ]),
      sourceRanges: Object.freeze([
        Object.freeze({
          key: beforeKey,
          type: "text" as const,
          start: 0,
          end: 1,
          mapping: "identity" as const,

          sourceStart: 0,
          sourceEnd: 1,
        }),
        Object.freeze({
          key: valueKey,
          type: "element" as const,
          start: 1,
          end: 6,
          mapping: "node-boundary" as const,
          boundaryEdge: "before" as const,

          sourceStart: 0,
          sourceEnd: 0,
        }),
        Object.freeze({
          key: valueKey,
          type: "element" as const,
          start: 6,
          end: 7,
          mapping: "node-boundary" as const,
          boundaryEdge: "before" as const,

          sourceStart: 0,
          sourceEnd: 0,
        }),
        Object.freeze({
          key: valueKey,
          type: "text" as const,
          start: 7,
          end: 9,
          sourceStart: 0,
          sourceEnd: 2,
          mapping: "identity" as const,
        }),
        Object.freeze({
          key: valueKey,
          type: "element" as const,
          start: 9,
          end: 10,
          mapping: "node-boundary" as const,
          boundaryEdge: "after" as const,

          sourceStart: 0,
          sourceEnd: 0,
        }),
        Object.freeze({
          key: valueKey,
          type: "element" as const,
          start: 10,
          end: 11,
          mapping: "node-boundary" as const,
          boundaryEdge: "after" as const,

          sourceStart: 0,
          sourceEnd: 0,
        }),
        Object.freeze({
          key: valueKey,
          type: "element" as const,
          start: 11,
          end: 13,
          mapping: "node-boundary" as const,
          boundaryEdge: "after" as const,

          sourceStart: 0,
          sourceEnd: 0,
        }),
        Object.freeze({
          key: afterKey,
          type: "text" as const,
          start: 13,
          end: 14,
          mapping: "identity" as const,

          sourceStart: 0,
          sourceEnd: 1,
        }),
      ]),
    });

    for (const [offset, expectedElementOffset, expectedVisualOffset] of [
      [3, 1, 1],
      [7, 1, 1],
      [10, 2, 13],
      [11, 2, 13],
      [12, 2, 13],
    ] as const) {
      setCollapsedSelectionFromBlockOffset(editor, block, offset, "upstream");
      const visual = readSelectionOffsets(editor, [block]);
      expect(visual).toEqual({
        anchor: { blockKey: block.key, offset: expectedVisualOffset },
        focus: { blockKey: block.key, offset: expectedVisualOffset },
        collapsed: true,
      });
      expect(resolveVisualGeometry([block], visual)).toMatchObject({
        caretBlockKey: block.key,
        caretOffset: expectedVisualOffset,
      });
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        expect($isRangeSelection(selection)).toBe(true);
        if (!$isRangeSelection(selection)) {
          return;
        }
        expect(selection.anchor).toMatchObject({
          key: paragraphKey,
          offset: expectedElementOffset,
          type: "element",
        });
        const resolved = resolveInputSelectionPoints(
          [block],
          visual!,
          selection.anchor,
          selection.focus,
        );
        expect(resolved?.focus.key).not.toBe(valueKey);
      });
    }
  });

  it("round-trips a source-free text anchor through one canonical visual stop", () => {
    const editor = createEditor({
      namespace: "canonical-anchor-selection-test",
      onError: (error) => {
        throw error;
      },
    });
    let valueKey = "";
    editor.update(
      () => {
        const value = $createTextNode("value");
        valueKey = value.getKey();
        $getRoot().clear().append($createParagraphNode().append(value));
      },
      { discrete: true },
    );
    const actual = layoutEditorState(editor.getEditorState(), options())
      .blocks[0]!;
    const block = Object.freeze({
      ...actual,
      text: "placeholdervalue",
      textNodeKeys: Object.freeze([valueKey]),
      textNodeRanges: Object.freeze([
        Object.freeze({ start: "placeholder".length, end: 16 }),
      ]),
      sourceRanges: Object.freeze([
        Object.freeze({
          key: valueKey,
          type: "text" as const,
          start: 0,
          end: "placeholder".length,
          sourceStart: 0,
          sourceEnd: 0,
          mapping: "anchor" as const,
        }),
        Object.freeze({
          key: valueKey,
          type: "text" as const,
          start: "placeholder".length,
          end: 16,
          sourceStart: 0,
          sourceEnd: "value".length,
          mapping: "identity" as const,
        }),
      ]),
    });

    for (const offset of [0, 3, "placeholder".length] as const) {
      setCollapsedSelectionFromBlockOffset(editor, block, offset, "upstream");
      expect(readSelectionOffsets(editor, [block])).toEqual({
        anchor: { blockKey: block.key, offset: 0 },
        focus: { blockKey: block.key, offset: 0 },
        collapsed: true,
      });
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        expect($isRangeSelection(selection)).toBe(true);
        if ($isRangeSelection(selection)) {
          expect(selection.anchor).toMatchObject({
            key: valueKey,
            offset: 0,
            type: "text",
          });
        }
      });
    }
  });

  it("canonicalizes repeated atomic occurrence visuals to their shared owner edge", () => {
    const editor = createEditor({
      namespace: "repeated-atomic-boundary-selection-test",
      onError: (error) => {
        throw error;
      },
    });
    let ownerKey = "";
    editor.update(
      () => {
        const owner = $createTextNode("owner");
        ownerKey = owner.getKey();
        $getRoot().clear().append($createParagraphNode().append(owner));
      },
      { discrete: true },
    );
    const actual = layoutEditorState(editor.getEditorState(), options())
      .blocks[0]!;
    const beforeBoundary = Object.freeze({
      key: ownerKey,
      type: "node-boundary" as const,
      edge: "before" as const,
    });
    const afterBoundary = Object.freeze({
      key: ownerKey,
      type: "node-boundary" as const,
      edge: "after" as const,
    });
    const visualLayout = (start: number, end: number) =>
      Object.freeze({
        width: end - start,
        height: 1,
        parts: Object.freeze([
          Object.freeze({
            kind: "vector" as const,
            source: Object.freeze({
              kind: "vector" as const,
              fallbackText: "",
              width: 1,
              height: 1,
              primitives: Object.freeze([]),
              selection: beforeBoundary,
            }),
            rect: Object.freeze({ x: 0, y: 0, width: 1, height: 1 }),
          }),
          Object.freeze({
            kind: "vector" as const,
            source: Object.freeze({
              kind: "vector" as const,
              fallbackText: "",
              width: 1,
              height: 1,
              primitives: Object.freeze([]),
              selection: afterBoundary,
            }),
            rect: Object.freeze({ x: 1, y: 0, width: 1, height: 1 }),
          }),
        ]),
      });
    const block = {
      ...actual,
      text: "abcdefghijklmn",
      atomRuns: [
        {
          key: "occurrence-1",
          start: 1,
          end: 5,
          rect: { x: 0, y: 0, width: 4, height: 1 },
          visualOrigin: { x: 0, y: 0 },
          visualLayout: visualLayout(1, 5),
        },
        {
          key: "occurrence-2",
          start: 7,
          end: 13,
          rect: { x: 7, y: 0, width: 6, height: 1 },
          visualOrigin: { x: 7, y: 0 },
          visualLayout: visualLayout(7, 13),
        },
      ],
    } as unknown as typeof actual;

    for (const [boundary, rawOffset, expectedVisualOffset] of [
      [beforeBoundary, 7, 1],
      [afterBoundary, 5, 13],
    ] as const) {
      setCollapsedSelectionFromBlockOffset(
        editor,
        block,
        rawOffset,
        "upstream",
        boundary,
      );
      expect(readSelectionOffsets(editor, [block])).toEqual({
        anchor: { blockKey: block.key, offset: expectedVisualOffset },
        focus: { blockKey: block.key, offset: expectedVisualOffset },
        collapsed: true,
      });
    }
  });

  it("inherits active-edge format/style and resolves inline element seams downstream", () => {
    const editor = createEditor({
      namespace: "selection-typing-attributes-test",
      onError: (error) => {
        throw error;
      },
    });
    let paragraphKey = "";
    let secondKey = "";
    editor.update(
      () => {
        const first = $createTextNode("A");
        first.setFormat("bold");
        first.setStyle("color: red");
        const second = $createTextNode("B");
        secondKey = second.getKey();
        second.setFormat("italic");
        second.setStyle("color: blue");
        const paragraph = $createParagraphNode().append(first, second);
        paragraphKey = paragraph.getKey();
        $getRoot().clear().append(paragraph);
      },
      { discrete: true },
    );
    const layout = layoutEditorState(editor.getEditorState(), options());
    setCollapsedSelectionFromBlockOffset(editor, layout.blocks[0]!, 1);
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.format).toBe(1);
        expect(selection.style).toBe("color: red");
      }
    });

    editor.update(
      () => {
        const selection = $createRangeSelection();
        selection.anchor.set(paragraphKey, 1, "element");
        selection.focus.set(paragraphKey, 1, "element");
        $setSelection(selection);
      },
      { discrete: true },
    );
    const visual = readSelectionOffsets(editor, layout.blocks)!;
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if (!$isRangeSelection(selection)) {
        return;
      }
      const resolved = resolveInputSelectionPoints(
        layout.blocks,
        visual,
        selection.anchor,
        selection.focus,
      );
      expect(resolved?.focus).toEqual({
        key: secondKey,
        offset: 0,
        type: "text",
      });
      expect(
        readTypingAttributesForPoint(resolved!.focus, "downstream"),
      ).toEqual({ format: 2, style: "color: blue" });
    });
  });

  it("maps an empty block element point back to a visual caret", () => {
    const editor = makeEditor([""]);
    const layout = layoutEditorState(editor.getEditorState(), options());
    const block = layout.blocks[0]!;

    setCollapsedSelectionFromBlockOffset(editor, block, 0);

    const visual = readSelectionOffsets(editor.getEditorState(), layout.blocks);
    expect(visual).toEqual({
      anchor: { blockKey: block.key, offset: 0 },
      focus: { blockKey: block.key, offset: 0 },
      collapsed: true,
    });
  });

  it("proves child source endpoints for parent ElementPoints without changing the Lexical selection", () => {
    const editor = makeEditor([]);
    let paragraphKey = "";
    const keys: string[] = [];
    editor.update(
      () => {
        const children = [
          $createTextNode("a"),
          $createLineBreakNode(),
          $createTextNode("b"),
        ];
        keys.push(...children.map((child) => child.getKey()));
        const paragraph = $createParagraphNode().append(...children);
        paragraphKey = paragraph.getKey();
        $getRoot().append(paragraph);
        const selection = $createRangeSelection();
        selection.anchor.set(paragraphKey, 2, "element");
        selection.focus.set(paragraphKey, 2, "element");
        $setSelection(selection);
      },
      { discrete: true },
    );
    const layoutOptions = options();
    try {
      const block = layoutEditorState(editor.getEditorState(), layoutOptions)
        .blocks[0]!;
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        for (const [offset, key, type, sourceOffset] of [
          [0, keys[0], "text", 0],
          [1, keys[1], "element", 0],
          [2, keys[2], "text", 0],
          [3, keys[2], "text", 1],
        ] as const) {
          expect(
            $resolveCanvasCaretSourcePoint(block, offset, {
              key: paragraphKey,
              type: "element",
              offset,
            }),
          ).toEqual({ key, type, offset: sourceOffset });
        }
        expect(
          $resolveCanvasCaretSourcePoint(block, 99, {
            key: paragraphKey,
            type: "element",
            offset: 2,
          }),
        ).toBeNull();
        expect($getSelection()).toBe(selection);
        if (!$isRangeSelection(selection))
          throw new Error("expected RangeSelection");
        expect(selection.anchor).toMatchObject({
          key: paragraphKey,
          type: "element",
          offset: 2,
        });
      });
    } finally {
      layoutOptions.graphicsProvider.dispose();
    }
  });

  it("resolves the trailing source edge of a line-break-only paragraph", () => {
    const editor = makeEditor([]);
    let paragraphKey = "";
    let lineBreakKey = "";
    editor.update(
      () => {
        const lineBreak = $createLineBreakNode();
        lineBreakKey = lineBreak.getKey();
        const paragraph = $createParagraphNode().append(lineBreak);
        paragraphKey = paragraph.getKey();
        $getRoot().append(paragraph);
      },
      { discrete: true },
    );
    const layoutOptions = options();
    try {
      const block = layoutEditorState(editor.getEditorState(), layoutOptions)
        .blocks[0]!;
      editor.getEditorState().read(() => {
        expect(
          $resolveCanvasCaretSourcePoint(block, 1, {
            key: paragraphKey,
            type: "element",
            offset: 1,
          }),
        ).toEqual({ key: lineBreakKey, type: "element", offset: 1 });
      });
    } finally {
      layoutOptions.graphicsProvider.dispose();
    }
  });

  it("disambiguates adjacent node-boundary ranges at a shared visual seam using caret affinity", () => {
    const editor = makeEditor([]);
    let paragraphKey = "";
    let firstKey = "";
    let secondKey = "";
    editor.update(
      () => {
        const first = $createLineBreakNode();
        const second = $createLineBreakNode();
        firstKey = first.getKey();
        secondKey = second.getKey();
        const paragraph = $createParagraphNode().append(first, second);
        paragraphKey = paragraph.getKey();
        $getRoot().append(paragraph);
      },
      { discrete: true },
    );
    const layoutOptions = options();
    try {
      const base = layoutEditorState(editor.getEditorState(), layoutOptions)
        .blocks[0]!;
      const syntheticBlock = {
        ...base,
        sourceRanges: [
          {
            key: firstKey,
            type: "element" as const,
            start: 0,
            end: 2,
            sourceStart: 0,
            sourceEnd: 0,
            mapping: "node-boundary" as const,
            boundaryEdge: "after" as const,
          },
          {
            key: secondKey,
            type: "element" as const,
            start: 2,
            end: 4,
            sourceStart: 0,
            sourceEnd: 0,
            mapping: "node-boundary" as const,
            boundaryEdge: "before" as const,
          },
        ],
      };
      editor.getEditorState().read(() => {
        expect(
          $resolveCanvasCaretSourcePoint(
            syntheticBlock,
            2,
            { key: paragraphKey, type: "element", offset: 1 },
            "downstream",
          ),
        ).toEqual({
          key: secondKey,
          type: "node-boundary",
          edge: "before",
        });
        expect(
          $resolveCanvasCaretSourcePoint(
            syntheticBlock,
            2,
            { key: paragraphKey, type: "element", offset: 1 },
            "upstream",
          ),
        ).toEqual({
          key: firstKey,
          type: "node-boundary",
          edge: "after",
        });
      });
    } finally {
      layoutOptions.graphicsProvider.dispose();
    }
  });

  it("maps element child boundaries without collapsing non-zero offsets to the block end", () => {
    const editor = createEditor({
      namespace: "element-boundary-selection-test",
      onError: (error) => {
        throw error;
      },
    });
    let paragraphKey = "";
    editor.update(
      () => {
        const paragraph = $createParagraphNode();
        paragraphKey = paragraph.getKey();
        paragraph.append(
          $createTextNode("a"),
          $createLineBreakNode(),
          $createTextNode("b"),
        );
        $getRoot().clear().append(paragraph);
      },
      { discrete: true },
    );
    const layout = layoutEditorState(editor.getEditorState(), options());

    editor.update(
      () => {
        const selection = $createRangeSelection();
        selection.anchor.set(paragraphKey, 2, "element");
        selection.focus.set(paragraphKey, 2, "element");
        $setSelection(selection);
      },
      { discrete: true },
    );

    expect(readSelectionOffsets(editor, layout.blocks)).toEqual({
      anchor: { blockKey: paragraphKey, offset: 2 },
      focus: { blockKey: paragraphKey, offset: 2 },
      collapsed: true,
    });
  });

  it("maps a line-break-only block even though it has no text node keys", () => {
    const editor = createEditor({
      namespace: "line-break-selection-test",
      onError: (error) => {
        throw error;
      },
    });
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createLineBreakNode()));
      },
      { discrete: true },
    );
    const layout = layoutEditorState(editor.getEditorState(), options());
    const block = layout.blocks[0]!;
    expect(block.textNodeKeys).toHaveLength(0);

    setCollapsedSelectionFromBlockOffset(editor, block, 1);

    expect(readSelectionOffsets(editor, layout.blocks)).toEqual({
      anchor: { blockKey: block.key, offset: 1 },
      focus: { blockKey: block.key, offset: 1 },
      collapsed: true,
    });
  });

  it("maps an opted-in inline owner NodeSelection across its complete visual range", () => {
    const editor = makeEditor(["value"]);
    const layout = layoutEditorState(editor.getEditorState(), options());
    const block = layout.blocks[0]!;
    const blocks = [
      {
        ...block,
        nodeSelectionRuns: Object.freeze([
          Object.freeze({
            key: block.key,
            start: 0,
            end: block.text.length,
          }),
        ]),
      },
    ];
    editor.update(
      () => {
        const selection = $createNodeSelection();
        selection.add(block.key);
        $setSelection(selection);
      },
      { discrete: true },
    );

    expect(readSelectionOffsets(editor, blocks)).toEqual({
      anchor: { blockKey: block.key, offset: 0 },
      focus: { blockKey: block.key, offset: block.text.length },
      collapsed: false,
    });
    const decoratedAtoms = blocks.map((item) => ({
      ...item,
      atomRuns: [
        {
          key: block.key,
          start: 1,
          end: block.text.length - 1,
          rect: block.box.contentBox,
          visualOrigin: { x: 0, y: 0 },
          visualLayout: { width: 10, height: 20, parts: [] },
        },
      ],
    }));
    expect(readSelectionOffsets(editor, decoratedAtoms)).toEqual({
      anchor: { blockKey: block.key, offset: 0 },
      focus: { blockKey: block.key, offset: block.text.length },
      collapsed: false,
    });
  });

  it("fails closed for non-contiguous atomic NodeSelection ranges", () => {
    const editor = makeEditor(["A", "middle", "B"]);
    const layout = layoutEditorState(editor.getEditorState(), options());
    const selectedKeys = [
      layout.blocks[0]!.textNodeKeys[0]!,
      layout.blocks[2]!.textNodeKeys[0]!,
    ];
    const atomicBlocks = layout.blocks.map((block, index) => ({
      ...block,
      atomRuns:
        index === 0 || index === 2
          ? [
              {
                key: block.textNodeKeys[0]!,
                start: 0,
                end: block.text.length,
                rect: block.box.marginBox,
                visualOrigin: Object.freeze({
                  x: block.box.marginBox.x,
                  y: block.box.marginBox.y,
                }),
                visualLayout: Object.freeze({
                  width: block.box.marginBox.width,
                  height: block.box.marginBox.height,
                  parts: Object.freeze([]),
                }),
              },
            ]
          : [],
    }));
    editor.update(
      () => {
        const selection = $createNodeSelection();
        selectedKeys.forEach((key) => selection.add(key));
        $setSelection(selection);
      },
      { discrete: true },
    );

    expect(readSelectionOffsets(editor, atomicBlocks)).toBeNull();
    expect(
      readCanvasSelectionMapping(editor.getEditorState(), atomicBlocks),
    ).toEqual({ kind: "unmapped-standard" });
  });

  it("distinguishes an empty root from a missing non-empty selection", () => {
    const editor = createEditor({
      namespace: "selection-classification-test",
      onError: (error) => {
        throw error;
      },
    });
    expect(readCanvasSelectionMapping(editor.getEditorState(), [])).toEqual({
      kind: "empty-root",
    });

    editor.update(
      () => {
        $getRoot().append(
          $createParagraphNode().append($createTextNode("content")),
        );
        $setSelection(null);
      },
      { discrete: true },
    );
    expect(readCanvasSelectionMapping(editor.getEditorState(), [])).toEqual({
      kind: "none",
    });
  });
});
