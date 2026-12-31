import { describe, expect, it } from "vitest";

import { normalizePageColumns } from "../model/page-columns.js";
import {
  composePagesDocumentForTest as composePagesDocument,
  createFlow,
  formatWithBodyHeight,
  linesOwnedByPage,
} from "../tests/support/pages-composition-fixtures.js";

describe("Pages multi-column composition", () => {
  it("packs Core fragmentainers into equal-width body columns on one physical page", () => {
    const format = formatWithBodyHeight(60, 260);
    const columns = normalizePageColumns({ count: 2, gap: 20 });
    const body = createFlow(
      "columns-body",
      "body-story",
      ["one", "two", "three", "four", "five", "six"],
      100,
    );
    const header = createFlow(
      "columns-header",
      "header-story",
      ["header"],
      220,
    );
    const footer = createFlow(
      "columns-footer",
      "footer-story",
      ["footer"],
      220,
    );
    const plan = composePagesDocument(
      [
        {
          key: "columns-section",
          format,
          columns,
          bodyFlowId: body.id,
          templates: new Map([
            ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
          ]),
        },
      ],
      [body, header, footer],
      { viewportWidth: 300 },
    );

    expect(plan.paginationStats[0]).toMatchObject({
      totalFragmentainers: 3,
      recomputedFragmentainers: 3,
    });
    expect(plan.pages).toHaveLength(2);
    expect(plan.pages.map((page) => linesOwnedByPage(body, page))).toEqual([
      4, 2,
    ]);

    const firstBodyPlacements = plan.pages[0]!.target.placements.filter(
      (placement) => placement.flowId === body.id,
    );
    expect(firstBodyPlacements).toHaveLength(2);
    expect(firstBodyPlacements.map((placement) => placement.rect.x)).toEqual([
      20, 140,
    ]);
    expect(
      firstBodyPlacements.map((placement) => placement.rect.width),
    ).toEqual([100, 100]);
    expect(firstBodyPlacements.map((placement) => placement.rect.y)).toEqual([
      24, 24,
    ]);

    const headerPlacement = plan.pages[0]!.target.placements.find(
      (placement) => placement.flowId === header.id,
    );
    expect(headerPlacement?.rect.width).toBe(220);
  });
});
