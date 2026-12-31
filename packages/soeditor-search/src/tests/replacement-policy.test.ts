import { buildEditorFromExtensions } from "@lexical/extension";
import { createEmptyHistoryState, registerHistory } from "@lexical/history";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_HIGH,
  CONTROLLED_TEXT_INSERTION_COMMAND,
  HISTORIC_TAG,
  HISTORY_PUSH_TAG,
  REDO_COMMAND,
  SKIP_COLLAB_TAG,
  UNDO_COMMAND,
} from "lexical";
import { describe, expect, it, vi } from "vitest";
import { SearchExtension, getSearchOutput } from "../extension.js";

function fixture() {
  const onError = vi.fn((error: Error) => {
    throw error;
  });
  const editor = buildEditorFromExtensions({
    name: "search-policy-test",
    dependencies: [SearchExtension],
    onError,
  });
  const history = createEmptyHistoryState();
  const releaseHistory = registerHistory(editor, history, 300);
  editor.update(
    () =>
      $getRoot()
        .clear()
        .append($createParagraphNode().append($createTextNode("cat cat"))),
    { discrete: true },
  );
  return {
    editor,
    onError,
    history,
    search: getSearchOutput(editor),
    dispose() {
      releaseHistory();
      editor.dispose();
    },
  };
}

describe("Search controlled replacement transaction", () => {
  it("supports headless without RichText and records one successful history step without rollback tags", () => {
    const f = fixture();
    try {
      const tags: ReadonlySet<string>[] = [];
      const release = f.editor.registerUpdateListener((event) => {
        tags.push(event.tags);
      });
      f.search.setQuery("cat");
      const before = f.history.undoStack.length;
      expect(f.search.replaceAll("dog").replacedCount).toBe(2);
      expect(f.history.undoStack).toHaveLength(before + 1);
      expect(tags).toHaveLength(1);
      expect(tags[0]?.has(HISTORY_PUSH_TAG)).toBe(true);
      expect(tags[0]?.has(HISTORIC_TAG)).toBe(false);
      expect(tags[0]?.has(SKIP_COLLAB_TAG)).toBe(false);
      f.editor.dispatchCommand(UNDO_COMMAND, undefined);
      expect(f.editor.read(() => $getRoot().getTextContent())).toBe("cat cat");
      f.editor.dispatchCommand(REDO_COMMAND, undefined);
      expect(f.editor.read(() => $getRoot().getTextContent())).toBe("dog dog");
      release();
    } finally {
      f.dispose();
    }
  });

  it.each([false, true])(
    "rolls back all replacements if an earlier handler consumes input (handler mutates: %s)",
    (mutates) => {
      const f = fixture();
      try {
        f.search.setQuery("cat");
        f.search.selectCurrent({ preserveDOMFocus: true });
        const before = f.editor.getEditorState().toJSON();
        const selection = f.editor.read(() => $getSelection()?.clone());
        const undo = [...f.history.undoStack];
        const observed: unknown[] = [];
        const releaseUpdate = f.editor.registerUpdateListener(
          ({ editorState }) => {
            observed.push(editorState.toJSON());
          },
        );
        const attempts: number[] = [];
        const releasePolicy = f.editor.registerCommand(
          CONTROLLED_TEXT_INSERTION_COMMAND,
          () => {
            const current = $getSelection();
            if (!$isRangeSelection(current)) return false;
            attempts.push(current.anchor.offset);
            if (current.anchor.offset !== 0) return false;
            if (mutates) current.insertText("a different host mutation");
            return true;
          },
          COMMAND_PRIORITY_HIGH,
        );
        expect(f.search.replaceAll("dog").replacedCount).toBe(0);
        expect(attempts).toEqual([4, 0]);
        expect(f.editor.getEditorState().toJSON()).toEqual(before);
        expect(
          f.editor.read(() => $getSelection()?.is(selection ?? null)),
        ).toBe(true);
        expect(f.history.undoStack).toEqual(undo);
        expect(observed).toEqual([before]);
        expect(f.onError).not.toHaveBeenCalled();
        releasePolicy();
        releaseUpdate();
        // The operation-scoped handler has been removed; a new operation can proceed.
        expect(f.search.replaceAll("dog").replacedCount).toBe(2);
      } finally {
        f.dispose();
      }
    },
  );

  it("keeps an existing redo branch intact when a replacement is denied", () => {
    const f = fixture();
    try {
      f.search.setQuery("cat");
      expect(f.search.replaceAll("dog").replacedCount).toBe(2);
      f.editor.dispatchCommand(UNDO_COMMAND, undefined);
      f.editor.read(() => {});
      const redo = [...f.history.redoStack];
      const undo = [...f.history.undoStack];
      const release = f.editor.registerCommand(
        CONTROLLED_TEXT_INSERTION_COMMAND,
        () => true,
        COMMAND_PRIORITY_HIGH,
      );
      expect(f.search.replaceNext("blocked").replacedCount).toBe(0);
      expect(f.history.redoStack).toEqual(redo);
      expect(f.history.undoStack).toEqual(undo);
      release();
      f.editor.dispatchCommand(REDO_COMMAND, undefined);
      expect(f.editor.read(() => $getRoot().getTextContent())).toBe("dog dog");
    } finally {
      f.dispose();
    }
  });
});
