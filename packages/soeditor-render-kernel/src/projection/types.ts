import type { InlineCaretPartPolicy } from "../shared/inline-caret.js";
import type { CanvasSourceKey } from "../shared/source-key.js";

export type { CanvasSourceKey } from "../shared/source-key.js";

/** Opaque command identity retained in pure projection DTOs. */
export interface CanvasCommandToken<_TPayload = unknown> {
  readonly type?: string;
}

import type {
  CanvasBlockParagraphStyle,
  CanvasBoxStyle,
  CanvasChromeStyle,
  CanvasGlyphStyle,
  CanvasPaint,
  CanvasStroke,
  CanvasTextStyle,
  CanvasTransientTextStyle,
} from "../style/types.js";

export type {
  CanvasBlockParagraphStyle,
  CanvasBoxBorderSides,
  CanvasBoxEdges,
  CanvasBoxShadow,
  CanvasBoxStyle,
  CanvasChromeStyle,
  CanvasCornerRadii,
  CanvasFontFeature,
  CanvasFontVariation,
  CanvasFontWidth,
  CanvasGlyphStyle,
  CanvasGradientStop,
  CanvasLinearGradientPaint,
  CanvasPaint,
  CanvasPaintPoint,
  CanvasRasterAlignment,
  CanvasSolidPaint,
  CanvasStroke,
  CanvasStrokeLineStyle,
  CanvasTextDecorationLine,
  CanvasTextDecorationStyle,
  CanvasTextShadow,
  CanvasTextStyle,
  CanvasTransientTextStyle,
} from "../style/types.js";

export interface CanvasTextRun {
  readonly kind: "text";
  readonly key: CanvasSourceKey;
  readonly text: string;
  readonly format: number;
  readonly style: string;
  readonly paintStyle?: CanvasTextStyle;
  /** Optional paint-only chrome (e.g. multi-line horizontal marks) around this run. */
  readonly chromeStyle?: CanvasChromeStyle;
  readonly chromeGeometry?: CanvasInlineChromeGeometry;
  /** Read-only visual text around this exact source run. */
  readonly decorations?: CanvasInlineDecorations;
  /** Independent inline formatting context (e.g. subscript/superscript baseline shift). */
  readonly formattingContext?: CanvasInlineFormattingContext;
  /**
   * Hidden runs stay projected for source identity but take no layout, paint
   * or hits, like hidden atoms; the caret skips over their characters.
   */
  readonly visibility?: CanvasProjectionVisibility;
}

export interface CanvasLineBreak {
  readonly kind: "line-break";
  readonly key: CanvasSourceKey;
}

export type CanvasProjectionVisibility = "visible" | "hidden";
export type CanvasInlineChromeGeometry = "line-box" | "tight";

/** A source-preserving inline formatting context; omitted dimensions are auto. */
export interface CanvasInlineFormattingContext {
  readonly width?: number;
  readonly height?: number;
  readonly verticalAlign?: "baseline" | "super" | "sub";
}

/** Presentation framing shared by an inline owner and a block's real content. */
export interface CanvasInlineContentStyle {
  /** Style inherited by decorations and projected children alike. */
  readonly textStyle?: CanvasTextStyle;
  /**
   * Additional style inherited only by projected children (and an empty
   * decoration standing in for those children). This lets an adapter give an
   * editable value a visual boundary without styling its read-only adornments.
   */
  readonly contentTextStyle?: CanvasTextStyle;
  /**
   * Box chrome inherited only by projected children (and an empty decoration
   * standing in for those children). It never enters SkParagraph.
   */
  readonly contentPaintStyle?: CanvasChromeStyle;
  /**
   * Vertical range geometry for content paint/transient chrome. `line-box`
   * preserves selection-like full-line coverage; `tight` follows the
   * SkParagraph range box used by browser inline backgrounds.
   */
  readonly contentChromeGeometry?: CanvasInlineChromeGeometry;
  /** Paint-only pointer feedback for projected children/the empty value slot. */
  readonly contentTransientStyle?: CanvasTransientTextStyle;
  /** Share pointer feedback across this owner's decorations and descendants. */
  readonly transientScope?: "owner";
  /**
   * Resolve an ambiguous first/last glyph hit toward this inline's real
   * projected children. This only disambiguates a shared source seam; it does
   * not create source-free caret stops or change ordinary text hit behavior.
   */
  readonly contentCaret?: "prefer-inside";
  /** Navigate editable content directly, with surrounding boundaries owned by the Surface. */
  readonly contentNavigation?: "text";
  /** Composition replacement must stay within this source-backed owner. */
  readonly compositionScope?: "owner";
  readonly visibility?: CanvasProjectionVisibility;
  /**
   * Opt an inline projection owner into whole-node NodeSelection geometry.
   *
   * This does not change caret/source mapping or make the subtree atomic. It
   * only lets a current Lexical NodeSelection paint the complete projected
   * range, including source-free decorations.
   */
  readonly nodeSelection?: "whole";
  /**
   * Opt the inline owner into object-first navigation and pointer selection.
   *
   * The owner remains source-backed: real children keep their ordinary caret,
   * selection, IME and clipboard semantics. Surfaces only select the whole
   * owner when navigation enters its source-free shell. Pointer presses also
   * select it except at an explicitly declared owner-before/owner-after caret,
   * or when `pointerSelection: "content-nearest"` explicitly routes source-free
   * shell geometry back to real content.
   */
  readonly ownerSelection?: "whole";
  /**
   * Pointer-only selection policy. `content-nearest` keeps keyboard
   * owner-first traversal intact while mapping every source-free shell press
   * to the nearest real content edge.
   */
  readonly pointerSelection?: "content-nearest";
  /**
   * Source-free visual text around an editable subtree. Decorations never
   * become Lexical content; every glyph maps to an explicit source anchor.
   */
  readonly decorations?: CanvasInlineDecorations;
}

