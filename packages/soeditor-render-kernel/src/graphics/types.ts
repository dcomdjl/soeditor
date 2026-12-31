/**
 * Backend-neutral text and raster contracts.
 *
 * These types deliberately contain no CanvasKit/Embind values. Product packages
 * should describe text and consume derived geometry without depending on the
 * concrete graphics implementation.
 */

export interface GraphicsColor {
  /** Red in the inclusive range [0, 1]. */
  readonly red: number;
  /** Green in the inclusive range [0, 1]. */
  readonly green: number;
  /** Blue in the inclusive range [0, 1]. */
  readonly blue: number;
  /** Alpha in the inclusive range [0, 1]. */
  readonly alpha: number;
}

export type TextDirectionSpec = "ltr" | "rtl";
export type TextAlignSpec =
  "left" | "right" | "center" | "justify" | "start" | "end";
export type FontSlantSpec = "upright" | "italic" | "oblique";
export type FontWidthSpec =
  | "ultra-condensed"
  | "extra-condensed"
  | "condensed"
  | "semi-condensed"
  | "normal"
  | "semi-expanded"
  | "expanded"
  | "extra-expanded"
  | "ultra-expanded";
export type TextDecorationSpec = "underline" | "overline" | "line-through";
export type TextDecorationStyleSpec =
  "solid" | "double" | "dotted" | "dashed" | "wavy";

export interface FontFeatureSpec {
  /** Four-character OpenType feature tag, for example `liga`. */
  readonly tag: string;
  readonly value: number;
}

export interface FontVariationSpec {
  /** Four-character OpenType variation axis, for example `wght`. */
  readonly axis: string;
  readonly value: number;
}

export interface TextShadowSpec {
  readonly color: GraphicsColor;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly blurRadius: number;
}

export interface TextStyleSpec {
  /** Explicit registered family aliases, ordered from preferred to fallback. */
  readonly fontFamilies: readonly string[];
  readonly fontSize: number;
  /** OpenType/CSS numeric weight. CanvasKit supports 100 through 1000. */
  readonly fontWeight?: number;
  readonly fontWidth?: FontWidthSpec;
  readonly fontSlant?: FontSlantSpec;
  readonly color?: GraphicsColor;
  readonly backgroundColor?: GraphicsColor;
  readonly decorations?: readonly TextDecorationSpec[];
  readonly decorationColor?: GraphicsColor;
  readonly decorationThickness?: number;
  readonly decorationStyle?: TextDecorationStyleSpec;
  readonly heightMultiplier?: number;
  readonly halfLeading?: boolean;
  readonly letterSpacing?: number;
  readonly wordSpacing?: number;
  /**
   * `break-all` permits soft wrapping at extended grapheme boundaries within
   * this run. Source text and public UTF-16 offsets remain unchanged.
   */
  readonly wordBreak?: "normal" | "break-all";
  readonly locale?: string;
  readonly fontFeatures?: readonly FontFeatureSpec[];
  readonly fontVariations?: readonly FontVariationSpec[];
  readonly shadows?: readonly TextShadowSpec[];
}

export interface ParagraphStyleSpec {
  readonly textAlign?: TextAlignSpec;
  readonly textDirection?: TextDirectionSpec;
  readonly heightMultiplier?: number;
  readonly maxLines?: number;
  readonly ellipsis?: string;
  readonly replaceTabCharacters?: boolean;
}

export interface ParagraphTextRun {
  /** UTF-16 source offset, inclusive. */
  readonly start: number;
  /** UTF-16 source offset, exclusive. */
  readonly end: number;
  readonly style: TextStyleSpec;
}

export type PlaceholderAlignmentSpec =
  | "baseline"
  | "above-baseline"
  | "below-baseline"
  | "top"
  | "bottom"
  | "middle";
export type PlaceholderBaselineSpec = "alphabetic" | "ideographic";

export interface ParagraphPlaceholder {
  readonly id: string;
  /**
   * UTF-16 offset of a single U+FFFC character in `ParagraphInput.text`.
   * The backend replaces that source unit with ParagraphBuilder.addPlaceholder.
   */
  readonly offset: number;
  readonly width: number;
  readonly height: number;
  readonly alignment?: PlaceholderAlignmentSpec;
  readonly baseline?: PlaceholderBaselineSpec;
  readonly baselineOffset?: number;
}

