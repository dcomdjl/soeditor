import { describe, expect, it } from "vitest";

import {
  normalizeBlockPaginationPolicy,
  toCanvasFragmentBreakPolicy,
} from "../pagination/block-pagination-policy.js";
import {
  composePagesDocumentForTest as composePagesDocument,
  createFlow,
  createFlowWithBreak,
  createFlowWithLeadingBreaks,
  flowLayout,
  formatWithBodyHeight,
  linesOwnedByPage,
} from "../tests/support/pages-composition-fixtures.js";

describe("Pages pagination policy composition", () => {
  it("starts a policy-marked block on a new derived page", () => {
    const body = createFlow(
      "body",
      "body-story",
      ["first", "second", "third"],
      100,
    );
    const header = createFlow("header", "header-story", ["header"], 220);
    const footer = createFlow("footer", "footer-story", ["footer"], 100);
    const format = formatWithBodyHeight(100, 140);
    const breakBlock = flowLayout(body).blocks[1]!;

    const plan = composePagesDocument(
      [
        {
          key: "section",
          format,
          bodyFlowId: body.id,
          templates: new Map([
            ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
          ]),
          breakPolicies: new Map([
            [
              breakBlock.key,
              toCanvasFragmentBreakPolicy(
                normalizeBlockPaginationPolicy({ breakBefore: true }),
              ),
            ],
          ]),
        },
      ],
      [body, header, footer],
      { viewportWidth: 220 },
    );

    expect(plan.pages).toHaveLength(2);
    expect(plan.pages[0]?.bodySourceEnd).toBeLessThanOrEqual(
      breakBlock.lines[0]!.y,
    );
    expect(plan.pages[1]?.bodySourceStart).toBe(breakBlock.lines[0]!.y);
  });

  it("ends a physical page at an inline explicit break boundary", () => {
    const { flow: body, breakKey } = createFlowWithBreak(
      "body",
      "body-story",
      "before",
      "after",
      100,
    );
    const header = createFlow("header", "header-story", ["header"], 100);
    const footer = createFlow("footer", "footer-story", ["footer"], 220);
    const plan = composePagesDocument(
      [
        {
          key: "section",
          format: formatWithBodyHeight(100, 260),
          columns: { count: 2, gap: 20 },
          bodyFlowId: body.id,
          templates: new Map([
            ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
          ]),
          forcedBreakSourceKeys: new Set([breakKey]),
        },
      ],
      [body, header, footer],
      { viewportWidth: 220 },
    );

    expect(flowLayout(body).blocks[0]?.lines).toHaveLength(2);
    expect(plan.pages).toHaveLength(2);
    expect(plan.pages.map((page) => linesOwnedByPage(body, page))).toEqual([
      1, 1,
    ]);
    expect(plan.pages[0]?.bodySourceEnd).toBeLessThanOrEqual(
      plan.pages[1]!.bodySourceStart,
    );
  });

  it("makes progress through leading and consecutive explicit breaks", () => {
    const { flow: body, breakKeys } = createFlowWithLeadingBreaks(
      "body",
      "body-story",
      2,
      "after",
      100,
    );
    const header = createFlow("header", "header-story", ["header"], 100);
    const footer = createFlow("footer", "footer-story", ["footer"], 100);
    const plan = composePagesDocument(
      [
        {
          key: "section",
          format: formatWithBodyHeight(100, 140),
          bodyFlowId: body.id,
          templates: new Map([
            ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
          ]),
          forcedBreakSourceKeys: new Set(breakKeys),
        },
      ],
      [body, header, footer],
      { viewportWidth: 220 },
    );

    expect(flowLayout(body).blocks[0]?.lines).toHaveLength(3);
    expect(plan.pages).toHaveLength(3);
    expect(plan.pages.map((page) => linesOwnedByPage(body, page))).toEqual([
      1, 1, 1,
    ]);
    expect(plan.pages.every((page) => page.isBlank === false)).toBe(true);
  });

  it("invalidates from an added or removed explicit break boundary", () => {
    const { flow: body, breakKey } = createFlowWithBreak(
      "incremental-break-body",
      "body-story",
      "before",
      "after",
      100,
    );
    const header = createFlow(
      "incremental-break-header",
      "header-story",
      ["header"],
      100,
    );
    const footer = createFlow(
      "incremental-break-footer",
      "footer-story",
      ["footer"],
      100,
    );
    const base = {
      key: "incremental-break-section",
      format: formatWithBodyHeight(100, 140),
      bodyFlowId: body.id,
      templates: new Map([
        ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
      ]),
    } as const;
    const withoutBreak = composePagesDocument([base], [body, header, footer], {
      viewportWidth: 220,
    });
    expect(withoutBreak.pages).toHaveLength(1);

    const withBreak = composePagesDocument(
      [{ ...base, forcedBreakSourceKeys: new Set([breakKey]) }],
      [body, header, footer],
      { viewportWidth: 220 },
      withoutBreak,
    );
    expect(withBreak.pages).toHaveLength(2);
    expect(withBreak.paginationStats[0]).toMatchObject({
      mode: "incremental",
      reusedPrefixFragmentainers: 0,
      recomputedFragmentainers: 2,
    });

    const removedAgain = composePagesDocument(
      [base],
      [body, header, footer],
      { viewportWidth: 220 },
      withBreak,
    );
    expect(removedAgain.pages).toHaveLength(1);
    expect(removedAgain.paginationStats[0]).toMatchObject({
      mode: "incremental",
      reusedPrefixFragmentainers: 0,
      recomputedFragmentainers: 1,
    });
  });

  it("moves keep-together and keep-with-next groups instead of splitting them", () => {
    const keepTogetherBody = createFlow(
      "keep-together-body",
      "body-story",
      ["first", "abcdefghijklmnopqrstuvwxy"],
      100,
    );
    const header = createFlow("header", "header-story", ["header"], 100);
    const footer = createFlow("footer", "footer-story", ["footer"], 100);
    const format = formatWithBodyHeight(80, 140);
    const longBlock = flowLayout(keepTogetherBody).blocks[1]!;
    expect(longBlock.lines).toHaveLength(3);

    const keepTogetherPlan = composePagesDocument(
      [
        {
          key: "keep-together",
          format,
          bodyFlowId: keepTogetherBody.id,
          templates: new Map([
            ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
          ]),
          breakPolicies: new Map([
            [
              longBlock.key,
              toCanvasFragmentBreakPolicy(
                normalizeBlockPaginationPolicy({ keepTogether: true }),
              ),
            ],
          ]),
        },
      ],
      [keepTogetherBody, header, footer],
      { viewportWidth: 220 },
    );

    expect(keepTogetherPlan.pages).toHaveLength(2);
    expect(keepTogetherPlan.pages[1]?.bodySourceStart).toBe(
      longBlock.lines[0]!.y,
    );
    expect(linesOwnedByPage(keepTogetherBody, keepTogetherPlan.pages[1]!)).toBe(
      3,
    );

    const keepNextBody = createFlow(
      "keep-next-body",
      "body-story",
      ["first", "second", "third"],
      100,
    );
    const secondBlock = flowLayout(keepNextBody).blocks[1]!;
    const keepNextPlan = composePagesDocument(
      [
        {
          key: "keep-next",
          format: formatWithBodyHeight(60, 140),
          bodyFlowId: keepNextBody.id,
          templates: new Map([
            ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
          ]),
          breakPolicies: new Map([
            [
              secondBlock.key,
              toCanvasFragmentBreakPolicy(
                normalizeBlockPaginationPolicy({ keepWithNext: true }),
              ),
            ],
          ]),
        },
      ],
      [keepNextBody, header, footer],
      { viewportWidth: 220 },
    );

    expect(keepNextPlan.pages).toHaveLength(2);
    expect(keepNextPlan.pages[1]?.bodySourceStart).toBe(
      secondBlock.lines[0]!.y,
    );
    expect(linesOwnedByPage(keepNextBody, keepNextPlan.pages[1]!)).toBe(2);
  });

  it("balances a split paragraph with widow and orphan line constraints", () => {
    const body = createFlow(
      "body",
      "body-story",
      ["abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwx"],
      100,
    );
    const header = createFlow("header", "header-story", ["header"], 100);
    const footer = createFlow("footer", "footer-story", ["footer"], 100);
    const block = flowLayout(body).blocks[0]!;
    expect(block.lines).toHaveLength(5);

    const plan = composePagesDocument(
      [
        {
          key: "section",
          format: formatWithBodyHeight(80, 140),
          bodyFlowId: body.id,
          templates: new Map([
            ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
          ]),
          breakPolicies: new Map([
            [
              block.key,
              toCanvasFragmentBreakPolicy(
                normalizeBlockPaginationPolicy({
                  orphanLines: 2,
                  widowLines: 2,
                }),
              ),
            ],
          ]),
        },
      ],
      [body, header, footer],
      { viewportWidth: 220 },
    );

    expect(plan.pages).toHaveLength(2);
    expect(plan.pages.map((page) => linesOwnedByPage(body, page))).toEqual([
      3, 2,
    ]);
    expect(
      plan.diagnostics.filter(
        (diagnostic) =>
          diagnostic.code === "PAGE_WIDOW_ORPHAN_CONSTRAINT" ||
          diagnostic.code === "PAGE_KEEP_CONSTRAINT_OVERFLOW",
      ),
    ).toEqual([]);
  });

  it("reports impossible constraints and still assigns every visual line", () => {
    const body = createFlow(
      "body",
      "body-story",
      ["abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwx"],
      100,
    );
    const header = createFlow("header", "header-story", ["header"], 100);
    const footer = createFlow("footer", "footer-story", ["footer"], 100);
    const block = flowLayout(body).blocks[0]!;
    const plan = composePagesDocument(
      [
        {
          key: "section",
          format: formatWithBodyHeight(40, 140),
          bodyFlowId: body.id,
          templates: new Map([
            ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
          ]),
          breakPolicies: new Map([
            [
              block.key,
              toCanvasFragmentBreakPolicy(
                normalizeBlockPaginationPolicy({
                  keepTogether: true,
                  orphanLines: 3,
                  widowLines: 3,
                }),
              ),
            ],
          ]),
        },
      ],
      [body, header, footer],
      { viewportWidth: 220 },
    );

    expect(plan.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(
      expect.arrayContaining([
        "PAGE_KEEP_CONSTRAINT_OVERFLOW",
        "PAGE_WIDOW_ORPHAN_CONSTRAINT",
      ]),
    );
    expect(
      plan.pages.reduce(
        (count, page) => count + linesOwnedByPage(body, page),
        0,
      ),
    ).toBe(block.lines.length);
  });
});
