import type { Paragraph } from "canvaskit-wasm";

import { TextIndexMap } from "@soeditor/render-kernel";
import type {
  ParagraphInput,
  ParagraphTextRun,
  TextStyleSpec,
} from "@soeditor/render-kernel";
import type { CanvasKitFontRegistry } from "./font-registry.js";
import type { NormalizedParagraphInput } from "./paragraph-input.js";

/** Only source-indexed geometry is exposed to artifact and caret consumers. */
export type ParagraphGeometry = Pick<
  Paragraph,
  | "getAlphabeticBaseline"
  | "getHeight"
  | "getMaxWidth"
  | "getMinIntrinsicWidth"
  | "getMaxIntrinsicWidth"
  | "getLineMetrics"
  | "getRectsForPlaceholders"
  | "getRectsForRange"
  | "getGlyphPositionAtCoordinate"
>;

type ValidatedInput = ParagraphInput & NormalizedParagraphInput;

const SOFT_BREAK = "\u200b";
const NO_BREAK = "\u2060";

/**
 * CanvasKit's ICU build exports setLineBreaksUtf16 as a no-op. Compile line
 * break decisions into its private text as U+200B (allow) or U+2060 (forbid),
 * leaving source and public offsets untouched. A native shaping cluster may
 * still span several opportunities.
 *
 * - `break-all`: Latin/number interiors and numeric decimal/group separators
 *   gain opportunities.
 * - `normal`: adjacent printable ASCII pairs involving punctuation follow the
 *   browser's fixed ASCII pair rule (see {@link browserAsciiPairBreaks}), which
 *   differs from plain UAX #14 (e.g. no break in `10/L`, a break after `-`).
 * - Browsers always allow a break after a space run, while UAX #14 keeps a
 *   space with following closing punctuation (`a )`, `a .5`) and with a
 *   preceding opening bracket (`( a`); those ASCII cases gain an opportunity.
 *
 * Other scripts, controls, emoji and whitespace keep ICU's own boundaries; in
 * particular, joining scripts are never split by styled markers. This is a
 * scoped backend capability, not a replacement Unicode line algorithm.
 */
