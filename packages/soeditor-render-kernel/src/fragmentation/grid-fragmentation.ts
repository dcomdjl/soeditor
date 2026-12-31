import type {
  BlockGridCellLayout,
  BlockLayout,
  BlockLine,
} from "../layout/types.js";
import {
  createBlockBoxGeometry,
  translateBlockBoxGeometry,
} from "../layout/block-box.js";
import { stackedFlowBlockSize } from "../layout/stack-blocks.js";
import { type LayoutRect, GEOMETRY_EPSILON } from "../shared/geometry.js";
import type { StableIdentityValue } from "../shared/stable-identity.js";
import { constrainGridCellFragment } from "./grid-cell-constraints.js";
import { gridSourceIndex } from "./grid-source-index.js";
import {
  sliceGridLeafBox,
  translateGridFragmentBlock,
  translateGridFragmentCell,
  translateGridFragmentRect,
  translateGridOccurrences,
} from "./grid-fragment-geometry.js";
import type {
  GridCellContinuation,
  GridContinuation,
  GridFragmentDiagnostic,
  GridFragmentRequest,
  GridFragmentResult,
  GridSourceOccurrence,
} from "./grid-fragment-types.js";
const sourceRevisions = new WeakMap<BlockLayout, string>();
let nextSourceRevision = 0;

interface CellFragment {
  readonly blocks: readonly BlockLayout[];
  readonly occurrences: readonly GridSourceOccurrence[];
  readonly cursor: GridCellContinuation;
  readonly used: number;
  readonly progress: boolean;
  readonly complete: boolean;
  readonly forced: boolean;
  readonly diagnostics: readonly GridFragmentDiagnostic[];
}

interface RenderedRow {
  readonly cells: readonly BlockGridCellLayout[];
  readonly occurrences: readonly GridSourceOccurrence[];
}

interface RowFragment extends RenderedRow {
  /** Re-render the same accepted cell fragments at a smaller row height. */
  readonly render: (height: number) => RenderedRow;
  readonly cursors: readonly GridCellContinuation[];
  readonly height: number;
  readonly contentBlockSize: number;
  readonly minimumRemaining: number;
  readonly complete: boolean;
  readonly progress: boolean;
  /** Some single-row cell flow consumed source in this fragment. */
  readonly advanced: boolean;
  readonly forced: boolean;
  readonly diagnostics: readonly GridFragmentDiagnostic[];
}

interface PlannedGridRow {
  readonly index: number;
  readonly top: number;
  readonly minimumBefore: number;
  readonly fragment: RowFragment;
}

interface GridBodyPlan {
  readonly rows: readonly PlannedGridRow[];
  readonly cells: readonly BlockGridCellLayout[];
  readonly occurrences: readonly GridSourceOccurrence[];
  readonly next: GridContinuation;
  readonly height: number;
  readonly progress: boolean;
  readonly forced: boolean;
  readonly outerForced: boolean;
  readonly diagnostics: readonly GridFragmentDiagnostic[];
}

interface GridBodyRequest {
  readonly block: BlockLayout;
  readonly initial: GridContinuation;
  readonly available: number;
  readonly fullForRow: (row: number) => number;
  /** Full capacity for one indivisible unit; a repeated prefix yields to it. */
  readonly unitFull: number;
  readonly force: boolean;
  /** Forced progress relaxes row and cell keep requests (CSS break-inside). */
  readonly relaxKeep: boolean;
  readonly forcedBreakSourceKeys: ReadonlySet<string> | undefined;
}

/**
 * First prove the physical row frontier using non-spanning flows and row
 * policy. Only then may spanning flows consume their complete accepted cell
 * rectangle. A logical row boundary never splits a spanning paragraph.
 */
