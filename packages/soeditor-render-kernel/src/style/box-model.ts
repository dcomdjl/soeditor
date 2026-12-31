import { normalizeCanvasColorToken } from "./color-token.js";
import type {
  CanvasBoxBorderSides,
  CanvasBoxEdges,
  CanvasBoxStyle,
  CanvasBoxShadow,
  CanvasCornerRadii,
  CanvasPaint,
  CanvasStroke,
} from "./types.js";

const BOX_STYLE_KEYS = Object.freeze([
  "margin",
  "padding",
  "border",
  "background",
  "borderRadius",
  "boxShadows",
  "opacity",
  "overflow",
] as const);
const EDGE_KEYS = Object.freeze(["top", "right", "bottom", "left"] as const);
const BORDER_SIDE_KEYS = EDGE_KEYS;
const STROKE_KEYS = Object.freeze([
  "paint",
  "width",
  "style",
  "lineCap",
  "lineJoin",
  "rasterAlignment",
] as const);
const CORNER_KEYS = Object.freeze([
  "topLeft",
  "topRight",
  "bottomRight",
  "bottomLeft",
] as const);
const SHADOW_KEYS = Object.freeze([
  "color",
  "offsetX",
  "offsetY",
  "blurRadius",
  "spreadRadius",
] as const);
const SOLID_PAINT_KEYS = Object.freeze(["kind", "color"] as const);
const GRADIENT_PAINT_KEYS = Object.freeze([
  "kind",
  "from",
  "to",
  "stops",
] as const);
const POINT_KEYS = Object.freeze(["x", "y"] as const);
const STOP_KEYS = Object.freeze(["offset", "color"] as const);

/**
 * Validate, normalize and deeply freeze a Canvas box DTO.
 *
 * The helper is context-free so projection can wrap its errors with adapter
 * identity without making the box model depend on projection internals.
 */
export function normalizeCanvasBoxStyle(style: CanvasBoxStyle): CanvasBoxStyle {
  assertRecord(style, "boxStyle");
  assertAllowedKeys(style, BOX_STYLE_KEYS, "boxStyle");

  const margin = normalizeEdges(style.margin, "boxStyle.margin");
  const padding = normalizeEdges(style.padding, "boxStyle.padding");
  const border = normalizeBorderSides(style.border);
  const background =
    style.background === undefined
      ? undefined
      : normalizePaint(style.background, "boxStyle.background");
  const borderRadius = normalizeCornerRadii(style.borderRadius);
  const boxShadows = normalizeBoxShadows(style.boxShadows);
  const opacity = style.opacity;
  if (
    opacity !== undefined &&
    (!Number.isFinite(opacity) || opacity < 0 || opacity > 1)
  ) {
    throw new TypeError(
      "boxStyle.opacity must be a finite number in the inclusive range [0, 1]",
    );
  }
  const overflow = style.overflow;
  if (overflow !== undefined && overflow !== "visible" && overflow !== "clip") {
    throw new TypeError('boxStyle.overflow must be "visible" or "clip"');
  }
  if (overflow === "clip" && hasPositiveCornerRadius(borderRadius)) {
    throw new TypeError(
      "boxStyle rounded overflow clipping is not supported; use a rectangular clip or visible overflow",
    );
  }

  return Object.freeze({
    ...(margin === undefined ? {} : { margin }),
    ...(padding === undefined ? {} : { padding }),
    ...(border === undefined ? {} : { border }),
    ...(background === undefined ? {} : { background }),
    ...(borderRadius === undefined ? {} : { borderRadius }),
    ...(boxShadows === undefined ? {} : { boxShadows }),
    ...(opacity === undefined ? {} : { opacity }),
    ...(overflow === undefined ? {} : { overflow }),
  });
}

function normalizeEdges(
  edges: number | CanvasBoxEdges | undefined,
  label: string,
): CanvasBoxEdges | undefined {
  if (edges === undefined) {
    return undefined;
  }
  if (typeof edges === "number") {
    assertNonNegativeFinite(edges, label);
    return Object.freeze({
      top: edges,
      right: edges,
      bottom: edges,
      left: edges,
    });
  }
  assertRecord(edges, label);
  assertAllowedKeys(edges, EDGE_KEYS, label);
  for (const edge of EDGE_KEYS) {
    assertNonNegativeFinite(edges[edge], `${label}.${edge}`);
  }
  return Object.freeze({
    top: edges.top,
    right: edges.right,
    bottom: edges.bottom,
    left: edges.left,
  });
}

