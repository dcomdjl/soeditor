import type {
  ParagraphInput,
  ParagraphStyleSpec,
  TextStyleSpec,
} from "../graphics/types.js";
import type { CanvasTextStyle } from "../projection/types.js";
import {
  encodeStableIdentity,
  type StableIdentityValue,
} from "../shared/stable-identity.js";
import { canvasColorTokenToRenderColor as canvasColorTokenToGraphicsColor } from "../style/color-token.js";
import type { ParagraphIntrinsicProvider } from "./paragraph-intrinsic-layout.js";
import type { ResolvedParagraphTypography } from "./typography-types.js";

/**
 * Compile paragraph-wide declarations into one immutable typography owner.
 * Relative font sizes are resolved layer by layer against the previously
 * computed style, so a scale is never copied into every text run or applied a
 * second time during IME relayout.
 */
export function resolveParagraphTypography(input: {
  readonly hostTextStyle: TextStyleSpec;
  readonly textStyleLayers?: readonly (CanvasTextStyle | undefined)[];
  readonly paragraphStyle?: ParagraphStyleSpec;
}): ResolvedParagraphTypography {
  let textStyle = input.hostTextStyle;
  for (const layer of input.textStyleLayers ?? []) {
    textStyle = mergeParagraphTextStyle(textStyle, layer);
  }
  const normalized = normalizeParagraphLineHeight(
    textStyle,
    input.paragraphStyle,
  );
  const declaredLineHeight =
    normalized.textStyle.fontSize *
    (normalized.textStyle.heightMultiplier ?? 1);
  const identity = {
    textStyle: normalized.textStyle,
    paragraphStyle: normalized.paragraphStyle ?? null,
  } as unknown as StableIdentityValue;
  return Object.freeze({
    fingerprint: encodeStableIdentity(identity),
    textStyle: normalized.textStyle,
    ...(normalized.paragraphStyle === undefined
      ? {}
      : { paragraphStyle: normalized.paragraphStyle }),
    declaredLineHeight,
  });
}

/**
 * Compile paragraph-default line height into the default SkParagraph text
 * style exactly once.
 *
 * Callers merge an explicit run style after this step, yielding the stable
 * precedence `run > paragraph > host/base`. The returned paragraph style no
 * longer carries heightMultiplier, so CanvasKit cannot apply the same
 * declaration through both ParagraphStyle and TextStyle.
 */
export function normalizeParagraphLineHeight(
  baseStyle: TextStyleSpec,
  paragraphStyle: ParagraphStyleSpec | undefined,
): Readonly<{
  readonly textStyle: TextStyleSpec;
  readonly paragraphStyle?: ParagraphStyleSpec;
}> {
  if (
    paragraphStyle === undefined ||
    paragraphStyle.heightMultiplier === undefined
  ) {
    return Object.freeze({
      textStyle: baseStyle,
      ...(paragraphStyle === undefined ? {} : { paragraphStyle }),
    });
  }
  const heightMultiplier = paragraphStyle.heightMultiplier;
  const {
    heightMultiplier: _consumedHeightMultiplier,
    ...remainingParagraphStyle
  } = paragraphStyle;
  const resolvedParagraphStyle =
    Object.keys(remainingParagraphStyle).length === 0
      ? undefined
      : Object.freeze(remainingParagraphStyle);
  return Object.freeze({
    textStyle: Object.freeze({ ...baseStyle, heightMultiplier }),
    ...(resolvedParagraphStyle === undefined
      ? {}
      : { paragraphStyle: resolvedParagraphStyle }),
  });
}

