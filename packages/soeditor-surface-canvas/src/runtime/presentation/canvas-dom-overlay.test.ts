import { getExtensionDependencyFromEditor } from "@lexical/extension";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createCanvasTestEditor as createEditor } from "../../testing.js";
import { defineCanvasDomOverlayRenderer } from "../../extension/canvas-dom-overlay.js";
import {
  CanvasSurfaceExtension,
  getCanvasSurfaceRegistry,
} from "../../extension/canvas-surface-extension.js";
import {
  createCanvasFlowArtifact,
  layoutPlainAtomIntrinsic,
  stackBlocks,
  createCanvasSceneModel,
} from "@soeditor/render-kernel";
import type { CanvasFlowArtifact, BlockAtomRun } from "@soeditor/render-kernel";
import { createCanvasSurfaceGestureArbiter } from "../interaction/surface-gesture-arbiter.js";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";
import {
  createCanvasDomOverlay,
  createCanvasDomOverlaySpatialIndex,
  deriveCanvasDomOverlayViews,
  queryCanvasDomOverlaySpatialIndex,
} from "./canvas-dom-overlay.js";

const gestureArbiters: ReturnType<typeof createCanvasSurfaceGestureArbiter>[] =
  [];

describe("accepted Canvas DOM overlay", () => {
  afterEach(() => {
    for (const arbiter of gestureArbiters.splice(0)) {
      arbiter.dispose();
    }
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it("makes inactive native overlays inert and projects foreground feedback over them", () => {
    const view = deriveCanvasDomOverlayViews(
      createScene("isolated", 1, true),
      2,
    )[0]!;
    expect(view.descriptor.eventMode).toBe("pass-through");
    expect(view.foreground).toHaveLength(1);
    expect(view.foreground![0]).toMatchObject({
      opacity: 0.4,
      color: "#ffffff",
      rect: { x: 0, y: 0 },
    });
    expect(
      deriveCanvasDomOverlayViews(createScene(), 2)[0]!.descriptor.eventMode,
    ).toBe("isolated");
  });

  it("maps accepted atom geometry through placements and clips native DOM", () => {
    const scene = createScene();
    const view = deriveCanvasDomOverlayViews(scene, 2)[0]!;
    const placement = scene.targets[0]!.placements[0]!;
    const atom = scene.flows[0]!.metrics;
    expect(view.sourceKey).toBe("embed");
    expect(view.geometry.documentRect.width).toBe(120);
    expect(view.geometry.documentRect.height).toBe(60);
    expect(view.geometry.zoom).toBe(2);
    expect(view.geometry.targetId).toBe("page-1");
    expect(view.geometry.documentRect.x).toBeGreaterThan(
      scene.targets[0]!.target.rect.x,
    );
    expect(view.geometry.visibleDocumentRect.width).toBeLessThanOrEqual(
      view.geometry.documentRect.width,
    );
    expect(placement.address.flowId).toBe("flow");
    expect(atom.blockSize).toBeGreaterThan(0);
  });

  it("keeps renderer instances across accepted updates and isolates events", () => {
    const editor = createEditor();
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    const mount = vi.fn();
    const update = vi.fn();
    const dispose = vi.fn();
    const renderer = defineCanvasDomOverlayRenderer({
      id: "fixture/video",
      mount(context) {
        mount(context.snapshot);
        context.container.append(context.ownerDocument.createElement("video"));
        return { update, dispose };
      },
    });
    output.registerDomOverlayRenderer(renderer);
    const registry = getCanvasSurfaceRegistry(editor)!;
    const rendererLookup = vi.spyOn(registry, "getDomOverlayRenderer");
    const host = document.createElement("div");
    const overlayRoot = document.createElement("div");
    host.append(overlayRoot);
    document.body.append(host);
    const authority = {};
    const onFocus = vi.fn();
    const onPointerDown = vi.fn();
    const gestureArbiter = createGestureArbiter();
    const overlay = createCanvasDomOverlay({
      overlayRoot,
      registry,
      gestureArbiter,
      isAuthorityCurrent: (candidate) => candidate === authority,
      onIsolatedFocus: onFocus,
      onIsolatedPointerDown: onPointerDown,
    });
    const renderInput = Object.freeze({
      authority,
      index: createCanvasDomOverlaySpatialIndex(createScene(), 2),
      viewportRect: Object.freeze({ x: 0, y: 0, width: 500, height: 500 }),
    });

    expect(overlay.render(renderInput)).toBe(true);
    expect(mount).toHaveBeenCalledTimes(1);
    expect(rendererLookup).toHaveBeenCalledTimes(1);
    const wrapper = overlayRoot.querySelector<HTMLElement>(
      "[data-soeditor-canvas-dom-overlay]",
    )!;
    const video = wrapper.querySelector("video")!;
    expect(wrapper.style.width).not.toBe("0px");
    expect(wrapper.style.pointerEvents).toBe("auto");

    const hostPointer = vi.fn();
    const rendererPointer = vi.fn();
    const rendererClick = vi.fn();
    const rendererCancel = vi.fn();
    host.addEventListener("pointerdown", hostPointer);
    video.addEventListener("pointerdown", rendererPointer);
    video.addEventListener("click", rendererClick);
    video.addEventListener("pointercancel", rendererCancel);
    video.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        pointerId: 1,
      }),
    );
    expect(onPointerDown).toHaveBeenCalledTimes(1);
    expect(rendererPointer).toHaveBeenCalledTimes(1);
    expect(rendererClick).not.toHaveBeenCalled();
    expect(hostPointer).not.toHaveBeenCalled();
    document.dispatchEvent(
      new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }),
    );

    const selectionGesture = gestureArbiter.tryBegin({
      kind: "selection",
      pointerId: 2,
      onCancel: vi.fn(),
    });
    const blockedPointerDown = new PointerEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      button: 0,
      pointerId: 3,
    });
    video.dispatchEvent(blockedPointerDown);
    expect(blockedPointerDown.defaultPrevented).toBe(true);
    expect(onPointerDown).toHaveBeenCalledTimes(1);
    expect(rendererPointer).toHaveBeenCalledTimes(1);
    video.click();
    expect(rendererClick).not.toHaveBeenCalled();
    selectionGesture?.complete();

    video.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        pointerId: 4,
      }),
    );
    const escape = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Escape",
    });
    document.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(rendererCancel).toHaveBeenCalledTimes(1);
    expect(gestureArbiter.hasActiveGesture()).toBe(false);

    expect(overlay.render(renderInput)).toBe(true);
    expect(mount).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(rendererLookup).toHaveBeenCalledTimes(1);

    expect(
      overlay.render({
        ...renderInput,
        index: createCanvasDomOverlaySpatialIndex(
          createScene("pass-through"),
          2,
        ),
      }),
    ).toBe(true);
    expect(wrapper.style.pointerEvents).toBe("none");
    expect(wrapper.hasAttribute("inert")).toBe(true);
    expect(mount).toHaveBeenCalledTimes(1);

    expect(
      overlay.render({
        ...renderInput,
        viewportRect: { x: 2_000, y: 2_000, width: 500, height: 500 },
      }),
    ).toBe(true);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(overlayRoot.children).toHaveLength(0);

    expect(overlay.render(renderInput)).toBe(true);
    expect(mount).toHaveBeenCalledTimes(2);

    overlay.render(null);
    expect(dispose).toHaveBeenCalledTimes(2);
    expect(overlayRoot.children).toHaveLength(0);
    overlay.dispose();
    editor.dispose();
  });

  it("fails closed when an accepted descriptor has no registered renderer", () => {
    const editor = createEditor();
    const registry = getCanvasSurfaceRegistry(editor)!;
    const overlayRoot = document.createElement("div");
    document.body.append(overlayRoot);
    const authority = {};
    const gestureArbiter = createGestureArbiter();
    const overlay = createCanvasDomOverlay({
      overlayRoot,
      registry,
      gestureArbiter,
      isAuthorityCurrent: (candidate) => candidate === authority,
      onIsolatedFocus() {},
      onIsolatedPointerDown() {},
    });
    expect(() =>
      overlay.render({
        authority,
        index: createCanvasDomOverlaySpatialIndex(createScene(), 1),
        viewportRect: { x: 0, y: 0, width: 500, height: 500 },
      }),
    ).toThrow(/renderer fixture\/video is not registered/u);
    overlay.dispose();
    editor.dispose();
  });

  it("queries 1200 accepted placements without rescanning the document on scroll", () => {
    const index = createCanvasDomOverlaySpatialIndex(
      createScene("isolated", 1_200),
      1,
    );
    expect(index.views).toHaveLength(1_200);
    expect(index.rendererIds).toEqual(["fixture/video"]);

    const nearStart = queryCanvasDomOverlaySpatialIndex(index, {
      x: 0,
      y: 0,
      width: 500,
      height: 500,
    });
    const nearEnd = queryCanvasDomOverlaySpatialIndex(index, {
      x: 0,
      y: 1_199 * 300,
      width: 500,
      height: 500,
    });

    expect(nearStart.views.length).toBeGreaterThan(0);
    expect(nearEnd.views.length).toBeGreaterThan(0);
    expect(nearEnd.views.at(-1)?.geometry.targetId).toBe("page-1200");
    expect(nearStart.inspectedViewCount).toBeLessThan(20);
    expect(nearEnd.inspectedViewCount).toBeLessThan(20);
  });
});