function fragmentGridBody(input: GridBodyRequest): GridBodyPlan {
  const { block, initial } = input;
  const grid = block.grid!;
  const sourceIndex = gridSourceIndex(grid);
  const rowCount = grid.rowOffsets.length - 1;
  const metrics = cellMetrics(block);
  const initialStates = new Map(initial.cells.map((cell) => [cell.key, cell]));
  const spanning = sourceIndex.spanningCells.filter(
    (cell) => cell.source.row + cell.source.rowSpan! > initial.rowIndex,
  );
  let capacity = input.available;
  let rowLimit = rowCount;
  const recoveryDiagnostics: GridFragmentDiagnostic[] = [];
  // A forced oversized spanning unit extends the final row it covers.
  const extensions = new Map<number, number>();
  // Row limits only shrink and row extensions only grow; each replan settles
  // one remaining row or spanning flow.
  const maximumPlans = 4 + 2 * (rowCount - initial.rowIndex + spanning.length);

  for (let plan = 0; ; plan += 1) {
    if (plan >= maximumPlans) {
      return emptyGridBody(initial, [
        ...recoveryDiagnostics,
        diagnostic(
          "GRID_NO_PROGRESS",
          block.key,
          `Grid row planning did not settle within ${maximumPlans} plans`,
        ),
      ]);
    }
    const rows: PlannedGridRow[] = [];
    const tops = new Map<number, number>();
    let height = 0;
    let nextRow = initial.rowIndex;
    let nextMinimum = initial.rowMinimumRemaining;
    let forced = false;
    let outerForced = false;
    let barrier = false;
    let exhaustedAtRow = false;
    while (nextRow < rowLimit) {
      const exhausted = height >= capacity - GEOMETRY_EPSILON;
      tops.set(nextRow, height);
      const rowSource = sourceIndex.rows[nextRow]!;
      let spanRequirement = 0;
      for (const cell of rowSource.endingSpans) {
        const firstTop =
          cell.source.row <= initial.rowIndex ? 0 : tops.get(cell.source.row)!;
        spanRequirement = Math.max(
          spanRequirement,
          remainingCellHeight(
            cell,
            initialStates.get(cell.source.key) ?? initialCell(cell),
            metrics,
          ) -
            (height - firstTop),
        );
      }
      const row = fragmentRow({
        block,
        cursor: Object.freeze({
          ...initial,
          rowIndex: nextRow,
          rowMinimumRemaining: nextMinimum,
        }),
        available: Math.max(0, capacity - height),
        full: input.fullForRow(nextRow),
        unitFull: input.unitFull,
        force: input.force && rows.length === 0,
        relaxKeep: input.relaxKeep,
        first: rows.length === 0,
        spanRequirement: Math.max(0, spanRequirement),
        minimumHeight: extensions.get(nextRow) ?? 0,
        forcedBreakSourceKeys: input.forcedBreakSourceKeys,
      });
      if (!row.progress) {
        barrier = !exhausted;
        break;
      }
      // A row whose flows have all ended needs no further space: at an
      // exhausted fragmentainer it ends here and its minimum is dropped.
      if (
        exhausted &&
        !(
          row.complete &&
          !row.advanced &&
          rowSource.spanningCells.every((cell) =>
            cellFlowEnded(cell, initialStates.get(cell.source.key)),
          )
        )
      ) {
        exhaustedAtRow = true;
        break;
      }
      rows.push(
        Object.freeze({
          index: nextRow,
          top: height,
          minimumBefore: nextMinimum,
          fragment: row,
        }),
      );
      height += row.height;
      forced = row.forced;
      if (row.complete) {
        nextRow += 1;
        nextMinimum = resolvedRowHeight(block, nextRow);
      } else {
        nextMinimum = row.minimumRemaining;
      }
      outerForced =
        row.complete && sourceIndex.forcedBreakBeforeRows.has(nextRow);
      if (!row.complete || row.forced || outerForced) {
        barrier = row.forced || outerForced;
        break;
      }
    }
    if (rows.length === 0) return emptyGridBody(initial, recoveryDiagnostics);

    const last = rows.at(-1)!;
    const spanResults: {
      cell: BlockGridCellLayout;
      state: GridCellContinuation;
      fragment: CellFragment;
      firstIndex: number;
      lastIndex: number;
      top: number;
      height: number;
    }[] = [];
    let requiredCapacity = capacity;
    let requiredRowLimit = rowLimit;
    const expansionDiagnostics: GridFragmentDiagnostic[] = [];
    for (const cell of spanning) {
      if (cell.source.row > last.index) continue;
      const firstIndex = Math.max(initial.rowIndex, cell.source.row);
      const lastIndex = Math.min(
        last.index,
        cell.source.row + cell.source.rowSpan! - 1,
      );
      const firstRow = rows[firstIndex - initial.rowIndex]!;
      const lastRow = rows[lastIndex - initial.rowIndex]!;
      const spanHeight = lastRow.top + lastRow.fragment.height - firstRow.top;
      const state = initialStates.get(cell.source.key) ?? initialCell(cell);
      const full = input.fullForRow(firstIndex);
      const mayForce =
        !barrier &&
        ((input.force && firstIndex === initial.rowIndex) ||
          spanHeight >= full - GEOMETRY_EPSILON);
      const fragment = fragmentCell({
        cell,
        cursor: state,
        available: spanHeight,
        full,
        unitFull: input.unitFull,
        ...metrics,
        force: mayForce,
        relaxKeep: input.relaxKeep,
        forcedBreakSourceKeys: input.forcedBreakSourceKeys,
      });
      if (fragment.used > spanHeight + GEOMETRY_EPSILON) {
        requiredCapacity = Math.max(
          requiredCapacity,
          capacity + fragment.used - spanHeight,
        );
        extensions.set(
          lastIndex,
          Math.max(
            extensions.get(lastIndex) ?? 0,
            firstRow.top + fragment.used - lastRow.top,
          ),
        );
        expansionDiagnostics.push(...fragment.diagnostics);
      }
      if (
        !fragment.complete &&
        cell.source.row + cell.source.rowSpan! - 1 < last.index
      ) {
        requiredRowLimit = Math.min(
          requiredRowLimit,
          cell.source.row + cell.source.rowSpan!,
        );
      }
      spanResults.push({
        cell,
        state,
        fragment,
        firstIndex,
        lastIndex,
        top: firstRow.top,
        height: spanHeight,
      });
    }
    if (requiredRowLimit < rowLimit) {
      rowLimit = requiredRowLimit;
      continue;
    }
    // Trailing rows whose pending flows all failed to consume source would
    // only spend capacity on minimum height; they start in a later fragment.
    let stalledFrom = last.index + 1;
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      const row = rows[index]!;
      const spans = spanResults.filter(
        (entry) =>
          entry.firstIndex <= row.index && entry.lastIndex >= row.index,
      );
      const pending =
        !row.fragment.complete ||
        spans.some((entry) => !entry.fragment.complete);
      const advanced =
        row.fragment.advanced || spans.some((entry) => entry.fragment.progress);
      if (!pending || advanced) break;
      stalledFrom = row.index;
    }
    if (stalledFrom <= last.index) {
      if (stalledFrom === initial.rowIndex)
        return emptyGridBody(initial, recoveryDiagnostics);
      rowLimit = stalledFrom;
      continue;
    }
    if (requiredCapacity > capacity + GEOMETRY_EPSILON) {
      if (barrier)
        throw new Error(
          "A spanning source unit escaped an accepted row boundary",
        );
      recoveryDiagnostics.push(...expansionDiagnostics);
      capacity = requiredCapacity;
      continue;
    }

    // A spanning tail can extend its final logical row, but cannot advance
    // into following rows before that source flow has completed.
    const blockedAtLastRow = spanResults.some(
      ({ cell, fragment }) =>
        !fragment.complete &&
        cell.source.row + cell.source.rowSpan! - 1 === last.index,
    );
    // A continuing last row ends at its content; its unmet minimum carries.
    // Trimming re-renders the accepted fragments without re-planning them.
    if (!last.fragment.complete || blockedAtLastRow) {
      const lastRequired = Math.max(
        last.fragment.contentBlockSize,
        ...spanResults.map((entry) =>
          Math.max(0, entry.top + entry.fragment.used - last.top),
        ),
      );
      const trim = last.fragment.height - lastRequired;
      if (trim > GEOMETRY_EPSILON) {
        rows[rows.length - 1] = Object.freeze({
          ...last,
          fragment: Object.freeze({
            ...last.fragment,
            ...last.fragment.render(lastRequired),
            height: lastRequired,
          }),
        });
        height -= trim;
        for (const entry of spanResults)
          if (entry.lastIndex === last.index) entry.height -= trim;
      }
      nextMinimum = Math.max(
        0,
        last.minimumBefore - rows.at(-1)!.fragment.height,
      );
    }
    if (blockedAtLastRow && nextRow > last.index) {
      nextRow = last.index;
      outerForced = false;
    }
    const states = new Map<string, GridCellContinuation>();
    for (const row of rows)
      for (const state of row.fragment.cursors) states.set(state.key, state);
    for (const entry of spanResults)
      states.set(entry.cell.source.key, entry.fragment.cursor);
    // Rows covered only by spanning flows that ended on this fragment need no
    // space; they end here instead of opening the next fragment.
    while (
      exhaustedAtRow &&
      nextRow < rowLimit &&
      !sourceIndex.forcedBreakBeforeRows.has(nextRow) &&
      sourceIndex.rows[nextRow]!.singleRowCells.length === 0 &&
      sourceIndex.rows[nextRow]!.spanningCells.every((cell) =>
        cellFlowEnded(cell, states.get(cell.source.key)),
      )
    ) {
      rows.push(
        Object.freeze({
          index: nextRow,
          top: height,
          minimumBefore: resolvedRowHeight(block, nextRow),
          fragment: fragmentRow({
            block,
            cursor: Object.freeze({
              ...initial,
              rowIndex: nextRow,
              rowMinimumRemaining: 0,
            }),
            available: 0,
            full: input.fullForRow(nextRow),
            unitFull: input.unitFull,
            force: false,
            relaxKeep: input.relaxKeep,
            first: false,
            spanRequirement: 0,
            minimumHeight: 0,
            forcedBreakSourceKeys: input.forcedBreakSourceKeys,
          }),
        }),
      );
      nextRow += 1;
      nextMinimum = resolvedRowHeight(block, nextRow);
      outerForced = sourceIndex.forcedBreakBeforeRows.has(nextRow);
    }
    const finalRowComplete = nextRow > rows.at(-1)!.index;
    const cursors = (sourceIndex.rows[nextRow]?.activeCells ?? []).flatMap(
      (cell) => {
        const state =
          states.get(cell.source.key) ?? initialStates.get(cell.source.key);
        return state === undefined ? [] : [state];
      },
    );
    const next: GridContinuation = Object.freeze({
      sourceKey: block.key,
      sourceRevision: initial.sourceRevision,
      rowIndex: nextRow,
      rowMinimumRemaining: nextMinimum,
      cells: Object.freeze(cursors),
    });
    const cells: BlockGridCellLayout[] = [];
    const occurrences: GridSourceOccurrence[] = [];
    const finalLast = rows.at(-1)!;
    for (const row of rows) {
      const endsSource = row.index !== finalLast.index || finalRowComplete;
      const adjustedCells = row.fragment.cells.map((cell) => {
        if (endsSource || cell.fragmentPaint === undefined) return cell;
        return Object.freeze({
          ...cell,
          fragmentPaint: Object.freeze({
            ...cell.fragmentPaint,
            sourceRect: cellChromeOwnerRect(
              cell.fragmentPaint.sourceRect.height,
              cell.rect,
              cell.fragmentPaint.blockStart === "source",
              false,
            ),
            blockEnd:
              cell.source.fragmentation?.fragmentEdges?.blockEnd ?? "paint",
          }),
        });
      });
      const placed = adjustedCells.map((cell) =>
        translateGridFragmentCell(cell, 0, row.top),
      );
      cells.push(...placed);
      occurrences.push(
        ...translateGridOccurrences(
          row.fragment.occurrences,
          row.fragment.cells.flatMap((cell) => cell.blocks),
          placed.flatMap((cell) => cell.blocks),
          0,
          row.top,
        ),
      );
    }
    for (const entry of spanResults) {
      const rendered = materializeCellFragment(
        block,
        entry.cell,
        entry.state,
        entry.fragment,
        entry.height,
        entry.top,
        nextRow >= entry.cell.source.row + entry.cell.source.rowSpan!,
      );
      cells.push(rendered.cell);
      occurrences.push(...rendered.occurrences);
      forced ||= entry.fragment.forced;
    }
    cells.sort(
      (left, right) =>
        left.source.row - right.source.row ||
        left.source.column - right.source.column,
    );
    const progress = gridCursorAdvanced(initial, next);
    const diagnostics = deduplicateGridDiagnostics([
      ...recoveryDiagnostics,
      ...rows.flatMap((row) => row.fragment.diagnostics),
      ...spanResults.flatMap((entry) => entry.fragment.diagnostics),
    ]);
    return Object.freeze({
      rows: Object.freeze(rows),
      cells: Object.freeze(cells),
      occurrences: Object.freeze(occurrences),
      next,
      height,
      progress,
      forced,
      outerForced,
      diagnostics,
    });
  }
}