export function compileParagraphBreaks(
  input: ValidatedInput,
  indexMap: TextIndexMap,
  clusterBoundaries?: ReadonlySet<number>,
): {
  readonly input: ValidatedInput;
  readonly indexMap: TextIndexMap;
  readonly projection: ParagraphBreakProjection | null;
} {
  const markers = new Map<number, string>();
  const boundaries = indexMap.graphemeBoundaries;
  const text = input.text;
  let runIndex = 0;
  const isBreakAll = (offset: number): boolean => {
    while (
      runIndex < input.runs.length &&
      input.runs[runIndex]!.end <= offset
    ) {
      runIndex += 1;
    }
    const run = input.runs[runIndex];
    return (
      (run !== undefined && run.start <= offset ? run.style : input.baseStyle)
        .wordBreak === "break-all"
    );
  };
  let previousEligible = false;
  let previousNumericSeparator = false;
  let previousNumber = false;
  let previousAscii = false;
  let previousSpace = false;
  let beforeSpaceRun = 0;
  for (let index = 0; index + 1 < boundaries.length; index += 1) {
    const start = boundaries[index]!;
    const end = boundaries[index + 1]!;
    const grapheme = text.slice(start, end);
    const enabled = isBreakAll(start);
    const eligible = enabled && /^[\p{Script=Latin}\p{N}]/u.test(grapheme);
    const number = enabled && /^\p{N}/u.test(grapheme);
    const ascii = end - start === 1 && isPrintableAscii(text.charCodeAt(start));
    const nativeBoundary =
      clusterBoundaries === undefined || clusterBoundaries.has(start);
    const space = grapheme === " ";
    if (previousSpace && !space) {
      if (
        nativeBoundary &&
        ((ascii && !isAsciiAlphanumeric(text.charCodeAt(start))) ||
          beforeSpaceRun === 0x28 ||
          beforeSpaceRun === 0x5b ||
          beforeSpaceRun === 0x7b)
      ) {
        markers.set(start, SOFT_BREAK);
      }
    } else if (enabled) {
      // Keep decimal/group separators attached to the preceding digit, while
      // allowing the following digits to fill the next line (e.g. "-12." / "34").
      if (
        ((previousEligible && eligible) ||
          (previousNumericSeparator && number)) &&
        nativeBoundary
      ) {
        markers.set(start, SOFT_BREAK);
      }
    } else if (previousAscii && ascii && nativeBoundary) {
      const before = text.charCodeAt(start - 1);
      const current = text.charCodeAt(start);
      if (!isAsciiAlphanumeric(before) || !isAsciiAlphanumeric(current)) {
        markers.set(
          start,
          browserAsciiPairBreaks(
            start >= 2 ? text.charCodeAt(start - 2) : 0,
            before,
            current,
          )
            ? SOFT_BREAK
            : NO_BREAK,
        );
      }
    }
    previousNumericSeparator =
      enabled && previousNumber && /^[.,]$/.test(grapheme);
    previousEligible = eligible;
    previousNumber = number;
    if (space && !previousSpace) {
      beforeSpaceRun = start > 0 ? text.charCodeAt(start - 1) : 0;
    }
    previousSpace = space;
    previousAscii = ascii;
  }
  if (markers.size === 0) return { input, indexMap, projection: null };
  const breaks = [...markers.keys()];

  const projection = new ParagraphBreakProjection(input.text, markers);
  let nativeInput: ValidatedInput = {
    ...input,
    text: projection.text,
    runs: input.runs.map((run) => ({
      ...run,
      start: projection.toNative(run.start),
      end: projection.toNative(run.end),
    })),
    placeholders: input.placeholders.map((placeholder) => ({
      ...placeholder,
      offset: projection.toNative(placeholder.offset),
    })),
  };
  if (paragraphHasLetterSpacing(input)) {
    nativeInput = {
      ...nativeInput,
      runs: removeSyntheticLetterSpacing(
        nativeInput,
        breaks.map((offset) => projection.toNative(offset, "end")),
      ),
    };
  }
  return {
    input: nativeInput,
    indexMap: new TextIndexMap(projection.text),
    projection,
  };
}

function isPrintableAscii(code: number): boolean {
  return code >= 0x21 && code <= 0x7e;
}

function isAsciiAlphanumeric(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a)
  );
}

/**
 * Chromium/WebKit decide breaks between two printable ASCII characters with a
 * fixed pair table instead of UAX #14 (Blink `LineBreakData::FillAscii` and
 * `ShouldBreakFast`): break before `( < [ {` and after `-` / `?`, except
 * after letters, digits and opening/prefix symbols and before closing or
 * separating punctuation. `-` before a digit breaks only after an
 * alphanumeric (`ABCD-1234`), keeping minus signs attached.
 */
export function browserAsciiPairBreaks(
  beforePrevious: number,
  previous: number,
  current: number,
): boolean {
  const before = String.fromCharCode(previous);
  const after = String.fromCharCode(current);
  if (before === "-" && current >= 0x30 && current <= 0x39) {
    return isAsciiAlphanumeric(beforePrevious);
  }
  if (")!,./:;?]}".includes(after)) return false;
  if ("$'(/<@[^_`{".includes(before) || isAsciiAlphanumeric(previous)) {
    return false;
  }
  if (before === "-") return after !== "$";
  if (before === "?") return after !== '"' && after !== "'";
  return "(<[{".includes(after);
}

export function paragraphHasLetterSpacing(input: ValidatedInput): boolean {
  return [input.baseStyle, ...input.runs.map((run) => run.style)].some(
    (style) => style.letterSpacing !== undefined && style.letterSpacing !== 0,
  );
}

