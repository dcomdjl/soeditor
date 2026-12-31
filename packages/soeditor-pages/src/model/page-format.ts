export const CSS_PIXELS_PER_INCH = 96;
export const MILLIMETERS_PER_INCH = 25.4;
export const CENTIMETERS_PER_INCH = 2.54;
export const POINTS_PER_INCH = 72;

export type PageLengthUnit = "mm" | "cm" | "in" | "pt" | "px";
export type PageOrientation = "portrait" | "landscape";
export type PageSizePresetName =
  "A3" | "A4" | "A5" | "B5" | "16K" | "Letter" | "Legal";

export type PageMarginPresetName = "normal" | "narrow" | "moderate" | "wide";

/** Physical page dimensions expressed in Canvas/CSS logical pixels at 96 dpi. */
export interface PageSize {
  readonly width: number;
  readonly height: number;
}

export interface PageMargins {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/**
 * Persistent page/section geometry and paper surface color. View-only concerns
 * such as zoom, page gap, virtualization and canvas mounting never enter here.
 */
export interface PageFormat {
  readonly size: PageSize;
  readonly margins: PageMargins;
  /** Distance from the physical top edge to the header region. */
  readonly headerDistance: number;
  /** Distance from the physical bottom edge to the footer region. */
  readonly footerDistance: number;
  /** Optional persistent paper background color; null follows the host theme. */
  readonly pageColor: string | null;
}

export interface PageFormatInput {
  readonly size?: PageSize | PageSizePresetName;
  readonly orientation?: PageOrientation;
  readonly margins?: Partial<PageMargins>;
  readonly headerDistance?: number;
  readonly footerDistance?: number;
  readonly pageColor?: string | null;
}

export function millimetersToCssPixels(value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError(
      "Millimeter value must be a non-negative finite number",
    );
  }
  return (value * CSS_PIXELS_PER_INCH) / MILLIMETERS_PER_INCH;
}

export function centimetersToCssPixels(value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError(
      "Centimeter value must be a non-negative finite number",
    );
  }
  return (value * CSS_PIXELS_PER_INCH) / CENTIMETERS_PER_INCH;
}

export function inchesToCssPixels(value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError("Inch value must be a non-negative finite number");
  }
  return value * CSS_PIXELS_PER_INCH;
}

export function unitToCssPixels(value: number, unit: PageLengthUnit): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError("Length value must be a non-negative finite number");
  }
  switch (unit) {
    case "mm":
      return (value * CSS_PIXELS_PER_INCH) / MILLIMETERS_PER_INCH;
    case "cm":
      return (value * CSS_PIXELS_PER_INCH) / CENTIMETERS_PER_INCH;
    case "in":
      return value * CSS_PIXELS_PER_INCH;
    case "pt":
      return (value * CSS_PIXELS_PER_INCH) / POINTS_PER_INCH;
    case "px":
      return value;
  }
}

export function cssPixelsToUnit(pixels: number, unit: PageLengthUnit): number {
  if (!Number.isFinite(pixels) || pixels < 0) {
    throw new TypeError("Pixel value must be a non-negative finite number");
  }
  switch (unit) {
    case "mm":
      return (pixels * MILLIMETERS_PER_INCH) / CSS_PIXELS_PER_INCH;
    case "cm":
      return (pixels * CENTIMETERS_PER_INCH) / CSS_PIXELS_PER_INCH;
    case "in":
      return pixels / CSS_PIXELS_PER_INCH;
    case "pt":
      return (pixels * POINTS_PER_INCH) / CSS_PIXELS_PER_INCH;
    case "px":
      return pixels;
  }
}

export const PAGE_SIZE_PRESETS: Readonly<Record<PageSizePresetName, PageSize>> =
  Object.freeze({
    A3: Object.freeze({
      width: millimetersToCssPixels(297),
      height: millimetersToCssPixels(420),
    }),
    A4: Object.freeze({
      width: millimetersToCssPixels(210),
      height: millimetersToCssPixels(297),
    }),
    A5: Object.freeze({
      width: millimetersToCssPixels(148),
      height: millimetersToCssPixels(210),
    }),
    B5: Object.freeze({
      width: millimetersToCssPixels(176),
      height: millimetersToCssPixels(250),
    }),
    "16K": Object.freeze({
      width: millimetersToCssPixels(184),
      height: millimetersToCssPixels(260),
    }),
    Letter: Object.freeze({
      width: inchesToCssPixels(8.5),
      height: inchesToCssPixels(11),
    }),
    Legal: Object.freeze({
      width: inchesToCssPixels(8.5),
      height: inchesToCssPixels(14),
    }),
  });

export const PAGE_MARGIN_PRESETS: Readonly<
  Record<PageMarginPresetName, PageMargins>
