import { $getSelection, $isNodeSelection, type LexicalNode } from "lexical";
import { $isImageNode, type ImageNode } from "../document/image-node.js";
import {
  $isImageFigureNode,
  type ImageFigureNode,
} from "../document/image-figure-node.js";
import {
  DEFAULT_IMAGE_WRAP_MARGIN,
  type ImageAlignment,
  type ImageLayout,
} from "../model/image-definition.js";

export function imageForNode(
  node: LexicalNode | null | undefined,
): ImageNode | null {
  return $isImageNode(node)
    ? node
    : $isImageFigureNode(node)
      ? node.getImage()
      : null;
}

export function $selectedImage(): ImageNode | null {
  const selection = $getSelection();
  if (!$isNodeSelection(selection)) return null;
  const nodes = selection.getNodes();
  return nodes.length === 1 ? imageForNode(nodes[0]) : null;
}

export function imageFigure(image: ImageNode): ImageFigureNode | null {
  const parent = image.getParent();
  return $isImageFigureNode(parent) ? parent : null;
}

export function imageSelectionKey(image: ImageNode): string {
  return imageFigure(image)?.getKey() ?? image.getKey();
}

export function imageLayoutFromNode(image: ImageNode): ImageLayout {
  const figure = imageFigure(image);
  return figure === null ? "inline" : figure.getPlacement();
}

export function imageWrapMargin(image: ImageNode): number {
  return imageFigure(image)?.getWrapMargin() ?? DEFAULT_IMAGE_WRAP_MARGIN;
}

export function imageAlignment(image: ImageNode): ImageAlignment {
  const figure = imageFigure(image);
  if (figure !== null) return figure.getAlignment();
  let block = image.getParent();
  while (block !== null && block.isInline()) block = block.getParent();
  const format = block?.getFormatType() ?? "";
  if (format === "center" || format === "start" || format === "end")
    return format;
  if (format === "" || format === "justify") return "start";
  let ancestor = block;
  while (ancestor !== null && ancestor.getDirection() === null)
    ancestor = ancestor.getParent();
  return format === "right"
    ? ancestor?.getDirection() === "rtl"
      ? "start"
      : "end"
    : ancestor?.getDirection() === "rtl"
      ? "end"
      : "start";
}

export function imagePhysicalAlignment(
  image: ImageNode,
  alignment: ImageAlignment,
): "left" | "center" | "right" {
  if (alignment === "center") return "center";
  let ancestor = image.getParent();
  while (ancestor !== null && ancestor.getDirection() === null)
    ancestor = ancestor.getParent();
  return (alignment === "start") === (ancestor?.getDirection() !== "rtl")
    ? "left"
    : "right";
}
