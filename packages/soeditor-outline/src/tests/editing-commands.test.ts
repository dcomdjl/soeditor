import { createEmptyHistoryState, registerHistory } from "@lexical/history";
import {
  $createHeadingNode,
  $isHeadingNode,
  HeadingNode,
} from "@lexical/rich-text";
import {
  $createTableCellNode,
  $createTableNode,
  $createTableRowNode,
  TableCellNode,
  TableNode,
  TableRowNode,
} from "@lexical/table";
import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isParagraphNode,
  $isRangeSelection,
  UNDO_COMMAND,
} from "lexical";
import { describe, expect, it, vi } from "vitest";

import { createEditor } from "@soeditor/core";

import {
  createOutlineExtension,
  getOutlineOutput,
  OutlineExtension,
  type OutlineSource,
} from "../index.js";

function createTestEditor(
  extension:
    | typeof OutlineExtension
    | ReturnType<typeof createOutlineExtension> = OutlineExtension,
) {
  return createEditor({
    namespace: "outline-editing-test",
    nodes: [HeadingNode, TableNode, TableRowNode, TableCellNode],
    extensions: [extension],
  });
}

describe("@soeditor/outline editing commands & extension output", () => {
  it("supports navigation placements, readonly navigation, and independent subscribe leases", () => {
    const editor = createTestEditor();
    let h1Key = "";
    let h2Key = "";

    editor.update(
      () => {
        const h1 = $createHeadingNode("h1").append($createTextNode("概述"));
        const p1 = $createParagraphNode().append($createTextNode("正文一"));
        const h2 = $createHeadingNode("h2").append($createTextNode("细则"));
        h1Key = h1.getKey();
        h2Key = h2.getKey();
        $getRoot().clear().append(h1, p1, h2);
        p1.selectStart();
      },
      { discrete: true },
    );

    const output = getOutlineOutput(editor);
    expect(output.getSnapshot().activeKey).toBe(h1Key);
    expect(output.getSnapshot().activePath).toEqual([h1Key]);

    // Same listener subscribed twice has independent leases.
    const spy = vi.fn();
    const unsubA = output.subscribe(spy);
    const unsubB = output.subscribe(spy);
    unsubA();

    editor.setEditable(false);
    const navResult = output.navigateTo(h2Key, {
      placement: "end",
      preserveDOMFocus: true,
    });
    expect(navResult).toMatchObject({ status: "navigated", key: h2Key });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(output.getSnapshot().activeKey).toBe(h2Key);
    expect(output.getSnapshot().activePath).toEqual([h1Key, h2Key]);

    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.anchor.offset).toBe(2);
      }
    });

    const selectAllResult = output.navigateTo(h1Key, { placement: "select" });
    expect(selectAllResult.status).toBe("navigated");
    expect(output.navigateTo("missing").status).toBe("not-found");

    unsubB();
    editor.dispose();
    expect(output.navigateTo(h1Key).status).toBe("disposed");
  });

  it("renames headings with stale guard, readonly protection, and single-step undo", () => {
    const editor = createTestEditor();
    const unregisterHistory = registerHistory(
      editor,
      createEmptyHistoryState(),
      300,
    );
    let h1Key = "";
    editor.update(
      () => {
        const text = $createTextNode("原标题");
        text.setFormat("bold");
        const h1 = $createHeadingNode("h1").append(text);
        h1Key = h1.getKey();
        $getRoot().clear().append(h1);
      },
      { discrete: true },
    );

    const output = getOutlineOutput(editor);

    // Stale expectedText is rejected.
    expect(
      output.renameHeading(h1Key, "新标题", { expectedText: "过时文本" }),
    ).toMatchObject({ status: "stale" });

    // Readonly rejects rename.
    editor.setEditable(false);
    expect(output.renameHeading(h1Key, "新标题")).toMatchObject({
      status: "readonly",
    });
    editor.setEditable(true);

    // Valid rename preserves text formatting.
    expect(
      output.renameHeading(h1Key, "  新标题\n一  ", { expectedText: "原标题" }),
    ).toMatchObject({
      status: "committed",
      key: h1Key,
      text: "新标题 一",
    });

    editor.getEditorState().read(() => {
      const node = $getNodeByKey(h1Key);
      expect($isHeadingNode(node)).toBe(true);
      expect(node?.getTextContent()).toBe("新标题 一");
    });

    // Undo restores previous heading text.
    editor.dispatchCommand(UNDO_COMMAND, undefined);
    editor.read(() => {});
    expect(output.getSnapshot().entries[0]?.text).toBe("原标题");

    unregisterHistory();
    editor.dispose();
  });

  it("promotes and demotes headings both individually and with subtree", () => {
    const editor = createTestEditor();
    let h2Key = "";
    let h3Key = "";
    let h4Key = "";
    let siblingH2Key = "";

    editor.update(
      () => {
        const h1 = $createHeadingNode("h1").append($createTextNode("根"));
        const h2 = $createHeadingNode("h2").append($createTextNode("节一"));
        const p = $createParagraphNode().append($createTextNode("正文"));
        const h3 = $createHeadingNode("h3").append($createTextNode("小节"));
        const h4 = $createHeadingNode("h4").append($createTextNode("细节"));
        const siblingH2 = $createHeadingNode("h2").append(
          $createTextNode("节二"),
        );
        h2Key = h2.getKey();
        h3Key = h3.getKey();
        h4Key = h4.getKey();
        siblingH2Key = siblingH2.getKey();
        $getRoot().clear().append(h1, h2, p, h3, h4, siblingH2);
      },
      { discrete: true },
    );

    const output = getOutlineOutput(editor);
    const demoteRes = output.demoteHeading(h2Key, { includeSubtree: true });
    expect(demoteRes.status).toBe("committed");
    expect(demoteRes.level).toBe(3);
    expect(demoteRes.affectedKeys).toHaveLength(3);

    expect(output.getSnapshot().entries.map((e) => [e.text, e.level])).toEqual([
      ["根", 1],
      ["节一", 3],
      ["小节", 4],
      ["细节", 5],
      ["节二", 2],
    ]);

    // Promote subtree back.
    const newH2Key = output.getSnapshot().entries[1]!.key;
    const promoteRes = output.promoteHeading(newH2Key, {
      includeSubtree: true,
    });
    expect(promoteRes.status).toBe("committed");
    expect(output.getSnapshot().entries.map((e) => [e.text, e.level])).toEqual([
      ["根", 1],
      ["节一", 2],
      ["小节", 3],
      ["细节", 4],
      ["节二", 2],
    ]);

    // Already H1 -> promote returns noop.
    const rootKey = output.getSnapshot().entries[0]!.key;
    expect(output.promoteHeading(rootKey).status).toBe("noop");
    expect(h3Key).not.toBe("");
    expect(h4Key).not.toBe("");
    expect(siblingH2Key).not.toBe("");
    editor.dispose();
  });

  it("removes headings by converting to paragraph or deleting entire section", () => {
    const editor = createTestEditor();
    let h1Key = "";
    let h2Key = "";

    editor.update(
      () => {
        const h1 = $createHeadingNode("h1").append($createTextNode("章一"));
        const p1 = $createParagraphNode().append($createTextNode("正文一"));
        const h2 = $createHeadingNode("h1").append($createTextNode("章二"));
        const p2 = $createParagraphNode().append($createTextNode("正文二"));
        h1Key = h1.getKey();
        h2Key = h2.getKey();
        $getRoot().clear().append(h1, p1, h2, p2);
      },
      { discrete: true },
    );

    const output = getOutlineOutput(editor);

    // Google Docs "Remove from outline" converts heading to paragraph preserving text.
    const convertRes = output.removeHeading(h1Key, {
      mode: "convert-to-paragraph",
    });
    expect(convertRes.status).toBe("committed");
    expect(output.getSnapshot().entries.map((e) => e.text)).toEqual(["章二"]);
    editor.getEditorState().read(() => {
      const first = $getRoot().getFirstChild();
      expect($isParagraphNode(first)).toBe(true);
      expect(first?.getTextContent()).toBe("章一");
    });

    // Delete entire section removes heading + body.
    const deleteRes = output.removeHeading(h2Key, { mode: "delete-section" });
    expect(deleteRes.status).toBe("committed");
    expect(output.getSnapshot().entries).toHaveLength(0);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((n) => n.getTextContent()),
      ).toEqual(["章一", "正文一"]);
    });

    editor.dispose();
  });

  it("moves whole sections cleanly, supports undo, and rejects invalid/nested moves", () => {
    const editor = createTestEditor();
    const unregisterHistory = registerHistory(
      editor,
      createEmptyHistoryState(),
      300,
    );
    let h1A = "";
    let h2A1 = "";
    let h1B = "";
    let nestedHeadingKey = "";

    editor.update(
      () => {
        const a = $createHeadingNode("h1").append($createTextNode("A"));
        const aBody = $createParagraphNode().append($createTextNode("A-body"));
        const aSub = $createHeadingNode("h2").append($createTextNode("A.1"));
        const b = $createHeadingNode("h1").append($createTextNode("B"));
        const bBody = $createParagraphNode().append($createTextNode("B-body"));

        const table = $createTableNode();
        const row = $createTableRowNode();
        const cell = $createTableCellNode(0);
        const nested = $createHeadingNode("h3").append(
          $createTextNode("TableHeading"),
        );
        cell.append(nested);
        row.append(cell);
        table.append(row);

        h1A = a.getKey();
        h2A1 = aSub.getKey();
        h1B = b.getKey();
        nestedHeadingKey = nested.getKey();
        $getRoot().clear().append(a, aBody, aSub, b, bBody, table);
      },
      { discrete: true },
    );

    const output = getOutlineOutput(editor);

    // Moving A into its own child A.1 is rejected as invalid.
    expect(output.moveSection(h1A, h2A1, "before").status).toBe("invalid");

    // Moving a table-nested heading is rejected as unsupported.
    expect(output.moveSectionByStep(nestedHeadingKey, "up").status).toBe(
      "unsupported",
    );

    // Move section B up (before A).
    const moveRes = output.moveSectionByStep(h1B, "up");
    expect(moveRes.status).toBe("committed");

    editor.getEditorState().read(() => {
      const texts = $getRoot()
        .getChildren()
        .map((n) => n.getTextContent().trim());
      expect(texts).toEqual([
        "B",
        "B-body",
        "TableHeading",
        "A",
        "A-body",
        "A.1",
      ]);
    });

    // Undo restores original order in a single step.
    editor.dispatchCommand(UNDO_COMMAND, undefined);
    editor.read(() => {
      const texts = $getRoot()
        .getChildren()
        .map((n) => n.getTextContent().trim());
      expect(texts).toEqual([
        "A",
        "A-body",
        "A.1",
        "B",
        "B-body",
        "TableHeading",
      ]);
    });

    unregisterHistory();
    editor.dispose();
  });

  it("supports custom outline sources and maxEntries truncation", () => {
    const customSource: OutlineSource = {
      id: "custom-marker",
      priority: 10,
      match(node) {
        if ($isParagraphNode(node) && node.getTextContent().startsWith("## ")) {
          return {
            kind: "marker",
            level: 2,
            text: node.getTextContent().slice(3),
          };
        }
        return null;
      },
    };

    const editor = createTestEditor(
      createOutlineExtension({
        maxEntries: 2,
        sources: [customSource],
      }),
    );

    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createHeadingNode("h1").append($createTextNode("主标题")),
            $createParagraphNode().append($createTextNode("## 自定义节点")),
            $createHeadingNode("h1").append($createTextNode("超出预算标题")),
          );
      },
      { discrete: true },
    );

    const output = getOutlineOutput(editor);
    const snap = output.getSnapshot();
    expect(snap.truncated).toBe(true);
    expect(snap.entries.map((e) => [e.sourceId, e.text, e.level])).toEqual([
      ["@soeditor/outline/heading", "主标题", 1],
      ["custom-marker", "自定义节点", 2],
    ]);
    expect(snap.diagnostics).toContainEqual(
      expect.objectContaining({ code: "TRUNCATED" }),
    );
    // Custom source defaults to readonly structural capabilities.
    expect(snap.entries[1]?.capabilities.rename).toBe(false);
    expect(output.renameHeading(snap.entries[1]!.key, "改名").status).toBe(
      "unsupported",
    );

    editor.dispose();
  });
});
