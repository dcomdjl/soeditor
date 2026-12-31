import { describe, expect, it } from "vitest";
import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";

import { createEditor } from "./create-editor.js";

describe("createEditor microkernel", () => {
  it("builds a real Lexical editor without installing a concrete Surface", () => {
    const editor = createEditor();
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append($createParagraphNode().append($createTextNode("hello")));
        },
        { discrete: true },
      );
      expect(editor.read(() => $getRoot().getTextContent())).toBe("hello");
    } finally {
      editor.dispose();
    }
  });
});
