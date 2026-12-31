import { describe, expect, it } from "vitest";
import {
  $createRangeSelection,
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $setSelection,
  createCommand,
  createEditor,
  type BaseSelection,
  type LexicalNode,
  type PointType,
} from "lexical";

import type {
  CanvasBlockGridControlsConfig,
  CanvasBlockGridControlsPayload,
  BlockLayout,
} from "@soeditor/render-kernel";
import { layoutEditorState } from "../../testing/layout-editor-state.js";
import { createDeterministicLayoutOptions } from "../layout/layout.test-support.js";
import { setCollapsedSelectionFromBlockOffset } from "./selection-writer.js";
import { readBlockGridControlsFocusView } from "./selection-views.js";

const CONTROLS = Object.freeze({
  command: createCommand<CanvasBlockGridControlsPayload>(
    "fixture/BLOCK_GRID_CONTROLS_FOCUS",
  ),
  railSize: 10,
  railGap: 6,
  addButtonSize: 18,
  dragThreshold: 4,
  reorder: true,
  style: Object.freeze({
    railColor: "#cbd5e1",
    dividerColor: "#94a3b8",
    hoverColor: "rgba(37, 99, 235, 0.16)",
    activeColor: "#bfdbfe",
    activeBorderColor: "#60a5fa",
    dropTargetColor: "#2563eb",
    focusRingColor: "rgba(37, 99, 235, 0.2)",
    buttonBackgroundColor: "#ffffff",
    buttonBorderColor: "#93c5fd",
    buttonForegroundColor: "#2563eb",
  }),
}) satisfies CanvasBlockGridControlsConfig;

class FixtureCustomSelection implements BaseSelection {
  _cachedNodes: LexicalNode[] | null = null;
  dirty = true;

  constructor(
    private readonly anchor: PointType,
    private readonly focus: PointType,
  ) {}

  clone(): FixtureCustomSelection {
    return new FixtureCustomSelection(this.anchor, this.focus);
  }

  extract(): LexicalNode[] {
    return this.getNodes();
  }

  getNodes(): LexicalNode[] {
    const nodes = [
      $getNodeByKey(this.anchor.key),
      $getNodeByKey(this.focus.key),
    ].filter((node): node is LexicalNode => node !== null);
    return [...new Set(nodes)];
  }

  getTextContent(): string {
    return this.getNodes()
      .map((node) => node.getTextContent())
      .join("\n");
  }

  insertText(): void {}
  insertRawText(): void {}
  insertNodes(): void {}

  is(selection: null | BaseSelection): boolean {
    const points = selection?.getStartEndPoints();
    return (
      points !== null &&
      points !== undefined &&
      points[0].key === this.anchor.key &&
      points[1].key === this.focus.key
    );
  }

  getStartEndPoints(): [PointType, PointType] {
    return [this.anchor, this.focus];
  }

  isCollapsed(): boolean {
    return this.anchor.is(this.focus);
  }

  isBackward(): boolean {
    return false;
  }

  getCachedNodes(): LexicalNode[] | null {
    return this._cachedNodes;
  }

  setCachedNodes(nodes: LexicalNode[] | null): void {
    this._cachedNodes = nodes;
  }
}

function createNestedFixture() {
  const editor = createEditor({
    namespace: "block-grid-controls-selection",
    onError(error) {
      throw error;
    },
  });
  let outerCellKey = "";
  let innerCellKey = "";
  editor.update(
    () => {
      const outer = $createParagraphNode();
      outerCellKey = outer.getKey();
      outer.append($createTextNode("outer"));
      const inner = $createParagraphNode();
      innerCellKey = inner.getKey();
      inner.append($createTextNode("inner"));
      $getRoot().clear().append(outer, inner);
    },
    { discrete: true },
  );
  const source = layoutEditorState(
    editor.getEditorState(),
    createDeterministicLayoutOptions({
      contentWidth: 200,
      padding: 0,
      lineHeight: 20,
    }),
  );
  const outerSource = source.blocks[0]!;
  const innerSource = source.blocks[1]!;
  const innerGrid = gridBlock(
    "inner-grid",
    innerCellKey,
    innerSource,
    innerSource,
  );
  const outerGrid = gridBlock(
    "outer-grid",
    outerCellKey,
    innerGrid,
    outerSource,
  );
  return { editor, innerCellKey, innerSource, outerGrid };
}

function gridBlock(
  gridKey: string,
  cellKey: string,
  child: BlockLayout,
  base: BlockLayout,
): BlockLayout {
  const rect = Object.freeze({ ...child.box.marginBox });
  return Object.freeze({
    ...base,
    key: gridKey,
    box: Object.freeze({
      ...base.box,
      marginBox: rect,
      borderBox: rect,
      paddingBox: rect,
      contentBox: rect,
    }),
    grid: Object.freeze({
      width: rect.width,
      height: rect.height,
      columnOffsets: Object.freeze([0, rect.width]),
      rowOffsets: Object.freeze([0, rect.height]),
      cells: Object.freeze([
        Object.freeze({
          source: Object.freeze({ key: cellKey, row: 0, column: 0 }),
          rect,
          contentRect: rect,
          blocks: Object.freeze([child]),
        }),
      ]),
      controls: CONTROLS,
    }),
  });
}

describe("block-grid controls focused selection view", () => {
  it("maps a RangeSelection focus block to the innermost controls grid", () => {
    const { editor, innerCellKey, innerSource, outerGrid } =
      createNestedFixture();
    setCollapsedSelectionFromBlockOffset(editor, innerSource, 2);

    expect(readBlockGridControlsFocusView(editor, [outerGrid])).toEqual({
      gridKey: "inner-grid",
      cellKey: innerCellKey,
      row: 0,
      column: 0,
      rowSpan: 1,
      columnSpan: 1,
    });
  });

  it("maps a custom selection focus cell to the innermost controls grid", () => {
    const { editor, innerCellKey, outerGrid } = createNestedFixture();
    editor.update(
      () => {
        const points = $createRangeSelection();
        points.anchor.set(innerCellKey, 0, "element");
        points.focus.set(innerCellKey, 0, "element");
        $setSelection(new FixtureCustomSelection(points.anchor, points.focus));
      },
      { discrete: true },
    );

    expect(readBlockGridControlsFocusView(editor, [outerGrid])).toEqual({
      gridKey: "inner-grid",
      cellKey: innerCellKey,
      row: 0,
      column: 0,
      rowSpan: 1,
      columnSpan: 1,
    });
  });
});
