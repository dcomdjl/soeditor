// @vitest-environment happy-dom

import {
  $createTextNode,
  $getRoot,
  $isElementNode,
  $isTextNode,
  configExtension,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import { createEditor } from "@soeditor/core";
import {
  CONFIGURE_PAGE_NUMBERS_COMMAND,
  EDIT_PAGE_REGION_COMMAND,
  INSERT_SECTION_BREAK_COMMAND,
  MERGE_PAGE_SECTION_COMMAND,
  REMOVE_PAGE_REGION_COMMAND,
  SET_PAGE_REGION_LINK_COMMAND,
  UPDATE_PAGE_FORMAT_COMMAND,
  UPDATE_PAGE_NUMBERING_COMMAND,
} from "../commands.js";
import {
  $createPageSectionNode,
  $getPageFooter,
  $getPageHeader,
  $isPageSectionNode,
} from "../document/page-section-node.js";
import {
  $getAllPageSections,
  $resolveEffectivePageRegion,
} from "../document/section-inheritance.js";
import { $getPagesActiveEditingRegion } from "../editing/active-region.js";
import { PagesExtension } from "../extension.js";

describe("Pages section editing, cross-section linking, and OEM policies", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
  });

  it("splits and merges sections while preserving linked header/footer defaults", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());

    editor.update(
      () => {
        const section = $createPageSectionNode();
        const body = section.getFirstChild();
        if (!$isElementNode(body)) throw new Error("expected body paragraph");
        const text = $createTextNode("PartOnePartTwo");
        body.append(text);
        const headerParagraph = $getPageHeader(section).getFirstChild();
        if (!$isElementNode(headerParagraph))
          throw new Error("expected header");
        headerParagraph.append(
          $createTextNode("XX 海岸徒步行程记录").toggleFormat("bold"),
        );
        $getRoot().clear().append(section);
        text.select(7, 7);
      },
      { discrete: true },
    );

    let dispatched = false;
    editor.update(
      () => {
        dispatched = editor.dispatchCommand(INSERT_SECTION_BREAK_COMMAND, {
          sectionStart: "next",
        });
      },
      { discrete: true },
    );
    expect(dispatched).toBe(true);

    let section2Key = "";
    editor.getEditorState().read(() => {
      const sections = $getAllPageSections();
      expect(sections).toHaveLength(2);
      expect(sections[0]!.getFirstChild()?.getTextContent()).toBe("PartOne");
      expect(sections[1]!.getFirstChild()?.getTextContent()).toBe("PartTwo");
      expect(sections[1]!.getPageTemplateOptions()).toMatchObject({
        linkHeaderToPrevious: true,
        linkFooterToPrevious: true,
      });
      const resolved = $resolveEffectivePageRegion(
        sections[1]!,
        "header",
        "default",
      );
      expect(resolved.linkedFromPrevious).toBe(true);
      expect(resolved.ownerSection.getKey()).toBe(sections[0]!.getKey());
      expect(resolved.region.getTextContent()).toBe("XX 海岸徒步行程记录");
      section2Key = sections[1]!.getKey();
    });

    // Unlinking section 2 clones upstream header content into section 2.
    editor.update(
      () => {
        dispatched = editor.dispatchCommand(SET_PAGE_REGION_LINK_COMMAND, {
          sectionKey: section2Key,
          kind: "header",
          linked: false,
        });
      },
      { discrete: true },
    );
    expect(dispatched).toBe(true);

    editor.getEditorState().read(() => {
      const sections = $getAllPageSections();
      expect(sections[1]!.getPageTemplateOptions().linkHeaderToPrevious).toBe(
        false,
      );
      const original = $getPageHeader(sections[0]!).getFirstDescendant();
      const cloned = $getPageHeader(sections[1]!).getFirstDescendant();
      if (!$isTextNode(original) || !$isTextNode(cloned))
        throw new Error("Expected both header texts");
      expect(cloned.getKey()).not.toBe(original.getKey());
      expect(cloned.hasFormat("bold")).toBe(true);
      expect($getPageHeader(sections[1]!).getTextContent()).toBe(
        "XX 海岸徒步行程记录",
      );
    });

    // Document-wide format update applies to both sections in one command.
    editor.update(
      () => {
        dispatched = editor.dispatchCommand(UPDATE_PAGE_FORMAT_COMMAND, {
          scope: "document",
          format: { pageColor: "#fefce8" },
        });
      },
      { discrete: true },
    );
    expect(dispatched).toBe(true);
    editor.getEditorState().read(() => {
      for (const section of $getAllPageSections()) {
        expect(section.getPageFormat().pageColor).toBe("#fefce8");
      }
    });

    // Merging section 2 back into section 1 preserves all body content.
    editor.update(
      () => {
        dispatched = editor.dispatchCommand(MERGE_PAGE_SECTION_COMMAND, {
          sectionKey: section2Key,
        });
      },
      { discrete: true },
    );
    expect(dispatched).toBe(true);
    editor.getEditorState().read(() => {
      const sections = $getAllPageSections();
      expect(sections).toHaveLength(1);
      expect(sections[0]!.getTextContent()).toContain("PartOne");
      expect(sections[0]!.getTextContent()).toContain("PartTwo");
    });
  });

  it("enforces OEM editingPolicy locks across commands and direct selection", () => {
    let headerLocked = true;
    const editor = createEditor({
      extensions: [
        configExtension(PagesExtension, {
          editingPolicy: {
            canEditHeader: () => !headerLocked,
            canModifyPageSetup: () => !headerLocked,
          },
        }),
      ],
    });
    cleanups.push(() => editor.dispose());

    let sectionKey = "";
    editor.update(
      () => {
        const section = $createPageSectionNode();
        sectionKey = section.getKey();
        $getRoot().clear().append(section);
        section.selectStart();
      },
      { discrete: true },
    );

    // Locked header rejects command entry and format updates.
    expect(
      editor.dispatchCommand(EDIT_PAGE_REGION_COMMAND, {
        sectionKey,
        kind: "header",
      }),
    ).toBe(false);
    expect(
      editor.dispatchCommand(UPDATE_PAGE_FORMAT_COMMAND, {
        sectionKey,
        format: { orientation: "landscape" },
      }),
    ).toBe(false);

    // Even direct programmatic selection into a locked header bounces back to body.
    editor.update(
      () => {
        const section = $getRoot().getFirstChild();
        if ($isPageSectionNode(section)) {
          $getPageHeader(section).selectStart();
        }
      },
      { discrete: true },
    );
    expect(editor.read(() => $getPagesActiveEditingRegion().kind)).toBe("body");

    // Switching to template-design mode dynamically unlocks header editing.
    headerLocked = false;
    expect(
      editor.dispatchCommand(EDIT_PAGE_REGION_COMMAND, {
        sectionKey,
        kind: "header",
      }),
    ).toBe(true);
    expect(editor.read(() => $getPagesActiveEditingRegion().kind)).toBe(
      "header",
    );
  });

  it("configures page numbers in one step and supports region removal", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());

    let sectionKey = "";
    editor.update(
      () => {
        const section = $createPageSectionNode();
        sectionKey = section.getKey();
        $getRoot().clear().append(section);
        section.selectStart();
      },
      { discrete: true },
    );

    let dispatched = false;
    editor.update(
      () => {
        dispatched = editor.dispatchCommand(CONFIGURE_PAGE_NUMBERS_COMMAND, {
          sectionKey,
          region: "footer",
          alignment: "center",
          showOnFirstPage: false,
          startAt: 3,
          format: "decimal",
          includeTotalPages: true,
        });
      },
      { discrete: true },
    );
    expect(dispatched).toBe(true);

    editor.getEditorState().read(() => {
      const section = $getAllPageSections()[0]!;
      expect(section.getPageTemplateOptions().differentFirstPage).toBe(true);
      expect(section.getPageNumbering()).toEqual({
        mode: "restart",
        startAt: 3,
        format: "decimal",
      });
      expect($getPageFooter(section).getTextContent()).toBe(
        "{PAGE} / {NUMPAGES}",
      );
      expect($getPagesActiveEditingRegion().kind).toBe("footer");
    });

    editor.update(
      () => {
        dispatched = editor.dispatchCommand(UPDATE_PAGE_NUMBERING_COMMAND, {
          sectionKey,
          numbering: { format: "chinese-simplified" },
        });
      },
      { discrete: true },
    );
    expect(dispatched).toBe(true);
    expect(
      editor.read(() => $getAllPageSections()[0]!.getPageNumbering().format),
    ).toBe("chinese-simplified");

    editor.update(
      () => {
        dispatched = editor.dispatchCommand(REMOVE_PAGE_REGION_COMMAND, {
          sectionKey,
          kind: "footer",
        });
      },
      { discrete: true },
    );
    expect(dispatched).toBe(true);
    editor.getEditorState().read(() => {
      const section = $getAllPageSections()[0]!;
      expect($getPageFooter(section).getTextContent()).toBe("");
      expect($getPagesActiveEditingRegion().kind).toBe("body");
    });
  });
});