function cellFlowEnded(
  cell: BlockGridCellLayout,
  state: GridCellContinuation | undefined,
): boolean {
  return (
    state !== undefined &&
    state.started &&
    state.blockIndex >= cell.blocks.length
  );
}

function emptyGridBody(
  next: GridContinuation,
  diagnostics: readonly GridFragmentDiagnostic[],
): GridBodyPlan {
  return Object.freeze({
    rows: Object.freeze([]),
    cells: Object.freeze([]),
    occurrences: Object.freeze([]),
    next,
    height: 0,
    progress: false,
    forced: false,
    outerForced: false,
    diagnostics: Object.freeze(diagnostics),
  });
}

function deduplicateGridDiagnostics(
  diagnostics: readonly GridFragmentDiagnostic[],
): readonly GridFragmentDiagnostic[] {
  const seen = new Set<string>();
  return Object.freeze(
    diagnostics.filter((entry) => {
      const identity = JSON.stringify([
        entry.code,
        entry.ownerKey,
        entry.message,
      ]);
      if (seen.has(identity)) return false;
      seen.add(identity);
      return true;
    }),
  );
}

function resolvedRowHeight(block: BlockLayout, row: number): number {
  const offsets = block.grid!.rowOffsets;
  if (row + 1 >= offsets.length) return 0;
  const hasSpan =
    gridSourceIndex(block.grid!).rows[row]!.spanningCells.length > 0;
  return hasSpan
    ? offsets[row + 1]! - offsets[row]!
    : structuralRowMinimum(block, row);
}

/** The row-height rule of block-grid layout: declared minimum and one line box per flow. */
function structuralRowMinimum(block: BlockLayout, row: number): number {
  const intrinsic = block.intrinsic.grid!;
  const hasFlow =
    (gridSourceIndex(block.grid!).rows[row]?.singleRowCells.length ?? 0) > 0;
  return Math.max(
    intrinsic.minimumRowHeights[row] ?? 0,
    hasFlow
      ? stackedFlowBlockSize(0, intrinsic.cellPadding, intrinsic.lineHeight)
      : 0,
  );
}

function materializeCellFragment(
  block: BlockLayout,
  cell: BlockGridCellLayout,
  state: GridCellContinuation,
  fragment: CellFragment,
  height: number,
  top: number,
  atSourceEnd: boolean,
): Readonly<{
  cell: BlockGridCellLayout;
  occurrences: readonly GridSourceOccurrence[];
}> {
  const padding = block.intrinsic.grid!.cellPadding;
  const slack = Math.max(0, height - fragment.used);
  const align = cell.source.verticalAlign;
  const dy =
    top + (align === "center" ? slack / 2 : align === "end" ? slack : 0);
  const dx = cell.contentRect.x - block.box.contentBox.x;
  const blocks = fragment.blocks.map((child) =>
    translateGridFragmentBlock(child, dx, dy),
  );
  const rect = Object.freeze({
    x: cell.rect.x - block.box.contentBox.x,
    y: top,
    width: cell.rect.width,
    height,
  });
  const contentRect = Object.freeze({
    x: cell.contentRect.x - block.box.contentBox.x,
    y: top + (state.started ? 0 : padding),
    width: cell.contentRect.width,
    height: Math.max(
      0,
      height -
        (state.started ? 0 : padding) -
        (fragment.complete ? padding : 0),
    ),
  });
  const atSourceStart = !state.started;
  const fragmentBoundary =
    blocks.length === 0 ? cellBoundary(cell, fragment.cursor) : undefined;
  return Object.freeze({
    cell: Object.freeze({
      ...cell,
      rect,
      contentRect,
      blocks: Object.freeze(blocks),
      ...(fragmentBoundary === undefined ? {} : { fragmentBoundary }),
      fragmentPaint: Object.freeze({
        sourceRect: cellChromeOwnerRect(
          cell.rect.height,
          rect,
          atSourceStart,
          atSourceEnd,
        ),
        fragmentRect: rect,
        contentRect,
        clipRect: rect,
        blockStart: atSourceStart
          ? "source"
          : (cell.source.fragmentation?.fragmentEdges?.blockStart ?? "paint"),
        blockEnd: atSourceEnd
          ? "source"
          : (cell.source.fragmentation?.fragmentEdges?.blockEnd ?? "paint"),
      }),
    }),
    occurrences: translateGridOccurrences(
      fragment.occurrences,
      fragment.blocks,
      blocks,
      dx,
      dy,
    ),
  });
}

/**
 * Fragment parallel cell flows against one physical capacity. Source Y is
 * used only to retrieve already measured units and their inter-block gaps;
 * it never determines whether sibling cells may break on the same page.
 * Structural flow boxes clone their complete frame on every physical fragment.
 */
export function fragmentGridBlock(
  request: GridFragmentRequest,
): GridFragmentResult {
  if (
    request.block.structuralContainer !== true &&
    request.block.box.style.padding.bottom === 0
  )
    return fragmentGridContent(request, true);
  const source = request.block;
  const emptyBox = createBlockBoxGeometry(
    source.box.style,
    source.box.contentBox.width,
    0,
  );
  const insets = emptyBox.marginBox.height;
  const content = fragmentGridContent(
    {
      ...request,
      availableBlockSize: Math.max(0, request.availableBlockSize - insets),
      fullBlockSize: Math.max(0, request.fullBlockSize - insets),
      unitFullBlockSize: Math.max(
        0,
        (request.unitFullBlockSize ?? request.fullBlockSize) - insets,
      ),
    },
    true,
  );
  if (content.block === undefined)
    return content.deferredBlockSize === undefined
      ? content
      : Object.freeze({
          ...content,
          deferredBlockSize: content.deferredBlockSize + insets,
        });
  const box = createBlockBoxGeometry(
    source.box.style,
    source.box.contentBox.width,
    content.usedBlockSize,
  );
  const dx = 0;
  const dy = box.contentBox.y;
  const translated = translateGridFragmentBlock(content.block, dx, dy);
  const framed = Object.freeze({
    ...translated,
    box: translateBlockBoxGeometry(box, source.box.marginBox.x, 0),
  });
  return Object.freeze({
    ...content,
    block: framed,
    usedBlockSize: content.usedBlockSize + insets,
    occurrences: translateGridOccurrences(
      content.occurrences,
      [content.block],
      [framed],
      dx,
      dy,
    ),
  });
}

