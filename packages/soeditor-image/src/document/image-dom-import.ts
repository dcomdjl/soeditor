import {
  IMAGE_BORDER_COLOR_DOM_ATTRIBUTE,
  IMAGE_BORDER_RADIUS_DOM_ATTRIBUTE,
  IMAGE_BORDER_WIDTH_DOM_ATTRIBUTE,
  IMAGE_FIT_DOM_ATTRIBUTE,
  IMAGE_HEIGHT_DOM_ATTRIBUTE,
  IMAGE_NATURAL_HEIGHT_DOM_ATTRIBUTE,
  IMAGE_NATURAL_WIDTH_DOM_ATTRIBUTE,
  IMAGE_PRESERVE_ASPECT_RATIO_DOM_ATTRIBUTE,
  IMAGE_WIDTH_DOM_ATTRIBUTE,
  IMAGE_WIDTH_UNIT_DOM_ATTRIBUTE,
} from "./image-dom.js";
import {
  DEFAULT_IMAGE_WIDTH,
  DEFAULT_IMAGE_HEIGHT,
  MAX_IMAGE_BORDER_RADIUS,
  MAX_IMAGE_BORDER_WIDTH,
  MAX_PERSISTED_IMAGE_DIMENSION,
  normalizeImageProperties,
  type ImageNodeInput,
} from "../model/image-definition.js";

export function imageInputFromDOM(node: Node): ImageNodeInput | null {
  const el = node as Element;
  if (node.nodeType !== 1 || el.localName?.toLowerCase() !== "img") return null;
  const src = el.getAttribute("src"),
    alt = el.getAttribute("alt");
  if (!src?.trim() || alt === null) return null;
  const widthUnit =
    el.getAttribute(IMAGE_WIDTH_UNIT_DOM_ATTRIBUTE) === "percent"
      ? "percent"
      : "px";
  const naturalWidth = optionalPositive(
    el.getAttribute(IMAGE_NATURAL_WIDTH_DOM_ATTRIBUTE),
    MAX_PERSISTED_IMAGE_DIMENSION,
  );
  const naturalHeight = optionalPositive(
    el.getAttribute(IMAGE_NATURAL_HEIGHT_DOM_ATTRIBUTE),
    MAX_PERSISTED_IMAGE_DIMENSION,
  );
  const borderColor =
    el.getAttribute(IMAGE_BORDER_COLOR_DOM_ATTRIBUTE)?.trim() || undefined;
  const borderWidth = optionalBounded(
    el.getAttribute(IMAGE_BORDER_WIDTH_DOM_ATTRIBUTE),
    0,
    MAX_IMAGE_BORDER_WIDTH,
  );
  const borderRadius = optionalBounded(
    el.getAttribute(IMAGE_BORDER_RADIUS_DOM_ATTRIBUTE),
    0,
    MAX_IMAGE_BORDER_RADIUS,
  );
  try {
    return normalizeImageProperties({
      src,
      alt,
      ...(el.getAttribute("title") ? { title: el.getAttribute("title")! } : {}),
      ...(naturalWidth !== undefined && naturalHeight !== undefined
        ? { naturalWidth, naturalHeight }
        : {}),
      width: positive(
        el,
        IMAGE_WIDTH_DOM_ATTRIBUTE,
        "width",
        widthUnit === "percent" ? 100 : DEFAULT_IMAGE_WIDTH,
      ),
      height: positive(
        el,
        IMAGE_HEIGHT_DOM_ATTRIBUTE,
        "height",
        widthUnit === "percent" ? 56.25 : DEFAULT_IMAGE_HEIGHT,
      ),
      widthUnit,
      fit: (el.getAttribute(IMAGE_FIT_DOM_ATTRIBUTE) ??
        "contain") as NonNullable<ImageNodeInput["fit"]>,
      preserveAspectRatio:
        el.getAttribute(IMAGE_PRESERVE_ASPECT_RATIO_DOM_ATTRIBUTE) !== "false",
      ...(borderColor === undefined ? {} : { borderColor }),
      ...(borderWidth === undefined ? {} : { borderWidth }),
      ...(borderRadius === undefined ? {} : { borderRadius }),
    });
  } catch (e) {
    if (e instanceof TypeError || e instanceof RangeError) return null;
    throw e;
  }
}

function positive(
  el: Element,
  exact: string,
  standard: string,
  fallback: number,
): number {
  for (const name of [exact, standard]) {
    const value = optionalPositive(
      el.getAttribute(name),
      MAX_PERSISTED_IMAGE_DIMENSION,
    );
    if (value !== undefined) return value;
  }
  return fallback;
}

function optionalPositive(
  raw: string | null,
  maximum: number,
): number | undefined {
  const value = parseNumeric(raw);
  return value !== undefined && value > 0 && value <= maximum
    ? value
    : undefined;
}

function optionalBounded(
  raw: string | null,
  minimum: number,
  maximum: number,
): number | undefined {
  const value = parseNumeric(raw);
  return value !== undefined && value >= minimum && value <= maximum
    ? value
    : undefined;
}

function parseNumeric(raw: string | null): number | undefined {
  const trimmed = raw?.trim() ?? "";
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/iu.test(trimmed)) {
    return undefined;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : undefined;
}
