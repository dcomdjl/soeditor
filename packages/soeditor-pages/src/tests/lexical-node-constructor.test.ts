import { describe, expect, it } from "vitest";
import { createEditor } from "lexical";

import { PageFieldNode } from "../fields/page-field-node.js";

describe("Lexical node registration constructor", () => {
  it("allows PageFieldNode to be instantiated without arguments", () => {
    const editor = createEditor({
      namespace: "page-field-constructor-test",
      nodes: [PageFieldNode],
    });
    let type = "";
    editor.update(
      () => {
        type = new PageFieldNode().getType();
      },
      { discrete: true },
    );
    expect(type).toBe("page-field");
  });
});
