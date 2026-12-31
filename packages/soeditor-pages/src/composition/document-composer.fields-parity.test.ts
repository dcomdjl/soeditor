import { describe, expect, it } from "vitest";

import {
  composePagesDocumentForTest as composePagesDocument,
  createAtomFlow,
  createFlow,
  formatWithBodyHeight,
} from "../tests/support/pages-composition-fixtures.js";
import { DEFAULT_PAGE_TEMPLATE_ID } from "../model/page-template.js";

describe("Pages fields and parity composition", () => {
  it("evaluates page-number and total-pages fields per physical page", () => {
    const body = createFlow(
      "body",
      "body-story",
      Array.from({ length: 12 }, (_, index) => `block-${index}`),
      100,
    );
    const header = createAtomFlow(
      "header",
      "header-story",
      [
        { key: "page-number-field", length: 1 },
        { key: "total-pages-field", length: 1 },
      ],
      100,
    );
    const footer = createFlow("footer", "footer-story", ["footer"], 100);
    const section = {
      key: "section",
      format: formatWithBodyHeight(20, 140),
      bodyFlowId: body.id,
      templates: new Map([
        ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
      ]),
      pageFields: [
        {
          key: "page-number-field",
          kind: "page-number",
          reservedDigits: 1,
          alignment: "end",
          region: "header",
          templateId: DEFAULT_PAGE_TEMPLATE_ID,
        },
        {
          key: "total-pages-field",
          kind: "total-pages",
          reservedDigits: 1,
          alignment: "center",
          region: "header",
          templateId: DEFAULT_PAGE_TEMPLATE_ID,
        },
      ],
    } as const;
    const plan = composePagesDocument([section], [body, header, footer], {
      viewportWidth: 220,
    });

    expect(plan.pages).toHaveLength(12);
    const replacements = plan.pages.map((page) => {
      const fragment = page.target.placements.find(
        (candidate) => candidate.flowId === header.id,
      );
      return new Map(
        fragment?.textReplacements?.map((replacement) => [
          replacement.atomKey,
          replacement,
        ]),
      );
    });
    expect(replacements[0]?.get("page-number-field")).toEqual({
      atomKey: "page-number-field",
      text: "1",
      alignment: "end",
    });
    expect(replacements[0]?.get("total-pages-field")).toEqual({
      atomKey: "total-pages-field",
      text: "12",
      alignment: "center",
    });
    expect(replacements[11]?.get("page-number-field")?.text).toBe("12");
    expect(
      plan.diagnostics.filter(
        (diagnostic) => diagnostic.code === "PAGE_FIELD_CAPACITY",
      ),
    ).toMatchObject([
      {
        nodeKey: "page-number-field",
        message:
          "Page field page-number-field reserves 1 digits; EditorState keeps only the expression, the complete evaluated value is 12, and the fixed-width Canvas replacement paints a single-line ellipsis",
      },
      {
        nodeKey: "total-pages-field",
        message:
          "Page field total-pages-field reserves 1 digits; EditorState keeps only the expression, the complete evaluated value is 12, and the fixed-width Canvas replacement paints a single-line ellipsis",
      },
    ]);

    const cached = composePagesDocument(
      [section],
      [body, header, footer],
      { viewportWidth: 220 },
      plan,
    );
    expect(cached.visualPageStats).toEqual({
      totalPages: 12,
      reusedPages: 12,
      rebuiltPages: 0,
      fieldIndexScannedPages: 12,
    });
    expect(
      cached.pages.every((page, index) => page === plan.pages[index]),
    ).toBe(true);
    expect(
      cached.targets.every((target, index) => target === plan.targets[index]),
    ).toBe(true);

    const expandedBody = createFlow(
      body.id,
      body.storyId,
      Array.from({ length: 13 }, (_, index) => `block-${index}`),
      100,
    );
    const expanded = composePagesDocument(
      [section],
      [expandedBody, header, footer],
      { viewportWidth: 220 },
      cached,
    );
    expect(expanded.pages).toHaveLength(13);
    expect(expanded.visualPageStats).toEqual({
      totalPages: 13,
      reusedPages: 0,
      rebuiltPages: 13,
      fieldIndexScannedPages: 13,
    });
    expect(expanded.pages[0]).not.toBe(cached.pages[0]);

    expect(() =>
      composePagesDocument(
        [
          {
            ...section,
            pageFields: [
              ...(section.pageFields ?? []),
              {
                key: "unknown-template-field",
                kind: "page-number",
                reservedDigits: 2,
                alignment: "end",
                region: "header",
                templateId: "first",
              },
            ],
          },
        ],
        [expandedBody, header, footer],
        { viewportWidth: 220 },
      ),
    ).toThrow(/unknown template first/u);
  });

  it("derives parity filler pages for odd/even section starts", () => {
    const firstBody = createFlow("first-body", "body-story", ["first"], 100);
    const firstHeader = createFlow(
      "first-header",
      "first-header-story",
      ["header"],
      100,
    );
    const firstFooter = createFlow(
      "first-footer",
      "first-footer-story",
      ["footer"],
      100,
    );
    const secondBody = createFlow("second-body", "body-story", ["second"], 120);
    const secondHeader = createFlow(
      "second-header",
      "second-header-story",
      ["header"],
      120,
    );
    const secondFooter = createFlow(
      "second-footer",
      "second-footer-story",
      ["footer"],
      120,
    );
    const firstFormat = formatWithBodyHeight(100, 140);
    const secondFormat = formatWithBodyHeight(100, 160);
    const flows = [
      firstBody,
      firstHeader,
      firstFooter,
      secondBody,
      secondHeader,
      secondFooter,
    ];

    const oddPlan = composePagesDocument(
      [
        {
          key: "first",
          format: firstFormat,
          sectionStart: "even",
          bodyFlowId: firstBody.id,
          templates: new Map([
            [
              "default",
              { headerFlowId: firstHeader.id, footerFlowId: firstFooter.id },
            ],
          ]),
        },
        {
          key: "second",
          format: secondFormat,
          sectionStart: "odd",
          bodyFlowId: secondBody.id,
          templates: new Map([
            [
              "default",
              { headerFlowId: secondHeader.id, footerFlowId: secondFooter.id },
            ],
          ]),
        },
      ],
      flows,
      { viewportWidth: 240, pageGap: 10 },
    );

    expect(oddPlan.pages.map((page) => page.pageNumber)).toEqual([1, 2, 3]);
    expect(oddPlan.pages.map((page) => page.isBlank)).toEqual([
      false,
      true,
      false,
    ]);
    expect(oddPlan.pages.map((page) => page.templateId)).toEqual([
      DEFAULT_PAGE_TEMPLATE_ID,
      null,
      DEFAULT_PAGE_TEMPLATE_ID,
    ]);
    expect(oddPlan.pages[1]).toMatchObject({
      sectionKey: "second",
      sectionPageNumber: 0,
      bodySourceStart: 0,
      bodySourceEnd: 0,
    });
    expect(oddPlan.pages[1]?.target.placements).toHaveLength(0);
    expect(oddPlan.pages[1]?.target.rect.width).toBe(secondFormat.size.width);
    expect(oddPlan.pages[2]).toMatchObject({
      sectionKey: "second",
      sectionPageNumber: 1,
    });

    const evenPlan = composePagesDocument(
      [
        {
          key: "first",
          format: firstFormat,
          bodyFlowId: firstBody.id,
          templates: new Map([
            [
              "default",
              { headerFlowId: firstHeader.id, footerFlowId: firstFooter.id },
            ],
          ]),
        },
        {
          key: "second",
          format: secondFormat,
          sectionStart: "even",
          bodyFlowId: secondBody.id,
          templates: new Map([
            [
              "default",
              { headerFlowId: secondHeader.id, footerFlowId: secondFooter.id },
            ],
          ]),
        },
      ],
      flows,
      { viewportWidth: 240 },
    );
    expect(evenPlan.pages).toHaveLength(2);
    expect(evenPlan.pages.map((page) => page.isBlank)).toEqual([false, false]);
  });

  it("includes derived parity blanks in global page fields", () => {
    const firstBody = createFlow("first-body", "body-story", ["first"], 100);
    const firstHeader = createFlow(
      "first-header",
      "first-header-story",
      ["header"],
      100,
    );
    const firstFooter = createFlow(
      "first-footer",
      "first-footer-story",
      ["footer"],
      100,
    );
    const secondBody = createFlow("second-body", "body-story", ["second"], 100);
    const secondHeader = createAtomFlow(
      "second-header",
      "second-header-story",
      [
        { key: "current", length: 2 },
        { key: "total", length: 2 },
      ],
      100,
    );
    const secondFooter = createFlow(
      "second-footer",
      "second-footer-story",
      ["footer"],
      100,
    );
    const format = formatWithBodyHeight(100, 140);
    const plan = composePagesDocument(
      [
        {
          key: "first",
          format,
          bodyFlowId: firstBody.id,
          templates: new Map([
            [
              "default",
              { headerFlowId: firstHeader.id, footerFlowId: firstFooter.id },
            ],
          ]),
        },
        {
          key: "second",
          format,
          sectionStart: "odd",
          bodyFlowId: secondBody.id,
          templates: new Map([
            [
              "default",
              { headerFlowId: secondHeader.id, footerFlowId: secondFooter.id },
            ],
          ]),
          pageFields: [
            {
              key: "current",
              kind: "page-number",
              reservedDigits: 2,
              alignment: "end",
              region: "header",
              templateId: DEFAULT_PAGE_TEMPLATE_ID,
            },
            {
              key: "total",
              kind: "total-pages",
              reservedDigits: 2,
              alignment: "end",
              region: "header",
              templateId: DEFAULT_PAGE_TEMPLATE_ID,
            },
          ],
        },
      ],
      [
        firstBody,
        firstHeader,
        firstFooter,
        secondBody,
        secondHeader,
        secondFooter,
      ],
      { viewportWidth: 220 },
    );

    expect(plan.pages.map((page) => page.isBlank)).toEqual([
      false,
      true,
      false,
    ]);
    const headerFragment = plan.pages[2]?.target.placements.find(
      (fragment) => fragment.flowId === secondHeader.id,
    );
    expect(headerFragment?.textReplacements).toMatchObject([
      { atomKey: "current", text: "3" },
      { atomKey: "total", text: "3" },
    ]);
    expect(plan.pages[1]?.target.placements).toHaveLength(0);
  });

  it("evaluates section page fields against section-local page counting", () => {
    const firstBody = createFlow("first-body", "body-story", ["first"], 100);
    const firstHeader = createFlow(
      "first-header",
      "first-header-story",
      ["header"],
      100,
    );
    const firstFooter = createFlow(
      "first-footer",
      "first-footer-story",
      ["footer"],
      100,
    );
    const secondBody = createFlow("second-body", "body-story", ["second"], 100);
    const secondHeader = createAtomFlow(
      "second-header",
      "second-header-story",
      [
        { key: "section-current", length: 1 },
        { key: "section-total", length: 1 },
      ],
      100,
    );
    const secondFooter = createFlow(
      "second-footer",
      "second-footer-story",
      ["footer"],
      100,
    );
    const format = formatWithBodyHeight(100, 140);
    const plan = composePagesDocument(
      [
        {
          key: "first",
          format,
          bodyFlowId: firstBody.id,
          templates: new Map([
            [
              "default",
              { headerFlowId: firstHeader.id, footerFlowId: firstFooter.id },
            ],
          ]),
        },
        {
          key: "second",
          format,
          sectionStart: "odd",
          bodyFlowId: secondBody.id,
          templates: new Map([
            [
              "default",
              { headerFlowId: secondHeader.id, footerFlowId: secondFooter.id },
            ],
          ]),
          pageFields: [
            {
              key: "section-current",
              kind: "section-page-number",
              reservedDigits: 1,
              alignment: "end",
              region: "header",
              templateId: DEFAULT_PAGE_TEMPLATE_ID,
            },
            {
              key: "section-total",
              kind: "section-total-pages",
              reservedDigits: 1,
              alignment: "end",
              region: "header",
              templateId: DEFAULT_PAGE_TEMPLATE_ID,
            },
          ],
        },
      ],
      [
        firstBody,
        firstHeader,
        firstFooter,
        secondBody,
        secondHeader,
        secondFooter,
      ],
      { viewportWidth: 220 },
    );

    expect(plan.pages.map((page) => page.sectionKey)).toEqual([
      "first",
      "second",
      "second",
    ]);
    const headerFragment = plan.pages[2]?.target.placements.find(
      (fragment) => fragment.flowId === secondHeader.id,
    );
    // The parity blank is a printed page of its section, so section totals
    // include it while the section page number restarts at the real page.
    expect(headerFragment?.textReplacements).toMatchObject([
      { atomKey: "section-current", text: "1" },
      { atomKey: "section-total", text: "2" },
    ]);
  });
});
