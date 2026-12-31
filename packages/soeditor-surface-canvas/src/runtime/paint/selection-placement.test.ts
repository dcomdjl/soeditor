import { describe, expect, it } from "vitest";

import {
  createCanvasContextRecorder,
  executeCanvasDisplayListForTest,
  type CanvasContextRecorder,
} from "../../testing.js";
import {
  createBlockFlowIndex,
  stackBlocks,
  canvasScenePlacementAddressKey,
} from "@soeditor/render-kernel";
import type {
  CanvasVisualFragmentPlacement,
  CanvasScenePlacementAddress,
} from "@soeditor/render-kernel";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";
import { selectionPaintPlacementAddressKeys } from "../presentation/target-paint.js";

const SELECTION_FILL = "rgba(37, 99, 235, 0.28)";

describe("fragment selection paint", () => {
  it("clips selection segments to each placement's visible line window", () => {
    const { layout } = wrappedBlockLayout();
    const common = {
      layout,
      cssWidth: 40,
      cssHeight: 200,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: {
        segments: [
          { blockKey: "block", start: 20, end: 36, includesBlockBreak: false },
        ],
      },
      showCaret: false,
    } as const;

    const first = createCanvasContextRecorder();
    executeCanvasDisplayListForTest(first.context, {} as HTMLCanvasElement, {
      ...common,
      sourceRect: { x: 0, y: 0, width: 40, height: 100 },
    });
    expect(selectionFillRects(first)).toHaveLength(0);

    const second = createCanvasContextRecorder();
    executeCanvasDisplayListForTest(second.context, {} as HTMLCanvasElement, {
      ...common,
      sourceRect: { x: 0, y: 100, width: 40, height: 100 },
    });
    const rects = selectionFillRects(second);
    expect(rects.length).toBeGreaterThan(0);
    expect(
      rects.every((rect) => rect.y >= 100 && rect.y + rect.height <= 200),
    ).toBe(true);
  });

  it("keeps full-window paint when the block is not fragmented", () => {
    const { layout } = wrappedBlockLayout();
    const recorder = createCanvasContextRecorder();
    executeCanvasDisplayListForTest(recorder.context, {} as HTMLCanvasElement, {
      layout,
      cssWidth: 40,
      cssHeight: 200,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: {
        segments: [
          { blockKey: "block", start: 20, end: 36, includesBlockBreak: false },
        ],
      },
      showCaret: false,
    });

    const rects = selectionFillRects(recorder);
    expect(rects.length).toBeGreaterThan(0);
    expect(
      rects.every((rect) => rect.y >= 100 && rect.y + rect.height <= 200),
    ).toBe(true);
  });

  it("keeps whole-unbreakable blocks without lines unclamped", () => {
    const { layout, block } = wrappedBlockLayout();
    const wholeUnbreakable = Object.freeze({
      ...block,
      lines: Object.freeze([]),
    });
    const noLineLayout = Object.freeze({
      ...layout,
      blocks: Object.freeze([wholeUnbreakable]),
      blockIndex: createBlockFlowIndex([wholeUnbreakable]),
    });
    const recorder = createCanvasContextRecorder();
    executeCanvasDisplayListForTest(recorder.context, {} as HTMLCanvasElement, {
      layout: noLineLayout,
      cssWidth: 40,
      cssHeight: 200,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: {
        segments: [{ blockKey: "block", start: 4, end: 12 }],
      },
      showCaret: false,
      sourceRect: { x: 0, y: 0, width: 40, height: 200 },
    });

    expect(selectionFillRects(recorder)).toHaveLength(0);
  });
});

