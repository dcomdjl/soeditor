// @vitest-environment happy-dom

import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $setSelection,
  CLEAR_HISTORY_COMMAND,
  HISTORY_PUSH_TAG,
  REDO_COMMAND,
  type SerializedEditorState,
  type SerializedElementNode,
  UNDO_COMMAND,
} from "lexical";
import { describe, expect, it } from "vitest";

import { createEditor } from "@soeditor/core";
import {
  TableExtension,
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableRowNode,
} from "@lexical/table";

import {
  $getBlockPaginationPolicy,
  $setBlockPaginationPolicy,
  DEFAULT_BLOCK_PAGINATION_POLICY,
  normalizeBlockPaginationPolicy,
} from "./block-pagination-policy.js";
import { PagesExtension } from "../extension.js";
import {
  $createPageSectionNode,
  $getPageFooter,
  $getPageHeader,
  $isPageSectionNode,
} from "../document/page-section-node.js";

describe("BlockPaginationPolicy", () => {
  it("round-trips through ordinary Lexical NodeState serialization", () => {
    const source = createEditor({ extensions: [PagesExtension] });
    source.update(
      () => {
        const page = $createPageSectionNode();
        const paragraph = $createParagraphNode().append(
          $createTextNode("diagnosis"),
        );
        $setBlockPaginationPolicy(paragraph, {
          breakBefore: true,
          keepTogether: true,
          keepWithNext: true,
          orphanLines: 2,
          widowLines: 3,
        });
        page.clear().append(paragraph);
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );

    const json = source.getEditorState().toJSON();
    const serializedPage = json.root.children[0] as SerializedElementNode;
    const serializedParagraph = serializedPage.children[0] as
      | (SerializedElementNode & {
          readonly $?: { readonly soeditorPagePolicy?: unknown };
        })
      | undefined;
    expect(serializedParagraph?.$?.soeditorPagePolicy).toEqual({
      breakBefore: true,
      keepTogether: true,
      keepWithNext: true,
      orphanLines: 2,
      widowLines: 3,
    });

    const restored = createEditor({ extensions: [PagesExtension] });
    restored.setEditorState(restored.parseEditorState(json));
    restored.getEditorState().read(() => {
      const page = $getRoot().getFirstChild();
      if (!$isPageSectionNode(page)) {
        throw new Error("expected restored PageSectionNode");
      }
      const paragraph = page.getFirstChild();
      if (!$isElementNode(paragraph)) {
        throw new Error("expected restored body paragraph");
      }
      expect($getBlockPaginationPolicy(paragraph)).toEqual({
        breakBefore: true,
        keepTogether: true,
        keepWithNext: true,
        orphanLines: 2,
        widowLines: 3,
      });
    });

    source.dispose();
    restored.dispose();
  });

  it("participates in the same Lexical undo and redo history as body text", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    let paragraphKey = "";
    editor.update(
      () => {
        const page = $createPageSectionNode();
        const paragraph = $createParagraphNode().append(
          $createTextNode("diagnosis"),
        );
        paragraphKey = paragraph.getKey();
        page.clear().append(paragraph);
        $getRoot().clear().append(page);
        paragraph.selectEnd();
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
    editor.update(
      () => {
        const paragraph = $getNodeByKey(paragraphKey);
        if (!$isElementNode(paragraph)) {
          throw new Error("expected body paragraph");
        }
        $setBlockPaginationPolicy(paragraph, { keepWithNext: true });
      },
      { discrete: true },
    );

    editor.getEditorState().read(() => {
      const paragraph = $getNodeByKey(paragraphKey);
      if (!$isElementNode(paragraph)) {
        throw new Error("expected body paragraph after policy update");
      }
      expect($getBlockPaginationPolicy(paragraph).keepWithNext).toBe(true);
    });

    expect(editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    editor.read(() => undefined);
    editor.getEditorState().read(() => {
      const paragraph = $getNodeByKey(paragraphKey);
      if (!$isElementNode(paragraph)) {
        throw new Error("expected body paragraph after undo");
      }
      expect($getBlockPaginationPolicy(paragraph).keepWithNext).toBe(false);
    });

    expect(editor.dispatchCommand(REDO_COMMAND, undefined)).toBe(true);
    editor.read(() => undefined);
    editor.getEditorState().read(() => {
      const paragraph = $getNodeByKey(paragraphKey);
      if (!$isElementNode(paragraph)) {
        throw new Error("expected body paragraph after redo");
      }
      expect($getBlockPaginationPolicy(paragraph).keepWithNext).toBe(true);
    });
    editor.dispose();
  });

  it("validates policy values at the document boundary", () => {
    expect(normalizeBlockPaginationPolicy()).toEqual(
      DEFAULT_BLOCK_PAGINATION_POLICY,
    );
    expect(() =>
      normalizeBlockPaginationPolicy({ orphanLines: 0 }),
    ).toThrowError("orphanLines must be an integer between 1 and 100");
    expect(() =>
      normalizeBlockPaginationPolicy({ widowLines: 101 }),
    ).toThrowError("widowLines must be an integer between 1 and 100");
  });

  it("rejects a non-default policy on a nested structural descendant before composition", () => {
    const editor = createEditor({
      extensions: [PagesExtension, TableExtension],
    });
    let nestedParagraphKey = "";
    editor.update(
      () => {
        const page = $createPageSectionNode();
        const table = $createTableNodeWithDimensions(1, 1, false);
        const row = table.getFirstChild();
        if (!$isTableRowNode(row)) {
          throw new Error("expected table row");
        }
        const cell = row.getFirstChild();
        if (!$isTableCellNode(cell)) {
          throw new Error("expected table cell");
        }
        const paragraph = cell.getFirstChild();
        if (!$isElementNode(paragraph)) {
          throw new Error("expected table cell paragraph");
        }
        nestedParagraphKey = paragraph.getKey();
        page.clear().append(table);
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );

    expect(() =>
      editor.update(
        () => {
          const paragraph = $getNodeByKey(nestedParagraphKey);
          if (!$isElementNode(paragraph)) {
            throw new Error("expected nested paragraph");
          }
          $setBlockPaginationPolicy(paragraph, { breakBefore: true });
        },
        { discrete: true },
      ),
    ).toThrowError(/must target a direct PageSectionNode body block/);

    editor.getEditorState().read(() => {
      const paragraph = $getNodeByKey(nestedParagraphKey);
      if (!$isElementNode(paragraph)) {
        throw new Error("expected nested paragraph after rejected update");
      }
      expect($getBlockPaginationPolicy(paragraph)).toEqual(
        DEFAULT_BLOCK_PAGINATION_POLICY,
      );
    });
    editor.dispose();
  });

  it("rejects a preconfigured nested policy when PageSection structure attaches", () => {
    const editor = createEditor({
      extensions: [PagesExtension, TableExtension],
    });

    expect(() =>
      editor.update(
        () => {
          const page = $createPageSectionNode();
          const table = $createTableNodeWithDimensions(1, 1, false);
          const row = table.getFirstChild();
          if (!$isTableRowNode(row)) {
            throw new Error("expected table row");
          }
          const cell = row.getFirstChild();
          if (!$isTableCellNode(cell)) {
            throw new Error("expected table cell");
          }
          const paragraph = cell.getFirstChild();
          if (!$isElementNode(paragraph)) {
            throw new Error("expected table cell paragraph");
          }
          $setBlockPaginationPolicy(paragraph, { keepTogether: true });
          page.clear().append(table);
          $getRoot().clear().append(page);
        },
        { discrete: true },
      ),
    ).toThrowError(/must target a direct PageSectionNode body block/);
    editor.dispose();
  });

  it("rejects a detached policy-bearing block when it attaches to a continuous Root", () => {
    const editor = createEditor({ extensions: [PagesExtension] });

    expect(() =>
      editor.update(
        () => {
          const paragraph = $createParagraphNode().append(
            $createTextNode("continuous"),
          );
          $setBlockPaginationPolicy(paragraph, { keepTogether: true });
          $getRoot().append(paragraph);
        },
        { discrete: true },
      ),
    ).toThrowError(/must target a direct PageSectionNode body block/);
    expect(editor.getEditorState().read(() => $getRoot().isEmpty())).toBe(true);
    editor.dispose();
  });

  it.each(["header", "footer"] as const)(
    "rejects a detached policy-bearing block when it attaches to a PageSection %s slot",
    (slot) => {
      const editor = createEditor({ extensions: [PagesExtension] });
      editor.update(
        () => {
          $getRoot().clear().append($createPageSectionNode());
        },
        { discrete: true },
      );

      expect(() =>
        editor.update(
          () => {
            const page = $getRoot().getFirstChild();
            if (!$isPageSectionNode(page)) {
              throw new Error("expected PageSectionNode");
            }
            const paragraph = $createParagraphNode().append(
              $createTextNode(slot),
            );
            $setBlockPaginationPolicy(paragraph, { breakBefore: true });
            const region =
              slot === "header" ? $getPageHeader(page) : $getPageFooter(page);
            region.append(paragraph);
          },
          { discrete: true },
        ),
      ).toThrowError(/must target a direct PageSectionNode body block/);

      editor.getEditorState().read(() => {
        const page = $getRoot().getFirstChild();
        if (!$isPageSectionNode(page)) {
          throw new Error("expected PageSectionNode after rejected update");
        }
        const region =
          slot === "header" ? $getPageHeader(page) : $getPageFooter(page);
        expect(region.getTextContent()).toBe("");
      });
      editor.dispose();
    },
  );

  it("rejects imported policy state outside a direct PageSection body block", () => {
    const source = createEditor({ extensions: [PagesExtension] });
    source.update(
      () => {
        const page = $createPageSectionNode();
        const paragraph = $createParagraphNode().append(
          $createTextNode("imported"),
        );
        $setBlockPaginationPolicy(paragraph, { keepWithNext: true });
        page.clear().append(paragraph);
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );

    const sourceJSON = source.getEditorState().toJSON();
    const serializedPage = sourceJSON.root
      .children[0] as SerializedElementNode & {
      readonly $slots: Readonly<Record<string, SerializedElementNode>>;
    };
    const policyParagraph = serializedPage.children[0]!;
    const header = serializedPage.$slots["header@default"]!;
    const emptyHeaderParagraph = header.children[0]!;

    const continuousJSON = {
      ...sourceJSON,
      root: {
        ...sourceJSON.root,
        children: [policyParagraph],
      },
    } as SerializedEditorState;
    const continuous = createEditor({ extensions: [PagesExtension] });
    expect(() =>
      continuous.setEditorState(continuous.parseEditorState(continuousJSON)),
    ).toThrowError(/must target a direct PageSectionNode body block/);
    expect(
      continuous.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("");

    const invalidSlottedPage = {
      ...serializedPage,
      children: [emptyHeaderParagraph],
      $slots: {
        ...serializedPage.$slots,
        "header@default": {
          ...header,
          children: [policyParagraph],
        },
      },
    } as typeof serializedPage;
    const headerJSON = {
      ...sourceJSON,
      root: {
        ...sourceJSON.root,
        children: [invalidSlottedPage],
      },
    } as SerializedEditorState;
    const slotted = createEditor({ extensions: [PagesExtension] });
    expect(() =>
      slotted.setEditorState(slotted.parseEditorState(headerJSON)),
    ).toThrowError(/must target a direct PageSectionNode body block/);
    expect(
      slotted.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("");

    source.dispose();
    continuous.dispose();
    slotted.dispose();
  });
});
