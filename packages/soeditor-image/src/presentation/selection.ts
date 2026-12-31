import {
  $getSelection,
  $isNodeSelection,
  mergeRegister,
  type LexicalEditor,
} from "lexical";
import type { CanvasInlineFocusSource } from "@soeditor/surface-canvas/extension";
import { imageForNode } from "../editing/selection-target.js";
import { isImageEditingAllowed } from "../editing/editing-policy.js";
import {
  imageAspectRatioBounds,
  type ImageDimensionPolicy,
} from "../model/image-dimension-policy.js";
import { subscribeImageResize } from "../interaction/resize-state.js";
import type { ImageRenderPlan } from "./render-plan.js";

/** Selection remains in Lexical; DOM attributes and Canvas focus are disposable views. */
export function registerImageSelectionPresentation(
  editor: LexicalEditor,
  plan: ImageRenderPlan,
  policy: ImageDimensionPolicy,
  resizeEnabled: () => boolean,
): { source: CanvasInlineFocusSource; dispose(): void } {
  const listeners = new Set<() => void>();
  const elements = new Set<HTMLElement>();
  const clear = () => {
    for (const element of elements) {
      element.removeAttribute("data-soeditor-image-selected");
      element.removeAttribute("data-soeditor-image-resizable");
    }
    elements.clear();
  };
  const sync = () => {
    clear();
    editor.read("latest", () => {
      const selection = $getSelection();
      const selected = $isNodeSelection(selection) ? selection.getNodes() : [];
      for (const selectedNode of selected.length === 1 ? selected : []) {
        const node = imageForNode(selectedNode);
        if (node === null) continue;
        const element = editor.getElementByKey(node.getKey());
        if (element === null) continue;
        elements.add(element);
        element.setAttribute("data-soeditor-image-selected", "");
        const definition = node.getProperties();
        if (
          resizeEnabled() &&
          isImageEditingAllowed(editor, node, "resize") &&
          (!definition.preserveAspectRatio ||
            imageAspectRatioBounds(definition, policy) !== null)
        )
          element.setAttribute("data-soeditor-image-resizable", "");
      }
    });
    for (const listener of listeners) listener();
  };
  const source: CanvasInlineFocusSource = {
    getSnapshot: () =>
      editor.read("latest", () => {
        const selection = $getSelection();
        if (!$isNodeSelection(selection)) return null;
        const nodes = selection.getNodes();
        const node = imageForNode(nodes[0]);
        return nodes.length === 1 && node !== null
          ? {
              nodeKey: node.getKey(),
              scope: "content",
              color: plan.focus.color,
              outline: {
                width: plan.focus.width,
                offset: plan.focus.offset,
                radius: plan.focus.radius,
              },
            }
          : null;
      }),
    subscribe(listener) {
      const subscription = () => listener();
      listeners.add(subscription);
      return () => {
        listeners.delete(subscription);
      };
    },
  };
  const cleanups: (() => void)[] = [clear];
  try {
    cleanups.push(subscribeImageResize(editor, sync));
    cleanups.push(editor.registerRootListener(sync));
    cleanups.push(editor.registerUpdateListener(sync));
    cleanups.push(editor.registerEditableListener(sync));
  } catch (error) {
    const errors = [error];
    for (const cleanup of cleanups.reverse()) {
      try {
        cleanup();
      } catch (cleanupError) {
        errors.push(cleanupError);
      }
    }
    if (errors.length > 1)
      throw new AggregateError(
        errors,
        "Image selection presentation registration rollback failed",
      );
    throw error;
  }
  return { source, dispose: mergeRegister(...cleanups) };
}
