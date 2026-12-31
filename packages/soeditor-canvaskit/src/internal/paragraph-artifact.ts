import type {
  CanvasKit,
  Paragraph,
  ParagraphBuilder,
  ParagraphStyle,
  TextStyle,
} from "canvaskit-wasm";

import {
  GraphicsDisposedError,
  ParagraphLayoutError,
  TextIndexMap,
} from "@soeditor/render-kernel";
import type {
  DirectedTextRect,
  GraphicsColor,
  ParagraphArtifact,
  ParagraphHit,
  ParagraphInput,
  ParagraphLineFragment,
  ParagraphLineMetricResolution,
  ParagraphPlaceholder,
  ParagraphPlaceholderRect,
  ParagraphRange,
  RasterSurface,
  TextDecorationStyleSpec,
  TextStyleSpec,
  VectorSurface,
  VisualCaretDirection,
} from "@soeditor/render-kernel";
import type { CanvasKitFontRegistry } from "./font-registry.js";
import { toCanvasKitFontStyle } from "./font-style.js";
import type { NormalizedParagraphInput } from "./paragraph-input.js";
import { vectorGlyphRuns } from "./paragraph-vector.js";
import {
  compileParagraphBreaks,
  createParagraphGeometry,
  paragraphShapingProjection,
  paragraphHasLetterSpacing,
  type ParagraphBreakProjection,
  type ParagraphGeometry,
} from "./paragraph-word-break.js";
import {
  deriveStableLineStrutBox,
  normalizeEmptyParagraphInsertionLine,
  normalizeLineMetrics,
  paragraphFitsStableMetricCandidate,
  paragraphLineMetricCandidate,
  softBlockStrut,
} from "./paragraph-line-metrics.js";
import { CanvasKitRasterSurface } from "./raster-surface.js";
import {
  createVisualCaretStops,
  normalizeDirectedRects,
  normalizePlaceholderRects,
  resolveVisualCaretNeighbor,
  type VisualCaretStop,
} from "./paragraph-visual-geometry.js";
import {
  assertColor,
  assertFinite,
  assertNonNegativeFinite,
  assertPositiveFinite,
  assertPositiveInteger,
} from "./validate.js";

export function createCanvasKitParagraphArtifact(
  registry: CanvasKitFontRegistry,
  input: ParagraphInput,
): CanvasKitParagraphArtifact {
  const canvasKit = registry.canvasKit;
  const indexMap = new TextIndexMap(input.text);
  const normalized = validateParagraphInput(registry, input);
  const metricCandidate = paragraphLineMetricCandidate(registry, normalized);
  // A CSS line box always contains the block container's strut. A stable
  // candidate forces it; natural text layout keeps it soft so SkParagraph
  // advances each line by the union of strut and runs. CanvasKit 0.42's soft
  // strut inflates empty and placeholder lines beyond that union, so those
  // keep their native metrics (an empty line is already the base strut).
  const blockStrut =
    normalized.text.length > 0 && normalized.placeholders.length === 0
      ? softBlockStrut(canvasKit, normalized.baseStyle)
      : undefined;
  const baseTextStrut = metricCandidate?.strutStyle ?? blockStrut;
  let lineMetricResolution: ParagraphLineMetricResolution =
    metricCandidate?.resolution ?? Object.freeze({ mode: "natural" as const });
  let paragraph: PreparedParagraph | undefined;
  try {
    paragraph = buildParagraph(
      canvasKit,
      registry,
      normalized,
      indexMap,
      baseTextStrut,
    );
    let unresolvedCodepoints = layoutNativeParagraph(
      registry,
      paragraph.native,
      input.width,
    );
    if (
      metricCandidate !== undefined &&
      !paragraphFitsStableMetricCandidate(
        paragraph.geometry,
        normalized.placeholders,
        normalized.placeholders.length > 0 &&
          normalized.placeholders.length === normalized.text.length,
        canvasKit,
        metricCandidate.validationStyle,
      )
    ) {
      // A forced strut must never clip or under-report an atom whose actual
      // ascent/descent exceeds the base font metrics. Rebuild with the soft
      // block strut and retain CanvasKit's native expanding-placeholder
      // behavior.
      paragraph.native.delete();
      paragraph = undefined;
      paragraph = buildParagraph(
        canvasKit,
        registry,
        normalized,
        indexMap,
        blockStrut,
      );
      unresolvedCodepoints = layoutNativeParagraph(
        registry,
        paragraph.native,
        input.width,
      );
      lineMetricResolution = Object.freeze({ mode: "natural" as const });
    }
    if (
      unresolvedCodepoints.length > 0 &&
      input.unresolvedCodepointPolicy !== "report"
    ) {
      throw new ParagraphLayoutError(
        `Paragraph ${input.id} has unresolved codepoints: ${unresolvedCodepoints
          .map((value) => `U+${value.toString(16).toUpperCase()}`)
          .join(", ")}`,
      );
    }
    const artifact = new CanvasKitParagraphArtifact(
      registry,
      input,
      indexMap,
      paragraph,
      unresolvedCodepoints,
      lineMetricResolution,
    );
    return registry.ownArtifact(artifact);
  } catch (error) {
    paragraph?.native.delete();
    throw error;
  }
}

