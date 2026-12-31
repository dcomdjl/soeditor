import {
  $applyNodeReplacement,
  $create,
  $createParagraphNode,
  $createTextNode,
  $getDocument,
  ElementNode,
  type DOMExportOutput,
  type EditorConfig,
  type LexicalNode,
  type NodeKey,
  type SerializedElementNode,
  type SerializedLexicalNode,
  type LexicalUpdateJSON,
  type RangeSelection,
  type ElementDOMSlot,
} from "lexical";
import {
  setDomInlineCaretOwnerTarget,
  SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_PART_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_START_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_END_ATTRIBUTE,
} from "@soeditor/surface-dom/extension";
import { IMAGE_INLINE_CARET_POLICY_ID } from "./image-dom.js";
import { $isImageNode, type ImageNode } from "./image-node.js";
import {
  DEFAULT_IMAGE_WRAP_MARGIN,
  IMAGE_FIGURE_SERIALIZATION_VERSION,
  normalizeImageWrapMargin,
  type ImageAlignment,
  type ImageFigurePlacement,
} from "../model/image-definition.js";
import { snapshotExactDataRecord } from "../model/exact-data-record.js";

export interface SerializedImageFigureNode extends SerializedElementNode {
  readonly version: typeof IMAGE_FIGURE_SERIALIZATION_VERSION;
  readonly placement: ImageFigurePlacement;
  readonly wrapMargin: number;
  readonly captionVisible: boolean;
}

export class ImageFigureNode extends ElementNode {
  __placement: ImageFigurePlacement;
  __wrapMargin: number;
  __captionVisible: boolean;

