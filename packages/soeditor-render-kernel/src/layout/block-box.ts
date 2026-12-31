import { translateRect } from "../shared/geometry.js";
import { normalizeCanvasBoxStyle } from "../style/box-model.js";
import type {
  CanvasBoxBorderSides,
  CanvasBoxEdges,
  CanvasBoxStyle,
} from "../projection/types.js";
import type {
  BlockBoxGeometry,
  ResolvedCanvasBlockBoxStyle,
  UnpositionedBlock,
} from "./types.js";

const ZERO_EDGES: CanvasBoxEdges = Object.freeze({
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
});
const EMPTY_BORDERS: CanvasBoxBorderSides = Object.freeze({});
const EMPTY_SHADOWS = Object.freeze([]);

export function resolveCanvasBlockBoxStyle(
  input?: CanvasBoxStyle,
): ResolvedCanvasBlockBoxStyle {
  const style =
    input === undefined ? undefined : normalizeCanvasBoxStyle(input);
  return Object.freeze({
    margin: (style?.margin as CanvasBoxEdges | undefined) ?? ZERO_EDGES,
    padding: (style?.padding as CanvasBoxEdges | undefined) ?? ZERO_EDGES,
    border: style?.border ?? EMPTY_BORDERS,
    ...(style?.background === undefined
      ? {}
      : { background: style.background }),
    borderRadius: style?.borderRadius ?? 0,
    boxShadows: style?.boxShadows ?? EMPTY_SHADOWS,
    opacity: style?.opacity ?? 1,
    overflow: style?.overflow ?? "visible",
  });
}

export function canvasBlockHorizontalInsets(
  style: ResolvedCanvasBlockBoxStyle,
): number {
  return (
    style.margin.left +
    borderWidth(style.border.left) +
    style.padding.left +
    style.padding.right +
    borderWidth(style.border.right) +
    style.margin.right
  );
}

export function createBlockBoxGeometry(
  style: ResolvedCanvasBlockBoxStyle,
  contentWidth: number,
  contentHeight: number,
): BlockBoxGeometry {
  const borderTop = borderWidth(style.border.top);
  const borderRight = borderWidth(style.border.right);
  const borderBottom = borderWidth(style.border.bottom);
  const borderLeft = borderWidth(style.border.left);
  const safeContentWidth = Math.max(0, contentWidth);
  const safeContentHeight = Math.max(0, contentHeight);
  const paddingBox = Object.freeze({
    x: style.margin.left + borderLeft,
    y: style.margin.top + borderTop,
    width: style.padding.left + safeContentWidth + style.padding.right,
    height: style.padding.top + safeContentHeight + style.padding.bottom,
  });
  const borderBox = Object.freeze({
    x: style.margin.left,
    y: style.margin.top,
    width: borderLeft + paddingBox.width + borderRight,
    height: borderTop + paddingBox.height + borderBottom,
  });
  const marginBox = Object.freeze({
    x: 0,
    y: 0,
    width: style.margin.left + borderBox.width + style.margin.right,
    height: style.margin.top + borderBox.height + style.margin.bottom,
  });
  const contentBox = Object.freeze({
    x: paddingBox.x + style.padding.left,
    y: paddingBox.y + style.padding.top,
    width: safeContentWidth,
    height: safeContentHeight,
  });
  return Object.freeze({
    style,
    marginBox,
    borderBox,
    paddingBox,
    contentBox,
    ...(style.overflow === "clip" ? { contentClip: paddingBox } : {}),
  });
}

export function resizeBlockBoxGeometry(
  box: BlockBoxGeometry,
  contentWidth: number,
  contentHeight: number,
): BlockBoxGeometry {
  return createBlockBoxGeometry(box.style, contentWidth, contentHeight);
}

export function translateBlockBoxGeometry(
  box: BlockBoxGeometry,
  dx: number,
  dy: number,
): BlockBoxGeometry {
  if (dx === 0 && dy === 0) {
    return box;
  }
  return Object.freeze({
    ...box,
    marginBox: translateRect(box.marginBox, dx, dy),
    borderBox: translateRect(box.borderBox, dx, dy),
    paddingBox: translateRect(box.paddingBox, dx, dy),
    contentBox: translateRect(box.contentBox, dx, dy),
    ...(box.contentClip === undefined
      ? {}
      : { contentClip: translateRect(box.contentClip, dx, dy) }),
  });
}

/** Native paragraph paint/hit offset inside its independently-owned flow box. */
export function intrinsicParagraphTopInset(
  paragraph: UnpositionedBlock["paragraph"],
): number {
  return paragraph?.nativeOriginY ?? 0;
}

export function intrinsicBlockContentHeight(
  block: Pick<UnpositionedBlock, "paragraph" | "grid">,
  lineHeight: number,
): number {
  const gridHeight = block.grid?.height ?? 0;
  const paragraphHeight = block.paragraph?.flowHeight ?? 0;
  // A line box advances by whole pixels on both Surfaces (SkParagraph rounds
  // every line; the DOM Surface rounds CSS line-height), so the one-line
  // minimum is the rounded line height too.
  return Math.max(Math.round(lineHeight), gridHeight, paragraphHeight);
}

function borderWidth(border: CanvasBoxBorderSides["top"]): number {
  return border?.width ?? 0;
}
