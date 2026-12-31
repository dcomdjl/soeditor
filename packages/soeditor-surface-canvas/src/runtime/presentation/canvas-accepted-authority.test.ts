import { describe, expect, it, vi } from "vitest";

import { createCanvasTestEditor as createEditor } from "../../testing.js";
import { createCanvasFlowArtifactForTest } from "../../testing.js";
import { createCanvasSceneModel, stackBlocks } from "@soeditor/render-kernel";
import type { CanvasVisualFragmentPlacement } from "@soeditor/render-kernel";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";
import {
  createStoryFrames,
  type CanvasPresentationFrame,
} from "./presentation-frame.js";
import { createCanvasViewportAuthority } from "./canvas-viewport-authority.js";
import { createCanvasAcceptedPresentationAuthority } from "./canvas-accepted-authority.js";
import type { CompositionAuthorityReceipt } from "../interaction/ime-composition.js";

const layoutOptions = createDeterministicLayoutOptions({
  contentWidth: 100,
  padding: 0,
  lineHeight: 20,
  measureText: (text: string): number => text.length * 10,
});
const compositionAuthority = Object.freeze({ sessionId: 0, revision: 0 });

function createPresentation(
  editorState: ReturnType<ReturnType<typeof createEditor>["getEditorState"]>,
  placementOptions: Pick<
    CanvasVisualFragmentPlacement,
    "selectionActivation" | "interactionRect"
  > = {},
): CanvasPresentationFrame {
  const layout = stackBlocks(
    [
      createDeterministicUnpositionedBlock({
        key: "block",
        text: "hello",
        options: layoutOptions,
      }),
    ],
    layoutOptions,
  );
  const flow = createCanvasFlowArtifactForTest({
    id: "flow",
    storyId: "story",
    layout,
  });
  const plan = Object.freeze({
    width: layout.width,
    height: 100,
    targets: Object.freeze([
      Object.freeze({
        id: "target",
        rect: Object.freeze({
          x: 0,
          y: 0,
          width: layout.width,
          height: 100,
        }),
        placements: Object.freeze([
          Object.freeze({
            ...placementOptions,
            id: "placement",
            fragmentId: "fragment",
            flowId: flow.id,
            sourceRect: Object.freeze({
              x: 0,
              y: 0,
              width: layout.width,
              height: layout.height,
            }),
            rect: Object.freeze({
              x: 0,
              y: 0,
              width: layout.width,
              height: layout.height,
            }),
          }),
        ]),
      }),
    ]),
  });
  const scene = createCanvasSceneModel([flow], plan);
  const geometry = Object.freeze({
    viewportWidth: 100,
    viewportHeight: 100,
    canvasWidth: 100,
    canvasHeight: 100,
    contentWidth: 100,
    zoom: 1,
    dpr: 1,
    padding: 0,
    lineHeight: 20,
  });
  const framesByStoryId = createStoryFrames({
    formal: scene,
    presented: scene,
    editorState,
    geometryRevision: 0,
    adapterRevision: 0,
    geometry,
    nextSequence: () => 1,
  });
  return {
    editorState,
    compositionAuthority,
    composerId: "fixture",
    fontRevision: 1,
    geometryRevision: 0,
    geometry,
    formal: scene,
    formalDiagnostics: Object.freeze([]),
    presented: scene,
    rasterPlan: Object.freeze({
      targets: Object.freeze([]),
      tiles: Object.freeze([]),
      totalEstimatedBytes: 0,
    }) as unknown as CanvasPresentationFrame["rasterPlan"],
    framesByStoryId,
    usesContinuousArrangement: false,
    draft: null,
    selectionSegments: Object.freeze([]),
    gridSelection: null,
    selectionAddress: null,
    gridControlsFocus: null,
    domOverlayIndex: Object.freeze({
      views: Object.freeze([]),
      rendererIds: Object.freeze([]),
    }) as CanvasPresentationFrame["domOverlayIndex"],
    textOverlayFrame: Object.freeze({
      dispose() {},
    }) as CanvasPresentationFrame["textOverlayFrame"],
    inputPresentation: null,
  };
}

