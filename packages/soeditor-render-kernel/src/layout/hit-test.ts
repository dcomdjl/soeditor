import { pointInRect } from "../shared/geometry.js";
import type {
  BlockGridCellLayout,
  BlockLayout,
  CanvasInlineCaretStop,
  CaretAffinity,
  DocumentLayout,
  BlockInlineDecorationCaretRun,
} from "./types.js";
import type { BlockGridCellAddress, BlockGridCellPath } from "./block-tree.js";
import type { ParagraphFormattingContextAddress } from "./paragraph-intrinsic-layout.js";
import type {
  CanvasAtomResizeConfig,
  CanvasAtomResizeHandle,
  CanvasAtomResizePayload,
  CanvasBlockGridResizeAxis,
  CanvasBlockGridResizePayload,
  CanvasCommandToken,
  CanvasInteraction,
  CanvasNodeBoundaryAnchor,
} from "../projection/types.js";
import { blockIndexAtOrBeforeY } from "./flow-index.js";
import {
  hasInlineDecorationCaretRunAtOffset,
  resolveInlineDecorationCaretStop,
} from "./inline-decoration-caret.js";
import { atomVisualInteractionTransientKey } from "./atom-visual-intrinsic-layout.js";
import {
  resizeAffordancesAtPoint,
  type CanvasResizeAffordanceCandidate,
} from "./resize-affordance-index.js";
import {
  resolveInlineOwnerPointerIntent,
  type InlineCaretAction,
  INLINE_VALUE_EDGE_PART_ID,
} from "../shared/inline-caret.js";

export interface LayoutHit {
  readonly block: BlockLayout;
  readonly offset: number;
  /** Line that was hit by Y — drives soft-wrap affinity with caret. */
  readonly lineIndex: number;
  readonly affinity: CaretAffinity;
  readonly formattingContext?: ParagraphFormattingContextAddress;
  readonly region: "text" | "marker" | "atom";
  readonly interaction?: CanvasInteraction;
  /** Structural grid ancestry at the hit, outermost first. */
  readonly gridPath: BlockGridCellPath;
  /** Accepted, source-space track boundary metadata for a resize gesture. */
  readonly gridResize?: {
    readonly gridKey: string;
    readonly axis: CanvasBlockGridResizeAxis;
    readonly trackIndex: number;
    readonly trackSizes: readonly number[];
    readonly minimumSize: number;
    /** Resolved accepted-flow aggregate bound for this gesture. */
    readonly maximumTotalSize?: number;
    readonly command: CanvasCommandToken<CanvasBlockGridResizePayload>;
  };
  /** Accepted directional atom handle metadata for a resize gesture. */
  readonly atomResize?: {
    readonly handle: CanvasAtomResizeHandle;
    readonly targetKey: string;
    readonly initialWidth: number;
    readonly initialHeight: number;
    readonly config: CanvasAtomResizeConfig;
    readonly command: CanvasCommandToken<CanvasAtomResizePayload>;
  };
  /** Paint-only pointer state owner; never used as a document selection key. */
  readonly transientKey?: string;
  /** Exact canonical structural caret declared by a source-free visual segment. */
  readonly boundary?: CanvasNodeBoundaryAnchor;
  /** Exact part-local semantic address for one source-free inline caret stop. */
  readonly inlineCaret?: CanvasInlineCaretStop;
  /** Shared-reducer pointer action when it intentionally overrides the stop. */
  readonly inlineOwnerPointerAction?: InlineCaretAction;
  /** Source-free presentation explicitly opted out of visual caret placement. */
  readonly selectionBehavior?: "preserve";
  /** Whole-node owner selected by this hit before any content activation. */
  readonly ownerSelectionKey?: string;
}

const EMPTY_GRID_PATH: BlockGridCellPath = Object.freeze([]);

