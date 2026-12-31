// @vitest-environment happy-dom

import { buildEditorFromExtensions, configExtension } from "@lexical/extension";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  TextNode,
} from "lexical";
import { describe, expect, it, vi } from "vitest";
import { createTestEditor } from "@soeditor/testing";
import { getSearchOutput, SearchExtension } from "../extension.js";
import { createCanvasSearchRangeSource } from "../presentation/canvas.js";
import { DEFAULT_SEARCH_VISUAL_THEME } from "../presentation/visual-theme.js";

function fixture(text: string) {
  const editor = createTestEditor(SearchExtension);
  editor.update(
    () =>
      $getRoot()
        .clear()
        .append($createParagraphNode().append($createTextNode(text))),
    { discrete: true },
  );
  return {
    editor,
    search: getSearchOutput(editor),
    text: () => editor.getEditorState().read(() => $getRoot().getTextContent()),
  };
}

describe("Search mutation and work bounds", () => {
  it("keeps readonly documents unchanged for both replacement operations", () => {
    const { editor, search, text } = fixture("cat cat");
    try {
      search.setQuery("cat");
      editor.setEditable(false);
      const state = editor.getEditorState();
      expect(search.replaceNext("dog").replacedCount).toBe(0);
      expect(search.replaceAll("dog").replacedCount).toBe(0);
      expect(text()).toBe("cat cat");
      expect(editor.getEditorState()).toBe(state);
    } finally {
      editor.dispose();
    }
  });

  it("reports no replacement when a host consumes a transform rollback error", () => {
    const onError = vi.fn();
    const editor = buildEditorFromExtensions({
      name: "search-rollback-fixture",
      dependencies: [SearchExtension],
      onError,
    });
    try {
      editor.update(
        () =>
          $getRoot()
            .clear()
            .append($createParagraphNode().append($createTextNode("cat"))),
        { discrete: true },
      );
      editor.registerNodeTransform(TextNode, (node) => {
        if (node.getTextContent() === "dog")
          throw new Error("rejected replacement");
      });
      editor.read(() => {});
      const search = getSearchOutput(editor);
      search.setQuery("cat");
      const previous = editor.getEditorState();
      expect(search.replaceAll("dog").replacedCount).toBe(0);
      expect(editor.getEditorState()).toBe(previous);
      expect(onError).toHaveBeenCalledOnce();
    } finally {
      editor.dispose();
    }
  });

  it("does not partially replace atomic TextNode tokens", () => {
    const { editor, search, text } = fixture("catcat");
    try {
      editor.update(() => $getRoot().getAllTextNodes()[0]!.setMode("token"), {
        discrete: true,
      });
      expect(search.setQuery("cat").matches).toHaveLength(2);
      expect(search.replaceAll("dog").replacedCount).toBe(0);
      expect(text()).toBe("catcat");
      search.setQuery("catcat");
      expect(search.replaceAll("dog").replacedCount).toBe(1);
      expect(text()).toBe("dog");
    } finally {
      editor.dispose();
    }
  });

  it("does not select a superseded match after reentrant navigation publication", () => {
    const { editor, search } = fixture("one two one");
    try {
      search.setQuery("one");
      search.selectCurrent();
      const release = search.subscribe(() => {
        if (
          search.getSnapshot().query === "one" &&
          search.getSnapshot().activeIndex === 1
        ) {
          search.setQuery("two");
          search.selectCurrent();
        }
      });
      search.activate(1);
      expect(search.getSnapshot().query).toBe("two");
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        expect($isRangeSelection(selection) && selection.anchor.offset).toBe(4);
      });
      release();
    } finally {
      editor.dispose();
    }
  });

  it("uses JavaScript numbered and named capture replacement rules", () => {
    const { editor, search, text } = fixture("cat");
    try {
      search.setQuery("(?<animal>cat)", { useRegex: true });
      search.replaceAll("$12-$<missing>-$$-$&");
      expect(text()).toBe(
        "cat".replace(/(?<animal>cat)/u, "$12-$<missing>-$$-$&"),
      );
    } finally {
      editor.dispose();
    }
  });

  it("selects the next original occurrence after deleting a match", () => {
    const { editor, search, text } = fixture("catcatcat");
    try {
      search.setQuery("cat");
      expect(search.replaceNext("").replacedCount).toBe(1);
      expect(text()).toBe("catcat");
      expect(search.getSnapshot().activeMatch?.anchor.offset).toBe(0);
    } finally {
      editor.dispose();
    }
  });

  it("rejects nested synchronous mutation instead of queuing a later replacement", () => {
    const { editor, search, text } = fixture("cat");
    try {
      search.setQuery("cat");
      editor.update(
        () => {
          expect(() => search.replaceAll("dog")).toThrow(/outside.*Lexical/i);
          expect(() => search.selectCurrent()).toThrow(/outside.*Lexical/i);
          editor.getEditorState().read(() => {
            expect(() => search.replaceAll("dog")).toThrow(/outside.*Lexical/i);
          });
        },
        { discrete: true },
      );
      expect(text()).toBe("cat");
    } finally {
      editor.dispose();
    }
  });

  it("does not queue replacement or navigation from a commit subscriber", () => {
    const { editor, search, text } = fixture("cat");
    try {
      search.setQuery("cat");
      let attempts = 0;
      const outcomes: unknown[] = [];
      const release = search.subscribe(() => {
        attempts += 1;
        for (const operation of [
          () => search.replaceAll("dog"),
          () => search.selectCurrent(),
        ]) {
          try {
            outcomes.push(operation());
          } catch (error) {
            outcomes.push(error);
          }
        }
      });
      editor.update(
        () => $getRoot().getAllTextNodes()[0]!.setTextContent("cat cat"),
        { discrete: true },
      );
      release();
      expect(attempts).toBe(1);
      expect(outcomes).toHaveLength(2);
      for (const outcome of outcomes) {
        expect(outcome).toBeInstanceOf(Error);
        expect((outcome as Error).message).toMatch(/outside.*Lexical/i);
      }
      expect(text()).toBe("cat cat");
      expect(editor.getEditorState().read(() => $getSelection())).toBeNull();
    } finally {
      editor.dispose();
    }
  });

  it("preserves a subscriber's new active occurrence after replacement", () => {
    const { editor, search } = fixture("cat cat cat");
    try {
      search.setQuery("cat");
      let changed = false;
      const release = search.subscribe(() => {
        if (!changed) {
          changed = true;
          search.activate(1, { select: false });
        }
      });
      search.replaceNext("dog");
      expect(search.getSnapshot().activeMatch?.anchor.offset).toBe(8);
      release();
    } finally {
      editor.dispose();
    }
  });

  it.each(["token", "segmented"] as const)(
    "rejects partial replacement of %s text without a late stale error",
    (mode) => {
      const { editor, search, text } = fixture("cat cat");
      try {
        editor.update(() => $getRoot().getAllTextNodes()[0]!.setMode(mode), {
          discrete: true,
        });
        search.setQuery("cat");
        expect(search.replaceAll("dog").replacedCount).toBe(0);
        expect(text()).toBe("cat cat");
      } finally {
        editor.dispose();
      }
    },
  );

  it.each([
    ["cat", "cats", "cat", { wholeWord: true }],
    ["catcat", "catdog", "cat(?=cat)", { useRegex: true }],
  ] as const)(
    "commits pending source before checking query context: %s",
    (before, after, query, options) => {
      const { editor, search, text } = fixture(before);
      try {
        search.setQuery(query, options);
        editor.update(() =>
          $getRoot().getAllTextNodes()[0]!.setTextContent(after),
        );
        expect(search.replaceAll("dog").replacedCount).toBe(0);
        expect(text()).toBe(after);
      } finally {
        editor.dispose();
      }
    },
  );

  it("stops reading later blocks once an additional match proves truncation", () => {
    const editor = createTestEditor(
      configExtension(SearchExtension, { maxMatches: 2 }),
    );
    try {
      editor.update(
        () =>
          $getRoot()
            .clear()
            .append(
              ...Array.from({ length: 1000 }, () =>
                $createParagraphNode().append($createTextNode("match")),
              ),
            ),
        { discrete: true },
      );
      const reads = vi.spyOn(TextNode.prototype, "getTextContent");
      try {
        expect(getSearchOutput(editor).setQuery("match")).toMatchObject({
          truncated: true,
          matches: expect.arrayContaining([
            expect.objectContaining({ text: "match" }),
          ]),
        });
        expect(reads.mock.calls.length).toBeLessThan(10);
      } finally {
        reads.mockRestore();
      }
    } finally {
      editor.dispose();
    }
  });

  it("retains an unchanged query's active position and caches Canvas range snapshots", () => {
    const { editor, search } = fixture("one one");
    try {
      search.setQuery("one");
      search.next({ select: false });
      const snapshot = search.getSnapshot();
      const source = createCanvasSearchRangeSource(
        search,
        DEFAULT_SEARCH_VISUAL_THEME,
      );
      const ranges = source.getSnapshot();
      expect(source.getSnapshot()).toBe(ranges);
      const reads = vi.spyOn(TextNode.prototype, "getTextContent");
      try {
        expect(search.setQuery("one", { matchCase: false })).toBe(snapshot);
        expect(reads).not.toHaveBeenCalled();
      } finally {
        reads.mockRestore();
      }
      search.previous({ select: false });
      expect(source.getSnapshot()).not.toBe(ranges);
    } finally {
      editor.dispose();
    }
  });

  it("handles lone UTF-16 surrogates as non-word boundaries", () => {
    const { editor, search } = fixture("x\udc00cat");
    try {
      expect(search.setQuery("cat", { wholeWord: true }).matches).toHaveLength(
        1,
      );
    } finally {
      editor.dispose();
    }
  });
});
