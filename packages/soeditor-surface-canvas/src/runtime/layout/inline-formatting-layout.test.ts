import { describe, expect, it } from "vitest";
import {
  createParagraphArtifactStore,
  caretOccurrenceForOffset,
  createBlockBoxGeometry,
  hitTestLayout,
  layoutBlockParagraph,
  resolveCanvasBlockBoxStyle,
  stackBlocks,
  compileCanvasPrimitiveDisplayList,
  compileParagraphRasterDisplayList,
} from "@soeditor/render-kernel";
import type {
  ParagraphArtifact,
  BlockInlineFormattingRun,
  UnpositionedBlock,
} from "@soeditor/render-kernel";
import { createDeterministicLayoutOptions } from "./layout.test-support.js";
import { applyCompositionDraft } from "./draft-layout.js";
import { createDeterministicCanvasGraphicsProvider } from "../../testing.js";

function fixture(
  text: string,
  runs: readonly BlockInlineFormattingRun[],
  width = 100,
) {
  const options = createDeterministicLayoutOptions({
    contentWidth: width,
    unitWidth: 8,
    lineHeight: 20,
  });
  const built = layoutBlockParagraph(
    "paragraph",
    text,
    [],
    [],
    options,
    width,
    undefined,
    true,
    runs,
  );
  const block: UnpositionedBlock = {
    key: "paragraph",
    type: "paragraph",
    text,
    paragraph: built.paragraph,
    paragraphResource: built.resource,
    box: createBlockBoxGeometry(
      resolveCanvasBlockBoxStyle(),
      width,
      built.paragraph.flowHeight,
    ),
    textNodeKeys: ["text"],
    textNodeRanges: [{ start: 0, end: text.length }],
    sourceRanges: [
      {
        key: "text",
        type: "text",
        start: 0,
        end: text.length,
        sourceStart: 0,
        sourceEnd: text.length,
        mapping: "identity" as const,
      },
    ],
    inlineFormattingRuns: runs,
  };
  const layout = stackBlocks([block], options);
  return {
    layout,
    block: layout.blocks[0]!,
    paragraph: built.paragraph,
    dispose: () => options.graphicsProvider.dispose(),
  };
}