export interface CanvasInlineContainer extends CanvasInlineContentStyle {
  readonly kind: "inline";
  readonly key: CanvasSourceKey;
  readonly children: readonly CanvasInlineChild[];
  /** Keep this owner together in the outer paragraph while laying out real sources inside. */
  readonly formattingContext?: CanvasInlineFormattingContext;
}

export interface CanvasSourceAnchor {
  readonly key: CanvasSourceKey;
  readonly offset: number;
  readonly type: "text";
}

/**
 * A structural caret immediately outside one current Lexical node.
 *
 * Products use this for source-free adornments whose click must leave the
 * product-owned subtree before ordinary Lexical insertion runs. Core resolves
 * the live parent/index from `key`; adapters never snapshot a fragile parent
 * offset.
 */
export interface CanvasNodeBoundaryAnchor {
  readonly key: CanvasSourceKey;
  readonly type: "node-boundary";
  readonly edge: "before" | "after";
}

interface CanvasInlineDecorationBase {
  /** Stable within its owning inline projection. */
  readonly id: string;
  readonly text: string;
  /** Optional source-free visual; text remains its accessible fallback, never editable content. */
  readonly visual?: readonly CanvasAtomVisual[];
  readonly paintStyle?: CanvasTextStyle;
  /**
   * Paint-only chrome around this decoration's glyph run, attributed to the
   * inline projection owner and painted with the owner's chrome geometry.
   */
  readonly chromeStyle?: CanvasChromeStyle;
  /** Geometry of `chromeStyle`; defaults to the owner's chrome geometry. */
  readonly chromeGeometry?: CanvasInlineChromeGeometry;
  /** Optional product interaction owned by this source-free text fragment. */
  readonly interaction?: CanvasInteraction;
}

/**
 * Source-free inline visual text with explicit source and caret ownership.
 *
 * Node-boundary decorations must carry the complete Surface-neutral caret
 * policy. Text-anchor decorations already have one exact source caret and may
 * not declare a second edge policy.
 */
export type CanvasInlineDecoration =
  | Readonly<
      CanvasInlineDecorationBase & {
        readonly source: CanvasSourceAnchor;
        readonly caret?: never;
      }
    >
  | Readonly<
      CanvasInlineDecorationBase & {
        readonly source: CanvasNodeBoundaryAnchor;
        readonly caret: InlineCaretPartPolicy;
      }
    >;

export interface CanvasInlineDecorations {
  readonly before?: readonly CanvasInlineDecoration[];
  readonly after?: readonly CanvasInlineDecoration[];
  /** Painted between before/after only when the projected children are empty. */
  readonly empty?: readonly CanvasInlineDecoration[];
}

export interface CanvasBlock {
  readonly kind: "block";
  readonly key: CanvasSourceKey;
  readonly blockType: string;
  /** Glyph style inherited by the block's inline descendants. */
  readonly textStyle?: CanvasTextStyle;
  /** Per-block alignment/direction; Surface defaults fill omitted values. */
  readonly paragraphStyle?: CanvasBlockParagraphStyle;
  /** Layout-participating physical box owned only by this block. */
  readonly boxStyle?: CanvasBoxStyle;
  /** Explicit content-box dimensions in CSS px; omitted dimensions are auto. */
  readonly width?: number;
  readonly height?: number;
  /** Source-free framing around this block's real inline children. */
  readonly content?: CanvasInlineContentStyle;
  /**
   * Inline content must precede nested block content. Runtime projection
   * validation enforces that ordering because a block owns one inline row
   * followed by zero or more nested blocks.
   */
  readonly children: readonly CanvasBlockChild[];
  readonly leading?: CanvasMarker;
  /** Hidden blocks remain source-backed projections but consume no flow space. */
  readonly visibility?: CanvasProjectionVisibility;
}