function fragmentGridContent(
  request: GridFragmentRequest,
  repeatPrefix: boolean,
): GridFragmentResult {
  const { block } = request;
  const grid = block.grid;
  if (grid === undefined || block.intrinsic.grid === undefined) {
    throw new TypeError("Grid fragmentation requires a measured grid block");
  }
  for (const capacity of [request.availableBlockSize, request.fullBlockSize]) {
    if (Number.isNaN(capacity) || capacity < 0) {
      throw new RangeError("Grid fragment capacity must be nonnegative");
    }
  }
  const revision = gridSourceRevision(block);
  const rowCount = grid.rowOffsets.length - 1;
  const initial = request.continuation ?? initialContinuation(block, revision);
  validateContinuation(block, initial, revision);
  if (initial.rowIndex >= rowCount) {
    return result(undefined, undefined, [], [], true, false);
  }

  const originX = block.box.contentBox.x;
  const originY = block.box.contentBox.y;
  const cells: BlockGridCellLayout[] = [];
  const occurrences: GridSourceOccurrence[] = [];
  const diagnostics: GridFragmentDiagnostic[] = [];
  const rowSizes = Array.from({ length: rowCount }, () => 0);
  let used = 0;

  const prefix = repeatPrefix ? grid.continuationPrefixRows : undefined;
  const prefixHeight =
    prefix === undefined
      ? 0
      : grid.rowOffsets[prefix.endRow]! - grid.rowOffsets[prefix.startRow]!;
  const prefixConflicts =
    prefix !== undefined &&
    (gridSourceIndex(grid).rows[prefix.endRow - 1]?.spanningCells.some(
      (cell) => cell.source.row + (cell.source.rowSpan ?? 1) > prefix.endRow,
    ) ??
      false);
  const prefixCanRepeat =
    prefix !== undefined &&
    !prefixConflicts &&
    prefixHeight < request.fullBlockSize - GEOMETRY_EPSILON;
  if (prefix !== undefined && initial.rowIndex >= prefix.endRow) {
    if (prefixConflicts) {
      diagnostics.push(
        diagnostic(
          "GRID_HEADER_SPAN_CONFLICT",
          block.key,
          "Continuation prefix crosses an active spanning cell",
        ),
      );
    } else if (prefixHeight >= request.fullBlockSize - GEOMETRY_EPSILON) {
      diagnostics.push(
        diagnostic(
          "GRID_HEADER_NO_BODY_SPACE",
          block.key,
          "Continuation prefix leaves no capacity for body progress",
        ),
      );
    } else if (prefixHeight >= request.availableBlockSize - GEOMETRY_EPSILON) {
      // A partial ancestor/row slot is not evidence that the full
      // fragmentainer cannot accommodate the prefix and real body content.
      return deferred(
        initial,
        [],
        prefixHeight + nextUnitBlockSize(block, initial),
      );
    } else {
      const prefixY = originY + grid.rowOffsets[prefix.startRow]!;
      for (const cell of grid.cells) {
        if (
          cell.source.row < prefix.startRow ||
          cell.source.row >= prefix.endRow
        ) {
          continue;
        }
        const dx = -originX;
        const dy = -prefixY;
        const translatedBlocks = cell.blocks.map((child) =>
          translateGridFragmentBlock(child, dx, dy),
        );
        cells.push(
          Object.freeze({
            ...cell,
            rect: translateGridFragmentRect(cell.rect, dx, dy),
            contentRect: translateGridFragmentRect(cell.contentRect, dx, dy),
            blocks: Object.freeze(translatedBlocks),
          }),
        );
        for (let index = 0; index < cell.blocks.length; index += 1) {
          occurrences.push(
            ...wholeBlockOccurrences(
              cell.blocks[index]!,
              translatedBlocks[index]!,
              "replica",
            ),
          );
        }
      }
      for (let row = prefix.startRow; row < prefix.endRow; row += 1) {
        rowSizes[row] = grid.rowOffsets[row + 1]! - grid.rowOffsets[row]!;
      }
      used = prefixHeight;
    }
  }
  const prefixUsed = used;

  const bodyRequest: GridBodyRequest = {
    block,
    initial,
    available: Math.max(0, request.availableBlockSize - prefixUsed),
    fullForRow: (row) =>
      Math.max(
        0,
        request.fullBlockSize -
          (prefixCanRepeat && row >= prefix!.endRow ? prefixHeight : 0),
      ),
    unitFull: request.unitFullBlockSize ?? request.fullBlockSize,
    force: request.forceProgress === true,
    relaxKeep: false,
    forcedBreakSourceKeys: request.forcedBreakSourceKeys,
  };
  let body = fragmentGridBody(bodyRequest);
  if (!body.progress && bodyRequest.force) {
    // Keep requests are preferences: an empty fragmentainer breaks them
    // rather than deferring forever.
    body = fragmentGridBody({ ...bodyRequest, relaxKeep: true });
    if (body.progress)
      diagnostics.push(
        diagnostic(
          "GRID_AVOID_RELAXED",
          block.key,
          "Keep requests were relaxed to make progress in an empty fragmentainer",
        ),
      );
  }
  const progress = body.progress;
  const cursor = body.next;
  const forcedBreak = body.forced;
  const outerForcedBreak = body.outerForced;
  diagnostics.push(...body.diagnostics);
  if (progress) {
    const placedCells = body.cells.map((cell) =>
      translateGridFragmentCell(cell, 0, prefixUsed),
    );
    cells.push(...placedCells);
    occurrences.push(
      ...translateGridOccurrences(
        body.occurrences,
        body.cells.flatMap((cell) => cell.blocks),
        placedCells.flatMap((cell) => cell.blocks),
        0,
        prefixUsed,
      ),
    );
    for (const row of body.rows)
      rowSizes[row.index] = rowSizes[row.index]! + row.fragment.height;
    used += body.height;
  }

  if (!progress) {
    // A replica never counts as source progress and must not create a page.
    if (
      prefixUsed > 0 &&
      request.forceProgress &&
      request.availableBlockSize >= request.fullBlockSize - GEOMETRY_EPSILON
    ) {
      const withoutPrefix = fragmentGridContent(request, false);
      return Object.freeze({
        ...withoutPrefix,
        diagnostics: Object.freeze([
          ...withoutPrefix.diagnostics,
          diagnostic(
            "GRID_HEADER_NO_BODY_SPACE",
            block.key,
            "Continuation prefix was omitted to permit a body source unit",
          ),
        ]),
      });
    }
    return deferred(
      initial,
      diagnostics,
      prefixUsed + nextUnitBlockSize(block, initial),
    );
  }

  const rowOffsets = [0];
  for (const height of rowSizes) {
    rowOffsets.push(rowOffsets.at(-1)! + height);
  }
  const complete = cursor.rowIndex >= rowCount;
  const local = createGridBlock(
    block,
    cells,
    rowOffsets,
    used,
    request.continuation === undefined,
    complete,
  );
  const fragment = translateGridFragmentBlock(local, originX, 0);
  const placedOccurrences = translateGridOccurrences(
    occurrences,
    [local],
    [fragment],
    originX,
    0,
  );
  const fragmented = result(
    fragment,
    complete ? undefined : cursor,
    placedOccurrences,
    diagnostics,
    complete,
    true,
    forcedBreak,
  );
  return outerForcedBreak
    ? Object.freeze({ ...fragmented, outerForcedBreak: true })
    : fragmented;
}

/**
 * Fragment the single-row cells of one logical row. Minimum row height only
 * constrains the row's total across its fragments: once every cell flow has
 * ended, the remaining minimum is filled within this fragmentainer and any
 * excess is dropped rather than opening another fragment.
 */
