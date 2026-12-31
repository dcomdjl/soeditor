import { describe, expect, it } from "vitest";
import {
  $createNodeSelection,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $setSelection,
} from "lexical";

import { createCanvasTestEditor as createEditor } from "../testing.js";
import { canEditAtSelection } from "./editability.js";
import type { AcceptedCanvasFrame } from "./frame.js";

function partialFrame(
  editorState: AcceptedCanvasFrame["editorState"],
  readonlyNodeKeys: readonly string[],
): AcceptedCanvasFrame {
  return {
    editorState,
    formalLayout: {
      blocks: [],
      capabilities: { editing: "partial" },
      readonlyNodeKeys,
    },
  } as unknown as AcceptedCanvasFrame;
}

describe("Canvas partial editability", () => {
  it("allows an editable NodeSelection while readonly content exists elsewhere", () => {
    const editor = createEditor();
    try {
      let readonlyKey = "";
      let editableKey = "";
      editor.update(
        () => {
          const readonlyParagraph = $createParagraphNode().append(
            $createTextNode("readonly"),
          );
          const editableParagraph = $createParagraphNode().append(
            $createTextNode("editable"),
          );
          readonlyKey = readonlyParagraph.getKey();
          editableKey = editableParagraph.getKey();
          $getRoot().clear().append(readonlyParagraph, editableParagraph);
          const selection = $createNodeSelection();
          selection.add(editableKey);
          $setSelection(selection);
        },
        { discrete: true },
      );

      expect(
        canEditAtSelection(
          partialFrame(editor.getEditorState(), [readonlyKey]),
        ),
      ).toBe(true);

      editor.update(
        () => {
          const selection = $createNodeSelection();
          selection.add(readonlyKey);
          selection.add(editableKey);
          $setSelection(selection);
        },
        { discrete: true },
      );
      expect(
        canEditAtSelection(
          partialFrame(editor.getEditorState(), [readonlyKey]),
        ),
      ).toBe(false);
    } finally {
      editor.dispose();
    }
  });
});