describe("source-preserving inline formatting contexts", () => {
  it("keeps an auto-sized owner together in outer flow and preserves inner character geometry", () => {
    const f = fixture("BBBBBBabcdefgh", [{ key: "owner", start: 6, end: 14 }]);
    try {
      expect(
        f.block.lines.map((line) => [line.startOffset, line.endOffset]),
      ).toEqual([
        [0, 6],
        [6, 14],
      ]);
      expect(f.paragraph.inlineContexts?.[0]?.rect.width).toBe(64);
      expect(f.block.sourceRanges).toEqual([
        {
          key: "text",
          type: "text",
          start: 0,
          end: 14,
          sourceStart: 0,
          sourceEnd: 14,
          mapping: "identity" as const,
        },
      ]);
      const caret = caretOccurrenceForOffset(f.block, 9)!;
      expect(caret.rect).toMatchObject({ x: 24, y: 20, height: 20 });
      expect(hitTestLayout(f.layout, 25, 30)).toMatchObject({
        block: f.block,
        offset: 9,
      });
      expect(f.paragraph.selectionRects({ start: 8, end: 10 }).rects).toEqual([
        expect.objectContaining({ x: 16, y: 20, width: 16, height: 20 }),
      ]);
    } finally {
      f.dispose();
    }
  });
  it("uses a multiline inner paragraph's last baseline and keeps its visual lines available", () => {
    const f = fixture(
      "LabcdefghR",
      [{ key: "owner", start: 1, end: 9, width: 32 }],
      200,
    );
    try {
      expect(f.block.lines).toHaveLength(1);
      const context = f.paragraph.inlineContexts![0]!;
      expect(context.paragraph.flowLines).toHaveLength(2);
      const last =
        context.paragraph.lines[context.paragraph.flowLines.at(-1)!.lineIndex]!;
      expect(context.paragraphOrigin.y + last.baseline).toBe(
        f.block.lines[0]!.nativeBaseline,
      );
      const first = caretOccurrenceForOffset(f.block, 2)!;
      const second = caretOccurrenceForOffset(f.block, 6)!;
      expect(second.rect.y - first.rect.y).toBe(20);
      expect(first.rect.height).toBe(20);
      expect(caretOccurrenceForOffset(f.block, 0)!.rect.y).toBe(second.rect.y);
      expect(caretOccurrenceForOffset(f.block, 0)!.rect.height).toBe(20);
      expect(f.block.visualLines).toHaveLength(3);
    } finally {
      f.dispose();
    }
  });
  it("retains explicit outer height without stretching the inner text baseline or clipping overflow", () => {
    for (const height of [10, 60]) {
      const f = fixture(
        "abcdefgh",
        [{ key: "owner", start: 0, end: 8, width: 32, height }],
        200,
      );
      try {
        const context = f.paragraph.inlineContexts![0]!;
        expect(context.rect.height).toBe(height);
        expect(context.paragraph.flowHeight).toBe(40);
        expect(context.paragraphOrigin.y - context.rect.y).toBeCloseTo(
          context.paragraph.nativeOriginY,
        );
        expect(
          f.paragraph.paintBounds.y + f.paragraph.paintBounds.height,
        ).toBeGreaterThanOrEqual(
          context.paragraphOrigin.y + context.paragraph.paintBounds.height,
        );
      } finally {
        f.dispose();
      }
    }
  });
  it("recurses through nested contexts without replacing the real source offsets", () => {
    const f = fixture(
      "LLabcdefghRR",
      [
        { key: "inner", parentKey: "outer", start: 4, end: 8, width: 16 },
        { key: "outer", start: 2, end: 10, width: 48 },
      ],
      200,
    );
    try {
      const outer = f.paragraph.inlineContexts![0]!;
      expect(outer.key).toBe("outer");
      expect(outer.paragraph.inlineContexts?.[0]?.key).toBe("inner");
      const caret = caretOccurrenceForOffset(f.block, 5)!;
      const hit = hitTestLayout(
        f.layout,
        caret.rect.x + 0.5,
        caret.rect.y + caret.rect.height / 2,
      )!;
      expect(hit.offset).toBe(5);
      expect(f.block.sourceRanges![0]).toEqual({
        key: "text",
        type: "text",
        start: 0,
        end: 12,

        sourceStart: 0,
        sourceEnd: 12,
        mapping: "identity" as const,
      });
      const raster = compileParagraphRasterDisplayList({
        layout: f.layout,
        dpr: 1,
        zoom: 1,
      });
      expect(raster.commands).toHaveLength(3);
    } finally {
      f.dispose();
    }
  });
  it("lays out a source-empty context without inserting a character into the document source", () => {
    const f = fixture(
      "LR",
      [{ key: "empty", start: 1, end: 1, width: 40, height: 30 }],
      200,
    );
    try {
      expect(f.paragraph.sourceText).toBe("LR");
      expect(f.paragraph.inlineContexts?.[0]?.paragraph.sourceText).toBe("");
      expect(f.paragraph.inlineContexts?.[0]?.rect).toMatchObject({
        width: 40,
        height: 30,
      });
    } finally {
      f.dispose();
    }
  });
  it("paints each accepted empty context box once and keeps plain/hidden empty sources unpainted", () => {
    const f = fixture(
      "",
      [
        { key: "first", start: 0, end: 0, width: 80, height: 24 },
        { key: "second", start: 0, end: 0, width: 80, height: 24 },
        { key: "plain", start: 0, end: 0, width: 80, height: 24 },
      ],
      320,
    );
    try {
      const border = {
        border: {
          paint: { kind: "solid" as const, color: "#333333" },
          width: 1,
          style: "solid" as const,
        },
      };
      const block = {
        ...f.block,
        textRuns: ["first", "first", "second", "plain", "hidden"].map(
          (key, index) => ({
            key: `text-${index}`,
            start: 0,
            end: 0,
            formattingContextKey: key,
            ...(key === "plain" ? {} : { chromeStyle: border }),
            transientKey: key,
            transientStyle: {
              hover: {
                background: { kind: "solid" as const, color: "#eeeeee" },
              },
            },
          }),
        ),
      };
      const layout = { ...f.layout, blocks: [block] };
      const common = {
        layout,
        cssWidth: 320,
        cssHeight: 100,
        dpr: 1,
        zoom: 1,
        color: "#333333",
        background: "#ffffff",
        caret: null,
        selection: null,
        showCaret: false,
      };
      const foreground = compileCanvasPrimitiveDisplayList({
        ...common,
        pass: "foreground",
      });
      expect(foreground.commands).toHaveLength(2);
      expect(foreground.commands).toEqual([
        expect.objectContaining({
          operation: expect.objectContaining({
            rect: expect.objectContaining({ x: 0, width: 80, height: 24 }),
          }),
        }),
        expect.objectContaining({
          operation: expect.objectContaining({
            rect: expect.objectContaining({ x: 80, width: 80, height: 24 }),
          }),
        }),
      ]);
      const inspectedLayout = {
        ...layout,
        blocks: [
          {
            ...block,
            textRuns: block.textRuns.map((run) => ({
              ...run,
              chromeOwnerKey: run.formattingContextKey,
            })),
          },
        ],
      };
      const inspected = compileCanvasPrimitiveDisplayList({
        ...common,
        layout: inspectedLayout,
        pass: "foreground",
        interactionState: {
          hoveredKey: null,
          pressedKey: null,
          suppressedChromeOwnerKey: "first",
        },
      });
      expect(inspected.commands).toHaveLength(1);
      expect(inspected.commands[0]).toMatchObject({
        kind: "chrome",
        operation: { kind: "stroke", rect: { x: 80, width: 80 } },
      });
      expect(
        compileCanvasPrimitiveDisplayList({ ...common, pass: "background" })
          .commands,
      ).toHaveLength(0);
      expect(hitTestLayout(layout, 120, 12)?.transientKey).toBe("second");
      expect(f.paragraph.selectionRects({ start: 0, end: 0 }).rects).toEqual(
        [],
      );
    } finally {
      f.dispose();
    }
  });
  it("keeps IME draft text inside its formatting context and preserves the formal sources", () => {
    const f = fixture(
      "LabcdefghR",
      [{ key: "owner", start: 1, end: 9, width: 32 }],
      200,
    );
    const options = createDeterministicLayoutOptions({
      contentWidth: 200,
      unitWidth: 8,
      lineHeight: 20,
    });
    try {
      const draft = applyCompositionDraft(
        f.layout,
        {
          blockKey: "paragraph",
          startOffset: 3,
          endOffset: 5,
          preedit: "123456",
        },
        options,
      );
      const changed = draft.blocks[0]!;
      expect(changed.text).toBe("Lab123456efghR");
      expect(changed.paragraph?.inlineContexts?.[0]?.paragraph.sourceText).toBe(
        "ab123456efgh",
      );
      expect(changed.inlineFormattingRuns?.[0]).toMatchObject({
        start: 1,
        end: 13,
        width: 32,
      });
      expect(changed.lines).toHaveLength(1);
      expect(f.block.text).toBe("LabcdefghR");
      expect(f.block.sourceRanges).toEqual([
        {
          key: "text",
          type: "text",
          start: 0,
          end: 10,
          sourceStart: 0,
          sourceEnd: 10,
          mapping: "identity" as const,
        },
      ]);
    } finally {
      f.dispose();
      options.graphicsProvider.dispose();
    }
  });
  it("uses captured source identity to distinguish content and surrounding flow at a shared IME seam", () => {
    for (const sourceKey of ["value", "outside"]) {
      const f = fixture(
        "LabR",
        [{ key: "owner", start: 1, end: 3, width: 32 }],
        200,
      );
      const options = createDeterministicLayoutOptions({
        contentWidth: 200,
        unitWidth: 8,
        lineHeight: 20,
      });
      const block = {
        ...f.block,
        intrinsic: {
          ...f.block.intrinsic,
          sourceRanges: [
            {
              key: "value",
              type: "text" as const,
              start: 1,
              end: 3,
              sourceStart: 0,
              sourceEnd: 2,
              mapping: "identity" as const,
            },
            {
              key: "outside",
              type: "text" as const,
              start: 3,
              end: 4,
              sourceStart: 0,
              sourceEnd: 1,
              mapping: "identity" as const,
            },
          ],
        },
      };
      try {
        const draft = applyCompositionDraft(
          { ...f.layout, blocks: [block] },
          {
            blockKey: "paragraph",
            startOffset: 3,
            endOffset: 3,
            preedit: "xy",
            sourceKey,
          },
          options,
        );
        expect(
          draft.blocks[0]?.paragraph?.inlineContexts?.[0]?.paragraph.sourceText,
        ).toBe(sourceKey === "value" ? "abxy" : "ab");
      } finally {
        f.dispose();
        options.graphicsProvider.dispose();
      }
    }
  });
  it("preserves explicit block height through IME draft relayout", () => {
    const f = fixture("abcd", [], 200);
    const options = createDeterministicLayoutOptions({
      contentWidth: 200,
      unitWidth: 8,
      lineHeight: 20,
    });
    const block = {
      ...f.block,
      intrinsic: { ...f.block.intrinsic, explicitContentHeight: 60 },
    };
    try {
      const draft = applyCompositionDraft(
        { ...f.layout, blocks: [block] },
        { blockKey: "paragraph", startOffset: 2, endOffset: 2, preedit: "xy" },
        options,
      );
      expect(draft.blocks[0]?.box.contentBox.height).toBe(60);
    } finally {
      f.dispose();
      options.graphicsProvider.dispose();
    }
  });

  it.each([
    [
      { key: "second" },
      ["", "xy"],
      [
        [0, 0],
        [0, 2],
      ],
    ],
    [
      { key: "first", edge: "before" },
      ["", ""],
      [
        [2, 2],
        [2, 2],
      ],
    ],
    [
      { key: "second", edge: "before" },
      ["", ""],
      [
        [0, 0],
        [2, 2],
      ],
    ],
    [
      { key: "second", edge: "after" },
      ["", ""],
      [
        [0, 0],
        [0, 0],
      ],
    ],
  ] as const)(
    "keeps empty-context IME draft ownership for %j",
    (formattingContext, values, ranges) => {
      const f = fixture(
        "",
        [
          { key: "first", start: 0, end: 0, width: 40 },
          { key: "second", start: 0, end: 0, width: 40 },
        ],
        200,
      );
      const options = createDeterministicLayoutOptions({
        contentWidth: 200,
        unitWidth: 8,
        lineHeight: 20,
      });
      try {
        const draft = applyCompositionDraft(
          f.layout,
          {
            blockKey: "paragraph",
            startOffset: 0,
            endOffset: 0,
            preedit: "xy",
            formattingContext,
          },
          options,
        );
        expect(draft.blocks[0]?.text).toBe("xy");
        expect(
          draft.blocks[0]?.paragraph?.inlineContexts?.map(
            (context) => context.paragraph.sourceText,
          ),
        ).toEqual(values);
        expect(
          draft.blocks[0]?.inlineFormattingRuns?.map((run) => [
            run.start,
            run.end,
          ]),
        ).toEqual(ranges);
        expect(f.block.text).toBe("");
        expect(
          f.paragraph.inlineContexts?.map(
            (context) => context.paragraph.sourceText,
          ),
        ).toEqual(["", ""]);
      } finally {
        f.dispose();
        options.graphicsProvider.dispose();
      }
    },
  );

  it("does not redirect a stale addressed IME draft into another empty context", () => {
    const f = fixture(
      "",
      [{ key: "second", start: 0, end: 0, width: 40 }],
      200,
    );
    const options = createDeterministicLayoutOptions({
      contentWidth: 200,
      unitWidth: 8,
      lineHeight: 20,
    });
    try {
      const draft = applyCompositionDraft(
        f.layout,
        {
          blockKey: "paragraph",
          startOffset: 0,
          endOffset: 0,
          preedit: "xy",
          formattingContext: { key: "deleted-first" },
        },
        options,
      );
      expect(draft.blocks[0]?.text).toBe("");
      expect(
        draft.blocks[0]?.paragraph?.inlineContexts?.[0]?.paragraph.sourceText,
      ).toBe("");
    } finally {
      f.dispose();
      options.graphicsProvider.dispose();
    }
  });

  it("rolls back native inner paragraphs when building the outer context fails", () => {
    const nativeProvider = createDeterministicCanvasGraphicsProvider({
      unitWidth: 8,
    });
    const options = createDeterministicLayoutOptions({
      graphicsProvider: nativeProvider,
      contentWidth: 100,
      unitWidth: 8,
      lineHeight: 20,
    });
    const created: ParagraphArtifact[] = [];
    const provider = {
      ...nativeProvider,
      createParagraph(
        input: Parameters<typeof options.graphicsProvider.createParagraph>[0],
      ) {
        if (input.id === "failed-outer")
          throw new Error("injected outer failure");
        const artifact = options.graphicsProvider.createParagraph(input);
        created.push(artifact);
        return artifact;
      },
    };
    const store = createParagraphArtifactStore(provider.fontRevision);
    try {
      expect(() =>
        store.derive(provider.fontRevision, "formal", (context) =>
          layoutBlockParagraph(
            "failed-outer",
            "abcdefgh",
            [],
            [],
            {
              ...options,
              graphicsProvider: provider,
              paragraphArtifacts: context,
            },
            100,
            undefined,
            true,
            [{ key: "owner", start: 0, end: 8, width: 32 }],
          ),
        ),
      ).toThrow("injected outer failure");
      expect(created.length).toBeGreaterThan(0);
      expect(created.every((artifact) => artifact.disposed)).toBe(true);
      expect(store.getAccepted()).toBeNull();
    } finally {
      store.dispose();
      options.graphicsProvider.dispose();
    }
  });
  it("reuses inner native resources independently of changed surrounding text", () => {
    const nativeProvider = createDeterministicCanvasGraphicsProvider({
      unitWidth: 8,
    });
    const options = createDeterministicLayoutOptions({
      graphicsProvider: nativeProvider,
      contentWidth: 100,
      unitWidth: 8,
      lineHeight: 20,
    });
    const store = createParagraphArtifactStore(nativeProvider.fontRevision);
    let first: ReturnType<typeof layoutBlockParagraph> | undefined;
    let next: ReturnType<typeof layoutBlockParagraph> | undefined;
    try {
      const initial = store.derive(
        nativeProvider.fontRevision,
        "formal",
        (context) => {
          first = layoutBlockParagraph(
            "body",
            "LabcdefghR",
            [],
            [],
            { ...options, paragraphArtifacts: context },
            100,
            undefined,
            true,
            [{ key: "owner", start: 1, end: 9, width: 32 }],
          );
        },
      );
      expect(store.accept(initial)).toBe(true);
      const candidate = store.derive(
        nativeProvider.fontRevision,
        "formal",
        (context) => {
          next = layoutBlockParagraph(
            "body",
            "LabcdefghRight",
            [],
            [],
            { ...options, paragraphArtifacts: context },
            100,
            undefined,
            true,
            [{ key: "owner", start: 1, end: 9, width: 32 }],
          );
        },
      );
      const originalInner = first!.paragraph.inlineContexts![0]!;
      const nextInner = next!.paragraph.inlineContexts![0]!;
      expect(nextInner.paragraphResource.artifact).toBe(
        originalInner.paragraphResource.artifact,
      );
      expect(store.accept(candidate)).toBe(true);
      first!.paragraph.dispose();
      originalInner.paragraph.dispose();
      expect(next!.paragraph.disposed).toBe(false);
      expect(nextInner.paragraph.caretRect(3, "downstream").sourceOffset).toBe(
        3,
      );
      store.dispose();
      expect(nextInner.paragraphResource.artifact.disposed).toBe(true);
    } finally {
      store.dispose();
      options.graphicsProvider.dispose();
    }
  });

  it("treats a formatting boundary as a shaping boundary for leading combining marks", () => {
    const f = fixture("a\u0301b", [
      { key: "owner", start: 1, end: 2, width: 20 },
    ]);
    try {
      expect(f.paragraph.inlineContexts![0]!.paragraph.sourceText).toBe(
        "\u0301",
      );
      expect(caretOccurrenceForOffset(f.block, 1)?.sourceOffset).toBe(1);
    } finally {
      f.dispose();
    }
  });
  it("rejects out-of-range source runs instead of clipping them while preparing a context", () => {
    const options = createDeterministicLayoutOptions();
    try {
      expect(() =>
        layoutBlockParagraph(
          "invalid",
          "abc",
          [{ key: "text", start: 0, end: 8 }],
          [],
          options,
          100,
        ),
      ).toThrow(/source range/);
      expect(() =>
        layoutBlockParagraph(
          "invalid",
          "abc",
          [],
          [],
          options,
          100,
          undefined,
          true,
          [{ key: "owner", start: -1, end: 2 }],
        ),
      ).toThrow(/source range/);
    } finally {
      options.graphicsProvider.dispose();
    }
  });
});
