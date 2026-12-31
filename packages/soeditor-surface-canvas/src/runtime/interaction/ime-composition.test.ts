import { afterEach, describe, expect, it } from "vitest";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  CLEAR_HISTORY_COMMAND,
  DecoratorNode,
  defineExtension,
  HISTORY_PUSH_TAG,
  UNDO_COMMAND,
  type LexicalEditor,
} from "lexical";
import type { LexicalEditorWithDispose } from "@lexical/extension";

import {
  createCanvasTestEditor as createEditor,
  layoutEditorStateForTest,
} from "../../testing.js";
import { defineCanvasNodeAdapter } from "../../extension/canvas-node-adapter.js";
import { CanvasSurfaceExtension } from "../../extension/canvas-surface-extension.js";

import {
  canComposeAtSelection,
  canFallbackStructuralComposition,
  commitCompositionToLexical,
  commitTextToLexical,
  createCompositionSession,
  readCompositionBookmark,
  isCompositionBookmarkCurrent,
  readStructuralCompositionBookmark,
} from "./ime-composition.js";
import {
  applyCompositionDraft,
  type CompositionDraftInput,
} from "../layout/draft-layout.js";
import { layoutEditorState } from "../../testing/layout-editor-state.js";
import { stackBlocks } from "@soeditor/render-kernel";
import type { FlowLayoutArtifact } from "@soeditor/render-kernel";
import {
  createDeterministicBlockMarker,
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";
import { canvasTextStyleFromLexical } from "../text-style.js";
import {
  setCollapsedSelectionFromBlockOffset,
  setRangeSelectionFromBlockOffsets,
} from "../selection/selection-writer.js";

const fixedMeasureText = (text: string): number => text.length * 10;

function compositionLayoutOptions(
  contentWidth = 400,
  padding = 0,
  lineHeight = 20,
) {
  return createDeterministicLayoutOptions({
    contentWidth,
    padding,
    lineHeight,
    measureText: fixedMeasureText,
  });
}

function applyDraftForTest(
  formal: FlowLayoutArtifact,
  draft: CompositionDraftInput,
): FlowLayoutArtifact {
  const options = createDeterministicLayoutOptions({
    contentWidth: formal.contentWidth,
    padding: formal.padding,
    lineHeight: formal.lineHeight,
    blockGap: formal.blockGap,
    textStyle: formal.textStyle,
    ...(formal.paragraphStyle === undefined
      ? {}
      : { paragraphStyle: formal.paragraphStyle }),
    measureText: fixedMeasureText,
  });
  return applyCompositionDraft(formal, draft, options);
}

const editors: LexicalEditorWithDispose[] = [];

afterEach(() => {
  while (editors.length > 0) {
    editors.pop()!.dispose();
  }
});

function makeEditor(text: string): LexicalEditorWithDispose {
  const editor = createEditor({
    namespace: "composition-test",
    onError: (e) => {
      throw e;
    },
  });
  editors.push(editor);
  editor.update(
    () => {
      const root = $getRoot();
      root.clear();
      const p = $createParagraphNode();
      p.append($createTextNode(text));
      root.append(p);
      p.selectEnd();
    },
    { discrete: true },
  );
  return editor;
}

function currentBookmark(
  editor: LexicalEditor,
  layout: ReturnType<typeof layoutEditorState>,
) {
  return readCompositionBookmark(currentFrame(editor, layout))!;
}

function currentFrame(
  editor: LexicalEditor,
  layout: ReturnType<typeof layoutEditorState>,
) {
  return {
    sequence: 1,
    editorState: editor.getEditorState(),
    geometryRevision: 0,
    adapterRevision: 0,
    geometry: {
      viewportWidth: layout.width,
      viewportHeight: layout.height,
      canvasWidth: layout.width,
      canvasHeight: layout.height,
      contentWidth: layout.contentWidth,
      zoom: 1,
      dpr: 1,
      padding: layout.padding,
      lineHeight: layout.lineHeight,
    },
    formalLayout: layout,
    presentedLayout: layout,
  } as const;
}

function documentText(editor: LexicalEditor): string {
  return editor.getEditorState().read(() => $getRoot().getTextContent());
}

describe("createCompositionSession", () => {
  it("publishes a frozen monotonic authority across every session transition", () => {
    const editor = makeEditor("base");
    const session = createCompositionSession();
    const layout = layoutEditorState(
      editor.getEditorState(),
      compositionLayoutOptions(),
    );
    const bookmark = currentBookmark(editor, layout);
    const initialAuthority = session.getAuthority();
    const initialSnapshot = session.getSnapshot();

    expect(initialSnapshot).toEqual({
      status: "idle",
      sessionId: 0,
      revision: 0,
    });
    expect(Object.isFrozen(initialSnapshot)).toBe(true);
    expect(Object.isFrozen(initialAuthority)).toBe(true);
    expect(session.getAuthority()).toBe(initialAuthority);

    expect(session.begin(bookmark)).toBe(true);
    const begunAuthority = session.getAuthority();
    const begunSnapshot = session.getSnapshot();
    expect(begunAuthority).toEqual({ sessionId: 1, revision: 1 });
    expect(begunAuthority).not.toBe(initialAuthority);
    expect(begunSnapshot).toMatchObject({
      status: "composing",
      sessionId: 1,
      revision: 1,
      preedit: "",
    });
    expect(Object.isFrozen(begunSnapshot)).toBe(true);
    expect(session.begin(bookmark)).toBe(false);
    expect(session.getAuthority()).toBe(begunAuthority);

    session.updatePreedit("中");
    const updatedAuthority = session.getAuthority();
    const updatedSnapshot = session.getSnapshot();
    expect(updatedAuthority).toEqual({ sessionId: 1, revision: 2 });
    expect(updatedAuthority).not.toBe(begunAuthority);
    expect(updatedSnapshot).toMatchObject({
      status: "composing",
      sessionId: 1,
      revision: 2,
      preedit: "中",
    });
    expect(begunSnapshot).toMatchObject({ revision: 1, preedit: "" });

    session.cancel();
    const cancelledAuthority = session.getAuthority();
    expect(session.getSnapshot()).toEqual({
      status: "idle",
      sessionId: 1,
      revision: 3,
    });
    expect(cancelledAuthority).toEqual({ sessionId: 1, revision: 3 });
    session.cancel();
    expect(session.getAuthority()).toBe(cancelledAuthority);

    expect(session.begin(bookmark)).toBe(true);
    expect(session.getAuthority()).toEqual({ sessionId: 2, revision: 4 });
    const commit = session.end("文");
    expect(commit?.finalText).toBe("文");
    const endedAuthority = session.getAuthority();
    expect(endedAuthority).toEqual({ sessionId: 2, revision: 5 });
    expect(session.getSnapshot()).toEqual({
      status: "idle",
      sessionId: 2,
      revision: 5,
    });
    expect(session.end("ignored")).toBeNull();
    expect(session.getAuthority()).toBe(endedAuthority);
  });

  it("keeps preedit out of Lexical until end commits once", () => {
    const editor = makeEditor("base");
    const session = createCompositionSession();
    const layout = layoutEditorState(
      editor.getEditorState(),
      compositionLayoutOptions(),
    );
    const blockKey = layout.blocks[0]!.key;

    session.begin(currentBookmark(editor, layout));
    session.updatePreedit("中");
    expect(documentText(editor)).toBe("base");
    expect(session.getSnapshot()).toMatchObject({
      status: "composing",
      preedit: "中",
    });

    session.updatePreedit("中国");
    expect(documentText(editor)).toBe("base");

    const draft = applyDraftForTest(layout, {
      blockKey,
      startOffset: 4,
      endOffset: 4,
      preedit: "中国",
    });
    expect(draft.blocks[0]!.text).toBe("base中国");

    const result = session.end("中国");
    expect(result).toMatchObject({
      finalText: "中国",
      bookmark: {
        blockKey,
        startOffset: 4,
        endOffset: 4,
      },
    });
    expect(session.isComposing()).toBe(false);

    expect(commitCompositionToLexical(editor, result!)).toBe(true);
    expect(documentText(editor)).toBe("base中国");
  });

  it("rejects a stale composition bookmark after selection moves", () => {
    const editor = makeEditor("abcdef");
    const layout = layoutEditorState(
      editor.getEditorState(),
      compositionLayoutOptions(),
    );
    const block = layout.blocks[0]!;

    // Freeze composition at offset 2 ("ab|cdef").
    const session = createCompositionSession();
    setCollapsedSelectionFromBlockOffset(editor, block, 2);
    session.begin(currentBookmark(editor, layout));
    session.updatePreedit("XX");

    // Move live selection to end — commit must ignore this.
    setCollapsedSelectionFromBlockOffset(editor, block, block.text.length);
    editor.getEditorState().read(() => {
      const sel = $getSelection();
      expect($isRangeSelection(sel) && sel.focus.offset).toBe(6);
    });

    const result = session.end("XX");
    expect(result?.bookmark.startOffset).toBe(2);
    // Selection movement invalidates the frozen logical range lease.
    expect(commitCompositionToLexical(editor, result!)).toBe(false);
    expect(documentText(editor)).toBe("abcdef");
  });

  it("keeps a composition bookmark current across an unrelated node update", () => {
    const editor = makeEditor("");
    let firstKey = "";
    let secondKey = "";
    editor.update(
      () => {
        const first = $createTextNode("abcd");
        const second = $createTextNode("remote");
        firstKey = first.getKey();
        secondKey = second.getKey();
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append(first),
            $createParagraphNode().append(second),
          );
        first.select(2, 2);
      },
      { discrete: true },
    );
    const layout = layoutEditorState(
      editor.getEditorState(),
      compositionLayoutOptions(),
    );
    const bookmark = currentBookmark(editor, layout);

    editor.update(
      () => {
        const second = $getRoot()
          .getAllTextNodes()
          .find((node) => node.getKey() === secondKey);
        second?.setTextContent("remote update");
      },
      { discrete: true },
    );

    expect(bookmark.anchor.key).toBe(firstKey);
    expect(
      isCompositionBookmarkCurrent(editor.getEditorState(), bookmark),
    ).toBe(true);
    expect(
      commitCompositionToLexical(editor, { bookmark, finalText: "中" }),
    ).toBe(true);
    expect(documentText(editor)).toBe("ab中cd\n\nremote update");
  });

  it("fails closed when the frozen range is changed with the selection restored", () => {
    const editor = makeEditor("abcdef");
    const layout = layoutEditorState(
      editor.getEditorState(),
      compositionLayoutOptions(),
    );
    const block = layout.blocks[0]!;
    setRangeSelectionFromBlockOffsets(editor, block, 2, block, 4);
    const bookmark = currentBookmark(editor, layout);

    editor.update(
      () => {
        const text = $getRoot().getFirstDescendant();
        if (!$isTextNode(text)) {
          throw new Error("expected text fixture");
        }
        text.setTextContent("abZZef");
        text.select(2, 4);
      },
      { discrete: true },
    );

    expect(
      isCompositionBookmarkCurrent(editor.getEditorState(), bookmark),
    ).toBe(false);
    expect(
      commitCompositionToLexical(editor, { bookmark, finalText: "中" }),
    ).toBe(false);
    expect(documentText(editor)).toBe("abZZef");
  });

  it("fails closed for repeated endpoint context after any same text-node mutation", () => {
    const editor = makeEditor("a".repeat(64));
    const layout = layoutEditorState(
      editor.getEditorState(),
      compositionLayoutOptions(),
    );
    const block = layout.blocks[0]!;
    setCollapsedSelectionFromBlockOffset(editor, block, 32);
    const bookmark = currentBookmark(editor, layout);

    editor.update(
      () => {
        const text = $getRoot().getFirstDescendant();
        if (!$isTextNode(text)) {
          throw new Error("expected text fixture");
        }
        text.setTextContent(`b${"a".repeat(63)}`);
        text.select(32, 32);
      },
      { discrete: true },
    );

    expect(
      isCompositionBookmarkCurrent(editor.getEditorState(), bookmark),
    ).toBe(false);
  });

  it("keeps a structural root-boundary receipt current across unrelated content", () => {
    const editor = makeEditor("");
    let secondKey = "";
    editor.update(
      () => {
        const second = $createTextNode("B");
        secondKey = second.getKey();
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append($createTextNode("A")),
            $createParagraphNode().append(second),
          )
          .select(2, 2);
      },
      { discrete: true },
    );
    const layout = layoutEditorState(
      editor.getEditorState(),
      compositionLayoutOptions(),
    );
    const frame = currentFrame(editor, layout);
    expect(canFallbackStructuralComposition(frame)).toBe(true);
    const bookmark = readStructuralCompositionBookmark(frame)!;

    editor.update(
      () => {
        const second = $getRoot()
          .getAllTextNodes()
          .find((node) => node.getKey() === secondKey);
        second?.setTextContent("B updated");
      },
      { discrete: true },
    );

    expect(
      isCompositionBookmarkCurrent(editor.getEditorState(), bookmark),
    ).toBe(true);
  });

  it("replaces a frozen same-block range in one command transaction", () => {
    const editor = makeEditor("abcdef");
    const layout = layoutEditorState(
      editor.getEditorState(),
      compositionLayoutOptions(),
    );
    const block = layout.blocks[0]!;
    setRangeSelectionFromBlockOffsets(editor, block, 2, block, 4);

    const session = createCompositionSession();
    const bookmark = currentBookmark(editor, layout);
    expect(bookmark).toMatchObject({ startOffset: 2, endOffset: 4 });
    session.begin(bookmark);
    session.updatePreedit("中");

    const draft = applyDraftForTest(layout, {
      blockKey: block.key,
      startOffset: 2,
      endOffset: 4,
      preedit: "中",
    });
    expect(draft.blocks[0]!.text).toBe("ab中ef");

    const result = session.end("中");
    expect(commitCompositionToLexical(editor, result!)).toBe(true);
    expect(documentText(editor)).toBe("ab中ef");
  });

  it("preserves Lexical format/style for collapsed and replacement IME commits", () => {
    for (const [anchor, focus, expected] of [
      [1, 1, "A中B"],
      [0, 2, "中"],
    ] as const) {
      const editor = makeEditor("AB");
      editor.update(
        () => {
          const text = $getRoot().getFirstDescendant();
          if (!$isTextNode(text)) {
            throw new Error("expected text fixture");
          }
          text.setFormat("bold");
          text.setStyle("color: red");
          text.select(anchor, focus);
          const selection = $getSelection();
          if (!$isRangeSelection(selection)) {
            throw new Error("expected range selection fixture");
          }
          selection.setFormat(text.getFormat());
          selection.setStyle(text.getStyle());
        },
        { discrete: true },
      );
      const layout = layoutEditorState(
        editor.getEditorState(),
        compositionLayoutOptions(),
      );
      const bookmark = currentBookmark(editor, layout);
      expect(bookmark).toMatchObject({ format: 1, style: "color: red" });

      if (anchor === focus) {
        const draft = applyDraftForTest(layout, {
          blockKey: bookmark.blockKey,
          startOffset: bookmark.startOffset,
          endOffset: bookmark.endOffset,
          preedit: "中",
          paintStyle: canvasTextStyleFromLexical(
            bookmark.format,
            bookmark.style,
          )!,
        });
        expect(
          draft.blocks[0]!.textRuns?.find(
            (run) => run.key === "@soeditor/core/composition-draft",
          )?.textStyleLayers?.at(-1),
        ).toMatchObject({ fontWeight: "bold", color: "red" });
      }

      expect(
        commitCompositionToLexical(editor, {
          bookmark,
          finalText: "中",
        }),
      ).toBe(true);
      expect(documentText(editor)).toBe(expected);
      editor.getEditorState().read(() => {
        const inserted = $getRoot()
          .getAllTextNodes()
          .find((node) => node.getTextContent().includes("中"));
        expect(inserted?.getFormat()).toBe(1);
        expect(inserted?.getStyle()).toBe("color: red");
      });
    }
  });

  it("commits an empty paragraph element selection as one normal text node and undo step", () => {
    const editor = createEditor({
      namespace: "composition-empty-element-test",
      onError: (error) => {
        throw error;
      },
    });
    editors.push(editor);
    let paragraphKey = "";
    editor.update(
      () => {
        const paragraph = $createParagraphNode();
        paragraphKey = paragraph.getKey();
        $getRoot().clear().append(paragraph);
        paragraph.select(0, 0);
      },
      { discrete: true },
    );
    editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
    editor.read(() => undefined);
    editor.update(
      () => {
        const selection = $getSelection();
        if (selection !== null) {
          $setSelection(selection.clone());
        }
      },
      { discrete: true, tag: HISTORY_PUSH_TAG },
    );

    const layout = layoutEditorState(
      editor.getEditorState(),
      compositionLayoutOptions(),
    );
    const bookmark = currentBookmark(editor, layout);
    expect(bookmark.anchor).toEqual({
      key: paragraphKey,
      offset: 0,
      type: "element",
    });
    expect(bookmark.focus).toEqual(bookmark.anchor);

    expect(
      commitCompositionToLexical(editor, {
        bookmark,
        finalText: "中",
      }),
    ).toBe(true);
    const rootJson = editor.getEditorState().toJSON().root as unknown as {
      children: Array<{ children?: Array<Record<string, unknown>> }>;
    };
    expect(rootJson.children[0]?.children).toEqual([
      expect.objectContaining({ mode: "normal", text: "中", type: "text" }),
    ]);

    expect(editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    editor.read(() => undefined);
    editor.getEditorState().read(() => {
      const root = $getRoot();
      expect(root.getChildrenSize()).toBe(1);
      const paragraph = root.getFirstChild();
      expect(paragraph?.getKey()).toBe(paragraphKey);
      expect($isElementNode(paragraph)).toBe(true);
      if ($isElementNode(paragraph)) {
        expect(paragraph.getChildrenSize()).toBe(0);
      }
    });
  });

  it("canonicalizes a root sibling boundary to the next formatted text host", () => {
    const editor = createEditor({
      namespace: "composition-root-boundary-test",
      onError: (error) => {
        throw error;
      },
    });
    editors.push(editor);
    let secondKey = "";
    editor.update(
      () => {
        const second = $createTextNode("B");
        secondKey = second.getKey();
        second.setFormat("bold");
        second.setStyle("color: red");
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append($createTextNode("A")),
            $createParagraphNode().append(second),
          )
          .select(1, 1);
      },
      { discrete: true },
    );
    const layout = layoutEditorState(
      editor.getEditorState(),
      compositionLayoutOptions(),
    );
    const bookmark = currentBookmark(editor, layout);
    expect(bookmark.anchor).toEqual({
      key: secondKey,
      offset: 0,
      type: "text",
    });
    expect(bookmark.focus).toEqual(bookmark.anchor);
    expect(bookmark).toMatchObject({ format: 1, style: "color: red" });

    expect(
      commitCompositionToLexical(editor, { bookmark, finalText: "中" }),
    ).toBe(true);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getTextContent()),
      ).toEqual(["A", "中B"]);
      const inserted = $getRoot().getAllTextNodes()[1];
      expect(inserted?.getFormat()).toBe(1);
      expect(inserted?.getStyle()).toBe("color: red");
    });
  });

  it("keeps root-end composition out of the single-block draft model", () => {
    const editor = createEditor({
      namespace: "composition-root-end-test",
      onError: (error) => {
        throw error;
      },
    });
    editors.push(editor);
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append($createTextNode("A")),
            $createParagraphNode().append($createTextNode("B")),
          )
          .select(2, 2);
      },
      { discrete: true },
    );
    const layout = layoutEditorState(
      editor.getEditorState(),
      compositionLayoutOptions(),
    );
    const frame = currentFrame(editor, layout);

    expect(canComposeAtSelection(frame)).toBe(false);
    expect(readCompositionBookmark(frame)).toBeNull();
    expect(canFallbackStructuralComposition(frame)).toBe(true);
  });

  it("fails cross-block Canvas composition closed while draft is single-block", () => {
    const editor = makeEditor("");
    editor.update(
      () => {
        const root = $getRoot();
        root.clear();
        root.append(
          $createParagraphNode().append($createTextNode("ab")),
          $createParagraphNode().append($createTextNode("cd")),
        );
      },
      { discrete: true },
    );
    const layout = layoutEditorState(
      editor.getEditorState(),
      compositionLayoutOptions(),
    );
    const first = layout.blocks[0]!;
    const second = layout.blocks[1]!;
    setRangeSelectionFromBlockOffsets(editor, first, 1, second, 1);
    const documentBeforeComposition = JSON.stringify(
      editor.getEditorState().toJSON(),
    );

    expect(canComposeAtSelection(currentFrame(editor, layout))).toBe(false);
    expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(
      documentBeforeComposition,
    );
  });

  it("preserves marker gap and position in a composition draft", () => {
    const layoutOptions = compositionLayoutOptions(100, 10);
    const formal = stackBlocks(
      [
        Object.freeze({
          ...createDeterministicUnpositionedBlock({
            key: "marked-block",
            text: "ab",
            options: layoutOptions,
            indent: 16,
          }),
          key: "marked-block",
          type: "list-item",
          textNodeKeys: ["text"],
          textNodeRanges: [{ start: 0, end: 2 }],
          indent: 16,
          marker: createDeterministicBlockMarker({
            blockKey: "marked-block",
            text: "•",
            width: 10,
            gap: 6,
            options: layoutOptions,
          }),
        }),
      ],
      layoutOptions,
    );

    const draft = applyDraftForTest(formal, {
      blockKey: "marked-block",
      startOffset: 1,
      endOffset: 1,
      preedit: "中",
    });

    expect(draft.blocks[0]!.marker?.rect).toEqual(
      formal.blocks[0]!.marker?.rect,
    );
  });

  it("cancel drops preedit without writing Lexical", () => {
    const editor = makeEditor("hello");
    const session = createCompositionSession();
    const layout = layoutEditorState(
      editor.getEditorState(),
      compositionLayoutOptions(),
    );
    session.begin(currentBookmark(editor, layout));
    session.updatePreedit("abc");
    session.cancel();
    expect(session.isComposing()).toBe(false);
    expect(documentText(editor)).toBe("hello");
  });

  it("non-composition commitTextToLexical still inserts", () => {
    const editor = makeEditor("");
    editor.update(
      () => {
        const root = $getRoot();
        root.clear();
        const p = $createParagraphNode();
        p.append($createTextNode(""));
        root.append(p);
        p.selectStart();
      },
      { discrete: true },
    );
    commitTextToLexical(editor, "typed");
    expect(documentText(editor)).toBe("typed");
  });
});

