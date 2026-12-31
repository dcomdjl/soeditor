import {
  findCssTopLevel,
  splitCssTopLevel,
  parseCanvasAbsoluteLength,
  parseCanvasTextShadows,
} from "@soeditor/render-kernel";
import type {
  CanvasInlineFormattingContext,
  CanvasTextStyle,
} from "@soeditor/render-kernel";

const LEXICAL_BOLD = 1;
const LEXICAL_ITALIC = 1 << 1;
const LEXICAL_STRIKETHROUGH = 1 << 2;
const LEXICAL_UNDERLINE = 1 << 3;
const LEXICAL_CODE = 1 << 4;
const LEXICAL_SUBSCRIPT = 1 << 5;
const LEXICAL_SUPERSCRIPT = 1 << 6;
const LEXICAL_HIGHLIGHT = 1 << 7;
const LEXICAL_LOWERCASE = 1 << 8;
const LEXICAL_UPPERCASE = 1 << 9;
const LEXICAL_CAPITALIZE = 1 << 10;
const SUPPORTED_LEXICAL_FORMAT =
  LEXICAL_BOLD |
  LEXICAL_ITALIC |
  LEXICAL_STRIKETHROUGH |
  LEXICAL_UNDERLINE |
  LEXICAL_CODE |
  LEXICAL_SUBSCRIPT |
  LEXICAL_SUPERSCRIPT |
  LEXICAL_HIGHLIGHT;
const KNOWN_LEXICAL_FORMAT =
  SUPPORTED_LEXICAL_FORMAT |
  LEXICAL_LOWERCASE |
  LEXICAL_UPPERCASE |
  LEXICAL_CAPITALIZE;

const UNSUPPORTED_LEXICAL_FORMATS = Object.freeze([
  Object.freeze({ name: "lowercase", bit: LEXICAL_LOWERCASE }),
  Object.freeze({ name: "uppercase", bit: LEXICAL_UPPERCASE }),
  Object.freeze({ name: "capitalize", bit: LEXICAL_CAPITALIZE }),
] as const);

type UnsupportedLexicalTextFormat =
  (typeof UNSUPPORTED_LEXICAL_FORMATS)[number]["name"];

export type UnsupportedCanvasTextStyleEvidence =
  | Readonly<{
      kind: "format";
      formatBits: number;
      formats: readonly UnsupportedLexicalTextFormat[];
      unknownFormatBits: number;
    }>
  | Readonly<{
      kind: "property";
      property: string;
      value: string;
    }>;

/** Stable fail-closed signal for persisted text semantics Canvas cannot render. */
export class UnsupportedCanvasTextStyleError extends Error {
  readonly code = "UNSUPPORTED_CANVAS_TEXT_STYLE" as const;
  readonly evidence: UnsupportedCanvasTextStyleEvidence;

  constructor(evidence: UnsupportedCanvasTextStyleEvidence) {
    const snapshot =
      evidence.kind === "format"
        ? Object.freeze({
            kind: "format" as const,
            formatBits: evidence.formatBits,
            formats: Object.freeze([...evidence.formats]),
            unknownFormatBits: evidence.unknownFormatBits,
          })
        : Object.freeze({
            kind: "property" as const,
            property: evidence.property,
            value: evidence.value,
          });
    super(unsupportedCanvasTextStyleMessage(snapshot));
    this.name = "UnsupportedCanvasTextStyleError";
    this.evidence = snapshot;
  }
}

