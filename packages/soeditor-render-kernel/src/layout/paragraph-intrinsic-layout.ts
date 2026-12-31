import { GEOMETRY_EPSILON } from "../shared/geometry.js";
import { GraphicsDisposedError } from "../graphics/errors.js";
import { TextIndexMap } from "../graphics/text-index-map.js";
import type { ParagraphLayoutResource } from "./paragraph-resource.js";
import type {
  CaretAffinity,
  CanvasGraphicsProvider,
  DirectedTextRect,
  GraphicsRect,
  ParagraphArtifact,
  ParagraphInput,
  ParagraphLineMetricStyle,
  ParagraphLineMetricResolutionMode,
  ParagraphLineFragment,
  ParagraphPlaceholder,
  ParagraphPlaceholderRect,
  ParagraphRange,
  ParagraphStyleSpec,
  ParagraphTextRun,
  RasterSurface,
  TextDirectionSpec,
  TextStyleSpec,
  VisualCaretDirection,
} from "../graphics/types.js";
const paragraphArtifactsByIntrinsicLayout = new WeakMap<
  ParagraphIntrinsicLayout,
  ParagraphArtifact
>();

export type ParagraphOffsetBias = "strict" | "floor" | "ceil";

export interface ParagraphIntrinsicTextRunInput {
  readonly sourceKey: string;
  /** UTF-16 source offset before placeholder normalization. */
  readonly start: number;
  /** UTF-16 source offset before placeholder normalization. */
  readonly end: number;
  readonly style: TextStyleSpec;
}

export interface ParagraphIntrinsicPlaceholderInput {
  readonly id: string;
  readonly sourceKey: string;
  /** UTF-16 source range replaced by one paragraph-local U+FFFC. */
  readonly start: number;
  readonly end: number;
  readonly width: number;
  readonly height: number;
  readonly alignment?: ParagraphPlaceholder["alignment"];
  readonly baseline?: ParagraphPlaceholder["baseline"];
  readonly baselineOffset?: number;
  /** A zero-length, source-backed empty inline context still owns a visual box. */
  readonly sourceAnchor?: true;
  /** An independent formatting context breaks shaping on both source edges. */
  readonly sourceBoundary?: "formatting-context";
}

export interface ParagraphIntrinsicLayoutInput {
  readonly id: string;
  /** Projection-local source text before atom normalization. */
  readonly sourceText: string;
  readonly inlineSize: number;
  readonly baseStyle: TextStyleSpec;
  readonly paragraphStyle?: ParagraphStyleSpec;
  /** Marks Kernel-owned ordinary body text as eligible for stable line metrics. */
  readonly stabilizeLineMetrics?: true;
  readonly textRuns?: readonly ParagraphIntrinsicTextRunInput[];
  readonly placeholders?: readonly ParagraphIntrinsicPlaceholderInput[];
  readonly unresolvedCodepointPolicy?: "error" | "report";
}

export type ParagraphIntrinsicProvider = Pick<
  CanvasGraphicsProvider,
  "fontRevision" | "createParagraph"
>;

export interface PreparedParagraphIntrinsicLayout {
  readonly id: string;
  readonly sourceText: string;
  readonly paragraphText: string;
  readonly inlineSize: number;
  readonly paragraphInput: ParagraphInput;
  readonly lineMetricEligibility:
    "stable-candidate" | "deferred-empty" | "natural-required";
  readonly offsetMap: ParagraphOffsetMap;
}

/**
 * Explicit UTF-16 mapping between projection source text and the normalized
 * SkParagraph buffer. A placeholder may collapse a multi-unit visual fallback
 * source range to one U+FFFC paragraph unit.
 */
export interface ParagraphOffsetMap {
  readonly sourceLength: number;
  readonly paragraphLength: number;
  sourceToParagraph(offset: number, bias?: ParagraphOffsetBias): number;
  paragraphToSource(offset: number): number;
}

export interface ParagraphIntrinsicLine {
  readonly paragraphId: string;
  readonly fontRevision: number;
  readonly lineIndex: number;
  readonly paragraphStart: number;
  readonly paragraphEnd: number;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly sourceEndExcludingWhitespace: number;
  readonly sourceEndIncludingNewline: number;
  readonly hardBreak: boolean;
  readonly rect: GraphicsRect;
  readonly ascent: number;
  readonly descent: number;
  readonly baseline: number;
}

/** Exact structural line box; never used to replace native paint geometry. */
export interface ParagraphIntrinsicFlowLine {
  readonly lineIndex: number;
  readonly rect: GraphicsRect;
}

export interface ParagraphIntrinsicTextRunGeometry extends ParagraphIntrinsicTextRunInput {
  readonly paragraphStart: number;
  readonly paragraphEnd: number;
  readonly rects: readonly DirectedTextRect[];
}

export interface ParagraphIntrinsicPlaceholderGeometry extends ParagraphIntrinsicPlaceholderInput {
  readonly paragraphOffset: number;
  readonly rect: DirectedTextRect;
}

/** Disposable address for an independent paragraph and its optional outer edge. */
export interface ParagraphFormattingContextAddress {
  readonly key: string;
  /** Omitted when the caret belongs to the context's real content. */
  readonly edge?: "before" | "after";
}

export interface ParagraphIntrinsicHit {
  readonly sourceOffset: number;
  readonly paragraphOffset: number;
  readonly affinity: CaretAffinity;
  readonly formattingContext?: ParagraphFormattingContextAddress;
}

export interface ParagraphIntrinsicCaret {
  readonly sourceOffset: number;
  readonly paragraphOffset: number;
  readonly affinity: CaretAffinity;
  readonly lineIndex: number;
  readonly direction: TextDirectionSpec;
  readonly rect: GraphicsRect;
  readonly formattingContext?: ParagraphFormattingContextAddress;
}

export interface ParagraphIntrinsicSelection {
  readonly sourceRange: ParagraphRange;
  readonly paragraphRange: ParagraphRange;
  readonly rects: readonly DirectedTextRect[];
}

