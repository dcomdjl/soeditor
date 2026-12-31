import { getCanvasFlowLayout } from "@soeditor/render-kernel";
import { COMMAND_PRIORITY_HIGH, type LexicalEditor } from "lexical";
import { isEditorComposing } from "@soeditor/core/surface";
import {
  CAPTURE_CANVAS_VIEW_COMMAND,
  type CanvasViewRaster,
} from "../../extension/inline-interaction.js";
import type { CanvasSurface } from "../../types.js";
import type { ParagraphRasterHost } from "../graphics/paragraph-raster-host.js";
import type { createCanvasImageCache } from "../image-cache.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";
import type { MountedCanvasRaster } from "./target-host.js";
import { createCanvasRasterPlan } from "./raster-plan.js";
import { executeCanvasTargetDisplayListOnSurface } from "../paint/raster-surface-display-list.js";
import { compileTargetDisplayList, paintTargets } from "./target-paint.js";

/** Repaint one bounded scratch backing at a time; never mutate the live view. */
export function createCanvasCapture(input: {
  readonly editor: LexicalEditor;
  readonly doc: Document;
  readonly paragraphRasterHost: ParagraphRasterHost;
  readonly imageCache: ReturnType<typeof createCanvasImageCache>;
  readonly color: string;
  readonly background: string;
  getAccepted(): CanvasPresentationFrame | null;
  isCurrent(presentation: CanvasPresentationFrame): boolean;
  getRasters(): readonly MountedCanvasRaster[];
}) {
  const current = () => {
    const frame = input.getAccepted();
    return frame?.draft === null && !isEditorComposing(input.editor)
      ? frame
      : null;
  };

  const clean = {
    omitTargetDecorations: true,
    color: input.color,
    background: input.background,
    interactionState: { hoveredKey: null, pressedKey: null },
    gridResizePreview: null,
    selectionAddress: null,
    transientRangeOverlays: [],
  } as const;
  const composerFrame = () => {
    const frame = current();
    if (!frame || frame.usesContinuousArrangement) {
      throw new Error(
        "Canvas capture requires a current composer presentation",
      );
    }
    // Check the whole formal document before opening even the first output
    // target. The viewport screenshot command intentionally stays independent.
    if (
      frame.formal.flows.some(
        (flow) => (getCanvasFlowLayout(flow).unsupportedNodes?.length ?? 0) > 0,
      ) ||
      frame.formalDiagnostics.some(
        (item) => item.outputIntegrity !== "complete",
      )
    ) {
      throw new Error(
        "Canvas output integrity check failed: unresolved content diagnostics",
      );
    }
    if (!input.isCurrent(frame)) throw new Error("Canvas output became stale");
    return frame;
  };

  const renderTargets: CanvasSurface["renderTargets"] = (beginTarget) => {
    const frame = composerFrame();
    const plan = frame.presented.plan;
    const { tiles } = createCanvasRasterPlan(plan, 1, 1, false);
    const isOriginCurrent = () => input.isCurrent(frame);
    for (const [index, tile] of tiles.entries()) {
      const target = plan.targets[index]!;
      const list = compileTargetDisplayList({ target, tile }, frame, {
        ...clean,
        zoom: 1,
        dpr: 1,
        forceFullPaint: true,
        selectionPaintKeys: null,
      });
      if (!isOriginCurrent())
        throw new Error("Canvas vector output became stale or unavailable");
      const output = beginTarget(
        target.id,
        target.rect.width,
        target.rect.height,
      );
      if (
        !list ||
        !executeCanvasTargetDisplayListOnSurface(list, output, {
          isOriginCurrent,
        }) ||
        !isOriginCurrent()
      ) {
        throw new Error("Canvas vector output became stale or unavailable");
      }
    }
  };

  const paint = (
    frame: CanvasPresentationFrame,
    { target, tile }: Pick<MountedCanvasRaster, "target" | "tile">,
    { zoom, dpr }: Pick<CanvasPresentationFrame["geometry"], "zoom" | "dpr">,
    pending?: Set<Promise<void>>,
  ): string | null => {
    const canvas = input.doc.createElement("canvas");
    const context = canvas.getContext("2d");
    if (context === null) return null;
    try {
      const painted = paintTargets([{ target, tile, canvas, context }], frame, {
        requireImages: pending !== undefined,
        ...clean,
        suppressSelection: true,
        paragraphRasterHost: input.paragraphRasterHost,
        imageResolver(src) {
          const image = input.imageCache.resolve(src);
          if (image === null && pending) {
            const request = input.imageCache.pending(src);
            if (!request) throw new Error("Canvas capture image unavailable");
            pending.add(request);
          }
          return image;
        },
        zoom,
        dpr,
        fullPaintRasterIds: new Set([tile.id]),
        isPresentationAuthorityCurrent: () => input.isCurrent(frame),
      });
      if (!painted || pending?.size) return null;
      const url = canvas.toDataURL("image/png");
      return url === "data:," ? null : url;
    } finally {
      input.paragraphRasterHost.release(canvas);
      canvas.width = canvas.height = 0;
    }
  };

  const dispose = input.editor.registerCommand(
    CAPTURE_CANVAS_VIEW_COMMAND,
    ({ resolve }) => {
      const frame = current();
      if (!frame || typeof resolve !== "function") return false;
      const results: CanvasViewRaster[] = [];
      for (const mounted of input.getRasters()) {
        const dataUrl = paint(frame, mounted, {
          zoom: frame.geometry.zoom,
          dpr: frame.rasterPlan.dpr,
        });
        if (dataUrl === null) return false;
        results.push(
          Object.freeze({
            dataUrl,
            width: mounted.tile.backingWidth / frame.rasterPlan.dpr,
            height: mounted.tile.backingHeight / frame.rasterPlan.dpr,
          }),
        );
      }
      resolve(Object.freeze(results));
      return true;
    },
    COMMAND_PRIORITY_HIGH,
  );

  const captureTargets: CanvasSurface["captureTargets"] = async () => {
    const initial = composerFrame();
    const scale = { zoom: 1, dpr: 2 };
    // A first visit can discover images in unmounted targets. Resolve them
    // together, then take one fresh frame without borrowing retired resources.
    const pending = new Set<Promise<void>>();
    const capture = (frame: CanvasPresentationFrame) => {
      const plan = frame.presented.plan;
      const { tiles } = createCanvasRasterPlan(
        plan,
        scale.zoom,
        scale.dpr,
        false,
      );
      const results = [];
      for (const [index, tile] of tiles.entries()) {
        const target = plan.targets[index]!;
        const dataUrl = paint(frame, { target, tile }, scale, pending);
        if (pending.size) continue;
        if (!dataUrl || !input.isCurrent(frame))
          throw new Error("Canvas target capture failed");
        results.push(
          Object.freeze({
            targetId: target.id,
            dataUrl,
            width: target.rect.width,
            height: target.rect.height,
          }),
        );
      }
      return Object.freeze(results);
    };
    const pages = capture(initial);
    if (!pending.size) return pages;
    await Promise.all(pending);
    pending.clear();
    const ready = composerFrame();
    if (ready.editorState !== initial.editorState) {
      throw new Error("Canvas capture became stale");
    }
    const completed = capture(ready);
    if (pending.size) throw new Error("Canvas capture resources changed");
    return completed;
  };
  return { dispose, captureTargets, renderTargets };
}
