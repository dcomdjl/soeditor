import {
  resolveInlineCaretActionAtOffset,
  type InlineCaretAction,
  type InlineCaretPartPolicy,
} from "./inline-caret.js";

/** Which grapheme a shared caret offset belongs to (R4 seam ownership). */
export type InlineCaretAffinity = "upstream" | "downstream";

export type InlineCaretPhysicalSide = "left" | "right";

/**
 * Surface-local exact address of one resolved presentation/decoration caret
 * stop. It never enters EditorState; each Surface validates it against its own
 * current geometry before reuse.
 */
export interface InlineCaretStopAddress {
  readonly ownerKey: string;
  readonly boundaryKey: string;
  readonly partId: string;
  readonly textLength: number;
  readonly localOffset: number;
  readonly affinity: InlineCaretAffinity;
  readonly action: InlineCaretAction;
}

/** Engine-proven geometry of one caret occurrence, in engine coordinates. */
export interface InlineCaretStopGeometry {
  readonly x: number;
  readonly top: number;
  readonly bottom: number;
  /** Physical side whose grapheme owns this occurrence, if provable. */
  readonly ownsSide: InlineCaretPhysicalSide | null;
}

export interface InlineCaretVisualStop extends InlineCaretStopGeometry {
  /** Document order of the owning part inside its owner. */
  readonly partOrder: number;
  readonly localOffset: number;
}

export interface InlineCaretStopGroup<T extends InlineCaretVisualStop> {
  readonly x: number;
  readonly top: number;
  readonly bottom: number;
  readonly stops: readonly T[];
}

const SIDE_EPSILON = 0.25;
const GROUP_X_TOLERANCE = 0.75;
const GROUP_Y_TOLERANCE = 1;
const DISTANCE_EPSILON = 0.01;

/** The grapheme whose center lies on one side of the caret owns that side. */
export function sideOwnedByGrapheme(
  caretX: number,
  graphemeCenterX: number,
): InlineCaretPhysicalSide | null {
  return graphemeCenterX < caretX - SIDE_EPSILON
    ? "left"
    : graphemeCenterX > caretX + SIDE_EPSILON
      ? "right"
      : null;
}

/**
 * Order stops physically (line top, then x, then part/offset order) and merge
 * coincident occurrences into one visual caret group.
 */
export function groupInlineCaretStops<T extends InlineCaretVisualStop>(
  stops: readonly T[],
): readonly InlineCaretStopGroup<T>[] {
  const ordered = [...stops].sort(
    (left, right) =>
      left.top - right.top ||
      left.x - right.x ||
      left.partOrder - right.partOrder ||
      left.localOffset - right.localOffset,
  );
  const groups: Array<{
    x: number;
    top: number;
    bottom: number;
    stops: T[];
  }> = [];
  for (const stop of ordered) {
    const previous = groups.at(-1);
    if (
      previous !== undefined &&
      Math.abs(previous.x - stop.x) <= GROUP_X_TOLERANCE &&
      Math.abs(previous.top - stop.top) <= GROUP_Y_TOLERANCE &&
      Math.abs(previous.bottom - stop.bottom) <= GROUP_Y_TOLERANCE
    ) {
      previous.stops.push(stop);
      continue;
    }
    groups.push({
      x: stop.x,
      top: stop.top,
      bottom: stop.bottom,
      stops: [stop],
    });
  }
  return Object.freeze(
    groups.map((group) =>
      Object.freeze({
        x: group.x,
        top: group.top,
        bottom: group.bottom,
        stops: Object.freeze([...group.stops]),
      }),
    ),
  );
}

/**
 * One physical step through grouped stops. Entering the target group prefers
 * the stop owned by the side the caret approaches from.
 */
export function adjacentInlineCaretStop<T extends InlineCaretVisualStop>(
  groups: readonly InlineCaretStopGroup<T>[],
  isCurrent: (stop: T) => boolean,
  direction: InlineCaretPhysicalSide,
): T | null {
  const currentGroupIndex = groups.findIndex((group) =>
    group.stops.some(isCurrent),
  );
  if (currentGroupIndex < 0) return null;
  const targetGroup =
    groups[currentGroupIndex + (direction === "left" ? -1 : 1)];
  if (targetGroup === undefined) return null;
  const approachedSide = direction === "right" ? "left" : "right";
  return (
    targetGroup.stops.find((stop) => stop.ownsSide === approachedSide) ??
    targetGroup.stops[0] ??
    null
  );
}

/**
 * Pick the occurrence nearest a pointer: block-axis distance first, then
 * inline distance, then the occurrence owned by the pressed physical side.
 */
