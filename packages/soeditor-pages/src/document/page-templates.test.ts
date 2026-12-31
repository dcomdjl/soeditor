// @vitest-environment happy-dom

import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $removeSlot,
  type SerializedEditorState,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import { createEditor } from "@soeditor/core";

import { PagesExtension } from "../extension.js";
import {
  $createPageSectionNode,
  $getPageTemplateFooter,
  $getPageTemplateHeader,
  $getPageTemplateIds,
  $isPageSectionNode,
} from "./page-section-node.js";
import { $getPageStoryAddress } from "./page-story-address.js";
import {
  pageTemplateSlotName,
  parsePageTemplateSlotName,
} from "./page-story.js";
import { $isPageRegionNode } from "./page-region-node.js";
import {
  enabledPageTemplateIds,
  normalizePageTemplateOptions,
  PAGE_TEMPLATE_IDS,
  selectPageTemplateId,
} from "../model/page-template.js";

function createPagesEditor() {
  return createEditor({ extensions: [PagesExtension] });
}

describe("PageSectionNode Word-style header/footer variants", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
  });

  it("uses one namespaced slot grammar restricted to the fixed variants", () => {
    expect(pageTemplateSlotName("header", "default")).toBe("header@default");
    expect(parsePageTemplateSlotName("footer@even")).toEqual({
      kind: "footer",
      templateId: "even",
    });
    expect(parsePageTemplateSlotName("header")).toBeNull();
    expect(parsePageTemplateSlotName("header@first-page")).toBeNull();
    expect(parsePageTemplateSlotName("body@default")).toBeNull();
  });

  it("normalizes and validates the variant switches", () => {
    expect(normalizePageTemplateOptions()).toEqual({
      differentFirstPage: false,
      differentOddEven: false,
      linkHeaderToPrevious: false,
      linkFooterToPrevious: false,
    });
    expect(() =>
      normalizePageTemplateOptions({ first: "cover" } as never),
    ).toThrow(/Unknown page template option first/u);
    expect(() =>
      normalizePageTemplateOptions({ differentOddEven: "yes" } as never),
    ).toThrow(/must be booleans/u);
    expect(
      enabledPageTemplateIds(
        normalizePageTemplateOptions({ differentOddEven: true }),
      ),
    ).toEqual(["default", "even"]);
    const both = normalizePageTemplateOptions({
      differentFirstPage: true,
      differentOddEven: true,
    });
    expect(enabledPageTemplateIds(both)).toEqual(["default", "first", "even"]);
    expect(
      [1, 2, 3, 4].map((pageNumber) =>
        selectPageTemplateId(both, {
          pageNumber,
          sectionPageNumber: pageNumber,
        }),
      ),
    ).toEqual(["first", "even", "default", "even"]);
  });

  it("always persists all variant stories and enables them by switch", () => {
    const editor = createPagesEditor();
    cleanups.push(() => editor.dispose());
    let firstHeaderKey = "";

    editor.update(
      () => {
        const page = $createPageSectionNode();
        $getRoot().clear().append(page);
        expect($getPageTemplateIds(page)).toEqual(["default"]);
        for (const id of PAGE_TEMPLATE_IDS) {
          expect($isPageRegionNode($getPageTemplateHeader(page, id))).toBe(
            true,
          );
          expect($isPageRegionNode($getPageTemplateFooter(page, id))).toBe(
            true,
          );
        }
        const header = $getPageTemplateHeader(page, "first");
        header
          .getFirstChildOrThrow()
          .replace($createParagraphNode().append($createTextNode("Cover")));
        firstHeaderKey = header.getKey();
        page.setPageTemplateOptions({ differentFirstPage: true });
        expect($getPageTemplateIds(page)).toEqual(["default", "first"]);
        page.setPageTemplateOptions({ differentOddEven: true });
        expect(page.getPageTemplateOptions()).toEqual({
          differentFirstPage: true,
          differentOddEven: true,
          linkHeaderToPrevious: false,
          linkFooterToPrevious: false,
        });
      },
      { discrete: true },
    );

    editor.update(
      () => {
        const page = $getRoot().getChildren().find($isPageSectionNode)!;
        page.setPageTemplateOptions({ differentFirstPage: false });
        expect($getPageTemplateIds(page)).toEqual(["default", "even"]);
      },
      { discrete: true },
    );

    editor.getEditorState().read(() => {
      const page = $getRoot().getChildren().find($isPageSectionNode)!;
      // Disabling a variant keeps its story so re-enabling restores it.
      const header = $getPageTemplateHeader(page, "first");
      expect(header.getKey()).toBe(firstHeaderKey);
      expect(header.getTextContent()).toBe("Cover");
      expect($getPageStoryAddress(header)).toMatchObject({
        kind: "header",
        templateId: "first",
      });
    });
  });

  it("round-trips variant stories and switches through serialized state", () => {
    const source = createPagesEditor();
    cleanups.push(() => source.dispose());
    source.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createPageSectionNode({
              templateOptions: { differentFirstPage: true },
            }),
          );
      },
      { discrete: true },
    );
    const json = source.getEditorState().toJSON();

    const restored = createPagesEditor();
    cleanups.push(() => restored.dispose());
    restored.setEditorState(restored.parseEditorState(json));
    restored.getEditorState().read(() => {
      const page = $getRoot().getChildren().find($isPageSectionNode)!;
      expect($getPageTemplateIds(page)).toEqual(["default", "first"]);
      expect(page.getPageTemplateOptions()).toEqual({
        differentFirstPage: true,
        differentOddEven: false,
        linkHeaderToPrevious: false,
        linkFooterToPrevious: false,
      });
    });
  });

  it("rejects sections carrying slots outside the fixed variants", () => {
    const source = createPagesEditor();
    cleanups.push(() => source.dispose());
    source.update(
      () => {
        $getRoot().clear().append($createPageSectionNode());
      },
      { discrete: true },
    );
    const json = structuredClone(
      source.getEditorState().toJSON(),
    ) as SerializedEditorState & {
      root: { children: Array<{ $slots: Record<string, unknown> }> };
    };
    const slots = json.root.children[0]!.$slots;
    slots["header@cover"] = slots["header@first"]!;
    delete slots["header@first"];

    const restored = createPagesEditor();
    cleanups.push(() => restored.dispose());
    expect(() =>
      restored.setEditorState(restored.parseEditorState(json)),
    ).toThrow();
  });

  it("restores a missing variant region before compose", () => {
    const editor = createPagesEditor();
    cleanups.push(() => editor.dispose());

    editor.update(
      () => {
        const page = $createPageSectionNode();
        $getRoot().clear().append(page);
        // Simulate an external edit losing one region: the section transform
        // restores it so every variant keeps a complete header/footer pair.
        $removeSlot(page, pageTemplateSlotName("footer", "even"));
      },
      { discrete: true },
    );

    editor.getEditorState().read(() => {
      const page = $getRoot().getChildren().find($isPageSectionNode)!;
      expect($isPageRegionNode($getPageTemplateFooter(page, "even"))).toBe(
        true,
      );
    });
  });
});