function fragmentRow(input: {
  readonly block: BlockLayout;
  readonly cursor: GridContinuation;
  readonly available: number;
  readonly full: number;
  readonly unitFull: number;
  readonly force: boolean;
  readonly relaxKeep: boolean;
  /** The row starts this fragment. */
  readonly first: boolean;
  readonly spanRequirement: number;
  /** Height already proven necessary by a spanning flow ending in this row. */
  readonly minimumHeight: number;
  readonly forcedBreakSourceKeys: ReadonlySet<string> | undefined;
}): RowFragment {
  const { block, cursor } = input;
  const grid = block.grid!;
  const row = cursor.rowIndex;
  const metrics = cellMetrics(block);
  const active = gridSourceIndex(grid).rows[row]!.singleRowCells;
  const prior = new Map(cursor.cells.map((cell) => [cell.key, cell]));
  const states = active.map(
    (cell) => prior.get(cell.source.key) ?? initialCell(cell),
  );
  let natural = Math.max(cursor.rowMinimumRemaining, input.spanRequirement);
  // An intact row keeps its declared height; only end padding may truncate.
  let intact = natural;
  active.forEach((cell, index) => {
    natural = Math.max(
      natural,
      remainingCellHeight(cell, states[index]!, metrics),
    );
    intact = Math.max(intact, cellFitHeight(cell, states[index]!, metrics));
  });
  const diagnostics: GridFragmentDiagnostic[] = [];
  const rowPolicy = grid.rowFragmentation?.[row]?.breakInside;
  if (
    rowPolicy === "avoid" &&
    !input.relaxKeep &&
    intact > input.available + GEOMETRY_EPSILON
  ) {
    if (intact <= input.full + GEOMETRY_EPSILON) {
      return emptyRow(states, cursor.rowMinimumRemaining);
    }
    diagnostics.push(
      diagnostic(
        "GRID_AVOID_RELAXED",
        block.key,
        "The requested intact row exceeds the effective full capacity",
      ),
    );
  }

  const fragments = active.map((cell, index) =>
    fragmentCell({
      cell,
      cursor: states[index]!,
      available: input.available,
      full: input.full,
      unitFull: input.unitFull,
      ...metrics,
      force: input.force,
      relaxKeep: input.relaxKeep,
      forcedBreakSourceKeys: input.forcedBreakSourceKeys,
    }),
  );
  diagnostics.push(...fragments.flatMap((fragment) => fragment.diagnostics));
  const advanced = fragments.some((fragment) => fragment.progress);
  const rowComplete = fragments.every((fragment) => fragment.complete);
  // A row whose cells are all pending may still host an ending span's tail.
  if (
    !advanced &&
    !rowComplete &&
    input.spanRequirement <= 0 &&
    input.minimumHeight <= 0
  ) {
    return emptyRow(states, cursor.rowMinimumRemaining, diagnostics);
  }
  const contentBlockSize = Math.max(
    0,
    ...fragments.map((fragment) => fragment.used),
  );
  // The remaining minimum of a row whose flows all ended in an earlier
  // fragment must not open this fragment.
  const ended =
    input.first &&
    gridSourceIndex(grid).rows[row]!.activeCells.every((cell) =>
      cellFlowEnded(cell, prior.get(cell.source.key)),
    );
  const height = Math.max(
    contentBlockSize,
    input.minimumHeight,
    Math.min(input.available, input.spanRequirement),
    rowComplete && !ended
      ? Math.min(input.available, cursor.rowMinimumRemaining)
      : 0,
  );
  const render = (rowHeight: number): RenderedRow => {
    const occurrences: GridSourceOccurrence[] = [];
    const cells = active.map((cell, index) => {
      const rendered = materializeCellFragment(
        block,
        cell,
        states[index]!,
        fragments[index]!,
        rowHeight,
        0,
        rowComplete,
      );
      occurrences.push(...rendered.occurrences);
      return rendered.cell;
    });
    return Object.freeze({
      cells: Object.freeze(cells),
      occurrences: Object.freeze(occurrences),
    });
  };
  return Object.freeze({
    ...render(height),
    render,
    cursors: Object.freeze(fragments.map((fragment) => fragment.cursor)),
    height,
    contentBlockSize,
    minimumRemaining: rowComplete
      ? 0
      : Math.max(0, cursor.rowMinimumRemaining - height),
    complete: rowComplete,
    progress: true,
    advanced,
    forced: fragments.some((fragment) => fragment.forced),
    diagnostics: Object.freeze(diagnostics),
  });
}

interface CellFragmentRequest {
  readonly cell: BlockGridCellLayout;
  readonly cursor: GridCellContinuation;
  readonly available: number;
  readonly full: number;
  readonly unitFull: number;
  readonly padding: number;
  readonly lineHeight: number;
  readonly force: boolean;
  readonly relaxKeep: boolean;
  readonly forcedBreakSourceKeys: ReadonlySet<string> | undefined;
}

function fragmentCell(input: CellFragmentRequest): CellFragment {
  const required = cellFitHeight(input.cell, input.cursor, input);
  const avoid =
    !input.relaxKeep && input.cell.source.fragmentation?.breakInside !== "auto";
  if (
    avoid &&
    required > input.available + GEOMETRY_EPSILON &&
    required <= input.full + GEOMETRY_EPSILON
  ) {
    return cellResult(input.cursor, [], [], 0, false, false, false, []);
  }
  const candidate = constrainGridCellFragment({
    cell: input.cell,
    cursor: input.cursor,
    available: input.available,
    force: input.force,
    ...(input.forcedBreakSourceKeys === undefined
      ? {}
      : { forcedBreakSourceKeys: input.forcedBreakSourceKeys }),
    fragment: (available, force) =>
      fragmentCellContents({ ...input, available, force }),
  });
  if (
    !avoid ||
    required <= input.full + GEOMETRY_EPSILON ||
    !candidate.progress
  )
    return candidate;
  return Object.freeze({
    ...candidate,
    diagnostics: Object.freeze([
      ...candidate.diagnostics,
      diagnostic(
        "GRID_AVOID_RELAXED",
        input.cell.source.key,
        `The intact cell requires ${required}px but its effective full capacity is ${input.full}px`,
      ),
    ]),
  });
}

/**
 * Consume complete units of one cell flow. Block-start padding travels with
 * the first unit; block-end padding never decides whether a unit fits and is
 * truncated at the fragmentainer end, so a unit's placement does not depend on
 * whether later source content exists. A cell without blocks owns one
 * indivisible empty line box.
 */
