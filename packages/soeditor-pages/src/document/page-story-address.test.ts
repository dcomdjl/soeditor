import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $isElementNode,
} from "lexical";
import { describe, expect, it } from "vitest";

import { createEditor } from "@soeditor/core";

import { PagesExtension } from "../extension.js";
import { $getPagesActiveEditingRegion } from "../editing/active-region.js";
import {
  $getPageFooter,
  $getPageHeader,
  $createPageSectionNode,
} from "./page-section-node.js";
import { $getPageStoryAddress } from "./page-story-address.js";

describe("Pages document story address", () => {
  it("resolves body/header/footer from one canonical Lexical topology owner", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    try {
      editor.update(
        () => {
          const page = $createPageSectionNode();
          const body = page.getFirstChild();
          const header = $getPageHeader(page).getFirstChild();
          const footer = $getPageFooter(page).getFirstChild();
          if (
            !$isElementNode(body) ||
            !$isElementNode(header) ||
            !$isElementNode(footer)
          ) {
            throw new Error("expected canonical page story paragraphs");
          }
          const bodyText = $createTextNode("body");
          const headerText = $createTextNode("header");
          const footerText = $createTextNode("footer");
          body.append(bodyText);
          header.append(headerText);
          footer.append(footerText);
          $getRoot().clear().append(page);

          const bodyAddress = $getPageStoryAddress(bodyText);
          const headerAddress = $getPageStoryAddress(headerText);
          const footerAddress = $getPageStoryAddress(footerText);

          expect(bodyAddress?.kind).toBe("body");
          expect(bodyAddress?.section.getKey()).toBe(page.getKey());
          expect(headerAddress?.kind).toBe("header");
          expect(headerAddress?.section.getKey()).toBe(page.getKey());
          expect(
            headerAddress?.kind === "header"
              ? headerAddress.templateId
              : undefined,
          ).toBe("default");
          expect(footerAddress?.kind).toBe("footer");
          expect(footerAddress?.section.getKey()).toBe(page.getKey());
          expect(
            footerAddress?.kind === "footer"
              ? footerAddress.templateId
              : undefined,
          ).toBe("default");

          const detached = $createParagraphNode().append(
            $createTextNode("detached"),
          );
          expect($getPageStoryAddress(detached)).toBeNull();
        },
        { discrete: true },
      );
    } finally {
      editor.dispose();
    }
  });

  it("derives active slot identity from section + template + kind without persisting region node identity", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    try {
      editor.update(
        () => {
          const page = $createPageSectionNode();
          const header = $getPageHeader(page).getFirstChild();
          if (!$isElementNode(header)) {
            throw new Error("expected canonical page header paragraph");
          }
          header.append($createTextNode("header"));
          $getRoot().clear().append(page);
          header.selectEnd();

          expect($getPagesActiveEditingRegion()).toEqual({
            kind: "header",
            sectionKey: page.getKey(),
            templateId: "default",
          });
          expect($getPagesActiveEditingRegion()).not.toHaveProperty(
            "regionKey",
          );
        },
        { discrete: true },
      );
    } finally {
      editor.dispose();
    }
  });
});
