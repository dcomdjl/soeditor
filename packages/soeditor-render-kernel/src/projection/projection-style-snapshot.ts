import { normalizeCanvasBoxStyle } from "../style/box-model.js";
import { normalizeCanvasColorToken } from "../style/color-token.js";
import {
  throwAdapterProjectionError,
  validateOptionalNonNegativeFinite,
  validateStyleKeys,
} from "./adapter-projection-boundary.js";
import type {
  CanvasBlock,
  CanvasBlockGridCellChromeStyle,
  CanvasBoxStyle,
  CanvasChromeStyle,
  CanvasGlyphStyle,
  CanvasInlineFormattingContext,
  CanvasPaint,
  CanvasTextStyle,
  CanvasTransientTextStyle,
} from "./types.js";

export function freezeInlineFormattingContext(
  context: CanvasInlineFormattingContext,
  adapterId: string,
  sourceKey: string,
): CanvasInlineFormattingContext {
  validateStyleKeys(
    context,
    ["width", "height", "verticalAlign"],
    "inline formatting context",
    adapterId,
    sourceKey,
  );
  validateOptionalNonNegativeFinite(
    context.width,
    "inline formatting width",
    adapterId,
    sourceKey,
  );
  validateOptionalNonNegativeFinite(
    context.height,
    "inline formatting height",
    adapterId,
    sourceKey,
  );
  if (
    context.verticalAlign !== undefined &&
    context.verticalAlign !== "baseline" &&
    context.verticalAlign !== "super" &&
    context.verticalAlign !== "sub"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "inline formatting verticalAlign must be baseline, super, or sub",
    );
  }
  return Object.freeze({
    ...(context.width === undefined ? {} : { width: context.width }),
    ...(context.height === undefined ? {} : { height: context.height }),
    ...(context.verticalAlign === undefined
      ? {}
      : { verticalAlign: context.verticalAlign }),
  });
}

export function freezeTextStyle(
  style: CanvasTextStyle,
  adapterId: string,
  sourceKey: string,
): CanvasTextStyle {
  validateStyleKeys(
    style,
    CANVAS_TEXT_STYLE_KEYS,
    "text style",
    adapterId,
    sourceKey,
  );
  validateGlyphStyle(style, adapterId, sourceKey);
  if (style.backgroundColor !== undefined) {
    validateColorString(
      style.backgroundColor,
      "text-run backgroundColor",
      adapterId,
      sourceKey,
    );
  }
  return Object.freeze({
    ...snapshotGlyphStyle(style),
    ...(style.backgroundColor === undefined
      ? {}
      : {
          backgroundColor: normalizeCanvasColorToken(style.backgroundColor),
        }),
  });
}

export function freezeBlockParagraphStyle(
  style: CanvasBlock["paragraphStyle"] & object,
  adapterId: string,
  sourceKey: string,
): NonNullable<CanvasBlock["paragraphStyle"]> {
  validateStyleKeys(
    style,
    [
      "textAlign",
      "textDirection",
      "heightMultiplier",
      "maxLines",
      "ellipsis",
      "replaceTabCharacters",
    ] as const,
    "block paragraph style",
    adapterId,
    sourceKey,
  );
  const textAlign = style.textAlign;
  if (
    textAlign !== undefined &&
    textAlign !== "left" &&
    textAlign !== "right" &&
    textAlign !== "center" &&
    textAlign !== "justify" &&
    textAlign !== "start" &&
    textAlign !== "end"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "block paragraph textAlign must be left, right, center, justify, start, or end",
    );
  }
  const textDirection = style.textDirection;
  if (
    textDirection !== undefined &&
    textDirection !== "ltr" &&
    textDirection !== "rtl"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "block paragraph textDirection must be ltr or rtl",
    );
  }
  if (
    style.heightMultiplier !== undefined &&
    (!Number.isFinite(style.heightMultiplier) || style.heightMultiplier <= 0)
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "block paragraph heightMultiplier must be a positive finite number",
    );
  }
  if (
    style.maxLines !== undefined &&
    (!Number.isSafeInteger(style.maxLines) || style.maxLines <= 0)
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "block paragraph maxLines must be a positive safe integer",
    );
  }
  if (
    style.ellipsis !== undefined &&
    (typeof style.ellipsis !== "string" ||
      style.ellipsis.includes("\n") ||
      style.ellipsis.includes("\r"))
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "block paragraph ellipsis must be a single-line string",
    );
  }
  if (
    style.replaceTabCharacters !== undefined &&
    typeof style.replaceTabCharacters !== "boolean"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "block paragraph replaceTabCharacters must be boolean",
    );
  }
  return Object.freeze({
    ...(style.textAlign === undefined ? {} : { textAlign: style.textAlign }),
    ...(style.textDirection === undefined
      ? {}
      : { textDirection: style.textDirection }),
    ...(style.heightMultiplier === undefined
      ? {}
      : { heightMultiplier: style.heightMultiplier }),
    ...(style.maxLines === undefined ? {} : { maxLines: style.maxLines }),
    ...(style.ellipsis === undefined ? {} : { ellipsis: style.ellipsis }),
    ...(style.replaceTabCharacters === undefined
      ? {}
      : { replaceTabCharacters: style.replaceTabCharacters }),
  });
}