export function mergeParagraphTextStyle(
  base: TextStyleSpec,
  override: CanvasTextStyle | undefined,
): TextStyleSpec {
  if (override === undefined) {
    return base;
  }
  const decorations =
    override.textDecorations === undefined
      ? undefined
      : Object.freeze([...override.textDecorations]);
  return Object.freeze({
    ...base,
    ...(override.fontFamily === undefined
      ? {}
      : { fontFamilies: Object.freeze([override.fontFamily]) }),
    ...(override.fontSize === undefined
      ? override.fontSizeScale === undefined
        ? {}
        : { fontSize: base.fontSize * override.fontSizeScale }
      : { fontSize: override.fontSize }),
    ...(override.fontWeight === undefined
      ? {}
      : {
          fontWeight:
            override.fontWeight === "bold"
              ? 700
              : override.fontWeight === "normal"
                ? 400
                : override.fontWeight,
        }),
    ...(override.fontStyle === undefined
      ? {}
      : {
          fontSlant:
            override.fontStyle === "italic"
              ? ("italic" as const)
              : override.fontStyle === "oblique"
                ? ("oblique" as const)
                : ("upright" as const),
        }),
    ...(override.fontWidth === undefined
      ? {}
      : { fontWidth: override.fontWidth }),
    ...(override.color === undefined
      ? {}
      : { color: canvasColorTokenToGraphicsColor(override.color) }),
    ...(override.backgroundColor === undefined
      ? {}
      : {
          backgroundColor: canvasColorTokenToGraphicsColor(
            override.backgroundColor,
          ),
        }),
    ...(decorations === undefined ? {} : { decorations }),
    ...(override.textDecorationColor === undefined
      ? {}
      : {
          decorationColor: canvasColorTokenToGraphicsColor(
            override.textDecorationColor,
          ),
        }),
    ...(override.textDecorationStyle === undefined
      ? {}
      : { decorationStyle: override.textDecorationStyle }),
    ...(override.textDecorationThickness === undefined
      ? {}
      : { decorationThickness: override.textDecorationThickness }),
    ...(override.heightMultiplier === undefined
      ? {}
      : { heightMultiplier: override.heightMultiplier }),
    ...(override.halfLeading === undefined
      ? {}
      : { halfLeading: override.halfLeading }),
    ...(override.letterSpacing === undefined
      ? {}
      : { letterSpacing: override.letterSpacing }),
    ...(override.wordSpacing === undefined
      ? {}
      : { wordSpacing: override.wordSpacing }),
    ...(override.wordBreak === undefined
      ? {}
      : { wordBreak: override.wordBreak }),
    ...(override.locale === undefined ? {} : { locale: override.locale }),
    ...(override.fontFeatures === undefined
      ? {}
      : {
          fontFeatures: Object.freeze(
            override.fontFeatures.map((feature) =>
              Object.freeze({ ...feature }),
            ),
          ),
        }),
    ...(override.fontVariations === undefined
      ? {}
      : {
          fontVariations: Object.freeze(
            override.fontVariations.map((variation) =>
              Object.freeze({ ...variation }),
            ),
          ),
        }),
    ...(override.textShadows === undefined
      ? {}
      : {
          shadows: Object.freeze(
            override.textShadows.map((shadow) =>
              Object.freeze({
                color:
                  shadow.color.toLowerCase() === "currentcolor"
                    ? ((override.color === undefined
                        ? base.color
                        : canvasColorTokenToGraphicsColor(override.color)) ??
                      Object.freeze({
                        red: 0,
                        green: 0,
                        blue: 0,
                        alpha: 1,
                      }))
                    : canvasColorTokenToGraphicsColor(shadow.color),
                offsetX: shadow.offsetX,
                offsetY: shadow.offsetY,
                blurRadius: shadow.blurRadius,
              }),
            ),
          ),
        }),
  });
}

/** Resolve ordered inline declaration layers against a computed paragraph base. */
export function resolveInlineTextStyle(
  base: TextStyleSpec,
  layers: readonly CanvasTextStyle[] | undefined,
): TextStyleSpec {
  let resolved = base;
  for (const layer of layers ?? []) {
    resolved = mergeParagraphTextStyle(resolved, layer);
  }
  return resolved;
}

export function paragraphResourceFingerprint(
  provider: ParagraphIntrinsicProvider,
  input: ParagraphInput,
): string {
  const fontRevision = provider.fontRevision;
  return JSON.stringify({ fontRevision, input });
}