describe("selection paint placement address keys", () => {
  it("allows edge-touching placements in every group", () => {
    const placements = [
      placementEntry("target", "p1", "flow", 0, 100),
      placementEntry("target", "p2", "flow", 100, 100),
    ];

    expect(selectionPaintPlacementAddressKeys(placements, null)).toEqual(
      expectedKeys(placements, [0, 1]),
    );
    expect(
      selectionPaintPlacementAddressKeys(placements, {
        targetId: "target",
        placementId: "p2",
      }),
    ).toEqual(expectedKeys(placements, [0, 1]));
  });

  it("keeps only the addressed replica of an overlapping cluster", () => {
    const placements = [
      placementEntry("target", "p1", "flow", 0, 100),
      placementEntry("target", "p2", "flow", 0, 100),
    ];

    expect(
      selectionPaintPlacementAddressKeys(placements, {
        targetId: "target",
        placementId: "p2",
      }),
    ).toEqual(expectedKeys(placements, [1]));
    expect(
      selectionPaintPlacementAddressKeys(placements, {
        targetId: "target",
        placementId: "p1",
      }),
    ).toEqual(expectedKeys(placements, [0]));
  });

  it("keeps only the addressed replica across targets", () => {
    const placements = [
      placementEntry("page-1", "body", "flow", 0, 100),
      placementEntry("page-2", "prefix", "flow", 0, 40),
      placementEntry("page-2", "body", "flow", 100, 60),
    ];

    expect(
      selectionPaintPlacementAddressKeys(placements, {
        targetId: "page-2",
        placementId: "prefix",
      }),
    ).toEqual(expectedKeys(placements, [1, 2]));
    expect(
      selectionPaintPlacementAddressKeys(placements, {
        targetId: "page-1",
        placementId: "body",
      }),
    ).toEqual(expectedKeys(placements, [0, 2]));
    expect(selectionPaintPlacementAddressKeys(placements, null)).toEqual(
      expectedKeys(placements, [0, 2]),
    );
  });

  it("picks the first placement when the address is null or unmatched", () => {
    const placements = [
      placementEntry("target", "p1", "flow", 0, 100),
      placementEntry("target", "p2", "flow", 0, 100),
    ];

    expect(selectionPaintPlacementAddressKeys(placements, null)).toEqual(
      expectedKeys(placements, [0]),
    );
    expect(
      selectionPaintPlacementAddressKeys(placements, {
        targetId: "target",
        placementId: "missing",
      }),
    ).toEqual(expectedKeys(placements, [0]));
  });

  it("always allows independent placements outside the cluster", () => {
    const placements = [
      placementEntry("target", "p1", "flow", 0, 100),
      placementEntry("target", "p2", "flow", 0, 100),
      placementEntry("target", "p3", "flow", 200, 100),
    ];

    expect(
      selectionPaintPlacementAddressKeys(placements, {
        targetId: "target",
        placementId: "p2",
      }),
    ).toEqual(expectedKeys(placements, [1, 2]));
    expect(selectionPaintPlacementAddressKeys(placements, null)).toEqual(
      expectedKeys(placements, [0, 2]),
    );
  });

  it("never clusters placements from different flows", () => {
    const placements = [
      placementEntry("target", "p1", "flow-a", 0, 100),
      placementEntry("target", "p2", "flow-b", 0, 100),
    ];

    expect(selectionPaintPlacementAddressKeys(placements, null)).toEqual(
      expectedKeys(placements, [0, 1]),
    );
  });
});

function wrappedBlockLayout() {
  const options = createDeterministicLayoutOptions({
    contentWidth: 40,
    lineHeight: 20,
    unitWidth: 10,
    blockGap: 0,
    padding: 0,
  });
  const layout = stackBlocks(
    [
      createDeterministicUnpositionedBlock({
        key: "block",
        text: "abcdefghij".repeat(4),
        options,
      }),
    ],
    options,
  );
  return { layout, block: layout.blocks[0]! };
}

interface SelectionFillRect {
  readonly kind: "fillRect";
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly fillStyle?: string;
  readonly globalAlpha?: number;
}

function selectionFillRects(
  recorder: CanvasContextRecorder,
): readonly SelectionFillRect[] {
  return recorder.records.filter(
    (record): record is SelectionFillRect =>
      record.kind === "fillRect" && record.fillStyle === SELECTION_FILL,
  );
}

function expectedKeys(
  placements: readonly {
    readonly address: CanvasScenePlacementAddress;
    readonly placement: CanvasVisualFragmentPlacement;
  }[],
  indexes: readonly number[],
): ReadonlySet<string> {
  return new Set(
    indexes.map((index) =>
      canvasScenePlacementAddressKey(placements[index]!.address),
    ),
  );
}

function placementEntry(
  targetId: string,
  placementId: string,
  flowId: string,
  x: number,
  width: number,
): {
  readonly address: CanvasScenePlacementAddress;
  readonly placement: CanvasVisualFragmentPlacement;
} {
  const sourceRect = Object.freeze({ x, y: 0, width, height: 10 });
  return {
    address: Object.freeze({
      targetId,
      placementId,
      fragmentId: placementId,
      flowId,
      sourceRect,
    }),
    placement: Object.freeze({
      id: placementId,
      flowId,
      fragmentId: placementId,
      sourceRect,
      rect: Object.freeze({ x: 0, y: 0, width, height: 10 }),
    }),
  };
}