function fragmentCellContents(input: CellFragmentRequest): CellFragment {
  const { cell, padding } = input;
  let cursor = input.cursor;
  let used = cursor.started ? 0 : padding;
  let progress = false;
  let forced = false;
  const blocks: BlockLayout[] = [];
  const occurrences: GridSourceOccurrence[] = [];
  const diagnostics: GridFragmentDiagnostic[] = [];
  // End padding truncates, so a full fragmentainer offers content all but
  // the block-start padding.
  const full = Math.max(0, input.full - padding);
  const unitFull = Math.max(0, input.unitFull - padding);
  if (cursor.blockIndex >= cell.blocks.length) {
    if (cursor.started)
      return cellResult(cursor, [], [], 0, false, true, false, []);
    const unit =
      stackedFlowBlockSize(0, padding, input.lineHeight) - 2 * padding;
    if (used + unit > input.available + GEOMETRY_EPSILON) {
      if (!input.force || unit <= unitFull + GEOMETRY_EPSILON)
        return cellResult(cursor, [], [], 0, false, false, false, []);
      diagnostics.push(
        diagnostic(
          "GRID_ATOM_OVERFLOW",
          cell.source.key,
          "An empty cell line exceeds the effective full capacity",
        ),
      );
    }
    used += unit;
    progress = true;
    cursor = Object.freeze({ ...cursor, started: true });
  }
  while (cursor.blockIndex < cell.blocks.length) {
    const source = cell.blocks[cursor.blockIndex]!;
    const blockStart = cursor.lineIndex === 0 && cursor.nested === undefined;
    const previous = cell.blocks[cursor.blockIndex - 1];
    const gap =
      blocks.length > 0 && blockStart && previous !== undefined
        ? Math.max(0, source.box.marginBox.y - bottom(previous.box.marginBox))
        : 0;
    const available = Math.max(0, input.available - used - gap);
    if (source.grid !== undefined) {
      const nested = fragmentGridBlock({
        block: source,
        availableBlockSize: available,
        fullBlockSize: full,
        unitFullBlockSize: unitFull,
        ...(cursor.nested === undefined ? {} : { continuation: cursor.nested }),
        forceProgress: input.force && !progress,
        ...(input.forcedBreakSourceKeys === undefined
          ? {}
          : { forcedBreakSourceKeys: input.forcedBreakSourceKeys }),
      });
      if (!nested.madeProgress || nested.block === undefined) {
        break;
      }
      diagnostics.push(...nested.diagnostics);
      const nestedBlock = translateGridFragmentBlock(
        nested.block,
        -cell.contentRect.x,
        used + gap,
      );
      blocks.push(nestedBlock);
      occurrences.push(
        ...translateGridOccurrences(
          nested.occurrences,
          [nested.block],
          [nestedBlock],
          -cell.contentRect.x,
          used + gap,
        ),
      );
      used += gap + nested.usedBlockSize;
      progress = true;
      cursor = Object.freeze({
        key: cell.source.key,
        started: true,
        blockIndex: nested.complete ? cursor.blockIndex + 1 : cursor.blockIndex,
        lineIndex: 0,
        ...(nested.next === undefined ? {} : { nested: nested.next }),
      });
      if (
        nested.forcedBreak ||
        nested.outerForcedBreak ||
        (nested.complete && input.forcedBreakSourceKeys?.has(source.key))
      )
        forced = true;
      if (!nested.complete || forced) {
        break;
      }
      continue;
    }

    const startLine = cursor.lineIndex;
    const top =
      startLine === 0 ? source.box.marginBox.y : source.lines[startLine]!.y;
    let endLine = startLine;
    let end = top;
    if (source.lines.length === 0) {
      end = bottom(source.box.marginBox);
    } else {
      while (endLine < source.lines.length) {
        const candidateEnd =
          endLine + 1 === source.lines.length
            ? bottom(source.box.marginBox)
            : source.lines[endLine]!.y + source.lines[endLine]!.height;
        if (candidateEnd - top > available + GEOMETRY_EPSILON) {
          break;
        }
        endLine += 1;
        end = candidateEnd;
        if (hasForcedSourceEnd(source, endLine, input.forcedBreakSourceKeys)) {
          forced = true;
          break;
        }
      }
    }
    const empty = source.lines.length === 0;
    const fits = empty
      ? end - top <= available + GEOMETRY_EPSILON
      : endLine > startLine;
    if (!fits) {
      const minimumEnd = empty
        ? end
        : startLine + 1 === source.lines.length
          ? bottom(source.box.marginBox)
          : source.lines[startLine]!.y + source.lines[startLine]!.height;
      const minimumSize = minimumEnd - top;
      if (
        !input.force ||
        progress ||
        minimumSize <= unitFull + GEOMETRY_EPSILON
      ) {
        break;
      }
      end = minimumEnd;
      endLine = empty ? 0 : startLine + 1;
      diagnostics.push(
        diagnostic(
          "GRID_ATOM_OVERFLOW",
          source.key,
          "One indivisible source unit exceeds the effective full capacity",
        ),
      );
    }
    const fragment = sliceLeaf(source, startLine, endLine, top, end);
    const dx = -cell.contentRect.x;
    const dy = used + gap - top;
    const translated = translateGridFragmentBlock(fragment, dx, dy);
    blocks.push(translated);
    occurrences.push(
      ...leafOccurrences(source, translated, startLine, endLine, "canonical"),
    );
    used += gap + end - top;
    progress = true;
    const blockComplete = empty || endLine >= source.lines.length;
    if (empty && input.forcedBreakSourceKeys?.has(source.key)) forced = true;
    cursor = Object.freeze({
      key: cell.source.key,
      started: true,
      blockIndex: blockComplete ? cursor.blockIndex + 1 : cursor.blockIndex,
      lineIndex: blockComplete ? 0 : endLine,
    });
    if (
      !blockComplete ||
      forced ||
      used >= input.available - GEOMETRY_EPSILON
    ) {
      break;
    }
  }
  const complete = cursor.started && cursor.blockIndex >= cell.blocks.length;
  if (complete && progress)
    used += Math.min(padding, Math.max(0, input.available - used));
  return cellResult(
    cursor,
    blocks,
    occurrences,
    progress ? used : 0,
    progress,
    complete,
    forced,
    diagnostics,
  );
}

function sliceLeaf(
  source: BlockLayout,
  start: number,
  end: number,
  top: number,
  bottomY: number,
): BlockLayout {
  const { marker, ...withoutMarker } = source;
  const lines = source.lines.slice(start, end);
  const startOffset = lines[0]?.startOffset ?? 0;
  const endOffset = lines.at(-1)?.endOffset ?? source.text.length;
  const box = sliceGridLeafBox(source.box, top, bottomY);
  const nativeTop = Math.min(top, ...lines.map((line) => line.nativeRect.y));
  const nativeBottom = Math.max(
    bottomY,
    ...lines.map((line) => bottom(line.nativeRect)),
  );
  const clipRect = Object.freeze({
    ...box.fragmentPaint!.clipRect,
    y: nativeTop,
    height: nativeBottom - nativeTop,
  });
  return Object.freeze({
    ...withoutMarker,
    ...(start === 0 && marker !== undefined ? { marker } : {}),
    lines: Object.freeze(lines),
    ...(source.visualLines === undefined
      ? {}
      : {
          visualLines: Object.freeze(
            source.visualLines.filter(
              (line) =>
                line.endOffset > startOffset && line.startOffset < endOffset,
            ),
          ),
        }),
    box: Object.freeze({
      ...box,
      contentClip: clipRect,
      fragmentPaint: Object.freeze({ ...box.fragmentPaint!, clipRect }),
    }),
    ...(source.atomRuns === undefined
      ? {}
      : {
          atomRuns: Object.freeze(
            source.atomRuns.filter(
              (atom) =>
                source.lines.length === 0 ||
                (atom.end > startOffset && atom.start < endOffset),
            ),
          ),
        }),
  });
}

function leafOccurrences(
  source: BlockLayout,
  fragment: BlockLayout,
  start: number,
  end: number,
  role: GridSourceOccurrence["role"],
): readonly GridSourceOccurrence[] {
  if (source.lines.length === 0) {
    return [
      Object.freeze({
        sourceBlock: source,
        fragmentBlock: fragment,
        sourceBlockKey: source.key,
        sourceRect: source.box.marginBox,
        fragmentRect: fragment.box.marginBox,
        startOffset: 0,
        endOffset: source.text.length,
        role,
      }),
    ];
  }
  return Object.freeze(
    source.lines.slice(start, end).map((line, index) =>
      Object.freeze({
        sourceBlock: source,
        fragmentBlock: fragment,
        sourceBlockKey: source.key,
        sourceRect: lineRect(line),
        fragmentRect: lineRect(fragment.lines[index]!),
        sourceLineIndex: start + index,
        fragmentLineIndex: index,
        startOffset: line.startOffset,
        endOffset: line.endOffset,
        role,
      }),
    ),
  );
}

function wholeBlockOccurrences(
  source: BlockLayout,
  fragment: BlockLayout,
  role: GridSourceOccurrence["role"],
): readonly GridSourceOccurrence[] {
  if (source.grid === undefined) {
    return leafOccurrences(source, fragment, 0, source.lines.length, role);
  }
  return source.grid.cells.flatMap((cell, cellIndex) =>
    cell.blocks.flatMap((child, blockIndex) =>
      wholeBlockOccurrences(
        child,
        fragment.grid!.cells[cellIndex]!.blocks[blockIndex]!,
        role,
      ),
    ),
  );
}

function createGridBlock(
  source: BlockLayout,
  cells: readonly BlockGridCellLayout[],
  rowOffsets: readonly number[],
  height: number,
  startsSource: boolean,
  endsSource: boolean,
): BlockLayout {
  const translatedBox = translateBlockBoxGeometry(
    source.box,
    -source.box.contentBox.x,
    -source.box.contentBox.y,
  );
  const { grid, ...base } = source;
  const rect = Object.freeze({ x: 0, y: 0, width: source.grid!.width, height });
  return Object.freeze({
    ...base,
    lines: Object.freeze([]),
    box: Object.freeze({
      ...translatedBox,
      marginBox: rect,
      borderBox: rect,
      paddingBox: rect,
      contentBox: rect,
      fragmentPaint: Object.freeze({
        sourceRect: rect,
        fragmentRect: rect,
        contentRect: rect,
        clipRect: rect,
        blockStart: startsSource ? "source" : "paint",
        blockEnd: endsSource ? "source" : "paint",
      }),
    }),
    grid: Object.freeze({
      ...grid!,
      height,
      rowOffsets: Object.freeze(rowOffsets),
      cells: Object.freeze(cells),
    }),
  });
}