function normalizeBorderSides(
  border: CanvasBoxBorderSides | undefined,
): CanvasBoxBorderSides | undefined {
  if (border === undefined) {
    return undefined;
  }
  assertRecord(border, "boxStyle.border");
  assertAllowedKeys(border, BORDER_SIDE_KEYS, "boxStyle.border");
  const top = normalizeStroke(border.top, "boxStyle.border.top");
  const right = normalizeStroke(border.right, "boxStyle.border.right");
  const bottom = normalizeStroke(border.bottom, "boxStyle.border.bottom");
  const left = normalizeStroke(border.left, "boxStyle.border.left");
  return Object.freeze({
    ...(top === undefined ? {} : { top }),
    ...(right === undefined ? {} : { right }),
    ...(bottom === undefined ? {} : { bottom }),
    ...(left === undefined ? {} : { left }),
  });
}

function normalizeStroke(
  stroke: CanvasStroke | undefined,
  label: string,
): CanvasStroke | undefined {
  if (stroke === undefined) {
    return undefined;
  }
  assertRecord(stroke, label);
  assertAllowedKeys(stroke, STROKE_KEYS, label);
  assertNonNegativeFinite(stroke.width, `${label}.width`);
  if (
    stroke.style !== undefined &&
    stroke.style !== "solid" &&
    stroke.style !== "dashed" &&
    stroke.style !== "dotted"
  ) {
    throw new TypeError(`${label}.style must be solid, dashed, or dotted`);
  }
  if (
    stroke.lineCap !== undefined &&
    stroke.lineCap !== "butt" &&
    stroke.lineCap !== "round" &&
    stroke.lineCap !== "square"
  ) {
    throw new TypeError(`${label}.lineCap must be butt, round, or square`);
  }
  if (
    stroke.lineJoin !== undefined &&
    stroke.lineJoin !== "bevel" &&
    stroke.lineJoin !== "round" &&
    stroke.lineJoin !== "miter"
  ) {
    throw new TypeError(`${label}.lineJoin must be bevel, round, or miter`);
  }
  if (
    stroke.rasterAlignment !== undefined &&
    stroke.rasterAlignment !== "device-pixel"
  ) {
    throw new TypeError(
      `${label}.rasterAlignment must be "device-pixel" when provided`,
    );
  }
  return Object.freeze({
    paint: normalizePaint(stroke.paint, `${label}.paint`),
    width: stroke.width,
    ...(stroke.style === undefined ? {} : { style: stroke.style }),
    ...(stroke.lineCap === undefined ? {} : { lineCap: stroke.lineCap }),
    ...(stroke.lineJoin === undefined ? {} : { lineJoin: stroke.lineJoin }),
    ...(stroke.rasterAlignment === undefined
      ? {}
      : { rasterAlignment: stroke.rasterAlignment }),
  });
}

function normalizePaint(paint: CanvasPaint, label: string): CanvasPaint {
  assertRecord(paint, label);
  if (paint.kind === "solid") {
    assertAllowedKeys(paint, SOLID_PAINT_KEYS, label);
    return Object.freeze({
      kind: "solid",
      color: normalizeCanvasColorToken(paint.color),
    });
  }
  if (paint.kind !== "linear-gradient") {
    throw new TypeError(`${label}.kind must be "solid" or "linear-gradient"`);
  }
  assertAllowedKeys(paint, GRADIENT_PAINT_KEYS, label);
  const from = normalizePaintPoint(paint.from, `${label}.from`);
  const to = normalizePaintPoint(paint.to, `${label}.to`);
  if (from.x === to.x && from.y === to.y) {
    throw new TypeError(`${label} gradient endpoints must differ`);
  }
  if (
    !Array.isArray(paint.stops) ||
    paint.stops.length < 2 ||
    paint.stops.length > 256
  ) {
    throw new TypeError(`${label}.stops must contain between 2 and 256 stops`);
  }
  assertPlainArray(paint.stops, `${label}.stops`);
  let previousOffset = -1;
  const stops = paint.stops.map((stop, index) => {
    const stopLabel = `${label}.stops[${index}]`;
    assertRecord(stop, stopLabel);
    assertAllowedKeys(stop, STOP_KEYS, stopLabel);
    if (
      !Number.isFinite(stop.offset) ||
      stop.offset < 0 ||
      stop.offset > 1 ||
      stop.offset < previousOffset
    ) {
      throw new TypeError(
        `${label} gradient stop offsets must be finite, ordered, and inside [0, 1]`,
      );
    }
    previousOffset = stop.offset;
    return Object.freeze({
      offset: stop.offset,
      color: normalizeCanvasColorToken(stop.color),
    });
  });
  return Object.freeze({
    kind: "linear-gradient",
    from,
    to,
    stops: Object.freeze(stops),
  });
}

