import { $getDocument, type EditorConfig, type NodeKey } from "lexical";
import { setDomInlineCaretOwnerTarget } from "@soeditor/surface-dom/extension";
import type { ImageProperties } from "../model/image-definition.js";

export const SOEDITOR_IMAGE_DOM_CLASS_NAME = "soeditor-image";
export const IMAGE_DOM_ATTRIBUTE = "data-soeditor-image";
export const IMAGE_CONTENT_DOM_ATTRIBUTE = "data-soeditor-image-content";
export const IMAGE_FIT_DOM_ATTRIBUTE = "data-soeditor-image-fit";
export const IMAGE_WIDTH_DOM_ATTRIBUTE = "data-soeditor-image-width";
export const IMAGE_HEIGHT_DOM_ATTRIBUTE = "data-soeditor-image-height";
export const IMAGE_WIDTH_UNIT_DOM_ATTRIBUTE = "data-soeditor-image-width-unit";
export const IMAGE_PRESERVE_ASPECT_RATIO_DOM_ATTRIBUTE =
  "data-soeditor-image-preserve-aspect-ratio";
export const IMAGE_NATURAL_WIDTH_DOM_ATTRIBUTE =
  "data-soeditor-image-natural-width";
export const IMAGE_NATURAL_HEIGHT_DOM_ATTRIBUTE =
  "data-soeditor-image-natural-height";
export const IMAGE_BORDER_COLOR_DOM_ATTRIBUTE =
  "data-soeditor-image-border-color";
export const IMAGE_BORDER_WIDTH_DOM_ATTRIBUTE =
  "data-soeditor-image-border-width";
export const IMAGE_BORDER_RADIUS_DOM_ATTRIBUTE =
  "data-soeditor-image-border-radius";
export const IMAGE_INLINE_CARET_POLICY_ID = "@soeditor/image/inline-owner";

export function createImageDOM(
  config: EditorConfig,
  properties: ImageProperties,
  key: NodeKey,
  selectionOwnerKey: NodeKey = key,
): HTMLElement {
  const doc = $getDocument();
  const element = doc.createElement("span");
  element.classList.add(SOEDITOR_IMAGE_DOM_CLASS_NAME);
  if (typeof config.theme.image === "string")
    element.classList.add(...config.theme.image.split(/\s+/u).filter(Boolean));
  element.setAttribute(IMAGE_DOM_ATTRIBUTE, "");
  element.setAttribute("contenteditable", "false");
  const img = doc.createElement("img");
  img.setAttribute(IMAGE_CONTENT_DOM_ATTRIBUTE, "");
  img.decoding = "async";
  img.draggable = false;
  element.append(img);
  applyImageDOMState(element, properties);
  setDomInlineCaretOwnerTarget(
    element,
    selectionOwnerKey === key
      ? {
          policyId: IMAGE_INLINE_CARET_POLICY_ID,
          nodeKey: key,
          instanceId: key,
        }
      : null,
  );
  return element;
}

export function applyImageDOMState(
  element: HTMLElement,
  p: ImageProperties,
): void {
  const img = imageDOMContentElement(element);
  if (img.getAttribute("src") !== p.src) img.setAttribute("src", p.src);
  img.setAttribute("alt", p.alt);
  if (p.title === undefined) {
    img.removeAttribute("title");
    element.removeAttribute("title");
  } else {
    img.setAttribute("title", p.title);
    element.setAttribute("title", p.title);
  }
  if (p.widthUnit === "px") {
    img.width = Math.round(p.width);
    img.height = Math.round(p.height);
  } else {
    img.removeAttribute("width");
    img.removeAttribute("height");
  }
  img.style.objectFit = p.fit;
  element.setAttribute(IMAGE_WIDTH_UNIT_DOM_ATTRIBUTE, p.widthUnit);
  element.setAttribute(IMAGE_FIT_DOM_ATTRIBUTE, p.fit);
  if (p.borderColor === undefined) {
    element.style.removeProperty("--soeditor-image-item-border");
  } else {
    element.style.setProperty("--soeditor-image-item-border", p.borderColor);
  }
  if (p.borderWidth === undefined) {
    element.style.removeProperty("--soeditor-image-item-border-width");
  } else {
    element.style.setProperty(
      "--soeditor-image-item-border-width",
      `${p.borderWidth}px`,
    );
  }
  if (p.borderRadius === undefined) {
    element.style.removeProperty("--soeditor-image-item-radius");
  } else {
    element.style.setProperty(
      "--soeditor-image-item-radius",
      `${p.borderRadius}px`,
    );
  }
  applyImageDOMPreview(element, p.width, p.height, p.widthUnit);
}

export function applyImageDOMPreview(
  element: HTMLElement,
  width: number,
  height: number,
  unit: "px" | "percent" = "px",
): void {
  element.style.setProperty(
    "--soeditor-image-width",
    `${width}${unit === "percent" ? "%" : "px"}`,
  );
  element.style.setProperty("--soeditor-image-ratio", String(width / height));
}

export function imageDOMElement(
  target: EventTarget | null,
): HTMLElement | null {
  const element = target as Element | null;
  return typeof element?.closest === "function"
    ? element.closest<HTMLElement>(`[${IMAGE_DOM_ATTRIBUTE}]`)
    : null;
}

export function imageDOMContentElement(element: HTMLElement): HTMLImageElement {
  const img = element.querySelector<HTMLImageElement>(
    `:scope > [${IMAGE_CONTENT_DOM_ATTRIBUTE}]`,
  );
  if (img === null) throw new Error("ImageNode DOM is missing its content");
  return img;
}
