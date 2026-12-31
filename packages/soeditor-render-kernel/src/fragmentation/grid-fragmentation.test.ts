import { describe, expect, it } from "vitest";
import {
  createBlockBoxGeometry,
  resolveCanvasBlockBoxStyle,
} from "../layout/block-box.js";
import { stackedFlowBlockSize } from "../layout/stack-blocks.js";
import { translateBlockLayout } from "../layout/translate-layout.js";
import { GEOMETRY_EPSILON } from "../shared/geometry.js";
import type {
  BlockGridCellLayout,
  BlockLayout,
  BlockLine,
  UnpositionedBlock,
  UnpositionedBlockGridLayout,
} from "../layout/types.js";
import type { CanvasBlockGridCell } from "../projection/types.js";
import { fragmentGridBlock } from "./grid-fragmentation.js";
import type {
  GridContinuation,
  GridFragmentResult,
} from "./grid-fragment-types.js";

function paragraph(key: string, heights: readonly number[]): BlockLayout {
  const height = heights.reduce((total, value) => total + value, 0);
  const text = heights.map(() => "x").join("\n");
  const box = createBlockBoxGeometry(resolveCanvasBlockBoxStyle(), 80, height);
  let y = 0;
  const lines: BlockLine[] = heights.map((size, index) => {
    const line = Object.freeze({
      paragraphId: key,
      fontRevision: 1,
      lineIndex: index,
      text: "x",
      x: 0,
      y,
      width: 10,
      height: size,
      nativeRect: Object.freeze({ x: 0, y, width: 10, height: size }),
      ascent: size,
      descent: 0,
      baseline: y + size,
      nativeAscent: size,
      nativeDescent: 0,
      nativeBaseline: y + size,
      startOffset: index * 2,
      displayEnd: index * 2 + 1,
      endExcludingWhitespace: index * 2 + 1,
      endOffset: Math.min(text.length, index * 2 + 2),
      hardBreak: index < heights.length - 1,
    });
    y += size;
    return line;
  });
  const intrinsic: UnpositionedBlock = Object.freeze({
    key,
    type: "paragraph",
    text,
    box,
    textNodeKeys: Object.freeze([`${key}-text`]),
    textNodeRanges: Object.freeze([{ start: 0, end: text.length }]),
    sourceRanges: Object.freeze([
      {
        key: `${key}-text`,
        type: "text" as const,
        start: 0,
        end: text.length,
        sourceStart: 0,
        sourceEnd: text.length,
        mapping: "identity" as const,
      },
    ]),
  });
  return Object.freeze({
    key,
    type: "paragraph",
    text,
    box,
    textNodeKeys: intrinsic.textNodeKeys,
    textNodeRanges: intrinsic.textNodeRanges,
    sourceRanges: intrinsic.sourceRanges!,
    intrinsic,
    lines: Object.freeze(lines),
    paragraphOrigin: Object.freeze({ x: 0, y: 0 }),
  });
}

interface TestCell {
  readonly key: string;
  readonly row: number;
  readonly column: number;
  readonly blocks: readonly BlockLayout[];
  readonly rowSpan?: number;
  readonly columnSpan?: number;
  readonly verticalAlign?: CanvasBlockGridCell["verticalAlign"];
  readonly breakInside?: "auto" | "avoid" | null;
}

function grid(
  key: string,
  input: readonly TestCell[],
  options: {
    readonly padding?: number;
    readonly minimumRows?: readonly number[];
    readonly prefixEnd?: number;
    readonly avoidRows?: readonly number[];
    readonly minimumStartUnits?: number;
    readonly minimumEndUnits?: number;
    readonly omitRowPolicy?: boolean;
    readonly forcedRows?: readonly number[];
  } = {},
): BlockLayout {
  const rows = Math.max(...input.map((cell) => cell.row + (cell.rowSpan ?? 1)));
  const columns = Math.max(
    ...input.map((cell) => cell.column + (cell.columnSpan ?? 1)),
  );
  const padding = options.padding ?? 0;
  const minimumRows =
    options.minimumRows ?? Array.from({ length: rows }, () => 0);
  const rowHeights = [...minimumRows];
  // Mirrors block-grid layout: every cell flow is at least one line box.
  const flowHeight = (blocks: readonly BlockLayout[]) =>
    stackedFlowBlockSize(
      blocks.reduce((total, block) => total + block.box.marginBox.height, 0),
      padding,
      20,
    );
  for (const cell of input) {
    const cellHeight = flowHeight(cell.blocks);
    const span = cell.rowSpan ?? 1;
    if (span === 1)
      rowHeights[cell.row] = Math.max(rowHeights[cell.row]!, cellHeight);
  }
  for (const cell of input.filter(
    (candidate) => (candidate.rowSpan ?? 1) > 1,
  )) {
    const span = cell.rowSpan!;
    const height = flowHeight(cell.blocks);
    const current = rowHeights
      .slice(cell.row, cell.row + span)
      .reduce((total, value) => total + value, 0);
    if (height > current)
      for (let row = cell.row; row < cell.row + span; row += 1)
        rowHeights[row] = rowHeights[row]! + (height - current) / span;
  }
  const rowOffsets = [0];
  for (const height of rowHeights) rowOffsets.push(rowOffsets.at(-1)! + height);
  const columnOffsets = Array.from(
    { length: columns + 1 },
    (_, index) => index * 100,
  );
  const cells: BlockGridCellLayout[] = input.map((cell) => {
    const source = Object.freeze({
      key: cell.key,
      row: cell.row,
      column: cell.column,
      ...(cell.rowSpan === undefined ? {} : { rowSpan: cell.rowSpan }),
      ...(cell.columnSpan === undefined ? {} : { columnSpan: cell.columnSpan }),
      ...(cell.verticalAlign === undefined
        ? {}
        : { verticalAlign: cell.verticalAlign }),
      ...(cell.breakInside === null
        ? {}
        : {
            fragmentation: Object.freeze({
              breakInside: cell.breakInside ?? "auto",
              minimumStartUnits: options.minimumStartUnits ?? 1,
              minimumEndUnits: options.minimumEndUnits ?? 1,
              fragmentEdges: Object.freeze({
                blockStart: "paint" as const,
                blockEnd: "paint" as const,
              }),
            }),
          }),
    });
    const rect = Object.freeze({
      x: columnOffsets[cell.column]!,
      y: rowOffsets[cell.row]!,
      width: (cell.columnSpan ?? 1) * 100,
      height:
        rowOffsets[cell.row + (cell.rowSpan ?? 1)]! - rowOffsets[cell.row]!,
    });
    const contentRect = Object.freeze({
      x: rect.x + padding,
      y: rect.y + padding,
      width: rect.width - padding * 2,
      height: rect.height - padding * 2,
    });
    const contentHeight = cell.blocks.reduce(
      (total, block) => total + block.box.marginBox.height,
      0,
    );
    const slack = Math.max(0, contentRect.height - contentHeight);
    let y =
      contentRect.y +
      (cell.verticalAlign === "center"
        ? slack / 2
        : cell.verticalAlign === "end"
          ? slack
          : 0);
    const blocks = cell.blocks.map((block) => {
      const placed = translateBlockLayout(
        block,
        contentRect.x - block.box.marginBox.x,
        y - block.box.marginBox.y,
      );
      y += block.box.marginBox.height;
      return placed;
    });
    return Object.freeze({
      source,
      rect,
      contentRect,
      blocks: Object.freeze(blocks),
    });
  });
  const unpositionedGrid: UnpositionedBlockGridLayout = Object.freeze({
    width: columns * 100,
    minimumInlineSize: columns * 100,
    height: rowOffsets.at(-1)!,
    columnWidths: Object.freeze(Array.from({ length: columns }, () => 100)),
    minimumRowHeights: Object.freeze(minimumRows),
    columnOffsets: Object.freeze(columnOffsets),
    rowOffsets: Object.freeze(rowOffsets),
    cellPadding: padding,
    lineHeight: 20,
    cells: Object.freeze(
      cells.map((cell) =>
        Object.freeze({
          ...cell,
          intrinsicBlocks: Object.freeze(
            cell.blocks.map((block) => block.intrinsic),
          ),
        }),
      ),
    ),
    ...(options.prefixEnd === undefined
      ? {}
      : {
          continuationPrefixRows: Object.freeze({
            startRow: 0,
            endRow: options.prefixEnd,
          }),
        }),
    ...(options.forcedRows === undefined
      ? {}
      : { forcedBreakBeforeRows: Object.freeze([...options.forcedRows]) }),
    ...(options.omitRowPolicy
      ? {}
      : {
          rowFragmentation: Object.freeze(
            Array.from({ length: rows }, (_, row) =>
              Object.freeze({
                breakInside: options.avoidRows?.includes(row)
                  ? ("avoid" as const)
                  : ("auto" as const),
              }),
            ),
          ),
        }),
  });
  const box = createBlockBoxGeometry(
    resolveCanvasBlockBoxStyle(),
    columns * 100,
    rowOffsets.at(-1)!,
  );
  const intrinsic: UnpositionedBlock = Object.freeze({
    key,
    type: "grid",
    text: "",
    box,
    textNodeKeys: Object.freeze([]),
    textNodeRanges: Object.freeze([]),
    grid: unpositionedGrid,
  });
  return Object.freeze({
    key,
    type: "grid",
    text: "",
    box,
    textNodeKeys: intrinsic.textNodeKeys,
    textNodeRanges: intrinsic.textNodeRanges,
    intrinsic,
    lines: Object.freeze([]),
    grid: unpositionedGrid,
  });
}