export interface ParagraphInlineFormattingContext {
  readonly key: string;
  readonly start: number;
  readonly end: number;
  /** External box in the owning paragraph's native coordinates. */
  readonly rect: GraphicsRect;
  /** Inner paragraph origin in the owning paragraph's native coordinates. */
  readonly paragraphOrigin: Readonly<{
    readonly x: number;
    readonly y: number;
  }>;
  readonly paragraph: ParagraphIntrinsicLayout;
  readonly paragraphResource: ParagraphLayoutResource;
}

export interface ParagraphLayoutBand {
  readonly start: number;
  readonly end: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly paragraph: ParagraphIntrinsicLayout;
  readonly paragraphResource: ParagraphLayoutResource;
}

/**
 * Block-local paragraph geometry. Direct construction owns its artifact;
 * store-backed construction borrows the artifact and disposes only the wrapper.
 */
export interface ParagraphIntrinsicLayout extends Disposable {
  readonly kind: "paragraph";
  /** Formal/draft stable-primary eligibility resolved before backend layout. */
  readonly lineMetricMode: ParagraphLineMetricResolutionMode;
  /** Source-policy provenance; distinct from the backend's resolved mode. */
  readonly lineMetricEligibility:
    "stable-candidate" | "deferred-empty" | "natural-required";
  readonly id: string;
  readonly sourceText: string;
  readonly paragraphText: string;
  readonly inlineSize: number;
  readonly width: number;
  /** Native SkParagraph extent used by paint/damage, not structural flow. */
  readonly height: number;
  /**
   * Paragraph-local pixels that may be touched by glyph paint, including
   * conservative SkParagraph text-shadow blur/offset overflow.
   */
  readonly paintBounds: GraphicsRect;
  readonly fontRevision: number;
  readonly unresolvedCodepoints: readonly number[];
  readonly offsetMap: ParagraphOffsetMap;
  /** Grapheme stops in real source coordinates, after formatting boundaries. */
  readonly sourceGraphemeBoundaries?: readonly number[];
  readonly lines: readonly ParagraphIntrinsicLine[];
  /** Exact paragraph content extent consumed by stacking/grid/fragmentation. */
  readonly flowHeight: number;
  /** Structural line boxes relative to the block content origin. */
  readonly flowLines: readonly ParagraphIntrinsicFlowLine[];
  /** Native paragraph paint/hit origin relative to the flow content origin. */
  readonly nativeOriginY: number;
  readonly textRuns: readonly ParagraphIntrinsicTextRunGeometry[];
  readonly placeholders: readonly ParagraphIntrinsicPlaceholderGeometry[];
  readonly inlineContexts?: readonly ParagraphInlineFormattingContext[];
  /** Multi-width SkParagraph bands composed for float exclusion wrapping. */
  readonly bands?: readonly ParagraphLayoutBand[];
  readonly disposed: boolean;

  hitTest(x: number, y: number): ParagraphIntrinsicHit;
  /**
   * Resolves one physical left/right move through the backend's shaped bidi
   * runs and wrapped lines. Returns null only at the paragraph visual edge or
   * when a non-production provider does not implement visual adjacency.
   */
  visualCaretNeighbor(
    sourceOffset: number,
    affinity: CaretAffinity,
    direction: VisualCaretDirection,
    formattingContext?: ParagraphFormattingContextAddress,
  ): ParagraphIntrinsicHit | null;
  caretRect(
    sourceOffset: number,
    affinity: CaretAffinity,
    formattingContext?: ParagraphFormattingContextAddress,
  ): ParagraphIntrinsicCaret;
  selectionRects(sourceRange: ParagraphRange): ParagraphIntrinsicSelection;
  /** Source-run line geometry inside a composed formatting context. */
  selectionLineRects?(sourceRange: ParagraphRange): readonly DirectedTextRect[];
  paint(surface: RasterSurface, x: number, y: number): void;
  dispose(): void;
}

interface NormalizedPlaceholder extends ParagraphIntrinsicPlaceholderInput {
  readonly paragraphOffset: number;
}

interface NormalizedParagraphSource {
  readonly paragraphText: string;
  readonly textRuns: readonly ParagraphIntrinsicTextRunInput[];
  readonly paragraphRuns: readonly ParagraphTextRun[];
  readonly placeholders: readonly NormalizedPlaceholder[];
  readonly paragraphPlaceholders: readonly ParagraphPlaceholder[];
  readonly offsetMap: ParagraphOffsetMapImpl;
}

export function createParagraphIntrinsicLayout(
  provider: ParagraphIntrinsicProvider,
  input: ParagraphIntrinsicLayoutInput,
): ParagraphIntrinsicLayout {
  const prepared = prepareParagraphIntrinsicLayout(input);
  const normalized = normalizedPreparation(prepared);
  const paragraph = provider.createParagraph(prepared.paragraphInput);
  try {
    return new ParagraphIntrinsicLayoutArtifact(
      provider,
      prepared,
      normalized,
      paragraph,
      true,
    );
  } catch (error) {
    paragraph.dispose();
    throw error;
  }
}

export function prepareParagraphIntrinsicLayout(
  input: ParagraphIntrinsicLayoutInput,
): PreparedParagraphIntrinsicLayout {
  const normalized = normalizeParagraphSource(input);
  const lineMetricIntent = resolveLineMetricIntent(input, normalized);
  const lineMetricStyle = lineMetricIntent.style;
  const paragraphInput = Object.freeze({
    id: input.id,
    text: normalized.paragraphText,
    width: input.inlineSize,
    baseStyle: input.baseStyle,
    ...(input.paragraphStyle === undefined
      ? {}
      : { paragraphStyle: input.paragraphStyle }),
    ...(normalized.paragraphRuns.length === 0
      ? {}
      : { runs: normalized.paragraphRuns }),
    ...(normalized.paragraphPlaceholders.length === 0
      ? {}
      : { placeholders: normalized.paragraphPlaceholders }),
    ...(lineMetricStyle === undefined ? {} : { lineMetricStyle }),
    ...(input.unresolvedCodepointPolicy === undefined
      ? {}
      : { unresolvedCodepointPolicy: input.unresolvedCodepointPolicy }),
  }) satisfies ParagraphInput;
  return Object.freeze({
    id: input.id,
    sourceText: input.sourceText,
    paragraphText: normalized.paragraphText,
    inlineSize: input.inlineSize,
    paragraphInput,
    lineMetricEligibility: lineMetricIntent.eligibility,
    offsetMap: normalized.offsetMap,
    [NORMALIZED_PREPARATION]: normalized,
  });
}