export function hitTestLayout(
  layout: DocumentLayout,
  x: number,
  y: number,
): LayoutHit | null {
  const blocks = layout.blocks;
  if (blocks.length === 0) {
    return null;
  }
  // Resize chrome may escape structural boxes. The accepted-layout index keeps
  // this priority pass sublinear without turning paint bounds into hit/source
  // ownership or recursively visiting every document block per pointer event.
  for (const candidate of resizeAffordancesAtPoint(layout, x, y)) {
    const resizeHit = hitTestResizeAffordance(
      candidate,
      x,
      y,
      layout.lineHeight,
      layout.contentWidth,
    );
    if (resizeHit !== null) {
      return resizeHit;
    }
  }
  // Floated containers share vertical bands with wrapped sibling blocks.
  // Check hit inside a float's box before resolving the underlying text flow.
  for (const floatIndex of layout.blockIndex.floatIndices ?? []) {
    const floatBlock = blocks[floatIndex]!;
    if (pointInRect(x, y, floatBlock.box.borderBox)) {
      return hitTestBlock(
        floatBlock,
        x,
        y,
        layout.lineHeight,
        layout.contentWidth,
      );
    }
  }
  const candidateIndex = blockIndexAtOrBeforeY(layout, y);
  if (candidateIndex < 0) {
    return blockEdgeHit(blocks[0]!, false, x, layout);
  }
  const block = blocks[candidateIndex]!;
  const next = blocks[candidateIndex + 1];
  const bottom = block.box.marginBox.y + block.box.marginBox.height;
  if (y >= bottom) {
    if (next !== undefined) {
      return y - bottom <= next.box.marginBox.y - y
        ? blockEdgeHit(block, true, x, layout)
        : blockEdgeHit(next, false, x, layout);
    }
    return blockEdgeHit(block, true, x, layout);
  }

  return hitTestBlock(block, x, y, layout.lineHeight, layout.contentWidth);
}