function spanFixture(
  heights: readonly number[],
  options: {
    readonly cellPolicy?: "auto" | "avoid";
    readonly minimumRows?: readonly number[];
    readonly avoidRows?: readonly number[];
    readonly forcedRows?: readonly number[];
    readonly minimumStartUnits?: number;
    readonly minimumEndUnits?: number;
  } = {},
): BlockLayout {
  return grid(
    "table",
    [
      {
        key: "span",
        row: 0,
        column: 0,
        rowSpan: 3,
        breakInside: options.cellPolicy ?? "auto",
        blocks: [paragraph("spanning-paragraph", heights)],
      },
      ...[0, 1, 2].map((row) => ({
        key: `cell:${row}`,
        row,
        column: 1,
        blocks: [paragraph(`paragraph:${row}`, [20])],
      })),
    ],
    { ...options, minimumRows: options.minimumRows ?? [45, 45, 45] },
  );
}

function paginate(
  block: BlockLayout,
  capacity: number | readonly number[],
): readonly GridFragmentResult[] {
  const results: GridFragmentResult[] = [];
  let continuation: GridContinuation | undefined;
  for (let page = 0; page < 100; page += 1) {
    const size =
      typeof capacity === "number"
        ? capacity
        : capacity[page % capacity.length]!;
    const result = fragmentGridBlock({
      block,
      availableBlockSize: size,
      fullBlockSize: size,
      ...(continuation === undefined ? {} : { continuation }),
      forceProgress: true,
    });
    results.push(result);
    expect(result.madeProgress, `no source progress on page ${page}`).toBe(
      true,
    );
    if (result.complete) return results;
    continuation = result.next;
  }
  throw new Error("pagination did not finish");
}

function canonicalUnits(results: readonly GridFragmentResult[]) {
  return results.flatMap((result) =>
    result.occurrences
      .filter((occurrence) => occurrence.role === "canonical")
      .map(
        (occurrence) =>
          `${occurrence.sourceBlockKey}:${occurrence.sourceLineIndex ?? "atom"}`,
      ),
  );
}