function resolveLineMetricIntent(
  input: ParagraphIntrinsicLayoutInput,
  normalized: NormalizedParagraphSource,
): Readonly<{
  readonly eligibility:
    "stable-candidate" | "deferred-empty" | "natural-required";
  readonly style?: ParagraphLineMetricStyle;
}> {
  if (input.stabilizeLineMetrics !== true) {
    return Object.freeze({ eligibility: "natural-required" as const });
  }
  if (normalized.paragraphText.length === 0) {
    return Object.freeze({ eligibility: "deferred-empty" as const });
  }
  if (input.paragraphStyle?.heightMultiplier !== undefined) {
    return Object.freeze({ eligibility: "natural-required" as const });
  }
  const base = input.baseStyle;
  const styles: TextStyleSpec[] = [];
  let cursor = 0;
  for (const run of normalized.paragraphRuns) {
    if (cursor < run.start) {
      styles.push(base);
    }
    styles.push(run.style);
    cursor = run.end;
  }
  if (cursor < normalized.paragraphText.length) {
    styles.push(base);
  }
  const reference = styles[0] ?? base;
  const heightMultiplier = reference.heightMultiplier;
  if (
    reference.fontFamilies.length === 0 ||
    heightMultiplier === undefined ||
    !Number.isFinite(heightMultiplier) ||
    heightMultiplier <= 0
  ) {
    return Object.freeze({ eligibility: "natural-required" as const });
  }
  if (
    !baselinePlaceholdersCanSharePrimaryStrut(
      normalized.paragraphPlaceholders,
      reference.fontSize * heightMultiplier,
    )
  ) {
    return Object.freeze({ eligibility: "natural-required" as const });
  }
  for (const style of styles.slice(1)) {
    if (!sameFontFamilies(style.fontFamilies, reference.fontFamilies)) {
      return Object.freeze({ eligibility: "natural-required" as const });
    }
    if (style.fontSize !== reference.fontSize) {
      return Object.freeze({ eligibility: "natural-required" as const });
    }
    if (style.heightMultiplier !== heightMultiplier) {
      return Object.freeze({ eligibility: "natural-required" as const });
    }
    if (style.halfLeading !== reference.halfLeading) {
      return Object.freeze({ eligibility: "natural-required" as const });
    }
  }
  return Object.freeze({
    eligibility: "stable-candidate" as const,
    style: Object.freeze({
      fontFamily: reference.fontFamilies[0]!,
      fontSize: reference.fontSize,
      ...(base.fontWeight === undefined ? {} : { fontWeight: base.fontWeight }),
      ...(base.fontWidth === undefined ? {} : { fontWidth: base.fontWidth }),
      ...(base.fontSlant === undefined ? {} : { fontSlant: base.fontSlant }),
      heightMultiplier,
      ...(reference.halfLeading === undefined
        ? {}
        : { halfLeading: reference.halfLeading }),
    }),
  });
}

function baselinePlaceholdersCanSharePrimaryStrut(
  placeholders: readonly ParagraphPlaceholder[],
  lineHeight: number,
): boolean {
  const lineHeightTolerance = 1;
  return placeholders.every(
    (placeholder) =>
      placeholder.alignment === "baseline" &&
      placeholder.baseline !== "ideographic" &&
      placeholder.baselineOffset !== undefined &&
      Number.isFinite(placeholder.baselineOffset) &&
      placeholder.baselineOffset >= 0 &&
      placeholder.baselineOffset <= placeholder.height &&
      Math.abs(placeholder.height - lineHeight) <= lineHeightTolerance,
  );
}

function sameFontFamilies(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return (
    left.length === right.length &&
    left.every((family, index) => family === right[index])
  );
}

/**
 * Wrap an artifact whose native lifetime is owned by ParagraphArtifactStore.
 * Disposing this local geometry wrapper never disposes the borrowed artifact.
 */
export function createParagraphIntrinsicLayoutFromArtifact(
  provider: ParagraphIntrinsicProvider,
  prepared: PreparedParagraphIntrinsicLayout,
  paragraph: ParagraphArtifact,
): ParagraphIntrinsicLayout {
  return new ParagraphIntrinsicLayoutArtifact(
    provider,
    prepared,
    normalizedPreparation(prepared),
    paragraph,
    false,
  );
}

/**
 * Core-internal paint bridge from immutable intrinsic geometry to the exact
 * SkParagraph resource that owns it.
 *
 * Display-list compilation uses this identity instead of retaining a generic
 * paint callback or reconstructing glyph data. The WeakMap deliberately keeps
 * the backend resource out of public projection/layout DTOs.
 */
export function paragraphArtifactForIntrinsicLayout(
  layout: ParagraphIntrinsicLayout,
): ParagraphArtifact {
  const artifact = paragraphArtifactsByIntrinsicLayout.get(layout);
  if (artifact === undefined) {
    throw new Error(
      `Paragraph intrinsic layout ${layout.id} has no registered artifact`,
    );
  }
  if (layout.disposed || artifact.disposed) {
    throw new GraphicsDisposedError(
      `Paragraph intrinsic layout ${layout.id} is disposed`,
    );
  }
  return artifact;
}

/** Bind a source-preserving geometry view to its outer native paragraph resource. */
export function registerParagraphIntrinsicGeometryView(
  view: ParagraphIntrinsicLayout,
  outer: ParagraphIntrinsicLayout,
): void {
  paragraphArtifactsByIntrinsicLayout.set(
    view,
    paragraphArtifactForIntrinsicLayout(outer),
  );
}

/** Native strut/run geometry from the same paragraph that shaped these glyphs. */
export function nativeParagraphSourceLineRects(
  layout: ParagraphIntrinsicLayout,
  range: ParagraphRange,
): readonly DirectedTextRect[] {
  const artifact = paragraphArtifactForIntrinsicLayout(layout);
  return artifact.sourceLineRects(range);
}