> = Object.freeze({
  normal: Object.freeze({
    top: millimetersToCssPixels(25.4),
    right: millimetersToCssPixels(25.4),
    bottom: millimetersToCssPixels(25.4),
    left: millimetersToCssPixels(25.4),
  }),
  narrow: Object.freeze({
    top: millimetersToCssPixels(12.7),
    right: millimetersToCssPixels(12.7),
    bottom: millimetersToCssPixels(12.7),
    left: millimetersToCssPixels(12.7),
  }),
  moderate: Object.freeze({
    top: millimetersToCssPixels(25.4),
    right: millimetersToCssPixels(19.1),
    bottom: millimetersToCssPixels(25.4),
    left: millimetersToCssPixels(19.1),
  }),
  wide: Object.freeze({
    top: millimetersToCssPixels(25.4),
    right: millimetersToCssPixels(50.8),
    bottom: millimetersToCssPixels(25.4),
    left: millimetersToCssPixels(50.8),
  }),
});

export const DEFAULT_PAGE_FORMAT: PageFormat = Object.freeze({
  size: PAGE_SIZE_PRESETS.A4,
  margins: PAGE_MARGIN_PRESETS.normal,
  headerDistance: millimetersToCssPixels(12.7),
  footerDistance: millimetersToCssPixels(12.7),
  pageColor: null,
});

const SUPPORTED_NAMED_COLORS = new Set([
  "transparent",
  "black",
  "white",
  "red",
  "green",
  "blue",
  "yellow",
  "cyan",
  "magenta",
  "gray",
  "grey",
  "silver",
  "maroon",
  "olive",
  "lime",
  "aqua",
  "teal",
  "navy",
  "fuchsia",
  "purple",
  "orange",
  "ivory",
  "beige",
  "linen",
  "snow",
  "cornsilk",
  "aliceblue",
  "ghostwhite",
  "whitesmoke",
  "seashell",
  "oldlace",
  "floralwhite",
  "honeydew",
  "mintcream",
  "azure",
  "lavender",
]);

/**
 * Pure color validator aligned with the Render Kernel color subset, keeping
 * `model/` free of Surface/Canvas runtime imports.
 */
export function normalizePageColor(value: unknown): string | null {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  if (
    typeof value !== "string" ||
    value.length > 256 ||
    /[\u0000-\u001f\u007f]/u.test(value)
  ) {
    throw new TypeError("Page color must be a valid color token or null");
  }
  const token = value.trim();
  if (token.length === 0) {
    return null;
  }
  const lower = token.toLowerCase();
  if (
    SUPPORTED_NAMED_COLORS.has(lower) ||
    /^#([\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/u.test(lower)
  ) {
    return token;
  }
  const rgb =
    /^rgb\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\)$/u.exec(
      lower,
    ) ??
    /^rgba\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\)$/u.exec(
      lower,
    );
  if (rgb !== null) {
    const channels = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
    const alpha = rgb[4] === undefined ? 1 : Number(rgb[4]);
    if (
      channels.every((c) => Number.isFinite(c) && c >= 0 && c <= 255) &&
      Number.isFinite(alpha) &&
      alpha >= 0 &&
      alpha <= 1
    ) {
      return token;
    }
  }
  throw new TypeError(
    "Page color must be hex, rgb(), rgba(), a supported named color, or null",
  );
}

/** Normalize API input into an immutable, serializable page format. */
export function normalizePageFormat(input: PageFormatInput = {}): PageFormat {
  const requestedSize =
    typeof input.size === "string"
      ? PAGE_SIZE_PRESETS[input.size]
      : (input.size ?? DEFAULT_PAGE_FORMAT.size);
  if (requestedSize === undefined) {
    throw new TypeError(`Unknown page size preset ${String(input.size)}`);
  }
  const width = positivePageLength(requestedSize.width, "page width");
  const height = positivePageLength(requestedSize.height, "page height");
  const orientation =
    input.orientation === undefined
      ? orientationForSize({ width, height })
      : input.orientation;
  if (orientation !== "portrait" && orientation !== "landscape") {
    throw new TypeError(
      `Page orientation must be portrait or landscape, received ${String(orientation)}`,
    );
  }
  const size = Object.freeze(
    orientation === "portrait"
      ? { width: Math.min(width, height), height: Math.max(width, height) }
      : { width: Math.max(width, height), height: Math.min(width, height) },
  );
  const marginInput = input.margins ?? {};
  const margins = Object.freeze({
    top: nonNegativePageLength(
      marginInput.top ?? DEFAULT_PAGE_FORMAT.margins.top,
      "top margin",
    ),
    right: nonNegativePageLength(
      marginInput.right ?? DEFAULT_PAGE_FORMAT.margins.right,
      "right margin",
    ),
    bottom: nonNegativePageLength(
      marginInput.bottom ?? DEFAULT_PAGE_FORMAT.margins.bottom,
      "bottom margin",
    ),
    left: nonNegativePageLength(
      marginInput.left ?? DEFAULT_PAGE_FORMAT.margins.left,
      "left margin",
    ),
  });
  if (margins.left + margins.right >= size.width) {
    throw new RangeError(
      "Horizontal page margins must leave positive content width",
    );
  }
  if (margins.top + margins.bottom >= size.height) {
    throw new RangeError(
      "Vertical page margins must leave positive content height",
    );
  }
  const headerDistance = nonNegativePageLength(
    input.headerDistance ?? DEFAULT_PAGE_FORMAT.headerDistance,
    "header distance",
  );
  const footerDistance = nonNegativePageLength(
    input.footerDistance ?? DEFAULT_PAGE_FORMAT.footerDistance,
    "footer distance",
  );
  if (headerDistance > margins.top) {
    throw new RangeError("Header distance must not exceed the top margin");
  }
  if (footerDistance > margins.bottom) {
    throw new RangeError("Footer distance must not exceed the bottom margin");
  }
  const pageColor = normalizePageColor(input.pageColor);
  return Object.freeze({
    size,
    margins,
    headerDistance,
    footerDistance,
    pageColor,
  });
}

