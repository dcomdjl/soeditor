import { describe, expect, it } from "vitest";

import { applyCompositionDraft } from "./draft-layout.js";
import {
  layoutUnpositionedBlockGrid,
  stackBlocks,
} from "@soeditor/render-kernel";
import type { BlockTextRun } from "@soeditor/render-kernel";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "./layout.test-support.js";

describe("composition draft grid relayout", () => {
  it("re-lays a grid cell from the original grid input without dropping fields", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 300,
      padding: 0,
      lineHeight: 20,
    });
    const cell = (key: string, column: number) =>
      Object.freeze({
        source: Object.freeze({ key, row: 0, column }),
        intrinsicBlocks: Object.freeze([
          createDeterministicUnpositionedBlock({
            key: `${key}:text`,
            text: key,
            options,
          }),
        ]),
      });
    const grid = layoutUnpositionedBlockGrid(
      {
        columnWidths: Object.freeze([100, 200]),
        minimumInlineSize: 120,
        minimumRowHeights: Object.freeze([40]),
        cells: Object.freeze([cell("a", 0), cell("b", 1)]),
        cellPadding: 4,
        lineHeight: 20,
        borderColor: "#ccc",
        rowFragmentation: Object.freeze([{ breakInside: "avoid" as const }]),
      },
      options,
    );
    const owner = createDeterministicUnpositionedBlock({
      key: "grid",
      text: "",
      options,
    });
    const formal = stackBlocks([Object.freeze({ ...owner, grid })], options);
    const draft = applyCompositionDraft(
      formal,
      { blockKey: "a:text", startOffset: 1, endOffset: 1, preedit: "xy" },
      options,
    );
    const draftGrid = draft.blocks[0]!.intrinsic.grid!;
    expect(draftGrid).not.toBe(grid);
    expect(draftGrid.cells[0]!.intrinsicBlocks[0]!.text).toBe("axy");
    expect(draftGrid.cells[1]!.intrinsicBlocks[0]).toBe(
      grid.cells[1]!.intrinsicBlocks[0],
    );
    const {
      cells: _draftCells,
      relayoutInput: _draftInput,
      ...draftRest
    } = draftGrid;
    const {
      cells: _formalCells,
      relayoutInput: _formalInput,
      ...formalRest
    } = grid;
    expect(draftRest).toEqual(formalRest);
    expect(draftGrid.minimumInlineSize).toBe(120);
    expect(draftGrid.rowFragmentation).toEqual([{ breakInside: "avoid" }]);
  });
});

