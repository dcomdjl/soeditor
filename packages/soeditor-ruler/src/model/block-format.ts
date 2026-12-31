import { $getState, $setState, createState, type ElementNode } from "lexical";

export interface RulerBlockFormat {
  /** Logical inline inset from the content start edge, in CSS pixels. */
  readonly startIndent: number;
  /**
   * Signed first-line offset relative to startIndent, in CSS pixels.
   * Positive values create a first-line indent; negative values create a
   * hanging indent.
   */
  readonly firstLineIndent: number;
  /** Logical inline inset from the content end edge, in CSS pixels. */
  readonly endIndent: number;
}

export interface RulerBlockFormatInput {
  readonly startIndent?: number;
  readonly firstLineIndent?: number;
  readonly endIndent?: number;
}

export const DEFAULT_RULER_BLOCK_FORMAT: RulerBlockFormat = Object.freeze({
  startIndent: 0,
  firstLineIndent: 0,
  endIndent: 0,
});

export const rulerBlockFormatState = createState("rulerBlockFormat", {
  parse: normalizeRulerBlockFormat,
  isEqual: rulerBlockFormatsEqual,
});

export function normalizeRulerBlockFormat(
  input: unknown = {},
): RulerBlockFormat {
  if (!isRecord(input)) {
    throw new TypeError("Ruler block format must be an object");
  }
  return Object.freeze({
    startIndent: rulerLength(input.startIndent ?? 0, "startIndent"),
    firstLineIndent: rulerSignedLength(
      input.firstLineIndent ?? 0,
      "firstLineIndent",
    ),
    endIndent: rulerLength(input.endIndent ?? 0, "endIndent"),
  });
}

export function rulerBlockFormatsEqual(
  left: RulerBlockFormat,
  right: RulerBlockFormat,
): boolean {
  return (
    left === right ||
    (left.startIndent === right.startIndent &&
      left.firstLineIndent === right.firstLineIndent &&
      left.endIndent === right.endIndent)
  );
}

function rulerSignedLength(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`Ruler ${name} must be a finite number`);
  }
  if (value < -20_000 || value > 20_000) {
    throw new RangeError(`Ruler ${name} must be between -20000 and 20000`);
  }
  return value;
}

export function $getRulerBlockFormat(node: ElementNode): RulerBlockFormat {
  return $getState(node, rulerBlockFormatState);
}

export function $setRulerBlockFormat(
  node: ElementNode,
  input: RulerBlockFormatInput | RulerBlockFormat,
): ElementNode {
  const previous = $getRulerBlockFormat(node);
  return $setState(
    node,
    rulerBlockFormatState,
    normalizeRulerBlockFormat({ ...previous, ...input }),
  ) as ElementNode;
}

function rulerLength(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`Ruler ${name} must be a finite number`);
  }
  if (value < 0 || value > 20_000) {
    throw new RangeError(`Ruler ${name} must be between 0 and 20000`);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
