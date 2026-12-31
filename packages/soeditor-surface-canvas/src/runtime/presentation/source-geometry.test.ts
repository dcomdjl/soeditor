import { getExtensionDependencyFromEditor } from "@lexical/extension";
import {
  $create,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  ElementNode,
  $isElementNode,
} from "lexical";
import { describe, expect, it, vi } from "vitest";
import {
  CanvasSurfaceExtension,
  getCanvasSurfaceRegistry,
} from "../../extension/canvas-surface-extension.js";
import { defineCanvasNodeAdapter } from "../../extension/canvas-node-adapter.js";
import {
  RESOLVE_CANVAS_SOURCE_RECTS_COMMAND,
  SCROLL_CANVAS_SOURCE_INTO_VIEW_COMMAND,
  type CanvasSourceViewportRect,
} from "../../extension/inline-interaction.js";
import {
  createCanvasTestEditor,
  createCanvasFlowArtifactForTest,
  createCanvasSceneModelForTest,
  fragmentCanvasLinearFlow,
} from "../../testing.js";
import { layoutEditorState } from "../../testing/layout-editor-state.js";
import { createDeterministicLayoutOptions } from "../layout/layout.test-support.js";
import { createCanvasInlineInteraction } from "./inline-interaction.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";
import { resolveCanvasSourceViewportRects } from "./source-geometry.js";

/** Same source-preserving inline-container contract consumed by Mark adapters. */
class SourceSpanNode extends ElementNode {
  $config() {
    return this.config("source-span-test", { extends: ElementNode });
  }
  isInline(): boolean {
    return true;
  }
}

function fixture() {
  const editor = createCanvasTestEditor({ nodes: [SourceSpanNode] });
  const registry = getCanvasSurfaceRegistry(editor)!;
  const releaseAdapter = getExtensionDependencyFromEditor(
    editor,
    CanvasSurfaceExtension,
  ).output.registerNodeAdapter(
    defineCanvasNodeAdapter({
      id: "test/SourceSpan",
      node: SourceSpanNode,
      editing: "children",
      project(node, context) {
        return context.inline(node, {
          children: context.projectChildren(node),
        });
      },
    }),
  );
  let nodeKey = "";
  let textKey = "";
  editor.update(
    () => {
      const inside = $createTextNode("bcdefghi");
      const span = $create(SourceSpanNode).append(inside);
      nodeKey = span.getKey();
      textKey = inside.getKey();
      const before = $createTextNode("a");
      $getRoot()
        .clear()
        .append(
          $createParagraphNode().append(before, span, $createTextNode("j")),
        );
      before.select(0, 0);
    },
    { discrete: true },
  );
  const options = createDeterministicLayoutOptions({
    contentWidth: 40,
    padding: 0,
    blockGap: 0,
    lineHeight: 20,
    unitWidth: 10,
  });
  const layout = layoutEditorState(editor.getEditorState(), options, {
    registry,
  });
  const flow = createCanvasFlowArtifactForTest({ id: "flow", layout });
  const scene = createCanvasSceneModelForTest([flow], {
    width: 200,
    height: 200,
    targets: [
      {
        id: "page",
        rect: { x: 20, y: 30, width: 140, height: 100 },
        placements: [
          {
            id: "original",
            fragmentId: "fragment",
            flowId: "flow",
            sourceRect: { x: 0, y: 0, width: 40, height: 60 },
            rect: { x: 10, y: 10, width: 40, height: 60 },
          },
          {
            id: "replica",
            fragmentId: "fragment",
            flowId: "flow",
            sourceRect: { x: 0, y: 0, width: 40, height: 60 },
            rect: { x: 70, y: 10, width: 40, height: 60 },
          },
        ],
      },
    ],
  });
  const frame = {
    editorState: editor.getEditorState(),
    presented: scene,
    geometry: { zoom: 2 },
    selectionAddress: { targetId: "page", placementId: "replica" },
    selectionSegments: [],
  } as unknown as CanvasPresentationFrame;
  const host = document.createElement("div");
  vi.spyOn(host, "getBoundingClientRect").mockReturnValue(
    new DOMRect(100, 200, 300, 300),
  );
  host.scrollLeft = 5;
  host.scrollTop = 7;
  return {
    editor,
    registry,
    frame,
    host,
    nodeKey,
    textKey,
    flow,
    dispose() {
      releaseAdapter();
      editor.dispose();
      options.graphicsProvider.dispose();
    },
  };
}

const viewport = { x: 0, y: 0, width: 200, height: 200 };