/** Convert persisted Lexical text format/style into the Canvas DTO. */
export function canvasTextStyleFromLexical(
  format: number,
  serializedStyle: string,
  onOmitted?: () => void,
): CanvasTextStyle | undefined {
  const normalizedFormat = format >>> 0;
  const unsupportedFormatBits =
    (normalizedFormat & ~SUPPORTED_LEXICAL_FORMAT) >>> 0;
  if (unsupportedFormatBits !== 0) {
    const formats = UNSUPPORTED_LEXICAL_FORMATS.filter(
      ({ bit }) => (normalizedFormat & bit) !== 0,
    ).map(({ name }) => name);
    // Keep the actual UTF-16 source, never apply a length-changing case conversion.
    if (onOmitted && (normalizedFormat & ~KNOWN_LEXICAL_FORMAT) === 0)
      onOmitted();
    else
      throw new UnsupportedCanvasTextStyleError({
        kind: "format",
        formatBits: unsupportedFormatBits,
        formats,
        unknownFormatBits: (normalizedFormat & ~KNOWN_LEXICAL_FORMAT) >>> 0,
      });
  }

  const isCode = Boolean(format & LEXICAL_CODE);
  const isSubOrSup = Boolean(
    format & (LEXICAL_SUBSCRIPT | LEXICAL_SUPERSCRIPT),
  );
  const formatSizeScale =
    isCode && isSubOrSup
      ? 0.875 * 0.75
      : isSubOrSup
        ? 0.75
        : isCode
          ? 0.875
          : undefined;
  const parsedStyle = parseSerializedTextStyle(serializedStyle, onOmitted);
  const style: Record<string, unknown> = {
    ...(format & LEXICAL_BOLD ? { fontWeight: "bold" as const } : {}),
    ...(format & LEXICAL_ITALIC ? { fontStyle: "italic" as const } : {}),
    ...(isCode
      ? {
          backgroundColor: "rgba(15, 23, 42, 0.08)",
          fontFeatures: Object.freeze([
            Object.freeze({ tag: "tnum", value: 1 }),
          ]),
        }
      : {}),
    ...(format & LEXICAL_HIGHLIGHT ? { backgroundColor: "#ffff00" } : {}),
    ...(formatSizeScale !== undefined && parsedStyle.fontSize === undefined
      ? { fontSizeScale: formatSizeScale }
      : {}),
    ...decorationStyle(
      Boolean(format & LEXICAL_UNDERLINE),
      Boolean(format & LEXICAL_STRIKETHROUGH),
    ),
    ...parsedStyle,
  };
  return Object.keys(style).length === 0 ? undefined : Object.freeze(style);
}

const SUBSCRIPT_FORMATTING_CONTEXT: CanvasInlineFormattingContext =
  Object.freeze({ verticalAlign: "sub" });
const SUPERSCRIPT_FORMATTING_CONTEXT: CanvasInlineFormattingContext =
  Object.freeze({ verticalAlign: "super" });

/** Map Lexical subscript/superscript format bits to a baseline-shifted formatting context. */
export function canvasInlineFormattingFromLexical(
  format: number,
): CanvasInlineFormattingContext | undefined {
  const normalized = format >>> 0;
  if ((normalized & LEXICAL_SUBSCRIPT) !== 0) {
    return SUBSCRIPT_FORMATTING_CONTEXT;
  }
  if ((normalized & LEXICAL_SUPERSCRIPT) !== 0) {
    return SUPERSCRIPT_FORMATTING_CONTEXT;
  }
  return undefined;
}

// Only known cosmetic omissions can leave text editable. Visibility, bidi,
// masking and unknown semantic properties must never accidentally reveal text.
const OPTIONAL_DECORATIONS = new Set([
  "text-underline-offset",
  "text-underline-position",
  "text-decoration-skip",
  "text-decoration-skip-ink",
  "text-emphasis-color",
  "text-emphasis-position",
  "text-emphasis-style",
  "outline",
  "outline-color",
  "outline-width",
  "outline-style",
  "outline-offset",
  "border",
  "border-radius",
  "border-color",
  "border-style",
  "border-width",
]);

