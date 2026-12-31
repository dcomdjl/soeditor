import type {
  CanvasAtomResizeConfig,
  CanvasAtomResizeHandle,
} from "../projection/types.js";
import type { LayoutRect } from "../shared/geometry.js";

/** The same accepted handle geometry drives paint and pointer hit testing. */
export function atomResizeHandleRects(
  rect: LayoutRect,
  config: CanvasAtomResizeConfig,
): readonly {
  readonly handle: CanvasAtomResizeHandle;
  readonly bounds: LayoutRect;
}[] {
  const size = Math.min(config.handleSize ?? 10, rect.width, rect.height);
  const half = size / 2;
  const inset = Math.min(config.handleInset ?? 0, half);
  return Object.freeze(
    (config.handles ?? ["se"]).map((handle) =>
      Object.freeze({
        handle,
        bounds: Object.freeze({
          x:
            (handle.includes("w")
              ? rect.x + inset
              : handle.includes("e")
                ? rect.x + rect.width - inset
                : rect.x + rect.width / 2) - half,
          y:
            (handle.includes("n")
              ? rect.y + inset
              : handle.includes("s")
                ? rect.y + rect.height - inset
                : rect.y + rect.height / 2) - half,
          width: size,
          height: size,
        }),
      }),
    ),
  );
}

export function atomResizePreviewRect(
  rect: LayoutRect,
  config: CanvasAtomResizeConfig,
  preview: { width: number; height: number } | null,
  handle?: CanvasAtomResizeHandle,
): LayoutRect {
  if (preview === null) return rect;
  const deltaWidth = preview.width - rect.width;
  const deltaHeight = preview.height - rect.height;
  const xOffset =
    config.anchor === "center"
      ? deltaWidth * 0.5
      : config.anchor === "end"
        ? deltaWidth
        : handle?.includes("w")
          ? deltaWidth
          : 0;
  const yOffset = handle?.includes("n") ? deltaHeight : 0;
  return Object.freeze({
    ...rect,
    width: preview.width,
    height: preview.height,
    x: rect.x - xOffset,
    y: rect.y - yOffset,
  });
}
