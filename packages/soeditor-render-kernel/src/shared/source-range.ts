/** Source mapping of visual UTF-16 offsets in a laid-out block. */
export interface CanvasSourceRange {
  readonly key: string;
  readonly type: "text" | "element";
  readonly start: number;
  readonly end: number;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly mapping: "identity" | "anchor" | "node-boundary";
  readonly boundaryEdge?: "before" | "after";
}

/** Validate the complete source mapping; visual offsets never imply source offsets. */
export function assertCanvasSourceRange(range: CanvasSourceRange): void {
  if (
    typeof range.key !== "string" ||
    range.key.length === 0 ||
    (range.type !== "text" && range.type !== "element") ||
    ![range.start, range.end, range.sourceStart, range.sourceEnd].every(
      (offset) => Number.isSafeInteger(offset) && offset >= 0,
    ) ||
    range.end < range.start ||
    range.sourceEnd < range.sourceStart ||
    (range.mapping !== "identity" &&
      range.mapping !== "anchor" &&
      range.mapping !== "node-boundary")
  ) {
    throw new TypeError(
      "Canvas source range requires explicit valid source offsets and mapping",
    );
  }
  if (
    (range.mapping === "identity"
      ? range.sourceEnd - range.sourceStart !== range.end - range.start
      : range.sourceStart !== range.sourceEnd) ||
    (range.mapping === "node-boundary"
      ? range.type !== "element" ||
        (range.boundaryEdge !== "before" && range.boundaryEdge !== "after")
      : range.boundaryEdge !== undefined)
  ) {
    throw new TypeError("Canvas source range offsets do not match its mapping");
  }
}