function initialContinuation(
  block: BlockLayout,
  revision: string,
): GridContinuation {
  return Object.freeze({
    sourceKey: block.key,
    sourceRevision: revision,
    rowIndex: 0,
    rowMinimumRemaining: resolvedRowHeight(block, 0),
    cells: Object.freeze([]),
  });
}

function initialCell(cell: BlockGridCellLayout): GridCellContinuation {
  return Object.freeze({
    key: cell.source.key,
    blockIndex: 0,
    lineIndex: 0,
    started: false,
  });
}

function validateContinuation(
  block: BlockLayout,
  cursor: GridContinuation,
  revision: string,
): void {
  if (
    cursor.sourceKey !== block.key ||
    cursor.sourceRevision !== revision ||
    !Number.isInteger(cursor.rowIndex) ||
    cursor.rowIndex < 0 ||
    cursor.rowIndex >= block.grid!.rowOffsets.length ||
    !Number.isFinite(cursor.rowMinimumRemaining) ||
    cursor.rowMinimumRemaining < 0
  ) {
    throw new Error("Grid continuation does not belong to the measured source");
  }
  const seen = new Set<string>();
  const cellsByKey = gridSourceIndex(block.grid!).cellsByKey;
  for (const state of cursor.cells) {
    const cell = cellsByKey.get(state.key);
    if (
      seen.has(state.key) ||
      cell === undefined ||
      cell.source.row > cursor.rowIndex ||
      cell.source.row + (cell.source.rowSpan ?? 1) <= cursor.rowIndex ||
      !Number.isInteger(state.blockIndex) ||
      state.blockIndex < 0 ||
      state.blockIndex > cell.blocks.length ||
      !Number.isInteger(state.lineIndex) ||
      state.lineIndex < 0 ||
      (state.lineIndex > 0 &&
        state.lineIndex >=
          (cell.blocks[state.blockIndex]?.lines.length ?? 0)) ||
      (state.nested !== undefined &&
        cell.blocks[state.blockIndex]?.grid === undefined)
    ) {
      throw new Error("Invalid parallel cell continuation");
    }
    seen.add(state.key);
  }
}

interface CellMetrics {
  readonly padding: number;
  readonly lineHeight: number;
}

function cellMetrics(block: BlockLayout): CellMetrics {
  const grid = block.intrinsic.grid!;
  return { padding: grid.cellPadding, lineHeight: grid.lineHeight };
}

/** Natural remaining block size, including the block-end padding. */
function remainingCellHeight(
  cell: BlockGridCellLayout,
  cursor: GridCellContinuation,
  metrics: CellMetrics,
): number {
  const { padding } = metrics;
  if (cursor.blockIndex >= cell.blocks.length) {
    return cursor.started
      ? 0
      : stackedFlowBlockSize(0, padding, metrics.lineHeight);
  }
  const first = cell.blocks[cursor.blockIndex]!;
  const top =
    cursor.lineIndex > 0
      ? first.lines[cursor.lineIndex]!.y
      : first.box.marginBox.y;
  let height = bottom(cell.blocks.at(-1)!.box.marginBox) - top;
  if (cursor.nested !== undefined) {
    height -=
      first.box.marginBox.height - remainingGridHeight(first, cursor.nested);
  }
  return Math.max(0, height) + (cursor.started ? 0 : padding) + padding;
}

/** Size that must fit for the remaining flow to end here; end padding may truncate. */
function cellFitHeight(
  cell: BlockGridCellLayout,
  cursor: GridCellContinuation,
  metrics: CellMetrics,
): number {
  const natural = remainingCellHeight(cell, cursor, metrics);
  return natural === 0 ? 0 : natural - metrics.padding;
}

function remainingGridHeight(
  block: BlockLayout,
  cursor: GridContinuation,
): number {
  const grid = block.grid!;
  const sourceIndex = gridSourceIndex(grid);
  const prior = new Map(cursor.cells.map((cell) => [cell.key, cell]));
  let total = 0;
  for (let row = cursor.rowIndex; row < grid.rowOffsets.length - 1; row += 1) {
    let height =
      row === cursor.rowIndex
        ? cursor.rowMinimumRemaining
        : resolvedRowHeight(block, row);
    for (const cell of sourceIndex.rows[row]!.activeCells) {
      height = Math.max(
        height,
        remainingCellHeight(
          cell,
          prior.get(cell.source.key) ?? initialCell(cell),
          cellMetrics(block),
        ) /
          (cell.source.row +
            (cell.source.rowSpan ?? 1) -
            Math.max(cursor.rowIndex, cell.source.row)),
      );
    }
    total += height;
  }
  const prefix = grid.continuationPrefixRows;
  if (
    prefix !== undefined &&
    cursor.rowIndex >= prefix.endRow &&
    cursor.rowIndex < grid.rowOffsets.length - 1 &&
    !sourceIndex.rows[prefix.endRow - 1]?.spanningCells.some(
      (cell) => cell.source.row + (cell.source.rowSpan ?? 1) > prefix.endRow,
    )
  ) {
    // The parent's capacity plan must include the child's next physical
    // prefix, rather than treating its remaining source body as the whole
    // continuation. Otherwise a short final tail spuriously loses its header.
    total +=
      grid.rowOffsets[prefix.endRow]! - grid.rowOffsets[prefix.startRow]!;
  }
  return (
    total +
    (block.structuralContainer
      ? createBlockBoxGeometry(block.box.style, block.box.contentBox.width, 0)
          .marginBox.height
      : 0)
  );
}

/**
 * Identity of one immutable measured grid source. A continuation addresses
 * cell blocks and lines of exactly this layout object; a relayout produces a
 * new object, so a continuation can never be applied to different geometry.
 * The token is constant-size and is not copied from source text.
 */
export function gridSourceRevision(block: BlockLayout): string {
  let revision = sourceRevisions.get(block);
  if (revision === undefined) {
    nextSourceRevision += 1;
    revision = `grid-source:${nextSourceRevision.toString(36)}`;
    sourceRevisions.set(block, revision);
  }
  return revision;
}

/** Stable identity of every parallel progress coordinate of a continuation. */
export function gridContinuationIdentity(
  grid: GridContinuation,
): StableIdentityValue {
  return [
    grid.sourceKey,
    grid.rowIndex,
    grid.rowMinimumRemaining,
    grid.cells.map((cell) => [
      cell.key,
      cell.blockIndex,
      cell.lineIndex,
      cell.started,
      cell.nested === undefined ? null : gridContinuationIdentity(cell.nested),
    ]),
  ];
}

/**
 * Source progress between two continuations of one grid: a completed row or
 * any cell cursor moving, including inside nested grids. Unconsumed minimum
 * row height is not source progress.
 */
function gridCursorAdvanced(
  before: GridContinuation,
  after: GridContinuation,
): boolean {
  if (before.rowIndex !== after.rowIndex) return true;
  const previous = new Map(before.cells.map((cell) => [cell.key, cell]));
  return after.cells.some((cell) => {
    const prior = previous.get(cell.key);
    if (prior === undefined)
      return (
        cell.started ||
        cell.blockIndex > 0 ||
        cell.lineIndex > 0 ||
        cell.nested !== undefined
      );
    if (
      prior.started !== cell.started ||
      prior.blockIndex !== cell.blockIndex ||
      prior.lineIndex !== cell.lineIndex
    )
      return true;
    if (prior.nested === undefined || cell.nested === undefined)
      return prior.nested !== cell.nested;
    return gridCursorAdvanced(prior.nested, cell.nested);
  });
}

