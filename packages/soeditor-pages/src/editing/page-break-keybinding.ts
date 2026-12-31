import {
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_HIGH,
  KEY_ENTER_COMMAND,
  type LexicalEditor,
} from "lexical";

import {
  $insertPageBreakAtSelection,
  $selectionIsInsideOnePageSectionNode,
} from "./page-break-editing.js";

/**
 * Owns the Ctrl/Cmd+Enter page-break key binding for editors that registered
 * the Pages commands. Plain Enter stays owned by Lexical and product block
 * extensions; this binding never mutates header/footer flow outside body
 * stories because insertion itself fails closed outside a PageSectionNode.
 */
export function registerPageBreakKeyBinding(editor: LexicalEditor): () => void {
  return editor.registerCommand(
    KEY_ENTER_COMMAND,
    (event) => {
      if (
        event === null ||
        !editor.isEditable() ||
        event.altKey ||
        event.shiftKey ||
        (!event.ctrlKey && !event.metaKey)
      ) {
        return false;
      }
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) {
        return false;
      }
      if (!$selectionIsInsideOnePageSectionNode()) {
        return false;
      }
      $insertPageBreakAtSelection();
      event.preventDefault();
      // Ctrl/Cmd+Enter is page-owned while selection is in any PageSectionNode
      // region. Header/footer consume it without mutating their flow.
      return true;
    },
    COMMAND_PRIORITY_HIGH,
  );
}
