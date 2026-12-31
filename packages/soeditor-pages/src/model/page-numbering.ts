import { isRecord } from "./page-format.js";

export const PAGE_NUMBER_FORMATS = Object.freeze([
  "decimal",
  "lower-roman",
  "upper-roman",
  "chinese-simplified",
] as const);

export type PageNumberFormat = (typeof PAGE_NUMBER_FORMATS)[number];
export type PageNumberingMode = "continue" | "restart";

/**
 * Persistent section-level page numbering policy.
 *
 * `continue` carries the logical page counter from the preceding section
 * (starting at `startAt` on section 0); `restart` resets the section's first
 * physical page number to `startAt` (supporting EMR continuation printing and
 * front-matter / body separation).
 */
export interface PageNumbering {
  readonly mode: PageNumberingMode;
  readonly startAt: number;
  readonly format: PageNumberFormat;
}

export type PageNumberingInput = Partial<PageNumbering>;

export const DEFAULT_PAGE_NUMBERING: PageNumbering = Object.freeze({
  mode: "continue",
  startAt: 1,
  format: "decimal",
});

export function isPageNumberFormat(value: unknown): value is PageNumberFormat {
  return (
    value === "decimal" ||
    value === "lower-roman" ||
    value === "upper-roman" ||
    value === "chinese-simplified"
  );
}

export function isPageNumberingMode(
  value: unknown,
): value is PageNumberingMode {
  return value === "continue" || value === "restart";
}

export function normalizePageNumbering(
  input: PageNumberingInput | PageNumbering = {},
): PageNumbering {
  if (!isRecord(input)) {
    throw new TypeError("Page numbering must be an object");
  }
  for (const key of Object.keys(input)) {
    if (key !== "mode" && key !== "startAt" && key !== "format") {
      throw new TypeError(`Unknown page numbering property ${key}`);
    }
  }
  const mode = input.mode ?? DEFAULT_PAGE_NUMBERING.mode;
  if (!isPageNumberingMode(mode)) {
    throw new TypeError('Page numbering mode must be "continue" or "restart"');
  }
  const startAt = input.startAt ?? DEFAULT_PAGE_NUMBERING.startAt;
  if (
    typeof startAt !== "number" ||
    !Number.isInteger(startAt) ||
    startAt < 1 ||
    startAt > 999_999
  ) {
    throw new RangeError(
      "Page numbering startAt must be an integer between 1 and 999999",
    );
  }
  const format = input.format ?? DEFAULT_PAGE_NUMBERING.format;
  if (!isPageNumberFormat(format)) {
    throw new TypeError(`Unsupported page number format: ${String(format)}`);
  }
  if (
    mode === DEFAULT_PAGE_NUMBERING.mode &&
    startAt === DEFAULT_PAGE_NUMBERING.startAt &&
    format === DEFAULT_PAGE_NUMBERING.format
  ) {
    return DEFAULT_PAGE_NUMBERING;
  }
  return Object.freeze({ mode, startAt, format });
}

export function parsePageNumbering(value: unknown): PageNumbering {
  if (value === undefined) {
    return DEFAULT_PAGE_NUMBERING;
  }
  return normalizePageNumbering(value as PageNumberingInput);
}

export function pageNumberingsEqual(
  left: PageNumbering,
  right: PageNumbering,
): boolean {
  return (
    left === right ||
    (left.mode === right.mode &&
      left.startAt === right.startAt &&
      left.format === right.format)
  );
}

const ROMAN_NUMERALS: readonly (readonly [number, string])[] = Object.freeze([
  [1000, "M"],
  [900, "CM"],
  [500, "D"],
  [400, "CD"],
  [100, "C"],
  [90, "XC"],
  [50, "L"],
  [40, "XL"],
  [10, "X"],
  [9, "IX"],
  [5, "V"],
  [4, "IV"],
  [1, "I"],
]);

const CHINESE_DIGITS = [
  "零",
  "一",
  "二",
  "三",
  "四",
  "五",
  "六",
  "七",
  "八",
  "九",
];
const CHINESE_UNITS = ["", "十", "百", "千", "万"];

/** Format a positive integer page number according to the section/field format. */
export function formatPageNumber(
  value: number,
  format: PageNumberFormat = "decimal",
): string {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError("Page number must be a non-negative integer");
  }
  if (format === "decimal" || value === 0) {
    return String(value);
  }
  if (format === "upper-roman" || format === "lower-roman") {
    if (value > 3999) {
      return String(value);
    }
    let remaining = value;
    let output = "";
    for (const [amount, symbol] of ROMAN_NUMERALS) {
      while (remaining >= amount) {
        output += symbol;
        remaining -= amount;
      }
    }
    return format === "lower-roman" ? output.toLowerCase() : output;
  }
  if (value > 99_999) {
    return String(value);
  }
  return formatChineseSimplified(value);
}

function formatChineseSimplified(value: number): string {
  const digits = String(value)
    .split("")
    .map((character) => Number(character));
  const length = digits.length;
  let result = "";
  let zeroPending = false;
  for (let index = 0; index < length; index += 1) {
    const digit = digits[index]!;
    const unitIndex = length - 1 - index;
    if (digit === 0) {
      zeroPending = result.length > 0;
      continue;
    }
    if (zeroPending) {
      result += CHINESE_DIGITS[0];
      zeroPending = false;
    }
    // Natural Chinese phrasing omits the leading "一" for 10..19 ("十", "十五").
    if (!(digit === 1 && unitIndex === 1 && result.length === 0)) {
      result += CHINESE_DIGITS[digit];
    }
    result += CHINESE_UNITS[unitIndex];
  }
  return result;
}