const NORMALIZED_PREPARATION: unique symbol = Symbol(
  "normalizedParagraphPreparation",
);

type InternalPreparedParagraphIntrinsicLayout =
  PreparedParagraphIntrinsicLayout & {
    readonly [NORMALIZED_PREPARATION]: NormalizedParagraphSource;
  };

class ParagraphIntrinsicLayoutArtifact implements ParagraphIntrinsicLayout {
  readonly #paragraph: ParagraphArtifact;
  readonly #ownsParagraph: boolean;
  readonly #paragraphLines: readonly ParagraphLineFragment[];
  readonly #paragraphIndexMap: TextIndexMap;
  readonly #defaultDirection: TextDirectionSpec;
  #disposed = false;

  readonly kind = "paragraph" as const;
  readonly lineMetricMode: ParagraphLineMetricResolutionMode;
  readonly lineMetricEligibility: ParagraphIntrinsicLayout["lineMetricEligibility"];
  readonly id: string;
  readonly sourceText: string;
  readonly paragraphText: string;
  readonly inlineSize: number;
  readonly width: number;
  readonly height: number;
  readonly paintBounds: GraphicsRect;
  readonly fontRevision: number;
  readonly unresolvedCodepoints: readonly number[];
  readonly offsetMap: ParagraphOffsetMap;
  readonly sourceGraphemeBoundaries: readonly number[];
  readonly lines: readonly ParagraphIntrinsicLine[];
  readonly flowHeight: number;
  readonly flowLines: readonly ParagraphIntrinsicFlowLine[];
  readonly nativeOriginY: number;
  readonly textRuns: readonly ParagraphIntrinsicTextRunGeometry[];
  readonly placeholders: readonly ParagraphIntrinsicPlaceholderGeometry[];

  constructor(
    provider: ParagraphIntrinsicProvider,
    prepared: PreparedParagraphIntrinsicLayout,
    normalized: NormalizedParagraphSource,
    paragraph: ParagraphArtifact,
    ownsParagraph: boolean,
  ) {
    if (
      paragraph.id !== prepared.id ||
      paragraph.text !== prepared.paragraphText ||
      paragraph.fontRevision !== provider.fontRevision
    ) {
      throw new Error(
        `Paragraph artifact identity does not match intrinsic input ${prepared.id}`,
      );
    }
    this.#paragraph = paragraph;
    paragraphArtifactsByIntrinsicLayout.set(this, paragraph);
    this.#ownsParagraph = ownsParagraph;
    this.#paragraphIndexMap = new TextIndexMap(normalized.paragraphText);
    this.#defaultDirection =
      prepared.paragraphInput.paragraphStyle?.textDirection ?? "ltr";
    this.lineMetricMode = paragraph.lineMetricResolution.mode;
    this.lineMetricEligibility = prepared.lineMetricEligibility;
    this.id = prepared.id;
    this.sourceText = prepared.sourceText;
    this.paragraphText = normalized.paragraphText;
    this.inlineSize = prepared.inlineSize;
    this.width = paragraph.width;
    this.height = paragraph.height;
    this.fontRevision = paragraph.fontRevision;
    this.unresolvedCodepoints = Object.freeze([
      ...paragraph.unresolvedCodepoints,
    ]);
    this.offsetMap = normalized.offsetMap;
    this.sourceGraphemeBoundaries = Object.freeze([
      ...new Set(
        this.#paragraphIndexMap.graphemeBoundaries.map((offset) =>
          this.offsetMap.paragraphToSource(offset),
        ),
      ),
    ]);
    this.#paragraphLines = paragraph.lines;
    this.lines = normalizeLines(this.#paragraphLines, normalized.offsetMap);
    this.placeholders = normalizePlaceholderGeometry(
      normalized.placeholders,
      paragraph.placeholderRects(),
    );
    const tightPaintRects =
      this.paragraphText.length === 0
        ? Object.freeze([])
        : paragraph.rangeRects({ start: 0, end: this.paragraphText.length });
    this.paintBounds = paragraphPaintBounds(
      this.width,
      this.height,
      tightPaintRects,
      Object.freeze([
        prepared.paragraphInput.baseStyle,
        ...(prepared.paragraphInput.runs ?? []).map((run) => run.style),
      ]),
    );
    const flowGeometry = resolveParagraphFlowGeometry(
      this.lines,
      this.placeholders,
      this.height,
      this.lineMetricMode !== "natural",
    );
    this.flowHeight = flowGeometry.height;
    this.flowLines = flowGeometry.lines;
    this.nativeOriginY = flowGeometry.nativeOriginY;
    this.textRuns = Object.freeze(
      normalized.textRuns.map((run) => {
        const paragraphStart = normalized.offsetMap.sourceToParagraph(
          run.start,
        );
        const paragraphEnd = normalized.offsetMap.sourceToParagraph(run.end);
        return Object.freeze({
          ...run,
          paragraphStart,
          paragraphEnd,
          rects: freezeDirectedRects(
            paragraph.rangeRects({ start: paragraphStart, end: paragraphEnd }),
          ),
        });
      }),
    );
  }

  get disposed(): boolean {
    return this.#disposed || this.#paragraph.disposed;
  }