function parseSerializedTextStyle(
  serializedStyle: string,
  onOmitted?: () => void,
): CanvasTextStyle {
  if (serializedStyle.trim().length === 0) {
    return {};
  }
  const style: Record<string, unknown> = {};
  for (const rawDeclaration of splitCssTopLevel(serializedStyle, ";")) {
    const declaration = rawDeclaration.trim();
    if (declaration.length === 0) {
      continue;
    }
    const separator = findCssTopLevel(declaration, ":");
    if (separator <= 0) {
      throw new Error(`Invalid persisted Lexical text style: ${declaration}`);
    }
    const property = declaration.slice(0, separator).trim().toLowerCase();
    const value = declaration.slice(separator + 1).trim();
    if (value.length === 0) {
      throw new Error(`Invalid persisted Lexical text style: ${declaration}`);
    }
    switch (property) {
      case "color":
        style.color = value;
        break;
      case "background-color":
        style.backgroundColor = value;
        break;
      case "font-family":
        style.fontFamily = parseCanvasFontFamily(value);
        break;
      case "font-size": {
        const parsed = parseFontSize(value);
        if (parsed === null) {
          throw new Error(
            `Canvas text projection does not support font-size: ${value}`,
          );
        }
        Object.assign(style, parsed);
        break;
      }
      case "font-style":
        if (value !== "normal" && value !== "italic" && value !== "oblique") {
          throw new Error(
            `Canvas text projection does not support font-style: ${value}`,
          );
        }
        style.fontStyle = value;
        break;
      case "font-stretch": {
        const fontWidth = parseFontWidth(value);
        if (fontWidth === null) {
          throw new Error(
            `Canvas text projection does not support font-stretch: ${value}`,
          );
        }
        style.fontWidth = fontWidth;
        break;
      }
      case "font-weight": {
        const numeric = Number(value);
        if (value === "normal" || value === "bold") {
          style.fontWeight = value;
        } else if (Number.isFinite(numeric) && numeric > 0) {
          style.fontWeight = numeric;
        } else {
          throw new Error(
            `Canvas text projection does not support font-weight: ${value}`,
          );
        }
        break;
      }
      case "text-decoration":
      case "text-decoration-line": {
        const tokens = new Set(value.toLowerCase().split(/\s+/u));
        const unsupported = [...tokens].filter(
          (token) =>
            token !== "none" &&
            token !== "underline" &&
            token !== "overline" &&
            token !== "line-through",
        );
        if (unsupported.length > 0 || (tokens.has("none") && tokens.size > 1)) {
          throw new Error(
            `Canvas text projection does not support text-decoration: ${value}`,
          );
        }
        if (tokens.has("none")) {
          style.textDecorations = [];
        } else {
          style.textDecorations = [
            ...(tokens.has("underline") ? ["underline"] : []),
            ...(tokens.has("overline") ? ["overline"] : []),
            ...(tokens.has("line-through") ? ["line-through"] : []),
          ];
        }
        break;
      }
      case "text-decoration-color":
        style.textDecorationColor = value;
        break;
      case "text-decoration-style":
        if (
          value !== "solid" &&
          value !== "double" &&
          value !== "dotted" &&
          value !== "dashed" &&
          value !== "wavy"
        ) {
          throw new Error(
            `Canvas text projection does not support text-decoration-style: ${value}`,
          );
        }
        style.textDecorationStyle = value;
        break;
      case "text-decoration-thickness": {
        if (value === "auto" || value === "from-font") {
          break;
        }
        const thickness = parseCanvasAbsoluteLength(value);
        if (thickness === null || thickness < 0) {
          throw new Error(
            `Canvas text projection does not support text-decoration-thickness: ${value}`,
          );
        }
        style.textDecorationThickness = thickness;
        break;
      }
      case "letter-spacing":
      case "word-spacing": {
        if (value === "normal") {
          break;
        }
        const spacing = parseCanvasAbsoluteLength(value);
        if (spacing === null) {
          throw new Error(
            `Canvas text projection does not support ${property}: ${value}`,
          );
        }
        style[property === "letter-spacing" ? "letterSpacing" : "wordSpacing"] =
          spacing;
        break;
      }
      case "line-height": {
        const heightMultiplier = Number(value);
        if (!Number.isFinite(heightMultiplier) || heightMultiplier <= 0) {
          throw new Error(
            `Canvas text projection supports only positive unitless line-height: ${value}`,
          );
        }
        style.heightMultiplier = heightMultiplier;
        break;
      }
      case "text-shadow":
        style.textShadows = parseCanvasTextShadows(value);
        break;
      default:
        if (onOmitted && OPTIONAL_DECORATIONS.has(property)) {
          onOmitted();
          break;
        }
        throw new UnsupportedCanvasTextStyleError({
          kind: "property",
          property,
          value,
        });
    }
  }
  return style as CanvasTextStyle;
}

