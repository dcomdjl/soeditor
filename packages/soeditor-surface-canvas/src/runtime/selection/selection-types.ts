import type {
  CanvasInlineCaretStop,
  ParagraphFormattingContextAddress,
} from "@soeditor/render-kernel";

export interface BlockOffsetPoint {
  readonly blockKey: string;
  readonly offset: number;
  readonly formattingContext?: ParagraphFormattingContextAddress;
  /**
   * Read-only presentation caret anchored to one canonical Lexical boundary.
   * The visual offset is Surface geometry only and never becomes document text.
   */
  readonly presentationCaret?: CanvasInlineCaretStop;
}

export interface VisualSelection {
  readonly anchor: BlockOffsetPoint;
  readonly focus: BlockOffsetPoint;
  readonly collapsed: boolean;
}

/**
 * Exact accepted-state classification for Canvas input authority.
 *
 * A null visual mapping is not sufficient to identify a product-owned custom
 * selection: it also represents an invalid/unprojectable RangeSelection or
 * NodeSelection. Callers must distinguish those cases before mutating Lexical.
 */
export type CanvasSelectionMapping =
  | {
      readonly kind: "mapped-standard";
      readonly selectionType: "range" | "node";
      readonly visual: VisualSelection;
    }
  | { readonly kind: "custom" }
  | { readonly kind: "empty-root" }
  | { readonly kind: "unmapped-standard" }
  | { readonly kind: "none" };

export interface VisualSelectionSegment {
  readonly blockKey: string;
  readonly start: number;
  readonly end: number;
  /** True when the range crosses the structural separator after this block. */
  readonly includesBlockBreak: boolean;
}

export interface LexicalSelectionPointValue {
  readonly key: string;
  readonly offset: number;
  readonly type: "text" | "element";
}

export interface ResolvedInputSelectionPoints {
  readonly anchor: LexicalSelectionPointValue;
  readonly focus: LexicalSelectionPointValue;
}

export interface SelectionTypingAttributes {
  readonly format: number;
  readonly style: string;
}

/** Paint-only view of one scoped non-Range grid selection. */
export interface BlockGridSelectionView {
  readonly gridKey: string;
  readonly cellKeys: readonly string[];
}

/** Paint/hit-only focus identity for optional structural grid controls. */
export interface BlockGridControlsFocusView {
  readonly gridKey: string;
  readonly cellKey: string;
  readonly row: number;
  readonly column: number;
  readonly rowSpan: number;
  readonly columnSpan: number;
}