function normalizePaintPoint(
  point: Readonly<{ readonly x: number; readonly y: number }>,
  label: string,
): Readonly<{ readonly x: number; readonly y: number }> {
  assertRecord(point, label);
  assertAllowedKeys(point, POINT_KEYS, label);
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new TypeError(`${label} must contain finite x/y coordinates`);
  }
  return Object.freeze({ x: point.x, y: point.y });
}

function normalizeCornerRadii(
  value: number | CanvasCornerRadii | undefined,
): number | CanvasCornerRadii | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value === "number") {
    assertNonNegativeFinite(value, "boxStyle.borderRadius");
    return value;
  }
  assertRecord(value, "boxStyle.borderRadius");
  assertAllowedKeys(value, CORNER_KEYS, "boxStyle.borderRadius");
  for (const corner of CORNER_KEYS) {
    assertNonNegativeFinite(value[corner], `boxStyle.borderRadius.${corner}`);
  }
  return Object.freeze({
    topLeft: value.topLeft,
    topRight: value.topRight,
    bottomRight: value.bottomRight,
    bottomLeft: value.bottomLeft,
  });
}

function normalizeBoxShadows(
  shadows: readonly CanvasBoxShadow[] | undefined,
): readonly CanvasBoxShadow[] | undefined {
  if (shadows === undefined) {
    return undefined;
  }
  if (!Array.isArray(shadows) || shadows.length > 64) {
    throw new TypeError(
      "boxStyle.boxShadows must be an array with at most 64 entries",
    );
  }
  assertPlainArray(shadows, "boxStyle.boxShadows");
  return Object.freeze(
    shadows.map((shadow, index) => {
      const label = `boxStyle.boxShadows[${index}]`;
      assertRecord(shadow, label);
      assertAllowedKeys(shadow, SHADOW_KEYS, label);
      if (
        !Number.isFinite(shadow.offsetX) ||
        !Number.isFinite(shadow.offsetY) ||
        !Number.isFinite(shadow.blurRadius) ||
        shadow.blurRadius < 0 ||
        (shadow.spreadRadius !== undefined &&
          !Number.isFinite(shadow.spreadRadius))
      ) {
        throw new TypeError(
          `${label} requires finite offsets/spread and a non-negative finite blurRadius`,
        );
      }
      return Object.freeze({
        color: normalizeCanvasColorToken(shadow.color),
        offsetX: shadow.offsetX,
        offsetY: shadow.offsetY,
        blurRadius: shadow.blurRadius,
        ...(shadow.spreadRadius === undefined
          ? {}
          : { spreadRadius: shadow.spreadRadius }),
      });
    }),
  );
}

function hasPositiveCornerRadius(
  value: number | CanvasCornerRadii | undefined,
): boolean {
  return typeof value === "number"
    ? value > 0
    : value !== undefined &&
        (value.topLeft > 0 ||
          value.topRight > 0 ||
          value.bottomRight > 0 ||
          value.bottomLeft > 0);
}

function assertNonNegativeFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError(`${label} must be a non-negative finite number`);
  }
}

function assertRecord(value: unknown, label: string): void {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object`);
  }
  const prototype = Object.getPrototypeOf(value);
  const invalidDescriptor = Reflect.ownKeys(value).some((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return (
      typeof key !== "string" ||
      descriptor === undefined ||
      !("value" in descriptor) ||
      !descriptor.enumerable
    );
  });
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    invalidDescriptor
  ) {
    throw new TypeError(
      `${label} must be a plain enumerable data-only object without accessors`,
    );
  }
}

function assertPlainArray(value: readonly unknown[], label: string): void {
  const invalidKey = Reflect.ownKeys(value).some((key) => {
    if (key === "length") {
      return false;
    }
    const descriptor =
      typeof key === "string"
        ? Object.getOwnPropertyDescriptor(value, key)
        : undefined;
    return (
      typeof key !== "string" ||
      !/^(0|[1-9]\d*)$/u.test(key) ||
      descriptor === undefined ||
      !("value" in descriptor) ||
      !descriptor.enumerable
    );
  });
  if (
    Object.getPrototypeOf(value) !== Array.prototype ||
    invalidKey ||
    value.some((_entry, index) => !Object.hasOwn(value, index)) ||
    Object.keys(value).length !== value.length
  ) {
    throw new TypeError(
      `${label} must be a dense plain data-only array without accessors or custom properties`,
    );
  }
}

function assertAllowedKeys(
  value: object,
  allowedKeys: readonly string[],
  label: string,
): void {
  const allowed = new Set(allowedKeys);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      throw new TypeError(`${label} contains unsupported property "${key}"`);
    }
  }
}
