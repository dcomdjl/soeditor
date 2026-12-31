import { describe, expect, it } from "vitest";

import {
  adjacentGridCell,
  adjustGridSelectionFocus,
  gridCornerCells,
  resolveGridRangeNormalization,
  resolvePointerExtensionBase,
  type GridSelectionCell,
} from "./grid-selection.js";

/** 3x3 row-major grid C00..C22. */
const GRID: readonly GridSelectionCell[] = Array.from(
  { length: 9 },
  (_, i) => ({
    key: `C${Math.floor(i / 3)}${i % 3}`,
    row: Math.floor(i / 3),
    column: i % 3,
  }),
);

const T = (cellKey: string, gridKey = "T") => ({ gridKey, cellKey });

describe("resolveGridRangeNormalization ($fixRangeSelectionForSelectedTable)", () => {
  it("keeps ranges inside one cell or entirely outside grids", () => {
    expect(resolveGridRangeNormalization([], [])).toEqual({ kind: "none" });
    expect(resolveGridRangeNormalization([T("C11")], [T("C11")])).toEqual({
      kind: "none",
    });
  });

  it("promotes a range across cells of one grid to a grid selection", () => {
    expect(resolveGridRangeNormalization([T("C00")], [T("C11")])).toEqual({
      kind: "grid-selection",
      gridKey: "T",
      anchorCellKey: "C00",
      focusCellKey: "C11",
    });
  });

  it("covers the focus grid when extending from outside into it", () => {
    expect(resolveGridRangeNormalization([], [T("C11")])).toEqual({
      kind: "cover-focus-grid",
      gridKey: "T",
    });
    // From an outer cell into a table nested in another outer cell.
    expect(
      resolveGridRangeNormalization([T("C00")], [T("C11"), T("N00", "N")]),
    ).toEqual({ kind: "cover-focus-grid", gridKey: "N" });
  });

  it("covers the anchor grid when the focus leaves it", () => {
    expect(resolveGridRangeNormalization([T("C11")], [])).toEqual({
      kind: "cover-anchor-grid",
      gridKey: "T",
    });
    expect(
      resolveGridRangeNormalization([T("C11"), T("N00", "N")], [T("C00")]),
    ).toEqual({ kind: "cover-anchor-grid", gridKey: "N" });
  });

  it("leaves ranges between two unrelated grids alone", () => {
    expect(
      resolveGridRangeNormalization([T("C00", "A")], [T("C00", "B")]),
    ).toEqual({ kind: "none" });
  });
});

describe("adjustGridSelectionFocus ($adjustFocusInDirection)", () => {
  const move = (
    anchor: string,
    focus: string,
    direction: "backward" | "forward" | "up" | "down",
  ) => adjustGridSelectionFocus(GRID, anchor, focus, direction);

  it("moves the focus corner and stops at the grid edge", () => {
    expect(move("C00", "C01", "forward")).toEqual({
      anchorCellKey: "C00",
      focusCellKey: "C02",
    });
    expect(move("C00", "C02", "forward")).toBeNull();
    expect(move("C00", "C02", "down")).toEqual({
      anchorCellKey: "C00",
      focusCellKey: "C12",
    });
    expect(move("C00", "C10", "backward")).toBeNull();
    expect(move("C00", "C10", "up")).toEqual({
      anchorCellKey: "C00",
      focusCellKey: "C00",
    });
    expect(move("C00", "C00", "up")).toBeNull();
    // Matches the DOM traces C02..C10 -> C02..C11 and C10..C02 -> C10..C01.
    expect(move("C02", "C10", "forward")).toEqual({
      anchorCellKey: "C02",
      focusCellKey: "C11",
    });
    expect(move("C10", "C02", "backward")).toEqual({
      anchorCellKey: "C10",
      focusCellKey: "C01",
    });
  });

  it("keeps a rectangle over merged cells", () => {
    // A0 spans two columns on row 0; row 1 has B0 B1.
    const merged: GridSelectionCell[] = [
      { key: "A0", row: 0, column: 0, columnSpan: 2 },
      { key: "A2", row: 0, column: 2 },
      { key: "B0", row: 1, column: 0 },
      { key: "B1", row: 1, column: 1 },
      { key: "B2", row: 1, column: 2 },
    ];
    expect(adjustGridSelectionFocus(merged, "B0", "B0", "up")).toEqual({
      anchorCellKey: "B0",
      focusCellKey: "A0",
    });
    expect(adjustGridSelectionFocus(merged, "A0", "A0", "forward")).toEqual({
      anchorCellKey: "A0",
      focusCellKey: "A2",
    });
  });
});

describe("grid cell order", () => {
  it("walks source order across rows and exposes corner cells", () => {
    expect(adjacentGridCell(GRID, "C02", "forward")).toBe("C10");
    expect(adjacentGridCell(GRID, "C10", "backward")).toBe("C02");
    expect(adjacentGridCell(GRID, "C22", "forward")).toBeNull();
    expect(gridCornerCells(GRID)).toEqual({
      firstCellKey: "C00",
      lastCellKey: "C22",
    });
  });
});

describe("resolvePointerExtensionBase", () => {
  it("keeps the anchor on directional platforms", () => {
    expect(
      resolvePointerExtensionBase({
        anchor: 5,
        focus: 10,
        target: 0,
        behavior: "directional",
      }),
    ).toBe("anchor");
  });

  it("keeps the endpoint farther from the click on macOS", () => {
    const mac = (anchor: number, focus: number, target: number) =>
      resolvePointerExtensionBase({ anchor, focus, target, behavior: "mac" });
    expect(mac(2, 2, 0)).toBe("anchor");
    expect(mac(2, 10, 0)).toBe("focus");
    expect(mac(2, 10, 12)).toBe("anchor");
    expect(mac(10, 2, 0)).toBe("anchor");
    expect(mac(2, 10, 4)).toBe("focus");
    expect(mac(2, 10, 9)).toBe("anchor");
    // Equal distance keeps the end (Blink: distance_to_start <= distance_to_end).
    expect(mac(2, 10, 6)).toBe("focus");
  });
});
