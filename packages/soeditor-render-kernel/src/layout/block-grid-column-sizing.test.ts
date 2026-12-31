import { describe, expect, it } from "vitest";

import { resolveBlockGridColumnWidths } from "./block-grid-layout.js";

describe("block-grid available-inline column sizing", () => {
  it("keeps legacy preferred widths when fit sizing is absent", () => {
    expect(
      resolveBlockGridColumnWidths({
        columnWidths: [80, 120],
        availableInlineSize: 400,
        cellPadding: 0,
        cells: [],
      }),
    ).toEqual([80, 120]);
  });

  it("fits preferred tracks to the available inline size", () => {
    expect(
      resolveBlockGridColumnWidths({
        columnWidths: [120, 120, 120, 120],
        columnSizing: { mode: "fit-available", minimumWidth: 24 },
        availableInlineSize: 600,
        cellPadding: 0,
        cells: [],
      }),
    ).toEqual([150, 150, 150, 150]);

    expect(
      resolveBlockGridColumnWidths({
        columnWidths: [120, 120, 120, 120, 120, 120],
        columnSizing: { mode: "fit-available", minimumWidth: 24 },
        availableInlineSize: 600,
        cellPadding: 0,
        cells: [],
      }),
    ).toEqual([100, 100, 100, 100, 100, 100]);
  });

  it("overflows at the declared automatic minimum instead of collapsing tracks", () => {
    expect(
      resolveBlockGridColumnWidths({
        columnWidths: Array.from({ length: 30 }, () => 120),
        columnSizing: { mode: "fit-available", minimumWidth: 24 },
        availableInlineSize: 600,
        cellPadding: 0,
        cells: [],
      }),
    ).toEqual(Array.from({ length: 30 }, () => 24));
  });

  it("preserves structural descendant minimums after available-inline fitting", () => {
    expect(
      resolveBlockGridColumnWidths({
        columnWidths: [120, 120],
        columnSizing: { mode: "fit-available", minimumWidth: 24 },
        availableInlineSize: 200,
        cellPadding: 8,
        cells: [
          {
            source: { column: 0 },
            minimumContentWidth: 140,
          },
        ],
      }),
    ).toEqual([156, 100]);
  });
});