describe("Canvas accepted presentation authority", () => {
  it.each([undefined, "double-click"] as const)(
    "requires actual region bounds only for activation policy %s",
    (selectionActivation) => {
      const editor = createEditor();
      try {
        const host = document.createElement("div");
        const container = document.createElement("div");
        container.append(host);
        const viewportAuthority = createCanvasViewportAuthority({
          host,
          container,
          ownerWindow: window,
          configuredWidth: 100,
          configuredHeight: 100,
          initialZoom: 1,
          padding: 0,
          lineHeight: 20,
        });
        const accepted = createPresentation(editor.getEditorState(), {
          ...(selectionActivation === undefined ? {} : { selectionActivation }),
          interactionRect: { x: 0, y: 20, width: 100, height: 20 },
        });
        let point = { x: 10, y: 10 };
        const authority = createCanvasAcceptedPresentationAuthority({
          editor,
          viewportAuthority,
          getAccepted: () => accepted,
          getFontRevision: () => 1,
          retainHostOwnership: () => true,
          canInteract: () => true,
          getPendingSelectionEditorState: () => null,
          hasPendingDirtyNodes: () => false,
          isFullFlowLayoutForced: () => false,
          isComposing: () => false,
          getCompositionAuthority: () => compositionAuthority,
          flushPendingFrame() {},
          getActiveStoryId: () => "story",
          setActiveStoryId() {},
          pointerPoint: () => ({
            ...point,
            target: accepted.formal.plan.targets[0]!,
            targetUnitsPerClientX: 1,
            targetUnitsPerClientY: 1,
          }),
        });
        const frame = accepted.framesByStoryId.get("story")!;
        const event = new MouseEvent("dblclick");
        for (const y of [10, 30]) {
          point = { x: 10, y };
          for (const phase of ["hover", "down"] as const) {
            expect(
              authority.resolvePointer(event, frame, phase),
            ).not.toBeNull();
          }
        }
        for (point of [
          { x: -5, y: 30 },
          { x: 105, y: 30 },
          { x: 10, y: -5 },
          { x: 10, y: 105 },
          { x: 10, y: 80 },
        ]) {
          for (const phase of ["hover", "down", "move", "up"] as const) {
            const resolved = authority.resolvePointer(event, frame, phase);
            if (
              selectionActivation === "double-click" &&
              (phase === "hover" || phase === "down")
            ) {
              expect(resolved).toBeNull();
            } else {
              expect(resolved).not.toBeNull();
            }
          }
        }
      } finally {
        editor.dispose();
      }
    },
  );

  it("acquires only a current accepted story frame and flushes stale authority once", () => {
    const editor = createEditor();
    const host = document.createElement("div");
    const container = document.createElement("div");
    container.append(host);
    const viewportAuthority = createCanvasViewportAuthority({
      host,
      container,
      ownerWindow: window,
      configuredWidth: 100,
      configuredHeight: 100,
      initialZoom: 1,
      padding: 0,
      lineHeight: 20,
    });
    let accepted: CanvasPresentationFrame | null = createPresentation(
      editor.getEditorState(),
    );
    let activeStoryId: string | null = null;
    let currentCompositionAuthority: CompositionAuthorityReceipt =
      compositionAuthority;
    const flushPendingFrame = vi.fn();
    let fontRevision = 1;
    const authority = createCanvasAcceptedPresentationAuthority({
      editor,
      viewportAuthority,
      getAccepted: () => accepted,
      getFontRevision: () => fontRevision,
      retainHostOwnership: () => true,
      canInteract: () => true,
      getPendingSelectionEditorState: () => null,
      hasPendingDirtyNodes: () => false,
      isFullFlowLayoutForced: () => false,
      isComposing: () => false,
      getCompositionAuthority: () => currentCompositionAuthority,
      flushPendingFrame,
      getActiveStoryId: () => activeStoryId,
      setActiveStoryId: (storyId) => {
        activeStoryId = storyId;
      },
      pointerPoint: () => null,
    });

    const frame = authority.acquireFrame();
    expect(frame).toBe(accepted.framesByStoryId.get("story"));
    expect(activeStoryId).toBe("story");
    expect(authority.isFrameCurrent(frame!)).toBe(true);
    expect(flushPendingFrame).not.toHaveBeenCalled();

    currentCompositionAuthority = Object.freeze({
      sessionId: 1,
      revision: 1,
    });
    expect(authority.acquireFrame()).toBeNull();
    expect(flushPendingFrame).toHaveBeenCalledTimes(1);
    expect(authority.isFrameCurrent(frame!)).toBe(false);

    currentCompositionAuthority = compositionAuthority;
    flushPendingFrame.mockClear();

    fontRevision = 2;
    expect(authority.acquireSelectionFrame()).toBeNull();
    expect(authority.isSelectionFrameCurrent(frame!)).toBe(false);
    expect(flushPendingFrame).toHaveBeenCalledTimes(1);
    fontRevision = 1;
    flushPendingFrame.mockClear();

    viewportAuthority.invalidate();
    expect(authority.acquireFrame()).toBeNull();
    expect(flushPendingFrame).toHaveBeenCalledTimes(1);
    expect(authority.isFrameCurrent(frame!)).toBe(false);

    accepted = null;
    editor.dispose();
  });
});
