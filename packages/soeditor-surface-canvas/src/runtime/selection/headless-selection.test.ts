import { describe, expect, it } from "vitest";
import {
  $createHorizontalRuleNode,
  HorizontalRuleNode,
  defineExtension,
} from "@lexical/extension";
import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $setSelection,
  CLEAR_HISTORY_COMMAND,
  COMMAND_PRIORITY_HIGH,
  CONTROLLED_TEXT_INSERTION_COMMAND,
  HISTORY_PUSH_TAG,
  UNDO_COMMAND,
} from "lexical";

import { createCanvasTestEditor as createEditor } from "../../testing.js";
import {
  dispatchHeadlessControlledTextInsertion,
  ensureHeadlessRangeSelection,
} from "./headless-selection.js";

const AtomicNodeExtension = defineExtension({
  name: "fixture/HeadlessSelectionAtomicNode",
  nodes: [HorizontalRuleNode],
});

describe("ensureHeadlessRangeSelection", () => {
  it("does not turn empty-root focus into durable document state", () => {
    const editor = createEditor();
    try {
      const before = JSON.stringify(editor.getEditorState().toJSON());
      expect(ensureHeadlessRangeSelection(editor)).toBe(false);
      expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(before);
      editor.getEditorState().read(() => {
        expect($getRoot().isEmpty()).toBe(true);
        expect($getSelection()).toBeNull();
      });

      expect(dispatchHeadlessControlledTextInsertion(editor, "A")).toBe(true);
      editor.getEditorState().read(() => {
        expect($getRoot().getChildrenSize()).toBe(1);
        expect($getRoot().getFirstChild()?.getType()).toBe("paragraph");
        expect($getRoot().getTextContent()).toBe("A");
      });
    } finally {
      editor.dispose();
    }
  });

  it("rolls back an untouched empty-root host when a command consumes input", () => {
    const editor = createEditor();
    const unregister = editor.registerCommand(
      CONTROLLED_TEXT_INSERTION_COMMAND,
      () => true,
      COMMAND_PRIORITY_HIGH,
    );
    try {
      expect(dispatchHeadlessControlledTextInsertion(editor, "A")).toBe(true);
      editor.getEditorState().read(() => {
        expect($getRoot().isEmpty()).toBe(true);
        expect($getSelection()).toBeNull();
      });
    } finally {
      unregister();
      editor.dispose();
    }
  });

  it("selects the trailing empty visual block instead of an earlier text node", () => {
    const editor = createEditor();
    try {
      let trailingKey = "";
      editor.update(
        () => {
          const trailing = $createParagraphNode();
          trailingKey = trailing.getKey();
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append($createTextNode("head")),
              trailing,
            );
          $setSelection(null);
        },
        { discrete: true },
      );

      expect(ensureHeadlessRangeSelection(editor)).toBe(true);
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        expect($isRangeSelection(selection)).toBe(true);
        if ($isRangeSelection(selection)) {
          expect(selection.focus).toMatchObject({
            key: trailingKey,
            offset: 0,
            type: "element",
          });
        }
      });
    } finally {
      editor.dispose();
    }
  });

  it("places the caret after a trailing non-text leaf", () => {
    const editor = createEditor();
    try {
      let trailingKey = "";
      editor.update(
        () => {
          const trailing = $createParagraphNode().append(
            $createLineBreakNode(),
          );
          trailingKey = trailing.getKey();
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append($createTextNode("head")),
              trailing,
            );
          $setSelection(null);
        },
        { discrete: true },
      );

      expect(ensureHeadlessRangeSelection(editor)).toBe(true);
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        expect($isRangeSelection(selection)).toBe(true);
        if ($isRangeSelection(selection)) {
          expect(selection.focus).toMatchObject({
            key: trailingKey,
            offset: 1,
            type: "element",
          });
        }
      });
    } finally {
      editor.dispose();
    }
  });

  it.each([
    ["before", 0, 0],
    ["after", 1, 1],
  ] as const)(
    "materializes a paragraph %s an atomic-only root boundary",
    (_label, rootOffset, paragraphIndex) => {
      const editor = createEditor({ extensions: [AtomicNodeExtension] });
      try {
        let atomKey = "";
        editor.update(
          () => {
            const atom = $createHorizontalRuleNode();
            atomKey = atom.getKey();
            $getRoot().clear().append(atom).select(rootOffset, rootOffset);
          },
          { discrete: true },
        );

        expect(ensureHeadlessRangeSelection(editor)).toBe(true);
        editor.getEditorState().read(() => {
          expect($getRoot().getChildrenSize()).toBe(1);
          const selection = $getSelection();
          expect($isRangeSelection(selection)).toBe(true);
          if ($isRangeSelection(selection)) {
            expect(selection.focus).toMatchObject({
              key: "root",
              offset: rootOffset,
              type: "element",
            });
          }
        });
        expect(dispatchHeadlessControlledTextInsertion(editor, "X")).toBe(true);
        editor.getEditorState().read(() => {
          const root = $getRoot();
          expect(root.getChildrenSize()).toBe(2);
          expect(root.getChildAtIndex(paragraphIndex)?.getType()).toBe(
            "paragraph",
          );
          expect(
            root.getChildren().some((node) => node.getKey() === atomKey),
          ).toBe(true);
          const selection = $getSelection();
          expect($isRangeSelection(selection)).toBe(true);
          if ($isRangeSelection(selection)) {
            expect(selection.focus).toMatchObject({
              offset: 1,
              type: "text",
            });
            expect(selection.focus.getNode().getTopLevelElementOrThrow()).toBe(
              root.getChildAtIndex(paragraphIndex),
            );
          }
          expect(root.getChildAtIndex(paragraphIndex)?.getTextContent()).toBe(
            "X",
          );
        });
      } finally {
        editor.dispose();
      }
    },
  );

  it("records root-boundary host creation and text as one undo step", () => {
    const editor = createEditor({ extensions: [AtomicNodeExtension] });
    try {
      editor.update(
        () => {
          $getRoot().clear().append($createHorizontalRuleNode()).select(0, 0);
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

      expect(dispatchHeadlessControlledTextInsertion(editor, "X")).toBe(true);
      expect(editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
      editor.read(() => undefined);
      editor.getEditorState().read(() => {
        expect($getRoot().getChildrenSize()).toBe(1);
        expect($getRoot().getFirstChild()?.getType()).toBe("horizontalrule");
      });
    } finally {
      editor.dispose();
    }
  });

  it("treats same-text range replacement as an applied insertion", () => {
    const editor = createEditor();
    try {
      editor.update(
        () => {
          const text = $createTextNode("X");
          $getRoot().clear().append($createParagraphNode().append(text));
          text.select(0, 1);
        },
        { discrete: true },
      );

      expect(dispatchHeadlessControlledTextInsertion(editor, "X")).toBe(true);
      editor.getEditorState().read(() => {
        expect($getRoot().getTextContent()).toBe("X");
        const selection = $getSelection();
        expect($isRangeSelection(selection)).toBe(true);
        if ($isRangeSelection(selection)) {
          expect(selection.isCollapsed()).toBe(true);
          expect(selection.focus.offset).toBe(1);
        }
      });
    } finally {
      editor.dispose();
    }
  });
});