/** Read the canonical complete format, or Lexical's omitted default state. */
export function parsePageFormat(value: unknown): PageFormat {
  if (value === undefined) return DEFAULT_PAGE_FORMAT;
  if (!isRecord(value) || !isRecord(value.size) || !isRecord(value.margins)) {
    throw new TypeError(
      "Serialized page format requires size and margins objects",
    );
  }
  const { size, margins } = value;
  return normalizePageFormat({
    size: {
      width: positivePageLength(size.width as number, "page width"),
      height: positivePageLength(size.height as number, "page height"),
    },
    margins: {
      top: nonNegativePageLength(margins.top as number, "top margin"),
      right: nonNegativePageLength(margins.right as number, "right margin"),
      bottom: nonNegativePageLength(margins.bottom as number, "bottom margin"),
      left: nonNegativePageLength(margins.left as number, "left margin"),
    },
    headerDistance: nonNegativePageLength(
      value.headerDistance as number,
      "header distance",
    ),
    footerDistance: nonNegativePageLength(
      value.footerDistance as number,
      "footer distance",
    ),
    pageColor:
      value.pageColor === undefined
        ? null
        : normalizePageColor(value.pageColor),
  });
}

export function pageFormatsEqual(left: PageFormat, right: PageFormat): boolean {
  return (
    left === right ||
    (left.size.width === right.size.width &&
      left.size.height === right.size.height &&
      left.margins.top === right.margins.top &&
      left.margins.right === right.margins.right &&
      left.margins.bottom === right.margins.bottom &&
      left.margins.left === right.margins.left &&
      left.headerDistance === right.headerDistance &&
      left.footerDistance === right.footerDistance &&
      left.pageColor === right.pageColor)
  );
}

export function orientationForSize(size: PageSize): PageOrientation {
  return size.width > size.height ? "landscape" : "portrait";
}

/** Match a physical page size against a preset table within 0.5 CSS px. */
export function matchPageSizePreset(
  size: PageSize,
  presets: Readonly<Record<string, PageSize>> = PAGE_SIZE_PRESETS,
): string | null {
  const shortEdge = Math.min(size.width, size.height);
  const longEdge = Math.max(size.width, size.height);
  for (const [name, candidate] of Object.entries(presets)) {
    const candidateShort = Math.min(candidate.width, candidate.height);
    const candidateLong = Math.max(candidate.width, candidate.height);
    if (
      Math.abs(shortEdge - candidateShort) <= 0.5 &&
      Math.abs(longEdge - candidateLong) <= 0.5
    ) {
      return name;
    }
  }
  return null;
}

/** Match page margins against a preset table within 0.5 CSS px. */
export function matchPageMarginPreset(
  margins: PageMargins,
  presets: Readonly<Record<string, PageMargins>> = PAGE_MARGIN_PRESETS,
): string | null {
  for (const [name, candidate] of Object.entries(presets)) {
    if (
      Math.abs(margins.top - candidate.top) <= 0.5 &&
      Math.abs(margins.right - candidate.right) <= 0.5 &&
      Math.abs(margins.bottom - candidate.bottom) <= 0.5 &&
      Math.abs(margins.left - candidate.left) <= 0.5
    ) {
      return name;
    }
  }
  return null;
}

function positivePageLength(value: number, label: string): number {
  const normalized = nonNegativePageLength(value, label);
  if (normalized === 0) {
    throw new RangeError(`${label} must be greater than zero`);
  }
  return normalized;
}

function nonNegativePageLength(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0 || value > 20_000) {
    throw new RangeError(
      `${label} must be a non-negative finite number no greater than 20000`,
    );
  }
  return value;
}

/** Shared plain-object guard for model-layer NodeState parsing. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
