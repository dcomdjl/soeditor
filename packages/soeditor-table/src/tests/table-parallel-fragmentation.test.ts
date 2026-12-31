import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableRowNode,
  type TableCellNode,
} from "@lexical/table";
import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";
import { describe, expect, it } from "vitest";

import {
  createCanvasFlowArtifactForTest,
  createTestEditor,
  layoutEditorStateForTest,
  type CanvasFragmentainerSpec,
  fragmentCanvasLinearFlow,
} from "@soeditor/testing";

import { configureTableFullTestExtension } from "./test-extensions.js";
import { $setTableRowBreakInside } from "../index.js";
import { fragmentHeights } from "./table-fragmentation-scene.js";

function setParagraphs(cell: TableCellNode, values: readonly string[]): void {
  cell
    .clear()
    .append(
      ...values.map((text) =>
        $createParagraphNode().append($createTextNode(text)),
      ),
    );
}

function frame(index: number, height: number): CanvasFragmentainerSpec {
  return {
    id: `page-${index}`,
    rect: { x: 0, y: 0, width: 160, height },
    blockSize: height,
    writingMode: "horizontal-tb",
  };
}

function fixtureEditor(repeatedHeaderRows: "none" | "repeat-leading" = "none") {
  return createTestEditor(
    configureTableFullTestExtension({
      defaultColumnWidth: 80,
      minimumRowHeight: 20,
      cellPadding: 0,
      minimumLineHeight: 20,
      repeatedHeaderRows,
    }),
  );
}

function fragment(editor: ReturnType<typeof fixtureEditor>, height: number) {
  const layout = layoutEditorStateForTest(editor, {
    width: 160,
    padding: 0,
    lineHeight: 20,
    blockGap: 0,
    measureText: (text) => text.length * 8,
  });
  return fragmentCanvasLinearFlow({
    flow: createCanvasFlowArtifactForTest({ id: "parallel-cells", layout }),
    fragmentainerAt: (index) => frame(index, height),
  });
}

describe("@soeditor/table parallel cell fragmentation", () => {
  it("honors persisted row avoid without changing the automatic default", () => {
    for (const breakInside of ["auto", "avoid"] as const) {
      const editor = fixtureEditor();
      try {
        editor.update(
          () => {
            const table = $createTableNodeWithDimensions(1, 1, false);
            const row = table.getFirstChild();
            if (!$isTableRowNode(row)) throw new Error("expected row");
            const cell = row.getFirstChild();
            if (!$isTableCellNode(cell)) throw new Error("expected cell");
            setParagraphs(cell, ["one", "two", "three"]);
            $setTableRowBreakInside(row, breakInside);
            $getRoot()
              .clear()
              .append(
                $createParagraphNode().append($createTextNode("before")),
                table,
              );
          },
          { discrete: true },
        );
        const result = fragment(editor, 60);
        expect(result.completed).toBe(true);
        expect(result.diagnostics).toEqual([]);
        expect(fragmentHeights(result)).toEqual(
          breakInside === "auto" ? [60, 20] : [20, 60],
        );
      } finally {
        editor.dispose();
      }
    }
  });

  it("relaxes an oversized persisted avoid row while preserving its content", () => {
    const editor = fixtureEditor();
    try {
      editor.update(
        () => {
          const table = $createTableNodeWithDimensions(1, 1, false);
          const row = table.getFirstChild();
          if (!$isTableRowNode(row)) throw new Error("expected row");
          const cell = row.getFirstChild();
          if (!$isTableCellNode(cell)) throw new Error("expected cell");
          setParagraphs(cell, ["one", "two", "three", "four", "five", "six"]);
          $setTableRowBreakInside(row, "avoid");
          $getRoot().clear().append(table);
        },
        { discrete: true },
      );
      const result = fragment(editor, 60);
      expect(result.completed).toBe(true);
      expect(fragmentHeights(result)).toEqual([60, 60]);
      expect(result.diagnostics.map(({ code }) => code)).toEqual([
        "GRID_AVOID_RELAXED",
      ]);
    } finally {
      editor.dispose();
    }
  });
  it.each(["top", "middle", "bottom"] as const)(
    "fragments unequal peer flows independently with %s alignment",
    (align) => {
      const editor = fixtureEditor();
      try {
        editor.update(
          () => {
            const table = $createTableNodeWithDimensions(1, 2, false);
            const row = table.getFirstChild();
            if (!$isTableRowNode(row)) throw new Error("expected row");
            const left = row.getChildAtIndex(0);
            const right = row.getChildAtIndex(1);
            if (!$isTableCellNode(left) || !$isTableCellNode(right))
              throw new Error("expected cells");
            setParagraphs(left, ["L1", "L2", "L3", "L4"]);
            setParagraphs(right, ["R1", "R2", "R3"]);
            right.setVerticalAlign(align);
            $getRoot().clear().append(table);
          },
          { discrete: true },
        );
        const result = fragment(editor, 40);
        expect(result.completed).toBe(true);
        expect(result.diagnostics).toEqual([]);
        expect(fragmentHeights(result)).toEqual([40, 40]);
      } finally {
        editor.dispose();
      }
    },
  );

  it("uses remaining capacity after a repeated prefix when continuing a nested grid", () => {
    const editor = fixtureEditor("repeat-leading");
    try {
      editor.update(
        () => {
          const outer = $createTableNodeWithDimensions(2, 1, true);
          const headerRow = outer.getChildAtIndex(0);
          const bodyRow = outer.getChildAtIndex(1);
          if (!$isTableRowNode(headerRow) || !$isTableRowNode(bodyRow))
            throw new Error("expected rows");
          const header = headerRow.getFirstChild();
          const body = bodyRow.getFirstChild();
          if (!$isTableCellNode(header) || !$isTableCellNode(body))
            throw new Error("expected cells");
          setParagraphs(header, ["header"]);
          setParagraphs(body, ["intro"]);
          const inner = $createTableNodeWithDimensions(3, 1, false);
          for (const [index, row] of inner.getChildren().entries()) {
            if (!$isTableRowNode(row)) throw new Error("expected inner row");
            row.setHeight(30);
            const cell = row.getFirstChild();
            if (!$isTableCellNode(cell)) throw new Error("expected inner cell");
            setParagraphs(cell, [`inner-${index}`]);
          }
          body.append(inner);
          $getRoot().clear().append(outer);
        },
        { discrete: true },
      );
      const result = fragment(editor, 100);
      expect(result.completed).toBe(true);
      expect(result.diagnostics).toEqual([]);
      expect(fragmentHeights(result)).toEqual([100, 50]);
      expect(
        result.fragments.every(
          (item) =>
            item.fragmentainer.blockSize !== "unbounded" &&
            item.layoutFragment!.height <= item.fragmentainer.blockSize,
        ),
      ).toBe(true);
    } finally {
      editor.dispose();
    }
  });
});
