import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";
import { describe, expect, it } from "vitest";

import { createTestEditor } from "../../testing.js";
import { createCanvasEditorInvalidationState } from "./canvas-editor-invalidation.js";

describe("Canvas editor invalidation state", () => {
  it("keeps selection-only scheduling distinct from dirty and forced layout", () => {
    const editor = createTestEditor();
    const state = createCanvasEditorInvalidationState();
    try {
      const initial = editor.getEditorState();
      state.acceptCandidate(initial, state.getUpdateRevision());

      const selectionReceipt = state.recordUpdate(
        {
          editorState: initial,
          tags: new Set(),
          dirtyLeaves: new Set(),
          dirtyElements: new Map(),
        },
        true,
      );
      expect(selectionReceipt.kind).toBe("selection-only");
      expect(state.hasPendingSelectionEditorState(initial)).toBe(true);

      editor.update(
        () => {
          $getRoot()
            .clear()
            .append($createParagraphNode().append($createTextNode("changed")));
        },
        { discrete: true },
      );
      const changed = editor.getEditorState();
      const dirtyReceipt = state.recordUpdate(
        {
          editorState: changed,
          tags: new Set(),
          dirtyLeaves: new Set(["text"]),
          dirtyElements: new Map(),
        },
        true,
      );
      expect(dirtyReceipt.kind).toBe("layout");
      expect(state.hasDirtyNodes()).toBe(true);
      expect(state.getPendingSelectionEditorState()).toBeNull();

      state.forceFullRefresh();
      expect(state.isFullLayoutForced()).toBe(true);
      expect(state.hasDirtyNodes()).toBe(false);
    } finally {
      editor.dispose();
    }
  });
});
