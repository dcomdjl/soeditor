import { COMMAND_PRIORITY_LOW, type LexicalEditor } from "lexical";
import { CANVAS_POINTER_DOUBLE_CLICK_COMMAND } from "@soeditor/surface-canvas/extension";
import { $selectWordAtPoint } from "../editing/selection.js";
import type { WordBoundaryOptions } from "../model/word-boundary.js";

/**
 * Register the Canvas Surface double-click word selection handler.
 * Runs inside the Canvas Surface's discrete selection transaction and writes
 * the resolved word range directly to Lexical EditorState.
 */
export function registerCanvasWordSelection(
  editor: LexicalEditor,
  options: WordBoundaryOptions,
): () => void {
  return editor.registerCommand(
    CANVAS_POINTER_DOUBLE_CLICK_COMMAND,
    (payload) => {
      const effectiveLocale = options.locale ?? payload.locale;
      return $selectWordAtPoint(payload.point, payload.affinity, {
        ...(effectiveLocale === undefined ? {} : { locale: effectiveLocale }),
        ...(options.selectTrailingWhitespace === undefined
          ? {}
          : { selectTrailingWhitespace: options.selectTrailingWhitespace }),
      });
    },
    COMMAND_PRIORITY_LOW,
  );
}