class CanvasKitParagraphArtifact implements ParagraphArtifact {
  readonly #registry: CanvasKitFontRegistry;
  readonly #indexMap: TextIndexMap;
  readonly #paragraph: ParagraphGeometry;
  readonly #nativeParagraph: Paragraph;
  readonly #input: ParagraphInput;
  readonly #breakProjection: ParagraphBreakProjection | null;
  readonly #placeholderRects: readonly ParagraphPlaceholderRect[];
  readonly #lines: readonly ParagraphLineFragment[];
  readonly #defaultDirection: "ltr" | "rtl";
  readonly #unresolvedCodepoints: readonly number[];
  #visualCaretStops: readonly VisualCaretStop[] | null = null;
  #disposed = false;

  readonly id: string;
  readonly text: string;
  readonly fontRevision: number;
  readonly lineMetricResolution: ParagraphLineMetricResolution;

  constructor(
    registry: CanvasKitFontRegistry,
    input: ParagraphInput,
    indexMap: TextIndexMap,
    prepared: PreparedParagraph,
    unresolvedCodepoints: readonly number[],
    lineMetricResolution: ParagraphLineMetricResolution,
  ) {
    const paragraph = prepared.geometry;
    this.#nativeParagraph = prepared.native;
    this.#registry = registry;
    this.#indexMap = indexMap;
    this.#paragraph = paragraph;
    this.#input = input;
    this.#breakProjection = prepared.projection;
    const placeholders = input.placeholders ?? [];
    this.#unresolvedCodepoints = unresolvedCodepoints;
    this.id = input.id;
    this.text = input.text;
    this.fontRevision = registry.revision;
    this.lineMetricResolution = lineMetricResolution;
    this.#defaultDirection = input.paragraphStyle?.textDirection ?? "ltr";
    const nativeMetrics = paragraph.getLineMetrics();
    const resolvedLineMetricStyle =
      lineMetricResolution.mode === "natural"
        ? undefined
        : lineMetricResolution.style;
    const strutBox =
      resolvedLineMetricStyle === undefined || nativeMetrics.length === 0
        ? undefined
        : deriveStableLineStrutBox(
            paragraph,
            registry.canvasKit,
            nativeMetrics,
            resolvedLineMetricStyle,
            placeholders,
          );
    this.#lines =
      input.text.length === 0 && nativeMetrics.length === 0
        ? Object.freeze([
            normalizeEmptyParagraphInsertionLine(
              input.id,
              registry.revision,
              paragraph,
              input.paragraphStyle,
            ),
          ])
        : normalizeLineMetrics(
            input.id,
            registry.revision,
            nativeMetrics,
            indexMap,
            strutBox,
          );
    this.#placeholderRects = normalizePlaceholderRects(
      paragraph.getRectsForPlaceholders(),
      placeholders,
      registry.canvasKit,
    );
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  get width(): number {
    this.#assertActive();
    return this.#paragraph.getMaxWidth();
  }

  get height(): number {
    this.#assertActive();
    return this.#paragraph.getHeight();
  }