export function validateProjectionVisibility(
  visibility: "visible" | "hidden" | undefined,
  kind: "text" | "inline" | "block" | "block-container" | "atom",
  adapterId: string,
  sourceKey: string,
): void {
  if (
    visibility !== undefined &&
    visibility !== "visible" &&
    visibility !== "hidden"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${kind} visibility must be visible or hidden`,
    );
  }
}

export function validateInlineChromeGeometry(
  geometry: "line-box" | "tight" | undefined,
  adapterId: string,
  sourceKey: string,
): void {
  if (
    geometry !== undefined &&
    geometry !== "line-box" &&
    geometry !== "tight"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "inline contentChromeGeometry must be line-box or tight",
    );
  }
}

const CANVAS_GLYPH_STYLE_KEYS = Object.freeze([
  "color",
  "fontFamily",
  "fontSize",
  "fontSizeScale",
  "fontStyle",
  "fontWeight",
  "fontWidth",
  "textDecorations",
  "textDecorationColor",
  "textDecorationStyle",
  "textDecorationThickness",
  "heightMultiplier",
  "halfLeading",
  "letterSpacing",
  "wordSpacing",
  "wordBreak",
  "locale",
  "fontFeatures",
  "fontVariations",
  "textShadows",
] as const);

const CANVAS_TEXT_STYLE_KEYS = Object.freeze([
  ...CANVAS_GLYPH_STYLE_KEYS,
  "backgroundColor",
] as const);

const CANVAS_CHROME_STYLE_KEYS = Object.freeze([
  "background",
  "border",
  "borderRadius",
  "boxShadows",
  "opacity",
  "textLineMarks",
] as const);

export function freezeGlyphStyle(
  style: CanvasGlyphStyle,
  adapterId: string,
  sourceKey: string,
): CanvasGlyphStyle {
  validateStyleKeys(
    style,
    CANVAS_GLYPH_STYLE_KEYS,
    "glyph style",
    adapterId,
    sourceKey,
  );
  validateGlyphStyle(style, adapterId, sourceKey);
  return snapshotGlyphStyle(style);
}

function snapshotGlyphStyle<TStyle extends CanvasGlyphStyle>(
  style: TStyle,
): TStyle {
  return Object.freeze({
    ...(style.color === undefined
      ? {}
      : { color: normalizeCanvasColorToken(style.color) }),
    ...(style.fontFamily === undefined ? {} : { fontFamily: style.fontFamily }),
    ...(style.fontSize === undefined ? {} : { fontSize: style.fontSize }),
    ...(style.fontSizeScale === undefined
      ? {}
      : { fontSizeScale: style.fontSizeScale }),
    ...(style.fontStyle === undefined ? {} : { fontStyle: style.fontStyle }),
    ...(style.fontWeight === undefined ? {} : { fontWeight: style.fontWeight }),
    ...(style.fontWidth === undefined ? {} : { fontWidth: style.fontWidth }),
    ...(style.textDecorationColor === undefined
      ? {}
      : {
          textDecorationColor: normalizeCanvasColorToken(
            style.textDecorationColor,
          ),
        }),
    ...(style.textDecorations === undefined
      ? {}
      : { textDecorations: Object.freeze([...style.textDecorations]) }),
    ...(style.fontFeatures === undefined
      ? {}
      : {
          fontFeatures: Object.freeze(
            style.fontFeatures.map((feature) =>
              Object.freeze({ tag: feature.tag, value: feature.value }),
            ),
          ),
        }),
    ...(style.fontVariations === undefined
      ? {}
      : {
          fontVariations: Object.freeze(
            style.fontVariations.map((variation) =>
              Object.freeze({ axis: variation.axis, value: variation.value }),
            ),
          ),
        }),
    ...(style.textShadows === undefined
      ? {}
      : {
          textShadows: Object.freeze(
            style.textShadows.map((shadow) =>
              Object.freeze({
                color:
                  shadow.color.trim().toLowerCase() === "currentcolor"
                    ? "currentColor"
                    : normalizeCanvasColorToken(shadow.color),
                offsetX: shadow.offsetX,
                offsetY: shadow.offsetY,
                blurRadius: shadow.blurRadius,
              }),
            ),
          ),
        }),
    ...(style.textDecorationStyle === undefined
      ? {}
      : { textDecorationStyle: style.textDecorationStyle }),
    ...(style.textDecorationThickness === undefined
      ? {}
      : { textDecorationThickness: style.textDecorationThickness }),
    ...(style.heightMultiplier === undefined
      ? {}
      : { heightMultiplier: style.heightMultiplier }),
    ...(style.halfLeading === undefined
      ? {}
      : { halfLeading: style.halfLeading }),
    ...(style.letterSpacing === undefined
      ? {}
      : { letterSpacing: style.letterSpacing }),
    ...(style.wordSpacing === undefined
      ? {}
      : { wordSpacing: style.wordSpacing }),
    ...(style.wordBreak === undefined ? {} : { wordBreak: style.wordBreak }),
    ...(style.locale === undefined ? {} : { locale: style.locale }),
  }) as TStyle;
}

export function freezeChromeStyle(
  style: CanvasChromeStyle,
  adapterId: string,
  sourceKey: string,
): CanvasChromeStyle {
  validateStyleKeys(
    style,
    CANVAS_CHROME_STYLE_KEYS,
    "chrome style",
    adapterId,
    sourceKey,
  );
  validateChromeStyle(style, adapterId, sourceKey);
  return snapshotChromeStyle(style);
}

export function freezeBoxStyle(
  style: CanvasBoxStyle,
  adapterId: string,
  sourceKey: string,
): CanvasBoxStyle {
  try {
    return normalizeCanvasBoxStyle(style);
  } catch (error) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      error instanceof Error ? error.message : String(error),
    );
  }
}

export function freezeBlockGridCellChromeStyle(
  style: CanvasBlockGridCellChromeStyle,
  adapterId: string,
  sourceKey: string,
): CanvasBlockGridCellChromeStyle {
  validateStyleKeys(
    style,
    [
      "background",
      "borderRadius",
      "boxShadows",
      "opacity",
      "collapsedBorderColor",
      "collapsedBorderWidth",
    ] as const,
    "block-grid cell chrome style",
    adapterId,
    sourceKey,
  );
  validateChromeStyle(style, adapterId, sourceKey);
  if (style.collapsedBorderColor !== undefined) {
    validateColorString(
      style.collapsedBorderColor,
      "block-grid cell collapsedBorderColor",
      adapterId,
      sourceKey,
    );
  }
  validateOptionalNonNegativeFinite(
    style.collapsedBorderWidth,
    "block-grid cell collapsedBorderWidth",
    adapterId,
    sourceKey,
  );
  const snapshot = snapshotChromeStyle(style);
  return Object.freeze({
    ...snapshot,
    ...(style.collapsedBorderColor === undefined
      ? {}
      : {
          collapsedBorderColor: normalizeCanvasColorToken(
            style.collapsedBorderColor,
          ),
        }),
    ...(style.collapsedBorderWidth === undefined
      ? {}
      : { collapsedBorderWidth: style.collapsedBorderWidth }),
  });
}

function validateGlyphStyle(
  style: CanvasGlyphStyle,
  adapterId: string,
  sourceKey: string,
): void {
  if (
    style.wordBreak !== undefined &&
    style.wordBreak !== "normal" &&
    style.wordBreak !== "break-all"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "wordBreak must be normal or break-all",
    );
  }
  if (
    style.fontFamily !== undefined &&
    (typeof style.fontFamily !== "string" ||
      style.fontFamily.trim().length === 0 ||
      /[\r\n]/u.test(style.fontFamily))
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "fontFamily must be a non-empty single-line string",
    );
  }
  if (style.color !== undefined) {
    validateColorString(style.color, "glyph color", adapterId, sourceKey);
  }
  if (style.textDecorationColor !== undefined) {
    validateColorString(
      style.textDecorationColor,
      "glyph textDecorationColor",
      adapterId,
      sourceKey,
    );
  }
  if (
    style.fontSize !== undefined &&
    (!Number.isFinite(style.fontSize) || style.fontSize <= 0)
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "fontSize must be a positive finite number",
    );
  }
  if (
    style.fontSizeScale !== undefined &&
    (!Number.isFinite(style.fontSizeScale) || style.fontSizeScale <= 0)
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "fontSizeScale must be a positive finite number",
    );
  }
  if (
    typeof style.fontWeight === "number" &&
    (!Number.isFinite(style.fontWeight) || style.fontWeight <= 0)
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "numeric fontWeight must be a positive finite number",
    );
  }
  if (
    typeof style.fontWeight === "string" &&
    style.fontWeight !== "normal" &&
    style.fontWeight !== "bold"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "fontWeight must be normal, bold, or a positive finite number",
    );
  }
  if (
    style.fontStyle !== undefined &&
    style.fontStyle !== "normal" &&
    style.fontStyle !== "italic" &&
    style.fontStyle !== "oblique"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "fontStyle must be normal, italic, or oblique",
    );
  }
  if (
    style.fontWidth !== undefined &&
    style.fontWidth !== "ultra-condensed" &&
    style.fontWidth !== "extra-condensed" &&
    style.fontWidth !== "condensed" &&
    style.fontWidth !== "semi-condensed" &&
    style.fontWidth !== "normal" &&
    style.fontWidth !== "semi-expanded" &&
    style.fontWidth !== "expanded" &&
    style.fontWidth !== "extra-expanded" &&
    style.fontWidth !== "ultra-expanded"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "fontWidth must be a supported OpenType width",
    );
  }
  if (style.textDecorations !== undefined) {
    if (!Array.isArray(style.textDecorations)) {
      throwAdapterProjectionError(
        adapterId,
        sourceKey,
        "textDecorations must be an array",
      );
    }
    const decorations = new Set<string>();
    for (const decoration of style.textDecorations) {
      if (
        decoration !== "underline" &&
        decoration !== "overline" &&
        decoration !== "line-through"
      ) {
        throwAdapterProjectionError(
          adapterId,
          sourceKey,
          "textDecorations may contain underline, overline, or line-through",
        );
      }
      if (decorations.has(decoration)) {
        throwAdapterProjectionError(
          adapterId,
          sourceKey,
          "textDecorations must not contain duplicates",
        );
      }
      decorations.add(decoration);
    }
  }
  if (
    style.textDecorationStyle !== undefined &&
    style.textDecorationStyle !== "solid" &&
    style.textDecorationStyle !== "double" &&
    style.textDecorationStyle !== "dotted" &&
    style.textDecorationStyle !== "dashed" &&
    style.textDecorationStyle !== "wavy"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "textDecorationStyle must be solid, double, dotted, dashed, or wavy",
    );
  }
  validateOptionalNonNegativeFinite(
    style.textDecorationThickness,
    "textDecorationThickness",
    adapterId,
    sourceKey,
  );
  if (
    style.heightMultiplier !== undefined &&
    (!Number.isFinite(style.heightMultiplier) || style.heightMultiplier <= 0)
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "heightMultiplier must be a positive finite number",
    );
  }
  if (
    style.halfLeading !== undefined &&
    typeof style.halfLeading !== "boolean"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "halfLeading must be boolean",
    );
  }
  for (const [label, value] of [
    ["letterSpacing", style.letterSpacing],
    ["wordSpacing", style.wordSpacing],
  ] as const) {
    if (value !== undefined && !Number.isFinite(value)) {
      throwAdapterProjectionError(
        adapterId,
        sourceKey,
        `${label} must be finite`,
      );
    }
  }
  if (
    style.locale !== undefined &&
    (typeof style.locale !== "string" ||
      style.locale.trim().length === 0 ||
      style.locale.includes("\n") ||
      style.locale.includes("\r"))
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "locale must be a non-empty single-line string",
    );
  }
  validateOpenTypeValues(
    style.fontFeatures,
    "fontFeatures",
    "tag",
    adapterId,
    sourceKey,
  );
  validateOpenTypeValues(
    style.fontVariations,
    "fontVariations",
    "axis",
    adapterId,
    sourceKey,
  );
  if (style.textShadows !== undefined) {
    if (!Array.isArray(style.textShadows)) {
      throwAdapterProjectionError(
        adapterId,
        sourceKey,
        "textShadows must be an array with at most 64 entries",
      );
    }
    for (const shadow of style.textShadows) {
      validateShadow(shadow, "text shadow", false, adapterId, sourceKey);
    }
  }
}

function validateChromeStyle(
  style: CanvasChromeStyle,
  adapterId: string,
  sourceKey: string,
): void {
  validatePaint(style.background, "background", adapterId, sourceKey);
  validateStroke(style.border, "border", adapterId, sourceKey, true);
  validateCornerRadii(style.borderRadius, adapterId, sourceKey);
  if (style.boxShadows !== undefined) {
    if (!Array.isArray(style.boxShadows)) {
      throwAdapterProjectionError(
        adapterId,
        sourceKey,
        "boxShadows must be an array with at most 64 entries",
      );
    }
    for (const shadow of style.boxShadows) {
      validateShadow(shadow, "box shadow", true, adapterId, sourceKey);
    }
  }
  if (
    style.opacity !== undefined &&
    (!Number.isFinite(style.opacity) || style.opacity < 0 || style.opacity > 1)
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "opacity must be a finite number in the inclusive range [0, 1]",
    );
  }
  if (style.textLineMarks !== undefined) {
    if (
      !Array.isArray(style.textLineMarks) ||
      style.textLineMarks.length > 16
    ) {
      throwAdapterProjectionError(
        adapterId,
        sourceKey,
        "textLineMarks must be an array with at most 16 entries",
      );
    }
    for (const mark of style.textLineMarks) {
      if (typeof mark !== "object" || mark === null || Array.isArray(mark)) {
        throwAdapterProjectionError(
          adapterId,
          sourceKey,
          "textLineMarks entry must be an object",
        );
      }
      validateStyleKeys(
        mark,
        ["position", "count", "color", "thickness", "gap", "style"],
        "textLineMarks entry",
        adapterId,
        sourceKey,
      );
      if (mark.position !== "underline" && mark.position !== "line-through") {
        throwAdapterProjectionError(
          adapterId,
          sourceKey,
          'textLineMarks position must be "underline" or "line-through"',
        );
      }
      if (
        !Number.isSafeInteger(mark.count) ||
        mark.count < 1 ||
        mark.count > 6
      ) {
        throwAdapterProjectionError(
          adapterId,
          sourceKey,
          "textLineMarks count must be an integer in the range [1, 6]",
        );
      }
      validateColorString(
        mark.color,
        "textLineMarks color",
        adapterId,
        sourceKey,
      );
      if (
        mark.thickness !== undefined &&
        (!Number.isFinite(mark.thickness) ||
          mark.thickness <= 0 ||
          mark.thickness > 16)
      ) {
        throwAdapterProjectionError(
          adapterId,
          sourceKey,
          "textLineMarks thickness must be a positive finite number <= 16",
        );
      }
      if (
        mark.gap !== undefined &&
        (!Number.isFinite(mark.gap) || mark.gap < 0 || mark.gap > 16)
      ) {
        throwAdapterProjectionError(
          adapterId,
          sourceKey,
          "textLineMarks gap must be a non-negative finite number <= 16",
        );
      }
      if (
        mark.style !== undefined &&
        mark.style !== "solid" &&
        mark.style !== "dashed"
      ) {
        throwAdapterProjectionError(
          adapterId,
          sourceKey,
          'textLineMarks style must be "solid" or "dashed"',
        );
      }
    }
  }
}

function validateOpenTypeValues(
  values: readonly object[] | undefined,
  label: "fontFeatures" | "fontVariations",
  key: "tag" | "axis",
  adapterId: string,
  sourceKey: string,
): void {
  if (values === undefined) {
    return;
  }
  if (!Array.isArray(values)) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} must be an array with at most 256 entries`,
    );
  }
  const names = new Set<string>();
  for (const value of values) {
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      validateStyleKeys(
        value,
        [key, "value"],
        `${label} entry`,
        adapterId,
        sourceKey,
      );
    }
    if (
      typeof value !== "object" ||
      value === null ||
      Array.isArray(value) ||
      !(key in value) ||
      typeof value[key] !== "string" ||
      value[key].length !== 4 ||
      !("value" in value) ||
      typeof value.value !== "number" ||
      !Number.isFinite(value.value) ||
      names.has(value[key])
    ) {
      throwAdapterProjectionError(
        adapterId,
        sourceKey,
        `${label} entries require unique four-character ${key} values and finite numeric values`,
      );
    }
    names.add(value[key]);
  }
}