  $config() {
    return this.config("image-figure", { extends: ElementNode });
  }
  static getType(): string {
    return "image-figure";
  }
  static clone(node: ImageFigureNode): ImageFigureNode {
    return new ImageFigureNode(
      node.__captionVisible,
      node.__placement,
      node.__wrapMargin,
      node.getKey(),
    );
  }
  constructor(
    captionVisible = true,
    placement: ImageFigurePlacement = "block",
    wrapMargin = DEFAULT_IMAGE_WRAP_MARGIN,
    key?: NodeKey,
  ) {
    super(key);
    if (typeof captionVisible !== "boolean")
      throw new TypeError("Invalid caption visibility");
    if (placement !== "block" && placement !== "wrap-text")
      throw new TypeError("Invalid figure placement");
    this.__captionVisible = captionVisible;
    this.__placement = placement;
    this.__wrapMargin = normalizeImageWrapMargin(wrapMargin);
  }
  static importJSON(value: SerializedImageFigureNode): ImageFigureNode;
  static importJSON(
    value: SerializedLexicalNode & Record<string, unknown>,
  ): ImageFigureNode;
  static importJSON(
    input:
      | SerializedImageFigureNode
      | (SerializedLexicalNode & Record<string, unknown>),
  ): ImageFigureNode {
    const value = readFigureJSON(input, true);
    return $createImageFigureNode().updateFromJSON(value);
  }
  updateFromJSON(value: LexicalUpdateJSON<SerializedImageFigureNode>): this {
    const snapshot = readFigureJSON(value, false);
    const node = super.updateFromJSON(snapshot);
    const writable = node.getWritable();
    writable.__captionVisible = snapshot.captionVisible;
    writable.__placement = snapshot.placement;
    writable.__wrapMargin = snapshot.wrapMargin;
    if (
      writable.__placement === "wrap-text" &&
      writable.getFormatType() === "center"
    ) {
      writable.setFormat("start");
    }
    return writable;
  }
  exportJSON(): SerializedImageFigureNode {
    return {
      ...super.exportJSON(),
      type: "image-figure",
      version: IMAGE_FIGURE_SERIALIZATION_VERSION,
      placement: this.getPlacement(),
      wrapMargin: this.getWrapMargin(),
      captionVisible: this.isCaptionVisible(),
    };
  }
  createDOM(_config: EditorConfig): HTMLElement {
    const dom = $getDocument().createElement("figure");
    this.applyDOM(dom);
    return dom;
  }
  updateDOM(_previous: this, dom: HTMLElement): false {
    this.applyDOM(dom);
    return false;
  }
  private applyDOM(dom: HTMLElement): void {
    dom.className = "soeditor-image-figure";
    setDomInlineCaretOwnerTarget(dom, {
      policyId: IMAGE_INLINE_CARET_POLICY_ID,
      nodeKey: this.getKey(),
      instanceId: this.getKey(),
    });
    const direction = this.getDirection();
    if (direction === null) dom.removeAttribute("dir");
    else dom.dir = direction;
    const placement = this.getPlacement();
    dom.dataset.imagePlacement = placement;
    dom.dataset.imageAlignment = this.getAlignment();
    dom.dataset.imageCaptionVisible = String(this.isCaptionVisible());
    if (placement === "wrap-text") {
      dom.style.setProperty(
        "--soeditor-image-wrap-margin",
        `${this.getWrapMargin()}px`,
      );
    } else {
      dom.style.removeProperty("--soeditor-image-wrap-margin");
    }
    const image = this.getImage();
    if (image !== null) {
      const frame = image.getDefinition().frame;
      dom.style.width = `${frame.width}${frame.widthUnit === "percent" ? "%" : "px"}`;
    }
  }
  exportDOM(): DOMExportOutput {
    const dom = $getDocument().createElement("figure");
    this.applyDOM(dom);
    dom.setAttribute("data-soeditor-image-figure", "");
    const placement = this.getPlacement();
    const wrapMargin = this.getWrapMargin();
    dom.setAttribute("data-image-placement", placement);
    dom.setAttribute("data-image-wrap-margin", String(wrapMargin));
    // HTML must carry placement without depending on the editor stylesheet.
    const alignment = this.getAlignment();
    let ancestor: ElementNode | null = this;
    while (ancestor !== null && ancestor.getDirection() === null)
      ancestor = ancestor.getParent();
    const isRtl = ancestor?.getDirection() === "rtl";
    const physicalEnd = isRtl ? "left" : "right";
    const physicalStart = isRtl ? "right" : "left";
    dom.style.margin = "0";
    if (placement === "wrap-text") {
      const floatSide = alignment === "end" ? physicalEnd : physicalStart;
      dom.style.float = floatSide;
      if (floatSide === "left") {
        dom.style.marginRight = `${wrapMargin}px`;
      } else {
        dom.style.marginLeft = `${wrapMargin}px`;
      }
      dom.style.marginTop = "8px";
      dom.style.marginBottom = "8px";
    } else {
      dom.style.marginLeft =
        alignment === "center" ||
        (alignment === "end" && physicalEnd === "right") ||
        (alignment === "start" && physicalEnd === "left")
          ? "auto"
          : "0";
      dom.style.marginRight =
        alignment === "center" ||
        (alignment === "end" && physicalEnd === "left") ||
        (alignment === "start" && physicalEnd === "right")
          ? "auto"
          : "0";
    }
    return { element: dom };
  }
  getImage(): ImageNode | null {
    const child = this.getFirstChild();
    return $isImageNode(child) ? child : null;
  }
  getPlacement(): ImageFigurePlacement {
    return this.getLatest().__placement;
  }
  setPlacement(placement: ImageFigurePlacement): this {
    if (placement !== "block" && placement !== "wrap-text")
      throw new TypeError("Invalid figure placement");
    const writable = this.getWritable();
    writable.__placement = placement;
    if (placement === "wrap-text" && writable.getAlignment() === "center") {
      writable.setFormat("start");
    }
    return writable;
  }
  getWrapMargin(): number {
    return this.getLatest().__wrapMargin;
  }
  setWrapMargin(margin: number): this {
    const normalized = normalizeImageWrapMargin(margin);
    const writable = this.getWritable();
    writable.__wrapMargin = normalized;
    return writable;
  }
  getAlignment(): ImageAlignment {
    const format = this.getFormatType();
    if (this.getPlacement() === "wrap-text") {
      return format === "end" ? "end" : "start";
    }
    return format === "start" || format === "end" ? format : "center";
  }
  setAlignment(alignment: ImageAlignment): this {
    if (!["start", "center", "end"].includes(alignment))
      throw new TypeError("Invalid figure alignment");
    if (this.getPlacement() === "wrap-text" && alignment === "center") {
      throw new TypeError(
        "Wrapped image figure only accepts start or end alignment",
      );
    }
    return this.setFormat(alignment);
  }
  isCaptionVisible(): boolean {
    return this.getLatest().__captionVisible;
  }
  setCaptionVisible(visible: boolean): this {
    if (typeof visible !== "boolean")
      throw new TypeError("Invalid caption visibility");
    this.getWritable().__captionVisible = visible;
    return this;
  }
  canBeEmpty(): false {
    return false;
  }
}