  get intrinsicWidths(): Readonly<{
    readonly min: number;
    readonly max: number;
  }> {
    this.#assertActive();
    return Object.freeze({
      min: this.#paragraph.getMinIntrinsicWidth(),
      max: this.#paragraph.getMaxIntrinsicWidth(),
    });
  }

  get lines(): readonly ParagraphLineFragment[] {
    this.#assertActive();
    return this.#lines;
  }

  get unresolvedCodepoints(): readonly number[] {
    this.#assertActive();
    return this.#unresolvedCodepoints;
  }

  hitTest(x: number, y: number): ParagraphHit {
    this.#assertActive();
    assertFinite(x, "hit-test x");
    assertFinite(y, "hit-test y");
    const position = this.#paragraph.getGlyphPositionAtCoordinate(x, y);
    const upstream =
      position.affinity.value ===
      this.#registry.canvasKit.Affinity.Upstream.value;
    const affinity = upstream ? "upstream" : "downstream";
    return Object.freeze({
      offset: this.#indexMap.snapHit(position.pos, affinity),
      affinity,
    });
  }

  visualCaretNeighbor(
    offset: number,
    affinity: ParagraphHit["affinity"],
    direction: VisualCaretDirection,
  ): ParagraphHit | null {
    this.#assertActive();
    this.#indexMap.snapToGrapheme(offset, "strict");
    const visualCaretStops =
      this.#visualCaretStops ??
      (this.#visualCaretStops = createVisualCaretStops(
        this.#paragraph,
        this.#indexMap,
        this.#lines,
        this.#placeholderRects,
        this.#registry.canvasKit,
        this.#defaultDirection,
      ));
    return resolveVisualCaretNeighbor(
      visualCaretStops,
      offset,
      affinity,
      direction,
      this.#defaultDirection,
    );
  }

  rangeRects(range: ParagraphRange): readonly DirectedTextRect[] {
    this.#assertActive();
    const normalized = this.#indexMap.normalizeRange(range);
    if (normalized.start === normalized.end) {
      return Object.freeze([]);
    }
    const canvasKit = this.#registry.canvasKit;
    return normalizeDirectedRects(
      this.#paragraph.getRectsForRange(
        normalized.start,
        normalized.end,
        canvasKit.RectHeightStyle.Tight,
        canvasKit.RectWidthStyle.Tight,
      ),
      canvasKit,
    );
  }

  placeholderRects(): readonly ParagraphPlaceholderRect[] {
    this.#assertActive();
    return this.#placeholderRects;
  }

  sourceLineRects(range: ParagraphRange): readonly DirectedTextRect[] {
    this.#assertActive();
    const normalized = this.#indexMap.normalizeRange(range);
    if (normalized.start === normalized.end) return Object.freeze([]);
    const canvasKit = this.#registry.canvasKit;
    const strut = normalizeDirectedRects(
      this.#paragraph.getRectsForRange(
        normalized.start,
        normalized.end,
        canvasKit.RectHeightStyle.Strut,
        canvasKit.RectWidthStyle.Tight,
      ),
      canvasKit,
    );
    const glyphs = this.rangeRects(normalized);
    if (strut.length === 0) return glyphs;
    return Object.freeze(
      strut.map((rect) => {
        let top = rect.y,
          bottom = rect.y + rect.height;
        for (const glyph of glyphs) {
          if (
            glyph.direction === rect.direction &&
            glyph.x < rect.x + rect.width &&
            glyph.x + glyph.width > rect.x &&
            glyph.y < bottom &&
            glyph.y + glyph.height > top
          ) {
            top = Math.min(top, glyph.y);
            bottom = Math.max(bottom, glyph.y + glyph.height);
          }
        }
        return Object.freeze({ ...rect, y: top, height: bottom - top });
      }),
    );
  }

  paint(surface: RasterSurface | VectorSurface, x: number, y: number): void {
    this.#assertActive();
    assertFinite(x, "paragraph paint x");
    assertFinite(y, "paragraph paint y");
    if ("drawGlyphRun" in surface) {
      // A retired paragraph can still draw on its own native face, but the
      // current provider can no longer prove that face's asset identity.
      if (this.fontRevision !== this.#registry.revision)
        throw new ParagraphLayoutError("VECTOR_STALE_FONT_REVISION");
      const runs = vectorGlyphRuns(
        this.#nativeParagraph,
        this.#input,
        this.#breakProjection,
        this.#registry,
        x,
        y,
      );
      for (const run of runs) surface.drawGlyphRun(run);
      return;
    }
    if (!(surface instanceof CanvasKitRasterSurface)) {
      throw new TypeError(
        "CanvasKitParagraphArtifact requires a CanvasKitRasterSurface",
      );
    }
    if (surface.canvasKit !== this.#registry.canvasKit) {
      throw new TypeError(
        "Paragraph and raster surface belong to different CanvasKit modules",
      );
    }
    surface.drawParagraph(this.#nativeParagraph, x, y);
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    try {
      this.#nativeParagraph.delete();
    } finally {
      this.#registry.releaseArtifact(this);
    }
  }

  [Symbol.dispose](): void {
    this.dispose();
  }

  #assertActive(): void {
    if (this.#disposed) {
      throw new GraphicsDisposedError("CanvasKitParagraphArtifact");
    }
  }
}

