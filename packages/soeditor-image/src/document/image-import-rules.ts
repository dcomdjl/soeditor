import { defineImportRule, sel } from "@lexical/html";
import { $createParagraphNode } from "lexical";
import {
  IMAGE_BORDER_COLOR_DOM_ATTRIBUTE,
  IMAGE_BORDER_RADIUS_DOM_ATTRIBUTE,
  IMAGE_BORDER_WIDTH_DOM_ATTRIBUTE,
  IMAGE_FIT_DOM_ATTRIBUTE,
  IMAGE_HEIGHT_DOM_ATTRIBUTE,
  IMAGE_NATURAL_HEIGHT_DOM_ATTRIBUTE,
  IMAGE_NATURAL_WIDTH_DOM_ATTRIBUTE,
  IMAGE_WIDTH_DOM_ATTRIBUTE,
  IMAGE_WIDTH_UNIT_DOM_ATTRIBUTE,
  IMAGE_PRESERVE_ASPECT_RATIO_DOM_ATTRIBUTE,
} from "./image-dom.js";
import { imageInputFromDOM } from "./image-dom-import.js";
import { $createImageNode, $isImageNode } from "./image-node.js";
import {
  $createImageFigureNode,
  $createImageCaptionNode,
  $isImageCaptionNode,
} from "./image-figure-node.js";
import {
  DEFAULT_IMAGE_WRAP_MARGIN,
  MAX_IMAGE_WRAP_MARGIN,
  type ImageFigurePlacement,
} from "../model/image-definition.js";

const image = defineImportRule({
  name: "@soeditor/image/img",
  match: sel.tag("img"),
  $import: (_ctx, element) => {
    const p = imageInputFromDOM(element);
    return p === null ? [] : [$createImageNode(p)];
  },
});

const caption = defineImportRule({
  name: "@soeditor/image/figcaption",
  match: sel.tag("figcaption"),
  $import: (ctx, element) => {
    const children = ctx.$importChildren(element);
    const node =
      element.parentElement?.tagName.toLowerCase() === "figure"
        ? $createImageCaptionNode()
        : $createParagraphNode();
    const alignment =
      element.getAttribute("data-image-caption-alignment") ??
      (element as HTMLElement).style.textAlign;
    if (
      ["left", "right", "center", "justify", "start", "end"].includes(alignment)
    )
      node.setFormat(alignment as import("lexical").ElementFormatType);
    const direction = element.getAttribute("dir");
    if (direction === "rtl" || direction === "ltr")
      node.setDirection(direction);
    return [children.length === 0 ? node : node.clear().append(...children)];
  },
});

const figure = defineImportRule({
  name: "@soeditor/image/figure",
  match: sel.tag("figure"),
  $import: (ctx, element) => {
    const children = ctx.$importChildren(element);
    if (
      children.filter($isImageNode).length !== 1 ||
      children.some(
        (node) => !$isImageNode(node) && !$isImageCaptionNode(node),
      ) ||
      children.filter($isImageCaptionNode).length > 1
    )
      return children.map((child) =>
        $isImageCaptionNode(child)
          ? $createParagraphNode().append(...child.getChildren())
          : child,
      );
    const placementAttr = element.getAttribute("data-image-placement");
    const placement: ImageFigurePlacement =
      placementAttr === "wrap-text" ? "wrap-text" : "block";
    const marginAttr = element.getAttribute("data-image-wrap-margin");
    const parsedMargin =
      marginAttr !== null && /^\d+(?:\.\d+)?$/u.test(marginAttr.trim())
        ? Number(marginAttr.trim())
        : DEFAULT_IMAGE_WRAP_MARGIN;
    const wrapMargin =
      Number.isFinite(parsedMargin) &&
      parsedMargin >= 0 &&
      parsedMargin <= MAX_IMAGE_WRAP_MARGIN
        ? parsedMargin
        : DEFAULT_IMAGE_WRAP_MARGIN;
    const alignmentAttr =
      element.getAttribute("data-image-alignment") ?? "center";
    const alignment =
      alignmentAttr === "start" || alignmentAttr === "end"
        ? alignmentAttr
        : placement === "wrap-text"
          ? "start"
          : "center";
    const node = $createImageFigureNode(alignment, placement, wrapMargin);
    node.setCaptionVisible(
      element.getAttribute("data-image-caption-visible") !== "false",
    );
    const direction = element.getAttribute("dir");
    if (direction === "rtl" || direction === "ltr")
      node.setDirection(direction);
    return [
      node.append(
        ...children.filter($isImageNode),
        ...children.filter($isImageCaptionNode),
      ),
    ];
  },
});

export const ImageImportRules = Object.freeze([figure, caption, image]);

/** A host sanitizer can opt into image document metadata without allowing all data attributes. */
export const IMAGE_HTML_IMPORT_ATTRIBUTES = Object.freeze({
  img: Object.freeze([
    "alt",
    "height",
    "src",
    "title",
    "width",
    IMAGE_WIDTH_DOM_ATTRIBUTE,
    IMAGE_HEIGHT_DOM_ATTRIBUTE,
    IMAGE_WIDTH_UNIT_DOM_ATTRIBUTE,
    IMAGE_FIT_DOM_ATTRIBUTE,
    IMAGE_PRESERVE_ASPECT_RATIO_DOM_ATTRIBUTE,
    IMAGE_NATURAL_WIDTH_DOM_ATTRIBUTE,
    IMAGE_NATURAL_HEIGHT_DOM_ATTRIBUTE,
    IMAGE_BORDER_COLOR_DOM_ATTRIBUTE,
    IMAGE_BORDER_WIDTH_DOM_ATTRIBUTE,
    IMAGE_BORDER_RADIUS_DOM_ATTRIBUTE,
  ]),
  figure: Object.freeze([
    "dir",
    "data-soeditor-image-figure",
    "data-image-placement",
    "data-image-wrap-margin",
    "data-image-alignment",
    "data-image-caption-visible",
  ]),
  figcaption: Object.freeze(["dir", "hidden", "data-image-caption-alignment"]),
});
