import type { CanvasProjectionDiagnostic } from "../projection/document-projection.js";
import type { LayoutRect } from "../shared/geometry.js";
import type {
  BlockGridIntrinsicSource,
  BlockGridLayoutOptions,
} from "./block-grid-layout.js";
import type { InlineCaretPartPolicy } from "../shared/inline-caret.js";
import type { InlineCaretStopAddress } from "../shared/inline-caret-stops.js";
import type {
  ParagraphArtifactBuildContext,
  ParagraphStyleSpec,
  TextStyleSpec,
} from "../graphics/types.js";
import type {
  CanvasCommandToken,
  CanvasBoxBorderSides,
  CanvasBoxEdges,
  CanvasBoxShadow,
  CanvasCornerRadii,
  CanvasPaint,
} from "../projection/types.js";
import type {
  CanvasAtomVisual,
  CanvasAtomFlowStyle,
  CanvasAtomInteractionStyle,
  CanvasAtomResizeConfig,
  CanvasDomOverlayDescriptor,
  CanvasBlockGrid,
  CanvasBlockGridCell,
  CanvasBlockGridControlsConfig,
  CanvasBlockGridInteractionStyle,
  CanvasBlockGridResizeConfig,
  CanvasBlockGridSelectionPayload,
  CanvasChromeStyle,
  CanvasGlyphStyle,
  CanvasInteraction,
  CanvasInlineChromeGeometry,
  CanvasMarkerVisual,
  CanvasProjectionCapabilities,
  CanvasTextStyle,
  CanvasTransientTextStyle,
} from "../projection/types.js";
import type { AtomVisualIntrinsicLayout } from "./atom-visual-intrinsic-layout.js";
import type { ParagraphLayoutResource } from "./paragraph-resource.js";
import type {
  ParagraphIntrinsicLayout,
  ParagraphIntrinsicProvider,
} from "./paragraph-intrinsic-layout.js";
import type { ResolvedParagraphTypography } from "./typography-types.js";

export type { ParagraphLayoutResource } from "./paragraph-resource.js";
export type { ResolvedParagraphTypography } from "./typography-types.js";

export interface BlockSourceRange {
  readonly key: string;
  readonly type: "text" | "element";
  /** Visual UTF-16 offsets in BlockLayout.text. */
  readonly start: number;
  readonly end: number;
  /** Innermost independent paragraph owning this source occurrence. */
  readonly formattingContextKey?: string;
  /**
   * Explicit source-local offsets. An anchor or node-boundary range has equal
   * sourceStart/sourceEnd while occupying visual text.
   */
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly mapping: "identity" | "anchor" | "node-boundary";
  /** Structural edge when mapping is `node-boundary`. */
  readonly boundaryEdge?: "before" | "after";
}

/** Explicit caret policy for one source-free inline decoration visual range. */
export interface BlockInlineDecorationCaretRun {
  /** Inline projection owner; namespaces `partId` and owns real content. */
  readonly ownerKey: string;
  /** Node-boundary source target; may be the owner or an attached ancestor. */
  readonly boundaryKey: string;
  /** Stable product part identity retained from CanvasInlineDecoration.id. */
  readonly partId: string;
  readonly start: number;
  readonly end: number;
  readonly caret: InlineCaretPartPolicy;
  readonly interaction?: CanvasInteraction;
}

/**
 * Canvas-local exact address for one resolved source-free inline caret stop.
 * It never enters EditorState and is valid only against the current layout.
 */
export type CanvasInlineCaretStop = InlineCaretStopAddress;

export interface BlockTextRun {
  readonly key: string;
  readonly start: number;
  readonly end: number;
  readonly formattingContextKey?: string;
  /** Real inline declarations, ordered outer-to-inner for one-way resolving. */
  readonly textStyleLayers?: readonly CanvasTextStyle[];
  /** Paint-only box chrome; excluded from paragraph resource fingerprints. */
  readonly chromeStyle?: CanvasChromeStyle;
  /** Inline/block projection owner that contributed the paint-only chrome. */
  readonly chromeOwnerKey?: string;
  readonly chromeGeometry?: CanvasInlineChromeGeometry;
  readonly transientKey?: string;
  readonly transientStyle?: CanvasTransientTextStyle;
}

