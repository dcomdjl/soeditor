import { snapshotExactDataRecord } from "./exact-data-record.js";

export const IMAGE_SERIALIZATION_VERSION = 2;
export const IMAGE_FIGURE_SERIALIZATION_VERSION = 2;
export const DEFAULT_IMAGE_WIDTH = 320;
export const DEFAULT_IMAGE_HEIGHT = 180;
export const DEFAULT_IMAGE_FIT: ImageFit = "contain";
export const DEFAULT_IMAGE_PRESERVE_ASPECT_RATIO = true;
export const DEFAULT_IMAGE_WRAP_MARGIN = 12;
export const MAX_PERSISTED_IMAGE_DIMENSION = 16_384;
export const MAX_IMAGE_WRAP_MARGIN = 96;
export const MAX_IMAGE_BORDER_WIDTH = 24;
export const MAX_IMAGE_BORDER_RADIUS = 1_024;

export const IMAGE_WRAP_MARGIN_PRESETS = Object.freeze([
  0, 8, 12, 16, 24,
] as const);
export const IMAGE_BORDER_WIDTH_PRESETS = Object.freeze([
  0, 1, 2, 3, 4,
] as const);
export const IMAGE_BORDER_RADIUS_PRESETS = Object.freeze([
  0, 4, 8, 12, 16,
] as const);

export type ImageFit = "fill" | "contain" | "cover";
export type ImageWidthUnit = "px" | "percent";
export type ImageAlignment = "start" | "center" | "end";
export type ImageFigurePlacement = "block" | "wrap-text";
export type ImageLayout = "inline" | ImageFigurePlacement;

export interface ImageAsset {
  readonly src: string;
  readonly alt: string;
  readonly title?: string | undefined;
  readonly naturalWidth?: number | undefined;
  readonly naturalHeight?: number | undefined;
}
/** Percent dimensions use the containing inline size on both axes, retaining one aspect ratio. */
export interface ImageFrame {
  readonly width: number;
  readonly height: number;
  readonly widthUnit: ImageWidthUnit;
  readonly fit: ImageFit;
  readonly preserveAspectRatio: boolean;
  readonly borderColor?: string | undefined;
  readonly borderWidth?: number | undefined;
  readonly borderRadius?: number | undefined;
}
export interface ImageDefinition {
  readonly asset: ImageAsset;
  readonly frame: ImageFrame;
}
/** Public action parameters; document serialization uses the separate asset/frame records. */
export interface ImageNodeInput extends ImageAsset {
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly widthUnit?: ImageWidthUnit | undefined;
  readonly fit?: ImageFit | undefined;
  readonly preserveAspectRatio?: boolean | undefined;
  readonly borderColor?: string | undefined;
  readonly borderWidth?: number | undefined;
  readonly borderRadius?: number | undefined;
}
export interface ImageProperties extends ImageAsset, ImageFrame {}
export interface ImageNodePatch {
  readonly src?: string | undefined;
  readonly alt?: string | undefined;
  readonly title?: string | null | undefined;
  readonly naturalWidth?: number | null | undefined;
  readonly naturalHeight?: number | null | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly widthUnit?: ImageWidthUnit | undefined;
  readonly fit?: ImageFit | undefined;
  readonly preserveAspectRatio?: boolean | undefined;
  readonly borderColor?: string | null | undefined;
  readonly borderWidth?: number | null | undefined;
  readonly borderRadius?: number | null | undefined;
}

const ASSET_KEYS = new Set([
  "src",
  "alt",
  "title",
  "naturalWidth",
  "naturalHeight",
]);
const FRAME_KEYS = new Set([
  "width",
  "height",
  "widthUnit",
  "fit",
  "preserveAspectRatio",
  "borderColor",
  "borderWidth",
  "borderRadius",
]);
const REQUIRED_FRAME_KEYS = new Set([
  "width",
  "height",
  "widthUnit",
  "fit",
  "preserveAspectRatio",
]);
const PROPERTY_KEYS = new Set([...ASSET_KEYS, ...FRAME_KEYS]);
const ownedProperties = new WeakSet<ImageProperties>();

