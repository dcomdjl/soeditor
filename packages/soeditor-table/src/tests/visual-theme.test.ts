import { describe, expect, it } from "vitest";

import { normalizeTableConfig } from "../config/normalize.js";
import { compileTableDomCssVariables } from "../presentation/dom/css.js";
import {
  DEFAULT_TABLE_VISUAL_THEME,
  normalizeTableVisualTheme,
} from "../presentation/visual-theme.js";

const BASE_CONFIG = {
  defaultColumnWidth: 120,
  minimumColumnWidth: 40,
  minimumRowHeight: 40,
  cellPadding: 8,
} as const;

describe("@soeditor/table visual theme", () => {
  it("compiles one immutable DOM/Canvas presentation recipe", () => {
    const config = normalizeTableConfig({
      ...BASE_CONFIG,
      visualTheme: {
        ...DEFAULT_TABLE_VISUAL_THEME,
        accent: "#7c3aed",
        border: "#a78bfa",
        headerSurface: "#ede9fe",
        stripedSurface: "#f5f3ff",
        hiddenRow: "#be123c",
      },
    });
    expect(Object.isFrozen(config.presentation)).toBe(true);
    expect(config.presentation.grid.border).toEqual({
      color: "#a78bfa",
      width: 1,
    });
    expect(config.presentation.hiddenRow).toEqual({
      foreground: DEFAULT_TABLE_VISUAL_THEME.mutedForeground,
      borderColor: "#be123c",
    });
    const variables = compileTableDomCssVariables(config);
    expect(variables).toMatchObject({
      "--soeditor-table-accent": "#7c3aed",
      "--soeditor-table-border": "#a78bfa",
      "--soeditor-table-header-background": "#ede9fe",
      "--soeditor-table-striped-background": "#f5f3ff",
      "--soeditor-table-hidden-row-color": "#be123c",
      "--soeditor-table-hidden-row-text":
        DEFAULT_TABLE_VISUAL_THEME.mutedForeground,
    });
    expect(Object.isFrozen(variables)).toBe(true);
  });

  it("rejects non-object themes and unsupported color tokens at the config boundary", () => {
    expect(() =>
      normalizeTableVisualTheme(
        null as unknown as typeof DEFAULT_TABLE_VISUAL_THEME,
      ),
    ).toThrow(/visualTheme must be an object/u);
    expect(() =>
      normalizeTableVisualTheme({ ...DEFAULT_TABLE_VISUAL_THEME, border: " " }),
    ).toThrow(/visualTheme\.border/u);
    expect(() =>
      normalizeTableVisualTheme({
        ...DEFAULT_TABLE_VISUAL_THEME,
        selectionTint: "var(--selection-tint)",
      }),
    ).toThrow(/visualTheme\.selectionTint/u);
  });
});
