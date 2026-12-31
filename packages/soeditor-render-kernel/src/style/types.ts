/**
 * Backend-neutral style DTOs accepted at the Canvas projection boundary.
 *
 * These are computed presentation values, not a CSS object model. Adapters
 * may translate product themes or imported CSS into this controlled domain,
 * while Core remains the sole owner of style inheritance, layout impact and
 * paint compilation.
 */

import type {
  FontFeatureSpec,
  FontVariationSpec,
  FontWidthSpec,
  TextDecorationSpec,
  TextDecorationStyleSpec,
} from "../graphics/types.js";

// Font vocabularies are shared verbatim with the graphics text contract.
export type CanvasFontWidth = FontWidthSpec;
export type CanvasTextDecorationLine = TextDecorationSpec;
export type CanvasTextDecorationStyle = TextDecorationStyleSpec;
export type CanvasFontFeature = FontFeatureSpec;
export type CanvasFontVariation = FontVariationSpec;

export interface CanvasTextShadow {
  readonly color: string;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly blurRadius: number;
}

/** Glyph and paragraph properties that participate in SkParagraph shaping. */
export interface CanvasGlyphStyle {
  readonly color?: string;
  readonly fontFamily?: string;
  readonly fontSize?: number;
  /** Relative multiplier applied to the inherited/base font size. */
  readonly fontSizeScale?: number;
  readonly fontStyle?: "normal" | "italic" | "oblique";
  readonly fontWeight?: "normal" | "bold" | number;
  readonly fontWidth?: CanvasFontWidth;
  readonly textDecorations?: readonly CanvasTextDecorationLine[];
  /** Defaults to the glyph color when omitted. */
  readonly textDecorationColor?: string;
  readonly textDecorationStyle?: CanvasTextDecorationStyle;
  readonly textDecorationThickness?: number;
  readonly heightMultiplier?: number;
  readonly halfLeading?: boolean;
  readonly letterSpacing?: number;
  readonly wordSpacing?: number;
  /** Soft-wrap opportunities within text; never inserts source characters. */
  readonly wordBreak?: "normal" | "break-all";
  readonly locale?: string;
  readonly fontFeatures?: readonly CanvasFontFeature[];
  readonly fontVariations?: readonly CanvasFontVariation[];
  readonly textShadows?: readonly CanvasTextShadow[];
}

export interface CanvasPaintPoint {
  /**
   * Box-relative coordinate. `0` is the start edge and `1` is the end edge;
   * values outside that range intentionally allow gradients beyond the box.
   */
  readonly x: number;
  readonly y: number;
}

export interface CanvasGradientStop {
  /** Normalized position in the inclusive range [0, 1]. */
  readonly offset: number;
  readonly color: string;
}

export interface CanvasSolidPaint {
  readonly kind: "solid";
  readonly color: string;
}

export interface CanvasLinearGradientPaint {
  readonly kind: "linear-gradient";
  readonly from: CanvasPaintPoint;
  readonly to: CanvasPaintPoint;
  readonly stops: readonly CanvasGradientStop[];
}

/** Controlled paint domain. More paint kinds can be added without CSS parsing. */
export type CanvasPaint = CanvasSolidPaint | CanvasLinearGradientPaint;

export type CanvasStrokeLineStyle = "solid" | "dashed" | "dotted";

/**
 * Optional non-text raster materialization policy.
 *
 * Layout, scene, hit and source geometry always remain in logical pixels.
 * A supporting backend may only adjust a temporary paint path/rect so its
 * edges land on backing-store pixels under the active DPR/zoom transform.
 */
export type CanvasRasterAlignment = "device-pixel";

export interface CanvasStroke {
  readonly paint: CanvasPaint;
  readonly width: number;
  readonly style?: CanvasStrokeLineStyle;
  readonly lineCap?: "butt" | "round" | "square";
  readonly lineJoin?: "bevel" | "round" | "miter";
  readonly rasterAlignment?: CanvasRasterAlignment;
}

export interface CanvasCornerRadii {
  readonly topLeft: number;
  readonly topRight: number;
  readonly bottomRight: number;
  readonly bottomLeft: number;
}

export interface CanvasBoxShadow {
  readonly color: string;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly blurRadius: number;
  readonly spreadRadius?: number;
}

/** Physical edges in the flow-local coordinate space. */
export interface CanvasBoxEdges {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/** Independent strokes let layout account for every physical border width. */
export interface CanvasBoxBorderSides {
  readonly top?: CanvasStroke;
  readonly right?: CanvasStroke;
  readonly bottom?: CanvasStroke;
  readonly left?: CanvasStroke;
}

/** Product-neutral structural box input. */
export interface CanvasBoxStyle {
  readonly margin?: number | CanvasBoxEdges;
  readonly padding?: number | CanvasBoxEdges;
  readonly border?: CanvasBoxBorderSides;
  readonly background?: CanvasPaint;
  readonly borderRadius?: number | CanvasCornerRadii;
  readonly boxShadows?: readonly CanvasBoxShadow[];
  readonly opacity?: number;
  readonly overflow?: "visible" | "clip";
}

/**
 * One multi-line horizontal mark painted over a tight text or inline box
 * without rebuilding SkParagraph artifacts (supports 1..6 parallel lines).
 */
export interface CanvasTextLineMark {
  readonly position: "underline" | "line-through";
  readonly count: number;
  readonly color: string;
  readonly thickness?: number;
  readonly gap?: number;
  readonly style?: "solid" | "dashed";
}

/**
 * Paint-only chrome that never requires a new SkParagraph artifact.
 */
export interface CanvasChromeStyle {
  readonly background?: CanvasPaint;
  readonly border?: CanvasStroke;
  readonly borderRadius?: number | CanvasCornerRadii;
  readonly boxShadows?: readonly CanvasBoxShadow[];
  /** Chrome-only opacity. It does not alter SkParagraph glyph paint. */
  readonly opacity?: number;
  /** Optional multi-line horizontal marks (e.g. 1/2/3 underlines or strikethroughs). */
  readonly textLineMarks?: readonly CanvasTextLineMark[];
}

/**
 * Text-run style compiled one-way into SkParagraph.
 *
 * `backgroundColor` paints the shaped run behind its glyphs. Box backgrounds,
 * borders, radii, shadows and opacity belong exclusively to
 * `CanvasChromeStyle`.
 */
export interface CanvasTextStyle extends CanvasGlyphStyle {
  readonly backgroundColor?: string;
}

/** Block-owned paragraph semantics derived from the owning Lexical element. */
export interface CanvasBlockParagraphStyle {
  readonly textAlign?:
    "left" | "right" | "center" | "justify" | "start" | "end";
  readonly textDirection?: "ltr" | "rtl";
  readonly heightMultiplier?: number;
  readonly maxLines?: number;
  readonly ellipsis?: string;
  readonly replaceTabCharacters?: boolean;
}

/**
 * Pointer feedback is deliberately chrome-only. Glyph color, decoration and
 * every font property belong to immutable SkParagraph resources.
 */
export interface CanvasTransientTextStyle {
  readonly hover?: CanvasChromeStyle;
  readonly pressed?: CanvasChromeStyle;
}
