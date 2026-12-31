import { describe, expect, it } from "vitest";

import { createTestEditor } from "../index.js";

describe("@soeditor/testing entrypoint", () => {
  it("owns the workspace testing import surface", () => {
    const editor = createTestEditor();
    try {
      expect(editor.getEditorState()).toBeDefined();
    } finally {
      editor.dispose();
    }
  });
});
