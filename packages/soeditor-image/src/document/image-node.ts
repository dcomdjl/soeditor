import {
  $applyNodeReplacement,
  $getDocument,
  DecoratorNode,
  type DOMExportOutput,
  type EditorConfig,
  type LexicalNode,
  type LexicalUpdateJSON,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread,
} from "lexical";
import {
  applyImageDOMState,
  createImageDOM,
  IMAGE_BORDER_COLOR_DOM_ATTRIBUTE,
  IMAGE_BORDER_RADIUS_DOM_ATTRIBUTE,
  IMAGE_BORDER_WIDTH_DOM_ATTRIBUTE,
  IMAGE_FIT_DOM_ATTRIBUTE,
  IMAGE_HEIGHT_DOM_ATTRIBUTE,
  IMAGE_NATURAL_HEIGHT_DOM_ATTRIBUTE,
  IMAGE_NATURAL_WIDTH_DOM_ATTRIBUTE,
  IMAGE_PRESERVE_ASPECT_RATIO_DOM_ATTRIBUTE,
  IMAGE_WIDTH_DOM_ATTRIBUTE,
  IMAGE_WIDTH_UNIT_DOM_ATTRIBUTE,
} from "./image-dom.js";
import { setDomInlineCaretOwnerTarget } from "@soeditor/surface-dom/extension";
import { IMAGE_INLINE_CARET_POLICY_ID } from "./image-dom.js";
import { $isImageFigureNode } from "./image-figure-node.js";
import { snapshotExactDataRecord } from "../model/exact-data-record.js";
import {
  IMAGE_SERIALIZATION_VERSION,
  imageDefinitionFromProperties,
  imagePropertiesFromDefinition,
  imagePropertiesEqual,
  mergeImageProperties,
  normalizeImageDefinition,
  type ImageDefinition,
  type ImageProperties,
  type ImageNodeInput,
  type ImageNodePatch,
} from "../model/image-definition.js";

export type SerializedImageNode = Spread<
  ImageDefinition & {
    readonly type: "image";
    readonly version: typeof IMAGE_SERIALIZATION_VERSION;
  },
  SerializedLexicalNode
>;
const propertiesByDefinition = new WeakMap<ImageDefinition, ImageProperties>();

