import {
  $createTextNode,
  $createNodeSelection,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isNodeSelection,
  $setSelection,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";
import { createEditor } from "@soeditor/core";
import { PagesExtension } from "../extension.js";
import {
  EDIT_PAGE_REGION_COMMAND,
  EXIT_PAGE_REGION_COMMAND,
} from "../commands.js";
import {
  $createPageSectionNode,
  $getPageTemplateHeader,
} from "../document/page-section-node.js";
import type { PageTemplateId } from "../model/page-template.js";
import { $getPagesActiveEditingRegion } from "./active-region.js";

describe("page story navigation", () => {
  const editors: ReturnType<typeof createEditor>[] = [];
  afterEach(() => editors.splice(0).forEach((editor) => editor.dispose()));
  function setup() {
    const editor = createEditor({ extensions: [PagesExtension] });
    editors.push(editor);
    let sectionKey = "",
      bodyKey = "",
      headerKey = "";
    editor.update(
      () => {
        const section = $createPageSectionNode({
          templateOptions: { differentFirstPage: true },
        });
        sectionKey = section.getKey();
        const body = section.getFirstChild();
        const header = $getPageTemplateHeader(section, "first").getFirstChild();
        if (!$isElementNode(body) || !$isElementNode(header))
          throw new Error("missing paragraphs");
        const text = $createTextNode("body text");
        const heading = $createTextNode("first header");
        bodyKey = text.getKey();
        headerKey = heading.getKey();
        body.append(text);
        header.append(heading);
        $getRoot().clear().append(section);
        text.select(2, 5);
      },
      { discrete: true },
    );
    const enter = (
      kind: "header" | "footer",
      templateId: PageTemplateId = "first",
    ) =>
      editor.update(
        () => {
          expect(
            editor.dispatchCommand(EDIT_PAGE_REGION_COMMAND, {
              sectionKey,
              templateId,
              kind,
            }),
          ).toBe(true);
        },
        { discrete: true },
      );
    return { editor, enter, sectionKey, bodyKey, headerKey };
  }
  it("restores body range and each template region without changing document JSON", () => {
    const { editor, enter, bodyKey, headerKey } = setup();
    const before = editor.getEditorState().toJSON();
    enter("header");
    editor.update(
      () => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) throw new Error("missing range");
        selection.anchor.set(headerKey, 3, "text");
        selection.focus.set(headerKey, 3, "text");
      },
      { discrete: true },
    );
    enter("footer");
    enter("header");
    editor.read(() =>
      expect($getSelection()).toMatchObject({
        anchor: { key: headerKey, offset: 3 },
      }),
    );
    editor.update(
      () =>
        expect(
          editor.dispatchCommand(EXIT_PAGE_REGION_COMMAND, undefined),
        ).toBe(true),
      { discrete: true },
    );
    editor.read(() =>
      expect($getSelection()).toMatchObject({
        anchor: { key: bodyKey, offset: 2 },
        focus: { key: bodyKey, offset: 5 },
      }),
    );
    expect(editor.getEditorState().toJSON()).toEqual(before);
  });
  it("rejects disabled variants and read-only navigation", () => {
    const { editor, sectionKey } = setup();
    editor.update(
      () =>
        expect(
          editor.dispatchCommand(EDIT_PAGE_REGION_COMMAND, {
            sectionKey,
            templateId: "even",
            kind: "header",
          }),
        ).toBe(false),
      { discrete: true },
    );
    editor.setEditable(false);
    editor.update(
      () =>
        expect(
          editor.dispatchCommand(EDIT_PAGE_REGION_COMMAND, {
            sectionKey,
            templateId: "first",
            kind: "header",
          }),
        ).toBe(false),
      { discrete: true },
    );
    editor.read(() =>
      expect($getPagesActiveEditingRegion()).toEqual({ kind: "body" }),
    );
  });
  it("restores a body node selection and safely drops a deleted return target", () => {
    const { editor, enter, bodyKey } = setup();
    editor.update(
      () => {
        const selection = $createNodeSelection();
        selection.add(bodyKey);
        $setSelection(selection);
      },
      { discrete: true },
    );
    enter("header");
    editor.update(
      () => editor.dispatchCommand(EXIT_PAGE_REGION_COMMAND, undefined),
      { discrete: true },
    );
    editor.read(() => {
      const selection = $getSelection();
      expect($isNodeSelection(selection)).toBe(true);
      expect(selection?.getNodes().map((node) => node.getKey())).toEqual([
        bodyKey,
      ]);
    });
    enter("header");
    editor.update(() => $getNodeByKey(bodyKey)?.remove(), { discrete: true });
    editor.update(
      () => editor.dispatchCommand(EXIT_PAGE_REGION_COMMAND, undefined),
      { discrete: true },
    );
    editor.read(() => {
      expect($getPagesActiveEditingRegion()).toEqual({ kind: "body" });
      expect(
        $getSelection()
          ?.getNodes()
          .every((node) => node.isAttached()),
      ).toBe(true);
    });
  });
});