  hitTest(x: number, y: number): ParagraphIntrinsicHit {
    this.#assertActive();
    const target = this.#nativeHitTarget(y);
    const hit = this.#paragraph.hitTest(x, target.y);
    let paragraphOffset = hit.offset;
    let affinity = hit.affinity;
    if (
      target.line !== null &&
      (paragraphOffset < target.line.startOffset ||
        paragraphOffset > target.line.endIncludingNewline)
    ) {
      // A backend that cannot keep a representative native-line hit inside
      // that line must not leak an adjacent-line offset into the exact flow
      // box. Resolve only to the selected native line's structural boundary.
      if (paragraphOffset < target.line.startOffset) {
        paragraphOffset = target.line.startOffset;
        affinity = "downstream";
      } else {
        paragraphOffset = target.line.endIncludingNewline;
        affinity = "upstream";
      }
    }
    const formattingContext = this.#formattingAddressForNativeOffset(
      paragraphOffset,
      affinity,
    );
    return Object.freeze({
      sourceOffset: this.offsetMap.paragraphToSource(paragraphOffset),
      paragraphOffset,
      affinity,
      ...(formattingContext === undefined ? {} : { formattingContext }),
    });
  }

  visualCaretNeighbor(
    sourceOffset: number,
    affinity: CaretAffinity,
    direction: VisualCaretDirection,
    formattingContext?: ParagraphFormattingContextAddress,
  ): ParagraphIntrinsicHit | null {
    this.#assertActive();
    if (formattingContext?.edge !== undefined)
      affinity =
        formattingContext.edge === "before" ? "downstream" : "upstream";
    const paragraphOffset = this.#queryParagraphOffset(
      sourceOffset,
      affinity,
      formattingContext,
    );
    const neighbor = this.#paragraph.visualCaretNeighbor(
      paragraphOffset,
      affinity,
      direction,
    );
    if (neighbor === null) {
      return null;
    }
    const normalizedParagraphOffset = neighbor.offset;
    const neighborContext = this.#formattingAddressForNativeOffset(
      normalizedParagraphOffset,
      neighbor.affinity,
    );
    return Object.freeze({
      sourceOffset: this.offsetMap.paragraphToSource(normalizedParagraphOffset),
      paragraphOffset: normalizedParagraphOffset,
      affinity: neighbor.affinity,
      ...(neighborContext === undefined
        ? {}
        : { formattingContext: neighborContext }),
    });
  }

  caretRect(
    sourceOffset: number,
    affinity: CaretAffinity,
    formattingContext?: ParagraphFormattingContextAddress,
  ): ParagraphIntrinsicCaret {
    this.#assertActive();
    if (formattingContext?.edge !== undefined)
      affinity =
        formattingContext.edge === "before" ? "downstream" : "upstream";
    const paragraphOffset = this.#queryParagraphOffset(
      sourceOffset,
      affinity,
      formattingContext,
    );
    const normalizedSourceOffset =
      this.offsetMap.paragraphToSource(paragraphOffset);
    const line = lineForCaret(this.#paragraphLines, paragraphOffset, affinity);
    const direction = this.#defaultDirection;
    if (line === null) {
      return Object.freeze({
        sourceOffset: normalizedSourceOffset,
        paragraphOffset,
        affinity,
        lineIndex: 0,
        direction,
        ...(formattingContext === undefined ? {} : { formattingContext }),
        rect: Object.freeze({
          x: 0,
          y: 0,
          width: 0,
          height: this.height,
        }),
      });
    }

    const edge = this.#caretEdge(line, paragraphOffset, affinity);
    return Object.freeze({
      sourceOffset: normalizedSourceOffset,
      paragraphOffset,
      affinity,
      lineIndex: line.lineIndex,
      direction: edge.direction,
      ...(formattingContext === undefined ? {} : { formattingContext }),
      rect: Object.freeze({
        x: edge.x,
        y: line.y,
        width: 0,
        height: line.height,
      }),
    });
  }

  selectionRects(sourceRange: ParagraphRange): ParagraphIntrinsicSelection {
    this.#assertActive();
    const paragraphRange = Object.freeze({
      start: this.offsetMap.sourceToParagraph(sourceRange.start, "floor"),
      end: this.offsetMap.sourceToParagraph(sourceRange.end, "ceil"),
    });
    const normalizedSourceRange = Object.freeze({
      start: this.offsetMap.paragraphToSource(paragraphRange.start),
      end: this.offsetMap.paragraphToSource(paragraphRange.end),
    });
    return Object.freeze({
      sourceRange: normalizedSourceRange,
      paragraphRange,
      rects: freezeDirectedRects(this.#paragraph.rangeRects(paragraphRange)),
    });
  }

  paint(surface: RasterSurface, x: number, y: number): void {
    this.#assertActive();
    this.#paragraph.paint(surface, x, y);
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    if (this.#ownsParagraph) {
      this.#paragraph.dispose();
    }
  }

  [Symbol.dispose](): void {
    this.dispose();
  }

  #queryParagraphOffset(
    sourceOffset: number,
    affinity: CaretAffinity,
    address?: ParagraphFormattingContextAddress,
  ): number {
    if (address === undefined)
      return this.offsetMap.sourceToParagraph(
        sourceOffset,
        affinity === "upstream" ? "floor" : "ceil",
      );
    const placeholder = this.placeholders.find(
      (entry) =>
        entry.id === address.key &&
        entry.sourceBoundary === "formatting-context",
    );
    if (
      placeholder === undefined ||
      address.edge === undefined ||
      sourceOffset !==
        (address.edge === "before" ? placeholder.start : placeholder.end)
    ) {
      throw new RangeError(
        "Caret query does not address a current formatting-context boundary",
      );
    }
    return placeholder.paragraphOffset + (address.edge === "after" ? 1 : 0);
  }

  #formattingAddressForNativeOffset(
    offset: number,
    affinity: CaretAffinity,
  ): ParagraphFormattingContextAddress | undefined {
    const edges =
      affinity === "upstream"
        ? (["after", "before"] as const)
        : (["before", "after"] as const);
    for (const edge of edges) {
      const placeholder = this.placeholders.find(
        (entry) =>
          entry.sourceBoundary === "formatting-context" &&
          offset === entry.paragraphOffset + (edge === "after" ? 1 : 0),
      );
      if (placeholder !== undefined)
        return Object.freeze({ key: placeholder.id, edge });
    }
    return undefined;
  }

  #caretEdge(
    line: ParagraphLineFragment,
    paragraphOffset: number,
    affinity: CaretAffinity,
  ): Readonly<{ readonly x: number; readonly direction: TextDirectionSpec }> {
    const boundaries = this.#paragraphIndexMap.graphemeBoundaries;
    const boundaryIndex = lowerBound(boundaries, paragraphOffset);
    const previous =
      boundaryIndex > 0 ? boundaries[boundaryIndex - 1] : undefined;
    const next =
      boundaries[boundaryIndex] === paragraphOffset
        ? boundaries[boundaryIndex + 1]
        : boundaries[boundaryIndex];
    const attempts =
      affinity === "upstream"
        ? ([
            { start: previous, end: paragraphOffset, edge: "trailing" },
            { start: paragraphOffset, end: next, edge: "leading" },
          ] as const)
        : ([
            { start: paragraphOffset, end: next, edge: "leading" },
            { start: previous, end: paragraphOffset, edge: "trailing" },
          ] as const);
    for (const attempt of attempts) {
      if (
        attempt.start === undefined ||
        attempt.end === undefined ||
        attempt.start === attempt.end
      ) {
        continue;
      }
      const rects = this.#paragraph.rangeRects({
        start: attempt.start,
        end: attempt.end,
      });
      const rect = rectForLine(rects, line, affinity);
      const placeholder =
        rect ??
        placeholderRectForRange(
          this.placeholders,
          attempt.start,
          attempt.end,
          line,
        );
      if (placeholder === null) {
        continue;
      }
      return Object.freeze({
        x:
          attempt.edge === "leading"
            ? leadingEdge(placeholder)
            : trailingEdge(placeholder),
        direction: placeholder.direction,
      });
    }

    const direction = this.#defaultDirection;
    const atLeadingEdge = paragraphOffset <= line.startOffset;
    return Object.freeze({
      x: atLeadingEdge
        ? direction === "rtl"
          ? line.x + line.width
          : line.x
        : direction === "rtl"
          ? line.x
          : line.x + line.width,
      direction,
    });
  }

  #nativeHitTarget(nativeY: number): Readonly<{
    readonly y: number;
    readonly line: ParagraphLineFragment | null;
  }> {
    if (this.lineMetricMode === "natural" || this.lines.length === 0) {
      return Object.freeze({ y: nativeY, line: null });
    }
    // Callers already subtract paragraphOrigin (including nativeOriginY).
    // Only structural line lookup uses flow-local coordinates; the backend
    // still receives a point in its unchanged native paragraph coordinates.
    const flowY = nativeY + this.nativeOriginY;
    const flowIndex = this.flowLines.findIndex(
      (line) => flowY < line.rect.y + line.rect.height,
    );
    const lineIndex =
      flowIndex === -1 ? this.lines.length - 1 : Math.max(0, flowIndex);
    const nativeLine = this.#paragraphLines[lineIndex]!;
    return Object.freeze({
      y: nativeLine.y + nativeLine.height / 2,
      line: nativeLine,
    });
  }

  #assertActive(): void {
    if (this.disposed) {
      throw new GraphicsDisposedError("ParagraphIntrinsicLayoutArtifact");
    }
  }
}