function createScene(
  eventMode: "isolated" | "pass-through" = "isolated",
  targetCount = 1,
  inactive = false,
) {
  const options = createDeterministicLayoutOptions({
    contentWidth: 240,
    padding: 0,
    lineHeight: 20,
  });
  const visualLayout = layoutPlainAtomIntrinsic(
    "embed",
    "\uFFFC",
    undefined,
    120,
    60,
    options,
  );
  const atom = Object.freeze({
    key: "embed",
    start: 0,
    end: 1,
    width: 120,
    height: 60,
    visualLayout,
    flowStyle: Object.freeze({
      textWrap: "break-text" as const,
      alignment: "center" as const,
    }),
    domOverlay: Object.freeze({
      rendererId: "fixture/video",
      state: Object.freeze({ src: "/fixture.mp4" }),
      eventMode,
    }),
  }) satisfies BlockAtomRun;
  const layout = stackBlocks(
    [
      createDeterministicUnpositionedBlock({
        key: "block",
        text: "\uFFFC",
        options,
        atomRuns: Object.freeze([atom]),
      }),
    ],
    options,
  );
  const flow = createCanvasFlowArtifact({
    id: "flow",
    storyId: "story",
    ...flowMetadata(layout.blocks.map((block) => block.key)),
    layout,
    visualExtents: Object.freeze({
      bounds: Object.freeze({
        x: 0,
        y: 0,
        width: layout.width,
        height: layout.height,
      }),
    }),
  });
  return createCanvasSceneModel([flow], {
    width: 500,
    height: Math.max(500, 80 + (targetCount - 1) * 300 + 220),
    targets: Array.from({ length: targetCount }, (_, index) => ({
      id: `page-${index + 1}`,
      ...(inactive
        ? {
            appearance: {
              decorations: [
                {
                  layer: "foreground" as const,
                  color: "#ffffff",
                  opacity: 0.4,
                  rect: { x: 0, y: 0, width: 300, height: 220 },
                },
              ],
            },
          }
        : {}),
      rect: { x: 40, y: 80 + index * 300, width: 300, height: 220 },
      placements: [
        {
          id: "body",
          ...(inactive ? { selectionActivation: "double-click" as const } : {}),
          fragmentId: "fragment",
          flowId: "flow",
          sourceRect: { x: 0, y: 0, width: 240, height: layout.height },
          rect: { x: 20, y: 30, width: 240, height: layout.height },
          clip: {
            x: 80,
            y: 0,
            width: 80,
            height: layout.height,
          },
          overflow: "clip",
        },
      ],
    })),
  });
}

function flowMetadata(
  objectKeys: readonly string[],
): Pick<CanvasFlowArtifact, "source" | "dependencies"> {
  return {
    source: Object.freeze({
      rootKey: "root",
      units: Object.freeze([
        Object.freeze({
          key: "unit",
          nodeType: "fixture",
          sourceNodeKeys: Object.freeze(["root", "embed"]),
          objectKeys: Object.freeze([...objectKeys, "embed"]),
        }),
      ]),
    }),
    dependencies: Object.freeze({
      sourceNodeKeys: new Set(["root", "embed"]),
      objectKeys: new Set([...objectKeys, "embed"]),
      unitKeyByObjectKey: new Map(
        [...objectKeys, "embed"].map((key) => [key, "unit"]),
      ),
    }),
  };
}

function createGestureArbiter() {
  const arbiter = createCanvasSurfaceGestureArbiter({
    ownerDocument: document,
    onError(error) {
      throw error;
    },
  });
  gestureArbiters.push(arbiter);
  return arbiter;
}
