import type { CaretAffinity, ParagraphRange } from "./types.js";

export type IndexBias = "strict" | "floor" | "ceil";

export interface GraphemeSegment {
  readonly index: number;
}

export interface GraphemeSegmenter {
  segment(text: string): Iterable<GraphemeSegment>;
}

export interface TextIndexMapOptions {
  readonly segmenter?: GraphemeSegmenter;
}

/** UTF-16 code-point validation and extended-grapheme navigation. */
export class TextIndexMap {
  readonly #text: string;
  readonly #graphemeBoundaries: readonly number[];
  readonly #graphemeBoundarySet: ReadonlySet<number>;

  constructor(text: string, options: TextIndexMapOptions = {}) {
    this.#text = text;

    const segmenter = options.segmenter ?? defaultGraphemeSegmenter();
    const boundaries = new Set<number>([0, text.length]);
    for (const segment of segmenter.segment(text)) {
      assertIntegerInRange(segment.index, 0, text.length, "grapheme offset");
      if (splitsSurrogatePair(text, segment.index)) {
        throw new RangeError(
          `Grapheme segmenter returned a split-surrogate offset: ${segment.index}`,
        );
      }
      boundaries.add(segment.index);
    }
    this.#graphemeBoundaries = Object.freeze(
      Array.from(boundaries).sort((a, b) => a - b),
    );
    this.#graphemeBoundarySet = boundaries;
  }

  get text(): string {
    return this.#text;
  }

  get utf16Length(): number {
    return this.#text.length;
  }

  get graphemeBoundaries(): readonly number[] {
    return this.#graphemeBoundaries;
  }

  assertCodePointBoundary(offset: number): void {
    assertIntegerInRange(offset, 0, this.utf16Length, "UTF-16 offset");
    if (splitsSurrogatePair(this.#text, offset)) {
      throw new RangeError(`UTF-16 offset ${offset} splits a surrogate pair`);
    }
  }

  isGraphemeBoundary(offset: number): boolean {
    return (
      Number.isInteger(offset) &&
      offset >= 0 &&
      offset <= this.utf16Length &&
      this.#graphemeBoundarySet.has(offset)
    );
  }

  snapToGrapheme(offset: number, bias: IndexBias): number {
    assertIntegerInRange(offset, 0, this.utf16Length, "UTF-16 offset");
    if (this.#graphemeBoundarySet.has(offset)) {
      return offset;
    }
    if (bias === "strict") {
      throw new RangeError(
        `UTF-16 offset ${offset} is not an extended-grapheme boundary`,
      );
    }
    const insertion = lowerBound(this.#graphemeBoundaries, offset);
    if (bias === "ceil") {
      return this.#graphemeBoundaries[insertion] ?? this.utf16Length;
    }
    return this.#graphemeBoundaries[Math.max(0, insertion - 1)] ?? 0;
  }

  snapHit(offset: number, affinity: CaretAffinity): number {
    return this.snapToGrapheme(
      Math.max(0, Math.min(this.utf16Length, offset)),
      affinity === "upstream" ? "floor" : "ceil",
    );
  }

  normalizeRange(range: ParagraphRange): ParagraphRange {
    assertIntegerInRange(range.start, 0, this.utf16Length, "range start");
    assertIntegerInRange(range.end, 0, this.utf16Length, "range end");
    if (range.end < range.start) {
      throw new RangeError("Paragraph range end must not precede its start");
    }
    return Object.freeze({
      start: this.snapToGrapheme(range.start, "floor"),
      end: this.snapToGrapheme(range.end, "ceil"),
    });
  }
}

function defaultGraphemeSegmenter(): GraphemeSegmenter {
  if (typeof Intl.Segmenter !== "function") {
    throw new Error(
      "Intl.Segmenter is required for graphics grapheme-boundary mapping",
    );
  }
  return new Intl.Segmenter(undefined, { granularity: "grapheme" });
}

function splitsSurrogatePair(text: string, offset: number): boolean {
  const before = text.charCodeAt(offset - 1);
  const after = text.charCodeAt(offset);
  return (
    before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff
  );
}

function assertIntegerInRange(
  value: number,
  min: number,
  max: number,
  label: string,
): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(
      `${label} must be an integer in [${min}, ${max}], received ${value}`,
    );
  }
}

function lowerBound(values: readonly number[], target: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (values[middle]! < target) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}