export function nearestInlineCaretOccurrence<T extends InlineCaretStopGeometry>(
  occurrences: readonly T[],
  x: number,
  y: number,
): T | null {
  if (occurrences.length === 0) return null;
  return (
    [...occurrences].sort((left, right) => {
      const blockDelta = blockDistance(left, y) - blockDistance(right, y);
      if (Math.abs(blockDelta) > DISTANCE_EPSILON) return blockDelta;
      const inlineDelta = Math.abs(x - left.x) - Math.abs(x - right.x);
      if (Math.abs(inlineDelta) > DISTANCE_EPSILON) return inlineDelta;
      const physicalSide = x < left.x - SIDE_EPSILON ? "left" : "right";
      const leftOwns = left.ownsSide === physicalSide ? 0 : 1;
      const rightOwns = right.ownsSide === physicalSide ? 0 : 1;
      return leftOwns - rightOwns;
    })[0] ?? null
  );
}

function blockDistance(occurrence: InlineCaretStopGeometry, y: number): number {
  return y < occurrence.top
    ? occurrence.top - y
    : y > occurrence.bottom
      ? y - occurrence.bottom
      : 0;
}

let cachedGraphemeSegmenter: Intl.Segmenter | null | undefined;

function sharedGraphemeSegmenter(): Intl.Segmenter | null {
  if (cachedGraphemeSegmenter !== undefined) {
    return cachedGraphemeSegmenter;
  }
  cachedGraphemeSegmenter =
    typeof Intl.Segmenter === "function"
      ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
      : null;
  return cachedGraphemeSegmenter;
}

/**
 * Compute extended grapheme cluster UTF-16 boundaries for one shaping context
 * using a shared `Intl.Segmenter`. Returns `null` when `Intl.Segmenter` is
 * unavailable so callers fail closed rather than splitting combining/ZWJ
 * clusters differently across Surfaces.
 */
export function extendedGraphemeBoundaries(
  value: string,
): readonly number[] | null {
  const segmenter = sharedGraphemeSegmenter();
  if (segmenter === null) {
    return null;
  }
  if (value.length === 0) {
    return Object.freeze([0]);
  }
  const boundaries = [0];
  for (const segment of segmenter.segment(value)) {
    const end = segment.index + segment.segment.length;
    if (end > boundaries[boundaries.length - 1]!) {
      boundaries.push(end);
    }
  }
  if (boundaries[boundaries.length - 1] !== value.length) {
    boundaries.push(value.length);
  }
  return Object.freeze(boundaries);
}

/**
 * Prove that `offset` is a legal extended-grapheme boundary inside
 * `contextText`. Both DOM and Canvas Surfaces share this validation rule.
 */
export function isInlineCaretGraphemeBoundary(
  contextText: string,
  offset: number,
  precomputedBoundaries?: readonly number[],
): boolean {
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > contextText.length
  ) {
    return false;
  }
  const boundaries =
    precomputedBoundaries ?? extendedGraphemeBoundaries(contextText);
  return boundaries !== null && binarySearchIncludes(boundaries, offset);
}

/**
 * Prove that both ends of a decoration/part span align with extended-grapheme
 * boundaries inside its full shaping context.
 */
export function isInlineCaretSpanGraphemeAligned(
  contextText: string,
  start: number,
  end: number,
  precomputedBoundaries?: readonly number[],
): boolean {
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end < start ||
    end > contextText.length
  ) {
    return false;
  }
  const boundaries =
    precomputedBoundaries ?? extendedGraphemeBoundaries(contextText);
  return (
    boundaries !== null &&
    binarySearchIncludes(boundaries, start) &&
    binarySearchIncludes(boundaries, end)
  );
}

function binarySearchIncludes(
  sorted: readonly number[],
  target: number,
): boolean {
  let low = 0;
  let high = sorted.length - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const value = sorted[middle]!;
    if (value === target) return true;
    if (value < target) low = middle + 1;
    else high = middle - 1;
  }
  return false;
}

/** Current state of the part an address names, as proven by one Surface. */
export interface InlineCaretPartSnapshot {
  readonly partId: string;
  readonly textLength: number;
  readonly policy: InlineCaretPartPolicy;
  /** The Surface proved the address affinity owns its offset in this part. */
  readonly affinityProven: boolean;
}

/**
 * A stored stop address stays valid only while its part keeps the same
 * identity and length, the affinity is still proven, and the part policy still
 * resolves the same action at the same local offset.
 */
export function isInlineCaretStopAddressCurrent(
  address: Pick<
    InlineCaretStopAddress,
    "partId" | "textLength" | "localOffset" | "action"
  >,
  part: InlineCaretPartSnapshot | null,
): boolean {
  return (
    part !== null &&
    part.affinityProven &&
    part.partId === address.partId &&
    part.textLength === address.textLength &&
    resolveInlineCaretActionAtOffset(
      part.policy,
      part.textLength,
      address.localOffset,
    ) === address.action
  );
}
