import { describe, expect, it } from "vitest";

import type { CanvasFlowArtifact } from "@soeditor/surface-canvas/extension";

import {
  normalizeBlockPaginationPolicy,
  toCanvasFragmentBreakPolicy,
} from "../pagination/block-pagination-policy.js";
import {
  composePagesDocumentForTest as composePagesDocument,
  changeSingleLineBlockHeight,
  cloneIntrinsicBlock,
  createAtomFlow,
  createFlow,
  flowLayout,
  formatWithBodyHeight,
  linesOwnedByPage,
} from "../tests/support/pages-composition-fixtures.js";
import { DEFAULT_PAGE_TEMPLATE_ID } from "../model/page-template.js";

describe("Pages incremental composition", () => {
  it("does not scan a 200-page prefix for a late intrinsic change", () => {
    const body = createFlow(
      "long-body",
      "body-story",
      Array.from({ length: 600 }, (_, index) => `block-${index}`),
      100,
    );
    const header = createFlow("long-header", "header-story", ["header"], 100);
    const footer = createFlow("long-footer", "footer-story", ["footer"], 100);
    const section = {
      key: "long-section",
      format: formatWithBodyHeight(100, 140),
      bodyFlowId: body.id,
      templates: new Map([
        ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
      ]),
    } as const;
    const first = composePagesDocument([section], [body, header, footer], {
      viewportWidth: 220,
    });
    expect(first.pages).toHaveLength(200);
    expect(first.paginationStats[0]).toMatchObject({
      mode: "full",
      recomputedFragmentainers: 200,
    });

    const lastBlock = flowLayout(body).blocks.at(-1)!;
    const changedBody = changeSingleLineBlockHeight(
      body,
      flowLayout(body).blocks.length - 1,
      1,
    );
    const next = composePagesDocument(
      [section],
      [changedBody, header, footer],
      {
        viewportWidth: 220,
        intrinsicChangedBlockKeys: new Set([lastBlock.key]),
      },
      first,
    );

    expect(next.pages).toHaveLength(200);
    expect(next.paginationStats[0]).toMatchObject({
      mode: "incremental",
      reusedPrefixFragmentainers: 199,
      recomputedFragmentainers: 1,
      reusedSuffixFragmentainers: 0,
      scannedObjects: 3,
      stablePointReached: true,
    });
    expect(next.paginationStats[0]!.scannedUnits).toBeLessThan(6);
  });

  it("indexes fields once and reuses 1000+ flat visual pages after a bounded late edit", () => {
    const sectionCount = 11;
    const sections: Array<{
      readonly key: string;
      readonly format: ReturnType<typeof formatWithBodyHeight>;
      readonly bodyFlowId: string;
      readonly templates: ReadonlyMap<
        string,
        { readonly headerFlowId: string; readonly footerFlowId: string }
      >;
      readonly pageFields: readonly [
        {
          readonly key: string;
          readonly kind: "page-number";
          readonly reservedDigits: 4;
          readonly alignment: "end";
          readonly region: "header";
          readonly templateId: string;
        },
      ];
    }> = [];
    const flows: CanvasFlowArtifact[] = [];
    const bodies: CanvasFlowArtifact[] = [];
    const fieldKeys: string[] = [];
    for (let sectionIndex = 0; sectionIndex < sectionCount; sectionIndex += 1) {
      const body = createFlow(
        `linear-body-${sectionIndex}`,
        "body-story",
        Array.from({ length: 300 }, (_, blockIndex) => `b${blockIndex}`),
        100,
      );
      const fieldKey = `linear-page-field-${sectionIndex}`;
      const header = createAtomFlow(
        `linear-header-${sectionIndex}`,
        `header-story-${sectionIndex}`,
        [{ key: fieldKey, length: 4 }],
        100,
      );
      const footer = createFlow(
        `linear-footer-${sectionIndex}`,
        `footer-story-${sectionIndex}`,
        ["footer"],
        100,
      );
      bodies.push(body);
      fieldKeys.push(fieldKey);
      flows.push(body, header, footer);
      sections.push({
        key: `linear-section-${sectionIndex}`,
        format: formatWithBodyHeight(100, 140),
        bodyFlowId: body.id,
        templates: new Map([
          ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
        ]),
        pageFields: [
          {
            key: fieldKey,
            kind: "page-number",
            reservedDigits: 4,
            alignment: "end",
            region: "header",
            templateId: DEFAULT_PAGE_TEMPLATE_ID,
          },
        ],
      });
    }

    const first = composePagesDocument(sections, flows, {
      viewportWidth: 220,
    });
    const totalPages = sectionCount * 100;
    expect(first.pages).toHaveLength(totalPages);
    expect(first.visualPageStats).toEqual({
      totalPages,
      reusedPages: 0,
      rebuiltPages: totalPages,
      fieldIndexScannedPages: totalPages,
    });
    const page1001 = first.pages.find((page) => page.pageNumber === 1_001);
    expect(
      page1001?.target.placements
        .flatMap((placement) => placement.textReplacements ?? [])
        .find((replacement) => replacement.atomKey === fieldKeys[10])?.text,
    ).toBe("1001");

    const lastBody = bodies.at(-1)!;
    const lastBlock = flowLayout(lastBody).blocks.at(-1)!;
    const changedLastBody = changeSingleLineBlockHeight(
      lastBody,
      flowLayout(lastBody).blocks.length - 1,
      1,
    );
    const nextFlows = flows.map((flow) =>
      flow === lastBody ? changedLastBody : flow,
    );
    const next = composePagesDocument(
      sections,
      nextFlows,
      {
        viewportWidth: 220,
        intrinsicChangedBlockKeys: new Set([lastBlock.key]),
      },
      first,
    );

    expect(next.pages).toHaveLength(totalPages);
    expect(next.paginationStats.at(-1)).toMatchObject({
      mode: "incremental",
      reusedPrefixFragmentainers: 99,
      recomputedFragmentainers: 1,
      scannedObjects: 3,
      stablePointReached: true,
    });
    expect(
      next.paginationStats.reduce(
        (total, section) => total + section.scannedObjects,
        0,
      ),
    ).toBeLessThan(10);
    expect(
      next.paginationStats.reduce(
        (total, section) => total + section.scannedUnits,
        0,
      ),
    ).toBeLessThan(12);
    expect(next.visualPageStats).toEqual({
      totalPages,
      reusedPages: totalPages - 1,
      rebuiltPages: 1,
      fieldIndexScannedPages: totalPages,
    });
    expect(next.pages[0]).toBe(first.pages[0]);
    expect(next.pages.at(-2)).toBe(first.pages.at(-2));
    expect(next.targets[0]).toBe(first.targets[0]);
    expect(next.targets.at(-2)).toBe(first.targets.at(-2));
    expect(next.pages.at(-1)).not.toBe(first.pages.at(-1));
    expect(next.targets.at(-1)).not.toBe(first.targets.at(-1));
  }, 15_000); // 1,100 physical pages can exceed Vitest's 5s default under workspace-parallel load.

  it("reuses all page boundaries for an intrinsic edit with equal geometry", () => {
    const body = createFlow(
      "equal-body",
      "body-story",
      Array.from({ length: 600 }, (_, index) => `block-${index}`),
      100,
    );
    const header = createFlow("equal-header", "header-story", ["header"], 100);
    const footer = createFlow("equal-footer", "footer-story", ["footer"], 100);
    const section = {
      key: "equal-section",
      format: formatWithBodyHeight(100, 140),
      bodyFlowId: body.id,
      templates: new Map([
        ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
      ]),
    } as const;
    const first = composePagesDocument([section], [body, header, footer], {
      viewportWidth: 220,
    });
    const changedKey = flowLayout(body).blocks[0]!.key;
    const changedBody = cloneIntrinsicBlock(body, 0);
    const next = composePagesDocument(
      [section],
      [changedBody, header, footer],
      {
        viewportWidth: 220,
        intrinsicChangedBlockKeys: new Set([changedKey]),
      },
      first,
    );

    expect(next.pages).toHaveLength(200);
    expect(next.paginationStats[0]).toEqual({
      sectionKey: "equal-section",
      mode: "geometry-reuse",
      totalFragmentainers: 200,
      reusedPrefixFragmentainers: 200,
      recomputedFragmentainers: 0,
      reusedSuffixFragmentainers: 0,
      scannedObjects: 0,
      scannedUnits: 0,
      stablePointReached: false,
    });
    expect(next.visualPageStats).toEqual({
      totalPages: 200,
      reusedPages: 200,
      rebuiltPages: 0,
      fieldIndexScannedPages: 0,
    });
    expect(next.pages[0]).toBe(first.pages[0]);
    expect(next.pages.at(-1)).toBe(first.pages.at(-1));
    expect(next.targets[0]).toBe(first.targets[0]);
    expect(next.targets.at(-1)).toBe(first.targets.at(-1));
  });

  it("propagates changed wrapping only until a semantic boundary stabilizes", () => {
    const body = createFlow(
      "stable-body",
      "body-story",
      Array.from({ length: 600 }, (_, index) => `block-${index}`),
      100,
    );
    const header = createFlow("stable-header", "header-story", ["header"], 100);
    const footer = createFlow("stable-footer", "footer-story", ["footer"], 100);
    const stableBlock = flowLayout(body).blocks[30]!;
    const section = {
      key: "stable-section",
      format: formatWithBodyHeight(100, 140),
      bodyFlowId: body.id,
      templates: new Map([
        ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
      ]),
      breakPolicies: new Map([
        [
          stableBlock.key,
          toCanvasFragmentBreakPolicy(
            normalizeBlockPaginationPolicy({ breakBefore: true }),
          ),
        ],
      ]),
    } as const;
    const first = composePagesDocument([section], [body, header, footer], {
      viewportWidth: 220,
    });
    expect(first.pages).toHaveLength(200);

    const changedKey = flowLayout(body).blocks[0]!.key;
    const changedBody = changeSingleLineBlockHeight(body, 0, 30);
    const next = composePagesDocument(
      [section],
      [changedBody, header, footer],
      {
        viewportWidth: 220,
        intrinsicChangedBlockKeys: new Set([changedKey]),
      },
      first,
    );

    expect(next.pages).toHaveLength(201);
    expect(
      next.pages.reduce(
        (count, page) => count + linesOwnedByPage(changedBody, page),
        0,
      ),
    ).toBe(600);
    expect(next.paginationStats[0]).toMatchObject({
      mode: "incremental",
      reusedPrefixFragmentainers: 0,
      reusedSuffixFragmentainers: 190,
      stablePointReached: true,
    });
    expect(next.paginationStats[0]!.recomputedFragmentainers).toBeLessThan(12);
    expect(next.paginationStats[0]!.scannedObjects).toBeLessThan(35);
    expect(next.paginationStats[0]!.scannedUnits).toBeLessThan(50);
  });
});