/** Product-neutral block float placement enabling multi-line sibling text wrap. */
export interface CanvasBlockFloat {
  /** Logical side resolved against container direction (`start` → left in LTR, right in RTL). */
  readonly side: "start" | "end";
  /** Horizontal clearance in CSS px between the floated box and adjacent wrapped text. */
  readonly gap?: number;
}

export interface CanvasBlockContainer {
  /** A rectangular descendant-flow box; each physical fragment repeats its insets. */
  readonly boxStyle?: CanvasBoxStyle;
  readonly kind: "block-container";
  readonly width?: number;
  readonly widthFraction?: number;
  readonly alignment?: "start" | "center" | "end";
  readonly direction?: "ltr" | "rtl";
  /** Optional float placement allowing subsequent flow blocks to wrap alongside this container. */
  readonly float?: CanvasBlockFloat;
  readonly key: CanvasSourceKey;
  readonly blockType: string;
  readonly children: readonly CanvasBlockContainerChild[];
  /** Hides the complete structural subtree from layout, paint and hit-test. */
  readonly visibility?: CanvasProjectionVisibility;
}

/**
 * Product-neutral cell-range identity emitted by a block-grid hit/drag. The
 * owning extension remains responsible for translating it into Lexical
 * selection/update/command semantics.
 */
export interface CanvasBlockGridSelectionPayload {
  readonly gridKey: CanvasSourceKey;
  readonly anchorCellKey: CanvasSourceKey;
  readonly focusCellKey: CanvasSourceKey;
}

export type CanvasBlockGridControlAxis = "column" | "row";

/**
 * Product-owned write request emitted by one accepted block-grid control
 * gesture. Core owns only transient geometry and pointer state; the owning
 * extension must revalidate the grid topology before mutating Lexical state.
 */
export type CanvasBlockGridControlsPayload =
  | Readonly<{
      readonly kind: "append";
      readonly gridKey: CanvasSourceKey;
      readonly axis: CanvasBlockGridControlAxis;
    }>
  | Readonly<{
      readonly kind: "move";
      readonly gridKey: CanvasSourceKey;
      readonly axis: CanvasBlockGridControlAxis;
      /** Source identity captured by the accepted control segment. */
      readonly sourceCellKey: CanvasSourceKey;
      readonly fromIndex: number;
      readonly toIndex: number;
    }>;

/** Paint-only tokens shared by one block-grid controls presentation. */
export interface CanvasBlockGridControlsStyle {
  readonly railColor: string;
  readonly dividerColor: string;
  readonly hoverColor: string;
  readonly activeColor: string;
  readonly activeBorderColor: string;
  readonly dropTargetColor: string;
  readonly focusRingColor: string;
  readonly buttonBackgroundColor: string;
  readonly buttonBorderColor: string;
  readonly buttonForegroundColor: string;
}

/**
 * Product-neutral top/right track controls for one structural block grid.
 * All dimensions are logical source-space CSS pixels. The optional adapter
 * owns whether a specific grid topology permits durable reordering.
 */
export interface CanvasBlockGridControlsConfig {
  readonly command: CanvasCommandToken<CanvasBlockGridControlsPayload>;
  readonly railSize: number;
  readonly railGap: number;
  readonly addButtonSize: number;
  readonly dragThreshold: number;
  readonly reorder: boolean;
  readonly style: CanvasBlockGridControlsStyle;
}

export type CanvasBlockGridResizeAxis = "column" | "row";

/**
 * Product-owned write request emitted after one accepted Canvas resize
 * gesture. Core previews geometry without mutating EditorState and dispatches
 * this immutable payload once on pointerup.
 */
export interface CanvasBlockGridResizePayload {
  readonly gridKey: CanvasSourceKey;
  readonly axis: CanvasBlockGridResizeAxis;
  readonly trackIndex: number;
  readonly trackSizes: readonly number[];
}

export interface CanvasBlockGridResizeAxisConfig {
  readonly minimumSize: number;
  /**
   * Optional aggregate track constraint resolved from the current flow.
   *
   * `available-inline-size` is valid for columns only. Core keeps every other
   * column fixed and clamps the dragged column so the complete grid cannot
   * exceed the accepted flow/page inline size.
   */
  readonly maximumTotalSize?: "available-inline-size";
}