/** Materialize an ordinary continuous source range alongside grid fragments. */
export function fragmentLeafBlockRange(
  block: BlockLayout,
  sourceStart: number,
  sourceEnd: number,
): Readonly<{
  block: BlockLayout;
  occurrences: readonly GridSourceOccurrence[];
  usedBlockSize: number;
}> {
  if (block.grid !== undefined)
    throw new TypeError("Leaf range helper cannot fragment a grid");
  const first = block.lines.findIndex(
    (line) =>
      line.y >= sourceStart - GEOMETRY_EPSILON &&
      line.y + line.height <= sourceEnd + GEOMETRY_EPSILON,
  );
  const start = first < 0 ? 0 : first;
  let end = start;
  while (
    end < block.lines.length &&
    block.lines[end]!.y + block.lines[end]!.height <=
      sourceEnd + GEOMETRY_EPSILON
  )
    end += 1;
  const sliced = sliceLeaf(block, start, end, sourceStart, sourceEnd);
  const fragment = translateGridFragmentBlock(sliced, 0, -sourceStart);
  return Object.freeze({
    block: fragment,
    occurrences: leafOccurrences(block, fragment, start, end, "canonical"),
    usedBlockSize: sourceEnd - sourceStart,
  });
}

function hasForcedSourceEnd(
  block: BlockLayout,
  endLine: number,
  keys: ReadonlySet<string> | undefined,
): boolean {
  if (keys === undefined) return false;
  if (endLine === block.lines.length && keys.has(block.key)) return true;
  const line = block.lines[endLine - 1]!;
  return (block.sourceRanges ?? []).some(
    (range) =>
      keys.has(range.key) &&
      range.end > line.startOffset &&
      range.end <= line.endOffset,
  );
}

function cellBoundary(
  cell: BlockGridCellLayout,
  cursor: GridCellContinuation,
): BlockGridCellLayout["fragmentBoundary"] {
  const atEnd = cursor.blockIndex >= cell.blocks.length;
  const initialBlock = atEnd
    ? cell.blocks.at(-1)
    : cell.blocks[cursor.blockIndex];
  if (initialBlock === undefined) return undefined;
  let block: BlockLayout = initialBlock;
  let lineIndex = atEnd ? block.lines.length - 1 : cursor.lineIndex;
  if (!atEnd && cursor.nested !== undefined && block.grid !== undefined) {
    const state = cursor.nested.cells.find((candidate) => {
      const owner = block!.grid!.cells.find(
        (child) => child.source.key === candidate.key,
      );
      return owner !== undefined && candidate.blockIndex < owner.blocks.length;
    });
    const owner =
      state === undefined
        ? undefined
        : block.grid.cells.find((child) => child.source.key === state.key);
    if (owner !== undefined && state !== undefined)
      return cellBoundary(owner, state);
  }
  while (block.grid !== undefined) {
    const descendants: readonly BlockLayout[] = block.grid.cells.flatMap(
      (child) => child.blocks,
    );
    const child: BlockLayout | undefined = atEnd
      ? descendants.at(-1)
      : descendants[0];
    if (child === undefined) return undefined;
    block = child;
    lineIndex = atEnd ? block.lines.length - 1 : 0;
  }
  return Object.freeze({
    block,
    offset: atEnd
      ? (block.lines[lineIndex]?.displayEnd ?? block.text.length)
      : (block.lines[lineIndex]?.startOffset ?? 0),
    affinity: atEnd ? "upstream" : "downstream",
  });
}

function cellChromeOwnerRect(
  sourceHeight: number,
  fragment: LayoutRect,
  startsSource: boolean,
  endsSource: boolean,
): LayoutRect {
  const height = Math.max(sourceHeight, fragment.height);
  const offset = startsSource
    ? 0
    : endsSource
      ? height - fragment.height
      : (height - fragment.height) / 2;
  return Object.freeze({ ...fragment, y: fragment.y - offset, height });
}

function lineRect(line: BlockLine): LayoutRect {
  return Object.freeze({
    x: line.x,
    y: line.y,
    width: line.width,
    height: line.height,
  });
}

function bottom(rect: LayoutRect): number {
  return rect.y + rect.height;
}

function diagnostic(
  code: GridFragmentDiagnostic["code"],
  ownerKey: string,
  message: string,
): GridFragmentDiagnostic {
  return Object.freeze({ code, ownerKey, message });
}

function emptyRow(
  cursors: readonly GridCellContinuation[],
  minimumRemaining: number,
  diagnostics: readonly GridFragmentDiagnostic[] = [],
): RowFragment {
  const render = (): RenderedRow =>
    Object.freeze({ cells: Object.freeze([]), occurrences: Object.freeze([]) });
  return Object.freeze({
    ...render(),
    render,
    cursors,
    height: 0,
    contentBlockSize: 0,
    minimumRemaining,
    complete: false,
    progress: false,
    advanced: false,
    forced: false,
    diagnostics: Object.freeze(diagnostics),
  });
}

function cellResult(
  cursor: GridCellContinuation,
  blocks: readonly BlockLayout[],
  occurrences: readonly GridSourceOccurrence[],
  used: number,
  progress: boolean,
  complete: boolean,
  forced: boolean,
  diagnostics: readonly GridFragmentDiagnostic[],
): CellFragment {
  return Object.freeze({
    cursor,
    blocks: Object.freeze(blocks),
    occurrences: Object.freeze(occurrences),
    used,
    progress,
    complete,
    forced,
    diagnostics: Object.freeze(diagnostics),
  });
}

function deferred(
  next: GridContinuation,
  diagnostics: readonly GridFragmentDiagnostic[],
  deferredBlockSize: number,
): GridFragmentResult {
  return Object.freeze({
    ...result(undefined, next, [], diagnostics, false, false),
    deferredBlockSize,
  });
}

/**
 * Lower bound of the capacity that admits the next source unit: the smallest
 * next unit among the current row's cell flows, with its block-start padding.
 */
function nextUnitBlockSize(
  block: BlockLayout,
  cursor: GridContinuation | undefined,
): number {
  const grid = block.grid!;
  const rowIndex = cursor?.rowIndex ?? 0;
  const row = gridSourceIndex(grid).rows[rowIndex];
  if (row === undefined) return 0;
  const metrics = cellMetrics(block);
  const states = new Map((cursor?.cells ?? []).map((cell) => [cell.key, cell]));
  let size = Number.POSITIVE_INFINITY;
  for (const cell of row.activeCells) {
    const state = states.get(cell.source.key) ?? initialCell(cell);
    const lead = state.started ? 0 : metrics.padding;
    const source = cell.blocks[state.blockIndex];
    if (source === undefined) {
      if (!state.started) size = Math.min(size, lead + metrics.lineHeight);
      continue;
    }
    if (source.grid !== undefined) {
      size = Math.min(size, lead + nextUnitBlockSize(source, state.nested));
      continue;
    }
    const line = source.lines[state.lineIndex];
    const top = state.lineIndex === 0 ? source.box.marginBox.y : line!.y;
    const end =
      line === undefined || state.lineIndex + 1 === source.lines.length
        ? bottom(source.box.marginBox)
        : line.y + line.height;
    size = Math.min(size, lead + end - top);
  }
  return Number.isFinite(size) ? size : 0;
}

function result(
  block: BlockLayout | undefined,
  next: GridContinuation | undefined,
  occurrences: readonly GridSourceOccurrence[],
  diagnostics: readonly GridFragmentDiagnostic[],
  complete: boolean,
  madeProgress: boolean,
  forcedBreak = false,
): GridFragmentResult {
  return Object.freeze({
    ...(block === undefined ? {} : { block }),
    ...(next === undefined ? {} : { next }),
    usedBlockSize: block?.grid?.height ?? 0,
    occurrences: Object.freeze(occurrences),
    diagnostics: Object.freeze(diagnostics),
    complete,
    madeProgress,
    ...(forcedBreak ? { forcedBreak: true } : {}),
  });
}
