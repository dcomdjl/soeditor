import type { LexicalEditor } from "lexical";

import { mountEditorSurface } from "@soeditor/core/surface";

import { attachCanvasSurfaceRuntime } from "./runtime/presentation/canvas-surface-runtime.js";
import type { CanvasAttachTarget, CanvasSurface } from "./types.js";

/** Canonical Canvas Surface entrypoint. */
export function attachCanvasSurface(
  editor: LexicalEditor,
  target: CanvasAttachTarget,
): CanvasSurface {
  return mountEditorSurface(
    editor,
    { kind: "canvas", storage: "surface-draft" },
    (composition, reportTerminalFailure) =>
      attachCanvasSurfaceRuntime(
        editor,
        target.container,
        target.options,
        composition,
        reportTerminalFailure,
      ),
  );
}

export type {
  CanvasAttachOptions,
  CanvasAttachTarget,
  CanvasSurface,
  CanvasSurfaceCapabilities,
  CanvasSurfaceDiagnostic,
  CanvasSurfaceFailureDiagnosticCode,
  CanvasSurfaceFailureStage,
  CanvasSurfaceTextStyle,
} from "./types.js";
export type {
  CanvasImageLoader,
  CanvasImageLoadRequest,
  ResolvedCanvasImage,
} from "./runtime/image-cache.js";
export type { CanvasGraphicsProvider } from "@soeditor/render-kernel";
