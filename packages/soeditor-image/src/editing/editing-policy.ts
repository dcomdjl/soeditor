import {
  $nodesOfType,
  HISTORY_MERGE_TAG,
  SKIP_DOM_SELECTION_TAG,
  type LexicalEditor,
} from "lexical";

import { ImageNode } from "../document/image-node.js";

/** A containing product may restrict image edits without owning image gestures. */
export type ImageEditingAction =
  | "insert"
  | "properties"
  | "resize"
  | "layout"
  | "align"
  | "caption"
  | "replace-source"
  | "delete";
export type ImageEditingPolicy = (
  node: ImageNode,
  action: ImageEditingAction,
) => boolean;

const policies = new WeakMap<LexicalEditor, Set<ImageEditingPolicy>>();

/**
 * DOM decorations and Canvas contributions read the policies while they
 * reconcile, so the policy set changing must re-derive every image. This
 * adds no document change and no undo entry.
 */
function refreshImagePresentation(editor: LexicalEditor): void {
  const hasImages = editor.read(
    "latest",
    () => $nodesOfType(ImageNode).length > 0,
  );
  if (!hasImages) return;
  editor.update(
    () => {
      for (const image of $nodesOfType(ImageNode)) image.markDirty();
    },
    { discrete: true, tag: [SKIP_DOM_SELECTION_TAG, HISTORY_MERGE_TAG] },
  );
}

/**
 * A policy must be a pure answer for the node and action. A host whose
 * permission changes registers a policy while it is restricted and releases
 * it when the restriction ends; both re-derive image presentation.
 */
export function registerImageEditingPolicy(
  editor: LexicalEditor,
  policy: ImageEditingPolicy,
): () => void {
  if (typeof policy !== "function")
    throw new TypeError("Image editing policy must be a function");
  let registered = policies.get(editor);
  if (registered === undefined) {
    registered = new Set();
    policies.set(editor, registered);
  }
  // Each registration owns its own lifetime, even for an identical callback.
  const entry: ImageEditingPolicy = (node, action) => policy(node, action);
  registered.add(entry);
  refreshImagePresentation(editor);
  return () => {
    if (!registered.delete(entry)) return;
    if (registered.size === 0 && policies.get(editor) === registered)
      policies.delete(editor);
    refreshImagePresentation(editor);
  };
}

/** Call inside the transaction/read that resolves the live image. */
export function isImageEditingAllowed(
  editor: LexicalEditor,
  node: ImageNode,
  action: ImageEditingAction = "properties",
): boolean {
  if (!editor.isEditable()) return false;
  for (const policy of policies.get(editor) ?? []) {
    if (policy(node, action) !== true) return false;
  }
  return true;
}

/** Surface editability is coarse; formal commands still check their individual action. */
export function isImageInteractionAllowed(
  editor: LexicalEditor,
  node: ImageNode,
): boolean {
  return (
    [
      "properties",
      "resize",
      "layout",
      "align",
      "caption",
      "replace-source",
      "delete",
    ] as const
  ).some((action) => isImageEditingAllowed(editor, node, action));
}
