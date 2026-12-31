import { describe, expect, it } from "vitest";
import { createEditor } from "lexical";

import { ImageNode } from "../document/image-node.js";

describe("Lexical node registration constructor", () => {
  it("allows ImageNode to be instantiated without arguments", () => {
    const editor = createEditor({
      namespace: "image-constructor-test",
      nodes: [ImageNode],
    });
    let type = "";
    editor.update(
      () => {
        type = new ImageNode().getType();
      },
      { discrete: true },
    );
    expect(type).toBe("image");
  });
});