/**
 * Resolved primary-font metrics for one ordinary text paragraph.
 *
 * This is an intrinsic-compiler result, not a host option. Its presence means
 * the complete non-empty paragraph source has one metric tuple. It may contain
 * only product-neutral, alphabetic baseline placeholders whose geometry is
 * eligible for backend validation against the same strut. The text backend
 * uses the primary family as the line strut so
 * implicit fallback glyphs cannot change line advance or baseline; actual
 * glyph ink remains owned by the paragraph artifact.
 *
 * Line-box contract for eligible paragraphs: every reported line box must be
 * derived from the backend's own strut geometry anchored at the line's real
 * baseline, with box height equal to `round(fontSize * heightMultiplier)`:
 * the backend's whole-pixel line advance (the DOM Surface rounds CSS
 * line-height identically). Boxes are
 * therefore script-independent — Latin-only, mixed-script and CJK lines with
 * the same recipe report identical vertical geometry — and natural glyph ink
 * that exceeds the box belongs to paint/damage only, never to the box or to
 * block/grid/fragment extent.
 *
 * Structural flow must consume the artifact's real line origins and native
 * paragraph extent rather than accumulating this recipe's nominal height.
 */
export interface ParagraphLineMetricStyle {
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly fontWeight?: number;
  readonly fontWidth?: FontWidthSpec;
  readonly fontSlant?: FontSlantSpec;
  readonly heightMultiplier: number;
  readonly halfLeading?: boolean;
}

export type ParagraphLineMetricResolutionMode =
  "stable-primary" | "stable-placeholder" | "natural";

/**
 * What the backend actually accepted after native layout validation.
 *
 * Candidate policy remains Render-Kernel-owned. A backend must downgrade to
 * `natural` when a placeholder wraps, clips, or cannot share the candidate
 * strut; callers must consume this receipt instead of inferring the result from
 * `ParagraphInput.lineMetricStyle`.
 */
export type ParagraphLineMetricResolution =
  | Readonly<{
      readonly mode: "stable-primary" | "stable-placeholder";
      readonly style: ParagraphLineMetricStyle;
    }>
  | Readonly<{ readonly mode: "natural" }>;

export interface ParagraphInput {
  readonly id: string;
  /** Canonical source text. Every offset in this contract is UTF-16. */
  readonly text: string;
  readonly width: number;
  readonly baseStyle: TextStyleSpec;
  readonly paragraphStyle?: ParagraphStyleSpec;
  /** Sorted, non-overlapping overrides. Gaps use `baseStyle`. */
  readonly runs?: readonly ParagraphTextRun[];
  /** Sorted by offset; each entry owns one U+FFFC source unit. */
  readonly placeholders?: readonly ParagraphPlaceholder[];
  /** Core-internal resolved line metrics for eligible ordinary text. */
  readonly lineMetricStyle?: ParagraphLineMetricStyle;
  /**
   * `error` is the deterministic-pagination default. `report` is an explicit
   * diagnostic mode; unresolved codepoints remain visible on the artifact.
   */
  readonly unresolvedCodepointPolicy?: "error" | "report";
}

export type CaretAffinity = "upstream" | "downstream";
export type VisualCaretDirection = "left" | "right";

export interface ParagraphHit {
  /** UTF-16 source offset snapped to an extended-grapheme boundary. */
  readonly offset: number;
  readonly affinity: CaretAffinity;
}

export interface GraphicsRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Backend-neutral 2D affine transform in DOMMatrix/Canvas order. */
export interface GraphicsAffineTransform {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

export interface DirectedTextRect extends GraphicsRect {
  readonly direction: TextDirectionSpec;
}

export interface ParagraphPlaceholderRect extends DirectedTextRect {
  readonly id: string;
  readonly offset: number;
}

/**
 * Normalized backend line geometry. An empty paragraph has one zero-source
 * insertion line derived from that paragraph's native extent and baseline,
 * with zero-width placement compiled from its declared paragraph alignment.
 * This does not imply that the native backend reports a glyph line for it.
 */
export interface ParagraphLineFragment {
  readonly paragraphId: string;
  readonly fontRevision: number;
  readonly lineIndex: number;
  /** UTF-16 source range consumed by the line. */
  readonly startOffset: number;
  readonly endOffset: number;
  readonly endExcludingWhitespace: number;
  readonly endIncludingNewline: number;
  readonly hardBreak: boolean;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /**
   * When `lineMetricResolution` accepts the candidate, `ascent`/`descent` are
   * the canonical strut-box split: script-independent and shared by every
   * line, with `height === round(fontSize * heightMultiplier)`. A natural receipt
   * reports the metrics of the tallest covering font; an empty insertion line
   * splits its native paragraph extent at its native alphabetic baseline. See
   * `ParagraphLineMetricStyle` for the full line-box contract.
   */
  readonly ascent: number;
  readonly descent: number;
  /** Native alphabetic baseline; strut-anchored when stable metrics apply. */
  readonly baseline: number;
}

export interface ParagraphRange {
  readonly start: number;
  readonly end: number;
}

export interface ParagraphArtifact extends Disposable {
  readonly id: string;
  readonly text: string;
  readonly width: number;
  readonly height: number;
  /** Backend-shaped intrinsic inline sizes, independent of the wrapping column. */
  readonly intrinsicWidths: Readonly<{
    readonly min: number;
    readonly max: number;
  }>;
  readonly fontRevision: number;
  readonly lines: readonly ParagraphLineFragment[];
  readonly unresolvedCodepoints: readonly number[];
  readonly lineMetricResolution: ParagraphLineMetricResolution;
  readonly disposed: boolean;

