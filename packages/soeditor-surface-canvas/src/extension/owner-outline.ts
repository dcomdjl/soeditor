/** Visible line fragments in one coordinate space and one physical occurrence. */
export interface InlineOwnerOutlineRect {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

type Interval = readonly [number, number];
type Point = readonly [number, number];
interface Edge {
  readonly start: Point;
  readonly end: Point;
  readonly direction: number;
}

/** Paint-only union contour, shared by native DOM and Canvas owner feedback. */
export function createInlineOwnerOutlinePath(
  rects: readonly InlineOwnerOutlineRect[],
  outset: number,
  radius = 0,
): string {
  const boxes = rects
    .filter((rect) => rect.right > rect.left && rect.bottom > rect.top)
    .map((rect) => ({
      left: rect.left - outset,
      right: rect.right + outset,
      top: rect.top - outset,
      bottom: rect.bottom + outset,
    }));
  if (boxes.length === 0) return "";
  if (boxes.length === 1 && radius > 0) {
    const { left, right, top, bottom } = boxes[0]!;
    const r = Math.min(radius, (right - left) / 2, (bottom - top) / 2);
    return [
      `M ${left + r} ${top}`,
      `H ${right - r}`,
      `Q ${right} ${top} ${right} ${top + r}`,
      `V ${bottom - r}`,
      `Q ${right} ${bottom} ${right - r} ${bottom}`,
      `H ${left + r}`,
      `Q ${left} ${bottom} ${left} ${bottom - r}`,
      `V ${top + r}`,
      `Q ${left} ${top} ${left + r} ${top}`,
      "Z",
    ].join(" ");
  }

  // Sweep horizontal slabs. Their interval differences are exactly the exposed
  // horizontal edges; merged intervals avoid duplicate/bidi fragment seams.
  const ys = [...new Set(boxes.flatMap((box) => [box.top, box.bottom]))].sort(
    (a, b) => a - b,
  );
  const edges: Edge[] = [];
  const add = (start: Point, end: Point, direction: number) => {
    edges.push({ start, end, direction });
  };
  let previous: Interval[] = [];
  for (const [index, y] of ys.entries()) {
    const bottom = ys[index + 1];
    const current =
      bottom === undefined
        ? []
        : mergeIntervals(
            boxes
              .filter((box) => box.top <= y && box.bottom >= bottom)
              .map((box): Interval => [box.left, box.right]),
          );
    for (const [left, right] of subtractIntervals(current, previous))
      add([left, y], [right, y], 0);
    for (const [left, right] of subtractIntervals(previous, current))
      add([right, y], [left, y], 2);
    if (bottom !== undefined) {
      for (const [left, right] of current) {
        add([right, y], [right, bottom], 1);
        add([left, bottom], [left, y], 3);
      }
    }
    previous = current;
  }

  const starts = new Map<string, Edge[]>();
  for (const edge of edges) {
    const key = pointKey(edge.start);
    const outgoing = starts.get(key) ?? [];
    outgoing.push(edge);
    starts.set(key, outgoing);
  }
  const remaining = new Set(edges);
  const commands: string[] = [];
  for (const first of edges) {
    if (!remaining.has(first)) continue;
    commands.push(`M ${first.start[0]} ${first.start[1]}`);
    let edge = first;
    while (true) {
      remaining.delete(edge);
      commands.push(
        edge.direction % 2 === 0 ? `H ${edge.end[0]}` : `V ${edge.end[1]}`,
      );
      if (pointKey(edge.end) === pointKey(first.start)) break;
      const candidates = (starts.get(pointKey(edge.end)) ?? []).filter((next) =>
        remaining.has(next),
      );
      // At a corner-only contact, turn right to close each component separately.
      const next = candidates.sort(
        (a, b) => turnOrder(edge, a) - turnOrder(edge, b),
      )[0];
      if (next === undefined)
        throw new Error("Owner outline has an open contour");
      edge = next;
    }
    commands.push("Z");
  }
  return commands.join(" ");
}

function pointKey(point: Point): string {
  return `${point[0]},${point[1]}`;
}

function turnOrder(from: Edge, to: Edge): number {
  return (to.direction - from.direction + 3) % 4;
}

function mergeIntervals(intervals: Interval[]): Interval[] {
  const merged: Interval[] = [];
  for (const [left, right] of intervals.sort((a, b) => a[0] - b[0])) {
    const last = merged[merged.length - 1];
    if (last !== undefined && left <= last[1])
      merged[merged.length - 1] = [last[0], Math.max(last[1], right)];
    else merged.push([left, right]);
  }
  return merged;
}

function subtractIntervals(
  source: readonly Interval[],
  cover: readonly Interval[],
): Interval[] {
  const result: Interval[] = [];
  for (const [left, right] of source) {
    let start = left;
    for (const [coverLeft, coverRight] of cover) {
      if (coverRight <= start) continue;
      if (coverLeft >= right) break;
      if (coverLeft > start) result.push([start, coverLeft]);
      start = Math.max(start, coverRight);
      if (start >= right) break;
    }
    if (start < right) result.push([start, right]);
  }
  return result;
}