function removeSyntheticLetterSpacing(
  input: ValidatedInput,
  markers: readonly number[],
): readonly ParagraphTextRun[] {
  const markerSet = new Set(markers);
  const boundaries = [
    ...new Set([
      0,
      input.text.length,
      ...input.runs.flatMap((run) => [run.start, run.end]),
      ...markers.flatMap((offset) => [offset, offset + 1]),
    ]),
  ].sort((a, b) => a - b);
  const result: ParagraphTextRun[] = [];
  let runIndex = 0;
  for (let index = 0; index + 1 < boundaries.length; index += 1) {
    const start = boundaries[index]!;
    const end = boundaries[index + 1]!;
    while (runIndex < input.runs.length && input.runs[runIndex]!.end <= start)
      runIndex += 1;
    const run = input.runs[runIndex];
    const style =
      run !== undefined && run.start <= start ? run.style : input.baseStyle;
    result.push({
      start,
      end,
      style: markerSet.has(start) ? { ...style, letterSpacing: 0 } : style,
    });
  }
  return result;
}

/** Native glyph offsets are UTF-8; the paragraph contract remains UTF-16. */
export function utf8ToUtf16Offsets(text: string): ReadonlyMap<number, number> {
  const utf8ToSource = new Map<number, number>([[0, 0]]);
  let utf8Offset = 0;
  let sourceOffset = 0;
  for (const character of text) {
    const codepoint = character.codePointAt(0)!;
    utf8Offset +=
      codepoint <= 0x7f
        ? 1
        : codepoint <= 0x7ff
          ? 2
          : codepoint <= 0xffff
            ? 3
            : 4;
    sourceOffset += character.length;
    utf8ToSource.set(utf8Offset, sourceOffset);
  }
  return utf8ToSource;
}

export function paragraphShapingProjection(
  native: Paragraph,
  input: ValidatedInput,
  registry: CanvasKitFontRegistry,
): {
  readonly input: ValidatedInput;
  readonly boundaries: ReadonlySet<number>;
} {
  const text = input.text;
  const utf8ToSource = utf8ToUtf16Offsets(text);
  const shaped = native.getShapedLines();
  try {
    const boundaries = new Set<number>();
    const fontBySource = new Map<number, string>();
    for (const line of shaped) {
      for (const run of line.runs) {
        const aliases = new Map<TextStyleSpec, string>();
        for (const [index, offset] of run.offsets.entries()) {
          const source = utf8ToSource.get(offset);
          if (source === undefined) continue;
          boundaries.add(source);
          if (index < run.glyphs.length && run.typeface !== null) {
            const style = sourceStyleAt(input, source);
            let alias = aliases.get(style);
            if (alias === undefined) {
              alias = registry.resolveTypefaceAlias(run.typeface, style);
              aliases.set(style, alias);
            }
            fontBySource.set(source, alias);
          }
        }
      }
    }
    const points = [
      ...new Set([
        0,
        text.length,
        ...fontBySource.keys(),
        ...input.runs.flatMap((run) => [run.start, run.end]),
      ]),
    ].sort((a, b) => a - b);
    const runs: ParagraphTextRun[] = [];
    let resolvedFamily: string | undefined;
    let runIndex = 0;
    let previousStyle: TextStyleSpec | undefined;
    let previousFamily: string | undefined;
    for (let index = 0; index + 1 < points.length; index += 1) {
      const start = points[index]!;
      const end = points[index + 1]!;
      resolvedFamily = fontBySource.get(start) ?? resolvedFamily;
      while (runIndex < input.runs.length && input.runs[runIndex]!.end <= start)
        runIndex += 1;
      const original = input.runs[runIndex];
      const style =
        original !== undefined && original.start <= start
          ? original.style
          : input.baseStyle;
      if (style === previousStyle && resolvedFamily === previousFamily) {
        runs[runs.length - 1] = { ...runs[runs.length - 1]!, end };
      } else {
        runs.push({
          start,
          end,
          style:
            resolvedFamily === undefined
              ? style
              : { ...style, fontFamilies: [resolvedFamily] },
        });
      }
      previousStyle = style;
      previousFamily = resolvedFamily;
    }
    return { input: { ...input, runs }, boundaries };
  } finally {
    // getShapedLines retains a native Typeface reference per returned run.
    for (const line of shaped)
      for (const run of line.runs) run.typeface?.delete();
  }
}