function layoutNativeParagraph(
  registry: CanvasKitFontRegistry,
  paragraph: Paragraph,
  width: number,
): readonly number[] {
  paragraph.layout(width);
  const unresolved = paragraph.unresolvedCodepoints();
  if (unresolved.length > 0) registry.discardParagraphCache();
  return Object.freeze(unresolved);
}

interface PreparedParagraph {
  readonly native: Paragraph;
  readonly geometry: ParagraphGeometry;
  readonly projection: ParagraphBreakProjection | null;
}

function buildParagraph(
  canvasKit: CanvasKit,
  registry: CanvasKitFontRegistry,
  input: ParagraphInput & NormalizedParagraphInput,
  indexMap: TextIndexMap,
  baseTextStrut: ParagraphStyle["strutStyle"],
): PreparedParagraph {
  let compiled = compileParagraphBreaks(input, indexMap);
  if (compiled.projection !== null && paragraphHasLetterSpacing(input)) {
    // Negative spacing is applied per shaped cluster. Keep synthetic breaks out
    // of ligature interiors, using SkParagraph's own source shaping boundaries.
    const {
      maxLines: _maxLines,
      ellipsis: _ellipsis,
      ...paragraphStyle
    } = input.paragraphStyle ?? {};
    const probe = buildNativeParagraph(
      canvasKit,
      registry,
      { ...input, paragraphStyle },
      indexMap,
      baseTextStrut,
    );
    try {
      layoutNativeParagraph(registry, probe, Number.POSITIVE_INFINITY);
      const shaping = paragraphShapingProjection(probe, input, registry);
      compiled = compileParagraphBreaks(
        shaping.input,
        indexMap,
        shaping.boundaries,
      );
    } finally {
      probe.delete();
    }
  }
  const native = buildNativeParagraph(
    canvasKit,
    registry,
    compiled.input,
    compiled.indexMap,
    baseTextStrut,
  );
  return {
    native,
    geometry: createParagraphGeometry(native, compiled.projection),
    projection: compiled.projection,
  };
}

function buildNativeParagraph(
  canvasKit: CanvasKit,
  registry: CanvasKitFontRegistry,
  input: ParagraphInput & NormalizedParagraphInput,
  indexMap: TextIndexMap,
  baseTextStrut: ParagraphStyle["strutStyle"],
): Paragraph {
  const paragraphStyle = new canvasKit.ParagraphStyle(
    toCanvasKitParagraphStyle(canvasKit, input, baseTextStrut),
  );
  const builder = canvasKit.ParagraphBuilder.MakeFromFontCollection(
    paragraphStyle,
    registry.fontCollection,
  );
  let paragraph: Paragraph | null = null;
  const failures: unknown[] = [];
  try {
    appendParagraphContent(canvasKit, builder, input, indexMap);
    paragraph = builder.build();
  } catch (cause) {
    failures.push(cause);
  }

  try {
    builder.delete();
  } catch (cause) {
    failures.push(cause);
  }

  if (failures.length === 0) {
    return paragraph!;
  }

  if (paragraph !== null) {
    try {
      paragraph.delete();
    } catch (cause) {
      failures.push(cause);
    }
  }
  const cause =
    failures.length === 1
      ? failures[0]
      : new AggregateError(
          failures,
          "CanvasKit paragraph construction and cleanup failed",
        );
  throw new ParagraphLayoutError(
    `CanvasKit failed to build paragraph ${input.id}`,
    { cause },
  );
}

