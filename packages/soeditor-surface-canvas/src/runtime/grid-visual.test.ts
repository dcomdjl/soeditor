import {
  $createHorizontalRuleNode,
  HorizontalRuleExtension,
  HorizontalRuleNode,
} from "@lexical/extension";
import { getExtensionDependencyFromEditor } from "@lexical/extension";
import { afterEach, describe, expect, it } from "vitest";
import { $getRoot, type LexicalEditor } from "lexical";

import {
  CanvasSurfaceExtension,
  defineCanvasNodeAdapter,
} from "../extension.js";
import type {
  CanvasAtomGridVisual,
  CanvasNodeEditingMode,
} from "@soeditor/render-kernel";
import {
  createCanvasContextRecorder,
  createTestEditor,
  executeCanvasDisplayListForTest,
  layoutEditorStateForTest,
  projectEditorStateForTest,
  type CanvasContextRecord,
} from "../testing.js";

const layoutOptions = Object.freeze({
  width: 120,
  padding: 0,
  lineHeight: 12,
  measureText: (text: string) => text.length * 8,
});

const solidBackground = (color: string) => ({
  background: { kind: "solid" as const, color },
});

describe("Canvas atom grid visual", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
  });

  it("deep-snapshots adapter data and measures spans plus wrapped cell text", () => {
    const columnWidths = [40, 80, 40];
    const rowHeights = [20, 20, 20];
    const firstCell = {
      row: 0,
      column: 0,
      text: "A",
      textStyle: { color: "#7f1d1d" },
      paintStyle: solidBackground("#fee2e2"),
    };
    const cells = [
      firstCell,
      {
        row: 0,
        column: 1,
        columnSpan: 2,
        text: "wide",
        paintStyle: solidBackground("#dcfce7"),
      },
      {
        row: 1,
        column: 0,
        rowSpan: 2,
        text: "rowspan",
        verticalAlign: "end" as const,
      },
      { row: 1, column: 1, text: "abcdefghijkl" },
      { row: 1, column: 2, text: "B" },
      {
        row: 2,
        column: 1,
        columnSpan: 2,
        text: "footer",
      },
    ];
    const visual = {
      kind: "grid" as const,
      fallbackText: "A wide rowspan abcdefghijkl B footer",
      columnWidths,
      rowHeights,
      cells,
      cellPadding: 4,
      lineHeight: 12,
      borderColor: "#0f172a",
      textStyle: { color: "#334155" },
      paintStyle: solidBackground("#f8fafc"),
    } satisfies CanvasAtomGridVisual;
    const { editor } = createGridFixture(cleanups, visual);

    const projection = projectEditorStateForTest(editor);
    const layout = layoutEditorStateForTest(editor, layoutOptions);
    const atom = projection.children[0];
    if (atom?.kind !== "atom") {
      throw new Error("expected a grid atom projection");
    }
    const grid = atom.visual?.[0];
    if (grid?.kind !== "grid") {
      throw new Error("expected a grid atom visual");
    }

    expect(grid).toMatchObject({
      fallbackText: "A wide rowspan abcdefghijkl B footer",
      columnWidths: [40, 80, 40],
      rowHeights: [20, 20, 20],
    });
    expect(grid.cells).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          row: 0,
          column: 0,
          text: "A",
          textStyle: { color: "#7f1d1d" },
          paintStyle: solidBackground("#fee2e2"),
        }),
        expect.objectContaining({
          row: 0,
          column: 1,
          columnSpan: 2,
          text: "wide",
        }),
        expect.objectContaining({
          row: 1,
          column: 0,
          rowSpan: 2,
          text: "rowspan",
          verticalAlign: "end",
        }),
      ]),
    );
    expect(Object.isFrozen(atom.visual)).toBe(true);
    expect(Object.isFrozen(grid)).toBe(true);
    expect(Object.isFrozen(grid.columnWidths)).toBe(true);
    expect(Object.isFrozen(grid.rowHeights)).toBe(true);
    expect(Object.isFrozen(grid.cells)).toBe(true);
    expect(Object.isFrozen(grid.cells[0])).toBe(true);
    expect(Object.isFrozen(grid.cells[0]?.paintStyle)).toBe(true);
    expect(Object.isFrozen(grid.paintStyle)).toBe(true);

    const block = layout.blocks[0]!;
    expect(block.lines).toHaveLength(1);
    expect(block.lines[0]).toMatchObject({ width: 160, height: 88 });
    expect(block.atomRuns?.[0]?.rect).toMatchObject({
      x: 0,
      y: 0,
      width: 160,
      height: 88,
    });
    expect(layout.width).toBe(160);

    visual.fallbackText = "mutated";
    columnWidths[0] = 999;
    rowHeights[0] = 999;
    firstCell.text = "mutated";
    firstCell.paintStyle.background.color = "#000000";

    expect(grid.fallbackText).toBe("A wide rowspan abcdefghijkl B footer");
    expect(grid.columnWidths).toEqual([40, 80, 40]);
    expect(grid.rowHeights).toEqual([20, 20, 20]);
    expect(grid.cells[0]).toMatchObject({
      text: "A",
      paintStyle: solidBackground("#fee2e2"),
    });
    expect(block.atomRuns?.[0]?.rect).toMatchObject({
      width: 160,
      height: 88,
    });
  });

  it("paints cell chrome while SkParagraph owns every wrapped cell label", () => {
    const visual = createValidGridVisual();
    const { editor } = createGridFixture(cleanups, visual);
    const layout = layoutEditorStateForTest(editor, layoutOptions);
    const recorder = createCanvasContextRecorder();
    const canvas = document.createElement("canvas");

    executeCanvasDisplayListForTest(recorder.context, canvas, {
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

    const fillRects = recorder.records.filter(
      (record): record is FillRectRecord => record.kind === "fillRect",
    );

    expect(fillRects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          x: 0,
          y: 0,
          width: 40,
          fillStyle: "#fee2e2",
        }),
        expect.objectContaining({
          x: 40,
          y: 0,
          width: 120,
          fillStyle: "#dcfce7",
        }),
      ]),
    );
    const borderRects = fillRects.filter(
      (record) => record.fillStyle === "#0f172a",
    );
    expect(borderRects.length).toBeGreaterThan(0);
    expect(borderRects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ x: 0, y: 0, width: 160, height: 1 }),
      ]),
    );
    expect(
      borderRects.some(
        (record) => record.x === 39 && record.width === 1 && record.height > 1,
      ),
    ).toBe(false);
    expect(borderRects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ x: 40, y: 0, width: 1, height: 88 }),
      ]),
    );
    const atom = layout.blocks[0]?.atomRuns?.[0];
    const grid = atom?.visualLayout.parts[0];
    expect(grid?.kind).toBe("grid");
    if (grid?.kind !== "grid") {
      throw new Error("expected SkParagraph-backed atom grid layout");
    }
    expect(grid.cells.map((cell) => cell.paragraph.sourceText)).toEqual([
      "A",
      "wide",
      "rowspan",
      "abcdefghijkl",
      "B",
      "footer",
    ]);
    expect(grid.cells[3]?.paragraph.lines.length).toBeGreaterThan(1);
  });

  it.each([
    {
      name: "overlapping cells",
      visual: createValidGridVisual({
        cells: [
          { row: 0, column: 0, columnSpan: 2, text: "owner" },
          { row: 0, column: 1, text: "overlap" },
        ],
      }),
      message: /grid cells must not overlap/i,
    },
    {
      name: "out-of-bounds coordinates",
      visual: createValidGridVisual({
        cells: [{ row: 3, column: 0, text: "outside" }],
      }),
      message: /coordinates and spans.*in-bounds integers/i,
    },
    {
      name: "zero row span",
      visual: createValidGridVisual({
        cells: [{ row: 0, column: 0, rowSpan: 0, text: "invalid" }],
      }),
      message: /coordinates and spans.*in-bounds integers/i,
    },
    {
      name: "column span beyond available tracks",
      visual: createValidGridVisual({
        cells: [{ row: 0, column: 2, columnSpan: 2, text: "outside" }],
      }),
      message: /coordinates and spans.*in-bounds integers/i,
    },
    {
      name: "non-positive column width",
      visual: createValidGridVisual({ columnWidths: [40, 0, 40] }),
      message: /positive finite column widths/i,
    },
    {
      name: "non-finite row height",
      visual: createValidGridVisual({
        rowHeights: [20, Number.POSITIVE_INFINITY, 20],
      }),
      message: /non-negative finite row heights/i,
    },
    {
      name: "negative cell padding",
      visual: createValidGridVisual({ cellPadding: -1 }),
      message: /cellPadding.*non-negative finite/i,
    },
    {
      name: "non-positive line height",
      visual: createValidGridVisual({ lineHeight: 0 }),
      message: /lineHeight.*positive finite/i,
    },
    {
      name: "fixed grid dimensions",
      visual: {
        ...createValidGridVisual(),
        width: 160,
      } as unknown as CanvasAtomGridVisual,
      message: /grid dimensions must be derived/i,
    },
    {
      name: "multiline fallback",
      visual: createValidGridVisual({ fallbackText: "row 1\nrow 2" }),
      message: /fallbackText.*without hard line breaks/i,
    },
  ])("fails closed for $name", ({ visual, message }) => {
    const { editor } = createGridFixture(cleanups, visual);

    expect(() => projectEditorStateForTest(editor)).toThrow(message);
  });

  it("keeps a readonly grid opaque in capabilities and source mapping", () => {
    const visual = createValidGridVisual();
    const { editor, nodeKey } = createGridFixture(cleanups, visual, "readonly");
    const projection = projectEditorStateForTest(editor);
    const layout = layoutEditorStateForTest(editor, layoutOptions);

    expect(projection.capabilities).toEqual({
      editing: "readonly",
      ime: "unsupported",
      readonlyNodeTypes: [HorizontalRuleNode.getType()],
      imeUnsupportedNodeTypes: [HorizontalRuleNode.getType()],
    });
    expect(projection.readonlyNodeKeys).toEqual([nodeKey]);
    expect(projection.imeUnsupportedNodeKeys).toEqual([nodeKey]);

    const block = layout.blocks[0]!;
    expect(block.text).toBe(visual.fallbackText);
    expect(block.sourceRanges).toEqual([
      {
        key: nodeKey,
        type: "element",
        start: 0,
        end: visual.fallbackText.length,
        sourceStart: 0,
        sourceEnd: visual.fallbackText.length,
        mapping: "identity",
      },
    ]);
    expect(block.atomRuns?.[0]).toMatchObject({
      key: nodeKey,
      start: 0,
      end: visual.fallbackText.length,
    });
    expect(block.paragraph?.placeholders[0]).toMatchObject({
      start: 0,
      end: visual.fallbackText.length,
    });
  });
});