export function normalizeImageProperties(
  input: ImageNodeInput,
): ImageProperties {
  if (ownedProperties.has(input as ImageProperties))
    return input as ImageProperties;
  const snapshot = snapshotExactDataRecord(
    input,
    "@soeditor/image properties",
    PROPERTY_KEYS,
  );
  const src = boundedLine(snapshot.src, "src", 4096, true);
  const alt = boundedLine(snapshot.alt, "alt", 1024, false);
  const title =
    snapshot.title === undefined
      ? undefined
      : boundedLine(snapshot.title, "title", 1024, false);
  const hasNaturalWidth = snapshot.naturalWidth !== undefined;
  const hasNaturalHeight = snapshot.naturalHeight !== undefined;
  if (hasNaturalWidth !== hasNaturalHeight) {
    throw new TypeError(
      "Image naturalWidth and naturalHeight must be provided together",
    );
  }
  const naturalWidth = hasNaturalWidth
    ? normalizeImageDimension(snapshot.naturalWidth, "naturalWidth")
    : undefined;
  const naturalHeight = hasNaturalHeight
    ? normalizeImageDimension(snapshot.naturalHeight, "naturalHeight")
    : undefined;
  const widthUnit =
    snapshot.widthUnit === undefined ? "px" : snapshot.widthUnit;
  if (widthUnit !== "px" && widthUnit !== "percent")
    throw new TypeError("Image widthUnit must be px or percent");
  const width = normalizeImageDimension(
    snapshot.width === undefined
      ? widthUnit === "percent"
        ? 100
        : DEFAULT_IMAGE_WIDTH
      : snapshot.width,
    "width",
  );
  const height = normalizeImageDimension(
    snapshot.height === undefined
      ? widthUnit === "percent"
        ? 56.25
        : DEFAULT_IMAGE_HEIGHT
      : snapshot.height,
    "height",
  );
  if (widthUnit === "percent" && width > 100)
    throw new RangeError("Image percentage width must not exceed 100");
  if (!Number.isFinite(width / height) || width / height <= 0)
    throw new RangeError("Image aspect ratio must be positive and finite");
  const fit = snapshot.fit === undefined ? DEFAULT_IMAGE_FIT : snapshot.fit;
  if (fit !== "contain" && fit !== "cover" && fit !== "fill")
    throw new TypeError("Image fit must be contain, cover, or fill");
  const preserveAspectRatio =
    snapshot.preserveAspectRatio === undefined
      ? DEFAULT_IMAGE_PRESERVE_ASPECT_RATIO
      : snapshot.preserveAspectRatio;
  if (typeof preserveAspectRatio !== "boolean")
    throw new TypeError("Image preserveAspectRatio must be boolean");
  const borderColor = normalizeOptionalBorderColor(snapshot.borderColor);
  const borderWidth = normalizeOptionalBoundedNumber(
    snapshot.borderWidth,
    "borderWidth",
    0,
    MAX_IMAGE_BORDER_WIDTH,
  );
  const borderRadius = normalizeOptionalBoundedNumber(
    snapshot.borderRadius,
    "borderRadius",
    0,
    MAX_IMAGE_BORDER_RADIUS,
  );
  const result = Object.freeze({
    src,
    alt,
    ...(title ? { title } : {}),
    ...(naturalWidth === undefined
      ? {}
      : { naturalWidth, naturalHeight: naturalHeight! }),
    width,
    height,
    widthUnit,
    fit,
    preserveAspectRatio,
    ...(borderColor === undefined ? {} : { borderColor }),
    ...(borderWidth === undefined ? {} : { borderWidth }),
    ...(borderRadius === undefined ? {} : { borderRadius }),
  });
  ownedProperties.add(result);
  return result;
}
export function imageDefinitionFromProperties(
  input: ImageNodeInput,
): ImageDefinition {
  const p = normalizeImageProperties(input);
  return Object.freeze({
    asset: Object.freeze({
      src: p.src,
      alt: p.alt,
      ...(p.title === undefined ? {} : { title: p.title }),
      ...(p.naturalWidth === undefined
        ? {}
        : { naturalWidth: p.naturalWidth, naturalHeight: p.naturalHeight! }),
    }),
    frame: Object.freeze({
      width: p.width,
      height: p.height,
      widthUnit: p.widthUnit,
      fit: p.fit,
      preserveAspectRatio: p.preserveAspectRatio,
      ...(p.borderColor === undefined ? {} : { borderColor: p.borderColor }),
      ...(p.borderWidth === undefined ? {} : { borderWidth: p.borderWidth }),
      ...(p.borderRadius === undefined ? {} : { borderRadius: p.borderRadius }),
    }),
  });
}
export function normalizeImageDefinition(input: unknown): ImageDefinition {
  const d = snapshotExactDataRecord(
    input,
    "@soeditor/image definition",
    new Set(["asset", "frame"]),
  );
  const asset = snapshotExactDataRecord(
    d.asset,
    "@soeditor/image asset",
    ASSET_KEYS,
  );
  const frame = snapshotExactDataRecord(
    d.frame,
    "@soeditor/image frame",
    FRAME_KEYS,
  );
  for (const key of REQUIRED_FRAME_KEYS)
    if (!Object.hasOwn(frame, key))
      throw new TypeError(`Image frame requires ${key}`);
  return imageDefinitionFromProperties({
    ...asset,
    ...frame,
  } as unknown as ImageNodeInput);
}
export function imagePropertiesFromDefinition(
  definition: ImageDefinition,
): ImageProperties {
  return normalizeImageProperties({ ...definition.asset, ...definition.frame });
}
export function mergeImageProperties(
  current: ImageProperties,
  patch: ImageNodePatch,
): ImageProperties {
  const snapshot = snapshotExactDataRecord(
    patch,
    "@soeditor/image patch",
    PROPERTY_KEYS,
  );
  const merged: Record<string, unknown> = {
    ...normalizeImageProperties(current),
  };
  for (const [key, value] of Object.entries(snapshot)) {
    if (
      value === null &&
      (key === "title" ||
        key === "naturalWidth" ||
        key === "naturalHeight" ||
        key === "borderColor" ||
        key === "borderWidth" ||
        key === "borderRadius")
    ) {
      delete merged[key];
      continue;
    }
    merged[key] = value;
  }
  const next = normalizeImageProperties(merged as unknown as ImageNodeInput);
  return imagePropertiesEqual(current, next) ? current : next;
}
export function imagePropertiesEqual(
  left: ImageProperties,
  right: ImageProperties,
): boolean {
  return (
    left === right ||
    [...PROPERTY_KEYS].every(
      (key) =>
        left[key as keyof ImageProperties] ===
        right[key as keyof ImageProperties],
    )
  );
}
export function imageFramePixelDimensions(
  frame: ImageFrame,
  availableInlineSize: number,
): { readonly width: number; readonly height: number } {
  const factor = frame.widthUnit === "percent" ? availableInlineSize / 100 : 1;
  return { width: frame.width * factor, height: frame.height * factor };
}
export function normalizeImageDimension(value: unknown, name: string): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value <= 0 ||
    value > MAX_PERSISTED_IMAGE_DIMENSION
  )
    throw new RangeError(
      `Image ${name} must be positive, finite, and at most ${MAX_PERSISTED_IMAGE_DIMENSION}`,
    );
  return value;
}
export function normalizeImageWrapMargin(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > MAX_IMAGE_WRAP_MARGIN
  ) {
    throw new RangeError(
      `Image wrapMargin must be finite and between 0 and ${MAX_IMAGE_WRAP_MARGIN}`,
    );
  }
  return value;
}
const LEGACY_NAMED_COLORS = new Set([
  "transparent",
  "black",
  "silver",
  "gray",
  "white",
  "maroon",
  "red",
  "purple",
  "fuchsia",
  "green",
  "lime",
  "olive",
  "yellow",
  "navy",
  "blue",
  "teal",
  "aqua",
]);

