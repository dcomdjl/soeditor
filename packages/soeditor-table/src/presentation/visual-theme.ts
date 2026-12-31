import { normalizeTableColor } from "../model/color.js";

export interface TableVisualTheme {
  readonly accent: string;
  readonly focusRing: string;
  readonly selectionTint: string;
  readonly hoverTint: string;
  readonly border: string;
  readonly borderStrong: string;
  readonly surface: string;
  readonly headerSurface: string;
  readonly stripedSurface: string;
  readonly foreground: string;
  readonly mutedForeground: string;
  /** Border marking rows that are hidden but revealed for authoring. */
  readonly hiddenRow: string;
}

export const DEFAULT_TABLE_VISUAL_THEME: TableVisualTheme = Object.freeze({
  accent: "#2563eb",
  focusRing: "rgba(37, 99, 235, 0.2)",
  selectionTint: "rgba(37, 99, 235, 0.1)",
  hoverTint: "rgba(37, 99, 235, 0.045)",
  border: "#cbd5e1",
  borderStrong: "#94a3b8",
  surface: "#ffffff",
  headerSurface: "#f1f5f9",
  stripedSurface: "#f8fafc",
  foreground: "#0f172a",
  mutedForeground: "#475569",
  hiddenRow: "#d97706",
});

const THEME_KEYS = Object.keys(
  DEFAULT_TABLE_VISUAL_THEME,
) as readonly (keyof TableVisualTheme)[];

/** Config boundary: every token must be a shared DOM/Canvas color. */
export function normalizeTableVisualTheme(
  theme: TableVisualTheme,
): TableVisualTheme {
  if (theme === null || typeof theme !== "object" || Array.isArray(theme)) {
    throw new TypeError("@soeditor/table visualTheme must be an object");
  }
  const normalized = {} as Record<keyof TableVisualTheme, string>;
  for (const key of THEME_KEYS) {
    try {
      normalized[key] = normalizeTableColor(theme[key]);
    } catch (error) {
      throw new TypeError(
        `@soeditor/table visualTheme.${key} must be a supported color token: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
  return Object.freeze(normalized);
}