export function validatePaint(
  paint: CanvasPaint | undefined,
  label: string,
  adapterId: string,
  sourceKey: string,
): void {
  if (paint === undefined) {
    return;
  }
  if (typeof paint !== "object" || paint === null || Array.isArray(paint)) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} must be a paint object`,
    );
  }
  if (paint.kind === "solid") {
    validateStyleKeys(paint, ["kind", "color"], label, adapterId, sourceKey);
    validateColorString(paint.color, `${label} color`, adapterId, sourceKey);
    return;
  }
  if (paint.kind !== "linear-gradient") {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} paint kind must be solid or linear-gradient`,
    );
  }
  validateStyleKeys(
    paint,
    ["kind", "from", "to", "stops"],
    label,
    adapterId,
    sourceKey,
  );
  validatePaintPoint(paint.from, `${label} from`, adapterId, sourceKey);
  validatePaintPoint(paint.to, `${label} to`, adapterId, sourceKey);
  if (paint.from.x === paint.to.x && paint.from.y === paint.to.y) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} linear-gradient endpoints must differ`,
    );
  }
  if (!Array.isArray(paint.stops) || paint.stops.length < 2) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} linear-gradient requires between 2 and 256 stops`,
    );
  }
  let previousOffset = -1;
  for (const stop of paint.stops) {
    if (typeof stop === "object" && stop !== null && !Array.isArray(stop)) {
      validateStyleKeys(
        stop,
        ["offset", "color"],
        `${label} gradient stop`,
        adapterId,
        sourceKey,
      );
    }
    if (
      typeof stop !== "object" ||
      stop === null ||
      Array.isArray(stop) ||
      !Number.isFinite(stop.offset) ||
      stop.offset < 0 ||
      stop.offset > 1 ||
      stop.offset < previousOffset
    ) {
      throwAdapterProjectionError(
        adapterId,
        sourceKey,
        `${label} gradient stop offsets must be finite, ordered, and inside [0, 1]`,
      );
    }
    validateColorString(
      stop.color,
      `${label} gradient stop color`,
      adapterId,
      sourceKey,
    );
    previousOffset = stop.offset;
  }
}