describe("composition draft metric filtering", () => {
  it.each([
    {
      label: "content start",
      offset: 1,
      sourceKey: "value",
      wordBreak: "break-all",
    },
    {
      label: "content end",
      offset: 9,
      sourceKey: "value",
      wordBreak: "break-all",
    },
    {
      label: "following text start",
      offset: 10,
      sourceKey: "following",
      wordBreak: undefined,
    },
  ] as const)(
    "keeps captured source typography at the $label seam",
    ({ offset, sourceKey, wordBreak }) => {
      const options = createDeterministicLayoutOptions();
      const formal = stackBlocks(
        [
          createDeterministicUnpositionedBlock({
            key: "body",
            text: "[12345678]tail",
            options,
            textRuns: [
              { key: "owner", start: 0, end: 1 },
              {
                key: "value",
                start: 1,
                end: 9,
                textStyleLayers: [{ wordBreak: "break-all" }],
              },
              {
                key: "owner",
                start: 9,
                end: 10,
                textStyleLayers: [{ wordBreak: "break-all" }],
              },
              { key: "following", start: 10, end: 14 },
            ],
          }),
        ],
        options,
      );
      const draft = applyCompositionDraft(
        formal,
        {
          blockKey: "body",
          startOffset: offset,
          endOffset: offset,
          sourceKey,
          preedit: "abc",
        },
        options,
      );
      const draftRun = draft.blocks[0]!.textRuns?.find(
        (run) => run.key === "@soeditor/core/composition-draft",
      );
      expect(draftRun).toBeDefined();
      expect(draftRun!.textStyleLayers?.at(-1)?.wordBreak).toBe(wordBreak);
    },
  );

  it.each(["", "placeholder"])(
    "uses an empty source's own typography beside its %j presentation",
    (placeholder) => {
      const options = createDeterministicLayoutOptions();
      // Empty source and visual placeholder share the source TextNode key;
      // before/after decorations belong to the containing owner's key.
      const textRuns: BlockTextRun[] = [
        { key: "owner", start: 0, end: 1 },
        {
          key: "empty-text",
          start: 1,
          end: 1,
          textStyleLayers: [{ wordBreak: "break-all" }],
        },
        ...(placeholder.length === 0
          ? []
          : [
              {
                key: "empty-text",
                start: 1,
                end: 1 + placeholder.length,
                textStyleLayers: [
                  { wordBreak: "break-all" as const },
                  { color: "#888888" },
                ],
              },
            ]),
        {
          key: "owner",
          start: 1 + placeholder.length,
          end: 2 + placeholder.length,
        },
      ];
      const formal = stackBlocks(
        [
          createDeterministicUnpositionedBlock({
            key: "body",
            text: `[${placeholder}]`,
            options,
            textRuns,
          }),
        ],
        options,
      );
      const draft = applyCompositionDraft(
        formal,
        {
          blockKey: "body",
          startOffset: 1,
          endOffset: 1,
          sourceKey: "empty-text",
          preedit: "abc",
        },
        options,
      );
      expect(
        draft.blocks[0]!.textRuns?.find(
          (run) => run.key === "@soeditor/core/composition-draft",
        )?.textStyleLayers,
      ).toEqual([{ wordBreak: "break-all" }]);
    },
  );

  it("strips metric keys from the preedit style so the draft shares the formal recipe", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 320,
      lineHeight: 26.4,
      blockGap: 9.24,
      textStyle: Object.freeze({
        fontFamilies: Object.freeze(["Soeditor Test"]),
        fontSize: 16,
        heightMultiplier: 1.65,
        halfLeading: true,
      }),
    });
    const formal = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "plain",
          text: "abc",
          options,
        }),
      ],
      options,
    );
    const formalBlock = formal.blocks[0]!;
    const formalLine = formalBlock.lines[0]!;
    expect(formalBlock.paragraph?.lineMetricMode).toBe("stable-primary");
    expect(formalLine.height).toBe(26.4);

    const draft = applyCompositionDraft(
      formal,
      {
        blockKey: formalBlock.key,
        startOffset: 3,
        endOffset: 3,
        preedit: "draft",
        // A hostile composition style tries to change every metric key while
        // keeping paint previews. Metrics must be ignored; paint must stay.
        paintStyle: Object.freeze({
          fontFamily: "Other Family",
          fontSize: 20,
          fontSizeScale: 1.5,
          heightMultiplier: 1.65,
          halfLeading: false,
          color: "#ff0000",
          fontWeight: "bold",
        }),
      },
      options,
    );
    const draftBlock = draft.blocks[0]!;
    const draftLine = draftBlock.lines[0]!;
    expect(draftBlock.paragraph?.lineMetricMode).toBe("stable-primary");

    // Without the filter the heterogeneous run would fail the stable-recipe
    // eligibility and flip the draft to native metrics (a 33px line here).
    expect(draftLine.height).toBe(formalLine.height);
    expect(draftLine.baseline).toBe(formalLine.baseline);
    expect(draftBlock.paragraph?.flowHeight).toBe(
      formalBlock.paragraph?.flowHeight,
    );

    const draftRun = draftBlock.textRuns?.find(
      (run) => run.key === "@soeditor/core/composition-draft",
    );
    expect(draftRun).toBeDefined();
    expect(draftRun!.textStyleLayers?.at(-1)).toEqual({
      color: "#ff0000",
      fontWeight: "bold",
    });
  });

  it("keeps the contextual style when no composition style is provided", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 320,
      lineHeight: 26.4,
      blockGap: 9.24,
      textStyle: Object.freeze({
        fontFamilies: Object.freeze(["Soeditor Test"]),
        fontSize: 16,
        heightMultiplier: 1.65,
        halfLeading: true,
      }),
    });
    const formal = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "plain",
          text: "abc",
          options,
          textRuns: Object.freeze([
            Object.freeze({
              key: "em",
              start: 0,
              end: 3,
              textStyleLayers: Object.freeze([
                Object.freeze({ fontWeight: "bold" }),
              ]),
            }),
          ]),
        }),
      ],
      options,
    );
    const formalLine = formal.blocks[0]!.lines[0]!;

    const draft = applyCompositionDraft(
      formal,
      {
        blockKey: "plain",
        startOffset: 3,
        endOffset: 3,
        preedit: "draft",
      },
      options,
    );
    const draftLine = draft.blocks[0]!.lines[0]!;
    expect(draftLine.height).toBe(formalLine.height);

    const draftRun = draft.blocks[0]!.textRuns?.find(
      (run) => run.key === "@soeditor/core/composition-draft",
    );
    expect(draftRun!.textStyleLayers).toEqual([
      Object.freeze({ fontWeight: "bold" }),
    ]);
  });

  it("gives CJK preedit in an empty formal block the committed stable geometry", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 320,
      lineHeight: 26.4,
      blockGap: 9.24,
      textStyle: Object.freeze({
        fontFamilies: Object.freeze(["Soeditor Test"]),
        fontSize: 16,
        heightMultiplier: 1.65,
        halfLeading: true,
      }),
    });
    const formal = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "empty",
          text: "",
          options,
        }),
        createDeterministicUnpositionedBlock({
          key: "following",
          text: "following",
          options,
        }),
      ],
      options,
    );
    const formalEmpty = formal.blocks[0]!;
    const formalFollowing = formal.blocks[1]!;
    expect(formalEmpty.paragraph?.lineMetricMode).toBe("natural");

    const draft = applyCompositionDraft(
      formal,
      {
        blockKey: formalEmpty.key,
        startOffset: 0,
        endOffset: 0,
        preedit: "中文",
      },
      options,
    );
    const committed = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "empty",
          text: "中文",
          options,
        }),
        createDeterministicUnpositionedBlock({
          key: "following",
          text: "following",
          options,
        }),
      ],
      options,
    );
    const draftBlock = draft.blocks[0]!;
    const draftFollowing = draft.blocks[1]!;
    const committedBlock = committed.blocks[0]!;
    const committedFollowing = committed.blocks[1]!;

    expect(draftBlock.paragraph?.lineMetricMode).toBe("stable-primary");
    expect(committedBlock.paragraph?.lineMetricMode).toBe("stable-primary");
    expect(draftBlock.paragraph?.flowHeight).toBe(
      committedBlock.paragraph?.flowHeight,
    );
    expect(draftBlock.lines[0]!.baseline).toBe(
      committedBlock.lines[0]!.baseline,
    );
    expect(draftFollowing.box.marginBox.y).toBe(
      committedFollowing.box.marginBox.y,
    );
    expect(draftFollowing.box.marginBox.y).toBe(
      formalFollowing.box.marginBox.y,
    );
  });

  it("keeps a formal native paragraph native and inherits the replaced run typography", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 320,
      lineHeight: 26.4,
      blockGap: 9.24,
      textStyle: Object.freeze({
        fontFamilies: Object.freeze(["Soeditor Test"]),
        fontSize: 16,
        heightMultiplier: 1.65,
        halfLeading: true,
      }),
    });
    const formal = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "mixed-metrics",
          text: "ab",
          options,
          textRuns: Object.freeze([
            Object.freeze({
              key: "colored-base",
              start: 0,
              end: 1,
              textStyleLayers: Object.freeze([
                Object.freeze({ color: "#ff0000" }),
              ]),
            }),
            Object.freeze({
              key: "large",
              start: 1,
              end: 2,
              textStyleLayers: Object.freeze([Object.freeze({ fontSize: 20 })]),
            }),
          ]),
        }),
      ],
      options,
    );
    const formalBlock = formal.blocks[0]!;
    expect(formalBlock.paragraph?.lineMetricMode).toBe("natural");
    expect(formalBlock.lines[0]!.height).toBe(33);

    const draft = applyCompositionDraft(
      formal,
      {
        blockKey: formalBlock.key,
        startOffset: 1,
        endOffset: 2,
        preedit: "中",
        paintStyle: Object.freeze({
          fontSize: 24,
          color: "#0000ff",
        }),
      },
      options,
    );
    const draftBlock = draft.blocks[0]!;
    expect(draftBlock.paragraph?.lineMetricMode).toBe("natural");
    expect(draftBlock.lines[0]!.height).toBe(formalBlock.lines[0]!.height);
    expect(
      draftBlock.textRuns?.find(
        (run) => run.key === "@soeditor/core/composition-draft",
      )?.textStyleLayers,
    ).toEqual([
      Object.freeze({ fontSize: 20 }),
      Object.freeze({ color: "#0000ff" }),
    ]);
  });

  it("does not upgrade an atom replacement draft to stable-primary metrics", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 320,
      lineHeight: 26.4,
      blockGap: 9.24,
      textStyle: Object.freeze({
        fontFamilies: Object.freeze(["Soeditor Test"]),
        fontSize: 16,
        heightMultiplier: 1.65,
        halfLeading: true,
      }),
    });
    const formal = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "atom-replacement",
          text: "a\uFFFCb",
          options,
          atomRuns: Object.freeze([
            Object.freeze({
              key: "atom",
              start: 1,
              end: 2,
              width: 20,
              height: 20,
              visualLayout: Object.freeze({
                width: 20,
                height: 20,
                parts: Object.freeze([]),
              }),
            }),
          ]),
        }),
        createDeterministicUnpositionedBlock({
          key: "following",
          text: "following",
          options,
        }),
      ],
      options,
    );
    const formalAtom = formal.blocks[0]!;
    const formalFollowing = formal.blocks[1]!;
    expect(formalAtom.paragraph?.lineMetricMode).toBe("natural");

    const draft = applyCompositionDraft(
      formal,
      {
        blockKey: "atom-replacement",
        startOffset: 1,
        endOffset: 2,
        preedit: "中",
      },
      options,
    );
    const draftAtom = draft.blocks[0]!;
    const draftFollowing = draft.blocks[1]!;
    expect(draftAtom.paragraph?.lineMetricMode).toBe("natural");
    expect(draftAtom.atomRuns ?? []).toEqual([]);
    expect(draftAtom.paragraph?.flowHeight).toBe(
      formalAtom.paragraph?.flowHeight,
    );
    expect(draftAtom.lines[0]!.baseline).toBe(formalAtom.lines[0]!.baseline);
    expect(draftFollowing.box.marginBox.y).toBe(
      formalFollowing.box.marginBox.y,
    );
  });
});