/** Visual range owned by one inline Lexical node for NodeSelection paint. */
export interface BlockNodeSelectionRun {
  readonly key: string;
  readonly start: number;
  readonly end: number;
  /** Real source-backed content inside the complete decorated owner range. */
  readonly contentStart?: number;
  readonly contentEnd?: number;
  readonly contentNavigation?: "text";
  readonly compositionScope?: "owner";
  /** An explicit NodeSelection of this owner is a whole-owner selection. */
  readonly nodeSelection?: "whole";
  /** Object-first navigation; pointer may be overridden by pointerSelection. */
  readonly ownerSelection?: "whole";
  /** Pointer shell presses resolve to the nearest real content boundary. */
  readonly pointerSelection?: "content-nearest";
}

/** Inline owner bounds whose Arrow keys use `contentNavigation: "text"`. */
export interface BlockInlineContentNavigationRun {
  readonly key: string;
  readonly start: number;
  readonly end: number;
  /** Real source-backed content inside the decorated owner range. */
  readonly contentStart: number;
  readonly contentEnd: number;
}

/** Registered inline owner bounds used only for product-neutral blank hits. */
export interface BlockInlineOwnerRun {
  readonly key: string;
  readonly start: number;
  readonly end: number;
}

/** One inline owner whose real children win ambiguous first/last glyph seams. */
/**
 * Real projected content of one decorated inline owner. Its presence makes
 * the owner's content-first/content-last caret actions addressable; only
 * `preference: "inside"` additionally lets content win ambiguous seams.
 */
export interface BlockInlineContentCaretRun {
  readonly key: string;
  readonly start: number;
  readonly end: number;
  readonly preference?: "inside";
}

/** A real source range laid out independently inside its outer paragraph. */
export interface BlockInlineFormattingRun {
  readonly key: string;
  readonly start: number;
  readonly end: number;
  readonly width?: number;
  readonly height?: number;
  readonly verticalAlign?: "baseline" | "super" | "sub";
  readonly parentKey?: string;
}

/**
 * Canonical paragraph-wide typography compiled before shaping.
 *
 * Block/container declarations are applied to this base exactly once. Inline
 * runs therefore represent only real local overrides, and formal/draft layout
 * can reuse the same immutable typography owner without reconstructing it from
 * projection declarations.
 */
export interface BlockAtomRun {
  readonly key: string;
  /** Paint-only adornment. Its source is exclusively described by the anchored source range. */
  readonly sourceFree?: true;
  readonly start: number;
  readonly end: number;
  readonly width?: number;
  readonly height?: number;
  readonly textStyle?: CanvasTextStyle;
  readonly paintStyle?: CanvasChromeStyle;
  readonly transientKey?: string;
  readonly transientScope?: "owner";
  readonly transientStyle?: CanvasTransientTextStyle;
  readonly flowStyle?: CanvasAtomFlowStyle;
  /** Resolved owning paragraph direction used by logical start/end alignment. */
  readonly flowDirection?: "ltr" | "rtl";
  readonly visual?: readonly CanvasAtomVisual[];
  readonly ownerSelection?: "whole";
  /** Disposable SkParagraph-backed visual geometry derived before the owner. */
  readonly visualLayout: AtomVisualIntrinsicLayout;
  readonly relativeSize?: {
    readonly widthFraction: number;
    readonly aspectRatio: number;
    readonly maximumWidthFraction?: number;
  };
  readonly interaction?: CanvasInteraction;
  readonly resize?: CanvasAtomResizeConfig;
  readonly interactionStyle?: CanvasAtomInteractionStyle;
  readonly domOverlay?: CanvasDomOverlayDescriptor;
}