class ParagraphOffsetMapImpl implements ParagraphOffsetMap {
  readonly #placeholders: readonly NormalizedPlaceholder[];
  readonly sourceLength: number;
  readonly paragraphLength: number;

  constructor(
    sourceLength: number,
    paragraphLength: number,
    placeholders: readonly NormalizedPlaceholder[],
  ) {
    this.sourceLength = sourceLength;
    this.paragraphLength = paragraphLength;
    this.#placeholders = placeholders;
    Object.freeze(this);
  }

  sourceToParagraph(
    offset: number,
    bias: ParagraphOffsetBias = "strict",
  ): number {
    integerOffset(offset, this.sourceLength, "source offset");
    let delta = 0;
    for (const placeholder of this.#placeholders) {
      if (offset < placeholder.start) {
        break;
      }
      if (offset === placeholder.start) {
        if (placeholder.start === placeholder.end && bias === "ceil") {
          delta += 1;
          continue;
        }
        return placeholder.paragraphOffset;
      }
      if (offset < placeholder.end) {
        if (bias === "strict") {
          throw new RangeError(
            `Source offset ${offset} falls inside placeholder ${placeholder.id}`,
          );
        }
        return bias === "floor"
          ? placeholder.paragraphOffset
          : placeholder.paragraphOffset + 1;
      }
      if (offset === placeholder.end) {
        return placeholder.paragraphOffset + 1;
      }
      delta += 1 - (placeholder.end - placeholder.start);
    }
    return offset + delta;
  }

  paragraphToSource(offset: number): number {
    integerOffset(offset, this.paragraphLength, "paragraph offset");
    let delta = 0;
    for (const placeholder of this.#placeholders) {
      if (offset < placeholder.paragraphOffset) {
        break;
      }
      if (offset === placeholder.paragraphOffset) {
        return placeholder.start;
      }
      if (offset === placeholder.paragraphOffset + 1) {
        return placeholder.end;
      }
      delta += placeholder.end - placeholder.start - 1;
    }
    return offset + delta;
  }
}

/**
 * Collapse placeholder source ranges to U+FFFC paragraph units. Values bound
 * for the backend are validated once, by the backend, before they reach WASM;
 * only the source-space structure the offset map depends on is checked here
 * because no backend can observe it.
 */
