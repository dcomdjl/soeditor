import { createCommand } from "lexical";
import { describe, expect, it } from "vitest";

import {
  createBlockFlowIndex,
  hitTestLayout,
  resizeAffordancesAtPoint,
  stackBlocks,
} from "@soeditor/render-kernel";
import type { BlockLayout, DocumentLayout } from "@soeditor/render-kernel";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "./layout.test-support.js";

const RESIZE_COMMAND = createCommand("resize-affordance-index/resize");

describe("resize affordance spatial index", () => {
  it("does not revisit every block on ordinary pointer hits after indexing", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 120,
      padding: 0,
      blockGap: 0,
      lineHeight: 20,
    });
    const base = stackBlocks(
      Array.from({ length: 2_000 }, (_, index) =>
        createDeterministicUnpositionedBlock({
          key: `block:${index}`,
          text: "x",
          options,
        }),
      ),
      options,
    );
    let resizePropertyReads = 0;
    const blocks = Object.freeze(
      base.blocks.map((block) =>
        countedResizeProperties(block, () => {
          resizePropertyReads += 1;
        }),
      ),
    );
    const layout = Object.freeze({
      ...base,
      blocks,
      blockIndex: createBlockFlowIndex(blocks),
    });
    const target = blocks.at(-1)!;
    const x = target.lines[0]!.x + 1;
    const y = target.lines[0]!.y + 1;

    expect(hitTestLayout(layout, x, y)?.block.key).toBe(target.key);
    expect(resizePropertyReads).toBeGreaterThanOrEqual(blocks.length * 2);

    resizePropertyReads = 0;
    for (let index = 0; index < 20; index += 1) {
      expect(hitTestLayout(layout, x, y)?.block.key).toBe(target.key);
    }
    // Only the actual flow candidate is inspected by ordinary hit-test. The
    // other 1,999 blocks remain untouched after the WeakMap index is built.
    expect(resizePropertyReads).toBeLessThanOrEqual(40);
  });

  it("preserves document, atom-before-grid and deepest-grid ordering", () => {
    const overlappingAtom = atomBlock("atom", 10, 10);
    const firstGrid = gridBlock("first-grid", [overlappingAtom]);
    const laterAtom = atomBlock("later-atom", 10, 10);
    const documentOrdered = layoutForBlocks([firstGrid, laterAtom]);

    expect(
      resizeAffordancesAtPoint(documentOrdered, 10, 10).map((candidate) => [
        candidate.kind,
        candidate.block.key,
      ]),
    ).toEqual([
      ["atom", "atom"],
      ["grid", "first-grid"],
      ["atom", "later-atom"],
    ]);

    const inner = gridBlock("inner-grid", [plainBlock("inner-leaf")]);
    const outer = gridBlock("outer-grid", [inner]);
    const nested = layoutForBlocks([outer]);
    expect(
      resizeAffordancesAtPoint(nested, 10, 10).map((candidate) => [
        candidate.kind,
        candidate.block.key,
      ]),
    ).toEqual([
      ["grid", "inner-grid"],
      ["grid", "outer-grid"],
    ]);
  });
});

function countedResizeProperties(
  block: BlockLayout,
  onRead: () => void,
): BlockLayout {
  const { grid, atomRuns, ...rest } = block;
  return Object.freeze(
    Object.defineProperties(rest, {
      grid: {
        enumerable: true,
        get() {
          onRead();
          return grid;
        },
      },
      atomRuns: {
        enumerable: true,
        get() {
          onRead();
          return atomRuns;
        },
      },
    }),
  ) as BlockLayout;
}

function layoutForBlocks(blocks: readonly BlockLayout[]): DocumentLayout {
  return Object.freeze({
    width: 100,
    height: 20,
    contentWidth: 100,
    lineHeight: 20,
    blocks: Object.freeze([...blocks]),
    blockIndex: createBlockFlowIndex(blocks),
  }) as unknown as DocumentLayout;
}

function plainBlock(key: string): BlockLayout {
  return {
    key,
    type: "paragraph",
    text: "",
    lines: [],
    textNodeKeys: [],
    textNodeRanges: [],
    rect: { x: 0, y: 0, width: 10, height: 10 },
    box: blockBox(),
  } as unknown as BlockLayout;
}

function atomBlock(key: string, cornerX: number, cornerY: number): BlockLayout {
  return {
    ...plainBlock(key),
    atomRuns: [
      {
        key,
        start: 0,
        end: 1,
        rect: { x: 0, y: 0, width: cornerX, height: cornerY },
        visualOrigin: { x: 0, y: 0 },
        visualLayout: { width: cornerX, height: cornerY, parts: [] },
        resize: { command: RESIZE_COMMAND, handleSize: 8 },
      },
    ],
  } as unknown as BlockLayout;
}

function gridBlock(key: string, blocks: readonly BlockLayout[]): BlockLayout {
  const cell = Object.freeze({
    source: Object.freeze({ key: `${key}:cell`, column: 0, row: 0 }),
    rect: Object.freeze({ x: 0, y: 0, width: 10, height: 10 }),
    contentRect: Object.freeze({ x: 0, y: 0, width: 10, height: 10 }),
    blocks: Object.freeze([...blocks]),
  });
  return {
    ...plainBlock(key),
    grid: Object.freeze({
      width: 10,
      height: 10,
      columnOffsets: Object.freeze([0, 10]),
      rowOffsets: Object.freeze([0, 10]),
      cells: Object.freeze([cell]),
      resize: Object.freeze({
        command: RESIZE_COMMAND,
        handleSize: 8,
        columns: Object.freeze({ minimumSize: 1 }),
        rows: Object.freeze({ minimumSize: 1 }),
      }),
    }),
  } as unknown as BlockLayout;
}

function blockBox(): BlockLayout["box"] {
  const rect = Object.freeze({ x: 0, y: 0, width: 10, height: 10 });
  return Object.freeze({
    style: Object.freeze({
      margin: Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 }),
      padding: Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 }),
      border: Object.freeze({}),
      borderRadius: 0,
      boxShadows: Object.freeze([]),
      opacity: 1,
      overflow: "visible" as const,
    }),
    marginBox: rect,
    borderBox: rect,
    paddingBox: rect,
    contentBox: rect,
  });
}