function hitTestBlock(
  block: BlockLayout,
  x: number,
  y: number,
  lineHeight: number,
  availableInlineSize: number,
): LayoutHit {
  const contentClip = block.box.contentClip;
  if (contentClip !== undefined && !pointInRect(x, y, contentClip)) {
    return blockBoundaryHit(block, y >= contentClip.y + contentClip.height / 2);
  }
  if (block.grid !== undefined) {
    return hitTestGridBlock(block, x, y, lineHeight, availableInlineSize);
  }

  const marker = block.marker;
  if (
    marker !== undefined &&
    x >= marker.rect.x &&
    x <= marker.rect.x + marker.rect.width &&
    y >= marker.rect.y &&
    y <= marker.rect.y + marker.rect.height
  ) {
    return {
      block,
      offset: 0,
      lineIndex: 0,
      affinity: "downstream",
      region: "marker",
      gridPath: EMPTY_GRID_PATH,
      ...(marker.interaction === undefined
        ? {}
        : { interaction: marker.interaction }),
      ...(marker.visual?.transientStyle === undefined ||
      marker.interaction === undefined
        ? {}
        : { transientKey: marker.interaction.targetKey }),
    };
  }
  for (const atom of block.atomRuns ?? []) {
    if (
      x >= atom.rect.x &&
      x <= atom.rect.x + atom.rect.width &&
      y >= atom.rect.y &&
      y <= atom.rect.y + atom.rect.height
    ) {
      const lineIndex = Math.max(
        0,
        block.lines.findIndex(
          (line) =>
            atom.start >= line.startOffset && atom.end <= line.displayEnd,
        ),
      );
      if (atom.sourceFree) {
        const before =
          atom.flowDirection === "rtl"
            ? x > atom.rect.x + atom.rect.width / 2
            : x <= atom.rect.x + atom.rect.width / 2;
        return {
          block,
          offset: before ? atom.start : atom.end,
          lineIndex,
          affinity: before ? "downstream" : "upstream",
          region: "text",
          gridPath: EMPTY_GRID_PATH,
        };
      }
      const boundaryPart = atom.visualLayout.parts.find((part) => {
        if (part.source.selection === undefined) {
          return false;
        }
        return pointInRect(
          x,
          y,
          Object.freeze({
            x: atom.visualOrigin.x + part.rect.x,
            y: atom.visualOrigin.y + part.rect.y,
            width: part.rect.width,
            height: part.rect.height,
          }),
        );
      });
      const boundary = boundaryPart?.source.selection;
      if (boundary !== undefined) {
        return {
          block,
          offset: boundary.edge === "before" ? atom.start : atom.end,
          lineIndex,
          affinity: boundary.edge === "before" ? "downstream" : "upstream",
          region: "atom",
          gridPath: EMPTY_GRID_PATH,
          boundary,
        };
      }
      const interactionPartIndex = atom.visualLayout.parts.findIndex(
        (part) =>
          part.source.interaction !== undefined &&
          pointInRect(
            x,
            y,
            Object.freeze({
              x: atom.visualOrigin.x + part.rect.x,
              y: atom.visualOrigin.y + part.rect.y,
              width: part.rect.width,
              height: part.rect.height,
            }),
          ),
      );
      const interactionPart = atom.visualLayout.parts[interactionPartIndex];
      const interaction =
        interactionPart?.source.interaction ?? atom.interaction;
      const pointerIntent = resolveInlineOwnerPointerIntent({
        content: "control",
        ...(atom.ownerSelection === undefined
          ? {}
          : { ownerSelection: atom.ownerSelection }),
        hit:
          interaction === undefined
            ? { kind: "shell", action: "preserve" }
            : { kind: "content" },
      });
      const logicalBefore =
        atom.flowDirection === "rtl"
          ? x > atom.rect.x + atom.rect.width / 2
          : x <= atom.rect.x + atom.rect.width / 2;
      return {
        block,
        offset: logicalBefore ? atom.start : atom.end,
        lineIndex,
        affinity: "downstream",
        region: "atom",
        gridPath: EMPTY_GRID_PATH,
        ...(pointerIntent.kind === "select-owner"
          ? { ownerSelectionKey: atom.key }
          : {}),
        ...(interaction === undefined ? {} : { interaction }),
        ...(atom.transientScope === "owner" && atom.transientKey !== undefined
          ? { transientKey: atom.transientKey }
          : interactionPart === undefined
            ? atom.transientKey === undefined
              ? atom.resize === undefined
                ? {}
                : { transientKey: atom.key }
              : { transientKey: atom.transientKey }
            : {
                transientKey: atomVisualInteractionTransientKey(
                  atom.key,
                  interactionPart,
                  interactionPartIndex,
                )!,
              }),
      };
    }
  }
  if (block.paragraph !== undefined && block.paragraphOrigin !== undefined) {
    const paragraphHit = block.paragraph.hitTest(
      x - block.paragraphOrigin.x,
      y - block.paragraphOrigin.y,
    );
    const offset = paragraphHit.sourceOffset;
    const lineIndex =
      block.paragraph.inlineContexts === undefined
        ? hitLineIndexAtY(block, y)
        : block.paragraph.caretRect(
            offset,
            paragraphHit.affinity,
            paragraphHit.formattingContext,
          ).lineIndex;
    const paragraphAffinity = affinityAtDecorationValueSeam(
      block,
      offset,
      affinityAtHitLineSeam(block, lineIndex, offset, paragraphHit.affinity),
      block.paragraphOrigin === undefined
        ? Number.NaN
        : x - block.paragraphOrigin.x,
    );
    const blankBoundary = resolveInlineOwnerBlankBoundary(block, x, y, offset);
    if (blankBoundary !== null) {
      return {
        block,
        offset: blankBoundary.offset,
        lineIndex,
        affinity: blankBoundary.affinity,
        region: "text",
        gridPath: EMPTY_GRID_PATH,
        boundary: blankBoundary.boundary,
      };
    }
    const transientKey = transientKeyForOffset(
      block,
      offset,
      paragraphHit.formattingContext,
    );
    const emptyContext =
      paragraphHit.formattingContext === undefined
        ? undefined
        : block.inlineFormattingRuns?.find(
            (run) =>
              run.key === paragraphHit.formattingContext!.key &&
              run.start === run.end,
          );
    const decorationHit =
      emptyContext !== undefined ||
      paragraphHit.formattingContext?.edge !== undefined
        ? undefined
        : resolveDecorationCaretForParagraphHit(
            block,
            offset,
            paragraphAffinity,
          );
    const resolvedOffset = decorationHit?.offset ?? offset;
    const affinity =
      decorationHit === undefined
        ? affinityForPreferredInlineContentEdge(
            block,
            offset,
            paragraphAffinity,
          )
        : decorationHit.affinity;
    return {
      block,
      offset: resolvedOffset,
      lineIndex,
      affinity,
      region: "text",
      gridPath: EMPTY_GRID_PATH,
      ...(paragraphHit.formattingContext === undefined
        ? {}
        : { formattingContext: paragraphHit.formattingContext }),
      ...(transientKey === undefined ? {} : { transientKey }),
      ...(decorationHit === undefined ? {} : decorationHit),
    };
  }
  // Below last line of block → end of block
  const lastIndex = block.lines.length - 1;
  return {
    block,
    offset: block.text.length,
    lineIndex: Math.max(0, lastIndex),
    affinity: "downstream",
    region: "text",
    gridPath: EMPTY_GRID_PATH,
  };
}

/**
 * Keep line whitespace outside an inline owner structural. SkParagraph
 * naturally clamps a far-left/right hit to the nearest glyph offset; without
 * this product-neutral receipt that clamped offset is indistinguishable from
 * a real decoration press and `content-nearest` would incorrectly pull the
 * caret back into the value. Match the native hit offset and owning line to
 * a real owner edge, independent of other fields or text in the paragraph.
 */
