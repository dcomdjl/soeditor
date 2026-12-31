export type WordAffinity = "upstream" | "downstream";

export type WordBoundaryKind = "word" | "whitespace" | "punctuation";

export interface WordBoundaryRange {
  readonly start: number;
  readonly end: number;
  readonly kind: WordBoundaryKind;
}

export interface WordBoundaryOptions {
  /** Optional BCP 47 locale forwarded to Intl.Segmenter (defaults to host locale). */
  readonly locale?: string;
  /**
   * Whether double-clicking a word also selects one immediately following
   * horizontal space. Defaults to `false` to match Google Docs behavior.
   */
  readonly selectTrailingWhitespace?: boolean;
}

interface WordSegment {
  readonly start: number;
  readonly end: number;
  readonly kind: WordBoundaryKind;
  readonly text: string;
}

const MAX_SEGMENTER_CACHE_SIZE = 16;
const segmenterCache = new Map<string, Intl.Segmenter>();

function getWordSegmenter(locale: string | undefined): Intl.Segmenter {
  const cacheKey = locale ?? "";
  const cached = segmenterCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }
  const segmenter = new Intl.Segmenter(locale, { granularity: "word" });
  if (segmenterCache.size >= MAX_SEGMENTER_CACHE_SIZE) {
    const oldestKey = segmenterCache.keys().next().value;
    if (oldestKey !== undefined) {
      segmenterCache.delete(oldestKey);
    }
  }
  segmenterCache.set(cacheKey, segmenter);
  return segmenter;
}

function classifySegment(segment: Intl.SegmentData): WordBoundaryKind {
  if (segment.isWordLike === true) {
    return "word";
  }
  if (/^\s+$/u.test(segment.segment)) {
    return "whitespace";
  }
  return "punctuation";
}

function buildSegments(
  text: string,
  locale: string | undefined,
): readonly WordSegment[] {
  const segmenter = getWordSegmenter(locale);
  const merged: WordSegment[] = [];
  for (const part of segmenter.segment(text)) {
    const kind = classifySegment(part);
    const start = part.index;
    const end = start + part.segment.length;
    const previous = merged.at(-1);
    if (
      previous !== undefined &&
      previous.kind === "whitespace" &&
      kind === "whitespace" &&
      previous.end === start
    ) {
      merged[merged.length - 1] = {
        start: previous.start,
        end,
        kind: "whitespace",
        text: previous.text + part.segment,
      };
    } else {
      merged.push({ start, end, kind, text: part.segment });
    }
  }
  return merged;
}

function maybeExtendTrailingWhitespace(
  segments: readonly WordSegment[],
  index: number,
  selectTrailingWhitespace: boolean,
): WordBoundaryRange {
  const chosen = segments[index]!;
  if (!selectTrailingWhitespace || chosen.kind !== "word") {
    return Object.freeze({
      start: chosen.start,
      end: chosen.end,
      kind: chosen.kind,
    });
  }
  const next = segments[index + 1];
  if (next !== undefined && next.kind === "whitespace") {
    const firstChar = next.text[0];
    if (firstChar === " " || firstChar === "\u00a0") {
      return Object.freeze({
        start: chosen.start,
        end: next.start + 1,
        kind: chosen.kind,
      });
    }
  }
  return Object.freeze({
    start: chosen.start,
    end: chosen.end,
    kind: chosen.kind,
  });
}

/**
 * Resolve the Google Docs-style double-click selection range inside one
 * contiguous text run.
 *
 * Rules:
 * - Uses Unicode UAX #29 word segmentation via `Intl.Segmenter`.
 * - Does not include trailing spaces by default (Google Docs behavior).
 * - Preserves contractions (`don't`), underscore identifiers (`foo_bar`),
 *   decimal/grouped numbers (`3.14`, `1,000`), and CJK word segmentation.
 * - Merges contiguous whitespace into one selectable whitespace run.
 * - On a boundary between a word and whitespace, prefers the adjacent word
 *   rather than selecting the single separating space.
 * - At the end of a non-empty run, selects the final segment.
 */
export function resolveWordBoundary(
  text: string,
  offset: number,
  affinity: WordAffinity = "downstream",
  options?: WordBoundaryOptions,
): WordBoundaryRange | null {
  if (text.length === 0) {
    return null;
  }
  const clamped = Math.max(0, Math.min(Math.trunc(offset), text.length));
  const segments = buildSegments(text, options?.locale);
  if (segments.length === 0) {
    return null;
  }
  const selectTrailingWhitespace = options?.selectTrailingWhitespace === true;

  if (clamped === 0) {
    return maybeExtendTrailingWhitespace(segments, 0, selectTrailingWhitespace);
  }
  if (clamped === text.length) {
    return maybeExtendTrailingWhitespace(
      segments,
      segments.length - 1,
      selectTrailingWhitespace,
    );
  }

  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index]!;
    if (segment.start < clamped && clamped < segment.end) {
      return maybeExtendTrailingWhitespace(
        segments,
        index,
        selectTrailingWhitespace,
      );
    }
    if (segment.end === clamped) {
      const nextIndex = index + 1;
      const next = segments[nextIndex];
      if (next === undefined) {
        return maybeExtendTrailingWhitespace(
          segments,
          index,
          selectTrailingWhitespace,
        );
      }
      const primaryIndex = affinity === "upstream" ? index : nextIndex;
      const secondaryIndex = affinity === "upstream" ? nextIndex : index;
      const primary = segments[primaryIndex]!;
      const secondary = segments[secondaryIndex]!;

      if (primary.kind === "word") {
        return maybeExtendTrailingWhitespace(
          segments,
          primaryIndex,
          selectTrailingWhitespace,
        );
      }
      if (primary.kind === "whitespace" && secondary.kind !== "whitespace") {
        return maybeExtendTrailingWhitespace(
          segments,
          secondaryIndex,
          selectTrailingWhitespace,
        );
      }
      return maybeExtendTrailingWhitespace(
        segments,
        primaryIndex,
        selectTrailingWhitespace,
      );
    }
  }

  return maybeExtendTrailingWhitespace(
    segments,
    segments.length - 1,
    selectTrailingWhitespace,
  );
}
