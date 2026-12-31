import {
  $getRoot,
  $isElementNode,
  $isTextNode,
  type EditorState,
  type LexicalNode,
} from "lexical";

import type {
  ResolvedSearchQueryOptions,
  SearchLogicalPoint,
  SearchMatch,
  SearchQueryError,
} from "../model/types.js";

interface SearchTextSegment {
  readonly key: string;
  readonly start: number;
  readonly end: number;
}

interface SearchTextUnit {
  readonly text: string;
  readonly segments: readonly SearchTextSegment[];
}

export interface SearchIndexResult {
  readonly matches: readonly SearchMatch[];
  readonly truncated: boolean;
  readonly error: SearchQueryError | null;
}

/**
 * Read source-backed matches from one immutable EditorState.
 *
 * Inline TextNodes in the same block are searchable as one unit, so a match
 * can cross formatting/link node splits. Block boundaries, explicit line
 * breaks and source-free atomic/decorator nodes terminate a unit.
 */
export function findSearchMatches(
  editorState: EditorState,
  query: string,
  options: ResolvedSearchQueryOptions,
  maxMatches: number,
): SearchIndexResult {
  if (query.length === 0) {
    return EMPTY_INDEX_RESULT;
  }
  const compiled = compileSearchExpression(query, options);
  if ("error" in compiled) {
    return Object.freeze({
      matches: Object.freeze([]),
      truncated: false,
      error: compiled.error,
    });
  }
  return editorState.read(() => {
    const matches: SearchMatch[] = [];
    let truncated = false;
    const expression = compiled.expression;
    for (const unit of collectSearchTextUnits()) {
      expression.lastIndex = 0;
      for (const result of unit.text.matchAll(expression)) {
        const start = result.index;
        const text = result[0];
        if (text.length === 0) {
          return Object.freeze({
            matches: Object.freeze([]),
            truncated: false,
            error: ZERO_LENGTH_REGULAR_EXPRESSION_ERROR,
          });
        }
        const end = start + text.length;
        if (
          options.wholeWord &&
          !hasWholeWordBoundaries(unit.text, start, end)
        ) {
          continue;
        }
        const anchor = pointAtStart(unit.segments, start);
        const focus = pointAtEnd(unit.segments, end);
        if (anchor === null || focus === null) {
          continue;
        }
        if (matches.length === maxMatches) {
          truncated = true;
          break;
        }
        matches.push(
          Object.freeze({
            id: JSON.stringify([
              anchor.key,
              anchor.offset,
              focus.key,
              focus.offset,
            ]),
            text,
            anchor,
            focus,
            captures: Object.freeze(
              result.slice(1).map((capture) => capture ?? null),
            ),
            namedCaptures: freezeNamedCaptures(result.groups),
          }),
        );
      }
      if (truncated) {
        break;
      }
    }
    return Object.freeze({
      matches: Object.freeze(matches),
      truncated,
      error: null,
    });
  });
}

const EMPTY_INDEX_RESULT: SearchIndexResult = Object.freeze({
  matches: Object.freeze([]),
  truncated: false,
  error: null,
});

const INVALID_REGULAR_EXPRESSION_ERROR: SearchQueryError = Object.freeze({
  code: "INVALID_REGULAR_EXPRESSION",
  message: "The regular expression is invalid.",
});

const ZERO_LENGTH_REGULAR_EXPRESSION_ERROR: SearchQueryError = Object.freeze({
  code: "ZERO_LENGTH_REGULAR_EXPRESSION",
  message:
    "Regular expressions that produce zero-length matches are unsupported.",
});

const WORD_CHARACTER = /[\p{L}\p{M}\p{N}\p{Pc}]/u;

function compileSearchExpression(
  query: string,
  options: ResolvedSearchQueryOptions,
): Readonly<{ expression: RegExp }> | Readonly<{ error: SearchQueryError }> {
  try {
    return Object.freeze({
      expression: new RegExp(
        options.useRegex ? query : escapeRegExp(query),
        options.matchCase ? "gu" : "giu",
      ),
    });
  } catch {
    return Object.freeze({ error: INVALID_REGULAR_EXPRESSION_ERROR });
  }
}