export function sourceStyleAt(
  input: ParagraphInput,
  offset: number,
): TextStyleSpec {
  const runs = input.runs;
  if (runs === undefined) return input.baseStyle;
  let low = 0;
  let high = runs.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (runs[middle]!.end <= offset) low = middle + 1;
    else high = middle;
  }
  const run = runs[low];
  return run !== undefined && run.start <= offset ? run.style : input.baseStyle;
}

export class ParagraphBreakProjection {
  readonly text: string;
  readonly #sourceToNative: readonly number[];
  readonly #nativeToSource: readonly number[];
  readonly #breaks: ReadonlyMap<number, string>;

  /** `markers` maps a source offset to the private character inserted before it. */
  constructor(text: string, markers: ReadonlyMap<number, string>) {
    this.#breaks = markers;
    const sourceToNative: number[] = [];
    const nativeToSource: number[] = [];
    const parts: string[] = [];
    let nativeOffset = 0;
    for (let offset = 0; offset <= text.length; offset += 1) {
      nativeToSource[nativeOffset] = offset;
      const marker = this.#breaks.get(offset);
      if (marker !== undefined) {
        parts.push(marker);
        nativeOffset += 1;
        nativeToSource[nativeOffset] = offset;
      }
      sourceToNative[offset] = nativeOffset;
      if (offset < text.length) {
        parts.push(text[offset]!);
        nativeOffset += 1;
      }
    }
    this.text = parts.join("");
    this.#sourceToNative = sourceToNative;
    this.#nativeToSource = nativeToSource;
  }

  toNative(offset: number, edge: "start" | "end" = "start"): number {
    return (
      this.#sourceToNative[offset]! -
      (edge === "end" && this.#breaks.has(offset) ? 1 : 0)
    );
  }

  toSource(offset: number): number {
    return this.#nativeToSource[offset]!;
  }
}

export function createParagraphGeometry(
  native: Paragraph,
  projection: ParagraphBreakProjection | null,
): ParagraphGeometry {
  if (projection === null) return native;
  return {
    getAlphabeticBaseline: () => native.getAlphabeticBaseline(),
    getHeight: () => native.getHeight(),
    getMaxWidth: () => native.getMaxWidth(),
    getMinIntrinsicWidth: () => native.getMinIntrinsicWidth(),
    getMaxIntrinsicWidth: () => native.getMaxIntrinsicWidth(),
    getRectsForPlaceholders: () => native.getRectsForPlaceholders(),
    getLineMetrics: () =>
      native.getLineMetrics().map((line) => ({
        ...line,
        startIndex: projection.toSource(line.startIndex),
        endIndex: projection.toSource(line.endIndex),
        endExcludingWhitespaces: projection.toSource(
          line.endExcludingWhitespaces,
        ),
        endIncludingNewline: projection.toSource(line.endIncludingNewline),
      })),
    getRectsForRange: (start, end, heightStyle, widthStyle) =>
      start === end
        ? []
        : native.getRectsForRange(
            projection.toNative(start),
            projection.toNative(end, "end"),
            heightStyle,
            widthStyle,
          ),
    getGlyphPositionAtCoordinate: (x, y) => {
      const hit = native.getGlyphPositionAtCoordinate(x, y);
      return { ...hit, pos: projection.toSource(hit.pos) };
    },
  };
}
