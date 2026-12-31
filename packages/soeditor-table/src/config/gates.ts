import type { LexicalEditor } from "lexical";
import { isEditorComposing } from "@soeditor/core/surface";

import type { TableEditingPolicy } from "../editing/policy.js";

/**
 * Shared mutation gates. Host capability callbacks are trusted editor config:
 * they are validated as functions once when an Extension builds and are
 * called directly here, never wrapped in a silent fallback.
 */
export function canMutateTable(editor: LexicalEditor): boolean {
  return editor.isEditable() && !isEditorComposing(editor);
}

export function canEditTableStructure(
  editor: LexicalEditor,
  policy: TableEditingPolicy,
): boolean {
  return canMutateTable(editor) && policy.isStructureEditingEnabled();
}

export function canResizeTable(
  editor: LexicalEditor,
  plan: { readonly isEnabled: () => boolean },
): boolean {
  return canMutateTable(editor) && plan.isEnabled();
}