function unsupportedCanvasTextStyleMessage(
  evidence: UnsupportedCanvasTextStyleEvidence,
): string {
  if (evidence.kind === "property") {
    return `Canvas text projection does not support persisted Lexical text style property ${evidence.property}: ${evidence.value}`;
  }
  const namedFormats =
    evidence.formats.length === 0
      ? ""
      : ` formats ${evidence.formats.join(", ")}`;
  const unknownBits =
    evidence.unknownFormatBits === 0
      ? ""
      : `${namedFormats.length === 0 ? "" : " and"} unknown bits ${evidence.unknownFormatBits}`;
  return `Canvas text projection does not support Lexical text${namedFormats}${unknownBits} (unsupported bits ${evidence.formatBits})`;
}

function parseCanvasFontFamily(value: string): string {
  const families = splitCssTopLevel(value, ",")
    .map((family) => family.trim())
    .filter(Boolean);
  if (families.length !== 1) {
    throw new Error(
      `Canvas text projection supports exactly one font-family alias: ${value}`,
    );
  }
  const family = families[0]!;
  const quote = family[0];
  if (quote !== '"' && quote !== "'") {
    if (/["'\\\u0000-\u001f\u007f]/u.test(family)) {
      throw new Error(
        `Canvas text projection does not support font-family: ${value}`,
      );
    }
    return family.replace(/\s+/gu, " ");
  }
  if (family.length < 2 || family.at(-1) !== quote) {
    throw new Error(
      `Canvas text projection does not support font-family: ${value}`,
    );
  }
  let alias = "";
  for (let index = 1; index < family.length - 1; index += 1) {
    const character = family[index]!;
    if (character === "\\") {
      index += 1;
      if (index >= family.length - 1) {
        throw new Error(
          `Canvas text projection does not support font-family: ${value}`,
        );
      }
      alias += family[index]!;
      continue;
    }
    if (character === quote || /[\u0000-\u001f\u007f]/u.test(character)) {
      throw new Error(
        `Canvas text projection does not support font-family: ${value}`,
      );
    }
    alias += character;
  }
  if (alias.length === 0) {
    throw new Error(
      `Canvas text projection does not support font-family: ${value}`,
    );
  }
  return alias;
}

function parseFontWidth(value: string): CanvasTextStyle["fontWidth"] | null {
  switch (value.trim().toLowerCase()) {
    case "ultra-condensed":
    case "extra-condensed":
    case "condensed":
    case "semi-condensed":
    case "normal":
    case "semi-expanded":
    case "expanded":
    case "extra-expanded":
    case "ultra-expanded":
      return value.trim().toLowerCase() as CanvasTextStyle["fontWidth"];
    default:
      return null;
  }
}

function parseFontSize(
  value: string,
): Pick<CanvasTextStyle, "fontSize" | "fontSizeScale"> | null {
  const match = /^(\d+(?:\.\d+)?)(px|pt|pc|in|cm|mm|q|em|rem|%)$/iu.exec(value);
  if (match === null) {
    return null;
  }
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) {
    return null;
  }
  switch (match[2]!.toLowerCase()) {
    case "px":
      return { fontSize: amount };
    case "pt":
      return { fontSize: (amount * 96) / 72 };
    case "pc":
      return { fontSize: amount * 16 };
    case "in":
      return { fontSize: amount * 96 };
    case "cm":
      return { fontSize: (amount * 96) / 2.54 };
    case "mm":
      return { fontSize: (amount * 96) / 25.4 };
    case "q":
      return { fontSize: (amount * 96) / 101.6 };
    case "em":
    case "rem":
      return { fontSizeScale: amount };
    case "%":
      return { fontSizeScale: amount / 100 };
  }
  return null;
}

function decorationStyle(
  underline: boolean,
  lineThrough: boolean,
): Pick<CanvasTextStyle, "textDecorations"> | Record<string, never> {
  if (underline && lineThrough) {
    return { textDecorations: ["underline", "line-through"] };
  }
  if (underline) {
    return { textDecorations: ["underline"] };
  }
  if (lineThrough) {
    return { textDecorations: ["line-through"] };
  }
  return {};
}
