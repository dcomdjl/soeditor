import { GEOMETRY_EPSILON } from "../shared/geometry.js";
import type { BlockGridCellLayout, BlockLayout } from "../layout/types.js";
import type {
  GridCellContinuation,
  GridContinuation,
  GridFragmentDiagnostic,
  GridSourceOccurrence,
} from "./grid-fragment-types.js";

interface CellCandidate {
  readonly cursor: GridCellContinuation;
  readonly used: number;
  readonly progress: boolean;
  readonly forced: boolean;
  readonly occurrences: readonly GridSourceOccurrence[];
  readonly diagnostics: readonly GridFragmentDiagnostic[];
}

/**
 * Minimum-unit constraints are proved over the actual parallel continuation,
 * including its remaining units. Recovery expands to a measured unit boundary
 * before committing a candidate; no text is shaped or cursor mutated here.
 */
export function constrainGridCellFragment<T extends CellCandidate>(input: {
  readonly cell: BlockGridCellLayout;
  readonly cursor: GridCellContinuation;
  readonly available: number;
  readonly force: boolean;
  readonly forcedBreakSourceKeys?: ReadonlySet<string>;
  readonly fragment: (capacity: number, force: boolean) => T;
}): T {
  const policy = input.cell.source.fragmentation;
  const minimumStart = policy?.minimumStartUnits ?? 1;
  const minimumEnd = policy?.minimumEndUnits ?? 1;
  let candidate = input.fragment(input.available, input.force);
  if (minimumStart <= 1 && minimumEnd <= 1) return candidate;

  const originalRemaining = remainingCellUnits(input.cell, input.cursor);
  if (originalRemaining === 0) return candidate;
  const hasBefore = totalCellUnits(input.cell) > originalRemaining;
  const canonicalCount = (value: T) =>
    value.occurrences.filter((occurrence) => occurrence.role === "canonical")
      .length;
  const valid = (value: T): boolean => {
    if (!value.progress) return false;
    const remaining = remainingCellUnits(input.cell, value.cursor);
    const required = Math.max(
      remaining > 0 ? minimumStart : 0,
      hasBefore ? minimumEnd : 0,
    );
    if (canonicalCount(value) < required) return false;
    if (remaining > 0 && remaining < minimumEnd) return false;
    const untilForced = unitsUntilForcedBoundary(
      input.cell,
      value.cursor,
      input.forcedBreakSourceKeys,
    );
    if (
      !value.forced &&
      untilForced !== undefined &&
      untilForced <
        Math.max(minimumEnd, untilForced < remaining ? minimumStart : 0)
    ) {
      return false;
    }
    return true;
  };
  if (valid(candidate)) return candidate;
  if (candidate.progress && candidate.forced) {
    return withConstraintDiagnostic(
      candidate,
      input.cell.source.key,
      "A forced cell boundary takes precedence over minimum-unit grouping",
    );
  }

  // A fitting maximal candidate may strand fewer than minimumEnd units.
  // Each retry removes at least one measured boundary from the candidate.
  let capacity = input.available;
  while (candidate.progress && canonicalCount(candidate) > 0) {
    const lastEnd = Math.max(
      ...candidate.occurrences
        .filter((occurrence) => occurrence.role === "canonical")
        .map(
          (occurrence) =>
            occurrence.fragmentRect.y + occurrence.fragmentRect.height,
        ),
    );
    const nextCapacity = Math.min(capacity, lastEnd) - GEOMETRY_EPSILON * 2;
    if (nextCapacity < 0 || nextCapacity >= capacity - GEOMETRY_EPSILON) break;
    capacity = nextCapacity;
    candidate = input.fragment(capacity, false);
    if (valid(candidate)) return candidate;
  }
  if (!input.force) return input.fragment(0, false);

  const whole = input.fragment(Number.POSITIVE_INFINITY, false);
  const boundaries = new Set(
    whole.occurrences
      .filter((occurrence) => occurrence.role === "canonical")
      .map(
        (occurrence) =>
          occurrence.fragmentRect.y + occurrence.fragmentRect.height,
      ),
  );
  boundaries.add(whole.used);
  for (const boundary of [...boundaries].sort((left, right) => left - right)) {
    if (boundary <= input.available + GEOMETRY_EPSILON) continue;
    const expanded = input.fragment(boundary, false);
    if (valid(expanded)) {
      return withConstraintDiagnostic(
        expanded,
        input.cell.source.key,
        "The minimum source-unit group exceeds this fragmentainer capacity",
      );
    }
  }
  // An explicit forced boundary may make the minimum numerically impossible.
  // It remains a real source boundary and wins, with an explicit diagnostic.
  return withConstraintDiagnostic(
    whole,
    input.cell.source.key,
    "The remaining source or forced boundary cannot satisfy minimum units",
  );
}