function resolveInlineOwnerBlankBoundary(
  block: BlockLayout,
  x: number,
  y: number,
  offset: number,
): Readonly<{
  readonly offset: number;
  readonly affinity: CaretAffinity;
  readonly boundary: CanvasNodeBoundaryAnchor;
}> | null {
  if (block.paragraph === undefined || block.paragraphOrigin === undefined) {
    return null;
  }
  const localX = x - block.paragraphOrigin.x;
  const localY = y - block.paragraphOrigin.y;
  const line = block.paragraph.lines.find(
    (candidate) =>
      localY >= candidate.rect.y &&
      localY <= candidate.rect.y + candidate.rect.height,
  );
  if (line === undefined) return null;
  const left = line.rect.x;
  const right = line.rect.x + line.rect.width;
  if (localX >= left && localX <= right) return null;
  let nearest: Readonly<{
    key: string;
    edge: "before" | "after";
    affinity: CaretAffinity;
    distance: number;
  }> | null = null;
  for (const owner of block.inlineOwnerRuns ?? []) {
    for (const edge of ["before", "after"] as const) {
      if (offset !== (edge === "before" ? owner.start : owner.end)) continue;
      const affinity = edge === "before" ? "downstream" : "upstream";
      const caret = block.paragraph.caretRect(offset, affinity);
      if (caret.lineIndex !== line.lineIndex) continue;
      const distance = Math.abs(localX - caret.rect.x);
      if (nearest === null || distance < nearest.distance)
        nearest = { key: owner.key, edge, affinity, distance };
    }
  }
  if (nearest === null) return null;
  return Object.freeze({
    offset,
    affinity: nearest.affinity,
    boundary: Object.freeze({
      key: nearest.key,
      type: "node-boundary" as const,
      edge: nearest.edge,
    }),
  });
}

function affinityForPreferredInlineContentEdge(
  block: BlockLayout,
  offset: number,
  affinity: CaretAffinity,
): CaretAffinity {
  if (
    affinity === "upstream" &&
    block.inlineContentCaretRuns?.some(
      (run) => run.preference === "inside" && run.start === offset,
    ) === true
  ) {
    return "downstream";
  }
  if (
    affinity === "downstream" &&
    block.inlineContentCaretRuns?.some(
      (run) => run.preference === "inside" && run.end === offset,
    ) === true
  ) {
    return "upstream";
  }
  return affinity;
}

/**
 * A decoration/value seam is one source offset shared by the outer glyph and
 * the value box beside it. SkParagraph reports the same offset for a press on
 * the glyph's inner half and on the value next to it, so the pointer's side of
 * the seam decides: inside the value the value's edge is hit, otherwise the
 * decoration (which is outside its owner) is hit.
 */
function affinityAtDecorationValueSeam(
  block: BlockLayout,
  offset: number,
  affinity: CaretAffinity,
  localX: number,
): CaretAffinity {
  const paragraph = block.paragraph;
  const runs = block.inlineDecorationCaretRuns;
  if (
    paragraph === undefined ||
    runs === undefined ||
    !Number.isFinite(localX)
  ) {
    return affinity;
  }
  // The value is the adapter's content decoration or the value edge; every
  // other decoration is an outer glyph.
  const isValue = (run: BlockInlineDecorationCaretRun) =>
    run.partId === "content" || run.partId === INLINE_VALUE_EDGE_PART_ID;
  const glyph = (run: BlockInlineDecorationCaretRun) => !isValue(run);
  const leadingGlyph = runs.some(
    (run) =>
      glyph(run) && run.end === offset && run.caret.end === "owner-before",
  );
  const trailingGlyph = runs.some(
    (run) =>
      glyph(run) && run.start === offset && run.caret.start === "owner-after",
  );
  const valueStarts = runs.some((run) => isValue(run) && run.start === offset);
  const valueEnds = runs.some((run) => isValue(run) && run.end === offset);
  if (leadingGlyph && valueStarts) {
    const seamX = paragraph.caretRect(offset, "downstream").rect.x;
    return localX > seamX ? "downstream" : "upstream";
  }
  if (trailingGlyph && valueEnds) {
    const seamX = paragraph.caretRect(offset, "upstream").rect.x;
    return localX < seamX ? "upstream" : "downstream";
  }
  return affinity;
}