describe("parallel grid fragmentation", () => {
  it.each(["start", "center", "end"] as const)(
    "breaks independent line metrics with %s alignment",
    (verticalAlign) => {
      const source = grid("table", [
        {
          key: "left",
          row: 0,
          column: 0,
          blocks: [paragraph("l", [20, 20, 20, 20])],
        },
        {
          key: "right",
          row: 0,
          column: 1,
          blocks: [paragraph("r", [24, 24, 24])],
          verticalAlign,
        },
      ]);
      const results = paginate(source, 40);
      expect(results).toHaveLength(3);
      expect(results.map((result) => result.usedBlockSize)).toEqual([
        40, 40, 24,
      ]);
      expect(canonicalUnits(results).sort()).toEqual([
        "l:0",
        "l:1",
        "l:2",
        "l:3",
        "r:0",
        "r:1",
        "r:2",
      ]);
      expect(results.flatMap((result) => result.diagnostics)).toEqual([]);
      for (const result of results)
        for (const occurrence of result.occurrences) {
          expect(occurrence.fragmentRect.width).toBe(
            occurrence.sourceRect.width,
          );
          expect(occurrence.fragmentRect.height).toBe(
            occurrence.sourceRect.height,
          );
          expect(occurrence.fragmentBlock.intrinsic).toBe(
            occurrence.sourceBlock.intrinsic,
          );
        }
    },
  );

  it("aligns selected content inside each physical cell after unit selection", () => {
    const results = paginate(
      grid("table", [
        {
          key: "left",
          row: 0,
          column: 0,
          blocks: [paragraph("l", [20, 20, 20, 20])],
        },
        {
          key: "right",
          row: 0,
          column: 1,
          blocks: [paragraph("r", [20, 20, 20])],
          verticalAlign: "center",
        },
      ]),
      40,
    );
    expect(results.map((result) => result.usedBlockSize)).toEqual([40, 40]);
    expect(results[1]!.block!.grid!.cells[1]!.blocks[0]!.lines[0]!.y).toBe(10);
  });

  it("retains spanning-cell progress while later logical rows start", () => {
    const source = grid(
      "table",
      [
        {
          key: "span",
          row: 0,
          column: 0,
          rowSpan: 2,
          blocks: [paragraph("long", [20, 20, 20, 20, 20])],
        },
        { key: "r0", row: 0, column: 1, blocks: [paragraph("short0", [20])] },
        { key: "r1", row: 1, column: 1, blocks: [paragraph("short1", [20])] },
      ],
      { minimumRows: [20, 20] },
    );
    const results = paginate(source, 60);
    expect(results).toHaveLength(2);
    expect(canonicalUnits(results).sort()).toEqual([
      "long:0",
      "long:1",
      "long:2",
      "long:3",
      "long:4",
      "short0:0",
      "short1:0",
    ]);
    expect(
      results[0]!.block!.grid!.cells.filter(
        (cell) => cell.source.key === "span",
      ),
    ).toHaveLength(1);
    expect(
      results[1]!.block!.grid!.cells.find((cell) => cell.source.key === "span")!
        .source.rowSpan,
    ).toBe(2);
  });

  it("uses remaining capacity after repeated headers for recursive nested grids", () => {
    const nested = grid(
      "inner",
      [0, 1, 2].map((row) => ({
        key: `inner-cell-${row}`,
        row,
        column: 0,
        blocks: [paragraph(`inner-p-${row}`, [30])],
      })),
    );
    const source = grid(
      "outer",
      [
        {
          key: "header",
          row: 0,
          column: 0,
          blocks: [paragraph("header-p", [20])],
        },
        {
          key: "body",
          row: 1,
          column: 0,
          blocks: [paragraph("intro", [20]), nested],
        },
      ],
      { prefixEnd: 1 },
    );
    const results = paginate(source, 100);
    expect(results.every((result) => result.usedBlockSize <= 100)).toBe(true);
    expect(canonicalUnits(results).sort()).toEqual([
      "header-p:0",
      "inner-p-0:0",
      "inner-p-1:0",
      "inner-p-2:0",
      "intro:0",
    ]);
    expect(
      results
        .slice(1)
        .every((result) =>
          result.occurrences.some(
            (occurrence) =>
              occurrence.role === "replica" &&
              occurrence.sourceBlockKey === "header-p",
          ),
        ),
    ).toBe(true);
  });

  it("defers an avoid row that fits a full page and relaxes an oversized row", () => {
    const source = grid(
      "table",
      [{ key: "c", row: 0, column: 0, blocks: [paragraph("p", [20, 20, 20])] }],
      { avoidRows: [0] },
    );
    const deferred = fragmentGridBlock({
      block: source,
      availableBlockSize: 40,
      fullBlockSize: 100,
    });
    expect(deferred.madeProgress).toBe(false);
    expect(deferred.next!.rowIndex).toBe(0);
    expect(paginate(source, 100)).toHaveLength(1);
    const split = paginate(source, 40);
    expect(split).toHaveLength(2);
    expect(split[0]!.diagnostics).toMatchObject([
      { code: "GRID_AVOID_RELAXED" },
    ]);
  });

  it.each([
    { row: "auto", cell: "avoid" },
    { row: "omitted", cell: "avoid" },
    { row: "auto", cell: null },
  ] as const)(
    "keeps a $cell cell intact independently of $row row policy",
    ({ row, cell }) => {
      const source = grid(
        "table",
        [
          {
            key: "avoid",
            row: 0,
            column: 0,
            breakInside: cell,
            blocks: [paragraph("short", [20, 20, 20])],
          },
          {
            key: "auto",
            row: 0,
            column: 1,
            blocks: [
              paragraph(
                "long",
                Array.from({ length: 10 }, () => 20),
              ),
            ],
          },
        ],
        { omitRowPolicy: row === "omitted" },
      );
      const first = fragmentGridBlock({
        block: source,
        availableBlockSize: 50,
        fullBlockSize: 100,
      });
      expect(first.madeProgress).toBe(true);
      expect(first.block!.grid!.cells[0]!.blocks).toEqual([]);
      expect(canonicalUnits([first])).toEqual(["long:0", "long:1"]);
      expect(first.diagnostics).toEqual([]);
      const next = fragmentGridBlock({
        block: source,
        availableBlockSize: 100,
        fullBlockSize: 100,
        continuation: first.next!,
      });
      expect(
        next.block!.grid!.cells[0]!.blocks[0]!.lines.map(
          (line) => line.lineIndex,
        ),
      ).toEqual([0, 1, 2]);
      expect(next.diagnostics).toEqual([]);
      expect(
        next.next!.cells.find((cursor) => cursor.key === "avoid")!.blockIndex,
      ).toBe(1);
    },
  );

  it("relaxes an intact cell only against body capacity after the repeated prefix", () => {
    const source = grid(
      "table",
      [
        {
          key: "header",
          row: 0,
          column: 0,
          columnSpan: 2,
          breakInside: "avoid",
          blocks: [paragraph("header-text", [20])],
        },
        {
          key: "avoid",
          row: 1,
          column: 0,
          breakInside: "avoid",
          blocks: [paragraph("avoid-text", [30, 30, 30])],
        },
        {
          key: "auto",
          row: 1,
          column: 1,
          blocks: [
            paragraph(
              "auto-text",
              Array.from({ length: 10 }, () => 20),
            ),
          ],
        },
      ],
      { prefixEnd: 1 },
    );
    const pages = paginate(source, 100);
    expect(
      pages[0]!.occurrences
        .filter((occurrence) => occurrence.sourceBlockKey === "avoid-text")
        .map((occurrence) => occurrence.sourceLineIndex),
    ).toEqual([0, 1]);
    expect(pages.flatMap((page) => page.diagnostics)).toMatchObject([
      {
        code: "GRID_AVOID_RELAXED",
        ownerKey: "avoid",
        message: expect.stringContaining("80px"),
      },
    ]);
    expect(
      pages.flatMap((page) =>
        page.occurrences
          .filter((occurrence) => occurrence.sourceBlockKey === "avoid-text")
          .map((occurrence) => occurrence.sourceLineIndex),
      ),
    ).toEqual([0, 1, 2]);
    expect(pages.every((page) => page.usedBlockSize <= 100)).toBe(true);
  });

  it("keeps a nested grid inside an intact cell while its sibling continues", () => {
    const nested = grid(
      "nested",
      [0, 1, 2].map((row) => ({
        key: `nested-cell:${row}`,
        row,
        column: 0,
        blocks: [paragraph(`nested-text:${row}`, [30])],
      })),
    );
    const source = grid("outer", [
      {
        key: "avoid",
        row: 0,
        column: 0,
        breakInside: "avoid",
        blocks: [nested],
      },
      {
        key: "auto",
        row: 0,
        column: 1,
        blocks: [
          paragraph(
            "auto-text",
            Array.from({ length: 10 }, () => 20),
          ),
        ],
      },
    ]);
    const first = fragmentGridBlock({
      block: source,
      availableBlockSize: 50,
      fullBlockSize: 100,
    });
    expect(
      first.occurrences.every(
        (occurrence) => occurrence.sourceBlockKey === "auto-text",
      ),
    ).toBe(true);
    const second = fragmentGridBlock({
      block: source,
      availableBlockSize: 100,
      fullBlockSize: 100,
      continuation: first.next!,
    });
    expect(
      second.occurrences
        .filter((occurrence) =>
          occurrence.sourceBlockKey.startsWith("nested-text:"),
        )
        .map((occurrence) => occurrence.sourceBlockKey),
    ).toEqual(["nested-text:0", "nested-text:1", "nested-text:2"]);
    expect([...first.diagnostics, ...second.diagnostics]).toEqual([]);
  });

  it("retains an intact spanning cell cursor while independent row tracks advance", () => {
    const source = grid("table", [
      {
        key: "avoid",
        row: 0,
        column: 0,
        rowSpan: 2,
        breakInside: "avoid",
        blocks: [paragraph("spanning-text", [20, 20, 20])],
      },
      {
        key: "auto-first",
        row: 0,
        column: 1,
        blocks: [
          paragraph(
            "row0",
            Array.from({ length: 6 }, () => 20),
          ),
        ],
      },
      {
        key: "auto-second",
        row: 1,
        column: 1,
        blocks: [
          paragraph(
            "row1",
            Array.from({ length: 4 }, () => 20),
          ),
        ],
      },
    ]);
    const first = fragmentGridBlock({
      block: source,
      availableBlockSize: 50,
      fullBlockSize: 100,
    });
    expect(
      first.occurrences.some(
        (occurrence) => occurrence.sourceBlockKey === "spanning-text",
      ),
    ).toBe(false);
    const second = fragmentGridBlock({
      block: source,
      availableBlockSize: 100,
      fullBlockSize: 100,
      continuation: first.next!,
    });
    expect(
      second.occurrences
        .filter((occurrence) => occurrence.sourceBlockKey === "spanning-text")
        .map((occurrence) => occurrence.sourceLineIndex),
    ).toEqual([0, 1, 2]);
    const final = fragmentGridBlock({
      block: source,
      availableBlockSize: 100,
      fullBlockSize: 100,
      continuation: second.next!,
    });
    expect(final.complete).toBe(true);
    expect(
      final.occurrences.some(
        (occurrence) => occurrence.sourceBlockKey === "spanning-text",
      ),
    ).toBe(false);
    expect([
      ...first.diagnostics,
      ...second.diagnostics,
      ...final.diagnostics,
    ]).toEqual([]);
  });

  it("keeps a spanning paragraph continuous across logical rows on the same page", () => {
    const source = spanFixture([20, 20, 20, 20, 20, 20, 20]);
    const fragment = fragmentGridBlock({
      block: source,
      availableBlockSize: 200,
      fullBlockSize: 200,
    });
    expect(fragment.complete).toBe(true);
    expect(fragment.usedBlockSize).toBe(140);
    const blocks = fragment.block!.grid!.cells[0]!.blocks;
    expect(
      blocks.flatMap((block) => block.lines.map((line) => line.y)),
    ).toEqual([0, 20, 40, 60, 80, 100, 120]);
    expect(blocks.every((block) => block.paragraphOrigin!.y === 0)).toBe(true);
    expect(
      fragment.occurrences
        .filter((receipt) => receipt.sourceBlockKey === "spanning-paragraph")
        .map((receipt) => receipt.sourceLineIndex),
    ).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it("places an intact spanning cell at its start across the whole accepted span", () => {
    const source = spanFixture([20, 20, 20], { cellPolicy: "avoid" });
    const fragment = fragmentGridBlock({
      block: source,
      availableBlockSize: 200,
      fullBlockSize: 200,
    });
    expect(fragment.usedBlockSize).toBe(135);
    expect(fragment.complete).toBe(true);
    expect(fragment.diagnostics).toEqual([]);
    expect(
      fragment.block!.grid!.cells[0]!.blocks.flatMap((block) =>
        block.lines.map((line) => line.y),
      ),
    ).toEqual([0, 20, 40]);
  });

  it("continues spanning source lines at actual page boundaries without logical-row gaps", () => {
    const source = spanFixture(Array.from({ length: 7 }, () => 20));
    const pages = paginate(source, 100);
    expect(pages.map((page) => page.usedBlockSize)).toEqual([100, 40]);
    expect(
      pages.map((page) =>
        page.occurrences
          .filter((receipt) => receipt.sourceBlockKey === "spanning-paragraph")
          .map((receipt) => [receipt.sourceLineIndex, receipt.fragmentRect.y]),
      ),
    ).toEqual([
      [
        [0, 0],
        [1, 20],
        [2, 40],
        [3, 60],
        [4, 80],
      ],
      [
        [5, 0],
        [6, 20],
      ],
    ]);
    expect(pages.flatMap((page) => page.diagnostics)).toEqual([]);
  });

  it.each(["avoid", "forced"] as const)(
    "proves the %s row frontier before consuming spanning content",
    (policy) => {
      const source = spanFixture(
        Array.from({ length: 7 }, () => 20),
        {
          minimumRows: [50, 60, 40],
          ...(policy === "avoid" ? { avoidRows: [1] } : { forcedRows: [1] }),
        },
      );
      const pages = paginate(source, policy === "avoid" ? 100 : 200);
      expect(pages.map((page) => page.usedBlockSize)).toEqual([50, 100]);
      expect(
        pages.map((page) =>
          page.occurrences
            .filter(
              (receipt) => receipt.sourceBlockKey === "spanning-paragraph",
            )
            .map((receipt) => receipt.sourceLineIndex),
        ),
      ).toEqual([
        [0, 1],
        [2, 3, 4, 5, 6],
      ]);
      expect(pages[0]!.outerForcedBreak ?? false).toBe(policy === "forced");
      for (const page of pages)
        expect(
          page.occurrences.every(
            (receipt) =>
              receipt.fragmentRect.y + receipt.fragmentRect.height <=
              page.usedBlockSize + 0.001,
          ),
        ).toBe(true);
    },
  );

  it("proves minimum units on complete spanning fragments across at least three pages", () => {
    const source = spanFixture(
      Array.from({ length: 8 }, () => 20),
      { minimumStartUnits: 2, minimumEndUnits: 3 },
    );
    const pages = paginate(source, [40, 40, 60]);
    expect(pages.map((page) => page.usedBlockSize)).toEqual([40, 60, 60]);
    expect(
      pages.map(
        (page) =>
          page.occurrences.filter(
            (receipt) => receipt.sourceBlockKey === "spanning-paragraph",
          ).length,
      ),
    ).toEqual([2, 3, 3]);
    expect(pages[1]!.diagnostics).toMatchObject([
      { code: "GRID_MINIMUM_UNITS_CONSTRAINT", ownerKey: "span" },
    ]);
  });

  it("continues a nested grid once across each accepted spanning rectangle", () => {
    const nested = grid("nested-grid", [
      {
        key: "nested-cell",
        row: 0,
        column: 0,
        blocks: [
          paragraph(
            "nested-paragraph",
            Array.from({ length: 7 }, () => 20),
          ),
        ],
      },
    ]);
    const source = grid(
      "outer",
      [
        { key: "span", row: 0, column: 0, rowSpan: 3, blocks: [nested] },
        ...[0, 1, 2].map((row) => ({
          key: `cell:${row}`,
          row,
          column: 1,
          blocks: [paragraph(`paragraph:${row}`, [20])],
        })),
      ],
      { minimumRows: [45, 45, 45] },
    );
    const pages = paginate(source, 100);
    expect(pages.map((page) => page.usedBlockSize)).toEqual([100, 40]);
    const original =
      source.grid!.cells[0]!.blocks[0]!.grid!.cells[0]!.blocks[0]!;
    const receipts = pages.flatMap((page) =>
      page.occurrences.filter(
        (receipt) => receipt.sourceBlockKey === "nested-paragraph",
      ),
    );
    expect(receipts.map((receipt) => receipt.sourceLineIndex)).toEqual([
      0, 1, 2, 3, 4, 5, 6,
    ]);
    expect(receipts.every((receipt) => receipt.sourceBlock === original)).toBe(
      true,
    );
  });

  it("keeps four nested flows source-exact through repeated middle headers", () => {
    let source = grid("level:3", [
      {
        key: "body:3",
        row: 0,
        column: 0,
        blocks: [
          paragraph("before:3", [31]),
          paragraph(
            "deep-content",
            Array.from({ length: 12 }, (_, index) => [20, 24, 31][index % 3]!),
          ),
          paragraph("after:3", [20]),
        ],
      },
    ]);
    for (const depth of [2, 1, 0]) {
      const repeated = depth === 1 || depth === 2;
      const headerHeight = depth === 1 ? 24 : 20;
      source = grid(
        `level:${depth}`,
        [
          ...(repeated
            ? [
                {
                  key: `header-cell:${depth}`,
                  row: 0,
                  column: 0,
                  blocks: [paragraph(`header:${depth}`, [headerHeight])],
                },
              ]
            : []),
          {
            key: `body:${depth}`,
            row: repeated ? 1 : 0,
            column: 0,
            blocks: [
              paragraph(`before:${depth}`, [
                depth === 0 ? 31 : depth === 1 ? 20 : 24,
              ]),
              source,
              paragraph(`after:${depth}`, [
                depth === 0 ? 20 : depth === 1 ? 24 : 31,
              ]),
            ],
          },
        ],
        repeated ? { prefixEnd: 1 } : {},
      );
    }
    const originals = new Map<string, BlockLayout>();
    const visit = (block: BlockLayout): void => {
      if (block.grid === undefined) originals.set(block.key, block);
      else
        for (const cell of block.grid.cells)
          for (const child of cell.blocks) visit(child);
    };
    visit(source);
    const first = paginate(source, 100);
    const second = paginate(source, 100);
    expect(first.length).toBeGreaterThanOrEqual(3);
    expect(first.flatMap((page) => page.diagnostics)).toEqual([]);
    expect(first.every((page) => page.usedBlockSize <= 100)).toBe(true);
    const canonical = first.flatMap((page) =>
      page.occurrences.filter((receipt) => receipt.role === "canonical"),
    );
    const expected = [...originals.values()]
      .flatMap((block) =>
        block.lines.map((_, index) => `${block.key}:${index}`),
      )
      .sort();
    const actual = canonical
      .map((receipt) => `${receipt.sourceBlockKey}:${receipt.sourceLineIndex}`)
      .sort();
    expect(actual).toEqual(expected);
    expect(new Set(actual).size).toBe(actual.length);
    for (const page of first)
      for (const receipt of page.occurrences) {
        expect(receipt.sourceBlock).toBe(originals.get(receipt.sourceBlockKey));
        expect(receipt.fragmentRect.width).toBe(receipt.sourceRect.width);
        expect(receipt.fragmentRect.height).toBe(receipt.sourceRect.height);
        expect(receipt.fragmentRect.y).toBeGreaterThanOrEqual(0);
        expect(
          receipt.fragmentRect.y + receipt.fragmentRect.height,
        ).toBeLessThanOrEqual(page.usedBlockSize + 0.001);
      }
    const replicas = first.flatMap((page) =>
      page.occurrences.filter((receipt) => receipt.role === "replica"),
    );
    expect(new Set(replicas.map((receipt) => receipt.sourceBlockKey))).toEqual(
      new Set(["header:1", "header:2"]),
    );
    const summarize = (pages: readonly GridFragmentResult[]) =>
      pages.map((page) => ({
        height: page.usedBlockSize,
        next: page.next,
        occurrences: page.occurrences.map((receipt) => [
          receipt.sourceBlockKey,
          receipt.sourceLineIndex,
          receipt.role,
          receipt.fragmentRect,
        ]),
      }));
    expect(summarize(first)).toEqual(summarize(second));
  });

  it("omits an oversized repeated prefix without producing header-only pages", () => {
    const source = grid(
      "table",
      [
        { key: "head", row: 0, column: 0, blocks: [paragraph("h", [40])] },
        { key: "body", row: 1, column: 0, blocks: [paragraph("p", [20, 20])] },
      ],
      { prefixEnd: 1 },
    );
    const results = paginate(source, 40);
    expect(canonicalUnits(results)).toEqual(["h:0", "p:0", "p:1"]);
    expect(results[1]!.diagnostics).toMatchObject([
      { code: "GRID_HEADER_NO_BODY_SPACE" },
    ]);
  });

  it.each([false, true])(
    "defers a repeated header in a partial slot without consuming body (force=%s)",
    (forceProgress) => {
      const source = grid(
        "table",
        [
          {
            key: "header",
            row: 0,
            column: 0,
            blocks: [paragraph("header-text", [20])],
          },
          {
            key: "body",
            row: 1,
            column: 0,
            blocks: [paragraph("body-text", [10, 10, 10])],
          },
        ],
        { prefixEnd: 1 },
      );
      const first = fragmentGridBlock({
        block: source,
        availableBlockSize: 30,
        fullBlockSize: 100,
      });
      expect(first.next).toBeDefined();
      for (const availableBlockSize of [15, 25]) {
        const deferred = fragmentGridBlock({
          block: source,
          availableBlockSize,
          fullBlockSize: 100,
          continuation: first.next!,
          forceProgress,
        });
        expect(deferred.madeProgress).toBe(false);
        expect(deferred.occurrences).toEqual([]);
        expect(deferred.next).toEqual(first.next);
        expect(deferred.diagnostics).toEqual([]);
      }
      const resumed = fragmentGridBlock({
        block: source,
        availableBlockSize: 100,
        fullBlockSize: 100,
        continuation: first.next!,
      });
      expect(resumed.complete).toBe(true);
      expect(
        resumed.occurrences.map((receipt) => [
          receipt.sourceBlockKey,
          receipt.sourceLineIndex,
          receipt.role,
        ]),
      ).toEqual([
        ["header-text", 0, "replica"],
        ["body-text", 1, "canonical"],
        ["body-text", 2, "canonical"],
      ]);
      expect(resumed.diagnostics).toEqual([]);
    },
  );

  it("does not publish diagnostics from an unaccepted nested continuation probe", () => {
    const nested = grid(
      "nested",
      [
        {
          key: "header",
          row: 0,
          column: 0,
          blocks: [paragraph("header-text", [100])],
        },
        {
          key: "body",
          row: 1,
          column: 0,
          blocks: [paragraph("body-text", [40, 40])],
        },
      ],
      { prefixEnd: 1 },
    );
    const source = grid("outer", [
      { key: "nested-owner", row: 0, column: 0, blocks: [nested] },
      {
        key: "sibling",
        row: 0,
        column: 1,
        blocks: [
          paragraph("sibling-first", [100]),
          paragraph("sibling-tail", [20]),
        ],
      },
    ]);
    const first = fragmentGridBlock({
      block: source,
      availableBlockSize: 100,
      fullBlockSize: 200,
    });
    const second = fragmentGridBlock({
      block: source,
      availableBlockSize: 30,
      fullBlockSize: 100,
      continuation: first.next!,
    });
    expect(second.occurrences.map((receipt) => receipt.sourceBlockKey)).toEqual(
      ["sibling-tail"],
    );
    expect(second.diagnostics).toEqual([]);
    expect(
      second.next!.cells.find((cell) => cell.key === "nested-owner")!.nested,
    ).toEqual(
      first.next!.cells.find((cell) => cell.key === "nested-owner")!.nested,
    );
    const resumed = fragmentGridBlock({
      block: source,
      availableBlockSize: 200,
      fullBlockSize: 200,
      continuation: second.next!,
    });
    expect(resumed.complete).toBe(true);
    expect(resumed.diagnostics).toEqual([]);
    expect(
      resumed.occurrences.map((receipt) => [
        receipt.sourceBlockKey,
        receipt.sourceLineIndex,
        receipt.role,
      ]),
    ).toEqual([
      ["header-text", 0, "replica"],
      ["body-text", 0, "canonical"],
      ["body-text", 1, "canonical"],
    ]);
  });

  it("reports and isolates a genuinely oversized indivisible line", () => {
    const results = paginate(
      grid("table", [
        { key: "c", row: 0, column: 0, blocks: [paragraph("p", [80, 20])] },
      ]),
      40,
    );
    expect(results.map((result) => result.usedBlockSize)).toEqual([80, 20]);
    expect(results[0]!.diagnostics).toMatchObject([
      { code: "GRID_ATOM_OVERFLOW", ownerKey: "p" },
    ]);
    expect(canonicalUnits(results)).toEqual(["p:0", "p:1"]);
  });

  it("maintains exact canonical source coverage with changing capacities", () => {
    const results = paginate(
      grid("table", [
        {
          key: "a",
          row: 0,
          column: 0,
          blocks: [paragraph("a", [20, 24, 31, 20, 24, 31])],
        },
        {
          key: "b",
          row: 0,
          column: 1,
          blocks: [paragraph("b", [31, 20, 24, 31, 20])],
        },
      ]),
      [55, 70, 40],
    );
    const units = canonicalUnits(results);
    expect(units).toHaveLength(11);
    expect(new Set(units).size).toBe(units.length);
    expect(results.flatMap((result) => result.diagnostics)).toEqual([]);
  });

  it("rejects a stale continuation instead of applying it to a new source", () => {
    const source = grid("table", [
      { key: "c", row: 0, column: 0, blocks: [paragraph("p", [20, 20])] },
    ]);
    const first = fragmentGridBlock({
      block: source,
      availableBlockSize: 20,
      fullBlockSize: 20,
    });
    const changed = grid("table", [
      { key: "c", row: 0, column: 0, blocks: [paragraph("p", [24, 24])] },
    ]);
    expect(() =>
      fragmentGridBlock({
        block: changed,
        availableBlockSize: 20,
        fullBlockSize: 20,
        continuation: first.next!,
      }),
    ).toThrow("does not belong");
  });

  it("keeps original nested source objects and source-to-fragment translations", () => {
    const nested = grid("inner", [
      { key: "ic", row: 0, column: 0, blocks: [paragraph("ip", [24, 24, 24])] },
    ]);
    const original = translateBlockLayout(
      grid("outer", [{ key: "c", row: 0, column: 0, blocks: [nested] }]),
      30,
      90,
    );
    const sourceLeaf =
      original.grid!.cells[0]!.blocks[0]!.grid!.cells[0]!.blocks[0]!;
    const results = paginate(original, 40);
    for (const result of results) {
      expect(result.block!.box.contentBox.x).toBe(30);
      expect(result.block!.box.contentBox.y).toBe(0);
      for (const occurrence of result.occurrences) {
        expect(occurrence.sourceBlock).toBe(sourceLeaf);
        expect(occurrence.fragmentRect.x).toBe(occurrence.sourceRect.x);
        const delta = occurrence.fragmentRect.y - occurrence.sourceRect.y;
        expect(occurrence.fragmentBlock.paragraphOrigin!.y).toBe(
          sourceLeaf.paragraphOrigin!.y + delta,
        );
        expect(
          occurrence.fragmentBlock.box.fragmentPaint!.clipRect.y,
        ).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("consumes source padding only at the first and last cell edges, truncating the end at a break", () => {
    const source = grid(
      "table",
      [{ key: "c", row: 0, column: 0, blocks: [paragraph("p", [20, 20, 20])] }],
      { padding: 8 },
    );
    const results = paginate(source, 40);
    expect(results.every((result) => result.usedBlockSize <= 40)).toBe(true);
    expect(
      results.reduce((total, result) => total + result.usedBlockSize, 0),
    ).toBe(68);
    expect(results.map((result) => result.usedBlockSize)).toEqual([28, 40]);
    expect(canonicalUnits(results)).toEqual(["p:0", "p:1", "p:2"]);
    expect(results[0]!.block!.grid!.cells[0]!.blocks[0]!.lines[0]!.y).toBe(8);
    expect(results[1]!.block!.grid!.cells[0]!.blocks[0]!.lines[0]!.y).toBe(0);
  });

  it("reserves the final source padding when a nested grid finishes", () => {
    const nested = grid("inner", [
      { key: "ic", row: 0, column: 0, blocks: [paragraph("ip", [24, 24, 24])] },
    ]);
    const source = grid(
      "outer",
      [{ key: "c", row: 0, column: 0, blocks: [nested] }],
      { padding: 8 },
    );
    const results = paginate(source, 40);
    expect(results.every((result) => result.usedBlockSize <= 40)).toBe(true);
    expect(canonicalUnits(results)).toEqual(["ip:0", "ip:1", "ip:2"]);
    expect(
      results.reduce((total, result) => total + result.usedBlockSize, 0),
    ).toBe(88);
  });

  it("ends only the marked cell flow while sibling cells fill available space", () => {
    const left = paragraph("left", [20, 20, 20]);
    const ranges = Object.freeze([
      {
        key: "first",
        type: "text" as const,
        start: 0,
        end: 1,
        sourceStart: 0,
        sourceEnd: 1,
        mapping: "identity" as const,
      },
      {
        key: "rest",
        type: "text" as const,
        start: 2,
        end: 5,
        sourceStart: 0,
        sourceEnd: 3,
        mapping: "identity" as const,
      },
    ]);
    const source = grid("table", [
      {
        key: "a",
        row: 0,
        column: 0,
        blocks: [Object.freeze({ ...left, sourceRanges: ranges })],
      },
      {
        key: "b",
        row: 0,
        column: 1,
        blocks: [paragraph("right", [20, 20, 20])],
      },
    ]);
    const first = fragmentGridBlock({
      block: source,
      availableBlockSize: 60,
      fullBlockSize: 60,
      forcedBreakSourceKeys: new Set(["first"]),
    });
    expect(first.forcedBreak).toBe(true);
    expect(first.usedBlockSize).toBe(60);
    expect(canonicalUnits([first])).toEqual([
      "left:0",
      "right:0",
      "right:1",
      "right:2",
    ]);
    const second = fragmentGridBlock({
      block: source,
      availableBlockSize: 60,
      fullBlockSize: 60,
      continuation: first.next!,
      forcedBreakSourceKeys: new Set(["first"]),
    });
    expect(second.complete).toBe(true);
    expect(canonicalUnits([second])).toEqual(["left:1", "left:2"]);
  });

  it("retains a real caret boundary for a completed cell on subsequent pages", () => {
    const source = grid("table", [
      { key: "a", row: 0, column: 0, blocks: [paragraph("short", [20])] },
      {
        key: "b",
        row: 0,
        column: 1,
        blocks: [paragraph("long", [20, 20, 20])],
      },
    ]);
    const results = paginate(source, 20);
    const completed = results[1]!.block!.grid!.cells[0]!;
    expect(completed.blocks).toEqual([]);
    expect(completed.fragmentBoundary!.block).toBe(
      source.grid!.cells[0]!.blocks[0],
    );
    expect(completed.fragmentBoundary).toMatchObject({
      offset: 1,
      affinity: "upstream",
    });
  });

  it("makes deterministic progress across varied row, span, metric and capacity combinations", () => {
    for (let sample = 1; sample <= 24; sample += 1) {
      const metrics = [20, 24, 31];
      const cells: TestCell[] = [];
      for (let column = 0; column < 3; column += 1) {
        const span = column === 0 && sample % 2 === 0 ? 2 : 1;
        for (let row = 0; row < 2; row += span) {
          cells.push({
            key: `c${column}r${row}`,
            row,
            column,
            rowSpan: span,
            verticalAlign: (["start", "center", "end"] as const)[
              (sample + column) % 3
            ],
            blocks: [
              paragraph(
                `p${column}r${row}`,
                Array.from(
                  { length: 1 + ((sample + column + row) % 7) },
                  (_, index) => metrics[(sample + index) % 3]!,
                ),
              ),
            ],
          });
        }
      }
      const source = grid(`t${sample}`, cells, {
        padding: sample % 3,
        minimumRows: [20, 20],
      });
      const first = paginate(source, [40, 60, 80]);
      const second = paginate(source, [40, 60, 80]);
      const expected = source.grid!.cells.flatMap((cell) =>
        cell.blocks.flatMap((block) =>
          block.lines.map((_, index) => `${block.key}:${index}`),
        ),
      );
      expect(canonicalUnits(first).sort()).toEqual(expected.sort());
      expect(
        first.map((fragment) => [fragment.usedBlockSize, fragment.next]),
      ).toEqual(
        second.map((fragment) => [fragment.usedBlockSize, fragment.next]),
      );
      expect(first.flatMap((fragment) => fragment.diagnostics)).toEqual([]);
    }
  });

  it("proves distinct first, middle and final minimum-unit groups over three pages", () => {
    const source = grid(
      "table",
      [
        {
          key: "c",
          row: 0,
          column: 0,
          blocks: [
            paragraph(
              "p",
              Array.from({ length: 8 }, () => 20),
            ),
          ],
        },
      ],
      { minimumStartUnits: 2, minimumEndUnits: 3 },
    );
    const results = paginate(source, [40, 40, 60]);
    expect(results.map((fragment) => fragment.usedBlockSize)).toEqual([
      40, 60, 60,
    ]);
    expect(
      results.map((fragment) => canonicalUnits([fragment]).length),
    ).toEqual([2, 3, 3]);
    expect(results[1]!.diagnostics).toMatchObject([
      { code: "GRID_MINIMUM_UNITS_CONSTRAINT" },
    ]);
    expect(canonicalUnits(results)).toHaveLength(8);
  });

  it("backs up a fitting candidate to preserve the final minimum unit count", () => {
    const source = grid(
      "table",
      [
        {
          key: "c",
          row: 0,
          column: 0,
          blocks: [paragraph("p", [20, 20, 20, 20, 20])],
        },
      ],
      { minimumStartUnits: 2, minimumEndUnits: 2 },
    );
    const results = paginate(source, 80);
    expect(results.map((fragment) => fragment.usedBlockSize)).toEqual([60, 40]);
    expect(results.flatMap((fragment) => fragment.diagnostics)).toEqual([]);
  });

  it("does not strand too few units before a forced cell boundary", () => {
    const original = paragraph(
      "p",
      Array.from({ length: 8 }, () => 20),
    );
    const ranges = Object.freeze([
      {
        key: "first",
        type: "text" as const,
        start: 0,
        end: 5,
        sourceStart: 0,
        sourceEnd: 5,
        mapping: "identity" as const,
      },
      {
        key: "rest",
        type: "text" as const,
        start: 6,
        end: original.text.length,
        sourceStart: 0,
        sourceEnd: original.text.length - 6,
        mapping: "identity" as const,
      },
    ]);
    const source = grid(
      "table",
      [
        {
          key: "c",
          row: 0,
          column: 0,
          blocks: [Object.freeze({ ...original, sourceRanges: ranges })],
        },
      ],
      { minimumStartUnits: 2, minimumEndUnits: 3 },
    );
    const forcedBreakSourceKeys = new Set(["first"]);
    const first = fragmentGridBlock({
      block: source,
      availableBlockSize: 40,
      fullBlockSize: 40,
      forceProgress: true,
      forcedBreakSourceKeys,
    });
    const second = fragmentGridBlock({
      block: source,
      availableBlockSize: 100,
      fullBlockSize: 100,
      continuation: first.next!,
      forceProgress: true,
      forcedBreakSourceKeys,
    });
    expect([first.usedBlockSize, second.usedBlockSize]).toEqual([60, 100]);
    expect(second.complete).toBe(true);
    expect(first.forcedBreak).toBe(true);
    expect(first.diagnostics).toMatchObject([
      { code: "GRID_MINIMUM_UNITS_CONSTRAINT" },
    ]);
  });

  it("paginates 1,000 rows by 5 columns with one canonical occurrence per source line", () => {
    const cells: TestCell[] = Array.from({ length: 1000 }, (_, row) =>
      Array.from({ length: 5 }, (_, column) => ({
        key: `c${row}-${column}`,
        row,
        column,
        blocks: [paragraph(`p${row}-${column}`, [20])],
      })),
    ).flat();
    const source = grid("large-table", cells);
    const results = paginate(source, 400);
    expect(results).toHaveLength(50);
    const units = canonicalUnits(results);
    expect(units).toHaveLength(5000);
    expect(new Set(units).size).toBe(5000);
    expect(results.every((fragment) => fragment.usedBlockSize === 400)).toBe(
      true,
    );
  });

  it("keeps nested row-forced boundaries local to the enclosing cell flow", () => {
    const inner = grid(
      "inner",
      [0, 1, 2].map((row) => ({
        key: `inner-cell-${row}`,
        row,
        column: 0,
        blocks: [paragraph(`inner-text-${row}`, [20])],
      })),
    );
    const forcedInner = Object.freeze({
      ...inner,
      grid: Object.freeze({
        ...inner.grid!,
        forcedBreakBeforeRows: Object.freeze([1]),
      }),
    });
    const outer = grid("outer", [
      { key: "owner", row: 0, column: 0, blocks: [forcedInner] },
      {
        key: "peer",
        row: 0,
        column: 1,
        blocks: [paragraph("peer-text", [20, 20, 20])],
      },
    ]);
    const fragments = paginate(outer, 100);
    expect(fragments).toHaveLength(2);
    expect(fragments[0]!.forcedBreak).toBe(true);
    expect(fragments[0]!.outerForcedBreak).toBeUndefined();
    expect(
      fragments[0]!.occurrences.filter(
        (occurrence) => occurrence.sourceBlock.key === "peer-text",
      ),
    ).toHaveLength(3);
    expect(canonicalUnits(fragments)).toHaveLength(6);
  });

  it("advances the outer grid when only a nested cursor progresses", () => {
    const inner = grid("inner", [
      { key: "i0", row: 0, column: 0, blocks: [paragraph("ip0", [90])] },
      { key: "i1", row: 1, column: 0, blocks: [] },
      { key: "i2", row: 2, column: 0, blocks: [paragraph("ip2", [90])] },
    ]);
    const outer = grid("outer", [
      { key: "o", row: 0, column: 0, blocks: [inner] },
    ]);
    const results = paginate(outer, 100);
    expect(results.map((result) => result.usedBlockSize)).toEqual([90, 20, 90]);
    expect(results[1]!.occurrences).toEqual([]);
    expect(canonicalUnits(results)).toEqual(["ip0:0", "ip2:0"]);
    expect(results.flatMap((result) => result.diagnostics)).toEqual([]);
  });

  it("progresses when a nested row ends with only minimum height left", () => {
    const inner = grid(
      "inner",
      [
        { key: "i0", row: 0, column: 0, blocks: [paragraph("ip0", [20])] },
        { key: "i1", row: 1, column: 0, blocks: [paragraph("ip1", [90])] },
      ],
      { minimumRows: [60, 0] },
    );
    const outer = grid("outer", [
      {
        key: "o",
        row: 0,
        column: 0,
        blocks: [paragraph("op0", [80]), inner],
      },
    ]);
    const results = paginate(outer, 100);
    expect(results.map((result) => result.usedBlockSize)).toEqual([100, 90]);
    expect(canonicalUnits(results)).toEqual(["op0:0", "ip0:0", "ip1:0"]);
    expect(results.flatMap((result) => result.diagnostics)).toEqual([]);
  });

  it("never exceeds the available size for an empty cell's padding", () => {
    const source = grid(
      "table",
      [
        { key: "a", row: 0, column: 0, blocks: [paragraph("pa", [40])] },
        { key: "b", row: 1, column: 0, blocks: [paragraph("pb", [20])] },
        { key: "c", row: 1, column: 1, blocks: [] },
      ],
      { padding: 6 },
    );
    const first = fragmentGridBlock({
      block: source,
      availableBlockSize: 55,
      fullBlockSize: 200,
    });
    expect(first.usedBlockSize).toBe(52);
    expect(first.next).toMatchObject({ rowIndex: 1, cells: [] });
    const second = fragmentGridBlock({
      block: source,
      availableBlockSize: 200,
      fullBlockSize: 200,
      continuation: first.next!,
    });
    expect(second.complete).toBe(true);
    expect(second.usedBlockSize).toBe(32);
    expect(second.block!.grid!.cells[0]!.blocks[0]!.lines[0]!.y).toBe(6);
  });

  it("keeps the top padding of a sibling cell that placed nothing", () => {
    const source = grid(
      "table",
      [
        { key: "a", row: 0, column: 0, blocks: [paragraph("pa", [20, 20])] },
        { key: "b", row: 0, column: 1, blocks: [paragraph("pb", [50])] },
      ],
      { padding: 4 },
    );
    const first = fragmentGridBlock({
      block: source,
      availableBlockSize: 40,
      fullBlockSize: 100,
    });
    expect(canonicalUnits([first])).toEqual(["pa:0"]);
    expect(first.next!.cells.find((cell) => cell.key === "b")).toMatchObject({
      blockIndex: 0,
      started: false,
    });
    const second = fragmentGridBlock({
      block: source,
      availableBlockSize: 100,
      fullBlockSize: 100,
      continuation: first.next!,
    });
    const b = second.block!.grid!.cells.find(
      (cell) => cell.source.key === "b",
    )!;
    expect(b.blocks[0]!.lines[0]!.y).toBe(4);
    expect(second.usedBlockSize).toBe(58);
  });

  it("limits minimum row height to the row's total and never opens a fragment for it", () => {
    const fits = paginate(
      grid(
        "fits",
        [{ key: "c", row: 0, column: 0, blocks: [paragraph("p", [20])] }],
        { minimumRows: [60] },
      ),
      100,
    );
    expect(fits.map((result) => result.usedBlockSize)).toEqual([60]);
    const folded = paginate(
      grid(
        "folded",
        [{ key: "c", row: 0, column: 0, blocks: [paragraph("p", [20])] }],
        { minimumRows: [110] },
      ),
      40,
    );
    expect(folded.map((result) => result.usedBlockSize)).toEqual([40]);
    const continued = paginate(
      grid(
        "continued",
        [
          {
            key: "c",
            row: 0,
            column: 0,
            blocks: [paragraph("p", [30, 30, 30])],
          },
        ],
        { minimumRows: [150] },
      ),
      60,
    );
    expect(continued.map((result) => result.usedBlockSize)).toEqual([60, 60]);
    expect(canonicalUnits(continued)).toEqual(["p:0", "p:1", "p:2"]);
  });

  it("does not repeat a header for a body row whose content already ended", () => {
    const source = grid(
      "table",
      [
        { key: "h", row: 0, column: 0, blocks: [paragraph("hp", [20])] },
        { key: "b", row: 1, column: 0, blocks: [paragraph("bp", [20])] },
      ],
      { minimumRows: [0, 120], prefixEnd: 1 },
    );
    const results = paginate(source, 100);
    expect(results.map((result) => result.usedBlockSize)).toEqual([100]);
    expect(canonicalUnits(results)).toEqual(["hp:0", "bp:0"]);
  });

  it("keeps a cell's final line on the page when only its end padding overflows", () => {
    const placed = (blocks: readonly BlockLayout[]) =>
      canonicalUnits([
        fragmentGridBlock({
          block: grid("table", [{ key: "c", row: 0, column: 0, blocks }], {
            padding: 4,
          }),
          availableBlockSize: 44,
          fullBlockSize: 100,
        }),
      ]);
    expect(placed([paragraph("p", [20, 20])])).toEqual(["p:0", "p:1"]);
    expect(placed([paragraph("p", [20, 20]), paragraph("q", [20])])).toEqual([
      "p:0",
      "p:1",
    ]);
    const complete = fragmentGridBlock({
      block: grid(
        "table",
        [{ key: "c", row: 0, column: 0, blocks: [paragraph("p", [20, 20])] }],
        { padding: 4 },
      ),
      availableBlockSize: 44,
      fullBlockSize: 100,
    });
    expect(complete.complete).toBe(true);
    expect(complete.usedBlockSize).toBe(44);
  });

  it.each([false, true])(
    "keeps random nested, spanning and empty-cell grids exact and progressing (empty=%s)",
    (allowEmpty) => {
      const failures: string[] = [];
      for (let seed = 1; seed <= 1500; seed += 1) {
        const random = seededRandom(seed * 7919);
        const source = randomGrid(random, "t", 0, allowEmpty);
        const capacities = Array.from(
          { length: 3 },
          () => 30 + Math.floor(random() * 120),
        );
        const firstAvailable = Math.floor(random() * 160);
        const first = enginePaginate(source, capacities, firstAvailable);
        const second = enginePaginate(source, capacities, firstAvailable);
        failures.push(
          ...first.failures.map((entry) => `seed ${seed} ${entry}`),
        );
        if (first.failures.length > 0) continue;
        const expected = sourceLineUnits(source).sort();
        const actual = canonicalUnits(first.pages).sort();
        if (JSON.stringify(actual) !== JSON.stringify(expected))
          failures.push(
            `seed ${seed} coverage ${actual.length}/${expected.length}`,
          );
        if (
          JSON.stringify(
            first.pages.map((page) => [page.usedBlockSize, page.next]),
          ) !==
          JSON.stringify(
            second.pages.map((page) => [page.usedBlockSize, page.next]),
          )
        )
          failures.push(`seed ${seed} nondeterministic`);
        if (!allowEmpty)
          first.pages.forEach((page, index) => {
            const roles = new Set(page.occurrences.map((entry) => entry.role));
            if (roles.has("replica") && !roles.has("canonical"))
              failures.push(`seed ${seed} page ${index} header-only`);
          });
      }
      expect(failures).toEqual([]);
    },
  );

  it("keeps grid workload linear and continuations compact for 1,000 x 5 cells", () => {
    const measure = (rows: number) => {
      const source = grid(
        `large-${rows}`,
        Array.from({ length: rows }, (_, row) =>
          Array.from({ length: 5 }, (_, column) => ({
            key: `c${row}-${column}`,
            row,
            column,
            blocks: [paragraph(`p${row}-${column}`, [20, 20])],
          })),
        ).flat(),
        { padding: 4 },
      );
      const started = performance.now();
      const results = paginate(source, 900);
      const elapsed = performance.now() - started;
      const continuationSize = Math.max(
        ...results.map((result) => JSON.stringify(result.next ?? {}).length),
      );
      return { elapsed, continuationSize, pages: results.length };
    };
    measure(100);
    const small = measure(250);
    const large = measure(1000);
    expect(large.pages).toBeGreaterThan(small.pages * 3);
    expect(large.continuationSize).toBeLessThan(1024);
    // Only row/line indexes may grow; no source text or geometry is copied.
    expect(large.continuationSize).toBeLessThan(small.continuationSize + 16);
    // Linear work is ~4x; a quadratic regression is ~16x.
    expect(large.elapsed).toBeLessThan(Math.max(10, small.elapsed) * 10);
  });
});

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function randomGrid(
  random: () => number,
  key: string,
  depth: number,
  allowEmpty: boolean,
): BlockLayout {
  const rows = 1 + Math.floor(random() * (depth === 0 ? 4 : 3));
  const columns = 1 + Math.floor(random() * 3);
  const occupied = new Set<string>();
  const cells: TestCell[] = [];
  for (let row = 0; row < rows; row += 1)
    for (let column = 0; column < columns; column += 1) {
      if (occupied.has(`${row},${column}`)) continue;
      const requested =
        random() < 0.3 ? 1 + Math.floor(random() * (rows - row)) : 1;
      let span = 1;
      while (span < requested && !occupied.has(`${row + span},${column}`))
        span += 1;
      for (let offset = 0; offset < span; offset += 1)
        occupied.add(`${row + offset},${column}`);
      const lineCount = allowEmpty
        ? Math.floor(random() * 6)
        : 1 + Math.floor(random() * 5);
      const blocks: BlockLayout[] = [];
      if (lineCount > 0)
        blocks.push(
          paragraph(
            `${key}p${row}_${column}`,
            Array.from(
              { length: lineCount },
              () => [12, 20, 33][Math.floor(random() * 3)]!,
            ),
          ),
        );
      if (depth === 0 && random() < 0.25) {
        blocks.push(
          randomGrid(random, `${key}n${row}_${column}`, 1, allowEmpty),
        );
        if (random() < 0.5)
          blocks.push(paragraph(`${key}q${row}_${column}`, [20]));
      }
      cells.push({
        key: `${key}c${row}_${column}`,
        row,
        column,
        ...(span > 1 ? { rowSpan: span } : {}),
        verticalAlign: (["start", "center", "end"] as const)[
          Math.floor(random() * 3)
        ],
        breakInside: random() < 0.1 ? "avoid" : "auto",
        blocks,
      });
    }
  const minimumRows = Array.from({ length: rows }, () =>
    random() < 0.4 ? Math.floor(random() * 90) : 0,
  );
  const avoidRows = Array.from({ length: rows }, (_, row) => row).filter(
    () => random() < 0.15,
  );
  const wantsPrefix = rows > 1 && random() < 0.35;
  const padding = Math.floor(random() * 5);
  const prefixCrossed = cells.some(
    (cell) => cell.row < 1 && cell.row + (cell.rowSpan ?? 1) > 1,
  );
  return grid(key, cells, {
    padding,
    minimumRows,
    avoidRows,
    ...(wantsPrefix && !prefixCrossed ? { prefixEnd: 1 } : {}),
  });
}

/** Mirrors the engine: a deferred partial slot is retried on a forced full page. */
function enginePaginate(
  block: BlockLayout,
  capacities: readonly number[],
  firstAvailable: number,
): { pages: GridFragmentResult[]; failures: string[] } {
  const pages: GridFragmentResult[] = [];
  const failures: string[] = [];
  let continuation: GridContinuation | undefined;
  let page = 0;
  let available = Math.min(firstAvailable, capacities[0]!);
  let forced = available >= capacities[0]!;
  for (let guard = 0; guard < 300; guard += 1) {
    const full = capacities[page % capacities.length]!;
    let result: GridFragmentResult;
    try {
      result = fragmentGridBlock({
        block,
        availableBlockSize: available,
        fullBlockSize: full,
        ...(continuation === undefined ? {} : { continuation }),
        forceProgress: forced,
      });
    } catch (error) {
      failures.push(`page ${page} threw ${(error as Error).message}`);
      return { pages, failures };
    }
    if (!result.madeProgress) {
      if (forced) {
        failures.push(`no progress on forced page ${page}`);
        return { pages, failures };
      }
    } else {
      pages.push(result);
      if (
        result.usedBlockSize > available + GEOMETRY_EPSILON &&
        (!forced || result.diagnostics.length === 0)
      )
        failures.push(
          `page ${page} overflow ${result.usedBlockSize} > ${available} without diagnostic`,
        );
      if (result.complete) return { pages, failures };
      continuation = result.next;
    }
    page += 1;
    available = capacities[page % capacities.length]!;
    forced = true;
  }
  failures.push("did not finish");
  return { pages, failures };
}

function sourceLineUnits(block: BlockLayout): string[] {
  if (block.grid === undefined)
    return block.lines.map((_, index) => `${block.key}:${index}`);
  return block.grid.cells.flatMap((cell) =>
    cell.blocks.flatMap(sourceLineUnits),
  );
}