export function validateStroke(
  stroke: CanvasChromeStyle["border"],
  label: string,
  adapterId: string,
  sourceKey: string,
  allowZero = false,
): void {
  if (stroke === undefined) {
    return;
  }
  if (typeof stroke !== "object" || stroke === null || Array.isArray(stroke)) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} must be an object`,
    );
  }
  validateStyleKeys(
    stroke,
    ["paint", "width", "style", "lineCap", "lineJoin", "rasterAlignment"],
    label,
    adapterId,
    sourceKey,
  );
  if (
    !Number.isFinite(stroke.width) ||
    stroke.width < 0 ||
    (!allowZero && stroke.width === 0)
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} width must be a ${allowZero ? "non-negative" : "positive"} finite number`,
    );
  }
  if (
    stroke.style !== undefined &&
    stroke.style !== "solid" &&
    stroke.style !== "dashed" &&
    stroke.style !== "dotted"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} style must be solid, dashed, or dotted`,
    );
  }
  if (
    stroke.lineCap !== undefined &&
    stroke.lineCap !== "butt" &&
    stroke.lineCap !== "round" &&
    stroke.lineCap !== "square"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} lineCap must be butt, round, or square`,
    );
  }
  if (
    stroke.lineJoin !== undefined &&
    stroke.lineJoin !== "bevel" &&
    stroke.lineJoin !== "round" &&
    stroke.lineJoin !== "miter"
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} lineJoin must be bevel, round, or miter`,
    );
  }
  validateRasterAlignment(
    stroke.rasterAlignment,
    `${label} rasterAlignment`,
    adapterId,
    sourceKey,
  );
  validatePaint(stroke.paint, `${label} paint`, adapterId, sourceKey);
}

function validateRasterAlignment(
  value: unknown,
  label: string,
  adapterId: string,
  sourceKey: string,
): void {
  if (value !== undefined && value !== "device-pixel") {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} must be "device-pixel" when provided`,
    );
  }
}

