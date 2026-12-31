import { describe, expect, it } from "vitest";

import { createCanvasAcceptedInputPresentation } from "./accepted-input-presentation.js";

describe("Canvas accepted input presentation", () => {
  it("snapshots one data-only formal input authority", () => {
    const presentation = createPresentation(3);

    expect(presentation).toMatchObject({
      authority: {
        presentationSequence: 3,
        geometryRevision: 2,
        lane: "formal",
        compositionRevision: null,
      },
      blockKey: "block",
      offset: 4,
      flowId: "flow",
      visibleCaret: true,
    });
    expect(Object.isFrozen(presentation)).toBe(true);
    expect(Object.isFrozen(presentation.authority)).toBe(true);
    expect(Object.isFrozen(presentation.placementAddress)).toBe(true);
    expect(Object.isFrozen(presentation.sceneCaretRect)).toBe(true);
    expect(Object.isFrozen(presentation.hostCssRect)).toBe(true);
  });

  it("requires draft and composition revision to agree", () => {
    expect(() =>
      createCanvasAcceptedInputPresentation({
        ...createPresentation(1),
        authority: {
          presentationSequence: 2,
          geometryRevision: 2,
          lane: "draft",
          compositionRevision: null,
        },
      }),
    ).toThrow(/draft input requires a composition revision/u);
    expect(() =>
      createCanvasAcceptedInputPresentation({
        ...createPresentation(1),
        authority: {
          presentationSequence: 2,
          geometryRevision: 2,
          lane: "formal",
          compositionRevision: 1,
        },
      }),
    ).toThrow(/formal input cannot carry a composition revision/u);
  });
});

function createPresentation(presentationSequence: number) {
  return createCanvasAcceptedInputPresentation({
    authority: {
      presentationSequence,
      geometryRevision: 2,
      lane: "formal",
      compositionRevision: null,
    },
    blockKey: "block",
    offset: 4,
    affinity: "downstream",
    flowId: "flow",
    placementAddress: {
      targetId: "page-2",
      placementId: "placement-2",
      fragmentId: "fragment-2",
      flowId: "flow",
      sourceRect: { x: 0, y: 100, width: 200, height: 40 },
    },
    source: "formal-selection",
    sceneCaretRect: { x: 5, y: 110, width: 1, height: 24 },
    hostCssRect: { x: 10, y: 220, width: 2, height: 48 },
    clientCssRect: { x: 20, y: 120, width: 2, height: 48 },
    controlClientRect: { x: 10, y: 10, width: 800, height: 600 },
    selectionClientRect: { x: 20, y: 120, width: 2, height: 48 },
    visibleCaret: true,
  });
}