export interface BlockAtomLayout extends BlockAtomRun {
  readonly rect: LayoutRect;
  /** Flow/document-space origin of visualLayout's atom-local coordinates. */
  readonly visualOrigin: Readonly<{
    readonly x: number;
    readonly y: number;
  }>;
}

/** Structural container ancestry retained for future node-owned layout scopes. */
export interface FlowContainerAddress {
  readonly key: string;
  readonly type: string;
}

export interface BlockMarkerLayout {
  readonly text: string;
  readonly textStyle?: CanvasGlyphStyle;
  readonly rect: LayoutRect;
  readonly paragraph: ParagraphIntrinsicLayout;
  readonly paragraphOrigin: Readonly<{
    readonly x: number;
    readonly y: number;
  }>;
  readonly paragraphResource: ParagraphLayoutResource;
  readonly visual?: CanvasMarkerVisual;
  readonly interaction?: CanvasInteraction;
}

/**
 * Paint-only ownership for one fragment of an original structural box.
 * `sourceRect` remains the sole radius/shadow/background owner;
 * `fragmentRect` is the mandatory clip and never introduces new padding.
 */
export interface FragmentedBoxPaintSlice {
  readonly sourceRect: LayoutRect;
  readonly fragmentRect: LayoutRect;
  /** Fragmentainer/source-slice clip; may retain source chrome overflow inline. */
  readonly clipRect: LayoutRect;
  readonly contentRect: LayoutRect;
  readonly blockStart: "source" | "paint" | "suppress";
  readonly blockEnd: "source" | "paint" | "suppress";
}

/** One cell-local editable flow positioned inside a structural block grid. */
export interface BlockGridCellLayout {
  readonly source: CanvasBlockGridCell;
  readonly rect: LayoutRect;
  readonly contentRect: LayoutRect;
  /** Absolute document-space blocks in Lexical/source order. */
  readonly blocks: readonly BlockLayout[];
  /** Present only when this layout is a clipped continuation instance. */
  readonly fragmentPaint?: FragmentedBoxPaintSlice;
  /** Source boundary retained when this physical cell fragment has no content. */
  readonly fragmentBoundary?: Readonly<{
    readonly block: BlockLayout;
    readonly offset: number;
    readonly affinity: CaretAffinity;
  }>;
}

/**
 * Disposable two-dimensional geometry owned by one outer flow block.
 *
 * The outer block remains the flow owner. Cell blocks retain the real TextNode
 * source ranges used by hit-test, caret, selection, and input.
 */
export interface BlockGridLayout {
  readonly width: number;
  /** Available inline viewport; content/track geometry remains unchanged. */
  readonly inlineViewportWidth?: number;
  readonly height: number;
  readonly columnOffsets: readonly number[];
  readonly rowOffsets: readonly number[];
  readonly minimumRowHeights?: readonly number[];
  readonly cellPadding?: number;
  readonly rowFragmentation?: CanvasBlockGrid["rowFragmentation"];
  readonly continuationPrefixRows?: CanvasBlockGrid["continuationPrefixRows"];
  readonly cells: readonly BlockGridCellLayout[];
  readonly borderColor?: string;
  readonly borderWidth?: number;
  readonly selectionCommand?: CanvasCommandToken<CanvasBlockGridSelectionPayload>;
  readonly controls?: CanvasBlockGridControlsConfig;
  readonly resize?: CanvasBlockGridResizeConfig;
  readonly interactionStyle?: CanvasBlockGridInteractionStyle;
  readonly forcedBreakBeforeRows?: CanvasBlockGrid["forcedBreakBeforeRows"];
}

/** Cell-local layout retained before the outer document stack assigns x/y. */
export interface UnpositionedBlockGridCellLayout {
  readonly source: CanvasBlockGridCell;
  readonly rect: LayoutRect;
  readonly contentRect: LayoutRect;
  readonly intrinsicBlocks: readonly UnpositionedBlock[];
  readonly blocks: readonly BlockLayout[];
}

