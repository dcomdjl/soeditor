import { freezeInlineDecorations } from "./projection-source-snapshot.js";
import type { LexicalNode } from "lexical";
import {
  freezeChromeStyle,
  freezeTextStyle,
  validateStyleKeys,
} from "@soeditor/render-kernel";
import type {
  CanvasChromeStyle,
  CanvasInlineDecorations,
  CanvasProjectionNode,
} from "@soeditor/render-kernel";
import type { CanvasInlinePresentationSource } from "../../extension/canvas-inline-presentation.js";

function mergeChromeStyles(
  left: CanvasChromeStyle | undefined,
  right: CanvasChromeStyle,
): CanvasChromeStyle {
  const marks =
    left?.textLineMarks || right.textLineMarks
      ? Object.freeze([
          ...(left?.textLineMarks ?? []),
          ...(right.textLineMarks ?? []),
        ])
      : undefined;
  return Object.freeze({
    ...left,
    ...right,
    ...(marks === undefined ? {} : { textLineMarks: marks }),
  });
}

function mergeDecorations(
  left: CanvasInlineDecorations | undefined,
  right: CanvasInlineDecorations,
): CanvasInlineDecorations {
  return {
    before: [...(left?.before ?? []), ...(right.before ?? [])],
    after: [...(right.after ?? []), ...(left?.after ?? [])],
    empty: [...(left?.empty ?? []), ...(right.empty ?? [])],
  };
}

export function applyCanvasInlinePresentation(
  node: LexicalNode,
  initial: CanvasProjectionNode,
  sources: readonly CanvasInlinePresentationSource[],
): CanvasProjectionNode {
  let projection = initial;
  for (const source of sources) {
    const part = source.$read(node);
    if (part === undefined) continue;
    validateStyleKeys(
      part,
      ["decorations", "textStyle", "chromeStyle", "visibility"],
      "inline presentation",
      source.id,
      node.getKey(),
    );
    const decorations =
      part.decorations === undefined
        ? undefined
        : freezeInlineDecorations(part.decorations, source.id, node.getKey());
    const textStyle =
      part.textStyle === undefined
        ? undefined
        : freezeTextStyle(part.textStyle, source.id, node.getKey());
    const chromeStyle =
      part.chromeStyle === undefined
        ? undefined
        : freezeChromeStyle(part.chromeStyle, source.id, node.getKey());
    if (
      part.visibility !== undefined &&
      part.visibility !== "visible" &&
      part.visibility !== "hidden"
    )
      throw new TypeError(
        `Inline presentation ${source.id} visibility must be visible or hidden`,
      );
    const hidden = part.visibility === "hidden";
    switch (projection.kind) {
      case "text":
        projection = {
          ...projection,
          ...(hidden ? { visibility: "hidden" as const } : {}),
          ...(textStyle
            ? {
                paintStyle: {
                  ...projection.paintStyle,
                  ...textStyle,
                  ...(initial.kind === "text" ? initial.paintStyle : {}),
                  ...(projection.paintStyle?.textDecorations ||
                  textStyle.textDecorations
                    ? {
                        textDecorations: [
                          ...new Set([
                            ...(projection.paintStyle?.textDecorations ?? []),
                            ...(textStyle.textDecorations ?? []),
                          ]),
                        ],
                      }
                    : {}),
                },
              }
            : {}),
          ...(chromeStyle
            ? {
                chromeStyle: mergeChromeStyles(
                  projection.chromeStyle,
                  chromeStyle,
                ),
                ...(projection.chromeGeometry === undefined &&
                chromeStyle.textLineMarks !== undefined
                  ? { chromeGeometry: "tight" as const }
                  : {}),
              }
            : {}),
          ...(decorations
            ? {
                decorations: mergeDecorations(
                  projection.decorations,
                  decorations,
                ),
              }
            : {}),
        };
        break;
      case "atom":
        projection = {
          ...projection,
          ...(hidden ? { visibility: "hidden" as const } : {}),
          ...(textStyle
            ? { textStyle: { ...projection.textStyle, ...textStyle } }
            : {}),
          ...(chromeStyle
            ? {
                paintStyle: mergeChromeStyles(
                  projection.paintStyle,
                  chromeStyle,
                ),
              }
            : {}),
          ...(decorations
            ? {
                decorations: mergeDecorations(
                  projection.decorations,
                  decorations,
                ),
              }
            : {}),
        };
        break;
      case "inline":
        projection = {
          ...projection,
          ...(hidden ? { visibility: "hidden" as const } : {}),
          ...(textStyle
            ? {
                contentTextStyle: {
                  ...projection.contentTextStyle,
                  ...textStyle,
                },
              }
            : {}),
          ...(chromeStyle
            ? {
                contentPaintStyle: mergeChromeStyles(
                  projection.contentPaintStyle,
                  chromeStyle,
                ),
              }
            : {}),
          ...(decorations
            ? {
                decorations: mergeDecorations(
                  projection.decorations,
                  decorations,
                ),
              }
            : {}),
        };
        break;
      case "block":
        projection = {
          ...projection,
          ...(hidden ? { visibility: "hidden" as const } : {}),
          content: {
            ...projection.content,
            ...(textStyle
              ? {
                  contentTextStyle: {
                    ...projection.content?.contentTextStyle,
                    ...textStyle,
                  },
                }
              : {}),
            ...(chromeStyle
              ? {
                  contentPaintStyle: mergeChromeStyles(
                    projection.content?.contentPaintStyle,
                    chromeStyle,
                  ),
                }
              : {}),
            ...(decorations
              ? {
                  decorations: mergeDecorations(
                    projection.content?.decorations,
                    decorations,
                  ),
                }
              : {}),
          },
        };
        break;
      default:
        throw new TypeError(
          `Inline presentation ${source.id} requires an inline-capable projection`,
        );
    }
  }
  return projection;
}