function appendParagraphContent(
  canvasKit: CanvasKit,
  builder: ParagraphBuilder,
  input: ParagraphInput & NormalizedParagraphInput,
  indexMap: TextIndexMap,
): void {
  const placeholderByOffset = new Map(
    input.placeholders.map((placeholder) => [placeholder.offset, placeholder]),
  );
  const boundaries = new Set<number>([0, input.text.length]);
  for (const run of input.runs) {
    boundaries.add(run.start);
    boundaries.add(run.end);
  }
  for (const placeholder of input.placeholders) {
    boundaries.add(placeholder.offset);
    boundaries.add(placeholder.offset + 1);
  }
  const sorted = Array.from(boundaries).sort((a, b) => a - b);
  let runIndex = 0;

  for (let index = 0; index + 1 < sorted.length; index += 1) {
    const start = sorted[index]!;
    const end = sorted[index + 1]!;
    if (start === end) {
      continue;
    }
    while (runIndex < input.runs.length && input.runs[runIndex]!.end <= start) {
      runIndex += 1;
    }
    const run = input.runs[runIndex];
    const style =
      run !== undefined && run.start <= start && start < run.end
        ? run.style
        : input.baseStyle;
    builder.pushStyle(
      new canvasKit.TextStyle(toCanvasKitTextStyle(canvasKit, style)),
    );
    try {
      const placeholder = placeholderByOffset.get(start);
      if (placeholder !== undefined) {
        if (end !== start + 1) {
          throw new ParagraphLayoutError(
            `Placeholder ${placeholder.id} is not isolated in paragraph text`,
          );
        }
        builder.addPlaceholder(
          placeholder.width,
          placeholder.height,
          placeholderAlignment(canvasKit, placeholder),
          placeholder.baseline === "ideographic"
            ? canvasKit.TextBaseline.Ideographic
            : canvasKit.TextBaseline.Alphabetic,
          placeholder.baselineOffset ?? 0,
        );
      } else {
        // Explicit UTF-16 validation makes split-surrogate style boundaries impossible
        // even when an injected segmenter is incorrect.
        indexMap.assertCodePointBoundary(start);
        indexMap.assertCodePointBoundary(end);
        builder.addText(input.text.slice(start, end));
      }
    } finally {
      builder.pop();
    }
  }
}

function validateParagraphInput(
  registry: CanvasKitFontRegistry,
  input: ParagraphInput,
): ParagraphInput & NormalizedParagraphInput {
  assertNonNegativeFinite(input.width, "Paragraph width");
  validateTextStyle(registry, input.baseStyle);

  const runs = input.runs ?? [];
  let previousEnd = 0;
  for (const run of runs) {
    if (
      run.start < previousEnd ||
      run.end <= run.start ||
      run.end > input.text.length
    ) {
      throw new ParagraphLayoutError(
        "Paragraph text runs must be sorted, non-empty and inside the paragraph",
      );
    }
    validateTextStyle(registry, run.style);
    previousEnd = run.end;
  }

  const placeholders = input.placeholders ?? [];
  let previousOffset = -1;
  for (const placeholder of placeholders) {
    if (
      placeholder.offset <= previousOffset ||
      input.text[placeholder.offset] !== "\uFFFC"
    ) {
      throw new ParagraphLayoutError(
        `Placeholder ${placeholder.id} must reference one U+FFFC source unit in offset order`,
      );
    }
    assertNonNegativeFinite(placeholder.width, "Placeholder width");
    assertNonNegativeFinite(placeholder.height, "Placeholder height");
    if (placeholder.baselineOffset !== undefined) {
      assertFinite(placeholder.baselineOffset, "Placeholder baseline offset");
    }
    previousOffset = placeholder.offset;
  }

  const maxLines = input.paragraphStyle?.maxLines;
  if (maxLines !== undefined) {
    assertPositiveInteger(maxLines, "Paragraph maxLines");
  }
  const normalized = Object.freeze({ ...input, runs, placeholders });
  validateStableLineMetricStyle(registry, normalized);
  if (!registry.hasSubsets) return normalized;
  return {
    ...normalized,
    baseStyle: registry.expandSubsets(input.baseStyle),
    runs: runs.map((run) => ({
      ...run,
      style: registry.expandSubsets(run.style),
    })),
  };
}