/** Reusable grid source retained on the outer UnpositionedBlock. */
export interface UnpositionedBlockGridLayout {
  readonly width: number;
  readonly inlineViewportWidth?: number;
  /** Structural minimum used when this grid is nested inside another track. */
  readonly minimumInlineSize: number;
  readonly height: number;
  readonly columnWidths: readonly number[];
  readonly minimumRowHeights: readonly number[];
  readonly columnOffsets: readonly number[];
  readonly rowOffsets: readonly number[];
  readonly rowFragmentation?: CanvasBlockGrid["rowFragmentation"];
  readonly continuationPrefixRows?: CanvasBlockGrid["continuationPrefixRows"];
  readonly cells: readonly UnpositionedBlockGridCellLayout[];
  readonly cellPadding: number;
  readonly lineHeight: number;
  readonly borderColor?: string;
  readonly borderWidth?: number;
  readonly selectionCommand?: CanvasCommandToken<CanvasBlockGridSelectionPayload>;
  readonly controls?: CanvasBlockGridControlsConfig;
  readonly resize?: CanvasBlockGridResizeConfig;
  readonly interactionStyle?: CanvasBlockGridInteractionStyle;
  readonly forcedBreakBeforeRows?: CanvasBlockGrid["forcedBreakBeforeRows"];
  /** Original layout input, retained for {@link relayoutUnpositionedBlockGrid}. */
  readonly relayoutInput?: Readonly<{
    readonly source: BlockGridIntrinsicSource;
    readonly options: BlockGridLayoutOptions;
  }>;
}

/**
 * One visual line within a block.
 *
 * Offset contract (UTF-16 in concatenated block text):
 * - `[startOffset, endOffset)` — source range consumed (hard `\n` may sit in the tail)
 * - `[startOffset, displayEnd]` — caret/hit display range (`displayEnd === startOffset + text.length`)
 * - Soft-wrap seam: `displayEnd === next.startOffset` (no newline between lines)
 * - Hard break: `endOffset === displayEnd + 1` (typically) and `next.startOffset === endOffset`
 */
export interface BlockLine {
  readonly paragraphId: string;
  readonly fontRevision: number;
  readonly lineIndex: number;
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Absolute native SkParagraph line rect used by paint/input diagnostics. */
  readonly nativeRect: LayoutRect;
  /** Native metrics; structural flow owns x/y/width/height above. */
  readonly ascent: number;
  readonly descent: number;
  /** Absolute layout-local alphabetic baseline. */
  readonly baseline: number;
  readonly nativeAscent: number;
  readonly nativeDescent: number;
  /** Absolute layout-local native SkParagraph alphabetic baseline. */
  readonly nativeBaseline: number;
  readonly startOffset: number;
  /** Exclusive visible end in source text. */
  readonly displayEnd: number;
  readonly endExcludingWhitespace: number;
  /** Exclusive consumed end in source text, including a trailing hard break. */
  readonly endOffset: number;
  readonly hardBreak: boolean;
}

/** Fully resolved physical box values consumed by layout and paint. */
export interface ResolvedCanvasBlockBoxStyle {
  readonly margin: CanvasBoxEdges;
  readonly padding: CanvasBoxEdges;
  readonly border: CanvasBoxBorderSides;
  readonly background?: CanvasPaint;
  readonly borderRadius: number | CanvasCornerRadii;
  readonly boxShadows: readonly CanvasBoxShadow[];
  readonly opacity: number;
  readonly overflow: "visible" | "clip";
}

/**
 * Four-layer block geometry. Unpositioned blocks use block-local coordinates;
 * positioned blocks use flow-local coordinates.
 */
export interface BlockBoxGeometry {
  readonly style: ResolvedCanvasBlockBoxStyle;
  readonly marginBox: LayoutRect;
  readonly borderBox: LayoutRect;
  readonly paddingBox: LayoutRect;
  readonly contentBox: LayoutRect;
  /** Rectangular padding-box clip. Rounded clipping fails at projection. */
  readonly contentClip?: LayoutRect;
  /** Present only on a display-list-local fragmented clone. */
  readonly fragmentPaint?: FragmentedBoxPaintSlice;
}