/** Product-neutral affordance metadata; persistence stays with the adapter. */
export interface CanvasBlockGridResizeConfig {
  readonly command: CanvasCommandToken<CanvasBlockGridResizePayload>;
  readonly columns?: CanvasBlockGridResizeAxisConfig;
  readonly rows?: CanvasBlockGridResizeAxisConfig;
  /** Logical source-space width around a track boundary. Defaults to 8. */
  readonly handleSize?: number;
}

/**
 * Product-neutral transient paint tokens for one structural block grid.
 *
 * These values affect only disposable Canvas interaction visuals. Selection
 * identity, resize persistence, and all document state remain owned by the
 * product adapter and Lexical commands.
 */
export interface CanvasBlockGridInteractionStyle {
  readonly selectionBackgroundColor?: string;
  readonly resizeGuideColor?: string;
}

/** One source-backed block-container placed inside a structural block grid. */
export interface CanvasBlockGridCell {
  /** Key of a descendant CanvasBlockContainer in the grid projection tree. */
  readonly key: CanvasSourceKey;
  readonly row: number;
  readonly column: number;
  readonly rowSpan?: number;
  readonly columnSpan?: number;
  readonly verticalAlign?: CanvasAtomVisualAlignment;
  /**
   * Glyph-only style inherited by real descendant paragraphs. Cell chrome
   * must not enter the SkParagraph fingerprint or be painted per paragraph.
   */
  readonly textStyle?: CanvasGlyphStyle;
  /** Paint-only cell surface and collapsed-border override. */
  readonly chromeStyle?: CanvasBlockGridCellChromeStyle;
  /** Optional descendant-flow fragmentation policy. Omission means avoid. */
  readonly fragmentation?: CanvasBlockGridCellFragmentation;
}

/** Grid-cell surface paint plus collapsed-border ownership override. */
export interface CanvasBlockGridCellChromeStyle extends Pick<
  CanvasChromeStyle,
  "background" | "borderRadius" | "boxShadows" | "opacity"
> {
  readonly collapsedBorderColor?: string;
  readonly collapsedBorderWidth?: number;
}

/**
 * Product-neutral policy for fragmenting one grid cell as an independent
 * descendant flow. Products declare policy only; Kernel consumes complete
 * SkParagraph lines and structural descendant units.
 */
export interface CanvasBlockGridCellFragmentation {
  readonly breakInside: "auto" | "avoid";
  readonly minimumStartUnits?: number;
  readonly minimumEndUnits?: number;
  /**
   * Paint ownership for continuation cut seams only. Real cell outer edges
   * remain owned by the grid's normal collapsed-border recipe.
   */
  readonly fragmentEdges?: Readonly<{
    readonly blockStart: "paint" | "suppress";
    readonly blockEnd: "paint" | "suppress";
  }>;
}

/**
 * Optional product-neutral column sizing applied only after the grid's real
 * available inline size is known.
 *
 * `columnWidths` remain the preferred track sizes. `fit-available` scales
 * those preferences to the available inline size while respecting one
 * per-track structural minimum. If the minimum total exceeds the available
 * size, the grid overflows rather than silently violating the minimum.
 */
export interface CanvasBlockGridColumnSizing {
  readonly mode: "fit-available";
  readonly minimumWidth: number;
}

/**
 * A block-level two-dimensional arrangement of real projected descendants.
 * Geometry is disposable Canvas state; every editable source remains owned by
 * the child block-container projection tree and Lexical EditorState.
 */
export interface CanvasBlockGrid {
  readonly kind: "block-grid";
  readonly key: CanvasSourceKey;
  readonly blockType: string;
  readonly children: readonly CanvasBlockContainerChild[];
  /** Preferred track sizes before optional available-inline fitting. */
  readonly columnWidths: readonly number[];
  readonly columnSizing?: CanvasBlockGridColumnSizing;
  /** Preserve tracks inside a Surface-owned horizontal viewport. */
  readonly inlineOverflow?: "scroll";
  /**
   * Inline placement of a grid narrower than its available inline size.
   * An overflowing grid always starts at the inline start edge.
   */
  readonly alignment?: "start" | "center" | "end";
  /** Minimum row heights. Child block layout may expand them. */
  readonly rowHeights: readonly number[];
  /** Product-owned row break policy, independent of header styling. */
  readonly rowFragmentation?: readonly Readonly<{
    readonly breakInside: "auto" | "avoid";
  }>[];
  /**
   * Complete leading rows repeated as replicas before body content resumes in
   * a later fragmentainer; they never advance a source continuation.
   */
  readonly continuationPrefixRows?: Readonly<{
    readonly startRow: number;
    readonly endRow: number;
  }>;
  readonly cells: readonly CanvasBlockGridCell[];
  readonly cellPadding?: number;
  readonly lineHeight?: number;
  readonly borderColor?: string;
  readonly borderWidth?: number;
  readonly selectionCommand?: CanvasCommandToken<CanvasBlockGridSelectionPayload>;
  readonly controls?: CanvasBlockGridControlsConfig;
  readonly resize?: CanvasBlockGridResizeConfig;
  readonly interactionStyle?: CanvasBlockGridInteractionStyle;
  /**
   * Logical rows that must start a new fragmentainer. Cells fragment as
   * independent flows; no other grid break position is declared.
   */
  readonly forcedBreakBeforeRows?: readonly number[];
}