/** Pure inline image content. Block placement belongs to ImageFigureNode. */
export class ImageNode extends DecoratorNode<null> {
  __definition: ImageDefinition;
  $config() {
    return this.config("image", { extends: DecoratorNode });
  }
  static getType(): string {
    return "image";
  }
  static clone(node: ImageNode): ImageNode {
    return new ImageNode(node.getProperties(), node.getKey());
  }
  static importJSON(value: SerializedImageNode): ImageNode;
  static importJSON(
    value: SerializedLexicalNode & Record<string, unknown>,
  ): ImageNode;
  static importJSON(
    value:
      SerializedImageNode | (SerializedLexicalNode & Record<string, unknown>),
  ): ImageNode {
    const normalized = readSerialized(value, true);
    return $createImageNode(
      imagePropertiesFromDefinition(normalized.definition),
    ).updateFromJSON(normalized.serialized);
  }
  constructor(
    input: ImageNodeInput = { src: "about:blank", alt: "" },
    key?: NodeKey,
  ) {
    super(key);
    this.__definition = imageDefinitionFromProperties(input);
  }
  afterCloneFrom(previous: this): void {
    super.afterCloneFrom(previous);
    this.__definition = previous.__definition;
  }
  createDOM(config: EditorConfig): HTMLElement {
    const parent = this.getParent();
    return createImageDOM(
      config,
      this.getProperties(),
      this.getKey(),
      $isImageFigureNode(parent) ? parent.getKey() : this.getKey(),
    );
  }
  updateDOM(previous: ImageNode, dom: HTMLElement): false {
    if (previous.__definition !== this.__definition)
      applyImageDOMState(dom, this.getProperties());
    setDomInlineCaretOwnerTarget(
      dom,
      $isImageFigureNode(this.getParent())
        ? null
        : {
            policyId: IMAGE_INLINE_CARET_POLICY_ID,
            nodeKey: this.getKey(),
            instanceId: this.getKey(),
          },
    );
    return false;
  }
  exportDOM(): DOMExportOutput {
    const p = this.getProperties();
    const image = $getDocument().createElement("img");
    image.setAttribute("src", p.src);
    image.setAttribute("alt", p.alt);
    if (p.title !== undefined) image.setAttribute("title", p.title);
    if (p.widthUnit === "px") {
      image.width = Math.round(p.width);
      image.height = Math.round(p.height);
    }
    image.style.width = $isImageFigureNode(this.getParent())
      ? "100%"
      : `${p.width}${p.widthUnit === "percent" ? "%" : "px"}`;
    image.style.aspectRatio = String(p.width / p.height);
    image.style.height = "auto";
    image.style.objectFit = p.fit;
    image.setAttribute(IMAGE_WIDTH_DOM_ATTRIBUTE, String(p.width));
    image.setAttribute(IMAGE_HEIGHT_DOM_ATTRIBUTE, String(p.height));
    image.setAttribute(IMAGE_WIDTH_UNIT_DOM_ATTRIBUTE, p.widthUnit);
    image.setAttribute(IMAGE_FIT_DOM_ATTRIBUTE, p.fit);
    image.setAttribute(
      IMAGE_PRESERVE_ASPECT_RATIO_DOM_ATTRIBUTE,
      String(p.preserveAspectRatio),
    );
    if (p.naturalWidth !== undefined && p.naturalHeight !== undefined) {
      image.setAttribute(
        IMAGE_NATURAL_WIDTH_DOM_ATTRIBUTE,
        String(p.naturalWidth),
      );
      image.setAttribute(
        IMAGE_NATURAL_HEIGHT_DOM_ATTRIBUTE,
        String(p.naturalHeight),
      );
    }
    if (p.borderColor !== undefined) {
      image.setAttribute(IMAGE_BORDER_COLOR_DOM_ATTRIBUTE, p.borderColor);
      image.style.borderColor = p.borderColor;
    }
    if (p.borderWidth !== undefined) {
      image.setAttribute(
        IMAGE_BORDER_WIDTH_DOM_ATTRIBUTE,
        String(p.borderWidth),
      );
      image.style.borderWidth = `${p.borderWidth}px`;
      image.style.borderStyle = p.borderWidth > 0 ? "solid" : "none";
    }
    if (p.borderRadius !== undefined) {
      image.setAttribute(
        IMAGE_BORDER_RADIUS_DOM_ATTRIBUTE,
        String(p.borderRadius),
      );
      image.style.borderRadius = `${p.borderRadius}px`;
    }
    return { element: image };
  }
  exportJSON(): SerializedImageNode {
    return {
      ...super.exportJSON(),
      ...this.getDefinition(),
      type: "image",
      version: IMAGE_SERIALIZATION_VERSION,
    };
  }
  updateFromJSON(value: LexicalUpdateJSON<SerializedImageNode>): this {
    const normalized = readSerialized(value, false);
    const writable = super.updateFromJSON(normalized.serialized).getWritable();
    writable.__definition = normalized.definition;
    return writable;
  }
  decorate(): null {
    return null;
  }
  isInline(): true {
    return true;
  }
  getTextContent(): string {
    return this.getAltText();
  }
  getDefinition(): ImageDefinition {
    return this.getLatest().__definition;
  }
  getProperties(): ImageProperties {
    const definition = this.getDefinition();
    let properties = propertiesByDefinition.get(definition);
    if (properties === undefined) {
      properties = imagePropertiesFromDefinition(definition);
      propertiesByDefinition.set(definition, properties);
    }
    return properties;
  }
  getSrc(): string {
    return this.getDefinition().asset.src;
  }
  getAltText(): string {
    return this.getDefinition().asset.alt;
  }
  getWidth(): number {
    return this.getDefinition().frame.width;
  }
  getHeight(): number {
    return this.getDefinition().frame.height;
  }
  getNaturalWidth(): number | undefined {
    return this.getDefinition().asset.naturalWidth;
  }
  getNaturalHeight(): number | undefined {
    return this.getDefinition().asset.naturalHeight;
  }
  setProperties(input: ImageNodeInput): this {
    const definition = imageDefinitionFromProperties(input);
    if (
      imagePropertiesEqual(
        this.getProperties(),
        imagePropertiesFromDefinition(definition),
      )
    )
      return this.getLatest();
    const writable = this.getWritable();
    writable.__definition = definition;
    return writable;
  }
  patchProperties(patch: ImageNodePatch): this {
    return this.setProperties(
      mergeImageProperties(this.getProperties(), patch),
    );
  }
}
export function $createImageNode(input: ImageNodeInput): ImageNode {
  return $applyNodeReplacement(new ImageNode(input));
}
export function $isImageNode(
  node: LexicalNode | null | undefined,
): node is ImageNode {
  return node instanceof ImageNode;
}
function readSerialized(
  value: unknown,
  envelope: boolean,
): {
  definition: ImageDefinition;
  serialized: LexicalUpdateJSON<SerializedImageNode>;
} {
  if (typeof value !== "object" || value === null)
    throw new TypeError("Invalid image envelope");
  const keys = new Set(Object.getOwnPropertyNames(value));
  const serialized = snapshotExactDataRecord(value, "ImageNode envelope", keys);
  if (
    (envelope ||
      serialized.type !== undefined ||
      serialized.version !== undefined) &&
    (serialized.type !== "image" ||
      serialized.version !== IMAGE_SERIALIZATION_VERSION)
  )
    throw new TypeError(
      `ImageNode only accepts serialized version ${IMAGE_SERIALIZATION_VERSION}`,
    );
  for (const key of [
    "src",
    "alt",
    "title",
    "width",
    "height",
    "widthUnit",
    "fit",
    "preserveAspectRatio",
    "alignment",
    "textWrap",
  ])
    if (Object.hasOwn(serialized, key))
      throw new TypeError(
        `ImageNode envelope rejects flat product property ${key}`,
      );
  for (const property of ["asset", "frame"])
    if (!Object.hasOwn(serialized, property))
      throw new TypeError(
        `ImageNode serialized definition requires ${property}`,
      );
  const definition = normalizeImageDefinition({
    asset: serialized.asset,
    frame: serialized.frame,
  });
  return {
    definition,
    serialized: serialized as LexicalUpdateJSON<SerializedImageNode>,
  };
}