export interface BlockLayout {
  readonly key: string;
  readonly type: string;
  readonly text: string;
  readonly paragraph?: ParagraphIntrinsicLayout;
  readonly paragraphOrigin?: Readonly<{
    readonly x: number;
    readonly y: number;
  }>;
  readonly paragraphResource?: ParagraphLayoutResource;
  readonly lines: readonly BlockLine[];
  /** Native editable line geometry, including lines inside formatting contexts. */
  readonly visualLines?: readonly BlockLine[];
  readonly box: BlockBoxGeometry;
  /** Lexical node keys that contributed text, in document order. */
  readonly textNodeKeys: readonly string[];
  /** UTF-16 ranges in block text for each text node (parallel to textNodeKeys). */
  readonly textNodeRanges: readonly {
    readonly start: number;
    readonly end: number;
  }[];
  readonly sourceRanges?: readonly BlockSourceRange[];
  readonly textRuns?: readonly BlockTextRun[];
  readonly inlineDecorationCaretRuns?: readonly BlockInlineDecorationCaretRun[];
  readonly inlineContentCaretRuns?: readonly BlockInlineContentCaretRun[];
  readonly inlineFormattingRuns?: readonly BlockInlineFormattingRun[];
  readonly nodeSelectionRuns?: readonly BlockNodeSelectionRun[];
  readonly inlineOwnerRuns?: readonly BlockInlineOwnerRun[];
  readonly inlineContentNavigationRuns?: readonly BlockInlineContentNavigationRun[];
  readonly atomRuns?: readonly BlockAtomLayout[];
  readonly indent?: number;
  readonly marker?: BlockMarkerLayout;
  /** Sequential descendant flow sharing the nested fragment engine, without grid interaction. */
  readonly structuralContainer?: true;
  /** Physical float placement resolved from container direction. */
  readonly float?: Readonly<{
    readonly side: "left" | "right";
    readonly gap: number;
  }>;
  /** Set when this block's paragraph was laid out around an active float exclusion. */
  readonly floatWrapped?: true;
  readonly grid?: BlockGridLayout;
  /** Incremental projection owner (a direct child of its declared flow root). */
  readonly flowUnitKey?: string;
  /** Container topology is retained instead of irreversibly flattened. */
  readonly containerPath?: readonly FlowContainerAddress[];
  /** Reusable block-local source before continuous Y positioning. */
  readonly intrinsic: UnpositionedBlock;
}

/** Block content before vertical stacking (lines without absolute x/y). */
export interface UnpositionedBlock {
  readonly key: string;
  readonly type: string;
  readonly text: string;
  readonly paragraph?: ParagraphIntrinsicLayout;
  readonly paragraphResource?: ParagraphLayoutResource;
  /** Paragraph-wide computed typography retained for IME draft relayout. */
  readonly paragraphTypography?: ResolvedParagraphTypography;
  /** Block-local four-layer box geometry. */
  readonly box: BlockBoxGeometry;
  /** Preserves an explicit block content height through paint-only draft relayout. */
  readonly explicitContentHeight?: number;
  readonly textNodeKeys: readonly string[];
  readonly textNodeRanges: readonly {
    readonly start: number;
    readonly end: number;
  }[];
  readonly sourceRanges?: readonly BlockSourceRange[];
  readonly textRuns?: readonly BlockTextRun[];
  readonly inlineDecorationCaretRuns?: readonly BlockInlineDecorationCaretRun[];
  readonly inlineContentCaretRuns?: readonly BlockInlineContentCaretRun[];
  readonly inlineFormattingRuns?: readonly BlockInlineFormattingRun[];
  readonly nodeSelectionRuns?: readonly BlockNodeSelectionRun[];
  readonly inlineOwnerRuns?: readonly BlockInlineOwnerRun[];
  readonly inlineContentNavigationRuns?: readonly BlockInlineContentNavigationRun[];
  readonly atomRuns?: readonly BlockAtomRun[];
  readonly indent?: number;
  readonly marker?: {
    readonly text: string;
    readonly textStyle?: CanvasGlyphStyle;
    readonly width: number;
    readonly gap: number;
    readonly paragraph: ParagraphIntrinsicLayout;
    readonly paragraphResource: ParagraphLayoutResource;
    readonly visual?: CanvasMarkerVisual;
    readonly interaction?: CanvasInteraction;
  };
  readonly structuralContainer?: true;
  readonly float?: Readonly<{
    readonly side: "left" | "right";
    readonly gap: number;
  }>;
  readonly grid?: UnpositionedBlockGridLayout;
  readonly flowUnitKey?: string;
  readonly containerPath?: readonly FlowContainerAddress[];
}