function resolveDecorationCaretForParagraphHit(
  block: BlockLayout,
  offset: number,
  affinity: CaretAffinity,
):
  | Readonly<{
      readonly offset: number;
      readonly affinity: CaretAffinity;
      readonly boundary?: CanvasNodeBoundaryAnchor;
      readonly inlineCaret?: CanvasInlineCaretStop;
      readonly inlineOwnerPointerAction?: InlineCaretAction;
      readonly ownerSelectionKey?: string;
      readonly interaction?: CanvasInteraction;
      readonly selectionBehavior?: "preserve";
    }>
  | undefined {
  const resolved = resolveInlineDecorationCaretStop(block, offset, affinity);
  if (resolved === null) {
    if (hasInlineDecorationCaretRunAtOffset(block, offset, affinity)) {
      return Object.freeze({
        offset,
        affinity,
        selectionBehavior: "preserve" as const,
      });
    }
    return undefined;
  }
  const { stop } = resolved;
  const owner = block.nodeSelectionRuns?.find(
    (candidate) => candidate.key === stop.ownerKey,
  );
  const content = block.inlineContentCaretRuns?.find(
    (candidate) => candidate.key === stop.ownerKey,
  );
  const interaction = resolved.run.interaction;
  const pointerIntent = resolveInlineOwnerPointerIntent({
    content: content === undefined ? "control" : "editable",
    ...(owner?.ownerSelection === undefined
      ? {}
      : { ownerSelection: owner.ownerSelection }),
    ...(owner?.pointerSelection === undefined
      ? {}
      : { pointerSelection: owner.pointerSelection }),
    hit:
      interaction === undefined
        ? { kind: "shell", action: stop.action }
        : { kind: "content" },
  });
  if (pointerIntent.kind === "select-owner") {
    return Object.freeze({
      offset,
      affinity,
      inlineCaret: stop,
      ownerSelectionKey: stop.ownerKey,
      ...(interaction === undefined ? {} : { interaction }),
    });
  }
  if (pointerIntent.kind === "preserve" || pointerIntent.kind === "content") {
    return Object.freeze({
      offset,
      affinity,
      inlineCaret: stop,
      selectionBehavior: "preserve" as const,
    });
  }
  const action = pointerIntent.action;
  if (action === "owner-before" || action === "owner-after") {
    return Object.freeze({
      offset,
      affinity,
      inlineCaret: stop,
      ...(action === stop.action ? {} : { inlineOwnerPointerAction: action }),
    });
  }
  if (action === "presentation-before" || action === "presentation-after") {
    return Object.freeze({
      offset,
      affinity,
      inlineCaret: stop,
      ...(action === stop.action ? {} : { inlineOwnerPointerAction: action }),
    });
  }

  if (content === undefined) {
    // A declared content action without a real projected content owner must
    // fail closed rather than manufacture a source-free caret stop.
    return Object.freeze({
      offset,
      affinity,
      selectionBehavior: "preserve" as const,
    });
  }
  return Object.freeze({
    offset: action === "content-first" ? content.start : content.end,
    affinity:
      action === "content-first"
        ? ("downstream" as const)
        : ("upstream" as const),
    inlineCaret: stop,
    ...(action === stop.action ? {} : { inlineOwnerPointerAction: action }),
  });
}

function hitLineIndexAtY(block: BlockLayout, y: number): number {
  const lineIndex = block.lines.findIndex((line) => y < line.y + line.height);
  return lineIndex === -1 ? Math.max(0, block.lines.length - 1) : lineIndex;
}

function hitTestResizeAffordance(
  candidate: CanvasResizeAffordanceCandidate,
  x: number,
  y: number,
  lineHeight: number,
  availableInlineSize: number,
): LayoutHit | null {
  if (candidate.kind === "atom") {
    const { atom, block } = candidate;
    const resize = atom.resize!;
    const lineIndex = Math.max(
      0,
      block.lines.findIndex(
        (line) => atom.start >= line.startOffset && atom.end <= line.displayEnd,
      ),
    );
    return Object.freeze({
      block,
      offset: atom.end,
      lineIndex,
      affinity: "downstream" as const,
      region: "atom" as const,
      gridPath: candidate.gridPath,
      transientKey:
        atom.transientScope === "owner"
          ? (atom.transientKey ?? atom.key)
          : atom.key,
      atomResize: Object.freeze({
        handle: candidate.handle,
        targetKey: atom.key,
        initialWidth: atom.rect.width,
        initialHeight: atom.rect.height,
        config: resize,
        command: resize.command,
      }),
    });
  }
  if (gridResizeHitForBlock(candidate.block, x, y) === undefined) {
    return null;
  }
  let hit = hitTestGridBlock(
    candidate.block,
    x,
    y,
    lineHeight,
    availableInlineSize,
  );
  for (let index = candidate.gridPath.length - 1; index >= 0; index -= 1) {
    hit = prependGridAddress(hit, candidate.gridPath[index]!);
  }
  return hit;
}

