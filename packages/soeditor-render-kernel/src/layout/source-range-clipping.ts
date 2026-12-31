import { assertCanvasSourceRange } from "../shared/source-range.js";
import type { BlockSourceRange } from "./types.js";

/** Internal canonical range clipping shared by fragmentation and Scene ownership. */
export function clipSourceRanges(
  ranges: readonly BlockSourceRange[],
  start: number,
  end: number,
  includeEndBoundary: boolean,
): readonly BlockSourceRange[] {
  return Object.freeze(
    ranges.flatMap((range) => {
      assertCanvasSourceRange(range);
      const mapping = range.mapping;
      if (mapping === "anchor" || mapping === "node-boundary") {
        // Non-identity visual text maps to one semantic source point. Assign
        // the complete mapping to the line containing its canonical point;
        // clipping it into every intersecting line would duplicate source
        // ownership. `before`/anchor use the leading half-open boundary,
        // while `after` belongs to the line preceding its trailing boundary.
        const trailing =
          mapping === "node-boundary" && range.boundaryEdge === "after";
        const boundary = trailing ? range.end : range.start;
        const ownsBoundary = trailing
          ? (boundary > start && boundary <= end) ||
            (start === 0 && boundary === 0)
          : boundary >= start &&
            (boundary < end || (includeEndBoundary && boundary === end));
        return ownsBoundary ? [snapshotSourceRange(range)] : [];
      }
      if (range.start === range.end) {
        return range.start >= start &&
          (range.start < end || (includeEndBoundary && range.start === end))
          ? [snapshotSourceRange(range)]
          : [];
      }
      const clippedStart = Math.max(start, range.start);
      const clippedEnd = Math.min(end, range.end);
      // The final empty line owns the preceding source's declared endpoint,
      // even though that line contains no UTF-16 units of its own.
      if (
        clippedEnd <= clippedStart &&
        !(includeEndBoundary && start === end && range.end === end)
      ) {
        return [];
      }
      return [
        Object.freeze({
          ...range,
          start: clippedStart,
          end: clippedEnd,
          sourceStart: range.sourceStart + clippedStart - range.start,
          sourceEnd: range.sourceStart + clippedEnd - range.start,
        }),
      ];
    }),
  );
}

function snapshotSourceRange(range: BlockSourceRange): BlockSourceRange {
  assertCanvasSourceRange(range);
  return Object.freeze({
    key: range.key,
    type: range.type,
    start: range.start,
    end: range.end,
    sourceStart: range.sourceStart,
    sourceEnd: range.sourceEnd,
    mapping: range.mapping,
    ...(range.boundaryEdge === undefined
      ? {}
      : { boundaryEdge: range.boundaryEdge }),
  });
}