export class ImageCaptionNode extends ElementNode {
  $config() {
    return this.config("image-caption", { extends: ElementNode });
  }
  static getType(): string {
    return "image-caption";
  }
  static clone(node: ImageCaptionNode): ImageCaptionNode {
    return new ImageCaptionNode(node.getKey());
  }
  constructor(key?: NodeKey) {
    super(key);
  }
  static importJSON(value: SerializedElementNode): ImageCaptionNode {
    return $create(ImageCaptionNode).updateFromJSON(
      readElementJSON(value, "image-caption", 1, true) as SerializedElementNode,
    );
  }
  updateFromJSON(value: LexicalUpdateJSON<SerializedElementNode>): this {
    return super.updateFromJSON(
      readElementJSON(
        value,
        "image-caption",
        1,
        false,
      ) as LexicalUpdateJSON<SerializedElementNode>,
    );
  }
  createDOM(_config: EditorConfig): HTMLElement {
    const dom = $getDocument().createElement("figcaption");
    dom.className = "soeditor-image-caption";
    this.applyDOM(dom);
    const content = $getDocument().createElement("span");
    content.setAttribute(SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE, "");
    content.setAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE, "caption");
    content.setAttribute(
      SOEDITOR_INLINE_CARET_START_ATTRIBUTE,
      "content-first",
    );
    content.setAttribute(SOEDITOR_INLINE_CARET_END_ATTRIBUTE, "content-last");
    const placeholder = $getDocument().createElement("br");
    placeholder.dataset.imageCaptionPlaceholder = "";
    placeholder.hidden = this.getTextContentSize() !== 0;
    content.append(placeholder);
    dom.append(content);
    setDomInlineCaretOwnerTarget(dom, {
      policyId: "@soeditor/image/caption-owner",
      nodeKey: this.getKey(),
      instanceId: this.getKey(),
    });
    return dom;
  }
  updateDOM(_previous: this, dom: HTMLElement): false {
    this.applyDOM(dom);
    return false;
  }
  private applyDOM(dom: HTMLElement): void {
    dom.style.textAlign = this.getFormatType() || "center";
    const direction = this.getDirection();
    if (direction === null) dom.removeAttribute("dir");
    else dom.dir = direction;
    const placeholder = dom.querySelector<HTMLElement>(
      "[data-image-caption-placeholder]",
    );
    if (placeholder !== null)
      placeholder.hidden = this.getTextContentSize() !== 0;
  }
  getDOMSlot(dom: HTMLElement): ElementDOMSlot<HTMLElement> {
    const content = dom.querySelector<HTMLElement>(
      `:scope > [${SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE}]`,
    );
    if (content === null)
      throw new Error("Image caption DOM is missing its text content");
    const placeholder = content.querySelector<HTMLElement>(
      ":scope > [data-image-caption-placeholder]",
    );
    if (placeholder === null)
      throw new Error(
        "Image caption DOM is missing its native empty caret placeholder",
      );
    return super.getDOMSlot(dom).withElement(content).withBefore(placeholder);
  }
  exportDOM(): DOMExportOutput {
    const dom = $getDocument().createElement("figcaption");
    this.applyDOM(dom);
    const figure = this.getParent();
    if ($isImageFigureNode(figure) && !figure.isCaptionVisible())
      dom.hidden = true;
    dom.dataset.imageCaptionAlignment = this.getFormatType();
    return { element: dom };
  }
  collapseAtStart(_selection: RangeSelection): true {
    // A caption is a bounded text block; merging it with the image would break figure structure.
    return true;
  }
  insertNewAfter(
    _selection: RangeSelection,
    restoreSelection = true,
  ): ElementNode {
    const paragraph = $createParagraphNode();
    const figure = this.getParentOrThrow();
    figure.insertAfter(paragraph);
    if (restoreSelection) paragraph.selectStart();
    return paragraph;
  }
}

