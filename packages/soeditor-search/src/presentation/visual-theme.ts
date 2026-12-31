import { normalizeCanvasColorToken } from "@soeditor/surface-canvas/extension";

import { assertSearchPlainRecord } from "../model/validation.js";

export interface SearchVisualTheme {
  readonly matchBackground: string;
  readonly activeMatchBackground: string;
}

export const DEFAULT_SEARCH_VISUAL_THEME: SearchVisualTheme = Object.freeze({
  matchBackground: "rgba(250, 204, 21, 0.38)",
  activeMatchBackground: "rgba(249, 115, 22, 0.52)",
});

export function normalizeSearchVisualTheme(
  theme: SearchVisualTheme,
): SearchVisualTheme {
  assertSearchPlainRecord(theme, "visualTheme", [
    "matchBackground",
    "activeMatchBackground",
  ]);
  return Object.freeze({
    matchBackground: normalizeCanvasColorToken(theme.matchBackground),
    activeMatchBackground: normalizeCanvasColorToken(
      theme.activeMatchBackground,
    ),
  });
}