/** Inline atomic control owner (Tag/Button shape). */
class CompositionChipNode extends DecoratorNode<null> {
  $config() {
    return this.config("composition-chip", { extends: DecoratorNode });
  }
  createDOM(): HTMLElement {
    return document.createElement("span");
  }
  updateDOM(): false {
    return false;
  }
  decorate(): null {
    return null;
  }
  isInline(): true {
    return true;
  }
}

const CompositionChipExtension = defineExtension({
  name: "fixture/composition-chip",
  nodes: [CompositionChipNode],
  dependencies: [CanvasSurfaceExtension],
  register(editor, _config, state) {
    return state
      .getDependency(CanvasSurfaceExtension)
      .output.registerNodeAdapter(
        defineCanvasNodeAdapter({
          id: "fixture/CompositionChip",
          node: CompositionChipNode,
          editing: "atomic",
          project(node, context) {
            return context.atom(node, { text: "chip", width: 40, height: 20 });
          },
        }),
      );
  },
});

describe("inline owner composition scope", () => {
  it("confines a composition range at an atomic control owner like the DOM Surface", () => {
    const editor = createEditor({
      namespace: "composition-control-owner-test",
      extensions: [CompositionChipExtension],
      onError: (error) => {
        throw error;
      },
    });
    editors.push(editor);
    let before = "";
    let after = "";
    editor.update(
      () => {
        const first = $createTextNode("ab");
        const last = $createTextNode("cd");
        before = first.getKey();
        after = last.getKey();
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append(
              first,
              new CompositionChipNode(),
              last,
            ),
          );
        first.select(1, 1);
      },
      { discrete: true },
    );
    const layout = () => layoutEditorStateForTest(editor);
    // A collapsed caret beside the control composes normally.
    expect(canComposeAtSelection(currentFrame(editor, layout()))).toBe(true);
    // DOM `canComposeDomInlineSelection` scopes `content: "control"` owners;
    // Canvas atomic owners are IME-unsupported, so a range touching one from
    // outside fails closed on both Surfaces.
    editor.update(
      () => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) throw new Error("no range");
        selection.anchor.set(before, 1, "text");
        selection.focus.set(after, 1, "text");
      },
      { discrete: true },
    );
    expect(canComposeAtSelection(currentFrame(editor, layout()))).toBe(false);
  });
});