describe("accepted source-node viewport geometry", () => {
  it("maps ordinary text and source-preserving inline spans to the exact native range", () => {
    const f = fixture();
    try {
      const beforeState = f.editor.getEditorState().toJSON();
      const beforeSelection = f.editor.read(() => $getSelection()?.clone());
      const rects = resolveCanvasSourceViewportRects(
        f.frame,
        f.host,
        viewport,
        f.nodeKey,
      );
      expect(rects).toEqual([
        {
          x: 175,
          y: 273,
          width: 60,
          height: 40,
          targetId: "page",
          placementId: "original",
        },
        {
          x: 155,
          y: 313,
          width: 80,
          height: 40,
          targetId: "page",
          placementId: "original",
        },
        {
          x: 155,
          y: 353,
          width: 20,
          height: 40,
          targetId: "page",
          placementId: "original",
        },
        {
          x: 295,
          y: 273,
          width: 60,
          height: 40,
          targetId: "page",
          placementId: "replica",
        },
        {
          x: 275,
          y: 313,
          width: 80,
          height: 40,
          targetId: "page",
          placementId: "replica",
        },
        {
          x: 275,
          y: 353,
          width: 20,
          height: 40,
          targetId: "page",
          placementId: "replica",
        },
      ]);
      expect(
        resolveCanvasSourceViewportRects(f.frame, f.host, viewport, f.textKey),
      ).toEqual(rects);
      expect(f.editor.getEditorState().toJSON()).toEqual(beforeState);
      expect(
        f.editor.read(() => $getSelection()?.is(beforeSelection ?? null)),
      ).toBe(true);
      expect(Object.isFrozen(rects)).toBe(true);
      expect(rects.every(Object.isFrozen)).toBe(true);
    } finally {
      f.dispose();
    }
  });

  it("clips each placement and viewport before client conversion instead of returning paragraph bounds", () => {
    const f = fixture();
    try {
      expect(
        resolveCanvasSourceViewportRects(
          f.frame,
          f.host,
          { x: 90, y: 60, width: 15, height: 10 },
          f.nodeKey,
        ),
      ).toEqual([
        {
          x: 275,
          y: 313,
          width: 30,
          height: 20,
          targetId: "page",
          placementId: "replica",
        },
      ]);
      expect(
        resolveCanvasSourceViewportRects(
          f.frame,
          f.host,
          { x: 0, y: 0, width: 10, height: 10 },
          f.nodeKey,
        ),
      ).toEqual([]);
      expect(
        resolveCanvasSourceViewportRects(
          f.frame,
          f.host,
          viewport,
          "missing-node",
        ),
      ).toEqual([]);
    } finally {
      f.dispose();
    }
  });

  it("applies changed host scroll and accepted zoom once for every replica", () => {
    const f = fixture();
    try {
      f.host.scrollLeft = 15;
      f.host.scrollTop = 17;
      const frame = { ...f.frame, geometry: { ...f.frame.geometry, zoom: 1 } };
      const rects = resolveCanvasSourceViewportRects(
        frame,
        f.host,
        viewport,
        f.nodeKey,
      );
      expect(rects[0]).toEqual({
        x: 125,
        y: 223,
        width: 30,
        height: 20,
        targetId: "page",
        placementId: "original",
      });
      expect(rects[3]).toEqual({
        x: 185,
        y: 223,
        width: 30,
        height: 20,
        targetId: "page",
        placementId: "replica",
      });
    } finally {
      f.dispose();
    }
  });

  it("keeps the same source span precise across fragmented page placements", () => {
    const f = fixture();
    try {
      const fragmentation = fragmentCanvasLinearFlow({
        flow: f.flow,
        fragmentainerAt: (index) => ({
          id: `page-${index}`,
          rect: { x: 0, y: 0, width: 40, height: 20 },
          blockSize: 20,
          writingMode: "horizontal-tb",
        }),
      });
      expect(fragmentation.fragments).toHaveLength(3);
      const scene = createCanvasSceneModelForTest([f.flow], {
        width: 200,
        height: 200,
        targets: fragmentation.fragments.map((fragment, index) => ({
          id: `page-${index}`,
          rect: { x: 20, y: 30 + index * 40, width: 100, height: 40 },
          placements: [
            {
              id: "body",
              fragmentId: fragment.id,
              flowId: f.flow.id,
              sourceRect: {
                x: 0,
                y: fragment.sourceStart,
                width: 40,
                height: fragment.sourceEnd - fragment.sourceStart,
              },
              rect: { x: 0, y: 0, width: 40, height: 20 },
            },
          ],
        })),
      });
      const frame = { ...f.frame, presented: scene };
      expect(
        resolveCanvasSourceViewportRects(frame, f.host, viewport, f.nodeKey),
      ).toEqual([
        {
          x: 155,
          y: 253,
          width: 60,
          height: 40,
          targetId: "page-0",
          placementId: "body",
        },
        {
          x: 135,
          y: 333,
          width: 80,
          height: 40,
          targetId: "page-1",
          placementId: "body",
        },
        {
          x: 135,
          y: 413,
          width: 20,
          height: 40,
          targetId: "page-2",
          placementId: "body",
        },
      ]);
    } finally {
      f.dispose();
    }
  });

  it("provides a read-only command and refuses obsolete or absent accepted authority", () => {
    const f = fixture();
    const overlayRoot = document.createElement("div");
    let available = true;
    const interaction = createCanvasInlineInteraction({
      editor: f.editor,
      registry: f.registry,
      host: f.host,
      overlayRoot,
      getAccepted: () =>
        available && f.frame.editorState === f.editor.getEditorState()
          ? f.frame
          : null,
      getViewport: () => viewport,
      schedule: () => {},
    });
    try {
      const resolve =
        vi.fn<(rects: readonly CanvasSourceViewportRect[]) => void>();
      expect(
        f.editor.dispatchCommand(RESOLVE_CANVAS_SOURCE_RECTS_COMMAND, {
          nodeKey: f.nodeKey,
          resolve,
        }),
      ).toBe(true);
      expect(resolve.mock.calls[0]![0]).toHaveLength(6);
      available = false;
      resolve.mockClear();
      expect(
        f.editor.dispatchCommand(RESOLVE_CANVAS_SOURCE_RECTS_COMMAND, {
          nodeKey: f.nodeKey,
          resolve,
        }),
      ).toBe(false);
      expect(resolve).not.toHaveBeenCalled();
      available = true;
      f.editor.update(
        () => {
          const paragraph = $getRoot().getFirstChildOrThrow();
          if (!$isElementNode(paragraph)) throw new Error("expected paragraph");
          paragraph.getFirstChildOrThrow().remove();
        },
        { discrete: true },
      );
      expect(
        f.editor.dispatchCommand(RESOLVE_CANVAS_SOURCE_RECTS_COMMAND, {
          nodeKey: f.nodeKey,
          resolve,
        }),
      ).toBe(false);
      expect(resolve).not.toHaveBeenCalled();
      interaction.dispose();
      expect(
        f.editor.dispatchCommand(RESOLVE_CANVAS_SOURCE_RECTS_COMMAND, {
          nodeKey: f.nodeKey,
          resolve,
        }),
      ).toBe(false);
    } finally {
      interaction.dispose();
      f.dispose();
    }
  });

  it("scrolls offscreen nodes, logical ranges, and selections into view without viewport culling", () => {
    const f = fixture();
    const overlayRoot = document.createElement("div");
    let scheduled = 0;
    const interaction = createCanvasInlineInteraction({
      editor: f.editor,
      registry: f.registry,
      host: f.host,
      overlayRoot,
      getAccepted: () => f.frame,
      getViewport: () => ({
        x: f.host.scrollLeft,
        y: f.host.scrollTop,
        width: 200,
        height: 40,
      }),
      schedule: () => {
        scheduled += 1;
      },
    });
    try {
      // Scroll offscreen replica/target into view using an explicit logical range.
      f.host.scrollTop = 200;
      expect(
        f.editor.dispatchCommand(SCROLL_CANVAS_SOURCE_INTO_VIEW_COMMAND, {
          nodeKey: f.nodeKey,
          block: "start",
        }),
      ).toBe(true);
      expect(f.host.scrollTop).toBeLessThan(200);
      expect(scheduled).toBeGreaterThan(0);

      // When already visible under `nearest`, scrollTop remains unchanged.
      const settledTop = f.host.scrollTop;
      const beforeSchedule = scheduled;
      expect(
        f.editor.dispatchCommand(SCROLL_CANVAS_SOURCE_INTO_VIEW_COMMAND, {
          nodeKey: f.nodeKey,
          block: "nearest",
          inline: "nearest",
        }),
      ).toBe(true);
      expect(f.host.scrollTop).toBe(settledTop);
      expect(scheduled).toBe(beforeSchedule);

      // Rejects invalid alignment payloads cleanly.
      expect(
        f.editor.dispatchCommand(SCROLL_CANVAS_SOURCE_INTO_VIEW_COMMAND, {
          nodeKey: f.nodeKey,
          block: "invalid" as "start",
        }),
      ).toBe(false);
    } finally {
      interaction.dispose();
      f.dispose();
    }
  });
});
