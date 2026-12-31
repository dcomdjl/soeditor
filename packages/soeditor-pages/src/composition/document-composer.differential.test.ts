import { describe, expect, it } from "vitest";
import { createCanvasFlowArtifactForTest } from "@soeditor/testing";

import type { PageSectionSpec } from "./pages-compose-types.js";
import {
  normalizeBlockPaginationPolicy,
  toCanvasFragmentBreakPolicy,
} from "../pagination/block-pagination-policy.js";
import {
  composePagesDocumentForTest as compose,
  createFlow,
  changeSingleLineBlockHeight,
  flowLayout,
  formatWithBodyHeight,
} from "../tests/support/pages-composition-fixtures.js";

describe("Pages incremental equivalence and work bounds", () => {
  it("matches fresh pagination across edits, keep chains, forced breaks and column capacities", () => {
    let body = createFlow(
      "body",
      "body",
      Array.from({ length: 48 }, () => "text"),
      100,
    );
    const header = createFlow("header", "header", ["header"], 220);
    const footer = createFlow("footer", "footer", ["footer"], 220);
    let section: PageSectionSpec = {
      key: "section",
      format: formatWithBodyHeight(100, 260),
      columns: { count: 2, gap: 20 },
      bodyFlowId: body.id,
      templates: new Map([
        ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
      ]),
    };
    let accepted = compose([section], [body, header, footer], {
      viewportWidth: 300,
    });
    let random = 173;
    for (let revision = 0; revision < 40; revision += 1) {
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
      const dirtyIndex = random % 48;
      const dirty = flowLayout(body).blocks[dirtyIndex]!;
      body = changeSingleLineBlockHeight(
        body,
        dirtyIndex,
        dirty.box.marginBox.height > 35 ? -7 : 7,
      );
      const policies = new Map(section.breakPolicies);
      const policyKey = flowLayout(body).blocks[(dirtyIndex + 7) % 48]!.key;
      if (revision % 3 === 0) policies.delete(policyKey);
      else
        policies.set(
          policyKey,
          toCanvasFragmentBreakPolicy(
            normalizeBlockPaginationPolicy({
              breakBefore: revision % 3 === 1,
              keepWithNext: revision % 3 === 2,
            }),
          ),
        );
      section = {
        ...section,
        breakPolicies: policies,
        ...(revision % 5 === 0
          ? { format: formatWithBodyHeight(80 + (revision % 4) * 20, 260) }
          : {}),
      };
      const input = {
        viewportWidth: 300,
        intrinsicChangedBlockKeys: new Set([dirty.key]),
      };
      const incremental = compose(
        [section],
        [body, header, footer],
        input,
        accepted,
      );
      const fresh = compose([section], [body, header, footer], input);
      expect(incremental.targets, `revision ${revision}`).toEqual(
        fresh.targets,
      );
      expect(incremental.pages, `revision ${revision}`).toEqual(fresh.pages);
      accepted = incremental;
    }
  });

  it("does not read body units on an exact hit and bounds late-edit cursor lookup linearly", () => {
    const count = 600;
    const original = createFlow(
      "body",
      "body",
      Array.from({ length: count }, () => "text"),
      100,
    );
    const header = createFlow("header", "header", ["header"], 100);
    const footer = createFlow("footer", "footer", ["footer"], 100);
    let keyReads = 0;
    let unitReads = 0;
    function observe(flow: typeof original) {
      return createCanvasFlowArtifactForTest({
        id: flow.id,
        storyId: flow.storyId,
        source: flow.source,
        dependencies: flow.dependencies,
        layout: Object.freeze({
          ...flowLayout(flow),
          blocks: Object.freeze(
            flowLayout(flow).blocks.map((block) =>
              Object.freeze({
                ...block,
                get key() {
                  keyReads += 1;
                  return block.key;
                },
                get lines() {
                  unitReads += 1;
                  return block.lines;
                },
              }),
            ),
          ),
        }),
      });
    }
    const body = observe(original);
    const section = {
      key: "section",
      format: formatWithBodyHeight(100, 140),
      bodyFlowId: body.id,
      templates: new Map([
        ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
      ]),
    };
    const first = compose([section], [body, header, footer], {
      viewportWidth: 220,
    });
    keyReads = 0;
    unitReads = 0;
    const cached = compose(
      [section],
      [body, header, footer],
      { viewportWidth: 220 },
      first,
    );
    expect(cached.paginationStats[0]!.mode).toBe("exact-cache");
    expect(unitReads).toBe(0);
    expect(keyReads).toBe(0);

    const changed = observe(
      changeSingleLineBlockHeight(original, count - 1, 1),
    );
    keyReads = 0;
    unitReads = 0;
    const next = compose(
      [section],
      [changed, header, footer],
      {
        viewportWidth: 220,
        intrinsicChangedBlockKeys: new Set([
          flowLayout(original).blocks.at(-1)!.key,
        ]),
      },
      cached,
    );
    expect(next.paginationStats[0]).toMatchObject({
      mode: "incremental",
      recomputedFragmentainers: 1,
    });
    // Count actual source access, including compilation and rematerialization;
    // pagination stats alone omit that work and cannot guard quadratic scans.
    expect(keyReads).toBeLessThan(count * 20);
    expect(unitReads).toBeLessThan(count * 8);
    expect(next.targets).toEqual(
      compose([section], [changed, header, footer], { viewportWidth: 220 })
        .targets,
    );
  });
});