function hasWholeWordBoundaries(
  text: string,
  start: number,
  end: number,
): boolean {
  const first = codePointAt(text, start);
  const final = codePointBefore(text, end);
  const previous = codePointBefore(text, start);
  const next = codePointAt(text, end);
  return (
    isWordCharacter(first) &&
    isWordCharacter(final) &&
    !isWordCharacter(previous) &&
    !isWordCharacter(next)
  );
}

function codePointBefore(text: string, offset: number): string | null {
  if (offset <= 0) {
    return null;
  }
  const finalUnit = text.charCodeAt(offset - 1);
  const start =
    finalUnit >= 0xdc00 &&
    finalUnit <= 0xdfff &&
    offset >= 2 &&
    text.charCodeAt(offset - 2) >= 0xd800 &&
    text.charCodeAt(offset - 2) <= 0xdbff
      ? offset - 2
      : offset - 1;
  const point = text.codePointAt(start);
  return point === undefined ? null : String.fromCodePoint(point);
}

function codePointAt(text: string, offset: number): string | null {
  const point = text.codePointAt(offset);
  return point === undefined ? null : String.fromCodePoint(point);
}

function isWordCharacter(value: string | null): boolean {
  return value !== null && WORD_CHARACTER.test(value);
}

function freezeNamedCaptures(
  groups: Readonly<Record<string, string | undefined>> | undefined,
): Readonly<Record<string, string | null>> | null {
  if (groups === undefined) {
    return null;
  }
  return Object.freeze(
    Object.fromEntries(
      Object.entries(groups).map(([name, value]) => [name, value ?? null]),
    ),
  );
}

function* collectSearchTextUnits(): Generator<SearchTextUnit> {
  let text = "";
  let segments: SearchTextSegment[] = [];
  const flush = (): SearchTextUnit | null => {
    if (segments.length === 0) return null;
    const unit = { text, segments };
    text = "";
    segments = [];
    return unit;
  };
  // Walk siblings lazily: a match budget must not first materialize the entire
  // document. Explicit frames also avoid recursive descent on deep inline trees.
  const frames: { next: LexicalNode | null; boundary: boolean }[] = [
    { next: $getRoot().getFirstChild(), boundary: false },
  ];
  while (frames.length > 0) {
    const frame = frames.at(-1)!;
    const node = frame.next;
    if (node === null) {
      frames.pop();
      if (frame.boundary) {
        const unit = flush();
        if (unit !== null) yield unit;
      }
      continue;
    }
    frame.next = node.getNextSibling();
    if ($isTextNode(node)) {
      const value = node.getTextContent();
      if (value.length > 0) {
        const start = text.length;
        text += value;
        segments.push({ key: node.getKey(), start, end: text.length });
      }
    } else if ($isElementNode(node)) {
      const boundary = !node.isInline();
      if (boundary) {
        const unit = flush();
        if (unit !== null) yield unit;
      }
      frames.push({ next: node.getFirstChild(), boundary });
    } else {
      const unit = flush();
      if (unit !== null) yield unit;
    }
  }
  const unit = flush();
  if (unit !== null) yield unit;
}

function pointAtStart(
  segments: readonly SearchTextSegment[],
  offset: number,
): SearchLogicalPoint | null {
  return pointAtOffset(segments, offset, false);
}

function pointAtEnd(
  segments: readonly SearchTextSegment[],
  offset: number,
): SearchLogicalPoint | null {
  return pointAtOffset(segments, offset, true);
}

function pointAtOffset(
  segments: readonly SearchTextSegment[],
  offset: number,
  endBoundary: boolean,
): SearchLogicalPoint | null {
  let low = 0;
  let high = segments.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    const end = segments[middle]!.end;
    if (endBoundary ? end < offset : end <= offset) low = middle + 1;
    else high = middle;
  }
  const segment = segments[low];
  if (
    segment === undefined ||
    offset < segment.start ||
    (endBoundary && offset === segment.start)
  )
    return null;
  return Object.freeze({
    key: segment.key,
    offset: offset - segment.start,
    type: "text",
  });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}