export function $createImageFigureNode(
  alignment: ImageAlignment = "center",
  placement: ImageFigurePlacement = "block",
  wrapMargin: number = DEFAULT_IMAGE_WRAP_MARGIN,
): ImageFigureNode {
  const effectiveAlignment: ImageAlignment =
    placement === "wrap-text" && alignment === "center" ? "start" : alignment;
  return $applyNodeReplacement(
    new ImageFigureNode(true, placement, wrapMargin),
  ).setAlignment(effectiveAlignment);
}
export function $isImageFigureNode(
  node: LexicalNode | null | undefined,
): node is ImageFigureNode {
  return node instanceof ImageFigureNode;
}
export function $createImageCaptionNode(): ImageCaptionNode {
  // Keep a real source point for an empty bounded text owner; Lexical must not normalize it away.
  return $create(ImageCaptionNode).append(
    $createTextNode("").toggleUnmergeable(),
  );
}
export function $isImageCaptionNode(
  node: LexicalNode | null | undefined,
): node is ImageCaptionNode {
  return node instanceof ImageCaptionNode;
}

function readElementJSON(
  value: unknown,
  type: string,
  version: number,
  requireEnvelope: boolean,
): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null)
    throw new TypeError(`Invalid ${type} protocol`);
  const snapshot = snapshotExactDataRecord(
    value,
    type,
    new Set(Object.getOwnPropertyNames(value)),
  );
  if (
    (requireEnvelope ||
      snapshot.type !== undefined ||
      snapshot.version !== undefined) &&
    (snapshot.type !== type || snapshot.version !== version)
  )
    throw new TypeError(`Invalid ${type} protocol`);
  return snapshot;
}

function readFigureJSON(
  value: unknown,
  requireEnvelope: boolean,
): SerializedImageFigureNode {
  const snapshot = readElementJSON(
    value,
    "image-figure",
    IMAGE_FIGURE_SERIALIZATION_VERSION,
    requireEnvelope,
  );
  if (
    typeof snapshot.captionVisible !== "boolean" ||
    (snapshot.placement !== "block" && snapshot.placement !== "wrap-text") ||
    !["start", "center", "end", ""].includes(snapshot.format as string)
  )
    throw new TypeError("Invalid image figure protocol");
  normalizeImageWrapMargin(snapshot.wrapMargin);
  if (snapshot.placement === "wrap-text" && snapshot.format === "center") {
    throw new TypeError(
      "Wrapped image figure protocol rejects center alignment",
    );
  }
  if (requireEnvelope || snapshot.children !== undefined) {
    const children = snapshot.children;
    if (!Array.isArray(children) || children.length < 1 || children.length > 2)
      throw new TypeError("Figure requires one image and an optional caption");
    const types = children.map((child) => readElementType(child));
    if (
      types[0] !== "image" ||
      (types.length === 2 && types[1] !== "image-caption")
    )
      throw new TypeError("Figure requires one image and an optional caption");
  }
  return snapshot as unknown as SerializedImageFigureNode;
}

function readElementType(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return null;
  return snapshotExactDataRecord(
    value,
    "Image figure child",
    new Set(Object.getOwnPropertyNames(value)),
  ).type;
}
