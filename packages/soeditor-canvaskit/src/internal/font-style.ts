import type { CanvasKit, FontStyle } from "canvaskit-wasm";

import type { FontStyleDescriptor } from "@soeditor/render-kernel";

/** Shared pure mapping used by both the font domain and paragraph builder. */
export function toCanvasKitFontStyle(
  canvasKit: CanvasKit,
  descriptor: FontStyleDescriptor | undefined,
): FontStyle {
  return {
    weight: fontWeight(canvasKit, descriptor?.weight),
    width: fontWidth(canvasKit, descriptor?.width),
    slant:
      descriptor?.slant === "italic"
        ? canvasKit.FontSlant.Italic
        : descriptor?.slant === "oblique"
          ? canvasKit.FontSlant.Oblique
          : canvasKit.FontSlant.Upright,
  };
}

function fontWeight(
  canvasKit: CanvasKit,
  weight = 400,
): NonNullable<FontStyle["weight"]> {
  if (!Number.isFinite(weight) || weight < 1 || weight > 1000) {
    throw new RangeError(
      `Font weight must be in [1, 1000], received ${weight}`,
    );
  }
  if (weight < 150) return canvasKit.FontWeight.Thin;
  if (weight < 250) return canvasKit.FontWeight.ExtraLight;
  if (weight < 350) return canvasKit.FontWeight.Light;
  if (weight < 450) return canvasKit.FontWeight.Normal;
  if (weight < 550) return canvasKit.FontWeight.Medium;
  if (weight < 650) return canvasKit.FontWeight.SemiBold;
  if (weight < 750) return canvasKit.FontWeight.Bold;
  if (weight < 850) return canvasKit.FontWeight.ExtraBold;
  if (weight < 950) return canvasKit.FontWeight.Black;
  return canvasKit.FontWeight.ExtraBlack;
}

function fontWidth(
  canvasKit: CanvasKit,
  width: FontStyleDescriptor["width"] = "normal",
): NonNullable<FontStyle["width"]> {
  const values = {
    "ultra-condensed": canvasKit.FontWidth.UltraCondensed,
    "extra-condensed": canvasKit.FontWidth.ExtraCondensed,
    condensed: canvasKit.FontWidth.Condensed,
    "semi-condensed": canvasKit.FontWidth.SemiCondensed,
    normal: canvasKit.FontWidth.Normal,
    "semi-expanded": canvasKit.FontWidth.SemiExpanded,
    expanded: canvasKit.FontWidth.Expanded,
    "extra-expanded": canvasKit.FontWidth.ExtraExpanded,
    "ultra-expanded": canvasKit.FontWidth.UltraExpanded,
  } as const;
  return values[width];
}