function hitTestGridBlock(
  block: BlockLayout,
  x: number,
  y: number,
  lineHeight: number,
  availableInlineSize: number,
): LayoutHit {
  const grid = block.grid!;
  const resize = gridResizeHitForBlock(block, x, y, availableInlineSize);
  if (resize !== undefined) {
    const cell = gridCellAtPoint(grid, x, y);
    if (cell === undefined) {
      throw new Error(`Canvas block grid ${block.key} has no hittable cell`);
    }
    const hit = hitTestGridCell(cell, x, y, lineHeight, availableInlineSize);
    return prependGridAddress(
      Object.freeze({ ...hit, gridResize: resize }),
      Object.freeze({ gridBlock: block, grid, cell }),
    );
  }
  for (const ownerCell of grid.cells) {
    if (y < ownerCell.rect.y || y > ownerCell.rect.y + ownerCell.rect.height) {
      continue;
    }
    const nested = hitTestNestedGridBlocks(
      ownerCell.blocks,
      x,
      y,
      lineHeight,
      availableInlineSize,
    );
    if (nested !== null) {
      // Nested fixed-track grids may visibly overflow their owner cell. Paint
      // uses their real descendant geometry, so hit-test must resolve that
      // geometry before an adjacent outer cell claims the same x/y.
      return prependGridAddress(
        nested,
        Object.freeze({ gridBlock: block, grid, cell: ownerCell }),
      );
    }
  }
  const cell = gridCellAtPoint(grid, x, y);
  if (cell === undefined) {
    throw new Error(`Canvas block grid ${block.key} has no hittable cell`);
  }
  // Inline cell padding, borders and space beside the grid carry no caret
  // positions: like a DOM table cell, a point beside a line hits that line's
  // nearest position. Block-axis padding keeps the cell start/end boundary.
  const content = cell.contentRect;
  const hit = hitTestGridCell(
    cell,
    clamp(x, content.x, content.x + content.width),
    y,
    lineHeight,
    availableInlineSize,
  );
  return prependGridAddress(
    hit,
    Object.freeze({ gridBlock: block, grid, cell }),
  );
}

function hitTestNestedGridBlocks(
  blocks: readonly BlockLayout[],
  x: number,
  y: number,
  lineHeight: number,
  availableInlineSize: number,
): LayoutHit | null {
  for (const block of blocks) {
    if (block.grid !== undefined && gridTreeContainsPoint(block, x, y)) {
      return hitTestGridBlock(block, x, y, lineHeight, availableInlineSize);
    }
  }
  return null;
}

function gridTreeContainsPoint(
  block: BlockLayout,
  x: number,
  y: number,
): boolean {
  const grid = block.grid;
  return (
    grid !== undefined &&
    grid.cells.some(
      (cell) =>
        pointInRect(x, y, cell.rect) ||
        cell.blocks.some((nested) => gridTreeContainsPoint(nested, x, y)),
    )
  );
}

function gridResizeHitForBlock(
  block: BlockLayout,
  x: number,
  y: number,
  availableInlineSize = Number.POSITIVE_INFINITY,
): LayoutHit["gridResize"] {
  const grid = block.grid;
  const resize = grid?.resize;
  if (grid === undefined || resize === undefined) {
    return undefined;
  }
  const firstCell = grid.cells[0];
  const originX =
    firstCell === undefined
      ? block.box.marginBox.x
      : firstCell.rect.x - (grid.columnOffsets[firstCell.source.column] ?? 0);
  const originY =
    firstCell === undefined
      ? block.box.marginBox.y
      : firstCell.rect.y - (grid.rowOffsets[firstCell.source.row] ?? 0);
  const halfHandle = (resize.handleSize ?? 8) / 2;
  let best:
    | {
        readonly axis: CanvasBlockGridResizeAxis;
        readonly trackIndex: number;
        readonly trackSizes: readonly number[];
        readonly minimumSize: number;
        readonly maximumTotalSize?: number;
        readonly distance: number;
      }
    | undefined;
  const consider = (
    axis: CanvasBlockGridResizeAxis,
    trackIndex: number,
    trackSizes: readonly number[],
    minimumSize: number,
    maximumTotalSize: number | undefined,
    distance: number,
  ): void => {
    if (best === undefined || distance < best.distance) {
      best = Object.freeze({
        axis,
        trackIndex,
        trackSizes,
        minimumSize,
        ...(maximumTotalSize === undefined ? {} : { maximumTotalSize }),
        distance,
      });
    }
  };

  if (
    resize.columns !== undefined &&
    y >= originY - halfHandle &&
    y <= originY + grid.height + halfHandle
  ) {
    const trackSizes = offsetsToTrackSizes(grid.columnOffsets);
    for (let index = 0; index < trackSizes.length; index += 1) {
      const boundary = originX + grid.columnOffsets[index + 1]!;
      const distance = Math.abs(x - boundary);
      if (distance < halfHandle) {
        consider(
          "column",
          index,
          trackSizes,
          resize.columns.minimumSize,
          resize.columns.maximumTotalSize === "available-inline-size"
            ? availableInlineSize
            : undefined,
          distance,
        );
      }
    }
  }
  if (
    resize.rows !== undefined &&
    x >= originX - halfHandle &&
    x <= originX + grid.width + halfHandle
  ) {
    const trackSizes = offsetsToTrackSizes(grid.rowOffsets);
    for (let index = 0; index < trackSizes.length; index += 1) {
      // Zero tracks retain logical indices for rows absent on this fragment.
      if (trackSizes[index]! <= 0) continue;
      const boundary = originY + grid.rowOffsets[index + 1]!;
      const distance = Math.abs(y - boundary);
      if (distance < halfHandle) {
        consider(
          "row",
          index,
          trackSizes,
          resize.rows.minimumSize,
          undefined,
          distance,
        );
      }
    }
  }
  if (best === undefined) {
    return undefined;
  }
  return Object.freeze({
    gridKey: block.key,
    axis: best.axis,
    trackIndex: best.trackIndex,
    trackSizes: best.trackSizes,
    minimumSize: best.minimumSize,
    ...(best.maximumTotalSize === undefined
      ? {}
      : { maximumTotalSize: best.maximumTotalSize }),
    command: resize.command,
  });
}