  hitTest(x: number, y: number): ParagraphHit;
  /**
   * Backend-owned visual adjacency across bidi runs and wrapped lines.
   */
  visualCaretNeighbor(
    offset: number,
    affinity: CaretAffinity,
    direction: VisualCaretDirection,
  ): ParagraphHit | null;
  rangeRects(range: ParagraphRange): readonly DirectedTextRect[];
  /** Native source-run line boxes, excluding unrelated tall placeholder extents. */
  sourceLineRects(range: ParagraphRange): readonly DirectedTextRect[];
  placeholderRects(): readonly ParagraphPlaceholderRect[];
  paint(surface: RasterSurface | VectorSurface, x: number, y: number): void;
  dispose(): void;
}

export type ParagraphArtifactCandidateLane = "formal" | "draft";

/** One explicit paragraph resource identity inside an accepted snapshot. */
export interface ParagraphArtifactResource {
  readonly key: string;
  readonly fingerprint: string;
  readonly artifact: ParagraphArtifact;
}

/**
 * Immutable accepted/candidate resource view.
 *
 * Reuse is never inferred from paragraph id or object identity. The caller
 * owns the stable key and full layout fingerprint used to request reuse.
 */
export interface ParagraphArtifactSnapshot {
  readonly fontRevision: number;
  readonly resources: readonly ParagraphArtifactResource[];
  get(key: string): ParagraphArtifactResource | undefined;
}

export interface ParagraphArtifactCandidate extends ParagraphArtifactSnapshot {
  readonly ticket: number;
  readonly generation: number;
  readonly lane: ParagraphArtifactCandidateLane;
}

/**
 * Resources retained by the currently presented ephemeral frame.
 *
 * A draft candidate is not a durable accepted layout, but its native
 * resources may still be used by lazy-mounted targets and repaint. Acquiring a
 * new frame lease atomically releases the previous one. `release()` is also
 * used when composition is cancelled or its presented frame is superseded by
 * a formal-only frame.
 */
export interface ParagraphArtifactFrameLease
  extends ParagraphArtifactSnapshot, Disposable {
  readonly ticket: number;
  readonly released: boolean;
  release(): void;
  dispose(): void;
}

/** A scoped capability, valid only during the synchronous build callback. */
export interface ParagraphArtifactBuildContext {
  readonly previousAccepted: ParagraphArtifactSnapshot | null;
  /**
   * Retain an accepted artifact only when key and fingerprint both match.
   * A retained artifact remains owned by the accepted snapshot until this
   * candidate is accepted.
   */
  reuse(key: string, fingerprint: string): ParagraphArtifact | null;
  /**
   * Register a newly-created backend artifact as candidate-owned. The store
   * disposes it on build failure, discard, staleness or revision invalidation.
   */
  create(
    key: string,
    fingerprint: string,
    factory: () => ParagraphArtifact,
  ): ParagraphArtifact;
}

/**
 * Candidate/accepted ownership boundary for native paragraph resources.
 *
 * The store is backend-neutral: it depends only on ParagraphArtifact disposal
 * and fontRevision, never on CanvasKit or Embind values.
 */
export interface ParagraphArtifactStore extends Disposable {
  readonly disposed: boolean;
  readonly fontRevision: number;
  /**
   * Build synchronously. Reset, disposal, font revision changes or a nested
   * derive invalidate the outer build and release its newly created resources.
   */
  derive(
    fontRevision: number,
    lane: ParagraphArtifactCandidateLane,
    build: (context: ParagraphArtifactBuildContext) => void,
  ): ParagraphArtifactCandidate;
  /**
   * Accept only the latest current formal candidate. Rejected candidates are
   * discarded before this method returns.
   */
  accept(candidate: ParagraphArtifactCandidate): boolean;
  /**
   * Transfers a current draft candidate into the presented-frame lifetime.
   *
   * This is intentionally separate from `accept`: draft geometry is ephemeral
   * and must never become the formal reuse baseline. A successful acquisition
   * atomically replaces the preceding frame lease. Frame publication should
   * keep both candidates pending through paint, then accept the formal
   * candidate before acquiring its draft lease. On paint/staleness failure,
   * discard both candidates and leave the preceding lease untouched.
   */
  acquireFrameLease(
    candidate: ParagraphArtifactCandidate,
  ): ParagraphArtifactFrameLease | null;
  /** Releases the current ephemeral frame after cancellation/supersession. */
  releaseFrameLease(): void;
  discard(candidate: ParagraphArtifactCandidate): void;
  /**
   * Invalidates candidates but retains accepted and currently presented frame
   * resources. The caller releases the frame lease when presentation changes.
   */
  invalidateCandidates(): void;
  /** A changed revision disposes accepted, candidate and leased resources. */
  setFontRevision(fontRevision: number): void;
  /**
   * Advances `fontRevision` after an append-only font update. When
   * `invalidatedKeys` is provided, accepted resources whose keys are not in
   * `invalidatedKeys` are retained under the new revision to avoid rebuilding
   * unaffected paragraphs.
   */
  advanceFontRevision?(
    fontRevision: number,
    invalidatedKeys?: ReadonlySet<string>,
  ): void;
  /** Clears candidates and accepted resources at the current font revision. */
  reset(): void;
  getAccepted(): ParagraphArtifactSnapshot | null;
  getFrameLease(): ParagraphArtifactFrameLease | null;
  dispose(): void;
}

/**
 * Backend-neutral writable raster target.
 *
 * Concrete backends validate the native target they support. The render
 * contract only needs mutable backing dimensions and never reads DOM APIs.
 */
export interface RasterCanvas {
  width: number;
  height: number;
}

export interface GraphicsLinearGradient {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly stops: readonly Readonly<{
    readonly offset: number;
    readonly color: GraphicsColor;
  }>[];
}

export type GraphicsPaintSpec =
  | Readonly<{ readonly kind: "solid"; readonly color: GraphicsColor }>
  | Readonly<{
      readonly kind: "linear-gradient";
      readonly gradient: GraphicsLinearGradient;
    }>;

export interface GraphicsStrokeSpec {
  readonly paint: GraphicsPaintSpec;
  readonly width: number;
  readonly lineCap?: "butt" | "round" | "square";
  readonly lineJoin?: "miter" | "round" | "bevel";
  readonly dash?: readonly number[];
}

export type GraphicsPathCommand =
  | Readonly<{
      readonly kind: "move-to";
      readonly x: number;
      readonly y: number;
    }>
  | Readonly<{
      readonly kind: "line-to";
      readonly x: number;
      readonly y: number;
    }>
  | Readonly<{
      readonly kind: "quad-to";
      readonly cx: number;
      readonly cy: number;
      readonly x: number;
      readonly y: number;
    }>
  | Readonly<{
      readonly kind: "cubic-to";
      readonly c1x: number;
      readonly c1y: number;
      readonly c2x: number;
      readonly c2y: number;
      readonly x: number;
      readonly y: number;
    }>
  | Readonly<{ readonly kind: "oval"; readonly rect: GraphicsRect }>
  | Readonly<{ readonly kind: "close" }>;

interface GraphicsRoundedBox {
  readonly rect: GraphicsRect;
  readonly radii: readonly [number, number, number, number];
}

export interface GraphicsBoxShadowSpec {
  /** Original border box, independent of offset, spread and blur. */
  readonly clipOut: GraphicsRoundedBox;
  /** Spread-adjusted source before translation. */
  readonly caster: GraphicsRoundedBox;
  readonly color: GraphicsColor;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly blurRadius: number;
}

export interface RasterSurface extends Disposable {
  readonly backend: "webgl" | "software";
  readonly canvas: RasterCanvas;
  readonly width: number;
  readonly height: number;
  readonly disposed: boolean;

