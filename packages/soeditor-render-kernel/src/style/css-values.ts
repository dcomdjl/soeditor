import type { CanvasTextShadow } from "./types.js";
import { splitCssTopLevel, splitCssTopLevelWhitespace } from "./css-scanner.js";

const ABSOLUTE_LENGTH_FACTORS: Readonly<Record<string, number>> = Object.freeze(
  {
    px: 1,
    pt: 96 / 72,
    pc: 16,
    in: 96,
    cm: 96 / 2.54,
    mm: 96 / 25.4,
    q: 96 / 101.6,
  },
);

export function parseCanvasAbsoluteLength(value: string): number | null {
  const match = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(px|pt|pc|in|cm|mm|q)?$/iu.exec(
    value.trim(),
  );
  if (match === null) {
    return null;
  }
  const amount = Number(match[1]);
  const unit = match[2]?.toLowerCase();
  if (!Number.isFinite(amount) || (unit === undefined && amount !== 0)) {
    return null;
  }
  return amount * (unit === undefined ? 1 : ABSOLUTE_LENGTH_FACTORS[unit]!);
}

/**
 * Parse the controlled text-shadow subset accepted by the SkParagraph bridge.
 *
 * It supports comma-separated shadows with two or three absolute lengths and
 * one optional opaque CSS color token. Missing color remains `currentColor`
 * until inherited glyph style is resolved.
 */
export function parseCanvasTextShadows(
  value: string,
): readonly CanvasTextShadow[] {
  const normalized = value.trim();
  if (normalized.toLowerCase() === "none") {
    return Object.freeze([]);
  }
  if (normalized.length === 0) {
    throw new SyntaxError("text-shadow must not be empty");
  }
  const groups = splitCssTopLevel(normalized, ",");
  if (groups.length > 64) {
    throw new RangeError("text-shadow supports at most 64 layers");
  }
  return Object.freeze(
    groups.map((group) => {
      const tokens = splitCssTopLevelWhitespace(group.trim());
      const lengths: number[] = [];
      const colors: string[] = [];
      for (const token of tokens) {
        const length = parseCanvasAbsoluteLength(token);
        if (length === null) {
          colors.push(token);
        } else {
          lengths.push(length);
        }
      }
      if (
        lengths.length < 2 ||
        lengths.length > 3 ||
        colors.length > 1 ||
        (lengths[2] !== undefined && lengths[2] < 0)
      ) {
        throw new SyntaxError(
          `Unsupported controlled text-shadow layer: ${group.trim()}`,
        );
      }
      return Object.freeze({
        color: colors[0] ?? "currentColor",
        offsetX: lengths[0]!,
        offsetY: lengths[1]!,
        blurRadius: lengths[2] ?? 0,
      });
    }),
  );
}