function validatePaintPoint(
  point: Readonly<{ readonly x: number; readonly y: number }>,
  label: string,
  adapterId: string,
  sourceKey: string,
): void {
  if (
    typeof point !== "object" ||
    point === null ||
    Array.isArray(point) ||
    !Number.isFinite(point.x) ||
    !Number.isFinite(point.y)
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} must contain finite x/y coordinates`,
    );
  }
  validateStyleKeys(point, ["x", "y"], label, adapterId, sourceKey);
}

function validateCornerRadii(
  value: CanvasChromeStyle["borderRadius"],
  adapterId: string,
  sourceKey: string,
): void {
  if (typeof value === "number" || value === undefined) {
    validateOptionalNonNegativeFinite(
      value,
      "borderRadius",
      adapterId,
      sourceKey,
    );
    return;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      "borderRadius must be a non-negative number or corner radii object",
    );
  }
  validateStyleKeys(
    value,
    ["topLeft", "topRight", "bottomRight", "bottomLeft"],
    "borderRadius",
    adapterId,
    sourceKey,
  );
  for (const [label, radius] of [
    ["topLeft", value.topLeft],
    ["topRight", value.topRight],
    ["bottomRight", value.bottomRight],
    ["bottomLeft", value.bottomLeft],
  ] as const) {
    validateOptionalNonNegativeFinite(
      radius,
      `borderRadius.${label}`,
      adapterId,
      sourceKey,
    );
  }
}

function validateShadow(
  shadow: Readonly<{
    readonly color: string;
    readonly offsetX: number;
    readonly offsetY: number;
    readonly blurRadius: number;
    readonly spreadRadius?: number;
  }>,
  label: string,
  allowSpread: boolean,
  adapterId: string,
  sourceKey: string,
): void {
  if (typeof shadow !== "object" || shadow === null || Array.isArray(shadow)) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} must be an object`,
    );
  }
  validateStyleKeys(
    shadow,
    allowSpread
      ? ["color", "offsetX", "offsetY", "blurRadius", "spreadRadius"]
      : ["color", "offsetX", "offsetY", "blurRadius"],
    label,
    adapterId,
    sourceKey,
  );
  const usesCurrentColor =
    typeof shadow.color === "string" &&
    shadow.color.trim().toLowerCase() === "currentcolor";
  if (allowSpread || !usesCurrentColor) {
    validateColorString(shadow.color, `${label} color`, adapterId, sourceKey);
  }
  if (
    !Number.isFinite(shadow.offsetX) ||
    !Number.isFinite(shadow.offsetY) ||
    !Number.isFinite(shadow.blurRadius) ||
    shadow.blurRadius < 0 ||
    (allowSpread &&
      shadow.spreadRadius !== undefined &&
      !Number.isFinite(shadow.spreadRadius))
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} geometry must be finite and blurRadius must be non-negative`,
    );
  }
}

export function validateColorString(
  value: string,
  label: string,
  adapterId: string,
  sourceKey: string,
): void {
  try {
    normalizeCanvasColorToken(value);
  } catch (error) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} is unsupported: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

export function snapshotPaint(paint: CanvasPaint): CanvasPaint {
  return paint.kind === "solid"
    ? Object.freeze({
        kind: "solid" as const,
        color: normalizeCanvasColorToken(paint.color),
      })
    : Object.freeze({
        kind: "linear-gradient" as const,
        from: Object.freeze({ x: paint.from.x, y: paint.from.y }),
        to: Object.freeze({ x: paint.to.x, y: paint.to.y }),
        stops: Object.freeze(
          paint.stops.map((stop) =>
            Object.freeze({
              offset: stop.offset,
              color: normalizeCanvasColorToken(stop.color),
            }),
          ),
        ),
      });
}

export function snapshotStroke(
  stroke: NonNullable<CanvasChromeStyle["border"]>,
): NonNullable<CanvasChromeStyle["border"]> {
  return Object.freeze({
    paint: snapshotPaint(stroke.paint),
    width: stroke.width,
    ...(stroke.style === undefined ? {} : { style: stroke.style }),
    ...(stroke.lineCap === undefined ? {} : { lineCap: stroke.lineCap }),
    ...(stroke.lineJoin === undefined ? {} : { lineJoin: stroke.lineJoin }),
    ...(stroke.rasterAlignment === undefined
      ? {}
      : { rasterAlignment: stroke.rasterAlignment }),
  });
}

function snapshotChromeStyle(style: CanvasChromeStyle): CanvasChromeStyle {
  const background =
    style.background === undefined
      ? undefined
      : snapshotPaint(style.background);
  const border =
    style.border === undefined ? undefined : snapshotStroke(style.border);
  const borderRadius =
    style.borderRadius === undefined || typeof style.borderRadius === "number"
      ? style.borderRadius
      : Object.freeze({
          topLeft: style.borderRadius.topLeft,
          topRight: style.borderRadius.topRight,
          bottomRight: style.borderRadius.bottomRight,
          bottomLeft: style.borderRadius.bottomLeft,
        });
  const boxShadows =
    style.boxShadows === undefined
      ? undefined
      : Object.freeze(
          style.boxShadows.map((shadow) =>
            Object.freeze({
              color: normalizeCanvasColorToken(shadow.color),
              offsetX: shadow.offsetX,
              offsetY: shadow.offsetY,
              blurRadius: shadow.blurRadius,
              ...(shadow.spreadRadius === undefined
                ? {}
                : { spreadRadius: shadow.spreadRadius }),
            }),
          ),
        );
  const textLineMarks =
    style.textLineMarks === undefined
      ? undefined
      : Object.freeze(
          style.textLineMarks.map((mark) =>
            Object.freeze({
              position: mark.position,
              count: mark.count,
              color: normalizeCanvasColorToken(mark.color),
              ...(mark.thickness === undefined
                ? {}
                : { thickness: mark.thickness }),
              ...(mark.gap === undefined ? {} : { gap: mark.gap }),
              ...(mark.style === undefined ? {} : { style: mark.style }),
            }),
          ),
        );
  return Object.freeze({
    ...(background === undefined ? {} : { background }),
    ...(border === undefined ? {} : { border }),
    ...(borderRadius === undefined ? {} : { borderRadius }),
    ...(boxShadows === undefined ? {} : { boxShadows }),
    ...(style.opacity === undefined ? {} : { opacity: style.opacity }),
    ...(textLineMarks === undefined ? {} : { textLineMarks }),
  });
}

export function freezeTransientTextStyle(
  style: CanvasTransientTextStyle,
  adapterId: string,
  sourceKey: string,
): CanvasTransientTextStyle {
  validateStyleKeys(
    style,
    ["hover", "pressed"],
    "transient text style",
    adapterId,
    sourceKey,
  );
  const freezeLayer = (
    layer: CanvasTransientTextStyle["hover"] | undefined,
    label: "hover" | "pressed",
  ): NonNullable<CanvasTransientTextStyle["hover"]> | undefined => {
    if (layer === undefined) {
      return undefined;
    }
    const allowed = new Set<string>(CANVAS_CHROME_STYLE_KEYS);
    const unsupported = Object.keys(layer).filter((key) => !allowed.has(key));
    if (unsupported.length > 0) {
      throwAdapterProjectionError(
        adapterId,
        sourceKey,
        `transient ${label} style is chrome-only; unsupported properties: ${unsupported.join(", ")}`,
      );
    }
    const snapshot = freezeChromeStyle(layer, adapterId, sourceKey);
    return snapshot;
  };
  const hover = freezeLayer(style.hover, "hover");
  const pressed = freezeLayer(style.pressed, "pressed");
  return Object.freeze({
    ...(hover === undefined ? {} : { hover }),
    ...(pressed === undefined ? {} : { pressed }),
  });
}