function normalizeParagraphSource(
  input: ParagraphIntrinsicLayoutInput,
): NormalizedParagraphSource {
  const sourceIndexMap = new TextIndexMap(input.sourceText);
  const placeholders = [...(input.placeholders ?? [])].sort(bySourceRange);
  const paragraphParts: string[] = [];
  const normalizedPlaceholders: NormalizedPlaceholder[] = [];
  let sourceCursor = 0;
  let paragraphOffset = 0;
  for (const placeholder of placeholders) {
    if (
      placeholder.start < sourceCursor ||
      placeholder.end < placeholder.start ||
      placeholder.end > input.sourceText.length ||
      (placeholder.start === placeholder.end &&
        placeholder.sourceAnchor !== true)
    ) {
      throw new RangeError(
        `Paragraph placeholder ${placeholder.id} must replace a non-empty, non-overlapping source range`,
      );
    }
    if (placeholder.sourceBoundary !== "formatting-context") {
      sourceIndexMap.snapToGrapheme(placeholder.start, "strict");
      sourceIndexMap.snapToGrapheme(placeholder.end, "strict");
    }
    const prefix = input.sourceText.slice(sourceCursor, placeholder.start);
    paragraphParts.push(prefix, "\uFFFC");
    paragraphOffset += prefix.length;
    normalizedPlaceholders.push({ ...placeholder, paragraphOffset });
    paragraphOffset += 1;
    sourceCursor = placeholder.end;
  }
  paragraphParts.push(input.sourceText.slice(sourceCursor));
  const paragraphText = paragraphParts.join("");
  const offsetMap = new ParagraphOffsetMapImpl(
    input.sourceText.length,
    paragraphText.length,
    normalizedPlaceholders,
  );
  const textRuns = [...(input.textRuns ?? [])].sort(bySourceRange);
  return Object.freeze({
    paragraphText,
    textRuns,
    paragraphRuns: normalizeParagraphTextRuns(
      sourceIndexMap.graphemeBoundaries,
      textRuns,
      offsetMap,
    ),
    placeholders: normalizedPlaceholders,
    paragraphPlaceholders: normalizedPlaceholders.map((placeholder) => ({
      id: placeholder.id,
      offset: placeholder.paragraphOffset,
      width: placeholder.width,
      height: placeholder.height,
      ...(placeholder.alignment === undefined
        ? {}
        : { alignment: placeholder.alignment }),
      ...(placeholder.baseline === undefined
        ? {}
        : { baseline: placeholder.baseline }),
      ...(placeholder.baselineOffset === undefined
        ? {}
        : { baselineOffset: placeholder.baselineOffset }),
    })),
    offsetMap,
  });
}

function bySourceRange(
  left: Readonly<{ readonly start: number; readonly end: number }>,
  right: Readonly<{ readonly start: number; readonly end: number }>,
): number {
  return left.start - right.start || left.end - right.end;
}

/** Order-insensitive style identity, so equal styles coalesce into one run. */
function styleFingerprint(style: TextStyleSpec): string {
  return JSON.stringify(style, (_key, value: unknown) =>
    value === null || typeof value !== "object" || Array.isArray(value)
      ? value
      : Object.fromEntries(
          Object.entries(value).sort(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0,
          ),
        ),
  );
}

/**
 * Lexical may split one extended grapheme across adjacent TextNodes (for
 * example before a combining mark or inside an emoji ZWJ sequence). Native
 * paragraph style boundaries cannot bisect that grapheme. Choose the style of
 * the run that owns the grapheme's leading source unit and coalesce adjacent
 * equal runs, while retaining the original source runs for Lexical mapping.
 */
function normalizeParagraphTextRuns(
  graphemeBoundaries: readonly number[],
  textRuns: readonly ParagraphIntrinsicTextRunInput[],
  offsetMap: ParagraphOffsetMap,
): readonly ParagraphTextRun[] {
  const normalized: Array<{
    start: number;
    end: number;
    style: TextStyleSpec;
    fingerprint: string;
  }> = [];
  let runIndex = 0;
  for (let index = 0; index < graphemeBoundaries.length - 1; index += 1) {
    const sourceStart = graphemeBoundaries[index]!;
    const sourceEnd = graphemeBoundaries[index + 1]!;
    while (
      runIndex < textRuns.length &&
      textRuns[runIndex]!.end <= sourceStart
    ) {
      runIndex += 1;
    }
    const run = textRuns[runIndex];
    if (
      run === undefined ||
      run.start > sourceStart ||
      run.end <= sourceStart
    ) {
      continue;
    }
    const start = offsetMap.sourceToParagraph(sourceStart);
    const end = offsetMap.sourceToParagraph(sourceEnd);
    const fingerprint = styleFingerprint(run.style);
    const previous = normalized[normalized.length - 1];
    if (
      previous !== undefined &&
      previous.end === start &&
      previous.fingerprint === fingerprint
    ) {
      previous.end = end;
      continue;
    }
    normalized.push({
      start,
      end,
      style: run.style,
      fingerprint,
    });
  }
  return normalized.map(({ start, end, style }) => ({ start, end, style }));
}

function normalizedPreparation(
  prepared: PreparedParagraphIntrinsicLayout,
): NormalizedParagraphSource {
  const normalized = (
    prepared as Partial<InternalPreparedParagraphIntrinsicLayout>
  )[NORMALIZED_PREPARATION];
  if (normalized === undefined) {
    throw new TypeError(
      "Paragraph intrinsic preparation must come from prepareParagraphIntrinsicLayout",
    );
  }
  return normalized;
}

function normalizeLines(
  lines: readonly ParagraphLineFragment[],
  offsetMap: ParagraphOffsetMap,
): readonly ParagraphIntrinsicLine[] {
  return Object.freeze(
    lines.map((line) =>
      Object.freeze({
        paragraphId: line.paragraphId,
        fontRevision: line.fontRevision,
        lineIndex: line.lineIndex,
        paragraphStart: line.startOffset,
        paragraphEnd: line.endOffset,
        sourceStart: offsetMap.paragraphToSource(line.startOffset),
        sourceEnd: offsetMap.paragraphToSource(line.endOffset),
        sourceEndExcludingWhitespace: offsetMap.paragraphToSource(
          line.endExcludingWhitespace,
        ),
        sourceEndIncludingNewline: offsetMap.paragraphToSource(
          line.endIncludingNewline,
        ),
        hardBreak: line.hardBreak,
        rect: Object.freeze({
          x: line.x,
          y: line.y,
          width: line.width,
          height: line.height,
        }),
        ascent: line.ascent,
        descent: line.descent,
        baseline: line.baseline,
      }),
    ),
  );
}

function normalizePlaceholderGeometry(
  placeholders: readonly NormalizedPlaceholder[],
  rects: readonly ParagraphPlaceholderRect[],
): readonly ParagraphIntrinsicPlaceholderGeometry[] {
  const rectById = new Map(rects.map((rect) => [rect.id, rect]));
  return Object.freeze(
    placeholders.map((placeholder) => {
      const rect = rectById.get(placeholder.id);
      if (rect === undefined) {
        throw new Error(
          `Paragraph placeholder geometry does not match ${placeholder.id}`,
        );
      }
      return Object.freeze({
        ...placeholder,
        rect: Object.freeze({
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          direction: rect.direction,
        }),
      });
    }),
  );
}