function createGridFixture(
  cleanups: Array<() => void>,
  visual: CanvasAtomGridVisual,
  editing: CanvasNodeEditingMode = "readonly",
): { readonly editor: LexicalEditor; readonly nodeKey: string } {
  const editor = createTestEditor(HorizontalRuleExtension);
  cleanups.push(() => editor.dispose());
  const adapter = defineCanvasNodeAdapter({
    id: "fixture/GridHorizontalRule",
    node: HorizontalRuleNode,
    editing,
    project(node, context) {
      return context.atom(node, { visual: [visual] });
    },
  });
  cleanups.push(
    getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output.registerNodeAdapter(adapter),
  );
  let nodeKey = "";
  editor.update(
    () => {
      const node = $createHorizontalRuleNode();
      nodeKey = node.getKey();
      $getRoot().clear().append(node);
    },
    { discrete: true },
  );
  return { editor, nodeKey };
}

type FillRectRecord = Extract<
  CanvasContextRecord,
  { readonly x: number; readonly height: number }
> & { readonly kind: "fillRect" };

function createValidGridVisual(
  overrides: Partial<CanvasAtomGridVisual> = {},
): CanvasAtomGridVisual {
  return {
    kind: "grid",
    fallbackText: "A wide rowspan abcdefghijkl B footer",
    columnWidths: [40, 80, 40],
    rowHeights: [20, 20, 20],
    cells: [
      {
        row: 0,
        column: 0,
        text: "A",
        textStyle: { color: "#7f1d1d" },
        paintStyle: solidBackground("#fee2e2"),
      },
      {
        row: 0,
        column: 1,
        columnSpan: 2,
        text: "wide",
        paintStyle: solidBackground("#dcfce7"),
      },
      {
        row: 1,
        column: 0,
        rowSpan: 2,
        text: "rowspan",
        verticalAlign: "end",
      },
      { row: 1, column: 1, text: "abcdefghijkl" },
      { row: 1, column: 2, text: "B" },
      {
        row: 2,
        column: 1,
        columnSpan: 2,
        text: "footer",
      },
    ],
    cellPadding: 4,
    lineHeight: 12,
    borderColor: "#0f172a",
    textStyle: { color: "#334155" },
    paintStyle: solidBackground("#f8fafc"),
    ...overrides,
  };
}
