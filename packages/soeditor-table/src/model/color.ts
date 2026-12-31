import { normalizeCanvasColorToken } from "@soeditor/surface-canvas/extension";

/**
 * The single Table color authority: the SkParagraph token subset, which is
 * equally valid as DOM CSS. Theme config, border state, cell background
 * payloads and clipboard export all validate through this one rule.
 */
export function normalizeTableColor(value: string): string {
  return normalizeCanvasColorToken(value);
}

/** Non-throwing form for untrusted values that are dropped rather than rejected. */
export function parseTableColor(value: string | null): string | null {
  if (value === null) return null;
  try {
    return normalizeCanvasColorToken(value);
  } catch {
    return null;
  }
}
