import {
  declarePeerDependency,
  defineExtension,
  safeCast,
} from "@lexical/extension";
import { COMMAND_PRIORITY_EDITOR, mergeRegister } from "lexical";
import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";
import { registerCanvasWordSelection } from "./canvas/register-canvas-word-selection.js";
import { registerDomWordSelection } from "./dom/register-dom-word-selection.js";
import {
  SELECT_WORD_AT_POINT_COMMAND,
  SELECT_WORD_AT_SELECTION_COMMAND,
} from "./editing/commands.js";
import {
  $selectWordAtPoint,
  $selectWordAtSelection,
} from "./editing/selection.js";
import type { WordBoundaryOptions } from "./model/word-boundary.js";

export interface WordSelectionConfig extends WordBoundaryOptions {}

export const DEFAULT_WORD_SELECTION_CONFIG: WordSelectionConfig = Object.freeze(
  {
    selectTrailingWhitespace: false,
  },
);

/**
 * Lexical Extension providing consistent Google Docs-style double-click word
 * selection across both DOM and Canvas surfaces.
 */
export const WordSelectionExtension = defineExtension({
  name: "@soeditor/word-selection",
  config: safeCast<WordSelectionConfig>(DEFAULT_WORD_SELECTION_CONFIG),
  peerDependencies: [
    declarePeerDependency<typeof CanvasSurfaceExtension>(
      CanvasSurfaceExtension.name,
    ),
  ],
  register(editor, config) {
    const options: WordBoundaryOptions = Object.freeze({
      ...(config.locale === undefined ? {} : { locale: config.locale }),
      ...(config.selectTrailingWhitespace === undefined
        ? {}
        : { selectTrailingWhitespace: config.selectTrailingWhitespace }),
    });

    return mergeRegister(
      editor.registerCommand(
        SELECT_WORD_AT_POINT_COMMAND,
        (payload) =>
          $selectWordAtPoint(payload.point, payload.affinity, {
            ...(payload.locale !== undefined
              ? { locale: payload.locale }
              : options.locale !== undefined
                ? { locale: options.locale }
                : {}),
            ...(payload.selectTrailingWhitespace !== undefined
              ? { selectTrailingWhitespace: payload.selectTrailingWhitespace }
              : options.selectTrailingWhitespace !== undefined
                ? { selectTrailingWhitespace: options.selectTrailingWhitespace }
                : {}),
          }),
        COMMAND_PRIORITY_EDITOR,
      ),
      editor.registerCommand(
        SELECT_WORD_AT_SELECTION_COMMAND,
        (payload) =>
          $selectWordAtSelection(payload?.affinity, {
            ...(payload?.locale !== undefined
              ? { locale: payload.locale }
              : options.locale !== undefined
                ? { locale: options.locale }
                : {}),
            ...(payload?.selectTrailingWhitespace !== undefined
              ? { selectTrailingWhitespace: payload.selectTrailingWhitespace }
              : options.selectTrailingWhitespace !== undefined
                ? { selectTrailingWhitespace: options.selectTrailingWhitespace }
                : {}),
          }),
        COMMAND_PRIORITY_EDITOR,
      ),
      registerCanvasWordSelection(editor, options),
      registerDomWordSelection(editor, options),
    );
  },
});
