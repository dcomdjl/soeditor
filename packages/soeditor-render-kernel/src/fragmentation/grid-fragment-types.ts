import type { BlockLayout } from "../layout/types.js";
import type { LayoutRect } from "../shared/geometry.js";

/** A source address, never a copy of a cell's text or measured geometry. */
export interface GridCellContinuation {
  readonly key: string;
  readonly blockIndex: number;
  readonly lineIndex: number;
  readonly started: boolean;
  readonly nested?: GridContinuation;
}

/** All parallel subflows participate in continuation identity. */
export interface GridContinuation {
  readonly sourceKey: string;
  /** Identity of the exact measured source object this cursor addresses. */
  readonly sourceRevision: string;
  readonly rowIndex: number;
  readonly rowMinimumRemaining: number;
  readonly cells: readonly GridCellContinuation[];
}

/** A measured source unit and its single physical occurrence. */
export interface GridSourceOccurrence {
  readonly sourceBlock: BlockLayout;
  readonly fragmentBlock: BlockLayout;
  readonly sourceBlockKey: string;
  readonly sourceRect: LayoutRect;
  readonly fragmentRect: LayoutRect;
  readonly sourceLineIndex?: number;
  readonly fragmentLineIndex?: number;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly role: "canonical" | "replica";
}

export interface GridFragmentDiagnostic {
  readonly code:
    | "GRID_AVOID_RELAXED"
    | "GRID_ATOM_OVERFLOW"
    | "GRID_HEADER_NO_BODY_SPACE"
    | "GRID_HEADER_SPAN_CONFLICT"
    | "GRID_MINIMUM_UNITS_CONSTRAINT"
    | "GRID_NO_PROGRESS";
  readonly ownerKey: string;
  readonly message: string;
}

export interface GridFragmentRequest {
  readonly block: BlockLayout;
  readonly availableBlockSize: number;
  /** Full capacity available to this grid, after any ancestor prefix/insets. */
  readonly fullBlockSize: number;
  /**
   * Full capacity for one indivisible unit when it exceeds fullBlockSize only
   * because of an ancestor's repeated prefix, which yields to such a unit.
   */
  readonly unitFullBlockSize?: number;
  readonly continuation?: GridContinuation;
  /** Cell-local forced boundaries follow the final line of these sources. */
  readonly forcedBreakSourceKeys?: ReadonlySet<string>;
  /** An empty fragmentainer may admit one genuinely oversized source unit. */
  readonly forceProgress?: boolean;
}

export interface GridFragmentResult {
  readonly block?: BlockLayout;
  readonly usedBlockSize: number;
  readonly next?: GridContinuation;
  readonly occurrences: readonly GridSourceOccurrence[];
  readonly diagnostics: readonly GridFragmentDiagnostic[];
  readonly complete: boolean;
  readonly madeProgress: boolean;
  /** Smallest capacity that would admit the next unit when nothing was placed. */
  readonly deferredBlockSize?: number;
  readonly forcedBreak?: boolean;
  /** A declared boundary between this grid's rows ends its outer fragmentainer. */
  readonly outerForcedBreak?: boolean;
}
