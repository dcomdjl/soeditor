import { afterEach, describe, expect, it } from "vitest";
import {
  $applyNodeReplacement,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  DecoratorNode,
  type EditorConfig,
  type NodeKey,
} from "lexical";
import type { LexicalEditorWithDispose } from "@lexical/extension";

import { createCanvasTestEditor } from "../../testing.js";
import { layoutEditorState } from "../../testing/layout-editor-state.js";
import {
  createDeterministicBlockLayout,
  createDeterministicLayoutOptions,
} from "../layout/layout.test-support.js";
import { $rangeSelectionTouchesRestrictedSource } from "./input-selection-domain.js";
import { readSelectionOffsets } from "./selection-reader.js";

const editors: LexicalEditorWithDispose[] = [];

class InlineRestrictedAtomNode extends DecoratorNode<null> {
  $config() {
    return this.config("input-domain-inline-atom", { extends: DecoratorNode });
  }

  static getType(): string {
    return "input-domain-inline-atom";
  }

  static clone(node: InlineRestrictedAtomNode): InlineRestrictedAtomNode {
    return new InlineRestrictedAtomNode(node.getKey());
  }

  constructor(key: NodeKey | undefined = undefined) {
    super(key);
  }

  createDOM(_config: EditorConfig): HTMLElement {
    return document.createElement("span");
  }

  updateDOM(): boolean {
    return false;
  }

  decorate(): null {
    return null;
  }

  isInline(): boolean {
    return true;
  }
}

function $createInlineRestrictedAtomNode(): InlineRestrictedAtomNode {
  return $applyNodeReplacement(new InlineRestrictedAtomNode());
}

afterEach(() => {
  while (editors.length > 0) editors.pop()!.dispose();
});

describe("Canvas accepted input selection domain", () => {
  it("does not assign a collapsed ElementPoint to its adjacent restricted child", () => {
    const editor = createCanvasTestEditor({
      namespace: "input-domain-inline-atom",
      nodes: [InlineRestrictedAtomNode],
      onError(error) {
        throw error;
      },
    });
    editors.push(editor);
    let restrictedKey = "";
    let paragraphKey = "";
    editor.update(
      () => {
        const restricted = $createInlineRestrictedAtomNode();
        const paragraph = $createParagraphNode().append(restricted);
        restrictedKey = restricted.getKey();
        paragraphKey = paragraph.getKey();
        $getRoot().clear().append(paragraph);
        paragraph.select(1, 1);
      },
      { discrete: true },
    );

    const options = createDeterministicLayoutOptions();
    const base = createDeterministicBlockLayout({
      key: paragraphKey,
      text: "atom",
      options,
    });
    const block = Object.freeze({
      ...base,
      sourceRanges: Object.freeze([
        Object.freeze({
          key: restrictedKey,
          type: "element" as const,
          start: 0,
          end: 4,

          sourceStart: 0,
          sourceEnd: 4,
          mapping: "identity" as const,
        }),
      ]),
    });
    const blocks = Object.freeze([block]);
    const visual = readSelectionOffsets(editor.getEditorState(), blocks);

    editor.getEditorState().read(() => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) {
        throw new Error("expected RangeSelection");
      }
      // Lexical traversal includes the adjacent child, but the accepted
      // canonical mutation point belongs to the paragraph's surrounding flow.
      expect(selection.getNodes().map((node) => node.getKey())).toContain(
        restrictedKey,
      );
      expect(
        $rangeSelectionTouchesRestrictedSource(
          selection,
          new Set([restrictedKey]),
          blocks,
          visual,
        ),
      ).toBe(false);
    });
  });

  it("still rejects a collapsed point inside restricted source content", () => {
    const editor = createCanvasTestEditor();
    editors.push(editor);
    let restrictedKey = "";
    editor.update(
      () => {
        const restricted = $createTextNode("locked");
        restrictedKey = restricted.getKey();
        $getRoot().clear().append($createParagraphNode().append(restricted));
        restricted.select(3, 3);
      },
      { discrete: true },
    );

    const layout = layoutEditorState(
      editor.getEditorState(),
      createDeterministicLayoutOptions(),
    );
    const visual = readSelectionOffsets(editor.getEditorState(), layout.blocks);

    editor.getEditorState().read(() => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) {
        throw new Error("expected RangeSelection");
      }
      expect(
        $rangeSelectionTouchesRestrictedSource(
          selection,
          new Set([restrictedKey]),
          layout.blocks,
          visual,
        ),
      ).toBe(true);
    });
  });
});