  /** Clears the current clip before a paragraph paint pass. */
  clear(color: GraphicsColor): void;
  /** Saves and restores native matrix/clip state without exposing Embind. */
  save(): void;
  restore(): void;
  /** Premultiplies one logical source-to-raster transform. */
  concat(transform: GraphicsAffineTransform): void;
  /** Intersects the current clip with a logical rectangle. */
  clipRect(rect: GraphicsRect): void;
  /** Intersects the current clip with a logical rounded rectangle. */
  clipRoundedRect?(
    rect: GraphicsRect,
    radii: readonly [number, number, number, number],
  ): void;
  /** Optional non-text primitive paint operations for single-surface Skia execution. */
  fillRect?(rect: GraphicsRect, color: GraphicsColor): void;
  strokeRect?(
    rect: GraphicsRect,
    color: GraphicsColor,
    lineWidth: number,
  ): void;
  drawLine?(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: GraphicsColor,
    lineWidth: number,
  ): void;
  fillRoundedRect?(
    rect: GraphicsRect,
    radii: readonly [number, number, number, number],
    color: GraphicsColor,
  ): void;
  strokeRoundedRect?(
    rect: GraphicsRect,
    radii: readonly [number, number, number, number],
    color: GraphicsColor,
    lineWidth: number,
  ): void;
  drawPath?(
    commands: readonly GraphicsPathCommand[],
    fill?: GraphicsPaintSpec,
    stroke?: GraphicsStrokeSpec,
  ): void;
  drawBoxShadow?(shadow: GraphicsBoxShadowSpec): void;
  drawImageSource?(
    source: unknown,
    srcRect: GraphicsRect,
    dstRect: GraphicsRect,
  ): boolean;
  /**
   * Changes backing dimensions. Concrete implementations must recreate any
   * size-bound native surface before the next paint.
   */
  resize(width: number, height: number): void;
  flush(): void;
  dispose(): void;
}

/** Final backend output only. The layout engine never constructs glyphs. */
export interface VectorGlyphRun {
  readonly font: { readonly id: string; readBytes(): Uint8Array };
  readonly bounds: GraphicsRect;
  readonly fontSize: number;
  readonly style: TextStyleSpec;
  /** Positioned by the native paragraph, including its paint origin. */
  readonly glyphs: readonly Readonly<{
    id: number;
    text: string;
    x: number;
    y: number;
    advance: number;
  }>[];
}

/** Synchronous graphics sink. Resources are resolved by the owning export, never by the Surface host. */
export interface VectorSurface extends Required<
  Pick<
    RasterSurface,
    | "save"
    | "restore"
    | "concat"
    | "clipRect"
    | "clipRoundedRect"
    | "fillRect"
    | "strokeRect"
    | "drawLine"
    | "fillRoundedRect"
    | "strokeRoundedRect"
    | "drawPath"
    | "drawBoxShadow"
    | "flush"
  >
> {
  drawGlyphRun(run: VectorGlyphRun): void;
  drawImageSource(
    source: string,
    rect: GraphicsRect,
    fit: "fill" | "contain" | "cover",
  ): void;
}

export type VectorTargetRenderer = (
  beginTarget: (id: string, width: number, height: number) => VectorSurface,
) => void;

/**
 * Host-owned graphics backend injected into a Canvas Surface.
 *
 * A provider owns a controlled append-only font domain whose `fontRevision`
 * increments monotonically when additional font chunks are registered.
 * Surfaces own and release every paragraph/raster resource they create through
 * it; disposing the provider is the final host-level cleanup boundary.
 */
export interface CanvasGraphicsProvider extends Disposable {
  /** Monotonically increasing revision of the provider's registered font domain. */
  readonly fontRevision: number;
  readonly disposed: boolean;

  /**
   * Atomically appends additional font assets (e.g. on-demand CJK chunks) to
   * the provider's controlled font domain and returns the incremented
   * `fontRevision`. Failed registration leaves the existing domain untouched.
   */
  appendFonts?(fonts: readonly FontAssetInput[]): number;
  createParagraph(input: ParagraphInput): ParagraphArtifact;
  createRasterSurface(
    canvas: RasterCanvas,
    width: number,
    height: number,
  ): RasterSurface;
  dispose(): void;
}

export interface FontStyleDescriptor {
  readonly weight?: number;
  readonly width?: FontWidthSpec;
  readonly slant?: FontSlantSpec;
}

export interface FontAssetInput {
  /** Stable application identity, independent of the family alias. */
  readonly id: string;
  /** Alias referenced by TextStyleSpec.fontFamilies. */
  readonly family: string;
  readonly bytes: ArrayBuffer | Uint8Array;
  readonly style?: FontStyleDescriptor;
}