function offsetsToTrackSizes(offsets: readonly number[]): readonly number[] {
  return Object.freeze(
    offsets.slice(1).map((offset, index) => offset - offsets[index]!),
  );
}

function hitTestGridCell(
  cell: BlockGridCellLayout,
  x: number,
  y: number,
  lineHeight: number,
  availableInlineSize: number,
): LayoutHit {
  if (cell.blocks.length > 0) {
    return hitTestCellBlocks(
      cell.blocks,
      x,
      y,
      lineHeight,
      availableInlineSize,
    );
  }
  const boundary = cell.fragmentBoundary;
  if (boundary === undefined) {
    throw new Error(
      `Canvas block grid cell ${cell.source.key} has no source boundary`,
    );
  }
  const lines = boundary.block.visualLines ?? boundary.block.lines;
  let lineIndex = 0;
  if (boundary.affinity === "upstream") {
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const line = lines[index]!;
      if (
        line.startOffset < boundary.offset ||
        line.endOffset === boundary.offset
      ) {
        lineIndex = index;
        break;
      }
    }
  } else {
    lineIndex = lines.findIndex(
      (line) =>
        line.endOffset > boundary.offset ||
        line.startOffset === boundary.offset,
    );
  }
  return Object.freeze({
    block: boundary.block,
    offset: boundary.offset,
    affinity: boundary.affinity,
    lineIndex: Math.max(0, lineIndex),
    region: "text" as const,
    gridPath: EMPTY_GRID_PATH,
  });
}

function hitTestCellBlocks(
  blocks: readonly BlockLayout[],
  x: number,
  y: number,
  lineHeight: number,
  availableInlineSize: number,
): LayoutHit {
  const first = blocks[0]!;
  if (y < first.box.marginBox.y) {
    return blockBoundaryHit(first, false);
  }
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index]!;
    const next = blocks[index + 1];
    const bottom = block.box.marginBox.y + block.box.marginBox.height;
    if (y <= bottom) {
      return hitTestBlock(block, x, y, lineHeight, availableInlineSize);
    }
    if (next !== undefined && y < next.box.marginBox.y) {
      return hitBetweenBlocks(block, next, y);
    }
  }
  return blockBoundaryHit(blocks.at(-1)!, true);
}

function affinityAtHitLineSeam(
  block: BlockLayout,
  lineIndex: number,
  offset: number,
  fallback: CaretAffinity,
): CaretAffinity {
  const line = (block.visualLines ?? block.lines)[lineIndex];
  if (line === undefined) {
    return fallback;
  }
  const previous = (block.visualLines ?? block.lines)[lineIndex - 1];
  if (
    previous !== undefined &&
    offset === line.startOffset &&
    previous.displayEnd === line.startOffset
  ) {
    return "downstream";
  }
  const next = (block.visualLines ?? block.lines)[lineIndex + 1];
  if (
    next !== undefined &&
    offset === line.displayEnd &&
    next.startOffset === line.displayEnd
  ) {
    return "upstream";
  }
  return fallback;
}

/**
 * Cells own half-open boxes so a shared collapsed border line (painted
 * centered on the track line) belongs to the right/lower cell, as in a DOM
 * table. Points outside every cell (outer edge lines, blank space beside the
 * grid) resolve to the nearest cell.
 */
function gridCellAtPoint(
  grid: NonNullable<BlockLayout["grid"]>,
  x: number,
  y: number,
) {
  const half = (grid.borderWidth ?? 0) / 2;
  return (
    grid.cells.find((candidate) =>
      pointInHalfOpenRect(x + half, y + half, candidate.rect),
    ) ?? nearestCell(grid.cells, x, y)
  );
}