/**
 * Eligibility (effective text coverage, baseline placeholders) is decided by
 * the kernel when it compiles the candidate; only values that would reach the
 * native strut are guarded here.
 */
function validateStableLineMetricStyle(
  registry: CanvasKitFontRegistry,
  input: ParagraphInput,
): void {
  const lineMetricStyle = input.lineMetricStyle;
  if (lineMetricStyle === undefined) {
    return;
  }
  registry.assertFamiliesRegistered([lineMetricStyle.fontFamily]);
  assertPositiveFinite(lineMetricStyle.fontSize, "Line metric fontSize");
  assertPositiveFinite(
    lineMetricStyle.heightMultiplier,
    "Line metric heightMultiplier",
  );
}

function validateTextStyle(
  registry: CanvasKitFontRegistry,
  style: TextStyleSpec,
): void {
  registry.assertFamiliesRegistered(style.fontFamilies);
  assertPositiveFinite(style.fontSize, "Text fontSize");
  for (const color of [
    style.color,
    style.backgroundColor,
    style.decorationColor,
  ]) {
    if (color !== undefined) {
      assertColor(color);
    }
  }
  for (const shadow of style.shadows ?? []) {
    assertColor(shadow.color);
    assertFinite(shadow.offsetX, "Text shadow offsetX");
    assertFinite(shadow.offsetY, "Text shadow offsetY");
    assertNonNegativeFinite(shadow.blurRadius, "Text shadow blurRadius");
  }
  for (const feature of style.fontFeatures ?? []) {
    assertFinite(feature.value, `OpenType feature ${feature.tag}`);
  }
  for (const variation of style.fontVariations ?? []) {
    assertFinite(variation.value, `OpenType variation ${variation.axis}`);
  }
}

function toCanvasKitParagraphStyle(
  canvasKit: CanvasKit,
  input: ParagraphInput,
  baseTextStrut: ParagraphStyle["strutStyle"],
): ParagraphStyle {
  const style = input.paragraphStyle;
  const baseStyle = input.baseStyle;
  return {
    textStyle: new canvasKit.TextStyle(
      toCanvasKitTextStyle(canvasKit, baseStyle),
    ),
    ...(baseTextStrut === undefined ? {} : { strutStyle: baseTextStrut }),
    textAlign:
      style?.textAlign === undefined
        ? canvasKit.TextAlign.Start
        : textAlign(canvasKit, style.textAlign),
    textDirection:
      style?.textDirection === "rtl"
        ? canvasKit.TextDirection.RTL
        : canvasKit.TextDirection.LTR,
    // CSS keeps fractional widths and constraints. SkParagraph's rounding hack
    // floors the layout width and rounds line/intrinsic widths, so it is fixed
    // off. (It never affects line advance: SkParagraph rounds every line height
    // to whole pixels independently of this flag.)
    applyRoundingHack: false,
    ...(style?.heightMultiplier === undefined
      ? {}
      : { heightMultiplier: style.heightMultiplier }),
    ...(style?.maxLines === undefined ? {} : { maxLines: style.maxLines }),
    ...(style?.ellipsis === undefined ? {} : { ellipsis: style.ellipsis }),
    ...(style?.replaceTabCharacters === undefined
      ? {}
      : { replaceTabCharacters: style.replaceTabCharacters }),
  };
}

