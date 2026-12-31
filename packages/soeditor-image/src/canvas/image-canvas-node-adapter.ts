import {
  defineCanvasNodeAdapter,
  type CanvasAtomInteractionStyle,
  type CanvasAtomResizeConfig,
  type CanvasAtomVisual,
  type CanvasInlineFocusSource,
} from "@soeditor/surface-canvas/extension";

import { IMAGE_RESIZE_HANDLES } from "../model/resize-handles.js";
import { imageFigure } from "../editing/selection-target.js";
import { ImageNode } from "../document/image-node.js";
import { RESIZE_IMAGE_COMMAND } from "../editing/commands.js";
import {
  imageAspectRatioBounds,
  type ImageDimensionPolicy,
} from "../model/image-dimension-policy.js";
import type { ImageRenderPlan } from "../presentation/render-plan.js";

export function createImageCanvasNodeAdapter(
  policy: ImageDimensionPolicy,
  renderPlan: ImageRenderPlan,
  canEdit: (node: ImageNode) => boolean = () => true,
  resizeEnabled: () => boolean = () => false,
  focusSource?: CanvasInlineFocusSource,
  canResize: (node: ImageNode) => boolean = canEdit,
) {
  const resize = Object.freeze({
    command: RESIZE_IMAGE_COMMAND,
    activation: "selection",
    minimumWidth: policy.minimumWidth,
    minimumHeight: policy.minimumHeight,
    maximumWidth: policy.maximumWidth,
    maximumHeight: policy.maximumHeight,
    handleSize: renderPlan.resize.handleSize,
    handleInset: 0,
    handles: IMAGE_RESIZE_HANDLES,
  }) satisfies CanvasAtomResizeConfig;
  const interactionStyle = Object.freeze({
    resizeOutlineColor: renderPlan.resize.outline,
    resizeHandleColor: renderPlan.resize.handle,
  }) satisfies CanvasAtomInteractionStyle;
  const surfacePaint = Object.freeze({
    kind: "solid" as const,
    color: renderPlan.image.surface,
  });
  const hoverBorderPaint = Object.freeze({
    kind: "solid" as const,
    color: renderPlan.image.hoverBorder,
  });
  const ratioResize = Object.freeze({ ...resize, preserveAspectRatio: true });
  const freeResize = Object.freeze({ ...resize, preserveAspectRatio: false });
  return defineCanvasNodeAdapter({
    id: "@soeditor/image/ImageNode",
    node: ImageNode,
    editing: "atomic",
    ...(focusSource === undefined ? {} : { focusSource }),
    getEditingMode(node) {
      return canEdit(node) ? "atomic" : "readonly";
    },
    project(node, context) {
      const definition = node.getProperties();
      const figure = imageFigure(node);
      let ancestor = node.getParent();
      while (ancestor !== null && ancestor.getDirection() === null)
        ancestor = ancestor.getParent();
      const logicalAnchor = figure?.getAlignment() ?? "start";
      const anchor =
        ancestor?.getDirection() !== "rtl" || logicalAnchor === "center"
          ? logicalAnchor
          : logicalAnchor === "start"
            ? "end"
            : "start";
      const borderWidth =
        definition.borderWidth ?? renderPlan.image.borderWidth;
      const borderColor = definition.borderColor ?? renderPlan.image.border;
      const borderRadius =
        definition.borderRadius ?? renderPlan.image.borderRadius;
      const paintStyle = Object.freeze({
        background: surfacePaint,
        ...(borderWidth > 0
          ? {
              border: Object.freeze({
                paint: Object.freeze({
                  kind: "solid" as const,
                  color: borderColor,
                }),
                width: borderWidth,
              }),
            }
          : {}),
        borderRadius,
      });
      const hoverBorderWidth = Math.max(1, borderWidth);
      const transientStyle = Object.freeze({
        hover: Object.freeze({
          border: Object.freeze({
            paint: hoverBorderPaint,
            width: hoverBorderWidth,
          }),
          borderRadius,
        }),
      });
      const visual = Object.freeze([
        Object.freeze({
          kind: "image",
          src: definition.src,
          alt: definition.alt,
          width: definition.width,
          height: definition.height,
          fit: definition.fit,
          paintStyle,
          transientStyle,
        }),
      ]) satisfies readonly CanvasAtomVisual[];
      return context.atom(node, {
        visual,
        ownerSelection: "whole",
        ...(definition.widthUnit === "percent" || figure !== null
          ? {
              relativeSize: Object.freeze({
                widthFraction: figure === null ? definition.width / 100 : 1,
                aspectRatio: definition.width / definition.height,
                ...(definition.widthUnit === "percent"
                  ? {
                      maximumWidthFraction:
                        figure === null ? 1 : 100 / definition.width,
                    }
                  : {}),
              }),
            }
          : {}),
        ...(!resizeEnabled() || !canResize(node)
          ? {}
          : !definition.preserveAspectRatio
            ? {
                resize: Object.freeze({
                  ...freeResize,
                  guard: JSON.stringify(node.getProperties()),
                  anchor,
                }),
              }
            : imageAspectRatioBounds(definition, policy) !== null
              ? {
                  resize: Object.freeze({
                    ...ratioResize,
                    guard: JSON.stringify(node.getProperties()),
                    anchor,
                  }),
                }
              : {}),
        interactionStyle,
      });
    },
  });
}