function pointInHalfOpenRect(
  x: number,
  y: number,
  rect: Readonly<{ x: number; y: number; width: number; height: number }>,
): boolean {
  return (
    x >= rect.x &&
    x < rect.x + rect.width &&
    y >= rect.y &&
    y < rect.y + rect.height
  );
}

function clamp(value: number, min: number, max: number): number {
  return max < min ? min : Math.min(max, Math.max(min, value));
}

function nearestCell(
  cells: NonNullable<BlockLayout["grid"]>["cells"],
  x: number,
  y: number,
) {
  return [...cells].sort(
    (left, right) =>
      distanceToRect(left.rect, x, y) - distanceToRect(right.rect, x, y),
  )[0];
}

function distanceToRect(
  rect: Readonly<{ x: number; y: number; width: number; height: number }>,
  x: number,
  y: number,
): number {
  const dx =
    x < rect.x
      ? rect.x - x
      : x > rect.x + rect.width
        ? x - rect.x - rect.width
        : 0;
  const dy =
    y < rect.y
      ? rect.y - y
      : y > rect.y + rect.height
        ? y - rect.y - rect.height
        : 0;
  return dx * dx + dy * dy;
}

function transientKeyForOffset(
  block: BlockLayout,
  offset: number,
  formattingContext?: ParagraphFormattingContextAddress,
): string | undefined {
  const runs = block.textRuns ?? [];
  if (formattingContext !== undefined && formattingContext.edge === undefined) {
    const emptyRun = runs.find(
      (run) =>
        run.start === offset &&
        run.end === offset &&
        run.formattingContextKey === formattingContext.key,
    );
    if (emptyRun !== undefined) return emptyRun.transientKey;
  }
  return (
    runs.find((run) => run.start <= offset && offset < run.end)?.transientKey ??
    runs.find((run) => run.end === offset && run.start < run.end)?.transientKey
  );
}

/**
 * Top-level point above, below or between blocks. A grid edge behaves like
 * the blank space beside it: the point hits the nearest first/last-row cell
 * under the same inline position (DOM-like nearest cell) instead of jumping
 * to the grid's document start/end.
 */
function blockEdgeHit(
  block: BlockLayout,
  atEnd: boolean,
  x: number,
  layout: DocumentLayout,
): LayoutHit {
  if (block.grid === undefined || block.box.contentClip !== undefined) {
    return blockBoundaryHit(block, atEnd);
  }
  const border = block.box.borderBox;
  const inset = Math.min(1, border.height / 2);
  return hitTestGridBlock(
    block,
    x,
    atEnd ? border.y + border.height - inset : border.y + inset,
    layout.lineHeight,
    layout.contentWidth,
  );
}

function hitBetweenBlocks(
  previous: BlockLayout,
  next: BlockLayout,
  y: number,
): LayoutHit {
  const previousBottom =
    previous.box.marginBox.y + previous.box.marginBox.height;
  return y - previousBottom <= next.box.marginBox.y - y
    ? blockBoundaryHit(previous, true)
    : blockBoundaryHit(next, false);
}

function blockBoundaryHit(block: BlockLayout, atEnd: boolean): LayoutHit {
  if (block.grid !== undefined) {
    const cells = block.grid.cells;
    const cell = atEnd ? cells.at(-1) : cells[0];
    const nested = atEnd ? cell?.blocks.at(-1) : cell?.blocks[0];
    if (
      cell !== undefined &&
      (nested !== undefined || cell.fragmentBoundary !== undefined)
    ) {
      const hit =
        nested === undefined
          ? hitTestGridCell(cell, cell.rect.x, cell.rect.y, 0, 0)
          : blockBoundaryHit(nested, atEnd);
      return prependGridAddress(
        hit,
        Object.freeze({ gridBlock: block, grid: block.grid, cell }),
      );
    }
  }
  const fragmentLine =
    block.box.fragmentPaint === undefined
      ? undefined
      : atEnd
        ? block.lines.at(-1)
        : block.lines[0];
  return {
    block,
    offset:
      fragmentLine === undefined
        ? atEnd
          ? block.text.length
          : 0
        : atEnd
          ? fragmentLine.displayEnd
          : fragmentLine.startOffset,
    lineIndex: atEnd ? Math.max(0, block.lines.length - 1) : 0,
    affinity: fragmentLine !== undefined && atEnd ? "upstream" : "downstream",
    region: "text",
    gridPath: EMPTY_GRID_PATH,
  };
}

function prependGridAddress(
  hit: LayoutHit,
  address: BlockGridCellAddress,
): LayoutHit {
  if (address.gridBlock.structuralContainer) return hit;
  return Object.freeze({
    ...hit,
    gridPath: Object.freeze([address, ...hit.gridPath]),
  });
}
