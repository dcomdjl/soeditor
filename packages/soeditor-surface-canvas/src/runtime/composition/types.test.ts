import { describe, expect, it } from "vitest";

import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";
import {
  stackBlocks,
  createCanvasFlowArtifact,
  getCanvasFlowVisualExtents,
} from "@soeditor/render-kernel";

const layoutOptions = createDeterministicLayoutOptions({
  contentWidth: 100,
  padding: 0,
  lineHeight: 20,
  measureText: (text: string): number => text.length * 10,
});

function createLayout() {
  return stackBlocks(
    [
      createDeterministicUnpositionedBlock({
        key: "block",
        text: "flow",
        options: layoutOptions,
      }),
    ],
    layoutOptions,
  );
}

function createFlowWithVisualBounds(bounds: {
  x: number;
  y: number;
  width: number;
  height: number;
}) {
  const layout = createLayout();
  return createCanvasFlowArtifact({
    id: "flow",
    storyId: "story",
    source: Object.freeze({
      rootKey: "root",
      units: Object.freeze([
        Object.freeze({
          key: "unit",
          nodeType: "fixture",
          sourceNodeKeys: Object.freeze(["root"]),
          objectKeys: Object.freeze(["block"]),
        }),
      ]),
    }),
    dependencies: Object.freeze({
      sourceNodeKeys: new Set(["root"]),
      objectKeys: new Set(["block"]),
      unitKeyByObjectKey: new Map([["block", "unit"]]),
    }),
    layout,
    visualExtents: { bounds },
  });
}

describe("Canvas flow visual extents", () => {
  it("keeps visual overflow in a private immutable Core sidecar", () => {
    const inputBounds = { x: -10, y: -5, width: 120, height: 40 };
    const flow = createFlowWithVisualBounds(inputBounds);

    inputBounds.x = 1000;
    inputBounds.width = 1;

    expect("visualExtents" in flow).toBe(false);
    expect(getCanvasFlowVisualExtents(flow)).toEqual({
      bounds: { x: -10, y: -5, width: 120, height: 40 },
    });
    expect(Object.isFrozen(getCanvasFlowVisualExtents(flow))).toBe(true);
    expect(Object.isFrozen(getCanvasFlowVisualExtents(flow).bounds)).toBe(true);
  });
});