function toCanvasKitTextStyle(
  canvasKit: CanvasKit,
  style: TextStyleSpec,
): TextStyle {
  return {
    fontFamilies: [...style.fontFamilies],
    fontSize: style.fontSize,
    fontStyle: toCanvasKitFontStyle(canvasKit, {
      ...(style.fontWeight === undefined ? {} : { weight: style.fontWeight }),
      ...(style.fontWidth === undefined ? {} : { width: style.fontWidth }),
      ...(style.fontSlant === undefined ? {} : { slant: style.fontSlant }),
    }),
    ...(style.color === undefined
      ? {}
      : { color: toCanvasKitColor(canvasKit, style.color) }),
    ...(style.backgroundColor === undefined
      ? {}
      : {
          backgroundColor: toCanvasKitColor(canvasKit, style.backgroundColor),
        }),
    ...(style.decorations === undefined
      ? {}
      : { decoration: textDecorationMask(canvasKit, style.decorations) }),
    ...(style.decorationColor === undefined
      ? {}
      : {
          decorationColor: toCanvasKitColor(canvasKit, style.decorationColor),
        }),
    ...(style.decorationThickness === undefined
      ? {}
      : { decorationThickness: style.decorationThickness }),
    ...(style.decorationStyle === undefined
      ? {}
      : {
          decorationStyle: decorationStyle(canvasKit, style.decorationStyle),
        }),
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
    ...(style.locale === undefined ? {} : { locale: style.locale }),
    ...(style.fontFeatures === undefined
      ? {}
      : {
          fontFeatures: style.fontFeatures.map((feature) => ({
            name: feature.tag,
            value: feature.value,
          })),
        }),
    ...(style.fontVariations === undefined
      ? {}
      : {
          fontVariations: style.fontVariations.map((variation) => ({
            axis: variation.axis,
            value: variation.value,
          })),
        }),
    ...(style.shadows === undefined
      ? {}
      : {
          shadows: style.shadows.map((shadow) => ({
            color: toCanvasKitColor(canvasKit, shadow.color),
            offset: [shadow.offsetX, shadow.offsetY],
            blurRadius: shadow.blurRadius,
          })),
        }),
  };
}

function textAlign(
  canvasKit: CanvasKit,
  align: NonNullable<ParagraphInput["paragraphStyle"]>["textAlign"],
) {
  const values = {
    left: canvasKit.TextAlign.Left,
    right: canvasKit.TextAlign.Right,
    center: canvasKit.TextAlign.Center,
    justify: canvasKit.TextAlign.Justify,
    start: canvasKit.TextAlign.Start,
    end: canvasKit.TextAlign.End,
  } as const;
  return values[align ?? "start"];
}

function placeholderAlignment(
  canvasKit: CanvasKit,
  placeholder: ParagraphPlaceholder,
) {
  const values = {
    baseline: canvasKit.PlaceholderAlignment.Baseline,
    "above-baseline": canvasKit.PlaceholderAlignment.AboveBaseline,
    "below-baseline": canvasKit.PlaceholderAlignment.BelowBaseline,
    top: canvasKit.PlaceholderAlignment.Top,
    bottom: canvasKit.PlaceholderAlignment.Bottom,
    middle: canvasKit.PlaceholderAlignment.Middle,
  } as const;
  return values[placeholder.alignment ?? "baseline"];
}

function decorationStyle(canvasKit: CanvasKit, style: TextDecorationStyleSpec) {
  const values = {
    solid: canvasKit.DecorationStyle.Solid,
    double: canvasKit.DecorationStyle.Double,
    dotted: canvasKit.DecorationStyle.Dotted,
    dashed: canvasKit.DecorationStyle.Dashed,
    wavy: canvasKit.DecorationStyle.Wavy,
  } as const;
  return values[style];
}

function textDecorationMask(
  canvasKit: CanvasKit,
  decorations: TextStyleSpec["decorations"],
): number {
  let mask = canvasKit.NoDecoration;
  for (const decoration of decorations ?? []) {
    mask |=
      decoration === "underline"
        ? canvasKit.UnderlineDecoration
        : decoration === "overline"
          ? canvasKit.OverlineDecoration
          : canvasKit.LineThroughDecoration;
  }
  return mask;
}

function toCanvasKitColor(
  canvasKit: CanvasKit,
  color: GraphicsColor,
): Float32Array {
  return canvasKit.Color4f(color.red, color.green, color.blue, color.alpha);
}