export interface CanvasMarker {
  /** Plain-text fallback and the SkParagraph source for ordinary markers. */
  readonly text: string;
  readonly width?: number;
  readonly gap?: number;
  /**
   * Immutable glyph-only style for the marker paragraph.
   *
   * Ordinary bullet/number markers are shaped and painted exclusively by
   * SkParagraph. Paint-only chrome belongs to `visual`, not this style.
   */
  readonly textStyle?: CanvasGlyphStyle;
  /**
   * Optional product-neutral vector presentation.
   *
   * Ordinary bullet/number markers omit this field and keep using the marker
   * paragraph. A visual marker retains the same marker hit/source identity but
   * paints these generic primitives instead of introducing a product control
   * branch in Core.
   */
  readonly visual?: CanvasMarkerVisual;
  readonly interaction?: CanvasInteraction;
}

export interface CanvasCommandInteraction<TPayload = unknown> {
  readonly type: "dispatch-command";
  readonly command: CanvasCommandToken<TPayload>;
  readonly payload: TPayload;
  readonly targetKey: CanvasSourceKey;
  readonly targetType: string;
}

/** Client-viewport CSS pixels captured from the accepted pointer activation. */
export interface CanvasActivationPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * Runtime payload constructed by Core for a point-sensitive activation.
 *
 * The adapter-owned `context` remains immutable projection data. The client
 * point is supplied only when the accepted interaction is activated, so a
 * product popup never has to guess a viewport position from layout/source
 * coordinates or persist transient geometry in EditorState.
 */
export interface CanvasActivationCommandPayload<TContext = unknown> {
  readonly targetKey: CanvasSourceKey;
  readonly targetType: string;
  readonly point: CanvasActivationPoint;
  readonly context: TContext;
}

export interface CanvasActivationInteraction<TContext = unknown> {
  readonly type: "activate-command";
  readonly command: CanvasCommandToken<
    CanvasActivationCommandPayload<TContext>
  >;
  readonly context: TContext;
  readonly targetKey: CanvasSourceKey;
  readonly targetType: string;
}

export type CanvasInteraction =
  CanvasCommandInteraction | CanvasActivationInteraction;

export type CanvasAtomVisualAlignment = "start" | "center" | "end";

/**
 * Product-neutral inline-flow policy for an atomic visual.
 *
 * `inline` uses the atom's intrinsic width as an ordinary SkParagraph
 * placeholder. `break-text` reserves the complete paragraph inline size,
 * keeping surrounding text above/below while the visual is aligned inside
 * that reservation. This intentionally does not model CSS float/exclusion
 * shapes, which SkParagraph cannot express through one authoritative
 * paragraph artifact.
 */
export interface CanvasAtomFlowStyle {
  readonly textWrap: "inline" | "break-text";
  /** Logical inline alignment; start/end resolve against the owning paragraph direction. */
  readonly alignment?: CanvasAtomVisualAlignment;
  /**
   * Vertical placement in the owning SkParagraph line.
   *
   * `middle` preserves the historical geometric-centre behavior. A
   * `text-baseline` atom must expose exactly one text visual with
   * `baselineAnchor: true`; Core aligns other text visuals to its baseline and
   * centres non-text visuals on its first authoritative line rect. The
   * geometry comes from that SkParagraph artifact rather than a
   * product-authored number or the paragraph's leading-inclusive outer box.
   */
  readonly verticalAlignment?: "middle" | "text-baseline";
}

/** Durable atom dimensions requested after one accepted resize gesture. */
export interface CanvasAtomResizePayload {
  readonly guard?: string;
  readonly targetKey: CanvasSourceKey;
  readonly initialWidth: number;
  readonly initialHeight: number;
  readonly width: number;
  readonly height: number;
}

export type CanvasAtomResizeHandle =
  "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";

/**
 * Product-neutral directional resize affordances.
 *
 * The Surface owns pointer capture and paint-only preview. The product command owns
 * target validation and persists the final dimensions through Lexical.
 */
