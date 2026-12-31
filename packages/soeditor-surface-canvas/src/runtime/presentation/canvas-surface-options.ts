import type {
  CanvasAttachOptions,
  CanvasSurfaceTextStyle,
} from "../../types.js";
import { DEFAULT_CANVAS_BLOCK_GAP_LINE_FRACTION } from "@soeditor/render-kernel";
import type {
  CanvasGraphicsProvider,
  GraphicsColor,
} from "@soeditor/render-kernel";
import { normalizeCanvasActiveRasterBudget } from "./raster-plan.js";

const DEFAULTS = Object.freeze({
  zoom: 1,
  padding: 24,
  background: "#ffffff",
});

interface NormalizedCanvasSurfaceRuntimeOptions {
  readonly configuredWidth: number | undefined;
  readonly configuredHeight: number | undefined;
  readonly padding: number;
  readonly graphicsProvider: CanvasGraphicsProvider;
  readonly textStyle: CanvasSurfaceTextStyle;
  readonly paragraphStyle: CanvasAttachOptions["paragraphStyle"];
  readonly imageLoader: CanvasAttachOptions["imageLoader"];
  readonly onImageReleaseError: CanvasAttachOptions["onImageReleaseError"];
  readonly onError: CanvasAttachOptions["onError"];
  readonly initialZoom: number;
  readonly lineHeight: number;
  readonly blockGap: number;
  readonly color: string;
  readonly background: string;
  readonly maxActiveRasterBytes: number;
}

export function normalizeCanvasSurfaceRuntimeOptions(
  options: CanvasAttachOptions,
): NormalizedCanvasSurfaceRuntimeOptions {
  const configuredWidth = optionalPositiveFinite(options.width, "width");
  const configuredHeight = optionalPositiveFinite(options.height, "height");
  const padding = nonNegativeFinite(
    options.padding ?? DEFAULTS.padding,
    "padding",
  );
  const graphicsProvider = requireGraphicsProvider(options.graphicsProvider);
  const textStyle = snapshotSurfaceTextStyle(options.textStyle);
  const paragraphStyle =
    options.paragraphStyle === undefined
      ? undefined
      : Object.freeze({ ...options.paragraphStyle });
  const lineHeight = textStyle.fontSize * textStyle.heightMultiplier;
  const blockGap = nonNegativeFinite(
    options.blockGap ?? lineHeight * DEFAULT_CANVAS_BLOCK_GAP_LINE_FRACTION,
    "blockGap",
  );
  return Object.freeze({
    configuredWidth,
    configuredHeight,
    padding,
    graphicsProvider,
    textStyle,
    paragraphStyle,
    imageLoader: options.imageLoader,
    onImageReleaseError: options.onImageReleaseError,
    onError: options.onError,
    initialZoom: normalizeZoom(options.zoom ?? DEFAULTS.zoom),
    lineHeight,
    blockGap,
    color: graphicsColorToCss(textStyle.color),
    background: validateCanvasBackground(
      options.background ?? DEFAULTS.background,
    ),
    maxActiveRasterBytes: normalizeCanvasActiveRasterBudget(
      options.maxActiveRasterBytes,
    ),
  });
}

export function validateCanvasSurfaceContainer(container: HTMLElement): void {
  const ownerWindow = container.ownerDocument.defaultView;
  if (ownerWindow === null || !(container instanceof ownerWindow.HTMLElement)) {
    throw new TypeError("Canvas container must be an HTMLElement");
  }
  if (!container.isConnected) {
    throw new Error("Canvas container must be connected to the document");
  }
  if (container.childNodes.length > 0) {
    throw new Error("Canvas container must be empty");
  }
}

export function normalizeZoom(value: number): number {
  return Math.min(4, Math.max(0.25, positiveFinite(value, "zoom")));
}

function optionalPositiveFinite(
  value: number | undefined,
  name: string,
): number | undefined {
  return value === undefined ? undefined : positiveFinite(value, name);
}

function positiveFinite(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`Canvas ${name} must be a positive finite number`);
  }
  return value;
}

function nonNegativeFinite(value: number, name: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`Canvas ${name} must be a non-negative finite number`);
  }
  return value;
}

function requireGraphicsProvider(
  value: CanvasGraphicsProvider,
): CanvasGraphicsProvider {
  if (value.disposed) {
    throw new TypeError("Canvas graphicsProvider is disposed");
  }
  if (!Number.isSafeInteger(value.fontRevision) || value.fontRevision < 0) {
    throw new TypeError(
      "Canvas graphicsProvider fontRevision must be a non-negative safe integer",
    );
  }
  return value;
}

function validateCanvasBackground(value: string): string {
  if (value.trim().length === 0) {
    throw new TypeError("Canvas background must be a non-empty color string");
  }
  const normalized = value.trim();
  const probe = normalized.toLowerCase();
  if (
    probe.includes("url(") ||
    probe.includes("gradient(") ||
    probe.includes("var(")
  ) {
    throw new TypeError(
      "Canvas background must be a concrete color value without external resources",
    );
  }
  return normalized;
}

function snapshotSurfaceTextStyle(
  value: CanvasSurfaceTextStyle,
): CanvasSurfaceTextStyle {
  if (
    value.fontFamilies.length === 0 ||
    value.fontFamilies.some((family) => family.trim().length === 0)
  ) {
    throw new TypeError(
      "Canvas textStyle.fontFamilies must contain registered family aliases",
    );
  }
  positiveFinite(value.fontSize, "textStyle.fontSize");
  positiveFinite(value.heightMultiplier, "textStyle.heightMultiplier");
  validateGraphicsColor(value.color, "textStyle.color");
  return Object.freeze({
    ...value,
    fontFamilies: Object.freeze([...value.fontFamilies]),
    color: Object.freeze({ ...value.color }),
    ...(value.backgroundColor === undefined
      ? {}
      : { backgroundColor: Object.freeze({ ...value.backgroundColor }) }),
    ...(value.decorationColor === undefined
      ? {}
      : { decorationColor: Object.freeze({ ...value.decorationColor }) }),
    ...(value.decorations === undefined
      ? {}
      : { decorations: Object.freeze([...value.decorations]) }),
    ...(value.fontFeatures === undefined
      ? {}
      : {
          fontFeatures: Object.freeze(
            value.fontFeatures.map((feature) => Object.freeze({ ...feature })),
          ),
        }),
    ...(value.fontVariations === undefined
      ? {}
      : {
          fontVariations: Object.freeze(
            value.fontVariations.map((variation) =>
              Object.freeze({ ...variation }),
            ),
          ),
        }),
    ...(value.shadows === undefined
      ? {}
      : {
          shadows: Object.freeze(
            value.shadows.map((shadow) =>
              Object.freeze({
                ...shadow,
                color: Object.freeze({ ...shadow.color }),
              }),
            ),
          ),
        }),
  });
}

function validateGraphicsColor(color: GraphicsColor, name: string): void {
  for (const channel of ["red", "green", "blue", "alpha"] as const) {
    const component = color[channel];
    if (!Number.isFinite(component) || component < 0 || component > 1) {
      throw new RangeError(
        `Canvas ${name}.${channel} must be a finite value in [0, 1]`,
      );
    }
  }
}

function graphicsColorToCss(color: GraphicsColor): string {
  const red = Math.round(color.red * 255);
  const green = Math.round(color.green * 255);
  const blue = Math.round(color.blue * 255);
  return `rgba(${red}, ${green}, ${blue}, ${color.alpha})`;
}
