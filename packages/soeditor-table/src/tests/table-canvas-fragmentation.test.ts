import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableRowNode,
} from "@lexical/table";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $isTextNode,
} from "lexical";
import { describe, expect, it } from "vitest";

import {
  createCanvasFlowArtifactForTest,
  createTestEditor,
  layoutEditorStateForTest,
  type CanvasFragmentainerSpec,
  fragmentCanvasLinearFlow,
} from "@soeditor/testing";

import { configureTableFullTestExtension } from "./test-extensions.js";
import {
  cellSourceKeys,
  fragmentCell,
  fragmentGrid,
  fragmentHeights,
  fragmentationScene,
} from "./table-fragmentation-scene.js";

describe("@soeditor/table generic Canvas fragmentation", () => {
  it("reserves measured leading-header geometry on every real continuation", () => {
    const editor = createTestEditor(
      configureTableFullTestExtension({
        defaultColumnWidth: 80,
        minimumRowHeight: 40,
        cellPadding: 0,
        minimumLineHeight: 20,
        repeatedHeaderRows: "repeat-leading",
      }),
    );
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append($createTableNodeWithDimensions(4, 2, true));
        },
        { discrete: true },
      );
      const layout = layoutEditorStateForTest(editor, {
        width: 160,
        padding: 0,
        lineHeight: 20,
        measureText: (text) => text.length * 8,
      });
      const block = layout.blocks[0]!;

      const artifact = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "repeated-table-header",
          layout,
        }),
        fragmentainerAt: (index) => fragmentainer(index, 90),
      });
      expect(artifact.completed).toBe(true);
      expect(fragmentHeights(artifact)).toEqual([80, 80, 80]);
      const scene = fragmentationScene(artifact);
      for (const receipts of scene.sourceOccurrencesByBlockKey.values()) {
        expect(
          receipts.filter(({ role }) => role === "canonical"),
        ).toHaveLength(1);
      }
      expect(
        fragmentGrid(artifact, 1).cells.map(({ source }) => source.row),
      ).toEqual([0, 0, 2, 2]);
      expect(
        fragmentGrid(artifact, 2).cells.map(({ source }) => source.row),
      ).toEqual([0, 0, 3, 3]);
      expect(artifact.diagnostics).toEqual([]);
    } finally {
      editor.dispose();
    }
  });

  it("does not couple header styling to row keep behavior", () => {
    const editor = createTestEditor(
      configureTableFullTestExtension({
        defaultColumnWidth: 80,
        minimumRowHeight: 40,
        cellPadding: 0,
        minimumLineHeight: 20,
      }),
    );
    try {
      editor.update(
        () => {
          const table = $createTableNodeWithDimensions(3, 2, true);
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append($createTextNode("before table")),
              table,
            );
        },
        { discrete: true },
      );

      const layout = layoutEditorStateForTest(editor, {
        width: 160,
        padding: 0,
        lineHeight: 20,
        blockGap: 0,
        measureText: (text) => text.length * 8,
      });
      const paragraph = layout.blocks[0]!;
      const table = layout.blocks[1]!;
      expect(table.grid?.rowOffsets).toEqual([0, 40, 80, 120]);

      const headerHeight = table.grid!.rowOffsets[1]!;
      const artifact = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "header-orphan-table-body",
          layout,
        }),
        fragmentainerAt(index) {
          return index === 0
            ? fragmentainer(
                index,
                paragraph.box.marginBox.height + headerHeight,
              )
            : index === 1
              ? fragmentainer(index, table.box.marginBox.height)
              : null;
        },
      });

      expect(artifact.completed).toBe(true);
      expect(fragmentHeights(artifact)).toEqual([60, 80]);
      expect(
        fragmentGrid(artifact, 0).cells.every(({ source }) => source.row === 0),
      ).toBe(true);
      expect(
        fragmentGrid(artifact, 1).cells.every(({ source }) => source.row > 0),
      ).toBe(true);
      expect(artifact.diagnostics).toEqual([]);
    } finally {
      editor.dispose();
    }
  });

  it("resumes complete cell cursors without translating source flow geometry", () => {
    const editor = createTestEditor(
      configureTableFullTestExtension({
        defaultColumnWidth: 80,
        minimumRowHeight: 40,
        cellPadding: 0,
        minimumLineHeight: 20,
      }),
    );
    try {
      editor.update(
        () => {
          const table = $createTableNodeWithDimensions(4, 2, false);
          const rows = table.getChildren();
          const firstRow = rows[0];
          const secondRow = rows[1];
          if (!$isTableRowNode(firstRow) || !$isTableRowNode(secondRow)) {
            throw new Error("expected table rows");
          }
          const spanning = firstRow.getChildAtIndex(0);
          const covered = secondRow.getChildAtIndex(0);
          if (!$isTableCellNode(spanning) || !$isTableCellNode(covered)) {
            throw new Error("expected row-spanning cells");
          }
          spanning.setRowSpan(2);
          covered.remove();

          for (const [rowIndex, row] of rows.entries()) {
            if (!$isTableRowNode(row)) {
              throw new Error("expected direct table row");
            }
            for (const cell of row.getChildren()) {
              if (!$isTableCellNode(cell)) {
                throw new Error("expected direct table cell");
              }
              const text = cell.getFirstDescendant();
              if (!$isTextNode(text)) {
                throw new Error("expected cell TextNode");
              }
              text.setTextContent(`row-${rowIndex}`);
            }
          }
          $getRoot().clear().append(table);
        },
        { discrete: true },
      );

      const layout = layoutEditorStateForTest(editor, {
        width: 160,
        padding: 0,
        lineHeight: 20,
        measureText: (text) => text.length * 8,
      });
      const block = layout.blocks[0]!;
      expect(layout.coordinateSpace).toBe("flow-local");
      expect(block.box.marginBox.y).toBe(0);
      expect(block.grid?.rowOffsets).toEqual([0, 40, 80, 120, 160]);

      const first = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "table-body",
          layout,
        }),
        fragmentainerAt(index) {
          return index === 0 ? fragmentainer(index, 80) : null;
        },
      });
      expect(first.completed).toBe(false);
      expect(first.fragments).toHaveLength(1);
      expect(first.fragments[0]?.layoutFragment?.height).toBe(80);
      expect(first.nextCursor?.continuation?.payload.grid?.rowIndex).toBe(2);
      expect(first.nextCursor?.fingerprint).toBeTruthy();

      const resumed = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "table-body",
          layout,
        }),
        fragmentainerAt: (index) => fragmentainer(index, 80),
        previousAcceptedArtifact: first,
      });
      expect(resumed.completed).toBe(true);
      expect(fragmentHeights(resumed)).toEqual([80, 80]);
      expect(resumed.fragments[0]?.nextCursor?.fingerprint).toBe(
        first.nextCursor?.fingerprint,
      );
      expect(resumed.diagnostics).toEqual([]);

      // Fragmentation is disposable composition state. It must never write
      // physical target/page coordinates back into the accepted flow layout.
      expect(layout.blocks[0]?.box.marginBox.y).toBe(0);
      expect(layout.blocks[0]?.grid?.rowOffsets).toEqual([0, 40, 80, 120, 160]);
    } finally {
      editor.dispose();
    }
  });

  it("continues tall cell units while preserving a finished short peer", () => {
    const editor = createTestEditor(
      configureTableFullTestExtension({
        defaultColumnWidth: 80,
        minimumRowHeight: 20,
        cellPadding: 0,
        minimumLineHeight: 20,
      }),
    );
    let tallCellKey = "";
    let shortCellKey = "";
    let tallTextKeys: readonly string[] = [];
    try {
      editor.update(
        () => {
          const table = $createTableNodeWithDimensions(1, 2, false);
          const row = table.getFirstChild();
          if (!$isTableRowNode(row)) {
            throw new Error("expected table row");
          }
          const tall = row.getChildAtIndex(0);
          const short = row.getChildAtIndex(1);
          if (!$isTableCellNode(tall) || !$isTableCellNode(short)) {
            throw new Error("expected table cells");
          }
          tallCellKey = tall.getKey();
          shortCellKey = short.getKey();
          tallTextKeys = replaceCellWithParagraphs(tall, [
            "one",
            "two",
            "three",
          ]);
          replaceCellWithParagraphs(short, ["peer"]);
          $getRoot().clear().append(table);
        },
        { discrete: true },
      );

      const layout = layoutEditorStateForTest(editor, {
        width: 160,
        padding: 0,
        lineHeight: 20,
        blockGap: 0,
        measureText: (text) => text.length * 8,
      });
      const block = layout.blocks[0]!;
      expect(block.grid?.rowOffsets).toEqual([0, 60]);

      const artifact = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "tall-multi-paragraph-cell",
          layout,
        }),
        fragmentainerAt: (index) => fragmentainer(index, 40),
      });
      expect(fragmentHeights(artifact)).toEqual([40, 20]);
      expect(cellSourceKeys(fragmentCell(artifact, 0, tallCellKey))).toEqual(
        tallTextKeys.slice(0, 2),
      );
      expect(cellSourceKeys(fragmentCell(artifact, 1, tallCellKey))).toEqual(
        tallTextKeys.slice(2),
      );
      const shortContinuation = fragmentCell(artifact, 1, shortCellKey);
      expect(shortContinuation.blocks).toEqual([]);
      expect(shortContinuation.rect.height).toBe(20);
      expect(artifact.diagnostics).toEqual([]);
    } finally {
      editor.dispose();
    }
  });

  it("uses a descendant block boundary without treating it as an emergency row split", () => {
    const editor = createTestEditor(
      configureTableFullTestExtension({
        defaultColumnWidth: 80,
        minimumRowHeight: 20,
        cellPadding: 0,
        minimumLineHeight: 20,
      }),
    );
    try {
      editor.update(
        () => {
          const table = $createTableNodeWithDimensions(2, 1, false);
          const secondRow = table.getChildAtIndex(1);
          const secondCell = $isTableRowNode(secondRow)
            ? secondRow.getFirstChild()
            : null;
          if (!$isTableCellNode(secondCell)) {
            throw new Error("expected second-row cell");
          }
          replaceCellWithParagraphs(secondCell, ["two-a", "two-b"]);
          $getRoot().clear().append(table);
        },
        { discrete: true },
      );

      const layout = layoutEditorStateForTest(editor, {
        width: 80,
        padding: 0,
        lineHeight: 20,
        blockGap: 0,
        measureText: (text) => text.length * 8,
      });
      const block = layout.blocks[0]!;
      expect(block.grid?.rowOffsets).toEqual([0, 20, 60]);

      const artifact = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "prefer-whole-next-row",
          layout,
        }),
        fragmentainerAt: (index) => fragmentainer(index, 50),
      });
      expect(fragmentHeights(artifact)).toEqual([40, 20]);
      expect(artifact.diagnostics).toEqual([]);
    } finally {
      editor.dispose();
    }
  });

  it("splits wrapped text at a measured line seam in remaining page space", () => {
    const editor = createTestEditor(
      configureTableFullTestExtension({
        defaultColumnWidth: 80,
        minimumRowHeight: 20,
        cellPadding: 0,
        minimumLineHeight: 20,
      }),
    );
    try {
      editor.update(
        () => {
          const table = $createTableNodeWithDimensions(1, 1, false);
          const row = table.getFirstChild();
          const cell = $isTableRowNode(row) ? row.getFirstChild() : null;
          if (!$isTableCellNode(cell)) {
            throw new Error("expected table cell");
          }
          cell
            .clear()
            .append(
              $createParagraphNode().append($createTextNode("abcdefghijk")),
            );
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append($createTextNode("before")),
              table,
            );
        },
        { discrete: true },
      );

      const layout = layoutEditorStateForTest(editor, {
        width: 80,
        padding: 0,
        lineHeight: 20,
        blockGap: 0,
        measureText: (text) => text.length * 8,
      });
      expect(layout.blocks[0]?.box.marginBox.height).toBe(20);
      expect(layout.blocks[1]?.box.marginBox.height).toBe(40);

      const artifact = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "split-wrapped-row-text",
          layout,
        }),
        fragmentainerAt: (index) => fragmentainer(index, 50),
      });
      expect(fragmentHeights(artifact)).toEqual([40, 20]);
      expect(artifact.diagnostics).toEqual([]);
    } finally {
      editor.dispose();
    }
  });

  it("uses a structural cell boundary on the current page before a nested grid continuation", () => {
    const editor = createTestEditor(
      configureTableFullTestExtension({
        defaultColumnWidth: 80,
        minimumRowHeight: 20,
        cellPadding: 0,
        minimumLineHeight: 20,
      }),
    );
    try {
      editor.update(
        () => {
          const outer = $createTableNodeWithDimensions(1, 2, false);
          const outerRow = outer.getFirstChild();
          if (!$isTableRowNode(outerRow)) {
            throw new Error("expected outer row");
          }
          const host = outerRow.getChildAtIndex(0);
          const peer = outerRow.getChildAtIndex(1);
          if (!$isTableCellNode(host) || !$isTableCellNode(peer)) {
            throw new Error("expected outer cells");
          }
          host
            .clear()
            .append($createParagraphNode().append($createTextNode("outer")));
          peer
            .clear()
            .append($createParagraphNode().append($createTextNode("peer")));

          const inner = $createTableNodeWithDimensions(2, 1, false);
          host.append(inner);
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append($createTextNode("before")),
              outer,
            );
        },
        { discrete: true },
      );

      const layout = layoutEditorStateForTest(editor, {
        width: 160,
        padding: 0,
        lineHeight: 20,
        blockGap: 0,
        measureText: (text) => text.length * 8,
      });
      expect(layout.blocks[0]?.box.marginBox.height).toBe(20);
      expect(layout.blocks[1]?.box.marginBox.height).toBe(60);

      const artifact = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "nested-grid-structural-boundary",
          layout,
        }),
        fragmentainerAt: (index) => fragmentainer(index, 40),
      });
      expect(fragmentHeights(artifact)).toEqual([40, 40]);
      expect(artifact.diagnostics).toEqual([]);
    } finally {
      editor.dispose();
    }
  });

  it("keeps the first text line on the current page when a peer has a structural seam", () => {
    const editor = createTestEditor(
      configureTableFullTestExtension({
        defaultColumnWidth: 80,
        minimumRowHeight: 20,
        cellPadding: 0,
        minimumLineHeight: 20,
      }),
    );
    try {
      editor.update(
        () => {
          const outer = $createTableNodeWithDimensions(1, 2, false);
          const outerRow = outer.getFirstChild();
          if (!$isTableRowNode(outerRow)) {
            throw new Error("expected outer row");
          }
          const host = outerRow.getChildAtIndex(0);
          const peer = outerRow.getChildAtIndex(1);
          if (!$isTableCellNode(host) || !$isTableCellNode(peer)) {
            throw new Error("expected outer cells");
          }
          replaceCellWithParagraphs(host, ["outer"]);
          host.append($createTableNodeWithDimensions(2, 1, false));
          replaceCellWithParagraphs(peer, ["abcdefghijk"]);
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append($createTextNode("before-a")),
              $createParagraphNode().append($createTextNode("before-b")),
              outer,
            );
        },
        { discrete: true },
      );

      const layout = layoutEditorStateForTest(editor, {
        width: 160,
        padding: 0,
        lineHeight: 20,
        blockGap: 0,
        measureText: (text) => text.length * 8,
      });
      expect(layout.blocks.map((block) => block.box.marginBox.height)).toEqual([
        20, 20, 60,
      ]);

      const artifact = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "text-overflow-at-peer-structural-seam",
          layout,
        }),
        fragmentainerAt: (index) => fragmentainer(index, 60),
      });
      expect(fragmentHeights(artifact)).toEqual([60, 40]);
      expect(artifact.diagnostics).toEqual([]);
    } finally {
      editor.dispose();
    }
  });

  it("keeps peer text ownership local while a nested peer advances independently", () => {
    const editor = createTestEditor(
      configureTableFullTestExtension({
        defaultColumnWidth: 80,
        minimumRowHeight: 20,
        cellPadding: 0,
        minimumLineHeight: 20,
      }),
    );
    let peerCellKey = "";
    let peerTextKey = "";
    try {
      editor.update(
        () => {
          const outer = $createTableNodeWithDimensions(1, 2, false);
          const outerRow = outer.getFirstChild();
          if (!$isTableRowNode(outerRow)) {
            throw new Error("expected outer row");
          }
          const host = outerRow.getChildAtIndex(0);
          const peer = outerRow.getChildAtIndex(1);
          if (!$isTableCellNode(host) || !$isTableCellNode(peer)) {
            throw new Error("expected outer cells");
          }
          const inner = $createTableNodeWithDimensions(3, 1, false);
          host.clear().append(inner);
          peerCellKey = peer.getKey();
          peerTextKey = replaceCellWithParagraphs(peer, ["abcdefghijk"])[0]!;
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append($createTextNode("before")),
              outer,
            );
        },
        { discrete: true },
      );

      const layout = layoutEditorStateForTest(editor, {
        width: 160,
        padding: 0,
        lineHeight: 20,
        blockGap: 0,
        measureText: (text) => text.length * 8,
      });
      expect(layout.blocks[0]?.box.marginBox.height).toBe(20);
      expect(layout.blocks[1]?.box.marginBox.height).toBe(60);

      const artifact = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "nested-peer-shared-seam-ownership",
          layout,
        }),
        fragmentainerAt: (index) => fragmentainer(index, 50),
      });
      expect(fragmentHeights(artifact)).toEqual([40, 40]);
      expect(cellSourceKeys(fragmentCell(artifact, 0, peerCellKey))).toEqual([
        peerTextKey,
      ]);
      expect(cellSourceKeys(fragmentCell(artifact, 1, peerCellKey))).toEqual([
        peerTextKey,
      ]);
      expect(artifact.diagnostics).toEqual([]);
    } finally {
      editor.dispose();
    }
  });

  it("splits an actually oversized paragraph by its own text seams", () => {
    const editor = createTestEditor(
      configureTableFullTestExtension({
        defaultColumnWidth: 80,
        minimumRowHeight: 20,
        cellPadding: 0,
        minimumLineHeight: 20,
      }),
    );
    let peerCellKey = "";
    let peerTextKey = "";
    try {
      editor.update(
        () => {
          const outer = $createTableNodeWithDimensions(1, 2, false);
          const outerRow = outer.getFirstChild();
          if (!$isTableRowNode(outerRow)) {
            throw new Error("expected outer row");
          }
          const host = outerRow.getChildAtIndex(0);
          const peer = outerRow.getChildAtIndex(1);
          if (!$isTableCellNode(host) || !$isTableCellNode(peer)) {
            throw new Error("expected outer cells");
          }
          host.clear().append($createTableNodeWithDimensions(3, 1, false));
          peerCellKey = peer.getKey();
          peerTextKey = replaceCellWithParagraphs(peer, [
            "abcdefghijklmnopqrstu",
          ])[0]!;
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append($createTextNode("before")),
              outer,
            );
        },
        { discrete: true },
      );

      const layout = layoutEditorStateForTest(editor, {
        width: 160,
        padding: 0,
        lineHeight: 20,
        blockGap: 0,
        measureText: (text) => text.length * 8,
      });
      expect(layout.blocks[1]?.box.marginBox.height).toBe(60);

      const artifact = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "oversized-text-owns-its-split",
          layout,
        }),
        fragmentainerAt: (index) => fragmentainer(index, 50),
      });
      expect(fragmentHeights(artifact)).toEqual([40, 40]);
      const firstPeer = fragmentCell(artifact, 0, peerCellKey);
      const secondPeer = fragmentCell(artifact, 1, peerCellKey);
      expect(cellSourceKeys(firstPeer)).toEqual([peerTextKey]);
      expect(cellSourceKeys(secondPeer)).toEqual([peerTextKey]);
      expect(firstPeer.blocks.flatMap(({ lines }) => lines)).toHaveLength(1);
      expect(secondPeer.blocks.flatMap(({ lines }) => lines)).toHaveLength(2);
      expect(artifact.diagnostics).toEqual([]);
    } finally {
      editor.dispose();
    }
  });

  it("continues a rowSpan cell with explicit cut-edge ownership", () => {
    const editor = createTestEditor(
      configureTableFullTestExtension({
        defaultColumnWidth: 80,
        minimumRowHeight: 40,
        cellPadding: 0,
        minimumLineHeight: 20,
      }),
    );
    let spanningCellKey = "";
    let spanningTextKeys: readonly string[] = [];
    try {
      editor.update(
        () => {
          const table = $createTableNodeWithDimensions(2, 2, false);
          const firstRow = table.getChildAtIndex(0);
          const secondRow = table.getChildAtIndex(1);
          if (!$isTableRowNode(firstRow) || !$isTableRowNode(secondRow)) {
            throw new Error("expected table rows");
          }
          const spanning = firstRow.getChildAtIndex(0);
          const covered = secondRow.getChildAtIndex(0);
          const firstPeer = firstRow.getChildAtIndex(1);
          const secondPeer = secondRow.getChildAtIndex(1);
          if (
            !$isTableCellNode(spanning) ||
            !$isTableCellNode(covered) ||
            !$isTableCellNode(firstPeer) ||
            !$isTableCellNode(secondPeer)
          ) {
            throw new Error("expected table cells");
          }
          spanning.setRowSpan(2);
          covered.remove();
          spanningCellKey = spanning.getKey();
          spanningTextKeys = replaceCellWithParagraphs(spanning, [
            "one",
            "two",
            "three",
            "four",
          ]);
          replaceCellWithParagraphs(firstPeer, ["first peer"]);
          replaceCellWithParagraphs(secondPeer, ["second peer"]);
          $getRoot().clear().append(table);
        },
        { discrete: true },
      );

      const layout = layoutEditorStateForTest(editor, {
        width: 160,
        padding: 0,
        lineHeight: 20,
        blockGap: 0,
        measureText: (text) => text.length * 8,
      });
      const block = layout.blocks[0]!;
      expect(block.grid?.rowOffsets).toEqual([0, 40, 80]);

      const artifact = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "rowspan-cell-continuation",
          layout,
        }),
        fragmentainerAt: (index) => fragmentainer(index, 40),
      });
      expect(fragmentHeights(artifact)).toEqual([40, 40]);
      const firstSpan = fragmentCell(artifact, 0, spanningCellKey);
      const lastSpan = fragmentCell(artifact, 1, spanningCellKey);
      expect(cellSourceKeys(firstSpan)).toEqual(spanningTextKeys.slice(0, 2));
      expect(cellSourceKeys(lastSpan)).toEqual(spanningTextKeys.slice(2));
      expect(firstSpan.fragmentPaint?.blockEnd).toBe("paint");
      expect(lastSpan.fragmentPaint?.blockStart).toBe("paint");
      expect(artifact.diagnostics).toEqual([]);
    } finally {
      editor.dispose();
    }
  });

  it("continues non-collinear peers and minimum-height nested rows without clipping content", () => {
    const editor = createTestEditor(
      configureTableFullTestExtension({
        defaultColumnWidth: 80,
        minimumRowHeight: 20,
        cellPadding: 0,
        minimumLineHeight: 20,
      }),
    );
    try {
      editor.update(
        () => {
          const outer = $createTableNodeWithDimensions(1, 2, false);
          const outerRow = outer.getFirstChild();
          if (!$isTableRowNode(outerRow)) {
            throw new Error("expected outer row");
          }
          const tall = outerRow.getChildAtIndex(0);
          const nestedOwner = outerRow.getChildAtIndex(1);
          if (!$isTableCellNode(tall) || !$isTableCellNode(nestedOwner)) {
            throw new Error("expected outer cells");
          }
          replaceCellWithParagraphs(tall, ["one", "two", "three"]);
          const inner = $createTableNodeWithDimensions(1, 1, false);
          const innerRow = inner.getFirstChild();
          if (!$isTableRowNode(innerRow)) {
            throw new Error("expected inner row");
          }
          innerRow.setHeight(60);
          nestedOwner.clear().append(inner);
          $getRoot().clear().append(outer);
        },
        { discrete: true },
      );

      const layout = layoutEditorStateForTest(editor, {
        width: 160,
        padding: 0,
        lineHeight: 20,
        blockGap: 0,
        measureText: (text) => text.length * 8,
      });
      expect(layout.blocks[0]?.box.marginBox.height).toBe(60);

      const artifact = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "non-collinear-cell-seams",
          layout,
        }),
        fragmentainerAt: (index) => fragmentainer(index, 40),
      });
      expect(fragmentHeights(artifact)).toEqual([40, 20]);
      expect(artifact.diagnostics).toEqual([]);
    } finally {
      editor.dispose();
    }
  });

  it("combines a complete repeated header replica with a rowSpan body continuation", () => {
    const editor = createTestEditor(
      configureTableFullTestExtension({
        defaultColumnWidth: 80,
        minimumRowHeight: 20,
        cellPadding: 0,
        minimumLineHeight: 20,
        repeatedHeaderRows: "repeat-leading",
      }),
    );
    let headerCellKey = "";
    let spanningCellKey = "";
    let spanningTextKeys: readonly string[] = [];
    try {
      editor.update(
        () => {
          const table = $createTableNodeWithDimensions(3, 2, true);
          const headerRow = table.getChildAtIndex(0);
          const firstBodyRow = table.getChildAtIndex(1);
          const secondBodyRow = table.getChildAtIndex(2);
          if (
            !$isTableRowNode(headerRow) ||
            !$isTableRowNode(firstBodyRow) ||
            !$isTableRowNode(secondBodyRow)
          ) {
            throw new Error("expected table rows");
          }
          const headerCell = headerRow.getChildAtIndex(0);
          const spanning = firstBodyRow.getChildAtIndex(0);
          const covered = secondBodyRow.getChildAtIndex(0);
          if (
            !$isTableCellNode(headerCell) ||
            !$isTableCellNode(spanning) ||
            !$isTableCellNode(covered)
          ) {
            throw new Error("expected table cells");
          }
          headerCellKey = headerCell.getKey();
          spanningCellKey = spanning.getKey();
          replaceCellWithParagraphs(headerCell, ["header"]);
          spanning.setRowSpan(2);
          covered.remove();
          spanningTextKeys = replaceCellWithParagraphs(spanning, [
            "one",
            "two",
            "three",
            "four",
          ]);
          $getRoot().clear().append(table);
        },
        { discrete: true },
      );

      const layout = layoutEditorStateForTest(editor, {
        width: 160,
        padding: 0,
        lineHeight: 20,
        blockGap: 0,
        measureText: (text) => text.length * 8,
      });
      expect(layout.blocks[0]?.grid?.rowOffsets).toEqual([0, 20, 60, 100]);

      const artifact = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "repeat-leading-rowspan-continuation",
          layout,
        }),
        fragmentainerAt: (index) => fragmentainer(index, 60),
      });
      expect(artifact.fragments).toHaveLength(2);
      const repeatedHeader = fragmentCell(artifact, 1, headerCellKey);
      expect(repeatedHeader.rect).toMatchObject({ y: 0, height: 20 });
      const continued = fragmentCell(artifact, 1, spanningCellKey);
      expect(cellSourceKeys(continued)).toEqual(spanningTextKeys.slice(2));
      expect(continued.fragmentPaint?.blockStart).toBe("paint");
      const headerParagraphKey = repeatedHeader.blocks[0]!.key;
      expect(
        fragmentationScene(artifact)
          .sourceOccurrencesByBlockKey.get(headerParagraphKey)
          ?.map(({ role }) => role),
      ).toEqual(["canonical", "replica"]);
      expect(artifact.diagnostics).toEqual([]);
    } finally {
      editor.dispose();
    }
  });

  it("attaches a complete repeated header to a split inside the first body row", () => {
    const editor = createTestEditor(
      configureTableFullTestExtension({
        defaultColumnWidth: 80,
        minimumRowHeight: 20,
        cellPadding: 0,
        minimumLineHeight: 20,
        repeatedHeaderRows: "repeat-leading",
      }),
    );
    let headerCellKey = "";
    let bodyCellKey = "";
    let bodyTextKeys: readonly string[] = [];
    try {
      editor.update(
        () => {
          const table = $createTableNodeWithDimensions(2, 1, true);
          const headerRow = table.getChildAtIndex(0);
          const bodyRow = table.getChildAtIndex(1);
          if (!$isTableRowNode(headerRow) || !$isTableRowNode(bodyRow)) {
            throw new Error("expected table rows");
          }
          const header = headerRow.getFirstChild();
          const body = bodyRow.getFirstChild();
          if (!$isTableCellNode(header) || !$isTableCellNode(body)) {
            throw new Error("expected table cells");
          }
          headerCellKey = header.getKey();
          bodyCellKey = body.getKey();
          replaceCellWithParagraphs(header, ["header"]);
          bodyTextKeys = replaceCellWithParagraphs(body, [
            "one",
            "two",
            "three",
          ]);
          $getRoot().clear().append(table);
        },
        { discrete: true },
      );

      const layout = layoutEditorStateForTest(editor, {
        width: 80,
        padding: 0,
        lineHeight: 20,
        blockGap: 0,
        measureText: (text) => text.length * 8,
      });
      expect(layout.blocks[0]?.grid?.rowOffsets).toEqual([0, 20, 80]);

      const artifact = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "repeat-leading-measured-cell-split",
          layout,
        }),
        fragmentainerAt: (index) => fragmentainer(index, 60),
      });
      expect(artifact.fragments).toHaveLength(2);
      const headerReplica = fragmentCell(artifact, 1, headerCellKey);
      expect(headerReplica.rect).toMatchObject({ y: 0, height: 20 });
      expect(cellSourceKeys(fragmentCell(artifact, 1, bodyCellKey))).toEqual(
        bodyTextKeys.slice(2),
      );
      expect(
        fragmentationScene(artifact)
          .sourceOccurrencesByBlockKey.get(headerReplica.blocks[0]!.key)
          ?.map(({ role }) => role),
      ).toEqual(["canonical", "replica"]);
      expect(artifact.diagnostics).toEqual([]);
    } finally {
      editor.dispose();
    }
  });

  it("ends a finished rowSpan cell on its page instead of opening a minimum-height page", () => {
    const editor = createTestEditor(
      configureTableFullTestExtension({
        defaultColumnWidth: 80,
        minimumRowHeight: 40,
        cellPadding: 0,
        minimumLineHeight: 20,
      }),
    );
    try {
      editor.update(
        () => {
          const table = $createTableNodeWithDimensions(2, 1, false);
          const firstRow = table.getChildAtIndex(0);
          const secondRow = table.getChildAtIndex(1);
          if (!$isTableRowNode(firstRow) || !$isTableRowNode(secondRow)) {
            throw new Error("expected table rows");
          }
          const spanning = firstRow.getFirstChild();
          const covered = secondRow.getFirstChild();
          if (!$isTableCellNode(spanning) || !$isTableCellNode(covered)) {
            throw new Error("expected cells");
          }
          spanning.setRowSpan(2);
          covered.remove();
          $getRoot().clear().append(table);
        },
        { discrete: true },
      );
      const layout = layoutEditorStateForTest(editor, {
        width: 80,
        padding: 0,
        lineHeight: 20,
        measureText: (text) => text.length * 8,
      });

      const artifact = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "oversized-table-row-group",
          layout,
        }),
        fragmentainerAt: (index) => fragmentainer(index, 40),
      });
      expect(artifact.completed).toBe(true);
      // Minimum row height constrains only the logical rows' total: once the
      // spanning content ended, the second row's minimum is folded away.
      expect(fragmentHeights(artifact)).toEqual([40]);
      const [cell] = fragmentGrid(artifact, 0).cells;
      expect(cell!.rect.height).toBe(40);
      expect(cell!.fragmentPaint?.blockStart).toBe("source");
      expect(cell!.fragmentPaint?.blockEnd).toBe("source");
      expect(artifact.diagnostics).toEqual([]);
    } finally {
      editor.dispose();
    }
  });
});

function fragmentainer(
  index: number,
  blockSize: number,
): CanvasFragmentainerSpec {
  return Object.freeze({
    id: `frame-${index}`,
    rect: Object.freeze({
      x: 0,
      y: 0,
      width: 160,
      height: blockSize,
    }),
    blockSize,
    writingMode: "horizontal-tb",
  });
}

function replaceCellWithParagraphs(
  cell: import("@lexical/table").TableCellNode,
  values: readonly string[],
): readonly string[] {
  const paragraphs = values.map((value) => {
    const text = $createTextNode(value);
    return {
      paragraph: $createParagraphNode().append(text),
      textKey: text.getKey(),
    };
  });
  cell.clear().append(...paragraphs.map(({ paragraph }) => paragraph));
  return Object.freeze(paragraphs.map(({ textKey }) => textKey));
}
