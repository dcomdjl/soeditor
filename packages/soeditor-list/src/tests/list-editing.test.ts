import {
  $createListItemNode,
  $createListNode,
  $isListItemNode,
  $isListNode,
  UPDATE_LIST_START_COMMAND,
} from "@lexical/list";
import {
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  INSERT_PARAGRAPH_COMMAND,
} from "lexical";
import { describe, expect, it } from "vitest";

import { createTestEditor, layoutEditorStateForTest } from "@soeditor/testing";

import { TOGGLE_CHECK_LIST_ITEM_COMMAND } from "../editing/commands.js";
import { ListExtension } from "../extension.js";

describe("@soeditor/list official editing integration", () => {
  it("preserves the selected text while indenting and restores ordered values after outdent", () => {
    const editor = createTestEditor(ListExtension);
    let listKey = "";
    let itemKey = "";
    let textKey = "";
    try {
      editor.update(
        () => {
          const text = $createTextNode("second");
          textKey = text.getKey();
          const item = $createListItemNode().append(text);
          itemKey = item.getKey();
          const list = $createListNode("number", 9).append(
            $createListItemNode().append($createTextNode("first")),
            item,
            $createListItemNode().append($createTextNode("third")),
          );
          listKey = list.getKey();
          $getRoot().clear().append(list);
          text.select(1, 4);
          item.setIndent(1);
        },
        { discrete: true },
      );

      expect(
        layoutEditorStateForTest(editor).blocks.map(
          (block) => block.marker?.text,
        ),
      ).toEqual(["9.", "9.", "10."]);
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        expect($isRangeSelection(selection) && selection.getTextContent()).toBe(
          "eco",
        );
        expect($isRangeSelection(selection) && selection.anchor.key).toBe(
          textKey,
        );
      });

      editor.update(
        () => {
          const item = $getNodeByKey(itemKey);
          if (!$isListItemNode(item)) throw new Error("expected list item");
          item.setIndent(0);
          expect(
            editor.dispatchCommand(UPDATE_LIST_START_COMMAND, {
              listNodeKey: listKey,
              newStart: 98,
            }),
          ).toBe(true);
        },
        { discrete: true },
      );
      expect(
        layoutEditorStateForTest(editor).blocks.map(
          (block) => block.marker?.text,
        ),
      ).toEqual(["98.", "99.", "100."]);
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        expect($isRangeSelection(selection) && selection.getTextContent()).toBe(
          "eco",
        );
      });
    } finally {
      editor.dispose();
    }
  });

  it("exits an empty ordered item and preserves numbering of the trailing list", () => {
    const editor = createTestEditor(ListExtension);
    try {
      editor.update(
        () => {
          const empty = $createListItemNode();
          $getRoot()
            .clear()
            .append(
              $createListNode("number", 9).append(
                $createListItemNode().append($createTextNode("first")),
                empty,
                $createListItemNode().append($createTextNode("third")),
              ),
            );
          empty.select();
        },
        { discrete: true },
      );
      editor.update(
        () => {
          expect(
            editor.dispatchCommand(INSERT_PARAGRAPH_COMMAND, undefined),
          ).toBe(true);
        },
        { discrete: true },
      );
      editor.getEditorState().read(() => {
        const children = $getRoot().getChildren();
        expect(children.map((node) => node.getType())).toEqual([
          "list",
          "paragraph",
          "list",
        ]);
        const trailing = children[2];
        expect($isListNode(trailing) && trailing.getStart()).toBe(10);
        const selection = $getSelection();
        expect($isRangeSelection(selection) && selection.anchor.key).toBe(
          children[1]?.getKey(),
        );
      });
      expect(
        layoutEditorStateForTest(editor).blocks.map(
          (block) => block.marker?.text,
        ),
      ).toEqual(["9.", undefined, "10."]);
    } finally {
      editor.dispose();
    }
  });

  it("rejects checklist activation after its list is detached in the same transaction", () => {
    const editor = createTestEditor(ListExtension);
    try {
      editor.update(
        () => {
          const item = $createListItemNode(false).append(
            $createTextNode("task"),
          );
          const list = $createListNode("check").append(item);
          $getRoot().clear().append(list);
          list.remove();
          expect(
            editor.dispatchCommand(TOGGLE_CHECK_LIST_ITEM_COMMAND, {
              nodeKey: item.getKey(),
              expectedChecked: false,
            }),
          ).toBe(false);
          expect(item.getChecked()).toBe(false);
        },
        { discrete: true },
      );
    } finally {
      editor.dispose();
    }
  });
});