function lineForCaret(
  lines: readonly ParagraphLineFragment[],
  offset: number,
  affinity: CaretAffinity,
): ParagraphLineFragment | null {
  if (lines.length === 0) {
    return null;
  }
  const candidates = lines.filter(
    (line) =>
      offset >= line.startOffset &&
      offset <= Math.max(line.endOffset, line.endIncludingNewline),
  );
  if (candidates.length > 0) {
    return affinity === "upstream"
      ? candidates[0]!
      : candidates[candidates.length - 1]!;
  }
  if (offset <= lines[0]!.startOffset) {
    return lines[0]!;
  }
  return lines[lines.length - 1]!;
}

function rectForLine(
  rects: readonly DirectedTextRect[],
  line: ParagraphLineFragment,
  affinity: CaretAffinity,
): DirectedTextRect | null {
  const matches = rects.filter(
    (rect) =>
      rect.y < line.y + line.height + GEOMETRY_EPSILON &&
      rect.y + rect.height > line.y - GEOMETRY_EPSILON,
  );
  if (matches.length === 0) {
    return null;
  }
  return affinity === "upstream" ? matches[matches.length - 1]! : matches[0]!;
}

function placeholderRectForRange(
  placeholders: readonly ParagraphIntrinsicPlaceholderGeometry[],
  start: number,
  end: number,
  line: ParagraphLineFragment,
): DirectedTextRect | null {
  const placeholder = placeholders.find(
    (candidate) =>
      candidate.paragraphOffset === start &&
      candidate.paragraphOffset + 1 === end,
  );
  if (
    placeholder === undefined ||
    placeholder.rect.y >= line.y + line.height + GEOMETRY_EPSILON ||
    placeholder.rect.y + placeholder.rect.height <= line.y - GEOMETRY_EPSILON
  ) {
    return null;
  }
  return placeholder.rect;
}

function leadingEdge(rect: DirectedTextRect): number {
  return rect.direction === "rtl" ? rect.x + rect.width : rect.x;
}

function trailingEdge(rect: DirectedTextRect): number {
  return rect.direction === "rtl" ? rect.x : rect.x + rect.width;
}

function paragraphPaintBounds(
  width: number,
  height: number,
  tightInkRects: readonly DirectedTextRect[],
  styles: readonly TextStyleSpec[],
): GraphicsRect {
  let left = 0;
  let top = 0;
  let right = width;
  let bottom = height;
  for (const rect of tightInkRects) {
    left = Math.min(left, rect.x);
    top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.width);
    bottom = Math.max(bottom, rect.y + rect.height);
  }
  const inkLeft = left;
  const inkTop = top;
  const inkRight = right;
  const inkBottom = bottom;
  for (const style of styles) {
    for (const shadow of style.shadows ?? []) {
      const blurRadius = shadow.blurRadius;
      // Skia truncates its Gaussian kernel near three sigma. One additional
      // logical pixel covers antialiasing/rounding before device scaling.
      const spread = Math.ceil(blurRadius * 3) + 1;
      left = Math.min(left, inkLeft + shadow.offsetX - spread);
      top = Math.min(top, inkTop + shadow.offsetY - spread);
      right = Math.max(right, inkRight + shadow.offsetX + spread);
      bottom = Math.max(bottom, inkBottom + shadow.offsetY + spread);
    }
  }
  return Object.freeze({
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  });
}

function resolveParagraphFlowGeometry(
  nativeLines: readonly ParagraphIntrinsicLine[],
  placeholders: readonly ParagraphIntrinsicPlaceholderGeometry[],
  nativeHeight: number,
  stableMetrics: boolean,
): Readonly<{
  readonly height: number;
  readonly lines: readonly ParagraphIntrinsicFlowLine[];
  readonly nativeOriginY: number;
}> {
  const nativeOriginY = -Math.min(
    0,
    ...nativeLines.map((line) => line.rect.y),
    ...placeholders.map((placeholder) => placeholder.rect.y),
  );
  const lastLine = nativeLines.at(-1);
  // A stable receipt fixes the strut box, not the backend's actual advance.
  // Follow the real line origins so fractional metrics cannot accumulate a
  // second vertical rhythm. Only the final canonical strut box owns the last
  // structural end; native paragraph height may include fallback paint extent.
  // That box is the backend's whole-pixel native line, matching the DOM
  // Surface's rounded CSS line-height.
  const paragraphEnd =
    stableMetrics && lastLine !== undefined
      ? lastLine.rect.y + lastLine.rect.height
      : nativeHeight;
  const flowHeight = nativeOriginY + paragraphEnd;
  const flowLines = nativeLines.map((line, index) => {
    const blockStart = nativeOriginY + line.rect.y;
    const nextLine = nativeLines[index + 1];
    const blockEnd =
      nextLine === undefined ? flowHeight : nativeOriginY + nextLine.rect.y;
    if (blockEnd <= blockStart + GEOMETRY_EPSILON) {
      throw new Error(
        `Paragraph ${line.paragraphId} flow line origins must strictly increase and the final line must end before the paragraph extent`,
      );
    }
    return Object.freeze({
      lineIndex: line.lineIndex,
      rect: Object.freeze({
        x: line.rect.x,
        y: blockStart,
        width: line.rect.width,
        height: blockEnd - blockStart,
      }),
    });
  });
  return Object.freeze({
    height: flowHeight,
    nativeOriginY,
    // Structural line boxes form one ordered, non-overlapping partition.
    // Native ascent/descent rects remain untouched on `lines` for paint,
    // caret, selection, and backend hit geometry; their ink may overlap.
    lines: Object.freeze(flowLines),
  });
}

/** Detach backend rect DTOs from geometry this layout publishes. */
function freezeDirectedRects(
  rects: readonly DirectedTextRect[],
): readonly DirectedTextRect[] {
  return Object.freeze(rects.map((rect) => Object.freeze({ ...rect })));
}

function integerOffset(value: number, maximum: number, label: string): number {
  if (!Number.isInteger(value) || value < 0 || value > maximum) {
    throw new RangeError(
      `${label} must be an integer in [0, ${maximum}], received ${value}`,
    );
  }
  return value;
}

function lowerBound(values: readonly number[], target: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (values[middle]! < target) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}
