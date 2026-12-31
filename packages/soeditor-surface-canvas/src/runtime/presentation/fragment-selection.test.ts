import { describe, expect, it } from "vitest";
import type {
  BlockLayout,
  CanvasSceneModel,
  CanvasScenePlacement,
  CanvasSceneSourceOccurrence,
} from "@soeditor/render-kernel";
import {
  gridSelectionCellKeysForScenePlacement,
  selectionPaintPlacementAddressKeys,
  selectionSegmentsForScenePlacement,
} from "./target-paint.js";

function fixture() {
  const placement = (targetId: string): CanvasScenePlacement =>
    ({
      address: {
        targetId,
        placementId: "body",
        fragmentId: targetId,
        flowId: "flow",
      },
      placement: {
        id: "body",
        flowId: "flow",
        fragmentId: targetId,
        fragment: {},
        sourceRect: { x: 0, y: 0, width: 100, height: 60 },
      },
    }) as unknown as CanvasScenePlacement;
  const header = { key: "header", text: "HEAD" } as BlockLayout;
  const body = { key: "body-text", text: "BODY" } as BlockLayout;
  const withGrid = (targetId: string, withBody: boolean) =>
    ({
      ...placement(targetId),
      layout: {
        blockIndex: { indexByKey: new Map([["grid", 0]]) },
        blocks: [
          {
            key: "grid",
            grid: {
              cells: [
                { source: { key: "header-cell" }, blocks: [header] },
                ...(withBody
                  ? [{ source: { key: "body-cell" }, blocks: [body] }]
                  : []),
              ],
            },
          },
        ],
      },
    }) as unknown as CanvasScenePlacement;
  const first = withGrid("page-1", false);
  const second = withGrid("page-2", true);
  const occurrence = (
    block: BlockLayout,
    owner: CanvasScenePlacement,
    role: "canonical" | "replica",
  ): CanvasSceneSourceOccurrence => ({
    sourceBlock: block,
    sourceLineIndex: 0,
    fragmentLineIndex: 0,
    sourceRect: { x: 0, y: 0, width: 100, height: 20 },
    fragmentRect: { x: 0, y: 0, width: 100, height: 20 },
    startOffset: 0,
    endOffset: 4,
    role,
    placement: owner,
  });
  const scene = {
    sourceOccurrencesByBlockKey: new Map([
      [
        "header",
        [
          occurrence(header, first, "canonical"),
          occurrence(header, second, "replica"),
        ],
      ],
      ["body-text", [occurrence(body, second, "canonical")]],
    ]),
  } as unknown as CanvasSceneModel;
  const segments = [
    { blockKey: "header", start: 0, end: 4 },
    { blockKey: "body-text", start: 0, end: 4 },
  ];
  return { first, second, scene, segments };
}

describe("fragment selection occurrence ownership", () => {
  it("selects the active header replica without suppressing its page's body", () => {
    const { first, second, scene, segments } = fixture();
    const address = { targetId: "page-2", placementId: "body" };
    expect(
      selectionSegmentsForScenePlacement(scene, first, segments, address),
    ).toEqual([]);
    expect(
      selectionSegmentsForScenePlacement(scene, second, segments, address),
    ).toEqual(segments);
  });

  it("uses the same replica authority for whole-cell selection", () => {
    const { first, second, scene } = fixture();
    const address = { targetId: "page-2", placementId: "body" };
    const cells = ["header-cell", "body-cell"];
    expect([
      ...gridSelectionCellKeysForScenePlacement(
        scene,
        first,
        "grid",
        cells,
        address,
      ),
    ]).toEqual([]);
    expect([
      ...gridSelectionCellKeysForScenePlacement(
        scene,
        second,
        "grid",
        cells,
        address,
      ),
    ]).toEqual(cells);
    expect([
      ...gridSelectionCellKeysForScenePlacement(
        scene,
        second,
        "grid",
        cells,
        null,
      ),
    ]).toEqual(["body-cell"]);
  });

  it("defaults to canonical header while keeping independent body fragments selected", () => {
    const { first, second, scene, segments } = fixture();
    expect(
      selectionSegmentsForScenePlacement(scene, first, segments, null),
    ).toEqual([segments[0]]);
    expect(
      selectionSegmentsForScenePlacement(scene, second, segments, null),
    ).toEqual([segments[1]]);
    expect(selectionPaintPlacementAddressKeys([first, second], null).size).toBe(
      2,
    );
  });
});