/**
 * Geometry shared by a flow-local artifact and scene-owned composed layouts.
 *
 * Coordinates are always local to the object that owns this geometry. Page,
 * target, viewport, and raster offsets must be represented by placement or
 * scene transforms instead of being written into these blocks.
 */
interface CanvasLayoutGeometry {
  /** Requested logical wrapping column, excluding document padding. */
  readonly contentWidth: number;
  /** Actual logical paint extent, including padding and overflow content. */
  readonly width: number;
  readonly height: number;
  readonly blocks: readonly BlockLayout[];
  /** Immutable lookup/prefix geometry for key and layout-local Y queries. */
  readonly blockIndex: BlockFlowIndex;
  readonly padding: number;
  readonly lineHeight: number;
  /** Resolved host-owned gap inserted only between adjacent stacked blocks. */
  readonly blockGap: number;
  readonly textStyle: TextStyleSpec;
  readonly paragraphStyle?: ParagraphStyleSpec;
  readonly capabilities?: CanvasProjectionCapabilities;
  readonly readonlyNodeKeys?: readonly string[];
  readonly imeUnsupportedNodeKeys?: readonly string[];
  readonly unsupportedNodes?: readonly CanvasProjectionDiagnostic[];
}

/**
 * Reusable layout owned by exactly one logical flow.
 *
 * Its origin is always (0, 0) in `flow-local` coordinates. Fragmentation may
 * slice it and a scene may place those slices many times, but neither operation
 * may translate this artifact into page, target, viewport, or raster space.
 */
export interface FlowLayoutArtifact extends CanvasLayoutGeometry {
  readonly coordinateSpace: "flow-local";
}

/**
 * Scene- or presentation-owned composed geometry.
 *
 * This remains a separate type because a virtual story layout may combine
 * several flow-local artifacts. It is never stored back into a flow artifact.
 */
export interface DocumentLayout extends CanvasLayoutGeometry {}

export interface BlockFlowIndexEntry {
  readonly key: string;
  readonly index: number;
  readonly top: number;
  readonly bottom: number;
}

/**
 * Default continuous-flow index. It contains only derived geometry and is not
 * a document model; custom layout scopes may consume intrinsic blocks through
 * their own arrangement without introducing page semantics into Core.
 */
export interface BlockFlowIndex {
  readonly entries: readonly BlockFlowIndexEntry[];
  readonly indexByKey: ReadonlyMap<string, number>;
  /** Indexes of floated blocks whose vertical extents may overlap following blocks. */
  readonly floatIndices?: readonly number[];
}

export interface LayoutOptions {
  readonly contentWidth: number;
  readonly padding: number;
  readonly lineHeight: number;
  readonly blockGap: number;
  readonly graphicsProvider: ParagraphIntrinsicProvider;
  readonly paragraphArtifacts: ParagraphArtifactBuildContext;
  readonly textStyle: TextStyleSpec;
  readonly paragraphStyle?: ParagraphStyleSpec;
}

/** Default block gap fraction used when a Surface host omits an explicit gap. */
export const DEFAULT_CANVAS_BLOCK_GAP_LINE_FRACTION = 0.35;

/**
 * Soft-wrap boundary affinity when an offset is both end of line N and start of N+1.
 * Downstream matches hit-test on the next line's origin (default for Lexical-only offsets).
 */
export type CaretAffinity = "upstream" | "downstream";