function normalizeOptionalBorderColor(value: unknown): string | undefined {
  if (value === undefined || value === "") return undefined;
  if (
    typeof value !== "string" ||
    value.length > 256 ||
    /[\u0000-\u001f\u007f]/u.test(value)
  ) {
    throw new TypeError("Image borderColor must be a valid color token");
  }
  const token = value.trim();
  if (token.length === 0) return undefined;
  const lower = token.toLowerCase();
  if (
    LEGACY_NAMED_COLORS.has(lower) ||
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
    "Image borderColor must be hex, rgb(), rgba(), a legacy named color, or transparent",
  );
}
function normalizeOptionalBoundedNumber(
  value: unknown,
  name: string,
  min: number,
  max: number,
): number | undefined {
  if (value === undefined) return undefined;
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  ) {
    throw new RangeError(
      `Image ${name} must be finite and between ${min} and ${max}`,
    );
  }
  return value;
}
function boundedLine(
  value: unknown,
  name: string,
  maximum: number,
  nonempty: boolean,
): string {
  if (
    typeof value !== "string" ||
    /[\r\n\u2028\u2029]/u.test(value) ||
    value.length > maximum ||
    (nonempty && value.trim().length === 0)
  )
    throw new TypeError(
      `Image ${name} must be a bounded ${nonempty ? "nonempty " : ""}single-line string`,
    );
  return value;
}