export interface CanvasAtomResizeConfig {
  readonly anchor?: "start" | "center" | "end";
  /** Opaque product state captured by the accepted projection and checked at commit. */
  readonly guard?: string;
  /** Selected-only controls do not activate on hover. */
  readonly activation?: "hover" | "selection";
  readonly command: CanvasCommandToken<CanvasAtomResizePayload>;
  readonly minimumWidth: number;
  readonly minimumHeight: number;
  readonly maximumWidth?: number;
  readonly maximumHeight?: number;
  readonly preserveAspectRatio?: boolean;
  /** Physical handles; omitted means a single southeast control. */
  readonly handles?: readonly CanvasAtomResizeHandle[];
  /** Logical source-space square size. */
  readonly handleSize?: number;
  /** Distance of handle centers inside the content boundary. */
  readonly handleInset?: number;
}

/** Paint-only atom resize tokens; never persisted by Core. */
export interface CanvasAtomInteractionStyle {
  readonly resizeOutlineColor?: string;
  readonly resizeHandleColor?: string;
}

export type CanvasDomOverlayEventMode = "isolated" | "pass-through";

/**
 * DOM-free request for an accepted atom rectangle to host native DOM content.
 *
 * `state` is cloned and deep-frozen with the same data-only rules as command
 * payloads. The registered renderer is resolved only by the Canvas Surface;
 * adapters never create DOM or measure it during projection/layout.
 */
export interface CanvasDomOverlayDescriptor<TState = unknown> {
  readonly rendererId: string;
  readonly state: TState;
  /**
   * `isolated` lets native media/form/iframe content own input without also
   * editing Canvas. `pass-through` makes the DOM subtree non-interactive so
   * the existing Canvas hit-test path remains authoritative.
   */
  readonly eventMode?: CanvasDomOverlayEventMode;
}

/**
 * One text segment inside an opaque atom visual. Width/height reserve stable
 * external layout geometry; omitted dimensions use SkParagraph intrinsic
 * geometry. Baseline alignment may position the internal paragraph outside
 * that declared box, but paragraph leading never enlarges fixed atom chrome.
 */
export interface CanvasAtomTextVisual {
  readonly kind: "text";
  readonly text: string;
  /**
   * Semantic/plain-text fallback when the painted glyph differs from the
   * document representation. An empty string is allowed for visual spacers.
   */
  readonly fallbackText?: string;
  readonly width?: number;
  readonly height?: number;
  readonly alignment?: CanvasAtomVisualAlignment;
  /** Authoritative SkParagraph baseline for a text-baseline atom. */
  readonly baselineAnchor?: true;
  /** Optional structural selection owned by this exact visual segment. */
  readonly selection?: CanvasNodeBoundaryAnchor;
  /** Optional command interaction owned by this exact visual segment. */
  readonly interaction?: CanvasInteraction;
  /**
   * Stable atom-local identity for grouped hover/pressed feedback. Segments
   * with the same id share transient interaction state.
   */
  readonly interactionId?: string;
  /** Stable part identity for focus, independent of whether mutation is enabled. */
  readonly focusId?: string;
  /** SkParagraph text-run style. */
  readonly textStyle?: CanvasTextStyle;
  /** Box chrome painted around this visual segment. */
  readonly paintStyle?: CanvasChromeStyle;
  readonly transientStyle?: CanvasTransientTextStyle;
}

/**
 * One browser-loadable image segment inside an opaque atom visual.
 *
 * `src` is a presentation resource locator, not a loaded DOM object. Core
 * owns disposable per-Surface loading/cache state, so adapters remain pure and
 * projection DTOs stay serializable snapshots.
 */
export interface CanvasAtomImageVisual {
  readonly kind: "image";
  readonly src: string;
  readonly alt: string;
  readonly width: number;
  readonly height: number;
  readonly fit?: "fill" | "contain" | "cover";
  /** Optional structural selection owned by this exact visual segment. */
  readonly selection?: CanvasNodeBoundaryAnchor;
  readonly interaction?: CanvasInteraction;
  readonly interactionId?: string;
  /** Stable part identity for focus, independent of whether mutation is enabled. */
  readonly focusId?: string;
  /** SkParagraph style used only by the image alt fallback. */
  readonly textStyle?: CanvasTextStyle;
  /** Box chrome painted around the image bounds. */
  readonly paintStyle?: CanvasChromeStyle;
  readonly transientStyle?: CanvasTransientTextStyle;
}

/**
 * One normalized command in a vector path.
 *
 * Coordinates are relative to the vector visual bounds: `(0, 0)` is the
 * top-left corner and `(1, 1)` is the bottom-right corner. Stroke widths stay
 * in logical Canvas pixels so control chrome remains stable across sizes.
 */
