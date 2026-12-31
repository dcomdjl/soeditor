import {
  $caretRangeFromSelection,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  HISTORY_PUSH_TAG,
  SET_TEXT_FORMAT_COMMAND,
  SKIP_SELECTION_FOCUS_TAG,
  type LexicalEditor,
  type TextNode,
} from "lexical";
import { isEditorComposing } from "@soeditor/core/surface";

export const TEXT_FORMATS = Object.freeze([
  "bold",
  "italic",
  "underline",
] as const);
export type TextFormat = (typeof TEXT_FORMATS)[number];
export type TextFormatState = "off" | "on" | "mixed";
export type TextFormatSnapshot = Readonly<Record<TextFormat, TextFormatState>>;

/** Exact selected source slices; zero-length endpoint contacts do not contribute. */
export function $getTextFormatSnapshot(): TextFormatSnapshot | null {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) return null;
  if (selection.isCollapsed()) {
    return Object.freeze(
      Object.fromEntries(
        TEXT_FORMATS.map((format) => [
          format,
          selection.hasFormat(format) ? "on" : "off",
        ]),
      ) as Record<TextFormat, TextFormatState>,
    );
  }
  const range = $caretRangeFromSelection(selection);
  const nodes = new Map<string, TextNode>();
  for (const slice of range.getTextSlices()) {
    if (slice !== null && slice.getTextContentSize() > 0)
      nodes.set(slice.caret.origin.getKey(), slice.caret.origin);
  }
  for (const caret of range.iterNodeCarets()) {
    if ($isTextNode(caret.origin) && caret.origin.getTextContentSize() > 0)
      nodes.set(caret.origin.getKey(), caret.origin);
  }
  if (nodes.size === 0) return null;
  return Object.freeze(
    Object.fromEntries(
      TEXT_FORMATS.map((format) => {
        const count = [...nodes.values()].filter((node) =>
          node.hasFormat(format),
        ).length;
        return [
          format,
          count === 0 ? "off" : count === nodes.size ? "on" : "mixed",
        ];
      }),
    ) as Record<TextFormat, TextFormatState>,
  );
}

/** Explicit SET retains every unrelated format and goes through product command policies. */
export function $setTextFormat(
  editor: LexicalEditor,
  format: TextFormat,
  enabled: boolean,
): boolean {
  editor.dispatchCommand(SET_TEXT_FORMAT_COMMAND, { [format]: enabled });
  // A policy may consume the command while rejecting it. Check the formal result.
  return $getTextFormatSnapshot()?.[format] === (enabled ? "on" : "off");
}

/** Shared by permanent toolbars and floating views; supports a caret's typing format. */
export function toggleTextFormat(
  editor: LexicalEditor,
  format: TextFormat,
): boolean {
  if (!editor.isEditable() || isEditorComposing(editor)) return false;
  let committed = false;
  editor.update(
    () => {
      const snapshot = $getTextFormatSnapshot();
      if (snapshot !== null)
        committed = $setTextFormat(editor, format, snapshot[format] !== "on");
    },
    { discrete: true, tag: [HISTORY_PUSH_TAG, SKIP_SELECTION_FOCUS_TAG] },
  );
  return committed;
}