function withConstraintDiagnostic<T extends CellCandidate>(
  candidate: T,
  ownerKey: string,
  message: string,
): T {
  return Object.freeze({
    ...candidate,
    diagnostics: Object.freeze([
      ...candidate.diagnostics,
      Object.freeze({
        code: "GRID_MINIMUM_UNITS_CONSTRAINT" as const,
        ownerKey,
        message,
      }),
    ]),
  });
}

const unitCounts = new WeakMap<BlockLayout, number>();

function totalBlockUnits(block: BlockLayout): number {
  const cached = unitCounts.get(block);
  if (cached !== undefined) return cached;
  const count =
    block.grid === undefined
      ? Math.max(1, block.lines.length)
      : block.grid.cells.reduce((sum, cell) => sum + totalCellUnits(cell), 0);
  unitCounts.set(block, count);
  return count;
}

function totalCellUnits(cell: BlockGridCellLayout): number {
  return cell.blocks.reduce((sum, block) => sum + totalBlockUnits(block), 0);
}

function remainingCellUnits(
  cell: BlockGridCellLayout,
  cursor: GridCellContinuation,
): number {
  let count = 0;
  for (let index = cursor.blockIndex; index < cell.blocks.length; index += 1) {
    const block = cell.blocks[index]!;
    if (index !== cursor.blockIndex) {
      count += totalBlockUnits(block);
    } else if (cursor.nested !== undefined && block.grid !== undefined) {
      count += remainingGridUnits(block, cursor.nested);
    } else {
      count += totalBlockUnits(block) - cursor.lineIndex;
    }
  }
  return count;
}

function remainingGridUnits(
  block: BlockLayout,
  cursor: GridContinuation,
): number {
  return block.grid!.cells.reduce((sum, cell) => {
    if (cell.source.row + (cell.source.rowSpan ?? 1) <= cursor.rowIndex) {
      return sum;
    }
    const state = cursor.cells.find((entry) => entry.key === cell.source.key);
    return (
      sum +
      (state === undefined
        ? totalCellUnits(cell)
        : remainingCellUnits(cell, state))
    );
  }, 0);
}

function unitsUntilForcedBoundary(
  cell: BlockGridCellLayout,
  cursor: GridCellContinuation,
  keys: ReadonlySet<string> | undefined,
): number | undefined {
  let count = 0;
  for (let index = cursor.blockIndex; index < cell.blocks.length; index += 1) {
    const block = cell.blocks[index]!;
    if (block.grid !== undefined) {
      // The nested fragmenter proves its own parallel forced boundaries.
      count +=
        index === cursor.blockIndex && cursor.nested !== undefined
          ? remainingGridUnits(block, cursor.nested)
          : totalBlockUnits(block);
      if (keys?.has(block.key)) return count;
      continue;
    }
    if (block.lines.length === 0) {
      count += 1;
      if (keys?.has(block.key)) return count;
      continue;
    }
    const start = index === cursor.blockIndex ? cursor.lineIndex : 0;
    for (
      let lineIndex = start;
      lineIndex < block.lines.length;
      lineIndex += 1
    ) {
      const line = block.lines[lineIndex]!;
      count += 1;
      if (
        (block.sourceRanges ?? []).some(
          (range) =>
            keys?.has(range.key) &&
            range.end > line.startOffset &&
            range.end <= line.endOffset,
        ) ||
        (lineIndex + 1 === block.lines.length && keys?.has(block.key))
      ) {
        return count;
      }
    }
  }
  return undefined;
}