export type CanvasVectorPathCommand =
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
      readonly kind: "quadratic-curve-to";
      readonly controlX: number;
      readonly controlY: number;
      readonly x: number;
      readonly y: number;
    }>
  | Readonly<{
      readonly kind: "cubic-curve-to";
      readonly control1X: number;
      readonly control1Y: number;
      readonly control2X: number;
      readonly control2Y: number;
      readonly x: number;
      readonly y: number;
    }>
  | Readonly<{ readonly kind: "close" }>;

export interface CanvasVectorPathPrimitive {
  readonly kind: "path";
  readonly commands: readonly CanvasVectorPathCommand[];
  readonly fill?: CanvasPaint;
  readonly stroke?: CanvasStroke;
  readonly opacity?: number;
}

export interface CanvasVectorEllipsePrimitive {
  readonly kind: "ellipse";
  /** Normalized bounds relative to the owning vector visual. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly fill?: CanvasPaint;
  readonly stroke?: CanvasStroke;
  readonly opacity?: number;
}

export type CanvasVectorPrimitive =
  CanvasVectorPathPrimitive | CanvasVectorEllipsePrimitive;

/**
 * Fixed-size, source-free vector presentation for one atomic Lexical source.
 *
 * This is intentionally a small display-list vocabulary rather than SVG/DOM.
 * Product adapters own semantics and compose generic primitives for controls,
 * icons or other non-text visuals.
 */
export interface CanvasAtomVectorVisual {
  readonly kind: "vector";
  readonly fallbackText: string;
  readonly width: number;
  readonly height: number;
  readonly primitives: readonly CanvasVectorPrimitive[];
  /** Optional structural selection owned by this exact visual segment. */
  readonly selection?: CanvasNodeBoundaryAnchor;
  readonly interaction?: CanvasInteraction;
  readonly interactionId?: string;
  /** Stable part identity for focus, independent of whether mutation is enabled. */
  readonly focusId?: string;
  /** Box chrome painted around the vector bounds. */
  readonly paintStyle?: CanvasChromeStyle;
  readonly transientStyle?: CanvasTransientTextStyle;
}

/** Fixed vector presentation reusable by markers without atom-part semantics. */
export type CanvasMarkerVisual = Omit<
  CanvasAtomVectorVisual,
  "interaction" | "interactionId" | "focusId"
>;

/**
 * One source-free text cell inside an opaque grid visual.
 *
 * Coordinates are zero-based logical tracks. Spans affect only disposable
 * Canvas geometry; the owning product node remains the sole persisted source.
 */
export interface CanvasAtomGridCellVisual {
  readonly row: number;
  readonly column: number;
  readonly rowSpan?: number;
  readonly columnSpan?: number;
  readonly text: string;
  readonly verticalAlign?: CanvasAtomVisualAlignment;
  /** SkParagraph text-run style for the cell label. */
  readonly textStyle?: CanvasTextStyle;
  /** Box chrome painted around the cell bounds. */
  readonly paintStyle?: CanvasChromeStyle;
  /** Override the grid's collapsed border color for this cell. */
  readonly collapsedBorderColor?: string;
}

/**
 * A bounded, read-only grid segment inside one opaque atom.
 *
 * This is a presentation primitive rather than a document/table model:
 * adapters snapshot column/row geometry and cell labels from their own source
 * subtree, while Core only measures, paints, and hit-tests the resulting atom.
 */
export interface CanvasAtomGridVisual {
  readonly kind: "grid";
  /**
   * Grid dimensions are always derived from tracks and wrapped cell content.
   * These impossible fields preserve safe shared geometry reads across the
   * CanvasAtomVisual union without advertising a grid size override.
   */
  readonly width?: never;
  readonly height?: never;
  /** Single-line plain-text fallback for clipboard/selection geometry. */
  readonly fallbackText: string;
  readonly columnWidths: readonly number[];
  /** Minimum row heights. SkParagraph cell content may expand them. */
  readonly rowHeights: readonly number[];
  readonly cells: readonly CanvasAtomGridCellVisual[];
  /** Optional structural selection owned by this exact visual segment. */
  readonly selection?: CanvasNodeBoundaryAnchor;
  readonly interaction?: CanvasInteraction;
  readonly interactionId?: string;
  /** Stable part identity for focus, independent of whether mutation is enabled. */
  readonly focusId?: string;
  readonly cellPadding?: number;
  readonly lineHeight?: number;
  /** Collapsed border painted once along every occupied cell edge. */
  readonly borderColor?: string;
  /** Base SkParagraph text-run style inherited by every cell. */
  readonly textStyle?: CanvasTextStyle;
  /** Box chrome painted around the complete grid bounds. */
  readonly paintStyle?: CanvasChromeStyle;
  readonly transientStyle?: CanvasTransientTextStyle;
}

export type CanvasAtomVisual =
  | CanvasAtomTextVisual
  | CanvasAtomImageVisual
  | CanvasAtomVectorVisual
  | CanvasAtomGridVisual;

export interface CanvasAtom {
  readonly kind: "atom";
  /** A single scalable non-text visual, sized against its containing inline space. */
  readonly relativeSize?: {
    readonly widthFraction: number;
    readonly aspectRatio: number;
    readonly maximumWidthFraction?: number;
  };
  readonly key: CanvasSourceKey;
  /** Hidden atoms remain projected but do not participate in layout or hits. */
  readonly visibility?: CanvasProjectionVisibility;
  /** Source-free shell around the indivisible control content. */
  readonly decorations?: CanvasInlineDecorations;
  /** Groups the shell and control without changing the control's source ownership. */
  readonly formattingContext?: CanvasInlineFormattingContext;
  /**
   * Plain-text fallback/source representation. Omit when `visual` is present;
   * Core derives the fallback from text, image alt, and grid fallback text.
   */
  readonly text?: string;
  readonly width?: number;
  /**
   * External block size of the owning SkParagraph placeholder.
   *
   * A visual atom may use this single structural height instead of repeating
   * the same height on every segment. Core centres the intrinsic visual inside
   * this box and applies that exact offset to the text-baseline placeholder,
   * paint origin, hit region, and source geometry. Internal SkParagraph
   * leading may overflow the box, but never enlarges it.
   */
  readonly height?: number;
  /** SkParagraph text-run style inherited by plain and visual text content. */
  readonly textStyle?: CanvasTextStyle;
  /** Box chrome painted around the complete atom bounds. */
  readonly paintStyle?: CanvasChromeStyle;
  readonly transientStyle?: CanvasTransientTextStyle;
  /** Share pointer feedback across the complete atom and its decorations. */
  readonly transientScope?: "owner";
  /** Inline-flow reservation and alignment; defaults to ordinary inline. */
  readonly flowStyle?: CanvasAtomFlowStyle;
  /**
   * Ordered, non-editable atom presentation. It changes only disposable
   * layout/paint output. Segments can route a hit to an explicit structural
   * node boundary, but never create independently selectable document sources.
   */
  readonly visual?: readonly CanvasAtomVisual[];
  /** Select this atom as one object before document navigation crosses it. */
  readonly ownerSelection?: "whole";
  readonly interaction?: CanvasInteraction;
  /** Optional product-owned durable resize command. */
  readonly resize?: CanvasAtomResizeConfig;
  readonly interactionStyle?: CanvasAtomInteractionStyle;
  /** Native DOM content positioned exclusively from accepted atom geometry. */
  readonly domOverlay?: CanvasDomOverlayDescriptor;
}

export interface CanvasUnsupportedNode {
  readonly kind: "unsupported";
  readonly key: CanvasSourceKey;
  readonly nodeType: string;
  readonly message: string;
}

export type CanvasInlineChild =
  | CanvasTextRun
  | CanvasLineBreak
  | CanvasInlineContainer
  | CanvasAtom
  | CanvasUnsupportedNode;

export type CanvasBlockContainerChild =
  CanvasBlock | CanvasBlockContainer | CanvasBlockGrid | CanvasAtom;

export type CanvasBlockChild = CanvasInlineChild | CanvasBlockContainerChild;

export type CanvasProjectionNode =
  | CanvasTextRun
  | CanvasLineBreak
  | CanvasInlineContainer
  | CanvasBlock
  | CanvasBlockContainer
  | CanvasBlockGrid
  | CanvasAtom
  | CanvasUnsupportedNode;

/**
 * Executable adapter capability contract.
 *
 * Text editing and IME support are one capability: Core derives IME support
 * from this mode instead of accepting redundant declarations. `children`
 * declares no capability for its owner and delegates aggregation to recursively
 * projected descendants.
 */
export type CanvasNodeEditingMode = "text" | "atomic" | "children" | "readonly";

export interface CanvasProjectionCapabilities {
  readonly editing: "editable" | "partial" | "readonly";
  readonly ime: "text" | "partial" | "unsupported";
  readonly readonlyNodeTypes: readonly string[];
  readonly imeUnsupportedNodeTypes: readonly string[];
}

/**
 * A read-only Lexical node to Canvas projection adapter.
 *
 * `project` must be deterministic from the invocation node, its owned subtree,
 * ancestors inside the independently projected flow unit, and the adapter's
 * immutable registered configuration. It must not derive output from the flow
 * root outside that unit, sibling units, or document-global mutable state: Core
 * incrementally reuses an unchanged unit without invoking its adapters.
 * Cross-unit presentation belongs to a document composer, not a hidden
 * projection dependency.
 */
