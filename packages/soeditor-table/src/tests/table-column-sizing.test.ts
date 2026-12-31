import { describe, expect, it } from "vitest";

import { normalizeTableConfig } from "../config/normalize.js";
import { createTableColumnSizingPlan } from "../layout/column-sizing.js";
import { DEFAULT_TABLE_VISUAL_THEME } from "../presentation/visual-theme.js";

const AUTO_POLICY = normalizeTableConfig({
  defaultColumnWidth: 120,
  minimumColumnWidth: 40,
  minimumRowHeight: 40,
  cellPadding: 8,
  minimumLineHeight: 20,
  visualTheme: DEFAULT_TABLE_VISUAL_THEME,
}).layout;

describe("@soeditor/table column sizing plan", () => {
  it("uses fit-available while official colWidths are absent", () => {
    const plan = createTableColumnSizingPlan(
      { tableKey: "table", columnCount: 3, columnWidths: undefined },
      AUTO_POLICY,
    );

    expect(plan).toEqual({
      mode: "fit-available",
      preferredWidths: [120, 120, 120],
      minimumWidth: 24,
    });
    expect(Object.isFrozen(plan)).toBe(true);
    expect(Object.isFrozen(plan.preferredWidths)).toBe(true);
  });

  it("treats persisted official colWidths as explicit fixed state", () => {
    expect(
      createTableColumnSizingPlan(
        { tableKey: "table", columnCount: 3, columnWidths: [90, 110, 130] },
        AUTO_POLICY,
      ),
    ).toEqual({
      mode: "fixed",
      preferredWidths: [90, 110, 130],
    });
  });

  it("supports an editor-level fixed policy without adding document state", () => {
    const fixedPolicy = Object.freeze({
      ...AUTO_POLICY,
      columnSizing: "fixed" as const,
    });
    expect(
      createTableColumnSizingPlan(
        { tableKey: "table", columnCount: 2, columnWidths: undefined },
        fixedPolicy,
      ),
    ).toEqual({ mode: "fixed", preferredWidths: [120, 120] });
  });

  it("fails closed for malformed persisted widths", () => {
    expect(() =>
      createTableColumnSizingPlan(
        { tableKey: "table", columnCount: 2, columnWidths: [80] },
        AUTO_POLICY,
      ),
    ).toThrow(/expected 2/u);
    expect(
      createTableColumnSizingPlan(
        { tableKey: "table", columnCount: 2, columnWidths: [24, 39] },
        AUTO_POLICY,
      ),
    ).toEqual({ mode: "fixed", preferredWidths: [24, 39] });
    expect(() =>
      createTableColumnSizingPlan(
        { tableKey: "table", columnCount: 2, columnWidths: [23, 80] },
        AUTO_POLICY,
      ),
    ).toThrow(/minimumAutoColumnWidth/u);
  });
});
