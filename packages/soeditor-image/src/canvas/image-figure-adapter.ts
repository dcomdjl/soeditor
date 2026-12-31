import type { ImageRenderPlan } from "../presentation/render-plan.js";
import { defineCanvasNodeAdapter } from "@soeditor/surface-canvas/extension";
import {
  ImageFigureNode,
  ImageCaptionNode,
  $isImageFigureNode,
} from "../document/image-figure-node.js";

export const createImageFigureAdapter = (
  plan: ImageRenderPlan,
  canEdit: (node: ImageFigureNode) => boolean = () => true,
) =>
  defineCanvasNodeAdapter({
    id: "@soeditor/image/Figure",
    node: ImageFigureNode,
    editing: "children",
    getEditingMode(node) {
      return canEdit(node) ? "children" : "readonly";
    },
    project(node, context) {
      const image = node.getImage();
      if (image === null) throw new TypeError("Figure has no image");
      const frame = image.getDefinition().frame;
      let ancestor: import("lexical").ElementNode | null = node;
      while (ancestor !== null && ancestor.getDirection() === null)
        ancestor = ancestor.getParent();
      const placement = node.getPlacement();
      const alignment = node.getAlignment();
      return context.blockContainer(node, {
        boxStyle: {
          margin: {
            top: plan.layout.figureMargin,
            bottom: plan.layout.figureMargin,
            left: 0,
            right: 0,
          },
        },
        ...(frame.widthUnit === "percent"
          ? { widthFraction: frame.width / 100 }
          : { width: frame.width }),
        alignment,
        direction: ancestor?.getDirection() === "rtl" ? "rtl" : "ltr",
        ...(placement === "wrap-text"
          ? {
              float: Object.freeze({
                side: alignment === "end" ? "end" : "start",
                gap: node.getWrapMargin(),
              }),
            }
          : {}),
        children: context.projectChildren(node),
      });
    },
  });

export const createImageCaptionAdapter = (
  plan: ImageRenderPlan,
  canEdit: (node: ImageCaptionNode) => boolean,
) =>
  defineCanvasNodeAdapter({
    id: "@soeditor/image/Caption",
    node: ImageCaptionNode,
    editing: "text",
    getEditingMode(node) {
      return canEdit(node) ? "text" : "readonly";
    },
    project(node, context) {
      const parent = node.getParent();
      let ancestor: import("lexical").ElementNode | null = node;
      while (ancestor !== null && ancestor.getDirection() === null)
        ancestor = ancestor.getParent();
      return context.block(node, {
        children: context.projectChildren(node),
        content: {
          contentNavigation: "text",
          compositionScope: "owner",
          contentCaret: "prefer-inside",
        },
        paragraphStyle: {
          textAlign: node.getFormatType() || "center",
          textDirection: ancestor?.getDirection() === "rtl" ? "rtl" : "ltr",
        },
        boxStyle: {
          margin: { top: plan.layout.captionGap, bottom: 0, left: 0, right: 0 },
        },
        visibility:
          $isImageFigureNode(parent) && !parent.isCaptionVisible()
            ? "hidden"
            : "visible",
      });
    },
  });
