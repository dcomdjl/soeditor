import { describe, expect, it } from "vitest";

import {
  composePagesDocumentForTest as composePagesDocument,
  createFlow,
  formatWithBodyHeight,
} from "../tests/support/pages-composition-fixtures.js";
import { pageTemplateForId, selectPageTemplate } from "./page-template.js";
import type { PageSectionSpec } from "./pages-compose-types.js";
import type { PageTemplateOptionsInput } from "../model/page-template.js";
import { normalizePageTemplateOptions } from "../model/page-template.js";

const ALL_TEMPLATES = new Map([
  ["default", { headerFlowId: "header", footerFlowId: "footer" }],
  ["first", { headerFlowId: "first-header", footerFlowId: "first-footer" }],
  ["even", { headerFlowId: "even-header", footerFlowId: "even-footer" }],
]);

/** Mirrors document-spec: only enabled variants are composed. */
function templateSection(
  options: PageTemplateOptionsInput = {},
): PageSectionSpec {
  const templateOptions = normalizePageTemplateOptions(options);
  const templates = new Map(
    [...ALL_TEMPLATES].filter(
      ([id]) =>
        id === "default" ||
        (id === "first" && templateOptions.differentFirstPage) ||
        (id === "even" && templateOptions.differentOddEven),
    ),
  );
  return {
    key: "section",
    format: formatWithBodyHeight(20, 140),
    bodyFlowId: "body",
    templates,
    templateOptions,
  };
}

function templateFlows() {
  return [
    createFlow(
      "body",
      "body-story",
      Array.from({ length: 4 }, (_, index) => `block-${index}`),
      100,
    ),
    createFlow("header", "header-story", ["default-header"], 100),
    createFlow("footer", "footer-story", ["default-footer"], 100),
    createFlow("first-header", "first-header-story", ["first-header"], 100),
    createFlow("first-footer", "first-footer-story", ["first-footer"], 100),
    createFlow("even-header", "even-header-story", ["even-header"], 100),
    createFlow("even-footer", "even-footer-story", ["even-footer"], 100),
  ];
}

describe("Pages Word-style header/footer variants", () => {
  it("selects first/even/default variants per physical page", () => {
    const section = templateSection({
      differentFirstPage: true,
      differentOddEven: true,
    });
    const plan = composePagesDocument([section], templateFlows(), {
      viewportWidth: 220,
    });

    expect(plan.pages).toHaveLength(4);
    expect(plan.pages.map((page) => page.templateId)).toEqual([
      "first",
      "even",
      "default",
      "even",
    ]);
    expect(
      plan.pages.map(
        (page) =>
          page.target.placements.find((placement) =>
            placement.id.endsWith(":header"),
          )?.flowId,
      ),
    ).toEqual(["first-header", "even-header", "header", "even-header"]);
  });

  it("uses the default variant on every page when no switch is on", () => {
    const plan = composePagesDocument([templateSection()], templateFlows(), {
      viewportWidth: 220,
    });
    expect(plan.pages.map((page) => page.templateId)).toEqual([
      "default",
      "default",
      "default",
      "default",
    ]);
  });

  it("rebuilds only the affected page when a switch changes", () => {
    const flows = templateFlows();
    const first = composePagesDocument(
      [templateSection({ differentFirstPage: true })],
      flows,
      { viewportWidth: 220 },
    );
    expect(first.pages[0]!.templateId).toBe("first");
    const reassigned = composePagesDocument(
      [templateSection()],
      flows,
      {
        viewportWidth: 220,
      },
      first,
    );
    expect(reassigned.visualPageStats).toEqual({
      totalPages: 4,
      reusedPages: 3,
      rebuiltPages: 1,
      fieldIndexScannedPages: 0,
    });
    expect(reassigned.pages[0]).not.toBe(first.pages[0]);
    expect(reassigned.pages[0]!.templateId).toBe("default");
  });

  it("resolves variant flows and applies the Word selection rule", () => {
    const section = templateSection({
      differentFirstPage: true,
      differentOddEven: true,
    });
    expect(pageTemplateForId(section, "even")).toEqual({
      id: "even",
      headerFlowId: "even-header",
      footerFlowId: "even-footer",
    });
    expect(pageTemplateForId(templateSection(), "even")).toBeNull();

    expect(
      selectPageTemplate(templateSection(), {
        pageNumber: 1,
        sectionPageNumber: 1,
      }).id,
    ).toBe("default");
    expect(
      selectPageTemplate(templateSection({ differentFirstPage: true }), {
        pageNumber: 1,
        sectionPageNumber: 1,
      }).id,
    ).toBe("first");
    expect(
      selectPageTemplate(templateSection({ differentOddEven: true }), {
        pageNumber: 2,
        sectionPageNumber: 2,
      }).id,
    ).toBe("even");
    // A section starting on an even page: first-page wins over parity.
    expect(
      selectPageTemplate(section, { pageNumber: 2, sectionPageNumber: 1 }).id,
    ).toBe("first");
    // Without different-first-page the first page follows parity.
    expect(
      selectPageTemplate(templateSection({ differentOddEven: true }), {
        pageNumber: 2,
        sectionPageNumber: 1,
      }).id,
    ).toBe("even");
  });

  it("reserves header space per page so a tall first-page header only shrinks page 1", () => {
    const section: PageSectionSpec = {
      ...templateSection({ differentFirstPage: true }),
      format: formatWithBodyHeight(100, 140),
    };
    const flows = [
      createFlow(
        "body",
        "body-story",
        Array.from({ length: 10 }, (_, index) => `b${index}`),
        100,
      ),
      createFlow("header", "header-story", ["h"], 100),
      createFlow("footer", "footer-story", [], 100),
      createFlow("first-header", "first-header-story", ["c1", "c2", "c3"], 100),
      createFlow("first-footer", "first-footer-story", [], 100),
    ];
    const capacities = (spec: PageSectionSpec) =>
      composePagesDocument([spec], flows, { viewportWidth: 220 })
        .sectionArtifacts.get("section")!
        .bodyFragmentation.fragments.map(
          (fragment) => fragment.fragmentainer.blockSize,
        );
    const plain = capacities({
      ...templateSection(),
      format: section.format,
    });
    const withFirst = capacities(section);
    // Only page 1 pays for the taller first-page header; later pages keep the
    // default template's capacity instead of a section-wide maximum.
    expect(new Set(plain).size).toBe(1);
    expect(withFirst[0]).toBeLessThan(plain[0] as number);
    expect(withFirst.slice(1)).toEqual(
      Array.from({ length: withFirst.length - 1 }, () => plain[0]),
    );
    const plan = composePagesDocument([section], flows, { viewportWidth: 220 });
    expect(plan.pages[0]!.templateId).toBe("first");
    expect(
      plan.pages.slice(1).every((page) => page.templateId === "default"),
    ).toBe(true);
    const layouts = plan.sectionArtifacts.get("section")!.regionLayouts;
    expect(layouts.get("first")!.bodyTop).toBeGreaterThan(
      layouts.get("default")!.bodyTop,
    );
  });
});
