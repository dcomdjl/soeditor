import { describe, expect, it } from "vitest";

import { normalizePageFormat } from "../model/page-format.js";
import {
  composePagesDocumentForTest as compose,
  createFlow,
  flowLayout,
  formatWithBodyHeight,
} from "../tests/support/pages-composition-fixtures.js";
import {
  toCanvasFragmentBreakPolicy,
  normalizeBlockPaginationPolicy,
} from "../pagination/block-pagination-policy.js";

function fixture() {
  const body = createFlow("body", "body", ["one", "two", "three", "four"], 100);
  const header = createFlow("header", "header", ["header"], 220);
  const footer = createFlow("footer", "footer", ["footer"], 220);
  return {
    body,
    flows: [body, header, footer],
    section: {
      key: "section",
      format: formatWithBodyHeight(60, 260),
      columns: { count: 2, gap: 20 },
      bodyFlowId: body.id,
      templates: new Map([
        ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
      ]),
    },
  };
}

describe("Pages pagination regressions", () => {
  it("honors a page break before a paragraph when the preceding column is exactly full", () => {
    const { body, flows, section } = fixture();
    const first = flowLayout(body).blocks[0]!;
    const second = flowLayout(body).blocks[1]!;
    const exactHeight =
      first.lines.at(-1)!.y + first.lines.at(-1)!.height - first.lines[0]!.y;
    const pagedSection = {
      ...section,
      format: formatWithBodyHeight(exactHeight, 260),
      breakPolicies: new Map([
        [
          second.key,
          toCanvasFragmentBreakPolicy(
            normalizeBlockPaginationPolicy({ breakBefore: true }),
          ),
        ],
      ]),
    };
    const plan = compose([pagedSection], flows, { viewportWidth: 300 });
    expect(plan.pages).toHaveLength(3);
    expect(plan.pages[0]!.bodySourceEnd).toBeLessThanOrEqual(
      second.lines[0]!.y,
    );
    expect(plan.pages[1]!.bodySourceStart).toBe(second.lines[0]!.y);
    expect(
      plan.sectionArtifacts.get(section.key)!.bodyFragmentation.fragments[0]!
        .breakCause,
    ).toBe("forced");

    const without = compose([section], flows, { viewportWidth: 300 });
    const incremental = compose(
      [pagedSection],
      flows,
      { viewportWidth: 300 },
      without,
    );
    expect(incremental.targets).toEqual(plan.targets);
  });

  it("keeps accepted body checkpoints when distance changes fit the existing reserve", () => {
    const { flows, section } = fixture();
    section.format = normalizePageFormat({
      ...section.format,
      size: { width: 260, height: 140 },
      margins: { top: 40, bottom: 40, left: 20, right: 20 },
    });
    const first = compose([section], flows, { viewportWidth: 300 });
    const changed = {
      ...section,
      format: normalizePageFormat({
        ...section.format,
        headerDistance: 8,
        footerDistance: 6,
      }),
    };
    const next = compose([changed], flows, { viewportWidth: 300 }, first);
    expect(next.paginationStats[0]!.mode).toBe("exact-cache");
    expect(
      next.sectionArtifacts.get(section.key)!.bodyFragmentation.fragments,
    ).toBe(
      first.sectionArtifacts.get(section.key)!.bodyFragmentation.fragments,
    );
    expect(next.targets).toEqual(
      compose([changed], flows, { viewportWidth: 300 }).targets,
    );
    expect(next.targets).not.toEqual(first.targets);
  });

  it("shares immutable paper appearance within a section and skips absent fields", () => {
    const { flows, section } = fixture();
    const plan = compose(
      [{ ...section, format: formatWithBodyHeight(20, 260) }],
      flows,
      { viewportWidth: 300 },
    );
    expect(plan.pages.length).toBeGreaterThan(1);
    expect(plan.targets[1]!.appearance).toBe(plan.targets[0]!.appearance);
    expect(Object.isFrozen(plan.targets[0]!.appearance)).toBe(true);
    expect(plan.visualPageStats.fieldIndexScannedPages).toBe(0);
  });

  it("rejects duplicate section identities instead of overwriting their accepted artifacts", () => {
    const { flows, section } = fixture();
    expect(() =>
      compose([section, section], flows, { viewportWidth: 300 }),
    ).toThrow(/section.*unique/i);
  });
});
