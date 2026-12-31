import {
  $createNodeSelection,
  $getNodeByKey,
  $setSelection,
  type LexicalEditor,
} from "lexical";
import { $applyInlineCaretAction } from "@soeditor/core/surface";

/** Command-context variant; it never schedules a nested editor transaction. */
export function $selectDomInlineOwner(nodeKey: string): boolean {
  const node = $getNodeByKey(nodeKey);
  if (node === null || !node.isAttached()) return false;
  const selection = $createNodeSelection();
  selection.add(nodeKey);
  $setSelection(selection);
  return true;
}

export function $selectAroundDomInlineOwner(
  nodeKey: string,
  edge: "before" | "after",
): boolean {
  return (
    $applyInlineCaretAction(
      { ownerKey: nodeKey, boundaryKey: nodeKey },
      edge === "before" ? "owner-before" : "owner-after",
    ) !== null
  );
}

/** Commit one already-authorized whole inline owner as Lexical truth. */
export function selectDomInlineOwner(
  editor: LexicalEditor,
  nodeKey: string,
): boolean {
  let selected = false;
  editor.update(
    () => {
      selected = $selectDomInlineOwner(nodeKey);
    },
    { discrete: true },
  );
  return selected;
}
