// @vitest-environment happy-dom

import { configExtension } from "@lexical/extension";
import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
} from "lexical";
import { describe, expect, it, vi } from "vitest";

import { createTestEditor } from "@soeditor/testing";

import { getSearchOutput, SearchExtension } from "../extension.js";
import * as publicApi from "../index.js";
import { createCanvasSearchRangeSource } from "../presentation/canvas.js";
import {
  DEFAULT_SEARCH_VISUAL_THEME,
  normalizeSearchVisualTheme,
} from "../presentation/visual-theme.js";
import type { SearchQueryOptions } from "../model/types.js";
import type { SearchConfig } from "../extension.js";

const PUBLIC_RUNTIME_EXPORTS = [
  "DEFAULT_SEARCH_CONFIG",
  "DEFAULT_SEARCH_QUERY_OPTIONS",
  "DEFAULT_SEARCH_VISUAL_THEME",
  "MAX_SEARCH_QUERY_LENGTH",
  "MAX_SEARCH_REPLACEMENT_LENGTH",
  "SearchExtension",
  "getSearchOutput",
  "normalizeSearchVisualTheme",
] as const;

describe("@soeditor/search", () => {
  it("finds literal text across inline TextNode splits but not structural boundaries", () => {
    const editor = createTestEditor(SearchExtension);
    try {
      editor.update(
        () => {
          const first = $createTextNode("Alpha bo");
          const formatted = $createTextNode("LD beta").toggleFormat("bold");
          const second = $createParagraphNode().append(
            $createTextNode("bold"),
            $createLineBreakNode(),
            $createTextNode("beta"),
          );
          $getRoot()
            .clear()
            .append($createParagraphNode().append(first, formatted), second);
        },
        { discrete: true },
      );

      const search = getSearchOutput(editor);
      const snapshot = search.setQuery("bold");
      expect(snapshot.matches).toHaveLength(2);
      expect(snapshot.activeIndex).toBe(0);
      expect(snapshot.matches[0]).toMatchObject({
        text: "boLD",
        anchor: { offset: 6, type: "text" },
        focus: { offset: 2, type: "text" },
      });
      expect(snapshot.matches[0]?.anchor.key).not.toBe(
        snapshot.matches[0]?.focus.key,
      );
      expect(snapshot.matches[1]?.text).toBe("bold");

      expect(search.setQuery("boldbeta").matches).toHaveLength(0);
      expect(search.setQuery("bold", { matchCase: true }).matches).toHaveLength(
        1,
      );
    } finally {
      editor.dispose();
    }
  });

  it("supports case-sensitive, whole-word and regular-expression queries", () => {
    const editor = createTestEditor(SearchExtension);
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append(
                $createTextNode("Cat cat scatter cat2 dog42 DOG7"),
              ),
            );
        },
        { discrete: true },
      );
      const search = getSearchOutput(editor);

      expect(search.setQuery("cat").matches.map(({ text }) => text)).toEqual([
        "Cat",
        "cat",
        "cat",
        "cat",
      ]);
      expect(
        search
          .setQuery("cat", { matchCase: true })
          .matches.map(({ text }) => text),
      ).toEqual(["cat", "cat", "cat"]);
      expect(
        search
          .setQuery("cat", { wholeWord: true })
          .matches.map(({ text }) => text),
      ).toEqual(["Cat", "cat"]);
      expect(search.setQuery("-", { wholeWord: true }).matches).toHaveLength(0);

      const regex = search.setQuery("(?<name>dog)(\\d+)", {
        matchCase: false,
        useRegex: true,
      });
      expect(regex.error).toBeNull();
      expect(regex.matches).toMatchObject([
        {
          text: "dog42",
          captures: ["dog", "42"],
          namedCaptures: { name: "dog" },
        },
        {
          text: "DOG7",
          captures: ["DOG", "7"],
          namedCaptures: { name: "DOG" },
        },
      ]);
      expect(search.setQuery("(", { useRegex: true }).error?.code).toBe(
        "INVALID_REGULAR_EXPRESSION",
      );
      expect(search.setQuery("a*", { useRegex: true }).error?.code).toBe(
        "ZERO_LENGTH_REGULAR_EXPRESSION",
      );
    } finally {
      editor.dispose();
    }
  });

  it("rejects accessor, custom-prototype and unknown option/theme fields before reading them", () => {
    expect(() =>
      createTestEditor(
        configExtension(SearchExtension, {
          maxMatches: 10,
          visualTheme: DEFAULT_SEARCH_VISUAL_THEME,
          unexpected: true,
        } as SearchConfig),
      ),
    ).toThrow(/config has unsupported property unexpected/u);

    const editor = createTestEditor(SearchExtension);
    try {
      const optionGetter = vi.fn(() => true);
      const accessorOptions = {} as SearchQueryOptions;
      Object.defineProperty(accessorOptions, "matchCase", {
        enumerable: true,
        get: optionGetter,
      });
      expect(() =>
        getSearchOutput(editor).setQuery("x", accessorOptions),
      ).toThrow(/enumerable data property/u);
      expect(optionGetter).not.toHaveBeenCalled();
      expect(() =>
        getSearchOutput(editor).setQuery("x", {
          matchCase: false,
          unexpected: true,
        } as SearchQueryOptions),
      ).toThrow(/unsupported property unexpected/u);
      expect(() =>
        getSearchOutput(editor).setQuery(
          "x",
          Object.assign(Object.create({ inherited: true }), {
            matchCase: false,
          }) as SearchQueryOptions,
        ),
      ).toThrow(/plain object/u);

      const colorGetter = vi.fn(() => "#ffffff");
      const accessorTheme = {
        activeMatchBackground: "#000000",
      } as { matchBackground: string; activeMatchBackground: string };
      Object.defineProperty(accessorTheme, "matchBackground", {
        enumerable: true,
        get: colorGetter,
      });
      expect(() => normalizeSearchVisualTheme(accessorTheme)).toThrow(
        /enumerable data property/u,
      );
      expect(colorGetter).not.toHaveBeenCalled();
    } finally {
      editor.dispose();
    }
  });

  it("navigates cyclically and selects only a still-live match", () => {
    const editor = createTestEditor(SearchExtension);
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append($createTextNode("one two one")),
            );
        },
        { discrete: true },
      );
      const search = getSearchOutput(editor);
      search.setQuery("one");

      const second = search.next();
      expect(second?.anchor.offset).toBe(8);
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        expect($isRangeSelection(selection)).toBe(true);
        expect(selection?.getTextContent()).toBe("one");
      });

      expect(search.next()?.anchor.offset).toBe(0);
      expect(search.previous()?.anchor.offset).toBe(8);
      expect(search.next({ wrap: false })).toBeNull();
      expect(search.activate(0, { select: false }).anchor.offset).toBe(0);
      expect(search.getSnapshot().activeIndex).toBe(0);
      expect(() => search.activate(2)).toThrow(/outside the current match/u);
    } finally {
      editor.dispose();
    }
  });

  it("reacts to document text changes, preserves the active identity when possible and enforces the result budget", () => {
    const editor = createTestEditor(
      configExtension(SearchExtension, { maxMatches: 2 }),
    );
    try {
      let textNodeKey = "";
      editor.update(
        () => {
          const text = $createTextNode("x x x");
          textNodeKey = text.getKey();
          $getRoot().clear().append($createParagraphNode().append(text));
        },
        { discrete: true },
      );
      const search = getSearchOutput(editor);
      const listener = vi.fn();
      const unsubscribe = search.subscribe(listener);
      expect(search.setQuery("x")).toMatchObject({
        activeIndex: 0,
        truncated: true,
      });
      expect(search.getSnapshot().matches).toHaveLength(2);
      expect(search.replaceAll("y").replacedCount).toBe(0);
      expect(
        editor.getEditorState().read(() => $getRoot().getTextContent()),
      ).toBe("x x x");
      search.next({ select: false });
      const activeId = search.getSnapshot().activeMatch?.id;

      editor.update(
        () => {
          const text = $getRoot().getAllTextNodes()[0]!;
          expect(text.getKey()).toBe(textNodeKey);
          text.setTextContent("x x");
        },
        { discrete: true },
      );
      expect(search.getSnapshot()).toMatchObject({
        activeIndex: 1,
        truncated: false,
      });
      expect(search.getSnapshot().activeMatch?.id).toBe(activeId);
      expect(listener).toHaveBeenCalled();

      unsubscribe();
      expect(search.clear()).toMatchObject({
        query: "",
        matches: [],
        activeIndex: -1,
      });
    } finally {
      editor.dispose();
    }
  });

  it("treats subscriptions as independent leases and stops obsolete reentrant notification tails", () => {
    const editor = createTestEditor(SearchExtension);
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append($createParagraphNode().append($createTextNode("one two")));
        },
        { discrete: true },
      );
      const search = getSearchOutput(editor);

      const repeated = vi.fn();
      const releaseFirst = search.subscribe(repeated);
      const releaseSecond = search.subscribe(repeated);
      releaseFirst();
      search.setQuery("one");
      expect(repeated).toHaveBeenCalledTimes(1);
      releaseSecond();
      search.clear();

      let reentered = false;
      const first = vi.fn(() => {
        if (!reentered && search.getSnapshot().query === "one") {
          reentered = true;
          search.setQuery("two");
        }
      });
      const throwing = vi.fn(() => {
        throw new Error("observer failed");
      });
      const observedQueries: string[] = [];
      const releaseReentrant = search.subscribe(first);
      const releaseThrowing = search.subscribe(throwing);
      const releaseObserver = search.subscribe(() => {
        observedQueries.push(search.getSnapshot().query);
      });

      expect(search.setQuery("one").query).toBe("two");
      expect(first).toHaveBeenCalledTimes(2);
      expect(throwing).toHaveBeenCalledTimes(1);
      expect(observedQueries).toEqual(["two"]);

      releaseReentrant();
      releaseThrowing();
      releaseObserver();
    } finally {
      editor.dispose();
    }
  });

  it("revokes the public output and subscription leases with the editor", () => {
    const editor = createTestEditor(SearchExtension);
    const search = getSearchOutput(editor);
    const listener = vi.fn();
    const unsubscribe = search.subscribe(listener);

    editor.dispose();

    expect(() => search.getSnapshot()).toThrow(
      /not attached to a live editor/u,
    );
    expect(() => search.setQuery("stale")).toThrow(
      /not attached to a live editor/u,
    );
    expect(() => unsubscribe()).not.toThrow();
    expect(() => unsubscribe()).not.toThrow();
    expect(listener).not.toHaveBeenCalled();
  });

  it("projects all and active matches into the generic Canvas transient-range contract", () => {
    const editor = createTestEditor(SearchExtension);
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append($createParagraphNode().append($createTextNode("hit hit")));
        },
        { discrete: true },
      );
      const search = getSearchOutput(editor);
      const source = createCanvasSearchRangeSource(
        search,
        DEFAULT_SEARCH_VISUAL_THEME,
      );
      const listener = vi.fn();
      const unsubscribe = source.subscribe(listener);
      search.setQuery("hit");
      expect(source.getSnapshot()).toMatchObject([
        {
          anchor: { offset: 0, type: "text" },
          focus: { offset: 3, type: "text" },
          style: {
            caretColor: "transparent",
            selectionColor: DEFAULT_SEARCH_VISUAL_THEME.activeMatchBackground,
          },
        },
        {
          anchor: { offset: 4, type: "text" },
          focus: { offset: 7, type: "text" },
          style: {
            caretColor: "transparent",
            selectionColor: DEFAULT_SEARCH_VISUAL_THEME.matchBackground,
          },
        },
      ]);
      search.next({ select: false });
      expect(source.getSnapshot()[1]?.style.selectionColor).toBe(
        DEFAULT_SEARCH_VISUAL_THEME.activeMatchBackground,
      );
      expect(listener).toHaveBeenCalledTimes(2);
      unsubscribe();
    } finally {
      editor.dispose();
    }
  });

  it("replaces the active or all matches in one Lexical transaction", () => {
    const editor = createTestEditor(SearchExtension);
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append(
                $createTextNode("item-12 item-").toggleFormat("bold"),
                $createTextNode("34 item-56"),
              ),
            );
        },
        { discrete: true },
      );
      const search = getSearchOutput(editor);
      expect(
        search.setQuery("item-(\\d+)", { useRegex: true }).matches,
      ).toHaveLength(3);

      expect(search.replaceNext("entry-$1").replacedCount).toBe(1);
      expect(
        editor.getEditorState().read(() => $getRoot().getTextContent()),
      ).toBe("entry-12 item-34 item-56");
      expect(search.getSnapshot().matches).toHaveLength(2);

      expect(search.replaceAll("value-$1").replacedCount).toBe(2);
      expect(
        editor.getEditorState().read(() => $getRoot().getTextContent()),
      ).toBe("entry-12 value-34 value-56");
      expect(search.getSnapshot().matches).toHaveLength(0);
      expect(search.replaceAll("unused").replacedCount).toBe(0);
    } finally {
      editor.dispose();
    }
  });

  it("exports only the intentional public runtime API", () => {
    expect(Object.keys(publicApi).sort()).toEqual(
      [...PUBLIC_RUNTIME_EXPORTS].sort(),
    );
  });
});
