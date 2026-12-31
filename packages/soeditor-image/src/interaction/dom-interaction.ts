import type { LexicalEditor } from "lexical";
import { registerDomAtomResizeInteraction } from "@soeditor/surface-dom/extension";
import { imageDOMContentElement } from "../document/image-dom.js";
import { $selectedImage, imageFigure } from "../editing/selection-target.js";
import { isImageEditingAllowed } from "../editing/editing-policy.js";
import { RESIZE_IMAGE_COMMAND } from "../editing/commands.js";
import {
  imageAspectRatioBounds,
  type ImageDimensionPolicy,
} from "../model/image-dimension-policy.js";
import { publishImageResize } from "./resize-state.js";
const registeredEditors = new WeakSet<LexicalEditor>();
export interface ImageDOMResizeOptions {
  readonly overlayRoot?: (root: HTMLElement) => HTMLElement | null;
  readonly visual?: {
    readonly outline: string;
    readonly handle: string;
    readonly handleSize: number;
  };
}
export function registerImageDOMInteraction(
  editor: LexicalEditor,
  policy: ImageDimensionPolicy,
  options: ImageDOMResizeOptions = {},
): () => void {
  if (registeredEditors.has(editor))
    throw new Error("Image DOM interaction is already registered");
  registeredEditors.add(editor);
  try {
    const release = registerDomAtomResizeInteraction(editor, {
      overlayRoot: (root) =>
        options.overlayRoot === undefined
          ? root.parentElement
          : options.overlayRoot(root),
      resolve(root) {
        const node = $selectedImage();
        if (
          node === null ||
          !node.isAttached() ||
          !isImageEditingAllowed(editor, node, "resize")
        )
          return null;
        const properties = node.getProperties();
        if (
          properties.preserveAspectRatio &&
          imageAspectRatioBounds(properties, policy) === null
        )
          return null;
        const element = editor.getElementByKey(node.getKey());
        if (element === null || !root.contains(element)) return null;
        const content = imageDOMContentElement(element);
        const figure = imageFigure(node);
        const logical = figure?.getAlignment() ?? "start";
        let ancestor = node.getParent();
        while (ancestor !== null && ancestor.getDirection() === null)
          ancestor = ancestor.getParent();
        const anchor =
          ancestor?.getDirection() !== "rtl" || logical === "center"
            ? logical
            : logical === "start"
              ? "end"
              : "start";
        let maximumInlineSize: number | undefined;
        if (properties.widthUnit === "percent") {
          let parent = figure?.getParent() ?? node.getParent();
          while (parent !== null && parent.isInline())
            parent = parent.getParent();
          const parentElement =
            parent === null ? root : editor.getElementByKey(parent.getKey());
          if (parentElement !== null) {
            const scale = root.getBoundingClientRect().width / root.offsetWidth;
            const style =
              root.ownerDocument.defaultView!.getComputedStyle(parentElement);
            maximumInlineSize =
              parentElement.getBoundingClientRect().width / scale -
              Number.parseFloat(style.paddingLeft) -
              Number.parseFloat(style.paddingRight) -
              Number.parseFloat(style.borderLeftWidth) -
              Number.parseFloat(style.borderRightWidth);
          }
        }
        return {
          key: node.getKey(),
          element,
          content,
          authoredWidth: properties.width,
          authoredHeight: properties.height,
          relative: properties.widthUnit === "percent",
          ...(maximumInlineSize === undefined ? {} : { maximumInlineSize }),
          guard: JSON.stringify(properties),
          limits: {
            ...policy,
            preserveAspectRatio: properties.preserveAspectRatio,
          },
          anchor,
          image: { src: properties.src, fit: properties.fit },
          visual: options.visual ?? {
            outline: "#2563eb",
            handle: "#fff",
            handleSize: 10,
          },
        };
      },
      onActivity: (key) => publishImageResize(editor, key),
      commit: (payload) =>
        editor.dispatchCommand(RESIZE_IMAGE_COMMAND, payload),
    });
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      try {
        release();
      } finally {
        registeredEditors.delete(editor);
      }
    };
  } catch (error) {
    registeredEditors.delete(editor);
    throw error;
  }
}
